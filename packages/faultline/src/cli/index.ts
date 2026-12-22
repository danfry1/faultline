#!/usr/bin/env node

import { writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { parseArgs } from 'node:util';

const USAGE = `Usage: faultline [path] [options]

Shows every error in the project: where it is created, which functions fail
with it, and where it is handled.

  faultline check [path]        Report problems, and exit with 1 if there are errors
  faultline diff [ref] [path]   Show how errors changed since the branch left ref,
                                such as main. Without it, since the last commit

Options:
  --html <file>   Write the overview as a page to open in a browser
  --json          Print it as JSON
  --help          Show this
`;

type Command = 'overview' | 'check' | 'diff';

function readArgs(): { command: Command; ref: string; cwd: string; json: boolean; html: string | undefined } | undefined {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { html: { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } },
  });
  if (values.help) return undefined;
  const [first] = positionals;
  const command = first === 'check' || first === 'diff' ? first : 'overview';
  const rest = command === 'overview' ? positionals : positionals.slice(1);
  const ref = (command === 'diff' ? rest.shift() : undefined) ?? 'HEAD';
  const [target = '.', extra] = rest;
  if (extra) throw new Error(`Unexpected argument: ${extra}`);
  return { command, ref, cwd: path.resolve(target), json: values.json ?? false, html: values.html };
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

  const overview = analyzeProject(args.cwd);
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
  } else if (args.html) {
    const { renderPage } = await import('./render-html');
    writeFileSync(args.html, renderPage(overview, path.basename(args.cwd)));
    console.log(`Wrote ${args.html}`);
  } else {
    console.log(args.json ? JSON.stringify(overview, null, 2) : renderOverview(overview, color));
  }
}

await main();
