# Testing

`faultline/test` has four helpers, which work with any test runner. For a function that returns a `Result`:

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

For code that throws, name the error or the group you expect:

```ts
import { expectThrown } from 'faultline/test';

test('throws for a missing user', async () => {
  const error = await expectThrown(() => db.users.find('missing'), UserErrors.NotFound);
  expect(error.data.userId).toBe('missing');
});
```

When something else happens, the test fails with what came instead, and the original error as the cause:

```
Expected User.NotFound, but got User.InvalidEmail: Invalid email: ada@
  data: {
    "email": "ada@"
  }
```

Check the tag and data rather than the message, so rewording a message does not break a test. If a test changes the configuration, call `resetErrorConfig()` afterwards.
