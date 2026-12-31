# How tools read the 3.0 output

`downgradeSpecV31ToV30` writes valid 3.0, but some tools misread parts of it. This page lists the cases we know, by tool, with the version we tried. Unless an entry says "3.0 only", the tool reads 3.1 too, without that problem. [Most code generators still do better with 3.0](#which-document-to-give), but give any other tool the 3.1 document if you can.

Four shapes come up often:

- **The null branch** is `{ type: "boolean", nullable: true, enum: [null] }`, which only null matches. 3.0 has no `"null"` type, so `{ type: "null" }`, such as `z.null()`, becomes it. It was a string up to 0.11.
- **A nullable `$ref`**, such as Zod's `.nullable()` on a schema with its own id, becomes a `oneOf` of the `$ref` and the null branch. A nullable union becomes a `oneOf` or `anyOf` with it.
- **A nullable enum**, such as `z.enum(["a"]).nullable()`, becomes `{ type: "string", nullable: true, enum: ["a", null] }`. 3.0 needs the null in both places.
- **Exclusive bounds**, such as `z.number().positive()`, become `minimum: 0, exclusiveMinimum: true`, as 3.0 has no numeric `exclusiveMinimum`. Tools that fail on the `true` read `z.int().positive()`, as it becomes `minimum: 1`.

## Code generators

### Which document to give

We wrote 95 random oRPC operations with Zod, Valibot and ArkType, generated a client for each from both documents, and counted the clients that compile or load:

| Generator                             | From 3.1 | From 3.0 |
| ------------------------------------- | -------- | -------- |
| Hey API, openapi-typescript, Orval    | 95       | 95       |
| Kiota (C#)                            | 95       | 95       |
| NSwag (C#)                            | 57       | 95       |
| oapi-codegen (Go)                     | 94       | 94       |
| ogen (Go)                             | 47       | 80       |
| OpenAPI Generator, `csharp`           | 62       | 47       |
| OpenAPI Generator, `go`               | 72       | 91       |
| OpenAPI Generator, `java`             | 77       | 83       |
| OpenAPI Generator, `php`              | 95       | 95       |
| OpenAPI Generator, `python`           | 75       | 95       |
| OpenAPI Generator, `ruby`             | 93       | 95       |
| OpenAPI Generator, `rust`             | 78       | 90       |
| OpenAPI Generator, `typescript-fetch` | 78       | 93       |

For `rust`, we added the `chrono` crate that it leaves out. The schemas are more complex than those of most APIs, so expect fewer failures in yours. A client that compiles can still misread a value, so see the entries of your generator too.

We also tried whole public documents, of up to 400 KB for the first three, 300 KB for Kiota and 250 KB for the others, with a quarter of them for the last three:

| Client                                | Documents | From 3.1 | From 3.0 |
| ------------------------------------- | --------- | -------- | -------- |
| NSwag                                 | 8,836     | 7,300    | 7,692    |
| oapi-codegen                          | 8,836     | 7,112    | 7,379    |
| ogen (generates)                      | 8,836     | 6,865    | 7,412    |
| Kiota                                 | 8,729     | 8,241    | 8,346    |
| OpenAPI Generator, `go`               | 8,672     | 7,166    | 7,389    |
| OpenAPI Generator, `java`             | 8,672     | 7,697    | 8,006    |
| OpenAPI Generator, `python`           | 8,672     | 7,538    | 7,790    |
| OpenAPI Generator, `rust`             | 2,165     | 1,853    | 1,888    |
| OpenAPI Generator, `typescript-axios` | 2,173     | 2,040    | 2,095    |
| OpenAPI Generator, `typescript-fetch` | 2,177     | 1,866    | 1,969    |

Nearly all of the others fail from both, often for names that clash or for mistakes in the document.

### Tools that read the null branch as a boolean

In these, a nullable `$ref` or union also takes any boolean:

- `@alova/wormhole` 1.5, `@nahkies/openapi-code-generator` 0.27, `@nestia/migrate` 14, Fern 5.258, and CreateAPI 0.2 (3.0 only).
- `@alt-stack/zod-openapi`, clientele, feTS, GraphQL Mesh, `@himenon/openapi-typescript-code-generator`, openapi-typescript-codegen, and `tfplugingen-openapi`, which have more notes below.

### aiopenapi3

- Fails to load a document that holds the null branch.

### `@alt-stack/zod-openapi` 1.9

- Reads the null of a nullable string enum as the string `"null"`, but types it as `null`, so a component that holds one, or refers to one that does, does not compile.
- Leaves null out of the type of a component that is a nullable object, with the same result.

### clientele 4.0

- Leaves null out of an array of a component that is a nullable enum, such as `z.array(Color)` with a named `z.enum(["a"]).nullable()`, and types a map of a nullable enum as `Any`, both from 3.1 too.

### Cloudflare Forge 0.5

- Stops at a query parameter with `style: deepObject`, as oRPC writes each array and object, from 3.1 too. The name `v[]` with `style: form` does not help here, as Forge leaves out a parameter with brackets in its name.
- Types a property, component, array item, or map value that is only null, such as `z.null()`, as `boolean | null`.

### datamodel-code-generator

- Reads a required property with `nullable: true` as never null. Pass `--strict-nullable`. Even then, it leaves null out of an array item or map value that is a nullable array or record.
- Reads `format: byte`, such as `z.base64()`, as `Base64Str`, which decodes the value to text and rejects one that is no UTF-8, such as an image. Pass `--type-mappings "string+byte=string"` to keep the string.
- Drops the other keys of an object joined with a record, such as `Base.and(z.record(z.string(), z.string()))`, from 3.1 too. `Base.catchall(z.string())` helps.
- Writes the null branch of a property as a model named after the property, which renames a component of that name that comes later, such as `Company` to `Company1`. It also makes a discriminator's tag required when the tag has a `default`, such as Pydantic's `Literal["a"] = "a"`. With `msgspec.Struct` output, it writes `const` values as `Enum`s, which msgspec refuses for a number or boolean, in a union with another string or integer, or as the tag of a union of structs. Pass `--enum-field-as-literal one` to avoid all of these.

### `@effect/openapi-generator` 4.2

- Leaves null out of a nullable file in a multipart body.

### Fabrikt 30.1

- Writes a nullable `$ref` as `Any`, or as `Boolean` when it is an `anyOf` and names a union. Give it the 3.1 document, which it reads right (`Pet?`), except a schema that is only `type: "null"`, where it stops.

### feTS 0.8

- Its client reads a nullable enum as any string. In 3.1, it types a `const`, a `type` list and a tuple as `unknown`.

### GraphQL Mesh (`@omnigraph/openapi` 0.113)

- Types a required property that is a nullable `$ref` or union as never null, so a query for it fails when it is null.

### guardrail 1.0.0-M1

- Reads each inline string `enum` in a `oneOf` as an empty class that takes any value and writes it back as `{}`. It types inline 3.1 schemas as untyped JSON, so 3.1 does not help.

### Hey API

- Its Zod and Valibot plugins read the null branch as any value, so a nullable `$ref` or union accepts everything.
- Its Valibot plugin leaves null out of a map value that is a nullable enum, such as `z.record(z.string(), z.enum(["a"]).nullable())`. From 3.1 it checks no map value there.
- Its Zod plugin does not check the first of several patterns, as in `z.string().regex(/a/).regex(/b/)`. From 3.1 it accepts any value there.
- Its transformers plugin skips a union with the null branch, so dates in a nullable `$ref` stay strings.
- Drops a bare `{ type: "object" }` branch from an `anyOf` in a schema that holds a `readOnly` or `writeOnly` property, from 3.1 too.
- Its Zod and Valibot plugins require a discriminator's tag even when it has a `default`.
- Its Zod plugin takes a tag from the `mapping`, so it reads no value of a union told apart by numbers, `true` or `false`, such as Pydantic's `Literal[1]`, which the `mapping` names `"1"`. From 3.1 it does.
- Its Zod plugin drops the keys that an object with properties does not name, as `z.looseObject()` and `.catchall()` allow, from 3.1 too. It keeps them in `Base.and(z.record(z.string(), z.unknown()))`.
- Its Zod and Valibot plugins read a file as a string, so an SDK that validates requests with them rejects each upload. From 3.1 too, unless the file is a whole body with the schema `{}`. Validate only responses, with `validator: { response: 'zod' }`.
- Types each event of a `text/event-stream` as the array of events that a 3.2 `itemSchema` becomes. Put the `items` of that array in its place as the `schema` to get the type of one event.
- Does not compile an array in a query with `style: deepObject`, as oRPC writes each one, from 3.1 too. Rename the parameter from `v` to `v[]` and give it `style: form`, which oRPC also reads.

### `@hey-api/openapi-python` 0.0.24

- Leaves null out of an array item that is nullable.
- Writes a `const` as an `Enum` class. A value that leaves no Python name, such as `"1"` or `"*"`, does not parse, `""` stops the run, and Pydantic refuses it as the tag of a discriminated union in a property.

### `@himenon/openapi-typescript-code-generator` 2.0 (3.0 only)

- Types a nullable enum as `string | null` or `number | null`.

### Jane

- Throws a `TypeError` on an `anyOf`, in a property, with an object branch that requires a property that is the null branch alone.

### Kiota

- Reads the null branch as a boolean, so array items that are a nullable `$ref` come out as booleans.
- Reads a nullable `$ref` to a string, number or boolean as an empty class, so it drops the value. So it does from 3.1. It reads the type if the component itself allows null, as the `$ref` then stands alone.
- Skips a branch that is an `allOf` with a `$ref`, or another union. So a nullable tagged union of objects, as Zod and Pydantic write one, comes out as an enum with only null, and so does a nullable union of several objects and another type, such as `z.union([Cat, Dog, z.string()]).nullable()`. Listing null instead, as in `z.union([Cat, Dog, z.string(), z.null()])`, helps with the second. The C# client throws on any other value there. From 3.1 it reads such a union as `UntypedNode`. So it reads a named object joined with a union of objects, such as `Base.and(z.union([Text, Image]))`, and from 3.1 as only `Base`.
- Reads a string, a number and null as the first of the two types alone, so it drops values of the other: numbers for `z.union([z.string(), z.number()]).nullable()`, and strings for Pydantic's `Decimal | None`, which names the number first. The same goes for a named union in an array or map, such as `z.array(Value.nullable())`. From 3.1 it reads both, and from ours too without the null or with one more type.
- Reads a property that several objects of a union share, such as a tag, with one of their enums, so it drops the tag of a value from the others. Python, C#, Java and TypeScript do this for an `anyOf`, TypeScript also for a `oneOf`, and Python for a `oneOf` inside another union.
- Reads an array of a union of scalars, such as FastAPI's `loc`, right in C#, but in TypeScript as an array of the first type by name, so that client throws on the others. From 3.1 both read only the first branch's type. So does C# from 3.0 for a union with an enum, such as `z.array(z.union([z.number(), z.literal("auto")]))`.
- Leaves null out of an array of a nullable inline enum, such as `z.array(z.enum(["a"]).nullable())`, in C#. From 3.1 it keeps the null.
- Loses a list of anything in a union, such as `z.union([z.string(), z.array(z.unknown())])`, in C#, from 3.1 too. From 3.0 it also throws when it writes that list back.
- Reads an array of `format: byte` strings, such as `z.array(z.base64())`, as one byte array in TypeScript, and throws on it in C#.
- Reads an object in a `oneOf` as nothing unless a `discriminator` names it, so C#, Java and Python lose the object of `z.union([z.object({ a: z.string() }), z.string()])`. C# also throws when it writes such an object back. TypeScript reads it, and from 3.1 all do. Writing that `oneOf` as an `anyOf` helps, but OpenAPI Generator's TypeScript, Rust and Swift clients need the `oneOf`.
- Reads a nullable enum of numbers or booleans, such as `z.literal([1, 2]).nullable()`, as one of strings, so the C# client throws on `1`. From 3.1 it reads the number.
- Stops at a whole body or response that is a list of an inline union, such as `z.array(z.union([z.number(), z.string()]))`, when the path ends with a slash. From 3.1 it reads only the first type. An `id` on the union helps. With such a path, it also stops at a named list of inline objects that is described, or that is in a property, the latter from 3.1 too. An `id` on the item helps.
- The TypeScript generator stops at a union with a `$ref` to an enum, from 3.1 too. The C# client throws on the number of a union of such a `$ref` and a number, but not from 3.1.
- Its C# client does not compile a `default` on a `format: duration`, such as Pydantic's `timedelta`, or beside no `type`, from 3.1 too. Nor does it compile one on a `format: byte`, such as `z.base64().default("YQ==")`, which it does from 3.1.
- Stops at an `allOf` of a `$ref` to an object without properties and one inline object with some, such as a named `z.record(z.string(), z.unknown())` with `.and(z.object({ a: z.string() }))`, from 3.1 too. An `id` on both or on neither helps.
- Its C# client often does not compile a component that only describes another one, such as `Pet.meta({ id: "Cat", description: "A cat" })`, when the document uses `Cat` before `Pet`. From 3.1 it does.

### Kubb

- Kubb 4.39 reads the null branch as `never`, so a nullable `$ref` leaves null out. From 3.1 it keeps the null.
- Kubb 4.39 leaves null out of the type of an array item, and out of a union branch with `nullable: true`.
- Kubb 5.45 leaves null out of a nullable file. Its Zod plugin also leaves null out of a map value, and makes each object `$ref` in a `oneOf` strict, so a nullable `$ref`, or one in a union with a string, rejects keys the schema does not list. The plugin also requires a discriminator's tag that has a `default`, from 3.1 too.

### Modelina 5

- Ignores `nullable`, and in most languages reads the null of a nullable enum as the string `"null"`. In 3.1 it accepts only `openapi: 3.1.0`, and in 3.0 only versions up to `3.0.3`.

### ng-openapi-gen 1.1

- Writes nothing for the null branch, as in `reply: (Reply |  | null)`, so a nullable `$ref`, or a nullable union, does not compile. Give it the 3.1 document, which it reads right.

### NSwag

Refitter 2.4 writes its C# types with NSwag, so most of these apply to it too.

- Writes a type it never defines for an `allOf` that holds a `$ref` to a `oneOf`, as a described `$ref` often becomes, and for a `$ref` in a property, array item or map value to a component that is a `oneOf`, unless the first branch is a plain scalar. 3.1 has both problems too. Writing the `oneOf` of each component as an `anyOf` avoids them: NSwag then writes an empty class, and 55 of 67 real clients that failed compile.
- Reads only the first branch of a `oneOf` of objects in a property, from 3.1 too. The downgrader also writes one for an object joined with a union of objects, such as `Base.and(z.xor([Text, Image]))`, of which NSwag reads only `Base` from 3.1. `z.union()` helps, as it writes an `anyOf`.
- Writes an `allOf` of a `$ref` to an enum and a list of some of its values as a class that derives from the enum, which does not compile. So it does from 3.1.
- Reads a `oneOf` as its first branch, so the C# client throws on a value of another branch, such as of a `z.discriminatedUnion()`, and reads the `1.5` of a `boolean | number` as `true`. With a string first, as in `z.union([z.string(), z.number()])`, it reads a number as text.
- Does not compile a boolean `const` with a `default`, such as `z.literal(true).default(true)`, or a number one that is not whole. From 3.1 it does.
- Stops at a document with a bound over 7.9e28, as `z.float32()` and `z.float64()` write. `z.number().meta({ format: "float" })` has none.
- Its C# client does not compile a form field that is a `$ref` to a file, as ASP.NET writes an `IFormFile`, unless another field holds its file inline.
- Its C# client sends `false`, `0` or the first `enum` value for an optional boolean, number, enum or `const` left unset, unless `GenerateOptionalPropertiesAsNullable` is on. So it does from 3.1.
- Its C# client does not compile an `enum` of integers with one over 32 bits, such as Pydantic's `Literal[1, 5000000000]`, from 3.1 too. `json_schema_extra={"format": "int64"}` helps.
- Its C# client does not compile a response for a range of statuses, such as `4XX`, from 3.1 too.
- Its C# client does not compile a component named `Client`, as its own class has that name, from 3.1 too. Set `ClassName` to another one.
- Stops at an `x-enumDescriptions` that is an object, from 3.1 too. It reads only a list.
- Its C# client does not compile a response that lists a file before JSON, unless another operation returns only a file, from 3.1 too.
- Its C# client does not compile an optional header that is a date-time, or a header that is a list of a named enum, from 3.1 too.
- Its C# client throws on null in a property without a `type`, as `z.unknown()` writes. `nullable: true` there helps, but Ajv 8 refuses one without a `type`, so the output has none. 3.1 has the problem too.
- Its C# client throws on null in a property or whole response that is a nullable named `z.discriminatedUnion()`, such as `Pet.nullable()`. In a list or map it reads null. `type: "object"` and `nullable: true` there would help, but ogen fails on that. A `z.union([Cat, Dog, z.null()])` works, named or not. From 3.1 the client throws on null there too.
- Its C# client throws on null in a union of several objects and another type that lists null, such as `z.union([Cat, Dog, z.string(), z.null()])`, from 3.1 too. `z.union([Cat, Dog, z.string()]).nullable()` helps.
- Its C# client reads a component that takes any value, such as Pydantic's `JsonValue` or ASP.NET's `JsonElement`, as a class, so it throws on every value but an object. So it does from 3.1. For `JsonElement` and `JsonNode`, set `JsonLibrary` to `SystemTextJson`, name both in `ExcludedTypeNames`, and add `System.Text.Json` and `System.Text.Json.Nodes` to `AdditionalNamespaceUsages`.
- Its C# client reads a component that is an enum of strings and numbers, such as `z.literal(["a", 1])`, as an empty class, so it throws on every value. From 3.1 it reads each string as `0`. Inline, it reads both right.
- Its C# client sends the values of a string enum in a map, as `z.record(z.string(), z.enum([...]))` writes, as numbers. So it does from 3.1.
- Its C# client reads the `format: binary` that Pydantic's `bytes` becomes as base64, so it throws on other text in a JSON body. From 3.1 it reads the string.
- Its C# client does not throw on an error status of an operation with no `responses` or empty ones, since they become a `default` response. From 3.1 it throws on one with empty `responses`, and NSwag stops at a document with none.

### oapi-codegen 2.9

- Reads a number with no `format`, such as `z.number()`, as `float32`, so `1.23456789` becomes `1.2345679`. So it does from 3.1. `z.number().meta({ format: "double" })` keeps it whole.
- Names a Go type for each inline string enum and `const`, such as `DomainKind` for `Domain`'s `kind`, or `H41` for the second branch of `H4`. It fails when another schema has that name.
- Cannot send null for an optional property that is a nullable `$ref` or union, such as `.nullable().optional()`, as it drops it.
- Up to 2.8, it also stops on a nullable number, integer or boolean enum in a parameter or an inline object, and cannot read a parameter that is a nullable `$ref`.

### oapi-codegen-dd 3.77

- Reads a number as `float32`, as oapi-codegen does.
- Reads null as `0` or `false` in a required nullable number, integer or boolean.
- Types a nullable `$ref` as a union wrapper, which panics when it writes null.

### oazapfts 7.5, and RTK Query's `@rtk-query/codegen-openapi` 2.2, which uses it

- Writes a type that does not compile for an object with an optional property, or one of another type, beside `.catchall()`, such as `z.object({ id: z.number() }).catchall(z.string())`, from 3.1 too. `z.looseObject()` compiles.

### ogen 1.27

- Reads the null branch as a boolean, so it fails on a nullable union with another boolean. `ignore_not_implemented` skips the operation instead.
- Reads `format: byte`, such as `z.base64()`, as bytes. It writes an unset optional one as null, and fails on a union with one, also with `ignore_not_implemented`.
- Fails on a `$ref` with a sibling `default` or validation keyword to a schema with a `multipleOf`.
- Fails on an `allOf` of two objects when a property is any number in one and a whole number in the other, as Figma's API writes the `status` of an error: `{ type: "number" }` in a base schema and `{ type: "number", enum: [400] }` beside it. In 3.0 the second one is an `"integer"`, which ogen cannot join with a `"number"`. From 3.1 it reads this one, as both are a `"number"`.
- Fails on `default: null` for a nullable object, such as `z.record(z.string(), z.string()).nullable().default(null)`, or a nullable `$ref`, as Pydantic writes `Optional[User] = None` outside FastAPI, which leaves the default out. From 3.1 it reads one. `ignore_not_implemented` keeps the type and skips only the default.
- Fails on an `anyOf` with two branches of the same type, such as `z.union([Cat, Dog])` or `z.url().or(z.literal(""))`, from 3.1 too. It reads the `oneOf` of a `z.discriminatedUnion()`.
- Stops at a `oneOf` that holds itself, such as a recursive `z.discriminatedUnion()` or `z.xor()`, from 3.1 too, also with `ignore_not_implemented`. An `id` on every branch helps.
- Stops at an integer with a limit of 9223372036854775807, the largest 64-bit number. JavaScript cannot hold it, so the output has 9223372036854776000. Leave the limit out and keep `format: int64`, which means the same.
- Fails on a string with several patterns, such as `z.string().startsWith("a").endsWith("z")`, from 3.1 too, also with `ignore_not_implemented`. One pattern that checks all of them works.
- In 3.1, it fails on a `type` list with two types besides `"null"`.
- Fails on a parameter or form field that is a nullable array, and on a parameter or URL-encoded form field that is a nullable `$ref` to an array or object. From 3.1 it reads them.
- Fails on a typed oRPC error, whose two branches differ only in the value of `defined`.
- Stops at a schema with no `id` that holds itself in an operation whose path has a param, such as `/tree/{id}`, with `type name conflict: "Schema"`. An `id` helps.

### OpenAPI Generator

We tried 7.29. Look for your client below, and under [Several clients](#several-clients).

#### `aspnetcore`

- Rejects every object of a union whose `discriminator` has a `mapping`, from 3.1 too. The downgrader adds one where it is missing. Without the `discriminator`, as oRPC writes a `z.discriminatedUnion()`, it reads the union as one class with the fields of every branch, and so adds `"bark": false` to a cat.
- Rejects every value of a union other than of objects, such as `z.union([z.string(), z.number()])`, from 3.1 too, and of an enum of strings and numbers, such as `z.literal(["a", 1])`. From 3.1 it reads the strings of that enum, but `1` as `a`.

#### `csharp`

- Does not compile a whole response that is a described or nullable `$ref` to a named array or map, such as `Tags.nullable()`, where `Tags` is a named array, from 3.1 too.
- Does not compile a whole response that is a map of a nullable or described named type, such as `.output(z.record(z.string(), User.nullable()))`. From 3.1 it does. An object around the map helps.
- Does not compile a union with an `enum` in a branch, such as `z.union([z.literal("all"), z.number()])`. An `id` on the enum helps, or `--inline-schema-options RESOLVE_INLINE_ENUMS=true`, or `z.xor()` in a union of only strings, such as `z.xor([z.url(), z.literal("")])`. But with that option it does not compile a schema that is only null (`z.null()`), and neither do `java` and `python`.
- Does not compile a union of two arrays or two maps, such as `z.union([z.array(z.string()), z.array(z.number())])`, from 3.1 too. An array of a union, such as `z.array(z.union([z.string(), z.number()]))`, or a map of one compiles, but takes a mix of both types.
- Does not compile a union of two strings, such as `z.union([z.ipv4(), z.ipv6()])` or `z.union([z.file(), z.url()])`, from 3.1 too.
- Reads an array item or map value that is a nullable named tagged union, such as `z.array(Pet.nullable())`, where `Pet` is a named `z.discriminatedUnion()`, as one class with the fields of every branch, so it rejects all tags but one. With a `discriminator`, which oRPC does not write, it does not compile. From 3.1 it reads the first and compiles both.
- Does not compile a nullable union or named type as the `.catchall()` of an object with properties. From 3.1 it does.
- Does not compile `z.float32()`, from 3.1 too, as it writes the limits as a `decimal`.
- Does not compile a UUID with a `minLength` or `maxLength`, such as `z.uuid().max(36)`, from 3.1 too. Remove the limit, since a UUID always has 36 characters.
- Sends the C# names of an enum in an array or map, such as `Cat` for `"cat"` or `NUMBER_1` for `1`, and throws on a value that is no C# name, such as `"a-b"`. So it does from 3.1.
- Throws on null in an array or map of numbers, booleans, dates or an enum, such as `z.array(z.number().nullable())`, from 3.1 too.
- With `httpclient`, `restsharp` or `unityWebRequest`, reads a whole number as null in a union with a number, such as `1` for `z.union([z.string(), z.number()])`, from 3.1 too, and in a tuple such as `z.tuple([z.string(), z.number()])`, which it reads from 3.1. The default library reads both.
- With `httpclient` or `restsharp`, sends the C# names of a nullable enum of whole numbers, such as `NUMBER_5` for `5` with `z.literal(5).nullable()`, and throws on null where the property is required. From 3.1 it sends `5` for one literal, but text for more. With an `id` on the enum, it sends the numbers from 3.0.
- With `httpclient` or `restsharp`, does not compile a `default` of a nullable date or UUID, such as `z.uuid().nullable().default("…")`. From 3.1 it does.

#### `dart`

- Does not compile a `default` on an inline enum or literal, such as `z.enum(["a"]).default("a")`, or on a named string, from 3.1 too. An `id` on the enum helps.
- Throws on a value of a union of objects, such as a `z.discriminatedUnion()`, that lacks a property another branch requires, from 3.1 too.
- Throws on null in an array or map of strings, numbers or booleans, such as `z.array(z.string().nullable())`, or in a map of any value, and leaves it out of an array of objects, from 3.1 too.
- Does not compile an array of dates or maps, or a map of maps, from 3.1 too.
- Does not compile for most FastAPI APIs, from 3.1 too, since FastAPI documents its validation errors with an array of strings or integers, a union without an object.
- Does not compile a tuple of several types, such as `z.tuple([z.string(), z.number()])`, and leaves the string out of one with an object, such as `z.tuple([User, z.string()])`. From 3.1 it reads both as an array of any value.

#### `go`

- Does not compile a `default` on a date-time, such as `z.iso.datetime().default("2025-01-01T00:00:00Z")`, or on an object with properties, from 3.1 too. `z.record(z.enum(["a"]), z.string()).default({})` becomes such an object only in 3.0. Nor does it on a nullable enum, date-time or object, such as `z.enum(["a"]).nullable().default("a")`. Written as an `anyOf` with null, as Zod and Pydantic do, these compile from 3.1. An `id` on the enum helps, or `--inline-schema-options RESOLVE_INLINE_ENUMS=true`.
- Does not compile `default: null` on an inline union, such as `z.union([z.string(), z.int()]).nullable().default(null)` or Pydantic's `str | int | None = None` outside FastAPI, which leaves the default out. From 3.1 it does.
- Does not compile a nullable file or a union with a file, such as `z.file().nullable()` or `z.union([z.file(), z.url()])`. From 3.1 it does, but the file is a string. `z.file().optional()` compiles.
- Does not compile a union with a list or map of nullable strings, numbers, booleans or enums, such as `z.union([z.string(), z.array(z.string().nullable())])`, from 3.1 too.
- Does not compile an array item or map value that is a nullable named union with a `discriminator`, which oRPC does not write. From 3.1 it does. A `type: "object"` on the union helps, but then `typescript-fetch` does not compile it.
- Does not compile an operation whose whole response is a date, or a list or map of dates, such as oRPC's `.output(z.iso.datetime())`, unless a parameter is a date too. So it does from 3.1. An object with the date in a property compiles.
- Does not compile two named enums that share a value, from 3.1 too. Pass `enumClassPrefix=true`.
- Leaves out a required property of any value that is null, such as `z.unknown()`, from 3.1 too. So it does with `z.json()`, which it sends from 3.1.
- Returns a whole response that is a string, such as oRPC's `.output(z.string())`, as its JSON text with the quotes, and null there as the text `null`, or as `0` for a number, from 3.1 too. An object around the value helps, such as `z.object({ name: z.string().nullable() })`.

#### `go-server`, `go-gin-server` and `go-echo-server`

- Read no value of a union other than of objects, such as `z.union([z.string(), z.number()])`, from 3.1 too, nor of an enum of strings and numbers, such as `z.literal(["a", 1])`. From 3.1 they read the strings of that enum.
- An array of a nullable union with a `discriminator`, such as Pydantic's `list[Pet | None]`: `go-server` does not compile, from 3.1 too, and the others lose every field of each item, which they read from 3.1. Without the `discriminator`, as oRPC writes it, they read its objects.

#### `java`

- With `native`, compiles neither an array nor a map of a described `$ref` to a named `z.int()`. In 3.1, only the map value fails.
- With `native`, does not compile a `oneOf` with a map of numbers, dates, UUIDs or URLs, such as `z.array(Scores.nullable())`, where `Scores` is a named `z.record(z.string(), z.number())`. From 3.1 it does.
- With `native`, does not compile a named nullable map, such as `Tags.nullable()` with an `id` of its own, where `Tags` is a named `z.record(z.string(), z.string())`, from 3.1 too. In a property, one without that second `id` compiles.
- With `native`, coerces scalars before it picks the one branch of a `oneOf` that matches, so `string | number` rejects `1` and `"1"`, and a FastAPI validation error with an index in its `loc`, such as `["body", 0]`, throws. `apiClient.setObjectMapper(JSON.getDefault().getMapper())` helps, as that mapper does not coerce, and `jersey3` uses it from the start.
- With `native`, rejects a whole number such as `5` in a union with a number of `format: double` or `float`, such as `type: ["number", "string"]` with `format: double`, which ASP.NET writes for a `double`. From 3.1 it reads that one. `--type-mappings double=BigDecimal,float=BigDecimal` helps.
- With `native`, throws on every value of a `oneOf` of objects that only the names of their properties tell apart, such as `z.xor([z.strictObject({ a: z.string() }), z.strictObject({ b: z.string() })])` or a Rust enum by schemars, from 3.1 too. It reads every value of an `anyOf` of them, such as `z.union([z.object({ users: z.string() }), z.object({ error: z.string() })])`, as the first object, so `{ error: "a" }` loses its `error`, from 3.1 too. `failOnUnknownProperties=true` helps with both, but then a property that the document does not name throws too.
- Does not compile an `anyOf` with a map in a branch, such as `z.union([z.string(), z.record(z.string(), z.number())])`, with its default library `okhttp-gson`. Most other unions with a map become a `oneOf`, which compiles.
- With `okhttp-gson`, does not compile an inline `oneOf` of one type, such as `z.xor([z.email(), z.literal("")])`, nor with `native` one of fractions, a map of such a `oneOf`, or one in a query. `z.union()` helps with all.
- With `okhttp-gson`, does not compile a union with a `date` or `date-time`, such as `z.union([z.iso.datetime(), z.boolean()])`, from 3.1 too. `native` compiles it, but beside a number it reads the number as a date or throws. `z.string()` for the date helps with both.
- With `okhttp-gson`, does not compile a union with a URL either, such as `z.union([z.url(), z.number()])`, from 3.1 too. `--type-mappings URI=String` helps.
- With `okhttp-gson`, does not compile a union with a file, a `format: decimal`, or a list of lists, maps, dates or UUIDs, such as `z.union([z.string(), z.array(z.uuid())])`, from 3.1 too.
- With `okhttp-gson`, does not compile a union with a `format: uint64`, as ASP.NET writes a `ulong`. From 3.1 it compiles, but reads large numbers wrong. `--type-mappings BigInteger=Long` helps, but only for numbers up to 9223372036854775807.
- With `okhttp-gson`, loses the value of a named union, such as a `z.discriminatedUnion()`, in another union whose class name sorts before its own. So `Order` with `pet: z.union([Pet, z.string()])` sends `{"isNullable":false,"schemaType":"oneOf"}` for a `Pet`, from 3.1 too. In 3.0, `z.array(Pet.nullable())` is such a union as well. A name that sorts first, such as `APet`, helps.
- With `okhttp-gson`, throws on null in an array of a nullable `$ref`, such as `z.array(User.nullable())`, or of a nullable union. From 3.1 it reads null only where the `$ref` is to an enum.
- With `okhttp-gson`, throws on a list in a union of two lists or with a list of anything, such as `z.union([z.string(), z.array(z.unknown())])`, from 3.1 too. In that example, it reads a list of only numbers from 3.0.
- Does not compile a `default` on a named string, number, UUID or list, such as `Name.default("a")`, where `Name` is a `z.string()` with an `id`, from 3.1 too. Without the `id` it does.
- With `native`, throws when it sends an object that leaves out a property with no named properties and `default: {}`, such as `meta: dict = {}` of an older Pydantic. A nullable one works from 3.1. `additionalProperties: true` helps with both.
- Reads a fraction as a whole number in a union that names a whole number first, such as `2.5` as `2` for `z.union([z.literal(-1), z.number()])`. From 3.1 it reads `2.5`, and so it does from 3.0 with `z.number()` first.
- With `native` or `jersey3`, rejects null in a tuple with a nullable member.
- With `resttemplate`, `restclient`, `webclient`, `feign` or `rest-assured`, reads no value of a union of types, such as `z.union([z.string(), z.number()])`, from 3.1 too. All but `feign` also reject all tags of a `z.discriminatedUnion()` but one. From 3.0 they throw on an array or map of a nullable `$ref` to an enum and on a tuple of several types too. `jersey3` reads all of these.
- With `native`, throws on null as a whole response that is a nullable named union, such as `.output(Pet.nullable())`, from 3.1 too.
- With `native` or `jersey3`, throws on null in a property that is a nullable named union, such as `Pet.nullable()`, where `Pet` is a named `z.discriminatedUnion()`, from 3.1 too. An array of them reads null, but throws from 3.1.
- Throws on a string for a `oneOf` of a string and a plain `{ type: "object" }`, from 3.1 too, and with `okhttp-gson` on an object as well. `additionalProperties: true` on the object helps, but `swift6` does not compile that.
- With `jersey3`, rejects the map in a union with a map of strings, whole numbers, booleans or anything, such as `z.union([z.string(), z.record(z.string(), z.any())])`, which it reads from 3.1.
- With `native`, does not compile a named string or a record in a query with `style: deepObject`, as oRPC 1.x writes them, from 3.1 too.

#### `javascript`

- Writes no model for an `anyOf`, so it throws on every value of a union whose branches can take the same value, such as `z.url().or(z.literal(""))`, `z.union([Cat, User])` or `z.array(Pet.nullable())`, where `Pet` is a named `z.discriminatedUnion()`. From 3.1, where most unions are an `anyOf`, it also throws on `z.union([z.string(), z.number()])`.
- Reads no value of a named enum of strings and numbers, such as `z.literal(["a", 1])` with an `id`. From 3.1 it does. Without the `id` it works.
- Rejects a whole number in a union with a number, such as `1` for `z.union([z.string(), z.number()])`. `z.int()` works.

#### `jaxrs-cxf`, `jaxrs-spec` and other Java servers

- Read no union of strings and numbers, such as `z.union([z.string(), z.number()])`, from 3.1 too, and no enum of both, such as `z.literal(["a", 1])`, of which they read the strings from 3.1.

#### `kotlin`

- Sends a number with no `format`, such as `z.number()`, as a string, which `z.number().meta({ format: "double" })` helps, and it rejects every value of a union, such as `z.union([z.string(), z.number()])`. So it does from 3.1. It also rejects every tuple of several types, which it reads from 3.1. With `serializationLibrary=kotlinx_serialization` and `generateOneOfAnyOfWrappers=true` it reads unions, but then does not compile one with a URL, a UUID or a number with no `format`, nor any `z.looseObject()`.
- With `serializationLibrary=gson` and `generateOneOfAnyOfWrappers=true`, reads such a union and tuple, but does not compile a number literal or a union with a URL, a map or a list of anything, and throws on null for a nullable enum or object, from 3.1 too.
- With `serializationLibrary=jackson`, sends a number as one and reads enums of numbers. But it leaves out the properties that the schema names when it sends an object that allows others, such as a `z.looseObject()`, from 3.1 too. With `gson`, it throws on every such object.
- Rejects every value of an enum of numbers, which `z.literal(5)` becomes too. In 3.1 it does so for one with `type: "integer"`, and does not compile Zod's literal.
- Rejects every value in an array or map of a nullable named string, number, enum or array, such as `z.array(Color.nullable())`, and so does `kotlin-spring`. From 3.1 they read them. In an array, a nullable enum with no `id` works.
- Does not compile an array of numbers with a default, such as `z.array(z.number()).default([1])`, from 3.1 too. `z.number().meta({ format: "double" })` helps.
- Does not compile an array or map in a header, or an array or map of an enum in a form, such as `z.array(z.enum(["a"]))`, from 3.1 too.
- Throws on every value of an object with a file, as Pydantic's `bytes` becomes, in a JSON body, from 3.1 too.

#### `perl`

- Reads each value of a union with no object as `{}`, such as `"a"` for `z.union([z.string(), z.number()])`, and throws on an any value such as `z.unknown()`, from 3.1 too.
- Reads only from 3.1 an enum of strings and numbers, such as `z.literal(["a", 1])`, and an array of a nullable union with a `discriminator`, such as `z.array(Pet.nullable())`.

#### `php`

- `php-nextgen` reads most of what `php` loses, such as `z.union([z.string(), z.number()])`, `z.tuple([z.string(), z.number()])` and `z.literal(["a", 1])`. It writes a file that PHP cannot parse for a form field that is a nullable map, such as `z.record(z.string(), z.string()).nullable()`, from 3.1 too, and for a whole body that is a union of only strings or only numbers, from 3.0 only.
- Reads a union of objects as one class with the fields of every branch, so it rejects all tags of a `z.discriminatedUnion()` but one, from 3.1 too, except for a `const` with no `type`, as Valibot writes it.
- Throws on an array or map of a described `$ref` to an object, enum, integer or boolean, such as `z.array(User.describe("a"))`, from 3.1 only on the map.

#### `python`

- Matches a property's `pattern` only from the start of the text, so it rejects `a@b` for `z.string().includes("@")`, from 3.1 too. `z.string().regex(/.*@/)` helps.
- Throws on a list or map of a union of types when it is a branch of another union, such as `z.union([z.string(), z.array(z.union([z.string(), z.number()]))])`, or a list or map of objects with a union of types in a property, from 3.1 too. It also throws on a tuple of several types as such a branch, but reads that one from 3.1.
- Reads a list of objects of several kinds when it is a branch of another union, such as `z.union([z.string(), z.array(z.discriminatedUnion("type", [Text, Image]))])`, but sends keys of its own wrapper class, such as `"oneof_schema_1_validator"`, for each object, from 3.1 too. It does the same with a union of objects in a property of such a list's objects.

#### `python-fastapi`

- Answers 422 to every value of a union of types, such as `z.union([z.string(), z.number()])`, and 500 to a `z.xor()` of objects, from 3.1 too. It also answers 422 to every tuple of several types, which it reads from 3.1.
- Answers 500 to every array or map of a nullable `$ref` to an object, such as `z.array(User.nullable())`, which it reads from 3.1. Without an `id` on the object, it reads them.
- Answers 500 to every `z.uuid()`, `z.iso.date()` and `z.iso.datetime()`, as it checks their `pattern` on an object, and imports a class that does not exist for a `z.looseObject()`, from 3.1 too.

#### `ruby`

- `ruby-nextgen` reads most of what `ruby` loses, but not a list or map of any value in a union, such as `z.union([z.string(), z.array(z.unknown())])`. It sends an object that allows other keys, such as `z.looseObject({ a: z.string() })`, as `{}` where it is a property of another object, from 3.1 too.
- Reads null in an array or map of strings, numbers or booleans, such as `z.array(z.string().nullable())`, as `""`, `0` or `false`, from 3.1 too.
- Throws on an array or map of a named array or map, such as `z.array(Tags)`, where `Tags` is a named array, from 3.1 too.
- Rejects a whole number in a union with a number, such as `1` for `z.union([z.string(), z.number()])`, and a list or map of any value in a union, such as `z.union([z.string(), z.array(z.unknown())])`, from 3.1 too. But from 3.1 it reads the whole number of Pydantic's `str | int | float`. It also leaves a whole number out of a tuple, such as `z.tuple([z.string(), z.number()])`, but keeps it from 3.1.
- Reads an object with a property that the schema does not name as null, where the schema is a nullable `$ref` in an array or a map. From 3.1 it leaves out only that property, but rejects `z.literal(true)`, which it reads from 3.0.

#### `rust`

- Does not compile a `oneOf` with an array whose `title` has a space.
- Does not compile a union of an object and two documented strings, as utoipa writes a Rust enum with two plain variants, from 3.1 too.
- Does not compile a union with a list of maps, dates, UUIDs, files or anything, such as `z.union([z.string(), z.array(z.any())])` or the `extra` of each validation error in a Litestar API. From 3.1 it compiles, but the union is an empty struct that rejects every value. A `title` on the list helps, such as `z.array(z.any()).meta({ title: "Items" })`.
- Rejects every value of a string with known values, such as `z.union([z.string(), z.enum(["small", "large"])])`, as of any union of only strings. `z.string().meta({ examples: ["small", "large"] })` helps. `--openapi-normalizer SIMPLIFY_ANYOF_STRING_AND_ENUM_STRING=true` does not, as only the two values of the enum are left.
- Rejects every value of an array of a number literal or number enum, such as `z.array(z.literal(5))`, of a map of any enum, such as `z.record(z.string(), z.enum(["a"]))`, and in a property of one with a fraction, such as `z.literal(1.5)`, from 3.1 too. It reads `z.literal(5)` in a property only from 3.0. `--inline-schema-options RESOLVE_INLINE_ENUMS=true` helps with the array and the map.
- Rejects every value of a component that is an enum of strings and numbers, such as a named `z.literal(["a", 1])`. From 3.1 it reads the strings, and inline it reads both. A `oneOf` would help, but NSwag does not compile one of only enums.
- Rejects null in an array or map, such as `z.array(z.string().nullable())`, from 3.1 too, and in a tuple with a nullable member, which it reads from 3.1.
- Rejects every value in an array of a nullable named tagged union, such as `z.array(Pet.nullable())`, where `Pet` is a named `z.discriminatedUnion()`. From 3.1 it rejects only the null.
- Does not compile an object, map, union or any value in a multipart form, such as `z.object({ file: z.file(), user: User })`, or an array of anything but strings in a header, from 3.1 too. From 3.0 this also holds for a tuple of several types in a multipart form or query.
- Throws on null as a whole response, such as `.output(User.nullable())`, from 3.1 too. An object around the value helps, such as `z.object({ user: User.nullable() })`.

#### `rust-axum`

- Does not compile a date with a `pattern`, such as `z.iso.datetime()` or `z.iso.date()`, or a union with a date, from 3.1 too. `--type-mappings DateTime=String,date=String` helps.
- Does not compile an array or map of a named array of strings, such as `z.array(Tags)`, from 3.1 too. `--generate-alias-as-model` helps, but then an array that holds itself does not compile.
- Does not compile an object that holds itself in a property or union, such as `{ next: Node.optional() }`, from 3.1 too. In an array or map it works.
- Rejects null in an array or map, such as `z.array(z.string().nullable())`, from 3.1 too.

#### `rust-server`

- Writes no code for an array of a described `$ref` to an object or enum, such as `z.array(User.describe("a"))`.

#### `spring` and `kotlin-spring`

- Read no union of types, such as `z.union([z.string(), z.number()])`, from 3.1 too, and a union of objects only with a `discriminator`, with which `kotlin-spring` does not compile it.
- Throw on every array or map of a nullable `$ref` to an object, such as `z.array(User.nullable())`, which they read from 3.1. Without an `id` on the object, they read it. An array of a nullable union with a `discriminator` does not compile, which it does from 3.1 in `spring`.
- `useDeductionForOneOfInterfaces=true` makes them read such an array or map, and a `oneOf` of objects without a `discriminator`, as a `z.discriminatedUnion()` is. But if an array or map holds a nullable `$ref` to an enum, they then throw on that enum everywhere. In `spring`, `useOneOfInterfaces=false` helps without that cost, but then no union with a `discriminator` is read.
- Throw on every tuple of several types, such as `z.tuple([z.string(), z.number()])`, which they read from 3.1.
- `kotlin-spring` leaves out the properties that the schema names when it sends an object that allows others, such as a `z.looseObject()`, from 3.1 too.

#### `swift6`

- Does not compile a union with a map of strings, whole numbers, booleans, anything or lists of these, or a list of such maps, such as `z.union([z.string(), z.record(z.string(), z.any())])`. From 3.1 it compiles, but the union is an empty struct. An `id` on the map and `--generate-alias-as-model` help.
- Does not compile an array or map of a named array or map, such as `z.array(Tags)`, where `Tags` is a named array, from 3.1 too, unless you pass `--generate-alias-as-model`.
- Does not compile an array of a number literal or an enum of numbers, such as `z.array(z.literal(5))`, from 3.1 too.
- Throws on null in an array of a nullable named union, such as `Pet.nullable()`, where `Pet` is a named `z.discriminatedUnion()`. From 3.1 it does not.
- Sends a `date`, such as `z.iso.date()`, with a time, from 3.1 too. `useCustomDateWithoutTime=true` helps.

#### `typescript`

- Throws on every value of a `oneOf` with no `discriminator`, as `z.union([User, z.string()])`, `z.union([z.string(), z.number()])` and the items of `z.array(User.nullable())` become. From 3.1 it reads the objects, and any other value as `{}`. `typescript-fetch` reads all of them.

#### `typescript-fetch`

- Does not compile a parameter that is a described or nullable `$ref` to a named array, such as `Tags.nullable()`, where `Tags` is a named array, from 3.1 too.
- Does not compile a union with a list of a named `oneOf`, such as `z.union([z.string(), z.array(Part)])`, where `Part` is a named `z.discriminatedUnion()`, or a union with a list of an inline one, such as `z.union([z.string(), z.array(z.union([z.string(), z.int()]))])`, also with an object in the inner one. From 3.1 it compiles, but the union is an empty class. `z.union()` in place of the `z.discriminatedUnion()` compiles, and the other clients of OpenAPI Generator that we tried read it as well. The same goes for a list or map of a nullable inline one, such as `z.array(z.discriminatedUnion("type", [Text, Image]).nullable())`, and with `z.union()` the `python` client reads null there too. Nor does it compile a nullable union or named type as the `.catchall()` of an object with properties. Nor, from 3.1 too, a `oneOf` that holds a union with a `discriminator`, as Pydantic writes nested tagged unions.
- Reads a list of lists, or a list with null in it, as `{}` in a union, such as `z.union([z.string(), z.array(z.array(z.number()))])`. From 3.1 it keeps the list, but not in a union with an object.
- Does not compile an inline union of a date and another type, such as `z.union([z.iso.datetime(), z.number()])`, also in a list or tuple, but does with an object in it. From 3.1 it compiles, but the union is an empty class.
- Does not compile a query parameter that is an object with other keys, such as `z.looseObject({ a: z.string() })`, from 3.1 too.
- Does not compile a whole body that is a list of lists or maps of objects or unions, such as oRPC's `.input(z.array(z.array(User)))`, from 3.1 too. From 3.0 this also holds for a list of tuples of several types, such as `z.array(z.tuple([z.string(), z.number()]))`. An object around the list helps.
- Does not compile an inline `oneOf` of only integers, such as `z.xor([z.literal(-1), z.int().min(1)])`. From 3.1 it compiles, and so does an `anyOf`, as `z.union()` writes.
- Does not compile an inline union with a set (`uniqueItems: true`), such as `z.union([z.set(z.string()), z.number()])`, but does with an object in it. From 3.1 it compiles, but the union is an empty class. It compiles without `uniqueItems`.
- Throws on a value of a `z.union()` of objects that lacks a required list or map of objects of another branch, such as `{ error: "a" }` for `z.union([z.object({ users: z.array(User) }), z.object({ error: z.string() })])`, from 3.1 too, and from 3.0 also if it lacks a required tuple of several types. `z.xor()` and `z.discriminatedUnion()` work.
- Throws on null as a whole response that is a nullable list of objects, such as `.output(z.array(User).nullable())`, from 3.1 too. An object around the list helps.

#### Several clients

- `python`, and `java` with `native`, throw on every typed oRPC error, as they find both branches to match: only the value of `defined` tells them apart. The oRPC option `errorResponseBodySchema: (errors, status, defaultSchema) => ({ anyOf: defaultSchema().oneOf })` helps in `python`, and `--openapi-normalizer SIMPLIFY_BOOLEAN_ENUM=false` in `java`.
- `typescript-fetch` reads a union told apart only by `true` or `false` as the first branch whose required fields are there, so `{ ok: false, error }` can lose an optional `error`. From 3.1 it reads the right one. `--openapi-normalizer SIMPLIFY_BOOLEAN_ENUM=false` helps.
- Every client stops at a `default` that is no full date-time, such as Pydantic's `at: datetime = datetime(2025, 1, 1)`, which has no time zone. `--skip-validate-spec` helps, as the client then leaves the default out. From 3.1 `python` and `typescript-fetch` do so by themselves, while `java` and `go` do not compile it.
- `java` and `go` do not compile a `default` beside a union, such as `z.union([z.string(), z.number()]).default("a")` or `z.url().or(z.literal("")).default("")`, from 3.1 too. Nor does `java` compile one on any value, such as `z.unknown().default("a")`, nor `go` one on any value or a map in a parameter.
- `python-flask`, `python-aiohttp` and `scala-http4s` stop at a nullable string enum written inline, and `scala-http4s` also at a body or parameter that is only null.
- `kotlin`, `kotlin-spring`, `kotlin-server`, `go`, `rust`, and up to 7.28 `java` read an integer with no `format`, such as `z.int()`, as 32-bit, and so does Kiota. `go` then does not compile one in a parameter, as its limits need 64 bits. `z.int().meta({ format: "int64" })` helps, but Hey API's Zod schemas read that as a `bigint`.
- `spring`, the `jaxrs-*` servers, `java-play-framework`, `java-camel`, `java-micronaut-client`, and `java` with `useBeanValidation=true` do not compile an array or map of whole numbers, such as `z.array(z.int())`, from 3.1 too, as they write its limits without the `L` that Java needs. `z.int().meta({ format: "int64" })` helps. So does `useBeanValidation=false`, but the code then checks no limit at all.
- `go`, `go-server`, `go-gin-server` and `go-echo-server` read a number with no `format`, such as `z.number()`, as `float32`, which keeps about seven digits. So they do from 3.1. `z.number().meta({ format: "double" })` helps.
- A named string with two patterns, such as `z.string().regex(/a/).regex(/b/)`, breaks some clients: `go` and `rust` do not compile a `$ref` to one, `java` and `csharp` no parameter that is one, `java` with `native` also no map of it or union with it, and `python` writes a package that does not import if one is a whole body or response. `typescript-fetch` loses the value of one in a union. Written inline it works.
- Most clients cannot send an array in a query with `style: deepObject`, as oRPC writes each one, from 3.1 too. `typescript-fetch`, `typescript-axios`, `javascript`, `java`, `kotlin`, `csharp`, `rust`, `ruby` and `dart` send `v=a,b`, and `python` takes only a list of lists. Rename the parameter from `v` to `v[]` and give it `style: form`, which oRPC also reads.
- `csharp` and `rust` read no value of a union with a `discriminator` whose tags are numbers, `true` or `false`, such as Pydantic's `Literal[1]`, from 3.1 too. `java` reads numbers, but `true` and `false` only from 3.1.
- `typescript-axios`, `typescript-angular`, `typescript-node`, `typescript-nestjs` and `typescript` do not compile a parameter that is an array or map of a named array, such as `z.array(Tags)`, where `Tags` is a named array, from 3.1 too.
- `typescript-axios` sends an object in a query with `style: deepObject` as `a=1` in place of `v[a]=1`, and `rust` does not compile one, from 3.1 too.
- `go`, `java` and `typescript-fetch` do not compile a `multipart/form-data` response, as oRPC 2.0 writes an object with a file, from 3.1 too. Nor does `java` compile an operation with two inline bodies, one of JSON and one of a form. Pass `--global-property skipFormModel=false`.
- Several clients cannot send a union of several types, such as `z.union([z.string(), z.number()])`, in a query, path or header, from 3.1 too. `go`, `java`, `kotlin` and `csharp` send its class as text, such as `v=QVParameter value`, but in a query `kotlin` leaves out any union, also one of only strings, and `java` with `native` sends `one_of_0=a`. `rust` takes text there, but sends an optional query parameter with quotes around it, and does not compile a list of such a union in a query, or a required one in a `multipart/form-data` body. `python`, `ruby` and the TypeScript clients send it right. The same holds for an array of such a union, and from 3.0 also for a tuple of several types or an array of a nullable `$ref` to an enum. `z.string()` in its place helps, as each value is text there.
- `typescript-fetch` and `typescript-axios` send a union in a `multipart/form-data` body, such as `z.union([z.string(), z.number()])`, as a file that holds its JSON, so `a` arrives as `"a"` in a file. In an `application/x-www-form-urlencoded` body, `typescript-fetch` sends a union, an object or a map as the text `[object Blob]`. So they do from 3.1. One type in place of the union, such as `z.string()`, helps.
- `python`, `go`, `java`, `csharp` and `rust` read no value of a named `oneOf` of one type, such as a named `z.xor([z.email(), z.literal("")])`. From 3.1, `go` and `csharp` read most and `python` and `java` some. `z.union()` helps, but not in `csharp` and `rust`.
- `rust`, `swift6`, `kotlin` and the TypeScript clients write an `anyOf` of objects, such as `z.union([Cat, Dog])`, as one class with the fields of every branch, so `rust` rejects every value. So they do from 3.1. `z.discriminatedUnion()` writes a `oneOf`, which all but `kotlin` read as `Cat | Dog`.
- The same clients read any other union with an object that stays an `anyOf` as that object, such as `z.union([Pet, z.iso.date()])`, so a date becomes `{}` in `typescript-fetch`. So they read one of another type and several objects, such as `z.union([z.string(), Text, Image])`, where `rust` rejects a string and `typescript-fetch` sends it as `{}`. `z.xor([z.string(), Text, Image])` helps `rust` and `typescript-fetch`, as it writes a `oneOf`. But then `java` rejects objects that no literal tag tells apart, and NSwag reads only the string.
- `php` throws on every object with a property that is a number literal or enum with a `default`, such as `z.literal(1).default(1)`. `ruby` throws when the object leaves that property out. Both do so from 3.1 too, unless null is allowed. An `id` helps, such as `z.literal(1).meta({ id: "Version" }).default(1)`.
- `go` and `ruby` leave out a list or map that is null, also a required one, such as `z.array(z.string()).nullable()`, so a server that checks the request rejects it. From 3.1 they do so too. In `ruby`, setting it after the constructor sends null: `pet.tags = nil`. For `go`, have the server take `z.array(z.string()).nullish()`.
- `go` and `python` read only objects, and `php` puts each other value in a list, in a list or map of any value that an object takes from a component through an `allOf`, such as the `z.array(z.unknown())` of a named `Base` in `Base.and(z.object({ name: z.string() }))`. From 3.1 they read all values. `Base.extend({ name: z.string() })` helps.
- `rust` and `php` read a union of an object and any value, such as `z.union([User, z.unknown()])`, as if it had only the object, and `ruby` takes only objects. So do `go`, `java`, `python` and `csharp` from 3.1. Beside no object, such as `z.union([z.string(), z.unknown()])`, all seven read only the other branches, from 3.1 too. `z.unknown()` alone helps.
- `python` and `typescript-fetch` lose the other keys of an object joined with a record, such as `Base.and(z.record(z.string(), z.string()))`, and `go` fails on them, from 3.1 too. `Base.catchall(z.string())` or `z.looseObject()` helps. In a response it also corrects the document, as Zod forbids the other keys there.
- `typescript-fetch`, `typescript-axios` and `typescript-angular` type an array item or map value that is a nullable named tagged union, such as `z.array(Pet.nullable())`, where `Pet` is a named `z.discriminatedUnion()`, as one object with the fields of every branch, or in `typescript-fetch` with a `discriminator` as an empty interface. The values stay as they are. From 3.1 the first is a `Pet | null`.
- `typescript-fetch` does not compile most unions with a `discriminator` that are an `anyOf`, and `rust` requires the fields of all branches there. So they do from 3.1 with a `mapping`, which the downgrader adds. Without one, `typescript-fetch` compiles and `rust` does not. A `oneOf` becomes an `anyOf` if a branch loses a condition, such as the order of a tuple or a required `readOnly` property, and the tag is optional, as Pydantic's `kind: Literal["cat"] = "cat"` is, or any string, as springdoc and drf-spectacular write one. With a required tag that is a literal, such as `ChoiceField(choices=["cat"])` in Django, it stays a `oneOf`.
- `rust`, `swift6`, `kotlin` and the TypeScript clients write a union of only strings or only numbers, such as `z.url().or(z.literal(""))`, `z.union([z.ipv4(), z.ipv6()])`, or ArkType 2's `string.uuid`, as an empty class, so `swift6` loses the value, and `rust` and `kotlin` reject it. So they do from 3.1. `z.url().or(z.literal("")).meta({ type: "string", anyOf: undefined })` helps, but leaves only `type: "string"`. In `rust`, `z.xor([z.url(), z.literal("")])` helps too.
- Most clients name the model of a union after its `title`. With a space in it, as in the `Pet Food` that Pydantic gives a property `pet_food: PetFood | str`, it replaces a component `PetFood`, from 3.1 too, and `typescript-fetch` does not compile. Nor does it when only the case differs, as in the `Petfood` of `petFood: PetFood | str`. Another `title` helps.
- `php` reads a value of a union other than of objects, such as `z.union([z.string(), z.number()])`, as an empty object, and `dart` does not compile a union without an object, both from 3.1 too. So `php` also loses the values of a tuple of several types, such as `z.tuple([z.string(), z.number()])`, of an enum of strings and numbers, such as `z.literal(["a", 1])`, and of a list or map of a nullable named string, number or list, such as `z.array(Id.nullable())`. From 3.1 it reads the tuple, the strings of the enum, and the list or map. For a union of only strings, `z.xor()` helps in `php`. `typescript-node` reads the same unions as `{}`, from 3.1 too, and also loses the values of the enum, which it reads from 3.1.
- `go`, `java` and `csharp` throw on a decimal in a string, `{ type: "string", format: "decimal" }`, as Django REST framework writes a `DecimalField`, and `php` and `ruby` read it as a number, from 3.1 too. With a `pattern`, which that field also has, `csharp` does not compile and `ruby` throws. `--type-mappings decimal=string` helps.
- `csharp` does not compile a `date` or `date-time` with a `pattern`, as Zod writes `z.iso.date()` and `z.iso.datetime()`, `php` rejects every value of one, and `ruby` throws on one, from 3.1 too.
- `csharp`, `ruby`, `php` and `rust` leave out the properties that an object does not name, as `z.looseObject()` allows, from 3.1 too.
- `csharp`, `php`, `python`, `rust`, `kotlin` and `dart` fail on an array or map of arrays of an enum, such as `z.record(z.string(), z.array(z.enum(["a"])))`, and `kotlin` and `dart` on a map of an enum. With an `id` on the enum, `csharp`, `php`, `rust` and `kotlin` read it.
- `php` and `python` reject null in an array or map of an inline nullable enum, such as `z.array(z.enum(["a"]).nullable())`, from 3.1 too. `--inline-schema-options RESOLVE_INLINE_ENUMS=true` helps with an array in `python`, but not in a document with a schema that is only null.
- In an object that extends another, clients lose the type of a list or map of a described named one, such as `z.intersection(Base, z.object({ ids: z.array(Id.describe("a")) }))`: `rust` and `java` do not compile one of strings or numbers, and most clients write a named enum there as an object with no fields. From 3.1 `java` compiles, and only maps fail in the others.
- `go`, `java`, `kotlin`, `csharp` and `rust` do not compile a whole body that is a union of only strings or only numbers, such as `z.union([z.email(), z.literal("")])` or `z.union([z.literal(-1), z.number()])`, and the package of `javascript` does not import. From 3.1 all of them compile or import.
- `rust` leaves `chrono` out of `Cargo.toml` when a `date-time` is in no property, such as in a union or as a whole body. It also leaves out `uuid` for a UUID there or in an array in a query, from 3.1 too. `go` does not compile a `date-time` as a whole response, nor an array or map of it, nor an array of it in a query.

**A nullable `$ref` to an enum**, as an array item or map value, becomes a class for the `oneOf`. We tried it with a number enum.

- Rejects every number: `spring`, `kotlin-spring`, `go-gin-server`, `go-echo-server`, `haskell-http-client`, `python-fastapi`, `kotlin`. `typescript-node` and `php` read each as `{}`.
- Does not compile: `dart`, `csharp` with `httpclient` or `restsharp`, `cpp-restsdk`, `cpp-pistache-server`, `typescript-redux-query`, `dart-dio` with `json_serializable`, `scala-sttp4`, `kotlin` with Gson and `generateOneOfAnyOfWrappers`, and `java` with `useOneOfInterfaces`.

**Null in an array item or map value** that is a nullable `$ref` is left out of a map's type in `swift5`, and up to 7.27 out of the types of the TypeScript clients. `python` rejects null there when the `$ref` is to an enum, or, from 3.1 too, to a union of objects, and `python-pydantic-v1` rejects every such map. `python` and `go` also throw on null there in a nullable union of types, such as `z.array(z.union([z.string(), z.number()]).nullable())` or Pydantic's `list[str | float | None]`, and in a tuple with a nullable member, which they read from 3.1. Writing that `oneOf` as an `anyOf` helps, but costs `typescript-fetch` the type. `java` rejects null as an array item there, also when the `$ref` is to a nullable union, and so it does from 3.1. `go` reads null in an array or map of a nullable `$ref` to an object, an enum, or a union without a `discriminator`, but fails to send it. From 3.1 it sends it. Null there throws in `go` for an inline object with a required property, such as `z.array(z.object({ id: z.string() }).nullable())`, from 3.1 too.

**`format: byte`**, such as `z.base64()`:

- `rust` and `spring` do not compile a required nullable one, and `rust-axum` none that is nullable and has a `pattern`.
- `kotlin` with `kotlinx_serialization` reads it as an array of numbers.
- `python` types it as `bytes | str`, but fails to send `bytes`. Give it the base64 string.
- `csharp` does not compile a union with one, nor does `java` with `okhttp-gson` one that stays an `anyOf`, such as `z.base64().or(z.literal(""))`, or one with an array of them. From 3.1 they do.

### openapi-client-axios-typegen 7.8

- Types a schema with a `not` as `void`, so a property, array item, or map value that is only null refuses null. From 3.1 it takes null.
- Stops at an object that forbids other keys joined with a record, such as `z.strictObject({ ... }).and(z.record(z.string(), z.string()))`, from 3.1 too. `z.object({ ... }).catchall(z.string())` works.

### openapi-codegen (TypeScript)

- Before 12, it types the null branch as `any`, so a nullable `$ref` or union becomes `any`.
- 12.1 leaves null out of a nullable file. In 3.1, it types a `type` list as `void`.

### openapi-generator-plus 2.23

- Its TypeScript clients read the null branch as a boolean, and give a nullable enum a `Null = 'null'` member.
- Rejects `openapi: 3.0.4`, so set `3.0.3`. In 3.1, it stops on a `const` with no `type`, as Valibot and ArkType write a literal.

### openapi-python-client 0.30

- Drops a model or an operation that holds a `default` other than null beside a `$ref`, such as `.default()` on a schema with an id.
- Drops a model with a nullable boolean literal, such as `z.literal(true).nullable()`, or a decimal one, such as `z.literal(2.5)`, and writes three equal classes for any other nullable enum.
- Cannot parse a nullable extended reference, such as `User.extend({ ... }).nullable()` in Hono, that is a shared schema of its own. In a property it can.
- Reads a boolean `const` as any boolean, so it can read a value of a union tagged with `true` and `false` as the wrong object.
- Drops an operation with an array in a header, or with a union that holds itself, such as a filter with `and` and `or`, from 3.1 too.
- Stops at a 3.1 document with `items: false`, as oRPC writes a `z.tuple()`. From 3.0 it reads the tuple.
- Reads the `format: binary` that Pydantic's `bytes` becomes as a file, so it throws on the string in a JSON body. From 3.1 it reads the string.

### openapi-to-graphql 3.0 (3.0 only)

- Stops at the null in the `enum` of a nullable enum, and at a nullable `$ref` to an enum. Removing null from each `enum`, and an `enum` left empty, avoids both: it then takes 34 of 56 documents instead of 16.

### openapi-typescript-codegen 0.32

- Writes the enum of a property under the property's name, so one on a property named `object`, such as `object: z.literal("list")`, does not compile. Pass `--useUnionTypes`.

### openapi-zod-client 1.18

- Writes a nullable string enum as `z.enum(["a", "b", null])`, which runs but does not type-check.
- Leaves null out of a union branch with `nullable: true`, and out of a component with it, except where a bare `$ref` to that component is a property, a parameter, a body or a response.
- Rejects `openapi: 3.1.2`, so set `3.1.1` to give it 3.1.
- Escapes the backslash of a `\/` in a `pattern` again, as `z.cidrv4()` writes one, so the file has a syntax error.
- Calls `z.instanceof(File).max()` for a file with a `maxLength`, such as `z.file().max(1000)`, so the file it writes throws on import, from 3.1 too. Remove the limit.
- Calls `.int()` on a union of only integers, as Pydantic writes `Literal[-1] | PositiveInt`, so the file it writes throws on import. From 3.1 it does not. Remove the `type` beside the union.

### openapi2aspida 0.24

- Writes nothing for the null branch, as in `reply: Reply |  | null`, so a nullable `$ref`, or a nullable union, does not compile. From 3.1 it does, but leaves out each property with a `type` list or a `const`.

### Orval 8.57

- Writes nothing for a 3.0 document with a mistake that it lets pass in 3.1, such as a `discriminator` that is a string. The error it prints names the place to correct.
- The file that its Zod client writes throws on import for a string with three patterns, and for a nullable one with two, such as `z.string().regex(/a/).regex(/b/).nullable()`. From 3.1 it does not. One pattern that checks all of them works.
- Its Zod client leaves null out of a nullable array that is a whole body or response, such as `z.array(z.string()).nullable()`. From 3.1 it does not.
- Types a component that takes any value as an empty interface, which leaves out null, from 3.1 too. In 3.0, `z.json()` becomes such a component. An inline `z.unknown()` keeps null.
- Does not compile a record of literals of two types, such as `z.record(z.string(), z.literal(["a", 1]))`, or of a nullable `$ref` to an enum, such as `z.record(z.string(), Color.nullable())`. From 3.1 it does.
- Does not compile a form field that is a nullable `$ref` to an array or object, such as `z.object({ tags: Tags.nullable() })` with a named `Tags`, a described `$ref` to an array or a nullable string, a list of described `$ref`s to a number or boolean or of nullable ones to an object, or a named `z.json()`. From 3.1 it does.
- Types each event of a `text/event-stream` or `application/x-ndjson` as the array of events that a 3.2 `itemSchema` becomes, as [Hey API](#hey-api) does. From 3.2 it does not.
- Its `fetch` client sends a nullable array in a query, such as FastAPI's `tags: list[str] | None`, as `tags=a,b`, not `tags=a&tags=b`. From 3.1 it repeats the name, unless null is in a `type` list.

### progenitor 0.17 (3.0 only)

- Stops at most unions with two branches that take the same type, such as `z.url().or(z.literal(""))`, unless they take objects. It reads the others, such as one with a date, as a struct, which takes only objects.
- Reads a nullable `$ref` as an enum of the type and null, not as an `Option`, and names it after the property. For a property `profile` of `User` and a component `UserProfile`, it stops, or leaves out null if `UserProfile` comes first.

### `@sap-cloud-sdk/openapi-generator` 4.10

- Fails on the null branch, and on a nullable enum.
- Reads `nullable: true` only on a property or a component, so any other nullable schema leaves out null.

### space_gen 1.6

- Fails to read null in a required nullable `$ref` or union, and any value of a nullable `$ref` to a plain string. In 3.1, it stops on a boolean schema, such as a tuple's `items: false`.

### Speakeasy

- Read the string null branch of 0.11 as any string, and a nullable union of scalars with a string as `any`. We have not tried the boolean one.
- Fails on a recursive component with a property that is the null branch alone.

### Swagger Codegen 3.0.86 (3.0 only)

- Writes a union as an empty type in `java`, `csharp`, `go` and `php`, and so the `oneOf` that a nullable `$ref` becomes.
- `java` does not compile an `allOf` with a `$ref` to an enum or a union, as a described `$ref` becomes.
- OpenAPI Generator, its fork, reads both, except as [listed there](#openapi-generator).

### swagger_dart_code_generator

- Types a nullable `$ref` as `dynamic`. In 3.1, it stops on a boolean schema, such as a tuple's `items: false`, and on a nullable array.

### swagger_parser 2.5 (Dart)

- Stops at every `not`, from 3.1 too, and so in 3.0 at a property that is only null (`z.null()`). It reads the null branch right.

### swagger_to_dart 6.0

- Fails on the null branch, alone or beside an object, and types any other nullable `$ref` or union as `dynamic`.

### swagger-typescript-api

- Types `format: byte`, such as `z.base64()`, as a `Blob`.
- Leaves null out of a nullable record anywhere but in a property, out of the values or items of a record or an array, and out of a component that is a nullable enum.
- Types a property, component, array item or map value that is only null, such as `z.null()`, as `any`.
- Does not compile a named boolean literal, such as `z.literal(true)` with an id. Pass `--generate-union-enums`.

### `@tim-smart/openapi-gen` 1.0

- Reads `nullable: true` only on a property or a parameter, so any other nullable schema leaves out null.

### `tfplugingen-openapi` 0.3 (Terraform)

- Leaves out an attribute that is a nullable `$ref`, unless it refers to a string.

### tonik 0.11

- Fails to read null in a required nullable `$ref` or union.

### typed-openapi

- Types `format: byte`, such as `z.base64()`, as a `Blob`.
- Types a property, component, array item or map value that is only null, such as `z.null()`, as `unknown`. It does the same with an object whose union only tells what is `required`, from 3.1 too.
- With `runtime: "typebox"` and components that hold each other, its check of a `oneOf` with a `$ref` throws, such as the one that `z.union([Pet, z.string()])` becomes. From 3.1 it reads that union, but throws for a `oneOf` of the author.

### TypeSpec's `tsp-openapi3`

- Turns a component that is a nullable object into only `null`, and writes null twice for a nullable `$ref`, so its own 3.1 output rejects null there. In 3.1, it fails on a component that is a `const`.

### `@umijs/openapi` 1.14

- Types null in an enum as `any`, so a nullable enum, `$ref` or union becomes `any`. In 3.1, it types a `type` list as `any`.

### Zod 4.6 (`z.fromJSONSchema`)

- With `defaultTarget: "openapi-3.0"`, throws on a component, property, array item or map value that is only null, such as `z.null()`.

## Validators and gateways

### `@apidevtools/swagger-parser` before 10.1.1

- Rejects `openapi: 3.0.4`, so set `3.0.3`. Of 3.1, 10.1.0 takes only `3.1.0`, and older versions nothing.
- msw-auto-mock 0.32 runs 10.1.0, and openapi-validator-middleware 3.2 an older one.

### Ajv with its default draft 7 rules, and others that read exclusive bounds as numbers

They fail on the `true` in `exclusiveMinimum` or `exclusiveMaximum`:

- The whole document fails to load: exegesis, openapi-validator-middleware, oas3-chow-chow, koa-oas3, fastify-openapi-glue, express-openapi, jest-openapi, chai-openapi-response-validator, and vitest-openapi.
- openapi-backend routes no operation, or throws in `strict` mode. With `quick`, only the operations that use such a schema throw.
- Each operation that uses such a schema fails: Step CI, Counterfact 4.2, express-openapi-validate, openapi-data-validator, and light-4j's openapi-validator 2.4. Portman leaves out its schema check.
- JSON::Validator 5, in Mojolicious::Plugin::OpenAPI and OpenAPI::Client, reads `true` as 1, so `.positive()` rejects 1. It also rejects a document with a `multipleOf` of 1 or less.
- FastMCP before 4.2 copies the `true` into its tools' schemas, which MCP clients reject. In 3.1, it fails on a boolean schema, such as a tuple's `items: false`.
- Speakeasy's `openapi spec validate` 1.26 reports it as an error.
- openapi-ts-json-schema 3.0 copies the `true` into its JSON Schemas, which Ajv rejects.
- `@mswjs/source` 0.5 reads `true` as 1. So its mock for `z.number().lt(10)` is always 0, and one with a lower bound too throws. `@msw/source` 0.7, its new name, reads it right.

### Validators that coerce

- Prism, express-openapi-validator, openapi-backend and exegesis coerce parameters, and Fastify and Ruby's committee with openapi_parser before 2.8 bodies too, to each branch's `type`. So `1` or `"1"` matches two branches of the `oneOf` that `string | number` becomes, and is rejected.
- Fastify also wraps a value in an array, so `string | string[]` rejects a single value and an array of one. It coerces in place, so a number in Effect's `Schema.Number` arrives as a string, and 0 and 1 in a nullable `$ref` to a number as booleans. It rejects null in a nullable `$ref` to a string, an array or an enum of numbers, and in a nullable union of types with a string or an array. A nullable `$ref` to a string also rejects an empty one.
- exegesis wraps a parameter in an array too, so `string | string[]` rejects a single value.
- fast-json-stringify, which writes Fastify's responses, stops at a nullable union of objects, such as `z.union([A, B]).nullable()`: `Failed to merge "type" keyword schemas`.
- PHP's `league/openapi-psr7-validator` 0.24 and Ruby's openapi_first 4.6 read a parameter with a `oneOf` as a string. So they reject a number or boolean where the union has no string, such as in a nullable `$ref` to a number, also from 3.1.
- Atlassian's openapi-request-validator 3.0 for Java (once swagger-request-validator) reads a parameter without a `type`, so every `oneOf`, as JSON. So it rejects a plain string for `string | number` or a nullable `$ref` to a string. From 3.1 it takes one only where the `type` is a list.
- openapi-backend coerces an empty parameter to null only in a union with a null branch. So a nullable string with a `minLength` or an `enum` rejects `?q=`, which 3.1 accepts.

### Validators, for an object that needs an `id` or an `email`

- express-openapi-validator, openapi-backend, kin-openapi, and PHP's `league/openapi-psr7-validator` refuse the right bodies, but their error names only the `not` that the downgrader writes, such as `must NOT be valid`, and no missing property.

### kin-openapi (`openapi3filter`)

- Reads a parameter or form field with every branch of a `oneOf` and keeps the last that reads it. The null branch reads `true` and `false` as a boolean, so a nullable union with a string rejects them.
- In a `multipart/form-data` body, rejects every value of a part whose schema is a union of scalars without null.

### Tools that reject null for `{}`

- kin-openapi, Tyk Gateway, OpenApiSpex, and Ruby's openapi_parser before 2.6 do so, although 3.0 lets an untyped schema, such as `z.unknown()`, take null.

### Tools that reject `1.0` for an integer

- Python's openapi-schema-validator, jsonschema-rs with draft 4 rules, and openapi_parser from 2.6 do so, as 3.0.3 defined it. 3.0.4 counts `1.0` as an integer.

### libopenapi-validator 0.17, which vacuum and wiretap run (3.0 only)

- Rejects null for a nullable string with several patterns, such as `z.string().startsWith("a").endsWith("z").nullable()`.
- Rejects an empty parameter for a nullable integer, enum, or string with a `minLength`, which it takes from 3.1.

### `oas-validator` 5.0 and `openapi-enforcer` 1.23 (3.0 only)

- `oas-validator` rejects a `default` without a `type` beside it, such as one of a union or a `$ref`.
- `openapi-enforcer` rejects a `default: null` there, and `readOnly` or `writeOnly` anywhere but on a property, such as on array items or a component.

### openapi-spec-validator, which openapi-core runs

- Fails with `RecursionError` on a described `$ref` to a union that holds a list of itself, such as `z.json()`, also when 3.1 writes it as an `allOf`. Load the document with `Config(spec_validator_cls=None)`.

### Redocly CLI 2.99

- `lint` warns that a `oneOf` of a boolean and null overlaps (`no-illogical-composition-keywords`), such as `z.union([z.string(), z.boolean()]).nullable()`. It compares only the types, and the null branch matches no boolean, so turn the rule off or lint the 3.1 document.

### Spectator 3.0 (Laravel)

- Rejects null for a nullable union of objects, such as `z.union([A, B]).nullable()`, because it adds null to the branches but not to the `type` beside them. From 3.1 it takes null, but throws on tuples.

### Amazon API Gateway REST APIs (3.0 only)

- Do not support `nullable`, so request validation lets no null through, and rejects every request with a property that is the null branch alone.

### Azure API Management, Amazon Bedrock Agents, and Cloudflare API Shield

These notes are from their documentation in December 2026. We have not run them.

- Azure API Management takes 3.0 up to `3.0.3`, so set that. It also imports 3.1, but ignores or drops most of what 3.1 adds. It takes no recursive schema in either.
- Bedrock Agents takes only `openapi: "3.0.0"` and no `enum`, which every literal becomes in 3.0. Name the allowed values in the `description` instead.
- Cloudflare reads 3.1 by the rules of 3.0, so give it 3.0. It takes no `anyOf` in a parameter, such as `z.url().or(z.literal(""))`, while `z.string().or(z.number())` becomes a `oneOf`.
- Cloudflare also rejects a document with a `pattern` that looks ahead, such as those of `z.iso.duration()`, `z.hostname()`, and `z.emoji()`.

### Connexion 3.4 (3.0 only)

- Answers 500 to every value of a query or path parameter whose schema, or its array item, has no `type` of its own, such as `z.union([z.string(), z.number()])`, a nullable `$ref`, or a `$ref` with a `default`. Without an `id` on the enum, `z.enum(["a"]).nullable()` and `.default("a")` work. In JSON bodies it reads all of these right.

### Kong (`openapi2kong` of go-apiops 0.5)

- Hands each schema as it is to the `request-validator` plugin, set to draft 4, which has no `nullable`. So a nullable schema rejects null. From 3.1 null passes, but `const` and exclusive bounds are not checked.

### Microcks 1.15

- Rejects null for a nullable object, and for any nullable schema in an array item, a map value or a `not`.

### Mockoon 9.12

- Reads every `allOf` as an object, and a described `$ref` becomes one. So a described `$ref` to a number or an array mocks `{}`, and one to a string with an example an object of the example's characters.

### MockServer 9.4

- Rejects null for every nullable schema, also in 3.1. In 3.0, a property that is the null branch alone, such as `z.null()`, rejects every value, where 3.1 takes any. Otherwise 3.0 is better: from 3.1, a union or an empty schema takes only objects.

### Prism 5

- With `--dynamic`, answers with both an `id` and an `email` where a `oneOf` allows only one of them, since the downgrader writes such a union as a `not`, and with any value in a property that is only null (`z.null()`). From 3.1 it gets both right. Without `--dynamic`, it answers with both properties too, and from 3.1 with `{}`, which has neither.

### WireMock.Net.OpenApiParser 2.39

- Throws on an `example` of null, unless the `type` is a string. A property that is only null (`z.null()`) has one in 3.0.

## Documentation pages

### Swagger UI 5, Redoc 3, Scalar 1, RapiDoc 16, Stoplight Elements 9, OpenAPI Explorer 2, VitePress OpenAPI 0.2, `docusaurus-plugin-openapi-docs` 5, and Mintlify

- Show the null branch as a boolean that can be null, beside the other choices.
- All but Scalar leave out the titles and descriptions of documented enum values. OpenAPI 3.0 has no place for them, and these pages don't read the `x-enum-varnames` and `x-enum-descriptions` that they move to.
- Swagger UI, Redoc, Scalar, RapiDoc and Docusaurus don't show that an object needs, say, an `id` or an `email`, since the downgrader writes such a union as a `not`. Redoc, RapiDoc and Docusaurus show only the properties, and Swagger UI and Scalar add nested entries named "not". From 3.1, all five show the choices.
- RapiDoc and OpenAPI Explorer ignore a boolean `exclusiveMinimum`, so `z.number().positive()` shows a range and a sample with 0.

## Test generators and fuzzers

### CATS 15.3

- Fills the null branch with `true` or `false`, and expects the API to take it.

### RESTler 9

- Ignores `oneOf`, so it sends `{ "fuzz": false }` for a nullable `$ref` or union. In 3.1, it stops on a `"null"` type.

### Tcases for OpenAPI 4.1 (3.0 only)

- Reads the null branch as true, false, or null, and expects the API to take each.

## Language models

### Tools that give operations to a model

`google-adk` 2.17, Semantic Kernel (1.83 for .NET, 1.48 for Python), and `@ivotoby/openapi-mcp-server` 1.18 hand the 3.0 schemas on as JSON Schema, where `nullable` means nothing and exclusive bounds are numbers. The model then never sends null.

- `google-adk` also reads the `true` of an exclusive bound as 1, so `z.number().positive()` asks for a number over 1. In a response, it stops at the whole document: `Unsupported response <class 'dict'>`. From 3.1 it reads all of this right, but gives Gemini no `const`, such as the tag of a `z.discriminatedUnion()`.
- LangChain's `openapi_spec_to_openai_fn` for Python (`langchain-classic` 1.1) reads that `true` as 1 as well, and leaves `nullable` in the schemas. It stops at a parameter that is a union or a nullable `$ref`, and from 3.1 also at a `type` list.
- Semantic Kernel needs 3.0. At a `type` list in 3.1, such as `z.string().nullable()`, the Python one stops, and the .NET one gives the model no type, nor the value of a `const`, such as a tag. The Python one also stops at a body that is only `multipart/form-data`, in both.

### Gemini API (`google-genai` 3.12)

- `response_schema` and a function's `parameters` take only part of 3.0. They reject `$ref`, `oneOf`, `allOf`, `not`, exclusive bounds, and an `enum` with null or a number. Give the JSON Schema of 3.1 to `response_json_schema` and `parameters_json_schema` instead.
