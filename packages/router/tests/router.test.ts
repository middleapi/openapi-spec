import { createPrefixMatcher, Router } from '@openapi-spec/router'

import type { Expected } from './helpers'
import { expectMatches, routerOf } from './helpers'

describe('Router', () => {
  describe('literal segments', () => {
    it('matches a route by method and path', () => {
      const router = new Router<string>()
      router.add('POST', '/planet/create', 'create')
      router.add('GET', '/planet/create', 'read')

      expectMatches(
        router,
        {
          '/planet/create': ['create'],
          '/planet/cre%61te': ['create'],
          '/planet': undefined,
          '/pl%61net': undefined,
          '/planet/create/more': undefined,
          '/planet%2Fcreate': undefined,
        },
        'POST',
      )
      expectMatches(router, { '/planet/create': ['read'] })
      expectMatches(router, { '/planet/create': undefined }, 'PUT')
      expectMatches(router, { '/planet/create': undefined }, 'HEAD')
      expectMatches(router, { '/planet/create': undefined }, 'post')
    })

    it('matches only paths that start with a slash', () => {
      expectMatches(routerOf('/users', '/users/{id}', '/files/{+path}'), {
        '*': undefined,
        '*users': undefined,
        '*users/1': undefined,
        '*files/a/b': undefined,
        'users/1': undefined,
        'http://host/users/1': undefined,
      })
    })

    it('matches a route whose data is `undefined`', () => {
      const router = new Router<string | undefined>()
      router.add('GET', '/a', undefined)
      router.add('GET', '/a', 'second')
      router.add('GET', '/b/{id}', undefined)
      router.add('GET', '/b/{id}', 'second')

      expect(router.match('GET', '/a')).toStrictEqual({ data: undefined, params: undefined })
      expect(router.match('GET', '/%61')).toStrictEqual({ data: undefined, params: undefined })
      expect(router.match('GET', '/b/1')).toStrictEqual({ data: undefined, params: { id: '1' } })
      expect(router.match('GET', '/c')).toBeUndefined()
    })

    it('returns the data itself, not a copy', () => {
      const data = {}
      const router = new Router<object>()
      router.add('GET', '/a/{id}', data)

      expect(router.match('GET', '/a/1')!.data).toBe(data)
    })

    it('matches path text literally, even characters that are route syntax elsewhere', () => {
      const literals = [
        '/.',
        '/./ping',
        '/../ping',
        '/a/../ping',
        '/a/%2F',
        '/a%20',
        '/*',
        '/(x)',
        '/items:batchGet',
        '/{}',
        '/{id',
        '/id}',
        '/v1/{name=projects/*}',
      ] as const
      const router = routerOf(...literals, '/what%3F', '/id}/{x}', '/f/{+p}/id}')

      for (const path of literals) {
        expectMatches(router, { [path]: [path] })
      }

      expectMatches(router, {
        '/anything': undefined,
        '/x': undefined,
        '/itemsfoo': undefined,
        '/a': undefined,
        '/a/': undefined,
        '/f/1/id}': ['/f/{+p}/id}', { p: '1' }],
        '/f/1/id': undefined,
        '/id}/1': ['/id}/{x}', { x: '1' }],
        '/what%3F': ['/what%3F'],
        '/what': undefined,
      })
    })
  })

  describe('trailing and empty segments', () => {
    it('ignores one trailing slash in routes and requests', () => {
      expectMatches(routerOf('/', '/ping', '/echo/', '/a/{x}', '/b/{x}/', '/c/{+x}/'), {
        '/': ['/'],
        '//': ['/'],
        '/ping/': ['/ping'],
        '/p%69ng/': ['/ping'],
        '/echo': ['/echo/'],
        '/echo/': ['/echo/'],
        '/a/1/': ['/a/{x}', { x: '1' }],
        '/b/1': ['/b/{x}/', { x: '1' }],
        '/b/1/': ['/b/{x}/', { x: '1' }],
        '/c/1/2': ['/c/{+x}/', { x: '1/2' }],
        // a second slash is an empty segment
        '/ping//': undefined,
        '///': undefined,
        '////': undefined,
        '/a/1//': undefined,
        '/a/%31//': undefined,
        '//p%69ng': undefined,
        '/b/1//': undefined,
        // an encoded slash is not a trailing slash
        '/a/1%2F': ['/a/{x}', { x: '1/' }],
      })
    })

    it('matches empty segments only as written', () => {
      expectMatches(routerOf('/a/b', '/a//c'), {
        '/a//b': undefined,
        '//a/b': undefined,
        '/a//c': ['/a//c'],
        '/a/c': undefined,
      })
      expectMatches(routerOf('//d', '///e', '/f//g//h', '/%69//j/', '///', '////'), {
        '//d': ['//d'],
        '/d': undefined,
        '///e': ['///e'],
        '//e': undefined,
        '/f//g//h': ['/f//g//h'],
        '/i//j': ['/%69//j/'],
        '///': ['///'],
        '////': ['////'],
        '//': undefined,
      })

      // `/` has one empty segment, and `//` the same one and a trailing slash
      expectMatches(routerOf('//', '/{id}', '/'), { '/': ['//'], '//': ['//'] })
    })

    it('matches empty segments before, between, and after params', () => {
      expectMatches(routerOf('/a//{x}', '/{a}//{b}', '/c/{x}//', '/d/{+x}//b', '/e//{+x}'), {
        '/a//1': ['/a//{x}', { x: '1' }],
        '/a/1': undefined,
        '/a///1': undefined,
        '/p//q': ['/{a}//{b}', { a: 'p', b: 'q' }],
        '/p/q': undefined,
        '//p/q': undefined,
        '/c/1//': ['/c/{x}//', { x: '1' }],
        '/c/1///': undefined,
        '/c/1/': undefined,
        '/d/1/2//b': ['/d/{+x}//b', { x: '1/2' }],
        '/d/1/2/b': undefined,
        '/e//1/2': ['/e//{+x}', { x: '1/2' }],
        '/e/1/2': undefined,
      })
    })
  })

  describe('params', () => {
    it('matches a non-empty segment and decodes its value', () => {
      expectMatches(routerOf('/nested/echo/{value}'), {
        '/nested/echo/world': ['/nested/echo/{value}', { value: 'world' }],
        '/nested/%65cho/dinwwwh%2F': ['/nested/echo/{value}', { value: 'dinwwwh/' }],
        '/nested/echo/a%20b/': ['/nested/echo/{value}', { value: 'a b' }],
        '/nested/echo/..': ['/nested/echo/{value}', { value: '..' }],
        '/nested/echo': undefined,
        '/nested/echo/': undefined,
        '/nested/echo//': undefined,
        '/nested/echo/a/b': undefined,
      })
    })

    it('supports names that are not identifiers, and repeated names, the last value winning', () => {
      const router = routerOf(
        '/users/{user-id}',
        '/digits/{0}/{1st}',
        '/marks/{-}/{_a}',
        '/repeated/{id}/{id}',
        // shares both params with the route before it
        '/repeated/{id}/{id}/x',
        '/repeated/after/{+path}/{id}/{id}',
      )
      expectMatches(router, {
        '/users/a-id': ['/users/{user-id}', { 'user-id': 'a-id' }],
        '/digits/a/b': ['/digits/{0}/{1st}', { '0': 'a', '1st': 'b' }],
        '/marks/a/b': ['/marks/{-}/{_a}', { '-': 'a', '_a': 'b' }],
        '/repeated/a/b': ['/repeated/{id}/{id}', { id: 'b' }],
        '/repeated/a/b/x': ['/repeated/{id}/{id}/x', { id: 'b' }],
        '/repeated/after/a/b/c': ['/repeated/after/{+path}/{id}/{id}', { path: 'a', id: 'c' }],
      })
    })

    it('returns a new params object for each match', () => {
      const router = routerOf('/a/{id}')

      expect(router.match('GET', '/a/1')!.params).not.toBe(router.match('GET', '/a/1')!.params)
    })

    it('matches a route that starts like the one added before it', () => {
      const router = routerOf(
        '/{p}/b',
        '/{page}/c',
        '/a/{x}/{y}/b',
        '/a/{x}/{y}/c',
        '/a/b/c',
        '/a/b/{y}',
        '/a/{x}',
        '/a/{x}/d',
        '/A/{x}',
      )

      expectMatches(router, {
        '/z/c': ['/{page}/c', { page: 'z' }],
        '/a/1/2/c': ['/a/{x}/{y}/c', { x: '1', y: '2' }],
        '/a/b/1': ['/a/b/{y}', { y: '1' }],
        '/a/1/d': ['/a/{x}/d', { x: '1' }],
        '/A/1': ['/A/{x}', { x: '1' }],
      })
    })
  })

  describe('catch-all params', () => {
    it('matches one or more segments, decoding them and keeping empty ones, but not an empty value', () => {
      const long = `${'a/'.repeat(100_000)}b` as const
      expectMatches(routerOf('/files/{+path}'), {
        '/files/a': ['/files/{+path}', { path: 'a' }],
        '/files/a/b/c%2Fd': ['/files/{+path}', { path: 'a/b/c/d' }],
        '/files/https%3A//example.com/a': ['/files/{+path}', { path: 'https://example.com/a' }],
        '/files//etc/hosts': ['/files/{+path}', { path: '/etc/hosts' }],
        '/files/a//': ['/files/{+path}', { path: 'a//' }],
        '/files/%2F': ['/files/{+path}', { path: '/' }],
        '/files/..%2Fetc': ['/files/{+path}', { path: '../etc' }],
        [`/files/${long}`]: ['/files/{+path}', { path: long }],
        '/files///': ['/files/{+path}', { path: '//' }],
        '/files////': ['/files/{+path}', { path: '///' }],
        '/files': undefined,
        '/files/': undefined,
        '/files//': undefined,
      })
    })

    it('keeps the last slash of a request in its value only when it ends the route', () => {
      const router = routerOf(
        '/files/{+path}',
        '/v{n}/{+path}',
        '/x{+path}',
        '/slash/{+path}/',
        '/json/{+path}.json',
        '/raw/{+path}/raw',
        '/last/{+path}/{id}',
      )

      expectMatches(router, {
        '/files/docs': ['/files/{+path}', { path: 'docs' }],
        '/files/docs/': ['/files/{+path}', { path: 'docs/' }],
        '/files/a/b/': ['/files/{+path}', { path: 'a/b/' }],
        '/files/a%20b/': ['/files/{+path}', { path: 'a b/' }],
        '/files/docs%2F': ['/files/{+path}', { path: 'docs/' }],
        '/files/docs%2F/': ['/files/{+path}', { path: 'docs//' }],
        '/v1/docs/': ['/v{n}/{+path}', { n: '1', path: 'docs/' }],
        '/xa/': ['/x{+path}', { path: 'a/' }],
        '/xa/b/': ['/x{+path}', { path: 'a/b/' }],
        '/x/': undefined,
        '/slash/docs/': ['/slash/{+path}/', { path: 'docs' }],
        '/slash/docs//': ['/slash/{+path}/', { path: 'docs/' }],
        '/json/a.json/': ['/json/{+path}.json', { path: 'a' }],
        '/raw/a/raw/': ['/raw/{+path}/raw', { path: 'a' }],
        '/last/a/1/': ['/last/{+path}/{id}', { path: 'a', id: '1' }],
      })

      // The two are one route, so the first one added decides.
      expectMatches(routerOf('/{+path}', '/{+path}/'), { '/a/': ['/{+path}', { path: 'a/' }] })
      expectMatches(routerOf('/{+path}/', '/{+path}'), { '/a/': ['/{+path}/', { path: 'a' }] })
    })

    it('matches segments after it', () => {
      const router = routerOf(
        '/files/{+path}/raw',
        '/files/{+path}/log',
        '/files/{+path}/Log',
        '/files/{+path}/tar',
        '/{name}/{+rest}',
        '/blobs/{+path}/{version}',
      )

      expectMatches(router, {
        '/files/a/b/raw': ['/files/{+path}/raw', { path: 'a/b' }],
        '/files/a/b/log': ['/files/{+path}/log', { path: 'a/b' }],
        '/files/a/b/Log': ['/files/{+path}/Log', { path: 'a/b' }],
        '/files/a/b/tar': ['/files/{+path}/tar', { path: 'a/b' }],
        '/files/raw': ['/{name}/{+rest}', { name: 'files', rest: 'raw' }],
        '/files/a/draw': ['/{name}/{+rest}', { name: 'files', rest: 'a/draw' }],
        '/files/a/RAW': ['/{name}/{+rest}', { name: 'files', rest: 'a/RAW' }],
        '/blobs/a/b/v2': ['/blobs/{+path}/{version}', { path: 'a/b', version: 'v2' }],
        '/a/b/c%2Fd': ['/{name}/{+rest}', { name: 'a', rest: 'b/c/d' }],
      })

      // Fewer segments than the route needs.
      expectMatches(routerOf('/{+path}/{id}/{version}', '/{org}/{+path}/{id}/{version}'), {
        '/a': undefined,
        '/a/b': undefined,
      })
    })

    it('compares each segment before it', () => {
      const path = '/a/{b}/c/v{d}/{e}/f/{+g}'
      const router = routerOf(path, '/a/{b}/c/v{d}/{e}/f')

      expectMatches(router, {
        '/a/1/c/v2/3/f': ['/a/{b}/c/v{d}/{e}/f', { b: '1', d: '2', e: '3' }],
        '/a/1/c/v2/3/f/4/5/6/7/8/9': [path, { b: '1', d: '2', e: '3', g: '4/5/6/7/8/9' }],
        '/x/1/c/v2/3/f/4': undefined,
        '/a//c/v2/3/f/4': undefined,
        '/a/1/x/v2/3/f/4': undefined,
        '/a/1/c/x2/3/f/4': undefined,
        '/a/1/c/v2//f/4': undefined,
        '/a/1/c/v2/3/x/4': undefined,
      })
    })

    it('reads each param around it by itself', () => {
      const path = '/{a}/{b}/{+path}/v{n}.json/{id}'

      expectMatches(routerOf(path), {
        '/%20a/b%20//c//d/e/v1.json/%C3%A9/': [
          path,
          { a: ' a', b: 'b ', path: '/c//d/e', n: '1', id: 'é' },
        ],
      })
    })

    it('falls back to the next route when no segment is left for it', () => {
      const router = routerOf('/files/{+path}', '/{+path}', '/{name}')

      // repeated, so a result that depends on state left by a match would show up
      for (let i = 0; i < 2; i++) {
        expectMatches(router, { '/files': ['/{name}', { name: 'files' }] })
      }

      expectMatches(router, {
        '/files/a': ['/files/{+path}', { path: 'a' }],
        '/a/b': ['/{+path}', { path: 'a/b' }],
      })
    })
  })

  describe('invalid paths', () => {
    it('throws for more than one catch-all param, adding nothing', () => {
      const router = new Router<string>()

      const error = new TypeError(
        'OpenAPI path "/{+a}/x/{+b}" has more than one catch-all param ({+name}). Use one per path.',
      )
      expect(() => router.add('GET', '/{+a}/x/{+b}', 'invalid')).toThrowError(error)
      expect(router.match('GET', '/a/x/b')).toBeUndefined()
      expect(() => createPrefixMatcher('/{+a}/x/{+b}')).toThrowError(error)

      for (const path of [
        '/{+a-b}/x{+c-d}',
        '/a{+path}/{+name}.json',
        '/{+a}/\n{+b}',
        '/v/{+a}/items/{id}/parts/{+b}',
      ] as const) {
        expect(() => router.add('GET', path, path)).toThrowError(
          `OpenAPI path "${path}" has more than one catch-all param`,
        )
      }
    })

    it('throws for an unsupported param name, adding nothing', () => {
      const router = new Router<string>()
      const chars = ' !"#$%&\'()*+,.:;<=>?@[\\]^`|~\n'.split('')

      for (const path of [
        ...chars.map((char) => `/{a${char}}` as const),
        '/{a.b}',
        '/{+}',
        '/{++a}',
        '/{a b}',
        '/x/{+a.b}',
        '/x/{id}.{a.b}',
        '/users/{id}/posts/{post.id}/comments',
        '/{$x}',
        '/{é}',
      ] as const) {
        const error = new TypeError(
          `OpenAPI path "${path}" has an unsupported param name. Use ASCII letters, digits, "_", and "-".`,
        )
        expect(() => router.add('GET', path, path)).toThrowError(error)
        expect(() => createPrefixMatcher(path)).toThrowError(error)
      }
      expect(router.match('GET', '/a.b')).toBeUndefined()
      expect(router.match('GET', '/%7Ba.b%7D')).toBeUndefined()
    })

    it('accepts `{+` more than once when only one is a catch-all param', () => {
      expectMatches(routerOf('/{id}/{+c}/{+d', '/e/{+f/{+g}'), {
        '/1/2/3/{+d': ['/{id}/{+c}/{+d', { id: '1', c: '2/3' }],
        '/e/{+f/1/2': ['/e/{+f/{+g}', { g: '1/2' }],
      })
    })

    it('accepts the param syntax of other routers as literal text', () => {
      expectMatches(routerOf('/:id/*', '/a/:id?'), {
        '/:id/*': ['/:id/*'],
        '/a/:id%3F': ['/a/:id?'],
        '/1/2': undefined,
        '/a/1': undefined,
      })
    })

    it('accepts braces around nothing or around a `/` next to a param', () => {
      expectMatches(routerOf('/{}}{a}b}', '/{a}{/}{b}', '/{+a/}/{+b}/{+c/}+d}'), {
        '/{}}1b}': ['/{}}{a}b}', { a: '1' }],
        '/1{/}2': ['/{a}{/}{b}', { a: '1', b: '2' }],
        '/{+a/}/1/2/{+c/}+d}': ['/{+a/}/{+b}/{+c/}+d}', { b: '1/2' }],
      })
    })
  })

  it('matches with over a thousand routes, segments, params, and methods, and with long text', () => {
    const range = Array.from({ length: 1100 }, (_, i) => i)
    const long = 'x'.repeat(1100)
    const params = range.map((i) => `/{p${i}}` as const).join('') as `/${string}`
    const router = routerOf(
      ...range.map((i) => `/a/b${i}` as const),
      ...range.map((i) => `/a/{x}.${i}` as const),
      `/${long}/{${long}}/${long}{y}`,
      `/b/{x}${long}`,
      `/b/{x}y${long}`,
      params,
    )
    for (const i of range) {
      router.add(`METHOD${i}`, '/', String(i))
    }

    expectMatches(router, {
      '/a/b0': ['/a/b0'],
      '/a/b1099': ['/a/b1099'],
      '/a/1.0': ['/a/{x}.0', { x: '1' }],
      '/a/1.1099': ['/a/{x}.1099', { x: '1' }],
      [`/${long}/${long}/${long}1`]: [`/${long}/{${long}}/${long}{y}`, { [long]: long, y: '1' }],
      [`/b/1${long}`]: [`/b/{x}${long}`, { x: '1' }],
      [`/b/1y${long}`]: [`/b/{x}y${long}`, { x: '1' }],
      [`/b/1y${long.slice(1)}`]: undefined,
      [range.map((i) => `/${i}`).join('')]: [
        params,
        Object.fromEntries(range.map((i) => [`p${i}`, String(i)])),
      ],
    })
    expectMatches(router, { '/': ['1099'] }, 'METHOD1099')
  })

  it('keeps every route when a request runs out of stack', () => {
    // V8 compiles a regex on its second use, and up to Node 22 ends the process if
    // the stack is full then, so the router's has to be compiled before.
    routerOf('/{x}/{y}').match('GET', '/1/2')

    const router = routerOf('/a/{x}/b/{y}', '/a/{x}/{y}.json', '/a/{+x}/c')
    // Overflows the stack, then asks again with a frame more of it each time,
    // until a request gets through.
    const ask = (): unknown => {
      try {
        return ask()
      } catch {
        return router.match('GET', '/a/1/b/2')
      }
    }

    expect(ask()).toEqual({ data: '/a/{x}/b/{y}', params: { x: '1', y: '2' } })
    expectMatches(router, {
      '/a/1/2.json': ['/a/{x}/{y}.json', { x: '1', y: '2' }],
      '/a/1/2/c': ['/a/{+x}/c', { x: '1/2' }],
    })
  })

  it('keeps its routes and can add one again when `add` runs out of stack anywhere', () => {
    // Throws at the nth step, for each n until `add` takes fewer, where the start
    // and the end of a `push` are a step each, as a full stack can throw at any call.
    const { push } = Array.prototype
    let n = 0
    let steps: number
    do {
      const router = routerOf('/a/{x}/d', '/{x}/d')
      n++
      steps = 0
      const step = () => {
        if (++steps === n) {
          throw new RangeError('Maximum call stack size exceeded')
        }
      }
      const throwing = function (this: unknown[], ...items: unknown[]): number {
        step()
        const length = push.apply(this, items)
        step()
        return length
      }
      Reflect.defineProperty(Array.prototype, 'push', { value: throwing })
      try {
        router.add('GET', '/b/{x}/c/{y}', 'new')
      } catch {}
      Reflect.defineProperty(Array.prototype, 'push', { value: push })

      const kept: Record<string, Expected> = {
        '/a/1/d': ['/a/{x}/d', { x: '1' }],
        '/b/d': ['/{x}/d', { x: 'b' }],
      }
      expectMatches(router, kept)
      router.add('GET', '/b/{x}/c/{y}', 'new')
      expectMatches(router, { ...kept, '/b/1/c/2': ['new', { x: '1', y: '2' }] })
    } while (steps >= n)

    expect(n).toBeGreaterThan(10)
  })

  it('can add a route again when `add` runs out of stack while decoding it', () => {
    const router = routerOf('/{x}/1')
    const spy = vi.spyOn(globalThis, 'decodeURIComponent').mockImplementationOnce(() => {
      throw new RangeError('Maximum call stack size exceeded')
    })

    expect(() => router.add('GET', '/caf%C3%A9/{x}', 'new')).toThrowError(RangeError)
    expectMatches(router, { '/café/1': ['/{x}/1', { x: 'café' }] })
    router.add('GET', '/caf%C3%A9/{x}', 'new')
    expectMatches(router, { '/café/1': ['new', { x: '1' }] })
    spy.mockRestore()
  })
})
