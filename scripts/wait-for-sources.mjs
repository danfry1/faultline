import { setTimeout as sleep } from 'node:timers/promises';

/**
 * Makes the declaration build wait for each source file.
 *
 * rolldown-plugin-dts 0.9 waits at most 200 ms for a file that is only imported as a
 * type. On a slow machine the build then fails with "Could not load src/<file>.d.ts".
 *
 * This is a `.mjs` file because Node loads the tsdown configs directly.
 */
export function waitForSources(timeout = 60_000) {
  return {
    name: 'wait-for-sources',
    load: {
      order: /** @type {const} */ ('pre'),
      /**
       * @this {{ getModuleInfo(id: string): { code: string | null } | null }}
       * @param {string} id
       */
      async handler(id) {
        if (!id.endsWith('.d.ts') || id.includes('node_modules')) return null;
        const source = id.replace(/\.d\.ts$/, '.ts');
        const deadline = Date.now() + timeout;
        for (;;) {
          const info = this.getModuleInfo(source);
          // No information means that this declaration file has no source in the build.
          if (!info || info.code !== null || Date.now() > deadline) return null;
          await sleep(5);
        }
      },
    },
  };
}
