import { downgradeSchemaV31ToV30 } from '@openapi-spec/downgrader'
import type * as OpenAPIV3_1 from '@openapi-spec/types/v3.1'

import { convert, onlyNull, responses } from './shared'

describe('downgradeSchemaV31ToV30', () => {
  describe('a schema that lost a restriction', () => {
    it('is no longer negated by not', () => {
      expect(downgradeSchemaV31ToV30({ not: { contains: { type: 'string' } } })).toEqual({})
      expect(
        downgradeSchemaV31ToV30({
          type: 'object',
          not: { patternProperties: { '^x-': { type: 'string' } } },
        }),
      ).toEqual({ type: 'object' })
      expect(
        downgradeSchemaV31ToV30({
          not: { properties: { a: { if: { minimum: 1 }, then: { maximum: 2 } } } },
        }),
      ).toEqual({})
      expect(downgradeSchemaV31ToV30({ not: { type: 'string', minLength: 3 } })).toEqual({
        not: { type: 'string', minLength: 3 },
      })
    })

    it('turns an enclosing oneOf into anyOf, since branches may now overlap', () => {
      const branches = [
        { type: 'object', propertyNames: { pattern: '^a' } },
        { type: 'object', propertyNames: { pattern: '^b' }, minProperties: 1 },
      ] as const
      expect(downgradeSchemaV31ToV30({ oneOf: [...branches] })).toEqual({
        anyOf: [{ type: 'object' }, { type: 'object', minProperties: 1 }],
      })
      expect(downgradeSchemaV31ToV30({ oneOf: [{ type: 'string' }, { type: 'number' }] })).toEqual({
        oneOf: [{ type: 'string' }, { type: 'number' }],
      })
      expect(
        downgradeSchemaV31ToV30({
          anyOf: [{ minimum: 0 }],
          oneOf: [{ prefixItems: [{ type: 'string' }] }, {}],
        }),
      ).toEqual({ anyOf: [{ minimum: 0 }], allOf: [{ anyOf: [{ items: {} }, {}] }] })
    })

    it('keeps a oneOf whose branches no value can match two of', () => {
      // As OpenAI writes a tagged union whose members hold metadata with limited
      // keys, and oRPC an error union whose error data holds a tuple.
      const metadata: OpenAPIV3_1.SchemaObject = {
        type: 'object',
        propertyNames: { type: 'string', maxLength: 64 },
      }
      const first: OpenAPIV3_1.SchemaObject = {
        type: 'object',
        properties: { type: { const: 'a' }, metadata },
        required: ['type'],
      }
      const second: OpenAPIV3_1.SchemaObject = {
        type: 'object',
        properties: { type: { type: 'string', enum: ['b', 'c'] } },
        required: ['type'],
      }
      const out = {
        type: 'object',
        properties: { type: { type: 'string', enum: ['a'] }, metadata: { type: 'object' } },
        required: ['type'],
      }
      expect(
        downgradeSchemaV31ToV30({ oneOf: [first, { $ref: '#/$defs/B' }], $defs: { B: second } }),
      ).toEqual({ oneOf: [out, second] })
      // The other need not require the property, as OpenAI writes an input
      // message with an optional `type`, nor take only objects, and may require
      // it in an `allOf`, as OpenAI writes a resource as an item and its ID.
      const kept: unknown[] = [
        { ...second, required: [] },
        { ...second, properties: { type: { enum: [null, 'b'] } } },
        { properties: second.properties },
        { allOf: [{ $ref: '#/$defs/B' }, { required: ['id'] }] },
      ]
      for (const other of kept) {
        for (const oneOf of [
          [first, other],
          [other, first],
        ]) {
          expect(
            downgradeSchemaV31ToV30({ oneOf, $defs: { B: second } } as OpenAPIV3_1.SchemaObject),
          ).toHaveProperty('oneOf')
        }
      }
      // Each pair has a property of its own that tells it apart, as oRPC tells
      // defined errors apart by `code` and from others by `defined`.
      const failed: OpenAPIV3_1.SchemaObject = {
        ...first,
        properties: { ...first.properties, defined: { const: true } },
        required: ['defined', 'type'],
      }
      const defined: OpenAPIV3_1.SchemaObject = {
        type: 'object',
        properties: { defined: { const: true }, type: { const: 'b' } },
        required: ['defined', 'type'],
      }
      const undefinedError: OpenAPIV3_1.SchemaObject = {
        type: 'object',
        properties: { defined: { const: false }, type: { type: 'string' } },
        required: ['defined', 'type'],
      }
      expect(downgradeSchemaV31ToV30({ oneOf: [failed, defined, undefinedError] })).toHaveProperty(
        'oneOf',
      )
      // As OpenAI writes text or a list of input items, and Zod a nullable
      // object with null as a branch of its own.
      expect(
        downgradeSchemaV31ToV30({
          oneOf: [{ type: 'string' }, { type: 'integer' }, metadata, { type: 'null' }],
        }),
      ).toEqual({
        oneOf: [{ type: 'string' }, { type: 'integer' }, { type: 'object' }, onlyNull],
      })
      // An integer beside a number is a number, which no object matches.
      expect(
        downgradeSchemaV31ToV30({
          oneOf: [metadata, { type: 'integer' }, { type: 'number' }],
        }),
      ).toEqual({ oneOf: [{ type: 'object', additionalProperties: true }, { type: 'number' }] })
      // A value can match both when they share a value, or neither holds the
      // property to some values, or requires it, or takes only objects, or
      // both take null, or when a `$ref` dangles. Objects as values count as
      // none, since they may hold the same keys in another order, and so do
      // values beside `nullable` or a `type` that names null, which becomes
      // `nullable`.
      const others: unknown[] = [
        { ...second, properties: { type: { enum: [null, 'a'] } } },
        { ...second, properties: { type: { const: { b: 1 } } } },
        { ...second, properties: { type: { type: 'string', enum: ['b'], nullable: true } } },
        { ...second, properties: { type: { type: ['string', 'null'], enum: ['b'] } } },
        { ...second, properties: { type: { type: 'string' } } },
        { ...second, properties: { type: true } },
        { type: 'object', required: ['type'] },
        { type: 'object', properties: { type: { enum: ['a'] } } },
        { properties: { type: { const: 'a' } }, required: ['type'] },
        true,
        { ...second, nullable: true },
        { $ref: '#/$defs/Missing' },
      ]
      const keyed = (value: unknown, other: string): OpenAPIV3_1.SchemaObject => ({
        ...first,
        properties: { ...first.properties, type: { enum: [value, other] } },
      })
      const unions: unknown[][] = [
        ...others.flatMap((other) => [
          [first, other],
          [other, first],
        ]),
        [
          { ...first, required: [] },
          { ...second, required: [] },
        ],
        [
          { properties: first.properties, required: ['type'] },
          { properties: second.properties, required: ['type'] },
        ],
        [keyed({ a: 1, b: 2 }, 'x'), keyed({ b: 2, a: 1 }, 'y')],
      ]
      for (const oneOf of unions) {
        expect(downgradeSchemaV31ToV30({ oneOf } as OpenAPIV3_1.SchemaObject)).toHaveProperty(
          'anyOf',
        )
      }
    })

    it('keeps a oneOf whose closed branches require a property the others forbid', () => {
      // As schemars writes a Rust enum with a tuple, `enum E { A(String, i32), B { id: String } }`.
      const pair: OpenAPIV3_1.SchemaObject = {
        type: 'array',
        prefixItems: [{ type: 'string' }, { type: 'integer' }],
        minItems: 2,
        maxItems: 2,
      }
      const A: OpenAPIV3_1.SchemaObject = {
        type: 'object',
        properties: { A: pair },
        required: ['A'],
        additionalProperties: false,
      }
      const B: OpenAPIV3_1.SchemaObject = {
        type: 'object',
        properties: { B: { type: 'object' } },
        required: ['B'],
        additionalProperties: false,
      }
      const pair30 = {
        type: 'array',
        items: { oneOf: [{ type: 'string' }, { type: 'integer' }] },
        minItems: 2,
        maxItems: 2,
      }
      expect(downgradeSchemaV31ToV30({ oneOf: [A, B] })).toEqual({
        oneOf: [{ ...A, properties: { A: pair30 } }, B],
      })
      // One closed branch is enough, if the other requires what it forbids.
      const { additionalProperties: _, ...open } = B
      const { required: __, ...optional } = A
      for (const oneOf of [
        [A, open],
        [open, A],
        [optional, B],
      ]) {
        expect(downgradeSchemaV31ToV30({ oneOf })).toHaveProperty('oneOf')
      }
      // A value can match both when neither forbids what the other requires.
      const unions: unknown[][] = [
        [{ ...A, additionalProperties: true }, open],
        [optional, { ...B, required: [] }],
        [A, { ...B, properties: { A: {}, B: {} } }].map((branch) => ({
          ...branch,
          required: ['A'],
        })),
        [{ ...optional, patternProperties: { '^B$': {} } }, open],
        // Without a `type`, the closed one takes null too.
        [
          { ...optional, type: undefined },
          { ...B, nullable: true },
        ],
        [
          { ...optional, nullable: true },
          { ...B, nullable: true },
        ],
        // 3.0 does not require a `readOnly` property in a request.
        [optional, { ...B, properties: { B: { readOnly: true } } }],
      ]
      for (const oneOf of unions) {
        expect(downgradeSchemaV31ToV30({ oneOf } as OpenAPIV3_1.SchemaObject)).toHaveProperty(
          'anyOf',
        )
      }
    })

    it('reads the values of a property through a $ref beside only annotations', () => {
      // As Zod writes a literal or an enum with its own id as a tag, and the
      // Entitle API a one-value enum for each tag.
      const tagged = (kind: unknown, loose = false) => ({
        type: 'object',
        properties: {
          kind,
          ...(loose && { metadata: { type: 'object', propertyNames: { maxLength: 64 } } }),
        },
        required: ['kind'],
      })
      const union = (a: unknown, b: unknown) => ({ oneOf: [tagged(a, true), tagged(b)] })
      const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
      const schemas = convert({
        components: {
          schemas: {
            A: { type: 'string', const: 'a' },
            B: { type: 'string', enum: ['b'] },
            AliasB: ref('B'),
            NullB: { type: ['string', 'null'], enum: ['b', null] },
            Tagged: union(ref('A'), ref('B')),
            Described: union({ ...ref('A'), description: 'The kind.' }, ref('AliasB')),
            // Null matches both once the `type` beside the `$ref` becomes `nullable`.
            NullableRef: union(ref('A'), { ...ref('B'), type: ['string', 'null'] }),
            NullableTarget: union(ref('A'), ref('NullB')),
          } as Record<string, OpenAPIV3_1.SchemaObject>,
        },
      }).components?.schemas
      expect(schemas?.Tagged).toEqual({
        oneOf: [
          {
            type: 'object',
            properties: { kind: ref('A'), metadata: { type: 'object' } },
            required: ['kind'],
          },
          tagged(ref('B')),
        ],
      })
      expect(schemas?.Described).toHaveProperty('oneOf')
      expect(schemas?.NullableRef).toHaveProperty('anyOf')
      expect(schemas?.NullableTarget).toHaveProperty('anyOf')
    })

    it('includes propertyNames beyond a string type, and unevaluatedProperties beside an in-place applicator', () => {
      // As zod emits z.record with a key pattern.
      expect(
        downgradeSchemaV31ToV30({
          not: { type: 'object', propertyNames: { type: 'string', pattern: '^a' } },
        }),
      ).toEqual({})
      // Names are strings, so these allow no property.
      expect(
        downgradeSchemaV31ToV30({ not: { type: 'object', propertyNames: { type: 'number' } } }),
      ).toEqual({})
      expect(downgradeSchemaV31ToV30({ not: { type: 'object', propertyNames: false } })).toEqual({})
      expect(
        downgradeSchemaV31ToV30({
          not: { allOf: [{ properties: { a: {} } }], unevaluatedProperties: false },
        }),
      ).toEqual({})
    })

    it('excludes propertyNames: true or {}, and unevaluatedProperties beside additionalProperties', () => {
      expect(downgradeSchemaV31ToV30({ not: { type: 'object', propertyNames: true } })).toEqual({
        not: { type: 'object' },
      })
      expect(downgradeSchemaV31ToV30({ not: { type: 'object', propertyNames: {} } })).toEqual({
        not: { type: 'object' },
      })
      expect(
        downgradeSchemaV31ToV30({
          not: { additionalProperties: { type: 'string' }, unevaluatedProperties: false },
        }),
      ).toEqual({ not: { additionalProperties: { type: 'string' } } })
    })

    it('carries over to a schema around it, through allOf, anyOf, properties, not, and oneOf', () => {
      const lost = { type: 'object', propertyNames: { pattern: '^a' } } as const
      expect(downgradeSchemaV31ToV30({ not: { allOf: [lost, { required: ['a'] }] } })).toEqual({})
      expect(downgradeSchemaV31ToV30({ not: { anyOf: [lost, { type: 'string' }] } })).toEqual({})
      expect(
        downgradeSchemaV31ToV30({ not: { properties: { a: lost, b: { type: 'string' } } } }),
      ).toEqual({})
      expect(downgradeSchemaV31ToV30({ not: { additionalProperties: lost } })).toEqual({})
      expect(downgradeSchemaV31ToV30({ not: { not: lost } })).toEqual({})
      expect(
        downgradeSchemaV31ToV30({ not: { anyOf: [{ minimum: 0 }], oneOf: [lost, {}] } }),
      ).toEqual({})
    })

    it('stays in the schema that loses it, beside others that keep all of theirs', () => {
      const text = { type: 'string' } as const
      const kept = {
        a: { not: { allOf: [{ properties: { a: text } }, { required: ['a'] }] } },
        b: { not: { anyOf: [text, { minimum: 0 }] } },
        c: { not: { properties: { a: text } } },
      }
      const lost = { type: 'object', propertyNames: { pattern: '^a' } } as const
      expect(downgradeSchemaV31ToV30({ properties: { lost, ...kept } })).toEqual({
        properties: { lost: { type: 'object' }, ...kept },
      })
    })

    it('excludes keywords that restrict nothing, and tuples converted exactly', () => {
      // As zod emits a discriminated union whose member holds a record or a tuple.
      const record: OpenAPIV3_1.SchemaObject = {
        type: 'object',
        propertyNames: { type: 'string' },
        additionalProperties: { type: 'string' },
      }
      const tuple: OpenAPIV3_1.SchemaObject = {
        type: 'array',
        prefixItems: [{ type: 'number' }, { type: 'number' }],
        items: false,
        minItems: 2,
        maxItems: 2,
      }
      // As zod emits z.tuple([z.any(), z.unknown()]).
      const anyPair: OpenAPIV3_1.SchemaObject = {
        type: 'array',
        prefixItems: [{}, {}],
        items: false,
        minItems: 2,
        maxItems: 2,
      }
      expect(
        downgradeSchemaV31ToV30({
          oneOf: [
            { properties: { meta: record } },
            { properties: { point: tuple } },
            { properties: { pair: anyPair } },
          ],
        }),
      ).toEqual({
        oneOf: [
          { properties: { meta: { type: 'object', additionalProperties: { type: 'string' } } } },
          {
            properties: {
              point: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
            },
          },
          { properties: { pair: { type: 'array', items: {}, minItems: 2, maxItems: 2 } } },
        ],
      })
    })

    it('excludes a list with one item or more, written as a tuple', () => {
      // As zod emits z.tuple([z.string()]).rest(z.string()).
      const strings: OpenAPIV3_1.SchemaObject = {
        type: 'array',
        prefixItems: [{ type: 'string' }],
        items: { type: 'string' },
        minItems: 1,
      }
      expect(downgradeSchemaV31ToV30({ not: strings })).toEqual({
        not: { type: 'array', items: { type: 'string' }, minItems: 1 },
      })
      // As zod emits z.tuple([z.any()]).rest(z.any()).
      const anything: OpenAPIV3_1.SchemaObject = {
        type: 'array',
        prefixItems: [{}],
        items: {},
        minItems: 1,
      }
      expect(downgradeSchemaV31ToV30({ not: anything })).toEqual({
        not: { type: 'array', items: {}, minItems: 1 },
      })
      expect(downgradeSchemaV31ToV30({ not: { ...strings, items: {} } })).toEqual({})
    })

    it('includes a tuple with an item that lost a restriction, even beside an equal item', () => {
      const tuple: OpenAPIV3_1.SchemaObject = {
        type: 'array',
        prefixItems: [{ type: 'object', propertyNames: { pattern: '^a' } }, { type: 'object' }],
        items: false,
      }
      expect(downgradeSchemaV31ToV30({ not: tuple })).toEqual({})
      expect(
        downgradeSchemaV31ToV30({ oneOf: [tuple, { type: 'array', items: { type: 'object' } }] }),
      ).toEqual({
        anyOf: [
          {
            type: 'array',
            items: { type: 'object' },
            maxItems: 2,
          },
          { type: 'array', items: { type: 'object' } },
        ],
      })
      expect(
        downgradeSchemaV31ToV30({
          $defs: { P: { type: 'array', prefixItems: [{ $ref: '#/$defs/P' }, {}], items: false } },
          not: { $ref: '#/$defs/P' },
        }),
      ).toEqual({})
    })

    it('includes a readOnly or writeOnly schema, which 3.0 requires one way only', () => {
      // 3.0 applies required to a readOnly property in responses only, so a
      // request without it matches the object, which the not then rejects.
      const id = { type: 'string', readOnly: true } as const
      const withId: OpenAPIV3_1.SchemaObject = {
        type: 'object',
        properties: { id, kind: {} },
        required: ['id', 'kind'],
      }
      expect(downgradeSchemaV31ToV30({ not: withId })).toEqual({})
      // One that no object requires loses nothing.
      const optional: OpenAPIV3_1.SchemaObject = {
        not: { type: 'object', properties: { id, kind: {} }, required: ['kind'] },
      }
      expect(downgradeSchemaV31ToV30(optional)).toEqual(optional)
      // Also as each value of a record.
      expect(
        downgradeSchemaV31ToV30({
          not: {
            type: 'object',
            propertyNames: { enum: ['id'] },
            additionalProperties: id,
            required: ['id'],
          },
        }),
      ).toEqual({})
      // Also one that another member of an `allOf` holds.
      expect(
        downgradeSchemaV31ToV30({
          not: {
            allOf: [
              { type: 'object', required: ['id'] },
              { type: 'object', properties: { id } },
            ],
          },
        }),
      ).toEqual({})
      // Also through a chain of $refs and a nullable $ref.
      const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
      const notWith = (property: OpenAPIV3_1.SchemaObject): OpenAPIV3_1.SchemaObject => ({
        not: { type: 'object', properties: { id: property }, required: ['id'] },
      })
      const schemas = convert({
        components: {
          schemas: {
            Chain: notWith(ref('IdAlias')),
            IdAlias: ref('Id'),
            Id: id,
            Nullable: notWith({ anyOf: [ref('Id'), { type: 'null' }] }),
          },
        },
      }).components?.schemas
      expect(schemas?.Chain).toEqual({})
      expect(schemas?.Nullable).toEqual({})
      // Also around a cycle, where the property is met before it is converted.
      const Cycle: OpenAPIV3_1.SchemaObject = {
        type: 'array',
        items: notWith(ref('Cycle')),
        readOnly: true,
      }
      expect(convert({ components: { schemas: { Cycle } } }).components?.schemas).toEqual({
        Cycle: { type: 'array', items: {}, readOnly: true },
      })
      // Such a tag still tells branches apart where both require it, since 3.1
      // rejects a value without it.
      const tagged = (kind: string, more: object = {}): OpenAPIV3_1.SchemaObject => ({
        type: 'object',
        properties: { kind: { const: kind, ...more } },
        required: ['kind'],
      })
      const tagged30 = (kind: string, more: object = {}) => ({
        type: 'object',
        properties: { kind: { type: 'string', enum: [kind], ...more } },
        required: ['kind'],
      })
      const readOnly = { readOnly: true }
      const writeOnly = { writeOnly: true }
      for (const [first, second] of [
        [readOnly, readOnly],
        [writeOnly, writeOnly],
        [readOnly, writeOnly],
        [readOnly, {}],
      ]) {
        expect(
          downgradeSchemaV31ToV30({ oneOf: [tagged('a', first), tagged('b', second)] }),
        ).toEqual({ oneOf: [tagged30('a', first), tagged30('b', second)] })
      }
      // Also through a $ref to the readOnly tag.
      const byRef = (kind: string): OpenAPIV3_1.SchemaObject => ({
        type: 'object',
        properties: { kind: ref(`Kind${kind}`) },
        required: ['kind'],
      })
      expect(
        convert({
          components: {
            schemas: {
              Union: { oneOf: [byRef('A'), byRef('B')] },
              KindA: { const: 'a', readOnly: true },
              KindB: { const: 'b', readOnly: true },
            },
          },
        }).components?.schemas?.Union,
      ).toEqual({ oneOf: [byRef('A'), byRef('B')] })
      // 3.1 accepts a value without the tag where only one requires it, and a
      // request without it matches both in 3.0.
      const untagged: OpenAPIV3_1.SchemaObject = {
        type: 'object',
        properties: { kind: { type: 'string', enum: ['b'] } },
      }
      expect(downgradeSchemaV31ToV30({ oneOf: [tagged('a', readOnly), untagged] })).toEqual({
        anyOf: [tagged30('a', readOnly), untagged],
      })
      // A cycle of $refs, which never reaches a schema, holds neither keyword.
      const loop: OpenAPIV3_1.SchemaObject = {
        type: 'object',
        properties: { kind: ref('Loop') },
        required: ['kind'],
      }
      expect(
        convert({
          components: {
            schemas: {
              Union: { oneOf: [id, loop] },
              Loop: ref('Back'),
              Back: ref('Loop'),
            },
          },
        }).components?.schemas?.Union,
      ).toEqual({ oneOf: [id, loop] })
    })

    it('includes a const outside the enum beside it, which matched nothing', () => {
      expect(downgradeSchemaV31ToV30({ not: { const: 'a', enum: ['b'] } })).toEqual({})
      expect(downgradeSchemaV31ToV30({ not: { const: 'a', enum: [] } })).toEqual({})
      expect(downgradeSchemaV31ToV30({ not: { const: 'a', enum: ['a', 'b'] } })).toEqual({
        not: { type: 'string', enum: ['a'] },
      })
      expect(downgradeSchemaV31ToV30({ not: { const: { a: 1 }, enum: [{ a: 1 }] } })).toEqual({
        not: { type: 'object', enum: [{ a: 1 }] },
      })
    })

    it('includes a $defs target cut at recursion', () => {
      expect(
        downgradeSchemaV31ToV30({
          not: { $ref: '#/$defs/Tree' },
          $defs: { Tree: { type: 'object', properties: { child: { $ref: '#/$defs/Tree' } } } },
        }),
      ).toEqual({})
    })

    it('includes a schema behind a chain of $refs too long for the call stack', () => {
      const ref = (index: number) => ({ $ref: `#/components/schemas/S${index}` })
      const chain = Array.from({ length: 5000 }, (_, index) => [
        `S${index}`,
        { type: 'object', properties: { next: ref(index + 1) } },
      ])
      const last = { S5000: { type: 'object', propertyNames: { pattern: '^a' } } } as const
      const { schemas } = convert({
        components: { schemas: { Not: { not: ref(0) }, ...Object.fromEntries(chain), ...last } },
      }).components!
      expect(schemas).toEqual({
        Not: {},
        ...Object.fromEntries(chain),
        S5000: { type: 'object' },
      })
    })

    it('includes a schema that loses it only around a cycle of $refs or objects, whichever comes first', () => {
      const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
      const lost = { type: 'object', propertyNames: { pattern: '^a' } } as const
      // A not and a oneOf over a $ref back into the schema around them.
      expect(
        convert({
          components: {
            schemas: {
              Node: {
                ...lost,
                properties: {
                  a: { not: ref('Node') },
                  b: { oneOf: [ref('Node'), { type: 'object', required: ['z'] }] },
                },
              },
            },
          },
        }).components?.schemas,
      ).toEqual({
        Node: {
          type: 'object',
          properties: {
            a: {},
            b: { anyOf: [ref('Node'), { type: 'object', required: ['z'] }] },
          },
        },
      })
      // Outer reaches Inner, which loses it only through its $ref to Lost.
      // Converting Lost first meets Inner while Lost is still being converted.
      const schemas = {
        Lost: { ...lost, properties: { a: ref('Inner') } },
        Inner: { type: 'object', properties: { a: ref('Lost') } },
        Outer: { not: ref('Inner') },
      } satisfies Record<string, OpenAPIV3_1.SchemaObject>
      for (const order of [
        ['Lost', 'Inner', 'Outer'],
        ['Outer', 'Lost', 'Inner'],
      ] as const) {
        const out = convert({
          components: { schemas: Object.fromEntries(order.map((name) => [name, schemas[name]])) },
        }).components?.schemas
        expect(out?.Outer).toEqual({})
      }
      // Entered through a component that is only a $ref to the one that loses it.
      expect(
        convert({
          components: {
            schemas: {
              Start: ref('Alias'),
              Alias: ref('Node'),
              Node: { ...lost, properties: { a: { not: ref('Alias') } } },
            },
          },
        }).components?.schemas?.Node,
      ).toEqual({ type: 'object', properties: { a: {} } })
      // Also when the alias reaches it through a $ref the conversion inlines.
      expect(
        convert({
          components: {
            schemas: {
              Start: { not: ref('Alias') },
              Alias: ref('Node/$defs/Sub'),
              Node: { $defs: { Sub: { ...lost, properties: { a: { not: ref('Alias') } } } } },
            },
          },
        }).components?.schemas?.Alias,
      ).toEqual({ type: 'object', properties: { a: {} } })
      // Or is a $ref to a tagged union beside only annotations.
      expect(
        convert({
          components: {
            schemas: {
              Start: { not: ref('Tagged') },
              Tagged: { ...ref('Union'), description: 'A tagged union' },
              Union: { oneOf: [ref('A'), ref('B')], discriminator: { propertyName: 'k' } },
              A: {
                type: 'object',
                propertyNames: { pattern: '^[kx]$' },
                required: ['k'],
                properties: { k: { const: 'a' }, x: { not: ref('Tagged') } },
              },
              B: { type: 'object', required: ['k'], properties: { k: { const: 'b' } } },
            },
          },
        }).components?.schemas?.A,
      ).toEqual({
        type: 'object',
        required: ['k'],
        properties: { k: { type: 'string', enum: ['a'] }, x: {} },
      })
      // And around a cycle of objects, as a dereferencing parser leaves.
      const node: Record<string, unknown> = { ...lost }
      node.properties = {
        a: { not: node },
        b: { oneOf: [node, { type: 'object', required: ['z'] }] },
      }
      const out = downgradeSchemaV31ToV30(node) as Record<string, Record<string, unknown>>
      expect(out.properties?.a).toEqual({})
      expect(out.properties?.b).toEqual({ anyOf: [out, { type: 'object', required: ['z'] }] })
    })

    it('counts a $defs target cut at recursion as telling no branch apart', () => {
      // As Pydantic writes a tree as a tagged union of a leaf and a group of them.
      const leaf = { type: 'object', properties: { kind: { const: 'leaf' } }, required: ['kind'] }
      const group: OpenAPIV3_1.SchemaObject = {
        type: 'object',
        properties: {
          kind: { const: 'group' },
          items: {
            type: 'array',
            items: { oneOf: [{ $ref: '#/$defs/Leaf' }, { $ref: '#/$defs/Group' }] },
          },
        },
        required: ['kind'],
      }
      const leaf30 = { ...leaf, properties: { kind: { type: 'string', enum: ['leaf'] } } }
      expect(
        downgradeSchemaV31ToV30({
          oneOf: [{ $ref: '#/$defs/Leaf' }, { $ref: '#/$defs/Group' }],
          $defs: { Leaf: leaf, Group: group } as Record<string, OpenAPIV3_1.SchemaObject>,
        }),
      ).toEqual({
        oneOf: [
          leaf30,
          {
            ...group,
            properties: {
              kind: { type: 'string', enum: ['group'] },
              items: { type: 'array', items: { anyOf: [leaf30, { description: '' }, onlyNull] } },
            },
          },
        ],
      })
      // Also when the `$ref` reaches it through another.
      const aliased: OpenAPIV3_1.SchemaObject = {
        ...group,
        properties: {
          ...group.properties,
          items: {
            type: 'array',
            items: { oneOf: [{ $ref: '#/$defs/Leaf' }, { $ref: '#/$defs/Alias' }] },
          },
        },
      }
      expect(
        downgradeSchemaV31ToV30({
          oneOf: [{ $ref: '#/$defs/Leaf' }, { $ref: '#/$defs/Group' }],
          $defs: { Leaf: leaf, Group: aliased, Alias: { $ref: '#/$defs/Group' } } as Record<
            string,
            OpenAPIV3_1.SchemaObject
          >,
        }),
      ).toHaveProperty(['oneOf', 1, 'properties', 'items', 'items', 'anyOf'])
      // A chain of `$ref`s that loops tells none apart either.
      expect(
        downgradeSchemaV31ToV30({
          oneOf: [{ $ref: '#/$defs/A' }, { type: 'object', propertyNames: { maxLength: 1 } }],
          $defs: { A: { $ref: '#/$defs/B' }, B: { $ref: '#/$defs/A' } },
        }),
      ).toEqual({ anyOf: [{ description: '' }, { type: 'object' }, onlyNull] })
      // Nor does a $ref to a component whose $ref into the target is still to
      // be cut, as C's is once its other keywords are converted.
      const r = '#/components/schemas/'
      const tag = (value: string) => ({ tag: { const: value } })
      const c = convert({
        components: {
          schemas: {
            S: { $ref: `${r}H/$defs/T` },
            C: {
              $ref: `${r}H/$defs/T`,
              properties: {
                p: {
                  oneOf: [
                    { $ref: `${r}C` },
                    { type: 'object', properties: tag('u'), required: ['tag'] },
                  ],
                },
              },
            },
            H: {
              $defs: {
                T: {
                  type: 'object',
                  properties: { ...tag('t'), c: { $ref: `${r}C` } },
                  required: ['tag'],
                },
              },
            },
          },
        },
      }).components?.schemas?.C
      // The `$ref` is cut to `{}`, which the `allOf` then drops.
      expect(c).not.toHaveProperty('allOf')
      expect(c).toHaveProperty(['properties', 'p', 'anyOf'])
    })

    it('forgets the $refs that an earlier conversion cut at recursion', () => {
      // The same $ref object is cut in one input, where its target holds it,
      // and tells the branches apart in the next.
      const ref = { $ref: '#/$defs/A' }
      downgradeSchemaV31ToV30({
        properties: { a: { $ref: '#/$defs/A' } },
        $defs: { A: { type: 'object', properties: { next: ref } } },
      })
      expect(
        downgradeSchemaV31ToV30({
          oneOf: [ref, { type: 'number', propertyNames: { maxLength: 1 } }],
          $defs: { A: { type: 'object' } },
        }),
      ).toEqual({ oneOf: [{ type: 'object' }, { type: 'number' }] })
    })

    it('counts a copy cut at recursion and reused later as telling no branch apart', () => {
      // Derived extends Base, which holds a Derived child. Inlining Base first
      // cuts Derived's $ref back to it, and that copy of Derived is reused
      // after Base is done, though it no longer requires kind "base".
      const p = '#/$defs/'
      const extra = { type: 'object', properties: { extra: { type: 'string' } } } as const
      const out = downgradeSchemaV31ToV30({
        type: 'object',
        properties: {
          first: { $ref: `${p}Base` },
          either: { oneOf: [{ $ref: `${p}Derived` }, { $ref: `${p}Other` }] },
        },
        $defs: {
          Base: {
            type: 'object',
            properties: { kind: { const: 'base' }, child: { $ref: `${p}Derived` } },
            required: ['kind'],
          },
          Derived: { allOf: [{ $ref: `${p}Base` }, extra] },
          Other: { type: 'object', properties: { kind: { const: 'other' } }, required: ['kind'] },
        },
      })
      expect(out).toHaveProperty(['properties', 'either'], {
        anyOf: [
          extra,
          {
            type: 'object',
            properties: { kind: { type: 'string', enum: ['other'] } },
            required: ['kind'],
          },
        ],
      })
      // Nor does such a copy reject null, so the pair of it and null stays.
      const r = '#/components/schemas/'
      const schemas = convert({
        components: {
          schemas: {
            Tree: { $ref: `${r}Forest/$defs/Node` },
            Forest: {
              $defs: {
                Node: {
                  type: 'object',
                  properties: { next: { anyOf: [{ $ref: `${r}Link` }, { type: 'null' }] } },
                },
              },
            },
            Link: { allOf: [{ $ref: `${r}Forest/$defs/Node` }] },
          },
        },
      }).components?.schemas
      expect(schemas?.Link).toEqual({})
      expect(schemas?.Tree).toHaveProperty(['properties', 'next'], {
        anyOf: [{ $ref: `${r}Link` }, { type: 'boolean', nullable: true, enum: [null] }],
      })
    })

    it('includes the target of a $ref kept in the output', () => {
      // As zod emits z.xor over tuples registered as components.
      const tuple = (
        a: OpenAPIV3_1.SchemaObjectType,
        b: OpenAPIV3_1.SchemaObjectType,
      ): OpenAPIV3_1.SchemaObject => ({
        type: 'array',
        prefixItems: [{ type: a }, { type: b }],
        items: false,
      })
      const schemas = convert({
        components: {
          schemas: {
            StrNum: tuple('string', 'number'),
            NumStr: tuple('number', 'string'),
            Point: tuple('number', 'number'),
            Alias: { $ref: '#/components/schemas/StrNum' },
            A: { $ref: '#/components/schemas/B' },
            B: { $ref: '#/components/schemas/A' },
            Xor: {
              oneOf: [
                { $ref: '#/components/schemas/StrNum' },
                { $ref: '#/components/schemas/NumStr' },
              ],
            },
            Not: { not: { $ref: '#/components/schemas/StrNum' } },
            Exact: { oneOf: [{ $ref: '#/components/schemas/Point' }, { type: 'string' }] },
            ViaAlias: {
              oneOf: [
                { $ref: '#/components/schemas/Alias' },
                { type: 'array', items: { type: 'string' } },
              ],
            },
            Nested: {
              oneOf: [
                { type: 'array', items: { $ref: '#/components/schemas/StrNum' } },
                { type: 'array', items: { type: 'string' } },
              ],
            },
            Cycle: { oneOf: [{ $ref: '#/components/schemas/A' }, { type: 'string' }] },
          },
        },
      }).components?.schemas
      expect(schemas?.Xor).toEqual({
        anyOf: [{ $ref: '#/components/schemas/StrNum' }, { $ref: '#/components/schemas/NumStr' }],
      })
      expect(schemas?.Not).toEqual({})
      expect(schemas?.Exact).toEqual({
        oneOf: [{ $ref: '#/components/schemas/Point' }, { type: 'string' }],
      })
      expect(schemas?.ViaAlias).toEqual({
        anyOf: [
          { $ref: '#/components/schemas/Alias' },
          { type: 'array', items: { type: 'string' } },
        ],
      })
      expect(schemas?.Nested).toEqual({
        anyOf: [
          { type: 'array', items: { $ref: '#/components/schemas/StrNum' } },
          { type: 'array', items: { type: 'string' } },
        ],
      })
    })

    it('keeps the oneOf and not over a recursive schema that loses nothing', () => {
      const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
      // As Smithy writes a tagged union with a recursive member.
      const schemas = {
        Pet: { type: 'object', properties: { parent: ref('Pet'), kind: ref('Kind') } },
        Kind: {
          oneOf: [
            { type: 'object', properties: { pet: ref('Pet') }, required: ['pet'] },
            { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
          ],
        },
        Other: { not: ref('Pet') },
      }
      expect(convert({ components: { schemas } } as never).components?.schemas).toEqual(schemas)
      // The same around a cycle of objects.
      const node: Record<string, unknown> = { type: 'object', required: ['a'] }
      node.properties = { a: { oneOf: [node, { type: 'object', required: ['b'] }] } }
      const out = downgradeSchemaV31ToV30(node) as typeof node
      expect(Object.keys((out.properties as { a: object }).a)).toEqual(['oneOf'])
    })

    it('loosens a oneOf over a recursive schema that loses something further on', () => {
      const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
      const branch = { type: 'object' as const, required: ['z'] }
      // `Alias` holds only a $ref, and is met again before `Node` is done.
      expect(
        convert({
          components: {
            schemas: {
              Alias: ref('Node'),
              Node: {
                type: 'object',
                properties: { a: { oneOf: [ref('Alias'), branch] } },
                propertyNames: { pattern: '^a' },
              },
              // A recursive one that loses nothing stays as it is.
              Exact: { type: 'object', properties: { a: { oneOf: [ref('Exact'), branch] } } },
            },
          },
        }).components?.schemas,
      ).toEqual({
        Alias: ref('Node'),
        Node: { type: 'object', properties: { a: { anyOf: [ref('Alias'), branch] } } },
        Exact: { type: 'object', properties: { a: { oneOf: [ref('Exact'), branch] } } },
      })
      // The search for what `Node` holds passes a null.
      const optional = { type: 'object', properties: { a: ref('Node') }, default: null }
      expect(
        convert({
          components: {
            schemas: {
              Node: {
                properties: { a: { oneOf: [optional, branch] } },
                propertyNames: { pattern: '^a' },
              },
            },
          },
        } as never).components?.schemas?.Node,
      ).toHaveProperty('properties.a.anyOf.length', 2)
      // The same around a cycle of objects.
      const node: Record<string, unknown> = { type: 'object', required: ['a'] }
      node.properties = {
        a: { oneOf: [node, branch] },
        b: { type: 'object', propertyNames: { pattern: '^a' } },
      }
      const out = downgradeSchemaV31ToV30(node) as typeof node
      expect(Object.keys((out.properties as { a: object }).a)).toEqual(['anyOf'])
      // Each schema refers to the one before it and the one after it, so what the
      // first loses reaches one more in each run. The last ones count as loose.
      const chain = (count: number, lost: object) =>
        Object.fromEntries(
          Array.from({ length: count }, (_, index) => [
            `S${index}`,
            {
              type: 'object',
              properties: {
                ...(index > 0 && { back: { oneOf: [ref(`S${index - 1}`), branch] } }),
                ...(index < count - 1 && { next: ref(`S${index + 1}`) }),
              },
              ...(index === 0 && lost),
            },
          ]),
        )
      const downgrade = (lost: object) => {
        const text = { type: 'string' }
        // An object in two places is not one of them.
        const schemas: Record<string, object> = {
          ...chain(9, lost),
          Text: text,
          Not: { not: text },
        }
        let runs = 0
        Object.defineProperty(schemas.S0, 'title', {
          enumerable: true,
          get: () => `S0 ${++runs}`,
        })
        const out = convert({ components: { schemas } } as never)
        expect(out.components!.schemas!.Not).toEqual({ not: text })
        return { runs, kept: JSON.stringify(out).split('"oneOf"').length - 1 }
      }
      expect(downgrade({})).toEqual({ runs: 1, kept: 8 })
      expect(downgrade({ propertyNames: { pattern: '^a' } })).toEqual({ runs: 4, kept: 0 })
    })

    it('loosens a oneOf and not over a recursive schema that is only a $ref into its $defs and loses something', () => {
      const branch = { type: 'object', required: ['z'] }
      const node = {
        type: 'object',
        propertyNames: { pattern: '^a' },
        properties: {
          a: { oneOf: [{ $ref: '#/$defs/Node' }, branch] },
          b: { not: { $ref: '#/$defs/Node' } },
        },
      }
      const root = { $ref: '#/$defs/Node', $defs: { Node: node } }
      const expected = (ref: string) => ({
        type: 'object',
        properties: { a: { anyOf: [{ $ref: ref }, branch] }, b: {} },
      })
      expect(downgradeSchemaV31ToV30(root as any)).toEqual(expected('#'))
      expect(
        convert({ components: { schemas: { Root: root as any } } }).components?.schemas,
      ).toEqual({
        Root: expected('#/components/schemas/Root'),
      })
      // So does one that takes null in 3.0 by a `nullable: true` that means nothing in 3.1.
      const nullable = {
        nullable: true,
        anyOf: [{ type: 'object', properties: { a: { not: { $ref: '#/$defs/Node' } } } }],
      }
      expect(
        downgradeSchemaV31ToV30({ $ref: '#/$defs/Node', $defs: { Node: nullable } } as any),
      ).toEqual({ type: 'object', properties: { a: {} }, nullable: true })
    })

    it('drops a not over a recursive schema whose oneOf in the same place loses something', () => {
      const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
      const lost = { type: 'object' as const, propertyNames: { pattern: '^a' } }
      const Node = { properties: { a: { oneOf: [lost, {}], not: ref('Node') } } }
      expect(convert({ components: { schemas: { Node } } }).components?.schemas).toEqual({
        Node: { properties: { a: { anyOf: [{ type: 'object' }, { description: '' }, onlyNull] } } },
      })
    })

    it('converts a recursive schema that loses something once if no oneOf or not holds it', () => {
      const reads = (lost: object) => {
        let count = 0
        const Node = {
          get title() {
            count++
            return 'Node'
          },
          properties: {
            child: { $ref: '#/components/schemas/Node' },
            leaf: { not: { type: 'string' } },
          },
          ...lost,
        }
        convert({ components: { schemas: { Node } } } as never)
        return count
      }
      expect(reads({ propertyNames: { pattern: '^a' } })).toBe(reads({}))
    })
  })
})
