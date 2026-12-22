// Run with `npm start`. Start reading in errors.ts.
import { submit } from './form';

const forms = [
  { email: 'grace@example.com', password: 'correct horse' },
  { email: 'ada@example.com', password: 'correct horse' }, // already registered
  { email: 'not-an-email', password: '1234' },
  { email: 'alan@broken.example', password: 'correct horse' }, // the database is down
];

for (const form of forms) {
  console.log(`\nSign up as ${form.email}`);
  for (const message of await submit(form)) console.log('  form shows:', message);
}
