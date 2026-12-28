import { defineError, defineErrors } from 'faultline';

export const UserErrors = defineErrors('User', {
  NotFound: {
    code: 'USER_NOT_FOUND',
    status: 404,
    message: (data: { userId: string }) => `User ${data.userId} not found`,
  },
  Unauthorized: {
    code: 'USER_UNAUTHORIZED',
    status: 401,
  },
});

export const DuplicateUserNotFound = defineError({
  tag: 'User.NotFound',
  code: 'USER_NOT_FOUND_DUP',
  message: (data: { legacyId: string }) => `Legacy ${data.legacyId} not found`,
});

export const HttpErrors = defineErrors('Http', {
  NotFound: {
    code: 'HTTP_NOT_FOUND',
    status: 404,
    message: (data: { resource: string; id: string }) =>
      `${data.resource}:${data.id} not found`,
  },
  Forbidden: {
    code: 'HTTP_FORBIDDEN',
    status: 403,
  },
});
