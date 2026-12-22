import { existsSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import type * as TS from '@typescript/native/ast';
import { ts } from './compiler';
import { isText, nameText } from './syntax';

/** What Next.js uses a file for, by its name and folder. */
export interface NextFile {
  readonly does: 'route handler' | 'api route' | 'page' | 'layout' | 'error page' | 'global error page' | 'metadata file' | 'proxy';
  /** The name of the file, without its extension. */
  readonly name: string;
  /** `/users/:id` */
  readonly path: string;
  /** Its folder, and those above it up to the one of the app, from the inside out. */
  readonly folders: readonly string[];
  /** The folder of the project. */
  readonly project: string;
}

const USES: Readonly<Record<string, NextFile['does']>> = {
  route: 'route handler',
  page: 'page',
  loading: 'page',
  'not-found': 'page',
  default: 'page',
  layout: 'layout',
  template: 'layout',
  error: 'error page',
  'global-error': 'global error page',
  sitemap: 'metadata file',
  robots: 'metadata file',
  manifest: 'metadata file',
  icon: 'metadata file',
  'apple-icon': 'metadata file',
  'opengraph-image': 'metadata file',
  'twitter-image': 'metadata file',
};

/** What else a page or a layout may export for Next.js to call, and what to call it. */
export const PAGE_EXPORTS: ReadonlyMap<string, string> = new Map([
  ['generateMetadata', 'metadata'],
  ['generateViewport', 'viewport'],
  ['generateStaticParams', 'static params'],
]);

export const HTTP_EXPORTS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);

/** Finds the Next.js project that a file is in. */
export function nextProjects(): (fileName: string) => string | undefined {
  const known = new Map<string, string | undefined>();
  const find = (folder: string): string | undefined => {
    if (known.has(folder)) return known.get(folder);
    const manifest = path.posix.join(folder, 'package.json');
    const parent = path.posix.dirname(folder);
    let project: string | undefined;
    if (existsSync(manifest)) {
      try {
        const { dependencies, devDependencies } = JSON.parse(readFileSync(manifest, 'utf8')) as Record<string, Record<string, string> | undefined>;
        if (dependencies?.next ?? devDependencies?.next) project = folder;
      } catch {
        // Whoever else reads it will say what is wrong with it
      }
    } else if (parent !== folder) {
      project = find(parent);
    }
    known.set(folder, project);
    return project;
  };
  return (fileName) => find(path.posix.dirname(fileName));
}

/** `[id]` to `:id`, `[...slug]` to `:slug*`. Groups and slots are not in the URL. */
const urlOf = (folders: readonly string[]): string =>
  `/${folders
    .filter((folder) => !/^(\([^.)]+\)|@.+)$/.test(folder))
    .map((folder) => folder.replace(/^\[\[?\.\.\.(.+?)\]\]?$/, ':$1*').replace(/^\[(.+)\]$/, ':$1'))
    .join('/')}`;

export function readNextFile(fileName: string, project: string): NextFile | undefined {
  const inside = path.posix.relative(project, fileName).split('/');
  if (inside[0] === 'src') inside.shift();
  const name = inside.pop()?.replace(/\.[cm]?[jt]sx?$/, '');
  const root = inside.shift();
  if (!name) return undefined;
  // Next to `app`. It was called middleware before Next.js 16
  if (root === undefined) {
    return name === 'proxy' || name === 'middleware' ? { does: 'proxy', name, path: '/', folders: [], project } : undefined;
  }
  if (root === 'pages' && inside[0] === 'api') {
    return { does: 'api route', name, path: urlOf(name === 'index' ? inside : [...inside, name]), folders: [], project };
  }
  const does = Object.hasOwn(USES, name) ? USES[name] : undefined;
  // `_folder` is private
  if (root !== 'app' || !does || inside.some((folder) => folder.startsWith('_'))) return undefined;
  const folders = [...inside.keys(), inside.length].map((length) => inside.slice(0, length).join('/')).reverse();
  return { does, name, path: urlOf(inside), folders, project };
}

/** Whether a file or a function starts with `'use server'`. */
export function isUseServer(statements: Iterable<TS.Node>): boolean {
  for (const statement of statements) {
    if (!ts.isExpressionStatement(statement) || !isText(statement.expression)) return false;
    if (statement.expression.text === 'use server') return true;
  }
  return false;
}

/** What a file exports, by name: the declaration, or the name that stands for it. */
export function exportsOf(file: TS.SourceFile): { name: string; node: TS.Node }[] {
  return [...file.statements].flatMap((statement): { name: string; node: TS.Node }[] => {
    if (ts.isExportAssignment(statement)) return [{ name: 'default', node: statement.expression }];
    if (ts.isExportDeclaration(statement)) {
      const clause = statement.exportClause;
      if (statement.isTypeOnly || !clause || !ts.isNamedExports(clause)) return [];
      return clause.elements.map((element) => ({ name: nameText(element.name) ?? '', node: element.name }));
    }
    const modifiers = statement.getModifiers()?.map(({ kind }) => kind) ?? [];
    if (!modifiers.includes(ts.SyntaxKind.ExportKeyword)) return [];
    if (ts.isFunctionDeclaration(statement)) {
      return [{ name: modifiers.includes(ts.SyntaxKind.DefaultKeyword) ? 'default' : nameText(statement.name) ?? '', node: statement }];
    }
    return ts.isVariableStatement(statement)
      ? statement.declarationList.declarations.map((declaration) => ({ name: nameText(declaration.name) ?? '', node: declaration }))
      : [];
  });
}
