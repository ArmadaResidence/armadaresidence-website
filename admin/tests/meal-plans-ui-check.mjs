// Seasonal meals (Ahmed, 13 Dec 2026 — DECISIONS.md 2026-12-13 «Seasonal meals»): Settings → «الوجبات والخطط», offline (a Vite
// dev server on a stub Supabase origin, a fake session; nothing reaches a project):
//   «الوجبات»: the built-in meals and a new one, «+ وجبة» (the shared Modal, the names, «حفظ الوجبة» → meal_save);
//   «الخطط»: each branch's switch with its status line («مفتوحة الآن» / «مغلقة الآن حتى {date}» / «مغلقة الآن — تفتح من {date}»),
//   «+ خطة» (needs a meal → meal_plan_create with the meals chosen, «متوقفة في الفرعين» in the toast);
//   «فترات فتح وإيقاف الخطط»: newest first with «سارية الآن» / «قادمة» / «منتهية»; an ended one read only, a current one
//   «تعديل تاريخ النهاية», an upcoming one edited / deleted; «+ فترة»: no «الغرفة فقط» among the plans, every weekday on, the
//   state «إيقاف البيع» by default, the bookings line («يوجد 3 حجوزات قائمة بهذه الخطة في هذه الفترة — لن تتغير.», none at 0),
//   Esc on an unsaved dialog → «تعديلات غير محفوظة», «حفظ الفترة» → meal_period_save, «تراجع» → revert_batch with that batch;
//   reception (settings: view, one branch): nothing to add or edit.
// Seasonal meals, session 2 (13 Dec 2026): «يُقدَّم في» per meal (its own «حفظ» → meal_serve_day_set, «تراجع»); «وجبات المناسبات»:
//   upcoming / ended, «المحجوز {n} من {limit}» per branch, the per-branch switch (meal_event_switch, «تراجع»), an event with
//   bookings: no delete, the locked line, the price and the dinner option fixed in its dialog; «+ مناسبة»: every branch's
//   switch OFF by default, «حفظ المناسبة» waits for the price, seats and cut-off; an edit → meal_event_save as shown.
// admin 1440 light + dark and 375, reception 1440; Western digits, no horizontal scroll, axe.
//   node admin/tests/meal-plans-ui-check.mjs
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const STUB = 'https://qa-stub.supabase.invalid';
process.env.VITE_SUPABASE_URL = STUB;
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_qa_stub';
const server = await createServer({ root: ROOT, configFile: join(ROOT, 'vite.config.ts'), server: { port: 0, host: '127.0.0.1', strictPort: false }, logLevel: 'error' });
await server.listen();
const SHOTS = join(ROOT, '..', 'screenshots', 'meal-plans');
mkdirSync(SHOTS, { recursive: true });
const BASE = server.resolvedUrls.local[0].replace(/\/$/, '');

const SECTIONS = ['settings', 'bookings'];
const me = (role, branch, perms) => ({
  role, branch, full_name: 'مستخدم تجريبي للفحص', active: true, needs_second_factor: false, needs_mfa: false, second_factor: 'code',
  verified_at: new Date().toISOString(), email: 'qa@example.invalid', is_admin: role === 'admin', backup_codes_left: 10,
  permissions: Object.fromEntries(SECTIONS.map((s) => [s, perms[s] ?? 'view'])),
  sections: SECTIONS.map((key, i) => ({ key, label_ar: key, sort: i, editable: true })),
});
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Riyadh' });
const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const both = (o) => ({ 'airport-road': o, 'shafa-road': o });
const OPEN = { open: true, next_change: null, until: null, from: null, reopens: false };
const PLAN = (code, ar, en, meals, sort, extra = {}) => ({ code, name_ar: ar, name_en: en, meals, discount_pct: null, sort, active: true, builtin: true, booked: true,
  branches: both(code === 'room_only' || code === 'bed_and_breakfast'), status: both(code === 'room_only' || code === 'bed_and_breakfast' ? OPEN : { open: false, next_change: null, until: null, from: null, reopens: false }), ...extra });
const SETTINGS = () => ({
  today,
  prices: [
    { id: id(1), branch: 'airport-road', meal: 'breakfast', effective_from: '2026-01-01', price: 20, created_at: '2026-12-06T00:00:00Z', created_by: null, past: true },
    { id: id(2), branch: 'airport-road', meal: 'iftar', effective_from: addDays(today, 30), price: 70, created_at: '2026-12-13T00:00:00Z', created_by: 'QA', past: false },
  ],
  meals: [
    { code: 'breakfast', name_ar: 'الإفطار', name_en: 'Breakfast', sort: 0, active: true, builtin: true, booked: true, in_plans: 3, serve_day: 'next_morning' },
    { code: 'lunch', name_ar: 'الغداء', name_en: 'Lunch', sort: 1, active: true, builtin: true, booked: false, in_plans: 2, serve_day: 'same_day' },
    { code: 'dinner', name_ar: 'العشاء', name_en: 'Dinner', sort: 2, active: true, builtin: true, booked: false, in_plans: 3, serve_day: 'same_day' },
    { code: 'iftar', name_ar: 'الإفطار الرمضاني', name_en: 'Iftar', sort: 3, active: true, builtin: false, booked: false, in_plans: 1, serve_day: 'same_day' },
    { code: 'snack', name_ar: 'وجبة خفيفة', name_en: 'Snack', sort: 4, active: true, builtin: false, booked: false, in_plans: 0, serve_day: 'same_day' },
  ],
  plans: [
    PLAN('room_only', 'الغرفة فقط', 'Room only', [], 0),
    PLAN('bed_and_breakfast', 'شامل الإفطار', 'Breakfast included', ['breakfast'], 1, { status: { 'airport-road': { open: false, next_change: addDays(today, 5), until: addDays(today, 4), from: addDays(today, 5), reopens: true }, 'shafa-road': OPEN } }),
    PLAN('half_board', 'نصف إقامة', 'Half board', ['breakfast', 'dinner'], 2, { status: { 'airport-road': { open: false, next_change: addDays(today, 3), until: null, from: addDays(today, 3), reopens: false }, 'shafa-road': { open: false, next_change: null, until: null, from: null, reopens: false } } }),
    PLAN('ramadan_package', 'باقة رمضان', 'Ramadan package', ['iftar'], 7, { builtin: false, booked: false, branches: both(false) }),
  ],
  periods: [
    { id: id(31), branch: 'airport-road', plan: 'half_board', start_date: addDays(today, 3), end_date: addDays(today, 9), weekdays: 127, state: 'open', note: 'رمضان', created_at: '2026-12-13T10:00:00Z', created_by: 'QA', phase: 'upcoming' },
    { id: id(32), branch: 'airport-road', plan: 'bed_and_breakfast', start_date: addDays(today, -1), end_date: addDays(today, 4), weekdays: 127, state: 'closed', note: null, created_at: '2026-12-12T10:00:00Z', created_by: 'QA', phase: 'current' },
    { id: id(33), branch: 'airport-road', plan: 'half_board', start_date: '2026-11-01', end_date: '2026-11-05', weekdays: 32, state: 'closed', note: null, created_at: '2026-11-01T10:00:00Z', created_by: 'QA', phase: 'ended' },
  ],
  child_tiers: [{ max_age: 6, pct: 0 }, { max_age: 12, pct: 50 }],
  events: [
    { id: id(51), name_ar: 'عشاء ليلة رأس السنة', name_en: 'New Year gala dinner', description_ar: 'بوفيه مفتوح', description_en: 'Open buffet', event_date: addDays(today, 10),
      child_tiers: null, created_at: '2026-12-13T10:00:00Z', phase: 'upcoming', held: true, booked: true,
      branches: [{ id: id(61), branch: 'airport-road', enabled: true, price_adult: 250, seats: 60, cutoff_at: `${addDays(today, 9)}T18:00:00+03:00`, replaces_dinner: true, taken: 40, held: true }] },
    { id: id(52), name_ar: 'سحور رمضان', name_en: 'Ramadan suhoor', description_ar: null, description_en: null, event_date: addDays(today, 20),
      child_tiers: [{ max_age: 6, pct: 0 }], created_at: '2026-12-13T11:00:00Z', phase: 'upcoming', held: false, booked: false,
      branches: [{ id: id(62), branch: 'airport-road', enabled: false, price_adult: 80, seats: 30, cutoff_at: `${addDays(today, 19)}T21:30:00+03:00`, replaces_dinner: false, taken: 0, held: false },
                 { id: id(63), branch: 'shafa-road', enabled: false, price_adult: 80, seats: 20, cutoff_at: `${addDays(today, 19)}T21:30:00+03:00`, replaces_dinner: false, taken: 0, held: false }] },
    { id: id(53), name_ar: 'عشاء اليوم الوطني', name_en: 'National Day dinner', description_ar: null, description_en: null, event_date: '2026-09-23',
      child_tiers: null, created_at: '2026-09-01T10:00:00Z', phase: 'ended', held: true, booked: true,
      branches: [{ id: id(64), branch: 'airport-road', enabled: false, price_adult: 150, seats: 50, cutoff_at: '2026-09-22T18:00:00+03:00', replaces_dinner: false, taken: 12, held: true }] },
  ],
});
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const exp = Math.floor(Date.now() / 1000) + 3600;
const USER = { id: id(1), aud: 'authenticated', role: 'authenticated', email: 'qa@example.invalid', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
const TOKEN = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: USER.id, role: 'authenticated', aud: 'authenticated', exp, session_id: 'qa-stub' })}.qa`;
const SESSION = { access_token: TOKEN, refresh_token: 'qa-stub', token_type: 'bearer', expires_in: 3600, expires_at: exp, user: USER };

const failures = [];
let checks = 0;
const check = (ok, m) => {
  checks++;
  if (!ok) failures.push(m), console.log(`  ✗ ${m}`);
};
async function sane(page, tag) {
  const text = await page.evaluate(() => document.body.innerText);
  check(!/[٠-٩۰-۹]/.test(text), `${tag}: Western digits only`);
  check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${tag}: no horizontal page scroll`);
  await page.addScriptTag({ content: AXE });
  const v = await page.evaluate(async () => (await window.axe.run(document.querySelector('[data-meal-plans]')?.closest('main') ?? document, { resultTypes: ['violations'] })).violations
    .filter((x) => x.impact === 'serious' || x.impact === 'critical').map((x) => `${x.id}: ${x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`));
  check(v.length === 0, `${tag}: axe zero serious / critical — ${v.join(' ; ')}`);
}

const RUNS = [
  ['admin', null, { settings: 'edit' }, 1440, 'light'], ['admin', null, { settings: 'edit' }, 1440, 'dark'], ['admin', null, { settings: 'edit' }, 375, 'light'],
  ['reception', 'airport-road', { settings: 'view' }, 1440, 'light'],
];
const browser = await chromium.launch({ channel: 'chrome' });
for (const [role, branch, perms, w, scheme] of RUNS) {
  const tag = `${role} ${w} ${scheme}`;
  const calls = [];
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, locale: 'ar-SA', colorScheme: scheme });
  await ctx.route(`${STUB}/**`, async (r) => {
    const u = r.request().url();
    const cors = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range' };
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const ok = (body) => r.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(body) });
    const fn = (u.match(/\/rest\/v1\/rpc\/([a-z_]+)/) ?? [])[1];
    let body = null;
    try { body = r.request().postDataJSON(); } catch { /* none */ }
    if (fn) calls.push({ fn, body });
    if (fn === 'my_staff') return ok(me(role, branch, perms));
    if (fn === 'meal_settings') return ok(SETTINGS());
    if (fn === 'meal_period_bookings') return ok({ count: body?.p_state === 'open' ? 0 : 3 });
    if (fn === 'meal_period_save') return ok({ ok: true, batch_id: id(901), ids: [id(41)], bookings: 3 });
    if (fn === 'meal_period_delete') return ok({ ok: true, batch_id: id(902) });
    if (fn === 'meal_plan_create') return ok({ ok: true, batch_id: id(903), code: 'suhoor_plan' });
    if (fn === 'meal_save') return ok({ ok: true, batch_id: id(904), code: 'suhoor' });
    if (fn === 'revert_batch') return ok({ ok: true, reverted: 1 });
    if (fn === 'meal_serve_day_set') return ok({ ok: true, batch_id: id(905) });
    if (fn === 'meal_event_switch') return ok({ ok: true, batch_id: id(906) });
    if (fn === 'meal_event_save') return ok({ ok: true, batch_id: id(907), id: body?.p_id ?? id(54), created: !body?.p_id });
    if (/\/rest\/v1\/branches/.test(u)) return ok([{ slug: 'airport-road', name_ar: 'أرمادا ريزيدنس – طريق المطار', name_en: 'Airport Road', sort: 1 }, { slug: 'shafa-road', name_ar: 'أرمادا ريزيدنس – طريق الشفا', name_en: 'Shafa Road', sort: 2 }]);
    if (/\/auth\/v1\/user/.test(u)) return ok(USER);
    if (fn) return ok(null);
    return ok([]);
  });
  await ctx.addInitScript(([k, v]) => {
    try { localStorage.setItem(k, v); localStorage.setItem('armada-tour-test', '0'); } catch {}
  }, ['sb-qa-stub-auth-token', JSON.stringify(SESSION)]);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${BASE}/settings`, { waitUntil: 'load' });
  const card = page.locator('[data-meal-plans]');
  await card.locator('[data-meal-periods]').waitFor({ timeout: 30000 });
  const text = await card.innerText();
  // the meals
  check(await card.locator('[data-meal-list] [data-meal]').count() === 5 && text.includes('الإفطار الرمضاني'), `${tag}: the meals listed, the new one included`);
  // the plans' status lines
  const st = async (k) => (await card.locator(`[data-plan-status="${k}"]`).first().innerText()).trim();
  check(await card.locator('[data-plan-status^="room_only:"]').count() === 0, `${tag}: room only carries no switch`);
  if (!branch) check(await st('bed_and_breakfast:shafa-road') === 'مفتوحة الآن', `${tag}: «مفتوحة الآن»`);
  else check(await card.locator('[data-plan-status$=":shafa-road"]').count() === 0, `${tag}: a one-branch user sees its branch only`);
  check((await st('bed_and_breakfast:airport-road')).startsWith('مغلقة الآن حتى ') && /\d{4}/.test(await st('bed_and_breakfast:airport-road')), `${tag}: «مغلقة الآن حتى {date}» (${await st('bed_and_breakfast:airport-road')})`);
  check((await st('half_board:airport-road')).startsWith('مغلقة الآن — تفتح من '), `${tag}: «مغلقة الآن — تفتح من {date}» (${await st('half_board:airport-road')})`);
  if (!branch) check(await st('half_board:shafa-road') === 'مغلقة الآن', `${tag}: «مغلقة الآن» with nothing ahead`);
  check(await card.locator('[data-switch="meal-plan:ramadan_package:airport-road"]').isChecked() === false, `${tag}: a new plan OFF at the branch`);
  // the periods: newest first, the chips, the edit rules
  const phases = await card.locator('[data-period]').evaluateAll((els) => els.map((e) => e.getAttribute('data-phase')));
  check(JSON.stringify(phases) === '["upcoming","current","ended"]', `${tag}: the periods newest first (${phases})`);
  for (const t of ['سارية الآن', 'قادمة', 'منتهية']) check(text.includes(t), `${tag}: the chip «${t}»`);
  const ended = card.locator(`[data-period="${id(33)}"]`);
  check(await ended.locator('button').count() === 0, `${tag}: an ended period read only`);
  check((await ended.innerText()).includes('جمعة'), `${tag}: the weekdays of a Friday-only period named`);
  const edit = role === 'admin';
  check((await card.locator(`[data-period="${id(32)}"] button`).count()) === (edit ? 1 : 0), `${tag}: a current period: only «تعديل تاريخ النهاية»`);
  check((await card.locator(`[data-period="${id(31)}"] button`).count()) === (edit ? 2 : 0), `${tag}: an upcoming period: edit and delete`);
  for (const a of ['add-period', 'add-plan', 'add-meal']) check((await card.locator(`[data-action="${a}"]`).count()) === (edit ? 1 : 0), `${tag}: «${a}» only with settings: edit on every branch`);
  await sane(page, tag);
  await card.screenshot({ path: join(SHOTS, `card-${role}-${w}-${scheme}.png`) });
  if (edit) {
    // «+ فترة»
    await card.locator('[data-action="add-period"]').click();
    const dlg = page.locator('dialog[open]');
    await dlg.waitFor();
    check(await dlg.locator('[data-pd-plan="room_only"]').count() === 0, `${tag}: «الغرفة فقط» never among the plans`);
    check(await dlg.locator('[data-pd-plan="ramadan_package"]').count() === 1, `${tag}: a new plan among them`);
    check(await dlg.locator('[data-pd-day="all"]').getAttribute('aria-pressed') === 'true' && await dlg.locator('[data-pd-day][aria-pressed="true"]').count() === 8, `${tag}: every weekday on by default`);
    check(await dlg.locator('[data-pd-state="closed"]').getAttribute('aria-pressed') === 'true', `${tag}: «إيقاف البيع» by default`);
    check(await dlg.locator('[data-action="save-period"]').isDisabled(), `${tag}: «حفظ الفترة» waits for a plan`);
    check((await dlg.innerText()).includes('الأحدث هي المعتمدة'), `${tag}: the overlap rule shown`);
    await dlg.locator('[data-pd-plan="half_board"]').click();
    await dlg.locator('[data-period-bookings]').waitFor({ timeout: 5000 }).catch(() => {});
    const note = (await dlg.locator('[data-period-bookings]').innerText().catch(() => '')).trim();
    check(note === 'يوجد 3 حجوزات قائمة بهذه الخطة في هذه الفترة — لن تتغير.', `${tag}: the bookings line (${note})`);
    await sane(page, `${tag} «+ فترة»`);
    await dlg.screenshot({ path: join(SHOTS, `period-dialog-${w}-${scheme}.png`) });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    const guard = page.locator('dialog[open]', { hasText: 'تعديلات غير محفوظة' });
    check(await guard.count() >= 1 && await page.getByText('لديك تعديلات لم تُحفظ في هذه النافذة', { exact: false }).filter({ visible: true }).count() === 1, `${tag}: Esc on an unsaved period asks first («تعديلات غير محفوظة»)`);
    await page.getByRole('button', { name: 'متابعة التعديل' }).filter({ visible: true }).click();
    await dlg.locator('[data-action="save-period"]').click();
    await page.getByRole('button', { name: 'تراجع' }).waitFor({ timeout: 5000 });
    const save = calls.find((c) => c.fn === 'meal_period_save')?.body ?? {};
    check(save.p_id === null && JSON.stringify(save.p_branches) === '["airport-road"]' && JSON.stringify(save.p_plans) === '["half_board"]' && save.p_weekdays === 127 && save.p_state === 'closed' && save.p_start === today,
      `${tag}: meal_period_save as chosen (${JSON.stringify(save)})`);
    check(!calls.some((c) => c.fn === 'site_rebuild') && await page.locator('dialog[open]').count() === 0, `${tag}: a period asks for no rebuild (no dialog left open)`);
    await page.getByRole('button', { name: 'تراجع' }).click();
    await page.waitForTimeout(500);
    check(calls.some((c) => c.fn === 'revert_batch' && c.body?.p_batch === id(901)), `${tag}: «تراجع» → revert_batch with that batch (${JSON.stringify(calls.filter((c) => c.fn === 'revert_batch').map((c) => c.body))})`);
    // «+ خطة»
    await card.locator('[data-action="add-plan"]').click();
    const pd = page.locator('dialog[open]');
    await pd.locator('#plan-ar').fill('باقة السحور');
    await pd.locator('#plan-en').fill('Suhoor plan');
    check(await pd.locator('[data-action="save-new-plan"]').isDisabled(), `${tag}: a plan needs a meal`);
    await pd.locator('[data-new-plan-meal="iftar"]').click();
    await pd.locator('[data-action="save-new-plan"]').click();
    await page.waitForTimeout(500);
    const pc = calls.find((c) => c.fn === 'meal_plan_create')?.body ?? {};
    check(pc.p_name_ar === 'باقة السحور' && pc.p_name_en === 'Suhoor plan' && JSON.stringify(pc.p_meals) === '["iftar"]', `${tag}: meal_plan_create (${JSON.stringify(pc)})`);
    check((await page.locator('body').innerText()).includes('متوقفة في الفرعين'), `${tag}: the toast says the new plan starts OFF`);
    // «+ وجبة»
    await card.locator('[data-action="add-meal"]').click();
    const md = page.locator('dialog[open]');
    await md.locator('#meal-ar').fill('السحور');
    await md.locator('#meal-en').fill('Suhoor');
    await md.locator('[data-action="save-meal"]').click();
    await page.waitForTimeout(500);
    const ms = calls.find((c) => c.fn === 'meal_save')?.body ?? {};
    check(ms.p_code === null && ms.p_name_ar === 'السحور' && ms.p_name_en === 'Suhoor' && ms.p_active === true, `${tag}: meal_save (${JSON.stringify(ms)})`);
  }
  // ── seasonal meals, session 2: «يُقدَّم في» and «وجبات المناسبات» ──
  {
    const sel = card.locator('[data-serve-day="breakfast"]');
    check(await sel.inputValue() === 'next_morning' && await card.locator('[data-serve-day="lunch"]').inputValue() === 'same_day', `${tag}: «يُقدَّم في» seeded — breakfast the next morning, lunch the same day`);
    check(await sel.isDisabled() === !edit, `${tag}: «يُقدَّم في» editable only with settings: edit on every branch`);
    // the approved wording (Ahmed, 13 Dec 2026 in chat): the serving day, the events' explanation, the event's own percentages
    check((await sel.locator('option[value="next_morning"]').textContent())?.trim() === 'اليوم التالي لليلة', `${tag}: «يُقدَّم في» reads «اليوم التالي لليلة»`);
    check((await page.locator('[data-meal-events]').innerText()).includes('تظهر للضيف في نموذج الحجز، وفي المساعد عند تشغيل مفتاحه، فقط عندما يكون الفرع مشغَّلًا، وليلتها ضمن الإقامة، وقبل آخر موعد للحجز، والمقاعد تكفي.'), `${tag}: the events' explanation as approved`);
    check((await page.locator(`[data-event="${id(52)}"] [data-event-pcts]`).innerText()).trim() === 'نسب أطفال خاصة: حتى 6 سنوات مجانًا', `${tag}: an event's own percentage listed by its Settings band`);
    const evs = page.locator('[data-meal-events]');
    const upcoming = await evs.locator('[data-event][data-phase="upcoming"]').count();
    check(upcoming === 2, `${tag}: the upcoming events (${upcoming})`);
    const ended = evs.locator(`[data-event="${id(53)}"]`);
    check(await ended.count() === 1 && await ended.locator('button').count() === 0, `${tag}: an ended event listed, read only`);
    const gala = evs.locator(`[data-event="${id(51)}"]`);
    check((await gala.locator('[data-event-branch="airport-road"] [data-seats]').innerText()).trim() === 'المحجوز 40 من 60', `${tag}: «المحجوز 40 من 60»`);
    check(await gala.locator('[data-event-locked]').count() === 1, `${tag}: an event with bookings says what is locked`);
    check(await gala.getByRole('button', { name: /^حذف المناسبة/ }).count() === 0, `${tag}: an event with bookings has no delete`);
    check((await evs.innerText()).includes('يحل محل عشاء الخطة'), `${tag}: the dinner option shown on the list`);
    check(await evs.locator('[data-action="add-event"]').count() === (edit ? 1 : 0), `${tag}: «+ مناسبة» only with settings: edit on every branch`);
    check(await evs.locator('[data-event-switch]').count() === (edit ? 3 : 0), `${tag}: the per-branch switch only for an editor (upcoming events only)`);
    if (edit) {
      // «يُقدَّم في» → one batch, «تراجع»
      await sel.selectOption('same_day');
      await card.locator('[data-action="save-serve-day"]').first().click();
      await page.getByRole('button', { name: 'تراجع' }).waitFor({ timeout: 5000 });
      const sd = calls.find((c) => c.fn === 'meal_serve_day_set')?.body ?? {};
      check(sd.p_code === 'breakfast' && sd.p_serve_day === 'same_day', `${tag}: meal_serve_day_set (${JSON.stringify(sd)})`);
      await page.getByRole('button', { name: 'تراجع' }).click();
      await page.waitForTimeout(400);
      check(calls.some((c) => c.fn === 'revert_batch' && c.body?.p_batch === id(905)), `${tag}: «يُقدَّم في» undone through revert_batch`);
      // the per-branch switch → meal_event_switch, «تراجع»
      await evs.locator(`[data-event="${id(52)}"] [data-event-switch="shafa-road"]`).click();
      await page.getByRole('button', { name: 'تراجع' }).waitFor({ timeout: 5000 });
      const sw = calls.find((c) => c.fn === 'meal_event_switch')?.body ?? {};
      check(sw.p_event === id(52) && sw.p_branch === 'shafa-road' && sw.p_enabled === true, `${tag}: meal_event_switch (${JSON.stringify(sw)})`);
      await page.getByRole('button', { name: 'تراجع' }).click();
      await page.waitForTimeout(400);
      check(calls.some((c) => c.fn === 'revert_batch' && c.body?.p_batch === id(906)), `${tag}: the switch undone through revert_batch`);
      // «+ مناسبة»: every branch OFF by default, «حفظ المناسبة» waits
      await evs.locator('[data-action="add-event"]').click();
      const ed = page.locator('dialog[open]');
      await ed.waitFor();
      check(await ed.locator('[data-ev-enabled]').count() === 2 && (await ed.locator('[data-ev-enabled]').evaluateAll((xs) => xs.every((x) => !x.checked))), `${tag}: a new event OFF at both branches`);
      check(await ed.locator('[data-ev-replaces]').evaluateAll((xs) => xs.every((x) => !x.checked)), `${tag}: «يحل محل عشاء الخطة» off by default`);
      await ed.locator('#ev-ar').fill('عشاء العيد');
      await ed.locator('#ev-en').fill('Eid dinner');
      check(await ed.locator('[data-action="save-event"]').isDisabled(), `${tag}: «حفظ المناسبة» waits for the price, seats and cut-off`);
      check(!/date|time/.test(await ed.locator('input').evaluateAll((xs) => xs.map((x) => x.type).join(','))), `${tag}: no native date / time input in the event dialog`);
      // the children: the Settings bands read only, one optional percentage each (empty = the Settings one); no age, no «+ شريحة»
      const bandsTxt = await ed.locator('[data-event-band-label]').allInnerTexts();
      check(JSON.stringify(bandsTxt.map((x) => x.trim())) === JSON.stringify(['حتى 6 سنوات', '7–12 سنة']), `${tag}: the Settings bands listed read only (${JSON.stringify(bandsTxt)})`);
      check((await ed.innerText()).includes('نسب الأطفال الخاصة بالمناسبة (وإلا تُستخدم نسب «أسعار الأطفال»)'), `${tag}: the percentages' heading as approved`);
      check(await ed.locator('[id^="evt-age-"]').count() === 0 && await ed.getByRole('button', { name: '+ شريحة' }).count() === 0 && !(await ed.innerText()).includes('يختار الضيف فئة عمر'), `${tag}: no age field, no «+ شريحة», no band note`);
      check(await ed.locator('#evt-pct-0').inputValue() === '' && await ed.locator('#evt-pct-1').inputValue() === '', `${tag}: a new event's percentages empty (the Settings ones)`);
      check((await ed.innerText()).includes('في «أسعار الأطفال»: مجانًا') && (await ed.innerText()).includes('في «أسعار الأطفال»: 50%'), `${tag}: each band shows its Settings percentage`);
      await sane(page, `${tag} «+ مناسبة»`);
      await ed.screenshot({ path: join(SHOTS, `event-dialog-${w}-${scheme}.png`) });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
      check(await page.getByText('لديك تعديلات لم تُحفظ في هذه النافذة', { exact: false }).filter({ visible: true }).count() === 1, `${tag}: Esc on an unsaved event asks first (${await page.locator('dialog[open]').count()} open; focus ${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 120))})`);
      await page.getByRole('button', { name: 'تجاهل التعديلات والإغلاق' }).filter({ visible: true }).click();
      await page.waitForTimeout(300);
      // edit the booked one: the price and the dinner option fixed, the seats raised → meal_event_save as shown
      await gala.getByRole('button', { name: /^تعديل المناسبة/ }).click();
      const ge = page.locator('dialog[open]');
      await ge.waitFor();
      check(await ge.locator('#ev-price-airport-road').isDisabled() && await ge.locator('[data-ev-branch="airport-road"] [data-ev-replaces]').isDisabled(), `${tag}: a booked branch: the price and the dinner option fixed`);
      await ge.locator('#ev-seats-airport-road').fill('80');
      await ge.locator('[data-action="save-event"]').click();
      await page.getByRole('button', { name: 'تراجع' }).waitFor({ timeout: 5000 });
      const es = calls.find((c) => c.fn === 'meal_event_save')?.body ?? {};
      const b0 = (es.p_branches ?? [])[0] ?? {};
      check(es.p_id === id(51) && es.p_event_date === addDays(today, 10) && es.p_child_tiers === null && (es.p_branches ?? []).length === 1
        && b0.branch === 'airport-road' && b0.seats === 80 && b0.price_adult === 250 && b0.replaces_dinner === true && b0.enabled === true && b0.cutoff_at === `${addDays(today, 9)}T18:00:00+03:00`,
        `${tag}: meal_event_save as shown (${JSON.stringify(es)})`);
      // a booked event's percentages are fixed; another event: «7–12» set to 25 % → sent beside its own «0–6»
      await page.waitForTimeout(400);
      const suhoor = evs.locator(`[data-event="${id(52)}"]`);
      await suhoor.getByRole('button', { name: /^تعديل المناسبة/ }).click();
      const se = page.locator('dialog[open]');
      await se.waitFor();
      check(await se.locator('#evt-pct-0').inputValue() === '0' && await se.locator('#evt-pct-1').inputValue() === '', `${tag}: an event's own percentage shown on its band, the other empty`);
      await se.locator('#evt-pct-1').fill('25');
      await se.locator('[data-action="save-event"]').click();
      await page.getByRole('button', { name: 'تراجع' }).waitFor({ timeout: 5000 });
      const es2 = calls.filter((c) => c.fn === 'meal_event_save').at(-1)?.body ?? {};
      check(es2.p_id === id(52) && JSON.stringify(es2.p_child_tiers) === JSON.stringify([{ max_age: 6, pct: 0 }, { max_age: 12, pct: 25 }]), `${tag}: the percentages sent on the Settings limits (${JSON.stringify(es2.p_child_tiers)})`);
      await page.waitForTimeout(400);
      // «حذف المناسبة»: the title and the text approved, never «حذف نهائي»
      await suhoor.getByRole('button', { name: /^حذف المناسبة/ }).click();
      const dd = page.locator('dialog[open]');
      await dd.waitFor();
      const dt = await dd.innerText();
      check(dt.includes('حذف المناسبة') && dt.includes('حذف «سحور رمضان»؟ يمكنك التراجع خلال 30 ثانية أو من «السجل».') && !dt.includes('حذف نهائي'), `${tag}: the delete confirm as approved (${dt})`);
      await dd.getByRole('button', { name: 'إلغاء' }).click();
      await page.waitForTimeout(300);
      // the other deletes follow the same pattern (Ahmed, 14 Dec 2026 in chat): each is undone through «تراجع» or «السجل»
      const confirmOf = async (open, title, label, sent) => {
        await open();
        const cd = page.locator('dialog[open]');
        await cd.waitFor();
        const ct = await cd.innerText();
        check(ct.includes(title) && ct.includes(`حذف «${label}»؟ يمكنك التراجع خلال 30 ثانية أو من «السجل».`) && !ct.includes('حذف نهائي'), `${tag}: «${title}» as approved (${ct})`);
        if (!sent) { await cd.getByRole('button', { name: 'إلغاء' }).click(); await page.waitForTimeout(300); return; }
        await cd.getByRole('button', { name: title, exact: true }).click();
        const undo = page.getByRole('button', { name: 'تراجع' }).last();
        await undo.waitFor({ timeout: 5000 });
        check(calls.some((c) => c.fn === sent), `${tag}: «${title}» → ${sent}`);
        await undo.click();
        await page.waitForTimeout(500);
        check(calls.some((c) => c.fn === 'revert_batch' && c.body?.p_batch === id(902)), `${tag}: the deleted period's «تراجع» → revert_batch`);
      };
      await confirmOf(() => card.locator(`[data-period="${id(31)}"]`).getByRole('button', { name: /^حذف فترة/ }).click(), 'حذف الفترة', 'فترة نصف إقامة', 'meal_period_delete');
      await confirmOf(() => card.getByRole('button', { name: 'حذف الخطة باقة رمضان' }).click(), 'حذف الخطة', 'باقة رمضان', null);
      await confirmOf(async () => {
        await card.getByRole('button', { name: 'تعديل الوجبة وجبة خفيفة' }).click();
        await page.locator('dialog[open]').getByRole('button', { name: 'حذف الوجبة' }).click();
      }, 'حذف الوجبة', 'وجبة خفيفة', null);
    }
  }
  check(errors.length === 0, `${tag}: no page error — ${errors.join(' ; ')}`);
  await ctx.close();
}
await browser.close();
await server.close();
if (failures.length) {
  console.error(`meal-plans-ui-check: ${failures.length} of ${checks} failed`);
  process.exit(1);
}
console.log(`meal-plans-ui-check: ${checks} checks passed`);
