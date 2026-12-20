import { NextResponse, type NextRequest } from 'next/server';
import { allowAttempt, authConfig, checkPassword, PC_COOKIE, PC_DAYS, signCookie } from '@/lib/price-checker/auth';
import { clientIp, sameOrigin } from '@/lib/price-checker/session';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// A plain form POST from /chats-price-checker/unlock, so it works without JavaScript.
export async function POST(req: NextRequest) {
  const back = (path: string) => NextResponse.redirect(new URL(path, req.url), 303);
  const cfg = authConfig();
  if (!cfg) return back('/chats-price-checker/unlock?error=off');
  if (!sameOrigin(req)) return back('/chats-price-checker/unlock?error=1');
  if (!allowAttempt(clientIp(req))) return back('/chats-price-checker/unlock?error=busy');
  const form = await req.formData().catch(() => null);
  if (!checkPassword(form?.get('password'), cfg)) {
    await new Promise(r => setTimeout(r, 700));
    return back('/chats-price-checker/unlock?error=1');
  }
  const res = back('/chats-price-checker');
  res.cookies.set(PC_COOKIE, signCookie(cfg, new Date()), { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: PC_DAYS * 86400 });
  return res;
}
