import type { Context, Convert } from '../shared'
import {
  clone,
  convertObject,
  defineFields,
  DROP,
  getRef,
  hasType,
  inline,
  isRecord,
  list,
  map,
  resolvePointer,
} from '../shared'
import { addAllOf, addAnyOf, joinLimits } from './all-of'
import { mapTags } from './disjoint'
import { enumNames, itemsEnum } from './enums'
import {
  acceptsAll,
  COMMON_KEYWORDS,
  holds,
  includesJson,
  isAnnotatedOnly,
  isAnnotation,
  isEmptyList,
  isOfType,
  isOnlyNull,
  isPlain,
  isUnevaluatedAdditional,
  isUnion,
  jsonKey,
  matchesNothing,
  MOVED_KEYWORDS,
  NUMBER_FORMATS,
  omitKeys,
  PLAIN_KEYWORDS,
  REMOVED_KEYWORDS,
  RESTRICTING_KEYWORDS,
  singleType,
  TYPE_KEYWORDS,
  V30_SCHEMA_KEYWORDS,
} from './keywords'
import {
  holdsLoose,
  isLoose,
  isLooseUnfinished,
  loosen,
  loosened,
  markLoose,
  MATCHES_ALL,
  requiresOneWay,
} from './looseness'
import { follow, isNullSchema, namedPair, nullPair, onlyNull } from './nulls'
import { DEFS_REF, pointRefs } from './pointers'
import {
  branchHolders,
  getAnnotatedRef,
  isBareRef,
  isInlined,
  isOfOtherType,
  isTaggedRef,
  keepsDiscriminator,
  wholeOf,
} from './references'
import {
  branchTargets,
  composed,
  cutHolders,
  elementUnions,
  LOOSE,
  maybeOnlyNull,
  partTargets,
  refTargets,
  state,
  unsettled,
} from './state'
import { holdsOnly, valueTypes } from './unions'

const convertUnion = list(convertBranch)
const convertProperties = map(convertStandalone)
export const convertReference = refOr(clone)

// Beside another `type`, `items` and `properties` say nothing. OpenAPI Generator reads
// any 3.0 schema with `items` as a list, and its Python client cannot be imported with
// `properties` in a list.
function mayApply(keyword: string, { type }: Record<string, unknown>): boolean {
  return TYPE_KEYWORDS.get(singleType(type))?.includes(keyword) !== false
}

const SCHEMA_FIELDS = defineFields({
  ...Object.fromEntries(REMOVED_KEYWORDS.map((key) => [key, DROP])),
  // In a schema given on its own, a `$ref` by `#` below this one resolves from
  // the root of the whole, so `convertSchemaRef` does not see that it means this one.
  $id: (_, ctx, schema) => {
    if (state.schemaRoot !== undefined && schema !== ctx.root) {
      pointRefs()
    }
    return DROP
  },
  $recursiveRef: (item) => {
    pointRefs()
    return clone(item)
  },
  additionalProperties: (item, ctx, schema) =>
    isRecord(schema.patternProperties)
      ? convertPatternProperties(schema.patternProperties, item, ctx)
      : convertAdditional(item, ctx),
  allOf: list(convertSchema),
  // 3.0 allows no extensions in a discriminator. Kiota, NSwag and openapi-typescript
  // stop at a `mapping` to the plain name of a schema, as the FDX API writes.
  discriminator: (item, ctx) => {
    const out = clone(item)
    if (isRecord(out)) {
      for (const key of Object.keys(out)) {
        if (key.startsWith('x-')) {
          delete out[key]
        }
      }
      if (isRecord(out.mapping)) {
        out.mapping = Object.fromEntries(
          Object.entries(out.mapping).map(([tag, name]) => {
            const ref = `#/components/schemas/${String(name)}`
            const isName = !String(name).includes('/') && resolvePointer(ref, ctx) !== undefined
            return [tag, isName ? ref : name]
          }),
        )
      }
    }
    return out
  },
  // Zod writes a file with several media types as an `anyOf` of branches
  // that hold only `contentMediaType`, an annotation, so it matches every
  // value. Its branches would each become a binary string in 3.0. Zod 3 writes
  // an IP address as an `anyOf` of only `format`s, also annotations, to which
  // code generators give no type. One `format` beside other branches is meant
  // to reject values, as for an email or an empty string, so it stays.
  anyOf: (item, ctx) =>
    Array.isArray(item) &&
    (item.some((branch) => holdsOnly(branch, 'contentMediaType')) ||
      (item.length !== 1 && item.every((branch) => holdsOnly(branch, 'format'))))
      ? DROP
      : convertUnion(item, ctx),
  // An empty one rejects every value, which `finishSchema` keeps another way.
  // NSwag, ogen and OpenAPI Generator's `rust` do not compile one that repeats a value.
  // An `x-enum-varnames` lists a name for each, so it keeps them.
  enum: (item, _ctx, schema) =>
    isEmptyList(item)
      ? DROP
      : clone(
          Array.isArray(item) && !Object.keys(schema).some((key) => key.startsWith('x-enum'))
            ? [...new Set(item)]
            : item,
        ),
  // `finishSchema` builds it from a tuple.
  items: (item, ctx, schema) =>
    schema.prefixItems === undefined && !Array.isArray(item) && mayApply('items', schema)
      ? convertElement(item, ctx)
      : DROP,
  not: convertSchema,
  // Discord writes an enum with no known values as an empty union, which 3.1
  // forbids. OpenAPI Generator reads one as an object, and oapi-codegen stops at
  // one with no `type`.
  oneOf: (item, ctx) => (isEmptyList(item) ? DROP : convertUnion(item, ctx)),
  properties: (item, ctx, schema) =>
    mayApply('properties', schema) ? convertProperties(item, ctx) : DROP,
  readOnly: convertOneWay,
  // 3.0 requires at least one entry. Some write `required: true` on a property,
  // which means nothing in 3.1, and stops ogen and OpenAPI Generator.
  required: (item) => (Array.isArray(item) && item.length > 0 ? clone(item) : DROP),
  // Kept in place when it names one type besides `null`. `convertType`
  // rewrites any other.
  type: (item) => singleType(item) ?? DROP,
  // 3.0 forbids both, and kin-openapi stops at them.
  writeOnly: (item, _ctx, schema) =>
    item === true && schema.readOnly === true ? DROP : convertOneWay(item),
})

/** A 3.0 Reference Object holds only `$ref`. */
export function refOr(convert: Convert): Convert {
  const self: Convert = (value, ctx) => {
    const ref = getRef(value)
    if (ref === undefined) {
      return convert(value, ctx)
    }
    return isInlined(ref, ctx) ? inline(ref, ctx, self) : { $ref: ref }
  }
  return self
}

// drf-spectacular writes null in a union as a `$ref` to its `NullEnum`. Code
// generators tell that the union is nullable only from null written in place.
// YAML reads `type: null` with a bare null, which counts as `"null"` too.
function convertBranch(value: unknown, ctx: Context): unknown {
  if (isRecord(value) && value.type === null && isAnnotatedOnly(value, 'type')) {
    return convertSchema({ ...value, type: 'null' }, ctx)
  }
  const ref = getAnnotatedRef(value, ctx)
  return ref !== undefined && isNullSchema(resolvePointer(ref, ctx))
    ? onlyNull()
    : convertSchema(value, ctx)
}

// A `$ref` kept as written loses what its target loses. Converting the target
// here reuses the copy the components get. One behind a long chain of `$ref`s,
// which would exceed the call stack, counts as loose.
function losesInTarget(ref: string, target: unknown, ctx: Context): boolean {
  if (ctx.inlining.has(target)) {
    return isLooseUnfinished(target, ctx)
  }
  if (ctx.inlining.size >= 100) {
    return true
  }
  const loose = isLoose(inline(ref, ctx, convertSchema, true))
  if (loose) {
    markLoose(target)
  }
  return loose
}

// Each keyword in the path of a `$ref` that `joinObjects` moves into branches.
const MOVED = /\/(?:\w*[pP]roperties|not)(?=\/|$)/g

function convertSchemaRef(ref: string, ctx: Context, holder: unknown): unknown {
  if (!isInlined(ref, ctx)) {
    if (ref.includes('Of/')) {
      branchHolders(ref, ctx).forEach((it) => branchTargets.add(it))
    }
    // Most point to a component as a whole.
    if (ref.includes('roperties') || ref.includes('/not')) {
      for (const { index } of ref.matchAll(MOVED)) {
        partTargets.add(resolvePointer(ref.slice(0, index), ctx))
      }
    }
    const target = resolvePointer(ref, ctx)
    if (
      // One into another file, such as `a.yaml#/b`, names no `$id`.
      (!ref.includes('#/') && (ref !== '#' || state.schemaRoot === undefined)) ||
      (target === undefined && DEFS_REF.test(ref))
    ) {
      pointRefs()
    }
    refTargets.add(target)
    const out = { $ref: ref }
    return losesInTarget(ref, target, ctx) || isOfOtherType(holder, ctx) ? loosened(out) : out
  }
  const out = inline(ref, ctx, convertSchema)
  if (out === DROP) {
    const whole = wholeOf(ref, ctx)
    if (whole !== undefined) {
      // It loses what the definition loses, whose conversion is not done yet.
      const kept = { $ref: whole }
      return isLooseUnfinished(resolvePointer(ref, ctx), ctx) ? loosened(kept) : kept
    }
    cutHolders.add(holder)
    return loosened({})
  }
  return isOfOtherType(holder, ctx) ? loosened(out as object) : out
}

// 3.0 `items` applies one schema to every item, so a tuple becomes an array
// whose items match any of its item schemas, and those of the items after
// them, unless `items: false` or `maxItems` allows none. `items: false`
// becomes `maxItems`. Returns whether the result means exactly the same,
// as when every item schema is the same and none lost a restriction.
function convertTuple(
  out: Record<string, unknown>,
  prefixItems: unknown[],
  items: unknown,
  maxItems: unknown,
  ctx: Context,
): boolean {
  if (items === false && !(typeof maxItems === 'number' && maxItems <= prefixItems.length)) {
    out.maxItems = prefixItems.length
  }
  const closed = typeof out.maxItems === 'number' && out.maxItems <= prefixItems.length
  const all = closed ? prefixItems : [...prefixItems, items]
  // An item schema that accepts every value, as Zod and ArkType write a rest
  // of any items, makes the others redundant, and code generators would read
  // the `anyOf` of them as a union.
  if (all.some(acceptsAll)) {
    out.items = {}
    return all.every(acceptsAll)
  }
  // Equal item schemas convert alike, which their outputs, compared while a
  // cycle is still being converted, need not show. What describes one place of
  // the tuple, as in `[price, quantity]`, says nothing about the others.
  const variants = new Map<unknown, unknown>()
  for (const item of all) {
    const itemKey = jsonKey(item)
    // A cyclic item is only equal to itself, not to its copy.
    const bare = itemKey === item ? item : omitKeys(item, isAnnotation)
    const key = jsonKey(bare)
    const known = variants.get(key)
    variants.set(key, known === undefined || jsonKey(known) === itemKey ? item : bare)
  }
  const distinctItems = [...variants.values()]
  const joined = distinctItems.length > 1 ? joinLimits(distinctItems) : undefined
  if (joined || distinctItems.length < 2) {
    out.items = convertElement(joined ?? distinctItems[0], ctx)
    return !joined
  }
  // Merged like any other `anyOf` once the whole input is converted.
  const union = { anyOf: distinctItems.map((item) => convertSchema(item, ctx)) }
  composed.push({ schema: union, input: prefixItems, key: 'anyOf' })
  out.items = union
  return false
}

// 3.0 allows a boolean `additionalProperties`, unlike other subschemas. Code
// generators read `{ not: {} }` there as a map of any value, but `false` as closed.
function convertAdditional(value: unknown, ctx: Context): unknown {
  const additional = typeof value === 'boolean' ? value : convertElement(value, ctx)
  return matchesNothing(additional) ? false : additional
}

// 3.0 lacks `patternProperties`. Each value matches the schema of a pattern, or
// `additionalProperties`, which is anything when it is missing, unless a pattern
// matches every name: `[\s\S]*`, as TypeBox writes a record, `.*`, as it did
// before 1.4.13, or the empty one, which ArkType writes beside others, and which
// then holds for each value.
function convertPatternProperties(
  patternProperties: Record<string, unknown>,
  additional: unknown,
  ctx: Context,
): unknown {
  const patterns = Object.keys(patternProperties).filter(
    (pattern) =>
      patternProperties[pattern] !== undefined &&
      (pattern === '' || patternProperties[''] === undefined),
  )
  const values = patterns.map((pattern) => patternProperties[pattern])
  if (additional !== false && !(patterns.length === 1 && MATCHES_ALL.test(patterns[0]!))) {
    values.push(additional)
    if (values.some(acceptsAll)) {
      return true
    }
  }
  return convertAdditional(values.length > 1 ? { anyOf: values } : (values[0] ?? false), ctx)
}

function convertOneWay(item: unknown): unknown {
  state.hasOneWay ||= item === true
  return clone(item)
}

// Whether a nullable `type` only repeats those of the union beside it, as
// SmallRye writes a described nullable `$ref`. ogen cannot read both.
function repeatsType(schema: Record<string, unknown>, ctx: Context): boolean {
  const { type } = schema
  const branches = schema.anyOf ?? schema.oneOf
  return (
    Array.isArray(type) &&
    type.includes('null') &&
    Array.isArray(branches) &&
    isAnnotatedOnly(schema, 'type', 'anyOf', 'oneOf') &&
    branches.every((branch) => {
      const target = follow(branch, ctx)
      return isRecord(target) && [target.type].flat().every((item) => type.includes(item))
    })
  )
}

// 3.0 takes one type, which `SCHEMA_FIELDS` keeps, and marks null with
// `nullable` instead.
function convertType(out: Record<string, unknown>, type: 'null' | string[]): void {
  const nullable = hasType(type, 'null')
  const rest =
    type === 'null' ? [] : type.filter((item) => typeof item === 'string' && item !== 'null')
  if (rest.length === 1) {
    if (nullable) {
      out.nullable = true
    }
  } else if (rest.length > 1) {
    // Code generators ignore `nullable` inside an `anyOf` branch, so null gets its own.
    // Many read the keywords beside the `anyOf` as part of every branch, or not at all.
    // OpenAPI Generator writes code that does not compile for an `enum` there.
    addAnyOf(out, [
      ...rest.map((item) => {
        const branch: Record<string, unknown> = { type: item }
        if (Array.isArray(out.enum)) {
          const values = out.enum.filter((value) => isOfType(value, item))
          if (values.length === 0) {
            return { not: {} }
          }
          branch.enum = values
        }
        for (const key of TYPE_KEYWORDS.get(item) ?? []) {
          if (out[key] !== undefined) {
            branch[key] = out[key]
          }
        }
        if ((item === 'integer' || item === 'number') && NUMBER_FORMATS.has(out.format)) {
          branch.format = out.format
        }
        if (item === 'array') {
          branch.items ??= {}
        }
        return branch
      }),
      ...(nullable ? [onlyNull()] : []),
    ])
    for (const key in out) {
      if (MOVED_KEYWORDS.has(key)) {
        delete out[key]
      }
    }
  } else if (nullable) {
    // 3.0 has no null type, so only null may match.
    out.enum = [null]
  }
}

// 3.0 marks encoded and raw binary strings with `format` instead. A string
// with a `contentSchema` holds structured text, not bytes, and so do one with
// listed values, as TypeSpec writes the last event of a stream, and one of JSON
// or of a text type, such as ArkType's `string.json`. Smithy names the encoding
// `byte`, the 3.0 word for base64. `base64url` gets no `format`: Kiota reads
// one of that name as bytes, and its C# client throws on a value without padding.
function binaryFormat(schema: Record<string, unknown>): string | undefined {
  if (schema.contentEncoding === 'base64' || schema.contentEncoding === 'byte') {
    return 'byte'
  }
  if (schema.contentEncoding === 'binary') {
    return 'binary'
  }
  return schema.contentEncoding === undefined &&
    schema.contentMediaType !== undefined &&
    schema.contentSchema === undefined &&
    schema.const === undefined &&
    schema.enum === undefined &&
    (schema.type === undefined || !isText(schema.contentMediaType as string))
    ? 'binary'
    : undefined
}

// An untyped schema with these holds what they hold, such as the object of a
// JSON body marked with its media type, not a binary string.
function hasSubschemas(schema: Record<string, unknown>): boolean {
  return ['$ref', 'allOf', 'anyOf', 'oneOf', 'properties', 'items', 'prefixItems'].some(
    (key) => schema[key] !== undefined,
  )
}

// 3.0 marks a bound as exclusive with a boolean, so of two bounds only the
// stricter one stays: `sign` is 1 where the higher one is stricter, or -1. The
// 3.0 boolean form, as NestJS writes it in 3.1, means in 3.0 what its author
// meant beside a numeric bound.
function finishBound(
  out: Record<string, unknown>,
  schema: Record<string, unknown>,
  key: string,
  exclusiveKey: string,
  sign: number,
): void {
  const bound = schema[key]
  const exclusive = schema[exclusiveKey] === true ? bound : schema[exclusiveKey]
  if (
    typeof exclusive !== 'number' ||
    (typeof bound === 'number' && (bound - exclusive) * sign > 0)
  ) {
    return
  }
  // An integer over 0 is one from 1 on. Many tools ignore the boolean or stop
  // at it.
  const next = sign > 0 ? Math.floor(exclusive) + 1 : Math.ceil(exclusive) - 1
  if (out.type === 'integer' && Number.isSafeInteger(next)) {
    out[key] = next
  } else {
    out[key] = exclusive
    out[exclusiveKey] = true
  }
}

// 3.0 allows no other keywords, so unknown ones become extensions, but for one
// that holds a `$ref` to a replaced part, such as another schema of the group that
// it is in. The `$ref` could dangle, where swagger-parser and oazapfts stop.
function extendUnknown(out: Record<string, unknown>, ctx: Context): void {
  const keys = Object.keys(out)
  for (let index = 0; index < keys.length; index++) {
    const key = keys[index]!
    if (!V30_SCHEMA_KEYWORDS.has(key) && !key.startsWith('x-')) {
      const isLeftOut = holds(out[key], (part) => {
        const ref = getRef(part)
        return ref !== undefined && isInlined(ref, ctx)
      })
      if (!isLeftOut && !Object.hasOwn(out, `x-${key}`)) {
        out[`x-${key}`] = out[key]
      }
      delete out[key]
    }
  }
}

// Finishes the keywords that few schemas hold, apart from `finishSchema`, since
// looking for each in every schema takes time. Returns whether the schema loses
// a restriction.
function finishRare(
  out: Record<string, unknown>,
  schema: Record<string, unknown>,
  ctx: Context,
): boolean {
  if (out.discriminator !== undefined && !keepsDiscriminator(schema, ctx)) {
    delete out.discriminator
  }
  if (isRecord(out.discriminator) && out.discriminator.mapping === undefined) {
    mapTags(out, schema.oneOf ?? schema.anyOf, ctx)
  }
  // Draft-07 writes a tuple as an array of `items`, which 2020-12 gives no
  // meaning, as TypeBox, aide, and oRPC 1.x with Valibot do in 3.1.
  const isDraft07Tuple = schema.prefixItems === undefined && Array.isArray(schema.items)
  const prefixItems = isDraft07Tuple ? schema.items : schema.prefixItems
  const rest = isDraft07Tuple ? schema.additionalItems : schema.items
  const exactTuple =
    Array.isArray(prefixItems) && convertTuple(out, prefixItems, rest, schema.maxItems, ctx)
  if (isUnevaluatedAdditional(schema)) {
    out.additionalProperties = convertAdditional(schema.unevaluatedProperties, ctx)
  }
  // Zod writes this beside every record. Property names are strings anyway.
  const isAnyName = isPlain(schema.propertyNames, 'string')
  const names = enumNames(schema, ctx)
  // With `false`, no name has a value, so none needs a property.
  if (names !== undefined && out.additionalProperties !== false) {
    const value = isRecord(out.additionalProperties) ? out.additionalProperties : {}
    out.properties = Object.fromEntries(names.map((name) => [name, value]))
    out.additionalProperties = false
  }
  let loose = isDraft07Tuple && !exactTuple
  // `unevaluatedProperties` does nothing beside `additionalProperties`.
  const kept: Record<string, unknown> = {
    prefixItems: exactTuple,
    propertyNames: names !== undefined || isAnyName || acceptsAll(schema.propertyNames),
    unevaluatedProperties:
      schema.additionalProperties !== undefined || isUnevaluatedAdditional(schema),
  }
  for (const key in schema) {
    if (RESTRICTING_KEYWORDS.has(key) && schema[key] !== undefined && kept[key] !== true) {
      loose = true
    }
  }
  // Code generators read a missing one as allowing no other properties.
  if (schema.patternProperties !== undefined && out.additionalProperties === undefined) {
    out.additionalProperties =
      !isRecord(schema.patternProperties) ||
      convertPatternProperties(schema.patternProperties, undefined, ctx)
  }
  finishBound(out, schema, 'minimum', 'exclusiveMinimum', 1)
  finishBound(out, schema, 'maximum', 'exclusiveMaximum', -1)
  if (Array.isArray(schema.examples) && schema.examples.length > 0 && out.example === undefined) {
    out.example = clone(schema.examples[0])
  }
  // An untyped schema gains no `type: "string"`, which would reject the values
  // of other types it takes. The `format` reads only strings.
  const format = binaryFormat(schema)
  if (
    format !== undefined &&
    (schema.type === undefined ? !hasSubschemas(schema) : hasType(schema.type, 'string')) &&
    (out.format === undefined || out.format === schema.contentEncoding)
  ) {
    // A `format` that only repeats the encoding, as Zod writes, gives way.
    out.format = format
  }
  extendUnknown(out, ctx)
  return loose
}

// 3.0 ignores the siblings of a `$ref`, but not the members of an `allOf`, so
// `ref` moves into one. It goes last, so that a `$ref` to another member still
// finds it. Returns the schema whose keywords stay beside the `allOf`.
function moveRef(
  out: Record<string, unknown>,
  input: Record<string, unknown>,
  ref: string,
  ctx: Context,
): Record<string, unknown> {
  let schema = input
  if (getAnnotatedRef(input, ctx) !== undefined) {
    schema = Object.fromEntries(Object.entries(input).filter(([key]) => isAnnotation(key)))
    for (const key in out) {
      if (!Object.hasOwn(schema, key)) {
        delete out[key]
      }
    }
  }
  addAllOf(out, convertSchemaRef(ref, ctx, input))
  return schema
}

// Gives `out` the single `type` that 3.0 takes, or branches for several.
function finishType(
  out: Record<string, unknown>,
  schema: Record<string, unknown>,
  type: unknown,
  ctx: Context,
): void {
  if ((out.anyOf ?? out.oneOf) !== undefined && repeatsType(schema, ctx)) {
    delete out.type
  } else if (type === 'null' || Array.isArray(type)) {
    convertType(out, type)
  }
  // Only null matches it. `enum` is set again to follow `type` and `nullable`.
  if (out.type === undefined && isOnlyNull(out.enum)) {
    delete out.enum
    Object.assign(out, onlyNull())
  }
  // Code generators drop or leave untyped an `enum` with no `type`, as a
  // `const` becomes and ArkType writes a union of literals, so it gets the
  // types of its values. A null among them needs `nullable`, which kin-openapi
  // requires to accept null, as Zod writes a literal union with null.
  if (out.type === undefined && Array.isArray(out.enum)) {
    const values = out.enum as unknown[]
    const types = valueTypes(values)
    const single = singleType(types)
    if (single !== undefined) {
      delete out.enum
      out.type = single
    }
    convertType(out, types)
    if (single !== undefined) {
      out.enum = values
    }
  }
  // zod-to-openapi writes a nullable extended reference for Hono as a `$ref` and
  // a nullable schema. Code generators read `nullable` only beside the `allOf`,
  // where it says no more than that schema does.
  if (out.type === undefined && Array.isArray(out.allOf) && out.allOf.length === 2) {
    const [ref, extension] = out.allOf
    if (getRef(ref) !== undefined && isRecord(extension) && extension.nullable === true) {
      out.type = extension.type
      out.nullable = true
    }
  }
  if (out.type === 'array' && out.items === undefined) {
    out.items = {}
  }
}

// The schema and the members of its unions and `allOf`, and of theirs.
function partsOf(schema: Record<string, unknown>): Record<string, unknown>[] {
  const parts = new Set<unknown>([schema])
  for (const part of parts) {
    if (isRecord(part)) {
      for (const members of [part.oneOf, part.anyOf, part.allOf]) {
        if (Array.isArray(members)) {
          members.forEach((member) => parts.add(member))
        }
      }
    }
  }
  return [...parts] as Record<string, unknown>[]
}

// Whether `unevaluatedProperties: false` leaves only the properties that the parts
// of the schema name, each in one way, so that it means a closed object with all.
function isClosedByParts(schema: Record<string, unknown>): boolean {
  if (schema.unevaluatedProperties !== false) {
    return false
  }
  const parts = partsOf(omitKeys(schema, (name) => name === 'unevaluatedProperties'))
  const known = new Map<string, unknown>()
  return parts.every(
    (part) =>
      isRecord(part) &&
      isAnnotatedOnly(part, 'type', 'required', 'not', 'properties', 'allOf', 'anyOf', 'oneOf') &&
      Object.entries({ ...(part.properties as object) }).every(([name, property]) => {
        const isSame = !known.has(name) || jsonKey(known.get(name)) === jsonKey(property)
        known.set(name, property)
        return isSame
      }),
  )
}

// Gives `out`, a closed object, the properties that only its union names, also one in
// an `allOf`, as protoc-gen-connect-openapi writes a `oneof`. It rejected every value
// with one of them, so no value that matched is lost. Otherwise code generators type
// only the branches, or only the object. Returns whether it did, which loosens it.
function takeProperties(out: Record<string, unknown>): boolean {
  if (out.type !== 'object' || (out.oneOf ?? out.anyOf ?? out.allOf) === undefined) {
    return false
  }
  const own = isRecord(out.properties) ? out.properties : {}
  const added = new Map<string, unknown>()
  const parts = partsOf(out).filter(isRecord)
  for (const { properties } of parts) {
    for (const [name, property] of isRecord(properties) ? Object.entries(properties) : []) {
      if (!Object.hasOwn(own, name)) {
        // Parts that tell different things about it each keep their own.
        const isSame = !added.has(name) || jsonKey(added.get(name)) === jsonKey(property)
        added.set(name, isSame ? property : {})
      }
    }
  }
  if (!parts.some(isUnion) || added.size === 0) {
    return false
  }
  out.properties = { ...own, ...Object.fromEntries(added) }
  return true
}

// A `const` that is an object or a list, as an object with a `const` for each property or
// a tuple with one for each item. With an `enum` of it, the clients of NSwag, ogen and
// most of OpenAPI Generator's do not compile or refuse it, and Hey API writes `never`.
function constStructure(schema: Record<string, unknown>): Record<string, unknown> | undefined {
  const { const: value, type } = schema
  if (typeof value !== 'object' || !isAnnotatedOnly(schema, 'const', 'type')) {
    return undefined
  }
  if (Array.isArray(value) && (type ?? 'array') === 'array') {
    const { length } = value
    const prefixItems = value.map((item) => ({ const: item }))
    return { type: 'array', ...(length > 0 && { prefixItems }), minItems: length, maxItems: length }
  }
  if (isRecord(value) && (type ?? 'object') === 'object') {
    const required = Object.keys(value).filter((name) => value[name] !== undefined)
    const properties = Object.fromEntries(required.map((name) => [name, { const: value[name] }]))
    return {
      type: 'object',
      properties,
      ...(required.length > 0 && { required }),
      additionalProperties: false,
    }
  }
  return undefined
}

// Writes an `enum` of objects as a union of them, each as a `const` of it.
function splitObjects(
  out: Record<string, unknown>,
  { enum: values, type = 'object' }: Record<string, unknown>,
  ctx: Context,
): void {
  if (type === 'object' && (values as unknown[]).every(isRecord)) {
    out.anyOf = (values as unknown[]).map((value) => convertSchema({ const: value }, ctx))
    delete out.enum
    delete out.type
  }
}

function finishSchema(
  out: Record<string, unknown>,
  input: Record<string, unknown>,
  ctx: Context,
): void {
  let schema = input
  let isRare = Array.isArray(schema.items)
  let needsFinish = isRare
  for (const key in schema) {
    if (!PLAIN_KEYWORDS.has(key)) {
      needsFinish = true
      isRare ||= !COMMON_KEYWORDS.has(key)
    }
  }
  // Nothing is left to finish, as in most schemas of a real document. An array
  // of anything still needs its `items`.
  if (
    !needsFinish &&
    typeof schema.type === 'string' &&
    schema.type !== 'null' &&
    (schema.type !== 'array' || out.items !== undefined)
  ) {
    if ((LOOSE.size > 0 && holdsLoose(out)) || (state.hasOneWay && requiresOneWay(schema, ctx))) {
      LOOSE.add(out)
      markLoose(schema)
    }
    return
  }
  // The null of a nullable value, the most common schema that is not finished yet.
  if (schema.type === 'null' && Object.keys(schema).length === 1) {
    Object.assign(out, onlyNull())
    return
  }
  let items: unknown
  if (typeof input.$ref === 'string') {
    // A list of the target, at whose two types ogen stops.
    if (follow(input, ctx) === input) {
      items = { $ref: input.$ref }
    } else {
      schema = moveRef(out, input, input.$ref, ctx)
    }
  }
  let isLooserConst = false
  if (schema.const !== undefined) {
    const structure = constStructure(schema)
    if (structure === undefined) {
      out.enum = [clone(schema.const)]
    } else {
      const converted = convertSchema(structure, ctx) as object
      Object.assign(out, converted)
      isLooserConst = LOOSE.has(converted)
    }
  }
  if (Array.isArray(schema.enum)) {
    if (schema.enum.length === 0) {
      addAllOf(out, { not: {} })
    }
    items = itemsEnum(schema, schema.enum) ?? items
    if (isRecord(schema.enum[0]) && isAnnotatedOnly(schema, 'enum', 'type')) {
      splitObjects(out, schema, ctx)
    }
  }
  if (items !== undefined) {
    out.items = convertElement(items, ctx)
    delete out.enum
  }
  // Before `convertType` moves the keywords of one type into `anyOf` branches.
  // A `const` outside the `enum` beside it matched nothing, and now matches itself.
  const constOutsideEnum =
    schema.const !== undefined &&
    Array.isArray(schema.enum) &&
    !includesJson(schema.enum, schema.const)
  const lost = isRare && finishRare(out, schema, ctx)
  // A `format` says nothing more about a single string, but oapi-codegen stops
  // at an `enum` with one, as ArkType 2 writes for the nil UUID in a union, and
  // OpenAPI Generator's C# and TypeScript clients do not compile.
  if (typeof schema.const === 'string') {
    delete out.format
  }
  const isClosed = out.additionalProperties === false || (isRare && isClosedByParts(schema))
  const tookProperties = isClosed && takeProperties(out)
  if (tookProperties) {
    out.additionalProperties = false
  }
  // Most schemas have no `oneOf` or `not`, in a document where nothing is loose.
  let loose =
    ((LOOSE.size > 0 || out.oneOf !== undefined || out.not !== undefined) &&
      loosen(out, schema, ctx)) ||
    lost ||
    constOutsideEnum ||
    isLooserConst ||
    items !== undefined ||
    isEmptyList(schema.oneOf) ||
    isEmptyList(schema.anyOf) ||
    tookProperties ||
    (state.hasOneWay && requiresOneWay(schema, ctx))
  // Written 3.0-style in a 3.1 document, `nullable` can only mean what it means
  // in 3.0.
  let { type } = schema
  if (schema.nullable === true && type !== undefined && !hasType(type, 'null')) {
    type = [type, 'null'].flat()
    loose = true
  }
  // A nullable enum that lacks null, as many write by hand, rejects null.
  if (hasType(type, 'null') && Array.isArray(out.enum) && !out.enum.includes(null)) {
    out.enum = [...out.enum, null]
    loose = true
  }
  finishType(out, schema, type, ctx)
  if (out.default !== undefined || (out.type === 'number' && out.enum !== undefined)) {
    unsettled.push(out)
  }
  // Two named reads, as reading `out[key]` in a loop here costs a few percent of a conversion.
  if (Array.isArray(out.anyOf)) {
    composed.push({ schema: out, input: schema, key: 'anyOf' })
  }
  if (Array.isArray(out.oneOf)) {
    composed.push({ schema: out, input: schema, key: 'oneOf' })
  }
  if (Array.isArray(out.allOf)) {
    composed.push({ schema: out, input: schema, key: 'allOf' })
  }
  if (loose) {
    LOOSE.add(out)
    markLoose(input)
  }
}

function revisitSchema(out: object, schema: object, ctx: Context): void {
  if (isLooseUnfinished(schema, ctx)) {
    LOOSE.add(out)
  }
}

export function convertPlaced(value: unknown, ctx: Context): unknown {
  const ref = getRef(value)
  const target = ref?.startsWith('#/components/') ? resolvePointer(ref, ctx) : undefined
  const pair = isRecord(target) ? namedPair(value, target, ctx) : undefined
  return convertSchema(pair ?? value, ctx)
}

// For a schema that is no branch of a union: see `maybeOnlyNull`.
export function convertStandalone(value: unknown, ctx: Context): unknown {
  const out = convertPlaced(value, ctx) as Record<string, unknown> | null | undefined
  if (out?.anyOf !== undefined || out?.oneOf !== undefined || isOnlyNull(out?.enum)) {
    maybeOnlyNull.push(out as Record<string, unknown>)
  }
  return out
}

// The item of an array, or the value of a map.
function convertElement(value: unknown, ctx: Context): unknown {
  if (isUnion(value)) {
    elementUnions.add(value)
  }
  // OpenAPI Generator reads an `allOf` around a `$ref` to an array or map here as one
  // of unknown items, which does not compile in Go, Rust, Swift or TypeScript.
  const ref = getAnnotatedRef(value, ctx)
  return ref !== undefined &&
    !isInlined(ref, ctx) &&
    nullPair(value) === undefined &&
    isListOrMap(resolvePointer(ref, ctx))
    ? convertSchemaRef(ref, ctx, value)
    : convertStandalone(value, ctx)
}

function isListOrMap(schema: unknown): boolean {
  return (
    isRecord(schema) &&
    (hasType(schema.type, 'array') ||
      (schema.properties === undefined && Boolean(schema.additionalProperties)))
  )
}

export function convertSchema(value: unknown, ctx: Context): unknown {
  if (!isRecord(value)) {
    if (typeof value === 'boolean') {
      return value ? {} : { not: {} }
    }
    // Some documents hold null, a text or a list in place of a schema, such as an
    // empty key in YAML. Kiota, NSwag and oapi-codegen stop there.
    return loosened({})
  }
  const pair = nullPair(value)
  if (pair !== undefined) {
    return loosened(convertObject(pair, ctx, SCHEMA_FIELDS, finishSchema) as object)
  }
  const ref = getRef(value)
  if (ref !== undefined && (isBareRef(value, ctx) || isTaggedRef(value, ctx))) {
    return convertSchemaRef(ref, ctx, value)
  }
  return convertObject(value, ctx, SCHEMA_FIELDS, finishSchema, revisitSchema)
}

// Not JSON Lines or a JSON text sequence, such as `application/x-ndjson`, whose
// text holds many JSON values.
export const JSON_MEDIA_TYPE = /\bjson\b(?!-)/i

function isText(mediaType: string): boolean {
  return /^text\//i.test(mediaType) || JSON_MEDIA_TYPE.test(mediaType)
}
