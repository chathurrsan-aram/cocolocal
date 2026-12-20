import { redirect } from 'next/navigation';
import { signedIn } from '@/lib/price-checker/session';
import PriceChecker from './PriceChecker';

export default async function PriceCheckerPage() {
  if (!(await signedIn())) redirect('/chats-price-checker/unlock');
  return <PriceChecker />;
}
