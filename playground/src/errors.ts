// Shared by the server and the browser
import { defineErrors } from 'faultline';

export const SignupErrors = defineErrors('Signup', {
  InvalidField: {
    status: 422,
    message: (data: { field: 'email' | 'password'; problem: string }) => data.problem,
    expose: { field: ['email', 'password'], problem: 'string' }, // the only data a client gets
  },
  EmailTaken: {
    status: 409,
    message: (data: { email: string; existingUserId: string }) => `${data.email} is already registered`,
    expose: { email: 'string' }, // existingUserId never leaves the server
  },
});

export interface SignupForm { email: string; password: string }
export interface User { id: string; email: string }
