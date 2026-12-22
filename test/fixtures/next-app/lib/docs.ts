import { errorResponses } from 'faultline/openapi';
import { UserErrors } from './users';

export const document = { paths: {
  '/api/users/{id}': { put: { responses: errorResponses(UserErrors.Broken) } },
  '/api/wrapped': { get: { responses: errorResponses(UserErrors) } },
} };
