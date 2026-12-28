import { Router } from '@openapi-spec/router'

import type { Expected } from './helpers'
import { expectMatches, routerOf } from './helpers'

describe('routes added after requests', () => {
  it('matches routes added to a tree that requests built only in part', () => {
    const router = routerOf('/a/{x}/b/{y}', '/a/{x}/c', '/d/{+p}/e', '/f/{x}.json')
    // builds `/a/{x}` and `/f/{x}.json`, but not `/a/{x}/b/{y}` or `/d/{+p}`
    expectMatches(router, {
      '/a/1/c': ['/a/{x}/c', { x: '1' }],
      '/f/1.json': ['/f/{x}.json', { x: '1' }],
    })

    router.add('GET', '/a/{z}/b/{w}', 'duplicate')
    router.add('GET', '/a/{x}/b/lit', '/a/{x}/b/lit')
    router.add('GET', '/a/{x}/b/{+q}', '/a/{x}/b/{+q}')
    router.add('GET', '/d/{+r}/e', 'duplicate')
    router.add('GET', '/d/{x}', '/d/{x}')
    router.add('GET', '/f/{x}', '/f/{x}')
    // the second reuses the `{x}` the first parsed
    router.add('GET', '/s/{x}/t/{y}', '/s/{x}/t/{y}')
    router.add('GET', '/s/{x}/t/u', '/s/{x}/t/u')
    // has `{x}` at another index than the routes before it
    router.add('GET', '/{x}', '/{x}')

    expectMatches(router, {
      '/a/1/b/2': ['/a/{x}/b/{y}', { x: '1', y: '2' }],
      '/a/1/b/lit': ['/a/{x}/b/lit', { x: '1' }],
      '/a/1/b/2/3': ['/a/{x}/b/{+q}', { x: '1', q: '2/3' }],
      '/d/1/e': ['/d/{+p}/e', { p: '1' }],
      '/d/1': ['/d/{x}', { x: '1' }],
      '/f/1': ['/f/{x}', { x: '1' }],
      '/a/1/c': ['/a/{x}/c', { x: '1' }],
      '/s/1/t/2': ['/s/{x}/t/{y}', { x: '1', y: '2' }],
      '/s/1/t/u': ['/s/{x}/t/u', { x: '1' }],
      '/1': ['/{x}', { x: '1' }],
    })
  })

  it('keeps the first of two duplicates however far requests built the tree before the second', () => {
    const duplicates: [
      first: `/${string}`,
      second: `/${string}`,
      request: `/${string}`,
      params: Record<string, string>,
    ][] = [
      ['/a/{x}/b/{y}', '/a/{p}/b/{q}', '/a/1/b/2', { x: '1', y: '2' }],
      ['/a/{x}/b/{+y}', '/a/{p}/b/{+q}/', '/a/1/b/2/3', { x: '1', y: '2/3' }],
      ['/a/{x}/b/{+y}/c', '/a/{p}/b/{+q}/c', '/a/1/b/2/c', { x: '1', y: '2' }],
      ['/a/%7Bx%7D/b/{y}', '/a/%7bx%7d/b/{q}', '/a/%7Bx%7D/b/2', { y: '2' }],
      ['/a/{x}/%7Bb%7D/{y}', '/a/{p}/%7bb%7d/{q}/', '/a/1/{b}/2', { x: '1', y: '2' }],
      ['/a/{x}/{}/{y}', '/a/{p}/%7B%7D/{q}', '/a/1/{}/2', { x: '1', y: '2' }],
    ]
    const warmups: `/${string}`[][] = [
      [],
      ['/x'],
      ['/a'],
      ['/a/1'],
      ['/a/1/b'],
      ['/a/1/b/2'],
      ['/a/1/b/2/3'],
      ['/a/%7Bx%7D/b/1', '/a/1/{}', '/a/1/%7Bb%7D/2'],
    ]

    for (const [first, second, request, params] of duplicates) {
      for (const warmup of warmups) {
        const router = new Router<string>()
        router.add('GET', first, 'first')
        for (const path of warmup) {
          router.match('GET', path)
        }
        router.add('GET', second, 'second')

        expect(router.match('GET', request), `${first} after ${warmup.join(', ')}`).toStrictEqual({
          data: 'first',
          params,
        })
      }
    }
  })

  it('prefers a literal added later over routes waiting at the same segment', () => {
    const router = routerOf('/a/{x}', '/a/{+rest}')
    // builds the root, where both routes wait at `/a`
    expectMatches(router, { '/b': undefined })

    router.add('GET', '/a/me', '/a/me')
    router.add('GET', '/a/%7Bme%7D', '/a/%7Bme%7D')
    router.add('GET', '/a/me/{+more}', '/a/me/{+more}')

    expectMatches(router, {
      '/a/me': ['/a/me'],
      '/a/%7Bme%7D': ['/a/%7Bme%7D'],
      '/a/{me}': ['/a/%7Bme%7D'],
      '/a/1': ['/a/{x}', { x: '1' }],
      '/a/me/1': ['/a/me/{+more}', { more: '1' }],
      '/a/1/2': ['/a/{+rest}', { rest: '1/2' }],
    })
  })

  it('adds routes one at a time to a node deep in the tree, with requests after each', () => {
    const expected: Record<`/${string}`, Expected> = {
      '/a/b/c/d': ['/a/b/c/d'],
      '/a/b/c/d/e': ['/a/b/c/d/e'],
      '/a/b/c/1.json': ['/a/b/c/{x}.json', { x: '1' }],
      '/a/b/c/1': ['/a/b/c/{x}', { x: '1' }],
      '/a/b/c/1/e': ['/a/b/c/{x}/e', { x: '1' }],
      '/a/b/c/1/2': ['/a/b/c/{+p}', { p: '1/2' }],
      '/a/b/c/1/2/e': ['/a/b/c/{+p}/e', { p: '1/2' }],
      '/a/b/c/1/2.json': ['/a/b/c/{+p}.json', { p: '1/2' }],
    }
    const requests = Object.keys(expected) as `/${string}`[]
    const routes = Object.values(expected).map((match) => match![0] as `/${string}`)

    for (const order of [routes, routes.toReversed()]) {
      // the first builds only the node at `/a/b/c`, and the second those after it too
      for (const warmup of [['/a/b/c/x'], requests] as const) {
        const router = new Router<string>()
        for (const path of order) {
          router.add('GET', path, path)
          router.add('GET', path, 'duplicate')
          for (const request of warmup) {
            router.match('GET', request)
          }
        }
        expectMatches(router, expected)
      }
    }
  })

  it('gives the same results whatever order routes are added in, with requests between them', () => {
    const routes: `/${string}`[] = [
      '/a/{x}',
      '/a/b/{y}',
      '/a/{+p}/c',
      '/{z}/b/c',
      '/a/%7Bb%7D/{w}',
      '/a/%7Bb%7D/c',
    ]
    const expected: Record<`/${string}`, Expected> = {
      '/a/1': ['/a/{x}', { x: '1' }],
      '/a/b': ['/a/{x}', { x: 'b' }],
      '/a/b/1': ['/a/b/{y}', { y: '1' }],
      '/a/b/c': ['/a/b/{y}', { y: 'c' }],
      '/a/1/c': ['/a/{+p}/c', { p: '1' }],
      '/a/1/2/c': ['/a/{+p}/c', { p: '1/2' }],
      '/q/b/c': ['/{z}/b/c', { z: 'q' }],
      '/a/{b}/1': ['/a/%7Bb%7D/{w}', { w: '1' }],
      '/a/%7Bb%7D/c': ['/a/%7Bb%7D/c'],
      '/a/{b}/c': ['/a/%7Bb%7D/c'],
      '/a/{b}/d': ['/a/%7Bb%7D/{w}', { w: 'd' }],
      '/a/{b}': ['/a/{x}', { x: '{b}' }],
      '/a/b/1/c': ['/a/{+p}/c', { p: 'b/1' }],
      '/a': undefined,
    }
    const requests = Object.keys(expected) as `/${string}`[]

    let first = 0
    for (const order of permutations(routes)) {
      const router = new Router<string>()
      for (const [i, path] of order.entries()) {
        router.add('GET', path, path)
        // a different request after each add, building different parts of the tree
        router.match('GET', requests[(i * 5) % requests.length]!)
      }

      // checks build the tree too, so each router starts them at another request
      first = (first + 1) % requests.length
      for (const request of [...requests.slice(first), ...requests.slice(0, first)]) {
        expectMatches(router, { [request]: expected[request] })
      }
    }
  })
})

describe('methods', () => {
  it('keeps the routes of each method apart, building each one when it needs to', () => {
    const router = new Router<string>()
    for (const method of ['GET', 'POST', 'PUT']) {
      router.add(method, '/items', `${method} /items`)
      router.add(method, '/items/{id}', `${method} /items/{id}`)
    }
    router.add('DELETE', '/items/{id}', 'DELETE /items/{id}')
    router.add('PURGE', '/cache', 'PURGE /cache')
    router.add('', '/', 'no method')

    // builds the tree of GET only
    expectMatches(router, { '/items/1': ['GET /items/{id}', { id: '1' }] })

    router.add('GET', '/items/{id}/tags', 'GET /items/{id}/tags')
    router.add('POST', '/items/{id}/tags', 'POST /items/{id}/tags')
    router.add('POST', '/items/{other}', 'duplicate')

    expectMatches(router, { '/items/1/tags': ['GET /items/{id}/tags', { id: '1' }] })
    expectMatches(
      router,
      {
        '/items': ['POST /items'],
        '/items/1': ['POST /items/{id}', { id: '1' }],
        '/items/1/tags': ['POST /items/{id}/tags', { id: '1' }],
      },
      'POST',
    )
    expectMatches(
      router,
      { '/items/1/tags': undefined, '/items/1': ['PUT /items/{id}', { id: '1' }] },
      'PUT',
    )
    expectMatches(
      router,
      { '/items': undefined, '/items/%31': ['DELETE /items/{id}', { id: '1' }] },
      'DELETE',
    )
    expectMatches(router, { '/cache': ['PURGE /cache'], '/c%61che': ['PURGE /cache'] }, 'PURGE')
    expectMatches(router, { '/': ['no method'], '/items': undefined }, '')
  })
})

function* permutations<T>(items: readonly T[]): Generator<T[]> {
  if (items.length <= 1) {
    yield [...items]
    return
  }
  for (const [i, item] of items.entries()) {
    for (const rest of permutations(items.toSpliced(i, 1))) {
      yield [item, ...rest]
    }
  }
}
