// Cancellation control in the dashboard (Ahmed, 6 Dec 2026 — DECISIONS.md 2026-12-06 «Cancellation permission, cancellation
// requests, assistant cancellations, instant chat bookings»). OFFLINE — no Supabase project is reached: a Vite dev server
// on a stub Supabase origin and a fake session (as children-ages-check.mjs). The database rules live in
// supabase/tests/booking-cancel-control.sql; this checks what the dashboard shows:
//   reception (bookings: edit, «إلغاء الحجوزات» none) — «طلب إلغاء» instead of «إلغاء الحجز», the confirm titled «طلب إلغاء
//   الحجز», booking-admin cancel-request with the reason and the note, the toast; no «موافقة» / «رفض» anywhere; a booking with
//   a pending request shows no second «طلب إلغاء»; «طلبات الإلغاء» with its badge and tabs;
//   a holder — «إلغاء الحجز», «موافقة» on the booking → cancel-approve with the request id, «رفض» in the list needs a
//   reason (3 letters) → cancel-reject with it; the pending extra bed chip; «المستخدمون»: «إلغاء الحجوزات» locked for
//   management, changeable by the system admin (role admin) with «مسموح» / «غير مسموح» only.
// 1280 and 375, light. Screenshots in screenshots/cancel-control/.
//   node admin/tests/cancel-control-check.mjs
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const STUB = 'https://qa-stub.supabase.invalid';
process.env.VITE_SUPABASE_URL = STUB;
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_qa_stub';
const SHOTS = join(ROOT, 'screenshots', 'cancel-control');
mkdirSync(SHOTS, { recursive: true });

const server = await createServer({ root: ROOT, configFile: join(ROOT, 'vite.config.ts'), server: { port: 0, host: '127.0.0.1', strictPort: false }, logLevel: 'error' });
await server.listen();
const BASE = server.resolvedUrls.local[0].replace(/\/$/, '');

const SECTIONS = ['overview', 'bookings', 'bookings_cancel', 'users', 'audit'];
const LABELS = { overview: 'النظرة العامة', bookings: 'الحجوزات', bookings_cancel: 'إلغاء الحجوزات', users: 'المستخدمون', audit: 'السجل' };
const meOf = (who) => {
  const perms = who === 'reception' ? { overview: 'view', bookings: 'edit', bookings_cancel: 'none', users: 'none', audit: 'view' }
    : who === 'management' ? { overview: 'view', bookings: 'edit', bookings_cancel: 'edit', users: 'edit', audit: 'view' }
    : { overview: 'view', bookings: 'edit', bookings_cancel: 'edit', users: 'edit', audit: 'view' };
  return {
    role: who === 'reception' ? 'reception' : who === 'management' ? 'management' : 'admin', branch: who === 'reception' ? 'airport-road' : null,
    full_name: `مستخدم الفحص (${who})`, active: true, needs_second_factor: false, needs_mfa: false, second_factor: 'code',
    verified_at: new Date().toISOString(), email: 'qa@example.invalid', is_admin: who !== 'reception', backup_codes_left: null,
    permissions: perms,
    sections: SECTIONS.map((key, i) => ({ key, label_ar: LABELS[key], sort: i, editable: key !== 'audit' && key !== 'overview', max_level: 'edit' })),
  };
};
const RT = '00000000-0000-4000-8000-0000000000c1';
const now = new Date().toISOString();
const booking = (id, ref, o = {}) => ({
  id, ref, status: 'confirmed', source: 'website', confirmation: 'instant', fallback_reason: null, branch: 'airport-road', room_type_id: RT,
  check_in: '2026-12-20', check_out: '2026-12-22', nights: 2, adults: 2, children: 0, children_ages: null, extra_beds: 0, breakfast: 'without',
  needs_coordination: false, capacity_at_request: 2, guest_name: 'ضيف الفحص', phone: '+966500000000', email: null, notes: null, locale: 'ar',
  room_total: 600, breakfast_total: 0, extra_beds_total: 0, total: 600, extra_bed_fee_per_night: null, pricing: null,
  offer: null, promo_code: null, base_total: null, discount_total: null, confirmed_at: now, cancelled_at: null, cancel_reason: null, cancel_reason_code: null,
  cancelled_via: null, pending_items: [], internal_notes: null, visit: null, payment_status: 'pay_at_hotel', is_test: false, created_at: now, updated_at: now, booking_source: 'website', ...o,
});
const FREE = booking('00000000-0000-4000-8000-0000000000d1', 'AR-20991231-QC01');
const ASKED = booking('00000000-0000-4000-8000-0000000000d2', 'AR-20991231-QC02', { booking_source: 'assistant_whatsapp', pending_items: [{ kind: 'extra_bed', count: 1, fee_per_night: 50 }] });
// 6 Dec 2026: a guest's paid booking the assistant cancelled after the deadline — late, a refund pending
const PAID = booking('00000000-0000-4000-8000-0000000000d3', 'AR-20991231-QC03', { status: 'cancelled', cancelled_at: now, cancel_reason_code: 'guest_request', cancelled_via: 'assistant',
  cancel_late: true, refund_pending_at: now, payment_status: 'paid', booking_source: 'assistant_whatsapp' });
const REQ = {
  id: '00000000-0000-4000-8000-0000000000e2', reservation_id: ASKED.id, ref: ASKED.ref, branch: 'airport-road', source: 'assistant', reason_code: 'guest_request',
  note: null, why: 'phone_mismatch', status: 'pending', needs_reply: true, requested_label: 'المساعد', mine: false, decided_label: null, decided_at: null, reject_reason: null,
  created_at: now, is_test: false, guest_name: ASKED.guest_name, check_in: ASKED.check_in, check_out: ASKED.check_out, booking_status: 'confirmed', room_name_ar: 'غرفة الفحص',
};
const STAFF_USERS = [
  { user_id: '00000000-0000-4000-8000-0000000000f1', email: 'fo1@example.invalid', last_sign_in_at: now, invited_at: now, confirmed: true, mfa_enrolled: false, full_name: 'استقبال طريق المطار', role: 'reception', branch: 'airport-road', active: true,
    permissions: { overview: 'view', bookings: 'edit', bookings_cancel: 'none', users: 'none', audit: 'view' } },
];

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

async function context(browser, who, w, h) {
  const calls = [];
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, locale: 'ar-SA', colorScheme: 'light' });
  await ctx.route(`${STUB}/**`, async (r) => {
    const u = r.request().url();
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    const ok = (body) => r.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(body) });
    const path = new URL(u).pathname;
    const body = () => JSON.parse(r.request().postData() || '{}');
    if (/\/rpc\/my_staff$/.test(path)) return ok(meOf(who));
    if (/\/auth\/v1\/user/.test(path)) return ok(USER);
    if (/\/rpc\/staff_cancel_requests_pending$/.test(path)) return ok(1);
    if (/\/rpc\/staff_refunds_pending$/.test(path)) return ok(who === 'reception' ? 0 : 1);
    if (/\/rpc\/staff_refund_done$/.test(path)) {
      calls.push({ fn: 'staff_refund_done', body: body() });
      return ok({ ok: true, ref: PAID.ref });
    }
    if (/\/rpc\/staff_cancel_requests$/.test(path)) {
      const st = body().p_status;
      calls.push({ fn: 'staff_cancel_requests', body: body() });
      return ok(st === 'decided' ? [] : st === 'mine' ? (who === 'reception' ? [{ ...REQ, mine: true }] : []) : [REQ]);
    }
    if (/\/rpc\/set_permissions$/.test(path)) {
      calls.push({ fn: 'set_permissions', body: body() });
      return ok({ ok: true, batch_id: '00000000-0000-4000-8000-0000000000b1', permissions: {} });
    }
    if (/\/functions\/v1\/booking-admin$/.test(path)) {
      const b = body();
      calls.push({ fn: 'booking-admin', body: b });
      if (b.action === 'cancel-request') return ok({ ok: true, created: true, request_id: 'x', ref: FREE.ref, emailed: true });
      if (b.action === 'cancel-approve') return ok({ ok: true, ref: ASKED.ref, guest_notified: true });
      if (b.action === 'cancel-reject') return ok({ ok: true, rejected: true, ref: ASKED.ref, guest_reply: true, reply: 'sent' });
      return ok({ ok: true, ref: FREE.ref, low: [] });
    }
    if (/\/functions\/v1\/admin-users$/.test(path)) return ok({ ok: true, users: STAFF_USERS });
    if (/\/rest\/v1\/reservations$/.test(path) && r.request().method() === 'GET') return ok([FREE, ASKED, PAID]);
    if (/\/rest\/v1\/room_types$/.test(path)) return ok([{ id: RT, branch: 'airport-road', slug: 'qa-room', name_ar: 'غرفة الفحص', name_en: 'QA room', bookable: true, active: true, sort: 1, base_rate: 300, capacity: 2, extra_beds_max: 1 }]);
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
  await page.locator(`[data-ref="${ref}"]`).first().waitFor({ timeout: 30000 });
  await page.locator(`[data-ref="${ref}"]`).first().click();
  await page.locator('[data-action="print"]').waitFor({ timeout: 10000 });
  await page.waitForTimeout(500);
};
const closeDrawer = async (page) => {
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
};
const bodyText = async (page) => (await page.locator('body').textContent()) ?? '';

const browser = await chromium.launch({ channel: 'chrome' });
for (const [w, h] of [[1280, 900], [375, 812]]) {
  // ── reception: «طلب إلغاء» only ──
  {
    const tag = `reception @${w}`;
    const { ctx, calls } = await context(browser, 'reception', w, h);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => failures.push(`${tag} page error: ${e.message}`));
    await page.goto(`${BASE}/bookings`, { waitUntil: 'load' });
    await page.locator(`[data-ref="${FREE.ref}"]`).first().waitFor({ timeout: 30000 });
    check((await page.locator('[data-cancel-pending]').textContent())?.trim() === '1', `${tag}: the «طلبات الإلغاء» badge`);
    check(((await bodyText(page)).includes('سرير إضافي بانتظار الاستقبال')), `${tag}: the pending extra bed chip`);
    await openBooking(page, FREE.ref);
    check((await page.locator('[data-action="cancel"]').count()) === 0, `${tag}: «إلغاء الحجز» shown without the permission`);
    check((await page.locator('[data-refund-alert]').count()) === 0, `${tag}: the refund alert shown without the permission`);
    const ask = page.locator('[data-action="cancel-request"]');
    check((await ask.count()) === 1 && (await ask.textContent())?.trim() === 'طلب إلغاء', `${tag}: «طلب إلغاء» missing`);
    await ask.click();
    const dlg = page.locator('dialog[open]').filter({ has: page.locator('#cancel-reason') });
    await dlg.waitFor({ timeout: 10000 });
    check(((await dlg.textContent()) ?? '').includes('طلب إلغاء الحجز') && ((await dlg.textContent()) ?? '').includes('إرسال طلب الإلغاء'), `${tag}: the request dialog's title / button`);
    await dlg.locator('#cancel-reason').selectOption('no_availability');
    await dlg.locator('#cancel-note').fill('الغرفة مشغولة من نزيل');
    await page.screenshot({ path: join(SHOTS, `request-dialog-${w}.png`) });
    await dlg.locator('[data-action="confirm-go"]').click();
    await page.waitForTimeout(1200);
    const c = calls.find((x) => x.fn === 'booking-admin');
    check(c && c.body.action === 'cancel-request' && c.body.id === FREE.id && c.body.reason_code === 'no_availability' && c.body.note === 'الغرفة مشغولة من نزيل', `${tag}: cancel-request sent as ${JSON.stringify(c?.body)}`);
    check((await bodyText(page)).includes(`أُرسل طلب إلغاء الحجز ${FREE.ref}`), `${tag}: no toast after the request`);
    if (await page.locator('[data-action="print"]').count()) await closeDrawer(page);
    // a booking with a pending request: the card, no second request, no decision buttons
    await openBooking(page, ASKED.ref);
    check((await page.locator('[data-cancel-request="pending"]').count()) === 1, `${tag}: the pending request card`);
    check((await page.locator('[data-action="cancel-request"]').count()) === 0, `${tag}: a second «طلب إلغاء» while one waits`);
    check((await page.locator('[data-action="cancel-approve"]').count()) === 0, `${tag}: «موافقة» shown without the permission`);
    await closeDrawer(page);
    // the list
    await page.locator('[data-action="cancel-requests"]').first().click();
    await page.locator('[data-cancel-requests]').waitFor({ timeout: 10000 });
    await page.locator(`[data-req="${ASKED.ref}"]`).waitFor({ timeout: 10000 });
    check((await page.locator('[data-cancel-requests] [data-action="cancel-approve"]').count()) === 0, `${tag}: «موافقة» in the list without the permission`);
    await page.locator('[data-req-tab="mine"]').click();
    await page.waitForTimeout(600);
    check(calls.some((x) => x.fn === 'staff_cancel_requests' && x.body.p_status === 'mine'), `${tag}: «طلباتي» not read`);
    await page.screenshot({ path: join(SHOTS, `reception-list-${w}.png`), fullPage: false });
    await ctx.close();
  }
  // ── a holder (management): «إلغاء الحجز», «موافقة», «رفض» ──
  {
    const tag = `holder @${w}`;
    const { ctx, calls } = await context(browser, 'management', w, h);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => failures.push(`${tag} page error: ${e.message}`));
    await openBooking(page, FREE.ref);
    check((await page.locator('[data-action="cancel"]').count()) === 1 && (await page.locator('[data-action="cancel-request"]').count()) === 0, `${tag}: «إلغاء الحجز» / «طلب إلغاء»`);
    await closeDrawer(page);
    await openBooking(page, ASKED.ref);
    const ap = page.locator('[data-cancel-request="pending"] [data-action="cancel-approve"]');
    check((await ap.count()) === 1, `${tag}: «موافقة» on the booking`);
    await ap.click();
    const go = page.locator('[data-action="cancel-approve-go"]');
    await go.waitFor({ timeout: 10000 });
    await page.screenshot({ path: join(SHOTS, `approve-${w}.png`) });
    await go.click();
    await page.waitForTimeout(1200);
    const a = calls.find((x) => x.fn === 'booking-admin' && x.body.action === 'cancel-approve');
    check(a && a.body.id === REQ.id, `${tag}: cancel-approve sent as ${JSON.stringify(a?.body)}`);
    check((await bodyText(page)).includes(`أُلغي الحجز ${ASKED.ref} بالموافقة على الطلب`), `${tag}: no toast after the approval`);
    if (await page.locator('[data-action="print"]').count()) await closeDrawer(page);
    await page.locator('[data-action="cancel-requests"]').first().click();
    await page.locator(`[data-req="${ASKED.ref}"]`).waitFor({ timeout: 10000 });
    await page.locator(`[data-req="${ASKED.ref}"] [data-action="cancel-reject"]`).click();
    const rgo = page.locator('[data-action="cancel-reject-go"]');
    await rgo.waitFor({ timeout: 10000 });
    check(await rgo.isDisabled(), `${tag}: «رفض الطلب» enabled without a reason`);
    await page.locator('#reject-why').fill('مت');
    check(await rgo.isDisabled(), `${tag}: «رفض الطلب» enabled with 2 letters`);
    await page.locator('#reject-why').fill('الضيف وصل');
    // the guest asked in a conversation: a reply for the guest is required (6 Dec 2026)
    const reply = page.locator('[data-reject-reply]');
    check((await reply.count()) === 1 && ((await page.locator('label[for="reject-reply"]').textContent()) ?? '').includes('رد للضيف (إلزامي)'), `${tag}: the «رد للضيف (إلزامي)» field`);
    check(await rgo.isDisabled(), `${tag}: «رفض الطلب» enabled without a guest reply`);
    await reply.fill('الحجز باقٍ، ونتطلع لاستقبالك.');
    check(await rgo.isEnabled(), `${tag}: «رفض الطلب» disabled with a reason and a reply`);
    await page.screenshot({ path: join(SHOTS, `reject-reply-${w}.png`) });
    await rgo.click();
    await page.waitForTimeout(1200);
    const rj = calls.find((x) => x.fn === 'booking-admin' && x.body.action === 'cancel-reject');
    check(rj && rj.body.id === REQ.id && rj.body.note === 'الضيف وصل' && rj.body.guest_reply === 'الحجز باقٍ، ونتطلع لاستقبالك.', `${tag}: cancel-reject sent as ${JSON.stringify(rj?.body)}`);
    check((await bodyText(page)).includes(`رُفض طلب إلغاء الحجز ${ASKED.ref}`) && (await bodyText(page)).includes('وصل ردك للضيف في المحادثة'), `${tag}: no toast after the rejection`);
    const tabs = await page.locator('[data-req-tab]').allTextContents();
    check(tabs.map((t) => t.trim()).join('|') === 'بانتظار الموافقة|طلباتي|منتهية', `${tag}: the request tabs ${tabs.join('|')}`);
    // the refund: the alert, the row chips, the card and «تم الاسترداد»
    await page.goto(`${BASE}/bookings`, { waitUntil: 'load' });
    await page.locator(`[data-ref="${PAID.ref}"]`).first().waitFor({ timeout: 30000 });
    check((await page.locator('[data-refund-alert]').count()) === 1 && ((await page.locator('[data-refund-alert]').textContent()) ?? '').includes('بانتظار الاسترداد'), `${tag}: the refund alert`);
    check((await page.locator('[data-row-late]').count()) >= 1 && (await page.locator('[data-row-refund]').count()) >= 1, `${tag}: «إلغاء متأخر» / «استرداد مطلوب» on the row`);
    await openBooking(page, PAID.ref);
    check(((await page.locator('[data-cancel-late]').textContent()) ?? '').includes('لم يُذكر للضيف أي رسوم'), `${tag}: the late cancellation in the details`);
    check((await page.locator('[data-refund-card]').count()) === 1, `${tag}: the refund card`);
    await page.screenshot({ path: join(SHOTS, `refund-${w}.png`) });
    await page.locator('[data-action="refund-done"]').click();
    const rgo2 = page.locator('[data-action="confirm-go"]').filter({ hasText: 'تأكيد الاسترداد' });
    await rgo2.waitFor({ timeout: 10000 });
    await rgo2.click();
    await page.waitForTimeout(1200);
    const rd = calls.find((x) => x.fn === 'staff_refund_done');
    check(rd && rd.body.p_id === PAID.id, `${tag}: staff_refund_done sent as ${JSON.stringify(rd?.body)}`);
    check((await bodyText(page)).includes(`سُجّل الاسترداد للحجز ${PAID.ref}`), `${tag}: no toast after «تم الاسترداد»`);
    if (await page.locator('[data-action="print"]').count()) await closeDrawer(page);
    // «المستخدمون»: management cannot change «إلغاء الحجوزات»
    await page.goto(`${BASE}/users`, { waitUntil: 'load' });
    await page.locator('[data-action="perms"]').first().waitFor({ timeout: 30000 });
    await page.locator('[data-action="perms"]').first().click();
    const row = page.locator('[data-tour="perm-cancel"]');
    await row.waitFor({ timeout: 10000 });
    const segs = row.locator('button[role="radio"]');
    check((await segs.count()) === 2 && (await segs.allTextContents()).join('|') === 'غير مسموح|مسموح', `${tag}: «إلغاء الحجوزات» options ${(await segs.allTextContents()).join('|')}`);
    check(await segs.first().isDisabled(), `${tag}: «إلغاء الحجوزات» changeable by management`);
    check(((await row.textContent()) ?? '').includes('يغيّرها مدير النظام فقط.'), `${tag}: the lock hint`);
    await ctx.close();
  }
  // ── the system admin: «إلغاء الحجوزات» changeable ──
  {
    const tag = `system admin @${w}`;
    const { ctx, calls } = await context(browser, 'admin', w, h);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => failures.push(`${tag} page error: ${e.message}`));
    await page.goto(`${BASE}/users`, { waitUntil: 'load' });
    await page.locator('[data-action="perms"]').first().waitFor({ timeout: 30000 });
    await page.locator('[data-action="perms"]').first().click();
    const row = page.locator('[data-tour="perm-cancel"]');
    await row.waitFor({ timeout: 10000 });
    const segs = row.locator('button[role="radio"]');
    check(await segs.last().isEnabled(), `${tag}: «إلغاء الحجوزات» locked for the system admin`);
    check((await segs.first().getAttribute('aria-checked')) === 'true', `${tag}: reception's «إلغاء الحجوزات» not shown as «غير مسموح»`);
    await segs.last().click();
    await page.screenshot({ path: join(SHOTS, `users-admin-${w}.png`) });
    check((await segs.last().getAttribute('aria-checked')) === 'true', `${tag}: «مسموح» not selected after a click`);
    void calls;
    await ctx.close();
  }
}
await browser.close();
await server.close();
if (failures.length) {
  console.error(`\ncancel-control-check: ${failures.length} of ${checks} failed`);
  process.exit(1);
}
console.log(`\n✓ cancel-control-check: ${checks}/${checks} passed (screenshots in ${SHOTS})`);
