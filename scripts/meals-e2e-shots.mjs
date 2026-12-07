// Meal plans end to end, with screenshots (6 Dec 2026 — DECISIONS.md 2026-12-06 «Meal plans built»). Playwright
// against a built site (the live site after a deploy): the room and plan prices come from the REAL read-only RPCs
// (quote_stay, meal_plans_quote — anon, nothing written); only the booking POST is stubbed (it answers «confirmed»
// with the quote the page showed), so no booking, email or WhatsApp is ever made. GTM, the pixels and wa.me are
// aborted. Both branches, AR, 1440 and 375 px:
//   room only (no children asked) · adults above the room's beds · a 2026 stay (lunch / dinner plans unavailable) ·
//   a 2027 stay with each plan · a stay across 31 Dec (breakfast 20 then 25) · children in the three age bands on full board ·
//   meals switched off and on again (the bands hidden, the children kept) · contact → submit → the success page with the plan's lines
// Screenshots: screenshots/meals/<branch>-<width>-<step>.png (gitignored).
//   node scripts/meals-e2e-shots.mjs [BASE_URL]
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { stubTurnstile } from './turnstile-stub.mjs';

const BASE = (process.argv[2] || 'https://armadaresidence.com').replace(/\/$/, '');
const OUT = 'screenshots/meals';
mkdirSync(OUT, { recursive: true });
const fails = [];
let checks = 0;
const check = (ok, label, detail = '') => {
  checks++;
  if (!ok) fails.push(`${label}${detail ? ` — ${detail}` : ''}`);
};
const ROOMS = { 'airport-road': 'king-room', 'shafa-road': 'king-room' };
const PLANS = ['bed_and_breakfast', 'half_board', 'full_board', 'lunch_only', 'dinner_only'];
const BLOCK = /googletagmanager|google-analytics|facebook|connect\.facebook|tiktok|snapchat|sc-static|clarity\.ms|doubleclick|wa\.me|api\.whatsapp/;

const browser = await chromium.launch({ channel: 'chrome' });
for (const branch of Object.keys(ROOMS)) {
  for (const vp of [{ w: 1440, h: 1000 }, { w: 375, h: 812, mobile: true }]) {
    const tag = `${branch} ${vp.w}`;
    const ctx = await browser.newContext({ viewport: { width: vp.w, height: vp.h }, ...(vp.mobile ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
    await ctx.route(BLOCK, (r) => r.abort());
    await stubTurnstile(ctx);
    // the cookie banner answered (essential only) so it never covers the form
    await ctx.addInitScript(() => {
      try { localStorage.setItem('armada-popup-test', '0'); } catch {}
    });
    let lastQuote = null;
    let posted = null;
    await ctx.route(/\/functions\/v1\/booking-request/, async (route) => {
      if (route.request().method() === 'OPTIONS') return route.continue();
      posted = route.request().postDataJSON();
      await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ ok: true, ref: 'AR-20991231-QA01', status: 'confirmed', reason: null, quote: lastQuote, whatsapp_sent: false }) });
    });
    const page = await ctx.newPage();
    page.on('response', async (res) => {
      if (/\/rpc\/quote_stay/.test(res.url())) {
        const j = await res.json().catch(() => null);
        if (j?.quote) lastQuote = j.quote;
      }
    });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const shot = async (name) => {
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${OUT}/${branch}-${vp.w}-${name}.png`, fullPage: true });
    };
    const open = async (ci, co) => {
      await page.goto(`${BASE}/booking/?branch=${branch}&room=${ROOMS[branch]}&check_in=${ci}&check_out=${co}`, { waitUntil: 'load' });
      await page.waitForSelector('form[data-booking-ready]', { timeout: 20000 });
      const banner = page.locator('[data-cookie-banner] button').nth(1);
      if (await banner.isVisible().catch(() => false)) await banner.click().catch(() => {});
      return page.locator('form[data-booking-form]').first();
    };
    const quoteTotal = async (f) => {
      await page.waitForFunction(() => {
        const t = document.querySelector('[data-quote-table]');
        return t && !t.classList.contains('hidden');
      }, null, { timeout: 15000 }).catch(() => {});
      return (await f.locator('[data-quote-row="total"]').textContent().catch(() => ''))?.trim();
    };
    const plansReady = (f) => page.waitForFunction(() => !document.querySelector('[data-plans-note]') || document.querySelector('[data-plans-note]').classList.contains('hidden') || !/…/.test(document.querySelector('[data-plans-note]').textContent || ''), null, { timeout: 15000 }).catch(() => {});
    const pick = (f, plan) => f.locator(`label:has(input[name="meal_plan"][value="${plan}"])`).click();
    try {
      // 1. room only, 2027: the room price, «بدون وجبات», adults only
      let f = await open('2027-03-01', '2027-03-03');
      await shot('1-room-price');
      await f.locator('label:has(input[name="meals"][value="none"])').click();
      const t1 = await quoteTotal(f);
      check(!!t1, `${tag}: room only — a total`, t1);
      // the order (7 Dec 2026): the guests come before the meals; room only asks no age band
      check(await f.locator('[data-bands]').isHidden(), `${tag}: room only — no age band asked`);
      await shot('2-room-only');
      // 2. adults above the room's beds
      const inc = f.locator('[data-stepper="adults"] [data-step="1"]');
      await inc.click();
      await page.waitForTimeout(600);
      check(!(await f.locator('[data-capacity-note]').isHidden()) || !(await f.locator('[data-beds-auto]').isHidden()), `${tag}: adults above the beds — a note`);
      await shot('3-adults-above-beds');
      await f.locator('[data-stepper="adults"] [data-step="-1"]').click();
      // 3. a 2027 stay, each plan
      await f.locator('label:has(input[name="meals"][value="with"])').click();
      await plansReady(f);
      await shot('4-plans-2027');
      const totals = {};
      for (const plan of PLANS) {
        const dis = await f.locator(`input[name="meal_plan"][value="${plan}"]`).isDisabled();
        check(!dis, `${tag}: 2027 — ${plan} offered`);
        if (dis) continue;
        await pick(f, plan);
        await page.waitForTimeout(1200);
        totals[plan] = await quoteTotal(f);
        await shot(`5-plan-${plan}`);
      }
      check(new Set(Object.values(totals)).size === Object.keys(totals).length, `${tag}: each plan its own total`, JSON.stringify(totals));
      // 4. children 3, 8, 14 on full board
      await pick(f, 'full_board');
      for (let i = 0; i < 3; i++) await f.locator('[data-stepper="children"] [data-step="1"]').click();
      await page.waitForTimeout(400);
      // one row of age bands per child (7 Dec 2026): up to 6, 7–12, 13 and over — as ages 3, 8 and 14
      const rows = f.locator('[data-band-row]');
      check((await rows.count()) === 3, `${tag}: three band rows`, String(await rows.count()));
      for (let i = 0; i < 3; i++) await rows.nth(i).locator('label').nth(i).click();
      await page.waitForTimeout(1500);
      const tk = await quoteTotal(f);
      await shot('6-children-3-8-14');
      // 5. meals off, then on again: the children are cleared
      await f.locator('label:has(input[name="meals"][value="none"])').click();
      await page.waitForTimeout(600);
      check(await f.locator('[data-bands]').isHidden() && (await f.locator('input[name="children"]').inputValue()) === '3', `${tag}: meals off — no bands, the children kept`);
      await shot('7-meals-off');
      await f.locator('label:has(input[name="meals"][value="with"])').click();
      await plansReady(f);
      await shot('8-meals-on-again');
      // 6. contact → submit (stubbed) → the success page
      await pick(f, 'half_board');
      await page.waitForTimeout(1200);
      await f.locator('input[name="name"]').fill('سارة العتيبي');
      await f.locator('[data-phone-input]').fill('501234567');
      await shot('9-contact');
      await f.locator('[data-submit]').click();
      await page.waitForURL(/\/booking\/success\//, { timeout: 20000 });
      check(posted?.meal_plan === 'half_board', `${tag}: the POST carries meal_plan`, JSON.stringify(posted?.meal_plan));
      await page.waitForTimeout(800);
      const body = await page.locator('main').innerText();
      check(/نصف إقامة/.test(body), `${tag}: the success page names the plan`);
      check(/العشاء/.test(body) && /الإفطار/.test(body), `${tag}: the success page has the meal lines`);
      await shot('10-success');
      // 7. a 2026 stay: lunch / dinner plans unavailable, breakfast offered
      f = await open('2026-12-20', '2026-12-22');
      await f.locator('label:has(input[name="meals"][value="with"])').click();
      await plansReady(f);
      await page.waitForTimeout(800);
      check(!(await f.locator('input[name="meal_plan"][value="bed_and_breakfast"]').isDisabled()), `${tag}: 2026 — breakfast offered`);
      for (const plan of ['half_board', 'full_board', 'lunch_only', 'dinner_only']) {
        const vis = await f.locator(`input[name="meal_plan"][value="${plan}"]`).count();
        const dis = vis ? await f.locator(`input[name="meal_plan"][value="${plan}"]`).isDisabled() : true;
        check(dis, `${tag}: 2026 — ${plan} not offered`);
      }
      await shot('11-plans-2026');
      // 8. across 31 Dec with breakfast: 20 then 25
      f = await open('2026-12-30', '2027-01-02');
      await f.locator('label:has(input[name="meals"][value="with"])').click();
      await plansReady(f);
      await pick(f, 'bed_and_breakfast');
      await page.waitForTimeout(1500);
      const tn = await quoteTotal(f);
      const bf = lastQuote?.meals_total ?? lastQuote?.breakfast_total;
      // nights 30 and 31 Dec at 20, 1 Jan at 25; 2 adults → 2 × 2 × 20 + 2 × 25 = 130
      check(Number(bf) === 130, `${tag}: across 31 Dec — breakfast 2 × 2 × 20 + 2 × 25 = 130`, `${bf} (${tn})`);
      await shot('12-across-31-dec');
    } catch (e) {
      fails.push(`${tag} aborted: ${String(e).split(/\r?\n/)[0].slice(0, 200)}`);
      await shot('error').catch(() => {});
    }
    for (const e of errors) fails.push(`${tag} page error: ${e.slice(0, 160)}`);
    await ctx.close();
  }
}
await browser.close();
console.log(`meals-e2e-shots: ${checks - fails.length}/${checks} checks passed; screenshots in ${OUT}/`);
for (const f of fails) console.log(`✗ ${f}`);
process.exit(fails.length ? 1 : 0);
