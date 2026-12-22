import { defineErrors, err, ok, throws, type Infer } from 'faultline';

const E = defineErrors('Tag', { Missing: { status: 404 } });

type Shape = { _tag: 'Circle'; r: number } | { _tag: 'Square'; side: number };
declare const loadShape: (id: string) => Promise<Shape>;

// `_tag` is a common name for a discriminant: a shape is not an error
export function parseShape(value: unknown): Shape {
  if (typeof value !== 'number') throw new TypeError('not a number');
  return { _tag: 'Circle', r: value };
}
export async function firstShape() {
  try { return await loadShape('1'); } catch { return undefined; }
}

// Returning an error, alone or in a Result, does not declare that it is thrown
export function toMissing(id: string): Infer<typeof E.Missing> {
  if (!id) throw new TypeError('no id');
  return E.Missing();
}
export const find = (id: string) => {
  if (id.length > 100) throw new RangeError('id too long');
  return id ? ok(id) : err(E.Missing());
};

export const load = throws(E.Missing, async (id: string) => {
  if (!id) throw new TypeError('no id');
  return id;
});
