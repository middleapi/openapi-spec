import { Router } from '@openapi-spec/router'

import { expectMatches, routerOf } from './helpers'

describe('percent-encoding', () => {
  it('decodes each escape once, in param values and literal text', () => {
    const router = routerOf('/v/{value}', '/c%2525', '/2f')

    expectMatches(router, {
      '/c%2525': ['/c%2525'],
      '/c%25': undefined,
      '/%32f': ['/2f'],
      '/v/%2525': ['/v/{value}', { value: '%25' }],
      '/v/%2F%2525': ['/v/{value}', { value: '/%25' }],
      '/v/%25': ['/v/{value}', { value: '%' }],
      '/v/%C3%A9t%C3%A9': ['/v/{value}', { value: 'été' }],
      '/v/a%20b': ['/v/{value}', { value: 'a b' }],
      '/v/a+b': ['/v/{value}', { value: 'a+b' }],
      '/v/%7Bid%7D': ['/v/{value}', { value: '{id}' }],
      '/v/%00': ['/v/{value}', { value: '\0' }],
      '/v/%cE%bB': ['/v/{value}', { value: 'λ' }],
      // a byte order mark first, and half of a surrogate pair
      '/v/%EF%BB%BFa': ['/v/{value}', { value: '\ufeffa' }],
      '/v/%20\ud83d': ['/v/{value}', { value: ' \ud83d' }],
      [`/v/${'%20'.repeat(1100)}`]: ['/v/{value}', { value: ' '.repeat(1100) }],
    })
  })

  it('tells close texts apart in every part of a route, and keeps them in values', () => {
    // Letter case, spaces, the two ways to write an accent, and `%41`, which is
    // `A` if decoded twice
    const texts = ['a', 'A', ' ', ' a', 'a ', 'é', 'e\u0301', '%2541']
    const routesOf = (text: string): `/${string}`[] => [
      `/1/{x}/${text}`,
      `/2/${text}{x}`,
      `/3/{x}${text}`,
      `/4/{+x}/${text}`,
      `/5/${text}{+x}`,
      `/6/{+x}${text}`,
    ]
    const router = routerOf(...texts.map((text) => `/${text}` as const), ...texts.flatMap(routesOf))

    for (const text of texts) {
      expectMatches(router, { [`/${text}`]: [`/${text}`] })
      for (const route of routesOf(text)) {
        for (const other of texts) {
          const value = route.includes('+') ? `1${other}1/${other}/1${other}1` : `1${other}1`
          expectMatches(router, {
            [route.replace(/\{.*\}/, value)]: [route, { x: decodeURIComponent(value) }],
          })
        }
      }
    }
  })

  it('decodes the last segments of long routes and requests', () => {
    const router = routerOf(
      '/a/long/static/path/caf%C3%A9',
      '/a/long/static/path/x%2Fy',
      '/a/long/{b}/path/%C3%A9{c}%C3%A9',
      '/a/long/{+rest}',
    )

    expectMatches(router, {
      '/a/long/static/path/café': ['/a/long/static/path/caf%C3%A9'],
      '/a/long/static/path/x%2fy': ['/a/long/static/path/x%2Fy'],
      '/a/long/1/path/é2é': ['/a/long/{b}/path/%C3%A9{c}%C3%A9', { b: '1', c: '2' }],
      '/a/long/catch-all/path/a%20b': ['/a/long/{+rest}', { rest: 'catch-all/path/a b' }],
      '/a/long/a%20b/%2525': ['/a/long/{+rest}', { rest: 'a b/%25' }],
      '/a/long/x%2Fy/path/a%20b': ['/a/long/{+rest}', { rest: 'x/y/path/a b' }],
      [`/a/long${'/a%20b'.repeat(100)}`]: [
        '/a/long/{+rest}',
        { rest: Array.from({ length: 100 }, () => 'a b').join('/') },
      ],
    })
  })

  it('keeps a whole segment as written when any of its escapes is malformed', () => {
    const router = routerOf('/v/{value}', '/files/{+path}')
    const text = 'x'.repeat(100_000)
    const long = `${text}${'%20'.repeat(30_000)}${text}%`

    expectMatches(router, {
      '/v/%': ['/v/{value}', { value: '%' }],
      '/v/%ZZ': ['/v/{value}', { value: '%ZZ' }],
      '/v/%4G': ['/v/{value}', { value: '%4G' }],
      '/v/a%20%ZZ': ['/v/{value}', { value: 'a%20%ZZ' }],
      // not UTF-8
      '/v/caf%E9': ['/v/{value}', { value: 'caf%E9' }],
      '/v/%C3': ['/v/{value}', { value: '%C3' }],
      // the segments of a catch-all param decode one by one
      '/files/a%20b/%ZZ/c%20d': ['/files/{+path}', { path: 'a b/%ZZ/c d' }],
      '/files/a%20b/%ZZ/c%2Fd': ['/files/{+path}', { path: 'a b/%ZZ/c/d' }],
      // a check for malformed escapes that backtracks would take seconds here
      [`/v/${long}`]: ['/v/{value}', { value: long }],
    })
  })

  it('matches malformed escapes as literal text, in routes and requests', () => {
    const router = routerOf('/a%25b', '/c%ZZ', '/caf%E9', '/caf%C3%A9/%ZZ')

    expectMatches(router, {
      '/a%25b': ['/a%25b'],
      '/a%b': ['/a%25b'],
      '/c%ZZ': ['/c%ZZ'],
      '/c%25ZZ': ['/c%ZZ'],
      '/caf%E9': ['/caf%E9'],
      '/café/%ZZ': ['/caf%C3%A9/%ZZ'],
      '/café': undefined,
      '/caf%C3%A9': undefined,
      '/ab': undefined,
    })
  })

  it('keeps an encoded slash inside its segment, in literals, params, and catch-all params', () => {
    const router = routerOf(
      '/x%2Fy/{+rest}',
      '/x/y/{id}',
      '/f/{+p}/r%2Fw',
      '/files/{+path}',
      '/{a}/{b}',
    )

    expectMatches(router, {
      '/x%2Fy/1/2': ['/x%2Fy/{+rest}', { rest: '1/2' }],
      '/x%2fy/1%2F2': ['/x%2Fy/{+rest}', { rest: '1/2' }],
      '/x/y/1': ['/x/y/{id}', { id: '1' }],
      '/x/y%2F1': ['/{a}/{b}', { a: 'x', b: 'y/1' }],
      '/f/a/r%2Fw': ['/f/{+p}/r%2Fw', { p: 'a' }],
      '/f/a%2Fb/r%2fw': ['/f/{+p}/r%2Fw', { p: 'a/b' }],
      '/f/a/r/w': undefined,
      '/files/a%2F%2Fb': ['/files/{+path}', { path: 'a//b' }],
      '/files/%2F%2F': ['/files/{+path}', { path: '//' }],
    })

    expectMatches(routerOf('/docs/a%2Fb', '/docs/a/b', '/a%2Fb'), {
      '/docs/a%2Fb': ['/docs/a%2Fb'],
      '/docs/a%2fb': ['/docs/a%2Fb'],
      '/docs/a/b': ['/docs/a/b'],
      '/a%2Fb': ['/a%2Fb'],
      '/a/b': undefined,
    })
  })

  it('matches chars however the route and the request write them, raw or percent-encoded', () => {
    const chars = [
      ...Array.from({ length: 0x7f - 0x20 }, (_, i) => String.fromCharCode(0x20 + i)),
      'é',
      '日',
      '😀',
      String.fromCharCode(0xa0),
      // Line terminators, which `.` in a regex does not match
      '\n',
      '\r',
      '\u2028',
      '\u2029',
      // Chars that some decoders drop: a soft hyphen, a byte order mark, and U+FFFD
      '\u00ad',
      '\ufeff',
      '\ufffd',
    ].filter((char) => char !== '/')
    const escapes = (char: string, hex: (byte: number) => string): string =>
      Array.from(new TextEncoder().encode(char), (byte) => `%${hex(byte).padStart(2, '0')}`).join(
        '',
      )
    const forms = [
      (char: string) => char,
      encodeURIComponent,
      (char: string) => escapes(char, (byte) => byte.toString(16).toUpperCase()),
      (char: string) => escapes(char, (byte) => byte.toString(16)),
    ]

    for (const route of forms) {
      const router = new Router<string>()
      for (const char of chars) {
        router.add('GET', `/x${route(char)}y`, char)
        router.add('GET', `/p/x${route(char)}y/{id}`, char)
      }

      for (const request of forms) {
        for (const char of chars) {
          expectMatches(router, {
            [`/x${request(char)}y`]: [char],
            [`/p/x${request(char)}y/v${request(char)}`]: [char, { id: `v${char}` }],
          })
        }
      }
    }
  })
})

describe('names that objects inherit', () => {
  const NAMES = ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf'] as const

  it('matches them as literal text, raw or percent-encoded', () => {
    const router = new Router<string>()
    for (const name of NAMES) {
      router.add('GET', `/${name}`, name)
      router.add('GET', `/${name}/{id}`, `${name} id`)
    }
    router.add('GET', '/{other}', 'other')

    for (const name of NAMES) {
      const encoded = `/%${name.charCodeAt(0).toString(16)}${name.slice(1)}` as const
      expectMatches(router, {
        [`/${name}`]: [name],
        [encoded]: [name],
        [`/${name}/1`]: [`${name} id`, { id: '1' }],
        [`${encoded}/1`]: [`${name} id`, { id: '1' }],
      })
    }

    expectMatches(router, {
      '/prototype': ['other', { other: 'prototype' }],
      '/__proto__x': ['other', { other: '__proto__x' }],
    })
  })

  it('matches them as param values', () => {
    const router = routerOf('/{id}/{+rest}', '/{id}')

    for (const name of NAMES) {
      expectMatches(router, {
        [`/${name}`]: ['/{id}', { id: name }],
        [`/${name}/${name}`]: ['/{id}/{+rest}', { id: name, rest: name }],
      })
    }
  })

  it('keeps them as own keys of plain params objects', () => {
    const router = new Router<string>()
    for (const name of NAMES) {
      router.add('GET', `/p/${name}/{${name}}`, 'param')
      router.add('GET', `/c/${name}/{+${name}}`, 'catch-all')
      router.add('GET', `/t/${name}/{+rest}/{${name}}`, 'tail')
    }

    for (const name of NAMES) {
      for (const [path, value] of [
        [`/p/${name}/v`, 'v'],
        [`/c/${name}/a/b`, 'a/b'],
        [`/t/${name}/a/b`, 'b'],
      ] as const) {
        const params = router.match('GET', path)!.params!

        expect(Object.getPrototypeOf(params)).toBe(Object.prototype)
        expect(Object.getOwnPropertyDescriptor(params, name)).toEqual({
          value,
          writable: true,
          enumerable: true,
          configurable: true,
        })
      }
    }

    expect(Object.entries(router.match('GET', '/t/__proto__/a/b')!.params!)).toEqual([
      ['rest', 'a'],
      ['__proto__', 'b'],
    ])
  })

  it('gives params with these names when `Object.prototype` is frozen', () => {
    // One read-only property, as the test runner needs the rest.
    Reflect.defineProperty(Object.prototype, 'constructor', { writable: false })
    onTestFinished(() => {
      Reflect.defineProperty(Object.prototype, 'constructor', { writable: true })
    })

    expectMatches(routerOf('/{constructor}/{season}'), {
      '/mclaren/2026': ['/{constructor}/{season}', { constructor: 'mclaren', season: '2026' }],
    })
  })

  it('keeps routes apart for methods with these names', () => {
    const router = new Router<string>()
    for (const name of NAMES) {
      router.add(name, '/a', name)
      router.add(name, '/a/{id}', `${name} id`)
    }

    for (const name of NAMES) {
      expectMatches(router, { '/a': [name], '/a/1': [`${name} id`, { id: '1' }] }, name)
    }

    expect(router.match('isPrototypeOf', '/a')).toBeUndefined()
    expect(router.match('GET', '/a')).toBeUndefined()
  })
})

describe('malformed percent-encoding', () => {
  it('does not try to decode malformed segments, since each failed try throws', () => {
    const router = routerOf('/files/{+path}')
    const spy = vi.spyOn(globalThis, 'decodeURIComponent')

    expectMatches(router, { '/files/%FF/%/%C0%80': ['/files/{+path}', { path: '%FF/%/%C0%80' }] })
    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
  })

  it('decodes a segment only when its escapes are UTF-8, at each edge of the table in RFC 3629', () => {
    // `decodeURIComponent` before the spy below replaces it
    const decode = decodeURIComponent
    const utf8 = (text: string): string | undefined => {
      try {
        return decode(text)
      } catch {
        return undefined
      }
    }
    // Each lead byte, then bytes at the edges of the ranges for the others.
    const hex = (byte: number) => `%${byte.toString(16).padStart(2, '0')}`
    const edges = [0x7f, 0x80, 0x8a, 0x8f, 0x90, 0x9f, 0xa0, 0xbf, 0xc0].map(hex)
    const tails = [
      '',
      ...edges,
      ...edges.map((edge) => `%80${edge}`),
      ...edges.map((edge) => `${edge}%80`),
    ]
    const values = Array.from({ length: 256 }, (_, lead) =>
      ['', ...edges].flatMap((next) => tails.map((tail) => hex(lead) + next + tail)),
    ).flat()
    const router = routerOf('/v/{value}')
    const spy = vi.spyOn(globalThis, 'decodeURIComponent')

    expect(
      values.filter(
        (value) => router.match('GET', `/v/${value}`)?.params?.value !== (utf8(value) ?? value),
      ),
    ).toEqual([])
    // no failed tries
    expect(spy.mock.calls.filter(([text]) => utf8(text) === undefined)).toEqual([])
    spy.mockRestore()
  })
})
