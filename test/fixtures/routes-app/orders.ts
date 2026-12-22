import { getUser } from './errors';
import { Hono } from './frameworks';

const orders = new Hono();
orders.post('/', async (c) => c.json(await getUser('0')));
// Nearer than the one of the app that these are part of
orders.onError((_error, c) => c.json({ error: 'No order' }, 500));
export default orders;
