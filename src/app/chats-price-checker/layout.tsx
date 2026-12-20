import type { Metadata, Viewport } from 'next';
import './price-checker.css';

// Chat's private Deliveroo price checker. Password-protected, never indexed, not linked from the site.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: { absolute: 'Price checker · Coco Local' },
  robots: { index: false, follow: false, nocache: true },
  referrer: 'no-referrer',
};

export const viewport: Viewport = { themeColor: '#16183d' };

export default function PriceCheckerLayout({ children }: { children: React.ReactNode }) {
  return children;
}
