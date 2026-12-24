import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore } from '../src/lib/wheel/memory-store.ts';
import { pickup, openingHours, alcoholHours } from '../src/data/collect/config.ts';
import { fixtureCatalogue } from '../src/data/collect/fixture.ts';
import { shop } from '../src/lib/shop.ts';
import { createOrder, staffAction } from '../src/lib/collect/service.ts';
import { renderOrderEmail, renderWhatsApp, waLink, escapeHtml, maskEmail, maskMobile, slotShort, slotLong } from '../src/lib/collect/notify/render.ts';
import { emailConfigFromEnv, whatsappConfigFromEnv, sendEmail, sendWhatsApp, SANDBOX_FROM, SHOP_EMAIL_FROM, RESEND_TEST_FROM } from '../src/lib/collect/notify/send.ts';
import { notifyOrder, plan } from '../src/lib/collect/notify/index.ts';
import { londonTime } from '../src/lib/collect/time.ts';

const render = { origin: 'https://preview.example', assetOrigin: 'https://cocolocal.co.uk', shop };

async function makeOrder(over = {}) {
  const now = londonTime('2026-12-09', '10:00');
  let seed = 3;
  const ctx = {
    store: new MemoryStore(() => now), now: () => now, secret: 's', ns: 'preview',
    randomInt: max => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % max; },
    catalogue: fixtureCatalogue, config: pickup, hours: openingHours, alcoholHours,
  };
  const { order } = await createOrder(ctx, {
    lines: [{ sku: 'sample-milk-semi-2pt', qty: 2 }, { sku: 'sample-lager-4x440', qty: 1, substitute: 'similar' }],
    slotStart: '2026-12-09T17:30:00.000Z', name: 'Sam <b>Patel</b>'.replace(/<\/?b>/g, ''), mobile: '07700900123',
    email: 'sam@example.com', note: 'Ring the bell <script>alert(1)</script>', ageConfirmed: true, ip: 'x', ...over,
  });
  return { ctx, order };
}

test('the customer email has the code, slot, items, total, 18+ note, demo ribbon and a tracking link', async () => {
  const { order } = await makeOrder();
  const { subject, html, text } = renderOrderEmail(order, 'received', render);
  assert.match(subject, new RegExp(`^\\[DEMO\\] We've got your order ${order.code}$`));
  assert(html.includes(order.code));
  assert(html.includes('Wednesday 9 December'));
  assert(html.includes('5:30pm–6pm'));
  assert(html.includes('Sample semi-skimmed milk') && html.includes('£3.30') && html.includes('£8.80'));
  assert(html.includes('Challenge 25'));
  assert(html.includes('DEMO ORDER'));
  assert(html.includes(`https://preview.example/collect/order/${order.code}?t=${encodeURIComponent(order.token)}`));
  assert(html.includes('https://cocolocal.co.uk/wheel/logo-640.png'), 'images come from the live site');
  assert(!html.includes('<script>'), 'customer text is escaped');
  assert(text.includes(`Order code: ${order.code}`) && text.includes('Sample total: £8.80'));
});

test('status emails change their wording and progress; the shop copy links to the staff screen', async () => {
  const { ctx, order } = await makeOrder();
  const accepted = (await staffAction(ctx, order.code, { type: 'accept' })).order;
  assert.match(renderOrderEmail(accepted, 'accepted', render).subject, /is confirmed for Wed 9 Dec, 5:30pm–6pm/);
  const ready = (await staffAction(ctx, order.code, { type: 'ready' })).order;
  assert.match(renderOrderEmail(ready, 'ready', render).html, /packed and waiting/);
  const shopCopy = renderOrderEmail(order, 'shop-new', render);
  assert(shopCopy.html.includes(`https://preview.example/admin?order=${order.code}`));
  assert(shopCopy.html.includes('Ring the bell &lt;script&gt;'), 'note is shown, escaped');
  assert(shopCopy.html.includes('tel:+447700900123'));
});

test('WhatsApp alert to the shop carries the order details and the accept link', async () => {
  const { order } = await makeOrder();
  const msg = renderWhatsApp(order, 'shop-new', render);
  assert(msg.startsWith(`🛒 *New click & collect order ${order.code}*`));
  assert(msg.includes('Sam Patel · 07700 900123'));
  assert(msg.includes('Collect *Wed 9 Dec, 5:30pm–6pm*'));
  assert(msg.includes('2 × Sample semi-skimmed milk (2 pints) £3.30'));
  assert(msg.includes('1 × Sample lager (4 x 440 ml) £5.50 🔞 · similar OK'));
  assert(msg.includes('*Total £8.80* · pay in store'));
  assert(msg.includes('Challenge 25'));
  assert(msg.includes(`Accept it: https://preview.example/admin?order=${order.code}`));
  assert(msg.includes('DEMO order'));
  assert.equal(slotShort(order), 'Wed 9 Dec, 5:30pm–6pm');
  assert.equal(slotLong(order), 'Wednesday 9 December, 5:30pm–6pm');
});

test('wa.me links, masking and escaping helpers', () => {
  assert.equal(waLink('+447483423869', 'Hi & bye'), 'https://wa.me/447483423869?text=Hi%20%26%20bye');
  assert.equal(waLink(null, 'x'), 'https://wa.me/?text=x');
  assert.equal(maskEmail('sam@example.com'), 's***@example.com');
  assert.equal(maskMobile('+447700900123'), '07*** ***123');
  assert.equal(escapeHtml(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
});

test('providers switch on from environment variables only', () => {
  assert.equal(emailConfigFromEnv({}), null);
  assert.deepEqual(emailConfigFromEnv({ RESEND_API_KEY: 're_1' }, 'shop@example.com'), { provider: 'resend', apiKey: 're_1', from: 'Coco Local <orders@cocolocal.co.uk>', replyTo: 'shop@example.com' });
  assert.equal(whatsappConfigFromEnv({}), null);
  assert.deepEqual(whatsappConfigFromEnv({ TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 't' }), { provider: 'twilio', accountSid: 'AC1', authToken: 't', from: SANDBOX_FROM, sandbox: true });
  assert.equal(whatsappConfigFromEnv({ TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 't', TWILIO_WHATSAPP_FROM: '+447000000000' }).from, 'whatsapp:+447000000000');
  assert.equal(whatsappConfigFromEnv({ WHATSAPP_TOKEN: 'x', WHATSAPP_PHONE_NUMBER_ID: '123' }).provider, 'meta');
});

test('Resend and Twilio requests have the right shape; failures are reported, not thrown', async () => {
  const calls = [];
  const fake = (status, body) => async (url, init) => { calls.push({ url, init }); return new Response(JSON.stringify(body), { status }); };
  const email = await sendEmail({ provider: 'resend', apiKey: 're_k', from: 'Coco <a@b.c>', replyTo: 'r@b.c' }, { to: 'sam@example.com', subject: 'S', html: '<p>h</p>', text: 't', idempotencyKey: 'k1' }, fake(200, { id: 'em_1' }));
  assert.deepEqual(email, { ok: true, id: 'em_1', provider: 'resend' });
  assert.equal(calls[0].url, 'https://api.resend.com/emails');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer re_k');
  assert.equal(calls[0].init.headers['Idempotency-Key'], 'k1');
  assert.deepEqual(JSON.parse(calls[0].init.body).to, ['sam@example.com']);
  assert.equal(JSON.parse(calls[0].init.body).reply_to, 'r@b.c');

  const wa = await sendWhatsApp({ provider: 'twilio', accountSid: 'AC9', authToken: 'tok', from: SANDBOX_FROM, sandbox: true }, '+447483423869', 'hello', fake(201, { sid: 'SM1', status: 'queued' }));
  assert.deepEqual(wa, { ok: true, id: 'SM1', provider: 'twilio' });
  assert.equal(calls[1].url, 'https://api.twilio.com/2010-04-01/Accounts/AC9/Messages.json');
  assert.equal(calls[1].init.headers.Authorization, `Basic ${btoa('AC9:tok')}`);
  const form = new URLSearchParams(calls[1].init.body);
  assert.equal(form.get('To'), 'whatsapp:+447483423869');
  assert.equal(form.get('From'), SANDBOX_FROM);

  const notJoined = await sendWhatsApp({ provider: 'twilio', accountSid: 'AC9', authToken: 'tok', from: SANDBOX_FROM, sandbox: true }, '+447700900123', 'x', fake(400, { code: 63015, message: 'Channel did not accept' }));
  assert.equal(notJoined.ok, false);
  assert.match(notJoined.error, /has not joined the Twilio sandbox/);
  const down = await sendEmail({ provider: 'resend', apiKey: 'k', from: 'f', replyTo: null }, { to: 'a@b.c', subject: 's', html: 'h', text: 't' }, async () => { throw new Error('network down'); });
  assert.deepEqual(down, { ok: false, error: 'network down', provider: 'resend' });
});

test('emails come from the shop\'s domain; before Resend has verified it, the test sender is tried once', async () => {
  const cfg = { provider: 'resend', apiKey: 're_k', from: SHOP_EMAIL_FROM, replyTo: null };
  const seen = [];
  const unverified = async (url, init) => {
    const body = JSON.parse(init.body);
    seen.push({ from: body.from, key: init.headers['Idempotency-Key'] });
    return body.from === SHOP_EMAIL_FROM
      ? new Response(JSON.stringify({ statusCode: 403, name: 'validation_error', message: 'The cocolocal.co.uk domain is not verified. Please, add and verify your domain on https://resend.com/domains' }), { status: 403 })
      : new Response(JSON.stringify({ id: 'em_test' }), { status: 200 });
  };
  const msg = { to: 'owner@example.com', subject: 's', html: 'h', text: 't', idempotencyKey: 'order-AB23' };
  assert.deepEqual(await sendEmail(cfg, msg, unverified), { ok: true, id: 'em_test', provider: 'resend' });
  assert.deepEqual(seen, [{ from: SHOP_EMAIL_FROM, key: 'order-AB23' }, { from: RESEND_TEST_FROM, key: 'order-AB23:test-sender' }]);

  // Any other failure is reported as it is, with no second try.
  seen.length = 0;
  const refused = async (url, init) => { seen.push(JSON.parse(init.body).from); return new Response(JSON.stringify({ message: 'API key is invalid' }), { status: 401 }); };
  assert.deepEqual(await sendEmail(cfg, msg, refused), { ok: false, error: 'API key is invalid', provider: 'resend' });
  assert.equal(seen.length, 1);

  // If the test sender can't reach that address either, the first (clearer) reason is kept.
  const both = async (url, init) => JSON.parse(init.body).from === SHOP_EMAIL_FROM
    ? new Response(JSON.stringify({ message: 'The cocolocal.co.uk domain is not verified.' }), { status: 403 })
    : new Response(JSON.stringify({ message: 'You can only send testing emails to your own email address' }), { status: 403 });
  assert.match((await sendEmail(cfg, msg, both)).error, /domain is not verified/);
});

test('who gets told: shop on new and cancelled orders, customer on every status change', async () => {
  const { order } = await makeOrder();
  const deps = { shopWhatsApp: '+447483423869', shopEmail: null };
  assert.deepEqual(plan('created', order, deps).map(j => `${j.channel}:${j.kind}`), ['whatsapp:shop-new', 'email:received']);
  assert.deepEqual(plan('accepted', order, deps).map(j => `${j.channel}:${j.kind}`), ['email:accepted', 'whatsapp:accepted']);
  assert.deepEqual(plan('cancelled', order, deps).map(j => `${j.channel}:${j.kind}`), ['whatsapp:shop-cancelled', 'email:cancelled']);
  const quiet = { ...order, customer: { ...order.customer, email: null, whatsappUpdates: false } };
  assert.deepEqual(plan('ready', quiet, deps), []);
});

test('without provider keys nothing is sent and the log says what is missing', async () => {
  const { order } = await makeOrder();
  const log = await notifyOrder('created', order, { email: null, whatsapp: null, shopWhatsApp: '+447483423869', shopEmail: null, render, now: () => new Date('2026-12-09T10:00:00Z') });
  assert.equal(log.length, 2);
  assert(log.every(e => e.ok === false && e.skipped));
  assert.equal(log[0].to, '07*** ***869');
  assert.match(log[1].error, /RESEND_API_KEY/);
});
