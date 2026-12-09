import { redirect } from 'next/navigation';
import { collectRuntime } from '@/lib/collect/runtime';
import { gateOpenForPage } from '@/lib/collect/gate-server';
import CollectApp from './CollectApp';

export default async function CollectPage() {
  const rt = collectRuntime();
  if (rt && !(await gateOpenForPage(rt))) redirect('/collect/unlock');
  return <CollectApp />;
}
