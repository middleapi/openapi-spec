import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import ts from '@typescript/typescript6'

const testFile = fileURLToPath(new URL('./namespace.test-d.ts', import.meta.url))
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

const program = ts.createProgram([testFile], {
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  noEmit: true,
})
const checker = program.getTypeChecker()

// An object's required fields and key patterns, or the members of a union.
function summarize(symbol: ts.Symbol) {
  const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
  const type = checker.getDeclaredTypeOfSymbol(target)
  const names = type.isUnion()
    ? type.types.map((member) => checker.typeToString(member))
    : [
        ...type
          .getProperties()
          .filter((field) => !(field.flags & ts.SymbolFlags.Optional))
          .map((field) => field.name),
        ...checker
          .getIndexInfosOfType(type)
          .map((index) => `[${checker.typeToString(index.keyType)}]`),
      ]
  return names.toSorted().join(', ')
}

const source = program.getSourceFile(testFile)!

const namespaces = new Map<
  string,
  { exported: string[]; referenced: Set<string>; summary: string[] }
>()
const specifiers: string[] = []

for (const statement of source.statements) {
  const bindings = ts.isImportDeclaration(statement) && statement.importClause?.namedBindings
  if (bindings && ts.isNamespaceImport(bindings)) {
    const specifier = statement.moduleSpecifier as ts.StringLiteral
    const module = checker.getSymbolAtLocation(specifier)!
    specifiers.push(specifier.text)
    const symbols = checker.getExportsOfModule(module)
    namespaces.set(bindings.name.text, {
      exported: symbols.map((symbol) => symbol.name).toSorted(),
      referenced: new Set(),
      summary: symbols.map((symbol) => `${symbol.name}: ${summarize(symbol)}`).toSorted(),
    })
  }
}

source.forEachChild(function visit(node) {
  if (ts.isQualifiedName(node) && ts.isIdentifier(node.left))
    namespaces.get(node.left.text)?.referenced.add(node.right.text)
  node.forEachChild(visit)
})

it('imports every version entry as a namespace', () => {
  const entries = Object.keys(pkg.exports)
    .filter((entry) => entry !== './package.json')
    .map((entry) => `${pkg.name}/${entry.slice(2)}`)

  expect(specifiers.toSorted()).toEqual(entries.toSorted())
})

it.each([...namespaces])('references every %s member as a type', (_, { exported, referenced }) => {
  expect(exported.length).toBeGreaterThan(0)
  expect([...referenced].toSorted()).toEqual(exported)
})

it.each([...namespaces])(
  'keeps the required fields, key patterns and union members of %s',
  (_, { summary }) => {
    expect(summary.filter((line) => !line.endsWith(': '))).toMatchSnapshot()
  },
)
