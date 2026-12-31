// How the `$ref`s of the input are read: which stay, and which give way to their target.

import type { Context } from '../shared'
import { getRef, isRecord, resolvePointer } from '../shared'
import { hasOnly, holds, IDENTIFIER_KEYWORDS, isAnnotation, jsonKey, singleType } from './keywords'
import { movedRefs, state } from './state'

// A `$ref` to anything but a schema component is replaced by its target, unless it
// already dangles. The conversion can move or remove what it points at, OpenAPI
// Generator and oapi-codegen stop at many, and clients do not compile with others. One
// back into its own target stays where that keeps its place, as it would never end.
export function isInlined(ref: string, ctx: Context): boolean {
  // Most name a schema component of the document. A `%2F` is a slash, so more
  // follows the name.
  if (
    state.schemaRoot === undefined &&
    ref.startsWith('#/components/schemas/') &&
    ref.lastIndexOf('/') === 20 &&
    !/%2f/i.test(ref)
  ) {
    return false
  }
  const target = resolvePointer(ref, ctx)
  return (
    target !== undefined &&
    !(
      KEEPS_PLACE.test(ref) &&
      !movedRefs.has(ref) &&
      (ctx.inlining.has(target) || holds(target, (part) => getRef(part) === ref))
    )
  )
}

// A schema component, the `schema` of a body or parameter, or the root of a schema, or
// a property in one of these.
const KEEPS_PLACE =
  /^#(?:\/components\/schemas\/[^/]+|\/(?:paths|components\/(?!schemas\/|pathItems\/|x-)[^/]+)\/.+\/schema)?(?:\/properties\/[^/%]+)*$/

// Whether a discriminator still picks a branch in 3.0. Beside none of `oneOf`,
// `anyOf` and `allOf`, it does nothing, as Pydantic writes one beside the `$ref`
// of a tagged union with a single member, but 3.0 tools would apply it to the
// `allOf` the `$ref` becomes, or the `anyOf` a `type` list does, and reject what
// lacks the tag. It picks only among named components, not the targets that
// replace `$ref`s into `$defs`, as Pydantic and msgspec write a tagged union. Its
// `mapping` into them would dangle, which validators that follow it reject. Nor
// does it pick an inline branch, as OpenAI and ImageKit write, where oapi-codegen
// stops, and OpenAPI Generator leaves the branch out. Inline branches of a base
// with `properties` only restrict what extends it.
export function keepsDiscriminator(schema: Record<string, unknown>, ctx: Context): boolean {
  const { type } = schema
  return (
    (schema.oneOf !== undefined ||
      schema.anyOf !== undefined ||
      schema.allOf !== undefined ||
      (typeof schema.$ref !== 'string' &&
        !(
          Array.isArray(type) && type.filter((item) => item !== 'null' && item !== null).length > 1
        ))) &&
    ![schema.oneOf, schema.anyOf].some(
      (branches) =>
        Array.isArray(branches) &&
        branches.some((branch) => {
          const ref = getAnnotatedRef(branch, ctx)
          return ref === undefined ? schema.properties === undefined : isInlined(ref, ctx)
        }),
    )
  )
}

// Whether a key beside a `$ref` restricts nothing, so that the `$ref` can stay
// bare, not in an `allOf` with nothing beside it: an identifier, or the
// `definitions` zod-to-json-schema writes; a `discriminator`, as Exa writes; a
// 3.0-style `nullable`, which means nothing in 3.1, and which 3.0 keeps only
// beside a single `type`, as aide writes it; or a keyword that the target holds
// too, such as the `type` that Better Auth and OpenAI write, or all of them, as
// Zod writes for a named schema described twice, unless a 3.0-style `nullable`
// lets the target take null in 3.0. So is a `type` that the target rules out.
function isRemovedBesideRef(value: Record<string, unknown>, key: string, ctx: Context): boolean {
  return (
    IDENTIFIER_KEYWORDS.has(key) ||
    key === 'discriminator' ||
    (key === 'nullable' && value.type === undefined) ||
    (key === 'type' && hasOtherType(value, ctx)) ||
    (!isAnnotation(key) && repeatsTarget(value, key, ctx))
  )
}

// Whether the `type` beside a `$ref` is not the target's, as Uber Eats writes
// `type: "object"` beside one to a list. Nothing matches both, and tools read the
// target.
export function hasOtherType(value: unknown, ctx: Context): boolean {
  const { $ref, type } = value as Record<string, unknown>
  return type !== undefined && isOtherType(type, resolvePointer($ref as string, ctx))
}

// One of `"array"` beside a `$ref` makes a list of its target.
export function isOtherType(type: unknown, target: unknown): boolean {
  const other = isRecord(target) ? singleType(target.type) : undefined
  return (
    typeof type === 'string' &&
    other !== undefined &&
    type !== other &&
    type !== 'array' &&
    type !== 'null' &&
    !(isNumeric(type) && isNumeric(other))
  )
}

function isNumeric(type: unknown): boolean {
  return type === 'number' || type === 'integer'
}

// Keywords that reject more without the others beside them, as
// `additionalProperties` does without `properties`.
const NEEDS_OTHERS = new Set(['additionalProperties', 'items'])

function repeatsTarget(value: Record<string, unknown>, key: string, ctx: Context): boolean {
  const target = resolvePointer(value.$ref as string, ctx)
  const isSame = (name: string) =>
    jsonKey(value[name]) === jsonKey((target as Record<string, unknown>)[name])
  return (
    isRecord(target) &&
    target.nullable !== true &&
    isSame(key) &&
    (!NEEDS_OTHERS.has(key) || hasOnly(target, (name) => isAnnotation(name) || isSame(name)))
  )
}

// The `$ref` of a schema that holds only annotations beside it, or nothing, as
// the Anthropic API writes `examples` beside a `$ref` to a tagged union.
export function getAnnotatedRef(value: unknown, ctx: Context): string | undefined {
  const ref = getRef(value)
  return ref !== undefined &&
    hasOnly(
      value as Record<string, unknown>,
      (key) =>
        key === '$ref' ||
        isAnnotation(key) ||
        isRemovedBesideRef(value as Record<string, unknown>, key, ctx),
    )
    ? ref
    : undefined
}

// Whether `value` is a `$ref` beside only annotations to a schema with a
// `discriminator`, as OpenAI and Adyen describe a property holding a tagged
// union. It stays a bare `$ref`, as a branch does. 3.0 reads an `allOf` that
// holds it as one of the schemas the discriminator picks among, so
// openapi-typescript leaves out the tag, and Hey API pins it to the name of the
// schema around it when the target has no `oneOf`. Hey API pins the tag of a
// subtype too, one whose `allOf` holds a `$ref` to such a schema, as the NPP API
// describes a GeoJSON point.
export function isTaggedRef(value: unknown, ctx: Context): boolean {
  return getAnnotatedRef(value, ctx) !== undefined && isTagged({ allOf: [value] }, ctx, new Set())
}

function isTagged(schema: Record<string, unknown>, ctx: Context, seen: Set<unknown>): boolean {
  if (schema.discriminator !== undefined && keepsDiscriminator(schema, ctx)) {
    return true
  }
  seen.add(schema)
  return (
    Array.isArray(schema.allOf) &&
    schema.allOf.some((member) => {
      const ref = getRef(member)
      const target = ref === undefined || isInlined(ref, ctx) ? undefined : resolvePointer(ref, ctx)
      return isRecord(target) && !seen.has(target) && isTagged(target, ctx, seen)
    })
  )
}

const WHOLE_DEFS_REF = /^(#(?:\/components\/schemas\/[^/]+)?)\/(?:\$defs|definitions)\//

// A schema that is only a `$ref` into its own `$defs`, as Pydantic, ArkType and
// TypeBox write a recursive one, becomes that definition, so a `$ref` inside can
// name the schema. Not in a deeper place, as Hey API and OpenAPI Generator fail
// on a `$ref` to one.
export function wholeOf(ref: string, ctx: Context): string | undefined {
  const whole = WHOLE_DEFS_REF.exec(ref)?.[1]
  const schema = whole && resolvePointer(whole, ctx)
  return isRecord(schema) &&
    schema.$ref === ref &&
    getRef(resolvePointer(ref, ctx)) === undefined &&
    hasOnly(schema, (key) => key === '$ref' || IDENTIFIER_KEYWORDS.has(key) || isAnnotation(key)) &&
    // A `%2F` in the name can point into a `$defs`, which is left out.
    !/%2f/i.test(ref)
    ? whole
    : undefined
}

export function isBareRef(value: Record<string, unknown>, ctx: Context): boolean {
  return hasOnly(value, (key) => key === '$ref' || isRemovedBesideRef(value, key, ctx))
}

// The `$ref` of a converted schema, which 3.0 puts in an `allOf` beside siblings.
function aliasRef(schema: unknown): string | undefined {
  const [member] = isRecord(schema) && Array.isArray(schema.allOf) ? schema.allOf : [schema]
  return getRef(member)
}

// A chain of `$ref`s from `schema` that comes back to it.
export function leadsBack(schema: Record<string, unknown>, ctx: Context): boolean {
  const seen = new Set<string>()
  for (let ref = aliasRef(schema); ref !== undefined && !seen.has(ref);) {
    seen.add(ref)
    const next = resolvePointer(ref, ctx)
    if (next === schema) {
      return true
    }
    ref = aliasRef(next)
  }
  return false
}
