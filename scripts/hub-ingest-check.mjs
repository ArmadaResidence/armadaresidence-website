// Guest Hub — a guest message is never lost to a collision (Ahmed, 24 Dec 2026 — DECISIONS.md 2026-12-24), offline (FAST_CHECKS):
//   1. the store is tried again after a deadlock, a busy or unreachable database — never after a refusal (4xx); four tries;
//   2. never twice: the database keeps one row per provider id; a retry that answers «duplicate» goes on with the first try's row
//      only when that try may have been saved (an answer that never came), never after a deadlock (it was rolled back);
//   3. every try failed → one alert for the system admin and one email: the channel, the branch and the time — no guest word,
//      name or number, the provider's id only as a hash;
//   4. the wiring of both receivers, the migration, the dashboard.
//   node scripts/hub-ingest-check.mjs
import { readFileSync } from 'node:fs';
import { INGEST_WAITS_MS, canRetry, lostCode, mayHaveSaved, reportLost, storeGuestMessage, withRetry } from '../supabase/functions/_shared/hub/ingest.ts';
import { hubIngestFailedMail } from '../supabase/functions/booking-request/email.ts';
import { CONTENT } from './hub-fixtures-lib.mjs';

let n = 0;
const fails = [];
const check = (ok, msg) => {
  n++;
  if (!ok) fails.push(msg);
};
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const DEAD = { ok: false, status: 500, message: 'deadlock detected' };
const waits = [];
const wait = async (ms) => void waits.push(ms);

/** a database that keeps one row per provider id; `plan` = what each store call meets: 'dead' (rolled back), 'lost' (saved, the
 *  answer never came), 'down' (not saved, no answer), 'no' (refused), else stored */
function db(plan) {
  const rows = new Map();
  const calls = [];
  const alerts = [];
  const call = async (name, args) => {
    calls.push(name);
    if (name === 'hub_ingest_found') {
      const id = rows.get(args.p_provider_id);
      return { ok: true, data: id ? { stored: true, conversation_id: 'c1', message_id: id, unit: 'airport-road', media_wanted: false } : null };
    }
    if (name === 'hub_ingest_failed') {
      alerts.push(args.p);
      return { ok: true, data: { created: true, branch: 'airport-road', at: args.p.sent_at, recipients: ['admin@example.com'] } };
    }
    const step = plan.shift();
    const key = args.p.provider_id;
    if (step === 'dead') return DEAD;
    if (step === 'down') return { ok: false, status: 0, message: 'TypeError: fetch failed' };
    if (step === 'no') return { ok: false, status: 400, message: 'invalid input' };
    if (rows.has(key)) return { ok: true, data: { stored: false, reason: 'duplicate' } };
    rows.set(key, `m${rows.size + 1}`);
    if (step === 'lost') return { ok: false, status: 504, message: 'upstream request timeout' };
    return { ok: true, data: { stored: true, conversation_id: 'c1', message_id: rows.get(key), unit: 'airport-road', media_wanted: false } };
  };
  return { call, rows, calls, alerts };
}
const store = (d, id = 'w1') => storeGuestMessage(d.call, 'hub_ingest_inbound', { provider_id: id }, { kind: 'whatsapp', channel: '+15550100', id }, wait);

// ── 1. when it is tried again ──
{
  const ok = db([]);
  const a = await store(ok);
  check(a.attempts === 1 && a.r.ok && a.r.data.stored && ok.calls.length === 1, '1 a normal message: one call');
  const d = db(['dead']);
  const b = await store(d);
  check(b.attempts === 2 && b.r.ok && b.r.data.stored && d.rows.size === 1 && waits.at(-1) === INGEST_WAITS_MS[0], `1 a collision → stored on the second try (${JSON.stringify(b)})`);
  const e = await store(db(['dead', 'down', 'dead']));
  check(e.attempts === 4 && e.r.ok && e.r.data.stored, '1 three collisions → stored on the fourth');
  const f = db(['dead', 'dead', 'dead', 'dead', 'dead']);
  const g = await store(f);
  check(g.attempts === 4 && !g.r.ok && f.rows.size === 0, '1 four tries at most');
  const h = db(['no']);
  const i = await store(h);
  check(i.attempts === 1 && !i.r.ok && h.calls.length === 1, '1 a refused value is never repeated');
  check(INGEST_WAITS_MS.length === 3 && INGEST_WAITS_MS.reduce((x, y) => x + y, 0) < 5000, '1 under five seconds in all');
  check(canRetry(500) && canRetry(503) && canRetry(429) && canRetry(0) && canRetry(400, 'deadlock detected') && !canRetry(400) && !canRetry(401) && !canRetry(404) && !canRetry(409), '1 what is worth another try');
}
// ── 2. never twice ──
{
  const d = db(['lost']);
  const a = await store(d);
  check(a.r.ok && a.r.data.stored && a.r.data.message_id === 'm1' && d.rows.size === 1 && d.calls.at(-1) === 'hub_ingest_found', `2 the answer lost after it was saved → one row, and the turn goes on with it (${JSON.stringify(a)})`);
  const e = db(['dead']);
  e.rows.set('w1', 'm9');
  const b = await store(e);
  check(b.r.ok && b.r.data.reason === 'duplicate' && !e.calls.includes('hub_ingest_found'), '2 a second delivery after a collision stays a duplicate (the other delivery queued it)');
  const f = db([]);
  await store(f);
  const c = await store(f);
  check(c.r.data.reason === 'duplicate' && f.rows.size === 1, '2 the provider sends it again → one row');
  check(!mayHaveSaved(500, 'deadlock detected') && !mayHaveSaved(500, 'canceling statement due to statement timeout') && mayHaveSaved(0, 'fetch failed') && mayHaveSaved(504, 'upstream'), '2 a rolled-back try was never saved');
  const q = await withRetry(async () => DEAD, 'hub_turn_queue', {}, wait);
  check(q.attempts === 4 && !q.unsure, '2 the turn\'s queueing is tried again too');
}
// ── 3. every try failed ──
{
  const d = db([]);
  const a = await reportLost(d.call, { kind: 'whatsapp', channel: '+15550100', id: 'wamid.ABC', sent_at: '2026-12-24T05:26:00Z', attempts: 4, status: 500, message: 'deadlock detected' }, wait);
  check(a?.recipients.length === 1 && d.alerts.length === 1 && d.alerts[0].code === 'deadlock' && !('body' in d.alerts[0]) && !('phone' in d.alerts[0]) && !('name' in d.alerts[0]), `3 the alert: codes only (${JSON.stringify(d.alerts[0])})`);
  check((await reportLost(async () => DEAD, { kind: 'whatsapp', channel: 'x', id: 'y', sent_at: null, attempts: 4, status: 500, message: '' }, wait)) === null, '3 the alert itself fails → the caller logs it');
  check(lostCode(0) === 'unreachable' && lostCode(503) === 'http_503' && lostCode(500, 'canceling statement due to statement timeout') === 'timeout', '3 the codes');
  const M = CONTENT.staff_email.ar.hub_ingest_failed;
  const w = hubIngestFailedMail(CONTENT, { channel: 'whatsapp', branch: 'airport-road', at: '2026-12-24T05:26:00Z' });
  check(w.subject === 'رسالة ضيف لم تُسجَّل — واتساب — طريق المطار — AR-HUB-20261224', `3 the subject (${w.subject})`);
  check(w.text.includes('وصلت رسالة ضيف على واتساب طريق المطار يوم 24 ديسمبر 2026 الساعة 08:26، ولم تُسجَّل في «المحادثات» بعد عدة محاولات، فلم يرد عليها المساعد ولا تظهر للفريق.') && !/[٠-٩]/.test(w.text), `3 the approved sentence, word for word (Ahmed, 24 Dec 2026) — ${w.text.slice(0, 220)}`);
  check(w.text.includes('24 ديسمبر 2026') && w.text.includes('08:26') && w.text.includes(M.action_phone) && w.html.includes('/assistant') && !/\{|undefined|null/.test(w.text), `3 the email: the branch, the date and the time (${w.text.slice(0, 200)})`);
  const s = hubIngestFailedMail(CONTENT, { channel: 'instagram', branch: null, at: '2026-12-24T05:26:00Z', comment: true });
  check(s.text.startsWith('وصل تعليق على انستجرام يوم 24 ديسمبر 2026 الساعة 08:26، ولم يُسجَّل في «المحادثات» بعد عدة محاولات، فلم يرد عليه المساعد ولا يظهر للفريق.\nراجعه من:\nMeta Business Suite\n'), `3 a comment, the approved lines word for word (Ahmed, 24 Dec 2026) — ${s.text.slice(0, 220)}`);
  for (const [channel, name] of [['instagram', 'انستجرام'], ['messenger', 'ماسنجر']]) {
    const g = hubIngestFailedMail(CONTENT, { channel, branch: null, at: '2026-12-24T05:26:00Z' });
    check(g.text.startsWith(`وصلت رسالة ضيف على ${name} يوم 24 ديسمبر 2026 الساعة 08:26، ولم تُسجَّل في «المحادثات» بعد عدة محاولات، فلم يرد عليها المساعد ولا تظهر للفريق.\nراجعها من:\nMeta Business Suite\n`), `3 a ${channel} message, the approved lines word for word — ${g.text.slice(0, 220)}`);
    check(g.subject === `رسالة ضيف لم تُسجَّل — ${name} — AR-HUB-20261224`, `3 the subject keeps its token at the end (${g.subject})`);
  }
  check(s.text.includes('تعليق على انستجرام') && s.text.includes(M.action_comment) && !/\{|undefined/.test(s.subject + s.text), `3 a comment (${s.text.slice(0, 160)})`);
  const copy = read('docs/guest-hub/copy.md');
  for (const k of ['subject', 'lead', 'lead_comment', 'action_phone', 'action_social', 'action_comment', 'social_tool', 'more', 'button']) check(copy.includes(M[k]), `3 copy.md §7 = ui.json (${k})`);
}
// ── 3b. a message YCloud delivers again (27 Dec 2026 — DECISIONS.md «The database stall») ──
{
  const G = await import('../supabase/functions/_shared/hub/ingest.ts');
  let tries = 0;
  const down = async () => { tries++; return { ok: false, status: 504, message: 'upstream timeout' }; };
  await G.storeGuestMessage(down, 'hub_ingest_inbound', {}, { kind: 'whatsapp', channel: 'x', id: 'y' }, async () => {});
  check(tries === 4, `3b four tries while YCloud waits (${tries})`);
  tries = 0;
  await G.storeGuestMessage(down, 'hub_ingest_inbound', {}, { kind: 'whatsapp', channel: 'x', id: 'y' }, async () => {}, () => true);
  check(tries === 1, `3b YCloud already answered 503 → no further try of its load (${tries})`);
  const at = Date.parse('2026-12-27T02:00:00Z');
  const sent = '2026-12-27T02:00:00Z';
  check(!G.isLost(504, '', sent, at + 10_000) && !G.isLost(500, 'deadlock detected', sent, at + 45_000), '3b the first deliveries fail → nobody is told yet, another delivery follows');
  check(G.isLost(504, '', sent, at + 6 * 60_000) && G.isLost(400, 'refused', sent, at + 1_000) && G.isLost(504, '', null, at), '3b still not stored after 5 minutes, refused, or of an unknown time → the admins are told (once per message)');
}
// ── 4. the wiring ──
{
  const W = read('supabase/functions/wa-automation/index.ts');
  const S = read('supabase/functions/social-inbound/index.ts');
  check(/storeGuestMessage<[^(]+>\(rpc, 'hub_ingest_inbound'/.test(W) && /withRetry<[^(]+>\(rpc, 'hub_ingest_echo'/.test(W) && /withRetry<[^(]+>\(rpc, 'hub_turn_queue'/.test(W), '4 WhatsApp: the message, the phone\'s reply and the turn');
  check(/storeGuestMessage<J>\(rpc, 'hub_ingest_social'/.test(S) && /withRetry<J>\(rpc, 'hub_ingest_social_echo'/.test(S) && /withRetry<J>\(rpc, 'hub_comment_ingest'/.test(S) && /withRetry<J>\(rpc, 'hub_turn_queue'/.test(S), '4 Instagram and Messenger: the message, the echo, the comment and the turn');
  for (const [f, x, c] of [['wa-automation', W, 1], ['social-inbound', S, 2]]) {
    check((x.match(/await alertLost\(\{/g) ?? []).length === c && /!x\.test\) await sendAdminMail\(a\.recipients, hubIngestFailedMail/.test(x), `4 ${f}: the system admin told, never for a test`);
    check(!/rpc<[^(]+>\('hub_ingest_(inbound|social|echo|social_echo)'/.test(x), `4 ${f}: no store left without a retry`);
  }
  const M = read('supabase/migrations/20261224600000_guest_hub_ingest_guard.sql');
  check(M.includes("md5(coalesce(p ->> 'provider_id'") && !/'(phone|body|text|name|profile_name)'/.test(M) && !/\+?9665\d{8}/.test(M), '4 the migration: no phone, name or text; the provider id hashed');
  check(M.includes("'^(deadlock|timeout|unreachable|http_[0-9]{3})$'") && [[0, ''], [503, ''], [500, 'deadlock detected'], [500, 'canceling statement due to statement timeout']].every(([s, m]) => /^(deadlock|timeout|unreachable|http_[0-9]{3})$/.test(lostCode(s, m))), '4 only known error codes are kept — never a free text');
  check((M.match(/revoke all on function/g) ?? []).length === 3 && /hub_alert_ack\(uuid\) from public, anon/.test(M) && M.includes('internal.is_system_admin()'), '4 the grants');
  check([...M.matchAll(/^\s*(update|delete from) public\.[\s\S]*?;/gm)].every((x) => /\bwhere\b/i.test(x[0])), '4 every UPDATE has a WHERE');
  check(!/hub_set_mode|social_mode|hub_licence|assistant_mode/.test(M), '4 no mode, audience or licence');
  const kinds = [...(/check \(kind = any \(array\[([\s\S]*?)\]\)\)/.exec(M)?.[1] ?? '').matchAll(/'(\w+)'/g)].map((x) => x[1]);
  const before = [...(/check \(kind = any \(array\[([\s\S]*?)\]\)\)/.exec(read('supabase/migrations/20261216100000_guest_hub_ads_relaunch.sql').split('hub_alerts_kind_check').pop())?.[1] ?? '').matchAll(/'(\w+)'/g)].map((x) => x[1]);
  check(before.length > 15 && before.every((k) => kinds.includes(k)) && kinds.length === before.length + 1, `4 the alert kinds: every earlier one and ingest_failed (${before.length} → ${kinds.length})`);
  const A = read('admin/src/pages/Assistant.tsx');
  check(A.includes("a.kind === 'ingest_failed'") && /o\.system_admin && <button[^>]*data-action="alert-ack"/.test(A) && read('admin/src/lib/hub.ts').includes("ingest_failed: 'رسالة ضيف لم تُسجَّل'"), '4 the dashboard shows it; only the system admin closes it');
}

if (fails.length) {
  for (const f of fails) console.error(`✗ ${f}`);
  console.error(`hub-ingest-check: ${fails.length} of ${n} failed`);
  process.exit(1);
}
console.log(`✓ hub-ingest-check: ${n} checks`);
