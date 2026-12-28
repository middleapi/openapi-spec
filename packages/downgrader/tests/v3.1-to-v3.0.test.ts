import { downgradeSchemaV31ToV30, downgradeSpecV31ToV30 } from '@openapi-spec/downgrader'
import type * as OpenAPIV3_0 from '@openapi-spec/types/v3.0'
import type * as OpenAPIV3_1 from '@openapi-spec/types/v3.1'

import { expectValidDowngrade } from './validate'

const info = { title: 'API', version: '1.0.0' }
const responses = { 200: { description: 'ok' } }
// What `{ type: "null" }` becomes.
const onlyNull = {
  type: 'boolean',
  nullable: true,
  enum: [null],
} satisfies OpenAPIV3_0.SchemaObject

function convert(fields: Omit<OpenAPIV3_1.OpenAPIObject, 'info' | 'openapi'>) {
  return downgradeSpecV31ToV30({ openapi: '3.1.2', info, ...fields })
}

describe('downgradeSpecV31ToV30', () => {
  it('converts a document using every 3.1 feature into a valid 3.0 document', async () => {
    const doc: OpenAPIV3_1.OpenAPIObject = {
      openapi: '3.1.2',
      info: { ...info, summary: 'An API', license: { name: 'MIT', identifier: 'MIT' } },
      jsonSchemaDialect: 'https://spec.openapis.org/oas/3.1/dialect/base',
      security: [{ mtls: [] }, { bearer: [] }],
      paths: {
        '/pets/{id}': { $ref: '#/components/pathItems/Pet', summary: 'A pet' },
        '/pets': {
          post: {
            security: [{ mtls: [] }],
            requestBody: {
              content: {
                'multipart/form-data': {
                  schema: {
                    type: 'object',
                    properties: {
                      photo: { type: 'string', contentMediaType: 'image/png' },
                      tags: {
                        type: 'array',
                        prefixItems: [{ type: 'string' }, { type: 'integer' }],
                        items: false,
                      },
                    },
                  },
                },
              },
            },
            callbacks: { onCreated: { '{$request.body#/url}': { $ref: '#/webhooks/created' } } },
          },
        },
      },
      webhooks: {
        created: {
          post: {
            requestBody: { $ref: '#/components/requestBodies/Pet', summary: 'A pet' },
            responses,
          },
        },
      },
      components: {
        schemas: {
          Pet: {
            type: 'object',
            required: ['id', 'kind'],
            properties: {
              id: { type: 'string', examples: ['p1'] },
              kind: { const: 'pet' },
              name: { type: ['string', 'null'] },
              age: { type: 'integer', exclusiveMinimum: 0 },
              owner: { $ref: '#/components/schemas/Owner', description: 'Who owns it' },
              parent: {
                anyOf: [{ $ref: '#/components/schemas/Pet/$defs/Self' }, { type: 'null' }],
              },
              labels: {
                type: 'object',
                propertyNames: { pattern: '^[a-z]+$' },
                additionalProperties: { type: 'string' },
              },
            },
            $defs: { Self: { type: 'object' } },
          },
          Owner: { type: 'object', properties: { name: { type: 'string' } } },
        },
        parameters: { Id: { in: 'path', name: 'id', required: true, schema: { type: 'string' } } },
        requestBodies: {
          Pet: {
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Pet' } } },
          },
        },
        pathItems: {
          Pet: {
            parameters: [{ $ref: '#/components/parameters/Id', description: 'The pet id' }],
            get: { responses },
          },
        },
        securitySchemes: {
          mtls: { type: 'mutualTLS' },
          bearer: { type: 'http', scheme: 'bearer' },
        },
      },
    }
    await expectValidDowngrade(doc, downgradeSpecV31ToV30, '3.1', '3.0')
  })

  it('sets the version, drops jsonSchemaDialect, and adds the paths 3.0 requires', () => {
    expect(convert({ jsonSchemaDialect: 'https://example.com/dialect' })).toEqual({
      openapi: '3.0.4',
      info,
      paths: {},
    })
  })

  it('moves webhooks to x-webhooks, unless the document has it already', () => {
    const parameter = { name: 'a', in: 'query' }
    const document: any = {
      webhooks: {
        hook: { $ref: '#/components/pathItems/Hook' },
        other: {
          post: {
            parameters: [{ ...parameter, schema: { type: ['string', 'null'] } }],
            responses,
          },
        },
      },
      components: { pathItems: { Hook: { put: { responses } } } },
    }
    const out = {
      openapi: '3.0.4',
      info,
      paths: {},
      components: {},
    }
    expect(convert(document)).toEqual({
      ...out,
      'x-webhooks': {
        hook: { put: { responses } },
        other: {
          post: {
            parameters: [{ ...parameter, schema: { type: 'string', nullable: true } }],
            responses,
          },
        },
      },
    })
    expect(convert({ ...document, 'x-webhooks': { own: {} } })).toEqual({
      ...out,
      'x-webhooks': { own: {} },
    })
  })

  it('drops Info summary and License identifier, and lets the summary stand in for a missing description', () => {
    expect(
      downgradeSpecV31ToV30({
        openapi: '3.1.2',
        info: {
          ...info,
          summary: 's',
          description: 'd',
          license: { name: 'MIT', identifier: 'MIT' },
        },
        paths: {},
      }).info,
    ).toEqual({ ...info, description: 'd', license: { name: 'MIT' } })
    expect(
      downgradeSpecV31ToV30({ openapi: '3.1.2', info: { ...info, summary: 's' }, paths: {} }).info,
    ).toEqual({ ...info, description: 's' })
  })

  it('strips Reference Objects down to $ref', () => {
    const ref = (section: string, notes = {}) => ({ $ref: `#/components/${section}/A`, ...notes })
    // Each kind of object that holds or names one.
    const holders = (notes = {}) => {
      const examples = { a: ref('examples', notes) }
      const headers = { a: ref('headers', notes) }
      const links = { a: ref('links', notes) }
      const content = { 'a/b': { examples, encoding: { a: { headers } } } }
      const parameter = { in: 'query', name: 'a', examples }
      return {
        paths: {
          '/a': {
            parameters: [ref('parameters', notes)],
            post: {
              parameters: [ref('parameters', notes), parameter],
              requestBody: ref('requestBodies', notes),
              responses: {
                200: { description: '', content, headers, links },
                400: ref('responses', notes),
              },
              callbacks: { a: ref('callbacks', notes) },
            },
          },
        },
        components: {
          callbacks: { B: ref('callbacks', notes) },
          examples: { B: ref('examples', notes) },
          headers: { B: ref('headers', notes) },
          links: { B: ref('links', notes) },
          parameters: { B: ref('parameters', notes) },
          requestBodies: { B: ref('requestBodies', notes) },
          responses: { B: ref('responses', notes) },
          securitySchemes: { B: ref('securitySchemes', notes) },
        },
      } as any
    }
    expect(convert(holders({ summary: 's', description: 'd' }))).toStrictEqual({
      openapi: '3.0.4',
      info,
      ...holders(),
    })
  })

  it('converts the callbacks in components', () => {
    const callback = (schema: object) => ({
      '{$url}': { post: { requestBody: { content: { 'a/b': { schema } } }, responses } },
    })
    expect(
      convert({ components: { callbacks: { A: callback({ type: ['string', 'null'] }) } } } as any)
        .components,
    ).toEqual({ callbacks: { A: callback({ type: 'string', nullable: true }) } })
  })

  it('gives an operation of any method without responses a default one', () => {
    const methods = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']
    const pathItem = (operation: object) =>
      Object.fromEntries(methods.map((name) => [name, operation]))
    expect(convert({ paths: { '/a': pathItem({}) } }).paths['/a']).toEqual(
      pathItem({ responses: { default: { description: '' } } }),
    )
  })

  describe('path items', () => {
    it('merges a $ref to components.pathItems into the referencing Path Item, whose own fields win', () => {
      const out = convert({
        paths: {
          '/a': {
            $ref: '#/components/pathItems/A',
            summary: 'own',
            get: { operationId: 'own', responses },
          },
        },
        components: {
          pathItems: {
            A: {
              summary: 'target',
              get: { operationId: 'target', responses },
              post: { responses },
            },
          },
        },
      })
      expect(out.paths['/a']).toEqual({
        summary: 'own',
        get: { operationId: 'own', responses },
        post: { responses },
      })
      expect(out.components).toEqual({})
    })

    it('follows chains of Path Item $refs, including into webhooks and from callbacks', () => {
      const out = convert({
        paths: {
          '/a': {
            post: {
              callbacks: {
                cb: { '{$request.body#/url}': { $ref: '#/components/pathItems/Alias' } },
              },
              responses,
            },
          },
        },
        webhooks: { hook: { put: { responses } } },
        components: { pathItems: { Alias: { $ref: '#/webhooks/hook', get: { responses } } } },
      })
      expect(out.paths['/a']?.post?.callbacks).toEqual({
        cb: { '{$request.body#/url}': { get: { responses }, put: { responses } } },
      })
    })

    it('stops where a Path Item refers back to itself', () => {
      const out = convert({
        paths: { '/a': { $ref: '#/components/pathItems/Loop' } },
        components: {
          pathItems: {
            Loop: {
              post: {
                callbacks: { cb: { '{$url}': { $ref: '#/components/pathItems/Loop' } } },
                responses,
              },
            },
          },
        },
      })
      expect(out.paths['/a']).toEqual({ post: { callbacks: { cb: { '{$url}': {} } }, responses } })
    })

    it('keeps $refs to Path Items that 3.0 keeps, and those that dangle', () => {
      const out = convert({
        paths: {
          '/a': { get: { responses } },
          '/b': { $ref: '#/paths/~1a' },
          '/c': { $ref: '#/components/pathItems/Missing' },
        },
      })
      expect(out.paths['/b']).toEqual({ $ref: '#/paths/~1a' })
      expect(out.paths['/c']).toEqual({ $ref: '#/components/pathItems/Missing' })
    })

    it('inlines other $refs into removed parts', () => {
      const out = convert({
        paths: {
          '/a': { get: { parameters: [{ $ref: '#/webhooks/hook/post/parameters/0' }], responses } },
        },
        webhooks: {
          hook: {
            post: { parameters: [{ in: 'query', name: 'q', schema: { const: 1 } }], responses },
          },
        },
      })
      expect(out.paths['/a']?.get?.parameters).toEqual([
        { in: 'query', name: 'q', schema: { type: 'integer', enum: [1] } },
      ])
    })

    it('inlines a $ref into part of a webhook from inside it, cutting recursion with {}', () => {
      const schema = {
        type: 'object',
        properties: {
          next: { $ref: '#/webhooks/hook/post/requestBody/content/application~1json/schema' },
        },
      } as const
      const out = convert({
        paths: { '/a': { $ref: '#/webhooks/hook' } },
        webhooks: {
          hook: {
            post: { requestBody: { content: { 'application/json': { schema } } }, responses },
          },
        },
      })
      expect(out.paths['/a']?.post?.requestBody).toEqual({
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: { next: { type: 'object', properties: { next: {} } } },
            },
          },
        },
      })
      expect(() => JSON.stringify(out)).not.toThrow()
    })
  })

  describe('extensions', () => {
    it('inlines $refs into an extension, whose content passes through unconverted, as Stoplight bundles into x-ext', () => {
      const ext = {
        tag: { const: 'a' },
        loop: { type: 'object', properties: { next: { $ref: '#/x-ext/loop' } } },
        query: { name: 'q', in: 'query', schema: { type: ['string', 'null'] } },
      }
      const out = convert({
        'paths': { '/a': { get: { parameters: [{ $ref: '#/x-ext/query' }], responses } } },
        'components': {
          'schemas': {
            Tag: { oneOf: [{ $ref: '#/x-ext/tag' }, { type: 'null' }] },
            Loop: { $ref: '#/x-ext/loop' },
            Kind: { $ref: '#/components/x-schemas/Kind' },
          },
          'x-schemas': { Kind: { const: 'b' } },
        },
        'x-ext': ext,
      })
      expect(out.paths['/a']?.get?.parameters).toEqual([
        { name: 'q', in: 'query', schema: { type: 'string', nullable: true } },
      ])
      // A 3.0 reader would ignore `const`, so null would match both branches.
      expect(out.components?.schemas).toEqual({
        Tag: { type: 'string', enum: ['a', null], nullable: true },
        Loop: { type: 'object', properties: { next: {} } },
        Kind: { type: 'string', enum: ['b'] },
      })
      expect(out['x-ext']).toEqual(ext)
    })

    it('inlines $refs into definitions or $defs at the document root, as a document converted from Swagger 2.0 keeps them', () => {
      // Neither is a field of a 3.1 document, so the types reject them.
      const roots = { definitions: { B: { type: ['string', 'null'] } }, $defs: { C: { const: 1 } } }
      const out = convert({
        components: {
          schemas: {
            A: {
              type: 'object',
              properties: { b: { $ref: '#/definitions/B' }, c: { $ref: '#/$defs/C' } },
            },
          },
        },
        ...roots,
      })
      expect(out.components?.schemas).toEqual({
        A: {
          type: 'object',
          properties: { b: { type: 'string', nullable: true }, c: { type: 'integer', enum: [1] } },
        },
      })
    })
  })

  describe('mutual TLS', () => {
    it('drops mutualTLS schemes, and the $refs that resolve to them', () => {
      const out = convert({
        components: {
          securitySchemes: {
            mtls: { type: 'mutualTLS' },
            alias: { $ref: '#/components/securitySchemes/mtls' },
            key: { type: 'apiKey', name: 'k', in: 'header' },
          },
        },
      })
      expect(out.components?.securitySchemes).toEqual({
        key: { type: 'apiKey', name: 'k', in: 'header' },
      })
    })

    it('drops their names from security requirements, which need no security once emptied', () => {
      const out = convert({
        security: [{ mtls: [] }],
        paths: {
          '/a': {
            get: { security: [{ mtls: [], key: [] }, { alias: [] }, {}], responses },
            put: { security: [{ mtls: [] }], responses },
            post: { security: [], responses },
            delete: { security: [{ mtls: [] }, { key: [] }], responses },
          },
        },
        components: {
          securitySchemes: {
            mtls: { type: 'mutualTLS' },
            alias: { $ref: '#/components/securitySchemes/mtls' },
            key: { type: 'apiKey', name: 'k', in: 'header' },
          },
        },
      })
      // 3.0 cannot ask for mutual TLS, so a client that used only it needs nothing.
      expect(out.security).toEqual([{}])
      expect(out.paths['/a']?.get?.security).toEqual([{ key: [] }, {}, {}])
      expect(out.paths['/a']?.put?.security).toEqual([{}])
      expect(out.paths['/a']?.post?.security).toEqual([])
      // A client with mutual TLS alone met it, so the key stays optional.
      expect(out.paths['/a']?.delete?.security).toEqual([{}, { key: [] }])
    })
  })

  it('empties the scopes of apiKey and http requirements, which 3.0 allows only for OAuth2 and OpenID Connect', () => {
    const out = convert({
      security: [{ key: ['tasks.get'], oidc: ['openid'] }],
      paths: {
        '/a': {
          get: {
            security: [{ bearer: ['read:users'] }, { alias: ['x'] }, { oauth: ['write'] }],
            responses,
          },
        },
      },
      components: {
        securitySchemes: {
          key: { type: 'apiKey', name: 'k', in: 'header' },
          bearer: { type: 'http', scheme: 'bearer' },
          alias: { $ref: '#/components/securitySchemes/key' },
          oidc: {
            type: 'openIdConnect',
            openIdConnectUrl: 'https://example.com/.well-known/openid-configuration',
          },
          oauth: {
            type: 'oauth2',
            flows: {
              clientCredentials: { tokenUrl: 'https://example.com/token', scopes: { write: 'w' } },
            },
          },
        },
      },
    })
    expect(out.security).toEqual([{ key: [], oidc: ['openid'] }])
    expect(out.paths['/a']?.get?.security).toEqual([
      { bearer: [] },
      { alias: [] },
      { oauth: ['write'] },
    ])
  })

  it('converts schemas everywhere in the document', () => {
    const schema: OpenAPIV3_1.SchemaObject = { type: ['string', 'null'] }
    const out = convert({
      paths: {
        '/a': {
          parameters: [{ in: 'query', name: 'q', schema }],
          get: {
            requestBody: {
              content: {
                'multipart/form-data': { schema, encoding: { a: { headers: { H: { schema } } } } },
              },
            },
            responses: {
              200: {
                description: 'ok',
                headers: { H: { schema } },
                content: { 'application/json': { schema } },
              },
            },
          },
        },
      },
      components: {
        schemas: { S: schema },
        headers: { H: { schema } },
        parameters: { P: { in: 'query', name: 'p', content: { 'application/json': { schema } } } },
      },
    })
    const expected = { type: 'string', nullable: true }
    const get = out.paths['/a']?.get
    expect(out.paths['/a']?.parameters?.[0]).toMatchObject({ schema: expected })
    expect(get?.requestBody).toMatchObject({
      content: {
        'multipart/form-data': {
          schema: expected,
          encoding: { a: { headers: { H: { schema: expected } } } },
        },
      },
    })
    expect(get?.responses['200']).toMatchObject({
      headers: { H: { schema: expected } },
      content: { 'application/json': { schema: expected } },
    })
    expect(out.components).toMatchObject({
      schemas: { S: expected },
      headers: { H: { schema: expected } },
      parameters: { P: { content: { 'application/json': { schema: expected } } } },
    })
  })

  it('types a body whose schema only names its media type, as TypeSpec writes a file, as a binary string', () => {
    const body = (schema: OpenAPIV3_1.SchemaObject): unknown =>
      downgradeSpecV31ToV30({
        openapi: '3.1.1',
        info: { title: 't', version: '1' },
        components: { requestBodies: { B: { content: { '*/*': { schema } } } } },
      }).components?.requestBodies?.B
    const content = (schema: object): object => ({ content: { '*/*': { schema } } })
    const file = { type: 'string', format: 'binary' }
    expect(body({ contentMediaType: 'image/png' })).toEqual(content(file))
    expect(body({ contentMediaType: 'image/png', description: 'd' })).toEqual(
      content({ ...file, description: 'd' }),
    )
    for (const contentMediaType of ['application/x-ndjson', 'application/json-seq']) {
      expect(body({ contentMediaType })).toEqual(content(file))
    }
    // JSON of any type, and one that may hold more than bytes, keep taking every value.
    for (const contentMediaType of ['Application/JSON', 'application/json-patch+json']) {
      expect(body({ contentMediaType })).toEqual(content({ format: 'binary' }))
    }
    expect(body({ contentMediaType: 'image/png', minimum: 1 })).toEqual(
      content({ format: 'binary', minimum: 1 }),
    )
    expect(body({ minimum: 1 })).toEqual(content({ minimum: 1 }))
  })

  it('types a part of a form that names its media type, as TypeSpec writes a file, as a binary string', () => {
    const file = { type: 'string', format: 'binary' }
    const properties = {
      any: {},
      described: { description: 'd' },
      list: { type: 'array' as const, items: {} },
      nullableList: { type: ['array' as const, 'null' as const], items: {} },
      json: {},
      styled: {},
      exploded: {},
      reserved: {},
      text: { type: 'string' as const },
      number: { default: 1 },
      plain: {},
      lines: {},
    }
    const encoding = {
      any: { contentType: '*/*' },
      lines: { contentType: 'application/jsonl' },
      described: { contentType: 'image/png, image/jpeg' },
      list: { contentType: 'image/png' },
      nullableList: { contentType: 'image/png' },
      json: { contentType: 'application/json' },
      styled: { contentType: '*/*', style: 'form' as const },
      exploded: { contentType: '*/*', explode: true },
      reserved: { contentType: '*/*', allowReserved: true },
      text: { contentType: 'text/plain' },
      number: { contentType: 'text/plain' },
      missing: { contentType: '*/*' },
      plain: { headers: {} },
    }
    const converted = {
      ...properties,
      any: file,
      lines: file,
      described: { ...file, description: 'd' },
      list: { type: 'array', items: file },
      nullableList: { type: 'array', nullable: true, items: file },
    }
    const schemas = { Form: { type: 'object' as const, properties } }
    const ref = { $ref: '#/components/schemas/Form' }
    const requestBodies = (schema: OpenAPIV3_1.SchemaObject | OpenAPIV3_1.ReferenceObject) => ({
      A: {
        content: {
          // The case of a media type does not matter.
          'Multipart/Form-Data': { schema, encoding },
          // Another use of the schema can hold any value.
          'application/json': { schema },
          'application/xml': { schema, encoding },
        },
      },
    })
    const plainForm = {
      type: 'object',
      properties: { ...properties, nullableList: { type: 'array', nullable: true, items: {} } },
    }
    for (const [schema, plain] of [
      [ref, ref],
      [schemas.Form, plainForm],
    ] as const) {
      const out = convert({ components: { requestBodies: requestBodies(schema), schemas } })
      const body = out.components?.requestBodies?.A as OpenAPIV3_0.RequestBodyObject | undefined
      expect(Object.values(body?.content ?? {}).map((mediaType) => mediaType.schema)).toStrictEqual(
        [{ type: 'object', properties: converted }, plain, plain],
      )
      expect(out.components?.schemas).toStrictEqual({ Form: plainForm })
    }

    // None has a part to type.
    const Text = { properties: { any: { type: 'string' as const } } }
    for (const schema of [
      { $ref: '#/components/schemas/Missing' },
      { $ref: '#/components/schemas/Text' },
      { type: 'object' as const },
    ]) {
      const content = {
        'multipart/form-data': { schema, encoding: { any: { contentType: '*/*' } } },
      }
      const components = { requestBodies: { A: { content } }, schemas: { Text } }
      expect(convert({ components }).components).toEqual(components)
    }
  })

  it('types a body whose media type alone says it is a file as a binary string', () => {
    // As the 3.1 specification writes a file.
    const png = {}
    const body = convert({
      components: {
        responses: {
          R: {
            description: 'r',
            content: {
              'image/png': png,
              'application/octet-stream': { schema: {}, example: 'e' },
              'application/pdf': { schema: { description: 'd' } },
              'application/gzip': {},
              'application/zip': {},
              'application/x-tar': {},
              'application/vnd.ms-excel': {},
              'video/*': { schema: true },
              // Not files, or described already.
              'application/json': png,
              'text/plain': {},
              'application/msword': { schema: { type: 'object' } },
              'audio/mpeg': { schema: { $ref: '#/components/schemas/Any' } },
            },
          },
        },
        schemas: { Any: {} },
      },
    }).components?.responses?.R
    const file = { type: 'string', format: 'binary' }
    expect(body).toEqual({
      description: 'r',
      content: {
        'image/png': { schema: file },
        'application/octet-stream': { schema: file, example: 'e' },
        'application/pdf': { schema: { ...file, description: 'd' } },
        'application/gzip': { schema: file },
        'application/zip': { schema: file },
        'application/x-tar': { schema: file },
        'application/vnd.ms-excel': { schema: file },
        'video/*': { schema: file },
        'application/json': {},
        'text/plain': {},
        'application/msword': { schema: { type: 'object' } },
        'audio/mpeg': { schema: { $ref: '#/components/schemas/Any' } },
      },
    })
  })

  it('writes */* as the contentType of an Encoding Object that sets style, explode, or allowReserved in multipart', () => {
    // 3.1 ignores contentType there, also its default, and 3.0 ignores the
    // others instead.
    const encoding = {
      id: { contentType: 'text/plain', explode: true },
      tag: { style: 'spaceDelimited' },
      name: { contentType: 'text/html', style: 'form' },
      note: { style: 'form' },
      key: { contentType: 'application/json', allowReserved: false },
      photo: { contentType: 'image/png', headers: { 'X-Size': { schema: { type: 'integer' } } } },
    } as const
    // A file has the form converted again.
    const schema = { type: 'object', properties: { photo: {} } } as const
    const urlencoded = { schema, encoding: { tag: encoding.tag } }
    const body = convert({
      paths: {
        '/a': {
          post: {
            requestBody: {
              content: {
                'multipart/form-data': { schema, encoding },
                'application/x-www-form-urlencoded': urlencoded,
              },
            },
          },
        },
      },
    }).paths['/a']?.post?.requestBody
    expect(body).toEqual({
      content: {
        'application/x-www-form-urlencoded': urlencoded,
        'multipart/form-data': {
          schema: { type: 'object', properties: { photo: { type: 'string', format: 'binary' } } },
          encoding: {
            id: { contentType: '*/*', explode: true },
            tag: { contentType: '*/*', style: 'spaceDelimited' },
            name: { contentType: '*/*', style: 'form' },
            note: encoding.note,
            key: { contentType: '*/*', allowReserved: false },
            photo: encoding.photo,
          },
        },
      },
    })
  })

  it('converts a path that lacks its slash', () => {
    const responses = {
      200: {
        description: 'OK',
        content: { 'text/plain': { schema: { type: ['string', 'null'] } } },
      },
    }
    const out = convert({ paths: { pets: { get: { responses } } } } as any)
    expect(out.paths).toHaveProperty('pets.get.responses.200.content.text/plain.schema', {
      type: 'string',
      nullable: true,
    })
  })

  it('copies extensions in paths, responses, and callbacks as they are', () => {
    const extension = { $ref: '#/paths/~1a', get: {} }
    const operation = { responses: { 'x-a': extension }, callbacks: { cb: { 'x-a': extension } } }
    const out = convert({ paths: { 'x-a': extension, '/a': { post: operation } } })
    expect(out.paths).toEqual({ 'x-a': extension, '/a': { post: operation } })
  })

  it('leaves the input untouched', () => {
    const doc: OpenAPIV3_1.OpenAPIObject = {
      openapi: '3.1.2',
      info,
      paths: { '/a': { $ref: '#/components/pathItems/A' } },
      components: { pathItems: { A: { get: { responses } } } },
    }
    const before = structuredClone(doc)
    downgradeSpecV31ToV30(doc)
    expect(doc).toEqual(before)
  })
})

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
      expect(key([ref, { type: 'number' }], { type: 'integer' })).toBe('anyOf')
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
    })

    it('writes a map beside another type as a oneOf only where clients compile it', () => {
      const keyFor = (type: 'array' | 'boolean' | 'integer' | 'number' | 'object' | 'string') =>
        Object.keys(
          downgradeSchemaV31ToV30({
            anyOf: [{ type: 'string' }, { type: 'object', additionalProperties: { type } }],
          }),
        )
      expect(keyFor('boolean')).toEqual(['oneOf'])
      expect(keyFor('integer')).toEqual(['oneOf'])
      expect(keyFor('string')).toEqual(['oneOf'])
      expect(keyFor('array')).toEqual(['anyOf'])
      expect(keyFor('number')).toEqual(['anyOf'])
      expect(keyFor('object')).toEqual(['anyOf'])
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
        { anyOf: [{ type: 'integer', minimum: 1 }, { type: 'number' }] },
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
        { anyOf: [{ ...integer, format: 'int64' }, number] },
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
      ).toEqual({ description: 'd', anyOf: [{ anyOf: [a, b] }, onlyNull] })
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
        { type: 'string', allOf: [{ not: { pattern: 'a' } }] },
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
            { type: 'object', allOf: [{ required: ['a'] }] },
            { type: 'null', description: 'n' },
          ],
        }),
      ).toEqual({
        oneOf: [
          { type: 'object', allOf: [{ required: ['a'] }] },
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
      expect(around).toEqual({
        type: 'string',
        enum: ['a', 'b'],
        oneOf: [{ type: 'string', enum: ['a', 'b'] }, onlyNull],
      })
    })

    it('keeps an anyOf with null whose other branch null would not pass, or shares a key', () => {
      const checks = [{ pattern: 'a' }, { pattern: 'b' }]
      // Null matches only the null branch here, so it becomes a oneOf.
      const typed: OpenAPIV3_1.SchemaObject[] = [
        { type: 'object', allOf: [{ required: ['a'] }] },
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
      const pet = (target: OpenAPIV3_1.SchemaObject, branch: OpenAPIV3_1.SchemaObject = ref) =>
        convert({
          components: {
            schemas: {
              Cat: { type: 'object', properties: { meow: { type: 'string' } } },
              Dog: { type: 'object', properties: { bark: { type: 'string' } } },
              Name: { anyOf: [{ type: 'string' }, { type: 'null' }] },
              Pet: target,
              Owner: { anyOf: [branch, { type: 'null' }] },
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
      const overlapping: OpenAPIV3_1.SchemaObject[] = [...mixed, { type: 'string', format: 'uri' }]
      expect(
        downgradeSchemaV31ToV30({ anyOf: [{ anyOf: overlapping }, { type: 'null' }] }),
      ).toEqual({
        oneOf: [{ anyOf: overlapping }, onlyNull],
      })
      // Null can pass a branch.
      const open: OpenAPIV3_1.SchemaObject[] = [{ type: 'object' }, {}]
      expect(downgradeSchemaV31ToV30({ anyOf: [{ anyOf: open }, { type: 'null' }] })).toEqual({
        anyOf: [{ anyOf: open }, onlyNull],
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

  it('types a const with no type after its value', () => {
    expect(downgradeSchemaV31ToV30({ const: true })).toEqual({ type: 'boolean', enum: [true] })
    expect(downgradeSchemaV31ToV30({ const: 'a' })).toEqual({ type: 'string', enum: ['a'] })
    expect(downgradeSchemaV31ToV30({ const: 1 })).toEqual({ type: 'integer', enum: [1] })
    expect(downgradeSchemaV31ToV30({ const: 1.5 })).toEqual({ type: 'number', enum: [1.5] })
    expect(downgradeSchemaV31ToV30({ const: { a: 1 } })).toEqual({
      type: 'object',
      enum: [{ a: 1 }],
    })
    expect(downgradeSchemaV31ToV30({ const: [1] })).toEqual({
      type: 'array',
      enum: [[1]],
      items: {},
    })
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
    // A `$ref` into the union still resolves.
    const doc = convert({
      components: {
        schemas: {
          AB: { anyOf: [{ const: 'a' }, { const: 'b' }] },
          A: { $ref: '#/components/schemas/AB/anyOf/0' },
        },
      },
    })
    expect(doc.components?.schemas?.AB).toEqual({
      anyOf: [
        { type: 'string', enum: ['a'] },
        { type: 'string', enum: ['b'] },
      ],
      type: 'string',
    })
  })

  it('replaces a pair of null and a union that takes null with the union, for Kiota and ogen', () => {
    const onlyNull = { type: 'boolean', nullable: true, enum: [null] }
    const none = { type: 'null' } as const
    const text = { type: 'string' } as const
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
            Texts: { anyOf: [{ anyOf: [text, { ...text, format: 'email' }, none] }, none] },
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
          { ...text, nullable: true },
          { ...text, format: 'email' },
        ],
      },
      Objects: { type: 'object', nullable: true, anyOf: [pet, dog, onlyNull] },
      Unknown: { anyOf: [{ oneOf: [missing, text, onlyNull] }, onlyNull] },
      Twice: { anyOf: [{ oneOf: [pet, dog, onlyNull, onlyNull] }, onlyNull] },
      Typed: { oneOf: [{ type: 'object', anyOf: [pet, dog, onlyNull] }, onlyNull] },
      NoNull: { anyOf: [{ anyOf: [missing, text] }, onlyNull] },
      Third: { anyOf: [{ oneOf: [pet, dog, onlyNull] }, text, onlyNull] },
      Inner: { anyOf: [pet, text, onlyNull] },
      InnerObjects: { anyOf: [{ oneOf: [pet, dog] }, onlyNull] },
      Checked: { anyOf: [{ maxProperties: 1, anyOf: [missing, text, onlyNull] }, onlyNull] },
      Around: { maxProperties: 1, anyOf: [{ anyOf: [missing, text, onlyNull] }, onlyNull] },
    })
  })

  it('keeps a pair of null and a union that a $ref points to or that takes null twice', () => {
    const union: OpenAPIV3_1.SchemaObject = {
      anyOf: [{ type: 'string' }, { type: 'array', items: {} }, { type: 'null' }],
    }
    expect(
      downgradeSpecV31ToV30({
        openapi: '3.1.2',
        info,
        components: {
          schemas: {
            A: { anyOf: [union, { type: 'null' }] },
            B: { $ref: '#/components/schemas/A/anyOf/0' },
          },
        },
      }).components!.schemas!.A,
    ).toEqual({
      anyOf: [{ oneOf: [{ type: 'string' }, { type: 'array', items: {} }, onlyNull] }, onlyNull],
    })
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
            // A `$ref` points into the union.
            Pointed: { anyOf: [{ anyOf: [ref('Pet'), ref('Dog')] }, none] },
            Pointer: { type: 'array', items: ref('Pointed/anyOf/0/anyOf/1') },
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
      Pointed: { anyOf: [{ anyOf: [ref('Pet'), ref('Dog')] }, onlyNull] },
      Pointer: { type: 'array', items: ref('Pointed/anyOf/0/anyOf/1') },
      Checked: { anyOf: [{ anyOf: [ref('Pet'), ref('Dog')], maxProperties: 1 }, onlyNull] },
      Around: { anyOf: [{ anyOf: [ref('Pet'), ref('Dog')] }, onlyNull], maxProperties: 1 },
      InnerPair: { ...typed, anyOf: [ref('Pet'), ref('Dog'), onlyNull] },
      InnerPairs: { anyOf: [ref('Pet'), text, onlyNull] },
      OneOf: { oneOf: [ref('Pet'), ref('Dog'), onlyNull] },
      InnerOneOf: { anyOf: [nested, onlyNull] },
      NotNullable: { anyOf: [ref('Pet'), ref('Dog'), inline] },
      Numbers: { oneOf: [integers, { type: 'number' }] },
      Typed: { type: 'object', anyOf: [ref('Pet'), ref('Dog'), onlyNull] },
      WithText: { anyOf: [ref('Pet'), text, onlyNull] },
      WithLoose: { anyOf: [ref('Pet'), ref('Loose'), onlyNull] },
      WithUnknown: { anyOf: [ref('Pet'), ref('Missing'), onlyNull] },
    })
  })

  it('gives a union of one scalar type that type, as NSwag reads it as an empty class otherwise', () => {
    const email = { type: 'string', format: 'email' } as const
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
        { oneOf: [{ type: 'string', oneOf: [{ type: ['string', 'null'] }, email] }, none] },
        {
          type: 'string',
          nullable: true,
          oneOf: [{ type: 'string', oneOf: [{ type: 'string', nullable: true }, email] }, onlyNull],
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
    const nested = { type: 'string', default: 1, anyOf: [{ type: 'string' }, email] }
    expect(
      downgradeSchemaV31ToV30({ anyOf: [nested, { const: '' }, none] } as OpenAPIV3_1.SchemaObject),
    ).toStrictEqual({
      type: 'string',
      nullable: true,
      anyOf: [
        { type: 'string', nullable: true, anyOf: [{ type: 'string', nullable: true }, email] },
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
    // Equal objects match both branches, which the oneOf rejects.
    const objects = { oneOf: [{ const: { a: 1, b: 2 } }, { const: { b: 2, a: 1 } }] }
    expect(downgradeSchemaV31ToV30({ not: objects })).toEqual({
      not: {
        oneOf: [
          { type: 'object', enum: [{ a: 1, b: 2 }] },
          { type: 'object', enum: [{ b: 2, a: 1 }] },
        ],
      },
    })
    // Also beside literals of other types.
    expect(downgradeSchemaV31ToV30({ not: { oneOf: [...objects.oneOf, { const: 'x' }] } })).toEqual(
      {
        not: {
          oneOf: [
            { type: 'object', enum: [{ a: 1, b: 2 }] },
            { type: 'object', enum: [{ b: 2, a: 1 }] },
            { type: 'string', enum: ['x'] },
          ],
        },
      },
    )
    // Null, which is no object, merges.
    expect(
      downgradeSchemaV31ToV30({ oneOf: [{ type: 'string', enum: ['a', null] }, { const: 'b' }] }),
    ).toEqual({ type: 'string', enum: ['a', null, 'b'] })
    // An anyOf takes it either way.
    expect(downgradeSchemaV31ToV30({ anyOf: objects.oneOf })).toEqual({
      type: 'object',
      enum: [
        { a: 1, b: 2 },
        { b: 2, a: 1 },
      ],
    })
  })

  it('keeps an additionalProperties in a literal branch unless the same properties surround it', () => {
    // In the branch it sees no properties, so it rejects { a: 1 }.
    const closed = { additionalProperties: false } as const
    const literal = (a: number) => ({ type: 'object', enum: [{ a }], ...closed }) as const
    expect(
      downgradeSchemaV31ToV30({
        type: 'object',
        properties: { a: {} },
        ...closed,
        anyOf: [
          { const: { a: 1 }, ...closed },
          { const: { a: 2 }, ...closed },
        ],
      }),
    ).toEqual({
      type: 'object',
      properties: { a: {} },
      ...closed,
      anyOf: [literal(1), literal(2)],
    })
    // Beside the same properties, here none, it repeats the schema around it.
    expect(
      downgradeSchemaV31ToV30({
        type: 'object',
        ...closed,
        anyOf: [
          { const: { a: 1 }, ...closed },
          { const: { a: 2 }, ...closed },
        ],
      }),
    ).toEqual({ type: 'object', ...closed, enum: [{ a: 1 }, { a: 2 }] })
    // Other keywords repeat whatever properties surround them.
    expect(
      downgradeSchemaV31ToV30({
        type: 'object',
        properties: { a: {} },
        description: 'd',
        anyOf: [
          { const: { a: 1 }, description: 'd' },
          { const: { a: 2 }, description: 'd' },
        ],
      }),
    ).toEqual({
      type: 'object',
      properties: { a: {} },
      description: 'd',
      enum: [{ a: 1 }, { a: 2 }],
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
    // Anything else that differs keeps them apart.
    expect(
      items({ type: 'string', pattern: 'a', minLength: 1 }, { type: 'string', pattern: 'b' }),
    ).toEqual({
      anyOf: [
        { type: 'string', pattern: 'a', minLength: 1 },
        { type: 'string', pattern: 'b' },
      ],
      type: 'string',
    })
    const step: OpenAPIV3_1.SchemaObject = { type: 'number', multipleOf: 5 }
    expect(items(step, { type: 'number' })).toEqual({
      anyOf: [step, { type: 'number' }],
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

  it('moves a union of only required beside properties into an allOf', () => {
    const properties = { id: { type: 'string' }, email: { type: 'string' } } as const
    const either = [{ required: ['id'] }, { required: ['email'], title: 'By email' }]
    const one = [
      { required: ['id'], not: { required: ['email'] } },
      { required: ['email'], not: { required: ['id'] } },
    ]
    expect(downgradeSchemaV31ToV30({ type: 'object', properties, anyOf: either })).toEqual({
      type: 'object',
      properties,
      allOf: [{ anyOf: either }],
    })
    expect(
      downgradeSchemaV31ToV30({
        type: 'object',
        properties,
        allOf: [{ required: ['name'] }],
        anyOf: either,
        oneOf: one,
      }),
    ).toEqual({
      type: 'object',
      properties,
      allOf: [{ required: ['name'] }, { anyOf: either }, { oneOf: one }],
    })

    // A branch that says more, or no `properties` beside the union.
    const kept: OpenAPIV3_1.SchemaObject[] = [
      { type: 'object', properties, anyOf: [...either, { minProperties: 2 }] },
      { type: 'object', anyOf: either },
    ]
    for (const schema of kept) {
      expect(downgradeSchemaV31ToV30(schema)).toStrictEqual(schema)
    }

    // A `$ref` into the union still finds it.
    const schemas: Record<string, OpenAPIV3_1.SchemaObject> = {
      User: { type: 'object', properties, anyOf: either },
      ById: { $ref: '#/components/schemas/User/anyOf/0' },
    }
    expect(
      downgradeSpecV31ToV30({ openapi: '3.1.0', info, paths: {}, components: { schemas } })
        .components?.schemas,
    ).toEqual(schemas)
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
    const one: OpenAPIV3_1.SchemaObject = { type: 'string', anyOf: [{ format: 'ipv4' }] }
    expect(downgradeSchemaV31ToV30(one)).toEqual(one)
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
    const others = { anyOf: [string, number, long] }
    expect(downgradeSchemaV31ToV30(others)).toEqual(others)
    const one = { oneOf: [string, number, string] }
    expect(downgradeSchemaV31ToV30(one)).toEqual(one)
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
    // A lone branch stays in the `anyOf` beside keywords that are not annotations.
    expect(downgradeSchemaV31ToV30({ ...file, minLength: 1 })).toEqual({
      anyOf: [binary],
      minLength: 1,
    })
    const described = { type: 'string', description: 'b' } as const
    expect(downgradeSchemaV31ToV30({ anyOf: [described, described], description: 'a' })).toEqual({
      type: 'string',
      description: 'a',
    })
    expect(downgradeSchemaV31ToV30({ anyOf: [described, described], description: 'b' })).toEqual(
      described,
    )
    expect(downgradeSchemaV31ToV30({ anyOf: [null, null] } as never)).toEqual({ anyOf: [null] })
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
    // A `$ref` into the union still resolves.
    expect(
      convert({
        components: {
          schemas: {
            A: { anyOf: [{ type: 'string' }, never] },
            B: { $ref: '#/components/schemas/A/anyOf/0' },
            Outer: { anyOf: [{ minLength: 1, anyOf: [never, { type: 'string' }] }, ref] },
            Inner: { $ref: '#/components/schemas/Outer/anyOf/0/anyOf/1' },
          },
        },
      }).components?.schemas,
    ).toEqual({
      A: { anyOf: [{ type: 'string' }, never] },
      B: { $ref: '#/components/schemas/A/anyOf/0' },
      Outer: { anyOf: [{ minLength: 1, anyOf: [never, { type: 'string' }] }, ref] },
      Inner: { $ref: '#/components/schemas/Outer/anyOf/0/anyOf/1' },
    })
  })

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
                other: { type: 'string', $ref: user },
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
          other: { type: 'string', allOf: [{ $ref: user }] },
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
                other: { ...ref('Identification'), type: 'string' },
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
          other: { type: 'string', allOf: [ref('Identification')] },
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
        User: { type: 'object', properties: { name: { type: 'string' } } },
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
        pair,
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
          // A key 3.0 keeps, and a key of another component type, are not renamed.
          Negated: { not: { type: 'string' } },
          IntoKept: ref('Negated/not'),
          IntoParameter: { $ref: '#/components/parameters/Query/schema' },
        },
        parameters: { Query: { name: 'q', in: 'query', schema: { type: 'string' } } },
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
    expect(out.components?.parameters?.Query).toMatchObject({ schema: { type: 'string' } })
    expect(out.components?.schemas?.IntoKept).toStrictEqual(ref('Negated/not'))
    expect(out.components?.schemas?.IntoParameter).toStrictEqual({
      $ref: '#/components/parameters/Query/schema',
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

  it('keeps meaning an empty enum, which 3.0 forbids, as a schema that rejects every value', () => {
    expect(downgradeSchemaV31ToV30({ type: 'string', enum: [] })).toEqual({
      type: 'string',
      allOf: [{ not: {} }],
    })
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
        downgradeSchemaV31ToV30({ anyOf: [{ minimum: 0 }], oneOf: [{ prefixItems: [true] }, {}] }),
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
      expect(downgradeSchemaV31ToV30({ not: { not: lost } })).toEqual({})
      expect(
        downgradeSchemaV31ToV30({ not: { anyOf: [{ minimum: 0 }], oneOf: [lost, {}] } }),
      ).toEqual({})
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
      // Nor does such a property tell branches apart as a required tag.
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
      // A request without either tag matches both.
      const readOnly = { readOnly: true }
      expect(
        downgradeSchemaV31ToV30({ oneOf: [tagged('a', readOnly), tagged('b', readOnly)] }),
      ).toEqual({ anyOf: [tagged30('a', readOnly), tagged30('b', readOnly)] })
      // A response without either writeOnly tag matches both too.
      const writeOnly = { writeOnly: true }
      expect(
        downgradeSchemaV31ToV30({ oneOf: [tagged('a', writeOnly), tagged('b', writeOnly)] }),
      ).toEqual({ anyOf: [tagged30('a', writeOnly), tagged30('b', writeOnly)] })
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
      ).toEqual({ anyOf: [byRef('A'), byRef('B')] })
      // One required both ways still tells them apart.
      expect(downgradeSchemaV31ToV30({ oneOf: [tagged('a', readOnly), tagged('b')] })).toEqual({
        oneOf: [tagged30('a', readOnly), tagged30('b')],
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
              items: { type: 'array', items: { anyOf: [leaf30, {}] } },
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
      ).toEqual({ anyOf: [{}, { type: 'object' }] })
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

    it('drops a not over a recursive schema whose oneOf in the same place loses something', () => {
      const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
      const lost = { type: 'object' as const, propertyNames: { pattern: '^a' } }
      const Node = { properties: { a: { oneOf: [lost, {}], not: ref('Node') } } }
      expect(convert({ components: { schemas: { Node } } }).components?.schemas).toEqual({
        Node: { properties: { a: { anyOf: [{ type: 'object' }, {}] } } },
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

  it('turns boolean subschemas into objects, except additionalProperties', () => {
    expect(
      downgradeSchemaV31ToV30({
        properties: { any: true, none: false },
        additionalProperties: false,
        not: true,
      }),
    ).toEqual({ properties: { any: {}, none: { not: {} } }, additionalProperties: false, not: {} })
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
      items: { type: 'string' },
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
      anyOf: [{ type: 'string' }, { type: 'constructor' }],
    })
    expect(downgradeSchemaV31ToV30({ type: ['string'] })).toEqual({ type: 'string' })
    expect(downgradeSchemaV31ToV30({ maximum: 5, exclusiveMaximum: 10 })).toEqual({ maximum: 5 })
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
          B: { content: { 'text/plain': null } },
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
      U: { anyOf: [1, 2] },
      V: { anyOf: [1, onlyNull] },
      W: { oneOf: [{ type: 'string', allOf: 'x' }, onlyNull] },
      N: { anyOf: [null, { type: 'string', enum: ['a', 'b'] }] },
      O: { anyOf: null, oneOf: [{ anyOf: [{ type: 'string' }, {}] }, onlyNull] },
      T: {},
      P: { anyOf: [{ $ref: '#/x-none/a' }, onlyNull] },
      L: { anyOf: [null, { type: 'array', items: {} }] },
    })
    expect(out.components?.requestBodies).toEqual({
      B: { content: { 'text/plain': null } },
      C: { content: 'none' },
      D: { content: { 'multipart/form-data': { encoding: { a: null } } } },
    })
  })
})
