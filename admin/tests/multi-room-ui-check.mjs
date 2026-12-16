// Multi-room booking in the chat (Ahmed, 16 Dec 2026 — DECISIONS.md 2026-12-16 «Multi-room booking in the assistant»).
// OFFLINE — no Supabase project is reached: a Vite dev server on a stub Supabase origin and a fake session (as
// children-ages-check.mjs). The database rules live in supabase/tests/guest_hub_multi_room.sql; this checks what reception
// sees: in «الحجوزات» each room of a 2-room booking carries «غرفتان في الحجز · الغرفة N من 2»; a single-room booking none;
// the details show «عدد الغرف في الحجز» with the guest's ref and the other room's ref as a link, «تأكيد الغرف كلها (2)» /
// «إلغاء الغرف كلها (2)», the confirm dialog's note, a refused room named (room_ref); the print sheet carries the room
// count; a bookings: view user sees the count too. 1280 and 375, light. Screenshots in screenshots/multi-room/.
//   node admin/tests/multi-room-ui-check.mjs
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const STUB = 'https://qa-stub.supabase.invalid';
process.env.VITE_SUPABASE_URL = STUB;
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_qa_stub';
const SHOTS = join(ROOT, 'screenshots', 'multi-room');
mkdirSync(SHOTS, { recursive: true });

const server = await createServer({ root: ROOT, configFile: join(ROOT, 'vite.config.ts'), server: { port: 0, host: '127.0.0.1', strictPort: false }, logLevel: 'error' });
await server.listen();
const BASE = server.resolvedUrls.local[0].replace(/\/$/, '');

const SECTIONS = ['overview', 'bookings', 'bookings_cancel', 'audit'];
const meOf = (level) => ({
  role: 'reception', branch: 'airport-road', full_name: 'استقبال الفحص', active: true, needs_second_factor: false, needs_mfa: false, second_factor: 'code',
  verified_at: new Date().toISOString(), email: 'qa@example.invalid', is_admin: false, backup_codes_left: null,
  permissions: Object.fromEntries(SECTIONS.map((s) => [s, s === 'bookings' || s === 'bookings_cancel' ? level : 'view'])),
  sections: SECTIONS.map((key, i) => ({ key, label_ar: key, sort: i, editable: true })),
});
const RT = '00000000-0000-4000-8000-0000000000c1';
const GROUP = '00000000-0000-4000-8000-0000000000f1';
const now = new Date().toISOString();
const booking = (id, ref, o = {}) => ({
  id, ref, status: 'request', source: 'whatsapp', confirmation: null, fallback_reason: 'multi_room', branch: 'airport-road', room_type_id: RT,
  room_name_ar: 'غرفة الفحص', room_name_en: 'QA room',
  check_in: '2027-01-08', check_out: '2027-01-10', nights: 2, adults: 2, children: null, children_ages: null, extra_beds: 0, breakfast: 'without',
  meal_plan: 'room_only', meals_total: 0, needs_coordination: false, capacity_at_request: 2, guest_name: 'ضيف الفحص', phone: '+966500000000', email: null,
  notes: null, locale: 'ar', room_total: 600, breakfast_total: 0, extra_beds_total: 0, total: 600, extra_bed_fee_per_night: null, pricing: null,
  offer: null, promo_code: null, base_total: null, discount_total: null, confirmed_at: null, cancelled_at: null, cancel_reason: null, cancel_reason_code: null,
  internal_notes: null, visit: null, payment_status: 'pay_at_hotel', is_test: false, created_at: now, updated_at: now, booking_source: 'assistant_whatsapp',
  group_id: null, group_ref: null, group_size: null, group_no: null, ...o,
});
const R1 = booking('00000000-0000-4000-8000-0000000000d1', 'AR-20991231-QM01', { group_id: GROUP, group_ref: 'AR-20991231-QM01', group_size: 2, group_no: 1 });
const R2 = booking('00000000-0000-4000-8000-0000000000d2', 'AR-20991231-QM02', { group_id: GROUP, group_ref: 'AR-20991231-QM01', group_size: 2, group_no: 2 });
const SINGLE = booking('00000000-0000-4000-8000-0000000000d3', 'AR-20991231-QM03', { fallback_reason: 'chat_request' });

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

async function context(browser, level, w, h) {
  const calls = [];
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, locale: 'ar-SA', colorScheme: 'light' });
  await ctx.route(`${STUB}/**`, async (r) => {
    const url = new URL(r.request().url());
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    const ok = (body) => r.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(body) });
    const path = url.pathname;
    if (/\/rpc\/my_staff$/.test(path)) return ok(meOf(level));
    if (/\/auth\/v1\/user/.test(path)) return ok(USER);
    if (/\/functions\/v1\/booking-admin$/.test(path)) {
      const body = JSON.parse(r.request().postData() || '{}');
      calls.push({ fn: 'booking-admin', body });
      // the second room's inventory is short: the whole group is refused and that room named
      return ok({ ok: false, reason: 'sold_out', nights: [], room_ref: R2.ref });
    }
    if (/\/rest\/v1\/reservations$/.test(path) && r.request().method() === 'GET') {
      const g = url.searchParams.get('group_id');
      if (g) {
        calls.push({ fn: 'groupRooms', group: g });
        return ok(g === `eq.${GROUP}` ? [R1, R2].map(({ id, ref, status, group_no }) => ({ id, ref, status, group_no })) : []);
      }
      return ok([R1, R2, SINGLE]);
    }
    if (/\/rest\/v1\/room_types$/.test(path)) return ok([{ id: RT, branch: 'airport-road', slug: 'qa-room', name_ar: 'غرفة الفحص', name_en: 'QA room', bookable: true, active: true, sort: 1, base_rate: 300, capacity: 2, extra_beds_max: 0 }]);
    if (/\/rest\/v1\/branches$/.test(path)) return ok([{ slug: 'airport-road', name_ar: 'طريق المطار', name_en: 'Airport Road', sort: 1 }, { slug: 'shafa-road', name_ar: 'طريق الشفا', name_en: 'Shafa Road', sort: 2 }]);
    if (/\/rest\/v1\/rpc\//.test(path)) return ok(null);
    return ok([]);
  });
  await ctx.addInitScript(([k, v]) => {
    try { localStorage.setItem(k, v); localStorage.setItem('armada-tour-test', '0'); } catch {}
  }, ['sb-qa-stub-auth-token', JSON.stringify(SESSION)]);
  return { ctx, calls };
}

const openBooking = async (page, ref) => {
  if (!page.url().includes('/bookings')) await page.goto(`${BASE}/bookings`, { waitUntil: 'load' });
  await page.locator(`[data-ref="${ref}"]`).waitFor({ timeout: 30000 });
  await page.locator(`[data-ref="${ref}"]`).click();
  await page.locator('[data-action="print"]').waitFor({ timeout: 10000 });
};
const closeDrawer = async (page) => {
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
};
const text = async (loc) => ((await loc.count()) ? ((await loc.first().textContent()) ?? '').replace(/\s+/g, ' ').trim() : '');

const browser = await chromium.launch({ channel: 'chrome' });
for (const [w, h] of [[1280, 900], [375, 812]]) {
  const tag = `edit @${w}`;
  const { ctx, calls } = await context(browser, 'edit', w, h);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => failures.push(`${tag} page error: ${e.message}`));
  await page.goto(`${BASE}/bookings`, { waitUntil: 'load' });
  await page.locator(`[data-ref="${R1.ref}"]`).waitFor({ timeout: 30000 });
  // the list
  const c1 = await text(page.locator(`[data-ref="${R1.ref}"] [data-row-rooms]`));
  const c2 = await text(page.locator(`[data-ref="${R2.ref}"] [data-row-rooms]`));
  check(c1 === 'غرفتان في الحجز · الغرفة 1 من 2', `${tag}: room 1's chip — «${c1}»`);
  check(c2 === 'غرفتان في الحجز · الغرفة 2 من 2', `${tag}: room 2's chip — «${c2}»`);
  check((await page.locator(`[data-ref="${SINGLE.ref}"] [data-row-rooms]`).count()) === 0, `${tag}: a single-room booking shows a room count`);
  const reason = await text(page.locator(`[data-ref="${R1.ref}"]`));
  check(reason.includes('أكثر من غرفة — يؤكدها الاستقبال'), `${tag}: the reason chip of a multi-room request missing`);
  check(!/[٠-٩]/.test(c1 + c2), `${tag}: Arabic-Indic digits in the chips`);
  await page.screenshot({ path: join(SHOTS, `list-${w}.png`) });
  // the details
  await openBooking(page, R1.ref);
  await page.locator('[data-detail-group-rooms]').waitFor({ timeout: 10000 }).catch(() => {});
  check((await text(page.locator('[data-detail-rooms]'))) === 'غرفتان في الحجز', `${tag}: the details chip`);
  const g = await text(page.locator('[data-detail-group]'));
  check(g.includes('غرفتان من النوع نفسه') && g.includes('الغرفة 1 من 2') && g.includes(R1.ref) && g.includes('تُؤكَّد الغرف كلها وتُلغى معًا.'), `${tag}: «عدد الغرف في الحجز» — «${g}»`);
  const link = page.locator(`[data-detail-group-rooms] a[href*="${R2.ref}"]`);
  check((await link.count()) === 1, `${tag}: the other room is not a link`);
  check(calls.some((c) => c.fn === 'groupRooms' && c.group === `eq.${GROUP}`), `${tag}: the group's rooms were not read by group_id`);
  check((await text(page.locator('[data-action="confirm"]'))) === 'تأكيد الغرف كلها (2)', `${tag}: the confirm button — «${await text(page.locator('[data-action="confirm"]'))}»`);
  check((await text(page.locator('[data-action="cancel"]'))) === 'إلغاء الغرف كلها (2)', `${tag}: the cancel button — «${await text(page.locator('[data-action="cancel"]'))}»`);
  const sheet = await text(page.locator('[data-sheet-rooms]'));
  check(sheet.includes('عدد الغرف') && sheet.includes('غرفتان من النوع نفسه') && sheet.includes('الغرفة 1 من 2') && sheet.includes(R1.ref), `${tag}: the print sheet's room line — «${sheet}»`);
  await page.waitForTimeout(700);
  const overflow = await page.evaluate(() => { const d = [...document.querySelectorAll('[data-detail-group]')].pop()?.closest('dialog, [role="dialog"], aside'); return d ? d.scrollWidth - d.clientWidth : 0; });
  check(overflow <= 1, `${tag}: the details scroll sideways (${overflow}px)`);
  check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${tag}: the page scrolls sideways`);
  await page.screenshot({ path: join(SHOTS, `details-${w}.png`) });
  // the confirm: the note, then a refused room named
  await page.locator('[data-action="confirm"]').click();
  const cd = page.locator('dialog[open]').filter({ has: page.locator('[data-action="confirm-go"]') });
  await cd.waitFor({ timeout: 10000 });
  check((await text(cd.locator('[data-confirm-group]'))).includes('يؤكَّد غرفتان من النوع نفسه معًا'), `${tag}: the confirm dialog's group note`);
  await cd.locator('[data-action="confirm-go"]').click();
  await page.waitForTimeout(800);
  const cdText = (await cd.textContent()) ?? '';
  check(cdText.includes(`تعذّر تأكيد الغرفة ${R2.ref}، فلم تُؤكَّد أي غرفة من الحجز.`), `${tag}: the refused room is not named — «${cdText.slice(0, 240)}»`);
  const sent = calls.find((c) => c.fn === 'booking-admin');
  check(sent && sent.body.action === 'confirm' && sent.body.id === R1.id && sent.body.room_type_id === RT, `${tag}: the confirm request — ${JSON.stringify(sent?.body)}`);
  await page.screenshot({ path: join(SHOTS, `confirm-refused-${w}.png`) });
  await cd.locator('button', { hasText: 'رجوع' }).click();
  await page.waitForTimeout(300);
  await closeDrawer(page);
  // a single-room booking: the usual labels, no group line
  await openBooking(page, SINGLE.ref);
  check((await page.locator('[data-detail-group]').count()) === 0, `${tag}: a single-room booking shows «عدد الغرف في الحجز»`);
  check((await text(page.locator('[data-action="confirm"]'))) === 'تأكيد الحجز', `${tag}: a single-room booking's confirm label changed`);
  check((await page.locator('[data-sheet-rooms]').count()) === 0, `${tag}: a single-room booking's print sheet carries a room line`);
  await ctx.close();

  // ── bookings: view — the count is still there ──
  const tag2 = `view @${w}`;
  const v = await context(browser, 'view', w, h);
  const p2 = await v.ctx.newPage();
  await openBooking(p2, R2.ref);
  check((await text(p2.locator('[data-detail-group]'))).includes('الغرفة 2 من 2'), `${tag2}: the room count missing for a bookings: view user`);
  check((await p2.locator('[data-action="confirm"]').count()) === 0, `${tag2}: a bookings: view user sees «تأكيد الغرف كلها»`);
  await v.ctx.close();
}
await browser.close();
await server.close();
if (failures.length) {
  console.error(`\nmulti-room-ui-check: ${failures.length} of ${checks} failed`);
  process.exit(1);
}
console.log(`\n✓ multi-room-ui-check: ${checks}/${checks} passed (screenshots in ${SHOTS})`);
