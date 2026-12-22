import type * as TS from '@typescript/native/ast';
import { ts } from './compiler';

/** The expression inside `(x)`, `x as T`, `x satisfies T` and `x!`. */
export function unwrap(node: TS.Expression): TS.Expression {
  return ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node)
    ? unwrap(node.expression)
    : node;
}

export const isText = (node: TS.Node): node is TS.StringLiteral | TS.NoSubstitutionTemplateLiteral =>
  ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node);

export const isFunctionLiteral = (node: TS.Node): boolean => ts.isArrowFunction(node) || ts.isFunctionExpression(node);

export const nameText = (name: TS.Node | undefined): string | undefined =>
  name && (ts.isIdentifier(name) || isText(name) || ts.isPrivateIdentifier(name)) ? name.text : undefined;

export const nameOf = (node: TS.Node): TS.Node | undefined => ('name' in node ? (node.name as TS.Node | undefined) : undefined);

export function property(node: TS.Expression | undefined, name: string): TS.Expression | undefined {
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
