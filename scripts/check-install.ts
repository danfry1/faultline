/**
 * Fails when the packages don't work after a real `npm install`.
 *
 *   bun run build && bun run check:install
 *
 * Packs both packages and installs them in two new projects outside the repository: one with
 * TypeScript 7, one with an older TypeScript next to it. The workspace itself can't show a refused
 * peer dependency, a file missing from the package, or an import that only resolves here.
 * The first project also follows docs/getting-started.md, so the page works as it is written.
 */
import { mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';

const root = new URL('../', import.meta.url).pathname;
const packages = ['faultline', 'eslint-plugin-faultline'];

for (const name of packages) {
  if (!(await Bun.file(`${root}packages/${name}/dist/index.js`).exists())) {
    console.error(`packages/${name}/dist is missing. Run \`bun run build\` first.`);
    process.exit(1);
  }
}

// `bun run` sets npm_* variables that would change what npm does.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('npm_')));

async function run(cwd: string, command: string[]): Promise<{ code: number; output: string }> {
  const child = Bun.spawn(command, { cwd, env, stdout: 'pipe', stderr: 'pipe' });
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { code, output: `${out}${err}` };
}

/** Runs a command that must exit with `code` and print every one of `expected`. */
async function expectRun(cwd: string, command: string[], expected: string[] = [], code = 0): Promise<string> {
  const result = await run(cwd, command);
  const missing = expected.filter((text) => !result.output.includes(text));
  if (result.code !== code || missing.length > 0) {
    const reason = result.code !== code
      ? `exited with ${result.code}, expected ${code}`
      : `did not print ${missing.map((text) => JSON.stringify(text)).join(', ')}`;
    throw new Error(`\`${command.join(' ')}\` ${reason}:\n${result.output}`);
  }
  return result.output;
}

/** The version this repository uses, so the check never brings in a new one. */
async function versionOf(name: string): Promise<string> {
  return (await Bun.file(`${root}node_modules/${name}/package.json`).json()).version;
}

const files = {
  'tsconfig.json': JSON.stringify({
    compilerOptions: {
      strict: true, module: 'nodenext', target: 'es2024', lib: ['es2024', 'dom', 'dom.iterable'],
      types: [], rootDir: 'src', outDir: 'out', skipLibCheck: false,
    },
    include: ['src'],
  }),
  'src/esm.ts': `
import { defineErrors, err, isErr, ok, toErrorResponse, type Infer, type Result } from 'faultline';
import { errorResponses } from 'faultline/openapi';
import { expectErrTag } from 'faultline/test';

const UserErrors = defineErrors('User', {
  NotFound: { status: 404, message: (data: { id: string }) => \`No user \${data.id}\` },
  Suspended: { status: 403, message: 'Suspended' },
});

function find(id: string): Result<string, Infer<typeof UserErrors>> {
  return id === '1' ? ok('Ada') : err(UserErrors.NotFound({ id }));
}

const missing = find('2');
expectErrTag(missing, 'User.NotFound');
if (!isErr(missing) || missing.error._tag !== 'User.NotFound') throw new Error('Not narrowed');
const id: string = missing.error.data.id;
console.log('esm', id, toErrorResponse(missing.error).status, Object.keys(errorResponses(UserErrors)));
`,
  'src/cjs.cts': `
import faultline = require('faultline');
import openapi = require('faultline/openapi');
import testing = require('faultline/test');

const Errors = faultline.defineErrors('Page', { Gone: { status: 410, message: 'Gone' } });
testing.expectErrTag(faultline.err(Errors.Gone()), 'Page.Gone');
console.log('cjs', faultline.toErrorResponse(Errors.Gone()).status, Object.keys(openapi.errorResponses(Errors)));
`,
  // One mistake for the lint rules. It compiles.
  'src/mistake.ts': `
import { defineErrors, err, type Infer, type Result } from 'faultline';

const Errors = defineErrors('Order', { Unpaid: { status: 402, message: 'Unpaid' } });
function pay(): Result<number, Infer<typeof Errors>> {
  return err(Errors.Unpaid());
}
export function checkout() {
  pay();
}
`,
  'oxlint.config.ts': `
import { defineConfig } from 'oxlint';
import faultline from 'eslint-plugin-faultline';

export default defineConfig({
  jsPlugins: ['eslint-plugin-faultline'],
  rules: { ...faultline.configs.recommended.rules },
});
`,
  'eslint.config.js': `
import parser from '@typescript-eslint/parser';
import faultline from 'eslint-plugin-faultline';

export default [{ files: ['src/**/*.ts'], languageOptions: { parser }, ...faultline.configs.recommended }];
`,
};

/** Creates a project, installs `dependencies` with npm, then compiles and runs the app in it. */
async function createProject(dir: string, dependencies: string[], tsc: string): Promise<void> {
  await Bun.write(`${dir}/package.json`, JSON.stringify({ name: 'app', private: true, type: 'module' }));
  for (const [name, content] of Object.entries(files)) await Bun.write(`${dir}/${name}`, content);
  await expectRun(dir, ['npm', 'install', '--ignore-scripts', '--no-audit', '--no-fund', ...dependencies]);

  await expectRun(dir, ['node', tsc]);
  await expectRun(dir, ['node', 'out/esm.js'], ["esm 2 404 [ '403', '404', '500' ]"]);
  await expectRun(dir, ['node', 'out/cjs.cjs'], ["cjs 410 [ '410', '500' ]"]);
  const { version } = await Bun.file(`${root}packages/faultline/package.json`).json();
  await expectRun(dir, ['node_modules/.bin/faultline', '--version'], [version]);
  await expectRun(dir, ['node_modules/.bin/faultline', 'explain', 'User.NotFound'], ['User.NotFound', 'src/esm.ts']);
}

/** Follows docs/getting-started.md to the letter: the files, the commands and what they print. */
async function followGuide(dir: string): Promise<void> {
  const guide = await Bun.file(`${root}docs/getting-started.md`).text();
  const blocks = [...guide.matchAll(/^```\w*\n([\s\S]*?)^```/gm)].map(([, text]) => text!);
  const files = blocks.flatMap((text) => {
    const name = /^\/\/ (\S+\.ts)\n/.exec(text)?.[1];
    return name ? [{ name, text }] : [];
  });
  const printed = /It prints `(.+)`/.exec(guide)?.[1];
  const overview = blocks.find((text) => text.startsWith('User errors.ts'));
  if (files.length !== 4 || !printed || !overview) throw new Error('docs/getting-started.md has changed: update followGuide in scripts/check-install.ts');

  await Bun.write(`${dir}/package.json`, JSON.stringify({ name: 'guide', private: true, type: 'module' }));
  const tsc = '../node_modules/typescript/bin/tsc';
  await expectRun(dir, ['node', tsc, '--init']);
  for (const { name, text } of files) await Bun.write(`${dir}/${name}`, text);
  await expectRun(dir, ['node', tsc]);
  await expectRun(dir, ['node', 'app.js'], [printed]);
  await expectRun(dir, ['../node_modules/.bin/oxlint', '--deny-warnings']);
  await expectRun(dir, ['../node_modules/.bin/faultline'], [overview]);
}

const work = await realpath(await mkdtemp(`${tmpdir()}/faultline-install-`));
try {
  const tarballs = await Promise.all(packages.map(async (name) => {
    const output = await run(`${root}packages/${name}`, ['npm', 'pack', '--ignore-scripts', '--silent', '--pack-destination', work]);
    if (output.code !== 0) throw new Error(`npm pack failed for ${name}:\n${output.output}`);
    return `${work}/${output.output.trim()}`;
  }));
  const [current, older, oxlint] = await Promise.all(['@typescript/native', 'typescript', 'oxlint'].map(versionOf));
  const mistake = ['mistake.ts', 'no-unused-result'];

  const projects = {
    [`TypeScript ${current} and Oxlint`]: async () => {
      const dir = `${work}/current`;
      await createProject(dir, [...tarballs, `typescript@${current}`, `oxlint@${oxlint}`], 'node_modules/typescript/bin/tsc');
      await expectRun(dir, ['node_modules/.bin/oxlint', 'src'], mistake, 1);
      await followGuide(`${dir}/guide`);
    },
    [`TypeScript ${older} with ${current} next to it, and ESLint`]: async () => {
      const dir = `${work}/older`;
      await createProject(
        dir,
        [...tarballs, `typescript@${older}`, `@typescript/native@npm:typescript@${current}`],
        'node_modules/typescript/bin/tsc',
      );
      // Linked, not installed: npm would pick new versions of ESLint's own dependencies.
      const installed = `${root}packages/eslint-plugin-faultline/node_modules`;
      await mkdir(`${dir}/node_modules/@typescript-eslint`, { recursive: true });
      await symlink(`${installed}/eslint`, `${dir}/node_modules/eslint`);
      await symlink(`${installed}/@typescript-eslint/parser`, `${dir}/node_modules/@typescript-eslint/parser`);
      await expectRun(dir, ['node', 'node_modules/eslint/bin/eslint.js', 'src'], mistake, 1);
    },
  };

  const names = Object.keys(projects);
  const results = await Promise.allSettled(Object.values(projects).map((check) => check()));
  for (const [i, result] of results.entries()) {
    if (result.status === 'fulfilled') {
      console.log(`✓ ${names[i]}`);
    } else {
      console.error(`✗ ${names[i]}\n${result.reason instanceof Error ? result.reason.message : result.reason}`);
      process.exitCode = 1;
    }
  }
} finally {
  await rm(work, { recursive: true, force: true });
}
