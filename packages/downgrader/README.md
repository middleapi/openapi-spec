<h1 align="center">OpenAPI Spec</h1>

<div align="center">
  <a href="https://codecov.io/gh/middleapi/openapi-spec">
    <img alt="codecov" src="https://codecov.io/gh/middleapi/openapi-spec/branch/main/graph/badge.svg">
  </a>
  <a href="https://www.npmjs.com/package/@openapi-spec/downgrader">
    <img alt="monthly downloads" src="https://img.shields.io/npm/dm/%40openapi-spec%2Fdowngrader?logo=npm" />
  </a>
  <a href="https://app.codspeed.io/middleapi/openapi-spec?utm_source=badge">
    <img src="https://img.shields.io/endpoint?url=https://codspeed.io/badge.json" alt="CodSpeed" />
  </a>
  <a href="https://github.com/middleapi/openapi-spec/blob/main/LICENSE">
    <img alt="MIT License" src="https://img.shields.io/github/license/middleapi/openapi-spec?logo=open-source-initiative" />
  </a>
  <a href="https://discord.gg/TXEbwRBvQn">
    <img alt="Discord" src="https://img.shields.io/discord/1308966753044398161?color=7389D8&label&logo=discord&logoColor=ffffff" />
  </a>
  <a href="https://deepwiki.com/middleapi/openapi-spec">
    <img alt="Ask DeepWiki" src="https://img.shields.io/badge/Ask-DeepWiki-blue" />
  </a>
</div>

`@openapi-spec/downgrader` downgrades [OpenAPI Specification](https://spec.openapis.org/) documents and Schema Objects one minor version at a time, 3.2 to 3.1 and 3.1 to 3.0, for tools that only support an older version, such as code generators, gateways, and validators. It is how [oRPC](https://orpc.dev) generates 3.1 and 3.0 documents.

An older version cannot say everything, so a downgrade loses detail. With few exceptions, such as a `pattern` that 3.0 reads differently, a converted schema accepts every value that the original accepts, and sometimes more. Each step below lists what it converts and its limitations.

## Usage

```ts
import {
  downgradeSchemaV31ToV30,
  downgradeSchemaV32ToV31,
  downgradeSpecV31ToV30,
  downgradeSpecV32ToV31,
} from '@openapi-spec/downgrader'

const v31 = downgradeSpecV32ToV31(v32Document)
const v30 = downgradeSpecV31ToV30(v31Document)

// There is no direct 3.2 to 3.0 converter on purpose. Compose the steps:
const downgraded = downgradeSpecV31ToV30(downgradeSpecV32ToV31(v32Document))

// Schema Objects convert on their own:
downgradeSchemaV31ToV30({ type: ['string', 'null'] })
// { type: 'string', nullable: true }
```

| Function                  | Input               | Output                                  |
| ------------------------- | ------------------- | --------------------------------------- |
| `downgradeSpecV32ToV31`   | 3.2 `OpenAPIObject` | 3.1 `OpenAPIObject`                     |
| `downgradeSchemaV32ToV31` | 3.2 `SchemaObject`  | 3.1 `SchemaObject`                      |
| `downgradeSpecV31ToV30`   | 3.1 `OpenAPIObject` | 3.0 `OpenAPIObject`                     |
| `downgradeSchemaV31ToV30` | 3.1 `SchemaObject`  | 3.0 `SchemaObject` or `ReferenceObject` |

Each step can also be imported on its own from `@openapi-spec/downgrader/v3.2-to-v3.1` or `@openapi-spec/downgrader/v3.1-to-v3.0`. All types come from [`@openapi-spec/types`](https://github.com/middleapi/openapi-spec/blob/main/packages/types/README.md). A document or schema typed by another library needs a cast, such as `document as OpenAPIObject` or `z.toJSONSchema(user) as SchemaObject`, and so does the output where such a library takes it. If TypeScript refuses the cast, as for the `OpenAPIV3.Document` of `openapi-types`, go through `unknown`: `v30 as unknown as OpenAPIV3.Document`.

The output `openapi` is the latest patch release, `3.1.2` from `downgradeSpecV32ToV31` and `3.0.4` from `downgradeSpecV31ToV30`. Set it afterwards for another patch release, as oRPC does.

The input is never changed, and the output shares no plain objects or arrays with it. Input is read as JSON would see it: an object counts whatever realm it comes from or null prototype it has, as in a document oRPC returns, and a key holding `undefined`, as spreading options often leaves, counts as missing. In most places, so does one holding null where OpenAPI allows none, such as an empty `description:` in YAML, and an empty entry of a map, such as `application/json:`, counts as `{}`, since many tools stop there. Other values, such as a `Date`, are kept as they are.

External `$ref`s are left as written, except in a 3.2 `content` map, where 3.1 allows none and the entry becomes `{}`, which takes any payload. The files they point at are not converted, so bundle a multi-file document into one first.

Extensions pass through unconverted, so a `$ref` into one at the document root, in `components`, or right under a component schema, as Stoplight writes when it bundles files into `x-ext`, is replaced by its converted target.

## 3.2 → 3.1

### Spec (`downgradeSpecV32ToV31`)

Schema Objects inside the document convert as in [Schema](#schema-downgradeschemav32tov31).

| 3.2                                                                                                                                                                                                             | In 3.1                                                                                                  |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| [`$self`][3.2-self]                                                                                                                                                                                             | Removed. 3.1 resolves against the retrieval URL.                                                        |
| [`jsonSchemaDialect`][3.2-json-schema-dialect] naming the 3.2 dialect                                                                                                                                           | The 3.1 dialect.                                                                                        |
| [`components.mediaTypes`][3.2-components-media-types]                                                                                                                                                           | Removed. `$ref`s to them in `content` are replaced by their targets.                                    |
| Server [`name`][3.2-server-name]                                                                                                                                                                                | Removed.                                                                                                |
| Tag [`summary`][3.2-tag-summary], [`parent`][3.2-tag-parent], and [`kind`][3.2-tag-kind]                                                                                                                        | Removed. A summary becomes `x-displayName`, and the `description` when that is missing.                 |
| Path Item [`query`][3.2-path-item-query] and [`additionalOperations`][3.2-path-item-additional-operations]                                                                                                      | Removed. 3.1 has only the eight fixed methods.                                                          |
| [`in: "querystring"`][3.2-parameter-locations] parameters                                                                                                                                                       | Removed, with the `$ref`s to them.                                                                      |
| [`allowReserved`][3.2-parameter-allow-reserved] outside `in: "query"`                                                                                                                                           | Removed. 3.1 applies it only to query parameters.                                                       |
| [`style: "cookie"`][3.2-style-values]                                                                                                                                                                           | Removed, leaving the `form` default.                                                                    |
| A path or cookie value that `style: "cookie"` or `allowReserved` sends as written                                                                                                                               | `{ type: "string" }` for a string, else `{}`: 3.1 percent-decodes it, with `form` or `simple`.          |
| Parameter [`example`][3.2-parameter-example] and [`examples`][3.2-parameter-examples] beside `content`                                                                                                          | Removed. 3.1 allows them only beside `schema`. The media types keep their own examples.                 |
| Parameter `style`, `explode`, and `allowReserved` beside `content`, which neither version allows                                                                                                                | Removed.                                                                                                |
| Media Type [`description`][3.2-schema]                                                                                                                                                                          | Removed.                                                                                                |
| Media Type [`itemSchema`][3.2-media-type-item-schema]                                                                                                                                                           | Alone, `schema: { type: "array", items: … }`. Beside `schema`, which describes the whole body, removed. |
| Media Type [`prefixEncoding`][3.2-media-type-prefix-encoding] and [`itemEncoding`][3.2-media-type-item-encoding], and Encoding Object [`encoding`][3.2-encoding-encoding], `prefixEncoding`, and `itemEncoding` | Removed. 3.1 matches multipart parts only by property name, and does not nest encodings.                |
| Response [`summary`][3.2-response-summary]                                                                                                                                                                      | Removed. It becomes the `description` that 3.1 requires when that is missing.                           |
| Example [`dataValue`][3.2-example-data-value] and [`serializedValue`][3.2-example-serialized-value]                                                                                                             | Removed. Without `value` or `externalValue`, `dataValue`, or else `serializedValue`, fills `value`.     |
| OAuth [`deviceAuthorization`][3.2-oauth-flows-device-authorization] flow                                                                                                                                        | Removed.                                                                                                |
| Security Scheme [`oauth2MetadataUrl`][3.2-security-scheme-oauth2-metadata-url] and [`deprecated`][3.2-security-scheme-deprecated]                                                                               | Removed.                                                                                                |
| [Security requirement][3.2-security-requirement] names that are a URI reference                                                                                                                                 | The component name, or removed when it points outside `components`.                                     |

[3.2-self]: https://spec.openapis.org/oas/v3.2.1.html#oas-self
[3.2-json-schema-dialect]: https://spec.openapis.org/oas/v3.2.1.html#oas-json-schema-dialect
[3.2-components-media-types]: https://spec.openapis.org/oas/v3.2.1.html#components-media-types
[3.2-server-name]: https://spec.openapis.org/oas/v3.2.1.html#server-name
[3.2-tag-summary]: https://spec.openapis.org/oas/v3.2.1.html#tag-summary
[3.2-tag-parent]: https://spec.openapis.org/oas/v3.2.1.html#tag-parent
[3.2-tag-kind]: https://spec.openapis.org/oas/v3.2.1.html#tag-kind
[3.2-path-item-query]: https://spec.openapis.org/oas/v3.2.1.html#path-item-query
[3.2-path-item-additional-operations]: https://spec.openapis.org/oas/v3.2.1.html#path-item-additional-operations
[3.2-parameter-locations]: https://spec.openapis.org/oas/v3.2.1.html#parameter-locations
[3.2-parameter-allow-reserved]: https://spec.openapis.org/oas/v3.2.1.html#parameter-allow-reserved
[3.2-style-values]: https://spec.openapis.org/oas/v3.2.1.html#style-values
[3.2-parameter-example]: https://spec.openapis.org/oas/v3.2.1.html#parameter-example
[3.2-parameter-examples]: https://spec.openapis.org/oas/v3.2.1.html#parameter-examples
[3.2-schema]: https://spec.openapis.org/oas/3.2/schema/2025-09-17
[3.2-media-type-item-schema]: https://spec.openapis.org/oas/v3.2.1.html#media-type-item-schema
[3.2-media-type-prefix-encoding]: https://spec.openapis.org/oas/v3.2.1.html#media-type-prefix-encoding
[3.2-media-type-item-encoding]: https://spec.openapis.org/oas/v3.2.1.html#media-type-item-encoding
[3.2-encoding-encoding]: https://spec.openapis.org/oas/v3.2.1.html#encoding-encoding
[3.2-response-summary]: https://spec.openapis.org/oas/v3.2.1.html#response-summary
[3.2-example-data-value]: https://spec.openapis.org/oas/v3.2.1.html#example-data-value
[3.2-example-serialized-value]: https://spec.openapis.org/oas/v3.2.1.html#example-serialized-value
[3.2-oauth-flows-device-authorization]: https://spec.openapis.org/oas/v3.2.1.html#oauth-flows-device-authorization
[3.2-security-scheme-oauth2-metadata-url]: https://spec.openapis.org/oas/v3.2.1.html#security-scheme-oauth2-metadata-url
[3.2-security-scheme-deprecated]: https://spec.openapis.org/oas/v3.2.1.html#security-scheme-deprecated
[3.2-security-requirement]: https://spec.openapis.org/oas/v3.2.1.html#security-requirement-object

#### Limitations

- **`$ref`s that dangle:** one into a removed part, such as a schema `$ref` into `components.mediaTypes`, or into an `itemSchema` that moves into `schema.items`. Links and discriminator `mapping` values that point at a removed operation do too.
- **`$ref`s by index:** one to a parameter after a removed `querystring` parameter, such as `#/paths/~1a/get/parameters/1/schema`, resolves to the next parameter, or dangles when there is none.
- **`content` `$ref`s that do not resolve**, such as an external one or one through `$self`, become `{}`, which takes any payload.
- **Security schemes in another document** are removed from security requirements, so 3.1 tools can read the operation as needing no credentials for them.
- **`$self`-relative references** pass through unchanged.

### Schema (`downgradeSchemaV32ToV31`)

Both versions build on JSON Schema 2020-12, so everything not listed here passes through.

| 3.2                                                                 | In 3.1                                                                                                                  |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| XML [`nodeType`][3.2-xml-node-type]                                 | `"attribute"` becomes `attribute: true`, and `"element"` on an array becomes `wrapped: true`. Other values are removed. |
| Discriminator [`defaultMapping`][3.2-discriminator-default-mapping] | The whole `discriminator` is removed, since 3.1 has no default for a missing or unmapped value.                         |

[3.2-xml-node-type]: https://spec.openapis.org/oas/v3.2.1.html#xml-node-type
[3.2-discriminator-default-mapping]: https://spec.openapis.org/oas/v3.2.1.html#discriminator-default-mapping

#### Limitations

- A `$schema` naming the 3.2 dialect passes through unchanged.
- Older drafts are not supported. Subschemas under keywords that only draft-07 or 2019-09 define, such as `definitions`, pass through unconverted.

## 3.1 → 3.0

### Spec (`downgradeSpecV31ToV30`)

Schema Objects inside the document convert as in [Schema](#schema-downgradeschemav31tov30).

| 3.1                                                                                                   | In 3.0                                                                                                                                                                        |
| ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`jsonSchemaDialect`][3.1-json-schema-dialect]                                                        | Removed. 3.0 has one fixed schema dialect.                                                                                                                                    |
| [`webhooks`][3.1-webhooks]                                                                            | Moved to `x-webhooks`, which Redoc and other documentation tools read in 3.0. `$ref`s into them are replaced by their targets.                                                |
| [`components.pathItems`][3.1-components-path-items]                                                   | Removed. A Path Item `$ref` to one is merged: the target's fields fill in those the referencing Path Item lacks. Other `$ref`s into them are replaced by their targets.       |
| No [`paths`][3.1-paths], or no or empty Operation [`responses`][3.1-operation-responses]              | Added, as `{}` and as a `default` response, since 3.0 requires them.                                                                                                          |
| Operation `requestBody` with an empty or no `content`                                                 | Removed, since no body is described. ogen and OpenAPI Generator stop at one.                                                                                                  |
| Info [`summary`][3.1-info-summary] and License [`identifier`][3.1-license-identifier]                 | Removed. An Info summary becomes the `description` when that is missing.                                                                                                      |
| Reference Object [`summary`][3.1-reference-summary] and [`description`][3.1-reference-description]    | Removed. A 3.0 Reference Object holds only `$ref`.                                                                                                                            |
| [`mutualTLS`][3.1-security-scheme-type] security schemes                                              | Removed, with the `$ref`s to them and their names in security requirements. A requirement left empty stays and needs no security, since 3.0 cannot ask for mutual TLS at all. |
| [Security requirement][3.1-security-requirement] scopes on `apiKey` and `http` schemes                | `[]`. 3.0 allows scopes only for OAuth2 and OpenID Connect.                                                                                                                   |
| A file body: no schema, or an empty one, under a media type such as `image/png`                       | `schema: { type: "string", format: "binary" }`, as 3.0 writes one.                                                                                                            |
| Any other request body with no schema                                                                 | `schema: {}`, or `{ type: "string" }` for `text/plain` and the like. OpenAPI Generator's clients cannot send a body without one.                                              |
| A `$ref` to a schema in place of a request body or response                                           | A body or response with that schema as `application/json`, which is what authors mean, as many code generators stop there.                                                    |
| A parameter or header with no `schema`, or a path parameter without `required`, which 3.1 forbids too | `schema: {}` and `required: true`, as many code generators stop there.                                                                                                        |
| Encoding Object `contentType` beside `style`, `explode`, or `allowReserved` in `multipart`            | `*/*`. 3.1 ignores it there, also its default, and 3.0 ignores the others instead. A lone `style: form` is left as is.                                                        |

[3.1-json-schema-dialect]: https://spec.openapis.org/oas/v3.1.2.html#oas-json-schema-dialect
[3.1-webhooks]: https://spec.openapis.org/oas/v3.1.2.html#oas-webhooks
[3.1-components-path-items]: https://spec.openapis.org/oas/v3.1.2.html#components-path-items
[3.1-paths]: https://spec.openapis.org/oas/v3.1.2.html#oas-paths
[3.1-operation-responses]: https://spec.openapis.org/oas/v3.1.2.html#operation-responses
[3.1-info-summary]: https://spec.openapis.org/oas/v3.1.2.html#info-summary
[3.1-license-identifier]: https://spec.openapis.org/oas/v3.1.2.html#license-identifier
[3.1-reference-summary]: https://spec.openapis.org/oas/v3.1.2.html#reference-summary
[3.1-reference-description]: https://spec.openapis.org/oas/v3.1.2.html#reference-description
[3.1-security-scheme-type]: https://spec.openapis.org/oas/v3.1.2.html#security-scheme-type
[3.1-security-requirement]: https://spec.openapis.org/oas/v3.1.2.html#security-requirement-object

#### Limitations

- **Repeated targets:** a target that replaces several `$ref`s is the same object at each of them, so a Path Item referenced twice repeats its `operationId`s, and a YAML dump writes an alias, unless js-yaml gets `noRefs: true` or `yaml` gets `aliasDuplicateObjects: false`. Where a target refers back to itself, that inner reference becomes `{}`, or is removed where `{}` is not valid.
- **Left as written:** Links and discriminator `mapping` values that point into a removed part, and Links that name a webhook operation by `operationId`.
- **Files in a form:** an empty schema for a `multipart` part is a file in 3.1, but libraries write a part of any value the same way, so it stays empty. Name the `contentType` of the file in `encoding` to have it become a [binary string](#schema-downgradeschemav31tov30).
- **Mutual TLS:** a requirement that uses only mutual TLS becomes `{}`, so 3.0 tools read its operation as needing no security. One that pairs it with another scheme asks for that scheme alone.
- **`requestBody` on `GET`, `HEAD`, or `DELETE`** stays, although 3.0 tells tools to ignore it there. NSwag, Hey API, OpenAPI Generator, oapi-codegen, and ogen still read it.
- **3.2 fields in a 3.1 document**, such as the `itemSchema` that FastAPI writes for streaming responses, stay as written, with their schemas unconverted. Run `downgradeSpecV32ToV31` on it first.

### Schema (`downgradeSchemaV31ToV30`)

What common Zod schemas become:

| Zod                                         | 3.0                                                                                                       |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `z.string().nullable()`                     | `{ type: "string", nullable: true }`                                                                      |
| `z.enum(["a", "b"]).nullable()`             | `{ type: "string", nullable: true, enum: ["a", "b", null] }`                                              |
| `User.nullable()`, where `User` has an `id` | `{ oneOf: [{ $ref }, { type: "boolean", nullable: true, enum: [null] }] }`                                |
| `User.describe("The owner")`                | `{ description: "The owner", allOf: [{ $ref }] }`                                                         |
| `z.union([z.string(), z.number()])`         | `{ oneOf: [{ type: "string" }, { type: "number" }] }`                                                     |
| `z.number().positive()`                     | `{ type: "number", minimum: 0, exclusiveMinimum: true }`                                                  |
| `z.tuple([z.string(), z.number()])`         | `{ type: "array", minItems: 2, maxItems: 2, items: { oneOf: [{ type: "string" }, { type: "number" }] } }` |

Accepts the default OAS dialect, which adds `discriminator`, `xml`, `externalDocs`, and `example` to JSON Schema 2020-12. Every schema is read as 2020-12, whatever `$schema` or `jsonSchemaDialect` names.

| 3.1                                                                                                            | In 3.0                                                                                                                                                                                                  |
| -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`type`][js-type] with `"null"`                                                                                | `nullable: true` beside the other type. See [Null](#null).                                                                                                                                              |
| [`type`][js-type] with several types                                                                           | An `anyOf` or `oneOf` with one branch per type, which takes the `enum` values of that type. See [Unions](#unions).                                                                                      |
| [`const`][js-const]                                                                                            | An `enum` with that value, and its `type` when the schema has none. A string loses its `format`. An object or list has it for each property or item.                                                    |
| An `enum` of objects                                                                                           | `anyOf` with an object for each, written like such a `const`.                                                                                                                                           |
| [`enum`][js-enum] with no `type`                                                                               | Gains the `type` its values share, and `nullable: true` when it holds null. Values of several types become a union with one `enum` per type.                                                            |
| `type: "number"` with an `enum` or `const` of whole numbers, as Zod writes `z.literal(1)`                      | `type: "integer"`, unless a value does not fit in 32 bits with a sign or there is a `format`. C# and PHP clients cannot read the `"number"`.                                                            |
| [`enum`][js-enum] that repeats a value                                                                         | Lists it once, as some clients do not compile otherwise, unless an extension such as `x-enum-varnames` names each.                                                                                      |
| Empty [`enum`][js-enum], which 3.0 forbids                                                                     | `not: {}`, in an `allOf` beside more than a `type`, which also rejects every value.                                                                                                                     |
| `type: "array"` with an [`enum`][js-enum] that holds no arrays, as many write the values of the items          | Moves into `items`, or is left out if they have an `enum`, a `$ref` or another type. The schema counts as looser.                                                                                       |
| `type: "array"` with a [`$ref`][js-ref] to another `type` or an `allOf` of objects, which matches nothing      | A list whose `items` are the `$ref`, which is what authors mean. The schema counts as looser.                                                                                                           |
| Any other `type` with a `$ref` to another `type`, which matches nothing                                        | The `$ref` without the `type`, if nothing else but annotations stands beside it. The schema counts as looser.                                                                                           |
| Numeric [`exclusiveMinimum`][js-exclusive-minimum] and [`exclusiveMaximum`][js-exclusive-maximum]              | `minimum` and `maximum` with a boolean beside them, unless the schema has a stricter one. For an integer, the next whole number, such as `minimum: 1` for `z.int().positive()`.                         |
| [`default`][js-default] that the `type` or `enum` beside it, or the target of the `$ref`, does not take        | Removed, since 3.0 forbids another type, and several clients do not compile with it.                                                                                                                    |
| [`examples`][js-examples]                                                                                      | The first entry fills `example` when that is missing.                                                                                                                                                   |
| [`prefixItems`][js-prefix-items], or an array of `items` as in draft-07                                        | `items` matching any of the tuple's item schemas, or `{}` when it allows more items of any kind. A tuple closed by `items: false` or `additionalItems: false` gets `maxItems`.                          |
| An array without `items`, or a `required` that is empty or no list                                             | `items: {}`, and no `required`, as 3.0 demands.                                                                                                                                                         |
| `items` beside another `type` than `"array"`, or `properties` beside another than `"object"`                   | Removed, as they say nothing there. OpenAPI Generator would read a list, or write a Python client that cannot be imported.                                                                              |
| [`contentEncoding`][js-content-encoding] and [`contentMediaType`][js-content-media-type]                       | `format: "byte"` for `base64` or `byte`, and `"binary"` for `binary`. A media type alone gives `"binary"` too, but not for a string of `text/*` or JSON, nor beside `contentSchema`, `const` or `enum`. |
| [`$ref`][js-ref] with siblings                                                                                 | `allOf: [{ $ref }]` beside the siblings, which 3.0 would ignore. See [References](#references).                                                                                                         |
| Strings or numbers in an `allOf`, as Zod writes several patterns and `.and()`                                  | One schema. A member with a keyword that is there already stays, and gets the `type`, as code generators ignore one without.                                                                            |
| [`$defs`][js-defs] and `definitions`                                                                           | Removed. Each `$ref` into them is replaced by its converted target.                                                                                                                                     |
| [`discriminator`][3.0-schema-discriminator]                                                                    | Kept over named components. See [References](#references).                                                                                                                                              |
| Boolean subschemas                                                                                             | `{}` for `true` and `{ not: {} }` for `false`, except in `additionalProperties`, which allows booleans and gets `false` for `{ not: {} }` too.                                                          |
| Null, a text or a list in place of a schema, which 3.1 forbids too                                             | `{}`, as Kiota, NSwag and `oapi-codegen` stop at these. The schema counts as looser.                                                                                                                    |
| [`patternProperties`][js-pattern-properties]                                                                   | Removed. `additionalProperties` takes in its value schemas, or is `true` if other names allow anything. For the one `[\s\S]*` or `.*` pattern of a TypeBox record, it becomes that value schema.        |
| [`propertyNames`][js-property-names] that only lists names, as Zod and Valibot write a record keyed by an enum | One property per name, and `additionalProperties: false`, unless other keywords beside it describe properties.                                                                                          |
| [`unevaluatedProperties`][js-unevaluated-properties]                                                           | `additionalProperties` when only `properties` sits beside it, or for `false` a union of objects that name each property in one way, otherwise removed.                                                  |
| [`not`][js-not] over a schema that became looser                                                               | Removed. Negating the looser schema would reject values the original accepts.                                                                                                                           |
| [`oneOf`][js-one-of] with a branch that became looser                                                          | `anyOf`, unless no value that 3.1 accepts can match two branches. See [Unions](#unions).                                                                                                                |
| [`readOnly`][3.0-schema-read-only] and [`writeOnly`][3.0-schema-write-only]                                    | Kept. 3.0 requires such a property only in responses or only in requests, so an object that requires one counts as looser. 3.0 forbids both together, so only `readOnly` stays.                         |
| 3.0 keywords: [`nullable`][3.0-schema-nullable] and boolean exclusive bounds                                   | Kept where they mean in 3.0 what their author meant: beside a `type`, `$ref`, `allOf`, or union, where the schema counts as looser, and beside a numeric bound. Otherwise removed.                      |
| Keywords that 3.0 does not define                                                                              | `x-` extensions of the same name. An existing extension of that name wins. One that holds a `$ref` to a part this step replaces is left out, since the `$ref` could dangle.                             |

These keywords are removed: [`$schema`][js-schema], [`$vocabulary`][js-vocabulary], [`$id`][js-id], [`$anchor`][js-anchor], [`$dynamicRef`, `$dynamicAnchor`][js-dynamic], [`$comment`][js-comment], [`contentSchema`][js-content-schema], [`if`][js-if], [`then`][js-then], [`else`][js-else], [`dependentSchemas`][js-dependent-schemas], [`dependentRequired`][js-dependent-required], [`contains`][js-contains], [`minContains`][js-min-contains], [`maxContains`][js-max-contains], [`unevaluatedItems`][js-unevaluated-items], and any other [`propertyNames`][js-property-names]. An `allOf` member that this leaves empty goes too.

#### Null

3.0 has no `"null"` type, and allows `nullable` only beside a single `type`. So null alone, as `type: "null"` or `const: null`, becomes `{ type: "boolean", nullable: true, enum: [null] }`. A property, component, array item, or map value that is only null has `not: { enum: [true, false] }` in place of the `enum`, which matches the same, and gains `example: null` when it has no example. In a union, a `$ref` to such a component becomes null itself.

An [`anyOf`][js-any-of] or [`oneOf`][js-one-of] of null and one other branch, as most libraries write a nullable value, depends on that branch:

| Other branch                                                       | In 3.0                                                                       |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| Has a single `type`                                                | That branch with `nullable: true`, and null in its `enum` when it has one.   |
| Accepts every value, such as `{}`                                  | The union is removed, and the branch's annotations stay.                     |
| A `$ref` to a schema that already admits null                      | The `$ref`, or an `allOf` of it beside annotations.                          |
| Anything else, such as a `$ref`, an `allOf` of objects, or a union | Both branches stay, as a `oneOf` when the other one is known to reject null. |

- Both branches also stay when the schema around the pair has a `type` that the other branch has too, or another keyword with a different value. An `enum` there needs no such `type`, as Pydantic writes one that is given for an `Optional[str]`, so the branches merge. An annotation there, such as a `description`, replaces the branch's own.
- An `anyOf` does not become a `oneOf` where [NSwag](https://github.com/middleapi/openapi-spec/blob/main/packages/downgrader/TOOLS.md#nswag) would write a type it never defines: over a `$ref` to a `oneOf` of objects, and in a schema that a `$ref` points to, unless it is a union of simple types, such as a named `z.union([z.string(), z.number()])`. A `oneOf` of null and a `$ref` to a `oneOf` of objects, as utoipa writes an optional Rust enum, becomes an `anyOf` for the same reason.
- An `anyOf` in a pair that stays an `anyOf` joins it, unless there is a `default`: `z.union([z.array(A), z.array(B)]).nullable()` becomes one `anyOf` of both arrays and null. Kiota reads only null from a union inside another, but OpenAPI Generator's `java` and `go` clients do not compile one with a `default`.
- A description beside the `$ref` of a pair moves around the pair. A `title`, `description`, `example`, or extension of the null branch is dropped when the branches merge.
- A nullable `type` that only repeats those of the pair beside it is removed.

Some libraries mean to allow null, an integer, or a date, but write a schema that rejects it. These are read as meant:

- `type: "null"` or `nullable: true` beside a `$ref`, an `allOf`, or a union, as Swashbuckle, tsoa, and OpenAI write a nullable one.
- An `allOf` of a `$ref` and then `{ type: ["object", "null"] }`, as Hono's Zod OpenAPI writes a nullable reference. With more keywords beside the `type`, as for `User.extend({ ... }).nullable()`, the `allOf` stays, and its `type` and `nullable` are repeated beside it.
- An `allOf` that ends with `{ type: "null" }`, as swagger-php writes a nullable one.
- A nullable `enum` without null, such as `{ type: ["string", "null"], enum: ["a"] }`. It gains the null that its `type` names.
- A `oneOf` of null and a schema that admits null, as ASP.NET writes a `JsonNode?` or a nullable enum of strings. Both match null, so it becomes an `anyOf`.
- A `oneOf` of a type and the same type with a `format`, as Litestar writes `str | datetime`, of a type twice, as for `bytes | str`, or of `"integer"` and `"number"`, also with null in their `type`. Both match the date, the string, or the integer, so it becomes the one type. It stays if a branch is a file, or has a description or other keywords.

#### Unions

Code generators read a small union better than a large one, and a `oneOf` better than an `anyOf`. So a union is simplified where it keeps accepting the same values. The comments in the [source](https://github.com/middleapi/openapi-spec/tree/main/packages/downgrader/src/v3.1-to-v3.0) say which generator needs what.

Common unions, with `Pet` for a `$ref` to it and `null` for `{ type: "boolean", nullable: true, enum: [null] }`:

| Zod                                         | In 3.0                                                        |
| ------------------------------------------- | ------------------------------------------------------------- |
| `z.union([z.literal("a"), z.literal("b")])` | `{ type: "string", enum: ["a", "b"] }`                        |
| `z.union([z.string(), z.number()])`         | `{ oneOf: [{ type: "string" }, { type: "number" }] }`         |
| `z.union([Pet, z.string()])`                | `{ oneOf: [Pet, { type: "string" }] }`                        |
| `z.union([Pet, Org])`                       | `{ anyOf: [Pet, Org] }`                                       |
| `z.union([Pet, Org]).nullable()`            | `{ anyOf: [Pet, Org, null], type: "object", nullable: true }` |
| `z.discriminatedUnion("type", [Cat, Dog])`  | `{ oneOf: [Cat, Dog] }`                                       |

Unions that become another schema:

- Literals of one type become one `enum`. Beside other branches, there is one `enum` per type.
- So do literals and enums of one type with annotations, as Discord documents an enum, but not beside other branches. A `description` moves to `x-enum-descriptions`, once for each value, and the titles to `x-enum-varnames`. Titles that cannot name a value in code, such as `Very low`, stand in for missing descriptions. Other annotations, such as `default` and `deprecated`, are removed.
- An empty union, as Discord writes an enum with no known values, is removed. 3.1 forbids it.
- A union of one branch, or an `allOf` of one schema, gives way to that schema when only annotations, a `type` or `format` that it lacks, or keywords that it repeats sit beside it. Limits that it lacks join it too, such as `{ oneOf: [{ type: "string" }], maxLength: 5 }`, which Litestar writes for an optional field. An annotation beside it wins. A `$ref` stays in an `allOf`.
- A union that accepts any value is removed, such as one of all six types or `z.json()`. So is one with a branch that held only `contentMediaType`, or whose branches all hold only `format`, as Zod 3 writes an IP address.

Its branches:

- One that matches nothing, such as the `{ not: {} }` that Zod writes for `undefined`, is dropped, unless no other is left.
- One for any value beside an object in an `anyOf` gets an empty `description`, and null a branch of its own, so `z.union([Pet, z.unknown()])` becomes `{ anyOf: [Pet, { description: "" }, null] }`. OpenAPI Generator skips one without a description, and most of its clients then take only a `Pet` or null.
- Equal ones in an `anyOf` are kept once, unless they hold other schemas or a list, or are apart and hold more than a `type` or a `$ref`.
- One in an `anyOf` that only limits a type goes when the plain type stands beside it, such as the date in `z.union([z.string(), z.iso.datetime()])` or the `"integer"` beside a `"number"`. The plain one takes all its values, and many code generators cannot read a union of one type. An `enum`, a file, and one with a description stay.
- An `anyOf` in another, as for `a.or(b).or(c)`, gives way to its own branches, unless it adds other keywords. So does a `oneOf` in any union, as Zod writes a `z.discriminatedUnion()`, if no value matches two of its branches. A `type` list or a nullable `$ref` counts as the union it becomes. Kiota skips a union in another, and OpenAPI Generator's TypeScript client does not compile a `oneOf` in another.
- Null gets one branch of its own in an `anyOf`, as for `a.nullable().or(b)`. It goes last, since some tools take the first branch as the example or the type.
- Those of a `type` list take the keywords that belong to their type, such as `items` for `"array"` and `pattern` for `"string"`. `format` stays beside them, and one such as `int64` is also written in the number branch.
- Those that hold only `pattern`, `format`, or bounds beside a scalar `type`, as in `{ type: "string", oneOf: [{ format: "ipv4" }, { format: "ipv6" }] }`, get that `type`.
- Item schemas of a tuple that differ only in annotations, limits, or the kind of number or string become one schema with the widest limits, as for `z.tuple([z.int(), z.number()])`, a list of `number`, or `z.tuple([z.uuid(), z.iso.date()])`, a list of `string`. Many code generators write an empty class for a union of them.

The union as a whole:

- An `anyOf` whose branches each have their own `type` becomes a `oneOf`, since no value matches two of them. OpenAPI Generator reads `z.union([Pet, z.string()])` as only `Pet` otherwise.
  - A union nested in one of its branches joins it. So do the branches of a named union that a branch points to, if no value matches two of them.
  - In a named one, a string, number, or boolean goes first, before an object, array, or enum.
  - A `$ref` to a named one, or to such a `oneOf` in the input, becomes a copy of it where it has a description, or where it may be null in an array or map.
  - A plain `{ type: "object" }` written inline may get `additionalProperties: true`, which means the same.
  - The `anyOf` stays with an `"integer"` beside a `"number"` with other keywords, and with any other object that names no properties. It also stays where [NSwag](https://github.com/middleapi/openapi-spec/blob/main/packages/downgrader/TOOLS.md#nswag) or OpenAPI Generator would write code that does not compile, such as a named one of only objects, arrays, and enums, or one of an object and a date.
- A `oneOf` also takes in the branches of a named `oneOf` in it, if no value matches two of them.
- One of only strings, only numbers, or only booleans gets that `type`, which is `"number"` for integers beside other numbers. With null in it, it also gets `nullable: true`, on one of its branches as well. One with a file does not. The type of a `$ref` counts only in an `anyOf` with a branch that lists no values, as for `Color.or(z.string())`.
- A nullable `anyOf` of only objects gets `type: "object"` and `nullable: true`.
- A union in another with only null, as Zod writes `z.union([Cat, Dog]).nullable()`, becomes one with it, where each branch has its own `type`, or where it is an `anyOf` of only objects or one that a `$ref` points to. If it takes null already, it takes the place of both.
- One of only objects that is joined with an object, as in `allOf: [Base, { oneOf: [A, B] }]`, which Zod writes for `Base.and(z.union([A, B]))`, or that stands beside the `properties` of one, becomes a union of joined objects, which means the same: `oneOf: [{ allOf: [Base, A] }, { allOf: [Base, B] }]`. Most of OpenAPI Generator's clients read no value of the former. A branch that repeats all of `Base` stays as it is.
  - So does one with a union that a `$ref` names, whose branches are copied. A `discriminator` stays only where no `$ref` branch is joined.
  - A `oneOf` in the `allOf` of a schema that a `$ref` points to becomes an `anyOf`, which NSwag compiles. It then also takes a value that two branches match, so it is not joined inside a `not`, or inside a `oneOf` whose branches can match the same value, which would then reject more.
  - Not joined is a union whose branches only narrow properties of `Base`, or extend the schema themselves, as in inheritance.
- One that only tells which `properties` are required, as in `{ properties, anyOf: [{ required: ["id"] }, { required: ["email"] }] }`, becomes a `not` that means the same: `{ properties, not: { allOf: [{ not: { required: ["id"] } }, { not: { required: ["email"] } }] } }`. For a `oneOf`, it also rules out each pair of branches. Code generators read the plain object then. Otherwise, OpenAPI Generator's Python and Kotlin clients lose the properties, and ogen writes no client. Documentation pages no longer show the choice, so give them the 3.1 document.
  - A property that every branch requires, as `id` in `anyOf: [{ required: ["id", "email"] }, { required: ["id", "age"] }]`, moves to the object's own `required`, so that code generators do not type it as optional. If the branches say no more, no `not` is left.
  - So does one in the object's `allOf`, and one whose branches also repeat the object's `type` or `properties`, as grpc-gateway writes the `oneof` of a message.
  - If the object has `type: "object"` and `additionalProperties: false`, it first takes in the properties that only the union names, also one in its `allOf`, as protoc-gen-connect-openapi writes a `oneof`: `{ properties: { limit }, additionalProperties: false, oneOf: [{ properties: { id }, required: ["id"] }, …] }` gets `properties: { limit, id, … }`. 3.1 rejects every value with an `id` there, so 3.0 accepts more, as meant.
  - So does one with `unevaluatedProperties: false`, as newer versions of it write, which then becomes `additionalProperties: false`. Each part may only tell which properties there are and which are required, and tell the same about one. So `{ type: "object", allOf: [{ properties: { limit } }, { oneOf: [A, B, { not: { anyOf: [{ required: ["a"] }, { required: ["b"] }] } }] }], unevaluatedProperties: false }` becomes `{ type: "object", properties: { limit, a, b }, additionalProperties: false, not: { required: ["a", "b"] } }`. Most of OpenAPI Generator's clients read no value of the former.

A `oneOf` with a branch that became looser turns into an `anyOf`, since a value could now match two branches. The `oneOf` stays when no value that 3.1 accepts can match two: when the branches have different types, or are objects that require a property, `readOnly` or not, with their own `const` or `enum` values, as in a tagged union, or a property that the others forbid with `additionalProperties: false`, as schemars writes a Rust enum.

#### References

Which schema a `$ref` finds:

- A `$ref` into `items`, `additionalProperties`, a keyword 3.0 removes, such as `prefixItems` or `if`, a key that no keyword names right under a component or `schema`, `properties` beside another `type` than `"object"`, or the union or `allOf` of a schema with `nullable: true` is replaced by its converted target, since the conversion can move or remove what it points at. So is a schema's `$ref` into a shared parameter, body or response, such as `#/components/parameters/Limit/schema`, where OpenAPI Generator stops. One inside its own target stays. One to a whole response, body or parameter finds no schema, so it is replaced by one of any value, since many clients do not compile with it.
- A `$ref` to the `$id` of a schema around it, of one in the `$defs` around it, or of a component, as TypeBox writes a recursive schema, becomes a JSON Pointer to that schema.
- A `$ref` to an `$anchor`, as `#name` or after the `$id` of the schema around it, as Swagger's 3.1 petstore writes one, becomes a JSON Pointer to the schema that holds it, or is replaced by it when that is a part of a component. `#name` stays when several schemas have that `$anchor`.
- A `$ref` such as `#` or `#/$defs/Pet` in a schema with an `$id` is read from that schema.
- Elsewhere in a document, `$ref: "#"` is read from the component or `schema` around it, and a `$ref` such as `#/$defs/Pet` that finds nothing in the document from the schema around it that has those `$defs`, as when the output of `z.toJSONSchema` or Pydantic is put into a document as it is.
- A `$recursiveRef: "#"` in a component or an inline `schema` with `$recursiveAnchor: true`, as OpenAI writes its compound filter, becomes a `$ref` to that schema. 2020-12 no longer has these keywords, but Ajv still follows them, and generators would otherwise miss the type.
- Where a target being copied in refers back to itself, the inner `$ref` becomes `{}`.

A `$ref` with something beside it:

- A `$ref` with only annotations beside it, such as `description`, `default`, or `readOnly`, loses them and stays bare when it is one of several branches of a union, or points to a schema with a `discriminator`, since 3.0 maps a discriminator only to bare `$ref`s. So does an array item or map value that points to an array or map, as in `z.array(Tags.describe("a"))`, since OpenAPI Generator loses its item type otherwise.
- Annotations and limits in an `allOf`, as in `allOf: [{ $ref }, { maxLength: 9 }]`, move beside it, unless one is there already. So does the description of a `$ref` in it.
- Keywords beside a `$ref` that only repeat its target are removed when nothing but annotations is left, such as the whole copy that Zod writes for a schema with an `id` described twice.
- A component that only adds annotations or narrower limits to a `$ref`, such as a described id that is another id or a named `Name.max(5)`, becomes a copy of that component if it is a string, number, boolean, or array without an `enum`. OpenAPI Generator types it as anything otherwise.
- A property, array item, map value, or body that is a `$ref` to a component that is only a nullable `$ref`, as Zod names one in a recursive schema, becomes that nullable `$ref`. The component stays.

Discriminators:

- A `discriminator` without a `mapping` gets one when each branch is a `$ref` to a component that holds the tag to string values of its own, since a tag otherwise names its schema. Where none can be written, as when two branches share a tag, the `discriminator` is removed, unless its tags name their schemas.
- A `mapping` to the plain name of a schema component, such as `Cat`, becomes one to `#/components/schemas/Cat`, as tools stop at a name.
- A `discriminator` is removed when its union's `$ref`s are replaced, such as ones into `$defs`, or a branch is not a bare `$ref`, since it picks only among named components. A schema with its own `properties` keeps it for the schemas that extend it. It is also removed beside a `$ref` or a `type` list with no union, where it does nothing.

[js-type]: https://json-schema.org/draft/2020-12/json-schema-validation#name-type
[js-const]: https://json-schema.org/draft/2020-12/json-schema-validation#name-const
[js-exclusive-minimum]: https://json-schema.org/draft/2020-12/json-schema-validation#name-exclusiveminimum
[js-exclusive-maximum]: https://json-schema.org/draft/2020-12/json-schema-validation#name-exclusivemaximum
[js-default]: https://json-schema.org/draft/2020-12/json-schema-validation#name-default
[js-examples]: https://json-schema.org/draft/2020-12/json-schema-validation#name-examples
[js-prefix-items]: https://json-schema.org/draft/2020-12/json-schema-core#name-prefixitems
[js-content-encoding]: https://json-schema.org/draft/2020-12/json-schema-validation#name-contentencoding
[js-content-media-type]: https://json-schema.org/draft/2020-12/json-schema-validation#name-contentmediatype
[js-any-of]: https://json-schema.org/draft/2020-12/json-schema-core#name-anyof
[js-ref]: https://json-schema.org/draft/2020-12/json-schema-core#name-direct-references-with-ref
[js-defs]: https://json-schema.org/draft/2020-12/json-schema-core#name-schema-re-use-with-defs
[js-pattern-properties]: https://json-schema.org/draft/2020-12/json-schema-core#name-patternproperties
[js-schema]: https://json-schema.org/draft/2020-12/json-schema-core#name-the-schema-keyword
[js-vocabulary]: https://json-schema.org/draft/2020-12/json-schema-core#name-the-vocabulary-keyword
[js-id]: https://json-schema.org/draft/2020-12/json-schema-core#name-the-id-keyword
[js-anchor]: https://json-schema.org/draft/2020-12/json-schema-core#name-defining-location-independe
[js-dynamic]: https://json-schema.org/draft/2020-12/json-schema-core#name-dynamic-references-with-dyn
[js-comment]: https://json-schema.org/draft/2020-12/json-schema-core#name-comments-with-comment
[js-content-schema]: https://json-schema.org/draft/2020-12/json-schema-validation#name-contentschema
[js-if]: https://json-schema.org/draft/2020-12/json-schema-core#name-if
[js-then]: https://json-schema.org/draft/2020-12/json-schema-core#name-then
[js-else]: https://json-schema.org/draft/2020-12/json-schema-core#name-else
[js-dependent-schemas]: https://json-schema.org/draft/2020-12/json-schema-core#name-dependentschemas
[js-dependent-required]: https://json-schema.org/draft/2020-12/json-schema-validation#name-dependentrequired
[js-contains]: https://json-schema.org/draft/2020-12/json-schema-core#name-contains
[js-min-contains]: https://json-schema.org/draft/2020-12/json-schema-validation#name-mincontains
[js-max-contains]: https://json-schema.org/draft/2020-12/json-schema-validation#name-maxcontains
[js-property-names]: https://json-schema.org/draft/2020-12/json-schema-core#name-propertynames
[js-unevaluated-items]: https://json-schema.org/draft/2020-12/json-schema-core#name-unevaluateditems
[js-unevaluated-properties]: https://json-schema.org/draft/2020-12/json-schema-core#name-unevaluatedproperties
[js-enum]: https://json-schema.org/draft/2020-12/json-schema-validation#name-enum
[js-not]: https://json-schema.org/draft/2020-12/json-schema-core#name-not
[js-one-of]: https://json-schema.org/draft/2020-12/json-schema-core#name-oneof
[3.0-schema-nullable]: https://spec.openapis.org/oas/v3.0.4.html#schema-nullable
[3.0-schema-discriminator]: https://spec.openapis.org/oas/v3.0.4.html#schema-discriminator
[3.0-schema-read-only]: https://spec.openapis.org/oas/v3.0.4.html#schema-read-only
[3.0-schema-write-only]: https://spec.openapis.org/oas/v3.0.4.html#schema-write-only

#### Limitations

- **`pattern`** is kept as written, although 3.0 reads it in the ECMA-262 5.1 dialect, which has no Unicode mode. So `\p{L}` is invalid there, and `^.{1,64}$` counts an emoji as two characters, so it can reject values 3.1 accepts.
- **`$ref`s by `$id` or `$anchor`** other than those [above](#references) are left as written and dangle. Any other `$ref` that starts with `#` is read as a JSON Pointer from the document root, and one into `$defs` is recognized by its `/$defs/` segment. One that percent-encodes a character, such as `#/%24defs/Pet`, is replaced by its target, unless it names a schema component.
- **`$ref`s into a schema that changes shape** are left as written and can dangle. That is one into:
  - a `oneOf` that becomes an `anyOf`, or an `anyOf` removed because its branches hold only `contentMediaType` or `format`
  - a schema that rejects null but is [read as meant](#null), as a union with null: `type: "null"` or `nullable: true` beside an `allOf`, a union, or a `$ref`, an `allOf` of a `$ref` and `{ type: ["object", "null"] }`, or an `allOf` that ends with `{ type: "null" }`
  - a `not` removed over a schema that lost a restriction
  - a copy removed beside a `$ref`
  - the `properties` of a schema whose `type` list names several types besides `"null"`, which move into a branch
- **`$ref`s into an `anyOf` or `oneOf` with null** still resolve, since such a union stays as written, so code generators read it as a union.
- **Recursion through `$defs`** is cut to `{}` after one level, unless a component, or a schema converted on its own, is only a `$ref` into its own `$defs`, as Pydantic, ArkType and TypeBox write a recursive type. The `$ref`s inside then name that component, or `#`. Where several `$ref`s enter the same cycle, the first copy is reused, so a later one can be cut sooner. Such a cut `$ref` tells no `oneOf` branch apart, and counts as taking null.
- **Large `$defs`:** each `$ref` into `$defs` or an extension repeats its target once serialized, so definitions that reference each other in many layers can become too large to serialize. SchemaStore's Kestra flow schema, 4 MB, would become about 84 TB. In a document, move such definitions to `components/schemas`, where `$ref`s stay as written.
- **Large enum records:** a record keyed by an enum repeats its value schema for each name, so three levels of 20 names repeat the innermost schema 8,000 times. Register the value schema, as with Zod's `.meta({ id })`, so each name repeats only a `$ref`.
- **Older drafts** are not supported, except for `definitions`, read as `$defs`, array-form `items` with `additionalItems`, read as a tuple, and `$recursiveRef` in a component. Other keywords that only draft-07 or 2019-09 define, such as `dependencies`, become extensions unconverted, so `$ref`s into them dangle, except right under a component schema or a converted schema's root. Convert such schemas to 2020-12 first.
- **TypeBox records before 1.4.13:** `patternProperties: { "^.*$": … }` becomes `additionalProperties`, although `.` matches no line break, so a property whose name holds one must now match the value schema too.
- **Files with no `type`:** an untyped schema that gains a `format` from `contentEncoding` or `contentMediaType` gains no `type`, so it keeps taking every value, but 3.0 tools find files only by `type: "string"` with `format: "binary"`. Write `type: "string"` beside those keywords. It is added only to a whole request or response body that just names its media type, and to an empty schema in a `multipart` form whose `encoding` names a `contentType` other than JSON. Such a form then holds the schema itself instead of a `$ref`, as another use of the component can take any value.
- **Parts of valid 3.0 that tools misread**, such as the null branch of a nullable `$ref`: [How tools read the 3.0 output](https://github.com/middleapi/openapi-spec/blob/main/packages/downgrader/TOOLS.md) lists them, with workarounds. If your tool reads 3.1, give it the 3.1 document instead.

## Performance

Each object is converted once (inside an inlined `$ref` target, once per target), however many `$ref`s or shared references reach it, so the work grows with the size of the document, not with the number of paths through it. A cycle of objects in the input, as a dereferencing parser leaves, becomes the same cycle in the output. Where a recursive schema lost a restriction and a `oneOf` or `not` holds it, the whole input is converted again, at most three times, since that `oneOf` may have to become an `anyOf`.

Four shapes fall outside this, though not at the sizes that generators emit:

- A chain of `$ref`s that point at `$ref`s is followed again from each place that reaches it, so its cost grows with the square of its length.
- A `oneOf` with a branch that lost a restriction, or inside another `oneOf`, compares its branches pair by pair, so its cost grows with the square of their number, about 50 ms for a thousand.
- A named union with a plain string, number, or boolean in it can be copied to each place that adds an annotation to it, such as a description, or that lists it beside null in an array or map. So can any whose branches share no value, to each union that holds it, and one of only objects, to each object that is joined with it. So the time and the size of the output grow with the size of the union times the number of such places. With a thousand branches and a thousand places, 150 KB becomes 88 MB in about 2 seconds, or 210 KB becomes 104 MB in about 4 seconds where they are joined.
- Conversion is recursive, so input nested, or chained through `$ref`s, more than about 600 levels deep can throw a `RangeError`.

If you convert untrusted documents, limit their size and depth first.

[Benchmarks](https://github.com/middleapi/openapi-spec/tree/main/packages/downgrader/benches) cover each converter on the official example documents, a document generated by oRPC, generated APIs, and worst-case reference graphs. [CodSpeed](https://app.codspeed.io/middleapi/openapi-spec) runs them on every pull request to catch regressions.

## Sponsors

Like what we build over at [middleapi](https://github.com/middleapi)? You can help keep it going through [GitHub Sponsors](https://github.com/sponsors/dinwwwh) or [Open Collective](https://opencollective.com/middleapi). Every bit helps! 🚀

<table>
  <tr>
   <td width="2000"><a href="https://screenshotone.com/?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="The screenshot API for developers"><img src="https://avatars.githubusercontent.com/u/97035603?v=4" width="64" align="left" hspace="12" alt="ScreenshotOne.com"/><b>ScreenshotOne.com</b></a><br /><sub>The screenshot API for developers</sub></td>
  </tr>
  <tr>
   <td width="2000"><a href="https://yuzu.health/careers?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="We&#39;re hiring NYC based engineers"><img src="https://avatars.githubusercontent.com/u/102488956?v=4" width="64" align="left" hspace="12" alt="Yuzu"/><b>Yuzu</b></a><br /><sub>We&#39;re hiring NYC based engineers</sub></td>
  </tr>
  <tr>
   <td width="2000"><a href="https://misskey.io/?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="Decentralized microblogging SNS born on Earth"><img src="https://github.com/MisskeyIO.png" width="64" align="left" hspace="12" alt="MisskeyHQ"/><b>MisskeyHQ</b></a><br /><sub>Decentralized microblogging SNS born on Earth</sub></td>
  </tr>
</table>

### Special Sponsors

<table>
  <tr>
   <td align="center"><a href="https://neon.com/programs/open-source?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="Databricks Neon"><img src="https://avatars.githubusercontent.com/u/240764688?v=4" width="279" alt="Databricks Neon"/><br />Databricks Neon</a></td>
  </tr>
</table>

### Organization Sponsors

<table>
  <tr>
   <td align="center"><a href="https://lnmarkets.com/?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="LN Markets"><img src="https://avatars.githubusercontent.com/u/70597625?v=4" width="167" alt="LN Markets"/><br />LN Markets</a></td>
   <td align="center"><a href="https://ibrahimsaberi.com/?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="Ibrahim Saberi"><img src="https://avatars.githubusercontent.com/u/2670350?u=31c4db8dcf5d605c612676475543a228884fc74b&amp;v=4" width="167" alt="Ibrahim Saberi"/><br />Ibrahim Saberi</a></td>
  </tr>
</table>

### Sponsors

<table>
  <tr>
   <td align="center"><a href="https://github.com/hrmcdonald?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="Reece McDonald"><img src="https://avatars.githubusercontent.com/u/39349270?v=4" width="139" alt="Reece McDonald"/><br />Reece McDonald</a></td>
   <td align="center"><a href="https://soymilk.party/?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="あわわわとーにゅ"><img src="https://avatars.githubusercontent.com/u/17376330?u=de3353804be889f009f7e0a1582daf04d0ab292d&amp;v=4" width="139" alt="あわわわとーにゅ"/><br />あわわわとーにゅ</a></td>
   <td align="center"><a href="https://github.com/nicognaW?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="nk"><img src="https://avatars.githubusercontent.com/u/66731869?u=4699bda3a9092d3ec34fbd959450767bcc8b8b6d&amp;v=4" width="139" alt="nk"/><br />nk</a></td>
   <td align="center"><a href="https://supastarter.dev/?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="supastarter"><img src="https://avatars.githubusercontent.com/u/110960143?v=4" width="139" alt="supastarter"/><br />supastarter</a></td>
   <td align="center"><a href="https://github.com/herrfugbaum?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="herrfugbaum"><img src="https://avatars.githubusercontent.com/u/12859776?u=644dc1666d0220bc0468eb0de3c56b919f635b16&amp;v=4" width="139" alt="herrfugbaum"/><br />herrfugbaum</a></td>
   <td align="center"><a href="https://cra.mr/?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="David Cramer"><img src="https://avatars.githubusercontent.com/u/23610?v=4" width="139" alt="David Cramer"/><br />David Cramer</a></td>
  </tr>
  <tr>
   <td align="center"><a href="https://valerii15298.github.io/?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="Valerii Petryniak"><img src="https://avatars.githubusercontent.com/u/44531564?u=88ac74d9bacd20401518441907acad21063cd397&amp;v=4" width="139" alt="Valerii Petryniak"/><br />Valerii Petryniak</a></td>
   <td align="center"><a href="https://letstri.dev/?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="Valerii Strilets"><img src="https://avatars.githubusercontent.com/u/13253748?u=c7b10399ccc8f8081e24db94ec32cd9858e86ac3&amp;v=4" width="139" alt="Valerii Strilets"/><br />Valerii Strilets</a></td>
   <td align="center"><a href="https://blacklight.sh/?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="Kyle Mistele"><img src="https://avatars.githubusercontent.com/u/18430555?u=3afebeb81de666e35aaac3ed46f14159d7603ffb&amp;v=4" width="139" alt="Kyle Mistele"/><br />Kyle Mistele</a></td>
   <td align="center"><a href="https://github.com/christ12938?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="christ12938"><img src="https://avatars.githubusercontent.com/u/25758598?v=4" width="139" alt="christ12938"/><br />christ12938</a></td>
   <td align="center"><a href="https://ryan.so/?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="Ryan Soderberg"><img src="https://avatars.githubusercontent.com/u/39172778?u=5ed913c31d57e7221b75784abcad48c7ebddde27&amp;v=4" width="139" alt="Ryan Soderberg"/><br />Ryan Soderberg</a></td>
   <td align="center"><a href="https://github.com/itigoore01?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="shota"><img src="https://avatars.githubusercontent.com/u/11831107?u=c976a6dc7e055eb026304c46c99100ed22b0c8e0&amp;v=4" width="139" alt="shota"/><br />shota</a></td>
  </tr>
  <tr>
   <td align="center"><a href="https://ellisdriscoll.com/?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="Ellis Driscoll"><img src="https://avatars.githubusercontent.com/u/70685966?u=c5f95bc33b5991d9744abe00052542e4a2ed3cb9&amp;v=4" width="139" alt="Ellis Driscoll"/><br />Ellis Driscoll</a></td>
   <td align="center"><a href="https://github.com/hoangbn?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="Hoang Nguyen"><img src="https://avatars.githubusercontent.com/u/38968280?u=c90084c6de65c56facabab7ba13a72a49ddbc3e4&amp;v=4" width="139" alt="Hoang Nguyen"/><br />Hoang Nguyen</a></td>
   <td align="center"><a href="https://opencollective.com/guest-ac41de3b?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="Orestis Ioannou"><img src="https://images.opencollective.com/guest-ac41de3b/avatar/460.png" width="139" alt="Orestis Ioannou"/><br />Orestis Ioannou</a></td>
   <td align="center"><a href="https://automatio.ai/?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="Stefan Smiljkovic"><img src="https://avatars.githubusercontent.com/u/1984909?u=b7bf5bc40ed49df3c22f69d2da7b8d78709c49ed&amp;v=4" width="139" alt="Stefan Smiljkovic"/><br />Stefan Smiljkovic</a></td>
  </tr>
</table>

### Backers

<table>
  <tr>
   <td align="center"><a href="https://github.com/rhinodavid?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="David Walsh"><img src="https://avatars.githubusercontent.com/u/5778036?u=b5521f07d2f88c3db2a0dae62b5f2f8357214af0&amp;v=4" width="119" alt="David Walsh"/><br />David Walsh</a></td>
   <td align="center"><a href="https://github.com/IPv4Addr?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="IPv4Addr"><img src="https://avatars.githubusercontent.com/u/100147665?u=59996b72f69bb53063cb7e9ff8b8f898616cd94d&amp;v=4" width="119" alt="IPv4Addr"/><br />IPv4Addr</a></td>
   <td align="center"><a href="https://robbevaes.be/?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="Robbe Vaes"><img src="https://avatars.githubusercontent.com/u/44748019?u=e0232402c045ad4eac7cbd217f1f47e083103b89&amp;v=4" width="119" alt="Robbe Vaes"/><br />Robbe Vaes</a></td>
   <td align="center"><a href="https://github.com/aidansunbury?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="Aidan Sunbury"><img src="https://avatars.githubusercontent.com/u/64103161?v=4" width="119" alt="Aidan Sunbury"/><br />Aidan Sunbury</a></td>
   <td align="center"><a href="https://github.com/soonoo?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="soonoo"><img src="https://avatars.githubusercontent.com/u/5436405?u=5d0b4aa955c87e30e6bda7f0cccae5402da99528&amp;v=4" width="119" alt="soonoo"/><br />soonoo</a></td>
   <td align="center"><a href="https://kevinporten.dev/?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="Kevin Porten"><img src="https://avatars.githubusercontent.com/u/1839345?u=dc2263d5cfe0d927ce1a0be04a1d55dd6b55405c&amp;v=4" width="119" alt="Kevin Porten"/><br />Kevin Porten</a></td>
   <td align="center"><a href="https://github.com/pumpkinlink?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="Denis"><img src="https://avatars.githubusercontent.com/u/11864620?u=5f47bbe6c65d0f6f5cf011021490238e4b0593d0&amp;v=4" width="119" alt="Denis"/><br />Denis</a></td>
  </tr>
  <tr>
   <td align="center"><a href="https://github.com/christopher-kapic?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="Christopher Kapic"><img src="https://avatars.githubusercontent.com/u/59740769?u=e7ad4b72b5bf6c9eb1644c26dbf3332a8f987377&amp;v=4" width="119" alt="Christopher Kapic"/><br />Christopher Kapic</a></td>
   <td align="center"><a href="http://ballingt.com/?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="Tom Ballinger"><img src="https://avatars.githubusercontent.com/u/458879?u=4b045ac75d721b6ac2b42a74d7d37f61f0414031&amp;v=4" width="119" alt="Tom Ballinger"/><br />Tom Ballinger</a></td>
   <td align="center"><a href="https://github.com/Titoine?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="Titoine"><img src="https://avatars.githubusercontent.com/u/3514286?u=1bb1e86b0c99c8a1121372e56d51a177eea12191&amp;v=4" width="119" alt="Titoine"/><br />Titoine</a></td>
   <td align="center"><a href="https://mnigos.io/?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="Igor Makowski"><img src="https://avatars.githubusercontent.com/u/56691628?u=ee8c879478f7c151b9156aef6c74243fa3e247a8&amp;v=4" width="119" alt="Igor Makowski"/><br />Igor Makowski</a></td>
   <td align="center"><a href="https://blog.cwang.io/?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="hanayashiki"><img src="https://avatars.githubusercontent.com/u/26056783?u=06c3b9205a16fd41a871e82da1cc2a09306d53f5&amp;v=4" width="119" alt="hanayashiki"/><br />hanayashiki</a></td>
   <td align="center"><a href="https://dubinets.io/?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="Lev Dubinets"><img src="https://avatars.githubusercontent.com/u/3114081?u=f547f5d5012cab54851f1b1ad72d10e537f78fc2&amp;v=4" width="119" alt="Lev Dubinets"/><br />Lev Dubinets</a></td>
   <td align="center"><a href="https://kellychan.im/?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="Kelly Peilin Chan"><img src="https://avatars.githubusercontent.com/u/520852?u=6b0f7105f694e7b5cacf410a3f04c7044b469dc8&amp;v=4" width="119" alt="Kelly Peilin Chan"/><br />Kelly Peilin Chan</a></td>
  </tr>
  <tr>
   <td align="center"><a href="https://guyariely.com/?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="Guy Ariely"><img src="https://avatars.githubusercontent.com/u/42813496?u=edb6b7f563bf28e160a290832e7da57c0506f8ca&amp;v=4" width="119" alt="Guy Ariely"/><br />Guy Ariely</a></td>
   <td align="center"><a href="https://paulsenon.com/?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="PaulSenon"><img src="https://avatars.githubusercontent.com/u/19531087?u=6385741eb91d200b8c513ec6045482e301767ca6&amp;v=4" width="119" alt="PaulSenon"/><br />PaulSenon</a></td>
   <td align="center"><a href="https://usagerail.com/?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="UsageRail"><img src="https://avatars.githubusercontent.com/u/347653714?v=4" width="119" alt="UsageRail"/><br />UsageRail</a></td>
   <td align="center"><a href="https://piscis.dev/?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="Alex"><img src="https://avatars.githubusercontent.com/u/326163?u=b245f368bd940cf51d08c0b6bf55f8257f359437&amp;v=4" width="119" alt="Alex"/><br />Alex</a></td>
   <td align="center"><a href="https://gubanov.ae/?ref=middleapi&amp;utm_source=middleapi&amp;utm_medium=sponsor" target="_blank" rel="noopener sponsored" title="Andrey Gubanov"><img src="https://avatars.githubusercontent.com/u/1082083?u=c5f2daf7ebece498e85c83367bb37b4e10e2649d&amp;v=4" width="119" alt="Andrey Gubanov"/><br />Andrey Gubanov</a></td>
  </tr>
</table>

With thanks to [43 past sponsors](https://htmlpreview.github.io/?https://github.com/middleapi/static/blob/main/sponsors.svg) who helped get openapi-spec here.

## Open Source Programs

[middleapi](https://github.com/middleapi) is supported by these open source programs:

<table>
  <tr>
   <td align="center"><a href="https://claude.com/contact-sales/claude-for-oss" target="_blank" rel="noopener" title="Claude for Open Source"><img src="https://cdn.simpleicons.org/claude" width="64" alt="Claude"/><br />Claude</a></td>
   <td align="center"><a href="https://pullfrog.com/for-oss" target="_blank" rel="noopener" title="Pullfrog for OSS"><img src="https://avatars.githubusercontent.com/in/1768019?s=128&amp;v=4" width="64" alt="Pullfrog"/><br />Pullfrog</a></td>
   <td align="center"><a href="https://developers.openai.com/codex/community/codex-for-oss" target="_blank" rel="noopener" title="Codex for Open Source"><img src="https://avatars.githubusercontent.com/in/1144995?s=128&amp;v=4" width="64" alt="OpenAI"/><br />OpenAI</a></td>
   <td align="center"><a href="https://neon.com" target="_blank" rel="noopener sponsored" title="Sponsored by Neon"><picture><source media="(prefers-color-scheme: dark)" srcset="https://neon.com/brand/neon-logomark-dark-color.svg"/><img src="https://neon.com/brand/neon-logomark-light-color.svg" width="64" alt="Sponsored by Neon"/></picture><br />Neon</a></td>
  </tr>
</table>

## License

Distributed under the MIT License. See [LICENSE](https://github.com/middleapi/openapi-spec/blob/main/LICENSE) for more information.
