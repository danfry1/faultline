import { styleText } from 'node:util';
import type { Overview } from './analyze';

/** One thing that was true of an error and no longer is, or the reverse. */
export interface Change {
  readonly kind: 'added' | 'removed';
  readonly what: 'code' | 'status' | 'clients see' | 'can fail' | 'sent by' | 'handled by' | 'undeclared by' | 'ends in';
  readonly items: readonly string[];
}

export interface ErrorChange {
  readonly tag: string;
  /** `changed` if both versions have the error. */
  readonly kind: 'added' | 'removed' | 'changed';
  readonly changes: readonly Change[];
}

type Facts = ReadonlyMap<Change['what'], readonly string[]>;

/** Without the ` (file:line)` that tells functions of the same name apart. */
const bareName = (item: string): string => item.replace(/ \([^()]*\.[cm]?tsx?(:\d+)?\)$/, '');

/** What other code relies on. Functions are named with their file, but not where in it they are. */
function factsOf({ errors, functions }: Overview): Map<string, Facts> {
  const fileOf = new Map(functions.map((fn) => [fn.name, fn.file]));
  const inFile = (name: string, file = fileOf.get(name)): string => (file ? `${bareName(name)} (${file})` : name);
  return new Map(errors.map((error) => {
    const { tag, code, status, visible, exposed, sentBy, handledAt, undeclaredBy, endsIn } = error;
    const facts: [Change['what'], readonly (string | undefined)[]][] = [
      ['code', [code]],
      ['status', [status?.toString()]],
      ['clients see', visible ? ['the message', ...exposed] : []],
      ['can fail', functions.filter((fn) => fn.exported && fn.errors.includes(tag)).map((fn) => inFile(fn.name))],
      ['sent by', sentBy.map((name) => inFile(name))],
      ['handled by', handledAt.map((place) => (place.in ? inFile(place.in, place.file) : place.file))],
      ['undeclared by', undeclaredBy.map((name) => inFile(name))],
      ['ends in', endsIn.map((name) => inFile(name))],
    ];
    return [tag, new Map(facts.map(([what, items]) => [
      what, [...new Set(items.flatMap((item) => item ?? []))],
    ]))];
  }));
}

/** How the errors of a project differ between two versions of it. */
export function compare(before: Overview, after: Overview): ErrorChange[] {
  const [old, now] = [factsOf(before), factsOf(after)];
  // Names that need their file: the analysis found several functions that have them
  const shared = new Set([before, after].flatMap(({ functions }) => functions.map(({ name }) => name))
    .flatMap((name) => (bareName(name) === name ? [] : bareName(name))));
  const show = (item: string): string => (shared.has(bareName(item)) ? item : bareName(item));
  return [...new Set([...old.keys(), ...now.keys()])].sort().flatMap((tag): ErrorChange[] => {
    const [was, is] = [old.get(tag), now.get(tag)];
    const changes = [...(is ?? was ?? new Map<Change['what'], never>()).keys()].flatMap((what): Change[] => {
      const [gone, kept] = [was?.get(what) ?? [], is?.get(what) ?? []];
      const removed = gone.filter((item) => !kept.includes(item));
      const added = kept.filter((item) => {
        if (gone.includes(item)) return false;
        // Gone from one file and new in another: it moved
        const from = removed.findIndex((other) => bareName(other) === bareName(item));
        if (from >= 0) removed.splice(from, 1);
        return from < 0;
      });
      return [
        ...(removed.length > 0 ? [{ kind: 'removed', what, items: removed.map(show) } as const] : []),
        ...(added.length > 0 ? [{ kind: 'added', what, items: added.map(show) } as const] : []),
      ];
    });
    const kind = !was ? 'added' : !is ? 'removed' : 'changed';
    return kind === 'changed' && changes.length === 0 ? [] : [{ tag, kind, changes }];
  });
}

const SIGNS = { added: '+', removed: '-', changed: ' ' } as const;

/** Starts lines with `+` and `-`, so that a `diff` block on GitHub colors them. */
export function renderChanges(changes: readonly ErrorChange[], color = false): string {
  if (changes.length === 0) return 'No errors changed.';
  const line = (kind: ErrorChange['kind'], text: string): string => {
    const plain = `${SIGNS[kind]} ${text}`;
    return !color || kind === 'changed' ? plain : styleText(kind === 'added' ? 'green' : 'red', plain);
  };
  return changes
    .map((error) => [
      line(error.kind, error.tag),
      ...error.changes.map(({ kind, what, items }) => line(kind, `  ${what.padEnd(15)}${items.join(', ')}`)),
    ].join('\n'))
    .join('\n\n');
}
