import { downgradeSchemaV31ToV30 } from '@openapi-spec/downgrader'
import type * as OpenAPIV3_1 from '@openapi-spec/types/v3.1'

import { convert } from './shared'

describe('downgradeSchemaV31ToV30', () => {
  it('turns a propertyNames enum, as Zod writes a record with enum keys, into one property per name', () => {
    const value = { type: 'number' } as const
    expect(
      downgradeSchemaV31ToV30({
        type: 'object',
        propertyNames: { type: 'string', enum: ['a', 'b', 1] },
        additionalProperties: value,
        required: ['a', 'b'],
      }),
    ).toEqual({
      type: 'object',
      properties: { a: value, b: value },
      additionalProperties: false,
      required: ['a', 'b'],
    })
    expect(downgradeSchemaV31ToV30({ propertyNames: { enum: ['a'] } })).toEqual({
      properties: { a: {} },
      additionalProperties: false,
    })
    expect(
      downgradeSchemaV31ToV30({ propertyNames: { enum: ['a'], minLength: undefined } }),
    ).toEqual({ properties: { a: {} }, additionalProperties: false })
    // Annotations change nothing, such as the `example` Meilisearch writes or the
    // `default` ElevenLabs writes, and a literal key is a const.
    expect(
      downgradeSchemaV31ToV30({
        propertyNames: {
          'enum': ['a'],
          'title': 'Key',
          'description': 'A key',
          'example': 'a',
          'examples': ['a'],
          'default': 'a',
          'deprecated': true,
          '$comment': 'c',
          'x-key': true,
        },
      }),
    ).toEqual({ properties: { a: {} }, additionalProperties: false })
    expect(
      downgradeSchemaV31ToV30({
        type: 'object',
        propertyNames: { type: 'string', const: 'a' },
        additionalProperties: value,
        required: ['a'],
      }),
    ).toEqual({
      type: 'object',
      properties: { a: value },
      additionalProperties: false,
      required: ['a'],
    })
    // Beside other keywords that name properties, or with more than an enum, it is removed.
    expect(
      downgradeSchemaV31ToV30({ propertyNames: { enum: ['a'] }, properties: { a: value } }),
    ).toEqual({ properties: { a: value } })
    expect(
      downgradeSchemaV31ToV30({
        propertyNames: { enum: ['a'] },
        patternProperties: { '^a$': value },
      }),
    ).toEqual({ additionalProperties: true })
    expect(
      downgradeSchemaV31ToV30({ propertyNames: { enum: ['a'] }, unevaluatedProperties: false }),
    ).toEqual({ additionalProperties: false })
    expect(
      downgradeSchemaV31ToV30({ propertyNames: { enum: ['a'] }, additionalProperties: false }),
    ).toEqual({ additionalProperties: false })
    expect(downgradeSchemaV31ToV30({ propertyNames: { enum: ['a'], minLength: 2 } })).toEqual({})
    expect(downgradeSchemaV31ToV30({ propertyNames: { enum: ['a'], type: 'number' } })).toEqual({})
    expect(downgradeSchemaV31ToV30({ propertyNames: { enum: ['a', 'b'], const: 'a' } })).toEqual({})
    // As Zod writes a record keyed by a union of literals, also a nested one.
    expect(
      downgradeSchemaV31ToV30({
        type: 'object',
        propertyNames: {
          description: 'key',
          anyOf: [
            { type: 'string', const: 'a' },
            { anyOf: [{ enum: ['b', 'a'] }, { const: 'c' }] },
          ],
        },
        additionalProperties: value,
        required: ['a', 'b', 'c'],
      }),
    ).toEqual({
      type: 'object',
      properties: { a: value, b: value, c: value },
      additionalProperties: false,
      required: ['a', 'b', 'c'],
    })
    for (const propertyNames of [
      { anyOf: [{ const: 'a' }, { type: 'string' }] },
      { anyOf: [{ const: 'a' }, { const: 'b' }], enum: ['a'] },
      { anyOf: [{ const: 'a' }], maxLength: 1 },
    ] satisfies OpenAPIV3_1.SchemaObject[]) {
      expect(downgradeSchemaV31ToV30({ propertyNames })).toEqual({})
    }
    // Converted exactly, it keeps an enclosing oneOf.
    expect(
      downgradeSchemaV31ToV30({
        oneOf: [
          { type: 'object', propertyNames: { enum: ['a'] }, additionalProperties: value },
          {},
        ],
      }),
    ).toEqual({
      oneOf: [{ type: 'object', properties: { a: value }, additionalProperties: false }, {}],
    })
  })

  it('closes a record with listed keys whose values are never, as Zod writes z.partialRecord(z.enum(["a"]), z.never())', () => {
    expect(
      downgradeSchemaV31ToV30({
        type: 'object',
        propertyNames: { type: 'string', enum: ['a'] },
        additionalProperties: { not: {} },
      }),
    ).toEqual({ type: 'object', additionalProperties: false })
  })

  it('follows a propertyNames $ref through one $ref only', () => {
    const r = '#/components/schemas/'
    const schemas = convert({
      components: {
        schemas: {
          Lang: { type: 'string', enum: ['en', 'fr'] },
          Alias: { $ref: `${r}Lang`, description: 'A language' },
          // The enum beside it allows only "en".
          English: { $ref: `${r}Lang`, enum: ['en'] },
          ByAlias: {
            type: 'object',
            propertyNames: { $ref: `${r}Alias` },
            additionalProperties: { type: 'string' },
          },
          NotEnglish: { not: { type: 'object', propertyNames: { $ref: `${r}English` } } },
        },
      },
    }).components?.schemas
    // A target that is a $ref again holds no names, so the record loses them.
    expect(schemas?.ByAlias).toEqual({ type: 'object', additionalProperties: { type: 'string' } })
    expect(schemas?.NotEnglish).toEqual({})
  })

  it('turns a propertyNames $ref to an enum, as Zod writes a record keyed by a reusable enum, into one property per name', () => {
    const value = { type: 'number' } as const
    const Lang = { type: 'string' as const, enum: ['en', 'fr'], title: 'Lang' }
    const names = {
      type: 'object',
      properties: { en: value, fr: value },
      additionalProperties: false,
    } as const
    expect(
      convert({
        components: {
          schemas: {
            Lang,
            Names: {
              type: 'object',
              propertyNames: { $ref: '#/components/schemas/Lang' },
              additionalProperties: value,
            },
          },
        },
      }).components?.schemas,
    ).toEqual({ Lang, Names: names })
    expect(
      downgradeSchemaV31ToV30({
        $defs: { Lang },
        oneOf: [
          { type: 'object', propertyNames: { $ref: '#/$defs/Lang' }, additionalProperties: value },
          { type: 'string' },
        ],
      }),
    ).toEqual({ oneOf: [names, { type: 'string' }] })
    // A target that is not only an enum, or a $ref with more beside it, is removed as before.
    expect(
      downgradeSchemaV31ToV30({
        $defs: { Short: { type: 'string', maxLength: 2 } },
        propertyNames: { $ref: '#/$defs/Short' },
      }),
    ).toEqual({})
    expect(
      downgradeSchemaV31ToV30({
        $defs: { Lang },
        propertyNames: { $ref: '#/$defs/Lang', maxLength: 1 },
      }),
    ).toEqual({})
    expect(
      downgradeSchemaV31ToV30({
        $defs: { Lang },
        propertyNames: { $ref: '#/$defs/Lang', minLength: undefined },
      }),
    ).toEqual({ properties: { en: {}, fr: {} }, additionalProperties: false })
    // A described use, as Zod writes for `z.record(Lang.describe('...'), ...)`, drops the description.
    expect(
      downgradeSchemaV31ToV30({
        $defs: { Lang },
        propertyNames: {
          $ref: '#/$defs/Lang',
          title: 'Key',
          description: 'A key',
          examples: ['en'],
          $comment: 'c',
        },
      }),
    ).toEqual({ properties: { en: {}, fr: {} }, additionalProperties: false })
  })

  it('closes an object whose additionalProperties match nothing', () => {
    // As Zod and Valibot write a record of `never`.
    expect(
      downgradeSchemaV31ToV30({
        type: 'object',
        propertyNames: { type: 'string' },
        additionalProperties: { not: {} },
      }),
    ).toEqual({ type: 'object', additionalProperties: false })
  })

  it('turns unevaluatedProperties into additionalProperties where nothing else evaluates properties', () => {
    const properties = { name: { type: 'string' } } as const
    expect(
      downgradeSchemaV31ToV30({ type: 'object', properties, unevaluatedProperties: false }),
    ).toEqual({ type: 'object', properties, additionalProperties: false })
    expect(
      downgradeSchemaV31ToV30({ properties, unevaluatedProperties: { type: ['integer', 'null'] } }),
    ).toEqual({ properties, additionalProperties: { type: 'integer', nullable: true } })
    // A schema that rejects every value closes the object the way code generators read.
    expect(downgradeSchemaV31ToV30({ properties, unevaluatedProperties: { not: {} } })).toEqual({
      properties,
      additionalProperties: false,
    })
    expect(downgradeSchemaV31ToV30({ properties, unevaluatedProperties: { not: true } })).toEqual({
      properties,
      additionalProperties: false,
    })
    expect(
      downgradeSchemaV31ToV30({ properties, unevaluatedProperties: { not: { type: 'string' } } }),
    ).toEqual({ properties, additionalProperties: { not: { type: 'string' } } })
    // The variants of a closed union stay exclusive.
    expect(
      downgradeSchemaV31ToV30({
        oneOf: [
          { properties, unevaluatedProperties: false },
          { properties: { id: { type: 'integer' } }, unevaluatedProperties: false },
        ],
      }),
    ).toEqual({
      oneOf: [
        { properties, additionalProperties: false },
        { properties: { id: { type: 'integer' } }, additionalProperties: false },
      ],
    })
    // Beside allOf it also sees the properties allOf evaluates, which 3.0 cannot express.
    expect(
      downgradeSchemaV31ToV30({
        allOf: [{ $ref: '#/components/schemas/Base' }],
        properties,
        unevaluatedProperties: false,
      }),
    ).toEqual({ allOf: [{ $ref: '#/components/schemas/Base' }], properties })
  })

  it('makes additionalProperties beside patternProperties true, which allows what patternProperties did', () => {
    const patternProperties = { '^x-': { type: 'string' } } as const
    // As Zod writes a loose record, and Effect a record with number keys.
    for (const additionalProperties of [undefined, true, {}] as const) {
      expect(
        downgradeSchemaV31ToV30({ type: 'object', patternProperties, additionalProperties }),
      ).toEqual({ type: 'object', additionalProperties: true })
    }
    expect(
      downgradeSchemaV31ToV30({ properties: { a: { type: 'string' } }, patternProperties }),
    ).toEqual({ properties: { a: { type: 'string' } }, additionalProperties: true })
  })

  it('keeps the value type of patternProperties that matches every name', () => {
    // As TypeBox writes a record, from 1.4.13 on and before.
    for (const pattern of ['^[\\s\\S]*$', '^.*$', '^(.*)$', '.*', '^.*', '']) {
      for (const additionalProperties of [undefined, true, { type: 'number' }] as const) {
        expect(
          downgradeSchemaV31ToV30({
            type: 'object',
            patternProperties: { [pattern]: { type: ['string', 'null'] } },
            additionalProperties,
          }),
          pattern,
        ).toEqual({ type: 'object', additionalProperties: { type: 'string', nullable: true } })
      }
    }
    // As ArkType writes one beside another pattern.
    expect(
      downgradeSchemaV31ToV30({
        patternProperties: { '^x-': { type: 'string' }, '': { type: ['string', 'null'] } },
      }),
    ).toEqual({ additionalProperties: { type: 'string', nullable: true } })
    // Others miss a name, such as one with a line break.
    for (const patternProperties of [
      { '^.+$': { type: 'string' } },
      { '^a.*$': { type: 'string' } },
      { '^a[\\s\\S]*$': { type: 'string' } },
      { '^.*_id$': { type: 'string' } },
      { '^$': { type: 'string' } },
      { '^.*$': { type: 'string' }, '^a': { minLength: 1 } },
    ] as const) {
      expect(downgradeSchemaV31ToV30({ patternProperties })).toEqual({ additionalProperties: true })
    }
  })

  it('keeps the value types of patternProperties that allows no other names', () => {
    const closed = (patternProperties: Record<string, OpenAPIV3_1.SchemaObject>): unknown =>
      downgradeSchemaV31ToV30({ type: 'object', patternProperties, additionalProperties: false })
    // As schemars writes a map with integer keys.
    expect(closed({ '^\\d+$': { type: ['string', 'null'] } })).toEqual({
      type: 'object',
      additionalProperties: { type: 'string', nullable: true },
    })
    expect(closed({ '^a': { type: 'string' }, '^b': { type: 'number' } })).toEqual({
      type: 'object',
      additionalProperties: { oneOf: [{ type: 'string' }, { type: 'number' }] },
    })
    expect(closed({ '^a': { type: 'string' }, '^b': { type: 'string' } })).toEqual({
      type: 'object',
      additionalProperties: { type: 'string' },
    })
    expect(closed({ '^a': true })).toEqual({ type: 'object', additionalProperties: true })
    expect(closed({})).toEqual({ type: 'object', additionalProperties: false })
    expect(closed({ '^a': false })).toEqual({ type: 'object', additionalProperties: false })
    // The names are still lost, so it is not negated.
    expect(
      downgradeSchemaV31ToV30({
        not: { patternProperties: { '^a': { type: 'string' } }, additionalProperties: false },
      }),
    ).toEqual({})
  })

  it('keeps the value types of patternProperties beside a schema for the other names', () => {
    const mixed = (
      additionalProperties: OpenAPIV3_1.SchemaObject,
      value: OpenAPIV3_1.SchemaObject = { type: 'string' },
    ): unknown =>
      downgradeSchemaV31ToV30({
        type: 'object',
        patternProperties: { '^x-': value },
        additionalProperties,
      })
    expect(mixed({ type: 'string' })).toEqual({
      type: 'object',
      additionalProperties: { type: 'string' },
    })
    expect(mixed({ type: 'number' })).toEqual({
      type: 'object',
      additionalProperties: { oneOf: [{ type: 'string' }, { type: 'number' }] },
    })
    expect(mixed({ type: 'string' }, {})).toEqual({ type: 'object', additionalProperties: true })
  })

  it('turns boolean subschemas into objects, except additionalProperties', () => {
    expect(
      downgradeSchemaV31ToV30({
        properties: { any: true, none: false },
        additionalProperties: false,
        not: true,
      }),
    ).toEqual({ properties: { any: {}, none: { not: {} } }, additionalProperties: false, not: {} })
  })
})
