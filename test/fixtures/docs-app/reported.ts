import { isErr, toErrorResponse } from 'faultline';
import { errorResponses } from 'faultline/openapi';
import { createRoute, describeRoute, OpenAPIHono } from '../routes-app/frameworks';
import { checkBoth, FormErrors, load, UserErrors } from './errors';

export const app = new OpenAPIHono();
app.onError((error) => toErrorResponse(error));

// In the route
app.get('/inline/:id', describeRoute({ responses: { 200: {}, ...errorResponses(UserErrors.Missing) } }), async (c) => c.json(await load('0')));

// Under a name, with a status that is written by hand
const named = createRoute({ method: 'post', path: '/named/{id}', responses: { 404: {}, ...errorResponses(FormErrors) } });
app.openapi(named, async (c) => c.json(await load('0')), () => {});

// By method and path
app.delete('/listed/:id', async (c) => c.json(await load('0')));
const operation = { responses: errorResponses([UserErrors.Missing]) };
export const document = { paths: { '/listed/{userId}': { delete: operation, get: { responses: errorResponses(FormErrors) } } } };

// Several errors at once
app.post('/form', describeRoute({ responses: errorResponses(FormErrors) }), async (c) => {
  const result = checkBoth('', '');
  return isErr(result) ? toErrorResponse(result.error) : c.json(result.value);
});
