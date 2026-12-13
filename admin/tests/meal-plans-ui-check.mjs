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
    { code: 'breakfast', name_ar: 'الإفطار', name_en: 'Breakfast', sort: 0, active: true, builtin: true, booked: true, in_plans: 3 },
    { code: 'lunch', name_ar: 'الغداء', name_en: 'Lunch', sort: 1, active: true, builtin: true, booked: false, in_plans: 2 },
    { code: 'dinner', name_ar: 'العشاء', name_en: 'Dinner', sort: 2, active: true, builtin: true, booked: false, in_plans: 3 },
    { code: 'iftar', name_ar: 'الإفطار الرمضاني', name_en: 'Iftar', sort: 3, active: true, builtin: false, booked: false, in_plans: 1 },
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
  check(await card.locator('[data-meal-list] [data-meal]').count() === 4 && text.includes('الإفطار الرمضاني'), `${tag}: the meals listed, the new one included`);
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
