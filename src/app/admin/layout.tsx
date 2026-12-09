import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { collectMode } from '@/lib/collect/mode';
import '../collect/collect.css';
import './admin.css';

// The click & collect staff screen. Exists only where COLLECT_MODE allows it, PIN-protected, never indexed.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: { absolute: 'Orders · Coco Local staff' },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: '#0d0d43' };

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  if (collectMode() === 'off') notFound();
  return children;
}
