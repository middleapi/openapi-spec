// Whether two schemas can never accept the same value, as the branches of a `oneOf` need.

import type { Context } from '../shared'
import { getRef, hasType, isRecord, resolvePointer } from '../shared'
import { follow } from './nulls'
import { getAnnotatedRef } from './references'
import { holdsNone, keptType } from './types'

// What 3.0 keeps of a schema however loose the rest of it becomes: its type,
// the properties that an object requires, in both directions or in one only,
// all that a closed one allows, and the values, each a string, number, boolean
// or null, of a `const` or an `enum` that it holds a property to, also through
// a `$ref` beside only annotations, as Zod writes a literal with its own id.
// Null matches a `nullable` schema, even with an `enum`, as some read it, so
// such a schema or property keeps nothing, nor does a property whose `type`
// names null, which becomes `nullable`.
interface Tags {
  readonly type: unknown
  readonly values: Map<string, unknown[]>
  readonly required: string[]
  readonly oneWay: string[]
  readonly closedTo?: string[] | undefined
}

function tagsOf(schema: Record<string, unknown>, ctx: Context): Tags {
  const values: Tags['values'] = new Map()
  if (schema.nullable === true) {
    return { type: undefined, values, required: [], oneWay: [] }
  }
  const properties = isRecord(schema.properties) ? schema.properties : {}
  const required: string[] = []
  const oneWay: string[] = []
  if (schema.type === 'object' && Array.isArray(schema.required)) {
    for (const name of schema.required as string[]) {
      ;(isOneWay(properties[name], ctx) ? oneWay : required).push(name)
    }
  }
  for (const name of Object.keys(properties)) {
    const value = properties[name]
    const property = getAnnotatedRef(value, ctx) === undefined ? value : follow(value, ctx)
    const held =
      isRecord(property) && property.nullable !== true && !hasType(property.type, 'null')
        ? property.const === undefined
          ? property.enum
          : [property.const]
        : undefined
    if (
      Array.isArray(held) &&
      held.every((item) => typeof item !== 'object' || item === null) &&
      !holdsNone(held, keptType(property as Record<string, unknown>, ctx))
    ) {
      values.set(name, held)
    }
  }
  // It takes in the properties that a union or `allOf` in it names.
  const isClosed =
    schema.additionalProperties === false &&
    schema.patternProperties === undefined &&
    isAlone(schema)
  return {
    type: keptType(schema, ctx),
    values,
    required,
    oneWay,
    closedTo: isClosed ? Object.keys(properties) : undefined,
  }
}

export function isAlone(schema: Record<string, unknown>): boolean {
  return (schema.$ref ?? schema.allOf ?? schema.anyOf ?? schema.oneOf) === undefined
}

// The schema with all that apply in place: its `$ref`, `allOf` and unions.
export function partsOf(schema: unknown, ctx: Context): Record<string, unknown>[] {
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
export function isOneWay(value: unknown, ctx: Context): boolean {
  return partsOf(value, ctx).some((part) => part.readOnly === true || part.writeOnly === true)
}

// Whether no value that 3.1 accepts matches both: they have different types,
// other than an integer and a number, or one requires a property that the other
// holds to other values, as OpenAI, Zod and oRPC write a tagged union, or does
// not allow, as schemars writes an enum of Rust. Where both require such a tag
// in one direction only, a value without it matches both in 3.0, but it matched
// neither in 3.1.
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
      (a.required.includes(name) ||
        b.required.includes(name) ||
        (a.oneWay.includes(name) && b.oneWay.includes(name))) &&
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
export function mapTags(out: Record<string, unknown>, branches: unknown, ctx: Context): void {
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

// Whether no value that one of the branches accepts in 3.1 matches another,
// however loose they become.
export function isDisjoint(branches: unknown[], ctx: Context): boolean {
  const tags = branches.map((branch) => partTags(branch, ctx))
  return tags.every((parts, index) =>
    tags
      .slice(index + 1)
      .every((others) => parts.some((part) => others.some((other) => isApart(part, other)))),
  )
}
