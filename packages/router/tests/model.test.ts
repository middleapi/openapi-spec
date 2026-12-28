import type { RouterMatch } from '@openapi-spec/router'
import { Router } from '@openapi-spec/router'

// The other tests have the cases worth reading. This one has every small set of
// routes, checked against trying each route by itself.

/** What a segment of a route can be, from the highest priority to the lowest. */
const KINDS = ['a', '{}.b', '{}', '{+}'] as const

type Kind = (typeof KINDS)[number]

interface ModelRoute {
  readonly path: `/${string}`
  readonly pattern: RegExp
  /** Of two routes that match a request, the one with the lower rank wins. */
  readonly rank: number
}

function modelRoute(kinds: readonly Kind[]): ModelRoute {
  const path = `/${kinds.map((kind, i) => kind.replace('}', `p${i}}`)).join('/')}` as const
  const pattern = path
    .replaceAll('.', String.raw`\.`)
    .replaceAll(/\{(\w+)\}/g, '(?<$1>[^/]+)')
    .replace(/\{\+(\w+)\}/, '(?<$1>.+)')
  // A digit a segment, from left to right, but from the last one after a
  // catch-all param. The 9 puts a route with none left there last.
  const after = kinds.indexOf('{+}') + 1 || kinds.length
  const digits = [...kinds.slice(0, after), ...kinds.slice(after).toReversed()]
    .map((kind) => KINDS.indexOf(kind))
    .join('')
  return { path, pattern: new RegExp(`^${pattern}$`), rank: Number(`0.${digits}9`) }
}

/** The match by the model, with the index of the route in `routes` as its data. */
function modelMatch(
  routes: readonly ModelRoute[],
  pathname: string,
): RouterMatch<number> | undefined {
  const path = pathname.replace(/(.)\/$/, '$1')
  const [route] = routes
    .filter(({ pattern }) => pattern.test(path))
    .toSorted((a, b) => a.rank - b.rank)
  if (!route) {
    return undefined
  }

  const { groups } = route.pattern.exec(path)!
  return { data: routes.indexOf(route), params: groups && { ...groups } }
}

/** Every list of `length` items. */
function lists<T>(items: readonly T[], length: number): T[][] {
  return length === 0
    ? [[]]
    : lists(items, length - 1).flatMap((list) => items.map((item) => [...list, item]))
}

it('matches like trying each route by itself, for any two routes of up to three segments and any three of up to two', () => {
  const routes = [0, 1, 2, 3]
    .flatMap((length) => lists(KINDS, length))
    .filter((kinds) => kinds.filter((kind) => kind === '{+}').length < 2)
    .map(modelRoute)
  const short = routes.filter(({ path }) => path.split('/').length <= 3)
  const requests = [1, 2, 3]
    .flatMap((length) => lists(['a', 'c.b', ''], length))
    .map((segments) => `/${segments.join('/')}` as const)

  for (const set of [...lists(routes, 2), ...lists(short, 3)]) {
    const router = new Router<number>()
    for (const [i, { path }] of set.entries()) {
      router.add('GET', path, i)
      // After each route, so that later ones are added to a tree built in part.
      if (i > 0) {
        const added = set.slice(0, i + 1)
        expect(
          requests.map((pathname) => router.match('GET', pathname)),
          added.map((route) => route.path).join(' '),
        ).toEqual(requests.map((pathname) => modelMatch(added, pathname)))
      }
    }
  }
})
