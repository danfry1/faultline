import type { APIRequestGenerator, Checker, Signature, Type } from '@typescript/native/sync';
import type { Node } from '@typescript/native/ast';
import { ts } from './compiler';

/**
 * Something to find out from the compiler, which is another process. `services.ask` answers
 * many of these in the time of one, so rules collect their questions for a whole file.
 */
export type Question<T> = APIRequestGenerator<T>;

type Ask<T> = (checker: Checker, type: Type) => Question<T>;

/** Keeps the answers, as most of the types in a file occur many times. */
function remembered<T>(ask: Ask<T>): Ask<T> {
  const answers = new WeakMap<Type, { readonly answer: T }>();
  return function* (checker, type) {
    const known = answers.get(type);
    if (known) return known.answer;
    const answer = yield* ask(checker, type);
    answers.set(type, { answer });
    return answer;
  };
}

const WITHOUT_MEMBERS =
  ts.TypeFlags.Any |
  ts.TypeFlags.Unknown |
  ts.TypeFlags.Never |
  ts.TypeFlags.Void |
  ts.TypeFlags.Undefined |
  ts.TypeFlags.Null |
  ts.TypeFlags.StringLike |
  ts.TypeFlags.NumberLike |
  ts.TypeFlags.BigIntLike |
  ts.TypeFlags.BooleanLike |
  ts.TypeFlags.ESSymbolLike;

export const isAny = (type: Type): boolean => (type.flags & ts.TypeFlags.Any) !== 0;

/** Whether TypeScript knows nothing about the value, as in a `catch` block. */
export const isUntyped = (type: Type): boolean => (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0;

/** Whether the type can be an error or a Result, which needs no question. An enum or `boolean` is a union too. */
export const canHaveMembers = (type: Type): boolean => type.isUnionType() || (type.flags & WITHOUT_MEMBERS) === 0;

function* membersOf(type: Type): Question<readonly Type[]> {
  const members = type.isUnionType() ? yield* type.getTypes.gen() : [type];
  return members.filter(canHaveMembers);
}

/** The strings that a value of this type can be, if it is limited to some. */
export function* literalValues(checker: Checker, type: Type): Question<string[]> {
  const members = type.isUnionType() ? yield* type.getTypes.gen() : [type];
  return members.flatMap((member) => (member.isStringLiteralType() ? [member.value] : []));
}

/** The tags of an `AppError` type, or a union of them. */
export const errorTags = remembered<string[]>(function* (checker, type) {
  const tags = new Set<string>();
  for (const member of yield* membersOf(type)) {
    // Other libraries use `_tag` too, but only an AppError has `withContext` as well
    const tag = (yield* member.getProperty.gen('withContext')) && (yield* member.getProperty.gen('_tag'));
    if (!tag) continue;
    for (const value of yield* literalValues(checker, yield* checker.getTypeOfSymbol.gen(tag))) tags.add(value);
  }
  return [...tags];
});

/** The tags a promise can reject with. Only a TypedPromise declares them. */
export const rejectionTags = remembered<string[]>(function* (checker, type) {
  const tags = new Set<string>();
  for (const member of yield* membersOf(type)) {
    if (!member.isTypeReference() || member.getSymbol()?.name !== 'TypedPromise') continue;
    const [, errors] = yield* checker.getTypeArguments.gen(member);
    if (errors) for (const tag of yield* errorTags(checker, errors)) tags.add(tag);
  }
  return [...tags];
});

/** The tags that the promises in a list can reject with. */
export const listRejectionTags = remembered<string[]>(function* (checker, type) {
  if (!canHaveMembers(type) || !type.isTypeReference() || !(yield* isList(checker, type))) return [];
  const tags = new Set<string>();
  for (const element of yield* checker.getTypeArguments.gen(type)) {
    for (const tag of yield* rejectionTags(checker, element)) tags.add(tag);
  }
  return [...tags];
});

/**
 * Error tags a call can throw or reject with. A function that returns a Result
 * does not throw its errors.
 */
export function* thrownTags(checker: Checker, signatures: readonly Signature[]): Question<string[]> {
  const tags = new Set<string>();
  for (const signature of signatures) {
    for (const tag of yield* rejectionTags(checker, yield* signature.getReturnType.gen())) tags.add(tag);
  }
  return [...tags];
}

/** The tags of the errors that a factory, or a group of them, makes. */
export const factoryTags = remembered<string[]>(function* (checker, type) {
  // `[ErrorOutput]` is a unique symbol, which TypeScript names like this
  const output = (yield* type.getProperties.gen()).find(({ name }) => name.startsWith('__@ErrorOutput@'));
  return output ? yield* errorTags(checker, yield* checker.getTypeOfSymbol.gen(output)) : [];
});

/** The tags of a factory, a group, or a list of either, as `narrowError` and `attempt` take them. */
export function* sourceTags(checker: Checker, node: Node): Question<string[]> {
  if (ts.isArrayLiteralExpression(node)) {
    const tags: string[] = [];
    for (const element of node.elements) {
      tags.push(...(yield* sourceTags(checker, ts.isSpreadElement(element) ? element.expression : element)));
    }
    return tags;
  }
  const type = yield* checker.getTypeAtLocation.gen(node);
  if (!canHaveMembers(type) || !type.isTypeReference() || !(yield* isList(checker, type))) return yield* factoryTags(checker, type);
  // A list that is kept in a variable
  const tags: string[] = [];
  for (const element of yield* checker.getTypeArguments.gen(type)) {
    for (const member of yield* membersOf(element)) tags.push(...(yield* factoryTags(checker, member)));
  }
  return tags;
}

/** How many types to look at for one question. `Window` leads to thousands, and a generic type can lead to new ones forever. */
const MAX_TYPES = 200;

/** The types in a union and in lists, such as `A` and `B` in `A | B[]`. A type like `Json` is a list of itself. */
const partsOf = remembered<readonly Type[]>(function* (checker, type) {
  const parts = new Set<Type>();
  const lists = new Set<Type>();
  const waiting = [type];
  // More are added on the way
  for (const next of waiting) {
    for (const member of yield* membersOf(next)) {
      if (!member.isTypeReference() || !(yield* isList(checker, member))) parts.add(member);
      else if (!lists.has(member) && lists.size < MAX_TYPES) {
        lists.add(member);
        waiting.push(...(yield* checker.getTypeArguments.gen(member)));
      }
    }
  }
  return [...parts];
});

/** Whether a value of this type is a Result, or a list of them, such as what `Promise.all` resolves to. */
export const containsResult = remembered<boolean>(function* (checker, type) {
  for (const part of yield* partsOf(checker, type)) {
    const discriminant = yield* part.getProperty.gen('_type');
    if (!discriminant || !(yield* part.getProperty.gen('unwrapOr'))) continue;
    const value = yield* checker.getTypeOfSymbol.gen(discriminant);
    if (value.isStringLiteralType() && (value.value === 'ok' || value.value === 'err')) return true;
  }
  return false;
});

/** Whether a value of this type is an error, a Result that may have one, or a list of either. */
export const errorCarrier = remembered<'error' | 'result' | undefined>(function* (checker, type) {
  for (const part of yield* partsOf(checker, type)) {
    if ((yield* part.getProperty.gen('withContext')) === undefined) continue;
    if (yield* part.getProperty.gen('_tag')) return 'error';
    const discriminant = yield* part.getProperty.gen('_type');
    if (discriminant && (yield* literalValues(checker, yield* checker.getTypeOfSymbol.gen(discriminant))).includes('err')) return 'result';
  }
  return undefined;
});

export interface Carrier {
  readonly kind: 'error' | 'result';
  /** The names of the properties that lead to it, which is empty for the value itself. */
  readonly path: readonly string[];
}

/** The error, or the Result that may have one, that is written when a value of this type is turned into JSON. */
export const carrierIn = remembered<Carrier | undefined>(function* (checker, type) {
  const seen = new Set<Type>();
  const waiting: { readonly type: Type; readonly path: readonly string[] }[] = [{ type, path: [] }];
  // More are added on the way, so the shortest path is found first
  for (const { type: next, path } of waiting) {
    const kind = yield* errorCarrier(checker, next);
    if (kind) return { kind, path };
    for (const part of yield* partsOf(checker, next)) {
      if (seen.has(part) || seen.size === MAX_TYPES) continue;
      seen.add(part);
      // A class such as Date decides itself what is written
      if (yield* part.getProperty.gen('toJSON')) continue;
      for (const property of yield* part.getProperties.gen()) {
        // JSON has no methods and no symbols
        if ((property.flags & ts.SymbolFlags.Method) !== 0 || property.name.startsWith('__@')) continue;
        const propertyType = yield* checker.getTypeOfSymbol.gen(property);
        if (canHaveMembers(propertyType)) waiting.push({ type: propertyType, path: [...path, property.name] });
      }
    }
  }
  return undefined;
});

export const isList = remembered<boolean>(function* (checker, type) {
  return checker.isTupleType(type) || (yield* checker.isArrayType.gen(type));
});
