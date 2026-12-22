'use client';
export default function OrdersError({ error }: { error: Error }) { return <p>{error.message}</p>; }
