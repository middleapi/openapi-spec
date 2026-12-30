// `$ref`s to an `$id` or an anchor, and `$recursiveRef`s, turned into JSON Pointers.

import { clone, find, isRecord } from '../shared'
import { state } from './state'

// A `$ref` is a URI, which allows no `{`, as in a path with a param, and reads a `%`.
function pointTo(pointer: string, key: string): string {
  const token = key.replace(/[%{}]/g, encodeURIComponent)
  return `${pointer}/${token.replaceAll('~', '~0').replaceAll('/', '~1')}`
}

function idPointers(schemas: unknown, pointer: string): [id: unknown, pointer: string][] {
  return isRecord(schemas)
    ? Object.entries(schemas)
        .filter(([, schema]) => isRecord(schema) && typeof schema.$id === 'string')
        .map(([name, schema]) => [(schema as { $id: string }).$id, pointTo(pointer, name)])
    : []
}

// Adds the pointer of each `$anchor` to `ids`, as `#name` and after the `$id` around it,
// as Swagger's petstore names one. A `#name` in two places tells neither.
function addAnchors(
  node: Record<string, unknown>,
  pointer: string,
  id: unknown,
  ids: Map<unknown, string | undefined>,
  seen: Set<unknown>,
): void {
  seen.add(node)
  const { $id = id, $anchor } = node
  if (typeof $anchor === 'string') {
    ids.set(`#${$anchor}`, ids.has(`#${$anchor}`) ? undefined : pointer)
    if ($id !== undefined) {
      ids.set(`${$id as string}#${$anchor}`, pointer)
    }
  }
  for (const [key, item] of Object.entries(node)) {
    if ((isRecord(item) || Array.isArray(item)) && !seen.has(item)) {
      addAnchors(item as typeof node, pointTo(pointer, key), $id, ids, seen)
    }
  }
}

// Stands for the `$id` of the target of a `$recursiveRef`.
const RECURSIVE = Symbol('$recursiveAnchor')

export const DEFS_REF = /^#\/(?:\$defs|definitions)\//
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

// Thrown to convert this copy in place of the input.
export class PointedCopy {
  constructor(readonly root: unknown) {}
}

// Called at a `$ref` that is no JSON Pointer from the root, or a `$recursiveRef`.
// Few documents have one, so no walk looks for them before the conversion.
export function pointRefs(): void {
  if (state.unpointed === undefined) {
    return
  }
  const root = clone(state.unpointed) as Record<string, unknown>
  state.unpointed = undefined
  const components = isRecord(root.components) ? root.components : {}
  const ids = new Map<unknown, string | undefined>(
    idPointers(components.schemas, '#/components/schemas'),
  )
  if (state.schemaRoot !== undefined) {
    ids.set('#', '#')
  }
  addAnchors(root, '#', undefined, ids, new Set())
  if (pointInnerRefs(root, '#', (id) => ids.get(id), [], new Set())) {
    throw new PointedCopy(root)
  }
}
