// Who hears about what. Called after an order changes; never blocks the change itself.
import type { NotificationEntry, Order } from '../service.ts';
import { renderOrderEmail, renderWhatsApp, maskEmail, maskMobile, type EmailKind, type RenderContext, type WhatsAppKind } from './render.ts';
import { sendEmail, sendWhatsApp, type EmailConfig, type WhatsAppConfig } from './send.ts';

export type NotifyEvent = 'created' | 'accepted' | 'ready' | 'rejected' | 'cancelled';

export type NotifyDeps = {
  email: EmailConfig | null;
  whatsapp: WhatsAppConfig | null;
  /** The shop's WhatsApp number for new-order alerts (E.164). */
  shopWhatsApp: string | null;
  /** Optional copy of new orders by email. */
  shopEmail: string | null;
  render: RenderContext;
  now: () => Date;
  fetchImpl?: typeof fetch;
};

type Job = { channel: 'email'; kind: EmailKind; to: string } | { channel: 'whatsapp'; kind: WhatsAppKind; to: string };

export function plan(event: NotifyEvent, order: Order, deps: Pick<NotifyDeps, 'shopWhatsApp' | 'shopEmail'>): Job[] {
  const jobs: Job[] = [];
  const { email, mobile, whatsappUpdates } = order.customer;
  const customerEmail = (kind: EmailKind) => { if (email) jobs.push({ channel: 'email', kind, to: email }); };
  const customerWhatsApp = (kind: WhatsAppKind) => { if (whatsappUpdates) jobs.push({ channel: 'whatsapp', kind, to: mobile }); };
  switch (event) {
    case 'created':
      if (deps.shopWhatsApp) jobs.push({ channel: 'whatsapp', kind: 'shop-new', to: deps.shopWhatsApp });
      customerEmail('received');
      if (deps.shopEmail) jobs.push({ channel: 'email', kind: 'shop-new', to: deps.shopEmail });
      break;
    case 'accepted': customerEmail('accepted'); customerWhatsApp('accepted'); break;
    case 'ready': customerEmail('ready'); customerWhatsApp('ready'); break;
    case 'rejected': customerEmail('rejected'); customerWhatsApp('rejected'); break;
    case 'cancelled':
      if (deps.shopWhatsApp) jobs.push({ channel: 'whatsapp', kind: 'shop-cancelled', to: deps.shopWhatsApp });
      customerEmail('cancelled');
      break;
  }
  return jobs;
}

export async function notifyOrder(event: NotifyEvent, order: Order, deps: NotifyDeps): Promise<NotificationEntry[]> {
  const jobs = plan(event, order, deps);
  return Promise.all(jobs.map(async (job): Promise<NotificationEntry> => {
    const at = deps.now().toISOString();
    if (job.channel === 'email') {
      const to = maskEmail(job.to);
      if (!deps.email) return { at, channel: 'email', kind: job.kind, to, ok: false, skipped: true, error: 'Email is not set up (RESEND_API_KEY)' };
      const msg = renderOrderEmail(order, job.kind, deps.render);
      const res = await sendEmail(deps.email, { to: job.to, ...msg, idempotencyKey: `collect-${order.ns}-${order.code}-${job.kind}-${job.to}` }, deps.fetchImpl);
      return { at, channel: 'email', kind: job.kind, to, ok: res.ok, provider: res.provider, ...(res.id ? { id: res.id } : {}), ...(res.error ? { error: res.error } : {}) };
    }
    const to = maskMobile(job.to);
    if (!deps.whatsapp) return { at, channel: 'whatsapp', kind: job.kind, to, ok: false, skipped: true, error: 'WhatsApp is not set up (no WhatsApp keys in Vercel)' };
    const res = await sendWhatsApp(deps.whatsapp, job.to, renderWhatsApp(order, job.kind, deps.render), deps.fetchImpl);
    return { at, channel: 'whatsapp', kind: job.kind, to, ok: res.ok, provider: res.provider, ...(res.id ? { id: res.id } : {}), ...(res.error ? { error: res.error } : {}) };
  }));
}
