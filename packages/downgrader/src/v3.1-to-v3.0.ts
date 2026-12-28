import type * as OpenAPIV3_0 from '@openapi-spec/types/v3.0'
import type * as OpenAPIV3_1 from '@openapi-spec/types/v3.1'

import type { Context, Convert } from './shared'
import {
  clone,
  convertObject,
  createContext,
  defineFields,
  DROP,
  find,
  finishSummary,
  getRef,
  hasType,
  HTTP_METHODS,
  inline,
  isNotExtension,
  isRecord,
  list,
  map,
  resolve,
  resolvePointer,
} from './shared'

// Keywords 3.0 lacks that restrict values, so removing one loosens a schema.
const RESTRICTING_KEYWORDS = new Set([
  '$dynamicRef',
  'contains',
  'dependentRequired',
  'dependentSchemas',
  'else',
  'if',
  'maxContains',
  'minContains',
  'patternProperties',
  'prefixItems',
  'propertyNames',
  'then',
  'unevaluatedItems',
  'unevaluatedProperties',
])

// Keywords 3.0 lacks that restrict nothing.
const IDENTIFIER_KEYWORDS = new Set([
  '$anchor',
  '$comment',
  '$defs',
  '$dynamicAnchor',
  '$id',
  '$schema',
  '$vocabulary',
  // The draft-07 name of `$defs`, which 2020-12 still reads.
  'definitions',
])

const REMOVED_KEYWORDS = [
  ...RESTRICTING_KEYWORDS,
  ...IDENTIFIER_KEYWORDS,
  'contentEncoding',
  'contentMediaType',
  'contentSchema',
  // Draft-07 writes the items after a tuple in it.
  'additionalItems',
  // Rewritten by `finishSchema`.
  '$ref',
  'const',
  'examples',
  'exclusiveMaximum',
  'exclusiveMinimum',
  'nullable',
]

// The only keywords a 3.0 Schema Object allows, besides extensions.
const V30_SCHEMA_KEYWORDS = new Set([
  'additionalProperties',
  'allOf',
  'anyOf',
  'default',
  'deprecated',
  'description',
  'discriminator',
  'enum',
  'example',
  'exclusiveMaximum',
  'exclusiveMinimum',
  'externalDocs',
  'format',
  'items',
  'maxItems',
  'maxLength',
  'maxProperties',
  'maximum',
  'minItems',
  'minLength',
  'minProperties',
  'minimum',
  'multipleOf',
  'not',
  'nullable',
  'oneOf',
  'pattern',
  'properties',
  'readOnly',
  'required',
  'title',
  'type',
  'uniqueItems',
  'writeOnly',
  'xml',
])

// Keywords that let `unevaluatedProperties` see more than `properties`.
const IN_PLACE_APPLICATORS = [
  '$dynamicRef',
  '$ref',
  'additionalProperties',
  'allOf',
  'anyOf',
  'dependentSchemas',
  'else',
  'if',
  'oneOf',
  'patternProperties',
  'then',
]

// Converted schemas that lost a restriction, directly or in a subschema. A
// `Set` emptied after each run, as a `WeakSet` costs about a tenth of a
// conversion with many cycles in the time the garbage collector spends on it.
const LOOSE = new Set<object>()

// Input schemas met again around a cycle, before their conversion was done. Each
// counts as exact at first. When one turns out to be loose, it goes into
// `knownLoose`, and the whole input is converted again if one of `strict` holds it.
const metUnfinished = new Set<unknown>()
const knownLoose = new Set<unknown>()

// Each `not` and `oneOf` of the input that was kept, but not if it holds a loose schema.
const strict = new Set<unknown>()

// Each `oneOf` that `scalarOneOf` or `mergeNullable` wrote, where no value matches
// two branches, so one in an `anyOf` can give way to its branches.
const exclusiveUnions = new Set<unknown>()

// Unions of the input that are the item of an array or the value of a map.
const elementUnions = new Set<unknown>()

// What `nullPair` made of each schema, so one met again converts once.
const nullPairs = new Map<object, Record<string, unknown>>()

// Converted schemas with an `anyOf`, `oneOf` or `allOf`, which `convertOnce`
// simplifies once the whole input is converted, since a cycle can meet a branch
// before its conversion is done.
const composed: {
  readonly schema: Record<string, unknown>
  readonly input: object
  readonly key: 'anyOf' | 'oneOf' | 'allOf'
}[] = []

// Input schemas whose `allOf`, `anyOf` or `oneOf` a `$ref` kept as written
// points into. They keep every branch, so the `$ref` still resolves to the same one.
const branchTargets = new Set<unknown>()

// Input schemas a `$ref` kept as written points to. Code generators name these, and
// NSwag and OpenAPI Generator read some named unions differently from inline ones.
const refTargets = new Set<unknown>()

// Schemas whose `$ref` a copy cut to `{}` at recursion. The copy is reused
// wherever its target is inlined again, or a `$ref` reads the component that
// holds it, also once the target it was cut at is no longer being inlined.
const cutHolders = new Set<unknown>()

// The input of `downgradeSchemaV31ToV30`, whose own keys `$ref`s can point into.
let schemaRoot: unknown

// Whether a schema is `readOnly` or `writeOnly`, for `requiresOneWay`.
let hasOneWay = false

// Converted properties, components, array items, and map values that are only
// null, or a union that may become that.
const maybeOnlyNull: Record<string, unknown>[] = []

// Converted schemas that may have a `default` or an enum of numbers, whose `type`
// a union may still give.
const unsettled: Record<string, unknown>[] = []

// Pairs of null and a `$ref` that became the `$ref`, with their branches.
const collapsedPairs: [schema: Record<string, unknown>, anyOf: unknown[]][] = []

// The 3.0 keywords that apply only to one type, which `convertType` moves into
// its branch of a `type` list. `format` stays, as Kiota reads .NET's numbers by
// it, but its number branch gets one of these too: clients in Java, Go, and C#
// read an integer without one as 32-bit.
const NUMBER_FORMATS = new Set<unknown>(['double', 'float', 'int32', 'int64', 'uint32', 'uint64'])
const NUMBER_KEYWORDS = ['exclusiveMaximum', 'exclusiveMinimum', 'maximum', 'minimum', 'multipleOf']
const TYPE_KEYWORDS = new Map([
  ['array', ['items', 'maxItems', 'minItems', 'uniqueItems']],
  ['integer', NUMBER_KEYWORDS],
  ['number', NUMBER_KEYWORDS],
  ['object', ['additionalProperties', 'maxProperties', 'minProperties', 'properties', 'required']],
  ['string', ['maxLength', 'minLength', 'pattern']],
])
// What `convertType` moves into the branches of a `type` list.
const MOVED_KEYWORDS = new Set(['enum', ...TYPE_KEYWORDS.values()].flat())

// What a member of an `allOf` can hold for `joinChecks`, besides annotations. Null passes each.
const CHECKS = new Set([
  ...NUMBER_KEYWORDS,
  'format',
  'maxItems',
  'maxLength',
  'maxProperties',
  'minItems',
  'minLength',
  'minProperties',
  'pattern',
  'uniqueItems',
])

const EVERY_TYPE = ['array', 'boolean', 'null', 'number', 'object', 'string']

// A branch with these stays, since null can still fail them beside `nullable: true`.
const NOT_NULLABLE_KEYWORDS = ['$ref', 'allOf', 'anyOf', 'enum', 'not', 'oneOf']

// Keywords that describe a value and never reject one. 3.0 lacks the first two.
const ANNOTATION_KEYWORDS = new Set([
  '$comment',
  'examples',
  'default',
  'deprecated',
  'description',
  'example',
  'externalDocs',
  'readOnly',
  'title',
  'writeOnly',
  'xml',
])

const convertUnion = list(convertBranch)
const convertCallback = map(convertPathItem, isNotExtension)
const convertMediaTypes = map(convertMediaType)
const convertReference = refOr(clone)

const SCHEMA_FIELDS = defineFields({
  ...Object.fromEntries(REMOVED_KEYWORDS.map((key) => [key, DROP])),
  // In a schema given on its own, a `$ref` by `#` below this one resolves from
  // the root of the whole, so `convertSchemaRef` does not see that it means this one.
  $id: (_, ctx, schema) => {
    if (schemaRoot !== undefined && schema !== ctx.root) {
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
  // 3.0 allows no extensions in a discriminator.
  discriminator: (item) => {
    const out = clone(item)
    if (isRecord(out)) {
      for (const key of Object.keys(out)) {
        if (key.startsWith('x-')) {
          delete out[key]
        }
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
  enum: (item) => (isEmptyList(item) ? DROP : clone(item)),
  // `finishSchema` builds it from a tuple.
  items: (item, ctx, schema) =>
    schema.prefixItems === undefined && !Array.isArray(item) ? convertElement(item, ctx) : DROP,
  not: convertSchema,
  // Discord writes an enum with no known values as an empty union, which 3.1
  // forbids. OpenAPI Generator reads one as an object, and oapi-codegen stops at
  // one with no `type`.
  oneOf: (item, ctx) => (isEmptyList(item) ? DROP : convertUnion(item, ctx)),
  properties: map(convertStandalone),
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

const PARAMETER_FIELDS = defineFields({
  content: convertContent,
  examples: map(convertReference),
  schema: convertSchema,
})

const ENCODING_FIELDS = defineFields({
  headers: map(refOr(convertParameter)),
})

const MEDIA_TYPE_FIELDS = defineFields({
  encoding: map((item, ctx) => convertObject(item, ctx, ENCODING_FIELDS)),
  examples: map(convertReference),
  schema: convertBody,
})

const REQUEST_BODY_FIELDS = defineFields({
  content: convertContent,
})

const RESPONSE_FIELDS = defineFields({
  content: convertContent,
  headers: map(refOr(convertParameter)),
  links: map(convertReference),
})

const OPERATION_FIELDS = defineFields({
  callbacks: map(refOr(convertCallback)),
  parameters: list(refOr(convertParameter)),
  requestBody: refOr(convertRequestBody),
  responses: map(refOr(convertResponse), isNotExtension),
  security: convertSecurity,
})

const PATH_ITEM_FIELDS = defineFields({
  ...Object.fromEntries(HTTP_METHODS.map((method) => [method, convertOperation])),
  parameters: list(refOr(convertParameter)),
})

// For a Path Item whose `$ref` `finishMergedPathItem` replaces.
const MERGED_PATH_ITEM_FIELDS = new Map(PATH_ITEM_FIELDS).set('$ref', DROP)

// Keywords that need no finishing beside a single `type`.
const PLAIN_KEYWORDS = new Set([
  'additionalProperties',
  'deprecated',
  'description',
  'example',
  'externalDocs',
  'format',
  'items',
  'maximum',
  'maxItems',
  'maxLength',
  'maxProperties',
  'minimum',
  'minItems',
  'minLength',
  'minProperties',
  'multipleOf',
  'pattern',
  'properties',
  'readOnly',
  'required',
  'title',
  'type',
  'uniqueItems',
  'writeOnly',
  'xml',
])

// Keywords that `finishSchema` finishes itself, not `finishRare`.
const COMMON_KEYWORDS = new Set([
  '$ref',
  'allOf',
  'anyOf',
  'const',
  'default',
  'enum',
  'not',
  'nullable',
  'oneOf',
])

const COMPONENTS_FIELDS = defineFields({
  callbacks: map(refOr(convertCallback)),
  examples: map(convertReference),
  headers: map(refOr(convertParameter)),
  links: map(convertReference),
  parameters: map(refOr(convertParameter)),
  pathItems: DROP,
  requestBodies: map(refOr(convertRequestBody)),
  responses: map(refOr(convertResponse)),
  schemas: map(convertStandalone),
  securitySchemes: map((item, ctx) =>
    schemeType(item, ctx) === 'mutualTLS' ? DROP : convertReference(item, ctx),
  ),
})

const LICENSE_FIELDS = defineFields({
  identifier: DROP,
})

const INFO_FIELDS = defineFields({
  license: (item, ctx) => convertObject(item, ctx, LICENSE_FIELDS),
  summary: DROP,
})

const DOCUMENT_FIELDS = defineFields({
  components: (item, ctx) => convertObject(item, ctx, COMPONENTS_FIELDS),
  info: (item, ctx) => convertObject(item, ctx, INFO_FIELDS, finishSummary),
  jsonSchemaDialect: DROP,
  paths: map(convertPathItem, isNotExtension),
  security: convertSecurity,
  webhooks: DROP,
})

// A `$ref` into a removed part or keyword, or into any `items` or
// `additionalProperties`, which the conversion can replace with another schema,
// is replaced by its target, unless it already dangles. So is one that
// percent-encodes a character, which `find` decodes, as it can hide those
// segments, such as `#/%24defs/Pet`, unless it names a schema component. The
// segment after `#/components/<type>/` is a name, so a component named `items`
// is not one.
function isInlined(ref: string, ctx: Context): boolean {
  // Most name a schema component of the document, which stays. A `%2F` is a
  // slash, so more follows the name.
  const isNamed =
    schemaRoot === undefined &&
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
  if (ctx.root === schemaRoot) {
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
  return (
    (unconverted ||
      ref.includes('%') ||
      // The removed parts, spelled out, as a callback for each `$ref` costs
      // about 3% of the instructions of a conversion.
      ref.startsWith('#/webhooks/') ||
      ref.startsWith('#/components/pathItems/') ||
      // Empty for most, for which the pattern need not be compiled.
      (keywords !== '' && INTO_REPLACED.test(keywords))) &&
    resolvePointer(ref, ctx) !== undefined
  )
}

// The segment after `/properties/` is a name, such as `items` in a page of them.
const INTO_REPLACED =
  /^#?(?:\/properties\/[^/]*|\/(?!properties\/)[^/]*)*?\/(?:\$defs|additionalItems|additionalProperties|contains|contentSchema|definitions|dependentSchemas|else|if|items|patternProperties|prefixItems|propertyNames|then|unevaluatedItems|unevaluatedProperties)(?:\/|$)/

/** Whether the first key of `path`, which starts with `/`, is one no keyword names, so a schema renames it to an extension. */
function becomesExtension(path: string): boolean {
  const next = path.indexOf('/', 1)
  const key = next === -1 ? path.slice(1) : path.slice(1, next)
  return !V30_SCHEMA_KEYWORDS.has(key) && !REMOVED_KEYWORDS.includes(key)
}

/** A 3.0 Reference Object holds only `$ref`. */
function refOr(convert: Convert): Convert {
  const self: Convert = (value, ctx) => {
    const ref = getRef(value)
    if (ref === undefined) {
      return convert(value, ctx)
    }
    return isInlined(ref, ctx) ? inline(ref, ctx, self) : { $ref: ref }
  }
  return self
}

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
function keepsDiscriminator(schema: Record<string, unknown>, ctx: Context): boolean {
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

// Whether a key beside a `$ref` restricts nothing, so that the `$ref` can stay
// bare, not in an `allOf` with nothing beside it: an identifier, or the
// `definitions` zod-to-json-schema writes; a `discriminator`, as Exa writes; a
// 3.0-style `nullable`, which means nothing in 3.1, and which 3.0 keeps only
// beside a single `type`, as aide writes it; or a keyword that the target holds
// too, such as the `type` that Better Auth and OpenAI write, or all of them, as
// Zod writes for a named schema described twice, unless a 3.0-style `nullable`
// lets the target take null in 3.0.
function isRemovedBesideRef(value: Record<string, unknown>, key: string, ctx: Context): boolean {
  return (
    IDENTIFIER_KEYWORDS.has(key) ||
    key === 'discriminator' ||
    (key === 'nullable' && value.type === undefined) ||
    (!isAnnotation(key) && repeatsTarget(value, key, ctx))
  )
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

// A key holding `undefined` counts as missing, so it must not replace another
// schema's when the two are merged.
function withoutUndefined(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined))
}

// Whether each key of `value` that holds a value passes `test`, since a key
// holding `undefined` counts as missing.
function hasOnly(value: Record<string, unknown>, test: (key: string) => boolean): boolean {
  return Object.keys(value).every((key) => value[key] === undefined || test(key))
}

// Whether `value` holds nothing but `names` and annotations.
function isAnnotatedOnly(value: Record<string, unknown>, ...names: string[]): boolean {
  return hasOnly(value, (key) => names.includes(key) || isAnnotation(key))
}

function isEmptyList(value: unknown): boolean {
  return Array.isArray(value) && value.length === 0
}

// The `$ref` of a schema that holds only annotations beside it, or nothing, as
// the Anthropic API writes `examples` beside a `$ref` to a tagged union.
function getAnnotatedRef(value: unknown, ctx: Context): string | undefined {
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
function isTaggedRef(value: unknown, ctx: Context): boolean {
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

function isLooseUnfinished(schema: unknown, ctx: Context): boolean {
  if (!metUnfinished.has(schema)) {
    metUnfinished.add(schema)
    hasOneWay ||= isOneWay(schema, ctx)
  }
  return knownLoose.has(schema)
}

function markLoose(schema: unknown): void {
  if (metUnfinished.has(schema)) {
    knownLoose.add(schema)
  }
}

function convertSchemaRef(ref: string, ctx: Context, holder: unknown): unknown {
  if (!isInlined(ref, ctx)) {
    // The schema before each `allOf`, `anyOf` or `oneOf` in the path.
    for (let at = ref.indexOf('Of/'); at !== -1; at = ref.indexOf('Of/', at + 1)) {
      branchTargets.add(resolvePointer(ref.slice(0, ref.lastIndexOf('/', at)), ctx))
    }
    const target = resolvePointer(ref, ctx)
    if (
      // One into another file, such as `a.yaml#/b`, names no `$id`.
      (!ref.startsWith('#') && !ref.includes('#/')) ||
      (ref === '#' && schemaRoot === undefined) ||
      (target === undefined && DEFS_REF.test(ref))
    ) {
      pointRefs()
    }
    refTargets.add(target)
    const out = { $ref: ref }
    return losesInTarget(ref, target, ctx) ? loosened(out) : out
  }
  const out = inline(ref, ctx, convertSchema)
  if (out === DROP) {
    const whole = wholeOf(ref, ctx)
    if (whole !== undefined) {
      return convertSchemaRef(whole, ctx, holder)
    }
    cutHolders.add(holder)
    return loosened({})
  }
  return out
}

const WHOLE_DEFS_REF = /^(#(?:\/components\/schemas\/[^/]+)?)\/(?:\$defs|definitions)\/[^/]+$/

// A schema that is only a `$ref` into its own `$defs`, as Pydantic, ArkType and
// TypeBox write a recursive one, becomes that definition, so a `$ref` inside can
// name the schema. Not in a deeper place, as Hey API and OpenAPI Generator fail
// on a `$ref` to one.
function wholeOf(ref: string, ctx: Context): string | undefined {
  const whole = WHOLE_DEFS_REF.exec(ref)?.[1]
  const schema = whole && resolvePointer(whole, ctx)
  return isRecord(schema) &&
    schema.$ref === ref &&
    getRef(resolvePointer(ref, ctx)) === undefined &&
    hasOnly(schema, (key) => key === '$ref' || IDENTIFIER_KEYWORDS.has(key) || isAnnotation(key))
    ? whole
    : undefined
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
    return closed && all.every(acceptsAll)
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
  const [first, ...rest] = (joined ? [joined] : distinctItems).map((item) =>
    convertSchema(item, ctx),
  )
  if (rest.length === 0) {
    out.items = first
  } else {
    // Merged like any other `anyOf` once the whole input is converted.
    const union = { anyOf: [first, ...rest] }
    composed.push({ schema: union, input: prefixItems, key: 'anyOf' })
    out.items = union
  }
  return closed && !joined && rest.length === 0 && !isLoose(first)
}

const WIDEST: Record<string, (...limits: number[]) => number> = {
  minimum: Math.min,
  exclusiveMinimum: Math.min,
  minLength: Math.min,
  maximum: Math.max,
  exclusiveMaximum: Math.max,
  maxLength: Math.max,
}

// Schemas that differ only in their limits, as a latitude and a longitude do,
// or numbers that also differ in type or format, as a time and a value do,
// become one with the widest: many code generators write an empty class for a
// union of them. A limit that one of them lacks is dropped.
function joinLimits(schemas: unknown[]): unknown {
  const types = schemas.map((schema) => isRecord(schema) && schema.type)
  const areNumbers = types.every((type) => type === 'integer' || type === 'number')
  const others = schemas.map((schema) =>
    omitKeys(
      schema,
      (key) =>
        isAnnotation(key) ||
        Object.hasOwn(WIDEST, key) ||
        (areNumbers && (key === 'type' || key === 'format')),
    ),
  )
  if (new Set(others.map(jsonKey)).size > 1) {
    return undefined
  }
  const joined = others[0] as Record<string, unknown>
  if (areNumbers) {
    joined.type = types.includes('number') ? 'number' : 'integer'
    const formats = new Set(schemas.map((schema) => (schema as Record<string, unknown>).format))
    // Many code generators read a number without a format with 32 bits.
    const widest = joined.type === 'number' ? 'double' : 'int64'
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

function omitKeys(schema: unknown, omits: (key: string) => boolean): unknown {
  return isRecord(schema)
    ? Object.fromEntries(Object.entries(schema).filter(([key]) => !omits(key)))
    : schema
}

function acceptsAll(schema: unknown): boolean {
  return (
    schema === undefined ||
    schema === true ||
    (isRecord(schema) && Object.values(schema).every((value) => value === undefined))
  )
}

// Equal JSON values get the same key when their keys come in the same order,
// which equal objects need not do. A cyclic value is only equal to itself.
function jsonKey(value: unknown): unknown {
  try {
    return JSON.stringify(value)
  } catch {
    return value
  }
}

// Whether a `oneOf` of literals may share `value` unseen: equal objects can
// hold their keys in another order.
function mayRepeatUnseen(key: 'anyOf' | 'oneOf', value: unknown): boolean {
  return key === 'oneOf' && typeof value === 'object' && value !== null
}

// Serializes `value` once, not once per item, so a large `value` beside many
// items costs their sizes added, not multiplied.
function includesJson(items: unknown[], value: unknown): boolean {
  const key = jsonKey(value)
  return items.some((item) => jsonKey(item) === key)
}

// After the members the `allOf` already holds.
function addAllOf(out: Record<string, unknown>, member: unknown): void {
  out.allOf = [...(Array.isArray(out.allOf) ? out.allOf : []), member]
}

function addAnyOf(out: Record<string, unknown>, variants: unknown[]): void {
  if (out.anyOf === undefined) {
    out.anyOf = variants
  } else {
    addAllOf(out, { anyOf: variants })
  }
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

// `.` matches no line break, so a name that holds one had no schema to match.
const MATCHES_ALL = /^(?:\^?(?:\.\*|\(\.\*\)|\[\\s\\S\]\*)\$?)?$/

function loosened(out: object): object {
  LOOSE.add(out)
  return out
}

function isLoose(value: unknown): boolean {
  return typeof value === 'object' && value !== null && LOOSE.has(value)
}

function isEmptyRecord(value: unknown): boolean {
  return isRecord(value) && Object.keys(value).length === 0
}

// With no in-place applicator beside it, it means exactly `additionalProperties`.
function isUnevaluatedAdditional(schema: Record<string, unknown>): boolean {
  return (
    schema.unevaluatedProperties !== undefined &&
    IN_PLACE_APPLICATORS.every((key) => schema[key] === undefined)
  )
}

// The names allowed by a `propertyNames` that lists them, as Zod and Valibot
// write a record with enum or literal keys, when no other keyword names
// properties. Each becomes a property of its own, which 3.0 can express. A
// reusable enum is a `$ref` to it.
function enumNames(schema: Record<string, unknown>, ctx: Context): string[] | undefined {
  // Followed alone or beside annotations, such as the `description` Zod writes
  // for a described use, since other keywords beside it narrow the names
  // further. A target that is a `$ref` again holds no names here.
  const ref = getAnnotatedRef(schema.propertyNames, ctx)
  const values = listedValues(ref === undefined ? schema.propertyNames : resolvePointer(ref, ctx))
  if (
    values === undefined ||
    schema.properties !== undefined ||
    schema.patternProperties !== undefined ||
    schema.unevaluatedProperties !== undefined
  ) {
    return undefined
  }
  return values.filter((name) => typeof name === 'string')
}

// The values of an `enum`, a `const`, or an `anyOf` of those, as Zod writes a
// union of literals, beside only annotations and `type: "string"`.
function listedValues(schema: unknown): unknown[] | undefined {
  if (
    !isRecord(schema) ||
    !(schema.type === undefined || schema.type === 'string') ||
    !isAnnotatedOnly(schema, 'enum', 'const', 'anyOf', 'type')
  ) {
    return undefined
  }
  const { anyOf, const: value, enum: values } = schema
  const items = anyOf ?? values ?? [value]
  // Two of them together allow only the values in both.
  if (
    !Array.isArray(items) ||
    [anyOf, value, values].filter((item) => item !== undefined).length !== 1
  ) {
    return undefined
  }
  if (anyOf === undefined) {
    return items
  }
  const lists = items.map(listedValues)
  return lists.every((names) => names !== undefined) ? lists.flat() : undefined
}

// What 3.0 keeps of a schema however loose the rest of it becomes: its type,
// the properties that an object requires, all that a closed one allows, and the
// values, each a string, number, boolean or null, of a `const` or an `enum`
// that it holds a property to, also through a `$ref` beside only annotations,
// as Zod writes a literal with its own id. Null matches a `nullable` schema,
// even with an `enum`, as some read it, so such a schema or property keeps
// nothing, nor does a property whose `type` names null, which becomes `nullable`.
interface Tags {
  readonly type: unknown
  readonly values: Map<string, unknown[]>
  readonly required: string[]
  readonly closedTo?: string[] | undefined
}

function tagsOf(schema: Record<string, unknown>, ctx: Context): Tags {
  const values: Tags['values'] = new Map()
  if (schema.nullable === true) {
    return { type: undefined, values, required: [] }
  }
  const properties = isRecord(schema.properties) ? schema.properties : {}
  const required: string[] =
    schema.type === 'object' && Array.isArray(schema.required)
      ? schema.required.filter((name) => !isOneWay(properties[name as string], ctx))
      : []
  for (const name of Object.keys(properties)) {
    const value = properties[name]
    const property = getAnnotatedRef(value, ctx) === undefined ? value : follow(value, ctx)
    const held =
      isRecord(property) && property.nullable !== true && !hasType(property.type, 'null')
        ? property.const === undefined
          ? property.enum
          : [property.const]
        : undefined
    if (Array.isArray(held) && held.every((item) => typeof item !== 'object' || item === null)) {
      values.set(name, held)
    }
  }
  const isClosed = schema.additionalProperties === false && schema.patternProperties === undefined
  return {
    type: schema.type,
    values,
    required,
    closedTo: isClosed ? Object.keys(properties) : undefined,
  }
}

function isAlone(schema: Record<string, unknown>): boolean {
  return (schema.$ref ?? schema.allOf ?? schema.anyOf ?? schema.oneOf) === undefined
}

// The schema with all that apply in place: its `$ref`, `allOf` and unions.
function partsOf(schema: unknown, ctx: Context): Record<string, unknown>[] {
  if (isRecord(schema) && isAlone(schema)) {
    return [schema]
  }
  const parts = new Set([schema])
  for (const part of parts) {
    if (!isRecord(part)) {
      parts.delete(part)
      continue
    }
    const ref = getRef(part)
    if (ref !== undefined) {
      parts.add(resolvePointer(ref, ctx))
    }
    for (const branches of [part.allOf, part.anyOf, part.oneOf]) {
      if (Array.isArray(branches)) {
        branches.forEach((branch) => parts.add(branch))
      }
    }
  }
  return [...parts] as Record<string, unknown>[]
}

// Whether 3.0 requires the property in one direction only, as it applies
// `required` to a `readOnly` property in responses only, and to a `writeOnly`
// one in requests only. A nullable `$ref` or union can give way to a part of it.
function isOneWay(value: unknown, ctx: Context): boolean {
  return partsOf(value, ctx).some((part) => part.readOnly === true || part.writeOnly === true)
}

function convertOneWay(item: unknown): unknown {
  hasOneWay ||= item === true
  return clone(item)
}

// Whether 3.0 lets a request or a response leave out a property that 2020-12
// requires everywhere, also one that another member of an `allOf` holds.
function requiresOneWay(schema: Record<string, unknown>, ctx: Context): boolean {
  if (schema.required === undefined && isAlone(schema)) {
    return false
  }
  const parts = partsOf(schema, ctx)
  const names = new Set(parts.flatMap(({ required }) => (required ?? []) as unknown[]))
  return (
    names.size > 0 &&
    parts.some(({ properties, additionalProperties }) =>
      isRecord(properties)
        ? Object.keys(properties).some((name) => names.has(name) && isOneWay(properties[name], ctx))
        : isOneWay(additionalProperties, ctx),
    )
  )
}

// Whether no value matches both: they have different types, other than an
// integer and a number, or one requires a property that the other holds to
// other values, as OpenAI, Zod and oRPC write a tagged union, or does not
// allow, as schemars writes an enum of Rust.
function isApart(a: Tags, b: Tags): boolean {
  if (typeof a.type === 'string' && typeof b.type === 'string' && a.type !== b.type) {
    return ![a.type, b.type].every((type) => type === 'integer' || type === 'number')
  }
  if (forbids(a, b) || forbids(b, a)) {
    return true
  }
  for (const [name, values] of a.values) {
    const others = b.values.get(name)
    if (
      others !== undefined &&
      (a.required.includes(name) || b.required.includes(name)) &&
      values.every((value) => !others.includes(value))
    ) {
      return true
    }
  }
  return false
}

function forbids({ closedTo }: Tags, { required }: Tags): boolean {
  return closedTo !== undefined && required.some((name) => !closedTo.includes(name))
}

// The schema that a chain of `$ref`s from `value` ends at. A `$ref` back into
// a target being inlined is cut to `{}`, which keeps nothing, and so is a
// `$ref` whose chain of `$ref`s reaches one, or that a copy reused here cut.
// What `nullPair` widens takes both null and the rest, so it tells nothing either.
function follow(value: unknown, ctx: Context): unknown {
  const visited = new Set<string>()
  let target = value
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
    target = resolvePointer(ref, ctx)
  }
  return nullPair(target) === undefined ? target : undefined
}

// The tags of a schema and of the members of its `allOf`, which take every
// value it takes, as OpenAI writes a resource as an `allOf` of an item and its ID.
function partTags(schema: unknown, ctx: Context): Tags[] {
  const target = follow(schema, ctx)
  const parts =
    isRecord(target) && Array.isArray(target.allOf)
      ? [target, ...target.allOf.map((member) => follow(member, ctx))]
      : [target]
  return parts.filter(isRecord).map((part) => tagsOf(part, ctx))
}

// Without a `mapping`, a tag names its schema. Many leave it out over schemas
// that hold the tag to a `const` of another value, which Hey API reads in 3.1,
// but not the `enum` it becomes. Where no `mapping` can be written, as over the
// user and assistant messages of OpenAI, which share a tag, clients would look
// for tags that no value has, so the `discriminator` is removed.
function mapTags(out: Record<string, unknown>, branches: unknown, ctx: Context): void {
  const discriminator = out.discriminator as Record<string, unknown>
  const mapping = new Map<unknown, string>()
  let canMap = true
  let hasOtherTag = false
  for (const branch of Array.isArray(branches) ? branches : []) {
    const ref = getAnnotatedRef(branch, ctx)
    const tags = partTags(branch, ctx).flatMap(
      ({ values }) => values.get(discriminator.propertyName as string) ?? [],
    )
    canMap &&=
      ref !== undefined &&
      tags.length > 0 &&
      tags.every((tag) => typeof tag === 'string' && !mapping.has(tag))
    hasOtherTag ||= ref !== undefined && tags.length > 0 && !tags.includes(ref.split('/').pop())
    tags.forEach((tag) => mapping.set(tag, ref as string))
  }
  if (!canMap && hasOtherTag) {
    delete out.discriminator
  } else if (canMap && mapping.size > 0) {
    discriminator.mapping = Object.fromEntries(mapping)
  }
}

// Whether no value matches two of the branches, however loose they become.
function isDisjoint(branches: unknown[], ctx: Context): boolean {
  const tags = branches.map((branch) => partTags(branch, ctx))
  return tags.every((parts, index) =>
    tags
      .slice(index + 1)
      .every((others) => parts.some((part) => others.some((other) => isApart(part, other)))),
  )
}

// A schema that lost a restriction accepts more values. A `not` over it would
// then reject values the original accepts, and so would a `oneOf` whose
// branches may now overlap, so the `not` is removed and the `oneOf` becomes
// an `anyOf`, unless no two branches can match the same value. Returns
// whether the schema is loosened by what it holds.
function loosen(
  out: Record<string, unknown>,
  schema: Record<string, unknown>,
  ctx: Context,
): boolean {
  let loose = false
  if (isLoose(out.not)) {
    delete out.not
    loose = true
  } else if (metUnfinished.size > 0) {
    strict.add(schema.not)
  }
  // drf-spectacular writes a nullable JSON field as a `oneOf` of null and `{}`,
  // and ASP.NET a `$ref` to a schema that admits null, such as `JsonNode?`.
  // Both match null, so the `oneOf` rejects it, as one of a plain integer and a
  // plain number, which Litestar writes for `int | float`, rejects an integer.
  const { oneOf } = out
  if (
    Array.isArray(oneOf) &&
    (oneOf.some(isLoose) ||
      ['integer', 'number'].every((type) =>
        oneOf.some((branch) => isPlain(branch, type, 'nullable')),
      ) ||
      (oneOf.some((branch) => isNullBranch(branch, out)) &&
        (schema.oneOf as unknown[]).some((branch) => {
          const ref = getRef(branch)
          const target = ref === undefined ? branch : resolvePointer(ref, ctx)
          // `type: ["null"]`, as OpenStack writes it, is null alone too.
          return admitsNull(target) && String((target as { type?: unknown }).type) !== 'null'
        })))
  ) {
    if (!isDisjoint(schema.oneOf as unknown[], ctx)) {
      addAnyOf(out, oneOf)
      delete out.oneOf
    }
    loose = true
  } else if (metUnfinished.size > 0) {
    strict.add(schema.oneOf)
  }
  return (
    loose ||
    holdsLoose(out) ||
    (Array.isArray(out.allOf) && out.allOf.some(isLoose)) ||
    (Array.isArray(out.anyOf) && out.anyOf.some(isLoose))
  )
}

function holdsLoose(out: Record<string, unknown>): boolean {
  return (
    isLoose(out.items) ||
    isLoose(out.additionalProperties) ||
    (isRecord(out.properties) && Object.values(out.properties).some(isLoose))
  )
}

// The one type besides `null` that `type` names, which 3.0 keeps as it is.
function singleType(type: unknown): string | undefined {
  if (!Array.isArray(type)) {
    return typeof type === 'string' && type !== 'null' ? type : undefined
  }
  const rest = type.filter((item) => typeof item === 'string' && item !== 'null')
  return rest.length === 1 ? rest[0] : undefined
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

// Only null matches it. 3.0 admits null only through `nullable`, which
// needs a `type` beside it, and code generators drop a bare `enum: [null]`. As
// a string, OpenAPI Generator would merge it into the string enum beside it, and
// ogen could not tell the two apart.
function onlyNull(): Record<string, unknown> {
  return { type: 'boolean', nullable: true, enum: [null] }
}

function isOnlyNull(values: unknown): boolean {
  return Array.isArray(values) && values.length === 1 && values[0] === null
}

// A 3.1 schema of only a `type` or `enum` that admits null alone.
function isNullSchema(schema: unknown): boolean {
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

function isAnnotation(name: string): boolean {
  return ANNOTATION_KEYWORDS.has(name) || name.startsWith('x-')
}

// The schema around a branch holds `name` with the same value, as ArkType
// writes the description of a described union into every branch too.
// `additionalProperties` reads the `properties` beside it, so it repeats only
// beside the same ones.
function repeats(
  out: Record<string, unknown>,
  branch: Record<string, unknown>,
  name: string,
): boolean {
  return (
    Object.hasOwn(out, name) &&
    jsonKey(out[name]) === jsonKey(branch[name]) &&
    (name !== 'additionalProperties' || jsonKey(out.properties) === jsonKey(branch.properties))
  )
}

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

// A value read before `isRecord`, whose check costs more.
type Unchecked = Record<string, unknown> | null | undefined

// Only null matches the branch, as `{ type: "null" }` becomes, and its other
// keywords repeat the schema around it, or only document null, as Lithic and
// Mailgun write a `description` of the null case.
function isNullBranch(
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
function admitsNull(schema: unknown): boolean {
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

// The schema that `schema` stands for, read through one `$ref`, which keeps
// nothing where a copy cut it to `{}`. What `nullPair` reads as nullable tells
// nothing either.
function throughRef(schema: unknown, ctx: Context): unknown {
  const ref = getRef(schema)
  let target = schema
  if (ref !== undefined && nullPair(schema) === undefined) {
    target = cutHolders.has(schema) ? undefined : resolvePointer(ref, ctx)
  }
  return nullPair(target) === undefined ? target : undefined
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
function untypedRejectsNull(schema: unknown, ctx: Context, isInline = false): boolean {
  if (!isRecord(schema) || schema.type !== undefined) {
    return false
  }
  // A `const` takes the place of any `enum` in 3.0, so it decides alone.
  if (schema.const !== undefined) {
    return schema.const !== null
  }
  // Unless `isInline`, a `oneOf` with an object branch, as Zod writes a
  // discriminated union, and GitHub and Notion a tagged one, does not count.
  // NSwag writes a type it never defines for a nullable `$ref` to one, where the
  // `anyOf` pair gives an empty class, though it reads an inline one as its first
  // branch.
  const branches = schema.anyOf ?? schema.oneOf
  return (
    (Array.isArray(schema.enum) && !schema.enum.includes(null)) ||
    (Array.isArray(schema.allOf) && schema.allOf.some((member) => refRejectsNull(member, ctx))) ||
    (Array.isArray(branches) &&
      branches.length > 0 &&
      branches.every((branch) => refRejectsNull(branch, ctx)) &&
      (isInline ||
        !(branches === schema.oneOf && branches.some((branch) => isObjectBranch(branch, ctx)))))
  )
}

// A schema with an `"object"` `type`, read through one `$ref`.
function isObjectBranch(schema: unknown, ctx: Context): boolean {
  const target = throughRef(schema, ctx)
  return isRecord(target) && hasType(target.type, 'object')
}

// An inline union whose branches each reject null, as Pydantic writes an
// `Optional` tagged union, and Valibot and Zod a nullable union, with a branch
// that `scalarOneOf` does not take, which then makes a nullable union of
// scalars one flat `oneOf` instead, as Effect writes a nullable number.
function unionRejectsNull(schema: Record<string, unknown>, ctx: Context): boolean {
  const branches = schema.anyOf ?? schema.oneOf
  return (
    Array.isArray(branches) &&
    untypedRejectsNull(schema, ctx, true) &&
    branches.some((branch) => !isRecord(branch) || !ONE_OF_TYPES.has(branch.type as string))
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
function dropBranches(
  out: Record<string, unknown>,
  key: 'anyOf' | 'oneOf',
  isSelf: (ref: string | undefined) => boolean,
): boolean {
  const branches = key === 'anyOf' ? joinUnions(out) : (out[key] as unknown[])
  // An integer beside a number, as Pydantic writes `int | float`, is one of its
  // values. Code generators write a class for the union.
  const hasNumber = key === 'anyOf' && branches.some((branch) => isPlain(branch, 'number'))
  // Null goes last. Before the others, mock servers and documentation answer with
  // it, and the `unknown` of Hey API's Zod schemas matches first. It is a copy,
  // since a null shared with a property is rewritten there, and a YAML dump
  // writes an alias for a list that two places share.
  const others: unknown[] = []
  const nulls: unknown[] = []
  for (const branch of branches) {
    // oRPC 1.x and Zod write an optional value as a union with `{ not: {} }`.
    if (matchesNothing(branch) || (hasNumber && isPlain(branch, 'integer'))) {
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

// A union or an `allOf` of one schema gives way to it when only annotations sit
// beside it, or keywords that it repeats. An annotation there describes the
// whole, so it wins. NSwag and oapi-codegen otherwise write a class around the
// schema, and Kiota gives several such schemas the same class.
function unwrap(out: Record<string, unknown>, key: 'allOf' | 'anyOf' | 'oneOf'): void {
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
        (name === 'format' && member.format === undefined),
    )
  ) {
    delete out[key]
    Object.assign(out, { ...member, ...out })
  }
}

// The branches of an `anyOf`, where another `anyOf`, as Zod nests one for each
// `.or()`, or one of `exclusiveUnions`, as Zod nests a `type` list or a nullable
// `$ref`, gives way to its own branches when it adds nothing else to them. Kiota
// skips a union inside another. Null gets a branch of its own, since code
// generators ignore `nullable` in a branch, as Zod writes a nullable member. One
// beside only null stays, since NSwag reads null only from such a pair.
function joinUnions(out: Record<string, unknown>): unknown[] {
  const branches = out.anyOf as unknown[]
  if (branches.filter((branch) => !isNullBranch(branch, out)).length < 2) {
    return branches
  }
  const joined = branches.flatMap((branch) => {
    const name = exclusiveUnions.has(branch) ? 'oneOf' : 'anyOf'
    return isRecord(branch) &&
      Array.isArray(branch[name]) &&
      hasOnly(branch, (key) => key === name || repeats(out, branch, key))
      ? branch[name]
      : [branch]
  })
  if (!joined.some(takesNull)) {
    return joined
  }
  const others = joined.map((branch) => (takesNull(branch) ? withoutNull(branch) : branch))
  return joined.some((branch) => isNullBranch(branch, out)) ? others : [...others, onlyNull()]
}

// Whether a converted schema takes null beside other values. A nullable union
// of literals without null became an `enum` that rejects it.
function takesNull(schema: unknown): schema is Record<string, unknown> {
  return (
    isRecord(schema) &&
    schema.nullable === true &&
    !isOnlyNull(schema.enum) &&
    !(Array.isArray(schema.enum) && !schema.enum.includes(null)) &&
    !NOT_NULLABLE_KEYWORDS.some((name) => name !== 'enum' && schema[name] !== undefined)
  )
}

function withoutNull(schema: Record<string, unknown>): Record<string, unknown> {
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
function takesAnyValue(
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

function takesWholeType(
  branch: unknown,
  type: string,
  isSelf: (ref: string | undefined) => boolean,
): boolean {
  return (
    isRecord(branch) &&
    branch.type === type &&
    hasOnly(
      branch,
      (key) =>
        key === 'type' ||
        isAnnotation(key) ||
        ((key === 'items' || key === 'additionalProperties') &&
          (branch[key] === true || isEmptyRecord(branch[key]) || isSelf(getRef(branch[key])))),
    )
  )
}

function isPlain(branch: unknown, type: string, other?: string): boolean {
  return (
    (branch as Unchecked)?.type === type &&
    isRecord(branch) &&
    hasOnly(branch, (key) => key === 'type' || key === other)
  )
}

function matchesNothing(branch: unknown): boolean {
  return isEmptyRecord((branch as Unchecked)?.not)
}

// The member of a branch that is an `allOf` of one, as a described `$ref`
// becomes, which Zod and utoipa write for a nullable reference. The annotations
// that the union around it lacks move there. Code generators read a description
// only there, and Kiota the type of the `$ref`. In an `allOf`, as utoipa writes
// a flattened field, Kiota then keeps the name of the schema around it.
function unwrapAllOf(branch: unknown, out: Record<string, unknown>): unknown {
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

function isCheckedType(type: unknown): boolean {
  return type === 'string' || type === 'integer' || type === 'number'
}

// The branches of a union that hold only checks of the scalar beside them, as
// in a string that is an `ipv4` or an `ipv6`, get its `type`. Code generators
// read one without as a value of any type, and OpenAPI Generator writes the
// union as a type it never defines.
function typeChecks(schema: Record<string, unknown>, key: 'anyOf' | 'oneOf'): void {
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

// Whether a member of an `allOf` holds only checks and annotations, and maybe
// the given `type`, with its `enum` and `nullable`.
function isCheck(member: unknown, type?: unknown): member is Record<string, unknown> {
  return (
    isRecord(member) &&
    hasOnly(
      member,
      (name) =>
        CHECKS.has(name) ||
        isAnnotation(name) ||
        (type !== undefined && member.type === type && ['type', 'enum', 'nullable'].includes(name)),
    )
  )
}

function hasTypeOf(member: unknown, schema: Record<string, unknown>): boolean {
  return isRecord(member) && member.type === schema.type && member.nullable === schema.nullable
}

// Moves the members of an `allOf` into the schema around it where they fit. Zod
// writes a string with several patterns, and Effect the checks after a
// description, as members that have no `type`, which code generators read as a
// value of any type. Zod's `.and()` and TypeBox's `Intersect` write the `type` in
// each member instead, and malli's `:and` in one beside a `{}`, which NSwag and
// Kiota read as a class.
function joinChecks(schema: Record<string, unknown>): void {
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

// Writes a pair of a schema and null without the union where 3.0 can, since code
// generators read the pair as a union or an empty class. Zod writes a nullable
// object, array, or integer as an `anyOf` of the two, and typia and Litestar as
// a `oneOf`, which means the same when the schema takes `nullable`.
function mergeNullable(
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
    // 3.0 needs null in an `enum` too, not only `nullable`.
    if (Array.isArray(other.enum) && !other.enum.includes(null)) {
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
  if (out.oneOf !== undefined) {
    return
  }
  // The pair becomes a `oneOf` when the branch rejects null, as null then matches
  // one branch only. NSwag reads that as nullable, and the `anyOf` as an empty
  // class. A pair a `$ref` points to stays, since NSwag gives each `$ref` to a
  // `oneOf` with null a type it never defines.
  if (!isTarget && branchRejectsNull(other, ctx)) {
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
    // A `type` or `allOf` beside the pair rejects the null that this one admits.
    Object.keys(other).every(
      (name) =>
        !Object.hasOwn(out, name) ||
        isAnnotation(name) ||
        (name !== 'type' && name !== 'allOf' && repeats(out, other, name)),
    ) &&
    // `additionalProperties` reads the `properties` beside it.
    !(Object.hasOwn(other, 'additionalProperties') && Object.hasOwn(out, 'properties')) &&
    !(Object.hasOwn(other, 'properties') && Object.hasOwn(out, 'additionalProperties'))
  )
}

// A `$ref` rejects null when its target does, with or without a `type`, an inline
// union when each of its branches does, and an `allOf` when any of its members
// does, such as the `$ref` with siblings that Zod writes for a described
// reference, or either side of an intersection.
function branchRejectsNull(branch: unknown, ctx: Context): boolean {
  return (
    keptRejectsNull(branch, ctx) ||
    (isRecord(branch) &&
      (unionRejectsNull(branch, ctx) ||
        (Array.isArray(branch.allOf) &&
          branch.allOf.some((member) => keptRejectsNull(member, ctx)))))
  )
}

// A pair of null and a union with a null branch of its own, as OpenAI writes
// `stop`, gives way to the union. Kiota skips a union inside another, and ogen
// stops at one.
function dropOuterNull(schema: Record<string, unknown>, ctx: Context, isTarget: boolean): void {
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

function isUnion(schema: unknown): boolean {
  return isRecord(schema) && (schema.anyOf !== undefined || schema.oneOf !== undefined)
}

// Whether no value matches two of the branches, by their types, read through a
// `$ref`.
function areDisjoint(branches: unknown[], ctx: Context): boolean {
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

function valueType(value: unknown): string {
  if (value === null) {
    return 'null'
  }
  if (Array.isArray(value)) {
    return 'array'
  }
  if (typeof value === 'boolean') {
    return 'boolean'
  }
  if (typeof value === 'number') {
    return Number.isInteger(value) ? 'integer' : 'number'
  }
  // A `Date`, as js-yaml reads a date, becomes a string in JSON.
  return isRecord(value) ? 'object' : 'string'
}

// NSwag reads a union of strings with no `type` beside it, as Zod writes an
// email or an empty string and OpenSearch a documented enum, as an empty class
// or as a type it never defines, and oapi-codegen as a union it wraps. So a union
// of one scalar type, or of that and null, gets the `type` its branches have, or
// `"number"` when only some hold integers. Beside a file or a lone `enum`, Orval
// would read that `type` alone.
function typeUnion(
  schema: Record<string, unknown>,
  key: 'anyOf' | 'oneOf',
  isBranchTarget: boolean,
): void {
  const branches = schema[key]
  if (!Array.isArray(branches) || schema.type !== undefined) {
    return
  }
  const others = branches.filter((branch) => !isNullBranch(branch, schema))
  const types = new Set(
    others.map((branch) =>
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
function nullableObjects(schema: Record<string, unknown>, ctx: Context): void {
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
// skips a union inside another and then reads only null. It stays where the
// branches are neither all objects nor of different types, as NSwag reads null
// only from such a pair, unless it is an `anyOf` that a `$ref` points to. A
// `oneOf` of objects stays, as ogen reads it only there.
function joinNullable(schema: Record<string, unknown>, ctx: Context, isTarget: boolean): void {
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
  if (anyOf !== undefined && own.every((branch) => isObject(branch, ctx))) {
    delete schema[key]
    Object.assign(schema, { ...notes, ...schema, anyOf: [...own, nullBranch] })
  } else if (
    (key === 'oneOf' || isTarget) &&
    ((key === 'anyOf' && anyOf !== undefined) ||
      (areDisjoint(own, ctx) &&
        // Null twice, as for `oneOf: [nullable, null]`, is no null.
        (oneOf === undefined || own.every((branch) => branchRejectsNull(branch, ctx)))))
  ) {
    Object.assign(schema, { ...notes, ...schema, [key]: [...own, nullBranch] })
  }
}

function isObject(schema: unknown, ctx: Context): boolean {
  const target = throughRef(schema, ctx)
  return (
    hasObjectType(target) ||
    (isRecord(target) &&
      Array.isArray(target.allOf) &&
      target.allOf.some((member) => hasObjectType(throughRef(member, ctx))))
  )
}

function hasObjectType(schema: unknown): boolean {
  return isRecord(schema) && schema.type === 'object'
}

// Beside a nullable `type`, one of the branches can take null instead of a
// branch of its own, which Kiota reads as a boolean, datamodel-code-generator as
// an enum, and Hey API's Zod schemas as any value. It is copied, as other schemas
// can share it. A union can hold itself, so only one inside another is read.
function branchesWithNull(branches: unknown[], isInner: boolean): unknown[] | undefined {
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

function hasEnum(schema: unknown): boolean {
  return isRecord(schema) && Array.isArray(schema.enum)
}

// Makes one enum of those of each type in a union, since code generators read
// one-value enums as a string or as a union of one-value types. Zod, Valibot,
// TypeBox and GrowthBook write a union of literals as an `anyOf` of `const`s,
// GitHub as a `oneOf`, and ArkType and TypeBox a nullable one with null beside
// them.
function mergeEnums(out: Record<string, unknown>, key: 'anyOf' | 'oneOf'): void {
  const branches = out[key] as unknown[]
  const notes = enumNotes(out, branches)
  const merged = new Map<unknown, { enum: unknown[]; seen: Set<unknown> }>()
  const result: unknown[] = []
  for (const branch of branches) {
    if (
      !isRecord(branch) ||
      !Array.isArray(branch.enum) ||
      branch.nullable === true ||
      !(out.type === undefined || out.type === branch.type) ||
      !Object.keys(branch).every(
        (name) =>
          name === 'type' || name === 'enum' || notes !== undefined || repeats(out, branch, name),
      )
    ) {
      result.push(branch)
      continue
    }
    let group = merged.get(branch.type)
    if (group === undefined) {
      group = { enum: [], seen: new Set() }
      merged.set(branch.type, group)
      result.push({ type: branch.type, enum: group.enum, ...notes })
    }
    for (const value of branch.enum) {
      if (mayRepeatUnseen(key, value)) {
        return
      }
      const valueKey = jsonKey(value)
      if (!group.seen.has(valueKey)) {
        group.seen.add(valueKey)
        group.enum.push(value)
      } else if (key === 'oneOf') {
        // It rejects a value that two branches share.
        return
      }
    }
  }
  if (result.length > 1) {
    // The union has other types too, as Zod writes `'a' | 'b' | number`, and utoipa
    // the unit variants of a Rust enum beside its other variants. `scalarOneOf`
    // can turn it into a `oneOf`.
    out[key] = result
  } else {
    delete out[key]
    // Names and descriptions that the author wrote beside the union stay.
    Object.assign(out, { ...(result[0] as object), ...out })
  }
}

// Discord and schemars write an enum with documented values as a union of
// `const`s that each have a `title` or a `description`. When every branch is one,
// or an enum, or null, those move to the extensions that code generators read,
// with one item per value. Other annotations go, such as the `default` of each
// `const` in OpenAI's document, since beside the union openapi-typescript and
// Orval read only its `type`, and OpenAPI Generator's Java client does not
// compile.
function enumNotes(
  out: Record<string, unknown>,
  branches: unknown[],
): Record<string, unknown[]> | undefined {
  const literals = branches.filter((branch) => !isNullBranch(branch, out))
  const [first] = literals
  const values = new Set<unknown>()
  const titles: unknown[] = []
  const descriptions: unknown[] = []
  for (const branch of literals) {
    if (
      !isRecord(branch) ||
      !Array.isArray(branch.enum) ||
      branch.enum.includes(null) ||
      branch.type !== (first as Record<string, unknown>).type ||
      !Object.keys(branch).every(
        (name) =>
          name === 'type' ||
          name === 'enum' ||
          (isAnnotation(name) && !name.startsWith('x-enum')) ||
          repeats(out, branch, name),
      )
    ) {
      return undefined
    }
    const title = repeats(out, branch, 'title') ? undefined : branch.title
    const description = repeats(out, branch, 'description') ? undefined : branch.description
    for (const value of branch.enum) {
      const key = jsonKey(value)
      if (!values.has(key)) {
        values.add(key)
        titles.push(title)
        descriptions.push(description)
      }
    }
  }
  // OpenAPI Generator writes the names as they are, so a `title` such as `class`,
  // `Very low`, Python's `None`, or Rust's `Self` describes its value instead.
  const areNames =
    new Set(titles).size === titles.length &&
    titles.every(
      (title) => typeof title === 'string' && /^(?!(?:None|True|False|Self)$)[A-Z]\w*$/.test(title),
    )
  const notes = areNames
    ? descriptions
    : descriptions.map((description, index) => description ?? titles[index])
  return {
    ...(areNames && { 'x-enum-varnames': titles }),
    ...(notes.some(Boolean) && { 'x-enum-descriptions': notes.map((note) => note ?? '') }),
  }
}

const ONE_OF_TYPES = new Set(['array', 'boolean', 'integer', 'number', 'string'])
const MAP_TYPES = new Set(['boolean', 'integer', 'string'])

// Writes an `anyOf` of different types as a `oneOf`. No value has two of these
// types but an integer, which is a number too, and only a null branch lets null
// match, so it means the same. NSwag reads the `oneOf` as its first branch and
// the OpenAPI Generator TypeScript client as a union, but the `anyOf` as an empty
// class. Zod writes a union of scalars as a `type` list, which becomes an
// `anyOf`, ArkType, Valibot and Pydantic as an `anyOf`, also with an array, as for
// `string | string[]`, and Effect a number as an `anyOf` of it and the strings it
// writes for NaN and the infinities.
function scalarOneOf(out: Record<string, unknown>, ctx: Context, isNearList = false): void {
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

// The type of every value that a branch takes, also through a `$ref`. An object
// that names no properties, such as `{ type: "object" }`, has none, since
// OpenAPI Generator's Java client also reads a string as one, which then matches
// two branches. Nor does one with a union in it, or a map of numbers, objects or
// lists, as `typescript-fetch` or the Java client does not compile such a `oneOf`.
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
      (isRecord(other) && (isEmptyRecord(other) || MAP_TYPES.has(other.type as string))))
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
function namedOneOf(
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
          untypedRejectsNull(union, ctx, true)) &&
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

// Puts a copy of each union in its places, once all that it holds is settled.
function copyUnions(copies: Map<Record<string, unknown>, Record<string, unknown>>): void {
  for (const [schema, union] of copies) {
    if (Array.isArray(union.oneOf)) {
      const pair = schema.oneOf ?? schema.anyOf
      delete schema.oneOf
      delete schema.anyOf
      copyTarget(schema, union)
      if (Array.isArray(pair)) {
        ;(schema.oneOf as unknown[]).push(pair[1])
      }
    }
  }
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
function isSafeBranch(branch: unknown, ctx: Context): boolean {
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
function valueTypes(values: unknown[]): string[] {
  const types = new Set(values.map(valueType))
  if (types.has('number')) {
    types.delete('integer')
  }
  return [...types]
}

function isOfType(value: unknown, type: string): boolean {
  const own = valueType(value)
  return own === type || (own === 'integer' && type === 'number')
}

function holdsOnly(value: unknown, name: string): boolean {
  return isRecord(value) && typeof value[name] === 'string' && hasOnly(value, (key) => key === name)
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
  const exclusive = schema[exclusiveKey]
  if (typeof exclusive === 'number') {
    if (!(typeof bound === 'number' && (bound - exclusive) * sign > 0)) {
      out[key] = exclusive
      out[exclusiveKey] = true
    }
  } else if (exclusive === true && typeof bound === 'number') {
    out[exclusiveKey] = true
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
  // 3.0 allows no other keywords, so unknown ones become extensions.
  const keys = Object.keys(out)
  for (let index = 0; index < keys.length; index++) {
    const key = keys[index]!
    if (!V30_SCHEMA_KEYWORDS.has(key) && !key.startsWith('x-')) {
      if (!Object.hasOwn(out, `x-${key}`)) {
        out[`x-${key}`] = out[key]
      }
      delete out[key]
    }
  }
  return loose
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
    if ((LOOSE.size > 0 && holdsLoose(out)) || (hasOneWay && requiresOneWay(schema, ctx))) {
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
  // 3.0 ignores the siblings of a `$ref`, but not the members of an `allOf`. It
  // goes last, so that a `$ref` to another member still finds it.
  if (typeof input.$ref === 'string') {
    if (getAnnotatedRef(input, ctx) !== undefined) {
      schema = Object.fromEntries(Object.entries(input).filter(([key]) => isAnnotation(key)))
      for (const key in out) {
        if (!Object.hasOwn(schema, key)) {
          delete out[key]
        }
      }
    }
    addAllOf(out, convertSchemaRef(input.$ref, ctx, input))
  }
  if (schema.const !== undefined) {
    out.enum = [clone(schema.const)]
  }
  if (Array.isArray(schema.enum) && schema.enum.length === 0) {
    addAllOf(out, { not: {} })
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
  // Most schemas have no `oneOf` or `not`, in a document where nothing is loose.
  let loose =
    ((LOOSE.size > 0 || out.oneOf !== undefined || out.not !== undefined) &&
      loosen(out, schema, ctx)) ||
    lost ||
    constOutsideEnum ||
    isEmptyList(schema.oneOf) ||
    isEmptyList(schema.anyOf) ||
    (hasOneWay && requiresOneWay(schema, ctx))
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

function isBareRef(value: Record<string, unknown>, ctx: Context): boolean {
  return hasOnly(value, (key) => key === '$ref' || isRemovedBesideRef(value, key, ctx))
}

// Apart from `readNullPair`, since it runs for every schema.
function nullPair(value: unknown): Record<string, unknown> | undefined {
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
function namedPair(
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

function convertPlaced(value: unknown, ctx: Context): unknown {
  const ref = getRef(value)
  const target = ref?.startsWith('#/components/') ? resolvePointer(ref, ctx) : undefined
  const pair = isRecord(target) ? namedPair(value, target, ctx) : undefined
  return convertSchema(pair ?? value, ctx)
}

// For a schema that is no branch of a union: see `maybeOnlyNull`.
function convertStandalone(value: unknown, ctx: Context): unknown {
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
  return convertStandalone(value, ctx)
}

function convertSchema(value: unknown, ctx: Context): unknown {
  if (typeof value === 'boolean') {
    return value ? {} : { not: {} }
  }
  const pair = nullPair(value)
  if (pair !== undefined) {
    return loosened(convertObject(pair, ctx, SCHEMA_FIELDS, finishSchema) as object)
  }
  const ref = getRef(value)
  if (
    ref !== undefined &&
    (isBareRef(value as Record<string, unknown>, ctx) || isTaggedRef(value, ctx))
  ) {
    return convertSchemaRef(ref, ctx, value)
  }
  return convertObject(value, ctx, SCHEMA_FIELDS, finishSchema, revisitSchema)
}

// TypeSpec writes a file as a body whose schema only names its media type. Its
// raw bytes are no JSON value that a `type` could reject, and code generators
// read a file only from a string.
function convertBody(value: unknown, ctx: Context): unknown {
  const out = convertPlaced(value, ctx)
  return isRecord(value) &&
    typeof value.contentMediaType === 'string' &&
    !JSON_MEDIA_TYPE.test(value.contentMediaType) &&
    isAnnotatedOnly(value, 'contentMediaType')
    ? { type: 'string', ...(out as object) }
    : out
}

function convertParameter(value: unknown, ctx: Context): unknown {
  return convertObject(value, ctx, PARAMETER_FIELDS)
}

function convertMediaType(value: unknown, ctx: Context): unknown {
  return convertObject(value, ctx, MEDIA_TYPE_FIELDS)
}

// 3.1 writes a file as a body with no schema, or an empty one, since its media
// type says enough. OpenAPI Generator leaves out such a body in 3.0, which
// marks a file with a binary string.
function convertContent(value: unknown, ctx: Context): unknown {
  const out = convertMediaTypes(value, ctx)
  if (isRecord(out)) {
    for (const name in out) {
      // Most bodies are JSON.
      if (name !== 'application/json' && Object.hasOwn(out, name)) {
        out[name] = markFile(name, out[name], (value as Record<string, unknown>)[name], ctx)
      }
    }
  }
  return out
}

function markFile(name: string, mediaType: unknown, source: unknown, ctx: Context): unknown {
  if (!isRecord(mediaType)) {
    return mediaType
  }
  if (BINARY_MEDIA_TYPE.test(name)) {
    const { schema = {} } = mediaType
    return isRecord(schema) && isAnnotatedOnly(schema)
      ? { ...mediaType, schema: { type: 'string', format: 'binary', ...schema } }
      : mediaType
  }
  if (!isRecord(mediaType.encoding) || !/^multipart\//i.test(name)) {
    return mediaType
  }
  const form = withFiles(source as Record<string, unknown>, ctx)
  const out = form === undefined ? mediaType : (convertMediaType(form, ctx) as typeof mediaType)
  return { ...out, encoding: anyMediaType(out.encoding, ctx) }
}

// 3.0 ignores `style` and the others in `multipart` instead of `contentType`,
// so such a part takes any type. ogen cannot read `*/*`, so it is only written
// where needed.
const anyMediaType = map((part) =>
  isRecord(part) && ignoresMediaType(part) ? { ...part, contentType: '*/*' } : part,
)

const BINARY_MEDIA_TYPE =
  /^(?:(?:audio|font|image|video)\/|application\/(?:x-)?(?:g?zip|msword|octet-stream|pdf|tar|vnd\.(?:ms-|openxmlformats)))/i

// Not JSON Lines or a JSON text sequence, such as `application/x-ndjson`, whose
// text holds many JSON values.
const JSON_MEDIA_TYPE = /\bjson\b(?!-)/i

function isText(mediaType: string): boolean {
  return /^text\//i.test(mediaType) || JSON_MEDIA_TYPE.test(mediaType)
}

// 3.1 writes a file in a form as an empty schema whose `encoding` names a media
// type, as TypeSpec does. Code generators read a file only from a binary string.
// Returns the form with such strings, or nothing where it has no file. It holds
// what a `$ref` names, since another use of that schema can take any value.
function withFiles(form: Record<string, unknown>, ctx: Context): object | undefined {
  const target = follow(form.schema, ctx)
  if (!isRecord(target) || !isRecord(target.properties)) {
    return undefined
  }
  const properties = { ...target.properties }
  let hasFile = false
  for (const [name, part] of Object.entries(form.encoding as object)) {
    const property = Object.hasOwn(properties, name) ? properties[name] : undefined
    const isList = isRecord(property) && hasType(property.type, 'array')
    const item = isList ? property.items : property
    if (
      isRecord(part) &&
      typeof part.contentType === 'string' &&
      !JSON_MEDIA_TYPE.test(part.contentType) &&
      !ignoresMediaType(part) &&
      isRecord(item) &&
      hasOnly(item, (key) => key !== 'default' && isAnnotation(key))
    ) {
      const file = { ...item, type: 'string', format: 'binary' }
      properties[name] = isList ? { ...property, items: file } : file
      hasFile = true
    }
  }
  return hasFile ? { ...form, schema: { ...target, properties } } : undefined
}

// 3.1 ignores `contentType`, also its default, where `style`, `explode`, or
// `allowReserved` is set. A lone `style: "form"`, as Swashbuckle writes for each
// form field, is the default and says nothing.
function ignoresMediaType(encoding: Record<string, unknown>): boolean {
  return (
    (encoding.style !== undefined &&
      (encoding.style !== 'form' || encoding.contentType !== undefined)) ||
    encoding.explode !== undefined ||
    encoding.allowReserved !== undefined
  )
}

function convertRequestBody(value: unknown, ctx: Context): unknown {
  return convertObject(value, ctx, REQUEST_BODY_FIELDS)
}

function convertResponse(value: unknown, ctx: Context): unknown {
  return convertObject(value, ctx, RESPONSE_FIELDS)
}

// 3.0 requires `responses`.
function finishOperation(out: Record<string, unknown>): void {
  out.responses ??= { default: { description: '' } }
}

function convertOperation(value: unknown, ctx: Context): unknown {
  return convertObject(value, ctx, OPERATION_FIELDS, finishOperation)
}

// The target's fields fill in for those the referencing Path Item lacks.
function finishMergedPathItem(
  out: Record<string, unknown>,
  pathItem: Record<string, unknown>,
  ctx: Context,
): void {
  const target = inline(pathItem.$ref as string, ctx, convertPathItem)
  if (isRecord(target)) {
    for (const [key, item] of Object.entries(target)) {
      out[key] ??= item
    }
  }
}

function convertPathItem(value: unknown, ctx: Context): unknown {
  const ref = getRef(value)
  return ref !== undefined && isInlined(ref, ctx)
    ? convertObject(value, ctx, MERGED_PATH_ITEM_FIELDS, finishMergedPathItem)
    : convertObject(value, ctx, PATH_ITEM_FIELDS)
}

function schemeType(scheme: unknown, ctx: Context): unknown {
  const ref = getRef(scheme)
  const target = ref === undefined ? scheme : resolve(ref, ctx)
  return isRecord(target) ? target.type : undefined
}

// 3.0 has no mutual TLS, so security requirements lose the schemes that use
// it. A requirement that used only them becomes empty, which needs no
// security: 3.0 cannot ask for mutual TLS, and removing the requirement would
// reject the clients that met it, or make an operation fall back to the
// document's `security`. 3.0 also allows scopes only for OAuth2 and OpenID
// Connect.
function convertSecurity(value: unknown, ctx: Context): unknown {
  if (!Array.isArray(value)) {
    return clone(value)
  }
  const schemes = resolvePointer('#/components/securitySchemes', ctx)
  const typeOf = (name: string): unknown =>
    isRecord(schemes) && Object.hasOwn(schemes, name) ? schemeType(schemes[name], ctx) : undefined
  return value.map((requirement) => {
    if (!isRecord(requirement)) {
      return clone(requirement)
    }
    const kept = Object.keys(requirement)
      .filter((name) => requirement[name] !== undefined)
      .map((name) => [name, typeOf(name)] as const)
      .filter(([, type]) => type !== 'mutualTLS')
    return Object.fromEntries(
      kept.map(([name, type]) => [
        name,
        type === 'apiKey' || type === 'http' ? [] : clone(requirement[name]),
      ]),
    )
  })
}

function finishDocument(
  out: Record<string, unknown>,
  document: Record<string, unknown>,
  ctx: Context,
): void {
  out.openapi = '3.0.4'
  out.paths ??= {}
  // Documentation tools, such as Redoc, read webhooks from it in 3.0.
  if (document.webhooks !== undefined) {
    out['x-webhooks'] ??= convertWebhooks(document.webhooks, ctx)
  }
}

const convertWebhooks = map(convertPathItem)

function convertDocument(value: unknown, ctx: Context): unknown {
  return convertObject(value, ctx, DOCUMENT_FIELDS, finishDocument)
}

// The `$ref` of a converted schema, which 3.0 puts in an `allOf` beside siblings.
function aliasRef(schema: unknown): string | undefined {
  const [member] = isRecord(schema) && Array.isArray(schema.allOf) ? schema.allOf : [schema]
  return getRef(member)
}

// A chain of `$ref`s from `schema` that comes back to it.
function leadsBack(schema: Record<string, unknown>, ctx: Context): boolean {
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

function pointTo(pointer: string, key: string): string {
  return `${pointer}/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`
}

function idPointers(schemas: unknown, pointer: string): [id: unknown, pointer: string][] {
  return isRecord(schemas)
    ? Object.entries(schemas)
        .filter(([, schema]) => isRecord(schema) && typeof schema.$id === 'string')
        .map(([name, schema]) => [(schema as { $id: string }).$id, pointTo(pointer, name)])
    : []
}

// Stands for the `$id` of the target of a `$recursiveRef`.
const RECURSIVE = Symbol('$recursiveAnchor')

const DEFS_REF = /^#\/(?:\$defs|definitions)\//
const WHOLE_SCHEMA = /^#\/components\/schemas\/[^/]+$|\/schema$/

// `ref`, as `#/$defs/Pet`, from the root, by the first of `holders` that has it.
function inFirst(holders: [pointer: string, schema: unknown][], ref: string): string | undefined {
  const holder = holders.find(([, schema]) => find(schema, ref) !== undefined)
  return holder && `${holder[0]}${ref.slice(1)}`
}

// Writes each `$ref` to an `$id`, which 3.0 lacks, or into the `$defs` of an
// inner schema as a JSON Pointer from the root, in place. Returns whether any
// changed. TypeBox writes a recursive schema, also in an Elysia document, with a
// `$ref` to the `$id` of a schema around it or in the `$defs` around it.
function pointInnerRefs(
  node: Record<string, unknown>,
  pointer: string,
  outer: (id: unknown) => string | undefined,
  holders: [pointer: string, schema: unknown][],
  seen: Set<unknown>,
): boolean {
  seen.add(node)
  const inner = idPointers(node.$defs, `${pointer}/$defs`)
  if (typeof node.$id === 'string') {
    inner.push([node.$id, pointer])
  }
  // A schema that Zod or Pydantic wrote on its own, put into a document as it is,
  // means itself by `#`, not the document, and its own `$defs` by `#/$defs/…`, as
  // does any schema with an `$id`. FastAPI also puts one into a property.
  if (outer('#') === undefined ? WHOLE_SCHEMA.test(pointer) : typeof node.$id === 'string') {
    inner.push(['#', pointer])
  }
  // OpenAI writes a recursive filter with this and `$recursiveRef: "#"`.
  // Validators still follow these keywords of 2019-09.
  if (node.$recursiveAnchor === true && WHOLE_SCHEMA.test(pointer)) {
    inner.push([RECURSIVE, pointer])
  }
  let pointerOf = outer
  // Copying `outer` for each component would cost the square of their number.
  if (inner.length > 0) {
    const own = new Map(inner)
    pointerOf = (id) => own.get(id) ?? outer(id)
  }
  // Not an example outside every schema, which can hold one as a value.
  if ((node.$defs ?? node.definitions) && (pointer === '#' || pointerOf('#') !== undefined)) {
    // The outer ones come first, since a `$ref` counts from the root of its
    // schema, which one with an `$id` is.
    const own: (typeof holders)[number] = [pointer, node]
    holders = typeof node.$id === 'string' ? [own, ...holders] : [...holders, own]
  }
  const { $ref } = node
  const target =
    typeof $ref === 'string' && DEFS_REF.test($ref)
      ? inFirst(holders, $ref)
      : pointerOf(node.$recursiveRef === '#' ? RECURSIVE : $ref)
  if (target !== undefined) {
    node.$ref = target
    delete node.$recursiveRef
  }
  let changed = target !== undefined
  for (const key of Object.keys(node)) {
    const item = node[key]
    if ((isRecord(item) || Array.isArray(item)) && !seen.has(item)) {
      changed =
        pointInnerRefs(item as typeof node, pointTo(pointer, key), pointerOf, holders, seen) ||
        changed
    }
  }
  return changed
}

// The input, until `pointRefs` has looked at it.
let unpointed: unknown

// Thrown to convert this copy in place of the input.
class PointedCopy {
  constructor(readonly root: unknown) {}
}

function downgradeV30(root: unknown, convert: Convert): unknown {
  unpointed = root
  try {
    return convertRoot(root, convert)
  } catch (error) {
    if (error instanceof PointedCopy) {
      return convertRoot(error.root, convert)
    }
    throw error
  } finally {
    unpointed = undefined
  }
}

// Called at a `$ref` that is no JSON Pointer from the root, or a `$recursiveRef`.
// Few documents have one, so no walk looks for them before the conversion.
function pointRefs(): void {
  if (unpointed === undefined) {
    return
  }
  const root = clone(unpointed) as Record<string, unknown>
  unpointed = undefined
  const components = isRecord(root.components) ? root.components : {}
  const ids = new Map(idPointers(components.schemas, '#/components/schemas'))
  if (schemaRoot !== undefined) {
    ids.set('#', '#')
  }
  if (pointInnerRefs(root, '#', (id) => ids.get(id), [], new Set())) {
    throw new PointedCopy(root)
  }
}

function convertRoot(root: unknown, convert: Convert): unknown {
  try {
    for (let run = 1; ; run++) {
      const known = knownLoose.size
      metUnfinished.clear()
      strict.clear()
      const out = convertOnce(root, convert)
      if (knownLoose.size === known || !holdsKnownLoose(root)) {
        return out
      }
      // A chain of schemas that refer to each other both ways can take a run for
      // each, so after three every schema met unfinished counts as loose.
      if (run === 3) {
        metUnfinished.forEach(markLoose)
      }
    }
  } finally {
    // Cleared even when conversion throws, so nothing keeps the input alive.
    knownLoose.clear()
    metUnfinished.clear()
    strict.clear()
  }
}

// Whether a kept `oneOf` or `not` holds a schema that turned out to be loose.
function holdsKnownLoose(root: unknown): boolean {
  const ctx = createContext(root)
  for (const part of strict) {
    if (knownLoose.has(part)) {
      return true
    }
    if (typeof part === 'object' && part !== null) {
      const ref = getRef(part)
      if (ref !== undefined) {
        strict.add(resolvePointer(ref, ctx))
      }
      Object.values(part).forEach((item) => strict.add(item))
    }
  }
  return false
}

// Zod gives `z.literal(1)` and a numeric TypeScript enum the `type` `"number"`.
// OpenAPI Generator's C# client does not compile such an enum, and NSwag reads
// any number. Both read one of integers, if 32 bits hold them.
function isIntegerEnum(schema: Record<string, unknown>): boolean {
  return (
    schema.type === 'number' &&
    schema.format === undefined &&
    Array.isArray(schema.enum) &&
    schema.enum.every((value) => value === null || (value | 0) === value)
  )
}

// 3.0 requires a `default` to match the `type` beside it. ogen stops at any other,
// and OpenAPI Generator at some, such as the `"Files"` Elysia writes for an array
// of files.
function settle(schema: Record<string, unknown>): void {
  if (isIntegerEnum(schema)) {
    schema.type = 'integer'
  }
  if (
    schema.default !== undefined &&
    typeof schema.type === 'string' &&
    !isOfType(schema.default, schema.type) &&
    !(schema.default === null && schema.nullable === true)
  ) {
    delete schema.default
  }
}

// Puts a copy of `target` in place of the `allOf` that holds a `$ref` to it.
function copyTarget(schema: Record<string, unknown>, target: Record<string, unknown>): void {
  delete schema.allOf
  Object.assign(schema, { ...(clone(target) as object), ...schema })
  // The two may not fit together, as in one schema of the input.
  if (schema.readOnly === true) {
    delete schema.writeOnly
  }
  settle(schema)
}

// OpenAPI Generator reads a component that only adds to a `$ref` to a string,
// number, boolean or array, such as a described id of another id, as anything. So
// it becomes a copy of that. Beside a limit of its own, such as `Name.max(5)`, where
// Zod repeats all of `Name`, the Go, Rust and Java clients do not compile it. Two
// enums with the same values break the Go client.
function copyTargets(inputs: unknown, ctx: Context): void {
  const schemas = resolvePointer('#/components/schemas', ctx)
  const left = new Set<unknown>()
  for (const [name, schema] of isRecord(schemas) ? Object.entries(schemas) : []) {
    if (
      isRecord(schema) &&
      Array.isArray(schema.allOf) &&
      schema.allOf.length === 1 &&
      !branchTargets.has((inputs as Record<string, object>)[name]!)
    ) {
      left.add(schema)
    }
  }
  for (let target of left) {
    // Such a component may add to another one. The last of them comes first.
    const chain: Record<string, unknown>[] = []
    while (isRecord(target) && left.delete(target)) {
      chain.unshift(target)
      target = throughRef((target.allOf as unknown[])[0], ctx)
    }
    for (const schema of chain) {
      if (isRecord(target) && canCopy(schema, target)) {
        copyTarget(schema, target)
      }
      target = schema
    }
  }
}

function canCopy(schema: Record<string, unknown>, target: Record<string, unknown>): boolean {
  return (
    typeof target.type === 'string' &&
    target.type !== 'object' &&
    target.enum === undefined &&
    // Both must take null for the two together to do so.
    (schema.type === undefined || schema.nullable === target.nullable) &&
    hasOnly(
      schema,
      (key) =>
        isAnnotation(key) ||
        target[key] === undefined ||
        repeats(target, schema, key) ||
        narrows(schema, target, key),
    )
  )
}

// Whether a limit of `schema` rejects all that the same one of `target` rejects.
function narrows(
  schema: Record<string, unknown>,
  target: Record<string, unknown>,
  key: string,
): boolean {
  const exclusive = key === 'minimum' ? 'exclusiveMinimum' : 'exclusiveMaximum'
  return (
    Object.hasOwn(WIDEST, key) &&
    WIDEST[key]!(schema[key] as number, target[key] as number) === target[key] &&
    // Beside the limit of `schema`, that of `target` would exclude the wrong number.
    (target[exclusive] === undefined || schema[exclusive] === true)
  )
}

function isArraySchema(schema: unknown): boolean {
  return isRecord(schema) && schema.type === 'array'
}

// A named union whose branches share no value gives way to them as a branch of
// another union, as in `z.union([Value, Pet])`. OpenAPI Generator's C# client reads
// a `$ref` to it there as null or not at all, its TypeScript client does not compile
// one in a `oneOf`, and its Rust client writes an empty class for it. Returns the
// unions around them.
function joinNamed(named: Map<object, Record<string, unknown>>, ctx: Context): Set<unknown> {
  const unions = new Map<unknown, unknown[]>()
  for (const [input, schema] of named) {
    const key = schema.anyOf === undefined ? 'oneOf' : 'anyOf'
    const branches = schema[key]
    if (Array.isArray(branches) && isAnnotatedOnly(schema, key)) {
      const types = branches.filter((branch) => !isNullBranch(branch, schema))
      // A `oneOf` with null twice rejects null, which the joined branches would not.
      if (
        branches.length - types.length < 2 &&
        types.every((branch) => branchRejectsNull(branch, ctx)) &&
        areDisjoint(types, ctx)
      ) {
        unions.set(input, branches)
      }
    }
  }
  if (unions.size === 0) {
    return new Set()
  }
  const unionOf = (branch: unknown): unknown[] | undefined => {
    const ref = getRef(branch)
    return ref === undefined ? undefined : unions.get(resolvePointer(ref, ctx))
  }
  const join = (branches: unknown[]): unknown[] =>
    branches.flatMap((branch) => unionOf(branch) ?? [branch])
  // An `anyOf` that stays one gains little. Beside an array of the union, as in
  // `z.union([Value, z.array(Value)])`, or a date, the clients read more as it is.
  const canBeOneOf = (branches: unknown[], schema: Record<string, unknown>): boolean => {
    const types = branches.filter((branch) => !isNullBranch(branch, schema))
    return types.every((branch) => isSafeBranch(branch, ctx)) && areDisjoint(types, ctx)
  }
  const places = composed.filter(({ schema, input }) => {
    const branches = schema.anyOf ?? schema.oneOf
    return (
      Array.isArray(branches) &&
      !isNullBranch(branches[1], schema) &&
      !branchTargets.has(input) &&
      schema.discriminator === undefined &&
      branches.some(unionOf) &&
      (schema.oneOf !== undefined || canBeOneOf(join(branches), schema))
    )
  })
  // Not one that holds such a place itself, which could then grow without end.
  const schemas = new Set<unknown>(places.map(({ schema }) => schema))
  for (const [input, branches] of unions) {
    if (holds(branches, (part) => schemas.has(part))) {
      unions.delete(input)
    }
  }
  for (const { schema } of places) {
    const key = schema.anyOf === undefined ? 'oneOf' : 'anyOf'
    schema[key] = join(schema[key] as unknown[])
  }
  return schemas
}

// Whether a part of `value`, at any depth, passes `test`.
function holds(value: unknown, test: (part: unknown) => boolean): boolean {
  const parts = new Set([value])
  for (const part of parts) {
    if (test(part)) {
      return true
    }
    if (typeof part === 'object' && part !== null) {
      Object.values(part).forEach((item) => parts.add(item))
    }
  }
  return false
}

// Finishes the unions and `allOf`s once the whole input is converted, since only
// then is it known which of them a `$ref` points to, or into.
function finishUnions(ctx: Context): ReturnType<typeof namedOneOf> {
  // Unions that a `$ref` points to.
  const named = new Map<object, Record<string, unknown>>()
  // Each `allOf` that holds a union.
  const late = new Set<unknown>()
  // The branches of each union with a list, and what the list holds.
  const nearList = new Set<unknown>()
  for (const { schema, key } of composed) {
    const branches = (schema[key] as unknown[]).filter((branch) => !isNullBranch(branch, schema))
    if (branches.length > 1 && branches.some(isArraySchema)) {
      for (const branch of branches.filter(isRecord)) {
        nearList.add(branch).add(branch.items)
      }
    }
  }
  const finish = (schema: Record<string, unknown>, input: object, key: 'anyOf' | 'oneOf'): void => {
    const isSelf = (ref: string | undefined): boolean =>
      ref !== undefined &&
      resolvePointer(ref, ctx) === input &&
      hasOnly(
        input as Record<string, unknown>,
        (name) => name === key || IDENTIFIER_KEYWORDS.has(name) || isAnnotation(name),
      )
    if (!branchTargets.has(input) && dropBranches(schema, key, isSelf)) {
      const isTarget = refTargets.has(input)
      // Only two enums can merge, which most unions lack. Null alone is none.
      const enums = (schema[key] as unknown[]).filter(hasEnum)
      if (schema.enum === undefined && enums.length > 1 && !isNullBranch(enums[1], schema)) {
        mergeEnums(schema, key)
      }
      typeChecks(schema, key)
      const branches = schema[key]
      // Null comes last, so it is second in a pair. Effect writes it twice for a
      // nullish value, once for `undefined`, but a `oneOf` then rejects null.
      if (
        Array.isArray(branches) &&
        isNullBranch(branches[1], schema) &&
        (key === 'anyOf' || branches.length === 2)
      ) {
        mergeNullable(schema, ctx, key, isTarget)
      }
      if (isTarget) {
        named.set(input, schema)
      } else {
        scalarOneOf(schema, ctx, nearList.has(schema))
      }
    }
  }
  for (const { schema, input, key } of composed) {
    if (key === 'allOf') {
      // Inner schemas come first, so a union reads the branch this becomes. One
      // that holds a union waits for the `type` and the null of that.
      if (
        (schema.allOf as unknown[] | undefined)?.some(
          (member) => isUnion(member) || late.has(member),
        )
      ) {
        late.add(schema)
      } else if (!branchTargets.has(input)) {
        joinChecks(schema)
      }
      continue
    }
    finish(schema, input, key)
  }
  const joined = joinNamed(named, ctx)
  // Most documents have none.
  if (joined.size > 0) {
    for (const { schema, input } of composed) {
      const key = schema.anyOf === undefined ? 'oneOf' : 'anyOf'
      const branches = schema[key]
      // A pair with null can take the branches of a union in it only now.
      if (
        Array.isArray(branches) &&
        (joined.has(schema) || branches.some((branch) => joined.has(branch)))
      ) {
        finish(schema, input, key)
      }
    }
  }
  // Unions are done only here, after those around them took their branches.
  for (const { schema, input, key } of composed) {
    if (key !== 'allOf') {
      const isBranchTarget = branchTargets.has(input)
      const isTarget = refTargets.has(input)
      // Most unions are of `$ref`s or objects, and share no scalar type.
      const first = (schema[key] as unknown[] | undefined)?.[0]
      if (isRecord(first) && first.type !== undefined && first.type !== 'object') {
        typeUnion(schema, key, isBranchTarget)
      }
      const branches = schema.anyOf ?? schema.oneOf
      // Most unions have no null, which comes last.
      if (Array.isArray(branches) && isNullBranch(branches.at(-1), schema)) {
        const [inner] = branches
        // A cycle of objects, where the union holds itself, stays.
        if (!isBranchTarget && branches.length === 2 && isUnion(inner) && inner !== schema) {
          dropOuterNull(schema, ctx, isTarget)
          joinNullable(schema, ctx, isTarget)
        }
        nullableObjects(schema, ctx)
      }
      if (schema.properties !== undefined && !isBranchTarget) {
        moveRequired(schema)
      }
    } else if (late.has(schema) && !branchTargets.has(input)) {
      joinChecks(schema)
    }
  }
  return namedOneOf(named, ctx)
}

// Moves a union that only tells which `properties` are required together into
// an `allOf`. Beside them, OpenAPI Generator writes a Python or Kotlin class
// without the properties, and openapi-typescript the type `unknown`.
function moveRequired(schema: Record<string, unknown>): void {
  for (const key of ['anyOf', 'oneOf']) {
    const branches = schema[key]
    if (
      Array.isArray(branches) &&
      branches.every(
        (branch) =>
          isRecord(branch) &&
          hasOnly(branch, (name) => name === 'required' || name === 'not' || isAnnotation(name)),
      )
    ) {
      delete schema[key]
      addAllOf(schema, { [key]: branches })
    }
  }
}

function convertOnce(root: unknown, convert: Convert): unknown {
  hasOneWay = false
  try {
    const ctx = createContext(root)
    schemaRoot = convert === convertSchema ? root : undefined
    const out = convert(root, ctx)
    for (const [schema, pair] of nullPairs) {
      if (refTargets.has(schema)) {
        refTargets.add(pair)
      }
    }
    const copies = finishUnions(ctx)
    // OpenAPI Generator writes an enum of only null as code that does not compile
    // in Java, C#, and Rust, and its TypeScript client stops at one, so a property
    // or component that only null matches rules out both booleans instead. As
    // `not: { type: 'boolean' }`, Ajv would reject null when it coerces, as in Fastify.
    // Its `example` keeps mock servers and documentation from answering with one.
    for (const schema of maybeOnlyNull) {
      if (isOnlyNull(schema.enum) && schema.nullable === true && schema.not === undefined) {
        delete schema.enum
        schema.type = 'boolean'
        schema.not = { enum: [true, false] }
        schema.example ??= null
      }
    }
    for (const { schema } of composed) {
      // A `default` may have moved here from a branch, and a branch may be a copy.
      settle(schema)
      const members = schema.oneOf ?? schema.anyOf ?? schema.allOf
      if (Array.isArray(members)) {
        for (const member of members) {
          if (isRecord(member)) {
            settle(member)
          }
        }
      }
    }
    unsettled.forEach(settle)
    copyUnions(copies)
    // A loop of such `$ref`s, which in 3.1 admits only null, would match
    // nothing, so each keeps its pair.
    const outCtx = createContext(out)
    for (const [schema, anyOf] of collapsedPairs.filter(([item]) => leadsBack(item, outCtx))) {
      delete schema.$ref
      delete schema.allOf
      schema.anyOf = anyOf
    }
    // A lone schema has no components.
    if (schemaRoot === undefined) {
      copyTargets(resolvePointer('#/components/schemas', ctx), outCtx)
    }
    return out
  } finally {
    // Cleared even when conversion throws, so nothing keeps the input alive.
    composed.length = 0
    maybeOnlyNull.length = 0
    unsettled.length = 0
    branchTargets.clear()
    refTargets.clear()
    cutHolders.clear()
    collapsedPairs.length = 0
    LOOSE.clear()
    exclusiveUnions.clear()
    elementUnions.clear()
    nullPairs.clear()
    schemaRoot = undefined
  }
}

/** Downgrades an OpenAPI 3.1 document to 3.0, setting `openapi` to `3.0.4`. The input is never changed. */
export function downgradeSpecV31ToV30(spec: OpenAPIV3_1.OpenAPIObject): OpenAPIV3_0.OpenAPIObject {
  return downgradeV30(spec, convertDocument) as OpenAPIV3_0.OpenAPIObject
}

/** Downgrades a 3.1 Schema Object to 3.0. Local `$ref`s resolve against the schema itself. The input is never changed. */
export function downgradeSchemaV31ToV30<T = unknown>(
  schema: OpenAPIV3_1.SchemaObject<T>,
): OpenAPIV3_0.ReferenceObject | OpenAPIV3_0.SchemaObject<T> {
  return downgradeV30(schema, convertSchema) as
    | OpenAPIV3_0.ReferenceObject
    | OpenAPIV3_0.SchemaObject<T>
}
