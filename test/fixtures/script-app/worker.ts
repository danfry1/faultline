import { save } from './notes';

declare class Worker { constructor(queue: string, work: (note: string) => Promise<void>); }
new Worker('notes', async (note) => { await save(note); });
