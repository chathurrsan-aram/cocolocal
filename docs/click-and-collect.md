# Click & collect

Order online with the shop's own prices and pictures, pay online by card or in store, and collect
from the counter at 210 High Road. A collection fee (30p, `pickup.collectionFeePence`) is added to
every order, card or in store.

| Address | What it is |
| --- | --- |
| `/collect` (and `/order`, which redirects there) | The customer shop: basket, collection time, details, review, card payment |
| `/collect/order/CODE` | The customer's order page. It updates as the shop works on the order |
| `/admin` | The staff orders screen (staff PIN). Also a phone app ("Coco orders") with lock-screen alerts |
| `/collect/privacy` | Privacy notice for customers, linked from the details step |
| `/api/collect/...` | The API behind all of the above |

`/click-and-collect` is the public page for social posts and search engines. It takes no orders.
Until click & collect is live it says "coming soon"; on the live shop it says when it opens, then,
from the opening time, links to `/collect`. The website's header and homepage get a "Click & collect"
button at the same moment (`src/components/CollectOpen.tsx`). `scripts/check-site.mjs` fails the
build if anything links to `/collect` while it isn't live, or to `/admin` or `/order` ever. None of
the `/collect` addresses are in the sitemap or indexed.

## Modes: `COLLECT_MODE`

| Value | What happens |
| --- | --- |
| `off` | Every address above answers 404, and the website shows no button |
| `preview` | The labelled test site: every order is marked DEMO and nothing is charged |
| `live` | Real ordering at the till prices in `src/data/collect/approved.ts`, once Redis and the staff PIN are set. Until then customers see "not ready" |

Not set, it is **off on the live site** (cocolocal.co.uk) and **preview everywhere else** (Vercel
preview links, local development). So merging changes nothing on cocolocal.co.uk until someone
sets `COLLECT_MODE=live` there and redeploys.

## Opening day: staff first, then everyone

On the live shop, customers can order from `launchCalendar.publicFrom` in
`src/data/collect/config.ts` (Sunday 27 December 2026, 9am). Before then:

- `/collect` shows "Click & collect opens Sunday 27 December" to customers, and no website button;
- staff signed in on `/admin` on the same device can place a real order, to try the whole thing
  with a real card (refund it afterwards in the Stripe dashboard: Payments, the payment, Refund).

`COLLECT_PUBLIC_FROM` moves the opening without a code change: an ISO time such as
`2026-12-27T09:00:00Z`, or `now` to open at once. Redeploy after changing it.

## Card payments (Stripe)

Card payment uses Stripe's hosted Checkout, so card details never touch this site. The card is
**held** at checkout and **charged when the order is collected**, only for what's handed over (if
items are swapped, unavailable or refused at Challenge 25, the charge is lower). Rejected, cancelled
and not-collected orders are released, so nothing is charged. If Stripe won't take the charge at
the counter, the staff screen offers to release the hold and take payment at the till instead. It
checks with Stripe first, so a card that was charged after all is never charged twice.

- The key: `STRIPE_SECRET_KEY` for **Production only**, a live key (`sk_live_` or a restricted
  `rk_live_`). It's only used when `COLLECT_MODE=live`; a live key never runs anywhere else. A
  restricted key needs **Checkout Sessions: Write**, **PaymentIntents: Write** and **Webhook
  Endpoints: Write**. The site checks this itself (without making a payment) when the staff
  screen is open, at most every 6 hours, logs `[collect] Stripe live key check: ...` in Vercel's runtime logs, and the gear
  panel on `/admin` shows the result and has a "Check the key now" button.
- The webhook: the live site creates its own Stripe webhook (`/api/collect/stripe/webhook`) the
  first time it needs it. The order page and the staff screen also ask Stripe directly, so a lost
  event never loses an order.
- Card orders wait off the staff screen ("N customers paying by card") until the card is held.
  Unfinished payments expire after about 30 minutes.
- Vapes: baskets with vapes can be paid by card too (the shop's choice, 24 Dec 2026), with the
  same 18+ confirmation and ID check at collection. E-cigarettes are on Stripe's restricted list,
  so if Stripe objects, set `COLLECT_VAPES_BY_CARD=0` and redeploy: those baskets then pay in store.
- A Stripe hold lasts 7 days, longer than any collection slot (today plus two days).

## Phone alerts for staff

Open `/admin` on the shop phone, sign in, and tap **Turn on alerts**. New orders then pop up with
the phone's notification sound, also with the screen locked, and the page chimes every 20 seconds
until someone opens the order. Alerts use Web Push with keys made from the site's secret, so there
is nothing to sign up for.

- **Android (Chrome)**: works in the browser. If alerts stop, check battery saver isn't
  restricting Chrome.
- **iPhone or iPad (iOS 16.4 or later)**: Safari only allows alerts for Home Screen apps. Tap
  Share, then Add to Home Screen, open **Coco orders** from there, sign in and turn alerts on.
  iPhone alerts follow the ringer switch and Focus, so keep the ringer on and allow Coco orders in
  any Focus.
- **Computer**: alerts show while the browser is open.

The gear panel lists every device with alerts on, can send a test alert, remove a device, and keep
the screen on while the page is open.

## Emails

Emails go through Resend from `Coco Local <orders@cocolocal.co.uk>`, with replies to the shop
email. The domain needs Resend's DNS records (DKIM and the `send` return path) at Namecheap, where
cocolocal.co.uk's DNS lives. Don't add Resend's receiving (MX) record: it would replace the shop's
email forwarding. Until the domain is verified, the site falls back to Resend's test sender, which
only reaches the Resend account's own address.

## Environment variables (Vercel → Settings → Environment Variables)

Never put keys in the code or in chat. After adding or changing one, redeploy.

| Variable | Needed for | Notes |
| --- | --- | --- |
| `COLLECT_MODE` | Going live | `live` on Production. See above |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | Saving orders | Added for you when you connect Upstash Redis in Vercel's Storage tab. `UPSTASH_REDIS_REST_URL`/`_TOKEN` also work |
| `COLLECT_STAFF_PIN` | Staff sign-in | 4 to 8 digits. Required on the live site. Preview links use 2468 if it isn't set |
| `STRIPE_SECRET_KEY` | Card payments | Live key, Production only. See "Card payments" |
| `RESEND_API_KEY` | Emails | From resend.com, with sending access for cocolocal.co.uk |
| `COLLECT_EMAIL_FROM` | Optional | Defaults to `Coco Local <orders@cocolocal.co.uk>` |
| `COLLECT_EMAIL_REPLY_TO` | Optional | Where customer replies go. Defaults to the shop email |
| `COLLECT_SHOP_EMAIL` | Optional | Sends the shop a copy of every new order |
| `COLLECT_PUBLIC_FROM` | Optional | When customers can order on the live site. See "Opening day" |
| `COLLECT_FEE_PENCE` | Optional | Collection fee in pence. Defaults to 30 |
| `COLLECT_VAPES_BY_CARD` | Optional | `0` makes baskets with vapes pay in store. Card is allowed by default |
| `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` | Optional WhatsApp alerts (Meta) | Phone alerts already cover new orders. From developers.facebook.com → your app → WhatsApp → API Setup |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM` | Optional WhatsApp alerts (Twilio) | Alternative to Meta. Free trial accounts can't send custom text |
| `COLLECT_SHOP_WHATSAPP` | Optional | Number that gets WhatsApp alerts. Defaults to the shop phone. `off` turns them off |
| `COLLECT_GATE_PASSWORD` | Optional | Asks customers for a password before they can see the shop |
| `COLLECT_SECRET` | Optional | Signs the staff and gate cookies and makes the alert keys. Falls back to `WHEEL_SECRET`, then to a key made from the Redis token. Changing it pauses phone alerts until each phone opens `/admin` again |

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

1. Open `/admin` on a phone, sign in with the PIN and turn on alerts.
2. Open `/collect` on another device, add a few items (try a lager for Challenge 25), choose a time
   and enter your own mobile and email. On the live shop before the opening, place it from the
   device where staff are signed in.
3. Accept, pack (tick, swap or mark items as unavailable), mark ready, then collected. For a card
   order, "Collected: charge card" takes the payment. The customer's order page and emails follow
   each step.
4. The gear icon on `/admin` shows what's set up and has test buttons for alerts, email and
   WhatsApp, and the Stripe key check.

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

## Going live

1. In Vercel (Production): `COLLECT_STAFF_PIN`, `RESEND_API_KEY`, `STRIPE_SECRET_KEY` (live) and
   Redis set; then `COLLECT_MODE=live`. Redeploy.
2. On `/admin`, check the gear panel: everything green, and the Stripe key check says all three
   permissions are allowed.
3. Before the opening time, staff place one small real card order, take it through to collected,
   then refund it in Stripe.
4. From the opening time, customers can order and the website shows the button. Nothing else to do.

Prices come from the till ("Selling price inc VAT" in the Product Master). To change them, rebuild
`src/data/collect/approved.ts` and redeploy. Check the privacy notice (`src/app/collect/privacy/page.tsx`)
names the business as it is registered, and update its list of services if any change.
