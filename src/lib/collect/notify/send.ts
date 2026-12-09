// Email (Resend) and WhatsApp (Twilio or Meta's WhatsApp Cloud API) over plain fetch,
// so there are no new npm dependencies. Each provider switches on when its keys are set
// in Vercel; without keys nothing is sent and the staff screen says what's missing.
//
//   RESEND_API_KEY             turns on email. COLLECT_EMAIL_FROM sets the sender
//                              (default "Coco Local <onboarding@resend.dev>", which can only
//                              email the Resend account's own address until a domain is verified)
//   TWILIO_ACCOUNT_SID + TWILIO_AUTH_TOKEN
//                              turn on WhatsApp via Twilio. TWILIO_WHATSAPP_FROM defaults to the
//                              sandbox number whatsapp:+14155238886
//   WHATSAPP_TOKEN + WHATSAPP_PHONE_NUMBER_ID
//                              turn on WhatsApp via Meta's Cloud API instead (WHATSAPP_GRAPH_VERSION)

export type EmailConfig = { provider: 'resend'; apiKey: string; from: string; replyTo: string | null };
export type WhatsAppConfig =
  | { provider: 'twilio'; accountSid: string; authToken: string; from: string; sandbox: boolean }
  | { provider: 'meta'; token: string; phoneNumberId: string; version: string };

export type SendResult = { ok: boolean; id?: string; error?: string; provider: string };
type Env = Record<string, string | undefined>;
type Fetch = typeof fetch;

export const SANDBOX_FROM = 'whatsapp:+14155238886';
const TIMEOUT_MS = 9000;

export function emailConfigFromEnv(env: Env, fallbackReplyTo: string | null = null): EmailConfig | null {
  const apiKey = env.RESEND_API_KEY?.trim();
  if (!apiKey) return null;
  return {
    provider: 'resend', apiKey,
    from: env.COLLECT_EMAIL_FROM?.trim() || 'Coco Local <onboarding@resend.dev>',
    replyTo: env.COLLECT_EMAIL_REPLY_TO?.trim() || fallbackReplyTo,
  };
}

export function whatsappConfigFromEnv(env: Env): WhatsAppConfig | null {
  const sid = env.TWILIO_ACCOUNT_SID?.trim(), auth = env.TWILIO_AUTH_TOKEN?.trim();
  if (sid && auth) {
    let from = env.TWILIO_WHATSAPP_FROM?.trim() || SANDBOX_FROM;
    if (!from.startsWith('whatsapp:')) from = `whatsapp:${from}`;
    return { provider: 'twilio', accountSid: sid, authToken: auth, from, sandbox: from === SANDBOX_FROM };
  }
  const token = env.WHATSAPP_TOKEN?.trim(), phoneNumberId = env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  if (token && phoneNumberId) return { provider: 'meta', token, phoneNumberId, version: env.WHATSAPP_GRAPH_VERSION?.trim() || 'v25.0' };
  return null;
}

// Plain-English hints for the errors people actually hit while setting up.
const WINDOW_HINT = ' (more than 24 hours since this phone last messaged the WhatsApp number: send it a message, then try again)';
function twilioHint(code: number, message: string) {
  if (code === 63015) return ' (this number has not joined the Twilio sandbox)';
  if (code === 63016) return WINDOW_HINT;
  if (code === 21608 || /trial/i.test(message)) return ' (Twilio trial accounts can only send stock templates to verified numbers: upgrade the account)';
  return '';
}
function metaHint(code: number) {
  if (code === 131030) return ' (add this number to the recipient list on Meta\'s WhatsApp API Setup page)';
  if (code === 131047) return WINDOW_HINT;
  if (code === 190) return ' (the WhatsApp access token has expired or is wrong: make a new one and update WHATSAPP_TOKEN in Vercel)';
  if (code === 131026) return ' (this number cannot receive WhatsApp messages)';
  return '';
}

const describe = (e: unknown) => (e instanceof Error ? (e.name === 'TimeoutError' ? 'timed out' : e.message) : String(e)).slice(0, 200);

export async function sendEmail(cfg: EmailConfig, msg: { to: string; subject: string; html: string; text: string; idempotencyKey?: string }, fetchImpl: Fetch = fetch): Promise<SendResult> {
  try {
    const res = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json',
        ...(msg.idempotencyKey ? { 'Idempotency-Key': msg.idempotencyKey.slice(0, 256) } : {}),
      },
      body: JSON.stringify({
        from: cfg.from, to: [msg.to], subject: msg.subject, html: msg.html, text: msg.text,
        ...(cfg.replyTo ? { reply_to: cfg.replyTo } : {}),
        tags: [{ name: 'feature', value: 'click-and-collect' }],
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.id) return { ok: true, id: String(data.id), provider: 'resend' };
    return { ok: false, error: String(data?.message ?? data?.error ?? `HTTP ${res.status}`).slice(0, 200), provider: 'resend' };
  } catch (e) {
    return { ok: false, error: describe(e), provider: 'resend' };
  }
}

export async function sendWhatsApp(cfg: WhatsAppConfig, toE164: string, body: string, fetchImpl: Fetch = fetch): Promise<SendResult> {
  try {
    if (cfg.provider === 'twilio') {
      const form = new URLSearchParams({ From: cfg.from, To: `whatsapp:${toE164}`, Body: body.slice(0, 1550) });
      const res = await fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(cfg.accountSid)}/Messages.json`, {
        method: 'POST',
        headers: { Authorization: `Basic ${btoa(`${cfg.accountSid}:${cfg.authToken}`)}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.sid && !data?.error_code) return { ok: true, id: String(data.sid), provider: 'twilio' };
      const message = String(data?.message ?? data?.error_message ?? `HTTP ${res.status}`);
      return { ok: false, error: `${message.slice(0, 160)}${twilioHint(Number(data?.code ?? data?.error_code), message)}`, provider: 'twilio' };
    }
    const res = await fetchImpl(`https://graph.facebook.com/${cfg.version}/${encodeURIComponent(cfg.phoneNumberId)}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: toE164.replace(/\D/g, ''), type: 'text', text: { preview_url: true, body: body.slice(0, 4000) } }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const data = await res.json().catch(() => ({}));
    const id = data?.messages?.[0]?.id;
    if (res.ok && id) return { ok: true, id: String(id), provider: 'meta' };
    return { ok: false, error: `${String(data?.error?.message ?? `HTTP ${res.status}`).slice(0, 160)}${metaHint(Number(data?.error?.code))}`, provider: 'meta' };
  } catch (e) {
    return { ok: false, error: describe(e), provider: cfg.provider };
  }
}
