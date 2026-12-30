import { downgradeSchemaV31ToV30, downgradeSpecV31ToV30 } from '@openapi-spec/downgrader'
import type * as OpenAPIV3_0 from '@openapi-spec/types/v3.0'
import type * as OpenAPIV3_1 from '@openapi-spec/types/v3.1'

import { convert, onlyNull } from './shared'

describe('downgradeSchemaV31ToV30', () => {
  describe('type', () => {
    it('marks null with nullable', () => {
      expect(downgradeSchemaV31ToV30({ type: ['string', 'null'] })).toEqual({
        type: 'string',
        nullable: true,
      })
      expect(downgradeSchemaV31ToV30({ type: 'integer' })).toEqual({ type: 'integer' })
    })

    it('keeps a single type where it was written', () => {
      const keys = (schema: OpenAPIV3_1.SchemaObject) =>
        Object.keys(downgradeSchemaV31ToV30(schema))
      expect(keys({ type: 'string', minLength: 1, const: 'a' })).toEqual([
        'type',
        'minLength',
        'enum',
      ])
      expect(keys({ type: ['object', 'null'], properties: {} })).toEqual([
        'type',
        'properties',
        'nullable',
      ])
    })

    it('keeps a 3.0-style nullable written beside a type, which only 3.0 gives meaning', () => {
      const schema = (fields: Record<string, unknown>) =>
        downgradeSchemaV31ToV30(fields as OpenAPIV3_1.SchemaObject)
      expect(schema({ type: 'string', nullable: true })).toEqual({ type: 'string', nullable: true })
      expect(schema({ type: ['string', 'number'], nullable: true })).toEqual({
        oneOf: [{ type: 'string' }, { type: 'number' }, onlyNull],
      })
      expect(schema({ nullable: true })).toEqual({})
      expect(schema({ type: 'string', nullable: false })).toEqual({ type: 'string' })
      // Beside a `type` list that holds null, it adds nothing, so a `oneOf` with a `$ref` to it stays.
      const branches = [{ $ref: '#/components/schemas/T' }, { type: 'integer' as const }]
      expect(
        convert({
          components: {
            schemas: { T: { type: ['array', 'null'], nullable: true }, N: { oneOf: branches } },
          },
        }).components?.schemas?.N,
      ).toEqual({ oneOf: branches })
      const pet = '#/components/schemas/Pet'
      expect(schema({ $ref: pet, nullable: false })).toStrictEqual({ $ref: pet })
      // Identifiers 3.0 lacks, as zod-to-json-schema writes `definitions` beside a
      // `$ref`, leave it bare too.
      expect(
        schema({
          $ref: pet,
          $comment: 'c',
          $anchor: 'a',
          $dynamicAnchor: 'd',
          $id: 'https://example.com/pet',
          $schema: 'https://json-schema.org/draft/2020-12/schema',
          $vocabulary: {},
          $defs: { A: {} },
          definitions: { B: {} },
          nullable: false,
        }),
      ).toStrictEqual({ $ref: pet })
      // A discriminator maps only to the `$ref`s among its branches.
      const discriminator = { propertyName: 'type' }
      expect(
        schema({ oneOf: [{ $ref: pet, nullable: false, description: 'd' }], discriminator }),
      ).toStrictEqual({ oneOf: [{ $ref: pet }], discriminator })
      // It admits null, which the 3.1 branch did not, so the branches can overlap,
      // and the `anyOf` the `oneOf` becomes takes the branch in place of the pair.
      expect(schema({ oneOf: [{ type: 'string', nullable: true }, { type: 'null' }] })).toEqual({
        type: 'string',
        nullable: true,
      })
    })

    it('turns several types into a union, moving items into the array branch', () => {
      expect(
        downgradeSchemaV31ToV30({
          type: ['array', 'string', 'null'],
          items: { type: 'number' },
          maxLength: 3,
        }),
      ).toEqual({
        oneOf: [
          { type: 'array', items: { type: 'number' } },
          { type: 'string', maxLength: 3 },
          onlyNull,
        ],
      })
    })

    it('moves each keyword of a list of types into the branch of its type', () => {
      const array = { items: { type: 'string' }, minItems: 1, maxItems: 2, uniqueItems: true }
      const number = { multipleOf: 2 }
      const string = { minLength: 1, maxLength: 2, pattern: 'a' }
      expect(
        downgradeSchemaV31ToV30({
          type: ['array', 'number', 'string', 'boolean'],
          ...array,
          ...number,
          exclusiveMinimum: 1,
          exclusiveMaximum: 9,
          ...string,
        } as never),
      ).toEqual({
        oneOf: [
          { type: 'array', ...array },
          {
            type: 'number',
            ...number,
            minimum: 1,
            exclusiveMinimum: true,
            maximum: 9,
            exclusiveMaximum: true,
          },
          { type: 'string', ...string },
          { type: 'boolean' },
        ],
      })
      expect(downgradeSchemaV31ToV30({ type: ['integer', 'string'], format: 'int64' })).toEqual({
        format: 'int64',
        oneOf: [{ type: 'integer', format: 'int64' }, { type: 'string' }],
      })
    })

    it('turns a union of an object and other types into oneOf, which OpenAPI Generator reads as the object otherwise', () => {
      type Schema = Exclude<OpenAPIV3_1.SchemaObject, boolean>
      const text: Schema = { type: 'string' }
      const pet: Schema = { type: 'object', properties: { name: text } }
      const ref = { $ref: '#/components/schemas/Pet' }
      const key = (
        anyOf: OpenAPIV3_1.SchemaObject[],
        Pet: OpenAPIV3_1.SchemaObject = pet,
      ): string => {
        const { Use } = convert({
          components: { schemas: { Pet, Use: { properties: { v: { anyOf } } } } },
        }).components!.schemas! as Record<string, OpenAPIV3_0.SchemaObject>
        return Object.keys(Use!.properties!.v!).join()
      }
      const list = (items: OpenAPIV3_1.SchemaObject): Schema => ({
        type: 'array',
        items,
      })
      const map = (values: OpenAPIV3_1.SchemaObject): Schema => ({
        type: 'object',
        additionalProperties: values,
      })
      const none: Schema = { type: 'null' }
      expect(downgradeSchemaV31ToV30({ anyOf: [pet, text, none] })).toEqual({
        oneOf: [pet, text, onlyNull],
      })
      expect(key([text, ref])).toBe('oneOf')
      expect(key([ref, list(ref), none])).toBe('oneOf')
      expect(key([ref, list({})])).toBe('oneOf')
      expect(key([{ allOf: [ref, pet] }, { type: 'number' }])).toBe('oneOf')
      for (const values of [true, {}, text]) {
        expect(key([map(values), text])).toBe('oneOf')
      }
      // A `$ref` to one of the other types counts as that type.
      expect(key([ref, { type: 'number' }], text)).toBe('oneOf')
      expect(key([list(ref), ref, none], { type: 'string', enum: ['a'] })).toBe('oneOf')
      // A value, or null, could match two branches.
      expect(key([pet, ref, text])).toBe('anyOf')
      expect(key([ref, { type: 'number' }], { type: 'integer' })).toBe('anyOf,type')
      expect(key([ref, { type: 'number' }], { type: ['string', 'null'] })).toBe('anyOf')
      expect(key([ref, { type: 'number' }], { ...text, nullable: true })).toBe('anyOf')
      expect(key([ref, text], {})).toBe('anyOf')
      const nullable = { ...pet, nullable: true } as Schema
      expect(key([ref, text, none], nullable)).toBe('anyOf')
      expect(key([{ allOf: [nullable, { minProperties: 1 }] }, text, none])).toBe('anyOf')
      // The Java client reads a string as such an object too, unless it takes any property.
      for (const free of [{ properties: {} }, { additionalProperties: false }]) {
        expect(key([{ type: 'object', ...free }, text])).toBe('anyOf')
      }
      const free: Schema = { type: 'object', description: 'a' }
      expect(downgradeSchemaV31ToV30({ anyOf: [free, text] })).toEqual({
        oneOf: [{ ...free, additionalProperties: true }, text],
      })
      expect(free).toEqual({ type: 'object', description: 'a' })
      // The Rust client does not compile a `oneOf` of it and a list of anything.
      expect(key([free, text, list({})])).toBe('anyOf')
      expect(key([free, text, ref], list({}))).toBe('anyOf')
      // Nor `typescript-fetch` one with a list of such a `oneOf`.
      expect(downgradeSchemaV31ToV30({ anyOf: [text, list({ anyOf: [free, text] })] })).toEqual({
        oneOf: [text, list({ anyOf: [free, text] })],
      })
      // A union joins the one around it, so it stays beside a list there too.
      expect(key([{ anyOf: [free, text] }, list({})])).toBe('anyOf')
      // A nullable list is no union.
      const nullableList = { anyOf: [list({ anyOf: [free, text] }), none] }
      expect(downgradeSchemaV31ToV30(nullableList)).toHaveProperty('items.oneOf')
      // Clients do not compile a `oneOf` with one of these.
      const union: Schema = { anyOf: [ref, text] }
      const branches: Schema[] = [
        { ...pet, oneOf: [{ required: ['name'] }, { minProperties: 2 }] },
        map(pet),
        map({ type: 'number' }),
      ]
      for (const branch of branches) {
        expect(key([branch, text])).toBe('anyOf')
      }
      const others: Schema[] = [
        { type: 'string', format: 'date-time' },
        { ...list(text), uniqueItems: true },
        list(union),
      ]
      for (const branch of others) {
        expect(key([pet, branch])).toBe('anyOf')
        expect(key([pet, ref], branch)).toBe('anyOf')
      }
    })

    it('puts null last in a union, which mock servers otherwise answer with', () => {
      const ref = { $ref: '#/components/schemas/Pet' }
      const refB = { $ref: '#/components/schemas/User' }
      for (const key of ['anyOf', 'oneOf']) {
        expect(downgradeSchemaV31ToV30({ [key]: [ref, { type: 'null' }, refB] })).toEqual({
          [key]: [ref, refB, onlyNull],
        })
      }
    })

    it('drops a list of every type, as Payload writes a JSON field', () => {
      const type = ['object', 'array', 'string', 'number', 'boolean', 'null'] as const
      expect(downgradeSchemaV31ToV30({ type: [...type], description: 'Any JSON' })).toEqual({
        description: 'Any JSON',
      })
      expect(downgradeSchemaV31ToV30({ type: ['integer', ...type], default: null })).toEqual({
        default: null,
      })
      // YAML reads an unquoted null as the value.
      expect(downgradeSchemaV31ToV30({ type: [...type.slice(0, 5), null] } as never)).toEqual({})
      // The `items` still apply to an array alone.
      expect(
        downgradeSchemaV31ToV30({ type: [...type], items: { type: 'string' } }),
      ).toHaveProperty('anyOf')
      // Null is rejected here.
      expect(downgradeSchemaV31ToV30({ type: type.slice(0, 5) })).toHaveProperty('anyOf')
    })

    it('drops a union of every type, as Connect writes a google.protobuf.Value', () => {
      const branches = [
        { type: 'null' },
        { type: 'number' },
        { type: 'string', title: 'Text' },
        { type: 'boolean' },
        { type: 'array' },
        { type: 'object', additionalProperties: true },
      ] as const
      for (const key of ['anyOf', 'oneOf']) {
        const union = (...members: object[]) =>
          downgradeSchemaV31ToV30({ description: 'Any JSON', [key]: members })
        expect(union(...branches)).toEqual({ description: 'Any JSON' })
        // Each of these rejects a value.
        expect(union(...branches.slice(1))).not.toEqual({ description: 'Any JSON' })
        expect(
          union(...branches.slice(0, 5), { type: 'object', additionalProperties: false }),
        ).not.toEqual({ description: 'Any JSON' })
        expect(
          union(...branches.slice(0, 4), { type: 'array', minItems: 1 }, { type: 'object' }),
        ).not.toEqual({ description: 'Any JSON' })
        expect(
          union(...branches.slice(0, 4), { type: 'array', uniqueItems: true }, { type: 'object' }),
        ).not.toEqual({ description: 'Any JSON' })
      }
      expect(downgradeSchemaV31ToV30({ oneOf: [...branches, { type: 'integer' }] })).toEqual({})
    })

    it('drops a union of every type whose arrays and objects hold it, as z.json() writes one', () => {
      const json = (ref: string, rest: object = {}): OpenAPIV3_1.SchemaObject => ({
        anyOf: [
          { type: 'string' },
          { type: 'number' },
          { type: 'boolean' },
          { type: 'null' },
          { type: 'array', items: { $ref: ref } },
          { type: 'object', additionalProperties: { $ref: ref } },
        ],
        ...rest,
      })
      expect(downgradeSchemaV31ToV30(json('#', { description: 'Any JSON' }))).toEqual({
        description: 'Any JSON',
      })
      // TypeBox writes a recursive schema with an `$id`.
      expect(downgradeSchemaV31ToV30(json('T0', { $id: 'T0' }))).toEqual({})
      // Inside an array, this one still rejects a string of three characters.
      expect(downgradeSchemaV31ToV30(json('#', { maxLength: 2 }))).toHaveProperty('anyOf')
      const self = '#/components/schemas/Json'
      const text = '#/components/schemas/Text'
      const schemas = convert({
        components: {
          schemas: {
            Json: json(self),
            Other: json(text),
            Text: { type: 'string' },
            Nullable: { anyOf: [{ $ref: self }, { type: 'null' }] },
          },
        },
      }).components?.schemas
      expect(schemas?.Json).toEqual({})
      expect(schemas?.Other).toHaveProperty('anyOf')
      expect(schemas?.Nullable).toEqual({ $ref: self })
    })

    it('moves the object keywords into the object branch, as WordPress writes a theme feature', () => {
      const properties = { 'default-image': { type: 'string' } } as const
      expect(
        downgradeSchemaV31ToV30({
          type: ['boolean', 'object'],
          default: false,
          properties,
          required: ['default-image'],
          additionalProperties: false,
          minProperties: 1,
          maxProperties: 2,
        }),
      ).toEqual({
        default: false,
        oneOf: [
          { type: 'boolean' },
          {
            type: 'object',
            properties,
            required: ['default-image'],
            additionalProperties: false,
            minProperties: 1,
            maxProperties: 2,
          },
        ],
      })
      // As Litestar writes it, and with the `additionalProperties` that `patternProperties` becomes.
      expect(
        downgradeSchemaV31ToV30({
          type: ['null', 'object', 'array'],
          additionalProperties: {},
          items: { type: 'string' },
        }),
      ).toStrictEqual({
        oneOf: [
          { type: 'object', additionalProperties: {} },
          { type: 'array', items: { type: 'string' } },
          onlyNull,
        ],
      })
      expect(
        downgradeSchemaV31ToV30({ type: ['object', 'string'], patternProperties: { '^a': {} } }),
      ).toStrictEqual({
        oneOf: [{ type: 'object', additionalProperties: true }, { type: 'string' }],
      })
      expect(
        downgradeSchemaV31ToV30({
          allOf: [{ anyOf: [{ type: 'object' }, { type: 'string' }] }, { required: ['a'] }],
        }),
      ).toStrictEqual({
        allOf: [
          { oneOf: [{ type: 'object', additionalProperties: true }, { type: 'string' }] },
          { required: ['a'] },
        ],
      })
    })

    it('writes a map beside another type as a oneOf only where clients compile it', () => {
      const keyFor = (additionalProperties: OpenAPIV3_1.SchemaObject) =>
        Object.keys(
          downgradeSchemaV31ToV30({
            anyOf: [{ type: 'string' }, { type: 'object', additionalProperties }],
          }),
        )
      for (const type of ['boolean', 'integer', 'string'] as const) {
        expect(keyFor({ type })).toEqual(['oneOf'])
        expect(keyFor({ type: 'array', items: { type } })).toEqual(['oneOf'])
      }
      expect(keyFor({ type: 'array' })).toEqual(['oneOf'])
      for (const type of ['number', 'object'] as const) {
        expect(keyFor({ type })).toEqual(['anyOf'])
        expect(keyFor({ type: 'array', items: { type } })).toEqual(['anyOf'])
      }
      expect(keyFor({ type: 'array', items: { type: 'string', format: 'date-time' } })).toEqual([
        'anyOf',
      ])
    })

    it('nests the type anyOf in allOf when the schema has its own anyOf', () => {
      expect(
        downgradeSchemaV31ToV30({
          type: ['string', 'number'],
          anyOf: [{ minLength: 1 }, { minimum: 1 }],
        }),
      ).toEqual({
        anyOf: [{ minLength: 1 }, { minimum: 1 }],
        allOf: [{ anyOf: [{ type: 'string' }, { type: 'number' }] }],
      })
    })

    it('turns a union of scalar types into oneOf, which NSwag reads as the first type', () => {
      const inner: OpenAPIV3_1.SchemaObject = {
        oneOf: [{ type: 'string' }, { type: 'number' }, { type: 'null' }],
      }
      expect(downgradeSchemaV31ToV30({ anyOf: [inner, { type: 'boolean' }] })).toHaveProperty(
        'oneOf.length',
        4,
      )
      const pattern = '^-?(?:0|[1-9]\\d*)$'
      // ASP.NET Core writes a number that may come as a string this way.
      expect(
        downgradeSchemaV31ToV30({
          type: ['integer', 'string'],
          format: 'int32',
          exclusiveMinimum: 1,
          maximum: 9,
          pattern,
        }),
      ).toEqual({
        format: 'int32',
        oneOf: [
          { type: 'integer', format: 'int32', minimum: 1, exclusiveMinimum: true, maximum: 9 },
          { type: 'string', pattern },
        ],
      })
      // Only a number format says something about the number.
      expect(downgradeSchemaV31ToV30({ type: ['number', 'string'], format: 'double' })).toEqual({
        format: 'double',
        oneOf: [{ type: 'number', format: 'double' }, { type: 'string' }],
      })
      expect(downgradeSchemaV31ToV30({ type: ['integer', 'string'], format: 'uuid' })).toEqual({
        format: 'uuid',
        oneOf: [{ type: 'integer' }, { type: 'string' }],
      })
      expect(downgradeSchemaV31ToV30({ type: ['string', 'boolean', 'null'] })).toEqual({
        oneOf: [{ type: 'string' }, { type: 'boolean' }, onlyNull],
      })
      // ArkType and Valibot write a union of scalars as an `anyOf` of them.
      expect(downgradeSchemaV31ToV30({ anyOf: [{ type: 'number' }, { type: 'string' }] })).toEqual({
        oneOf: [{ type: 'number' }, { type: 'string' }],
      })
      // Also with an array, as for `string | string[]`.
      const strings = { type: 'array', items: { type: 'string' } } as const
      expect(downgradeSchemaV31ToV30({ anyOf: [{ type: 'string' }, strings] })).toEqual({
        oneOf: [{ type: 'string' }, strings],
      })
      // As Effect writes a number.
      const effectNumber: OpenAPIV3_1.SchemaObject[] = [
        { type: 'number' },
        { type: 'string', enum: ['Infinity', '-Infinity', 'NaN'] },
      ]
      expect(downgradeSchemaV31ToV30({ anyOf: effectNumber })).toEqual({ oneOf: effectNumber })
      // A nullable union of them, as Zod and Valibot write it, and an Effect
      // number in a union join the branches around them.
      expect(
        downgradeSchemaV31ToV30({
          anyOf: [
            { anyOf: [{ type: 'string', maxLength: 5 }, { type: 'boolean' }] },
            { type: 'null' },
          ],
        }),
      ).toEqual({
        oneOf: [{ type: 'string', maxLength: 5 }, { type: 'boolean' }, onlyNull],
      })
      expect(
        downgradeSchemaV31ToV30({ anyOf: [{ type: 'boolean' }, { anyOf: effectNumber }] }),
      ).toEqual({ oneOf: [{ type: 'boolean' }, ...effectNumber] })
      // Zod writes the description of a described nullable union beside its types.
      expect(
        downgradeSchemaV31ToV30({
          anyOf: [{ description: 'd', type: ['string', 'number'] }, { type: 'null' }],
        }),
      ).toEqual({
        description: 'd',
        oneOf: [{ type: 'string' }, { type: 'number' }, onlyNull],
      })
      // Zod's `.describe('a').nullable().describe('b')`.
      expect(
        downgradeSchemaV31ToV30({
          description: 'b',
          anyOf: [{ title: 't', description: 'a', type: ['string', 'number'] }, { type: 'null' }],
        }),
      ).toEqual({
        title: 't',
        description: 'b',
        oneOf: [{ type: 'string' }, { type: 'number' }, onlyNull],
      })
      expect(
        downgradeSchemaV31ToV30({
          anyOf: [
            { description: 'd', oneOf: [{ type: 'boolean' }] },
            { description: 'd', anyOf: effectNumber },
          ],
        }),
      ).toEqual({
        description: 'd',
        oneOf: [{ description: 'd', type: 'boolean' }, ...effectNumber],
      })
      expect(
        downgradeSchemaV31ToV30({
          anyOf: [{ type: 'string', minLength: 1 }, { type: 'null' }, { type: 'boolean' }],
        }),
      ).toEqual({
        oneOf: [{ type: 'string', minLength: 1 }, { type: 'boolean' }, onlyNull],
      })
      // Effect writes null twice for a nullish value, and Zod a nullable nullish
      // union as a nullable union of them, which the `oneOf` takes once.
      expect(
        downgradeSchemaV31ToV30({ anyOf: [...effectNumber, { type: 'null' }, { type: 'null' }] }),
      ).toEqual({ oneOf: [...effectNumber, onlyNull] })
      expect(
        downgradeSchemaV31ToV30({
          anyOf: [{ type: ['string', 'number', 'null'] }, { type: 'null' }],
        }),
      ).toEqual({
        oneOf: [{ type: 'string' }, { type: 'number' }, onlyNull],
      })
      // Null gets a branch of its own, once, as Zod writes a nullable member.
      const record = { type: 'object', additionalProperties: true }
      const nullable: OpenAPIV3_1.SchemaObject[] = [
        { type: ['string', 'null'] },
        { type: ['number', 'null'] },
      ]
      expect(downgradeSchemaV31ToV30({ anyOf: nullable })).toEqual({
        oneOf: [{ type: 'string' }, { type: 'number' }, onlyNull],
      })
      expect(
        downgradeSchemaV31ToV30({ anyOf: [nullable[0]!, { type: 'object' }, { type: 'null' }] }),
      ).toEqual({ oneOf: [{ type: 'string' }, record, onlyNull] })
      expect(
        downgradeSchemaV31ToV30({ anyOf: [{ type: 'null' }, { type: 'object' }, nullable[0]!] }),
      ).toEqual({ oneOf: [record, { type: 'string' }, onlyNull] })
      const described = { type: 'null' as const, description: 'd' }
      expect(
        downgradeSchemaV31ToV30({ anyOf: [nullable[0]!, { type: 'object' }, described] }),
      ).toEqual({
        oneOf: [{ type: 'string' }, record, { ...onlyNull, description: 'd' }],
      })
      // Null passes the `type` of the first, but not its `not`.
      expect(
        downgradeSchemaV31ToV30({
          anyOf: [{ type: ['string', 'null'], not: { type: 'null' } }, nullable[1]!],
        }),
      ).toEqual({
        anyOf: [{ type: 'string', nullable: true, not: onlyNull }, { type: 'number' }, onlyNull],
      })
      // An integer is a number too, and a `oneOf` with a type or null twice
      // would match no value of it.
      const kept: OpenAPIV3_1.SchemaObject[] = [
        {
          anyOf: [
            { type: 'integer', minimum: 1 },
            { type: 'number', maximum: 9 },
          ],
        },
        { anyOf: [{ oneOf: [{ type: 'null' }, { type: 'null' }] }, { type: 'number' }] },
        // NSwag reads an `enum` only beside an `anyOf`.
        { type: 'string', enum: ['a'], anyOf: [{ type: 'string' }, { type: 'number' }] },
        {
          anyOf: [
            { anyOf: [{ type: 'string' }, { type: 'number' }], minLength: 1 },
            { type: 'null' },
          ],
        },
        {
          anyOf: [
            { description: 'a', oneOf: [{ type: 'boolean' }, { type: 'array', items: {} }] },
            { description: 'b', anyOf: effectNumber },
          ],
        },
      ]
      for (const schema of kept) {
        expect(downgradeSchemaV31ToV30(schema)).toHaveProperty('anyOf')
      }
      const numbers: OpenAPIV3_1.SchemaObject = {
        anyOf: [{ type: 'integer' }, { type: 'number', minimum: 1 }, { type: 'string' }],
      }
      expect(downgradeSchemaV31ToV30({ oneOf: [numbers, { type: 'null' }] })).toEqual({
        oneOf: [numbers, onlyNull],
      })
      // NSwag gives a property a type it never defines when an `allOf` holds a
      // `$ref` to the `oneOf`.
      const schemas = convert({
        components: {
          schemas: {
            Referenced: { type: ['string', 'number'] },
            Named: { type: ['string', 'number'] },
            Holder: {
              properties: { a: { $ref: '#/components/schemas/Referenced', minLength: 1 } },
            },
          },
        },
      }).components?.schemas
      expect(schemas?.Referenced).toHaveProperty('anyOf')
      expect(schemas?.Named).toHaveProperty('oneOf')
      expect(
        downgradeSchemaV31ToV30({
          type: ['string', 'number'],
          oneOf: [{ minLength: 1 }, { minimum: 1 }],
        }),
      ).toEqual({
        oneOf: [{ minLength: 1 }, { minimum: 1 }],
        anyOf: [{ type: 'string' }, { type: 'number' }],
      })
    })

    it('drops an empty union, as Discord writes an enum with no known values', () => {
      expect(downgradeSchemaV31ToV30({ type: 'integer', oneOf: [], format: 'int32' })).toEqual({
        type: 'integer',
        format: 'int32',
      })
      expect(downgradeSchemaV31ToV30({ type: ['string', 'null'], anyOf: [] })).toEqual({
        type: 'string',
        nullable: true,
      })
      // Read to the letter, it matches nothing, so a `not` over it accepts everything.
      expect(downgradeSchemaV31ToV30({ not: { type: 'string', oneOf: [] } })).toEqual({})
      expect(
        downgradeSchemaV31ToV30({ oneOf: [{ maxLength: 5, anyOf: [] }, { type: 'string' }] }),
      ).toEqual({ anyOf: [{ maxLength: 5 }, { type: 'string' }] })
    })

    it('drops an integer beside a number in an anyOf, as Pydantic writes int | float', () => {
      const integer = { type: 'integer' } as const
      const number = { type: 'number' } as const
      expect(downgradeSchemaV31ToV30({ type: ['integer', 'number'] })).toEqual(number)
      expect(
        downgradeSchemaV31ToV30({ anyOf: [number, integer, { type: 'null' }], title: 'A' }),
      ).toEqual({ ...number, nullable: true, title: 'A' })
      expect(downgradeSchemaV31ToV30({ anyOf: [integer, number, { type: 'string' }] })).toEqual({
        oneOf: [number, { type: 'string' }],
      })
      expect(downgradeSchemaV31ToV30({ anyOf: [number, integer, number] })).toEqual(number)
      // Litestar writes a `oneOf`, which rejects an integer, as both match it.
      expect(downgradeSchemaV31ToV30({ oneOf: [integer, number, { type: 'null' }] })).toEqual({
        ...number,
        nullable: true,
      })
      // Null can also be in either type, or in both, which rejects null too.
      const nullableInteger: OpenAPIV3_1.SchemaObject = { type: ['integer', 'null'] }
      const nullableNumber: OpenAPIV3_1.SchemaObject = { type: ['number', 'null'] }
      for (const oneOf of [
        [nullableInteger, nullableNumber],
        [nullableInteger, number],
        [integer, nullableNumber],
      ]) {
        expect(downgradeSchemaV31ToV30({ oneOf })).toEqual({ ...number, nullable: true })
      }
      expect(downgradeSchemaV31ToV30({ not: { oneOf: [integer, number] } })).toEqual({})
      // Each means something else, or says more.
      for (const schema of [
        { oneOf: [integer, { ...number, minimum: 1 }] },
        { oneOf: [{ ...integer, minimum: 1 }, number] },
        { anyOf: [{ ...integer, description: 'a' }, number] },
        { anyOf: [integer, { ...number, minimum: 1 }] },
      ]) {
        expect(downgradeSchemaV31ToV30(schema)).toEqual({ ...schema, type: 'number' })
      }
    })

    it('writes a property that is only null without an enum, which OpenAPI Generator cannot write', () => {
      const onlyNullProperty = {
        type: 'boolean',
        nullable: true,
        not: { enum: [true, false] },
        example: null,
      }
      const property = (value: OpenAPIV3_1.SchemaObject) =>
        downgradeSchemaV31ToV30({ properties: { a: value } })
      expect(property({ type: 'null' })).toEqual({ properties: { a: onlyNullProperty } })
      // As tsoa writes it.
      const tsoaNull = { type: 'number', enum: [null], nullable: true } as OpenAPIV3_1.SchemaObject
      expect(property(tsoaNull)).toEqual({ properties: { a: onlyNullProperty } })
      expect(property({ const: null, description: 'd' })).toEqual({
        properties: {
          a: {
            ...onlyNullProperty,
            description: 'd',
          },
        },
      })
      // As oRPC 1.x writes an optional one.
      expect(property({ anyOf: [{ type: 'null' }, { not: {} }] })).toEqual({
        properties: { a: onlyNullProperty },
      })
      // Two that are documented differently.
      expect(
        property({
          anyOf: [
            { type: 'null', description: 'd' },
            { type: 'null', title: 't' },
          ],
        }),
      ).toEqual({ properties: { a: { ...onlyNullProperty, description: 'd' } } })
      expect(property({ type: 'null', not: { minimum: 1 } })).toEqual({
        properties: {
          a: {
            ...onlyNull,
            not: { minimum: 1 },
          },
        },
      })
    })

    it('writes array items and map values that are only null the same way', () => {
      const onlyNullValue = {
        type: 'boolean',
        nullable: true,
        not: { enum: [true, false] },
        example: null,
      }
      expect(downgradeSchemaV31ToV30({ type: 'array', items: { type: 'null' } })).toEqual({
        type: 'array',
        items: onlyNullValue,
      })
      expect(
        downgradeSchemaV31ToV30({
          type: 'array',
          prefixItems: [{ type: 'null' }, { type: 'null' }],
          items: false,
        }),
      ).toEqual({ type: 'array', maxItems: 2, items: onlyNullValue })
      expect(
        downgradeSchemaV31ToV30({ type: 'object', additionalProperties: { const: null } }),
      ).toEqual({ type: 'object', additionalProperties: onlyNullValue })
    })

    it('turns type null into a nullable type that only null matches', () => {
      expect(Object.keys(downgradeSchemaV31ToV30({ type: 'null' }))).toEqual([
        'type',
        'nullable',
        'enum',
      ])
      expect(downgradeSchemaV31ToV30({ type: 'null', enum: [null, 'a'] })).toEqual(onlyNull)
      expect(downgradeSchemaV31ToV30({ enum: [null] })).toEqual(onlyNull)
      expect(downgradeSchemaV31ToV30({ enum: [null, 'a'] })).toEqual({
        type: 'string',
        nullable: true,
        enum: [null, 'a'],
      })
      // An enum that lacks null gets it, as beside a list of types.
      expect(downgradeSchemaV31ToV30({ type: 'null', enum: ['a'] })).toEqual(onlyNull)
      expect(downgradeSchemaV31ToV30({ not: { type: 'null', enum: ['a'] } })).toEqual({})
    })

    it('merges an anyOf of one type and null into that type with nullable, as Zod writes nullable objects', () => {
      const object: OpenAPIV3_1.SchemaObject = {
        type: 'object',
        properties: { a: { type: 'string' } },
        required: ['a'],
        additionalProperties: false,
      }
      expect(
        downgradeSchemaV31ToV30({ description: 'A', anyOf: [object, { type: 'null' }] }),
      ).toEqual({ description: 'A', ...object, nullable: true })
      expect(
        downgradeSchemaV31ToV30({ anyOf: [{ const: null }, { type: 'array', items: {} }] }),
      ).toEqual({ type: 'array', items: {}, nullable: true })
      expect(downgradeSchemaV31ToV30({ anyOf: [{ type: 'string' }, { type: 'null' }] })).toEqual({
        type: 'string',
        nullable: true,
      })
      // As Effect writes a nullish value, with null twice.
      expect(
        downgradeSchemaV31ToV30({
          anyOf: [{ type: 'string' }, { type: 'null' }, { type: 'null' }],
        }),
      ).toEqual({ type: 'string', nullable: true })
      expect(
        downgradeSchemaV31ToV30({
          anyOf: [{ type: 'null' }, { type: 'string' }, { type: 'null' }],
        }),
      ).toEqual({ type: 'string', nullable: true })
      // A branch whose `enum` rejects null is not the null branch beside it.
      expect(
        downgradeSchemaV31ToV30({
          anyOf: [{ type: ['string', 'null'], enum: ['a'] }, { type: 'null' }],
        }),
      ).toEqual({ type: 'string', enum: ['a', null], nullable: true })
      expect(
        downgradeSchemaV31ToV30({
          anyOf: [{ type: 'null' }, { type: 'string', not: { const: 'a' } }, { type: 'null' }],
        }),
      ).toEqual({
        oneOf: [{ type: 'string', not: { type: 'string', enum: ['a'] } }, onlyNull],
      })
      // One null object twice still gives null once, or the oneOf rejects it.
      const nullType: OpenAPIV3_1.SchemaObject = { type: 'null' }
      expect(
        downgradeSchemaV31ToV30({
          anyOf: [{ type: 'string', not: { const: 'a' } }, nullType, nullType],
        }),
      ).toEqual({
        oneOf: [{ type: 'string', not: { type: 'string', enum: ['a'] } }, onlyNull],
      })
      expect(
        downgradeSchemaV31ToV30({
          anyOf: [{ type: 'string' }, { type: 'number' }, { type: 'null' }],
        }),
      ).toEqual({
        oneOf: [{ type: 'string' }, { type: 'number' }, onlyNull],
      })
    })

    it('removes an anyOf of null and a branch that accepts every value, as Zod and Pydantic write a nullable unknown', () => {
      expect(downgradeSchemaV31ToV30({ title: 'A', anyOf: [{}, { type: 'null' }] })).toEqual({
        title: 'A',
      })
      expect(downgradeSchemaV31ToV30({ anyOf: [{ type: 'null' }, true] })).toEqual({})
      // Zod, Valibot, Effect, and Pydantic write the annotations of a described
      // unknown in the branch.
      const annotations = {
        'title': 'B',
        'description': 'B',
        'default': 1,
        'deprecated': true,
        'externalDocs': { url: 'https://example.com' },
        'readOnly': true,
        'xml': { name: 'b' },
        'x-a': 1,
      }
      expect(
        downgradeSchemaV31ToV30({ anyOf: [{ ...annotations, examples: [1] }, { type: 'null' }] }),
      ).toEqual({ ...annotations, example: 1 })
      expect(
        downgradeSchemaV31ToV30({
          description: 'A',
          anyOf: [{ description: 'B', deprecated: true }, { type: 'null' }],
        }),
      ).toEqual({ description: 'A', deprecated: true })
      expect(downgradeSchemaV31ToV30({ anyOf: [{ minLength: 1 }, { type: 'null' }] })).toEqual({
        anyOf: [{ minLength: 1 }, onlyNull],
      })
      // Null matches both branches of a oneOf, which then rejects it, though
      // drf-spectacular writes a nullable JSON field this way.
      expect(downgradeSchemaV31ToV30({ oneOf: [{}, { type: 'null' }] })).toEqual({})
      expect(downgradeSchemaV31ToV30({ oneOf: [{ description: 'B' }, { type: 'null' }] })).toEqual({
        description: 'B',
      })
      expect(downgradeSchemaV31ToV30({ not: { oneOf: [{}, { type: 'null' }] } })).toEqual({})
      // A branch that turns out to be null alone stays apart. Else null would match
      // both branches of the outer oneOf, which then rejects it.
      const lateNull: OpenAPIV3_1.SchemaObject = { type: ['string', 'number', 'null'], const: null }
      expect(
        downgradeSchemaV31ToV30({
          oneOf: [{ minLength: 1, oneOf: [{ title: 'T' }, lateNull] }, { type: 'null' }],
        }),
      ).toEqual({
        oneOf: [{ minLength: 1, oneOf: [{ title: 'T' }, onlyNull] }, onlyNull],
      })
    })

    it('types a nullable union as object only when each branch is one', () => {
      const object = { type: 'object' } as const
      const nullable = { allOf: [{ type: ['object', 'null'] }], description: 'd' }
      const union = (...others: OpenAPIV3_1.SchemaObject[]) =>
        downgradeSchemaV31ToV30({
          anyOf: [{ anyOf: [nullable, object, ...others] }, { type: 'null' }],
        } as OpenAPIV3_1.SchemaObject)
      const anyOf = [{ description: 'd', type: 'object' }, object]
      const other = { type: 'object', minProperties: 1 } as const
      expect(union(other)).toEqual({
        type: 'object',
        nullable: true,
        anyOf: [...anyOf, other, onlyNull],
      })
      expect(union({ type: 'string' })).toEqual({ anyOf: [...anyOf, { type: 'string' }, onlyNull] })
    })

    it('reads what an allOf in a union becomes, as Zod writes an intersection', () => {
      const email = { type: 'string', format: 'email', minLength: 1 } as const
      const intersection: OpenAPIV3_1.SchemaObject = {
        allOf: [
          { type: 'string', format: 'email' },
          { type: 'string', minLength: 1 },
        ],
      }
      const cases: [branches: OpenAPIV3_1.SchemaObject[], output: OpenAPIV3_0.SchemaObject][] = [
        [[intersection, { type: 'integer' }], { oneOf: [email, { type: 'integer' }] }],
        [[intersection, intersection], email],
        [[{ allOf: [{}] }, { type: 'null' }], {}],
      ]
      for (const [anyOf, output] of cases) {
        expect(downgradeSchemaV31ToV30({ anyOf })).toEqual(output)
      }
      // The union of one joins the allOf before its own turn.
      const one: OpenAPIV3_1.SchemaObject = { anyOf: [{ title: 'T' }], allOf: [{ type: 'string' }] }
      expect(downgradeSchemaV31ToV30(one)).toEqual({ anyOf: [{ title: 'T' }], type: 'string' })
      // An allOf that holds a union reads what that becomes in turn, at any depth.
      const strings: OpenAPIV3_1.SchemaObject = {
        anyOf: [
          { type: 'string', minLength: 1 },
          { type: 'string', maxLength: 9 },
        ],
      }
      expect(downgradeSchemaV31ToV30({ allOf: [{ allOf: [strings] }] })).toEqual({
        ...strings,
        type: 'string',
      })
      // One that holds a union keeps its description.
      const described = { description: 'd', allOf: [{ type: 'string' as const, ...strings }] }
      const object: OpenAPIV3_1.SchemaObject = { type: 'object' }
      expect(downgradeSchemaV31ToV30({ anyOf: [described, object] })).toEqual({
        anyOf: [{ description: 'd', type: 'string', ...strings }, object],
      })
      // A union of one gives way to its branch before the union in that is done.
      const typed: OpenAPIV3_1.SchemaObject = { type: 'string', ...strings }
      expect(downgradeSchemaV31ToV30({ anyOf: [{ allOf: [{ minLength: 1 }, typed] }] })).toEqual({
        type: 'string',
        minLength: 1,
        allOf: [typed],
      })
    })

    it('merges a nullable branch beside null, as Zod writes a nullable nullish value', () => {
      const nullable: OpenAPIV3_1.SchemaObject = {
        anyOf: [{ type: 'string', maxLength: 5 }, { type: 'null' }],
      }
      // Null matches both branches of the oneOf, which means to admit it.
      for (const key of ['anyOf', 'oneOf']) {
        expect(downgradeSchemaV31ToV30({ [key]: [nullable, { type: 'null' }] })).toEqual({
          type: 'string',
          maxLength: 5,
          nullable: true,
        })
      }
    })

    it('describes a nullable union of referenced schemas once, as Flussonic writes one', () => {
      const [a, b] = [{ $ref: '#/components/schemas/A' }, { $ref: '#/components/schemas/B' }]
      expect(
        downgradeSchemaV31ToV30({
          description: 'd',
          nullable: true,
          anyOf: [{ allOf: [a] }, { allOf: [b] }],
        }),
      ).toEqual({ description: 'd', anyOf: [a, b, onlyNull] })
    })

    it('joins null and a union that stays an anyOf, as Kiota reads only null from one inside another', () => {
      const texts: OpenAPIV3_1.SchemaObject = { type: 'array', items: { type: 'string' } }
      const sizes: OpenAPIV3_1.SchemaObject = { type: 'array', items: { type: 'number' } }
      const lists = { anyOf: [texts, sizes], title: 'inner', readOnly: true }
      expect(
        downgradeSchemaV31ToV30({ title: 'outer', anyOf: [lists, { type: 'null' }] }),
      ).toStrictEqual({ title: 'outer', readOnly: true, anyOf: [texts, sizes, onlyNull] })
      // OpenAPI Generator's Java and Go clients do not compile such a union with a `default`.
      for (const schema of [
        { default: null, anyOf: [{ anyOf: [texts, sizes] }, { type: 'null' }] },
        { anyOf: [{ anyOf: [texts, sizes], default: [] }, { type: 'null' }] },
      ] satisfies OpenAPIV3_1.SchemaObject[]) {
        expect(downgradeSchemaV31ToV30(schema)).toStrictEqual({
          ...schema,
          anyOf: [schema.anyOf[0], onlyNull],
        })
      }
    })

    it('merges a pair whose branches repeat the description beside it, as ArkType writes a described nullable value', () => {
      expect(
        downgradeSchemaV31ToV30({
          description: 'd',
          anyOf: [
            { type: 'string', description: 'd' },
            { type: 'null', description: 'd' },
          ],
        }),
      ).toEqual({ description: 'd', type: 'string', nullable: true })
      expect(
        downgradeSchemaV31ToV30({
          description: 'd',
          anyOf: [{ description: 'd' }, { type: 'null', description: 'd' }],
        }),
      ).toEqual({ description: 'd' })
      expect(
        downgradeSchemaV31ToV30({
          description: 'd',
          anyOf: [
            { const: 'a', description: 'd' },
            { const: 'b', description: 'd' },
            { type: 'null', description: 'd' },
          ],
        }),
      ).toEqual({ description: 'd', type: 'string', enum: ['a', 'b', null], nullable: true })
      expect(
        downgradeSchemaV31ToV30({
          maxLength: 3,
          anyOf: [{ type: 'string', maxLength: 3 }, { type: 'null' }],
        }),
      ).toEqual({ type: 'string', maxLength: 3, nullable: true })
      // A keyword with another value beside it still keeps the pair.
      const kept: OpenAPIV3_1.SchemaObject[] = [
        { maxLength: 3, anyOf: [{ type: 'string', maxLength: 5 }, { type: 'null' }] },
        // A `type` or `enum` beside the pair rejects null, so `nullable` would widen it.
        { type: 'string', anyOf: [{ type: 'string' }, { type: 'null' }] },
        { enum: ['a', 'b'], anyOf: [{ type: 'string', enum: ['a'] }, { type: 'null' }] },
        // An enum of null with a type that rejects it is not a null branch.
        { anyOf: [{ type: 'integer' }, { type: 'string', enum: [null] }] },
        { anyOf: [{ type: 'string' }, { type: 'integer', enum: [null] }] },
      ]
      for (const schema of kept) {
        const out = downgradeSchemaV31ToV30(schema) as OpenAPIV3_0.SchemaObject
        expect(out.anyOf ?? out.oneOf).toHaveLength(2)
      }
    })

    it('joins the checks in an allOf with the scalar beside it, as Zod writes several patterns', () => {
      const patterns = [{ pattern: 'a' }, { pattern: 'b' }]
      expect(downgradeSchemaV31ToV30({ type: 'string', allOf: patterns })).toStrictEqual({
        type: 'string',
        pattern: 'a',
        allOf: [{ type: 'string', pattern: 'b' }],
      })
      expect(
        downgradeSchemaV31ToV30({ anyOf: [{ type: 'string', allOf: patterns }] }),
      ).toStrictEqual({
        type: 'string',
        pattern: 'a',
        allOf: [{ type: 'string', pattern: 'b' }],
      })
      const nullable = {
        type: 'string',
        nullable: true,
        pattern: 'a',
        allOf: [{ type: 'string', nullable: true, pattern: 'b' }],
      }
      expect(
        downgradeSchemaV31ToV30({ anyOf: [{ type: 'string', allOf: patterns }, { type: 'null' }] }),
      ).toStrictEqual(nullable)
      expect(downgradeSchemaV31ToV30({ type: ['string', 'null'], allOf: patterns })).toStrictEqual(
        nullable,
      )
      // Effect writes the checks after a description this way.
      expect(
        downgradeSchemaV31ToV30({
          type: 'integer',
          minimum: 1,
          description: 'a',
          allOf: [{ maximum: 5 }, { minimum: 1, title: 't' }, { multipleOf: 2, description: 'b' }],
        }),
      ).toStrictEqual({
        type: 'integer',
        minimum: 1,
        maximum: 5,
        title: 't',
        description: 'a',
        allOf: [{ type: 'integer', multipleOf: 2, description: 'b' }],
      })
      expect(
        downgradeSchemaV31ToV30({ type: 'string', allOf: [{ minLength: 1, format: 'email' }] }),
      ).toStrictEqual({ type: 'string', minLength: 1, format: 'email' })
      expect(
        downgradeSchemaV31ToV30({ type: 'number', allOf: [{ multipleOf: 0.5 }] }),
      ).toStrictEqual({ type: 'number', multipleOf: 0.5 })
      // Null may fail the other keywords of a nullable one.
      const others: OpenAPIV3_1.SchemaObject[] = [
        { type: 'string', allOf: [{ minLength: 1 }], not: { pattern: 'a' } },
        { type: 'string', allOf: [{ minLength: 1 }, { not: { pattern: 'a' } }] },
      ]
      for (const other of others) {
        expect(downgradeSchemaV31ToV30({ anyOf: [other, { type: 'null' }] })).toStrictEqual({
          oneOf: [downgradeSchemaV31ToV30(other), onlyNull],
        })
      }
      // Others stay, as does every member when a `$ref` points to one.
      const kept: OpenAPIV3_1.SchemaObject[] = [
        { type: 'string', allOf: [{ type: 'integer', minimum: 1 }] },
        {
          type: 'object',
          properties: {
            a: { type: 'string', allOf: [{ minLength: 1 }] },
            b: { $ref: '#/properties/a/allOf/0' },
          },
        },
        {
          type: 'object',
          properties: {
            a: {
              allOf: [{ oneOf: [{ type: 'string' }, { type: 'integer' }] }, { minLength: 1 }],
            },
            b: { $ref: '#/properties/a/allOf/1' },
          },
        },
      ]
      for (const schema of kept) {
        expect(downgradeSchemaV31ToV30(schema)).toStrictEqual(schema)
      }
    })

    it('moves the annotations and limits in an allOf beside it, as generators read them there as a value of any type', () => {
      const ref = { $ref: '#/components/schemas/Pet' }
      const object: { type: 'object'; required: string[] } = { type: 'object', required: ['a'] }
      const cases: [OpenAPIV3_1.SchemaObject, OpenAPIV3_0.SchemaObject][] = [
        [
          { allOf: [ref, { description: 'd', examples: ['a'] }] },
          { description: 'd', example: 'a', allOf: [ref] },
        ],
        [{ allOf: [{ readOnly: true }, ref, object] }, { readOnly: true, allOf: [ref, object] }],
        [{ allOf: [{ writeOnly: true }, ref, object] }, { writeOnly: true, allOf: [ref, object] }],
        // So do limits, without which NSwag's C# client does not compile.
        [
          { allOf: [ref, { maxLength: 9, description: 'd' }, { maxLength: 8 }] },
          { maxLength: 9, description: 'd', allOf: [ref, { maxLength: 8 }] },
        ],
        [{ allOf: [{ minLength: 1 }, { maxLength: 2 }] }, { minLength: 1, maxLength: 2 }],
        [
          {
            type: 'array',
            items: ref,
            allOf: [{ minItems: 1, maxItems: 2 }, { uniqueItems: true }],
          },
          { type: 'array', items: ref, minItems: 1, maxItems: 2, uniqueItems: true },
        ],
        [
          { allOf: [ref, { minProperties: 1 }, { maxProperties: 2 }] },
          { minProperties: 1, maxProperties: 2, allOf: [ref] },
        ],
        [
          { title: 'T', allOf: [ref, { title: 'T' }] },
          { title: 'T', allOf: [ref] },
        ],
        // utoipa describes a flattened field.
        [
          { allOf: [{ ...ref, description: 'd' }, object] },
          { description: 'd', allOf: [ref, object] },
        ],
        [
          { description: 'D', allOf: [{ ...ref, description: 'd' }, object] },
          { description: 'D', allOf: [ref, object] },
        ],
        // One that is there with another value stays.
        [
          { title: 'T', allOf: [ref, { title: 'U' }] },
          { title: 'T', allOf: [ref, { title: 'U' }] },
        ],
        [
          { type: 'string', title: 'T', allOf: [{ title: 'U' }] },
          { type: 'string', title: 'T' },
        ],
      ]
      for (const [input, output] of cases) {
        expect(downgradeSchemaV31ToV30(input)).toStrictEqual(output)
      }
    })

    it('joins the scalars of one type in an allOf, as Zod writes .and()', () => {
      const a = { type: 'string', pattern: 'a' } as const
      const b = { type: 'string', pattern: 'b' } as const
      const nullable = { nullable: true }
      const cases: [OpenAPIV3_1.SchemaObject, OpenAPIV3_0.SchemaObject][] = [
        [{ allOf: [{ type: 'string' }] }, { type: 'string' }],
        [{ allOf: [a, { type: 'string', enum: ['a'] }, b] }, { ...a, enum: ['a'], allOf: [b] }],
        [
          {
            description: 'd',
            allOf: [
              { type: 'number', minimum: 0 },
              { type: 'number', maximum: 9 },
            ],
          },
          { description: 'd', type: 'number', minimum: 0, maximum: 9 },
        ],
        [
          { anyOf: [{ allOf: [a, b] }, { type: 'null' }] },
          { ...a, ...nullable, allOf: [{ ...b, ...nullable }] },
        ],
        [
          { allOf: [{ type: ['string', 'null'], minLength: 1 }, { type: ['string', 'null'] }] },
          { type: 'string', ...nullable, minLength: 1 },
        ],
        // Limits that cannot join take null without a `type`.
        [
          {
            anyOf: [
              { type: 'object', minProperties: 1, allOf: [{ minProperties: 2 }] },
              { type: 'null' },
            ],
          },
          { type: 'object', ...nullable, minProperties: 1, allOf: [{ minProperties: 2 }] },
        ],
        // malli's `[:and :string [:fn f]]`, and a description or check beside the type.
        [{ allOf: [{ type: 'string' }, {}] }, { type: 'string' }],
        [
          { allOf: [{ description: 'd' }, { type: 'integer', enum: [1, 2] }] },
          { type: 'integer', description: 'd', enum: [1, 2] },
        ],
        [
          { allOf: [{ minLength: 1 }, { type: ['string', 'null'] }, a] },
          { minLength: 1, allOf: [{ type: 'string', ...nullable }, a] },
        ],
        [
          { allOf: [{ type: 'string' }, { required: ['a'] }] },
          { allOf: [{ type: 'string' }, { required: ['a'] }] },
        ],
        // Only one of these takes null, so the whole does not.
        [
          { allOf: [{ type: ['string', 'null'] }, a] },
          { allOf: [{ type: 'string', ...nullable }, a] },
        ],
        [
          { type: ['string', 'null'], allOf: [a] },
          { type: 'string', ...nullable, allOf: [a] },
        ],
        [
          { allOf: [{ type: 'integer' }, { type: 'number' }] },
          { allOf: [{ type: 'integer' }, { type: 'number' }] },
        ],
        // An `enum` without null rejects it.
        [
          {
            anyOf: [
              {
                allOf: [
                  { type: 'string', enum: ['a', 'b'] },
                  { type: 'string', enum: ['a'] },
                ],
              },
              { type: 'null' },
            ],
          },
          {
            oneOf: [
              { type: 'string', enum: ['a', 'b'], allOf: [{ type: 'string', enum: ['a'] }] },
              onlyNull,
            ],
          },
        ],
        [
          { allOf: [b], anyOf: [{ allOf: [a, b] }, { type: 'null' }] },
          { ...b, oneOf: [{ ...a, allOf: [b] }, onlyNull] },
        ],
        // Every value but null.
        [
          { not: { oneOf: [{ allOf: [{}, {}] }, { type: 'null' }] } },
          { not: { oneOf: [{}, onlyNull] } },
        ],
      ]
      for (const [input, output] of cases) {
        expect(downgradeSchemaV31ToV30(input)).toStrictEqual(output)
      }
    })

    it('keeps the description beside a pair over the one in its branch, as Zod writes .describe().nullable().describe()', () => {
      const inner = { title: 'A', description: 'a', default: 'x', example: 'x' }
      const outer = { description: 'b', default: null }
      expect(
        downgradeSchemaV31ToV30({
          ...outer,
          anyOf: [{ type: 'string', maxLength: 3, ...inner }, { type: 'null' }],
        }),
      ).toStrictEqual({ ...inner, ...outer, type: 'string', maxLength: 3, nullable: true })
      expect(
        downgradeSchemaV31ToV30({
          description: 'b',
          oneOf: [{ enum: ['x'], description: 'a' }, { type: 'null' }],
        }),
      ).toStrictEqual({ description: 'b', type: 'string', enum: ['x', null], nullable: true })
    })

    it('merges a pair whose null branch documents null, as Lithic and Mailgun write it', () => {
      expect(
        downgradeSchemaV31ToV30({
          oneOf: [
            { type: 'string', description: 'The sending domain' },
            { type: 'null', description: 'No sending domain' },
          ],
        }),
      ).toEqual({ type: 'string', description: 'The sending domain', nullable: true })
      expect(
        downgradeSchemaV31ToV30({
          anyOf: [
            { type: 'null', title: 'Null', description: 'No limit' },
            { title: 'Limit', type: 'integer', minimum: 0 },
          ],
        }),
      ).toEqual({ title: 'Limit', type: 'integer', minimum: 0, nullable: true })
      expect(
        downgradeSchemaV31ToV30({
          example: ['*'],
          anyOf: [
            { type: 'array', items: { type: 'string' } },
            { type: 'null', example: null },
          ],
        }),
      ).toEqual({ example: ['*'], type: 'array', items: { type: 'string' }, nullable: true })
      expect(
        downgradeSchemaV31ToV30({
          title: 'Flag',
          anyOf: [{ type: 'boolean' }, { 'type': 'null', 'x-skip': ['cli'] }],
        }),
      ).toEqual({ title: 'Flag', type: 'boolean', nullable: true })
      // A null branch that stays keeps them.
      expect(
        downgradeSchemaV31ToV30({
          anyOf: [
            { type: 'integer', not: { const: 0 } },
            { type: 'null', description: 'n' },
          ],
        }),
      ).toEqual({
        oneOf: [
          { type: 'integer', not: { type: 'integer', enum: [0] } },
          { type: 'boolean', nullable: true, enum: [null], description: 'n' },
        ],
      })
      // These say something of null itself, so the pair stays.
      for (const note of [
        { default: null },
        { deprecated: true },
        { readOnly: true },
        { writeOnly: true },
      ]) {
        const out = downgradeSchemaV31ToV30({
          anyOf: [{ type: 'string' }, { type: 'null', ...note }],
        }) as OpenAPIV3_0.SchemaObject
        expect(out.anyOf).toHaveLength(2)
      }
    })

    it('merges a oneOf of one type and null into that type with nullable, as typia and Litestar write it', () => {
      const object: OpenAPIV3_1.SchemaObject = {
        type: 'object',
        properties: { a: { type: 'string' } },
        required: ['a'],
      }
      expect(downgradeSchemaV31ToV30({ oneOf: [{ type: 'null' }, { type: 'string' }] })).toEqual({
        type: 'string',
        nullable: true,
      })
      expect(
        downgradeSchemaV31ToV30({ description: 'A', oneOf: [object, { type: 'null' }] }),
      ).toEqual({ description: 'A', ...object, nullable: true })
      // Null twice matches two branches, so the oneOf rejects it.
      expect(
        downgradeSchemaV31ToV30({
          oneOf: [{ type: 'string' }, { type: 'null' }, { type: 'null' }],
        }),
      ).toEqual({ type: 'string', nullable: true, oneOf: [{ type: 'string' }, onlyNull, onlyNull] })
      // A `$ref` stays.
      const ref = { $ref: '#/components/schemas/Pet' }
      expect(downgradeSchemaV31ToV30({ oneOf: [ref, { type: 'null' }] })).toEqual({
        oneOf: [ref, onlyNull],
      })
      // Kept for a $ref that points into it.
      expect(
        downgradeSchemaV31ToV30({
          properties: {
            a: { oneOf: [{ type: 'null' }, object] },
            b: { $ref: '#/properties/a/oneOf/1' },
          },
        }),
      ).toEqual({
        properties: {
          a: { oneOf: [onlyNull, object] },
          b: { $ref: '#/properties/a/oneOf/1' },
        },
      })
    })

    it('adds null to the enum of a nullable enum, as Zod writes z.enum().nullable()', () => {
      const nullType: OpenAPIV3_1.SchemaObject = { type: 'null' }
      const nullable = { type: 'string', enum: ['a', 'b', null], nullable: true }
      const pair: OpenAPIV3_1.SchemaObject[] = [{ type: 'string', enum: ['a', 'b'] }, nullType]
      expect(downgradeSchemaV31ToV30({ anyOf: pair })).toEqual(nullable)
      expect(downgradeSchemaV31ToV30({ oneOf: pair })).toEqual(nullable)
      expect(downgradeSchemaV31ToV30({ anyOf: [nullType, ...pair] })).toEqual(nullable)
      // Many write the null by hand in the type alone, or 3.0-style.
      expect(downgradeSchemaV31ToV30({ type: ['string', 'null'], enum: ['a', 'b'] })).toEqual(
        nullable,
      )
      expect(
        downgradeSchemaV31ToV30({ type: 'string', nullable: true, enum: ['a', 'b'] } as any),
      ).toEqual(nullable)
      expect(
        downgradeSchemaV31ToV30({ type: ['string', 'object', 'null'], enum: ['a', 'b'] }),
      ).toEqual(nullable)
      expect(
        downgradeSchemaV31ToV30({ not: { type: ['string', 'null'], enum: ['a', 'b'] } }),
      ).toEqual({})
      // Zod writes `.nullable()` twice as a pair in a pair, where null is in the enum already.
      expect(downgradeSchemaV31ToV30({ anyOf: [{ anyOf: pair }, nullType] })).toEqual(nullable)
      expect(downgradeSchemaV31ToV30({ anyOf: [{ const: 1 }, nullType] })).toEqual({
        type: 'integer',
        enum: [1, null],
        nullable: true,
      })
      // An `enum` around the pair may reject null.
      const around = downgradeSchemaV31ToV30({ enum: ['a', 'b'], anyOf: pair })
      expect(around).toEqual({ type: 'string', enum: ['a', 'b'], nullable: true })
    })

    it('merges a pair with null into the enum around it, as Pydantic writes one for an Optional', () => {
      const nullType: OpenAPIV3_1.SchemaObject = { type: 'null' }
      const pair: OpenAPIV3_1.SchemaObject[] = [{ type: 'string' }, nullType]
      expect(
        downgradeSchemaV31ToV30({ enum: ['a', null], anyOf: pair, title: 'A', default: null }),
      ).toEqual({ type: 'string', enum: ['a', null], nullable: true, title: 'A', default: null })
      expect(
        downgradeSchemaV31ToV30({ enum: [1], oneOf: [{ type: 'integer', minimum: 0 }, nullType] }),
      ).toEqual({ type: 'integer', enum: [1], minimum: 0, nullable: true })
      // The `type` around it rejects the null in the `enum`.
      expect(downgradeSchemaV31ToV30({ type: 'string', enum: ['a', null], anyOf: pair })).toEqual({
        type: 'string',
        enum: ['a', null],
        oneOf: [{ type: 'string' }, onlyNull],
      })
      // Its values are of another type.
      expect(downgradeSchemaV31ToV30({ enum: [1], anyOf: pair })).toEqual({
        type: 'integer',
        enum: [1],
        oneOf: [{ type: 'string' }, onlyNull],
      })
    })

    it('keeps an anyOf with null whose other branch null would not pass, or shares a key', () => {
      const checks = [{ pattern: 'a' }, { pattern: 'b' }]
      // Null matches only the null branch here, so it becomes a oneOf.
      const typed: OpenAPIV3_1.SchemaObject[] = [
        { type: 'integer', not: { const: 0 } },
        { type: 'string', oneOf: [{ minLength: 1 }, { maxLength: 0 }] },
        { type: 'string', allOf: [...checks, { oneOf: [{ pattern: 'c' }, { pattern: 'd' }] }] },
        { type: 'string', allOf: checks, not: { pattern: 'c' } },
      ]
      for (const branch of typed) {
        expect(downgradeSchemaV31ToV30({ anyOf: [branch, { type: 'null' }] })).toEqual({
          oneOf: [downgradeSchemaV31ToV30(branch), onlyNull],
        })
      }
      const untyped: OpenAPIV3_1.SchemaObject[] = [
        { $ref: '#/components/schemas/Pet' },
        { minLength: 1 },
      ]
      for (const branch of untyped) {
        expect(downgradeSchemaV31ToV30({ anyOf: [branch, { type: 'null' }] })).toEqual({
          anyOf: [downgradeSchemaV31ToV30(branch), onlyNull],
        })
      }
      // `additionalProperties` reads the `properties` beside it, so neither joins the other.
      const closed: OpenAPIV3_1.SchemaObject = { type: 'object', additionalProperties: false }
      const properties = { b: { type: 'string' } } as const
      expect(downgradeSchemaV31ToV30({ properties, anyOf: [closed, { type: 'null' }] })).toEqual({
        properties,
        oneOf: [closed, onlyNull],
      })
      const open: OpenAPIV3_1.SchemaObject = { type: 'object', properties }
      expect(
        downgradeSchemaV31ToV30({ additionalProperties: false, anyOf: [open, { type: 'null' }] }),
      ).toEqual({ additionalProperties: false, oneOf: [open, onlyNull] })
      const required: OpenAPIV3_1.SchemaObject = { type: 'object', required: ['b'] }
      for (const beside of [{ properties }, { additionalProperties: false }]) {
        expect(downgradeSchemaV31ToV30({ ...beside, anyOf: [required, { type: 'null' }] })).toEqual(
          { ...beside, ...required, nullable: true },
        )
      }
      expect(
        downgradeSchemaV31ToV30({
          anyOf: [{ type: 'string', not: { minLength: 9 } }, { type: 'null' }],
          oneOf: [{ minLength: 1 }, { maxLength: 0 }],
        }),
      ).toEqual({
        type: 'string',
        nullable: true,
        anyOf: [{ type: 'string', not: { minLength: 9 } }, onlyNull],
        oneOf: [{ minLength: 1 }, { maxLength: 0 }],
      })
      // A null branch with a keyword that says something of null itself is not only null.
      expect(
        downgradeSchemaV31ToV30({
          anyOf: [{ type: 'object' }, { type: 'null', deprecated: true }],
        }),
      ).toEqual({ anyOf: [{ type: 'object' }, { ...onlyNull, deprecated: true }] })
    })

    it('makes an anyOf of a $ref and null a oneOf when the target rejects null', () => {
      const pet = (target: OpenAPIV3_1.SchemaObject) =>
        convert({
          components: {
            schemas: {
              Pet: target,
              Owner: { anyOf: [{ $ref: '#/components/schemas/Pet' }, { type: 'null' }] },
            },
          },
        }).components?.schemas?.Owner
      expect(pet({ type: 'object' })).toEqual({
        oneOf: [{ $ref: '#/components/schemas/Pet' }, onlyNull],
      })
      expect(pet({ type: ['object', 'string'] })).toEqual({
        oneOf: [{ $ref: '#/components/schemas/Pet' }, onlyNull],
      })
      expect(pet({ type: 'object', nullable: true })).toEqual({
        anyOf: [{ $ref: '#/components/schemas/Pet' }, onlyNull],
      })
      // Zod writes the description of a described reference beside the `$ref`.
      const described = (target: OpenAPIV3_1.SchemaObject) =>
        convert({
          components: {
            schemas: {
              Pet: target,
              Owner: {
                anyOf: [{ $ref: '#/components/schemas/Pet', description: 'd' }, { type: 'null' }],
              },
            },
          },
        }).components?.schemas?.Owner
      const ref = { $ref: '#/components/schemas/Pet' }
      expect(described({ type: 'object' })).toEqual({ description: 'd', oneOf: [ref, onlyNull] })
      expect(described({ type: ['object', 'null'] })).toEqual({ description: 'd', allOf: [ref] })
      // Two descriptions of null keep the first, since a `oneOf` rejects null twice.
      const twoNulls = [
        { type: 'null' as const, description: 'a' },
        { type: 'null' as const, description: 'b' },
      ]
      const schemas = { Pet: { type: 'object' as const }, Owner: { anyOf: [ref, ...twoNulls] } }
      expect(convert({ components: { schemas } }).components?.schemas?.Owner).toEqual({
        oneOf: [ref, { ...onlyNull, description: 'a' }],
      })
      // As utoipa writes it. Another description around the pair wins.
      const utoipa = { oneOf: [{ type: 'null' as const }, { ...ref, description: 'd' }] }
      expect(downgradeSchemaV31ToV30(utoipa)).toEqual({ description: 'd', oneOf: [ref, onlyNull] })
      const titled = {
        oneOf: [{ type: 'null' as const }, { ...ref, title: 't', description: 'd' }],
      }
      expect(downgradeSchemaV31ToV30({ ...titled, description: 'e' })).toEqual({
        description: 'e',
        title: 't',
        oneOf: [ref, onlyNull],
      })
      expect(
        downgradeSchemaV31ToV30({ anyOf: [{ allOf: [{ type: 'object' }] }, { type: 'null' }] }),
      ).toEqual({ type: 'object', nullable: true })
      expect(
        downgradeSchemaV31ToV30({
          oneOf: [{ type: 'null' }, { ...ref, minProperties: 1 }],
        }),
      ).toEqual({ oneOf: [{ minProperties: 1, allOf: [ref] }, onlyNull] })
    })

    it('makes an anyOf of a $ref and null a oneOf when the target rejects null without a type, as Zod writes a registered union', () => {
      const ref = { $ref: '#/components/schemas/Pet' }
      const pet = (
        target: OpenAPIV3_1.SchemaObject,
        branch: OpenAPIV3_1.SchemaObject = ref,
        key: 'anyOf' | 'oneOf' = 'anyOf',
      ) =>
        convert({
          components: {
            schemas: {
              Cat: { type: 'object', properties: { meow: { type: 'string' } } },
              Dog: { type: 'object', properties: { bark: { type: 'string' } } },
              Name: { anyOf: [{ type: 'string' }, { type: 'null' }] },
              Pet: target,
              Owner: { [key]: [branch, { type: 'null' }] },
            },
          },
        }).components?.schemas?.Owner
      // Zod's `z.union([z.literal('a'), z.literal('b')]).meta({ id })`.
      const literals: OpenAPIV3_1.SchemaObject = {
        anyOf: [
          { type: 'string', const: 'a' },
          { type: 'string', const: 'b' },
        ],
      }
      expect(pet(literals)).toEqual({ oneOf: [ref, onlyNull] })
      // Zod writes the description of `U.describe('d').nullable()` beside the `$ref`.
      expect(pet(literals, { ...ref, description: 'd' })).toEqual({
        description: 'd',
        oneOf: [ref, onlyNull],
      })
      // Zod writes a registered union of objects as an `anyOf`.
      const cat = { $ref: '#/components/schemas/Cat' }
      const dog = { $ref: '#/components/schemas/Dog' }
      expect(pet({ anyOf: [cat, dog] })).toEqual({ oneOf: [ref, onlyNull] })
      expect(pet({ oneOf: [{ type: 'string' }, { type: 'array' }] })).toEqual({
        oneOf: [ref, onlyNull],
      })
      // NSwag writes a type it never defines for a nullable `oneOf` with an object
      // branch, inline or through a `$ref`, as GitHub and Notion write a tagged union.
      expect(pet({ oneOf: [cat, dog] })).toEqual({ anyOf: [ref, onlyNull] })
      expect(pet({ oneOf: [cat, dog] }, { ...ref, description: 'd' })).toEqual({
        description: 'd',
        anyOf: [ref, onlyNull],
      })
      expect(pet({ oneOf: [cat, { type: 'string' }] })).toEqual({ anyOf: [ref, onlyNull] })
      // utoipa writes an optional Rust enum as a `oneOf`, and swagger-core a base class
      // with a `type` beside its `oneOf`.
      expect(pet({ oneOf: [cat, dog] }, ref, 'oneOf')).toEqual({ anyOf: [ref, onlyNull] })
      expect(pet({ type: 'object', oneOf: [cat, dog] })).toEqual({ anyOf: [ref, onlyNull] })
      expect(pet(literals, ref, 'oneOf')).toEqual({ oneOf: [ref, onlyNull] })
      // An author's `oneOf` rejects the null that its target takes.
      const optional: OpenAPIV3_1.SchemaObject = { oneOf: [cat, { type: 'null' }] }
      expect(pet(optional, ref, 'oneOf')).toEqual({ oneOf: [ref, onlyNull] })
      // It reads an inline one as its first branch, so that pair still becomes a `oneOf`.
      expect(pet({}, { oneOf: [cat, dog] })).toEqual({ oneOf: [{ oneOf: [cat, dog] }, onlyNull] })
      expect(pet({ oneOf: [{ type: ['object'] }, { type: 'string' }] })).toEqual({
        anyOf: [ref, onlyNull],
      })
      // Null can pass a branch, or the target of a branch's `$ref`.
      expect(pet({ anyOf: [{ type: 'string' }, {}] })).toEqual({ anyOf: [ref, onlyNull] })
      expect(
        pet({
          oneOf: [{ $ref: '#/components/schemas/Cat' }, { $ref: '#/components/schemas/Name' }],
        }),
      ).toEqual({ anyOf: [ref, onlyNull] })
      // A union with a `type` counts by that `type` alone, and one with no branches not at all.
      expect(pet({ type: ['object', 'null'], anyOf: [{ type: 'object' }] })).toEqual({
        anyOf: [ref, onlyNull],
      })
      expect(pet({ anyOf: [] })).toEqual({ anyOf: [ref, onlyNull] })
      // msgspec writes an `Enum` with no `type`.
      expect(pet({ enum: ['a', 1] })).toEqual({ oneOf: [ref, onlyNull] })
      expect(pet({ const: 'a' })).toEqual({ oneOf: [ref, onlyNull] })
      expect(pet({ enum: ['a', null] })).toEqual(ref)
      expect(pet({ const: null })).toEqual({ anyOf: [ref, onlyNull] })
      // 3.0 writes the `const` in place of the `enum`, so null passes it there.
      expect(pet({ enum: ['a'], const: null })).toEqual({ anyOf: [ref, onlyNull] })
      // OData writes a derived object as an `allOf` of its base and its own keywords.
      expect(
        pet({ allOf: [{ $ref: '#/components/schemas/Cat' }, { required: ['meow'] }] }),
      ).toEqual({ oneOf: [ref, onlyNull] })
      expect(pet({ allOf: [{ $ref: '#/components/schemas/Name' }, { minLength: 1 }] })).toEqual({
        anyOf: [ref, onlyNull],
      })
    })

    it('makes an anyOf of an inline union and null a oneOf when each branch rejects null, as Pydantic writes an Optional tagged union', () => {
      // Pydantic's `Optional[Annotated[Union[Cat, Dog], Field(discriminator='kind')]]`.
      const tagged = {
        oneOf: [{ $ref: '#/components/schemas/Cat' }, { $ref: '#/components/schemas/Dog' }],
        discriminator: {
          propertyName: 'kind',
          mapping: { Cat: '#/components/schemas/Cat', Dog: '#/components/schemas/Dog' },
        },
      }
      expect(
        convert({
          components: {
            schemas: {
              Cat: { type: 'object', properties: { kind: { type: 'string', enum: ['Cat'] } } },
              Dog: { type: 'object', properties: { kind: { type: 'string', enum: ['Dog'] } } },
              Owner: { anyOf: [tagged, { type: 'null' }] },
            },
          },
        }).components?.schemas?.Owner,
      ).toEqual({ oneOf: [tagged, onlyNull] })
      // Valibot's `v.nullable(v.union([A, B]))`, also described, either side of `nullable`.
      const objects: OpenAPIV3_1.SchemaObject[] = [
        { type: 'object', properties: { a: { type: 'string' } } },
        { type: 'object', properties: { b: { type: 'string' } } },
      ]
      // Zod nests a union for each `.or()`.
      const array = { type: 'array', items: {} } as const
      expect(downgradeSchemaV31ToV30({ anyOf: [{ anyOf: objects }, array] })).toEqual({
        anyOf: [...objects, array],
      })
      expect(
        downgradeSchemaV31ToV30({ anyOf: [{ anyOf: objects }, array, { type: 'null' }] }),
      ).toEqual({ anyOf: [...objects, array, onlyNull] })
      // It writes a union of scalars in one as a `type` list.
      expect(
        downgradeSchemaV31ToV30({ anyOf: [{ type: ['string', 'number', 'null'] }, ...objects] }),
      ).toEqual({ anyOf: [{ type: 'string' }, { type: 'number' }, ...objects, onlyNull] })
      // Objects get their `type`, for Kiota and NSwag.
      const nullableObjects = { type: 'object', nullable: true, anyOf: [...objects, onlyNull] }
      expect(downgradeSchemaV31ToV30({ anyOf: [{ anyOf: objects }, { type: 'null' }] })).toEqual(
        nullableObjects,
      )
      expect(
        downgradeSchemaV31ToV30({
          description: 'd',
          anyOf: [{ anyOf: objects }, { type: 'null' }],
        }),
      ).toEqual({ description: 'd', ...nullableObjects })
      expect(
        downgradeSchemaV31ToV30({
          anyOf: [{ description: 'd', anyOf: objects }, { type: 'null' }],
        }),
      ).toEqual({ description: 'd', ...nullableObjects })
      // Spacefast writes such a component.
      const rule = (schemas: Record<string, OpenAPIV3_1.SchemaObject>) =>
        convert({
          components: {
            schemas: { Rule: { anyOf: [{ anyOf: objects }, { type: 'null' }] }, ...schemas },
          },
        }).components?.schemas?.Rule
      expect(rule({})).toEqual(nullableObjects)
      expect(
        rule({
          Traffic: { type: 'object', properties: { rule: { $ref: '#/components/schemas/Rule' } } },
        }),
      ).toEqual(nullableObjects)
      // A scalar beside an object, as Zod's `z.string().or(Pet).nullable()`.
      const mixed: OpenAPIV3_1.SchemaObject[] = [{ type: 'string' }, { type: 'object' }]
      expect(
        downgradeSchemaV31ToV30({
          description: 'a',
          anyOf: [{ description: 'b', anyOf: mixed }, { type: 'null' }],
        }),
      ).toEqual({
        description: 'a',
        oneOf: [{ type: 'string' }, { type: 'object', additionalProperties: true }, onlyNull],
      })
      expect(
        downgradeSchemaV31ToV30({
          anyOf: [{ description: 'b', oneOf: mixed }, { type: 'null' }],
        }),
      ).toEqual({ description: 'b', oneOf: [...mixed, onlyNull] })
      const both = { anyOf: mixed, oneOf: mixed }
      expect(downgradeSchemaV31ToV30({ oneOf: [both, { type: 'null' }] })).toEqual({
        oneOf: [{ anyOf: mixed, oneOf: mixed }, onlyNull],
      })
      // A value could match two branches.
      const overlapping: OpenAPIV3_1.SchemaObject[] = [...mixed, { type: 'string', enum: ['a'] }]
      expect(
        downgradeSchemaV31ToV30({ anyOf: [{ anyOf: overlapping }, { type: 'null' }] }),
      ).toEqual({
        oneOf: [{ anyOf: overlapping }, onlyNull],
      })
      // Null can pass a branch.
      const open: OpenAPIV3_1.SchemaObject[] = [{ type: 'object' }, {}]
      expect(downgradeSchemaV31ToV30({ anyOf: [{ anyOf: open }, { type: 'null' }] })).toEqual({
        anyOf: [{ type: 'object' }, { description: '' }, onlyNull],
      })
      // A union of one scalar type becomes that type, and one branch takes null.
      const strings: OpenAPIV3_1.SchemaObject[] = [
        { type: 'string', format: 'email' },
        { type: 'string', format: 'uri' },
      ]
      expect(downgradeSchemaV31ToV30({ anyOf: [{ anyOf: strings }, { type: 'null' }] })).toEqual({
        type: 'string',
        nullable: true,
        anyOf: [{ type: 'string', format: 'email', nullable: true }, strings[1]],
      })
    })

    it('makes an anyOf of an allOf and null a oneOf when any member rejects null', () => {
      const base = { type: 'object', properties: { b: { type: 'string' } } } as const
      const open = { properties: { b: { type: 'string' } } } as const
      const ref = { $ref: '#/components/schemas/Pet' }
      // oRPC writes Zod's `z.intersection(B, Pet).nullable()` with the `$ref` second.
      const owner = (first: OpenAPIV3_1.SchemaObject, target: OpenAPIV3_1.SchemaObject) =>
        convert({
          components: {
            schemas: {
              Pet: target,
              Owner: { anyOf: [{ allOf: [first, ref] }, { type: 'null' }] },
            },
          },
        }).components?.schemas?.Owner
      expect(owner(base, { type: 'object' })).toEqual({ oneOf: [{ allOf: [base, ref] }, onlyNull] })
      // One member that rejects null is enough, in either place.
      expect(owner(base, { type: ['object', 'null'] })).toEqual({
        oneOf: [{ allOf: [base, ref] }, onlyNull],
      })
      expect(owner(open, { type: 'object' })).toEqual({ oneOf: [{ allOf: [open, ref] }, onlyNull] })
      // Null can pass every member, so it can match both branches.
      expect(owner(open, { type: ['object', 'null'] })).toEqual({
        anyOf: [{ allOf: [open, ref] }, onlyNull],
      })
      // An intersection of two inline objects.
      const other = { type: 'object', properties: { c: { type: 'number' } } } as const
      expect(
        downgradeSchemaV31ToV30({ anyOf: [{ allOf: [base, other] }, { type: 'null' }] }),
      ).toEqual({ oneOf: [{ allOf: [base, other] }, onlyNull] })
    })

    it('keeps only the $ref of a oneOf with null when the target admits null, as ASP.NET writes it', () => {
      const ref = { $ref: '#/components/schemas/Target' }
      const convertPair = (target: OpenAPIV3_1.SchemaObject, extra: OpenAPIV3_1.SchemaObject[]) =>
        convert({
          components: {
            schemas: { Target: target, Owner: { oneOf: [{ type: 'null' }, ref, ...extra] } },
          },
        }).components?.schemas?.Owner
      expect(convertPair({}, [])).toEqual(ref)
      expect(convertPair(true, [])).toEqual(ref)
      // ASP.NET writes some base classes as a tag alone.
      expect(convertPair({ discriminator: { propertyName: '$type' } }, [])).toEqual(ref)
      expect(convertPair({ type: ['string', 'null'], format: 'binary' }, [])).toEqual(ref)
      // It writes a nullable enum of strings without a `type`.
      expect(convertPair({ enum: ['On', 'Off', null] }, [])).toEqual(ref)
      expect(convertPair({ enum: ['On', 'Off'] }, [])).toEqual({ oneOf: [ref, onlyNull] })
      expect(convertPair({ type: ['object', 'null'] }, [{ type: 'string' }])).toEqual({
        anyOf: [ref, { type: 'string' }, onlyNull],
      })
      // Null alone does not make the `oneOf` admit it.
      expect(convertPair({ type: 'string' }, [{ type: 'null' }])).toEqual({
        oneOf: [ref, onlyNull, onlyNull],
      })
      // The `not` around it goes, since the pair now takes null.
      expect(
        convert({
          components: {
            schemas: { Target: {}, Owner: { not: { oneOf: [{ type: 'null' }, ref] } } },
          },
        }).components?.schemas?.Owner,
      ).toEqual({})
      expect(downgradeSchemaV31ToV30({ not: { oneOf: [{ type: 'null' }, true] } })).toEqual({})
      // OpenStack writes null alone in a list too.
      expect(
        downgradeSchemaV31ToV30({ not: { oneOf: [{ type: ['null'] }, { type: 'string' }] } }),
      ).toEqual({ not: { type: 'string', nullable: true } })
      expect(
        downgradeSchemaV31ToV30({ not: { oneOf: [{ enum: [null] }, { type: 'string' }] } }),
      ).toEqual({ not: { type: 'string', nullable: true } })
      // Scalar's upgrader writes a 3.0 null as an enum beside a nullable type.
      expect(
        downgradeSchemaV31ToV30({
          not: { oneOf: [{ type: ['boolean', 'null'], enum: [null] }, { type: 'string' }] },
        }),
      ).toEqual({ not: { type: 'string', nullable: true } })
      // It stays around a pair whose enum rejects null.
      for (const enumOnly of [
        { enum: ['On', 'Off'] },
        { type: 'string' as const, enum: ['On', null] },
      ]) {
        expect(
          convert({
            components: {
              schemas: { Target: enumOnly, Owner: { not: { oneOf: [{ type: 'null' }, ref] } } },
            },
          }).components?.schemas?.Owner,
        ).toEqual({ not: { oneOf: [ref, onlyNull] } })
      }
    })

    it('keeps only the $ref of an anyOf with null when the target admits null, as GitHub writes it', () => {
      const ref = { $ref: '#/components/schemas/Pet' }
      const owner = (target: OpenAPIV3_1.SchemaObject, extra: object = {}) =>
        convert({
          components: {
            schemas: { Pet: target, Owner: { ...extra, anyOf: [{ type: 'null' }, ref] } },
          },
        }).components?.schemas?.Owner
      expect(owner({ type: ['object', 'null'], properties: { a: { type: 'string' } } })).toEqual(
        ref,
      )
      expect(owner({ type: ['string', 'null'], enum: ['a', null] })).toEqual(ref)
      // An `enum` that lacks null gets it. A `const` can reject it.
      expect(owner({ type: ['string', 'null'], enum: ['a'] })).toEqual(ref)
      expect(owner({ type: ['string', 'null'], const: 'a' })).toEqual({ anyOf: [ref, onlyNull] })
      // A `$ref` takes no description in 3.0, so an `allOf` holds it. An `enum` can reject null.
      expect(owner({ type: ['object', 'null'] }, { description: 'A' })).toEqual({
        description: 'A',
        allOf: [ref],
      })
      expect(owner({ type: ['string', 'null'] }, { enum: ['a'] })).toEqual({
        type: 'string',
        enum: ['a'],
        anyOf: [ref, onlyNull],
      })
      // The target of a `$ref` beside the `type` can reject null too, so the pair stays.
      const pet: OpenAPIV3_1.SchemaObject = {
        $ref: '#/components/schemas/Base',
        type: ['object', 'null'],
      }
      const nullablePet = { anyOf: [{ type: 'null' as const }, ref] }
      expect(
        convert({
          components: { schemas: { Base: { type: 'object' }, Pet: pet, Owner: nullablePet } },
        }).components?.schemas?.Owner,
      ).toEqual({ anyOf: [ref, onlyNull] })
    })

    it('keeps only the $ref of an anyOf with null when the target is a nullable anyOf, as Zod and Pydantic write it', () => {
      const ref = { $ref: '#/components/schemas/Pet' }
      // oRPC writes Zod's `Pet.nullable()` this way when `Pet` is nullable and has an id.
      const owner = (target: OpenAPIV3_1.SchemaObject, extra: object = {}) =>
        convert({
          components: {
            schemas: { Pet: target, Owner: { ...extra, anyOf: [ref, { type: 'null' }] } },
          },
        }).components?.schemas?.Owner
      const pet = { type: 'object', properties: { n: { type: 'string' } } } as const
      expect(owner({ anyOf: [pet, { type: 'null' }] })).toEqual(ref)
      // Pydantic writes a `title` beside it, and Zod the `examples` of `.meta`.
      expect(owner({ title: 'Pet', anyOf: [pet, { type: 'null' }] })).toEqual(ref)
      expect(
        owner({ examples: [{ n: 'a' }], $comment: 'c', anyOf: [pet, { type: 'null' }] }),
      ).toEqual(ref)
      // A schema that accepts every value accepts null too.
      expect(owner({})).toEqual(ref)
      expect(owner({ description: 'Any JSON value' })).toEqual(ref)
      expect(owner({ examples: [1] })).toEqual(ref)
      // Null can fail every branch, or the `enum` beside them, which makes the pair a `oneOf`.
      expect(owner({ anyOf: [pet, { type: 'string' }] })).toEqual({ oneOf: [ref, onlyNull] })
      expect(owner({ anyOf: [{ type: 'string' }, { type: 'null' }], enum: ['a'] })).toEqual({
        oneOf: [ref, onlyNull],
      })
      // A `not` beside it can reject null too, so the pair stays.
      expect(owner({ anyOf: [pet, { type: 'null' }], not: { type: 'null' } })).toEqual({
        anyOf: [ref, onlyNull],
      })
      expect(owner({ anyOf: [pet, { type: 'null' }] }, { description: 'A' })).toEqual({
        description: 'A',
        allOf: [ref],
      })
    })

    it('keeps the null of an anyOf with null whose $ref leads back to it through such pairs', () => {
      const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
      const pair = (name: string) => ({ anyOf: [ref(name), { type: 'null' as const }] })
      const schemas = (input: Record<string, OpenAPIV3_1.SchemaObject>) =>
        convert({ components: { schemas: input } }).components?.schemas
      // In 3.1 these admit only null, and the bare `$ref`s would match nothing.
      expect(schemas({ A: pair('A') })).toEqual({ A: { anyOf: [ref('A'), onlyNull] } })
      expect(schemas({ A: pair('B'), B: pair('A') })).toEqual({
        A: { anyOf: [ref('B'), onlyNull] },
        B: { anyOf: [ref('A'), onlyNull] },
      })
      // One that leads into such a loop, without being on it, keeps the `$ref`.
      expect(schemas({ A: pair('B'), B: pair('C'), C: pair('B') })).toEqual({
        A: ref('B'),
        B: { anyOf: [ref('C'), onlyNull] },
        C: { anyOf: [ref('B'), onlyNull] },
      })
      // A chain that ends at a schema admitting null keeps each `$ref` alone.
      expect(schemas({ A: pair('B'), B: pair('C'), C: { type: ['string', 'null'] } })).toEqual({
        A: ref('B'),
        B: ref('C'),
        C: { type: 'string', nullable: true },
      })
      // So does a pair whose `$ref` rejects null, which keeps null.
      expect(schemas({ A: pair('B'), B: pair('C'), C: { type: 'string' } })).toEqual({
        A: ref('B'),
        B: { oneOf: [ref('C'), onlyNull] },
        C: { type: 'string' },
      })
      // A target with more branches stays a union that holds null itself.
      const union = { anyOf: [ref('A'), { type: 'string' as const }, { type: 'null' as const }] }
      expect(schemas({ A: pair('B'), B: union })).toEqual({
        A: ref('B'),
        B: { anyOf: [ref('A'), { type: 'string' }, onlyNull] },
      })
      // Annotations beside a pair count for nothing.
      expect(schemas({ A: { $comment: 'c', ...pair('A') } })).toEqual({
        A: { anyOf: [ref('A'), onlyNull] },
      })
      expect(schemas({ A: pair('B'), B: { examples: [], ...pair('A') } })).toEqual({
        A: { anyOf: [ref('B'), onlyNull] },
        B: { anyOf: [ref('A'), onlyNull] },
      })
      expect(schemas({ A: pair('B'), B: { description: 'B', ...pair('A') } })).toEqual({
        A: { anyOf: [ref('B'), onlyNull] },
        B: { description: 'B', anyOf: [ref('A'), onlyNull] },
      })
      // A pair nested in the target's union breaks the loop, and one pair stays.
      const nested = { anyOf: [ref('A'), onlyNull] }
      expect(schemas({ A: { anyOf: [pair('A'), { type: 'null' }] } })).toEqual({ A: nested })
      expect(schemas({ A: { anyOf: [{ oneOf: pair('A').anyOf }, { type: 'null' }] } })).toEqual({
        A: nested,
      })
      expect(
        schemas({
          A: pair('B'),
          B: { anyOf: [{ anyOf: [ref('A'), ref('B')] }, { type: 'null' }] },
        }),
      ).toEqual({ A: ref('B'), B: { anyOf: [ref('A'), ref('B'), onlyNull] } })
      expect(schemas({ A: pair('B'), B: { anyOf: [false, ref('A'), { type: 'null' }] } })).toEqual({
        A: { anyOf: [ref('B'), onlyNull] },
        B: { anyOf: [ref('A'), onlyNull] },
      })
      // As does a loop through a nested pair, or a duplicate `$ref`, or null
      // written as `const`.
      expect(
        schemas({
          A: pair('B'),
          B: { anyOf: [{ anyOf: [ref('A'), { const: null }] }, { type: 'null' }] },
        }),
      ).toEqual({ A: { anyOf: [ref('B'), onlyNull] }, B: { anyOf: [ref('A'), onlyNull] } })
      expect(schemas({ A: { anyOf: [ref('A'), ref('A'), { type: 'null' }] } })).toEqual({
        A: { anyOf: [ref('A'), onlyNull] },
      })
      // A cycle of objects in the target converts.
      const cyclic: Record<string, any> = { anyOf: [{ type: 'null' }] }
      cyclic.anyOf.unshift({ anyOf: [cyclic, { type: 'null' }] })
      expect(schemas({ A: pair('B'), B: cyclic })?.A).toEqual(ref('B'))
      const nullableSelf: Record<string, any> = { anyOf: [{ type: 'null' }] }
      nullableSelf.anyOf.unshift(nullableSelf)
      const self: Record<string, any> = { anyOf: [onlyNull] }
      self.anyOf.unshift(self)
      expect(schemas({ A: nullableSelf })).toEqual({ A: self })
      expect(schemas({ A: nullableSelf, B: ref('A') })?.A).toEqual(self)
      // A `$ref` whose target moves in 3.0 leads nowhere.
      expect(
        schemas({
          A: pair('B/properties/a'),
          B: { type: ['object', 'string'], properties: { a: { type: ['string', 'null'] } } },
        })?.A,
      ).toEqual(ref('B/properties/a'))
    })

    it('merges a branch in full where a cycle meets it before its conversion is done', () => {
      const node: Record<string, any> = { type: 'object', properties: {} }
      node.properties.parent = { anyOf: [node, { type: 'null' }] }
      const parent = (downgradeSchemaV31ToV30(node) as Record<string, any>).properties.parent
      expect(parent).toMatchObject({ type: 'object', nullable: true })
      expect(parent.properties.parent).toBe(parent)
    })

    it('adds the items 3.0 requires on arrays', () => {
      expect(downgradeSchemaV31ToV30({ type: 'array' })).toEqual({ type: 'array', items: {} })
    })
  })

  it('keeps a 3.0-style nullable beside a $ref, an allOf, or a union, as tsoa and OpenAI write it', () => {
    const user = { $ref: '#/components/schemas/User' }
    const text = { type: 'string' }
    const count = { type: 'number' }
    const onlyNull = { type: 'boolean', nullable: true, enum: [null] }
    const extra = { type: 'object', properties: { a: text } }
    expect(
      convert({
        components: {
          schemas: {
            User: { type: 'object' },
            Ref: { ...user, nullable: true, description: 'd' },
            Wrapped: { allOf: [user], nullable: true },
            // Only null matches it.
            WrappedNever: { allOf: [{ not: {} }], nullable: true },
            All: { allOf: [user, extra], nullable: true },
            Beside: { allOf: [user], minProperties: 1, nullable: true },
            Union: { type: 'object', properties: { a: { anyOf: [text, count], nullable: true } } },
            // Null is there already.
            Pair: { anyOf: [user, { type: 'null' }], nullable: true },
            BesidePair: { anyOf: [user, { type: 'null' }], minProperties: 1, nullable: true },
            // A `$ref` to one takes null too, so a `oneOf` with null would reject it.
            Owner: { anyOf: [{ $ref: '#/components/schemas/Wrapped' }, { type: 'null' }] },
            Inner: { allOf: [{ ...user, nullable: true }] },
            InnerOwner: { anyOf: [{ $ref: '#/components/schemas/Inner' }, { type: 'null' }] },
            // These overlap now.
            Both: { oneOf: [{ allOf: [user, extra], nullable: true }, { type: 'null' }] },
            BothRef: { oneOf: [{ ...user, nullable: true }, { type: 'null' }] },
            Target: { anyOf: [{ type: 'object' }, extra], nullable: true },
            Pointer: { type: 'array', items: { $ref: '#/components/schemas/Target' } },
            Not: { not: { ...user, nullable: true } },
          } as any,
        },
      }).components?.schemas,
    ).toEqual({
      User: { type: 'object' },
      Ref: { description: 'd', oneOf: [user, onlyNull] },
      Wrapped: { anyOf: [user, onlyNull] },
      WrappedNever: {
        type: 'boolean',
        nullable: true,
        not: { enum: [true, false] },
        example: null,
      },
      All: { oneOf: [{ allOf: [user, extra] }, onlyNull] },
      Beside: { oneOf: [{ allOf: [user], minProperties: 1 }, onlyNull] },
      Union: { type: 'object', properties: { a: { oneOf: [text, count, onlyNull] } } },
      Pair: { oneOf: [user, onlyNull] },
      BesidePair: { oneOf: [user, onlyNull], minProperties: 1 },
      Owner: { anyOf: [{ $ref: '#/components/schemas/Wrapped' }, onlyNull] },
      Inner: { oneOf: [user, onlyNull] },
      InnerOwner: { anyOf: [{ $ref: '#/components/schemas/Inner' }, onlyNull] },
      Both: { oneOf: [{ allOf: [user, extra] }, onlyNull] },
      BothRef: { oneOf: [user, onlyNull] },
      Target: { type: 'object', nullable: true, anyOf: [{ type: 'object' }, extra, onlyNull] },
      Pointer: { type: 'array', items: { $ref: '#/components/schemas/Target' } },
      Not: {},
    })
  })

  it('drops a nullable type that only repeats those of the union beside it, as SmallRye writes it', () => {
    const user = { $ref: '#/components/schemas/User' }
    const loop = { $ref: '#/components/schemas/Loop' }
    const none = { type: 'null' }
    const onlyNull = { type: 'boolean', nullable: true, enum: [null] }
    expect(
      convert({
        components: {
          schemas: {
            User: { type: 'object' },
            Ref: { type: ['object', 'null'], description: 'd', anyOf: [user, none] },
            Enum: { type: ['string', 'null'], anyOf: [{ type: 'string', enum: ['a'] }, none] },
            One: { type: ['object', 'null'], oneOf: [user, none] },
            // The type narrows these, or belongs to a keyword beside it.
            Wider: { type: ['string', 'null'], anyOf: [{ type: ['string', 'number'] }, none] },
            Beside: { type: ['object', 'null'], minProperties: 1, anyOf: [user, none] },
            Other: { type: ['string', 'null'], anyOf: [user, none] },
            Untyped: { type: ['string', 'null'], anyOf: [{ minLength: 1 }, none] },
            // A loop of `$ref`s has no type to repeat.
            Loop: { $ref: '#/components/schemas/Back' },
            Back: loop,
            Looped: { type: ['object', 'null'], anyOf: [loop] },
          } as any,
        },
      }).components?.schemas,
    ).toEqual({
      User: { type: 'object' },
      Ref: { description: 'd', oneOf: [user, onlyNull] },
      Enum: { type: 'string', nullable: true, enum: ['a', null] },
      One: { oneOf: [user, onlyNull] },
      Wider: {
        type: 'string',
        nullable: true,
        oneOf: [{ type: 'string' }, { type: 'number' }, onlyNull],
      },
      Beside: { type: 'object', minProperties: 1, nullable: true, oneOf: [user, onlyNull] },
      Other: { type: 'string', nullable: true, oneOf: [user, onlyNull] },
      Untyped: {
        type: 'string',
        nullable: true,
        oneOf: [{ type: 'string', minLength: 1 }, onlyNull],
      },
      Loop: { $ref: '#/components/schemas/Back' },
      Back: loop,
      Looped: { type: 'object', nullable: true, anyOf: [loop] },
    })
  })

  it('reads type null beside a $ref, an allOf, or a union as a nullable one, as Java and .NET write it', () => {
    const user = { $ref: '#/components/schemas/User' }
    const none = { type: 'boolean', nullable: true, enum: [null] }
    const convertAll = (schemas: Record<string, unknown>): unknown =>
      convert({
        components: {
          schemas: { User: { type: 'object' }, Id: { type: 'string' }, ...schemas } as any,
        },
      }).components?.schemas
    const id = { $ref: '#/components/schemas/Id' }
    expect(
      convertAll({
        Ref: { ...user, type: 'null', description: 'd' },
        All: { type: 'null', allOf: [user] },
        Union: { type: 'null', oneOf: [user, id], description: 'd' },
        Any: { type: 'null', anyOf: [user, id] },
        // What does not match null may not be negated, as it matches more now.
        Not: { not: { ...user, type: 'null' } },
        // Null alone still means null alone.
        Null: { type: 'null', description: 'd' },
      }),
    ).toEqual({
      User: { type: 'object' },
      Id: { type: 'string' },
      Ref: { oneOf: [user, none], description: 'd' },
      All: { oneOf: [user, none] },
      Union: { oneOf: [user, id, none], description: 'd' },
      Any: { oneOf: [user, id, none] },
      Not: {},
      Null: {
        type: 'boolean',
        nullable: true,
        not: { enum: [true, false] },
        example: null,
        description: 'd',
      },
    })
  })

  it('reads an allOf of a $ref and only a nullable type as a nullable $ref, as zod-to-openapi writes it', () => {
    const user = { $ref: '#/components/schemas/User' }
    const none = { type: 'boolean', nullable: true, enum: [null] }
    const convertOne = (schema: unknown): unknown =>
      convert({ components: { schemas: { User: { type: 'object' }, Schema: schema } as any } })
        .components?.schemas?.Schema
    expect(convertOne({ allOf: [user, { type: ['object', 'null'], description: 'd' }] })).toEqual({
      oneOf: [user, none],
      description: 'd',
    })
    expect(
      convertOne({
        description: 'outer',
        allOf: [user, { nullable: true, description: 'inner', default: null }],
      }),
    ).toEqual({ oneOf: [user, none], description: 'outer', default: null })
    // What does not match null may not be negated, as it matches more now.
    expect(convertOne({ not: { allOf: [user, { type: ['object', 'null'] }] } })).toEqual({})
    // An extended one keeps the `allOf`, and says beside it that it is nullable.
    const more = { type: 'object', nullable: true, minProperties: 1 }
    expect(convertOne({ allOf: [user, { type: ['object', 'null'], minProperties: 1 }] })).toEqual({
      type: 'object',
      nullable: true,
      allOf: [user, more],
    })
    expect(convertOne({ allOf: [user, { type: ['array', 'null'], minItems: 1 }] })).toEqual({
      type: 'array',
      nullable: true,
      items: {},
      allOf: [user, { type: 'array', nullable: true, minItems: 1, items: {} }],
    })
    // Any other `allOf` stays as it is.
    expect(
      convertOne({ type: 'string', allOf: [user, { type: ['object', 'null'], minProperties: 1 }] }),
    ).toEqual({ type: 'string', allOf: [user, more] })
    expect(convertOne({ allOf: [user, { type: ['object', 'null'] }, user] })).toEqual({
      allOf: [user, { type: 'object', nullable: true }, user],
    })
    expect(convertOne({ allOf: [{ type: 'object' }, { type: ['object', 'null'] }] })).toEqual({
      allOf: [{ type: 'object' }, { type: 'object', nullable: true }],
    })
    expect(convertOne({ allOf: [user, user, { type: ['object', 'null'] }] })).toEqual({
      allOf: [user, user, { type: 'object', nullable: true }],
    })
    expect(convertOne({ allOf: [user, { type: 'object' }] })).toEqual({
      allOf: [user, { type: 'object' }],
    })
  })

  it('reads an allOf that ends with null as a nullable allOf, as swagger-php writes it', () => {
    const [cat, dog] = ['Cat', 'Dog'].map((name) => ({ $ref: `#/components/schemas/${name}` }))
    const none = { type: 'boolean', nullable: true, enum: [null] }
    const animal = { type: 'object' }
    const convertOne = (schema: unknown): unknown =>
      convert({ components: { schemas: { Cat: animal, Dog: animal, Schema: schema } as any } })
        .components?.schemas?.Schema
    expect(convertOne({ allOf: [cat, dog, { type: 'null' }], description: 'd' })).toEqual({
      oneOf: [{ allOf: [cat, dog] }, none],
      description: 'd',
    })
    expect(
      convertOne({
        allOf: [
          { type: 'string', maxLength: 9 },
          { type: 'null', title: 't' },
        ],
      }),
    ).toEqual({ type: 'string', maxLength: 9, nullable: true, title: 't' })
    // Null elsewhere stays as it is, and so does null alone.
    expect(convertOne({ allOf: [cat, { type: 'null' }, dog] })).toEqual({ allOf: [cat, none, dog] })
    expect(convertOne({ allOf: [{ type: 'null' }] })).toEqual(none)
  })

  it('writes a $ref to a null-only component in a union as null, as drf-spectacular writes NullEnum', () => {
    const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
    const none = { type: 'boolean', nullable: true, enum: [null] }
    const neverBoolean = {
      type: 'boolean',
      nullable: true,
      not: { enum: [true, false] },
      example: null,
    }
    const status = { type: 'string', enum: ['a', 'b'] }
    const schemas = {
      StatusEnum: status,
      NullEnum: { enum: [null] },
      Null: { type: 'null', description: 'd' },
      One: { oneOf: [ref('StatusEnum'), ref('NullEnum')] },
      Any: { anyOf: [ref('StatusEnum'), ref('Null')] },
      Alone: ref('NullEnum'),
      Lacking: { type: 'null', enum: ['x'] },
      Nullable: { anyOf: [ref('Lacking'), { type: 'null' }] },
      // Nothing matches the first branch of these, so they are null alone.
      Text: { type: 'string', enum: [null] },
      Part: { enum: [null], not: {} },
      Others: { oneOf: [ref('Text'), ref('Part'), { type: 'null' }] },
      Sibling: { oneOf: [{ ...ref('NullEnum'), not: {} }, { type: 'null' }] },
    }
    expect(convert({ components: { schemas: schemas as any } }).components?.schemas).toEqual({
      StatusEnum: status,
      NullEnum: neverBoolean,
      Null: { ...neverBoolean, description: 'd' },
      One: { oneOf: [ref('StatusEnum'), none] },
      Any: { oneOf: [ref('StatusEnum'), none] },
      Alone: ref('NullEnum'),
      Lacking: neverBoolean,
      Nullable: ref('Lacking'),
      Text: { type: 'string', enum: [null] },
      Part: { ...none, not: {} },
      Others: { oneOf: [ref('Text'), ref('Part'), none] },
      Sibling: neverBoolean,
    })
  })

  it('keeps a null branch as it is when a property shares its object', () => {
    const nothing = { type: 'null' } as const
    const union = [{ type: 'object' }, { type: 'string' }] as const
    expect(
      downgradeSchemaV31ToV30({ properties: { a: nothing, b: { anyOf: [...union, nothing] } } }),
    ).toEqual({
      properties: {
        a: { type: 'boolean', nullable: true, not: { enum: [true, false] }, example: null },
        b: { oneOf: [{ type: 'object', additionalProperties: true }, union[1], onlyNull] },
      },
    })
  })

  it('shares no list of null, which a YAML dump would write as an alias', () => {
    const maybe = { $ref: '#/components/schemas/MaybePet' }
    const { schemas } = downgradeSpecV31ToV30({
      openapi: '3.1.0',
      info: { title: 'T', version: '1' },
      components: {
        schemas: {
          Pet: { type: 'object' },
          MaybePet: { anyOf: [{ $ref: '#/components/schemas/Pet' }, { type: 'null' }] },
          Owner: { type: 'object', properties: { first: maybe, second: { ...maybe } } },
        },
      },
    }).components as Record<string, any>
    const { first, second } = schemas.Owner.properties
    const lists = [schemas.MaybePet, first, second].map((schema) => schema.oneOf[1].enum)

    expect(lists).toStrictEqual([[null], [null], [null]])
    expect(new Set(lists).size).toBe(3)
  })
})
