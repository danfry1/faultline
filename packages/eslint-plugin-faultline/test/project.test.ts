import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

/** What an editor does: the file is unsaved, other files change on disk, and some are in no config. */
const SCRIPT = `
import { writeFileSync, readFileSync } from 'node:fs';
import { setTimeout } from 'node:timers/promises';
import { openInProject } from './project.mjs';

const typeOf = (file, text = readFileSync(file, 'utf8')) => {
  const opened = openInProject(file, text);
  if (!opened) return undefined;
  const { checker, file: source } = opened;
  return checker.typeToString(checker.getTypeAtPosition(source.fileName, source.text.indexOf('value')));
};
const [app, script, js] = ['src/app.ts', 'scripts/run.ts', 'src/plain.js'].map((f) => process.cwd() + '/' + f);

const seen = { saved: typeOf(app) };
seen.unsaved = typeOf(app, "import { base } from '@/base';\\nexport const value = [base];");
seen.savedAgain = typeOf(app);
seen.inNoConfig = typeOf(script);
seen.notTypeScript = typeOf(js);
writeFileSync('src/base.ts', 'export const base = true as boolean;');
await setTimeout(2100);
seen.dependencyChanged = typeOf(app);
console.log(JSON.stringify(seen));
process.exit(0);
`;

/** Runs `run.mjs` of a project, next to a build of the module under test. */
async function runIn(dir: string): Promise<unknown> {
  const built = await Bun.build({ entrypoints: [resolve(__dirname, '../src/utils/project.ts')], target: 'node' });
  writeFileSync(join(dir, 'project.mjs'), (await built.outputs[0]?.text()) ?? '');
  // The compiler comes from the project, so link the one installed here
  mkdirSync(join(dir, 'node_modules/@typescript'), { recursive: true });
  symlinkSync(realpathSync(resolve(__dirname, '../node_modules/@typescript/native')), join(dir, 'node_modules/@typescript/native'));

  const { stdout, stderr } = spawnSync('node', ['run.mjs'], { cwd: dir, encoding: 'utf8' });
  expect(stderr).toBe('');
  return JSON.parse(stdout);
}

test('follows unsaved text, changes on disk, and files that no config includes', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'faultline-project-')));
  try {
    for (const folder of ['src', 'scripts']) mkdirSync(join(dir, folder));
    const files = {
      // Only references other configs, as `create vite` sets up
      'tsconfig.json': '{ "files": [], "references": [{ "path": "./tsconfig.app.json" }] }',
      'tsconfig.app.json':
        '{ "compilerOptions": { "composite": true, "strict": true, "module": "esnext", "moduleResolution": "bundler", "paths": { "@/*": ["./src/*"] } }, "include": ["src"] }',
      'src/base.ts': 'export const base = 1 as number;',
      'src/app.ts': "import { base } from '@/base';\nexport const value = base;",
      'src/plain.js': 'export const value = 1;',
      'scripts/run.ts': "import { base } from '../src/base';\nexport const value = { base };",
      'run.mjs': SCRIPT,
    };
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    expect(await runIn(dir)).toEqual({
      saved: 'number',
      unsaved: 'number[]',
      savedAgain: 'number',
      inNoConfig: '{ base: number; }',
      dependencyChanged: 'boolean',
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 20_000);

/** Which files are loaded after opening one, and how often the program is rebuilt for all of them. */
const COUNT_SCRIPT = `
import { openInProject } from './project.mjs';

const files = Array.from({ length: 60 }, (_, i) => process.cwd() + '/src/g' + (i % 6) + '/m' + i + '/file.ts');
const text = 'export const value = 1;';
const names = (opened) => opened.checker.project.program.getSourceFileNames()
  .filter((name) => name.startsWith(process.cwd())).map((name) => name.slice(process.cwd().length + 1));
const checkers = new Set();
const first = names(openInProject(files[0], text));
let all;
for (const file of files) {
  all = openInProject(file, text);
  checkers.add(all.checker);
}
const loaded = names(all);
console.log(JSON.stringify({ first, rebuilds: checkers.size, all: files.every((f) => loaded.includes(f.slice(process.cwd().length + 1))),
  other: loaded.filter((name) => !name.startsWith('src/')) }));
process.exit(0);
`;

test('loads files without a config in a few steps, not one per directory', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'faultline-loose-')));
  try {
    const write = (name: string, text: string) => {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), text);
    };
    for (let i = 0; i < 60; i++) write(`src/g${i % 6}/m${i}/file.ts`, 'export const value = 1;');
    write('nested/tsconfig.json', '{}');
    write('nested/own-config.ts', 'export {};');
    write('.cache/hidden.ts', 'export {};');
    write('node_modules/pkg/index.ts', 'export {};');
    write('run.mjs', COUNT_SCRIPT);

    const result = (await runIn(dir)) as { rebuilds: number };
    expect(result).toMatchObject({ first: ['src/g0/m0/file.ts'], all: true, other: [] });
    expect(result.rebuilds).toBeLessThanOrEqual(8);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 20_000);
