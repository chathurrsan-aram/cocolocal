import { NextResponse, type NextRequest } from 'next/server';
import { GATE_COOKIE, gateToken } from '@/lib/wheel/gate';
import { priceCheckerHostAllowed } from '@/lib/price-checker/host';

// The Coco Wheel is password-protected for now (see src/lib/wheel/gate.ts).
// The page sends people to /wheel/unlock; the spin and status APIs refuse without the cookie.
// Staff tools (/wheel/staff, PIN-protected) and the terms and privacy pages stay reachable.
export async function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname;
  if (path.startsWith('/chats-price-checker') || path.startsWith('/api/price-checker')) {
    // Chat's price checker opens only on the private *.vercel.app links, which Vercel keeps behind his
    // Vercel sign-in. On cocolocal.co.uk it does not exist.
    if (!priceCheckerHostAllowed(req.headers.get('host'), process.env.VERCEL_ENV)) {
      return new NextResponse('Not found', { status: 404, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
    }
    return NextResponse.next();
  }
  if (req.cookies.get(GATE_COOKIE)?.value === (await gateToken())) return NextResponse.next();
  if (req.nextUrl.pathname.startsWith('/api/')) {
    return NextResponse.json({ ok: false, error: 'locked' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  }
  const url = req.nextUrl.clone();
  url.pathname = '/wheel/unlock';
  url.search = '';
  return NextResponse.redirect(url, 307);
}

export const config = { matcher: ['/wheel', '/api/wheel/spin', '/api/wheel/status', '/chats-price-checker/:path*', '/api/price-checker/:path*'] };
