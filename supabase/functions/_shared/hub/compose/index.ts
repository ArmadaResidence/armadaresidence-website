/**
 * Guest Hub — layer 3, «compose» (session H5, 14 Nov 2026; spec §2.4; docs/guest-hub/prompts.md §2–§5).
 * The system prompt is prompts.md §2.1 as written, its {unit_name}, {language} and {tone_line} filled by code; the user
 * message is built by code with the PAYLOAD of §2.2; the few-shot examples are §2.3's. The model answers
 * {"reply", "used_card_ids", "unanswered"}; this module parses it. The greeting is added by code in front of the first
 * reply of an episode (copy.md §1), never by the model. Also the suggested replies (§3) and the translation (§4).
 */
import text from '../text.generated.json' with { type: 'json' };
import type { Payload } from '../sources/index.ts';
import { isExtra, languageBlock, type Lang } from '../lang.ts';
import { scrub } from '../understand.ts';

// deno-lint-ignore no-explicit-any
const P = (text as any).prompts as {
  understand_system: string; understand_schema: string; understand_departure: string; compose_system: string; compose_user: string; suggest_system: string; translate_system: string;
  summary_system: string; staff_system: string;
  compose_examples: { branch: string; guest: string; output: string }[]; tones: Record<string, { label: string; line: string }>;
};
export const PROMPTS = P;

/** the tone line of a persona's step (prompts.md §5; default step 2 «دافئ ومهني») */
export const toneLine = (tone: number | null | undefined) => (P.tones[String(tone ?? 2)] ?? P.tones['2']).line;

const fillSystem = (tpl: string, unitName: string, language: string, tone: number | null | undefined) =>
  tpl.replace(/\{unit_name\}/g, unitName).replace(/\{language\}/g, language).replace(/\{tone_line\}/g, toneLine(tone));

export function composeSystem(unitName: string, L: Lang, tone?: number | null): string {
  const base = fillSystem(P.compose_system, unitName, L, tone);
  // 24 Dec 2026: the Malay / Indonesian block (prompts.md §12) after the same prompt — Arabic and English unchanged
  return isExtra(L) ? `${base}\n\n${languageBlock(L)}` : base;
}
export function suggestSystem(unitName: string, L: Lang = 'ar'): string {
  const base = P.suggest_system.replace(/\{unit_name\}/g, unitName);
  return isExtra(L) ? `${base}\n\n${languageBlock(L)}` : base;
}
export const translateSystem = () => P.translate_system;
/** H6c: prompts.md §8 (the staff alert's line) and §9 (the colleague chat) */
export const summarySystem = () => P.summary_system;
export const staffSystem = () => P.staff_system;
export const understandSystem = () => P.understand_system;
export const understandSchema = () => P.understand_schema;
/** H9: prompts.md §1.3 — added to the user message only while a departure check waits */
export const understandDeparture = () => P.understand_departure;

export interface ComposeInput {
  /** handoff_ack (H6c): «بانتظار موظف» — a short acknowledgement that a further request joined the team's hand-off */
  action: 'answer' | 'ask' | 'chat' | 'clarify' | 'redirect' | 'handoff_ack' | 'problem_ack' | 'again';
  /** 29 Dec 2026: the messages of this same reply that go before this one; the next step of the booking (again) */
  sent_now?: string[];
  next_step?: string | null;
  /** what our own messages of this same reply say after this one */
  comes_next?: string[];
  ask_for?: string[];
  branch: string;
  turn: string[];
  /** 'staff' (H6c): a message a staff member sent (the inbox or the branch phone) — the reply never contradicts it */
  history: { author: 'guest' | 'us' | 'staff'; body: string }[];
  payload: Payload;
  /** H6 pass 5: the line the system puts before the reply (the greeting of copy.md §1, «وعليكم السلام»), or null */
  opening?: string | null;
  /** H10 (18 Nov 2026): the messages we sent outside the chat's text (booking templates, the departure check, the review
   *  request), each rendered; and every booking of this phone with its current status (prompts.md §2.1) */
  sent?: string[];
  guest_bookings?: Record<string, unknown>[];
  /** 30 Nov 2026: «NOW (Asia/Riyadh): …» (dates.ts nowLine) — the date, time and weekday; never a date to compute from */
  now?: string | null;
}

/** the user message of compose (prompts.md §2.2), built by code */
export function composeUser(i: ComposeInput): string {
  const p = i.payload;
  const lines = [
    `ACTION: ${i.action}`,
    ...(i.action === 'ask' || (i.action === 'answer' && i.ask_for?.length) ? [`ASK_FOR: ${JSON.stringify((i.ask_for ?? []).slice(0, 2))}`] : []),
    `BRANCH_OF_THIS_NUMBER: ${i.branch}`,
    ...(i.now ? [i.now] : []),
    `OPENING_ADDED_BY_SYSTEM: ${i.opening ? JSON.stringify(i.opening) : 'none'}`,
    `GUEST_TURN: ${i.turn.map(scrub).join('\n')}`,
    ...(i.sent_now?.length ? [`ALREADY_SENT_NOW: ${i.sent_now.map((x) => scrub(x).slice(0, 700)).join('\n')}`] : []),
    ...(i.next_step ? [`NEXT_STEP: ${i.next_step}`] : []),
    ...(i.comes_next?.length ? [`COMES_NEXT: ${i.comes_next.join('; ')}`] : []),
    `LAST_MESSAGES: ${i.history.map((h) => `${h.author}: ${scrub(h.body).slice(0, 500)}`).join('\n') || '(none)'}`,
    // H10: only when there is something (no change to other turns)
    ...(i.sent?.length ? [`SENT_TO_GUEST: ${i.sent.map((x) => scrub(x).slice(0, 400)).join('\n')}`] : []),
    ...(i.guest_bookings?.length ? [`GUEST_BOOKINGS: ${JSON.stringify(i.guest_bookings)}`] : []),
    'PAYLOAD:',
    `  cards: ${JSON.stringify(p.cards.map((c) => ({ id: c.key, branch: c.branch, title: c.title, text: c.text })))}`,
    `  faq: ${JSON.stringify(p.faq)}`,
    `  quote: ${p.quote ? JSON.stringify(p.quote) : 'null'}`,
    `  offers: ${p.offers ? JSON.stringify(p.offers) : 'null'}`,
    `  venue: ${p.venue ? JSON.stringify(p.venue) : 'null'}`,
    `  first_name: ${p.first_name ? JSON.stringify(p.first_name) : 'null'}`,
    `  cancellation_sentence: ${JSON.stringify(p.cancellation_sentence)}`,
    // H9 fix 3: the owner's reply rules (how to answer — never facts); only when the turn has some (no change to other turns)
    ...(p.rules?.length ? [`  rules: ${JSON.stringify(p.rules)}`] : []),
  ];
  return lines.join('\n');
}

/** prompts.md §2.3 as few-shot turns (each example's guest line → its JSON answer) */
export function composeExamples(): { user: string; assistant: string }[] {
  return P.compose_examples.map((e) => ({ user: `BRANCH_OF_THIS_NUMBER: ${e.branch}\nGUEST_TURN: ${e.guest}`, assistant: e.output }));
}

export interface Composed {
  reply: string;
  used_card_ids: string[];
  unanswered: string[];
}
/** the model's JSON → {reply, used_card_ids, unanswered}; anything else throws (one retry) */
export function parseComposed(raw: string): Composed {
  const s = String(raw ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const i = s.indexOf('{');
  const j = s.lastIndexOf('}');
  if (i < 0 || j < i) throw new Error('no_json');
  // deno-lint-ignore no-explicit-any
  const o = JSON.parse(s.slice(i, j + 1)) as any;
  if (typeof o.reply !== 'string' || !Array.isArray(o.used_card_ids) || !Array.isArray(o.unanswered)) throw new Error('shape');
  return {
    reply: o.reply.trim(),
    used_card_ids: o.used_card_ids.filter((x: unknown) => typeof x === 'string').slice(0, 10),
    unanswered: o.unanswered.filter((x: unknown) => typeof x === 'string').map((x: string) => x.slice(0, 80)).slice(0, 5),
  };
}

/** the three suggested replies (prompts.md §3) */
export function parseSuggestions(raw: string): { suggestions: string[]; used_card_ids: string[] } {
  const s = String(raw ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const i = s.indexOf('{');
  const j = s.lastIndexOf('}');
  if (i < 0 || j < i) throw new Error('no_json');
  // deno-lint-ignore no-explicit-any
  const o = JSON.parse(s.slice(i, j + 1)) as any;
  if (!Array.isArray(o.suggestions)) throw new Error('shape');
  return { suggestions: o.suggestions.filter((x: unknown) => typeof x === 'string' && x.trim()).map((x: string) => x.trim()).slice(0, 3), used_card_ids: Array.isArray(o.used_card_ids) ? o.used_card_ids : [] };
}

/** the first reply of an episode: the greeting line in front, one message */
export const withGreeting = (greetingLine: string | null, body: string) => (greetingLine ? `${greetingLine}\n${body}` : body);
