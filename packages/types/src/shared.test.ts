import { fileURLToPath } from 'node:url'

import ts from '@typescript/typescript6'

// `pnpm check` compiles with `exactOptionalPropertyTypes`, which most projects
// leave off. Without it, TypeScript rejects some values that pass there.
it('accepts the shared values without exactOptionalPropertyTypes', () => {
  const program = ts.createProgram(
    [fileURLToPath(new URL('./shared.test-d.ts', import.meta.url))],
    {
      lib: ['lib.es2022.d.ts'],
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      noEmit: true,
      skipLibCheck: true,
      strict: true,
      types: [],
    },
  )

  expect(
    ts
      .getPreEmitDiagnostics(program)
      .map(({ messageText }) => ts.flattenDiagnosticMessageText(messageText, '\n')),
  ).toEqual([])
})
