# Chat's price checker (/chats-price-checker)

Private page for reviewing Deliveroo prices one item at a time. It is never linked from the site, is noindex,
and every page and API call needs the password cookie. The repo holds no prices, costs or sheet ids.

## How it is linked to the pricing sheet
1. Open the pricing sheet, Extensions > Apps Script, paste `docs/price-checker/bridge.gs` (with the two folder ids
   filled in), save, run `setup()` once and allow access. The execution log shows the secret token.
2. Deploy > New deployment > Web app. Execute as: Me. Who has access: Anyone. Copy the /exec URL.
   ("Anyone" only means the URL answers; without the token it replies "locked" and shows nothing.)
3. In Vercel > cocolocal > Settings > Environment Variables (Production), add:
   - `PRICE_SHEET_URL` = the /exec URL
   - `PRICE_SHEET_TOKEN` = the token from step 1 (mark it Sensitive)
   - `PRICE_CHECKER_PASSWORD` = the password for the page (optional: without it the page has no password of its own and relies on the Vercel sign-in that protects the vercel.app links)
   - optional `PRICE_CHECKER_SECRET`: cookie signing key; if unset the sheet token is used.
4. Redeploy production. Until 3 is done the live page stays shut.

## What the script can change
Only column O (final price, turned yellow with a note) of the approved row, the "Approved price" / "Approved on"
columns (found by header, added after the last used column) and a "Price checker log" tab. Undo puts the old
price and colour back. It refuses a write if the price changed since the page loaded or if O holds a formula.
It never touches Deliveroo.

## Switching it off
Run `revokeToken()` in the Apps Script editor (the site loses access at once), or archive the web app deployment.
