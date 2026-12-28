import { expect, test } from 'bun:test';
import ts from 'typescript';
import * as faultline from '../src/index';

const root = new URL('../../../', import.meta.url).pathname;
const readme = await Bun.file(`${root}README.md`).text();

// npm shows packages/faultline/README.md and GitHub shows the root one
test('the published README is the same as the repository README', async () => {
  const published = await Bun.file(`${root}packages/faultline/README.md`).text();
  // Copy the root README over the package one to fix
  expect(published === readme).toBe(true);
});

test('the API reference has every export', async () => {
  const reference = await Bun.file(`${root}docs/api.md`).text();
  expect(Object.keys(faultline).filter((name) => !new RegExp(`\\b${name}\\b`).test(reference))).toEqual([]);
});

const documents: Record<string, string> = { 'README.md': readme };
for (const name of new Bun.Glob('*.md').scanSync(`${root}docs`)) {
  documents[`docs/${name}`] = await Bun.file(`${root}docs/${name}`).text();
}

/** What the snippets take for granted. A snippet that declares one of these itself shadows it. */
const PRELUDE = `
interface User { id: string; name: string; email: string }
interface Cart { total: number }
interface Charge { amount: number }
const UserErrors = defineErrors('User', {
  NotFound: { status: 404, message: (data: { userId: string }) => data.userId },
  InvalidEmail: { status: 400, message: (data: { email: string; reason: string }) => data.email },
  Unauthorized: { status: 401 },
});
const PaymentErrors = defineErrors('Payment', { Declined: { status: 402 }, Unavailable: { status: 503 } });
const CartErrors = defineErrors('Cart', { NotFound: { status: 404 }, Empty: { status: 400 } });
const HttpErrors = defineErrors('Http', { NotFound: { status: 404 } });
const SignupErrors = defineErrors('Signup', {
  EmailTaken: { status: 409, message: (data: { email: string; existingUserId: string }) => data.email, expose: { email: 'string' } },
  InvalidField: { status: 422, message: (data: { field: 'email' | 'password'; problem: string }) => data.problem, expose: { field: ['email', 'password'], problem: 'string' } },
});
type UserError = Infer<typeof UserErrors>;
interface Tx { insert(row: object): Promise<void> }
interface Order { id: string }
const OrderErrors = defineErrors('Order', { Invalid: { status: 422 } });
const StockErrors = defineErrors('Stock', { OutOfStock: { status: 409 } });
declare function createOrder(tx: Tx, cart: Cart): Promise<Result<Order, Infer<typeof OrderErrors.Invalid>>>;
declare function takeStock(tx: Tx, cart: Cart): Promise<Result<void, Infer<typeof StockErrors.OutOfStock>>>;
declare const db: {
  transaction<T>(work: (tx: Tx) => Promise<T>): Promise<T>;
  get(id: string): User | undefined;
  users: {
    find(id: string): Promise<User | undefined>;
    findByEmail(email: string): Promise<User | undefined>;
    findUnique(query: { where: { id: string } }): Promise<User | null>;
    create(user: { email: string }): Promise<User>;
  };
};
declare function getUser(id: string | Request): Result<User, Infer<typeof UserErrors.NotFound>>;
declare function findUser(id: string): Promise<Result<User, Infer<typeof UserErrors.NotFound>>>;
/** The same, but it throws */
declare function loadUser(id: string): Promise<User>;
declare function loadCart(id: string): Promise<Result<Cart, Infer<typeof CartErrors.NotFound>>>;
declare function chargeCard(user: User, total: number, signal?: AbortSignal): Promise<Result<Charge, Infer<typeof PaymentErrors>>>;
declare function validateEmail(email: string): Result<string, Infer<typeof UserErrors.InvalidEmail>>;
declare function validateName(name: string): Result<string, Infer<typeof UserErrors.InvalidEmail>>;
declare function validateAge(age: string): Result<number, Infer<typeof UserErrors.InvalidEmail>>;
/** A function that still returns a neverthrow Result */
declare function legacyFindUser(id: string): {
  match<A, B>(onOk: (user: User) => A, onErr: (error: { type: 'NotFound'; userId: string }) => B): A | B;
};
declare function signUp(form: FormData): Promise<ClientResult<User, Infer<typeof SignupErrors>>>;
declare function useActionState<State, Payload>(
  action: (state: Awaited<State>, payload: Payload) => State | Promise<State>, initial: Awaited<State>,
): [state: Awaited<State>, dispatch: (payload: Payload) => void, isPending: boolean];
declare function unstable_rethrow(thrown: unknown): void;
declare function isUniqueViolation(thrown: unknown): boolean;
declare function createUser(form: FormData): Promise<Result<User, Infer<typeof SignupErrors>>>;
declare function createProfile(userId: string): Promise<User>;
declare function respondWith(error: AppError): void;
declare function logUnmappedError(error: AppError): void;
declare const logger: { error(entry: unknown): void };
declare const form: FormData;
declare const UserSchema: StandardSchema<User>;
// Frameworks, as far as the error handlers use them
interface Reply { status(code: number): Reply; type(mime: string): Reply; json(body: object): void; send(body: object): void; headersSent: boolean }
declare const express: { use(handler: (thrown: unknown, req: { path: string }, res: Reply, next: (thrown: unknown) => void) => void): void };
declare const hono: { onError(handler: (thrown: Error, c: { req: { path: string } }) => Response): void };
declare const fastify: { setErrorHandler(handler: (thrown: unknown, request: { url: string }, reply: Reply) => void): void };
declare function test(name: string, body: () => void | Promise<void>): void;
declare function expect(value: unknown): { toBe(expected: unknown): void };
declare function sql(statement: string): Promise<void>;
declare const tx: Tx, cart: Cart, user: User;
declare const process: { argv: string[]; exitCode?: number };
declare function runCommand(args: string[]): Promise<Result<string, Infer<typeof NotesErrors>>>;
const NotesErrors = defineErrors('Notes', { NoFile: {}, Usage: {} });
const MailErrors = defineErrors('Mail', { Busy: { message: (data: { retryAfter: number }) => String(data.retryAfter) }, BadAddress: {} });
declare function sendMail(address: string): Promise<void>;
declare const deadLetters: { add(id: string, error: string): Promise<void> };
declare function readPalette(path: string): string[];
declare function showWelcome(user: User): void;
declare function showBanner(message: string): void;
declare function showFieldError(field: string, message: string): void;
declare const input: { name: string; email: string; age: string };
declare const id: string, userId: string, cartId: string, newEmail: string, email: string, raw: string;
declare const error: Infer<typeof UserErrors.NotFound>;
declare const domainError: UserError;
declare const result: Result<User, Infer<typeof UserErrors.NotFound> | Infer<typeof UserErrors.InvalidEmail>>;
declare const userToHttp: Boundary<UserError, Infer<typeof HttpErrors.NotFound>>;
`;

const TYPES = ['AppError', 'Boundary', 'ClientResult', 'Infer', 'Result', 'StandardSchema', 'TypedPromise'];
const HEADER = `import { expectErr, expectErrTag, expectOk, expectThrown } from 'faultline/test';
import { errorResponses } from 'faultline/openapi';
import { ${Object.keys(faultline).join(', ')} } from 'faultline';
import type { ${TYPES.join(', ')} } from 'faultline';`;

// Blocks marked `ts neverthrow` show the code to migrate from, and are skipped
const snippets = Object.entries(documents).flatMap(([document, text]) =>
  [...text.matchAll(/^```ts\n([\s\S]*?)^```/gm)].map((match) => ({
    document,
    line: text.slice(0, match.index).split('\n').length + 1,
    code: match[1]!,
  })),
  // The files of Getting started, which scripts/check-install.ts compiles and runs together
).filter(({ document, code }) => !(document === 'docs/getting-started.md' && /^\/\/ \w+\.ts\n/.test(code)));

test('every TypeScript snippet in the README and docs compiles', () => {
  const files = new Map<string, string>();
  const sources = new Map<string, (typeof snippets)[number]>();
  const unknownImports: string[] = [];

  for (const snippet of snippets) {
    const { document, line, code } = snippet;
    const body = code
      .replace(/^import (?:type )?\{([^}]*)\} from 'faultline';$/gm, (_, names: string) => {
        for (const name of names.split(',').map((n) => n.replace(/\btype\b/, '').trim()).filter(Boolean)) {
          if (!(name in faultline) && !TYPES.includes(name)) unknownImports.push(`${name} (${document}:${line})`);
        }
        return '';
      })
      .replace(/^import .* from 'faultline\/(?:test|openapi)';$/gm, '')
      // One snippet starts at the catch block of the snippet before it
      .replace(/^catch \(/, 'try {} catch (');
    const file = `${root}snippet-${sources.size}.ts`;
    sources.set(file, snippet);
    files.set(file, `${HEADER}${PRELUDE}export async function snippet() {\n${body}\n}`);
  }

  const options: ts.CompilerOptions = {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
    types: [],
    paths: {
      faultline: [`${root}packages/faultline/src/index.ts`],
      'faultline/test': [`${root}packages/faultline/src/test.ts`],
      'faultline/openapi': [`${root}packages/faultline/src/openapi.ts`],
    },
  };
  const host = ts.createCompilerHost(options);
  const { getSourceFile, fileExists, readFile } = host;
  host.fileExists = (name) => files.has(name) || fileExists(name);
  host.readFile = (name) => files.get(name) ?? readFile(name);
  host.getSourceFile = (name, target) => {
    const text = files.get(name);
    return text === undefined ? getSourceFile(name, target) : ts.createSourceFile(name, text, target);
  };

  const problems = ts
    .getPreEmitDiagnostics(ts.createProgram([...files.keys()], options, host))
    .map((d) => {
      const offset = `${HEADER}${PRELUDE}`.split('\n').length;
      const at = d.file ? d.file.getLineAndCharacterOfPosition(d.start ?? 0).line - offset : 0;
      const source = sources.get(d.file?.fileName ?? '');
      return `${source?.document}:${(source?.line ?? 0) + at}: ${ts.flattenDiagnosticMessageText(d.messageText, '\n').split('\n')[0]}`;
    });

  expect(snippets.length).toBeGreaterThan(15);
  expect(unknownImports).toEqual([]);
  expect(problems).toEqual([]);
}, 30_000);
