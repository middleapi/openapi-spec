import { downgradeSpecV31ToV30 } from '@openapi-spec/downgrader'
import type * as OpenAPIV3_0 from '@openapi-spec/types/v3.0'
import type * as OpenAPIV3_1 from '@openapi-spec/types/v3.1'

import { expectValidDowngrade } from '../validate'
import { convert, info, responses } from './shared'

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
      const parameter = { in: 'query', name: 'a', schema: {}, examples }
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

  it.each([{}, { responses: {} }])('gives any method with %o a default response', (operation) => {
    const methods = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']
    const pathItem = (value: object) => Object.fromEntries(methods.map((name) => [name, value]))
    expect(convert({ paths: { '/a': pathItem(operation) } }).paths['/a']).toEqual(
      pathItem({ responses: { default: { description: '' } } }),
    )
  })

  it('adds the schema and the required that a parameter lacks, where many code generators stop', () => {
    const doc = (missing: object, required: object) => ({
      paths: {
        '/a/{id}': {
          parameters: [{ name: 'id', in: 'path', ...required, schema: { type: 'string' } }],
          get: {
            parameters: [
              { name: 'q', in: 'query', ...missing },
              { name: 'c', in: 'query', content: { 'application/json': { schema: {} } } },
            ],
            responses: { 200: { description: 'OK', headers: { 'X-A': { ...missing } } } },
          },
        },
      },
    })
    const out = downgradeSpecV31ToV30({ openapi: '3.1.2', info, ...doc({}, {}) } as any)
    expect(out).toEqual({
      openapi: '3.0.4',
      info,
      ...doc({ schema: {} }, { required: true }),
    })
  })

  it('adds a schema to a request body without one, which OpenAPI Generator cannot send', () => {
    const convert = (content: object) => {
      const post = { requestBody: { content }, responses: { 200: { description: 'OK', content } } }
      return downgradeSpecV31ToV30({ openapi: '3.1.2', info, paths: { '/a': { post } } } as any)
        .paths['/a']?.post
    }
    const example = { a: 1 }
    const content = {
      'application/json': { example },
      'text/plain': {},
      'text/json': {},
      'text/csv': { schema: {} },
    }
    const post = convert(content)
    expect(post?.requestBody).toEqual({
      content: {
        'application/json': { example, schema: {} },
        'text/plain': { schema: { type: 'string' } },
        'text/json': { schema: {} },
        'text/csv': { schema: {} },
      },
    })
    // A client would read a response that may be empty.
    expect(post?.responses[200]).toEqual({ description: 'OK', content })
  })

  it('reads a $ref to a schema in place of a body or response as one of JSON', () => {
    const ref = (path: string) => ({ $ref: `#/components/${path}` })
    const json = {
      description: '',
      content: { 'application/json': { schema: ref('schemas/Pet') } },
    }
    const out = convert({
      paths: {
        '/': {
          post: {
            requestBody: { ...ref('schemas/Pet'), description: 'A pet' },
            responses: { 200: ref('schemas/Pet'), 404: ref('responses/Pet') },
          },
        },
      },
      components: {
        requestBodies: { Pet: ref('schemas/Pet') },
        responses: { Pet: ref('schemas/Pet') },
        schemas: { Pet: { type: 'object' } },
      },
    })
    expect(out.paths['/']?.post).toStrictEqual({
      requestBody: { ...json, description: 'A pet' },
      responses: { 200: json, 404: ref('responses/Pet') },
    })
    expect(out.components).toStrictEqual({
      requestBodies: { Pet: json },
      responses: { Pet: json },
      schemas: { Pet: { type: 'object' } },
    })
  })

  it('drops a request body whose content is empty or missing, at which OpenAPI Generator stops', () => {
    const post = (requestBody: OpenAPIV3_1.RequestBodyObject) => ({
      '/a': { post: { requestBody, responses } },
    })
    const convertPost = (requestBody: OpenAPIV3_1.RequestBodyObject) =>
      convert({ paths: post(requestBody) }).paths
    for (const none of [{ description: 'None', content: {} }, { description: 'None' }]) {
      expect(convertPost(none as OpenAPIV3_1.RequestBodyObject)).toEqual({
        '/a': { post: { responses } },
      })
    }
    const body = { content: { 'text/plain': { schema: {} } } }
    expect(convertPost(body)).toEqual(post(body))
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
