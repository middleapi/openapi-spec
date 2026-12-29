import { Router } from '@openapi-spec/router'

// The other tests have the cases worth reading. This one has every small set of
// routes, checked against trying each route by itself.

/** What a segment of a route can be, from the highest priority to the lowest. */
const KINDS = ['a', '{}.b', '{}', '{+}'] as const

type Kind = (typeof KINDS)[number]

/** Every list of `length` items. */
function lists<T>(items: readonly T[], length: number): T[][] {
  return length === 0
    ? [[]]
    : lists(items, length - 1).flatMap((list) => items.map((item) => [...list, item]))
}

const requests = [
  ...lists(['a', 'c.b', ''], 1),
  ...lists(['a', 'c.b', ''], 2),
  ...lists(['a', 'c.b'], 3),
].map((segments) => `/${segments.join('/')}` as const)

/** A route, with what it gives for each of `requests` when it is the only one. */
function modelRoute(kinds: readonly Kind[]) {
  const path = `/${kinds.map((kind, i) => kind.replace('}', `p${i}}`)).join('/')}` as const
  const source = path
    .replaceAll('.', String.raw`\.`)
    .replaceAll(/\{(\w+)\}/g, '(?<$1>[^/]+)')
    // At the end of a route its value keeps the last slash, but is more than a slash.
    .replace(/\{\+(\w+)\}$/, '(?<$1>.+/|.*[^/])')
    .replace(/\{\+(\w+)\}/, '(?<$1>.+)')
  const pattern = new RegExp(`^${source}/?$`)

  // Of two routes that match, the one with the lower rank wins. It has a digit a
  // segment, from left to right, but from the last one after a catch-all param.
  // The 9 puts a route with none left there last.
  const after = kinds.indexOf('{+}') + 1 || kinds.length
  const digits = [...kinds.slice(0, after), ...kinds.slice(after).toReversed()]
    .map((kind) => KINDS.indexOf(kind))
    .join('')

  return {
    path,
    rank: Number(`0.${digits}9`),
    matches: requests.map((pathname) => {
      const match = pattern.exec(pathname)
      return match ? { data: path, params: match.groups } : undefined
    }),
  }
}

it('matches like trying each route by itself, for any two routes of up to three segments and any three of up to two', () => {
  const routes = [0, 1, 2, 3]
    .flatMap((length) => lists(KINDS, length))
    .filter((kinds) => kinds.filter((kind) => kind === '{+}').length < 2)
    .map(modelRoute)
  const short = routes.filter(({ path }) => path.split('/').length <= 3)

  for (const set of [...lists(routes, 2), ...lists(short, 3)]) {
    const router = new Router<string>()
    let matches
    for (const { path } of set) {
      router.add('GET', path, path)
      // After each route, so that later ones are added to a tree built in part.
      matches = requests.map((pathname) => router.match('GET', pathname))
    }

    const ranked = set.toSorted((a, b) => a.rank - b.rank)
    expect(JSON.stringify(matches), set.map(({ path }) => path).join(' ')).toBe(
      JSON.stringify(requests.map((_, i) => ranked.find((route) => route.matches[i])?.matches[i])),
    )
  }
})
