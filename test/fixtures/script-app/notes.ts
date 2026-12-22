import { defineErrors, err, ok, throws } from 'faultline';

export const NoteErrors = defineErrors('Note', { Missing: {}, Usage: {}, Full: {} });
export const find = (id: string) => (id ? ok(id) : err(NoteErrors.Missing()));
export const run = (command?: string) => (command ? find(command) : err(NoteErrors.Usage()));
export const save = throws(NoteErrors.Full, async (note: string) => {
  if (note.length > 9) throw NoteErrors.Full();
});
