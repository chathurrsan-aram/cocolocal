import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import checks from './checks.json';

const url = 'https://script.google.com/macros/s/AKfycbyC6rOL2x6-qAeTL6-KduHPZaiXVn1RRN-rlIP2lN9vWCbXQZqe2wtcw6sQKpXhhu0/exec';
const answer = (data: unknown, status = 200) =>
  NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin || origin !== new URL(request.url).origin ||
      !request.headers.get('content-type')?.startsWith('application/json') ||
      Number(request.headers.get('content-length')) > 1800) return answer({}, 403);
  try {
    const { token, action, name, email } = await request.json();
    if (typeof token !== 'string' || !/^[a-zA-Z0-9_-]{27}$/.test(token) ||
        !checks.includes(createHash('sha256').update(token).digest('hex')) ||
        !['save','status','open'].includes(action)) return answer({}, 400);
    const proof = createHash('sha256').update('ref:' + token).digest('hex');
    const res = await fetch(url, {method:'POST', cache:'no-store', signal:AbortSignal.timeout(18000),
      body:JSON.stringify({proof, action, name, email})});
    if (res.ok) {
      const data = await res.json();
      if (['opened','invalid','waiting','ready','expired'].includes(data.state)) return answer(data);
    }
  } catch { /* Never log customer details or tokens. */ }
  return answer({}, 503);
}
