import { existsSync, readdirSync } from 'node:fs';
import * as path from 'node:path';
import type { SourceFile } from '@typescript/native/ast';
import type { Checker, ParsedCommandLine, Program, RawCompilerOptions } from '@typescript/native/sync';
import { ts } from './compiler';

/** A source file to analyze, with the checker of the project it belongs to. */
export interface ProjectFile {
  readonly file: SourceFile;
  readonly checker: Checker;
  readonly program: Program;
}

const DEFAULT_OPTIONS: RawCompilerOptions = {
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  strict: true,
  skipLibCheck: true,
};
const SKIPPED = new Set(['node_modules', 'dist', 'build', 'coverage']);
const TEST_FILE = /\.(test|spec)\.[cm]?tsx?$|\/__tests__\//;

const toPosix = (fileName: string): string => fileName.replaceAll('\\', '/');

function findFiles(directory: string, matches: (name: string) => boolean): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.posix.join(directory, entry.name);
    if (entry.isDirectory()) return SKIPPED.has(entry.name) || entry.name.startsWith('.') ? [] : findFiles(full, matches);
    return matches(entry.name) ? [full] : [];
  });
}

function nearestConfig(directory: string): string | undefined {
  const candidate = path.posix.join(directory, 'tsconfig.json');
  if (existsSync(candidate)) return candidate;
  const parent = path.posix.dirname(directory);
  return parent === directory ? undefined : nearestConfig(parent);
}

/** Opens the project at `directory`: its tsconfig, the ones below it, or else every TypeScript file. */
export function openProject(directory: string): ProjectFile[] {
  const cwd = toPosix(path.resolve(directory));
  const isInside = (fileName: string): boolean =>
    (cwd === '/' || fileName.startsWith(`${cwd}/`)) && !fileName.includes('/node_modules/');

  const api = new ts.API({ cwd });
  const seen = new Set<string>();
  /** A config and the ones it references, as in `tsconfig.app.json`, that have files here. */
  const readConfigs = (config: string): string[] => {
    if (seen.has(config) || !existsSync(config)) return [];
    seen.add(config);
    const { fileNames, projectReferences = [] }: ParsedCommandLine = api.parseConfigFile(config);
    const references = projectReferences.map(({ path: to }) => (to.endsWith('.json') ? to : `${to}/tsconfig.json`));
    return [...(fileNames.some(isInside) ? [config] : []), ...references.flatMap(readConfigs)];
  };

  const nearest = nearestConfig(cwd);
  let configs = nearest ? readConfigs(nearest) : [];
  if (configs.length === 0) configs = findFiles(cwd, (name) => name === 'tsconfig.json').flatMap(readConfigs);

  const programs =
    configs.length > 0
      ? api.createSnapshot({ openProjects: configs }).getProjects().map(({ program }) => program)
      : [api.createProgram(findFiles(cwd, (name) => /\.[cm]?tsx?$/.test(name)), DEFAULT_OPTIONS)];

  const files = new Map<string, ProjectFile>();
  for (const program of programs) {
    const { checker } = program.getProject();
    for (const fileName of program.getSourceFileNames()) {
      if (files.has(fileName) || !isInside(fileName) || TEST_FILE.test(fileName) || /\.d\.[cm]?ts$/.test(fileName)) continue;
      const file = program.getSourceFile(fileName);
      if (file) files.set(fileName, { file, checker, program });
    }
  }
  return [...files.values()];
}
