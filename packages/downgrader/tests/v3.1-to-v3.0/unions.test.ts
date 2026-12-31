import { downgradeSchemaV31ToV30, downgradeSpecV31ToV30 } from '@openapi-spec/downgrader'
import type * as OpenAPIV3_0 from '@openapi-spec/types/v3.0'
import type * as OpenAPIV3_1 from '@openapi-spec/types/v3.1'

import { convert, info, onlyNull } from './shared'

describe('downgradeSchemaV31ToV30', () => {
  it('joins a `oneOf` in another union if no value matches two branches', () => {
    // As Zod writes a discriminated union in another.
    const tagged = (kind: string, properties = {}): OpenAPIV3_1.SchemaObject => ({
      type: 'object',
      properties: { kind: { type: 'string', enum: [kind] }, ...properties },
      required: ['kind'],
    })
    const [a, b, c] = [tagged('a'), tagged('b'), tagged('c')] as const
    expect(downgradeSchemaV31ToV30({ oneOf: [a, { oneOf: [b, c] }] })).toEqual({
      oneOf: [a, b, c],
    })
    expect(downgradeSchemaV31ToV30({ oneOf: [{ oneOf: [a, { oneOf: [b, c] }] }] })).toEqual({
      oneOf: [a, b, c],
    })
    // As Zod writes one beside another type.
    const text = { type: 'string' } as const
    const none = { type: 'null' } as const
    expect(downgradeSchemaV31ToV30({ anyOf: [{ oneOf: [a, b] }, text] })).toEqual({
      anyOf: [a, b, text],
    })
    const notes = { description: 'the same' }
    expect(
      downgradeSchemaV31ToV30({ ...notes, anyOf: [{ ...notes, oneOf: [a, b] }, text] }),
    ).toEqual({ ...notes, anyOf: [a, b, text] })
    expect(
      downgradeSchemaV31ToV30({ anyOf: [{ anyOf: [{ oneOf: [a, b] }, none] }, text] }),
    ).toEqual({ anyOf: [a, b, text, onlyNull] })
    expect(downgradeSchemaV31ToV30({ oneOf: [{ type: ['string', 'number', 'null'] }, a] })).toEqual(
      { oneOf: [text, { type: 'number' }, a, onlyNull] },
    )
    // `{ kind: 'b' }` matches only the first branch, as it matches both inner ones.
    const wide = tagged('b', { size: { type: 'number' } })
    // A description would be lost.
    for (const inner of [{ oneOf: [b, wide] }, { description: 'BC', oneOf: [a, c] }]) {
      for (const schema of [{ oneOf: [b, inner] }, { anyOf: [text, inner] }]) {
        expect(downgradeSchemaV31ToV30(schema)).toEqual(schema)
      }
    }
    // A named one stays for the other `$ref`s to it.
    const bc = { oneOf: [b, c] }
    const Bc = { $ref: '#/components/schemas/Bc' }
    const All = { oneOf: [a, Bc] }
    expect(convert({ components: { schemas: { Bc: bc, All } } })).toHaveProperty(
      'components.schemas',
      { Bc: bc, All: { oneOf: [a, b, c] } },
    )
  })

  it('types a union of strings or numbers', () => {
    // Zod nests a union for each `.or()`.
    const ab: OpenAPIV3_1.SchemaObject = {
      anyOf: [{ const: 'a', description: 'A' }, { const: 'b' }],
    }
    expect(downgradeSchemaV31ToV30({ anyOf: [ab, { const: 'c' }] })).toEqual({
      anyOf: [
        { 'type': 'string', 'enum': ['a', 'b'], 'x-enum-descriptions': ['A', ''] },
        { type: 'string', enum: ['c'] },
      ],
      type: 'string',
    })
    // Its description would be lost.
    expect(
      downgradeSchemaV31ToV30({ anyOf: [{ ...ab, description: 'AB' }, { const: 'c' }] }),
    ).toEqual({
      anyOf: [
        {
          'type': 'string',
          'enum': ['a', 'b'],
          'x-enum-descriptions': ['A', ''],
          'description': 'AB',
        },
        { type: 'string', enum: ['c'] },
      ],
      type: 'string',
    })
    expect(
      downgradeSchemaV31ToV30({
        anyOf: [{ type: 'string', anyOf: [{ minLength: 1 }, { pattern: 'a' }] }, { const: 'c' }],
      }),
    ).toHaveProperty('type', 'string')
    expect(
      downgradeSchemaV31ToV30({
        anyOf: [{ const: 'a' }, { type: ['string', 'null'], enum: ['b', null] }],
      }),
    ).toEqual({ type: 'string', nullable: true, enum: ['a', 'b', null] })
    const unions: OpenAPIV3_1.SchemaObject[][] = [
      [{ const: 'a' }, { const: 1 }],
      [{ const: 'a' }, {}],
    ]
    for (const anyOf of unions) {
      expect(downgradeSchemaV31ToV30({ anyOf })).not.toHaveProperty('type')
    }
    expect(
      downgradeSchemaV31ToV30({ type: 'number', anyOf: [{ const: 1 }, { const: 2 }] }),
    ).toEqual({
      type: 'number',
      anyOf: [
        { type: 'integer', enum: [1] },
        { type: 'integer', enum: [2] },
      ],
    })
  })

  it('replaces a pair of null and a union that takes null with the union, for Kiota and ogen', () => {
    const onlyNull = { type: 'boolean', nullable: true, enum: [null] }
    const none = { type: 'null' } as const
    const text = { type: 'string' } as const
    const day = { type: 'string', format: 'date' } as const
    const texts = { type: 'array', items: text } as const
    const pet = { $ref: '#/components/schemas/Pet' }
    const missing = { $ref: '#/components/schemas/Missing' }
    const dog = { type: 'object', required: ['bark'] } as OpenAPIV3_1.SchemaObject
    const id = { $ref: '#/components/schemas/Id' }
    const stop = { oneOf: [text, texts, none] }
    expect(
      convert({
        components: {
          schemas: {
            Pet: { type: 'object' },
            Id: { type: ['string', 'integer'] },
            // OpenAI writes `nullable` in a branch and beside the `oneOf`.
            Stop: { default: null, nullable: true, oneOf: [{ ...text, nullable: true }, texts] },
            Request: {
              type: 'object',
              properties: {
                stop: { $ref: '#/components/schemas/Stop' },
                pet: { type: 'array', items: { $ref: '#/components/schemas/MaybePet' } },
                size: { type: 'array', items: { $ref: '#/components/schemas/Size' } },
                counts: { type: 'array', items: { $ref: '#/components/schemas/Counts' } },
                name: { type: 'array', items: { $ref: '#/components/schemas/Name' } },
                either: { type: 'array', items: { $ref: '#/components/schemas/Either' } },
                id: { type: 'array', items: { $ref: '#/components/schemas/MaybeId' } },
                inner: { type: 'array', items: { $ref: '#/components/schemas/Inner' } },
                objects: { type: 'array', items: { $ref: '#/components/schemas/InnerObjects' } },
                inline: { anyOf: [stop, none] },
                described: { description: 'a', anyOf: [{ description: 'b', ...stop }, none] },
              },
            },
            // A `$ref` points to these, so only a union of simple types becomes a `oneOf`.
            MaybePet: { anyOf: [{ oneOf: [pet, none] }, none] },
            Counts: { anyOf: [{ oneOf: [{ type: 'integer' }, texts, none] }, none] },
            Size: {
              anyOf: [{ oneOf: [{ type: 'integer' }, { type: 'number', minimum: 1 }, none] }, none],
            },
            Name: { anyOf: [{ oneOf: [texts, { ...texts, minItems: 1 }, none] }, none] },
            Either: { anyOf: [{ oneOf: [pet, text, none] }, none] },
            MaybeId: { anyOf: [{ oneOf: [id, none] }, none] },
            IdOrText: {
              type: 'object',
              properties: { a: { anyOf: [{ anyOf: [id, text] }, none] } },
            },
            Any: { anyOf: [{ anyOf: [missing, text, none] }, none] },
            Texts: { anyOf: [{ anyOf: [day, { ...text, format: 'email' }, none] }, none] },
            Objects: { anyOf: [{ anyOf: [pet, dog, none] }, none] },
            // The `oneOf` may reject null, where the pair takes it.
            Unknown: { anyOf: [{ oneOf: [missing, text, none] }, none] },
            Twice: { anyOf: [{ oneOf: [pet, dog, none, none] }, none] },
            // Null stays out of the union.
            Typed: { anyOf: [{ type: 'object', anyOf: [pet, dog, none] }, none] },
            NoNull: { anyOf: [{ anyOf: [missing, text] }, none] },
            Third: { anyOf: [{ oneOf: [pet, dog, none] }, text, none] },
            Inner: { anyOf: [{ oneOf: [pet, text] }, none] },
            InnerObjects: { anyOf: [{ oneOf: [pet, dog] }, none] },
            Checked: { anyOf: [{ maxProperties: 1, anyOf: [missing, text, none] }, none] },
            Around: { maxProperties: 1, anyOf: [{ anyOf: [missing, text, none] }, none] },
          },
        },
      } as any).components?.schemas,
    ).toStrictEqual({
      Pet: { type: 'object' },
      Id: { oneOf: [text, { type: 'integer' }] },
      Stop: { default: null, oneOf: [text, texts, onlyNull] },
      Request: {
        type: 'object',
        properties: {
          stop: { $ref: '#/components/schemas/Stop' },
          pet: { type: 'array', items: { $ref: '#/components/schemas/MaybePet' } },
          size: { type: 'array', items: { $ref: '#/components/schemas/Size' } },
          counts: { type: 'array', items: { $ref: '#/components/schemas/Counts' } },
          name: { type: 'array', items: { $ref: '#/components/schemas/Name' } },
          either: { type: 'array', items: { $ref: '#/components/schemas/Either' } },
          id: { type: 'array', items: { $ref: '#/components/schemas/MaybeId' } },
          inner: { type: 'array', items: { $ref: '#/components/schemas/Inner' } },
          objects: { type: 'array', items: { $ref: '#/components/schemas/InnerObjects' } },
          inline: { oneOf: [text, texts, onlyNull] },
          described: { description: 'a', oneOf: [text, texts, onlyNull] },
        },
      },
      MaybePet: { anyOf: [pet, onlyNull] },
      Counts: { oneOf: [{ type: 'integer' }, texts, onlyNull] },
      Size: {
        anyOf: [
          {
            type: 'number',
            nullable: true,
            oneOf: [
              { type: 'integer', nullable: true },
              { type: 'number', minimum: 1 },
            ],
          },
          onlyNull,
        ],
      },
      Name: { anyOf: [{ oneOf: [texts, { ...texts, minItems: 1 }, onlyNull] }, onlyNull] },
      Either: { anyOf: [pet, text, onlyNull] },
      MaybeId: { anyOf: [id, onlyNull] },
      IdOrText: {
        type: 'object',
        properties: { a: { oneOf: [{ anyOf: [id, text] }, onlyNull] } },
      },
      Any: { anyOf: [missing, text, onlyNull] },
      Texts: {
        type: 'string',
        nullable: true,
        anyOf: [
          { ...day, nullable: true },
          { ...text, format: 'email' },
        ],
      },
      Objects: { type: 'object', nullable: true, anyOf: [pet, dog, onlyNull] },
      Unknown: { anyOf: [{ oneOf: [missing, text, onlyNull] }, onlyNull] },
      Twice: { anyOf: [{ oneOf: [pet, dog, onlyNull, onlyNull] }, onlyNull] },
      Typed: { oneOf: [{ type: 'object', anyOf: [pet, dog, onlyNull] }, onlyNull] },
      NoNull: { anyOf: [missing, text, onlyNull] },
      Third: { anyOf: [{ oneOf: [pet, dog, onlyNull] }, text, onlyNull] },
      Inner: { anyOf: [pet, text, onlyNull] },
      InnerObjects: { anyOf: [{ oneOf: [pet, dog] }, onlyNull] },
      Checked: { anyOf: [{ maxProperties: 1, anyOf: [missing, text, onlyNull] }, onlyNull] },
      Around: { maxProperties: 1, anyOf: [{ anyOf: [missing, text, onlyNull] }, onlyNull] },
    })
  })

  it('keeps a pair of null and a union that takes null twice', () => {
    // A union in the first branch does not take the place of the others.
    const id = { title: 'Id', oneOf: [{ type: 'string' as const }, { type: 'integer' as const }] }
    const named = convert({
      components: {
        schemas: {
          A: { anyOf: [{ anyOf: [id, { type: 'object' }, { type: 'null' }] }, { type: 'null' }] },
          B: { items: { $ref: '#/components/schemas/A' } },
        },
      },
    })
    expect(named.components!.schemas!.A).toEqual({
      title: 'Id',
      oneOf: [...id.oneOf, { type: 'object', additionalProperties: true }, onlyNull],
    })
    // Its `oneOf` rejects null, which only the outer branch takes.
    expect(
      downgradeSchemaV31ToV30({
        oneOf: [
          {
            oneOf: [
              { type: ['string', 'null'] },
              { type: ['number', 'null'] },
              { type: 'boolean' },
            ],
          },
          { type: 'null' },
        ],
      }),
    ).toEqual({
      oneOf: [
        {
          oneOf: [
            { type: 'string', nullable: true },
            { type: 'number', nullable: true },
            { type: 'boolean' },
          ],
        },
        onlyNull,
      ],
    })
  })

  it('keeps every branch of a named union in a pair with null when its first is a union', () => {
    const first: OpenAPIV3_1.SchemaObject = {
      description: 'ID',
      oneOf: [{ type: 'string' }, { type: 'integer' }],
    }
    const pet = { type: 'object', properties: { name: { type: 'string' } } } as const
    const user = { $ref: '#/components/schemas/User' }
    const none = { type: 'null' } as const
    const schemas = convert({
      components: {
        schemas: {
          User: pet,
          Value: { anyOf: [{ anyOf: [first, pet, user, none] }, none] },
          Values: { type: 'array', items: { $ref: '#/components/schemas/Value' } },
        },
      },
    }).components?.schemas
    expect(schemas?.Value).toEqual({
      anyOf: [first, pet, user, { type: 'boolean', nullable: true, enum: [null] }],
    })
  })

  it('keeps a pair of null and a union whose type rejects its null', () => {
    const none: OpenAPIV3_1.SchemaObject = { type: 'null' }
    const inner: OpenAPIV3_1.SchemaObject = { type: 'object', anyOf: [{ minProperties: 1 }, none] }
    expect(
      downgradeSpecV31ToV30({
        openapi: '3.1.2',
        info,
        components: {
          schemas: {
            A: { anyOf: [inner, none] },
            B: { $ref: '#/components/schemas/A', maxProperties: 2 },
          },
        },
      }).components!.schemas!.A,
    ).toEqual({
      anyOf: [{ type: 'object', anyOf: [{ minProperties: 1 }, onlyNull] }, onlyNull],
    })
  })

  it('types a nullable union of objects, whose null NSwag misses otherwise', () => {
    const onlyNull = { type: 'boolean', nullable: true, enum: [null] }
    const none = { type: 'null' } as const
    const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
    const inline = { type: 'object' } as const
    const typed = { type: 'object', nullable: true }
    const nullablePet = { type: ['object', 'null'] } as OpenAPIV3_1.SchemaObject
    const text = { type: 'string' } as const
    const nested = { oneOf: [ref('Pet'), ref('Dog')] }
    const integers = { oneOf: [text, { type: 'integer' as const }] }
    expect(
      convert({
        components: {
          schemas: {
            Pet: { type: 'object' },
            Dog: { allOf: [ref('Pet'), { required: ['bark'] }] },
            Loose: { allOf: [nullablePet] },
            // Pydantic's `Pet | Dog | None`.
            Flat: { anyOf: [ref('Pet'), ref('Dog'), inline, none], description: 'd' },
            // Zod's `z.union([Pet, Dog]).nullable()`.
            Nested: { anyOf: [{ anyOf: [ref('Pet'), ref('Dog')] }, none] },
            Checked: { anyOf: [{ anyOf: [ref('Pet'), ref('Dog')], maxProperties: 1 }, none] },
            Around: { anyOf: [{ anyOf: [ref('Pet'), ref('Dog')] }, none], maxProperties: 1 },
            // Zod's `z.union([Pet.nullable(), Dog])`.
            InnerPair: { anyOf: [{ anyOf: [ref('Pet'), none] }, ref('Dog')] },
            InnerPairs: { anyOf: [{ anyOf: [ref('Pet'), none] }, text, none] },
            OneOf: { oneOf: [ref('Pet'), ref('Dog'), none] },
            InnerOneOf: { anyOf: [nested, none] },
            NotNullable: { anyOf: [ref('Pet'), ref('Dog'), inline] },
            // One `oneOf` of the three would reject whole numbers.
            Numbers: { oneOf: [integers, { type: 'number' }] },
            Typed: { type: 'object', anyOf: [ref('Pet'), ref('Dog'), none] },
            WithText: { anyOf: [ref('Pet'), text, none] },
            WithLoose: { anyOf: [ref('Pet'), ref('Loose'), none] },
            WithUnknown: { anyOf: [ref('Pet'), ref('Missing'), none] },
          },
        },
      }).components?.schemas,
    ).toStrictEqual({
      Pet: { type: 'object' },
      Dog: { allOf: [ref('Pet'), { required: ['bark'] }] },
      Loose: typed,
      Flat: { ...typed, anyOf: [ref('Pet'), ref('Dog'), inline, onlyNull], description: 'd' },
      Nested: { ...typed, anyOf: [ref('Pet'), ref('Dog'), onlyNull] },
      Checked: { anyOf: [{ anyOf: [ref('Pet'), ref('Dog')], maxProperties: 1 }, onlyNull] },
      Around: { anyOf: [{ anyOf: [ref('Pet'), ref('Dog')] }, onlyNull], maxProperties: 1 },
      InnerPair: { ...typed, anyOf: [ref('Pet'), ref('Dog'), onlyNull] },
      InnerPairs: { anyOf: [ref('Pet'), text, onlyNull] },
      OneOf: { oneOf: [ref('Pet'), ref('Dog'), onlyNull] },
      InnerOneOf: { anyOf: [nested, onlyNull] },
      NotNullable: { anyOf: [ref('Pet'), ref('Dog'), inline] },
      Numbers: { oneOf: [...integers.oneOf, { type: 'number' }] },
      Typed: { type: 'object', anyOf: [ref('Pet'), ref('Dog'), onlyNull] },
      WithText: { anyOf: [ref('Pet'), text, onlyNull] },
      WithLoose: { anyOf: [ref('Pet'), ref('Loose'), onlyNull] },
      WithUnknown: { anyOf: [ref('Pet'), ref('Missing'), onlyNull] },
    })
  })

  it('reads the type of a `$ref` too in an `anyOf` where another branch takes any value of it', () => {
    const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
    const color = ref('Color')
    const text = { type: 'string' } as const
    const hex = { type: 'string', pattern: '^#' } as const
    // openapi-typescript and Orval would write any string for the union of enums. OpenAPI
    // Generator's clients read no value of a named `oneOf` with a `type`.
    const kept = {
      Color: { type: 'string', enum: ['red', 'blue'] },
      Level: { type: 'integer', enum: [1, 2] },
      Enums: { anyOf: [color, { type: 'string', enum: ['x'] }] },
      OneOf: { oneOf: [color, text] },
      Mixed: { anyOf: [ref('Level'), color, text] },
      Missing: { anyOf: [ref('Nowhere'), text] },
    } satisfies Record<string, OpenAPIV3_0.SchemaObject & OpenAPIV3_1.SchemaObject>
    const downgraded = convert({
      components: {
        schemas: {
          ...kept,
          Any: { anyOf: [color, text] },
          Hex: { anyOf: [hex, color] },
          Name: text,
          Named: { anyOf: [ref('Name'), color] },
          Nullable: { anyOf: [color, text, { type: 'null' }] },
        },
      },
    })
    expect(downgraded.components?.schemas).toEqual({
      ...kept,
      Any: { type: 'string', anyOf: [color, text] },
      Hex: { type: 'string', anyOf: [hex, color] },
      Name: text,
      Named: { type: 'string', anyOf: [ref('Name'), color] },
      Nullable: { type: 'string', nullable: true, anyOf: [color, text, onlyNull] },
    })
  })

  it('gives a union of one scalar type that type, as NSwag reads it as an empty class otherwise', () => {
    const email = { type: 'string', format: 'email' } as const
    const longEmail = { ...email, minLength: 9 } as const
    const none = { type: 'null' } as const
    const status: OpenAPIV3_0.SchemaObject & OpenAPIV3_1.SchemaObject = {
      type: 'integer',
      allOf: [{ $ref: '#/components/schemas/Status' }],
    }
    const cases: [OpenAPIV3_1.SchemaObject, OpenAPIV3_0.SchemaObject][] = [
      // Zod's `z.email().or(z.literal(''))`.
      [
        { anyOf: [email, { const: '' }] },
        { type: 'string', anyOf: [email, { type: 'string', enum: [''] }] },
      ],
      [
        {
          oneOf: [
            { type: 'integer', minimum: 3 },
            { type: 'integer', maximum: 1 },
          ],
        },
        {
          type: 'integer',
          oneOf: [
            { type: 'integer', minimum: 3 },
            { type: 'integer', maximum: 1 },
          ],
        },
      ],
      // Zod's `z.literal(-1).or(z.int().min(1))` has a `const` of any number.
      [
        {
          anyOf: [
            { type: 'number', const: -1 },
            { type: 'integer', minimum: 1 },
          ],
        },
        {
          type: 'integer',
          anyOf: [
            { type: 'integer', enum: [-1] },
            { type: 'integer', minimum: 1 },
          ],
        },
      ],
      [
        { anyOf: [{ type: 'number', const: -1.5 }, { type: 'integer', minimum: 1 }, none] },
        {
          type: 'number',
          nullable: true,
          anyOf: [
            { type: 'number', enum: [-1.5] },
            { type: 'integer', minimum: 1, nullable: true },
          ],
        },
      ],
      [
        { anyOf: [none, email, { type: 'string', maxLength: 0 }] },
        {
          type: 'string',
          nullable: true,
          anyOf: [
            { ...email, nullable: true },
            { type: 'string', maxLength: 0 },
          ],
        },
      ],
      // Null goes to a branch that can take it.
      [
        { oneOf: [{ const: 'a' }, { ...email, not: { const: 'b' } }, { ...email }, none] },
        {
          type: 'string',
          nullable: true,
          oneOf: [
            { type: 'string', enum: ['a'] },
            { ...email, not: { type: 'string', enum: ['b'] } },
            { ...email, nullable: true },
          ],
        },
      ],
      [
        { anyOf: [{ const: 'a' }, { ...email, not: { const: 'b' } }, none] },
        {
          type: 'string',
          nullable: true,
          anyOf: [
            { type: 'string', enum: ['a'] },
            { ...email, not: { type: 'string', enum: ['b'] } },
            onlyNull,
          ],
        },
      ],
      // A union inside gives way when no `default` stands beside it.
      [
        { description: 'd', anyOf: [{ oneOf: [email, { const: '' }] }, none] },
        {
          description: 'd',
          type: 'string',
          nullable: true,
          oneOf: [
            { ...email, nullable: true },
            { type: 'string', enum: [''] },
          ],
        },
      ],
      [
        { default: '', anyOf: [{ anyOf: [email, { const: '' }] }, none] },
        {
          default: '',
          type: 'string',
          nullable: true,
          anyOf: [{ type: 'string', anyOf: [email, { type: 'string', enum: [''] }] }, onlyNull],
        },
      ],
      // A `default` beside branches with no union in them changes nothing.
      [
        { default: '', anyOf: [email, { const: '' }, none] },
        {
          default: '',
          type: 'string',
          nullable: true,
          anyOf: [
            { ...email, nullable: true },
            { type: 'string', enum: [''] },
          ],
        },
      ],
      // Null fails the other members of an `allOf`, so its own branch stays.
      [
        { anyOf: [{ ...email, allOf: [{ pattern: 'a' }, { pattern: 'b' }] }, { const: '' }, none] },
        {
          type: 'string',
          nullable: true,
          anyOf: [
            { ...email, pattern: 'a', allOf: [{ type: 'string', pattern: 'b' }] },
            { type: 'string', enum: [''] },
            onlyNull,
          ],
        },
      ],
      // Orval would read the `type` instead of a lone `enum`, which Discord writes this way.
      [
        { oneOf: [none, { ...status, enum: [1, 2] }] },
        { oneOf: [{ ...status, enum: [1, 2] }, onlyNull] },
      ],
      // It stays where null can still fail a keyword of it.
      [
        { anyOf: [{ anyOf: [email, { const: '' }], not: { const: 'b' } }, none] },
        {
          type: 'string',
          nullable: true,
          anyOf: [
            {
              type: 'string',
              anyOf: [email, { type: 'string', enum: [''] }],
              not: { type: 'string', enum: ['b'] },
            },
            onlyNull,
          ],
        },
      ],
      // It keeps the null branch where its own branches may take null already.
      [
        { oneOf: [{ type: 'string', oneOf: [{ type: ['string', 'null'] }, longEmail] }, none] },
        {
          type: 'string',
          nullable: true,
          oneOf: [
            { type: 'string', oneOf: [{ type: 'string', nullable: true }, longEmail] },
            onlyNull,
          ],
        },
      ],
      [
        { anyOf: [{ type: 'boolean' }, { const: true, title: 'T' }] },
        {
          type: 'boolean',
          anyOf: [{ type: 'boolean' }, { type: 'boolean', enum: [true], title: 'T' }],
        },
      ],
      // With an `allOf` in the union, or around it.
      [
        {
          anyOf: [
            {
              allOf: [
                { type: 'string', pattern: 'a' },
                { type: 'string', minLength: 1 },
              ],
            },
            { type: 'string', maxLength: 0 },
          ],
        },
        {
          type: 'string',
          anyOf: [
            { type: 'string', pattern: 'a', minLength: 1 },
            { type: 'string', maxLength: 0 },
          ],
        },
      ],
      [
        { allOf: [{ anyOf: [email, { const: '' }] }, { type: 'string', minLength: 1 }] },
        {
          type: 'string',
          minLength: 1,
          allOf: [{ type: 'string', anyOf: [email, { type: 'string', enum: [''] }] }],
        },
      ],
    ]
    for (const [input, output] of cases) {
      expect(downgradeSchemaV31ToV30(input)).toStrictEqual(output)
    }
    // The branch that takes null is a copy, as other schemas can share it.
    const shared: OpenAPIV3_1.SchemaObject = { type: 'string', default: 1 }
    const union: OpenAPIV3_1.SchemaObject = { anyOf: [shared, { const: '' }, none] }
    const nullableUnion = {
      type: 'string',
      nullable: true,
      anyOf: [
        { type: 'string', nullable: true },
        { type: 'string', enum: [''] },
      ],
    }
    expect(
      downgradeSchemaV31ToV30({
        type: 'object',
        properties: { a: union, b: shared, c: { ...union } },
      }),
    ).toStrictEqual({
      type: 'object',
      properties: { a: nullableUnion, b: { type: 'string' }, c: nullableUnion },
    })
    const long = { type: 'string', minLength: 9 } as const
    const nested = { type: 'string', default: 1, anyOf: [long, email] }
    expect(
      downgradeSchemaV31ToV30({ anyOf: [nested, { const: '' }, none] } as OpenAPIV3_1.SchemaObject),
    ).toStrictEqual({
      type: 'string',
      nullable: true,
      anyOf: [
        { type: 'string', nullable: true, anyOf: [{ ...long, nullable: true }, email] },
        { type: 'string', enum: [''] },
      ],
    })
    // Nor does a `default` that moves out of a branch stay beside another `type`.
    const wrongDefault = { default: 1, anyOf: [email, { const: '' }] }
    expect(downgradeSchemaV31ToV30({ anyOf: [wrongDefault, none] })).toStrictEqual({
      type: 'string',
      nullable: true,
      anyOf: [
        { ...email, nullable: true },
        { type: 'string', enum: [''] },
      ],
    })
    expect(downgradeSchemaV31ToV30({ anyOf: [{ ...email, default: 1 }, none] })).toStrictEqual({
      ...email,
      nullable: true,
    })
    const cyclic: { type: 'string'; oneOf?: OpenAPIV3_1.SchemaObject[] } = { type: 'string' }
    cyclic.oneOf = [cyclic, { const: 'a' }]
    expect(downgradeSchemaV31ToV30({ oneOf: [cyclic, none] })).toMatchObject({
      type: 'string',
      nullable: true,
      oneOf: [{ type: 'string' }, onlyNull],
    })
    const malformed = { anyOf: [{ type: 'string', anyOf: 'x' }, { type: 'string' }, none] }
    expect(downgradeSchemaV31ToV30(malformed as unknown as OpenAPIV3_1.SchemaObject)).toStrictEqual(
      {
        type: 'string',
        nullable: true,
        anyOf: [
          { type: 'string', anyOf: 'x' },
          { type: 'string', nullable: true },
        ],
      },
    )
    const kept: OpenAPIV3_1.SchemaObject[] = [
      { anyOf: [{ type: 'string', format: 'binary' }, { type: 'string' }] },
      {
        oneOf: [
          { type: 'object', required: ['a'] },
          { type: 'object', required: ['b'] },
        ],
      },
      { anyOf: [email, { minLength: 1 }] },
    ]
    for (const schema of kept) {
      expect(downgradeSchemaV31ToV30(schema)).toStrictEqual(schema)
    }
    expect(
      downgradeSchemaV31ToV30({
        anyOf: [
          { type: 'string', allOf: [{ format: 'binary' }] },
          { type: 'string', maxLength: 0 },
        ],
      }),
    ).toStrictEqual({
      anyOf: [
        { type: 'string', format: 'binary' },
        { type: 'string', maxLength: 0 },
      ],
    })
  })

  it('drops an anyOf whose branch holds only contentMediaType, which matches every value', () => {
    // Zod's `z.file().mime(['image/png', 'image/jpeg'])`.
    expect(
      downgradeSchemaV31ToV30({
        type: 'string',
        format: 'binary',
        contentEncoding: 'binary',
        anyOf: [{ contentMediaType: 'image/png' }, { contentMediaType: 'image/jpeg' }],
      }),
    ).toEqual({ type: 'string', format: 'binary' })
    expect(
      downgradeSchemaV31ToV30({
        anyOf: [
          { contentMediaType: 'image/png' },
          { type: 'string', contentMediaType: 'text/plain' },
        ],
      }),
    ).toEqual({})
    expect(
      downgradeSchemaV31ToV30({
        anyOf: [{ type: 'string', contentMediaType: 'image/png' }, { type: 'integer' }],
      }),
    ).toEqual({ oneOf: [{ type: 'string', format: 'binary' }, { type: 'integer' }] })
  })

  it('gives the branches of a union that hold only checks the scalar type beside it', () => {
    expect(
      downgradeSchemaV31ToV30({ type: 'string', oneOf: [{ format: 'ipv4' }, { format: 'ipv6' }] }),
    ).toStrictEqual({
      type: 'string',
      oneOf: [
        { type: 'string', format: 'ipv4' },
        { type: 'string', format: 'ipv6' },
      ],
    })
    // Null passes a branch without a type, and still does.
    expect(
      downgradeSchemaV31ToV30({
        type: ['string', 'null'],
        oneOf: [{ format: 'uri' }, { const: '' }],
      }),
    ).toStrictEqual({
      type: 'string',
      nullable: true,
      oneOf: [
        { type: 'string', nullable: true, format: 'uri' },
        { type: 'string', enum: [''] },
      ],
    })
    // Null matched both branches, so this rejects null.
    expect(
      downgradeSchemaV31ToV30({
        type: ['integer', 'null'],
        oneOf: [{ minimum: 1 }, { type: 'null' }],
      }),
    ).toStrictEqual({
      type: 'integer',
      nullable: true,
      oneOf: [{ type: 'integer', nullable: true, minimum: 1 }, onlyNull],
    })
    const kept: OpenAPIV3_1.SchemaObject[] = [
      { type: 'object', anyOf: [{ required: ['a'] }, { required: ['b'] }] },
      { type: 'string', oneOf: [{ title: 'A' }, { not: { pattern: 'a' } }] },
      { anyOf: [{ minLength: 1 }, { pattern: 'a' }] },
    ]
    for (const schema of kept) {
      expect(downgradeSchemaV31ToV30(schema)).toStrictEqual(schema)
    }
  })

  it('requires what each branch of a union of only required requires', () => {
    const properties = { id: {}, email: {}, age: {} } as const
    const object = { type: 'object', properties } as const
    const byEmail = { required: ['id', 'email'] }
    const byAge = { required: ['age', 'id'] }
    expect(downgradeSchemaV31ToV30({ ...object, anyOf: [byEmail, byAge] })).toStrictEqual({
      ...object,
      required: ['id'],
      not: { allOf: [{ not: byEmail }, { not: byAge }] },
    })
    // Nothing is left to say with a single branch, or one that requires no more.
    expect(
      downgradeSchemaV31ToV30({ ...object, oneOf: [{ title: 'By email', ...byEmail }] }),
    ).toStrictEqual({ ...object, required: ['id', 'email'] })
    expect(
      downgradeSchemaV31ToV30({
        ...object,
        required: ['email'],
        anyOf: [byEmail, { required: ['id', 'email', 'age'] }],
      }),
    ).toStrictEqual({ ...object, required: ['email', 'id'] })
    // Only names of the `properties` move, since code generators need both.
    expect(downgradeSchemaV31ToV30({ ...object, oneOf: [{ required: ['name'] }] })).toStrictEqual({
      ...object,
      not: { allOf: [{ not: { required: ['name'] } }] },
    })
  })

  it('writes a union of only required beside properties as a not', () => {
    const properties = { id: { type: 'string' }, email: { type: 'string' } } as const
    const id: OpenAPIV3_1.SchemaObject = { required: ['id'] }
    const email: OpenAPIV3_1.SchemaObject = { required: ['email'], title: 'By email' }
    const either = [id, email]
    const notNone = { allOf: [{ not: id }, { not: email }] }
    expect(downgradeSchemaV31ToV30({ type: 'object', properties, anyOf: either })).toEqual({
      type: 'object',
      properties,
      not: notNone,
    })
    // Beside an `allOf`, and one branch that repeats the type.
    const typed: OpenAPIV3_1.SchemaObject = { type: 'object', required: ['name'] }
    const allOf = [{ required: ['name'] }]
    expect(
      downgradeSchemaV31ToV30({ type: 'object', properties, allOf, oneOf: [id, email, typed] }),
    ).toEqual({
      type: 'object',
      properties,
      allOf,
      not: {
        not: {
          allOf: [
            { not: { allOf: [{ not: id }, { not: email }, { not: { required: ['name'] } }] } },
            { not: { required: ['id', 'email'] } },
            { not: { required: ['id', 'name'] } },
            { not: { required: ['email', 'name'] } },
          ],
        },
      },
    })
    // The `type` of a branch rejects null.
    expect(
      downgradeSchemaV31ToV30({ type: ['object', 'null'], properties, oneOf: [email, typed] }),
    ).toEqual({
      type: 'object',
      nullable: true,
      properties,
      not: {
        not: {
          allOf: [
            { not: { allOf: [{ not: email }, { not: typed }] } },
            { not: { type: 'object', required: ['email', 'name'] } },
          ],
        },
      },
    })
    // Two unions beside a `not`, and branches with a `not`.
    const not = { required: ['name'] }
    const none = { not: { anyOf: [{ required: ['id'] }, { required: ['email'] }] } }
    const idOnly = { required: ['id'], not: { required: ['email'] } }
    expect(
      downgradeSchemaV31ToV30({
        type: 'object',
        properties,
        not,
        anyOf: either,
        oneOf: [none, idOnly],
      }),
    ).toEqual({
      type: 'object',
      properties,
      not,
      allOf: [
        {
          not: {
            not: {
              allOf: [
                { not: notNone },
                {
                  not: {
                    allOf: [
                      { not: { allOf: [{ not: id }, { not: { required: ['email'] } }] } },
                      { not: idOnly },
                    ],
                  },
                },
                {
                  not: {
                    allOf: [{ allOf: [{ not: id }, { not: { required: ['email'] } }] }, idOnly],
                  },
                },
              ],
            },
          },
        },
      ],
    })

    // A branch that says more, or no `properties` beside the union.
    const kept: OpenAPIV3_1.SchemaObject[] = [
      { type: 'object', properties, anyOf: [...either, { minProperties: 2 }] },
      { properties, anyOf: [...either, { type: 'object', required: ['name'] }] },
      // A whole schema in a `not`, which can hold such a union again.
      { type: 'object', properties, oneOf: [id, { not: { type: 'object', minProperties: 2 } }] },
      { type: 'object', properties, oneOf: [id, { not: { anyOf: either, minProperties: 2 } }] },
      // No list, in a broken document.
      {
        type: 'object',
        properties,
        oneOf: [id, { not: { anyOf: {} } } as unknown as OpenAPIV3_1.SchemaObject],
      },
      { type: 'object', anyOf: either },
      { type: 'object', allOf: [{ anyOf: either }, { oneOf: either }] },
      { type: 'object', properties, allOf: [{ anyOf: [id, { minProperties: 2 }] }] },
    ]
    for (const schema of kept) {
      expect(downgradeSchemaV31ToV30(schema)).toStrictEqual(schema)
    }
  })

  it('gives a closed object the properties that only its union names', () => {
    const id: OpenAPIV3_1.SchemaObject = { type: 'string' }
    const base: OpenAPIV3_1.SchemaObject = {
      type: 'object',
      properties: { limit: { type: 'integer' } },
      additionalProperties: false,
    }
    const branch = (name: string, schema = id): OpenAPIV3_1.SchemaObject => ({
      properties: { [name]: schema },
      required: [name],
    })
    // As protoc-gen-connect-openapi writes a `oneof`.
    const oneOf = [branch('id'), branch('fqn')]
    const all = { ...base, properties: { ...base.properties, id, fqn: id } }
    const [byId, byFqn] = [{ required: ['id'] }, { required: ['fqn'] }]
    const none = { allOf: [{ not: byId }, { not: byFqn }] }
    expect(downgradeSchemaV31ToV30({ ...base, anyOf: oneOf })).toEqual({ ...all, not: none })
    expect(downgradeSchemaV31ToV30({ ...base, oneOf })).toEqual({
      ...all,
      not: { not: { allOf: [{ not: none }, { not: { required: ['id', 'fqn'] } }] } },
    })
    // Without properties of its own.
    const { properties: _properties, ...bare } = base
    expect(downgradeSchemaV31ToV30({ ...bare, anyOf: oneOf })).toEqual({
      ...bare,
      properties: { id, fqn: id },
      not: none,
    })
    // It takes more values now, so nothing can rule them out.
    expect(downgradeSchemaV31ToV30({ not: { ...base, oneOf } })).toEqual({})
    const other: OpenAPIV3_1.SchemaObject = { type: 'object', required: ['id'] }
    expect(downgradeSchemaV31ToV30({ oneOf: [other, { ...base, anyOf: oneOf }] })).toEqual({
      anyOf: [other, { ...all, not: none }],
    })
    // Beside a branch that names no properties, and one of anything.
    const more = [branch('id'), { required: ['limit'] }]
    expect(downgradeSchemaV31ToV30({ ...base, anyOf: more })).toEqual({
      ...base,
      properties: { ...base.properties, id },
      not: { allOf: [{ not: byId }, { not: { required: ['limit'] } }] },
    })
    expect(downgradeSchemaV31ToV30({ ...base, anyOf: [branch('id'), true] })).toEqual({
      ...base,
      properties: { ...base.properties, id },
    })
    // As it writes a message with more than one, or no properties of its own.
    const ref = [branch('ref'), branch('tag')]
    const [byRef, byTag] = [{ required: ['ref'] }, { required: ['tag'] }]
    const both = {
      not: { allOf: [none, { allOf: [{ not: byRef }, { not: byTag }] }].map((not) => ({ not })) },
    }
    const everything = { ...all, properties: { ...all.properties, ref: id, tag: id } }
    expect(downgradeSchemaV31ToV30({ ...base, allOf: [{ anyOf: oneOf }, { anyOf: ref }] })).toEqual(
      { ...everything, not: both },
    )
    // An `anyOf` beside the `oneOf`.
    expect(
      downgradeSchemaV31ToV30({ ...base, oneOf: [branch('ref')], anyOf: oneOf }),
    ).toMatchObject({
      properties: { ...all.properties, ref: id },
    })
    // An `allOf` with no union stays, as in a closed object that extends another.
    const extended = { ...base, allOf: [branch('id')] }
    expect(downgradeSchemaV31ToV30(extended)).toEqual(extended)
    // Branches that tell different things about a property keep it.
    const mixed = [branch('id'), branch('id', { type: 'integer' }), branch('limit', { minimum: 1 })]
    expect(downgradeSchemaV31ToV30({ ...base, anyOf: mixed })).toEqual({
      ...base,
      properties: { ...base.properties, id: {} },
      anyOf: mixed,
    })
    // So does an object that takes other properties.
    for (const additionalProperties of [undefined, true, id]) {
      const open = { ...base, additionalProperties, oneOf }
      expect(downgradeSchemaV31ToV30(open)).toEqual(open)
    }
  })

  it('writes an object that `unevaluatedProperties: false` closes as one closed object', () => {
    const text: OpenAPIV3_1.SchemaObject = { type: 'string' }
    const branch = (name: string): OpenAPIV3_1.SchemaObject => ({
      type: 'object',
      title: name,
      properties: { [name]: text },
      required: [name],
    })
    const requires = (name: string): OpenAPIV3_1.SchemaObject => ({ required: [name] })
    const [a, b, c] = [branch('a'), branch('b'), branch('c')]
    const noneOfAB = { not: { anyOf: [requires('a'), requires('b')] } }
    const closed = { type: 'object', unevaluatedProperties: false } as const
    const name = { properties: { name: text } }
    // As protoc-gen-connect-openapi writes messages with a `oneof`.
    expect(
      downgradeSchemaV31ToV30({ ...closed, allOf: [name, { oneOf: [a, b, noneOfAB] }] }),
    ).toEqual({
      type: 'object',
      properties: { name: text, a: text, b: text },
      additionalProperties: false,
      not: { required: ['a', 'b'] },
    })
    // One with a single field.
    expect(downgradeSchemaV31ToV30({ ...closed, oneOf: [c, { not: requires('c') }] })).toEqual({
      type: 'object',
      properties: { c: text },
      additionalProperties: false,
    })
    // An `allOf` whose members all go.
    expect(
      downgradeSchemaV31ToV30({ ...closed, allOf: [name], oneOf: [c, { not: requires('c') }] }),
    ).toEqual({
      type: 'object',
      properties: { name: text, c: text },
      additionalProperties: false,
    })
    // Not where a part could take other properties, or tells something else about one.
    const others: OpenAPIV3_1.SchemaObject[] = [
      true,
      { $ref: '#/components/schemas/Other' },
      { type: 'object', additionalProperties: text },
      { type: 'object', properties: { a: { type: 'integer' } } },
    ]
    for (const other of others) {
      expect(downgradeSchemaV31ToV30({ ...closed, ...name, anyOf: [a, other] })).not.toHaveProperty(
        'additionalProperties',
      )
    }
    // A `not` around it rejects no more than before.
    expect(downgradeSchemaV31ToV30({ not: { ...closed, oneOf: [a, b, noneOfAB] } })).toEqual({})
  })

  it('drops an `anyOf` with a branch that takes every value of the object', () => {
    const properties = { a: { type: 'string' }, b: { type: 'string' } } as const
    const anyOf: OpenAPIV3_1.SchemaObject[] = [
      { type: 'object', properties: { a: { type: 'string' } } },
      { required: ['b'] },
    ]
    const object = { type: 'object', properties } as const
    expect(downgradeSchemaV31ToV30({ ...object, anyOf })).toEqual(object)
    expect(downgradeSchemaV31ToV30({ ...object, allOf: [{ anyOf }] })).toEqual(object)
    // As a `oneOf`, it rules out `b`.
    const byB = { required: ['b'] }
    const none = { allOf: [{ not: {} }, { not: byB }] }
    expect(downgradeSchemaV31ToV30({ ...object, oneOf: anyOf })).toEqual({
      ...object,
      not: { not: { allOf: [{ not: none }, { not: byB }] } },
    })
    // The `type` of that branch rejects null.
    expect(downgradeSchemaV31ToV30({ ...object, type: ['object', 'null'], anyOf })).toEqual({
      ...object,
      nullable: true,
      not: { allOf: [{ not: { type: 'object' } }, { not: { required: ['b'] } }] },
    })
  })

  it('writes the oneof of a grpc-gateway message as a not', () => {
    const Card: OpenAPIV3_1.SchemaObject = {
      type: 'object',
      properties: { no: { type: 'string' } },
    }
    const properties: Record<string, OpenAPIV3_1.SchemaObject> = {
      id: { type: 'string' },
      card: { $ref: '#/components/schemas/Card', description: 'By card' },
      iban: { type: 'string', maxLength: 34, description: 'By bank' },
      note: { type: 'string' },
      memo: { type: ['string', 'null'] },
    }
    const branch = (
      name: string,
      property: OpenAPIV3_1.SchemaObject,
    ): OpenAPIV3_1.SchemaObject => ({
      type: 'object',
      properties: { [name]: property },
      required: [name],
    })
    const none = (...names: string[]): OpenAPIV3_1.SchemaObject => ({
      type: 'object',
      not: { anyOf: names.map((name) => ({ required: [name] })) },
    })
    const card = branch('card', { $ref: '#/components/schemas/Card' })
    const iban = branch('iban', { type: 'string' })
    const oneOf = [none('card', 'iban'), card, iban]
    const notes = [
      none('note', 'memo'),
      branch('note', { type: 'string' }),
      branch('memo', { type: ['string', 'null'] }),
    ]
    const both = (...required: string[]): object => ({ required })
    const convert = (schema: Exclude<OpenAPIV3_1.SchemaObject, boolean>): unknown => {
      const { Message } = downgradeSpecV31ToV30({
        openapi: '3.1.0',
        info,
        paths: {},
        components: { schemas: { Card, Message: { type: 'object', properties, ...schema } } },
      }).components!.schemas!
      const { type: _type, properties: _properties, ...rest } = Message as Record<string, unknown>
      return rest
    }
    expect(convert({ oneOf })).toEqual({ not: both('card', 'iban') })
    // Two of them, alone in the `allOf` and beside another member.
    const two = { not: { allOf: [{ not: both('card', 'iban') }, { not: both('note', 'memo') }] } }
    const allOf = [{ required: ['id'] }]
    expect(convert({ allOf: [{ oneOf }, { oneOf: notes }] })).toEqual({ not: two })
    expect(convert({ allOf: [{ oneOf }, { oneOf: notes }, ...allOf] })).toEqual({ allOf, not: two })
    // A member that another object holds too.
    const shared = { oneOf }
    expect(convert({ allOf: [shared], not: { allOf: [shared] } })).toEqual({
      not: { oneOf: expect.anything() },
      allOf: [{ not: both('card', 'iban') }],
    })
    // Without the branch for none of them, or with one for only some.
    expect(convert({ oneOf: [card, iban] })).toEqual({
      not: {
        not: {
          allOf: [
            {
              not: {
                allOf: [{ not: { required: ['card'] } }, { not: { required: ['iban'] } }],
              },
            },
            { not: both('card', 'iban') },
          ],
        },
      },
    })
    expect(JSON.stringify(convert({ oneOf: [...oneOf, notes[1]!] }))).toContain(
      '{"allOf":[{"not":{"required":["card"]}},{"not":{"required":["iban"]}}]}',
    )

    // The branch for none of them counts only if the others say no more.
    const withoutId: OpenAPIV3_1.SchemaObject = { required: ['iban'], not: { required: ['id'] } }
    expect(JSON.stringify(convert({ oneOf: [oneOf[0]!, card, withoutId] }))).toContain(
      '{"allOf":[{"not":{"required":["card"]}},{"not":{"required":["iban"]}}]}',
    )

    // A branch that says more about a property, or names another one.
    for (const more of [
      branch('iban', { type: 'string', minLength: 15 }),
      branch('iban', { type: ['string', 'null'] }),
      branch('memo', { type: 'string' }),
      branch('bic', { type: 'string' }),
    ]) {
      expect(convert({ oneOf: [card, more] })).toHaveProperty('oneOf')
    }
  })

  it('joins an object with each branch of a union of objects, as Zod writes `Base.and(union)`', () => {
    const object = (
      properties: Record<string, OpenAPIV3_1.SchemaObject>,
    ): OpenAPIV3_1.SchemaObject => ({
      type: 'object',
      properties,
      required: Object.keys(properties),
    })
    const text = { type: 'string' } as const
    const plain = {
      type: 'object',
      properties: { id: text },
      required: ['id'],
    } satisfies OpenAPIV3_1.SchemaObject
    const base = { ...plain, description: 'Base' }
    const [a, b] = [object({ a: text }), object({ b: text })]
    const joined = [{ allOf: [base, a] }, { allOf: [base, b] }]
    for (const key of ['anyOf', 'oneOf'] as const) {
      expect(downgradeSchemaV31ToV30({ allOf: [base, { [key]: [a, b] }] })).toEqual({
        [key]: joined,
      })
      // The object itself, whose annotations stay on the union.
      expect(downgradeSchemaV31ToV30({ ...base, title: 'Any', [key]: [a, b] })).toEqual({
        title: 'Any',
        description: 'Base',
        [key]: [{ allOf: [plain, a] }, { allOf: [plain, b] }],
      })
      expect(downgradeSchemaV31ToV30({ type: 'object', allOf: [base], [key]: [a, b] })).toEqual({
        [key]: joined,
      })
    }
    // The union's own description moves out, unless the schema has one.
    const described = { description: 'Either', oneOf: [a, b] }
    expect(downgradeSchemaV31ToV30({ allOf: [described, base] })).toEqual({
      description: 'Either',
      oneOf: joined,
    })
    expect(downgradeSchemaV31ToV30({ description: 'Mine', allOf: [described, base] })).toEqual({
      description: 'Mine',
      oneOf: joined,
    })
  })

  it('keeps a branch that says all of the object that a union is joined with', () => {
    const text = { type: 'string' } as const
    const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
    const schemas: Record<string, OpenAPIV3_1.SchemaObject> = {
      Base: { type: 'object', properties: { id: text }, required: ['id'] },
      Same: { type: 'object', properties: { id: text, a: text }, required: ['a', 'id'] },
      Child: { allOf: [ref('Base'), { type: 'object', properties: { b: text } }] },
      Loose: { type: 'object', properties: { id: text } },
      Other: { type: 'object', properties: { id: { type: 'number' } }, required: ['id'] },
      Null: { type: 'object', nullable: true, properties: { id: text }, required: ['id'] },
    }
    const all = Object.keys(schemas).map(ref)
    const Union = { allOf: [ref('Base'), { anyOf: all }] }
    expect(convert({ components: { schemas: { ...schemas, Union } } }).components?.schemas).toEqual(
      {
        ...schemas,
        Union: {
          anyOf: [
            ref('Base'),
            ref('Same'),
            ref('Child'),
            { allOf: [ref('Base'), ref('Loose')] },
            { allOf: [ref('Base'), ref('Other')] },
            { allOf: [ref('Base'), ref('Null')] },
          ],
        },
      },
    )
  })

  it('writes a named object joined with a `oneOf` as an `anyOf`, which NSwag compiles', () => {
    const tagged = (kind: string): OpenAPIV3_1.SchemaObject => ({
      type: 'object',
      properties: { kind: { type: 'string', enum: [kind] } },
      required: ['kind'],
    })
    const base: OpenAPIV3_1.SchemaObject = {
      type: 'object',
      properties: { id: { type: 'string' } },
    }
    const [a, b] = [tagged('a'), tagged('b')]
    const loose: OpenAPIV3_1.SchemaObject = {
      type: 'object',
      properties: { size: { type: 'number' } },
    }
    const pet = { $ref: '#/components/schemas/Pet' }
    const named = (
      Pet: OpenAPIV3_1.SchemaObject,
      Pets: OpenAPIV3_1.SchemaObject = { type: 'array', items: pet },
    ) => convert({ components: { schemas: { Pet, Pets } } }).components?.schemas?.Pet
    expect(named({ allOf: [base, { oneOf: [a, b] }] })).toEqual({
      anyOf: [{ allOf: [base, a] }, { allOf: [base, b] }],
    })
    expect(named({ ...base, oneOf: [a, b] })).toEqual({
      oneOf: [{ allOf: [base, a] }, { allOf: [base, b] }],
    })
    // The `anyOf` also takes a value that both match.
    const overlapping = { allOf: [base, { oneOf: [a, loose] }] }
    const joined = { anyOf: [{ allOf: [base, a] }, { allOf: [base, loose] }] }
    expect(named(overlapping)).toEqual(joined)
    expect(named(overlapping, { oneOf: [pet, { type: 'null' }] })).toEqual(joined)
    // Then these would reject more.
    // Null matches both branches, so not the pet, but the null beside it.
    const nullable = (name: string): OpenAPIV3_1.SchemaObject => ({
      type: ['object', 'null'],
      properties: { [name]: { type: 'string' } },
    })
    const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
    const Pet = { allOf: [ref('Base'), { oneOf: [ref('A'), ref('B')] }] }
    const schemas = { Base: nullable('id'), A: nullable('a'), B: nullable('b'), Pet }
    expect(
      convert({ components: { schemas: { ...schemas, Pets: { oneOf: [pet, { type: 'null' }] } } } })
        .components?.schemas?.Pet,
    ).toEqual(Pet)
    expect(named(overlapping, { not: pet })).toEqual(overlapping)
    expect(named(overlapping, { oneOf: [pet, loose] })).toEqual(overlapping)
    expect(named(overlapping, { oneOf: [{ type: 'object', properties: { pet } }, loose] })).toEqual(
      overlapping,
    )
  })

  it('joins an object with each branch of a union that a `$ref` names, or that has a `discriminator`', () => {
    const text = { type: 'string' } as const
    const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
    const tagged = (value: string, properties = {}): OpenAPIV3_1.SchemaObject => ({
      type: 'object',
      properties: { kind: { type: 'string', enum: [value] }, ...properties },
      required: ['kind'],
    })
    const Base: OpenAPIV3_1.SchemaObject = { type: 'object', properties: { id: text } }
    const discriminator = {
      propertyName: 'kind',
      mapping: { a: '#/components/schemas/A', b: '#/components/schemas/B' },
    }
    const schemas: Record<string, OpenAPIV3_1.SchemaObject> = {
      Base,
      A: tagged('a', { a: text }),
      B: tagged('b', { b: text }),
      Content: { description: 'Text or image', anyOf: [ref('A'), Base] },
      Tagged: { oneOf: [ref('A'), ref('B')], discriminator },
    }
    const joined = (value: OpenAPIV3_1.SchemaObject) => {
      const list = { type: 'array', items: value } as const
      const { list: out, ...rest } =
        convert({ components: { schemas: { ...schemas, list } } }).components?.schemas ?? {}
      expect(rest).toEqual(schemas)
      return (out as { items: unknown }).items
    }
    expect(joined({ allOf: [ref('Base'), ref('Content')] })).toEqual({
      anyOf: [{ allOf: [ref('Base'), ref('A')] }, Base],
    })
    const oneOf = [{ allOf: [ref('Base'), ref('A')] }, { allOf: [ref('Base'), ref('B')] }]
    expect(joined({ allOf: [ref('Base'), ref('Tagged')] })).toEqual({ oneOf })
    expect(
      joined({ allOf: [ref('Base'), { oneOf: [ref('A'), ref('B')], discriminator }] }),
    ).toEqual({ oneOf })
    // It stays when each branch that it names does, as each says all of the object.
    const properties = { kind: text }
    const Copy: OpenAPIV3_1.SchemaObject = {
      allOf: [{ type: 'object', properties }, ref('Tagged')],
    }
    const out = convert({ components: { schemas: { ...schemas, Copy } } }).components?.schemas as
      | Record<string, OpenAPIV3_0.SchemaObject>
      | undefined
    expect(out?.Copy).toEqual({ oneOf: [ref('A'), ref('B')], discriminator })
    expect(out?.Copy?.discriminator).not.toBe(out?.Tagged?.discriminator)
    expect(
      joined({ type: 'object', properties, discriminator, anyOf: [ref('A'), ref('B'), Base] }),
    ).toEqual({
      discriminator,
      anyOf: [ref('A'), ref('B'), { allOf: [{ type: 'object', properties }, Base] }],
    })
  })

  it('joins an object with a branch that extends one in another file', () => {
    const file = { $ref: 'https://example.com/pet.json' }
    const base = { type: 'object', properties: { id: { type: 'string' } } }
    const a = { type: 'object', properties: { a: { type: 'string' } }, allOf: [file] }
    const b = { type: 'object', properties: { b: { type: 'string' } } }
    expect(downgradeSchemaV31ToV30({ ...base, oneOf: [a, b] } as OpenAPIV3_1.SchemaObject)).toEqual(
      { oneOf: [{ allOf: [base, a] }, { allOf: [base, b] }] },
    )
  })

  it('does not join an object with a union that clients read better beside it', () => {
    const text = { type: 'string' } as const
    const base = { type: 'object', properties: { id: text } } as const
    const a: OpenAPIV3_1.SchemaObject = { type: 'object', properties: { a: text } }
    const b: OpenAPIV3_1.SchemaObject = { type: 'object', properties: { b: text } }
    const schemas: OpenAPIV3_1.SchemaObject[] = [
      { allOf: [base, { oneOf: [a, b] }, { oneOf: [b, a] }] },
      { allOf: [base, { oneOf: [a, b], properties: { c: text } }] },
      { allOf: [base, { oneOf: [a, text] }] },
      { ...base, nullable: true, anyOf: [a, b] },
      { ...base, anyOf: [a, b], oneOf: [b, a] },
      // No value is both.
      { type: 'string', allOf: [base, { oneOf: [a, b] }] },
      // Only names, which are often a mistake.
      { type: 'object', required: ['id'], oneOf: [a, b] },
      // The branches add no property.
      {
        type: 'object',
        properties: { id: text, name: text },
        oneOf: [
          { type: 'object', properties: { id: { type: 'string', enum: ['1'] } } },
          { type: 'object', properties: { id: { type: 'string', enum: ['2'] } } },
        ],
      },
      { allOf: [{ ...base, discriminator: { propertyName: 'id' } }, { oneOf: [a, b] }] },
      { allOf: [base, { oneOf: [a, b] }], discriminator: { propertyName: 'id' } },
    ]
    for (const schema of schemas) {
      expect(downgradeSchemaV31ToV30(schema)).toEqual(schema)
    }
    // Inheritance, where the branches extend the object.
    const pet = { $ref: '#/components/schemas/Pet' }
    const cat = { $ref: '#/components/schemas/Cat' }
    const feline = { $ref: '#/components/schemas/Feline' }
    for (const pets of [
      { Pet: { ...base, oneOf: [cat, b] }, Cat: { allOf: [pet, a] } },
      {
        Pet: { ...base, oneOf: [cat, b] },
        Cat: { allOf: [feline, a] },
        Feline: { allOf: [pet, { type: 'object', properties: { claws: text } }] },
      },
    ] satisfies Record<string, OpenAPIV3_1.SchemaObject>[]) {
      expect(convert({ components: { schemas: pets } }).components?.schemas).toEqual(pets)
    }
    // Copies of copies would make a deep schema many times as large.
    const nested = {
      type: 'object',
      properties: { inner: { ...base, oneOf: [a, b] } },
    } satisfies OpenAPIV3_1.SchemaObject
    const inner = { oneOf: [{ allOf: [base, a] }, { allOf: [base, b] }] }
    expect(downgradeSchemaV31ToV30({ ...nested, oneOf: [a, b] })).toEqual({
      ...nested,
      properties: { inner },
      oneOf: [a, b],
    })
  })

  it('drops an anyOf whose branches all hold only format, as Zod 3 writes an IP address', () => {
    const anyOf = [{ format: 'ipv4' }, { format: 'ipv6' }]
    expect(downgradeSchemaV31ToV30({ type: 'string', anyOf })).toEqual({ type: 'string' })
    expect(
      downgradeSchemaV31ToV30({ anyOf: [{ type: 'string', anyOf }, { type: 'null' }] }),
    ).toEqual({ type: 'string', nullable: true })
    // An email or an empty string, where the format is meant to reject values.
    const email: OpenAPIV3_1.SchemaObject = {
      type: 'string',
      anyOf: [{ format: 'email' }, { maxLength: 0 }],
    }
    expect(downgradeSchemaV31ToV30(email)).toEqual({
      type: 'string',
      anyOf: [
        { type: 'string', format: 'email' },
        { type: 'string', maxLength: 0 },
      ],
    })
    const described = { anyOf: [{ format: 'ipv4', description: 'd' }, { format: 'ipv6' }] }
    expect(downgradeSchemaV31ToV30(described)).toEqual(described)
    expect(downgradeSchemaV31ToV30({ type: 'string', anyOf: [{ format: 'ipv4' }] })).toEqual({
      type: 'string',
      format: 'ipv4',
    })
  })

  it('names a type or a $ref once in an anyOf, as a tuple of a string and a union of a number and a string', () => {
    const number = { type: 'number' } as const
    const string = { type: 'string' } as const
    // Pydantic's `tuple[str, float | str]`. JSON holds the type in two objects.
    expect(
      downgradeSchemaV31ToV30({
        type: 'array',
        prefixItems: [string, { anyOf: [number, { ...string }] }],
      }),
    ).toEqual({ type: 'array', items: {} })
    expect(
      downgradeSchemaV31ToV30({
        type: 'array',
        prefixItems: [string, { anyOf: [number, { ...string }] }],
        maxItems: 2,
      }),
    ).toEqual({ type: 'array', maxItems: 2, items: { oneOf: [string, number] } })
    const ref = { $ref: '#/components/schemas/A' }
    expect(downgradeSchemaV31ToV30({ anyOf: [ref, string, { ...ref, description: 'd' }] })).toEqual(
      {
        anyOf: [ref, string],
      },
    )
    // Two described ones, which differ until each gives way to its bare `$ref`.
    expect(
      downgradeSchemaV31ToV30({
        anyOf: [
          { ...ref, description: 'a' },
          { ...ref, description: 'b' },
        ],
      }),
    ).toEqual(ref)
    // A file named `string`.
    const file = { anyOf: [string, number, { $ref: 'string' }] }
    expect(downgradeSchemaV31ToV30(file)).toEqual(file)
    // Not a branch with other keywords, and not in a `oneOf`.
    const long = { type: 'string', minLength: 9 } as const
    const others = { anyOf: [{ ...string, title: 'A' }, number, long] }
    expect(downgradeSchemaV31ToV30(others)).toEqual(others)
    const one = { oneOf: [string, number, { ...string, title: 'A' }] }
    expect(downgradeSchemaV31ToV30(one)).toEqual(one)
  })

  it('drops a branch of an anyOf that only limits a type beside it, as in str | datetime', () => {
    const string = { type: 'string' } as const
    const number = { type: 'number' } as const
    const date = { type: 'string', format: 'date-time' } as const
    const none = { type: 'null' } as const
    const cases: [OpenAPIV3_1.SchemaObject, OpenAPIV3_0.SchemaObject][] = [
      [
        { anyOf: [date, string], title: 'At' },
        { ...string, title: 'At' },
      ],
      [{ anyOf: [string, date, none] }, { ...string, nullable: true }],
      [{ anyOf: [{ ...string, pattern: '^a', minLength: 2 }, string] }, string],
      [{ anyOf: [{ type: 'integer', minimum: 1 }, number] }, number],
      [{ anyOf: [{ type: 'integer', minimum: 1 }, { type: 'integer' }] }, { type: 'integer' }],
      [{ anyOf: [date, number, string] }, { oneOf: [number, string] }],
      [{ not: { anyOf: [date, string] } }, { not: string }],
      // Litestar writes a `oneOf`, which rejects a date, as both match it.
      [{ oneOf: [date, string] }, string],
      [{ oneOf: [string, date, number, none] }, { oneOf: [string, number, onlyNull] }],
      [{ not: { oneOf: [date, string] } }, {}],
      // It also writes `bytes | str` so, which rejects every string.
      [{ oneOf: [string, string, none] }, { ...string, nullable: true }],
    ]
    for (const [schema, expected] of cases) {
      expect(downgradeSchemaV31ToV30(schema)).toEqual(expected)
    }
    // Each means something else, or says more.
    for (const schema of [
      { oneOf: [{ ...date, pattern: '^2' }, string] },
      { oneOf: [{ ...date, description: 'a' }, string] },
      { oneOf: [{ ...string, enum: ['a'] }, string] },
      { anyOf: [{ ...date, description: 'a' }, string] },
      { anyOf: [date, { ...string, description: 'a' }] },
      { anyOf: [{ ...string, enum: ['a'] }, string] },
    ]) {
      expect(downgradeSchemaV31ToV30(schema)).toEqual({ ...schema, type: 'string' })
    }
    const file = { type: 'string', contentMediaType: 'image/png' } as const
    expect(downgradeSchemaV31ToV30({ anyOf: [file, string] })).toEqual({
      anyOf: [{ type: 'string', format: 'binary' }, string],
    })
  })

  it('drops an anyOf branch equal to the one before it, as oRPC 1.x files with several media types become', () => {
    // oRPC 1.x's Zod 4 converter for `z.file().mime(['application/pdf', 'image/png'])`.
    const file: OpenAPIV3_1.SchemaObject = {
      anyOf: [
        { type: 'string', contentMediaType: 'application/pdf' },
        { type: 'string', contentMediaType: 'image/png' },
      ],
    }
    const binary = { type: 'string', format: 'binary' }
    expect(downgradeSchemaV31ToV30(file)).toEqual(binary)
    expect(downgradeSchemaV31ToV30({ ...file, description: 'd' })).toEqual({
      ...binary,
      description: 'd',
    })
    // `.nullable()`, which then merges as a pair.
    expect(downgradeSchemaV31ToV30({ anyOf: [file, { type: 'null' }] })).toEqual({
      ...binary,
      nullable: true,
    })
    // The branches left merge as before.
    expect(
      downgradeSchemaV31ToV30({ anyOf: [...file.anyOf!, { type: 'integer' }, { type: 'null' }] }),
    ).toEqual({
      oneOf: [binary, { type: 'integer' }, onlyNull],
    })
    // Branches of several keywords are only compared with their neighbors.
    const [pdf, png] = file.anyOf!
    expect(downgradeSchemaV31ToV30({ anyOf: [pdf!, { type: 'integer' }, png!] })).toEqual({
      anyOf: [binary, { type: 'integer' }, binary],
    })
    const ref = { $ref: '#/components/schemas/A' }
    expect(downgradeSchemaV31ToV30({ anyOf: [ref, ref] })).toEqual(ref)
    // 3.0 ignores the siblings of a `$ref`.
    expect(downgradeSchemaV31ToV30({ anyOf: [ref, ref], description: 'd' })).toEqual({
      allOf: [ref],
      description: 'd',
    })
    // A lone branch takes the limits beside it, as Litestar writes for an optional
    // field, but not another value of one it has.
    expect(downgradeSchemaV31ToV30({ ...file, minLength: 1 })).toEqual({ ...binary, minLength: 1 })
    expect(
      downgradeSchemaV31ToV30({
        oneOf: [{ type: 'array', items: { type: 'integer' }, maxItems: 3 }],
        minItems: 1,
        maxItems: 3,
      }),
    ).toEqual({ type: 'array', items: { type: 'integer' }, minItems: 1, maxItems: 3 })
    expect(
      downgradeSchemaV31ToV30({ oneOf: [{ type: 'array', maxItems: 3 }], maxItems: 2 }),
    ).toEqual({ oneOf: [{ type: 'array', items: {}, maxItems: 3 }], maxItems: 2 })
    const described = { type: 'string', description: 'b' } as const
    expect(downgradeSchemaV31ToV30({ anyOf: [described, described], description: 'a' })).toEqual({
      type: 'string',
      description: 'a',
    })
    expect(downgradeSchemaV31ToV30({ anyOf: [described, described], description: 'b' })).toEqual(
      described,
    )
    // Null once, as Effect writes a nullish union with null twice.
    const refB = { $ref: '#/components/schemas/B' }
    const nullBranch = onlyNull
    expect(
      downgradeSchemaV31ToV30({ anyOf: [ref, refB, { type: 'null' }, { type: 'null' }] }),
    ).toEqual({ anyOf: [ref, refB, nullBranch] })
    expect(
      downgradeSchemaV31ToV30({
        anyOf: [ref, refB, { type: 'null', description: 'a' }, { type: 'null', description: 'b' }],
      }),
    ).toEqual({
      anyOf: [ref, refB, { ...nullBranch, description: 'a' }, { ...nullBranch, description: 'b' }],
    })
    expect(
      downgradeSchemaV31ToV30({ anyOf: [ref, { type: 'null' }, refB, { type: 'null' }] }),
    ).toEqual({ anyOf: [ref, refB, nullBranch] })
    // Other `enum`s that are copies still differ.
    const list = { type: 'array', items: {}, enum: [['a']] }
    expect(
      downgradeSchemaV31ToV30({ anyOf: [ref, { type: 'array', enum: [['a']] }, list] } as any),
    ).toEqual({ anyOf: [ref, list, list] })
    // A `oneOf` rejects a value that two branches match.
    expect(downgradeSchemaV31ToV30({ oneOf: file.anyOf })).toEqual({ oneOf: [binary, binary] })
  })

  it('replaces a union of one member with it, as oRPC 1.x, Valibot, and NetBird write one', () => {
    const ref = { $ref: '#/components/schemas/A' }
    for (const key of ['anyOf', 'oneOf'] as const) {
      expect(downgradeSchemaV31ToV30({ [key]: [{ type: 'string' }] })).toEqual({ type: 'string' })
      expect(downgradeSchemaV31ToV30({ [key]: [{ const: 'a' }], title: 'T' })).toEqual({
        title: 'T',
        type: 'string',
        enum: ['a'],
      })
      expect(downgradeSchemaV31ToV30({ [key]: [ref] })).toEqual(ref)
      expect(downgradeSchemaV31ToV30({ [key]: [ref], description: 'd' })).toEqual({
        allOf: [ref],
        description: 'd',
      })
      // Code generators read the tag from the union.
      const tagged = { [key]: [ref], discriminator: { propertyName: 'kind' } }
      expect(downgradeSchemaV31ToV30(tagged)).toEqual(tagged)
    }
  })

  it('puts the only schema in a union or an allOf in its place, as Kiota gives several of them one class', () => {
    const object = { type: 'object', description: 'A', properties: { a: {} } } as const
    for (const key of ['allOf', 'anyOf', 'oneOf']) {
      expect(downgradeSchemaV31ToV30({ [key]: [object] })).toStrictEqual(object)
      expect(downgradeSchemaV31ToV30({ description: 'B', [key]: [object] })).toStrictEqual({
        ...object,
        description: 'B',
      })
      expect(downgradeSchemaV31ToV30({ type: 'object', [key]: [object] })).toStrictEqual(object)
      // OpenID4VP writes one without a `type`, which NSwag writes as a type it never defines.
      expect(
        downgradeSchemaV31ToV30({ type: 'object', [key]: [{ required: ['a'] }] }),
      ).toStrictEqual({ type: 'object', required: ['a'] })
      // Discord writes an enum of one value this way.
      expect(
        downgradeSchemaV31ToV30({
          type: 'integer',
          format: 'int32',
          [key]: [{ const: 4, title: 'GUILD' }],
        }),
      ).toStrictEqual({ type: 'integer', format: 'int32', enum: [4], title: 'GUILD' })
      // Other keywords beside it stay out of it, and so does a null that a `type` there rejects.
      const kept: OpenAPIV3_1.SchemaObject[] = [
        { required: ['a'], [key]: [object] },
        { type: 'object', [key]: [{ type: 'object', nullable: true }] },
        { type: 'integer', format: 'int32', [key]: [{ type: 'integer', format: 'int64' }] },
      ]
      for (const schema of kept) {
        expect(downgradeSchemaV31ToV30(schema)).toStrictEqual(schema)
      }
    }
  })

  it('drops a union branch that matches nothing, as oRPC 1.x and Zod write undefined', () => {
    const never = { not: {} }
    const ref = { $ref: '#/components/schemas/A' }
    const refB = { $ref: '#/components/schemas/B' }
    for (const key of ['anyOf', 'oneOf'] as const) {
      expect(downgradeSchemaV31ToV30({ [key]: [{ type: 'string' }, never] })).toEqual({
        type: 'string',
      })
      expect(downgradeSchemaV31ToV30({ [key]: [never, ref] })).toEqual(ref)
      expect(downgradeSchemaV31ToV30({ [key]: [ref, never], description: 'd' })).toEqual({
        allOf: [ref],
        description: 'd',
      })
      expect(
        downgradeSchemaV31ToV30({ [key]: [{ type: 'string' }, { type: 'null' }, never] }),
      ).toEqual({ type: 'string', nullable: true })
      expect(downgradeSchemaV31ToV30({ [key]: [ref, refB, false] })).toEqual({ [key]: [ref, refB] })
      // oRPC 1.x writes an empty output this way, which still rejects every value.
      expect(downgradeSchemaV31ToV30({ [key]: [never, never] })).toEqual(never)
      // Not annotations, so the branch stays beside them.
      expect(downgradeSchemaV31ToV30({ [key]: [ref, never], minLength: 1 })).toEqual({
        [key]: [ref],
        minLength: 1,
      })
    }
    // oRPC 1.x writes an optional nullable value in two steps.
    expect(downgradeSchemaV31ToV30({ anyOf: [{ anyOf: [ref, { type: 'null' }] }, never] })).toEqual(
      { anyOf: [ref, onlyNull] },
    )
  })

  it('describes a branch for any value beside an object, as Zod writes z.union([User, z.unknown()])', () => {
    const User = { type: 'object', properties: { id: { type: 'string' } } } as const
    const ref = { $ref: '#/components/schemas/User' }
    const both = { allOf: [ref, { $ref: '#/components/schemas/Union' }] }
    const open = {}
    const titled = { title: 'Any' }
    const described = { description: 'Any' }
    const { schemas } = convert({
      components: {
        schemas: {
          User,
          Union: { anyOf: [ref, open] },
          Titled: { anyOf: [titled, User] },
          // Null would match two branches of a `oneOf`.
          One: { oneOf: [User, open] },
          Described: { anyOf: [described, ref, { type: 'null' }] },
          Joined: { anyOf: [both, open] },
          // A branch may stand elsewhere too, where it stays as it is.
          Items: { type: 'array', items: open },
          // Beside no object, more clients would lose values than gain some.
          Scalar: { anyOf: [{ type: 'string' }, open] },
          Named: { anyOf: [{ $ref: '#/components/schemas/Text' }, open] },
          Text: { type: 'string' },
        },
      },
    }).components as { schemas: Record<string, unknown> }
    expect(schemas).toEqual({
      User,
      Union: { anyOf: [ref, { description: '' }, onlyNull] },
      Titled: { anyOf: [{ title: 'Any', description: '' }, User, onlyNull] },
      One: { oneOf: [User, {}] },
      Described: { anyOf: [described, ref, onlyNull] },
      Joined: { anyOf: [both, { description: '' }, onlyNull] },
      Items: { type: 'array', items: {} },
      Scalar: { anyOf: [{ type: 'string' }, {}] },
      Named: { anyOf: [{ $ref: '#/components/schemas/Text' }, {}] },
      Text: { type: 'string' },
    })
    expect(open).toEqual({})
  })

  it('drops allOf members left empty, as an if and then in each member become', () => {
    const rule = (a: string, b: string): OpenAPIV3_1.SchemaObject => ({
      if: { properties: { plan: { const: a } }, required: ['plan'] },
      then: { properties: { lifetime: { const: b } } },
    })
    expect(
      downgradeSchemaV31ToV30({
        type: 'object',
        properties: { plan: { type: 'string' } },
        allOf: [rule('free', 'no'), rule('paid', 'yes')],
      }),
    ).toEqual({ type: 'object', properties: { plan: { type: 'string' } } })
    expect(
      downgradeSchemaV31ToV30({
        allOf: [{ $comment: 'c' }, { type: 'string' }, {}, rule('a', 'b')],
      }),
    ).toEqual({ type: 'string' })
    // Also once a union of such members, or of one and null, merges into one.
    expect(
      downgradeSchemaV31ToV30({
        type: 'object',
        allOf: [
          { anyOf: [rule('a', 'b'), { type: 'null' }] },
          { anyOf: [rule('a', 'b'), rule('a', 'b')] },
        ],
      }),
    ).toEqual({ type: 'object' })
    expect(
      downgradeSchemaV31ToV30({ allOf: [{ allOf: [rule('a', 'b')] }, { minLength: 1 }] }),
    ).toEqual({ minLength: 1 })
    // An anyOf or oneOf branch that matches every value stays.
    expect(downgradeSchemaV31ToV30({ anyOf: [rule('a', 'b'), { type: 'string' }] })).toEqual({
      anyOf: [{}, { type: 'string' }],
    })
  })

  it('drops a type that no branch of the union beside it has', () => {
    const text = { $ref: '#/components/schemas/Text' }
    const branches: OpenAPIV3_1.SchemaObject[] = [{ type: 'string' }, { type: 'integer' }]
    const union = { oneOf: branches }
    const schemas = (values: Record<string, unknown>) =>
      convert({ components: { schemas: { Text: { type: 'string' }, ...values } } } as any)
        .components?.schemas
    expect(
      schemas({
        Id: { type: 'object', description: 'd', ...union },
        Ref: { type: 'object', anyOf: [text, { type: 'boolean' }] },
        Nullable: { type: 'object', oneOf: [text, { type: 'null' }] },
        // Nothing but the string matched it, so it takes no integer.
        Not: { not: { type: 'object', ...union } },
        // One branch has it, or something else stands beside it.
        Same: { type: 'number', ...union },
        Beside: { type: 'object', required: ['a'], ...union },
        Unknown: { type: 'object', anyOf: [{}, { type: 'string' }] },
        Any: { type: 'object', anyOf: [true, { type: 'string' }] },
        // The `type` beside this `$ref` makes a list of its target.
        List: { type: 'object', anyOf: [{ ...text, type: 'array' }, { type: 'string' }] },
      }),
    ).toEqual({
      Text: { type: 'string' },
      Id: { description: 'd', ...union },
      Ref: { oneOf: [text, { type: 'boolean' }] },
      Nullable: { oneOf: [text, onlyNull] },
      Not: {},
      Same: { type: 'number', ...union },
      Beside: { type: 'object', required: ['a'], ...union },
      Unknown: { type: 'object', anyOf: [{}, { type: 'string' }] },
      Any: { type: 'object', anyOf: [{}, { type: 'string' }] },
      List: { type: 'object', oneOf: [{ type: 'array', items: text }, { type: 'string' }] },
    })
  })

  it('drops a list of types that only repeats those of the union beside it', () => {
    const type = ['string', 'null']
    const text = { $ref: '#/components/schemas/Text' }
    const alias = { $ref: '#/components/schemas/Alias' }
    const nullable = { type, anyOf: [{ type: 'string' }, { type: 'null' }] }
    const schemas = {
      Text: { type: 'string' },
      Alias: text,
      Use: { type, description: 'd', anyOf: [alias, { type: 'null' }] },
      // Nothing gets looser, so what holds it keeps its meaning.
      Not: { not: nullable },
    }
    expect(convert({ components: { schemas } } as any).components?.schemas).toEqual({
      Text: { type: 'string' },
      Alias: text,
      Use: { description: 'd', anyOf: [alias, onlyNull] },
      Not: { not: { type: 'string', nullable: true } },
    })
  })

  it('keeps an anyOf where a wrong type in a branch goes', () => {
    const short = { type: 'string', maxLength: 4 }
    const least = { type: 'number', minimum: 4 }
    const downgrade = (...oneOf: unknown[]) => downgradeSchemaV31ToV30({ oneOf } as never)
    expect(downgrade({ type: 'date' }, short)).toEqual({ anyOf: [{}, short] })
    expect(downgrade({ type: 'int' }, least)).toEqual({
      type: 'number',
      anyOf: [{ type: 'integer' }, least],
    })
    expect(downgrade({ type: 'object', anyOf: [{ type: 'string' }] }, short)).toEqual({
      type: 'string',
    })
    // A list of `Item`, which can be null in 3.0.
    const ref = (name: string, type: string) => ({
      $ref: `#/components/schemas/${name}`,
      type: [type, 'null'],
    })
    const schemas = {
      Item: { type: 'number' },
      Items: { oneOf: [{ type: 'object' }, ref('Item', 'array')] },
      Owner: { oneOf: [ref('Items', 'string'), { type: 'null' }] },
    }
    expect(convert({ components: { schemas } } as any).components?.schemas?.Owner).toEqual({
      anyOf: [
        { type: 'string', nullable: true, allOf: [{ $ref: '#/components/schemas/Items' }] },
        onlyNull,
      ],
    })
    // One that holds itself.
    const self = { $ref: '#/components/schemas/Self', type: 'array' }
    const Self = { type: 'integer', oneOf: [self, { type: 'null' }] }
    expect(() => convert({ components: { schemas: { Self } } } as any)).not.toThrow()
  })
})
