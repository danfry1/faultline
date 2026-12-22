import type { Checker, Signature, Type } from '@typescript/native/sync';
import { ts } from './compiler';

const membersOf = (type: Type): readonly Type[] => (type.isUnionType() ? type.getTypes() : [type]);

/** The tags of an `AppError` type, or a union of them. */
export function errorTags(checker: Checker, type: Type): string[] {
  const tags = membersOf(type).flatMap((member) => {
    // Other libraries use `_tag` too, but only an AppError has `withContext` as well
    const tag = member.getProperty('withContext') && member.getProperty('_tag');
    return tag
      ? membersOf(checker.getTypeOfSymbol(tag)).flatMap((t) => (t.isStringLiteralType() ? [t.value] : []))
      : [];
  });
  return [...new Set(tags)];
}

/**
 * Error tags a call can throw or reject with. Only a TypedPromise declares them:
 * a function that returns a Result does not throw its errors.
 */
export function thrownTags(checker: Checker, signatures: readonly Signature[]): string[] {
  const tags = signatures.flatMap((signature) =>
    membersOf(signature.getReturnType()).flatMap((member) => {
      if (!member.isTypeReference() || member.getSymbol()?.name !== 'TypedPromise') return [];
      const [, errors] = checker.getTypeArguments(member);
      return errors ? errorTags(checker, errors) : [];
    }),
  );
  return [...new Set(tags)];
}

/** The tags of the errors that a factory, or a group of them, makes. */
export function factoryTags(checker: Checker, type: Type): string[] {
  // `[ErrorOutput]` is a unique symbol, which TypeScript names like this
  const output = type.getProperties().find(({ name }) => name.startsWith('__@ErrorOutput@'));
  return output ? errorTags(checker, checker.getTypeOfSymbol(output)) : [];
}

export const isAny = (type: Type): boolean => (type.flags & ts.TypeFlags.Any) !== 0;
