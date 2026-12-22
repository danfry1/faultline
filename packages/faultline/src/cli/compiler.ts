import { createRequire } from 'node:module';
import * as path from 'node:path';

type Sync = typeof import('@typescript/native/sync');
type Ast = typeof import('@typescript/native/ast');

/**
 * TypeScript 7 is `typescript`, or `@typescript/native` in a project that keeps
 * an older `typescript` for tools that do not support 7 yet.
 */
const PACKAGES = ['typescript', '@typescript/native'];

function loadCompiler(): Sync & Ast {
  // The project's compiler, then one installed next to faultline
  for (const from of [path.join(process.cwd(), 'package.json'), import.meta.url]) {
    const load = createRequire(from);
    for (const name of PACKAGES) {
      try {
        return { ...(load(`${name}/ast`) as Ast), ...(load(`${name}/sync`) as Sync) };
      } catch (error) {
        const { code } = error as { code?: unknown };
        // Not installed, or a version without this API
        if (code !== 'MODULE_NOT_FOUND' && code !== 'ERR_PACKAGE_PATH_NOT_EXPORTED') throw error;
      }
    }
  }
  console.error(
    [
      'The faultline command needs TypeScript 7.1 or later. Install it with one of:',
      '',
      '  npm install -D typescript@7',
      '  npm install -D @typescript/native@npm:typescript@7   (to keep an older `typescript` for other tools)',
      '',
    ].join('\n'),
  );
  process.exit(1);
}

export const ts = loadCompiler();
