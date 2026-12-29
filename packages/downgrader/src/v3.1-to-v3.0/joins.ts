// Joins an object with a union of objects.

import type { Context } from '../shared'
import { clone, getRef, isRecord } from '../shared'
import { unwrapAllOf } from './all-of'
import { isDisjoint } from './disjoint'
import {
  hasOnly,
  holds,
  isAnnotatedOnly,
  isAnnotation,
  isUnion,
  jsonKey,
  omitKeys,
  repeats,
} from './keywords'
import { branchRejectsNull, isObject, throughRef } from './nulls'
import { objectUnions, partTargets, refTargets } from './state'

const UNION_KEYWORDS = new Set(['allOf', 'anyOf', 'oneOf', 'discriminator'])

// Notes a schema of several parts, one of which may be a union.
export function noteObjectUnion(schema: Record<string, unknown>, input: object): void {
  const { allOf, properties } = schema
  const least = properties === undefined && !isUnion(schema) ? 2 : 1
  const hasParts = Array.isArray(allOf)
    ? allOf.length >= least
    : properties !== undefined && isUnion(schema)
  if (hasParts && !partTargets.has(input)) {
    objectUnions.set(schema, refTargets.has(input))
  }
}

// Makes an object joined with a union of objects, as in `Base.and(z.union([A, B]))`,
// a union of joined objects, which means the same. Most OpenAPI Generator clients
// read no value of the former. A branch that says all of the object stays as it
// is, so that clients keep its name.
export function joinObjects(
  schema: Record<string, unknown>,
  isTarget: boolean,
  isHeld: (schema: unknown) => boolean,
  ctx: Context,
): void {
  // Those left at the end hold copies.
  objectUnions.delete(schema)
  const members = Array.isArray(schema.allOf) ? (schema.allOf as unknown[]) : []
  const inline = [schema, ...members].filter(isUnion)
  // A union that a `$ref` names stays there, and its branches are copied.
  const isNamed = inline.length === 0
  const places = isNamed
    ? members.filter((member) => getRef(member) !== undefined && isUnion(throughRef(member, ctx)))
    : inline
  const [place] = places
  if (place === undefined || places.length > 1) {
    return
  }
  const union = (isNamed ? throughRef(place, ctx) : place) as Record<string, unknown>
  const { oneOf, anyOf, discriminator } = union
  const branches = oneOf ?? anyOf
  const own = omitKeys(schema, (name) => UNION_KEYWORDS.has(name) || isAnnotation(name))
  const objects = [
    ...(own.properties === undefined ? [] : [own]),
    ...members.filter((member) => member !== place),
  ]
  if (
    !Array.isArray(branches) ||
    branches.length < 2 ||
    (oneOf !== undefined && anyOf !== undefined) ||
    (union !== schema &&
      (schema.discriminator !== undefined ||
        !isAnnotatedOnly(union, 'anyOf', 'oneOf', 'discriminator'))) ||
    own.nullable === true ||
    (own.properties === undefined &&
      !hasOnly(own, (name) => name === 'type' && own.type === 'object')) ||
    !areJoinable(schema, objects, branches, ctx) ||
    // Copies of copies would grow with each level.
    holds([objects, isNamed && branches], (part) => objectUnions.has(part))
  ) {
    return
  }
  // NSwag does not compile a `$ref` to a `oneOf` of objects.
  const isLoosened = union !== schema && isTarget && oneOf !== undefined
  if (
    isLoosened &&
    !isDisjoint(branches, ctx) &&
    (!objects.some((object) => branchRejectsNull(object, ctx)) || isHeld(schema))
  ) {
    return
  }
  const notes = {
    ...(isNamed ? {} : omitKeys(union, (name) => !isAnnotation(name))),
    ...omitKeys(schema, (name) => !isAnnotation(name)),
  }
  let isTagged = discriminator !== undefined
  const joined = ((isNamed ? clone(branches) : branches) as unknown[]).map((branch) => {
    const added = objects.filter((object) => !isRepeated(object, branch, ctx))
    if (added.length === 0) {
      return branch
    }
    // A `discriminator` tells apart only `$ref`s.
    isTagged &&= getRef(branch) === undefined
    return { allOf: [...(clone(added) as unknown[]), branch] }
  })
  Object.keys(schema).forEach((name) => delete schema[name])
  Object.assign(
    schema,
    notes,
    { [oneOf === undefined || isLoosened ? 'anyOf' : 'oneOf']: joined },
    isTagged && { discriminator: clone(discriminator) },
  )
  objectUnions.set(schema, isTarget)
}

// Whether clients read more from each branch joined with the objects.
function areJoinable(
  schema: Record<string, unknown>,
  objects: unknown[],
  branches: unknown[],
  ctx: Context,
): boolean {
  return (
    objects.length > 0 &&
    [...objects, ...branches].every((part) => isObject(part, ctx)) &&
    objects.every(
      (part) => (throughRef(part, ctx) as Record<string, unknown>).discriminator === undefined,
    ) &&
    // Branches that only narrow the object's own properties tell clients little.
    (branches.every((branch) => objects.every((object) => isRepeated(object, branch, ctx))) ||
      addsProperty(branches, objects, ctx)) &&
    // A branch that extends the schema itself, as in inheritance.
    !branches.some((branch) => membersOf(branch, ctx).includes(schema))
  )
}

// Whether the branch, or a member of its `allOf`, says all that the object says.
function isRepeated(object: unknown, branch: unknown, ctx: Context): boolean {
  const part = throughRef(object, ctx) as Record<string, unknown>
  return membersOf(branch, ctx).some(
    (other) =>
      other === part ||
      ((other.nullable !== true || part.nullable === true) &&
        hasOnly(
          part,
          (name) =>
            isAnnotation(name) ||
            repeats(other, part, name) ||
            (name === 'properties' && repeatsProperties(other.properties, part.properties)) ||
            (name === 'required' &&
              namesOf(part).every((required) => namesOf(other).includes(required))),
        )),
  )
}

function addsProperty(branches: unknown[], objects: unknown[], ctx: Context): boolean {
  const known = new Set(propertyNames(objects, ctx))
  return propertyNames(branches, ctx).some((name) => !known.has(name))
}

function propertyNames(objects: unknown[], ctx: Context): string[] {
  return objects.flatMap((object) =>
    membersOf(object, ctx).flatMap(({ properties }) => Object.keys({ ...(properties as object) })),
  )
}

// The object and the members of its `allOf`, and of theirs, read through their
// `$ref`s, but for those into another file.
function membersOf(
  object: unknown,
  ctx: Context,
  members: Record<string, unknown>[] = [],
): Record<string, unknown>[] {
  const target = throughRef(object, ctx)
  if (isRecord(target) && !members.includes(target)) {
    members.push(target)
    if (Array.isArray(target.allOf)) {
      target.allOf.forEach((member) => membersOf(member, ctx, members))
    }
  }
  return members
}

export function namesOf({ required }: Record<string, unknown>): unknown[] {
  return Array.isArray(required) ? required : []
}

// Whether each of the `copies` says nothing that the property itself does not.
export function repeatsProperties(properties: unknown, copies: unknown): boolean {
  return (
    isRecord(properties) &&
    isRecord(copies) &&
    hasOnly(copies, (name) => {
      const copy = copies[name]
      const property = properties[name]
      return (
        jsonKey(unwrapAllOf(property, {})) === jsonKey(copy) ||
        (isRecord(property) &&
          isRecord(copy) &&
          copy.nullable === property.nullable &&
          hasOnly(copy, (keyword) => repeats(property, copy, keyword)))
      )
    })
  )
}
