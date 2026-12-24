import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import faultline from '../../src/index';
import type { RuleExpectation } from './types';

const TORTURE_ROOT = resolve(__dirname);

function listCategories(): string[] {
  return readdirSync(TORTURE_ROOT).filter((entry) => {
    if (entry.startsWith('.')) return false;
    const full = join(TORTURE_ROOT, entry);
    return statSync(full).isDirectory();
  });
}

async function loadExpectations(category: string): Promise<RuleExpectation[]> {
  const mod = await import(join(TORTURE_ROOT, category, 'expected.ts'));
  return mod.expected as RuleExpectation[];
}

interface Report {
  readonly rule: string;
  readonly line: number;
  readonly message: string;
}

const RULES = {
  'faultline/no-raw-throw': ['warn', { allowAppErrors: true }],
  'faultline/no-leaked-error': 'error',
  'faultline/no-unused-result': 'error',
  'faultline/throw-type-mismatch': 'error',
  'faultline/uncovered-catch': 'error',
  'faultline/uncovered-switch': 'error',
} as const;

/** The start of each message, which tells apart the messages of one rule. */
function messagePattern(rule: string, messageId: string): RegExp {
  const { messages } = faultline.rules[rule as keyof typeof faultline.rules].meta;
  const template = (messages as Record<string, string>)[messageId];
  if (!template) throw new Error(`${rule} has no message ${messageId}`);
  const source = template
    .split(/\{\{\w+\}\}/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('[\\s\\S]*');
  return new RegExp(`^${source}$`);
}

const work = mkdtempSync(join(tmpdir(), 'faultline-torture-'));
const reports = { ESLint: new Map<string, Report[]>(), Oxlint: new Map<string, Report[]>() };

function add(linter: keyof typeof reports, fileName: string, report: Report): void {
  const category = fileName.split('/').at(-2) ?? '';
  reports[linter].set(category, [...(reports[linter].get(category) ?? []), report]);
}

function run(args: string[]): string {
  const { stdout, stderr } = spawnSync('node', args, { cwd: TORTURE_ROOT, encoding: 'utf8', maxBuffer: 1 << 26 });
  if (!stdout.startsWith('{') && !stdout.startsWith('[')) throw new Error(`${args[0]} failed: ${stdout}${stderr}`);
  return stdout;
}

const input = (category: string): string => join(TORTURE_ROOT, category, 'input.ts');

beforeAll(async () => {
  // Both linters run in Node, so they need the plugin as a file that Node can load
  const built = await Bun.build({ entrypoints: [resolve(TORTURE_ROOT, '../../src/index.ts')], target: 'node' });
  const [output] = built.outputs;
  if (!output) throw new Error('The plugin did not build');
  const plugin = join(work, 'plugin.mjs');
  writeFileSync(plugin, await output.text());

  const config = join(work, 'oxlintrc.json');
  writeFileSync(config, JSON.stringify({ jsPlugins: ['./plugin.mjs'], categories: { correctness: 'off' }, rules: RULES }));
  const oxlint = JSON.parse(
    run([resolve(TORTURE_ROOT, '../../../../node_modules/oxlint/bin/oxlint'), '-c', config, '--format=json', TORTURE_ROOT]),
  ) as { diagnostics: { code?: string; message: string; filename: string; labels: { span: { line: number } }[] }[] };
  for (const { code = '', message, filename, labels } of oxlint.diagnostics) {
    add('Oxlint', filename, { rule: /\((.+)\)/.exec(code)?.[1] ?? code, line: labels[0]?.span.line ?? 0, message });
  }

  const eslint = JSON.parse(
    run([join(TORTURE_ROOT, 'eslint.mjs'), plugin, JSON.stringify(RULES), ...listCategories().map(input)]),
  ) as { filePath: string; messages: { ruleId: string | null; line: number; message: string }[] }[];
  for (const { filePath, messages } of eslint) {
    for (const { ruleId, line, message } of messages) {
      add('ESLint', filePath, { rule: ruleId?.replace(/^faultline\//, '') ?? '', line, message });
    }
  }
}, 30_000);

afterAll(() => rmSync(work, { recursive: true, force: true }));

describe.each(['Oxlint', 'ESLint'] as const)('torture fixtures: %s', (linter) => {
  for (const category of listCategories()) {
    test(category, async () => {
      const found = reports[linter].get(category) ?? [];
      const expectations = await loadExpectations(category);
      const matches = (report: Report, expected: RuleExpectation): boolean =>
        report.rule === expected.rule &&
        report.line === expected.line &&
        (!expected.messageId || messagePattern(expected.rule, expected.messageId).test(report.message));

      const problems = [
        ...expectations
          .filter((expected) => !expected.shouldNotReport && !found.some((report) => matches(report, expected)))
          .map((e) => `missing: ${e.rule} at line ${e.line} (${e.messageId})${e.note ? `: ${e.note}` : ''}`),
        ...found
          .filter((report) => !expectations.some((e) => !e.shouldNotReport && matches(report, e)))
          .map((r) => `unexpected: ${r.rule} at line ${r.line}: ${r.message}`),
      ];
      expect(problems).toEqual([]);
    });
  }
});

test('the recommended preset checks attempt, but not catch blocks', async () => {
  const { rules } = faultline.configs.recommended;
  const linted = JSON.parse(
    run([join(TORTURE_ROOT, 'eslint.mjs'), join(work, 'plugin.mjs'), JSON.stringify(rules), input('attempts'), input('catch-coverage')]),
  ) as { messages: { ruleId: string | null; line: number }[] }[];
  const lines = linted.map(({ messages }) => messages.filter(({ ruleId }) => ruleId === 'faultline/uncovered-catch').map(({ line }) => line));
  const expected = await loadExpectations('attempts');
  expect(lines).toEqual([expected.filter((e) => e.messageId === 'hiddenError').map(({ line }) => line), []]);
});
