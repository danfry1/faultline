import { describe, expect, test } from 'bun:test';
import { all, defineErrors, err, ok, throws } from '../src/index';
import { expectErr, expectErrTag, expectOk, expectThrown } from '../src/test';

const UserErrors = defineErrors('User', {
  NotFound: { status: 404, message: (data: { userId: string }) => `User ${data.userId} not found` },
  Unauthorized: { status: 401 },
});

// Without an annotation, as most functions are written
const getUser = (id: string) => {
  if (id === 'missing') return err(UserErrors.NotFound({ userId: id }));
  if (id === 'secret') return err(UserErrors.Unauthorized());
  return ok({ name: 'Ada' });
};
const loadUser = throws(UserErrors, async (id: string) => getUser(id).unwrap());

/** The error that a failed expectation throws. */
function failureOf(run: () => unknown): Error {
  try {
    run();
  } catch (error) {
    return error as Error;
  }
  throw new Error('The expectation did not fail');
}

describe('results', () => {
  test('return the typed value or error', () => {
    const name: string = expectOk(getUser('1')).name;
    const tag: 'User.NotFound' | 'User.Unauthorized' = expectErr(getUser('secret'))._tag;
    const userId: string = expectErrTag(getUser('missing'), 'User.NotFound').data.userId;
    expect([name, tag, userId]).toEqual(['Ada', 'User.Unauthorized', 'missing']);
    expect(expectErrTag(all([getUser('missing'), getUser('1')]), 'System.Combined').data.errors[0]?.index).toBe(0);
    // @ts-expect-error -- not one of its errors
    expect(() => expectErrTag(getUser('missing'), 'User.Banned')).toThrow();
  });

  test('describe what came instead', () => {
    const notOk = failureOf(() => expectOk(getUser('missing')));
    expect(notOk.message).toBe('Expected ok, but got User.NotFound: User missing not found\n  data: {\n    "userId": "missing"\n  }');
    expect(notOk.cause).toMatchObject({ _tag: 'User.NotFound' });
    expect(failureOf(() => expectErrTag(getUser('secret'), 'User.NotFound')).message).toStartWith('Expected User.NotFound, but got User.Unauthorized');
    expect(failureOf(() => expectErrTag(getUser('1'), 'User.NotFound')).message).toContain('"name": "Ada"');
  });

  test('describe values that have no JSON', () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(failureOf(() => expectErr(ok(undefined))).message).toBe('Expected an error, but got ok: undefined');
    for (const value of [1n, circular, () => 1, Symbol('x')]) {
      expect(failureOf(() => expectErr(ok(value))).message).toStartWith('Expected an error, but got ok: ');
    }
    expect(failureOf(() => expectErr(ok('x'.repeat(10_000)))).message.length).toBeLessThan(600);
  });
});

describe('expectThrown', () => {
  test('returns the typed error that was thrown', async () => {
    const rejected = await expectThrown(() => loadUser('missing'), UserErrors.NotFound);
    const userId: string = rejected.data.userId;
    const thrown = expectThrown(() => getUser('secret').unwrap(), UserErrors);
    const tag: 'User.NotFound' | 'User.Unauthorized' = thrown._tag;
    const never = expectThrown(() => { throw UserErrors.Unauthorized(); }, UserErrors.Unauthorized);
    expect([userId, tag, never.status]).toEqual(['missing', 'User.Unauthorized', 401]);
  });

  test('fails if something else is thrown, or nothing', async () => {
    const cause = new TypeError('boom');
    const native = failureOf(() => expectThrown(() => { throw cause; }, UserErrors.NotFound));
    expect(native).toMatchObject({ message: 'Expected User.NotFound, but got TypeError: boom', cause });
    expect(failureOf(() => expectThrown(() => 1, UserErrors)).message)
      .toBe('Expected one of User.NotFound, User.Unauthorized, but nothing was thrown. Returned: 1');
    expect(failureOf(() => expectThrown(() => { throw UserErrors.NotFound; }, UserErrors.NotFound)).message)
      .toBe('Expected User.NotFound, but got the definition of User.NotFound, which was not called');
    await expect(expectThrown(() => loadUser('secret'), UserErrors.NotFound)).rejects.toThrow('but got User.Unauthorized');
    await expect(expectThrown(() => loadUser('1'), UserErrors.NotFound)).rejects.toThrow('nothing was thrown');
  });
});
