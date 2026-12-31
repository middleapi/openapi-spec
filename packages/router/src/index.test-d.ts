import { createPrefixMatcher, Router } from '@openapi-spec/router'

const router = new Router<string>()
router.match('GET', '/users/1')! satisfies {
  data: string
  params: Record<string, string> | undefined
}

// Only the types reject a path without a leading slash: nothing throws for one.
// @ts-expect-error
router.add('GET', 'users/{id}', 'data')
// @ts-expect-error
router.match('GET', 'users/1')
// @ts-expect-error
createPrefixMatcher('users')
// @ts-expect-error
createPrefixMatcher('/users')('users/1')
