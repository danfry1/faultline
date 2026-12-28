import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

/** Something about the repository that the user can put right. */
export class GitError extends Error {}

function git(cwd: string, args: readonly string[], env: Record<string, string> = {}): string | undefined {
  const { status, stdout, error } = spawnSync('git', args, {
    cwd, encoding: 'utf8', env: { ...process.env, ...env }, maxBuffer: 1 << 28,
  });
  if (error) throw new GitError(`Could not run git: ${error.message}`);
  return status === 0 ? stdout.trim() : undefined;
}

const isDirectory = (file: string): boolean => statSync(file, { throwIfNoEntry: false })?.isDirectory() ?? false;

const isInside = (parent: string, child: string): boolean => {
  const relative = path.relative(parent, child);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
};

function link(from: string, to: string): void {
  if (existsSync(to)) return;
  mkdirSync(path.dirname(to), { recursive: true });
  // Unlike a symlink, a junction needs no special rights on Windows
  symlinkSync(from, to, 'junction');
}

/** Links to installed packages, except that packages of the repository lead to their old version. */
function linkModules(from: string, to: string, root: string, copy: string): void {
  for (const name of readdirSync(from)) {
    const source = path.join(from, name);
    if (name.startsWith('@') && !lstatSync(source).isSymbolicLink()) {
      linkModules(source, path.join(to, name), root, copy);
    } else if (isDirectory(source)) {
      const real = realpathSync(source);
      const isOwn = isInside(root, real) && !real.split(path.sep).includes('node_modules');
      const old = path.join(copy, path.relative(root, real));
      link(isOwn && existsSync(old) ? old : source, path.join(to, name));
    }
  }
}

/**
 * Calls `use` with a copy of the project at `directory` as it was when the
 * current branch left `ref`. Leaves the repository, its index and its files alone.
 */
export function withBase<T>(directory: string, ref: string, use: (directory: string) => T): T {
  const cwd = realpathSync(directory);
  const top = git(cwd, ['rev-parse', '--show-toplevel']);
  if (top === undefined) throw new GitError(`${directory} is not in a git repository.`);
  const root = realpathSync(top);
  const commit = git(root, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`]);
  if (commit === undefined && ref === 'HEAD') throw new GitError('This repository has no commits yet, so there is nothing to compare with.');
  if (commit === undefined) throw new GitError(`There is no commit "${ref}". In CI, fetch it first: git fetch origin ${ref.replace(/^origin\//, '')}`);
  // In a shallow clone there may be no common ancestor to find
  const base = git(root, ['merge-base', commit, 'HEAD']) ?? commit;

  const temporary = realpathSync(mkdtempSync(path.join(tmpdir(), 'faultline-')));
  try {
    const copy = path.join(temporary, 'base');
    const index = { GIT_INDEX_FILE: path.join(temporary, 'index') };
    mkdirSync(copy);
    if (
      git(root, ['read-tree', base], index) === undefined ||
      git(root, ['checkout-index', '--all', `--prefix=${copy}/`], index) === undefined
    ) {
      throw new GitError(`Could not read the files of ${ref}.`);
    }

    // What git does not have: installed packages, and generated files such as a package's `dist`
    const list = (...args: string[]): string[] =>
      (git(root, ['ls-files', '-z', '--others', '--directory', ...args]) ?? '').split('\0').flatMap((entry) => entry.replace(/\/$/, '') || []);
    const isModules = (relative: string): boolean => path.basename(relative) === 'node_modules';
    // `node_modules/` in a .gitignore does not match a link to a directory, so look for those too
    for (const relative of new Set([...list('--ignored', '--exclude-standard'), ...list().filter(isModules)])) {
      const source = path.join(root, relative);
      if (!isDirectory(source)) continue;
      const target = path.join(copy, relative);
      if (isModules(relative)) linkModules(source, target, root, copy);
      else link(source, target);
    }
    // Packages can be installed above the repository, as for a worktree inside it. The nearest ones win
    for (let above = path.dirname(root); ; above = path.dirname(above)) {
      const source = path.join(above, 'node_modules');
      if (isDirectory(source)) linkModules(source, path.join(temporary, 'node_modules'), root, copy);
      if (above === path.dirname(above)) break;
    }

    const project = path.join(copy, path.relative(root, cwd));
    // The project may be newer than the base
    mkdirSync(project, { recursive: true });
    return use(project);
  } finally {
    // Removes the links, not what they lead to
    rmSync(temporary, { recursive: true, force: true });
  }
}
