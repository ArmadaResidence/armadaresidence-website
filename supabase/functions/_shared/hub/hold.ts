/**
 * Messages close together get ONE reply (Ahmed, 2 Jan 2027 — DECISIONS.md «live review fixes + extension quotes»): the guest who sends the
 * ad's text and then his question, or presses «حجز إقامة» and then «التحدث مع موظف», is answered once, for all of it.
 *   - the queue already joins what arrives within the burst (hub_burst_ms, at most 3 s);
 *   - a reply that is ready while a newer message waits is never sent: its turn hands its messages to the newer one (hub_turn_fold) and that
 *     turn answers them together;
 *   - a reply is not sent before HOLD_TEXT_MS passed since the guest's last message (HOLD_TAP_MS when the turn is buttons only) — writing a
 *     reply takes most of that already, so the wait adds little;
 *   - what this turn did outside the chat is never done twice: a booking, a cancellation or its request ends the turn as it is;
 *   - a press of «تأكيد الحجز» or of a cancellation that waits is its own turn (the booking path of 1 Jan 2027), and a message that needs no
 *     reply (a thank-you, a reaction) leaves the reply standing.
 * Pure: hub-agent does the waiting and the calls; scripts/hub-review0102-check.mjs proves each rule.
 */
import { newerAnswers } from './supersede.ts';

export const HOLD_TEXT_MS = 8_000;
export const HOLD_TAP_MS = 4_000;
/** the guest's first message of the turn is older than this: what is ready goes, whatever still arrives */
export const FOLD_AGE_MS = 45_000;
/** what answering the joined turn needs of the run's time */
export const FOLD_NEEDS_MS = 20_000;

// deno-lint-ignore no-explicit-any
type Msg = any;
const at = (m: Msg): number => Date.parse(String(m?.created_at ?? m?.sent_at ?? ''));
const isTap = (m: Msg): boolean => m?.kind === 'button_reply' || m?.kind === 'interactive' || !!m?.payload?.button_id;

/** until when the ready reply waits for another message (ms; 0 = no wait) */
export function holdUntil(msgs: Msg[] | null | undefined, now: number): number {
  const times = (msgs ?? []).map((m) => Date.parse(String(m?.sent_at ?? ''))).filter(Number.isFinite);
  if (!times.length) return 0;
  const last = Math.max(...times);
  const until = last + ((msgs ?? []).every(isTap) ? HOLD_TAP_MS : HOLD_TEXT_MS);
  // (a message that reached us late, or a clock ahead of ours: never more than the wait itself)
  return until <= now ? 0 : Math.min(until, now + HOLD_TEXT_MS);
}

type FinishLike = { status?: string; booking?: unknown; cancel_request?: unknown; partner?: unknown; decision?: { actions?: string[]; transitions?: string[] } | null };
/** nothing of this turn happened outside the chat — its messages may be answered again with the newer ones */
export const foldable = (f: FinishLike | null | undefined): boolean => !!f && f.status === 'done' && !f.booking && !f.cancel_request
  && !(f.decision?.actions ?? []).some((a) => /^(?:book|cancel)/.test(a)) && !(f.decision?.transitions ?? []).includes('T12');

/** the messages that wait in the newer turn join this reply */
export function folds(own: Msg[] | null | undefined, newer: Msg[] | null | undefined, now: number): boolean {
  if (!newer?.length || !newerAnswers(newer)) return false;
  if (newer.some((m) => /^hub:confirm:|^hubcx:/.test(String(m?.payload?.button_id ?? '')))) return false;
  const first = Math.min(...(own ?? []).map(at).filter(Number.isFinite));
  return !Number.isFinite(first) || now - first <= FOLD_AGE_MS;
}
