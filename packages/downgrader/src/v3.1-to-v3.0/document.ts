import type { Context, Convert } from '../shared'
import {
  clone,
  convertObject,
  defineFields,
  DROP,
  finishSummary,
  getRef,
  hasType,
  HTTP_METHODS,
  inline,
  isNotExtension,
  isRecord,
  list,
  map,
  resolve,
  resolvePointer,
} from '../shared'
import { hasOnly, isAnnotatedOnly, isAnnotation } from './keywords'
import { follow } from './nulls'
import { isInlined } from './references'
import {
  convertPlaced,
  convertReference,
  convertSchema,
  convertStandalone,
  JSON_MEDIA_TYPE,
  refOr,
} from './schema'

const convertCallback = map(convertPathItem, isNotExtension)
const convertMediaTypes = map(convertMediaType)

const PARAMETER_FIELDS = defineFields({
  content: convertContent,
  examples: map(convertReference),
  schema: convertSchema,
})

const ENCODING_FIELDS = defineFields({
  headers: map(refOr(convertParameter)),
})

const MEDIA_TYPE_FIELDS = defineFields({
  encoding: map((item, ctx) => convertObject(item, ctx, ENCODING_FIELDS)),
  examples: map(convertReference),
  schema: convertBody,
})

const REQUEST_BODY_FIELDS = defineFields({
  content: (item, ctx) => withSchemas(convertContent(item, ctx)),
})

const RESPONSE_FIELDS = defineFields({
  content: convertContent,
  headers: map(refOr(convertParameter)),
  links: map(convertReference),
})

const OPERATION_FIELDS = defineFields({
  callbacks: map(refOr(convertCallback)),
  parameters: list(refOr(convertParameter)),
  requestBody: convertOperationBody,
  responses: map(partOrRef(convertResponse), isNotExtension, true),
  security: convertSecurity,
})

const PATH_ITEM_FIELDS = defineFields({
  ...Object.fromEntries(HTTP_METHODS.map((method) => [method, convertOperation])),
  parameters: list(refOr(convertParameter)),
})

// For a Path Item whose `$ref` `finishMergedPathItem` replaces.
const MERGED_PATH_ITEM_FIELDS = new Map(PATH_ITEM_FIELDS).set('$ref', DROP)

const COMPONENTS_FIELDS = defineFields({
  callbacks: map(refOr(convertCallback)),
  examples: map(convertReference),
  headers: map(refOr(convertParameter)),
  links: map(convertReference),
  parameters: map(refOr(convertParameter)),
  pathItems: DROP,
  requestBodies: map(partOrRef(convertRequestBody)),
  responses: map(partOrRef(convertResponse)),
  schemas: map(convertStandalone),
  securitySchemes: map((item, ctx) =>
    schemeType(item, ctx) === 'mutualTLS' ? DROP : convertReference(item, ctx),
  ),
})

const LICENSE_FIELDS = defineFields({
  identifier: DROP,
})

const INFO_FIELDS = defineFields({
  license: (item, ctx) => convertObject(item, ctx, LICENSE_FIELDS),
  summary: DROP,
})

const DOCUMENT_FIELDS = defineFields({
  components: (item, ctx) => convertObject(item, ctx, COMPONENTS_FIELDS),
  info: (item, ctx) => convertObject(item, ctx, INFO_FIELDS, finishSummary),
  jsonSchemaDialect: DROP,
  paths: map(convertPathItem, isNotExtension),
  security: convertSecurity,
  webhooks: DROP,
})

// TypeSpec writes a file as a body whose schema only names its media type. Its
// raw bytes are no JSON value that a `type` could reject, and code generators
// read a file only from a string.
function convertBody(value: unknown, ctx: Context): unknown {
  const out = convertPlaced(value, ctx)
  return isRecord(value) &&
    typeof value.contentMediaType === 'string' &&
    !JSON_MEDIA_TYPE.test(value.contentMediaType) &&
    isAnnotatedOnly(value, 'contentMediaType')
    ? { type: 'string', ...(out as object) }
    : out
}

function convertParameter(value: unknown, ctx: Context): unknown {
  return convertObject(value, ctx, PARAMETER_FIELDS, finishParameter)
}

// Both versions require these, but some documents lack them. ogen stops there, and most
// other code generators at a parameter with no schema.
function finishParameter(out: Record<string, unknown>): void {
  if (out.content === undefined) {
    out.schema ??= {}
  }
  if (out.in === 'path') {
    out.required = true
  }
}

function convertMediaType(value: unknown, ctx: Context): unknown {
  return convertObject(value, ctx, MEDIA_TYPE_FIELDS)
}

// 3.1 writes a file as a body with no schema, or an empty one, since its media
// type says enough. OpenAPI Generator leaves out such a body in 3.0, which
// marks a file with a binary string.
function convertContent(value: unknown, ctx: Context): unknown {
  const out = convertMediaTypes(value, ctx)
  if (isRecord(out)) {
    for (const name in out) {
      // Most bodies are JSON.
      if (name !== 'application/json' && Object.hasOwn(out, name)) {
        out[name] = markFile(name, out[name], (value as Record<string, unknown>)[name], ctx)
      }
    }
  }
  return out
}

function markFile(name: string, mediaType: unknown, source: unknown, ctx: Context): unknown {
  if (!isRecord(mediaType)) {
    return mediaType
  }
  if (BINARY_MEDIA_TYPE.test(name)) {
    const { schema = {} } = mediaType
    return isRecord(schema) && isAnnotatedOnly(schema)
      ? { ...mediaType, schema: { type: 'string', format: 'binary', ...schema } }
      : mediaType
  }
  if (!isRecord(mediaType.encoding) || !/^multipart\//i.test(name)) {
    return mediaType
  }
  const form = withFiles(source as Record<string, unknown>, ctx)
  const out = form === undefined ? mediaType : (convertMediaType(form, ctx) as typeof mediaType)
  return { ...out, encoding: anyMediaType(out.encoding, ctx) }
}

// 3.0 ignores `style` and the others in `multipart` instead of `contentType`,
// so such a part takes any type. ogen cannot read `*/*`, so it is only written
// where needed.
const anyMediaType = map((part) =>
  isRecord(part) && ignoresMediaType(part) ? { ...part, contentType: '*/*' } : part,
)

const BINARY_MEDIA_TYPE =
  /^(?:(?:audio|font|image|video)\/|application\/(?:x-)?(?:g?zip|msword|octet-stream|pdf|tar|vnd\.(?:ms-|openxmlformats)))/i

// 3.1 writes a file in a form as an empty schema whose `encoding` names a media
// type, as TypeSpec does. Code generators read a file only from a binary string.
// Returns the form with such strings, or nothing where it has no file. It holds
// what a `$ref` names, since another use of that schema can take any value.
function withFiles(form: Record<string, unknown>, ctx: Context): object | undefined {
  const target = follow(form.schema, ctx)
  if (!isRecord(target) || !isRecord(target.properties)) {
    return undefined
  }
  const properties = { ...target.properties }
  let hasFile = false
  for (const [name, part] of Object.entries(form.encoding as object)) {
    const property = Object.hasOwn(properties, name) ? properties[name] : undefined
    const isList = isRecord(property) && hasType(property.type, 'array')
    const item = isList ? property.items : property
    if (
      isRecord(part) &&
      typeof part.contentType === 'string' &&
      !JSON_MEDIA_TYPE.test(part.contentType) &&
      !ignoresMediaType(part) &&
      isRecord(item) &&
      hasOnly(item, (key) => key !== 'default' && isAnnotation(key))
    ) {
      const file = { ...item, type: 'string', format: 'binary' }
      properties[name] = isList ? { ...property, items: file } : file
      hasFile = true
    }
  }
  return hasFile ? { ...form, schema: { ...target, properties } } : undefined
}

// 3.1 ignores `contentType`, also its default, where `style`, `explode`, or
// `allowReserved` is set. A lone `style: "form"`, as Swashbuckle writes for each
// form field, is the default and says nothing.
function ignoresMediaType(encoding: Record<string, unknown>): boolean {
  return (
    (encoding.style !== undefined &&
      (encoding.style !== 'form' || encoding.contentType !== undefined)) ||
    encoding.explode !== undefined ||
    encoding.allowReserved !== undefined
  )
}

// A body with no schema may be anything. OpenAPI Generator's `typescript-fetch` stops
// at one, and its other clients leave the body out, so it cannot be sent. NSwag does
// not compile a text of any value.
function withSchemas(content: unknown): unknown {
  return isRecord(content)
    ? Object.fromEntries(
        Object.entries(content).map(([name, mediaType]) => {
          const isText = /^text\//i.test(name) && !JSON_MEDIA_TYPE.test(name)
          const any = isText ? { type: 'string' } : {}
          return [
            name,
            isRecord(mediaType) ? { ...mediaType, schema: mediaType.schema ?? any } : mediaType,
          ]
        }),
      )
    : content
}

function convertRequestBody(value: unknown, ctx: Context): unknown {
  return convertObject(value, ctx, REQUEST_BODY_FIELDS)
}

// Many tools stop at a `$ref` to a schema in place of a body or response, by which its
// author means one of JSON.
function partOrRef(convert: Convert): Convert {
  const convertPart = refOr(convert)
  return (value, ctx) => {
    const $ref = getRef(value)
    if (!$ref?.startsWith('#/components/schemas/')) {
      return convertPart(value, ctx)
    }
    const description = (value as Record<string, unknown>).description ?? ''
    return convert({ description, content: { 'application/json': { schema: { $ref } } } }, ctx)
  }
}

const convertBodyOrRef = partOrRef(convertRequestBody)

// Many write an empty or no `content` for no body, at which ogen and OpenAPI Generator stop.
function convertOperationBody(value: unknown, ctx: Context): unknown {
  const out = convertBodyOrRef(value, ctx)
  return isRecord(out) && out.$ref === undefined && Object.keys(out.content ?? {}).length === 0
    ? DROP
    : out
}

function convertResponse(value: unknown, ctx: Context): unknown {
  return convertObject(value, ctx, RESPONSE_FIELDS)
}

// 3.0 requires `responses`, and both versions a response in it. ogen stops at an
// empty one.
function finishOperation(out: Record<string, unknown>): void {
  out.responses ??= { default: { description: '' } }
}

function convertOperation(value: unknown, ctx: Context): unknown {
  return convertObject(value, ctx, OPERATION_FIELDS, finishOperation)
}

// The target's fields fill in for those the referencing Path Item lacks.
function finishMergedPathItem(
  out: Record<string, unknown>,
  pathItem: Record<string, unknown>,
  ctx: Context,
): void {
  const target = inline(pathItem.$ref as string, ctx, convertPathItem)
  if (isRecord(target)) {
    for (const [key, item] of Object.entries(target)) {
      out[key] ??= item
    }
  }
}

function convertPathItem(value: unknown, ctx: Context): unknown {
  const ref = getRef(value)
  return ref !== undefined && !ref.startsWith('#/paths/') && isInlined(ref, ctx)
    ? convertObject(value, ctx, MERGED_PATH_ITEM_FIELDS, finishMergedPathItem)
    : convertObject(value, ctx, PATH_ITEM_FIELDS)
}

function schemeType(scheme: unknown, ctx: Context): unknown {
  const ref = getRef(scheme)
  const target = ref === undefined ? scheme : resolve(ref, ctx)
  return isRecord(target) ? target.type : undefined
}

// 3.0 has no mutual TLS, so security requirements lose the schemes that use
// it. A requirement that used only them becomes empty, which needs no
// security: 3.0 cannot ask for mutual TLS, and removing the requirement would
// reject the clients that met it, or make an operation fall back to the
// document's `security`. 3.0 also allows scopes only for OAuth2 and OpenID
// Connect.
function convertSecurity(value: unknown, ctx: Context): unknown {
  if (!Array.isArray(value)) {
    return clone(value)
  }
  const schemes = resolvePointer('#/components/securitySchemes', ctx)
  const typeOf = (name: string): unknown =>
    isRecord(schemes) && Object.hasOwn(schemes, name) ? schemeType(schemes[name], ctx) : undefined
  return value.map((requirement) => {
    if (!isRecord(requirement)) {
      return clone(requirement)
    }
    const kept = Object.keys(requirement)
      .filter((name) => requirement[name] !== undefined)
      .map((name) => [name, typeOf(name)] as const)
      .filter(([, type]) => type !== 'mutualTLS')
    return Object.fromEntries(
      kept.map(([name, type]) => [
        name,
        type === 'apiKey' || type === 'http' ? [] : clone(requirement[name]),
      ]),
    )
  })
}

function finishDocument(
  out: Record<string, unknown>,
  document: Record<string, unknown>,
  ctx: Context,
): void {
  out.openapi = '3.0.4'
  out.paths ??= {}
  // Documentation tools, such as Redoc, read webhooks from it in 3.0.
  if (document.webhooks !== undefined) {
    out['x-webhooks'] ??= convertWebhooks(document.webhooks, ctx)
  }
}

const convertWebhooks = map(convertPathItem)

export function convertDocument(value: unknown, ctx: Context): unknown {
  return convertObject(value, ctx, DOCUMENT_FIELDS, finishDocument)
}
