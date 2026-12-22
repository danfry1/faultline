import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { styleText } from 'node:util';
import { COMBINED } from './analyze';
import type { ErrorEntry, FunctionEntry, Location, Overview } from './analyze';

/** The errors that someone may mean by a tag, a code from a log, or a part of either. The best match only, if there is one. */
export function findErrors(errors: readonly ErrorEntry[], wanted: string): ErrorEntry[] {
  const query = wanted.toLowerCase();
  const matching = (test: (text: string) => boolean): ErrorEntry[] =>
    errors.filter(({ tag, code }) => test(tag.toLowerCase()) || (code !== undefined && test(code.toLowerCase())));
  for (const test of [
    (text: string) => text === query,
    (text: string) => text.endsWith(`.${query}`),
    (text: string) => text.includes(query),
  ]) {
    const found = matching(test);
    if (found.length > 0) return found;
  }
  return [];
}

/** A function that has to do with the error, and what it does with it. */
interface Step {
  readonly name: string;
  readonly at: Location;
  readonly roles: readonly string[];
  /** The functions that get the error from this one. */
  readonly next: readonly string[];
}

/** The functions that an error goes through, by name. */
function stepsOf(error: ErrorEntry, functions: readonly FunctionEntry[]): Map<string, Step> {
  const steps = new Map<string, Step>();
  const names = (places: ErrorEntry['handledAt']): Set<string | undefined> => new Set(places.map((place) => place.in));
  const [creators, handlers] = [names(error.createdAt), names(error.handledAt)];
  const failing = new Set(functions.filter((fn) => fn.errors.includes(error.tag)).map((fn) => fn.name));
  const sources = new Set([...failing, ...error.undeclaredBy]);
  for (const fn of functions) {
    const isSource = failing.has(fn.name) && !creators.has(fn.name) && !fn.calls.some((name) => sources.has(name));
    const roles = [
      ...(isSource ? ['gets it from a response, or from code that does not declare it'] : []),
      ...(creators.has(fn.name) ? ['creates it'] : []),
      ...(handlers.has(fn.name) ? ['handles it'] : []),
      ...(error.sentBy.includes(fn.name) ? ['sends it to clients'] : []),
      ...(error.undeclaredBy.includes(fn.name) ? [creators.has(fn.name) ? 'does not declare it' : 'lets it through, and does not declare it'] : []),
      ...(error.endsIn.includes(fn.name) ? ['does not name it or pass it on'] : []),
    ];
    if (roles.length === 0 && !failing.has(fn.name)) continue;
    const next = sources.has(fn.name)
      ? functions.filter((caller) => caller !== fn && caller.calls.includes(fn.name)).map((caller) => caller.name)
      : [];
    steps.set(fn.name, { name: fn.name, at: { file: fn.file, line: fn.line }, roles, next });
  }
  return steps;
}

/** The steps as trees: each function, with the ones that get the error from it below. */
function renderPath(steps: ReadonlyMap<string, Step>, bold: (text: string) => string, dim: (text: string) => string): string[] {
  const shown = new Set<string>();
  const render = (step: Step, indent: string, branch: string): string[] => {
    const isRepeated = shown.has(step.name);
    shown.add(step.name);
    const next = isRepeated ? [] : step.next.flatMap((name) => steps.get(name) ?? []);
    const place = `${step.at.file}:${step.at.line}`;
    // Of functions with the same name, the file is part of it already
    const name = step.name.replace(/ \([^()]*\)$/, '');
    const roles = isRepeated ? ['see above'] : step.roles;
    return [
      `  ${indent}${branch}${bold(name)} ${dim(place)}${roles.length > 0 ? `  ${roles.join(', ')}` : ''}`,
      ...next.flatMap((child, i) => {
        const isLast = i === next.length - 1;
        return render(child, branch ? `${indent}${branch === '└ ' ? '  ' : '│ '}` : '', isLast ? '└ ' : '├ ');
      }),
    ];
  };

  const reached = new Set([...steps.values()].flatMap(({ next }) => next));
  const creates = ({ roles }: Step): number => Number(roles.includes('creates it'));
  const roots = [...steps.values()].filter(({ name }) => !reached.has(name)).sort((a, b) => creates(b) - creates(a));
  const lines = roots.flatMap((step) => render(step, '', ''));
  // Functions that call each other have no first one
  for (const step of steps.values()) if (!shown.has(step.name)) lines.push(...render(step, '', ''));
  return lines;
}

function whatClientsGet({ tag, status, visible, exposed, sentBy }: ErrorEntry): string {
  const response = tag === COMBINED
    ? 'Each error in it, as it is sent on its own, unless one of them is hidden. The status is the one they share, or else 400 or 500'
    : visible
    ? `HTTP ${status}, with ${['its code', 'the message', ...exposed.map((field) => `\`${field}\``)].join(', ')}`
    : `HTTP ${status !== undefined && status >= 500 && status < 600 ? status : 500}, and nothing about the error`;
  return sentBy.length > 0 ? response : `${response}, if it is sent to them. No function here does that`;
}

/** All there is to know about one error. `cwd` is where the overview was made, to quote the code. */
export function renderExplanation(error: ErrorEntry, { functions, boundaries, problems }: Overview, cwd: string, color = false): string {
  const style = (name: 'bold' | 'dim') => (text: string): string => (color ? styleText(name, text) : text);
  const [bold, dim] = [style('bold'), style('dim')];

  const files = new Map<string, string[]>();
  const quote = ({ file, line }: Location): string => {
    let lines = files.get(file);
    if (!lines) files.set(file, (lines = readFileSync(path.join(cwd, file), 'utf8').split(/\r?\n/)));
    const text = lines[line - 1]?.trim() ?? '';
    return `  ${dim(`${file}:${line}`)}\n    ${text.length > 100 ? `${text.slice(0, 100)}…` : text}`;
  };
  const section = (title: string, lines: readonly string[]): string[] => (lines.length > 0 ? ['', bold(title), ...lines] : []);

  const { tag, code, definedAt } = error;
  const mapped = boundaries.flatMap(({ name, mappings }) => mappings
    .filter(({ from, to }) => from === tag || to?.split(' | ').includes(tag))
    .map(({ from, to }) => `  ${name}: ${from} → ${to ?? '?'}`));
  return [
    `${bold(tag)}${code ? `  ${code}` : ''}`,
    dim(definedAt ? `Defined at ${definedAt.file}:${definedAt.line}` : 'Defined by faultline or a library'),
    ...section('Clients get', [`  ${whatClientsGet(error)}`]),
    ...section('Created', error.createdAt.length > 0 ? error.createdAt.map(quote) : [definedAt ? '  Nowhere in this project' : '  By faultline or a library']),
    ...section('Path, from where it starts to where it ends', renderPath(stepsOf(error, functions), bold, dim)),
    ...section('Handled by name', error.handledAt.length > 0 ? error.handledAt.map(quote) : ['  Nowhere in this project']),
    ...section('Mapped by a boundary', mapped),
    ...section('Problems', problems.filter(({ message }) => message.startsWith(`${tag} `)).map(({ message }) => `  ${message}`)),
  ].join('\n');
}
