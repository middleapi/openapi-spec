import { downgradeSchemaV31ToV30, downgradeSpecV31ToV30 } from '@openapi-spec/downgrader'
import type * as OpenAPIV3_1 from '@openapi-spec/types/v3.1'

import { convert, info, onlyNull } from './shared'

describe('unusual input', () => {
  it('converts valid schemas that combine keywords unusually', () => {
    expect(
      downgradeSchemaV31ToV30({
        $ref: '#/components/schemas/A',
        allOf: [{ minLength: 1 }],
        type: ['string', 'number'],
        anyOf: [{ maxLength: 3 }, { maximum: 3 }],
      }),
    ).toEqual({
      minLength: 1,
      allOf: [
        { $ref: '#/components/schemas/A' },
        { anyOf: [{ type: 'string' }, { type: 'number' }] },
      ],
      anyOf: [{ maxLength: 3 }, { maximum: 3 }],
    })
    expect(downgradeSchemaV31ToV30({ enum: [], allOf: [{ minimum: 0 }] })).toEqual({
      minimum: 0,
      allOf: [{ not: {} }],
    })
    expect(downgradeSchemaV31ToV30({ type: ['array', 'string'] })).toEqual({
      oneOf: [{ type: 'array', items: {} }, { type: 'string' }],
    })
    // A type that does not exist, named like a key every object has.
    expect(downgradeSchemaV31ToV30({ type: ['string', 'constructor'] as any })).toEqual({
      type: 'string',
    })
    expect(downgradeSchemaV31ToV30({ type: ['int', 'integer', 'string'] as any })).toEqual({
      oneOf: [{ type: 'integer' }, { type: 'string' }],
    })
    expect(downgradeSchemaV31ToV30({ type: ['date'] as any })).toEqual({})
    // It takes more now, so a `not` around it would reject more.
    expect(downgradeSchemaV31ToV30({ not: { type: ['string', 'int'] as any } })).toEqual({})
    expect(downgradeSchemaV31ToV30({ type: ['string'] })).toEqual({ type: 'string' })
    expect(downgradeSchemaV31ToV30({ maximum: 5, exclusiveMaximum: 10 })).toEqual({ maximum: 5 })
  })

  it('reads a type that does not exist in a list beside a $ref', () => {
    const Id = { type: 'integer' }
    const $ref = '#/components/schemas/Id'
    const schemas = {
      Id,
      Known: { $ref, type: ['string', 'int'] },
      Unknown: { $ref, type: ['integer', 'null', 'date'], minimum: 1 },
    }
    expect(convert({ components: { schemas: schemas as any } }).components!.schemas).toEqual({
      Id,
      Known: { type: 'integer', oneOf: [{ type: 'string' }, { type: 'integer' }] },
      Unknown: { type: 'integer', nullable: true, minimum: 1, allOf: [{ $ref }] },
    })
  })

  // YAML reads `type: [string, null]`, as TCGdex writes it, with a bare null.
  it('reads a null in a type list as "null"', () => {
    expect(downgradeSchemaV31ToV30({ type: ['string', null] } as never)).toEqual({
      type: 'string',
      nullable: true,
    })
    expect(downgradeSchemaV31ToV30({ type: [null, 'integer', 'string'] } as never)).toEqual({
      oneOf: [
        { type: 'integer' },
        { type: 'string' },
        { type: 'boolean', nullable: true, enum: [null] },
      ],
    })
    expect(
      downgradeSchemaV31ToV30({
        type: ['object', null],
        discriminator: { propertyName: 'k' },
      } as never),
    ).toEqual({ type: 'object', nullable: true, discriminator: { propertyName: 'k' } })
    expect(
      downgradeSchemaV31ToV30({
        anyOf: [{ type: 'string' }, { type: ['integer', null] }],
      } as never),
    ).toEqual(
      downgradeSchemaV31ToV30({ anyOf: [{ type: 'string' }, { type: ['integer', 'null'] }] }),
    )
    expect(downgradeSchemaV31ToV30({ type: ['string', 'null', null] } as never)).toEqual({
      type: 'string',
      nullable: true,
    })
    expect(downgradeSchemaV31ToV30({ type: ['string', null], enum: ['a'] } as never)).toEqual({
      type: 'string',
      nullable: true,
      enum: ['a', null],
    })
    expect(downgradeSchemaV31ToV30({ type: [null] } as never)).toEqual(
      downgradeSchemaV31ToV30({ type: ['null'] }),
    )
    // A bare null counts only as "null", so null alone gets no string format.
    expect(
      downgradeSchemaV31ToV30({ type: [null], contentEncoding: 'base64' } as never),
    ).toStrictEqual(onlyNull)
    expect(downgradeSchemaV31ToV30({ type: null } as never)).toEqual({})
  })

  it('reads a union branch of `type: null` as "null"', () => {
    for (const key of ['anyOf', 'oneOf']) {
      const union = (type: unknown) =>
        downgradeSchemaV31ToV30({
          [key]: [{ type: 'string' }, { type: 'number' }, { type, description: 'd' }],
        })
      expect(union(null)).toEqual(union('null'))
    }
    // A `type` left empty beside other keywords says nothing about null.
    expect(
      downgradeSchemaV31ToV30({
        anyOf: [{ type: 'string' }, { type: null, properties: { a: {} } }],
      } as never),
    ).toEqual({ anyOf: [{ type: 'string' }, { properties: { a: {} } }] })
  })

  it('keeps own __proto__ keys as keys', () => {
    const out = downgradeSchemaV31ToV30(
      JSON.parse(
        '{"type":"object","properties":{"__proto__":{"type":["string","null"]},"1":{}},"example":{"__proto__":1}}',
      ),
    ) as Record<string, any>
    expect(Object.getOwnPropertyDescriptor(out.properties, '__proto__')?.value).toEqual({
      type: 'string',
      nullable: true,
    })
    expect(Object.keys(out.properties)).toEqual(['1', '__proto__'])
    expect(Object.getPrototypeOf(out.properties)).toBe(Object.prototype)
    expect(Object.getOwnPropertyDescriptor(out.example, '__proto__')?.value).toBe(1)
    expect(Object.getPrototypeOf(out.example)).toBe(Object.prototype)
  })

  it('ignores an enumerable key on Object.prototype', () => {
    const prototype = Object.prototype as Record<string, unknown>
    const text = { type: 'string', minLength: 1 } as const
    const content = { 'application/xml': { schema: text } }
    prototype.polluted = 'yes'
    try {
      const out = convert({
        components: {
          requestBodies: { Body: { content } },
          schemas: {
            Nullable: { anyOf: [text, { type: 'null' }] },
            Repeated: { anyOf: [{ ...text }, { ...text }] },
          },
        },
      })
      expect(JSON.stringify(out.components)).toBe(
        JSON.stringify({
          requestBodies: { Body: { content } },
          schemas: { Nullable: { ...text, nullable: true }, Repeated: text },
        }),
      )
    } finally {
      delete prototype.polluted
    }
  })

  it('takes a key that a frozen Object.prototype has', () => {
    const proto: any = Object.prototype
    Object.defineProperty(proto, 'frozen', { value: 1, configurable: true })
    try {
      const properties = Object.fromEntries([['frozen', { type: 'string' as const }]])
      const example = Object.fromEntries([['frozen', 1]])
      const out = downgradeSchemaV31ToV30({ type: 'object', properties, example }) as any
      expect(Object.entries(out.properties)).toEqual([['frozen', { type: 'string' }]])
      expect(Object.entries(out.example)).toEqual([['frozen', 1]])
    } finally {
      delete proto.frozen
    }
  })

  it('joins a union that holds itself only once', () => {
    const cyclic: { anyOf: OpenAPIV3_1.SchemaObject[] } = { anyOf: [{ type: 'string' }] }
    cyclic.anyOf.unshift(cyclic)
    const out = downgradeSchemaV31ToV30(cyclic) as typeof cyclic
    expect(out.anyOf).toEqual([out, { type: 'string' }])
  })

  it('merges a cyclic tuple item schema only with itself', () => {
    const cyclic = (): Record<string, any> => {
      const item: Record<string, any> = { type: 'object', description: 'node', properties: {} }
      item.properties.self = item
      return item
    }
    const tuple = (...prefixItems: Record<string, any>[]): Record<string, any> =>
      downgradeSchemaV31ToV30({ type: 'array', prefixItems, items: false }) as Record<string, any>
    const item = cyclic()
    const { items } = tuple(item, item)
    expect(items.properties.self).toBe(items)
    expect(tuple(item, cyclic()).items.anyOf).toHaveLength(2)
  })

  it('resolves only local JSON Pointers, leaving other $refs as written', () => {
    for (const ref of [
      './other.json#/$defs/A',
      'x/$defs/A',
      '#x/$defs/A',
      '#/$defs/%E0%A4%A',
      '#/$defs/constructor',
    ]) {
      expect(
        downgradeSchemaV31ToV30({
          properties: { a: { $ref: ref } },
          $defs: { A: { type: 'string' } },
        }),
      ).toEqual({ properties: { a: { $ref: ref } } })
    }
    const out = convert({
      security: [{ anchor: ['a'], loop: ['b'], missing: ['c'] }],
      components: {
        securitySchemes: {
          anchor: { $ref: '#mtls' },
          loop: { $ref: '#/components/securitySchemes/loop' },
          missing: { $ref: '#/components/securitySchemes/none' },
        },
      },
    })
    expect(out.security).toEqual([{ anchor: ['a'], loop: ['b'], missing: ['c'] }])
    expect(Object.keys(out.components?.securitySchemes ?? {})).toEqual([
      'anchor',
      'loop',
      'missing',
    ])
  })

  it('keeps a security requirement when the document declares no schemes', () => {
    const security = [{ elsewhere: ['read'] }]
    expect(downgradeSpecV31ToV30({ openapi: '3.1.2', info, security }).security).toEqual(security)
  })

  it('treats keys holding undefined as missing when deciding what to drop or loosen', () => {
    expect(
      downgradeSchemaV31ToV30({
        type: 'string',
        anyOf: [{ contentMediaType: 'image/png', description: undefined }],
      }),
    ).toEqual({ type: 'string' })
    expect(
      downgradeSchemaV31ToV30({
        oneOf: [{ type: 'object', propertyNames: { type: 'string', description: undefined } }, {}],
      }),
    ).toEqual({ oneOf: [{ type: 'object' }, {}] })
    expect(downgradeSchemaV31ToV30({ oneOf: [{ type: 'object', if: undefined }, {}] })).toEqual({
      oneOf: [{ type: 'object' }, {}],
    })
    // A map of anything beside another type.
    const map = { type: 'object', additionalProperties: { description: undefined } } as const
    const union = { anyOf: [{ $ref: '#/components/schemas/Map' }, { type: 'boolean' as const }] }
    expect(
      convert({ components: { schemas: { Map: map, Union: union } } }).components?.schemas?.Union,
    ).toHaveProperty('oneOf')
  })

  it('lets no key holding undefined replace one of a nullable schema that it is merged with', () => {
    const pet = { $ref: '#/components/schemas/Pet' }
    const owner = (Owner: OpenAPIV3_1.SchemaObject) =>
      convert({
        components: {
          schemas: {
            Pet: { type: 'object' },
            MaybePet: { anyOf: [pet, { type: 'null' }], description: 'A pet' },
            Owner: { type: 'object', properties: { pet: Owner } },
          },
        },
      }).components?.schemas?.Owner
    const expected = {
      type: 'object',
      properties: {
        pet: {
          description: 'A pet',
          oneOf: [pet, { type: 'boolean', nullable: true, enum: [null] }],
        },
      },
    }
    const maybePet = { $ref: '#/components/schemas/MaybePet' }
    expect(owner({ ...maybePet, anyOf: undefined, description: undefined })).toEqual(expected)
    expect(
      owner({
        allOf: [pet, { type: ['object', 'null'], description: 'A pet' }],
        description: undefined,
      }),
    ).toEqual(expected)
    expect(
      convert({
        components: {
          schemas: {
            Null: { type: 'null' },
            Owner: {
              anyOf: [
                {
                  allOf: [
                    { $ref: '#/components/schemas/Null' },
                    { type: ['null'], items: undefined },
                  ],
                },
                { type: 'string' },
              ],
            },
          },
        },
      }).components?.schemas?.Owner,
    ).toEqual({ type: 'string', nullable: true })
  })

  it('treats keys holding undefined as missing beside a $ref and in its target', () => {
    const schemas = (target: OpenAPIV3_1.SchemaObject, owner: OpenAPIV3_1.SchemaObject) =>
      convert({ components: { schemas: { Target: target, Owner: owner } } }).components?.schemas
    const ref = { $ref: '#/components/schemas/Target' }
    const tagged: OpenAPIV3_1.SchemaObject = {
      oneOf: [{ $ref: '#/components/schemas/A' }],
      discriminator: { propertyName: 'kind' },
    }
    expect(schemas(tagged, { ...ref, description: 'A', items: undefined })?.Owner).toEqual(ref)
    const nullable = { anyOf: [ref, { type: 'null' }] } satisfies OpenAPIV3_1.SchemaObject
    expect(
      schemas({ anyOf: [{ type: 'string' }, { type: 'null' }], items: undefined }, nullable)?.Owner,
    ).toEqual(ref)
    expect(schemas({ type: ['string', 'null'], enum: undefined }, nullable)?.Owner).toEqual(ref)
  })

  it('writes an empty schema for a value that is none, where Kiota, NSwag and oapi-codegen stop', () => {
    const content = (schema: unknown) => ({ 'application/json': { schema } })
    const doc = (none: unknown, text: unknown, list: unknown, oneOf: string) => ({
      paths: {
        '/a': { get: { responses: { 200: { description: 'OK', content: content(none) } } } },
      },
      components: {
        schemas: {
          Empty: none,
          User: { type: 'object', properties: { id: none, name: text, tags: list } },
          List: { type: 'array', items: none },
          // Every value matches the first branch now.
          Either: { [oneOf]: [text, { type: 'string' }] },
        },
      },
    })
    const out = downgradeSpecV31ToV30({
      openapi: '3.1.2',
      info,
      ...doc(null, 'string', ['a'], 'oneOf'),
    } as any)
    expect(out).toEqual({ openapi: '3.0.4', info, ...doc({}, {}, {}, 'anyOf') })
  })

  it('leaves out a key with null that may not be null, where validators and ogen stop', () => {
    const doc = (nothing: object) => ({
      'x-logo': null,
      'paths': {
        '/a': {
          ...nothing,
          get: {
            ...nothing,
            parameters: [
              { name: 'a', in: 'query', schema: { type: 'string', nullable: true, default: null } },
            ],
            responses: { 200: { ...nothing, description: 'OK' } },
          },
        },
      },
      'components': {
        ...nothing,
        schemas: { User: { ...nothing, 'type': 'object', 'example': null, 'x-id': null } },
        examples: { None: { value: null } },
      },
    })
    const nothing = { description: null, properties: null, tags: null, headers: null }
    const out = downgradeSpecV31ToV30({ openapi: '3.1.2', info, ...doc(nothing) } as any)
    expect(out).toEqual({ openapi: '3.0.4', info, ...doc({}) })
  })

  it('writes an empty object for an empty entry, where most code generators stop', () => {
    const doc = (empty: unknown, body: unknown, file: unknown) => ({
      paths: {
        '/a': empty,
        '/b': {
          post: {
            requestBody: { content: { 'application/json': body } },
            responses: { 200: { description: 'OK', content: { 'image/png': file } } },
          },
        },
      },
    })
    const out = downgradeSpecV31ToV30({ openapi: '3.1.2', info, ...doc(null, null, null) } as any)
    const file = { schema: { type: 'string', format: 'binary' } }
    expect(out).toEqual({ openapi: '3.0.4', info, ...doc({}, { schema: {} }, file) })
  })

  it('tolerates malformed input without throwing', () => {
    const doc = {
      'openapi': '3.1.2',
      info,
      'x-none': null,
      'security': 'all',
      'paths': { '/a': { get: { security: [null, 'x'], parameters: 'none', responses: [] } } },
      'components': {
        schemas: {
          S: { properties: 'none', allOf: {}, example: { a: 1, b: undefined } },
          R: { $ref: 1 },
          U: { anyOf: [1, 2] },
          V: { anyOf: [1, { type: 'null' }] },
          W: { anyOf: [{ type: 'string', allOf: 'x' }, { type: 'null' }] },
          N: { anyOf: [null, { const: 'a' }, { const: 'b' }] },
          O: { anyOf: null, oneOf: [{ anyOf: [{ type: 'string' }, {}] }, { type: 'null' }] },
          T: { type: [] },
          P: { anyOf: [{ $ref: '#/x-none/a' }, { type: 'null' }] },
          L: { anyOf: [null, { type: 'array' }] },
        },
        requestBodies: {
          B: { content: { 'text/plain': null, 'image/png': 'none' } },
          C: { content: 'none' },
          D: { content: { 'multipart/form-data': { encoding: { a: null } } } },
        },
      },
    }
    const out = downgradeSpecV31ToV30(doc as any)
    expect(out.security).toBe('all')
    expect(out.paths['/a']?.get).toEqual({
      security: [null, 'x'],
      parameters: 'none',
      responses: [],
    })
    expect(out.components?.schemas).toEqual({
      S: { properties: 'none', allOf: {}, example: { a: 1 } },
      R: {},
      U: {},
      V: {},
      W: { oneOf: [{ type: 'string', allOf: 'x' }, onlyNull] },
      N: { anyOf: [{}, { type: 'string', enum: ['a', 'b'] }] },
      O: { oneOf: [{ anyOf: [{ type: 'string' }, {}] }, onlyNull] },
      T: {},
      P: { anyOf: [{ $ref: '#/x-none/a' }, onlyNull] },
      L: { anyOf: [{}, { type: 'array', items: {} }] },
    })
    expect(out.components?.requestBodies).toEqual({
      B: { content: { 'text/plain': { schema: { type: 'string' } }, 'image/png': 'none' } },
      C: { content: 'none' },
      D: { content: { 'multipart/form-data': { encoding: { a: {} }, schema: {} } } },
    })
  })
})
