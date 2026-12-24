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

/** Whether a value of this type is a Result, or a list of them. */
export const containsResult: Ask<boolean> = remembered<boolean>(function* (checker, type): Question<boolean> {
  if (!canHaveMembers(type)) return false;
  if (type.isUnionType()) {
    for (const member of yield* type.getTypes.gen()) if (yield* containsResult(checker, member)) return true;
    return false;
  }

  // What `Promise.all` resolves to
  if (type.isTypeReference() && (yield* isList(checker, type))) {
    for (const element of yield* checker.getTypeArguments.gen(type)) {
      if (yield* containsResult(checker, element)) return true;
    }
    return false;
  }

  const discriminant = yield* type.getProperty.gen('_type');
  if (!discriminant || !(yield* type.getProperty.gen('unwrapOr'))) return false;
  const value = yield* checker.getTypeOfSymbol.gen(discriminant);
  return value.isStringLiteralType() && (value.value === 'ok' || value.value === 'err');
});

/** Whether a value of this type is an error, a Result that may have one, or a list of either. */
export const errorCarrier: Ask<'error' | 'result' | undefined> = remembered(function* (checker, type): Question<'error' | 'result' | undefined> {
  for (const member of yield* membersOf(type)) {
    if (member.isTypeReference() && (yield* isList(checker, member))) {
      for (const element of yield* checker.getTypeArguments.gen(member)) {
        const carrier = yield* errorCarrier(checker, element);
        if (carrier) return carrier;
      }
      continue;
    }
    if ((yield* member.getProperty.gen('withContext')) === undefined) continue;
    if (yield* member.getProperty.gen('_tag')) return 'error';
    const discriminant = yield* member.getProperty.gen('_type');
    if (discriminant && (yield* literalValues(checker, yield* checker.getTypeOfSymbol.gen(discriminant))).includes('err')) return 'result';
  }
  return undefined;
});

export const isList = remembered<boolean>(function* (checker, type) {
  return checker.isTupleType(type) || (yield* checker.isArrayType.gen(type));
});
