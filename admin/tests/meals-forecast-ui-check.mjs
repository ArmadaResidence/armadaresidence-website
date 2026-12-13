// «التقارير» → «الوجبات المتوقعة» (seasonal meals, session 2 — Ahmed, 13 Dec 2026; DECISIONS.md 2026-12-13 «Seasonal meals,
// session 2»), offline (a Vite dev server on a stub Supabase origin, a fake session; nothing reaches a project):
//   the line under the title, the default week (today + 6), one report_meals_forecast call per branch (or the one branch of a
//   one-branch user), one row per serving day: each meal's adults and its children per age band, each event's people, counts
//   only (no «ريال» / SAR anywhere in the section, money permission or not); «Excel» downloads an .xlsx; «طباعة» marks the
//   page for the forecast print (the other sections hidden, one A4 page per branch).
// management 1440 light + dark and 375, reception (one branch, reports: view) 1440; Western digits, no horizontal scroll, axe.
//   node admin/tests/meals-forecast-ui-check.mjs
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
const SHOTS = join(ROOT, '..', 'screenshots', 'meals-forecast');
mkdirSync(SHOTS, { recursive: true });
const BASE = server.resolvedUrls.local[0].replace(/\/$/, '');

const SECTIONS = ['reports', 'finance', 'overview', 'bookings'];
const me = (role, branch, perms) => ({
  role, branch, full_name: 'مستخدم تجريبي للفحص', active: true, needs_second_factor: false, needs_mfa: false, second_factor: 'code',
  verified_at: new Date().toISOString(), email: 'qa@example.invalid', is_admin: role === 'admin', backup_codes_left: 10,
  permissions: Object.fromEntries(SECTIONS.map((s) => [s, perms[s] ?? 'none'])),
  sections: SECTIONS.map((key, i) => ({ key, label_ar: key, sort: i, editable: false })),
});
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Riyadh' });
const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const EV = id(51);
const FORECAST = (branch, from, to) => {
  const days = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const i = days.length;
    days.push({ day: d, meals: {
      breakfast: { adults: 4 + i, children: { 0: 1, 1: 0, 2: 1 } },
      dinner: { adults: 2, children: { 0: 0, 1: 1, 2: 0 } },
    }, events: i === 1 && branch === 'airport-road' ? { [EV]: { adults: 6, children: { 0: 2, 1: 1, 2: 0 } } } : {} });
  }
  return {
    bands: [{ key: 0, from: 0, to: 6 }, { key: 1, from: 7, to: 12 }, { key: 2, from: 13, to: null }],
    meals: [{ code: 'breakfast', name_ar: 'الإفطار', name_en: 'Breakfast', serve_day: 'next_morning' }, { code: 'lunch', name_ar: 'الغداء', name_en: 'Lunch', serve_day: 'same_day' },
      { code: 'dinner', name_ar: 'العشاء', name_en: 'Dinner', serve_day: 'same_day' }],
    events: branch === 'airport-road' ? [{ id: EV, name_ar: 'عشاء ليلة رأس السنة', name_en: 'New Year gala dinner', date: addDays(from, 1) }] : [],
    days,
  };
};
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
const RUNS = [
  ['management', null, { reports: 'view', finance: 'view', overview: 'view', bookings: 'view' }, 1440, 'light'],
  ['management', null, { reports: 'view', finance: 'view', overview: 'view', bookings: 'view' }, 1440, 'dark'],
  ['management', null, { reports: 'view', finance: 'view', overview: 'view', bookings: 'view' }, 375, 'light'],
  ['reception', 'shafa-road', { reports: 'view', overview: 'view', bookings: 'view' }, 1440, 'light'],
];
const browser = await chromium.launch({ channel: 'chrome' });
for (const [role, branch, perms, w, scheme] of RUNS) {
  const tag = `${role} ${w} ${scheme}`;
  const calls = [];
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, locale: 'ar-SA', colorScheme: scheme, acceptDownloads: true });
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
    if (fn === 'report_meals_forecast') return ok(FORECAST(body.p_branch, body.p_from, body.p_to));
    if (/\/rest\/v1\/branches/.test(u)) return ok([{ slug: 'airport-road', name_ar: 'أرمادا ريزيدنس – طريق المطار', name_en: 'Airport Road', sort: 1 }, { slug: 'shafa-road', name_ar: 'أرمادا ريزيدنس – طريق الشفا', name_en: 'Shafa Road', sort: 2 }]);
    if (/\/auth\/v1\/user/.test(u)) return ok(USER);
    if (fn) return r.fulfill({ status: 400, contentType: 'application/json', headers: cors, body: JSON.stringify({ code: 'P0001', message: 'stub' }) });
    return ok([]);
  });
  await ctx.addInitScript(([k, v]) => {
    try { localStorage.setItem(k, v); localStorage.setItem('armada-tour-test', '0'); } catch {}
  }, ['sb-qa-stub-auth-token', JSON.stringify(SESSION)]);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${BASE}/reports`, { waitUntil: 'load' });
  const sec = page.locator('[data-section="forecast"]');
  await sec.locator('[data-forecast-branch]').first().waitFor({ timeout: 30000 }).catch(() => {});
  check((await sec.locator('[data-forecast-scope]').innerText()).trim() === 'من حجوزات الموقع والمساعد واللوحة فقط — لا تشمل حجوزات نزيل.', `${tag}: the line under the title`);
  const fc = calls.filter((c) => c.fn === 'report_meals_forecast').map((c) => c.body);
  const want = branch ? [branch] : ['airport-road', 'shafa-road'];
  check(JSON.stringify([...new Set(fc.map((x) => x.p_branch))].sort()) === JSON.stringify(want), `${tag}: one call per branch in scope (${JSON.stringify(fc.map((x) => x.p_branch))})`);
  check(fc.every((x) => x.p_from === today && x.p_to === addDays(today, 6)), `${tag}: the default week, today + 6 (${JSON.stringify(fc[0])})`);
  check(await sec.locator('[data-forecast-branch]').count() === want.length, `${tag}: one card per branch`);
  const card = sec.locator(`[data-forecast-branch="${want[0]}"]`);
  const head = await card.locator('thead th').allInnerTexts().catch(() => []);
  const rows = await card.locator('tbody tr').count().catch(() => 0);
  if (rows === 0) {
    // the table may sit behind «عرض كجدول»
    const toggle = card.getByRole('button', { name: /عرض كجدول/ });
    if (await toggle.count()) await toggle.first().click();
  }
  const head2 = head.length ? head : await card.locator('thead th').allInnerTexts();
  check(head2[0]?.trim() === 'اليوم', `${tag}: the first column is the day (${head2.slice(0, 3)})`);
  check(head2.some((h) => h.includes('الإفطار · بالغون')) && head2.some((h) => h.includes('الإفطار · أطفال')), `${tag}: a meal's adults and children columns (${head2.join(' | ')})`);
  check(head2.some((h) => /أطفال .*6/.test(h)) && head2.some((h) => /13/.test(h)), `${tag}: the children by the tiers' age bands (${head2.join(' | ')})`);
  check((await card.locator('tbody tr').count()) === 7, `${tag}: one row per serving day of the week`);
  if (!branch) {
    check(head2.some((h) => h.includes('عشاء ليلة رأس السنة · أشخاص')), `${tag}: an event's people column`);
    const r2 = await card.locator('tbody tr').nth(1).locator('td, th').allInnerTexts();
    check(r2.at(-1)?.trim() === '9', `${tag}: the event night's people = 6 adults + 3 children (${r2.at(-1)})`);
  }
  const txt = await sec.innerText();
  check(!/ريال|SAR|\bر\.س\b/.test(txt), `${tag}: counts only, no amount`);
  check(!/[٠-٩۰-۹]/.test(txt), `${tag}: Western digits only`);
  check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${tag}: no horizontal page scroll`);
  await page.addScriptTag({ content: AXE });
  const v = await page.evaluate(async () => (await window.axe.run(document.querySelector('[data-section="forecast"]'), { resultTypes: ['violations'] })).violations
    .filter((x) => x.impact === 'serious' || x.impact === 'critical').map((x) => `${x.id}: ${x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`));
  check(v.length === 0, `${tag}: axe zero serious / critical — ${v.join(' ; ')}`);
  await sec.screenshot({ path: join(SHOTS, `forecast-${role}-${w}-${scheme}.png`) });
  if (w === 1440 && scheme === 'light') {
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }).catch(() => null), sec.locator('[data-action="forecast-xlsx"]').click()]);
    check(!!dl && /^armada-meals-forecast-\d{4}-\d{2}-\d{2}-\d{4}-\d{2}-\d{2}\.xlsx$/.test(dl.suggestedFilename()), `${tag}: «Excel» downloads the .xlsx (${dl?.suggestedFilename()})`);
    await page.evaluate(() => { window.print = () => { window.__printed = (window.__printed ?? 0) + 1; }; });
    await sec.locator('[data-action="forecast-print"]').click();
    await page.waitForTimeout(600);
    const pr = await page.evaluate(() => ({ printed: window.__printed ?? 0, mark: document.body.dataset.printForecast ?? null }));
    check(pr.printed === 1, `${tag}: «طباعة» prints (${JSON.stringify(pr)})`);
    await page.emulateMedia({ media: 'print' });
    await page.evaluate(() => { document.body.dataset.printForecast = document.body.dataset.printForecast ?? 'x'; });
    const hidden = await page.evaluate(() => [...document.querySelectorAll('[data-section]')].filter((s) => s.getAttribute('data-section') !== 'forecast').every((s) => getComputedStyle(s).display === 'none'));
    check(hidden, `${tag}: the forecast print hides the other sections`);
    await page.emulateMedia({ media: 'screen' });
  }
  check(errors.length === 0, `${tag}: no page error — ${errors.join(' ; ')}`);
  await ctx.close();
}
await browser.close();
await server.close();
if (failures.length) {
  console.error(`meals-forecast-ui-check: ${failures.length} of ${checks} failed`);
  process.exit(1);
}
console.log(`meals-forecast-ui-check: ${checks} checks passed`);
