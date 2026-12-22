import { toErrorResponse } from 'faultline';
import type { SignupForm } from './errors';
import { signUp } from './service';

export async function handler(request: Request): Promise<Response> {
  const result = await signUp((await request.json()) as SignupForm);

  return result.match({
    ok: (user) => Response.json(user, { status: 201 }),
    _: (error) => {
      console.log('  server log:', error.message);
      return toErrorResponse(error);
    },
  });
}
