/**
 * Turns docs/*.md into website/docs/*.html. Fails on a dead link or anchor, on this site or
 * between pages.
 *
 *   bun run site
 *
 * Supports the Markdown the docs use: headings, paragraphs, flat lists, tables, quotes and
 * fenced code, with bold, italics, code and links inline.
 */
import { mkdir, readdir, rm } from 'node:fs/promises';

const root = new URL('../', import.meta.url).pathname;
const REPO = 'https://github.com/danfry1/faultline';

const NAV: Record<string, string[]> = {
  Start: ['getting-started', 'migrating-from-try-catch', 'migrating-from-neverthrow'],
  'Handle errors': ['throw-and-catch', 'results', 'testing'],
  'Find mistakes': ['linting', 'command-line'],
  'Across layers': ['server-and-client', 'openapi', 'transactions', 'boundaries', 'logging'],
  'Without a server': ['tools-workers-and-libraries'],
  Reference: ['api', 'comparison'],
};

interface Heading { level: number; id: string; html: string }
interface Page { name: string; title: string; description: string; body: string; headings: Heading[] }

const escape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const plain = (markdown: string) => markdown.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[`*]/g, '');

/** The id GitHub gives a heading, so the same links work in both places. */
const slug = (heading: string) =>
  plain(heading).toLowerCase().replace(/[^\p{L}\p{N}\- ]/gu, '').replace(/ /g, '-');

function inline(markdown: string): string {
  // Code comes out first, so that nothing inside it is read as Markdown
  const codes: string[] = [];
  return escape(markdown.replace(/`([^`]+)`/g, (_, code: string) => `\0${codes.push(code) - 1}\0`))
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, text: string, href: string) =>
      `<a href="${href.replace(/^\.\/([\w-]+)\.md/, '$1.html')}">${text}</a>`)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/\0(\d+)\0/g, (_, i: string) => `<code>${escape(codes[Number(i)]!)}</code>`);
}

const MARKS: Record<string, string> = {
  '✓': '<span class="check" role="img" aria-label="Yes">✓</span>',
  '✗': '<span class="cross" role="img" aria-label="No">✗</span>',
};

function table(lines: string[]): string {
  const cells = (line: string) =>
    line.replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replaceAll('\\|', '|'));
  const [head, , ...rows] = lines;
  const row = (line: string, tag: 'td' | 'th') =>
    `<tr>${cells(line).map((c) => `<${tag}>${MARKS[c] ?? inline(c)}</${tag}>`).join('')}</tr>`;
  return `<div class="docs-table-wrap" tabindex="0"><table><thead>${row(head!, 'th')}</thead><tbody>${rows.map((r) => row(r, 'td')).join('\n')}</tbody></table></div>`;
}

function render(name: string, markdown: string): Page {
  const lines = markdown.split('\n');
  const headings: Heading[] = [];
  const html: string[] = [];
  let title = '';
  let description = '';

  for (let i = 0; i < lines.length; ) {
    const line = lines[i]!;
    /** Takes lines while they match. */
    const take = (test: RegExp) => {
      const from = i;
      while (i < lines.length && test.test(lines[i]!)) i++;
      return lines.slice(from, i);
    };

    const heading = /^(#{1,4}) (.+)$/.exec(line);
    const fence = /^```(\w*)(?: (\w+))?$/.exec(line);
    if (line === '') {
      i++;
    } else if (heading) {
      i++;
      const level = heading[1]!.length;
      if (level === 1) {
        title = plain(heading[2]!);
        html.push(`<h1>${inline(heading[2]!)}</h1>`);
      } else {
        const id = slug(heading[2]!);
        if (headings.some((h) => h.id === id)) throw new Error(`docs/${name}.md has two headings named "${heading[2]}"`);
        headings.push({ level, id, html: inline(heading[2]!) });
        html.push(`<h${level} id="${id}"><a class="docs-anchor" href="#${id}" aria-hidden="true" tabindex="-1">#</a>${inline(heading[2]!)}</h${level}>`);
      }
    } else if (fence) {
      const end = lines.indexOf('```', i + 1);
      if (end < 0) throw new Error(`docs/${name}.md:${i + 1} opens a code block that never ends`);
      const code = lines.slice(i + 1, end).join('\n');
      i = end + 1;
      // `ts neverthrow` marks the code to migrate from
      const label = fence[2] ? `<span class="code-label">${fence[2]}</span>` : '';
      html.push(`<div class="code-block" data-lang="${fence[1]}">${label}<button class="code-copy" type="button">Copy</button><pre tabindex="0"><code>${escape(code)}</code></pre></div>`);
    } else if (line.startsWith('|')) {
      html.push(table(take(/^\|/)));
    } else if (line.startsWith('>')) {
      const quote = take(/^>/).map((l) => l.replace(/^> ?/, '')).join(' ');
      html.push(`<div class="docs-callout"><p>${inline(quote)}</p></div>`);
    } else if (/^(-|\d+\.) /.test(line)) {
      const tag = line.startsWith('-') ? 'ul' : 'ol';
      const items = take(/^(-|\d+\.) /).map((l) => `<li>${inline(l.replace(/^(-|\d+\.) /, ''))}</li>`);
      html.push(`<${tag}>${items.join('\n')}</${tag}>`);
    } else {
      const text = take(/^(?!#|```|\||>|- |\d+\. )./).join(' ');
      if (!text) throw new Error(`docs/${name}.md:${i + 1} uses Markdown this script does not support: ${line}`);
      description ||= plain(text);
      html.push(`<p>${inline(text)}</p>`);
    }
  }
  if (!title) throw new Error(`docs/${name}.md has no title`);
  return { name, title, description, body: html.join('\n'), headings };
}

const order = Object.values(NAV).flat();
const sources = (await readdir(`${root}docs`)).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3));
const unlisted = sources.filter((name) => !order.includes(name));
if (unlisted.length > 0) throw new Error(`Add to NAV in scripts/build-site.ts: ${unlisted.join(', ')}`);

const pages = new Map<string, Page>();
for (const name of order) pages.set(name, render(name, await Bun.file(`${root}docs/${name}.md`).text()));

/** Short names for the sidebar, where a page's title is long. */
const SHORT: Record<string, string> = {
  'migrating-from-try-catch': 'From try/catch',
  'migrating-from-neverthrow': 'From neverthrow',
  boundaries: 'Boundaries',
  api: 'API reference',
};
const label = (page: Page) => escape(SHORT[page.name] ?? page.title);

function layout(page: Page): string {
  const at = order.indexOf(page.name);
  const [previous, next] = [pages.get(order[at - 1] ?? ''), pages.get(order[at + 1] ?? '')];
  const sidebar = Object.entries(NAV).map(([group, names]) => `
        <h2>${group}</h2>
        <ul>${names.map((name) => `
          <li><a href="${name}.html"${name === page.name ? ' class="is-active" aria-current="page"' : ''}>${label(pages.get(name)!)}</a></li>`).join('')}
        </ul>`).join('');
  const contents = page.headings.filter((h) => h.level <= 3);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escape(page.title)} — faultline</title>
  <meta name="description" content="${escape(page.description)}">
  <meta property="og:title" content="${escape(page.title)} — faultline">
  <meta property="og:description" content="${escape(page.description)}">
  <meta property="og:type" content="article">
  <link rel="canonical" href="https://danfry1.github.io/faultline/docs/${page.name}.html">
  <link rel="icon" href="../favicon.svg" type="image/svg+xml">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;600&family=Space+Grotesk:wght@400;500;600;700&display=swap">
  <link rel="stylesheet" href="../styles.css">
  <link rel="stylesheet" href="../docs.css">
</head>
<body>
  <a class="skip-link" href="#content">Skip to content</a>
  <header class="nav">
    <div class="nav-inner">
      <a href="../index.html" class="nav-brand">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M2 12h4l2-6 3 12 2.5-8 1.5 4h2l2-3h3"/></svg>
        faultline
      </a>
      <nav aria-label="Main">
        <ul class="nav-links">
          <li><a href="getting-started.html" class="is-active">Docs</a></li>
          <li><a href="api.html">API</a></li>
          <li><a href="${REPO}">GitHub</a></li>
        </ul>
      </nav>
    </div>
  </header>

  <div class="docs-layout">
    <button class="docs-menu" type="button" aria-expanded="false" aria-controls="docs-nav">Menu</button>
    <nav class="docs-nav" id="docs-nav" aria-label="Documentation">${sidebar}
    </nav>

    <main class="docs-content" id="content">
${page.body}
      <footer class="docs-footer">
        <div class="docs-pager">
          ${previous ? `<a href="${previous.name}.html" rel="prev"><span>Previous</span>${label(previous)}</a>` : '<span></span>'}
          ${next ? `<a href="${next.name}.html" rel="next"><span>Next</span>${label(next)}</a>` : '<span></span>'}
        </div>
        <a class="docs-edit" href="${REPO}/blob/main/docs/${page.name}.md">Edit this page on GitHub</a>
      </footer>
    </main>

    <aside class="docs-toc" aria-label="On this page">${contents.length > 1 ? `
      <h2>On this page</h2>
      <ul>${contents.map((h) => `
        <li class="toc-${h.level}"><a href="#${h.id}">${h.html}</a></li>`).join('')}
      </ul>` : ''}
    </aside>
  </div>

  <script src="../main.js"></script>
  <script src="../docs.js"></script>
</body>
</html>
`;
}

// ── Links ─────────────────────────────────────────────────

const outputs = new Map([...pages.values()].map((page) => [`docs/${page.name}.html`, layout(page)]));
const site = new Map(outputs);
for (const file of ['index.html', 'docs.html']) site.set(file, await Bun.file(`${root}website/${file}`).text());

const dead: string[] = [];
for (const [file, html] of site) {
  const links = [...html.matchAll(/\b(?:href|src)="([^"]+)"/g)].map((m) => m[1]!);
  // docs.html sends old addresses on; its targets are quoted strings
  if (file === 'docs.html') links.push(...[...html.matchAll(/'(docs\/[^']+)'/g)].map((m) => m[1]!));
  for (const link of links) {
    if (/^(https?|mailto):/.test(link)) continue;
    const url = new URL(link, `http://site/${file}`);
    const target = url.pathname.slice(1);
    const text = site.get(target);
    if (text === undefined && !(await Bun.file(`${root}website/${target}`).exists())) dead.push(`${file}: ${link}`);
    else if (url.hash && !text?.includes(`id="${url.hash.slice(1)}"`)) dead.push(`${file}: ${link}`);
  }
}
if (dead.length > 0) throw new Error(`Dead links:\n  ${dead.join('\n  ')}`);

const out = `${root}website/docs`;
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
for (const [file, html] of outputs) await Bun.write(`${root}website/${file}`, html);
console.log(`Wrote ${outputs.size} pages to website/docs`);
