import { downgradeSchemaV31ToV30, downgradeSpecV31ToV30 } from '@openapi-spec/downgrader'
import type * as OpenAPIV3_1 from '@openapi-spec/types/v3.1'

import { convert, onlyNull } from './shared'

describe('downgradeSchemaV31ToV30', () => {
  it('turns const into a single-value enum', () => {
    expect(downgradeSchemaV31ToV30({ type: 'string', const: 'a' })).toEqual({
      type: 'string',
      enum: ['a'],
    })
    expect(downgradeSchemaV31ToV30({ const: null })).toEqual({
      type: 'boolean',
      nullable: true,
      enum: [null],
    })
  })

  it('leaves the format out of a string const, as ArkType 2 writes the nil UUID in string.uuid | number', () => {
    const nil = '00000000-0000-0000-0000-000000000000'
    expect(
      downgradeSchemaV31ToV30({
        anyOf: [{ type: 'number' }, { type: 'string', format: 'uuid', const: nil }],
      }),
    ).toStrictEqual({ oneOf: [{ type: 'number' }, { type: 'string', enum: [nil] }] })
    expect(
      downgradeSchemaV31ToV30({ type: 'string', contentEncoding: 'base64', const: 'YQ==' }),
    ).toStrictEqual({ type: 'string', enum: ['YQ=='] })
    expect(downgradeSchemaV31ToV30({ type: 'integer', format: 'int64', const: 1 })).toStrictEqual({
      type: 'integer',
      format: 'int64',
      enum: [1],
    })
  })

  it('turns an enum of whole numbers into one of integers', () => {
    // As Zod writes `z.literal(5)` and a numeric TypeScript enum.
    expect(downgradeSchemaV31ToV30({ type: 'number', const: 5 })).toEqual({
      type: 'integer',
      enum: [5],
    })
    expect(
      downgradeSchemaV31ToV30({
        anyOf: [{ type: 'number', enum: [-1, 0], default: 0 }, { type: 'null' }],
      }),
    ).toEqual({ type: 'integer', nullable: true, enum: [-1, 0, null], default: 0 })
    expect(
      downgradeSchemaV31ToV30({
        anyOf: [
          { type: 'string', const: 'a' },
          { type: 'number', const: 1 },
          { type: 'number', const: 2 },
        ],
      }),
    ).toEqual({
      oneOf: [
        { type: 'string', enum: ['a'] },
        { type: 'integer', enum: [1, 2] },
      ],
    })
    // Zod's `z.literal(1).nullable().or(z.string())`.
    expect(
      downgradeSchemaV31ToV30({
        anyOf: [{ anyOf: [{ type: 'number', const: 1 }, { type: 'null' }] }, { type: 'string' }],
      }),
    ).toEqual({
      oneOf: [
        { type: 'integer', enum: [1] },
        { type: 'string' },
        { type: 'boolean', nullable: true, enum: [null] },
      ],
    })
    // The branch of a branch that took null is a copy too.
    expect(
      downgradeSchemaV31ToV30({
        anyOf: [
          {
            type: 'number',
            anyOf: [
              { type: 'number', default: 'x' },
              { type: 'number', minimum: 1 },
            ],
          },
          { type: 'number', minimum: 2 },
          { type: 'null' },
        ],
      }),
    ).toEqual({
      type: 'number',
      nullable: true,
      anyOf: [
        {
          type: 'number',
          nullable: true,
          anyOf: [
            { type: 'number', nullable: true },
            { type: 'number', minimum: 1 },
          ],
        },
        { type: 'number', minimum: 2 },
      ],
    })
    // The union still becomes one of numbers.
    expect(
      downgradeSchemaV31ToV30({
        anyOf: [
          { type: 'number', minimum: 1 },
          { type: 'number', const: -1 },
        ],
      }),
    ).toEqual({
      type: 'number',
      anyOf: [
        { type: 'number', minimum: 1 },
        { type: 'integer', enum: [-1] },
      ],
    })
    const kept: OpenAPIV3_1.SchemaObject[] = [
      { type: 'number', enum: [1, 1.5] },
      { type: 'number', enum: [2 ** 31] },
      { type: 'number', format: 'double', enum: [1] },
    ]
    for (const schema of kept) {
      expect(downgradeSchemaV31ToV30(schema)).toEqual(schema)
    }
  })

  it('writes a const that is an object or a list by its properties or items', () => {
    const context = { '@vocab': 'https://example.com', 'ids': [1, 2], 'none': {}, 'empty': [] }
    expect(
      downgradeSchemaV31ToV30({ title: 'Context', const: { ...context, unset: undefined } }),
    ).toEqual({
      title: 'Context',
      type: 'object',
      properties: {
        '@vocab': { type: 'string', enum: ['https://example.com'] },
        'ids': {
          type: 'array',
          items: { type: 'integer', enum: [1, 2] },
          minItems: 2,
          maxItems: 2,
        },
        'none': { type: 'object', properties: {}, additionalProperties: false },
        'empty': { type: 'array', items: {}, minItems: 0, maxItems: 0 },
      },
      required: ['@vocab', 'ids', 'none', 'empty'],
      additionalProperties: false,
    })
    // The list lost the order of its items, so it takes more, and one item has none.
    expect(downgradeSchemaV31ToV30({ not: { type: 'array', const: ['a', 'b'] } })).toEqual({})
    expect(downgradeSchemaV31ToV30({ not: { type: 'array', const: ['a'] } })).toEqual({
      not: { type: 'array', items: { type: 'string', enum: ['a'] }, minItems: 1, maxItems: 1 },
    })
    // Beside another type or keyword, which can rule it out, it stays a value.
    expect(downgradeSchemaV31ToV30({ type: ['object', 'null'], const: { a: 1 } })).toEqual({
      type: 'object',
      nullable: true,
      enum: [{ a: 1 }, null],
    })
    expect(downgradeSchemaV31ToV30({ type: 'array', const: { a: 1 } })).toEqual({
      type: 'array',
      items: {},
    })
    expect(downgradeSchemaV31ToV30({ type: 'object', const: [1] })).toEqual({
      type: 'array',
      items: {},
      enum: [[1]],
    })
    expect(downgradeSchemaV31ToV30({ const: [1], minItems: 1 })).toEqual({
      type: 'array',
      items: {},
      minItems: 1,
      enum: [[1]],
    })
    expect(downgradeSchemaV31ToV30({ const: { a: 1 }, additionalProperties: false })).toEqual({
      type: 'object',
      additionalProperties: false,
      enum: [{ a: 1 }],
    })
  })

  it('writes an enum of objects as a union of them', () => {
    const literal = (code: number) => ({
      type: 'object',
      properties: { code: { type: 'integer', enum: [code] } },
      required: ['code'],
      additionalProperties: false,
    })
    expect(
      downgradeSchemaV31ToV30({ title: 'Error', enum: [{ code: 1000 }, { code: 1001 }] }),
    ).toEqual({ title: 'Error', anyOf: [literal(1000), literal(1001)] })
    expect(downgradeSchemaV31ToV30({ type: 'object', enum: [{ code: 1000 }] })).toEqual(
      literal(1000),
    )
    // Beside another keyword or value it stays, as null in it makes no object.
    expect(downgradeSchemaV31ToV30({ enum: [{ code: 1000 }], minProperties: 1 })).toEqual({
      type: 'object',
      minProperties: 1,
      enum: [{ code: 1000 }],
    })
    expect(downgradeSchemaV31ToV30({ enum: [{ code: 1000 }, null] })).toEqual({
      type: 'object',
      nullable: true,
      enum: [{ code: 1000 }, null],
    })
  })

  it('types a const with no type after its value', () => {
    expect(downgradeSchemaV31ToV30({ const: true })).toEqual({ type: 'boolean', enum: [true] })
    expect(downgradeSchemaV31ToV30({ const: 'a' })).toEqual({ type: 'string', enum: ['a'] })
    expect(downgradeSchemaV31ToV30({ const: 1 })).toEqual({ type: 'integer', enum: [1] })
    expect(downgradeSchemaV31ToV30({ const: 1.5 })).toEqual({ type: 'number', enum: [1.5] })
    expect(Object.keys(downgradeSchemaV31ToV30({ description: 'd', const: true }))).toEqual([
      'description',
      'type',
      'enum',
    ])
    // A 3.0-style nullable means nothing in 3.1, so null stays out.
    expect(downgradeSchemaV31ToV30({ const: 'a', nullable: true })).toEqual({
      type: 'string',
      enum: ['a'],
    })
    // A Date, as js-yaml loads one, is a string in JSON.
    expect(downgradeSchemaV31ToV30({ const: new Date(0) })).toEqual({
      type: 'string',
      enum: [new Date(0)],
    })
  })

  it('merges a union of documented consts into one enum, as Discord and OpenSearch write it', () => {
    expect(
      downgradeSchemaV31ToV30({
        type: 'integer',
        description: 'Level',
        oneOf: [
          { const: 0, title: 'Low', description: 'Can wait' },
          { const: 1, title: 'Selfish', description: 'Level' },
        ],
      }),
    ).toStrictEqual({
      'type': 'integer',
      'description': 'Level',
      'enum': [0, 1],
      'x-enum-varnames': ['Low', 'Selfish'],
      'x-enum-descriptions': ['Can wait', ''],
    })
    expect(
      downgradeSchemaV31ToV30({
        oneOf: [{ const: 'a', title: 'A' }, { const: 'b', title: 'B' }, { type: 'null' }],
      }),
    ).toStrictEqual({
      'type': 'string',
      'enum': ['a', 'b', null],
      'nullable': true,
      'x-enum-varnames': ['A', 'B'],
    })
    // A title that repeats the one of the union names no value.
    expect(
      downgradeSchemaV31ToV30({
        title: 'T',
        oneOf: [
          { const: 'a', title: 'T', description: 'A' },
          { const: 'b', title: 'T' },
        ],
      }),
    ).toStrictEqual({
      'title': 'T',
      'type': 'string',
      'enum': ['a', 'b'],
      'x-enum-descriptions': ['A', ''],
    })
    // schemars writes the values with no description as one enum.
    expect(
      downgradeSchemaV31ToV30({
        oneOf: [
          { type: 'string', enum: ['a', 'b'] },
          { const: 'c', description: 'C' },
        ],
      }),
    ).toStrictEqual({
      'type': 'string',
      'enum': ['a', 'b', 'c'],
      'x-enum-descriptions': ['', '', 'C'],
    })
    // Titles that cannot name every value in code describe it.
    for (const title of [
      'Very high',
      'very High',
      'Low',
      'None',
      'True',
      'Self',
      'class',
      undefined,
    ]) {
      expect(
        downgradeSchemaV31ToV30({
          anyOf: [
            { const: 0, title: 'Low' },
            { const: 1, title },
          ],
        }),
      ).toStrictEqual({
        'type': 'integer',
        'enum': [0, 1],
        'x-enum-descriptions': ['Low', title ?? ''],
      })
    }
    expect(
      downgradeSchemaV31ToV30({
        'x-enum-varnames': ['First', 'Second'],
        'oneOf': [
          { const: 'a', title: 'A' },
          { const: 'b', title: 'B' },
        ],
      }),
    ).toStrictEqual({
      'type': 'string',
      'enum': ['a', 'b'],
      'x-enum-varnames': ['First', 'Second'],
    })
    const malformed = {
      oneOf: [
        { const: 'a', title: ['A'] },
        { const: 'b', title: 'B' },
      ],
    }
    expect(
      downgradeSchemaV31ToV30(malformed as unknown as OpenAPIV3_1.SchemaObject),
    ).not.toHaveProperty('x-enum-varnames')
    // An enum of several values documents each of them, and the first of two
    // equal values counts.
    expect(
      downgradeSchemaV31ToV30({
        anyOf: [
          { type: 'string', enum: ['a', 'b'], description: 'AB' },
          { type: 'string', enum: ['b', 'c'], title: 'BC' },
        ],
      }),
    ).toStrictEqual({
      'type': 'string',
      'enum': ['a', 'b', 'c'],
      'x-enum-descriptions': ['AB', 'AB', 'BC'],
    })
    // A `oneOf` rejects the value that both hold.
    expect(
      downgradeSchemaV31ToV30({
        oneOf: [{ const: 'a', description: 'A' }, { const: 'a' }, { const: 'b' }],
      }),
    ).toHaveProperty('oneOf')
    // OpenAI writes a `default` in each.
    expect(
      downgradeSchemaV31ToV30({
        anyOf: [
          { 'const': 'a', 'default': 'a', 'x-stainless-const': true },
          { const: 'b', deprecated: true },
          { type: 'null' },
        ],
      }),
    ).toStrictEqual({ type: 'string', enum: ['a', 'b', null], nullable: true })
    // A value that stays in a branch of its own would shift the descriptions.
    expect(
      downgradeSchemaV31ToV30({ anyOf: [{ const: 'a', description: 'A' }, { const: 1 }] }),
    ).toEqual({
      oneOf: [
        { type: 'string', enum: ['a'], description: 'A' },
        { type: 'integer', enum: [1] },
      ],
    })
    const anyOf: OpenAPIV3_1.SchemaObject[] = [
      { type: 'string', enum: ['a'], description: 'A' },
      { type: 'string', enum: ['b'] },
      { type: 'number' },
    ]
    expect(downgradeSchemaV31ToV30({ anyOf })).toEqual({ anyOf })
  })

  it('keeps a nullable union of consts that leaves out null from adding it to the union around it', () => {
    const branch: OpenAPIV3_1.SchemaObject = {
      type: ['string', 'null'],
      anyOf: [{ const: 'a' }, { const: 'b' }],
    }
    // Null would match both branches of the outer union.
    expect(
      downgradeSchemaV31ToV30({
        oneOf: [{ anyOf: [branch, { type: 'number' }] }, { type: 'null' }],
      }),
    ).toEqual({
      oneOf: [{ type: 'string', nullable: true, enum: ['a', 'b'] }, { type: 'number' }, onlyNull],
    })
  })

  it('merges a union of consts into one enum, as Zod writes a union of literals', () => {
    expect(downgradeSchemaV31ToV30({ anyOf: [{ const: 'a' }, { const: 'b' }] })).toEqual({
      type: 'string',
      enum: ['a', 'b'],
    })
    // Zod nests a union for each `.or()`, and GrowthBook types each `const`.
    const ab: OpenAPIV3_1.SchemaObject = { anyOf: [{ const: 'a' }, { const: 'b' }] }
    expect(
      downgradeSchemaV31ToV30({ description: 'D', anyOf: [ab, { type: 'string', const: 'c' }] }),
    ).toEqual({ description: 'D', type: 'string', enum: ['a', 'b', 'c'] })
    // GitHub writes a `oneOf`, and an `anyOf` may repeat a value.
    expect(
      downgradeSchemaV31ToV30({ oneOf: [{ const: 1 }, { const: 2 }, { enum: [3, 4] }] }),
    ).toEqual({ type: 'integer', enum: [1, 2, 3, 4] })
    expect(downgradeSchemaV31ToV30({ anyOf: [{ enum: ['a', 'b'] }, { const: 'b' }] })).toEqual({
      type: 'string',
      enum: ['a', 'b'],
    })
    // ArkType writes a nullable union of literals with null beside the `const`s.
    expect(
      downgradeSchemaV31ToV30({ anyOf: [{ const: 'a' }, { const: 'b' }, { type: 'null' }] }),
    ).toEqual({ type: 'string', enum: ['a', 'b', null], nullable: true })
    expect(
      downgradeSchemaV31ToV30({ oneOf: [{ type: 'null' }, { const: 'a' }, { const: 'b' }] }),
    ).toEqual({ type: 'string', enum: ['a', 'b', null], nullable: true })
    // Beside other types, as Zod writes `'a' | 'b' | number`, the enums of each
    // type become one, and a union of scalars then becomes a `oneOf`.
    expect(
      downgradeSchemaV31ToV30({
        anyOf: [{ type: 'string', const: 'a' }, { type: 'string', const: 'b' }, { type: 'number' }],
      }),
    ).toEqual({ oneOf: [{ type: 'string', enum: ['a', 'b'] }, { type: 'number' }] })
    expect(
      downgradeSchemaV31ToV30({
        anyOf: [{ anyOf: [{ const: 'a' }, { const: 1 }, { const: 'b' }] }, { type: 'null' }],
      }),
    ).toEqual({
      oneOf: [{ type: 'string', enum: ['a', 'b'] }, { type: 'integer', enum: [1] }, onlyNull],
    })
    // utoipa writes the unit variants of a Rust enum beside its other variants.
    expect(
      downgradeSchemaV31ToV30({
        oneOf: [
          { type: 'string', enum: ['pending'] },
          { type: 'object', required: ['failed'] },
          { type: 'string', enum: ['done'] },
        ],
      }),
    ).toEqual({
      oneOf: [
        { type: 'string', enum: ['pending', 'done'] },
        { type: 'object', required: ['failed'] },
      ],
    })
    // A branch with another keyword stays, unless the schema around it holds
    // that keyword with the same value, as ArkType writes a described union.
    expect(
      downgradeSchemaV31ToV30({
        description: 'D',
        anyOf: [
          { const: 'a', description: 'D' },
          { const: 1 },
          { const: 'b', description: 'D' },
          { const: 'c', title: 'C' },
        ],
      }),
    ).toEqual({
      description: 'D',
      anyOf: [
        { type: 'string', enum: ['a', 'b'] },
        { type: 'integer', enum: [1] },
        { title: 'C', type: 'string', enum: ['c'] },
      ],
    })
    // An enum with another keyword, or with no `type`, stays.
    expect(
      downgradeSchemaV31ToV30({
        anyOf: [{ const: 'a' }, { const: 'b', minLength: 1 }, { const: 'c' }, { type: 'null' }],
      }),
    ).toEqual({
      anyOf: [
        { type: 'string', enum: ['a', 'c'] },
        { minLength: 1, type: 'string', enum: ['b'] },
        onlyNull,
      ],
      type: 'string',
      nullable: true,
    })
    // One with null stays too, since the `nullable` of the union does not reach it.
    const nullable: OpenAPIV3_1.SchemaObject = { type: ['string', 'null'], enum: ['a', null] }
    expect(
      downgradeSchemaV31ToV30({
        type: ['string', 'null'],
        minLength: 1,
        oneOf: [nullable, { const: 'b' }, { type: 'number' }],
      }),
    ).toMatchObject({
      nullable: true,
      oneOf: [
        { type: 'string', nullable: true, enum: ['a', null] },
        { type: 'string', enum: ['b'] },
        { type: 'number' },
      ],
    })
    // A branch stays as written when no other enum shares its `type`.
    const described: OpenAPIV3_1.SchemaObject = { type: 'string', enum: ['a'], description: 'D' }
    expect(
      downgradeSchemaV31ToV30({ description: 'D', anyOf: [described, { type: 'boolean' }] }),
    ).toEqual({ description: 'D', oneOf: [described, { type: 'boolean' }] })
    expect(
      downgradeSchemaV31ToV30({ anyOf: [{ const: 'a' }, { const: 1 }, { const: 'a' }] }),
    ).toEqual({
      oneOf: [
        { type: 'string', enum: ['a'] },
        { type: 'integer', enum: [1] },
      ],
    })
    // A `oneOf` rejects a value two branches share, and an `enum` beside the
    // union, or another `type`, matches only some of its values.
    const kept: [OpenAPIV3_1.SchemaObject, string][] = [
      [{ oneOf: [{ const: 'a' }, { enum: ['a', 'b'] }] }, 'oneOf'],
      [{ enum: ['a', 'c'], anyOf: [{ const: 'a' }, { const: 'b' }] }, 'anyOf'],
      [{ type: 'number', anyOf: [{ const: 1 }, { const: 2 }] }, 'anyOf'],
    ]
    for (const [schema, key] of kept) {
      expect(downgradeSchemaV31ToV30(schema)).toHaveProperty(key)
    }
    expect(
      downgradeSchemaV31ToV30({ oneOf: [{ const: 'a' }, { const: 1 }, { const: 'a' }] }),
    ).toEqual({
      oneOf: [
        { type: 'string', enum: ['a'] },
        { type: 'integer', enum: [1] },
        { type: 'string', enum: ['a'] },
      ],
    })
  })

  it('gives null its own branch inside a nullable schema, as one enum would reject null', () => {
    const schema = {
      type: 'string',
      nullable: true,
      anyOf: [
        { type: 'string', nullable: true, enum: ['a', null] },
        { type: 'string', nullable: true, enum: ['b', null] },
        { type: 'string', pattern: '^x' },
      ],
    }
    expect(downgradeSchemaV31ToV30(schema as OpenAPIV3_1.SchemaObject)).toEqual({
      type: 'string',
      nullable: true,
      anyOf: [
        { type: 'string', enum: ['a', 'b'] },
        { type: 'string', pattern: '^x' },
        { type: 'boolean', nullable: true, enum: [null] },
      ],
    })
  })

  it('keeps a oneOf of literals that share a value whatever the order of its keys', () => {
    // Equal lists match both branches, which the oneOf rejects.
    const lists = { oneOf: [{ enum: [[{ a: 1, b: 2 }]] }, { enum: [[{ b: 2, a: 1 }]] }] }
    expect(downgradeSchemaV31ToV30({ not: lists })).toEqual({
      not: {
        oneOf: [
          { type: 'array', items: {}, enum: [[{ a: 1, b: 2 }]] },
          { type: 'array', items: {}, enum: [[{ b: 2, a: 1 }]] },
        ],
      },
    })
    // Also beside literals of other types.
    expect(downgradeSchemaV31ToV30({ not: { oneOf: [...lists.oneOf, { const: 'x' }] } })).toEqual({
      not: {
        oneOf: [
          { type: 'array', items: {}, enum: [[{ a: 1, b: 2 }]] },
          { type: 'array', items: {}, enum: [[{ b: 2, a: 1 }]] },
          { type: 'string', enum: ['x'] },
        ],
      },
    })
    // Null, which is no list, merges.
    expect(
      downgradeSchemaV31ToV30({ oneOf: [{ type: 'string', enum: ['a', null] }, { const: 'b' }] }),
    ).toEqual({ type: 'string', enum: ['a', null, 'b'] })
  })

  it('merges literals whose other keywords repeat those around them, but no objects', () => {
    const closed = { additionalProperties: false } as const
    const literal = (a: number) => ({ type: 'object', enum: [{ a }], ...closed }) as const
    expect(
      downgradeSchemaV31ToV30({
        type: 'object',
        ...closed,
        anyOf: [
          { const: { a: 1 }, ...closed },
          { const: { a: 2 }, ...closed },
        ],
      }),
    ).toEqual({ type: 'object', ...closed, anyOf: [literal(1), literal(2)] })
    expect(
      downgradeSchemaV31ToV30({
        type: 'string',
        minProperties: 1,
        description: 'd',
        anyOf: [
          { const: 'x', description: 'd' },
          { const: 'y', description: 'd' },
        ],
      }),
    ).toEqual({
      type: 'string',
      minProperties: 1,
      description: 'd',
      enum: ['x', 'y'],
    })
  })

  it('splits an enum by the types beside it, as OpenAPI Generator cannot write one beside a union', () => {
    const [text, number] = [
      { type: 'string', enum: ['a'] },
      { type: 'number', enum: [1, 1.5] },
    ]
    expect(
      downgradeSchemaV31ToV30({ type: ['string', 'number'], enum: ['a', 1, 1.5, true] }),
    ).toEqual({ oneOf: [text, number] })
    expect(
      downgradeSchemaV31ToV30({ type: ['string', 'number', 'null'], enum: ['a', 1, 1.5, null] }),
    ).toEqual({ oneOf: [text, number, { type: 'boolean', nullable: true, enum: [null] }] })
    // A type with no value goes, as Micronaut writes an enum that may be an object.
    expect(downgradeSchemaV31ToV30({ type: ['string', 'object'], enum: ['a'] })).toEqual(text)
    expect(downgradeSchemaV31ToV30({ type: ['string', 'number'], enum: [true] })).toEqual({
      not: {},
    })
  })

  it('drops a default of another type, which 3.0 forbids, as Elysia writes an array of files', () => {
    const files = { type: 'array', items: { type: 'string', format: 'binary' } } as const
    expect(downgradeSchemaV31ToV30({ ...files, default: 'Files' })).toEqual(files)
    expect(downgradeSchemaV31ToV30({ type: 'string', default: null })).toEqual({ type: 'string' })
    // Also when the type comes from a union.
    expect(
      downgradeSchemaV31ToV30({ anyOf: [{ type: 'string' }, { type: 'null' }], default: 1 }),
    ).toEqual({ type: 'string', nullable: true })
    const kept: OpenAPIV3_1.SchemaObject[] = [
      { type: 'number', default: 1 },
      { oneOf: [{ type: 'string' }, { type: 'number' }], default: 'a' },
    ]
    for (const schema of kept) {
      expect(downgradeSchemaV31ToV30(schema)).toEqual(schema)
    }
    expect(downgradeSchemaV31ToV30({ type: ['string', 'null'], default: null })).toEqual({
      type: 'string',
      nullable: true,
      default: null,
    })
  })

  it('drops a default that the enum beside it lacks, which NSwag and the Java client do not compile', () => {
    const size: OpenAPIV3_1.SchemaObject = { type: 'string', enum: ['small', 'large'] }
    expect(downgradeSchemaV31ToV30({ ...size, default: 'medium' })).toEqual(size)
    expect(downgradeSchemaV31ToV30({ ...size, default: 'large' })).toEqual({
      ...size,
      default: 'large',
    })
  })

  it('drops a default that the schema of its $ref refuses, as Pydantic writes `pet: Pet = None`', () => {
    const $ref = '#/components/schemas/Pet'
    const convertOwner = (Pet: OpenAPIV3_1.SchemaObject, property: OpenAPIV3_1.SchemaObject) =>
      downgradeSpecV31ToV30({
        openapi: '3.1.0',
        info: { title: 'API', version: '1.0.0' },
        components: { schemas: { Pet, Owner: { type: 'object', properties: { pet: property } } } },
      }).components!.schemas!.Owner
    const owner = (pet: object) => ({ type: 'object', properties: { pet } })
    const kind: OpenAPIV3_1.SchemaObject = { type: 'string', enum: ['cat', 'dog'] }
    expect(convertOwner({ type: 'object' }, { $ref, default: null })).toEqual(owner({ $ref }))
    expect(convertOwner(kind, { $ref, default: 'cow' })).toEqual(owner({ $ref }))
    expect(convertOwner(kind, { $ref, default: null, description: 'Its kind' })).toEqual(
      owner({ allOf: [{ $ref }], description: 'Its kind' }),
    )
    const kept: [OpenAPIV3_1.SchemaObject, unknown][] = [
      [kind, 'cat'],
      [{ type: ['object', 'null'] }, null],
      [{ not: { type: 'string' } }, 1],
    ]
    for (const [Pet, value] of kept) {
      expect(convertOwner(Pet, { $ref, default: value })).toEqual(
        owner({ allOf: [{ $ref }], default: value }),
      )
    }
    expect(convertOwner({ not: { type: 'object' } }, { $ref, type: 'string', default: 1 })).toEqual(
      owner({ allOf: [{ $ref }], type: 'string' }),
    )
    const both = [{ $ref }, { $ref: '#/components/schemas/Owner' }]
    expect(convertOwner({ type: 'object' }, { allOf: both, default: null })).toEqual(
      owner({ allOf: both, default: null }),
    )
    // A union of strings is copied to a `$ref` with something beside it.
    const union: OpenAPIV3_1.SchemaObject = {
      oneOf: [
        { type: 'string', format: 'uuid' },
        { type: 'string', format: 'email' },
      ],
    }
    expect(convertOwner(union, { $ref, default: 5 })).toEqual(owner({ $ref }))
    const { Alias } = downgradeSpecV31ToV30({
      openapi: '3.1.0',
      info: { title: 'API', version: '1.0.0' },
      components: {
        schemas: {
          Kind: kind,
          Pet: { $ref: '#/components/schemas/Kind' },
          Alias: { type: 'object', properties: { pet: { $ref, default: 'cow' } } },
        },
      },
    }).components!.schemas!
    expect(Alias).toEqual(owner({ $ref }))
    // A union of it and null takes null.
    expect(
      convertOwner({ type: 'object' }, { anyOf: [{ $ref, default: null }, { type: 'null' }] }),
    ).toEqual(
      owner({
        oneOf: [{ $ref }, { type: 'boolean', nullable: true, enum: [null] }],
        default: null,
      }),
    )
  })

  it('lists a repeated enum value once, unless x-enum-varnames names each', () => {
    const size: OpenAPIV3_1.SchemaObject = { type: 'string', enum: ['small', 'large', 'small'] }
    expect(downgradeSchemaV31ToV30(size)).toEqual({ type: 'string', enum: ['small', 'large'] })
    const named = { ...size, 'x-enum-varnames': ['Small', 'Large', 'Tiny'] }
    expect(downgradeSchemaV31ToV30(named)).toEqual(named)
  })

  it('types an enum with no type after its values, as ArkType writes a union of literals', () => {
    expect(downgradeSchemaV31ToV30({ enum: ['a', 'b'] })).toEqual({
      type: 'string',
      enum: ['a', 'b'],
    })
    expect(downgradeSchemaV31ToV30({ enum: [1, 2] })).toEqual({ type: 'integer', enum: [1, 2] })
    expect(downgradeSchemaV31ToV30({ not: { enum: [true] } })).toEqual({
      not: { type: 'boolean', enum: [true] },
    })
    // An integer is a number too, and values of other types split the enum.
    const nullBranch = { type: 'boolean', nullable: true, enum: [null] }
    const branches = [
      { type: 'integer', enum: [1] },
      { type: 'string', enum: ['a'] },
    ]
    expect(downgradeSchemaV31ToV30({ enum: [1, 1.5] })).toEqual({ type: 'number', enum: [1, 1.5] })
    expect(downgradeSchemaV31ToV30({ enum: [1, 'a'] })).toEqual({ oneOf: branches })
    expect(downgradeSchemaV31ToV30({ enum: [1, 'a', null] })).toEqual({
      oneOf: [...branches, nullBranch],
    })
    expect(downgradeSchemaV31ToV30({ enum: [1, new Date(0)] })).toEqual({
      oneOf: [branches[0], { type: 'string', enum: [new Date(0)] }],
    })
    expect(downgradeSchemaV31ToV30({ enum: [] })).toStrictEqual({ not: {} })
  })

  it('makes an enum with no type and null nullable, as Zod writes a literal union with null', () => {
    expect(downgradeSchemaV31ToV30({ enum: ['a', 'b', null] })).toStrictEqual({
      type: 'string',
      nullable: true,
      enum: ['a', 'b', null],
    })
    expect(downgradeSchemaV31ToV30({ enum: [null, 1] })).toStrictEqual({
      type: 'integer',
      nullable: true,
      enum: [null, 1],
    })
  })

  it('moves the enum of an array into its items, which it is meant for', () => {
    const values = ['a', 'b']
    const items: OpenAPIV3_1.SchemaObject = { type: 'string', enum: values }
    expect(downgradeSchemaV31ToV30({ type: 'array', enum: values })).toStrictEqual({
      type: 'array',
      items,
    })
    expect(
      downgradeSchemaV31ToV30({
        type: ['array', 'null'],
        enum: [...values, null],
        items: { type: 'string', description: 'A letter' },
      }),
    ).toStrictEqual({
      type: 'array',
      nullable: true,
      items: { ...items, description: 'A letter' },
    })

    expect(
      downgradeSchemaV31ToV30({
        type: 'array',
        enum: values,
        items: { type: ['string', 'null'] },
      }),
    ).toStrictEqual({
      type: 'array',
      items: { type: 'string', nullable: true, enum: [...values, null] },
    })

    // Items that say more than the enum could keep their own.
    const others: OpenAPIV3_1.SchemaObject[] = [
      { type: 'string', enum: ['a'] },
      { type: 'integer' },
    ]
    for (const own of others) {
      expect(downgradeSchemaV31ToV30({ type: 'array', enum: values, items: own })).toStrictEqual({
        type: 'array',
        items: own,
      })
    }
    const ref = { $ref: '#/components/schemas/Tags' }
    expect(
      convert({
        components: {
          schemas: {
            Tags: { type: 'array', items: { type: 'string' } },
            // As without the enum, a bare `$ref` to an array.
            Lists: { type: 'array', enum: values, items: { ...ref, description: 'Tags' } },
          },
        },
      }).components?.schemas?.Lists,
    ).toStrictEqual({ type: 'array', items: ref })

    // It accepts arrays that it rejected, so both branches can match one.
    expect(
      downgradeSchemaV31ToV30({
        oneOf: [
          { type: 'array', enum: values },
          { type: 'array', items: { type: 'string' }, maxItems: 1 },
        ],
      }),
    ).toStrictEqual({
      anyOf: [
        { type: 'array', items },
        { type: 'array', items: { type: 'string' }, maxItems: 1 },
      ],
    })
  })

  it('keeps the enum of an array that lists arrays or null, but not one beside other items', () => {
    expect(downgradeSchemaV31ToV30({ type: 'array', enum: [['a'], ['b']] })).toStrictEqual({
      type: 'array',
      enum: [['a'], ['b']],
      items: {},
    })
    expect(downgradeSchemaV31ToV30({ type: ['array', 'null'], enum: [null] })).toStrictEqual({
      type: 'array',
      nullable: true,
      enum: [null],
      items: {},
    })
    expect(downgradeSchemaV31ToV30({ type: 'array', enum: ['a'], items: true })).toStrictEqual({
      type: 'array',
      items: {},
    })
    expect(
      downgradeSchemaV31ToV30({
        type: 'array',
        enum: ['a'],
        prefixItems: [{ type: 'string' }],
      }),
    ).toStrictEqual({ type: 'array', items: {} })
  })

  it.each([
    [{ type: 'string', enum: [true, false] }, { type: 'string' }],
    [
      { type: 'integer', enum: ['0 = Pending', '1 = Canceled'], default: 0 },
      { type: 'integer', default: 0 },
    ],
    [
      { type: ['integer', 'null'], enum: ['1', null] },
      { type: 'integer', nullable: true },
    ],
    [{ type: 'boolean', const: 'yes' }, { type: 'boolean' }],
    [
      { type: 'object', enum: ['low', 'high'] },
      { type: 'string', enum: ['low', 'high'] },
    ],
    [
      { type: ['object', 'null'], enum: ['low', null] },
      { type: 'string', nullable: true, enum: ['low', null] },
    ],
    [
      { type: 'object', additionalProperties: { type: 'string' }, enum: ['low', 'high'] },
      { type: 'object', additionalProperties: { type: 'string' } },
    ],
    // It takes more now, so a `not` around it would reject more.
    [{ not: { type: ['object', 'null'], enum: ['low'] } }, {}],
    // One that fits is enough.
    [
      { type: 'string', enum: ['yes', false] },
      { type: 'string', enum: ['yes', false] },
    ],
    // Two branches can match now.
    [
      {
        oneOf: [
          { type: 'string', enum: [1] },
          { type: 'string', enum: ['a'] },
        ],
      },
      { type: 'string', anyOf: [{ type: 'string' }, { type: 'string', enum: ['a'] }] },
    ],
  ])(
    'drops an enum that holds no value of its type, or the type object: %j',
    (schema, expected) => {
      expect(downgradeSchemaV31ToV30(schema as OpenAPIV3_1.SchemaObject)).toEqual(expected)
    },
  )

  it('still tells objects apart by a tag that loses its type object', () => {
    const tagged = (kind: string) => ({
      type: 'object',
      properties: { kind: { type: 'object', enum: [kind] }, id: { type: 'int' } },
      required: ['kind'],
    })
    expect(downgradeSchemaV31ToV30({ oneOf: [tagged('a'), tagged('b')] } as never)).toHaveProperty(
      'oneOf',
    )
  })

  it('keeps meaning an empty enum, which 3.0 forbids, as a schema that rejects every value', () => {
    expect(downgradeSchemaV31ToV30({ type: 'string', enum: [] })).toEqual({
      type: 'string',
      not: {},
    })
  })
})
