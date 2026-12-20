import { redirect } from 'next/navigation';
import { authConfig } from '@/lib/price-checker/auth';
import { signedIn } from '@/lib/price-checker/session';

const MESSAGES: Record<string, string> = {
  '1': 'That password isn’t right.',
  busy: 'Too many tries. Please wait ten minutes and try again.',
  off: 'The price checker isn’t switched on yet.',
};

// The password screen in front of /chats-price-checker. A plain form, so it works without JavaScript.
export default async function PriceCheckerUnlock({ searchParams }: { searchParams: Promise<{ error?: string; signed?: string }> }) {
  if (await signedIn()) redirect('/chats-price-checker');
  const { error, signed } = await searchParams;
  const cfg = authConfig();
  const message = !cfg ? MESSAGES.off : error ? MESSAGES[error] ?? MESSAGES['1'] : '';
  return (
    <div className="pc-root pc-gate">
      <form className="pc-gate-card" method="post" action="/api/price-checker/unlock">
        <p className="pc-kicker">Coco Local</p>
        <h1>Price checker</h1>
        <p className="pc-muted">Private. Your Deliveroo prices, costs and margins.</p>
        {cfg?.sample && <p className="pc-sample-note">Sample preview with made-up numbers. Password: <code>sample-prices</code></p>}
        {signed === 'out' && !message && <p className="pc-ok-note" role="status">Signed out.</p>}
        {cfg && (
          <>
            <label htmlFor="pc-password">Password</label>
            <input id="pc-password" name="password" type="password" autoComplete="current-password" autoCapitalize="none" spellCheck={false}
              required maxLength={300} autoFocus aria-invalid={message ? true : undefined} aria-describedby={message ? 'pc-gate-error' : undefined} />
          </>
        )}
        {message && <p id="pc-gate-error" className="pc-error-note" role="alert">{message}</p>}
        {cfg && <button type="submit" className="pc-btn pc-btn-primary pc-btn-wide">Open the price checker</button>}
      </form>
    </div>
  );
}
