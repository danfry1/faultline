import { toErrorResponse } from 'faultline';
import { getUser } from './errors';
import { Hono } from './frameworks';
import orders from './orders';

const api = new Hono();
const posts = new Hono().get('/:id', async (c) => c.json(await getUser(c.req.param('id'))));

api.use(async (_c, next) => next());
api.on(['GET', 'HEAD'], '/me', async (c) => c.json(await getUser('1')));
api.route('/posts', posts);
api.route('/orders', orders);
api.onError((error, c) => toErrorResponse(error, { instance: c.req.path }));
