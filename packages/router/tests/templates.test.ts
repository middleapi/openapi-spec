import { createPrefixMatcher, Router } from '@openapi-spec/router'

import { expectMatches, expectPrefix, routerOf } from './helpers'

describe('params with text around them in a segment', () => {
  it('matches the text around the param and decodes its value', () => {
    const router = routerOf(
      '/files/{name}.json',
      '/apps/{id}:publish',
      '/v{version}/ping',
      '/reports/getEmailActivityCounts(period={period})',
      '/x{id}x',
      '/abb{id}',
    )

    expectMatches(router, {
      '/files/report.json': ['/files/{name}.json', { name: 'report' }],
      '/files/a%20b.json': ['/files/{name}.json', { name: 'a b' }],
      '/files/%2541.json': ['/files/{name}.json', { name: '%41' }],
      '/files/a.b.json': ['/files/{name}.json', { name: 'a.b' }],
      '/files/report%2Ejson': ['/files/{name}.json', { name: 'report' }],
      '/files/%20.json': ['/files/{name}.json', { name: ' ' }],
      '/files/a.json.json': ['/files/{name}.json', { name: 'a.json' }],
      '/files/.json': undefined,
      '/files/report.JSON': undefined,
      '/files/report.xml': undefined,
      '/files/report.json/': ['/files/{name}.json', { name: 'report' }],
      '/apps/42:publish': ['/apps/{id}:publish', { id: '42' }],
      '/apps/42%3Apublish': ['/apps/{id}:publish', { id: '42' }],
      '/apps/:publish': undefined,
      '/v2/ping': ['/v{version}/ping', { version: '2' }],
      '/v/ping': undefined,
      '/V2/ping': undefined,
      '/reports/getEmailActivityCounts(period=D7)': [
        '/reports/getEmailActivityCounts(period={period})',
        { period: 'D7' },
      ],
      '/reports/getEmailActivityUserCounts(period=D7)': undefined,
      '/reports/getMailboxUsageStorage(period=D7)': undefined,
      // the same text before and after still needs a value between them
      '/xax': ['/x{id}x', { id: 'a' }],
      '/xxx': ['/x{id}x', { id: 'x' }],
      '/xx': undefined,
      '/x': undefined,
      '/abbabb1': ['/abb{id}', { id: 'abb1' }],
      // starts like `abb`, and has it further on
      '/axb-abb1': undefined,
    })
  })

  it('matches text around the param however the route percent-encodes it', () => {
    const router = routerOf(
      '/files/{name}%2Ejson',
      '/caf%C3%A9/{+path}/{id}%3Araw',
      '/p/%2541{x}%2541',
    )

    expectMatches(router, {
      '/files/report.json': ['/files/{name}%2Ejson', { name: 'report' }],
      '/files/report%2ejson': ['/files/{name}%2Ejson', { name: 'report' }],
      '/files/report%2Exml': undefined,
      '/caf%C3%A9/a/b/1:raw': ['/caf%C3%A9/{+path}/{id}%3Araw', { path: 'a/b', id: '1' }],
      '/p/%25411%2541': ['/p/%2541{x}%2541', { x: '1' }],
      '/p/A1%2541': undefined,
      '/p/%25411A': undefined,
    })
  })

  it('throws for more than one param in a segment, adding nothing', () => {
    const router = new Router<string>()

    for (const path of [
      '/q/{a}.{b}',
      '/p/{file-name}-{file-version}.zip',
      '/a/{x}{y}',
      '/a/{x}{{y}',
      '/{a}-{b}-{c}',
      '/{userId}.{FILE_2}',
      '/f/{+p}/{a}.{b}',
      '/f/{+p}/x/{a}.{b}/y',
      '/orgs/{org}/repos/{repo}/compare/{base}/to/{x}-long-text-{y}/z',
      '/r/{+path}.{ext}',
      '/r/{name}-{+rest}',
      '/r/{+a}{b}',
    ] as const) {
      const error = new TypeError(
        `OpenAPI path "${path}" has more than one param in a segment. Use one per segment.`,
      )
      expect(() => router.add('GET', path, path)).toThrowError(error)
      expect(() => createPrefixMatcher(path)).toThrowError(error)
    }
    expect(router.match('GET', '/q/a.b')).toBeUndefined()
    expect(router.match('GET', '/a/xy')).toBeUndefined()
  })

  it('accepts one param in a segment beside braces that are not a param', () => {
    expectMatches(routerOf('/a/{x}.{}', '/b/{x}.{y', '/c/{x}/{y}.{z', '/d/{{x}}'), {
      '/a/1.%7B%7D': ['/a/{x}.{}', { x: '1' }],
      '/b/1.%7By': ['/b/{x}.{y', { x: '1' }],
      '/c/1/2.%7Bz': ['/c/{x}/{y}.{z', { x: '1', y: '2' }],
      '/d/%7B1%7D': ['/d/{{x}}', { x: '1' }],
    })
  })

  it('ranks them after literals and before params, more literal text first', () => {
    const router = routerOf(
      '/f/{x}',
      '/f/{a}n',
      '/f/x{b}n',
      '/f/{name}.json',
      '/f/me.json',
      '/f/{}.json',
      '/f/{+rest}',
      '/g/{x}%63',
      '/g/ab{x}',
    )

    expectMatches(router, {
      '/f/me.json': ['/f/me.json'],
      '/f/{}.json': ['/f/{}.json'],
      '/f/you.json': ['/f/{name}.json', { name: 'you' }],
      '/f/you.xn': ['/f/{a}n', { a: 'you.x' }],
      // more literal text wins, though `{a}n` sorts first by its text
      '/f/xyn': ['/f/x{b}n', { b: 'y' }],
      '/f/you': ['/f/{x}', { x: 'you' }],
      '/f/a/b': ['/f/{+rest}', { rest: 'a/b' }],
      // counted decoded, on either side
      '/g/ab1c': ['/g/ab{x}', { x: '1c' }],
      '/g/1c': ['/g/{x}%63', { x: '1' }],
    })
  })

  it('falls back to the next template, or a param, when the rest of the path does not match', () => {
    const router = routerOf(
      '/h/{name}.json/raw',
      '/h/{a}n/other',
      '/g/{x}.zip/raw',
      '/g/{id}/{+rest}',
    )

    expectMatches(router, {
      '/h/x.json/raw': ['/h/{name}.json/raw', { name: 'x' }],
      '/h/x.json/other': ['/h/{a}n/other', { a: 'x.jso' }],
      '/g/a.zip/raw': ['/g/{x}.zip/raw', { x: 'a' }],
      '/g/a.zip/other': ['/g/{id}/{+rest}', { id: 'a.zip', rest: 'other' }],
    })
  })

  it('orders two with as much literal text the same way, whatever their order or the segments after them', () => {
    const paths = ['/{a}-x', '/x-{b}', '/{a}-x/{c}', '/x-{b}/b'] as const

    for (const router of [routerOf(...paths), routerOf(...paths.toReversed())]) {
      expectMatches(router, {
        '/x-x': ['/{a}-x', { a: 'x' }],
        '/x-x/b': ['/{a}-x/{c}', { a: 'x', c: 'b' }],
      })
    }
  })

  it('keeps two apart whose text is the same before the param, or joined', () => {
    const router = routerOf(
      '/{x}.json',
      '/{x}.yaml',
      '/{x}.JSON',
      '/ab{x}',
      '/{x}ab',
      '/a{x}b',
      '/a%2F{x}b',
      '/a{x}%2Fb',
      '/a,b{x}c',
      '/a{x}b,c',
      // both would read `["a","b",""]` if quotes in them were not escaped
      '/a","b{x}',
      '/a{x}b","',
    )

    expectMatches(router, {
      '/1.json': ['/{x}.json', { x: '1' }],
      '/1.yaml': ['/{x}.yaml', { x: '1' }],
      '/1.JSON': ['/{x}.JSON', { x: '1' }],
      '/ab1': ['/ab{x}', { x: '1' }],
      '/1ab': ['/{x}ab', { x: '1' }],
      '/a1b': ['/a{x}b', { x: '1' }],
      '/a%2F1b': ['/a%2F{x}b', { x: '1' }],
      '/a1%2Fb': ['/a{x}%2Fb', { x: '1' }],
      '/a,b1c': ['/a,b{x}c', { x: '1' }],
      '/a1b,c': ['/a{x}b,c', { x: '1' }],
      '/a","b1': ['/a","b{x}', { x: '1' }],
      '/a1b","': ['/a{x}b","', { x: '1' }],
    })
  })

  it('compares the segments after two with the same text, whatever their param names', () => {
    expectMatches(routerOf('/v{a}/{b}', '/v{c}/raw'), {
      '/v1/raw': ['/v{c}/raw', { c: '1' }],
      '/v1/x': ['/v{a}/{b}', { a: '1', b: 'x' }],
    })
  })

  it('ignores a later route with the same text around other param names', () => {
    const router = routerOf(
      '/files/{name}.json',
      '/files/{filename}.json',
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
    const router = routerOf('/files/{+path}/{name}.json', '/files/{+path}/a.json', '/files/{+path}')

    expectMatches(router, {
      '/files/a/b/a.json': ['/files/{+path}/a.json', { path: 'a/b' }],
      '/files/a/b/c.json': ['/files/{+path}/{name}.json', { path: 'a/b', name: 'c' }],
      '/files/a/b/c.xml': ['/files/{+path}', { path: 'a/b/c.xml' }],
      '/files/c.json': ['/files/{+path}', { path: 'c.json' }],
    })
  })

  it('compares the last segment after a catch-all param first, more literal text first', () => {
    // the first route has a literal before its last segment, and text that sorts first
    const paths = ['/f/{+p}/x/{a}.gz', '/f/{+p}/{name}.tar.gz', '/f/{+p}/log{n}'] as const

    for (const router of [routerOf(...paths), routerOf(...paths.toReversed())]) {
      expectMatches(router, {
        '/f/1/x/a.tar.gz': ['/f/{+p}/{name}.tar.gz', { p: '1/x', name: 'a' }],
        '/f/1/x/a.gz': ['/f/{+p}/x/{a}.gz', { p: '1', a: 'a' }],
        '/f/1/log2.tar.gz': ['/f/{+p}/{name}.tar.gz', { p: '1', name: 'log2' }],
        '/f/1/log2': ['/f/{+p}/log{n}', { p: '1', n: '2' }],
      })
    }
  })

  it('matches routes added after requests', () => {
    const router = routerOf('/r/{id}')
    expectMatches(router, { '/r/1.json': ['/r/{id}', { id: '1.json' }] })

    router.add('GET', '/r/{id}.json', '/r/{id}.json')
    router.add('GET', '/r/v{n}', '/r/v{n}')
    expectMatches(router, {
      '/r/1.json': ['/r/{id}.json', { id: '1' }],
      '/r/v2': ['/r/v{n}', { n: '2' }],
    })
  })

  it('checks them in a prefix, however the prefix percent-encodes their text', () => {
    expectPrefix('/v{version}/api', {
      '/v1/api/users': true,
      '/v/api/users': false,
      '/x1/api': false,
    })
    expectPrefix('/files/{name}%2Ejson', {
      '/files/report.json': true,
      '/files/report.xml': false,
      '/files/.json': false,
    })
    expectPrefix('/{b}/a{a}', { '/1/ab': true, '/1/a': false, '/1/bb': false })
  })
})

describe('a catch-all param with text around it', () => {
  it('matches text that starts its first segment and ends its last, and decodes its value', () => {
    expectMatches(routerOf('/files/x{+path}.json', '/x{+p}x'), {
      '/files/xa.json': ['/files/x{+path}.json', { path: 'a' }],
      '/files/xa/b.json': ['/files/x{+path}.json', { path: 'a/b' }],
      '/files/xa/b.json/c.json': ['/files/x{+path}.json', { path: 'a/b.json/c' }],
      '/files/xa/xb.json': ['/files/x{+path}.json', { path: 'a/xb' }],
      '/files/xa%2Fb.json': ['/files/x{+path}.json', { path: 'a/b' }],
      '/files/xa/b%2Ejson': ['/files/x{+path}.json', { path: 'a/b' }],
      '/files/x/.json': ['/files/x{+path}.json', { path: '/' }],
      '/files/xa/b.json/': ['/files/x{+path}.json', { path: 'a/b' }],
      '/files/x.json': undefined,
      '/files/xa/b.xml': undefined,
      '/files/a/b.json': undefined,
      '/files/ax/b.json': undefined,
      '/files/xa/b.jsonl': undefined,
      '/files/xa': undefined,
      '/files': undefined,
      // the same text before and after still needs a value between them
      '/xax': ['/x{+p}x', { p: 'a' }],
      '/xxx': ['/x{+p}x', { p: 'x' }],
      '/xa/bx': ['/x{+p}x', { p: 'a/b' }],
      '/xx': undefined,
      '/aax': undefined,
    })
  })

  it('matches text on one side only', () => {
    expectMatches(routerOf('/a/ver{+rest}', '/b/{+rest}:raw', '/c/é{+rest}'), {
      '/a/ver1/x': ['/a/ver{+rest}', { rest: '1/x' }],
      '/a/ver': undefined,
      '/a/x/ver1': undefined,
      '/a/vir1/x': undefined,
      '/a/VER1/x': undefined,
      '/b/x/y:raw': ['/b/{+rest}:raw', { rest: 'x/y' }],
      '/b//y:raw': ['/b/{+rest}:raw', { rest: '/y' }],
      '/b/x:raw/y': undefined,
      '/b/x/y:row': undefined,
      '/b/x/y:RAW': undefined,
      '/c/%C3%A91/x': ['/c/é{+rest}', { rest: '1/x' }],
    })
  })

  it('keeps an encoded slash in its text inside one segment', () => {
    expectMatches(routerOf('/a%2F{+path}', '/{+path}%2Fb'), {
      '/a%2F1/c': ['/a%2F{+path}', { path: '1/c' }],
      '/a/1/c': undefined,
      '/c/1%2Fb': ['/{+path}%2Fb', { path: 'c/1' }],
      '/c/1/b': undefined,
    })
  })

  it('matches segments after it, read from the end', () => {
    const router = routerOf('/f/x{+path}.json/{version}/raw', '/g/{+p}.tar/{name}.gz')

    expectMatches(router, {
      '/f/xa/b.json/v1/raw': ['/f/x{+path}.json/{version}/raw', { path: 'a/b', version: 'v1' }],
      '/f/xa.json/v1/raw': ['/f/x{+path}.json/{version}/raw', { path: 'a', version: 'v1' }],
      '/f/xa/v1/raw': undefined,
      '/f/xa/b/v1/raw': undefined,
      '/f/a.json/v1/raw': undefined,
      '/f/a/b.json/v1/raw': undefined,
      '/f/xa.json/v1/log': undefined,
      '/f/xa.json/raw': undefined,
      '/g/a/b.tar/c.gz': ['/g/{+p}.tar/{name}.gz', { p: 'a/b', name: 'c' }],
    })
  })

  it('ranks it after a param, and before a plain catch-all param, more literal text first', () => {
    const paths = [
      '/f/{+p}',
      '/f/x{+p}',
      '/f/{+p}.gz',
      '/f/{+p}.tar.gz',
      '/f/{name}',
      '/f/{name}.gz',
      '/f/{name}.tar.gz',
    ] as const

    for (const router of [routerOf(...paths), routerOf(...paths.toReversed())]) {
      expectMatches(router, {
        '/f/a.tar.gz': ['/f/{name}.tar.gz', { name: 'a' }],
        '/f/a.gz': ['/f/{name}.gz', { name: 'a' }],
        '/f/a': ['/f/{name}', { name: 'a' }],
        '/f/a/b.tar.gz': ['/f/{+p}.tar.gz', { p: 'a/b' }],
        '/f/a/b.gz': ['/f/{+p}.gz', { p: 'a/b' }],
        '/f/xa/b': ['/f/x{+p}', { p: 'a/b' }],
        '/f/a/b': ['/f/{+p}', { p: 'a/b' }],
      })
    }
  })

  it('ranks its text by the length on both sides together', () => {
    const paths = [
      '/f/a{+p}',
      '/f/ab{+p}',
      '/f/{+p}n',
      '/f/{+p}an',
      '/f/ab{+p}n',
      '/f/cd{+p}n',
      '/f/{+p}.json',
      '/f/{+p}.jpeg',
    ] as const

    for (const router of [routerOf(...paths), routerOf(...paths.toReversed())]) {
      expectMatches(router, {
        '/f/ab1/2.json': ['/f/{+p}.json', { p: 'ab1/2' }],
        '/f/ab1/2.jpeg': ['/f/{+p}.jpeg', { p: 'ab1/2' }],
        '/f/ab1/2an': ['/f/ab{+p}n', { p: '1/2a' }],
        '/f/cd1/2n': ['/f/cd{+p}n', { p: '1/2' }],
        '/f/1/2an': ['/f/{+p}an', { p: '1/2' }],
        '/f/1/2n': ['/f/{+p}n', { p: '1/2' }],
        '/f/ab1/2': ['/f/ab{+p}', { p: '1/2' }],
        '/f/a1/2': ['/f/a{+p}', { p: '1/2' }],
      })
    }
  })

  it('ranks segments after it before its text', () => {
    const paths = ['/f/{+p}w', '/f/{+p}/raw'] as const

    for (const router of [routerOf(...paths), routerOf(...paths.toReversed())]) {
      expectMatches(router, {
        '/f/a/raw': ['/f/{+p}/raw', { p: 'a' }],
        '/f/a/new': ['/f/{+p}w', { p: 'a/ne' }],
      })
    }
  })

  it('ranks text that ends it before a param in the same segment, or longer text that starts it', () => {
    // as in Firestore's API, `/v1/{+parent}:runQuery` and `/v1/{+parent}/{collectionId}`
    const paths = [
      '/f/{+p}/{id}',
      '/f/{+p}:run',
      '/f/{+p}/v{id}',
      '/f/{+p}/{id}-b:run',
      '/f/{+p}/a:run',
      '/f/{+p}/x/{id}',
      '/f/{+p}/{id}/log',
      '/f/{+p}:run/log',
      '/f/x{+p}',
      '/f/x{+p}!',
      '/f/long{+p}',
      '/f/{+p}!',
    ] as const

    for (const router of [routerOf(...paths), routerOf(...paths.toReversed())]) {
      expectMatches(router, {
        '/f/1/2': ['/f/{+p}/{id}', { p: '1', id: '2' }],
        '/f/1/2:run': ['/f/{+p}:run', { p: '1/2' }],
        '/f/1/v2:run': ['/f/{+p}/v{id}', { p: '1', id: '2:run' }],
        '/f/1/2-b:run': ['/f/{+p}/{id}-b:run', { p: '1', id: '2' }],
        '/f/1/a:run': ['/f/{+p}/a:run', { p: '1' }],
        '/f/1/x/2:run': ['/f/{+p}:run', { p: '1/x/2' }],
        '/f/1/2/log': ['/f/{+p}/{id}/log', { p: '1', id: '2' }],
        '/f/1/2:run/log': ['/f/{+p}:run/log', { p: '1/2' }],
        '/f/x1/2': ['/f/{+p}/{id}', { p: 'x1', id: '2' }],
        '/f/x1/2!': ['/f/x{+p}!', { p: '1/2' }],
        '/f/long1/2!': ['/f/{+p}!', { p: 'long1/2' }],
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
    expectPrefix('/files/x{+path}.json', { '/files/xa/b.json': true, '/other/xa.json': false })
  })
})
