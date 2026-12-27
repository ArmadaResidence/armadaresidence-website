// A guest message is never lost to a collision (Ahmed, 24 Dec 2026 — DECISIONS.md 2026-12-24). A message that arrives while an
// assistant turn is being saved can make Postgres end one of the two (a deadlock); the webhook has already answered 200, so
// nobody sends it again. The store is tried again here — it is safe: one row per channel and provider id (the unique key of
// hub_messages), so a repeat can only answer «duplicate». When every try fails, the system admin is told (public.hub_ingest_failed
// + one email): the channel, the branch and the time, never a word, a name or a number.
export type RpcResult<T> = { ok: true; data: T } | { ok: false; status: number; message: string };
export type Call = <T>(name: string, args: Record<string, unknown>) => Promise<RpcResult<T>>;
export interface Stored { stored: boolean; reason?: string; [k: string]: unknown }

/** the waits before the 2nd, 3rd and 4th try: a deadlock ends in milliseconds, a busy database in a second or two */
export const INGEST_WAITS_MS = [200, 700, 1800];
const ROLLED_BACK = /deadlock|serializ|lock timeout|statement timeout|40P01|40001|55P03|57014/i;
/** worth another try: the database busy, down or unreachable — never a refused value or permission (4xx) */
export const canRetry = (status: number, message = ''): boolean => status === 0 || status === 408 || status === 429 || status >= 500 || ROLLED_BACK.test(message);
/** the answer never came or names no database error: the first try may have been saved after all */
export const mayHaveSaved = (status: number, message = ''): boolean => !ROLLED_BACK.test(message) && (status === 0 || status === 408 || status >= 500);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const never = () => false;
/** 27 Dec 2026: a WhatsApp message that was not stored is delivered again by YCloud (10 s, 30 s, 5 min, 30 min, 1 h, 2 h, 2 h
 *  apart), so the admins are told only when that did not help: a refusal (never cured by another delivery), or a message
 *  still not stored 5 minutes after it was sent. The alert itself is one per message (public.hub_ingest_failed). */
export const LOST_AFTER_MS = 5 * 60_000;
export const isLost = (status: number, message: string, sentAt: string | null, now = Date.now()): boolean =>
  !canRetry(status, message) || !sentAt || !(now - Date.parse(sentAt) < LOST_AFTER_MS);
/** 27 Dec 2026: what Meta is answered for an event (social-inbound) — true = 2xx. Stored → yes; the database busy or down → an
 *  error, and Meta delivers it again. Meta stops calling us altogether when ONE delivery keeps failing for an hour, so a
 *  refusal, which no other delivery cures, is an error only for the event's first LOST_AFTER_MS and is then accepted (the
 *  admins were told about a guest's message) */
export const metaAccepts = (r: RpcResult<unknown>, at: string | null, now = Date.now()): boolean =>
  r.ok || (!canRetry(r.status, r.message) && isLost(0, '', at, now));

/** a call that may be repeated as it is (the store, the turn's queueing: both keep one row per message); `stop` = no further try */
export async function withRetry<T>(call: Call, name: string, args: Record<string, unknown>, wait: (ms: number) => Promise<void> = sleep, stop: () => boolean = never): Promise<{ r: RpcResult<T>; attempts: number; unsure: boolean }> {
  let r = await call<T>(name, args);
  let attempts = 1;
  let unsure = false;
  for (const ms of INGEST_WAITS_MS) {
    if (r.ok || !canRetry(r.status, r.message) || stop()) break;
    unsure = unsure || mayHaveSaved(r.status, r.message);
    await wait(ms);
    r = await call<T>(name, args);
    attempts++;
  }
  return { r, attempts, unsure };
}

/** store one guest message. «duplicate» after an unsure try = the first try had saved it: go on with that row (its turn was
 *  never queued); «duplicate» otherwise = another delivery of the same message, already handled */
export async function storeGuestMessage<T extends Stored>(call: Call, name: string, p: Record<string, unknown>, at: { kind: string; channel: string; id: string }, wait: (ms: number) => Promise<void> = sleep, stop: () => boolean = never):
  Promise<{ r: RpcResult<T>; attempts: number }> {
  const { r, attempts, unsure } = await withRetry<T>(call, name, { p }, wait, stop);
  if (r.ok && unsure && !r.data?.stored && r.data?.reason === 'duplicate') {
    const f = await withRetry<T | null>(call, 'hub_ingest_found', { p_kind: at.kind, p_channel: at.channel, p_provider_id: at.id }, wait);
    if (f.r.ok && f.r.data?.stored) return { r: { ok: true, data: f.r.data }, attempts };
  }
  return { r, attempts };
}

export interface Lost { kind: string; channel: string; id: string; sent_at: string | null; attempts: number; status: number; message: string; comment?: boolean; test?: boolean }
export interface LostAlert { created: boolean; unit_name?: string | null; branch?: string | null; at?: string; recipients: string[] }
/** the error as a short code: never the database's text */
export const lostCode = (status: number, message = ''): string => (/deadlock|40P01/i.test(message) ? 'deadlock' : /statement timeout|57014/i.test(message) ? 'timeout' : status === 0 ? 'unreachable' : `http_${status}`);
/** every try failed: the alert; what the caller emails (null = the alert could not be stored either — logged by the caller) */
export async function reportLost(call: Call, x: Lost, wait: (ms: number) => Promise<void> = sleep): Promise<LostAlert | null> {
  const { r } = await withRetry<LostAlert>(call, 'hub_ingest_failed', { p: { kind: x.kind, channel: x.channel, provider_id: x.id, sent_at: x.sent_at, attempts: x.attempts, code: lostCode(x.status, x.message), comment: !!x.comment, is_test: !!x.test } }, wait);
  return r.ok ? r.data : null;
}
