// Cancelling a booking in the WhatsApp chat (Ahmed, 6 Dec 2026 — DECISIONS.md 2026-12-06 «Cancellation permission,
// cancellation requests, assistant cancellations, instant chat bookings»). Pure helpers (hub-cancel-check proves them):
//   - the confirmation, ONE message per booking of the guest's own number (public.hub_cancel_candidates: a request or
//     confirmed, check-out today or later; at most three), its two buttons `hubcx:yes:<ref>` / `hubcx:no:<ref>` — routed by id
//     before anything else (webhook.ts route), never the opt-out matcher, never the model;
//   - the reply after the tap, from what public.hub_cancel_booking answered: cancelled (the guest's own booking — also after
//     the free-cancellation deadline, then recorded as late; a paid one with the refund sentence) → «أُلغي حجزك…» after the
//     official cancellation template; requested (another number — Ahmed, 6 Dec 2026) → «وصل طلب إلغاء حجزك…»; already → its line.
// The cancellation itself is the database's (the ONE core of the dashboard — inventory, status, history, audit as «المساعد»)
// and the guest's email + WhatsApp template are notify.ts notifyCancellation — the dashboard's path.
import { COPY, fixed } from './copy.ts';
import { isExtra, type ExtraLang } from './lang.ts';

import type { Lang } from './copy.ts';

// 24 Dec 2026: a Malay / Indonesian confirmation's ids end with its language — its two titles read the same in both
export const CANCEL_CONFIRM_RE = /^hubcx:(yes|no):(AR-[0-9]{8}-[A-Z0-9]{4,8})(?::(ms|id))?$/;
export const CANCEL_MAX = 3;

export interface CancelCandidate {
  ref: string;
  branch: string;
  status: string;
  check_in: string;
  check_out: string;
  pending?: boolean;
}

/** a tap on one of the confirmation's buttons → its choice and ref (and the language of a Malay / Indonesian one); anything else → null */
export function cancelTap(buttonId: string | null | undefined): { choice: 'yes' | 'no'; ref: string; lang?: ExtraLang } | null {
  const m = CANCEL_CONFIRM_RE.exec(String(buttonId ?? ''));
  return m ? { choice: m[1] as 'yes' | 'no', ref: m[2], ...(isExtra(m[3]) ? { lang: m[3] } : {}) } : null;
}

/** the confirmations to send: one per candidate (soonest first, at most CANCEL_MAX), its body and its two buttons (≤ 20 letters) */
export function cancelConfirmations(cands: CancelCandidate[], L: Lang, branchName: (slug: string, L: Lang) => string, date: (iso: string, L: Lang) => string): { ref: string; body: string; buttons: { id: string; title: string }[] }[] {
  const titles = cancelButtonTitles(L);
  const tail = isExtra(L) ? `:${L}` : '';
  return [...cands].sort((a, b) => a.check_in.localeCompare(b.check_in) || a.ref.localeCompare(b.ref)).slice(0, CANCEL_MAX).map((c) => ({
    ref: c.ref,
    body: fixed('cancel_confirm_q', L, { ref: c.ref, branch_name: branchName(c.branch, L), check_in: date(c.check_in, L), check_out: date(c.check_out, L) }),
    buttons: [{ id: `hubcx:yes:${c.ref}${tail}`, title: titles[0] }, { id: `hubcx:no:${c.ref}${tail}`, title: titles[1] }],
  }));
}

/** the confirmation's two button titles (copy.md §4.10, the row's buttons) */
export function cancelButtonTitles(L: Lang): [string, string] {
  const x = COPY.cancel_confirm_q.extra[L] as string[];
  return [x[0], x[1]];
}

/** the line after the tap, from public.hub_cancel_booking's status (null → nothing to say: not_found). A paid booking's
 *  done line carries the refund sentence (copy.md §4.10) in the same message; a late one says nothing more (no fee). */
export function cancelReply(status: string, ref: string, L: Lang, opts: { paid?: boolean } = {}): string | null {
  const key = status === 'cancelled' ? 'cancel_done' : status === 'requested' ? 'cancel_requested' : status === 'already' ? 'cancel_already' : status === 'kept' ? 'cancel_kept' : null;
  if (!key) return null;
  const line = fixed(key, L, { ref });
  return status === 'cancelled' && opts.paid ? `${line} ${fixed('cancel_refund', L)}` : line;
}

/** 1 Jan 2027 (Ahmed: a line that promises the team always puts the conversation in «بانتظار موظف»): the reason the conversation is handed over
 *  with after that line — a request somebody must approve, a refund somebody must arrange; null = nothing is left for the team */
export const cancelTeamReason = (status: string, paid = false): 'cancel_booking' | 'payment' | null =>
  status === 'requested' ? 'cancel_booking' : status === 'cancelled' && paid ? 'payment' : null;
