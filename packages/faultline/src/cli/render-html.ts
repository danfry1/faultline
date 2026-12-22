import type { ErrorEntry, FunctionEntry, Location, Overview } from './analyze';

const CSS = `
:root { color-scheme: light dark;
  --bg: light-dark(#f7f8f9, #0e1117); --panel: light-dark(#fff, #161b22); --raised: light-dark(#eef0f2, #242b35);
  --text: light-dark(#1b2128, #e6edf3); --muted: light-dark(#5b6570, #98a2ad); --line: light-dark(#d9dde1, #2b323b);
  --accent: light-dark(#087f64, #2dd4a8); --red: light-dark(#b93838, #ec8080); --amber: light-dark(#8a5a00, #e5a84b); }
* { box-sizing: border-box; margin: 0; }
body { display: grid; grid-template: auto 1fr / 300px 1fr; height: 100vh; background: var(--bg); color: var(--text);
  font: 14px/1.5 system-ui, sans-serif; }
header { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 20px; padding: 12px 20px;
  background: var(--panel); border-bottom: 1px solid var(--line); }
h1 { font-size: 16px; } h2 { font: 600 20px ui-monospace, monospace; overflow-wrap: anywhere; } h3 { font-size: 13px; margin: 28px 0 8px; }
a { color: inherit; text-decoration: none; } main a:hover { text-decoration: underline; }
a:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
header a { color: var(--muted); padding: 2px 0; border-bottom: 2px solid transparent; }
header a[aria-current] { color: var(--text); border-color: var(--accent); }
nav.list { overflow-y: auto; padding: 12px; border-right: 1px solid var(--line); }
input { width: 100%; padding: 7px 10px; margin-bottom: 10px; font: inherit; color: inherit; background: var(--panel);
  border: 1px solid var(--line); border-radius: 6px; }
nav.list h3 { margin: 14px 8px 4px; color: var(--muted); font-weight: 500; }
nav.list a { display: flex; justify-content: space-between; gap: 8px; padding: 4px 8px; border-radius: 6px;
  font: 13px/1.5 ui-monospace, monospace; overflow-wrap: anywhere; }
nav.list a:hover { background: var(--raised); } nav.list a[aria-current] { background: var(--raised); font-weight: 600; }
main { overflow: auto; padding: 24px 28px 60px; }
.muted { color: var(--muted); } .error { color: var(--red); } .warning { color: var(--amber); }
.facts { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 20px; margin-top: 6px; }
.flow { position: relative; display: flex; gap: 72px; width: max-content; padding: 4px; }
.flow svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; }
.flow path { fill: none; stroke: var(--muted); stroke-width: 1.5; }
.column { display: flex; flex-direction: column; justify-content: center; gap: 12px; }
.box { display: block; position: relative; min-width: 150px; max-width: 280px; padding: 8px 12px; background: var(--panel);
  border: 1px solid var(--line); border-radius: 8px; font: 13px/1.5 ui-monospace, monospace; overflow-wrap: anywhere; }
.box small { display: block; color: var(--muted); font: 12px/1.5 system-ui, sans-serif; }
.box.creates { border-color: var(--red); } .box.handles, .box.sends { border-color: var(--accent); }
.box.ends, .box.undeclared { border: 1px dashed var(--amber); }
ul { list-style: none; padding: 0; } li { padding: 3px 0; overflow-wrap: anywhere; } li > a, code { font: 13px ui-monospace, monospace; }
table { border-collapse: collapse; } td { padding: 4px 24px 4px 0; font: 13px ui-monospace, monospace; }
@media (max-width: 760px) { body { grid-template: auto auto 1fr / 1fr; height: auto; }
  nav.list { max-height: 34vh; border-right: 0; border-bottom: 1px solid var(--line); } main { padding: 20px 16px; } }
`;

/** Runs in the page, so it can use nothing from this module. */
function page({ errors, functions, boundaries, rawThrows, problems }: Overview): void {
  type Child = Node | string | false | undefined;
  const h = (tag: string, attributes: Record<string, string> = {}, ...children: Child[]): HTMLElement => {
    const element = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    element.append(...children.filter((child) => child !== false && child !== undefined));
    return element;
  };
  const link = (view: string, id: string, text = id): HTMLElement => h('a', { href: `#${view}/${encodeURIComponent(id)}` }, text);
  const at = ({ file, line }: Location): string => `${file}:${line}`;
  const list = (title: string, items: HTMLElement[]): Child[] =>
    items.length > 0 ? [h('h3', {}, title), h('ul', {}, ...items)] : [];
  const functionNamed = new Map(functions.map((fn) => [fn.name, fn]));
  const failing = functions.filter((fn) => fn.errors.length > 0 || errors.some((error) => error.undeclaredBy.includes(fn.name)));

  /** The functions an error goes through, from where it is created to where it is handled. */
  function flow(error: ErrorEntry): HTMLElement | undefined {
    interface Step { name: string; role: string; place: string; from: string[]; target: string | undefined }
    const steps = new Map<string, Step>();
    const add = (name: string, role: string, place: string): void => {
      const fn = functionNamed.get(name);
      const existing = steps.get(name);
      if (existing) existing.role ||= role;
      else {
        steps.set(name, {
          name, role, place, target: fn?.name,
          from: (fn?.calls ?? []).filter((callee) => functionNamed.get(callee)?.errors.includes(error.tag) || error.undeclaredBy.includes(callee)),
        });
      }
    };
    for (const place of error.createdAt) add(place.in ?? place.file, 'creates', at(place));
    for (const fn of functions) if (fn.errors.includes(error.tag)) add(fn.name, '', at(fn));
    for (const place of error.handledAt) add(place.in ?? place.file, 'handles', at(place));
    for (const [role, names] of [['sends', error.sentBy], ['undeclared', error.undeclaredBy], ['ends', error.endsIn]] as const) {
      for (const name of names) {
        const fn = functionNamed.get(name);
        if (fn) add(name, role, at(fn));
      }
    }
    if (steps.size === 0) return undefined;

    const depths = new Map<string, number>();
    const depthOf = (name: string, seen: readonly string[] = []): number => {
      const known = depths.get(name);
      if (known !== undefined) return known;
      const from = (steps.get(name)?.from ?? []).filter((callee) => steps.has(callee) && !seen.includes(callee) && callee !== name);
      const depth = from.length > 0 ? 1 + Math.max(...from.map((callee) => depthOf(callee, [...seen, name]))) : 0;
      if (seen.length === 0) depths.set(name, depth);
      return depth;
    };
    const columns: Step[][] = [];
    for (const step of steps.values()) (columns[depthOf(step.name)] ??= []).push(step);
    // Handled somewhere that no call leads to, such as a client on the other side of a network
    const loose = columns[0]?.filter((step) => step.role === 'handles') ?? [];
    if (loose.length > 0 && loose.length < (columns[0]?.length ?? 0)) {
      columns[0] = columns[0]?.filter((step) => step.role !== 'handles') ?? [];
      (columns[Math.max(1, columns.length - 1)] ??= []).push(...loose);
    }

    const boxes = new Map<string, HTMLElement>();
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('aria-hidden', 'true');
    const label: Record<string, string> = { creates: 'creates it', handles: 'handles it', sends: 'sends it to clients', ends: 'does not pass it on', undeclared: 'lets it through undeclared', '': 'passes it on' };
    const element = h('div', { class: 'flow' }, svg, ...columns.map((column) =>
      h('div', { class: 'column' }, ...column.map((step) => {
        const attributes = { class: `box ${step.role}`, ...(step.target ? { href: `#functions/${encodeURIComponent(step.target)}` } : {}) };
        const box = h(step.target ? 'a' : 'div', attributes, step.name, h('small', {}, `${label[step.role]} · ${step.place}`));
        boxes.set(step.name, box);
        return box;
      }))));
    requestAnimationFrame(() => {
      const origin = element.getBoundingClientRect();
      for (const step of steps.values()) {
        for (const callee of step.from) {
          const from = boxes.get(callee)?.getBoundingClientRect();
          const to = boxes.get(step.name)?.getBoundingClientRect();
          if (!from || !to || callee === step.name) continue;
          const [x1, y1, x2, y2] = [from.right - origin.left, from.top + from.height / 2 - origin.top, to.left - origin.left, to.top + to.height / 2 - origin.top];
          const middle = (x1 + x2) / 2;
          const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          path.setAttribute('d', `M${x1} ${y1} C${middle} ${y1} ${middle} ${y2} ${x2} ${y2} m-7 -4 l7 4 l-7 4`);
          svg.append(path);
        }
      }
    });
    return element;
  }

  function errorView(error: ErrorEntry): Child[] {
    const path = flow(error);
    return [
      h('h2', {}, error.tag),
      h('div', { class: 'facts muted' },
        error.status !== undefined && h('span', {}, `HTTP ${error.status}`),
        error.code !== undefined && h('code', {}, error.code),
        h('span', {}, error.definedAt ? at(error.definedAt) : 'defined by faultline or a library'),
        error.definedAt && h('span', {}, !error.visible ? 'Clients see only a 5xx status' : `Clients see ${['the message', ...error.exposed].join(', ')}`),
      ),
      ...problems.filter((p) => p.message.startsWith(`${error.tag} `)).map((p) => h('p', { class: p.severity }, p.message)),
      h('h3', {}, 'Path through the code'),
      path ?? h('p', { class: 'muted' }, 'No function in this project creates, passes on or handles it.'),
      ...list('Created at', error.createdAt.map((place) => h('li', {}, h('code', {}, at(place)), place.in && place.in !== place.file ? ` in ${place.in}` : ''))),
      ...list('Handled by name at', error.handledAt.map((place) => h('li', {}, h('code', {}, at(place)), place.in && place.in !== place.file ? ` in ${place.in}` : ''))),
      ...list('Mapped by', boundaries.flatMap((boundary) => boundary.mappings
        .filter(({ from, to }) => from === error.tag || to?.split(' | ').includes(error.tag))
        .map(({ from, to }) => h('li', {}, link('boundaries', boundary.name), `: ${from} → ${to ?? '?'}`)))),
    ];
  }

  function functionView(fn: FunctionEntry): Child[] {
    const names = (items: readonly string[]): HTMLElement[] => items.map((name) => h('li', {}, link('functions', name)));
    return [
      h('h2', {}, fn.name),
      h('div', { class: 'facts muted' }, h('code', {}, at(fn)), h('span', {}, fn.exported ? 'Exported' : 'Not exported')),
      ...(fn.errors.length > 0
        ? list('Can fail with', fn.errors.map((tag) => h('li', {}, errors.some((e) => e.tag === tag) ? link('errors', tag) : 'any error')))
        : []),
      ...list('Throws without declaring', errors.filter((e) => e.undeclaredBy.includes(fn.name)).map((e) => h('li', {}, link('errors', e.tag)))),
      ...(failing.includes(fn) ? [] : [h('p', { class: 'muted' }, 'Handles the errors of what it calls.')]),
      ...list('Calls', names(fn.calls)),
      ...list('Called by', names(functions.filter((other) => other.calls.includes(fn.name)).map((other) => other.name))),
    ];
  }

  const views: Record<string, { ids: string[]; show(id: string): Child[] | undefined }> = {
    errors: {
      ids: errors.map((error) => error.tag),
      show: (id) => { const error = errors.find((e) => e.tag === id); return error && errorView(error); },
    },
    functions: {
      ids: failing.map((fn) => fn.name),
      show: (id) => { const fn = functionNamed.get(id); return fn && functionView(fn); },
    },
    boundaries: {
      ids: boundaries.map((boundary) => boundary.name),
      show: (id) => {
        const boundary = boundaries.find((b) => b.name === id);
        return boundary && [
          h('h2', {}, boundary.name), h('div', { class: 'facts muted' }, h('code', {}, at(boundary))), h('h3', {}, 'Mappings'),
          h('table', {}, ...boundary.mappings.map(({ from, to }) => h('tr', {}, h('td', {}, link('errors', from)), h('td', {}, `→ ${to ?? '?'}`)))),
        ];
      },
    },
    untyped: {
      ids: [],
      show: () => [h('h2', {}, 'Thrown without a type'), rawThrows.length === 0
        ? h('p', { class: 'muted' }, 'None found.')
        : h('ul', {}, ...rawThrows.map((raw) => h('li', {}, h('code', {}, at(raw)), ` ${raw.type}${raw.in && raw.in !== raw.file ? ` in ${raw.in}` : ''}`)))],
    },
    problems: {
      ids: [],
      show: () => [h('h2', {}, 'Problems'), problems.length === 0
        ? h('p', { class: 'muted' }, 'None found.')
        : h('ul', {}, ...problems.map((p) => h('li', {}, h('code', {}, at(p)), ' ', h('span', { class: p.severity }, p.message))))],
    },
  };

  const [tabs, nav, main] = ['.tabs', 'nav.list', 'main'].map((selector) => document.querySelector(selector)) as [Element, Element, Element];
  const search = h('input', { type: 'search', placeholder: 'Search', 'aria-label': 'Search' }) as HTMLInputElement;
  const entries = h('div');
  nav.append(search, entries);
  const count: Record<string, number> = { errors: errors.length, functions: failing.length, boundaries: boundaries.length, untyped: rawThrows.length, problems: problems.length };

  function show(): void {
    const [name = '', encoded = ''] = location.hash.slice(1).split('/');
    const key = name in views ? name : errors.length > 0 ? 'errors' : 'untyped';
    const view = views[key];
    if (!view) return;
    const id = decodeURIComponent(encoded) || (view.ids[0] ?? '');
    tabs.replaceChildren(...Object.keys(views).map((tab) =>
      h('a', { href: `#${tab}`, ...(tab === key ? { 'aria-current': 'page' } : {}) }, `${tab[0]?.toUpperCase()}${tab.slice(1)} ${count[tab]}`)));

    const wanted = search.value.toLowerCase();
    const groups = new Map<string, HTMLElement[]>();
    for (const item of view.ids) {
      if (!item.toLowerCase().includes(wanted)) continue;
      const dot = key === 'errors' ? item.indexOf('.') : -1;
      const group = item.slice(0, Math.max(dot, 0));
      const anchor = link(key, item, item.slice(dot + 1));
      if (item === id) anchor.setAttribute('aria-current', 'page');
      const status = key === 'errors' ? errors.find((e) => e.tag === item)?.status : undefined;
      if (status !== undefined) anchor.append(h('span', { class: 'muted' }, String(status)));
      groups.set(group, [...(groups.get(group) ?? []), anchor]);
    }
    entries.replaceChildren(...[...groups].flatMap(([group, anchors]) => (group ? [h('h3', {}, group), ...anchors] : anchors)));
    main.replaceChildren(...(view.show(id) ?? [h('p', { class: 'muted' }, 'Nothing here.')]).filter((child) => child !== false && child !== undefined));
    main.scrollTop = 0;
  }
  search.addEventListener('input', show);
  addEventListener('hashchange', show);
  show();
}

const escapeHtml = (text: string): string => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** The overview as one file: a page with its data, styles and script inside. */
export function renderPage(overview: Overview, project: string): string {
  // `<` could end the script element from inside a string
  const data = JSON.stringify(overview).replaceAll('<', '\\u003c');
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>${escapeHtml(project)} errors</title>
<style>${CSS}</style>
<header><h1>${escapeHtml(project)}</h1><nav class="tabs" aria-label="Views" style="display:contents"></nav></header>
<nav class="list" aria-label="Entries"></nav>
<main></main>
<script>(${page.toString()})(${data})</script>
</html>
`;
}
