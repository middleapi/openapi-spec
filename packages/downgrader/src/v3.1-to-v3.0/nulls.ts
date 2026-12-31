import type { Context } from '../shared'
import { getRef, hasType, isRecord, resolvePointer } from '../shared'
import type { Unchecked } from './keywords'
import {
  EVERY_TYPE,
  hasObjectType,
  hasOnly,
  isAnnotatedOnly,
  isAnnotation,
  isOnlyNull,
  NOT_NULLABLE_KEYWORDS,
  ONE_OF_TYPES,
  repeats,
  singleType,
  takesWholeType,
  withoutUndefined,
} from './keywords'
import { getAnnotatedRef, isInlined, wholeOf } from './references'
import { cutHolders, nullPairs, unsettled } from './state'
import { keptType } from './types'

// The schema that a chain of `$ref`s from `value` ends at. A `$ref` back into
// a target being inlined is cut to `{}`, which keeps nothing, and so is a
// `$ref` whose chain of `$ref`s reaches one, or that a copy reused here cut.
// What `nullPair` widens takes both null and the rest, so it tells nothing either.
// It ends at `{ type: "array", $ref }` when the `$ref` leads to another type. Nothing
// matches both, so authors mean a list of the target, which it becomes.
export function follow(value: unknown, ctx: Context): unknown {
  const visited = new Set<string>()
  let target = value
  let list: Record<string, unknown> | undefined
  for (let ref = getRef(target); ref !== undefined; ref = getRef(target)) {
    if (
      visited.has(ref) ||
      cutHolders.has(target) ||
      nullPair(target) !== undefined ||
      (isInlined(ref, ctx) && ctx.inlining.has(resolvePointer(ref, ctx)))
    ) {
      return undefined
    }
    visited.add(ref)
    const { type, items, prefixItems } = target as Record<string, unknown>
    if (singleType(type) === 'array' && !isRecord(items) && prefixItems === undefined) {
      list = target as Record<string, unknown>
    }
    target = resolvePointer(ref, ctx)
  }
  if (nullPair(target) !== undefined) {
    return undefined
  }
  const type = list && isRecord(target) ? singleType(target.type) : undefined
  return (type !== undefined && type !== 'array') || (list && isObject(target, ctx)) ? list : target
}

// Only null matches it. 3.0 admits null only through `nullable`, which
// needs a `type` beside it, and code generators drop a bare `enum: [null]`. As
// a string, OpenAPI Generator would merge it into the string enum beside it, and
// ogen could not tell the two apart.
export function onlyNull(): Record<string, unknown> {
  return { type: 'boolean', nullable: true, enum: [null] }
}

// A 3.1 schema of only a `type` or `enum` that admits null alone.
export function isNullSchema(schema: unknown): boolean {
  return (
    isRecord(schema) &&
    (schema.type === 'null' || isOnlyNull(schema.enum)) &&
    hasOnly(
      schema,
      (key) =>
        (key === 'type' && schema.type === 'null') ||
        (key === 'enum' && isOnlyNull(schema.enum)) ||
        isAnnotation(key),
    )
  )
}

// Only null matches the branch, as `{ type: "null" }` becomes, and its other
// keywords repeat the schema around it, or only document null, as Lithic and
// Mailgun write a `description` of the null case.
export function isNullBranch(
  value: unknown,
  out: Record<string, unknown>,
): value is Record<string, unknown> {
  if ((value as Unchecked)?.nullable !== true || !isRecord(value) || !isOnlyNull(value.enum)) {
    return false
  }
  for (const name in value) {
    if (
      name !== 'type' &&
      name !== 'nullable' &&
      name !== 'enum' &&
      name !== 'title' &&
      name !== 'description' &&
      name !== 'example' &&
      !name.startsWith('x-') &&
      Object.hasOwn(value, name) &&
      !repeats(out, value, name)
    ) {
      return false
    }
  }
  return true
}

// A 3.1 `type` that names `"null"`, or an `enum` of null and more without a
// `type`, as ASP.NET writes a nullable one, with nothing beside it that null
// could fail. An `enum` beside such a `type` that lacks null gets it.
function acceptsNull(schema: unknown): boolean {
  return (
    isRecord(schema) &&
    (hasType(schema.type, 'null') ||
      (schema.type === undefined &&
        Array.isArray(schema.enum) &&
        schema.enum.length > 1 &&
        schema.enum.includes(null))) &&
    schema.const === undefined &&
    !NOT_NULLABLE_KEYWORDS.some((name) => name !== 'enum' && schema[name] !== undefined)
  )
}

// A 3.1 schema that null passes: `true`, one that `acceptsNull`, or only
// annotations and a tag, as ASP.NET writes some base classes, beside an `anyOf`
// with such a branch, as Zod and Pydantic write a nullable schema, or beside
// nothing at all.
export function admitsNull(schema: unknown): boolean {
  return (
    schema === true ||
    acceptsNull(schema) ||
    (isRecord(schema) &&
      hasOnly(
        schema,
        (name) =>
          isAnnotation(name) ||
          name === 'discriminator' ||
          (name === 'anyOf' && Array.isArray(schema.anyOf) && schema.anyOf.some(acceptsNull)),
      ))
  )
}

// A `type` with no `nullable: true` beside it, in 3.1 or 3.0, rejects null.
function rejectsNull(schema: unknown): boolean {
  if (!isRecord(schema) || schema.nullable === true) {
    return false
  }
  const { type } = schema
  return Array.isArray(type)
    ? type.length > 0 && type.every((item) => typeof item === 'string' && item !== 'null')
    : typeof type === 'string' && type !== 'null'
}

// The schema that `schema` stands for, read through its `$ref`, which keeps
// nothing where a copy cut it to `{}`. What `nullPair` reads as nullable tells
// nothing either. Its `type` is the one that 3.0 keeps.
// One of `"array"` beside the `$ref` makes a list of its target.
export function throughRef(schema: unknown, ctx: Context): unknown {
  const ref = getRef(schema)
  let target = schema
  const isList = singleType((schema as Unchecked)?.type) === 'array'
  if (ref !== undefined && !isList && nullPair(schema) === undefined) {
    target = cutHolders.has(schema) ? undefined : resolvePointer(ref, ctx)
    // A schema that is only a `$ref` into its own `$defs` becomes that definition.
    // Another `$ref` to the definition can take null too, by a `nullable: true` beside it.
    const definition = getRef(target)
    const whole = definition === undefined ? undefined : wholeOf(definition, ctx)
    if (whole !== undefined && resolvePointer(whole, ctx) === target) {
      target = resolvePointer(definition!, ctx)
    }
  }
  if (nullPair(target) !== undefined) {
    return undefined
  }
  const type = isRecord(target) ? keptType(target, ctx) : undefined
  return isRecord(target) && type !== target.type ? { ...target, type } : target
}

// A schema that rejects null by its `type`, read through one `$ref`.
function refRejectsNull(schema: unknown, ctx: Context): boolean {
  return rejectsNull(throughRef(schema, ctx))
}

// A schema that rejects null by its `type`, or a `$ref` to one that rejects
// null with or without a `type`.
function keptRejectsNull(schema: unknown, ctx: Context): boolean {
  return (
    refRejectsNull(schema, ctx) ||
    (getRef(schema) !== undefined && untypedRejectsNull(throughRef(schema, ctx), ctx))
  )
}

// Whether a schema with no `type` rejects null all the same: an `enum` or `const`
// without null, as msgspec writes an `Enum`, an `allOf` with a member that
// rejects null, as OData writes a derived object, or a union whose branches each
// do, as Zod writes a registered union.
export function untypedRejectsNull(schema: unknown, ctx: Context): boolean {
  if (!isRecord(schema) || schema.type !== undefined) {
    return false
  }
  // A `const` takes the place of any `enum` in 3.0, so it decides alone.
  if (schema.const !== undefined) {
    return schema.const !== null
  }
  const branches = schema.anyOf ?? schema.oneOf
  return (
    (Array.isArray(schema.enum) && !schema.enum.includes(null)) ||
    (Array.isArray(schema.allOf) && schema.allOf.some((member) => refRejectsNull(member, ctx))) ||
    (Array.isArray(branches) &&
      branches.length > 0 &&
      branches.every((branch) => refRejectsNull(branch, ctx)))
  )
}

// A schema with an `"object"` `type`, read through one `$ref`.
function isObjectBranch(schema: unknown, ctx: Context): boolean {
  const target = throughRef(schema, ctx)
  return isRecord(target) && hasType(target.type, 'object')
}

// A `$ref` to a `oneOf` with an object branch, as Zod names a discriminated union.
export function isObjectUnion(schema: unknown, ctx: Context): boolean {
  const target = getRef(schema) === undefined ? undefined : throughRef(schema, ctx)
  return (
    isRecord(target) &&
    Array.isArray(target.oneOf) &&
    target.oneOf.some((branch) => isObjectBranch(branch, ctx))
  )
}

// An inline union whose branches each reject null, as Pydantic writes an
// `Optional` tagged union, and Valibot and Zod a nullable union, with a branch
// that `scalarOneOf` does not take, which then makes a nullable union of
// scalars one flat `oneOf` instead, as Effect writes a nullable number.
function unionRejectsNull(schema: Record<string, unknown>, ctx: Context): boolean {
  const branches = schema.anyOf ?? schema.oneOf
  return (
    Array.isArray(branches) &&
    untypedRejectsNull(schema, ctx) &&
    branches.some((branch) => !isRecord(branch) || !ONE_OF_TYPES.has(branch.type as string))
  )
}

// Whether a converted schema takes null beside other values. A nullable union
// of literals without null became an `enum` that rejects it.
export function takesNull(schema: unknown): schema is Record<string, unknown> {
  return (
    isRecord(schema) &&
    schema.nullable === true &&
    !isOnlyNull(schema.enum) &&
    !(Array.isArray(schema.enum) && !schema.enum.includes(null)) &&
    !NOT_NULLABLE_KEYWORDS.some((name) => name !== 'enum' && schema[name] !== undefined)
  )
}

export function withoutNull(schema: Record<string, unknown>): Record<string, unknown> {
  const { nullable: _, ...rest } = schema
  if (Array.isArray(rest.enum)) {
    rest.enum = rest.enum.filter((value) => value !== null)
  }
  return rest
}

// Whether the branches are one for each type, as Payload writes a JSON field in
// a `type` list and Connect a `google.protobuf.Value`. Its arrays and objects may
// hold the union itself, as in `z.json()`. NSwag reads such a union as its first
// branch, ogen stops at it, and others write a class for it.
export function takesAnyValue(
  branches: unknown[],
  out: Record<string, unknown>,
  isSelf: (ref: string | undefined) => boolean,
): boolean {
  return (
    branches.length === EVERY_TYPE.length &&
    EVERY_TYPE.every((type) =>
      branches.some((branch) =>
        type === 'null' ? isNullBranch(branch, out) : takesWholeType(branch, type, isSelf),
      ),
    )
  )
}

// A `$ref` rejects null when its target does, with or without a `type`, an inline
// union when each of its branches does, and an `allOf` when any of its members
// does, such as the `$ref` with siblings that Zod writes for a described
// reference, or either side of an intersection.
export function branchRejectsNull(branch: unknown, ctx: Context): boolean {
  return (
    keptRejectsNull(branch, ctx) ||
    (isRecord(branch) &&
      (unionRejectsNull(branch, ctx) ||
        (Array.isArray(branch.allOf) &&
          branch.allOf.some((member) => keptRejectsNull(member, ctx)))))
  )
}

export function isObject(schema: unknown, ctx: Context): boolean {
  const target = throughRef(schema, ctx)
  return (
    hasObjectType(target) ||
    (isRecord(target) &&
      Array.isArray(target.allOf) &&
      target.allOf.some((member) => hasObjectType(throughRef(member, ctx))))
  )
}

// Beside a nullable `type`, one of the branches can take null instead of a
// branch of its own, which Kiota reads as a boolean, datamodel-code-generator as
// an enum, and Hey API's Zod schemas as any value. It is copied, as other schemas
// can share it. A union can hold itself, so only one inside another is read.
export function branchesWithNull(branches: unknown[], isInner: boolean): unknown[] | undefined {
  if (branches.every(rejectsNull)) {
    for (const [index, branch] of branches.entries()) {
      const taker = withNull(branch as Record<string, unknown>, isInner)
      if (taker !== undefined) {
        return branches.map((other, at) => (at === index ? taker : other))
      }
    }
  }
  return undefined
}

function withNull(
  schema: Record<string, unknown>,
  isInner: boolean,
): Record<string, unknown> | undefined {
  const [key, ...others] = NOT_NULLABLE_KEYWORDS.filter((name) => Object.hasOwn(schema, name))
  const taker: Record<string, unknown> = { ...schema, nullable: true }
  if (key !== undefined) {
    const inner = !isInner && others.length === 0 && (key === 'anyOf' || key === 'oneOf')
    const branches =
      inner && Array.isArray(schema[key]) ? branchesWithNull(schema[key], true) : undefined
    if (branches === undefined) {
      return undefined
    }
    taker[key] = branches
  }
  unsettled.push(taker)
  return taker
}

// Apart from `readNullPair`, since it runs for every schema.
export function nullPair(value: unknown): Record<string, unknown> | undefined {
  const { type, nullable, allOf } = (value ?? {}) as Record<string, unknown>
  if ((type !== 'null' && nullable !== true && allOf === undefined) || !isRecord(value)) {
    return undefined
  }
  const notes = allOf === undefined ? undefined : nullableNotes(allOf)
  const isComposed = (value.$ref ?? allOf ?? value.anyOf ?? value.oneOf) !== undefined
  return notes !== undefined || (isComposed && (nullable === true || type === 'null'))
    ? readNullPair(value, notes)
    : undefined
}

// `type: "null"` beside a `$ref`, an `allOf`, or a union, as swagger-core and
// Swashbuckle write a nullable one, matches at most null, and a 3.0-style
// `nullable: true`, as tsoa and OpenAI write it, means nothing in 3.1. Nor does
// null pass an `allOf` of a `$ref` and a nullable `type`, as zod-to-openapi
// writes a nullable reference for Hono, or one that ends with null alone, as
// swagger-php writes a nullable `allOf`. All are read as the `anyOf` their
// author meant.
function readNullPair(
  value: Record<string, unknown>,
  notes: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  const {
    type,
    nullable: _,
    ...rest
  }: Record<string, unknown> = {
    ...notes,
    ...withoutUndefined(value),
    ...(notes && { allOf: (value.allOf as unknown[]).slice(0, -1) }),
  }
  const { allOf } = rest
  if (type !== 'null' && (type !== undefined || hasNullBranch(rest.anyOf ?? rest.oneOf))) {
    return undefined
  }
  let pair = nullPairs.get(value)
  if (pair === undefined) {
    const entries = Object.entries(rest)
    const other = Object.fromEntries(entries.filter(([key]) => !isAnnotation(key)))
    // An `allOf` of one only made room for its siblings.
    const isWrapper = Array.isArray(allOf) && allOf.length === 1 && Object.keys(other).length === 1
    pair = {
      ...Object.fromEntries(entries.filter(([key]) => isAnnotation(key))),
      anyOf: [isWrapper ? allOf[0] : other, { type: 'null' }],
    }
    nullPairs.set(value, pair)
  }
  return pair
}

// What the last member of an `allOf` notes about it, if it only adds null.
function nullableNotes(allOf: unknown): Record<string, unknown> | undefined {
  if (!Array.isArray(allOf) || allOf.length < 2) {
    return undefined
  }
  const member: unknown = allOf.at(-1)
  if (
    !isRecord(member) ||
    !(
      member.type === 'null' ||
      (allOf.length === 2 &&
        getRef(allOf[0]) !== undefined &&
        (hasType(member.type, 'null') || member.nullable === true))
    ) ||
    !isAnnotatedOnly(member, 'type', 'nullable')
  ) {
    return undefined
  }
  const { type: _type, nullable: _nullable, ...notes } = withoutUndefined(member)
  return notes
}

function hasNullBranch(branches: unknown): boolean {
  return (
    Array.isArray(branches) &&
    branches.some((branch) => isRecord(branch) && hasType(branch.type, 'null'))
  )
}

// A component that is a nullable `$ref`, as Zod names the `Node.nullable()` of a
// recursive schema, takes the place of `value`, a `$ref` to it. Code generators
// write such a component as a type of its own, which NSwag never defines.
export function namedPair(
  value: unknown,
  pair: Record<string, unknown>,
  ctx: Context,
): object | undefined {
  const key = pair.anyOf !== undefined ? 'anyOf' : 'oneOf'
  const branches = pair[key]
  if (
    !Array.isArray(branches) ||
    branches.length !== 2 ||
    !branches.some(isNullSchema) ||
    !branches.some((branch) => getAnnotatedRef(branch, ctx) !== undefined) ||
    !isAnnotatedOnly(pair, key) ||
    getAnnotatedRef(value, ctx) === undefined
  ) {
    return undefined
  }
  const { $ref: _, ...notes } = withoutUndefined(value as Record<string, unknown>)
  return { ...pair, ...notes }
}
