// Which converted schemas accept more than their input, and what that asks of a
// `not` or `oneOf` around them.

import type { Context } from '../shared'
import { createContext, getRef, isRecord, resolvePointer } from '../shared'
import { addAnyOf } from './all-of'
import { isAlone, isDisjoint, isOneWay, partsOf } from './disjoint'
import { hasOnly, isOnlyNull } from './keywords'
import { admitsNull, isNullBranch, nullPair } from './nulls'
import { knownLoose, LOOSE, metUnfinished, state, strict } from './state'

export function isLooseUnfinished(schema: unknown, ctx: Context): boolean {
  if (!metUnfinished.has(schema)) {
    metUnfinished.add(schema)
    state.hasOneWay ||= isOneWay(schema, ctx)
  }
  // A schema that is read as nullable takes null too, which it rejected.
  return knownLoose.has(schema) || nullPair(schema) !== undefined
}

export function markLoose(schema: unknown): void {
  if (metUnfinished.has(schema)) {
    knownLoose.add(schema)
  }
}

// `.` matches no line break, so a name that holds one had no schema to match.
export const MATCHES_ALL = /^(?:\^?(?:\.\*|\(\.\*\)|\[\\s\\S\]\*)\$?)?$/

export function loosened(out: object): object {
  LOOSE.add(out)
  return out
}

export function isLoose(value: unknown): boolean {
  return typeof value === 'object' && value !== null && LOOSE.has(value)
}

// Whether 3.0 lets a request or a response leave out a property that 2020-12
// requires everywhere, also one that another member of an `allOf` holds.
export function requiresOneWay(schema: Record<string, unknown>, ctx: Context): boolean {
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

// A schema that lost a restriction accepts more values. A `not` over it would
// then reject values the original accepts, and so would a `oneOf` whose
// branches may now overlap, so the `not` is removed and the `oneOf` becomes
// an `anyOf`, unless no two branches can match the same value. Returns
// whether the schema is loosened by what it holds.
export function loosen(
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
  // Both match null, so the `oneOf` rejects it.
  const { oneOf } = out
  if (
    Array.isArray(oneOf) &&
    (oneOf.some(isLoose) ||
      overlaps(oneOf) ||
      (oneOf.some((branch) => isNullBranch(branch, out)) &&
        (schema.oneOf as unknown[]).some((branch) => {
          const ref = getRef(branch)
          const target = ref === undefined ? branch : resolvePointer(ref, ctx)
          // `type: ["null"]`, as OpenStack writes it, is null alone too, and so is
          // an `enum` of null beside a nullable `type`, as Scalar's upgrader does.
          const { type, enum: values } = Object(target) as Record<string, unknown>
          return admitsNull(target) && String(type) !== 'null' && !isOnlyNull(values)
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

// Whether a `oneOf` rejects each value of one branch, since another is its type
// alone, as in Litestar's `str | datetime`, `int | float`, and `bytes | str`. As an
// `anyOf`, it becomes that type. A `oneOf` with a file, a description, or an
// `enum` stays, since Rust and PHP clients lose values of the `anyOf` it would be.
function overlaps(oneOf: unknown[]): boolean {
  const branches = oneOf
    .filter(isRecord)
    .filter((branch) =>
      hasOnly(branch, (name) => name === 'type' || name === 'format' || name === 'nullable'),
    )
  const types = branches.filter(({ format }) => format === undefined).map(({ type }) => type)
  return (
    new Set(types).size < types.length ||
    branches.some(
      ({ type, format }) =>
        (type === 'integer' && types.includes('number')) ||
        (format !== undefined && format !== 'binary' && types.includes(type)),
    )
  )
}

export function holdsLoose(out: Record<string, unknown>): boolean {
  return (
    isLoose(out.items) ||
    isLoose(out.additionalProperties) ||
    (isRecord(out.properties) && Object.values(out.properties).some(isLoose))
  )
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
