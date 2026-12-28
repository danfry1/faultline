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

const notFound = () => E.A();
const plain = () => new Error('plain');

export async function made(id: string): Promise<void> {
  if (id === '1') throw notFound();
  if (id === '2') throw id ? E.A() : E.B();
  if (id === '3') throw await Promise.resolve(E.A());
  if (id === '4') throw (notFound() satisfies AppError);
  if (id === '5') throw plain();
  throw id ? notFound() : new Error('raw');
}

export function anyTag(error: AppError): never {
  throw error;
}
