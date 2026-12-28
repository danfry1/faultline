import { afterAll, beforeAll, describe, expect, test, setDefaultTimeout } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Overview } from '../src/cli/analyze';

// The first run of the compiler on a busy machine can take longer than the 5 seconds a test gets
setDefaultTimeout(30_000);

const root = resolve(import.meta.dir, '../../..');
const fixture = (name: string): string => join(root, 'test/fixtures', name);
const dist = mkdtempSync(join(tmpdir(), 'faultline-cli-'));

// The TypeScript API needs Node, so the CLI runs as it does when installed
beforeAll(async () => {
  const built = await Bun.build({ entrypoints: [join(import.meta.dir, '../src/cli/index.ts')], target: 'node', outdir: dist });
  if (!built.success) throw new Error('The CLI did not build');
});
afterAll(() => rmSync(dist, { recursive: true, force: true }));

function faultline(...args: string[]): { exitCode: number; stdout: string; stderr: string } {
  const { exitCode, stdout, stderr } = Bun.spawnSync({ cmd: ['node', join(dist, 'index.js'), ...args], cwd: root });
  return { exitCode, stdout: stdout.toString(), stderr: stderr.toString() };
}
const overview = (name: string): Overview => JSON.parse(faultline(name, '--json').stdout);

describe('faultline', () => {
  test('follows an error from where it is created to where it is handled', () => {
    const { errors, functions } = overview(join(root, 'examples/booking'));

    expect(errors.find(({ tag }) => tag === 'Booking.SoldOut')).toEqual({
      tag: 'Booking.SoldOut',
      code: 'BOOKING_SOLD_OUT',
      status: 409,
      visible: true,
      exposed: ['seatsLeft'],
      definedAt: { file: 'errors.ts', line: 16 },
      createdAt: [{ file: 'store.ts', line: 29, in: 'openStore.hold' }],
      handledAt: [{ file: 'client.ts', line: 24, in: 'submit' }],
      sentBy: ['serve'],
      endsIn: [],
      undeclaredBy: [],
    });
    expect(functions.find(({ name }) => name === 'book')?.calls).toEqual(['checkEmail', 'checkSeats', 'openStore.reserve']);
  });

  test('finds functions however they are written', () => {
    const { functions } = overview(fixture('graph-app'));

    expect(functions.map(({ name, exported, errors, calls }) => ({ name, exported, errors, calls }))).toEqual([
      { name: 'later', exported: true, errors: ['User.NotFound'], calls: [] },
      { name: 'load', exported: true, errors: ['User.NotFound', 'User.Unauthorized'], calls: ['later'] },
      { name: 'plain', exported: true, errors: [], calls: ['load'] },
      { name: 'rethrow', exported: true, errors: ['User.Unauthorized'], calls: [] },
      { name: 'Store.find', exported: true, errors: ['User.NotFound'], calls: [] },
      { name: 'Store.hidden', exported: false, errors: ['User.NotFound'], calls: [] },
      { name: 'widest', exported: true, errors: ['(any)'], calls: [] },
    ]);
  });

  test('prints an overview', () => {
    const { stdout, exitCode } = faultline(fixture('sample-app'));
    expect(exitCode).toBe(0);
    expect(stdout).toStartWith('4 errors · 3 functions that can fail · 1 boundary · 1 untyped throw · 1 problem');
    expect(stdout).toContain('  Unauthorized  401\n    reaches     getUser');
    expect(stdout).toContain('  domain-to-http boundaries.ts:5\n    User.NotFound → Http.NotFound');
  });

  test('tells errors that a function lets through from those it catches', () => {
    const { errors, functions } = overview(fixture('passing-app'));

    expect(errors.find(({ tag }) => tag === 'Feed.Down')).toMatchObject({
      visible: true,
      undeclaredBy: ['awaited', 'arrow', 'batch', 'outsideTry', 'rethrownLater', 'stored', 'storedList', 'mapped', 'Client.load'],
      endsIn: ['caught', 'swallowed', 'twoHandlers', 'handler', 'storedAndCaught', 'started'],
    });
    expect(functions.find(({ name }) => name === 'load')?.errors).toEqual(['Feed.Closed', 'Feed.Down', 'Feed.Late']);
  });

  test('finds the functions that send an error to clients', () => {
    const { errors, functions, problems } = overview(fixture('sending-app'));
    const destinations = (tag: string) => {
      const { sentBy, endsIn } = errors.find((error) => error.tag === tag)!;
      return { sentBy, endsIn };
    };

    expect(destinations('Order.Missing')).toEqual({
      sentBy: ['direct', 'throughHelpers', 'combined', 'exceptClosed', 'wholeResult', 'genericResult', 'asResponse', 'withErrors', 'sendsAnother'],
      endsIn: ['onlyLogged', 'ownFunction', 'onlyDescribed', 'logged'],
    });
    expect(destinations('Order.Closed')).toEqual({
      sentBy: ['direct', 'ownError', 'throughHelpers', 'withErrors'], endsIn: ['onlyLogged', 'logged', 'sendsAnother'],
    });
    expect(functions.find(({ name }) => name === 'checkBoth')?.errors).toEqual(['Order.Missing', 'System.Combined']);
    expect(problems).toEqual([expect.objectContaining({
      code: 'sent-without-status', message: 'Order.Internal has no status, so clients of direct get a bare 500.', line: 7,
    }),
    // `Payment.Declined` is what a method of an interface fails with, so something may create it
    expect.objectContaining({ code: 'unused-error', message: 'Payment.Forgotten is defined but never created.' })]);
  });

  test('knows where errors of faultline itself are handled', () => {
    const { errors } = overview(join(root, 'examples/booking'));
    expect(errors.find(({ tag }) => tag === 'System.Unexpected')?.handledAt).toEqual([{ file: 'client.ts', line: 29, in: 'submit' }]);
  });

  test('shows once what all errors of a group have in common', () => {
    const { stdout } = faultline(fixture('passing-app'));
    expect(stdout.match(/swallowed/g)).toHaveLength(1);
    expect(stdout).toContain('Feed index.ts\n  All of them\n    undeclared  awaited\n                arrow');
    expect(stdout).toContain('  Down  503  clients see the message\n    created     load (index.ts:');
    // The name is told apart by its file, which the location has already
    expect(stdout).not.toContain('(index.ts) (index.ts');
  });

  test('follows errors that are thrown without `throws`', () => {
    const { errors } = overview(fixture('throwing-app'));
    const ends = (tag: string) => {
      const { undeclaredBy, endsIn, sentBy } = errors.find((error) => error.tag === tag)!;
      return { undeclaredBy, endsIn, sentBy };
    };

    expect(ends('User.NotFound')).toEqual({
      undeclaredBy: ['getUser', 'getName', 'parseId', 'sync', 'withCause', 'forwarded', 'rethrown', 'even', 'odd', 'drifted'],
      endsIn: ['swallowed', 'wrapped', 'otherVariable'],
      sentBy: ['handler'],
    });
    // Handles `User.NotFound`, and passes on the rest
    expect(ends('User.Unauthorized')).toEqual({ undeclaredBy: ['getUser', 'getName', 'forwarded', 'rethrown', 'handled', 'chained'], endsIn: ['swallowed', 'wrapped', 'otherVariable'], sentBy: ['handler'] });

    const { stdout } = faultline(fixture('throwing-app'));
    expect(stdout).toStartWith('2 errors · 12 functions that can fail');
    expect(faultline('explain', 'User.Unauthorized', fixture('throwing-app')).stdout)
      .toContain('  getUser index.ts:9  creates it, does not declare it\n  ├ chained index.ts:');
  });

  test('follows errors from routes to the error handler of the framework', () => {
    const { errors, functions } = overview(fixture('routes-app'));
    const callers = (name: string) => functions.find((fn) => fn.name === name)?.calls;

    // Only what leaves the route, by a throw or by `next`. `logErrors` passes it on
    expect(callers('app error handler')).toEqual([
      'GET /plain/:id', 'GET /next/:id', 'GET /then/:id', 'GET /made', 'GET /handled/:id', 'showUser', 'GET /users/:id', 'middleware /admin', 'listAccounts', 'Accounts.show',
    ]);
    expect(callers('api error handler')).toEqual(['GET /posts/:id', 'GET|HEAD /me', 'session', 'GET /v2/users/:id']);
    // The nearest handler gets it
    expect(callers('orders error handler')).toEqual(['POST /orders']);
    expect(callers('server error handler')).toEqual(['GET /teams/:id', 'PUT /teams', 'GET /v2/teams']);

    expect(errors.find(({ tag }) => tag === 'User.NotFound')).toMatchObject({
      sentBy: ['app error handler', 'server error handler', 'api error handler'],
      endsIn: ['GET /caught/:id', 'orders error handler'],
      undeclaredBy: ['getUser'],
    });
    expect(functions.find(({ name }) => name === 'GET /handled/:id')?.errors).toEqual(['User.Banned']);
  });

  test('ends the path in a route when its app has no error handler', () => {
    const { errors } = overview(fixture('bare-routes-app'));
    expect(errors.find(({ tag }) => tag === 'Item.Missing')).toMatchObject({
      sentBy: ['GET /sent'], endsIn: ['GET /lost'], undeclaredBy: ['load'],
    });
  });

  test('finds errors that a route can send and its API docs leave out', () => {
    const { problems, functions } = overview(fixture('docs-app'));
    expect(functions.map(({ name }) => name)).toContain('POST /named/:id');
    // Nothing in `quiet.ts` is wrong, or certain to be
    expect(problems.map(({ file, line, code, message }) => `${file}:${line} ${code} ${message}`)).toEqual([
      'reported.ts:10 undocumented-error User.Banned can be sent by GET /inline/:id, but its API docs do not list it.',
      'reported.ts:13 undocumented-error User.Banned can be sent by POST /named/:id, but its API docs do not list it.',
      'reported.ts:18 undocumented-error User.Banned can be sent by DELETE /listed/:id, but its API docs do not list it.',
      'reported.ts:22 undocumented-error System.Combined can be sent by POST /form, but its API docs do not have `{ combined: true }`.',
    ]);
    expect(faultline('check', fixture('docs-app')).exitCode).toBe(0);
  });

  test('knows the routes, pages and actions of Next.js', () => {
    const { errors, functions, problems } = overview(fixture('next-app'));
    const callers = (name: string) => functions.find((fn) => fn.name === name)?.calls;

    // `withLog` does not answer, so what is around it does
    expect(callers('withErrors')).toEqual(['GET /api/wrapped', 'POST /api/wrapped', 'PUT /api/wrapped']);
    // A layout is outside the error page of its own folder
    // The metadata of a layout is read for the page, so its errors go where those of the page do
    expect([...callers('error page /orders') ?? []].sort()).toEqual(['layout metadata /orders', 'page /orders/:path*', 'page metadata /orders/:path*']);
    expect(callers('global error page /')).toEqual(expect.arrayContaining(['layout /', 'layout /orders', 'layout viewport /orders-form']));
    expect(callers('page /orders/:path*')).toEqual(['Card']);
    expect(errors.find(({ tag }) => tag === 'User.Missing')).toMatchObject({
      sentBy: expect.arrayContaining(['withErrors', 'described action', 'sending action', 'keeping action', 'PUT /api/users/:id']),
      // Not a route, as its folder is private
      undeclaredBy: ['getUser', 'GET'],
      endsIn: expect.arrayContaining(['proxy', 'sitemap /', 'static params /orders/:path*']),
    });
    // `onClick` does not make the page throw
    expect(functions.find(({ name }) => name === 'page /orders-form')?.errors).toEqual([]);

    expect(problems.map(({ file, code, message }) => `${file} ${code} ${message.slice(0, message.indexOf(','))}`).sort()).toEqual([
      'app/(shop)/orders/[...path]/page.tsx unanswered-error User.Missing is thrown by the save action',
      'app/actions.ts result-from-action The returning action returns a Result',
      'app/actions.ts unanswered-error User.Missing is thrown by the throwing action',
      'app/api/users/[id]/route.ts unanswered-error User.Missing is thrown by DELETE /api/users/:id',
      'app/api/users/[id]/route.ts unanswered-error User.Missing is thrown by GET /api/users/:id',
      'app/api/wrapped/route.ts unanswered-error User.Missing is thrown by PATCH /api/wrapped',
      'lib/docs.ts undocumented-error User.Missing can be sent by PUT /api/users/:id',
      'pages/api/teams/index.ts unanswered-error User.Missing is thrown by ALL /api/teams',
      'proxy.ts unanswered-error User.Missing is thrown by proxy',
    ]);
    expect(faultline('check', fixture('next-app')).exitCode).toBe(1);
  });

  test('follows errors to code that is outside of any function', () => {
    const { errors } = overview(fixture('script-app'));
    expect(errors.map(({ tag, handledAt, endsIn }) => [tag, handledAt.map((place) => place.in), endsIn])).toEqual([
      ['Note.Full', [], ['worker.ts']],
      ['Note.Missing', [], ['main.ts']],
      ['Note.Usage', ['main.ts'], []],
    ]);
    const { stdout } = faultline(fixture('script-app'));
    expect(stdout).toContain('handled     (main.ts:5)');
    expect(stdout).not.toContain('helpers.ts');
  });

  test('says where to start in a project without errors', () => {
    const empty = join(dist, 'empty');
    mkdirSync(empty, { recursive: true });
    expect(faultline(empty)).toMatchObject({ exitCode: 0, stdout: expect.stringContaining('Start with `defineErrors`') });

    const { rawThrows } = overview(fixture('untyped-app'));
    expect(rawThrows).toEqual([
      { type: 'Error', file: 'index.ts', line: 3, in: 'load' },
      { type: 'NotFoundError', file: 'index.ts', line: 4, in: 'load' },
    ]);
    expect(faultline(fixture('untyped-app')).stdout).toContain('a place to start\n  Error  1 throw\n    index.ts:3\n');
    expect(faultline('check', fixture('untyped-app'))).toMatchObject({
      exitCode: 0, stdout: expect.stringContaining('no errors are defined with faultline yet'),
    });
  });

  test('writes a page that runs on its own and cannot be broken out of', () => {
    const file = join(dist, 'overview.html');
    expect(faultline(fixture('sample-app'), '--html', file).stdout).toContain('Wrote');
    const html = readFileSync(file, 'utf8');
    const script = html.slice(html.indexOf('<script>') + 8, html.lastIndexOf('</script>'));
    expect(html.split('</script>')).toHaveLength(2);
    expect(() => new Function(script)).not.toThrow();
    expect(html).not.toMatch(/(src|href)="http/);
  });

  test('check fails on errors, and says where they are', () => {
    const { stdout, exitCode } = faultline('check', fixture('broken-app'));
    expect(exitCode).toBe(1);
    expect(stdout).toContain('errors.ts:15: error: User.NotFound is already defined at errors.ts:4. [duplicate-tag]');
    expect(stdout).toContain('boundaries.ts:5: error: Boundary domain-to-http does not map User.Unauthorized. [boundary-missing-case]');
  });

  test('check passes with warnings only', () => {
    const { stdout, exitCode } = faultline('check', fixture('sample-app'));
    expect(exitCode).toBe(0);
    expect(stdout).toBe('errors.ts:9: warning: User.Unauthorized is defined but never created. [unused-error]\n');
  });

  test('check finds a misspelled tag, and code that does not compile', () => {
    const { stdout, exitCode } = faultline('check', fixture('mistaken-app'));
    expect(exitCode).toBe(1);
    expect(stdout.trimEnd().split('\n')).toEqual([
      expect.stringMatching(/^index\.ts:9: error: There is no error User\.NotFond, .*\[unknown-tag\]$/),
      expect.stringMatching(/^index\.ts:13: warning: This and 1 more place do not compile, .*\[type-errors\]$/),
    ]);
  });

  test('follows errors made by a helper or a boundary', () => {
    const { errors, functions } = overview(fixture('helper-app'));
    const find = (tag: string) => errors.find((error) => error.tag === tag)!;
    expect(find('User.Missing')).toMatchObject({
      createdAt: [{ in: 'missing' }], undeclaredBy: ['thrown', 'stored', 'load'], endsIn: [],
      handledAt: [{ in: 'converted' }, { in: 'mapped' }, { in: 'tried' }],
    });
    expect(find('Http.NotFound').undeclaredBy).toEqual(['converted']);
    expect(functions.map(({ name }) => name)).toContain('thrown');
  });

  test('explains one error, found by its tag, its code or a part of them', () => {
    const booking = join(root, 'examples/booking');
    const { stdout } = faultline('explain', 'BOOKING_SOLD_OUT', booking);
    expect(stdout).toBe(`Booking.SoldOut  BOOKING_SOLD_OUT
Defined at errors.ts:16

Clients get
  HTTP 409, with its code, the message, \`seatsLeft\`

Created
  store.ts:29
    return err(BookingErrors.SoldOut({ eventId, seatsLeft: event.seats_left }));

Path, from where it starts to where it ends
  openStore.hold store.ts:16  creates it
  └ openStore.reserve store.ts:40
    └ book service.ts:20
      └ serve server.ts:6  sends it to clients
  createBooking client.ts:7  gets it from a response, or from code that does not declare it
  └ submit client.ts:16  handles it

Handled by name
  client.ts:24
    case 'Booking.SoldOut': form.fields.seats = \`Only \${e.data.seatsLeft} left\`; break;
`);
    for (const query of ['Booking.SoldOut', 'soldout', 'sold_o']) expect(faultline('explain', query, booking).stdout).toBe(stdout);
    expect(JSON.parse(faultline('explain', 'soldout', booking, '--json').stdout)).toMatchObject({ tag: 'Booking.SoldOut' });
  });

  test('explains what becomes of an error, and what is wrong with it', () => {
    const explain = (error: string, app: string): string => faultline('explain', error, fixture(app)).stdout;
    expect(explain('Order.Internal', 'sending-app')).toContain('HTTP 500, and nothing about the error\n');
    expect(explain('Combined', 'sending-app')).toContain('get\n  Each error in it, as it is sent on its own');
    expect(explain('Combined', 'sending-app')).toContain('=> all([check(a), check(b)]);');
    expect(explain('Order.Internal', 'sending-app')).toContain('Problems\n  Order.Internal has no status');
    expect(explain('Feed.Down', 'passing-app')).toContain('├ awaited index.ts:18  lets it through, and does not declare it');
    expect(explain('User.NotFound', 'sample-app')).toContain('Mapped by a boundary\n  domain-to-http: User.NotFound → Http.NotFound');
  });

  test('says which errors there are when it is not clear which one is meant', () => {
    const booking = join(root, 'examples/booking');
    expect(faultline('explain', 'booking.', booking)).toMatchObject({ exitCode: 2, stderr: expect.stringContaining('Several errors match "booking.":\n  Booking.AlreadyBooked') });
    expect(faultline('explain', 'nope', booking)).toMatchObject({ exitCode: 2, stderr: expect.stringContaining('No error matches "nope"') });
    expect(faultline('explain')).toMatchObject({ exitCode: 2, stderr: expect.stringContaining('Which error?') });
  });

  test('explains itself, and rejects options it does not know', () => {
    expect(faultline('--help')).toMatchObject({ exitCode: 0, stdout: expect.stringContaining('Usage: faultline') });
    expect(faultline('--nope')).toMatchObject({ exitCode: 2, stderr: expect.stringContaining('--nope') });
    expect(faultline('chekc')).toMatchObject({ exitCode: 2, stderr: expect.stringContaining('There is no command or folder "chekc".') });
    expect(faultline('package.json')).toMatchObject({ exitCode: 2, stderr: expect.stringContaining('package.json is a file.') });
  });
});
