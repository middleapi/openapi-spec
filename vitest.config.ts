import codspeedPlugin from '@codspeed/vitest-plugin'
import { defaultExclude, defineConfig } from 'vitest/config'

export default defineConfig(({ mode }) => ({
  plugins: [codspeedPlugin()],
  // The benchmarks run the built downgrader, as users do. Vitest makes each use of
  // an import in a source file a property lookup, which the build doesn't have.
  resolve: {
    alias:
      mode === 'benchmark'
        ? { '@openapi-spec/downgrader': `${import.meta.dirname}/packages/downgrader/dist/index.js` }
        : {},
  },
  test: {
    coverage: {
      exclude: ['**.bench.*', '**.test-d.*', '**.test.*'],
      include: ['apps/*/src/**', 'packages/*/src/**'],
    },
    exclude: [...defaultExclude, '**/.claude/worktrees/**'],
    globals: true,
    include: ['**/*.test.ts'],
    passWithNoTests: true,
    benchmark: {
      include: ['**/*.bench.ts'],
      exclude: [...defaultExclude, '**/.claude/worktrees/**'],
    },
  },
}))
