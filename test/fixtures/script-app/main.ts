import { run } from './notes';

const result = run('1');
if (result._type === 'err') {
  if (result.error._tag === 'Note.Usage') console.error('Usage: notes <id>');
  else console.error(result.error.message);
}
