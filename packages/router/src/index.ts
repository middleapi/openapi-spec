/** A route that matched a request, as `match` returns it. */
export interface RouterMatch<T> {
  /** The data the route was added with. */
  data: T
  /** The decoded value of each path param, or `undefined` for a route without any. */
  params: Record<string, string> | undefined
}

interface Route<T> {
  readonly data: T
  readonly params: readonly RouteParam[] | undefined
}

interface RouteParam {
  readonly name: string
  /** Its index in the split path, or a negative one from the end after the catch-all. */
  readonly index: number
  readonly catchAll: boolean
  /** The literal text around it, if any. A catch-all param always has one, empty without text. */
  readonly template: Template | undefined
}

/**
 * The literal text around a param in a segment, as in `{id}.json` or
 * `v{version}`, or around a catch-all param in its first and last segments,
 * as in `x{+path}.json`.
 */
interface Template {
  /** The decoded literal text before the param. */
  readonly before: string
  /** The decoded literal text after the param. */
  readonly after: string
  /** Tells templates apart by their literal text, and sorts those with more of it first. */
  readonly key: string
}

/** What a segment must match: literal text, a template, or `undefined` for any non-empty text. */
type Pattern = string | Template | undefined

/** A route with a catch-all param. */
interface CatchAll<T> extends Route<T> {
  /** What each segment after the catch-all param must match. */
  readonly tail: readonly Pattern[]
  /**
   * Tells catch-alls at a node apart, and sorts the more specific of two first.
   * For each segment after the param, from the last: its text in quotes for a
   * literal, its key, a digit first, for a template, or `a` for a param, which
   * sort in that order. Then the key of `template`, after `:` if it ends with
   * text, which sorts just before a param, or `b`, so a longer tail sorts first.
   */
  readonly key: string
  /** The literal text around the catch-all param, as in `x{+path}.json`, empty if there is none. */
  readonly template: Template
}

/** A template at a node, with the child it leads to. */
interface TemplateChild<T> extends Template {
  readonly node: Node<T>
}

interface Node<T> {
  /** The literal children by their text, once one is not enough. */
  literals: Map<string, Node<T>> | undefined
  /** The text of the only literal child, if there is just one. */
  literal: string | undefined
  /** The only literal child, while `literal` holds its text. */
  literalNode: Node<T> | undefined
  /** The children for segments with a template, most specific first. */
  templates: TemplateChild<T>[] | undefined
  param: Node<T> | undefined
  /** The routes whose catch-all param starts here, most specific first. */
  catchAlls: CatchAll<T>[] | undefined
  route: Route<T> | undefined
  /**
   * The split path, data, and params so far of each route waiting here, before
   * a param, in the order they were added. They go in once a request needs the
   * tree past this node, so a cold start builds only the params its requests
   * need. At the root, new routes wait with their path not split yet. A flat
   * list is cheaper to add to than an object per route.
   */
  pending: unknown[] | undefined
}

interface MethodRoutes<T> {
  /**
   * The tree of the routes not in `statics`, which all wait at its root until a
   * request that no static route answers. Without it, as for a method with
   * only static routes, a miss skips `split` and `find`.
   */
  root: Node<T> | undefined
  /**
   * The data of each route whose segments hold no `{`, `/`, or `%` once
   * decoded, by decoded path, kept out of the tree. Keeping the data, not a
   * route object, makes adding these routes cheaper.
   */
  readonly statics: Map<string, T>
  /**
   * A bit for the length and last char of each path in `statics`, so that most
   * request paths for routes with params skip hashing to look there. The length
   * picks the number, and the char a bit in it, as `<<` counts modulo 32. The
   * `% 42` before it gives each lowercase letter its own bit and keeps most
   * digits off them, so that `/orders/123` does not look like a path ending in
   * `s`.
   */
  readonly shapes: Int32Array
}

/**
 * A `{` that does not open `{name}` or `{+name}` as the last `{` of its
 * segment, or `{+` twice. A path without either, as most are, `{id}.json` too,
 * matches none of the tests in `rejectParams`, so this one cheaper test skips
 * them.
 */
const UNUSUAL_BRACE = /\{(?!\+?[\w-]+\}[^/{]*(?:\/|$))|\{\+[^]*\{\+/

/**
 * Text whose escapes are UTF-8, by the table in RFC 3629, which
 * `decodeURIComponent` decodes without throwing. A throw costs microseconds,
 * so a request path with thousands of malformed segments would take
 * milliseconds. Each lead byte is followed by the `%80` to `%BF` it needs, and
 * the lookaheads rule out overlong forms, surrogates, and code points past
 * U+10FFFF. The lead bytes share their tails, which makes it shorter and
 * cheaper to compile.
 */
const ENCODED =
  /^[^%]*(?:%(?:[0-7][\da-f]|(?:(?!c[01])[cd][\da-f]|(?:(?!e0%[89]|ed%[ab])e[\da-f]|(?!f0%8|f4%[9ab])f[0-4]%[89ab][\da-f])%[89ab][\da-f])%[89ab][\da-f])[^%]*)*$/i

/**
 * The param in a segment, once `rejectParams` has ruled out unsupported names,
 * with groups for its `+`, if any, and its name.
 */
const PARAM = /\{(\+?)([\w-]+)\}/

/** Nodes are copies of this, which V8 makes in one step, where an object literal adds each key in turn. */
const EMPTY_NODE: Readonly<Node<never>> = {
  literals: undefined,
  literal: undefined,
  literalNode: undefined,
  templates: undefined,
  param: undefined,
  catchAlls: undefined,
  route: undefined,
  pending: undefined,
}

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
 * - One trailing slash is ignored, in routes and requests.
 * - Segments compare from left to right, and at each one a literal beats a
 *   param with text around it, which beats a param, which beats a catch-all
 *   param, falling back to the next one when the rest of the path does not
 *   match. Of two params with text around them, the one with more literal text
 *   wins, and with as much, an order fixed by their text decides. Catch-all
 *   params starting at the same segment compare the segments after them from
 *   the end, where one that ends with text ranks just above a param, then the
 *   text around them the same way.
 * - A route with the same method and segments as an earlier one is ignored.
 */
export class Router<T> {
  private readonly methods = new Map<string, MethodRoutes<T>>()

  /**
   * Adds a route for requests with exactly this `method`.
   *
   * @throws {TypeError} if `path` has more than one param in a segment, more
   *   than one catch-all param, or a param name other than ASCII letters,
   *   digits, `_`, and `-`, before adding anything
   */
  add(method: string, path: `/${string}`, data: T): void {
    let key: string | undefined
    if (path.includes('{')) {
      if (UNUSUAL_BRACE.test(path)) {
        rejectParams(path)
      }
    } else {
      // Without `{`, every segment is literal text, and without `%`, it reads the same decoded.
      key = trimTrailingSlash(path)
      if (key.includes('%')) {
        key = decodePath(key)
        // Static paths hold no `%`, and no `/` inside a segment, once decoded.
        // Paths with `{` wait in `pending`, so one whose decoded text has a
        // `{` waits there too, keeping the first of two that read the same.
        if (/[%{]/.test(key)) {
          key = undefined
        }
      }
    }
    let routes = this.methods.get(method)
    if (!routes) {
      routes = {
        root: undefined,
        statics: new Map(),
        shapes: new Int32Array(128),
      }
      this.methods.set(method, routes)
    }
    if (key === undefined) {
      ;((routes.root ??= { ...EMPTY_NODE }).pending ??= []).push(path, data, undefined)
    } else if (!routes.statics.has(key)) {
      routes.statics.set(key, data)
      routes.shapes[key.length & 127]! |= 1 << (key.charCodeAt(key.length - 1) % 42)
    }
  }

  /**
   * Finds the route for a request, given its percent-encoded path without the
   * query string. Gives `undefined` if no route with this `method` matches,
   * even if one with another method does.
   */
  match(method: string, pathname: `/${string}`): RouterMatch<T> | undefined {
    const routes = this.methods.get(method)
    if (routes === undefined) {
      return undefined
    }

    const { root, statics, shapes } = routes
    const path = trimTrailingSlash(pathname)

    // No static path holds `%`, so a path with it never matches here, and
    // neither does one whose length and last char no static path has.
    if (shapes[path.length & 127]! & (1 << (path.charCodeAt(path.length - 1) % 42))) {
      const data = statics.get(path)
      // A route's data can be `undefined` too.
      if (data !== undefined || statics.has(path)) {
        return { data: data as T, params: undefined }
      }
    }

    const encoded = path.includes('%')
    const decoded = encoded ? decodePath(path) : path
    // Only the length is checked here: reading decoded strings as well would slow
    // the `charCodeAt` above for every request.
    if (encoded && shapes[decoded.length & 127] && statics.has(decoded)) {
      return { data: statics.get(decoded) as T, params: undefined }
    }

    // A method with only static routes has no tree to look in.
    if (root === undefined) {
      return undefined
    }

    if (root.pending !== undefined) {
      expand(root, root.pending, 1)
    }

    const segments = split(decoded, encoded && decoded === path)
    const found = find(root, segments, 1)

    // `split` takes the first char for a `/`, so `*users/1`, which Node accepts
    // in a request, would match `/users/{id}`.
    return found !== undefined && pathname.charCodeAt(0) === 47
      ? { data: found.data, params: found.params && toParams(found, segments) }
      : undefined
  }
}

/**
 * Decodes a path whole, as static paths are kept, so that it splits into its
 * decoded segments. A path with `%2F` or a malformed escape stays as it is, and
 * its segments decode one at a time. A regex finds `%2F` in one pass, where
 * `includes` costs more with each `%` in the path.
 */
function decodePath(path: string): string {
  return /%2f/i.test(path) ? path : decode(path)
}

/**
 * Throws for a path whose params could split a request path in more than one
 * way, with two params in a segment, as in `{name}.{ext}`, or two catch-all
 * params, and for one with a param name the router does not read, as in
 * `{a.b}`, rather than match those braces as literal text. Called only when
 * `UNUSUAL_BRACE` matches, so V8 compiles it, and creates its regexes, only
 * for such a path.
 */
function rejectParams(path: string): void {
  // Braces in one segment around a name that is neither `name` nor `+name`
  // with ASCII letters, digits, `_`, and `-`, as in `{a.b}` or `{+}`.
  if (/\{(?!\+?[\w-]+\})[^{}/]+\}/.test(path)) {
    throw new TypeError(
      `OpenAPI path "${path}" has an unsupported param name. Use ASCII letters, digits, "_", and "-".`,
    )
  } else if (/\{\+?[\w-]+\}[^/]*\{\+?[\w-]+\}/.test(path)) {
    // Two `{name}` or `{+name}` params with no `/` between them.
    throw new TypeError(
      `OpenAPI path "${path}" has more than one param in a segment. Use one per segment.`,
    )
  } else if (/\{\+[\w-]+\}[^]*\{\+[\w-]+\}/.test(path)) {
    // Two `{+name}` catch-all params.
    throw new TypeError(
      `OpenAPI path "${path}" has more than one catch-all param ({+name}). Use one per path.`,
    )
  }
}

/**
 * Creates a test of whether a request path can match a route under `prefix`,
 * such as one of a lazy router, to know when to load it. Segments after the
 * prefix, or from its catch-all param on, are not checked.
 *
 * @throws {TypeError} if `prefix` has more than one param in a segment, more
 *   than one catch-all param, or a param name other than ASCII letters,
 *   digits, `_`, and `-`
 */
export function createPrefixMatcher(prefix: `/${string}`): (pathname: `/${string}`) => boolean {
  if (UNUSUAL_BRACE.test(prefix)) {
    rejectParams(prefix)
  }
  const head: Pattern[] = []
  // `text` is the prefix's first `literals` segments, up to one that is not
  // literal, is empty, or has `/` or `%` once decoded, so a path that starts
  // with it has nothing there to decode. A loop, unlike a new callback, adds no
  // function for a cold start to compile.
  let text = ''
  let literals = 0

  for (const segment of trimTrailingSlash(prefix).split('/').slice(1).map(toSegment)) {
    if (typeof segment === 'string') {
      if (literals === head.length && /^[^/%]+$/.test(segment)) {
        text += '/' + segment
        literals++
      }
      head.push(segment)
    } else if (segment.catchAll) {
      break
    } else {
      head.push(segment.template)
    }
  }

  // The segments after `text`, none for most prefixes.
  const rest = head.slice(literals)

  // oRPC tests each pending lazy router's prefix on every request, so the
  // literal start is compared as text first. The char that must follow it is
  // checked first, as it rules out most paths more cheaply. `lastIndexOf` from
  // 0 beats `startsWith`, as in `matchesTemplate`, but not for text as short as
  // `/users`. A path is read segment by segment only past the text, or if it has
  // a `%` where the text would be, which could decode to it.
  return (pathname) =>
    (pathname[text.length] ?? '/') === '/' &&
    (text.length < 10 ? pathname.startsWith(text) : pathname.lastIndexOf(text, 0) === 0)
      ? rest.length === 0 || matchesHead(rest, pathname, text.length + 1)
      : pathname.includes('%') &&
        pathname.indexOf('%') < text.length &&
        matchesHead(head, pathname, 1)
}

/**
 * Whether the segments of `pathname` from `start` on match those in `head`.
 * Kept out of the prefix matcher, so a cold start compiles it only when
 * comparing text is not enough.
 */
function matchesHead(head: readonly Pattern[], pathname: string, start: number): boolean {
  for (const expected of head) {
    // At the end, or at a trailing slash, the path has no more segments.
    if (start >= pathname.length) {
      return false
    }

    // The first char rules out most literals without slicing the path.
    if (
      typeof expected === 'string' &&
      pathname[start] !== (expected[0] ?? '/') &&
      pathname[start] !== '%'
    ) {
      return false
    }

    let end = pathname.indexOf('/', start)
    if (end === -1) {
      end = pathname.length
    }

    // A param takes any part that is not empty, so only the others slice and
    // decode it.
    if (
      expected === undefined
        ? end === start
        : !matchesPart(expected, decode(pathname.slice(start, end)))
    ) {
      return false
    }

    start = end + 1
  }

  return true
}

/**
 * Adds the routes waiting at `node`, at `start` in the split path, each up to
 * where it waits again. One loop, as a call per route would look hot to V8
 * and get optimized during a cold start.
 */
function expand<T>(node: Node<T>, pending: unknown[], start: number): void {
  // The parts of the previous route, and the node each one was added to, up to
  // `depth`, so that the next route starts past the parts it shares with them.
  // Of those, only the one at `start` can be a param, kept in `first`, as a
  // route waits before any later one.
  let shared: string[] = []
  const nodes: Node<T>[] = []
  nodes[start] = node
  let depth = start
  let first: RouteParam | undefined

  next: for (let p = 0; p < pending.length; p += 3) {
    const path = pending[p]
    const parts = typeof path === 'string' ? trimTrailingSlash(path).split('/') : (path as string[])
    const data = pending[p + 1] as T
    let params = pending[p + 2] as RouteParam[] | undefined
    let index = start
    while (index < depth && parts[index] === shared[index]) {
      index++
    }
    depth = index
    let child = nodes[index]!
    shared = parts
    if (index === start) {
      first = undefined
    } else if (first) {
      ;(params ??= []).push(first)
    }

    for (; index < parts.length; index++) {
      const part = parts[index]!

      if (!PARAM.test(part)) {
        child = literalChild(child, decode(part))
      } else if (index > start) {
        // Past `start`, a route waits before its first param.
        ;(child.pending ??= []).push(parts, data, params)
        continue next
      } else {
        first = toSegment(part, index) as RouteParam
        ;(params ??= []).push(first)
        if (first.catchAll) {
          addCatchAll(child, parts, index, data, params, first.template!)
          continue next
        }
        child = first.template
          ? insert((child.templates ??= []), { ...first.template, node: { ...EMPTY_NODE } }).node
          : (child.param ??= { ...EMPTY_NODE })
      }

      depth = index + 1
      nodes[depth] = child
    }

    // A copy is exact-size, where the array pushed to reserves room for 17.
    child.route ??= { data, params: params?.slice() }
  }

  // Cleared last, so that a request that runs out of stack above loses no
  // routes: the next one adds them all again.
  node.pending = undefined
}

/**
 * Adds a route whose catch-all param is the part at `index`. Kept out of
 * `expand` to shrink the code V8 compiles for a cold start's first request.
 */
function addCatchAll<T>(
  node: Node<T>,
  parts: readonly string[],
  index: number,
  data: T,
  params: RouteParam[],
  template: Template,
): void {
  const tail: Pattern[] = []
  let key = (template.after ? ':' : 'b') + template.key
  for (let i = index + 1; i < parts.length; i++) {
    const after = toSegment(parts[i]!, i - parts.length)
    if (typeof after === 'string') {
      tail.push(after)
      key = JSON.stringify(after) + key
    } else {
      tail.push(after.template)
      params.push(after)
      key = (after.template?.key ?? 'a') + key
    }
  }

  insert((node.catchAlls ??= []), { data, params: params.slice(), tail, key, template })
}

/**
 * Adds `entry` to templates or catch-alls, which are sorted by `key`, most
 * specific first. Returns it, or the one already there with the same key. On
 * Google's APIs, looking from the end takes half as many comparisons.
 */
function insert<E extends { readonly key: string }>(sorted: E[], entry: E): E {
  let index = sorted.length - 1
  while (index >= 0 && sorted[index]!.key > entry.key) {
    index--
  }

  if (sorted[index]?.key !== entry.key) {
    sorted.splice(++index, 0, entry)
  }
  return sorted[index]!
}

/** The literal child of `node` for a decoded segment, added if it is new. */
function literalChild<T>(node: Node<T>, segment: string): Node<T> {
  if (!node.literalNode) {
    node.literal = segment
    return (node.literalNode = { ...EMPTY_NODE })
  }

  // The only child asked for again moves to a map too, which is rare, as
  // `expand` keeps the nodes of the parts a route shares with the one before.
  node.literals ??= new Map<string, Node<T>>().set(node.literal!, node.literalNode)
  node.literal = undefined

  const child = node.literals.get(segment) ?? { ...EMPTY_NODE }
  node.literals.set(segment, child)
  return child
}

/** Reads a segment: its decoded text if it is a literal, or its param. */
function toSegment(text: string, index: number): string | RouteParam {
  // `add` and `createPrefixMatcher` reject a segment with two params, so
  // splitting on `PARAM` gives just the text, or the text before a param, its
  // `+` or an empty string, its name, and the text after it.
  const parts = text.split(PARAM)
  const before = decode(parts[0]!)
  if (parts.length === 1) {
    return before
  }

  const after = decode(parts[3]!)
  const catchAll = parts[1] === '+'
  // The number sorts the template with more literal text first, as it always
  // has 10 digits, and JSON keeps one key from being the start of another.
  const template =
    before || after || catchAll
      ? { before, after, key: 9e9 - before.length - after.length + JSON.stringify([before, after]) }
      : undefined
  return { name: parts[2]!, index, catchAll, template }
}

/**
 * Whether a decoded segment matches a template, with a non-empty value
 * between its texts. It slices nothing, as most segments it checks fail. The
 * chars at the end and start of `before` rule out most templates fast, as
 * Microsoft Graph's 113 at `/reports` share a long start, and those like
 * `user-{id}` and `org-{id}` share their end. `lastIndexOf` from 0 beats V8's
 * `startsWith`, which compares a char at a time.
 */
function matchesTemplate({ before, after }: Template, segment: string): boolean {
  return (
    segment.length - after.length > before.length &&
    (before === '' ||
      (segment.charCodeAt(before.length - 1) === before.charCodeAt(before.length - 1) &&
        segment.charCodeAt(0) === before.charCodeAt(0) &&
        segment.lastIndexOf(before, 0) === 0)) &&
    segment.endsWith(after)
  )
}

/** Whether a decoded segment matches `expected`. */
function matchesPart(expected: Pattern, segment: string): boolean {
  return expected === undefined
    ? segment !== ''
    : typeof expected === 'string'
      ? segment === expected
      : matchesTemplate(expected, segment)
}

function trimTrailingSlash(path: string): string {
  return path.charCodeAt(path.length - 1) === 47 ? path.slice(0, -1) : path
}

/**
 * Splits a path with its trailing slash trimmed, keeping the empty string
 * before its first slash, and decodes each segment if `encoded`. A loop is
 * faster than `path.split('/')`, which V8 makes cheap only for strings it has
 * interned, unlike request paths.
 */
function split(path: string, encoded: boolean): string[] {
  const segments = ['']

  // Every path but the root's, which is empty, starts with a slash.
  let start = 1
  while (start <= path.length) {
    let end = path.indexOf('/', start)
    if (end === -1) {
      end = path.length
    }

    // Each value is ready before `segments.push` is read: V8 inlines the push
    // only when no call, such as to `decode`, runs between the two.
    const segment = path.slice(start, end)
    const value = encoded ? decode(segment) : segment
    segments.push(value)
    start = end + 1
  }

  return segments
}

function decode(text: string): string {
  // `ENCODED` can still throw, for text of millions of escapes.
  try {
    return text.includes('%') && ENCODED.test(text) ? decodeURIComponent(text) : text
  } catch {
    return text
  }
}

function find<T>(node: Node<T>, segments: readonly string[], index: number): Route<T> | undefined {
  if (index === segments.length) {
    return node.route
  }

  const segment = segments[index]!

  // Comparing with an only literal is cheaper than hashing the segment.
  const child =
    node.literal !== undefined
      ? segment === node.literal
        ? node.literalNode
        : undefined
      : node.literals?.get(segment)
  if (child !== undefined) {
    const route = find(child, segments, index + 1)
    if (route !== undefined) {
      return route
    }
  }

  // Routes wait here only before a param, so any literal child beats them, and
  // they can wait until it fails.
  if (node.pending !== undefined) {
    expand(node, node.pending, index)
  }

  if (node.templates !== undefined) {
    for (const template of node.templates) {
      if (matchesTemplate(template, segment)) {
        const route = find(template.node, segments, index + 1)
        if (route !== undefined) {
          return route
        }
      }
    }
  }

  if (node.param !== undefined && segment !== '') {
    const route = find(node.param, segments, index + 1)
    if (route !== undefined) {
      return route
    }
  }

  if (node.catchAlls !== undefined) {
    for (const route of node.catchAlls) {
      if (matchesCatchAll(route, segments, index)) {
        return route
      }
    }
  }

  return undefined
}

function matchesCatchAll<T>(
  { tail, template }: CatchAll<T>,
  segments: readonly string[],
  index: number,
): boolean {
  const end = segments.length - tail.length

  // The catch-all param needs a segment. Those after it are compared before its
  // text, as they rule out most of many routes at one node, such as Google's, and
  // from the last, as Azure's all start with `/{+scope}/providers/Microsoft.`.
  if (end <= index) {
    return false
  }
  for (let i = tail.length - 1; i >= 0; i--) {
    if (!matchesPart(tail[i], segments[end + i]!)) {
      return false
    }
  }

  // The text starts the first of the param's segments and ends the last, which
  // leaves a non-empty value between them unless it takes just one.
  return end === index + 1
    ? matchesTemplate(template, segments[index]!)
    : segments[end - 1]!.endsWith(template.after) && segments[index]!.startsWith(template.before)
}

function toParams<T>(route: Route<T>, segments: readonly string[]): Record<string, string> {
  let params: Record<string, string> = {}

  for (const { name, index, catchAll, template } of route.params!) {
    let value = segments.at(index)!

    // Faster than `segments.slice(index, end).join('/')`. A template literal
    // would call `ToString` on each segment, which is already a string.
    if (catchAll) {
      const end = segments.length - (route as CatchAll<T>).tail.length
      for (let i = index + 1; i < end; i++) {
        value += '/' + segments[i]
      }
    }

    if (template !== undefined) {
      value = value.slice(template.before.length, value.length - template.after.length)
    }

    // Assigning `__proto__` would set the prototype, where a computed key in
    // an object literal adds it.
    if (name === '__proto__') {
      params = { ...params, [name]: value }
    } else {
      params[name] = value
    }
  }

  return params
}
