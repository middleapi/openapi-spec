import { downgradeSchemaV31ToV30, downgradeSpecV31ToV30 } from '@openapi-spec/downgrader'
import type * as OpenAPIV3_0 from '@openapi-spec/types/v3.0'
import type * as OpenAPIV3_1 from '@openapi-spec/types/v3.1'

import { convert, onlyNull, responses } from './shared'

describe('downgradeSchemaV31ToV30', () => {
  describe('$ref', () => {
    it('copies a string, number, boolean or array into a component that only adds to a $ref to it', () => {
      const refTo = (name: string) => ({ $ref: `#/components/schemas/${name}` })
      const schemas: Record<string, OpenAPIV3_1.SchemaObject> = {
        Id: { type: 'string', minLength: 1, description: 'An id' },
        PetId: { ...refTo('Id'), description: 'The id of a pet' },
        ShortId: { allOf: [refTo('Id')], maxLength: 9 },
        Ids: { type: ['array', 'null'], items: refTo('Id') },
        PetIds: { ...refTo('Ids'), title: 'Pets' },
        Secret: { type: 'string', writeOnly: true },
        ShownSecret: { ...refTo('Secret'), readOnly: true, default: 7 },
        // This comes before what it narrows, which narrows another one.
        LongestId: { ...refTo('LongId'), type: 'string', minLength: 3 },
        // Zod repeats all of the type that `Id.min(2)` narrows.
        LongId: { ...refTo('Id'), type: 'string', minLength: 2, description: 'A long id' },
        Price: { type: 'number', exclusiveMinimum: 0, maximum: 99 },
        LowPrice: { ...refTo('Price'), type: 'number', exclusiveMinimum: 1, maximum: 9 },
      }
      const copied = convert({ components: { schemas } }).components?.schemas as any
      expect(copied).toEqual({
        Id: schemas.Id,
        PetId: { type: 'string', minLength: 1, description: 'The id of a pet' },
        ShortId: { type: 'string', minLength: 1, maxLength: 9, description: 'An id' },
        Ids: { type: 'array', nullable: true, items: refTo('Id') },
        PetIds: { type: 'array', nullable: true, items: refTo('Id'), title: 'Pets' },
        Secret: schemas.Secret,
        // 3.0 forbids both `readOnly` and `writeOnly`, and a `default` of another type.
        ShownSecret: { type: 'string', readOnly: true },
        LongestId: { type: 'string', minLength: 3, description: 'A long id' },
        LongId: { type: 'string', minLength: 2, description: 'A long id' },
        Price: { type: 'number', minimum: 0, exclusiveMinimum: true, maximum: 99 },
        LowPrice: { type: 'number', minimum: 1, exclusiveMinimum: true, maximum: 9 },
      })
      expect(copied.PetIds.items).not.toBe(copied.Ids.items)
    })

    it('keeps the $ref of such a component to an object, enum or union, beside a wider limit or another member, or if another $ref points to it', () => {
      const refTo = (name: string) => ({ $ref: `#/components/schemas/${name}` })
      const schemas: Record<string, OpenAPIV3_1.SchemaObject> = {
        Pet: { type: 'object', properties: { name: { type: 'string' } } },
        Cat: { ...refTo('Pet'), description: 'A cat' },
        Kind: { type: 'string', enum: ['cat', 'dog'] },
        PetKind: { ...refTo('Kind'), description: 'The kind of a pet' },
        Name: { type: 'string', maxLength: 9 },
        LongName: { ...refTo('Name'), maxLength: 12 },
        LowerName: { allOf: [refTo('Name'), { pattern: '^[a-z]+$' }, { pattern: '^.{2}' }] },
        // `typescript-fetch` does not compile a union with a date.
        Size: { oneOf: [{ type: 'string', format: 'date' }, { type: 'number' }] },
        PetSize: { ...refTo('Size'), description: 'The size of a pet' },
        // `PetName` holds what another `$ref` points to.
        PetName: { allOf: [refTo('Name')], description: 'A name' },
        OwnerName: refTo('PetName/allOf/0'),
        // The exclusive limits of 3.0 would exclude 5 and 50 too.
        Price: { type: 'number', exclusiveMinimum: 0 },
        MinPrice: { ...refTo('Price'), minimum: 5 },
        Share: { type: 'number', exclusiveMaximum: 99 },
        MaxShare: { ...refTo('Share'), maximum: 50 },
        Note: { type: ['string', 'null'] },
        FullNote: { ...refTo('Note'), type: 'string' },
        Loop: { ...refTo('Loop'), description: 'Itself' },
      }
      expect(convert({ components: { schemas } }).components?.schemas).toEqual({
        ...schemas,
        Cat: { allOf: [refTo('Pet')], description: 'A cat' },
        PetKind: { allOf: [refTo('Kind')], description: 'The kind of a pet' },
        LongName: { allOf: [refTo('Name')], maxLength: 12 },
        LowerName: { pattern: '^[a-z]+$', allOf: [refTo('Name'), { pattern: '^.{2}' }] },
        PetSize: { allOf: [refTo('Size')], description: 'The size of a pet' },
        Price: { type: 'number', minimum: 0, exclusiveMinimum: true },
        MinPrice: { allOf: [refTo('Price')], minimum: 5 },
        Share: { type: 'number', maximum: 99, exclusiveMaximum: true },
        MaxShare: { allOf: [refTo('Share')], maximum: 50 },
        Note: { type: 'string', nullable: true },
        FullNote: { type: 'string', allOf: [refTo('Note')] },
        Loop: { allOf: [refTo('Loop')], description: 'Itself' },
      })
    })

    it('puts a $ref after the allOf beside it, whose members other $refs may point to', () => {
      const id = { required: ['id'] }
      const name = { required: ['name'] }
      const first = { $ref: '#/components/schemas/User/allOf/0' }
      const schemas = {
        Pet: { type: 'object' as const },
        User: { $ref: '#/components/schemas/Pet', allOf: [id, name] },
        First: { items: first },
      }
      expect(convert({ components: { schemas } }).components?.schemas).toEqual({
        Pet: { type: 'object' },
        User: { allOf: [id, name, { $ref: '#/components/schemas/Pet' }] },
        First: { items: first },
      })
    })

    it('wraps a $ref with siblings in allOf, which 3.0 does not ignore', () => {
      expect(
        downgradeSchemaV31ToV30({ $ref: '#/components/schemas/User', description: 'The owner' }),
      ).toEqual({ description: 'The owner', allOf: [{ $ref: '#/components/schemas/User' }] })
      expect(downgradeSchemaV31ToV30({ $ref: '#/components/schemas/User' })).toEqual({
        $ref: '#/components/schemas/User',
      })
    })

    it('inlines $refs into $defs, cutting recursion with {}', () => {
      expect(
        downgradeSchemaV31ToV30({
          type: 'object',
          properties: { tree: { $ref: '#/$defs/Tree' }, root: { $ref: '#', description: 'kept' } },
          $defs: {
            Tree: {
              type: 'object',
              properties: { children: { type: 'array', items: { $ref: '#/$defs/Tree' } } },
            },
          },
        }),
      ).toEqual({
        type: 'object',
        properties: {
          tree: { type: 'object', properties: { children: { type: 'array', items: {} } } },
          root: { description: 'kept', allOf: [{ $ref: '#' }] },
        },
      })
    })

    it('inlines a $ref into part of a $defs entry from inside it, cutting recursion with {}', () => {
      const out = downgradeSchemaV31ToV30({
        type: 'object',
        properties: { a: { $ref: '#/$defs/A' } },
        $defs: {
          A: {
            type: 'object',
            properties: {
              child: {
                type: 'object',
                properties: { next: { $ref: '#/$defs/A/properties/child' } },
              },
            },
          },
        },
      })
      expect(out).toEqual({
        type: 'object',
        properties: {
          a: {
            type: 'object',
            properties: {
              child: {
                type: 'object',
                properties: { next: { type: 'object', properties: { next: {} } } },
              },
            },
          },
        },
      })
      expect(() => JSON.stringify(out)).not.toThrow()
    })

    it('inlines a $ref into part of a $defs entry from another entry inlined inside it', () => {
      const out = downgradeSchemaV31ToV30({
        type: 'object',
        properties: { a: { $ref: '#/$defs/A' } },
        $defs: {
          A: {
            type: 'object',
            properties: { c: { type: 'object', properties: { go: { $ref: '#/$defs/B' } } } },
          },
          B: { type: 'object', properties: { back: { $ref: '#/$defs/A/properties/c' } } },
        },
      })
      const back = { type: 'object', properties: { go: {} } }
      expect(out).toEqual({
        type: 'object',
        properties: {
          a: {
            type: 'object',
            properties: {
              c: {
                type: 'object',
                properties: { go: { type: 'object', properties: { back } } },
              },
            },
          },
        },
      })
      expect(() => JSON.stringify(out)).not.toThrow()
    })

    it('inlines a $ref to the $defs entry around a part being inlined', () => {
      const out = downgradeSchemaV31ToV30({
        type: 'object',
        properties: { p: { $ref: '#/$defs/A/properties/c' }, q: { $ref: '#/$defs/A' } },
        $defs: {
          A: {
            type: 'object',
            properties: {
              c: {
                type: 'object',
                properties: { n: { $ref: '#/$defs/A/properties/c' }, up: { $ref: '#/$defs/A' } },
              },
            },
          },
        },
      })
      const a = {
        type: 'object',
        properties: { c: { type: 'object', properties: { n: {}, up: {} } } },
      }
      expect(out).toEqual({
        type: 'object',
        properties: { p: { type: 'object', properties: { n: {}, up: a } }, q: a },
      })
      expect(() => JSON.stringify(out)).not.toThrow()
    })

    it('removes a discriminator over $refs into $defs, as Pydantic writes a tagged union', () => {
      const cat = { type: 'object', properties: { kind: { const: 'cat' } }, required: ['kind'] }
      const cat30 = { ...cat, properties: { kind: { type: 'string', enum: ['cat'] } } }
      const dog = { type: 'object', properties: { kind: { const: 'dog' } }, required: ['kind'] }
      const dog30 = { ...dog, properties: { kind: { type: 'string', enum: ['dog'] } } }
      const discriminator = {
        propertyName: 'kind',
        mapping: { cat: '#/$defs/Cat', dog: '#/$defs/Dog' },
      }
      expect(
        downgradeSchemaV31ToV30({
          oneOf: [{ $ref: '#/$defs/Cat' }, { $ref: '#/$defs/Dog' }],
          discriminator,
          $defs: { Cat: cat, Dog: dog },
        } as OpenAPIV3_1.SchemaObject),
      ).toEqual({ oneOf: [cat30, dog30] })
      // As msgspec writes it, and with only one branch from `$defs`.
      expect(
        downgradeSchemaV31ToV30({
          anyOf: [{ $ref: '#/components/schemas/Cat' }, { $ref: '#/definitions/Dog' }],
          discriminator: { propertyName: 'kind' },
          definitions: { Dog: dog },
        }),
      ).toEqual({ anyOf: [{ $ref: '#/components/schemas/Cat' }, dog30] })
      // Kept over `$ref`s kept as written, or into `$defs` that dangle.
      for (const branches of [
        [{ $ref: '#/components/schemas/Cat' }, { $ref: '#/components/schemas/Dog' }],
        [{ $ref: '#/$defs/Cat' }, { $ref: '#/$defs/Dog' }],
      ]) {
        expect(downgradeSchemaV31ToV30({ oneOf: branches, discriminator })).toEqual({
          oneOf: branches,
          discriminator,
        })
      }
    })

    it('writes the mapping a discriminator lacks when each branch holds the tag to values of its own, as OpenAI writes a union', () => {
      const tag = (kind: OpenAPIV3_1.SchemaObject): OpenAPIV3_1.SchemaObject => ({
        type: 'object',
        properties: { kind },
        required: ['kind'],
      })
      const cat = { $ref: '#/components/schemas/Cat' }
      const dog = { $ref: '#/components/schemas/Dog' }
      const other = { $ref: '#/components/schemas/Other' }
      const mapped = (
        oneOf: OpenAPIV3_1.SchemaObject[],
        kind: OpenAPIV3_1.SchemaObject,
        mapping?: Record<string, string>,
      ) => {
        const { schemas } = downgradeSpecV31ToV30({
          openapi: '3.1.0',
          info: { title: 't', version: '1' },
          components: {
            schemas: {
              Cat: tag({ const: 'cat' }),
              Dog: { allOf: [tag({ enum: ['dog', 'puppy'] }), { type: 'object' }] },
              Other: tag(kind),
              Pet: { oneOf, discriminator: { propertyName: 'kind', ...(mapping && { mapping }) } },
            },
          },
        }).components as { schemas: Record<string, OpenAPIV3_0.SchemaObject> }
        return schemas.Pet?.discriminator
      }
      const propertyName = 'kind'
      const mapping = { cat: cat.$ref, dog: dog.$ref, puppy: dog.$ref }
      expect(mapped([cat, dog], {})).toEqual({ propertyName, mapping })
      expect(mapped([cat, dog, other], { const: '__proto__' })).toEqual({
        propertyName,
        mapping: Object.fromEntries([...Object.entries(mapping), ['__proto__', other.$ref]]),
      })
      expect(mapped([cat, { ...dog, description: 'd' }], {})).toEqual({ propertyName, mapping })
      // Kept as written.
      const written = { cat: cat.$ref }
      expect(mapped([cat, dog], {}, written)).toEqual({ propertyName, mapping: written })
      // Removed where a tag is not known for every branch, no string, or the
      // same for two of them, as no value holds the name of its schema.
      const kinds: OpenAPIV3_1.SchemaObject[] = [
        { type: 'string' },
        { const: 1 },
        { enum: ['cow', 'cat'] },
      ]
      for (const kind of kinds) {
        expect(mapped([cat, dog, other], kind)).toBeUndefined()
      }
      expect(mapped([cat, other], { const: 'cat' })).toBeUndefined()
      // Without a `mapping`, a tag names its schema.
      expect(mapped([other], { type: 'string' })).toEqual({ propertyName })
      expect(mapped([other, other], { enum: ['Other', 'cow'] })).toEqual({ propertyName })
      expect(mapped([], {})).toEqual({ propertyName })
    })

    it('writes a plain schema name in a mapping as a $ref, where Kiota, NSwag and openapi-typescript stop', () => {
      const cat = '#/components/schemas/Cat'
      const pet = (mapping: Record<string, string>): OpenAPIV3_1.SchemaObject => ({
        type: 'object',
        properties: { kind: { type: 'string' } },
        discriminator: { propertyName: 'kind', mapping },
      })
      const Cat: OpenAPIV3_1.SchemaObject = { allOf: [{ $ref: '#/components/schemas/Pet' }] }
      const files = { 'Cat.yaml': 'Cat.yaml', 'dog': 'Dog', 'part': 'Cat/allOf/0' }
      const out = downgradeSpecV31ToV30({
        openapi: '3.1.2',
        info: { title: 'API', version: '1.0.0' },
        components: { schemas: { Pet: pet({ cat: 'Cat', kitty: cat, ...files }), Cat } },
      })
      expect(out.components?.schemas).toEqual({ Pet: pet({ cat, kitty: cat, ...files }), Cat })
    })

    it('writes the mapping of a recursive union that a union before it leads to, as OpenAI writes a filter', () => {
      const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
      const schemas = convert({
        components: {
          schemas: {
            Filters: { anyOf: [ref('Compound'), ref('Missing')] },
            Compound: {
              type: 'object',
              required: ['type'],
              properties: {
                type: { type: 'string', enum: ['and', 'or'] },
                filters: {
                  type: 'array',
                  items: { oneOf: [ref('Compound')], discriminator: { propertyName: 'type' } },
                },
              },
            },
          },
        },
      }).components?.schemas
      const mapping = { and: ref('Compound').$ref, or: ref('Compound').$ref }
      expect(schemas).toHaveProperty('Compound.properties.filters.items.discriminator', {
        propertyName: 'type',
        mapping,
      })
    })

    it('removes a discriminator over an inline branch, as OpenAI and ImageKit write one', () => {
      const ref = { $ref: '#/components/schemas/Cat' }
      const inline = { type: 'object', properties: { kind: { type: 'string' } } } as const
      const discriminator = { propertyName: 'kind', mapping: { cat: ref.$ref } }
      for (const branches of [
        [inline, { ...inline, minProperties: 2 }],
        [ref, inline],
        [ref, { ...ref, minProperties: 2 }],
      ]) {
        for (const key of ['oneOf', 'anyOf'] as const) {
          const out = downgradeSchemaV31ToV30({ [key]: branches, discriminator })
          expect(out).toHaveProperty(key)
          expect(out).not.toHaveProperty('discriminator')
        }
      }
      // Kept on a base that others extend, whose inline branches only restrict it.
      const tag: OpenAPIV3_1.SchemaObject = {
        properties: { kind: { type: 'string', enum: ['cat'] } },
        required: ['kind'],
      }
      const base = { ...inline, discriminator: { propertyName: 'kind' } }
      for (const anyOf of [[{ minProperties: 1 }], [tag]]) {
        expect(downgradeSchemaV31ToV30({ ...base, anyOf })).toEqual({ ...base, anyOf })
      }
      const Pet = { ...base, anyOf: [{ ...ref, minProperties: 2 }] }
      expect(convert({ components: { schemas: { Cat: tag, Pet } } }).components?.schemas).toEqual({
        Cat: tag,
        Pet: { ...base, anyOf: [{ minProperties: 2, allOf: [ref] }] },
      })
    })

    it('removes a discriminator that a $ref or a type list would give an allOf or anyOf to act on', () => {
      const discriminator = { propertyName: 'type', mapping: { a: '#/components/schemas/A' } }
      const ref = { $ref: '#/components/schemas/A' }
      // As Pydantic writes a tagged union of a single member.
      expect(downgradeSchemaV31ToV30({ title: 'T', discriminator, ...ref })).toEqual({
        title: 'T',
        allOf: [ref],
      })
      // As Exa writes it, the `$ref` then stays bare.
      expect(downgradeSchemaV31ToV30({ discriminator, ...ref })).toStrictEqual(ref)
      expect(downgradeSchemaV31ToV30({ type: ['integer', 'object'], discriminator })).toEqual({
        oneOf: [{ type: 'integer' }, { type: 'object', additionalProperties: true }],
      })
      const base = { type: 'object', properties: { type: { type: 'string' } } } as const
      expect(downgradeSchemaV31ToV30({ ...base, ...ref, discriminator })).toEqual({
        ...base,
        allOf: [ref],
      })
      // A base object keeps it, and so does a `$ref` beside branches.
      expect(downgradeSchemaV31ToV30({ ...base, discriminator })).toEqual({
        ...base,
        discriminator,
      })
      expect(downgradeSchemaV31ToV30({ ...base, type: ['object', 'null'], discriminator })).toEqual(
        { ...base, nullable: true, discriminator },
      )
      expect(downgradeSchemaV31ToV30({ ...ref, oneOf: [ref], discriminator })).toEqual({
        oneOf: [ref],
        discriminator,
        allOf: [ref],
      })
      for (const key of ['anyOf', 'allOf'] as const) {
        expect(downgradeSchemaV31ToV30({ ...ref, [key]: [ref], discriminator })).toHaveProperty(
          'discriminator',
          discriminator,
        )
      }
    })

    it('keeps a $ref beside only annotations bare in a union', () => {
      // As Anthropic describes each branch of a tagged union. 3.0 maps a
      // discriminator only to the `$ref`s among the branches.
      const text = '#/components/schemas/Text'
      const image = '#/components/schemas/Image'
      const discriminator = { propertyName: 'type', mapping: { text, image } }
      for (const key of ['oneOf', 'anyOf'] as const) {
        expect(
          downgradeSchemaV31ToV30({
            [key]: [
              {
                '$ref': text,
                'description': 'Text',
                'title': 'Text',
                'deprecated': true,
                'examples': [{ type: 'text' }],
                '$comment': 'A text block',
                'x-kind': 'a',
              },
              { $ref: image },
            ],
            discriminator,
          }),
        ).toEqual({ [key]: [{ $ref: text }, { $ref: image }], discriminator })
      }
      // Also without a discriminator, as utoipa describes each variant.
      const branches = [{ $ref: text, description: 'Text' }, { $ref: image }]
      expect(downgradeSchemaV31ToV30({ oneOf: branches })).toEqual({
        oneOf: [{ $ref: text }, { $ref: image }],
      })
      expect(
        downgradeSchemaV31ToV30({
          oneOf: [...branches, { $ref: '#/$defs/Dog' }],
          discriminator,
          $defs: { Dog: { type: 'object' } },
        }),
      ).toEqual({ oneOf: [{ $ref: text }, { $ref: image }, { type: 'object' }] })
      expect(downgradeSchemaV31ToV30({ anyOf: [...branches, { type: 'null' }] })).toMatchObject({
        anyOf: [{ $ref: text }, { $ref: image }, onlyNull],
      })
      // The only one beside null leaves its annotations to the pair, and an inline one keeps them.
      const pair = { anyOf: [branches[0]!, { type: 'null' as const }] }
      expect(downgradeSchemaV31ToV30(pair)).toMatchObject({ description: 'Text' })
      const inline = [{ type: 'object' as const, description: 'Text' }, { $ref: image }]
      expect(downgradeSchemaV31ToV30({ oneOf: inline })).toEqual({ oneOf: inline })
      const [object, other] = inline
      const nested = [{ allOf: [{ type: 'object' as const }], description: 'Text' }, other!]
      expect(downgradeSchemaV31ToV30({ oneOf: nested })).toEqual({ oneOf: [object, other] })
    })

    it('keeps the $ref to a nullable component that says more than a $ref', () => {
      const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
      const onlyNull = { type: 'boolean' as const, nullable: true, enum: [null] }
      // Written where it is used, `Node` would hold itself without an end.
      expect(
        convert({
          components: {
            schemas: {
              Base: { type: 'object' },
              Node: {
                anyOf: [{ ...ref('Base'), properties: { next: ref('Node') } }, { type: 'null' }],
              },
              Both: { anyOf: [ref('Base'), { type: 'null' }], oneOf: [{ items: ref('Both') }, {}] },
            },
          },
        }).components?.schemas,
      ).toEqual({
        Base: { type: 'object' },
        Node: {
          anyOf: [{ allOf: [ref('Base')], properties: { next: ref('Node') } }, onlyNull],
        },
        Both: { anyOf: [ref('Base'), onlyNull], oneOf: [{ items: ref('Both') }, {}] },
      })
    })

    it('writes a component that is only a nullable $ref where it is used, as Zod names one in a recursive schema', () => {
      const node = '#/components/schemas/Node'
      const next = '#/components/schemas/__schema0'
      const more = '#/components/schemas/More'
      const one = '#/components/schemas/One'
      const three = '#/components/schemas/Three'
      const pair = { oneOf: [{ $ref: node }, { type: 'boolean', nullable: true, enum: [null] }] }
      const out = convert({
        paths: {
          '/next': {
            get: {
              responses: {
                200: {
                  description: 'OK',
                  content: { 'application/json': { schema: { $ref: next } } },
                },
              },
            },
          },
        },
        components: {
          schemas: {
            Node: {
              type: 'object',
              properties: {
                next: { $ref: next },
                described: { $ref: next, description: 'Mine' },
                one: { $ref: one },
                // None of these is only a nullable `$ref`.
                three: { $ref: three },
                more: { $ref: more },
                closed: { $ref: next, minProperties: 1 },
              },
              additionalProperties: { $ref: next },
            },
            __schema0: { anyOf: [{ $ref: node }, { type: 'null' }], description: 'The next' },
            More: { anyOf: [{ $ref: node }, { type: 'null' }], minProperties: 1 },
            One: { oneOf: [{ $ref: node }, { type: 'null' }] },
            Three: { anyOf: [{ $ref: node }, { $ref: next }, { type: 'null' }] },
            List: { type: 'array', items: { $ref: next } },
          },
        },
      })
      const { Node, __schema0, List } = (out.components?.schemas ?? {}) as Record<string, any>
      expect(Node).toMatchObject({
        properties: {
          next: { ...pair, description: 'The next' },
          described: { ...pair, description: 'Mine' },
          one: pair,
          three: { $ref: three },
          more: { $ref: more },
          closed: { allOf: [{ $ref: next }], minProperties: 1 },
        },
        additionalProperties: { ...pair, description: 'The next' },
      })
      // NSwag gives a `$ref` to a `oneOf` with null a type it never defines.
      expect(__schema0).toEqual({ description: 'The next', anyOf: pair.oneOf })
      expect(List.items).toEqual({ ...pair, description: 'The next' })
      expect(out.paths['/next']?.get?.responses?.['200']).toMatchObject({
        content: { 'application/json': { schema: { ...pair, description: 'The next' } } },
      })
    })

    it('drops a copy of the target beside a $ref, as Zod writes for a schema described twice', () => {
      const $ref = '#/components/schemas/User'
      const User: OpenAPIV3_1.SchemaObject = {
        type: 'object',
        properties: { name: { type: 'string', minLength: 1 } },
        required: ['name'],
        additionalProperties: false,
      }
      const Role: OpenAPIV3_1.SchemaObject = { type: 'string', enum: ['admin', 'user'] }
      const Loose: OpenAPIV3_1.SchemaObject = { type: ['string', 'null'], maxLength: 5 }
      const out = downgradeSpecV31ToV30({
        openapi: '3.1.2',
        info: { title: 'API', version: '1.0.0' },
        components: {
          schemas: {
            User: { ...User, description: 'A user' },
            Role,
            // 3.0-style, so the target takes null in 3.0 only.
            Nullable: { ...Role, nullable: true } as OpenAPIV3_1.SchemaObject,
            Loose,
            Sealed: { properties: User.properties, unevaluatedProperties: false },
            Row: { type: 'array', prefixItems: [{ type: 'string' }], items: { type: 'number' } },
            Post: {
              type: 'object',
              properties: {
                author: { ...User, description: 'The author', examples: [{ name: 'Ann' }], $ref },
                editor: { anyOf: [{ ...User, description: 'The editor', $ref }, { type: 'null' }] },
                copy: { ...User, $ref },
                role: { enum: Role.enum, $ref: '#/components/schemas/Role' },
                note: { ...Loose, $ref: '#/components/schemas/Loose' },
                // Without the `properties`, it allows none.
                empty: { additionalProperties: false, $ref },
                sealed: { unevaluatedProperties: false, $ref: '#/components/schemas/Sealed' },
                // Without the `prefixItems`, it allows no first string.
                numbers: { items: { type: 'number' }, $ref: '#/components/schemas/Row' },
                short: { ...User, minProperties: 1, $ref },
                old: { ...Role, $ref: '#/components/schemas/Nullable' },
              },
            },
          },
        },
      })
      const { additionalProperties, ...open } = User
      expect(out.components?.schemas?.Post).toEqual({
        type: 'object',
        properties: {
          author: { description: 'The author', example: { name: 'Ann' }, allOf: [{ $ref }] },
          editor: { description: 'The editor', oneOf: [{ $ref }, onlyNull] },
          copy: { $ref },
          role: { $ref: '#/components/schemas/Role' },
          note: { $ref: '#/components/schemas/Loose' },
          empty: { additionalProperties, allOf: [{ $ref }] },
          sealed: { $ref: '#/components/schemas/Sealed' },
          numbers: { items: { type: 'number' }, allOf: [{ $ref: '#/components/schemas/Row' }] },
          short: { ...open, additionalProperties, minProperties: 1, allOf: [{ $ref }] },
          old: { ...Role, allOf: [{ $ref: '#/components/schemas/Nullable' }] },
        },
      })
    })

    it('drops a type that the target of the $ref beside it has too, as Better Auth writes it', () => {
      const user = '#/components/schemas/User'
      const role = '#/components/schemas/Role'
      const out = downgradeSpecV31ToV30({
        openapi: '3.1.2',
        info: { title: 'API', version: '1.0.0' },
        components: {
          schemas: {
            User: { type: 'object' },
            Role: { type: 'string', enum: ['admin', 'user'] },
            Session: {
              type: 'object',
              properties: {
                user: { type: 'object', $ref: user },
                owner: { type: 'object', $ref: user, description: 'The owner' },
                role: { type: 'string', $ref: role, default: 'user' },
                more: { type: 'object', $ref: user, minProperties: 1 },
              },
            },
          },
        },
      })
      expect(out.components?.schemas?.Session).toEqual({
        type: 'object',
        properties: {
          user: { $ref: user },
          owner: { description: 'The owner', allOf: [{ $ref: user }] },
          role: { default: 'user', allOf: [{ $ref: role }] },
          more: { type: 'object', minProperties: 1, allOf: [{ $ref: user }] },
        },
      })
    })

    it('keeps a $ref beside only annotations bare to a schema with a discriminator', () => {
      // As OpenAI describes a property holding a tagged union, Anthropic gives
      // it `examples`, and Adyen describes one holding a base with a `mapping`.
      // 3.0 reads an `allOf` that holds the `$ref` as one of the schemas the
      // discriminator picks among.
      const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
      const identification = {
        type: 'object',
        properties: { type: { type: 'string' } },
        discriminator: { propertyName: 'type', mapping: { iban: '#/components/schemas/Iban' } },
      } as const
      const out = convert({
        components: {
          schemas: {
            Strategy: {
              oneOf: [ref('Auto'), ref('Static')],
              discriminator: { propertyName: 'type' },
            },
            Identification: identification,
            // A target that is itself a `$ref` holds no `type` of its own.
            Alias: ref('Identification'),
            // Written 3.0-style, which lets it take null in 3.0.
            Nullable: { ...identification, nullable: true },
            // As Pydantic writes a tagged union, whose discriminator 3.0 removes.
            Pet: {
              oneOf: [ref('Pet/$defs/Cat')],
              discriminator: { propertyName: 'kind' },
              $defs: { Cat: { type: 'object' } },
            },
            Request: {
              type: 'object',
              properties: {
                strategy: { ...ref('Strategy'), description: 'The chunking strategy' },
                data: { ...ref('Strategy'), examples: [{ type: 'auto' }], $comment: 'Event data' },
                identification: { ...ref('Identification'), 'title': 'Account', 'x-a': 1 },
                // A `type` the target holds too, as OpenAI and the NPP API write.
                typed: { ...ref('Identification'), type: 'object', title: 'Typed' },
                nullable: { ...ref('Identification'), type: ['object', 'null'] },
                // A keyword that restricts more keeps the `allOf`.
                bounded: { ...ref('Identification'), type: 'object', minProperties: 1 },
                alias: { ...ref('Alias'), type: 'object' },
                nullableTarget: { ...ref('Nullable'), type: 'object' },
                pet: { ...ref('Pet'), description: 'Pet' },
                // A 3.0-style `nullable` means nothing beside a `$ref` without a `type`.
                nullableRef: { ...ref('Strategy'), nullable: true, description: 'd' },
                identified: { ...ref('Strategy'), $id: 'https://example.com/s', title: 'S' },
                // Beside a `type`, it lets the target take null in 3.0.
                typedNullable: { ...ref('Identification'), type: 'object', nullable: true },
              },
            },
          },
        },
      })
      expect(out.components?.schemas?.Request).toEqual({
        type: 'object',
        properties: {
          strategy: ref('Strategy'),
          data: ref('Strategy'),
          identification: ref('Identification'),
          typed: ref('Identification'),
          nullable: { type: 'object', nullable: true, allOf: [ref('Identification')] },
          bounded: { type: 'object', minProperties: 1, allOf: [ref('Identification')] },
          alias: { type: 'object', allOf: [ref('Alias')] },
          nullableTarget: { type: 'object', allOf: [ref('Nullable')] },
          pet: { description: 'Pet', allOf: [ref('Pet')] },
          nullableRef: { description: 'd', anyOf: [ref('Strategy'), onlyNull] },
          identified: ref('Strategy'),
          typedNullable: { type: 'object', nullable: true, allOf: [ref('Identification')] },
        },
      })
      // A target that replaces the `$ref` keeps the annotations beside it.
      expect(
        downgradeSchemaV31ToV30({
          properties: { a: { $ref: '#/$defs/A', description: 'A' } },
          $defs: { A: identification },
        }),
      ).toEqual({ properties: { a: { ...identification, description: 'A' } } })
    })

    it('keeps a $ref beside only annotations bare to an array or map in an array or map', () => {
      const schemas = {
        Tags: { type: 'array', items: { type: 'string' } },
        Scores: { type: 'object', additionalProperties: { type: 'number' } },
        User: {
          type: 'object',
          properties: { name: { type: 'string' } },
          additionalProperties: true,
        },
      } as const
      const bare = (name: string) => ({ $ref: `#/components/schemas/${name}` })
      const described = (name: string) => ({ ...bare(name), description: 'a' })
      const wrapped = (name: string) => ({ description: 'a', allOf: [bare(name)] })
      expect(
        convert({
          components: {
            schemas: {
              ...schemas,
              A: { type: 'array', items: described('Tags') },
              B: { type: 'object', additionalProperties: described('Scores') },
              C: { type: 'array', items: described('User') },
              D: { type: 'object', properties: { tags: described('Tags') } },
              E: { type: 'array', items: { ...bare('Tags'), nullable: true } },
              Names: { type: ['array', 'null'], items: { type: 'string' } },
              Meta: { type: 'object', additionalProperties: true },
              F: { type: 'array', items: described('Names') },
              G: { type: 'array', items: described('Meta') },
              // Inlined, so nothing stands around it.
              H: {
                type: 'array',
                items: { $ref: '#/components/schemas/H/$defs/Row', description: 'a' },
                $defs: { Row: { type: 'array', items: { type: 'string' } } },
              },
            },
          },
        }).components?.schemas,
      ).toStrictEqual({
        ...schemas,
        A: { type: 'array', items: bare('Tags') },
        B: { type: 'object', additionalProperties: bare('Scores') },
        C: { type: 'array', items: wrapped('User') },
        D: { type: 'object', properties: { tags: wrapped('Tags') } },
        E: {
          type: 'array',
          items: { oneOf: [bare('Tags'), { type: 'boolean', nullable: true, enum: [null] }] },
        },
        Names: { type: 'array', nullable: true, items: { type: 'string' } },
        Meta: { type: 'object', additionalProperties: true },
        F: { type: 'array', items: bare('Names') },
        G: { type: 'array', items: bare('Meta') },
        H: {
          type: 'array',
          items: { description: 'a', type: 'array', items: { type: 'string' } },
        },
      })
    })

    it('keeps a $ref beside only annotations bare to a subtype of a schema with a discriminator', () => {
      // Hey API pins the tag of a schema whose `allOf` holds a `$ref` to a
      // subtype, as the NPP API describes a GeoJSON point, through any depth.
      const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
      const pet = {
        type: 'object',
        properties: { kind: { type: 'string' } },
        discriminator: { propertyName: 'kind', mapping: { cat: '#/components/schemas/Cat' } },
      } as const
      const out = convert({
        components: {
          schemas: {
            Pet: pet,
            Cat: { allOf: [ref('Pet'), { properties: { lives: { type: 'integer' } } }] },
            Kitten: { allOf: [ref('Cat')] },
            // No `discriminator` above it, also through a cycle of `allOf`s.
            Loop: { allOf: [ref('Loop')] },
            Plain: { allOf: [ref('Loop'), { type: 'object' }] },
            // As Pydantic writes a base, which replaces its `$ref`.
            Inline: { allOf: [ref('Inline/$defs/Base')], $defs: { Base: pet } },
            Owner: {
              type: 'object',
              properties: {
                cat: { ...ref('Cat'), description: 'The cat' },
                kitten: { ...ref('Kitten'), title: 'Kitten' },
                plain: { ...ref('Plain'), description: 'Plain' },
                inline: { ...ref('Inline'), description: 'Inline' },
              },
            },
          },
        },
      })
      expect(out.components?.schemas?.Owner).toEqual({
        type: 'object',
        properties: {
          cat: ref('Cat'),
          kitten: ref('Kitten'),
          plain: { description: 'Plain', allOf: [ref('Plain')] },
          inline: { description: 'Inline', allOf: [ref('Inline')] },
        },
      })
    })

    it('reads definitions, the draft-07 name of $defs, as $defs', () => {
      expect(
        downgradeSchemaV31ToV30({
          type: 'object',
          properties: { b: { $ref: '#/definitions/B' } },
          definitions: { B: { type: ['string', 'null'] } },
        }),
      ).toEqual({ type: 'object', properties: { b: { type: 'string', nullable: true } } })
    })

    it('replaces a $ref into a root key that becomes an extension with its target', () => {
      // SchemaStore-style schemas group definitions under keys of their own.
      expect(
        downgradeSchemaV31ToV30({
          type: 'object',
          properties: {
            image: { $ref: '#/CustomTypes/Path' },
            cat: { $ref: '#/components/schemas/Cat' },
            kept: { $ref: '#/properties/image' },
            self: { $ref: '#' },
          },
          CustomTypes: { Path: { type: ['string', 'null'] } },
          components: { schemas: { Cat: { const: 'cat' } } },
        }),
      ).toEqual({
        'type': 'object',
        'properties': {
          image: { type: 'string', nullable: true },
          cat: { type: 'string', enum: ['cat'] },
          kept: { $ref: '#/properties/image' },
          self: { $ref: '#' },
        },
        'x-CustomTypes': { Path: { type: ['string', 'null'] } },
        'x-components': { schemas: { Cat: { const: 'cat' } } },
      })
    })

    it('decodes percent-encoding, ~1, and ~0 in a $ref, in that order', () => {
      expect(
        downgradeSchemaV31ToV30({
          properties: { a: { $ref: '#/$defs/a%20b~1c~01' } },
          $defs: { 'a b/c~1': { type: ['string', 'null'] } },
        }),
      ).toEqual({ properties: { a: { type: 'string', nullable: true } } })
    })

    it('keeps an anyOf of a branch and null that a $ref points into, so the $ref still resolves', () => {
      const address = { type: 'object', properties: { city: { type: 'string' } } } as const
      expect(
        downgradeSchemaV31ToV30({
          type: 'object',
          properties: {
            home: { anyOf: [address, { type: 'null' }] },
            work: { anyOf: [{ $ref: '#/properties/home/anyOf/0' }, { type: 'null' }] },
          },
        }),
      ).toEqual({
        type: 'object',
        properties: {
          home: { anyOf: [address, onlyNull] },
          work: {
            oneOf: [{ $ref: '#/properties/home/anyOf/0' }, onlyNull],
          },
        },
      })
    })

    it('keeps an anyOf of a branch and null that a $ref inside it points into', () => {
      const node = {
        type: 'object',
        properties: { children: { type: 'array', items: { $ref: '#/anyOf/0' } } },
      } as const
      const out = downgradeSchemaV31ToV30({ anyOf: [node, { type: 'null' }] })
      expect(out).toEqual({ anyOf: [node, onlyNull] })
      expect(() => JSON.stringify(out)).not.toThrow()
    })

    it('makes a union that a $ref points to a oneOf where every client then compiles', () => {
      const text: OpenAPIV3_1.SchemaObject = { type: 'string' }
      const texts: OpenAPIV3_1.SchemaObject = { type: 'array', items: text }
      const key = (
        union: OpenAPIV3_1.SchemaObject,
        use?: OpenAPIV3_1.SchemaObject,
        others?: Record<string, OpenAPIV3_1.SchemaObject>,
      ): string => {
        const { Union } = convert({
          components: {
            schemas: {
              Union: union,
              Use: use ?? { items: { $ref: '#/components/schemas/Union' } },
              ...others,
            },
          },
        }).components!.schemas!
        return Object.keys(Union!).join()
      }
      const ref = { $ref: '#/components/schemas/Union' }
      const union: OpenAPIV3_1.SchemaObject = { anyOf: [text, { type: 'number' }] }
      expect(key(union)).toBe('oneOf')
      expect(key({ type: ['string', 'number', 'null'] })).toBe('oneOf')
      expect(key({ anyOf: [text, texts] })).toBe('oneOf')
      expect(key({ anyOf: [{ type: 'number' }, { type: 'string', enum: ['a'] }] })).toBe('oneOf')
      expect(key(union, { anyOf: [ref, { type: 'null' }] })).toBe('oneOf')
      // NSwag gives such a `$ref` a type it never defines.
      expect(key(union, { items: { ...ref, minLength: 1 } })).toBe('anyOf')
      expect(key(union, { allOf: [ref, { minLength: 1 }] })).toBe('anyOf')
      const alias = { $ref: '#/components/schemas/Alias', description: 'd' }
      expect(key(union, alias, { Alias: ref })).toBe('anyOf')
      const literal: OpenAPIV3_1.SchemaObject = { type: 'string', enum: ['a'] }
      expect(key({ anyOf: [texts, literal] })).toBe('anyOf')
      const patterns = [
        { type: 'string', pattern: 'a' },
        { type: 'string', pattern: 'b' },
      ] as const
      expect(key({ anyOf: [texts, { type: 'string', allOf: [...patterns] }] })).toBe('anyOf')
      // `typescript-fetch` writes code that does not compile for these.
      for (const items of [ref, union]) {
        expect(key({ anyOf: [text, { type: 'array', items }] })).toBe('anyOf')
      }
      expect(key({ anyOf: [{ type: 'number' }, { type: 'string', format: 'date-time' }] })).toBe(
        'anyOf',
      )
      expect(key({ anyOf: [text, { ...texts, uniqueItems: true }] })).toBe('anyOf')
      const pet: OpenAPIV3_1.SchemaObject = { type: 'object', properties: { name: text } }
      expect(key({ anyOf: [text, pet] })).toBe('oneOf')
      expect(key({ anyOf: [pet, literal] })).toBe('anyOf')
      expect(key({ anyOf: [text, { type: 'object' }] })).toBe('anyOf')
      // The same through a `$ref`.
      const named = { anyOf: [texts, { $ref: '#/components/schemas/Name' }] }
      expect(key(named, undefined, { Name: { type: 'number' } })).toBe('oneOf')
      const others: OpenAPIV3_1.SchemaObject[] = [
        pet,
        literal,
        { type: 'string', const: 'a' },
        { type: 'string', allOf: [...patterns] },
      ]
      for (const Name of others) {
        expect(key(named, undefined, { Name })).toBe('anyOf')
      }
    })

    it('puts a plain branch first in such a oneOf', () => {
      const pet: OpenAPIV3_1.SchemaObject = { type: 'object', properties: { name: {} } }
      const text: OpenAPIV3_1.SchemaObject = { type: 'string' }
      const list: OpenAPIV3_1.SchemaObject = { type: 'array', items: {} }
      const all: OpenAPIV3_1.SchemaObject = { type: 'string', enum: ['all'] }
      const limit: OpenAPIV3_1.SchemaObject = { type: 'integer' }
      const ref = (name: string): OpenAPIV3_1.ReferenceObject => ({
        $ref: `#/components/schemas/${name}`,
      })
      const schemas = convert({
        components: {
          schemas: {
            Owner: { anyOf: [list, pet, text] },
            Limit: { anyOf: [all, limit] },
            Id: { anyOf: [limit, text] },
            Page: {
              type: 'object',
              properties: { owner: ref('Owner'), limit: ref('Limit'), id: ref('Id') },
            },
          },
        },
      }).components?.schemas
      expect(schemas?.Owner).toEqual({ oneOf: [text, list, pet] })
      expect(schemas?.Limit).toEqual({ oneOf: [limit, all] })
      expect(schemas?.Id).toEqual({ oneOf: [limit, text] })
    })

    it('copies such a oneOf to where a $ref to it has a description', () => {
      const pet: OpenAPIV3_1.SchemaObject = { type: 'object', properties: { name: {} } }
      const text: OpenAPIV3_1.SchemaObject = { type: 'string' }
      const ref = { $ref: '#/components/schemas/Owner' }
      const use = { ...ref, description: 'd' }
      const convertUses = (
        owner: OpenAPIV3_1.SchemaObject,
        uses: Record<string, OpenAPIV3_1.SchemaObject>,
      ): unknown[] => {
        const { Owner, Uses } = convert({
          components: { schemas: { Owner: owner, Uses: { properties: uses } } },
        }).components!.schemas! as any
        return [Owner, ...Object.values(Uses.properties)]
      }
      const oneOf = [text, pet]
      const owner = { description: 'o', anyOf: [pet, text] }
      expect(convertUses(owner, { a: use, b: ref, c: { type: 'array', items: use } })).toEqual([
        { description: 'o', oneOf },
        { description: 'd', oneOf },
        ref,
        { type: 'array', items: { description: 'd', oneOf } },
      ])
      expect(convertUses(owner, { a: { description: 'd', anyOf: [ref, { not: {} }] } })).toEqual([
        { description: 'o', oneOf },
        { description: 'd', oneOf },
      ])
      const read = { title: 'Owner', readOnly: true, anyOf: [pet, text] }
      expect(convertUses(read, { a: { ...ref, writeOnly: true } })).toEqual([
        { title: 'Owner', readOnly: true, oneOf },
        { title: 'Owner', readOnly: true, oneOf },
      ])
      // The `anyOf` stays where the `$ref` does.
      const allOf = [ref]
      const lists: OpenAPIV3_1.SchemaObject = { anyOf: [pet, { type: 'array', items: {} }] }
      expect(convertUses(lists, { a: use })).toEqual([lists, { description: 'd', allOf }])
      expect(convertUses(owner, { a: use, b: { ...ref, minLength: 1 } })).toEqual([
        owner,
        { description: 'd', allOf },
        { minLength: 1, allOf },
      ])
      const both = { description: 'd', allOf: [ref, { $ref: '#/components/schemas/Uses' }] }
      expect(convertUses(owner, { a: both })).toEqual([owner, both])
      const first = { $ref: '#/components/schemas/Uses/properties/a/allOf/0' }
      expect(convertUses(owner, { a: { description: 'd', allOf }, b: first })).toEqual([
        owner,
        { description: 'd', allOf },
        first,
      ])
      const self: OpenAPIV3_1.SchemaObject = {
        anyOf: [text, { type: 'object', properties: { owner: use } }],
      }
      expect(convertUses(self, { a: use })).toEqual([
        { anyOf: [text, { type: 'object', properties: { owner: { description: 'd', allOf } } }] },
        { description: 'd', allOf },
      ])
      for (const described of [use, { description: 'd', allOf }]) {
        const schemas = convert({
          components: {
            schemas: {
              Owner: { anyOf: [pet, text] },
              Described: described,
              Use: { $ref: '#/components/schemas/Described', description: 'e' },
            },
          },
        }).components?.schemas
        expect(schemas?.Owner).toEqual({ anyOf: [pet, text] })
        expect(schemas?.Described).toEqual({ description: 'd', allOf })
      }
    })

    it('copies such a oneOf to an array or map of a nullable $ref to it', () => {
      const pet: OpenAPIV3_1.SchemaObject = { type: 'object', properties: { name: {} } }
      const text: OpenAPIV3_1.SchemaObject = { type: 'string' }
      const list: OpenAPIV3_1.SchemaObject = { type: 'array', items: {} }
      const ref = { $ref: '#/components/schemas/Owner' }
      const nullable: OpenAPIV3_1.SchemaObject = { anyOf: [ref, { type: 'null' }] }
      const convertUses = (
        owner: OpenAPIV3_1.SchemaObject,
        uses: Record<string, OpenAPIV3_1.SchemaObject>,
      ): unknown => {
        const { Owner, Uses } = convert({
          components: { schemas: { Owner: owner, Uses: { properties: uses } } },
        }).components!.schemas! as any
        return { Owner, ...Uses.properties }
      }
      const owner = { description: 'o', anyOf: [pet, text] }
      const oneOf = [text, pet]
      const pair = { oneOf: [ref, onlyNull] }
      expect(
        convertUses(owner, {
          list: { type: 'array', items: nullable },
          map: { type: 'object', additionalProperties: { ...nullable, description: 'd' } },
          // `typescript-fetch` reads the pair there.
          property: { ...nullable },
        }),
      ).toEqual({
        Owner: { description: 'o', oneOf },
        list: { type: 'array', items: { description: 'o', oneOf: [...oneOf, onlyNull] } },
        map: {
          type: 'object',
          additionalProperties: { description: 'd', oneOf: [...oneOf, onlyNull] },
        },
        property: pair,
      })
      // As for a `oneOf` in the input.
      const authored: OpenAPIV3_1.SchemaObject = { oneOf: [text, pet] }
      expect(
        convertUses(authored, {
          list: { type: 'array', items: nullable },
          described: { ...ref, description: 'd' },
        }),
      ).toEqual({
        Owner: authored,
        list: { type: 'array', items: { oneOf: [...oneOf, onlyNull] } },
        described: { description: 'd', oneOf },
      })
      // Null would match both branches of a union that already takes it.
      const withNull: OpenAPIV3_1.SchemaObject = { oneOf: [text, pet, { type: 'null' }] }
      expect(convertUses(withNull, { list: { type: 'array', items: nullable } })).toEqual({
        Owner: { oneOf: [...oneOf, onlyNull] },
        list: { type: 'array', items: { anyOf: [ref, onlyNull] } },
      })
      // Its `not` would reject the null branch beside it.
      const forbidden: OpenAPIV3_1.SchemaObject = { ...authored, not: { enum: [null] } }
      expect(convertUses(forbidden, { list: { type: 'array', items: nullable } })).toHaveProperty(
        'list.items',
        { anyOf: pair.oneOf },
      )
      // A list of types becomes an `anyOf`, so null is in the other union.
      const mixed: OpenAPIV3_1.SchemaObject = {
        type: ['integer', 'string'],
        oneOf: [pet, { type: ['string', 'null'] }],
      }
      expect(convertUses(mixed, { list: { type: 'array', items: nullable } })).toHaveProperty(
        'list.items',
        { anyOf: pair.oneOf },
      )
      // The pair stays where the union does, or has more than annotations beside it.
      const lists: OpenAPIV3_1.SchemaObject = { anyOf: [pet, list] }
      expect(convertUses(lists, { list: { type: 'array', items: nullable } })).toEqual({
        Owner: lists,
        list: { type: 'array', items: pair },
      })
      const overlapping: OpenAPIV3_1.SchemaObject = { oneOf: [text, { ...text, maxLength: 1 }] }
      const flag: OpenAPIV3_1.SchemaObject = { type: 'boolean' }
      expect(
        convertUses(overlapping, { list: { type: 'array', items: { oneOf: [ref, flag] } } }),
      ).toHaveProperty('list.items', { oneOf: [ref, flag] })
      const limited = { ...nullable, minLength: 1 }
      expect(convertUses(owner, { list: { type: 'array', items: limited } })).toEqual({
        Owner: { description: 'o', oneOf },
        list: { type: 'array', items: { minLength: 1, ...pair } },
      })
      // An earlier conversion does not count.
      expect(convertUses(owner, { property: nullable })).toHaveProperty('property', pair)
      // So does one in the union itself, whose copies would grow without end.
      const tree = (items: unknown): any => ({
        type: 'object',
        properties: { items: { type: 'array', items } },
      })
      const self = { anyOf: [tree(nullable), text] }
      expect(
        convertUses(self, {
          list: { type: 'array', items: nullable },
          described: { ...ref, description: 'd' },
        }),
      ).toEqual({
        Owner: { oneOf: [text, tree(pair)] },
        list: { type: 'array', items: pair },
        described: { description: 'd', oneOf: [text, tree(pair)] },
      })
      const described = { allOf: [ref], description: 'd' }
      const parent = {
        oneOf: [text, { type: 'object', properties: { a: described, b: described } }],
      }
      expect(convertUses(parent as OpenAPIV3_1.SchemaObject, {})).toEqual({ Owner: parent })
      // One in another union does not keep that union from a copy.
      const schemas = {
        Owner: owner,
        Outer: { anyOf: [tree(nullable), text] },
        Described: { $ref: '#/components/schemas/Outer', description: 'd' },
      }
      expect(convert({ components: { schemas } }).components?.schemas).toHaveProperty(
        'Described.oneOf.0',
        text,
      )
    })

    it('copies a named union only once all in it is finished', () => {
      const none = { type: 'null' } as const
      const thing = {
        type: 'object',
        properties: { none, text: { type: 'string', default: null } },
      } as OpenAPIV3_1.SchemaObject
      const ref = { $ref: '#/components/schemas/Value' }
      const { Value, Use, List } = convert({
        components: {
          schemas: {
            Value: { anyOf: [{ type: 'string' }, thing] },
            Use: { type: 'object', properties: { a: { ...ref, description: 'd' } } },
            List: { type: 'array', items: { anyOf: [ref, none] } },
          },
        },
      }).components!.schemas as any
      expect(Value.oneOf[1].properties).toEqual({
        none: { type: 'boolean', nullable: true, not: { enum: [true, false] }, example: null },
        text: { type: 'string' },
      })
      expect(Use.properties.a).toEqual({ description: 'd', ...Value })
      expect(List.items).toEqual({ oneOf: [...Value.oneOf, onlyNull] })
    })

    it('joins a named union with a union that holds a $ref to it', () => {
      const text: OpenAPIV3_1.SchemaObject = { type: 'string' }
      const number: OpenAPIV3_1.SchemaObject = { type: 'number' }
      const cat: OpenAPIV3_1.SchemaObject = { type: 'object', properties: { claws: text } }
      const dog: OpenAPIV3_1.SchemaObject = { type: 'object', properties: { tail: text } }
      const ref = { $ref: '#/components/schemas/Value' }
      const convertUse = (value: unknown, use: unknown): unknown => {
        const schemas = { Value: value, Use: use } as Record<string, OpenAPIV3_1.SchemaObject>
        return convert({ components: { schemas } }).components!.schemas!.Use
      }
      const value = { description: 'v', anyOf: [text, number] }
      expect(convertUse(value, { anyOf: [ref, cat] })).toEqual({ oneOf: [text, number, cat] })
      expect(convertUse(value, { oneOf: [cat, { ...ref, description: 'd' }] })).toEqual({
        oneOf: [cat, text, number],
      })
      expect(convertUse({ anyOf: [text, cat] }, { oneOf: [ref, dog] })).toEqual({
        oneOf: [text, cat, dog],
      })
      // An object can be an `allOf`, as Zod writes an intersection.
      const both = { allOf: [cat, dog] }
      expect(convertUse({ anyOf: [text, both] }, { anyOf: [ref, number] })).toEqual({
        oneOf: [text, both, number],
      })
      // Null comes last, and an integer is a number.
      const primitive = { type: ['boolean', 'integer', 'null', 'number', 'string'] }
      expect(convertUse(primitive, { anyOf: [ref, cat] })).toEqual({
        oneOf: [{ type: 'boolean' }, number, text, cat, onlyNull],
      })
      // The union around that one, only with null, joins it as it does an inline one.
      expect(
        convertUse(value, { items: { anyOf: [{ anyOf: [ref, cat] }, { type: 'null' }] } }),
      ).toEqual({ items: { oneOf: [text, number, cat, onlyNull] } })
      // The `$ref` stays in a pair with null, as Kiota reads it there, and to a union
      // of objects, of branches that overlap, with null twice, or with more than annotations.
      for (const [kept, use] of [
        [value, { oneOf: [ref, { type: 'null' }] }],
        [{ anyOf: [cat, dog] }, { anyOf: [ref, text] }],
        [{ oneOf: [text, { ...text, maxLength: 1 }] }, { oneOf: [ref, cat] }],
        [{ ...value, not: { enum: ['a'] } }, { anyOf: [ref, cat] }],
        [{ type: ['integer', 'string'], oneOf: [cat, text] }, { oneOf: [ref, dog] }],
        [{ oneOf: [text, { type: ['number', 'null'] }] }, { oneOf: [ref, cat] }],
        [{ oneOf: [text, { type: 'null' }, { type: 'null' }] }, { oneOf: [ref, cat] }],
        [
          { oneOf: [{ oneOf: [cat, { ...dog, type: ['object', 'null'] }] }, { type: 'null' }] },
          { oneOf: [ref, text] },
        ],
        // An `anyOf` that could not become a `oneOf` keeps it too.
        [{ anyOf: [text, cat] }, { anyOf: [ref, dog] }],
        [value, { anyOf: [ref, { type: 'array', items: ref }] }],
        [{ type: ['boolean', 'number'] }, { anyOf: [ref, { type: 'string', format: 'date' }] }],
      ]) {
        expect(JSON.stringify(convertUse(kept, use))).toContain(JSON.stringify(ref))
      }
      // Any type at all is no union, also where an empty `allOf` was beside it.
      const others = ['array', 'boolean', 'null', 'object'].map((type) => ({ type }))
      expect(convertUse(value, { oneOf: [ref, ...others], allOf: [{}] })).toEqual({})
      // A named union with a union of its own in a property joins too.
      const nested = { type: 'object', properties: { a: { type: ['number', 'string'] } } }
      expect(convertUse({ anyOf: [text, nested] }, { anyOf: [ref, number] })).toHaveProperty(
        'oneOf.length',
        3,
      )
      // And in a union that the named one holds, which would grow without end.
      const self = { anyOf: [text, { type: 'object', properties: { a: { oneOf: [ref, dog] } } }] }
      expect(convertUse(self, { anyOf: [ref, number] })).toEqual({ anyOf: [ref, number] })
      // Also after one that joins.
      const useRef = { $ref: '#/components/schemas/Use' }
      const holder = (union: object): object => ({
        oneOf: [{ type: 'object', properties: { a: union } }, { type: 'boolean' }],
      })
      expect(convertUse(value, holder({ oneOf: [ref, useRef] }))).toEqual(
        holder({ oneOf: [text, number, useRef] }),
      )
      // And in a union with a `discriminator`, whose `mapping` may name it.
      const tagged = {
        oneOf: [ref, { $ref: '#/components/schemas/Cat' }],
        discriminator: { propertyName: 'claws', mapping: { v: ref.$ref } },
      }
      expect(
        convert({ components: { schemas: { Value: value, Cat: cat, Use: tagged } } } as any)
          .components!.schemas!.Use,
      ).toHaveProperty('oneOf.0', ref)
      // And where another `$ref` points into the union.
      const first = { $ref: '#/components/schemas/Use/anyOf/1' }
      expect(
        convert({
          components: { schemas: { Value: value, Use: { anyOf: [ref, cat] }, First: first } },
        } as any).components!.schemas!.Use,
      ).toEqual({ anyOf: [ref, cat] })
    })

    it('keeps an anyOf for the $refs of its own conversion only', () => {
      const list: OpenAPIV3_1.SchemaObject = { type: 'array', items: {} }
      const literal: OpenAPIV3_1.SchemaObject = { type: 'string', enum: ['a'] }
      const union: OpenAPIV3_1.SchemaObject = { anyOf: [list, literal] }
      const pair: OpenAPIV3_1.SchemaObject = { anyOf: [{ type: 'string' }, { type: 'null' }] }
      const schemas = convert({
        components: {
          schemas: {
            union,
            pair,
            A: { $ref: '#/components/schemas/union' },
            B: { $ref: '#/components/schemas/pair/anyOf/0' },
          },
        },
      }).components?.schemas
      expect(schemas?.union).toHaveProperty('anyOf')
      expect(schemas?.pair).toHaveProperty('anyOf')
      expect(downgradeSchemaV31ToV30(union)).toEqual({
        oneOf: [list, literal],
      })
      expect(downgradeSchemaV31ToV30(pair)).toEqual({ type: 'string', nullable: true })
    })

    it('leaves a $ref into $defs that does not resolve as written', () => {
      expect(downgradeSchemaV31ToV30({ $ref: '#/$defs/Missing' })).toEqual({
        $ref: '#/$defs/Missing',
      })
    })
  })

  describe('$id', () => {
    const tree = (id: string): OpenAPIV3_1.SchemaObject => ({
      $id: id,
      type: 'object',
      properties: { nodes: { type: 'array', items: { $ref: id } } },
    })
    const v30Tree = (ref: string): object => ({
      type: 'object',
      properties: { nodes: { type: 'array', items: { $ref: ref } } },
    })

    it('passes on what the input throws', () => {
      const input = {
        get title(): string {
          throw new Error('no title')
        },
      }
      expect(() => downgradeSchemaV31ToV30(input)).toThrow('no title')
      expect(downgradeSchemaV31ToV30(tree('T0'))).toEqual(v30Tree('#'))
    })

    it('points a $ref to the $id of the schema around it, as TypeBox writes a recursive schema, at that schema', () => {
      const input = tree('T0')
      expect(downgradeSchemaV31ToV30(input)).toEqual(v30Tree('#'))
      expect(input).toEqual(tree('T0'))
      // The nearest one counts, as Elysia repeats an `$id` in every use of a schema.
      expect(
        downgradeSchemaV31ToV30({
          $id: 'T0',
          properties: { 'a/b~c': tree('T0'), 'd': tree('T1') },
        }),
      ).toEqual({
        properties: { 'a/b~c': v30Tree('#/properties/a~1b~0c'), 'd': v30Tree('#/properties/d') },
      })
    })

    it('replaces a $ref to an $id in the $defs around it, as TypeBox 1 writes a recursive schema, with the whole schema', () => {
      expect(downgradeSchemaV31ToV30({ $defs: { Node: tree('Node') }, $ref: 'Node' })).toEqual(
        v30Tree('#'),
      )
    })

    it('reads the definition that is the whole schema in a union with it, as Valibot and ArkType write one', () => {
      const node = (ref: string, key: 'anyOf' | 'oneOf', none: object) => ({
        type: 'object',
        properties: {
          next: { [key]: [{ $ref: ref }, none] },
          kid: { [key]: [{ $ref: ref }, { type: 'string' }] },
        },
      })
      expect(
        downgradeSchemaV31ToV30({
          $ref: '#/$defs/Node',
          $defs: { Node: node('#/$defs/Node', 'anyOf', { type: 'null' }) },
        } as OpenAPIV3_1.SchemaObject),
      ).toEqual(node('#', 'oneOf', { type: 'boolean', nullable: true, enum: [null] }))
    })

    it('keeps an anyOf with null for a nullable $ref to a definition that is another whole schema', () => {
      const definition = '#/components/schemas/Root/$defs/Node'
      const out = convert({
        components: {
          schemas: {
            Root: { $ref: definition, $defs: { Node: { type: 'object' } } },
            Alias: { $ref: definition, nullable: true } as OpenAPIV3_1.SchemaObject,
            Owner: { anyOf: [{ $ref: '#/components/schemas/Alias' }, { type: 'null' }] },
          },
        },
      })
      // Null matches both branches, so a `oneOf` would reject it.
      expect(out.components?.schemas?.Owner).toEqual({
        anyOf: [
          { $ref: '#/components/schemas/Alias' },
          { type: 'boolean', nullable: true, enum: [null] },
        ],
      })
    })

    it('points a $ref to a definition that is the whole schema, as Pydantic and ArkType write a recursive one, at that schema', () => {
      const node = (ref?: string) => ({
        type: 'object' as const,
        properties: { kids: { type: 'array' as const, items: ref ? { $ref: ref } : {} } },
      })
      const input = {
        $defs: { Node: node('#/$defs/Node') },
        $ref: '#/$defs/Node',
        description: 'A tree',
      }
      const copy = structuredClone(input)
      expect(downgradeSchemaV31ToV30(input)).toEqual({
        ...node('#'),
        description: 'A tree',
      })
      expect(input).toEqual(copy)
      expect(
        convert({
          components: {
            schemas: { Tree: input, Forest: { type: 'object', properties: { tree: copy } } },
          },
        }).components?.schemas,
      ).toEqual({
        Tree: { ...node('#/components/schemas/Tree'), description: 'A tree' },
        // Hey API and OpenAPI Generator fail on a `$ref` to a deeper place.
        Forest: {
          type: 'object',
          properties: { tree: { ...node(), description: 'A tree' } },
        },
      })
      // As Valibot writes one.
      expect(
        downgradeSchemaV31ToV30({
          $schema: 'http://json-schema.org/draft-07/schema#',
          $ref: '#/definitions/Node',
          definitions: { Node: node('#/definitions/Node') },
        }),
      ).toEqual(node('#'))
      // A definition in another one.
      expect(
        downgradeSchemaV31ToV30({
          $ref: '#/$defs/Outer/$defs/Node',
          $defs: { Outer: { $defs: { Node: node('#/$defs/Outer/$defs/Node') } } },
        }),
      ).toEqual(node('#'))
      // The definition lacks what restricts the schema.
      expect(downgradeSchemaV31ToV30({ ...input, maxProperties: 1 })).toEqual({
        allOf: [node()],
        description: 'A tree',
        maxProperties: 1,
      })
      // One that is only a `$ref` itself would mean itself.
      expect(
        downgradeSchemaV31ToV30({
          $defs: { Loop: { $ref: '#/$defs/Loop' } },
          $ref: '#/$defs/Loop',
        }),
      ).toEqual({})
    })

    it('reads # as the schema that Zod or Pydantic wrote on its own, when the document has nothing there', () => {
      const pet = { type: 'object' as const, properties: { name: { type: 'string' as const } } }
      const tree = (ref: string) => ({ type: 'array' as const, items: { $ref: ref } })
      const response = (schema: object) => ({
        '/trees': {
          get: {
            responses: { 200: { description: 'OK', content: { 'application/json': { schema } } } },
          },
        },
      })
      const input = {
        paths: response(tree('#')),
        components: {
          schemas: {
            Tree: tree('#'),
            Zod: {
              properties: {
                pet: { $ref: '#/$defs/__schema0' },
                schema: { items: { $ref: '#/$defs/__schema0/properties/name' } },
              },
              $defs: { __schema0: pet },
            },
            // As zod-to-json-schema writes a schema with a name.
            Named: { $ref: '#/definitions/Named', definitions: { Named: pet } },
            Lost: { $ref: '#/$defs/Pet' },
          },
        },
      }
      const copy = structuredClone(input)
      const { paths, components } = convert(input as never)
      expect(paths).toEqual(
        response(tree('#/paths/~1trees/get/responses/200/content/application~1json/schema')),
      )
      expect(components?.schemas).toEqual({
        Tree: tree('#/components/schemas/Tree'),
        Zod: { properties: { pet, schema: { items: { type: 'string' } } } },
        Named: pet,
        Lost: { $ref: '#/$defs/Pet' },
      })
      expect(input).toEqual(copy)
      // Definitions of the document or schema itself come first.
      const definitions = { Pet: pet }
      const list = { type: 'array' as const, items: { $ref: 'Pet' } }
      expect(
        convert({
          definitions,
          components: {
            schemas: {
              Pet: { $id: 'Pet' },
              list,
              Own: { $ref: '#/definitions/Pet', definitions: { Pet: { type: 'string' } } },
            },
          },
        } as never).components?.schemas,
      ).toMatchObject({ list: { items: { $ref: '#/components/schemas/Pet' } }, Own: pet })
      expect(
        downgradeSchemaV31ToV30({ $id: 'Pet', properties: { list, schema: tree('#') } }),
      ).toEqual({ properties: { list: { ...list, items: { $ref: '#' } }, schema: tree('#') } })
    })

    it('reads #/$defs/… as those of the schema around it, which FastAPI also puts into a property', () => {
      const value = {
        $ref: '#/$defs/List%3Cid%3E',
        $defs: { 'List<id>': { items: { $ref: '#/$defs/Id' } }, 'Id': { type: 'integer' } },
      }
      const schemas = { Pet: { properties: { value }, $defs: { Id: { type: 'string' } } } }
      // An example that is a schema stays as written.
      const examples = { Schema: { value: structuredClone(value) } }
      expect(convert({ components: { schemas, examples } } as never).components).toEqual({
        // The outer ones come first, as a `$ref` counts from the root of a schema.
        schemas: { Pet: { properties: { value: { items: { type: 'string' } } } } },
        examples,
      })
    })

    it('reads # and #/$defs/… in a schema with an $id from that schema', () => {
      const other = (self: string, id: object) => ({
        properties: { id, others: { items: { $ref: self } } },
      })
      const Pet = {
        properties: {
          other: {
            ...other('#', { $ref: '#/$defs/Id' }),
            $id: 'other',
            $defs: { Id: { type: 'integer' } },
          },
        },
        $defs: { Id: { type: 'string' } },
      }
      const converted = (pointer: string) => ({
        properties: { other: other(`${pointer}/properties/other`, { type: 'integer' }) },
      })
      // An example that is a schema stays as written.
      const examples = { Schema: { value: structuredClone(Pet) } }
      expect(convert({ components: { schemas: { Pet }, examples } } as never).components).toEqual({
        schemas: { Pet: converted('#/components/schemas/Pet') },
        examples,
      })
      expect(downgradeSchemaV31ToV30(Pet as never)).toEqual(converted('#'))
    })

    it('reads # as the component around it', () => {
      const tree = (ref: string) => ({
        type: 'object' as const,
        properties: { children: { type: 'array' as const, items: { $ref: ref } } },
      })
      expect(convert({ components: { schemas: { Tree: tree('#') } } }).components).toEqual({
        schemas: { Tree: tree('#/components/schemas/Tree') },
      })
    })

    it.each(['$defs', 'definitions'])('reads #/%s/… as those of the component around it', (key) => {
      const schemas = {
        User: {
          properties: { name: { $ref: `#/${key}/Name` } },
          [key]: { Name: { type: 'string' } },
        },
      }
      expect(convert({ components: { schemas } }).components?.schemas).toEqual({
        User: { properties: { name: { type: 'string' } } },
      })
    })

    it('replaces a $ref to an $anchor in a component by its target, as in the petstore of Swagger', () => {
      const id = '/components/schemas/petdetails'
      const anchored = ($anchor: string): OpenAPIV3_1.SchemaObject => ({ type: 'string', $anchor })
      const out = convert({
        components: {
          schemas: {
            Pet: {
              type: 'object',
              properties: {
                detailsId: { $ref: `${id}#id` },
                name: { $ref: '#name' },
                tag: { $ref: '#tag' },
                tags: { type: 'array', items: { $ref: '#tag' } },
                user: { $ref: '#user' },
                node: { $ref: '#node' },
              },
            },
            PetDetails: {
              $id: id,
              type: 'object',
              properties: { id: anchored('id'), tags: { type: 'array', items: anchored('tag') } },
            },
            // Two schemas with one `$anchor`, so `#name` tells neither.
            User: { $anchor: 'user', type: 'object', properties: { name: anchored('name') } },
            Shop: { type: 'object', properties: { name: anchored('name') } },
            Tree: {
              type: 'object',
              properties: {
                root: {
                  $anchor: 'node',
                  type: 'object',
                  properties: { next: { $ref: '#node' } },
                },
              },
            },
          },
        },
      })
      expect(out.components?.schemas?.Pet).toStrictEqual({
        type: 'object',
        properties: {
          detailsId: { type: 'string' },
          name: { $ref: '#name' },
          tag: { type: 'string' },
          tags: { type: 'array', items: { type: 'string' } },
          user: { $ref: '#/components/schemas/User' },
          // One inside its own target stays.
          node: {
            type: 'object',
            properties: { next: { $ref: '#/components/schemas/Tree/properties/root' } },
          },
        },
      })
    })

    it('points a $ref to the $id of a component at that component', () => {
      const document = (schemas: Record<string, OpenAPIV3_1.SchemaObject>) =>
        downgradeSpecV31ToV30({
          openapi: '3.1.2',
          info: { title: 't', version: '1' },
          components: { schemas },
        }).components?.schemas
      expect(
        document({
          Tree: tree('T0'),
          Forest: { 'type': 'array', 'items': { $ref: 'T0' }, 'x-a': null },
        }),
      ).toEqual({
        Tree: v30Tree('#/components/schemas/Tree'),
        Forest: { 'type': 'array', 'items': { $ref: '#/components/schemas/Tree' }, 'x-a': null },
      })
    })

    it('points a $recursiveRef to the component with $recursiveAnchor around it, as OpenAI writes a recursive filter', () => {
      const filter = (ref: object): object => ({
        type: 'object',
        properties: { filters: { type: 'array', items: { oneOf: [{ type: 'string' }, ref] } } },
      })
      const schemas = {
        Filter: { $recursiveAnchor: true, ...filter({ $recursiveRef: '#' }) },
        Other: { $id: 'Other', items: { $recursiveRef: '#' }, not: { $ref: 'Other' } },
      }
      const input = structuredClone(schemas)
      expect(convert({ components: { schemas: input } }).components?.schemas).toEqual({
        Filter: {
          ...filter({ $ref: '#/components/schemas/Filter' }),
          'x-$recursiveAnchor': true,
        },
        Other: {
          items: { 'x-$recursiveRef': '#' },
          not: { $ref: '#/components/schemas/Other' },
        },
      })
      expect(input).toEqual(schemas)
    })

    it('points a $recursiveRef to the body schema with $recursiveAnchor around it', () => {
      const body = (schema: OpenAPIV3_1.SchemaObject) => ({
        paths: {
          '/a': {
            post: { requestBody: { content: { 'application/json': { schema } } }, responses: {} },
          },
        },
      })
      expect(
        convert(body({ $recursiveAnchor: true, properties: { a: { $recursiveRef: '#' } } })),
      ).toMatchObject(
        body({
          properties: {
            a: { $ref: '#/paths/~1a/post/requestBody/content/application~1json/schema' },
          },
        }),
      )
    })

    it('leaves a $ref that names no $id around it as written', () => {
      expect(
        downgradeSchemaV31ToV30({
          properties: { a: tree('T0'), b: { $ref: 'T0' }, c: { $ref: './pet.json' } },
        }),
      ).toEqual({
        properties: { a: v30Tree('#/properties/a'), b: { $ref: 'T0' }, c: { $ref: './pet.json' } },
      })
      expect(downgradeSchemaV31ToV30({ $ref: './pet.json' })).toEqual({ $ref: './pet.json' })
    })

    it('handles a cycle of objects around a $ref to an $id', () => {
      const input: Record<string, unknown> = { $id: 'T0', properties: { a: { $ref: 'T0' } } }
      ;(input.properties as Record<string, unknown>).self = input
      const out = downgradeSchemaV31ToV30(input) as { properties: Record<string, unknown> }
      expect(out.properties.self).toBe(out)
      expect(out.properties.a).toEqual({ $ref: '#' })
    })
  })

  it('keeps the empty allOf members of a schema a $ref points into', () => {
    const r = '#/components/schemas/'
    const schemas = convert({
      components: {
        schemas: {
          // Written before the schema, and after it, so either order counts.
          Early: { $ref: `${r}Rules/allOf/1` },
          Rules: {
            allOf: [{ if: { required: ['a'] }, then: { required: ['b'] } }, { maxLength: 3 }],
          },
          Late: { $ref: `${r}Rules/allOf/1` },
          Other: {
            allOf: [{ if: { required: ['a'] }, then: { required: ['b'] } }, { maxLength: 3 }],
          },
        },
      },
    }).components?.schemas
    expect(schemas?.Rules).toEqual({ allOf: [{}, { maxLength: 3 }] })
    expect(schemas?.Other).toEqual({ maxLength: 3 })
  })

  it('keeps an allOf member that is still being converted around a cycle', () => {
    // The inner schema is done while the outer one has no keys yet.
    const outer: Record<string, unknown> = {}
    const inner = { allOf: [outer, { type: 'object' }] }
    outer.allOf = [inner]
    const { allOf } = downgradeSchemaV31ToV30(outer as OpenAPIV3_1.SchemaObject) as {
      allOf: [{ allOf: unknown[] }, unknown]
    }
    expect(allOf[0].allOf[0]).toBe(allOf[0])
    expect(allOf[0].allOf[1]).toBe(allOf[1])
    expect(allOf[1]).toEqual({ type: 'object' })
  })

  it('replaces a $ref into the value schema of a record keyed by an enum with its target', () => {
    // zod-to-json-schema points a reused schema at its first use.
    const value = { type: 'number' } as const
    expect(
      downgradeSchemaV31ToV30({
        properties: {
          a: { propertyNames: { enum: ['x'] }, additionalProperties: value },
          b: { $ref: '#/properties/a/additionalProperties' },
        },
      }),
    ).toEqual({
      properties: { a: { properties: { x: value }, additionalProperties: false }, b: value },
    })
    // So does any other $ref into additionalProperties, for simplicity.
    expect(
      downgradeSchemaV31ToV30({
        properties: {
          a: { additionalProperties: value },
          b: { $ref: '#/properties/a/additionalProperties' },
        },
      }),
    ).toEqual({ properties: { a: { additionalProperties: value }, b: value } })
  })

  it('replaces a $ref into properties that go beside another type with its target', () => {
    const text = { type: 'string', properties: { a: { type: 'integer' } } } as const
    expect(
      convert({
        components: {
          schemas: {
            Dropped: { $ref: '#/components/schemas/Text/properties/a' },
            Kept: { $ref: '#/components/schemas/Pet/properties/name' },
            Pet: { type: 'object', properties: { name: text } },
            Text: text,
          },
        },
      }).components?.schemas,
    ).toEqual({
      Dropped: { type: 'integer' },
      Kept: { $ref: '#/components/schemas/Pet/properties/name' },
      Pet: { type: 'object', properties: { name: { type: 'string' } } },
      Text: { type: 'string' },
    })
    expect(
      downgradeSchemaV31ToV30({
        properties: { text, dropped: { $ref: '#/properties/text/properties/a' } },
      }),
    ).toEqual({ properties: { text: { type: 'string' }, dropped: { type: 'integer' } } })
  })

  it('replaces a $ref into items or additionalProperties with its target', () => {
    // The conversion can put other schemas there: the items built from every
    // item schema, none for a closed tuple, and true. Any such $ref is
    // replaced, for simplicity.
    const ref = (path: string) => ({ $ref: `#/components/schemas/${path}` })
    const out = convert({
      components: {
        schemas: {
          Pair: { type: 'array', prefixItems: [{ type: 'number' }], items: { type: 'string' } },
          Closed: {
            type: 'array',
            prefixItems: [{ type: 'string' }],
            items: { type: 'number' },
            maxItems: 1,
          },
          Union: {
            type: 'array',
            prefixItems: [{ type: 'integer' }],
            items: { anyOf: [{ type: 'boolean' }, { type: 'string' }] },
          },
          Notes: {
            type: 'object',
            patternProperties: { '^x-': {} },
            additionalProperties: { type: 'string' },
          },
          Rest: ref('Pair/items'),
          ClosedRest: ref('Closed/items'),
          UnionBranch: ref('Union/items/anyOf/1'),
          NotRest: { not: ref('Pair/items') },
          RestOrNumber: { oneOf: [ref('Pair/items'), { type: 'number' }] },
          NotOther: { not: ref('Notes/additionalProperties') },
          // Also one into the items of a plain array, but not into a property
          // whose name only starts with items.
          List: {
            type: 'array',
            items: { type: 'object', properties: { a: { type: 'string' } } },
          },
          Bag: { type: 'object', properties: { itemsLeft: { type: 'integer' } } },
          Item: ref('List/items/properties/a'),
          Count: ref('Bag/properties/itemsLeft'),
        },
      },
    }).components?.schemas
    expect(out?.Rest).toEqual({ type: 'string' })
    expect(out?.ClosedRest).toEqual({ type: 'number' })
    expect(out?.UnionBranch).toEqual({ type: 'string' })
    expect(out?.NotRest).toEqual({ not: { type: 'string' } })
    expect(out?.RestOrNumber).toEqual({ oneOf: [{ type: 'string' }, { type: 'number' }] })
    expect(out?.NotOther).toEqual({ not: { type: 'string' } })
    expect(out?.Item).toEqual({ type: 'string' })
    expect(out?.Count).toEqual(ref('Bag/properties/itemsLeft'))
  })

  it('keeps a $ref to a component named like a keyword it replaces', () => {
    // Celigo names a recursive mapping row `items`: replacing the $ref cut
    // the recursion to {} one level down.
    const ref = (path: string) => ({ $ref: `#/components/schemas/${path}` })
    const schemas = {
      items: { type: 'object', properties: { rows: { type: 'array', items: ref('items') } } },
      additionalProperties: { type: 'string' },
      $defs: { type: 'object', properties: { a: { type: 'integer' } } },
      definitions: { type: 'object', properties: { b: { type: 'integer' } } },
      Map: { type: 'object', additionalProperties: ref('additionalProperties') },
      Defs: ref('$defs/properties/a'),
      Definitions: ref('definitions/properties/b'),
      // A keyword after the name still counts.
      Row: ref('items/properties/rows/items'),
    } as const
    const out = convert({
      components: { schemas, responses: { items: { description: 'Rows' } } },
      paths: {
        '/rows': { get: { responses: { 200: { $ref: '#/components/responses/items' } } } },
      },
    })
    expect(out.components?.schemas).toEqual({ ...schemas, Row: ref('items') })
    expect(out.paths?.['/rows']?.get?.responses?.[200]).toEqual({
      $ref: '#/components/responses/items',
    })
  })

  it('replaces a $ref into a key that becomes an extension with its target', () => {
    // NocoDB groups schemas under one component, whose keys 3.0 renames.
    const ref = (path: string) => ({ $ref: `#/components/schemas/${path}` })
    const out = convert({
      components: {
        schemas: {
          FieldOptions: {
            'Text': { type: 'object', properties: { type: { const: 'Text' } } },
            'Number': { type: ['number', 'null'] },
            'x-note': { const: 'note' },
            'prefixItems': [{ type: 'string' }],
          },
          Field: {
            oneOf: [ref('FieldOptions/Text'), ref('FieldOptions/Number')],
            discriminator: {
              propertyName: 'type',
              mapping: { Text: '#/components/schemas/FieldOptions/Text' },
            },
          },
          Nested: ref('FieldOptions/Text/properties/type'),
          Extension: ref('FieldOptions/x-note'),
          Removed: ref('FieldOptions/prefixItems/0'),
          // A key 3.0 keeps is not renamed.
          Negated: { not: { type: 'string' } },
          IntoKept: ref('Negated/not'),
        },
      },
    })
    // The discriminator goes, as its mapping would dangle.
    expect(out.components?.schemas?.Field).not.toHaveProperty('discriminator')
    expect(out.components?.schemas).toMatchObject({
      FieldOptions: { 'x-Text': {}, 'x-Number': {}, 'x-note': { const: 'note' } },
      Field: {
        oneOf: [
          { type: 'object', properties: { type: { type: 'string', enum: ['Text'] } } },
          { type: 'number', nullable: true },
        ],
      },
      Nested: { type: 'string', enum: ['Text'] },
      Extension: { type: 'string', enum: ['note'] },
      Removed: { type: 'string' },
      Negated: { not: { type: 'string' } },
    })
    expect(out.components?.schemas?.IntoKept).toStrictEqual(ref('Negated/not'))
  })

  it('replaces a $ref into a key that becomes an extension, of a schema that is no component', () => {
    const schema = '#/paths/~1alerts/post/requestBody/content/application~1json/schema'
    const alert = { $ref: `${schema}/components/schemas/Alert` }
    const Alert = { type: ['string', 'null'] }
    const spec = {
      paths: {
        '/alerts': {
          post: {
            requestBody: {
              content: {
                'application/json': {
                  schema: { properties: { alert }, components: { schemas: { Alert } } },
                },
              },
            },
          },
        },
      },
    } as unknown as Partial<OpenAPIV3_1.OpenAPIObject>
    expect(convert(spec).paths?.['/alerts']?.post?.requestBody).toHaveProperty(
      ['content', 'application/json', 'schema', 'properties', 'alert'],
      { type: 'string', nullable: true },
    )
  })

  it('replaces a $ref into a union or allOf that moves into a branch beside null', () => {
    const cat = { type: 'object', properties: { cat: { type: 'string' } } }
    const dog = { type: 'object', properties: { dog: { type: 'string' } } }
    const ref = (path: string) => ({ $ref: `#/components/schemas/${path}` })
    const schemas = {
      Pet: { oneOf: [cat, dog], nullable: true },
      Both: { allOf: [cat, dog], type: 'null' },
      Kept: { oneOf: [cat, dog] },
      Cat: ref('Pet/oneOf/0'),
      Dog: ref('Both/allOf/1'),
      Name: ref('Both/allOf/1/properties/dog'),
      Same: ref('Kept/oneOf/1'),
    } as unknown as Record<string, OpenAPIV3_1.SchemaObject>
    expect(convert({ components: { schemas } }).components?.schemas).toMatchObject({
      Cat: cat,
      Dog: dog,
      Name: { type: 'string' },
      Same: ref('Kept/oneOf/1'),
    })
  })

  it('reads an array type beside a $ref to another type as a list of the target', () => {
    const Pet: OpenAPIV3_1.SchemaObject = { type: 'object', properties: { id: {} } }
    const pet = { $ref: '#/components/schemas/Pet' }
    const pets = { $ref: '#/components/schemas/Pets' }
    const Pets: OpenAPIV3_1.SchemaObject = { type: 'array', ...pet, minItems: 1 }
    const list = { type: 'array', items: pet }
    const spec = convert({
      components: {
        schemas: {
          Pet,
          Pets,
          Nullable: { type: ['array', 'null'], ...pet },
          // Both branches match a list of two pets now.
          Either: { oneOf: [{ ...list, minItems: 2 }, pets] },
          Same: { type: 'array', ...pets },
          Dog: { allOf: [pet, { properties: { bark: {} } }] },
          Dogs: { type: 'array', $ref: '#/components/schemas/Dog' },
          Untyped: { properties: { id: {} } },
          // It takes a list of anything.
          Any: { type: 'array', $ref: '#/components/schemas/Untyped' },
        } as Record<string, OpenAPIV3_1.SchemaObject>,
      },
    })
    expect(spec.components?.schemas).toEqual({
      Pet,
      Pets: { ...list, minItems: 1 },
      Nullable: { ...list, nullable: true },
      Either: { anyOf: [{ ...list, minItems: 2 }, pets] },
      Same: pets,
      Dog: { allOf: [pet, { properties: { bark: {} } }] },
      Dogs: { type: 'array', items: { $ref: '#/components/schemas/Dog' } },
      Untyped: { properties: { id: {} } },
      Any: { type: 'array', allOf: [{ $ref: '#/components/schemas/Untyped' }], items: {} },
    })
  })

  it('drops a type beside a $ref to another type, where Kiota stops', () => {
    const Names: OpenAPIV3_1.SchemaObject = { type: 'array', items: { type: 'string' } }
    const Size: OpenAPIV3_1.SchemaObject = { type: 'number' }
    const Pet: OpenAPIV3_1.SchemaObject = { type: 'object', $defs: { names: Names } }
    const names = { $ref: '#/components/schemas/Names' }
    const size = { $ref: '#/components/schemas/Size' }
    const spec = convert({
      components: {
        schemas: {
          Names,
          Size,
          Pet,
          List: { type: 'object', ...names },
          Lists: { type: 'array', items: { type: 'object', ...names } },
          Described: { type: 'string', description: 'Names', ...names },
          Inlined: { type: 'object', $ref: '#/components/schemas/Pet/$defs/names' },
          // Both branches match a list of strings now.
          Either: { oneOf: [{ type: 'object', ...names }, Names] },
          // These match something, or say more than a type.
          Integer: { type: 'integer', ...size },
          Byte: { type: 'string', format: 'byte', ...size },
        },
      },
    })
    expect(spec.components?.schemas).toEqual({
      Names,
      Size,
      Pet: { type: 'object' },
      List: names,
      Lists: { type: 'array', items: names },
      Described: { ...Names, description: 'Names' },
      Inlined: Names,
      Either: { anyOf: [names, Names] },
      Integer: { type: 'integer', allOf: [size] },
      Byte: { type: 'string', format: 'byte', allOf: [size] },
    })
  })

  it('replaces a schema $ref into a parameter, body or response, where OpenAPI Generator stops', () => {
    const ref = ($ref: string) => ({ $ref })
    const content = (schema: OpenAPIV3_1.SchemaObject) => ({
      content: { 'application/json': { schema } },
    })
    const body = '#/components/requestBodies/Node/content/application~1json/schema'
    const user: OpenAPIV3_1.SchemaObject = {
      type: 'object',
      properties: { id: { type: 'string' } },
    }
    const out = convert({
      paths: { '/': { get: { responses: { 200: ref('#/components/responses/schema') } } } },
      components: {
        schemas: {
          Limit: ref('#/components/parameters/Limit/schema'),
          Id: ref('#/components/responses/schema/content/application~1json/schema/properties/id'),
          Tree: ref(body),
        },
        parameters: { Limit: { name: 'limit', in: 'query', schema: { type: 'integer' } } },
        // A `$ref` back into its target stays.
        requestBodies: {
          Node: content({ type: 'object', properties: { child: ref(body) } }),
        },
        responses: { schema: { description: 'A user', ...content(user) } },
      },
    })
    expect(out.components?.schemas).toStrictEqual({
      Limit: { type: 'integer' },
      Id: { type: 'string' },
      Tree: { type: 'object', properties: { child: ref(body) } },
    })
    expect(out.paths?.['/']?.get?.responses?.[200]).toStrictEqual(
      ref('#/components/responses/schema'),
    )
  })

  it('replaces a schema $ref to a whole response, body or parameter', () => {
    const ref = ($ref: string) => ({ $ref })
    const Limit = { name: 'limit', in: 'query', schema: { type: 'integer' } } as const
    const Failed = { description: 'Failed', content: {} }
    const out = convert({
      paths: {
        '/': {
          get: {
            parameters: [ref('#/components/parameters/Limit')],
            responses: {
              400: ref('#/components/responses/Failed'),
              500: ref('#/components/x-responses/Failed'),
            },
          },
        },
      },
      components: {
        'schemas': {
          Error: ref('#/components/responses/Failed'),
          Token: ref('#/components/securitySchemes/Token'),
          Limits: { type: 'array', items: ref('#/components/parameters/Limit') },
        },
        'parameters': { Limit },
        'responses': { Failed },
        'securitySchemes': { Token: { type: 'http', scheme: 'bearer' } },
        'x-responses': { Failed },
      },
    })
    expect(out.components?.schemas).toStrictEqual({
      Error: { 'description': 'Failed', 'x-content': {} },
      Token: ref('#/components/securitySchemes/Token'),
      Limits: {
        type: 'array',
        items: { 'x-name': 'limit', 'x-in': 'query', 'x-schema': { type: 'integer' } },
      },
    })
    expect(out.paths?.['/']?.get).toStrictEqual({
      parameters: [ref('#/components/parameters/Limit')],
      responses: { 400: ref('#/components/responses/Failed'), 500: Failed },
    })
  })

  it('leaves out an unknown keyword that holds a $ref to a replaced part', () => {
    const ref = (path: string) => ({ $ref: `#/components/schemas/${path}` })
    const out = convert({
      components: {
        schemas: {
          Request: {
            Base: { type: 'object', properties: { id: { type: 'string' } } },
            Ticket: { allOf: [ref('Request/Base'), { required: ['id'] }] },
            Pet: { properties: { tag: ref('Tag') } },
          },
          Tag: { type: 'string' },
          Ticket: ref('Request/Ticket'),
        },
      },
    })
    expect(out.components?.schemas).toEqual({
      Request: {
        'x-Base': { type: 'object', properties: { id: { type: 'string' } } },
        'x-Pet': { properties: { tag: ref('Tag') } },
      },
      Tag: { type: 'string' },
      Ticket: {
        allOf: [{ type: 'object', properties: { id: { type: 'string' } } }, { required: ['id'] }],
      },
    })
  })

  it('reads no target of a $ref to a file or an anchor from the document itself', () => {
    const onlyNull = { type: 'boolean', nullable: true, enum: [null] }
    const pair = ($ref: string) => ({ anyOf: [{ $ref }, { type: 'null' as const }] })
    const properties = { file: pair('./properties/pet'), anchor: pair('#pet'), root: pair('#') }
    expect(
      downgradeSchemaV31ToV30({
        type: 'object',
        properties: { ...properties, pet: { type: 'object' } },
      }),
    ).toEqual({
      type: 'object',
      properties: {
        file: { anyOf: [{ $ref: './properties/pet' }, onlyNull] },
        anchor: { anyOf: [{ $ref: '#pet' }, onlyNull] },
        root: { oneOf: [{ $ref: '#' }, onlyNull] },
        pet: { type: 'object' },
      },
    })
  })

  it('replaces a $ref into a removed keyword with its target', () => {
    // As json-schema-ref-parser bundles files, pointing at the first copy.
    const target = { type: ['string', 'null'] }
    const paths: [string, object][] = [
      ['prefixItems/0', { prefixItems: [target] }],
      ['if', { if: target }],
      ['then', { then: target }],
      ['else', { else: target }],
      ['contains', { contains: target }],
      ['contentSchema', { contentSchema: target }],
      ['propertyNames', { propertyNames: target }],
      ['dependentSchemas/a', { dependentSchemas: { a: target } }],
      ['patternProperties/a', { patternProperties: { a: target } }],
      ['unevaluatedItems', { unevaluatedItems: target }],
      ['unevaluatedProperties', { unevaluatedProperties: target }],
    ]
    for (const [path, Holder] of paths) {
      const out = convert({
        components: {
          schemas: { Holder, User: { $ref: `#/components/schemas/Holder/${path}` } } as any,
        },
      })
      expect(out.components?.schemas?.User, path).toEqual({ type: 'string', nullable: true })
    }
    // A property of that name stays where it is, unlike the keyword below it.
    const items = { type: 'array', items: { type: 'string' } } as const
    const schemas = { Page: { properties: { items, properties: { items: true } } } } as any
    const ref = (path: string) => ({ $ref: `#/components/schemas/Page/properties/${path}` })
    const kept = convert({
      components: {
        schemas: { ...schemas, A: ref('items'), B: ref('items/items'), C: ref('properties/items') },
      },
    })
    expect(kept.components?.schemas).toMatchObject({
      A: ref('items'),
      B: { type: 'string' },
      C: {},
    })
    expect(kept.components?.schemas?.C).toEqual({})
  })

  it('replaces a percent-encoded $ref with its target', () => {
    // find decodes it, so it can point into $defs, a removed part, or items
    // that the conversion replaces, unseen.
    const ref = (path: string) => ({ $ref: `#/components/schemas/${path}` })
    const doc = convert({
      paths: { '/pets': { $ref: '#/components/path%49tems/Pets' } },
      components: {
        pathItems: { Pets: { get: { responses: { 200: { description: 'OK' } } } } },
        schemas: {
          Pair: { type: 'array', prefixItems: [{ type: 'number' }], items: { type: 'string' } },
          Box: { type: 'object', $defs: { Id: { type: ['string', 'null'] } } },
          Rates: { type: 'object', properties: { '50%': { type: 'integer' } } },
          NotRest: { not: ref('Pair/%69tems') },
          Id: ref('Box/%24defs/Id'),
          Rate: ref('Rates/properties/50%25'),
        },
      },
    })
    expect(doc.paths?.['/pets']).toEqual({ get: { responses: { 200: { description: 'OK' } } } })
    const out = doc.components?.schemas
    expect(out?.NotRest).toEqual({ not: { type: 'string' } })
    expect(out?.Id).toEqual({ type: 'string', nullable: true })
    expect(out?.Rate).toEqual({ type: 'integer' })
  })

  it('keeps a percent-encoded $ref that names a schema component', () => {
    const ref = { $ref: '#/components/schemas/Record%3Cstring%2Cboolean%3E' }
    const doc = convert({
      components: {
        schemas: {
          'Record<string,boolean>': {
            type: 'object',
            additionalProperties: { type: 'boolean' },
          },
          'Flags': ref,
          // `%2F` is a slash, so this one points into `$defs`.
          'Id': { $ref: '#/components/schemas/Box%2f$defs%2fId' },
          'Box': { type: 'object', $defs: { Id: { type: 'string' } } },
        },
      },
    })
    expect(doc.components?.schemas?.Flags).toEqual(ref)
    expect(doc.components?.schemas?.Id).toEqual({ type: 'string' })
  })

  it('leaves no $ref to a recursive schema inside $defs whose path is percent-encoded', () => {
    const outer = '#/components/schemas/Box%2F$defs%2FOuter'
    const node = { $ref: `${outer}/$defs/Node` }
    const doc = convert({
      components: {
        schemas: {
          List: { $ref: outer },
          Box: {
            type: 'string',
            $defs: {
              Outer: {
                ...node,
                $defs: { Node: { type: 'object', properties: { next: node } } },
              },
            },
          },
        },
      },
    })
    expect(doc.components?.schemas?.List).toEqual({ type: 'object', properties: { next: {} } })
  })

  it('converts a shared object once, and keeps a cycle as a cycle', () => {
    const shared = { type: ['string', 'null'] } as OpenAPIV3_1.SchemaObject
    const node: Record<string, any> = { type: 'object', properties: { a: shared, b: shared } }
    node.properties.self = node
    const out = downgradeSchemaV31ToV30(node) as Record<string, any>
    expect(out.properties.a).toBe(out.properties.b)
    expect(out.properties.self).toBe(out)
  })

  it('keeps a cycle in a copied value as a cycle', () => {
    const example: Record<string, any> = { name: 'loop' }
    example.self = example
    const out = downgradeSchemaV31ToV30({ type: 'object', example }) as Record<string, any>
    expect(out.example).not.toBe(example)
    expect(out.example.self).toBe(out.example)
  })
})
