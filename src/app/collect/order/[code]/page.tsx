import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { normaliseOrderCode } from '@/lib/collect/service';
import OrderStatus from './OrderStatus';

export const metadata: Metadata = { title: 'Your order', robots: { index: false, follow: false } };

// The order page needs only its secret link (?t=…), so it opens from the email on any device.
export default async function OrderPage({ params }: { params: Promise<{ code: string }> }) {
  const code = normaliseOrderCode((await params).code);
  if (!code) notFound();
  return <OrderStatus code={code} />;
}
