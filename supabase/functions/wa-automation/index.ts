// Supabase Edge Function: wa-automation (9 Nov 2026; DECISIONS.md 2026-11-09 «WhatsApp automation»; the Guest Hub router
// since session H2, 13 Nov 2026 — DECISIONS.md 2026-11-13 «Guest Hub H2 — inbound messages»)
//
// Sends the WhatsApp messages the database queues and receives YCloud's webhook. The templates and their variables:
// templates.ts. Every send is one log row (template, sending number, status, YCloud id; no text, no phone number):
// arrival_reminder / stay_review in public.whatsapp_messages (with the booking), eyab_welcome / eyab_offer /
// optout_reply / cancel_question / cancel_booking_notice in public.eyab_messages. A WhatsApp failure is logged and never
// retried by itself.
//
// Callers:
//   - pg_cron / pg_net (header x-armada-cron = the Vault token wa_cron_token): {action: 'drain'} — claims what is
//     queued (public.wa_claim: the arrival reminders of 16:00 and the review requests of 10:00 Riyadh, a member's
//     welcome, a campaign's offers, the opt-out reply of an unanswered «إلغاء» question), sends each from the branch's
//     own number at about 5 a second, records the outcome (public.wa_finish), until nothing is queued or ~50 s have
//     passed (the next minute's tick continues); {action: 'hub-media-purge'} — the hub-media files public.hub_retention()
//     marked (90 days) are deleted from Storage, then public.hub_media_done.
//   - YCloud (POST ?hook=<the Vault token wa_hook_token>, header YCloud-Signature): THE ONE endpoint (never a second one;
//     the URL never changes). The signature is verified with the endpoint's signing secret (Vault ycloud_webhook_secret);
//     since 27 Dec 2026 the token and the secret are kept in this worker's memory (_shared/hub/hook.ts), the answer is 200
//     once the event is STORED and 503 when it is not (YCloud then delivers it again, 7 times over about 5 h 36 min); the
//     rest runs after the answer (EdgeRuntime.waitUntil), once per message (public.hub_inbound_claim). The router
//     (_shared/hub/webhook.ts, spec §3.7):
//       whatsapp.inbound_message.received — stored in the Guest Hub only while «تخزين المحادثات» is on
//         (public.hub_ingest_inbound: dedupe, profile, episode, window, referral, media into hub-media); then 1) a hub
//         button reply by its id («إيقاف رسائل العروض» / «إلغاء حجزي» of the «إلغاء» question); 2) the opt-out exactly
//         as before — the templates' «إلغاء الاشتراك» button, «إيقاف», stop, unsubscribe and a typed «إلغاء» from a
//         guest WITHOUT an active booking stop WhatsApp offers on the profile (public.wa_opt_out) and, the first time,
//         send ONE plain reply (club.json → whatsapp.optout_reply) from the number they wrote to; 3) a typed «إلغاء» from
//         a guest WITH an active booking → the marketing hold and the question with its two buttons, once
//         (public.hub_cancel_word_start); the answer → public.hub_cancel_word_resolve (offers: the opt-out as before;
//         booking: the hand-off notice); no answer in 12 hours → public.hub_cancel_word_tick (pg_cron).
//       whatsapp.smb.message.echoes — a message sent from the WhatsApp Business app (T23): public.hub_ingest_echo, only
//         while «تخزين المحادثات» is on.
//       whatsapp.message.updated — the delivery status and the price in whichever log holds the id (public.wa_status_update).
//       whatsapp.phone_number.quality_updated — public.hub_quality_update; below High → one alert and one email to the
//         active admins.
//       Anything else → acknowledged, logged by its type only. No log line carries a text, a name or a phone number.
//       The inbox (H3, 13 Nov 2026): after a guest message is stored, every answer staff held with «إرسال عند رد الضيف»
//       goes ONCE inside the window that message opened (public.hub_held_claim → sendSession → public.hub_send_finish)
//       — the quick reply «متابعة المحادثة» of hub_reply_ready is such a message too.
//   - pg_cron hub-inbox (every 2 minutes, public.hub_inbox_tick) → {action: 'hub-escalate'}: «محادثة بانتظار الرد» to the
//     branch's reception recipients for each conversation waiting past hub_escalate_min, once per waiting period
//     (public.hub_escalations_claim; hubWaitingMail — no guest words, no phone).
//   - pg_cron hub-expiry (daily 05:00 UTC, public.hub_expiry_tick) → {action: 'hub-expiry'} (H4, 14 Nov 2026): «تنبيهات مركز
//     الضيوف» — the cards and offers ending soon, one email to the active admins (public.hub_expiry_claim; hubExpiryMail).
//   - the dashboard (POST with the staff member's JWT; the dashboard's origins — _shared/cors.ts):
//       {action: 'test', id} — «إرسال تجربة لنفسي»: public.eyab_test_begin AS THE USER (eyab_wa edit, the user's own
//         number, 20 a day), then the real send of each language to that number;
//       {action: 'webhook-register'} — a system admin registers the webhook endpoint at YCloud (once; done 9 Nov 2026).
//     The real campaign send is the RPC public.eyab_send_begin (as the user): it queues and asks this function to drain.
//   - QA (header x-armada-test = BOOKING_TEST_TOKEN): {action: 'qa-send', template, branch, lang, to, name?, ref?, vars?}
//     — ONE real send of a template through the same builder and sender, logged is_test (the brief's test sends to
//     Ahmed's own number); {action: 'qa-hook', payload} — the webhook handler without the signature, on TEST profiles
//     only, every reply logged as 'test' (never sent), no media download, no quality write; {action: 'qa-drain'} — a drain.
// Secrets: YCLOUD_API_KEY, BOOKING_TEST_TOKEN, RESEND_API_KEY (the quality alert); SUPABASE_URL /
// SUPABASE_SERVICE_ROLE_KEY / SUPABASE_ANON_KEY (automatic). Deployed with verify_jwt = false (supabase/config.toml).
import content from '../booking-request/content.generated.json' with { type: 'json' };
import { waErrorCode } from '../booking-request/whatsapp.ts';
import { buttonsPayload, sendSession, textPayload, type WaResult } from '../booking-request/whatsapp-send.ts';
import { hubDataDeleteMail, hubExpiryMail, hubIngestFailedMail, hubQualityMail, hubWaitingMail } from '../booking-request/email.ts';
import { convAlertEmailsOn, emailAllowed } from '../_shared/hub/conv-alerts.ts';
import { ANSWER_BY_MS, HOOK_STATUS, createHookDoor, createReceipt } from '../_shared/hub/hook.ts';
import { canRetry, isLost, reportLost, storeGuestMessage, withRetry, type Lost } from '../_shared/hub/ingest.ts';
import { allowedOrigins, ALLOWED_HEADERS } from '../_shared/cors.ts';
import {
  EVENT_ECHO, EVENT_INBOUND, EVENT_QUALITY, EVENT_STATUS, HUB_EVENTS, MEDIA_MAX_BYTES, cancelQuestion, describe, e164, lateAction, mediaExt, parseEcho, parseInbound, parseQuality,
  parseStatus, route, type Inbound,
} from '../_shared/hub/webhook.ts';
import { autoPayload, cleanParam, replyLocale, verifySignature, type AutoMessage, type AutoTemplate, type Locale, type OfferVars } from './templates.ts';
import { drainReminders, drainStaff, emailReports, ensureTemplate, recordTiming, refreshDueTemplates, staffChat, type Call } from '../_shared/hub/staff-send.ts';
import { newTiming, stamp, timingKind } from '../_shared/hub/staff.ts';
import { typingUrl } from '../_shared/hub/send.ts';
import { staffVoiceText } from '../_shared/hub/staff-voice.ts';
import { openaiTranscribe } from '../_shared/hub/media.ts';
import { anthropicModel, creditWatch } from '../_shared/hub/model.ts';
import { CHECKOUT_TEMPLATE, checkoutPayload } from '../_shared/hub/departures.ts';
import { fixed, type Lang } from '../_shared/hub/copy.ts';
import { baseOf, extraDeletion, resolveExtra } from '../_shared/hub/lang.ts';
import { cancelConfirmations, cancelReply, cancelTeamReason, type CancelCandidate } from '../_shared/hub/cancel.ts';
import { notifyCancellation, notifyCancelRequest, notifyRefund } from '../booking-request/notify.ts';
import { longDate } from '../booking-request/email.ts';
import { branchName } from '../booking-request/whatsapp.ts';

const YCLOUD = 'https://api.ycloud.com/v2';
const TIMEOUT_MS = 8000;
const BUDGET_MS = 50_000;
const PACE_MS = 200;
const SENT = new Set(['accepted', 'sent', 'delivered', 'read']);
// a new registration subscribes to every event the router handles (the endpoint of 9 Nov 2026 gains the two hub events
// through hub-admin «تحديث أحداث الاستقبال»)
const EVENTS = HUB_EVENTS;
const AUTO = new Set<AutoTemplate>(['eyab_welcome', 'eyab_offer', 'arrival_reminder', 'stay_review']);
const ALERT_FROM = 'لوحة أرمادا ريزيدنس <no-reply@armadaresidence.com>';

const url = () => Deno.env.get('SUPABASE_URL') ?? '';
const serviceKey = () => Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const anonKey = () => Deno.env.get('SUPABASE_ANON_KEY') ?? '';

function cors(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') ?? '';
  return {
    'Access-Control-Allow-Origin': allowedOrigins.includes(origin) ? origin : allowedOrigins[0],
    'Access-Control-Allow-Headers': ALLOWED_HEADERS,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '600',
    'Vary': 'Origin',
  };
}
const json = (req: Request, status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

function same(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Rpc<T> = { ok: true; data: T } | { ok: false; status: number; message: string };
async function rpcWith<T>(name: string, args: Record<string, unknown>, apikey: string, bearer: string, within?: number): Promise<Rpc<T>> {
  try {
    const res = await fetch(`${url()}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: { apikey, Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
      ...(within ? { signal: AbortSignal.timeout(within) } : {}),
    });
    const text = await res.text();
    if (!res.ok) {
      let message = text.slice(0, 200);
      try {
        message = (JSON.parse(text) as { message?: string }).message ?? message;
      } catch { /* text */ }
      return { ok: false, status: res.status, message };
    }
    return { ok: true, data: (text ? JSON.parse(text) : null) as T };
  } catch (e) {
    return { ok: false, status: 0, message: String(e).slice(0, 200) };
  }
}
const rpc = <T>(name: string, args: Record<string, unknown>) => rpcWith<T>(name, args, serviceKey(), serviceKey());
const rpcAs = <T>(name: string, args: Record<string, unknown>, jwt: string) => rpcWith<T>(name, args, anonKey(), jwt);

// ───────────────────────────────────────────── sending ─────────────────────────────────────────────

interface Outcome { status: string; id: string | null; errorCode: string | null; error: string | null }

/** one YCloud sendDirectly (template or text); never throws */
async function ycloudSend(body: unknown): Promise<Outcome> {
  const key = Deno.env.get('YCLOUD_API_KEY');
  if (!key) return { status: 'failed', id: null, errorCode: 'not_configured', error: 'YCLOUD_API_KEY missing' };
  let res: Response;
  try {
    res = await fetch(`${YCLOUD}/whatsapp/messages/sendDirectly`, { method: 'POST', headers: { 'X-API-Key': key, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    return { status: 'failed', id: null, errorCode: (e as Error)?.name === 'TimeoutError' ? 'timeout' : 'network', error: String(e).slice(0, 400) };
  }
  const text = await res.text();
  let b: { id?: string; status?: string; errorCode?: string; errorMessage?: string; whatsappApiError?: unknown } = {};
  try {
    b = JSON.parse(text);
  } catch { /* not JSON */ }
  if (!res.ok) return { status: 'failed', id: null, errorCode: waErrorCode(res.status, text), error: text.slice(0, 400) };
  if (b.status === 'failed') {
    const detail = `${b.errorCode ?? ''} ${b.errorMessage ?? ''} ${b.whatsappApiError ? JSON.stringify(b.whatsappApiError) : ''}`.trim();
    return { status: 'failed', id: b.id ?? null, errorCode: waErrorCode(res.status, detail), error: detail.slice(0, 400) };
  }
  return { status: SENT.has(String(b.status)) ? String(b.status) : 'accepted', id: b.id ?? null, errorCode: null, error: null };
}

interface Claimed { table: 'whatsapp_messages' | 'eyab_messages'; id: string; template: AutoTemplate | 'optout_reply'; language: Locale; branch: string; ref?: string; name?: string; phone: string; is_test: boolean; vars?: OfferVars | null; campaign_id?: string | null;
  /** 27 Nov 2026: a TEST booking's reminder to the system admin's own number (a report recipient or «أرقام التجربة») is really sent, logged test */
  send_real?: boolean }

const branchNumber = (slug: string): string | null => (content.branches as { slug: string; whatsapp: string }[]).find((b) => b.slug === slug)?.whatsapp ?? null;

/** build → send (or, for a test row, only build — unless the claim says send_real) → record; never throws */
async function deliver(item: Claimed, test = item.is_test && !item.send_real): Promise<Outcome & { from: string | null }> {
  let payload;
  try {
    if (item.template === 'optout_reply') {
      // the reply of an unanswered «إلغاء» question (public.hub_cancel_word_tick): a plain text inside the window the
      // «إلغاء» opened, from the number the question went from
      const from = branchNumber(item.branch);
      if (!from) throw new Error('optout_reply: unknown branch');
      payload = { from, to: item.phone, type: 'text', externalId: item.id, text: { body: cleanParam(content.club_whatsapp[item.language === 'en' ? 'en' : 'ar'].optout_reply) } };
    } else {
      const m: AutoMessage = { template: item.template, locale: item.language, branch: item.branch, to: item.phone, logId: item.id, name: item.name, ref: item.ref, vars: item.vars ?? null, campaign: item.campaign_id ?? null };
      payload = autoPayload(content, m);
    }
  } catch (e) {
    const o = { status: 'failed', id: null, errorCode: 'payload', error: String(e).slice(0, 400), from: null };
    await rpc('wa_finish', { p_table: item.table, p_id: item.id, p_status: 'failed', p_ycloud_id: null, p_error_code: 'payload', p_error: o.error, p_from: null });
    return o;
  }
  const o = test ? { status: 'test', id: null, errorCode: null, error: null } : await ycloudSend(payload);
  const fin = await rpc('wa_finish', { p_table: item.table, p_id: item.id, p_status: o.status, p_ycloud_id: o.id, p_error_code: o.errorCode, p_error: o.error, p_from: payload.from });
  if (!fin.ok) console.error('wa-automation: finish failed', item.table, item.id, fin.status, fin.message);
  console.log(`wa-automation ${item.template} ${o.status}`, item.language, item.branch, o.id ? `id=${o.id}` : '', o.errorCode ?? '', test ? 'TEST' : '');
  return { ...o, from: payload.from };
}

interface DepClaimed { id: string; kind: 'check' | 'review'; branch: string; language: Locale; phone: string; first_name: string; ref: string; is_test: boolean; channel_id: string | null; waba_id: string | null }

/** H9: one departure check (stay_checkout_check — its status and body read back from YCloud first, in that language) or one
 *  review request of «قائمة المغادرين» (stay_review, unchanged); the outcome recorded (public.hub_departure_finish) */
async function deliverDeparture(it: DepClaimed, ready: Map<string, { ok: boolean; reason: string | null }>, test = it.is_test): Promise<string> {
  let status = 'failed';
  let pid: string | null = null;
  let code: string | null = null;
  try {
    let payload: unknown = null;
    if (it.kind === 'check') {
      const key = `${it.channel_id}|${it.language}`;
      if (!test && !ready.has(key)) {
        ready.set(key, it.channel_id ? await ensureTemplate(call, { channel_id: it.channel_id, waba_id: it.waba_id, template: CHECKOUT_TEMPLATE, language: it.language })
          : { ok: false, reason: 'template_unread' });
      }
      const r0 = test ? { ok: true, reason: null } : ready.get(key)!;
      if (!r0.ok) {
        status = 'skipped';
        code = r0.reason;
      } else payload = checkoutPayload(content, { branch: it.branch, language: it.language, phone: it.phone, id: it.id }, it.id);
    } else {
      payload = autoPayload(content, { template: 'stay_review', locale: it.language, branch: it.branch, to: it.phone, logId: it.id, name: it.first_name });
    }
    if (payload) {
      const o = test ? { status: 'test', id: null, errorCode: null, error: null } : await ycloudSend(payload);
      status = o.status;
      pid = o.id;
      code = o.errorCode;
    }
  } catch (e) {
    console.error('wa-automation: departure payload refused', it.kind, String((e as Error)?.message ?? e).slice(0, 80));
    status = 'failed';
    code = 'payload';
  }
  const f = await rpc('hub_departure_finish', { p_id: it.id, p_kind: it.kind, p_status: status, p_ycloud_id: pid, p_error_code: code });
  if (!f.ok) console.error('wa-automation: departure outcome not recorded', f.status);
  console.log(`wa-automation: departure ${it.kind} ${status}`, it.language, it.branch, code ?? '', test ? 'TEST' : '');
  return status;
}

/** send what is queued until nothing is left or the time budget is spent */
async function drain(): Promise<{ sent: number; failed: number; rounds: number }> {
  const start = Date.now();
  let sent = 0, failed = 0, rounds = 0;
  const ready = new Map<string, { ok: boolean; reason: string | null }>();
  while (Date.now() - start < BUDGET_MS) {
    const r = await rpc<Claimed[]>('wa_claim', { p_limit: 20 });
    // H9: the departure checks (09:30) and the list's review requests, judged by the shared limit in their claim
    const dq = await rpc<DepClaimed[]>('hub_departures_claim', { p_limit: 20, p_test: false });
    rounds++;
    if (!r.ok) console.error('wa-automation: claim failed', r.status, r.message);
    if (!dq.ok) console.error('wa-automation: departures claim failed', dq.status, dq.message.slice(0, 120));
    const items = r.ok ? r.data ?? [] : [];
    const deps = dq.ok ? dq.data ?? [] : [];
    if (!items.length && !deps.length) break;
    for (const item of items) {
      const o = await deliver(item);
      if (o.status === 'failed') failed++;
      else sent++;
      await sleep(PACE_MS);
      if (Date.now() - start > BUDGET_MS) break;
    }
    for (const it of deps) {
      const st = await deliverDeparture(it, ready);
      if (st === 'failed') failed++;
      else sent++;
      await sleep(PACE_MS);
      if (Date.now() - start > BUDGET_MS) break;
    }
  }
  if (sent || failed) console.log('wa-automation: drain', `sent=${sent}`, `failed=${failed}`, `rounds=${rounds}`);
  return { sent, failed, rounds };
}

// ───────────────────────────────────────────── the webhook: the router ─────────────────────────────────────────────

const branchOfNumber = (to: string | null): string | null => (content.branches as { slug: string; whatsapp: string }[]).find((b) => b.whatsapp === to)?.slug ?? null;
/** the guest's 24-hour window: their message + 24 h (spec §6.3) */
const windowOf = (sentAt: string | null) => (sentAt ? Date.parse(sentAt) : Date.now()) + 24 * 3600 * 1000;

/** the opt-out as it has worked since 9 Nov 2026: stopped on the profile; the first time, ONE plain reply */
async function optOut(m: Inbound, branch: string, test: boolean): Promise<Record<string, unknown>> {
  const r = await rpc<{ ok: boolean; changed: boolean; profile_id: string }>('wa_opt_out', { p_phone: m.from, p_test: test });
  if (!r.ok) {
    console.error('wa-automation: opt-out store failed', r.status, r.message);
    return { kind: 'optout', ok: false };
  }
  console.log('wa-automation: opt-out', branch, r.data.changed ? 'stopped' : 'already stopped', test ? 'TEST' : '');
  if (!r.data.changed) return { kind: 'optout', ok: true, changed: false };
  return { kind: 'optout', ok: true, changed: true, reply: await optOutReply(r.data.profile_id, m, branch, replyLocale(m.text), test) };
}
/** ONE plain reply, inside the window the guest's own message opened, from the number they wrote to */
async function optOutReply(profileId: string, m: Inbound, branch: string, L: Locale, test: boolean): Promise<string> {
  const log = await rpc<string>('wa_log', { p: { table: 'eyab_messages', template: 'optout_reply', profile_id: profileId, language: L, branch, is_test: test, trigger: 'webhook' } });
  const body = { from: m.to, to: m.from, type: 'text', text: { body: cleanParam(content.club_whatsapp[L].optout_reply) } };
  const o = test ? { status: 'test', id: null, errorCode: null, error: null } : await ycloudSend(body);
  if (log.ok) await rpc('wa_finish', { p_table: 'eyab_messages', p_id: log.data, p_status: o.status, p_ycloud_id: o.id, p_error_code: o.errorCode, p_error: o.error, p_from: m.to });
  return o.status;
}

/** an inbound message's media file from YCloud (the key to YCloud's own hosts only); null when it cannot be fetched */
async function downloadMedia(m: Inbound): Promise<{ buf: Uint8Array<ArrayBuffer>; mime: string } | null> {
  if (!m.media?.link) return null;
  const link = new URL(m.media.link);
  if (link.protocol !== 'https:') return null;
  const key = Deno.env.get('YCLOUD_API_KEY');
  const headers: Record<string, string> = key && (link.hostname === 'ycloud.com' || link.hostname.endsWith('.ycloud.com')) ? { 'X-API-Key': key } : {};
  const res = await fetch(link, { headers, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) {
    console.warn('wa-automation: media download refused', res.status);
    return null;
  }
  const len = Number(res.headers.get('content-length') ?? 0);
  if (len > MEDIA_MAX_BYTES) return null;
  const buf = new Uint8Array(await res.arrayBuffer());
  if (!buf.length || buf.length > MEDIA_MAX_BYTES) return null;
  return { buf, mime: (m.media.mime ?? res.headers.get('content-type') ?? 'application/octet-stream').split(';')[0].trim() };
}

/** a media file of an inbound message → hub-media (only while stored; never in test mode); never throws */
async function storeMedia(m: Inbound, unit: string, conversation: string, message: string): Promise<boolean> {
  try {
    const got = await downloadMedia(m);
    if (!got) return false;
    const { buf, mime } = got;
    const path = `${unit}/${conversation}/${message}.${mediaExt(mime)}`;
    const up = await fetch(`${url()}/storage/v1/object/hub-media/${path}`, {
      method: 'POST',
      headers: { apikey: serviceKey(), Authorization: `Bearer ${serviceKey()}`, 'Content-Type': mime, 'x-upsert': 'true' },
      body: buf,
    });
    if (!up.ok) {
      console.error('wa-automation: media upload failed', up.status);
      return false;
    }
    const set = await rpc('hub_media_set', { p_message: message, p_path: path, p_mime: mime, p_size: buf.length });
    return set.ok;
  } catch (e) {
    console.error('wa-automation: media store failed', String(e).slice(0, 200));
    return false;
  }
}

/** the answers staff held for this conversation (H3): claimed once by the database, each sent inside the new window */
async function releaseHeld(conversation: string): Promise<number> {
  const c = await rpc<{ ok: boolean; messages: { id: string; body: string }[]; from?: string; to?: string; window_expires_at?: string; test?: boolean; reason?: string }>(
    'hub_held_claim', { p_conversation: conversation });
  if (!c.ok) {
    console.error('wa-automation: held claim failed', c.status, c.message.slice(0, 120));
    return 0;
  }
  if (c.data.reason) console.log('wa-automation: held answers not sent —', c.data.reason);
  let n = 0;
  for (const h of c.data.messages ?? []) {
    let r: WaResult;
    try {
      r = await sendSession({ payload: textPayload(c.data.from!, c.data.to!, h.body, h.id), windowExpiresAt: c.data.window_expires_at ?? null, test: !!c.data.test, log: null });
    } catch (e) {
      console.error('wa-automation: held payload refused', String(e).slice(0, 120));
      r = { accepted: false, status: 'failed', messageId: null, errorCode: 'payload' };
    }
    const f = await rpc('hub_send_finish', { p_message: h.id, p_status: r.accepted ? r.status : 'failed', p_ycloud_id: r.messageId, p_error_code: r.errorCode, p_attempts: r.attempts ?? 1, p_error_detail: r.detail ?? null});
    if (!f.ok) console.error('wa-automation: held outcome not recorded', f.status);
    if (r.accepted) n++;
  }
  if (n) console.log('wa-automation: held answers sent', `n=${n}`);
  return n;
}

/** Guest Hub H5: queue the assistant's turn and ask hub-agent to run it (the one-minute sweep catches a missed call). `replyOnly`: '' when the
 *  assistant will not reply to it (off, or a colleague has the conversation) — the caller answers itself */
async function queueTurn(conversation: string, message: string, test: boolean, replyOnly = false): Promise<string> {
  const { r: q } = await withRetry<{ queued: boolean; kind?: string; joined?: boolean; turn_id?: string; reason?: string; standby_until?: string | null; woke?: boolean }>(rpc, 'hub_turn_queue', { p_conversation: conversation, p_message: message });
  if (!q.ok) {
    console.error('wa-automation: turn queue failed', q.status, q.message.slice(0, 120));
    if (replyOnly) return '';
    return 'error';
  }
  if (replyOnly && (!q.data.queued || q.data.kind === 'tag')) return '';
  if (!q.data.queued) return q.data.reason ?? 'not_queued';
  // a message that joined a pending turn: the call made for that turn will run it
  // (a tap on our own button that ended a wait of «وضع الاستعداد» is the exception: it runs now)
  if ((q.data.joined && !q.data.woke) || !q.data.turn_id || test) return q.data.joined ? (q.data.standby_until ? 'standby' : 'joined') : 'queued';
  // «وضع الاستعداد» (16 Nov 2026): the turn waits minutes for a staff reply first — no call now (nothing marks the message
  // read); pg_cron hub-standby asks hub-agent for it when the wait ends
  if (q.data.standby_until) return 'standby';
  const tok = await rpc<string>('hub_agent_token', {});
  if (!tok.ok || !tok.data) return 'queued';
  try {
    await fetch(`${url()}/functions/v1/hub-agent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-armada-agent': tok.data },
      body: JSON.stringify({ action: 'run', turn: q.data.turn_id }),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // the sweep (pg_cron hub-agent, every minute) runs it
  }
  return 'queued';
}

/** H6c: a database call that throws (the shared staff sender's shape) */
const call: Call = async <T,>(name: string, args: Record<string, unknown>): Promise<T> => {
  const r = await rpc<T>(name, args);
  if (!r.ok) throw new Error(`${name} ${r.status} ${r.message.slice(0, 120)}`);
  return r.data;
};
/** the staff path's model — the credit hold (29 Nov 2026): a credit answer opens it (hub-agent's sweep sends the notice) */
const hubModel = () => creditWatch(anthropicModel(Deno.env.get('ANTHROPIC_API_KEY') ?? ''), () => call('hub_api_credit_mark', { p_exhausted: true }));

/** H6c: the staff alerts and daily reports waiting, then the reports' email archive (pg_cron hub-team, «إرسال تجربة لي») */
async function staffQueue(): Promise<Record<string, unknown>> {
  // 15 Nov 2026 (Ahmed): the hub templates' status read again from YCloud once a day (and right before a send when missing,
  // not «معتمد» or different — ensureTemplate), so an approval at Meta is never missed
  const templates = await refreshDueTemplates(call).catch(() => 0);
  const d = await drainStaff(call, content);
  // H9 fix 1 (16 Nov 2026): the reminders that today's «قائمة المغادرين» is missing, and the thank-you after the upload
  const reminders = await drainReminders(call, content, hubModel()).catch((e) => {
    console.error('wa-automation: reminders failed', String(e).slice(0, 120));
    return { sent: 0, skipped: 0, failed: 0 };
  });
  const emails = await emailReports(call, content, sendAdminMail);
  return { ...d, reminders, emails, templates };
}

/** an ISO time from YCloud's field, or null */
const isoOf = (v: unknown): string | null => {
  const t = Date.parse(String(v ?? ''));
  return Number.isFinite(t) && v ? new Date(t).toISOString() : null;
};

/** H9 fix 4: YCloud's typing indicator for a colleague's message (it marks it read) — at once, best effort */
async function staffTyping(id: string | null | undefined): Promise<boolean> {
  const key = Deno.env.get('YCLOUD_API_KEY');
  if (!id || !key) return false;
  try {
    const res = await fetch(typingUrl(id), { method: 'POST', headers: { 'X-API-Key': key, Accept: 'application/json' }, signal: AbortSignal.timeout(4000) });
    if (!res.ok) console.warn('wa-automation: staff typing refused', res.status);
    return res.ok;
  } catch {
    console.warn('wa-automation: staff typing unreachable');
    return false;
  }
}

// deno-lint-ignore no-explicit-any
async function handleInbound(ev: any, test: boolean, meta: HookMeta): Promise<Record<string, unknown>> {
  const picked = new Date();
  const m = parseInbound(ev?.whatsappInboundMessage);
  if (m.referral) console.log('wa-automation: referral', describe(ev));
  // H11 (24 Nov 2026 — six messages of 20 Nov 21:03–21:07 Riyadh reached this endpoint 36.5 minutes after WhatsApp sent
  // them, in order, on both numbers, while the database and every schedule ran): a late delivery is logged (minutes and the
  // branch only), so the next one is seen the same day
  if (m.sentAt) {
    const lag = (picked.getTime() - Date.parse(m.sentAt)) / 60_000;
    const lateAt = branchOfNumber(m.to ?? '') ?? 'unknown';
    if (lag > 5) console.warn('wa-automation: inbound delivered late', Math.round(lag), 'min', lateAt);
  }
  // H6c (Ahmed, 15 Nov 2026): a number in «فريق الاستقبال» or the report list is never a guest — no episode, no opt-out
  // words, no marketing: the colleague chat answers it (unless its «يُعامَل كضيف للتجربة» is on)
  if (m.from && m.to) {
    const { r: who } = await withRetry<{ kind: string; test_as_guest: boolean } | null>(rpc, 'hub_staff_number', { p_phone: m.from }, undefined, meta.late);
    if (!who.ok) {
      console.error('wa-automation: staff lookup failed', who.status);
      // 27 Dec 2026: the database does not answer → YCloud delivers the message again; it is never taken for a guest's by guess
      if (canRetry(who.status, who.message)) {
        meta.settle?.(false);
        return { kind: 'inbound', stored: false, reason: 'lookup' };
      }
    } else if (who.data && !who.data.test_as_guest) {
      // H9 fix 4 (Ahmed, 18 Nov 2026): the stage times of this message (times and ids only), and «يكتب…» at once
      const T = newTiming(timingKind(m.kind), isoOf(ev?.whatsappInboundMessage?.sendTime), isoOf(ev?.createTime), meta.received_at);
      stamp(T, 'picked', picked);
      stamp(T, 'lookup');
      const typed = !test && m.id ? staffTyping(m.id).then((ok) => { if (ok) stamp(T, 'typing'); }) : Promise.resolve();
      // H9 fix 3 (Ahmed, 17 Nov 2026): a staff or management voice note — transcribed (the unit's daily minutes), then its
      // transcript is the colleague's text on the staff path; one that cannot be heard gets «اكتبها لي»
      let voice: { text: string; seconds: number } | null = null;
      let voiceFailed = false;
      if (m.kind === 'audio') {
        const gate = await rpc<{ ok: boolean; left_seconds?: number; model?: string }>('hub_staff_voice_gate', { p_channel: m.to });
        // 27 Dec 2026: hearing a voice note takes longer than YCloud waits — the database answering here is the answer
        meta.settle?.(gate.ok || !canRetry(gate.status, gate.message));
        if (!gate.ok && canRetry(gate.status, gate.message)) return { kind: 'staff', handled: false, reason: 'gate' };
        const got = await downloadMedia(m).catch(() => null);
        const v = await staffVoiceText({ bytes: got?.buf ?? null, mime: got?.mime ?? 'audio/ogg', leftSeconds: gate.ok && gate.data?.ok ? Number(gate.data.left_seconds ?? 0) : 0,
          model: String(gate.ok ? gate.data?.model ?? 'gpt-transcribe' : 'gpt-transcribe'), transcribe: openaiTranscribe(Deno.env.get('OPENAI_API_KEY') ?? '') });
        if (v.seconds > 0 && (v.ok || (v.reason !== 'capped' && v.reason !== 'too_long' && v.reason !== 'download'))) await rpc('hub_staff_voice_add', { p_channel: m.to, p_seconds: v.seconds, p_test: test });
        if (v.ok) voice = { text: v.text, seconds: v.seconds };
        else voiceFailed = true;
        console.log('wa-automation: staff voice', v.ok ? 'transcribed' : v.reason);
        stamp(T, 'voice');
      } else if (m.kind !== 'text' && m.kind !== 'interactive' && m.kind !== 'button_reply') return { kind: 'staff', handled: false, message_kind: m.kind };
      // the colleague's message is stored by the chat's first call: YCloud is answered then
      const watched: Call = async <T,>(name: string, args: Record<string, unknown>): Promise<T> => {
        const got = await call<T>(name, args);
        if (name === 'hub_staff_chat_begin') meta.settle?.(true);
        return got;
      };
      const model = hubModel();
      const r = await staffChat(watched, content, model, { from: m.from, to: m.to, text: voice ? voice.text : m.text, id: m.id ?? '', sentAt: m.sentAt, kind: m.kind, buttonId: m.buttonId,
        audioSeconds: voice?.seconds ?? null, voiceFailed, timing: T }, test).catch((e) => {
        console.error('wa-automation: staff chat failed', String(e).slice(0, 120));
        meta.settle?.(false); // before its first call was stored; after it the first word counts
        return { staff: true, error: true };
      });
      await typed;
      if (meta.ack_at) T.stages.ack = meta.ack_at;
      await recordTiming(call, T, test);
      return { kind: 'staff', ...r };
    }
  }
  // 0. storage — only while «تخزين المحادثات» is on (the RPC decides; nothing is stored otherwise)
  let stored = false;
  let convId: string | null = null;
  let msgId: string | null = null;
  if (m.id && m.from && m.to) {
    // 24 Dec 2026 (Ahmed): a collision with an assistant turn being saved is tried again (_shared/hub/ingest.ts); every try
    // failed → the system admin is told, so the message is looked up on the branch's phone
    type Stored = { stored: boolean; reason?: string; late?: boolean; conversation_id?: string; message_id?: string; unit?: string; media_wanted?: boolean };
    const { r: ing, attempts } = await storeGuestMessage<Stored>(rpc, 'hub_ingest_inbound', {
      channel: m.to, phone: m.from, provider_id: m.id, sent_at: m.sentAt, kind: m.kind, body: m.text || null, payload: m.payload,
      media: m.media ? { id: m.media.id, mime: m.media.mime } : null, profile_name: m.profileName, referral: m.referral, is_test: test,
    }, { kind: 'whatsapp', channel: m.to, id: m.id }, undefined, meta.late);
    if (ing.ok && attempts > 1) console.log('wa-automation: hub ingest stored after', attempts, 'tries');
    if (!ing.ok) {
      console.error('wa-automation: hub ingest failed', ing.status, ing.message.slice(0, 120), `tries=${attempts}`);
      // 27 Dec 2026: not stored → YCloud is told so and delivers it again; nothing below runs on a message nobody has. The
      // admins are told once another delivery did not help (isLost)
      meta.settle?.(false);
      if (isLost(ing.status, ing.message, m.sentAt ?? null)) await alertLost({ kind: 'whatsapp', channel: m.to, id: m.id, sent_at: m.sentAt ?? null, attempts, status: ing.status, message: ing.message, test });
      // a refusal no other delivery cures: a wish to stop the offers is honoured all the same (its reply goes once)
      const at = branchOfNumber(m.to);
      if (at && !canRetry(ing.status, ing.message) && route(m, content.club_whatsapp).kind === 'optout') {
        // the database refused it, so its own answer to «late» is not known: the setting's default (15 minutes)
        if (m.sentAt && Date.now() - Date.parse(m.sentAt) > 15 * 60_000) await lateOptOut(m, false, null, test);
        else await optOut(m, at, test);
      }
      return { kind: 'inbound', stored: false, reason: 'not_stored' };
    }
    let row: Stored | null = ing.data.stored ? ing.data : null;
    const again = !row && ing.data.reason === 'duplicate';
    if (again) {
      const f = await rpc<Stored | null>('hub_ingest_found', { p_kind: 'whatsapp', p_channel: m.to, p_provider_id: m.id });
      if (f.ok && f.data?.stored) row = f.data;
    }
    meta.settle?.(true); // stored (or nothing to store: the switch off, an unknown number): YCloud is answered now
    if (row?.message_id) {
      // delivered again: everything below runs once, for the delivery that takes it (public.hub_inbound_claim) — also for a
      // message an earlier delivery stored without living long enough to handle it
      const first = await rpc<boolean>('hub_inbound_claim', { p_message: row.message_id });
      if (first.ok ? !first.data : again) return { kind: 'inbound', stored: false, duplicate: true };
      if (again) console.log('wa-automation: a stored message nobody handled, taken by a later delivery');
      stored = true;
      convId = row.conversation_id ?? null;
      msgId = row.message_id;
      if (row.media_wanted && !test && row.unit && convId) await storeMedia(m, row.unit, convId, row.message_id);
      // 27 Dec 2026 (Ahmed): a late message is stored for the team; nothing below — the held answers, the assistant's turn, the
      // buttons, the questions — ever runs on it
      if (row.late) return await lateInbound(m, convId, msgId, test);
      // «إرسال عند رد الضيف» (H3): the guest wrote — the held answers go now, once
      if (convId) await releaseHeld(convId);
    } else if (again) {
      return { kind: 'inbound', stored: false, duplicate: true };
    } else if (ing.data.late) return await lateInbound(m, null, null, test); // «تخزين المحادثات» off: the same rule
  }
  // 1–3. the route (spec §3.7: a hub button by its id, then the opt-out words, then the typed «إلغاء»)
  const r = route(m, content.club_whatsapp);
  // H9: «سأغادر في موعدي» / «أرغب في التمديد» of the departure check (a service message: the offers opt-out never stops it)
  if (r.kind === 'departure_answer') {
    // 2 Jan 2027 (Ahmed — extension quotes): «أرغب في التمديد» is the engine's turn — it knows the guest's own booking, asks only what the
    // price of the extra nights needs, and records the answer with its reply (finish.departure); the assistant off or a colleague in the
    // conversation: answered here as before
    if (r.choice === 'extend' && stored && convId && msgId) {
      const turn = await queueTurn(convId, msgId, test, true);
      if (turn) return { kind: 'departure_answer', choice: r.choice, stored, turn };
    }
    const done = await departureAnswer(m, r.choice, r.id, convId, test);
    if (done) return { kind: 'departure_answer', choice: r.choice, stored, ...done };
    // nothing waits for that answer (an old check, another number): the message goes on as any other
  }
  // S6 (Ahmed, 25 Nov 2026): «احذف بياناتي» — the request (the stored conversation, or the phone while storage is off),
  // the fixed acknowledgement (copy.md §4.6) from the number written to, ONE email to the admins; no assistant turn
  // 24 Dec 2026: «padam data saya» / «hapus data saya» too, only while «اللغات الإضافية» is on
  const xl = r.kind === 'none' && m.kind === 'text' && extraDeletion(m.text ?? '') && (await extraLanguagesOn()) ? resolveExtra([String(m.text)], 'other:id', null) : null;
  if (r.kind === 'data_delete' || xl) {
    if (!m.from || !m.to) return { kind: 'data_delete', created: false, stored };
    const d = await dataDeleteRequest(m, convId, test);
    const L: Lang = xl ?? replyLocale(m.text);
    const ack = await sendSession({ payload: textPayload(m.to, m.from, fixed('data_delete_ack', L)), windowExpiresAt: windowOf(m.sentAt), test, log: null })
      .catch(() => ({ status: 'failed' }));
    console.log('wa-automation: data deletion request', d, ack.status, test ? 'TEST' : '');
    return { kind: 'data_delete', created: d === 'created', stored };
  }
  // 6 Dec 2026 (Ahmed): «نعم، ألغِ الحجز» / «لا، أبقِ الحجز» under the cancellation confirmation — by its id, never the model
  if (r.kind === 'cancel_confirm') {
    if (!m.from || !m.to) return { kind: 'cancel_confirm', ok: false, stored };
    return { ...(await cancelConfirm(m, r.choice, r.ref, r.lang ?? replyLocale(m.text), convId, test)), stored };
  }
  if (r.kind === 'none' || r.kind === 'hub_button' || r.kind === 'departure_answer') {
    // the assistant's turn (H5): after the «إلغاء» handling above, only for a stored message, only while «المساعد يعمل»
    // is on and the unit's mode is not «متوقف» (public.hub_turn_queue decides); hub-agent runs it after the burst
    const turn = stored && convId && msgId ? await queueTurn(convId, msgId, test) : null;
    return { kind: 'inbound', stored, route: r.kind, ...(turn ? { turn } : {}) };
  }
  const branch = branchOfNumber(m.to);
  if (!m.from || !branch) {
    console.warn('wa-automation: a reply from an unknown number pair — ignored');
    return { kind: r.kind, ok: false, stored };
  }
  if (r.kind === 'optout') return { ...(await optOut(m, branch, test)), stored };
  if (r.kind === 'cancel_word') {
    const L = replyLocale(m.text);
    const s = await rpc<{ active: boolean; started?: boolean; profile_id?: string; log_id?: string }>('hub_cancel_word_start', { p_phone: m.from, p_branch: branch, p_language: L, p_test: test });
    if (!s.ok) {
      // the question could not be stored: today's opt-out, so a «إلغاء» is never lost
      console.error('wa-automation: cancel-word start failed', s.status, s.message.slice(0, 120));
      return { ...(await optOut(m, branch, test)), stored };
    }
    if (!s.data.active) return { ...(await optOut(m, branch, test)), stored, cancel_word: 'no_active_booking' };
    if (!s.data.started) return { kind: 'cancel_word', active: true, started: false, stored };
    const q = cancelQuestion(content.club_whatsapp, L);
    const sent = await sendSession({
      payload: buttonsPayload(m.to!, m.from, q.body, q.buttons, s.data.log_id),
      windowExpiresAt: windowOf(m.sentAt),
      test,
      log: s.data.log_id ? { table: 'eyab_messages', id: s.data.log_id } : null,
    });
    console.log('wa-automation: cancel-word question', branch, sent.status, test ? 'TEST' : '');
    return { kind: 'cancel_word', active: true, started: true, question: sent.status, stored };
  }
  // cancel_answer
  const L = replyLocale(m.text);
  // 6 Dec 2026 (Ahmed): «إلغاء حجزي» while the guest has a booking of their own number to cancel → the confirmation with
  // its buttons (one per booking, at most three), no hand-off; the question cleared and the hold lifted as before
  if (r.choice === 'booking') {
    const cands = await cancelCandidates(m.from, test);
    if (cands.length) {
      const c = await rpc<{ ok: boolean; resolved: boolean }>('hub_cancel_word_clear', { p_phone: m.from, p_test: test, p_only_pending: r.typed });
      if (!c.ok) console.error('wa-automation: cancel-word clear failed', c.status, c.message.slice(0, 120));
      else if (r.typed && !c.data.resolved) return { kind: 'cancel_answer', choice: 'booking', resolved: false, stored };
      const sent = await sendCancelConfirmations(m, cands, L, convId, test);
      return { kind: 'cancel_answer', choice: 'booking', resolved: true, confirmations: sent, stored };
    }
  }
  const a = await rpc<{ resolved: boolean; skipped?: boolean; changed?: boolean; profile_id?: string; log_id?: string; handed_off?: boolean }>('hub_cancel_word_resolve', {
    p_phone: m.from, p_choice: r.choice, p_channel: m.to, p_language: L, p_test: test, p_only_pending: r.typed,
  });
  if (!a.ok) {
    console.error('wa-automation: cancel-word answer failed', a.status, a.message.slice(0, 120));
    return { kind: 'cancel_answer', ok: false, stored };
  }
  console.log('wa-automation: cancel-word answer', r.choice, a.data.resolved ? 'resolved' : 'nothing waiting', test ? 'TEST' : '');
  if (r.choice === 'offers') {
    const reply = a.data.changed && a.data.profile_id ? await optOutReply(a.data.profile_id, m, branch, L, test) : null;
    return { kind: 'cancel_answer', choice: 'offers', resolved: a.data.resolved, changed: !!a.data.changed, reply, stored };
  }
  if (!a.data.resolved || !a.data.log_id) return { kind: 'cancel_answer', choice: 'booking', resolved: false, stored };
  const notice = await sendSession({
    payload: textPayload(m.to!, m.from, String(content.club_whatsapp[L].cancel_booking_notice), a.data.log_id),
    windowExpiresAt: windowOf(m.sentAt),
    test,
    log: { table: 'eyab_messages', id: a.data.log_id },
  });
  return { kind: 'cancel_answer', choice: 'booking', resolved: true, notice: notice.status, handed_off: !!a.data.handed_off, stored };
}

/** 27 Dec 2026: the offers stop, silently (public.hub_late_optout: a typed «إلغاء» only for a guest without a booking then or
 *  now; never when the guest asked for them again after it) */
async function lateOptOut(m: Inbound, cancelWord: boolean, message: string | null, test: boolean): Promise<string> {
  const { r } = await withRetry<{ honoured: boolean; changed?: boolean; reason?: string }>(rpc, 'hub_late_optout', { p_phone: m.from, p_at: m.sentAt, p_cancel_word: cancelWord, p_test: test, p_message: message });
  if (!r.ok) {
    console.error('wa-automation: late opt-out failed', r.status, r.message.slice(0, 120));
    return 'failed';
  }
  return r.data.honoured ? (r.data.changed ? 'stopped' : 'already stopped') : r.data.reason ?? 'not honoured';
}

/** a message that reached us late (webhook.ts lateAction): stored and marked by the database, which also decides who waits for
 *  whom; nothing is sent to the guest */
async function lateInbound(m: Inbound, convId: string | null, msgId: string | null, test: boolean): Promise<Record<string, unknown>> {
  const r = route(m, content.club_whatsapp);
  const extra = r.kind === 'none' && m.kind === 'text' && extraDeletion(m.text ?? '') && (await extraLanguagesOn());
  const action = extra ? 'data_delete' : lateAction(r);
  let done = 'stored';
  if (action === 'optout' || action === 'cancel_word') done = await lateOptOut(m, action === 'cancel_word', msgId, test);
  else if (action === 'data_delete') done = await dataDeleteRequest(m, convId, test);
  const at = branchOfNumber(m.to) ?? 'unknown';
  console.log('wa-automation: late message', at, r.kind, action, done, test ? 'TEST' : '');
  return { kind: 'late', stored: !!msgId, route: r.kind, action, done };
}

/** «احذف بياناتي»: the request recorded and ONE email to the admins */
async function dataDeleteRequest(m: Inbound, convId: string | null, test: boolean): Promise<'created' | 'open' | 'failed'> {
  const d = await rpc<{ created: boolean; request_id?: string; recipients?: string[]; reason?: string }>('hub_data_delete_request', {
    p: convId ? { conversation: convId, kind: 'whatsapp', is_test: test } : { phone: m.from, kind: 'whatsapp', is_test: test },
  });
  if (d.ok && d.data.created && !test) {
    const ok = await sendAdminMail(d.data.recipients ?? [], hubDataDeleteMail(content, { channel: 'whatsapp', at: new Date().toISOString() }));
    if (ok && d.data.request_id) await rpc('hub_data_delete_emailed', { p_request: d.data.request_id });
  }
  return d.ok ? (d.data.created ? 'created' : 'open') : 'failed';
}

/** the guest's own bookings the assistant may cancel or ask to cancel (public.hub_cancel_candidates), a pending request left out */
async function cancelCandidates(phone: string, test: boolean): Promise<CancelCandidate[]> {
  const r = await rpc<CancelCandidate[]>('hub_cancel_candidates', { p_phone: phone, p_test: test });
  if (!r.ok) {
    console.error('wa-automation: cancel candidates failed', r.status, r.message.slice(0, 120));
    return [];
  }
  return (r.data ?? []).filter((c) => !c.pending);
}

/** the switch «اللغات الإضافية (ماليزي وإندونيسي)» — read only for a message that asks for a deletion in one of the two */
const extraLanguagesOn = async (): Promise<boolean> => {
  const r = await rpc<boolean>('hub_extra_languages_on', {}).catch(() => null);
  return !!r?.ok && r.data === true;
};

/** a fixed line of ours inside the window, recorded in the conversation first (so «المحادثات» shows it and it is never a staff reply) */
async function sendFixed(m: Inbound, key: string, payload: ReturnType<typeof textPayload>, body: string, L: Lang, conversation: string | null, test: boolean): Promise<string> {
  const row = conversation ? await rpc<string | null>('hub_social_fixed_begin', { p_conversation: conversation, p_key: key, p_body: body, p_language: baseOf(L), p_is_test: test }) : null;
  const r = await sendSession({ payload, windowExpiresAt: windowOf(m.sentAt), test, log: null }).catch(() => ({ accepted: false, status: 'failed', messageId: null, errorCode: 'exception' }) as WaResult);
  if (row?.ok && row.data) await rpc('hub_social_fixed_done', { p_message: row.data, p_status: r.accepted ? r.status : 'failed', p_mid: r.messageId, p_error: r.errorCode });
  return r.status;
}

/** the cancellation confirmation: ONE message per booking with «نعم، ألغِ الحجز» / «لا، أبقِ الحجز» (copy.md §4.10) */
async function sendCancelConfirmations(m: Inbound, cands: CancelCandidate[], L: Locale, conversation: string | null, test: boolean): Promise<string[]> {
  const out: string[] = [];
  const list = cancelConfirmations(cands, L, (slug, l) => branchName(content, slug, baseOf(l)), (iso, l) => longDate(content, iso, baseOf(l)));
  for (const c of list) {
    out.push(await sendFixed(m, 'cancel_confirm_q', buttonsPayload(m.to!, m.from!, c.body, c.buttons), c.body, L, conversation, test));
  }
  console.log('wa-automation: cancel confirmations', out.length, out.join(','), test ? 'TEST' : '');
  return out;
}

/** the conversation to «بانتظار موظف» (the columns hub_cancel_word_resolve writes; the triggers open the hand-off and its alert). One already with
 *  the team keeps its hand-off and takes the reason — a cancellation or a refund is never released by itself (internal.hub_person_only) */
async function toTeam(conversation: string, reason: 'cancel_booking' | 'payment'): Promise<boolean> {
  const H = { apikey: serviceKey(), Authorization: `Bearer ${serviceKey()}`, 'Content-Type': 'application/json' };
  const at = `${url()}/rest/v1/hub_conversations?id=eq.${encodeURIComponent(conversation)}&state=neq.closed`;
  const r = await fetch(`${at}&select=state,is_test,waiting_since`, { headers: H, signal: AbortSignal.timeout(5000) });
  const c = r.ok ? ((await r.json()) as { state: string; is_test: boolean; waiting_since: string | null }[])[0] : undefined;
  if (!c) return false;
  const now = new Date().toISOString();
  const was = ['new', 'inquiry', 'collecting', 'quoted', 'awaiting_confirmation', 'booked'].includes(c.state) ? { state_before_human: c.state } : {};
  const w = await fetch(at, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, signal: AbortSignal.timeout(5000),
    body: JSON.stringify({ human_reason: reason, waiting_since: c.waiting_since ?? now, ...(c.state === 'human' ? {} : { ...was, state: 'human', state_changed_at: now }) }) });
  if (!w.ok) return false;
  if (c.state !== 'human') {
    await fetch(`${url()}/rest/v1/hub_conversation_events`, { method: 'POST', headers: { ...H, Prefer: 'return=minimal' }, signal: AbortSignal.timeout(5000),
      body: JSON.stringify({ conversation_id: conversation, kind: 'handoff', from_value: c.state, to_value: 'human', reason, is_test: c.is_test }) }).catch(() => null);
  }
  return true;
}

/** the tap: yes → public.hub_cancel_booking (within the free-cancellation deadline, confirmed, the booking's own number →
 *  cancelled as «المساعد» through the dashboard's core, then the official cancellation template + email first; else a
 *  pending request and the approvers' email); no → «أبقينا حجزك…». Then the one fixed line. */
async function cancelConfirm(m: Inbound, choice: 'yes' | 'no', ref: string, L: Lang, conversation: string | null, test: boolean): Promise<Record<string, unknown>> {
  // 24 Dec 2026: answered in the language the buttons went in (`L`: a Malay / Indonesian button's id names it — the two read the same)
  let status = 'kept';
  let extra: Record<string, unknown> = {};
  let paid = false;
  if (choice === 'yes') {
    const deadline = String((content as Record<string, unknown>).cancellation_deadline_time ?? '14:00');
    const r = await rpc<{ status: string; id?: string; request_id?: string; created?: boolean; why?: string; late?: boolean; paid?: boolean }>('hub_cancel_booking', {
      p_ref: ref, p_phone: m.from, p_deadline: deadline, p_test: test, ...(conversation ? { p_conversation: conversation } : {}),
    });
    if (!r.ok) {
      console.error('wa-automation: hub_cancel_booking failed', r.status, r.message.slice(0, 120));
      return { kind: 'cancel_confirm', ok: false };
    }
    status = r.data.status;
    const env = { url: url(), key: serviceKey() };
    if (status === 'cancelled' && r.data.id) {
      const n = await notifyCancellation(content, r.data.id, env).catch(() => null);
      paid = r.data.paid === true;
      // a payment recorded: the holders of «إلغاء الحجوزات» handle the refund (one email; the dashboard alert is the row's)
      const refund = paid ? await notifyRefund(content, r.data.id, env).catch(() => false) : null;
      extra = { whatsapp: n?.whatsapp?.status ?? 'failed', email: n?.emails?.guest ? 'sent' : null, late: r.data.late === true, paid, refund_emailed: refund };
    } else if (status === 'requested' && r.data.created && r.data.request_id) {
      extra = { emailed: await notifyCancelRequest(content, r.data.request_id, env).catch(() => false), why: r.data.why };
    }
  }
  const line = cancelReply(status, ref, L, { paid });
  const reply = line ? await sendFixed(m, `cancel_${status}`, textPayload(m.to!, m.from!, line), line, L, conversation, test) : null;
  // 1 Jan 2027 (Ahmed): «سيراجع الفريق طلبك», «سيتواصل معك الفريق بشأن المبلغ» → the conversation waits with the team
  const reason = cancelTeamReason(status, paid);
  const team = reason && conversation ? await toTeam(conversation, reason).catch(() => false) : null;
  if (team === false) console.error('wa-automation: the conversation was not handed over after', `cancel_${status}`);
  console.log('wa-automation: cancel confirm', choice, status, test ? 'TEST' : '');
  return { kind: 'cancel_confirm', choice, status, reply, ...(reason ? { team } : {}), ...extra };
}

/** H9: the departure check's answer by its button — recorded once (public.hub_departure_answer: leave → the review request
 *  at 19:00, extend → the hand-off tagged «تمديد» with its staff alert, no review), then the fixed reply of copy.md §5 inside
 *  the window the tap opened; null when no check waits for it */
async function departureAnswer(m: Inbound, choice: 'leave' | 'extend', id: string | null, conversation: string | null, test: boolean): Promise<Record<string, unknown> | null> {
  const L: Locale = replyLocale(m.text);
  // H11 (Ahmed, 24 Nov 2026): «أرغب في التمديد» → the date first («حتى أي تاريخ ترغب في التمديد؟»); the engine hands off with it
  const body = fixed(choice === 'extend' ? (conversation ? 'extend_ask_date' : 'departure_extend') : 'departure_leave', L);
  const a = await rpc<{ matched: boolean; already?: boolean; language?: Locale; message_id?: string | null; context?: { from: string; to: string; window_expires_at: string | null } | null;
                        handoff_id?: string | null }>('hub_departure_answer', {
    p_phone: m.from, p_channel: m.to, p_choice: choice, p_via: 'button', p_id: id, p_conversation: conversation, p_body: body, p_test: test,
  });
  if (!a.ok) {
    console.error('wa-automation: departure answer failed', a.status, a.message.slice(0, 120));
    return null;
  }
  if (!a.data.matched) return null;
  if (a.data.already) {
    console.log('wa-automation: departure answer', choice, 'already answered');
    return { already: true };
  }
  // the reply: logged in the conversation (when stored) and sent once
  let status = 'test';
  if (a.data.message_id && a.data.context) {
    let s: WaResult;
    try {
      s = await sendSession({ payload: textPayload(a.data.context.from, a.data.context.to, body, a.data.message_id), windowExpiresAt: a.data.context.window_expires_at, test, log: null });
    } catch {
      s = { accepted: false, status: 'failed', messageId: null, errorCode: 'payload' };
    }
    status = s.accepted ? s.status : 'failed';
    await rpc('hub_send_finish', { p_message: a.data.message_id, p_status: status, p_ycloud_id: s.messageId, p_error_code: s.errorCode, p_attempts: s.attempts ?? 1, p_error_detail: s.detail ?? null});
  } else if (!a.data.message_id && !conversation && m.to && m.from) {
    // «تخزين المحادثات» is off: the reply still goes (nothing is stored)
    try {
      const s = await sendSession({ payload: textPayload(m.to, m.from, body), windowExpiresAt: windowOf(m.sentAt), test, log: null });
      status = s.accepted ? s.status : 'failed';
    } catch {
      status = 'failed';
    }
  }
  // the extension's staff alert (hub_staff_alert: «يطلب تمديد الإقامة», the Nazeel number) — now, from the branch's number
  if (choice === 'extend' && a.data.handoff_id && !test) await drainStaff(call, content).catch((e) => console.error('wa-automation: staff alert', String(e).slice(0, 80)));
  console.log('wa-automation: departure answer', choice, `reply=${status}`, test ? 'TEST' : '');
  return { already: false, reply: status };
}

// deno-lint-ignore no-explicit-any
async function handleEcho(raw: any, test: boolean, meta: HookMeta): Promise<Record<string, unknown>> {
  const e = parseEcho(raw);
  if (!e.id || !e.from || !e.to) return { kind: 'echo', stored: false };
  // H6c: the branch phone writing to a colleague is never a guest conversation
  const { r: who } = await withRetry<{ kind: string; test_as_guest: boolean } | null>(rpc, 'hub_staff_number', { p_phone: e.to }, undefined, meta.late);
  if (!who.ok && canRetry(who.status, who.message)) {
    meta.settle?.(false); // 27 Dec 2026: YCloud delivers it again
    return { kind: 'echo', stored: false, reason: 'lookup' };
  }
  if (who.ok && who.data && !who.data.test_as_guest) return { kind: 'echo', stored: false, reason: 'staff_number' };
  const { r } = await withRetry<{ stored: boolean; reason?: string }>(rpc, 'hub_ingest_echo', {
    p: { channel: e.from, phone: e.to, provider_id: e.id, sent_at: e.sentAt, kind: e.kind, body: e.text || null, payload: e.payload, is_test: test },
  }, undefined, meta.late);
  meta.settle?.(r.ok);
  if (!r.ok) console.error('wa-automation: hub echo failed', r.status, r.message.slice(0, 120));
  // acknowledged either way; while «تخزين المحادثات» is off nothing is stored (the reason only — never the text)
  else if (!r.data.stored) console.log('wa-automation: echo acknowledged', r.data.reason ?? '');
  return { kind: 'echo', stored: r.ok && r.data.stored, reason: r.ok ? r.data.reason ?? null : 'error' };
}

/** 24 Dec 2026: a guest message no try could store → the alert of «إعدادات المساعد» and one email (the channel, the branch, the time) */
async function alertLost(x: Lost): Promise<void> {
  const a = await reportLost(rpc, x);
  if (!a) console.error('wa-automation: LOST guest message — the alert could not be stored either', x.kind, x.sent_at ?? '');
  else if (a.recipients.length && !x.test) await sendAdminMail(a.recipients, hubIngestFailedMail(content, { channel: x.kind, branch: a.branch ?? null, at: a.at ?? new Date().toISOString() }));
}

async function sendAdminMail(to: string[], mail: { subject: string; html: string; text: string }): Promise<boolean> {
  const key = Deno.env.get('RESEND_API_KEY');
  if (!key || !to.length) {
    console.error('wa-automation: staff email not sent —', key ? 'no recipient' : 'RESEND_API_KEY missing');
    return false;
  }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: ALERT_FROM, to, subject: mail.subject, html: mail.html, text: mail.text }),
    });
    if (!res.ok) console.error('wa-automation: resend', res.status);
    return res.ok;
  } catch (e) {
    console.error('wa-automation: resend', String(e).slice(0, 200));
    return false;
  }
}

/** «محادثة بانتظار الرد» (H3, copy.md §7): one email per conversation per waiting period, to the branch's reception —
 *  only while the switch «تنبيه التحويل بلا رد» is on, read right before each send (Ahmed, 28 Nov 2026: while it is off no
 *  conversation-alert email goes to any mailbox; the claim still consumes the waiting period, so nothing queued is sent later) */
async function escalate(): Promise<{ sent: number; failed: number; suppressed: number }> {
  const r = await rpc<{ id: string; short: string; unit_name: string; state: string; waiting_min: number; recipients: string[]; email_on?: boolean }[]>('hub_escalations_claim', {});
  if (!r.ok) {
    console.error('wa-automation: escalations claim failed', r.status, r.message.slice(0, 120));
    return { sent: 0, failed: 0, suppressed: 0 };
  }
  let sent = 0;
  let failed = 0;
  let suppressed = 0;
  for (const e of r.data ?? []) {
    if (!emailAllowed(await convAlertEmailsOn(url(), serviceKey()), e)) {
      suppressed++;
      continue;
    }
    const mail = hubWaitingMail(content, { conversation_id: e.id, short: e.short, unit_name: e.unit_name, state: e.state, waiting_min: e.waiting_min });
    if (await sendAdminMail(e.recipients ?? [], mail)) sent++;
    else failed++;
  }
  if (sent || failed || suppressed) console.log('wa-automation: hub escalations', `sent=${sent}`, `failed=${failed}`, `suppressed=${suppressed}`);
  return { sent, failed, suppressed };
}

/** «تنبيهات مركز الضيوف» (H4, copy.md §7 row 5): cards and offers ending soon — ONE email to the active admins, only with a list */
async function expiry(): Promise<{ sent: boolean; items: number }> {
  const r = await rpc<{ items: { type: 'card' | 'offer'; title: string | null; ends: string }[]; recipients: string[]; date?: string }>('hub_expiry_claim', {});
  if (!r.ok) {
    console.error('wa-automation: expiry claim failed', r.status, r.message.slice(0, 120));
    return { sent: false, items: 0 };
  }
  const items = (r.data?.items ?? []).map((i) => ({ type: i.type, title: i.title ?? '—', ends: i.ends }));
  if (!items.length || !r.data.date) return { sent: false, items: 0 };
  const sent = await sendAdminMail(r.data.recipients ?? [], hubExpiryMail(content, { date: r.data.date, items }));
  console.log('wa-automation: hub expiry', `items=${items.length}`, sent ? 'sent' : 'not sent');
  return { sent, items: items.length };
}

// deno-lint-ignore no-explicit-any
async function handleQuality(raw: any, test: boolean, at: string | null, meta: HookMeta): Promise<Record<string, unknown>> {
  const q = parseQuality(raw);
  // a QA event never writes the real channel
  if (test || !q.phone) return { kind: 'quality', rating: q.rating, written: false };
  const r = await rpc<{ ok: boolean; low?: boolean; new_alert?: boolean; alert_id?: string; unit_name?: string; address?: string; rating?: string; recipients?: string[] }>(
    'hub_quality_update', { p_address: q.phone, p_rating: q.rating, p_limit: q.limit });
  if (!r.ok) {
    console.error('wa-automation: quality store failed', r.status, r.message.slice(0, 120));
    meta.settle?.(false);
    return { kind: 'quality', written: false };
  }
  meta.settle?.(true);
  console.log('wa-automation: quality', q.rating ?? '?', r.data.low ? 'LOW' : 'ok', r.data.new_alert ? 'new alert' : '');
  if (r.data.new_alert && r.data.alert_id) {
    const mail = hubQualityMail(content, { unit_name: r.data.unit_name ?? '', address: r.data.address ?? q.phone, rating: r.data.rating ?? q.rating ?? '', at: at ?? new Date().toISOString() });
    if (await sendAdminMail(r.data.recipients ?? [], mail)) await rpc('hub_alert_sent', { p_alert: r.data.alert_id, p_to: r.data.recipients ?? [] });
  }
  return { kind: 'quality', written: true, low: !!r.data.low, new_alert: !!r.data.new_alert };
}

// deno-lint-ignore no-explicit-any
async function handleEvent(ev: any, test: boolean, meta: HookMeta = { received_at: new Date().toISOString(), ack_at: null }): Promise<Record<string, unknown>> {
  const type = String(ev?.type ?? '');
  if (type === EVENT_STATUS) {
    const s = parseStatus(ev.whatsappMessage);
    const r = await rpc<number>('wa_status_update', { p_ycloud_id: s.id ?? '', p_status: s.status, p_price: s.price, p_currency: s.currency, p_error_code: s.errorCode });
    // 27 Dec 2026: not recorded because the database did not answer → delivered again (a status only ever moves forward)
    if (!r.ok) {
      console.error('wa-automation: status not recorded', r.status, r.message.slice(0, 80));
      meta.settle?.(!canRetry(r.status, r.message));
    } else meta.settle?.(true); // recorded: YCloud is answered before what follows
    // H9 fix 4: a reply to a colleague is in no message log — its delivered / read time goes to the staff path's stage times
    if (r.ok && !r.data && s.id && (s.status === 'delivered' || s.status === 'read')) {
      await rpc('hub_staff_timing_status', { p_ycloud_id: s.id, p_status: s.status, p_at: isoOf(ev?.createTime) });
    }
    return { kind: 'status', status: s.status, updated: r.ok ? r.data : 0 };
  }
  if (type === EVENT_INBOUND) return await handleInbound(ev, test, meta);
  if (type === EVENT_ECHO) return await handleEcho(ev.whatsappMessage, test, meta);
  if (type === EVENT_QUALITY) return await handleQuality(ev.whatsappPhoneNumber, test, ev.createTime ?? null, meta);
  console.log('wa-automation: event acknowledged', describe(ev));
  return { kind: 'ignored' };
}

/** H9 fix 4: when our webhook got the request and when it answered 2xx (the staff path's first two stages) */
interface HookMeta { received_at: string; ack_at: string | null;
  /** 27 Dec 2026 (_shared/hub/hook.ts): stored (true) or not (false) — what YCloud is answered; late = it was answered already */
  settle?: (ok: boolean) => void; late?: () => boolean }

// the token and the signing secret, kept in this worker's memory: no database call per event (27 Dec 2026)
const door = createHookDoor(async (token) => {
  const v = await rpcWith<{ ok: boolean; secret: string | null }>('wa_hook_verify', { p_token: token }, serviceKey(), serviceKey(), 4000);
  return v.ok && v.data ? v.data : null;
}, (secret) => (header, raw) => verifySignature(secret, header, raw));

async function webhook(req: Request, token: string): Promise<Response> {
  const t0 = Date.now();
  const receipt = createReceipt();
  const meta: HookMeta = { received_at: new Date(t0).toISOString(), ack_at: null, settle: receipt.settle, late: receipt.late };
  const raw = await req.text();
  const at = await door(token, req.headers.get('ycloud-signature'), raw);
  if (at !== 'ok') {
    if (at === 'refused') console.warn('wa-automation: webhook signature refused');
    if (at === 'down') console.error('wa-automation: webhook not verified — the database did not answer (503, YCloud delivers it again)');
    return new Response('', { status: HOOK_STATUS[at] });
  }
  // 27 Dec 2026 (Ahmed — «Always return non-2xx when an event was not stored»): 2xx only once the event is stored, within
  // the time YCloud advises; the rest (the assistant's turn, the media, the alerts) runs after the answer
  const work = (async () => {
    try {
      await handleEvent(JSON.parse(raw), false, meta);
      receipt.settle(true);
    } catch (e) {
      receipt.settle(false);
      console.error('wa-automation: webhook event failed', String(e).slice(0, 200));
    }
  })();
  // deno-lint-ignore no-explicit-any
  const rt = (globalThis as any).EdgeRuntime;
  if (rt && typeof rt.waitUntil === 'function') rt.waitUntil(work);
  const ok = await receipt.answer(ANSWER_BY_MS - (Date.now() - t0));
  meta.ack_at = new Date().toISOString();
  if (!ok) {
    console.error('wa-automation: event not stored in time — 503, YCloud delivers it again', `ms=${Date.now() - t0}`);
    return new Response('', { status: 503 });
  }
  return new Response('{"ok":true}', { status: 200, headers: { 'Content-Type': 'application/json' } });
}

// ───────────────────────────────────────────── retention: the hub-media files ─────────────────────────────────────────────

async function mediaPurge(): Promise<{ deleted: number; failed: number }> {
  let deleted = 0, failed = 0;
  for (let round = 0; round < 10; round++) {
    const due = await rpc<{ id: string; path: string }[]>('hub_media_due', { p_limit: 200 });
    if (!due.ok || !due.data?.length) break;
    const res = await fetch(`${url()}/storage/v1/object/hub-media`, {
      method: 'DELETE',
      headers: { apikey: serviceKey(), Authorization: `Bearer ${serviceKey()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefixes: due.data.map((d) => d.path) }),
    });
    if (!res.ok) {
      failed += due.data.length;
      console.error('wa-automation: media purge refused', res.status);
      break;
    }
    const done = await rpc<number>('hub_media_done', { p_ids: due.data.map((d) => d.id) });
    deleted += done.ok ? done.data : 0;
  }
  if (deleted || failed) console.log('wa-automation: hub-media purge', `deleted=${deleted}`, `failed=${failed}`);
  return { deleted, failed };
}

// ───────────────────────────────────────────── the dashboard ─────────────────────────────────────────────

async function dashboard(req: Request, body: Record<string, unknown>, jwt: string): Promise<Response> {
  if (body.action === 'test') {
    const r = await rpcAs<{ ok: boolean; reason?: string; items?: Claimed[] }>('eyab_test_begin', { p_id: String(body.id ?? '') }, jwt);
    if (!r.ok) return json(req, r.status === 401 || r.status === 403 ? 403 : 400, { ok: false, error: r.status === 403 ? 'forbidden' : 'failed' });
    if (!r.data.ok) return json(req, 200, { ok: false, error: r.data.reason });
    const results = [];
    for (const item of r.data.items ?? []) {
      const o = await deliver(item, false);
      results.push({ language: item.language, status: o.status, error_code: o.errorCode });
    }
    return json(req, 200, { ok: results.every((x) => x.status !== 'failed'), results });
  }
  if (body.action === 'webhook-register') {
    const g = await rpcAs<{ ok: boolean; user: string; registered: boolean }>('wa_webhook_gate', {}, jwt);
    if (!g.ok || !g.data.ok) return json(req, 403, { ok: false, error: 'forbidden' });
    if (g.data.registered) return json(req, 200, { ok: true, already: true });
    const key = Deno.env.get('YCLOUD_API_KEY');
    const tok = await rpc<string>('wa_hook_token', {});
    if (!key || !tok.ok || !tok.data) return json(req, 503, { ok: false, error: 'not_configured' });
    const res = await fetch(`${YCLOUD}/webhookEndpoints`, {
      method: 'POST',
      headers: { 'X-API-Key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: `${url()}/functions/v1/wa-automation?hook=${tok.data}`, enabledEvents: EVENTS, description: 'Armada Residence — wa-automation (opt-outs, delivery)', status: 'active' }),
    });
    const t = await res.text();
    let ep: { id?: string; secret?: string } = {};
    try {
      ep = JSON.parse(t);
    } catch { /* text */ }
    if (!res.ok || !ep.id || !ep.secret) {
      console.error('wa-automation: webhook registration refused', res.status, t.replace(/whsec_[A-Za-z0-9]+/g, 'whsec_…').slice(0, 300));
      return json(req, 502, { ok: false, error: 'ycloud' });
    }
    const s = await rpc('wa_webhook_save', { p_endpoint_id: ep.id, p_secret: ep.secret, p_events: EVENTS, p_user: g.data.user });
    if (!s.ok) return json(req, 500, { ok: false, error: 'store' });
    console.log('wa-automation: webhook registered', ep.id);
    return json(req, 200, { ok: true });
  }
  return json(req, 400, { ok: false, error: 'unknown action' });
}

// ───────────────────────────────────────────── QA ─────────────────────────────────────────────

async function qa(req: Request, body: Record<string, unknown>): Promise<Response> {
  if (body.action === 'qa-drain') return json(req, 200, { ok: true, ...(await drain()) });
  // H6c (a preview branch): the TEST staff alerts and reports — each payload built and handed back, recorded test, never sent
  if (body.action === 'qa-staff') {
    const payloads: { kind: string; payload: unknown }[] = [];
    const r = await drainStaff(call, content, { test: true, collect: (kind, payload) => payloads.push({ kind, payload }) });
    // H9 fix 1: the TEST upload reminders — the model writes the free-form line (a real call on the branch), never sent
    const rem = await drainReminders(call, content, anthropicModel(Deno.env.get('ANTHROPIC_API_KEY') ?? ''), { test: true, collect: (kind, payload) => payloads.push({ kind, payload }) });
    return json(req, 200, { ok: true, ...r, reminders: rem, payloads });
  }
  if (body.action === 'qa-hook') return json(req, 200, { ok: true, result: await handleEvent(body.payload, true) });
  if (body.action === 'qa-send') {
    const template = String(body.template ?? '') as AutoTemplate;
    const L: Locale = body.lang === 'en' ? 'en' : 'ar';
    const branch = String(body.branch ?? '');
    const phone = e164(body.to);
    if (!AUTO.has(template) || !phone || !(content.branches as { slug: string }[]).some((b) => b.slug === branch)) return json(req, 422, { ok: false, error: 'invalid' });
    // a fake ref of its own each time (the log allows one live attempt per ref + template)
    const ref = typeof body.ref === 'string' && /^AR-2099\d{4}-[A-Z0-9]{4}$/.test(body.ref) ? body.ref : `AR-20991231-${Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('')}`;
    const table = template === 'arrival_reminder' || template === 'stay_review' ? 'whatsapp_messages' : 'eyab_messages';
    const log = await rpc<string>('wa_log', { p: { table, template, ref, language: L, branch, is_test: true, trigger: 'qa' } });
    if (!log.ok) return json(req, 500, { ok: false, error: 'log', detail: log.message });
    const o = await deliver({ table, id: log.data, template, language: L, branch, ref, name: String(body.name ?? (L === 'ar' ? 'أحمد' : 'Ahmed')), phone, is_test: false, vars: (body.vars as OfferVars) ?? null, campaign_id: 'qa-test' }, false);
    return json(req, 200, { ok: o.status !== 'failed', log_id: log.data, ref, status: o.status, ycloud_id: o.id, error_code: o.errorCode, from: o.from });
  }
  return json(req, 400, { ok: false, error: 'unknown action' });
}

// ───────────────────────────────────────────── entry ─────────────────────────────────────────────

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== 'POST') return json(req, 405, { ok: false });
  const hook = new URL(req.url).searchParams.get('hook');
  if (hook) return await webhook(req, hook);

  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    return json(req, 400, { ok: false, error: 'invalid json' });
  }
  const cron = req.headers.get('x-armada-cron');
  if (cron) {
    const ok = await rpc<boolean>('wa_cron_check', { p_token: cron });
    if (!ok.ok || ok.data !== true) return json(req, 403, { ok: false });
    if (body.action === 'drain') return json(req, 200, { ok: true, ...(await drain()) });
    if (body.action === 'hub-media-purge') return json(req, 200, { ok: true, ...(await mediaPurge()) });
    if (body.action === 'hub-escalate') return json(req, 200, { ok: true, ...(await escalate()) });
    if (body.action === 'hub-expiry') return json(req, 200, { ok: true, ...(await expiry()) });
    if (body.action === 'hub-staff') return json(req, 200, { ok: true, ...(await staffQueue()) });
    return json(req, 400, { ok: false });
  }
  if (same(req.headers.get('x-armada-test') ?? '', Deno.env.get('BOOKING_TEST_TOKEN') ?? '')) return await qa(req, body);
  const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!jwt || jwt === anonKey()) return json(req, 401, { ok: false });
  return await dashboard(req, body, jwt);
});
