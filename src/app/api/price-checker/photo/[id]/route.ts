import { NextResponse, type NextRequest } from 'next/server';
import { BridgeError, photo } from '@/lib/price-checker/bridge';
import { PRIVATE_HEADERS, requestSignedIn } from '@/lib/price-checker/session';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// A packshot from the product photo folder in Drive (the sheet link refuses any other file).
// Cached by Chat's browser only, never by a shared cache.
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!requestSignedIn(req)) return new NextResponse(null, { status: 401, headers: PRIVATE_HEADERS });
  const { id } = await ctx.params;
  try {
    const p = await photo(id);
    return new NextResponse(new Uint8Array(p.bytes), {
      headers: { ...PRIVATE_HEADERS, 'Content-Type': p.type, 'Cache-Control': 'private, max-age=604800, immutable', 'X-Content-Type-Options': 'nosniff' },
    });
  } catch (err) {
    const code = err instanceof BridgeError ? err.code : 'failed';
    return new NextResponse(null, { status: code === 'bad_id' ? 400 : 404, headers: PRIVATE_HEADERS });
  }
}
