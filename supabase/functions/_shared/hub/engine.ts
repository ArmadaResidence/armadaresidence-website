/**
 * Guest Hub — the turn (session H5, 14 Nov 2026; spec §2.1 the three layers and the executor, §2.6, §2.10, §7.3, §7.4).
 *   claim (the database: hub_turn_claim) → rate limits → understand (Haiku; one retry) → decide (machine.ts, pure) →
 *   execute: answer (sources → compose (Sonnet) → guard, one retry with the reason → the fixed fallback and a hand-off),
 *   ask, fixed replies (copy.md), the «يبدأ من» lines (the adapter), the booking status, hand-off (the notice, the code-
 *   composed note, the complaint email), transfer, close, noop → finish (the database: hub_turn_finish).
 * Everything that does I/O is injected (Deps), so scripts/hub-machine-check.mjs and the fixture replay run it offline.
 * Nothing here logs a guest's words or the understanding.
 */
import { cancelConfirmations } from './cancel.ts';
import { bookingMissing, decide, handoffNote, maxRooms, replyLicence, roomPriceAsked, ROOM_GONE_TOPICS, type Action, type Context, type Decision, type Draft, type Event, type State } from './machine.ts';
import { applyDates, applyFloor, extractJson, understandStatic, understandUser, validateUnderstanding, type Lists, type Understanding } from './understand.ts';
import { addDaysIso, confirmDateText, hourFor, monthNamed, nightsOf as nightsBetweenIso, normalize as normDates, notedDate, nowLine, stayDateText } from './dates.ts';
import { buttonForText, COPY, nightButtonForText, fixed as fixedBase, greeting, hasSalaam, quickReplies, salaamGreeting, statusText, stripOpening, thirdLanguage, titleLangs, type Lang, type Persona } from './copy.ts';
import { composeExamples, composeSystem, composeUser, parseComposed, summarySystem, understandDeparture, understandSchema, understandSystem, withGreeting } from './compose/index.ts';
import { cleanSummary, refOrRoom, summaryOk, summaryUser } from './staff.ts';
import { buildPayload, cardIds, guardPayload, hasSource, offersFor, packagePriceOn, packagesDay, packagesLive, packagesRunning, packageUnpriced, salesCard, type OfferItem, type Payload } from './sources/index.ts';
import { guard, retryReason, stripSourceLines, unjoin, wordingOnly } from './guard.ts';
import { costOf, type Layer, type ModelFn, type ModelResult } from './model.ts';
import { isCartMessage, usableSkills } from './skills/index.ts';
import type { AdapterResult, EventOption, InventoryAdapter, Stay } from './adapter/index.ts';
import {
  bookButton, breakfastButtons, breakfastEff, breakfastFees, breakfastLine, cardBody, CHAT_REQUEST_ONLY, contradictsTeam, guestsText, hasMore, moreButton, nightsText, nothingInstantButtons,
  orderCards, pageOf, parseTap, partyRank, prefilledUrl, quoteFresh, quoteKey, sameQuoteKey, teamPrices, shownAvailable, summaryBody, summaryButtons, summaryIsRequest,
  typedSummaryButton, agesComplete, mealEff, type DraftQuote, type Fmt, type QuoteCard,
  cardBodyMulti, matchesFeature, partySplit, roomsOf, roomsText, summaryMultiBody, takeButton,
  addSummary, bookingButton, confirmInTurn, summarySays, typedTap,
} from './booking.ts';
import { breakfastButtonForText, brief, legacy, matchPlan, mealChosen, namedPlan, offered, planButtonForText, planChoices, planLines, planName, plansFlow, type PlanOption } from './meals.ts';
import { agesGiven, applyAges, applySiteRequest, exampleDates, nightlyPrice, siteRequest } from './facts.ts';
import { bareAck, branchElsewhere, confirmedUpcoming, coupleWords, dropTrailingAsk, familyWords, groupWords, guestBookings, maySilence, nearSame, nudgeOnly, packageWords, partnerWords, reasonPhrase, recentCancel, repeatedInbound, riyalWord, robotTurn, roomWords, scriptLang, sentLines, suiteShown, staffNamed, staffNames, turnFlags, pickBooking, withoutQuotes, promisesTeam, TEAM_ARRANGES } from './context.ts';
import { clockGiven, contractLink, extendSpan, fullSentence, lostItem, lostWords, namedTypes, nameGiven, ownWords, pastStay, placeGiven, perNight, requestFlags, turnLanguage, withoutPerNight, wrongNumber } from './requests.ts';
import { makeRef } from '../ref.ts';
import { phoneFromText } from './meta.ts';
import { baseOf, extraDate, gloss, isExtra, latinSalaam, pick, resolveExtra, unit as unitWord, type ExtraLang } from './lang.ts';
import {
  SENSITIVE, TRANSCRIBE_MODEL, TRANSCRIBE_PROMPT, VOICE_LANGUAGES, VOICE_MAX_SECONDS, audioSeconds, imageLine, mediaGate, mediaLine, parseVision, problemLineOk,
  transcriptVerdict, visionSystem, visionUser, type MediaResult, type MediaRoute, type TranscribeResult, type Vision,
  bookingNote, DOCUMENT_MAX_BYTES, documentKind, documentSystem, documentUser, parseDocument, type DocumentRead,
} from './media.ts';
import { unzip } from './departures.ts';

// deno-lint-ignore no-explicit-any
type Json = any;

export interface Deps {
  model: ModelFn;
  /** 30 Nov 2026: the clock of the stored quote's age (checks only; the wall clock otherwise) */
  now?: () => number;
  /** public.hub_knowledge_for */
  /** S2e: `words` = the guest's own words this turn — they rank the cards inside a topic (never cut by the cap) */
  knowledge: (unit: string, topics: string[], lang: Lang, branch: string | null, words?: string) => Promise<{ cards: Json[]; faq: Json[]; rules?: Json[] }>;
  /** the offers' live snapshot rows */
  offers: () => Promise<Json[]>;
  adapter: InventoryAdapter;
  /** booking-request/content.generated.json */
  content: Json;
  /** internal.hub_forbidden_terms() — the claim hands it over; a test may override it */
  forbidden?: string[];
  longDate: (iso: string, L: Lang) => string;
  sarText: (amount: number, L: Lang) => string;
  /** H7: voice notes and images — absent = every voice note and image goes to the team as before */
  media?: MediaDeps;
  /** H8: the room types' published covers ({'<branch>/<slug>': https JPEG}) — the site's /_room-covers.json; absent = no image */
  covers?: () => Promise<Record<string, string>>;
  /** 1 Jan 2027: the guest's messages of the last hour in this conversation (read only when the message limit is reached); absent = the history */
  lastHour?: () => Promise<{ body: string | null; button_id: string | null }[]>;
}

/** H7: the media of a turn — the file, the transcription (OpenAI), and optionally a recorded classification */
export interface MediaDeps {
  /** the file's bytes: hub-media (live), the upload («المحاكي»), or a recorded fixture; null = not stored or unreadable */
  load: (m: Json) => Promise<{ bytes: Uint8Array; mime: string } | null>;
  transcribe: (f: { bytes: Uint8Array; mime: string }, o: { model: string; languages?: string[]; prompt?: string }) => Promise<TranscribeResult>;
  /** a recorded classification (the test lab, the fixtures): skips the vision call */
  classify?: (m: Json) => Promise<Vision | null | undefined>;
  /** 1 Jan 2027: a recorded reading of a document (the test lab) — skips the model call */
  readDocument?: (m: Json) => Promise<DocumentRead | null | undefined>;
}

export interface OutMsg {
  seq: number;
  kind: 'text' | 'interactive';
  body: string;
  payload: Record<string, unknown>;
  source_card_ids: string[];
  notice?: boolean;
  licensed?: boolean;
  /** H6: the ids the composed reply cited (cards, faq:<key>) — read by the test lab's grading, not stored */
  used?: string[];
  /** a hand-off notice (H6 gaps): merged into the answer before it, so the guest gets one message; the stored payload says
   *  `handoff: true` and the conversation keeps waiting for the team when it is sent (hub_send_finish) */
  handoff?: boolean;
  /** 29 Dec 2026: written by the model this turn — an answer, or one that also asks for what is missing (one question per reply) */
  composed?: 'answer' | 'ask';
}
export interface Finish {
  status: 'done' | 'failed' | 'skipped';
  error?: string;
  understanding?: Understanding | null;
  decision?: Record<string, unknown>;
  models: { layer: Layer; model: string; input_tokens: number; output_tokens: number; latency_ms: number; ok: boolean; error?: string; cost_usd: number }[];
  guard_refusals: string[][];
  topics: string[];
  language?: 'ar' | 'en';
  /** 24 Dec 2026: the guest writes in Malay / Indonesian (ms | id; null = Arabic or English again) — only while
   *  hub_extra_languages is on; `language` stays 'en' beside it (everything that exists in two languages) */
  guest_language?: ExtraLang | null;
  state?: State;
  reason?: string;
  priority?: 'high';
  failed: 'reset' | 'inc' | 'keep';
  out_of_scope_inc?: boolean;
  draft?: { id?: string; kind: Draft['kind']; fields: Record<string, unknown>; quote?: DraftQuote | null } | null;
  draft_close?: string | null;
  draft_replace?: boolean;
  messages: OutMsg[];
  note?: string;
  /** 6 Dec 2026: the calendar's price differs from a price the team sent earlier — sent anyway; the dashboard alert (note + tag) */
  price_conflict?: { team: number[]; calendar: number[] };
  unanswered?: string[];
  tags_add?: string[];
  /** H6c: the turn resumed the assistant after a staff reply (a hand-off from it is a new one) */
  resumed?: boolean;
  /** H6c: «بانتظار موظف» — the assistant's flow under the waiting hand-off */
  resume_state?: State | null;
  /** H6c: a further request joined the waiting hand-off */
  handoff_add?: boolean;
  /** H6c: the staff alert's «المطلوب» line (the model's, checked) and the booking ref or room the guest gave */
  handoff_summary?: string | null;
  /** 19 Nov 2026: a package order for another branch — the branch whose reception takes the new hand-off */
  handoff_branch?: string | null;
  handoff_ref?: string | null;
  /** H7: what each voice note / image of the turn became (stored on hub_messages; never a screenshot's reading) */
  media?: MediaResult[];
  /** H7: the transcriptions made (hub_usage_daily layer transcribe, per minute) */
  audio?: { model: string; seconds: number; ok: boolean; error?: string }[];
  /** 15 Nov 2026 (Ahmed): a group or hall request for sales — the partner enquiry to store and email (hub-agent:
   *  public.hub_partner_from_turn → the sales email), or the details added to one already sent (update) */
  partner?: { ref: string; kind: 'hall' | 'group'; fields: Record<string, unknown>; update: boolean } | null;
  /** H9: the guest answered the departure check (hub-agent records it: public.hub_departure_answer) */
  departure?: { id: string; choice: 'leave' | 'extend'; via: 'button' | 'typed' } | null;
  /** H8 (16 Nov 2026): a reservation the chat made this turn — hub-agent sends the official template and the reception
   *  emails exactly as for a website booking, BEFORE the turn's own messages (never in a test run: simulated there) */
  booking?: { status: 'confirmed' | 'request'; ref: string; data: Record<string, unknown> } | null;
  /** 6 Dec 2026: a cancellation request made in this turn (a reference not on the guest's number) — hub-agent emails the holders */
  cancel_request?: { request_id: string; created: boolean } | null;
  /** H8: the room types quoted without a published cover (their cards went without an image) */
  no_cover?: string[];
  /** H10: «ما زال طلبك مع فريق الاستقبال…» went — the staff on shift are alerted again (hub_turn_finish) */
  realert?: boolean;
  /** H11: a booking request of this phone still waiting — the staff on shift alerted again (its ref) */
  realert_request?: string | null;
  /** S1: «السوشيال» — the branch the guest named (kept on the conversation), the question waiting for it, and that it was answered */
  conversation_branch?: 'airport-road' | 'shafa-road' | null;
  branch_pending?: { topics: string[]; intents: string[] } | null;
  branch_pending_clear?: boolean;
}
export interface Outcome {
  finish: Finish;
  complaint: boolean;
  /** a model call answered that the credit balance is too low / one succeeded */
  credit: 'exhausted' | 'ok' | null;
  /** H6 pass 3: the model could not be reached for this turn (after model.ts's own retries) — the error kind; the turn went
   *  to the team with the no-source notice and hub-agent raises the «model_error» alert */
  model_error?: string | null;
}

/** model errors that mean "the model could not be reached" (never "it answered something invalid") — no retry here:
 *  model.ts has already retried the transient ones with backoff */
export const MODEL_DOWN = new Set(['rate_limit', 'overloaded', 'network', 'timeout', 'other', 'bad_request', 'not_configured']);

// 'unsupported' (a kind the router does not read — a poll, an unknown type) is answered as media: the media notice and the
// team, never the failed-understanding path (H6 pass 4, 14 Nov 2026)
const MEDIA = new Set(['image', 'audio', 'video', 'document', 'location', 'sticker', 'contacts']);
/** a reaction, or a kind the router does not read: no reply and no hand-off (H6 pass 5 — Ahmed's test of 14 Nov 22:27) */
const SILENT = new Set(['reaction']);
const NOTICE_KEYS = new Set(['third_language', 'departure_extend']);

/** « و» / " and " between two names, in the guest's language */
const andWord = (L: Lang): string => (isExtra(L) ? ` ${unitWord('and', L)} ` : L === 'en' ? ' and ' : ' و');

/** the unit's name in a guest message (copy.md §1: branches.json name, or the venue's) */
export function unitName(c: Json, unit: Json, L: Lang): string {
  if (unit.kind === 'dining' && unit.venue) return pick(L, unit.venue.name_ar, unit.venue.name_en);
  const b = (c.branches as Json[]).find((x) => x.slug === unit.branch);
  // S1: «السوشيال» speaks as the brand until the guest names a branch
  if (unit.kind === 'brand' && !b) return L === 'ar' ? 'أرمادا ريزيدنس' : 'Armada Residence';
  return String(b ? pick(L, b.name_ar, b.name_en) : pick(L, unit.name_ar, unit.name_en));
}
/** S1: the facts of these cards differ by branch — both branches' own cards came back (a shared card answers for both) */
export function branchDepends(k: Json): boolean {
  // S2 (26 Nov 2026, the lab — s2-01): a card of BOTH branches is no branch's own (its `branch` reads airport-road)
  const bs = new Set(((k?.cards ?? []) as Json[]).filter((c) => !sharedCard(c)).map((c) => c.branch).filter((b) => b === 'airport-road' || b === 'shafa-road'));
  return bs.size >= 2;
}
/** S2: a card tagged with both branches (or «السوشيال») holds for both — the same answer whichever the guest means */
export const sharedCard = (c: Json): boolean => {
  const u: string[] = Array.isArray(c?.unit_keys) ? c.unit_keys : [];
  return (u.includes('airport-road') && u.includes('shafa-road')) || u.includes('social');
};
const SHARED_STOP = new Set(['عندكم', 'عندكوا', 'عندكو', 'عندك', 'فيه', 'في', 'هل', 'يوجد', 'موجود', 'متوفر', 'متوفره', 'غرف', 'الغرف', 'الغرفه', 'غرفه', 'الغرفة',
  'تجهيزات', 'التجهيزات', 'ايش', 'وش', 'شو', 'ماذا', 'كيف', 'ممكن', 'لو', 'سمحت', 'الفندق', 'فندق',
  'do', 'you', 'have', 'the', 'rooms', 'room', 'in', 'is', 'are', 'there', 'any', 'what', 'your', 'a', 'an', 'amenities', 'hotel', 'please',
  // 24 Dec 2026 (the lab's s14-02): English words that name no fact — «with» alone kept one groups card and dropped the sales contacts
  'with', 'would', 'like', 'want', 'need', 'and', 'for', 'our', 'can', 'could', 'how', 'much', 'this', 'that', 'from', 'about', 'some', 'set', 'get', 'good', 'hello', 'dear', 'morning', 'evening', 'thanks', 'thank']);
const sharedNorm = (x: string) => String(x ?? '').toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[ً-ْـ]/g, '');
/** S2 (the lab — s2-01 «عندكوا شامبو؟» asked «في أي فرع تقصد…؟»): on «السوشيال» with no branch known, a card of both
 *  branches that names the guest's own word answers for both — those cards only, no branch question. A general
 *  question («إيش تجهيزات الغرف؟») names no such word, so it still asks the branch. */
export function sharedAnswer(k: Json, guestText: string): Json | null {
  const words = sharedNorm(guestText).replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w.length >= 3 && !SHARED_STOP.has(w));
  if (!words.length) return null;
  const hit = ((k?.cards ?? []) as Json[]).filter((c) => sharedCard(c) && words.some((w) => sharedNorm(`${c.title ?? ''} ${c.text ?? ''}`).includes(w)));
  // its branch reads «both» in the payload (a both-branches card's `branch` is its first unit's — the lab's third run)
  return hit.length ? { ...k, cards: hit.map((c) => ({ ...c, branch: 'both' })) } : null;
}
/** S1: «في أي فرع تقصد…؟»'s quick replies — the branches' short names (after «أرمادا ريزيدنس –») */
export function branchButtons(c: Json, L: Lang): { id: string; title: string }[] {
  return ['airport-road', 'shafa-road'].map((slug) => {
    const b = (c.branches as Json[]).find((x) => x.slug === slug);
    const name = String(b ? pick(L, b.name_ar, b.name_en) : slug);
    return { id: `hubb:${slug}`, title: name.split(/\s[–-]\s/).pop()!.trim().slice(0, 20) };
  });
}
const branchName = (c: Json, slug: string, L: Lang) => {
  const b = (c.branches as Json[]).find((x) => x.slug === slug);
  return String(b ? pick(L, b.name_ar, b.name_en) : slug);
};
/** {branch_name} / {other_branch} in copy.md §5 (Ahmed, 19 Nov 2026): «فرع طريق المطار» / "our Airport Road branch" — the
 *  branch's own name after «أرمادا ريزيدنس –» */
export const branchLabel = (c: Json, slug: string, L: Lang): string => {
  const short = branchName(c, slug, L).split(/\s+[–-]\s+/).pop()!.trim();
  return isExtra(L) ? unitWord('branch_label', L, { branch: short }) : L === 'en' ? `our ${short} branch` : `فرع ${short}`;
};
/** {package} (19 Nov 2026): the package's name in a live packages offer when the guest's word names one («الذهبية» /
 *  "gold" → «الباقة الذهبية» / "Gold Package"); else the guest's word as a package («الباقة …») */
export function packageLabel(raw: string, rows: Json[], L: Lang): string {
  const norm = (x: string) => x.toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/[ً-ْـ]/g, '')
    .replace(/(^|\s)(ال)?باق(ه|ات)(?=\s|$)/g, ' ').replace(/packages?/g, ' ').replace(/(^|\s)ال/g, '$1').replace(/\s+/g, ' ').trim();
  const core = norm(raw);
  if (core.length >= 2) {
    for (const r of rows ?? []) {
      const o = r?.live ?? r;
      if (!o || o.kind !== 'packages' || !Array.isArray(o.packages)) continue;
      for (const p of o.packages as Json[]) {
        const names = [p?.name_ar, p?.name_en].filter((x) => typeof x === 'string' && x.trim()).map((x) => norm(String(x)));
        if (names.some((n) => n === core || n.split(' ').includes(core) || core.split(' ').includes(n))) {
          const own = String(pick(L, p.name_ar, p.name_en) ?? '').trim();
          if (own) return own;
        }
      }
    }
  }
  return L === 'ar' && /^[ء-ي]/.test(raw) && !/^(?:ال)?باق/.test(raw) ? `الباقة ال${raw.replace(/^ال/, '')}` : raw;
}

/** 26 Dec 2026 (Ahmed): a reply cut to two messages — every plain text in one, then the ONE question (the package question
 *  first) or, when rooms were quoted, the first card with «غرف أخرى» for the rest */
export function twoMessages(all: OutMsg[], more: (page: number) => { id: string; title: string }[]): OutMsg[] {
  const texts = all.filter((m) => m.kind === 'text');
  const cards = all.filter((m) => m.kind !== 'text' && m.payload?.room_card);
  const asks = all.filter((m) => m.kind !== 'text' && !m.payload?.room_card);
  const head = texts.length ? [{ ...texts[0], body: texts.map((m) => m.body).join('\n\n'), payload: Object.assign({}, ...texts.map((m) => m.payload)),
    source_card_ids: [...new Set(texts.flatMap((m) => m.source_card_ids ?? []))] } as OutMsg] : [];
  if (cards.length) {
    const own = (cards[0].payload.buttons ?? []) as { id: string; title: string }[];
    return [...head, { ...cards[0], payload: { ...cards[0].payload, buttons: [...own, ...(all.length > texts.length + 1 ? more(0) : [])].slice(0, 3) } }];
  }
  const ask = asks.find((m) => m.payload?.package_question) ?? asks[0];
  return [...head, ...(ask ? [ask] : [])];
}

/** the guest's own texts of the conversation, newest first (at most six) */
const guestSaid = (claim: Json): string[] => ((claim.history ?? []) as Json[]).filter((h) => h.author === 'guest').map((h) => String(h.body ?? '')).filter(Boolean).slice(-6).reverse();

/** 26 Dec 2026 (Ahmed's items 4 and 13): the dates already on the table, for the dates of this message — the open stay's; the
 *  arrival waiting for its confirmation or the package's date (`_noted`); a day the guest wrote earlier (`_heard`, unless «تواريخ
 *  أخرى» put it aside). A departure written alone completes them, a weekday alone is read against them */
export function knownDates(claim: Json): Record<string, unknown> | null {
  const d = claim.draft as { kind?: string; fields?: Record<string, unknown> } | null;
  const f = d?.fields ?? {};
  const stay = d?.kind === 'stay' || d?.kind === 'extend';
  const pend = stay && f._dates_pending && typeof f._dates_pending === 'object' ? (f._dates_pending as { check_in?: string | null }).check_in ?? null : null;
  const noted = d?.kind === 'package' ? (typeof f.date === 'string' ? f.date : null) : stay && !f.check_in ? pend : null;
  const heard = f._dates_reset === true ? null : notedDate(guestSaid(claim), String(claim.today ?? ''));
  const base = d?.kind === 'package' ? { nights: f._nights ?? null } : d ? f : {};
  return d || heard ? { ...base, _noted: noted, _heard: heard } : null;
}

/** 26 Dec 2026 (Ahmed's item 2): the occasion's date the guest gave — in this message, on the open package or stay, or earlier in
 *  the conversation; a month alone («في يناير») counts as its first day (its prices). Null = none given */
export function occasionOf(claim: Json, u: Understanding | null, read: string[], exact = false): string | null {
  const monthOf = (texts: string[]) => (exact ? null : monthNamed(texts, String(claim.today ?? '')));
  const today = String(claim.today ?? '');
  const f = (claim.draft?.fields ?? {}) as Record<string, unknown>;
  const iso = (x: unknown) => (typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && x >= today ? x : null);
  return iso(u?.check_in) ?? iso(u?.dates_read?.check_in) ?? monthOf(read)
    ?? (claim.draft?.kind === 'package' ? iso(f.date) : claim.draft?.kind === 'stay' ? iso(f._pkg_date) ?? iso(f.check_in) ?? iso((f._dates_pending as Json)?.check_in) : null)
    ?? iso(notedDate(guestSaid(claim), today)) ?? monthOf(guestSaid(claim));
}

/** 1 Jan 2027: the understanding's dates without the ones that stand only inside a sentence the guest quotes (`mine` = the message
 *  without its quotations) */
export function ownDates(u: Understanding, mine: string[]): Understanding {
  const rest = normDates(mine.join(' ')).replace(/\s+/g, ' ');
  const said = (x: string | null | undefined): string | null => (x && rest.includes(normDates(x).replace(/\s+/g, ' ').trim()) ? x : null);
  const next = { ...u, arrival_text: said(u.arrival_text), departure_text: said(u.departure_text), dates_text: said(u.dates_text) } as Understanding;
  return next.arrival_text || next.departure_text || next.dates_text ? next : { ...next, check_in: null, check_out: null, dates_read: null, dates_calendar: null } as Understanding;
}

/** H10: the counts the guest gave in this turn (adults, children, the children's ages, nights, rooms) — a reply may repeat
 *  them; prices never come from here */
export function guestGave(u: Understanding | null): Record<string, unknown> | null {
  if (!u) return null;
  const k: Record<string, unknown> = {};
  for (const x of ['adults', 'children', 'nights', 'rooms_count'] as const) if (typeof u[x] === 'number') k[x] = u[x];
  if (Array.isArray(u.child_ages) && u.child_ages.length) k.child_ages = u.child_ages;
  return Object.keys(k).length ? { guest_gave: k } : null;
}

/** H10 (Ahmed's decision of 23 Oct 2026 — policies; Armada_Website_Facts §1.3, §6.3): the guests a type is limited by are
 *  the ADULTS — its beds (2 in rooms, studios and one-bedroom suites, 4 in two-bedroom suites) and one extra bed where the
 *  type accepts it; children are not counted and have no limit per room */
export function partySize(f: Record<string, unknown>): number {
  return Math.max(1, Number(f.adults ?? 1));
}

/** H9 fix 3: a plain yes to a question we asked («نعم», «إيه», «صح», «تمام», "yes") — accepts dates waiting for a confirm */
export const isYes = (t: string): boolean => /^(?:نعم|ايوه|ايوا|ايو|اي|ايه|اه|صح|صحيح|بالضبط|مضبوط|تمام|اكيد|طيب|اوكي|ok|okay|yes|yeah|yep|correct|right)(?:\s+(?:نعم|صح|تمام|كذا|هيك))?$/.test(normDates(t));

/** 24 Dec 2026: what the two extra languages take from the English side — prices, the knowledge cards and FAQ, the stay's date
 *  written with their own weekday and month names (Gregorian only). Arabic and English pass through untouched. */
export function extraDeps(d: Deps): Deps {
  return {
    ...d,
    knowledge: (unit, topics, lang, branch, words) => d.knowledge(unit, topics, baseOf(lang), branch, words),
    longDate: (iso, l) => (isExtra(l) ? extraDate(iso, l) : d.longDate(iso, l)),
    sarText: (n, l) => d.sarText(n, baseOf(l)),
  };
}

export async function runTurn(claim: Json, deps0: Deps): Promise<Outcome> {
  const conv = claim.conversation;
  // 24 Dec 2026 (Ahmed): Malay and Indonesian guests — the switch hub_extra_languages, OFF by default. Off: nothing below
  // reads or answers them, a third language as before
  const extraOn = claim.settings?.extra_languages === true;
  const deps = extraOn ? extraDeps(deps0) : deps0;
  const prevExtra: ExtraLang | null = extraOn && isExtra(conv.guest_language) ? conv.guest_language : null;
  const unit = claim.unit;
  // S3 (Ahmed, 26 Nov 2026): on «السوشيال» the fixed lines are their social twins (copy.md §4.7) — the social team, never
  // reception; a booking request's confirmation by WhatsApp
  const fixed = (k: string, l: Lang, v: Record<string, string | number> = {}) => fixedBase(k, l, v, unit?.kind === 'brand');
  const set = claim.settings;
  const models = set.models ?? {};
  const prices = set.prices ?? {};
  const turnKind: 'reply' | 'tag' = claim.turn.kind;
  const msgs: Json[] = claim.messages ?? [];
  let texts = msgs.map((m) => String(m.body ?? '')).filter((x) => x.trim());
  const finish: Finish = { status: 'done', models: [], guard_refusals: [], topics: [], failed: 'keep', messages: [] };
  const out: Outcome = { finish, complaint: false, credit: null, model_error: null };
  let L: Lang = prevExtra ?? (conv.language === 'en' ? 'en' : 'ar');
  // a turn the model cannot serve (the credit, or the model unreachable after its retries): never the plain greeting, never
  // silence — the no-source notice and the team (Ahmed, 14 Nov 2026, H6 pass 3)
  const downNotice = (): OutMsg => ({ seq: 1, kind: 'text', body: fixed('no_source', L), payload: {}, source_card_ids: [], notice: true });
  const modelDown = (kind: string): Outcome => {
    out.model_error = kind;
    finish.state = turnKind === 'tag' ? undefined : 'human';
    finish.reason = 'model_error';
    finish.status = 'failed';
    finish.error = `model_error:${kind}`.slice(0, 40);
    finish.messages = turnKind === 'tag' ? [] : [downNotice()];
    finish.note = turnKind === 'tag' ? undefined : 'توقف عند: تعذّر الوصول إلى نموذج المساعد — الرسالة للفريق';
    finish.decision = { actions: turnKind === 'tag' ? ['tag'] : ['handoff'], reason: 'model_error', transitions: turnKind === 'tag' ? [] : ['T29'] };
    return out;
  };

  const record = (layer: Layer, model: string, r: ModelResult) => {
    finish.models.push({ layer, model, input_tokens: r.input_tokens, output_tokens: r.output_tokens, latency_ms: r.latency_ms, ok: r.ok, ...(r.error ? { error: r.error } : {}),
      cost_usd: costOf(prices, model, r.input_tokens, r.output_tokens) });
    if (r.error === 'credit') out.credit = 'exhausted';
    else if (r.ok && out.credit === null) out.credit = 'ok';
  };

  // ── the rate limits of spec §7.4 (no model call; the conversation flagged for staff) ──
  if (turnKind === 'reply') {
    // the same text a third time in 10 minutes (spec §7.4) that the assistant ALREADY ANSWERED in this episode (hub_turn_claim
    // decides — Ahmed, 14 Nov 2026): suppressed, no model call and nothing sent, because the guest has that answer; a copy
    // that got no reply from the assistant is never «repeated» and is answered as any message
    if (claim.rate?.repeated) {
      finish.status = 'skipped';
      finish.error = 'repeated';
      finish.decision = { actions: ['noop'], reason: 'repeated' };
      return out;
    }
    // a rate limit: no model call — never silence: the general hand-off notice and the team. H10 (bd27baf4 — the notice
    // five times after the limit): ONCE per hand-off; while the conversation waits with that notice sent, nothing more
    // 1 Jan 2027 (Ahmed — the room's name typed because no button showed, answered with the hand-off): a step of the booking — a button, or
    // «تأكيد», a room's name, «ما ظهر الزر» typed in its place (no model call) — is never counted towards that limit
    const over = (by = 0): boolean => !!claim.rate && (claim.rate.phone_hour - by >= claim.rate.phone_max || claim.rate.replies_hour - by >= claim.rate.replies_max);
    const steps = over() ? await bookingSteps(claim, msgs, deps) : { now: false, before: 0 };
    if (over() && !(steps.now && !over(claim.rate.phone_max)) && over(steps.before)) {
      if (conv.state === 'human' && (conv.human_reason === 'rate_limit' || claim.handoff?.notice_open)) {
        finish.status = 'skipped';
        finish.error = 'rate_limit_quiet';
        finish.decision = { actions: ['noop'], reason: 'rate_limit_quiet' };
        return out;
      }
      finish.state = 'human';
      finish.reason = 'rate_limit';
      finish.messages = [{ seq: 1, kind: 'text', body: fixed('handoff', L), payload: {}, source_card_ids: [], notice: true }];
      finish.decision = { actions: ['handoff'], reason: 'rate_limit', transitions: ['T29'] };
      return out;
    }
  }

  // ── H7: voice notes and images — transcribed / classified first (each behind its unit switch) ──
  // reply speed (15 Nov 2026): what does not depend on the understanding starts now and runs beside it — the room types
  // of both branches (one read each, together) and the live offers (used only for an offer question)
  const roomsP = Promise.all([deps.adapter.roomTypes('airport-road'), deps.adapter.roomTypes('shafa-road')]).then(([a, b]) => [...a, ...b]);
  roomsP.catch(() => undefined);
  const offersP = deps.offers().catch(() => [] as Json[]);
  const prep = await prepareMedia(claim, msgs, deps, finish, record, L);
  texts = prep.texts;
  // 2 Jan 2027 (Ahmed): the ads' prefilled text beside the guest's own words is not their wording — never read as it, never their language
  const words0 = ownWords(texts);
  texts = words0.texts;
  const adsTurn = words0.prefill || turnFlags(texts).ads_prefill === true;
  // a lost item, here or asked about before («نسيت …», our question about it): its photo is no problem in a room
  const hist0 = ((claim.history ?? []) as Json[]);
  const saidBefore = (keys: string[], from = 0): number => hist0.reduce((at, h, i) => (i >= from && h.author === 'us' && (extraOn ? ['ar', 'en', 'ms', 'id'] as Lang[] : ['ar', 'en'] as Lang[]).some((l) => keys.some((k) => [fixed, fixedBase].some((line) => {
    const head = line(k, l, {}).split('\n')[0].split(/\{|\u0000/)[0].trim();
    return head.length > 12 && String(h.body ?? '').includes(head);
  }))) ? i : at), -1);
  const lostAt = saidBefore(['lost_ask']);
  const lostOpen = lostAt >= 0 && saidBefore(['lost_thanks'], lostAt) < 0;
  if (prep.route && ['problem_photo', 'image_failed'].includes(prep.route.reason) && (lostOpen || lostWords([...prep.captions, ...texts]))) {
    texts = [...prep.captions.filter((x) => !texts.includes(x)), ...texts];
    if (!texts.length) texts = [L === 'ar' ? '[أرسل الضيف صورة]' : '[The guest sent a photo]'];
    prep.route = null;
  }
  /** 2 Jan 2027: what the guest said of the lost item so far — the item itself from the message that asked about it (or its photo's words),
   *  the details from this turn; a stay that is over keeps its past dates (requests.ts pastStay) */
  const lostInfo = () => {
    const today = String(claim.today ?? '');
    const before = hist0.slice(Math.max(0, (lostAt >= 0 ? lostAt : hist0.length) - 4)).filter((h) => h.author === 'guest').map((h) => String(h.body ?? '')).filter((x) => x.trim());
    const about = (lostOpen ? before : [...before.filter((x) => lostWords([x])), ...texts]).filter((x) => !hasSalaam(x) || lostWords([x]));
    const lost = about.filter((x) => lostWords([x]));
    const now = lostOpen ? texts : about;
    const words = u ? { arrival_text: u.arrival_text, departure_text: u.departure_text, dates_text: u.dates_text } : null;
    const d = pastStay(words, now, today) ?? (lostOpen ? pastStay(null, before, today) : null);
    return { item: lostItem([...about.filter((x) => !lost.includes(x)), ...lost]), check_in: d?.check_in ?? null, check_out: d?.check_out ?? null, place: placeGiven(now) ?? placeGiven(before), name: nameGiven(now) ?? u?.guest_name ?? null };
  };
  // 29 Dec 2026 (Ahmed — f4e0fefe): «؟؟» is a guest waiting for an answer — the messages nobody answered are read again with it
  const nudged = nudgeOnly(texts, ((claim.history ?? []) as Json[]).filter((h) => h.author === 'guest').map((h) => String(h.body ?? '')));
  if (nudged && turnKind === 'reply') {
    const h = (claim.history ?? []) as Json[];
    let i = h.length;
    while (i > 0 && h[i - 1].author === 'guest') i--;
    const open = h.slice(i).map((x) => String(x.body ?? '').trim()).filter((x) => /[\p{L}\p{N}]/u.test(x)).slice(-4);
    if (open.length) texts = open;
  }
  // the review of 7 Dec 2026 (f9adb857 — «Assalamualikum» answered in Arabic): the reply is in the language of the guest's
  // latest words — this turn's, or (a turn without text) the latest of the history; the model's reading never overrides it
  const lastGuestText = [...((claim.history ?? []) as Json[])].reverse().find((h) => h.author === 'guest' && /\p{L}/u.test(String(h.body ?? '')));
  // (a button tap keeps the conversation's language: its stored body is no guest wording)
  const mediaTurn = !texts.length && msgs.some((m) => MEDIA.has(String(m.kind)));
  const tapTurn = msgs.some((m) => typeof m.payload?.button_id === 'string');
  // 2 Jan 2027 (Ahmed — «2 adults / 2 children» turned an Arabic chat to English, the ad's own text set the language): the guest's first own
  // words set the language; after that a short reply keeps it, and only a whole sentence in another language changes it
  const ownText = (h: Json): boolean => h.author === 'guest' && !['interactive', 'button_reply', 'button', 'unsupported', 'reaction'].includes(String(h.kind ?? 'text')) && /\p{L}/u.test(String(h.body ?? '')) && !/^\[/.test(String(h.body))
    && !buttonForText(String(h.body), unit.kind === 'dining' ? 'dining' : 'branch', null) && !turnFlags([String(h.body)]).ads_prefill;
  const spoken = hist0.some(ownText);
  const lastOwn = [...hist0].reverse().find(ownText);
  const typedOnly = tapTurn ? msgs.filter((m) => typeof m.payload?.button_id !== 'string' && m.kind === 'text').map((m) => String(m.body ?? '')) : words0.own;
  const tl = mediaTurn ? { script: lastOwn && (['ar', 'en'] as const).some((l) => fullSentence(String(lastOwn.body), l)) ? scriptLang([String(lastOwn.body)]) : null, keep: spoken }
    : typedOnly.length ? turnLanguage(typedOnly, L, spoken) : { script: null, keep: true };
  const scriptL = tl.script;
  const keepL = tl.keep && !scriptL;
  if (scriptL) L = scriptL;
  // the two extra languages before the model reads the turn (a typed button, a voice note's first words): the words alone
  let extra: ExtraLang | null = extraOn ? (tapTurn || tl.keep ? prevExtra : resolveExtra(texts.length ? texts : lastGuestText ? [String(lastGuestText.body)] : [], null, prevExtra)) : null;
  if (extra) L = extra;
  // `read`: the guest's words as the code readers know them (dates, yes / no, a plan, a discount …) — his own text but for a
  // Malay / Indonesian guest; the models always get `texts`
  let read = extra ? texts.map((t) => gloss(t, extra!)) : texts;

  // ── what kind of turn: media, a /menu/ cart message, our own button, or text ──
  const kinds = msgs.filter((m) => !prep.resolved.has(m.id)).map((m) => String(m.kind));
  function eventButtonForText(): string | null {
    const f = claim.draft?.kind === 'stay' ? (claim.draft.fields ?? {}) : null;
    // the offer waits: offered for the stay, the meal choice made, the guest has not answered yet (machine.ts eventPending)
    const e = f && Array.isArray(f._events) && f.meal_event === undefined && mealChosen(f) && ['collecting', 'quoted'].includes(String(conv.state)) ? (f._events as Json[])[0] : null;
    if (!e || read.length !== 1) return null;
    const n = (x: string) => x.replace(/[\u064B-\u0652،,.!؟?]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
    const t = n(read[0]);
    const yes = titleLangs(extra).some((l) => [t, n(texts[0])].includes(n(fixedBase('event_add_button', l, {})))) || /^(نعم|ايوه|أيوه|اي|أكيد|اكيد|تمام|yes|yeah|sure|ok|okay)$/.test(t);
    const no = titleLangs(extra).some((l) => [t, n(texts[0])].includes(n(fixedBase('event_no_button', l, {})))) || /^(لا|لأ|no|no thanks|nope)$/.test(t);
    return yes ? `hube:add:${e.id}` : no ? 'hube:no' : null;
  }
  // our own button by its id — or the guest typing a button's title (H6 pass 5: the same result)
  // S1: «في أي فرع تقصد…؟»'s quick replies (hubb:<branch>) are read as the branch's name typed (the understanding)
  // 7 Dec 2026 (check c): the breakfast buttons hubb:with / hubb:without are routed by their id (machine.ts T53), never read
  // by the model; the branch quick replies hubb:<branch> stay with the understanding
  // 2 Jan 2027 (Ahmed): a turn may hold several messages and buttons — «التحدث مع موظف» wins over everything else in it, then the press that
  // books, then the last button pressed
  const pressed = msgs.map((m) => m.payload?.button_id).filter((x): x is string => typeof x === 'string' && x.startsWith('hub') && (!x.startsWith('hubb:') || x === 'hubb:with' || x === 'hubb:without'));
  const wantsStaff = pressed.includes('hubq:team') || (pressed.length > 0 && requestFlags(texts).asks_staff);
  let buttonId: string | null = (wantsStaff ? 'hubq:team' : pressed.find((x) => parseTap(x)?.button === 'confirm') ?? pressed[pressed.length - 1]) ??
    // 13 Dec 2026: «أضف المناسبة» / «لا، شكرًا» typed (or a plain yes / no) while the event meal's offer waits — its button's id
    eventButtonForText() ??
    (texts.length === 1 ? buttonForText(texts[0], unit.kind === 'dining' ? 'dining' : 'branch', extra) : null) ??
    // 1 Dec 2026: «أصل الآن» / «مساء اليوم» typed while the after-midnight question waits
    (texts.length === 1 && String(claim.draft?.fields?._dq ?? '').startsWith('confirm:night') ? nightButtonForText(texts[0], extra) : null) ??
    // 7 Dec 2026 (Ahmed): a meal plan typed while the plans are shown («نصف إقامة»، «مع الغداء»، "full board", «بدون وجبات»)
    // is the plan's own button; a plan named unclearly shows the options again once (hubm:ask)
    planButtonForText(read, claim.draft, String(conv.state)) ??
    // 29 Dec 2026: «غرف» / «ضيوف» typed while «هل العدد 2 …؟» waits — the button's own id
    countButtonForText(read, claim.draft, claim.history) ??
    // 7 Dec 2026 (check c): «مع الإفطار» / «بدون إفطار» typed while the breakfast question waits — the button's own id
    breakfastButtonForText(texts, claim.draft, String(conv.state), extra) ?? (extra ? breakfastButtonForText(read, claim.draft, String(conv.state)) : null);
  // H8: a booking button (a room card's «احجز», «غرف أخرى», the summary's three) by its id — or a summary button's title
  // typed while the summary waits for it
  const typed = !buttonId && conv.state === 'awaiting_confirmation' && claim.draft?.kind === 'stay' && texts.length === 1 ? typedSummaryButton(texts[0], extra) : null;
  // 1 Jan 2027 (Ahmed): «تأكيد», a room's name as its card writes it, «ما ظهر الزر» — typed where the button does not show
  // 2 Jan 2027: several messages of the turn that together are the one word («نعم» then «تأكيد», the word twice) are that word
  const typedWord = texts.length === 1 ? texts[0] : confirmInTurn(texts);
  const typedStep = !buttonId && !typed && turnKind === 'reply' && claim.draft?.kind === 'stay' && typedWord
    ? typedTap(typedWord, { id: String(claim.draft.id), version: Number(claim.draft.version), fields: claim.draft.fields ?? {}, quote: claim.draft.quote }, stepOf(conv)) : null;
  const tapped = parseTap(buttonId) ?? typedStep ?? (typed && claim.draft ? { button: typed, draft_id: String(claim.draft.id), version: Number(claim.draft.version) } : null);
  const media = !!prep.route || (kinds.some((k) => MEDIA.has(k)) && !texts.length);
  const sticker = !media && prep.sticker && !texts.length;
  const silent = !media && !sticker && !texts.length && kinds.length > 0 && kinds.every((k) => SILENT.has(k));
  // H11 (Ahmed, 24 Nov 2026): a kind we cannot open (a poll, a view-once photo, an unknown type) is answered — once
  const unsupported = !media && !sticker && !silent && !texts.length && kinds.length > 0 && kinds.every((k) => k === 'unsupported' || SILENT.has(k));
  const cart = unit.kind === 'dining' && texts.some(isCartMessage);

  // ── 1. understand (also for tagging while the conversation is with staff) ──
  let u: Understanding | null = null;
  // 24 Dec 2026: the turn is a wish to become partners (alone — no rooms, dates or guests with it)
  let partnershipTurn = false;
  let named: string[] | null = null;
  const lists: Lists = {
    topics: (claim.topics as Json[]).map((t) => t.key),
    topic_labels: Object.fromEntries((claim.topics as Json[]).map((t) => [t.key, { en: t.label_en ?? null, ar: t.label_ar ?? null }])),
    room_types: [],
  };
  // 29 Dec 2026 (f47f72db): the words written beside a package's button («شخصين.») are read too
  // 2 Jan 2027 (Ahmed — no message of a burst is lost): beside any button of ours but the one for the team and the one that books
  const beside = turnKind === 'reply' && !!buttonId && pressed.includes(buttonId) && buttonId !== 'hubq:team' && tapped?.button !== 'confirm' ? msgs.filter((m) => !m.payload?.button_id && m.kind === 'text' && /[\p{L}\d]/u.test(String(m.body ?? ''))).map((m) => String(m.body)) : [];
  const whole = { texts, read };
  if (beside.length) texts = read = beside;
  // the greeting's buttons with a message beside them: the message is the request («حجز إقامة», then the dates)
  const opened = beside.length && /^hubq:(?:book|question|menu|offers)$/.test(buttonId ?? '') ? buttonId : null;
  if (opened) buttonId = null;
  if (!media && !cart && (!buttonId || beside.length) && (!tapped || beside.length) && texts.length) {
    try {
      const rooms = await roomsP;
      lists.room_types = rooms.map((r) => ({ key: r.key, branch: r.branch, name_ar: r.name_ar, name_en: r.name_en }));
    } catch {
      lists.room_types = [];
    }
    const layer: Layer = turnKind === 'tag' ? 'tag' : 'understand';
    const model = String(models[layer] ?? models.understand ?? 'claude-sonnet-5-5');
    const user = understandUser(understandSchema(), lists, {
      today: claim.today, now: nowLine(claim.today, deps.now?.() ?? Date.now()), unit: unit.key, state: conv.state, draft: claim.draft?.fields ?? null, history: claim.history ?? [], turn: texts,
      // H10: also while a staff message of the last 3 hours asked «خروج ولا تمديد؟»
      departure: claim.departure || claim.staff_departure_q ? understandDeparture() : null,
    });
    let note = '';
    let down: string | null = null;
    for (let attempt = 0; attempt < 2 && !u; attempt++) {
      // H9 fix 3: the closed lists and the schema after the system block — the cached prefix (the turn's parts after it)
      const r = await deps.model({ layer, model, system: `${understandSystem()}\n\n${understandStatic(understandSchema(), lists)}`, user: note ? `${user}\n\nYOUR PREVIOUS ANSWER WAS INVALID: ${note}. Return the JSON object only.` : user });
      record(layer, model, r);
      if (!r.ok) {
        if (r.error === 'credit') break;
        if (MODEL_DOWN.has(String(r.error))) {
          down = String(r.error);
          break;
        }
        note = r.error ?? 'error';
        continue;
      }
      try {
        const v = validateUnderstanding(extractJson(r.text), lists);
        if (v.ok && extraOn) {
          extra = tl.keep ? prevExtra : resolveExtra(texts, v.value.language, prevExtra);
          read = extra ? texts.map((t) => gloss(t, extra!)) : texts;
          // a supported language now: the machine reads English facts, the replies are written in `extra`; the dates the model
          // quoted from the guest are read by code like the rest
          if (extra) {
            const g = (x: string | null | undefined) => (typeof x === 'string' ? gloss(x, extra!) : x ?? null);
            v.value = { ...v.value, language: 'en', dates_text: g(v.value.dates_text), arrival_text: g(v.value.arrival_text), departure_text: g(v.value.departure_text) } as Understanding;
            // «dari 8 hingga 10 April» split into "8" and "10 April": the whole phrase says which month
            const bare = (x: string | null | undefined) => typeof x === 'string' && /^\s*(?:on |the )?\d{1,2}\s*$/.test(x);
            if (v.value.dates_text && v.value.departure_text && bare(v.value.arrival_text) && !bare(v.value.departure_text)) v.value = { ...v.value, arrival_text: null, departure_text: null };
          }
        }
        // H9 fix 3: the dates from the guest's words, resolved by code against today (the open draft's dates for a correction)
        // 30 Nov 2026: the Riyadh hour («الليلة» / "now" between 00:00 and 06:00 is asked, never guessed)
        // 29 Dec 2026 (Ahmed): our website's booking request is read by its labels, every field of it; the children's ages are never dates
        // 1 Jan 2027 (758d9893): the dates of a sentence the guest only quotes («your website says that from 1 January…») are not theirs
        const mine = read.map((x) => withoutQuotes(x) ?? x);
        if (v.ok && mine.some((x, i) => x !== read[i])) v.value = ownDates(v.value, mine);
        let rawDates: string[] | null = mine;
        if (v.ok) {
          const site = siteRequest(read);
          if (site) v.value = applySiteRequest(v.value, site, lists.room_types as { key: string; branch: string; name_ar: string; name_en: string }[]);
          else {
            const f0 = claim.draft?.kind === 'stay' || claim.draft?.kind === 'group' ? (claim.draft.fields ?? {}) as Json : {};
            const kids = Number(v.value.children ?? f0.children ?? 0);
            const ages = agesGiven(read, kids > 0 && !!f0._ages_asked && !agesComplete(f0));
            v.value = nightlyPrice(applyAges(v.value, ages, kids), read);
            // «ف الليله», "per night" in a price question name no day (2 Jan 2027)
            rawDates = ages ? null : perNight(read) ? mine.map(withoutPerNight) : mine;
          }
        }
        if (v.ok) u = suiteShown(roomWords(applyDates(applyFloor(v.value, Number(set.confidence_floor ?? 0.7)), claim.today, knownDates(claim), rawDates, hourFor(claim.today, deps.now?.() ?? Date.now())), read, unit.branch, lists.room_types.map((x) => x.key),
          claim.draft?.kind === 'stay' ? String(claim.draft.fields?.room_type ?? '') || null : null), read, ((claim.draft?.quote?.cards ?? []) as Json[]).map((c) => String(c?.room ?? '')));
        else note = `invalid fields: ${v.errors.join(', ')}`;
      } catch {
        note = 'not a JSON object';
      }
    }
    // 2 Jan 2027 (Ahmed): «غرفة وصالة وبكم الغرفتين» names two room types — never two rooms, and both are quoted
    if (u) {
      const at = lists.room_types.filter((x) => !unit.branch || x.branch === unit.branch).map((x) => x.key);
      named = namedTypes(read, at.length ? at : lists.room_types.map((x) => x.key));
      if (named) u = { ...u, room_type: null, rooms_count: null };
      if (opened === 'hubq:book' && !u.intents.includes('stay_booking')) u = { ...u, kind: u.kind === 'hotel_question' ? u.kind : 'booking', intents: [...u.intents.filter((i) => i !== 'greeting' && i !== 'other'), 'stay_booking'] };
      if (opened === 'hubq:offers' || opened === 'hubq:menu') u = { ...u, kind: 'hotel_question', topics: [...new Set([...u.topics, opened === 'hubq:offers' ? 'offers' : 'menu'])], intents: [...new Set([...u.intents.filter((i) => i !== 'greeting' && i !== 'other'), opened === 'hubq:offers' ? 'offer_question' : 'dining_menu'])] as Understanding['intents'] };
    }
    if (out.credit === 'exhausted') {
      // the API credit (spec §7.3): every conversation to staff at once; tagging stops too. The credit hold (Ahmed,
      // 29 Nov 2026): the guest gets NO notice — the hold stops every unit and the system admin is told once
      finish.state = turnKind === 'tag' ? undefined : 'human';
      finish.reason = 'api_credit';
      finish.status = 'failed';
      finish.error = 'api_credit';
      finish.messages = [];
      finish.decision = { actions: ['handoff'], reason: 'api_credit', transitions: ['T29'] };
      return out;
    }
    if (!u && down) return modelDown(down);
    // a message with no letters (an emoji, «؟») is never a third language (H6 pass 5 — «👍» got the bilingual reply)
    if (u && u.language.startsWith('other:') && !/\p{L}/u.test(texts.join(''))) u = { ...u, language: baseOf(L) };
    // 24 Dec 2026 (Ahmed — SOCIAL-SPEC §11 §5.6): the private answer to a comment in another language is the normal answer
    // in English — never the third-language notice and hand-off for the language alone (a complaint is a separate plan)
    if (u && claim.conversation?.comment_other === true && u.language.startsWith('other:')) u = { ...u, language: 'en' };
    // 30 Dec 2026 (e6d6f756 — "make ready the spa pool" answered "we have no swimming pool"): the guest's «spa pool», «hot tub» or
    // «whirlpool» is our jacuzzi, never the swimming pool
    if (u && u.topics.includes('facilities') && JACUZZI_WORDS.test(read.join(' ')) && !/\bswimming\b|مسبح|سباحة/i.test(read.join(' '))) {
      u = { ...u, topics: [...new Set(u.topics.map((k) => (k === 'facilities' ? 'jacuzzi_balcony' : k)))] };
    }
    // «باقات بسعر خاص» (Ahmed, 18 Nov 2026): while a packages offer of this branch is live, a question about the packages
    // or an order of one is the offers topic (answered from the offer, the order collected and handed to reception);
    // «التزيين والمناسبات» (always the team) keeps what the packages do not cover (the guest's own decorations, a request)
    if (u && u.topics.includes('decoration') && u.intents.some((i) => PACKAGE_INTENTS.has(i)) && packagesLive(await offersP, unit.branch, claim.today)) {
      u = { ...u, topics: [...new Set(u.topics.map((k) => (k === 'decoration' ? 'offers' : k)))] };
    }
    // H11 (Ahmed, 24 Nov 2026 — 4307a28e: «أبغى غرفة بس، بكم؟» answered with the packages): a guest who wants only a room
    // is never offered the celebration packages — the packages only when asked about or an occasion is named
    if (u && turnFlags(read).room_only) {
      u = { ...u, topics: u.topics.filter((k) => k !== 'decoration' && k !== 'offers'), intents: u.intents.filter((i) => i !== 'package_order' && i !== 'offer_question') };
      if (!u.intents.length) u = { ...u, intents: ['price_question'] };
    }
    // 24 Dec 2026 (Ahmed — the first Instagram test): a wish to become partners is ONE question in both languages — answered
    // from the groups' sources (the sales team's contacts), never read as a room booking, whatever the dialect
    if (u && !u.complaint && turnFlags(read).partnership && !stayDetails(u)) {
      partnershipTurn = true;
      u = { ...u, kind: 'hotel_question', sensitive: null, intents: ['other'],
            topics: ['groups_corporate', ...u.topics.filter((k) => !['groups_corporate', 'payment', 'deposit', 'booking_new', 'price', 'availability', 'umrah', 'room_types'].includes(k))] };
    }
    if (u) {
      finish.topics = u.topics;
      finish.understanding = u;
      if (extraOn) {
        L = extra ?? scriptL ?? baseOf(L);
        finish.guest_language = extra;
      }
      // 2 Jan 2027: a short reply in a conversation whose language is set — whatever language the model reads in it
      if (tl.keep && !scriptL && !u.language.startsWith('other:')) u = { ...u, language: baseOf(L) };
      if (!extra && !scriptL && !tl.keep && (u.language === 'ar' || u.language === 'en')) L = u.language;
      // a Latin-script message the model read as Arabic (or the other way) is answered in its script
      if (scriptL && (u.language === 'ar' || u.language === 'en') && u.language !== scriptL) u = { ...u, language: scriptL };
      finish.language = u.language === 'ar' || u.language === 'en' ? u.language : undefined;
    }
  }
  if (beside.length) ({ texts, read } = whole);
  if (turnKind === 'tag') {
    finish.decision = { actions: ['tag'] };
    return out;
  }

  /** «هل هذا صحيح؟» — the question the dates confirmation ends with */
  const confirmAsk = (l: Lang): string => fixedBase('dates_confirm', l, { check_in: '', check_out: '', nights_text: '' }).split(/(?<=[.؟?])\s+/).pop()!.trim();

  // ── 2. decide ──
  // the languages one of our earlier messages may be in
  const sentIn: Lang[] = extraOn ? ['ar', 'en', 'ms', 'id'] : ['ar', 'en'];
  const always = (claim.topics as Json[]).filter((t) => t.always_handoff).map((t) => t.key);
  const showPrices = set.show_prices === true;
  const phase: 'waiting' | 'resume' | null = conv.human_phase === 'waiting' || conv.human_phase === 'resume' ? conv.human_phase : null;
  const ctx: Context = {
    unit_kind: unit.kind, unit_branch: unit.branch, skills: usableSkills(unit.skills ?? []), show_prices: showPrices,
    price_first: set.price_first === true,
    // 16 Dec 2026 (Ahmed): multi-room booking in the chat, same type (settings hub_multi_room — OFF until he approves the texts)
    multi_room: set.multi_room === true,
    // Ahmed, 16 Dec 2026: the conversation started from an ad (its referral, handed by the claim); the ads' prefilled
    // question in the first message counts too (a claim of before, the lab)
    ad: conv.ad === true || (!!conv.first_reply && adsTurn),
    // 3 Dec 2026: «إظهار الأسعار» per branch (machine.ts pricesShown — read by «السوشيال»); absent → the single value as before
    prices_by_branch: set.show_prices_by_branch && typeof set.show_prices_by_branch === 'object' ? (set.show_prices_by_branch as Record<string, boolean>) : null,
    // S1: a booking on Instagram / Messenger asks the mobile number before the summary
    needs_phone: claim.channel?.provider === 'meta',
    // 6 Dec 2026: the team sent a price in this conversation (a guest who objects to a price goes to the team)
    team_quoted: teamPrices((claim as Json).team_texts ?? []).length > 0,
    instant_booking: set.instant_booking !== false,
    window_open: !!conv.window_expires_at && Date.parse(conv.window_expires_at) > Date.now(), failed_understandings: Number(conv.failed_understandings ?? 0),
    failed_max: Number(set.failed_max ?? 2), out_of_scope: Number(conv.out_of_scope ?? 0), out_of_scope_max: 3, group_min_rooms: Number(set.group_min_rooms ?? 5),
    licences: claim.licences ?? {}, always_handoff: always, bookings: claim.bookings ?? [], first_reply: !!conv.first_reply,
    // H10: the guest's bookings as they stand now (a reply never contradicts a cancellation the guest just received)
    confirmed_upcoming: confirmedUpcoming(claim.bookings ?? [], claim.today),
    recent_cancel: recentCancel(claim.bookings ?? [], claim.today),
    staff_departure_q: claim.staff_departure_q === true,
    last_from_us: ((claim.history ?? []) as Json[]).slice(-1)[0]?.author === 'us',
    reply_language: L,
    state_before_human: (conv.state_before_human ?? null) as State | null,
    human_phase: phase,
    // H9: a departure check sent this morning and not answered yet
    departure: claim.departure && typeof claim.departure.id === 'string' ? { id: String(claim.departure.id), ref: String(claim.departure.ref ?? '') } : null,
    // 18 Nov 2026: the 24-hour notice of a package order counts from today in Asia/Riyadh
    today: claim.today,
    // 26 Dec 2026: the day the guest already gave for the occasion — never asked again
    // 1 Jan 2027 (f18083d3): only a day the guest named — a month alone («بداية يناير») prices the packages and is never the date
    occasion_date: occasionOf(claim, null, [], true),
    ...(() => {
      const us = ((claim.history ?? []) as Json[]).filter((h) => h.author === 'us').slice(-2).map((h) => String(h.body ?? ''));
      const has = (body: string, keys: string[]) => sentIn.some((l) => keys.some((k) => [fixed, fixedBase].some((line) => { const head = line(k, l, { date: '\n' }).split('\n')[0].trim(); return head.length > 8 && body.includes(head); })));
      const upcoming = ((claim.bookings ?? []) as Json[]).filter((b) => ['confirmed', 'request'].includes(String(b.status)) && String(b.check_out) >= String(claim.today ?? ''));
      return {
        // (2 Jan 2027: the question before that day's text too)
        extend_open: us.some((b) => has(b, ['extend_ask_date', 'extend_details', 'extend_confirm', 'departure_extend']) || /حتى أي تاريخ ترغب في التمديد|Until what date would you like to extend/.test(b)),
        extend_just_asked: us.length > 0 && has(us[us.length - 1], ['extend_ask_date', 'extend_details']),
        // 2 Jan 2027 (Ahmed): our question about a lost item, the contract link from the branch's phone, a question of ours just before
        lost_open: lostOpen,
        contract_link: hist0.slice(-8).some((h) => h.author !== 'guest' && contractLink(h.body)),
        last_asks: /[؟?]\s*$/.test(String(hist0.filter((h) => h.author !== 'guest').slice(-1)[0]?.body ?? '').trim()),
        own_named: us.length > 0 && upcoming.some((b) => us[us.length - 1].includes(String(b.ref))),
      };
    })(),
    // 29 Dec 2026: right beside a message we can read (H11's own question is asked only for one that stands alone). 30 Dec 2026: the same
    // moment, 10 seconds — the pairs of 26–29 Dec are 0 to 9 seconds apart, the next is 12 —, and only beside a message that gets a reply
    beside_readable: (() => {
      const at = Math.min(...msgs.map((m) => Date.parse(String(m.sent_at ?? ''))).filter(Number.isFinite));
      return Number.isFinite(at) && ((claim.history ?? []) as Json[]).some((h) => h.author === 'guest' && h.kind !== 'unsupported' && String(h.body ?? '').trim() && !bareAck(String(h.body)) && Math.abs(at - Date.parse(String(h.at ?? ''))) <= 10_000);
    })(),
    unopened_told: ((claim.history ?? []) as Json[]).some((h) => h.author === 'us' && sentIn.some((l) => String(h.body ?? '').includes(fixedBase('unopened_first', l)))),
    // H11: our last message asked the guest to type an unopened message as text
    prev_unsupported: (() => {
      const last = ((claim.history ?? []) as Json[]).slice(-1)[0];
      return !!last && last.author === 'us' && sentIn.flatMap((l) => [fixed('unsupported_media', l), fixed('unopened_first', l)]).some((x) => String(last.body ?? '').includes(x));
    })(),
    // 29 Dec 2026: our last message was a follow-up; this episode has a reply of ours; «by the night only» was said; the hand-off
    // notice went a moment ago (the rest of the guest's message is still coming)
    prev_followup: (() => {
      const last = ((claim.history ?? []) as Json[]).slice(-1)[0];
      return !!last && last.author === 'us' && sentIn.some((l) => ['cards_followup', 'package_followup'].some((k) => String(last.body ?? '').includes(fixedBase(k, l))));
    })(),
    prev_dates_confirm: (() => {
      const last = ((claim.history ?? []) as Json[]).filter((h) => h.author !== 'guest').slice(-1)[0];
      return !!last && last.author === 'us' && sentIn.some((l) => String(last.body ?? '').trim().endsWith(confirmAsk(l)));
    })(),
    // 1 Jan 2027: is the summary still the last thing we sent? (its first line, in the languages we send)
    summary_last: (() => {
      const last = ((claim.history ?? []) as Json[]).filter((h) => h.author !== 'guest').slice(-1)[0];
      if (!last) return undefined;
      return last.author === 'us' && titleLangs(extra).some((l) => [COPY.summary, COPY.summary_multi].some((m) => String(last.body ?? '').split('\n').includes(String((m as Json)[l]).split('\n')[0])));
    })(),
    enquiry_open: ((claim.history ?? []) as Json[]).some((h) => h.author === 'us'),
    night_told: ((claim.history ?? []) as Json[]).some((h) => h.author === 'us' && sentIn.some((l) => String(h.body ?? '').includes(fixedBase('night_only', l)))),
    just_handed: (() => {
      const last = ((claim.history ?? []) as Json[]).slice(-1)[0];
      if (!last || last.author !== 'us' || (last.at && Date.parse(String(last.at)) < (deps.now?.() ?? Date.now()) - 3 * 60_000)) return false;
      return sentIn.some((l) => ['handoff', 'no_source', 'complaint', 'change_cancel', 'multi_room', 'early_extension', 'media'].some((k) => String(last.body ?? '').includes(fixedBase(k, l)) || String(last.body ?? '').includes(fixedBase(k, l, {}, true))));
    })(),
    // the review of 7 Dec 2026: our last message asked to write a media message as text / said no booking is on this number
    prev_media_ask: (() => {
      const last = ((claim.history ?? []) as Json[]).filter((h) => h.author !== 'guest').slice(-1)[0];
      return !!last && last.author === 'us' && sentIn.map((l) => fixed('media_ask_text', l)).some((x) => String(last.body ?? '').includes(x));
    })(),
    // Ahmed, 7 Dec 2026: our last message listed the guest's upcoming bookings (booking_found_many) — the reply picks one
    prev_booking_many: (() => {
      const last = ((claim.history ?? []) as Json[]).filter((h) => h.author !== 'guest').slice(-1)[0];
      const head = (k: Lang) => fixed('booking_found_many', k, { ref: '\u0000', branch_name: '', check_in: '', check_out: '', others: '' }).split('\u0000')[0].trim();
      return !!last && last.author === 'us' && sentIn.some((k) => String(last.body ?? '').includes(head(k)));
    })(),
    prev_booking_lookup: (() => {
      const last = ((claim.history ?? []) as Json[]).slice(-1)[0];
      return !!last && last.author === 'us' && sentIn.map((l) => fixed('booking_not_found', l)).some((x) => String(last.body ?? '').includes(x));
    })(),
    // H11 (Ahmed, 24 Nov 2026 — 8fc92754): a booking request of this phone still with reception (not ended)
    pending_request: (((claim.bookings ?? []) as Json[]).find((b) => b.status === 'request' && String(b.check_out ?? '') >= String(claim.today)) ?? null)?.ref ?? null,
    // 24 Dec 2026 (Ahmed — S14 and the group's size): the dashboard's room types — where each exists and is booked, and the
    // most guests one of them takes
    ...roomFacts(u ? await roomsP.catch(() => []) : []),
  };
  // S1 (25 Nov 2026): «السوشيال» — the branch the guest named is kept on the conversation; a question that waited for it
  // («في أي فرع تقصد…؟») is answered now when this message only names the branch
  const metaChannel = claim.channel?.provider === 'meta';
  if (unit.kind === 'brand' && u && (u.branch === 'airport-road' || u.branch === 'shafa-road')) {
    finish.conversation_branch = u.branch;
    const pend = conv.branch_pending;
    if (pend && Array.isArray(pend.topics) && pend.topics.length && !u.topics.length) {
      u = { ...u, topics: pend.topics, intents: (Array.isArray(pend.intents) && pend.intents.length ? pend.intents : u.intents) as Understanding['intents'],
            kind: u.kind === 'small_talk' || u.kind === 'unclear' ? 'hotel_question' : u.kind };
    }
    if (pend) finish.branch_pending_clear = true;
  }
  // S1: on Instagram / Messenger no phone is known — the number the guest writes for the booking (copy.md §4.6)
  if (metaChannel && u && texts.length) {
    const ph = phoneFromText(texts.join(' '));
    if (ph) u = { ...u, phone: ph } as Understanding;
  }
  // 7 Dec 2026: a meal plan inside a longer message — by its name, or by the meals named when the understanding read a meal
  // choice — rides on the understanding (breakfast 'with' + the plan's code; «بدون وجبات» = 'without'); a plan not offered for
  // the stay is dropped when the stay is quoted (syncPlans) and the options are shown
  if (u && texts.length && !buttonId && !tapped) {
    const words = read.join(' ');
    const shownPlans = claim.draft?.kind === 'stay' && Array.isArray(claim.draft.fields?._plans) ? (claim.draft.fields._plans as Json[]) : null;
    const codes = shownPlans ? shownPlans.map((x) => String(x?.c)) : null;
    // 13 Dec 2026: a plan added in the dashboard is named by its own names (the plans shown)
    const hit = namedPlan(words, shownPlans) ?? (u.breakfast ? matchPlan(words, codes, shownPlans) : null);
    if (hit === 'none') u = { ...u, breakfast: 'without' };
    else if (hit && hit !== 'unclear') u = { ...u, breakfast: 'with', meal_plan: hit } as Understanding;
  }
  /** 13 Dec 2026: the event meals the booking form would offer for this stay, party and plan (meal_events_quote); the draft
   *  keeps them as _events (the first one is offered); an event no longer offered is dropped from the choice. Off → none. */
  const eventsMemo = new Map<string, Promise<EventOption[] | null>>();
  const stayEvents = (f: Record<string, unknown>): Promise<EventOption[] | null> => {
    const branch = String(f.branch ?? unit.branch ?? '');
    const ci = typeof f.check_in === 'string' ? f.check_in : '';
    const co = typeof f.check_out === 'string' ? f.check_out : '';
    if (set.meal_events_offer !== true || !deps.adapter.mealEvents || !/^\d{4}-\d{2}-\d{2}$/.test(ci) || !/^\d{4}-\d{2}-\d{2}$/.test(co)
        || !(branch === 'airport-road' || branch === 'shafa-road')) return Promise.resolve(null);
    const kids = Math.max(0, Number(f.children ?? 0));
    const ages = kids > 0 && agesComplete(f) && Array.isArray(f.child_ages) ? (f.child_ages as number[]) : null;
    // the plan prices only the dinner credit: room only until a meal choice is made (the offer is priced again when asked)
    const plan = mealChosen(f) ? mealEff(f) : 'without';
    const key = JSON.stringify([branch, ci, co, Number(f.adults ?? 1), kids, ages, plan]);
    if (!eventsMemo.has(key)) {
      eventsMemo.set(key, deps.adapter.mealEvents({ branch, check_in: ci, check_out: co, adults: Math.max(1, Number(f.adults ?? 1)), children: kids, child_ages: ages,
        plan: plan === 'with' ? 'bed_and_breakfast' : plan === 'without' ? 'room_only' : plan }).catch(() => null));
    }
    return eventsMemo.get(key)!;
  };
  const syncEvents = async (f: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const ev = await stayEvents(f);
    const next: Record<string, unknown> = { ...f };
    const list = (ev ?? []).slice(0, 1).map((x) => ({ id: x.id, ar: x.name_ar, en: x.name_en, dar: x.description_ar, den: x.description_en, date: x.date,
      total: x.total, adults_total: x.adults_total, needs_ages: x.needs_ages }));
    if (list.length) next._events = list;
    else delete next._events;
    if (typeof next.meal_event === 'string' && !list.some((x) => x.id === next.meal_event)) delete next.meal_event;
    if (!list.length && next.meal_event === null) delete next.meal_event;
    return next;
  };
  // 13 Dec 2026 (seasonal meals, session 2): the event meals offered for the stay as it stands — read before deciding, so the
  // machine asks once after the meal choice (preSummary → meal_event); only while «عرض وجبات المناسبات في المحادثة» is on
  if (claim.draft?.kind === 'stay') claim.draft.fields = await syncEvents(claim.draft.fields ?? {});
  const draft: Draft | null = claim.draft ? { id: claim.draft.id, kind: claim.draft.kind, version: claim.draft.version, fields: claim.draft.fields ?? {}, quote: claim.draft.quote } : null;
  const ev: Event = tapped
    ? { type: 'tap', button: tapped.button, draft_id: tapped.draft_id, version: tapped.version, ...(tapped.room ? { room: tapped.room } : {}), ...(tapped.page !== undefined ? { page: tapped.page } : {}),
        ...(tapped.rooms !== undefined ? { rooms: tapped.rooms } : {}), ...(beside.length ? { understanding: u } : {}) }
    : { type: 'guest', understanding: u, kind: silent ? 'reaction' : unsupported ? 'unsupported' : media ? 'media' : sticker ? 'sticker' : buttonId ? 'button' : 'text', button_id: buttonId, cart,
        affirm: texts.length === 1 && isYes(read[0]),
        // H11: a photo request is read from the guest's own words only — never from an image's reading
        flags: texts.length ? (() => {
          const f = turnFlags(read);
          // 24 Dec 2026: a group or a family named earlier in the episode still counts for the group's size
          const said = ((claim.history ?? []) as Json[]).filter((h) => h.author === 'guest').map((h) => (extra ? gloss(String(h.body ?? ''), extra) : String(h.body ?? '')));
          const details = !!u && stayDetails(u);
          return { ...f, nudge: nudged, ...(msgs.some((m) => m.kind === 'image') ? { photos: turnFlags(prep.captions).photos } : {}),
            // 26 Dec 2026: a staff member written to by name — the names of the branch's slots and of the team's own messages
            staff_named: staffNamed(texts, staffNames((claim as Json).staff_names, (claim as Json).team_texts)),
            couple: f.couple || coupleWords(said),
            group_words: f.group_words || groupWords(said) || partnerWords(said), family: f.family || familyWords(said),
            // a partnership with rooms, dates or guests is a company's request; alone it is the question answered above
            b2b: f.partnership ? details : f.b2b, auto_reply: !siteRequest(read) && (!!f.auto_reply || repeatedInbound((claim.history ?? []) as Json[], texts)),
            // Ahmed, 7 Dec 2026: the booking the guest's reply names (a ref, a branch, dates) after booking_found_many
            // 2 Jan 2027 (Ahmed — the live review of 1–2 Jan): a person, a lost item, more nights, an arrival time, «ما حجزت», the contract link
            ...requestFlags(texts), named_types: named, wrong_number: wrongNumber(texts), arrival_at: clockGiven(texts), extend_span: extendSpan(read, String(claim.today ?? '')),
            lost_info: lostOpen || lostWords(texts) ? lostInfo() : null,
            ...(ctx.prev_booking_many ? { booking_pick: pickBooking(read, (claim.bookings ?? []) as Json[], u, String(claim.today ?? '')) } : {}) };
        })() : null,
        cv: prep.cv,
        voice: media && kinds.length > 0 && kinds.every((k) => k === 'audio'),
        media: prep.route ? { reason: prep.route.reason, ...(prep.route.priority ? { priority: prep.route.priority } : {}), ...(prep.route.ack ? { ack: true } : {}) } : null };
  // a problem photo's acknowledgement reads the photo's staff line with the caption (never an identity or payment image)
  if (prep.route?.reason === 'problem_photo') texts = read = [...prep.captions, L === 'ar' ? `[صورة لمشكلة: ${prep.route.summary}]` : `[A photo of a problem: ${prep.route.summary}]`];
  let d = decide({ state: conv.state as State, event: ev, draft, ctx });
  // 26 Dec 2026 (Ahmed — item 10): a couple, now or earlier in the conversation — king-bed rooms before twin rooms
  const couple = (ev.type === 'guest' && ev.flags?.couple === true) || draft?.fields?._couple === true;
  // a resumed turn decides as the flow before the hand-off; what follows it is an ordinary turn (H6c)
  if (phase === 'resume') ctx.human_phase = null;
  let handoffAdd = false;

  // ── 3. execute ──
  const answers: OutMsg[] = [];
  let seq = 0;
  const push = (body: string, extra: Partial<OutMsg> = {}) => answers.push({ seq: ++seq, kind: 'text', body, payload: {}, source_card_ids: [], ...extra });
  let note: string | undefined;
  let lastAction = 'أول رسالة';
  let skipAsk = false;
  // the line the code puts before the first message (told to the model so it does not welcome or return the salaam twice)
  const openingLine = (): string | null => {
    const sal = isExtra(L) ? texts.some(latinSalaam) : L === 'ar' && texts.some(hasSalaam);
    // H9 fix 3: the apology the code puts first (a guest annoyed with the conversation) — compose never apologizes again
    const apo = d.apology && !answers.length ? fixed(d.apology === 'wait' ? 'wait_apology' : 'apology', L) : null;
    if (conv.first_reply && !answers.length) {
      const g0 = greeting(unit.persona as Persona, L, unitName(deps.content, unit, L), claim.guest?.first_name ?? null);
      return [sal ? salaamGreeting(g0, L) : g0, apo].filter(Boolean).join('\n');
    }
    return [sal && !answers.length ? fixed('salaam_line', L) : null, apo].filter(Boolean).join('\n') || null;
  };
  let noQuote = false;
  let noQuoteReason = 'no_quote';
  let ackDone = false;
  // ── H8: the booking in the chat — the draft's id and version the buttons carry, the quote, the reservation ──
  let newDraftId: string | null = null;
  let replaced = false;
  let lastPatch: Decision['draft_patch'] = null;
  let draftQuote: DraftQuote | null = draft?.quote && Array.isArray((draft.quote as Json).cards) ? (draft.quote as unknown as DraftQuote) : null;
  let quoteChanged = false;
  // 1 Jan 2027: the summaries sent for this draft and its chosen room outlive a fresh quote of the same stay
  const sumsBefore = draftQuote?.sums;
  const chosenBefore = draftQuote?.chosen ?? null;
  const keyBefore = draftQuote?.key ?? '';
  let lastBook: AdapterResult | null = null;
  // 16 Dec 2026: the rooms still free after a multi-room «rooms_short» that take the party (0 = none left)
  let takeFree = 0;
  let overrideNext: State | null = null;
  const noCover: string[] = [];
  const draftIdFor = (dec: Decision): string => (draft && !dec.draft_replace && !replaced) ? draft.id : (newDraftId ??= crypto.randomUUID());
  const versionFor = (dec: Decision): number => (dec.draft_patch || lastPatch) ? ((draft && !dec.draft_replace && !replaced) ? draft.version + 1 : 1) : (draft?.version ?? 1);
  const fieldsOf = (dec: Decision): Record<string, unknown> => dec.draft_patch?.fields ?? lastPatch?.fields ?? draft?.fields ?? {};
  /** 6 Dec 2026 (meal plans): the breakfast prices of the stay's arrival day (Settings «الوجبات والخطط» — a price
   *  history, e.g. 20 until 31 Dec 2026, 25 from 1 Jan 2027), so the line agrees with the total quote_stay gives; without a
   *  date (or when it cannot be read) the prices in effect today, as before */
  // 1 Jan 2027 (Ahmed — 758d9893): with no stay in this chat, the guest's own booking to come says which day's price applies
  const ownNext = ((claim.bookings ?? []) as Json[]).filter((b) => ['confirmed', 'request'].includes(String(b.status)) && String(b.check_out) > String(claim.today ?? ''))
    .sort((a, b) => String(a.check_in).localeCompare(String(b.check_in)))[0] ?? null;
  const breakfastDay = (f: Record<string, unknown>): { day: string; branch: string } | null => {
    if (typeof f.check_in === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(f.check_in)) return { day: f.check_in, branch: String(f.branch ?? unit.branch ?? '') };
    return ownNext ? { day: String(ownNext.check_in) < String(claim.today) ? String(claim.today) : String(ownNext.check_in), branch: String(ownNext.branch ?? unit.branch ?? '') } : null;
  };
  const stayBreakfast = async (f: Record<string, unknown>) => {
    const at = breakfastDay(f);
    if (at && deps.adapter.breakfastOn) {
      const on = await deps.adapter.breakfastOn(at.branch, at.day).catch(() => null);
      const bf = on ? breakfastFees({ breakfast: on }) : null;
      if (bf) return bf;
    }
    return breakfastFees(claim.fees);
  };
  /** meal plans in the chat (Ahmed, 7 Dec 2026): the plans the booking form offers for this stay — meal_plans_quote for the
   *  branch, the dates and the party (the children with their ages once all are known) — read once per stay and party;
   *  null when it cannot be read: the approved breakfast flow */
  const plansMemo = new Map<string, Promise<PlanOption[] | null>>();
  const stayPlans = (f: Record<string, unknown>): Promise<PlanOption[] | null> => {
    const branch = String(f.branch ?? unit.branch ?? '');
    const ci = typeof f.check_in === 'string' ? f.check_in : '';
    const co = typeof f.check_out === 'string' ? f.check_out : '';
    if (!deps.adapter.mealPlans || !/^\d{4}-\d{2}-\d{2}$/.test(ci) || !/^\d{4}-\d{2}-\d{2}$/.test(co) || !(branch === 'airport-road' || branch === 'shafa-road')) return Promise.resolve(null);
    const kids = Math.max(0, Number(f.children ?? 0));
    const ages = kids > 0 && agesComplete(f) && Array.isArray(f.child_ages) ? (f.child_ages as number[]) : null;
    const key = JSON.stringify([branch, ci, co, Number(f.adults ?? 1), kids, ages]);
    if (!plansMemo.has(key)) {
      plansMemo.set(key, deps.adapter.mealPlans({ branch, check_in: ci, check_out: co, adults: Math.max(1, Number(f.adults ?? 1)), children: kids, child_ages: ages }).catch(() => null));
    }
    return plansMemo.get(key)!;
  };
  /** the plans flow's mode for a stay: 'legacy' (the plans cannot be read, or only breakfast is offered — the approved flow
   *  of 6 Dec 2026 exactly), 'plans', or 'none' (no plan at all: the stay without meals) */
  const planMode = (pl: PlanOption[] | null): 'legacy' | 'plans' | 'none' => (!pl || legacy(pl) ? 'legacy' : offered(pl).length ? 'plans' : 'none');
  /** the draft's meal fields for the stay as it is now: the plans shown (_plans), a plan no longer offered dropped (the
   *  options are shown again), «بدون وجبات» when no plan exists; breakfast in the approved flow stays 'with' (no code) */
  const syncPlans = async (f: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const pl = await stayPlans(f);
    const mode = planMode(pl);
    const next: Record<string, unknown> = { ...f, _plans: mode === 'plans' ? brief(pl!) : null };
    if (mode === 'none') return { ...next, breakfast: 'without', meal_plan: null };
    if (f.breakfast === 'with' && typeof f.meal_plan === 'string') {
      // the approved flow knows breakfast only: «شامل الإفطار» stays 'with' (no code); any other plan is asked again
      if (mode === 'legacy') {
        next.meal_plan = null;
        if (f.meal_plan !== 'bed_and_breakfast') next.breakfast = null;
      } else if (!offered(pl).some((x) => x.code === f.meal_plan)) {
        next.breakfast = null;
        next.meal_plan = null;
      }
    }
    return next;
  };
  const samePlanFields = (a: Record<string, unknown>, b: Record<string, unknown>) =>
    ['_plans', 'breakfast', 'meal_plan'].every((k) => JSON.stringify(a[k] ?? null) === JSON.stringify(b[k] ?? null));
  /** the plans message's body and choices (meals_offer after the cards, meals_ask once a room is picked) */
  const plansMessage = (key: 'meals_offer' | 'meals_ask', pl: PlanOption[], f: Record<string, unknown>) => {
    const kids = Number(f.children ?? 0);
    const body = fixed(key, L, { plans_list: planLines(pl, L, deps.sarText, kids > 0 && !agesComplete(f)) });
    // 13 Dec 2026: the choices are the plans offered only — a plan closed for the stay (or unpriced) never gets a button
    return { body, payload: planChoices(offered(pl), L) };
  };
  // H9 fix 3: every stay date the guest reads (the summary, the cards, a question) shows the weekday, the Gregorian date and
  // the Umm al-Qura date: «الخميس 19 نوفمبر 2026 (9 جمادى الآخرة 1448)»
  const stayDate = (iso: string, LL: Lang) => stayDateText(deps.longDate, iso, LL);
  const fmt: Fmt = { sarText: deps.sarText, longDate: stayDate, content: deps.content, limits: set.limits ?? null, brand: unit?.kind === 'brand' };
  let coversP: Promise<Record<string, string>> | null = null;
  const covers = (): Promise<Record<string, string>> => (coversP ??= (deps.covers ? deps.covers().catch((): Record<string, string> => ({})) : Promise.resolve({} as Record<string, string>)));
  const lastRoom = claim.guest?.last_room ?? null;
  const memberCodes: string[] = claim.guest?.member === true && Array.isArray(claim.member_codes) ? claim.member_codes.filter((x: unknown) => typeof x === 'string') : [];
  /** every bookable type that can take the party (or the named one), quoted for the stay through the adapter — the
   *  members' code only for a member with recorded consent, kept only when it applies and lowers the total */
  // 6 Dec 2026 (Ahmed): what the last quote could not confirm instantly — the reasons and the types (sold_out / closed /
  // no_rate = no room: the nearest dates; anything else: reception). The assistant never shows or stores a request.
  let quoteMiss: { reasons: string[]; rooms: string[]; named: { room: string; reason: string } | null } = { reasons: [], rooms: [], named: null };
  // «الأساسي» never prices a stay (Ahmed, 9 Dec 2026): how many types the last quote asked, and how many had a night without
  // a dated rate (quote_stay reason no_rate) — all of them = the rates of these dates are not open yet
  let rateMiss = { asked: 0, closed: 0 };
  // 16 Dec 2026 (Ahmed — multi-room booking, same type; DECISIONS.md «Multi-room booking in the assistant»): the types the
  // last multi-room quote could not offer because fewer than N rooms are free on some night (their free count) — for «احجز
  // المتاح» (when the party still fits what is free) or the team
  let multiMiss: { room: string; name_ar: string; name_en: string; capacity: number; free: number }[] = [];
  /** N rooms of each type that takes the party (adults ≤ N × its beds — children never counted), every room priced by the
   *  website's own quote_stay with its share of the party (partySplit — the database splits the same way), summed; only the
   *  types with ≥ N rooms free on EVERY night (decision 3); always a request (decision 6) — never the instant badge */
  const quoteMulti = async (f: Record<string, unknown>, exclude: string[]): Promise<QuoteCard[]> => {
    const branch = String(f.branch ?? unit.branch);
    const n = roomsOf(f);
    const adults = Math.max(1, Number(f.adults ?? 1));
    const children = Number(f.children ?? 0);
    const picked = f.room_type && f.room_type !== 'any' ? String(f.room_type) : null;
    const meal = mealEff(f);
    const split = partySplit(adults, children, meal !== 'without' && Array.isArray(f.child_ages) ? (f.child_ages as number[]) : null, n);
    rateMiss = { asked: 0, closed: 0 };
    multiMiss = [];
    quoteMiss = { reasons: [], rooms: [], named: null };
    if (!split) return [];
    const types = (await deps.adapter.roomTypes(branch).catch(() => [])).filter((r) => r.bookable && !exclude.includes(r.key) && adults <= n * r.capacity && matchesFeature(r.key, f));
    const r2 = (x: number) => Math.round(x * 100) / 100;
    const cards = await Promise.all(types.map(async (r): Promise<QuoteCard | null> => {
      const free = deps.adapter.roomsFree ? await deps.adapter.roomsFree(branch, r.key, String(f.check_in), String(f.check_out)).catch(() => 0) : 0;
      if (free < n) {
        multiMiss.push({ room: r.key, name_ar: r.name_ar, name_en: r.name_en, capacity: r.capacity, free });
        return null;
      }
      rateMiss.asked++;
      const memo = new Map<string, AdapterResult>();
      let total = 0, base = 0, roomTotal = 0, meals = 0, discounted = false;
      let nights: QuoteCard['nights'];
      let offer: string | null = null;
      for (const p of split) {
        const k = JSON.stringify(p);
        let q = memo.get(k);
        if (!q) {
          q = await deps.adapter.quote({ branch, room_type: r.key, check_in: String(f.check_in), check_out: String(f.check_out), adults: p.adults, children: p.children,
            child_ages: p.ages, extra_beds: 0, breakfast: meal }).catch((): AdapterResult => ({ kind: 'error', error: 'quote' }));
          memo.set(k, q);
        }
        if (q.kind !== 'quote') {
          if (q.kind === 'not_bookable' && q.reason === 'no_rate') rateMiss.closed++;
          return null;
        }
        total += q.total;
        base += q.base_total ?? q.total;
        if (q.base_total && q.base_total > q.total) discounted = true;
        roomTotal += q.room_total ?? q.total;
        meals += q.meals_total ?? 0;
        nights ??= q.nights.map((x) => ({ date: x.date, price: x.price }));
        offer ??= (L === 'ar' ? q.offer : q.offer_en) ?? null;
      }
      return { room: r.key, name_ar: r.name_ar, name_en: r.name_en, size_m2: r.size_m2, bed_ar: r.bed_ar, bed_en: r.bed_en, capacity: r.capacity, extra_beds: 0,
        total: r2(total), base_total: discounted ? r2(base) : null, instant: false, reason: 'multi_room', offer, promo_code: null, fits: true, beds_max: r.extra_beds_max, sort: r.sort,
        rooms: n, room_total: r2(roomTotal), meals_total: r2(meals), nights, free };
    }));
    const ok = cards.filter((x): x is QuoteCard => !!x);
    const last = lastRoom && lastRoom.branch === branch ? String(lastRoom.room ?? '') : null;
    if (picked && ok.some((c) => c.room === picked)) return [...ok.filter((c) => c.room === picked), ...orderCards(ok.filter((c) => c.room !== picked), last, couple, partyAll(f))];
    return orderCards(ok, last, couple, partyAll(f));
  };
  /** the multi-room offer of what is free: the named type first, else the type with the most rooms free — only when the party
   *  still fits them (adults ≤ free × beds, at least one adult a room) */
  const multiTake = (f: Record<string, unknown>) => {
    const ad = partySize(f);
    const named = f.room_type && f.room_type !== 'any' ? String(f.room_type) : null;
    return multiMiss.filter((m) => m.free >= 1 && m.free < roomsOf(f) && ad <= m.free * m.capacity && ad >= m.free)
      .sort((x, y) => (x.room === named ? -1 : y.room === named ? 1 : y.free - x.free))[0] ?? null;
  };
  const cardOf = (c: QuoteCard, f: Record<string, unknown>): string => ((c.rooms ?? 1) > 1 ? cardBodyMulti(c, f, L, fmt) : cardBody(c, f, L, fmt));
  /** every guest of the stay, the children counted — for the order of the rooms only (Ahmed, 2 Jan 2027) */
  const partyAll = (f: Record<string, unknown>): number => Math.ceil((Math.max(0, Number(f.adults ?? 0)) + Math.max(0, Number(f.children ?? 0))) / Math.max(1, roomsOf(f)));
  const quoteCards = async (f: Record<string, unknown>, exclude: string[]): Promise<QuoteCard[]> => {
    // 2 Jan 2027 (Ahmed): the types named together — none of them for these guests or dates: every type that is
    if (Array.isArray(f._types) && f._types.length) {
      const own = await quoteNamed(f, exclude);
      return own.length || quoteMiss.reasons.some((x) => !AVAIL_MISS.includes(x)) ? own : quoteNamed({ ...f, _types: null }, exclude);
    }
    return quoteNamed(f, exclude);
  };
  const quoteNamed = async (f: Record<string, unknown>, exclude: string[]): Promise<QuoteCard[]> => {
    if (roomsOf(f) > 1) return quoteMulti(f, exclude);
    const branch = String(f.branch ?? unit.branch);
    const rooms = (await deps.adapter.roomTypes(branch).catch(() => [])).filter((r) => r.bookable && !exclude.includes(r.key) && matchesFeature(r.key, f));
    const adults = Math.max(1, Number(f.adults ?? 1));
    const asked = Math.max(0, Number(f.extra_beds ?? 0));
    const picked = f.room_type && f.room_type !== 'any' ? String(f.room_type) : null;
    // H10 (Ahmed, 18 Nov 2026 — the decision of 23 Oct 2026): the cards are filtered by the ADULTS only; children are never
    // counted; the type the guest names comes first. 6 Dec 2026 (Ahmed): only the types whose own beds take the adults — the
    // extra bed is never needed for the stay to be valid; one the guest asks for is a pending item reception confirms
    // (never quoted, never in the booking), so the website's instant rules decide
    const people = partySize(f);
    const one = async (pickedOnly: boolean): Promise<QuoteCard[]> => {
      const cand = rooms.filter((r) => people <= r.capacity && (!pickedOnly || r.key === picked));
      rateMiss.asked += cand.length;
      const out = await Promise.all(cand.map(async (r): Promise<QuoteCard | null> => {
        const beds = 0;
        const pending = Math.min(r.extra_beds_max, asked);
        const stay: Stay = { branch, room_type: r.key, check_in: String(f.check_in), check_out: String(f.check_out), adults, children: Number(f.children ?? 0),
          // the price flow (Ahmed, 6 Dec 2026): breakfast only once chosen with every child's age known; else the room alone.
          // 7 Dec 2026: the meal plan's code as the booking form sends it (mealEff — 'with' in the approved breakfast flow)
          child_ages: (mealEff(f) !== 'without' || typeof f.meal_event === 'string') && Array.isArray(f.child_ages) ? (f.child_ages as number[]) : null, extra_beds: beds, breakfast: mealEff(f),
          // 13 Dec 2026: the event meal the guest added — the website's engine prices it into the total
          ...(typeof f.meal_event === 'string' ? { meal_event: f.meal_event } : {}) };
        let q = await deps.adapter.quote(stay).catch((): AdapterResult => ({ kind: 'error', error: 'quote' }));
        let code: string | null = null;
        for (const c of memberCodes) {
          const qc = await deps.adapter.quote({ ...stay, promo_code: c }).catch((): AdapterResult => ({ kind: 'error', error: 'quote' }));
          if (qc.kind === 'quote' && qc.promo === 'applied' && (q.kind !== 'quote' || qc.total < q.total)) {
            q = qc;
            code = c;
          }
        }
        if (q.kind !== 'quote') {
          if (q.kind === 'not_bookable' && q.reason === 'no_rate') rateMiss.closed++;
          return null;
        }
        return { room: r.key, name_ar: r.name_ar, name_en: r.name_en, size_m2: r.size_m2, bed_ar: r.bed_ar, bed_en: r.bed_en, capacity: r.capacity, extra_beds: beds,
          total: q.total, base_total: q.base_total, instant: q.instant, reason: q.reason, offer: (L === 'ar' ? q.offer : q.offer_en) ?? null, promo_code: code,
          fits: adults <= r.capacity, beds_max: r.extra_beds_max, sort: r.sort, ...(pending > 0 ? { pending_beds: pending } : {}) };
      }));
      return out.filter((x): x is QuoteCard => !!x);
    };
    rateMiss = { asked: 0, closed: 0 };
    // only what the website confirms instantly is shown; the rest is remembered (quoteMiss) for the reply
    const miss: QuoteCard[] = [];
    const instantOnly = (cs: QuoteCard[]) => {
      for (const c of cs) if (!c.instant && !miss.some((m) => m.room === c.room)) miss.push(c);
      return cs.filter((c) => c.instant);
    };
    let cards = picked ? instantOnly(await one(true)) : [];
    // a named type that cannot take this stay: every type that can
    if (!cards.length) cards = instantOnly(await one(false));
    const namedMiss = picked ? miss.find((c) => c.room === picked) : undefined;
    quoteMiss = { reasons: miss.map((c) => String(c.reason ?? 'request')), rooms: [...miss.filter((c) => c.room === picked), ...miss.filter((c) => c.room !== picked)].map((c) => c.room),
      named: namedMiss ? { room: pick(L, namedMiss.name_ar, namedMiss.name_en), reason: String(namedMiss.reason ?? 'request') } : null };
    // D1 (Ahmed, 18 Nov 2026): only the types the engine shows available; none available → every quoted one, as a request;
    // the type the guest named is kept whatever the dashboard inventory says (reception confirms the request)
    if (CHAT_REQUEST_ONLY) {
      const avail = cards.filter((c) => shownAvailable(c) || c.room === picked);
      if (avail.length) cards = avail;
    }
    if (picked && cards.some((c) => c.room === picked)) {
      const ordered = orderCards(cards.filter((c) => c.room !== picked), lastRoom && lastRoom.branch === branch ? String(lastRoom.room ?? '') : null, couple, partyAll(f));
      return [...cards.filter((c) => c.room === picked), ...ordered];
    }
    return orderCards(cards, lastRoom && lastRoom.branch === branch ? String(lastRoom.room ?? '') : null, couple, partyAll(f));
  };
  const AVAIL_MISS = ['sold_out', 'closed', 'no_rate', 'not_bookable'];
  /** 29 Dec 2026 (Ahmed): the price of ONE room for the stay's dates, a line per type with a room free — before the team takes several
   *  rooms or an extra bed, and for a price asked before the number of guests is known. The types that take the guests of one
   *  room; a type named alone is always priced */
  const priceLines = async (f: Record<string, unknown>, only: string | string[] | null, perRoom: boolean): Promise<{ lines: string[]; totals: number[] }> => {
    const branch = String(f.branch ?? unit.branch);
    const want = only ? ([] as string[]).concat(only) : null;
    const rooms = (await deps.adapter.roomTypes(branch).catch(() => [])).filter((r) => r.bookable && (want ? want.includes(r.key) : matchesFeature(r.key, f) && (!r.key.includes('accessible') || (u?.topics ?? []).includes('accessible') || f.room_feature === 'accessible')));
    const n = perRoom ? Math.max(1, Number(f.rooms_count ?? 1)) : 1;
    const each = Math.max(1, Math.ceil(Number(f.adults ?? 1) / n));
    const fit = want ? rooms : rooms.filter((r) => each <= r.capacity);
    const party = perRoom ? each : partyAll(f);
    const listed = party > 2 ? [...(fit.length ? fit : rooms)].sort((x, y) => {
      const a = partyRank({ ...x, room: x.key, beds_max: x.extra_beds_max }, party);
      const b = partyRank({ ...y, room: y.key, beds_max: y.extra_beds_max }, party);
      return a[0] - b[0] || a[1] - b[1] || x.sort - y.sort;
    }) : fit.length ? fit : rooms;
    const out = await Promise.all(listed.map(async (r) => {
      const q = await deps.adapter.quote({ branch, room_type: r.key, check_in: String(f.check_in), check_out: String(f.check_out), adults: Math.min(each, r.capacity), children: 0, child_ages: null, extra_beds: 0, breakfast: 'without' })
        .catch((): AdapterResult => ({ kind: 'error', error: 'quote' }));
      return q.kind === 'quote' && (q.instant || !AVAIL_MISS.includes(String(q.reason))) ? { name: pick(L, r.name_ar, r.name_en), total: q.total } : null;
    }));
    const ok = out.filter((x): x is { name: string; total: number } => !!x);
    return { lines: ok.map((x) => `${x.name}: ${deps.sarText(x.total, L)}`), totals: ok.map((x) => x.total) };
  };
  const stayHead = (key: 'booking_quote_head' | 'room_price_head', f: Record<string, unknown>): string => fixed(key, L, { check_in: stayDate(String(f.check_in), L), check_out: stayDate(String(f.check_out), L),
    nights_text: nightsText(nightsBetweenIso(String(f.check_in), String(f.check_out)), L) });
  /** the totals of quoted rooms in words, with the meal choice they include */
  const totalsText = (list: DraftQuote['cards'], f: Record<string, unknown>): string => {
    const lines = list.map((c) => `${(c.rooms ?? 1) > 1 ? `${c.rooms} × ` : ''}${pick(L, c.name_ar, c.name_en)}: ${deps.sarText(c.total, L)}`);
    const eff = mealEff(f);
    if (eff === 'with') lines.push(fixed('bf_included', L));
    else if (eff !== 'without') lines.push(fixed('meals_included', L, { plan: planName(f, L) }));
    return `${stayHead('booking_quote_head', f)}\n${lines.join('\n')}`;
  };
  /** 1 Jan 2027 (Ahmed — 403fd02c): the smallest / largest / cheapest of the rooms shown, by name with its size and its total; one room
   *  that is both gets one line. null = nothing to compare (no sizes) */
  const compareText = (list: DraftQuote['cards'], by: ('small' | 'large' | 'cheap')[], f: Record<string, unknown>): string | null => {
    const sized = list.filter((c) => Number(c.size_m2) > 0);
    const at = (rows: DraftQuote['cards'], v: (c: DraftQuote['cards'][number]) => number, best: (...n: number[]) => number) => rows.filter((c) => v(c) === best(...rows.map(v)));
    const found = by.map((k) => ({ k, rows: k === 'cheap' ? at(list, (c) => Number(c.total), Math.min) : sized.length > 1 ? at(sized, (c) => Number(c.size_m2), k === 'small' ? Math.min : Math.max) : [] })).filter((x) => x.rows.length);
    if (!found.length) return null;
    const label = (k: string) => fixed(`compare_${k}`, L);
    const room = (c: DraftQuote['cards'][number]) => fixed(Number(c.size_m2) > 0 ? 'compare_room' : 'compare_room_plain', L, { room: pick(L, c.name_ar, c.name_en), size: `${c.size_m2} ${L === 'ar' ? 'م²' : 'm²'}`, total: deps.sarText(c.total, L) });
    const both = found.length > 1 ? found[0].rows.filter((c) => found.every((x) => x.rows.includes(c))) : [];
    const rows = both.length ? [{ labels: found.map((x) => x.k), rows: both }] : found.map((x) => ({ labels: [x.k], rows: x.rows }));
    return rows.map((r) => `${r.labels.map((k, i) => (i && L !== 'ar' ? label(k).replace(/^./, (x) => x.toLowerCase()) : label(k))).join(andWord(L))}: ${r.rows.map(room).join(andWord(L))}`).join('\n');
  };
  // the line naming the other branch goes with its rooms only — never above «لا تتوفر غرفة»
  let cardsLead: string | null = null;
  const t2 = (x: string) => d.transitions.push(x);
  // 6 Dec 2026 (Ahmed): nothing the website would confirm instantly for this stay. No room on a night (sold out, closed, no
  // rate) → «لا تتوفر غرفة…» with the nearest dates for the same nights from the live inventory (hub_alt_dates_for), never a
  // request (T51); any other reason (the branch's instant switch, the same-day cutoff, the longest stay …) → reception (T52).
  // false = nothing was quoted at all (the caller keeps its own fallback)
  // 9 Dec 2026 (Ahmed): every type asked had a night without a dated rate → «لم تُفتح أسعار هذه التواريخ بعد.», no price,
  // then the usual hand-off to the team (T55). false = some type was priced (the caller goes on)
  const ratesClosed = (f: Record<string, unknown>): boolean => {
    if (!rateMiss.asked || rateMiss.closed < rateMiss.asked) return false;
    t2('T55');
    push(fixed('rates_closed', L));
    doHandoff({ type: 'handoff', reason: 'rates_closed', notice: 'handoff', note: { intent: 'stay_booking', slots: publicFields(f), stopped: 'collecting' } });
    noQuote = true;
    noQuoteReason = 'rates_closed';
    lastAction = 'لم تُفتح أسعار هذه التواريخ — حُوّلت للفريق';
    return true;
  };
  const noInstant = async (f: Record<string, unknown>): Promise<boolean> => {
    if (!quoteMiss.reasons.length) return false;
    if (quoteMiss.reasons.every((x) => AVAIL_MISS.includes(x))) {
      t2('T51');
      const branch = String(f.branch ?? unit.branch);
      const nights = nightsBetweenIso(String(f.check_in), String(f.check_out));
      const seen = new Map<string, { check_in: string; check_out: string }>();
      for (const room of quoteMiss.rooms.slice(0, 3)) {
        const alts = deps.adapter.altDates ? await deps.adapter.altDates(branch, room, String(f.check_in), nights).catch(() => []) : [];
        for (const x of alts) if (!seen.has(x.check_in)) seen.set(x.check_in, x);
      }
      const ci = Date.parse(String(f.check_in));
      const opts = [...seen.values()].sort((a, b) => Math.abs(Date.parse(a.check_in) - ci) - Math.abs(Date.parse(b.check_in) - ci) || a.check_in.localeCompare(b.check_in)).slice(0, 3);
      const options = opts.map((x) => (isExtra(L) ? `${stayDate(x.check_in, L)} – ${stayDate(x.check_out, L)}` : L === 'en' ? `${stayDate(x.check_in, L)} to ${stayDate(x.check_out, L)}` : `من ${stayDate(x.check_in, L)} إلى ${stayDate(x.check_out, L)}`)).join('\n');
      push(opts.length ? fixed('no_avail_alts', L, { options }) : fixed('no_avail_none', L));
      overrideNext = 'collecting';
      noCardsLink = true;
      lastAction = opts.length ? 'لا غرفة متاحة — عُرضت أقرب التواريخ' : 'لا غرفة متاحة في هذه التواريخ';
      return true;
    }
    t2('T52');
    doHandoff({ type: 'handoff', reason: 'not_instant', notice: 'handoff', note: { intent: 'stay_booking', slots: publicFields(f), stopped: 'collecting' } });
    noQuote = true;
    noQuoteReason = 'not_instant';
    lastAction = 'الإقامة لا تُؤكَّد فورًا — حُوّلت للاستقبال';
    return true;
  };
  // 26 Dec 2026 (Ahmed): the reply is about to say that the type asked for is not available — nothing free on these dates (it, or
  // every type that answers the feature asked), or switched off at this branch. A quote of its own: the quote action after it
  // starts afresh
  const roomGone = async (f: Record<string, unknown>): Promise<boolean> => {
    const named = f.room_type && f.room_type !== 'any' ? String(f.room_type) : null;
    if (named) {
      const row = (await deps.adapter.roomTypes(String(f.branch ?? unit.branch)).catch(() => null));
      if (!row) return false;
      if (!row.some((r) => r.key === named && r.bookable)) return true;
    }
    const cards = await quoteCards(f, []);
    if (named && roomsOf(f) > 1) return multiMiss.some((m) => m.room === named && m.free < 1);
    if (named && quoteMiss.named) return AVAIL_MISS.includes(quoteMiss.named.reason);
    return !cards.length && quoteMiss.reasons.length > 0 && quoteMiss.reasons.every((x) => AVAIL_MISS.includes(x));
  };
  // H8: what the guest already gave for the stay (or the group / hall request) — a question about the rest may repeat it
  // («من 20 إلى 22 ديسمبر لشخصين — هل تريدها مع الإفطار؟») without the guard refusing the guest's own numbers
  const stayKnown = (dec: Decision): Record<string, unknown> | null => {
    const f = dec.draft_patch?.fields ?? lastPatch?.fields ?? draft?.fields ?? null;
    if (!f) return null;
    const k: Record<string, unknown> = {};
    if (f.check_in) k.arrival = stayDate(String(f.check_in), L);
    if (f.check_out) k.departure = stayDate(String(f.check_out), L);
    for (const x of ['adults', 'children', 'rooms_count', 'nights'] as const) if (typeof f[x] === 'number') k[x] = f[x];
    if (Array.isArray(f.child_ages)) k.child_ages = f.child_ages;
    if (typeof f.guest_name === 'string' && f.guest_name.trim()) k.guest_name = f.guest_name;
    return Object.keys(k).length ? { guest_gave: k } : null;
  };
  /** 29 Dec 2026 (4148feeb «كم السعر كاملًا؟», 9ce72862 «610 مع التزيين؟», c222240f «سعر نهائي؟»): a price asked once the stay is quoted — the
   *  totals the guest was shown, and with the package they named the two together, so the answer needs no sum of the model's own */
  /** 29 Dec 2026 (498f3940 «أهم شيء الجاكوزي» after «لا يتوفر استديو بجاكوزي»): a question about a type once the stay is quoted — which types
   *  can take these dates and which cannot, so a type with nothing free is never offered again */
  const freeFacts = async (dec: Decision): Promise<Record<string, unknown> | null> => {
    const f = fieldsOf(dec);
    const cards = draftQuote?.cards ?? [];
    if (!cards.length || !sameQuoteKey(draftQuote!.key, quoteKey(f)) || !((u?.topics ?? []).some((x) => ROOM_GONE_TOPICS.has(x)) || (ev.type === 'guest' && ev.flags?.room_feature))) return null;
    if (f.room_type && f.room_type !== 'any' && cards.length === 1) return null;
    const rooms = (await deps.adapter.roomTypes(String(f.branch ?? unit.branch)).catch(() => [])).filter((r) => r.bookable && Number(f.adults ?? 1) <= r.capacity);
    const gone = rooms.filter((r) => !cards.some((c) => c.room === r.key));
    return { types_free_for_the_dates_given: cards.map((c) => pick(L, c.name_ar, c.name_en)), ...(gone.length ? { types_not_free_for_these_dates: gone.map((r) => pick(L, r.name_ar, r.name_en)) } : {}) };
  };
  const quotedFacts = async (dec: Decision, always = false): Promise<Record<string, unknown> | null> => {
    const f = fieldsOf(dec);
    const cards = draftQuote?.cards ?? [];
    if (!cards.length || typeof f.check_in !== 'string' || typeof f.check_out !== 'string' || !(always || (u?.intents ?? []).includes('price_question') || (ev.type === 'guest' && (ev.flags?.bare_price || ev.flags?.question)) || packageWords(read))) return null;
    // the totals of this very stay, sent in the last 30 minutes — the ones in front of the guest
    if (!sameQuoteKey(draftQuote!.key, quoteKey(f)) || !((deps.now?.() ?? Date.now()) - Date.parse(draftQuote!.at) < 30 * 60_000)) return null;
    const page = Number(String(f._cards_key ?? '').split('|')[1] ?? 0) || 0;
    const shown = f.room_type && f.room_type !== 'any' ? cards.filter((c) => c.room === f.room_type) : Array.from({ length: page + 1 }, (_, i) => pageOf(cards, i)).flat();
    if (!shown.length) return null;
    const nm = (c: QuoteCard) => pick(L, c.name_ar, c.name_en);
    const said = [...((claim.history ?? []) as Json[]).filter((h) => h.author === 'guest').map((h) => String(h.body ?? '')), ...read].reverse();
    const kinds3: [RegExp, string][] = [[/فضي|silver|perak/i, 'silver فضية'], [/ذهبي|gold|emas/i, 'gold ذهبية'], [/بلاتيني|platinum/i, 'platinum بلاتينية']];
    const named = typeof f._pkg === 'string' && f._pkg ? f._pkg : u?.package ?? said.map((x) => kinds3.filter(([re]) => re.test(x))).find((x) => x.length === 1)?.[0][1] ?? null;
    const day = typeof f._pkg_date === 'string' ? f._pkg_date : f.check_in;
    const pk = named ? packagePriceOn(await offersP, unit.branch ?? null, String(claim.today), day, named) : null;
    return {
      stay: { arrival: stayDate(f.check_in, L), departure: stayDate(f.check_out, L), nights: nightsText(nightsBetweenIso(f.check_in, f.check_out), L), breakfast: breakfastEff(f) === 'with' ? 'included' : 'not included' },
      room_totals_final_vat_included: shown.map((c) => ({ room: nm(c), total: deps.sarText(c.total, L) })),
      ...(pk ? { package: { name: pick(L, pk.name_ar, pk.name_en), price: deps.sarText(pk.price, L), date: stayDate(day, L) }, room_and_package_together: shown.map((c) => ({ room: nm(c), total: deps.sarText(c.total + pk.price, L) })) } : {}),
    };
  };
  // H9 fix 3: the owner's reply rules for this turn's topics (one read, started now) — compose follows them on every action
  const rulesP: Promise<Json[]> = u && u.topics.length
    ? deps.knowledge(unit.key, u.topics, L, u.branch && u.branch !== 'both' ? u.branch : null).then((k) => ((k as Json).rules ?? []) as Json[]).catch(() => [])
    : Promise.resolve([]);
  const emptyPayload = (): Payload => buildPayload({ cards: [], faq: [] }, { offers: null, venue: null, first_name: claim.guest?.first_name ?? null, cancellation: pick(L, deps.content.cancellation_line.ar, deps.content.cancellation_line.en) });
  const unanswered: string[] = [];
  const lastGuest = msgs[msgs.length - 1]?.id as string | undefined;
  let answered = false;
  // «لم أعرف الإجابة» holds only real knowledge gaps (Ahmed, 14 Nov 2026): a question with no source, the part of an
  // answer it could not give — never media, out of scope, a request for a person, a complaint or a request hand-off
  let composeDown: string | null = null;
  const gap = () => {
    if (composeDown) return;
    if (lastGuest && !unanswered.includes(lastGuest) && msgs.some((m) => m.id === lastGuest && m.kind === 'text')) unanswered.push(lastGuest);
  };

  // H10 (Ahmed, 18 Nov 2026): the hand-off notice ONCE per hand-off episode. Ahmed, 26 Dec 2026 (replaces «at most every 30
  // minutes, else silence»): while the team holds the conversation a real request, a greeting or «ما زلت أنتظر» gets one short
  // line — «ما زال طلبك…» or «أضفنا ذلك إلى طلبك…» — at most once an hour, and the staff on shift are alerted again
  const noticeOpen = claim.handoff?.notice_open === true;
  const ackDue = (claim.handoff?.ack_due ?? claim.handoff?.waiting_line_due) === true;
  const teamAck = (kind: 'waiting' | 'added' | 'sorry'): boolean => {
    // 29 Dec 2026 (Ahmed): «؟؟» or «لم يتم الرد» while our line of the last hour stands — the apology for the wait alone, once an hour
    if (kind === 'sorry' && !ackDue && !finish.realert) {
      const sorry = fixed('wait_apology', L);
      const since = (deps.now?.() ?? Date.now()) - 60 * 60_000;
      if (((claim.history ?? []) as Json[]).some((h) => h.author === 'us' && String(h.body ?? '').includes(sorry) && (!h.at || Date.parse(String(h.at)) >= since))) return false;
      push(sorry, { notice: true, handoff: true, payload: { waiting_ack: true } });
      finish.realert = true;
      return true;
    }
    if (!ackDue || finish.realert) return false;
    const line = fixed(kind === 'added' ? 'handoff_added' : 'still_waiting', L);
    push(kind === 'sorry' ? `${fixed('wait_apology', L)} ${line}` : line, { notice: true, handoff: true, payload: { waiting_ack: true } });
    finish.realert = true;
    return true;
  };
  const waitingLine = (): boolean => teamAck('waiting');
  const doHandoff = (a: Extract<Action, { type: 'handoff' }>) => {
    // 2 Jan 2027: what the extension was quoted at, for the team
    if (a.reason === 'extension' && extendNote) a.note = { ...a.note, slots: { ...a.note.slots, ...extendNote } };
    if (a.notice && noticeOpen) waitingLine();
    else if (a.notice === 'package_handed') push(packageHanded(a.note.slots), { notice: true, handoff: true });
    else if (a.notice) push(fixed(a.notice, L), { notice: true, handoff: true });
    note = handoffNote(a.note, lastAction);
    if (a.reason === 'complaint') out.complaint = true;
    if (a.reason === 'no_source') gap();
  };

  // 19 Nov 2026 (Ahmed): a package order's hand-off names the package, the branch and the date when all three are known
  let pkRows: Json[] = [];
  const packageHanded = (sl: Record<string, unknown>): string => {
    const pk = typeof sl.package === 'string' ? sl.package.trim() : '';
    const br = sl.branch === 'airport-road' || sl.branch === 'shafa-road' ? sl.branch : null;
    const dt = typeof sl.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(sl.date) ? sl.date : null;
    return pk && br && dt
      ? fixed('package_handed_summary', L, { package: packageLabel(pk, pkRows, L), branch_name: branchLabel(deps.content, br, L), date: stayDate(dt, L) })
      : fixed('package_handed', L);
  };

  let noCardsLink = false;
  // 6 Dec 2026: the cancellation confirmation is a fixed flow of ours (the tap acts in code), sent whatever the licence of
  // booking_change (a topic held «للفريق دائمًا» for the model's words)
  let cancelOffered = false;
  // the cards of this turn really went (the price flow's breakfast message follows only them)
  let cardsSent = false;
  // 6 Dec 2026 (Ahmed — replaces the block of 30 Nov 2026, which left a guest with nothing when a hand-off notice was already
  // open: Shafa Road, the team quoted 650 / 665, the calendar 715): the calendar's price is ALWAYS sent (the price flow); a
  // price the team sent earlier that differs raises an alert to reception in the dashboard — an internal note in the thread
  // with both prices and the tag «تعارض سعر» — never silence. A guest who then objects goes to the team (machine.ts,
  // price_objection)
  const team = teamPrices((claim as Json).team_texts ?? []);
  let conflictNote: string | null = null;
  const teamBlock = (totals: number[], _f: Record<string, unknown>): boolean => {
    if (conflictNote || !contradictsTeam(totals, team)) return false;
    const sar = (xs: number[]) => xs.map((x) => deps.sarText(x, 'ar')).join('، ');
    conflictNote = `تعارض سعر: أرسل الفريق في هذه المحادثة ${sar(team)}، وسعر التقويم الآن ${sar(totals)}. أُرسل للضيف سعر التقويم؛ إذا اعترض يُحوَّل إليكم.`;
    finish.price_conflict = { team, calendar: totals };
    return false;
  };
  // the package question (Ahmed, 27 Nov 2026 — 32 guests stopped after the package list): ONE question with the packages as
  // buttons right after a reply that listed them; once per conversation; its follow-up 3 hours later is the database's
  // (hub_followups, from the message's package_question flag)
  let pkAsked = false;
  const packageQuestion = (items: OfferItem[] | null) => {
    if (set.package_followup !== true || pkAsked || unit.kind === 'dining' || draft?.kind === 'package') return;
    // 29 Dec 2026 (Ahmed — c222240f, f47f72db): only after a message about the packages or an occasion, never once a package is chosen
    if (!(packageWords(read) || (u?.intents ?? []).includes('package_order' as never) || (u?.topics ?? []).includes('decoration'))) return;
    if (draft?.fields?._pkg || lastPatch?.fields?._pkg || ((claim.history ?? []) as Json[]).some((h) => h.author === 'guest' && String(h.button_id ?? h.payload?.button_id ?? '').startsWith('hubp:'))) return;
    // … nor once the guest named one («الباقة الذهبية، ماذا تشمل؟»)
    if (u?.package || [...read, ...((claim.history ?? []) as Json[]).filter((h) => h.author === 'guest').map((h) => String(h.body ?? ''))].some((x) => /(?:ال)?(?:فضي|ذهبي|بلاتيني)[هة]?|\b(?:silver|gold|platinum|perak|emas)\b/i.test(x))) return;
    const pk = (items ?? []).find((o) => o.packages && (o.choices?.length ?? 0) > 0);
    if (!pk) return;
    // 26 Dec 2026 (598d0dd8): the occasion's date already given — only which package, the date never asked again
    const whole = fixed('package_pick', L);
    const datesAsked = !!running?.dec.actions.some((x) => x.type === 'dates_question' || x.type === 'price_from' || (x.type === 'ask' && x.slots.some((s) => s === 'dates' || s === 'departure')));
    const q = datesAsked || occasionOf(claim, u, read) ? whole.slice(0, whole.search(/[؟?]/) + 1) || whole : whole;
    if (((claim.history ?? []) as Json[]).some((h) => h.author === 'us' && String(h.body ?? '').includes(whole.slice(0, whole.search(/[؟?]/) + 1) || whole))) return;
    pkAsked = true;
    push(q, { kind: 'interactive', payload: { buttons: pk.choices!.slice(0, 10), list_button: String((COPY.package_pick.extra as Record<string, string[]>)[L][0]), package_question: true } });
  };
  // 29 Dec 2026 (0ac83021, d5d92dc4): the nights already known — only the arrival is asked
  const askSlots = (dec: Decision, slots: string[]): string[] => (Number(fieldsOf(dec).nights ?? 0) > 0 ? slots.map((x) => (x === 'dates' ? 'arrival' : x)) : slots);
  // 29 Dec 2026 (f47f72db — the nights asked in the answer, then again after the price list; «سنرسل لك السعر» right above the prices): the
  // model knows what our own messages of this reply say after its text
  let running: { dec: Decision; i: number } | null = null;
  const comesNext = (askMerged: boolean): string[] => {
    const NEXT: Partial<Record<Action['type'], string>> = { stay_prices: "the room prices for the guest's dates", price_from: 'the starting room prices with the question about the dates', price_repeat: 'the prices already quoted', compare: 'the smallest, largest or cheapest room with its price', extend_confirm: 'the question about one more night', quote: 'the rooms with their prices',
      breakfast_prompt: 'the breakfast question', send_summary: 'the booking summary', dates_question: 'the question about the dates', photos: 'the link to the photos', package_noted: 'the package is noted', package_ask: 'the question about the package order', count_question: 'the question about rooms or guests' };
    const rest = running ? running.dec.actions.slice(running.i + 1) : [];
    return rest.flatMap((x) => (x.type === 'ask' ? (askMerged ? [] : [`the question about: ${askSlots(running!.dec, x.slots).join(', ')}`]) : NEXT[x.type] ? [NEXT[x.type]!] : []));
  };
  /** 29 Dec 2026 (be80f91f «بدون عشاء» after the gold package): a message about a package already noted — it is answered, not only «لإكمال الحجز…» */
  let nothingNew = false;
  let extendUntil: string | null = null;
  let extendNote = null as Record<string, unknown> | null;
  const execute = async (dec: Decision): Promise<Decision | null> => {
    if (dec.actions.some((a) => a.type === 'package_ask' || (a.type === 'handoff' && a.notice === 'package_handed'))) pkRows = await offersP;
    for (const [ai, a] of dec.actions.entries()) {
      running = { dec, i: ai };
      switch (a.type) {
        case 'fixed': {
          if (a.key === 'book_next' && pkAsked) break;
          if (a.key === 'third_language') push(thirdLanguage(extraOn), { notice: true });
          else if (['result_confirmed', 'result_request', 'result_chat_request', 'result_second_tap'].includes(a.key)) {
            // the result line after the official template (copy.md §4.2): the booking's reference
            const ref = lastBook && 'ref' in lastBook ? String(lastBook.ref) : '';
            // 30 Nov 2026 (Ahmed): every booking request or confirmation writes the stay out — weekdays and the nights
            const bf = (claim.draft?.fields ?? {}) as Record<string, unknown>;
            const stay = a.key !== 'result_second_tap' && typeof bf.check_in === 'string' && typeof bf.check_out === 'string'
              ? fixed('stay_dates_line', L, { check_in: stayDate(bf.check_in, L), check_out: stayDate(bf.check_out, L), nights_text: nightsText(nightsBetweenIso(bf.check_in, bf.check_out), L) })
              : '';
            push(stay ? `${fixed(a.key, L, { ref })}\n${stay}` : fixed(a.key, L, { ref }));
          } else if (a.key === 'result_multi_request' || a.key === 'result_multi_short' || a.key === 'result_multi_gone') {
            // 16 Dec 2026 (copy.md §4.15): the multi-room request's number with its rooms and type; or the rooms still free
            const ch = draftQuote?.chosen;
            const bf = (claim.draft?.fields ?? {}) as Record<string, unknown>;
            const roomName = ch ? pick(L, ch.name_ar, ch.name_en) : String(bf.room_type ?? '');
            if (a.key === 'result_multi_request') {
              const ref = lastBook && 'ref' in lastBook ? String(lastBook.ref) : '';
              const stay = typeof bf.check_in === 'string' && typeof bf.check_out === 'string'
                ? fixed('stay_dates_line', L, { check_in: stayDate(bf.check_in, L), check_out: stayDate(bf.check_out, L), nights_text: nightsText(nightsBetweenIso(bf.check_in, bf.check_out), L) })
                : '';
              const line = fixed(a.key, L, { ref, rooms_text: roomsText(roomsOf(bf), L), room_name: roomName });
              push(stay ? `${line}\n${stay}` : line);
            } else {
              // Ahmed, 16 Dec 2026 (copy.md §4.15, approved): some rooms still free → the line and «احجز المتاح» (the rooms free,
              // never booked without the guest's tap); none → the line, then the team (the machine's hand-off)
              const free = lastBook && lastBook.kind === 'rooms_short' ? takeFree : 0;
              if (a.key === 'result_multi_short' && free > 0 && claim.draft?.id) {
                push(fixed(a.key, L, { room_name: roomName, free_text: roomsText(free, L) }),
                  { kind: 'interactive', payload: { buttons: takeButton(String(claim.draft.id), String(bf.room_type ?? ch?.room ?? ''), free, Number(claim.draft.version ?? 1), L) } });
                noCardsLink = true;
              } else {
                push(fixed('result_multi_gone', L, { room_name: roomName }));
              }
            }
          } else if (a.key === 'result_price_changed') {
            const old = draftQuote?.chosen?.total ?? 0;
            const now = lastBook && lastBook.kind === 'price_changed' ? lastBook.new_total : old;
            push(fixed(a.key, L, { old_total: deps.sarText(old, L), new_total: deps.sarText(now, L) }));
          } else if (a.key === 'result_nothing_instant') {
            push(fixed(a.key, L), { kind: 'interactive', payload: { buttons: nothingInstantButtons(draftIdFor(dec), versionFor(dec), L) } });
          }
          else if (a.key === 'price_needs_dates') {
            // H9 fix 3: the price depends on the dates — any date checked, and the website's booking link; never a price
            const link = bookingUrl(await deps.knowledge(unit.key, ['website'], L, null).catch(() => ({ cards: [], faq: [] })), L);
            push(fixed('price_needs_dates', L, { booking_url: link }));
          }
          else if (a.key === 'booking_link') {
            // the website's booking link again, with «التحدث مع موظف» (copy.md §4.0)
            const link = bookingUrl(await deps.knowledge(unit.key, ['website'], L, null).catch(() => ({ cards: [], faq: [] })), L);
            push(fixed('booking_link', L, { booking_url: link }), { kind: 'interactive', payload: { buttons: quickReplies(unit.kind, L).filter((b) => b.id === 'hubq:team') } });
          }
          else if ((a.key === 'summary_pending' || a.key === 'summary_pending_instant') && draft) {
            // 26 Dec 2026 (Ahmed): the line names the button really under the summary. On Instagram / Messenger that button is a quick
            // reply, gone from the screen once the guest writes again — the line carries the summary's own buttons (same version)
            push(fixed(a.key, L), unit.kind === 'brand' ? { kind: 'interactive', payload: { buttons: summaryButtons(draft.id, draft.version, L, a.key === 'summary_pending') } } : {});
            lastAction = 'الملخص بانتظار تأكيد الضيف';
          }
          else if (a.key === 'room_other_branch' && a.vars) {
            // S14 (Ahmed, 24 Dec 2026 — copy.md §4.16): the room type is at the other branch only; the stay goes on there. The
            // names are the dashboard's («الغرف»); a feature («بجاكوزي») names every type that has it
            const at = a.vars.branch === 'shafa-road' ? 'shafa-road' as const : 'airport-road' as const;
            const rows = await deps.adapter.roomTypes(at).catch(() => []);
            const list = a.vars.feature ? rows.filter((r) => r.bookable && r.key.includes(String(a.vars!.feature))) : rows.filter((r) => r.key === a.vars!.room);
            const names = list.map((r) => pick(L, r.name_ar, r.name_en));
            if (names.length) push(fixed('room_other_branch', L, { room: names.join(andWord(L)), other_branch: branchLabel(deps.content, at, L) }));
            if (unit.kind === 'brand') finish.conversation_branch = at;
            lastAction = 'نوع الغرفة في الفرع الآخر — أُكمل الحجز فيه';
          }
          else if (a.key === 'branch_switched' && a.vars) {
            const at = a.vars.branch === 'shafa-road' ? 'shafa-road' as const : 'airport-road' as const;
            cardsLead = fixed('branch_switched', L, { branch_name: branchLabel(deps.content, at, L) });
            if (unit.kind === 'brand') finish.conversation_branch = at;
          }
          else if (a.key === 'package_date_confirm' && a.vars) push(fixed(a.key, L, { date: stayDate(String(a.vars.date), L) }));
          else if (a.key === 'branch_whatsapp' && a.vars) {
            // S14: the guest prefers to talk to that branch — its WhatsApp number from content/contact.json only
            const b = (((deps.content as Json).branches ?? []) as Json[]).find((x) => x.slug === a.vars!.branch);
            if (!b?.whatsapp) return decide({ state: dec.next, event: { type: 'answer_result', ok: false }, draft, ctx });
            push(fixed('branch_whatsapp', L, { branch_name: branchLabel(deps.content, String(a.vars.branch), L), whatsapp: String(b.whatsapp).replace(/^(\+966)(\d{2})(\d{3})(\d{4})$/, '$1 $2 $3 $4') }));
            answered = true;
            lastAction = 'أُرسل رقم واتساب الفرع';
          }
          else if (a.key === 'booking_found_many' && a.vars) {
            // Ahmed, 7 Dec 2026 (§4.12, booking_found_many): the nearest arrival, then each other booking on its own line with
            // its ref, branch and dates; the guest's next reply is matched to one of them (context.ts → pickBooking)
            const list = (a.vars.bookings ?? []) as unknown as Json[];
            const line = (b: Json) => fixed('booking_found_other', L, { ref: String(b.ref ?? ''), branch_name: branchLabel(deps.content, String(b.branch ?? unit.branch ?? 'airport-road'), L),
              check_in: stayDate(String(b.check_in), L), check_out: stayDate(String(b.check_out), L) });
            const first = list[0] ?? {};
            push(fixed('booking_found_many', L, { ref: String(first.ref ?? ''), branch_name: branchLabel(deps.content, String(first.branch ?? unit.branch ?? 'airport-road'), L),
              check_in: stayDate(String(first.check_in), L), check_out: stayDate(String(first.check_out), L), others: '\n' + list.slice(1).map((b) => `• ${line(b)}`).join('\n') }));
          }
          else if (a.key === 'booking_found' && a.vars) {
            // the review of 7 Dec 2026 (bc369395): the guest's own booking, by the WhatsApp number
            const v = a.vars;
            push(fixed('booking_found', L, { ref: String(v.ref ?? ''), branch_name: branchLabel(deps.content, String(v.branch ?? unit.branch ?? 'airport-road'), L),
              check_in: stayDate(String(v.check_in), L), check_out: stayDate(String(v.check_out), L) }));
          }
          else if ((a.key === 'stays_split' || a.key === 'stay_next') && a.vars) {
            // the review of 7 Dec 2026 (ec38c6c4): separate stays, each booked on its own
            const ci = String(a.vars.check_in);
            const co = String(a.vars.check_out);
            push(fixed(a.key, L, { check_in: stayDate(ci, L), check_out: stayDate(co, L), nights_text: nightsText(nightsBetweenIso(ci, co), L) }));
          }
          else if (a.buttons === 'quick') {
            push(fixed(a.key, L), { kind: 'interactive', payload: { buttons: quickReplies(unit.kind, L) } });
          } else push(fixed(a.key, L, a.vars ?? {}), { notice: NOTICE_KEYS.has(a.key) });
          lastAction = 'أُرسل رد ثابت';
          break;
        }
        case 'unopened_first': {
          // 29 Dec 2026 (Ahmed — copy.md §4.18): the approved line with the date quick replies of «السعر أولًا»
          const ex = (COPY.price_from_ask.extra as Record<string, string[]>)[L];
          push(fixed('unopened_first', L), { kind: 'interactive', payload: { buttons: (['tonight', 'tomorrow', 'weekend', 'other'] as const).map((k, i) => ({ id: `hubt:${k}`, title: ex[i] })), list_button: ex[4] } });
          lastAction = 'رسالة أولى لم تُفتح — طُلب إعادتها أو اختيار الموعد';
          break;
        }
        case 'night_only': {
          // 29 Dec 2026 (Ahmed): by the night only, said once; one night offered
          if (a.ask) {
            const ex = (COPY.price_from_ask.extra as Record<string, string[]>)[L];
            push(`${fixed('night_only', L)}\n${fixed('night_only_ask', L)}`, { kind: 'interactive', payload: { buttons: (['tonight', 'tomorrow', 'weekend', 'other'] as const).map((k, i) => ({ id: `hubt:${k}`, title: ex[i] })), list_button: ex[4] } });
          } else {
            const f = fieldsOf(dec);
            push(`${fixed('night_only', L)}\n${fixed('night_only_date', L, { check_in: stayDate(String(f.check_in), L), check_out: stayDate(String(f.check_out), L) })}`);
          }
          lastAction = 'وُضّح أن الحجز بالليلة فقط';
          break;
        }
        case 'count_question': {
          const t = (COPY.count_question.buttons as Record<string, string[]>)[L];
          push(fixed('count_question', L, { count: a.count }), { kind: 'interactive', payload: { buttons: [{ id: `hubc:rooms:${a.count}`, title: t[0] }, { id: `hubc:guests:${a.count}`, title: t[1] }] } });
          dec.draft_patch = { kind: 'stay', fields: { ...fieldsOf(dec), _count: a.count } };
          lastAction = 'سؤال: عدد الغرف أم الضيوف';
          break;
        }
        case 'stay_prices': {
          const p = await priceLines(a.fields, a.only ?? null, a.per_room === true);
          if (p.lines.length) {
            teamBlock(p.totals, a.fields);
            push(`${stayHead(a.per_room ? 'room_price_head' : 'booking_quote_head', a.fields)}\n${p.lines.join('\n')}`, { payload: { prices: true } });
            answered = true;
            lastAction = 'أُرسل سعر الغرفة للتواريخ المطلوبة';
          }
          break;
        }
        case 'extend_confirm': {
          // 1 Jan 2027 (Ahmed): «اليوم فقط» — one more night with tomorrow's date, in one short question
          const titles = (COPY.dates_confirm.buttons as Record<string, string[]>)[L];
          push(fixed('extend_confirm', L, { date: confirmDateText(a.until, L, claim.today) }), { kind: 'interactive', payload: { buttons: [{ id: 'hubd:yes', title: titles[0] }, { id: 'hubd:other', title: titles[1] }] } });
          lastAction = 'سؤال لتأكيد تمديد ليلة واحدة';
          break;
        }
        case 'compare':
        case 'price_repeat': {
          // 29 Dec 2026 (Ahmed): the totals already quoted, in words — from the same quote, priced again when it is old
          const f = fieldsOf(dec);
          if (!draftQuote || !quoteFresh(draftQuote, quoteKey(f), deps.now?.() ?? Date.now())) {
            const fresh = await quoteCards(f, []);
            draftQuote = fresh.length ? { at: new Date(deps.now?.() ?? Date.now()).toISOString(), key: quoteKey(f), cards: fresh, chosen: null } : null;
            quoteChanged = true;
          }
          const cards = draftQuote?.cards ?? [];
          const page = Number(String(f._cards_key ?? '').split('|')[1] ?? 0) || 0;
          const list = a.type === 'price_repeat' && a.room ? cards.filter((c) => c.room === a.room) : Array.from({ length: page + 1 }, (_, i) => pageOf(cards, i)).flat();
          if (!list.length) {
            if (!(await noInstant(f))) return decide({ state: dec.next, event: { type: 'answer_result', ok: false }, draft, ctx });
            break;
          }
          teamBlock(list.map((c) => c.total), f);
          const best = a.type === 'compare' ? compareText(list, a.by, f) : null;
          if (best) {
            const [head, ...rest] = totalsText([], f).split('\n');
            push([head, best, ...rest.filter(Boolean), ...(dec.next === 'quoted' ? [fixed('book_next', L)] : [])].join('\n'), { payload: { prices: true } });
          } else push(totalsText(list, f), { payload: { prices: true } });
          answered = true;
          lastAction = best ? 'قورنت الغرف المعروضة' : 'أُعيد إجمالي السعر';
          break;
        }
        case 'cancel_offer': {
          // 6 Dec 2026 (Ahmed): one confirmation per booking of this number (copy.md §4.10) — the tap is wa-automation's
          const cands = ((claim.bookings ?? []) as Json[]).filter((b) => a.refs.includes(String(b.ref)))
            .map((b) => ({ ref: String(b.ref), branch: String(b.branch), status: String(b.status), check_in: String(b.check_in), check_out: String(b.check_out) }));
          for (const c of cancelConfirmations(cands, L, (slug, l) => branchLabel(deps.content, slug, l), (iso, l) => deps.longDate(iso, l))) {
            push(c.body, { kind: 'interactive', payload: { buttons: c.buttons, cancel_confirm: c.ref } });
          }
          cancelOffered = cands.length > 0;
          lastAction = 'سُئل الضيف عن تأكيد الإلغاء';
          break;
        }
        case 'cancel_foreign': {
          // 6 Dec 2026 (Ahmed): a reference not on this number → a request for the holders of «إلغاء الحجوزات» (never its
          // details); not found or the guest's own past booking → the team. The lab and «تجربة» only simulate it.
          const r = claim.turn.mode === 'test' ? { status: 'requested', created: false }
            : deps.adapter.cancelForeign && conv?.id ? await deps.adapter.cancelForeign(String(conv.id), a.ref) : { status: 'error' };
          if (r.status === 'requested' || r.status === 'already') {
            push(fixed(r.status === 'requested' ? 'cancel_requested' : 'cancel_already', L, { ref: a.ref }));
            if (r.status === 'requested' && 'request_id' in r && r.request_id) finish.cancel_request = { request_id: String(r.request_id), created: r.created === true };
            cancelOffered = true;
            lastAction = r.status === 'requested' ? 'طلب إلغاء لحجز ليس على رقم الضيف' : 'الحجز ملغى بالفعل';
            break;
          }
          return decide({ state: dec.next, event: { type: 'cancel_result', ok: false }, draft, ctx });
        }
        case 'booking_status': {
          const b = (claim.bookings as Json[]).find((x) => x.ref === a.ref);
          if (!b) return decide({ state: dec.next, event: { type: 'answer_result', ok: false }, draft, ctx });
          push(fixed('booking_status', L, { ref: b.ref, branch_name: branchLabel(deps.content, b.branch, L), check_in: deps.longDate(b.check_in, L), check_out: deps.longDate(b.check_out, L), status_text: statusText(b.status, L) }));
          lastAction = 'أُرسلت حالة الحجز';
          break;
        }
        case 'extend_handed': {
          // H11 (Ahmed, 24 Nov 2026): the extension's date noted, then the team in this chat; the staff alert names the date
          push(fixed('extend_handed', L, { date: stayDate(a.until, L) }), { handoff: true });
          extendUntil = a.until;
          lastAction = 'طلب تمديد بتاريخ';
          break;
        }
        case 'extend_details': {
          // 2 Jan 2027 (Ahmed): one question with everything the price of the extra nights needs, the branch's room types under it
          const rooms = (await deps.adapter.roomTypes(a.branch).catch(() => [])).filter((r) => r.bookable && !r.key.includes('accessible')).sort((x, y) => x.sort - y.sort);
          const title = (r: { name_ar: string; name_en: string }) => {
            const n = pick(L, r.name_ar, r.name_en);
            return ([...n].length > 24 ? n.replace(/ Suite\b/, '') : n).slice(0, 24);
          };
          push(fixed('extend_details', L), rooms.length ? { kind: 'interactive', payload: { buttons: rooms.slice(0, 10).map((r) => ({ id: `hubr:${r.key}`, title: title(r) })), list_button: fixed('extend_rooms_button', L) } } : {});
          answered = true;
          lastAction = 'سُئل عن الغرفة وتواريخ التمديد';
          break;
        }
        case 'extend_quote': {
          // 2 Jan 2027 (Ahmed): every extra night of the guest's room from the rate calendar and the inventory, room only. The team adds
          // the nights; a price that could not be read is never guessed — the date noted, then the team
          const row = (await deps.adapter.roomTypes(a.branch).catch(() => [])).find((r) => r.key === a.room) ?? null;
          const q = row ? await deps.adapter.quote({ branch: a.branch, room_type: a.room, check_in: a.from, check_out: a.until, adults: 1, children: 0, child_ages: null, extra_beds: 0, breakfast: 'without' })
            .catch((): AdapterResult => ({ kind: 'error', error: 'quote' })) : ({ kind: 'error', error: 'room' } as AdapterResult);
          const nights = nightsBetweenIso(a.from, a.until);
          const free = q.kind === 'quote' && !AVAIL_MISS.includes(String(q.reason));
          const gone = !free && q.kind !== 'error';
          const day = (iso: string) => confirmDateText(iso, L, claim.today);
          if (free) {
            const total = deps.sarText((q as { total: number }).total, baseOf(L) === 'ar' && !isExtra(L) ? 'ar' : 'en').replace(/\s*ريال\S*|SAR\s*/g, '').trim();
            const body = fixed('extend_quoted', L, { room: pick(L, row!.name_ar, row!.name_en), from: day(a.from), to: day(a.until), nights: nightsText(nights, L), total });
            push(L === 'ar' ? riyalWord(body, (n) => deps.sarText(n, 'ar')) : body, { handoff: true, payload: { prices: true } });
          } else push(gone ? fixed('extend_unavailable', L) : fixed('extend_handed', L, { date: stayDate(a.until, L) }), { handoff: true });
          extendUntil = a.until;
          extendNote = { extend_booking: a.ref ?? 'غير موجود', extend_room: row ? row.name_ar : a.room, extend_from: `${a.from}${a.assumed ? ' (لم يذكرها الضيف، فحُسبت من اليوم)' : ''}`, extend_nights: nights,
            extend_total: free ? deps.sarText((q as { total: number }).total, 'ar') : null, extend_state: free ? 'متاحة لكل الليالي' : gone ? 'غير متاحة لكل الليالي' : 'تعذّرت قراءة السعر' };
          answered = true;
          lastAction = free ? 'أُرسل سعر التمديد' : gone ? 'الغرفة غير متاحة لكل الليالي' : 'طلب تمديد بتاريخ';
          break;
        }
        case 'example_night': {
          // 2 Jan 2027 (Ahmed): a period with no date — one night as an example; nothing open that night → the same weekday of the next weeks
          const shown = { ...a.fields, nights: 1 } as Record<string, unknown>;
          let night = a.night;
          let p: { lines: string[]; totals: number[] } = { lines: [], totals: [] };
          for (let w = 0; w < 3 && !p.lines.length; w++) {
            night = addDaysIso(a.night, w * 7);
            p = await priceLines({ ...shown, check_in: night, check_out: addDaysIso(night, 1) }, shown.room_type && shown.room_type !== 'any' ? String(shown.room_type) : null, false);
          }
          if (!p.lines.length) return await execute({ ...dec, actions: [{ type: 'price_from', branch: String(a.fields.branch), lines: false }] }) === null ? null : dec;
          teamBlock(p.totals, a.fields);
          push([fixed('example_head', L, { day_date: confirmDateText(night, L, claim.today) }), ...p.lines, '', fixed('example_next', L)].join('\n'), { payload: { prices: true } });
          answered = true;
          lastAction = 'أُرسلت أسعار ليلة كمثال وسؤال المواعيد';
          break;
        }
        case 'arrival_noted': {
          // 2 Jan 2027 (Ahmed): the thanks; before the check-in time, the check-in line with it — the time in the thread for reception
          const at = ev.type === 'guest' ? ev.flags?.arrival_at ?? null : null;
          const [h, mi] = String(deps.content.policy_times?.check_in ?? '16:00').split(':').map(Number);
          const early = !!at && at.minutes >= 5 * 60 && at.minutes < h * 60 + (mi || 0);
          const line = pick(L, deps.content.check_in_line?.ar ?? '', deps.content.check_in_line?.en ?? '') as string;
          const time = L === 'ms' ? `${((h + 11) % 12) + 1}:${String(mi || 0).padStart(2, '0')} petang` : L === 'id' ? `${String(h).padStart(2, '0')}.${String(mi || 0).padStart(2, '0')}` : line.replace(/^.*?(?:الساعة|from)\s+/, '');
          push([fixed('arrival_noted', L), ...(early && time ? [fixed('arrival_check_in', L, { time })] : [])].join('\n'));
          note = at ? `أبلغنا الضيف بموعد وصوله: ${at.text}${u?.check_in ? ` (${u.check_in})` : ''}` : 'أبلغنا الضيف أنه في الطريق إلينا';
          answered = true;
          lastAction = 'أبلغ الضيف بموعد وصوله';
          break;
        }
        case 'internal_note':
          note = note ? `${note}\n${a.text}` : a.text;
          break;
        case 'photos': {
          // H11 (Ahmed, 24 Nov 2026 — 9 conversations): the room type's published photo as a card with its page link; the
          // packages' page; never a hand-off for a photo request alone
          const site = L === 'ar' ? 'https://armadaresidence.com' : 'https://armadaresidence.com/en';
          // S14: a type only the other branch has → that branch's photo and page
          const sites = a.room ? ctx.room_sites?.[a.room]?.exists ?? [] : [];
          const branch = sites.length === 1 ? sites[0] : String(unit.branch ?? 'airport-road');
          // 24 Dec 2026 (Ahmed): once the packages' offer ended its page lists nothing — the photos come from the team
          if (a.packages && !packagesRunning(await offersP, unit.branch, claim.today)) return decide({ state: dec.next, event: { type: 'answer_result', ok: false }, draft, ctx });
          if (a.packages) {
            push(fixed('photos_packages', L, { url: `${site}/celebrations/` }));
            lastAction = 'أُرسل رابط صور الباقات';
            break;
          }
          // 29 Dec 2026 (6b9455e0 «صور إضافية»): the page of the room already sent — the branch's page; that too — the team
          const sentUrl = (x: string) => ((claim.history ?? []) as Json[]).some((h) => h.author === 'us' && String(h.body ?? '').split(/\s+/).includes(x));
          const more = !!a.room && sentUrl(`${site}/${branch}/${a.room}/`);
          if ((!a.room || more) && sentUrl(`${site}/${branch}/`)) return decide({ state: dec.next, event: { type: 'answer_result', ok: false }, draft, ctx });
          if (!a.room || more) {
            push(fixed('photos_which', L, { url: `${site}/${branch}/` }));
            lastAction = 'أُرسل رابط صور الفرع';
            break;
          }
          const row = (await deps.adapter.roomTypes(branch).catch(() => [])).find((r) => r.key === a.room);
          const room = row ? pick(L, row.name_ar, row.name_en) : a.room;
          const url = `${site}/${branch}/${a.room}/`;
          const img = (await covers())[`${branch}/${a.room}`];
          if (img) {
            push(fixed('photos_room', L, { room, branch_name: branchLabel(deps.content, branch, L), url }),
              { kind: 'interactive', payload: { buttons: quickReplies(unit.kind, L).filter((b) => b.id === 'hubq:book'), room_card: a.room, header_image: img } });
          } else push(fixed('photos_room_link', L, { room, url }));
          lastAction = 'أُرسلت صورة نوع الغرفة';
          break;
        }
        case 'price_from': {
          // «السعر أولًا» (Ahmed, 27 Nov 2026): one line per room type shown on the site with its lowest open rate of the next
          // 30 nights — the code writes every number (the guard keeps refusing «يبدأ من» from the model) — then the dates
          // question with its four quick replies (a WhatsApp list); no rate at all → the dates question alone
          // Ahmed, 16 Dec 2026: an ad conversation's first dates question has no «يبدأ من» lines (machine.ts adDatesFirst)
          const withLines = a.lines !== false;
          // 29 Dec 2026: a type named → its line alone (not shown there → the whole list)
          const allTypes = withLines ? await deps.adapter.roomTypes(a.branch).catch(() => []) : [];
          const want = a.only ? ([] as string[]).concat(a.only) : [];
          const types = allTypes.some((rt) => want.includes(rt.key)) ? allTypes.filter((rt) => want.includes(rt.key)) : allTypes;
          const froms = withLines && deps.adapter.fromPrices ? await deps.adapter.fromPrices(a.branch, 30).catch(() => []) : [];
          const lines = types.map((rt) => {
            const p = froms.find((f) => f.key === rt.key);
            return p ? fixed('price_from_line', L, { room: pick(L, rt.name_ar, rt.name_en), price: deps.sarText(p.price, L) }) : null;
          }).filter((x): x is string => !!x);
          const ex = (COPY.price_from_ask.extra as Record<string, string[]>)[L];
          const choices = (['tonight', 'tomorrow', 'weekend', 'other'] as const).map((k, i) => ({ id: `hubt:${k}`, title: ex[i] }));
          const ask = fixed('price_from_ask', L);
          const body = lines.length ? [fixed('price_from_head', L, { branch_name: branchLabel(deps.content, a.branch, L) }), ...lines, '', ask].join('\n') : ask;
          push(body, { kind: 'interactive', payload: { buttons: choices, list_button: ex[4], price_from: true } });
          answered = true;
          lastAction = lines.length ? 'أُرسلت أسعار «يبدأ من» وسؤال المواعيد' : 'سؤال المواعيد';
          break;
        }
        case 'dates_question': {
          // H9 fix 3: ONE short question showing the resolved candidate(s) (copy.md §2); a confirm with «نعم» / «تواريخ أخرى»
          const c0 = a.candidates[0] ? stayDate(a.candidates[0], L) : '';
          const c1 = a.candidates[1] ? stayDate(a.candidates[1], L) : '';
          if (a.status === 'confirm' && a.pending?.check_in) {
            // 30 Nov 2026: the stay written out with its weekdays and the number of nights; «الليلة» after midnight asked
            const nightsT = a.pending.check_out ? nightsText(nightsBetweenIso(a.pending.check_in, a.pending.check_out), L) : '';
            // 1 Dec 2026 (Ahmed): the confirmation's dates without the Hijri date (unless the guest wrote one) and without the
            // year (unless it is not this year); after midnight «هل وصولك الآن، أم مساء اليوم {weekday_date}؟»
            const cDate = (iso: string) => confirmDateText(iso, L, claim.today, !!a.hijri);
            const body = a.why === 'night'
              ? fixed('dates_night', L, { weekday_date: confirmDateText(claim.today, L, claim.today) })
              : a.pending.check_out
              ? fixed('dates_confirm', L, { check_in: cDate(a.pending.check_in), check_out: cDate(a.pending.check_out), nights_text: nightsT })
              : (a.why === 'weekday_mismatch' || a.why === 'calendar') && c1 ? fixed('dates_which', L, { date_a: c0, date_b: c1 })
              : fixed('dates_confirm_arrival', L, { check_in: stayDate(a.pending.check_in, L) });
            const titles = (COPY.dates_confirm.buttons as Record<string, string[]>)[L];
            const nightT = (COPY.dates_night.buttons as Record<string, string[]>)[L];
            if (a.why === 'night') push(body, { kind: 'interactive', payload: { buttons: [{ id: 'hubn:now', title: nightT[0] }, { id: 'hubn:evening', title: nightT[1] }] } });
            else if (a.pairs?.length === 2) {
              // 1 Jan 2027 (Ahmed): «الاثنين 10/1» when the 10th is a Sunday — both days offered, the one written first
              const day = (k: number) => (a.pairs![0].check_in !== a.pairs![1].check_in ? a.pairs![k].check_in : a.pairs![k].check_out!);
              const title = (iso: string) => (isExtra(L) ? confirmDateText(iso, L, claim.today, false).replace(/^[^,]*, /, '') : confirmDateText(iso, L, claim.today, false)).slice(0, 20);
              push(fixed('dates_which', L, { date_a: cDate(day(0)), date_b: cDate(day(1)) }), { kind: 'interactive', payload: { buttons: [0, 1].map((k) => ({
                id: `hubd:pick:${a.pairs![k].check_in}${a.pairs![k].check_out ? `:${a.pairs![k].check_out}` : ''}`, title: title(day(k)) })) } });
            }
            else if (a.why === 'dm_order' && c1) {
              // the review of 7 Dec 2026: the day and month read both ways — the two arrival dates as buttons (≤ 20 characters)
              const short = (iso: string) => (isExtra(L) ? confirmDateText(iso, L, claim.today, false).replace(/^[^,]*, /, '') : confirmDateText(iso, L, claim.today, false)).slice(0, 20);
              push(fixed('dates_which', L, { date_a: confirmDateText(a.candidates[0], L, claim.today, false), date_b: confirmDateText(a.candidates[1], L, claim.today, false) }),
                { kind: 'interactive', payload: { buttons: [{ id: `hubd:pick:${a.candidates[0]}`, title: short(a.candidates[0]) }, { id: `hubd:pick:${a.candidates[1]}`, title: short(a.candidates[1]) }] } });
            }
            else if ((a.why === 'weekday_mismatch' || a.why === 'calendar') && c1 && !a.pending.check_out) push(body);
            else {
              // 29 Dec 2026 (0ac83021 «٢» while the confirmation waits): the same question again takes in what the guest just wrote
              const fx = fieldsOf(dec);
              const asked = a.pending.check_out && Number(fx.adults ?? 0) > 0 && ((claim.history ?? []) as Json[]).filter((h) => h.author === 'us').slice(-3).some((h) => String(h.body ?? '').includes(body));
              const again = asked ? `${fixed('typed_details', L, { branch_name: branchName(deps.content, String(fx.branch ?? unit.branch), L), check_in: cDate(a.pending.check_in), check_out: cDate(a.pending.check_out!), nights_text: nightsT,
                guests_text: guestsText(Number(fx.adults), Number(fx.children ?? 0), L), room: '' })} ${confirmAsk(L)}` : body;
              push(again, { kind: 'interactive', payload: { buttons: [{ id: 'hubd:yes', title: titles[0] }, { id: 'hubd:other', title: titles[1] }] } });
            }
          } else if (a.status === 'past' && c0) push(fixed('dates_past', L, { date: c0 }));
          else if (a.status === 'order' && c0) push(fixed('dates_order', L, { check_in: c0 }));
          else if (a.why === 'week' && c0) push(fixed('dates_week', L, { date: c0 }));
          else push(fixed('dates_unclear', L, { example: exampleDates(claim.today, L).example }));
          lastAction = 'سؤال لتأكيد التواريخ';
          break;
        }
        case 'answer': {
          // 26 Dec 2026 (Ahmed): never «نعم، يتوفر…» right before «لا يتوفر … في هذه التواريخ» — the questions about the type itself
          // are answered by that line; the other questions of the message (the parking …) keep their answer
          const gone = !!a.mixed && a.topics.some((k) => ROOM_GONE_TOPICS.has(k)) && dec.actions.some((x) => x.type === 'quote' && !x.lite) && (await roomGone(fieldsOf(dec)));
          const topics = gone ? a.topics.filter((k) => !ROOM_GONE_TOPICS.has(k)) : a.topics;
          if (gone && !topics.length && !a.intents.includes('offer_question')) break;
          // 26 Dec 2026 (Ahmed's item 9): a branch in another city → «فروعنا حاليًا في الطائف…» (k-branches-taif-only) alone
          const elsewhere = branchElsewhere(read);
          const said = extra ? `${read.join(' ')} ${texts.join(' ')}` : texts.join(' ');
          let k = await deps.knowledge(unit.key, elsewhere ? ['branch_info', ...topics.filter((x) => x !== 'branch_info')] : topics.length ? topics : [], L, a.branch && a.branch !== 'both' ? a.branch : unit.branch ?? null, elsewhere ? `${said} فروعنا الطائف Taif` : said).catch(() => ({ cards: [], faq: [] }));
          const taif = elsewhere ? ((k?.cards ?? []) as Json[]).filter((c) => c.key === 'k-branches-taif-only').map((c) => ({ ...c, branch: 'both' })) : [];
          if (taif.length) k = { ...k, cards: taif, faq: [] };
          // S1 (25 Nov 2026): «السوشيال» with no branch known — an answer whose facts differ by branch asks «في أي فرع تقصد…؟»
          // first, with the two branches as quick replies; the question waits on the conversation (topics and intents only)
          // S2: a card of both branches that names the guest's own word answers for both (no branch question)
          const shared = taif.length ? k : unit.kind === 'brand' && !unit.branch && !(a.branch === 'airport-road' || a.branch === 'shafa-road') ? sharedAnswer(k, read.join(' ')) : null;
          // a wish to become partners is answered from every groups card (the sales team's contacts among them), whatever its words
          if (shared && !partnershipTurn) k = shared;
          if (!shared && unit.kind === 'brand' && !unit.branch && !(a.branch === 'airport-road' || a.branch === 'shafa-road') && !a.mixed && (branchDepends(k) || topics.includes('classification'))) {
            push(fixed('social_which_branch', L), { kind: 'interactive', payload: { buttons: branchButtons(deps.content, L) } });
            finish.branch_pending = { topics: topics.slice(0, 8), intents: a.intents.slice(0, 6) };
            answered = true;
            lastAction = 'سؤال عن الفرع';
            break;
          }
          const wantOffers = a.intents.includes('offer_question') || topics.includes('offers');
          // 24 Dec 2026 (Ahmed): the offer ended and the package the guest names has no regular price in «أسعار الخدمات» — the
          // team, never a price of the ended offer and never an invented one
          // 26 Dec 2026 (Ahmed): the prices of the occasion's date — the packages go on after the offer's last day
          const occasion = wantOffers ? occasionOf(claim, u, read) : null;
          const pkDay = wantOffers ? packagesDay(await offersP, unit.branch, claim.today, occasion) : claim.today;
          if (wantOffers && !a.mixed && packageUnpriced(await offersP, unit.branch, pkDay, `${u?.package ?? ''} ${read.join(' ')}`)) {
            return decide({ state: dec.next, event: { type: 'answer_result', ok: false }, draft, ctx });
          }
          let offers = wantOffers ? offersFor(await offersP, unit.branch, baseOf(L), claim.today, occasion) : null;
          // H10 (83b51d0b): a discount question — the individuals' offers that apply, else «السعر المعروض هو السعر الحالي
          // لهذه التواريخ»; never an invented discount, never «لا يوجد خصم»
          if (a.discount) {
            // H11b (the lab — h10-20): the celebration packages are no discount on the stay
            offers = (offers ?? []).filter((o) => o.category === 'individuals' && !o.packages);
            if (!offers.length) {
              push(fixed('no_discount', L));
              answered = true;
              lastAction = 'أُجيب عن سؤال الخصم';
              break;
            }
          }
          const venue = unit.kind === 'dining' && unit.venue ? { name: pick(L, unit.venue.name_ar, unit.venue.name_en), menu_url: unit.venue.menu ?? null } : null;
          // 6 Dec 2026 (Ahmed — item 4): a breakfast question, from a hotel guest or a visitor, is answered from the dashboard
          // Settings (adult price, child tiers) — the same prices for both; the fact is written by the code, never typed
          {
            const bf = await stayBreakfast(fieldsOf(dec));
            if (bf && (topics.includes('breakfast') || BREAKFAST_WORDS.test(read.join(' ')))) {
              k = { ...(breakfastDay(fieldsOf(dec)) ? undatedBreakfast(k) : k), cards: [{ id: 'fee:breakfast', key: 'fee-breakfast', branch: null, title: L === 'ar' ? 'أسعار الإفطار' : 'Breakfast prices', text: breakfastLine('bf_fact', bf, L, deps.sarText) }, ...(k.cards ?? [])] };
            }
          }
          const payload: Payload = buildPayload(k, { offers, venue, first_name: claim.guest?.first_name ?? null, cancellation: pick(L, deps.content.cancellation_line.ar, deps.content.cancellation_line.en) });
          if (partnershipTurn) payload.partnership = true;
          // a mixed message (H6 gaps): the hand-off after this answer happens whatever the answer gives; a question it could
          // not answer from a source is a real gap («لم أعرف الإجابة»), a refused or failed reply is simply left out. During
          // the booking conversation (H6 pass 5) the same reply asks for what is missing (ASK_FOR) and the ask is skipped
          if (a.mixed) {
            const nextAsk = dec.actions[dec.actions.indexOf(a) + 1];
            const askFor = nextAsk?.type === 'ask' ? askSlots(dec, nextAsk.slots) : undefined;
            if (!hasSource(payload)) {
              if (!a.nogap) gap();
              break;
            }
            // the guest's own stay details (H8; H9 fix 3: also without ASK_FOR) so a repeated date or count is never refused
            const known = { ...((stayKnown(dec) ?? payload.quote ?? {}) as Record<string, unknown>), ...((await quotedFacts(dec)) ?? {}), ...((await freeFacts(dec)) ?? {}) };
            const c = await compose({ ...payload, quote: Object.keys(known).length ? known as never : null }, 'answer', askFor);
            if (askFor && c !== 'credit' && c !== 'guard' && c !== 'error' && c.reply) skipAsk = true;
            if (c === 'credit') return null;
            if (c === 'guard' || c === 'error') break;
            if (!c.reply) {
              if (!a.nogap) gap();
              break;
            }
            push(c.reply, { source_card_ids: cardIds(payload, c.used_card_ids), used: c.used_card_ids, composed: askFor ? 'ask' : 'answer' });
            answered = true;
            lastAction = 'أُجيب عن سؤال';
            packageQuestion(offers);
            if (c.unanswered.length && !a.nogap) gap();
            break;
          }
          if (!hasSource(payload)) return decide({ state: dec.next, event: { type: 'answer_result', ok: false }, draft, ctx });
          // H10 (lab, 18 Nov 2026 — q028): the guest's own counts and children's ages may be repeated in the answer («لطفليك
          // بعمر 4 و9…») — handed over as what the guest gave, never as a price
          // 26 Dec 2026: the occasion's day the guest gave, in our own words («السبت 20 مارس 2027…») — repeating it is no invented number
          const gave = guestGave(u);
          const qf = await quotedFacts(dec);
          const ff = await freeFacts(dec);
          const totals = qf || ff ? { ...(qf ?? {}), ...(ff ?? {}) } : null;
          const composed = await compose({ ...payload, quote: payload.quote ?? (occasion && payload.offers?.length ? { ...(gave ?? {}), ...(totals ?? {}), occasion_date_given: stayDate(occasion, L) } : totals ? { ...(gave ?? {}), ...totals } : gave) });
          if (composed === 'credit') return null;
          if (composed === 'guard') return decide({ state: dec.next, event: { type: 'guard_failed' }, draft, ctx });
          if (composed === 'error' || !composed.reply) return decide({ state: dec.next, event: { type: 'answer_result', ok: false }, draft, ctx });
          push(composed.reply, { source_card_ids: cardIds(payload, composed.used_card_ids), used: composed.used_card_ids, composed: 'answer' });
          answered = true;
          lastAction = 'أُجيب عن سؤال';
          packageQuestion(offers);
          if (composed.unanswered.length) {
            // the answer goes; the part it could not answer goes to the team and into «لم أعرف الإجابة»
            return decide({ state: dec.next, event: { type: 'answer_result', ok: true, partial: true }, draft, ctx });
          }
          break;
        }
        case 'chat': {
          if (a.mode === 'problem_ack') {
            // H7: a problem photo — one short sentence written by the model (sorry, the team has the photo), never a
            // diagnosis or a time; the fixed line of copy.md when the model cannot be used; the hand-off notice follows
            const c = await compose(emptyPayload(), 'problem_ack');
            if (c === 'credit') return null;
            push(c === 'guard' || c === 'error' || !c.reply ? fixed('problem_ack', L) : stripOpening(c.reply, L) || fixed('problem_ack', L));
            ackDone = true;
            lastAction = 'أُرسل إقرار بصورة المشكلة';
            break;
          }
          // small talk, a clarifying question or the redirect — written by the model with no fact (Ahmed, 15 Nov 2026);
          // the fixed line of copy.md only when the model cannot be used or its reply is refused
          const c = await compose(emptyPayload(), a.mode);
          if (c === 'credit') return null;
          const fallback = a.mode === 'redirect' ? fixed('out_of_scope', L) : a.mode === 'clarify' ? fixed('how_help', L)
            : (u?.intents ?? []).includes('thanks_or_closing') ? fixed('thanks', L) : fixed('how_help', L);
          const body = c === 'guard' || c === 'error' || !c.reply ? fallback : stripOpening(c.reply, L) || fallback;
          if (a.buttons === 'quick') push(body, { kind: 'interactive', payload: { buttons: quickReplies(unit.kind, L) } });
          else push(body);
          lastAction = a.mode === 'redirect' ? 'أُرسل رد خارج الخدمات' : a.mode === 'clarify' ? 'سؤال توضيحي' : 'رد على المحادثة';
          break;
        }
        case 'package_ask': {
          // «باقات بسعر خاص» (18 Nov 2026): the lead, then only the missing questions, in ONE fixed message (copy.md §5)
          // «الذهبية» / «ذهبية» → «الباقة الذهبية»; «باقة …» / «الباقة …» and an English name as the guest wrote them
          const named = a.package ? packageLabel(a.package, pkRows, L) : '';
          const parts = [named ? fixed('package_ask_lead', L, { package: named }) : fixed('package_ask_lead_any', L)];
          // 19 Nov 2026 (Ahmed): the branch of the number by default — named in the date question (else the room-booking
          // question), then one line inviting the other branch
          const bd = a.branch_default === 'airport-road' || a.branch_default === 'shafa-road' ? a.branch_default : null;
          const bName = bd ? branchLabel(deps.content, bd, L) : '';
          const withBranch = bd ? (a.missing.includes('date') ? 'date' : a.missing.includes('booking') ? 'booking' : null) : null;
          for (const m of a.missing) {
            if (m === 'branch') parts.push(fixed('package_ask_branch', L));
            else if (m === 'date') parts.push(withBranch === 'date' ? fixed('package_ask_date_branch', L, { branch_name: bName }) : fixed('package_ask_date', L));
            else parts.push(withBranch === 'booking' ? fixed('package_ask_booking_branch', L, { branch_name: bName }) : fixed('package_ask_booking', L));
          }
          if (bd && withBranch) parts.push(fixed('package_ask_other_branch', L, { other_branch: branchLabel(deps.content, bd === 'airport-road' ? 'shafa-road' : 'airport-road', L) }));
          push(parts.join(' '));
          lastAction = 'سؤال عن تفاصيل طلب الباقة';
          break;
        }
        case 'ask': {
          // the booking conversation before H8 (copy.md §4.0): the model asks for the dates and the guests
          if (skipAsk) {
            skipAsk = false;
            lastAction = 'سؤال عن تفاصيل الإقامة';
            break;
          }
          // 26 Dec 2026 (Ahmed): the guest's name (and the mobile number on Instagram / Messenger) only once a room is chosen that
          // can take this stay — quoted in this same reply and not among its rooms, it is no chosen room: the cards (or the other
          // branch, the other dates) are the next step, never «ما الاسم الكامل…»
          if (a.slots.length === 1 && (a.slots[0] === 'guest_name' || a.slots[0] === 'phone') && (dec.draft_patch?.kind ?? draft?.kind) === 'stay'
            && dec.actions.some((x) => x.type === 'quote') && !draftQuote?.cards.some((c) => c.room === fieldsOf(dec).room_type)) break;
          // the review of 7 Dec 2026: the same question asked once more, in other words (copy.md §4.12) — never the same text
          if (a.again) {
            const k = a.slots.includes('child_ages') ? 'ask_again_ages' : a.slots.includes('breakfast') ? 'ask_again_breakfast'
              // 29 Dec 2026 (b728d7b8 «ليلة وحدة بس»): the nights known — the arrival alone, never the departure
              : a.slots.includes('dates') ? (Number(fieldsOf(dec).nights ?? 0) > 0 ? 'ask_again_arrival' : 'ask_again_dates') : a.slots.includes('departure') ? 'ask_again_departure'
              : a.slots.includes('adults') ? 'ask_again_adults' : a.slots.includes('branch') ? 'ask_again_branch' : 'ask_again_name';
            // 26 Dec 2026 (Ahmed): on Instagram / Messenger the quick replies vanish once the guest writes — the line that points to
            // them carries the same options again; WhatsApp keeps the buttons of the message itself
            let options: Record<string, unknown> | null = null;
            if (k === 'ask_again_breakfast' && unit.kind === 'brand') {
              const f0 = fieldsOf(dec);
              const synced = await syncPlans(f0);
              const pl = await stayPlans(f0);
              const mode = planMode(pl);
              if (mode !== 'legacy' && !samePlanFields(synced, f0)) dec.draft_patch = { kind: 'stay', fields: { ...(dec.draft_patch?.fields ?? f0), ...synced } };
              options = mode === 'plans' ? planChoices(offered(pl), L) : mode === 'legacy' ? { buttons: breakfastButtons(L) } : null;
            }
            const eg = exampleDates(claim.today, L);
            // 1 Jan 2027 (Ahmed): the buttons stand right under this line — «أحد الأزرار أدناه», never «في الرسالة السابقة»
            push(fixed(options ? 'ask_again_buttons' : k, L, { example_from: eg.example_from, example_to: eg.example_to }), options ? { kind: 'interactive', payload: options } : {});
            lastAction = 'سؤال بصيغة أخرى';
            break;
          }
          // 13 Dec 2026 (seasonal meals, session 2): the event meal offered once, after the meal choice — its name, night,
          // description and price for the whole party (copy.md §4.13), with «أضف المناسبة» / «لا، شكرًا»
          if (a.slots.length === 1 && a.slots[0] === 'meal_event') {
            const f0 = await syncEvents(fieldsOf(dec));
            dec.draft_patch = { kind: 'stay', fields: { ...(dec.draft_patch?.fields ?? {}), ...f0 } };
            const evs = Array.isArray(f0._events) ? (f0._events as Json[]) : [];
            const e = evs[0];
            if (!e) {
              dec.draft_patch = { kind: 'stay', fields: { ...f0, meal_event: null } };
              push(fixed('how_help', L));
              lastAction = 'لا توجد مناسبة متاحة';
              break;
            }
            const kids = Number(f0.children ?? 0);
            const adultsOnly = kids > 0 && (e.needs_ages === true || e.total === null || e.total === undefined);
            const desc = String((L === 'ar' ? e.dar : e.den) ?? '').trim();
            // the description exactly as typed, on its own line; without one that line is removed (no blank line)
            const body = fixed(adultsOnly ? 'event_offer_adults' : 'event_offer', L, {
              event: pick(L, e.ar, e.en), event_night: stayDate(String(e.date), L),
              event_desc: desc,
              amount: deps.sarText(Number(adultsOnly ? e.adults_total : e.total), L),
            }).split('\n').filter((line) => line.trim() !== '').join('\n');
            push(body, { kind: 'interactive', payload: { buttons: [{ id: `hube:add:${e.id}`, title: fixed('event_add_button', L) }, { id: 'hube:no', title: fixed('event_no_button', L) }] } });
            lastAction = 'عرض وجبة المناسبة';
            break;
          }
          // the price flow (Ahmed, 6 Dec 2026): breakfast and the children's ages are asked by code, with the breakfast prices
          // from the dashboard Settings — breakfast with its two buttons (never a model-written question asked again)
          if (a.slots.length === 1 && (a.slots[0] === 'breakfast' || a.slots[0] === 'child_ages')) {
            // 7 Dec 2026 (meal plans): when the form offers more than breakfast for this stay, the plans with their price per
            // night and «بدون وجبات» (buttons up to three, a list above); the children's ages for the plan's meals; no plan at
            // all → the stay without meals. Breakfast alone offered → the approved flow below, exactly
            {
              const f0 = fieldsOf(dec);
              const synced = await syncPlans(f0);
              const pl = await stayPlans(f0);
              const mode = planMode(pl);
              if (mode !== 'legacy' && !samePlanFields(synced, f0)) dec.draft_patch = { kind: 'stay', fields: { ...(dec.draft_patch?.fields ?? f0), ...synced } };
              if (mode === 'none' && a.slots[0] === 'breakfast') {
                push(fixed('meals_none', L));
                lastAction = 'لا تتوفر خطط وجبات';
                break;
              }
              if (mode === 'plans' && a.slots[0] === 'breakfast') {
                const m = plansMessage('meals_ask', pl!, synced);
                push(m.body, { kind: 'interactive', payload: m.payload });
                lastAction = 'سؤال عن خطة الوجبات';
                break;
              }
              if (a.slots[0] === 'child_ages' && plansFlow(synced)) {
                push(fixed('meals_ages', L));
                lastAction = 'سؤال عن أعمار الأطفال';
                break;
              }
            }
            const bf = await stayBreakfast(fieldsOf(dec));
            const isBf = a.slots[0] === 'breakfast';
            const body = bf ? breakfastLine(isBf ? 'bf_ask' : 'bf_ages', bf, L, deps.sarText) : fixed(isBf ? 'ask_breakfast' : 'ask_child_ages', L);
            push(body, isBf ? { kind: 'interactive', payload: { buttons: breakfastButtons(L) } } : {});
            lastAction = isBf ? 'سؤال عن الإفطار' : 'سؤال عن أعمار الأطفال';
            break;
          }
          // S1: the mobile number on Instagram / Messenger — a fixed question (copy.md §4.6), again when it could not be read
          if (a.slots.length === 1 && a.slots[0] === 'phone') {
            push(fixed(texts.join(' ').replace(/\D/g, '').length >= 7 ? 'phone_unclear' : 'ask_phone', L));
            lastAction = 'سؤال عن رقم الجوال';
            break;
          }
          // 29 Dec 2026 (6be43f3c «وأي الغرف الثلاث تختار؟» after «احجز», 8a7e3ed8 the price said twice): the name is asked with the approved
          // line — everything else of the stay is already known
          if (a.slots.length === 1 && a.slots[0] === 'guest_name' && (dec.draft_patch?.kind ?? draft?.kind) === 'stay') {
            push(fixed('ask_guest_name', L));
            lastAction = 'سؤال عن اسم الحجز';
            break;
          }
          const c = await compose({ ...emptyPayload(), quote: stayKnown(dec) }, 'ask', askSlots(dec, a.slots));
          if (c === 'credit') return null;
          const f1 = fieldsOf(dec);
          const nightsKnown = Number(f1.nights ?? 0) > 0 && !f1.check_in;
          // the fallback names what this request needs (a group's rooms and name, the hall's event — 15 Nov 2026)
          const fb = a.slots.some((k) => ['event_date', 'attendees', 'layout', 'coffee_break'].includes(k)) ? 'hall_ask'
            : a.slots.some((k) => ['rooms', 'organisation'].includes(k)) ? 'group_ask'
            // H8 (copy.md §4.3): the booking's later questions
            : a.slots.includes('change') ? 'ask_change' : a.slots[0] === 'guest_name' && a.slots.length === 1 ? 'ask_guest_name'
            : a.slots[0] === 'breakfast' ? 'ask_breakfast' : a.slots[0] === 'child_ages' ? 'ask_child_ages'
            // H9 fix 3: the arrival known — only the departure or the nights
            : a.slots.length === 1 && a.slots[0] === 'departure' ? 'ask_departure'
            // 29 Dec 2026 (Ahmed — 319d4a27, 64c48399): a date or a count already given is never asked again by the fallback either
            : a.slots.length === 1 && a.slots[0] === 'adults' ? 'ask_again_adults'
            // 30 Dec 2026 (b728d7b8 «بكم الغرفة ليلة وحدة»): the nights known — the arrival alone
            : a.slots.length === 1 && a.slots[0] === 'dates' ? (nightsKnown ? 'ask_again_arrival' : 'ask_dates_free')
            : a.slots.includes('dates') && nightsKnown ? `ask_again_arrival${a.slots.includes('adults') ? '+ask_again_adults' : ''}`
            : a.slots.includes('departure') && a.slots.includes('adults') ? 'ask_departure+ask_again_adults' : 'booking_ask';
          const fbText = fb.split('+').map((k) => fixed(k, L, k === 'ask_departure' ? { check_in: typeof f1.check_in === 'string' ? stayDate(f1.check_in, L) : '' }
            : k === 'ask_again_arrival' ? { example_from: exampleDates(claim.today, L).example_from } : {})).join(' ');
          push(c === 'guard' || c === 'error' || !c.reply ? fbText : stripOpening(c.reply, L) || fbText);
          lastAction = 'سؤال عن تفاصيل الإقامة';
          break;
        }
        case 'quote': {
          if (!a.lite) {
            // H8: the stay quoted for every type that can take it (copy.md §3); the engine cannot quote → the website's booking
            // link with «التحدث مع موظف» (copy.md §4.0, the fallback only)
            let f = fieldsOf(dec);
            // H11 (Ahmed, 24 Nov 2026): a type switched off in «الغرف» is never offered — switched off is not full. The guest
            // who names one hears it is not available at this branch now; the same type at the other branch when it is on
            // there (asked first), else the team
            {
              const named = f.room_type && f.room_type !== 'any' ? String(f.room_type) : null;
              const here = String(f.branch ?? unit.branch);
              if (named && (here === 'airport-road' || here === 'shafa-road')) {
                const all = await deps.adapter.roomTypes(here).catch(() => []);
                const row = all.find((r) => r.key === named);
                if (!row || !row.bookable) {
                  const other = here === 'airport-road' ? 'shafa-road' : 'airport-road';
                  const there = (await deps.adapter.roomTypes(other).catch(() => [])).find((r) => r.key === named && r.bookable);
                  const nm = (x: { name_ar: string; name_en: string } | undefined) => (x ? pick(L, x.name_ar, x.name_en) : named);
                  t2('T50');
                  const offLine = there && unit.kind !== 'dining' ? fixed('room_off_other', L, { room: nm(row ?? there), branch_name: branchLabel(deps.content, here, L), other_branch: branchLabel(deps.content, other, L) }) : null;
                  // 26 Dec 2026: said in one of our last three messages and the guest goes on without taking it — the rooms available
                  // here, never the same line again (it would be dropped as a repeat)
                  const told = !!offLine && ((claim.history ?? []) as Json[]).filter((h) => h.author === 'us').slice(-3).some((h) => String(h.body ?? '').includes(offLine));
                  if (told) {
                    f = { ...f, room_type: 'any' };
                    dec.draft_patch = { kind: 'stay', fields: f };
                  } else if (offLine) {
                    push(offLine);
                    // 26 Dec 2026: the type is remembered for «نعم» (_offer_room) — it is no chosen room of this branch, so what the
                    // guest writes next («بدون إفطار») goes on with the rooms that are available here
                    dec.draft_patch = { kind: 'stay', fields: { ...f, room_type: 'any', _offer_branch: other, _offer_room: named } };
                    overrideNext = 'collecting';
                    noCardsLink = true;
                    lastAction = 'النوع غير متاح للحجز في هذا الفرع — عُرض الفرع الآخر';
                    break;
                  } else {
                    push(fixed('room_off_here', L, { room: nm(row), branch_name: branchLabel(deps.content, here, L) }));
                    doHandoff({ type: 'handoff', reason: 'room_off', notice: 'handoff', note: { intent: 'stay_booking', slots: publicFields(f), stopped: 'collecting' } });
                    noQuote = true;
                    noQuoteReason = 'room_off';
                    lastAction = 'النوع غير متاح للحجز في الفرعين';
                    break;
                  }
                }
              }
            }
            // 7 Dec 2026 (meal plans): the plans of this stay first — a plan no longer offered dropped, the plans shown kept
            {
              const synced = await syncPlans(f);
              if (!samePlanFields(synced, f)) dec.draft_patch = { kind: 'stay', fields: { ...(dec.draft_patch?.fields ?? f), ...synced } };
            }
            let cards = await quoteCards(fieldsOf(dec), a.exclude ?? []);
            // 16 Dec 2026 (Ahmed — multi-room booking, same type): a party no single type takes → N rooms of one type, the fewest
            // rooms that take it (≤ hub_group_min_rooms − 1), while «حجز أكثر من غرفة في المحادثة» is on and no type takes it with its
            // extra bed; otherwise today's path
            if (!cards.length && ctx.multi_room && roomsOf(fieldsOf(dec)) === 1 && ctx.skills.includes('room_booking')) {
              const fx = fieldsOf(dec);
              const ad = partySize(fx);
              const all = (await deps.adapter.roomTypes(String(fx.branch ?? unit.branch)).catch(() => [])).filter((r) => r.bookable);
              // a type that takes the party with its extra bed keeps the approved extra-bed proposal (fit_extra_bed, 7 Dec 2026)
              if (all.length && all.every((r) => ad > r.capacity) && !all.some((r) => r.extra_beds_max > 0 && r.capacity + 1 >= ad)) {
                const ns = all.map((r) => Math.ceil(ad / Math.max(1, r.capacity))).filter((x) => x >= 2 && x <= maxRooms(ctx) && ad >= x);
                if (ns.length) {
                  dec.draft_patch = { kind: 'stay', fields: { ...fx, rooms: Math.min(...ns) } };
                  t2('T60');
                  cards = await quoteCards(fieldsOf(dec), a.exclude ?? []);
                }
              }
            }
            // multi-room (decision 3): no type has N rooms free on every night — what is free, offered when the party still fits
            // it («احجز المتاح», never booked without the guest's tap); otherwise the team arranges it
            if (!cards.length && roomsOf(fieldsOf(dec)) > 1) {
              const fx = fieldsOf(dec);
              if (ratesClosed(fx)) break;
              const n = roomsOf(fx);
              const m = multiTake(fx);
              if (m) {
                t2('T61');
                push(fixed('multi_rooms_short', L, { rooms_text: roomsText(n, L), room_name: pick(L, m.name_ar, m.name_en), free_text: roomsText(m.free, L) }),
                  { kind: 'interactive', payload: { buttons: takeButton(draftIdFor(dec), m.room, m.free, versionFor(dec), L) } });
                noCardsLink = true;
                overrideNext = 'quoted';
                lastAction = 'المتاح أقل من عدد الغرف — عُرض المتاح';
                break;
              }
              t2('T62');
              push(fixed('multi_rooms_none', L, { rooms_text: roomsText(n, L) }));
              doHandoff({ type: 'handoff', reason: 'multi_room', notice: null, note: { intent: 'stay_booking', slots: publicFields(fx), stopped: 'collecting' } });
              noQuote = true;
              noQuoteReason = 'multi_room';
              lastAction = 'لا تتوفر الغرف المطلوبة من نوع واحد';
              break;
            }
            if (!cards.length && ratesClosed(f)) break;
            if (!cards.length) {
              // H10: no single type takes this many ADULTS (its beds and its one extra bed) — more than one unit is a request
              // reception arranges (the 2–4 rooms hand-off of copy.md §5); children are never counted
              const types = (await deps.adapter.roomTypes(String(f.branch ?? unit.branch)).catch(() => [])).filter((r) => r.bookable);
              if (types.length && types.every((r) => partySize(f) > r.capacity)) {
                t2('T45');
                // the review of 7 Dec 2026: what fits the party — a type with its extra bed (a request: reception confirms the
                // bed), else two rooms; never a vague hand-off
                const n = partySize(f);
                // Ahmed, 7 Dec 2026: the names of content/rooms.json (the functions' content), the dashboard's only when a type
                // is not there; a count of 1 is the name alone, «2 ×» from two
                const siteRooms = ((deps.content as Json).rooms ?? []) as Json[];
                const nm = (r: { key?: string; name_ar: string; name_en: string }) => {
                  const s = siteRooms.find((x) => x.slug === r.key && x.branch === String(f.branch ?? unit.branch));
                  return pick(L, s?.name_ar ?? r.name_ar, s?.name_en ?? r.name_en);
                };
                const roomsWithCount = (list: [{ key?: string; name_ar: string; name_en: string }, number][]) =>
                  list.map(([r, c]) => (c > 1 ? `${c} × ${nm(r)}` : nm(r))).join(andWord(L));
                const withBed = types.filter((r) => r.extra_beds_max > 0 && r.capacity + 1 >= n);
                if (withBed.length) {
                  // 7 Dec 2026 (check b): one option, with its count — exactly what is proposed
                  const one = [...withBed].sort((x, y) => x.capacity - y.capacity)[0];
                  // 29 Dec 2026 (Ahmed — 4946bcc6): its price for the dates in the same message; the same line never twice — a price asked
                  // again gets the price alone
                  const told = `${one.key}|${f.check_in}|${f.check_out}`;
                  const again = f._xb_told === told;
                  const asked = ev.type === 'guest' && (ev.flags?.bare_price === true || ev.flags?.room_price === true || (u?.intents ?? []).includes('price_question'));
                  const p = !again || asked ? await priceLines({ ...f, adults: one.capacity }, one.key, false) : { lines: [], totals: [] };
                  if (p.lines.length) teamBlock(p.totals, f);
                  const parts = [p.lines.length ? `${stayHead('booking_quote_head', f)}\n${p.lines.join('\n')}` : '', again ? '' : fixed('fit_extra_bed', L, { rooms: roomsWithCount([[one, 1]]) })].filter(Boolean);
                  if (parts.length) push(parts.join('\n'), { payload: { prices: true } });
                  dec.draft_patch = { kind: 'stay', fields: { ...fieldsOf(dec), _xb_told: told } };
                  doHandoff({ type: 'handoff', reason: 'extra_bed', notice: 'handoff', note: { intent: 'stay_booking', slots: { ...publicFields(f), extra_beds: 1 }, stopped: 'collecting' } });
                  noQuote = true;
                  noQuoteReason = 'extra_bed';
                  lastAction = 'يناسبهم نوع مع سرير إضافي';
                  break;
                }
                const byCap = [...types].sort((x, y) => x.capacity - y.capacity);
                let pair: [typeof byCap[number], typeof byCap[number]] | null = null;
                for (let i = 0; i < byCap.length && !pair; i++) for (let j = i; j < byCap.length && !pair; j++) if (byCap[i].capacity + byCap[j].capacity >= n) pair = [byCap[i], byCap[j]];
                // 7 Dec 2026 (check b): each type with its count — «2 × X» or «1 × X و1 × Y»
                if (pair) {
                  const p = await priceLines({ ...f, rooms_count: 2, adults: 1 }, [...new Set([pair[0].key, pair[1].key])], false);
                  if (p.lines.length) {
                    teamBlock(p.totals, f);
                    push(`${stayHead('room_price_head', f)}\n${p.lines.join('\n')}`, { payload: { prices: true } });
                  }
                }
                if (pair) push(fixed('two_rooms', L, { rooms: roomsWithCount(pair[0].key === pair[1].key ? [[pair[0], 2]] : [[pair[0], 1], [pair[1], 1]]) }));
                doHandoff({ type: 'handoff', reason: 'multi_room', notice: 'multi_room', note: { intent: 'stay_booking', slots: publicFields(f), stopped: 'collecting' } });
                noQuote = true;
                noQuoteReason = 'multi_room';
                lastAction = 'الضيوف أكثر من سعة وحدة واحدة';
                break;
              }
              if (await noInstant(f)) break;
              const link = bookingUrl(await deps.knowledge(unit.key, ['website'], L, null).catch(() => ({ cards: [], faq: [] })), L);
              push(fixed('booking_link', L, { booking_url: link }), { kind: 'interactive', payload: { buttons: quickReplies(unit.kind, L).filter((b) => b.id === 'hubq:team') } });
              noCardsLink = true;
              overrideNext = 'collecting';
              lastAction = 'تعذّر حساب السعر — أُرسل رابط الحجز';
              break;
            }
            // 6 Dec 2026: the type the guest named has no room for these dates — said so, then the types that do (copy.md §4.10)
            if (quoteMiss.named && AVAIL_MISS.includes(quoteMiss.named.reason)) push(fixed('no_avail_named', L, { room_name: quoteMiss.named.room }));
            // 16 Dec 2026 (multi-room): the type the guest named has fewer than N rooms free — what is free (offered), then the
            // types that have N
            {
              const fx = fieldsOf(dec);
              const m = roomsOf(fx) > 1 && fx.room_type && fx.room_type !== 'any' ? multiTake(fx) : null;
              if (m && m.room === fx.room_type) {
                push(fixed('multi_rooms_short', L, { rooms_text: roomsText(roomsOf(fx), L), room_name: pick(L, m.name_ar, m.name_en), free_text: roomsText(m.free, L) }),
                  { kind: 'interactive', payload: { buttons: takeButton(draftIdFor(dec), m.room, m.free, versionFor(dec), L) } });
              }
            }
            draftQuote = { at: new Date(deps.now?.() ?? Date.now()).toISOString(), key: quoteKey(fieldsOf(dec)), cards, chosen: null };
            quoteChanged = true;
            // 26 Dec 2026 (Ahmed): the type the guest named cannot take this stay — said once above; from now on the guest chooses
            // among the rooms shown (kept as the chosen room, every later message named it unavailable again and asked the name)
            {
              const fx = fieldsOf(dec);
              if (fx.room_type && fx.room_type !== 'any' && !cards.some((c) => c.room === fx.room_type)) {
                dec.draft_patch = { kind: 'stay', fields: { ...(dec.draft_patch?.fields ?? fx), room_type: 'any' } };
              }
            }
            lastAction = 'أُرسلت بطاقات الغرف';
            break;
          }
          const f = dec.draft_patch?.fields ?? draft?.fields ?? {};
          const branch = String(f.branch ?? unit.branch);
          const rooms = (await deps.adapter.roomTypes(branch).catch(() => [])).filter((r) => (!f.room_type || f.room_type === 'any' || r.key === f.room_type) && matchesFeature(r.key, f));
          const lines: string[] = [];
          for (const r of rooms) {
            const q = await deps.adapter.quote({ branch, room_type: r.key, check_in: String(f.check_in), check_out: String(f.check_out), adults: Number(f.adults ?? 1),
              children: Number(f.children ?? 0), child_ages: Array.isArray(f.child_ages) ? f.child_ages as number[] : null, extra_beds: 0, breakfast: 'without' }).catch(() => null);
            if (q && q.kind === 'quote') lines.push(`${pick(L, r.name_ar, r.name_en)}: ${deps.sarText(q.total, L)}`);
          }
          if (!lines.length) {
            // nothing quoted for those dates (sold out, closed, no rate): the team, with the details in the note
            t2('T14');
            const h: Extract<Action, { type: 'handoff' }> = { type: 'handoff', reason: 'no_quote', notice: 'handoff', note: { intent: 'stay_booking', slots: f, stopped: 'collecting' } };
            doHandoff(h);
            noQuote = true;
            break;
          }
          // the price flow (6 Dec 2026): the room prices without breakfast, then the breakfast prices in the same message
          // 7 Dec 2026: the meal plans the form offers for the stay (chosen on the website), else the approved breakfast line
          const plL = await stayPlans(f);
          const bfl = planMode(plL) === 'legacy' ? await stayBreakfast(f) : null;
          if (planMode(plL) === 'plans') lines.push(fixed('meals_lite', L, { plans_list: planLines(plL!, L, deps.sarText, Number(f.children ?? 0) > 0 && !agesComplete(f)) }));
          if (bfl) lines.push(breakfastLine('bf_offer', bfl, L, deps.sarText));
          push(`${fixed('booking_quote_head', L, { check_in: deps.longDate(String(f.check_in), L), check_out: deps.longDate(String(f.check_out), L), nights_text: nightsText(nightsBetweenIso(String(f.check_in), String(f.check_out)), L) })}\n${lines.join('\n')}`, { payload: { quote: true } });
          const link = bookingUrl(await deps.knowledge(unit.key, ['website'], L, null).catch(() => ({ cards: [], faq: [] })), L);
          push(fixed('booking_link', L, { booking_url: link }), { kind: 'interactive', payload: { buttons: quickReplies(unit.kind, L).filter((b) => b.id === 'hubq:team') } });
          lastAction = 'أُرسلت أسعار الإقامة ورابط الحجز';
          break;
        }
        case 'send_room_cards': {
          // H8: photo cards only, three at a time (Ahmed, 16 Nov 2026), each with its «احجز»; then «غرف أخرى» while more fit
          if (noCardsLink) break;
          // 30 Nov 2026 (HAEDR): a stored quote older than QUOTE_FRESH_MS, or of other dates / guests / breakfast, is priced
          // again from the live rate calendar before any card goes — the cards never show an old figure
          if (draftQuote && !quoteFresh(draftQuote, quoteKey(fieldsOf(dec)), deps.now?.() ?? Date.now())) {
            const fresh = await quoteCards(fieldsOf(dec), []);
            draftQuote = fresh.length ? { at: new Date(deps.now?.() ?? Date.now()).toISOString(), key: quoteKey(fieldsOf(dec)), cards: fresh, chosen: null } : null;
            quoteChanged = true;
          }
          const q = draftQuote;
          if (!q || !q.cards.length) break;
          let page = Math.max(0, a.page ?? 0);
          if (!pageOf(q.cards, page).length) page = 0;
          // H10 (bd27baf4 — the same three cards three times): the same card set is never sent twice for the guest's words
          // («مافهمت هالصور»): one line explains them instead; a tap («غرف أخرى», a refresh) sends what it asks
          const setKey = `${q.key}|${page}|${pageOf(q.cards, page).map((c) => c.room).join(',')}`;
          const f0 = fieldsOf(dec);
          if (ev.type === 'guest' && f0._cards_key === setKey) {
            push(fixed('cards_again', L));
            lastAction = 'شرح بطاقات الغرف';
            break;
          }
          dec.draft_patch = { kind: 'stay', fields: { ...f0, _cards_key: setKey } };
          const f = fieldsOf(dec);
          const id = draftIdFor(dec);
          const v = versionFor(dec);
          // 6 Dec 2026: the one room type the guest named — its card alone (the others stay for «غرف أخرى» after a change)
          const one = a.only ? q.cards.find((c) => c.room === a.only) : undefined;
          if (one) {
            teamBlock([one.total], f);
            if (cardsLead) push(cardsLead);
            cardsLead = null;
            const img = (await covers())[`${String(f.branch ?? unit.branch)}/${one.room}`];
            push(cardOf(one, f), { kind: 'interactive', payload: { buttons: bookButton(id, one.room, v, L), room_card: one.room, price_card: true, ...(img ? { header_image: img } : {}) } });
            cardsSent = true;
            lastAction = 'أُرسلت بطاقة الغرفة';
            break;
          }
          // no type can be confirmed instantly (and the guest named none): «سجّل طلب حجز» / «تواريخ أخرى» first
          const named = !!f.room_type && f.room_type !== 'any';
          if (!CHAT_REQUEST_ONLY && !a.all && page === 0 && !named && !q.cards.some((c) => c.instant) && !q.cards.some((c) => (c.rooms ?? 1) > 1)) {
            push(fixed('result_nothing_instant', L), { kind: 'interactive', payload: { buttons: nothingInstantButtons(id, v, L) } });
            lastAction = 'لا غرفة للحجز الفوري';
            break;
          }
          if (teamBlock(pageOf(q.cards, page).map((c) => c.total), f)) break;
          if (cardsLead) push(cardsLead);
          cardsLead = null;
          const cv = await covers();
          const branch = String(f.branch ?? unit.branch);
          for (const c of pageOf(q.cards, page)) {
            const img = cv[`${branch}/${c.room}`];
            if (!img && !noCover.includes(`${branch}/${c.room}`)) noCover.push(`${branch}/${c.room}`);
            push(cardOf(c, f), { kind: 'interactive', payload: { buttons: bookButton(id, c.room, v, L), room_card: c.room, price_card: true, ...(img ? { header_image: img } : {}) } });
          }
          if (hasMore(q.cards, page)) push(fixed('cards_more', L), { kind: 'interactive', payload: { buttons: moreButton(id, page + 1, v, L) } });
          cardsSent = true;
          lastAction = 'أُرسلت بطاقات الغرف';
          break;
        }
        case 'breakfast_prompt': {
          // the price flow (Ahmed, 6 Dec 2026): right after the room-only cards, ONE message — the breakfast price per adult and
          // per child from the dashboard Settings, «مع الإفطار» / «بدون إفطار» while it is not chosen; a typed booking request
          // (item 3) opens it with its details and ends it with the website link, prefilled as far as the site supports
          if (!cardsSent) break;
          const f = fieldsOf(dec);
          const bf = await stayBreakfast(f);
          const lines: string[] = [];
          const typed = f._typed === true && !f._typed_shown;
          if (typed && typeof f.check_in === 'string' && typeof f.check_out === 'string') {
            const room = typeof f.room_type === 'string' && f.room_type !== 'any' ? draftQuote?.cards.find((c) => c.room === f.room_type) : undefined;
            lines.push(fixed('typed_details', L, {
              branch_name: branchName(deps.content, String(f.branch ?? unit.branch), L), check_in: stayDate(f.check_in, L), check_out: stayDate(f.check_out, L),
              nights_text: nightsText(nightsBetweenIso(f.check_in, f.check_out), L), guests_text: guestsText(Number(f.adults ?? 1), Number(f.children ?? 0), L),
              room: room ? `${L === 'ar' ? '، ' : ', '}${pick(L, room.name_ar, room.name_en)}` : '',
            }));
          }
          // 7 Dec 2026 (meal plans): the form offers more than breakfast for this stay → the plans after the room-only cards
          // (each with its price per night, «بدون وجبات»); a plan chosen and priced → the line naming it; no plan at all → the
          // stay without meals; breakfast alone offered → the approved breakfast lines below, exactly
          const pl = await stayPlans(f);
          const mode = planMode(pl);
          let planPayload: Record<string, unknown> | null = null;
          if (mode !== 'legacy') {
            const synced = await syncPlans(f);
            if (!samePlanFields(synced, f)) dec.draft_patch = { kind: 'stay', fields: { ...(dec.draft_patch?.fields ?? f), ...synced } };
            if (mode === 'none' && f.breakfast !== 'without') lines.push(fixed('meals_none', L));
            else if (mode === 'plans' && mealEff(synced) !== 'without') lines.push(fixed('meals_included', L, { plan: planName(synced, L) }));
            else if (mode === 'plans' && !mealChosen(synced)) {
              const m = plansMessage('meals_offer', pl!, synced);
              lines.push(m.body);
              planPayload = m.payload;
            }
          }
          const chosen = f.breakfast === 'with' || f.breakfast === 'without';
          if (mode === 'legacy' && bf && breakfastEff(f) === 'with') lines.push(breakfastLine('bf_included', bf, L, deps.sarText));
          else if (mode === 'legacy' && bf && !chosen) lines.push(breakfastLine('bf_offer', bf, L, deps.sarText));
          if (typed) {
            const base = bookingUrl(await deps.knowledge(unit.key, ['website'], L, null).catch(() => ({ cards: [], faq: [] })), L);
            lines.push(fixed('typed_link', L, { url: prefilledUrl(base, f) }));
            dec.draft_patch = { kind: 'stay', fields: { ...(dec.draft_patch?.fields ?? f), _typed_shown: true } };
          }
          if (!lines.length) break;
          if (mode !== 'legacy') {
            push(lines.join('\n'), planPayload ? { kind: 'interactive', payload: planPayload } : {});
            lastAction = planPayload ? 'أُرسلت خطط الوجبات' : 'أُرسل سطر الوجبات';
            break;
          }
          push(lines.join('\n'), bf && !chosen ? { kind: 'interactive', payload: { buttons: breakfastButtons(L) } } : {});
          lastAction = 'أُرسلت أسعار الإفطار';
          break;
        }
        case 'send_summary': {
          // H8: the summary (copy.md §4.1) from a FRESH quote of the chosen room, with «تأكيد الحجز» / «تعديل» / «ليس الآن»
          if (noCardsLink) break;
          // 7 Dec 2026 (meal plans): the plans of this stay first — a summary only once the meal choice is made (a plan no
          // longer offered, or «مع وجبات» without the plan, shows the options instead)
          {
            const f0 = fieldsOf(dec);
            const synced = await syncPlans(f0);
            if (!samePlanFields(synced, f0)) dec.draft_patch = { kind: 'stay', fields: { ...(dec.draft_patch?.fields ?? f0), ...synced } };
            const pl = await stayPlans(f0);
            if (planMode(pl) === 'plans' && !mealChosen(synced)) {
              const m = plansMessage('meals_ask', pl!, synced);
              push(m.body, { kind: 'interactive', payload: m.payload });
              overrideNext = 'collecting';
              lastAction = 'سؤال عن خطة الوجبات';
              break;
            }
          }
          const f = fieldsOf(dec);
          const room = String(f.room_type ?? '');
          const fresh = !room || room === 'any' ? null : (await quoteCards({ ...f, room_type: room }, [])).find((c) => c.room === room) ?? null;
          if (!fresh) {
            // the named room cannot take this stay (the party, the dates): the cards of the types that can, the name kept
            if (dec.draft_patch) dec.draft_patch = { ...dec.draft_patch, fields: { ...dec.draft_patch.fields, room_type: 'any' } };
            const requoted = dec.actions.some((x) => x.type === 'quote');
            // after a tap, the room went since the cards (T14): «سبقك ضيف آخر…» and the other rooms
            if (!requoted) {
              t2('T14');
              push(fixed('result_sold_out', L));
            }
            const others = requoted && draftQuote?.cards.length ? draftQuote.cards : await quoteCards({ ...f, room_type: 'any' }, [room]);
            if (!others.length && ratesClosed(f)) break;
            if (!others.length && (await noInstant(f))) break;
            if (!others.length) {
              const link = bookingUrl(await deps.knowledge(unit.key, ['website'], L, null).catch(() => ({ cards: [], faq: [] })), L);
              push(fixed('booking_link', L, { booking_url: link }), { kind: 'interactive', payload: { buttons: quickReplies(unit.kind, L).filter((b) => b.id === 'hubq:team') } });
              overrideNext = 'collecting';
              break;
            }
            draftQuote = { at: new Date(deps.now?.() ?? Date.now()).toISOString(), key: quoteKey(f), cards: others, chosen: null };
            quoteChanged = true;
            const id = draftIdFor(dec);
            const v = versionFor(dec);
            if (teamBlock(pageOf(others, 0).map((c) => c.total), f)) break;
            const cv = await covers();
            for (const c of pageOf(others, 0)) {
              const img = cv[`${String(f.branch ?? unit.branch)}/${c.room}`];
              push(cardOf(c, f), { kind: 'interactive', payload: { buttons: bookButton(id, c.room, v, L), room_card: c.room, price_card: true, ...(img ? { header_image: img } : {}) } });
            }
            if (hasMore(others, 0)) push(fixed('cards_more', L), { kind: 'interactive', payload: { buttons: moreButton(id, 1, v, L) } });
            overrideNext = 'quoted';
            break;
          }
          if (teamBlock([fresh.total], f)) break;
          const before = draftQuote?.chosen?.room === room ? draftQuote.chosen.total : draftQuote?.cards.find((c) => c.room === room)?.total;
          const priceLine = dec.actions.some((x) => x.type === 'fixed' && x.key === 'result_price_changed');
          if (before !== undefined && before !== fresh.total && !priceLine) push(fixed('result_refreshed', L));
          draftQuote = { ...(draftQuote ?? { at: new Date(deps.now?.() ?? Date.now()).toISOString(), key: quoteKey(f), cards: [fresh] }), key: quoteKey(f), chosen: { ...fresh, at: new Date(deps.now?.() ?? Date.now()).toISOString() } };
          quoteChanged = true;
          // 16 Dec 2026 (multi-room): the rooms' summary (copy.md §4.15) — a request, «إرسال طلب الحجز»
          // 26 Dec 2026 (Ahmed): the button follows the ONE rule of summaryIsRequest — the same one the pointing line follows (T11)
          const multi = (fresh.rooms ?? 1) > 1;
          const body = (multi ? summaryMultiBody : summaryBody)(fresh, f, L, fmt, branchName(deps.content, String(f.branch ?? unit.branch), L));
          // 1 Jan 2027: what this summary says is kept with its version — the press on it is judged by it (machine.ts tap)
          draftQuote.sums = addSummary(replaced || dec.draft_replace ? {} : draftQuote.sums ?? sumsBefore, versionFor(dec), summarySays(f, fresh.total));
          // «ما ظهر الزر»: plain text, with the word that stands for the button (copy.md §4.20 — a request is never «فورًا»)
          if (a.plain) push(`${body}\n\n${fixed(summaryIsRequest(fresh) ? 'no_button_request' : 'no_button', L)}`, { payload: { summary: versionFor(dec), plain: true } });
          else push(body, { kind: 'interactive', payload: { buttons: summaryButtons(draftIdFor(dec), versionFor(dec), L, summaryIsRequest(fresh)), summary: versionFor(dec) } });
          lastAction = 'أُرسل الملخص ولم يؤكد';
          break;
        }
        case 'book': {
          // H8: «تأكيد الحجز» → ONE reservation per draft (hub_book_draft → submit_booking_sourced). The test lab, «المحاكي» and
          // «تجربة» never book: the step is simulated from the summary's quote
          let r: AdapterResult;
          // 16 Dec 2026 (multi-room): N rooms → hub_book_draft_multi (N requests, one group, all or none); the test lab simulates it
          const nRooms = roomsOf((draft?.fields ?? {}) as Record<string, unknown>);
          if (claim.turn.mode === 'test') {
            const ch = draftQuote?.chosen;
            r = !draft || draft.id !== a.draft_id ? { kind: 'stale' } : !ch ? { kind: 'incomplete' }
              : nRooms > 1 ? ((ch.rooms ?? 1) === nRooms ? { kind: 'request', ref: makeRef(), total: ch.total, reason: 'multi_room' } : { kind: 'incomplete' })
              // 6 Dec 2026: confirmed whenever the website would confirm it; otherwise nothing is stored (hub_book_draft)
              : ch.instant ? { kind: 'confirmed', ref: makeRef(), total: ch.total } : { kind: 'not_instant', reason: ch.reason ?? 'request' };
          } else if (nRooms > 1) {
            const refs: string[] = [];
            while (refs.length < nRooms) {
              const x = makeRef();
              if (!refs.includes(x)) refs.push(x);
            }
            r = deps.adapter.bookMulti
              ? await deps.adapter.bookMulti({ id: a.draft_id, version: a.version, refs }).catch((): AdapterResult => ({ kind: 'error', error: 'book' }))
              : { kind: 'not_bookable', reason: 'multi_room_off' };
          } else {
            r = await deps.adapter.book({ id: a.draft_id, version: a.version, ref: makeRef() }).catch((): AdapterResult => ({ kind: 'error', error: 'book' }));
          }
          lastBook = r;
          // 16 Dec 2026 (Ahmed): the rooms still free are offered only when they take the party (the adults, each room at
          // least one — as at the quote, multiTake); otherwise it is the «none left» case
          if (r.kind === 'rooms_short') {
            const fx = fieldsOf(dec);
            const ad = partySize(fx);
            const cap = (await deps.adapter.roomTypes(String(fx.branch ?? unit.branch)).catch(() => [])).find((x) => x.key === fx.room_type)?.capacity ?? 0;
            takeFree = r.free >= 1 && r.free < roomsOf(fx) && ad >= r.free && ad <= r.free * cap ? r.free : 0;
          }
          if ((r.kind === 'confirmed' || r.kind === 'request') && claim.turn.mode !== 'test' && r.booking) {
            finish.booking = { status: r.kind, ref: r.ref, data: r.booking };
          }
          lastAction = r.kind === 'confirmed' || r.kind === 'request' ? 'تم الحجز' : 'تعذّر الحجز';
          const result = r.kind === 'confirmed' || r.kind === 'request' || r.kind === 'already' || r.kind === 'price_changed' || r.kind === 'sold_out' || r.kind === 'not_bookable'
            || r.kind === 'stale' || r.kind === 'incomplete' || r.kind === 'limit' || r.kind === 'not_instant' || r.kind === 'rooms_short' ? r.kind : 'error';
          return decide({ state: dec.next, event: { type: 'book_result', result, room: String(fieldsOf(dec).room_type ?? '') || undefined, ...(r.kind === 'rooms_short' ? { free: takeFree } : {}) }, draft, ctx });
        }
        case 'handoff':
          doHandoff(a);
          break;
        case 'handoff_add': {
          // «بانتظار موظف» (H6c): a further request joins the same hand-off — the model's short acknowledgement (never the
          // fixed notice again), a note line for the team, no new staff alert
          // a problem photo's acknowledgement was just written: no second line (H7)
          // a group request routed once with its details (15 Nov 2026): its own fixed line — never «أيضًا»
          // H10 (Ahmed, 18 Nov 2026 — c14aece0, bd27baf4): the notice went once; no acknowledgement each time — at most one
          // line every 30 minutes, the staff on shift alerted again
          // 30 Dec 2026: another business's automated reply again — never a line of ours, or the two would answer each other
          if (a.reason === 'extension' && extendNote) a.note = { ...a.note, slots: { ...a.note.slots, ...extendNote } };
          if (a.reason === 'auto_reply' && robotTurn(msgs, texts, (claim.history ?? []) as Json[])) { /* nothing */ }
          // the extension's own line just said that the team goes on: no second one
          // (2 Jan 2027: nor after the lost item's own line)
          else if ((extendUntil && a.reason === 'extension') || (a.reason === 'lost_item' && answers.length)) { /* said */ }
          else if (!ackDone && a.note.slots?._routed) push(fixed('multi_room', L), { handoff: true });
          // S1c (25 Nov 2026 — an Instagram test conversation that began while the unit was off): an episode whose notice
          // never went (it reached the team without one) gets the notice now, once — never silence
          else if (!ackDone && !noticeOpen) push(fixed(a.reason === 'no_source' ? 'no_source' : a.reason === 'complaint' ? 'complaint' : 'handoff', L), { notice: true, handoff: true });
          else if (!ackDone) {
            // 26 Dec 2026: a question the assistant cannot answer → «ما زال طلبك…»; a further request (an extension, details) → «أضفنا ذلك…»
            teamAck((u?.kind === 'hotel_question' && a.reason !== 'remark') || ['human_request', 'no_source', 'failed_understanding'].includes(a.reason) ? 'waiting' : 'added');
          }
          note = `إضافة إلى التحويل — ${handoffNote(a.note, lastAction)}`;
          if (a.reason === 'complaint') out.complaint = true;
          if (a.reason === 'no_source') gap();
          handoffAdd = true;
          lastAction = 'أُضيف طلب إلى التحويل';
          break;
        }
        case 'team_ack':
          // 26 Dec 2026: with the team — nothing new to hand over; at most once an hour (copy.md §4.4, §4.17)
          teamAck(a.kind);
          lastAction = 'أُبلغ الضيف أن طلبه لدى الفريق';
          break;
        case 'package_noted': {
          // 26 Dec 2026 (Ahmed): the package joins the room booking — its price on the occasion's date, then the stay goes on
          const rows = await offersP;
          const hit = a.package && a.date ? packagePriceOn(rows, unit.branch ?? null, String(claim.today), a.date, a.package) : null;
          const named = hit ? pick(L, hit.name_ar, hit.name_en) : packageLabel(a.package ?? '', rows, L);
          const noted = hit && a.date ? fixed('package_noted', L, { package: named, date: stayDate(a.date, L), price: deps.sarText(hit.price, L) }) : fixed('package_noted_short', L, { package: named });
          // 29 Dec 2026 (f47f72db): another package chosen is confirmed too — only the very same line is a repeat
          const said = ((claim.history ?? []) as Json[]).some((h) => h.author === 'us' && String(h.body ?? '').includes(noted));
          // (the draft remembers it: the conversation's last messages may no longer hold the line)
          const mark = `${a.package ?? ''}|${a.date ?? ''}`;
          const before = fieldsOf(dec)._pkg_noted === mark || draft?.fields?._pkg_noted === mark;
          if ((said || before) && !u?.package && ev.type !== 'tap') {
            nothingNew = true;
            break;
          }
          if (dec.draft_patch) dec.draft_patch = { ...dec.draft_patch, fields: { ...dec.draft_patch.fields, _pkg_noted: mark } };
          push(noted, said ? {} : { payload: { prices: true } });
          lastAction = 'سُجّلت الباقة مع حجز الغرفة';
          break;
        }
        case 'partner_enquiry': {
          // a group or the hall for sales (15 Nov 2026): ONE confirmation with the request's reference and the sales
          // contacts from content; the enquiry row and the sales email are hub-agent's (never in a test run)
          const ref = makeRef();
          const f = { ...(dec.draft_patch?.fields ?? {}), _ref: ref };
          if (dec.draft_patch) dec.draft_patch = { ...dec.draft_patch, fields: f };
          push(fixed('group_sales_ack', L, { ref, sales_phone: String(deps.content.sales_phone_display ?? ''), sales_email: String(deps.content.sales_email ?? '') }));
          out.finish.partner = { ref, kind: a.kind, fields: publicFields(f), update: false };
          note = `طلب للمبيعات برقم ${ref} — ${handoffNote({ intent: a.kind === 'hall' ? 'hall_request' : 'group_request', slots: f, stopped: 'collecting' }, 'أُرسل للمبيعات')}`;
          lastAction = 'أُرسل الطلب للمبيعات';
          break;
        }
        case 'request_update': {
          // a detail for a request already sent: that request updated, one short fixed line (never a new hand-off)
          push(fixed('request_updated', L));
          if (a.route === 'sales' && typeof a.fields._ref === 'string') out.finish.partner = { ref: a.fields._ref, kind: a.kind, fields: publicFields(a.fields), update: true };
          note = `تحديث الطلب — ${handoffNote({ intent: a.kind === 'hall' ? 'hall_request' : 'group_request', slots: a.fields, stopped: 'inquiry' }, 'أُضيفت تفاصيل')}`;
          lastAction = 'أُضيفت تفاصيل إلى الطلب';
          break;
        }
        case 'departure':
          // H9: recorded by hub-agent after the turn (public.hub_departure_answer) — the fixed reply follows in this decision
          if (ctx.departure) finish.departure = { id: ctx.departure.id, choice: a.choice, via: buttonId ? 'button' : 'typed' };
          lastAction = a.choice === 'extend' ? 'طلب تمديد الإقامة' : 'أكّد المغادرة في موعده';
          break;
        case 'cancel_reason': {
          // H10 (41e1a3fb): the recorded reason's guest phrase, one apology (copy.md §4.4); the alternatives follow
          const b = ((claim.bookings ?? []) as Json[]).find((x) => x.ref === a.ref);
          const phrase = reasonPhrase(deps.content, b?.cancel_reason_code ?? null, L);
          push(fixed('cancel_reason', L, { ref: a.ref, reason: phrase }));
          lastAction = 'أُرسل سبب الإلغاء';
          break;
        }
        case 'alternatives': {
          // H10: the cancelled stay's dates at the same property as cards (the cancelled type left out), then the other
          // property, then other dates — the engine's quote only, never a promise
          const rc = ctx.recent_cancel;
          if (!rc) {
            push(fixed('alt_none', L));
            overrideNext = 'collecting';
            break;
          }
          const base: Record<string, unknown> = {
            branch: rc.branch, check_in: rc.check_in, check_out: rc.check_out, adults: rc.adults ?? 1, children: rc.children ?? 0,
            breakfast: rc.breakfast === 'with' ? 'with' : 'without', room_type: 'any',
          };
          let f = base;
          // the types the engine shows available only (never the cancelled stay's sold-out rooms again)
          let cards = (await quoteCards(base, rc.room ? [String(rc.room)] : [])).filter(shownAvailable);
          let head = fixed('alt_same', L);
          if (!cards.length) {
            const other = rc.branch === 'airport-road' ? 'shafa-road' : 'airport-road';
            f = { ...base, branch: other };
            cards = (await quoteCards(f, [])).filter(shownAvailable);
            head = fixed('alt_other', L, { branch_name: branchName(deps.content, rc.branch, L), other_branch: branchName(deps.content, other, L) });
          }
          if (!cards.length) {
            push(fixed('alt_none', L));
            dec.draft_patch = { kind: 'stay', fields: { ...base, check_in: null, check_out: null } };
            overrideNext = 'collecting';
            lastAction = 'لا بدائل في التواريخ نفسها';
            break;
          }
          dec.draft_patch = { kind: 'stay', fields: f };
          draftQuote = { at: new Date(deps.now?.() ?? Date.now()).toISOString(), key: quoteKey(f), cards, chosen: null };
          quoteChanged = true;
          push(head);
          const id = draftIdFor(dec);
          const v = versionFor(dec);
          const cv = await covers();
          for (const c of pageOf(cards, 0)) {
            const img = cv[`${String(f.branch)}/${c.room}`];
            push(cardOf(c, f), { kind: 'interactive', payload: { buttons: bookButton(id, c.room, v, L), room_card: c.room, price_card: true, ...(img ? { header_image: img } : {}) } });
          }
          if (hasMore(cards, 0)) push(fixed('cards_more', L), { kind: 'interactive', payload: { buttons: moreButton(id, 1, v, L) } });
          overrideNext = 'quoted';
          lastAction = 'أُرسلت بدائل الحجز الملغي';
          break;
        }
        case 'tag_order':
        case 'noop':
        case 'close':
        case 'transfer':
          break;
        default:
          // an action this executor does not know: the team continues
          return decide({ state: dec.next, event: { type: 'answer_result', ok: false }, draft, ctx });
      }
    }
    if (dec.draft_patch) lastPatch = dec.draft_patch;
    if (dec.draft_replace) replaced = true;
    return dec;
  };

  type Composed = { reply: string; used_card_ids: string[]; unanswered: string[] };
  // a reply with no fact (chat, clarify, redirect, ask) has a fixed fallback: the model being down never hands it off
  const compose = async (payload: Payload, action: 'answer' | 'ask' | 'chat' | 'clarify' | 'redirect' | 'handoff_ack' | 'problem_ack' | 'again' = 'answer', askFor?: string[], nextStep: string | null = null): Promise<Composed | 'credit' | 'guard' | 'error'> => {
    const soft = action !== 'answer';
    if (composeDown) return 'error';
    const model = String(models.compose ?? 'claude-sonnet-5-5');
    const persona: Persona = unit.persona ?? {};
    const system = composeSystem(unitName(deps.content, unit, L), L, persona.tone ?? 2);
    if (!payload.rules?.length) {
      const rr = (await rulesP).map((c) => ({ id: String(c.id), title: String(c.title ?? ''), text: String(c.text ?? '') })).filter((r) => r.text);
      if (rr.length) payload = { ...payload, rules: rr.slice(0, 5) };
    }
    // H10: what was sent outside the chat's text and every booking of this phone with its status (prompts.md §2.1)
    const user = composeUser({ action, ask_for: askFor, branch: unit.branch, turn: texts, history: claim.history ?? [], payload, opening: openingLine(), sent_now: answers.filter((m) => m.body).map((m) => m.body), next_step: nextStep, comes_next: action === 'again' ? [] : comesNext(!!askFor), now: nowLine(claim.today, deps.now?.() ?? Date.now()),
      sent: sentLines(claim.sent ?? [], deps.content, L), guest_bookings: guestBookings(claim.bookings ?? [], deps.content, L) });
    const gp = { ...guardPayload(payload), confirmed_upcoming: ctx.confirmed_upcoming === true };
    let reason = '';
    // 24 Dec 2026: a Malay / Indonesian reply whose only problem was a word that is not ours — sent when the retry gives nothing better
    let spare: Composed | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await deps.model({ layer: 'compose', model, system, user: reason ? `${user}\n\nYOUR PREVIOUS REPLY WAS REFUSED: ${reason}` : user, examples: composeExamples() });
      record('compose', model, r);
      if (!r.ok) {
        if (r.error === 'credit') return 'credit';
        if (spare) return spare;
        if (MODEL_DOWN.has(String(r.error))) {
          // the model could not be reached (model.ts retried): the team takes it, never «لم أعرف الإجابة» — a reply with a
          // fixed fallback (chat, clarify, redirect, ask) sends the fallback instead and raises the model_error alert
          if (soft) {
            out.model_error = String(r.error);
            return 'error';
          }
          composeDown = String(r.error);
          return 'error';
        }
        if (attempt === 1) return 'error';
        reason = 'Return the JSON object only.';
        continue;
      }
      let c: Composed;
      try {
        c = parseComposed(r.text);
      } catch {
        if (attempt === 1) return spare ?? 'error';
        reason = 'Return exactly one JSON object with reply, used_card_ids and unanswered.';
        continue;
      }
      // 26 Dec 2026 (Ahmed): a citation line is taken out before anything else; one left inside a sentence is refused by the guard
      c.reply = stripSourceLines(c.reply);
      // 29 Dec 2026 (Ahmed): «لديناكل» — the space the model left out
      c.reply = unjoin(c.reply);
      if (L === 'ar') c.reply = riyalWord(c.reply, (n) => deps.sarText(n, 'ar'));
      if (!c.reply) return spare ?? c;
      if (action !== 'answer') c.reply = stripOpening(c.reply, L);
      if (!c.reply) return spare ?? c;
      const g = guard(c.reply, gp, { language: L, max_chars: Number(set.reply_max_chars ?? 600), forbidden: deps.forbidden ?? claim.forbidden ?? [], emoji_allowed: !!persona.emoji,
        handoff_ok: action === 'handoff_ack' || action === 'problem_ack' });
      if (g.ok) return c;
      if (wordingOnly(g)) {
        if (attempt === 1) return c;
        spare = c;
      }
      // S2e: a dialect refusal records its word («dialect:<word>» — a word of the reply, never the guest's text alone)
      finish.guard_refusals.push(g.detail?.dialect ? [...g.reasons, `dialect:${g.detail.dialect}`] : g.reasons);
      reason = retryReason(g.reasons, g.detail);
    }
    if (spare) return spare;
    // 24 Dec 2026 (Ahmed): a partnership request always gets the sales team's contacts — their own card, never the team's line
    const own = payload.partnership ? salesCard(payload, String(deps.content.sales_email ?? '')) : null;
    if (own) return { reply: own.text, used_card_ids: [own.id], unanswered: [] };
    return 'guard';
  };

  let final: Decision | null = d;
  for (let i = 0; i < 3 && final; i++) {
    if (final.draft_patch) lastPatch = final.draft_patch;
    if (final.draft_replace) replaced = true;
    const next = await execute(final);
    if (next === final || next === null) {
      final = next;
      break;
    }
    // a follow-up decision (no source, guard, partial): execute only what it adds
    d = { ...next, transitions: [...final.transitions, ...next.transitions] };
    final = d;
  }
  if (noQuote && final) final = { ...final, next: 'human', reason: noQuoteReason };
  if (overrideNext && final && final.next !== 'human') final = { ...final, next: overrideNext };
  if (out.credit === 'exhausted' || final === null) {
    // the credit hold (Ahmed, 29 Nov 2026): no notice to the guest; what was already composed in this turn is not sent
    finish.state = 'human';
    finish.reason = 'api_credit';
    finish.status = 'failed';
    finish.error = 'api_credit';
    finish.messages = [];
    finish.decision = { actions: ['handoff'], reason: 'api_credit', transitions: ['T29'] };
    return out;
  }
  // compose could not reach the model: what was already composed goes, then the no-source notice and the team — the
  // decision that followed the failed answer hands off already; if it did not, the turn is handed off here
  if (composeDown) {
    out.model_error = composeDown;
    finish.error = `model_error:${composeDown}`.slice(0, 40);
    if (final.next !== 'human') {
      answers.push({ seq: answers.length + 1, kind: 'text', body: fixed('no_source', L), payload: {}, source_card_ids: [], notice: true });
      note = note ?? 'توقف عند: تعذّر الوصول إلى نموذج المساعد — الرسالة للفريق';
      final = { ...final, next: 'human', reason: 'model_error', transitions: [...final.transitions, 'T29'] };
    }
  }

  // H11 (Ahmed, 24 Nov 2026 — 8fc92754): a guest whose booking request is still with reception writes again — the request
  // first («طلب حجزك لا يزال لدى فريق الاستقبال…»), then the answer to anything else; the staff on shift alerted again. Once
  // in 30 minutes (and not right after the request was sent: that line names it)
  {
    const ref = ctx.pending_request;
    const hist = ((claim.history ?? []) as Json[]);
    const since = Date.now() - 30 * 60_000;
    const line = fixed('request_pending', L);
    const recent = hist.some((h) => h.author === 'us' && (!h.at || Date.parse(String(h.at)) >= since) && (String(h.body ?? '').includes(line) || (!!ref && String(h.body ?? '').includes(ref))));
    if (ref && ev.type === 'guest' && ev.kind !== 'reaction' && final.next !== 'booked' && !recent && !answers.some((m) => m.body.includes(ref))) {
      const first = answers.find((m) => m.kind === 'text' && !m.notice);
      if (first) first.body = `${line}\n${first.body}`;
      else answers.unshift({ seq: 0, kind: 'text', body: line, payload: {}, source_card_ids: [], notice: true });
      if (claim.turn.mode !== 'test') finish.realert_request = ref;
    }
  }
  // H11 (Ahmed, 24 Nov 2026 — «تم، أضفنا ذلك إلى طلبك.» twice in 5 seconds): a text identical to one this conversation got in
  // the last 2 minutes is dropped — and that alone never hands the guest off
  {
    const since = (deps.now?.() ?? Date.now()) - 2 * 60_000;
    const recentUs = ((claim.history ?? []) as Json[]).filter((h) => h.author === 'us' && h.at && Date.parse(String(h.at)) >= since).map((h) => normDates(String(h.body ?? '')));
    // the review of 7 Dec 2026: an interactive message (room cards, the breakfast buttons) the same as one of our messages since
    // the guest's last message, or of the last 2 minutes, is dropped too
    const hist = (claim.history ?? []) as Json[];
    const lastGuestAt = hist.map((h, i) => (h.author === 'guest' ? i : -1)).reduce((x, y) => Math.max(x, y), -1);
    const block = hist.slice(lastGuestAt + 1).filter((h) => h.author === 'us').map((h) => normDates(String(h.body ?? '')));
    // (1 Jan 2027: a booking summary is sent whole whenever it is decided — the line over it must never stand alone)
    const kept = answers.filter((m) => m.payload?.summary ? true : m.kind === 'text' ? !recentUs.includes(normDates(m.body)) : !(m.body && (recentUs.includes(normDates(m.body)) || block.includes(normDates(m.body)))));
    // 29 Dec 2026 (the session's bank — «كم سعر الغرفة اللي فيها جاكوزي؟»: the studio's card already above, only the dearer suite sent):
    // a set of cards with something new in it goes whole — a card left out reads as a room we do not have
    if (kept.length < answers.length && kept.some((m) => m.payload?.room_card)) {
      const cardsLost = answers.some((m) => m.payload?.room_card && !kept.includes(m));
      if (cardsLost) kept.splice(0, kept.length, ...answers.filter((m) => m.payload?.room_card || kept.includes(m)));
    }
    if (kept.length < answers.length) {
      answers.splice(0, answers.length, ...kept);
      // 29 Dec 2026 (498f3940 — «هذه الغرف المتاحة للتواريخ نفسها:» with nothing under it): the cards it announces are already in
      // front of the guest — the sentence before it stays, and the line points to them
      // 29 Dec 2026 (6b9455e0): the price of a room whose card is right above — its total in words, never silence
      const shown = draftQuote ? (draftQuote as DraftQuote).cards : [];
      if (!answers.length && ev.type === 'guest' && u && roomPriceAsked(u, ev.flags) && final.actions.some((a) => a.type === 'send_room_cards') && shown.length) {
        answers.push({ seq: 1, kind: 'text', body: totalsText(pageOf(shown, 0), (final.draft_patch?.fields ?? draft?.fields ?? {}) as Record<string, unknown>), payload: { prices: true }, source_card_ids: [] });
      }
      // 24 Dec 2026 (the first Instagram test — the last message got no reply at all): a message not understood whose only line
      // was the repeat goes to the team with the notice, never silence
      if (!answers.length && ev.type === 'guest' && ev.kind === 'text' && !u && texts.length && final.next !== 'human') {
        if (!noticeOpen) answers.push({ seq: 1, kind: 'text', body: fixed('handoff', L), payload: {}, source_card_ids: [], notice: true, handoff: true });
        note = note ?? handoffNote({ intent: 'failed_understanding', slots: publicFields((draft?.fields ?? {}) as Record<string, unknown>), stopped: String(conv.state) }, 'رسالة لم تُفهم مرتين');
        final = { ...final, next: 'human', reason: 'failed_understanding', transitions: [...final.transitions, 'T30'] };
      }
    }
  }
  // 29 Dec 2026 (498f3940, adf7a21d — «هذه الغرف المتاحة للتواريخ نفسها:» with no card under it): the cards it announces are already in front
  // of the guest — the sentence before it stays, with the line that points to them, in ONE message
  for (let i = 0; i < answers.length; i++) {
    const m = answers[i];
    if (m.kind !== 'text' || !/[:：]\s*$/.test(m.body) || m.body.includes('\n') || answers[i + 1]?.kind === 'interactive') continue;
    // 1 Jan 2027 (Ahmed): while the summary waits for its press no line points to the room cards
    const waits = (final.next === 'human' ? final.resume_state : final.next) === 'awaiting_confirmation';
    const again = waits ? '' : fixed('cards_again', L);
    const said = m.body.split(/(?<=[.؟?!])\s+/).slice(0, -1).join(' ');
    m.body = [said, again].filter(Boolean).join(' ');
    if (!m.body) answers.splice(i--, 1);
    else if (again && answers[i + 1]?.body === again) answers.splice(i + 1, 1);
  }
  // H10 (Ahmed, 18 Nov 2026 — the price list three times, the Wi-Fi four times): never the same or nearly the same text as
  // one of the assistant's last three replies. A repeated message is dropped; when nothing new is left to say, the team
  // once (the notice, or nothing more when it already went)
  {
    const prevUs = ((claim.history ?? []) as Json[]).filter((h) => h.author === 'us').slice(-3).map((h) => String(h.body ?? ''));
    const before = answers.length;
    // small talk («شكرًا» twice) may repeat its courtesy; a reply of substance never repeats
    const chatTurn = final.actions.some((a) => a.type === 'chat' || (a.type === 'fixed' && ['thanks', 'thanks_after_cancel', 'departure_leave', 'how_help', 'ask_question', 'contract_link'].includes(a.key)) || a.type === 'arrival_noted');
    // 1 Jan 2027: the extension's date asked again after the guest's «تواريخ أخرى» — our question in between was another one
    const extendAgain = final.actions.some((a) => a.type === 'fixed' && a.key === 'extend_ask_date') && prevUs[prevUs.length - 1] !== answers[answers.length - 1]?.body;
    const keep = chatTurn || extendAgain ? answers : answers.filter((m) => m.kind !== 'text' || m.notice || m.handoff || !!m.payload?.summary || (m.payload?.prices === true && prevUs[prevUs.length - 1] !== m.body) || [...m.body].length < 40 || !prevUs.some((p) => nearSame(p, m.body)));
    if (keep.length < before) {
      // 29 Dec 2026 («هذا السعر نهائي؟» then «يعني نهائي شامل كل شي؟»): the same price list dropped — the question gets its own sentence (T79) first
      const priceAgain = answers.some((m) => m.payload?.prices === true && !keep.includes(m));
      answers.splice(0, answers.length, ...keep);
      // H11: the earlier one went in the last 2 minutes (two messages of the guest in a row) — nothing more, no hand-off
      const fresh = ((claim.history ?? []) as Json[]).some((h) => h.author === 'us' && h.at && Date.parse(String(h.at)) >= (deps.now?.() ?? Date.now()) - 2 * 60_000);
      if (!answers.length && final.next !== 'human' && !fresh && !priceAgain) {
        if (!noticeOpen) answers.push({ seq: 1, kind: 'text', body: fixed('handoff', L), payload: {}, source_card_ids: [], notice: true });
        note = note ?? handoffNote({ intent: 'question', slots: {}, stopped: final.next }, 'ردّ مكرر — للفريق');
        final = { ...final, next: 'human', reason: 'repeat', transitions: [...final.transitions, 'T46'] };
      }
    }
  }
  // 29 Dec 2026 (Ahmed's rule of 14 Nov: no guest message without a reply — c222240f «سعر نهائي؟», 8e28f49e, 64c48399): all this turn had to
  // say was in front of the guest already. Written after our reply, the message still gets its own answer: one short sentence and the
  // next step, in other words; nothing new to say → the team
  {
    const us = ((claim.history ?? []) as Json[]).filter((h) => h.author === 'us');
    const lastAt = Date.parse(String(us[us.length - 1]?.at ?? ''));
    const sentAt = Math.max(...msgs.map((m) => Date.parse(String(m.sent_at ?? ''))).filter(Number.isFinite));
    const crossed = Number.isFinite(lastAt) && Number.isFinite(sentAt) && sentAt < lastAt;
    const spoke = final.actions.some((a) => !['noop', 'tag_order', 'close', 'transfer', 'team_ack', 'handoff', 'handoff_add', 'departure'].includes(a.type));
    const thin = nothingNew && ev.type === 'guest' && ev.kind === 'text' && answers.length === 1 && answers[0].body === fixed('book_next', L);
    if ((!answers.length || thin) && us.length && !crossed && spoke && ev.type === 'guest' && (ev.kind === 'text' || ev.kind === 'button') && texts.length && (final.next !== 'human' || phase === 'waiting') && !composeDown) {
      const f = (final.draft_patch?.fields ?? lastPatch?.fields ?? draft?.fields ?? {}) as Record<string, unknown>;
      const missing = draft?.kind === 'stay' || final.draft_patch?.kind === 'stay' ? bookingMissing(f, unit.kind) : [];
      // 30 Dec 2026: while the team is awaited the flow goes on under the hand-off — its own step is the next one
      const at = final.next === 'human' ? final.resume_state ?? null : final.next;
      const step = at === 'quoted' ? 'choose a room: tap the booking button under its card, or write its name' : at === 'awaiting_confirmation' ? 'press the button under the booking summary'
        : missing.length ? `tell us: ${missing.join(', ')}` : null;
      const ask = !!u && (u.kind === 'hotel_question' || (ev.kind === 'text' && ev.flags?.question === true));
      let k: Json = ask && u!.topics.length ? await deps.knowledge(unit.key, u!.topics, L, unit.branch ?? null, texts.join(' ')).catch(() => ({ cards: [], faq: [] })) : { cards: [], faq: [] };
      const bf = ask ? await stayBreakfast(f) : null;
      if (bf && (u!.topics.includes('breakfast') || BREAKFAST_WORDS.test(texts.join(' ')))) {
        k = { ...(breakfastDay(f) ? undatedBreakfast(k) : k), cards: [{ id: 'fee:breakfast', key: 'fee-breakfast', branch: null, title: L === 'ar' ? 'أسعار الإفطار' : 'Breakfast prices', text: breakfastLine('bf_fact', bf, L, deps.sarText) }, ...((k.cards ?? []) as Json[])] };
      }
      const pk = draft?.fields?._pkg || f._pkg || (u?.topics ?? []).includes('offers') ? offersFor(await offersP, unit.branch, baseOf(L), claim.today, (typeof f._pkg_date === 'string' ? f._pkg_date : null) ?? occasionOf(claim, u, read)) : null;
      const base = buildPayload(k, { offers: pk?.length ? pk : null, venue: null, first_name: null, cancellation: pick(L, deps.content.cancellation_line.ar, deps.content.cancellation_line.en) });
      const c = await compose({ ...base, quote: { ...(stayKnown(final) ?? {}), ...((await quotedFacts(final, true)) ?? {}) } }, 'again', undefined, step);
      if (c === 'credit') {
        finish.state = 'human';
        finish.reason = 'api_credit';
        finish.status = 'failed';
        finish.error = 'api_credit';
        finish.messages = [];
        finish.decision = { actions: ['handoff'], reason: 'api_credit', transitions: ['T29'] };
        return out;
      }
      const said = c === 'guard' || c === 'error' ? '' : stripOpening(c.reply, L);
      const prev3 = us.slice(-3).map((h) => String(h.body ?? ''));
      const plain = at === 'quoted' ? fixed('book_next', L) : null;
      const body = said && !prev3.some((p) => nearSame(p, said)) ? said : plain && !prev3.some((p) => p.includes(plain)) ? plain : null;
      if (thin && !(said && body === said)) {
        // the next step stands as it was
      } else if (body) {
        if (thin) answers.splice(0, 1);
        answers.push({ seq: 1, kind: 'text', body, payload: {}, source_card_ids: [] });
        final = { ...final, transitions: [...final.transitions, 'T79'] };
      } else if (phase !== 'waiting' && (c === 'guard' || c === 'error' || !((deps.now?.() ?? Date.now()) - lastAt < 2 * 60_000))) {
        // (H11, Ahmed 24 Nov 2026: a text identical to one of the last 2 minutes is dropped, never a hand-off — 30 Dec 2026: but a message
        // written after our reply whose own sentence could not be written is the team's, however soon it came: never silence)
        if (!noticeOpen) answers.push({ seq: 1, kind: 'text', body: fixed('handoff', L), payload: {}, source_card_ids: [], notice: true, handoff: true });
        note = note ?? handoffNote({ intent: 'question', slots: publicFields(f), stopped: final.next }, 'لا جديد يُقال — للفريق');
        final = { ...final, next: 'human', reason: 'repeat', transitions: [...final.transitions, 'T46'] };
      }
    }
  }
  // 29 Dec 2026 (Ahmed — one question per reply: 19f6aea6, 9ce72862, f18083d3 «أي باقة تفضّل؟» then «أي باقة تناسبك؟», 952c0531): the question a
  // composed answer ends with goes when our own question follows it in the same reply
  for (let i = answers.length - 1; i >= 0; i--) {
    const m = answers[i];
    if (!m.composed) continue;
    const later = answers.slice(i + 1).filter((x) => !x.handoff && !x.notice);
    if (later.some((x) => x.payload?.package_question)) m.body = dropTrailingAsk(m.body, /باق|تنسيق|package|pakej|paket/i);
    if (m.composed === 'answer' && later.some((x) => Array.isArray(x.payload?.buttons) || /[؟?]/.test(x.body))) m.body = dropTrailingAsk(m.body);
    if (!m.body) answers.splice(i, 1);
  }
  // the review of 7 Dec 2026 (ec38c6c4): one hand-off notice per turn — the last one decided stands
  {
    const idx = answers.map((m, i) => (m.handoff && m.notice ? i : -1)).filter((i) => i >= 0);
    if (idx.length > 1) for (const i of idx.slice(0, -1).reverse()) answers.splice(i, 1);
  }
  // an answer followed by the hand-off notice is ONE message (H6 gaps, Ahmed 14 Nov 2026): the answer, then the notice
  for (let i = 0; i + 1 < answers.length; i++) {
    const a = answers[i];
    const b = answers[i + 1];
    if (!a.notice && !a.handoff && a.kind === 'text' && b.handoff && b.kind === 'text') {
      answers.splice(i, 2, { ...a, body: `${a.body}\n\n${b.body}`, payload: { ...a.payload, ...b.payload, handoff: true } });
    }
  }
  // 30 Dec 2026 (Ahmed — 450fcd86: a price question in a conversation waiting for the team was dropped as a repeat and nothing went out):
  // THE LAST WORD. Whatever was dropped above — a repeat, a refusal of the guard, no action at all — and whatever the state, a reply turn
  // holding a real guest message sends the next useful line: the answer again, else the question still open, else the approved line of the
  // team. Only a reaction, a bare thank-you or «ok», an edit or a deletion end without a reply (context.ts maySilence), and an unopenable
  // event right beside a message we can read, answered by that message's own turn (Ahmed, 29 Dec 2026)
  if (!answers.length && turnKind === 'reply' && (ev.type === 'guest' || ev.type === 'tap') && !maySilence(msgs) && final.reason !== 'unsupported_beside'
    && !robotTurn(msgs, texts, (claim.history ?? []) as Json[])) {
    const us = ((claim.history ?? []) as Json[]).filter((h) => h.author === 'us').map((h) => String(h.body ?? ''));
    const f = (final.draft_patch?.fields ?? lastPatch?.fields ?? draft?.fields ?? {}) as Record<string, unknown>;
    const stay = draft?.kind === 'stay' || final.draft_patch?.kind === 'stay';
    const at = final.next === 'human' ? final.resume_state ?? conv.state_before_human ?? null : final.next;
    const acts = new Set(final.actions.map((a) => a.type));
    const cards = draftQuote && stay ? (draftQuote as DraftQuote).cards : [];
    const wants = ev.type === 'guest' && !!u && (roomPriceAsked(u, ev.flags) || ev.flags?.bare_price === true);
    const ack = final.actions.find((a) => a.type === 'team_ack') as Extract<Action, { type: 'team_ack' }> | undefined;
    const add = final.actions.find((a) => a.type === 'handoff_add') as Extract<Action, { type: 'handoff_add' }> | undefined;
    // a word for the team (a request added to theirs, a greeting, «ما زلت أنتظر») is answered by the team's line alone — never by a question of ours
    const forTeam = !!add || !!ack;
    const lines: { body: string; payload?: Record<string, unknown>; team?: boolean }[] = [];
    // the answer: the prices or the cards already in front of the guest
    if (!forTeam && cards.length && (wants || acts.has('price_repeat') || acts.has('stay_prices'))) {
      const one = typeof f.room_type === 'string' && f.room_type !== 'any' ? cards.filter((c) => c.room === f.room_type) : [];
      lines.push({ body: totalsText(one.length ? one : pageOf(cards, 0), f), payload: { prices: true } });
    }
    if (!forTeam && cards.length && (acts.has('send_room_cards') || acts.has('quote')) && at === 'quoted') lines.push({ body: fixed('cards_again', L) });
    // the question still open: the dates first, then what the stay still needs
    const missing = stay ? bookingMissing(f, unit.kind) : [];
    if (!forTeam && missing.length && (at === 'collecting' || acts.has('ask') || acts.has('dates_question'))) {
      const nights = Number(f.nights ?? 0) > 0;
      const k = missing[0] === 'dates' ? (nights ? 'ask_again_arrival' : 'ask_again_dates') : missing[0] === 'departure' ? 'ask_again_departure' : missing[0] === 'adults' ? 'ask_again_adults'
        : missing[0] === 'branch' ? 'ask_again_branch' : missing[0] === 'breakfast' ? 'ask_again_breakfast' : missing[0] === 'child_ages' ? 'ask_again_ages' : null;
      if (k) lines.push({ body: fixed(k, L, k === 'ask_again_dates' || k === 'ask_again_arrival' ? exampleDates(claim.today, L) : {}) });
    } else if (!forTeam && wants && !cards.length && !stay && !(f.check_in && f.check_out)) lines.push({ body: fixed('ask_dates_free', L) });
    if (!forTeam && at === 'quoted' && cards.length) lines.push({ body: fixed('book_next', L) });
    // the team's line: «أضفنا ذلك إلى طلبك…» for what adds to the request, else «ما زال طلبك…» — here also within the hour (Ahmed, 30 Dec 2026)
    if (final.next === 'human' && (phase === 'waiting' || noticeOpen)) {
      const still = fixed('still_waiting', L);
      const sorry = `${fixed('wait_apology', L)} ${still}`;
      const adds = (!!add && add.reason !== 'human_request') || ack?.kind === 'added';
      const team = adds ? [fixed('handoff_added', L), still, sorry] : ack?.kind === 'sorry' ? [sorry, still] : [still, sorry];
      lines.push(...team.map((body) => ({ body, team: true })));
    } else if (final.next === 'human') lines.push({ body: fixed('handoff', L), team: true });
    else lines.push({ body: fixed('how_help', L) }, { body: fixed('ask_question', L) });
    // never the line of one of our last three messages (without the greeting line above it), nor — when each of them went — the very last one
    const said = us.slice(-3).map((x) => [normDates(x), normDates(x.slice(x.indexOf('\n') + 1))]);
    const pickLine = lines.find((x) => !said.some((y) => y.includes(normDates(x.body)))) ?? lines.find((x) => !(said[said.length - 1] ?? []).includes(normDates(x.body))) ?? lines[lines.length - 1];
    answers.push({ seq: 1, kind: 'text', body: pickLine.body, payload: { ...(pickLine.payload ?? {}), last_word: true }, source_card_ids: [], ...(pickLine.team ? { notice: true } : {}) });
    final = { ...final, transitions: [...final.transitions, 'T80'] };
  }
  answers.forEach((m, i) => {
    m.seq = i + 1;
    delete m.handoff;
    delete m.composed;
  });
  // H9 fix 3 (Ahmed, 17 Nov 2026): a guest annoyed with the conversation — one short apology before the fix (copy.md §2)
  // 26 Dec 2026 (Ahmed): a guest still waiting for an answer — «نعتذر عن الانتظار.», never «سوء الفهم»
  if (final.apology && answers.length && !final.transitions.includes('T21')) {
    answers[0] = { ...answers[0], body: `${fixed(final.apology === 'wait' ? 'wait_apology' : 'apology', L)}\n${answers[0].body}` };
  }
  // the first reply of an episode opens with the greeting line (copy.md §1), added by code; a salaam in the guest's Arabic
  // message opens it with «وعليكم السلام» (copy.md §1.5, Ahmed 14 Nov 2026) — on the first reply and later in the episode
  const salaam = isExtra(L) ? texts.some(latinSalaam) : L === 'ar' && texts.some(hasSalaam);
  // H9: the answer to the departure check is not a new conversation — its fixed reply has no greeting line
  const departureTurn = final.transitions.includes('T39') || final.transitions.includes('T40');
  // 26 Dec 2026 (3cd67b52, be80f91f): the first reply to an ad is at most two messages — the packages' answer and one question,
  // or the answer and the first room card («غرف أخرى» beside its button)
  if (conv.first_reply && ctx.ad && answers.length > 2 && (pkAsked || final.transitions.includes('T57') || final.transitions.includes('T67') || (u?.topics ?? []).includes('offers'))) {
    const at = final;
    const two = twoMessages(answers, (n) => moreButton(draftIdFor(at), n, versionFor(at), L));
    answers.splice(0, answers.length, ...two);
    answers.forEach((m, i) => { m.seq = i + 1; });
  }
  // 2 Jan 2027 (Ahmed): a lost item, «ما حجزت», an arrival time and the contract's link are answered as they are — no welcome over them
  const plainTurn = final.transitions.some((x) => ['T92', 'T93', 'T94', 'T95'].includes(x));
  if (conv.first_reply && answers.length && !departureTurn && !plainTurn && phase !== 'resume') {
    const g0 = greeting(unit.persona as Persona, L, unitName(deps.content, unit, L), claim.guest?.first_name ?? null);
    answers[0] = { ...answers[0], body: withGreeting(salaam ? salaamGreeting(g0, L) : g0, answers[0].body) };
  } else if (salaam && answers.length) {
    const b = answers[0].body;
    answers[0] = { ...answers[0], body: b === fixed('how_help', L) ? fixed('salaam_how_help', L) : `${fixed('salaam_line', L)}\n${b}` };
  }
  // «يرد تلقائيًا» (H6 pass 5, Ahmed 15 Nov 2026): every reply goes at once — no drafts in a licensed unit. A topic held
  // «للفريق دائمًا» (blocked) never reaches here: decide hands it off (its notice goes); «بموافقة الفريق» is the unit's own
  // mode, where the database holds every reply for one tap (hub_turn_finish)
  // 1 Jan 2027 (Ahmed — several rooms handed over, the price asked again and answered, and the conversation left the queue): while the team
  // holds a request only it can arrange, an answer of ours settles nothing — it is marked like the notice, so the queue keeps the
  // conversation (internal.hub_wait_verdict); a booking made here does settle it
  if (final.next === 'human' && phase === 'waiting' && TEAM_ARRANGES.has(String(conv.human_reason ?? '')) && !finish.booking && !answers.some((m) => m.payload?.summary)) {
    for (const m of answers) m.handoff = true;
  }
  // … and a line that promises the team always puts the conversation with the team, whatever step wrote it
  if (turnKind === 'reply' && final.next !== 'human' && final.next !== 'closed') {
    const said = answers.filter((m) => promisesTeam(m.body));
    if (said.length) {
      for (const m of said) Object.assign(m, { notice: true, handoff: true });
      const f = (final.draft_patch?.fields ?? draft?.fields ?? {}) as Record<string, unknown>;
      note = note ?? handoffNote({ intent: u?.intents?.[0] ?? 'other', slots: publicFields(f), stopped: final.next }, lastAction);
      final = { ...final, resume_state: final.next, next: 'human', reason: finish.cancel_request ? 'cancel_booking' : f._routed && f._route === 'reception' ? 'multi_room' : 'handoff', transitions: [...final.transitions, 'T89'] };
    }
  }
  const licensed = replyLicence(finish.topics, claim.licences ?? {}) !== 'blocked' || final.next === 'human' || cancelOffered;
  finish.messages = answers.map((m) => ({ ...m, licensed: claim.turn.mode === 'live' && licensed }));
  finish.state = final.next;
  finish.reason = final.reason;
  finish.priority = final.priority;
  finish.failed = final.failed;
  finish.out_of_scope_inc = final.out_of_scope_inc;
  // H8: the draft keeps its id (a new one is created with the id its buttons already carry) and the quote of this turn
  const patch = final.draft_patch ?? lastPatch;
  if (quoteChanged && draftQuote && !replaced && !final.draft_replace) {
    if (sumsBefore && !draftQuote.sums) draftQuote = { ...draftQuote, sums: sumsBefore };
    if (chosenBefore && !draftQuote.chosen && sameQuoteKey(draftQuote.key, keyBefore) && draftQuote.cards.some((c) => c.room === chosenBefore.room && c.total === chosenBefore.total)) draftQuote = { ...draftQuote, chosen: chosenBefore };
  }
  finish.draft = patch ? { id: (draft && !replaced) ? draft.id : (newDraftId ??= crypto.randomUUID()), kind: patch.kind, fields: patch.fields, ...(quoteChanged ? { quote: draftQuote } : {}) } : null;
  finish.draft_close = final.draft_close ?? null;
  finish.draft_replace = replaced || (final.draft_replace ?? false);
  if (noCover.length) finish.no_cover = noCover;
  finish.tags_add = conflictNote ? [...(final.tags_add ?? []), 'price_conflict'] : final.tags_add;
  // 24 Dec 2026 (Ahmed — the tour request was ignored): an extra request with no hand-off this turn is written in the thread for
  // the team now; it stays on the draft and is in every later hand-off note
  if (u?.extra_request && !note && claim.turn.kind !== 'tag') note = `طلب إضافي من الضيف: ${u.extra_request}`;
  // 1 Jan 2027: what a file says, for the team — in the conversation's internal note only
  if (prep.route?.note && turnKind === 'reply') note = note ? `${prep.route.note}\n${note}` : prep.route.note;
  finish.note = conflictNote ? (note ? `${note}\n${conflictNote}` : conflictNote) : note;
  finish.unanswered = unanswered;
  // H6c: «مع الفريق» split in two — the flow under a waiting hand-off, a resumed turn, an addition to the hand-off
  // H10: a tap on the alternatives offer resumes the assistant too (the offer came from us)
  // 26 Dec 2026: a greeting, a staff member's name or «ما زلت أنتظر» never takes the conversation back from the team
  const keepsTeam = (final.transitions.includes('T65') || final.transitions.includes('T97')) && final.next === 'human' && phase === 'resume';
  finish.resumed = (phase === 'resume' && !keepsTeam) || final.resumed === true;
  finish.resume_state = final.resume_state ?? null;
  finish.handoff_add = handoffAdd;
  if (phase === 'resume' && final.next !== 'human') finish.reason = final.reason ?? 'resume';
  // the staff alert of a NEW hand-off: its «المطلوب» line (Haiku, prompts.md §8 — checked, else the code's line from the
  // reason) and the booking ref or room the guest gave; never in a test run (no alert reaches a team)
  // H7: a media hand-off's line is the code's (copy.md §5.2) or the problem photo's checked line — no model call, also in a
  // test run (the lab grades it; no alert reaches a team in test mode)
  if (final.next === 'human' && prep.route) finish.handoff_summary = prep.route.summary;
  // H11: the extension's staff alert «تمديد — الضيف في يوم المغادرة» with the date the guest gave
  if (final.next === 'human' && final.reason === 'extension') {
    const m = extendUntil ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(extendUntil) : null;
    const till = m ? ` — حتى ${Number(m[3])}/${Number(m[2])}/${m[1]}` : '';
    // 2 Jan 2027: the room, the nights and the price quoted, or that the room is not free
    finish.handoff_summary = extendNote
      ? `تمديد — ${extendNote.extend_room}${till} (${nightsText(Number(extendNote.extend_nights), 'ar')}) — ${extendNote.extend_total ?? extendNote.extend_state}`.slice(0, 120)
      : `تمديد — الضيف في يوم المغادرة${till}`;
  }
  // 2 Jan 2027: a lost item — what it is, in the alert itself
  if (final.next === 'human' && final.reason === 'lost_item') {
    const item = ev.type === 'guest' ? ev.flags?.lost_info?.item ?? null : null;
    finish.handoff_summary = `مفقودات${item ? ` — ${item.replace(/https?:\S+|\d{5,}/g, '').trim()}` : ''}`.slice(0, 120);
  }
  // 19 Nov 2026 (Ahmed): a package order for the other branch goes to that branch's reception — hub_turn_finish moves the
  // conversation to that branch's unit before the NEW hand-off (never in a test run); the replies still leave from the
  // number the guest wrote to. Also in a test run, so the lab grades it.
  if (final.next === 'human' && final.reason === 'package_order' && (conv.state !== 'human' || phase === 'resume')) {
    const f = (final.draft_patch?.kind === 'package' ? final.draft_patch.fields : {}) as Record<string, unknown>;
    if ((f.branch === 'airport-road' || f.branch === 'shafa-road') && (unit.kind !== 'branch' || unit.branch !== f.branch)) finish.handoff_branch = f.branch;
  }
  if (final.next === 'human' && claim.turn.mode !== 'test') {
    finish.handoff_ref = refOrRoom(u?.booking_ref ?? null, texts);
    const newHandoff = conv.state !== 'human' || phase === 'resume';
    const line = (note ?? '').split(String.fromCharCode(10))[0];
    if (final.reason === 'extension' && (finish.handoff_summary ?? '').startsWith('تمديد')) {
      // H11: the extension with its date (no model call) and the Nazeel booking number
      const nz = draft?.kind === 'extend' && draft.fields.nazeel_ref ? String(draft.fields.nazeel_ref) : ctx.departure?.ref ? String(ctx.departure.ref) : null;
      if (nz) finish.handoff_ref = `نزيل ${nz}`.slice(0, 40);
    } else if (final.reason === 'lost_item') {
      // (the line above — no model call)
    } else if (departureTurn && ctx.departure) {
      // H9: the extension's staff alert — «يطلب تمديد الإقامة» and the Nazeel booking number (no model call)
      finish.handoff_summary = 'يطلب تمديد الإقامة';
      finish.handoff_ref = ctx.departure.ref ? `نزيل ${ctx.departure.ref}`.slice(0, 40) : finish.handoff_ref;
    } else if (final.reason === 'package_order') {
      // 18 Nov 2026: a package order's staff alert — the package, the branch and the occasion's date (no model call)
      const f = (final.draft_patch?.kind === 'package' ? final.draft_patch.fields : {}) as Record<string, unknown>;
      finish.handoff_summary = packageAlertLine(f);
    } else if (!prep.route && newHandoff && texts.length && line) {
      const model = String(models.understand ?? 'claude-haiku-5-5');
      const r = await deps.model({ layer: 'summary', model, system: summarySystem(), user: summaryUser(line, texts) });
      record('summary', model, r);
      if (r.ok && summaryOk(r.text, [...texts, line], deps.forbidden ?? claim.forbidden ?? [])) finish.handoff_summary = cleanSummary(r.text);
    }
  }
  // answered: a composed answer went into the reply (a mixed message's answer included); gap: «لم أعرف الإجابة» was fed
  finish.decision = { actions: final.actions.map((a) => a.type), chat: (final.actions.find((a) => a.type === 'chat') as Extract<Action, { type: 'chat' }> | undefined)?.mode ?? null, next: final.next, reason: final.reason ?? null, transitions: final.transitions, answered, gap: unanswered.length > 0, ...(phase ? { phase } : {}) };
  return out;
}

/** the step the guest is at: while the team is awaited, the one the conversation stood at before the hand-off */
const stepOf = (conv: Json): string => String(conv.state === 'human' ? conv.state_before_human ?? '' : conv.state ?? '');
/** 1 Jan 2027: is this turn a booking step (a booking button, or what is typed in its place), and how many of the last hour's messages were? */
async function bookingSteps(claim: Json, msgs: Json[], deps: Deps): Promise<{ now: boolean; before: number }> {
  const d = claim.draft?.kind === 'stay' ? { id: String(claim.draft.id), version: Number(claim.draft.version), fields: claim.draft.fields ?? {}, quote: claim.draft.quote } : null;
  const at = stepOf(claim.conversation);
  const is = (button: unknown, body: unknown, state: string) => bookingButton(typeof button === 'string' ? button : null) || (!!d && typeof body === 'string' && !!typedTap(body, d, state));
  const now = msgs.length > 0 && msgs.every((m) => is(m.payload?.button_id, m.body, at));
  const rows = await (deps.lastHour?.() ?? Promise.resolve(null)).catch(() => null);
  const said = rows ?? ((claim.history ?? []) as Json[]).filter((h) => h.author === 'guest').map((h) => ({ body: h.body, button_id: h.button_id }));
  return { now, before: said.filter((m) => is(m.button_id, m.body, 'quoted')).length };
}

/** 29 Dec 2026: the answer to «هل العدد {count} هو عدد الغرف أم عدد الضيوف؟» typed instead of tapped */
function countButtonForText(read: string[], draft: Json, history: Json[] | null | undefined): string | null {
  const n = Number(draft?.fields?._count ?? 0);
  const last = (history ?? []).slice(-1)[0];
  if (!(n >= 2) || read.length !== 1 || last?.author !== 'us') return null;
  const t = normDates(read[0]).replace(/[^\p{L}\s]/gu, ' ').trim();
  if (!t || t.split(/\s+/).length > 3) return null;
  if (/غرف|rooms?|kamar|bilik/i.test(t)) return `hubc:rooms:${n}`;
  return /ضيوف|ضيف|اشخاص|شخص|نفر|انفار|افراد|guests?|people|persons?|tamu|tetamu|orang/i.test(t) ? `hubc:guests:${n}` : null;
}
/** the intents a package question or order comes with (18 Nov 2026) */
const PACKAGE_INTENTS = new Set<string>(['offer_question', 'package_order', 'price_question', 'facility_question']);
const BRANCH_LINE: Record<string, string> = { 'airport-road': 'طريق المطار', 'shafa-road': 'طريق الشفا' };
/** the staff alert line of a package order (hub_staff_alert {{5}} «المطلوب», ≤ 120): the package, the branch, the date in
 *  Western digits, the room booking — from the order's fields, never the guest's words */
export function packageAlertLine(f: Record<string, unknown>): string {
  const pk = typeof f.package === 'string' && f.package.trim() ? f.package.trim().slice(0, 30) : 'باقة مناسبات';
  // 19 Nov 2026 (Ahmed): an occasion today is said first — reception checks whether it can be arranged today
  const parts = [`${f.same_day === true ? 'طلب باقة لنفس اليوم: ' : 'طلب '}${/^(?:ال)?باق/.test(pk) ? pk : `الباقة ${pk}`}`];
  parts.push(typeof f.branch === 'string' && BRANCH_LINE[f.branch] ? `فرع ${BRANCH_LINE[f.branch]}` : 'الفرع لم يُحدد');
  parts.push(typeof f.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(f.date) ? `بتاريخ ${f.date}` : 'التاريخ لم يُحدد');
  if (f.has_room_booking === true) parts.push('لديه حجز غرفة');
  else if (f.has_room_booking === false) parts.push('بلا حجز غرفة');
  return parts.join(' — ').slice(0, 120);
}

/** 24 Dec 2026: the room types of the dashboard as the machine reads them (S14 and the group's size) */
export function roomFacts(rows: { key: string; branch: string; bookable: boolean; capacity: number }[]): { room_sites?: Record<string, { exists: string[]; bookable: string[] }>; max_capacity?: number } {
  if (!rows.length) return {};
  const sites: Record<string, { exists: string[]; bookable: string[] }> = {};
  for (const r of rows) {
    const s = (sites[r.key] ??= { exists: [], bookable: [] });
    if (!s.exists.includes(r.branch)) s.exists.push(r.branch);
    if (r.bookable && !s.bookable.includes(r.branch)) s.bookable.push(r.branch);
  }
  const caps = rows.filter((r) => r.bookable).map((r) => Number(r.capacity)).filter((x) => x > 0);
  return { room_sites: sites, ...(caps.length ? { max_capacity: Math.max(...caps) } : {}) };
}
/** the message gives something of a stay or a group (rooms, guests, dates, a type) */
const stayDetails = (u: Understanding): boolean => !!(u.rooms_count || u.adults || u.check_in || u.check_out || u.nights || (u.room_type && u.room_type !== 'any') || (u.dates_read && u.dates_read.status !== 'none'));

/** a request's details without the machine's own keys (_asks, _routed, _route, _ref, _umrah) */
export function publicFields(f: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(f).filter(([k, v]) => !k.startsWith('_') && v !== null && v !== undefined && v !== ''));
}

/** the website's booking link (copy.md §4.0): from the card «روابط الموقع» (k-website-links), else the site's own address */
/** a breakfast question in the guest's words (item 4, 6 Dec 2026) — the Settings' fact joins the answer's sources */
export const JACUZZI_WORDS = /\bspa[\s-]*pools?\b|\bhot[\s-]*tubs?\b|\bwhirl[\s-]*pools?\b|\bjac+uz+i\b|جاكوزي|جاكوزى/i;
export const BREAKFAST_WORDS = /إفطار|افطار|الفطور|فطور|فطار|بوفيه|بوفية|breakfast|buffet/i;
/** 30 Dec 2026 (952c0531 — a stay on 3 January answered with December's 20 instead of 25): the published FAQ states the breakfast price in
 *  effect TODAY; beside the price of the guest's own dates it is the wrong one — its price clauses are left out, the rest stays */
export function undatedBreakfast(k: Json): Json {
  const AMOUNT = /\d+(?:\.\d+)?\s*(?:ريال|SAR)|SAR\s*\d/;
  const faq = ((k.faq ?? []) as Json[]).map((x) => {
    const a = String(x.a ?? '');
    const said = a.split(/(?<=[.؟?!])\s+/).map((p) => {
      const at = p.search(AMOUNT);
      if (at < 0 || !(x.key === 'breakfast' || BREAKFAST_WORDS.test(p))) return p;
      const cut = Math.max(...['،', ',', '؛', ';'].map((c) => p.lastIndexOf(c, at)));
      return cut > 0 ? `${p.slice(0, cut).trim()}.` : '';
    }).filter(Boolean).join(' ');
    return said === a ? x : { ...x, a: said };
  });
  return { ...k, faq: faq.filter((x) => String(x.a ?? '').trim()) };
}

export function bookingUrl(k: { cards: Json[] }, L: Lang): string {
  const all = (k?.cards ?? []).map((c) => `${c.text ?? ''} ${c.text_ar ?? ''} ${c.text_en ?? ''}`).join(' ');
  const want = L !== 'ar' ? /https:\/\/armadaresidence\.com\/en\/booking\/?/ : /https:\/\/armadaresidence\.com\/booking\/?/;
  const m = want.exec(all);
  return m ? m[0] : L !== 'ar' ? 'https://armadaresidence.com/en/booking/' : 'https://armadaresidence.com/booking/';
}

/** in live mode, a message waits for one tap unless its topics are licensed (the database decides with `licensed`) */
export const isLive = (mode: string) => mode === 'live';

// ═══════════════════════════════════════════ H7: voice notes and images ═══════════════════════════════════════════

export interface MediaPrep {
  /** the turn's text: typed messages, transcripts, captions and the readings of resolved images, in order */
  texts: string[];
  /** the captions of the turn's images (a problem photo's acknowledgement reads them) */
  captions: string[];
  /** a voice note / image the turn hands to the team instead of answering */
  route: MediaRoute | null;
  /** the ids of the media messages handled here (no longer «media» for the kind rules) */
  resolved: Set<string>;
  /** a sticker read like an emoji (only with «الصور» on) */
  sticker: boolean;
  /** 1 Jan 2027: a CV among the turn's files (copy.md §4.20 — no hand-off) */
  cv: boolean;
}

/** the order in which a hand-off route wins: an identity or payment image over a problem photo over a failure */
const ROUTE_RANK: Record<MediaRoute['reason'], number> = { id_document: 4, problem_photo: 3, booking_status: 2.5, media: 1.5, voice_failed: 2, image_failed: 2, voice_too_long: 1, voice_capped: 1 };

/**
 * Each voice note (with «الفويس» on) → the file → its length → the 5-minute rule and the unit's daily minutes →
 * gpt-transcribe → the transcript is the guest's text; each image (with «الصور» on) → the file → ONE vision call that
 * classifies it first. The results go to finish.media (stored by hub_turn_finish: the transcript, the length, the category —
 * never a reading) and finish.audio (the minutes, counted apart from the Claude budget). Never throws.
 */
export async function prepareMedia(
  claim: Json, msgs: Json[], deps: Deps, finish: Finish, record: (layer: Layer, model: string, r: ModelResult) => void, L: Lang,
): Promise<MediaPrep> {
  const gate = mediaGate(claim);
  const out: MediaPrep = { texts: [], captions: [], route: null, resolved: new Set(), sticker: false, cv: false };
  const results: MediaResult[] = [];
  const models = claim.settings?.models ?? {};
  const forbidden: string[] = deps.forbidden ?? claim.forbidden ?? [];
  let left = gate.voice_left_seconds ?? 0;
  const setRoute = (r: MediaRoute) => {
    if (!out.route || ROUTE_RANK[r.reason] > ROUTE_RANK[out.route.reason]) out.route = r;
  };
  const voiceFail = (id: string, status: MediaResult['status'], seconds: number | null = null) => {
    results.push({ id, kind: 'audio', status, seconds });
    setRoute({ reason: 'voice_failed', summary: mediaLine('voice_failed') });
  };
  for (const m of msgs) {
    const kind = String(m.kind);
    const body = String(m.body ?? '').trim();
    if (kind === 'audio' && gate.voice && deps.media) {
      out.resolved.add(m.id);
      // a retried turn: the note was transcribed already (hub_messages.transcript)
      if (typeof m.transcript === 'string' && m.transcript.trim()) {
        out.texts.push(m.transcript.trim());
        continue;
      }
      const f = await deps.media.load(m).catch(() => null);
      if (!f || !f.bytes.length) {
        voiceFail(m.id, 'failed_download');
        continue;
      }
      const len = audioSeconds(f.bytes, f.mime);
      const secs = Math.round(len.seconds * 100) / 100;
      if (len.seconds > VOICE_MAX_SECONDS) {
        results.push({ id: m.id, kind: 'audio', status: 'too_long', seconds: secs });
        setRoute({ reason: 'voice_too_long', summary: mediaLine('voice_too_long') });
        continue;
      }
      if (len.seconds > left) {
        results.push({ id: m.id, kind: 'audio', status: 'voice_capped', seconds: secs });
        setRoute({ reason: 'voice_capped', summary: mediaLine('voice_capped') });
        continue;
      }
      const model = String(models.transcribe ?? TRANSCRIBE_MODEL);
      const tr = await deps.media.transcribe(f, { model, languages: claim.settings?.extra_languages === true ? [...VOICE_LANGUAGES, 'ms', 'id'] : VOICE_LANGUAGES, prompt: TRANSCRIBE_PROMPT }).catch(
        (): TranscribeResult => ({ ok: false, text: '', languages: [], seconds: null, latency_ms: 0, error: 'other' }));
      const billed = Math.max(0, Number(tr.seconds ?? len.seconds) || 0);
      (finish.audio ??= []).push({ model, seconds: Math.round(billed * 100) / 100, ok: tr.ok, ...(tr.error ? { error: tr.error } : {}) });
      if (!tr.ok) {
        voiceFail(m.id, 'failed_transcribe', secs);
        continue;
      }
      left -= billed;
      const v = transcriptVerdict(tr);
      if (!v.ok) {
        voiceFail(m.id, v.status, secs);
        continue;
      }
      const transcript = tr.text.trim().slice(0, 8000);
      results.push({ id: m.id, kind: 'audio', status: 'transcribed', transcript, seconds: secs, language: v.language });
      out.texts.push(transcript);
      continue;
    }
    if (kind === 'image' && gate.images && deps.media) {
      out.resolved.add(m.id);
      if (body) out.captions.push(body);
      // a recorded classification (undefined = none recorded: the real vision call)
      let vis: Vision | null | undefined = deps.media.classify ? await deps.media.classify(m).catch(() => null) : undefined;
      if (vis === undefined) {
        vis = null;
        const f = await deps.media.load(m).catch(() => null);
        if (!f || !f.bytes.length) {
          results.push({ id: m.id, kind: 'image', status: 'failed_download' });
          setRoute({ reason: 'image_failed', summary: mediaLine('image_failed') });
          continue;
        }
        const mime = /^image\/(jpeg|png|webp|gif)$/.test(f.mime) ? f.mime : null;
        // Claude reads JPEG, PNG, WebP and GIF of at most 5 MB
        if (mime && f.bytes.length <= 5 * 1024 * 1024) {
          const model = String(models.vision ?? models.understand ?? 'claude-haiku-5-5');
          const r = await deps.model({ layer: 'vision', model, system: visionSystem(), user: visionUser(body, claim.conversation?.language ?? L),
            images: [{ media_type: mime, data: b64(f.bytes) }] });
          record('vision', model, r);
          if (r.ok) vis = parseVision(r.text);
        }
      }
      if (!vis) {
        results.push({ id: m.id, kind: 'image', status: 'failed_vision' });
        setRoute({ reason: 'image_failed', summary: mediaLine('image_failed') });
        continue;
      }
      results.push({ id: m.id, kind: 'image', status: 'classified', category: vis.category });
      if (SENSITIVE.has(vis.category)) {
        // an identity or payment image: the team, nothing read or kept from it, never to compose; the caption stays out too
        setRoute({ reason: 'id_document', summary: mediaLine('id_document') });
        continue;
      }
      if (vis.category === 'problem') {
        setRoute({ reason: 'problem_photo', priority: 'high', ack: true, summary: problemLineOk(vis.problem_line, forbidden) ? vis.problem_line : mediaLine('problem_photo') });
        continue;
      }
      // a screenshot, a room or place, anything else: read with the caption and the conversation (the understanding decides;
      // an unclear one gets one clarifying question)
      if (body) out.texts.push(body);
      const line = imageLine(vis, claim.conversation?.language === 'en' ? 'en' : baseOf(L));
      if (line) out.texts.push(line);
      else if (!body) out.texts.push(L === 'ar' ? '[أرسل الضيف صورة]' : '[The guest sent a photo]');
      continue;
    }
    if (kind === 'document') {
      // 1 Jan 2027 (Ahmed — a PDF answered with «we can't open it»): read like an image, behind the same switch; whatever it is, the guest is
      // never asked to write it again
      out.resolved.add(m.id);
      const other = (status: MediaResult['status'] | null, key: 'doc_other' | 'doc_failed', line = '') => {
        if (status) results.push({ id: m.id, kind: 'document', status, ...(status === 'classified' ? { category: 'other' as const } : {}) });
        if (body) out.texts.push(body);
        setRoute({ reason: 'media', summary: mediaLine(key), note: `ملف أرسله الضيف: ${line || 'لم يُقرأ محتواه — يرجى فتحه من المحادثة.'}` });
      };
      if (!gate.images || !deps.media) {
        other(null, 'doc_failed');
        continue;
      }
      let doc: DocumentRead | null | undefined = deps.media.readDocument ? await deps.media.readDocument(m).catch(() => null) : undefined;
      if (doc === undefined) {
        doc = null;
        const f = await deps.media.load(m).catch(() => null);
        if (!f || !f.bytes.length) {
          other('failed_download', 'doc_failed');
          continue;
        }
        const type = f.bytes.length <= DOCUMENT_MAX_BYTES ? documentKind(f) : null;
        const words = type === 'docx' ? await docxText(f.bytes).catch(() => '') : '';
        if (type === 'pdf' || words) {
          const model = String(models.vision ?? models.understand ?? 'claude-haiku-5-5');
          const r = await deps.model({ layer: 'vision', model, system: documentSystem(), user: documentUser(body, claim.conversation?.language ?? L, words || null),
            ...(type === 'pdf' ? { documents: [{ data: b64(f.bytes) }] } : {}) });
          record('vision', model, r);
          if (r.ok) doc = parseDocument(r.text);
        }
      }
      if (!doc) {
        other('failed_vision', 'doc_failed');
        continue;
      }
      if (doc.category === 'id_document' || doc.category === 'payment') {
        results.push({ id: m.id, kind: 'document', status: 'classified', category: doc.category });
        setRoute({ reason: 'id_document', summary: mediaLine('id_document') });
        continue;
      }
      if (doc.category === 'other') {
        other('classified', 'doc_other', problemLineOk(doc.summary, forbidden) ? doc.summary : '');
        continue;
      }
      results.push({ id: m.id, kind: 'document', status: 'classified', category: 'other' });
      if (body) out.texts.push(body);
      if (doc.category === 'cv') out.cv = true;
      else setRoute({ reason: 'booking_status', summary: mediaLine('doc_booking'), note: bookingNote(doc.booking) });
      continue;
    }
    if (kind === 'sticker' && gate.images) {
      out.resolved.add(m.id);
      out.sticker = true;
      continue;
    }
    if (body) out.texts.push(body);
  }
  // an identity or payment image never lets its turn's words reach compose (only the hand-off notice goes)
  if (out.route?.reason === 'id_document') out.texts = [];
  if (results.length) finish.media = results;
  return out;
}

/** the words of a Word file (.docx): its main part's text runs, a line per paragraph */
export async function docxText(bytes: Uint8Array): Promise<string> {
  const parts = await unzip(bytes, (n) => n === 'word/document.xml');
  const xml = parts.get('word/document.xml') ?? '';
  return xml.replace(/<w:p[ >]/g, '\n$&').replace(/<w:tab\/>/g, ' ').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ').replace(/\n\s*/g, '\n').trim().slice(0, 9000);
}

/** base64 of bytes (no Buffer: Deno and Node alike) */
export function b64(bytes: Uint8Array): string {
  let s = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode(...bytes.subarray(i, i + CH));
  return btoa(s);
}
