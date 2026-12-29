// What changes during a run.
export const state: {
  // The input of `downgradeSchemaV31ToV30`, whose own keys `$ref`s can point into.
  schemaRoot: unknown
  // Whether a schema is `readOnly` or `writeOnly`, for `requiresOneWay`.
  hasOneWay: boolean
  // The input, until `pointRefs` has read it.
  unpointed: unknown
} = { schemaRoot: undefined, hasOneWay: false, unpointed: undefined }

// Converted schemas that lost a restriction, directly or in a subschema. A
// `Set` emptied after each run, as a `WeakSet` costs about a tenth of a
// conversion with many cycles in the time the garbage collector spends on it.
export const LOOSE = new Set<object>()

// Pointers to schemas inside a component that an `$anchor` names. A `$ref` to one is
// replaced by it, as Kubb stops at a `$ref` into a component.
export const anchored = new Set<string>()

// Input schemas met again around a cycle, before their conversion was done. Each
// counts as exact at first. When one turns out to be loose, it goes into
// `knownLoose`, and the whole input is converted again if one of `strict` holds it.
export const metUnfinished = new Set<unknown>()
export const knownLoose = new Set<unknown>()

// Each `not` and `oneOf` of the input that was kept, but not if it holds a loose schema.
export const strict = new Set<unknown>()

// Each `oneOf` that `scalarOneOf` or `mergeNullable` wrote, where no value matches
// two branches, so one in an `anyOf` can give way to its branches.
export const exclusiveUnions = new Set<unknown>()

// Unions of the input that are the item of an array or the value of a map.
export const elementUnions = new Set<unknown>()

// What `nullPair` made of each schema, so one met again converts once.
export const nullPairs = new Map<object, Record<string, unknown>>()

// Converted schemas with an `anyOf`, `oneOf` or `allOf`, which `convertOnce`
// simplifies once the whole input is converted, since a cycle can meet a branch
// before its conversion is done.
export const composed: {
  readonly schema: Record<string, unknown>
  readonly input: object
  readonly key: 'anyOf' | 'oneOf' | 'allOf'
}[] = []

// Each `allOf`, and each union beside `properties`, and whether a `$ref` points to
// it. `joinObjects` leaves only the unions that it made.
export const objectUnions = new Map<unknown, boolean>()

// Input schemas whose `allOf`, `anyOf` or `oneOf` a `$ref` kept as written
// points into. They keep every branch, so the `$ref` still resolves to the same one.
export const branchTargets = new Set<unknown>()

// Input schemas whose `properties` or `not` such a `$ref` points into, which stay in place.
export const partTargets = new Set<unknown>()

// Input schemas a `$ref` kept as written points to. Code generators name these, and
// NSwag and OpenAPI Generator read some named unions differently from inline ones.
export const refTargets = new Set<unknown>()

// Schemas whose `$ref` a copy cut to `{}` at recursion. The copy is reused
// wherever its target is inlined again, or a `$ref` reads the component that
// holds it, also once the target it was cut at is no longer being inlined.
export const cutHolders = new Set<unknown>()

// Converted properties, components, array items, and map values that are only
// null, or a union that may become that.
export const maybeOnlyNull: Record<string, unknown>[] = []

// Converted schemas that may have a `default` or an enum of numbers, whose `type`
// a union may still give.
export const unsettled: Record<string, unknown>[] = []

// Pairs of null and a `$ref` that became the `$ref`, with their branches.
export const collapsedPairs: [schema: Record<string, unknown>, anyOf: unknown[]][] = []

// Empties all that belongs to one run. `convertRoot` empties the rest after the last.
export function clearState(): void {
  composed.length = 0
  objectUnions.clear()
  maybeOnlyNull.length = 0
  unsettled.length = 0
  branchTargets.clear()
  partTargets.clear()
  refTargets.clear()
  cutHolders.clear()
  collapsedPairs.length = 0
  LOOSE.clear()
  exclusiveUnions.clear()
  elementUnions.clear()
  nullPairs.clear()
  state.schemaRoot = undefined
}
