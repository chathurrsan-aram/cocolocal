import { NextResponse, type NextRequest } from 'next/server';
import { PC_COOKIE } from '@/lib/price-checker/auth';
import { sameOrigin } from '@/lib/price-checker/session';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const res = NextResponse.redirect(new URL('/chats-price-checker/unlock?signed=out', req.url), 303);
  if (sameOrigin(req)) res.cookies.set(PC_COOKIE, '', { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 0 });
  return res;
}
