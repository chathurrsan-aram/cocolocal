// On Vercel, the price checker is served only on *.vercel.app addresses (Vercel Authentication keeps
// those behind the owner's Vercel sign-in), never on the public custom domain. Locally it runs anywhere.
export function priceCheckerHostAllowed(host: string | null | undefined, vercelEnv: string | undefined) {
  if (!vercelEnv) return true;
  const h = String(host ?? '').toLowerCase().split(':')[0];
  return h.endsWith('.vercel.app');
}
