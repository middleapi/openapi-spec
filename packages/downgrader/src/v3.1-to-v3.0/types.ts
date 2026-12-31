// Which `type` a schema keeps in 3.0. One that no value matches goes, since authors mean
// what stands beside it, and many tools stop at it.

import type { Context } from '../shared'
import { getRef, isRecord, resolvePointer } from '../shared'
import { isAnnotatedOnly, isOfType, isOnlyNull, singleType, TYPE_KEYWORDS } from './keywords'
import { isOtherType } from './references'

// What some documents name as in a programming language.
const OTHER_NAMES = new Map<unknown, string>([
  ['bool', 'boolean'],
  ['float', 'number'],
  ['int', 'integer'],
])

export function keptType(schema: Record<string, unknown>, ctx: Context): unknown {
  const { type } = schema
  if (type === undefined || isIdleType(schema, ctx) || isValue(schema)) {
    return undefined
  }
  if (Array.isArray(type) ? type.every(isKnown) : isKnown(type)) {
    return type
  }
  const types: unknown[] = [type].flat()
  const names = new Set(types.map((item) => (isKnown(item) ? item : OTHER_NAMES.get(item))))
  names.delete(undefined)
  return names.size > 1 ? [...names] : [...names][0]
}

function isKnown(type: unknown): boolean {
  return typeof type !== 'string' || type === 'null' || TYPE_KEYWORDS.has(type)
}

// Whether `type: "object"` stands beside plain values, as some write it.
function isValue(schema: Record<string, unknown>): boolean {
  return (
    singleType(schema.type) === 'object' &&
    holdsNone(schema.const === undefined ? schema.enum : [schema.const], 'object') &&
    isAnnotatedOnly(schema, 'type', 'enum', 'const')
  )
}

// Whether a list of types only repeats those of the union beside it, as SmallRye
// writes a described nullable `$ref`, or a `type` is that of no branch, as many write
// `"object"` beside plain values. ogen cannot read either, and OpenAPI Generator's
// Python client cannot be imported with such a list.
export function isIdleType(schema: Record<string, unknown>, ctx: Context): boolean {
  const { type } = schema
  const branches = schema.anyOf ?? schema.oneOf
  return (
    Array.isArray(branches) &&
    branches.length > 0 &&
    isAnnotatedOnly(schema, 'type', 'anyOf', 'oneOf') &&
    branches.every((branch) => {
      const target = withoutRefs(branch, ctx)
      if (!isRecord(target)) {
        return false
      }
      return Array.isArray(type)
        ? type.length > 1 && [target.type].flat().every((item) => type.includes(item))
        : isOtherType(type, target) || target.type === 'null'
    })
  )
}

// What a chain of `$ref`s ends at, unless a `type` stands beside one or it never ends.
function withoutRefs(branch: unknown, ctx: Context): unknown {
  const visited = new Set<string>()
  let target = branch
  for (let ref = getRef(target); ref !== undefined; ref = getRef(target)) {
    if (visited.has(ref) || (target as Record<string, unknown>).type !== undefined) {
      return undefined
    }
    visited.add(ref)
    target = resolvePointer(ref, ctx)
  }
  return target
}

// Whether no value of an `enum` is of the one `type` beside it.
export function holdsNone(values: unknown, types: unknown): boolean {
  const type = singleType(types)
  return (
    Array.isArray(values) &&
    type !== undefined &&
    !isOnlyNull(values) &&
    !values.some((value) => value !== null && isOfType(value, type))
  )
}
