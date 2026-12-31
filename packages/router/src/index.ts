/** A route that matched a request, as `match` returns it. */
export interface RouterMatch<T> {
  /** The data the route was added with. */
  data: T
  /** The decoded value of each path param, or `undefined` for a route without any. */
  params: Record<string, string> | undefined
}

interface Route<T> {
  readonly path: string
  readonly data: T
  /** The params found so far, as the tree is built one segment at a time. */
  params: RouteParam[] | undefined
}

/**
 * A param and the literal text around it in its segment, as in `{id}.json` or
 * `v{version}`, or in the first and last segments of a catch-all param, as in
 * `x{+path}.json`.
 */
interface RouteParam {
  readonly name: string
  /** Its index in the split path, or a negative one from the end after the catch-all. */
  readonly index: number
  readonly catchAll: boolean
  /** Whether plain objects inherit a property with its name, as `constructor`. */
  readonly inherited: boolean
  /** The decoded literal text before it. */
  readonly before: string
  /** The decoded literal text after it. */
  readonly after: string
  /**
   * Tells params apart by the text around them, and sorts those with more of
   * it first. `a`, which sorts last, for a param without any.
   */
  readonly key: string
}

/** What a segment must match: literal text or a param. */
type Pattern = string | RouteParam

/** A route with a catch-all param. */
interface CatchAll<T> extends Route<T> {
  /** The catch-all param, then what each segment after it must match. */
  readonly patterns: readonly [RouteParam, ...Pattern[]]
  /**
   * Tells catch-alls at a node apart, and sorts the more specific of two first.
   * For each segment after the param, from the last: `"` and its text for a
   * literal, a digit and more for a param with text around it, or `a` for one
   * without. Then the key of the param, after `:` if it ends with text, else `b`.
   * These first chars sort in the order `"`, digit, `:`, `a`, `b`.
   */
  readonly key: string
}

interface Node<T> {
  /**
   * The texts of the literal children. Lists, not a map, as few nodes have more
   * than 50, and V8, from Node 26 on, takes 160 to 300 ns to look up a text in a
   * map that it has not seen before, such as an id.
   */
  literals: string[] | undefined
  /** The literal children, in the order of `literals`. */
  literalNodes: Node<T>[] | undefined
  /**
   * The children for params, those with more text around them first. A child is
   * apart from its param, as engines read nodes faster if all have the same fields.
   */
  params: (RouteParam & { readonly node: Node<T> })[] | undefined
  /** The routes whose catch-all param starts here, most specific first. */
  catchAlls: CatchAll<T>[] | undefined
  route: Route<T> | undefined
  /**
   * Each route waiting here, in the order they were added, followed by where in
   * its path the segment after this node starts. They move one segment on once a
   * request gets here, so a cold start builds only the nodes its requests need.
   */
  pending: unknown[] | undefined
}

/**
 * A `{` that does not open `{name}` or `{+name}` as the last `{` of its
 * segment, or `{+` twice. Few paths have either, so most need only this test,
 * not those in `rejectParams`.
 */
const UNUSUAL_BRACE = /\{(?!\+?[\w-]+\}(?![^/]*\{))|\{\+[^]*\{\+/

/**
 * Text whose escapes are UTF-8, by the table in RFC 3629, which
 * `decodeURIComponent` decodes without throwing. A throw costs microseconds,
 * so a path with thousands of malformed segments would take milliseconds. Each
 * lead byte is followed by the `%80` to `%BF` it needs, and the lookahead rules
 * out overlong forms, surrogates, and code points past U+10FFFF.
 */
const ENCODED =
  /^[^%]*(?:%(?!c[01]|e0%[89]|ed%[ab]|f0%8|f4%[9ab])(?:[0-7]|(?:[cd]|(?:e|f[0-4]%[89ab])[\da-f]%[89ab])[\da-f]%[89ab])[\da-f][^%]*)*$/i

/** For a param. */
const PARAM = /\{(\+?)([\w-]+)\}/

/** Nodes are copies of this, which V8 makes in one step, where an object literal adds each key in turn. */
const EMPTY_NODE: Readonly<Node<never>> = {
  literals: undefined,
  literalNodes: undefined,
  params: undefined,
  catchAlls: undefined,
  route: undefined,
  pending: undefined,
}

/** Stands in for a list that a node lacks. A new list each time is slower on Bun. */
const NONE: readonly never[] = []

/**
 * Matches request paths against OpenAPI path templates, the way oRPC routes
 * them:
 *
 * - `{name}` as a whole segment is a param, matching one non-empty segment.
 * - `{name}` with literal text around it in a segment, as in `{id}.json`, is
 *   a param too, with a non-empty value. A segment can have one param.
 * - `{+name}` is a catch-all param, matching one or more segments, slashes
 *   included, with a non-empty value. A path can have one. Literal text can
 *   start the param's first segment and end its last, as in `x{+path}.json`,
 *   and segments can follow it, as in `/files/{+path}/raw`.
 * - Names are made of ASCII letters, digits, `_`, and `-`. Braces in one
 *   segment around any other non-empty text throw, rather than match as
 *   literal text.
 * - Any other text is literal, however it is percent-encoded in the route or
 *   the request: `/café` matches `/caf%C3%A9`, and `%2F` stays inside its
 *   segment.
 * - One trailing slash is ignored, in routes and requests, but stays in the
 *   value of a catch-all param that ends its route: `/files/docs/` gives
 *   `docs/` for `/files/{+path}`, and `docs` for `/files/{+path}/`.
 * - Segments compare from left to right, and at each one a literal beats a
 *   param with text around it, which beats a param, which beats a catch-all
 *   param, falling back to the next one when the rest of the path does not
 *   match. The README has the order of two params with text around them and of
 *   two catch-all params.
 * - A route with the same method and segments as an earlier one is ignored.
 */
export class Router<T> {
  /**
   * The methods with a route. A list, not a map, for the reason at `literals`, as
   * Cloudflare Workers and Deno give each request a new string for its method.
   */
  private readonly methods: string[] = []
  /** The tree of each method's routes, which wait at its root until a request. */
  private readonly roots: Node<T>[] = []

  /**
   * Adds a route for requests with exactly this `method`.
   *
   * @throws {TypeError} if `path` has more than one param in a segment, more
   *   than one catch-all param, or a param name other than ASCII letters,
   *   digits, `_`, and `-`, before adding anything
   */
  add(method: string, path: `/${string}`, data: T): void {
    if (path.includes('{') && UNUSUAL_BRACE.test(path)) {
      rejectParams(path)
    }
    let at = this.methods.indexOf(method)
    if (at === -1) {
      at = this.methods.length
      this.roots[at] = { ...EMPTY_NODE }
      this.methods.push(method)
    }
    ;(this.roots[at]!.pending ??= []).push({ path, data, params: undefined }, 1)
  }

  /**
   * Finds the route for a request, given its percent-encoded path without the
   * query string. Gives `undefined` if no route with this `method` matches,
   * even if one with another method does.
   */
  match(method: string, pathname: `/${string}`): RouterMatch<T> | undefined {
    const at = this.methods.indexOf(method)
    // `split` takes the first char for a `/`, so `*users/1`, which Node accepts
    // in a request, would match `/users/{id}`.
    if (at === -1 || pathname[0] !== '/') {
      return undefined
    }

    const segments = split(pathname, pathname.includes('%'))
    const found = find(this.roots[at]!, segments, 0)
    return (
      found && { data: found.data, params: found.params && toParams(found, segments, pathname) }
    )
  }
}

/**
 * Throws for a path whose params could split a request path in more than one
 * way, or with a param name the router does not read, rather than match those
 * braces as literal text. Called only when `UNUSUAL_BRACE` matches, so V8
 * compiles it, and its regexes, only for such a path.
 */
function rejectParams(path: string): void {
  // Braces in one segment around a name that is neither `name` nor `+name`
  // with ASCII letters, digits, `_`, and `-`, as in `{a.b}` or `{+}`.
  if (/\{(?!\+?[\w-]+\})[^{}/]+\}/.test(path)) {
    throw new TypeError(
      `OpenAPI path "${path}" has an unsupported param name. Use ASCII letters, digits, "_", and "-".`,
    )
  } else if (/(\{\+?[\w-]+\}[^/]*){2}/.test(path)) {
    throw new TypeError(
      `OpenAPI path "${path}" has more than one param in a segment. Use one per segment.`,
    )
  } else if (/(\{\+[\w-]+\}[^]*){2}/.test(path)) {
    throw new TypeError(
      `OpenAPI path "${path}" has more than one catch-all param ({+name}). Use one per path.`,
    )
  }
}

/**
 * Creates a test of whether a request path can match a route under `prefix`,
 * such as one of a lazy router, to know when to load it. Nothing after the
 * prefix, or after the start of its catch-all param, is checked.
 *
 * @throws {TypeError} if `prefix` has more than one param in a segment, more
 *   than one catch-all param, or a param name other than ASCII letters,
 *   digits, `_`, and `-`
 */
export function createPrefixMatcher(prefix: `/${string}`): (pathname: `/${string}`) => boolean {
  if (prefix.includes('{') && UNUSUAL_BRACE.test(prefix)) {
    rejectParams(prefix)
  }
  // The prefix up to its first `{` or `%`, but for a slash at the end, which a
  // path may lack. A path has to start with it, unless an escape comes before
  // its end. Found without a regex, which an app without params then never
  // compiles.
  const start = prefix.split('{')[0]!.split('%')[0]!
  const text = start.endsWith('/') ? start.slice(0, -1) : start
  const last = text.slice(-1)
  // Every path is under `/`, though it has an empty segment.
  const segments = prefix === '/' ? [] : split(prefix)
  // Text without a `{` or `%` is read as it is, as in `expand`.
  const head = start === prefix ? segments : segments.map(toSegment)

  // oRPC tests each pending lazy router's prefix on every request, so the cheap
  // checks come first. The last char of `text` alone rules out most paths.
  return (pathname) =>
    ((pathname.charAt(text.length - 1) === last && pathname.lastIndexOf(text, 0) === 0) ||
      (pathname.includes('%') && pathname.indexOf('%') < text.length)) &&
    matchesHead(head, pathname)
}

/**
 * Whether the first segments of `pathname` match those in `head`. Past its end
 * a path reads as empty segments, which match no more than an empty one.
 */
function matchesHead(head: readonly Pattern[], pathname: string): boolean {
  let start = 1
  for (const expected of head) {
    if (typeof expected !== 'string' && expected.catchAll) {
      return true
    }
    const next = pathname.indexOf('/', start) + 1 || pathname.length + 1
    const text = pathname.slice(start, next - 1)
    // Any text will do for a param with none around it, so that isn't decoded.
    const plain = typeof expected !== 'string' && expected.key === 'a'
    const segment = !plain && text.includes('%') ? decode(text) : text
    // A literal is compared here first, as an app with no other text then never
    // compiles `matchesPattern`.
    if (plain ? !text : segment !== expected && !matchesPattern(expected, segment)) {
      return false
    }
    start = next
  }

  return true
}

/**
 * Moves the routes waiting at `node` past their segment at `index`, to where
 * they wait again or end. One loop, as a call per route would look hot to V8 and
 * get optimized during a cold start.
 */
function expand<T>(node: Node<T>, index: number): void {
  const pending = node.pending!
  // The segment of the previous route as written, what it reads as, and the
  // child it leads to, as routes added one after the other often share it.
  let previous: string | undefined
  let segment!: Pattern
  let child!: Node<T>
  for (let p = 0; p < pending.length; p += 2) {
    const route = pending[p] as Route<T>
    const { path } = route
    const start = pending[p + 1] as number
    // Where the segment after this one starts, past the end if this is the last.
    const next = path.indexOf('/', start) + 1 || path.length + 1
    const text = path.slice(start, next - 1)

    if (text !== previous) {
      previous = text
      // Most text is a literal without escapes. An app with no other text then
      // never compiles `toSegment`, `decode`, or a regex.
      segment = text.includes('{') || text.includes('%') ? toSegment(text, index) : text
      if (typeof segment === 'string') {
        const literals = (node.literals ??= [])
        const nodes = (node.literalNodes ??= [])
        let at = literals.indexOf(segment)
        if (at === -1) {
          at = literals.length
          // The text goes last, so that running out of stack in `push` leaves no
          // text without its node.
          nodes[at] = { ...EMPTY_NODE }
          literals.push(segment)
        }
        child = nodes[at]!
      } else if (!segment.catchAll) {
        // A catch-all param leads to no child.
        child = insert((node.params ??= []), { ...segment, node: { ...EMPTY_NODE } }).node
      }
    }

    if (typeof segment !== 'string') {
      ;(route.params ??= []).push(segment)
    }

    if (typeof segment !== 'string' && segment.catchAll) {
      insert((node.catchAlls ??= []), toCatchAll(route, segment))
    } else if (next < path.length) {
      ;(child.pending ??= []).push(route, next)
    } else {
      // The route ends here, with or without a trailing slash.
      child.route ??= route
    }
  }

  // Cleared last, so that a request that runs out of stack above loses no
  // routes: the next one adds them all again. A route may then have a param
  // twice, which reads the same value twice.
  node.pending = undefined
}

/** Reads the segments of `route` after its catch-all param, `param`, and adds their params to it. */
function toCatchAll<T>(route: Route<T>, param: RouteParam): CatchAll<T> {
  const texts = split(route.path)
  const patterns: [RouteParam, ...Pattern[]] = [param]
  let key = (param.after ? ':' : 'b') + param.key
  for (let i = param.index + 1; i < texts.length; i++) {
    const segment = toSegment(texts[i]!, i - texts.length)
    patterns.push(segment)
    if (typeof segment === 'string') {
      key = JSON.stringify(segment) + key
    } else {
      route.params!.push(segment)
      key = segment.key + key
    }
  }

  return { ...route, patterns, key }
}

/**
 * Adds `entry` to params or catch-alls, which are sorted by `key`, most
 * specific first. Returns it, or the one already there with the same key.
 */
function insert<E extends { readonly key: string }>(sorted: E[], entry: E): E {
  let index = 0
  while (index < sorted.length && sorted[index]!.key < entry.key) {
    index++
  }

  if (sorted[index]?.key !== entry.key) {
    sorted.splice(index, 0, entry)
  }
  return sorted[index]!
}

/** Reads a segment: its decoded text if it is a literal, or its param. */
function toSegment(text: string, index: number): Pattern {
  // For a param, the text before it, its `+`, if any, its name, and the text
  // after it.
  const parts = text.split(PARAM)
  if (parts.length === 1) {
    return decode(text)
  }

  const name = parts[2]!
  // Most params have no text around them, so an app may never compile `decode`.
  const before = parts[0]! && decode(parts[0])
  const after = parts[3]! && decode(parts[3])
  // The number sorts the param with more literal text first, as it always has
  // 10 digits, and JSON keeps one key from being the start of another.
  const key =
    before || after ? 9e9 - (before + after).length + JSON.stringify([before, after]) : 'a'
  return { name, index, catchAll: parts[1] === '+', inherited: name in {}, before, after, key }
}

/**
 * Whether a decoded segment matches `expected`: a param needs a non-empty value
 * between its texts. It slices nothing, as most segments it checks fail, and
 * skips an empty text, as most params have none around them.
 * `lastIndexOf` from 0 is `startsWith`, but compares many chars at once in V8,
 * which `startsWith` compares one at a time.
 */
function matchesPattern(expected: Pattern, segment: string): boolean {
  if (typeof expected === 'string') {
    return segment === expected
  }

  const { before, after } = expected
  return (
    segment.length > before.length + after.length &&
    (!before || segment.lastIndexOf(before, 0) === 0) &&
    (!after || segment.endsWith(after))
  )
}

/**
 * Splits a path into segments, percent-decoded if it is `encoded`. A trailing
 * slash adds none, but `/` has one, which is empty.
 * A loop is faster than `path.split('/')`, which V8 makes cheap only for strings
 * it has interned, unlike request paths.
 */
function split(path: string, encoded?: boolean): string[] {
  const segments: string[] = []
  let start = 1
  do {
    // Where the next segment starts, past the end if this is the last.
    const next = path.indexOf('/', start) + 1 || path.length + 1
    const text = path.slice(start, next - 1)
    // On its own line, as V8 then inlines the `push`.
    const segment = encoded ? decode(text) : text
    segments.push(segment)
    start = next
  } while (start < path.length)

  return segments
}

/** Percent-decodes text, or gives it as written if an escape in it is malformed. */
function decode(text: string): string {
  return text.includes('%') && ENCODED.test(text) ? decodeURIComponent(text) : text
}

/**
 * Finds the route for the segments from `index` on: by a literal if one leads to
 * a route, else by a param, else by a catch-all param.
 */
function find<T>(node: Node<T>, segments: readonly string[], index: number): Route<T> | undefined {
  if (index === segments.length) {
    return node.route
  }

  if (node.pending) {
    expand(node, index)
  }

  const segment = segments[index]!
  const at = node.literals?.indexOf(segment) ?? -1
  const route = at !== -1 && find(node.literalNodes![at]!, segments, index + 1)
  if (route) {
    return route
  }

  for (const param of node.params ?? NONE) {
    const found = matchesPattern(param, segment) && find(param.node, segments, index + 1)
    if (found) {
      return found
    }
  }

  for (const catchAll of node.catchAlls ?? NONE) {
    if (matchesCatchAll(catchAll, segments, index)) {
      return catchAll
    }
  }

  return undefined
}

/** Whether the segments from `index` on match a route whose catch-all param starts there. */
function matchesCatchAll<T>(
  { patterns }: CatchAll<T>,
  segments: readonly string[],
  index: number,
): boolean {
  // The last segment for the param, which needs one. Those after it are compared
  // before its text, as they rule out most of many routes at one node, such as
  // Google's, and from the last, as Azure's all start with
  // `/{+scope}/providers/Microsoft.`.
  const last = segments.length - patterns.length
  if (last < index) {
    return false
  }
  for (let i = patterns.length - 1; i > 0; i--) {
    if (!matchesPattern(patterns[i]!, segments[last + i]!)) {
      return false
    }
  }

  // The param's text starts its first segment and ends its last. Only when those
  // are the same can it leave no value.
  const [{ before, after }] = patterns
  return (
    segments[last]!.endsWith(after) &&
    (!before || segments[index]!.lastIndexOf(before, 0) === 0) &&
    (last > index || segments[index]!.length > before.length + after.length)
  )
}

/** Reads the value of each param of a route that matched. */
function toParams<T>(
  route: Route<T>,
  segments: readonly string[],
  pathname: string,
): Record<string, string> {
  let params: Record<string, string> = {}

  for (const { name, index, catchAll, inherited, before, after } of route.params!) {
    // Not `segments.at`, which Bun compiles in an app's first request.
    let value = segments[index < 0 ? index + segments.length : index]!

    if (catchAll) {
      const last = segments.length - (route as CatchAll<T>).patterns.length
      // Faster than slicing and joining, as most values have few segments.
      for (let i = index + 1; i <= last; i++) {
        value += '/' + segments[i]!
      }
      // `split` dropped the last slash, which is part of a value that ends the route.
      if (pathname.endsWith('/') && route.path.endsWith(`{+${name}}`)) {
        value += '/'
      }
    }

    if (before || after) {
      value = value.slice(before.length, value.length - after.length)
    }

    // Assigning `__proto__` would set the prototype, and assigning any other
    // inherited name throws once an app has frozen `Object.prototype`, where a
    // computed key in an object literal adds it.
    if (inherited) {
      params = { ...params, [name]: value }
    } else {
      params[name] = value
    }
  }

  return params
}
