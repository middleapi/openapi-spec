// How the `$ref`s of the input are read: which stay, and which give way to their target.

import type { Context } from '../shared'
import { getRef, isRecord, resolvePointer } from '../shared'
import {
  becomesExtension,
  hasOnly,
  IDENTIFIER_KEYWORDS,
  isAnnotation,
  jsonKey,
  mayApply,
  singleType,
} from './keywords'
import { nullPair } from './nulls'
import { anchored, state } from './state'

// The schemas before each `allOf`, `anyOf` or `oneOf` in the path of a `$ref`.
export function branchHolders(ref: string, ctx: Context): unknown[] {
  return holdersOf(ref, /\/(?:all|any|one)Of\//g, ctx)
}

function holdersOf(ref: string, keyword: RegExp, ctx: Context): unknown[] {
  return Array.from(ref.matchAll(keyword), ({ index }) => resolvePointer(ref.slice(0, index), ctx))
}

// A `$ref` into a removed part or keyword, or into any `items` or
// `additionalProperties`, which the conversion can replace with another schema,
// is replaced by its target, unless it already dangles. So is one that
// percent-encodes a character, which `find` decodes, as it can hide those
// segments, such as `#/%24defs/Pet`, unless it names a schema component. The
// segment after `#/components/<type>/` is a name, so a component named `items`
// is not one.
export function isInlined(ref: string, ctx: Context): boolean {
  // Most name a schema component of the document, which stays. A `%2F` is a
  // slash, so more follows the name.
  const isNamed =
    state.schemaRoot === undefined &&
    ref.startsWith('#/components/schemas/') &&
    ref.lastIndexOf('/') === 20 &&
    !/%2f/i.test(ref)
  return !isNamed && isReplaced(ref, ctx)
}

function isReplaced(ref: string, ctx: Context): boolean {
  let keywords = ref
  // Extensions pass through unconverted, so a target kept in one, as Stoplight
  // bundles files into `x-ext`, is converted where a `$ref` uses it.
  let unconverted = ref.startsWith('#/x-') || ref.startsWith('#/components/x-')
  if (ctx.root === state.schemaRoot) {
    // A key of a schema root that no keyword names becomes an extension too.
    unconverted ||= ref.startsWith('#/') && becomesExtension(ref.slice(1))
  } else if (ref.startsWith('#/components/')) {
    const name = ref.indexOf('/', 13) + 1
    const end = ref.indexOf('/', name)
    keywords = name === 0 || end === -1 ? '' : ref.slice(end)
    // As when NocoDB groups schemas under one component.
    if (keywords !== '' && ref.startsWith('#/components/schemas/')) {
      unconverted = becomesExtension(keywords)
    }
  }
  // Ripjar writes the `components` of a schema into one under `paths`.
  const at = ref.startsWith('#/components/schemas/') ? -1 : ref.indexOf('/schema/')
  unconverted ||= at !== -1 && becomesExtension(ref.slice(at + 7))
  return (
    (unconverted ||
      ref.includes('%') ||
      // The removed parts, spelled out, as a callback for each `$ref` costs
      // about 3% of the instructions of a conversion.
      ref.startsWith('#/webhooks/') ||
      ref.startsWith('#/components/pathItems/') ||
      ((INTO_PARTS.test(ref) || anchored.has(ref)) &&
        !ctx.inlining.has(resolvePointer(ref, ctx))) ||
      // Empty for most, for which the pattern need not be compiled.
      (keywords !== '' && INTO_REPLACED.test(keywords)) ||
      // Its union or `allOf` moves into a branch.
      (ref.includes('Of/') && branchHolders(ref, ctx).some((holder) => nullPair(holder))) ||
      // They go beside another `type` than `"object"`.
      (ref.includes('/properties/') &&
        holdersOf(ref, /\/properties\//g, ctx).some(
          (holder) => isRecord(holder) && !mayApply('properties', holder),
        ))) &&
    resolvePointer(ref, ctx) !== undefined
  )
}

// OpenAPI Generator stops at a schema `$ref` into a parameter, body or response.
// With one to a whole one, which is no schema, many clients do not compile.
// One back into the target being written in place stays, as that would never end.
const INTO_PARTS =
  /^#\/components\/(?!schemas\/|securitySchemes\/)[^/]+\/(?:[^/]+$|.+\/schema(?:\/|$))/

// The segment after `/properties/` is a name, such as `items` in a page of them.
const INTO_REPLACED =
  /^#?(?:\/properties\/[^/]*|\/(?!properties\/)[^/]*)*?\/(?:\$defs|additionalItems|additionalProperties|contains|contentSchema|definitions|dependentSchemas|else|if|items|patternProperties|prefixItems|propertyNames|then|unevaluatedItems|unevaluatedProperties)(?:\/|$)/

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
    (key === 'type' && isOfOtherType(value, ctx)) ||
    (!isAnnotation(key) && repeatsTarget(value, key, ctx))
  )
}

// Whether the `type` beside a `$ref` is not the target's, as Uber Eats writes
// `type: "object"` beside one to a list. Nothing matches both, and tools read the
// target. One of `"array"` makes a list of it.
export function isOfOtherType(value: unknown, ctx: Context): boolean {
  const { $ref, type } = value as Record<string, unknown>
  const target = typeof type === 'string' ? resolvePointer($ref as string, ctx) : undefined
  const other = isRecord(target) ? singleType(target.type) : undefined
  return (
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
