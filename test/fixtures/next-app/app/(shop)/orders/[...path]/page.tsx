import { getUser } from '../../../../lib/users';

async function Customer({ id }: { id: string }) { return <p>{(await getUser(id)).id}</p>; }
const Card = ({ id }: { id: string }) => <div><Customer id={id} /></div>;
async function save() {
  'use server';
  await getUser('1');
}
export default function OrderPage() { return <form action={save}><Card id="1" /></form>; }
