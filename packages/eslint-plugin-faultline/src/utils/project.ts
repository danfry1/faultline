import { existsSync, readdirSync, statSync } from 'node:fs';
import * as path from 'node:path';
import type { API, APIRequestGenerator, Checker, CreateSnapshotParams, Project, RawCompilerOptions, Snapshot } from '@typescript/native/sync';
import type { SourceFile } from '@typescript/native/ast';
import { ts } from './compiler';

/** How long the files on disk are trusted before looking for changes again. */
const RECHECK_AFTER_MS = 2_000;

const TS_FILE = /\.[cm]?tsx?$/;

interface Config {
  readonly path: string;
  readonly fileNames: ReadonlySet<string>;
  readonly references: readonly string[];
  readonly options: RawCompilerOptions;
}

/** Files that no config includes, such as scripts, are checked with the options of the nearest one. */
interface LooseFiles {
  readonly fileNames: Set<string>;
  /** Directories whose files were added. */
  readonly directories: Set<string>;
  /** The directory of the nearest config, or where the linter runs. */
  readonly root: string;
  readonly nearest: string | undefined;
  readonly options: RawCompilerOptions;
  id?: Project['id'];
}

const DEFAULT_OPTIONS: RawCompilerOptions = {
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  strict: true,
  skipLibCheck: true,
};

let api: API | undefined;
const configs = new Map<string, Config>();
const configOfFile = new Map<string, Config | LooseFiles | undefined>();
const looseFiles = new Map<string, LooseFiles>();
const modified = new Map<string, number>();
let snapshot: Snapshot | undefined;
let checkedAt = Date.now();

const withoutBom = (text: string): string => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
const modifiedTime = (fileName: string): number => statSync(fileName, { throwIfNoEntry: false })?.mtimeMs ?? 0;

/** Starts the compiler, which is a process of its own that ends with this one. */
const compiler = (): API => (api ??= new ts.API());

// Oxlint reserves gigabytes of address space per core before it runs a rule, and Linux then
// refuses to start another process (ENOMEM). When the plugin loads, there is still room.
// Not in Bun, which cannot run the compiler.
if (process.platform === 'linux' && !process.versions.bun) compiler();

/** Answers questions about types with as few messages to the compiler as possible. */
export const ask = <T>(questions: readonly APIRequestGenerator<T>[]): T[] => compiler().batch(...questions);

/** Replaces the snapshot. Projects that did not change are carried over to the new one. */
function update(change: CreateSnapshotParams): Snapshot {
  const previous = snapshot;
  // Without this, projects that changed keep their old types
  const changes = { ...change, ensurePrograms: true } as const;
  snapshot = previous ? previous.update(changes) : compiler().createSnapshot(changes);
  previous?.dispose();
  return snapshot;
}

function readConfig(configPath: string): Config {
  let config = configs.get(configPath);
  if (!config) {
    const parsed = compiler().parseConfigFile(configPath);
    config = {
      path: configPath,
      fileNames: new Set(parsed.fileNames),
      references: (parsed.projectReferences ?? []).map(({ path: reference }) =>
        reference.endsWith('.json') ? reference : `${reference}/tsconfig.json`,
      ),
      options: parsed.options,
    };
    configs.set(configPath, config);
  }
  return config;
}

/** The config that includes the file: this one, or one it references, as in `tsconfig.app.json`. */
function configIncluding(fileName: string, configPath: string, seen = new Set<string>()): Config | undefined {
  if (seen.has(configPath) || !existsSync(configPath)) return undefined;
  seen.add(configPath);
  const config = readConfig(configPath);
  if (config.fileNames.has(fileName)) return config;
  for (const reference of config.references) {
    const found = configIncluding(fileName, reference, seen);
    if (found) return found;
  }
  return undefined;
}

function findConfig(fileName: string): Config | LooseFiles | undefined {
  let nearest: string | undefined;
  for (let directory = path.posix.dirname(fileName); ; directory = path.posix.dirname(directory)) {
    const candidate = path.posix.join(directory, 'tsconfig.json');
    if (existsSync(candidate)) {
      nearest ??= candidate;
      const found = configIncluding(fileName, candidate);
      if (found) return found;
    }
    if (directory === path.posix.dirname(directory)) break;
  }
  if (!TS_FILE.test(fileName)) return undefined;

  const key = nearest ?? '';
  let loose = looseFiles.get(key);
  if (!loose) {
    loose = {
      fileNames: new Set(),
      directories: new Set(),
      root: nearest ? path.posix.dirname(nearest) : process.cwd().replaceAll('\\', '/'),
      nearest,
      options: nearest ? readConfig(nearest).options : DEFAULT_OPTIONS,
    };
    looseFiles.set(key, loose);
  }
  return loose;
}

/** Adds the TypeScript files of a directory, and returns the directories in it that can hold more. */
function readLooseDirectory(directory: string, loose: LooseFiles): string[] {
  const inside: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const entryPath = path.posix.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules' && !entry.name.startsWith('.')) inside.push(entryPath);
    } else if (TS_FILE.test(entry.name) && !(loose.nearest && configIncluding(entryPath, loose.nearest))) {
      loose.fileNames.add(entryPath);
    }
  }
  loose.directories.add(directory);
  return inside;
}

/**
 * Adds a file with its neighbours. The program is rebuilt each time, so this also adds as many of
 * the closest other directories as there are already: linting a whole project then takes a few
 * rebuilds instead of one per directory, and an editor with one open file loads only that directory.
 */
function addLooseFile(fileName: string, loose: LooseFiles): void {
  loose.fileNames.add(fileName);
  const start = path.posix.dirname(fileName);
  if (loose.directories.has(start)) return; // A new file
  const limit = loose.directories.size * 2 + 1;
  const isInRoot = start === loose.root || start.startsWith(loose.root.endsWith('/') ? loose.root : `${loose.root}/`);
  const seen = new Set<string>();

  for (let top = start; ; top = path.posix.dirname(top)) {
    const queue = [top];
    for (const directory of queue) {
      if (seen.has(directory)) continue;
      seen.add(directory);
      // Files under another config have options of their own
      if (directory !== top && existsSync(path.posix.join(directory, 'tsconfig.json'))) continue;
      try {
        queue.push(...readLooseDirectory(directory, loose));
      } catch {
        continue; // Not readable, so the linter cannot reach it either
      }
      if (loose.directories.size >= limit) return;
    }
    if (!isInRoot || top === loose.root) return;
  }
}

function openLooseFile(fileName: string, loose: LooseFiles): Project | undefined {
  if (!loose.fileNames.has(fileName)) {
    addLooseFile(fileName, loose);
    const program = { rootFiles: [...loose.fileNames], compilerOptions: loose.options };
    const known = new Set(snapshot?.getProjects().map(({ id }) => id));
    if (loose.id === undefined) {
      const created = update({ createPrograms: [program] }).getProjects().find(({ id }) => !known.has(id));
      if (created) loose.id = created.id;
    } else {
      update({ reconfigurePrograms: [{ id: loose.id as never, ...program }] });
    }
  }
  return loose.id === undefined ? undefined : snapshot?.getProject(loose.id);
}

/** Tells the compiler about files that changed on disk, which matters in an editor. */
function followDisk(): void {
  if (!snapshot || Date.now() - checkedAt < RECHECK_AFTER_MS) return;
  const changed: string[] = [];
  for (const [fileName, time] of modified) {
    const now = modifiedTime(fileName);
    if (now !== time) {
      changed.push(fileName);
      modified.set(fileName, now);
    }
  }
  if (changed.length > 0) update({ fileNotifications: { changed } });
}

function watch(project: Project): void {
  for (const fileName of project.program.getSourceFileNames()) {
    if (!modified.has(fileName) && !fileName.includes('/node_modules/')) modified.set(fileName, modifiedTime(fileName));
  }
}

/** The file as TypeScript sees it in its project, or `undefined` for a file that is in none. */
export function openInProject(fileName: string, text: string): { checker: Checker; file: SourceFile } | undefined {
  const normalized = path.resolve(fileName).replaceAll('\\', '/');
  if (!configOfFile.has(normalized)) configOfFile.set(normalized, findConfig(normalized));
  const config = configOfFile.get(normalized);
  if (!config) return undefined;
  followDisk();

  const open = (): Project | undefined => {
    if (!('path' in config)) return openLooseFile(normalized, config);
    return snapshot?.getConfiguredProject(config.path);
  };
  let project = open();
  if (!project && 'path' in config) {
    update({ openProjects: [config.path] });
    project = open();
  }
  let file = project?.program.getSourceFile(normalized);
  if (project && !modified.has(normalized)) watch(project);

  if (file && withoutBom(file.text) !== withoutBom(text)) {
    // An editor lints text that is not saved yet
    update({ fileSystem: { kind: 'layer', files: { [normalized]: text } }, fileNotifications: { changed: [normalized] } });
    project = open();
    file = project?.program.getSourceFile(normalized);
  }
  checkedAt = Date.now();
  return project && file ? { checker: project.checker, file } : undefined;
}
