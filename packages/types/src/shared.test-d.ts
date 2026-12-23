import type * as OpenAPIV3_0 from '@openapi-spec/types/v3.0'
import type * as OpenAPIV3_1 from '@openapi-spec/types/v3.1'
import type * as OpenAPIV3_2 from '@openapi-spec/types/v3.2'

// Values that more than one version accepts.

/** A Reference Object everywhere all versions allow one. */
export const references = {
  callbacks: {
    byRef: { $ref: '#/a' },
    onEvent: {
      '{$url}': {
        parameters: [{ $ref: '#/a' }],
        post: {
          callbacks: { byRef: { $ref: '#/a' } },
          parameters: [{ $ref: '#/a' }],
          requestBody: { $ref: '#/a' },
          responses: { '200': { $ref: '#/a' }, '4XX': { $ref: '#/a' }, 'default': { $ref: '#/a' } },
        },
      },
    },
  },
  examples: { byRef: { $ref: '#/a' } },
  headers: {
    byRef: { $ref: '#/a' },
    inline: { examples: { byRef: { $ref: '#/a' }, inline: { value: 1 } }, schema: { $ref: '#/a' } },
  },
  links: { byRef: { $ref: '#/a' } },
  parameters: {
    byRef: { $ref: '#/a' },
    inline: {
      examples: { byRef: { $ref: '#/a' }, inline: { value: 1 } },
      in: 'query',
      name: 'inline',
      schema: { $ref: '#/a' },
    },
  },
  requestBodies: { byRef: { $ref: '#/a' } },
  responses: {
    byRef: { $ref: '#/a' },
    inline: {
      content: {
        'multipart/form-data': {
          encoding: { file: { headers: { byRef: { $ref: '#/a' } } } },
          examples: { byRef: { $ref: '#/a' } },
          schema: { $ref: '#/a' },
        },
      },
      description: 'OK',
      headers: { byRef: { $ref: '#/a' } },
      links: { byRef: { $ref: '#/a' } },
    },
  },
  schemas: {
    byRef: { $ref: '#/a' },
    inline: {
      additionalProperties: { $ref: '#/a' },
      allOf: [{ $ref: '#/a' }],
      anyOf: [{ $ref: '#/a' }],
      items: { $ref: '#/a' },
      not: { $ref: '#/a' },
      oneOf: [{ $ref: '#/a' }],
      properties: { byRef: { $ref: '#/a' } },
    },
  },
  securitySchemes: { byRef: { $ref: '#/a' } },
} satisfies OpenAPIV3_0.ComponentsObject satisfies OpenAPIV3_1.ComponentsObject satisfies OpenAPIV3_2.ComponentsObject

/** Every keyword of JSON Schema Draft 2020-12. */
export const everyKeyword = {
  $anchor: 'keywords',
  $comment: 'Not a realistic schema.',
  $defs: { any: true },
  $dynamicAnchor: 'node',
  $dynamicRef: '#node',
  $id: 'https://example.com/schemas/keywords',
  $ref: '#/$defs/any',
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $vocabulary: { 'https://json-schema.org/draft/2020-12/vocab/core': true },
  additionalProperties: false,
  allOf: [true],
  anyOf: [true],
  const: 'a',
  contains: true,
  contentEncoding: 'base64',
  contentMediaType: 'application/json',
  contentSchema: { type: 'object' },
  default: 'a',
  dependentRequired: { a: ['b'] },
  dependentSchemas: { a: true },
  deprecated: true,
  description: 'Every keyword',
  else: true,
  enum: ['a'],
  examples: ['a'],
  exclusiveMaximum: 2,
  exclusiveMinimum: 0,
  format: 'uuid',
  if: true,
  items: true,
  maxContains: 1,
  maxItems: 1,
  maxLength: 1,
  maxProperties: 1,
  maximum: 1,
  minContains: 1,
  minItems: 1,
  minLength: 1,
  minProperties: 1,
  minimum: 1,
  multipleOf: 1,
  not: false,
  oneOf: [true],
  pattern: '^a$',
  patternProperties: { '^a': true },
  prefixItems: [true],
  properties: { a: true },
  propertyNames: true,
  readOnly: true,
  required: ['a'],
  then: true,
  title: 'Keywords',
  type: ['string', 'null'],
  unevaluatedItems: true,
  unevaluatedProperties: true,
  uniqueItems: true,
  writeOnly: true,
} satisfies OpenAPIV3_1.SchemaObject satisfies OpenAPIV3_2.SchemaObject

// TypeScript infers this array as `({ apiKey: never[]; oauth?: undefined } | ...)[]`,
// so a Security Requirement Object has to accept `undefined`.
const security = [{ apiKey: [] }, { oauth: ['read:pets'] }]

export const securityFromVariable = [
  { security } satisfies Partial<OpenAPIV3_0.OperationObject>,
  { security } satisfies OpenAPIV3_1.OperationObject,
  { security } satisfies OpenAPIV3_2.OperationObject,
]

// `Object.keys(responses)` gives `string`, so readers index with a number or a cast.
export function readResponse(
  responses:
    | OpenAPIV3_0.ResponsesObject
    | OpenAPIV3_1.ResponsesObject
    | OpenAPIV3_2.ResponsesObject,
  status: number,
) {
  return [responses[status], responses[`${status}`]]
}

// The README's way to type an extension field, which works through any version module.
declare module '@openapi-spec/types/v3.2' {
  interface SpecificationExtensions {
    'x-augmented'?: boolean
  }
  interface SchemaObjectFields {
    'x-augmented'?: boolean
  }
}

export const augmentedExtension = {
  // @ts-expect-error: The extension field is declared as a boolean.
  'x-augmented': 'yes',
} satisfies
  | Partial<OpenAPIV3_0.OperationObject>
  | OpenAPIV3_1.OperationObject
  | OpenAPIV3_2.OperationObject

export const augmentedSchemaExtension = {
  // @ts-expect-error: The schema keyword is declared as a boolean.
  'x-augmented': 'yes',
} satisfies OpenAPIV3_2.SchemaObject

/** A response left out with `undefined`, for example by a condition. */
export const undefinedResponses = {
  '200': undefined,
  '4XX': undefined,
} satisfies OpenAPIV3_0.ResponsesObject satisfies OpenAPIV3_1.ResponsesObject satisfies OpenAPIV3_2.ResponsesObject

export const numericStatusCode = {
  // @ts-expect-error: A numeric status code key is checked like a quoted one.
  200: { descripton: 'misspelled' },
} satisfies OpenAPIV3_0.ResponsesObject | OpenAPIV3_1.ResponsesObject | OpenAPIV3_2.ResponsesObject

export const invalidStatusCodeRange = {
  // @ts-expect-error: Only the 1XX-5XX ranges are allowed as response keys.
  '6XX': { description: 'not a valid range' },
} satisfies OpenAPIV3_0.ResponsesObject | OpenAPIV3_1.ResponsesObject | OpenAPIV3_2.ResponsesObject

/** Each form of Callback Object key: a runtime expression, one in braces, and a path or URL. */
export const callbackKeys = {
  '$url': {},
  '/hook': {},
  '{callbackUrl}': { post: { responses: { 200: { description: 'OK' } } } },
  'x-internal': true,
} satisfies OpenAPIV3_0.CallbackObject satisfies OpenAPIV3_1.CallbackObject satisfies OpenAPIV3_2.CallbackObject

export const callbackKeyIsExpression = {
  // @ts-expect-error: A Callback Object key is a runtime expression or a URL.
  onEvent: {},
} satisfies OpenAPIV3_0.CallbackObject | OpenAPIV3_1.CallbackObject | OpenAPIV3_2.CallbackObject

// Fields that carry data follow the Schema Object's type parameter.
export function readTypedSchema(
  schema:
    | OpenAPIV3_0.SchemaObject<string>
    | Exclude<OpenAPIV3_1.SchemaObject<string>, boolean>
    | Exclude<OpenAPIV3_2.SchemaObject<string>, boolean>,
): [string | undefined, string | undefined, string[] | undefined] {
  return [schema.default, schema.example, schema.enum]
}

export function readTypedConst(
  schema:
    | Exclude<OpenAPIV3_1.SchemaObject<string>, boolean>
    | Exclude<OpenAPIV3_2.SchemaObject<string>, boolean>,
): [string | undefined, string[] | undefined] {
  return [schema.const, schema.examples]
}

// Fields that suggest well-known values accept any string.
export const customFormat = {
  format: 'slug',
} satisfies OpenAPIV3_0.SchemaObject satisfies OpenAPIV3_1.SchemaObject satisfies OpenAPIV3_2.SchemaObject

export const customEncoding = {
  contentEncoding: 'quoted-printable',
} satisfies OpenAPIV3_1.SchemaObject satisfies OpenAPIV3_2.SchemaObject

export const customScheme = {
  scheme: 'digest',
  type: 'http',
} satisfies OpenAPIV3_0.SecuritySchemeObject satisfies OpenAPIV3_1.SecuritySchemeObject satisfies OpenAPIV3_2.SecuritySchemeObject

// The values editors suggest for a field that also accepts any other string.
type Suggested<T> = T extends string ? (string extends T ? never : T) : never
// `Record<never, true>` would accept any object.
type AllSuggested<T> = [Suggested<T>] extends [never] ? never : Record<Suggested<T>, true>

export const suggested = {
  $schemaV31: {
    'https://json-schema.org/draft/2020-12/schema': true,
    'https://spec.openapis.org/oas/3.1/dialect/base': true,
  } satisfies AllSuggested<OpenAPIV3_1.SchemaObjectFields['$schema']> satisfies AllSuggested<
    OpenAPIV3_1.OpenAPIObject['jsonSchemaDialect']
  >,
  $schemaV32: {
    'https://json-schema.org/draft/2020-12/schema': true,
  } satisfies AllSuggested<OpenAPIV3_2.SchemaObjectFields['$schema']> satisfies AllSuggested<
    OpenAPIV3_2.OpenAPIObject['jsonSchemaDialect']
  >,
  contentEncoding: {
    base64: true,
    base64url: true,
  } satisfies AllSuggested<
    OpenAPIV3_1.SchemaObjectFields['contentEncoding']
  > satisfies AllSuggested<OpenAPIV3_2.SchemaObjectFields['contentEncoding']>,
  // The snapshot in `exports.test.ts` lists every format
  format: 'uuid' satisfies Suggested<OpenAPIV3_0.SchemaObject['format']> satisfies Suggested<
    OpenAPIV3_1.SchemaObjectFields['format']
  > satisfies Suggested<OpenAPIV3_2.SchemaObjectFields['format']>,
  kind: {
    audience: true,
    badge: true,
    nav: true,
  } satisfies AllSuggested<OpenAPIV3_2.TagObject['kind']>,
  scheme: {
    basic: true,
    bearer: true,
  } satisfies AllSuggested<OpenAPIV3_0.HttpSecuritySchemeObject['scheme']> satisfies AllSuggested<
    OpenAPIV3_2.HttpSecuritySchemeObject['scheme']
  >,
}

export const pathItem = {
  $ref: '#/a',
  delete: { responses: {} },
  description: 'Every method',
  get: { responses: {} },
  head: { responses: {} },
  options: { responses: {} },
  patch: { responses: {} },
  post: { responses: {} },
  put: { responses: {} },
  servers: [{ url: '/' }],
  trace: { responses: {} },
} satisfies OpenAPIV3_0.PathItemObject satisfies OpenAPIV3_1.PathItemObject satisfies OpenAPIV3_2.PathItemObject

/** An API key can be sent in each of these places. */
export const apiKeys = {
  cookie: { in: 'cookie', name: 'session', type: 'apiKey' },
  header: { in: 'header', name: 'X-Api-Key', type: 'apiKey' },
  query: { in: 'query', name: 'key', type: 'apiKey' },
} satisfies Record<string, OpenAPIV3_0.SecuritySchemeObject> satisfies Record<
  string,
  OpenAPIV3_1.SecuritySchemeObject
> satisfies Record<string, OpenAPIV3_2.SecuritySchemeObject>

/** Less common fields that the example documents leave out. */
export const uncommonFields = {
  examples: { tag: { description: 'A tag', value: 'dog' } },
  headers: {
    total: { example: 3, schema: { type: 'integer' } },
    trace: { content: { 'text/plain': { schema: { type: 'string' } } } },
  },
  links: { copy: { operationId: 'copyPet', requestBody: '$request.body' } },
  parameters: {
    limit: {
      allowEmptyValue: true,
      deprecated: true,
      example: 20,
      in: 'query',
      name: 'limit',
      schema: { type: 'integer' },
    },
  },
  schemas: { id: { oneOf: [{ type: 'integer' }, { type: 'string' }] } },
  securitySchemes: {
    oauth: { description: 'Sign in', flows: {}, type: 'oauth2' },
    oidc: {
      description: 'Sign in',
      openIdConnectUrl: 'https://example.com',
      type: 'openIdConnect',
    },
  },
} satisfies OpenAPIV3_0.ComponentsObject satisfies OpenAPIV3_1.ComponentsObject satisfies OpenAPIV3_2.ComponentsObject
