import { isErr, isErrorTag, toErrorResponse } from 'faultline';
import { errorResponses } from 'faultline/openapi';
import { describeRoute, Hono } from '../routes-app/frameworks';
import { checkBoth, FormErrors, load, UserErrors } from './errors';

const app = new Hono();
app.onError((error) => toErrorResponse(error));
declare const others: object;
const common = { 200: {}, ...errorResponses(UserErrors.Banned) };

app.get('/complete', describeRoute({ responses: errorResponses(UserErrors) }), async (c) => c.json(await load('0')));
app.get('/parts', describeRoute({ responses: { ...common, ...errorResponses(UserErrors.Missing) } }), async (c) => c.json(await load('0')));
app.get('/by-hand', describeRoute({ responses: { ...errorResponses(FormErrors), '4XX': {} } }), async (c) => c.json(await load('0')));
app.get('/default', describeRoute({ responses: { ...errorResponses(FormErrors), default: {} } }), async (c) => c.json(await load('0')));
app.get('/unknown', describeRoute({ responses: { ...errorResponses(FormErrors), ...others } }), async (c) => c.json(await load('0')));
app.get('/no-errors', describeRoute({ responses: { 200: {} } }), async (c) => c.json(await load('0')));
app.get('/no-docs', async (c) => c.json(await load('0')));
app.get('/handled', describeRoute({ responses: errorResponses(UserErrors.Missing) }), async (c) => {
  try {
    return c.json(await load('0'));
  } catch (error) {
    if (isErrorTag(error, UserErrors.Banned)) return c.json('banned', 403);
    throw error;
  }
});
app.post('/both', describeRoute({ responses: errorResponses(FormErrors, { combined: true }) }), async (c) => {
  const result = checkBoth('', '');
  return isErr(result) ? toErrorResponse(result.error) : c.json(result.value);
});

// The same route in two apps
app.get('/twice', async (c) => c.json(await load('0')));
const second = new Hono();
second.get('/twice', async (c) => c.json(await load('0')));
export const document = { paths: { '/twice': { get: { responses: errorResponses(FormErrors) } }, '/gone': { get: { responses: errorResponses(FormErrors) } } } };
