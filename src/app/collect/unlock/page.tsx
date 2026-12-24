import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { CalendarClock, Lock } from 'lucide-react';
import { collectRuntime } from '@/lib/collect/runtime';
import { gateOpenForPage } from '@/lib/collect/gate-server';
import { clockLabel, londonDayKey, longDayLabel } from '@/lib/collect/time';
import { shop } from '@/lib/shop';

export const metadata: Metadata = { title: 'Click & collect', robots: { index: false, follow: false } };

const MESSAGES: Record<string, string> = {
  '1': 'That password isn’t right. Please check it and try again.',
  busy: 'Too many tries in a minute. Please wait a moment and try again.',
};

// The screen in front of click & collect while it isn't open to everyone: before the live shop's
// public opening (staff can still get in to place a trial order), or the password in front of a
// demo on the live site. A plain form, so it works without JavaScript.
export default async function CollectUnlock({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const rt = collectRuntime();
  if (rt && (await gateOpenForPage(rt))) redirect('/collect');
  const { error } = await searchParams;
  const message = error ? MESSAGES[error] ?? MESSAGES['1'] : '';
  const hasPassword = Boolean(rt?.gate.password);
  const opensAt = rt?.gate.opensAt ? new Date(rt.gate.opensAt) : null;
  if (opensAt && !hasPassword) {
    return (
      <div className="cc-app">
        <header className="cc-top"><div className="cc-top-in"><Link className="cc-brand" href="/">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/wheel/logo-640.png" alt="Coco Local" width={150} height={21} /><span>Click &amp; collect</span></Link></div></header>
        <div className="cc-page">
          <section className="cc-gate" aria-labelledby="cc-gate-title">
            <span className="cc-gate-icon" aria-hidden="true"><CalendarClock size={26} /></span>
            <h1 id="cc-gate-title">Click &amp; collect opens <span>{longDayLabel(londonDayKey(opensAt))}</span></h1>
            <p>From {clockLabel(opensAt)} you can order here, pay online or in store, and pick it up from the counter at {shop.address}.</p>
            <p className="cc-fineprint">Shop team: sign in on the <a href="/admin">staff screen</a> to place a trial order on this device.</p>
            <p className="cc-fineprint"><Link href="/">Back to Coco Local</Link></p>
          </section>
        </div>
      </div>
    );
  }
  return (
    <div className="cc-app">
      <header className="cc-top"><div className="cc-top-in"><Link className="cc-brand" href="/">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/wheel/logo-640.png" alt="Coco Local" width={150} height={21} /><span>Click &amp; collect</span></Link></div></header>
      <div className="cc-page">
        <section className="cc-gate" aria-labelledby="cc-gate-title">
          <span className="cc-gate-icon" aria-hidden="true"><Lock size={26} /></span>
          <h1 id="cc-gate-title">Click &amp; collect is in <span>preview</span></h1>
          {hasPassword ? (
            <>
              <p>We’re trying it out before it opens to everyone. Got the password? Pop it in.</p>
              <form className="cc-form" method="post" action="/api/collect/unlock">
                <div className={`cc-field${message ? ' is-error' : ''}`}>
                  <label htmlFor="cc-gate-password">Password</label>
                  <input id="cc-gate-password" name="password" type="password" autoComplete="off" autoCapitalize="none" spellCheck={false}
                    required maxLength={200} autoFocus aria-invalid={message ? true : undefined} aria-describedby={message ? 'cc-gate-error' : undefined} />
                  {message && <p id="cc-gate-error" className="cc-field-error" role="alert">{message}</p>}
                </div>
                <button type="submit" className="cc-btn cc-btn-primary cc-btn-block">Open the preview</button>
              </form>
            </>
          ) : (
            <p>It’s open to the shop team for now. Staff can sign in on the <a href="/admin">staff screen</a> to open it on this device.</p>
          )}
          <p className="cc-fineprint"><Link href="/">Back to Coco Local</Link></p>
        </section>
      </div>
    </div>
  );
}
