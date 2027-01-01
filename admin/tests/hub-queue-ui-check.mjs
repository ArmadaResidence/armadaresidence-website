// «بانتظار موظف» holds who really waits (Ahmed, 1 Jan 2027): «متابعة», «إعادة فتح المحادثة», «رقم داخلي» — OFFLINE, the dashboard
// on a Vite dev server whose Supabase URL is a stub origin (no project, no message, nothing sent).
//   - «متابعة»: its tab and count beside «بانتظار موظف», the sentence that says it waits for nobody, until when a row stays;
//     the thread's line; no red timer;
//   - a closed conversation: «إعادة فتح المحادثة» → hub_reopen with that conversation only, no send; a newer open one → the Arabic reason;
//   - «رقم داخلي» asks first, → hub_internal_number true; «تراجع» → false and the conversation open again; a marked number shows it and
//     «ليس رقمًا داخليًا»; the filter «الأرقام الداخلية فقط»;
//   - the timeline in Arabic for every rule («عولج خارج اللوحة», «أكمل المساعد الخدمة»…), never a code;
//   - «لم يُرد عليها» (the follow-up of the same day): its tab and count, what each is about, no timer; the thread's line and
//     «إعادة إلى القائمة» → hub_requeue with that conversation only, nothing sent;
//   - a viewer sees none of the actions; Western digits, 44 px targets not shrunk, no horizontal scroll, axe — 1440 + 375 × light + dark.
//   node admin/tests/hub-queue-ui-check.mjs
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const STUB = 'https://qa-stub.supabase.invalid';
process.env.VITE_SUPABASE_URL = STUB;
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_qa_stub';
const server = await createServer({ root: ROOT, configFile: join(ROOT, 'vite.config.ts'), server: { port: 0, host: '127.0.0.1', strictPort: false }, logLevel: 'error' });
await server.listen();
const BASE = server.resolvedUrls.local[0].replace(/\/$/, '');

const failures = [];
let checks = 0;
const check = (ok, m) => {
  checks++;
  if (!ok) failures.push(m), console.log(`  ✗ ${m}`);
};
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOW = Date.now();
const ago = (min) => new Date(NOW - min * 60000).toISOString();
const ahead = (min) => new Date(NOW + min * 60000).toISOString();
const UNITS = [
  { id: id(11), key: 'airport-road', kind: 'branch', name: 'فرع طريق المطار', status: 'active' },
  { id: id(12), key: 'shafa-road', kind: 'branch', name: 'فرع طريق الشفا', status: 'active' },
];
const ROW = { id: id(1), unit_id: id(11), unit_key: 'airport-road', unit_name: 'فرع طريق المطار', channel_kind: 'whatsapp', state: 'human', owner_kind: null, owner_staff_id: null, owner_name: null,
  tags: [], topics: [], priority: 'normal', language: 'ar', waiting_since: ago(3), window_expires_at: ahead(600), is_test: false, blocked: false, standby_until: null,
  name: 'Guest Alpha', phone_last4: '9301', last_at: ago(3), unread: 1, last: { author: 'guest', kind: 'text', line: 'هل يتوفر موقف؟', at: ago(3) } };
const row = (n, name, state, x = {}) => ({ ...ROW, id: id(n), name, state, waiting_since: null, last_at: ago(50), ...x });
const LEAD = row(2, 'Guest Lead', 'inquiry', { tags: ['typed_booking'], lead_since: ago(50), lead_until: ahead(700) });
const DONE = row(3, 'Guest Closed', 'closed', { window_expires_at: ahead(300) });
const NEWER = row(4, 'Guest Newer', 'closed');
const MATE = row(5, 'Colleague', 'closed', { internal: true });
const LEFT = row(6, 'Guest Unanswered', 'human', { unanswered_at: ago(30), reason: 'complaint', window_expires_at: ago(200), last_at: ago(1700) });
const ROWS = { waiting: [ROW], leads: [LEAD], unanswered: [LEFT], assistant: [], drafts: [], all: [ROW, LEAD, LEFT], closed: [DONE, NEWER, MATE] };
const REASONS = ['assistant_served', 'ack_only', 'staff_replied', 'phone_auto', 'stay_done', 'lead_expired', 'typed_booking', 'handled_outside', 'stale', 'stale_cleanup', 'reopen', 'window_closed', 'window_closed_cleanup', 'requeue'];
const LIST = (p, edit) => ({ rows: p.internal ? [MATE] : ROWS[p.tab ?? 'waiting'] ?? [], more: false, counts: { waiting: 1, leads: 1, unanswered: 1, assistant: 0, drafts: 0, all: 2, closed: 3 }, units: UNITS,
  timers: { amber: 5, red: 15, escalate: 30, human_close_hours: 72 }, inbox_on: true, can_edit: edit });
const THREAD = (r, edit) => ({
  conversation: { id: r.id, unit_id: id(11), unit_key: 'airport-road', unit_kind: 'branch', branch: 'airport-road', unit_name: 'فرع طريق المطار', channel_kind: 'whatsapp', channel_address: '+966500000000', channel_provider: 'ycloud',
    sending_enabled: true, state: r.state, owner_kind: null, owner_staff_id: null, owner_name: null, human_reason: r.state === 'human' ? 'no_source' : null, priority: 'normal', language: 'ar',
    window_expires_at: r.window_expires_at, waiting_since: r.waiting_since, late_since: null, lead_since: r.lead_since ?? null, lead_until: r.lead_until ?? null, unanswered_at: r.unanswered_at ?? null, unanswered_from: r.unanswered_at ? ago(1700) : null, can_requeue: edit && !!r.unanswered_at, can_reopen: edit && r.state === 'closed', standby_until: null,
    last_guest_at: ago(50), last_staff_at: null, tags: r.tags, topics: [], referral: null, created_at: ago(90), closed_at: r.state === 'closed' ? ago(5) : null, is_test: false, can_edit: edit, templates_approved: [],
    unit_mode: 'licensed', assistant: { active: true, mode: 'licensed', reason: null }, can_release: false, can_pause: false, test_state: null },
  guest: { id: id(900), name: null, wa_name: r.name, label: r.name, phone: '+966500000001', language: 'ar', member: false, consent: null, opted_out: false, blocked: false, internal: r.internal === true, marketing_hold: false, tags: [], notes: null, stays: 0, last_stay: null, bookings: [] },
  messages: [], templates: [], events: [
    ...REASONS.map((x, i) => ({ kind: i % 2 ? 'close' : 'state', from: 'human', to: i % 2 ? 'closed' : 'inquiry', reason: x, at: ago(40 - i), actor: null })),
    { kind: 'block', from: 'guest', to: 'internal', reason: 'internal_number', at: ago(4), actor: 'استقبال المطار' }],
  episodes: [], transfer_units: [], team: [], timers: { amber: 5, red: 15, escalate: 30, human_close_hours: 72 },
});
const me = (edit) => ({
  role: edit ? 'reception' : 'management', branch: edit ? 'airport-road' : null, full_name: 'مستخدم تجريبي للفحص', active: true, needs_second_factor: false, needs_mfa: false, second_factor: 'code', verified_at: new Date().toISOString(),
  email: 'qa@example.invalid', is_admin: false, backup_codes_left: 10,
  permissions: { overview: 'view', inbox: edit ? 'edit' : 'view', assistant: 'none', hub_team: 'none', guests: 'none' },
  sections: ['overview', 'inbox', 'assistant', 'hub_team', 'guests'].map((key, i) => ({ key, label_ar: key, sort: i, editable: true })),
});
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const exp = Math.floor(Date.now() / 1000) + 3600;
const USER = { id: id(900), aud: 'authenticated', role: 'authenticated', email: 'qa@example.invalid', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
const TOKEN = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: USER.id, role: 'authenticated', aud: 'authenticated', exp, session_id: 'qa-stub' })}.qa`;
const SESSION = { access_token: TOKEN, refresh_token: 'qa-stub', token_type: 'bearer', expires_in: 3600, expires_at: exp, user: USER };

async function context(browser, w, h, scheme, edit) {
  const calls = [];
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, locale: 'ar-SA', colorScheme: scheme, reducedMotion: 'reduce' });
  await ctx.route(`${STUB}/**`, async (r) => {
    const u = r.request().url();
    const cors = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range' };
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const ok = (body) => r.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(body) });
    const fn = (u.match(/\/rest\/v1\/rpc\/([a-z_]+)/) ?? u.match(/\/functions\/v1\/([a-z-]+)/) ?? [])[1];
    let body = null;
    try { body = r.request().postDataJSON(); } catch { /* none */ }
    if (fn) calls.push({ fn, body });
    if (fn === 'my_staff') return ok(me(edit));
    if (fn === 'hub_inbox_list') return ok(LIST(body?.p ?? {}, edit));
    if (fn === 'hub_thread') return ok(THREAD([ROW, LEAD, LEFT, DONE, NEWER, MATE].find((x) => x.id === body?.p_conversation) ?? ROW, edit));
    if (fn === 'hub_reopen') {
      if (body?.p_conversation === NEWER.id) return r.fulfill({ status: 400, contentType: 'application/json', headers: cors, body: JSON.stringify({ code: 'P0001', message: 'hub_reopen_newer', details: null, hint: null }) });
      return ok({ ok: true, changed: true, state: 'human', batch_id: id(901) });
    }
    if (fn === 'hub_requeue') return ok({ ok: true, changed: true, batch_id: id(903) });
    if (fn === 'hub_internal_number') return ok({ ok: true, batch_id: id(902), internal: body?.p_internal });
    if (fn === 'hub_inbox_badge') return ok(1);
    if (fn === 'hub_engine_banner') return ok({ assistant_on: true, capped: false, api_credit: false, alert: false });
    if (/\/auth\/v1\/user/.test(u)) return ok(USER);
    return ok(fn ? null : []);
  });
  await ctx.addInitScript(([k, v]) => {
    try { localStorage.setItem(k, v); localStorage.setItem('armada-tour-test', '0'); } catch {}
  }, ['sb-qa-stub-auth-token', JSON.stringify(SESSION)]);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return { ctx, page, calls, errors };
}

async function run(browser, w, h, scheme, edit) {
  const tag = `${edit ? 'reception' : 'viewer'} ${w} ${scheme}`;
  const { ctx, page, calls, errors } = await context(browser, w, h, scheme, edit);
  const open = async (url, sel) => { await page.goto(`${BASE}/inbox${url}`, { waitUntil: 'load' }); await page.locator(sel).first().waitFor({ timeout: 30000 }); };
  const clean = async (where) => {
    const text = await page.locator('main').innerText();
    check(!/[٠-٩]/.test(text) && !/القيمة غير صالحة|undefined|hub_/.test(text), `${tag} ${where}: Western digits, no code on the page`);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${tag} ${where}: no horizontal scroll`);
  };
  // «متابعة»
  await open('?tab=leads', '[data-conv-row]');
  check((await page.locator('[data-count="leads"]').innerText()).trim() === '1' && (await page.locator('[data-tab="leads"]').getAttribute('aria-selected')) === 'true', `${tag}: «متابعة» with its count`);
  check(calls.some((c) => c.fn === 'hub_inbox_list' && c.body?.p?.tab === 'leads'), `${tag}: … asked from the server as its own tab`);
  check((await page.locator('[data-leads-hint]').innerText()).includes('لا تنتظر ردًّا ولا يصل عنها تنبيه'), `${tag}: … says that it waits for nobody`);
  check(/متابعة حتى[\s\S]*\d/.test(await page.locator('[data-row-lead]').innerText()) && (await page.locator('[data-timer]').count()) === 0, `${tag}: a row says until when, no timer (${await page.locator('[data-row-lead]').innerText()} · ${await page.locator('[data-timer]').count()})`);
  await clean('«متابعة»');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/leads-${w}-${scheme}-${edit}.png` });
  await open(`?tab=leads&c=${LEAD.id}`, '[data-lead-banner]');
  check((await page.locator('[data-lead-banner]').innerText()).includes('ولم يكمله'), `${tag}: the thread's line`);
  await page.addScriptTag({ content: AXE });
  const v = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations.filter((x) => ['serious', 'critical'].includes(x.impact)).map((x) => `${x.id}: ${x.nodes[0].target.join(' ')}`));
  check(v.length === 0, `${tag}: axe — ${v.join(' ; ')}`);
  // «لم يُرد عليها»
  await open('?tab=unanswered', '[data-conv-row]');
  check((await page.locator('[data-count="unanswered"]').innerText()).trim() === '1' && (await page.locator('[data-tab="unanswered"]').getAttribute('aria-selected')) === 'true'
    && (await page.locator('[data-tab="unanswered"]').innerText()).includes('لم يُرد عليها'), `${tag}: «لم يُرد عليها» with its count`);
  check(calls.some((c) => c.fn === 'hub_inbox_list' && c.body?.p?.tab === 'unanswered') && (await page.locator('[data-unanswered-hint]').innerText()).includes('تبقى مفتوحة بلا تنبيه'), `${tag}: … its own list, and what it is`);
  check((await page.locator('[data-row-state]').innerText()).trim() === 'لم يُرد عليها' && (await page.locator('[data-row-reason]').innerText()).trim() === 'شكوى' && (await page.locator('[data-timer]').count()) === 0, `${tag}: a row says what it is about, never «بانتظار موظف», no timer`);
  await clean('«لم يُرد عليها»');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/unanswered-${w}-${scheme}-${edit}.png` });
  await open(`?tab=unanswered&c=${LEFT.id}`, '[data-unanswered-banner]');
  check(/أُغلقت نافذة الرد[\s\S]*ينتظر الضيف منذ[\s\S]*\d/.test(await page.locator('[data-unanswered-banner]').innerText()), `${tag}: the thread says why and since when`);
  await page.addScriptTag({ content: AXE });
  const vu = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations.filter((x) => ['serious', 'critical'].includes(x.impact)).map((x) => `${x.id}: ${x.nodes[0].target.join(' ')}`));
  check(vu.length === 0, `${tag}: axe on «لم يُرد عليها» — ${vu.join(' ; ')}`);
  await clean('an unanswered conversation');
  if (!edit) check((await page.locator('[data-action="requeue"]').count()) === 0, `${tag}: a viewer cannot put it back`);
  else {
    calls.length = 0;
    await page.locator('[data-action="requeue"]').click();
    await page.getByText('عادت المحادثة إلى «بانتظار موظف»').waitFor({ timeout: 8000 }).catch(() => null);
    const sent = calls.filter((c) => c.fn === 'hub_requeue');
    check(sent.length === 1 && JSON.stringify(sent[0].body) === JSON.stringify({ p_conversation: LEFT.id }) && !calls.some((c) => c.fn === 'hub-admin' || /send/.test(c.fn))
      && (await page.getByText('عادت المحادثة إلى «بانتظار موظف»').count()) > 0, `${tag}: «إعادة إلى القائمة» → hub_requeue for that conversation, nothing sent, said on the page`);
  }
  // a closed conversation, its timeline, «إعادة فتح المحادثة»
  await open(`?tab=closed&c=${DONE.id}`, '[data-timeline] [data-event]');
  const lines = await page.locator('[data-event]').allInnerTexts();
  check(lines.length === REASONS.length + 1 && lines.every((x) => !/[a-z]+_[a-z]+/.test(x)), `${tag}: every rule in Arabic on the timeline (${lines.filter((x) => /[a-z]+_[a-z]+/.test(x)).join(' | ')})`);
  check(lines.some((x) => x.includes('عولج خارج اللوحة')) && lines.some((x) => x.includes('سُجّل الرقم رقمًا داخليًا')) && lines.some((x) => x.includes('لم يُرد عليها')), `${tag}: «عولج خارج اللوحة», the internal number and «لم يُرد عليها» are visible`);
  await clean('a closed conversation');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/closed-${w}-${scheme}-${edit}.png` });
  if (!edit) check((await page.locator('[data-action="reopen"], [data-action="internal"], [data-action="not-internal"]').count()) === 0, `${tag}: a viewer sees no action`);
  else {
    calls.length = 0;
    await page.locator('[data-action="reopen"]').click();
    await page.getByText('أُعيد فتح المحادثة كما كانت').waitFor({ timeout: 8000 }).catch(() => null);
    const sent = calls.filter((c) => c.fn === 'hub_reopen');
    check(sent.length === 1 && JSON.stringify(sent[0].body) === JSON.stringify({ p_conversation: DONE.id }), `${tag}: «إعادة فتح المحادثة» → hub_reopen for that conversation`);
    check(!calls.some((c) => c.fn === 'hub-admin' || /send/.test(c.fn)) && (await page.getByText('أُعيد فتح المحادثة كما كانت').count()) > 0, `${tag}: … nothing sent, said on the page`);
    await open(`?tab=closed&c=${NEWER.id}`, '[data-action="reopen"]');
    await page.locator('[data-action="reopen"]').click();
    await page.getByText('للضيف محادثة أحدث مفتوحة الآن').waitFor({ timeout: 8000 }).catch(() => null);
    check((await page.getByText('للضيف محادثة أحدث مفتوحة الآن').count()) > 0, `${tag}: a newer open conversation → the reason in Arabic`);
    // «رقم داخلي»
    await open(`?c=${ROW.id}`, '[data-action="internal"]');
    calls.length = 0;
    await page.locator('[data-action="internal"]').click();
    await page.locator('dialog[open]').waitFor({ timeout: 8000 });
    check(!calls.some((c) => c.fn === 'hub_internal_number') && (await page.locator('dialog[open]').innerText()).includes('ولا يرد عليها المساعد'), `${tag}: «رقم داخلي» asks first and says what it does`);
    await page.locator('dialog[open] [data-action="confirm-go"]').click();
    await page.getByRole('button', { name: 'تراجع' }).waitFor({ timeout: 8000 }).catch(() => null);
    check(calls.filter((c) => c.fn === 'hub_internal_number').map((c) => c.body?.p_internal).join() === 'true', `${tag}: … → hub_internal_number true, once`);
    await page.getByRole('button', { name: 'تراجع' }).click();
    await page.waitForTimeout(500);
    check(calls.filter((c) => c.fn === 'hub_internal_number').map((c) => c.body?.p_internal).join() === 'true,false' && calls.some((c) => c.fn === 'hub_reopen' && c.body?.p_conversation === ROW.id), `${tag}: «تراجع» → a guest again, the conversation open again`);
    await open(`?tab=closed&c=${MATE.id}`, '[data-action="not-internal"]');
    check((await page.locator('[data-action="reopen"]').count()) === 0 && (await page.locator('[data-internal]').count()) === 1 && (await page.locator('[data-row-internal]').count()) === 1, `${tag}: a marked number says so, «ليس رقمًا داخليًا» offered`);
  }
  if (w === 1440) {
    await open('', '[data-filter="internal"]');
    calls.length = 0;
    await page.locator('[data-filter="internal"]').click();
    await page.waitForTimeout(400);
    check(calls.some((c) => c.fn === 'hub_inbox_list' && c.body?.p?.internal === true) && (await page.locator('[data-conv-row]').count()) === 1, `${tag}: «الأرقام الداخلية فقط» filters`);
  }
  check(!errors.length, `${tag}: no page error — ${errors.join(' | ').slice(0, 300)}`);
  await ctx.close();
}
const browser = await chromium.launch({ channel: 'chrome' });
const jobs = [[1440, 900, 'light', true], [375, 812, 'light', true], [1440, 900, 'dark', true], [375, 812, 'dark', true], [1440, 900, 'light', false]];
await Promise.all([0, 1].map(async () => { for (let j; (j = jobs.shift());) await run(browser, ...j).catch((e) => check(false, `${j.join(' ')}: stopped — ${String(e.message).split('\n').slice(0, 4).join(' | ')}`)); }));
await browser.close();
await server.close();
if (failures.length) {
  console.error(`\nhub-queue-ui-check: ${failures.length} of ${checks} failed`);
  process.exit(1);
}
console.log(`\n✓ hub-queue-ui-check: ${checks}/${checks} passed`);
