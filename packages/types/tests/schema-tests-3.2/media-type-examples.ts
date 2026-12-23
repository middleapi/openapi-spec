// Generated from https://github.com/OAI/OpenAPI-Specification/tree/v3.2-dev/tests/schema/pass/media-type-examples.yaml
// Do not edit by hand; regenerate instead.
import type { OpenAPIObject } from '../../src/v3.2'

export const doc: OpenAPIObject = {
  openapi: '3.2.0',
  info: {
    title: 'API',
    version: '1.0.0',
  },
  components: {
    examples: {
      'frog-example': {},
    },
    schemas: {
      Address: {},
      Pet: {},
    },
    mediaTypes: {
      StreamingPets: {
        itemSchema: {
          $ref: '#/components/schemas/Pet',
        },
      },
    },
  },
  paths: {
    '/something': {
      put: {
        requestBody: {
          content: {
            'application/json': {
              schema: {
                $ref: '#/components/schemas/Pet',
              },
              examples: {
                cat: {
                  summary: 'An example of a cat',
                  value: {
                    name: 'Fluffy',
                    petType: 'Cat',
                    color: 'White',
                    gender: 'male',
                    breed: 'Persian',
                  },
                },
                dog: {
                  summary: "An example of a dog with a cat's name",
                  value: {
                    name: 'Puma',
                    petType: 'Dog',
                    color: 'Black',
                    gender: 'Female',
                    breed: 'Mixed',
                  },
                },
                frog: {
                  $ref: '#/components/examples/frog-example',
                },
              },
            },
            'application/jsonl': {
              $ref: '#/components/mediaTypes/StreamingPets',
            },
            'application/x-ndjson': {
              $ref: '#/components/mediaTypes/StreamingPets',
            },
            'application/xml': {
              schema: {
                type: 'object',
                properties: {
                  foo: {
                    type: 'string',
                    xml: {
                      namespace: 'https://example.com',
                      prefix: 'example',
                      name: 'Foo',
                    },
                  },
                  bar: {
                    type: 'array',
                    items: {
                      type: 'number',
                    },
                    xml: {
                      wrapped: true,
                    },
                  },
                  attr: {
                    type: 'string',
                    xml: {
                      attribute: true,
                    },
                  },
                  elementNode: {
                    $ref: '#/components/schemas/Pet',
                    xml: {
                      nodeType: 'element',
                    },
                  },
                  attributeNode: {
                    type: 'string',
                    xml: {
                      nodeType: 'attribute',
                    },
                  },
                  textNode: {
                    type: 'string',
                    xml: {
                      nodeType: 'text',
                    },
                  },
                  cdataNode: {
                    type: 'string',
                    xml: {
                      nodeType: 'cdata',
                    },
                  },
                  noneNode: {
                    type: 'object',
                    xml: {
                      nodeType: 'none',
                    },
                  },
                  forCoverage: {
                    type: 'object',
                    $ref: '#/components/schemas/Address',
                    xml: {},
                  },
                  forCoverage2: {
                    type: 'object',
                    $dynamicRef: '#/components/schemas/Address',
                    xml: {},
                  },
                  forCoverage3: true,
                },
              },
            },
            'application/x-www-form-urlencoded': {
              schema: {
                type: 'object',
                properties: {
                  id: {
                    type: 'string',
                    format: 'uuid',
                  },
                  address: {
                    type: 'object',
                    properties: {},
                  },
                  icon: {
                    type: 'string',
                    contentEncoding: 'base64url',
                  },
                },
              },
              encoding: {
                icon: {
                  contentType: 'image/png, image/jpeg',
                },
              },
            },
            'multipart/form-data': {
              schema: {
                type: 'object',
                properties: {
                  id: {
                    type: 'string',
                    format: 'uuid',
                  },
                  addresses: {
                    description: 'addresses in XML format',
                    type: 'array',
                    items: {
                      $ref: '#/components/schemas/Address',
                    },
                  },
                  profileImage: {
                    type: 'string',
                    format: 'binary',
                  },
                  forCoverage: {
                    type: 'string',
                  },
                  forCoverage2: {
                    type: 'string',
                  },
                  nested1: {
                    type: 'object',
                  },
                  nested2: {
                    type: 'array',
                  },
                },
              },
              encoding: {
                addresses: {
                  contentType: 'application/xml; charset=utf-8',
                },
                profileImage: {
                  contentType: 'image/png, image/jpeg',
                  headers: {
                    'X-Rate-Limit-Limit': {
                      description: 'The number of allowed requests in the current period',
                      schema: {
                        type: 'integer',
                      },
                    },
                  },
                },
                forCoverage: {
                  style: 'form',
                  explode: false,
                  allowReserved: true,
                },
                forCoverage2: {
                  style: 'spaceDelimited',
                  explode: true,
                },
                nested1: {
                  contentType: 'multipart/form-data',
                  encoding: {
                    inner: {},
                  },
                },
                nested2: {
                  contentType: 'multipart/mixed',
                  prefixEncoding: [{}],
                  itemEncoding: {},
                },
              },
            },
            'multipart/related': {
              schema: {
                type: 'array',
              },
              itemEncoding: {
                contentType: 'text/plain',
              },
              prefixEncoding: [
                {
                  headers: {
                    'Content-Location': {
                      schema: {
                        type: 'string',
                      },
                    },
                  },
                },
              ],
            },
          },
        },
      },
    },
  },
}
