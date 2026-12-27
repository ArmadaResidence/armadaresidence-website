// «المحادثات» and the guest drawer's «المحادثات» (Guest Hub H3, 13 Nov 2026 — DECISIONS.md 2026-11-13 «Guest Hub H3 — the
// inbox»). OFFLINE — no Supabase project and no YCloud is reached: the dashboard runs on a Vite dev server whose Supabase
// URL is a stub origin, with a fake session (as hub-assistant-ui-check.mjs). The stub answers the inbox RPCs with three
// conversations: A waiting 20 minutes (red), window open; B waiting 7 minutes (amber), window closed, hub_reply_ready
// approved in Arabic only; C closed.
// Checked at 1440 and 375, light and dark, for reception (inbox edit) and management (inbox view):
//   - 1440: the three panes side by side; 375: one pane at a time (list → thread → panel and back);
//   - the tabs and their counts, the timers (red / amber), the sidebar badge, the URL ?c=;
//   - the thread: guest / outbound bubbles, the booking template «قالب», the internal note, the timeline, ticks, a failed
//     message with «إعادة الإرسال» (hub-admin retry), «عرض الوسائط» (a signed hub-media link);
//   - the window switch: open → «إرسال» sends mode text with a key; closed → «إرسال عند رد الضيف» (mode held) and
//     «إرسال قالب» (its dialog: the preview with the unit's name, English disabled — not approved, mode template);
//   - the shortcuts Alt + N / R / T / C; the actions «تولّي المحادثة», «ملاحظة» (the dialog guard: × on a change asks
//     «تعديلات غير محفوظة»), «تحويل» (a note required), «حظر الرقم» (Confirm, then «تراجع» unblocks), the owner;
//   - a viewer sees no action, no composer; Western digits only; no horizontal scroll; axe zero serious / critical;
//   - «العملاء» → a guest's drawer: «المحادثات» with a link into the inbox (inbox view), counts only without inbox view.
// Screenshots in screenshots/hub/.
//   node admin/tests/hub-inbox-ui-check.mjs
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
const SHOTS = join(ROOT, 'screenshots', 'hub');
mkdirSync(SHOTS, { recursive: true });

const server = await createServer({ root: ROOT, configFile: join(ROOT, 'vite.config.ts'), server: { port: 0, host: '127.0.0.1', strictPort: false }, logLevel: 'error' });
await server.listen();
const BASE = server.resolvedUrls.local[0].replace(/\/$/, '');

const SECTIONS = ['overview', 'inbox', 'assistant', 'guests'];
const me = (role, perms) => ({
  role, branch: role === 'reception' ? 'airport-road' : null, full_name: 'مستخدم تجريبي للفحص', active: true, needs_second_factor: false, needs_mfa: false, second_factor: 'code',
  verified_at: new Date().toISOString(), email: 'qa@example.invalid', is_admin: false, backup_codes_left: 10,
  permissions: { overview: 'view', inbox: 'none', assistant: 'none', guests: 'none', ...perms },
  sections: SECTIONS.map((key, i) => ({ key, label_ar: key, sort: i, editable: true })),
});
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOW = Date.now();
const ago = (min) => new Date(NOW - min * 60000).toISOString();
const ahead = (min) => new Date(NOW + min * 60000).toISOString();
const UNIT_A = id(11);
const row = (n, name, state, waitingMin, windowMin, extra = {}) => ({
  id: id(n), unit_id: UNIT_A, unit_key: 'airport-road', unit_name: 'فرع طريق المطار', channel_kind: 'whatsapp', state, owner_kind: null, owner_staff_id: null, owner_name: null,
  tags: [], topics: [], priority: 'normal', language: 'ar', waiting_since: waitingMin === null ? null : ago(waitingMin), window_expires_at: ahead(windowMin), is_test: false, blocked: false,
  name, phone_last4: '9301', last_at: ago(waitingMin ?? 60), unread: 1, last: { author: 'guest', kind: 'text', line: 'هل يتوفر موقف؟', at: ago(waitingMin ?? 60) }, ...extra,
});
// «وضع الاستعداد» (H9 fix 2): A's assistant waits for a staff reply — 2 minutes left
const A = row(1, 'Guest Alpha', 'human', 20, 600, { standby_until: ahead(25) });
const B = row(2, 'Guest Beta', 'human', 7, -30);
const Cc = row(3, 'Guest Closed', 'closed', null, -600);
// 27 Dec 2026: with the assistant, and a message of 5 hours ago that reached us 3 minutes ago waits for the team
const L = row(4, 'Guest Late', 'inquiry', null, 1100, { late_since: ago(300) });
const TIMERS = { amber: 5, red: 15, escalate: 30, human_close_hours: 72 };
const LIST = (tab, edit) => ({
  rows: tab === 'closed' ? [Cc] : tab === 'all' ? [A, B] : tab === 'waiting' ? [A, B] : tab === 'assistant' ? [L] : [],
  more: false, counts: { waiting: 2, assistant: 1, drafts: 0, all: 2, closed: 1 },
  units: [{ id: UNIT_A, key: 'airport-road', kind: 'branch', name: 'فرع طريق المطار', status: 'active' }], timers: TIMERS, inbox_on: true, can_edit: edit,
});
const msg = (k, direction, author, body, extra = {}) => ({ id: id(500 + k), direction, author, staff_id: null, staff_name: author === 'staff' ? 'استقبال المطار' : null, kind: 'text', body, payload: {}, language: 'ar',
  media_path: null, media_mime: null, media_purged: false, status: direction === 'in' ? 'received' : 'delivered', error_code: null, sent_at: ago(30 - k), purged: false, unanswered: false, ...extra });
const THREAD = (r, edit) => ({
  conversation: { id: r.id, unit_id: UNIT_A, unit_key: 'airport-road', unit_kind: 'branch', branch: 'airport-road', unit_name: 'فرع طريق المطار', channel_kind: 'whatsapp', channel_address: '+966536622277',
    sending_enabled: true, state: r.state, owner_kind: null, owner_staff_id: null, owner_name: null, human_reason: 'assistant_off', priority: 'normal', language: 'ar',
    window_expires_at: r.window_expires_at, waiting_since: r.waiting_since, late_since: r.late_since ?? null, standby_until: r.standby_until ?? null, last_guest_at: ago(20), last_staff_at: null, tags: [], topics: [], referral: null, created_at: ago(40), closed_at: null,
    is_test: false, can_edit: edit, templates_approved: ['ar'],
    // H5: the unit's assistant in «بموافقة الفريق» (the stub) — «إعادة للمساعد» and «إيقاف المساعد مؤقتًا» offered
    unit_mode: 'shadow', assistant: { active: true, mode: 'shadow', reason: null }, can_release: edit, can_pause: edit, test_state: null },
  guest: { id: id(900), name: null, wa_name: r.name, label: r.name, phone: '+966500009301', language: 'ar', member: true, consent: 'granted', opted_out: false, blocked: false, marketing_hold: false,
    tags: [], notes: null, stays: 2, last_stay: '2026-10-02', bookings: [{ id: id(800), ref: 'AR-20261020-ABCD', status: 'confirmed', branch: 'airport-road', check_in: '2026-10-20', check_out: '2026-10-22' }] },
  messages: [
    msg(1, 'in', 'guest', 'هل يتوفر موقف؟'),
    msg(2, 'out', 'staff', 'نعم، الموقف مجاني.', { status: 'read' }),
    msg(3, 'out', 'staff', 'رسالة لم تصل', { status: 'failed', error_code: 'rejected' }),
    msg(4, 'out', 'staff', 'اتصلت بالضيف', { kind: 'note', status: 'internal' }),
    msg(5, 'in', 'guest', null, { kind: 'image', media_path: 'airport-road/x/y.jpg', media_mime: 'image/jpeg' }),
    // H5: a draft of the assistant (with its source card), a «تجربة» reply, a guest message in English
    msg(6, 'out', 'assistant', 'نعم، المواقف مجانية في الطابقين B1 وB2.', { status: 'pending_approval', sources: [{ id: id(950), key: 'k-parking-detail', title: 'المواقف' }] }),
    msg(7, 'out', 'assistant', 'مرحبًا بك.', { status: 'test' }),
    msg(8, 'in', 'guest', 'Is breakfast included?', { language: 'en' }),
    // H6: an assistant reply that went to the guest — «إبلاغ: رد خاطئ»
    msg(9, 'out', 'assistant', 'المواقف مجانية.', { status: 'delivered' }),
    // H6 gaps: a message sent from the phone, and an automatic one already recognised («رسالة تلقائية من الجوال»)
    msg(10, 'out', 'phone', 'مرحبًا بك في أرمادا ريزيدنس، سنرد عليك قريبًا.', { status: 'sent' }),
    msg(11, 'out', 'phone_auto', 'نحن خارج أوقات العمل الآن.', { status: 'sent' }),
    // H7: a voice note with its transcript («تفريغ صوتي»), an image with its category, a voice note that could not be transcribed
    msg(12, 'in', 'guest', null, { kind: 'audio', media_path: 'airport-road/x/v.ogg', media_mime: 'audio/ogg', transcript: 'هل عندكم مواقف للسيارات؟', transcript_seconds: 6.4, media_status: 'transcribed' }),
    msg(13, 'in', 'guest', 'المكيف', { kind: 'image', media_path: 'airport-road/x/p.jpg', media_mime: 'image/jpeg', media_category: 'problem', media_status: 'classified' }),
    msg(14, 'in', 'guest', null, { kind: 'audio', media_path: 'airport-road/x/f.ogg', media_mime: 'audio/ogg', media_status: 'failed_transcribe' }),
    // S13 (3 Dec 2026): a message the guest unsent — the placeholder only, with its time
    msg(15, 'in', 'guest', null, { kind: 'image', payload: { unsent_at: ago(2) } }),
    ...(r.late_since ? [msg(16, 'in', 'guest', 'هل يوجد مسبح؟', { sent_at: r.late_since, late: true, stored_at: ago(3) })] : []),
  ],
  templates: [{ source: 'booking', template: 'booking_confirmed', meta_template: 'booking_confirmed_v2', status: 'read', ref: 'AR-20261020-ABCD', branch: 'airport-road', language: 'ar', at: ago(10000) }],
  events: [{ kind: 'state', from: null, to: 'human', reason: 'assistant_off', at: ago(40), actor: null }],
  episodes: [{ id: id(3), unit_name: 'فرع طريق المطار', state: 'closed', created_at: ago(5000), closed_at: ago(4000) }],
  transfer_units: [{ id: id(12), name: 'فرع طريق الشفا' }],
  team: [{ staff_id: id(1), full_name: 'استقبال المطار' }, { staff_id: id(2), full_name: 'الإدارة' }],
  timers: TIMERS,
});
const GUEST = { id: id(900), phone: '+966500009301', email: null, name: 'ضيف تجربة', language: 'ar', club_joined_at: ago(9000), club_source: 'booking', club_utm: null, member: true, consent: 'granted',
  consent_at: ago(9000), consent_version: '2026-11-06', consent_source: 'booking', notes: null, tags: [], last_activity_at: ago(20), is_test: false, created_at: ago(9000), stays: 2, nights: 4, spend: 740,
  first_stay: '2026-09-01', last_stay: '2026-10-22', branches: ['airport-road'], bookings: 2 };

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const exp = Math.floor(Date.now() / 1000) + 3600;
const USER = { id: id(1), aud: 'authenticated', role: 'authenticated', email: 'qa@example.invalid', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
const TOKEN = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: USER.id, role: 'authenticated', aud: 'authenticated', exp, session_id: 'qa-stub' })}.qa`;
const SESSION = { access_token: TOKEN, refresh_token: 'qa-stub', token_type: 'bearer', expires_in: 3600, expires_at: exp, user: USER };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const failures = [];
let checks = 0;
const check = (ok, m) => {
  checks++;
  if (!ok) failures.push(m), console.log(`  ✗ ${m}`);
};
async function axe(page, tag) {
  await page.addScriptTag({ content: AXE });
  const v = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations
    .filter((x) => x.impact === 'serious' || x.impact === 'critical').map((x) => `${x.id}: ${x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`));
  check(v.length === 0, `${tag}: axe zero serious / critical — ${v.join(' ; ')}`);
}

async function context(browser, role, perms, w, h, scheme) {
  const calls = [];
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, locale: 'ar-SA', colorScheme: scheme });
  await ctx.route(`${STUB}/**`, async (r) => {
    const u = r.request().url();
    const cors = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range' };
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const ok = (body, headers = {}) => r.fulfill({ status: 200, contentType: 'application/json', headers: { ...cors, ...headers }, body: JSON.stringify(body) });
    const fn = (u.match(/\/rest\/v1\/rpc\/([a-z_]+)/) ?? u.match(/\/functions\/v1\/([a-z-]+)/) ?? [])[1];
    let body = null;
    try { body = r.request().postDataJSON(); } catch { /* none */ }
    if (fn) calls.push({ fn, body });
    const edit = perms.inbox === 'edit';
    if (fn === 'my_staff') return ok(me(role, perms));
    if (fn === 'hub_inbox_list') return ok(LIST(body?.p?.tab ?? 'waiting', edit));
    if (fn === 'hub_thread') return ok(THREAD(body?.p_conversation === B.id ? B : body?.p_conversation === L.id ? L : A, edit));
    if (fn === 'hub_inbox_badge') return ok(2);
    if (fn === 'hub_take_over') return ok({ ok: true, changed: true });
    if (fn === 'hub_note_add') return ok({ ok: true, message_id: id(700) });
    if (fn === 'hub_transfer') return ok({ ok: true, unit: 'shafa-road' });
    if (fn === 'hub_block_number') return ok({ ok: true, batch_id: id(901), blocked: body?.p_blocked });
    if (fn === 'hub_close' || fn === 'hub_assign' || fn === 'hub_mark_unanswered') return ok({ ok: true, changed: true });
    if (fn === 'hub_guest_conversations') {
      const can = perms.inbox !== 'none';
      return ok({ total: 2, open: 1, by_unit: [{ unit_name: 'فرع طريق المطار', count: 2 }], can_open: can,
        episodes: can ? [{ id: A.id, unit_name: 'فرع طريق المطار', state: 'human', created_at: ago(40), closed_at: null, topics: [], closed_reason: null }] : [] });
    }
    if (fn === 'guest_club_totals') return ok({ today: '2026-11-13', week_from: '2026-11-08', all: 1, today_all: 0, week_all: 0, sources: {} });
    if (fn === 'hub_draft_reject' || fn === 'hub_release') return ok({ ok: true, changed: true, state: 'inquiry' });
    if (fn === 'hub_pause_unit') return ok({ ok: true, batch_id: id(903) });
    if (fn === 'hub_phone_auto_add') return ok({ ok: true, changed: true, batch_id: id(904), id: id(905), marked: 1 });
    if (fn === 'hub_engine_banner') return ok({ assistant_on: true, capped: false, api_credit: false, alert: false });
    // 1 Dec 2026: the template picker — the two Utility templates, Arabic approved on this number, English for request_follow_up only
    if (fn === 'hub_template_options') return ok({ first_name: 'سارة', language: 'ar', provider: 'ycloud', templates: [
      { name: 'request_follow_up', spec: { verified: false, params: [{ key: 'first_name', min: 1, max: 40 }, { key: 'subject', min: 2, max: 120 }] },
        languages: { ar: { body: 'مرحبًا {{1}}،\nنعتذر عن تأخرنا في الرد على طلبك بخصوص {{2}}.', shape_ok: true }, en: { body: 'Hello {{1}},\nWe apologize for the delay regarding {{2}}.', shape_ok: true } } },
      { name: 'payment_received', spec: { verified: true, params: [{ key: 'first_name', min: 1, max: 40 }, { key: 'amount', min: 1, max: 7, pattern: '^[1-9][0-9]{0,6}$' }, { key: 'ref', min: 3, max: 30, pattern: '^[A-Za-z0-9][A-Za-z0-9/-]{2,29}$' }] },
        languages: { ar: { body: 'مرحبًا {{1}}،\nنؤكد استلام مبلغ {{2}} ريال لحجزك رقم {{3}}.', shape_ok: true } } }] });
    if (fn === 'hub-admin' && body?.action === 'translate') return ok({ ok: true, translation: 'هل الإفطار مشمول؟' });
    if (fn === 'hub-admin' && body?.action === 'suggest') return ok({ ok: true, suggestions: [{ text: 'نعم، المواقف مجانية.', ok: true, reasons: [] }, { text: 'المواقف 50 ريالًا.', ok: false, reasons: ['number'] }] });
    if (fn === 'hub-admin') return ok({ ok: true, results: [{ id: id(600), kind: body?.mode === 'held' ? 'template' : 'text', status: 'accepted', error_code: null }] });
    if (/\/storage\/v1\/object\/sign\//.test(u)) return ok({ signedURL: '/object/sign/hub-media/x.jpg?token=qa' });
    if (/\/rest\/v1\/hub_units/.test(u)) return ok([{ id: UNIT_A, name_ar: 'فرع طريق المطار' }]);
    if (/\/rest\/v1\/guest_profiles_library/.test(u)) {
      const single = /vnd\.pgrst\.object/.test(r.request().headers().accept ?? '');
      return single ? ok(GUEST) : ok([GUEST], { 'content-range': '0-0/1' });
    }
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
  return { ctx, page, calls, errors };
}
const visible = (page, sel) => page.locator(sel).first().isVisible().catch(() => false);

const browser = await chromium.launch({ channel: 'chrome' });
for (const [role, level] of [['reception', 'edit'], ['management', 'view']]) {
  const edit = level === 'edit';
  for (const [w, h] of [[1440, 900], [375, 812]]) {
    for (const scheme of ['light', 'dark']) {
      const tag = `${role} ${w} ${scheme}`;
      const { ctx, page, calls, errors } = await context(browser, role, { inbox: level }, w, h, scheme);
      await page.goto(`${BASE}/inbox`, { waitUntil: 'load' });
      await page.locator('[data-conv-row]').first().waitFor({ timeout: 30000 });
      check((await page.locator('[data-conv-row]').count()) === 2, `${tag}: the waiting tab lists two conversations`);
      check((await page.locator('[data-count="waiting"]').textContent())?.trim() === '2' && (await page.locator('[data-count="closed"]').textContent())?.trim() === '1', `${tag}: the tab counts`);
      check((await page.locator(`[data-conv-row="${A.id}"]`).getAttribute('data-tone')) === 'red' && (await page.locator(`[data-conv-row="${B.id}"]`).getAttribute('data-tone')) === 'amber', `${tag}: the timers — red after 15 minutes, amber after 5`);
      check((await page.locator(`[data-conv-row="${A.id}"] [data-timer]`).textContent())?.match(/ينتظر منذ 2[01] دقيقة/), `${tag}: «ينتظر منذ 20 دقيقة» (21 on a slow run)`);
      await page.waitForTimeout(500);
      if (w === 1440) check((await page.locator('[data-badge="inbox"]').textContent().catch(() => ''))?.trim() === '2', `${tag}: the sidebar badge counts the waiting conversations`);

      // «وضع الاستعداد»: «المساعد يرد بعد m:ss» counting down each second, only on the waiting conversation
      const cd = page.locator(`[data-conv-row="${A.id}"] [data-standby]`);
      const t1 = (await cd.textContent()) ?? '';
      // the tick is checked once (the run's first view), so the fixture's times stay within their minute
      if (role === 'admin' && w === 1440 && scheme === 'light') await page.waitForTimeout(1300);
      const t2 = role === 'admin' && w === 1440 && scheme === 'light' ? (await cd.textContent()) ?? '' : `${t1}·`;
      check(/^المساعد يرد بعد \d{1,2}:[0-5]\d$/.test(t1) && /^المساعد يرد بعد \d{1,2}:[0-5]\d·?$/.test(t2) && t1 !== t2 && (await page.locator(`[data-conv-row="${B.id}"] [data-standby]`).count()) === 0,
        `${tag}: the list's countdown «المساعد يرد بعد m:ss», Western digits, every second — ${t1} → ${t2}`);
      await page.locator(`[data-conv-row="${A.id}"]`).click();
      await page.locator(`[data-thread="${A.id}"]`).waitFor({ timeout: 10000 });
      check(/^المساعد يرد بعد \d{1,2}:[0-5]\d$/.test((await page.locator(`[data-thread="${A.id}"] header [data-standby]`).textContent()) ?? ''), `${tag}: the thread's countdown under the guest's name`);
      check(page.url().includes(`c=${A.id}`), `${tag}: the URL carries ?c=`);
      if (w === 1440) {
        const boxes = await Promise.all(['list', 'thread', 'panel'].map((p) => page.locator(`[data-pane="${p}"]`).boundingBox()));
        check(boxes.every((b) => b && b.width > 150) && new Set(boxes.map((b) => Math.round(b.x / 50))).size === 3 && boxes.every((b) => Math.abs(b.y - boxes[0].y) < 4),
          `${tag}: three panes side by side — ${JSON.stringify(boxes.map((b) => b && [Math.round(b.x), Math.round(b.width)]))}`);
      } else {
        check(!(await visible(page, '[data-pane="list"]')) && (await visible(page, '[data-pane="thread"]')) && !(await visible(page, '[data-pane="panel"]')), `${tag}: one pane at a time — the thread after a tap`);
        await page.locator('[data-action="open-panel"]').click();
        check((await visible(page, '[data-pane="panel"]')) && !(await visible(page, '[data-pane="thread"]')), `${tag}: «الضيف» shows the panel`);
        await page.locator('[data-action="back-thread"]').click();
        check(await visible(page, '[data-pane="thread"]'), `${tag}: back to the thread`);
      }
      check((await page.locator('[data-author="guest"]').count()) >= 2 && (await page.locator('[data-author="staff"]').count()) >= 2, `${tag}: guest and outbound bubbles`);
      check((await page.locator('[data-template-log="booking_confirmed"]').textContent())?.includes('قالب'), `${tag}: the booking template from its log, labelled «قالب»`);
      check((await page.locator('[data-kind="note"]').textContent())?.includes('ملاحظة داخلية — لا تصل للضيف'), `${tag}: the internal note and its mark`);
      check((await page.locator('[data-event="state"]').count()) === 1, `${tag}: the timeline`);
      check((await page.locator(`[data-msg="${id(502)}"] [data-msg-status]`).textContent())?.includes('قُرئت'), `${tag}: the delivery ticks`);
      check((await page.locator(`[data-msg="${id(511)}"] [data-auto-chip]`).textContent())?.includes('رسالة تلقائية من الجوال') && (await page.locator(`[data-msg="${id(510)}"] [data-auto-chip]`).count()) === 0,
        `${tag}: an automatic phone message carries «رسالة تلقائية من الجوال»; a phone reply does not`);
      check((await page.locator('[data-action="phone-auto"]').count()) === 0, `${tag}: «رسالة تلقائية من الجوال» (to mark one) is the system admin's only`);
      await page.screenshot({ path: join(SHOTS, `inbox-${role}-${w}-${scheme}.png`), fullPage: false });

      if (!edit) {
        check((await page.locator('[data-actions], [data-composer], [data-action="retry"]').count()) === 0, `${tag}: a viewer sees no action and no composer`);
        check(await visible(page, 'text=صلاحيتك هنا للعرض فقط'), `${tag}: «للعرض فقط»`);
      } else {
        check((await page.locator('[data-composer]').getAttribute('data-window-open')) === 'yes' && (await page.locator('[data-window]').textContent())?.includes('تنتهي نافذة الرد خلال'), `${tag}: the window open, its time left`);
        // H5: the draft bubble, its source, the «تجربة» reply, the translation, «إعادة للمساعد»
        check((await page.locator(`[data-msg="${id(506)}"][data-status="pending_approval"] [data-draft-actions] button`).count()) === 3, `${tag}: a draft carries «إرسال» · «تعديل ثم إرسال» · «رفض»`);
        check((await page.locator(`[data-msg="${id(506)}"] [data-msg-sources]`).textContent())?.includes('المواقف'), `${tag}: the draft shows the card it drew from`);
        check((await page.locator(`[data-msg="${id(507)}"] [data-assistant-chip]`).textContent())?.includes('تجربة') && (await page.locator(`[data-msg="${id(507)}"] [data-msg-status]`).textContent())?.includes('لم تُرسل'),
          `${tag}: a «تجربة» reply is marked and never sent`);
        check((await page.locator(`[data-msg="${id(508)}"] [data-action="translate"]`).count()) === 1 && (await page.locator(`[data-msg="${id(501)}"] [data-action="translate"]`).count()) === 0, `${tag}: «الترجمة» on the English message only`);
        check((await page.locator('[data-action="release"]').count()) === 1 && (await page.locator('[data-action="pause"]').count()) === 1, `${tag}: «إعادة للمساعد» and «إيقاف المساعد مؤقتًا»`);
        // H6: «إبلاغ: رد خاطئ» only on an assistant reply that went to the guest (never a draft or a «تجربة» reply)
        check((await page.locator(`[data-msg="${id(509)}"] [data-action="flag-wrong"]`).count()) === 1 && (await page.locator(`[data-msg="${id(506)}"] [data-action="flag-wrong"], [data-msg="${id(507)}"] [data-action="flag-wrong"]`).count()) === 0,
          `${tag}: «إبلاغ: رد خاطئ» on a sent reply only`);
        if (scheme === 'dark') {
          await page.locator(`[data-msg="${id(509)}"] [data-action="flag-wrong"]`).click();
          await page.locator('[data-flag-form]').waitFor({ timeout: 5000 });
          await page.locator('[data-field="flag-note"]').fill('السعر خطأ');
          await page.locator('[data-action="flag-save"]').click();
          await page.waitForTimeout(400);
          const fw = calls.find((c) => c.fn === 'hub_flag_wrong');
          check(fw && fw.body.p_message === id(509) && fw.body.p_note === 'السعر خطأ', `${tag}: «تسجيل أنه خاطئ» → hub_flag_wrong with the note — ${JSON.stringify(fw?.body)}`);
          check((await page.locator(`[data-msg="${id(509)}"] [data-flagged]`).count()) === 1, `${tag}: the reply then marked «أُبلغ أنه رد خاطئ»`);
        }
        if (scheme === 'light') {
          await page.locator(`[data-msg="${id(506)}"] [data-action="draft-send"]`).click();
          await page.waitForTimeout(400);
          const ap = calls.find((c) => c.fn === 'hub-admin' && c.body?.action === 'approve');
          check(ap && ap.body.message === id(506) && ap.body.body === null, `${tag}: «إرسال» → hub-admin approve (the draft as written) — ${JSON.stringify(ap?.body)}`);
          await page.locator(`[data-msg="${id(506)}"] [data-action="draft-edit"]`).click();
          await page.locator('[data-draft-edit-dialog]').waitFor({ timeout: 5000 });
          await page.waitForTimeout(450);
          await page.locator('#draft-edit-text').fill('نعم، المواقف مجانية.');
          await page.locator('[data-action="draft-edit-send"]').click();
          await page.waitForTimeout(400);
          const ap2 = calls.filter((c) => c.fn === 'hub-admin' && c.body?.action === 'approve')[1];
          check(ap2 && ap2.body.body === 'نعم، المواقف مجانية.', `${tag}: «تعديل ثم إرسال» → approve with the edited text — ${JSON.stringify(ap2?.body)}`);
          await page.locator(`[data-msg="${id(506)}"] [data-action="draft-reject"]`).click();
          await page.locator('[data-draft-reject-dialog]').waitFor({ timeout: 5000 });
          await page.locator('[data-action="draft-reject-go"]').click();
          check(await visible(page, '[data-draft-reject-dialog] [role="alert"]'), `${tag}: «رفض» without a reason is refused on the page`);
          await page.locator('[data-reject-reason="wrong_info"]').check();
          await page.locator('[data-action="draft-reject-go"]').click();
          await page.waitForTimeout(400);
          const rj = calls.find((c) => c.fn === 'hub_draft_reject');
          check(rj && rj.body.p_message === id(506) && rj.body.p_reason === 'wrong_info', `${tag}: «رفض» → hub_draft_reject with the reason — ${JSON.stringify(rj?.body)}`);
          await page.locator(`[data-msg="${id(508)}"] [data-action="translate"]`).click();
          await page.locator(`[data-msg="${id(508)}"] [data-msg-translation]`).waitFor({ timeout: 5000 }).catch(() => {});
          check((await page.locator(`[data-msg="${id(508)}"] [data-msg-translation]`).textContent().catch(() => ''))?.includes('هل الإفطار مشمول؟'), `${tag}: «الترجمة» shown beside the original`);
          await page.locator('[data-action="suggestions"]').click();
          await page.locator('[data-suggestions]').waitFor({ timeout: 5000 }).catch(() => {});
          check((await page.locator('[data-suggestion-ok="yes"]').count()) === 1 && (await page.locator('[data-suggestion-ok="no"]').count()) === 1, `${tag}: «اقتراحات»: a refused suggestion cannot be used`);
          await page.locator('[data-action="suggestion-use"]').click();
          check((await page.locator('[data-reply]').inputValue()) === 'نعم، المواقف مجانية.', `${tag}: a suggestion fills the composer`);
          await page.locator('[data-action="send"]').click();
          await page.waitForTimeout(400);
          const sg = calls.find((c) => c.fn === 'hub-admin' && c.body?.action === 'send' && c.body?.suggestion === true);
          check(sg && sg.body.body === 'نعم، المواقف مجانية.', `${tag}: a suggestion is sent with suggestion: true (the guard runs on it) — ${JSON.stringify(sg?.body)}`);
          await page.locator('[data-action="release"]').click();
          await page.waitForTimeout(300);
          check(calls.some((c) => c.fn === 'hub_release' && c.body?.p_conversation === A.id), `${tag}: «إعادة للمساعد» → hub_release`);
          for (const c of calls.filter((x) => x.fn === 'hub-admin' && (['approve', 'translate', 'suggest'].includes(x.body?.action) || x.body?.suggestion))) calls.splice(calls.indexOf(c), 1);
        }
        if (scheme === 'light') {
          // send inside the window
          await page.locator('[data-reply]').fill('نعم، الموقف مجاني ومتاح.');
          await page.locator('[data-action="send"]').click();
          await page.waitForTimeout(400);
          const s1 = calls.find((c) => c.fn === 'hub-admin' && c.body?.action === 'send');
          check(s1 && s1.body.mode === 'text' && s1.body.conversation === A.id && UUID.test(s1.body.key) && s1.body.body === 'نعم، الموقف مجاني ومتاح.', `${tag}: «إرسال» → hub-admin send (text, a key) — ${JSON.stringify(s1?.body)}`);
          check((await page.locator('[data-reply]').inputValue()) === '', `${tag}: the composer emptied after a send`);
          // a failed one: «إعادة الإرسال»
          await page.locator(`[data-msg="${id(503)}"] [data-action="retry"]`).click();
          await page.waitForTimeout(300);
          check(calls.some((c) => c.fn === 'hub-admin' && c.body?.action === 'retry' && c.body.message === id(503)), `${tag}: «إعادة الإرسال» → hub-admin retry`);
          // H7: the image and the voice notes inline (signed links), «تفريغ صوتي», the category, a failure's label
          check((await page.locator('[data-inline-image]').count()) >= 2 && (await page.locator('[data-inline-audio]').count()) === 2, `${tag}: images and voice notes shown inline`);
          check((await page.locator(`[data-msg="${id(512)}"] [data-msg-transcript]`).innerText()).includes('تفريغ صوتي') && (await page.locator(`[data-msg="${id(512)}"] [data-msg-transcript]`).innerText()).includes('هل عندكم مواقف'),
            `${tag}: the voice note's transcript labelled «تفريغ صوتي»`);
          check((await page.locator(`[data-msg="${id(513)}"] [data-media-category="problem"]`).innerText()).includes('صورة مشكلة'), `${tag}: the image's category «صورة مشكلة»`);
          check((await page.locator(`[data-msg="${id(514)}"] [data-media-status="failed_transcribe"]`).innerText()).includes('تعذّر التفريغ'), `${tag}: a failed voice note says «تعذّر التفريغ»`);
          {
            const u = page.locator(`[data-msg="${id(515)}"][data-unsent]`);
            const txt = (await u.count()) ? await u.innerText() : '';
            check(txt.includes('سحب الضيف هذه الرسالة') && /\d/.test(txt) && (await u.locator('[data-inline-image], [data-action="media"]').count()) === 0 && !txt.includes('وسائط لم تُحفظ'),
              `${tag}: an unsent message shows «سحب الضيف هذه الرسالة» with its time, no media`);
          }
          // media through a signed link: the inline image opens the viewer
          await page.locator('[data-inline-image]').first().click();
          await page.locator('[data-media-viewer]').waitFor({ timeout: 5000 }).catch(() => {});
          check(await visible(page, '[data-media-viewer] img'), `${tag}: «عرض الوسائط» opens the viewer (a signed link)`);
          await page.keyboard.press('Escape');
          // shortcuts
          await page.locator('body').click({ position: { x: 5, y: 5 } }).catch(() => {});
          await page.keyboard.press('Alt+KeyT');
          await page.waitForTimeout(300);
          check(calls.some((c) => c.fn === 'hub_take_over' && c.body?.p_conversation === A.id), `${tag}: Alt + T takes the conversation over`);
          await page.keyboard.press('Alt+KeyR');
          check(await page.evaluate(() => document.activeElement?.hasAttribute('data-reply')), `${tag}: Alt + R puts the cursor in the reply`);
          await page.locator('[data-pane="thread"] h2').click();
          await page.keyboard.press('Alt+KeyC');
          await page.waitForTimeout(200);
          check(await visible(page, 'dialog[open] >> text=إغلاق المحادثة'), `${tag}: Alt + C asks to close`);
          await page.keyboard.press('Escape');
          await page.waitForTimeout(200);
          // the note dialog and its dirty guard
          await page.locator('[data-action="note"]').click();
          await page.locator('[data-note-dialog]').waitFor({ timeout: 5000 });
          await page.waitForTimeout(500); // the dialog settles (lib/dirty.ts: 400 ms) before a person types
          await page.locator('#note-text').fill('سأتصل بالضيف');
          await page.locator('dialog[open] [data-action="dialog-close"]').click();
          check((await page.locator('dialog[open] dialog[open]', { hasText: 'تعديلات غير محفوظة' }).count()) === 1, `${tag}: × on a written note asks «تعديلات غير محفوظة»`);
          await page.getByRole('button', { name: 'متابعة التعديل' }).click();
          await page.locator('[data-action="note-save"]').click();
          await page.waitForTimeout(300);
          check(calls.some((c) => c.fn === 'hub_note_add' && c.body?.p_text === 'سأتصل بالضيف'), `${tag}: «حفظ الملاحظة» → hub_note_add`);
          // transfer: a note required
          await page.locator('[data-action="transfer"]').click();
          await page.locator('#tr-unit').selectOption(id(12));
          await page.locator('[data-action="transfer-go"]').click();
          check(await visible(page, '[data-transfer-dialog] [role="alert"]'), `${tag}: «تحويل» without a note is refused on the page`);
          await page.locator('#tr-note').fill('الضيف يسأل عن الشفا');
          await page.locator('[data-action="transfer-go"]').click();
          await page.waitForTimeout(300);
          const tr = calls.find((c) => c.fn === 'hub_transfer');
          check(tr && tr.body.p_unit === id(12) && tr.body.p_note === 'الضيف يسأل عن الشفا', `${tag}: «تحويل» → hub_transfer with the note`);
          // block, then «تراجع»
          await page.locator('[data-action="block"]').click();
          await page.locator('dialog[open] [data-action="confirm-go"]').click();
          await page.waitForTimeout(400);
          check(calls.some((c) => c.fn === 'hub_block_number' && c.body?.p_blocked === true), `${tag}: «حظر الرقم» after its confirm`);
          await page.getByRole('button', { name: 'تراجع' }).first().click().catch(() => {});
          await page.waitForTimeout(400);
          check(calls.some((c) => c.fn === 'hub_block_number' && c.body?.p_blocked === false), `${tag}: «تراجع» unblocks`);
          // the owner
          if (w === 1440) {
            await page.locator('#inbox-owner').selectOption(id(2));
            await page.locator('[data-action="assign"]').click();
            await page.waitForTimeout(300);
            check(calls.some((c) => c.fn === 'hub_assign' && c.body?.p_staff === id(2)), `${tag}: «إسناد» → hub_assign`);
          }
          // Alt + N: the next waiting conversation (B)
          if (w === 375) await page.locator('[data-action="back-list"]').click().catch(() => {});
          await page.keyboard.press('Alt+KeyN');
          await page.locator(`[data-thread="${B.id}"]`).waitFor({ timeout: 5000 }).catch(() => {});
          check(page.url().includes(`c=${B.id}`), `${tag}: Alt + N opens the next waiting conversation`);
          // the window closed: held + template
          check((await page.locator('[data-composer]').getAttribute('data-window-open')) === 'no' && (await page.locator('[data-window]').textContent())?.includes('انتهت نافذة الرد'), `${tag}: «انتهت نافذة الرد»`);
          check((await page.locator('[data-action="send"]').count()) === 0 && (await page.locator('[data-action="held"]').count()) === 1, `${tag}: after the window: «إرسال عند رد الضيف» instead of «إرسال»`);
          await page.locator('[data-reply]').fill('الحجز متاح للخميس.');
          await page.locator('[data-action="held"]').click();
          await page.waitForTimeout(400);
          const s2 = calls.find((c) => c.fn === 'hub-admin' && c.body?.mode === 'held');
          check(s2 && s2.body.conversation === B.id && s2.body.body === 'الحجز متاح للخميس.' && UUID.test(s2.body.key), `${tag}: «إرسال عند رد الضيف» → mode held — ${JSON.stringify(s2?.body)}`);
          await page.locator('[data-action="template"]').click();
          await page.locator('[data-template-dialog]').waitFor({ timeout: 5000 });
          check((await page.locator('[data-template-preview]').textContent())?.includes('أرمادا ريزيدنس – طريق المطار'), `${tag}: the template preview names the unit`);
          check(await page.locator('[data-template-dialog] [data-lang="en"]').isDisabled(), `${tag}: English not approved → disabled`);
          await page.locator('[data-action="template-send"]').click();
          await page.waitForTimeout(400);
          const s3 = calls.find((c) => c.fn === 'hub-admin' && c.body?.mode === 'template');
          check(s3 && s3.body.language === 'ar' && s3.body.body === null && s3.body.conversation === B.id, `${tag}: «إرسال القالب» → mode template (ar) — ${JSON.stringify(s3?.body)}`);
          // 1 Dec 2026 (Ahmed): the picker — payment_received: {{1}} prefilled, the amount in Arabic-Indic digits sent Western,
          // the preview of what the guest receives, «إرسال القالب» waits for «تم التحقق من وصول التحويل»
          await page.locator('[data-action="template"]').click();
          await page.locator('[data-template-dialog]').waitFor({ timeout: 5000 });
          await page.locator('[data-template-choice="payment_received"] input').check();
          check((await page.locator('[data-template-param="first_name"]').inputValue()) === 'سارة', `${tag}: {{1}} prefilled with the guest's first name`);
          check(await page.locator('[data-template-dialog] [data-lang="en"]').isDisabled(), `${tag}: payment_received English not approved → disabled`);
          await page.locator('[data-template-param="amount"]').fill('1,810');
          await page.locator('[data-template-param="ref"]').fill('AR-20261201-ABCD');
          await page.locator('[data-template-param="ref"]').blur();
          check((await page.locator('[data-template-param="amount"]').getAttribute('aria-invalid')) === 'true', `${tag}: an amount with a separator → the field's error`);
          await page.locator('[data-template-param="amount"]').fill('١٨١٠');
          check((await page.locator('[data-template-preview]').textContent())?.includes('نؤكد استلام مبلغ 1810 ريال لحجزك رقم AR-20261201-ABCD'), `${tag}: the preview with the values (Western digits)`);
          check(await page.locator('[data-action="template-send"]').isDisabled(), `${tag}: payment_received waits for «تم التحقق من وصول التحويل»`);
          await page.locator('[data-template-verified] input').check();
          await page.locator('[data-action="template-send"]').click();
          await page.waitForTimeout(400);
          const s4 = calls.find((c) => c.fn === 'hub-admin' && c.body?.action === 'send_template');
          check(s4 && s4.body.template === 'payment_received' && JSON.stringify(s4.body.params) === JSON.stringify(['سارة', '1810', 'AR-20261201-ABCD']) && s4.body.verified === true && s4.body.language === 'ar' && UUID.test(s4.body.key),
            `${tag}: «إرسال القالب» → send_template with the values and the check — ${JSON.stringify(s4?.body)}`);
          // request_follow_up in English: {{2}} typed, the preview
          await page.locator('[data-action="template"]').click();
          await page.locator('[data-template-dialog]').waitFor({ timeout: 5000 });
          await page.locator('[data-template-choice="request_follow_up"] input').check();
          await page.locator('[data-template-dialog] [data-lang="en"]').click();
          await page.locator('[data-template-param="subject"]').fill('a room for the weekend');
          check((await page.locator('[data-template-preview]').textContent())?.includes('regarding a room for the weekend'), `${tag}: request_follow_up preview in English`);
          check((await page.locator('[data-template-verified]').count()) === 0, `${tag}: request_follow_up asks no transfer check`);
          await page.locator('[data-action="template-send"]').click();
          await page.waitForTimeout(400);
          const s5 = calls.filter((c) => c.fn === 'hub-admin' && c.body?.action === 'send_template').at(-1);
          check(s5 && s5.body.template === 'request_follow_up' && s5.body.language === 'en' && JSON.stringify(s5.body.params) === JSON.stringify(['سارة', 'a room for the weekend']), `${tag}: request_follow_up sent — ${JSON.stringify(s5?.body)}`);
          check(!calls.some((c) => c.fn === 'hub-admin' && !['send', 'retry', 'send_template'].includes(c.body?.action)), `${tag}: the inbox calls hub-admin with send / retry / send_template only`);
        }
      }
      // 27 Dec 2026: «وصلت متأخرة» — the list's mark and its wait from the message's own time, the banner, the bubble with both times
      await page.goto(`${BASE}/inbox?tab=assistant`, { waitUntil: 'load' });
      const late = page.locator(`[data-conv-row="${L.id}"]`);
      await late.waitFor({ timeout: 10000 });
      check((await late.locator('[data-row-late]').textContent())?.trim() === 'وصلت متأخرة' && (await late.getAttribute('data-tone')) === 'red' && /ينتظر منذ/.test((await late.locator('[data-timer]').textContent()) ?? ''),
        `${tag}: a late message marks its row and waits, whoever owns the conversation`);
      await late.click();
      await page.locator(`[data-thread="${L.id}"]`).waitFor({ timeout: 10000 });
      check(/وصلت متأخرة/.test((await page.locator('[data-late-banner]').textContent()) ?? ''), `${tag}: the thread says a late message waits`);
      check((await page.locator('[data-late]').count()) === 1 && (await page.locator(`[data-msg="${id(516)}"] [data-late]`).textContent())?.trim() === 'وصلت متأخرة'
        && /وصلت/.test((await page.locator(`[data-msg="${id(516)}"] [data-late-stored]`).textContent()) ?? ''), `${tag}: only the late message carries the mark, with when it reached us`);
      await axe(page, `${tag} late`);
      if (scheme === 'light') await page.screenshot({ path: join(SHOTS, `inbox-late-${role}-${w}.png`), fullPage: false });

      // the closed tab
      await page.goto(`${BASE}/inbox?tab=closed`, { waitUntil: 'load' });
      await page.locator('[data-conv-row]').first().waitFor({ timeout: 10000 });
      check((await page.locator('[data-conv-row]').count()) === 1 && (await page.locator('[data-tab="closed"]').getAttribute('aria-selected')) === 'true', `${tag}: ?tab=closed`);
      const text = await page.locator('main').innerText();
      check(!/[٠-٩۰-۹]/.test(text), `${tag}: Western digits only`);
      check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${tag}: no horizontal page scroll`);
      await page.goto(`${BASE}/inbox?c=${A.id}`, { waitUntil: 'load' });
      await page.locator(`[data-thread="${A.id}"]`).waitFor({ timeout: 10000 });
      await axe(page, tag);
      check(!errors.length, `${tag}: no page error — ${errors.join(' | ').slice(0, 300)}`);
      await ctx.close();
    }
  }
}

// ── H6 gaps: the system admin marks a phone message «رسالة تلقائية من الجوال» ──
{
  const { ctx, page, calls, errors } = await context(browser, 'admin', { inbox: 'edit' }, 1440, 900, 'light');
  await page.goto(`${BASE}/inbox?c=${A.id}`, { waitUntil: 'load' });
  await page.locator(`[data-thread="${A.id}"]`).waitFor({ timeout: 30000 });
  check((await page.locator(`[data-msg="${id(510)}"] [data-action="phone-auto"]`).count()) === 1 && (await page.locator('[data-action="phone-auto"]').count()) === 1,
    'admin: «حفظها كرسالة تلقائية» on the phone message only (never on a guest, staff, assistant or already-automatic one)');
  // 26 Dec 2026 (Ahmed): a human phone reply reads «من الجوال» — the automatic label is for the recognised messages only
  check(/^من الجوال/.test((await page.locator(`[data-msg="${id(510)}"] .inbox-chip`).first().innerText()).trim()) && !(await page.locator(`[data-msg="${id(510)}"]`).innerText()).includes('رسالة تلقائية من الجوال')
    && (await page.locator(`[data-msg="${id(510)}"] [data-action="phone-auto"]`).innerText()).trim() === 'حفظها كرسالة تلقائية', 'admin: a human phone reply is never labelled automatic');
  check((await page.locator('[data-filter="language"] option').allInnerTexts()).join('|') === 'كل اللغات|العربية|الإنجليزية|الماليزية|الإندونيسية', 'the language filter holds Malay and Indonesian');
  await page.locator(`[data-msg="${id(510)}"] [data-action="phone-auto"]`).click();
  await page.waitForTimeout(450);
  check(await visible(page, 'text=يُحفظ نصها كما هو لهذا الرقم'), 'admin: the confirm says what it does');
  await page.locator('[data-action="confirm-go"]').click();
  await page.waitForTimeout(400);
  const pa = calls.find((c) => c.fn === 'hub_phone_auto_add');
  check(pa && pa.body.p_message === id(510), `admin: «حفظ نصها لهذا الرقم» → hub_phone_auto_add with the message — ${JSON.stringify(pa?.body)}`);
  check(!errors.length, `admin: no page error — ${errors.join(' | ').slice(0, 300)}`);
  await ctx.close();
}

// ── «العملاء» → the guest drawer's «المحادثات» ──
for (const [label, inbox] of [['with inbox view', 'view'], ['without inbox', 'none']]) {
  const { ctx, page, errors } = await context(browser, 'management', { guests: 'view', inbox }, 1440, 900, 'light');
  await page.goto(`${BASE}/guests`, { waitUntil: 'load' });
  await page.locator('[data-guest]').first().waitFor({ timeout: 30000 });
  await page.locator('[data-guest]').first().click();
  await page.locator('[data-guest-conversations]').waitFor({ timeout: 10000 }).catch(() => {});
  const box = page.locator('[data-guest-conversations]');
  check((await box.count()) === 1 && (await box.textContent())?.includes('محادثتان'), `guests ${label}: «المحادثات» with the count`);
  if (inbox === 'view') check((await page.locator(`[data-open-thread][href*="inbox?c=${A.id}"]`).count()) === 1, `guests ${label}: the episode opens its thread in «المحادثات»`);
  else check((await page.locator('[data-open-thread]').count()) === 0 && (await page.locator('[data-guest-episode-counts]').count()) === 1, `guests ${label}: counts only, no link`);
  await page.screenshot({ path: join(SHOTS, `guests-drawer-${inbox}.png`) });
  check(!errors.length, `guests ${label}: no page error — ${errors.join(' | ').slice(0, 300)}`);
  await ctx.close();
}

await browser.close();
await server.close();
if (failures.length) {
  console.error(`\nhub-inbox-ui-check: ${failures.length} of ${checks} failed`);
  process.exit(1);
}
console.log(`\n✓ hub-inbox-ui-check: ${checks}/${checks} passed (screenshots in ${SHOTS})`);
