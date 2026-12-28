#!/usr/bin/env node

import { readFileSync, statSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { parseArgs } from 'node:util';

const USAGE = `Usage: faultline [path] [options]

Shows every error in the project: where it is created, which functions fail
with it, and where it is handled.

  faultline check [path]        Report problems, and exit with 1 if there are errors
  faultline diff [ref] [path]   Show how errors changed since the branch left ref,
                                such as main. Without it, since the last commit
  faultline explain <error> [path]
                                Show all about one error, by its tag or its code

Options:
  --html <file>   Write the overview as a page to open in a browser
  --json          Print it as JSON
  --version       Print the version of faultline
  --help          Show this
`;

const COMMANDS = ['check', 'diff', 'explain'] as const;
type Command = 'overview' | (typeof COMMANDS)[number];

function readArgs(): 'version' | { command: Command; ref: string; error: string; cwd: string; json: boolean; html: string | undefined } | undefined {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { html: { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } },
  });
  if (values.help) return undefined;
  if (values.version) return 'version';
  const [first] = positionals;
  const command = COMMANDS.find((name) => name === first) ?? 'overview';
  const rest = command === 'overview' ? positionals : positionals.slice(1);
  const ref = (command === 'diff' ? rest.shift() : undefined) ?? 'HEAD';
  const error = (command === 'explain' ? rest.shift() : undefined) ?? '';
  if (command === 'explain' && !error) throw new Error('Which error? For example: faultline explain User.NotFound');
  const [target = '.', extra] = rest;
  if (extra) throw new Error(`Unexpected argument: ${extra}`);
  const found = statSync(target, { throwIfNoEntry: false });
  if (!found) throw new Error(`There is no command or folder "${target}".`);
  if (!found.isDirectory()) throw new Error(`${target} is a file. Give the folder of a project instead.`);
  return { command, ref, error, cwd: path.resolve(target), json: values.json ?? false, html: values.html };
}

async function main(): Promise<void> {
  let args: ReturnType<typeof readArgs>;
  try {
    args = readArgs();
  } catch (error) {
    console.error(`${(error as Error).message}\n\n${USAGE}`);
    process.exitCode = 2;
    return;
  }
  if (!args) {
    console.log(USAGE);
    return;
  }

  if (args === 'version') {
    const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };
    console.log(version);
    return;
  }

  // Loads the TypeScript compiler, which `--help` does not need
  const { analyzeProject } = await import('./analyze');
  const { renderOverview, renderProblems } = await import('./render-text');
  const color = process.stdout.isTTY && !process.env.NO_COLOR;

  if (args.command === 'diff') {
    const { GitError, withBase } = await import('./base');
    const { compare, renderChanges } = await import('./diff');
    try {
      const changes = compare(withBase(args.cwd, args.ref, analyzeProject), analyzeProject(args.cwd));
      console.log(args.json ? JSON.stringify(changes, null, 2) : renderChanges(changes, color));
    } catch (error) {
      if (!(error instanceof GitError)) throw error;
      console.error(error.message);
      process.exitCode = 2;
    }
    return;
  }

  const overview = analyzeProject(args.cwd, { findTypeErrors: args.command === 'check' });
  if (args.command === 'check') {
    const { problems, errors } = overview;
    const isEmpty = !errors.some(({ definedAt }) => definedAt);
    console.log(
      args.json
        ? JSON.stringify(problems, null, 2)
        : isEmpty
          ? 'Nothing to check: no errors are defined with faultline yet. Run `faultline` to see where to start.'
          : renderProblems(problems, color),
    );
    if (problems.some(({ severity }) => severity === 'error')) process.exitCode = 1;
  } else if (args.command === 'explain') {
    const { findErrors, renderExplanation } = await import('./explain');
    const [error, ...others] = findErrors(overview.errors, args.error);
    if (!error || others.length > 0) {
      console.error(
        error
          ? `Several errors match "${args.error}":\n${[error, ...others].map(({ tag }) => `  ${tag}`).join('\n')}`
          : `No error matches "${args.error}". Run \`faultline\` to see them all.`,
      );
      process.exitCode = 2;
    } else {
      console.log(args.json ? JSON.stringify(error, null, 2) : renderExplanation(error, overview, args.cwd, color));
    }
  } else if (args.html) {
    const { renderPage } = await import('./render-html');
    writeFileSync(args.html, renderPage(overview, path.basename(args.cwd)));
    console.log(`Wrote ${args.html}`);
  } else {
    console.log(args.json ? JSON.stringify(overview, null, 2) : renderOverview(overview, color));
  }
}

await main();
