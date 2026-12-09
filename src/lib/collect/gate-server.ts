// Server components ask the same question as the API: may this browser see the shop yet?
import { cookies } from 'next/headers';
import { GATE_COOKIE, STAFF_COOKIE, verifyGate, verifySession } from './auth';
import type { CollectRuntime } from './runtime';

export async function gateOpenForPage(rt: CollectRuntime) {
  if (!rt.gate.required) return true;
  const jar = await cookies();
  const now = new Date();
  return verifyGate(jar.get(GATE_COOKIE)?.value, rt.ctx.secret, now) || verifySession(jar.get(STAFF_COOKIE)?.value, rt.ctx.secret, now, 'staff');
}
