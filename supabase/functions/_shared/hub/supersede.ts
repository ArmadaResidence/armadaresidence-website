/**
 * The review of 7 Dec 2026 (Ahmed — c97c294e): the guest answered (the guests, the nights) while the assistant's question
 * about them was still being written; the question went anyway and the guest had to answer twice. A reply turn whose only
 * action is a question is not sent when a newer guest message already waits for its own turn (hub-agent checks the queue):
 * nothing is sent, the draft keeps what this turn read, and the question is not recorded as asked — the next turn never
 * reads it as a repeated question.
 */
import { maySilence } from './context.ts';

type FinishLike = {
  messages?: unknown[];
  state?: string;
  reason?: string;
  decision?: { actions?: string[]; reason?: string; transitions?: string[] } | null;
  draft?: { fields?: Record<string, unknown> } | null;
  booking?: unknown;
  partner?: unknown;
};

const ASK_ACTIONS = new Set(['ask', 'dates_question']);

/** the turn only asks (no answer, no hand-off, no booking, no quote) — or (29 Dec 2026, Ahmed) only says that a message could not be
 *  opened: a message we can read that came before it went out is answered alone */
export function askOnly(f: FinishLike): boolean {
  const acts = f.decision?.actions ?? [];
  if (acts.length && f.decision?.reason === 'unsupported' && f.state !== 'human') return true;
  return acts.length > 0 && acts.every((a) => ASK_ACTIONS.has(a)) && f.state !== 'human' && !f.booking && !f.partner;
}

/** the messages that wait in the newer turn: one of them gets a reply (Ahmed, 30 Dec 2026) — a reaction, a bare thank-you or an edit does not,
 *  and then the question of this turn is sent */
export const newerAnswers = (msgs: unknown): boolean => Array.isArray(msgs) && msgs.length > 0 && !maySilence(msgs as Parameters<typeof maySilence>[0]);

/** nothing sent; the question not recorded as asked */
export function dropAsk(f: FinishLike): void {
  f.messages = [];
  if (f.decision) f.decision = { ...f.decision, reason: 'superseded' };
  if (f.draft?.fields) {
    const fields = { ...f.draft.fields };
    for (const k of ['_last_ask', '_ask_again', '_dq', '_dq_again', '_ages_asked', '_ages_again']) if (k in fields) fields[k] = null;
    f.draft = { ...f.draft, fields };
  }
}
