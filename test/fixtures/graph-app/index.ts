import { defineErrors, err, ok, throws, type AppError, type Infer, type Result } from 'faultline';

const UserErrors = defineErrors('User', { NotFound: { status: 404 }, Unauthorized: { status: 401 } });

export async function load(id: string) {
  if (!id) return err(UserErrors.Unauthorized());
  return later(id);
}
export const later = async (id: string): Promise<Result<string, Infer<typeof UserErrors.NotFound>>> =>
  id === '1' ? ok(id) : err(UserErrors.NotFound());

export const rethrow = throws([UserErrors.Unauthorized], async () => {
  throw UserErrors.Unauthorized();
});
export const widest = (): Result<string, AppError> => ok('');
export const plain = async () => (await load('1')).unwrapOr('');

export class Store {
  find() {
    return err(UserErrors.NotFound());
  }
  private hidden() {
    return err(UserErrors.NotFound());
  }
}
