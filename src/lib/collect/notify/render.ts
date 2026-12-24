// Order emails and WhatsApp messages. Pure functions: an order in, text out.
//
// Emails are table-based with inline styles so they survive Outlook, Gmail and Apple Mail.
// Images are hosted on the live site (cocolocal.co.uk), never on a preview URL, because
// preview deployments sit behind a Vercel login that email apps can't pass.
import type { Order, OrderLine } from '../service.ts';
import { formatPence } from '../basket.ts';
import { longDayLabel } from '../time.ts';
import { formatUkMobile } from '../../wheel/contact.ts';

export type EmailKind = 'received' | 'accepted' | 'ready' | 'rejected' | 'cancelled' | 'shop-new' | 'test';
export type WhatsAppKind = 'shop-new' | 'shop-cancelled' | 'accepted' | 'ready' | 'rejected' | 'test';

export type RenderContext = {
  /** Where links point: the deployment that took the order. */
  origin: string;
  /** Where email images load from: the live site. */
  assetOrigin: string;
  shop: { name: string; address: string; phone: string; telephone: string; email: string; directions: string; hours: { days: string; time: string }[] };
};

const C = {
  paper: '#fbf6ee', paper2: '#f3ebdd', card: '#ffffff', ink: '#16183d', ink2: '#3b3e63', muted: '#5f6283',
  line: '#e7e0d3', accent: '#2b54c8', accentSoft: '#e3eafb', peach: '#f5b48a', peachSoft: '#fde8d8',
  gold: '#ffdf77', navy: '#0d0d43', good: '#1c7a45', goodSoft: '#e2f3ea', bad: '#b3261e', badSoft: '#fbe4e2',
};
const DISPLAY = "'Bricolage Grotesque','Trebuchet MS',Arial,sans-serif";
const BODY = "Figtree,'Segoe UI',Helvetica,Arial,sans-serif";

export function escapeHtml(value: unknown) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));
}

export const orderLink = (order: Order, origin: string) => `${origin}/collect/order/${order.code}?t=${encodeURIComponent(order.token)}`;
export const adminLink = (order: Order, origin: string) => `${origin}/admin?order=${order.code}`;

/** "Wednesday 9 December, 12pm–12:30pm" — absolute, because emails get read later. */
export const slotLong = (order: Pick<Order, 'slot'>) => `${longDayLabel(order.slot.day)}, ${order.slot.label}`;
/** "Wed 9 Dec, 12pm–12:30pm" */
export const slotShort = (order: Pick<Order, 'slot'>) => {
  const [weekday, day, month] = longDayLabel(order.slot.day).split(' ');
  return `${weekday.slice(0, 3)} ${day} ${month.slice(0, 3)}, ${order.slot.label}`;
};

const firstName = (order: Order) => order.customer.name.split(' ')[0];
const byCard = (order: Order) => order.payment === 'card';
/** The collection fee as charged now (nothing once nothing is left to hand over). */
const feeOf = (order: Order) => ((order.itemsPence ?? order.totalPence) > 0 ? order.feePence ?? 0 : 0);
const payLine = (order: Order) => byCard(order)
  ? (order.card?.status === 'captured' ? `Paid by card: ${formatPence(order.card.capturedPence)}` : 'Paid by card: we only take the money when you collect, for what you take home')
  : 'Pay in the shop when you collect, by card or cash';
const lineActive = (l: OrderLine) => l.state !== 'unavailable' && l.state !== 'removed';
const hasAge = (order: Order) => order.lines.some(l => l.ageRestriction && lineActive(l));

/** "s***@example.com", "07*** ***123": enough for staff to recognise, not to copy. */
export function maskEmail(email: string) {
  const [user, domain] = email.split('@');
  return `${user.slice(0, 1)}***@${domain}`;
}
export function maskMobile(e164: string) {
  const local = formatUkMobile(e164);
  return `${local.slice(0, 2)}*** ***${local.slice(-3)}`;
}

// ---------------------------------------------------------------- email copy

type Copy = { subject: string; preheader: string; eyebrow: string; title: string; intro: string; tone: 'good' | 'accent' | 'bad' | 'gold' };

function copyFor(kind: EmailKind, order: Order, ctx: RenderContext): Copy {
  const name = escapeHtml(firstName(order));
  const when = slotLong(order);
  const demo = order.test ? '[DEMO] ' : '';
  switch (kind) {
    case 'received': return {
      subject: `${demo}We've got your order ${order.code}`, tone: 'accent', eyebrow: 'Order received',
      preheader: `Order ${order.code} for ${when}. We'll confirm it shortly.${byCard(order) ? ' Paid by card.' : ' You pay in the shop.'}`,
      title: `Thanks, ${name}! Your order is in.`,
      intro: byCard(order)
        ? `We'll check everything is on the shelf and confirm shortly. Your card is held for ${formatPence(order.totalPence)} and only charged when you collect, for what you take home.`
        : `We'll check everything is on the shelf and confirm shortly. You pay in the shop when you collect, by card or cash.`,
    };
    case 'accepted': return {
      subject: `${demo}Order ${order.code} is confirmed for ${slotShort(order)}`, tone: 'good', eyebrow: 'Confirmed by the shop',
      preheader: `See you ${when}. We'll let you know when it's packed.`,
      title: `Good news, ${name}. We're on it.`,
      intro: `The shop has confirmed your order and will have it packed for <strong style="color:${C.ink}">${escapeHtml(when)}</strong>.`,
    };
    case 'ready': return {
      subject: `${demo}Order ${order.code} is ready to collect`, tone: 'gold', eyebrow: 'Ready at the counter',
      preheader: byCard(order)
        ? `Come to ${ctx.shop.address.split(',')[0]} and give code ${order.code}. You've paid by card.`
        : `Come to ${ctx.shop.address.split(',')[0]}, give code ${order.code} and pay at the till.`,
      title: `It's packed and waiting, ${name}.`,
      intro: byCard(order)
        ? `Come to the counter and give your order code. You've paid by card, so there's nothing to pay at the till. We hold orders until closing on your collection day.`
        : `Come to the counter, give your order code and pay at the till. We hold orders until closing on your collection day.`,
    };
    case 'rejected': return {
      subject: `${demo}Sorry, we can't do order ${order.code}`, tone: 'bad', eyebrow: 'Order not accepted',
      preheader: order.rejectReason ? `From the shop: ${order.rejectReason}` : `Please call us on ${ctx.shop.phone}.`,
      title: `Sorry, ${name}. We can't do this one.`,
      intro: order.rejectReason
        ? `A note from the shop: <em>“${escapeHtml(order.rejectReason)}”</em> Nothing has been charged${byCard(order) ? ', and the hold on your card is released' : ''}.`
        : `Nothing has been charged${byCard(order) ? ', and the hold on your card is released' : ''}. Give us a call on ${escapeHtml(ctx.shop.phone)} and we'll help.`,
    };
    case 'cancelled': return {
      subject: `${demo}Order ${order.code} is cancelled`, tone: 'bad', eyebrow: 'Cancelled',
      preheader: `Your order for ${when} is cancelled. Nothing was charged.`,
      title: `Your order is cancelled.`,
      intro: `No problem, ${name}. Nothing was charged${byCard(order) ? ' (any hold on your card is released, which your bank can take a few days to show)' : ''} and the shop won't pack it.`,
    };
    case 'shop-new': return {
      subject: `${demo}New order ${order.code}: ${order.customer.name}, ${slotShort(order)}`, tone: 'accent', eyebrow: 'New click & collect order',
      preheader: `${order.itemCount} items, ${formatPence(order.totalPence)} ${byCard(order) ? 'paid by card' : 'to pay in the shop'}, collect ${when}. Accept it on the staff screen.`,
      title: `New order from ${escapeHtml(order.customer.name)}`,
      intro: `Open the staff screen to accept it, then pack it for <strong style="color:${C.ink}">${escapeHtml(when)}</strong>.`,
    };
    case 'test': return {
      subject: `${demo}Coco Local click & collect: test email`, tone: 'accent', eyebrow: 'Test email',
      preheader: 'If you can read this, order emails are set up.',
      title: 'Order emails are working.',
      intro: 'This is a test from the click & collect staff screen. Real order emails look like this one, with the order details below.',
    };
  }
}

const STEPS: { key: Order['status']; label: string }[] = [
  { key: 'requested', label: 'Sent' }, { key: 'accepted', label: 'Confirmed' }, { key: 'picking', label: 'Packing' }, { key: 'ready', label: 'Ready' },
];

function progress(order: Order) {
  if (!['requested', 'accepted', 'picking', 'ready', 'collected'].includes(order.status)) return '';
  const reached = order.status === 'collected' ? 3 : STEPS.findIndex(s => s.key === order.status);
  const cells = STEPS.map((s, i) => {
    const done = i <= reached;
    const dot = done
      ? `<div style="width:26px;height:26px;line-height:26px;border-radius:13px;background:${C.good};color:#fff;font:700 14px ${BODY};text-align:center;margin:0 auto">&#10003;</div>`
      : `<div style="width:22px;height:22px;border-radius:13px;border:2px solid ${C.line};background:#fff;margin:0 auto"></div>`;
    return `<td width="25%" align="center" valign="top" style="padding:0 2px">${dot}<div style="font:${done ? 700 : 500} 12px ${BODY};color:${done ? C.ink : C.muted};margin-top:6px">${s.label}</div></td>`;
  }).join('');
  return `<tr><td style="padding:4px 28px 22px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${cells}</tr></table></td></tr>`;
}

function itemsTable(order: Order) {
  const rows = order.lines.map(l => {
    const active = lineActive(l);
    const tags = [
      l.ageRestriction ? `<span style="display:inline-block;padding:1px 7px;border-radius:999px;background:${C.peachSoft};color:${C.bad};font:700 11px ${BODY}">${l.ageRestriction}+</span>` : '',
      l.state === 'unavailable' ? `<span style="font:600 12px ${BODY};color:${C.bad}">Not available, not charged</span>` : '',
      l.state === 'removed' ? `<span style="font:600 12px ${BODY};color:${C.bad}">Not sold (no ID)</span>` : '',
      l.state === 'substituted' ? `<span style="font:600 12px ${BODY};color:${C.good}">Swapped${l.staffNote ? `: ${escapeHtml(l.staffNote)}` : ' for a similar item'}</span>` : '',
      active && l.state !== 'substituted' && l.substitute === 'similar' ? `<span style="font:500 12px ${BODY};color:${C.muted}">Similar item OK if out of stock</span>` : '',
    ].filter(Boolean).join(' &nbsp;');
    const strike = active ? '' : 'text-decoration:line-through;';
    return `<tr>
<td valign="top" style="padding:12px 0;border-bottom:1px solid ${C.line};font:700 15px ${BODY};color:${C.ink};width:34px;${strike}">${l.qty}&times;</td>
<td valign="top" style="padding:12px 8px 12px 0;border-bottom:1px solid ${C.line}">
<div style="font:600 15px/1.35 ${BODY};color:${C.ink};${strike}">${escapeHtml(l.name)}</div>
<div style="font:400 13px/1.4 ${BODY};color:${C.muted}">${escapeHtml(l.packSize)}${l.qty > 1 ? ` &middot; ${formatPence(l.pricePence)} each` : ''}</div>
${tags ? `<div style="margin-top:4px">${tags}</div>` : ''}
</td>
<td valign="top" align="right" style="padding:12px 0;border-bottom:1px solid ${C.line};font:700 15px ${BODY};color:${C.ink};white-space:nowrap;${strike}">${formatPence(l.linePence)}</td>
</tr>`;
  }).join('');
  const changed = order.totalPence !== order.originalTotalPence;
  const fee = feeOf(order);
  const feeRow = fee ? `<tr><td colspan="2" style="padding:12px 0 0;font:500 14px ${BODY};color:${C.ink2}">Collection fee</td>
<td align="right" style="padding:12px 0 0;font:600 14px ${BODY};color:${C.ink2};white-space:nowrap">${formatPence(fee)}</td></tr>` : '';
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}${feeRow}
<tr><td colspan="2" style="padding:16px 0 2px;font:700 16px ${BODY};color:${C.ink}">${order.test ? 'Sample total' : 'Total'}${changed ? ` <span style="font:500 13px ${BODY};color:${C.muted}">(was ${formatPence(order.originalTotalPence)})</span>` : ''}</td>
<td align="right" style="padding:16px 0 2px;font:800 22px ${DISPLAY};color:${C.ink};white-space:nowrap">${formatPence(order.totalPence)}</td></tr>
<tr><td colspan="3" style="padding:2px 0 0;font:500 13px/1.5 ${BODY};color:${C.ink2}">${payLine(order)}.${byCard(order) ? '' : ' If the till price is lower, you pay the lower price.'}</td></tr>
</table>`;
}

function button(href: string, label: string, color = C.accent) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:0 auto"><tr><td align="center" bgcolor="${color}" style="border-radius:999px;background:${color}">
<a href="${escapeHtml(href)}" target="_blank" style="display:inline-block;padding:15px 30px;font:700 16px ${BODY};color:#ffffff;text-decoration:none;border-radius:999px">${label}</a>
</td></tr></table>`;
}

const toneColor = (tone: Copy['tone']) => ({ good: C.good, accent: C.accent, bad: C.bad, gold: C.ink }[tone]);

export function renderOrderEmail(order: Order, kind: EmailKind, ctx: RenderContext) {
  const copy = copyFor(kind, order, ctx);
  const isShop = kind === 'shop-new';
  const logo = `${ctx.assetOrigin}/wheel/logo-640.png`;
  const shopPhoto = `${ctx.assetOrigin}/images/hero.jpg`;
  const link = isShop ? adminLink(order, ctx.origin) : orderLink(order, ctx.origin);
  const cta = isShop ? 'Open the staff screen' : kind === 'rejected' || kind === 'cancelled' ? 'View order' : 'Track your order';
  const showProgress = !isShop && kind !== 'test';
  const age = hasAge(order);
  const ticketTone = kind === 'ready' ? C.gold : C.navy;
  const ticketInk = kind === 'ready' ? C.ink : '#ffffff';
  const codeInk = kind === 'ready' ? C.ink : C.gold;
  const demoRibbon = order.test
    ? `<tr><td style="background:${C.peach};padding:9px 24px;text-align:center;font:700 12px ${BODY};letter-spacing:.04em;color:${C.ink}">DEMO ORDER &middot; SAMPLE PRODUCTS AND PRICES &middot; NOTHING TO PAY</td></tr>`
    : '';
  const contact = isShop ? `<tr><td style="padding:0 28px 22px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.paper};border-radius:14px"><tr><td style="padding:16px 18px;font:500 14px/1.6 ${BODY};color:${C.ink2}">
<strong style="color:${C.ink}">${escapeHtml(order.customer.name)}</strong><br>
<a href="tel:${escapeHtml(order.customer.mobile)}" style="color:${C.accent};text-decoration:none;font-weight:700">${escapeHtml(formatUkMobile(order.customer.mobile))}</a>${order.customer.email ? `<br>${escapeHtml(order.customer.email)}` : ''}
${order.customer.note ? `<div style="margin-top:10px;padding:10px 12px;background:#fff;border-radius:10px;color:${C.ink}"><strong>Note:</strong> ${escapeHtml(order.customer.note)}</div>` : ''}
</td></tr></table></td></tr>` : '';

  const html = `<!DOCTYPE html>
<html lang="en-GB" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light only">
<title>${escapeHtml(copy.subject)}</title>
<link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@700;800&amp;family=Figtree:wght@400;500;600;700&amp;display=swap" rel="stylesheet">
<style>
body{margin:0;padding:0;background:${C.paper}}
a{color:${C.accent}}
@media (max-width:620px){
.px{padding-left:20px!important;padding-right:20px!important}
.code{font-size:40px!important;letter-spacing:.12em!important}
.title{font-size:27px!important}
.stack,.stack td{display:block!important;width:100%!important}
}
</style>
</head>
<body style="margin:0;padding:0;background:${C.paper};-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(copy.preheader)}&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.paper}"><tr><td align="center" style="padding:24px 12px 40px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background:${C.card};border-radius:22px;overflow:hidden;box-shadow:0 10px 30px rgba(22,24,61,.10)">

<tr><td style="background:${C.navy};padding:20px 28px" class="px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td><a href="${escapeHtml(ctx.origin)}/collect" style="text-decoration:none"><img src="${logo}" width="168" height="24" alt="coco local" style="display:block;width:168px;height:auto;border:0;color:#ffffff;font:800 22px ${DISPLAY}"></a></td>
<td align="right" style="font:700 12px ${BODY};letter-spacing:.08em;text-transform:uppercase;color:${C.gold}">Click &amp; collect</td>
</tr></table></td></tr>
${demoRibbon}

<tr><td style="padding:30px 28px 6px" class="px">
<div style="font:700 12px ${BODY};letter-spacing:.09em;text-transform:uppercase;color:${toneColor(copy.tone)};margin-bottom:10px">${copy.eyebrow}</div>
<h1 class="title" style="margin:0;font:800 31px/1.08 ${DISPLAY};letter-spacing:-.02em;color:${C.ink}">${copy.title}</h1>
<p style="margin:12px 0 0;font:400 16px/1.55 ${BODY};color:${C.ink2}">${copy.intro}</p>
</td></tr>

<tr><td style="padding:20px 28px 20px" class="px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${ticketTone}" style="background:${ticketTone};border-radius:18px"><tr><td style="padding:20px 22px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="stack"><tr>
<td valign="middle" style="padding:0">
<div style="font:700 11px ${BODY};letter-spacing:.12em;text-transform:uppercase;color:${ticketInk};opacity:.8">Order code</div>
<div class="code" style="font:800 46px/1.05 ${DISPLAY};letter-spacing:.16em;color:${codeInk};margin-top:4px">${order.code}</div>
</td>
<td valign="middle" align="right" style="padding:0;font:600 14px/1.5 ${BODY};color:${ticketInk}">
<div style="font:700 11px ${BODY};letter-spacing:.12em;text-transform:uppercase;opacity:.8">Collect</div>
<div style="font:700 16px/1.35 ${BODY}">${escapeHtml(longDayLabel(order.slot.day))}</div>
<div style="font:600 15px/1.35 ${BODY}">${escapeHtml(order.slot.label)}</div>
</td></tr></table>
</td></tr></table>
</td></tr>

${showProgress ? progress(order) : ''}
${contact}

<tr><td style="padding:0 28px 8px" class="px">
<div style="font:700 13px ${BODY};letter-spacing:.06em;text-transform:uppercase;color:${C.muted};padding-bottom:2px">${order.itemCount} item${order.itemCount === 1 ? '' : 's'}</div>
${itemsTable(order)}
</td></tr>

${age ? `<tr><td style="padding:14px 28px 0" class="px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.peachSoft};border-radius:14px"><tr><td style="padding:14px 16px;font:500 14px/1.5 ${BODY};color:${C.ink}"><strong>Bring photo ID for the 18+ items.</strong> We ask anyone who looks under 25 (Challenge 25). No ID, no alcohol: we'll take it off your order.</td></tr></table></td></tr>` : ''}

<tr><td style="padding:26px 28px 6px" class="px" align="center">${button(link, cta, isShop ? C.good : C.accent)}</td></tr>

${isShop ? '' : `<tr><td style="padding:22px 28px 6px" class="px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid ${C.line};border-radius:16px;overflow:hidden">
<tr><td style="padding:0;line-height:0"><img src="${shopPhoto}" width="542" alt="The Coco Local sign on High Road" style="display:block;width:100%;max-width:542px;height:auto;border:0"></td></tr>
<tr><td style="padding:16px 18px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="stack"><tr>
<td valign="top" style="padding:0 10px 10px 0;font:500 14px/1.55 ${BODY};color:${C.ink2}"><strong style="color:${C.ink};font-size:15px">Where</strong><br>${escapeHtml(ctx.shop.address)}<br><a href="${escapeHtml(ctx.shop.directions)}" style="color:${C.accent};font-weight:700;text-decoration:none">Get directions &rarr;</a></td>
<td valign="top" style="padding:0 0 10px;font:500 14px/1.55 ${BODY};color:${C.ink2}"><strong style="color:${C.ink};font-size:15px">Bring</strong><br>Your order code ${age ? 'and photo ID' : ''}<br>${byCard(order) ? 'Nothing else: you\'ve paid by card' : 'Card or cash to pay at the till'}</td>
</tr></table>
<div style="font:500 13px/1.5 ${BODY};color:${C.muted}">Free parking beside the shop. Questions? Call <a href="${escapeHtml(ctx.shop.telephone)}" style="color:${C.accent};font-weight:700;text-decoration:none">${escapeHtml(ctx.shop.phone)}</a>.</div>
</td></tr></table>
</td></tr>`}

<tr><td style="padding:26px 28px 30px" class="px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid ${C.line}"><tr><td style="padding-top:18px;font:400 12px/1.6 ${BODY};color:${C.muted}">
<strong style="color:${C.ink}">Coco Local</strong> &middot; ${escapeHtml(ctx.shop.address)}<br>
${ctx.shop.hours.map(h => `${escapeHtml(h.days)} ${escapeHtml(h.time)}`).join(' &middot; ')}<br>
${order.test ? '<strong style="color:' + C.bad + '">This is a demo order:</strong> sample products and prices, nothing is packed or charged.<br>' : ''}You're getting this because an order was placed with this address at cocolocal.co.uk.
</td></tr></table>
</td></tr>

</table>
</td></tr></table>
</body>
</html>`;

  const textLines = [
    order.test ? 'DEMO ORDER - sample products and prices, nothing to pay.' : '',
    copy.title.replace(/<[^>]+>/g, '').replace(/&#39;/g, "'").replace(/&amp;/g, '&'),
    copy.intro.replace(/<[^>]+>/g, '').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"'),
    '',
    `Order code: ${order.code}`,
    `Collect: ${slotLong(order)}`,
    `Where: ${ctx.shop.address}`,
    '',
    ...order.lines.map(l => `${l.qty} x ${l.name} (${l.packSize})  ${formatPence(l.linePence)}${lineActive(l) ? '' : ' - not charged'}`),
    feeOf(order) ? `Collection fee: ${formatPence(feeOf(order))}` : '',
    `${order.test ? 'Sample total' : 'Total'}: ${formatPence(order.totalPence)} - ${byCard(order) ? 'paid by card, taken when you collect' : 'pay in store'}`,
    age ? 'Bring photo ID for 18+ items (Challenge 25).' : '',
    '',
    `${cta}: ${link}`,
    `Questions? Call ${ctx.shop.phone}.`,
  ].filter((l, i, all) => l !== '' || (all[i - 1] ?? '') !== '');

  return { subject: copy.subject, html, text: textLines.join('\n').trim() };
}

// ---------------------------------------------------------------- WhatsApp

export function renderWhatsApp(order: Order, kind: WhatsAppKind, ctx: RenderContext) {
  const items = order.lines.map(l => {
    const off = lineActive(l) ? '' : ' ~not charged~';
    return `${l.qty} × ${l.name} (${l.packSize}) ${formatPence(l.linePence)}${l.ageRestriction ? ' 🔞' : ''}${l.substitute === 'similar' ? ' · similar OK' : ''}${off}`;
  });
  const demo = order.test ? '\n_DEMO order · sample prices · nothing to pay_' : '';
  switch (kind) {
    case 'shop-new': return [
      `🛒 *New click & collect order ${order.code}*`,
      `${order.customer.name} · ${formatUkMobile(order.customer.mobile)}`,
      `🕒 Collect *${slotShort(order)}*`,
      '',
      ...items,
      feeOf(order) ? `Collection fee ${formatPence(feeOf(order))}` : '',
      `*Total ${formatPence(order.totalPence)}* · ${byCard(order) ? 'paid by card (held, taken at collection)' : 'pay in store'}`,
      hasAge(order) ? '🔞 18+ items: check ID (Challenge 25)' : '',
      order.customer.note ? `📝 “${order.customer.note}”` : '',
      '',
      `👉 Accept it: ${adminLink(order, ctx.origin)}`,
    ].filter((l, i, all) => l !== '' || (all[i - 1] ?? '') !== '').join('\n') + demo;
    case 'shop-cancelled':
      return `❌ Order *${order.code}* was cancelled by the customer (${firstName(order)}, ${slotShort(order)}). Nothing to pack.${demo}`;
    case 'accepted':
      return `✅ *Coco Local*: your order *${order.code}* is confirmed for *${slotShort(order)}*. We'll message you when it's packed.\n\nTrack it: ${orderLink(order, ctx.origin)}${demo}`;
    case 'ready':
      return `🛍️ *Coco Local*: order *${order.code}* is ready to collect at ${ctx.shop.address.split(',')[0]}. Give your code at the counter${byCard(order) ? ' (you\'ve paid by card)' : ' and pay at the till'}.${hasAge(order) ? ' Bring photo ID for the 18+ items.' : ''}\n\nTrack it: ${orderLink(order, ctx.origin)}${demo}`;
    case 'rejected':
      return `*Coco Local*: sorry ${firstName(order)}, we can't do order *${order.code}*.${order.rejectReason ? ` “${order.rejectReason}”` : ''} Nothing has been charged. Questions? Call ${ctx.shop.phone}.${demo}`;
    case 'test':
      return `✅ *Coco Local click & collect*: WhatsApp alerts are working. New orders will arrive here.`;
  }
}

/** A wa.me link that opens WhatsApp with the message ready to send (no API needed). */
export function waLink(toE164: string | null, text: string) {
  const digits = toE164 ? toE164.replace(/\D/g, '') : '';
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}
