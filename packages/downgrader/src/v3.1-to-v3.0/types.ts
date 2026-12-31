// Which `type` a schema keeps in 3.0. One that no value matches goes, since authors mean
// what stands beside it, and many tools stop at it.

import type { Context } from '../shared'
import { getRef, isRecord, resolvePointer } from '../shared'
import { isAnnotatedOnly } from './keywords'
import { isOtherType } from './references'

export function keptType(schema: Record<string, unknown>, ctx: Context): unknown {
  const { type } = schema
  return type === undefined || isIdleType(schema, ctx) ? undefined : type
}

// Whether a list of types only repeats those of the union beside it, as SmallRye
// writes a described nullable `$ref`, or a `type` is that of no branch, as many write
// `"object"` beside plain values. ogen cannot read either, and OpenAPI Generator's
// Python client cannot be imported with such a list.
function isIdleType(schema: Record<string, unknown>, ctx: Context): boolean {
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
