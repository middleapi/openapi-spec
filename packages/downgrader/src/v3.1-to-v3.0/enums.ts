import type { Context } from '../shared'
import { isRecord, resolvePointer } from '../shared'
import { isAnnotatedOnly, isAnnotation, isOfType, jsonKey, repeats, singleType } from './keywords'
import { isNullBranch } from './nulls'
import { getAnnotatedRef } from './references'

// Whether a `oneOf` of literals may share `value` unseen: equal objects can
// hold their keys in another order.
function mayRepeatUnseen(key: 'anyOf' | 'oneOf', value: unknown): boolean {
  return key === 'oneOf' && typeof value === 'object' && value !== null
}

// The names allowed by a `propertyNames` that lists them, as Zod and Valibot
// write a record with enum or literal keys, when no other keyword names
// properties. Each becomes a property of its own, which 3.0 can express. A
// reusable enum is a `$ref` to it.
export function enumNames(schema: Record<string, unknown>, ctx: Context): string[] | undefined {
  // Followed alone or beside annotations, such as the `description` Zod writes
  // for a described use, since other keywords beside it narrow the names
  // further. A target that is a `$ref` again holds no names here.
  const ref = getAnnotatedRef(schema.propertyNames, ctx)
  const values = listedValues(ref === undefined ? schema.propertyNames : resolvePointer(ref, ctx))
  if (
    values === undefined ||
    schema.properties !== undefined ||
    schema.patternProperties !== undefined ||
    schema.unevaluatedProperties !== undefined
  ) {
    return undefined
  }
  return values.filter((name) => typeof name === 'string')
}

// The values of an `enum`, a `const`, or an `anyOf` of those, as Zod writes a
// union of literals, beside only annotations and `type: "string"`.
function listedValues(schema: unknown): unknown[] | undefined {
  if (
    !isRecord(schema) ||
    !(schema.type === undefined || schema.type === 'string') ||
    !isAnnotatedOnly(schema, 'enum', 'const', 'anyOf', 'type')
  ) {
    return undefined
  }
  const { anyOf, const: value, enum: values } = schema
  const items = anyOf ?? values ?? [value]
  // Two of them together allow only the values in both.
  if (
    !Array.isArray(items) ||
    [anyOf, value, values].filter((item) => item !== undefined).length !== 1
  ) {
    return undefined
  }
  if (anyOf === undefined) {
    return items
  }
  const lists = items.map(listedValues)
  return lists.every((names) => names !== undefined) ? lists.flat() : undefined
}

// The `items` of a list with `values` for its `enum`, when none is a list. Many write
// those of the items there, where they match nothing. OpenAPI Generator's Python client
// then rejects every list, its Java and C# clients do not compile, and openapi-typescript
// reads one item in place of the list.
export function itemsEnum(schema: Record<string, unknown>, values: unknown[]): unknown {
  const { items = {} } = schema
  const names = values.filter((value) => value !== null)
  if (
    singleType(schema.type) !== 'array' ||
    schema.prefixItems !== undefined ||
    names.length === 0 ||
    names.some(Array.isArray) ||
    !isRecord(items)
  ) {
    return undefined
  }
  const type = singleType(items.type)
  return items.enum === undefined &&
    items.$ref === undefined &&
    (items.type === undefined || names.every((name) => isOfType(name, type as string)))
    ? { ...items, enum: names }
    : items
}

// Makes one enum of those of each type in a union, since code generators read
// one-value enums as a string or as a union of one-value types. Zod, Valibot,
// TypeBox and GrowthBook write a union of literals as an `anyOf` of `const`s,
// GitHub as a `oneOf`, and ArkType and TypeBox a nullable one with null beside
// them.
export function mergeEnums(out: Record<string, unknown>, key: 'anyOf' | 'oneOf'): void {
  const branches = out[key] as unknown[]
  const notes = enumNotes(out, branches)
  const merged = new Map<unknown, { enum: unknown[]; seen: Set<unknown> }>()
  const result: unknown[] = []
  for (const branch of branches) {
    if (
      !isRecord(branch) ||
      !Array.isArray(branch.enum) ||
      branch.nullable === true ||
      !(out.type === undefined || out.type === branch.type) ||
      !Object.keys(branch).every(
        (name) =>
          name === 'type' || name === 'enum' || notes !== undefined || repeats(out, branch, name),
      )
    ) {
      result.push(branch)
      continue
    }
    let group = merged.get(branch.type)
    if (group === undefined) {
      group = { enum: [], seen: new Set() }
      merged.set(branch.type, group)
      result.push({ type: branch.type, enum: group.enum, ...notes })
    }
    for (const value of branch.enum) {
      if (mayRepeatUnseen(key, value)) {
        return
      }
      const valueKey = jsonKey(value)
      if (!group.seen.has(valueKey)) {
        group.seen.add(valueKey)
        group.enum.push(value)
      } else if (key === 'oneOf') {
        // It rejects a value that two branches share.
        return
      }
    }
  }
  if (result.length > 1) {
    // The union has other types too, as Zod writes `'a' | 'b' | number`, and utoipa
    // the unit variants of a Rust enum beside its other variants. `scalarOneOf`
    // can turn it into a `oneOf`.
    out[key] = result
  } else {
    delete out[key]
    // Names and descriptions that the author wrote beside the union stay.
    Object.assign(out, { ...(result[0] as object), ...out })
  }
}

// Discord and schemars write an enum with documented values as a union of
// `const`s that each have a `title` or a `description`. When every branch is one,
// or an enum, or null, those move to the extensions that code generators read,
// with one item per value. Other annotations go, such as the `default` of each
// `const` in OpenAI's document, since beside the union openapi-typescript and
// Orval read only its `type`, and OpenAPI Generator's Java client does not
// compile.
function enumNotes(
  out: Record<string, unknown>,
  branches: unknown[],
): Record<string, unknown[]> | undefined {
  const literals = branches.filter((branch) => !isNullBranch(branch, out))
  const [first] = literals
  const values = new Set<unknown>()
  const titles: unknown[] = []
  const descriptions: unknown[] = []
  for (const branch of literals) {
    if (
      !isRecord(branch) ||
      !Array.isArray(branch.enum) ||
      branch.enum.includes(null) ||
      branch.type !== (first as Record<string, unknown>).type ||
      !Object.keys(branch).every(
        (name) =>
          name === 'type' ||
          name === 'enum' ||
          (isAnnotation(name) && !name.startsWith('x-enum')) ||
          repeats(out, branch, name),
      )
    ) {
      return undefined
    }
    const title = repeats(out, branch, 'title') ? undefined : branch.title
    const description = repeats(out, branch, 'description') ? undefined : branch.description
    for (const value of branch.enum) {
      const key = jsonKey(value)
      if (!values.has(key)) {
        values.add(key)
        titles.push(title)
        descriptions.push(description)
      }
    }
  }
  // OpenAPI Generator writes the names as they are, so a `title` such as `class`,
  // `Very low`, Python's `None`, or Rust's `Self` describes its value instead.
  const areNames =
    new Set(titles).size === titles.length &&
    titles.every(
      (title) => typeof title === 'string' && /^(?!(?:None|True|False|Self)$)[A-Z]\w*$/.test(title),
    )
  const notes = areNames
    ? descriptions
    : descriptions.map((description, index) => description ?? titles[index])
  return {
    ...(areNames && { 'x-enum-varnames': titles }),
    ...(notes.some(Boolean) && { 'x-enum-descriptions': notes.map((note) => note ?? '') }),
  }
}
