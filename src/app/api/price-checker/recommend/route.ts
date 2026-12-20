import { NextResponse, type NextRequest } from 'next/server';
import { BridgeError, loadBoard, writeRecommendations } from '@/lib/price-checker/bridge';
import { recommendFor } from '@/lib/price-checker/model';
import { PRIVATE_HEADERS, requestSignedIn, sameOrigin } from '@/lib/price-checker/session';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

// Works out the recommended price for every item from the sheet as it is now and writes it into the
// "Recommended price" / "Why recommended" columns. Final prices and Deliveroo are never changed.
export async function POST(req: NextRequest) {
  if (!requestSignedIn(req)) return NextResponse.json({ ok: false, error: 'signed_out' }, { status: 401, headers: PRIVATE_HEADERS });
  if (!sameOrigin(req)) return NextResponse.json({ ok: false, error: 'bad_origin' }, { status: 403, headers: PRIVATE_HEADERS });
  try {
    const board = await loadBoard();
    const rows = board.items.flatMap(item => {
      const r = recommendFor(item, board.fee);
      return r ? [{ tab: item.tab, num: item.num, product: item.product, price: r.price, why: `${r.action}: ${r.why}` }] : [];
    });
    const written = await writeRecommendations(rows);
    return NextResponse.json({ ok: true, written }, { headers: PRIVATE_HEADERS });
  } catch (err) {
    const e = err instanceof BridgeError ? err : new BridgeError('failed');
    return NextResponse.json({ ok: false, error: e.code, message: e.message }, { status: 502, headers: PRIVATE_HEADERS });
  }
}
