// The booking form's new order, with screenshots (7 Dec 2026 — DECISIONS.md 2026-12-07 «Booking form: the new order and
// children by age band»). Playwright against a built site (the live site after a deploy): prices from the REAL read-only
// RPCs (quote_stay, meal_plans_quote, site_room_types — anon, nothing written); the booking POST is never sent (aborted).
// GTM, the pixels and wa.me are aborted. Airport Road, AR, phone 390 px and desktop 1440 px, three cases:
//   1. no meals · 2. meals, no children · 3. meals with two children (one per age band)
// Each case: the whole form (full page) and, on the phone, the screen as the guest sees it at the confirm button (the
// sticky total bar). Screenshots: screenshots/booking-form/<case>-<width>[-screen].png (gitignored).
//   node scripts/booking-form-shots.mjs [BASE_URL]
import { chromium } from 'playwright';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { pickRange, riyadhToday, addDays } from './datepicker-helpers.mjs';
import { stubTurnstile } from './turnstile-stub.mjs';

const BASE = (process.argv[2] || 'https://armadaresidence.com').replace(/\/$/, '');
const OUT = 'screenshots/booking-form';
mkdirSync(OUT, { recursive: true });
const fails = [];
let checks = 0;
const check = (ok, label, detail = '') => {
  checks++;
  if (!ok) fails.push(`${label}${detail ? ` — ${detail}` : ''}`);
};
// each room type's capacity and extra beds (the preselection counts adults and children — 7 Dec 2026)
const catalog = JSON.parse(readFileSync(existsSync('content/rooms.generated.json') ? 'content/rooms.generated.json' : 'content/rooms.json', 'utf8'));
const FIT = new Map((catalog.rooms ?? catalog).map((r) => [`${r.branch}/${r.slug}`, r.capacity + (r.extra_beds_max ?? 0)]));
const BLOCK = /googletagmanager|google-analytics|facebook|connect\.facebook|tiktok|snapchat|sc-static|clarity\.ms|doubleclick|wa\.me|api\.whatsapp/;
// a stay three weeks ahead (Riyadh), two nights
const CI = addDays(riyadhToday(), 21);
const CO = addDays(CI, 2);
const CASES = [
  { key: '1-no-meals', meals: 'none', children: 0 },
  { key: '2-meals-no-children', meals: 'with', children: 0 },
  { key: '3-meals-two-children', meals: 'with', children: 2 },
];

const browser = await chromium.launch({ channel: 'chrome' });
for (const vp of [{ w: 390, h: 844, mobile: true }, { w: 1440, h: 1000 }]) {
  for (const c of CASES) {
    const tag = `${c.key} ${vp.w}`;
    const ctx = await browser.newContext({ viewport: { width: vp.w, height: vp.h }, locale: 'ar-SA', ...(vp.mobile ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
    await ctx.route(BLOCK, (r) => r.abort());
    await ctx.route(/\/functions\/v1\/booking-request/, (r) => r.abort());
    await stubTurnstile(ctx);
    // the cookie banner answered (essential only) so it never covers the form; no pop-up
    await ctx.addInitScript(() => {
      try {
        localStorage.setItem('armada-popup-test', '0');
      } catch {}
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    try {
      await page.goto(`${BASE}/booking/?branch=airport-road`, { waitUntil: 'load' });
      await page.waitForSelector('form[data-booking-ready]', { timeout: 20000 });
      const banner = page.locator('[data-cookie-banner] button').nth(1);
      if (await banner.isVisible().catch(() => false)) await banner.click().catch(() => {});
      const f = page.locator('form[data-booking-form]').first();
      await pickRange(page, f, CI, CO, { mobile: !!vp.mobile });
      for (let i = 0; i < c.children; i++) await f.locator('[data-stepper="children"] [data-step="1"]').click();
      await page.waitForTimeout(800);
      const room = await f.locator('select[name="room"]').inputValue();
      check(!!room && !room.includes('accessible'), `${tag}: a room type preselected`, room);
      check((FIT.get(`airport-road/${room}`) ?? 0) >= 2 + c.children, `${tag}: the preselected room takes every guest (2 adults + ${c.children} children)`, room);
      await f.locator(`label:has(input[name="meals"][value="${c.meals}"])`).click();
      if (c.meals === 'with') {
        if (c.children) {
          const rows = f.locator('[data-band-row]');
          check((await rows.count()) === c.children, `${tag}: one band row per child`, String(await rows.count()));
          // the first child in the first band, the second in the second (up to 6, 7–12)
          for (let i = 0; i < c.children; i++) await rows.nth(i).locator('label').nth(i).click();
        }
        await f.locator('input[name="meal_plan"][value="bed_and_breakfast"]:not([disabled])').waitFor({ state: 'attached', timeout: 15000 });
        await page.waitForTimeout(1500);
        const per = f.locator('[data-plan="bed_and_breakfast"] [data-plan-per]');
        check(await per.isVisible(), `${tag}: «لليلة، لكل الضيوف» on the plan card`);
        // a plan not offered for the dates is hidden (7 Dec 2026): every card the guest sees carries its price
        const cards = await f.evaluate((el) => [...el.querySelectorAll('[data-plan]')].filter((c) => getComputedStyle(c).display !== 'none').map((c) => ({ plan: c.dataset.plan, price: c.querySelector('[data-plan-price]')?.textContent?.trim() ?? '' })));
        check(cards.length > 0 && cards.every((x) => x.price), `${tag}: every plan shown has a price`, JSON.stringify(cards));
        if (cards.length === 1) check(await f.locator(`[data-plan="${cards[0].plan}"]`).evaluate((x) => x.classList.contains('col-span-2')), `${tag}: a plan alone takes the full width`);
        await f.locator('label:has(input[name="meal_plan"][value="bed_and_breakfast"])').click();
      }
      await page.waitForFunction(() => {
        const t = document.querySelector('[data-quote-table]');
        return t && !t.classList.contains('hidden');
      }, null, { timeout: 20000 }).catch(() => {});
      await page.waitForTimeout(1500);
      const total = (await f.locator('[data-quote-row="total"] td').nth(1).textContent().catch(() => ''))?.trim();
      check(!!total && total !== '—', `${tag}: a total`, total);
      await f.locator('input[name="name"]').fill('سارة العتيبي');
      await f.locator('[data-phone-input]').fill('501234567');
      await f.locator('[data-phone-input]').blur();
      await page.waitForTimeout(500);
      // the whole form
      // the header and the sticky bar flow with the page for the full-page capture only (otherwise they are painted again
      // at the capture's scroll position)
      const flat = await page.addStyleTag({ content: 'header,[data-submit-bar],.wa-fab{position:static!important;top:auto!important;bottom:auto!important}' });
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${OUT}/${c.key}-${vp.w}.png`, fullPage: true });
      await flat.evaluate((el) => el.remove());
      await page.waitForTimeout(300);
      if (vp.mobile) {
        // the screen at the name field: the sticky total and confirm button at the bottom
        await f.locator('input[name="name"]').scrollIntoViewIfNeeded();
        await page.waitForTimeout(500);
        const sticky = await f.locator('[data-submit-bar]').evaluate((x) => x.classList.contains('is-sticky'));
        check(sticky, `${tag}: the total and the confirm button in the sticky bar on the phone`);
        const fabShown = await page.evaluate(() => [...document.querySelectorAll('.wa-fab')].some((e) => getComputedStyle(e).visibility !== 'hidden' && e.getBoundingClientRect().width > 0));
        check(!fabShown, `${tag}: the floating WhatsApp button hidden beside the sticky bar`);
        await page.screenshot({ path: `${OUT}/${c.key}-${vp.w}-screen.png` });
      }
      console.log(`${tag}: room ${room}, total ${total}`);
    } catch (e) {
      fails.push(`${tag} aborted: ${String(e).split(/\r?\n/)[0].slice(0, 200)}`);
    }
    for (const e of errors) fails.push(`${tag} page error: ${e.slice(0, 160)}`);
    await ctx.close();
  }
}
await browser.close();
console.log(`${checks} checks; screenshots in ${OUT}/`);
if (fails.length) {
  console.log(`FAIL (${fails.length})`);
  for (const x of fails) console.log('  - ' + x);
  process.exit(1);
}
console.log('✓ booking form screenshots taken');
