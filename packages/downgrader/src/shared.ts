/** Returned by a converter to leave the value out of its parent. */
export const DROP: unique symbol = Symbol('drop')

export interface Context {
  /** The document or schema being converted, which local `$ref`s resolve against. */
  readonly root: unknown
  /** The target of each `$ref` resolved so far. */
  readonly targets: Map<string, unknown>
  /** The output of each object converted so far, per field table, so a shared object is converted once and a cycle ends. */
  readonly seen: Map<Fields, Map<object, Record<string, unknown>>>
  /** The `seen` outside any inlined target, which each keeps its own. */
  readonly shared: Context['seen']
  /** The `seen` of each target inlined so far. */
  readonly apart: Map<unknown, Context['seen']>
  /** The targets of the `$ref`s being inlined, so a reference back into one stops there. */
  readonly inlining: Set<unknown>
  /** The outputs whose conversion is running, innermost last. */
  readonly converting: object[]
}

export type Convert = (value: unknown, ctx: Context) => unknown

type Field = (value: unknown, ctx: Context, parent: Record<string, unknown>) => unknown

type Fields = ReadonlyMap<string, Field | typeof DROP>

type Finish = (out: Record<string, unknown>, source: Record<string, unknown>, ctx: Context) => void

export const HTTP_METHODS = [
  'get',
  'put',
  'post',
  'delete',
  'options',
  'head',
  'patch',
  'trace',
] as const

/**
 * Whether `value` is an object JSON would see as one: its prototype is null,
 * or is an object with a null prototype and no keys of its own to inherit.
 * That covers `Object.prototype` from any realm and empty null-prototype
 * classes, such as the objects oRPC serializes to, but not a `Date`, a
 * `Map`, or another class instance.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  // An array fails this too, as `Array.prototype` inherits from `Object.prototype`.
  const proto: unknown = Object.getPrototypeOf(value)
  return (
    proto === null ||
    proto === Object.prototype ||
    (Object.getPrototypeOf(proto) === null && Object.keys(proto as object).length === 0)
  )
}

// Assigning `__proto__` would set the prototype instead of adding a key, and
// `constructor` would throw once an app froze `Object.prototype`. `target`
// inherits only from there, but asking it instead is slower in Bun.
function setOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  if (key in Object.prototype) {
    Object.defineProperty(target, key, {
      configurable: true,
      enumerable: true,
      value,
      writable: true,
    })
  } else {
    target[key] = value
  }
}

export function defineFields(table: Readonly<Record<string, Field | typeof DROP>>): Fields {
  return new Map(Object.entries(table))
}

/**
 * Deep copies plain objects and arrays, keeping any cycle among them. Keys
 * holding `undefined` are left out, as JSON would, and other values, such as
 * a `Date`, are kept as they are.
 */
export function clone(value: unknown): unknown {
  // Most values copied are strings, numbers and booleans.
  return typeof value === 'object' && value !== null ? copy(value, new Map()) : value
}

// The hot loops here read keys with `for...in` and items by index, as the
// iterator steps of `for...of` cost about a tenth of a conversion that runs
// before the JIT compiles it, as oRPC runs one.
function copy(value: unknown, copies: Map<object, unknown>): unknown {
  if (!(Array.isArray(value) || isRecord(value))) {
    return value
  }
  const known = copies.get(value)
  if (known !== undefined) {
    return known
  }
  if (Array.isArray(value)) {
    const out: unknown[] = []
    copies.set(value, out)
    for (let index = 0; index < value.length; index++) {
      out.push(copy(value[index], copies))
    }
    return out
  }
  const out: Record<string, unknown> = {}
  copies.set(value, out)
  for (const key in value) {
    if (Object.hasOwn(value, key)) {
      const item = value[key]
      if (item !== undefined) {
        setOwn(out, key, copy(item, copies))
      }
    }
  }
  return out
}

// Another key with null, such as an empty one in YAML, says nothing, but validators and
// ogen stop there. A `schema` of null becomes `{}`.
function holdsNull(key: string): boolean {
  return /^(?:x-.*|const|default|example|schema|value)$/.test(key)
}

/**
 * Converts the object `value` key by key: a key listed in `fields` goes
 * through its converter or is dropped, and any other key is copied. `finish`
 * then edits the output in place. An object met again gives the same output,
 * and `revisit` is told of one met again before its conversion is done.
 */
export function convertObject(
  value: unknown,
  ctx: Context,
  fields: Fields,
  finish?: Finish,
  revisit?: (out: object, value: object, ctx: Context) => void,
): unknown {
  if (!isRecord(value)) {
    return clone(value)
  }
  let seen = ctx.seen.get(fields)
  if (seen === undefined) {
    seen = new Map()
    ctx.seen.set(fields, seen)
  }
  const known = seen.get(value)
  if (known !== undefined) {
    if (revisit !== undefined && ctx.converting.includes(known)) {
      revisit(known, value, ctx)
    }
    return known
  }
  const out: Record<string, unknown> = {}
  seen.set(value, out)
  ctx.converting.push(out)
  for (const key in value) {
    if (!Object.hasOwn(value, key)) {
      continue
    }
    const item = value[key]
    if (item === undefined || (item === null && !holdsNull(key))) {
      continue
    }
    const field = fields.get(key)
    if (field === undefined) {
      setOwn(out, key, clone(item))
    } else if (field !== DROP) {
      const converted = field(item, ctx, value)
      if (converted !== DROP) {
        // No field has a name that needs `setOwn`.
        out[key] = converted
      }
    }
  }
  finish?.(out, value, ctx)
  ctx.converting.pop()
  return out
}

/** Lets a `summary` stand in for the `description` that the output lacks. */
export function finishSummary(out: Record<string, unknown>, source: Record<string, unknown>): void {
  if (out.description === undefined && typeof source.summary === 'string') {
    out.description = source.summary
  }
}

/**
 * Converts each entry of a map, or only those whose key passes `isEntry`, copying the rest. With
 * `needsEntry`, an empty map is left out.
 */
export function map(
  convert: Convert,
  isEntry: (key: string) => boolean = () => true,
  needsEntry = false,
): Convert {
  return (value, ctx) => {
    if (!isRecord(value)) {
      return clone(value)
    }
    const out: Record<string, unknown> = {}
    let isEmpty = true
    for (const key in value) {
      if (Object.hasOwn(value, key)) {
        const item = value[key]
        // An empty entry in YAML, such as `application/json:`, reads as null, and most
        // code generators stop there.
        const converted =
          item === undefined ? DROP : isEntry(key) ? convert(item ?? {}, ctx) : clone(item)
        if (converted !== DROP) {
          setOwn(out, key, converted)
          isEmpty = false
        }
      }
    }
    return needsEntry && isEmpty ? DROP : out
  }
}

export function list(convert: Convert): Convert {
  return (value, ctx) =>
    Array.isArray(value)
      ? value.map((item) => convert(item, ctx)).filter((item) => item !== DROP)
      : clone(value)
}

export function isNotExtension(key: string): boolean {
  return !key.startsWith('x-')
}

// YAML reads `type: [string, null]` with a bare null, which counts as `"null"`.
export function hasType(type: unknown, name: string): boolean {
  return (
    type === name ||
    (Array.isArray(type) && (type.includes(name) || (name === 'null' && type.includes(null))))
  )
}

// Only an object of a document has a `$ref`, so this needs no `isRecord`.
export function getRef(value: unknown): string | undefined {
  const ref = (value as { $ref?: unknown } | null | undefined)?.$ref
  return typeof ref === 'string' ? ref : undefined
}

/** The target of a local JSON Pointer `$ref` in `root`, looked up afresh each time. */
export function find(root: unknown, ref: string): unknown {
  if (!ref.startsWith('#')) {
    return undefined
  }
  let pointer: string
  try {
    pointer = ref.includes('%') ? decodeURIComponent(ref.slice(1)) : ref.slice(1)
  } catch {
    return undefined
  }
  if (pointer !== '' && !pointer.startsWith('/')) {
    return undefined
  }
  let target = root
  for (const token of pointer.split('/').slice(1)) {
    const key = token.includes('~') ? token.replaceAll('~1', '/').replaceAll('~0', '~') : token
    if (!(isRecord(target) || Array.isArray(target)) || !Object.hasOwn(target, key)) {
      return undefined
    }
    target = (target as Record<string, unknown>)[key]
  }
  return target
}

/** The target of a local JSON Pointer `$ref`, such as `#/components/schemas/Pet`. */
export function resolvePointer(ref: string, ctx: Context): unknown {
  if (ctx.targets.has(ref)) {
    return ctx.targets.get(ref)
  }
  const target = find(ctx.root, ref)
  ctx.targets.set(ref, target)
  return target
}

/** Follows `ref`, and any `$ref` its target holds in turn, to the value they end at. */
export function resolve(ref: string, ctx: Context): unknown {
  const visited = new Set<string>()
  let target: unknown
  for (let next: string | undefined = ref; next !== undefined; next = getRef(target)) {
    if (visited.has(next)) {
      return undefined
    }
    visited.add(next)
    target = resolvePointer(next, ctx)
  }
  return target
}

/**
 * Converts the target of `ref` to stand in for the reference. Returns `DROP`
 * when the target is missing, or when it is already being inlined around
 * this point, where inlining it again would never end. Each target keeps its
 * own outputs, so a `$ref` into part of one being inlined, or around it,
 * never reaches an output still being filled, which would then hold itself.
 * With `shared`, for a caller that only reads the output, the target gets the
 * one it has outside any inlined target.
 */
export function inline(ref: string, ctx: Context, convert: Convert, shared = false): unknown {
  const target = resolvePointer(ref, ctx)
  if (target === undefined || ctx.inlining.has(target)) {
    return DROP
  }
  let seen = shared ? ctx.shared : ctx.apart.get(target)
  if (seen === undefined) {
    seen = new Map()
    ctx.apart.set(target, seen)
  }
  ctx.inlining.add(target)
  const out = convert(target, seen === ctx.seen ? ctx : { ...ctx, seen })
  ctx.inlining.delete(target)
  return out
}

export function createContext(root: unknown): Context {
  const seen: Context['seen'] = new Map()
  return {
    apart: new Map(),
    converting: [],
    inlining: new Set(),
    root,
    seen,
    shared: seen,
    targets: new Map(),
  }
}
