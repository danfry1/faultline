import { defineErrors, toErrorResponse } from 'faultline';
import { Hono } from '../routes-app/frameworks';

const ItemErrors = defineErrors('Item', { Missing: { status: 404 } });
const load = async (id: string) => {
  if (!id) throw ItemErrors.Missing();
  return { id };
};

export default new Hono()
  .get('/lost', async (c) => c.json(await load('')))
  .get('/sent', async (c) => {
    try { return c.json(await load('')); } catch (error) { return toErrorResponse(error); }
  });

// Not a route: a map has `get` too
export const cached = (cache: Map<string, () => Promise<unknown>>) => cache.get('/lost');
