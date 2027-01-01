// «صوت الموظفين» in the dashboard (30 Dec 2026 — docs/your-voice/SPEC.md §7), offline: a Vite dev server on a stub Supabase
// origin, a fake session, invented data; nothing reaches a project.
//   the rounds: the empty page; a new round through the site's date picker (January → a full round by itself); the cards —
//     25 + 25 by default, the split by hand, the codes on screen in the printed sheet only, the dialog that does not close
//     before «طبعت البطاقات», the codes gone after it, the PDF for scripts/your-voice-sheet-check.py; arming with the list
//     of what is missing and the tick without which a round without comments is not armed; every state's own buttons; the
//     used cards only on a stopped round; extending for the system admin alone;
//   the participation of an open round (1 Jan 2027): the system admin alone, asked by a press and never by itself, Ahmed's texts
//     word for word, per branch under five or not, the line under five, one branch without a sum, a round that has just stopped;
//   the set-up: a position with «تراجع», pasted names (never in the tab's draft store), the contact, the readers (the
//     system admin alone), a viewer without any button;
//   the reader's key: reached with no permission at all; the passphrase never sent or stored, the recovery code once, a
//     wrong passphrase, the change through the recovery code.
// 1440 + 375 × light + dark, axe, Western digits, no horizontal scroll. Run by scripts/admin-voice-check.mjs.
//   node admin/tests/voice-ui-check.mjs [--sheet <dir>]     only the sample sheet: cards.pdf + codes.json (invented codes)
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openReaderKey } from '../../src/lib/voice-crypto.ts';
import { openPicker, tapDay } from '../../scripts/datepicker-helpers.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const sheetDir = process.argv.includes('--sheet') ? resolve(process.argv[process.argv.indexOf('--sheet') + 1]) : null;
const SHOTS = process.env.VOICE_SHOTS ? resolve(process.env.VOICE_SHOTS) : join(ROOT, '..', 'screenshots', 'voice');
mkdirSync(SHOTS, { recursive: true });
const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const STUB = 'https://qa-stub.supabase.invalid';
process.env.VITE_SUPABASE_URL = STUB;
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_qa_stub';
const server = await createServer({ root: ROOT, configFile: join(ROOT, 'vite.config.ts'), // a worktree borrows node_modules through a junction: its real folder is served too (127.0.0.1, this check only)
  server: { port: 0, host: '127.0.0.1', strictPort: false, fs: { allow: [join(ROOT, '..'), realpathSync(join(ROOT, 'node_modules'))] } }, logLevel: 'error' });
await server.listen();
const BASE = server.resolvedUrls.local[0].replace(/\/$/, '');

const failures = [];
let checks = 0;
const check = (ok, m, detail = '') => {
  checks++;
  if (!ok) failures.push(m), console.log(`  ✗ ${m}${detail ? ` — ${String(detail).slice(0, 300)}` : ''}`);
};
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const exp = Math.floor(Date.now() / 1000) + 3600;
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const USER = { id: id(1), aud: 'authenticated', role: 'authenticated', email: 'qa@example.invalid', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
const SESSION = { access_token: `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: USER.id, role: 'authenticated', aud: 'authenticated', exp, session_id: 'qa-stub' })}.qa`, refresh_token: 'qa-stub', token_type: 'bearer', expires_in: 3600, expires_at: exp, user: USER };
const me = (role, level) => ({
  role, branch: null, full_name: 'مستخدم تجريبي للفحص', active: true, needs_second_factor: false, needs_mfa: false, second_factor: 'code', verified_at: new Date().toISOString(),
  email: 'qa@example.invalid', is_admin: role === 'admin', backup_codes_left: 10, permissions: { voice: level }, sections: [{ key: 'voice', label_ar: 'صوت الموظفين', sort: 75, editable: true, max_level: 'edit' }],
});
const BRANCHES = [{ key: 'airport-road', names: { ar: 'طريق المطار', en: 'Airport Road' } }, { key: 'shafa-road', names: { ar: 'طريق الشفا', en: 'Shafa Road' } }];
const ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
/** invented codes, the same on every run */
const fakeCode = (n) => { let x = (n * 2654435761 + 7) >>> 0; return `QA${Array.from({ length: 10 }, () => { x = (x * 1103515245 + 12345) & 0x7fffffff; return ABC[(x >> 8) % 31]; }).join('')}`; };
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Riyadh' });
const DATE = '2027-01-01' >= today ? '2027-01-01' : `${Number(today.slice(0, 4)) + 1}-01-01`;
const EN_DATE = `${new Date(`${DATE}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' })}, 1 January ${DATE.slice(0, 4)}`;
const midnight = (d, plus = 0) => new Date(Date.parse(`${d}T00:00:00+03:00`) + plus * 86400000).toISOString();
const ROUND = (over = {}) => ({ id: id(100), test: false, date: DATE, type: 'full', state: 'draft', armed: false, opens_at: midnight(DATE), closes_at: midnight(DATE, 1), cards: {}, comments: null, used: null, readers: null, ...over });
const OWNER = [{ title: { ar: 'مالك المنشأة', en: 'the hotel owner' }, name: 'حساب المالك التجريبي' }];

/** the stub's memory of one visit */
function world({ role = 'admin', level = 'edit', rounds = [], missing = {}, reader = null } = {}) {
  const w = {
    calls: [], rounds: [...rounds], reader, issued: null, part: {}, fail: null,
    missing: { supervisors: ['airport-road', 'shafa-road'], colleagues: ['shafa-road'], contact: true, reader_key: true, readers_without_key: 0, ...missing },
    setup: {
      targets: [
        { id: id(10), kind: 'department', branch: 'airport-road', names: { ar: 'الاستقبال', en: 'Reception' }, sort: 1 }, { id: id(11), kind: 'department', branch: 'shafa-road', names: { ar: 'الصيانة' }, sort: 4 },
        { id: id(12), kind: 'department', branch: null, names: { ar: 'المبيعات والتسويق', en: 'Sales and marketing' }, sort: 11 }, { id: id(13), kind: 'management', branch: null, names: { ar: 'الإدارة العامة', en: 'General management' }, sort: 0 },
      ],
      colleagues: { 'airport-road': ['سالم التجريبي'], 'shafa-road': [] }, contact: null,
      readers: [{ id: id(20), title: { ar: 'مالك المنشأة', en: 'the hotel owner' }, name: 'مستخدم تجريبي', active: true, has_key: false, me: false }],
    },
  };
  const admin = role === 'admin';
  const edit = level === 'edit';
  w.answer = (fn, b) => {
    const r = w.rounds.find((x) => x.id === b?.p_round);
    switch (fn) {
      case 'my_staff': return me(role, level);
      case 'voice_rounds': return { can_edit: edit, system_admin: admin && edit, now: new Date().toISOString(), branches: BRANCHES, rounds: w.rounds, missing: w.missing, readers: w.missing.reader_key ? [] : OWNER, wrong_codes_24h: 2 };
      case 'voice_round_save': w.rounds.unshift(ROUND({ id: id(100 + w.rounds.length), date: b.p_date, type: b.p_type, test: b.p_test })); return { ok: true, round: w.rounds[0] };
      case 'voice_cards_issue': {
        r.cards = b.p_counts;
        let n = 0;
        w.issued = BRANCHES.map((x) => ({ branch: x.key, codes: Array.from({ length: b.p_counts[x.key] ?? 0 }, () => fakeCode(++n)) }));
        return { ok: true, round: r, cards: w.issued };
      }
      case 'voice_round_arm': Object.assign(r, { state: 'scheduled', armed: true, comments: !b.p_without_comments }); return { ok: true, round: r };
      case 'voice_round_disarm': Object.assign(r, { state: 'draft', armed: false, comments: null }); return { ok: true, round: r };
      case 'voice_round_extend': r.closes_at = new Date(Date.parse(r.closes_at) + b.p_hours * 3600000).toISOString(); return { ok: true, round: r };
      case 'voice_participation': return w.part[b.p_round];
      case 'voice_round_delete': w.rounds = w.rounds.filter((x) => x.id !== b.p_round); return { ok: true };
      case 'voice_setup': return { can_edit: edit, system_admin: admin && edit, branches: BRANCHES, ...w.setup, staff: admin ? [{ user_id: id(2), name: 'حساب المالك التجريبي', email: 'owner@example.invalid' }] : null };
      case 'voice_target_save': {
        const old = w.setup.targets.find((t) => t.id === b.p_id);
        const t = { id: b.p_id ?? id(60 + w.setup.targets.length), kind: b.p_kind, branch: b.p_branch, names: b.p_names, sort: 50 };
        w.setup.targets = [...w.setup.targets.filter((x) => x.id !== t.id), ...(b.p_active ? [t] : [])];
        return { ok: true, id: t.id, previous: old ? { ...old, active: true } : null };
      }
      case 'voice_colleagues_set': w.setup.colleagues[b.p_branch] = [...b.p_names].sort(); return { ok: true, count: b.p_names.length };
      case 'voice_contact_set': { const previous = w.setup.contact; w.setup.contact = b.p_contact; return { ok: true, previous }; }
      case 'voice_reader_save': w.setup.readers.push({ id: id(21), title: b.p_title, name: 'حساب المالك التجريبي', active: true, has_key: false, me: false }); return { ok: true, id: id(21) };
      case 'voice_reader_remove': w.setup.readers = w.setup.readers.filter((x) => x.id !== b.p_id); return { ok: true };
      case 'voice_me': return w.reader ?? { reader: false };
      case 'voice_key_create': w.reader = { ...w.reader, has_key: true, created_at: new Date().toISOString(), public_key: b.p_public_key, wrapped_pass: b.p_wrapped_pass, wrapped_recovery: b.p_wrapped_recovery }; return { ok: true };
      case 'voice_key_rewrap': w.reader.wrapped_pass = b.p_wrapped_pass; return { ok: true };
      default: return null;
    }
  };
  return w;
}
const browser = await chromium.launch({ channel: 'chrome' });
const LISTS = new Set(['voice_rounds', 'voice_setup', 'voice_me']);
const LATE = Number(process.env.VOICE_LATE_MS || 400);
async function visit(w, path, { width = 1440, height = 900, scheme = 'light' } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, locale: 'ar-SA', colorScheme: scheme });
  await ctx.route(`${STUB}/**`, async (r) => {
    const cors = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range' };
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const ok = (body) => r.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(body) });
    const fn = (r.request().url().match(/\/rest\/v1\/rpc\/([a-z_]+)/) ?? [])[1];
    let body = null;
    try { body = r.request().postDataJSON(); } catch { /* none */ }
    if (fn) {
      w.calls.push({ fn, body, raw: r.request().postData() ?? '' });
      if (w.fail?.fn === fn) return r.fulfill({ status: 400, contentType: 'application/json', headers: cors, body: JSON.stringify({ code: '22023', message: w.fail.message, details: null, hint: null }) });
      const answer = w.answer(fn, body);
      // a list is read again after a save: it answers late here, so a check that does not wait for it fails every time
      if (LISTS.has(fn)) await new Promise((x) => setTimeout(x, LATE));
      return ok(answer).catch(() => {}); // the page may be closed by then
    }
    if (/\/auth\/v1\/user/.test(r.request().url())) return ok(USER);
    return ok([]);
  });
  await ctx.addInitScript(([k, v]) => {
    try { localStorage.setItem(k, v); localStorage.setItem('armada-tour-test', '0'); } catch { /* none */ }
  }, ['sb-qa-stub-auth-token', JSON.stringify(SESSION)]);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${BASE}${path}`, { waitUntil: 'load' });
  return { ctx, page, errors, last: (fn) => w.calls.filter((c) => c.fn === fn).at(-1)?.body, count: (fn) => w.calls.filter((c) => c.fn === fn).length };
}
async function sane(page, tag) {
  const text = await page.evaluate(() => document.body.innerText);
  check(!/[٠-٩۰-۹]/.test(text) && !/undefined|NaN|\[object/.test(text), `${tag}: Western digits, no unfilled text`);
  check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${tag}: no horizontal page scroll`);
  await page.addScriptTag({ content: AXE });
  const v = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations.filter((x) => x.impact === 'serious' || x.impact === 'critical').map((x) => `${x.id}: ${x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`));
  check(v.length === 0, `${tag}: axe zero serious / critical`, v.join(' ; '));
}
const kept = (page) => page.evaluate(() => JSON.stringify({ ...sessionStorage }) + JSON.stringify({ ...localStorage }));
const shoot = async (page, name) => { await page.evaluate(() => scrollTo(0, 0)); await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true }); };

/** a button is disabled the moment it is pressed: the call itself is what a check waits for */
async function until(f) {
  for (let i = 0; i < 200; i++) { const v = f(); if (v) return v; await new Promise((r) => setTimeout(r, 50)); }
  return null;
}
/** issue the cards of a round and hand back the sheet as Chrome prints it */
async function issue(s, w, counts) {
  const { page } = s;
  await page.locator('[data-action="round-cards"]').first().click();
  await page.locator('#cards-airport-road').waitFor();
  for (const [k, n] of Object.entries(counts)) await page.fill(`#cards-${k}`, String(n));
  await page.locator('[data-action="cards-issue"]').click();
  await page.locator('[data-cards-ready]').waitFor();
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: false });
  return { pdf, codes: w.issued };
}

/** the printed cards, measured in the print layout: every line of the text half inside it, clear of the fold and the edges */
async function fits(page) {
  await page.emulateMedia({ media: 'print' });
  const out = await page.evaluate(() => {
    const mm = 96 / 25.4;
    return [...document.querySelectorAll('.voice-card')].flatMap((card, i) => {
      const c = card.getBoundingClientRect();
      const range = document.createRange();
      return [...card.querySelectorAll('.voice-card-text > *, .voice-card-test')].flatMap((el) => {
        if (el.firstChild) range.selectNodeContents(el);
        const r = el.firstChild ? range.getBoundingClientRect() : el.getBoundingClientRect();
        const code = el.className === 'voice-card-test'; // under the code, in the other half
        const gap = { fold: (code ? c.left + c.width / 2 - r.right : r.left - (c.left + c.width / 2)) / mm, edge: (code ? r.left - c.left : c.right - r.right) / mm, top: (r.top - c.top) / mm, bottom: (c.bottom - r.bottom) / mm };
        return gap.fold >= 3 && gap.edge >= 2.5 && gap.top >= 3 && gap.bottom >= 3 ? [] : [`card ${i + 1} ${el.className || el.tagName}: ${Object.entries(gap).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(' ')} mm`];
      }).concat([...card.querySelectorAll('.voice-card-text > * + *')].some((el) => el.getBoundingClientRect().top < el.previousElementSibling.getBoundingClientRect().bottom - 0.5) ? [`card ${i + 1}: two lines over each other`] : [])
        .concat(card.querySelector('.voice-card-test')?.getBoundingClientRect().top < card.querySelector('.voice-card-code b').getBoundingClientRect().bottom ? [`card ${i + 1}: the test mark over the code`] : []);
    });
  });
  await page.emulateMedia({ media: null });
  return out;
}

if (sheetDir) {
  mkdirSync(sheetDir, { recursive: true });
  const w = world({ rounds: [ROUND()] }); // the real layout, invented codes
  const s = await visit(w, '/voice');
  const { pdf, codes } = await issue(s, w, { 'airport-road': 28, 'shafa-road': 13 });
  writeFileSync(join(sheetDir, 'cards.pdf'), pdf);
  writeFileSync(join(sheetDir, 'codes.json'), JSON.stringify(codes));
  console.log(`voice-ui-check: the sample sheet — ${codes.map((c) => `${c.branch} ${c.codes.length}`).join(', ')} → ${sheetDir}`);
  await browser.close();
  await server.close();
  process.exit(0);
}

// two of the four at a time (one Chrome)
await Promise.all([[1440, 900], [375, 812]].map(async ([width, height]) => {
  for (const scheme of ['light', 'dark']) {
    const tag = `${width} ${scheme}`;
    const size = { width, height, scheme };
    // ── the rounds ──
    {
      const w = world();
      const s = await visit(w, '/voice', size);
      const { page } = s;
      await page.locator('[data-action="round-new"]').waitFor({ timeout: 30000 });
      if (width === 1440) check(await page.locator('[data-nav="voice"], nav a[href$="/voice"]').count() > 0, `${tag}: «صوت الموظفين» in the sidebar`);
      await page.locator('[data-action="round-new"]').click();
      const dlg = page.locator('dialog[data-modal][open]');
      await dlg.waitFor();
      check(await dlg.locator('[data-action="round-save"]').isDisabled(), `${tag}: no round without a day`);
      const dp = await openPicker(page, dlg);
      await tapDay(dp, DATE);
      await page.locator('dialog.dp[open]').waitFor({ state: 'hidden', timeout: 3000 }).catch(() => page.keyboard.press('Escape'));
      await dlg.locator('[role="radio"][aria-checked="true"]', { hasText: 'كاملة' }).waitFor();
      check((await dlg.locator('[role="radio"][aria-checked="true"]').innerText()).includes('كاملة'), `${tag}: January is a full round by itself`);
      await sane(page, `${tag} new round`);
      await shoot(page, `round-new-${width}-${scheme}`);
      await dlg.locator('[data-action="round-save"]').click();
      await page.locator('[data-round]').waitFor();
      check(JSON.stringify(s.last('voice_round_save')) === JSON.stringify({ p_id: null, p_date: DATE, p_type: 'full', p_test: false }), `${tag}: the round is saved with one date`, JSON.stringify(s.last('voice_round_save')));
      const card = page.locator('[data-round]').first();
      check((await card.locator('h2').innerText()) === `جولة يناير ${DATE.slice(0, 4)}` && await card.locator('[data-action="round-arm"]').isDisabled(), `${tag}: named by its month; not armed before its cards`);

      // the cards
      await card.locator('[data-action="round-cards"]').click();
      await page.locator('#cards-airport-road').waitFor();
      check((await page.inputValue('#cards-airport-road')) === '25' && (await page.inputValue('#cards-shafa-road')) === '25' && (await page.locator('[data-cards-sum]').innerText()).includes('50 بطاقة'), `${tag}: 50 cards by default, split between the branches`);
      await page.fill('#cards-airport-road', '12');
      await page.fill('#cards-shafa-road', '11');
      check((await page.locator('[data-cards-sum]').innerText()).includes('23 بطاقة'), `${tag}: the sum follows`);
      await page.locator('[data-action="cards-issue"]').click();
      await page.locator('[data-cards-ready]').waitFor();
      check(JSON.stringify(s.last('voice_cards_issue').p_counts) === '{"airport-road":12,"shafa-road":11}', `${tag}: the counts sent`);
      const ready = page.locator('dialog[data-modal][open]');
      check((await page.locator('.voice-card').count()) === 23 && (await page.locator('.voice-sheet').count()) === 4 && !(await page.locator('[data-voice-print]').isVisible()), `${tag}: 23 cards on 4 sheets, in print only`);
      check(!(await ready.innerText()).includes(w.issued[0].codes[0].slice(0, 4)), `${tag}: no code on the screen itself`);
      check((await page.locator('.voice-card-en').first().textContent()).replace(/\u00a0/g, ' ') === `Your Voice: take part on ${EN_DATE} only`, `${tag}: the card's English line`, await page.locator('.voice-card-en').first().textContent());
      const out = await fits(page);
      check(out.length === 0, `${tag}: every line of a card stands in its half, clear of the fold`, out.slice(0, 3).join(' | '));
      check(await ready.locator('[data-action="dialog-close"]').isDisabled() && await ready.locator('[data-action="dialog-cancel"]').isDisabled(), `${tag}: the dialog does not close before the cards are printed`);
      await page.keyboard.press('Escape');
      check(await page.locator('[data-cards-ready]').isVisible(), `${tag}: nor through Esc`);
      await sane(page, `${tag} cards ready`);
      await shoot(page, `cards-ready-${width}-${scheme}`);
      await ready.locator('[data-field="printed"]').check();
      await ready.locator('[data-action="dialog-cancel"]').click();
      await page.locator('[data-cards-ready]').waitFor({ state: 'detached' });
      const html = await page.content();
      const store = await kept(page);
      check(!w.issued.flatMap((b) => b.codes).some((c) => html.includes(c) || html.includes(c.replace(/(.{4})(?=.)/g, '$1-')) || store.includes(c)), `${tag}: after it closes no code is left in the page or the browser`);

      // arming: what is missing, and the tick
      await card.locator('[data-action="round-arm"]').click();
      await page.locator('[data-missing]').waitFor();
      const missing = await page.locator('[data-missing]').innerText();
      check(['لا وظائف مسؤولين', 'لن يظهر قسم «المسؤول المباشر»', 'لا أسماء زملاء في طريق الشفا', 'لا جهة تواصل', 'لا قارئ تعليقات لديه مفتاح', 'لن تظهر خانات التعليقات'].every((x) => missing.includes(x)), `${tag}: what is missing and what will not appear`, missing.replace(/\n/g, ' '));
      check(await page.locator('[data-action="arm-go"]').isDisabled(), `${tag}: no reader's key → not armed before the tick`);
      await sane(page, `${tag} arm`);
      await shoot(page, `round-arm-${width}-${scheme}`);
      await page.locator('[data-field="without-comments"]').check();
      await page.locator('[data-action="arm-go"]').click();
      await page.locator('[data-round][data-state="scheduled"]').waitFor();
      check(s.last('voice_round_arm').p_without_comments === true, `${tag}: armed without comments only after the tick`);
      check(!(await card.locator('[data-action="round-edit"], [data-action="round-extend"]').count()) && (await card.innerText()).includes('11:59 مساءً') && (await card.innerText()).includes('بلا تعليقات'), `${tag}: a ready round says when it opens and stops`);
      await card.locator('[data-action="round-disarm"]').click();
      await page.locator('[data-action="confirm-go"]').click();
      await page.locator('[data-round][data-state="draft"]').waitFor();
      check(s.errors.length === 0, `${tag}: rounds — no page error`, s.errors.join(' | '));
      await s.ctx.close();
    }
    // ── every state ──
    {
      const w = world({ rounds: [ROUND({ id: id(101), state: 'running', armed: true, comments: true, readers: OWNER, cards: { 'airport-road': 30, 'shafa-road': 20 } }), ROUND({ id: id(102), date: '2026-12-10', type: 'short', state: 'stopped', armed: true, comments: true, readers: OWNER, cards: { 'airport-road': 30, 'shafa-road': 20 }, used: { 'airport-road': 17, 'shafa-road': 9 } }), ROUND({ id: id(103), test: true, state: 'running', armed: true, comments: true, readers: OWNER, cards: { 'airport-road': 2, 'shafa-road': 1 } })] });
      const s = await visit(w, '/voice', size);
      const { page } = s;
      const run = page.locator(`[data-round="${id(101)}"]`);
      await run.waitFor({ timeout: 30000 });
      check(!(await run.locator('[data-used]').count()) && (await run.innerText()).includes('لا تعرض اللوحة أي نتيجة أثناءها') && !(await run.locator('[data-participation]').count()) && (await run.innerText()).includes('مالك المنشأة (حساب حساب المالك التجريبي)') && !(await run.locator('[data-action="round-delete"], [data-action="round-cards"], [data-action="round-disarm"]').count()), `${tag}: a running round shows no number by itself and offers the participation and the extension only`);
      check((await page.locator(`[data-round="${id(102)}"]`).innerText()).includes('استُخدم منها 17') && !(await page.locator(`[data-round="${id(102)}"] button`).count()), `${tag}: a stopped round: the used cards, no button`);
      check(await page.locator(`[data-round="${id(103)}"] [data-action="round-delete"]`).count() === 1 && (await page.locator(`[data-round="${id(103)}"] h2`).innerText()).startsWith('جولة تجريبية'), `${tag}: a test round is marked and can be deleted while it runs`);
      await sane(page, `${tag} states`);
      await shoot(page, `rounds-${width}-${scheme}`);
      // ── the participation (Ahmed, 1 Jan 2027) ──
      const said = async (card) => (await card.locator('[data-participation]').innerText()).replace(/\s+/g, ' ').trim();
      const press = async (card, text) => { await card.locator('[data-action="round-participation"]').click(); await card.locator('[data-participation]', { hasText: text }).waitFor({ timeout: 10000 }); };
      check(s.count('voice_participation') === 0 && (await run.locator('[data-action="round-participation"]').innerText()).trim() === 'عرض المشاركة', `${tag}: the participation is not asked for before a press`);
      w.part[id(101)] = { taken_at: `${today}T11:05:00+00:00`, used: 3, total: 50, few: true, five_or_more: { 'airport-road': false, 'shafa-road': false } };
      await press(run, 'شارك 3 من 50');
      check((await said(run)) === 'شارك 3 من 50 حتى الساعة 2:05 مساءً. طريق المطار: أقل من 5 طريق الشفا: أقل من 5 يتحدث الرقم مرة كل ساعة. أقل من 5 مشاركات: إذا توقفت الجولة الآن فلن تُحفظ أي نتيجة، ويبقى عدد المشاركات فقط.', `${tag}: under five in all: Ahmed's texts, word for word`, await said(run));
      check(JSON.stringify(s.last('voice_participation')) === JSON.stringify({ p_round: id(101) }), `${tag}: it asks about that round`);
      await sane(page, `${tag} participation under five`);
      await shoot(page, `participation-few-${width}-${scheme}`);
      w.part[id(101)] = { taken_at: `${today}T06:30:00+00:00`, used: 23, total: 50, few: false, five_or_more: { 'airport-road': true, 'shafa-road': false } };
      await page.waitForTimeout(1200);
      check(s.count('voice_participation') === 1 && (await said(run)).includes('شارك 3 من 50'), `${tag}: no refresh by itself`);
      await press(run, 'شارك 23 من 50');
      check((await said(run)) === 'شارك 23 من 50 حتى الساعة 9:30 صباحًا. طريق المطار: 5 أو أكثر طريق الشفا: أقل من 5 يتحدث الرقم مرة كل ساعة.', `${tag}: five and more: a branch by its state only, no warning`, await said(run));
      await sane(page, `${tag} participation`);
      await shoot(page, `participation-${width}-${scheme}`);
      const trial = page.locator(`[data-round="${id(103)}"]`);
      w.part[id(103)] = { taken_at: `${today}T06:30:00+00:00`, used: null, total: 2, few: true, five_or_more: { 'airport-road': false } };
      await press(trial, 'طريق المطار');
      check((await said(trial)).startsWith('طريق المطار: أقل من 5 يتحدث') && !(await said(trial)).includes('طريق الشفا') && (await said(trial)).includes('أقل من 5 مشاركات'), `${tag}: cards in one branch only: no sum`, await said(trial));
      w.fail = { fn: 'voice_participation', message: 'voice_not_running' };
      await trial.locator('[data-action="round-participation"]').click();
      await trial.locator('[role="alert"]').waitFor({ timeout: 10000 });
      check((await trial.locator('[role="alert"]').innerText()).trim() === 'الجولة ليست مفتوحة الآن؛ حدّث الصفحة.' && !(await trial.locator('[data-participation]').count()), `${tag}: a round that has just stopped says so, without an old number`);
      w.fail = null;
      check(!(await kept(page)).includes('five_or_more'), `${tag}: nothing of it is kept in the browser`);
      const asked = s.count('voice_participation');
      await run.locator('[data-action="round-extend"]').click();
      await page.locator('#voice-hours').waitFor();
      await page.fill('#voice-hours', '2');
      await page.locator('[data-action="confirm-go"]').click();
      await page.locator('#voice-hours').waitFor({ state: 'detached' });
      // the list is read again after the dialog has closed
      await page.waitForFunction((x) => document.querySelector(`[data-round="${x}"]`)?.innerText.includes('1:59 صباحًا'), id(101), { timeout: 10000 }).catch(() => {});
      check(JSON.stringify(s.last('voice_round_extend')) === JSON.stringify({ p_round: id(101), p_hours: 2 }) && (await run.innerText()).includes('1:59 صباحًا'), `${tag}: the extension, after a confirmation`, await run.innerText());
      check(s.count('voice_participation') === asked, `${tag}: reading the list again does not ask for the participation`);
      await s.ctx.close();
      if (width === 1440 && scheme === 'light') {
        const e = await visit(world({ role: 'management', level: 'edit', rounds: w.rounds }), '/voice', size);
        await e.page.locator('[data-round]').first().waitFor();
        check(!(await e.page.locator('[data-action="round-extend"], [data-action="round-delete"], [data-action="round-participation"]').count()), `${tag}: voice: edit neither extends a round, nor deletes a test round, nor sees the participation`);
        await e.ctx.close();
        const v = await visit(world({ role: 'management', level: 'view', rounds: w.rounds }), '/voice', size);
        await v.page.locator('[data-round]').first().waitFor();
        check(!(await v.page.locator('[data-action="round-participation"]').count()), `${tag}: nor does a viewer`);
        await v.ctx.close();
        const a = await visit(world({ missing: { reader_key: false }, rounds: [ROUND({ cards: { 'airport-road': 5, 'shafa-road': 5 } })] }), '/voice', size);
        await a.page.locator('[data-action="round-arm"]').click();
        check((await a.page.locator('[data-arm-readers]').innerText()).includes('مالك المنشأة (حساب حساب المالك التجريبي)') && !(await a.page.locator('[data-field="without-comments"]').count()), `${tag}: arming names the account behind the reader's title`);
        await a.ctx.close();
        // the fullest card: a test round on a Wednesday in September
        const t = await visit(world({ rounds: [ROUND({ test: true, date: '2026-09-30' })] }), '/voice', size);
        await t.page.locator('[data-action="round-cards"]').click();
        await t.page.locator('[data-action="cards-issue"]').click();
        await t.page.locator('[data-cards-ready]').waitFor();
        const over = await fits(t.page);
        if (process.env.VOICE_TEST_CARD) writeFileSync(process.env.VOICE_TEST_CARD, await t.page.pdf({ preferCSSPageSize: true }));
        check(over.length === 0, `${tag}: the longest date on a test round's card still fits`, over.slice(0, 3).join(' | '));
        await t.ctx.close();
      }
    }
    // ── the set-up ──
    {
      const w = world();
      const s = await visit(w, '/voice?tab=setup', size);
      const { page } = s;
      await page.locator('[data-card="supervisor"]').waitFor({ timeout: 30000 });
      await page.locator('[data-action="supervisor-add"]').click();
      await page.fill('#target-ar', 'مشرف الاستقبال');
      await page.fill('#target-en', 'Reception supervisor');
      await page.locator('[data-action="target-save"]').click();
      await page.locator('[data-card="supervisor"] [data-target]').waitFor();
      check(JSON.stringify(s.last('voice_target_save')) === JSON.stringify({ p_id: null, p_kind: 'supervisor', p_branch: 'airport-road', p_names: { ar: 'مشرف الاستقبال', en: 'Reception supervisor' }, p_active: true }), `${tag}: a position is saved with its branch`, JSON.stringify(s.last('voice_target_save')));
      await page.getByRole('button', { name: 'تراجع' }).first().click();
      await page.locator('[data-card="supervisor"] [data-target]').waitFor({ state: 'detached' });
      check(s.last('voice_target_save').p_active === false, `${tag}: «تراجع» takes it back`);
      const names = page.locator('[data-card="colleagues-shafa-road"] textarea');
      await names.fill('  هادي   النموذج \n\nليلى المثال\nهادي النموذج\n');
      check((await page.locator('[data-card="colleagues-shafa-road"] [data-names-count]').innerText()) === 'اسمان', `${tag}: two names, trimmed, each once`);
      await page.waitForTimeout(700);
      check(!/النموذج|المثال/.test(await kept(page)), `${tag}: the names are not kept as a draft in the browser`);
      await page.locator('[data-card="colleagues-shafa-road"] [data-action="colleagues-save"]').click();
      await until(() => s.last('voice_colleagues_set'));
      check(JSON.stringify(s.last('voice_colleagues_set')) === JSON.stringify({ p_branch: 'shafa-road', p_names: ['هادي النموذج', 'ليلى المثال'] }), `${tag}: the list is sent whole`);
      await page.getByText('حُفظت قائمة طريق الشفا: اسمان.').first().waitFor();
      await page.fill('#contact-ar', 'جهة تجريبية');
      await page.locator('[data-action="contact-save"]').click();
      check((await until(() => s.last('voice_contact_set')))?.p_contact.ar === 'جهة تجريبية', `${tag}: the contact`);
      await page.getByText('حُفظت جهة التواصل.').first().waitFor();
      await page.locator('[data-action="reader-add"]').click();
      check((await page.inputValue('#reader-ar')) === 'مالك المنشأة', `${tag}: a reader's title is «مالك المنشأة» by default`);
      await page.selectOption('#reader-user', { index: 1 });
      await page.locator('[data-action="reader-save"]').click();
      await page.locator('#reader-user').waitFor({ state: 'detached' });
      await page.locator('[data-reader]').nth(1).waitFor(); // the dialog closes first, then the list is read again
      check(s.last('voice_reader_save').p_user === id(2) && (await page.locator('[data-reader]').count()) === 2, `${tag}: the system admin names a reader`);
      await sane(page, `${tag} set-up`);
      await shoot(page, `setup-${width}-${scheme}`);
      check(s.errors.length === 0, `${tag}: set-up — no page error`, s.errors.join(' | '));
      await s.ctx.close();
      if (width === 1440 && scheme === 'light') {
        const v = await visit(world({ role: 'management', level: 'view' }), '/voice?tab=setup', size);
        await v.page.locator('[data-card="readers"]').waitFor();
        check(!(await v.page.locator('[data-page="voice"] button:not([role="tab"])').count()) && await v.page.locator('textarea').first().isDisabled(), `${tag}: a viewer changes nothing`);
        await v.ctx.close();
        const e = await visit(world({ role: 'management', level: 'edit' }), '/voice?tab=setup', size);
        await e.page.locator('[data-card="readers"]').waitFor();
        check(!(await e.page.locator('[data-action="reader-add"], [data-action="reader-remove"]').count()), `${tag}: voice: edit names no reader`);
        await e.ctx.close();
      }
    }
    // ── the reader's key: no permission at all ──
    {
      const w = world({ role: 'reception', level: 'none', reader: { reader: true, title: { ar: 'مالك المنشأة' }, has_key: false, created_at: null, public_key: null, wrapped_pass: null, wrapped_recovery: null, readers: [{ ...OWNER[0], has_key: false }] } });
      const s = await visit(w, '/', size);
      const { page } = s;
      await page.locator('[data-stage="new"]').waitFor({ timeout: 30000 });
      check(new URL(page.url()).pathname.endsWith('/voice-key'), `${tag}: a reader with no permission lands on the key screen`);
      check((await page.locator('[data-all-readers]').innerText()).includes('مالك المنشأة (حساب حساب المالك التجريبي)'), `${tag}: a reader sees every account that may open the comments`);
      const PASS = 'عبارة طويلة للفحص 7';
      check(await page.locator('#voice-pass').getAttribute('autocomplete') === 'off', `${tag}: the browser is asked not to keep the passphrase`);
      await page.fill('#voice-pass', 'قصيرة');
      check(await page.locator('[data-action="key-create"]').isDisabled(), `${tag}: a passphrase under 10 characters is refused`);
      await page.fill('#voice-pass', PASS);
      await page.fill('#voice-pass-2', `${PASS}!`);
      check(await page.locator('[data-action="key-create"]').isDisabled(), `${tag}: two different passphrases are refused`);
      await page.fill('#voice-pass-2', PASS);
      await sane(page, `${tag} key`);
      await shoot(page, `key-new-${width}-${scheme}`);
      await page.locator('[data-action="key-create"]').click();
      await page.locator('[data-recovery]').waitFor({ timeout: 30000 });
      const recovery = await page.locator('[data-recovery]').innerText();
      const sent = w.calls.map((c) => c.raw).join('\n');
      check(!sent.includes(PASS) && !sent.includes(recovery) && !(await kept(page)).includes(PASS) && !(await kept(page)).includes(recovery), `${tag}: neither the passphrase nor the recovery code is sent or stored`);
      check(await openReaderKey(w.reader.wrapped_recovery, recovery.replace(/-/g, '')).then(() => true, () => false) && await openReaderKey(w.reader.wrapped_pass, PASS).then(() => true, () => false), `${tag}: both open the key that was stored`);
      check(await page.locator('[data-action="recovery-done"]').isDisabled(), `${tag}: the recovery code stays until it is kept`);
      await sane(page, `${tag} recovery`);
      await page.emulateMedia({ media: 'print' });
      check(await page.locator('[data-recovery]').isVisible() && !(await page.locator('[data-action="recovery-print"]').isVisible()), `${tag}: the recovery sheet prints alone`);
      await page.emulateMedia({ media: null });
      await page.locator('[data-field="kept"]').check();
      await page.locator('[data-action="recovery-done"]').click();
      await page.locator('[data-key-ready]').waitFor();
      check(!(await page.content()).includes(recovery), `${tag}: the recovery code is shown once`);
      const change = async (cur, next) => { await page.fill('#voice-current', cur); await page.fill('#voice-pass', next); await page.fill('#voice-pass-2', next); await page.locator('[data-action="key-change"]').click(); };
      await change('ليست هي العبارة', 'عبارة جديدة 2027');
      await page.locator('[role="alert"]').waitFor({ timeout: 30000 });
      check(s.count('voice_key_rewrap') === 0, `${tag}: a wrong passphrase changes nothing`);
      await change(recovery.toLowerCase(), 'عبارة جديدة 2027');
      await page.waitForFunction(() => document.querySelector('#voice-current')?.value === '', null, { timeout: 30000 });
      check(s.count('voice_key_rewrap') === 1 && await openReaderKey(w.reader.wrapped_pass, 'عبارة جديدة 2027').then(() => true, () => false), `${tag}: the recovery code sets a new passphrase`);
      await sane(page, `${tag} key ready`);
      await shoot(page, `key-ready-${width}-${scheme}`);
      check(s.errors.length === 0, `${tag}: key — no page error`, s.errors.join(' | '));
      await s.ctx.close();
      if (width === 1440 && scheme === 'light') {
        const x = await visit(world({ role: 'reception', level: 'none' }), '/', size);
        await x.page.locator('[data-state="no-access"]').waitFor();
        check(true, `${tag}: anyone else without a permission sees «لا صلاحية» as before`);
        await x.ctx.close();
      }
    }
  }
}));
await browser.close();
await server.close();
if (failures.length) {
  console.log(`\n✗ voice-ui-check: ${failures.length} of ${checks} failed`);
  process.exit(1);
}
console.log(`✓ voice-ui-check: ${checks} checks passed`);
process.exit(0);
