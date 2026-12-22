import * as path from 'node:path';
import type { TSESTree } from '@typescript-eslint/utils';
import type { SourceFile } from '@typescript/native/ast';
import type { Symbol } from '@typescript/native/sync';
import { ts } from './compiler';
import { factoryTags } from './type-analysis';
import type { Question } from './type-analysis';
import type { TypeServices } from './type-services';

/** A factory or a group of them, by the name that this file has or could import it under. */
interface Source {
  readonly name: string;
  readonly tags: readonly string[];
  /** The module to import it from, if it is not in scope yet. */
  readonly from?: string;
}

/** How to write some errors in code. */
export interface ErrorNames {
  /** Such as `UserErrors.NotFound`, or `UserErrors` for all of its errors. */
  readonly expressions: readonly string[];
  readonly imports: readonly { readonly name: string; readonly from: string }[];
  /** Tags that no name was found for. */
  readonly unnamed: readonly string[];
}

const isBare = (specifier: string): boolean => !specifier.startsWith('.');

/** Names that the file declares or imports at its top level. */
function topLevelNames(program: TSESTree.Program): { readonly id: TSESTree.Identifier; readonly isType: boolean }[] {
  return program.body.flatMap((statement) => {
    if (statement.type === 'ImportDeclaration') {
      return statement.specifiers.map((specifier) => ({
        id: specifier.local,
        isType: statement.importKind === 'type' || (specifier.type === 'ImportSpecifier' && specifier.importKind === 'type'),
      }));
    }
    const declaration = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    if (declaration?.type !== 'VariableDeclaration') return [];
    return declaration.declarations.flatMap(({ id }) => (id.type === 'Identifier' ? [{ id, isType: false }] : []));
  });
}

/** Modules that a file imports, except installed packages other than faultline. */
function importedModules(file: SourceFile, { checker }: TypeServices): { specifier: string; symbol: Symbol; file: SourceFile }[] {
  return file.statements.flatMap((statement) => {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) return [];
    const symbol = checker.getSymbolAtLocation(statement.moduleSpecifier);
    const module = symbol?.valueDeclaration?.resolve()?.getSourceFile();
    const specifier = statement.moduleSpecifier.text;
    if (!symbol || !module) return [];
    if (module.fileName.includes('/node_modules/') && specifier !== 'faultline') return [];
    return [{ specifier, symbol, file: module }];
  });
}

const cache = new WeakMap<SourceFile, { readonly inScope: Source[]; importable?: Source[] }>();

function sourcesInScope(program: TSESTree.Program, { checker, toTs, ask }: TypeServices): Source[] {
  const names = topLevelNames(program).filter(({ isType }) => !isType);
  const tags = ask(names.map(function* ({ id }): Question<string[]> {
    return yield* factoryTags(checker, yield* checker.getTypeAtLocation.gen(toTs(id)));
  }));
  return names.flatMap(({ id }, i) => (tags[i]?.length ? [{ name: id.name, tags: tags[i] }] : []));
}

/** What the modules that this file imports export, and the ones that those import. */
function importableSources(program: TSESTree.Program, services: TypeServices): Source[] {
  const { checker, ask, file } = services;
  const directory = path.posix.dirname(file.fileName);
  const near = importedModules(file, services);
  const far = near.filter((module) => module.specifier !== 'faultline').flatMap((module) =>
    importedModules(module.file, services).map((next) => {
      if (isBare(next.specifier)) return next;
      // Joined rather than taken from the file, so that it keeps the project's way to write extensions
      const relative = path.posix.relative(directory, path.posix.join(path.posix.dirname(module.file.fileName), next.specifier));
      return { ...next, specifier: relative.startsWith('.') ? relative : `./${relative}` };
    }));

  const taken = new Set(topLevelNames(program).map(({ id }) => id.name));
  const seen = new Set([file.fileName]);
  const exported = [...near, ...far].flatMap(({ specifier, symbol, file: module }) => {
    if (seen.has(module.fileName)) return [];
    seen.add(module.fileName);
    return [...symbol.getExports().values()]
      .filter(({ name }) => name !== 'default' && !taken.has(name))
      .map((found) => ({ name: found.name, from: specifier, symbol: found }));
  });
  const tags = ask(exported.map(function* ({ symbol }): Question<string[]> {
    const target = (symbol.flags & ts.SymbolFlags.Alias) !== 0 ? yield* checker.getAliasedSymbol.gen(symbol) : symbol;
    if ((target.flags & ts.SymbolFlags.Value) === 0) return [];
    return yield* factoryTags(checker, yield* checker.getTypeOfSymbol.gen(target));
  }));
  return exported.flatMap(({ name, from }, i) => (tags[i]?.length ? [{ name, from, tags: tags[i] }] : []));
}

/** Finds how this file can name the errors with these tags, which may need an import. */
export function nameErrors(program: TSESTree.Program, services: TypeServices, tags: readonly string[]): ErrorNames {
  let known = cache.get(services.file);
  if (!known) {
    known = { inScope: sourcesInScope(program, services) };
    cache.set(services.file, known);
  }

  const remaining = new Set(tags);
  const expressions: string[] = [];
  const imports = new Map<string, string>();
  const use = (sources: readonly Source[]): void => {
    const add = ({ name, from }: Source, expression: string, covered: readonly string[]): void => {
      expressions.push(expression);
      if (from) imports.set(name, from);
      for (const tag of covered) remaining.delete(tag);
    };
    for (const source of sources) {
      if (source.tags.every((tag) => remaining.has(tag))) add(source, source.name, source.tags);
    }
    for (const tag of [...remaining]) {
      const group = sources.find((source) => source.tags.length > 1 && source.tags.includes(tag));
      if (group) add(group, `${group.name}.${tag.slice(tag.indexOf('.') + 1)}`, [tag]);
    }
  };

  use(known.inScope);
  // Other files are looked at only if they are needed
  if (remaining.size > 0) use((known.importable ??= importableSources(program, services)));
  return { expressions, imports: [...imports].map(([name, from]) => ({ name, from })), unnamed: [...remaining] };
}
