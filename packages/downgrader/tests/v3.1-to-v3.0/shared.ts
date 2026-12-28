import { downgradeSpecV31ToV30 } from '@openapi-spec/downgrader'
import type * as OpenAPIV3_0 from '@openapi-spec/types/v3.0'
import type * as OpenAPIV3_1 from '@openapi-spec/types/v3.1'

export const info = { title: 'API', version: '1.0.0' }
export const responses = { 200: { description: 'ok' } }
// What `{ type: "null" }` becomes.
export const onlyNull = {
  type: 'boolean',
  nullable: true,
  enum: [null],
} satisfies OpenAPIV3_0.SchemaObject

export function convert(fields: Omit<OpenAPIV3_1.OpenAPIObject, 'info' | 'openapi'>) {
  return downgradeSpecV31ToV30({ openapi: '3.1.2', info, ...fields })
}
