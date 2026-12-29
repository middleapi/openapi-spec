// The steps of `convertOnce` that wait until the whole input is converted.

import type { Context } from '../shared'
import { clone, createContext, getRef, isRecord, resolve, resolvePointer } from '../shared'
import { addAllOf, joinChecks, typeChecks, unwrapAllOf, WIDEST } from './all-of'
import { isDisjoint } from './disjoint'
import { mergeEnums } from './enums'
import {
  hasEnum,
  hasOnly,
  holds,
  IDENTIFIER_KEYWORDS,
  isAnnotatedOnly,
  isAnnotation,
  isArraySchema,
  isIntegerEnum,
  takesDefault,
  isUnion,
  jsonKey,
  omitKeys,
  repeats,
} from './keywords'
import { branchRejectsNull, isNullBranch, isObject, throughRef } from './nulls'
import {
  branchTargets,
  composed,
  knownLoose,
  objectUnions,
  partTargets,
  refTargets,
  strict,
} from './state'
import {
  areDisjoint,
  dropBranches,
  dropOuterNull,
  isSafeBranch,
  joinNullable,
  mergeNullable,
  namedOneOf,
  nullableObjects,
  scalarOneOf,
  typeUnion,
} from './unions'

// Puts a copy of each union in its places, once all that it holds is settled.
export function copyUnions(
  copies: Map<Record<string, unknown>, Record<string, unknown>>,
  ctx: Context,
): void {
  for (const [schema, union] of copies) {
    // Without its `default`, one may be just the `$ref`.
    if (Array.isArray(union.oneOf) && schema.$ref === undefined) {
      const pair = schema.oneOf ?? schema.anyOf
      delete schema.oneOf
      delete schema.anyOf
      copyTarget(schema, union, ctx)
      if (Array.isArray(pair)) {
        ;(schema.oneOf as unknown[]).push(pair[1])
      }
    }
  }
}

const UNION_KEYWORDS = new Set(['allOf', 'anyOf', 'oneOf', 'discriminator'])

// Notes a schema of several parts, one of which may be a union.
function noteObjectUnion(schema: Record<string, unknown>, input: object): void {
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
  const { discriminator } = union
  const branches = union.oneOf ?? union.anyOf
  const base = omitKeys(schema, (name) => UNION_KEYWORDS.has(name) || isAnnotation(name))
  const objects = [
    ...(base.properties === undefined ? [] : [base]),
    ...members.filter((member) => member !== place),
  ]
  // NSwag does not compile a `$ref` to a `oneOf` of objects.
  const isLoosened = union !== schema && isTarget && union.oneOf !== undefined
  const key = union.oneOf === undefined || isLoosened ? 'anyOf' : 'oneOf'
  if (
    objects.length > 0 &&
    Array.isArray(branches) &&
    branches.length > 1 &&
    (union.anyOf === undefined || union.oneOf === undefined) &&
    base.nullable !== true &&
    (base.properties !== undefined ||
      hasOnly(base, (name) => name === 'type' && base.type === 'object')) &&
    (union === schema ||
      (schema.discriminator === undefined &&
        isAnnotatedOnly(union, 'anyOf', 'oneOf', 'discriminator'))) &&
    [...objects, ...branches].every((part) => isObject(part, ctx)) &&
    objects.every((part) => (throughRef(part, ctx) as typeof base).discriminator === undefined) &&
    // Branches that only narrow the object's own properties tell clients little.
    (branches.every((branch) => objects.every((object) => isRepeated(object, branch, ctx))) ||
      addsProperty(branches, objects, ctx)) &&
    // A branch that extends the schema itself, as in inheritance.
    !branches.some((branch) => membersOf(branch, ctx).includes(schema)) &&
    // Copies of copies would grow with each level.
    !holds([objects, isNamed && branches], (part) => objectUnions.has(part)) &&
    (!isLoosened ||
      isDisjoint(branches, ctx) ||
      (objects.some((object) => branchRejectsNull(object, ctx)) && !isHeld(schema)))
  ) {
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
      { [key]: joined },
      isTagged && { discriminator: clone(discriminator) },
    )
    objectUnions.set(schema, isTarget)
  }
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

// All that a `not`, or a `oneOf` whose branches can overlap, holds, and that then
// cannot accept more.
export function heldStrictly(ctx: Context): Set<unknown> {
  const held = new Set<unknown>()
  someHeld(new Set([ctx.root]), ctx, (part) => {
    const schema = (part ?? {}) as Record<string, unknown>
    const { not, oneOf } = schema
    if (not !== undefined) {
      held.add(not)
    }
    if (
      Array.isArray(oneOf) &&
      // No object that `joinObjects` loosens takes null.
      !isDisjoint(
        oneOf.filter((branch) => !isNullBranch(branch, schema)),
        ctx,
      )
    ) {
      held.add(oneOf)
    }
    return false
  })
  someHeld(held, ctx, () => false)
  return held
}

// Whether a kept `oneOf` or `not` holds a schema that turned out to be loose.
export function holdsKnownLoose(root: unknown): boolean {
  return someHeld(strict, createContext(root), (part) => knownLoose.has(part))
}

// Whether one of `parts`, or of all that they hold, also through a `$ref`, passes
// `test`. Adds those to `parts`.
function someHeld(parts: Set<unknown>, ctx: Context, test: (part: unknown) => boolean): boolean {
  for (const part of parts) {
    if (test(part)) {
      return true
    }
    if (typeof part === 'object' && part !== null) {
      const ref = getRef(part)
      if (ref !== undefined) {
        parts.add(resolvePointer(ref, ctx))
      }
      for (const item of Object.values(part)) {
        if (typeof item === 'object') {
          parts.add(item)
        }
      }
    }
  }
  return false
}

// 3.0 requires a `default` to match the `type` beside it, or that of a `$ref`, as
// Pydantic writes `pet: Pet = None`. ogen stops at any other, and OpenAPI Generator at
// some, such as the `"Files"` Elysia writes for an array of files. NSwag and OpenAPI
// Generator's Java client do not compile one that is not in the `enum`.
export function settle(schema: Record<string, unknown>, ctx: Context): void {
  if (isIntegerEnum(schema)) {
    schema.type = 'integer'
  }
  if (schema.default === undefined) {
    return
  }
  const { type, allOf } = schema
  const ref =
    type === undefined && Array.isArray(allOf) && allOf.length === 1 ? getRef(allOf[0]) : undefined
  if (!takesDefault(ref === undefined ? schema : resolve(ref, ctx), schema.default)) {
    delete schema.default
    if (ref !== undefined && hasOnly(schema, (key) => key === 'allOf')) {
      delete schema.allOf
      schema.$ref = ref
    }
  }
}

// Puts a copy of `target` in place of the `allOf` that holds a `$ref` to it.
function copyTarget(
  schema: Record<string, unknown>,
  target: Record<string, unknown>,
  ctx: Context,
): void {
  delete schema.allOf
  Object.assign(schema, { ...(clone(target) as object), ...schema })
  // The two may not fit together, as in one schema of the input.
  if (schema.readOnly === true) {
    delete schema.writeOnly
  }
  settle(schema, ctx)
}

// OpenAPI Generator reads a component that only adds to a `$ref` to a string,
// number, boolean or array, such as a described id of another id, as anything. So
// it becomes a copy of that. Beside a limit of its own, such as `Name.max(5)`, where
// Zod repeats all of `Name`, the Go, Rust and Java clients do not compile it. Two
// enums with the same values break the Go client.
export function copyTargets(inputs: unknown, ctx: Context): void {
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
        copyTarget(schema, target, ctx)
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

// The branches of a union with nothing but annotations beside it, if no value
// matches two of them.
function exclusiveBranches(schema: Record<string, unknown>, ctx: Context): unknown[] | undefined {
  const key = schema.anyOf === undefined ? 'oneOf' : 'anyOf'
  const branches = schema[key]
  if (!Array.isArray(branches) || !isAnnotatedOnly(schema, key)) {
    return undefined
  }
  const types = branches.filter((branch) => !isNullBranch(branch, schema))
  // A `oneOf` with null twice rejects null, which the joined branches would not.
  return branches.length - types.length < 2 &&
    types.every((branch) => branchRejectsNull(branch, ctx)) &&
    isDisjoint(types, ctx)
    ? branches
    : undefined
}

// A named union whose branches share no value gives way to them as a branch of
// another union, as in `z.union([Value, Pet])`. OpenAPI Generator's C# client reads
// a `$ref` to it there as null or not at all, its TypeScript client does not compile
// one in a `oneOf`, and its Rust client writes an empty class for it. Returns the
// unions around them.
function joinNamed(named: Map<object, Record<string, unknown>>, ctx: Context): Set<unknown> {
  // The branches of each named union that is in another, if it can give way.
  const unions = new Map<unknown, unknown[] | undefined>()
  const unionOf = (branch: unknown): unknown[] | undefined => {
    const ref = getRef(branch)
    const input = ref === undefined ? undefined : resolvePointer(ref, ctx)
    const schema = named.get(input as object)
    if (schema === undefined) {
      return undefined
    }
    if (!unions.has(input)) {
      unions.set(input, exclusiveBranches(schema, ctx))
    }
    return unions.get(input)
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
      // Reads every branch, as `unions` has to hold all that could join below.
      branches.filter(unionOf).length > 0 &&
      (schema.oneOf !== undefined || canBeOneOf(join(branches), schema))
    )
  })
  // Not one that holds such a place itself, which could then grow without end.
  const schemas = new Set<unknown>(places.map(({ schema }) => schema))
  for (const [input, branches] of unions) {
    if (holds(branches, (part) => schemas.has(part))) {
      unions.set(input, undefined)
    }
  }
  for (const { schema } of places) {
    const key = schema.anyOf === undefined ? 'oneOf' : 'anyOf'
    schema[key] = join(schema[key] as unknown[])
  }
  return schemas
}

// The branches of each union with a list, and what the list holds.
function findNearLists(): Set<unknown> {
  const nearList = new Set<unknown>()
  for (const { schema, key } of composed) {
    const branches = (schema[key] as unknown[]).filter((branch) => !isNullBranch(branch, schema))
    if (branches.length > 1 && branches.some(isArraySchema)) {
      for (const branch of branches.filter(isRecord)) {
        nearList.add(branch).add(branch.items)
      }
    }
  }
  return nearList
}

// Whether `ref` leads back to `input`, which holds nothing but the union at `key`.
function isUnionRef(ref: string | undefined, input: object, key: string, ctx: Context): boolean {
  return (
    ref !== undefined &&
    resolvePointer(ref, ctx) === input &&
    hasOnly(
      input as Record<string, unknown>,
      (name) => name === key || IDENTIFIER_KEYWORDS.has(name) || isAnnotation(name),
    )
  )
}

// The last step of a union, after those around it took its branches.
function settleUnion(
  schema: Record<string, unknown>,
  input: object,
  key: 'anyOf' | 'oneOf',
  ctx: Context,
): void {
  const isBranchTarget = branchTargets.has(input)
  const isTarget = refTargets.has(input)
  typeUnion(schema, key, isBranchTarget)
  const branches = schema.anyOf ?? schema.oneOf
  // Most unions have no null, which comes last.
  if (Array.isArray(branches) && isNullBranch(branches.at(-1), schema)) {
    const [inner] = branches
    // A cycle of objects, where the union holds itself, stays.
    if (!isBranchTarget && branches.length === 2 && inner !== schema) {
      dropOuterNull(schema, ctx, isTarget)
      joinNullable(schema, ctx, isTarget)
    }
    nullableObjects(schema, ctx)
  }
  if (schema.properties !== undefined && !isBranchTarget) {
    negateRequired(schema)
  }
  if (!isBranchTarget) {
    noteObjectUnion(schema, input)
  }
}

// Finishes the unions and `allOf`s once the whole input is converted, since only
// then is it known which of them a `$ref` points to, or into.
export function finishUnions(ctx: Context): ReturnType<typeof namedOneOf> {
  // Unions that a `$ref` points to.
  const named = new Map<object, Record<string, unknown>>()
  // Each `allOf` that holds a union.
  const late = new Set<unknown>()
  const nearList = findNearLists()
  const finish = (schema: Record<string, unknown>, input: object, key: 'anyOf' | 'oneOf'): void => {
    const isSelf = (ref: string | undefined): boolean => isUnionRef(ref, input, key, ctx)
    if (!branchTargets.has(input) && dropBranches(schema, key, isSelf, ctx)) {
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
  for (const { schema, input, key } of composed) {
    if (key !== 'allOf') {
      settleUnion(schema, input, key, ctx)
    } else if (!branchTargets.has(input)) {
      if (late.has(schema)) {
        if (schema.properties !== undefined) {
          negateRequired(schema)
        }
        joinChecks(schema)
      }
      noteObjectUnion(schema, input)
    }
  }
  return namedOneOf(named, ctx)
}

// Moves the unions that only tell which `properties` are required together,
// beside them or in the `allOf`, into a `not`, which means the same. Code
// generators skip a `not`. Beside the properties, OpenAPI Generator writes a
// Python or Kotlin class without them, in an `allOf` openapi-zod-client types an
// unknown value, and ogen stops at both. The `not` holds only `allOf`s, since
// OpenAPI Generator's Rust client gets an enum that does not compile from an
// `anyOf` or `oneOf` in it.
function negateRequired(schema: Record<string, unknown>): void {
  const all: unknown[] = []
  for (const key of ['anyOf', 'oneOf']) {
    const branches = schema[key]
    if (onlyRequires(branches, schema)) {
      delete schema[key]
      all.push(...violations(branches, key, schema))
    }
  }
  if (Array.isArray(schema.allOf)) {
    const isMoved = (member: unknown): boolean =>
      isRecord(member) &&
      hasOnly(
        member,
        (key) => (key === 'anyOf' || key === 'oneOf') && onlyRequires(member[key], schema),
      )
    for (const member of schema.allOf.filter(isMoved)) {
      for (const [key, branches] of Object.entries(member)) {
        all.push(...violations(branches as Record<string, unknown>[], key, schema))
      }
    }
    // `joinChecks` drops an empty list.
    schema.allOf = schema.allOf.filter((member) => !isMoved(member))
  }
  if (all.length > 0) {
    const not = all.length === 1 ? all[0] : { not: { allOf: all.map((one) => ({ not: one })) } }
    if (schema.not === undefined) {
      schema.not = not
    } else {
      addAllOf(schema, { not })
    }
  }
}

// Whether each branch only tells what is required, and maybe repeats what the
// object around it says.
function onlyRequires(
  branches: unknown,
  schema: Record<string, unknown>,
): branches is Record<string, unknown>[] {
  return (
    Array.isArray(branches) &&
    branches.every(
      (branch) =>
        isRecord(branch) &&
        hasOnly(
          branch,
          (name) =>
            name === 'required' ||
            (name === 'not' && rulesOutRequired(branch.not)) ||
            isAnnotation(name) ||
            (name === 'type' && branch.type === schema.type) ||
            (name === 'properties' && repeatsProperties(schema.properties, branch.properties)),
        ),
    )
  )
}

// What a value that matches the union does not match: none of the branches, and
// for a `oneOf` two of them.
function violations(
  branches: Record<string, unknown>[],
  key: string,
  schema: Record<string, unknown>,
): unknown[] {
  requireShared(branches, schema)
  // What a branch only repeats. Where null is allowed, its `type` rejects null.
  const own = schema.nullable === true ? ['properties'] : ['properties', 'type']
  // A branch that requires nothing more takes every value of the object.
  const takesAll = (branch: Record<string, unknown>): boolean =>
    isAnnotatedOnly(branch, 'required', ...own) &&
    namesOf(branch).every((name) => namesOf(schema).includes(name))
  if ((key === 'anyOf' || branches.length === 1) && branches.some(takesAll)) {
    return []
  }
  const checks = branches.map((branch) => omitKeys(branch, (name) => own.includes(name)))
  // For "at most one of these", grpc-gateway writes a branch for none of them.
  const some = checks.filter(({ required }) => required !== undefined)
  const none = checks.filter(({ required }) => required === undefined)
  const mayBeNone =
    none.length === 1 &&
    jsonKey(none[0]!.not) ===
      jsonKey({ anyOf: some.map(({ required, not }) => ({ required, not })) })
  const all = (mayBeNone ? some : checks).map(withoutUnionInNot)
  // Each branch is in many pairs, so those leave out its title and description.
  const bare = all.map((check) => omitKeys(check, isAnnotation))
  const pairs =
    key === 'oneOf'
      ? bare.flatMap((check, i) => bare.slice(i + 1).map((other) => both(check, other)))
      : []
  return mayBeNone ? pairs : [{ allOf: all.map((not) => ({ not })) }, ...pairs]
}

// Moves the properties that every branch requires to the object, where code
// generators read them.
function requireShared(branches: Record<string, unknown>[], schema: Record<string, unknown>): void {
  const names = namesOf(schema)
  const shared = Object.keys({ ...(schema.properties as object) }).filter(
    (name) => !names.includes(name) && branches.every((branch) => namesOf(branch).includes(name)),
  )
  if (shared.length > 0) {
    schema.required = [...names, ...shared]
  }
}

function namesOf({ required }: Record<string, unknown>): unknown[] {
  return Array.isArray(required) ? required : []
}

// Two branches together. Kubb's Zod plugin reads an `allOf` of two `required` as
// any value, so its `not` would reject all.
function both(a: Record<string, unknown>, b: Record<string, unknown>): Record<string, unknown> {
  const required = new Set([a, b].flatMap(namesOf))
  return required.size > 0 &&
    [a, b].every((check) => hasOnly(check, (name) => name === 'required' || name === 'type'))
    ? { ...a, ...b, required: [...required] }
    : { allOf: [a, b] }
}

// Whether a `not` holds one `required`, or an `anyOf` of them. One of a whole
// schema can hold such a union again, and would be repeated at each level.
function rulesOutRequired(not: unknown): boolean {
  return (
    isRequired(not) ||
    (isRecord(not) &&
      hasOnly(not, (name) => name === 'anyOf') &&
      Array.isArray(not.anyOf) &&
      not.anyOf.every(isRequired))
  )
}

function isRequired(schema: unknown): boolean {
  return isRecord(schema) && hasOnly(schema, (name) => name === 'required')
}

// Writes "none of these" as an `allOf`, not as a `not` of an `anyOf`.
function withoutUnionInNot(branch: Record<string, unknown>): Record<string, unknown> {
  const { not, ...rest } = branch
  const none = (not as Record<string, unknown> | undefined)?.anyOf as unknown[] | undefined
  return none === undefined ? branch : { ...rest, allOf: none.map((one) => ({ not: one })) }
}

// Whether each of the `copies` says nothing that the property itself does not.
function repeatsProperties(properties: unknown, copies: unknown): boolean {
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
