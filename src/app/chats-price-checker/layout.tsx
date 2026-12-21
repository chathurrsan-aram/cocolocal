import type { Metadata, Viewport } from 'next';
import './price-checker.css';

// Chat's private Deliveroo price checker. Password-protected, never indexed, not linked from the site.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: { absolute: 'Price checker · Coco Local' },
  robots: { index: false, follow: false, nocache: true },
  referrer: 'no-referrer',
  // Add to Home Screen: opens full screen with its own icon and name, like an app.
  manifest: '/chats-price-checker/manifest.webmanifest',
  appleWebApp: { capable: true, title: 'Prices', statusBarStyle: 'black' },
};

export const viewport: Viewport = { themeColor: '#16183d', viewportFit: 'cover' };

export default function PriceCheckerLayout({ children }: { children: React.ReactNode }) {
  return children;
}
