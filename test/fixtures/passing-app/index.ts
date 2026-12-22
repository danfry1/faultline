import { defineErrors, throws } from 'faultline';

const FeedErrors = defineErrors('Feed', {
  Down: { status: 503, message: 'Back soon', expose: {} },
  Late: { status: 504 },
  Closed: { status: 410 },
});

export const load = throws(FeedErrors, async (id: string) => {
  if (id === '1') throw FeedErrors.Down();
  if (id === '2') throw FeedErrors.Late();
  if (id === '3') throw FeedErrors.Closed();
  return id;
});
declare const useQuery: (options: { queryFn: () => Promise<string> }) => string;

// The error leaves these, and their types do not say so
export async function awaited() {
  const item = await load('1');
  return item.length;
}
export const arrow = (id: string): Promise<string> => load(id);
export const batch = async (ids: string[]) => Promise.all(ids.map((id) => load(id)));
export async function outsideTry() {
  const item = await load('1');
  try { return JSON.parse(item) as unknown; } catch { return null; }
}
export async function rethrownLater() {
  try { return item(); } catch { return await load('2'); }
}
const item = () => 1;
export async function stored() {
  const first = load('1');
  const second = load('2');
  return [await first, await second];
}
export async function storedList() {
  const first = load('1');
  return (await Promise.all([first])).length;
}
export const mapped = async (ids: string[]) => (await Promise.all(ids.map(load))).length;
export class Client {
  async load() { return (await load('1')).length; }
}

// It does not leave these
export async function caught() {
  try { return await load('1'); } catch { return null; }
}
export const swallowed = () => load('1').catch(() => null);
export const twoHandlers = () => load('1').then((x) => x, () => null);
export const handler = () => useQuery({ queryFn: () => load('1') });
export async function storedAndCaught() {
  const first = load('1');
  try { return await first; } catch { return null; }
}
export function started() {
  void load('1');
}
