/**
 * Fails when the built library gets too big, or too much work for the type checker.
 *
 *   bun run build && bun run limits
 *
 * Limits sit about 10% above the measured values. If a change is worth its cost, raise the
 * limit in the same pull request so the cost is visible in review.
 */
import { rm } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import ts from 'typescript';

const LIMITS = {
  'everything': 8_400,
  'throw and catch': 3_600,
  'browser client': 4_650,
  'type instantiations': 543_000,
};

const root = new URL('../', import.meta.url).pathname;
const dist = `${root}packages/faultline/dist/index`;
const work = `${root}node_modules/.cache/faultline-limits/`;

if (!(await Bun.file(`${dist}.js`).exists()) || !(await Bun.file(`${dist}.d.ts`).exists())) {
  console.error('packages/faultline/dist is missing. Run `bun run build` first.');
  process.exit(1);
}

/** Bytes a browser downloads for an app that uses only these exports: minified, tree-shaken, gzipped. */
async function bundleSize(exports: string): Promise<number> {
  const entry = `${work}entry.ts`;
  await Bun.write(entry, `export ${exports} from '${dist}.js';`);
  const build = await Bun.build({ entrypoints: [entry], minify: true, target: 'browser' });
  if (!build.success) throw new AggregateError(build.logs, 'Bundling failed');
  return gzipSync(await build.outputs[0]!.arrayBuffer()).length;
}

/**
 * Types TypeScript instantiates for an app of 100 modules with 8 errors each. Unlike elapsed
 * time, the count is the same on every machine.
 */
async function typeInstantiations(): Promise<number> {
  const errors = Array.from({ length: 8 }, (_, i) => i);
  const modules = Array.from({ length: 100 }, (_, m) => `
const Errors${m} = defineErrors('M${m}', {
${errors.map((e) => `  E${e}: { status: 400, message: (d: { id: string; n${e}: number }) => d.id, expose: { id: 'string' } },`).join('\n')}
});
function step${m}(n: number) {
${errors.map((e) => `  if (n === ${e}) return err(Errors${m}.E${e}({ id: 'x', n${e}: 1 }));`).join('\n')}
  return ok({ v${m}: 1 });
}
export const steps${m} = gen(function* () {
  const a = yield* step${m}(0);
  const b = yield* step${Math.max(0, m - 1)}(0);
  return { a, b };
});
export const chained${m} = steps${m}.map((v) => v.a).andThen((v) => ok(v)).catchTag('M${m}.E0', () => ok(1));
export const matched${m} = steps${m}.match({ ok: (v) => v.a.v${m}, _: (e) => e._tag.length });
export const caught${m} = throws([Errors${m}.E0, Errors${m}.E1], async () => 1)().catch((e) => isErrorTag(e, Errors${m}.E0));
export const received${m} = fromProblemDetails({}, Errors${m});
`);
  const file = `${work}app.ts`;
  await Bun.write(file, `import { defineErrors, err, fromProblemDetails, gen, isErrorTag, ok, throws } from '${dist}.js';\n${modules.join('')}`);

  const program = ts.createProgram([file], {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
    types: [],
  });
  // An app that does not compile would be cheap to check, and prove nothing
  const [problem] = ts.getPreEmitDiagnostics(program);
  if (problem) throw new Error(ts.flattenDiagnosticMessageText(problem.messageText, '\n'));
  return program.getInstantiationCount();
}

const measured: Record<keyof typeof LIMITS, number> = {
  'everything': await bundleSize('*'),
  'throw and catch': await bundleSize('{ defineErrors, isErrorTag, narrowError, throws }'),
  'browser client': await bundleSize('{ defineErrors, err, flattenErrors, fromProblemDetails, isErr, ok }'),
  'type instantiations': await typeInstantiations(),
};
await rm(work, { recursive: true, force: true });

let failed = false;
for (const [name, limit] of Object.entries(LIMITS)) {
  const value = measured[name as keyof typeof LIMITS];
  const over = value > limit;
  failed ||= over;
  console.log(`${over ? 'OVER' : 'ok  '}  ${name.padEnd(20)} ${value.toLocaleString('en')} of ${limit.toLocaleString('en')}${name === 'type instantiations' ? '' : ' bytes'}`);
}
if (failed) {
  console.error('\nOver a limit in scripts/check-limits.ts. Reduce the cost, or raise the limit in this change.');
  process.exit(1);
}
