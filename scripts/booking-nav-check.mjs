// Booking form prefill from every entry point (A1 23 Oct 2026; rewritten 24 Oct 2026; context-aware header and
// footer, Ahmed 24 Oct 2026). For both branches and every room (shared slugs king-room, one-bedroom-suite,
// two-bedroom-suite included), in Arabic and English, at 1440 px and 375 px (touch), it opens the booking form from
// every entry point and asserts what the form would actually SUBMIT — new FormData(form).get('branch' | 'room' |
// 'check_in' | 'check_out') — plus the option text the guest sees:
//   - room page: the booking-card CTA and, on phones, the bottom bar (scrolled into view, then tapped) → branch + room
//   - branch page: «احجز في هذا الفرع» → branch, any room
//   - header button (menu link on phones) and the footer link follow the page: room page → that branch + room;
//     sold-out room page (no booking CTA) → that branch, any room; branch page → that branch; every other page
//     (home, offers, contact, policies, blog, an article) → no branch, any room
//   - a link that carries check_in / check_out (no page link does yet: a copy of the page's CTA with the dates
//     appended) → branch, room and both dates
//   - /booking/?branch=&room=&check_in=&check_out= loaded directly → the same values on the page form
// Twice: on direct page loads, and after client-side navigation (ClientRouter: home → branch → each room, sold-out
// ones included → back → home, no reload allowed). Then the booking form's script is made to fail on the first page (the ClientRouter
// never retries it): a room CTA after client-side navigation must load /booking/?branch=&room= in full, prefilled,
// never open an inert form. Fails on a wrong value, an entry point that does not open on the first tap, a full
// reload, and any console / page error. Runs against the local build or the live site (sub-path aware); the
// booking endpoint, wa.me and GTM are stubbed, nothing is ever sent.
// Google free booking links (10 Dec 2026 — DECISIONS.md «Google free booking links: preparation»): /booking/ loaded with
// ?branch=&room=&check_in=&check_out=&adults=&meal=RO|BB&utm_*= (the room by slug or by its type_code, the branch left
// out when a code names it) shows the dates, the adults, the meal plan and the quote_stay total with NO click — the total
// on screen equals the stubbed quote_stay answer for exactly the request the page sent (room_only / bed_and_breakfast,
// children 0, extra beds 0); the utm values reach the visit; a missing or invalid value falls back to today's behaviour.
// Both branches, RO and BB, AR + EN, 1440 + 375.
//   node scripts/booking-nav-check.mjs [BASE_URL]
import { existsSync, readFileSync } from 'node:fs';
import { sarText } from '../supabase/functions/booking-request/rules.ts';
import { chromium } from 'playwright';
import { addDays, riyadhToday } from './datepicker-helpers.mjs';
import { stubTurnstile } from './turnstile-stub.mjs';

const BASE = (process.argv[2] || process.env.BASE_URL || 'http://127.0.0.1:4330').replace(/\/$/, '');
// the GitHub Pages project site serves under a sub-path; its links carry it
const PRE = new URL(BASE).pathname.replace(/\/$/, '');
const roomsJson = JSON.parse(readFileSync((existsSync('content/rooms.generated.json') ? 'content/rooms.generated.json' : 'content/rooms.json'), 'utf8'));
const branchesJson = JSON.parse(readFileSync('content/branches.json', 'utf8'));
const ui = JSON.parse(readFileSync('content/ui.json', 'utf8'));
// each room's availability as the build resolved it from the dashboard (dist/_availability.json, written by build.py —
// 6 Nov 2026: a room switched on in «الغرف» is bookable on the site); rooms.json when the build has none
const resolved = await fetch(`${BASE}/_availability.json?v=${Date.now()}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
const availabilityOf = (r) => resolved?.rooms?.[`${r.branch}/${r.slug}`] ?? r.availability;
for (const r of roomsJson.rooms) r.availability = availabilityOf(r);
const ROOMS = roomsJson.rooms.filter((r) => r.show_on_site && r.availability !== 'sold_out');
const SOLD_OUT = roomsJson.rooms.filter((r) => r.show_on_site && r.availability === 'sold_out');
// a link with a branch and no room (7 Dec 2026): the smallest room type of the branch that takes the default 2 adults
// (capacity + extra_beds_max), then the smallest size, then the catalog order — never the accessible room
const preselected = (branch, adults = 2) =>
  ROOMS.map((r, i) => ({ r, i }))
    .filter(({ r }) => r.branch === branch && !r.slug.includes('accessible') && adults <= r.capacity + (r.extra_beds_max ?? 0))
    .sort((x, y) => x.r.capacity - y.r.capacity || (x.r.size_m2 ?? 1e6) - (y.r.size_m2 ?? 1e6) || x.i - y.i)[0]?.r.slug ?? '';
// pages without a branch / room: their header and footer booking links stay empty
const OTHER_PAGES = ['/', '/offers/', '/contact/', '/policies/', '/blog/', '/blog/where-to-stay-in-taif/'];
const BRANCHES = branchesJson.branches.map((b) => b.slug);
const name = (list, slug, branch, lang) => list.find((x) => x.slug === slug && (!branch || x.branch === branch))?.[`name_${lang}`];
const CHECK_IN = addDays(riyadhToday(), 20);
const CHECK_OUT = addDays(riyadhToday(), 23);
const DATES = `&check_in=${CHECK_IN}&check_out=${CHECK_OUT}`;

const fails = [];
const notes = [];
// action timeout (scroll / tap): generous, the suite also runs while the machine builds (another session, CI)
const ACTION = 10000;
let checks = 0;
const browser = await chromium.launch({ channel: 'chrome' });

async function newContext(vp, lang) {
  const mobile = vp.width < 768;
  const ctx = await browser.newContext({ viewport: vp, isMobile: mobile, hasTouch: mobile, locale: lang === 'en' ? 'en-US' : 'ar-SA' });
  // never reach the real endpoint, WhatsApp or analytics
  await ctx.route('**/functions/v1/**', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"ok":false}' }));
  await ctx.route('https://wa.me/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<title>wa</title>' }));
  await ctx.route(/googletagmanager\.com|google-analytics\.com/, (r) => r.fulfill({ status: 200, contentType: 'application/javascript', body: '' }));
  await stubTurnstile(ctx);
  return ctx;
}

/** One (viewport, language) run: direct loads, then client-side navigation. */
async function run(vp, lang) {
  const mobile = vp.width < 768;
  const L = lang === 'en' ? '/en' : '';
  const tag = `@${vp.width} ${lang}`;
  const ctx = await newContext(vp, lang);
  // counts astro:page-load (ClientRouter navigations); registered before the site's own listeners, so once it has
  // counted, the new page's drawer and form are bound
  await ctx.addInitScript(() => document.addEventListener('astro:page-load', () => (window.__loads = (window.__loads || 0) + 1)));
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  const here = () => new URL(page.url()).pathname.slice(PRE.length) || '/';
  const press = (loc) => (mobile ? loc.tap({ timeout: ACTION }) : loc.click({ timeout: ACTION }));
  let step = ''; // the step in progress, for an abort message
  const bookHref = (q = '') => `${PRE}${L}/booking/${q}`;
  /** ?branch=&room= of a page's booking context ({} = none) */
  const ctxQuery = (c = {}) => (c.branch ? `?branch=${c.branch}${c.room ? `&room=${c.room}` : ''}` : '');

  /** What the drawer's form (or the /booking/ page form) would submit, and what the guest sees. */
  const formState = (sel) =>
    page.evaluate((sel) => {
      const d = document.querySelector('[data-booking-drawer]');
      const f = document.querySelector(sel);
      if (!f) return null;
      const fd = new FormData(f);
      const b = f.querySelector('select[name="branch"]');
      const r = f.querySelector('select[name="room"]');
      return {
        open: !!(d && d.open),
        branch: String(fd.get('branch') ?? ''),
        room: String(fd.get('room') ?? ''),
        check_in: String(fd.get('check_in') ?? ''),
        check_out: String(fd.get('check_out') ?? ''),
        branchText: b.selectedOptions[0]?.textContent.trim() ?? '',
        roomText: r.selectedOptions[0]?.textContent.trim() ?? '',
        noReload: window.__noReload === true,
      };
    }, sel);

  /** Compare a form state with the expected values (FormData + visible option text). */
  function verify(label, s, exp) {
    checks++;
    const want = { branch: exp.branch ?? '', room: exp.room ?? (exp.branch ? preselected(exp.branch) : ''), check_in: exp.dates ? CHECK_IN : '', check_out: exp.dates ? CHECK_OUT : '' };
    const got = { branch: s.branch, room: s.room, check_in: s.check_in, check_out: s.check_out };
    const bad = Object.keys(want).filter((k) => want[k] !== got[k]);
    if (bad.length) fails.push(`${tag} ${label} @ ${here()}: submits ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);
    const bText = want.branch ? name(branchesJson.branches, want.branch, null, lang) : ui[lang].form.choose_branch;
    const rText = want.room ? name(ROOMS, want.room, want.branch, lang) : ui[lang].form.any_room;
    if (!bad.length && (s.branchText !== bText || s.roomText !== rText)) fails.push(`${tag} ${label} @ ${here()}: shows «${s.branchText}» / «${s.roomText}», expected «${bText}» / «${rText}»`);
  }

  /** Open the drawer from `loc` (first tap), check the prefill, close it. */
  async function openFrom(label, loc, exp) {
    step = label;
    if (!(await loc.count())) return fails.push(`${tag} ${label} @ ${here()}: entry point not found`);
    await loc.scrollIntoViewIfNeeded({ timeout: ACTION });
    // record whether the tap reaches the link: a tap that reached it and opened nothing is a site failure (the A1
    // bug); a tap that never reached it (the layout moved under the pointer on a slow, busy run) is retried once
    await loc.evaluate((a) => {
      a.__hit = false;
      a.addEventListener('click', () => (a.__hit = true), { once: true, capture: true });
    });
    const tapAndWait = async () => {
      await press(loc);
      return page.waitForFunction(() => document.querySelector('[data-booking-drawer]')?.classList.contains('is-open'), null, { timeout: 6000 }).then(() => true, () => false);
    };
    let opened = await tapAndWait();
    if (!opened && !(await loc.evaluate((a) => a.__hit).catch(() => true))) {
      notes.push(`${tag} ${label} @ ${here()}: the first tap did not reach the link (retried)`);
      opened = await tapAndWait();
    }
    const s = await formState('[data-booking-drawer] form');
    if (!opened || !s?.open) {
      const why = await page.evaluate(() => {
        const d = document.querySelector('[data-booking-drawer]');
        return { url: location.pathname + location.search, open: !!d?.open, isOpen: !!d?.classList.contains('is-open'), ready: !!d?.querySelector('form[data-booking-ready]'), drawerOpenEvents: (window.dataLayer || []).filter((e) => e && e.event === 'booking_drawer_open').length };
      });
      return fails.push(`${tag} ${label} @ ${here()}: the form did not open on the first tap ${JSON.stringify(why)}`);
    }
    verify(label, s, exp);
    if (exp.nav && !s.noReload) fails.push(`${tag} ${label} @ ${here()}: a full page reload happened`);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('[data-booking-drawer]')?.open && !document.documentElement.classList.contains('drawer-open'), null, { timeout: 4000 }).catch(() => fails.push(`${tag} ${label} @ ${here()}: the form did not close`));
  }

  /** Header button (menu link on phones) and footer link: they carry the page's booking context `c`. */
  const header = async (nav, c = {}) => {
    const href = bookHref(ctxQuery(c));
    if (!mobile) return openFrom('header', page.locator(`header a[href="${href}"]:visible`).first(), { ...c, nav });
    await press(page.locator('[data-menu-toggle]'));
    await page.locator('#mobile-nav:visible').waitFor({ timeout: 3000 });
    return openFrom('header menu', page.locator(`#mobile-nav a[href="${href}"]`), { ...c, nav });
  };
  const footer = (nav, c = {}) => openFrom('footer', page.locator(`footer a[href="${bookHref(ctxQuery(c))}"]`).first(), { ...c, nav });
  /** A copy of the page's own CTA whose link also carries the dates (no page link carries dates yet). */
  async function dated(label, cta, exp) {
    await cta.evaluate((a, dates) => {
      const c = a.cloneNode(true);
      c.setAttribute('href', a.getAttribute('href') + dates);
      c.setAttribute('data-test-dated', '');
      c.style.cssText = 'position:fixed;top:45%;inset-inline-start:16px;z-index:30';
      document.querySelector('main').append(c);
    }, DATES);
    await openFrom(label, page.locator('[data-test-dated]'), { ...exp, dates: true });
    await page.evaluate(() => document.querySelector('[data-test-dated]')?.remove());
  }

  async function branchPage(b, nav) {
    const cta = page.locator(`main a[href="${bookHref(`?branch=${b}`)}"]`).first();
    await openFrom('branch CTA', cta, { branch: b, nav });
    return cta;
  }
  async function roomPage(b, r, nav) {
    const cta = page.locator(`[data-book-card] a[href="${bookHref(`?branch=${b}&room=${r}`)}"]`);
    await openFrom('room CTA', cta, { branch: b, room: r, nav });
    if (mobile) {
      // the bottom bar slides up once the booking card has scrolled out above the viewport
      const bar = page.locator('[data-room-bar]');
      for (let i = 0; i < 40 && !(await page.locator('[data-room-bar].is-on').count()); i++) await page.mouse.wheel(0, 500), await page.waitForTimeout(80);
      if (!(await page.locator('[data-room-bar].is-on').count())) fails.push(`${tag} bottom bar @ ${here()}: never shown`);
      else {
        await page.waitForTimeout(500); // slide-up transition
        await openFrom('bottom bar', bar.locator(`a[href="${bookHref(`?branch=${b}&room=${r}`)}"]`), { branch: b, room: r, nav });
      }
    }
    return cta;
  }

  // ── 1. direct page loads ─────────────────────────────────────────────────────────────────────────────
  try {
    for (const path of OTHER_PAGES) {
      await page.goto(`${BASE}${L}${path}`, { waitUntil: 'load' });
      await header(false);
      await footer(false);
    }
    for (const b of BRANCHES) {
      await page.goto(`${BASE}${L}/${b}/`, { waitUntil: 'load' });
      const cta = await branchPage(b, false);
      await header(false, { branch: b });
      await footer(false, { branch: b });
      await dated('dated branch link', cta, { branch: b });
    }
    for (const r of SOLD_OUT) {
      await page.goto(`${BASE}${L}/${r.branch}/${r.slug}/`, { waitUntil: 'load' });
      if (await page.locator('main a[href*="/booking/?"]').count()) fails.push(`${tag} sold-out room @ ${here()}: has a booking CTA`);
      await header(false, { branch: r.branch });
      await footer(false, { branch: r.branch });
    }
    for (const r of ROOMS) {
      await page.goto(`${BASE}${L}/${r.branch}/${r.slug}/`, { waitUntil: 'load' });
      const cta = await roomPage(r.branch, r.slug, false);
      await header(false, { branch: r.branch, room: r.slug });
      await footer(false, { branch: r.branch, room: r.slug });
      await dated('dated room link', cta, { branch: r.branch, room: r.slug });
      // the /booking/ page itself, opened with the full query (BASE already carries the sub-path)
      const res = await page.goto(`${BASE}${L}/booking/?branch=${r.branch}&room=${r.slug}${DATES}`, { waitUntil: 'load' });
      // the page itself, never a 404 page (its drawer form would prefill from the same query)
      if (res?.status() !== 200 || (await page.locator('[data-booking-drawer]').count())) {
        fails.push(`${tag} /booking/ page @ ${here()}: HTTP ${res?.status()}, not the booking page`);
        continue;
      }
      await page.locator('form[data-booking-form][data-booking-ready] [data-daterange][data-bound]').waitFor({ state: 'attached', timeout: 8000 });
      verify('/booking/ page', await formState('form[data-booking-form]'), { branch: r.branch, room: r.slug, dates: true });
    }
    // «العروض» (2 Nov 2026): an offer's link carries its promo code (?promo=) — the field takes it, upper case; a build
    // without a live code has no field at all (scripts/offers-site-check.mjs covers the code itself)
    step = 'promo prefill';
    await page.goto(`${BASE}${L}/booking/?branch=airport-road&promo=weekend10`, { waitUntil: 'load' });
    await page.locator('form[data-booking-form][data-booking-ready]').waitFor({ state: 'attached', timeout: 8000 });
    const promoField = page.locator('form[data-booking-form] input[name="promo_code"]');
    if (await promoField.count()) {
      const v = await promoField.inputValue();
      if (v !== 'WEEKEND10') fails.push(`${tag} /booking/?promo=: the code field holds ${JSON.stringify(v)}, not WEEKEND10`);
    } else notes.push('no live promo code in this build: no code field (expected)');
  } catch (e) {
    fails.push(`${tag} direct loads aborted at ${here()} (${step}): ${String(e).split(/\r?\n/)[0].slice(0, 180)}`);
  }

  // ── 2. client-side navigation (ClientRouter, no reload) ──────────────────────────────────────────────
  let navs = 0;
  async function nav(path) {
    step = `link to ${path}`;
    const sel = `a[href="${PRE}${path}"]`;
    let link = page.locator(`main ${sel}:visible`).first();
    if (!(await link.count())) link = page.locator(`header ${sel}:visible`).first();
    if (!(await link.count())) throw new Error(`no link to ${path} on ${here()}`);
    await link.scrollIntoViewIfNeeded({ timeout: ACTION });
    const loads = await page.evaluate(() => window.__loads || 0);
    await press(link);
    await arrived(path, loads);
  }
  async function back(path) {
    step = `back to ${path}`;
    const loads = await page.evaluate(() => window.__loads || 0);
    await page.goBack();
    await arrived(path, loads);
  }
  async function arrived(path, loads) {
    await page.waitForURL((u) => u.pathname === PRE + path, { timeout: 8000 });
    await page.waitForFunction((n) => (window.__loads || 0) > n, loads, { timeout: 8000 });
    navs++;
  }
  try {
    await page.goto(`${BASE}${L}/`, { waitUntil: 'load' });
    await page.evaluate(() => (window.__noReload = true)); // a full reload would reset this marker
    await header(true);
    for (const b of BRANCHES) {
      await nav(`${L}/${b}/`);
      await branchPage(b, true);
      await header(true, { branch: b });
      await footer(true, { branch: b });
      for (const r of [...ROOMS, ...SOLD_OUT].filter((x) => x.branch === b)) {
        const bookable = r.availability !== 'sold_out';
        await nav(`${L}/${b}/${r.slug}/`);
        if (bookable) await roomPage(b, r.slug, true);
        await header(true, bookable ? { branch: b, room: r.slug } : { branch: b });
        await footer(true, bookable ? { branch: b, room: r.slug } : { branch: b });
        await back(`${L}/${b}/`);
        await header(true, { branch: b });
      }
      await nav(`${L}/`);
      await header(true);
      await footer(true);
    }
  } catch (e) {
    fails.push(`${tag} navigation aborted at ${here()} (${step}): ${String(e).split(/\r?\n/)[0].slice(0, 180)}`);
  }
  for (const e of new Set(errors)) fails.push(`${tag} console: ${e.slice(0, 160)}`);
  console.log(`${tag}: ${navs} client-side navigations`);
  await ctx.close();
}

/** Room select grouped by branch (Ahmed, 25 Oct 2026): with no branch chosen the list offers every bookable room under
    one optgroup per branch; picking a room selects its branch (a Shafa-only room → shafa-road, the Airport Road king
    room → airport-road, shared slug); a branch change that drops the chosen room clears it and shows a note. Asserts
    the submitted FormData at every step. */
async function groupedRooms(vp, lang) {
  const mobile = vp.width < 768;
  const L = lang === 'en' ? '/en' : '';
  const tag = `@${vp.width} ${lang} (grouped rooms)`;
  const ctx = await newContext(vp, lang);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const state = () =>
    page.evaluate(() => {
      const f = document.querySelector('form[data-booking-form]');
      const fd = new FormData(f);
      const r = f.querySelector('select[name="room"]');
      const groups = Array.from(r.querySelectorAll('optgroup')).map((g) => ({ branch: g.dataset.branch, label: g.label, hidden: g.hidden || g.disabled, options: g.querySelectorAll('option').length }));
      const note = f.querySelector('[data-room-note]');
      return { branch: String(fd.get('branch') ?? ''), room: String(fd.get('room') ?? ''), groups, note: note && !note.classList.contains('hidden') ? note.textContent.trim() : '' };
    });
  const expect = (label, got, want) => {
    checks++;
    const bad = Object.keys(want).filter((k) => want[k] !== got[k]);
    if (bad.length) fails.push(`${tag} ${label}: ${JSON.stringify({ branch: got.branch, room: got.room, note: got.note })}, expected ${JSON.stringify(want)}`);
  };
  const shafaOnly = ROOMS.find((r) => r.branch === 'shafa-road' && !ROOMS.some((x) => x.branch === 'airport-road' && x.slug === r.slug));
  try {
    await page.goto(`${BASE}${L}/booking/`, { waitUntil: 'load' });
    await page.locator('form[data-booking-form][data-booking-ready]').waitFor({ state: 'attached', timeout: 8000 });
    let s = await state();
    checks++;
    const labels = BRANCHES.map((b) => ui[lang].branches?.[b]?.short ?? null);
    if (s.groups.length !== BRANCHES.length || s.groups.some((g) => g.hidden) || s.groups.reduce((n, g) => n + g.options, 0) !== ROOMS.length)
      fails.push(`${tag} no branch: groups ${JSON.stringify(s.groups)} — expected ${BRANCHES.length} visible groups with ${ROOMS.length} rooms`);
    void labels;
    // a Shafa-only room → shafa-road
    await page.locator('form[data-booking-form] select[name="room"]').selectOption(shafaOnly.slug);
    s = await state();
    expect(`pick ${shafaOnly.slug}`, s, { branch: 'shafa-road', room: shafaOnly.slug, note: '' });
    checks++;
    if (!s.groups.find((g) => g.branch === 'airport-road')?.hidden) fails.push(`${tag} after picking a Shafa room: the Airport Road group is still offered`);
    // back to no branch, then the Airport Road king room (shared slug) → airport-road
    await page.locator('form[data-booking-form] select[name="branch"]').selectOption('');
    s = await state();
    expect('branch cleared', s, { branch: '', room: shafaOnly.slug, note: '' });
    await page.locator('form[data-booking-form] select[name="room"]').selectOption({ label: name(ROOMS, 'king-room', 'airport-road', lang) });
    s = await state();
    expect('pick Airport Road king room', s, { branch: 'airport-road', room: 'king-room', note: '' });
    // branch → Shafa Road keeps the shared slug (Shafa has a king room), no note
    await page.locator('form[data-booking-form] select[name="branch"]').selectOption('shafa-road');
    s = await state();
    expect('branch → shafa-road keeps king-room', s, { branch: 'shafa-road', room: 'king-room', note: '' });
    // a Shafa-only room, then branch → Airport Road: the room is dropped with the note
    await page.locator('form[data-booking-form] select[name="room"]').selectOption(shafaOnly.slug);
    await page.locator('form[data-booking-form] select[name="branch"]').selectOption('airport-road');
    s = await state();
    expect('branch → airport-road drops a Shafa-only room', s, { branch: 'airport-road', room: '', note: ui[lang].form.room_cleared });
    // «أي غرفة متاحة» stays available with a branch
    checks++;
    if ((await page.locator('form[data-booking-form] select[name="room"] option[value=""]').count()) !== 1) fails.push(`${tag}: the «any room» option is missing`);
  } catch (e) {
    fails.push(`${tag} aborted: ${String(e).split(/\r?\n/)[0].slice(0, 180)}`);
  }
  for (const e of new Set(errors)) fails.push(`${tag} page error: ${e.slice(0, 160)}`);
  void mobile;
  await ctx.close();
}

/** The form's code (src/lib/booking-form.ts, imported when the drawer's form starts — 9 Nov 2026) fails to load on the
    first page: a booking link pressed there loads the booking page in full, whose form then works. */
async function failedModule(vp, lang) {
  const mobile = vp.width < 768;
  const L = lang === 'en' ? '/en' : '';
  const tag = `@${vp.width} ${lang} (form module failed)`;
  const ctx = await newContext(vp, lang);
  let aborted = 0;
  await ctx.route(/\/_astro\/booking-form\.[^/]*\.js(\?|$)/, (r) => (aborted++ ? r.continue() : r.abort()));
  const page = await ctx.newPage();
  try {
    await page.goto(`${BASE}${L}/`, { waitUntil: 'load' });
    await page.waitForFunction(() => !document.querySelector('form[data-booking-form][data-booking-loading]') && !!document.querySelector('form[data-booking-form][data-booking-init]'), null, { timeout: 8000 });
    if (aborted !== 1) throw new Error(`the form module was requested ${aborted} times on the first page`);
    const link = page.locator(`main a[href="${PRE}${L}/booking/"]:visible`).first();
    await (mobile ? link.tap({ timeout: ACTION }) : link.click({ timeout: ACTION }));
    await page.waitForURL((u) => u.pathname === `${PRE}${L}/booking/`, { timeout: 8000 });
    await page.locator('form[data-booking-form][data-booking-ready]').waitFor({ state: 'attached', timeout: 8000 });
    checks++;
  } catch (e) {
    fails.push(`${tag} aborted at ${new URL(page.url()).pathname}: ${String(e).split(/\r?\n/)[0].slice(0, 180)}`);
  }
  await ctx.close();
}

/** The booking form's code fails on the first page; after client-side navigation a room CTA (shared slug) must never
    leave an inert form: either the drawer opens ready (the module loads on the next page — 9 Nov 2026: the form's
    code is src/lib/booking-form.ts, imported when the form starts) or the booking page loads in full; both prefilled. */
async function failedScript(vp, lang) {
  const mobile = vp.width < 768;
  const L = lang === 'en' ? '/en' : '';
  const tag = `@${vp.width} ${lang} (form script failed)`;
  const ctx = await newContext(vp, lang);
  let aborted = 0;
  await ctx.route(/\/_astro\/booking-form\.[^/]*\.js(\?|$)/, (r) => (aborted++ ? r.continue() : r.abort()));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const press = (loc) => (mobile ? loc.tap({ timeout: ACTION }) : loc.click({ timeout: ACTION }));
  const go = async (path) => {
    const link = page.locator(`main a[href="${PRE}${path}"]:visible`).first();
    await link.scrollIntoViewIfNeeded({ timeout: ACTION });
    await press(link);
    await page.waitForURL((u) => u.pathname === PRE + path, { timeout: 8000 });
    await page.waitForTimeout(600);
  };
  try {
    await page.goto(`${BASE}${L}/`, { waitUntil: 'load' });
    // the drawer's form starts after the first paint: wait until its import has been tried (and failed)
    await page.waitForFunction(() => !!document.querySelector('form[data-booking-form][data-booking-init]:not([data-booking-loading])'), null, { timeout: 8000 });
    if (aborted !== 1) throw new Error(`the form module was requested ${aborted} times on the first page`);
    await go(`${L}/shafa-road/`);
    await go(`${L}/shafa-road/king-room/`);
    const cta = page.locator(`[data-book-card] a[href="${PRE}${L}/booking/?branch=shafa-road&room=king-room"]`);
    await cta.scrollIntoViewIfNeeded({ timeout: ACTION });
    await press(cta);
    // either outcome is right, never an inert form: the drawer open with a ready form, or /booking/ loaded in full
    await page.waitForFunction(
      (pre) => location.pathname === `${pre}/booking/` || location.pathname === `${pre}/en/booking/` ? !!document.querySelector('form[data-booking-form][data-booking-ready]') : !!document.querySelector('dialog[data-booking-drawer][open] form[data-booking-ready]'),
      PRE,
      { timeout: 8000 },
    );
    checks++;
    const s = await page.evaluate(() => {
      const f = document.querySelector('dialog[data-booking-drawer][open] form[data-booking-form]') || document.querySelector('form[data-booking-form]');
      const fd = new FormData(f);
      return { branch: String(fd.get('branch') ?? ''), room: String(fd.get('room') ?? ''), where: location.pathname };
    });
    if (s.branch !== 'shafa-road' || s.room !== 'king-room') fails.push(`${tag}: ${s.where} submits ${s.branch}/${s.room}, expected shafa-road/king-room`);
  } catch (e) {
    fails.push(`${tag} aborted at ${new URL(page.url()).pathname}: ${String(e).split(/\r?\n/)[0].slice(0, 180)}`);
  }
  for (const e of new Set(errors)) fails.push(`${tag} page error: ${e.slice(0, 160)}`);
  await ctx.close();
}

/** Google free booking links (10 Dec 2026): the deep link alone shows the quote, no click. quote_stay, meal_plans_quote,
 *  rates_until and site_room_types are stubbed (nothing reaches the project): each quote answer is computed from the
 *  request the page sent, and the total on screen must be exactly that answer's total. */
async function deepLink(vp, lang) {
  const L = lang === 'en' ? '/en' : '';
  const tag = `@${vp.width} ${lang} (deep link)`;
  const ctx = await newContext(vp, lang);
  const quotes = [];
  // a deterministic nightly rate per room type, breakfast 20 per adult per night (the form never computes a price)
  const nightly = (room) => 150 + [...String(room)].reduce((a, c) => a + c.charCodeAt(0), 0) % 97;
  await ctx.route(/\/rest\/v1\/rpc\/quote_stay/, async (route) => {
    const a = route.request().postDataJSON();
    const n = Math.round((Date.parse(a.p_check_out) - Date.parse(a.p_check_in)) / 86400000);
    const rate = nightly(`${a.p_branch}/${a.p_room}`);
    const bb = a.p_breakfast === 'bed_and_breakfast';
    const meals = bb ? a.p_adults * 20 * n : 0;
    const room_total = rate * n;
    const total = room_total + meals;
    const nights = Array.from({ length: n }, (_, i) => ({ night: addDays(a.p_check_in, i), price: rate, label: null, label_en: null }));
    const body = { ok: true, prices: true, instant: true, reason: null, room: { slug: a.p_room },
      quote: { nights, count: n, room_total, breakfast: bb ? 'with' : 'without', meal_plan: bb ? 'bed_and_breakfast' : 'room_only',
        meals: { lines: bb ? [{ meal: 'breakfast', total: meals }] : [] }, meals_total: meals, breakfast_total: meals, needs_ages: false,
        extra_beds: a.p_extra_beds || 0, extra_bed_fee: 50, extra_beds_total: 0, total, currency: 'SAR', base_total: total, discount: 0, offer: null } };
    quotes.push({ args: a, total });
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await ctx.route(/\/rest\/v1\/rpc\/meal_plans_quote/, (route) => {
    const P = ['room_only', 'bed_and_breakfast', 'half_board', 'full_board', 'lunch_only', 'dinner_only'];
    // only room only and breakfast are bookable (9 Dec 2026)
    const plans = P.map((plan, i) => ({ plan, name_ar: plan, name_en: plan, meals: [], ok: plan === 'room_only' || plan === 'bed_and_breakfast', reason: null, sort: i, per_night: plan === 'bed_and_breakfast' ? 40 : 0 }));
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, prices: true, plans, child_tiers: [{ max_age: 6, pct: 0 }, { max_age: 12, pct: 50 }] }) });
  });
  await ctx.route(/\/rest\/v1\/rpc\/rates_until/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ 'airport-road': addDays(riyadhToday(), 400), 'shafa-road': addDays(riyadhToday(), 400) }) }));
  await ctx.route(/\/rest\/v1\/rpc\/site_room_types/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const UTM = 'utm_source=google&utm_medium=free_booking_link&utm_campaign=hotel_center';
  const read = () =>
    page.evaluate(() => {
      const f = document.querySelector('form[data-booking-form]');
      const fd = new FormData(f);
      const t = f.querySelector('[data-quote-table]');
      const totalRow = f.querySelector('[data-quote-row="total"]');
      let visit = null;
      try {
        visit = JSON.parse(sessionStorage.getItem('armada-visit') || 'null');
      } catch {}
      return {
        branch: String(fd.get('branch') ?? ''),
        room: String(fd.get('room') ?? ''),
        check_in: String(fd.get('check_in') ?? ''),
        check_out: String(fd.get('check_out') ?? ''),
        adults: f.querySelector('input[name="adults"]').value,
        meals: f.querySelector('input[name="meals"]:checked')?.value ?? '',
        plan: f.querySelector('input[name="meal_plan"]:checked')?.value ?? '',
        quoteShown: !!t && !t.classList.contains('hidden') && t.getBoundingClientRect().height > 0,
        // the total on screen: its row inside the viewport, or (phones) the sticky total bar
        totalInView: (() => {
          const r = totalRow?.getBoundingClientRect();
          const bar = f.querySelector('[data-total-bar]');
          const barOn = !!bar && !bar.classList.contains('hidden') && bar.getBoundingClientRect().height > 0 && getComputedStyle(bar).display !== 'none';
          return (!!r && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight) || barOn;
        })(),
        total: totalRow?.cells[1]?.textContent.trim() ?? '',
        dateText: f.querySelector('[data-dr-trigger="start"]')?.textContent.trim() ?? '',
        visit,
      };
    });
  // a room type of each branch, by code and by slug; a code with no branch; RO and BB
  const pick = (branch, wantCode) => ROOMS.find((r) => r.branch === branch && !r.slug.includes('accessible') && (!wantCode || r.type_code));
  const shafa = pick('shafa-road', true);
  const airport = pick('airport-road', true);
  const CASES = [
    { label: 'Shafa Road · type_code · RO', q: `branch=shafa-road&room=${shafa.type_code}`, branch: 'shafa-road', room: shafa.slug, adults: 2, meal: 'RO' },
    { label: 'Shafa Road · slug · BB', q: `branch=shafa-road&room=${shafa.slug}`, branch: 'shafa-road', room: shafa.slug, adults: 2, meal: 'BB' },
    { label: 'Airport Road · type_code without branch · BB', q: `room=${airport.type_code.toLowerCase()}`, branch: 'airport-road', room: airport.slug, adults: 1, meal: 'BB' },
    { label: 'Airport Road · slug · RO', q: `branch=airport-road&room=${airport.slug}`, branch: 'airport-road', room: airport.slug, adults: 2, meal: 'RO' },
  ];
  try {
    for (const c of CASES) {
      quotes.length = 0;
      await ctx.clearCookies();
      await page.goto(`${BASE}${L}/booking/?${c.q}&check_in=${CHECK_IN}&check_out=${CHECK_OUT}&adults=${c.adults}&meal=${c.meal}&${UTM}`, { waitUntil: 'load' });
      await page.waitForSelector('form[data-booking-form][data-booking-ready]', { state: 'attached', timeout: 20000 });
      // no click, no key: the quote must appear by itself
      const shown = await page.waitForFunction(() => {
        const t = document.querySelector('form[data-booking-form] [data-quote-table]');
        return !!t && !t.classList.contains('hidden');
      }, null, { timeout: 15000 }).then(() => true, () => false);
      await page.waitForTimeout(700); // let a later quote (the plan cards' answer) settle
      const s = await read();
      checks++;
      const want = { branch: c.branch, room: c.room, check_in: CHECK_IN, check_out: CHECK_OUT, adults: String(c.adults), meals: c.meal === 'RO' ? 'none' : 'with', plan: c.meal === 'RO' ? '' : 'bed_and_breakfast' };
      const bad = Object.keys(want).filter((k) => want[k] !== s[k]);
      if (bad.length) fails.push(`${tag} ${c.label}: ${JSON.stringify(Object.fromEntries(bad.map((k) => [k, s[k]])))}, expected ${JSON.stringify(Object.fromEntries(bad.map((k) => [k, want[k]])))}`);
      if (!shown || !s.quoteShown) fails.push(`${tag} ${c.label}: the quote is not on screen without a click`);
      else if (!s.totalInView) fails.push(`${tag} ${c.label}: the total is outside the screen on load`);
      if (!s.dateText) fails.push(`${tag} ${c.label}: the arrival date is not shown on the picker`);
      const last = quotes.at(-1);
      checks++;
      if (!last) fails.push(`${tag} ${c.label}: quote_stay never asked`);
      else {
        const a = last.args;
        const sent = { p_branch: a.p_branch, p_room: a.p_room, p_check_in: a.p_check_in, p_check_out: a.p_check_out, p_adults: a.p_adults, p_children: a.p_children, p_extra_beds: a.p_extra_beds, p_breakfast: a.p_breakfast };
        const exp = { p_branch: c.branch, p_room: c.room, p_check_in: CHECK_IN, p_check_out: CHECK_OUT, p_adults: c.adults, p_children: 0, p_extra_beds: 0, p_breakfast: c.meal === 'RO' ? 'room_only' : 'bed_and_breakfast' };
        if (JSON.stringify(sent) !== JSON.stringify(exp)) fails.push(`${tag} ${c.label}: quote_stay asked ${JSON.stringify(sent)}, expected ${JSON.stringify(exp)}`);
        const text = sarText(last.total, lang);
        if (s.total !== text) fails.push(`${tag} ${c.label}: the total shows «${s.total}», quote_stay answered «${text}»`);
      }
      checks++;
      const v = s.visit || {};
      if (v.utm_source !== 'google' || v.utm_medium !== 'free_booking_link' || v.utm_campaign !== 'hotel_center') fails.push(`${tag} ${c.label}: the visit kept ${JSON.stringify(v)}`);
      await page.evaluate(() => sessionStorage.clear());
    }
    // a missing or invalid value falls back to today's behaviour: an unknown code (the branch's preselection), a code of
    // the other branch (ignored), adults out of range and an unknown meal (left as they were — 2 adults, no meal answered)
    const FALLBACK = [
      { label: 'unknown code, bad adults and meal', q: `branch=shafa-road&room=SR-NOPE&adults=99&meal=HB`, branch: 'shafa-road' },
      { label: 'a code of the other branch', q: `branch=shafa-road&room=${airport.type_code}&adults=x&meal=`, branch: 'shafa-road' },
    ];
    for (const c of FALLBACK) {
      await page.goto(`${BASE}${L}/booking/?${c.q}&check_in=${CHECK_IN}&check_out=${CHECK_OUT}`, { waitUntil: 'load' });
      await page.waitForSelector('form[data-booking-form][data-booking-ready]', { state: 'attached', timeout: 20000 });
      await page.waitForTimeout(700);
      const s = await read();
      checks++;
      const want = { branch: c.branch, room: preselected(c.branch), adults: '2', meals: '', plan: '' };
      const bad = Object.keys(want).filter((k) => want[k] !== s[k]);
      if (bad.length) fails.push(`${tag} fallback ${c.label}: ${JSON.stringify(Object.fromEntries(bad.map((k) => [k, s[k]])))}, expected ${JSON.stringify(Object.fromEntries(bad.map((k) => [k, want[k]])))}`);
    }
  } catch (e) {
    fails.push(`${tag} aborted at ${new URL(page.url()).pathname}: ${String(e).split(/\r?\n/)[0].slice(0, 180)}`);
  }
  for (const e of new Set(errors)) fails.push(`${tag} page error: ${e.slice(0, 160)}`);
  await ctx.close();
}

// the runs are independent; run them side by side. BOOKING_NAV_ONLY=deeplink runs the deep-link part alone (a quick
// local look — the full check is what CI runs)
const VPS = [{ width: 1440, height: 900 }, { width: 375, height: 812 }];
await Promise.all(process.env.BOOKING_NAV_ONLY === 'deeplink' ? [] : [
  ...[{ width: 1440, height: 900 }, { width: 375, height: 812 }].flatMap((vp) => ['ar', 'en'].map((lang) => run(vp, lang))),
  failedScript({ width: 1440, height: 900 }, 'ar'),
  failedScript({ width: 375, height: 812 }, 'en'),
  failedModule({ width: 1440, height: 900 }, 'en'),
  failedModule({ width: 375, height: 812 }, 'ar'),
  groupedRooms({ width: 1440, height: 900 }, 'ar'),
  groupedRooms({ width: 375, height: 812 }, 'en'),
]);
// the deep links after the runs above (the same peak load as before they were added)
await Promise.all(VPS.flatMap((vp) => ['ar', 'en'].map((lang) => deepLink(vp, lang))));
await browser.close();

for (const n of new Set(notes)) console.log('note: ' + n);
if (fails.length) {
  console.log(`FAIL (${fails.length})`);
  for (const f of [...new Set(fails)]) console.log('  - ' + f);
  process.exit(1);
}
console.log(`✓ booking prefill: ${checks} checks — ${BRANCHES.length} branches, ${ROOMS.length} rooms + ${SOLD_OUT.length} sold-out, ${OTHER_PAGES.length} other pages, AR + EN, 1440 + 375, direct loads and client-side navigation`);
