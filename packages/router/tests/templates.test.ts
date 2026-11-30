import { createPrefixMatcher, Router } from '@openapi-spec/router'

import { expectMatches, routerOf } from './helpers'

describe('params with text around them in a segment', () => {
  it('matches the text around the param and decodes its value', () => {
    const router = routerOf('/files/{name}.json', '/apps/{id}:publish', '/v{version}/ping')

    expectMatches(router, {
      '/files/report.json': ['/files/{name}.json', { name: 'report' }],
      '/files/a%20b.json': ['/files/{name}.json', { name: 'a b' }],
      '/files/a.b.json': ['/files/{name}.json', { name: 'a.b' }],
      '/files/report%2Ejson': ['/files/{name}.json', { name: 'report' }],
      '/files/.json': undefined,
      '/files/report.xml': undefined,
      '/files/report.json/': ['/files/{name}.json', { name: 'report' }],
      '/apps/42:publish': ['/apps/{id}:publish', { id: '42' }],
      '/apps/42%3Apublish': ['/apps/{id}:publish', { id: '42' }],
      '/apps/:publish': undefined,
      '/v2/ping': ['/v{version}/ping', { version: '2' }],
      '/v/ping': undefined,
    })
  })

  it('matches text around the param however the route percent-encodes it', () => {
    const router = routerOf('/files/{name}%2Ejson', '/caf%C3%A9/{+path}/{id}%3Araw')

    expectMatches(router, {
      '/files/report.json': ['/files/{name}%2Ejson', { name: 'report' }],
      '/files/report%2ejson': ['/files/{name}%2Ejson', { name: 'report' }],
      '/files/report%2Exml': undefined,
      '/caf%C3%A9/a/b/1:raw': ['/caf%C3%A9/{+path}/{id}%3Araw', { path: 'a/b', id: '1' }],
    })
    expect(createPrefixMatcher('/files/{name}%2Ejson')('/files/report.json')).toBe(true)
    expect(createPrefixMatcher('/files/{name}%2Ejson')('/files/report.xml')).toBe(false)
  })

  it('needs a non-empty value where the text before and after the param is the same', () => {
    const router = routerOf('/x{id}x')

    expectMatches(router, {
      '/xax': ['/x{id}x', { id: 'a' }],
      '/xxx': ['/x{id}x', { id: 'x' }],
      '/xx': undefined,
      '/x': undefined,
    })
  })

  it('throws for more than one param in a segment, adding nothing', () => {
    const router = new Router<string>()

    for (const path of [
      '/q/{a}.{b}',
      '/p/{name}-{version}.zip',
      '/a/{x}{y}',
      '/{a}-{b}-{c}',
      '/f/{+p}/{a}.{b}',
      '/f/{+p}/x/{a}.{b}/y',
      '/r/{+path}.{ext}',
      '/r/{name}-{+rest}',
      '/r/{+a}{b}',
    ] as const) {
      expect(() => router.add('GET', path, path)).toThrowError(
        new TypeError(
          `OpenAPI path "${path}" has more than one param in a segment, but only one is supported per segment.`,
        ),
      )
      expect(() => createPrefixMatcher(path)).toThrowError(TypeError)
    }
    expect(router.match('GET', '/q/a.b')).toBeUndefined()
    expect(router.match('GET', '/a/xy')).toBeUndefined()
  })

  it('accepts one param in a segment beside braces that are not a param', () => {
    expectMatches(routerOf('/a/{x}.{}', '/b/{x}.{y', '/c/{x}/{y}.{z'), {
      '/a/1.%7B%7D': ['/a/{x}.{}', { x: '1' }],
      '/b/1.%7By': ['/b/{x}.{y', { x: '1' }],
      '/c/1/2.%7Bz': ['/c/{x}/{y}.{z', { x: '1', y: '2' }],
    })
  })

  it('ranks them after literals and before params, more literal text first', () => {
    const router = routerOf(
      '/f/{x}',
      '/f/{a}n',
      '/f/{name}.json',
      '/f/me.json',
      '/f/{+rest}',
      '/g/{x}.zip/raw',
      '/g/{id}/{+rest}',
    )

    expectMatches(router, {
      '/f/me.json': ['/f/me.json'],
      '/f/you.json': ['/f/{name}.json', { name: 'you' }],
      '/f/you.xn': ['/f/{a}n', { a: 'you.x' }],
      '/f/you': ['/f/{x}', { x: 'you' }],
      '/f/a/b': ['/f/{+rest}', { rest: 'a/b' }],
      '/g/a.zip/raw': ['/g/{x}.zip/raw', { x: 'a' }],
      // falls back to the param when the rest of the path does not match
      '/g/a.zip/other': ['/g/{id}/{+rest}', { id: 'a.zip', rest: 'other' }],
    })
  })

  it('falls back to the next one when the rest of the path does not match', () => {
    const router = routerOf('/h/{name}.json/raw', '/h/{a}n/other')

    expectMatches(router, {
      '/h/x.json/raw': ['/h/{name}.json/raw', { name: 'x' }],
      '/h/x.json/other': ['/h/{a}n/other', { a: 'x.jso' }],
    })
  })

  it('ranks the one with more literal text first, even where its text sorts after the other', () => {
    const paths = [
      '/f/{name}.gz',
      '/f/{name}.tar.gz',
      '/g/{+p}/{name}.gz',
      '/g/{+p}/{name}.tar.gz',
    ] as const

    for (const router of [routerOf(...paths), routerOf(...paths.toReversed())]) {
      expectMatches(router, {
        '/f/a.tar.gz': ['/f/{name}.tar.gz', { name: 'a' }],
        '/f/a.gz': ['/f/{name}.gz', { name: 'a' }],
        '/g/x/a.tar.gz': ['/g/{+p}/{name}.tar.gz', { p: 'x', name: 'a' }],
        '/g/x/a.gz': ['/g/{+p}/{name}.gz', { p: 'x', name: 'a' }],
      })
    }
  })

  it('orders two with as much literal text the same way, whatever the order routes were added in', () => {
    const paths = ['/{a}-x', '/x-{b}'] as const

    for (const router of [routerOf(...paths), routerOf(...paths.toReversed())]) {
      expect(router.match('GET', '/x-x')).toStrictEqual({ data: '/{a}-x', params: { a: 'x' } })
    }
  })

  it('keeps that order whatever segments follow them', () => {
    const paths = ['/{a}-x/{c}', '/x-{b}/b'] as const

    for (const router of [routerOf(...paths), routerOf(...paths.toReversed())]) {
      expect(router.match('GET', '/x-x/b')).toStrictEqual({
        data: '/{a}-x/{c}',
        params: { a: 'x', c: 'b' },
      })
    }
  })

  it('ignores a later route with the same text around other param names', () => {
    const router = routerOf(
      '/files/{name}.json',
      '/files/{id}.json',
      '/files/%7Bname%7D.json',
      '/raw/{+path}/{name}.json',
      '/raw/{+file}/{id}.json',
    )

    expectMatches(router, {
      '/files/a.json': ['/files/{name}.json', { name: 'a' }],
      '/raw/a/b.json': ['/raw/{+path}/{name}.json', { path: 'a', name: 'b' }],
      '/files/%7Bname%7D.json': ['/files/%7Bname%7D.json'],
    })
  })

  it('matches after a catch-all param', () => {
    const router = routerOf('/files/{+path}/{name}.json', '/files/{+path}')

    expectMatches(router, {
      '/files/a/b/c.json': ['/files/{+path}/{name}.json', { path: 'a/b', name: 'c' }],
      '/files/a/b/c.xml': ['/files/{+path}', { path: 'a/b/c.xml' }],
      '/files/c.json': ['/files/{+path}', { path: 'c.json' }],
    })
  })

  it('ranks templates after a catch-all param the same way', () => {
    const paths = ['/f/{+p}/{a}n', '/f/{+p}/{name}.json'] as const

    for (const router of [routerOf(...paths), routerOf(...paths.toReversed())]) {
      expectMatches(router, {
        '/f/x/a-b.json': ['/f/{+p}/{name}.json', { p: 'x', name: 'a-b' }],
        '/f/x/a-bn': ['/f/{+p}/{a}n', { p: 'x', a: 'a-b' }],
      })
    }
  })

  it('ranks the one with more literal text first after a catch-all param, before the segments ahead of it', () => {
    const paths = ['/f/{+p}/{x}/{a}n', '/f/{+p}/{name}.json'] as const

    for (const router of [routerOf(...paths), routerOf(...paths.toReversed())]) {
      expectMatches(router, {
        '/f/x/y/z.json': ['/f/{+p}/{name}.json', { p: 'x/y', name: 'z' }],
        '/f/x/y/z.xn': ['/f/{+p}/{x}/{a}n', { p: 'x', x: 'y', a: 'z.x' }],
      })
    }
  })

  it('matches routes added after requests', () => {
    const router = new Router<string>()
    router.add('GET', '/r/{id}', 'param')
    expect(router.match('GET', '/r/1.json')).toStrictEqual({
      data: 'param',
      params: { id: '1.json' },
    })

    router.add('GET', '/r/{id}.json', 'json')
    router.add('GET', '/r/v{n}', 'version')
    expect(router.match('GET', '/r/1.json')).toStrictEqual({ data: 'json', params: { id: '1' } })
    expect(router.match('GET', '/r/v2')).toStrictEqual({ data: 'version', params: { n: '2' } })
  })

  it('checks them in a prefix', () => {
    const matches = createPrefixMatcher('/v{version}/api')

    expect(matches('/v1/api/users')).toBe(true)
    expect(matches('/v/api/users')).toBe(false)
    expect(matches('/x1/api')).toBe(false)
  })
})

describe('a catch-all param with text around it', () => {
  it('matches text before its first segment and after its last, and decodes its value', () => {
    expectMatches(routerOf('/files/x{+path}.json'), {
      '/files/xa.json': ['/files/x{+path}.json', { path: 'a' }],
      '/files/xa/b.json': ['/files/x{+path}.json', { path: 'a/b' }],
      '/files/xa/b.json/c.json': ['/files/x{+path}.json', { path: 'a/b.json/c' }],
      '/files/xa%2Fb.json': ['/files/x{+path}.json', { path: 'a/b' }],
      '/files/xa/b%2Ejson': ['/files/x{+path}.json', { path: 'a/b' }],
      '/files/x/.json': ['/files/x{+path}.json', { path: '/' }],
      '/files/xa/b.json/': ['/files/x{+path}.json', { path: 'a/b' }],
      '/files/x.json': undefined,
      '/files/xa/b.xml': undefined,
      '/files/a/b.json': undefined,
      '/files/xa': undefined,
      '/files': undefined,
    })
  })

  it('matches text on one side only', () => {
    expectMatches(routerOf('/a/v{+rest}', '/b/{+rest}:raw'), {
      '/a/v1/x': ['/a/v{+rest}', { rest: '1/x' }],
      '/a/v': undefined,
      '/a/x/v1': undefined,
      '/b/x/y:raw': ['/b/{+rest}:raw', { rest: 'x/y' }],
      '/b/x:raw/y': undefined,
    })
  })

  it('needs a non-empty value where the text before and after it is the same', () => {
    expectMatches(routerOf('/x{+p}x'), {
      '/xax': ['/x{+p}x', { p: 'a' }],
      '/xxx': ['/x{+p}x', { p: 'x' }],
      '/xa/bx': ['/x{+p}x', { p: 'a/b' }],
      '/xx': undefined,
    })
  })

  it('matches segments after it, read from the end', () => {
    const router = routerOf('/f/x{+path}.json/{version}/raw', '/g/{+p}.tar/{name}.gz')

    expectMatches(router, {
      '/f/xa/b.json/v1/raw': ['/f/x{+path}.json/{version}/raw', { path: 'a/b', version: 'v1' }],
      '/f/xa.json/v1/raw': ['/f/x{+path}.json/{version}/raw', { path: 'a', version: 'v1' }],
      '/f/xa/b/v1/raw': undefined,
      '/g/a/b.tar/c.gz': ['/g/{+p}.tar/{name}.gz', { p: 'a/b', name: 'c' }],
    })
  })

  it('ranks it after a param, and before a plain catch-all param, more literal text first', () => {
    const paths = ['/f/{+p}', '/f/{+p}.gz', '/f/{+p}.tar.gz', '/f/{name}', '/f/{name}.gz'] as const

    for (const router of [routerOf(...paths), routerOf(...paths.toReversed())]) {
      expectMatches(router, {
        '/f/a.gz': ['/f/{name}.gz', { name: 'a' }],
        '/f/a': ['/f/{name}', { name: 'a' }],
        '/f/a/b.tar.gz': ['/f/{+p}.tar.gz', { p: 'a/b' }],
        '/f/a/b.gz': ['/f/{+p}.gz', { p: 'a/b' }],
        '/f/a/b': ['/f/{+p}', { p: 'a/b' }],
      })
    }
  })

  it('ranks segments after it before its text', () => {
    const paths = ['/f/{+p}.json', '/f/{+p}/raw'] as const

    for (const router of [routerOf(...paths), routerOf(...paths.toReversed())]) {
      expectMatches(router, {
        '/f/a.json/raw': ['/f/{+p}/raw', { p: 'a.json' }],
        '/f/a/raw.json': ['/f/{+p}.json', { p: 'a/raw' }],
      })
    }
  })

  it('ignores a later route with the same text around another param name', () => {
    expectMatches(routerOf('/f/x{+path}.json', '/f/x{+file}.json'), {
      '/f/xa/b.json': ['/f/x{+path}.json', { path: 'a/b' }],
    })
  })

  it('matches routes added after requests', () => {
    const router = routerOf('/f/{+p}')
    expectMatches(router, { '/f/a/b.json': ['/f/{+p}', { p: 'a/b.json' }] })

    router.add('GET', '/f/{+p}.json', '/f/{+p}.json')
    expectMatches(router, {
      '/f/a/b.json': ['/f/{+p}.json', { p: 'a/b' }],
      '/f/a/b': ['/f/{+p}', { p: 'a/b' }],
    })
  })

  it('checks a prefix up to the catch-all param', () => {
    const matches = createPrefixMatcher('/files/x{+path}.json')

    expect(matches('/files/xa/b.json')).toBe(true)
    expect(matches('/other/xa.json')).toBe(false)
  })
})
