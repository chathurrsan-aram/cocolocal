# Click & collect

Order online, pay in store, collect from the counter. This is a **demo** for now: sample items and
prices, nothing is charged, and every order is marked DEMO. Live ordering waits for a dated,
shop-approved collection price list.

| Address | What it is |
| --- | --- |
| `/collect` (and `/order`, which redirects there) | The customer shop: basket, collection time, details, review |
| `/collect/order/CODE` | The customer's order page. It updates as the shop works on the order |
| `/admin` | The staff orders screen (staff PIN). New orders chime and pop up |
| `/collect/privacy` | Privacy notice for customers, linked from the details step |
| `/api/collect/...` | The API behind all of the above |

`/click-and-collect` is separate: a public "coming soon" page for social posts. It takes no orders and
collects no details, and the site checks fail the build if it links to `/collect` before launch.

None of the `/collect` addresses are linked from the main site, in the sitemap or indexed. `scripts/check-site.mjs`
fails the build if that changes.

## Modes: `COLLECT_MODE`

| Value | What happens |
| --- | --- |
| `off` | Every address above answers 404 |
| `preview` | The labelled demo |
| `live` | Real ordering, but only once Redis is connected and an approved price list is in `src/data/collect/approved.ts`. Until then customers see "not ready" |

Not set, it is **off on the live site** (cocolocal.co.uk) and **preview everywhere else** (Vercel
preview links, local development). So merging this changes nothing on cocolocal.co.uk until someone
sets `COLLECT_MODE` there.

## What works with no set-up at all

On a Vercel preview link, everything works with no keys: ordering, the order page, the staff
screen (demo PIN **2468**), accepting, packing, Challenge 25 and the email preview. Without keys:

- orders are kept in the server's memory. Vercel can run more than one copy of the server and shuts
  idle ones down, so an order can be missing from the staff screen or disappear. Connect Redis for a
  demo you can rely on;
- emails and WhatsApp messages are logged on each order as "Not sent", with the reason. Staff can
  still message the customer and the shop phone from the order with one tap (wa.me links).

## Environment variables (Vercel → Settings → Environment Variables)

Never put keys in the code or in chat. After adding or changing one, redeploy.

| Variable | Needed for | Notes |
| --- | --- | --- |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | Saving orders | Added for you when you connect Upstash Redis in Vercel's Storage tab. `UPSTASH_REDIS_REST_URL`/`_TOKEN` also work |
| `RESEND_API_KEY` | Emails | From resend.com. With the default sender, Resend only delivers to the email address the Resend account was made with, until a domain is verified |
| `COLLECT_EMAIL_FROM` | Emails from your own domain | e.g. `Coco Local <orders@cocolocal.co.uk>` once that domain is verified in Resend |
| `COLLECT_EMAIL_REPLY_TO` | Optional | Where customer replies go. Defaults to the shop email |
| `COLLECT_SHOP_EMAIL` | Optional | Sends the shop a copy of every new order |
| `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` | WhatsApp alerts (Meta) | From developers.facebook.com → your app → WhatsApp → API Setup. Use the Phone number ID, not the number |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM` | WhatsApp alerts (Twilio) | Alternative to Meta. Free trial accounts can't send custom text |
| `COLLECT_SHOP_WHATSAPP` | Optional | Number that gets new-order alerts. Defaults to the shop phone, 07483 423869. `off` turns alerts off |
| `COLLECT_STAFF_PIN` | Staff sign-in | 4 to 8 digits. Required on the live site. Preview links use 2468 if it isn't set |
| `COLLECT_GATE_PASSWORD` | Optional | Asks customers for a password before they can see the shop. A demo on the live site is always locked: with this set, people with the password get in; without it, only signed-in staff do |
| `COLLECT_SECRET` | Optional | Signs the staff and gate cookies. Falls back to `WHEEL_SECRET`, then to a key made from the Redis token |
| `COLLECT_MODE` | Optional | See above |

## WhatsApp: the 24-hour rule (Meta)

Meta only delivers free-form messages, like the order alert, within **24 hours of the shop phone's
last message to the WhatsApp business number**. If alerts stop arriving, send any message from the
shop phone to that number and try again. The staff screen explains this when it happens.

Meta's first access token lasts 24 hours. For anything longer, make a permanent one: in Meta's
Business settings, add a System user (Admin), give it the app with full control, then Generate
token with the `whatsapp_business_messaging` and `whatsapp_business_management` permissions and
"Never" as expiry. Put it in `WHATSAPP_TOKEN` and redeploy.

"Sent" in the order's message log means the provider accepted the message. Meta can still drop it
later, for example when the 24 hours have passed.

## Trying it

1. Open `/collect` on a preview link, add a few items (try the lager for Challenge 25), choose a
   time and enter your own mobile and email.
2. Open `/admin` in another tab or on another device, sign in with the PIN and turn on alerts.
3. Accept, pack (tick, swap or mark items as unavailable), mark ready, then collected. The
   customer's order page and emails follow each step.
4. The gear icon on `/admin` shows what's set up and has test buttons for email and WhatsApp.

## If Redis can't be reached

On a preview link, the demo then keeps orders in memory and the gear panel on `/admin` says
"Can't reach the database" with the error code. Live mode never does this. Vercel's runtime logs
show the details.

On 9 December 2026 this happened because `KV_REST_API_URL` pointed at an Upstash database that
didn't exist. Vercel's functions reported it as `getaddrinfo EBUSY`, while a direct DNS query said
`ENOTFOUND`. To fix it, open the project in Vercel, then the **Storage** tab:

1. If an Upstash Redis database is listed, open it and connect it to this project (Production,
   Preview and Development).
2. If none is listed, choose **Create Database**, then **Upstash for Redis** on the free plan, and
   connect it to this project.
3. If Vercel says the variables already exist, delete the old ones first under Settings →
   Environment Variables (`KV_URL`, `KV_REST_API_URL`, `KV_REST_API_TOKEN`,
   `KV_REST_API_READ_ONLY_TOKEN`, `REDIS_URL`, whichever are there), then connect again. Leave the
   prefix setting alone, so the names stay `KV_REST_API_URL` and `KV_REST_API_TOKEN`.
4. Redeploy. The gear panel on `/admin` should no longer say "Can't reach the database".

The cash and carry list ticks (`/api/list`) use the same database, so they start syncing again too.

## Turning it off

Set `COLLECT_MODE=off` and redeploy, or revert the pull request. Nothing else on the site depends
on it.

## Before going live (not done yet)

Checked 24 December 2026: the demo works end to end (order, staff screen, accept to collected),
but Redis still isn't reachable on the live site (`/api/list` answers 503), and online payment
(Stripe) isn't built, so customers pay in store.


- A dated, shop-approved collection price list (per item: price, pack, availability, allergens) in
  `src/data/collect/approved.ts`.
- Redis connected, `COLLECT_STAFF_PIN` set, emails from the shop's own domain, a permanent WhatsApp
  token.
- Decisions still open in the brief: online payment, slot rules, no-shows, data retention.
- Check the privacy notice (`src/app/collect/privacy/page.tsx`) names the business as it is
  registered, and update its list of services if any change.
- When live, point `/click-and-collect` at `/collect` and update the site checks to match.
