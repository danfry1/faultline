import type { TSESLint, TSESTree } from '@typescript-eslint/utils';
import type { Handler } from './catch-clause';
import { nameErrors } from './error-names';
import type { ErrorNames } from './error-names';
import { isList } from './type-analysis';
import type { TypeServices } from './type-services';

type Fix = (fixer: TSESLint.RuleFixer) => TSESLint.RuleFix[];
type SourceCode = Readonly<TSESLint.SourceCode>;

/** Something the editor can do about a report, and `--fix-suggestions` on the command line. */
export interface Suggestion<Id extends string> {
  readonly messageId: Id;
  readonly data: Record<string, string>;
  readonly fix: Fix;
}

/** Imports names, in an import of the same module if there is one. */
function addImports({ ast, text }: SourceCode, names: ErrorNames['imports']): Fix {
  return (fixer) => {
    const imports = ast.body.filter((statement) => statement.type === 'ImportDeclaration');
    const last = imports.at(-1);
    const quote = last?.source.raw[0] ?? "'";
    const semicolon = last && !text.slice(...last.range).endsWith(';') ? '' : ';';

    return [...new Set(names.map(({ from }) => from))].flatMap((from) => {
      const wanted = names.filter((name) => name.from === from).map(({ name }) => name).join(', ');
      const specifier = imports
        .filter(({ source, importKind }) => source.value === from && importKind !== 'type')
        .flatMap(({ specifiers }) => specifiers)
        .filter(({ type }) => type === 'ImportSpecifier')
        .at(-1);
      if (specifier) return [fixer.insertTextAfter(specifier, `, ${wanted}`)];

      const line = `import { ${wanted} } from ${quote}${from}${quote}${semicolon}`;
      if (last) return [fixer.insertTextAfter(last, `\n${line}`)];
      // 'use client' has to stay first
      const directive = ast.body.filter((statement) => statement.type === 'ExpressionStatement' && statement.directive).at(-1);
      if (directive) return [fixer.insertTextAfter(directive, `\n${line}`)];
      return ast.body[0] ? [fixer.insertTextBefore(ast.body[0], `${line}\n`)] : [];
    });
  };
}

/** Adds errors to the first argument of `throws(…)`, or the second of `narrowError(…)`. */
export function addToSources<Id extends string>(
  sourceCode: SourceCode,
  services: TypeServices,
  sources: TSESTree.Node | undefined,
  tags: readonly string[],
  messageId: Id,
): Suggestion<Id>[] {
  if (!sources || sources.type === 'SpreadElement') return [];
  const isArray = sources.type === 'ArrayExpression';
  const { checker, ask, toTs } = services;
  // A list that is kept in a variable is better changed there
  if (!isArray && ask([isList(checker, checker.getTypeAtLocation(toTs(sources)))])[0]) return [];
  const { expressions, imports, unnamed } = nameErrors(sourceCode.ast, services, tags);
  if (unnamed.length > 0) return [];

  const added = expressions.join(', ');
  return [{
    messageId,
    data: { errors: added },
    fix: (fixer) => {
      const last = isArray ? sources.elements.at(-1) : undefined;
      return [
        ...addImports(sourceCode, imports)(fixer),
        last
          ? fixer.insertTextAfter(last, `, ${added}`)
          : fixer.replaceText(sources, isArray ? `[${added}]` : `[${sourceCode.getText(sources)}, ${added}]`),
      ];
    },
  }];
}

/** Adds the option `errors` to a call of `attempt` or `attemptAsync` that has none. */
export function addErrorsOption<Id extends string>(
  sourceCode: SourceCode,
  services: TypeServices,
  { arguments: [fn, options] }: TSESTree.CallExpression,
  tags: readonly string[],
  messageId: Id,
): Suggestion<Id>[] {
  const { expressions, imports, unnamed } = nameErrors(sourceCode.ast, services, tags);
  if (!fn || unnamed.length > 0) return [];

  const added = expressions.join(', ');
  const property = `errors: ${expressions.length === 1 ? added : `[${added}]`}`;
  const first = options?.type === 'ObjectExpression' ? options.properties[0] : undefined;
  return [{
    messageId,
    data: { errors: added },
    fix: (fixer) => [
      ...addImports(sourceCode, imports)(fixer),
      first
        ? fixer.insertTextBefore(first, `${property}, `)
        : options
          ? fixer.replaceText(options, `{ ${property} }`)
          : fixer.insertTextAfter(fn, `, { ${property} }`),
    ],
  }];
}

const indentAt = ({ lines }: SourceCode, node: TSESTree.Node): string =>
  /^\s*/.exec(lines[node.loc.start.line - 1] ?? '')?.[0] ?? '';

/** Puts a statement at the start of a handler. `write` is given the name of the caught error. */
function atStart(sourceCode: SourceCode, { node, param, body }: Handler, write: (error: string) => string): Fix | undefined {
  if (param && param.type !== 'Identifier') return undefined;
  const { text } = sourceCode;
  const name = param?.name ?? (/\berror\b/.test(sourceCode.getText(body)) ? 'thrown' : 'error');
  const statement = write(name);

  if (body.type !== 'BlockStatement') {
    // `(e) => null` needs a block. Its body is taken from the arrow on, as it may be in parentheses.
    const arrow = sourceCode.getTokenBefore(body, { filter: ({ value }) => value === '=>' });
    if (!arrow) return undefined;
    const head = text.slice(node.range[0], arrow.range[1]);
    const value = text.slice(arrow.range[1], node.range[1]).trim();
    const indent = indentAt(sourceCode, node);
    return (fixer) => [fixer.replaceText(node, [
      `${param ? head : head.replace(/\(\s*\)/, `(${name})`)} {`,
      `${indent}  ${statement}`,
      `${indent}  return ${value};`,
      `${indent}}`,
    ].join('\n'))];
  }

  const [first] = body.body;
  const isOneLine = !first || first.loc.start.line === body.loc.start.line;
  return (fixer) => {
    const open = node.type === 'CatchClause'
      ? sourceCode.getFirstToken(node)
      : sourceCode.getFirstToken(node, { filter: ({ value }) => value === '(' });
    return [
      ...(param || !open ? [] : [fixer.insertTextAfter(open, node.type === 'CatchClause' ? ` (${name})` : name)]),
      fixer.insertTextAfterRange(
        [body.range[0], body.range[0] + 1],
        isOneLine ? ` ${statement}${first ? '' : ' '}` : `\n${indentAt(sourceCode, first)}${statement}`,
      ),
    ];
  };
}

/**
 * Tests for errors at the start of a handler, and throws again: `these` errors, or `others`, so that
 * the rest of the handler is for these only.
 */
export function rethrow<Id extends string>(
  sourceCode: SourceCode,
  services: TypeServices,
  handler: Handler,
  tags: readonly string[],
  which: 'these' | 'others',
  messageId: Id,
): Suggestion<Id>[] {
  const { expressions, imports, unnamed } = nameErrors(sourceCode.ast, services, tags);
  const helper = sourceCode.ast.body
    .flatMap((statement) => (statement.type === 'ImportDeclaration' && statement.source.value === 'faultline' ? statement.specifiers : []))
    .find((specifier) => specifier.type === 'ImportSpecifier' && specifier.imported.type === 'Identifier' && specifier.imported.name === 'isErrorTag')
    ?.local.name;
  // Without a name, the tag itself does, although `data` is then not typed
  const sources = [...expressions, ...unnamed.map((tag) => `'${tag}'`)];
  const insert = atStart(sourceCode, handler, (error) => {
    const tests = sources.map((source) => `${which === 'others' ? '!' : ''}${helper ?? 'isErrorTag'}(${error}, ${source})`);
    return `if (${tests.join(which === 'others' ? ' && ' : ' || ')}) throw ${error};`;
  });
  if (!insert) return [];
  const needed = helper ? imports : [{ name: 'isErrorTag', from: 'faultline' }, ...imports];
  return [{
    messageId,
    data: { errors: tags.join(', ') },
    fix: (fixer) => [...addImports(sourceCode, needed)(fixer), ...insert(fixer)],
  }];
}
