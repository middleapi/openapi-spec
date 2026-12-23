import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import ts from '@typescript/typescript6'

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const files = Object.values<string>(pkg.exports)
  .filter((path) => path.endsWith('.ts'))
  .map((path) => fileURLToPath(new URL(`../${path}`, import.meta.url)))

const program = ts.createProgram(files, {
  exactOptionalPropertyTypes: true,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  noEmit: true,
  strict: true,
})
const checker = program.getTypeChecker()

function getExportedTypes(file: string) {
  const module = checker.getSymbolAtLocation(program.getSourceFile(file)!)!
  return checker.getExportsOfModule(module).map((symbol) => {
    const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
    return { name: symbol.name, type: checker.getDeclaredTypeOfSymbol(target) }
  })
}

// An object's required fields and key patterns, or the members of a union.
function summarize(type: ts.Type) {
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

function acceptsUndefined(field: ts.Symbol) {
  const type = checker.getTypeOfSymbol(field)
  return type.isUnion()
    ? type.types.includes(checker.getUndefinedType())
    : type.flags & ts.TypeFlags.Unknown
}

describe.each(files.map((file) => [file.slice(-7), file]))('%s', (_, file) => {
  const types = getExportedTypes(file)

  it('keeps the exported types, with their required fields, key patterns and union members', () => {
    expect(
      types.map(({ name, type }) => `${name}: ${summarize(type)}`).toSorted(),
    ).toMatchSnapshot()
  })

  // With `exactOptionalPropertyTypes`, `field?: T` rejects an `undefined` value.
  it('accepts undefined in every optional field', () => {
    const rejecting = types.flatMap(({ name, type }) =>
      type
        .getProperties()
        .filter((field) => field.flags & ts.SymbolFlags.Optional && !acceptsUndefined(field))
        .map((field) => `${name}.${field.name}`),
    )

    expect(rejecting).toEqual([])
  })
})
