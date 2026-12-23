# How tools read the 3.0 output

`downgradeSpecV31ToV30` writes valid 3.0, but some tools misread parts of it. This page lists the cases we know, by tool, with the version we tried. Unless an entry says "3.0 only", the tool reads 3.1 too, without that problem, so give it the 3.1 document if you can.

Four shapes come up often:

- **The null branch** is `{ type: "string", nullable: true, enum: [null] }`, which only null matches. 3.0 has no `"null"` type, so `{ type: "null" }`, such as `z.null()`, becomes it.
- **A nullable `$ref`**, such as Zod's `.nullable()` on a schema with its own id, becomes a `oneOf` of the `$ref` and the null branch. A nullable union becomes a `oneOf` or `anyOf` with it.
- **A nullable enum**, such as `z.enum(["a"]).nullable()`, becomes `{ type: "string", nullable: true, enum: ["a", null] }`. 3.0 needs the null in both places.
- **Exclusive bounds**, such as `z.number().positive()`, become `minimum: 0, exclusiveMinimum: true`, as 3.0 has no numeric `exclusiveMinimum`.

## Code generators

### aiopenapi3

- Fails to load a document that holds the null branch.

### `@alt-stack/zod-openapi` 1.9

- Reads the null of a null branch or a nullable string enum as the string `"null"` too, but types it as `null`, so a component that holds one, or refers to one that does, does not compile.
- Leaves null out of the type of a component that is a nullable object, with the same result.

### clientele 3.0

- Reads the null branch as a nullable string, so a nullable `$ref`, or a nullable union, also takes any string.
- Stops at a component that is a nullable enum. In a map value, it types one as `Any`.

### CreateAPI 0.2 (3.0 only)

- Stops at the null branch with `Enum "…" has no values`. With `--allow-errors`, it drops the schema or property that holds it.

### datamodel-code-generator

- Reads a required property with `nullable: true` as never null. Pass `--strict-nullable`. Even then, it leaves null out of an array item or map value that is a nullable array or record.
- Writes the null branch of a property as a model named after the property, which renames a component of that name that comes later, such as `Company` to `Company1`.
- Makes a discriminator's tag required when the tag has a `default`, such as Pydantic's `Literal["a"] = "a"`. With `msgspec.Struct` output, it writes `const` values as `Enum`s, which msgspec refuses for a number or boolean, in a union with another string or integer, or as the tag of a union of structs. Pass `--enum-field-as-literal one` to avoid all of these.

### dtsgenerator 4.0, and `typegen` of openapi-client-axios

- Types an `enum` beside an `anyOf`, as a `type` list with an `enum` becomes, such as Valibot's `picklist(["a", 1])`, as code that does not compile.

### `@effect/openapi-generator` 4.1

- Leaves null out of a nullable file in a multipart body.

### elm-open-api 0.8

- Stops at the null branch with `Found an enum with no non-null values`. With `--keep-going`, it drops the route that holds it.

### guardrail 1.0.0-M1

- Reads each inline string `enum` in a `oneOf`, the null branch too, as an empty class that takes any value and writes it back as `{}`. It types inline 3.1 schemas as untyped JSON, so 3.1 does not help.

### Hey API

- Its Zod and Valibot plugins read the null branch as any value, so a nullable `$ref` or union accepts everything.
- Its transformers plugin skips a union with the null branch, so dates in a nullable `$ref` stay strings.
- Types an array as its item when the item holds an `enum` beside an `anyOf`, as Valibot's `picklist` of strings and numbers becomes.
- Drops a bare `{ type: "object" }` branch from an `anyOf` in a schema that holds a `readOnly` or `writeOnly` property.
- Its Zod and Valibot plugins require a discriminator's tag even when it has a `default`.

### `@hey-api/openapi-python` 0.0.24

- Leaves null out of an array item that is nullable.
- Writes a `const` as an `Enum` class. A value that leaves no Python name, such as `"1"` or `"*"`, does not parse, `""` stops the run, and Pydantic refuses it as the tag of a discriminated union in a property.

### `@himenon/openapi-typescript-code-generator` 2.0 (3.0 only)

- Types the null branch as `string | null`, so a nullable `$ref` or union also takes any string. It types a nullable enum as `string | null` or `number | null` too.

### Jane

- Throws a `TypeError` on an `anyOf`, in a property, with an object branch that requires a property that is the null branch alone.

### Kiota

- Reads the null branch as a string, so nullable array items and nullable unions of several types come out as strings.
- Skips a branch that is an `allOf` with a `$ref`, as a described `$ref` becomes, or another union. So a nullable `$ref` with a description, and a nullable union of objects, come out as an enum with only null. The C# client throws on any other value there. From 3.1 it reads such a union as `UntypedNode`.
- Reads a property that several objects of a union share, such as a tag, with one of their enums, so it drops the tag of a value from the others. Python, C#, Java and TypeScript do this for an `anyOf`, TypeScript also for a `oneOf`, and Python for a `oneOf` inside another union.
- Reads an array of a union of scalars, such as FastAPI's `loc`, as an array of the first type by name, so it throws on the others. From 3.1 it reads the first branch's type instead.
- Reads an array of `format: byte` strings, such as `z.array(z.base64())`, as one byte array.

### Kubb

- Leaves null out of an array item, a map value, or a union branch with `nullable: true`, and Kubb 5 also out of a nullable file.
- Its Zod plugin makes each object `$ref` in a `oneOf` strict, so a nullable `$ref` rejects keys the schema does not list.
- Types a `$ref` with siblings in a map value as `unknown`, or drops it from a `oneOf` there.
- Reads an array `const`, such as `["raw"]`, as an array of an enum of its items.

### Modelina 5

- Ignores `nullable`, and in most languages reads the null of a null branch or a nullable enum as the string `"null"`. In 3.1 it accepts only `openapi: 3.1.0`, and in 3.0 only versions up to `3.0.3`.

### `@nahkies/openapi-code-generator` 0.27

- Reads the null branch as a string, so a nullable `$ref` or union also takes any string, in its types and its Zod schemas.

### NSwag

- Writes a type it never defines for an `allOf` that holds a `$ref` to a `oneOf`, as a described `$ref` becomes, and for a `$ref` in a property, array item or map value to a component that is a `oneOf`, unless the first branch is a plain scalar. 3.1 has both problems too.
- Its TypeScript client writes the same undefined type for a nullable `$ref` with its own id, such as `.nullable().meta({ id })`.
- Writes an `allOf` that holds an inline scalar or enum, as a described `$ref` into `$defs` becomes, as a class that derives from `string`, which does not compile. So it does in 3.1.
- Reads a `oneOf` as its first branch, so the C# client throws on a value of another branch, such as of a `z.discriminatedUnion()`.
- Does not compile a number or boolean `const` with a `default`, such as `z.literal(true).default(true)`.
- Its C# client writes a string `const` as an enum, so it sends the value for an optional property left unset, unless `GenerateOptionalPropertiesAsNullable` is on.

### oapi-codegen 2.9

- Rejects a string `const` with a `format`, as ArkType writes for `string.uuid`.
- Names a Go type for each inline string enum, a `const` and the null branch too, such as `DomainKind` for `Domain`'s `kind`, or `H41` for the second branch of `H4`. It fails when another schema has that name.
- Stops on the null branch beside a `discriminator` with a `mapping`, as typia writes a nullable tagged union.
- Cannot send null for an optional property that is a nullable `$ref` or union, such as `.nullable().optional()`, as it drops it, or writes the string `"<nil>"`.
- Up to 2.8, it also stops on a nullable number, integer or boolean enum in a parameter or an inline object, and cannot read a parameter that is a nullable `$ref`.

### oapi-codegen-dd 3.77

- Reads null as `0` or `false` in a required nullable number, integer or boolean.
- Types a nullable `$ref` as a union wrapper, which panics when it writes null.

### ogen 1.27

- Reads the null branch as a second string, so it fails on a nullable union of scalars with a string, or a nullable `$ref` to a string enum. `ignore_not_implemented` skips the operation instead.
- Reads `format: byte`, such as `z.base64()`, as bytes. It writes an unset optional one as null, and fails on a union with one.
- Fails on a `$ref` with a sibling `default` or validation keyword to a schema with a `multipleOf`.
- In 3.1, it fails on a `type` list with two types besides `"null"`.

### OpenAPI Generator

We tried 7.28 for the entries marked with it, and 7.26 for the others.

**A nullable `$ref` to a string enum.** The generator merges the null branch into the enum, so the reference is lost, and many of its targets then break. Pass `--openapi-normalizer SIMPLIFY_ONEOF_ANYOF_ENUM=false` to avoid this.

| Target                                                                 | What happens                                                                                    |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `java`, `okhttp-gson` (7.28)                                           | Does not compile an array item                                                                  |
| `java`, `native` and `apache-httpclient` (7.28)                        | Does not compile a query parameter or a map value                                               |
| `javascript` (7.28)                                                    | Throws where it checks a property or array item, so a `oneOf` rejects the object that holds one |
| `go-server` (7.28)                                                     | Does not compile a property or array item                                                       |
| `go`, `go-gin-server`, `go-echo-server`                                | Read and write null in an array item or map value as an empty string                            |
| `dart`, `dart-dio`                                                     | Do not compile a property                                                                       |
| `python-flask`, `python-aiohttp` (7.28)                                | Stop, as at any nullable string enum written inline, also with the option                       |
| `scala-http4s` (7.28)                                                  | Stops, as at any nullable string enum written inline, also with the option                      |
| `scala-sttp`, `scala-sttp4`, `scala-akka`, `scala-pekko`, `scala-cask` | Do not compile a property, array item or map value, depending on the target                     |
| `k6` (7.28)                                                            | Stops at a request body property                                                                |
| `cpp-pistache-server` (7.28)                                           | Does not compile a required property                                                            |
| `powershell`                                                           | Sends null as an empty string, and rejects every map of them                                    |
| `php-flight` (7.28)                                                    | Rejects every request with one                                                                  |
| `kotlin`, `rust`                                                       | Reject every map of them                                                                        |
| `kotlin` with Gson and `generateOneOfAnyOfWrappers`                    | Does not compile a property or array item                                                       |
| `kotlin-server`, `aspnet-fastendpoints`                                | Do not compile an array or map of them                                                          |
| `typescript-fetch`, `typescript-node`, `typescript`                    | Before 7.28, do not compile a query or header parameter                                         |

**A nullable `$ref` to a number enum**, as an array item or map value, becomes a class for the `oneOf`.

- Rejects every number: `spring`, `go-gin-server`, `go-echo-server`, `haskell-http-client`, `python-fastapi`. `typescript-node` reads each as `{}`, and `go` rejects null.
- Does not compile: `csharp` with `httpclient` or `restsharp`, `cpp-restsdk`, `cpp-pistache-server`, `typescript-redux-query` (7.28), `dart-dio` with `json_serializable`, `scala-sttp4`, `kotlin` with Gson and `generateOneOfAnyOfWrappers`, and `java` with `useOneOfInterfaces`.

**Null in an array item or map value** that is a nullable `$ref` is left out of the types of the TypeScript and Swift clients. `python` rejects null there when the `$ref` is to an enum, and `python-pydantic-v1` rejects every such map.

**The null branch alone**, such as `z.null()`:

- `typescript-fetch` (7.28) stops at a required property that is one, with `Null context for variable 'hasSanitizedName'`.
- `java`, `spring` and `csharp` do not compile one, and `python-fastapi` does not run a component that is one.
- `php` rejects an array or map of them, unless it is empty.

**`format: byte`**, such as `z.base64()`:

- `rust` and `spring` do not compile a required nullable one, and `rust-axum` none that is nullable and has a `pattern`.
- `kotlin` with `kotlinx_serialization` reads it as an array of numbers.
- `java` with `native`, and `csharp`, do not compile a union with one.

**Others:**

- `java` with `native` or `jersey3` coerces scalars before it picks the one branch of a `oneOf` that matches, so `string | number` rejects `1` and `"1"`.
- `java` with `native` or `jersey3` rejects null in a tuple with a nullable member.
- `php` throws on an array whose items are a `$ref` with siblings, and `rust-server` (7.28) writes no code for one.
- `csharp` breaks on a string `const` with a `format`.

### openapi-codegen (TypeScript)

- Before 12, it types the null branch as `any`, so a nullable `$ref` or union becomes `any`.
- 12.1 leaves null out of a nullable file. In 3.1, it types a `type` list as `void`.

### openapi-generator-plus 2.33

- Its TypeScript clients read the null branch as the string `"null"`, and give a nullable enum a `Null = 'null'` member.
- Rejects `openapi: 3.0.4`, so set `3.0.3`. In 3.1, it stops on a `const` with no `type`, as Valibot and ArkType write a literal.

### openapi-python-client 0.30

- Drops a model or an operation that holds a `default` other than null beside a `$ref`, such as `.default()` on a schema with an id.
- Drops a model with a nullable boolean literal, such as `z.literal(true).nullable()`, and writes three equal classes for any other nullable enum.
- Reads a boolean `const` as any boolean, so it can read a value of a union tagged with `true` and `false` as the wrong object.

### openapi-zod-client 1.18

- Writes a nullable string enum as `z.enum(["a", "b", null])`, which runs but does not type-check.
- Leaves null out of a union branch with `nullable: true`, and out of a component with it, except where a bare `$ref` to that component is a property, a parameter, a body or a response.
- Rejects `openapi: 3.1.2`, so set `3.1.1` to give it 3.1.

### progenitor (3.0 only)

- Reads an `anyOf` with two branches that take strings as a struct, which takes only objects. The null branch counts as one, so this hits a nullable union with a string where it stays an `anyOf`.

### `@sap-cloud-sdk/openapi-generator` 4.10

- Fails on the null branch, and on a nullable enum.
- Reads `nullable: true` only on a property or a component, so any other nullable schema leaves out null.

### space_gen 1.6

- Stops at the null branch with `Bad state: No element`. In 3.1, it stops on a boolean schema, such as a tuple's `items: false`.

### Speakeasy

- Reads the null branch as a string, so a nullable `$ref` also takes any string, and a nullable union of scalars with a string becomes `any`.
- Fails on a recursive component with a property that is the null branch alone.

### swagger_dart_code_generator

- Types a nullable `$ref` as `dynamic`. In 3.1, it stops on a boolean schema, such as a tuple's `items: false`, and on a nullable array.

### swagger_to_dart 6.0

- Fails on the null branch, alone or beside an object, and types a nullable `$ref` to a string enum as `String`.

### swagger-typescript-api

- Types `format: byte`, such as `z.base64()`, as a `Blob`.
- Leaves null out of a nullable record anywhere but in a property, out of the values or items of a record or an array, and out of a component that is a nullable enum.

### `@tim-smart/openapi-gen` 1.0

- Reads `nullable: true` only on a property or a parameter, so any other nullable schema leaves out null.

### tonik 0.11

- Fails to read null in a nullable `$ref` or union, and loses the string of a nullable union with one.

### typed-openapi

- Types `format: byte`, such as `z.base64()`, as a `Blob`.

### TypeSpec's `tsp-openapi3`

- Turns a component that is a nullable object into only `null`, and writes null twice for a nullable `$ref`, so its own 3.1 output rejects null there. In 3.1, it fails on a component that is a `const`.

### `@umijs/openapi` 1.14

- Types null in an enum as `any`, so a nullable enum, `$ref` or union becomes `any`. In 3.1, it types a `type` list as `any`.

## Validators and gateways

### Ajv with its default draft 7 rules, and others that read exclusive bounds as numbers

They fail on the `true` in `exclusiveMinimum` or `exclusiveMaximum`:

- The whole document fails to load: exegesis, openapi-validator-middleware, oas3-chow-chow, koa-oas3, fastify-openapi-glue, express-openapi, jest-openapi, chai-openapi-response-validator, and vitest-openapi.
- openapi-backend routes no operation, or throws in `strict` mode. With `quick`, only the operations that use such a schema throw.
- Each operation that uses such a schema fails: Step CI, express-openapi-validate, openapi-data-validator, and light-4j's openapi-validator 2.4. Portman leaves out its schema check.
- JSON::Validator 5, in Mojolicious::Plugin::OpenAPI and OpenAPI::Client, reads `true` as 1, so `.positive()` rejects 1. It also rejects a document with a `multipleOf` of 1 or less.
- FastMCP before 4.2 copies the `true` into its tools' schemas, which MCP clients reject. In 3.1, it fails on a boolean schema, such as a tuple's `items: false`.
- Speakeasy's `openapi spec validate` 1.26 reports it as an error.

### Validators that coerce

- Prism, express-openapi-validator and openapi-backend coerce parameters, and Fastify and Ruby's committee bodies too, to each branch's `type`. So `1` or `"1"` matches two branches of the `oneOf` that `string | number` becomes, and is rejected.
- Fastify also wraps a value in an array, so `string | string[]` rejects a single value and an array of one. It coerces in place, so a number in Effect's `Schema.Number` arrives as a string, and null in a nullable `$ref` to an enum is rejected.

### kin-openapi (`openapi3filter`)

- Reads a parameter or form field with every branch of a `oneOf` and keeps the last that reads it. The null branch reads anything as a string, so a parameter that is a nullable `$ref` to a number rejects every value.
- In a `multipart/form-data` body, rejects every value of a part whose schema is a union of scalars without null.

### Tools that reject null for `{}`

- kin-openapi, Tyk Gateway, OpenApiSpex, and Ruby's openapi_parser before 2.6 do so, although 3.0 lets an untyped schema, such as `z.unknown()`, take null.

### Tools that reject `1.0` for an integer

- Python's openapi-schema-validator, jsonschema-rs with draft 4 rules, and openapi_parser from 2.6 do so, as 3.0.3 defined it. 3.0.4 counts `1.0` as an integer.

### openapi-spec-validator, which openapi-core runs

- Fails with `RecursionError` on a described `$ref` to a recursive schema, also when 3.1 writes it as an `allOf`. Load the document with `Config(spec_validator_cls=None)`.

### Amazon API Gateway REST APIs (3.0 only)

- Do not support `nullable`, so request validation lets no null through, and rejects every request with a property that is the null branch alone.

### Microcks 1.15

- Rejects null for a nullable object, and for any nullable schema in an array item, a map value or a `not`.

### MockServer 9.2

- Rejects null for every nullable schema, also in 3.1, except that 3.1 lets a nullable `$ref` or union take it. In 3.0, a property that is the null branch alone, such as `z.null()`, rejects every value.

## Test generators and fuzzers

### CATS 15.3

- Fills the null branch with a random string, and expects the API to take it.

### RESTler 9

- Ignores `oneOf`, so it sends `{ "fuzz": false }` for a nullable `$ref` or union. In 3.1, it stops on a `"null"` type.

### Tcases for OpenAPI 4.1 (3.0 only)

- Reads the null branch as any string or null, and expects the API to take it.
