import { getRef, isRecord } from '../shared'

// Keywords 3.0 lacks that restrict values, so removing one loosens a schema.
export const RESTRICTING_KEYWORDS = new Set([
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
export const IDENTIFIER_KEYWORDS = new Set([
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

export const REMOVED_KEYWORDS = [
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
export const V30_SCHEMA_KEYWORDS = new Set([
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

// The 3.0 keywords that apply only to one type, which `convertType` moves into
// its branch of a `type` list. `format` stays, as Kiota reads .NET's numbers by
// it, but its number branch gets one of these too: clients in Java, Go, and C#
// read an integer without one as 32-bit.
export const NUMBER_FORMATS = new Set<unknown>([
  'double',
  'float',
  'int32',
  'int64',
  'uint32',
  'uint64',
])
const NUMBER_KEYWORDS = ['exclusiveMaximum', 'exclusiveMinimum', 'maximum', 'minimum', 'multipleOf']
export const TYPE_KEYWORDS = new Map<unknown, string[]>([
  ['array', ['items', 'maxItems', 'minItems', 'uniqueItems']],
  ['boolean', []],
  ['integer', NUMBER_KEYWORDS],
  ['number', NUMBER_KEYWORDS],
  ['object', ['additionalProperties', 'maxProperties', 'minProperties', 'properties', 'required']],
  ['string', ['maxLength', 'minLength', 'pattern']],
])
// What `convertType` moves into the branches of a `type` list.
export const MOVED_KEYWORDS = new Set(['enum', ...TYPE_KEYWORDS.values()].flat())

// What a member of an `allOf` can hold for `joinChecks`, besides annotations, and
// a union of one can have beside it for `unwrap`. Null passes each.
export const CHECKS = new Set([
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

export const EVERY_TYPE = ['array', 'boolean', 'null', 'number', 'object', 'string']

// A branch with these stays, since null can still fail them beside `nullable: true`.
export const NOT_NULLABLE_KEYWORDS = ['$ref', 'allOf', 'anyOf', 'enum', 'not', 'oneOf']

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

// Keywords that need no finishing beside a single `type`.
export const PLAIN_KEYWORDS = new Set([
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
export const COMMON_KEYWORDS = new Set([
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

/** Whether the first key of `path`, which starts with `/`, is one no keyword names, so a schema renames it to an extension. */
export function becomesExtension(path: string): boolean {
  const next = path.indexOf('/', 1)
  const key = next === -1 ? path.slice(1) : path.slice(1, next)
  return !V30_SCHEMA_KEYWORDS.has(key) && !REMOVED_KEYWORDS.includes(key)
}

// A key holding `undefined` counts as missing, so it must not replace another
// schema's when the two are merged.
export function withoutUndefined(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined))
}

// Whether each key of `value` that holds a value passes `test`, since a key
// holding `undefined` counts as missing.
export function hasOnly(value: Record<string, unknown>, test: (key: string) => boolean): boolean {
  return Object.keys(value).every((key) => value[key] === undefined || test(key))
}

// Whether `value` holds nothing but `names` and annotations.
export function isAnnotatedOnly(value: Record<string, unknown>, ...names: string[]): boolean {
  return hasOnly(value, (key) => names.includes(key) || isAnnotation(key))
}

export function isEmptyList(value: unknown): boolean {
  return Array.isArray(value) && value.length === 0
}

export function omitKeys(
  schema: Record<string, unknown>,
  omits: (key: string) => boolean,
): Record<string, unknown>
export function omitKeys(schema: unknown, omits: (key: string) => boolean): unknown
export function omitKeys(schema: unknown, omits: (key: string) => boolean): unknown {
  return isRecord(schema)
    ? Object.fromEntries(Object.entries(schema).filter(([key]) => !omits(key)))
    : schema
}

export function acceptsAll(schema: unknown): boolean {
  return (
    schema === undefined ||
    schema === true ||
    (isRecord(schema) && Object.values(schema).every((value) => value === undefined))
  )
}

// Equal JSON values get the same key when their keys come in the same order,
// which equal objects need not do. A cyclic value is only equal to itself.
export function jsonKey(value: unknown): unknown {
  try {
    return JSON.stringify(value)
  } catch {
    return value
  }
}

// Serializes `value` once, not once per item, so a large `value` beside many
// items costs their sizes added, not multiplied.
export function includesJson(items: unknown[], value: unknown): boolean {
  const key = jsonKey(value)
  return items.some((item) => jsonKey(item) === key)
}

export function isEmptyRecord(value: unknown): boolean {
  return isRecord(value) && hasOnly(value, () => false)
}

// With no in-place applicator beside it, it means exactly `additionalProperties`.
export function isUnevaluatedAdditional(schema: Record<string, unknown>): boolean {
  return (
    schema.unevaluatedProperties !== undefined &&
    IN_PLACE_APPLICATORS.every((key) => schema[key] === undefined)
  )
}

// The one type besides `null` that `type` names, which 3.0 keeps as it is.
export function singleType(type: unknown): string | undefined {
  if (!Array.isArray(type)) {
    return typeof type === 'string' && type !== 'null' ? type : undefined
  }
  const rest = type.filter((item) => typeof item === 'string' && item !== 'null')
  return rest.length === 1 ? rest[0] : undefined
}

export function isOnlyNull(values: unknown): boolean {
  return Array.isArray(values) && values.length === 1 && values[0] === null
}

export function isAnnotation(name: string): boolean {
  return ANNOTATION_KEYWORDS.has(name) || name.startsWith('x-')
}

// The schema around a branch holds `name` with the same value, as ArkType
// writes the description of a described union into every branch too.
// `additionalProperties` reads the `properties` beside it, so it repeats only
// beside the same ones.
export function repeats(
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

// A value read before `isRecord`, whose check costs more.
export type Unchecked = Record<string, unknown> | null | undefined

export function takesWholeType(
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

export function isPlain(branch: unknown, type: string, other?: string): boolean {
  return (
    (branch as Unchecked)?.type === type &&
    isRecord(branch) &&
    hasOnly(branch, (key) => key === 'type' || key === other)
  )
}

// The types of the strings and numbers that stand alone in a branch, or only with
// `other`.
export function plainTypes(branches: unknown[], other?: string): Set<unknown> {
  const types = new Set<unknown>()
  for (const branch of branches) {
    const type = (branch as Unchecked)?.type
    if (isCheckedType(type) && isPlain(branch, type as string, other)) {
      types.add(type)
    }
  }
  return types
}

// Whether one of the `plain` types beside a branch takes all its values, since it
// is that type with only the given keywords. A file does not count, since clients
// read one only from its `format`.
export function isCovered(
  branch: unknown,
  plain: Set<unknown>,
  test: (name: string) => boolean,
  other?: string,
): boolean {
  if (plain.size === 0 || !isRecord(branch) || branch.format === 'binary') {
    return false
  }
  const { type } = branch
  return (
    ((type === 'integer' && plain.has('number')) ||
      (plain.has(type) && !isPlain(branch, type as string, other))) &&
    hasOnly(branch, (name) => name === 'type' || name === other || test(name))
  )
}

export function matchesNothing(branch: unknown): boolean {
  return isEmptyRecord((branch as Unchecked)?.not)
}

export function isCheckedType(type: unknown): boolean {
  return type === 'string' || type === 'integer' || type === 'number'
}

// Whether a member of an `allOf` holds only checks and annotations, and maybe
// the given `type`, with its `enum` and `nullable`.
export function isCheck(member: unknown, type?: unknown): member is Record<string, unknown> {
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

export function hasTypeOf(member: unknown, schema: Record<string, unknown>): boolean {
  return isRecord(member) && member.type === schema.type && member.nullable === schema.nullable
}

export function isUnion(schema: unknown): boolean {
  return isRecord(schema) && (schema.anyOf !== undefined || schema.oneOf !== undefined)
}

export function valueType(value: unknown): string {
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

export function hasObjectType(schema: unknown): boolean {
  return isRecord(schema) && schema.type === 'object'
}

export function hasEnum(schema: unknown): boolean {
  return isRecord(schema) && Array.isArray(schema.enum)
}

export const ONE_OF_TYPES = new Set(['array', 'boolean', 'integer', 'number', 'string'])

export function isOfType(value: unknown, type: string): boolean {
  const own = valueType(value)
  return own === type || (own === 'integer' && type === 'number')
}

// Whether a converted schema takes `value` as its `default`, by its `type` and `enum`.
export function takesDefault(schema: unknown, value: unknown): boolean {
  if (!isRecord(schema) || typeof schema.type !== 'string') {
    return true
  }
  return value === null
    ? schema.nullable === true
    : isOfType(value, schema.type) &&
        (!Array.isArray(schema.enum) || includesJson(schema.enum, value))
}

// Zod gives `z.literal(1)` and a numeric TypeScript enum the `type` `"number"`.
// OpenAPI Generator's C# client does not compile such an enum, and NSwag reads
// any number. Both read one of integers, if 32 bits hold them.
export function isIntegerEnum(schema: Record<string, unknown>): boolean {
  return (
    schema.type === 'number' &&
    schema.format === undefined &&
    Array.isArray(schema.enum) &&
    schema.enum.every((value) => value === null || (value | 0) === value)
  )
}

export function isArraySchema(schema: unknown): boolean {
  return isRecord(schema) && schema.type === 'array'
}

// Whether a part of `value`, at any depth, passes `test`.
export function holds(value: unknown, test: (part: unknown) => boolean): boolean {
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
