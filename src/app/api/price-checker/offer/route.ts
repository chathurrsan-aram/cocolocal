import { NextResponse, type NextRequest } from 'next/server';
import { BridgeError, setOffer } from '@/lib/price-checker/bridge';
import { PRIVATE_HEADERS, requestSignedIn, sameOrigin } from '@/lib/price-checker/session';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

// Saves the offer text (e.g. "2 for £3", "BOGOF") into the sheet's Offer column for one row. Nothing else changes.
export async function POST(req: NextRequest) {
  if (!requestSignedIn(req)) return NextResponse.json({ ok: false, error: 'signed_out' }, { status: 401, headers: PRIVATE_HEADERS });
  if (!sameOrigin(req)) return NextResponse.json({ ok: false, error: 'bad_origin' }, { status: 403, headers: PRIVATE_HEADERS });
  const b = await req.json().catch(() => null) as Record<string, unknown> | null;
  const num = Number(b?.num);
  if (!b || typeof b.tab !== 'string' || typeof b.product !== 'string' || !Number.isInteger(num) || typeof b.offer !== 'string' || b.offer.length > 200) {
    return NextResponse.json({ ok: false, error: 'bad_request' }, { status: 400, headers: PRIVATE_HEADERS });
  }
  try {
    const offer = await setOffer({ tab: b.tab, num, product: b.product, offer: b.offer });
    return NextResponse.json({ ok: true, offer }, { headers: PRIVATE_HEADERS });
  } catch (err) {
    const e = err instanceof BridgeError ? err : new BridgeError('failed');
    return NextResponse.json({ ok: false, error: e.code, message: e.message }, { status: 502, headers: PRIVATE_HEADERS });
  }
}
