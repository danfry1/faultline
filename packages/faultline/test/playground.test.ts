import { expect, test } from 'bun:test';
import { resolve } from 'node:path';

const root = resolve(import.meta.dir, '../../..');

test('the playground runs, and keeps the server’s data on the server', () => {
  // Its own tsconfig finds faultline on npm; the root one finds the source
  const { stdout, stderr } = Bun.spawnSync(
    [process.execPath, `--tsconfig-override=${root}/tsconfig.json`, `${root}/playground/src/index.ts`],
  );
  expect(stderr.toString()).toBe('');

  const output = stdout.toString();
  expect(output.match(/form shows: .+/g)).toEqual([
    'form shows: Welcome, grace@example.com!',
    'form shows: email: ada@example.com has an account. Log in instead?',
    'form shows: email: Enter a valid email',
    'form shows: password: Use 8 characters or more',
    'form shows: Something went wrong. Try again.',
  ]);
  const responses = output.match(/response: .+/g)?.join('\n');
  expect(responses).not.toContain('u_1');
  expect(responses).not.toContain('ECONNREFUSED');
});
