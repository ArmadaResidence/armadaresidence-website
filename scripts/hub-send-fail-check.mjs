// Guest Hub — the inbox review of 30 Nov 2026 (Ahmed; DECISIONS.md 2026-11-30 «Guest Hub: silent send failures and finished
// stays»). OFFLINE and fast (FAST_CHECKS) — no network, nothing sent:
//   1. the classes of a send error (booking-request/whatsapp.ts waErrorCode / waErrorClass), checked against Meta's error
//      codes and YCloud's errors page: the «rejected» reply of 30 Nov 13:33 was YCloud's HTTP 500 → server_error, transient;
//   2. sendSession / sendTemplate on a stubbed YCloud: a transient refusal tried again with backoff (at most 3 attempts,
//      Retry-After honoured up to 10 s), a permanent one never, never after the 24-hour window closed; the detail is the
//      provider's codes only (never its text, never a phone); test mode with qaFail;
//   3. the SQL twin (internal.hub_send_error_class) = the TypeScript lists; the migration = its generator; every UPDATE /
//      DELETE has a WHERE; the backfill's guards (nothing waits, our message last, the stay ended) and its revert;
//   4. every caller of hub_send_finish passes the attempts and the detail;
//   5. the inbox: «تعذّر الإرسال», the closed-window line word for word, «إرسال وإغلاق», the filter, the banner.
//   node scripts/hub-send-fail-check.mjs
import { readFileSync } from 'node:fs';
import { waErrorClass, waErrorCode, waErrorDetail, WA_PERMANENT, WA_TRANSIENT, WA_WINDOW } from '../supabase/functions/booking-request/whatsapp.ts';
import { CLASSES, OUT_PATH, migration } from './hub-inbox-fix-migration.mjs';

let n = 0;
const fails = [];
const check = (ok, msg) => {
  n++;
  if (!ok) fails.push(msg);
};
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

// ── 1. the classes ──
const E = (status, text, code, cls) => {
  const c = waErrorCode(status, text);
  check(c === code && waErrorClass(c) === cls, `1 ${status} «${text.slice(0, 60)}» → ${code} (${cls}) — got ${c} (${waErrorClass(c)})`);
};
E(500, '{"error":{"status":500,"code":"INTERNAL_SERVER_ERROR"}}', 'server_error', 'transient');
E(502, 'Bad gateway', 'server_error', 'transient');
E(503, '{"error":{"status":503,"code":"SERVICE_UNAVAILABLE"}}', 'server_error', 'transient');
E(429, '{"error":{"status":429,"code":"TOO_MANY_REQUESTS"}}', 'rate_limited', 'transient');
E(400, '{"error":{"code":"BAD_REQUEST","whatsappApiError":{"code":131056}}}', 'rate_limited', 'transient');
E(400, '{"error":{"whatsappApiError":{"code":131000,"message":"Something went wrong"}}}', 'server_error', 'transient');
E(400, '{"error":{"whatsappApiError":{"code":131016}}}', 'server_error', 'transient');
E(400, '{"error":{"whatsappApiError":{"code":131057,"message":"Business Account is in maintenance mode"}}}', 'maintenance', 'transient');
E(400, '{"error":{"whatsappApiError":{"code":131047,"message":"Re-engagement message"}}}', 'window_closed', 'window');
E(400, '{"error":{"whatsappApiError":{"code":131026,"message":"Message undeliverable"}}}', 'recipient', 'permanent');
E(400, '{"error":{"whatsappApiError":{"code":130403}}}', 'recipient', 'permanent');
E(400, '{"error":{"whatsappApiError":{"code":131051,"message":"Unsupported message type"}}}', 'unsupported', 'permanent');
E(400, '{"error":{"code":"WHATSAPP_TEMPLATE_UNAVAILABLE","message":"Template status is PAUSED"}}', 'template_not_approved', 'permanent');
E(401, 'Unauthorized', 'auth', 'permanent');
E(400, '{"error":{"code":"PARAM_INVALID"}}', 'rejected', 'permanent');
check(waErrorClass('timeout') === 'transient' && waErrorClass('network') === 'transient', '1 a timeout and a network error are transient');
check(waErrorClass('131047') === 'window' && waErrorClass('window_closed') === 'window', '1 the closed window (131047) is never retried');
check(waErrorClass('131049') === 'permanent' && waErrorClass('132007') === 'permanent' && waErrorClass('135000') === 'permanent', '1 131049, a 132xxx and 135000 are permanent');
check(waErrorClass('what') === 'unknown' && waErrorClass(null) === 'unknown', '1 an unclassified code is unknown (not retried by itself)');
check(new Set([...WA_TRANSIENT, ...WA_WINDOW, ...WA_PERMANENT]).size === WA_TRANSIENT.length + WA_WINDOW.length + WA_PERMANENT.length, '1 no code is in two classes');
const det = waErrorDetail(500, '{"error":{"status":500,"code":"INTERNAL_SERVER_ERROR","message":"to +966500000001 failed «نص»","whatsappApiError":{"code":131000}}}');
check(det === 'http 500 · INTERNAL_SERVER_ERROR · meta 131000', `1 the detail is the codes only (${det})`);
check(!/966|نص|\+/.test(waErrorDetail(400, '{"errorMessage":"invalid phone +966500000001"}') ?? ''), '1 the detail never carries the message text or a phone');

// ── 2. the sender on a stubbed YCloud ──
globalThis.Deno = { env: { get: (k) => (k === 'YCLOUD_API_KEY' ? 'qa-key' : undefined) } };
const send = await import('../supabase/functions/booking-request/whatsapp-send.ts');
const waits = [];
send.__setSleep(async (ms) => {
  waits.push(ms);
});
const later = new Date(Date.now() + 3600_000).toISOString();
const payload = send.textPayload('+966536663030', '+15550300009', 'نعم', 'qa-ext-1');
function stub(seq) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), ext: JSON.parse(init.body).externalId });
    const step = seq[Math.min(calls.length - 1, seq.length - 1)];
    if (step === 'timeout') {
      const e = new Error('timed out');
      e.name = 'TimeoutError';
      throw e;
    }
    const [status, body, headers] = step;
    return new Response(JSON.stringify(body), { status, headers: headers ?? {} });
  };
  return calls;
}
const ok = [200, { id: 'yc-1', status: 'accepted' }];
const e500 = [500, { error: { status: 500, code: 'INTERNAL_SERVER_ERROR', message: 'temporary' } }];
{
  waits.length = 0;
  const calls = stub([e500, e500, ok]);
  const r = await send.sendSession({ payload, windowExpiresAt: later, test: false, log: null });
  check(r.accepted && r.attempts === 3 && calls.length === 3, `2 HTTP 500 twice then accepted → sent on the third attempt (${r.status}, ${r.attempts})`);
  check(waits.length === 2 && waits[0] >= 1500 && waits[0] < 2000 && waits[1] >= 5000 && waits[1] < 5500, `2 the backoff: 1.5 s then 5 s (+ jitter) (${waits})`);
  check(calls.every((c) => c.ext === 'qa-ext-1'), '2 every attempt keeps the same externalId');
}
{
  waits.length = 0;
  const calls = stub([e500]);
  const r = await send.sendSession({ payload, windowExpiresAt: later, test: false, log: null });
  check(!r.accepted && r.errorCode === 'server_error' && r.attempts === 3 && calls.length === 3, `2 HTTP 500 three times → failed server_error after 3 attempts, never a 4th (${calls.length})`);
  check(r.detail === 'http 500 · INTERNAL_SERVER_ERROR', `2 … its detail (${r.detail})`);
}
{
  waits.length = 0;
  const calls = stub([[400, { error: { status: 400, code: 'BAD_REQUEST', whatsappApiError: { code: 131026, message: 'Message undeliverable' } } }]]);
  const r = await send.sendSession({ payload, windowExpiresAt: later, test: false, log: null });
  check(!r.accepted && r.errorCode === 'recipient' && r.attempts === 1 && calls.length === 1 && waits.length === 0, '2 a permanent refusal (131026) is never retried');
}
{
  waits.length = 0;
  const calls = stub([[400, { error: { whatsappApiError: { code: 131047 } } }]]);
  const r = await send.sendSession({ payload, windowExpiresAt: later, test: false, log: null });
  check(!r.accepted && r.errorCode === 'window_closed' && calls.length === 1, '2 131047 (the window closed for Meta) → never retried');
}
{
  waits.length = 0;
  const calls = stub([[429, { error: { status: 429, code: 'TOO_MANY_REQUESTS' } }, { 'retry-after': '8' }], ok]);
  const r = await send.sendSession({ payload, windowExpiresAt: later, test: false, log: null });
  check(r.accepted && calls.length === 2 && waits[0] === 8000, `2 a 429 with Retry-After 8 → waited 8 s, then sent (${waits})`);
  waits.length = 0;
  stub([[429, {}, { 'retry-after': '120' }], ok]);
  await send.sendSession({ payload, windowExpiresAt: later, test: false, log: null });
  check(waits[0] === 10_000, `2 Retry-After is capped at 10 s (${waits})`);
}
{
  waits.length = 0;
  const calls = stub(['timeout', ok]);
  const r = await send.sendSession({ payload, windowExpiresAt: later, test: false, log: null });
  check(r.accepted && calls.length === 2, '2 a timeout is tried again (the same externalId)');
}
{
  // the window closes between two attempts → no further attempt
  waits.length = 0;
  const calls = stub([e500, ok]);
  send.__setSleep(async (ms) => {
    waits.push(ms);
    await new Promise((res) => setTimeout(res, 60));
  });
  const r = await send.sendSession({ payload, windowExpiresAt: new Date(Date.now() + 40).toISOString(), test: false, log: null });
  check(!r.accepted && r.errorCode === 'window_closed' && calls.length === 1, `2 the window closed during the backoff → no second attempt (${r.errorCode}, ${calls.length})`);
  send.__setSleep(async (ms) => {
    waits.push(ms);
  });
}
{
  const calls = stub([ok]);
  const r = await send.sendSession({ payload, windowExpiresAt: new Date(Date.now() - 1000).toISOString(), test: false, log: null });
  check(!r.accepted && r.errorCode === 'window_closed' && calls.length === 0, '2 a closed window → nothing sent, nothing tried');
}
{
  const calls = stub([e500, ok]);
  const t = await send.sendTemplate({ from: '+966536663030', to: '+15550300009', type: 'template' }, false);
  check(t.accepted && calls.length === 2 && t.attempts === 2, '2 a template: a transient refusal tried again too (no window for a template)');
}
{
  const calls = stub([ok]);
  const a = await send.sendSession({ payload, windowExpiresAt: later, test: true, log: null, qaFail: ['server_error', 'server_error'] });
  const b = await send.sendSession({ payload, windowExpiresAt: later, test: true, log: null, qaFail: ['recipient'] });
  const c = await send.sendSession({ payload, windowExpiresAt: later, test: true, log: null, qaFail: ['server_error', 'server_error', 'server_error'] });
  check(calls.length === 0, '2 test mode never reaches YCloud');
  check(a.accepted && a.status === 'test' && a.attempts === 3, '2 test mode: two simulated 500s, then the third attempt «test»');
  check(!b.accepted && b.errorCode === 'recipient' && b.attempts === 1, '2 test mode: a simulated permanent error, once');
  check(!c.accepted && c.errorCode === 'server_error' && c.attempts === 3, '2 test mode: three simulated 500s → failed after 3');
}
{
  // the booking templates keep their fallback on a 5xx (it was «rejected» before 30 Nov)
  const src = read('supabase/functions/booking-request/whatsapp-send.ts');
  check(/FALLBACK_ON = new Set\(\[[^\]]*'server_error'/.test(src), '2 the booking templates keep their v1 fallback on a 5xx');
}

// ── 3. the SQL twin, the migration ──
const sql = read(OUT_PATH);
check(sql === migration(), `3 ${OUT_PATH} = scripts/hub-inbox-fix-migration.mjs (regenerate with --force before it is applied, never after)`);
check(JSON.stringify(CLASSES.transient) === JSON.stringify([...WA_TRANSIENT]) && JSON.stringify(CLASSES.window) === JSON.stringify([...WA_WINDOW]) && JSON.stringify(CLASSES.permanent) === JSON.stringify([...WA_PERMANENT]),
  '3 internal.hub_send_error_class = whatsapp.ts (the generator reads the lists)');
for (const c of [...WA_TRANSIENT, ...WA_WINDOW, ...WA_PERMANENT]) if (!sql.includes(`'${c}'`)) check(false, `3 the SQL class list misses ${c}`);
const stmts = sql.replace(/--[^\n]*/g, '').split(/;\s*\n/);
const bare = stmts.filter((s) => /\b(update|delete from)\s+public\.\w+/i.test(s) && !/\bwhere\b/i.test(s.slice(s.search(/\b(update|delete from)\s+public/i))));
check(bare.length === 0, `3 every UPDATE / DELETE has a WHERE (${bare.map((s) => s.trim().slice(0, 60)).join(' | ')})`);
check(/drop function if exists public\.hub_send_finish\(uuid, text, text, text\);/.test(sql), '3 the 4-argument hub_send_finish dropped (no ambiguous overload)');
check(/never when the guest wrote after our last message/.test(sql) && /internal\.hub_open_items\(c\.id\) = 0/.test(sql) && /not c\.is_test/.test(sql), '3 the backfill: nothing waits, our message last, never a test conversation');
check(/audit_log[\s\S]*'stay_end_backfill'/.test(sql) && /hub_close_backfill_revert/.test(sql) && /app\.hub_no_handoff/.test(sql), '3 the backfill audited (the previous state) and revertible with no new hand-off');
check(!/\+9665\d{8}|\b05\d{8}\b/.test(sql), '3 no phone number in the migration');
check(!/hub_unit_mode_set|assistant_mode =|hub_licence_set|hub_assistant_on|hub_handoff_email/.test(sql.replace(/--[^\n]*/g, '')), '3 no unit mode, licence or switch changed');
check(/c\.send_failed_at is null/.test(sql) && /and c\.send_failed_at is null\n/.test(sql), '3 the automatic closes (T25 / T26) never hide a failed send');
const revert = read('scripts/sql/hub-stay-close-revert.sql');
check(revert.includes('hub_close_backfill_revert') && revert.includes('cda63a57-c41a-4a28-9b44-e63f8f52ed63'), '3 scripts/sql/hub-stay-close-revert.sql reverts the backfill batch');

// ── 4. every caller of hub_send_finish ──
for (const f of ['supabase/functions/hub-agent/index.ts', 'supabase/functions/hub-admin/index.ts', 'supabase/functions/wa-automation/index.ts']) {
  const src = read(f);
  const all = [...src.matchAll(/'hub_send_finish', \{([^}]*)\}/g)];
  check(all.length > 0 && all.every((m) => /p_attempts/.test(m[1]) && /p_error_detail/.test(m[1])), `4 ${f}: every hub_send_finish passes the attempts and the detail`);
}
check(/qaFail: ctx\.test \? qaSendFail : null/.test(read('supabase/functions/hub-agent/index.ts')), '4 hub-agent: the QA turn\'s simulated errors only on a test conversation');

// ── 5. the inbox ──
const lib = read('admin/src/lib/inbox.ts');
const page = read('admin/src/pages/Inbox.tsx');
check(lib.includes("'انتهت نافذة الـ24 ساعة — أرسل قالبًا أو اتصل بالضيف'"), '5 the closed window: «انتهت نافذة الـ24 ساعة — أرسل قالبًا أو اتصل بالضيف» word for word');
check(lib.includes("SEND_FAILED_LABEL = 'تعذّر الإرسال'") && lib.includes("send_close: 'إرسال وإغلاق'"), '5 «تعذّر الإرسال» and «إرسال وإغلاق»');
check(/if \(f\.failed\) p\.failed = true;/.test(lib), '5 the filter reaches hub_inbox_list');
check(/data-send-failed=/.test(page) && /data-send-failed-banner=/.test(page) && /data-filter="failed"/.test(page) && /data-action="send-close"/.test(page), '5 the row badge, the thread banner, the filter and «إرسال وإغلاق» on the page');
check(/m\.retryable !== false/.test(page) && /sf\.retryable/.test(page), '5 «إعادة الإرسال» only when the server says it can still send');
check(!/sendMail|hub_staff_alert|wa-automation/.test(page.slice(page.indexOf('data-send-failed-banner') - 2000, page.indexOf('data-send-failed-banner') + 2000)), '5 the dashboard only — no email, no WhatsApp to staff');

if (fails.length) {
  console.error(`hub-send-fail-check: ${fails.length} of ${n} failed`);
  for (const f of fails) console.error(`  ✗ ${f}`);
  process.exit(1);
}
console.log(`hub-send-fail-check: ${n} checks passed`);
