import { defineErrors, fromUnknown, isErr, narrowError, type Infer, type Result } from 'faultline';

const E = defineErrors('User', { NotFound: {}, Banned: {}, Gone: {} });
type UserError = Infer<typeof E>;
declare function show(text: string): void;
declare function load(): Result<string, UserError>;
declare function check(): UserError | undefined;
declare const failed: UserError;
const GONE = 'User.Gone';

export function missesCases(error: UserError): void {
  switch (error._tag) {
    case 'User.NotFound':
      show('not found');
      break;
  }
}

export function missesInResult(): void {
  const result = load();
  if (isErr(result)) {
    switch (result.error._tag) {
      case 'User.NotFound':
        return show('not found');
      case 'User.Banned':
        return show('banned');
    }
  } else show(result.value);
}

export function missesInCatch(): void {
  try {
    show('');
  } catch (e) {
    const error = narrowError(e, E);
    switch (error._tag) {
      case 'User.NotFound':
      case 'User.Banned':
      case GONE:
        show('');
    }
  }
}

export function goesOnAsIfItSucceeded(): void {
  const error = check();
  switch (error?._tag) {
    case 'User.NotFound':
      return show('not found');
  }
  show('welcome');
}

export function logsBefore(error: UserError): void {
  console.error(error);
  switch (error._tag) {
    case 'User.NotFound':
      show('not found');
  }
  show('done');
}

export function onlyUsesTheValueAfter(result: { value: string; error: UserError }): void {
  switch (result.error._tag) {
    case 'User.Gone':
      show('gone');
  }
  show(result.value);
}

export function covers(error: UserError): void {
  switch (error._tag) {
    case 'User.NotFound':
      return show('not found');
    case 'User.Banned':
    case GONE:
      show('no access');
  }
}

export function hasDefault(error: UserError): void {
  switch (error._tag) {
    case 'User.NotFound':
      show('not found');
      break;
    default:
      show('failed');
  }
}

export function fallsBackAfter(error: UserError): string {
  switch (error._tag) {
    case 'User.NotFound':
      return 'not found';
    case 'User.Banned': {
      return 'banned';
    }
  }
  return 'failed';
}

export function passesOnAfter(error: UserError): UserError {
  switch (error._tag) {
    case 'User.NotFound':
      show('not found');
  }
  return error;
}

export function passesTheResultOnAfter(): Result<string, UserError> {
  const result = load();
  if (isErr(result)) {
    switch (result.error._tag) {
      case 'User.NotFound':
        show('not found');
    }
  }
  return result;
}

export function narrowedBefore(error: UserError): void {
  if (error._tag === 'User.Gone' || error._tag === 'User.Banned') return;
  switch (error._tag) {
    case 'User.NotFound':
      show('not found');
  }
}

export function startsWithAFallback(error: UserError): void {
  let text = 'failed';
  const state = { retry: true };
  switch (error._tag) {
    case 'User.NotFound':
      text = 'not found';
  }
  show(text);
  switch (error._tag) {
    case 'User.Banned':
      state.retry = false;
  }
  show(String(state.retry));
}

export function otherSwitches(shape: { _tag: 'circle' } | { _tag: 'square' }, code: string, thrown: unknown): void {
  switch (shape._tag) {
    case 'circle':
      show('round');
  }
  switch (code) {
    case 'a':
      show('a');
  }
  switch (fromUnknown(thrown)._tag) {
    case 'User.NotFound':
      show('not found');
  }
  switch (failed._tag) {
    case code:
      show('dynamic');
  }
}
