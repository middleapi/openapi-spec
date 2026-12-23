import type {
  ComponentsObject,
  MediaTypeObject,
  OpenAPIObject,
  SecuritySchemeObject,
  TagObject,
} from './v3.2'

// Kept so documents written against the earlier 3.2 schema revisions compile.
export const describedMediaType = {
  description: 'Streaming sequence of JSON event representations',
  itemSchema: { $ref: '#/components/schemas/Event' },
} satisfies MediaTypeObject

export const wrongVersion = {
  info: { title: 'API', version: '1.0.0' },
  // @ts-expect-error: The `openapi` version string must be within the 3.2 line.
  openapi: '3.1.2',
  paths: {},
} satisfies OpenAPIObject

/** A Reference Object everywhere 3.2 allows one instead of a Media Type Object. */
export const mediaTypeReferences = {
  headers: {
    trace: { content: { 'text/plain': { $ref: '#/a' } } },
  },
  mediaTypes: { byRef: { $ref: '#/a' } },
  parameters: {
    filter: { content: { 'application/json': { $ref: '#/a' } }, in: 'query', name: 'filter' },
  },
  requestBodies: {
    events: { content: { 'text/event-stream': { $ref: '#/a' } } },
  },
  responses: {
    events: { content: { 'text/event-stream': { $ref: '#/a' } } },
  },
} satisfies ComponentsObject

export const deprecatedSecuritySchemes = [
  { deprecated: true, in: 'header', name: 'X-Api-Key', type: 'apiKey' },
  { deprecated: true, scheme: 'basic', type: 'http' },
  { deprecated: true, type: 'mutualTLS' },
  { deprecated: true, openIdConnectUrl: 'https://example.com', type: 'openIdConnect' },
] satisfies SecuritySchemeObject[]

export const customTagKind = { kind: 'group', name: 'pets' } satisfies TagObject
