import type {
  CallbackObject,
  OpenAPIObject,
  ParameterObject,
  ReferenceObject,
  ResponsesObject,
  SchemaObject,
} from './v3.1'

export const webhooksOnly = {
  components: {
    pathItems: {
      petWebhook: {
        post: { responses: { 200: { description: 'OK' } } },
      },
    },
    schemas: {
      Animal: {
        discriminator: {
          'mapping': { pet: 'Pet' },
          'propertyName': 'petType',
          'x-extension': 'allowed in 3.1',
        },
        oneOf: [
          {
            $ref: '#/components/schemas/Pet',
            description: 'sibling keywords allowed',
          },
          { type: 'string' },
        ],
      },
      Pet: {
        '$defs': {
          item: {
            $dynamicAnchor: 'item',
            type: 'string',
          },
        },
        '$id': 'https://example.com/schemas/pet',
        '$schema': 'https://spec.openapis.org/oas/3.1/dialect/base',
        'deprecated': false,
        'example': { id: 1, name: 'Rex' },
        'examples': [{ id: 1, name: 'Rex' }],
        'properties': {
          anything: true,
          avatar: {
            contentEncoding: 'base64',
            contentMediaType: 'image/png',
            type: 'string',
          },
          conditional: {
            else: { required: ['bField'] },
            if: { properties: { kind: { const: 'a' } } },
            then: { required: ['aField'] },
          },
          config: {
            additionalProperties: { type: 'string' },
            dependentRequired: { credit: ['billing'] },
            dependentSchemas: {
              credit: { required: ['billing'] },
            },
            propertyNames: { pattern: '^[a-z]+$' },
            type: 'object',
            unevaluatedProperties: false,
          },
          coordinates: {
            contains: { type: 'number' },
            items: false,
            minContains: 1,
            prefixItems: [{ type: 'number' }, { type: 'number' }],
            type: 'array',
          },
          dynamic: { $dynamicRef: '#item' },
          id: { format: 'int64', type: 'integer' },
          name: { type: 'string' },
          nothing: false,
          nullable: { type: 'null' },
          score: {
            exclusiveMaximum: 10,
            exclusiveMinimum: 0,
            type: 'number',
          },
          status: { const: 'available' },
          tag: { type: ['string', 'null'] },
        },
        'required': ['id', 'name'],
        'type': 'object',
        'unprefixed-extension': { anything: 'goes' },
        'x-prefixed-extension': true,
      },
    },
    securitySchemes: {
      mtls: { description: 'Client certificate', type: 'mutualTLS' },
    },
  },
  info: {
    license: { identifier: 'MIT', name: 'MIT' },
    summary: 'A webhook-only API description',
    title: 'Webhook Example',
    version: '1.0.0',
  },
  jsonSchemaDialect: 'https://spec.openapis.org/oas/3.1/dialect/base',
  openapi: '3.1.2',
  security: [{ mtls: ['admin-role'] }],
  webhooks: {
    newPet: {
      post: {
        requestBody: {
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/Pet' },
            },
          },
          description: 'Information about a new pet',
        },
        responses: {
          200: { description: 'Webhook processed' },
        },
      },
    },
    referenced: { $ref: '#/components/pathItems/petWebhook' },
  },
} satisfies OpenAPIObject

export const referenceOverrides = {
  info: { title: 'API', version: '1.0.0' },
  openapi: '3.1.0',
  paths: {
    '/pets': {
      get: {
        parameters: [
          {
            $ref: '#/components/parameters/limit',
            description: 'Overridden description',
            summary: 'Overridden summary',
          },
        ],
      },
    },
  },
} satisfies OpenAPIObject

export const wrongVersion = {
  info: { title: 'API', version: '1.0.0' },
  // @ts-expect-error: The `openapi` version string must be within the 3.1 line.
  openapi: '3.0.4',
  paths: {},
} satisfies OpenAPIObject

export const booleanSchema = true satisfies SchemaObject

export const numericExclusiveBounds = {
  // @ts-expect-error: `exclusiveMaximum` is a number in OpenAPI 3.1, not a 3.0-style boolean.
  exclusiveMaximum: true,
  type: 'number',
} satisfies SchemaObject

export const typedSchema = {
  const: 'fixed',
  default: 'fixed',
  examples: ['fixed'],
  type: 'string',
} satisfies SchemaObject<string>

export const typedSchemaMismatch = {
  // @ts-expect-error: `examples` entries must match the schema's data type parameter.
  examples: [1],
  type: 'string',
} satisfies SchemaObject<string>

export const noQuerystringLocation = {
  content: {
    'application/x-www-form-urlencoded': { schema: { type: 'object' } },
  },
  // @ts-expect-error: The `querystring` parameter location was added in OpenAPI 3.2.
  in: 'querystring',
  name: 'filter',
} satisfies ParameterObject

export const noCookieStyle = {
  in: 'cookie',
  name: 'session',
  schema: { type: 'string' },
  // @ts-expect-error: The `cookie` parameter style was added in OpenAPI 3.2.
  style: 'cookie',
} satisfies ParameterObject

export const numericStatusCode = {
  // @ts-expect-error: A numeric status code key is checked like a quoted one.
  200: { descripton: 'misspelled' },
} satisfies ResponsesObject

// A value typed as a Reference Object is also a valid Schema Object.
declare const petReference: ReferenceObject

export const referenceAsSchema = {
  items: petReference,
  type: 'array',
} satisfies SchemaObject

export const callbackExtensions = {
  '{callbackUrl}': {},
  '{$request.body#/callbackUrl}': {
    post: { responses: { 200: { description: 'OK' } } },
  },
  'x-internal': true,
} satisfies CallbackObject

export const callbackKeyIsExpression = {
  // @ts-expect-error: A Callback Object key is a runtime expression or a URL.
  onEvent: {},
} satisfies CallbackObject
