import type { OpenAPIObject, ParameterObject, ReferenceObject, SchemaObject } from './v3.1'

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

// A value typed as a Reference Object is also a valid Schema Object.
declare const petReference: ReferenceObject

export const referenceAsSchema = {
  items: petReference,
  type: 'array',
} satisfies SchemaObject
