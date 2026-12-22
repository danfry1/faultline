import { styleText } from 'node:util';
import { ANY_ERROR, type ErrorEntry, type FunctionEntry, type Overview, type Place } from './analyze';

type Style = (text: string) => string;

const plain: Style = (text) => text;

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

const unique = <T>(items: Iterable<T>): T[] => [...new Set(items)];

const showPlace = (place: Place): string => `${place.in ? `${place.in} ` : ''}(${place.file}:${place.line})`;

/** The functions that fail with an error, each after the ones it gets the error from. */
export function pathOf(tag: string, functions: readonly FunctionEntry[]): FunctionEntry[] {
  const failing = new Map(functions.filter((fn) => fn.errors.includes(tag)).map((fn) => [fn.name, fn]));
  const ordered = new Set<FunctionEntry>();
  const visiting = new Set<string>();
  const visit = (fn: FunctionEntry): void => {
    if (visiting.has(fn.name)) return;
    visiting.add(fn.name);
    for (const callee of fn.calls) {
      const source = failing.get(callee);
      if (source) visit(source);
    }
    ordered.add(fn);
  };
  for (const fn of failing.values()) visit(fn);
  return [...ordered];
}

function renderError(error: ErrorEntry, functions: readonly FunctionEntry[], bold: Style, dim: Style): string[] {
  const name = error.tag.slice(error.tag.indexOf('.') + 1);
  const exposed = error.exposed.length > 0 ? `  ${dim(`clients see ${error.exposed.join(', ')}`)}` : '';
  const status = error.status === undefined ? '' : `  ${error.status}`;
  const lines = [`  ${bold(name)}${status}${exposed}`];
  const row = (label: string, items: readonly string[]): void => {
    if (items.length > 0) lines.push(`    ${dim(label.padEnd(9))}${items.join(', ')}`);
  };

  const created = unique(error.createdAt.map(showPlace));
  const creators = new Set(error.createdAt.map((place) => place.in));
  row('created', created);
  row('reaches', pathOf(error.tag, functions).filter((fn) => !creators.has(fn.name)).map((fn) => fn.name));
  const handled = unique(error.handledAt.map(showPlace));
  row('handled', handled);
  row('ends in', error.endsIn);
  return lines;
}

/** The overview for a terminal. */
export function renderOverview({ errors, functions: all, boundaries, problems }: Overview, color = false): string {
  const bold: Style = color ? (text) => styleText('bold', text) : plain;
  const dim: Style = color ? (text) => styleText('dim', text) : plain;
  const own = errors.filter((error) => error.definedAt);
  const functions = all.filter((fn) => fn.errors.length > 0);

  const lines = [
    [
      count(own.length, 'error'),
      `${count(functions.length, 'function')} that can fail`,
      count(boundaries.length, 'boundary', 'boundaries'),
      count(problems.length, 'problem'),
    ].join(' · '),
  ];

  for (const namespace of unique(own.map(({ tag }) => namespaceOf(tag)))) {
    const members = own.filter(({ tag }) => namespaceOf(tag) === namespace);
    const files = unique(members.flatMap((error) => error.definedAt?.file ?? []));
    lines.push('', `${bold(namespace)} ${dim(files.join(', '))}`);
    for (const error of members) lines.push(...renderError(error, functions, bold, dim));
  }

  const system = errors.filter((error) => !error.definedAt);
  if (system.length > 0) {
    lines.push('', `${bold('Defined by faultline or a library')}`);
    for (const error of system) {
      const handled = unique(error.handledAt.map(showPlace));
      lines.push(`  ${error.tag}${handled.length > 0 ? `  ${dim('handled')} ${handled.join(', ')}` : ''}`);
    }
  }

  const untyped = functions.filter((fn) => fn.errors.includes(ANY_ERROR));
  if (untyped.length > 0) {
    lines.push('', bold('Can fail with any error'));
    for (const fn of untyped) lines.push(`  ${showPlace({ in: fn.name, file: fn.file, line: fn.line })}`);
  }

  if (boundaries.length > 0) {
    lines.push('', bold('Boundaries'));
    for (const boundary of boundaries) {
      lines.push(`  ${bold(boundary.name)} ${dim(`${boundary.file}:${boundary.line}`)}`);
      for (const { from, to } of boundary.mappings) lines.push(`    ${from} → ${to ?? '?'}`);
    }
  }

  if (problems.length > 0) lines.push('', renderProblems(problems, color));
  return lines.join('\n');
}

const namespaceOf = (tag: string): string => (tag.includes('.') ? tag.slice(0, tag.indexOf('.')) : tag);

/** One line per problem, in the form that editors and CI turn into links. */
export function renderProblems(problems: Overview['problems'], color = false): string {
  if (problems.length === 0) return 'No problems found.';
  return problems
    .map(({ severity, code, message, file, line }) => {
      const label = color ? styleText(severity === 'error' ? 'red' : 'yellow', severity) : severity;
      return `${file}:${line}: ${label}: ${message} [${code}]`;
    })
    .join('\n');
}
