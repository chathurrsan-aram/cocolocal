import { NextResponse, type NextRequest } from 'next/server';
import { BridgeError, loadBoard } from '@/lib/price-checker/bridge';
import { PRIVATE_HEADERS, requestSignedIn } from '@/lib/price-checker/session';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

// Everything the page needs, read fresh from the sheet on every call. Signed-in only.
export async function GET(req: NextRequest) {
  if (!requestSignedIn(req)) return NextResponse.json({ ok: false, error: 'signed_out' }, { status: 401, headers: PRIVATE_HEADERS });
  try {
    return NextResponse.json({ ok: true, board: await loadBoard() }, { headers: PRIVATE_HEADERS });
  } catch (err) {
    const e = err instanceof BridgeError ? err : new BridgeError('failed');
    return NextResponse.json({ ok: false, error: e.code, message: e.message }, { status: 502, headers: PRIVATE_HEADERS });
  }
}
