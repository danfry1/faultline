import { styleText } from 'node:util';
import { ANY_ERROR, type ErrorEntry, type FunctionEntry, type Overview, type Place, type RawThrow } from './analyze';

type Style = (text: string) => string;

const plain: Style = (text) => text;

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

const unique = <T>(items: Iterable<T>): T[] => [...new Set(items)];

/** Without the file that tells functions of the same name apart, as the place has it. */
const showPlace = (place: Place): string =>
  `${place.in && place.in !== place.file ? `${place.in.replace(/ \([^)]*\)$/, '')} ` : ''}(${place.file}:${place.line})`;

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

const START = 'https://danfry1.github.io/faultline/docs/getting-started.html';

type Row = readonly [label: string, items: readonly string[]];

const LABEL_WIDTH = 12;
const LINE_WIDTH = 100;

function rowsOf(error: ErrorEntry, functions: readonly FunctionEntry[]): Row[] {
  const creators = new Set(error.createdAt.map((place) => place.in));
  const reached = pathOf(error.tag, functions).filter((fn) => !creators.has(fn.name)).map((fn) => fn.name);
  return [
    ['created', unique(error.createdAt.map(showPlace))],
    ['reaches', reached],
    ['handled', unique(error.handledAt.map(showPlace))],
    ['sent by', error.sentBy],
    ['undeclared', error.undeclaredBy],
    ['ends in', error.endsIn],
  ];
}

/** One line, or one per item if they do not fit. */
function renderRow([label, items]: Row, dim: Style): string[] {
  if (items.length === 0) return [];
  const line = items.join(', ');
  const lines = line.length + LABEL_WIDTH + 4 <= LINE_WIDTH ? [line] : items;
  return lines.map((text, index) => `    ${dim((index === 0 ? label : '').padEnd(LABEL_WIDTH))}${text}`);
}

/** Where errors end up, as opposed to the path that one takes there. */
const DESTINATIONS = new Set(['handled', 'sent by', 'undeclared', 'ends in']);

/** The errors of a namespace. Destinations that all of them have are shown once. */
function renderErrors(errors: readonly ErrorEntry[], functions: readonly FunctionEntry[], bold: Style, dim: Style): string[] {
  const rows = errors.map((error) => rowsOf(error, functions));
  const shared = (rows[0] ?? []).map(([label, items], index): Row => [
    label,
    errors.length > 2 && DESTINATIONS.has(label)
      ? items.filter((item) => rows.every((others) => others[index]?.[1].includes(item)))
      : [],
  ]);
  const sharedLines = shared.flatMap((row) => renderRow(row, dim));

  return [
    ...(sharedLines.length > 0 ? [`  ${dim('All of them')}`, ...sharedLines] : []),
    ...errors.flatMap((error, index) => [
      `  ${bold(error.tag.slice(error.tag.indexOf('.') + 1))}${error.status === undefined ? '' : `  ${error.status}`}${seenByClients(error, dim)}`,
      ...(rows[index] ?? []).flatMap(([label, items], row) =>
        renderRow([label, items.filter((item) => !shared[row]?.[1].includes(item))], dim)),
    ]),
  ];
}

function seenByClients({ visible, exposed, status = 0 }: ErrorEntry, dim: Style): string {
  // That clients see the message goes without saying for a 4xx
  const seen = exposed.length > 0 ? exposed.join(', ') : visible && status >= 500 ? 'the message' : undefined;
  return seen ? `  ${dim(`clients see ${seen}`)}` : '';
}

/** `throw new …` by class and file, with the lines. */
function renderRawThrows(rawThrows: readonly RawThrow[], bold: Style, dim: Style): string[] {
  return unique(rawThrows.map(({ type }) => type)).flatMap((type) => {
    const throws = rawThrows.filter((raw) => raw.type === type);
    return [
      `  ${bold(type)}  ${dim(count(throws.length, 'throw'))}`,
      ...unique(throws.map(({ file }) => file)).map((file) =>
        `    ${file}:${throws.filter((raw) => raw.file === file).map(({ line }) => line).join(', ')}`),
    ];
  });
}

/** The overview for a terminal. */
export function renderOverview({ errors, functions: all, boundaries, rawThrows, problems }: Overview, color = false): string {
  const bold: Style = color ? (text) => styleText('bold', text) : plain;
  const dim: Style = color ? (text) => styleText('dim', text) : plain;
  const own = errors.filter((error) => error.definedAt);
  const functions = all.filter((fn) => fn.errors.length > 0);
  const undeclared = new Set(errors.flatMap((error) => error.undeclaredBy));
  const failing = all.filter((fn) => fn.errors.length > 0 || undeclared.has(fn.name));

  if (own.length === 0 && failing.length === 0 && rawThrows.length === 0) {
    return `No errors are defined with faultline here yet, and nothing throws one.\nStart with \`defineErrors\`: ${START}`;
  }

  const lines = [
    [
      count(own.length, 'error'),
      `${count(failing.length, 'function')} that can fail`,
      count(boundaries.length, 'boundary', 'boundaries'),
      ...(rawThrows.length > 0 ? [count(rawThrows.length, 'untyped throw')] : []),
      count(problems.length, 'problem'),
    ].join(' · '),
  ];

  for (const namespace of unique(own.map(({ tag }) => namespaceOf(tag)))) {
    const members = own.filter(({ tag }) => namespaceOf(tag) === namespace);
    const files = unique(members.flatMap((error) => error.definedAt?.file ?? []));
    lines.push('', `${bold(namespace)} ${dim(files.join(', '))}`);
    lines.push(...renderErrors(members, functions, bold, dim));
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

  if (rawThrows.length > 0) {
    lines.push('', bold(own.length > 0 ? 'Thrown without a type' : 'Thrown without a type: a place to start'));
    lines.push(...renderRawThrows(rawThrows, bold, dim));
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
