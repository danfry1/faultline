import { defineErrors, isErrorTag } from 'faultline';

const UserErrors = defineErrors('User', { NotFound: { status: 404 } });

export function describe(e: unknown): string {
  if (isErrorTag(e, 'User.NotFound')) return 'known';
  // Defined by another service
  if (isErrorTag(e, 'Stock.SoldOut')) return 'elsewhere';
  if (isErrorTag(e, 'User.NotFond')) return 'misspelled';
  throw UserErrors.NotFound();
}

export const broken: number = missing;
export const alsoBroken: number = 'text';
