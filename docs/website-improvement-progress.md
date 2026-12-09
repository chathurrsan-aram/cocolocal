# Coco Local website improvement — 18 September 2026

Plan: https://docs.google.com/document/d/1gxkxKH7GgZGCCawkqauKr02oUEYTNkhiRGWxrjy0GBA/edit
Plan local source: /Users/chat/Documents/New project/Coco-Local-Website-Improvement-Plan.md
The plan was created in the property-photo task 01a0ab6c-653c-7182-990a-208fcb739f29.

## Implemented
- Shorter homepage with real frontage, visit essentials, six linked range cards, slushie feature, three shop images, short family introduction and contact/hours section.
- Category-led Our range page, with eight direct-link sections, separate soft drinks and alcohol, and stock-enquiry calls.
- Factual About page and six-photo gallery with keyboard-accessible native enlargement dialog.
- Working telephone/email, Facebook and Instagram links; shared hours/address data.
- Find us page with address-based Google Maps directions and side-parking guidance.
- Removed non-sending contact form and placeholder WhatsApp links.
- Removed unsupported hot-food and rapid/free delivery claims; retained a neutral enquiry page for old /delivery links and removed Delivery from navigation.
- Page titles/descriptions/canonicals, social image, GroceryStore structured data, sitemap, focus states, reduced-motion support, skip link and responsive image sizes.
- Property guide payload and source unchanged; noindex preserved; omitted from public navigation and sitemap.

## Confirmed facts used
The user confirmed the facts in “Execute Coco Local Facebook Plan”, task 01a0af89-0c1c-7ec0-9525-e96b100a68b7, on 17 September 2026:
- Mon–Thu 7am–10pm; Fri–Sat 7am–11pm; Sunday 8:30am–9pm.
- 07483 423869 and 210cocolocal@gmail.com are monitored customer contacts.
- Instagram @cocolocal_ and Facebook Page 61577283069366.
- On-site parking; property task clarified access and car park are beside the shop.
- Slushie wording “Only £1.20” was explicitly supplied in the Facebook task.

## Photo sources
Used existing local copies prepared during prior marketing/photo tasks; Drive metadata was checked against the plan. Raw Drive downloads returned HTTP 403, so existing copies were used.
- Front: 2026-09-17/loo-2/work/shopfront.webp.
- Grocery, drinks and pets: 2026-09-13/new-chat-2/work/store-posts (groceries.webp, wines.webp, pet-food.webp).
- Slush: 2026-09-13/new-chat-2/work/slushie-photo.webp.
- Interior: 2026-09-17/loo-2/work/reelInterior.jpg.
- Chilled and household: existing selected retail-floor photographs P06 and P07 in coco-letting-pack/outputs/selected-photos.
- Snacks: existing original IMG_9840.jpg.
All nine selected images visually reviewed; CCTV still rejected. Browser-format images resized and metadata stripped with Sharp. No property ancillary-room photos, plans or unencrypted guide included.

## Validation and limits
- Production build, TypeScript and lint passed on the original installed Next 14 dependencies before the dependency update.
- Rendered-page checks passed for all five public routes: no placeholder numbers, dummy social links or old unsupported delivery promises.
- Confirmed private payload SHA-256 unchanged, password form and noindex present, private guide absent from sitemap.
- Browser visual/interaction checks blocked by administrator-policy verification failure. Desktop/mobile rendering, gallery interaction and map destination still require visual review.
- Dependency audit found 27 advisories including a critical Next.js advisory. Manifest and lockfile upgraded to Next 15.5.24, React/React DOM 19.3.0, matching Next lint config, current PostCSS and Sharp 0.35.4. Lockfile resolution reports 7 remaining advisories (1 low, 1 moderate, 5 high), requiring follow-up applicability review.
- Full patched dependency installation could not complete locally because disk space is exhausted; temporary installation/cache removed. Patched Next/React build subsequently passed on Vercel (deployment 2SvSkx57isvSmsUhhZHiN6Zut6av).

## Pending business content
- Owner confirmed 18 September: no delivery currently; Deliveroo and Just Eat planned. Delivery page now states this explicitly. WhatsApp service and hot-food offering remain unconfirmed.
- Offer pack sizes, periods and stock; promotion cards remain absent until complete.
- Parking restrictions/free-parking terms/accessibility; no unsupported claims added.
- Verified Google business place ID and map embed/review link; directions currently use the confirmed street address.
- Family portrait/story and real tour video.

Preview: https://cocolocal-git-website-improvements-chathurrsan-arams-projects.vercel.app
Draft review: https://github.com/chathurrsan-aram/cocolocal/pull/6

This is a review draft. The patched remote build passed. Do not merge/publish until visual checks are complete.

## Follow-up batch — 18 September
- Dependency remediation now reports **0 known vulnerabilities**. Next resolved to 15.5.25; vulnerable transitive build dependencies updated, with PostCSS consistently using patched 8.5.28 through an override.
- Added production-output validation to every build: six routes, internal navigation/anchor targets, image existence, canonical URLs, contact links, and private-guide/noindex/sitemap safeguards. Passed against the existing local output; fresh output will be checked by the remote build.
- Fixed the mobile menu remaining visible after widening to desktop. Improved gallery enlargement resolution and reduced unnecessary card-image downloads. Made the skip-link target explicitly focusable.
- Delivery page now clearly states no current delivery and planned Deliveroo/Just Eat launch, based on the owner’s response in this task. No unverified ordering links or launch dates.
- Browser review retried but remains blocked by administrator-policy verification. No visual-review claim is made.

## Parking and offers — 18 September
- Added a full-width cyan customer-parking banner directly beneath homepage navigation, linking to side-access guidance. It does not add a free-parking claim.
- Added an in-store-offers section below visit essentials, plus a hero jump link. Five intact recent Canva exports: YAZOO Inspired 300ml BOGOF, £6.50 four-can packs, £7.50 four pint cans, selected wine offers, £9.49 35cl spirits.
- Text content checked live against Canva designs DAHVGTo-2SM, DAHVMOvvTC8, DAHVMa895NQ and DAHVMiglpuQ; saved exports visually compared. No changes made to original Canva designs.
- Prices, product choices and terms repeated as accessible webpage text; full designs enlarge in a native dialog without cropping.
- YAZOO artwork's 9 Sep–6 Oct 2026 period is enforced with Europe/London-equivalent timestamps, hourly page revalidation and minute-by-minute client expiry checks. Undated offers remain subject to availability and require normal shop price review.
- Original YAZOO artwork retains its existing free-parking line; website parking text makes only the confirmed on-site-parking statement.

## Shop explorer and private wheel — 18 September
- Added a shop-only explorer using the existing approved five-unit 3D geometry, with five selectable customer areas and matching real retail-floor photos. Approximate-layout wording retained; no private property guide or ancillary-room photographs included.
- Added a homepage button and password-protected `/spin` preview, explicitly noindex and outside the sitemap. The entire demo HTML is AES-256-GCM encrypted using a high-entropy password, stored only in a private access file outside this repository. Password is required again after page reload.
- Owner selected a browser-only demo and confirmed both coffee and slushies are available. Six equal segments: two slushies, two coffees, two try-again-tomorrow outcomes. No purchase/payment or actual redeemable prize; odds shown.
- Daily browser limit is enforced with an atomic IndexedDB read/write transaction keyed to the Europe/London calendar day. Results persist through refresh and duplicate tabs. It is not person-level identity enforcement: clearing site data, another browser/device/origin or clock manipulation can bypass a browser-only demo.
- Custom vector artwork, reduced-motion handling, animated deceleration, saved-result panel and responsive iframe height. Wheel artwork reviewed as a rendered SVG asset; full browser interaction review remains unavailable.
- Unit checks passed with fake-indexeddb: 16 simultaneous attempts over two database connections produce exactly one new result, saved-result persistence, next-day eligibility, summer/winter UK-midnight boundaries, segment bounds, correct-password decryption and wrong-password/tamper rejection. No password found in published source/assets/docs.
- Private editable source: sibling `outputs/Wheel-Preview/wheel.html`; private password file alongside it. Re-encrypt with `node scripts/encrypt-wheel.mjs SOURCE_HTML ACCESS_JSON` from this repository after changes. Never commit the private access file or decrypted demo HTML.
- Customer launch still requires real identity/abuse controls, prize inventory, final odds/quantities, redemption verification and approved promotion terms. This implementation is the requested private browser-only demo.

### Wheel and offers refinement — 18 September 2026
- Enlarged private wheel: full column width, wider desktop allocation, up to 600px on stacked layouts. Moved labels toward rim and used existing Coco basket logo in centre.
- Ten equal segments: coffee and slushie 20% each, try tomorrow 20%, crisps/chocolate/£1 off/sweet treat 10% each. Additional rewards are demo ideas, not redeemable. Original six indexes retain their meaning so saved draws survive the update. Password unchanged.
- Removed embedded horizontal lines from beer £6.50/£7.50 and wine website artwork using built-in ImageGen. Prompt for each: remove only the thin horizontal line, preserve prices, wording, products, branding and composition. Website assets: `public/images/offers/beer650.webp`, `beer750.webp`, `wine.webp`. Canva originals unchanged.
- Validation: rendered wheel SVG inspected; private script parses; UK midnight, concurrent-entry, persistence, randomness and encrypted-gate tests pass. Browser interaction review remains unavailable due to browser-tool policy verification failure.

### Matching Canva offers and hero wheel link — 18 September 2026
- Replaced beer and spirits images with current Canva Colour Splash artwork; split wine into matching £8.49 and £7 portrait cards. Yazoo unchanged. Six cards now share the existing grid.
- Source Canva designs: Beer-Instagram-A `DAHVMO7TUvM` (two pages), Wine-Instagram-B `DAHVMfm4GUY` (two pages), Spirits Colour Splash `DAHVgR7sDMo`. Retrieved current page artwork through Canva; available page images are 400×500. No generated redesigns used in these cards.
- Added prominent gold “Spin the wheel” hero button linking to the existing password-protected demo.

## Homepage refresh — 26 September 2026 (branch `homepage-refresh`, preview only)
Plan: `docs/superpowers/plans/2026-09-26-homepage-refresh.md`. Screenshots: `docs/homepage-refresh/`.
- New homepage order: hero → "Walk through the shop" → offers → Coco’s slushies → visit us → follow us → Coco Wheel "coming soon" (no link; `/spin` unchanged and still private).
- Owner answers (26 Sep): Instagram stays @cocolocal_; wheel teaser without link, hero Spin button removed; H1 "Your local." with "Your local in South Benfleet" subline.
- All offer/promo text now lives in `src/data/offers.ts` (tested by `npm test`). September offers end automatically after 6 Oct 2026; standing promos: Tuesdays 10% off over £25 (excl. tobacco), Free Slushie Friday with £3 spend, free on-site parking. 18+ line added automatically to alcohol.
- Walk-through is CSS scroll-driven (no JS): pinned stage on desktop, simpler stacked reveal on phones, static gallery for reduced motion / unsupported browsers.
- Photos: audit shortlist only, re-encoded 800/1200/2400 WebP without metadata (`scripts/prepare-homepage-assets.mjs`). Navbar now uses the approved transparent logo. Slushie reel and logo reveal are decorative, < 0.5 MB each, muted, poster frames, labelled "Illustration".
- Verified locally on the production build: build + site checks, lint, tests; Lighthouse mobile perf 96–98 / a11y 100, desktop 100 / 100, CLS 0; keyboard tab order all visible; no horizontal overflow at 390px.
- Still missing: daytime car-park/forecourt photo (none usable; CCTV stills only), a real slushie pour clip, more groceries/world-foods shots. Slushie price not shown: window poster says £1.50, older site copy said £1.20 — needs a decision.
### Remove wheel password — 26 September 2026
- `/spin` now loads the wheel directly from `/wheel-demo.html`; removed password form, decryption and lock control. Deleted obsolete encrypted payload; no password or private access file published.
- Kept demo/non-redeemable labels and noindex. Daily browser limit, UK midnight reset and saved results are unchanged (same script and storage origin/name).
- Updated production output checks to require the direct iframe and absence of password field. Verified unchanged wheel logic and script/component parsing before preview deployment.

### Latest homepage media refresh — 26 September 2026
- Continued the newer `homepage-refresh` layout (PR #8), replacing the old opening-banner hero with the real, bright `chillers-03` interior photo. Added a full-width “Free parking on site” banner above the hero.
- Replaced the old slushie photo/small loop section with the existing “Take a little chill break” campaign artwork and the 8-second Higgsfield/API counter-landing clip (`coco-local-slushie-120-8s.mp4`). Placed the pair at the bottom of the homepage. Video is user-controlled, retains audio, preloads no video bytes and has a poster.
- Preserved the previously requested hero wheel link and open demo access in the newer layout. Removed duplicated old-page fragments left after its prior merge so the page compiles.
- Source poster: 2026-09-13/new-chat-2/outputs/Coco-Local-Chill-Break.png. Source clip: 2026-09-25/referenced-chatgpt-conversation-this-is-an-2/outputs/coco-local-slushie-120-8s.mp4. Video visually reviewed via sampled frames; existing offer tests pass.

### Hero comparison and offers grouping — 26 September 2026
- Added preview toggle A (split hero) / B (larger slideshow above the copy), shareable through `?hero=split` / `?hero=wide`. Both cycle through current interior photo, approved logo, and stocked drinks chillers. Manual controls, pause, focus/hover pause and reduced-motion default included.
- Slushie artwork and video now immediately follow offers. Tuesday promo uses the same neutral card styling and grid placement as other weekly promotions.
- Replaced the rejected eight-second video with the five-second raw `seedance-slush-5s.mp4`: macro ice, counter cup and clean navy product ending. No poster/price outro. Exact clip clarification requested; source choice is provisional pending reply.

### Coco Wheel — 26 September 2026
- The live Coco Wheel at `/wheel` replaces the demo: `/spin` redirects there and `/wheel-demo.html` is removed. Plan: `docs/superpowers/plans/2026-09-26-coco-wheel.md`. The homepage hero button and the wheel strip (formerly “coming soon”) now link to `/wheel`.

## 9 Dec 2026
- Removed the Tuesday 10% off over £25 and Free Slushie Friday standing promos (no longer running). Free on-site parking is the only standing promo; the slushie section no longer shows a promo box.
