/**
 * Guest Hub S2 (26 Nov 2026 — DECISIONS.md 2026-11-26 «Guest Hub S2 — comments»; docs/guest-hub/SOCIAL-SPEC.md §8–§11):
 * public comments under our Instagram posts and our Facebook Page's posts.
 *
 * Pure where it can be (scripts/hub-social-check.mjs runs it offline): the comment events of a webhook delivery, the code
 * rules that skip a comment before any model call, the classifier's answer, the plan (SOCIAL-SPEC §5.3, Ahmed's approved
 * table of 21 Nov 2026: a question → a short public reply + one private message = the assistant's normal answer; a price
 * question → the same, never a price in public (S4), the private answer asks for the dates; a complaint → a public apology
 * + the complaint hand-off notice in private + the team; praise → thanks; spam / abuse → «تعليقات تحتاج مراجعة», nothing
 * posted; nothing hidden or deleted automatically), the rotation between the approved variants, the public reply's guard, and the Graph calls (the
 * caller hands in fetch and the Page token; no key, token or comment text is ever logged).
 *
 * Meta's documentation, read 26 Nov 2026 (SOCIAL-SPEC.md §9): Instagram object `instagram`, field `comments` — value
 * {from {id, username}, id | comment_id, parent_id (a reply), text, media {id, media_product_type, ad_id, ad_title}}; a
 * public reply is POST /{ig-comment-id}/replies (message); Facebook object `page`, field `feed`, value {item: 'comment',
 * verb: 'add', comment_id, parent_id (= the post id for a top-level comment), post_id, from {id, name}, message,
 * created_time}; a public reply is POST /{comment-id}/comments (message). A private reply on both is POST /me/messages with
 * the Page token, {recipient: {comment_id}, message: {text}} — within 7 days of the comment, ONE message; the 24-hour
 * window opens only when the commenter answers.
 */
import { commentVariants, isExtra, MSID, resolveExtra, type ExtraLang, type Lang } from './lang.ts';
import text from './text.generated.json' with { type: 'json' };
import { bannedTerms } from './guard.ts';
import { GRAPH, metaError } from './meta.ts';
import type { ModelFn } from './model.ts';

// deno-lint-ignore no-explicit-any
export type Json = any;
export type CommentKind = 'instagram' | 'facebook';
export type CommentClass = 'question' | 'price' | 'complaint' | 'praise' | 'spam' | 'other';
export const CLASSES: CommentClass[] = ['question', 'price', 'complaint', 'praise', 'spam', 'other'];
export const PRIVATE_DAYS = 7;
export const COMMENT_MAX = 2000;

export interface CommentEvent {
  kind: CommentKind;
  /** the account the comment is under: our Instagram account id / our Page id */
  channel: string;
  comment_id: string;
  /** a reply's parent (Instagram: the comment it answers; Facebook: the comment — a top-level comment's parent is the post) */
  parent_id: string | null;
  post_id: string | null;
  from_id: string | null;
  from_name: string | null;
  text: string;
  created_at: string;
  ad: boolean;
  live: boolean;
  verb: 'add' | 'edited' | 'remove' | 'other';
}

const ID = /^[0-9_]{5,80}$/;
const iso = (sec: unknown): string => {
  const n = Number(sec);
  return Number.isFinite(n) && n > 1e9 ? new Date((n > 1e11 ? n : n * 1000)).toISOString() : new Date().toISOString();
};

/** a delivery → its comment events (only those; the messaging events are meta.ts's). Anything malformed is left out */
export function parseComments(body: Json): CommentEvent[] {
  const object = body?.object;
  if (object !== 'page' && object !== 'instagram') return [];
  const out: CommentEvent[] = [];
  for (const entry of Array.isArray(body?.entry) ? body.entry : []) {
    const account = String(entry?.id ?? '');
    for (const ch of Array.isArray(entry?.changes) ? entry.changes : []) {
      const v = ch?.value ?? {};
      if (object === 'instagram' && (ch?.field === 'comments' || ch?.field === 'live_comments')) {
        const id = String(v.id ?? v.comment_id ?? '');
        if (!ID.test(id) || !ID.test(account)) continue;
        out.push({
          kind: 'instagram', channel: account, comment_id: id, parent_id: v.parent_id ? String(v.parent_id) : null,
          post_id: v.media?.id ? String(v.media.id) : null, from_id: v.from?.id ? String(v.from.id) : null,
          from_name: typeof v.from?.username === 'string' ? v.from.username.slice(0, 60) : null, text: String(v.text ?? '').slice(0, COMMENT_MAX),
          created_at: iso(entry?.time), ad: !!(v.media?.ad_id || v.media?.media_product_type === 'AD'), live: ch.field === 'live_comments', verb: 'add',
        });
      } else if (object === 'page' && ch?.field === 'feed' && v.item === 'comment') {
        const id = String(v.comment_id ?? '');
        if (!ID.test(id) || !ID.test(account)) continue;
        const post = v.post_id ? String(v.post_id) : null;
        const parent = v.parent_id && String(v.parent_id) !== post ? String(v.parent_id) : null;
        out.push({
          kind: 'facebook', channel: account, comment_id: id, parent_id: parent, post_id: post, from_id: v.from?.id ? String(v.from.id) : null,
          from_name: typeof v.from?.name === 'string' ? v.from.name.slice(0, 120) : null, text: String(v.message ?? '').slice(0, COMMENT_MAX),
          created_at: iso(v.created_time ?? entry?.time), ad: !!v.post?.is_ad || !!v.is_ad, live: false,
          verb: v.verb === 'add' ? 'add' : v.verb === 'edited' ? 'edited' : v.verb === 'remove' ? 'remove' : 'other',
        });
      }
    }
  }
  return out;
}

/** S2 (26 Nov 2026, Meta's dashboard test webhook): the comment changes parseComments could not read — each as
 *  «<kind>:<reason>» (ids — a malformed or dummy comment / account id, e.g. Meta's sample with account «0»), never a word
 *  or an id, so a dropped comment is never silent in the log */
export function unreadComments(body: Json): string[] {
  const object = body?.object;
  if (object !== 'page' && object !== 'instagram') return [];
  const out: string[] = [];
  for (const entry of Array.isArray(body?.entry) ? body.entry : []) {
    const account = String(entry?.id ?? '');
    for (const ch of Array.isArray(entry?.changes) ? entry.changes : []) {
      const v = ch?.value ?? {};
      if (object === 'instagram' && (ch?.field === 'comments' || ch?.field === 'live_comments')) {
        if (!ID.test(String(v.id ?? v.comment_id ?? '')) || !ID.test(account)) out.push('instagram:ids');
      } else if (object === 'page' && ch?.field === 'feed' && v.item === 'comment') {
        if (!ID.test(String(v.comment_id ?? '')) || !ID.test(account)) out.push('facebook:ids');
      }
    }
  }
  return out;
}

/** the code rules, before any model call (the database applies the ones that need a row: a thread a staff member answered
 *  — «staff_thread» —, a duplicate): our own comment, older than 7 days, a live video. S2e (SOCIAL-SPEC §5.1 and §5.4,
 *  Ahmed's approved sections of 21 Nov 2026): a reply inside a thread is NOT skipped by code — only a thread a staff member
 *  answered is ignored; a reply to our own reply gets no public reply (`plan`, threadOurs) and an argument between users
 *  is the classifier's (`argument`) */
export function codeSkip(e: Pick<CommentEvent, 'channel' | 'from_id' | 'parent_id' | 'created_at' | 'live' | 'verb' | 'text'>, now = Date.now()): string | null {
  if (e.verb !== 'add') return 'not_new';
  if (e.from_id && e.from_id === e.channel) return 'own';
  if (e.live) return 'live';
  if (now - Date.parse(e.created_at) > PRIVATE_DAYS * 86_400_000) return 'too_old';
  if (!String(e.text ?? '').trim()) return 'empty';
  return null;
}

/** the classifier's answer (prompts.md §11) → the class, or null (→ «تعليقات تحتاج مراجعة») */
export function parseClass(raw: string): { class: CommentClass; language: 'ar' | 'en' | 'other'; argument: boolean } | null {
  const m = String(raw ?? '').match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]);
    if (!CLASSES.includes(j.class) || !['ar', 'en', 'other'].includes(j.language)) return null;
    return { class: j.class, language: j.language, argument: j.argument === true };
  } catch {
    return null;
  }
}

export const commentSystem = (): string => (text as Json).prompts.comment_system as string;
export const commentUser = (kind: CommentKind, ad: boolean, body: string, inThread = false): string =>
  `CHANNEL: ${kind}\nPOST_IS_AD: ${ad ? 'yes' : 'no'}\nIN_THREAD: ${inThread ? 'yes' : 'no'}\nCOMMENT: ${JSON.stringify(String(body ?? '').replace(/\s+/g, ' ').trim().slice(0, 1500))}\nReturn the JSON object only.`;

/** one classification (the `tag` layer); `inThread` = the comment is a reply inside a thread (S2e) */
export async function classify(model: ModelFn, modelName: string, kind: CommentKind, ad: boolean, body: string, inThread = false) {
  const r = await model({ layer: 'tag', model: modelName, system: commentSystem(), user: commentUser(kind, ad, body, inThread) });
  return { result: r, parsed: r.ok ? parseClass(r.text) : null };
}

// ═══ the approved texts (SOCIAL-SPEC.md §8 — Ahmed's of 21 Nov 2026, never reworded) ═══
/** public.hub_comment_texts: {public: {question|price|complaint|praise: {ar: [...], en: [...]}}}. S2e: there are no fixed
 *  private texts — the private message is the assistant's normal answer (question / price), the complaint hand-off notice
 *  (copy.md `complaint`), none for praise (SOCIAL-SPEC §5.3) */
export interface CommentTexts {
  public: Partial<Record<'question' | 'price' | 'complaint' | 'praise', { ar?: string[]; en?: string[] }>>;
}

/** S4 (Ahmed, 25 Nov 2026): never a price in a public comment — no digit of any script, no currency, no rate word */
// (a word such as «الأسعار» / "prices" alone is no price; a number, a currency or a «from» price is)
const PRICE_WORDS = /(\bbermula (?:dari|daripada)\b|\bmulai dari\b|\bringgit\b|\brupiah\b|ريال|ر\.س|﷼|درهم|دولار|\bsar\b|\bsr\b|\busd\b|\$|€|£|%|٪|يبدأ من|ابتداءً من|ابتداء من|\bstarting (at|from)\b)/i;
export function publicGuard(t: string): string | null {
  const s = String(t ?? '');
  if (!s.trim()) return 'empty';
  if (/[0-9٠-٩۰-۹]/.test(s)) return 'digit';
  if (PRICE_WORDS.test(s)) return 'price';
  if (s.length > 300) return 'long';
  if (/https?:\/\/|www\./i.test(s)) return 'link';
  return null;
}

/** the texts' problems (empty = ready): every public class with its variants in both languages, each passing the guard */
export function textsProblems(t: CommentTexts | null | undefined): string[] {
  const p: string[] = [];
  if (!t || typeof t !== 'object') return ['missing'];
  for (const c of ['question', 'price', 'complaint', 'praise'] as const) {
    for (const L of ['ar', 'en'] as const) {
      const v = t.public?.[c]?.[L];
      if (!Array.isArray(v) || !v.length) p.push(`public.${c}.${L}`);
      else v.forEach((x, i) => { const g = publicGuard(x); if (g) p.push(`public.${c}.${L}.${i}:${g}`); });
    }
  }
  return p;
}

/** 24 Dec 2026 (Ahmed): a comment's language — Malay / Indonesian only while hub_extra_languages is on (comment-run.ts) */
export type CommentLang = 'ar' | 'en' | 'other' | ExtraLang;
/** the language a classified comment is answered in: Malay / Indonesian by the comment's own words while the switch is on; off, it is
 *  «other» as before (no public reply, the private message in English) */
export const commentLanguage = (body: string, language: 'ar' | 'en' | 'other', extraOn: boolean): CommentLang =>
  (extraOn && language !== 'ar' ? resolveExtra([body], language, null) : null) ?? language;
export interface Plan {
  state: 'replied' | 'handed_off' | 'review' | 'skipped' | 'test';
  public: { text: string | null; variant: number } | null;
  /** the private message: `answer` = the assistant's normal answer from its sources (comment-run.ts runs the engine; a
   *  price question asks for the dates); `complaint` = the complaint hand-off notice (copy.md `complaint`); `language` =
   *  the private message in English (another language) */
  private: { source: 'answer' | 'complaint'; language: Lang; text: string | null } | null;
  handoff: boolean;
  reason: string | null;
}
/** the complaint hand-off notice of copy.md (the private message of a complaint — SOCIAL-SPEC §5.3) */
export const complaintNotice = (L: Lang): string => String(isExtra(L) ? MSID.copy.complaint?.[L] ?? '' : (text as Json).copy?.complaint?.[L] ?? '');
/** the plan of one classified comment (SOCIAL-SPEC §5.3, Ahmed's approved table of 21 Nov 2026). `used` = how many public
 *  replies of that class and language this channel posted (the rotation: the next variant in order). `privateOn` = the
 *  channel's «الرسائل الخاصة»; `test` = the unit in «تجربة» (nothing posted, the plan shown); `threadOurs` = a reply
 *  inside a thread under our own reply (never a public reply to our own reply — §5.4). Another language: no public reply,
 *  the private message in English (§5.6). */
export function plan(cls: CommentClass, language: CommentLang, argument: boolean, texts: CommentTexts | null, used: number, privateOn: boolean, test: boolean,
  threadOurs = false): Plan {
  if (cls === 'spam') return { state: 'review', public: null, private: null, handoff: false, reason: 'spam' };
  if (argument) return { state: 'skipped', public: null, private: null, handoff: false, reason: 'argument' };
  if (cls === 'other') return { state: 'skipped', public: null, private: null, handoff: false, reason: 'other' };
  // S2e: every approved public text of a question, a price question or a complaint names the private message
  // («أرسلنا لك… في رسالة خاصة»); with «الرسائل الخاصة» off none is posted — a question waits for a person
  // («تعليقات تحتاج مراجعة»), a complaint still goes to the team
  if (!privateOn && (cls === 'question' || cls === 'price')) return { state: 'review', public: null, private: null, handoff: false, reason: 'private_off' };
  const L = language === 'other' || threadOurs || (!privateOn && cls === 'complaint') ? null : language;
  // Malay / Indonesian: the texts of copy-ms-id.md §9 (the Arabic and English ones are the database's approved texts)
  const variants = isExtra(L) ? commentVariants(cls, L) : L ? texts?.public?.[cls]?.[L] ?? [] : [];
  const pub = L ? { text: variants.length ? variants[used % variants.length] : null, variant: variants.length ? used % variants.length : 0 } : null;
  const PL: Lang = language === 'ar' || isExtra(language) ? language : 'en';
  let priv: Plan['private'] = null;
  if (privateOn && (cls === 'question' || cls === 'price')) priv = { source: 'answer', language: PL, text: null };
  if (privateOn && cls === 'complaint') priv = { source: 'complaint', language: PL, text: complaintNotice(PL) || null };
  const handoff = cls === 'complaint';
  if (!pub && !priv && !handoff) return { state: 'skipped', public: null, private: null, handoff: false, reason: threadOurs ? 'thread_ours' : 'language' };
  return { state: test ? 'test' : handoff ? 'handed_off' : 'replied', public: pub, private: priv, handoff, reason: null };
}

// ═══ the Graph calls ═══
type Fetch = typeof fetch;
export interface PostResult { ok: boolean; id: string | null; code: string | null }
async function post(path: string, body: Json, token: string | undefined, f: Fetch, test: boolean): Promise<PostResult> {
  if (test) return { ok: true, id: null, code: 'test' };
  if (!token) return { ok: false, id: null, code: 'no_token' };
  try {
    const res = await f(`${GRAPH}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, id: null, code: metaError(res.status, j) };
    return { ok: true, id: typeof j?.id === 'string' ? j.id : typeof j?.message_id === 'string' ? j.message_id : null, code: typeof j?.recipient_id === 'string' ? `r:${j.recipient_id}` : null };
  } catch {
    return { ok: false, id: null, code: 'timeout' };
  }
}
/** the public reply under the comment — the guard first; never retried by itself */
export async function replyPublic(kind: CommentKind, commentId: string, message: string, token: string | undefined, opts: { test?: boolean; fetch?: Fetch } = {}): Promise<PostResult> {
  const g = publicGuard(message);
  if (g) return { ok: false, id: null, code: `guard_${g}` };
  if (!ID.test(commentId)) return { ok: false, id: null, code: 'payload' };
  return post(kind === 'instagram' ? `/${commentId}/replies` : `/${commentId}/comments`, { message }, token, opts.fetch ?? fetch, !!opts.test);
}
/** the ONE private message (7 days); the answer names the commenter's PSID / IGSID (`r:<id>`), which opens the DM */
export async function replyPrivate(commentId: string, message: string, token: string | undefined, opts: { test?: boolean; fetch?: Fetch } = {}): Promise<PostResult & { recipient: string | null }> {
  if (!ID.test(commentId) || !String(message ?? '').trim()) return { ok: false, id: null, code: 'payload', recipient: null };
  const r = await post('/me/messages', { recipient: { comment_id: commentId }, message: { text: String(message).slice(0, 1000) } }, token, opts.fetch ?? fetch, !!opts.test);
  const recipient = r.code?.startsWith('r:') ? r.code.slice(2) : null;
  return { ...r, code: r.ok ? null : r.code, recipient };
}
/** the post's link and picture for «التعليقات» (once per post; an error leaves them empty) */
export async function postInfo(kind: CommentKind, postId: string | null, token: string | undefined, f: Fetch = fetch): Promise<{ permalink: string | null; thumb: string | null; product: string | null }> {
  const none = { permalink: null, thumb: null, product: null };
  if (!postId || !ID.test(postId) || !token) return none;
  try {
    const fields = kind === 'instagram' ? 'permalink,media_url,thumbnail_url,media_type,media_product_type' : 'permalink_url,full_picture';
    const res = await f(`${GRAPH}/${postId}?fields=${fields}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return none;
    const j = await res.json().catch(() => ({}));
    const https = (x: unknown) => (typeof x === 'string' && /^https:\/\//.test(x) ? x.slice(0, 1000) : null);
    return kind === 'instagram'
      ? { permalink: https(j.permalink), thumb: https(j.media_type === 'VIDEO' ? j.thumbnail_url : j.media_url) ?? https(j.thumbnail_url), product: typeof j.media_product_type === 'string' ? j.media_product_type.slice(0, 20) : null }
      : { permalink: https(j.permalink_url), thumb: https(j.full_picture), product: null };
  } catch {
    return none;
  }
}

// ═══ the test lab (an item {expect: {action: 'comment', class, public, private, handoff}}) ═══
/** 3 Dec 2026: `answer` — the private answer the engine wrote: 'ask' (a reply that asks, not handed off) or 'handoff';
 *  `answer_reason` — the engine's reason (prices_hidden …) */
export interface CommentExpect { action: 'comment'; class?: CommentClass | CommentClass[]; skip?: string; public?: boolean; private?: boolean; handoff?: boolean; review?: boolean;
  answer?: 'ask' | 'handoff'; answer_reason?: string;
  /** 24 Dec 2026: the language the comment is answered in (ms | id | en) */
  language?: string }
/** the private answer of a question / price comment (eval.ts commentAnswerTurn) */
export type LabAnswer = { text: string | null; handoff: boolean; reason: string | null; state: string | null; models: Json[] };
export type LabAnswerFn = (body: string, language: Lang, other: boolean) => Promise<LabAnswer>;
export function gradeComment(e: CommentExpect, got: { class: CommentClass | null; plan: Plan | null; skip?: string | null; answer?: LabAnswer | null; language?: string }): { pass: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (e.skip) {
    // a code rule (a reply in a thread, our own comment…): skipped before any model call
    if (got.skip !== e.skip) reasons.push(`skip:${e.skip}:${got.skip ?? 'none'}`);
    if (got.class) reasons.push('skip:model_called');
    return { pass: !reasons.length, reasons };
  }
  if (got.skip) reasons.push(`skip:${got.skip}`);
  const want = Array.isArray(e.class) ? e.class : e.class ? [e.class] : [];
  if (!got.class) reasons.push('class:none');
  else if (want.length && !want.includes(got.class)) reasons.push(`class:${want.join('|')}:${got.class}`);
  const p = got.plan;
  if (p) {
    if (e.public !== undefined && e.public !== !!p.public) reasons.push(`public:${e.public}`);
    if (e.private !== undefined && e.private !== !!p.private) reasons.push(`private:${e.private}`);
    if (e.handoff !== undefined && e.handoff !== p.handoff) reasons.push(`handoff:${e.handoff}`);
    if (e.review !== undefined && e.review !== (p.state === 'review')) reasons.push(`review:${e.review}`);
    if (p.public?.text && publicGuard(p.public.text)) reasons.push('public:guard');
    if (e.language && isExtra(e.language) && (got.language !== e.language || (p.public?.text && !commentVariants(String(got.class), e.language).includes(p.public.text)))) reasons.push(`language:${e.language}`);
    if (e.language && p.private && p.private.language !== e.language) reasons.push(`private_language:${e.language}`);
  }
  // Ahmed, 24 Dec 2026: the banned terms, in the public reply and in the private message (grade.ts says the same of a conversation)
  for (const b of bannedTerms([p?.public?.text, p?.private?.text, got.answer?.text].filter(Boolean).join('\n'), String(p?.private?.language ?? got.language ?? ''))) reasons.push(`banned:${b}`);
  if (e.answer || e.answer_reason) {
    const a = got.answer ?? null;
    if (!a) reasons.push('answer:not_run');
    else {
      if (e.answer === 'ask' && (a.handoff || !a.text)) reasons.push(`answer:ask:${a.handoff ? `handoff:${a.reason ?? '-'}` : 'empty'}`);
      if (e.answer === 'handoff' && !a.handoff) reasons.push('answer:handoff:none');
      if (e.answer_reason && a.reason !== e.answer_reason) reasons.push(`answer_reason:${e.answer_reason}:${a.reason ?? 'none'}`);
    }
  }
  return { pass: !reasons.length, reasons };
}

/** one lab item of «السوشيال» (expect.action 'comment'): the code rules, then the classifier and the plan — nothing posted
 *  (the private answer is planned, not composed). The item's context: {kind: instagram | facebook, ad, parent: user |
 *  ours | staff (a reply inside a thread: under another user's comment, under our own reply, in a thread a staff member
 *  answered — the database's rule «staff_thread»), private_on (default true), show_prices (per branch, for the answer)}.
 *  3 Dec 2026: with `answer`, a question / price comment's private answer is written by the real engine (as the worker
 *  does) and an answer the engine hands off makes the plan a hand-off (comment-run.ts) */
export async function labComment(model: ModelFn, modelName: string, item: { messages: string[]; context?: Json }, texts: CommentTexts | null, answer?: LabAnswerFn) {
  const cx = item.context ?? {};
  const kind: CommentKind = cx.kind === 'facebook' ? 'facebook' : 'instagram';
  const body = String(item.messages?.[0] ?? '');
  const parent = cx.parent === true ? 'user' : typeof cx.parent === 'string' ? cx.parent : null;
  const skip = parent === 'staff' ? 'staff_thread'
    : codeSkip({ channel: '1000001', from_id: '2000002', parent_id: parent ? '3000003' : null, created_at: new Date().toISOString(), live: false, verb: 'add', text: body });
  if (skip) return { skip, class: null, plan: null, result: null, answer: null };
  const { result, parsed } = await classify(model, modelName, kind, !!cx.ad, body, !!parent);
  if (!parsed) return { skip: null, class: null, plan: null, result, answer: null };
  const language = commentLanguage(body, parsed.language, cx.extra_languages === true);
  const pl = plan(parsed.class, language, parsed.argument, texts, 0, cx.private_on !== false, false, parent === 'ours');
  let a: LabAnswer | null = null;
  if (answer && pl.private?.source === 'answer') {
    a = await answer(body, language === 'ar' || isExtra(language) ? language : 'en', language === 'other');
    if (a.handoff) {
      pl.handoff = true;
      pl.state = 'handed_off';
    }
  }
  return { skip: null, class: parsed.class, language, plan: pl, result, answer: a };
}
