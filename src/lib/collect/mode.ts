// COLLECT_MODE decides whether click & collect exists on a deployment at all.
//
//   off      nothing: /collect, /order, /admin and /api/collect answer 404
//   preview  the labelled demo: sample prices, nothing to pay, every order marked DEMO
//   live     real ordering, and only once an approved price list and every launch check pass
//
// Unset, it is off on the live site (Vercel production) and preview everywhere else
// (Vercel preview deployments and local development). Pure, so tests can call it.
export type CollectMode = 'off' | 'preview' | 'live';
type Env = Record<string, string | undefined>;

/** Vercel production, or a local production build without COLLECT_ALLOW_DEMO. */
export function isProduction(env: Env = process.env) {
  return env.VERCEL_ENV === 'production' || (!env.VERCEL_ENV && env.NODE_ENV === 'production' && !env.COLLECT_ALLOW_DEMO);
}

export function collectMode(env: Env = process.env): CollectMode {
  const raw = String(env.COLLECT_MODE ?? '').trim().toLowerCase();
  if (raw === 'off' || raw === 'preview' || raw === 'live') return raw;
  return isProduction(env) ? 'off' : 'preview';
}
