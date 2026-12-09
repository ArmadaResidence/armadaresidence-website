// «المخزون» / «الأسعار» — the physical units per room type (9 Dec 2026, Ahmed — DECISIONS.md 2026-12-09 «Nazeel unit
// mapping»). OFFLINE — no Supabase project is reached: a Vite dev server on a stub Supabase origin and a fake session
// (as rooms-page-check.mjs). The database's rules are proven by supabase/tests/nazeel-units.sql; this checks the page:
//   each row shows «الوحدات الفعلية: …» (all active / N active of M with the inactive numbers), in both modes;
//   a night whose «rooms to sell» is above the active units is marked (data-over-units, its aria-label says so), one at
//   or below is not; the single-night dialog shows the active units and an amber note once the stepper passes them —
//   and STILL saves (set_inventory called); the bulk «تحديد المتبقي» names the types above N and still applies;
//   a failed units read shows nothing and the grid still works.
// 1280 and 375, light + dark.
//   node admin/tests/calendar-units-check.mjs
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const STUB = 'https://qa-stub.supabase.invalid';
process.env.VITE_SUPABASE_URL = STUB;
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_qa_stub';

const server = await createServer({ root: ROOT, configFile: join(ROOT, 'vite.config.ts'), server: { port: 0, host: '127.0.0.1', strictPort: false }, logLevel: 'error' });
await server.listen();
const BASE = server.resolvedUrls.local[0].replace(/\/$/, '');

const SECTIONS = ['overview', 'rooms', 'rates', 'inventory', 'audit'];
const ME = {
  role: 'management', branch: null, full_name: 'QA', active: true, needs_second_factor: false, needs_mfa: false, second_factor: 'code',
  verified_at: new Date().toISOString(), email: 'qa@example.invalid', is_admin: false, backup_codes_left: null,
  permissions: Object.fromEntries(SECTIONS.map((s) => [s, 'edit'])),
  sections: SECTIONS.map((key, i) => ({ key, label_ar: key, sort: i, editable: true })),
};
const KING = 'a0000000-0000-4000-8000-000000000001';
const TWIN = 'a0000000-0000-4000-8000-000000000002';
const TYPES = [
  { id: KING, branch: 'airport-road', slug: 'king-room', name_ar: 'غرفة بسرير كينج', name_en: 'King Room', capacity: 2, extra_beds_max: 0, bookable: true, show_home: true, base_rate: 185, sort: 0, active: true, is_test: false },
  { id: TWIN, branch: 'airport-road', slug: 'twin-room', name_ar: 'غرفة سريرين منفصلين', name_en: 'Twin Room', capacity: 2, extra_beds_max: 0, bookable: true, show_home: true, base_rate: 185, sort: 1, active: true, is_test: false },
];
const UNITS = {
  branch: 'airport-road', property_code: 'P02992', nazeel_units: 108, active_units: 106,
  types: [
    { room_type_id: KING, slug: 'king-room', total: 23, active: 22, inactive_units: ['607'], nazeel_types: ['غرفة كنج', 'استوديو كنج', 'غرفة كنج مع إطلالة'], units: [] },
    { room_type_id: TWIN, slug: 'twin-room', total: 10, active: 10, inactive_units: [], nazeel_types: ['غرفة مزدوجة'], units: [] },
  ],
  not_online: [], web_products: [],
};
const riyadhToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());
const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const TODAY = riyadhToday();
const D1 = addDays(TODAY, 1);
const D2 = addDays(TODAY, 2);
// the grid: king-room 25 on D1 (above its 22 active units), 22 on D2 (equal — no mark); twin 3 everywhere
function cells(from, to) {
  const out = [];
  for (let n = from; n <= to; n = addDays(n, 1)) {
    for (const t of TYPES) {
      const rooms = t.id === KING && n === D1 ? 25 : t.id === KING && n === D2 ? 22 : 3;
      out.push({ room_type_id: t.id, night: n, price: 185, override_id: null, override_label: null, override_label_en: null, has_row: true, rooms_to_sell: rooms, booked: 0, stop_sell: false });
    }
  }
  return out;
}

const now = new Date().toISOString();
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const exp = Math.floor(Date.now() / 1000) + 3600;
const USER = { id: '00000000-0000-4000-8000-0000000000aa', aud: 'authenticated', role: 'authenticated', email: 'qa@example.invalid', app_metadata: {}, user_metadata: {}, created_at: now };
const TOKEN = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: USER.id, role: 'authenticated', aud: 'authenticated', exp, session_id: 'qa-stub' })}.qa`;
const SESSION = { access_token: TOKEN, refresh_token: 'qa-stub', token_type: 'bearer', expires_in: 3600, expires_at: exp, user: USER };

const failures = [];
let checks = 0;
const check = (ok, m) => {
  checks++;
  if (!ok) failures.push(m), console.log(`  ✗ ${m}`);
};

async function context(browser, w, h, scheme, opts = {}) {
  const calls = [];
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, locale: 'ar-SA', colorScheme: scheme });
  await ctx.route(`${STUB}/**`, async (r) => {
    const cors = { 'access-control-allow-origin': '*', 'access-control-expose-headers': '*' };
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const ok = (body) => r.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(body) });
    const path = new URL(r.request().url()).pathname;
    const fn = path.split('/').pop();
    const body = (() => {
      try {
        return JSON.parse(r.request().postData() || '{}');
      } catch {
        return {};
      }
    })();
    if (fn === 'my_staff') return ok(ME);
    if (/\/auth\/v1\/user/.test(path)) return ok(USER);
    if (/\/rest\/v1\/branches$/.test(path)) return ok([{ slug: 'airport-road', name_ar: 'طريق المطار', name_en: 'Airport Road', sort: 1 }, { slug: 'shafa-road', name_ar: 'طريق الشفا', name_en: 'Shafa Road', sort: 2 }]);
    if (/\/rest\/v1\/room_types$/.test(path)) return ok(TYPES);
    if (fn === 'staff_calendar') return ok(cells(body.p_from, body.p_to));
    if (fn === 'room_type_physical_units') {
      calls.push({ fn, body });
      if (opts.unitsFail) return r.fulfill({ status: 404, contentType: 'application/json', headers: cors, body: JSON.stringify({ code: 'PGRST202', message: 'not found' }) });
      return ok(UNITS);
    }
    if (['set_inventory', 'revert_batch'].includes(fn)) {
      calls.push({ fn, body });
      return ok({ ok: true, batch_id: 'c0000000-0000-4000-8000-000000000001', count: 1 });
    }
    if (/\/rest\/v1\/rpc\//.test(path)) return ok(null);
    return ok([]);
  });
  await ctx.addInitScript(([k, v, theme]) => {
    try {
      localStorage.setItem(k, v);
      localStorage.setItem('armada-tour-test', '0');
      if (theme) localStorage.setItem('armada-theme', theme);
    } catch {}
  }, ['sb-qa-stub-auth-token', JSON.stringify(SESSION), scheme]);
  return { ctx, calls };
}

const dialog = (page, sel) => page.locator('dialog[open]').filter({ has: page.locator(sel) });
const browser = await chromium.launch({ channel: 'chrome' });
for (const [w, h] of [[1280, 900], [375, 812]]) {
  for (const scheme of ['light', 'dark']) {
    const tag = `@${w} ${scheme}`;
    const { ctx, calls } = await context(browser, w, h, scheme);
    const page = await ctx.newPage();
    await page.goto(`${BASE}/inventory?branch=airport-road&from=${TODAY}`, { waitUntil: 'load' });
    await page.locator('[data-row="king-room"] [data-units]').waitFor({ timeout: 30000 });
    const kingLine = (await page.locator('[data-row="king-room"] [data-units]').textContent()) ?? '';
    const twinLine = (await page.locator('[data-row="twin-room"] [data-units]').textContent()) ?? '';
    check(kingLine === 'الوحدات الفعلية: 22 نشطة من 23 (607 غير نشطة في نزيل)', `${tag}: king-room's unit line — «${kingLine}»`);
    check(twinLine === 'الوحدات الفعلية: 10', `${tag}: twin-room's unit line — «${twinLine}»`);
    check(!/[٠-٩]/.test(kingLine + twinLine), `${tag}: Arabic-Indic digits in the unit lines`);
    const over = page.locator(`[data-rt="king-room"][data-night="${D1}"]`);
    const equal = page.locator(`[data-rt="king-room"][data-night="${D2}"]`);
    check((await over.getAttribute('data-over-units')) === 'true', `${tag}: 25 rooms to sell over 22 active units is not marked`);
    check(((await over.getAttribute('aria-label')) ?? '').includes('أعلى من الوحدات الفعلية النشطة (22)'), `${tag}: the marked cell's label does not say why`);
    check((await equal.getAttribute('data-over-units')) === null, `${tag}: 22 rooms to sell (= active units) is marked`);
    check((await page.locator('.cal-cell[data-over-units]').count()) === 1, `${tag}: only one night should be marked`);
    check((await page.locator('.swatch-over').count()) === 1, `${tag}: the legend has no entry for the mark`);
    const hscroll = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
    check(!hscroll, `${tag}: the page scrolls sideways`);

    // the single night: the active units, the note past them, and the save still goes out
    await equal.scrollIntoViewIfNeeded();
    await equal.click();
    const cell = dialog(page, '#cell-rooms');
    await cell.waitFor({ timeout: 10000 });
    check(((await cell.locator('[data-active-units]').textContent()) ?? '').includes('22'), `${tag}: the dialog does not show the active units`);
    check((await cell.locator('[data-units-note]').count()) === 0, `${tag}: a warning at 22 of 22`);
    await cell.getByRole('button', { name: 'الغرف المتبقية: أكثر' }).click();
    const note = (await cell.locator('[data-units-note]').textContent()) ?? '';
    check(note.includes('العدد 23 أعلى من الوحدات الفعلية النشطة لهذا النوع (22 وحدة)') && (await cell.locator('[data-units-note]').getAttribute('role')) === 'status', `${tag}: the amber note at 23 — «${note}»`);
    check(!(await cell.locator('[data-action="cell-save"]').isDisabled()), `${tag}: the save is blocked`);
    await cell.locator('[data-action="cell-save"]').click();
    await page.waitForTimeout(500);
    const saved = calls.find((c) => c.fn === 'set_inventory');
    check(saved && saved.body.p_rooms === 23, `${tag}: the save above the active units did not reach set_inventory — ${JSON.stringify(saved?.body ?? null)}`);

    // the bulk «تحديد المتبقي»: names the types above N, still applies
    calls.length = 0;
    await page.locator('[data-action="bulk"]').click();
    const bulk = dialog(page, '[data-action="bulk-save"]');
    await bulk.waitFor({ timeout: 10000 });
    await bulk.locator('[data-action="all-rooms"]').click();
    const allDays = bulk.locator('[data-action="all-days"]');
    if (await allDays.count()) await allDays.click();
    await bulk.locator('#b-n').fill('12');
    const bnote = (await bulk.locator('[data-units-note]').textContent().catch(() => '')) ?? '';
    check(bnote.includes('غرفة سريرين منفصلين (10)') && !bnote.includes('غرفة بسرير كينج'), `${tag}: the bulk note should name twin-room only — «${bnote}»`);
    await bulk.locator('#b-n').fill('8');
    check((await bulk.locator('[data-units-note]').count()) === 0, `${tag}: a bulk note at 8`);
    await bulk.locator('#b-n').fill('30');
    check(!(await bulk.locator('[data-action="bulk-save"]').isDisabled()), `${tag}: the bulk apply is blocked above the units`);
    await bulk.locator('[data-action="bulk-save"]').click();
    await page.waitForTimeout(500);
    check(calls.some((c) => c.fn === 'set_inventory' && c.body.p_rooms === 30), `${tag}: the bulk save above the units did not go out`);
    if (w === 1280) await page.screenshot({ path: join(ROOT, '..', 'screenshots', `calendar-units-${scheme}.png`) }).catch(() => {});

    // rates mode shows the same line
    await page.goto(`${BASE}/rates?branch=airport-road&from=${TODAY}`, { waitUntil: 'load' });
    await page.locator('[data-row="king-room"] [data-units]').waitFor({ timeout: 30000 });
    check((await page.locator('.cal-cell[data-over-units]').count()) === 0, `${tag}: a rates cell is marked`);
    await ctx.close();
  }
}

// a failed read: no line, the grid still there
{
  const { ctx } = await context(browser, 1280, 900, 'light', { unitsFail: true });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/inventory?branch=airport-road&from=${TODAY}`, { waitUntil: 'load' });
  await page.locator(`[data-rt="king-room"][data-night="${D1}"]`).waitFor({ timeout: 30000 });
  await page.waitForTimeout(500);
  check((await page.locator('[data-units]').count()) === 0, 'units read failed: a unit line is shown');
  check((await page.locator('.cal-cell[data-over-units]').count()) === 0, 'units read failed: a cell is marked');
  check((await page.locator('[role="alert"]').count()) === 0, 'units read failed: the page shows an error');
  await ctx.close();
}
await browser.close();
await server.close();
if (failures.length) {
  console.error(`\ncalendar-units-check: ${failures.length} of ${checks} failed`);
  process.exit(1);
}
console.log(`\n✓ calendar-units-check: ${checks}/${checks} passed`);
