import { all, attemptAsync, err, gen, ok } from 'faultline';
import { SignupErrors, type SignupForm, type User } from './errors';

const users = new Map<string, User>([['ada@example.com', { id: 'u_1', email: 'ada@example.com' }]]);

async function save(email: string): Promise<User> {
  if (email.endsWith('@broken.example')) throw new Error('connect ECONNREFUSED 10.0.0.5:5432');
  const user = { id: `u_${users.size + 1}`, email };
  users.set(email, user);
  return user;
}

const checkEmail = (email: string) =>
  email.includes('@')
    ? ok(email)
    : err(SignupErrors.InvalidField({ field: 'email', problem: 'Enter a valid email' }));

const checkPassword = (password: string) =>
  password.length >= 8
    ? ok(password)
    : err(SignupErrors.InvalidField({ field: 'password', problem: 'Use 8 characters or more' }));

const checkUnused = (email: string) => {
  const existing = users.get(email);
  return existing ? err(SignupErrors.EmailTaken({ email, existingUserId: existing.id })) : ok(email);
};

// Hover over `signUp`: every error that can come out of it is in its type
export const signUp = (form: SignupForm) =>
  gen(async function* () {
    // Reports both fields at once. Each yield* stops here if there is an error
    const [email] = yield* all([checkEmail(form.email), checkPassword(form.password)]);
    yield* checkUnused(email);
    return yield* await attemptAsync(() => save(email)); // save() can throw anything
  });
