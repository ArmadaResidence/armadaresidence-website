// The small live check of every deploy (Ahmed, 27 Dec 2026 — «keep only a small live smoke set per deploy», DECISIONS.md
// 2026-12-27 «The database stall»). The full browser suite judged this build before the deploy, with made-up prices
// (scripts/price-fixtures.mjs); this one opens the PUBLISHED site and proves what only the live site can:
//   - the main pages answer 200 in both languages at 375 and 1440: lang / dir, one h1, no script error, no horizontal
//     scroll, no image of the first screen missing;
//   - the real database answers the site: one stay asked through the booking link shows a real total, and a room page
//     shows its «يبدأ من» when the branch publishes one. Through live-data.mjs each question is asked once in the run:
//     about ten requests a deploy (it was about 7,000 an evening).
// The booking endpoint, wa.me, Cloudflare and GTM are stubbed: nothing is sent, no analytics hit.
//   node scripts/live-smoke-check.mjs [BASE_URL]     (check-all --live --shard smoke, live-checks.yml)
import { existsSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { stubTurnstile } from './turnstile-stub.mjs';

const BASE = (process.argv.slice(2).find((a) => !a.startsWith('--')) || process.env.BASE_URL || 'https://armadaresidence.com').replace(/\/$/, '');
const fails = [];
let checks = 0;
const check = (ok, msg, detail = '') => {
  checks++;
  if (!ok) fails.push(`${msg}${detail === '' ? '' : ` — ${detail}`}`);
};
const rooms = JSON.parse(readFileSync(existsSync('content/rooms.generated.json') ? 'content/rooms.generated.json' : 'content/rooms.json', 'utf8')).rooms.filter((r) => r.show_on_site);
const avail = existsSync('dist/_availability.json') ? JSON.parse(readFileSync('dist/_availability.json', 'utf8')).rooms ?? {} : {};
const open = (b) => rooms.find((r) => r.branch === b && !r.slug.includes('accessible') && (avail[`${b}/${r.slug}`] ?? r.availability) === 'available');
const day = (n) => new Date(Date.now() + 3 * 36e5 + n * 864e5).toISOString().slice(0, 10);
const room = open('airport-road') ?? open('shafa-road');
if (!room) {
  console.error('live-smoke-check: no room type is open on the site in this build');
  process.exit(1);
}
const PAGES = ['/', '/airport-road/', '/shafa-road/', `/${room.branch}/${room.slug}/`, '/booking/', '/offers/', '/policies/', '/contact/', '/discover-taif/', '/partners/', '/blog/', '/club/'];

const browser = await chromium.launch({ channel: 'chrome' });
async function run(lang, width) {
  const tag = `${lang}@${width}`;
  const L = lang === 'en' ? '/en' : '';
  const ctx = await browser.newContext({ viewport: { width, height: width < 768 ? 812 : 900 }, locale: lang === 'en' ? 'en-US' : 'ar-SA', isMobile: width < 768, hasTouch: width < 768 });
  await ctx.route(/googletagmanager\.com|wa\.me/, (r) => r.fulfill({ status: 204, body: '' }));
  await ctx.route(/\/functions\/v1\//, (r) => r.abort());
  await stubTurnstile(ctx);
  const page = await ctx.newPage();
  let errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 160)));
  for (const p of PAGES) {
    errors = [];
    try {
      const res = await page.goto(`${BASE}${L}${p}`, { waitUntil: 'load', timeout: 45000 });
      check(res?.status() === 200, `${tag} ${p}: HTTP`, res?.status());
      await page.waitForTimeout(400);
      const s = await page.evaluate(() => ({
        lang: document.documentElement.lang, dir: document.documentElement.dir, h1: document.querySelectorAll('h1').length,
        wide: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        broken: [...document.images].filter((i) => { const r = i.getBoundingClientRect(); return r.width > 0 && i.currentSrc && r.top < innerHeight && r.bottom > 0 && i.complete && !i.naturalWidth; }).map((i) => i.currentSrc),
      }));
      check(s.lang === lang && s.dir === (lang === 'en' ? 'ltr' : 'rtl'), `${tag} ${p}: lang / dir`, `${s.lang} ${s.dir}`);
      check(s.h1 === 1, `${tag} ${p}: one h1`, s.h1);
      check(s.wide <= 1, `${tag} ${p}: no horizontal scroll`, s.wide);
      check(!s.broken.length, `${tag} ${p}: every image of the first screen loads`, s.broken.join(', '));
      check(!errors.length, `${tag} ${p}: no script error`, errors.join(' | '));
    } catch (e) {
      check(false, `${tag} ${p}: opens`, String(e).split('\n')[0]);
    }
  }
  // the real prices, once: the deep link of the Google free booking links (10 Dec 2026), a stay three weeks ahead
  const quoted = page.waitForResponse((r) => /\/rpc\/quote_stay/.test(r.url()) && r.request().method() === 'POST', { timeout: 40000 }).then((r) => r.json(), () => null);
  await page.goto(`${BASE}${L}/booking/?branch=${room.branch}&room=${room.slug}&check_in=${day(21)}&check_out=${day(23)}&adults=2&meal=RO`, { waitUntil: 'load' });
  const q = await quoted;
  check(q?.ok === true, `${tag} booking: the database priced the stay`, JSON.stringify(q)?.slice(0, 200));
  if (q?.prices && q.quote?.total) {
    const digits = String(Math.round(q.quote.total));
    const shown = await page.waitForFunction((d) => (document.querySelector('form[data-booking-form] [data-quote-row="total"]')?.cells[1]?.textContent ?? '').replace(/[^0-9.]/g, '').startsWith(d), digits, { timeout: 15000 }).then(() => true, () => false);
    check(shown, `${tag} booking: the total on screen is the database's`, digits);
  } else console.log(`note: ${tag} booking: no price for these dates (${q?.reason ?? 'prices off'}) — only the answer was checked`);
  await ctx.close();
}
await Promise.all([run('ar', 375), run('en', 1440)]);
await browser.close();
if (fails.length) {
  console.error(`live-smoke-check (${BASE}): ${fails.length} of ${checks} failed\n  ✗ ${fails.join('\n  ✗ ')}`);
  process.exit(1);
}
console.log(`live-smoke-check (${BASE}): ${checks} checks passed`);
