import type { TSESLint, TSESTree } from '@typescript-eslint/utils';
import type { Expression, Node, SourceFile } from '@typescript/native/ast';
import type { Checker } from '@typescript/native/sync';
import { ask, openInProject } from './project';

export interface TypeServices {
  readonly checker: Checker;
  /** The file being linted. */
  readonly file: SourceFile;
  /** Answers questions together, which is much faster than one by one. */
  readonly ask: typeof ask;
  /** The TypeScript node for a function, a call, or another expression. */
  toTs(node: TSESTree.Node): Expression;
}

let latest: { file: SourceFile; services: TypeServices } | undefined;

/**
 * Type information for the file being linted, or `undefined` if TypeScript does not know the file.
 *
 * Linters written in Rust have none to give to a plugin, and ESLint has that of an older
 * compiler. So the plugin opens the project with TypeScript 7, and finds nodes by position.
 */
export function getTypeServices(
  context: Readonly<TSESLint.RuleContext<string, readonly unknown[]>>,
): TypeServices | undefined {
  const opened = openInProject(context.filename, context.sourceCode.text);
  if (!opened) return undefined;
  const { checker, file } = opened;

  // Every rule asks for the same file in turn
  if (latest?.file !== file || latest.services.checker !== checker) {
    latest = { file, services: { checker, file, ask, toTs: createNodeFinder(file) } };
  }
  return latest.services;
}

/** Finds TypeScript nodes by the range that ESTree gives for the same code. */
function createNodeFinder(file: SourceFile): TypeServices['toTs'] {
  let byRange: Map<string, Node> | undefined;

  const index = (): Map<string, Node> => {
    const nodes = new Map<string, Node>();
    const visit = (node: Node): void => {
      // An outer node can have the same range, such as the statement around `load()` without a
      // semicolon. The innermost one is the expression, or the block of a function.
      nodes.set(`${node.getStart(file)}:${node.end}`, node);
      node.forEachChild(visit);
    };
    visit(file);
    return nodes;
  };

  return (node) => {
    byRange ??= index();
    // ESTree and TypeScript disagree on where `export function` and methods start, but not on their body
    const isBlockFunction =
      (node.type === 'FunctionDeclaration' ||
        node.type === 'FunctionExpression' ||
        node.type === 'ArrowFunctionExpression') &&
      node.body.type === 'BlockStatement';
    // In `const limit: number = 1`, ESTree counts the annotation as part of the name
    const [start, end] = isBlockFunction ? node.body.range
      : node.type === 'Identifier' ? [node.range[0], node.range[0] + node.name.length]
      : node.range;
    const found = byRange.get(`${start}:${end}`);
    if (!found) {
      throw new Error(`eslint-plugin-faultline: no TypeScript node for ${node.type} at ${file.fileName}:${node.loc.start.line}`);
    }
    return (isBlockFunction ? found.parent : found) as Expression;
  };
}
