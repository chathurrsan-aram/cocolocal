import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { collectMode } from '@/lib/collect/mode';
import './collect.css';

// Click & collect only exists where COLLECT_MODE allows it (off on the live site by default).
// The website links here only once it opens to customers (see src/lib/collect/public.ts); these
// pages stay out of search results, and /click-and-collect is the page for search engines.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Click & collect',
  description: 'Order from Coco Local online and collect from the counter at 210 High Road, South Benfleet.',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: '#0d0d43' };

export default function CollectLayout({ children }: { children: React.ReactNode }) {
  if (collectMode() === 'off') notFound();
  return children;
}
