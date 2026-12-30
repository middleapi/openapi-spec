import type * as OpenAPIV3_0 from '@openapi-spec/types/v3.0'
import type * as OpenAPIV3_1 from '@openapi-spec/types/v3.1'

import type { Convert } from './shared'
import { createContext, resolvePointer } from './shared'
import { convertDocument } from './v3.1-to-v3.0/document'
import { copyTargets, copyUnions, finishUnions, settle } from './v3.1-to-v3.0/finish'
import { joinObjects } from './v3.1-to-v3.0/joins'
import { isOnlyNull } from './v3.1-to-v3.0/keywords'
import { heldStrictly, holdsKnownLoose, markLoose } from './v3.1-to-v3.0/looseness'
import { PointedCopy } from './v3.1-to-v3.0/pointers'
import { leadsBack } from './v3.1-to-v3.0/references'
import { convertSchema } from './v3.1-to-v3.0/schema'
import {
  clearState,
  collapsedPairs,
  composed,
  knownLoose,
  maybeOnlyNull,
  metUnfinished,
  nullPairs,
  objectUnions,
  movedRefs,
  partRefs,
  refTargets,
  state,
  strict,
  unsettled,
} from './v3.1-to-v3.0/state'
import { describeAny } from './v3.1-to-v3.0/unions'

function downgradeV30(root: unknown, convert: Convert): unknown {
  state.unpointed = root
  try {
    return convertRoot(root, convert)
  } catch (error) {
    if (error instanceof PointedCopy) {
      return convertRoot(error.root, convert)
    }
    throw error
  } finally {
    state.unpointed = undefined
  }
}

function convertRoot(root: unknown, convert: Convert): unknown {
  try {
    for (let run = 1; ; run++) {
      const known = knownLoose.size
      const moved = movedRefs.size
      metUnfinished.clear()
      strict.clear()
      const out = convertOnce(root, convert)
      if (movedRefs.size === moved && (knownLoose.size === known || !holdsKnownLoose(root))) {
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
    movedRefs.clear()
    strict.clear()
  }
}

function convertOnce(root: unknown, convert: Convert): unknown {
  state.hasOneWay = false
  try {
    const ctx = createContext(root)
    state.schemaRoot = convert === convertSchema ? root : undefined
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
    const outCtx = createContext(out)
    for (const { schema } of composed) {
      // A `default` may have moved here from a branch, and a branch may be a copy.
      settle(schema, outCtx)
      const members = schema.oneOf ?? schema.anyOf ?? schema.allOf
      if (Array.isArray(members)) {
        for (const member of members) {
          settle(member, outCtx)
        }
      }
      describeAny(schema, outCtx)
    }
    for (const schema of unsettled) {
      settle(schema, outCtx)
    }
    copyUnions(copies, outCtx)
    // A loop of such `$ref`s, which in 3.1 admits only null, would match
    // nothing, so each keeps its pair.
    for (const [schema, anyOf] of collapsedPairs.filter(([item]) => leadsBack(item, outCtx))) {
      delete schema.$ref
      delete schema.allOf
      schema.anyOf = anyOf
    }
    // This copies schemas, so it waits until they are settled.
    let held: Set<unknown> | undefined
    const isHeld = (schema: unknown): boolean => (held ??= heldStrictly(outCtx)).has(schema)
    for (const [schema, isTarget] of Array.from(objectUnions)) {
      joinObjects(schema as Record<string, unknown>, isTarget, isHeld, outCtx)
    }
    for (const ref of partRefs) {
      if (resolvePointer(ref, outCtx) === undefined) {
        movedRefs.add(ref)
      }
    }
    // A lone schema has no components.
    if (state.schemaRoot === undefined) {
      copyTargets(outCtx)
    }
    return out
  } finally {
    // Cleared even when conversion throws, so nothing keeps the input alive.
    clearState()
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
