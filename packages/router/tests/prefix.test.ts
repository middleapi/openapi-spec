import { createPrefixMatcher } from '@openapi-spec/router'

import { expectPrefix, routerOf } from './helpers'

describe('createPrefixMatcher', () => {
  it('matches the segments of the prefix, then anything', () => {
    expectPrefix('/users/{userId}', {
      '/users/din': true,
      '/users/din/': true,
      '/users/din/info/settings': true,
      '/users/din//x': true,
      '/users/%64in': true,
      '/%75sers/din': true,
      '/users/%2F': true,
      '/users': false,
      '/users/': false,
      '/users//info': false,
      '/usersx/din': false,
      '/projects/42/info': false,
    })
    expectPrefix('/{workspaceId}/planets', {
      '/w1/planets': true,
      '/w1/planets/earth': true,
      '//planets': false,
      '/w1/moons': false,
      '/planets': false,
    })
    expectPrefix('/{org}/Repos', { '/o/Repos/1': true, '/o/repos/1': false })
    expectPrefix('/{org}/{repo}', { '/o/r': true, '/o': false, '/o/': false })
  })

  it('matches a prefix of literal segments, ignoring its trailing slash', () => {
    expectPrefix('/api/v1', {
      '/api/v1': true,
      '/api/v1/': true,
      '/api/v1/users': true,
      '/%61pi/v1/users': true,
      '/api': false,
      '/API/v1': false,
      '/api/v1x': false,
      '/api/v2/users': false,
      '/api/v2/a%20b': false,
      '/api//v1': false,
      '/api/v1/../v2': true,
    })
    expectPrefix('/api/', {
      '/api': true,
      '/api/': true,
      '/api/info': true,
      '/api/info/api/x': true,
      '/apiinfo': false,
      '/app/api/x': false,
      '/other/info': false,
    })
    expectPrefix('/', { '/': true, '/a/b': true })
  })

  it('matches params and literals before a catch-all param', () => {
    expectPrefix('/{org}/{repo}/files/{+path}', {
      '/o/r/files': true,
      '/o/r/files/': true,
      '/o/r/files/a/b': true,
      '/%6F/r/%66iles/a': true,
      '/o/r/filesx': false,
      '/o//files': false,
      '/o/r': false,
      '/o/r/blobs/a': false,
    })
    expectPrefix('/files/{+path}.gz', { '/files/a': true, '/%66iles/a': true, '/file/a': false })
    expectPrefix('/files/{+path}/x', {
      '/files': true,
      '/files/a/b/info': true,
      '/filesx': false,
    })
    expectPrefix('/files/v1{+path}', {
      '/files/v1a/b': true,
      '/files/v%31a': true,
      '/files/a': false,
      '/files/ab%20c': false,
      '/files/v2a': false,
      '/files/x1a': false,
      '/files/x1/files/v1': false,
    })
    expectPrefix('/{+path}', { '/': true, '//': true, '/a': true, '/a/b%2F': true })
  })

  it('compares each segment of a long prefix', () => {
    expectPrefix('/{org}/a/b/{id}/c/d', {
      '/o/a/b/1/c/d/e': true,
      '//a/b/1/c/d': false,
      '/o/ax/b/1/c/d': false,
      '/o/a/bx/1/c/d': false,
      '/o/a/b//c/d': false,
      '/o/a/b/1/cx/d': false,
      '/o/a/b/1/c/dx': false,
      '/o/a/b/1/c': false,
      '/o/a/b/1': false,
      '/o/a/b': false,
    })
    expectPrefix('/api/v1/users', {
      '/api/v1/users': true,
      '/api/v1/users/1/api/v1/users/2': true,
      '/api/v1/teams': false,
      '//api/v1/user/api/v1/users': false,
    })
    expectPrefix('/a/b/c/d', {
      '/%61/b/c/d/e': true,
      '/a/b/c/%64/e': true,
      '/%61/bx/c/d': false,
      '/%61/b/cx/d': false,
      '/%61/b/c/dx': false,
    })
    const long = '/{x}/a'.repeat(500) as `/${string}`
    expectPrefix(long, {
      [`${'/1/a'.repeat(500)}/b`]: true,
      [`${'/1/a'.repeat(499)}/1/b`]: false,
      [`${'/1/a'.repeat(499)}/1`]: false,
    })
  })

  it('compares decoded text, keeping malformed escapes as written', () => {
    expectPrefix('/a%25b', {
      '/a%25b': true,
      '/a%25b/x': true,
      '/a%b': true,
      '/ab': false,
      '/a%2525b': false,
    })
    expectPrefix('/a%2541', { '/a%2541': true, '/a%41': false, '/aA': false })
    expectPrefix('/{x}/%2541', { '/1/%2541': true, '/1/%41': false })
    expectPrefix('/api', { '/api/%ZZ': true, '/api/%': true, '/%ZZ': false, '/api%ZZ': false })
    expectPrefix('/caf%C3%A9', {
      '/café': true,
      '/café/x': true,
      '/caf%c3%a9/x': true,
      '/caf%C3%A9/a%2Fb': true,
      '/caf%C3%A9/%ZZ': true,
      '/cafe': false,
      '/caf%E9': false,
    })
    expectPrefix('/caf%C3%A9/%ZZ', { '/café/%ZZ': true, '/café/x': false })
    expectPrefix('/%7Bid%7D', {
      '/{id}': true,
      '/%7bid%7d/x': true,
      '/%257Bid%257D': false,
      '/1': false,
    })
    expectPrefix('/a/%7Bid%7D', { '/%61/{id}': true, '/%61/1': false })
    expectPrefix('/a', { '/%61/b%20c': true, '/%62/a%20c': false })
    expectPrefix('/v1^beta', {
      '/v1^beta/info': true,
      '/v1%5Ebeta/info': true,
      '/v1beta/info': false,
    })
  })

  it('tells close texts apart, before and after a param', () => {
    // As in the test of the router in `encoding.test.ts`
    const texts = ['a', 'A', ' ', ' a', 'a ', 'é', 'e\u0301', '%2541']

    for (const text of texts) {
      for (const other of texts) {
        expectPrefix(`/${text}`, { [`/${other}/1`]: text === other })
        expectPrefix(`/${text}/{x}`, { [`/${other}/1`]: text === other })
        expectPrefix(`/{x}/${text}`, { [`/1/${other}`]: text === other })
      }
    }
  })

  it('keeps empty segments and encoded slashes in a prefix', () => {
    expectPrefix('/x%2Fy', { '/x%2Fy': true, '/x%2fy/z': true, '/x/y': false })
    expectPrefix('/x/y', { '/x%2Fy': false, '/x/y/a%2Fb': true })
    expectPrefix('/a//b%2Fc', {
      '/a//b%2Fc': true,
      '/a//b%2fc/info': true,
      '/a/b%2Fc': false,
      '/a//b/c': false,
    })
    expectPrefix('/a//b', { '/a//b': true, '/a//b/c': true, '/a//c': false, '/a/b': false })
    expectPrefix('/a//{+path}', { '/a//b': true, '/a/b/c': false })
    expectPrefix('/a//', { '/a//': true, '/a//info': true, '/a': false, '/a/b': false })
    expectPrefix('//', { '//': true, '/': true, '//a': true, '/a': false })
  })

  it('matches names that objects inherit as literal text', () => {
    expectPrefix('/__proto__/{id}', {
      '/__proto__/1': true,
      '/%5F_proto__/1/x': true,
      '/__proto__': false,
      '/constructor/1': false,
    })
  })

  it('accepts the names and the literal text that routes accept', () => {
    const prefix = '/a}/{0}/{-}/{_a}/:id/*/../a?b#c/%zz/{}/{b'
    expectPrefix(prefix, {
      '/a}/1/2/3/:id/*/../a%3Fb%23c/%zz/{}/{b/x': true,
      '/a}/1/2/3/4/*/../a%3Fb%23c/%zz/{}/{b/x': false,
    })
    expect(() => routerOf(prefix)).not.toThrowError()
  })

  it('matches every request that a route under the prefix matches', () => {
    const prefixes: `/${string}`[] = [
      '/',
      '/api',
      '/api/v1/',
      '/{workspace}',
      '/{workspace}/planets',
      '/caf%C3%A9',
      '/x%2Fy',
      '/a//b',
      '/%7Bid%7D',
      '/__proto__',
      '/a%25b',
      '/files/{+path}',
      '/{id}/{+rest}',
    ]
    const suffixes = ['', '/', '/{id}', '/items', '/items/{id}', '/{+more}', '/{a}/x', '//', '/%61']
    const requests: `/${string}`[] = [
      '/',
      '//',
      '/api',
      '/api/items',
      '/api/v1',
      '/api/v1/items',
      '/api/v1/items/1',
      '/api/v1//',
      '/api/v1/%61',
      '/api/v2/items',
      '/w1',
      '/w1/planets',
      '/w1/planets/earth',
      '/w1/planets/a/x',
      '/w1/moons',
      '//planets',
      '/café/items',
      '/caf%C3%A9/items/1',
      '/x%2Fy/1',
      '/x/y/1',
      '/a//b/1',
      '/a//b//',
      '/a/b/1',
      '/{id}/items',
      '/%7Bid%7D/a/x',
      '/__proto__/1',
      '/%5F_proto__/items',
      '/files',
      '/files/a/b',
      '/files/a/b/items',
      '/a%25b/a',
      '/a%b/items/1',
      '/1/2/3',
    ]

    let matched = 0
    for (const prefix of prefixes) {
      const matches = createPrefixMatcher(prefix)
      for (const suffix of suffixes) {
        const route = `${prefix.endsWith('/') ? prefix.slice(0, -1) : prefix}${suffix}`
        if ((route.match(/\{\+/g) ?? []).length > 1) {
          continue
        }
        const router = routerOf(route === '' ? '/' : (route as `/${string}`))
        for (const request of requests) {
          if (router.match('GET', request) !== undefined) {
            matched++
            expect(matches(request), `${prefix} for ${request}, which ${route} matches`).toBe(true)
          }
        }
      }
    }

    // most pairs match nothing, so make sure enough do for the check to mean something
    expect(matched).toBeGreaterThan(100)
  })
})
