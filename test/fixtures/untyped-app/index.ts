class NotFoundError extends Error {}
export function load(id: string): string {
  if (!id) throw new Error('No id');
  if (id === '0') throw new NotFoundError(id);
  return id;
}
export function assertNever(value: never): never {
  throw new Error(`Unexpected ${String(value)}`);
}
