import { downgradeSchemaV31ToV30 } from '@openapi-spec/downgrader'
import type * as OpenAPIV3_0 from '@openapi-spec/types/v3.0'
import type * as OpenAPIV3_1 from '@openapi-spec/types/v3.1'

import { convert } from './shared'

describe('downgradeSchemaV31ToV30', () => {
  it.each<[OpenAPIV3_1.SchemaObject, OpenAPIV3_0.SchemaObject]>([
    [
      { exclusiveMinimum: 0, exclusiveMaximum: 10 },
      { minimum: 0, exclusiveMinimum: true, maximum: 10, exclusiveMaximum: true },
    ],
    [{ minimum: 5, exclusiveMinimum: 0 }, { minimum: 5 }],
    [
      { minimum: 0, exclusiveMinimum: 5 },
      { minimum: 5, exclusiveMinimum: true },
    ],
    [
      { minimum: 5, exclusiveMinimum: 5 },
      { minimum: 5, exclusiveMinimum: true },
    ],
    [{ maximum: 5, exclusiveMaximum: 10 }, { maximum: 5 }],
    [
      { maximum: 10, exclusiveMaximum: 5 },
      { maximum: 5, exclusiveMaximum: true },
    ],
    [
      { maximum: 5, exclusiveMaximum: 5 },
      { maximum: 5, exclusiveMaximum: true },
    ],
  ])(
    'turns numeric exclusive bounds into boolean ones, keeping the stricter bound: %o',
    (schema, expected) => {
      expect(downgradeSchemaV31ToV30(schema)).toEqual(expected)
    },
  )

  it.each<[Record<string, number>, Record<string, number | boolean>]>([
    [
      { exclusiveMinimum: 0, exclusiveMaximum: 10 },
      { minimum: 1, maximum: 9 },
    ],
    [
      { exclusiveMinimum: -0.5, exclusiveMaximum: 0.5 },
      { minimum: 0, maximum: 0 },
    ],
    [
      { minimum: 0, exclusiveMinimum: 0, maximum: 5, exclusiveMaximum: 10 },
      { minimum: 1, maximum: 5 },
    ],
    // One more is the same number here.
    [{ exclusiveMinimum: 2 ** 53 }, { minimum: 2 ** 53, exclusiveMinimum: true }],
  ])(
    'turns an exclusive bound of an integer into the next whole number: %o',
    (bounds, expected) => {
      expect(downgradeSchemaV31ToV30({ type: 'integer', ...bounds })).toStrictEqual({
        type: 'integer',
        ...expected,
      })
      expect(downgradeSchemaV31ToV30({ type: ['integer', 'null'], ...bounds })).toStrictEqual({
        type: 'integer',
        nullable: true,
        ...expected,
      })
    },
  )

  it('keeps a 3.0-style boolean exclusive bound beside a numeric one, as NestJS writes it', () => {
    const schema = (fields: Record<string, unknown>) =>
      downgradeSchemaV31ToV30(fields as OpenAPIV3_1.SchemaObject)
    expect(schema({ minimum: 0, exclusiveMinimum: true })).toEqual({
      minimum: 0,
      exclusiveMinimum: true,
    })
    expect(schema({ maximum: 10, exclusiveMaximum: true })).toEqual({
      maximum: 10,
      exclusiveMaximum: true,
    })
    expect(schema({ exclusiveMinimum: true, exclusiveMaximum: true })).toEqual({})
    expect(schema({ minimum: 0, exclusiveMinimum: false })).toEqual({ minimum: 0 })
    expect(schema({ type: 'integer', minimum: 0, exclusiveMinimum: true })).toEqual({
      type: 'integer',
      minimum: 1,
    })
  })

  it('turns examples into example', () => {
    expect(downgradeSchemaV31ToV30({ examples: ['a', 'b'] })).toEqual({ example: 'a' })
    expect(downgradeSchemaV31ToV30({ example: 'x', examples: ['a'] })).toEqual({ example: 'x' })
    expect(downgradeSchemaV31ToV30({ examples: [] })).toStrictEqual({})
  })

  it('drops the extensions of a discriminator, which 3.0 allows none of', () => {
    const cat = '#/components/schemas/Cat'
    const discriminator = {
      'propertyName': 'kind',
      'mapping': { cat },
      'x-discriminator-default': 'cat',
    }
    expect(downgradeSchemaV31ToV30({ oneOf: [{ $ref: cat }], discriminator })).toStrictEqual({
      oneOf: [{ $ref: cat }],
      discriminator: { propertyName: 'kind', mapping: { cat } },
    })
    expect(discriminator['x-discriminator-default']).toBe('cat')
    expect(downgradeSchemaV31ToV30({ discriminator: 'kind' } as never)).toEqual({
      discriminator: 'kind',
    })
  })

  it('turns tuples into arrays whose items match any item schema', () => {
    const prefixItems = [{ type: 'string' }, { type: 'integer' }] as const
    expect(
      downgradeSchemaV31ToV30({
        type: 'array',
        prefixItems: [...prefixItems],
        items: false,
        minItems: 2,
        maxItems: 2,
      }),
    ).toEqual({ type: 'array', items: { oneOf: prefixItems }, minItems: 2, maxItems: 2 })
    expect(
      downgradeSchemaV31ToV30({
        type: 'array',
        prefixItems: [{ type: 'string' }],
        items: { type: 'number' },
      }),
    ).toEqual({ type: 'array', items: { oneOf: [{ type: 'string' }, { type: 'number' }] } })
    expect(
      downgradeSchemaV31ToV30({ type: 'array', prefixItems: [{ type: 'string' }], items: false }),
    ).toEqual({ type: 'array', items: { type: 'string' }, maxItems: 1 })
    expect(downgradeSchemaV31ToV30({ type: 'array', prefixItems: [{ type: 'string' }] })).toEqual({
      type: 'array',
      items: {},
    })
    // As Zod and ArkType emit a tuple with a rest of any items.
    expect(
      downgradeSchemaV31ToV30({ type: 'array', prefixItems: [{ type: 'string' }], items: {} }),
    ).toEqual({ type: 'array', items: {} })
    expect(
      downgradeSchemaV31ToV30({
        type: 'array',
        prefixItems: [{ type: 'string' }],
        items: { description: undefined },
      }),
    ).toEqual({ type: 'array', items: {} })
    expect(
      downgradeSchemaV31ToV30({
        type: 'array',
        prefixItems: [{}, { type: 'string' }],
        items: false,
      }),
    ).toEqual({ type: 'array', items: {}, maxItems: 2 })
    // As zod emits a Map entry, and a tuple of one type.
    expect(
      downgradeSchemaV31ToV30({
        type: 'array',
        prefixItems: [{ type: 'string' }, { type: 'number' }],
        minItems: 2,
        maxItems: 2,
      }),
    ).toEqual({
      type: 'array',
      items: { oneOf: [{ type: 'string' }, { type: 'number' }] },
      minItems: 2,
      maxItems: 2,
    })
    expect(
      downgradeSchemaV31ToV30({
        type: 'array',
        prefixItems: [{ type: 'number' }, { type: 'number' }],
        items: false,
      }),
    ).toEqual({ type: 'array', items: { type: 'number' }, maxItems: 2 })
    // As of a `[price, quantity]` pair, each described on its own.
    const price = { type: 'string' as const, description: 'price' }
    expect(
      downgradeSchemaV31ToV30({
        type: 'array',
        prefixItems: [price, { type: 'string', description: 'quantity' }, price],
        items: { type: 'integer', description: 'time' },
      }),
    ).toEqual({
      type: 'array',
      items: { oneOf: [{ type: 'string' }, { type: 'integer', description: 'time' }] },
    })
    expect(
      downgradeSchemaV31ToV30({ type: 'array', prefixItems: [price, price], items: false }),
    ).toEqual({ type: 'array', items: price, maxItems: 2 })
  })

  it('reads the array of items draft-07 writes a tuple as', () => {
    // As TypeBox, aide, and oRPC 1.x with Valibot write one.
    const convert = (schema: object): unknown =>
      downgradeSchemaV31ToV30(schema as OpenAPIV3_1.SchemaObject)
    const items = [{ type: 'string' }, { type: 'integer' }]
    expect(convert({ type: 'array', items, additionalItems: false, minItems: 2 })).toEqual({
      type: 'array',
      items: { oneOf: items },
      minItems: 2,
      maxItems: 2,
    })
    expect(
      convert({ type: 'array', items: [{ type: 'string' }], additionalItems: { type: 'number' } }),
    ).toEqual({ type: 'array', items: { oneOf: [{ type: 'string' }, { type: 'number' }] } })
    expect(convert({ type: 'array', items: [{ type: 'string' }] })).toEqual({
      type: 'array',
      items: {},
    })
    // It means nothing beside a single schema.
    expect(convert({ type: 'array', items: { type: 'string' }, additionalItems: false })).toEqual({
      type: 'array',
      items: { type: 'string' },
    })
    // Only a tuple that lost its order counts as looser.
    expect(convert({ not: { type: 'array', items, additionalItems: false } })).toEqual({})
    expect(
      convert({ not: { type: 'array', items: [{ type: 'string' }], additionalItems: false } }),
    ).toEqual({ not: { type: 'array', items: { type: 'string' }, maxItems: 1 } })
    // A `$ref` into the array, as zod-to-json-schema writes, or into the rest.
    expect(
      convert({
        properties: {
          pair: { type: 'array', items: [{ type: 'string' }], additionalItems: { type: 'number' } },
          first: { $ref: '#/properties/pair/items/0' },
          rest: { $ref: '#/properties/pair/additionalItems' },
        },
      }),
    ).toMatchObject({ properties: { first: { type: 'string' }, rest: { type: 'number' } } })
  })

  it('merges the items of a tuple like any other anyOf', () => {
    expect(
      downgradeSchemaV31ToV30({
        type: 'array',
        prefixItems: [{ type: 'string' }, { type: 'null' }],
        items: false,
      }),
    ).toEqual({ type: 'array', items: { type: 'string', nullable: true }, maxItems: 2 })
    expect(
      downgradeSchemaV31ToV30({
        type: 'array',
        prefixItems: [{ const: 'a' }, { const: 'b' }],
        items: false,
      }),
    ).toEqual({ type: 'array', items: { type: 'string', enum: ['a', 'b'] }, maxItems: 2 })
    expect(
      downgradeSchemaV31ToV30({
        type: 'array',
        prefixItems: [{ type: 'string' }, { type: 'object' }],
        items: false,
      }),
    ).toEqual({
      type: 'array',
      items: { oneOf: [{ type: 'string' }, { type: 'object', additionalProperties: true }] },
      maxItems: 2,
    })
  })

  it('writes the only item schema of a tuple like that of a list', () => {
    const Tags: OpenAPIV3_1.SchemaObject = { type: 'array', items: { type: 'string' } }
    const convertList = (List: OpenAPIV3_1.SchemaObject): unknown =>
      convert({ components: { schemas: { Tags, List } } }).components?.schemas?.List
    const described = { $ref: '#/components/schemas/Tags', description: 'Labels.' }
    // An `allOf` for the description would hide the array from code generators.
    expect(convertList({ type: 'array', prefixItems: [described], items: false })).toEqual({
      type: 'array',
      items: { $ref: '#/components/schemas/Tags' },
      maxItems: 1,
    })
    expect(convertList({ type: 'array', prefixItems: [] })).toEqual({ type: 'array', items: {} })
  })

  it('gives items of a tuple that differ only in limits the widest', () => {
    const tuple = (...prefixItems: OpenAPIV3_1.SchemaObject[]): OpenAPIV3_1.SchemaObject => ({
      type: 'array',
      prefixItems,
      items: false,
    })
    const items = (...prefixItems: OpenAPIV3_1.SchemaObject[]): unknown =>
      (downgradeSchemaV31ToV30(tuple(...prefixItems)) as { items?: unknown }).items

    expect(
      items(
        { type: 'number', minimum: -90, maximum: 90, description: 'Latitude' },
        { type: 'number', minimum: -180, maximum: 180, description: 'Longitude' },
      ),
    ).toEqual({ type: 'number', minimum: -180, maximum: 180 })
    expect(
      items(
        { type: 'string', minLength: 1, maxLength: 5 },
        { type: 'string', minLength: 2, maxLength: 3 },
      ),
    ).toEqual({ type: 'string', minLength: 1, maxLength: 5 })
    // A limit that one of them lacks, or writes as another keyword, is dropped.
    expect(
      items({ type: 'integer', minimum: 1, maximum: 9 }, { type: 'integer', exclusiveMinimum: 0 }),
    ).toEqual({ type: 'integer' })
    expect(
      items(
        { type: 'number', exclusiveMinimum: 0, exclusiveMaximum: 1 },
        { type: 'number', exclusiveMinimum: 2, exclusiveMaximum: 3 },
      ),
    ).toEqual({
      type: 'number',
      minimum: 0,
      exclusiveMinimum: true,
      maximum: 3,
      exclusiveMaximum: true,
    })
    // Numbers of another type or format become the widest too.
    expect(items({ type: 'integer', minimum: 0, description: 'Time' }, { type: 'number' })).toEqual(
      { type: 'number' },
    )
    expect(
      items({ type: 'integer', format: 'int64' }, { type: 'number', format: 'double', minimum: 0 }),
    ).toEqual({ type: 'number', format: 'double' })
    expect(items({ type: 'integer', format: 'int64' }, { type: 'integer' })).toEqual({
      type: 'integer',
      format: 'int64',
    })
    expect(
      items({ type: 'number', format: 'float', minimum: 0 }, { type: 'number', format: 'float' }),
    ).toEqual({ type: 'number', format: 'float' })
    // Strings keep only the `format`, `pattern` and encoding that they share.
    expect(
      items(
        { type: 'string', format: 'uuid', pattern: 'a', minLength: 1 },
        { type: 'string', format: 'date', pattern: 'a' },
      ),
    ).toEqual({ type: 'string', pattern: 'a' })
    expect(
      items(
        { type: 'string', format: 'base64', contentEncoding: 'base64', pattern: 'a' },
        { type: 'string', pattern: 'b' },
      ),
    ).toEqual({ type: 'string' })
    // A file stays apart, and so does anything else that differs.
    const file = { type: 'string', format: 'binary' } as const
    const id = { type: 'string', format: 'uuid' } as const
    expect(items(file, id)).toEqual({ anyOf: [file, id] })
    expect(items({ type: 'string', contentEncoding: 'binary' }, id)).toEqual({ anyOf: [file, id] })
    const step: OpenAPIV3_1.SchemaObject = { type: 'number', multipleOf: 5 }
    expect(items(step, { type: 'number' })).toEqual({ type: 'number' })
    expect(items(step, { type: 'number', maximum: 9 })).toEqual({
      anyOf: [step, { type: 'number', maximum: 9 }],
      type: 'number',
    })

    expect(items(false, { type: 'number', minimum: 1 })).toEqual({ type: 'number', minimum: 1 })

    // The result is looser, so a `not` around it is dropped.
    expect(
      downgradeSchemaV31ToV30({
        not: tuple({ type: 'number', minimum: 0 }, { type: 'number', minimum: 1 }),
      }),
    ).toEqual({})
  })

  it.each<[OpenAPIV3_1.SchemaObjectFields, OpenAPIV3_0.SchemaObject]>([
    // As ArkType emits a tuple with an optional item.
    [
      { items: false, minItems: 1 },
      { minItems: 1, maxItems: 2 },
    ],
    [{ items: false, maxItems: 1 }, { maxItems: 1 }],
    [{ items: false, maxItems: 3 }, { maxItems: 2 }],
    [{ items: true }, { items: {} }],
    [
      { items: { type: 'boolean' }, maxItems: 3 },
      {
        items: { oneOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }] },
        maxItems: 3,
      },
    ],
  ])(
    'turns a tuple beside %o into an array, bounded by its length when items is false',
    (fields, expected) => {
      expect(
        downgradeSchemaV31ToV30({
          prefixItems: [{ type: 'string' }, { type: 'number' }],
          ...fields,
        }),
      ).toEqual({ items: { oneOf: [{ type: 'string' }, { type: 'number' }] }, ...expected })
    },
  )

  it('marks binary strings with format', () => {
    expect(downgradeSchemaV31ToV30({ type: 'string', contentEncoding: 'base64' })).toEqual({
      type: 'string',
      format: 'byte',
    })
    expect(
      downgradeSchemaV31ToV30({
        type: 'string',
        contentEncoding: 'byte',
        contentMediaType: 'image/png',
      }),
    ).toEqual({ type: 'string', format: 'byte' })
    // Zod's `z.base64()` repeats the encoding as the format.
    expect(
      downgradeSchemaV31ToV30({ type: 'string', format: 'base64', contentEncoding: 'base64' }),
    ).toEqual({ type: 'string', format: 'byte' })
    expect(
      downgradeSchemaV31ToV30({ type: 'string', format: 'email', contentEncoding: 'base64' }),
    ).toEqual({ type: 'string', format: 'email' })
    expect(downgradeSchemaV31ToV30({ type: 'string', contentMediaType: 'image/png' })).toEqual({
      type: 'string',
      format: 'binary',
    })
    // An untyped one still takes every value, which `type: "string"` would narrow.
    expect(downgradeSchemaV31ToV30({ contentMediaType: 'image/png' })).toEqual({
      format: 'binary',
    })
    expect(downgradeSchemaV31ToV30({ contentEncoding: 'base64' })).toEqual({ format: 'byte' })
    expect(downgradeSchemaV31ToV30({ type: 'string', contentEncoding: 'binary' })).toEqual({
      type: 'string',
      format: 'binary',
    })
    expect(
      downgradeSchemaV31ToV30({
        type: 'string',
        format: 'binary',
        contentEncoding: 'binary',
        contentMediaType: 'image/png',
      }),
    ).toEqual({ type: 'string', format: 'binary' })
    // Text in another encoding is not raw bytes.
    expect(
      downgradeSchemaV31ToV30({
        type: 'string',
        contentEncoding: 'base64url',
        contentMediaType: 'image/png',
      }),
    ).toEqual({ type: 'string' })
    // Nor are listed values, such as the last event that TypeSpec writes for a stream.
    expect(downgradeSchemaV31ToV30({ contentMediaType: 'text/plain', const: '[done]' })).toEqual({
      type: 'string',
      enum: ['[done]'],
    })
    expect(
      downgradeSchemaV31ToV30({ type: 'string', contentMediaType: 'text/plain', enum: ['a', 'b'] }),
    ).toEqual({ type: 'string', enum: ['a', 'b'] })
    // Nor is a string of JSON, such as ArkType's `string.json`, or of a text type.
    for (const contentMediaType of ['application/json', 'text/html']) {
      expect(downgradeSchemaV31ToV30({ type: 'string', contentMediaType })).toEqual({
        type: 'string',
      })
    }
    for (const content of [{ enum: ['a'] }, { contentSchema: { type: 'object' as const } }]) {
      expect(
        downgradeSchemaV31ToV30({ contentMediaType: 'application/json', ...content }),
      ).not.toHaveProperty('format')
    }
    // TypeSpec writes a text file with no `type`.
    expect(downgradeSchemaV31ToV30({ contentMediaType: 'text/plain' })).toEqual({
      format: 'binary',
    })
    // A string with a contentSchema holds structured text, such as JSON in a server-sent event.
    expect(
      downgradeSchemaV31ToV30({
        type: 'string',
        contentMediaType: 'application/json',
        contentSchema: { type: 'object' },
      }),
    ).toEqual({ type: 'string' })
  })

  it('drops the content keywords of an untyped schema with subschemas, which hold its value', () => {
    // Itential's GoDaddy adapter marks JSON and XML bodies with their media type.
    const ref = { $ref: '#/components/schemas/Ticket' }
    expect(
      downgradeSchemaV31ToV30({
        allOf: [ref, { description: 'd' }],
        contentMediaType: 'application/json',
      }),
    ).toEqual({ description: 'd', allOf: [ref] })
    expect(downgradeSchemaV31ToV30({ ...ref, contentMediaType: 'application/xml' })).toEqual({
      allOf: [ref],
    })
    const object = { type: 'object' as const }
    for (const subschemas of [
      { anyOf: [object, { type: 'array' as const, items: {} }] },
      { oneOf: [object, { type: 'array' as const, items: {} }] },
      { properties: { a: object } },
      { items: object },
    ]) {
      expect(downgradeSchemaV31ToV30({ ...subschemas, contentEncoding: 'base64' })).toEqual(
        subschemas,
      )
    }
    expect(
      downgradeSchemaV31ToV30({ prefixItems: [object], contentMediaType: 'application/json' }),
    ).toEqual({ items: {} })
  })

  it('drops keywords that 3.0 lacks', () => {
    expect(
      downgradeSchemaV31ToV30({
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        $id: 'https://example.com/pet',
        $anchor: 'pet',
        $comment: 'c',
        $dynamicAnchor: 'node',
        $dynamicRef: '#node',
        $vocabulary: { 'https://json-schema.org/draft/2020-12/vocab/core': true },
        type: 'object',
        if: { required: ['a'] },
        then: { required: ['b'] },
        else: { required: ['c'] },
        dependentRequired: { a: ['b'] },
        dependentSchemas: { a: { required: ['b'] } },
        propertyNames: { pattern: '^[a-z]+$' },
        unevaluatedProperties: false,
        additionalProperties: { type: 'string' },
        contentSchema: { type: 'object' },
      }),
    ).toEqual({ type: 'object', additionalProperties: { type: 'string' } })
    expect(
      downgradeSchemaV31ToV30({
        type: 'array',
        contains: { type: 'string' },
        minContains: 1,
        maxContains: 2,
        unevaluatedItems: false,
      }),
    ).toEqual({ type: 'array', items: {} })
  })

  it.each<[string, unknown]>([
    ['$dynamicRef', '#node'],
    ['$ref', '#/components/schemas/Base'],
    ['additionalProperties', true],
    ['allOf', [{ properties: { id: {} } }]],
    ['anyOf', [{ properties: { id: {} } }]],
    ['dependentSchemas', { name: { properties: { id: {} } } }],
    ['else', { properties: { id: {} } }],
    ['if', { properties: { id: {} } }],
    ['oneOf', [{ properties: { id: {} } }]],
    ['patternProperties', { '^id$': {} }],
    ['then', { properties: { id: {} } }],
  ])(
    'keeps unevaluatedProperties beside %s, which evaluates properties too, out of additionalProperties',
    (key, value) => {
      expect(
        downgradeSchemaV31ToV30({
          properties: { name: { type: 'string' } },
          [key]: value,
          unevaluatedProperties: false,
        }),
      ).not.toHaveProperty('additionalProperties', false)
    },
  )

  it('drops writeOnly beside readOnly, as 3.0 forbids both', () => {
    expect(
      downgradeSchemaV31ToV30({ type: ['string', 'null'], readOnly: true, writeOnly: true }),
    ).toEqual({ type: 'string', nullable: true, readOnly: true })
    const writeOnly = { type: 'string', readOnly: false, writeOnly: true } as const
    expect(downgradeSchemaV31ToV30(writeOnly)).toEqual(writeOnly)
    const readOnly = { type: 'string', readOnly: true, writeOnly: false } as const
    expect(downgradeSchemaV31ToV30(readOnly)).toEqual(readOnly)
  })

  it('drops an empty required, which 3.0 forbids', () => {
    expect(downgradeSchemaV31ToV30({ type: 'object', required: [] })).toEqual({ type: 'object' })
    // As some write on a property by hand.
    expect(downgradeSchemaV31ToV30({ type: 'string', required: true } as any)).toEqual({
      type: 'string',
    })
  })

  it.each(['boolean', 'integer', 'number', 'object', 'string'] as const)(
    'drops items beside the type %s, for which it says nothing',
    (type) => {
      const items = { type: 'string' as const }
      expect(downgradeSchemaV31ToV30({ type, items })).toEqual({ type })
      expect(downgradeSchemaV31ToV30({ type: [type, 'null'], items })).toEqual({
        type,
        nullable: true,
      })
    },
  )

  it.each(['array', 'boolean', 'integer', 'number', 'string'] as const)(
    'drops properties and additionalProperties beside the type %s, for which they say nothing',
    (type) => {
      const both = {
        properties: { a: { type: 'string' as const } },
        additionalProperties: { type: 'string' as const },
      }
      const rest = type === 'array' ? { type, items: {} } : { type }
      expect(downgradeSchemaV31ToV30({ type, ...both })).toEqual(rest)
      expect(downgradeSchemaV31ToV30({ type: [type, 'null'], ...both })).toEqual({
        ...rest,
        nullable: true,
      })
    },
  )

  it('drops items, properties and additionalProperties beside the type null', () => {
    const rest = { items: { type: 'string' }, properties: {}, additionalProperties: false }
    expect(downgradeSchemaV31ToV30({ type: 'null', ...rest } as any)).toEqual(
      downgradeSchemaV31ToV30({ type: 'null' }),
    )
  })

  it('keeps items and properties beside an unknown type or none', () => {
    const both = { items: { type: 'string' }, properties: { a: { type: 'string' } } }
    expect(downgradeSchemaV31ToV30(both as any)).toEqual(both)
    expect(downgradeSchemaV31ToV30({ type: 'list', ...both } as any)).toEqual(both)
  })

  it.each<[object, OpenAPIV3_0.SchemaObject]>([
    [{ type: 'int' }, { type: 'integer' }],
    [
      { type: 'int', enum: [1, 2], description: 'd' },
      { type: 'integer', enum: [1, 2], description: 'd' },
    ],
    [
      { type: 'float', maximum: 5 },
      { type: 'number', maximum: 5 },
    ],
    [
      { type: 'bool', nullable: true },
      { type: 'boolean', nullable: true },
    ],
    [{ type: 'date', description: 'd' }, { description: 'd' }],
    [
      { type: 'array', items: { type: '' } },
      { type: 'array', items: {} },
    ],
    [
      { type: 'any', enum: ['a', 'b'] },
      { type: 'string', enum: ['a', 'b'] },
    ],
    // It took every value, so it still does.
    [{ not: { type: 'date' } }, {}],
    [{ not: { type: 'int' } }, {}],
  ])('replaces a type that does not exist: %j', (schema, expected) => {
    expect(downgradeSchemaV31ToV30(schema as OpenAPIV3_1.SchemaObject)).toEqual(expected)
  })

  it('keeps every keyword 3.0 shares as it is', () => {
    const schema: OpenAPIV3_1.SchemaObject = {
      title: 'Pet',
      description: 'd',
      type: 'object',
      format: 'pet',
      default: { kind: 'cat' },
      example: { kind: 'cat' },
      enum: [{ kind: 'cat' }],
      readOnly: true,
      writeOnly: false,
      deprecated: true,
      discriminator: { propertyName: 'kind' },
      externalDocs: { url: 'https://example.com' },
      xml: { name: 'pet' },
      multipleOf: 2,
      minimum: 1,
      maximum: 10,
      minLength: 1,
      maxLength: 5,
      pattern: '^a',
      minItems: 1,
      maxItems: 3,
      uniqueItems: true,
      minProperties: 1,
      maxProperties: 4,
      required: ['kind'],
      properties: { kind: { type: 'string' } },
      additionalProperties: { type: 'string' },
      allOf: [{ required: ['kind'] }],
      anyOf: [{ minProperties: 1 }],
      oneOf: [{ maxProperties: 4 }],
      not: { type: 'string' },
    }
    expect(downgradeSchemaV31ToV30(schema)).toEqual(schema)
  })

  it('keeps extensions, and turns unknown keywords, which 3.0 forbids, into extensions', () => {
    expect(
      downgradeSchemaV31ToV30({
        'type': 'string',
        'x-native-type': 'date',
        'format': 'date-time',
      }),
    ).toEqual({ 'type': 'string', 'x-native-type': 'date', 'format': 'date-time' })
    // As zod `.meta()` keys and generators' custom keywords arrive.
    expect(
      downgradeSchemaV31ToV30({
        'type': 'string',
        'label': 'Name',
        'placeholder': 'Jane',
        'x-label': 'kept',
      }),
    ).toEqual({ 'type': 'string', 'x-label': 'kept', 'x-placeholder': 'Jane' })
    expect(
      downgradeSchemaV31ToV30({
        'type': 'string',
        'label': 'Name',
        'x-label': null,
      }),
    ).toEqual({ 'type': 'string', 'x-label': null })
  })
})
