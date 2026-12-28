import * as path from 'node:path';
import type * as TS from '@typescript/native/ast';
import type { Checker, Type } from '@typescript/native/sync';
import { covers, nodeId, objectsIn, type OperationDocs, pathShape, readDocs, readPathItem } from './api-docs';
import { ts } from './compiler';
import { exportsOf, HTTP_EXPORTS, isUseServer, nextProjects, PAGE_EXPORTS, readNextFile } from './next';
import { openProject } from './project';
import { type AppCall, type Framework, joinPaths, readAppCall } from './routes';
import { isFunctionLiteral, isText, nameOf, nameText, property, unwrap } from './syntax';

export interface Location {
  readonly file: string;
  readonly line: number;
}

/** Somewhere in the code, and the function around it. */
export interface Place extends Location {
  readonly in?: string;
}

export interface ErrorEntry {
  readonly tag: string;
  readonly code?: string;
  readonly status?: number;
  /** Whether clients see its message and code: a 4xx, or a 5xx with `expose`. */
  readonly visible: boolean;
  /** The `data` fields that clients may see. */
  readonly exposed: readonly string[];
  /** Missing for errors that faultline itself defines. */
  readonly definedAt?: Location;
  readonly createdAt: readonly Place[];
  /** Where the code names this error to deal with it. */
  readonly handledAt: readonly Place[];
  /** Functions that send it to clients, with `toErrorResponse`, `toResponse`, `toProblemDetails` or `toClientResult`. */
  readonly sentBy: readonly string[];
  /** Functions that call something that fails with this error, and neither name it, send it nor fail with it. */
  readonly endsIn: readonly string[];
  /** Functions that let it pass through as a thrown error, without declaring it. */
  readonly undeclaredBy: readonly string[];
}

/** `throw new Error(…)`: a failure that no type mentions. */
export interface RawThrow extends Place {
  /** The class that is thrown. */
  readonly type: string;
}

export interface FunctionEntry extends Location {
  readonly name: string;
  readonly exported: boolean;
  /** Tags of the errors it returns in a Result, or throws and declares with `throws`. */
  readonly errors: readonly string[];
  /** The functions it calls that can fail. */
  readonly calls: readonly string[];
}

export interface BoundaryEntry extends Location {
  readonly name: string;
  readonly from: readonly string[];
  readonly to: readonly string[];
  readonly mappings: readonly { readonly from: string; readonly to?: string }[];
}

export interface Problem extends Location {
  readonly severity: 'warning' | 'error';
  readonly code:
    | 'duplicate-tag'
    | 'duplicate-code'
    | 'unused-error'
    | 'unknown-tag'
    | 'type-errors'
    | 'sent-without-status'
    | 'undocumented-error'
    | 'unanswered-error'
    | 'result-from-action'
    | 'boundary-missing-case'
    | 'boundary-unknown-source'
    | 'boundary-unknown-target';
  readonly message: string;
}

export interface Overview {
  readonly errors: readonly ErrorEntry[];
  /** The functions that can fail, those that call them, and those that create an error. */
  readonly functions: readonly FunctionEntry[];
  readonly boundaries: readonly BoundaryEntry[];
  readonly rawThrows: readonly RawThrow[];
  readonly problems: readonly Problem[];
}

/** Files that only call the code of a project, besides the `*.test.ts` ones that are never read. */
const TRIES_CODE = /(^|\/)(tests?|e2e)\/|\.stories\.[cm]?[jt]sx?$/;

/** Stands for the errors of a function that can fail with any `AppError`. */
export const ANY_ERROR = '(any)';

type Mutable<T> = { -readonly [K in keyof T]: T[K] extends readonly (infer Item)[] ? Item[] : T[K] };

const unique = <T>(items: Iterable<T>): T[] => [...new Set(items)];

// Types

const membersOf = (type: Type): readonly Type[] => (type.isUnionType() ? type.getTypes() : [type]);

/** The type of the errors that a factory, or a group of them, makes. */
function outputType(checker: Checker, type: Type): Type | undefined {
  // `[ErrorOutput]` is a unique symbol, which TypeScript names like this
  const output = type.getProperties().find(({ name }) => name.startsWith('__@ErrorOutput@'));
  return output && checker.getTypeOfSymbol(output);
}

/** The tags in the type of an error, or a union of them. */
function errorTags(checker: Checker, type: Type): string[] {
  return membersOf(type).flatMap((member) => {
    // Other libraries use `_tag` too, but only an AppError has `withContext` as well
    const tag = member.getProperty('withContext') && member.getProperty('_tag');
    if (!tag) return [];
    const tagType = checker.getTypeOfSymbol(tag);
    const literals = membersOf(tagType).flatMap((t) => (t.isStringLiteralType() ? [t.value] : []));
    if (literals.includes('System.Combined')) return [...literals, ...combinedTags(checker, member)];
    // A plain AppError can have any tag
    return literals.length > 0 ? literals : (tagType.flags & ts.TypeFlags.String) !== 0 ? [ANY_ERROR] : [];
  });
}

/** The tags of the errors inside a combined one, which has them in `data.errors[number].error`. */
function combinedTags(checker: Checker, combined: Type): string[] {
  const read = (type: Type | undefined, name: string): Type | undefined => {
    const symbol = type?.getProperty(name);
    return symbol && checker.getTypeOfSymbol(symbol);
  };
  const list = read(read(combined, 'data'), 'errors');
  const [entry] = list?.isTypeReference() ? checker.getTypeArguments(list) : [];
  const error = read(entry, 'error');
  return error ? errorTags(checker, error) : [];
}

/** The tags of the errors that a value may be, with `ANY_ERROR` for a caught one. Empty if it is not an error. */
function valueTags(checker: Checker, type: Type): string[] {
  const isUntyped = (type.flags & (ts.TypeFlags.Unknown | ts.TypeFlags.Any)) !== 0;
  if (isUntyped) return [ANY_ERROR];
  const tags = errorTags(checker, type);
  return tags.length === 0 && type.getProperty('stack') ? [ANY_ERROR] : tags;
}

/** The tags of a factory, a group, or a list of either. */
function sourceTags(checker: Checker, expression: TS.Expression): string[] {
  const node = unwrap(expression);
  if (ts.isArrayLiteralExpression(node)) return node.elements.flatMap((element) => sourceTags(checker, element));
  const output = outputType(checker, checker.getTypeAtLocation(node));
  return output ? errorTags(checker, output) : [];
}

/** The errors that a function made by `defineBoundary` converts. */
function convertedTags(checker: Checker, type: Type): string[] {
  if (!type.isTypeReference() || type.getSymbol()?.name !== 'Boundary') return [];
  const [from] = checker.getTypeArguments(type);
  return from ? errorTags(checker, from) : [];
}

/** The errors that a call with this return type can fail with. */
function failureTags(checker: Checker, returnType: Type): string[] {
  return membersOf(returnType).flatMap((member) => {
    if (!member.isTypeReference()) return [];
    const name = member.getSymbol()?.name;
    if (name !== 'TypedPromise' && name !== 'Promise' && name !== 'ResultErr') return [];
    const [first, second] = checker.getTypeArguments(member);
    return [
      ...(name !== 'Promise' && second ? errorTags(checker, second) : []),
      // ResultOk carries the declared error type too, but cannot be a failure
      ...(name !== 'ResultErr' && first ? failureTags(checker, first) : []),
    ];
  });
}

/** The errors that a call with this return type rejects with, rather than returns in a Result. */
const rejectionTags = (checker: Checker, returnType: Type): string[] =>
  membersOf(returnType).flatMap((member) => {
    if (!member.isTypeReference() || member.getSymbol()?.name !== 'TypedPromise') return [];
    const [, error] = checker.getTypeArguments(member);
    return error ? errorTags(checker, error) : [];
  });

const returnsPromise = (returnType: Type): boolean =>
  membersOf(returnType).some((member) => ['Promise', 'TypedPromise'].includes(member.getSymbol()?.name ?? ''));

/** Whether it returns a Result, or a promise of one. */
const returnsResult = (checker: Checker, returnType: Type): boolean =>
  membersOf(returnType).some((member) => {
    const name = member.getSymbol()?.name;
    if (name === 'ResultOk' || name === 'ResultErr') return true;
    if (name !== 'Promise' || !member.isTypeReference()) return false;
    const [value] = checker.getTypeArguments(member);
    return value !== undefined && returnsResult(checker, value);
  });

// Syntax

/** Whether it is a function, or a call that is given one to wrap, such as `throws(Errors, async () => …)`. */
function makesFunction(expression: TS.Expression | undefined): boolean {
  if (!expression) return false;
  const node = unwrap(expression);
  return isFunctionLiteral(node) || (ts.isCallExpression(node) && node.arguments.some((arg) => makesFunction(arg)));
}

const calleeName = (node: TS.Node): string | undefined =>
  !ts.isCallExpression(node)
    ? undefined
    : ts.isIdentifier(node.expression)
      ? node.expression.text
      : ts.isPropertyAccessExpression(node.expression)
        ? node.expression.name.text
        : undefined;

const DEFINITIONS = new Set(['defineError', 'defineErrors', 'defineBoundary']);

/** Functions of faultline that turn an error into what a client gets. */
const SENDS = new Set(['toErrorResponse', 'toResponse', 'toProblemDetails', 'toClientResult']);
/** The error that `all` makes. */
export const COMBINED = 'System.Combined';
const TAKES_RESULT = new Set(['toResponse', 'toClientResult']);

/** Whether this declares a function under a name that others can call. */
function declaresFunction(node: TS.Node): boolean {
  if (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isMethodSignatureDeclaration(node)) return true;
  if (ts.isPropertySignatureDeclaration(node)) return node.type !== undefined && ts.isFunctionTypeNode(node.type);
  if (ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node) || ts.isPropertyDeclaration(node)) {
    return makesFunction(node.initializer);
  }
  return false;
}

/** Whether this gives a name to the functions in it, as a class does. */
const isNamespace = (node: TS.Node): boolean =>
  ts.isClassDeclaration(node) ||
  ts.isClassExpression(node) ||
  ts.isInterfaceDeclaration(node) ||
  ((ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node) || ts.isPropertyDeclaration(node)) &&
    node.initializer !== undefined &&
    ts.isObjectLiteralExpression(unwrap(node.initializer)));

/** Calls whose result fails when what they are given does. Others may deal with the error. */
const PASSES_ON = new Set(['all', 'race', 'map', 'flatMap', 'then', 'finally', 'throws']);

/** Whether this is `next(…)`, which gives an error to the error handler in Express. */
const isNext = (node: TS.Node): node is TS.CallExpression =>
  ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'next' && node.arguments.length > 0;

/** Whether a handler passes on what it is given, as in `catch (e) { …; throw e }` or `next(e)`. */
function rethrows(parameter: TS.Node | undefined, body: TS.Node | undefined): boolean {
  const name = nameText(parameter);
  if (!name || !body) return false;
  let found = false;
  const visit = (node: TS.Node): void => {
    if (found || ts.isFunctionLike(node)) return;
    const given = ts.isThrowStatement(node) ? node.expression : isNext(node) ? node.arguments[0] : undefined;
    const passed = given && unwrap(given);
    if (passed && ts.isIdentifier(passed) && passed.text === name) found = true;
    node.forEachChild(visit);
  };
  visit(body);
  return found;
}

/** Whether `.catch(handler)` or `.then(use, handler)` throws what it is given. */
function handlerRethrows(handler: TS.Expression | undefined): boolean {
  const node = handler && unwrap(handler);
  if (!node || !(ts.isArrowFunction(node) || ts.isFunctionExpression(node))) return false;
  const [parameter] = node.parameters;
  return rethrows(parameter && nameOf(parameter), node.body);
}

/** Whether this is the function that `around` stands for, or what that is wrapped in: `a(b(async () => …))`. */
function isOwn(node: TS.Node, around: string, idOf: (node: TS.Node) => string): boolean {
  for (let current: TS.Node | undefined = node; current; current = current.parent) {
    if (idOf(current) === around) return true;
    const { parent } = current;
    if (!parent || !(idOf(parent) === around || ts.isCallExpression(parent) || ts.isParenthesizedExpression(parent) || ts.isAsExpression(parent) || ts.isSatisfiesExpression(parent))) return false;
  }
  return false;
}

/**
 * Whether a failure of this node goes on to the caller of the function `around` it.
 * A promise has to be awaited or returned for that, but a `throw` does not.
 * The wrapper of a route, as in `const show = asyncHandler(async …)`, leaves its errors to the framework.
 */
function escapes(call: TS.Node, around: string, idOf: (node: TS.Node) => string, isRoute: boolean, isThrown = false): boolean {
  let used = isThrown;
  // Once it is thrown, only a \`try\` stops it. Before that, it is a promise that others may deal with
  let thrown = isThrown;
  for (let node = call; idOf(node) !== around; node = node.parent) {
    const { parent } = node;
    if (!parent) return false;
    if (ts.isAwaitExpression(parent)) used = thrown = true;
    if (ts.isReturnStatement(parent)) used = true;
    if (ts.isArrowFunction(parent) && parent.body === node && !ts.isBlock(node)) used = true;
    if (ts.isTryStatement(parent) && parent.tryBlock === node && parent.catchClause) {
      const { variableDeclaration, block } = parent.catchClause;
      if (!rethrows(variableDeclaration?.name, block)) return false;
    }
    if (ts.isFunctionLike(parent)) {
      if (!used) return false;
      // Another function, as in `ids.map(async (id) => …)`, makes a promise of it that has to be used in turn
      const isAsync = parent.getModifiers()?.some(({ kind }) => kind === ts.SyntaxKind.AsyncKeyword) ?? false;
      if (!isOwn(parent, around, idOf) && (isAsync || !thrown)) used = false;
      thrown = false;
    }
    if (ts.isCallExpression(parent) && !thrown) {
      const name = calleeName(parent);
      // `load().catch(…)` or `load().then(use, handle)`, or given to a function that may handle it
      if (parent.expression === node && ts.isPropertyAccessExpression(node)) {
        const handler = name === 'catch' ? parent.arguments[0] : name === 'then' ? parent.arguments[1] : undefined;
        if (handler && ts.isIdentifier(handler) && handler.text === 'next') return true;
        if ((name === 'catch' || handler) && !handlerRethrows(handler)) return false;
      }
      const isWrapper = isRoute && isOwn(parent, around, idOf);
      if (parent.expression !== node && !isWrapper && !PASSES_ON.has(name ?? '')) return false;
    }
  }
  return used;
}

const isElement = (node: TS.Node): node is TS.JsxOpeningElement | TS.JsxSelfClosingElement =>
  ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node);

const isReference = (node: TS.Node): node is TS.Identifier | TS.PropertyAccessExpression =>
  ts.isIdentifier(node) || ts.isPropertyAccessExpression(node);

/** Whether it is the `user` in `await user`, `return user`, `() => user` or `[user, posts]`. */
const isAwaitedOrReturned = (node: TS.Node): boolean =>
  ts.isAwaitExpression(node.parent) ||
  ts.isReturnStatement(node.parent) ||
  ts.isArrayLiteralExpression(node.parent) ||
  (ts.isArrowFunction(node.parent) && node.parent.body === node);

/** Whether the function around this takes a `never`, as `assertNever(value: never)` does. */
function provesUnreachable(node: TS.Node): boolean {
  for (let current: TS.Node | undefined = node; current; current = current.parent) {
    if (ts.isFunctionLike(current)) {
      return current.parameters.some((parameter) => {
        const { type } = parameter as TS.ParameterDeclaration;
        return type?.kind === ts.SyntaxKind.NeverKeyword;
      });
    }
  }
  return false;
}

/** The function that a declaration makes. */
function functionNode(node: TS.Node): TS.SignatureDeclaration | undefined {
  if (ts.isFunctionLike(node)) return node as TS.SignatureDeclaration;
  const initializer = 'initializer' in node ? (node.initializer as TS.Expression | undefined) : undefined;
  if (!initializer) return undefined;
  const value = unwrap(initializer);
  if (ts.isFunctionLike(value)) return value as TS.SignatureDeclaration;
  return ts.isCallExpression(value) ? value.arguments.map(functionNode).find(Boolean) : undefined;
}

/** `{ ok: () => … }` given to a call is a list of callbacks, which are part of the function around them. */
function isCallback(node: TS.Node): boolean {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isObjectLiteralExpression(current) || ts.isPropertyAssignment(current)) continue;
    return ts.isCallExpression(current);
  }
  return false;
}

/** The name of a function from the outside in: `openStore.reserve`, `Payments.charge`. */
function qualifiedName(node: TS.Node): string {
  const names: string[] = [];
  for (let current: TS.Node | undefined = node; current; current = current.parent) {
    if (current !== node && !isNamespace(current) && !(declaresFunction(current) && !isCallback(current))) continue;
    const name = nameText(nameOf(current));
    if (name) names.unshift(name);
  }
  return names.join('.') || '(anonymous)';
}

function isExported(node: TS.Node): boolean {
  for (let current: TS.Node | undefined = node; current; current = current.parent) {
    if (current !== node && ts.isFunctionLike(current)) return false;
    const modifiers = current.getModifiers()?.map((modifier) => modifier.kind) ?? [];
    if (modifiers.includes(ts.SyntaxKind.PrivateKeyword) || modifiers.includes(ts.SyntaxKind.ProtectedKeyword)) return false;
    if (modifiers.includes(ts.SyntaxKind.ExportKeyword)) return true;
  }
  return false;
}

const keys = (node: TS.Expression | undefined): string[] =>
  node && ts.isObjectLiteralExpression(unwrap(node))
    ? (unwrap(node) as TS.ObjectLiteralExpression).properties.flatMap((member) => nameText(nameOf(member)) ?? [])
    : [];

// Analysis

/**
 * Reads a project and describes every error in it: where it comes from, and where it goes.
 * `findTypeErrors` also looks for code that does not compile, which takes as long as `tsc`.
 */
export function analyzeProject(directory: string, { findTypeErrors = false } = {}): Overview {
  const cwd = path.resolve(directory);
  const files = openProject(cwd);

  const errors = new Map<string, Mutable<ErrorEntry>>();
  const functions = new Map<string, {
    entry: Mutable<FunctionEntry>;
    callees: Set<string>;
    /** Whether it is written as an argument, as the function of a route is. */
    isInline?: boolean;
    /** The functions whose thrown errors the framework gives to this one. */
    receives: Set<string>;
    /** Whether it returns a promise. If not, its errors are thrown by the call itself. */
    isAsync: boolean;
    isResult: boolean;
    /** Tags of the errors it throws, rather than returns: the declared ones, and any others that leave it. */
    rejects: Set<string>;
    /** The callees whose thrown errors leave this function. */
    unguarded: Set<string>;
    /** Tags of the errors that leave it from a `throw`, or from a promise it started earlier. */
    passed: Set<string>;
    /** Tags of the errors it creates. */
    creates: Set<string>;
    /** The errors it gives to a function that may send them to clients, or to faultline to do so. */
    gives: { to: string | 'client'; tags: readonly string[] }[];
  }>();
  /** The node of each function. */
  const declarations = new Map<string, TS.Node>();
  const boundaries: BoundaryEntry[] = [];
  const rawThrows: RawThrow[] = [];
  const problems: Problem[] = [];
  const appCalls: { node: TS.CallExpression; call: AppCall; checker: Checker }[] = [];
  /** The API docs of operations, by the object they are in. */
  const docs = new Map<string, OperationDocs>();
  /** The operations in the `paths` of a document. */
  const pathItems: { method: string; path: string; id: string }[] = [];
  /** Every route by its method and path, with its functions and the docs that it is given. */
  /** The functions that a route is wrapped in, from the inside out, as in `GET = withErrors(async () => …)`. */
  const wrappers = new Map<string, readonly string[]>();
  /** Functions of Next.js that nothing around them answers for, and what a client gets when they throw. */
  const unanswered = new Map<string, 'route handler' | 'action'>();
  /** Components, which throw to the nearest error page. */
  const components = new Set<string>();
  const nextProject = nextProjects();
  const endpoints: { method: string; path: string; ids: readonly string[]; docs: readonly string[] }[] = [];
  /** Error handlers, and the app each is for. */
  const handlers: { framework: Framework; app: string | undefined; id: string }[] = [];
  /** The functions of routes, which the framework calls. */
  const routes = new Map<string, { framework: Framework; app: string | undefined }[]>();
  const literals: { tag: string; place: Place }[] = [];
  /** Tags given to `isErrorTag` as text, which the compiler cannot check. */
  const namedTags: { tag: string; place: Place }[] = [];

  const locate = (node: TS.Node): Location => {
    const file = node.getSourceFile();
    return {
      file: path.relative(cwd, file.fileName).replaceAll('\\', '/'),
      line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1,
    };
  };
  // By position: projects that share a file have their own nodes for it
  const idOf = (node: TS.Node): string => ts.isSourceFile(node) ? node.fileName : `${node.getSourceFile().fileName}:${node.pos}`;
  const errorEntry = (tag: string): Mutable<ErrorEntry> => {
    let entry = errors.get(tag);
    if (!entry) {
      entry = { tag, visible: false, exposed: [], createdAt: [], handledAt: [], sentBy: [], endsIn: [], undeclaredBy: [] };
      errors.set(tag, entry);
    }
    return entry;
  };

  const functionAround = (node: TS.Node): string | undefined => {
    for (let current: TS.Node | undefined = node.parent; current; current = current.parent) {
      const id = idOf(current);
      if (functions.has(id) && (declaresFunction(current) || (functions.get(id)?.isInline && isFunctionLiteral(current)))) return id;
      if (ts.isSourceFile(current) && functions.has(id)) return id;
    }
    return undefined;
  };
  const placeOf = (node: TS.Node): Place => {
    const around = functionAround(node);
    const name = around && functions.get(around)?.entry.name;
    return { ...locate(node), ...(name ? { in: name } : {}) };
  };

  const eachNode = (visit: (node: TS.Node, checker: Checker) => boolean | void): void => {
    for (const { file, checker } of files) {
      const walk = (node: TS.Node): void => {
        if (visit(node, checker) !== false) node.forEachChild(walk);
      };
      walk(file);
    }
  };

  // Functions and definitions first, so that uses of ones declared later are found
  eachNode((node, checker) => {
    const callee = calleeName(node);
    if (callee && DEFINITIONS.has(callee)) {
      const call = node as TS.CallExpression;
      if (callee === 'defineBoundary') addBoundary(call, checker);
      else addDefinitions(call, checker);
      return false;
    }
    if (ts.isCallExpression(node)) {
      const appCall = readAppCall(node, checker);
      if (appCall) appCalls.push({ node, call: appCall, checker });
    }
    const operation = readDocs(node, checker, (source) => sourceTags(checker, source));
    if (operation) docs.set(operation.id, operation);
    pathItems.push(...readPathItem(node, checker));
    if (declaresFunction(node) && !isCallback(node)) addFunction(node, qualifiedName(node), checker);
    return undefined;
  });

  function addFunction(node: TS.Node, name: string, checker: Checker, isInline = false): void {
    const signatures = checker.getTypeAtLocation(node).getCallSignatures();
    const tags = signatures.flatMap((s) => failureTags(checker, s.getReturnType()));
    declarations.set(idOf(node), node);
    functions.set(idOf(node), {
      entry: { name, ...locate(node), exported: isInline || isExported(node), errors: unique(tags).sort(), calls: [] },
      ...(isInline ? { isInline } : {}),
      receives: new Set(),
      callees: new Set(),
      isResult: signatures.some((s) => returnsResult(checker, s.getReturnType())),
      isAsync: signatures.some((s) => returnsPromise(s.getReturnType())),
      rejects: new Set(signatures.flatMap((s) => rejectionTags(checker, s.getReturnType()))),
      unguarded: new Set(),
      passed: new Set(),
      creates: new Set(),
      gives: [],
    });
  }

  addRoutes();
  addNextFiles();
  addScripts();

  // Names are how functions refer to each other, so tell those with the same one apart
  const byName = new Map<string, Mutable<FunctionEntry>[]>();
  for (const { entry } of functions.values()) byName.set(entry.name, [...(byName.get(entry.name) ?? []), entry]);
  for (const entries of byName.values()) {
    if (entries.length === 1) continue;
    const sameFile = new Set(entries.map(({ file }) => file)).size < entries.length;
    for (const entry of entries) entry.name += ` (${entry.file}${sameFile ? `:${entry.line}` : ''})`;
  }

  addAnswered();

  eachNode((node, checker) => {
    const callee = calleeName(node);
    if (callee === 'defineError' || callee === 'defineErrors') return false;

    if (isNext(node)) {
      const [given] = node.arguments;
      for (const tag of given ? errorTags(checker, checker.getTypeAtLocation(given)) : []) functions.get(functionAround(node) ?? '')?.passed.add(tag);
    }
    if (ts.isCallExpression(node)) {
      const output = outputType(checker, checker.getTypeAtLocation(node.expression));
      if (output) {
        addCreation(node, output, checker);
      } else {
        addCall(node, node.expression, checker);
        if (callee === 'all') addCombined(node, checker);
        // `ids.map(load)` calls `load` too
        const [callback] = node.arguments;
        // `userToHttp(error)`, and `result.mapErr(userToHttp)`: the original error ends here
        const boundary = callback && callee === 'mapErr' && isReference(callback) ? callback
          : callee === 'try' && ts.isPropertyAccessExpression(node.expression) ? node.expression.expression
          : node.expression;
        for (const tag of convertedTags(checker, checker.getTypeAtLocation(boundary))) literals.push({ tag, place: placeOf(node) });
        if (callback && callee && PASSES_ON.has(callee) && isReference(callback)) addCall(node, callback, checker);
      }
      const [, source] = node.arguments;
      if (callee === 'isErrorTag' && source && !isText(source)) {
        for (const tag of sourceTags(checker, source)) literals.push({ tag, place: placeOf(node) });
      }
      if (callee === 'isErrorTag' && source && isText(source)) namedTags.push({ tag: source.text, place: placeOf(source) });
      // A boundary's keys are its mappings, not handlers
      if (callee === 'defineBoundary') {
        const map = property(node.arguments[0], 'map');
        if (map) unwrap(map).forEachChild((member) => {
          if (ts.isPropertyAssignment(member)) visitCreations(member.initializer, checker);
        });
        return false;
      }
    } else if (isElement(node)) {
      addElement(node, checker);
    } else if (ts.isThrowStatement(node)) {
      const thrown = node.expression && unwrap(node.expression);
      if (thrown && ts.isNewExpression(thrown) && !provesUnreachable(node)) {
        rawThrows.push({ type: thrown.expression.getText(), ...placeOf(node) });
      }
      const around = functionAround(node);
      if (thrown && around && escapes(node, around, idOf, routes.has(around), true)) {
        for (const tag of errorTags(checker, checker.getTypeAtLocation(thrown))) functions.get(around)?.passed.add(tag);
      }
    } else if (isReference(node) && isAwaitedOrReturned(node)) {
      const around = functionAround(node);
      const tags = around && escapes(node, around, idOf, routes.has(around)) ? rejectionTags(checker, checker.getTypeAtLocation(node)) : [];
      for (const tag of tags) functions.get(around ?? '')?.passed.add(tag);
      return undefined;
    } else if (isText(node) && !ts.isLiteralTypeNode(node.parent)) {
      // `case 'User.NotFound'`, `=== 'User.NotFound'`, `match({ 'User.NotFound': … })`, `catchTag('User.NotFound', …)`
      literals.push({ tag: node.text, place: placeOf(node) });
    }
    return undefined;
  });

  /** What an app or router is known by, wherever it is used: the place that declares it. */
  function appId(expression: TS.Expression, checker: Checker): string | undefined {
    let node = unwrap(expression);
    // `new Hono().get(…).post(…)`
    while (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) node = unwrap(node.expression.expression);
    if (isReference(node)) {
      let symbol = checker.getSymbolAtLocation(ts.isPropertyAccessExpression(node) ? node.name : node);
      if (symbol && (symbol.flags & ts.SymbolFlags.Alias) !== 0) symbol = checker.getAliasedSymbol(symbol);
      const declaration = symbol?.declarations[0]?.resolve();
      return declaration && idOf(declaration);
    }
    return declarationAround(node);
  }

  /** The variable, property or default export that is given the value of this expression. */
  function declarationAround(node: TS.Node): string | undefined {
    for (let current: TS.Node | undefined = node.parent; current; current = current.parent) {
      if (ts.isVariableDeclaration(current) || ts.isPropertyDeclaration(current) || ts.isExportAssignment(current)) return idOf(current);
      if (ts.isStatement(current)) return undefined;
    }
    return undefined;
  }

  /** The functions in an argument: itself, what it refers to, or what a wrapper such as `asyncHandler(…)` is given. */
  function functionsIn(argument: TS.Expression, checker: Checker): { node?: TS.Node; id: string }[] {
    const node = unwrap(argument);
    if (isFunctionLiteral(node)) return [{ node, id: idOf(node) }];
    if (isReference(node)) {
      const id = resolveFunction(node, checker);
      return id ? [{ id }] : [];
    }
    if (!ts.isCallExpression(node)) return [];
    // `controller.show.bind(controller)`
    if (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'bind') {
      return functionsIn(node.expression.expression, checker);
    }
    const inside = node.arguments.flatMap((given) => functionsIn(given, checker));
    if (inside.length > 0) return inside;
    // `app.use(errorHandler())`
    const id = resolveFunction(node.expression, checker);
    return id ? [{ id }] : [];
  }

  /** Makes functions of the routes, and connects them to the error handlers of their app. */
  function addRoutes(): void {
    /** The app that a router is part of, and the path it has there. */
    const mounts = new Map<string, { parent: string | undefined; path?: string }>();
    /** The path that an app puts before its own routes. */
    const bases = new Map<string, string>();
    for (const { call: { does, app, path, given: [made] }, checker } of appCalls) {
      const id = does === 'base path' && made ? declarationAround(made) : undefined;
      if (!id || path === undefined) continue;
      bases.set(id, path);
      const parent = appId(app, checker);
      if (parent !== undefined && parent !== id) mounts.set(id, { parent });
    }
    for (const { call: { framework, does, app, path, given }, checker } of appCalls) {
      if (does !== 'mount') continue;
      for (const child of given) {
        const parent = appId(app, checker);
        const plugin = framework === 'fastify' ? pluginParameter(child, checker) : undefined;
        const id = plugin ? idOf(plugin) : appId(child, checker);
        if (id && id !== parent) mounts.set(id, { parent, ...(path ? { path } : {}) });
      }
    }
    const prefixOf = (app: string | undefined, seen: readonly string[] = []): string => {
      const mount = app !== undefined && !seen.includes(app) ? mounts.get(app) : undefined;
      const base = app === undefined ? undefined : bases.get(app);
      if (app === undefined || (!mount && base === undefined)) return '';
      return joinPaths(mount && prefixOf(mount.parent, [...seen, app]), mount?.path, base);
    };

    for (const { node: call, call: { framework, app: target, does, method, path, given }, checker } of appCalls) {
      if (does === 'mount' || does === 'base path') continue;
      const app = appId(target, checker);
      const found = given.flatMap((argument) => functionsIn(argument, checker));
      if (does === 'route' && path !== undefined) {
        endpoints.push({
          method: method ?? 'ALL', path: joinPaths(prefixOf(app), path), ids: found.map(({ id }) => id),
          docs: call.arguments.flatMap((argument) => objectsIn(argument, checker)).map(nodeId),
        });
      }
      for (const [index, { node, id }] of found.entries()) {
        const where = path === undefined && !prefixOf(app) ? '' : ` ${joinPaths(prefixOf(app), path)}`;
        const isLast = index === found.length - 1;
        const name = does === 'handle errors'
          ? `${target.getText().split(/[\s(]/)[0]} error handler`
          : does === 'middleware' ? `middleware${where}` : `${method ?? 'ALL'}${where}${isLast ? '' : ' middleware'}`;
        if (node && !functions.has(id)) addFunction(node, name, checker, true);
        if (does === 'handle errors') handlers.push({ framework, app, id });
        else routes.set(id, [...(routes.get(id) ?? []), { framework, app }]);
      }
      if (does !== 'handle errors') for (const argument of given) addWrappers(argument, checker);
    }

    /** The handlers of the app itself, or of the nearest one around it. */
    const handlersOf = (framework: Framework, app: string | undefined, seen: readonly string[] = []): string[] => {
      const own = handlers.filter((handler) => app !== undefined && handler.app === app);
      if (own.length > 0) return own.map(({ id }) => id);
      const parent = app === undefined || seen.includes(app) ? undefined : mounts.get(app)?.parent;
      return parent !== undefined && app !== undefined
        ? handlersOf(framework, parent, [...seen, app])
        // It may be added by a function that is given the app
        : handlers.filter((handler) => handler.framework === framework).map(({ id }) => id);
    };
    for (const [route, apps] of routes) {
      for (const { framework, app } of apps) {
        for (const handler of handlersOf(framework, app)) if (handler !== route) functions.get(handler)?.receives.add(route);
      }
    }
  }

  /** Records what the functions in this expression are wrapped in. */
  function addWrappers(expression: TS.Expression, checker: Checker): void {
    const chain: string[] = [];
    const visit = (value: TS.Expression): void => {
      const node = unwrap(value);
      if (!ts.isCallExpression(node)) return;
      for (const argument of node.arguments) visit(argument);
      const id = resolveFunction(node.expression, checker);
      if (id) chain.push(id);
    };
    visit(expression);
    for (const { id } of functionsIn(expression, checker)) {
      const declaration = declarations.get(id);
      const value = declaration && ts.isVariableDeclaration(declaration) ? declaration.initializer : undefined;
      if (value && value !== expression) visit(value);
      if (chain.length > 0) wrappers.set(id, chain);
    }
  }

  /**
   * Finds what functions send, and then the functions like `const show = withErrors(async …)`, where
   * `withErrors` sends the errors. They are treated as routes: `withErrors` gets what they throw.
   */
  function addAnswered(): void {
    const wrapped: { id: string; value: TS.CallExpression; outer: string; checker: Checker }[] = [];
    eachNode((node, checker) => {
      if (ts.isCallExpression(node)) addGiven(node, checker);
      const value = (ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node) || ts.isPropertyDeclaration(node)) && node.initializer
        ? unwrap(node.initializer) : undefined;
      const outer = value && ts.isCallExpression(value) && functions.has(idOf(node)) && !routes.has(idOf(node))
        ? resolveFunction(value.expression, checker) : undefined;
      if (outer) wrapped.push({ id: idOf(node), value: value as TS.CallExpression, outer, checker });
      return undefined;
    });
    for (const { id, value, outer, checker } of wrapped) {
      if (!sends(outer) || functionsIn(value, checker).length === 0) continue;
      routes.set(id, []);
      wrappers.set(id, [outer]);
    }
  }

  /** The function that a file exports, which is called `name` from now on. */
  function exportedFunction(node: TS.Node, name: string, checker: Checker): string | undefined {
    const rename = (id: string): string => {
      const found = functions.get(id);
      if (found) found.entry.name = name;
      return id;
    };
    if (functions.has(idOf(node)) && declaresFunction(node)) {
      const value = ts.isVariableDeclaration(node) ? node.initializer : undefined;
      if (value) addWrappersOf(idOf(node), value, checker);
      return rename(idOf(node));
    }
    const expression = ts.isVariableDeclaration(node) ? node.initializer : (node as TS.Expression);
    if (!expression) return undefined;
    const [found] = functionsIn(expression, checker);
    if (!found) return undefined;
    if (found.node && !functions.has(found.id)) addFunction(found.node, name, checker, true);
    addWrappers(expression, checker);
    return rename(found.id);
  }

  /** As `addWrappers`, for a function that is known by the variable it is in. */
  function addWrappersOf(id: string, value: TS.Expression, checker: Checker): void {
    addWrappers(value, checker);
    const [inner] = functionsIn(value, checker);
    const chain = inner && wrappers.get(inner.id);
    if (chain) wrappers.set(id, chain);
    else {
      const node = unwrap(value);
      const outer = ts.isCallExpression(node) ? resolveFunction(node.expression, checker) : undefined;
      if (outer) wrappers.set(id, [outer]);
    }
  }

  /** Finds the routes, pages and actions of Next.js, which it calls by the names of files and exports. */
  function addNextFiles(): void {
    const errorPages = new Map<string, string>();
    const pages: { id: string; does: 'page' | 'layout'; isExtra: boolean; project: string; folders: readonly string[] }[] = [];
    for (const { file, checker } of files) {
      const project = nextProject(file.fileName);
      if (!project) continue;
      const exported = exportsOf(file);
      if (isUseServer(file.statements)) {
        for (const { name, node } of exported) {
          const id = exportedFunction(node, `${name} action`, checker);
          if (id) addAction(id);
        }
      }
      const found = readNextFile(file.fileName, project);
      if (!found) continue;
      const { does, folders } = found;
      for (const { name, node } of exported) {
        if (does === 'route handler' ? HTTP_EXPORTS.has(name) : does === 'api route' && name === 'default') {
          const method = does === 'route handler' ? name : 'ALL';
          const id = exportedFunction(node, `${method} ${found.path}`, checker);
          if (!id) continue;
          unanswered.set(id, 'route handler');
          routes.set(id, []);
          endpoints.push({ method, path: found.path, ids: [id], docs: [] });
        } else if (does === 'proxy' && (name === 'default' || name === found.name)) {
          const id = exportedFunction(node, found.name, checker);
          if (!id) continue;
          unanswered.set(id, 'route handler');
          routes.set(id, []);
        } else if (does === 'page' || does === 'layout') {
          const extra = PAGE_EXPORTS.get(name);
          if (!extra && name !== 'default') continue;
          const isBuild = name === 'generateStaticParams';
          const id = exportedFunction(node, [isBuild ? '' : does, extra, found.path].filter(Boolean).join(' '), checker);
          if (!id) continue;
          routes.set(id, []);
          // An error in static params makes the build fail
          if (!isBuild) pages.push({ id, does, isExtra: extra !== undefined, project, folders });
        } else if (does === 'metadata file' && name === 'default') {
          const id = exportedFunction(node, `${found.name} ${found.path}`, checker);
          if (id) routes.set(id, []);
        } else if ((does === 'error page' || does === 'global error page') && name === 'default') {
          const id = exportedFunction(node, `${does} ${found.path}`, checker);
          if (id) errorPages.set(`${project}:${does === 'error page' ? folders[0] : '*'}`, id);
        }
      }
    }
    // An action can be written in a component too
    for (const [id, node] of declarations) {
      const body = nextProject(node.getSourceFile().fileName) ? functionNode(node) : undefined;
      const block = body && 'body' in body ? (body.body as TS.Node | undefined) : undefined;
      const entry = functions.get(id)?.entry;
      if (!entry || unanswered.has(id) || !block || !ts.isBlock(block) || !isUseServer(block.statements)) continue;
      entry.name += ' action';
      addAction(id);
    }
    const nearest = (project: string, folders: readonly string[]): string | undefined =>
      [...folders, '*'].flatMap((folder) => errorPages.get(`${project}:${folder}`) ?? [])[0];
    for (const { id, does, isExtra, project, folders } of pages) {
      // The error page of a folder is inside its layout. The metadata of a layout is read for each page in it
      const below = pages.filter((page) => page.does === 'page' && page.project === project && page.folders.includes(folders[0] ?? ''));
      const found = does === 'page' ? [folders] : !isExtra ? [folders.slice(1)] : below.map((page) => page.folders);
      for (const around of found) functions.get(nearest(project, around) ?? '')?.receives.add(id);
    }
  }

  /** Code outside of any function, such as the last lines of a command-line tool, or a callback of a library. */
  function addScripts(): void {
    for (const { file } of files) {
      const at = { ...locate(file), line: 1 };
      if (TRIES_CODE.test(at.file)) continue;
      declarations.set(idOf(file), file);
      functions.set(idOf(file), {
        entry: { name: at.file, ...at, exported: false, errors: [], calls: [] },
        receives: new Set(), callees: new Set(), isResult: false, isAsync: false,
        rejects: new Set(), unguarded: new Set(), passed: new Set(), creates: new Set(), gives: [],
      });
      // Nothing can declare what it throws
      routes.set(idOf(file), []);
    }
  }

  function addAction(id: string): void {
    unanswered.set(id, 'action');
    routes.set(id, []);
  }

  /** The `app` in `app.register(async (app) => …)`, which stands for a router in Fastify. */
  function pluginParameter(plugin: TS.Expression, checker: Checker): TS.Node | undefined {
    const [found] = functionsIn(plugin, checker);
    const node = found?.node ?? (found && declarations.get(found.id));
    const literal = node && functionNode(node);
    return literal?.parameters[0];
  }

  function addCreation(call: TS.CallExpression, output: Type, checker: Checker): void {
    const around = functions.get(functionAround(call) ?? '');
    for (const tag of errorTags(checker, output)) {
      errorEntry(tag).createdAt.push(placeOf(call));
      around?.creates.add(tag);
    }
  }

  /** `all(results)` creates an error of faultline's own if it can fail. */
  function addCombined(call: TS.CallExpression, checker: Checker): void {
    if (failureTags(checker, checker.getTypeAtLocation(call)).includes(COMBINED)) errorEntry(COMBINED).createdAt.push(placeOf(call));
  }

  /** Records the errors in the arguments of `call`, as in `toErrorResponse(error)`, `respond(error)` or `send(result)`. */
  function addGiven(call: TS.CallExpression, checker: Checker): void {
    const around = functions.get(functionAround(call) ?? '');
    const name = calleeName(call) ?? '';
    // The project may have a function of the same name
    const to = resolveFunction(call.expression, checker) ?? (SENDS.has(name) ? 'client' : undefined);
    if (!around || !to) return;
    // A function of the project may take either
    const read = to !== 'client' ? [valueTags, failureTags] : TAKES_RESULT.has(name) ? [failureTags] : [valueTags];
    const types = call.arguments.map((argument) => checker.getTypeAtLocation(argument));
    const tags = unique(types.flatMap((type) => read.flatMap((tagsOf) => tagsOf(checker, type))));
    if (tags.length > 0) around.gives.push({ to, tags });
  }

  /** Whether an error given to this function goes to clients. */
  function sends(id: string, seen: readonly string[] = []): boolean {
    if (id === 'client') return true;
    return !seen.includes(id) && (functions.get(id)?.gives.some(({ to }) => sends(to, [...seen, id])) ?? false);
  }

  /** Records that the function around `call` calls `target`. */
  function addCall(call: TS.CallExpression, target: TS.Expression, checker: Checker): void {
    const id = resolveFunction(target, checker);
    const around = id && functionAround(call);
    const caller = around && around !== id ? functions.get(around) : undefined;
    if (!id || !around || !caller) return;
    caller.callees.add(id);
    if (escapes(call, around, idOf, routes.has(around), target === call.expression && !functions.get(id)?.isAsync)) caller.unguarded.add(id);
  }

  /** `<Card />` throws what `Card` does, to the nearest error page. A `try` around it does not see that. */
  function addElement(node: TS.JsxOpeningElement | TS.JsxSelfClosingElement, checker: Checker): void {
    if (!isReference(node.tagName) || !nextProject(node.getSourceFile().fileName)) return;
    const id = resolveFunction(node.tagName, checker);
    const caller = functions.get(functionAround(node) ?? '');
    if (!id || !caller || caller === functions.get(id)) return;
    components.add(id);
    caller.callees.add(id);
    for (let current: TS.Node | undefined = node.parent; current; current = current.parent) {
      if (ts.isFunctionLike(current)) break;
      if (ts.isJsxElement(current) && /Boundary$/.test(current.openingElement.tagName.getText())) return;
    }
    caller.unguarded.add(id);
  }

  function visitCreations(node: TS.Node, checker: Checker): void {
    if (ts.isCallExpression(node)) {
      const output = outputType(checker, checker.getTypeAtLocation(node.expression));
      if (output) addCreation(node, output, checker);
    }
    node.forEachChild((child) => visitCreations(child, checker));
  }

  function resolveFunction(expression: TS.Expression, checker: Checker): string | undefined {
    let symbol = checker.getSymbolAtLocation(
      ts.isPropertyAccessExpression(expression) ? expression.name : expression,
    );
    if (symbol && (symbol.flags & ts.SymbolFlags.Alias) !== 0) symbol = checker.getAliasedSymbol(symbol);
    for (const handle of symbol?.declarations ?? []) {
      const declaration = handle.resolve();
      if (!declaration) continue;
      // `return { reserve }` leads to `const reserve`
      if (ts.isShorthandPropertyAssignment(declaration)) {
        const value = checker.getShorthandAssignmentValueSymbol(declaration)?.valueDeclaration?.resolve();
        if (value && functions.has(idOf(value))) return idOf(value);
      }
      if (functions.has(idOf(declaration))) return idOf(declaration);
    }
    return undefined;
  }

  function addDefinitions(call: TS.CallExpression, checker: Checker): void {
    const type = checker.getTypeAtLocation(call);
    const [first, second] = call.arguments;
    const isGroup = calleeName(call) === 'defineErrors';
    const output = outputType(checker, type);
    for (const member of output ? membersOf(output) : []) {
      const [tag] = errorTags(checker, member);
      if (!tag || tag === ANY_ERROR) continue;
      const literal = (name: string): unknown => {
        const symbol = member.getProperty(name);
        const value = symbol && checker.getTypeOfSymbol(symbol).getNonNullableType();
        return value?.isLiteralType() ? value.value : undefined;
      };
      const definition = isGroup ? property(second, tag.slice(tag.indexOf('.') + 1)) : first;
      const location = locate(isGroup && definition ? definition.parent : call);
      const existing = errors.get(tag);
      if (existing?.definedAt) {
        problems.push({
          severity: 'error', code: 'duplicate-tag', ...location,
          message: `${tag} is already defined at ${existing.definedAt.file}:${existing.definedAt.line}.`,
        });
        continue;
      }
      const code = literal('code');
      const status = literal('status');
      const expose = property(definition, 'expose');
      const isError = typeof status === 'number' && status >= 400 && status < 600;
      Object.assign(errorEntry(tag), {
        ...(typeof code === 'string' ? { code } : {}),
        ...(typeof status === 'number' ? { status } : {}),
        visible: isError && (status < 500 || expose !== undefined),
        exposed: keys(expose),
        definedAt: location,
      });
    }
  }

  function addBoundary(call: TS.CallExpression, checker: Checker): void {
    const [config] = call.arguments;
    const name = property(config, 'name');
    const from = property(config, 'from');
    const to = property(config, 'to');
    const map = property(config, 'map');
    const mappings = keys(map).map((tag) => {
      const mapper = property(map, tag);
      const [signature] = mapper ? checker.getTypeAtLocation(mapper).getCallSignatures() : [];
      const targets = signature ? errorTags(checker, signature.getReturnType()) : [];
      return { from: tag, ...(targets.length > 0 ? { to: targets.join(' | ') } : {}), targets };
    });
    const boundary: BoundaryEntry = {
      name: name && isText(name) ? name.text : '(unnamed)',
      ...locate(call),
      from: from ? sourceTags(checker, from) : [],
      to: to ? sourceTags(checker, to) : [],
      mappings: mappings.map(({ targets: _, ...mapping }) => mapping),
    };
    boundaries.push(boundary);

    const report = (code: Problem['code'], message: string): void => {
      problems.push({ severity: 'error', code, message, file: boundary.file, line: boundary.line });
    };
    for (const tag of boundary.from) {
      if (!mappings.some((mapping) => mapping.from === tag)) {
        report('boundary-missing-case', `Boundary ${boundary.name} does not map ${tag}.`);
      }
    }
    for (const mapping of mappings) {
      if (boundary.from.length > 0 && !boundary.from.includes(mapping.from)) {
        report('boundary-unknown-source', `Boundary ${boundary.name} maps ${mapping.from}, which is not one of its source errors.`);
      }
      for (const target of mapping.targets) {
        if (boundary.to.length > 0 && !boundary.to.includes(target)) {
          report('boundary-unknown-target', `Boundary ${boundary.name} maps ${mapping.from} to ${target}, which is not one of its target errors.`);
        }
      }
    }
  }

  // Before the handlers, which are kept only for tags that are known to be errors
  for (const { entry } of functions.values()) {
    for (const tag of entry.errors) if (tag !== ANY_ERROR) errorEntry(tag);
  }
  for (const { tag, place } of literals) errors.get(tag)?.handledAt.push(place);
  const isHandledIn = (error: ErrorEntry, name: string): boolean => error.handledAt.some((place) => place.in === name);

  const handledTags = new Map<string, Set<string>>();
  for (const error of errors.values()) {
    for (const { in: name } of error.handledAt) {
      if (name) handledTags.set(name, (handledTags.get(name) ?? new Set()).add(error.tag));
    }
  }
  // A wrapper that answers gets the errors before any error handler does
  for (const [id, chain] of wrappers) {
    const wrapper = routes.has(id) ? chain.find((outer) => outer !== id && sends(outer)) : undefined;
    if (!wrapper) continue;
    for (const { receives } of functions.values()) receives.delete(id);
    functions.get(wrapper)?.receives.add(id);
  }

  /** Tags of the errors that leave a function as a thrown one, without it declaring them. */
  const leaks = new Map([...functions.keys()].map((id) => [id, new Set<string>()]));
  // A function throws what the ones it calls throw, so go on until nothing is added
  for (let changed = true; changed;) {
    changed = false;
    for (const [id, { entry, unguarded, passed, rejects }] of functions) {
      for (const tag of [...passed, ...[...unguarded].flatMap((callee) => [...(functions.get(callee)?.rejects ?? [])])]) {
        if (tag === ANY_ERROR || rejects.has(tag) || entry.errors.includes(tag) || entry.errors.includes(ANY_ERROR)) continue;
        if (handledTags.get(entry.name)?.has(tag)) continue;
        rejects.add(tag);
        leaks.get(id)?.add(tag);
        changed = true;
      }
    }
  }
  /** Whether an error handler gives what it gets to the next one. */
  const forwards = (id: string): boolean => {
    const node = declarations.get(id);
    const handler = node && functionNode(node);
    const [parameter] = handler?.parameters ?? [];
    return rethrows(parameter && nameOf(parameter), handler && 'body' in handler ? (handler.body as TS.Node | undefined) : undefined);
  };
  const failuresOf = (id: string): string[] => unique([...(functions.get(id)?.entry.errors ?? []), ...(leaks.get(id) ?? [])]);

  // Nothing can declare what a route throws. The framework gives it to the error handler, if there is one
  const answered = new Set([...functions.values()].flatMap(({ receives }) => [...receives]));
  // A component has no type to declare it in either
  for (const id of [...answered, ...[...components].filter((component) => !routes.has(component))]) {
    const route = functions.get(id);
    if (route) route.entry.errors = unique([...route.entry.errors, ...(leaks.get(id) ?? [])]).sort();
  }

  /** Tags of the errors that each function sends to clients. */
  const sentTags = new Map<string, Set<string>>();
  for (const [id, { entry, callees, creates, gives, receives }] of functions) {
    const sent = new Set(gives.filter(({ to }) => sends(to)).flatMap(({ tags }) => tags));
    const failing = [...callees].filter((callee) => failuresOf(callee).length > 0);
    const failingRoutes = [...receives].filter((route) => (functions.get(route)?.rejects.size ?? 0) > 0);
    const gets = new Set([...failing.flatMap(failuresOf), ...failingRoutes.flatMap((route) => [...(functions.get(route)?.rejects ?? [])])]);
    entry.calls = unique([...failing, ...failingRoutes].flatMap((callee) => functions.get(callee)?.entry.name ?? []));
    for (const tag of unique([...entry.errors, ...gets, ...creates, ...(leaks.get(id) ?? [])])) {
      if (tag === ANY_ERROR || entry.errors.includes(tag) || entry.errors.includes(ANY_ERROR)) continue;
      const error = errorEntry(tag);
      // What is left after `if (isErrorTag(…)) return` is not in the type of a caught error
      if (sent.has(tag) || (sent.has(ANY_ERROR) && !isHandledIn(error, entry.name))) {
        error.sentBy.push(entry.name);
        sentTags.set(id, (sentTags.get(id) ?? new Set()).add(tag));
      }
      else if (leaks.get(id)?.has(tag)) (routes.has(id) ? error.endsIn : error.undeclaredBy).push(entry.name);
      else if (!isHandledIn(error, entry.name) && gets.has(tag) && !(receives.size > 0 && forwards(id))) error.endsIn.push(entry.name);
    }
  }

  // What implements an interface may be in a test, or in another project
  const promised = new Set([...functions].flatMap(([id, { entry }]) => {
    const node = declarations.get(id);
    return node && (ts.isMethodSignatureDeclaration(node) || ts.isPropertySignatureDeclaration(node)) ? entry.errors : [];
  }));
  const defined = [...errors.values()].filter((error) => error.definedAt);
  for (const error of defined) {
    const { tag, code, definedAt } = error;
    if (!definedAt) continue;
    const other = defined.find((candidate) => candidate.code === code);
    if (code && other !== error) {
      problems.push({ severity: 'warning', code: 'duplicate-code', message: `${tag} has the same code as ${other?.tag}: ${code}.`, ...definedAt });
    }
    const [sender] = error.sentBy;
    if (sender && error.status === undefined) {
      problems.push({ severity: 'warning', code: 'sent-without-status', message: `${tag} has no status, so clients of ${sender} get a bare 500.`, ...definedAt });
    }
    if (error.createdAt.length === 0 && !promised.has(tag)) {
      problems.push({ severity: 'warning', code: 'unused-error', message: `${tag} is defined but never created.`, ...definedAt });
    }
  }

  // A tag from elsewhere is fine, but this project defines all the errors of its own namespaces
  const namespaceOf = (tag: string): string | undefined => /^(.+)\./.exec(tag)?.[1];
  const namespaces = new Set(defined.map(({ tag }) => namespaceOf(tag)));
  for (const { tag, place: { file, line } } of namedTags) {
    const namespace = namespaceOf(tag);
    if (namespace === undefined || !namespaces.has(namespace) || errors.has(tag)) continue;
    problems.push({
      severity: 'error', code: 'unknown-tag', file, line,
      message: `There is no error ${tag}, so this never matches. Give isErrorTag the definition instead of its tag.`,
    });
  }

  reportUndocumented();
  reportUnanswered();
  if (findTypeErrors) reportTypeErrors();

  /** What does not compile has no type to follow, so its errors are missing from the rest. */
  function reportTypeErrors(): void {
    const found = files.flatMap(({ file, program }) => program.getSemanticDiagnostics(file.fileName)
      .map(({ pos }) => ({ file, pos })));
    const [first] = found;
    if (!first) return;
    problems.push({
      severity: 'warning', code: 'type-errors',
      file: path.relative(cwd, first.file.fileName).replaceAll('\\', '/'),
      line: first.file.getLineAndCharacterOfPosition(first.pos).line + 1,
      message: `${found.length === 1 ? 'This does' : `This and ${found.length - 1} more ${found.length === 2 ? 'place do' : 'places do'}`} not compile, so other problems can be missing or wrong. Run tsc first.`,
    });
  }

  /** Next.js answers for a route handler or an action that throws, without what the error says. */
  function reportUnanswered(): void {
    for (const [id, kind] of unanswered) {
      const { entry, isResult } = functions.get(id) ?? {};
      if (!entry) continue;
      const at = { file: entry.file, line: entry.line };
      if (kind === 'action' && isResult) {
        problems.push({
          severity: 'error', code: 'result-from-action', ...at,
          message: `The ${entry.name} returns a Result, which cannot be sent to the browser: a success arrives as an empty list. Return toClientResult(result) instead.`,
        });
      }
      for (const tag of answered.has(id) ? [] : leaks.get(id) ?? []) {
        const error = errors.get(tag);
        // Clients are not told about the others in any case
        if (!error?.visible) continue;
        problems.push({
          severity: 'warning', code: 'unanswered-error', ...at,
          message: kind === 'action'
            ? `${tag} is thrown by the ${entry.name}, and Next.js hides what it says. Return toClientResult(err(error)) instead.`
            : `${tag} is thrown by ${entry.name}, which answers with a bare 500 instead of ${error.status}. Return toErrorResponse(error) instead.`,
        });
      }
    }
  }

  /** Compares what a route can send with its API docs, if `errorResponses` makes them. */
  function reportUndocumented(): void {
    const sentFrom = (id: string): string[] => {
      const rejects = functions.get(id)?.rejects ?? new Set<string>();
      const answered = [...functions].filter(([, { receives }]) => receives.has(id));
      return [...(sentTags.get(id) ?? []), ...answered.flatMap(([handler]) => [...(sentTags.get(handler) ?? [])].filter((tag) => rejects.has(tag)))];
    };
    const documents = (endpoint: (typeof endpoints)[number]): OperationDocs[] => {
      const given = endpoint.docs.flatMap((id) => docs.get(id) ?? []);
      if (given.length > 0) return given;
      const isSame = (method: string, path: string): boolean =>
        endpoint.method.split('|').includes(method) && pathShape(path) === pathShape(endpoint.path);
      return pathItems
        // Two apps in a project may have the same route, and it does not say which one it is for
        .filter(({ method, path }) => isSame(method, path) && endpoints.filter((other) =>
          other.method.split('|').includes(method) && pathShape(other.path) === pathShape(path)).length === 1)
        .flatMap(({ id }) => docs.get(id) ?? []);
    };
    for (const endpoint of endpoints) {
      const tags = unique(endpoint.ids.flatMap(sentFrom)).sort();
      for (const operation of documents(endpoint)) {
        const report = (tag: string, what: string): void => {
          problems.push({
            severity: 'warning', code: 'undocumented-error', ...locate(operation.node),
            message: `${tag} can be sent by ${endpoint.method} ${endpoint.path}, but its API docs ${what}.`,
          });
        };
        for (const tag of tags) {
          // Anything without a status is a 500, which `errorResponses` always has
          const status = errors.get(tag)?.status ?? 500;
          if (tag === 'System.Combined' && !operation.combined) report(tag, 'do not have `{ combined: true }`');
          else if (status !== 500 && !covers(operation, tag, status)) report(tag, 'do not list it');
        }
      }
    }
  }

  return {
    errors: [...errors.values()].sort((a, b) => a.tag.localeCompare(b.tag)),
    functions: [...functions]
      .filter(([id, { entry, creates }]) => entry.errors.length > 0 || entry.calls.length > 0 || creates.size > 0 || leaks.get(id)?.size)
      .map(([, { entry }]) => entry)
      .sort((a, b) => a.name.localeCompare(b.name)),
    boundaries: boundaries.sort((a, b) => a.name.localeCompare(b.name)),
    rawThrows: rawThrows.sort((a, b) => a.type.localeCompare(b.type) || a.file.localeCompare(b.file) || a.line - b.line),
    problems: problems.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line),
  };
}
