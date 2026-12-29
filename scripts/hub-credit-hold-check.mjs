// Guest Hub — the credit hold (Ahmed, 29 Nov 2026 — DECISIONS.md 2026-11-29 «Guest Hub: the credit hold»), offline
// (FAST_CHECKS):
//   a. model.ts: a credit / billing / workspace-usage-limit answer reads as `credit`; creditWatch opens the hold ONCE per
//      process on such an answer and never on a success or another error;
//   b. the engine: a credit answer hands the conversation to the team with NO message to the guest (reply and tag turns);
//   c. the wiring: hub-agent skips the engine on a held claim, watches every model call, probes with the raw model and
//      sends the notices from its sweep; wa-automation watches the staff path; the copy (ui.json, copy.md §7);
//   d. the migration: the hold table, the functions, a WHERE on every UPDATE / DELETE, no unit mode changed, no switch;
//   e. part 2 (20261129200000): the staff banner on every page of the dashboard for every staff user, the same sentence in
//      the admin's alerts; the test mode (qa-credit) touches the TEST hold only, its emails to Resend's sink, its
//      WhatsApp never sent; the live calls keep their old arguments.
// The database side is supabase/tests/guest_hub_credit_hold.sql.
//   node scripts/hub-credit-hold-check.mjs
import { readFileSync } from 'node:fs';
import { anthropicModel, creditWatch } from '../supabase/functions/_shared/hub/model.ts';

let n = 0;
const fails = [];
const check = (ok, msg) => {
  n++;
  if (!ok) fails.push(msg);
};
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

// ── a. the credit answer and creditWatch ──
const resp = (status, body) => new Response(body, { status, headers: { 'content-type': 'application/json' } });
const OK = JSON.stringify({ content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 3, output_tokens: 1 }, model: 'claude-haiku-5-5' });
const one = (r) => anthropicModel('k', async () => r(), 2000, { retries: 0, baseMs: 1, maxWaitMs: 1, sleep: async () => {} });
for (const [label, body] of [
  ['credit balance', '{"error":{"message":"Your credit balance is too low to access the Anthropic API."}}'],
  ['billing', '{"error":{"message":"There is an issue with your billing."}}'],
  ['workspace usage limit', '{"error":{"message":"You have reached your specified workspace API usage limits. You will regain access on 2026-12-01."}}'],
]) {
  const r = await one(() => resp(400, body))({ layer: 'tag', model: 'claude-haiku-5-5', system: 's', user: 'u' });
  check(!r.ok && r.error === 'credit', `a ${label} → credit (${r.error})`);
}
let opened = 0;
const seq = (list) => { let i = 0; return async () => list[Math.min(i++, list.length - 1)]; };
const fake = (list) => seq(list);
const res = (ok, error) => ({ ok, error, text: ok ? 'ok' : '', input_tokens: 0, output_tokens: 0, latency_ms: 1 });
const w = creditWatch(fake([res(true), res(false, 'rate_limit'), res(false, 'credit'), res(false, 'credit')]), async () => { opened++; });
const call = { layer: 'tag', model: 'm', system: 's', user: 'u' };
await w(call);
await w(call);
check(opened === 0, 'a creditWatch: a success or another error never opens the hold');
await w(call);
await w(call);
check(opened === 1, `a creditWatch: the credit opens it ONCE per process (${opened})`);
let threw = 0;
const w2 = creditWatch(fake([res(false, 'credit')]), async () => { threw++; throw new Error('db down'); });
const r2 = await w2(call);
check(threw === 1 && r2.error === 'credit', 'a creditWatch: a failed open never breaks the call');

// ── b. the engine: no guest message on a credit answer ──
const failure = read('scripts/hub-failure-check.mjs');
check(/the credit: the team, NO message to the guest \(the credit hold\)/.test(failure), 'b hub-failure-check runs a credit turn and expects no message');
const engine = read('supabase/functions/_shared/hub/engine.ts');
const creditBlocks = engine.split("finish.reason = 'api_credit';").slice(1).map((s) => s.slice(0, 220));
// (29 Dec 2026: a third exit — the reply written again when everything was already said)
check(creditBlocks.length === 3 && creditBlocks.every((b) => /finish\.messages = \[\];/.test(b)), 'b every credit exit of the engine sends no message');
check(!/finish\.messages = turnKind === 'tag' \? \[\] : \[downNotice\(\)\];\s*finish\.decision = \{ actions: \['handoff'\], reason: 'api_credit'/.test(engine), 'b the old notice on a credit answer is gone');

// ── c. the wiring ──
const agent = read('supabase/functions/hub-agent/index.ts');
check(/if \(claim\.budget\?\.credit_hold\) \{[\s\S]{0,400}status: 'skipped', error: 'api_credit'[\s\S]{0,300}messages: \[\]/.test(agent), 'c hub-agent: a held claim makes no model call and sends nothing');
check(/const model = creditWatch\(raw, \(\) => rpc\('hub_api_credit_mark', \{ p_exhausted: true \}\)\)/.test(agent), 'c hub-agent: every model call of the request is watched');
check(/await creditProbe\(raw\)/.test(agent) && /model: 'claude-haiku-5-5'/.test(agent), 'c hub-agent: the probe uses the raw model, the smallest one');
check(/await creditProbe\(raw\)[\s\S]{0,200}await creditNotices\(\)/.test(agent), 'c hub-agent: the sweep probes, then sends the notice that is due');
check(/hub_credit_notices_claim/.test(agent) && /hub_credit_notice_finish/.test(agent) && /hubCreditHoldMail/.test(agent), 'c hub-agent: the notices claimed, mailed and recorded');
check(/window_expires_at[\s\S]{0,120}no_window/.test(agent), 'c hub-agent: WhatsApp only inside the 24-hour window (no template is approved for this alert)');
check(!/hub_api_credit_mark', \{ p_exhausted: false \}\)\.catch\(\(\) => null\);\s*\}/.test(agent), 'c hub-agent: a turn never clears the hold (only the probe marks it recovered)');
const wa = read('supabase/functions/wa-automation/index.ts');
check(/const hubModel = \(\) => creditWatch\(/.test(wa) && /drainReminders\(call, content, hubModel\(\)\)/.test(wa) && /const model = hubModel\(\);\s*const r = await staffChat\(/.test(wa),
  'c wa-automation: the staff chat and the reminders are watched');
const ui = JSON.parse(read('content/ui.json'));
const H = ui.ar?.staff_email?.hub_credit_hold;
check(H && /AR-HUB-\{yyyymmdd\}/.test(H.held.subject) && /AR-HUB-\{yyyymmdd\}/.test(H.recovered.subject), 'c the two subjects carry AR-HUB- (the Hostinger filter)');
check(H && H.wa_held.includes('{link}') && H.wa_recovered.includes('{link}') && /استئناف المساعد/.test(H.wa_held + H.held.lines.join(' ')), 'c the copy names «استئناف المساعد» and the link');
check(H && !/[٠-٩]/.test(JSON.stringify(H)), 'c Western digits only');
const copy = read('docs/guest-hub/copy.md');
check(copy.includes(H?.held?.subject ?? '§') && copy.includes(H?.recovered?.subject ?? '§'), 'c copy.md §7 holds both subjects');

// ── d. the migration ──
const mig = read('supabase/migrations/20261129100000_guest_hub_credit_hold.sql');
const code = mig.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
for (const fn of ['internal.hub_budget_state', 'internal.hub_assistant_state', 'public.hub_api_credit_mark', 'public.hub_credit_probe_claim', 'public.hub_credit_notices_claim',
                  'public.hub_credit_notice_finish', 'public.hub_credit_release', 'public.hub_credit_status', 'public.hub_agent_kick']) {
  check(code.includes(`create or replace function ${fn}(`), `d the migration defines ${fn}`);
}
const stmts = code.split(';').map((s) => s.trim());
const bad = stmts.filter((s) => /^(update|delete from)\s/i.test(s.replace(/^.*?\b(update|delete from)\b/is, '$1')) && /\b(update|delete from)\s+public\./i.test(s) && !/\bwhere\b/i.test(s));
check(bad.length === 0, `d every UPDATE / DELETE carries a WHERE (${bad.map((s) => s.slice(0, 60)).join(' | ')})`);
check(!/assistant_mode\s*=/.test(code.replace(/u\.assistant_mode = 'off'/g, '')), 'd no unit mode is written');
check(!/update public\.settings/i.test(code), 'd no switch or setting is changed');
check(/if not internal\.is_system_admin\(\) then raise exception 'hub_system_admin_only'/.test(code), 'd only the system admin releases the hold');
check(/'credit_hold'\)::boolean then return jsonb_build_object\('active', false, 'reason', 'api_credit'\)/.test(code), 'd an open hold stops every unit (reason api_credit — not alertable)');
check(/'credit_try', false/.test(code), 'd no guest message is a try any more');
check(/lab_capped'[^\n]*or v_hold\.id is not null/.test(code), 'd the lab is capped while held');
check(/coalesce\(last_probe_at, started_at\) <= p_now - interval '30 minutes'/.test(code), 'd the probe every 30 minutes');
const plan = read('scripts/check-plan.mjs');
check(plan.includes("'hub-credit-hold-check'"), 'd the check is in FAST_CHECKS');
const sc = read('.github/workflows/server-checks.yml');
check((sc.match(/guest_hub_credit_hold\.sql/g) ?? []).length === 2, 'd server-checks runs guest_hub_credit_hold.sql (push and dispatch)');

// ── e. part 2: the staff banner and the test mode ──
const BANNER = 'المساعد متوقف مؤقتًا — رد على الضيوف من جوال الفرع';
const cb = read('admin/src/components/CreditBanner.tsx');
const shell = read('admin/src/components/Shell.tsx');
check(cb.includes(`'${BANNER}'`) && /rpc\('hub_credit_banner'\)/.test(cb) && /createPoll\(read, \{ every: EVERY_MS \}\)/.test(cb), 'e the banner: the sentence, read from hub_credit_banner, every five minutes (27 Dec 2026)');
check(/<CreditBanner \/>\s*<UpdateBar \/>\s*<main/.test(shell), 'e the banner sits in the shell, above every page');
check(/me\?\.role === 'admin'/.test(cb) && /data-action="credit-banner-open"/.test(cb), 'e the banner links «استئناف المساعد» for the system admin only');
check(H && H.held.lines.some((l) => l.includes(`«${BANNER}»`)) && H.wa_held.includes(BANNER) && H.recovered.lines.some((l) => l.includes(BANNER)),
  'e the admin alerts (email held / recovered, WhatsApp held) say the banner sentence');
check(H && H.held.lines.concat(H.wa_held).some((l) => /أبلغ الاستقبال/.test(l)), 'e the admin alert asks to tell reception');
const qa = agent.slice(agent.indexOf('async function qaCredit('), agent.indexOf('\n}\n', agent.indexOf('async function qaCredit(')));
check(qa.length > 200 && !/p_test: false/.test(qa) && (qa.match(/hub_api_credit_mark/g) ?? []).length === (qa.match(/hub_api_credit_mark', \{ p_exhausted: true, p_test: true \}/g) ?? []).length,
  'e qa-credit marks the TEST hold only');
check(/creditNotices\(true\)/.test(qa) && /creditProbe\(stubOk, true/.test(qa) && /new Response\(billing, \{ status: 400/.test(qa) && !/fetch\('https:\/\/api\.anthropic/.test(qa),
  'e qa-credit: the billing answer through the real classifier, no network call; the probe stubbed; the test notices');
check(/const to = test \? \(emails\.length \? \[TEST_SINK\] : \[\]\) : emails;/.test(agent) && /windowExpiresAt: w\.window_expires_at, test, log: null/.test(agent),
  'e a test notice: the email to Resend\'s sink, the WhatsApp built in test mode (never sent)');
check(/rpc<Json>\('hub_credit_notices_claim', test \? \{ p_test: true \} : \{\}\)/.test(agent) && /rpc\('hub_api_credit_mark', test \? \{ p_exhausted: false, p_test: true \} : \{ p_exhausted: false \}\)/.test(agent),
  'e the live path passes no p_test (works before and after part 2)');
check(/body\.action === 'qa-credit'/.test(agent.slice(agent.indexOf("const test = req.headers.get('x-armada-test')"), agent.indexOf("const token = req.headers.get('x-armada-agent')"))),
  'e qa-credit only behind the test token');
const mig2 = read('supabase/migrations/20261129200000_guest_hub_credit_banner.sql');
const code2 = mig2.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
for (const fn of ['public.hub_credit_banner', 'internal.hub_credit_hold_of', 'public.hub_credit_test_clear', 'public.hub_credit_test_state']) check(code2.includes(`create or replace function ${fn}(`), `e part 2 defines ${fn}`);
for (const fn of ['public.hub_api_credit_mark(boolean)', 'public.hub_credit_probe_claim(timestamptz)', 'public.hub_credit_notices_claim(timestamptz)'])
  check(code2.includes(`drop function ${fn};`), `e part 2 replaces ${fn} (no two signatures for PostgREST)`);
check(/\(internal\.me\(\)\)\.user_id is null then raise exception 'not allowed'/.test(code2) && /grant execute on function public\.hub_credit_banner\(\) to authenticated/.test(code2),
  'e the banner: any signed-in staff user, nobody else');
check(/released_at is null and is_test returning id/.test(code2), 'e the test clear releases the TEST hold only');
const bad2 = code2.split(';').map((x) => x.trim()).filter((x) => /\b(update|delete from)\s+public\./i.test(x) && !/\bwhere\b/i.test(x));
check(bad2.length === 0 && !/assistant_mode\s*=/.test(code2) && !/update public\.settings/i.test(code2), 'e part 2: a WHERE on every UPDATE, no mode or switch changed');
const live = read('scripts/hub-credit-hold-live.mjs');
check(/--production/.test(live) && /x-armada-test/.test(live) && /'clear'/.test(live) && !/console\.log\([^)]*TOKEN/.test(live), 'e the live test script: --production only, the test token, always clears');

// ── f. Ahmed's approval of the texts (29 Nov 2026, the planning chat) with his two edits ──
const BILL = 'https://console.anthropic.com/settings/billing';
check(H && !H.held.lines[0].includes('مرة واحدة') && H.held.lines[0] === 'رفضت أنثروبيك طلبات المساعد بسبب الرصيد أو الفوترة أو حد الاستخدام، فأوقفنا المساعد في كل الوحدات.',
  'f edit a: the hold email\'s first line without «مرة واحدة»');
check(H && H.held.billing_label === 'لشحن الرصيد:' && H.held.billing_url === BILL, 'f edit b: the billing link of the hold email');
check(H && H.wa_held.endsWith(`للاستئناف بعد شحن الرصيد: {link}\nلشحن الرصيد: ${BILL}`), 'f edit b: the billing link on its own line in the hold WhatsApp, after the topping-up sentence');
check(H && !JSON.stringify(H.recovered).includes(BILL), 'f the recovered notice unchanged (no billing link)');
check(H && /approved by Ahmed in the planning chat on 29 Nov 2026/.test(H._note) && /approved by Ahmed in the planning chat on 29 Nov 2026/.test(copy), 'f the approval recorded with its date and place (ui.json, copy.md)');
const gen = JSON.parse(read('supabase/functions/booking-request/content.generated.json'));
const { hubCreditHoldMail } = await import('../supabase/functions/booking-request/email.ts');
const mh = hubCreditHoldMail(gen, { kind: 'held', at: '2026-11-29T09:00:00Z' });
const mr = hubCreditHoldMail(gen, { kind: 'recovered', at: '2026-11-29T09:00:00Z' });
check(mh.html.includes(`<a href="${BILL}"`) && mh.text.includes(`لشحن الرصيد: ${BILL}`), 'f the hold email carries the billing link (HTML and text)');
check(!mr.html.includes(BILL) && !mr.text.includes(BILL), 'f the recovered email has no billing link');
check(mh.html.includes('رد على الضيوف من جوال الفرع'), 'f the hold email says the banner sentence');

if (fails.length) {
  for (const f of fails) console.log(`✗ ${f}`);
  console.log(`hub-credit-hold-check: ${fails.length} of ${n} failed`);
  process.exit(1);
}
console.log(`hub-credit-hold-check: ${n} checks passed`);
