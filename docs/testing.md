# Testing

`faultline/test` has three helpers. They work with any test runner, and explain what they got instead when they fail:

```ts
import { expectErr, expectErrTag, expectOk } from 'faultline/test';

test('finds a user', () => {
  const user = expectOk(getUser('42'));
  expect(user.name).toBe('Ada');
});

test('reports a missing user', () => {
  const error = expectErrTag(getUser('missing'), 'User.NotFound');
  expect(error.data.userId).toBe('missing'); // typed as a string
});

test('reports any error', () => {
  expect(expectErr(getUser('missing')).status).toBe(404);
});
```

For code that throws, catch the error and check its tag:

```ts
import { isErrorTag } from 'faultline';

test('throws for a missing user', async () => {
  const thrown = await db.users.find('missing').catch((e: unknown) => e);
  expect(isErrorTag(thrown, UserErrors.NotFound)).toBe(true);
});
```

Check the tag and data rather than the message, so rewording a message does not break a test. If a test changes the configuration, call `resetErrorConfig()` afterwards.
