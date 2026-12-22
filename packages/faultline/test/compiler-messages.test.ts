import { expect, setDefaultTimeout, test } from 'bun:test';

setDefaultTimeout(30_000);

const root = new URL('../../../', import.meta.url).pathname;
const fixture = `${root}test/fixtures/compiler-messages`;

test('the compiler explains common mistakes', async () => {
  const lines = (await Bun.file(`${fixture}/mistakes.ts`).text()).split('\n');
  const { stdout } = Bun.spawnSync(
    ['node', `${root}node_modules/@typescript/native/bin/tsc`, '-p', fixture, '--pretty', 'false'],
    { cwd: fixture },
  );

  // Every message starts with its position. The lines after it are indented.
  const messages = new Map<number, string>();
  for (const message of stdout.toString().split(/\n(?=\S)/)) {
    const line = Number(/^mistakes\.ts\((\d+),/.exec(message)?.[1]);
    messages.set(line, `${messages.get(line) ?? ''}${message}\n`);
  }

  const expected = lines.flatMap((text, i) => (text.startsWith('//! ') ? [{ line: i + 2, hint: text.slice(4) }] : []));
  expect(expected.length).toBeGreaterThan(0);
  expect([...messages.keys()].sort((a, b) => a - b)).toEqual(expected.map(({ line }) => line));
  expect(expected.filter(({ line, hint }) => !messages.get(line)!.trim().split('\n').at(-1)!.includes(hint))).toEqual([]);
});
