// Supabase Edge Function: hub-agent (14 Nov 2026 — Guest Hub «مركز الضيوف» session H5; docs/guest-hub/GUEST-HUB-SPEC.md
// §2, §3.7, §7.3; DECISIONS.md 2026-11-14 «Guest Hub H5 — the engine»). The worker of the assistant: it runs the turns
// the router (wa-automation) queued — understand → decide → execute → compose → guard → send or draft — and nothing else.
// Not a webhook: verify_jwt = false, and every call carries the Vault token hub_agent_token (header x-armada-agent),
// checked by public.hub_agent_check. Callers:
//   - wa-automation, right after a guest message is stored and its turn queued: {action: 'run', turn} — answered 202 at
//     once; the turn waits for its burst (hub_burst_ms), is claimed (public.hub_turn_claim: one running turn per
//     conversation), processed (_shared/hub/engine.ts), finished (public.hub_turn_finish) and its replies sent;
//   - pg_cron hub-agent (every minute, public.hub_agent_kick) when a turn is due: {action: 'sweep'} — what the router's
//     call missed and the stuck runs (public.hub_turns_due).
//   - QA (header x-armada-test = BOOKING_TEST_TOKEN, a preview branch): {action: 'qa-turn', turn, stub} — the same turn
//     with the model calls answered by `stub` ({layer: text}); nothing is sent (test conversations only); and (H6)
//     {action: 'qa-eval', stub} / {action: 'qa-cards', stub} — the test lab's items and the learning jobs with stubbed
//     model answers.
// H6 (14 Nov 2026): the sweep also runs the test lab's pending items (public.hub_eval_claim → _shared/hub/eval.ts, the
// real engine in test mode: nothing stored but the result, nothing sent; graded by code — _shared/hub/grade.ts →
// public.hub_eval_finish) and learning (H7b, 15 Nov 2026 — replaces the draft cards of 14 Nov: _shared/hub/learn-run.ts):
// «تعلّم:» from Ahmed or a reception manager (public.hub_teach_claim → prompts.md §7 → public.hub_teach_finish: an ACTIVE
// card, or «أستبدل القديمة؟», and the reply from the branch number) and a staff reply to a question the assistant could not
// answer (public.hub_card_job_claim → public.hub_card_job_finish: its general facts learned, or «يحتاج قرارك»); {action: 'alerts'}
// sends the alerts that wait for their email (a reply flagged wrong, a question spike).
// Sending: only rows hub_turn_finish handed back as queued (live, a notice in «بموافقة الفريق»); «تجربة» rows are stored
// as test and never sent; through the one sender (booking-request/whatsapp-send.ts → sendSession, the 24-hour window
// checked again), YCloud's typing call for the guest's last message just before (spec §6.2 — only when a reply really
// goes), a transient refusal tried again (30 Nov 2026: at most 3 attempts, only while the window is open); the outcome
// → public.hub_send_finish (a final failure marks the conversation «تعذّر الإرسال» in the inbox — never an email or a
// WhatsApp to staff). Staff emails (no guest words, no phone): the
// complaint (copy.md §7 row 2) once per conversation; the budget alerts and the API credit to the active admins.
// No log line carries a text, a name, a phone number or the understanding.
// Secrets: ANTHROPIC_API_KEY (label-suggest's), YCLOUD_API_KEY, RESEND_API_KEY; SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY.
import content from '../booking-request/content.generated.json' with { type: 'json' };
import { interactivePayload, sendSession, textPayload, type WaResult } from '../booking-request/whatsapp-send.ts';
import { pageToken as metaPageToken, sendHub as metaSend, typing as metaTyping } from '../_shared/hub/meta.ts';
import { hubApiCreditMail, hubBudgetMail, hubCreditHoldMail, hubComplaintMail, hubEscalationAdminMail, hubHandoffMail, hubFlaggedMail, hubModelErrorMail, hubSpikeMail, hubVoiceCapMail, longDate, partnerNotification, type PartnerMail } from '../booking-request/email.ts';
import { convAlertEmailsOn, emailAllowed } from '../_shared/hub/conv-alerts.ts';
import { sarText } from '../booking-request/rules.ts';
import { typingUrl } from '../_shared/hub/send.ts';
import { runTurn, type Deps, type Outcome } from '../_shared/hub/engine.ts';
import { askOnly, dropAsk, newerAnswers } from '../_shared/hub/supersede.ts';
import { FOLD_NEEDS_MS, foldable, folds, holdUntil } from '../_shared/hub/hold.ts';
import { anthropicModel, costOf, creditWatch, type ModelCall, type ModelFn } from '../_shared/hub/model.ts';
import { dashboardAdapter } from '../_shared/hub/adapter/index.ts';
import { COPY, fixed, type Lang } from '../_shared/hub/copy.ts';
import { baseOf, isExtra } from '../_shared/hub/lang.ts';
import { claimOf, commentAnswerTurn, engineVersion, freshState, runItem, withBankDates } from '../_shared/hub/eval.ts';
import { offerRows } from '../_shared/hub/offers-read.ts';
import { riyadhClock } from '../_shared/hub/dates.ts';
import { grade, type Item } from '../_shared/hub/grade.ts';
import { runReplyJobs, runTeachJobs } from '../_shared/hub/learn-run.ts';
import { drainStaff } from '../_shared/hub/staff-send.ts';
import { openaiTranscribe } from '../_shared/hub/media.ts';
import { chatBooking, notifyChatBooking, notifyCancelRequest } from '../booking-request/notify.ts';
import { gradeComment, labComment, type CommentExpect } from '../_shared/hub/comments.ts';
import { runComment } from '../_shared/hub/comment-run.ts';

const ALERT_FROM = 'لوحة أرمادا ريزيدنس <no-reply@armadaresidence.com>';
const TEST_SINK = 'delivered@resend.dev';
const BUDGET_MS = 50_000;
// «وضع الاستعداد»: a turn due later than this is left to pg_cron hub-standby (the burst is at most 3 s)
const STANDBY_HOLD_MS = 8_000;
const url = () => Deno.env.get('SUPABASE_URL') ?? '';
const serviceKey = () => Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

// deno-lint-ignore no-explicit-any
type Json = any;

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${url()}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: serviceKey(), Authorization: `Bearer ${serviceKey()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  const text = await res.text();
  if (!res.ok) {
    let m = text.slice(0, 160);
    try {
      m = (JSON.parse(text) as { message?: string }).message ?? m;
    } catch { /* text */ }
    throw new Error(`${name} ${res.status} ${m}`);
  }
  return (text ? JSON.parse(text) : null) as T;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

function same(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

async function mail(to: string[], m: { subject: string; html: string; text: string }): Promise<boolean> {
  const key = Deno.env.get('RESEND_API_KEY');
  if (!key || !to.length) {
    console.error('hub-agent: staff email not sent —', key ? 'no recipient' : 'RESEND_API_KEY missing');
    return false;
  }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: ALERT_FROM, to, subject: m.subject, html: m.html, text: m.text }),
    });
    if (!res.ok) console.error('hub-agent: resend', res.status);
    return res.ok;
  } catch (e) {
    console.error('hub-agent: resend', String(e).slice(0, 120));
    return false;
  }
}

/** H7: a stored inbound file of hub-media (the private bucket; the service role reads it — never a public link) */
async function mediaFile(m: Json): Promise<{ bytes: Uint8Array; mime: string } | null> {
  const path = typeof m?.media_path === 'string' ? m.media_path : '';
  if (!/^[a-z0-9-]+\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.[a-z0-9]{1,8}$/.test(path)) return null;
  try {
    const res = await fetch(`${url()}/storage/v1/object/hub-media/${path}`, {
      headers: { apikey: serviceKey(), Authorization: `Bearer ${serviceKey()}` }, signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      console.warn('hub-agent: media read refused', res.status);
      return null;
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    return bytes.length ? { bytes, mime: String(m.media_mime ?? res.headers.get('content-type') ?? 'application/octet-stream').split(';')[0].trim() } : null;
  } catch {
    console.warn('hub-agent: media read failed');
    return null;
  }
}

/** H8: the room types' published covers — the site's /_room-covers.json (build.py, from the photos published in «الصور»),
 *  {'<branch>/<slug>': the cover's 1200 × 630 JPEG}; read once per 10 minutes per isolate; a type missing = no image */
let coversCache: { at: number; map: Record<string, string> } | null = null;
async function roomCovers(): Promise<Record<string, string>> {
  if (coversCache && Date.now() - coversCache.at < 600_000) return coversCache.map;
  try {
    const base = String((content as Json).live_url ?? 'https://armadaresidence.com').replace(/\/$/, '');
    const res = await fetch(`${base}/_room-covers.json`, { signal: AbortSignal.timeout(4000) });
    const j = res.ok ? await res.json() : {};
    const map: Record<string, string> = {};
    for (const [k, v] of Object.entries(j?.covers ?? {})) if (typeof v === 'string' && /^https:\/\/[^\s]+\.(jpe?g|png)$/.test(v)) map[k] = v;
    coversCache = { at: Date.now(), map };
    return map;
  } catch {
    return coversCache?.map ?? {};
  }
}

function deps(model: ModelFn, cards: string[] | null = null): Deps {
  const rpcAny = (fn: string, args: Record<string, unknown>) => rpc<unknown>(fn, args);
  return {
    model,
    // H7: voice notes (OpenAI gpt-transcribe — OPENAI_API_KEY, Supabase only) and images; each behind its unit switch
    media: { load: mediaFile, transcribe: openaiTranscribe(Deno.env.get('OPENAI_API_KEY') ?? '') },
    // a test-lab item judged on a candidate reads the candidate cards as their draft (hub_knowledge_for_eval)
    // S2e: the guest's own words rank the cards inside a topic (a matching card is never cut by the cap)
    knowledge: (unit, topics, lang, branch, words) => cards
      ? rpc('hub_knowledge_for_eval', { p_unit: unit, p_topics: topics, p_language: lang, p_branch: branch, p_cards: cards, p_text: words ?? null })
      : rpc('hub_knowledge_for', { p_unit: unit, p_topics: topics, p_language: lang, p_branch: branch, p_text: words ?? null }),
    // the live offers + the packages' regular prices (24 Dec 2026)
    offers: () => offerRows(url(), serviceKey()),
    adapter: dashboardAdapter(rpcAny),
    covers: roomCovers,
    content,
    longDate: (iso, L) => longDate(content, iso, baseOf(L)),
    sarText: (n, L) => sarText(n, baseOf(L)),
  };
}

/** YCloud's typing indicator for the guest's last message (it marks it read) — only when a reply really goes */
async function typing(id: string | null | undefined): Promise<void> {
  const key = Deno.env.get('YCLOUD_API_KEY');
  if (!id || !key) return;
  try {
    const res = await fetch(typingUrl(id), { method: 'POST', headers: { 'X-API-Key': key, Accept: 'application/json' }, signal: AbortSignal.timeout(5000) });
    if (!res.ok) console.warn('hub-agent: typing refused', res.status);
  } catch {
    console.warn('hub-agent: typing unreachable');
  }
}

/** 30 Nov 2026: the QA turn's simulated send errors (qa-turn `send_fail`, a test conversation only — nothing is sent) */
let qaSendFail: string[] | null = null;
/** 16 Dec 2026 (Ahmed — the production smoke before «حجز أكثر من غرفة في المحادثة» is switched on): qa-turn `multi_room` —
 *  a test conversation's turn runs with the multi-room skill on (hub_book_draft_multi lets only a QA conversation book while
 *  the switch is OFF, migration 20261216300000); every real guest keeps the switch's value */
let qaMultiRoom = false;
/** the replies hub_turn_finish handed back as queued: each sent once, the outcome recorded */
async function sendAll(fin: Json, typedAlready = false): Promise<number> {
  if (!fin?.send || !Array.isArray(fin.messages) || !fin.context) return 0;
  const ctx = fin.context;
  let sent = 0;
  let typed = typedAlready;
  // S1: Instagram / Messenger — the Send API with the Page token (typing_on first; cards as generic templates, buttons as
  // quick replies — _shared/hub/meta.ts)
  if (ctx.provider === 'meta') {
    const tk = await metaPageToken(Deno.env.get('META_PAGE_TOKEN'), ctx.page_id ?? null);
    for (const m of fin.messages as Json[]) {
      if (!typed && !ctx.test) {
        typed = true;
        await metaTyping(String(ctx.to), tk).catch(() => false);
      }
      const r = await metaSend(String(ctx.to), {
        body: m.body, buttons: m.kind === 'interactive' && Array.isArray(m.payload?.buttons) ? m.payload.buttons : null,
        header_image: typeof m.payload?.header_image === 'string' ? m.payload.header_image : null,
      }, tk, { test: !!ctx.test });
      try {
        await rpc('hub_send_finish', { p_message: m.id, p_status: r.accepted ? r.status : 'failed', p_ycloud_id: r.messageId, p_error_code: r.errorCode, p_attempts: r.attempts ?? 1, p_error_detail: r.detail ?? null});
      } catch (e) {
        console.error('hub-agent: send outcome not recorded', String(e).slice(0, 80));
      }
      if (r.accepted) sent++;
    }
    return sent;
  }
  for (const m of fin.messages as Json[]) {
    let r: WaResult;
    try {
      const payload = m.kind === 'interactive' && Array.isArray(m.payload?.buttons)
        ? interactivePayload(ctx.from, ctx.to, m.body, m.payload.buttons, m.id, typeof m.payload?.header_image === 'string' ? m.payload.header_image : null, typeof m.payload?.list_button === 'string' ? m.payload.list_button : null)
        : textPayload(ctx.from, ctx.to, m.body, m.id);
      if (!typed && !ctx.test) {
        typed = true;
        await typing(ctx.typing_id);
      }
      r = await sendSession({ payload, windowExpiresAt: ctx.window_expires_at ?? null, test: !!ctx.test, log: null, qaFail: ctx.test ? qaSendFail : null });
    } catch {
      r = { accepted: false, status: 'failed', messageId: null, errorCode: 'payload' };
    }
    try {
      await rpc('hub_send_finish', { p_message: m.id, p_status: r.accepted ? r.status : 'failed', p_ycloud_id: r.messageId, p_error_code: r.errorCode, p_attempts: r.attempts ?? 1, p_error_detail: r.detail ?? null});
    } catch (e) {
      console.error('hub-agent: send outcome not recorded', String(e).slice(0, 80));
    }
    if (r.accepted) sent++;
  }
  return sent;
}

/** the languages a fixed line exists in (ms / id: copy-ms-id.md — only a conversation the engine marked reads them) */
const ALL_LANGS: readonly Lang[] = ['ar', 'en', 'ms', 'id'];

/** H10 (Ahmed, 18 Nov 2026): the alternatives offer (copy.md §4.4) after reception cancelled a chat booking or request for
 *  no availability — ONE message inside the 24-hour window, its two buttons by id (hubx:alts / hubx:no); never a backfill */
async function altOffers(): Promise<number> {
  const text = Object.fromEntries(ALL_LANGS.map((L) => [L, {
    body: fixed('alt_offer', L),
    buttons: [{ id: 'hubx:alts', title: String((COPY.alt_offer.extra as Record<string, string[]>)[L][0]) }, { id: 'hubx:no', title: String((COPY.alt_offer.extra as Record<string, string[]>)[L][1]) }],
  }]));
  let r: Json;
  try {
    r = await rpc('hub_alt_offers_claim', { p_text: text });
  } catch (e) {
    console.error('hub-agent: alternatives claim failed', String(e).slice(0, 80));
    return 0;
  }
  let sent = 0;
  for (const o of (r?.offers ?? []) as Json[]) sent += await sendAll(o);
  if ((r?.offers ?? []).length) console.log('hub-agent: alternatives offer', `sent=${sent}`);
  return sent;
}

/** the package follow-up (Ahmed, 27 Nov 2026): ONE message 3 hours after the package question, inside the 24-hour window
 *  only, never after the guest wrote, opted out or went to the team (public.hub_followups_claim decides) */
async function followups(): Promise<number> {
  // 16 Dec 2026: the follow-up after the room cards (switch hub_cards_followup, OFF until Ahmed approves its text, copy.md
  // §4.14); the top-level ar / en stay the package's for a claim of before
  // 24 Dec 2026: ms / id beside them — the database picks the conversation's language (internal.hub_guest_lang)
  const inAll = (k: string) => Object.fromEntries(ALL_LANGS.map((l) => [l, fixed(k, l)]));
  const pkg = inAll('package_followup');
  const text = { ar: pkg.ar, en: pkg.en, package: pkg, cards: inAll('cards_followup') };
  let r: Json;
  try {
    r = await rpc('hub_followups_claim', { p_text: text });
  } catch (e) {
    console.error('hub-agent: follow-ups claim failed', String(e).slice(0, 80));
    return 0;
  }
  let sent = 0;
  for (const o of (r?.followups ?? []) as Json[]) sent += await sendAll(o);
  if ((r?.followups ?? []).length) console.log('hub-agent: follow-ups', `sent=${sent}`);
  return sent;
}

/** a transferred conversation with no written team reply after N minutes (Ahmed, 27 Nov 2026): ONE email per hand-off and
 *  an alert in «إعدادات المساعد» (public.hub_handoffs_unanswered_claim); never a WhatsApp to staff from here */
async function unanswered(): Promise<void> {
  let r: Json;
  try {
    r = await rpc('hub_handoffs_unanswered_claim', {});
  } catch (e) {
    console.error('hub-agent: unanswered transfers claim failed', String(e).slice(0, 80));
    return;
  }
  // Ahmed, 28 Nov 2026: while «تنبيه التحويل بلا رد» is off no conversation-alert email goes anywhere (the claim still
  // opens the dashboard alert); the switch is read again here, right before each send
  for (const x of (r?.items ?? []) as Json[]) {
    if (!emailAllowed(await convAlertEmailsOn(url(), serviceKey()), r)) {
      console.log('hub-agent: unanswered transfer email', 'suppressed (switch off)');
      continue;
    }
    const ok = await mail(r.recipients ?? [], hubHandoffMail(content, {
      conversation_id: String(x.conversation_id), short: String(x.short ?? ''), branch: x.branch ?? null, unit_kind: String(x.unit_kind ?? ''),
      unit_name: String(x.unit_name ?? ''), topic: x.topic ?? null, reason: x.reason ?? null, waiting_min: Number(x.waiting_min ?? 0), minutes: Number(x.minutes ?? 15),
    }));
    console.log('hub-agent: unanswered transfer email', ok ? 'sent' : 'not sent');
  }
}

/** the escalations nobody else could take (Ahmed, 16 and 26 Dec 2026): ONE email to the system admin with every conversation
 *  still waiting — the claim paces it (at most one in two hours) — only while the conversation-alert emails are on (28 Nov
 *  2026); the dashboard alert «escalation_admin» stays either way. A refused email is released for a new try */
async function escalationAdmin(): Promise<void> {
  let r: Json;
  try {
    r = await rpc('hub_escalation_admin_claim', {});
  } catch (e) {
    console.error('hub-agent: escalation admin claim failed', String(e).slice(0, 80));
    return;
  }
  const items = (r?.items ?? []) as Json[];
  if (!items.length) return;
  if (!emailAllowed(await convAlertEmailsOn(url(), serviceKey()), r)) {
    console.log('hub-agent: escalation admin email', 'suppressed (switch off)');
    return;
  }
  let ok = false;
  try {
    ok = await mail(r.recipients ?? [], hubEscalationAdminMail(content, {
      at: new Date().toISOString(),
      items: items.map((x) => ({
        conversation_id: String(x.conversation_id ?? ''), branch: x.branch ?? null, unit_name: String(x.unit_name ?? ''), topic: x.topic ?? null,
        reason: x.reason ?? null, why: Array.isArray(x.why) ? (x.why as string[]) : [], waiting_min: Number(x.waiting_min ?? 0),
      })),
    }));
  } catch (e) {
    // e.g. deployed with a content.generated.json of before this email: the claimed conversations must come back
    console.error('hub-agent: escalation admin email not built', String(e).slice(0, 80));
  }
  console.log('hub-agent: escalation admin email', ok ? 'sent' : 'not sent', `conversations=${items.length}`);
  if (!ok) {
    await rpc('hub_escalation_admin_release', { p_ids: items.map((x) => x.id) })
      .catch((e) => console.error('hub-agent: escalation admin release failed', String(e).slice(0, 80)));
  }
}

/** the budget and API-credit alerts that still need their email (once each) */
async function alerts(): Promise<void> {
  let a: Json;
  try {
    a = await rpc('hub_alerts_claim', {});
  } catch (e) {
    console.error('hub-agent: alerts claim failed', String(e).slice(0, 80));
    return;
  }
  for (const x of (a?.alerts ?? []) as Json[]) {
    const m = x.kind === 'api_credit'
      ? hubApiCreditMail(content, { at: x.at })
      : hubBudgetMail(content, { budget: x.payload?.budget === 'monthly' ? 'monthly' : 'daily', spent: Number(x.payload?.spent ?? 0), limit: Number(x.payload?.limit ?? 0),
          pct: Number(x.payload?.pct ?? 0), cap: x.kind === 'budget_cap', at: x.at });
    const ok = await mail(a.recipients ?? [], m);
    console.log('hub-agent: alert', x.kind, ok ? 'sent' : 'not sent');
  }
  // H7: a unit's voice minutes used up for the day — ONE email per unit and day
  let v: Json;
  try {
    v = await rpc('hub_alerts_claim', { p_kinds: ['voice_cap'] });
  } catch (e) {
    console.error('hub-agent: voice alerts claim failed', String(e).slice(0, 80));
    return;
  }
  for (const x of (v?.alerts ?? []) as Json[]) {
    const ok = await mail(v.recipients ?? [], hubVoiceCapMail(content, { unit_name: String(x.unit_name ?? ''), minutes: Number(x.payload?.minutes ?? 0), at: x.at }));
    console.log('hub-agent: alert voice_cap', ok ? 'sent' : 'not sent');
  }
}

/** the credit hold (Ahmed, 29 Nov 2026): the system admin's two notices, ONCE each — «held» when the hold opens,
 *  «recovered» after a probe succeeded — by email and, inside their 24-hour window with a branch number, by WhatsApp (no
 *  template is approved for this alert, so outside the window the email alone). Nothing about a guest.
 *  `test` (qa-credit only): the TEST hold — the email to Resend's sink with «[تجربة]», the WhatsApp built and logged, never sent. */
async function creditNotices(test = false): Promise<Json | null> {
  const n = await rpc<Json>('hub_credit_notices_claim', test ? { p_test: true } : {});
  if (!n?.notice) return null;
  const kind: 'held' | 'recovered' = n.notice === 'recovered' ? 'recovered' : 'held';
  const at = String(kind === 'held' ? n.started_at : n.recovered_at ?? new Date().toISOString());
  const emails = (n.emails ?? []) as string[];
  const to = test ? (emails.length ? [TEST_SINK] : []) : emails;
  const okMail = to.length ? await mail(to, hubCreditHoldMail(content, { kind, at, test })) : false;
  const H = (content as Json).staff_email.ar.hub_credit_hold;
  const body = String(kind === 'held' ? H.wa_held : H.wa_recovered).replace('{link}', `${String((content as Json).admin_url ?? 'https://admin.armadaresidence.com').replace(/\/$/, '')}/assistant`);
  const wa: string[] = [];
  for (const w of (n.whatsapp ?? []) as Json[]) {
    if (!w.window_expires_at || !w.from) { wa.push('no_window'); continue; }
    if (w.sending_enabled === false) { wa.push('sending_off'); continue; }
    const r = await sendSession({ payload: textPayload(String(w.from), String(w.to), body, `credit-${n.hold_id}-${kind}-${w.recipient_id}`), windowExpiresAt: w.window_expires_at, test, log: null })
      .catch(() => null);
    wa.push(r?.accepted ? (test ? 'test' : 'sent') : `failed:${r?.errorCode ?? 'error'}`);
  }
  const waLine = wa.length ? wa.join(',') : 'no_number';
  const emailLine = to.length ? (okMail ? 'sent' : 'failed') : 'none';
  await rpc('hub_credit_notice_finish', { p_hold: n.hold_id, p_kind: kind, p_email: emailLine, p_wa: waLine })
    .catch((e) => console.error('hub-agent: credit notice not recorded', String(e).slice(0, 80)));
  console.log('hub-agent: credit notice', kind, `email=${emailLine}`, `whatsapp=${waLine}`, test ? 'TEST' : '');
  return { kind, email: emailLine, whatsapp: waLine, recipients: emails.length, wa_body: test ? body : undefined };
}

/** the credit hold's probe: one tiny call every 30 minutes while the hold is open and not recovered; a success marks it
 *  recovered (the hold stays open — only «استئناف المساعد» releases it) and tells the system admin.
 *  `test` / `now` (qa-credit only): the TEST hold, at a given time (so the 30 minutes need no wait). */
async function creditProbe(model: ModelFn, test = false, now?: string): Promise<Json | null> {
  const p = await rpc<Json>('hub_credit_probe_claim', test ? { p_test: true, ...(now ? { p_now: now } : {}) } : {});
  if (!p?.probe) return null;
  const r = await model({ layer: 'tag', model: 'claude-haiku-5-5', system: 'Reply with the single word: ok', user: 'ok' });
  console.log('hub-agent: credit probe', r.ok ? 'ok' : `failed:${r.error ?? 'other'}`, test ? 'TEST' : '');
  if (r.ok) await rpc('hub_api_credit_mark', test ? { p_exhausted: false, p_test: true } : { p_exhausted: false });
  return { ok: r.ok, error: r.error ?? null };
}

/**
 * The credit hold's test mode (Ahmed, 29 Nov 2026: «verify the hold end to end without spending — simulate the billing
 * error in test mode»; scripts/hub-credit-hold-live.mjs). One step per call, on the TEST hold only — never the live one,
 * so no unit stops; no network call to Anthropic (the error is a recorded billing answer through the real classifier;
 * the probe's success is a stub); the emails to Resend's sink; the WhatsApp built, never sent.
 */
async function qaCredit(body: Json): Promise<Json> {
  const step = String(body.step ?? '');
  if (step === 'open') {
    const billing = JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'There is an issue with your billing. Please check your Plans & Billing settings.' } });
    const raw = anthropicModel('qa-credit', async () => new Response(billing, { status: 400, headers: { 'content-type': 'application/json' } }), 2000, { retries: 0 });
    const opens: Json[] = [];
    const watched = creditWatch(raw, async () => { opens.push(await rpc<Json>('hub_api_credit_mark', { p_exhausted: true, p_test: true })); });
    const call: ModelCall = { layer: 'understand', model: 'claude-sonnet-5-5', system: 'qa', user: 'qa' };
    const first = await watched(call);
    const second = await watched(call);
    // another process seeing the same answer: the hold is already open, nothing new
    const again = await rpc<Json>('hub_api_credit_mark', { p_exhausted: true, p_test: true });
    return { ok: true, errors: [first.error ?? null, second.error ?? null], opens, again };
  }
  if (step === 'notice') return { ok: true, notice: await creditNotices(true) };
  if (step === 'probe') {
    const stubOk: ModelFn = async () => ({ ok: true, text: 'ok', input_tokens: 0, output_tokens: 0, latency_ms: 1 });
    return { ok: true, probe: await creditProbe(stubOk, true, typeof body.now === 'string' ? body.now : undefined) };
  }
  if (step === 'state') return { ok: true, state: await rpc<Json>('hub_credit_test_state', {}) };
  if (step === 'clear') return { ok: true, clear: await rpc<Json>('hub_credit_test_clear', {}) };
  return { ok: false, error: 'unknown step' };
}

/** the H6 alerts that wait for their email: a sent reply flagged wrong, a question spike (once each) */
async function labAlerts(): Promise<void> {
  let a: Json;
  try {
    a = await rpc('hub_alerts_claim', { p_kinds: ['flagged_wrong', 'spike'] });
  } catch (e) {
    console.error('hub-agent: alerts claim failed', String(e).slice(0, 80));
    return;
  }
  const alerts = (a?.alerts ?? []) as Json[];
  if (!alerts.length) return;
  // the names the emails use: the units and the topics (codes → labels; never a guest's words)
  const units = await rest<Json[]>('hub_units?select=id,key,name_ar').catch(() => [] as Json[]);
  const topics = await rest<Json[]>('hub_topics?select=key,label_ar').catch(() => [] as Json[]);
  const factor = await rest<Json[]>('settings?select=value&key=eq.hub_spike_factor').then((r) => Number(r[0]?.value ?? 3)).catch(() => 3);
  const label = (k: string) => topics.find((t) => t.key === k)?.label_ar ?? k;
  for (const x of alerts) {
    const m = x.kind === 'spike'
      ? hubSpikeMail(content, { topic: label(String(x.payload?.topic ?? '')), unit_name: String(x.unit_name ?? units.find((u) => u.id === x.unit_id)?.name_ar ?? ''), count: Number(x.payload?.count ?? 0), avg: Number(x.payload?.avg ?? 0), factor, at: x.at })
      : hubFlaggedMail(content, { conversation_id: String(x.payload?.conversation_id ?? ''), unit_name: String(x.unit_name ?? units.find((u) => u.id === x.unit_id)?.name_ar ?? ''),
          topics: ((x.payload?.topics ?? []) as string[]).map(label), at: x.at });
    const ok = await mail(a.recipients ?? [], m);
    console.log('hub-agent: alert', x.kind, ok ? 'sent' : 'not sent');
  }
}

async function rest<T>(path: string): Promise<T> {
  const res = await fetch(`${url()}/rest/v1/${path}`, { headers: { apikey: serviceKey(), Authorization: `Bearer ${serviceKey()}` } });
  if (!res.ok) throw new Error(`${path.split('?')[0]} ${res.status}`);
  return (await res.json()) as T;
}

/** a guest's turn waits or runs (live, any unit): the test lab gives way — it shares the API organisation's rate limits */
export const LAB_GAP_MS = 2000;
async function liveWaiting(): Promise<boolean> {
  const rows = await rest<Json[]>('hub_turns?select=id&status=in.(pending,running)&is_test=eq.false&limit=1').catch(() => null);
  // unknown → give way (a lab question can wait; a guest cannot)
  return rows === null || rows.length > 0;
}

/** the test lab (H6): the claimed items of the active run, each through the real engine in test mode, graded by code.
 *  H6 pass 3 (Ahmed, 14 Nov 2026): ONE question at a time, a short gap between questions, and it stops for this run of
 *  hub-agent whenever a live guest turn is waiting or running — a lab run can never starve a live guest */
async function evalStep(model: ModelFn, deadline: number): Promise<number> {
  const ver = await engineVersion();
  const ctxs = new Map<string, Json>();
  let done = 0;
  while (Date.now() < deadline - 25_000) {
    if (await liveWaiting()) break;
    if (done > 0) await sleep(LAB_GAP_MS);
    const c = await rpc<Json>('hub_eval_claim', { p_limit: 1 }).catch((e) => {
      console.error('hub-agent: eval claim failed', String(e).slice(0, 80));
      return null;
    });
    const items = (c?.items ?? []) as Json[];
    if (!items.length) break;
    await Promise.all(items.map(async (r: Json) => {
      const it = r.item as Json;
      const item0: Item = { key: it.key, unit_key: it.unit_key, language: String(it.language ?? 'ar'), messages: it.messages ?? [], context: it.context ?? {}, expect: it.expect ?? { action: 'answer' }, note: it.note ?? null };
      let item: Item = item0;
      try {
        if (!ctxs.has(item.unit_key)) ctxs.set(item.unit_key, await rpc<Json>('hub_eval_context', { p_unit: item.unit_key }));
        const ctx = ctxs.get(item.unit_key);
        // 24 Dec 2026: the bank's stay dates computed from the lab's today ({date:+N} … — eval.ts bankDates)
        item = withBankDates(item0, String(ctx.today ?? riyadhClock().date));
        // S2: a comment item of «السوشيال» — the code rules, the classifier and the plan (nothing posted), graded by code
        if ((item.expect as Json)?.action === 'comment') {
          const m = String(ctx.settings?.models?.tag ?? 'claude-sonnet-5-5');
          // 3 Dec 2026: a question / price comment's private answer through the real engine (the item's show_prices applied)
          const r0 = await labComment(model, m, item, null, (b, L, o) => commentAnswerTurn(ctx, b, L, o, deps(model), item.context ?? {}));
          const g = gradeComment(item.expect as unknown as CommentExpect, r0);
          const res = r0.result;
          await rpc('hub_eval_finish', {
            p_result: r.result_id,
            p: { status: g.pass ? 'pass' : 'fail', reasons: g.reasons, replies: r0.answer?.text ? [r0.answer.text] : [],
                 outcome: { kind: 'comment', state: r0.plan?.state ?? (r0.skip ? 'skipped' : null), reason: r0.skip ?? r0.plan?.reason ?? null, transitions: [], topics: [],
                            card_keys: [], faq_keys: [], guard_refusals: [], expected: 'comment', engine: ver, class: r0.class,
                            plan: r0.plan ? { public: !!r0.plan.public, private: !!r0.plan.private, handoff: r0.plan.handoff } : null,
                            answer: r0.answer ? { handoff: r0.answer.handoff, reason: r0.answer.reason, state: r0.answer.state } : null },
                 models: [...(res ? [{ layer: 'tag', model: m, input_tokens: res.input_tokens, output_tokens: res.output_tokens, latency_ms: res.latency_ms, ok: res.ok,
                                  ...(res.error ? { error: res.error } : {}), cost_usd: costOf(ctx.settings?.prices, m, res.input_tokens, res.output_tokens) }] : []),
                          ...((r0.answer?.models ?? []) as Json[]).map((x) => ({ ...x, ok: true, latency_ms: 0, cost_usd: costOf(ctx.settings?.prices, x.model, x.input_tokens, x.output_tokens) }))] },
          });
          done++;
          return;
        }
        const cards: string[] | null = r.config === 'candidate' && Array.isArray(r.cards) ? (r.cards as string[]) : null;
        const run = await runItem(ctx, item, deps(model, cards ?? []), r.config === 'candidate' && r.persona ? r.persona : null);
        const g = grade(item, run.outcome, { fees: ctx.fees, cards: ctx.cards, skills: ctx.unit?.skills ?? [] });
        await rpc('hub_eval_finish', {
          p_result: r.result_id,
          p: { status: run.outcome.error ? 'error' : g.pass ? 'pass' : 'fail', reasons: g.reasons, replies: run.outcome.replies.map((x) => x.body).slice(0, 10),
               outcome: { kind: run.outcome.kind, state: run.outcome.state, reason: run.outcome.reason, transitions: run.outcome.transitions, topics: run.outcome.topics,
                          card_keys: run.outcome.card_keys, faq_keys: run.outcome.faq_keys, guard_refusals: run.outcome.guard_refusals, expected: g.expected, engine: ver },
               models: run.models },
        });
        done++;
      } catch (e) {
        console.error('hub-agent: eval item failed', String((e as Error)?.message ?? e).slice(0, 100));
        await rpc('hub_eval_finish', { p_result: r.result_id, p: { status: 'error', reasons: ['error:engine'], replies: [], outcome: null, models: [] } }).catch(() => null);
      }
    }));
  }
  return done;
}

/** H7b: the learning jobs — «تعلّم:» first (a colleague waits for the reply), then the staff replies */
async function learnJobs(model: ModelFn, deadline: number): Promise<number> {
  const call = <T>(fn: string, args: Record<string, unknown>) => rpc<T>(fn, args);
  const t = await runTeachJobs(call, model, { deadline }).catch((e) => {
    console.error('hub-agent: teach jobs', String(e).slice(0, 80));
    return { done: 0 };
  });
  const r = await runReplyJobs(call, model, { deadline }).catch((e) => {
    console.error('hub-agent: reply jobs', String(e).slice(0, 80));
    return { done: 0 };
  });
  return t.done + r.done;
}

/** the turn of this conversation that waits behind the one in hand, with the guest's messages in it */
async function waitingTurn(conversation: string, but: string): Promise<{ id: string; due_at: string; messages: Json[] } | null> {
  const rows = await rest<Json[]>(`hub_turns?select=id,due_at,inbound_message_ids&conversation_id=eq.${encodeURIComponent(conversation)}&status=eq.pending&kind=eq.reply&id=neq.${encodeURIComponent(but)}&limit=1`).catch(() => []);
  const t = Array.isArray(rows) ? rows[0] : null;
  const ids = Array.isArray(t?.inbound_message_ids) ? (t.inbound_message_ids as unknown[]).map(String) : [];
  if (!t || !ids.length) return null;
  const messages = await rest<Json[]>(`hub_messages?select=kind,body,transcript,payload,sent_at,created_at&id=in.(${ids.map(encodeURIComponent).join(',')})`).catch(() => []);
  return { id: String(t.id), due_at: String(t.due_at), messages: Array.isArray(messages) ? messages : [] };
}
/** 2 Jan 2027 (Ahmed — hold.ts): the ready reply waits until the guest has paused; a newer message that waits for an answer takes this
 *  turn's messages with it. Returns the turn that answers all of them, or null: this reply goes. Any failure → the reply goes */
async function foldInto(turnId: string, claim: Json, outcome: Outcome, deadline: number, hold: boolean): Promise<string | null> {
  const conv = String(claim.conversation?.id ?? '');
  if (!conv || claim.turn?.kind !== 'reply' || outcome.credit === 'exhausted' || !foldable(outcome.finish)) return null;
  const until = hold ? Math.min(holdUntil(claim.messages, Date.now()), deadline - FOLD_NEEDS_MS) : 0;
  let busy = 0;
  for (;;) {
    if (deadline - Date.now() < FOLD_NEEDS_MS) return null;
    const w = await waitingTurn(conv, turnId);
    if (w && folds(claim.messages, w.messages, Date.now())) {
      const f = outcome.finish as Json;
      const r = await rpc<Json>('hub_turn_fold', { p_turn: turnId, p: { models: f.models ?? [], audio: f.audio ?? [], media: f.media ?? [], guard_refusals: f.guard_refusals ?? [] } }).catch((e) => {
        console.error('hub-agent: fold', String(e).slice(0, 80));
        return null;
      });
      if (r?.folded) {
        console.log('hub-agent: turn folded', `messages=${r.messages}`);
        return String(r.turn_id);
      }
      if (r?.reason !== 'busy' || ++busy > 5) return null;
      await sleep(300);
      continue;
    }
    const left = until - Date.now();
    if (left <= 0) return null;
    await sleep(Math.min(left, 1500));
  }
}

/** one turn: wait for its burst, claim, run, finish, send — then the turn that came behind it, if its own run gave up waiting */
async function process(turnId: string, model: ModelFn, deadline: number, hold = false): Promise<string> {
  const r = await oneTurn(turnId, model, deadline, hold);
  if (r.next) return process(r.next, model, deadline, hold);
  if (r.conversation && deadline - Date.now() > FOLD_NEEDS_MS) {
    const w = await waitingTurn(r.conversation, turnId).catch(() => null);
    if (w && Date.parse(w.due_at) - Date.now() < 3000) await process(w.id, model, deadline, hold);
  }
  return r.status;
}
async function oneTurn(turnId: string, model: ModelFn, deadline: number, hold: boolean): Promise<{ status: string; conversation?: string; next?: string }> {
  let claim: Json = null;
  for (let i = 0; i < 4; i++) {
    claim = await rpc<Json>('hub_turn_claim', { p_turn: turnId });
    if (claim?.claimed) break;
    if (claim?.reason !== 'not_due' && claim?.reason !== 'busy') return { status: String(claim?.reason ?? 'not_claimed') };
    // «وضع الاستعداد» (16 Nov 2026): a turn waiting minutes for a staff reply first is not held here — pg_cron hub-standby
    // (every 10 seconds) asks for it when its wait ends; nothing (no typing call, so no read receipt) before then
    if (claim.reason === 'not_due' && Date.parse(claim.due_at) - Date.now() > STANDBY_HOLD_MS) return { status: 'later' };
    const wait =claim.reason === 'not_due' ? Math.max(0, Math.min(Date.parse(claim.due_at) - Date.now() + 50, 6000)) : 1500;
    if (Date.now() + wait > deadline) return { status: 'later' };
    await sleep(wait);
  }
  if (!claim?.claimed) return { status: 'not_claimed' };
  if (qaMultiRoom && claim.conversation?.is_test === true && claim.settings) claim.settings = { ...claim.settings, multi_room: true };
  // the credit hold (Ahmed, 29 Nov 2026): a turn claimed while the hold is open makes no model call and sends nothing — the
  // conversation goes to the team silently (api_credit is never alertable); the message itself is already stored
  if (claim.budget?.credit_hold) {
    await rpc('hub_turn_finish', { p_turn: turnId, p: { status: 'skipped', error: 'api_credit', models: [], guard_refusals: [], topics: [], failed: 'keep',
      ...(claim.turn?.kind === 'reply' ? { state: 'human', reason: 'api_credit' } : {}), messages: [] } }).catch((e) => console.error('hub-agent: held turn not finished', String(e).slice(0, 80)));
    return { status: 'credit_hold' };
  }
  // reply speed (Ahmed, 15 Nov 2026): «يكتب…» (it also marks the guest's message read — YCloud's typing indicator) the
  // moment a live reply turn starts, beside the model calls; never for a test, a draft («بموافقة الفريق»), a turn that
  // only tags (the team is on it), a closed window or a number whose sending is off
  const lastIn = (claim.messages ?? []).at(-1)?.provider_message_id ?? null;
  const early = !!lastIn && claim.turn?.kind === 'reply' && claim.turn?.mode === 'live' && !claim.conversation?.is_test
    && claim.channel?.sending_enabled !== false && Date.parse(claim.conversation?.window_expires_at ?? '') > Date.now();
  // S1c: YCloud's typing call is WhatsApp's only (a Meta channel sends its own typing_on right before the reply)
  const typingP = early && claim.channel?.provider !== 'meta' ? typing(lastIn) : Promise.resolve();
  let outcome: Outcome;
  try {
    // 1 Jan 2027 (Ahmed): past the message limit, the last hour's booking steps are left out of the count (booking.ts typedTap, bookingButton)
    outcome = await runTurn(claim, { ...deps(model), lastHour: async () => {
      const since = encodeURIComponent(new Date(Date.now() - 3600_000).toISOString());
      const rows = await rest<Json[]>(`hub_messages?select=body,button_id:payload->>button_id&conversation_id=eq.${encodeURIComponent(String(claim.conversation?.id ?? ''))}&direction=eq.in&sent_at=gte.${since}&limit=80`);
      return rows.map((m) => ({ body: m.body ?? null, button_id: m.button_id ?? null }));
    } });
  } catch (e) {
    // the executor's rule: any error → the team, with the error in the note (never the guest's words)
    console.error('hub-agent: turn failed', String((e as Error)?.message ?? e).slice(0, 120));
    const gl = claim.settings?.extra_languages === true ? claim.conversation?.guest_language : null;
    const L: Lang = isExtra(gl) ? gl : claim.conversation?.language === 'en' ? 'en' : 'ar';
    outcome = {
      complaint: false, credit: null,
      finish: { status: 'failed', error: 'engine_error', models: [], guard_refusals: [], topics: [], failed: 'keep', state: 'human', reason: 'engine_error',
        messages: [{ seq: 1, kind: 'text', body: fixed('handoff', L), payload: {}, source_card_ids: [], notice: true }], note: 'توقف عند: خطأ في المحرك — الرسالة للفريق' },
    };
  }
  // 2 Jan 2027 (Ahmed): messages close together get one reply — before anything of this one is recorded or sent
  const next = await foldInto(turnId, claim, outcome, deadline, hold || (claim.turn?.mode === 'live' && claim.conversation?.is_test !== true)).catch(() => null);
  if (next) return { status: 'folded', next };
  // H8: a reservation made in the chat — the official template and the reception emails exactly as for a website booking,
  // BEFORE the turn's own result line («تم تأكيد حجزك رقم …» follows the template); never in a test run (simulated there)
  const bk = outcome.finish.booking ? chatBooking(outcome.finish.booking.data) : null;
  if (bk && claim.turn.mode !== 'test') {
    const n = await notifyChatBooking(content, bk, { url: url(), key: serviceKey() }).catch(() => ({ whatsapp: 'failed', emails: 0 }));
    console.log('hub-agent: chat booking', bk.status, bk.test ? 'qa' : bk.test_guest ? 'test-guest' : 'live', `whatsapp=${n.whatsapp}`, `emails=${n.emails}`);
  }
  // 6 Dec 2026: a cancellation request made in the chat (a reference not on the guest's number) — the holders' one email
  const cr = outcome.finish.cancel_request;
  if (cr?.created && claim.turn.mode !== 'test') {
    const ok = await notifyCancelRequest(content, cr.request_id, { url: url(), key: serviceKey() }).catch(() => false);
    console.log('hub-agent: cancel request', ok ? 'emailed' : 'not emailed');
  }
  delete outcome.finish.cancel_request;
  // the booking's details stay out of the turn's record (hub_turn_finish never stores them)
  if (outcome.finish.booking) outcome.finish.booking = { status: outcome.finish.booking.status, ref: outcome.finish.booking.ref, data: {} };
  // the review of 7 Dec 2026 (c97c294e — the guests and the nights asked while the guest's answer already waited): a reply
  // that only asks is not sent when a newer guest message waits for its own turn; the draft keeps what this turn read, and
  // the question is not counted as asked (the next turn never treats it as a repeat)
  if (claim.turn?.kind === 'reply' && askOnly(outcome.finish) && claim.conversation?.id) {
    const newer = await rest<Json[]>(`hub_turns?select=id,inbound_message_ids&conversation_id=eq.${encodeURIComponent(String(claim.conversation.id))}&status=eq.pending&kind=eq.reply&id=neq.${encodeURIComponent(turnId)}&limit=1`).catch(() => []);
    // 30 Dec 2026 (Ahmed — no guest message without a reply): only for a newer message that gets a reply of its own — a «شكرًا» or a
    // reaction that came after the guest's question leaves the question's reply standing
    const ids = Array.isArray(newer) ? newer.flatMap((t) => (Array.isArray(t.inbound_message_ids) ? t.inbound_message_ids : [])).map(String) : [];
    const waiting = ids.length ? await rest<Json[]>(`hub_messages?select=kind,body,transcript,payload&id=in.(${ids.map(encodeURIComponent).join(',')})`).catch(() => []) : [];
    if (newerAnswers(waiting)) dropAsk(outcome.finish);
  }
  const fin = await rpc<Json>('hub_turn_finish', { p_turn: turnId, p: outcome.finish });
  // S1 (25 Nov 2026): «السوشيال» — the branch the guest named, and the question that waits for it («في أي فرع تقصد…؟»)
  const f1 = outcome.finish;
  if (claim.conversation?.id && (f1.conversation_branch || f1.branch_pending || f1.branch_pending_clear)) {
    await rpc('hub_social_branch_set', { p_conversation: claim.conversation.id, p_branch: f1.conversation_branch ?? null, p_pending: f1.branch_pending ?? null,
                                         p_clear_pending: !!f1.branch_pending_clear && !f1.branch_pending }).catch((e) => console.error('hub-agent: branch not kept', String(e).slice(0, 80)));
  }
  if (outcome.credit === 'exhausted') {
    const r = await rpc<Json>('hub_api_credit_mark', { p_exhausted: true }).catch(() => null);
    if (r?.new_hold) console.error('hub-agent: the Claude API credit is exhausted — the credit hold is open, every unit stopped');
    await creditNotices().catch((e) => console.error('hub-agent: credit notice', String(e).slice(0, 80)));
  }
  // H9: the guest answered this morning's departure check in words («بمدد يومين», «طالع الساعة 11») — recorded on «قائمة
  // المغادرين» (leave → the review request at 19:00; extend → none); the hand-off and the reply are this turn's own
  const dep = outcome.finish.departure;
  if (dep && claim.turn.mode !== 'test' && claim.conversation?.id) {
    const r = await rpc<Json>('hub_departure_answer', {
      p_phone: null, p_channel: null, p_choice: dep.choice, p_via: 'typed', p_id: dep.id, p_conversation: claim.conversation.id,
      p_body: null, p_test: !!claim.conversation.is_test,
    }).catch((e) => {
      console.error('hub-agent: departure answer not recorded', String(e).slice(0, 80));
      return null;
    });
    console.log('hub-agent: departure answer', dep.choice, r?.matched ? (r.already ? 'already' : 'recorded') : 'no row');
  }
  await typingP;
  const sent = await sendAll(fin, early);
  // 15 Nov 2026 (Ahmed): a group or hall request for sales, collected in the chat → ONE partner enquiry (its row, the guest's
  // number from the profile) and the existing sales email; a later detail updates the same enquiry. Never in a test run.
  const partner = outcome.finish.partner;
  if (partner && claim.turn.mode !== 'test' && !claim.conversation?.is_test) {
    const pr = await rpc<Json>('hub_partner_from_turn', { p_turn: turnId, p: partner }).catch((e) => {
      console.error('hub-agent: partner enquiry not stored', String(e).slice(0, 80));
      return null;
    });
    if (pr?.mail) {
      const to = [...new Set([...((pr.to ?? []) as string[]), ...((pr.cc ?? []) as string[])])];
      const ok = await mail(to, partnerNotification(content, pr.mail as PartnerMail));
      console.log('hub-agent: partner enquiry', partner.kind, ok ? 'emailed' : 'email not sent');
    }
  }
  // H6c: a new hand-off queued its staff alert (hub_staff_alert to the on-shift slots): sent now, from the branch's number
  if (fin?.alerts) await drainStaff((n, a) => rpc(n, a), content).catch((e) => console.error('hub-agent: staff alerts', String(e).slice(0, 80)));
  // the model could not be reached for this turn (after model.ts's retries): the turn went to the team with the no-source
  // notice; logged by its kind (never a guest's words) and counted on the unit's «model_error» alert — from the third in 30
  // minutes ONE email to the active admins (H6 pass 3, Ahmed 14 Nov 2026)
  if (outcome.model_error) {
    console.error('hub-agent: model_error', outcome.model_error, claim.turn.kind, claim.turn.mode);
    if (claim.turn.mode !== 'test' && !claim.conversation.is_test && claim.unit?.id) {
      const a = await rpc<Json>('hub_model_error_note', { p_unit: claim.unit.id, p_kind: outcome.model_error, p_test: false }).catch((e) => {
        console.error('hub-agent: model_error note failed', String(e).slice(0, 80));
        return null;
      });
      if (a?.email) {
        const ok = await mail(a.recipients ?? [], hubModelErrorMail(content, { unit_name: String(a.unit_name ?? ''), count: Number(a.count ?? 0), kinds: (a.kinds ?? []) as string[], at: String(a.at ?? new Date().toISOString()) }));
        console.log('hub-agent: alert model_error', ok ? 'sent' : 'not sent');
      }
    }
  }
  if (outcome.complaint && claim.turn.mode !== 'test' && !claim.conversation.is_test) {
    const c = await rpc<Json>('hub_complaint_claim', { p_conversation: claim.conversation.id }).catch(() => null);
    // Ahmed, 28 Nov 2026: the complaint email only while «تنبيه التحويل بلا رد» is on (the dashboard alert stays either way)
    if (c?.ok && emailAllowed(await convAlertEmailsOn(url(), serviceKey()), c)) await mail(c.recipients ?? [], hubComplaintMail(content, { conversation_id: c.id, short: c.short, unit_name: c.unit_name }));
    else if (c?.ok || c?.reason === 'switch_off') console.log('hub-agent: complaint email', 'suppressed (switch off)');
  }
  await alerts();
  console.log('hub-agent: turn', claim.turn.mode, claim.turn.kind, outcome.finish.status, `sent=${sent}`, `models=${outcome.finish.models.length}`);
  return { status: outcome.finish.status, conversation: claim.conversation?.id ? String(claim.conversation.id) : undefined };
}

/** S2e (SOCIAL-SPEC §5.3): the private message of a question / price comment = the assistant's normal answer (eval.ts
 *  commentAnswerTurn — one turn of the real engine on «السوشيال» in test mode; the calls counted on the comment) */
const commentAnswer = (unitKey: string, model: ModelFn) => async (body: string, L: Lang, other: boolean) =>
  // (a Malay / Indonesian comment, while its switch is on, is answered in its language — comment-run.ts)
  // 24 Dec 2026 (Ahmed — SOCIAL-SPEC §11 §5.6): another language gets the same normal answer, in English — the unit's context too
  commentAnswerTurn(await rpc<Json>('hub_eval_context', { p_unit: unitKey }), body, L, other, deps(model));

/** S2: one comment through the worker (comment-run.ts) */
const comment = (id: string, model: ModelFn) => runComment(id, { rpc: (n, a) => rpc(n, a), model, token: (page) => metaPageToken(Deno.env.get('META_PAGE_TOKEN'), page),
  answer: commentAnswer('social', model) });

/** a QA stub: each call answered by the text of its layer (preview branches only) */
const stubModel = (stub: Record<string, string>): ModelFn => async (c: ModelCall) =>
  stub[c.layer] !== undefined
    ? { ok: true, text: stub[c.layer], input_tokens: 100, output_tokens: 50, latency_ms: 1 }
    : { ok: false, text: '', input_tokens: 0, output_tokens: 0, latency_ms: 1, error: 'other' };

/**
 * H7: the voice accuracy test (scripts/hub-voice-accuracy.mjs — test token only; nothing stored, nothing sent): ONE voice
 * note through the deployed path in test mode — gpt-transcribe, then the real engine on the transcript — and the written
 * sentence through the same engine, so the two understandings can be compared (intent, dates, guests, room, time). The
 * transcript goes back to the caller only (never logged, never stored); the minutes and the model calls are counted on
 * the test lab's lines.
 */
async function voiceAccuracy(body: Json): Promise<Json> {
  const unit = typeof body.unit === 'string' && /^[a-z0-9-]{2,40}$/.test(body.unit) ? body.unit : 'airport-road';
  const mime = typeof body.mime === 'string' && /^audio\/(ogg|opus|mpeg|mp4|m4a|x-m4a|aac|wav|webm)$/.test(body.mime) ? (body.mime === 'audio/opus' ? 'audio/ogg' : body.mime) : '';
  const data = typeof body.data === 'string' && body.data.length <= 14_000_000 ? body.data : '';
  if (!mime || !data) return { ok: false, error: 'invalid body' };
  const bytes = Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0));
  const ctx = await rpc<Json>('hub_eval_context', { p_unit: unit });
  const live = anthropicModel(Deno.env.get('ANTHROPIC_API_KEY') ?? '');
  const calls: Json[] = [];
  const model: ModelFn = async (c) => {
    const r = await live(c);
    calls.push({ layer: c.layer, model: c.model, input_tokens: r.input_tokens, output_tokens: r.output_tokens });
    return r;
  };
  const d = { ...deps(model), media: { load: async () => ({ bytes, mime }), transcribe: openaiTranscribe(Deno.env.get('OPENAI_API_KEY') ?? '') } };
  const L = body.language === 'en' ? 'en' : 'ar';
  const pick = (f: Json) => {
    const u = f?.understanding ?? null;
    return u ? { kind: u.kind ?? null, intents: u.intents ?? [], topics: u.topics ?? [], check_in: u.check_in ?? null, check_out: u.check_out ?? null, nights: u.nights ?? null,
      adults: u.adults ?? null, children: u.children ?? null, room_type: u.room_type ?? null, rooms_count: u.rooms_count ?? null, dates_text: u.dates_text ?? null,
      booking_ref: u.booking_ref ?? null, branch: u.branch ?? null, language: u.language ?? null } : null;
  };
  const voice = await runTurn(claimOf(ctx, { key: 'voice-acc', language: L, context: {} }, '', freshState(), null, 0, { kind: 'audio', mime, bytes }), d as Deps);
  const written = typeof body.text === 'string' && body.text.trim() ? await runTurn(claimOf(ctx, { key: 'voice-acc-text', language: L, context: {} }, body.text.trim().slice(0, 2000), freshState(), null, 0), d as Deps) : null;
  let cost = 0;
  for (const a of voice.finish.audio ?? []) {
    const u = await rpc<Json>('hub_sim_audio', { p_unit: ctx.unit?.id, p_model: a.model, p_seconds: a.seconds, p_source: 'test_lab' }).catch(() => null);
    cost += Number(u?.cost_usd ?? 0);
  }
  for (const m of calls) {
    if (m.input_tokens + m.output_tokens <= 0) continue;
    const layer = ['tag', 'compose', 'vision', 'summary'].includes(m.layer) ? m.layer : 'understand';
    const u = await rpc<Json>('hub_sim_usage', { p_unit: ctx.unit?.id, p_layer: layer, p_model: m.model, p_in: m.input_tokens, p_out: m.output_tokens }).catch(() => null);
    cost += Number(u?.cost_usd ?? 0);
  }
  const mres = voice.finish.media?.[0] ?? null;
  return {
    ok: true,
    media: mres ? { status: mres.status, transcript: mres.transcript ?? null, seconds: mres.seconds ?? null, language: mres.language ?? null } : null,
    voice: { understanding: pick(voice.finish), reason: voice.finish.reason ?? null, state: voice.finish.state ?? null, replies: voice.finish.messages.map((m) => m.body) },
    written: written ? { understanding: pick(written.finish), reason: written.finish.reason ?? null, state: written.finish.state ?? null } : null,
    cost_usd: Math.round(cost * 1e6) / 1e6,
  };
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { ok: false });
  let body: Json = {};
  try {
    body = await req.json();
  } catch {
    return json(400, { ok: false, error: 'invalid json' });
  }
  const test = req.headers.get('x-armada-test');
  if (test) {
    if (!same(test, Deno.env.get('BOOKING_TEST_TOKEN') ?? '')) return json(403, { ok: false });
    if (body.action === 'qa-eval') return json(200, { ok: true, done: await evalStep(stubModel(body.stub ?? {}), Date.now() + BUDGET_MS) });
    if (body.action === 'qa-cards') return json(200, { ok: true, done: await learnJobs(stubModel(body.stub ?? {}), Date.now() + BUDGET_MS) });
    if (body.action === 'qa-voice') return json(200, await voiceAccuracy(body));
    if (body.action === 'qa-credit') return json(200, await qaCredit(body));
    if (body.action === 'qa-comment' && typeof body.comment === 'string') {
      // a test comment only (stored is_test by social-inbound's QA path): nothing is posted (comment-run sends in test mode)
      const r = await fetch(`${url()}/rest/v1/hub_comments?select=is_test&id=eq.${encodeURIComponent(body.comment)}`, { headers: { apikey: serviceKey(), Authorization: `Bearer ${serviceKey()}` } });
      const rows = r.ok ? ((await r.json()) as { is_test: boolean }[]) : [];
      if (!rows[0]?.is_test) return json(403, { ok: false, error: 'test comments only' });
      return json(200, { ok: true, state: await comment(body.comment, stubModel(body.stub ?? {})) });
    }
    if (body.action !== 'qa-turn' || typeof body.turn !== 'string') return json(400, { ok: false });
    // a test conversation only: the turn must be is_test
    const r = await fetch(`${url()}/rest/v1/hub_turns?select=is_test&id=eq.${encodeURIComponent(body.turn)}`, { headers: { apikey: serviceKey(), Authorization: `Bearer ${serviceKey()}` } });
    const rows = r.ok ? ((await r.json()) as { is_test: boolean }[]) : [];
    if (!rows[0]?.is_test) return json(403, { ok: false, error: 'test turns only' });
    // 30 Nov 2026: `send_fail` — the error code of each attempt of the replies (test mode: nothing reaches YCloud)
    qaSendFail = Array.isArray(body.send_fail) ? (body.send_fail as unknown[]).map(String).slice(0, 5) : null;
    qaMultiRoom = body.multi_room === true;
    try {
      // 2 Jan 2027: `hold` — the wait for a message that follows closely, as for a live turn
      const status = await process(body.turn, stubModel(body.stub ?? {}), Date.now() + BUDGET_MS, body.hold === true);
      return json(200, { ok: true, status });
    } finally {
      qaSendFail = null;
      qaMultiRoom = false;
    }
  }
  const token = req.headers.get('x-armada-agent') ?? '';
  const ok = await rpc<boolean>('hub_agent_check', { p_token: token }).catch(() => false);
  if (ok !== true) return json(403, { ok: false });
  const raw = anthropicModel(Deno.env.get('ANTHROPIC_API_KEY') ?? '');
  // the credit hold (29 Nov 2026): a credit answer from any call (a turn, a comment, a learning job, the lab) opens it
  const model = creditWatch(raw, () => rpc('hub_api_credit_mark', { p_exhausted: true }));
  const deadline = Date.now() + BUDGET_MS;
  if (body.action === 'run' && typeof body.turn === 'string') {
    const work = process(body.turn, model, deadline).catch((e) => console.error('hub-agent: run', String(e).slice(0, 120)));
    // deno-lint-ignore no-explicit-any
    const rt = (globalThis as any).EdgeRuntime;
    if (rt && typeof rt.waitUntil === 'function') {
      rt.waitUntil(work);
      return json(202, { ok: true, queued: true });
    }
    await work;
    return json(200, { ok: true });
  }
  if (body.action === 'comment' && typeof body.comment === 'string') {
    // S2: social-inbound, right after a comment was stored
    const work = comment(body.comment, model).catch((e) => console.error('hub-agent: comment', String(e).slice(0, 120)));
    // deno-lint-ignore no-explicit-any
    const rt = (globalThis as any).EdgeRuntime;
    if (rt && typeof rt.waitUntil === 'function') {
      rt.waitUntil(work);
      return json(202, { ok: true, queued: true });
    }
    await work;
    return json(200, { ok: true });
  }
  if (body.action === 'sweep') {
    const due = await rpc<string[]>('hub_turns_due', { p_limit: 20 }).catch(() => []);
    const done: string[] = [];
    for (const id of due ?? []) {
      if (Date.now() > deadline) break;
      done.push(await process(id, model, deadline).catch(() => 'error'));
    }
    // a guest's turn first; then the comments the inbound call missed (S2); then the alerts, the alternatives offers, the
    // learning jobs and the test lab with the time left
    const cdue = await rpc<string[]>('hub_comments_due', { p_limit: 10 }).catch(() => []);
    for (const id of cdue ?? []) {
      if (Date.now() > deadline - 20_000) break;
      await comment(id, model).catch(() => 'error');
    }
    await labAlerts();
    // the credit hold (29 Nov 2026): its probe, then the notice that is due (held / recovered)
    await creditProbe(raw).catch((e) => console.error('hub-agent: credit probe', String(e).slice(0, 80)));
    await creditNotices().catch((e) => console.error('hub-agent: credit notice', String(e).slice(0, 80)));
    await altOffers().catch(() => 0);
    await followups().catch(() => 0);
    await unanswered().catch(() => undefined);
    await escalationAdmin().catch(() => undefined);
    const cards = await learnJobs(model, deadline).catch(() => 0);
    const lab = await evalStep(model, deadline).catch(() => 0);
    return json(200, { ok: true, due: (due ?? []).length, done: done.length, cards, lab });
  }
  if (body.action === 'alerts') {
    await labAlerts();
    return json(200, { ok: true });
  }
  return json(400, { ok: false, error: 'unknown action' });
});
