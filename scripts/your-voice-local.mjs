// «صوتك» end to end on the LOCAL stack (30 Dec 2026 — docs/your-voice/SPEC.md §11; CI: server-checks.yml, job `voice`):
// real sign-ins, the real API, the real page — everything that one SQL transaction (supabase/tests/your_voice.sql) cannot show.
//   1. two system admins, a voice:edit user and a comment reader sign in; the reader's key is made by the browser's own code;
//   2. a real round of today and a test round; the API refuses every table and every function that is not the caller's;
//   3. twelve submissions with ONE card at the same moment → exactly one is stored; then the other cards, all at once;
//   4. what the database itself remembers says nothing: every row of the round carries the same transaction, and the rows do
//      not lie in the order they were sent;
//   5. the comments: encrypted by the page's code, opened by the reader's key and by the recovery code only; never in a body;
//   6. no container log holds a code, an answer or a comment — also after refused, malformed, failing and timed-out calls;
//   7. the test round is deleted and leaves nothing; the real round is as it was;
//   7b. the participation of an open round (1 Jan 2027): the system admin alone, many presses at once, never a branch's number, and
//      an evaluation never waits for it;
//   8. with --site <dist>: the built page in Chrome against this API (the CSP, CORS, no cookie, no storage, no other host).
// LOCAL ONLY: any URL that is not localhost is refused (CLAUDE.md §11 «Test targets»). Invented data; codes are never printed.
//   API_URL ANON_KEY SERVICE_ROLE_KEY (supabase status -o env) [DB_URL] node scripts/your-voice-local.mjs [--site dist]
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createReaderKey, openComment, openReaderKey, cleanCode, rewrapReaderKey, sealComment } from '../src/lib/voice-crypto.ts';

const DB_URL = process.env.DB_URL || 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const API = (process.env.API_URL || 'http://127.0.0.1:54321').replace(/\/$/, '');
const ANON = process.env.ANON_KEY;
const SERVICE = process.env.SERVICE_ROLE_KEY;
for (const u of [DB_URL, API]) if (!['127.0.0.1', 'localhost', '::1'].includes(new URL(u).hostname)) {
  console.error(`your-voice-local: refused — ${new URL(u).hostname} is not local`);
  process.exit(2);
}
if (!ANON || !SERVICE) {
  console.error('your-voice-local: ANON_KEY and SERVICE_ROLE_KEY are needed (supabase status -o env)');
  process.exit(2);
}
let n = 0;
const fails = [];
const check = (ok, msg, detail = '') => {
  n++;
  console.log(`${ok ? '✓' : '✗'} ${msg}${!ok && detail ? ` — ${String(detail).slice(0, 300)}` : ''}`);
  if (!ok) fails.push(msg);
};
const sql = (q) => {
  const r = spawnSync('psql', [DB_URL, '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', q], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`psql: ${String(r.stderr).slice(0, 400)}`);
  return r.stdout.trim();
};
const rpc = async (fn, body, token = ANON, extra = {}) => {
  const r = await fetch(`${API}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': /^voice_(open|submit)$/.test(fn) ? 'text/plain' : 'application/json', ...(token === ANON ? {} : { Authorization: `Bearer ${token}` }), ...extra }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  const text = await r.text();
  let j = null;
  try { j = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, j, text };
};

// ── 1. people ──
const people = {};
for (const [key, role] of [['admin', 'admin'], ['edit', 'management'], ['reader', 'sales'], ['other', 'admin']]) {
  const email = `voice-${key}-${randomUUID().slice(0, 8)}@qa.invalid`;
  const password = `Qa-${randomUUID()}`;
  const made = await fetch(`${API}/auth/v1/admin/users`, { method: 'POST', headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, email_confirm: true }) }).then((r) => r.json());
  sql(`insert into public.staff (user_id, full_name, role, branch, active) values ('${made.id}', 'QA ${key}', '${role}', null, true)`);
  const s = await fetch(`${API}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) }).then((r) => r.json());
  if (!s.access_token) throw new Error(`sign-in of ${key} failed: ${JSON.stringify(s).slice(0, 200)}`);
  const sid = JSON.parse(Buffer.from(s.access_token.split('.')[1], 'base64url')).session_id;
  sql(`insert into internal.verified_sessions (session_id, user_id, method) values ('${sid}', '${made.id}', 'code') on conflict do nothing`);
  people[key] = { id: made.id, token: s.access_token };
}
sql(`update public.staff_permissions set level = 'edit' where section = 'voice' and user_id = '${people.edit.id}'; insert into public.staff_permissions (user_id, section, level) values ('${people.edit.id}', 'voice', 'edit') on conflict do nothing`);
const as = (who) => (fn, body = {}) => rpc(fn, body, people[who].token);
const [admin, edit, reader, other] = ['admin', 'edit', 'reader', 'other'].map(as);

check((await admin('voice_setup')).j?.system_admin === true, 'the system admin reaches the set-up through the API');
check((await reader('voice_rounds')).status === 403, 'without `voice` the rounds are refused (403)');
await admin('voice_reader_save', { p_user: people.reader.id, p_title: { ar: 'مالك المنشأة', en: 'the hotel owner' } });
await admin('voice_reader_save', { p_user: people.other.id, p_title: { ar: 'قارئ ثانٍ', en: 'Second reader' } });
const PASS = 'عبارة مرور للتجربة 2027';
const key = await createReaderKey(PASS);
check((await reader('voice_key_create', { p_public_key: key.public_key, p_wrapped_pass: key.wrapped_pass, p_wrapped_recovery: key.wrapped_recovery })).j?.ok === true, 'the reader’s key, made by the page’s own code, passes the database’s shape check');
for (const branch of ['airport-road', 'shafa-road']) {
  await edit('voice_target_save', { p_id: null, p_kind: 'supervisor', p_branch: branch, p_names: { ar: 'مشرف تجريبي', en: 'Test supervisor' } });
  await edit('voice_colleagues_set', { p_branch: branch, p_names: ['سالم التجريبي', 'ليلى المثال'] });
}
await edit('voice_contact_set', { p_contact: { ar: 'جهة تجريبية', en: 'Test contact' } });

// ── 2. the rounds ──
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());
const round = async (who, test, counts) => {
  const r = await who('voice_round_save', { p_id: null, p_date: today, p_type: 'full', p_test: test });
  const id = r.j?.round?.id;
  const c = await who('voice_cards_issue', { p_round: id, p_counts: counts });
  const armed = await who('voice_round_arm', { p_round: id });
  if (armed.j?.round?.state !== 'running') throw new Error(`round not running: ${armed.text.slice(0, 200)}`);
  return { id, cards: c.j.cards.flatMap((b) => b.codes.map((code) => ({ code, branch: b.branch }))) };
};
const real = await round(edit, false, { 'airport-road': 24, 'shafa-road': 12 });
check(real.cards.length === 36, 'a real round of today: 36 cards issued, armed, running');
for (const t of ['voice_answers', 'voice_cards', 'voice_inbox', 'voice_rounds']) {
  const seen = [];
  for (const [token, extra] of [[ANON, {}], [people.admin.token, {}], [SERVICE, {}], [people.admin.token, { 'Accept-Profile': 'internal' }], [SERVICE, { 'Accept-Profile': 'internal' }]]) {
    const r = await fetch(`${API}/rest/v1/${t}?select=*`, { headers: { apikey: token === SERVICE ? SERVICE : ANON, Authorization: `Bearer ${token}`, ...extra } });
    seen.push(r.status);
  }
  check(seen.every((s) => s >= 400), `${t}: no key of the API reads it`, seen.join(' '));
}
check((await rpc('voice_rounds', {})).status >= 400 && (await rpc('voice_comments_read', { p_round: real.id })).status >= 400, 'anon calls no dashboard function');
const g = await fetch(`${API}/rest/v1/rpc/voice_open?p_code=${real.cards[0].code.slice(0, 3)}`, { headers: { apikey: ANON } });
check(g.status >= 400 || (await g.json()).state === 'error', 'the card functions do not answer a GET');

const opened = (await rpc('voice_open', { p_code: real.cards[0].code })).j;
check(opened?.state === 'ok' && opened.readers.length === 1 && opened.readers[0].public_key === key.public_key, 'an open card carries the frozen reader and the public key; the reader without a key is left out');

// ── 3. submissions ──
const marks = []; // everything that must never be in a log
const secretText = () => `سر-${randomBytes(9).toString('hex')}`;
async function submission(card, i) {
  const comment = secretText();
  marks.push(comment, card.code, card.code.replace(/(.{4})(?=.)/g, '$1-'));
  const answers = [
    { t: `workplace:${card.branch}`, q: 'work_load', v: String((i % 5) + 1) }, { t: `hotel:${card.branch}`, q: 'hotel_clean', v: String((i % 5) + 1) },
    { t: `hotel:${card.branch}`, q: 'clean_where', v: ['rooms', 'bathrooms', 'corridors'][i % 3] }, { t: 'management', q: 'mgmt_fair', v: String((i % 5) + 1) },
  ];
  const sealed = await sealComment(comment, opened.round, opened.readers);
  const body = JSON.stringify({ p_code: card.code, p_answers: answers, p_comments: [{ t: 'general', q: 'say_change', c: sealed }] });
  return { card, comment, body };
}
const first = await submission(real.cards[0], 0);
const twelve = await Promise.all(Array.from({ length: 12 }, () => rpc('voice_submit', first.body)));
const states = twelve.map((r) => r.j?.state);
check(states.filter((s) => s === 'ok').length === 1 && states.filter((s) => s === 'used').length === 11, 'twelve submissions with one card at the same moment: one stored, eleven «used»', states.join(' '));
check(sql(`select count(*) || ' ' || (select count(*) from internal.voice_inbox) from internal.voice_answers where round_id = '${real.id}'`) === '4 1', 'stored once: 4 answers, 1 comment');

const rest = await Promise.all(real.cards.slice(1, 31).map((c, i) => submission(c, i + 1)));
const all = await Promise.all(rest.map((s) => rpc('voice_submit', s.body)));
check(all.every((r) => r.j?.state === 'ok'), 'thirty cards at the same moment: all stored', all.map((r) => r.j?.state ?? r.status).join(' '));
check(sql(`select count(*) from internal.voice_answers where round_id = '${real.id}'`) === '124' && sql(`select count(*) from internal.voice_inbox where round_id = '${real.id}'`) === '31' && sql(`select count(*) from internal.voice_cards where round_id = '${real.id}' and used`) === '31', 'and nothing lost or doubled: 124 answers, 31 comments, 31 cards used');

// nobody can ask whether a card has been used without spending it (24 and 32 are cards of the same branch, the second unused)
{
  const [a, b] = await Promise.all([24, 32].map((i) => rpc('voice_open', { p_code: real.cards[i].code })));
  check(a.j?.state === 'ok' && a.text === b.text, 'opening a used card and an unused one: the same answer, letter for letter');
  const [c, d] = await Promise.all([24, 32].map((i) => rpc('voice_submit', { p_code: real.cards[i].code, p_answers: [{ t: 'management', q: 'mgmt_fair', v: '9' }], p_comments: [] })));
  check(c.text === d.text && c.j?.state === 'invalid', 'and the same to a submission that is not whole', `${c.text} ${d.text}`);
}

// ── 4. what the database remembers by itself ──
for (const t of ['voice_answers', 'voice_inbox', 'voice_cards']) check(sql(`select count(distinct xmin::text) from internal.${t} where round_id = '${real.id}'`) === '1', `${t}: every row of the round was written by the same transaction (xmin)`);
{
  // one more submission with an answer nobody else gave: where do its rows lie?
  const c = real.cards[31];
  const last = [['work_opinion', 1], ['work_tools', 2], ['work_respect', 3], ['work_clear', 4], ['work_told', 5], ['work_rota', 1], ['work_break', 2], ['work_valued', 3]].map(([q, v]) => ({ t: `workplace:${c.branch}`, q, v: String(v) }));
  check((await rpc('voice_submit', { p_code: c.code, p_answers: last, p_comments: [] })).j?.state === 'ok', 'a card with answers of its own');
  marks.push(c.code);
  // the lock of the last card used, or of a card tried again, must not stay on its row
  const xmax = () => sql(`select count(distinct xmax::text) from internal.voice_cards where round_id = '${real.id}'`);
  const after = xmax();
  check((await rpc('voice_submit', { p_code: c.code, p_answers: last, p_comments: [] })).j?.state === 'used', 'the same card again: «used»');
  check(after === '1' && xmax() === '1', 'no card carries a mark of its own (xmax), after a submission and after a refused one', `${after} ${xmax()}`);
  const pos = sql(`select string_agg(p::text, ',') from (select row_number() over (order by ctid) as p, question from internal.voice_answers where round_id = '${real.id}') x where question in ('work_opinion','work_tools','work_respect','work_clear','work_told','work_rota','work_break','work_valued')`).split(',').map(Number);
  // 8 of 132 rows: a run of neighbours would be this submission; at random the chance of all 8 within 16 places is < 1e-6
  check(pos.length === 8 && Math.max(...pos) - Math.min(...pos) > 16, 'the rows of one submission do not lie together', pos.join(' '));
}

// ── 5. the comments ──
const box = JSON.parse(sql(`select json_agg(body) from internal.voice_inbox where round_id = '${real.id}'`));
const priv = await openReaderKey(key.wrapped_pass, PASS);
const plain = await Promise.all(box.map((b) => openComment(b, real.id, opened.readers[0].id, priv)));
check([...plain].sort().join('|') === [first, ...rest].map((s) => s.comment).sort().join('|'), 'the reader’s passphrase opens all 31 comments, letter for letter');
const viaCode = await openReaderKey(key.wrapped_recovery, cleanCode(key.recovery));
check((await openComment(box[0], real.id, opened.readers[0].id, viaCode)) === plain[0], 'the recovery code opens them too');
const no = async (f) => f().then(() => false, () => true);
check(await no(() => openReaderKey(key.wrapped_pass, `${PASS} `)), 'a wrong passphrase opens nothing');
const stranger = await createReaderKey('another passphrase');
const strangerKey = await openReaderKey(stranger.wrapped_pass, 'another passphrase');
check(await no(() => openComment(box[0], real.id, opened.readers[0].id, strangerKey)), 'another key opens nothing');
check(await no(() => openComment(box[0], randomUUID(), opened.readers[0].id, priv)), 'a comment of one round does not open as another round’s');
const moved = await rewrapReaderKey(key.wrapped_pass, PASS, 'new passphrase 1');
check((await reader('voice_key_rewrap', { p_wrapped_pass: moved })).j?.ok === true && (await openComment(box[0], real.id, opened.readers[0].id, await openReaderKey(moved, 'new passphrase 1'))) === plain[0], 'a changed passphrase opens the same comments');
check(new Set(box.map((b) => b.ct.length)).size === 1 && new Set(box.map((b) => b.keys[0].epk)).size === box.length, 'every ciphertext has the same length and its own ephemeral key');
check([first, ...rest].every((s) => !s.body.includes(s.comment)), 'no request body holds a comment in plain text');
for (const [who, call] of [['the reader', reader], ['the system admin', admin], ['another admin', other], ['voice: edit', edit]]) check((await call('voice_comments_read', { p_round: real.id })).status === 403, `${who} reads no comment before the round is closed`);
check((await admin('voice_rounds')).j.rounds.every((r) => r.used === null), 'and nobody sees a number of used cards while it is open');

// ── 6. the logs ──
const odd = `odd-${randomBytes(8).toString('hex')}`;
marks.push(odd, real.cards[33].code, real.cards[34].code);
await rpc('voice_submit', { p_code: real.cards[33].code, p_answers: [{ t: odd, q: odd, v: odd }], p_comments: [] });
await rpc('voice_submit', { p_code: real.cards[33].code, p_answers: odd, p_comments: [] });
await rpc('voice_submit', { p_code: real.cards[33].code, p_answers: [{ t: 'management', q: 'mgmt_fair', v: `${odd}\u0000` }], p_comments: [] });
await rpc('voice_submit', `{"p_code": "${real.cards[33].code}", "p_answers": [${odd}`);
await rpc('voice_submit', { p_code: real.cards[33].code, p_answers: [], p_extra: odd });
await rpc('voice_open', { p_code: `${odd}${'x'.repeat(3000)}` });
await rpc('voice_open', { p_code: `${real.cards[33].code}\u0000` });
await rpc('voice_submit', { p_code: real.cards[33].code, p_answers: [{ t: odd, q: odd, v: `${odd}\u0000` }] }, ANON, { 'Content-Type': 'application/json' });
// a failure in the middle, and a call that runs out of time while another holds the round
sql(`alter table internal.voice_answers add constraint qa_break check (value <> '5') not valid`);
const broken = await rpc('voice_submit', { p_code: real.cards[34].code, p_answers: [{ t: 'management', q: 'mgmt_fair', v: '5' }], p_comments: [] });
sql('alter table internal.voice_answers drop constraint qa_break');
check(broken.j?.state === 'error' && sql(`select count(*) from internal.voice_cards where round_id = '${real.id}' and used`) === '32', 'a database error in the middle: a general answer, nothing stored, the card still good', broken.text);
const holder = spawn('psql', [DB_URL, '-X', '-q', '-c', `select pg_advisory_lock(hashtextextended('voice:${real.id}', 0)), pg_sleep(12)`]);
await new Promise((r) => setTimeout(r, 1500));
const slow = await rpc('voice_submit', { p_code: real.cards[34].code, p_answers: [{ t: 'management', q: 'mgmt_fair', v: '4' }], p_comments: [] });
holder.kill();
sql(`select count(pg_terminate_backend(pid)) from pg_stat_activity where query like '%pg_advisory_lock(hashtextextended(''voice:%' and pid <> pg_backend_pid()`);
check(slow.status >= 500 || slow.j?.state === 'error' || slow.j?.state === 'ok', 'a call that waits too long ends', `${slow.status}`);
check(['ok', 'used'].includes((await rpc('voice_submit', { p_code: real.cards[34].code, p_answers: [{ t: 'management', q: 'mgmt_fair', v: '4' }], p_comments: [] })).j?.state), 'and the card works on the retry');
{
  // a header that would undo a submission after its answer must not exist: asking about a card would be free
  const used = () => Number(sql(`select count(*) from internal.voice_cards where round_id = '${real.id}' and used`));
  const was = used();
  const r = await rpc('voice_submit', { p_code: real.cards[32].code, p_answers: [{ t: 'management', q: 'mgmt_fair', v: '4' }], p_comments: [] }, ANON, { Prefer: 'tx=rollback' });
  check(r.j?.state !== 'ok' || used() === was + 1, 'a submission that was answered «ok» is stored, whatever its headers ask', `${r.text} ${was} ${used()}`);
  marks.push(real.cards[32].code);
}
{
  const names = spawnSync('docker', ['ps', '--format', '{{.Names}}'], { encoding: 'utf8' }).stdout.split('\n').filter((x) => x.startsWith('supabase_'));
  let bytes = 0;
  const found = [];
  for (const c of names) {
    const r = spawnSync('docker', ['logs', c], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    const log = `${r.stdout}${r.stderr}`;
    bytes += log.length;
    for (const m of new Set(marks)) if (log.includes(m)) found.push(`${c}: a mark of ${m.length} letters`);
  }
  const files = spawnSync('docker', ['exec', names.find((x) => x.startsWith('supabase_db')) ?? '', 'sh', '-c', 'cat /var/log/postgresql/* /var/lib/postgresql/data/log/* 2>/dev/null'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).stdout ?? '';
  for (const m of new Set(marks)) if (files.includes(m)) found.push(`postgres log file: a mark of ${m.length} letters`);
  check(names.length >= 3 && bytes > 1000, `the logs of ${names.length} containers were read (${Math.round(bytes / 1024)} KB)`, names.join(' '));
  check(found.length === 0, 'no log holds a code, an answer’s mark or a comment', [...new Set(found)].join('; '));
}

// ── 8. the page itself ──
const site = process.argv.includes('--site') ? process.argv[process.argv.indexOf('--site') + 1] : null;
if (site) {
  const { chromium } = await import('playwright');
  const { serveDist } = await import('./serve-dist.mjs');
  const { resolve } = await import('node:path');
  const { url, close } = await serveDist(0, { dist: resolve(site) });
  const browser = await chromium.launch({ channel: 'chrome' });
  const ctx = await browser.newContext({ viewport: { width: 360, height: 740 } });
  const page = await ctx.newPage();
  const hosts = new Set();
  const errors = [];
  let sent = '';
  page.on('request', (r) => { hosts.add(new URL(r.url()).origin); if (r.url().includes('voice_submit')) sent = r.postData() ?? ''; });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const card = real.cards[35];
  await page.goto(`${url}/your-voice/#${card.code}`);
  check(!page.url().includes('#') && !page.url().includes(card.code), 'page: the code is gone from the address bar');
  await page.click('button[type=submit]');
  await page.waitForSelector('main[data-screen=notice]');
  await page.click('main .v-primary');
  await page.waitForSelector('main[data-screen=workplace]');
  await page.locator('[data-q=work_load] .v-opt').nth(3).click();
  for (let i = 0; i < 20 && (await page.getAttribute('main', 'data-screen')) !== 'last'; i++) await page.click('main .v-primary');
  const words = secretText();
  await page.fill('[data-q=say_change] textarea', words);
  await page.click('main .v-primary');
  await page.waitForSelector('main[data-screen=done]', { timeout: 20000 });
  check((await page.locator('h1').innerText()) === 'وصل تقييمك', 'page: a real card, answered and sent from the built page to the real API');
  check(!sent.includes(words) && sent.includes('"ct"'), 'page: the comment left the phone encrypted');
  const mine = JSON.parse(sql(`select json_agg(body) from internal.voice_inbox where round_id = '${real.id}'`));
  const texts = await Promise.all(mine.map((b) => openComment(b, real.id, opened.readers[0].id, priv)));
  check(texts.includes(words), 'page: and the reader’s key opens it');
  check((await ctx.cookies()).length === 0 && (await page.evaluate(() => localStorage.length + sessionStorage.length)) === 0, 'page: no cookie, no storage');
  const allowed = new Set([new URL(url).origin, new URL(API).origin]);
  check([...hosts].every((h) => allowed.has(h)), 'page: it talks to the site and the database’s address only', [...hosts].join(' '));
  check(errors.length === 0, 'page: no error in the console (the content policy lets everything needed through)', errors.join(' | '));
  await browser.close();
  await close();
}

// ── 7b. the participation of an open round (Ahmed, 1 Jan 2027): the system admin alone, at most once an hour ──
{
  const look = (who) => who('voice_participation', { p_round: real.id });
  const refused = await Promise.all([look(edit), look(reader), rpc('voice_participation', { p_round: real.id }), rpc('voice_participation', { p_round: real.id }, SERVICE, { apikey: SERVICE })]);
  check(refused.every((r) => r.status >= 400 && !/used|total/.test(r.text)), 'voice: edit, a comment reader, anon and the service role get no participation', refused.map((r) => `${r.status} ${r.text}`).join(' | '));
  const g2 = await fetch(`${API}/rest/v1/rpc/voice_participation?p_round=${real.id}`, { headers: { apikey: ANON, Authorization: `Bearer ${people.admin.token}` } });
  check(g2.status >= 400, 'nor anybody over GET', g2.status);
  const marksOf = () => sql(`select count(distinct xmax::text) || ' ' || count(distinct xmin::text) from internal.voice_cards where round_id = '${real.id}'`);
  const was = marksOf();
  const both = await Promise.all(Array.from({ length: 12 }, (_, i) => look(i % 2 ? other : admin)));
  const used = Number(sql(`select count(*) from internal.voice_cards where round_id = '${real.id}' and used`));
  check(both.every((r) => r.status === 200 && r.text === both[0].text) && both[0].j.used === used && both[0].j.total === 36, 'twelve presses at the same moment: one number, the right one', [...new Set(both.map((r) => r.text))].join(' | '));
  check(sql(`select count(*) from internal.voice_participation where round_id = '${real.id}'`) === '1' && marksOf() === was, 'one saved row, and no card carries a mark of being counted', `${was} ${marksOf()}`);
  const exact = JSON.parse(sql(`select json_object_agg(branch, n) from (select branch, count(*) filter (where used) as n from internal.voice_cards where round_id = '${real.id}' group by branch) x`));
  check(Object.entries(exact).every(([k, n]) => both[0].j.five_or_more[k] === n >= 5) && Object.values(both[0].j.five_or_more).every((v) => typeof v === 'boolean') && Object.keys(both[0].j).sort().join() === 'few,five_or_more,taken_at,total,used', 'per branch only under five or not', both[0].text);
  check((await look(admin)).text === both[0].text && (await admin('voice_rounds')).j.rounds.every((r) => r.used === null), 'the same number again, and none in the list');
  // somebody holds the participation's lock: an evaluation is stored all the same
  const held = spawn('psql', [DB_URL, '-X', '-q', '-c', `select pg_advisory_lock(hashtextextended('voice-participation:${real.id}', 0)), pg_sleep(8)`]);
  await new Promise((r) => setTimeout(r, 1500));
  const spare = await round(admin, true, { 'airport-road': 1, 'shafa-road': 1 });
  const t0 = performance.now();
  const quick = await rpc('voice_submit', { p_code: real.cards[33].code, p_answers: [{ t: 'management', q: 'mgmt_fair', v: '9' }], p_comments: [] });
  const sent = await rpc('voice_submit', { p_code: spare.cards[0].code, p_answers: [{ t: 'management', q: 'mgmt_fair', v: '3' }], p_comments: [] });
  check(quick.j?.state === 'invalid' && sent.j?.state === 'ok' && performance.now() - t0 < 3000, 'an evaluation does not wait for a press', `${quick.text} ${sent.text}`);
  held.kill();
  sql(`select count(pg_terminate_backend(pid)) from pg_stat_activity where query like '%pg_advisory_lock(hashtextextended(''voice-participation:%' and pid <> pg_backend_pid()`);
  check((await admin('voice_round_delete', { p_round: spare.id })).j?.ok === true, 'the test round of this step is deleted');
}

// ── 7. the test round ──
const fingerprint = () => sql(`select md5(string_agg(x, ',' order by x)) from (select 'a' || id::text || target || question || value as x from internal.voice_answers where round_id = '${real.id}' union all select 'c' || encode(hash, 'hex') || used from internal.voice_cards where round_id = '${real.id}' union all select 'i' || id::text || md5(body::text) from internal.voice_inbox where round_id = '${real.id}') t`);
const before = fingerprint();
check((await edit('voice_round_save', { p_id: null, p_date: today, p_type: 'short', p_test: true })).status === 403, 'voice: edit makes no test round');
const test = await round(admin, true, { 'airport-road': 2, 'shafa-road': 1 });
check((await rpc('voice_open', { p_code: test.cards[0].code })).j?.test === true, 'a test round beside the real one says so');
check((await rpc('voice_submit', { p_code: test.cards[0].code, p_answers: [{ t: 'management', q: 'mgmt_fair', v: '3' }] })).j?.state === 'ok', 'and takes a submission');
check((await edit('voice_round_delete', { p_round: test.id })).status === 403, 'voice: edit does not delete it');
check((await admin('voice_round_delete', { p_round: test.id })).j?.ok === true, 'the system admin deletes it while it is open');
check(sql(`select (select count(*) from internal.voice_rounds where is_test) + (select count(*) from internal.voice_cards where round_id = '${test.id}') + (select count(*) from internal.voice_answers where round_id = '${test.id}') + (select count(*) from internal.voice_inbox where round_id = '${test.id}')`) === '0', 'nothing of it is left');
check(fingerprint() === before, 'the real round is byte for byte as it was');
check((await rpc('voice_open', { p_code: test.cards[1].code })).j?.state === 'wrong', 'its cards are unknown now');
check((await admin('voice_round_delete', { p_round: real.id })).status >= 400, 'a real round that has started is not deleted');

// ── 9. the last submission of a big round writes every row of it again: 4,000 answers and 200 comments stand for 50 full evaluations ──
sql(`insert into internal.voice_answers (round_id, target, question, value) select '${real.id}', 'management', 'mgmt_fair', '3' from generate_series(1, 4000);
     insert into internal.voice_inbox (round_id, target, question, body) select '${real.id}', target, question, body from internal.voice_inbox, generate_series(1, 7) where round_id = '${real.id}' limit 200`);
{
  const t0 = performance.now();
  const r = await rpc('voice_submit', { p_code: real.cards[33].code, p_answers: [{ t: 'management', q: 'mgmt_fair', v: '4' }], p_comments: [] });
  const ms = Math.round(performance.now() - t0);
  check(r.j?.state === 'ok' && ms < 1500, `the last submission of a full round takes ${ms} ms (under 1,500)`, r.text);
}

console.log(fails.length ? `\n✗ your-voice-local: ${fails.length} of ${n} failed` : `\n✓ your-voice-local: ${n} checks passed`);
process.exit(fails.length ? 1 : 0);
