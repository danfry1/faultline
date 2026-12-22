import { defineErrors, type AppError, type Infer } from 'faultline';
import type { TypedPromise } from '../../../../faultline/src/typed-promise';

const E = defineErrors('E', {
  A: { status: 500 },
  B: { status: 500 },
});

async function declaresA(): TypedPromise<number, Infer<typeof E.A>> {
  const wrong: unknown = E.B();
  throw wrong;
}

export function notCalled(id: string): void {
  if (id === '1') throw E.A;
  const { B } = E;
  throw B;
}

export function typed(id: string): void {
  const error = E.A();
  if (id === '1') throw error;
  const failed = { error: E.B() };
  throw failed.error;
}

export function anyTag(error: AppError): never {
  throw error;
}
