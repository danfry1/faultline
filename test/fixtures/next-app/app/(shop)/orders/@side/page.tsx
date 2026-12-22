import { getUser } from '../../../../lib/users';

const ErrorBoundary = ({ children }: { children: unknown }) => <>{children}</>;
async function Safe() { return <p>{(await getUser('1')).id}</p>; }
export default function SidePage() { return <ErrorBoundary><Safe /></ErrorBoundary>; }
