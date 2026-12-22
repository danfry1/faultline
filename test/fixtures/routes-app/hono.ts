import { toErrorResponse } from 'faultline';
import { getUser } from './errors';
import { createMiddleware, Hono } from './frameworks';
import orders from './orders';

const api = new Hono();
const posts = new Hono().get('/:id', async (c) => c.json(await getUser(c.req.param('id'))));

api.use(async (_c, next) => next());
api.on(['GET', 'HEAD'], '/me', async (c) => c.json(await getUser('1')));
api.route('/posts', posts);
api.route('/orders', orders);
const session = createMiddleware(async (_c, next) => { await getUser('1'); await next(); });
const v2 = api.basePath('/v2');
v2.get('/users/:id', session, async (c) => c.json(await getUser(c.req.param('id'))));
api.onError((error, c) => toErrorResponse(error, { instance: c.req.path }));
