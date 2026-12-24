import type { Metadata } from 'next';
import Link from 'next/link';
import { shop } from '@/lib/shop';

// Privacy notice for click & collect orders. It lives under /collect, so it only exists
// where click & collect does (see COLLECT_MODE) and is never indexed.
export const metadata: Metadata = { title: 'Click & collect privacy' };

export default function CollectPrivacy() {
  return (
    <section className="wrap page-intro page-prose">
      <p className="eyebrow">CLICK &amp; COLLECT</p>
      <h1>How we look after your details</h1>
      <p className="intro">
        When you order for collection, {shop.name} ({shop.address}) uses your details to get your order
        ready and hand it over. We don’t sell them, and we don’t use them for marketing.
      </p>

      <h2>What we keep</h2>
      <ul>
        <li>Your name and mobile number, so we can find your order and call if there’s a problem.</li>
        <li>Your email address, if you give one, for your order confirmation and updates.</li>
        <li>What you ordered, when you’re collecting, and any note you leave for us.</li>
        <li>If you pay online: whether the payment was held, charged or released, and how much. Your card details go straight to Stripe, so we never see or keep your card number.</li>
        <li>For orders with 18+ items: that you confirmed the person collecting is 18 or over, and whether ID was checked or the items were kept back. The law on selling alcohol needs this.</li>
      </ul>

      <h2>Who else handles them</h2>
      <p>Only to run the service, on our behalf:</p>
      <ul>
        <li>Vercel, which hosts this website.</li>
        <li>Upstash, the database where orders are saved.</li>
        <li>Stripe, which takes card payments. Stripe also keeps its own record of each payment, as the rules on payments require, under <a href="https://stripe.com/gb/privacy">its privacy policy</a>.</li>
        <li>Resend, which sends order emails.</li>
        <li>The notification service of the shop’s own phones (Apple, Google or Mozilla), which carries the new-order alert to staff: your first name, collection time and total. It’s encrypted, so the service can’t read it.</li>
        <li>WhatsApp (Meta), only if you ask for WhatsApp updates, and for the shop’s own new-order alert.</li>
      </ul>

      <h2>How long we keep them</h2>
      <p>
        Orders, with your details, are deleted automatically 30 days after the order last changed. If the
        law asks us to keep a record for longer, such as a refused alcohol sale, we keep only what it needs.
      </p>

      <h2>Your rights</h2>
      <p>
        You can ask to see, correct or delete your details, or object to how we use them. Email{' '}
        <a href={`mailto:${shop.email}`}>{shop.email}</a>, call <a href={shop.telephone}>{shop.phone}</a> or
        ask at the counter. If you’re unhappy with our answer, you can complain to the Information
        Commissioner’s Office at <a href="https://ico.org.uk/make-a-complaint/">ico.org.uk</a>.
      </p>

      <p><Link className="button secondary" href="/collect">Back to click &amp; collect</Link></p>
    </section>
  );
}
