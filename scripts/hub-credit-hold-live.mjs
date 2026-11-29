// Guest Hub — the credit hold, end to end on the DEPLOYED hub-agent, in TEST MODE (Ahmed, 29 Nov 2026: «verify the hold
// end to end without spending — simulate the billing error in test mode»; DECISIONS.md 2026-11-29 «Guest Hub: the credit
// hold — the staff banner and the test mode»).
//
//   node scripts/hub-credit-hold-live.mjs --production
//
// Every step is hub-agent's QA action qa-credit (header x-armada-test = BOOKING_TEST_TOKEN, read from .env in memory, never
// printed) on a TEST hold (is_test): a live hold is never opened, so no unit stops and no staff banner shows. Nothing reaches
// Anthropic (the billing error is a recorded answer through the real classifier, the probe's success a stub), the emails
// go to Resend's sink, the WhatsApp is built and logged, never sent. The test hold is always released at the end.
//   1. open  — the billing answer → `credit`; ONE test hold, a second answer opens none; no live hold;
//   2. notice — the held notice ONCE (email accepted by the sink, WhatsApp test / no_window); a second claim hands nothing;
//   3. probe — before 30 minutes none; at +31 minutes one, the stubbed success marks it recovered;
//   4. notice — the recovered notice ONCE;
//   5. clear — the test hold released; no live hold was ever open.
// Only the production project holds the deployed function to test after a release: --production is required (CLAUDE.md
// §11 — the deliberate live check); no other target exists for this script.
import { readFileSync } from 'node:fs';

const PROD_REF = 'wwzxwettsuwtakwwbfly';
if (!process.argv.includes('--production')) {
  console.error('hub-credit-hold-live: pass --production (the deliberate live check after a release; the test hold only — no unit stops)');
  process.exit(2);
}
const env = Object.fromEntries(
  readFileSync('.env', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]),
);
if (!env.BOOKING_TEST_TOKEN || !String(env.SUPABASE_URL ?? '').includes(PROD_REF)) {
  console.error('hub-credit-hold-live: BOOKING_TEST_TOKEN / the production SUPABASE_URL missing in .env');
  process.exit(2);
}
const FN = `${String(env.SUPABASE_URL).replace(/\/$/, '')}/functions/v1/hub-agent`;

let n = 0;
const fails = [];
const check = (ok, msg, detail) => {
  n++;
  console.log(`${ok ? '✓' : '✗'} ${msg}${!ok && detail !== undefined ? ` — ${JSON.stringify(detail).slice(0, 300)}` : ''}`);
  if (!ok) fails.push(msg);
};
const step = async (name, extra = {}) => {
  const r = await fetch(FN, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-armada-test': env.BOOKING_TEST_TOKEN }, body: JSON.stringify({ action: 'qa-credit', step: name, ...extra }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.ok) throw new Error(`step ${name}: HTTP ${r.status} ${JSON.stringify(j).slice(0, 200)}`);
  return j;
};

try {
  const s0 = (await step('state')).state;
  check(!s0.live_open, '0 before: no live hold on production', s0);
  if (s0.test_open) await step('clear'); // a test hold left by an earlier interrupted run

  const o = await step('open');
  check(o.errors[0] === 'credit' && o.errors[1] === 'credit', '1 the billing answer reads as `credit` (twice)', o.errors);
  check(o.opens.length === 1 && o.opens[0].new_hold === true && o.again.new_hold === false, '1 ONE test hold opens; another answer opens none', o);
  const s1 = (await step('state')).state;
  check(s1.test_open && !s1.live_open && !s1.budget_credit_hold, '1 the test hold is open; no live hold; the live budget not held (no unit stops, no banner)', s1);

  const n1 = (await step('notice')).notice;
  check(n1?.kind === 'held' && n1.email === 'sent', '2 the held notice: the email accepted (Resend sink)', n1);
  check(typeof n1?.whatsapp === 'string' && n1.whatsapp.split(',').every((w) => ['test', 'no_window', 'sending_off', 'no_number'].includes(w)), '2 … the WhatsApp built in test mode or no window — never sent', n1?.whatsapp);
  check(typeof n1?.wa_body === 'string' && n1.wa_body.includes('المساعد متوقف مؤقتًا — رد على الضيوف من جوال الفرع') && n1.wa_body.includes('/assistant'), '2 … the WhatsApp text says the banner sentence and links «إعدادات المساعد»', n1?.wa_body);
  check(typeof n1?.wa_body === 'string' && n1.wa_body.endsWith('\nلشحن الرصيد: https://console.anthropic.com/settings/billing') && !n1.wa_body.includes('مرة واحدة'),
    '2 … the billing link on its own line (Ahmed\'s edit, 29 Nov 2026)', n1?.wa_body);
  const n2 = (await step('notice')).notice;
  check(n2 === null, '2 … ONCE (a second claim hands nothing)', n2);

  const p0 = (await step('probe')).probe;
  check(p0 === null, '3 no probe before 30 minutes', p0);
  const p1 = (await step('probe', { now: new Date(Date.now() + 31 * 60_000).toISOString() })).probe;
  check(p1?.ok === true, '3 at +31 minutes one probe; its (stubbed) success', p1);
  const s3 = (await step('state')).state;
  check(s3.recovered && s3.test_open && !s3.live_open, '3 … marks the test hold recovered; it stays open (only «استئناف المساعد» releases)', s3);

  const n3 = (await step('notice')).notice;
  check(n3?.kind === 'recovered' && n3.email === 'sent', '4 the recovered notice: the email accepted (Resend sink)', n3);
  const n4 = (await step('notice')).notice;
  check(n4 === null, '4 … ONCE', n4);
  const s4 = (await step('state')).state;
  check(s4.held_email === 'sent' && s4.recovered_email === 'sent' && s4.probes === 1, '4 the outcomes recorded on the test hold', s4);
} catch (e) {
  check(false, String(e.message ?? e));
} finally {
  const c = await step('clear').catch((e) => ({ error: String(e) }));
  const s5 = await step('state').then((x) => x.state).catch(() => null);
  check(Boolean(c.clear) && s5 && !s5.test_open && !s5.live_open, '5 the test hold released; no live hold', { c, s5 });
}

if (fails.length) {
  console.log(`hub-credit-hold-live: ${fails.length} of ${n} failed`);
  process.exit(1);
}
console.log(`hub-credit-hold-live: ${n} checks passed`);
