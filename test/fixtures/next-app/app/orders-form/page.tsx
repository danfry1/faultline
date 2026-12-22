import { returning, throwing } from '../actions';

// Nothing waits for the promise, so this does not throw
export default function FormPage() {
  return <button onClick={() => { void throwing(); void returning(); }} />;
}
