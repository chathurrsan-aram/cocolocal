// Server-only helpers used by the page and the API routes.
import { cookies } from 'next/headers';
import type { NextRequest } from 'next/server';
import { authConfig, isSameOrigin, PC_COOKIE, verifyCookie } from './auth.ts';

export async function signedIn() {
  const jar = await cookies();
  return verifyCookie(jar.get(PC_COOKIE)?.value, authConfig(), new Date());
}

export function requestSignedIn(req: NextRequest) {
  return verifyCookie(req.cookies.get(PC_COOKIE)?.value, authConfig(), new Date());
}

/** Blocks cross-site posts: the request must come from a page on this site. */
export function sameOrigin(req: NextRequest) {
  return isSameOrigin(name => req.headers.get(name));
}

export function clientIp(req: NextRequest) {
  return (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || req.headers.get('x-real-ip') || 'unknown';
}

export const PRIVATE_HEADERS = {
  'Cache-Control': 'no-store, private',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
};
