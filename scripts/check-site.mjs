import { readFile, readdir, access } from 'node:fs/promises';
import assert from 'node:assert/strict';

// Validate the actual production output, including links produced from shared data.
const routes = ['/', '/products', '/about', '/contact', '/delivery', '/property-guide', '/wheel', '/wheel/terms', '/wheel/privacy', '/click-and-collect'];
const pages = new Map(await Promise.all(routes.map(async route => [route,
  await readFile(`.next/server/app/${route === '/' ? 'index' : route.slice(1)}.html`, 'utf8')
])));
const forbidden = /07XXXXXXXXX|hello@cocolocal\.co\.uk|VIDEO PLACEHOLDER|PRODUCT IMAGE|href="#"|30–45 minutes/;
// The website may link to /collect only on the live shop (COLLECT_MODE=live), from its opening time.
const collectLive = String(process.env.COLLECT_MODE ?? '').trim().toLowerCase() === 'live';
let checkedLinks = 0;
for (const [route, html] of pages) {
  assert(!forbidden.test(html), `${route}: obsolete placeholder content`);
  assert.equal((html.match(/<h1(?:\s|>)/g) || []).length, 1, `${route}: exactly one page heading`);
  if (route !== '/property-guide') {
    assert(html.includes('tel:+447483423869'), `${route}: working phone link`);
    assert(html.includes('mailto:210cocolocal@gmail.com'), `${route}: working email link`);
    assert(!html.includes('href="/property-guide"'), `${route}: private guide exposed in navigation`);
    assert(html.includes(`rel="canonical" href="https://cocolocal.co.uk${route === '/' ? '' : route}"`) ||
      (route === '/' && html.includes('rel="canonical" href="https://cocolocal.co.uk/"')),
      `${route}: correct canonical URL`);
  }
  for (const [, encoded] of html.matchAll(/<a\b[^>]*href="([^\"]+)"/g)) {
    const href = encoded.replaceAll('&amp;', '&');
    if (!href.startsWith('/') && !href.startsWith('#')) continue;
    const target = new URL(href, `https://cocolocal.co.uk${route}`);
    if (target.pathname.startsWith('/video/')) { await access(`public${target.pathname}`); checkedLinks++; continue; }
    if (collectLive && target.pathname === '/collect') { checkedLinks++; continue; } // rendered on request
    assert(pages.has(target.pathname), `${route}: missing route ${href}`);
    if (target.hash) {
      assert(pages.get(target.pathname).includes(`id="${decodeURIComponent(target.hash.slice(1))}"`),
        `${route}: missing anchor ${href}`);
    }
    checkedLinks++;
  }
  for (const [, raw] of html.matchAll(/<img\b[^>]*src="([^\"]+)"/g)) {
    const src = new URL(raw.replaceAll('&amp;', '&'), 'https://cocolocal.co.uk');
    const localPath = src.pathname === '/_next/image' ? src.searchParams.get('url') : src.pathname;
    if (localPath?.startsWith('/images/')) await access(`public${localPath}`);
  }
}
// Check media sources/posters as well as linked pages.
for (const html of pages.values()) {
  for (const [, asset] of html.matchAll(/(?:src|poster)="(\/video\/[^"]+)"/g)) await access(`public${asset}`);
}
const guide = pages.get('/property-guide');
assert(guide.includes('noindex') && guide.includes('guide-password'), 'Guide must remain private and password gated');
assert(!guide.includes('srcdoc='), 'Guide must not ship decrypted in server-rendered output');
const sitemap = await readFile('.next/server/app/sitemap.xml.body', 'utf8');
const wheel = pages.get('/wheel');
// While /wheel is password-protected it stays out of the sitemap, and the gate must exist.
assert(!sitemap.includes('/wheel<'), 'Password-protected wheel must not be in sitemap');
const { readFile: rf } = await import('node:fs/promises');
const middleware = await rf('src/middleware.ts', 'utf8');
assert(middleware.includes("'/wheel'") && middleware.includes("'/api/wheel/spin'"), 'Wheel page and spin API must be behind the password gate');
const unlock = await rf('src/app/wheel/unlock/page.tsx', 'utf8');
assert(unlock.includes('index: false') && unlock.includes('action="/api/wheel/unlock"'), 'Unlock page must be noindex and post to the unlock API');
assert(wheel.includes('/wheel/og.jpg') && wheel.includes('href="/wheel/terms"') && wheel.includes('href="/wheel/privacy"'), 'Wheel needs OG image and terms/privacy links');
// While the wheel is coming soon (wheelConfig.comingSoon) nothing public links to it.
const wheelData = await rf('src/data/wheel.ts', 'utf8');
const comingSoon = /comingSoon:\s*true/.test(wheelData);
assert(!pages.get('/').includes('href="/spin"'), 'Homepage must not link to the old /spin address');
assert(comingSoon ? !pages.get('/').includes('href="/wheel"') : pages.get('/').includes('href="/wheel"'),
  comingSoon ? 'Homepage must not link to the wheel while it is coming soon' : 'Homepage links to the live wheel');
for (const route of ['/wheel/terms', '/wheel/privacy']) {
  assert(pages.get(route).includes('noindex') && pages.get(route).includes('DRAFT'), `${route}: must be marked DRAFT and noindex until approved`);
}
assert(!sitemap.includes('property-guide'), 'Private guide must not be in sitemap');
// The cash and carry list is unlisted: noindex, out of the sitemap and not linked from any page.
const list = await rf('public/list/index.html', 'utf8');
assert(list.includes('content="noindex, nofollow"'), 'Cash and carry list must be noindex');
assert(!sitemap.includes('/list<'), 'Cash and carry list must not be in sitemap');
for (const [route, html] of pages) assert(!html.includes('href="/list"'), `${route}: cash and carry list exposed in navigation`);
let listImages = 0;
for (const [, src] of list.matchAll(/"img":\s*"(\/list\/img\/[^"]+)"/g)) { await access(`public${src}`); listImages++; }
assert(listImages > 0, 'Cash and carry list must reference its handwriting crops');
// Click & collect is off on the live site unless COLLECT_MODE says otherwise. The website links
// to /collect only when it is live (and then only from the opening time, which the pages check),
// never to the staff screen or the old /order address; none of them are in the sitemap, and every
// page is guarded and noindex.
// (Read as text, not imported: the build's Node version may not run TypeScript files.)
const collectModeSrc = await rf('src/lib/collect/mode.ts', 'utf8');
assert(collectModeSrc.includes("env.VERCEL_ENV === 'production'") && collectModeSrc.includes("return isProduction(env) ? 'off' : 'preview';"),
  'Click & collect must default to off on the live site');
for (const [route, html] of pages) {
  assert(!/href="\/(?:order|admin)(?:[/?#"])/.test(html), `${route}: staff screen or old order page linked from the main site`);
  assert(!/href="\/collect\/(?!privacy")/.test(html), `${route}: links into click & collect past its front page`);
  if (!collectLive) assert(!/href="\/collect(?:[?#"])/.test(html), `${route}: click & collect linked before it is live`);
}
const soonPage = pages.get('/click-and-collect');
assert(collectLive || soonPage.includes('COMING SOON'), '/click-and-collect must say coming soon until click & collect is live');
assert(!/\/(?:collect|order|admin)</.test(sitemap), 'Click & collect pages must not be in the sitemap');
for (const file of ['src/app/collect/layout.tsx', 'src/app/admin/layout.tsx']) {
  const src = await rf(file, 'utf8');
  assert(src.includes("collectMode() === 'off') notFound()") && src.includes('index: false'), `${file}: must 404 when off and be noindex`);
}
assert((await rf('src/app/order/page.tsx', 'utf8')).includes("collectMode() === 'off') notFound()"), '/order must 404 when click & collect is off');
// Chat's price checker is private: never linked, never in the sitemap, noindex, and every page and API call
// needs the sign-in cookie. On the live site it stays shut until its password and secret are set.
for (const [route, html] of pages) assert(!html.includes('chats-price-checker'), `${route}: price checker linked from the main site`);
assert(!sitemap.includes('price-checker'), 'Price checker must not be in the sitemap');
assert((await rf('src/app/chats-price-checker/layout.tsx', 'utf8')).includes('index: false'), 'Price checker must be noindex');
assert((await rf('src/app/chats-price-checker/page.tsx', 'utf8')).includes("if (!(await signedIn())) redirect('/chats-price-checker/unlock')"), 'Price checker page must need the sign-in');
for (const api of ['items', 'approve', 'undo', 'photo/[id]']) {
  assert((await rf(`src/app/api/price-checker/${api}/route.ts`, 'utf8')).includes('if (!requestSignedIn(req))'), `/api/price-checker/${api} must need the sign-in`);
}
const pcAuth = await rf('src/lib/price-checker/auth.ts', 'utf8');
assert(pcAuth.includes("if (isProduction(env)) return null;"), 'Price checker must stay shut on the live site without its password');
// The site stores its own fonts (src/app/fonts.ts). next/font/google downloads fonts during the build, and a bad
// answer from Google then fails the deploy, including one that switches click & collect off.
for (const file of await readdir('src', { recursive: true })) {
  if (/\.[jt]sx?$/.test(file)) assert(!(await readFile(`src/${file}`, 'utf8')).includes('next/font/google'), `src/${file}: use next/font/local with font files in src/fonts, not next/font/google`);
}
console.log(`Site checks passed: ${pages.size} routes, ${checkedLinks} internal links, image files, canonical URLs, private-guide, click & collect, price checker and font safeguards.`);
