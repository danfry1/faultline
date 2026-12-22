import * as path from 'node:path';
import type * as TS from '@typescript/native/ast';
import type { Checker, Type } from '@typescript/native/sync';
import { ts } from './compiler';
import { openProject } from './project';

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
  /** Functions that send it to clients, with `toErrorResponse` or `toProblemDetails`. */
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
    | 'sent-without-status'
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

// Syntax

/** The expression inside `(x)`, `x as T`, `x satisfies T` and `x!`. */
function unwrap(node: TS.Expression): TS.Expression {
  return ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node)
    ? unwrap(node.expression)
    : node;
}

const isText = (node: TS.Node): node is TS.StringLiteral | TS.NoSubstitutionTemplateLiteral =>
  ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node);

const isFunctionLiteral = (node: TS.Node): boolean => ts.isArrowFunction(node) || ts.isFunctionExpression(node);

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
const SENDS = new Set(['toErrorResponse', 'toProblemDetails']);

const nameText = (name: TS.Node | undefined): string | undefined =>
  name && (ts.isIdentifier(name) || isText(name) || ts.isPrivateIdentifier(name)) ? name.text : undefined;

const nameOf = (node: TS.Node): TS.Node | undefined => ('name' in node ? (node.name as TS.Node | undefined) : undefined);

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

/** Whether a handler ends by throwing what it is given, as in `catch (e) { …; throw e }`. */
function rethrows(parameter: TS.Node | undefined, body: TS.Node | undefined): boolean {
  const name = nameText(parameter);
  if (!name || !body) return false;
  let found = false;
  const visit = (node: TS.Node): void => {
    if (found || ts.isFunctionLike(node)) return;
    if (ts.isThrowStatement(node) && node.expression) {
      const thrown = unwrap(node.expression);
      if (ts.isIdentifier(thrown) && thrown.text === name) found = true;
    }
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

/**
 * Whether a failure of this node goes on to the caller of the function `around` it.
 * A promise has to be awaited or returned for that, but a `throw` does not.
 */
function escapes(call: TS.Node, around: string, idOf: (node: TS.Node) => string, isThrown = false): boolean {
  let used = isThrown;
  for (let node = call; idOf(node) !== around; node = node.parent) {
    const { parent } = node;
    if (!parent) return false;
    if (ts.isAwaitExpression(parent) || ts.isReturnStatement(parent)) used = true;
    if (ts.isArrowFunction(parent) && parent.body === node && !ts.isBlock(node)) used = true;
    if (ts.isTryStatement(parent) && parent.tryBlock === node && parent.catchClause) {
      const { variableDeclaration, block } = parent.catchClause;
      if (!rethrows(variableDeclaration?.name, block)) return false;
    }
    if (ts.isCallExpression(parent)) {
      const name = calleeName(parent);
      // `load().catch(…)` or `load().then(use, handle)`, or given to a function that may handle it
      if (parent.expression === node && ts.isPropertyAccessExpression(node)) {
        const handler = name === 'catch' ? parent.arguments[0] : name === 'then' ? parent.arguments[1] : undefined;
        if ((name === 'catch' || handler) && !handlerRethrows(handler)) return false;
      }
      if (parent.expression !== node && !PASSES_ON.has(name ?? '')) return false;
    }
  }
  return used;
}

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

function property(node: TS.Expression | undefined, name: string): TS.Expression | undefined {
  if (!node) return undefined;
  const object = unwrap(node);
  if (!ts.isObjectLiteralExpression(object)) return undefined;
  for (const member of object.properties) {
    if (nameText(nameOf(member)) !== name) continue;
    if (ts.isPropertyAssignment(member)) return member.initializer;
    if (ts.isShorthandPropertyAssignment(member)) return member.name as TS.Identifier;
  }
  return undefined;
}

const keys = (node: TS.Expression | undefined): string[] =>
  node && ts.isObjectLiteralExpression(unwrap(node))
    ? (unwrap(node) as TS.ObjectLiteralExpression).properties.flatMap((member) => nameText(nameOf(member)) ?? [])
    : [];

// Analysis

/** Reads a project and describes every error in it: where it comes from, and where it goes. */
export function analyzeProject(directory: string): Overview {
  const cwd = path.resolve(directory);
  const files = openProject(cwd);

  const errors = new Map<string, Mutable<ErrorEntry>>();
  const functions = new Map<string, {
    entry: Mutable<FunctionEntry>;
    callees: Set<string>;
    /** Whether it returns a promise. If not, its errors are thrown by the call itself. */
    isAsync: boolean;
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
  const boundaries: BoundaryEntry[] = [];
  const rawThrows: RawThrow[] = [];
  const problems: Problem[] = [];
  const literals: { tag: string; place: Place }[] = [];

  const locate = (node: TS.Node): Location => {
    const file = node.getSourceFile();
    return {
      file: path.relative(cwd, file.fileName).replaceAll('\\', '/'),
      line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1,
    };
  };
  // By position: projects that share a file have their own nodes for it
  const idOf = (node: TS.Node): string => `${node.getSourceFile().fileName}:${node.pos}`;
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
      if (functions.has(id) && declaresFunction(current)) return id;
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
    if (declaresFunction(node) && !isCallback(node)) {
      const signatures = checker.getTypeAtLocation(node).getCallSignatures();
      const tags = signatures.flatMap((s) => failureTags(checker, s.getReturnType()));
      const id = idOf(node);
      functions.set(id, {
        entry: { name: qualifiedName(node), ...locate(node), exported: isExported(node), errors: unique(tags).sort(), calls: [] },
        callees: new Set(),
        isAsync: signatures.some((s) => returnsPromise(s.getReturnType())),
        rejects: new Set(signatures.flatMap((s) => rejectionTags(checker, s.getReturnType()))),
        unguarded: new Set(),
        passed: new Set(),
        creates: new Set(),
        gives: [],
      });
    }
    return undefined;
  });

  // Names are how functions refer to each other, so tell those with the same one apart
  const byName = new Map<string, Mutable<FunctionEntry>[]>();
  for (const { entry } of functions.values()) byName.set(entry.name, [...(byName.get(entry.name) ?? []), entry]);
  for (const entries of byName.values()) {
    if (entries.length === 1) continue;
    const sameFile = new Set(entries.map(({ file }) => file)).size < entries.length;
    for (const entry of entries) entry.name += ` (${entry.file}${sameFile ? `:${entry.line}` : ''})`;
  }

  eachNode((node, checker) => {
    const callee = calleeName(node);
    if (callee === 'defineError' || callee === 'defineErrors') return false;

    if (ts.isCallExpression(node)) {
      const output = outputType(checker, checker.getTypeAtLocation(node.expression));
      if (output) {
        addCreation(node, output, checker);
      } else {
        addCall(node, node.expression, checker);
        addGiven(node, checker);
        // `ids.map(load)` calls `load` too
        const [callback] = node.arguments;
        if (callback && callee && PASSES_ON.has(callee) && isReference(callback)) addCall(node, callback, checker);
      }
      const [, source] = node.arguments;
      if (callee === 'isErrorTag' && source && !isText(source)) {
        for (const tag of sourceTags(checker, source)) literals.push({ tag, place: placeOf(node) });
      }
      // A boundary's keys are its mappings, not handlers
      if (callee === 'defineBoundary') {
        const map = property(node.arguments[0], 'map');
        if (map) unwrap(map).forEachChild((member) => {
          if (ts.isPropertyAssignment(member)) visitCreations(member.initializer, checker);
        });
        return false;
      }
    } else if (ts.isThrowStatement(node)) {
      const thrown = node.expression && unwrap(node.expression);
      if (thrown && ts.isNewExpression(thrown) && !provesUnreachable(node)) {
        rawThrows.push({ type: thrown.expression.getText(), ...placeOf(node) });
      }
      const around = functionAround(node);
      if (thrown && around && escapes(node, around, idOf, true)) {
        for (const tag of errorTags(checker, checker.getTypeAtLocation(thrown))) functions.get(around)?.passed.add(tag);
      }
    } else if (isReference(node) && isAwaitedOrReturned(node)) {
      const around = functionAround(node);
      const tags = around && escapes(node, around, idOf) ? rejectionTags(checker, checker.getTypeAtLocation(node)) : [];
      for (const tag of tags) functions.get(around ?? '')?.passed.add(tag);
      return undefined;
    } else if (isText(node) && !ts.isLiteralTypeNode(node.parent)) {
      // `case 'User.NotFound'`, `=== 'User.NotFound'`, `match({ 'User.NotFound': … })`, `catchTag('User.NotFound', …)`
      literals.push({ tag: node.text, place: placeOf(node) });
    }
    return undefined;
  });

  function addCreation(call: TS.CallExpression, output: Type, checker: Checker): void {
    const around = functions.get(functionAround(call) ?? '');
    for (const tag of errorTags(checker, output)) {
      errorEntry(tag).createdAt.push(placeOf(call));
      around?.creates.add(tag);
    }
  }

  /** Records the errors that are arguments of `call`, as in `toErrorResponse(error)` or `respond(error)`. */
  function addGiven(call: TS.CallExpression, checker: Checker): void {
    const around = functions.get(functionAround(call) ?? '');
    const to = SENDS.has(calleeName(call) ?? '') ? 'client' : resolveFunction(call.expression, checker);
    if (!around || !to) return;
    const tags = call.arguments.flatMap((argument) => valueTags(checker, checker.getTypeAtLocation(argument)));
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
    if (escapes(call, around, idOf, target === call.expression && !functions.get(id)?.isAsync)) caller.unguarded.add(id);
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
  const failuresOf = (id: string): string[] => unique([...(functions.get(id)?.entry.errors ?? []), ...(leaks.get(id) ?? [])]);

  for (const [id, { entry, callees, creates, gives }] of functions) {
    const sent = new Set(gives.filter(({ to }) => sends(to)).flatMap(({ tags }) => tags));
    const failing = [...callees].filter((callee) => failuresOf(callee).length > 0);
    const received = new Set(failing.flatMap(failuresOf));
    entry.calls = unique(failing.flatMap((callee) => functions.get(callee)?.entry.name ?? []));
    for (const tag of unique([...entry.errors, ...received, ...creates])) {
      if (tag === ANY_ERROR || entry.errors.includes(tag) || entry.errors.includes(ANY_ERROR)) continue;
      const error = errorEntry(tag);
      // What is left after `if (isErrorTag(…)) return` is not in the type of a caught error
      if (sent.has(tag) || (sent.has(ANY_ERROR) && !isHandledIn(error, entry.name))) error.sentBy.push(entry.name);
      else if (leaks.get(id)?.has(tag)) error.undeclaredBy.push(entry.name);
      else if (!isHandledIn(error, entry.name) && received.has(tag)) error.endsIn.push(entry.name);
    }
  }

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
    if (error.createdAt.length === 0) {
      problems.push({ severity: 'warning', code: 'unused-error', message: `${tag} is defined but never created.`, ...definedAt });
    }
  }

  return {
    errors: [...errors.values()].sort((a, b) => a.tag.localeCompare(b.tag)),
    functions: [...functions.values()]
      .filter(({ entry, creates }) => entry.errors.length > 0 || entry.calls.length > 0 || creates.size > 0)
      .map(({ entry }) => entry)
      .sort((a, b) => a.name.localeCompare(b.name)),
    boundaries: boundaries.sort((a, b) => a.name.localeCompare(b.name)),
    rawThrows: rawThrows.sort((a, b) => a.type.localeCompare(b.type) || a.file.localeCompare(b.file) || a.line - b.line),
    problems: problems.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line),
  };
}
