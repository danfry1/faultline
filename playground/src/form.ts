import { flattenErrors, fromErrorResponse, type InferReceived, type UnexpectedError } from 'faultline';
import { SignupErrors, type SignupForm, type User } from './errors';
import { handler } from './server';

/** Sends the form, and returns the messages to show on it. */
export async function submit(form: SignupForm): Promise<string[]> {
  // In a real app: await fetch('/api/signup', …)
  const response = await handler(
    new Request('https://example.com/api/signup', { method: 'POST', body: JSON.stringify(form) }),
  );
  console.log('  response:  ', response.status, await response.clone().text());
  if (response.ok) return [`Welcome, ${((await response.json()) as User).email}!`];

  const error = await fromErrorResponse(response, SignupErrors);
  return flattenErrors(error).map(messageFor);
}

// Remove a case, and this does not compile
function messageFor(error: InferReceived<typeof SignupErrors> | UnexpectedError): string {
  switch (error._tag) {
    case 'Signup.InvalidField': return `${error.data.field}: ${error.data.problem}`;
    case 'Signup.EmailTaken': return `email: ${error.data.email} has an account. Log in instead?`;
    case 'System.Unexpected': return 'Something went wrong. Try again.';
  }
}
