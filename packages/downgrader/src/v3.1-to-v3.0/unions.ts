import type { Context } from '../shared'
import { getRef, isRecord, resolvePointer } from '../shared'
import { joinChecks, unwrap, unwrapAllOf } from './all-of'
import { isDisjoint } from './disjoint'
import type { Unchecked } from './keywords'
import {
  CHECKS,
  hasEnum,
  hasObjectType,
  hasOnly,
  holds,
  isAnnotatedOnly,
  isAnnotation,
  isArraySchema,
  isCheck,
  isCheckedType,
  isEmptyRecord,
  isIntegerEnum,
  isOnlyNull,
  isPlain,
  isUnion,
  matchesNothing,
  NOT_NULLABLE_KEYWORDS,
  ONE_OF_TYPES,
  repeats,
  valueType,
} from './keywords'
import {
  admitsNull,
  branchesWithNull,
  branchRejectsNull,
  isNullBranch,
  isObject,
  isObjectUnion,
  onlyNull,
  takesAnyValue,
  takesNull,
  throughRef,
  untypedRejectsNull,
  withoutNull,
} from './nulls'
import {
  branchTargets,
  collapsedPairs,
  composed,
  elementUnions,
  exclusiveUnions,
  nullPairs,
  refTargets,
} from './state'

// Whether `from` holds, besides `key`, only annotations that `to` lacks or
// repeats, so the two can become one schema.
function canJoin(
  from: Record<string, unknown>,
  to: Record<string, unknown>,
  key?: 'allOf' | 'anyOf' | 'oneOf',
): boolean {
  return hasOnly(
    from,
    (name) =>
      name === key || (isAnnotation(name) && (!Object.hasOwn(to, name) || repeats(to, from, name))),
  )
}

// Whether two branches hold the same keys with the same values. An object
// value matches only itself, since comparing objects in full would cost an
// object that a dereferenced document shares once for each path to it.
function isSameBranch(a: unknown, b: unknown): boolean {
  if (a === b || !isRecord(a) || !isRecord(b)) {
    return a === b
  }
  const names = Object.keys(a)
  return (
    names.length === Object.keys(b).length &&
    names.every(
      (name) =>
        // Each `{ type: "null" }` becomes its own `enum: [null]`, as Effect
        // writes null twice for a nullish union.
        a[name] === b[name] || (isOnlyNull(a[name]) && isOnlyNull(b[name])),
    )
  )
}

// Drops the branches that add no value to a union, and the union itself where
// one branch is left or any value matches. Returns whether several are left.
export function dropBranches(
  out: Record<string, unknown>,
  key: 'anyOf' | 'oneOf',
  isSelf: (ref: string | undefined) => boolean,
  ctx: Context,
): boolean {
  const branches =
    key === 'anyOf' ? joinUnions(out, ctx) : joinNested(out, out.oneOf as unknown[], key, ctx)
  const plainTypes = new Set<unknown>()
  for (const branch of key === 'anyOf' ? branches : []) {
    const type = (branch as Unchecked)?.type
    if (isCheckedType(type) && isPlain(branch, type as string)) {
      plainTypes.add(type)
    }
  }
  // Null goes last. Before the others, mock servers and documentation answer with
  // it, and the `unknown` of Hey API's Zod schemas matches first. It is a copy,
  // since a null shared with a property is rewritten there, and a YAML dump
  // writes an alias for a list that two places share.
  const others: unknown[] = []
  const nulls: unknown[] = []
  for (const branch of branches) {
    // oRPC 1.x and Zod write an optional value as a union with `{ not: {} }`.
    if (matchesNothing(branch) || (plainTypes.size > 0 && isCovered(branch, plainTypes))) {
      continue
    }
    const isNull = isNullBranch(branch, out)
    const group = isNull ? nulls : others
    // oRPC 1.x writes a file with several media types as an `anyOf` of strings,
    // which all become the same binary string. A `oneOf` rejects a value that two branches
    // match. Comparing only neighbors keeps the cost linear, and `distinct` finds
    // plain ones further apart.
    if (key === 'oneOf' || !isSameBranch(group.at(-1), branch)) {
      group.push(isNull ? { ...branch, enum: [null] } : branch)
    }
  }
  const staysUnion = others.length > 1 || out.discriminator !== undefined
  const bare = staysUnion ? others.map(bareRef) : others
  const matching = [...(staysUnion && key === 'anyOf' ? distinct(bare) : bare), ...nulls]
  // oRPC 1.x writes an empty output as a union of only `{ not: {} }`, which stays.
  const kept = matching.length === 0 ? branches.slice(0, 1) : matching
  if (takesAnyValue(kept, out, isSelf)) {
    delete out[key]
    return false
  }
  out[key] = kept
  if (kept.length > 1) {
    return true
  }
  // A lone branch, as Valibot also writes a union of one, takes the place of the
  // union. A `$ref`, whose siblings 3.0 ignores, moves to an `allOf` beside them.
  // NSwag and oapi-codegen then read a file upload, and `mergeNullable` a nullable
  // one as a pair.
  const [branch] = kept
  if (isRecord(branch) && getRef(branch) !== undefined && canJoin(out, branch, key)) {
    delete out[key]
    Object.assign(out, isEmptyRecord(out) ? branch : { allOf: kept })
  } else {
    unwrap(out, key)
  }
  // The one branch may hold an `allOf` that still waits for the union in it.
  joinChecks(out)
  return false
}

// Whether a branch only limits a type that is whole beside it, such as the
// integer in Pydantic's `int | float`, or the date in `str | datetime`. Code
// generators write a class for the union, often one that takes no value. A file
// stays, since clients read one only from its `format`.
function isCovered(branch: unknown, plainTypes: Set<unknown>): boolean {
  if (!isRecord(branch) || !isCheckedType(branch.type) || branch.format === 'binary') {
    return false
  }
  const { type } = branch
  return (
    ((type === 'integer' && plainTypes.has('number')) ||
      (plainTypes.has(type) && !isPlain(branch, type as string))) &&
    hasOnly(branch, (name) => name === 'type' || CHECKS.has(name))
  )
}

// Drops a branch of only a `type` or a `$ref` that an earlier one also names, as
// when a union inside another gives way to its branches.
function distinct(branches: unknown[]): unknown[] {
  const seen = new Set<unknown>()
  return branches.filter((branch) => {
    const keys = isRecord(branch) ? Object.keys(branch).join() : ''
    const key = keys === 'type' || keys === '$ref' ? JSON.stringify(branch) : branch
    return seen.size < seen.add(key).size
  })
}

// Kiota and ogen read no type from an `allOf` in a union, as utoipa's described
// variants become, so such a branch is the bare `$ref`. oapi-codegen stops at
// one beside a `discriminator`, as Anthropic and ElevenLabs describe each one.
function bareRef(branch: unknown): unknown {
  return isRecord(branch) && Array.isArray(branch.allOf) && getRef(branch.allOf[0]) !== undefined
    ? unwrapAllOf(branch, {})
    : branch
}

// The branches of an `anyOf`, where another union gives way to its own branches.
// Null gets a branch of its own, since code generators ignore `nullable` in a
// branch, as Zod writes a nullable member. A union beside only null is left to
// `mergeNullable` and `joinNullable`.
function joinUnions(out: Record<string, unknown>, ctx: Context): unknown[] {
  const branches = out.anyOf as unknown[]
  if (branches.filter((branch) => !isNullBranch(branch, out)).length < 2) {
    return branches
  }
  const joined = joinNested(out, branches, 'anyOf', ctx)
  if (!joined.some(takesNull)) {
    return joined
  }
  const others = joined.map((branch) => (takesNull(branch) ? withoutNull(branch) : branch))
  return joined.some((branch) => isNullBranch(branch, out)) ? others : [...others, onlyNull()]
}

// The branches of a union of the `outer` kind, where another union gives way to
// its own branches when it adds nothing else to them: in an `anyOf` another
// `anyOf`, as Zod nests one for each `.or()`, and in both a `oneOf`, as Zod nests a
// `z.discriminatedUnion()`. Kiota skips a union inside another, and OpenAPI
// Generator's TypeScript client does not compile a `oneOf` inside another. A `oneOf`
// stays if a value could match two of its branches. If one could in 3.0 only, it got
// looser, so a `oneOf` around it is an `anyOf` by now. The branches of the other
// gave way before it did, but for a union beside only null, one level further in.
// Going no deeper ends at an input object that holds itself.
function joinNested(
  out: Record<string, unknown>,
  branches: unknown[],
  outer: 'anyOf' | 'oneOf',
  ctx: Context,
  isInner = false,
): unknown[] {
  return branches.flatMap((branch) => {
    if (!isRecord(branch)) {
      return [branch]
    }
    const key = outer === 'anyOf' && branch.anyOf !== undefined ? outer : 'oneOf'
    const inner = branch[key]
    return Array.isArray(inner) &&
      hasOnly(branch, (name) => name === key || repeats(out, branch, name)) &&
      (key === 'anyOf' || exclusiveUnions.has(branch) || isDisjoint(inner, ctx))
      ? isInner
        ? inner
        : joinNested(out, inner, outer, ctx, true)
      : [branch]
  })
}

// Writes a pair of a schema and null without the union where 3.0 can, since code
// generators read the pair as a union or an empty class. Zod writes a nullable
// object, array, or integer as an `anyOf` of the two, and typia and Litestar as
// a `oneOf`, which means the same when the schema takes `nullable`.
export function mergeNullable(
  out: Record<string, unknown>,
  ctx: Context,
  key: 'anyOf' | 'oneOf',
  isTarget: boolean,
): void {
  const branches = out[key] as unknown[]
  const other = unwrapAllOf(branches[0], out)
  if (!isRecord(other)) {
    return
  }
  branches[0] = other
  // A branch that accepts every value, as Zod writes for a nullable unknown and
  // Pydantic for `Optional[Any]`, makes the `anyOf` accept every value too.
  // Code generators read the pair as a union with a string, or as a type they
  // never define. Zod writes the description of such a value in the branch.
  // A `oneOf` of the two rejects null.
  if (key === 'anyOf' && isAnnotatedOnly(other)) {
    delete out[key]
    Object.assign(out, { ...other, ...out })
    return
  }
  if (replacesPair(other, out, key)) {
    delete out[key]
    // An annotation around the pair, as Zod writes for a description after
    // `.nullable()`, describes the pair as a whole, so it wins.
    Object.assign(out, { ...other, ...out, nullable: true })
    // 3.0 needs null in an `enum` too, not only `nullable`. An `enum` around the
    // pair that lacks null rejects it.
    if (Array.isArray(other.enum) && out.enum === other.enum && !other.enum.includes(null)) {
      out.enum = [...other.enum, null]
    }
    if (Array.isArray(other.allOf)) {
      // Limits alone take null, and Ajv throws on `nullable` without a `type`.
      out.allOf = other.allOf.map((member) =>
        member.type === undefined ? member : { ...member, nullable: true },
      )
    }
    return
  }
  // NSwag writes a type it never defines for a `oneOf` of null and a `$ref` to a
  // `oneOf` of objects, as utoipa writes an optional Rust enum. For an `anyOf` it
  // writes an empty class. The two mean the same when the target rejects null.
  const namesUnion = isObjectUnion(other, ctx)
  if (key === 'oneOf' && out.anyOf === undefined && namesUnion && branchRejectsNull(other, ctx)) {
    out.anyOf = branches
    delete out.oneOf
  }
  if (out.oneOf !== undefined) {
    return
  }
  // Any other pair becomes a `oneOf` when the branch rejects null, as null then
  // matches one branch only. NSwag reads that as nullable, and the `anyOf` as an
  // empty class. A pair a `$ref` points to stays, since NSwag gives each `$ref` to
  // a `oneOf` with null a type it never defines.
  if (!isTarget && !namesUnion && branchRejectsNull(other, ctx)) {
    // Null once, since `oneOf` rejects a value that matches two branches.
    out.oneOf = branches.slice(0, 2)
    delete out.anyOf
    exclusiveUnions.add(out)
    return
  }
  // GitHub writes a nullable reference this way to a schema that already admits
  // null, and Zod and Pydantic to a nullable one, which 3.0 writes as the `$ref`
  // alone, or as an `allOf` of it beside annotations. NSwag reads the pair as an
  // empty class, and oapi-codegen as a union.
  const ref = getRef(other)
  if (ref !== undefined && isAnnotatedOnly(out, 'anyOf') && admitsNull(resolvePointer(ref, ctx))) {
    collapsedPairs.push([out, out.anyOf as unknown[]])
    delete out.anyOf
    Object.assign(out, isEmptyRecord(out) ? { $ref: ref } : { allOf: [{ $ref: ref }] })
  }
}

// Whether a branch with `nullable: true` says the same as its pair with null. The
// schema around the pair must have none of its keywords with another value, but for
// annotations.
function replacesPair(
  other: Record<string, unknown>,
  out: Record<string, unknown>,
  key: 'anyOf' | 'oneOf',
): boolean {
  return (
    typeof other.type === 'string' &&
    // Zod writes a nullable nullish value as a nullable branch beside null.
    // Null matches both, which a `oneOf` rejects.
    !(key === 'oneOf' && other.nullable === true) &&
    !NOT_NULLABLE_KEYWORDS.some(
      (name) =>
        name !== 'enum' &&
        Object.hasOwn(other, name) &&
        !(
          name === 'allOf' &&
          Array.isArray(other.allOf) &&
          other.allOf.every((member) => isCheck(member, other.type) && !hasEnum(member))
        ),
    ) &&
    // A `type` or `allOf` beside the pair rejects the null that this one admits, but
    // the `type` of an `enum`, as Pydantic writes one given for an `Optional[str]`,
    // leaves null to the `enum`.
    Object.keys(other).every(
      (name) =>
        !Object.hasOwn(out, name) ||
        isAnnotation(name) ||
        ((name === 'type' ? leavesNullToEnum(out) : name !== 'allOf') && repeats(out, other, name)),
    ) &&
    // `additionalProperties` reads the `properties` beside it.
    !(Object.hasOwn(other, 'additionalProperties') && Object.hasOwn(out, 'properties')) &&
    !(Object.hasOwn(other, 'properties') && Object.hasOwn(out, 'additionalProperties'))
  )
}

function leavesNullToEnum({ enum: values, nullable }: Record<string, unknown>): boolean {
  return Array.isArray(values) && (nullable === true || !values.includes(null))
}

// A pair of null and a union with a null branch of its own, as OpenAI writes
// `stop`, gives way to the union. Kiota skips a union inside another, and ogen
// stops at one.
export function dropOuterNull(
  schema: Record<string, unknown>,
  ctx: Context,
  isTarget: boolean,
): void {
  const [inner] = Array.isArray(schema.anyOf) ? (schema.anyOf as unknown[]) : []
  if (!isRecord(inner)) {
    return
  }
  const key = inner.anyOf === undefined ? 'oneOf' : 'anyOf'
  const branches = inner[key]
  if (
    !Array.isArray(branches) ||
    // Its `type` rejects the null of its branch.
    (inner.type !== undefined && inner.nullable !== true) ||
    !isAnnotatedOnly(schema, 'anyOf') ||
    !isAnnotatedOnly(inner, key, 'type', 'nullable')
  ) {
    return
  }
  // `typeUnion` lets a branch of an `anyOf` take null in place of a branch of its own.
  const others = branches.filter(
    (branch) => !isNullBranch(branch, inner) && !(key === 'anyOf' && takesNull(branch)),
  )
  if (
    others.length === branches.length ||
    // A `oneOf` rejects null when two branches take it.
    (key === 'oneOf' &&
      (others.length !== branches.length - 1 ||
        !others.every((branch) => branchRejectsNull(branch, ctx)) ||
        (isTarget && !areDisjoint(others, ctx))))
  ) {
    return
  }
  delete schema.anyOf
  Object.assign(schema, { ...inner, ...schema })
  if (isTarget) {
    // NSwag gives each `$ref` to a `oneOf` with null a type it never defines.
    delete schema.oneOf
    schema.anyOf = branches
  }
}

// Whether no value matches two of the branches, by their types, read through a
// `$ref`.
export function areDisjoint(branches: unknown[], ctx: Context): boolean {
  const types = new Set(
    branches.map((branch) => {
      const target = throughRef(branch, ctx)
      return isObject(branch, ctx) ? 'object' : isRecord(target) && target.type
    }),
  )
  return (
    branches.length === 1 ||
    (types.size === branches.length &&
      [...types].every((type) => typeof type === 'string') &&
      !(types.has('integer') && types.has('number')))
  )
}

// OpenAPI Generator leaves a branch for any value out of a union, such as
// `z.union([User, z.unknown()])`, unless it has a description, and most of its
// clients then read only a `User` or null. With one they read any value, but null
// only by a branch of its own. Beside no object, more clients would lose values.
export function describeAny(schema: Record<string, unknown>, ctx: Context): void {
  const branches = schema.anyOf
  if (!Array.isArray(branches)) {
    return
  }
  const index = branches.findIndex((branch) => isRecord(branch) && isAnnotatedOnly(branch))
  if (index !== -1 && branches.some((branch) => hasObjectType(throughRef(branch, ctx)))) {
    // A copy, since the branch may stand elsewhere too.
    branches[index] = { description: '', ...(branches[index] as object) }
    if (!branches.some((branch) => isNullBranch(branch, schema))) {
      branches.push(onlyNull())
    }
  }
}

// NSwag reads a union of strings with no `type` beside it, as Zod writes an
// email or an empty string and OpenSearch a documented enum, as an empty class
// or as a type it never defines, and oapi-codegen as a union it wraps. So a union
// of one scalar type, or of that and null, gets the `type` its branches have, or
// `"number"` when only some hold integers. Beside a file or a lone `enum`, Orval
// would read that `type` alone, and beside a named `enum` too, unless another
// branch of the `anyOf` takes more, as in `Color.or(z.string())`.
export function typeUnion(
  schema: Record<string, unknown>,
  key: 'anyOf' | 'oneOf',
  isBranchTarget: boolean,
  ctx: Context,
): void {
  const branches = schema[key]
  if (!Array.isArray(branches) || schema.type !== undefined) {
    return
  }
  const others = branches.filter((branch) => !isNullBranch(branch, schema))
  // `nullPair` reads a lone `$ref` beside null.
  const targets =
    key === 'anyOf' && others.length > 1
      ? others.map((branch) => (getRef(branch) === undefined ? branch : throughRef(branch, ctx)))
      : others
  const isWide = targets.some(
    (target) => isRecord(target) && target.type !== undefined && !hasEnum(target),
  )
  const types = new Set(
    (isWide ? targets : others).map((branch) =>
      isRecord(branch) && branch.nullable !== true && branch.format !== 'binary'
        ? isIntegerEnum(branch)
          ? 'integer'
          : branch.type
        : undefined,
    ),
  )
  if (types.has('number')) {
    types.delete('integer')
  }
  const [type] = types
  if (
    others.length > (hasEnum(others[0]) ? 1 : 0) &&
    types.size === 1 &&
    (isCheckedType(type) || type === 'boolean')
  ) {
    schema.type = type
    if (others.length < branches.length) {
      schema.nullable = true
      // A `oneOf` with null twice rejects null. OpenAPI Generator's Java client does
      // not compile with a `default` beside a union, but drops one beside a union
      // of a union and null.
      const isKept =
        isBranchTarget ||
        others.length !== branches.length - 1 ||
        (others.length === 1 && schema.default !== undefined)
      const taken = isKept ? undefined : branchesWithNull(others, false)
      if (taken !== undefined) {
        schema[key] = taken
        if (taken.length === 1) {
          unwrap(schema, key)
        }
      }
    }
  }
}

// An `anyOf` of objects and null, as Pydantic writes one, gets `type: "object"`
// and `nullable: true`, without which NSwag misses the null.
export function nullableObjects(schema: Record<string, unknown>, ctx: Context): void {
  const { anyOf } = schema
  if (
    Array.isArray(anyOf) &&
    anyOf.length > 2 &&
    schema.type === undefined &&
    // `dropOuterNull` leaves no null branch where another one takes null.
    anyOf.every((branch) => isNullBranch(branch, schema) || isObject(branch, ctx))
  ) {
    Object.assign(schema, { type: 'object', nullable: true })
  }
}

// A pair of null and a union, as Zod nests them, becomes one union, since Kiota
// skips a union inside another and then reads only null. A `oneOf` stays where the
// branches are neither all objects nor of different types, as NSwag reads null only
// from such a pair, and one of objects stays, as ogen reads it only there. So does
// an `anyOf` with a `default`, beside which OpenAPI Generator's Java and Go clients
// compile no union but such a pair.
export function joinNullable(
  schema: Record<string, unknown>,
  ctx: Context,
  isTarget: boolean,
): void {
  const key = Array.isArray(schema.anyOf) ? 'anyOf' : 'oneOf'
  const [inner, nullBranch, ...rest] = schema[key] as unknown[]
  if (!isRecord(inner) || rest.length > 0) {
    return
  }
  const { anyOf, oneOf, ...notes } = inner
  const own = anyOf ?? oneOf
  if (
    !Array.isArray(own) ||
    (anyOf !== undefined && oneOf !== undefined) ||
    !isAnnotatedOnly(notes) ||
    !isAnnotatedOnly(schema, key)
  ) {
    return
  }
  if (
    anyOf !== undefined &&
    ((key === 'anyOf' && schema.default === undefined && notes.default === undefined) ||
      own.every((branch) => isObject(branch, ctx)))
  ) {
    delete schema[key]
    Object.assign(schema, { ...notes, ...schema, anyOf: [...own, nullBranch] })
  } else if (
    (key === 'oneOf' || isTarget) &&
    areDisjoint(own, ctx) &&
    // Null twice, as for `oneOf: [nullable, null]`, is no null.
    (oneOf === undefined || own.every((branch) => branchRejectsNull(branch, ctx)))
  ) {
    Object.assign(schema, { ...notes, ...schema, [key]: [...own, nullBranch] })
  }
}

// Writes an `anyOf` of different types as a `oneOf`. No value has two of these
// types but an integer, which is a number too, and only a null branch lets null
// match, so it means the same. NSwag reads the `oneOf` as its first branch and
// the OpenAPI Generator TypeScript client as a union, but the `anyOf` as an empty
// class. Zod writes a union of scalars as a `type` list, which becomes an
// `anyOf`, ArkType, Valibot and Pydantic as an `anyOf`, also with an array, as for
// `string | string[]`, and Effect a number as an `anyOf` of it and the strings it
// writes for NaN and the infinities.
export function scalarOneOf(out: Record<string, unknown>, ctx: Context, isNearList = false): void {
  const branches = out.anyOf
  // NSwag reads an `enum` beside an `anyOf` only.
  if (!Array.isArray(branches) || out.oneOf !== undefined || out.enum !== undefined) {
    return
  }
  // Such a `oneOf` as a branch, as a nullable union of them or an Effect
  // number in a union becomes, joins this one. Zod writes the description of
  // a described union in that branch, which then moves here, or gives way to
  // one beside a pair with null. One with null twice rejects null, so it stays.
  const members: unknown[] = []
  const notes: Record<string, unknown> = {}
  for (const branch of branches) {
    if (
      isRecord(branch) &&
      Array.isArray(branch.oneOf) &&
      (isNullBranch(branches[1], out)
        ? isAnnotatedOnly(branch, 'oneOf')
        : canJoin(branch, out, 'oneOf') && canJoin(branch, notes, 'oneOf')) &&
      branch.oneOf.filter((member) => isNullBranch(member, out)).length <= 1
    ) {
      members.push(...branch.oneOf)
      Object.assign(notes, branch)
    } else {
      members.push(branch)
    }
  }
  // A plain object, such as Pydantic's `dict`, gets the `additionalProperties: true`
  // that it has anyway. Without it the Java client also reads a string as one, which
  // then matches two branches. Not beside a list, since the Rust client does not
  // compile a `oneOf` with a list of anything, nor in one, as `string | (string |
  // object)[]`, where `typescript-fetch` does not compile a `oneOf`.
  const takesAny = !isNearList && !members.some((member) => isArraySchema(throughRef(member, ctx)))
  // Effect writes null twice for a nullish value, which the `oneOf` takes
  // once, since null would match both.
  const oneOf: unknown[] = []
  const types = new Set<unknown>()
  let nullable = false
  for (let member of members) {
    if (
      takesAny &&
      isRecord(member) &&
      isAnnotatedOnly(member, 'type') &&
      member.type === 'object'
    ) {
      member = { ...member, additionalProperties: true }
    }
    if (isNullBranch(member, out)) {
      if (nullable) {
        continue
      }
      nullable = true
    } else {
      const type = exclusiveType(member, ctx)
      if (type === undefined || types.has(type)) {
        return
      }
      types.add(type)
    }
    oneOf.push(member)
  }
  // An object among them, as in `string | Pet`, joins where that compiles.
  // OpenAPI Generator writes the `anyOf` as the object alone, so its TypeScript,
  // Rust and Swift clients lose or reject every other value.
  if (
    !(types.has('integer') && types.has('number')) &&
    !(types.has('object') && !oneOf.every((member) => isSafeBranch(member, ctx)))
  ) {
    delete out.anyOf
    Object.assign(out, { ...notes, ...out, oneOf })
    exclusiveUnions.add(out)
  }
}

const MAP_TYPES = new Set(['boolean', 'integer', 'string'])

function isMapValue(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && (isEmptyRecord(value) || MAP_TYPES.has(value.type as string))
}

// The type of every value that a branch takes, also through a `$ref`. An object
// that names no properties, such as `{ type: "object" }`, has none, since
// OpenAPI Generator's Java client also reads a string as one, which then matches
// two branches. Nor does one with a union in it, or a map of numbers or objects, or
// of lists of them or of dates, as `typescript-fetch` or the Java client does not
// compile such a `oneOf`.
function exclusiveType(branch: unknown, ctx: Context): unknown {
  const target = throughRef(branch, ctx)
  if (!isRecord(branch) || !isRecord(target) || target.nullable === true) {
    return undefined
  }
  if (ONE_OF_TYPES.has(target.type as string)) {
    return target.type
  }
  if (!isObject(branch, ctx) || !branchRejectsNull(branch, ctx)) {
    return undefined
  }
  const { additionalProperties: other, allOf, properties } = target
  return !isUnion(target) &&
    (allOf !== undefined ||
      (isRecord(properties) && !isEmptyRecord(properties)) ||
      other === true ||
      isMapValue(other) ||
      (isRecord(other) && isMapValue(other.items) && other.items.format === undefined))
    ? 'object'
    : undefined
}

// The same for a union that a `$ref` points to, as Zod writes a named one, which
// OpenAPI Generator writes as an empty class in TypeScript, Rust and Swift. It
// stays where the `oneOf` makes a client that does not compile: in NSwag when an
// `allOf` holds a `$ref` to it, or when it has no plain branch to go first, and in
// `typescript-fetch` when a branch is not safe.
//
// A `$ref` with only a description or the like, which is an `allOf` by now, gets a
// copy of the `oneOf` instead, also of one in the input. So does one that may be
// null in an array or map, where `typescript-fetch` does not compile the pair, and
// OpenAPI Generator's C# client may read a string as null. Not in a property, where
// `typescript-fetch` reads it, and Kiota reads a copy as only its first type. Returns
// each such place with its union.
export function namedOneOf(
  schemas: Map<object, Record<string, unknown>>,
  ctx: Context,
): Map<Record<string, unknown>, Record<string, unknown>> {
  for (const [input, { anyOf, oneOf }] of schemas) {
    const branches = anyOf ?? oneOf
    if (
      !Array.isArray(branches) ||
      !branches.every((branch) => isSafeBranch(branch, ctx)) ||
      !branches.some((branch) => isPlainScalar(branch, ctx))
    ) {
      schemas.delete(input)
    }
  }
  const copies = new Map<Record<string, unknown>, Record<string, unknown>>()
  if (schemas.size === 0) {
    return copies
  }
  // `members` gets what the `$ref`s in it lead to while it is read.
  const members = new Set<unknown>()
  for (const { schema, input } of composed) {
    const key = schema.allOf ? 'allOf' : schema.oneOf ? 'oneOf' : 'anyOf'
    const branches = Array.isArray(schema[key]) ? schema[key] : []
    const ref = getRef(branches[0])
    const union = ref === undefined ? undefined : schemas.get(resolvePointer(ref, ctx) as object)
    if (
      union !== undefined &&
      (key === 'allOf'
        ? branches.length === 1
        : isNullBranch(branches[1], schema) &&
          elementUnions.has(input) &&
          isAnnotatedOnly(union, union.anyOf ? 'anyOf' : 'oneOf') &&
          untypedRejectsNull(union, ctx)) &&
      isAnnotatedOnly(schema, key) &&
      !refTargets.has(input) &&
      !branchTargets.has(input)
    ) {
      copies.set(schema, union)
    } else if (key === 'allOf') {
      branches.forEach((member) => members.add(member))
    }
  }
  // A union that holds such a place, as one that describes itself in a branch,
  // is not copied, since the copy could miss what goes there, or grow without end.
  for (const [schema, union] of copies) {
    // A pair in the copy of an `allOf` may stay one, which is no harm.
    if (
      holds(
        union,
        (part) =>
          copies.has(part as Record<string, unknown>) &&
          (schema.allOf === undefined || (part as Record<string, unknown>).allOf !== undefined),
      )
    ) {
      copies.delete(schema)
      members.add(Array.isArray(schema.allOf) ? schema.allOf[0] : undefined)
    }
  }
  for (const member of members) {
    const ref = isRecord(member) ? getRef(member) : undefined
    if (ref !== undefined) {
      const target = resolvePointer(ref, ctx) as object
      members.add(target)
      schemas.delete(nullPairs.get(target) ?? target)
    }
  }
  for (const schema of schemas.values()) {
    scalarOneOf(schema, ctx)
    if (exclusiveUnions.has(schema)) {
      const oneOf = schema.oneOf as unknown[]
      const first = oneOf.findIndex((branch) => isPlainScalar(branch, ctx))
      oneOf.unshift(...oneOf.splice(first, 1))
    }
  }
  return copies
}

// Whether NSwag defines the type of a named `oneOf` with this branch first.
function isPlainScalar(branch: unknown, ctx: Context): boolean {
  const target = throughRef(branch, ctx)
  return (
    isRecord(target) &&
    target.type !== 'array' &&
    ONE_OF_TYPES.has(target.type as string) &&
    target.enum === undefined &&
    target.const === undefined &&
    target.allOf === undefined
  )
}

// Whether `typescript-fetch` compiles a `oneOf` with this branch beside others,
// unlike with a date, a set, or an array of unions, such as of the union itself.
//
// The Rust client does not compile one with an array of anything, maps, dates, UUIDs
// or files. But without the `oneOf`, `typescript-fetch` reads the array beside an
// object as `{}`, and the Java client does not compile a union with a map.
export function isSafeBranch(branch: unknown, ctx: Context): boolean {
  const target = throughRef(branch, ctx)
  if (!isRecord(target) || !ONE_OF_TYPES.has(target.type as string)) {
    return exclusiveType(branch, ctx) !== undefined
  }
  const { format, items, type, uniqueItems } = target
  return (
    !String(format).startsWith('date') &&
    (type !== 'array' ||
      (uniqueItems !== true &&
        isRecord(items) &&
        (isEmptyRecord(items) ||
          typeof items.type === 'string' ||
          exclusiveType(items, ctx) !== undefined)))
  )
}

// The types of the values in a list. An integer beside other numbers is a `number`.
export function valueTypes(values: unknown[]): string[] {
  const types = new Set(values.map(valueType))
  if (types.has('number')) {
    types.delete('integer')
  }
  return [...types]
}

export function holdsOnly(value: unknown, name: string): boolean {
  return isRecord(value) && typeof value[name] === 'string' && hasOnly(value, (key) => key === name)
}
