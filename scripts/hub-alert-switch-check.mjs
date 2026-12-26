// Guest Hub — one switch for every conversation-alert email (Ahmed, 28 Nov 2026 — DECISIONS.md 2026-11-28 «Guest Hub:
// one switch for every conversation-alert email»), offline (FAST_CHECKS):
//   a. supabase/functions/_shared/hub/conv-alerts.ts: the switch's value, the send gate (the switch read at send time AND
//      the claim's email_on), the read of public.settings through REST (off, missing, an error, a network failure → OFF);
//   b. a simulated sweep of the three conversation-alert senders on stubs: with the switch OFF not one email reaches any
//      mailbox — even when a claim (an older database function) still hands out recipients; ON, the unanswered transfer and
//      the waiting / complaint emails go to the recipients the claim names;
//   c. the wiring: wa-automation (the waiting email) and hub-agent (the complaint and unanswered-transfer emails) call the
//      gate right before each send; no other function sends those three emails; the migration gates all three claims.
// The database side (both states) is supabase/tests/guest_hub_alert_switch.sql.
//   node scripts/hub-alert-switch-check.mjs
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { convAlertEmailsOn, emailAllowed, switchValueOn, CONV_ALERT_SWITCH } from '../supabase/functions/_shared/hub/conv-alerts.ts';

let n = 0;
const fails = [];
const check = (ok, msg) => {
  n++;
  if (!ok) fails.push(msg);
};
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

// ── a. the gate ──
check(CONV_ALERT_SWITCH === 'hub_handoff_email', 'a the switch is «تنبيه التحويل بلا رد» (hub_handoff_email)');
check(switchValueOn(true) && switchValueOn('true') && !switchValueOn(false) && !switchValueOn('false') && !switchValueOn(null) && !switchValueOn(undefined) && !switchValueOn(1) && !switchValueOn({}),
  'a only an explicit true is on');
check(!emailAllowed(false, { email_on: true }), 'a switch read OFF → never, whatever the claim says');
check(!emailAllowed(true, { recipients: ['x@y.invalid'] }), 'a an older claim without email_on → never');
check(!emailAllowed(true, { email_on: 'true' }) && !emailAllowed(true, null), 'a email_on must be the boolean true');
check(emailAllowed(true, { email_on: true }), 'a switch ON + claim email_on → allowed');

const resp = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const fetchOf = (fn) => async (url, init) => fn(url, init);
let seen = '';
const onFetch = fetchOf((url, init) => { seen = `${url} ${init?.headers?.apikey ?? ''}`; return resp(200, [{ value: true }]); });
check(await convAlertEmailsOn('https://p.supabase.co', 'svc', onFetch), 'a the stored true reads ON');
check(seen.startsWith('https://p.supabase.co/rest/v1/settings?key=eq.hub_handoff_email&select=value') && seen.endsWith(' svc'), 'a … read from public.settings with the service role');
check(!(await convAlertEmailsOn('https://p.supabase.co', 'svc', fetchOf(() => resp(200, [{ value: false }])))), 'a the stored false reads OFF');
check(!(await convAlertEmailsOn('https://p.supabase.co', 'svc', fetchOf(() => resp(200, [])))), 'a no row → OFF');
check(!(await convAlertEmailsOn('https://p.supabase.co', 'svc', fetchOf(() => resp(500, { message: 'x' })))), 'a an error answer → OFF (fail closed)');
check(!(await convAlertEmailsOn('https://p.supabase.co', 'svc', fetchOf(() => { throw new Error('network'); }))), 'a a network failure → OFF (fail closed)');
check(!(await convAlertEmailsOn('', 'svc', onFetch)) && !(await convAlertEmailsOn('https://p.supabase.co', '', onFetch)), 'a no URL or key → OFF');

// ── b. the three senders, simulated exactly as the functions call the gate ──
// a claim that (wrongly, like the database before 28 Nov 2026) still hands out recipients — the function's own read of
// the switch must stop it
const LEAKY = {
  waiting: [{ id: 'c1', short: 'AAAA', unit_name: 'U', state: 'human', waiting_min: 31, recipients: ['branch@x.invalid'] }],
  complaint: { ok: true, id: 'c2', short: 'BBBB', unit_name: 'U', recipients: ['branch@x.invalid', 'social@x.invalid'] },
  unanswered: { ok: true, items: [{ handoff: 'h1', conversation_id: 'c3' }], recipients: ['escalation@x.invalid'] },
};
const withFlag = (on) => ({
  waiting: LEAKY.waiting.map((e) => ({ ...e, email_on: on })),
  complaint: { ...LEAKY.complaint, email_on: on },
  unanswered: { ...LEAKY.unanswered, email_on: on },
});
async function sweep(switchOn, claims) {
  const sent = [];
  const mail = async (to) => { sent.push(...to); return true; };
  const f = fetchOf(() => resp(200, [{ value: switchOn }]));
  const on = () => convAlertEmailsOn('https://p.supabase.co', 'svc', f);
  for (const e of claims.waiting) if (emailAllowed(await on(), e)) await mail(e.recipients ?? []); // wa-automation escalate()
  for (const x of claims.unanswered.items) if (emailAllowed(await on(), claims.unanswered)) await mail(claims.unanswered.recipients ?? []); // hub-agent unanswered()
  if (claims.complaint.ok && emailAllowed(await on(), claims.complaint)) await mail(claims.complaint.recipients ?? []); // hub-agent complaint
  return sent;
}
check((await sweep(false, LEAKY)).length === 0, 'b OFF + an older claim with recipients → NO mailbox gets a conversation alert');
check((await sweep(false, withFlag(true))).length === 0, 'b OFF + a claim that says email_on → NO mailbox gets a conversation alert');
check((await sweep(true, LEAKY)).length === 0, 'b ON + an older claim without email_on → nothing (deploy order safe)');
const onSent = await sweep(true, withFlag(true));
check(onSent.includes('escalation@x.invalid'), 'b ON → the unanswered transfer goes to the claim\'s hub_escalation recipients');
check(onSent.includes('branch@x.invalid') && onSent.length === 4, 'b ON → the waiting and complaint emails go to the claim\'s recipients');

// ── c. the wiring ──
const WA = read('supabase/functions/wa-automation/index.ts');
const AG = read('supabase/functions/hub-agent/index.ts');
const esc = WA.slice(WA.indexOf('async function escalate()'), WA.indexOf('\n}\n', WA.indexOf('async function escalate()')));
check(/import \{ convAlertEmailsOn, emailAllowed \} from '\.\.\/_shared\/hub\/conv-alerts\.ts';/.test(WA) && /import \{ convAlertEmailsOn, emailAllowed \} from '\.\.\/_shared\/hub\/conv-alerts\.ts';/.test(AG), 'c both functions import the gate');
check(esc.indexOf('emailAllowed(await convAlertEmailsOn(url(), serviceKey()), e)') > 0 && esc.indexOf('emailAllowed(') < esc.indexOf('sendAdminMail(e.recipients'), 'c wa-automation: the waiting email is gated right before its send');
const una = AG.slice(AG.indexOf('async function unanswered()'), AG.indexOf('/** the budget and API-credit alerts'));
check(una.indexOf('emailAllowed(await convAlertEmailsOn(url(), serviceKey()), r)') > 0 && una.indexOf('emailAllowed(') < una.indexOf('await mail(r.recipients'), 'c hub-agent: the unanswered-transfer email is gated right before its send');
check(/if \(c\?\.ok && emailAllowed\(await convAlertEmailsOn\(url\(\), serviceKey\(\)\), c\)\) await mail\(c\.recipients \?\? \[\], hubComplaintMail\(/.test(AG), 'c hub-agent: the complaint email is gated right before its send');
// no other sender of the three emails
const files = [];
const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (p.endsWith('.ts')) files.push(p.replace(/\\/g, '/')); } };
walk(fileURLToPath(new URL('../supabase/functions', import.meta.url)));
const callers = files.filter((p) => !p.endsWith('booking-request/email.ts')).filter((p) => /hubWaitingMail\(|hubComplaintMail\(|hubHandoffMail\(/.test(readFileSync(p, 'utf8')));
check(callers.length === 2 && callers.some((p) => p.endsWith('wa-automation/index.ts')) && callers.some((p) => p.endsWith('hub-agent/index.ts')), `c only wa-automation and hub-agent send a conversation-alert email (${callers.join(', ')})`);
const MIG = read('supabase/migrations/20261128100000_guest_hub_alert_switch.sql');
const fnOf = (name) => MIG.slice(MIG.indexOf(`function public.${name}(`), MIG.indexOf('\n$$;', MIG.indexOf(`function public.${name}(`)));
check(/internal\.hub_conv_alert_email_on\(\)/.test(fnOf('hub_escalations_claim')) && /if not v_on then[\s\S]{0,120}continue;/.test(fnOf('hub_escalations_claim')), 'c the migration: the waiting claim hands out nothing while off');
check(/if not internal\.hub_conv_alert_email_on\(\) then[\s\S]{0,260}'switch_off'/.test(fnOf('hub_complaint_claim')), 'c the migration: the complaint claim refuses switch_off (the alert kept)');
check(/v_to text\[\] := '\{\}'/.test(fnOf('hub_handoffs_unanswered_claim')) && /if v_on then\s+select coalesce\(array_agg\(x\.email/.test(fnOf('hub_handoffs_unanswered_claim')) && /'email_on', v_on/.test(fnOf('hub_handoffs_unanswered_claim')), 'c the migration: the unanswered claim has no recipient while off, the alert in both states');
{
  const stmts = MIG.replace(/--.*$/gm, '').split(';').map((x) => x.trim());
  const bad = stmts.filter((x) => /(^|\s)(update\s+public\.|delete\s+from\s)/i.test(x) && !/\bwhere\b/i.test(x));
  check(stmts.some((x) => /update public\.hub_alerts/.test(x)) && bad.length === 0, `c every UPDATE / DELETE of the migration has a WHERE (${bad.length} without)`);
}

if (fails.length) {
  console.error(`hub-alert-switch-check: ${fails.length} of ${n} failed`);
  for (const f of fails) console.error('  ✗', f);
  process.exit(1);
}
console.log(`hub-alert-switch-check: ${n} checks passed`);
