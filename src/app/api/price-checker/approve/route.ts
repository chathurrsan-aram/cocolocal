import { NextResponse, type NextRequest } from 'next/server';
import { approve, BridgeError } from '@/lib/price-checker/bridge';
import { PRIVATE_HEADERS, requestSignedIn, sameOrigin } from '@/lib/price-checker/session';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

// Approve one price: writes it to column O of that row in the pricing sheet. Never touches Deliveroo.
export async function POST(req: NextRequest) {
  if (!requestSignedIn(req)) return NextResponse.json({ ok: false, error: 'signed_out' }, { status: 401, headers: PRIVATE_HEADERS });
  if (!sameOrigin(req)) return NextResponse.json({ ok: false, error: 'bad_origin' }, { status: 403, headers: PRIVATE_HEADERS });
  const b = await req.json().catch(() => null) as Record<string, unknown> | null;
  const price = Math.round(Number(b?.price) * 100) / 100;
  const num = Number(b?.num);
  const expected = b?.expected === null || b?.expected === undefined ? null : Number(b.expected);
  if (!b || typeof b.tab !== 'string' || typeof b.product !== 'string' || !Number.isInteger(num) || !(price >= 0.05 && price <= 500) || (expected !== null && !Number.isFinite(expected))) {
    return NextResponse.json({ ok: false, error: 'bad_request' }, { status: 400, headers: PRIVATE_HEADERS });
  }
  try {
    const row = await approve({ tab: b.tab, num, product: b.product, price, expected, note: typeof b.note === 'string' ? b.note.slice(0, 300) : undefined });
    return NextResponse.json({ ok: true, row }, { headers: PRIVATE_HEADERS });
  } catch (err) {
    const e = err instanceof BridgeError ? err : new BridgeError('failed');
    return NextResponse.json({ ok: false, error: e.code, message: e.message, current: e.current ?? null }, { status: e.code === 'changed' ? 409 : 502, headers: PRIVATE_HEADERS });
  }
}
