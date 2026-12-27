// Guest Hub S1 (Ahmed, 25 Nov 2026 — DECISIONS.md 2026-11-25 «Guest Hub S1»; docs/guest-hub/SOCIAL-SPEC.md): the Meta
// webhook of the app «Armada Guest Hub» — Messenger (object page) and Instagram (object instagram) direct messages of our
// Page and its linked Instagram account. One assistant for every channel (S1): a message is stored and queued into the same
// turn pipeline as WhatsApp (public.hub_turn_queue → hub-agent, one turn at a time per conversation); the knowledge, the
// guard, the decision machine, the inbox, the staff alerts and the reports are the same.
//   GET  — the verification challenge (hub.verify_token = META_VERIFY_TOKEN).
//   POST — X-Hub-Signature-256 checked on the RAW body with META_APP_SECRET (401 before anything else). Since 27 Dec 2026
//          (DECISIONS.md «Late messages, and three follow-ups of the stall») 2xx only once EVERY event of the delivery is
//          stored, within Meta's 5 seconds, and 503 otherwise: Meta delivers it again (at once, then less and less often).
//          The rest runs after the answer (EdgeRuntime.waitUntil), once per message (the message id is unique, and
//          public.hub_inbound_claim). One delivery failing for an hour makes Meta unsubscribe the Page: a refusal that no
//          other delivery cures is accepted after 5 minutes (ingest.ts metaAccepts), and after a long stall «ربط الصفحة وحساب
//          انستجرام» in the dashboard subscribes again.
//          A message: «احذف بياناتي» / “Delete my data” → the request, the fixed acknowledgement (copy.md §4.6) and ONE email
//          to the admins, no assistant turn; else the held answers, the media into hub-media, then the turn (the audience of
//          «السوشيال» is decided by the database: test accounts only until the system admin chooses «الكل»).
//          An unsent Instagram message (message.is_deleted) → hub_social_unsend: erased, the placeholder kept, never answered
//          (S13, Ahmed, 3 Dec 2026); Messenger sends no unsend event.
//          An echo with our app id is our own send (nothing); any other echo (Business Suite, the Instagram app) is a staff
//          reply (T23). Delivery / read → the messages' status, forward only. Anything else is logged by its type only.
//   QA (header x-armada-test = BOOKING_TEST_TOKEN, a preview branch): the same handler on TEST rows, the signature checked
//          with the branch's own secret, every reply logged 'test' (never sent).
// Secrets (Supabase only — never in a file, a log or a reply): META_APP_SECRET, META_PAGE_TOKEN (a never-expiring system user
// token; the Page token is read from GET /me/accounts), META_VERIFY_TOKEN, BOOKING_TEST_TOKEN, RESEND_API_KEY.
// Deployed with verify_jwt = false (supabase/config.toml). No log line carries a text, a name, a user id or a token.
import content from '../booking-request/content.generated.json' with { type: 'json' };
import { hubDataDeleteMail, hubIngestFailedMail } from '../booking-request/email.ts';
import { downloadAttachment, isDataDelete, pageToken, parseWebhook, safeEqual, sendHub, userProfile, verifyChallenge, verifySignature, type MetaEvent } from '../_shared/hub/meta.ts';
import { MEDIA_MAX_BYTES, mediaExt } from '../_shared/hub/webhook.ts';
import { isLost, metaAccepts, reportLost, storeGuestMessage, withRetry, type Lost } from '../_shared/hub/ingest.ts';
import { META_ANSWER_BY_MS, createReceipt } from '../_shared/hub/hook.ts';
import { fixed, type Lang } from '../_shared/hub/copy.ts';
import { baseOf, extraDeletion, resolveExtra } from '../_shared/hub/lang.ts';
import { codeSkip, parseComments, unreadComments, type CommentEvent } from '../_shared/hub/comments.ts';

const ALERT_FROM = 'لوحة أرمادا ريزيدنس <no-reply@armadaresidence.com>';
const url = () => Deno.env.get('SUPABASE_URL') ?? '';
const serviceKey = () => Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const Json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
// deno-lint-ignore no-explicit-any
type J = any;

type Rpc<T> = { ok: true; data: T } | { ok: false; status: number; message: string };
async function rpc<T = J>(name: string, args: Record<string, unknown>): Promise<Rpc<T>> {
  try {
    const res = await fetch(`${url()}/rest/v1/rpc/${name}`, {
      method: 'POST', headers: { apikey: serviceKey(), Authorization: `Bearer ${serviceKey()}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args),
      signal: AbortSignal.timeout(20_000),
    });
    const text = await res.text();
    if (!res.ok) return { ok: false, status: res.status, message: text.slice(0, 200) };
    return { ok: true, data: (text ? JSON.parse(text) : null) as T };
  } catch (e) {
    return { ok: false, status: 0, message: String(e).slice(0, 200) };
  }
}

async function sendAdminMail(to: string[], mail: { subject: string; html: string; text: string }): Promise<boolean> {
  const key = Deno.env.get('RESEND_API_KEY');
  if (!key || !to.length) return false;
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: ALERT_FROM, to, subject: mail.subject, html: mail.html, text: mail.text }),
    });
    if (!res.ok) console.error('social-inbound: resend', res.status);
    return res.ok;
  } catch {
    return false;
  }
}

/** 24 Dec 2026: a guest message or comment no try could store → the alert and one email (the channel and the time only) */
async function alertLost(x: Lost): Promise<void> {
  const a = await reportLost(rpc, x);
  if (!a) console.error('social-inbound: LOST guest message — the alert could not be stored either', x.kind, x.sent_at ?? '');
  else if (a.recipients.length && !x.test) await sendAdminMail(a.recipients, hubIngestFailedMail(content as J, { channel: x.kind, branch: a.branch ?? null, at: a.at ?? new Date().toISOString(), comment: x.comment }));
}

const appId = () => Deno.env.get('META_APP_ID') ?? '2403025080470166';
const token = async (page: string | null) => pageToken(Deno.env.get('META_PAGE_TOKEN'), page);
/** the Page a channel sends through: the Messenger channel IS the Page; an Instagram account's Page is on its row */
const pageCache = new Map<string, string | null>();
async function pageOf(kind: string, channel: string): Promise<string | null> {
  if (kind === 'messenger') return channel;
  if (pageCache.has(channel)) return pageCache.get(channel)!;
  try {
    const res = await fetch(`${url()}/rest/v1/hub_channels?select=page_id&provider=eq.meta&kind=eq.instagram&address=eq.${channel}`, {
      headers: { apikey: serviceKey(), Authorization: `Bearer ${serviceKey()}` },
    });
    const rows = res.ok ? await res.json() : [];
    const p = rows?.[0]?.page_id ?? null;
    pageCache.set(channel, p);
    return p;
  } catch {
    return null;
  }
}
/** a user's name / username once per isolate (Meta may withhold it). 27 Dec 2026: asked AFTER the message is stored — Meta is
 *  waiting for our answer — and written then (public.hub_social_name_set) */
const names = new Map<string, { name: string | null; username: string | null }>();
async function learnName(e: Extract<MetaEvent, { type: 'message' }>): Promise<void> {
  const k = `${e.kind}:${e.user}`;
  if (names.has(k)) return;
  const p = await userProfile(e.kind, e.user, await token(await pageOf(e.kind, e.channel))).catch(() => ({ name: null, username: null }));
  names.set(k, p);
  if (p.name || p.username) await rpc('hub_social_name_set', { p: { kind: e.kind, channel: e.channel, user: e.user, name: p.name, username: p.username } });
}

/** a fixed message to the guest inside the window that message just opened, logged in the conversation as the system's */
async function sendFixed(conversation: string, kind: 'instagram' | 'messenger', channel: string, user: string, key: string, L: Lang, test: boolean): Promise<string> {
  const body = fixed(key, L);
  const page = await pageOf(kind, channel);
  // S1d (25 Nov 2026): recorded before the send — its echo (Instagram sends no app id) is ours, never a staff reply
  const row = await rpc<string | null>('hub_social_fixed_begin', { p_conversation: conversation, p_key: key, p_body: body, p_language: baseOf(L), p_is_test: test });
  const r = await sendHub(user, { body }, await token(page), { test });
  if (row.ok && row.data) await rpc('hub_social_fixed_done', { p_message: row.data, p_status: r.accepted ? r.status : 'failed', p_mid: r.messageId, p_error: r.errorCode });
  console.log('social-inbound: fixed', key, kind, r.status, row.ok && row.data ? 'recorded' : 'unrecorded', test ? 'TEST' : '');
  return r.status;
}
/** the switch «اللغات الإضافية (ماليزي وإندونيسي)» — read only for a message that asks for a deletion in one of the two */
const extraLanguagesOn = async (): Promise<boolean> => {
  const r = await rpc<boolean>('hub_extra_languages_on', {}).catch(() => null);
  return !!r?.ok && r.data === true;
};
const langOf = (t: string): 'ar' | 'en' => (/[؀-ۿ]/.test(t) ? 'ar' : /[a-z]/i.test(t) ? 'en' : 'ar');

/** the held answers of this conversation (H3 «إرسال عند رد الضيف»): claimed once, each sent inside the new window */
async function releaseHeld(conversation: string, test: boolean): Promise<number> {
  const c = await rpc<J>('hub_held_claim', { p_conversation: conversation });
  if (!c.ok || !c.data?.messages?.length || c.data.provider !== 'meta') return 0;
  const tk = await token(c.data.page_id ?? null);
  let n = 0;
  for (const h of c.data.messages) {
    const r = await sendHub(String(c.data.to), { body: h.body }, tk, { test: test || !!c.data.test });
    await rpc('hub_send_finish', { p_message: h.id, p_status: r.accepted ? r.status : 'failed', p_ycloud_id: r.messageId, p_error_code: r.errorCode });
    if (r.accepted) n++;
  }
  return n;
}

async function storeMedia(e: Extract<MetaEvent, { type: 'message' }>, unit: string, conversation: string, message: string): Promise<boolean> {
  if (!e.media) return false;
  const got = await downloadAttachment(e.media.url, MEDIA_MAX_BYTES);
  if (!got) return false;
  const path = `${unit}/${conversation}/${message}.${mediaExt(got.mime)}`;
  const up = await fetch(`${url()}/storage/v1/object/hub-media/${path}`, {
    method: 'POST', headers: { apikey: serviceKey(), Authorization: `Bearer ${serviceKey()}`, 'Content-Type': got.mime, 'x-upsert': 'true' }, body: got.buf,
  });
  if (!up.ok) return false;
  const set = await rpc('hub_media_set', { p_message: message, p_path: path, p_mime: got.mime, p_size: got.buf.length });
  return set.ok;
}

/** the assistant's turn (the same queue as WhatsApp); hub-agent runs it after the burst — the minute sweep catches a miss */
async function queueTurn(conversation: string, message: string, test: boolean): Promise<string> {
  const { r: q } = await withRetry<J>(rpc, 'hub_turn_queue', { p_conversation: conversation, p_message: message });
  if (!q.ok) return 'error';
  if (!q.data?.queued) return q.data?.reason ?? 'not_queued';
  if ((q.data.joined && !q.data.woke) || !q.data.turn_id || test || q.data.standby_until) return q.data.standby_until ? 'standby' : q.data.joined ? 'joined' : 'queued';
  const tok = await rpc<string>('hub_agent_token', {});
  if (!tok.ok || !tok.data) return 'queued';
  try {
    await fetch(`${url()}/functions/v1/hub-agent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-armada-agent': tok.data },
      body: JSON.stringify({ action: 'run', turn: q.data.turn_id }), signal: AbortSignal.timeout(5000),
    });
  } catch {
    // the sweep runs it
  }
  return 'queued';
}

/** an event after its store: `ok` = Meta may be answered 2xx for it; `after` = what follows once it was answered */
interface Kept { ok: boolean; after?: () => Promise<Record<string, unknown>>; out?: Record<string, unknown> }
type Late = () => boolean;

export async function storeEvent(e: MetaEvent, test: boolean, answered: Late): Promise<Kept> {
  if (e.type === 'other') {
    console.log('social-inbound: event not read', e.kind, e.what);
    return { ok: true, out: { kind: 'other' } };
  }
  if (e.type === 'status') {
    const { r } = await withRetry<number>(rpc, 'hub_social_status', { p: { kind: e.kind, channel: e.channel, user: e.user, status: e.status, mids: e.mids, watermark: e.watermark } }, undefined, answered);
    // a refused status loses no word of a guest: accepted at once
    return { ok: metaAccepts(r, null), out: { kind: 'status', updated: r.ok ? r.data : null } };
  }
  if (e.type === 'unsend') {
    // S13 (Ahmed, 3 Dec 2026): the guest unsent a message — its text, translations, transcript and media reference erased
    // everywhere, a pending assistant turn no longer answers it, the placeholder «سحب الضيف هذه الرسالة» stays in the
    // thread. Nothing is sent to the guest and no staff alert is raised. The stored file is deleted at once (the media sweep
    // retries a failure). 27 Dec 2026: an unsend that reaches us before its message is remembered and applied to it
    const { r } = await withRetry<J>(rpc, 'hub_social_unsend', { p: { kind: e.kind, channel: e.channel, user: e.user, provider_id: e.mid, unsent_at: e.at, is_test: test } }, undefined, answered);
    return {
      ok: metaAccepts(r, e.at),
      after: async () => {
        let media = false;
        if (r.ok && r.data?.media_path && r.data?.message_id && !test) {
          const del = await fetch(`${url()}/storage/v1/object/hub-media`, {
            method: 'DELETE', headers: { apikey: serviceKey(), Authorization: `Bearer ${serviceKey()}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ prefixes: [String(r.data.media_path)] }),
          }).catch(() => null);
          if (del?.ok) media = (await rpc('hub_media_done', { p_ids: [r.data.message_id] })).ok;
        }
        console.log('social-inbound: unsent', e.kind, r.ok ? (r.data?.found ? 'erased' : r.data?.reason ?? 'not_found') : 'failed', media ? 'media deleted' : '', test ? 'TEST' : '');
        return { kind: 'unsend', found: r.ok && !!r.data?.found, turns: r.ok ? r.data?.turns_changed ?? 0 : 0, media_pending: r.ok ? !!r.data?.media_path : false };
      },
    };
  }
  if (e.type === 'echo') {
    // our own send (the Send API echoes it with our app id): already recorded as ours
    if (e.appId && e.appId === appId()) return { ok: true, out: { kind: 'echo', ours: true } };
    const { r } = await withRetry<J>(rpc, 'hub_ingest_social_echo', { p: { kind: e.kind, channel: e.channel, user: e.user, provider_id: e.mid, sent_at: e.at, kind_msg: e.msgKind, body: e.text || null, is_test: test } }, undefined, answered);
    console.log('social-inbound: staff echo', e.kind, r.ok ? (r.data?.stored ? 'stored' : r.data?.reason) : `failed ${r.status}`);
    return { ok: metaAccepts(r, e.at), out: { kind: 'echo', stored: r.ok && !!r.data?.stored } };
  }
  // a guest message
  const who = names.get(`${e.kind}:${e.user}`) ?? { name: null, username: null };
  // 24 Dec 2026 (Ahmed): tried again after a collision (_shared/hub/ingest.ts); 27 Dec 2026: not stored → Meta is answered an
  // error and delivers it again, and the system admin is told once that did not help (isLost)
  const { r: ing, attempts } = await storeGuestMessage<J>(rpc, 'hub_ingest_social', {
    kind: e.kind, channel: e.channel, user: e.user, provider_id: e.mid, sent_at: e.at, kind_msg: e.msgKind, body: e.text || null, payload: e.payload,
    media: e.media ? { url: e.media.url } : null, name: who.name, username: who.username, is_test: test,
  }, { kind: e.kind, channel: e.channel, id: e.mid }, undefined, answered);
  if (ing.ok && attempts > 1) console.log('social-inbound: stored after', attempts, 'tries');
  if (!ing.ok) {
    console.error('social-inbound: ingest failed', ing.status, ing.message.slice(0, 120), `tries=${attempts}`);
    return {
      ok: metaAccepts(ing, e.at ?? null),
      after: async () => {
        if (isLost(ing.status, ing.message, e.at ?? null)) await alertLost({ kind: e.kind, channel: e.channel, id: e.mid, sent_at: e.at ?? null, attempts, status: ing.status, message: ing.message, test });
        return { kind: 'message', stored: false };
      },
    };
  }
  return { ok: true, after: () => handleMessage(e, ing.data, test) };
}

/** a stored guest message, once: what follows it (Meta was answered already) */
async function handleMessage(e: Extract<MetaEvent, { type: 'message' }>, ing: J, test: boolean): Promise<Record<string, unknown>> {
  let row: J = ing?.stored ? ing : null;
  const again = !row && ing?.reason === 'duplicate';
  if (again) {
    // delivered again: taken only when an earlier delivery stored it and died before handling it
    const f = await rpc<J>('hub_ingest_found', { p_kind: e.kind, p_channel: e.channel, p_provider_id: e.mid });
    if (f.ok && f.data?.stored) row = f.data;
  }
  if (!row) return { kind: 'message', stored: false, reason: ing?.reason };
  const conv = String(row.conversation_id);
  const msg = String(row.message_id);
  const first = await rpc<boolean>('hub_inbound_claim', { p_message: msg });
  if (first.ok ? !first.data : again) return { kind: 'message', stored: false, reason: 'duplicate' };
  if (again) console.log('social-inbound: a stored message nobody handled, taken by a later delivery');
  if (!test) await learnName(e).catch(() => undefined);
  // the guest had unsent it before it reached us: erased at once, nothing answers it
  if (row.unsent) return { kind: 'message', stored: true, unsent: true };
  // S6: «احذف بياناتي» — the request, the acknowledgement, one email to the admins; no assistant turn
  // 24 Dec 2026: «padam data saya» / «hapus data saya» too, only while «اللغات الإضافية» is on
  const xl = e.msgKind === 'text' && !isDataDelete(e.text) && extraDeletion(e.text) && (await extraLanguagesOn()) ? resolveExtra([e.text], 'other:id', null) : null;
  if (e.msgKind === 'text' && (isDataDelete(e.text) || xl)) {
    const d = await rpc<J>('hub_data_delete_request', { p: { conversation: conv, kind: e.kind, is_test: test } });
    const L: Lang = xl ?? langOf(e.text);
    // 27 Dec 2026: a late one is recorded and the admins told; nothing is sent to the guest
    const ack = row.late ? 'late' : await sendFixed(conv, e.kind, e.channel, e.user, 'data_delete_ack', L, test);
    if (d.ok && d.data?.created && !test) {
      const ok = await sendAdminMail(d.data.recipients ?? [], hubDataDeleteMail(content as J, { channel: e.kind, at: new Date().toISOString() }));
      if (ok) await rpc('hub_data_delete_emailed', { p_request: d.data.request_id });
    }
    return { kind: 'data_delete', created: d.ok ? !!d.data?.created : false, ack };
  }
  if (row.media_wanted && !test && row.unit) await storeMedia(e, String(row.unit), conv, msg).catch(() => false);
  if (row.late) {
    // 27 Dec 2026 (Ahmed): a late message is stored for the team — no held answer, no assistant turn; the database decides who
    // waits for whom
    console.log('social-inbound: late message', e.kind, test ? 'TEST' : '');
    return { kind: 'message', stored: true, late: true, turn: 'late', may_reply: !!row.may_reply };
  }
  await releaseHeld(conv, test).catch(() => 0);
  const turn = await queueTurn(conv, msg, test);
  return { kind: 'message', stored: true, turn, may_reply: !!row.may_reply };
}

/** S2 (26 Nov 2026): a public comment — the code rules here, the switches and the audience in the database, then hub-agent
 *  classifies and answers it (comment-run.ts); the minute sweep catches a missed call. Nothing of the comment is logged */
async function storeComment(e: CommentEvent, test: boolean, answered: Late): Promise<Kept> {
  if (e.verb !== 'add') return { ok: true, out: { kind: 'comment', verb: e.verb } };
  const skip = codeSkip(e);
  const { r: ing, attempts } = await withRetry<J>(rpc, 'hub_comment_ingest', {
    p: { kind: e.kind, channel: e.channel, comment_id: e.comment_id, parent_id: e.parent_id, post_id: e.post_id, author_id: e.from_id, author_name: e.from_name,
         body: e.text || null, commented_at: e.created_at, ad: e.ad, skip, is_test: test },
  }, undefined, answered);
  if (!ing.ok) {
    console.error('social-inbound: comment ingest failed', ing.status, ing.message.slice(0, 120), `tries=${attempts}`);
    return {
      ok: metaAccepts(ing, e.created_at ?? null),
      after: async () => {
        if (isLost(ing.status, ing.message, e.created_at ?? null)) {
          await alertLost({ kind: e.kind === 'facebook' ? 'messenger' : 'instagram', channel: e.channel, id: e.comment_id, sent_at: e.created_at ?? null, attempts, status: ing.status, message: ing.message, comment: true, test });
        }
        return { kind: 'comment', stored: false };
      },
    };
  }
  console.log('social-inbound: comment', e.kind, ing.data?.stored ? (ing.data.process ? 'queued' : `skipped:${ing.data.skip}`) : ing.data?.reason, test ? 'TEST' : '');
  if (!ing.data?.stored || !ing.data.process || test) return { ok: true, out: { kind: 'comment', stored: !!ing.data?.stored, id: ing.data?.id ?? null, process: !!ing.data?.process, skip: ing.data?.skip ?? ing.data?.reason ?? null } };
  return {
    ok: true,
    after: async () => {
      const tok = await rpc<string>('hub_agent_token', {});
      if (tok.ok && tok.data) {
        try {
          await fetch(`${url()}/functions/v1/hub-agent`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'x-armada-agent': tok.data },
            body: JSON.stringify({ action: 'comment', comment: ing.data.id }), signal: AbortSignal.timeout(5000),
          });
        } catch {
          // the sweep runs it
        }
      }
      return { kind: 'comment', stored: true, id: ing.data.id, process: true };
    },
  };
}

/** one delivery: every event stored first (one guest's in their order, different guests side by side), then what follows each */
async function receive(body: J, test: boolean, answered: Late): Promise<{ ok: boolean; after: () => Promise<Record<string, unknown>[]> }> {
  // S2: a comment change that could not be read is logged by its reason only (Meta's sample has a dummy account id)
  for (const why of unreadComments(body)) console.log('social-inbound: comment not read', why, test ? 'TEST' : '');
  const jobs = [
    ...parseComments(body).map((c) => ({ key: `c:${c.comment_id}`, at: c.created_at as string | null, store: () => storeComment(c, test, answered) })),
    ...parseWebhook(body).map((e) => ({ key: e.type === 'other' ? 'other' : `m:${e.kind}:${e.user}`, at: 'at' in e ? e.at : null, store: () => storeEvent(e, test, answered) })),
  ];
  const kept: Kept[] = [];
  const lanes = [...jobs.reduce((m, j, i) => m.set(j.key, [...(m.get(j.key) ?? []), i]), new Map<string, number[]>()).values()];
  const inLanes = async (run: (i: number) => Promise<void>) => {
    const todo = [...lanes];
    await Promise.all(Array.from({ length: Math.min(6, todo.length) }, async () => {
      for (let lane = todo.shift(); lane; lane = todo.shift()) for (const i of lane) await run(i);
    }));
  };
  await inLanes(async (i) => {
    kept[i] = await jobs[i].store().catch((err) => {
      // our own fault, the same at every delivery: treated as a refusal
      console.error('social-inbound: event failed', String(err).slice(0, 120));
      return { ok: metaAccepts({ ok: false, status: 400, message: '' }, jobs[i].at), out: { kind: 'error' } };
    });
  });
  return {
    ok: kept.every((k) => k.ok),
    after: async () => {
      const out: Record<string, unknown>[] = [];
      await inLanes(async (i) => {
        out[i] = kept[i].out ?? (await kept[i].after!().catch((err) => {
          console.error('social-inbound: event failed', String(err).slice(0, 120));
          return { kind: 'error' };
        }));
      });
      return out;
    },
  };
}

Deno.serve(async (req) => {
  const t0 = Date.now();
  const u = new URL(req.url);
  if (req.method === 'GET') {
    const v = verifyChallenge(u.searchParams, Deno.env.get('META_VERIFY_TOKEN'));
    return v.ok ? new Response(v.challenge, { status: 200, headers: { 'Content-Type': 'text/plain' } }) : new Response('forbidden', { status: 403 });
  }
  if (req.method !== 'POST') return new Response('method', { status: 405 });
  const raw = new Uint8Array(await req.arrayBuffer());
  const testHeader = req.headers.get('x-armada-test') ?? '';
  const test = !!testHeader && safeEqual(testHeader, Deno.env.get('BOOKING_TEST_TOKEN') ?? '\u0000');
  if (!(await verifySignature(raw, req.headers.get('x-hub-signature-256'), Deno.env.get('META_APP_SECRET')))) return Json(401, { ok: false });
  let body: J;
  try {
    body = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return Json(400, { ok: false });
  }
  // QA on a preview branch: the outcome in the answer (the events are test rows, nothing is sent)
  if (test) {
    const r = await receive(body, true, () => false);
    return Json(200, { ok: true, accepted: r.ok, results: await r.after() });
  }
  const receipt = createReceipt();
  const work = (async () => {
    try {
      const r = await receive(body, false, receipt.late);
      receipt.settle(r.ok);
      await r.after();
    } catch (e) {
      receipt.settle(false);
      console.error('social-inbound: delivery failed', String(e).slice(0, 120));
    }
  })();
  // deno-lint-ignore no-explicit-any
  const rt = (globalThis as any).EdgeRuntime;
  if (rt?.waitUntil) rt.waitUntil(work);
  if (await receipt.answer(META_ANSWER_BY_MS - (Date.now() - t0))) return Json(200, { ok: true });
  console.error('social-inbound: not stored in time — 503, Meta delivers it again', `ms=${Date.now() - t0}`);
  return Json(503, { ok: false });
});
