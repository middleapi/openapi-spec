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
  /** The number of segments after the catch-all param. */
  readonly tail: number
}

interface RouteParam {
  readonly name: string
  /** Its index in the split path, or a negative one from the end after the catch-all. */
  readonly index: number
  readonly catchAll: boolean
  /** The literal text around it, if any. */
  readonly template?: Template | undefined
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

interface CatchAll<T> {
  /** Each segment after the catch-all: literal text, a template, or `undefined` for a param. */
  readonly tail: readonly (string | Template | undefined)[]
  /**
   * Sorts the more specific of two catch-alls at a node first. For each
   * segment after the param, from the last: `0` for a literal, `1` and its key
   * for a template, or `2` for a param. Then `3`, so a longer tail sorts first,
   * and last `0` and the key of `template`, or `1` without one.
   */
  readonly key: string
  /** The literal text around the catch-all param in its segments, as in `x{+path}.json`. */
  readonly template: Template | undefined
  readonly route: Route<T>
}

/** A template at a node, with the child it leads to. */
interface TemplateChild<T> extends Template {
  readonly node: Node<T>
}

interface Node<T> {
  /** The literal children by their text, once there are two or more. */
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
   * a part with `{` once decoded, in the order they were added. They go in once
   * a request needs the tree past this node, so a cold start builds only the
   * params its requests need.
   */
  pending: unknown[] | undefined
}

interface MethodRoutes<T> {
  /**
   * The tree, built by the first request that a static route does not
   * answer. Without it, as for a method with only static routes, a miss skips
   * `split` and `find`.
   */
  root: Node<T> | undefined
  /**
   * The data of each route whose segments hold no `{`, `/`, or `%` once
   * decoded, by decoded path, kept out of the tree. Keeping the data, not a
   * route object, makes adding these routes cheaper.
   */
  readonly statics: Map<string, T>
  /**
   * Marks the slot of each path in `statics`, so that most request paths for
   * routes with params skip hashing to look there. Building it costs more
   * than a cold start gains back, so it waits for the tree to serve
   * `FILTER_AFTER` requests.
   */
  filter: Uint8Array | undefined
  /** The requests the tree has served without `filter`. */
  unfiltered: number
  /**
   * The path, data, and `undefined` params of each other route, in the order
   * they were added, until a request looks up this method's tree. A flat list
   * is cheaper to add to than an object per route.
   */
  pending: unknown[]
}

/** A literal segment's decoded text, or a param, with the template around it, if any. */
type Segment = string | RouteParam

const PARAM_NAME = /^[\w-]+$/

const TEMPLATE_PARAM = /\{(\+?)([\w-]+)\}/

/**
 * A `{` that does not open `{name}` or `{+name}` as the last `{` of its
 * segment, or `{+` twice. A path without either, as most are, `{id}.json` too,
 * matches none of the tests in `rejectParams`, so this one cheaper test skips
 * them. `/` or the end is tried first, as most params end their segment.
 */
const UNUSUAL_BRACE = /\{(?!\+?[\w-]+\}(?:\/|$|[^/{]+(?:\/|$)))|\{\+[^]*\{\+/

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

const FILTER_AFTER = 1024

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
 *   the end, then the text around them the same way.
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
    // Without `{` or `%`, a path has only literal segments, which read the same decoded.
    const braced = path.includes('{')
    if (!braced && !path.includes('%')) {
      return addStatic(this.methods, method, trimTrailingSlash(path), data)
    }

    addParsed(this.methods, method, path, data, braced)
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

    const path = trimTrailingSlash(pathname)
    // Read once: a smaller `match` leaves V8 room to inline `slot` on misses.
    const statics = routes.statics

    // No static path holds `%`, so a path with it never matches here, and
    // neither does one whose slot the filter leaves unmarked. The root's empty
    // path skips `slot`, where reading past its end would slow `match` for good.
    const filter = routes.filter
    if (filter === undefined || path === '' || filter[slot(path)] === 1) {
      const data = statics.get(path)
      // A route's data can be `undefined` too.
      if (data !== undefined || statics.has(path)) {
        return { data: data as T, params: undefined }
      }
    }

    // A path without `%2F` decodes whole, as static paths are kept, and splits
    // into its decoded segments. A path with `%2F` or a malformed escape stays
    // as it is, and its segments decode one at a time. A regex finds `%2F` in
    // one pass, where `includes` costs more with each `%` in the path. The
    // filter is not used here: hashing decoded strings as well slows `slot`
    // for every request.
    const encoded = path.includes('%')
    const decoded = encoded && !/%2f/i.test(path) ? decode(path) : path
    if (decoded !== path && statics.has(decoded)) {
      return { data: statics.get(decoded) as T, params: undefined }
    }

    // Adds the routes in `pending` to the tree, each up to where it waits.
    if (routes.pending.length > 0) {
      expand((routes.root ??= { ...EMPTY_NODE }), routes.pending, 1)
      routes.pending = []
    }

    // A method with only static routes has no tree to look in.
    const root = routes.root
    if (root === undefined) {
      return undefined
    }

    if (filter === undefined && ++routes.unfiltered >= FILTER_AFTER) {
      routes.filter = filterOf(statics)
    }

    const segments = split(decoded, encoded && decoded === path)
    const found = find(root, segments, 1)

    if (found === undefined) {
      return undefined
    }

    return { data: found.data, params: found.params && toParams(found, segments) }
  }
}

// Apart from `add`, so V8 compiles it only once a path has `{` or `%`. The
// helpers of `add` are functions, not methods, which a cold start calls faster.
function addParsed<T>(
  methods: Map<string, MethodRoutes<T>>,
  method: string,
  path: `/${string}`,
  data: T,
  braced: boolean,
): void {
  if (braced) {
    if (UNUSUAL_BRACE.test(path)) {
      rejectParams(path)
    }
  } else {
    // Without `{`, every segment is literal text. Static paths hold no `%`,
    // and no `/` inside a segment, once decoded. Paths with `{` wait in
    // `pending`, so one whose decoded text has a `{` waits there too, keeping
    // the first of two that read the same.
    const decoded = decode(trimTrailingSlash(path))
    if (!/%2f/i.test(path) && !/[%{]/.test(decoded)) {
      return addStatic(methods, method, decoded, data)
    }
  }

  routesOf(methods, method).pending.push(path, data, undefined)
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

function routesOf<T>(methods: Map<string, MethodRoutes<T>>, method: string): MethodRoutes<T> {
  let routes = methods.get(method)
  if (routes === undefined) {
    routes = {
      root: undefined,
      statics: new Map(),
      filter: undefined,
      unfiltered: 0,
      pending: [],
    }
    methods.set(method, routes)
  }
  return routes
}

function addStatic<T>(
  methods: Map<string, MethodRoutes<T>>,
  method: string,
  path: string,
  data: T,
): void {
  const routes = routesOf(methods, method)
  const statics = routes.statics
  if (!statics.has(path)) {
    statics.set(path, data)
    // Rebuilding the filter instead would cost a pass over every static path
    // for each route added between requests, as lazy routers do.
    if (routes.filter !== undefined) {
      routes.filter[slot(path)] = 1
    }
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
  const head: (string | Template | undefined)[] = []
  // `text` is the prefix's leading literal segments, up to one that is empty
  // or has `/` or `%` once decoded, so a path that starts with it has nothing
  // there to decode. `whole` is whether that is all of it, as for most
  // prefixes. A loop, unlike a new callback, adds no function for a cold start
  // to compile.
  let text = ''
  let whole = true

  for (const segment of trimTrailingSlash(prefix).split('/').slice(1).map(toSegment)) {
    if (typeof segment === 'string') {
      head.push(segment)
      if (segment === '' || segment.includes('/') || segment.includes('%')) {
        whole = false
      } else if (whole) {
        text += '/' + segment
      }
    } else if (segment.catchAll) {
      break
    } else {
      head.push(segment.template)
      whole = false
    }
  }

  // oRPC tests each pending lazy router's prefix on every request, so the
  // literal start is compared as text first. The char that must follow it is
  // checked before `startsWith`, as it rules out most paths more cheaply. A
  // path is read segment by segment only if it starts with the text while the
  // prefix goes on past it, or has `%` with only the start of the text before
  // it, which could decode to the rest.
  return (pathname) =>
    (pathname[text.length] ?? '/') === '/' && pathname.startsWith(text)
      ? whole || matchesHead(head, pathname)
      : pathname.includes('%') &&
        text.startsWith(pathname.slice(0, pathname.indexOf('%'))) &&
        matchesHead(head, pathname)
}

/**
 * Whether `pathname` starts with the segments in `head`: literal text, a
 * template, or `undefined` for a param. Kept out of the prefix matcher, so a
 * cold start compiles it only when comparing text is not enough.
 */
function matchesHead(head: readonly (string | Template | undefined)[], pathname: string): boolean {
  let start = 1

  for (const expected of head) {
    // At the end, or at a trailing slash, the path has no more segments.
    if (start >= pathname.length) {
      return false
    }

    let end = pathname.indexOf('/', start)
    if (end === -1) {
      end = pathname.length
    }

    // A param or an empty literal matches a part the same decoded or not, so
    // only other literals and templates decode it.
    const part = pathname.slice(start, end)
    if (!matchesPart(expected, expected ? decode(part) : part)) {
      return false
    }

    start = end + 1
  }

  return true
}

function filterOf(statics: Map<string, unknown>): Uint8Array {
  const filter = new Uint8Array(1024)
  for (const path of statics.keys()) {
    filter[slot(path)] = 1
  }
  return filter
}

/**
 * Adds the routes waiting at `node`, at `start` in the split path, each up to
 * where it waits again. One loop, as a call per route would look hot to V8
 * and get optimized during a cold start.
 */
function expand<T>(node: Node<T>, pending: unknown[], start: number): void {
  node.pending = undefined
  // The parts of the previous route, how many of them come before its first
  // part with `{` once decoded, and the node after each of those, so
  // that the next route skips parsing the parts it shares with them.
  let shared: string[] = []
  let literals = 0
  const nodes: Node<T>[] = [node]
  // The part with `{` parsed last, its index, and its segment. Routes
  // waiting at one node often start with the same param, as in
  // `/repos/{owner}/{repo}/...`, and reuse its segment instead of parsing it.
  let lastPart: string | undefined
  let lastIndex = 0
  let lastSegment: Segment = ''

  next: for (let p = 0; p < pending.length; p += 3) {
    const path = pending[p]
    const parts = typeof path === 'string' ? trimTrailingSlash(path).split('/') : (path as string[])
    const data = pending[p + 1] as T
    let params = pending[p + 2] as RouteParam[] | undefined
    let index = start
    while (index < literals && parts[index] === shared[index]) {
      index++
    }
    let child = nodes[index - start]!
    shared = parts
    literals = parts.length

    for (; index < parts.length; index++) {
      const part = parts[index]!
      let segment: Segment = part.includes('%') ? decode(part) : part

      // Only a part with `{` once decoded can have a param. Past `start`, a
      // route waits before one, and before literal text like it, which keeps
      // the first of two that read the same. It waits even where the tree has
      // grown, as for a route added after requests, unless the node has a
      // literal child with this text, which `find` tries before the routes
      // waiting there. Then those go in first, and it after them.
      if (segment.includes('{')) {
        if (index < literals) {
          literals = index
        }
        if (index > start && child.literal !== segment && child.literals?.has(segment) !== true) {
          ;(child.pending ??= []).push(parts, data, params)
          continue next
        }
        if (child.pending !== undefined) {
          expand(child, child.pending, index)
        }
        if (part !== lastPart || index !== lastIndex) {
          lastPart = part
          lastIndex = index
          lastSegment = toSegment(part, index)
        }
        segment = lastSegment
      }

      if (typeof segment === 'string') {
        child = literalChild(child, segment)
        nodes[index - start + 1] = child
        continue
      }

      ;(params ??= []).push(segment)

      if (segment.catchAll) {
        addCatchAll(child, parts, index, data, params, segment.template)
        continue next
      }

      if (segment.template !== undefined) {
        child = templateChild(child, segment.template)
        continue
      }

      child.param ??= { ...EMPTY_NODE }
      child = child.param
    }

    // A copy is exact-size, where the array pushed to reserves room for 17.
    child.route ??= { data, params: params?.slice(), tail: 0 }
  }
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
  template: Template | undefined,
): void {
  const tail: (string | Template | undefined)[] = []
  let order = template === undefined ? '31' : `30${template.key}`
  for (let i = index + 1; i < parts.length; i++) {
    const after = toSegment(parts[i]!, i - parts.length)
    if (typeof after === 'string') {
      tail.push(after)
      order = `0${order}`
    } else {
      tail.push(after.template)
      params.push(after)
      order = after.template === undefined ? `2${order}` : `1${after.template.key}${order}`
    }
  }

  // A stable sort keeps a route with the same segments as an earlier one
  // after it, where it never matches.
  const catchAlls = (node.catchAlls ??= [])
  catchAlls.push({
    tail,
    key: order,
    template,
    route: { data, params: params.slice(), tail: tail.length },
  })
  catchAlls.sort(byKey)
}

/**
 * The child for `template`: the one already there for the same literal text,
 * whatever the param name, or a new one, sorted in by `key`.
 */
function templateChild<T>(node: Node<T>, template: Template): Node<T> {
  const templates = (node.templates ??= [])
  for (const entry of templates) {
    if (entry.key === template.key) {
      return entry.node
    }
  }

  const child = { ...EMPTY_NODE }
  templates.push({ ...template, node: child })
  templates.sort(byKey)
  return child
}

/** Sorts templates and catch-alls, most specific first. */
function byKey(a: { readonly key: string }, b: { readonly key: string }): number {
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0
}

function literalChild<T>(node: Node<T>, segment: string): Node<T> {
  if (node.literals === undefined) {
    if (node.literalNode === undefined) {
      node.literal = segment
      return (node.literalNode = { ...EMPTY_NODE })
    }
    if (segment === node.literal) {
      return node.literalNode
    }
    node.literals = new Map()
    node.literals.set(node.literal!, node.literalNode)
    node.literal = undefined
  }

  let child = node.literals.get(segment)
  if (child === undefined) {
    child = { ...EMPTY_NODE }
    node.literals.set(segment, child)
  }
  return child
}

function toSegment(text: string, index: number): Segment {
  if (text.charCodeAt(0) === 123 && text.charCodeAt(text.length - 1) === 125) {
    const catchAll = text.charCodeAt(1) === 43
    const name = text.slice(catchAll ? 2 : 1, -1)
    if (PARAM_NAME.test(name)) {
      return { name, index, catchAll }
    }
  }

  // `add` and `createPrefixMatcher` reject a segment with two params, so
  // splitting on a pattern with groups gives at most the text before one, its
  // `+` if any, its name, and the text after it.
  const parts = text.includes('{') ? text.split(TEMPLATE_PARAM) : undefined
  if (parts?.length === 4) {
    const before = decode(parts[0]!)
    const after = decode(parts[3]!)
    // The first character sorts the template with more literal text first,
    // and JSON keeps one key from being the start of another.
    const key =
      String.fromCharCode(Math.max(0, 65535 - before.length - after.length)) +
      JSON.stringify([before, after])
    return {
      name: parts[2]!,
      index,
      catchAll: parts[1] === '+',
      template: { before, after, key },
    }
  }

  return decode(text)
}

/**
 * Whether a decoded segment matches a template, with a non-empty value
 * between its texts. It slices nothing, as most segments it checks fail. The
 * chars at the end and start of `before` rule out most templates fast, as
 * Microsoft Graph's 113 at `/reports` share a long start. `lastIndexOf` from 0
 * beats V8's `startsWith`, which compares a char at a time.
 */
function matchesTemplate({ before, after }: Template, segment: string): boolean {
  const last = before.length - 1
  return (
    segment.length - after.length > before.length &&
    (last < 0 ||
      (segment.charCodeAt(last) === before.charCodeAt(last) &&
        segment.charCodeAt(0) === before.charCodeAt(0) &&
        segment.lastIndexOf(before, 0) === 0)) &&
    segment.endsWith(after)
  )
}

/**
 * Whether a decoded segment matches literal text, a template, or, for
 * `undefined`, a param, which needs a non-empty segment.
 */
function matchesPart(expected: string | Template | undefined, segment: string): boolean {
  return expected === undefined
    ? segment !== ''
    : typeof expected === 'string'
      ? segment === expected
      : matchesTemplate(expected, segment)
}

/**
 * Spreads paths over 1024 slots by length and last char. With 128 in place of
 * 127, paths 8 chars apart that end alike, as in many real APIs, would share
 * one.
 */
function slot(path: string): number {
  return (path.length * 127 + path.charCodeAt(path.length - 1)) & 1023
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
  // Every path but the root's, which is empty, starts with a slash, so the
  // first segment needs no search.
  const segments = ['']
  if (path === '') {
    return segments
  }

  let start = 1

  // Each value is ready before `segments.push` is read: V8 inlines the push
  // only when no call, such as to `decode`, runs between the two.
  for (let end = path.indexOf('/', start); end !== -1; end = path.indexOf('/', start)) {
    const segment = path.slice(start, end)
    const value = encoded ? decode(segment) : segment
    segments.push(value)
    start = end + 1
  }

  const segment = path.slice(start)
  const value = encoded ? decode(segment) : segment
  segments.push(value)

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

  // Routes wait here only before a part with `{` that is not the text
  // of a literal child here, so any literal child beats them, and they can
  // wait until it fails.
  if (node.pending !== undefined) {
    expand(node, node.pending, index)
    return find(node, segments, index)
  }

  if (node.templates !== undefined) {
    const route = findTemplate(node.templates, segments, index)
    if (route !== undefined) {
      return route
    }
  }

  if (node.param !== undefined && segment !== '') {
    const route = find(node.param, segments, index + 1)
    if (route !== undefined) {
      return route
    }
  }

  // An index loop, unlike `for...of`, keeps `find` small enough for V8 to
  // inline it into `match`.
  const catchAlls = node.catchAlls
  if (catchAlls !== undefined) {
    for (let i = 0; i < catchAlls.length; i++) {
      if (matchesCatchAll(catchAlls[i]!, segments, index)) {
        return catchAlls[i]!.route
      }
    }
  }

  return undefined
}

/**
 * Tries the templates at a node in turn. Kept out of `find`, so that V8
 * compiles it only for route sets with templates.
 */
function findTemplate<T>(
  templates: readonly TemplateChild<T>[],
  segments: readonly string[],
  index: number,
): Route<T> | undefined {
  const segment = segments[index]!
  for (let i = 0; i < templates.length; i++) {
    if (matchesTemplate(templates[i]!, segment)) {
      const route = find(templates[i]!.node, segments, index + 1)
      if (route !== undefined) {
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

  // The catch-all param needs a segment, and a non-empty value.
  if (end <= index || (end === index + 1 && segments[index] === '')) {
    return false
  }

  // Its text starts the first of its segments and ends the last, which leaves
  // a non-empty value between them unless it takes just one.
  if (
    template !== undefined &&
    (end === index + 1
      ? !matchesTemplate(template, segments[index]!)
      : !segments[index]!.startsWith(template.before) ||
        !segments[end - 1]!.endsWith(template.after))
  ) {
    return false
  }

  for (let i = 0; i < tail.length; i++) {
    if (!matchesPart(tail[i], segments[end + i]!)) {
      return false
    }
  }

  return true
}

function toParams<T>(route: Route<T>, segments: readonly string[]): Record<string, string> {
  let params: Record<string, string> = {}
  const end = segments.length - route.tail

  for (const { name, index, catchAll, template } of route.params!) {
    let value = segments[index < 0 ? segments.length + index : index]!

    // Faster than `segments.slice(index, end).join('/')`. A template literal
    // would call `ToString` on each segment, which is already a string.
    if (catchAll) {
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
