import { afterAll, beforeAll, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dir, '../../..');
const work = realpathSync(mkdtempSync(join(tmpdir(), 'faultline-suggestions-')));
const RULES = { 'faultline/throw-type-mismatch': 'error', 'faultline/uncovered-catch': 'error' };

const support = {
  'errors.ts': `import { defineErrors, throws } from 'faultline';
export const UserErrors = defineErrors('User', { Missing: { status: 404 }, Banned: { status: 403 } });
export const CartErrors = defineErrors('Cart', { Empty: { status: 400 }, Gone: { status: 410 } });
export const loadUser = throws(UserErrors, async (id: string) => {
  if (id === '') throw UserErrors.Missing();
  if (id === '0') throw UserErrors.Banned();
  return id;
});
`,
  'lib/carts.ts': `import { throws } from 'faultline';
import { CartErrors } from '../errors';
export const loadCart = throws([CartErrors.Empty], async (id: string) => {
  if (id === '') throw CartErrors.Empty();
  return id;
});
`,
};

/** What a file looks like after each of the suggestions for the one problem in it. */
interface Case {
  readonly before: string;
  readonly after: Readonly<Record<string, string>>;
}
const cases: Record<string, Case> = {
  'adds a thrown error to the list': {
    before: `import { throws } from 'faultline';
import { UserErrors } from './errors';
export const f = throws([UserErrors.Missing], async (id: string) => {
  if (id) throw UserErrors.Missing();
  throw UserErrors.Banned();
});
`,
    after: {
      'Add UserErrors.Banned to the errors that it declares': `import { throws } from 'faultline';
import { UserErrors } from './errors';
export const f = throws([UserErrors.Missing, UserErrors.Banned], async (id: string) => {
  if (id) throw UserErrors.Missing();
  throw UserErrors.Banned();
});
`,
    },
  },
  'imports what a called function throws, next to other names': {
    before: `import { throws } from "faultline"
import { loadUser, CartErrors } from "./errors"
export const f = throws(CartErrors, async (id: string) => loadUser(id))
`,
    after: {
      'Add UserErrors to the errors that it declares': `import { throws } from "faultline"
import { loadUser, CartErrors, UserErrors } from "./errors"
export const f = throws([CartErrors, UserErrors], async (id: string) => loadUser(id))
`,
    },
  },
  'imports from the module that the called one uses': {
    before: `import { defineErrors, throws } from "faultline"
import { loadCart } from "./lib/carts"
const Own = defineErrors('Own', { A: {}, B: {} })
export const f = throws([Own.A], async (id: string) => {
  if (id) throw Own.A()
  return loadCart(id)
})
`,
    after: {
      'Add CartErrors.Empty to the errors that it declares': `import { defineErrors, throws } from "faultline"
import { loadCart } from "./lib/carts"
import { CartErrors } from "./errors"
const Own = defineErrors('Own', { A: {}, B: {} })
export const f = throws([Own.A, CartErrors.Empty], async (id: string) => {
  if (id) throw Own.A()
  return loadCart(id)
})
`,
    },
  },
  'completes narrowError': {
    before: `import { narrowError } from 'faultline';
import { UserErrors, loadUser } from './errors';
export async function f(id: string) {
  try {
    return await loadUser(id);
  } catch (e) {
    return narrowError(e, UserErrors.Missing)._tag;
  }
}
`,
    after: {
      'Add UserErrors.Banned to narrowError()': `import { narrowError } from 'faultline';
import { UserErrors, loadUser } from './errors';
export async function f(id: string) {
  try {
    return await loadUser(id);
  } catch (e) {
    return narrowError(e, [UserErrors.Missing, UserErrors.Banned])._tag;
  }
}
`,
    },
  },
  'rethrows the error that a catch block dropped': {
    before: `import { isErrorTag } from 'faultline';
import { UserErrors, loadUser } from './errors';
export async function f(id: string) {
  try {
    return await loadUser(id);
  } catch (e) {
    // Not found is fine
    if (isErrorTag(e, UserErrors.Missing)) return null;
    return undefined;
  }
}
`,
    after: {
      'Rethrow User.Banned': `import { isErrorTag } from 'faultline';
import { UserErrors, loadUser } from './errors';
export async function f(id: string) {
  try {
    return await loadUser(id);
  } catch (e) {
    if (isErrorTag(e, UserErrors.Banned)) throw e;
    // Not found is fine
    if (isErrorTag(e, UserErrors.Missing)) return null;
    return undefined;
  }
}
`,
    },
  },
  'names the errors that a catch block without a parameter is for': {
    before: `'use client';
import { loadCart } from './lib/carts';
export async function f(id: string) {
  try { return await loadCart(id); } catch { return null; }
}
`,
    after: {
      'Keep this for Cart.Empty, and rethrow anything else': `'use client';
import { loadCart } from './lib/carts';
import { isErrorTag } from 'faultline';
import { CartErrors } from './errors';
export async function f(id: string) {
  try { return await loadCart(id); } catch (error) { if (!isErrorTag(error, CartErrors.Empty)) throw error; return null; }
}
`,
      'Rethrow Cart.Empty': `'use client';
import { loadCart } from './lib/carts';
import { isErrorTag } from 'faultline';
import { CartErrors } from './errors';
export async function f(id: string) {
  try { return await loadCart(id); } catch (error) { if (isErrorTag(error, CartErrors.Empty)) throw error; return null; }
}
`,
    },
  },
  'gives a short handler a block': {
    before: `import { isErrorTag as isTag, throws } from 'faultline';
import { UserErrors, CartErrors } from './errors';
declare const both: () => ReturnType<typeof load>;
const load = throws([UserErrors, CartErrors.Gone], async () => ({ id: '1' }));
export const f = () => {
  return both().catch(() => ({ id: 'error' }));
};
export const isUser = (e: unknown) => isTag(e, UserErrors);
`,
    after: {
      'Keep this for Cart.Gone, User.Banned, User.Missing, and rethrow anything else': `import { isErrorTag as isTag, throws } from 'faultline';
import { UserErrors, CartErrors } from './errors';
declare const both: () => ReturnType<typeof load>;
const load = throws([UserErrors, CartErrors.Gone], async () => ({ id: '1' }));
export const f = () => {
  return both().catch((thrown) => {
    if (!isTag(thrown, UserErrors) && !isTag(thrown, CartErrors.Gone)) throw thrown;
    return ({ id: 'error' });
  });
};
export const isUser = (e: unknown) => isTag(e, UserErrors);
`,
      'Rethrow Cart.Gone, User.Banned, User.Missing': `import { isErrorTag as isTag, throws } from 'faultline';
import { UserErrors, CartErrors } from './errors';
declare const both: () => ReturnType<typeof load>;
const load = throws([UserErrors, CartErrors.Gone], async () => ({ id: '1' }));
export const f = () => {
  return both().catch((thrown) => {
    if (isTag(thrown, UserErrors) || isTag(thrown, CartErrors.Gone)) throw thrown;
    return ({ id: 'error' });
  });
};
export const isUser = (e: unknown) => isTag(e, UserErrors);
`,
    },
  },
  'uses the tag of an error that it cannot import': {
    before: `import type { TypedPromise, AppError } from 'faultline';
declare function load(): TypedPromise<string, AppError<'Far.Away', 'FAR', undefined>>;
export const f = () => load().catch(function () {
  return 'none';
});
`,
    after: {
      'Keep this for Far.Away, and rethrow anything else': `import type { TypedPromise, AppError } from 'faultline';
import { isErrorTag } from 'faultline';
declare function load(): TypedPromise<string, AppError<'Far.Away', 'FAR', undefined>>;
export const f = () => load().catch(function (error) {
  if (!isErrorTag(error, 'Far.Away')) throw error;
  return 'none';
});
`,
      'Rethrow Far.Away': `import type { TypedPromise, AppError } from 'faultline';
import { isErrorTag } from 'faultline';
declare function load(): TypedPromise<string, AppError<'Far.Away', 'FAR', undefined>>;
export const f = () => load().catch(function (error) {
  if (isErrorTag(error, 'Far.Away')) throw error;
  return 'none';
});
`,
    },
  },
  'names the errors that attempt hides': {
    before: `import { attemptAsync } from 'faultline';
import { loadUser } from './errors';
const limit: number = 1;
void limit;
export const f = (id: string) => attemptAsync(() => loadUser(id));
`,
    after: {
      'Keep UserErrors': `import { attemptAsync } from 'faultline';
import { loadUser, UserErrors } from './errors';
const limit: number = 1;
void limit;
export const f = (id: string) => attemptAsync(() => loadUser(id), { errors: UserErrors });
`,
    },
  },
  'adds errors to the options of attempt': {
    before: `import { attemptAsync } from 'faultline';
import { UserErrors, loadUser } from './errors';
import { loadCart } from './lib/carts';
export const f = (id: string, signal: AbortSignal) => attemptAsync(async () => {
  if (id === '1') throw UserErrors.Banned();
  return loadCart(id);
}, { signal });
void loadUser;
`,
    after: {
      'Keep UserErrors.Banned, CartErrors.Empty': `import { attemptAsync } from 'faultline';
import { UserErrors, loadUser, CartErrors } from './errors';
import { loadCart } from './lib/carts';
export const f = (id: string, signal: AbortSignal) => attemptAsync(async () => {
  if (id === '1') throw UserErrors.Banned();
  return loadCart(id);
}, { errors: [UserErrors.Banned, CartErrors.Empty], signal });
void loadUser;
`,
    },
  },
  'completes the errors that attempt keeps': {
    before: `import { attemptAsync } from 'faultline';
import { UserErrors, loadUser } from './errors';
export const f = (id: string) => attemptAsync(() => loadUser(id), { errors: UserErrors.Missing });
`,
    after: {
      'Keep UserErrors.Banned': `import { attemptAsync } from 'faultline';
import { UserErrors, loadUser } from './errors';
export const f = (id: string) => attemptAsync(() => loadUser(id), { errors: [UserErrors.Missing, UserErrors.Banned] });
`,
    },
  },
};
/** Reported, but there is nothing that is sure to be right. */
const without: Record<string, string> = {
  'an interface that others may implement': `import type { Infer, TypedPromise } from 'faultline';
import { UserErrors } from './errors';
type Load = (id: string) => TypedPromise<string, Infer<typeof UserErrors.Missing>>;
export const f: Load = async (id) => { throw UserErrors.Banned(); };
`,
  'a list that is kept in a variable': `import { throws } from 'faultline';
import { UserErrors } from './errors';
const list = [UserErrors.Missing];
export const f = throws(list, async () => { throw UserErrors.Banned(); });
`,
  'an option that would need another name': `import { attemptAsync } from 'faultline';
import { CartErrors as errors, loadUser } from './errors';
export const f = attemptAsync(() => loadUser('1'), { errors });
`,
};

interface Message { ruleId: string | null; message: string; suggestions?: { desc: string; fix: { range: [number, number]; text: string } }[] }

// Started from here, where the plugin finds TypeScript 7
const node = (...args: string[]) =>
  spawnSync('node', args, { cwd: import.meta.dir, env: { ...process.env, LINT_ROOT: work }, encoding: 'utf8', maxBuffer: 1 << 26 });
const plugin = join(work, 'plugin.mjs');

function lint(files: Readonly<Record<string, string>>): Record<string, Message[]> {
  for (const [name, text] of Object.entries(files)) writeFileSync(join(work, name), text);
  const { stdout, stderr } = node(join(import.meta.dir, 'torture/eslint.mjs'), plugin, JSON.stringify(RULES), ...Object.keys(files).map((name) => join(work, name)));
  if (!stdout.startsWith('[')) throw new Error(stderr);
  const results = JSON.parse(stdout) as { filePath: string; messages: Message[] }[];
  return Object.fromEntries(results.map(({ filePath, messages }) => [filePath.slice(work.length + 1), messages]));
}
const byIndex = (texts: readonly string[], prefix: string) => Object.fromEntries(texts.map((text, i) => [`${prefix}${i}.ts`, text]));

beforeAll(async () => {
  const built = await Bun.build({ entrypoints: [resolve(import.meta.dir, '../src/index.ts')], target: 'node' });
  writeFileSync(plugin, await built.outputs[0]!.text());
  mkdirSync(join(work, 'lib'));
  for (const [name, text] of Object.entries(support)) writeFileSync(join(work, name), text);
  writeFileSync(join(work, 'tsconfig.json'), JSON.stringify({
    compilerOptions: {
      target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler', strict: true, skipLibCheck: true, noEmit: true, types: [],
      paths: { faultline: [join(root, 'packages/faultline/src/index.ts')] },
    },
    include: ['**/*.ts'],
  }));
}, 30_000);
afterAll(() => rmSync(work, { recursive: true, force: true }));

test('suggestions do what they say', () => {
  const messages = lint(byIndex(Object.values(cases).map(({ before }) => before), 'before'));
  const results = Object.entries(cases).map(([name, { before }], i) => {
    const found = messages[`before${i}.ts`] ?? [];
    const after = found.flatMap(({ suggestions = [] }) => suggestions).map(({ desc, fix }) =>
      [desc, before.slice(0, fix.range[0]) + fix.text + before.slice(fix.range[1])] as const);
    return [name, { reports: found.length, after: Object.fromEntries(after) }];
  });
  expect(Object.fromEntries(results)).toEqual(
    Object.fromEntries(Object.entries(cases).map(([name, { after }]) => [name, { reports: 1, after }])),
  );
}, 30_000);

test('the code they leave compiles, and is not reported again', () => {
  const messages = lint(byIndex(Object.values(cases).flatMap(({ after }) => Object.values(after)), 'after'));
  expect(Object.values(messages).flat().map(({ message }) => message)).toEqual([]);
  expect(node(join(root, 'node_modules/@typescript/native/bin/tsc'), '-p', work).stdout).toBe('');
}, 30_000);

test('makes no suggestion when it could be wrong', () => {
  const messages = lint(byIndex(Object.values(without), 'without'));
  expect(Object.values(messages).map((found) => found.map(({ suggestions = [] }) => suggestions.length))).toEqual([[0], [0], [0]]);
}, 30_000);

test('Oxlint applies them with --fix-suggestions', () => {
  const fixed = Object.values(cases).map(({ before }) => before);
  const directory = join(work, 'oxlint');
  mkdirSync(join(directory, 'lib'), { recursive: true });
  for (const [name, text] of Object.entries({ ...support, ...byIndex(fixed, 'case') })) writeFileSync(join(directory, name), text);
  writeFileSync(join(directory, 'oxlintrc.json'), JSON.stringify({ jsPlugins: ['../plugin.mjs'], categories: { correctness: 'off' }, rules: RULES }));
  const { stdout, status } = node(join(root, 'node_modules/oxlint/bin/oxlint'), '-c', join(directory, 'oxlintrc.json'), '--fix-suggestions', directory);
  // Whether there is a summary depends on where it runs
  expect(stdout).not.toContain('faultline(');
  expect(status).toBe(0);
  const texts = fixed.map((_, i) => readFileSync(join(directory, `case${i}.ts`), 'utf8'));
  expect(texts).toEqual(Object.values(cases).map(({ after }) => Object.values(after)[0]!));
}, 30_000);
