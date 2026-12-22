import type { TSESLint } from '@typescript-eslint/utils';

type Meta<MessageIds extends string, Options extends readonly unknown[]> = Omit<
  TSESLint.RuleMetaData<MessageIds, unknown, Options>,
  'docs'
> & { readonly docs: { readonly description: string } };

/** A rule for ESLint and Oxlint. `create` is typed with the TypeScript syntax tree. */
export function createRule<MessageIds extends string, Options extends readonly unknown[] = []>(rule: {
  readonly name: string;
  readonly meta: Meta<MessageIds, Options>;
  create(context: Readonly<TSESLint.RuleContext<MessageIds, Options>>): TSESLint.RuleListener;
}) {
  const url = `https://danfry1.github.io/faultline/docs/linting.html#${rule.name}`;
  return { meta: { ...rule.meta, docs: { ...rule.meta.docs, url } }, create: rule.create };
}
