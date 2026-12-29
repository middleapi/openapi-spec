import { getRef, isRecord } from '../shared'
import {
  CHECKS,
  hasOnly,
  hasTypeOf,
  isAnnotatedOnly,
  isAnnotation,
  isCheck,
  isCheckedType,
  jsonKey,
  omitKeys,
  repeats,
} from './keywords'
import { isNullBranch } from './nulls'

export const WIDEST: Record<string, (...limits: number[]) => number> = {
  minimum: Math.min,
  exclusiveMinimum: Math.min,
  minLength: Math.min,
  maximum: Math.max,
  exclusiveMaximum: Math.max,
  maxLength: Math.max,
}

const STRING_KINDS = new Set(['format', 'pattern', 'contentEncoding'])

// Schemas that differ only in their limits, as a latitude and a longitude do,
// or numbers that also differ in type or format, as a time and a value do,
// become one with the widest: many code generators write an empty class for a
// union of them. A limit that one of them lacks is dropped, and so is a `format`,
// `pattern`, or encoding that strings do not share, as an id and a date do not.
// A file stays apart, since clients read one only from its `format`.
export function joinLimits(schemas: unknown[]): unknown {
  const types = schemas.map((schema) => isRecord(schema) && schema.type)
  const areNumbers = types.every((type) => type === 'integer' || type === 'number')
  const valuesOf = (key: string) =>
    new Set(schemas.map((schema) => (schema as Record<string, unknown>)[key]))
  const areStrings =
    types.every((type) => type === 'string') &&
    !['format', 'contentEncoding'].some((key) => valuesOf(key).has('binary'))
  const others = schemas.map((schema) =>
    omitKeys(
      schema,
      (key) =>
        isAnnotation(key) ||
        Object.hasOwn(WIDEST, key) ||
        (areNumbers && (key === 'type' || key === 'format')) ||
        (areStrings && STRING_KINDS.has(key) && valuesOf(key).size > 1),
    ),
  )
  if (new Set(others.map(jsonKey)).size > 1) {
    return undefined
  }
  const joined = others[0] as Record<string, unknown>
  if (areNumbers) {
    joined.type = types.includes('number') ? 'number' : 'integer'
    // Many code generators read a number without a format with 32 bits.
    const widest = joined.type === 'number' ? 'double' : 'int64'
    const formats = valuesOf('format')
    const format = formats.size > 1 ? widest : [...formats][0]
    if (format !== undefined) {
      joined.format = format
    }
  }
  for (const [key, widest] of Object.entries(WIDEST)) {
    const limits = schemas.map((schema) => (schema as Record<string, unknown>)[key])
    if (limits.every((limit) => typeof limit === 'number')) {
      joined[key] = widest(...limits)
    }
  }
  return joined
}

// After the members the `allOf` already holds.
export function addAllOf(out: Record<string, unknown>, member: unknown): void {
  out.allOf = [...(Array.isArray(out.allOf) ? out.allOf : []), member]
}

export function addAnyOf(out: Record<string, unknown>, variants: unknown[]): void {
  if (out.anyOf === undefined) {
    out.anyOf = variants
  } else {
    addAllOf(out, { anyOf: variants })
  }
}

// A union or an `allOf` of one schema gives way to it when only annotations sit
// beside it, keywords that it repeats, or a `type` or `format` that it lacks.
// Beside a union also other limits, as Litestar writes an optional field
// `Annotated[str, Meta(max_length=5)] | UnsetType`. `joinChecks` joins those of
// an `allOf`. An annotation there describes the whole, so it wins. NSwag and
// oapi-codegen otherwise write a class around the schema, and Kiota gives
// several such schemas the same class or loses the properties.
export function unwrap(out: Record<string, unknown>, key: 'allOf' | 'anyOf' | 'oneOf'): void {
  const [member] = out[key] as unknown[]
  if (
    isRecord(member) &&
    getRef(member) === undefined &&
    // Beside a `type` without it, null stays out.
    (out.type === undefined || member.nullable === out.nullable) &&
    hasOnly(
      out,
      (name) =>
        name === key ||
        isAnnotation(name) ||
        repeats(member, out, name) ||
        ((name === 'type' || name === 'format' || (key !== 'allOf' && CHECKS.has(name))) &&
          member[name] === undefined),
    )
  ) {
    delete out[key]
    Object.assign(out, { ...member, ...out })
  }
}

// The member of a branch that is an `allOf` of one, as a described `$ref`
// becomes, which Zod and utoipa write for a nullable reference. The annotations
// that the union around it lacks move there. Code generators read a description
// only there, and Kiota the type of the `$ref`. In an `allOf`, as utoipa writes
// a flattened field, Kiota then keeps the name of the schema around it.
export function unwrapAllOf(branch: unknown, out: Record<string, unknown>): unknown {
  if (
    !isRecord(branch) ||
    !Array.isArray(branch.allOf) ||
    branch.allOf.length !== 1 ||
    !isAnnotatedOnly(branch, 'allOf')
  ) {
    return branch
  }
  const { allOf, ...annotations } = branch
  Object.assign(out, { ...annotations, ...out })
  return (allOf as unknown[])[0]
}

// The branches of a union that hold only checks of the scalar beside them, as
// in a string that is an `ipv4` or an `ipv6`, get its `type`. Code generators
// read one without as a value of any type, and OpenAPI Generator writes the
// union as a type it never defines.
export function typeChecks(schema: Record<string, unknown>, key: 'anyOf' | 'oneOf'): void {
  const { type } = schema
  const branches = schema[key]
  if (Array.isArray(branches) && isCheckedType(type)) {
    const nullable =
      schema.nullable === true &&
      (key === 'oneOf' || !branches.some((branch) => isNullBranch(branch, schema)))
    schema[key] = branches.map((branch) =>
      isCheck(branch) && !isAnnotatedOnly(branch)
        ? { type, ...(nullable && { nullable }), ...branch }
        : branch,
    )
  }
}

// Moves the members of an `allOf` into the schema around it where they fit. Zod
// writes a string with several patterns, and Effect the checks after a
// description, as members that have no `type`, which code generators read as a
// value of any type. Zod's `.and()` and TypeBox's `Intersect` write the `type` in
// each member instead, and malli's `:and` in one beside a `{}`, which NSwag and
// Kiota read as a class.
export function joinChecks(schema: Record<string, unknown>): void {
  if (!Array.isArray(schema.allOf)) {
    return
  }
  const allOf: typeof schema.allOf = schema.allOf.map((member) => unwrapAllOf(member, schema))
  const typed = allOf.find((member) => isRecord(member) && isCheckedType(member.type))
  if (
    schema.type === undefined &&
    typed !== undefined &&
    allOf.every((member) => isCheck(member) || hasTypeOf(member, typed))
  ) {
    schema.type = typed.type
    if (typed.nullable === true) {
      schema.nullable = true
    }
  }
  const { type, nullable } = schema
  const isChecked = isCheckedType(type)
  const members: unknown[] = []
  for (const member of allOf) {
    // A member of only annotations or checks, as authors write beside a `$ref`, joins
    // any schema. So does an empty one, such as one that held only the `if` and
    // `then` 3.0 lacks, which Redocly warns on.
    const joins =
      isCheck(member) || (isChecked && hasTypeOf(member, schema) && isCheck(member, type))
    if (
      joins &&
      Object.keys(member).every(
        (name) => !Object.hasOwn(schema, name) || repeats(schema, member, name),
      )
    ) {
      Object.assign(schema, member)
    } else if (joins && isChecked) {
      // It stays, as a keyword of it is taken, and gets the schema's `type`.
      members.push({ type, ...(nullable === true && { nullable }), ...member })
    } else {
      members.push(member)
    }
  }
  if (members.length === 0) {
    delete schema.allOf
  } else {
    schema.allOf = members
    if (members.length === 1) {
      unwrap(schema, 'allOf')
    }
  }
}
