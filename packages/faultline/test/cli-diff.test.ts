import { afterAll, beforeAll, expect, test, setDefaultTimeout } from 'bun:test';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

// The first run of the compiler on a busy machine can take longer than the 5 seconds a test gets
setDefaultTimeout(30_000);

const source = resolve(import.meta.dir, '../src');
const work = mkdtempSync(join(tmpdir(), 'diff-test-'));
const repo = join(work, 'repo');
const dist = join(work, 'dist');
// Where the command makes its own copy, to see what it leaves behind
const temporary = join(work, 'tmp');

function run(cmd: string[], cwd = repo): { exitCode: number; stdout: string; stderr: string } {
  const env = { ...process.env, TMPDIR: temporary, TEMP: temporary, NO_COLOR: '1' };
  const { exitCode, stdout, stderr } = Bun.spawnSync({ cmd, cwd, env });
  return { exitCode, stdout: stdout.toString().trimEnd(), stderr: stderr.toString() };
}
const git = (...args: string[]) =>
  run(['git', '-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args]);
const diff = (...args: string[]) => run(['node', join(dist, 'index.js'), 'diff', ...args]);
const write = (file: string, text: string): void => {
  mkdirSync(dirname(join(repo, file)), { recursive: true });
  writeFileSync(join(repo, file), text);
};

const errors = (definitions: string): string =>
  `import { defineErrors } from 'faultline';\nexport const Errors = defineErrors('Seat', {\n${definitions}\n});\n`;
const server = `import { reserve } from '@app/seats';
import { toErrorResponse } from 'faultline';
export async function handler(id: string) {
  try { return Response.json(await reserve(id)); } catch (thrown) { return toErrorResponse(thrown); }
}
`;

beforeAll(async () => {
  mkdirSync(temporary, { recursive: true });
  const built = await Bun.build({
    entrypoints: [join(source, 'cli/index.ts')], target: 'node', outdir: dist,
  });
  if (!built.success) throw new Error('The CLI did not build');

  // A server that uses another package of the same repository through node_modules
  write('.gitignore', 'node_modules\n');
  write('tsconfig.json', JSON.stringify({
    compilerOptions: { strict: true, module: 'ESNext', moduleResolution: 'Bundler', target: 'ES2022', skipLibCheck: true, types: [], paths: { faultline: [join(source, 'index.ts')] } },
    include: ['server/**/*.ts', 'seats/**/*.ts'],
  }));
  write('seats/package.json', JSON.stringify({ name: '@app/seats', types: './index.ts', main: './index.ts' }));
  write('seats/errors.ts', errors("  Taken: { status: 409, message: (d: { left: number }) => `${d.left}`, expose: { left: 'number' } },"));
  write('seats/index.ts', `import { throws } from 'faultline';
import { Errors } from './errors';
export const reserve = throws(Errors, async (id: string) => {
  if (id === '') throw Errors.Taken({ left: 0 });
  return id;
});
`);
  write('server/index.ts', server);
  mkdirSync(join(repo, 'node_modules/@app'), { recursive: true });
  symlinkSync(join(repo, 'seats'), join(repo, 'node_modules/@app/seats'), 'junction');
  // As in any project that uses the command
  mkdirSync(join(repo, 'node_modules/@typescript'));
  symlinkSync(resolve(source, '../../../node_modules/@typescript/native'), join(repo, 'node_modules/@typescript/native'), 'junction');
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-qm', 'first');
  git('switch', '-qc', 'feature');
});
afterAll(() => rmSync(work, { recursive: true, force: true }));

test('says so if nothing changed', () => {
  write('seats/index.ts', `// Moved down\n${Bun.spawnSync({ cmd: ['git', 'show', 'HEAD:seats/index.ts'], cwd: repo }).stdout.toString()}`);
  expect(diff()).toMatchObject({ exitCode: 0, stdout: 'No errors changed.' });
});

test('shows what a branch changes for callers and clients', () => {
  write('seats/errors.ts', errors("  Taken: { status: 410 },\n  Closed: { status: 503, message: 'Back soon', expose: {} },"));
  write('seats/index.ts', `import { throws } from 'faultline';
import { Errors } from './errors';
export const reserve = throws(Errors, async (id: string) => {
  if (id === '') throw Errors.Taken();
  if (id === '0') throw Errors.Closed();
  return id;
});
export const tryReserve = async (id: string) => { try { await reserve(id); } catch { return undefined; } };
`);
  const expected = `+ Seat.Closed
+   code           SEAT_CLOSED
+   status         503
+   clients see    the message
+   can fail       reserve
+   sent by        handler
+   ends in        tryReserve

  Seat.Taken
-   status         409
+   status         410
-   clients see    left
+   ends in        tryReserve`;
  expect(diff('main')).toEqual({ exitCode: 0, stdout: expected, stderr: '' });

  git('commit', '-qam', 'second');
  expect(diff('main').stdout).toBe(expected);
  expect(diff().stdout).toBe('No errors changed.');
  expect(JSON.parse(diff('main', 'seats', '--json').stdout)[0]).toMatchObject({ tag: 'Seat.Closed', kind: 'added' });
});

test('compares with where the branch started, not with what happened since', () => {
  git('stash', '-q');
  git('switch', '-q', 'main');
  write('seats/errors.ts', errors('  Taken: { status: 409, message: (d: { left: number }) => String(d.left) },\n  Other: { status: 400 },'));
  git('commit', '-qam', 'meanwhile');
  git('switch', '-q', 'feature');
  expect(diff('main').stdout).not.toContain('Seat.Other');
});

test('knows a function that moved, and tells two of the same name apart', () => {
  git('switch', '-qc', 'moves', 'main~1');
  mkdirSync(join(repo, 'server/api'));
  git('mv', 'server/index.ts', 'server/api/index.ts');
  expect(diff().stdout).toBe('No errors changed.');

  git('commit', '-qm', 'move');
  write('server/other.ts', server);
  expect(diff().stdout).toBe('  Seat.Taken\n+   sent by        handler (server/other.ts)');
  rmSync(join(repo, 'server/other.ts'));
  git('switch', '-q', 'feature');
});

test('finds packages that are linked, or installed above the repository', () => {
  git('stash', '-q');
  const changes = (cwd: string) => JSON.parse(run(['node', join(dist, 'index.js'), 'diff', 'main', '--json'], cwd).stdout);
  const { compilerOptions: { paths: _, ...options }, ...rest } = JSON.parse(git('show', 'main:tsconfig.json').stdout);
  git('switch', '-qc', 'installed', 'main');
  write('tsconfig.json', JSON.stringify({ ...rest, compilerOptions: options }));
  // This does not match a link, as that is not a directory
  write('.gitignore', 'node_modules/\n.worktrees\n');
  git('commit', '-qam', 'use the installed package');
  git('branch', '-f', 'main');
  write('node_modules/faultline/package.json', JSON.stringify({ name: 'faultline', type: 'module', exports: './index.ts' }));
  write('node_modules/faultline/index.ts', "export * from './src/index';\n");
  symlinkSync(source, join(repo, 'node_modules/faultline/src'), 'junction');
  expect(changes(repo)).toEqual([]);

  git('worktree', 'add', '-q', '.worktrees/inside', '-b', 'inside');
  expect(changes(join(repo, '.worktrees/inside'))).toEqual([]);

  const linked = join(work, 'linked');
  git('worktree', 'add', '-q', linked, '-b', 'linked');
  symlinkSync(join(repo, 'node_modules'), join(linked, 'node_modules'), 'junction');
  expect(changes(linked)).toEqual([]);

  // It does find errors there
  writeFileSync(join(linked, 'server/new.ts'), errors('  New: { status: 410 },'));
  expect(changes(linked)).toMatchObject([{ tag: 'Seat.New', kind: 'added' }]);
  git('switch', '-q', 'feature');
});

test('leaves the repository as it was', () => {
  write('staged.txt', 'x');
  git('add', 'staged.txt');
  const before = git('status', '--porcelain').stdout;
  diff('main');
  expect(git('status', '--porcelain').stdout).toBe(before);
  expect(readdirSync(join(repo, 'seats')).sort()).toEqual(['errors.ts', 'index.ts', 'package.json']);
  expect(readdirSync(temporary).filter((name) => name.startsWith('faultline-'))).toEqual([]);
});

test('explains what is missing', () => {
  expect(diff('nope')).toMatchObject({ exitCode: 2, stderr: expect.stringContaining('There is no commit "nope"') });
  expect(run(['node', join(dist, 'index.js'), 'diff', 'main', work])).toMatchObject({ exitCode: 2, stderr: expect.stringContaining('not in a git repository') });
});
