import { notFound, redirect } from 'next/navigation';
import { collectMode } from '@/lib/collect/mode';

// /order is a friendly alias for /collect. It doesn't exist while click & collect is off.
export const dynamic = 'force-dynamic';

export default function OrderAlias() {
  if (collectMode() === 'off') notFound();
  redirect('/collect');
}
