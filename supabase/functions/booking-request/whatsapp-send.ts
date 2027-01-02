// WhatsApp send through YCloud (task 5 A, 28 Oct 2026) — used by booking-request (request stored / instant
// confirmation) and booking-admin (confirmed / cancelled from the dashboard, «إعادة الإرسال»). Payloads: whatsapp.ts.
//
// Always AFTER the row is stored and after the emails; it never throws, so a WhatsApp failure can neither block nor
// delay the booking or its emails. Each attempt is one row of public.whatsapp_messages (no message text):
//   claim (status pending; the partial unique index allows one live-or-successful attempt per ref + template, so a
//   second claim answers 409 and nothing is sent twice) → YCloud sendDirectly (synchronous: a template still pending
//   Meta's review fails here, cleanly, once) → the row is updated with YCloud's id / status or our error code.
// Test mode (is_test): the payload is built and logged as status 'test' — nothing is sent. With `simulateFail` (QA
// header x-armada-test-wa: fail) the attempt fails as if YCloud had refused it; 'primary' fails only the primary
// template, so the fallback is exercised.
// Fallback (9 Nov 2026): a template with a WA_FALLBACK_NAMES entry (booking_cancelled: v2 → v1) is sent again as the
// fallback when the primary one is refused (FALLBACK_ON) — a second log row, so the dashboard shows both; logged with
// console.error. Every row records the Meta template sent (meta_template) and, for a cancellation, the reason code.
// Secret: YCLOUD_API_KEY. Missing → the attempt fails with 'not_configured'.
//
// Session sends (Guest Hub H2, 13 Nov 2026 — spec §3.7 «One sender», §6.2): sendSession() sends a free-form message —
// interactive reply buttons (today only the «إلغاء» question of T32) or plain text (its hand-off notice) — through the
// same YCloud call: only while the guest's 24-hour window is open (else 'window_closed', nothing sent), test mode builds
// and logs as 'test', a transient refusal tried again (30 Nov 2026: at most 3 attempts with backoff, only while the window
// is open — retryDelay below; it was never retried), and the outcome goes to its log row
// (public.wa_finish: status, YCloud id, error code, the sending number — never the text or the phone).
import { WA_FALLBACK_NAMES, WA_TEMPLATE_NAMES, waErrorClass, waErrorCode, waErrorDetail, waPayload, type WaBooking, type WaTemplate } from './whatsapp.ts';

// deno-lint-ignore no-explicit-any
type Content = any;

const YCLOUD_SEND = 'https://api.ycloud.com/v2/whatsapp/messages/sendDirectly';
const TIMEOUT_MS = 8000;
const SENT = new Set(['accepted', 'sent', 'delivered', 'read', 'test']);

export interface WaResult {
  /** YCloud accepted it (or test mode built it): the success page may say the message was sent */
  accepted: boolean;
  status: string;
  messageId: string | null;
  errorCode: string | null;
  /** the primary template was refused and the fallback (v1) went instead */
  fallback?: boolean;
  /** 30 Nov 2026: how many times it was tried (sendSession / sendTemplate: a transient error is tried again, at most 3) */
  attempts?: number;
  /** 30 Nov 2026: the provider's codes of the failure (waErrorDetail — never its text) */
  detail?: string | null;
}

export interface WaSend {
  template: WaTemplate;
  booking: WaBooking;
  reservationId: string | null;
  test: boolean;
  /** test mode: true = the attempt fails; 'primary' = only the primary template fails (the fallback is built) */
  simulateFail?: boolean | 'primary';
  /** QA only (preview 'wa-send'): the primary template is refused before YCloud, the fallback is REALLY sent */
  qaFailPrimary?: boolean;
  trigger?: 'auto' | 'resend' | 'qa' | 'reinstate';
  /** a row already claimed by public.staff_whatsapp_resend */
  claimedId?: string;
  /** QA only (preview 'wa-send'): a REAL send whose log row is marked is_test */
  qaLive?: boolean;
}

function service(): { url: string; key: string } | null {
  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  return url && key ? { url, key } : null;
}
const headers = (key: string) => ({ apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' });

async function claim(env: { url: string; key: string }, s: WaSend, metaName: string = WA_TEMPLATE_NAMES[s.template]): Promise<string | 'duplicate' | null> {
  const res = await fetch(`${env.url}/rest/v1/whatsapp_messages?select=id`, {
    method: 'POST',
    headers: { ...headers(env.key), Prefer: 'return=representation' },
    body: JSON.stringify({ reservation_id: s.reservationId, ref: s.booking.ref, template: s.template, language: s.booking.locale === 'en' ? 'en' : 'ar', branch: s.booking.branch, is_test: s.test || Boolean(s.qaLive), trigger: s.trigger ?? 'auto', meta_template: metaName, reason_code: s.template === 'booking_cancelled' ? s.booking.cancelReason ?? null : null }),
  });
  if (res.status === 409) return 'duplicate';
  if (!res.ok) {
    console.error('whatsapp claim failed', s.booking.ref, s.template, res.status, await res.text());
    return null;
  }
  const rows = (await res.json()) as { id: string }[];
  return rows[0]?.id ?? null;
}

async function finish(env: { url: string; key: string }, id: string, patch: Record<string, unknown>): Promise<void> {
  const res = await fetch(`${env.url}/rest/v1/whatsapp_messages?id=eq.${id}`, {
    method: 'PATCH',
    headers: { ...headers(env.key), Prefer: 'return=minimal' },
    body: JSON.stringify({ ...patch, updated_at: new Date().toISOString() }),
  });
  if (!res.ok) console.error('whatsapp log update failed', id, res.status, await res.text());
}

/** Errors after which the v1 fallback goes (9 Nov 2026): YCloud / Meta refused the template or its parameters. Never
 *  after a timeout or a network error (the first message may still arrive — never two), nor when the recipient, the
 *  key or the rate limit is the problem (the fallback would meet the same). */
// 30 Nov 2026: a 5xx is 'server_error' now (it was 'rejected'); the booking templates keep their fallback on it
const FALLBACK_ON = new Set(['template_not_approved', 'rejected', 'payload', 'server_error']);

/** Never throws. */
export async function sendWhatsApp(c: Content, s: WaSend): Promise<WaResult> {
  const ref = s.booking.ref;
  const fail = (errorCode: string): WaResult => ({ accepted: false, status: 'failed', messageId: null, errorCode });
  try {
    const env = service();
    if (!env) return fail('not_configured');
    const fallbackName = WA_FALLBACK_NAMES[s.template];
    const reasonCode = s.template === 'booking_cancelled' ? s.booking.cancelReason ?? null : null;

    /** One attempt: the primary template, or (fallback) the v1 one. The log row carries the Meta name sent. */
    const attempt = async (id: string, fallback: boolean): Promise<WaResult> => {
      const metaName = fallback && fallbackName ? fallbackName : WA_TEMPLATE_NAMES[s.template];
      const done = async (r: WaResult, extra: Record<string, unknown> = {}) => {
        await finish(env, id, { status: r.status, ycloud_id: r.messageId, error_code: r.errorCode, meta_template: metaName, reason_code: reasonCode, ...extra });
        console.log(`whatsapp ${s.template} ${r.status}`, ref, metaName, s.booking.locale, s.booking.branch, r.messageId ? `id=${r.messageId}` : '', r.errorCode ?? '', s.test ? 'TEST' : '');
        return r;
      };
      let payload;
      try {
        payload = waPayload(c, s.template, s.booking, fallback);
      } catch (e) {
        return await done(fail('payload'), { error: String(e).slice(0, 400) });
      }
      if (s.test) {
        // test mode: built and logged, never sent (the parameter count only — no personal data in the log line)
        console.log('whatsapp test payload', ref, payload.template.name, payload.template.language.code, `from=${payload.from}`, `params=${payload.template.components[0].parameters.length}`);
        if (s.simulateFail === true || (s.simulateFail === 'primary' && !fallback)) return await done(fail('rejected'), { error: 'simulated YCloud error (test mode)' });
        return await done({ accepted: true, status: 'test', messageId: null, errorCode: null });
      }
      const key = Deno.env.get('YCLOUD_API_KEY');
      if (!key) return await done(fail('not_configured'), { error: 'YCLOUD_API_KEY missing' });
      // QA only (preview 'wa-send' with fail_primary): YCloud is never called for the primary — it is refused here, so a
      // real send proves the fallback end to end
      if (s.qaFailPrimary && !fallback) return await done(fail('rejected'), { error: 'simulated refusal of the primary template (QA)' });
      let res: Response;
      try {
        res = await fetch(YCLOUD_SEND, { method: 'POST', headers: { 'X-API-Key': key, 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(TIMEOUT_MS) });
      } catch (e) {
        const timeout = (e as Error)?.name === 'TimeoutError';
        return await done(fail(timeout ? 'timeout' : 'network'), { error: String(e).slice(0, 400) });
      }
      const text = await res.text();
      let body: { id?: string; status?: string; errorCode?: string; errorMessage?: string; whatsappApiError?: unknown } = {};
      try {
        body = JSON.parse(text);
      } catch { /* not JSON */ }
      if (!res.ok) return await done(fail(waErrorCode(res.status, text)), { error: text.slice(0, 400) });
      if (body.status === 'failed') {
        const detail = `${body.errorCode ?? ''} ${body.errorMessage ?? ''} ${body.whatsappApiError ? JSON.stringify(body.whatsappApiError) : ''}`.trim();
        return await done({ ...fail(waErrorCode(res.status, detail)), messageId: body.id ?? null }, { error: detail.slice(0, 400) });
      }
      const status = SENT.has(String(body.status)) ? String(body.status) : 'accepted';
      return await done({ accepted: true, status, messageId: body.id ?? null, errorCode: null });
    };

    const id = s.claimedId ?? (await claim(env, s));
    if (id === 'duplicate') {
      console.log('whatsapp skipped (already sent)', ref, s.template);
      return { accepted: false, status: 'duplicate', messageId: null, errorCode: null };
    }
    if (!id) return fail('log');
    const first = await attempt(id, false);
    if (first.accepted || !fallbackName || !FALLBACK_ON.has(String(first.errorCode))) return first;

    // the primary template was refused: the v1 one goes instead (its own log row — the failed one frees the slot)
    console.error(`whatsapp ${WA_TEMPLATE_NAMES[s.template]} refused (${first.errorCode}) → fallback ${fallbackName}`, ref, s.booking.locale, s.booking.branch);
    const second = await claim(env, s, fallbackName);
    if (second === 'duplicate' || !second) return first;
    const out = await attempt(second, true);
    return { ...out, fallback: true };
  } catch (e) {
    console.error('whatsapp send crashed', ref, s.template, String(e));
    return fail('network');
  }
}

// ═══════════════════════════════ session sends (Guest Hub H2, 13 Nov 2026) ═══════════════════════════════

/** WhatsApp's limits for reply buttons (spec §6.2, read from YCloud 13 Nov 2026): 1–3 buttons, a title ≤ 20 characters */
export const BUTTONS_MAX = 3;
export const BUTTON_TITLE_MAX = 20;
export const SESSION_BODY_MAX = 1024;

export interface ReplyButton {
  /** routed by the webhook before anything else (spec §2.5 rule 12) */
  id: string;
  title: string;
}
export interface SessionPayload {
  from: string;
  to: string;
  type: 'interactive' | 'text';
  externalId?: string;
  interactive?:
    | { type: 'button'; header?: { type: 'image'; image: { link: string } }; body: { text: string }; action: { buttons: { type: 'reply'; reply: { id: string; title: string } }[] } }
    | { type: 'list'; body: { text: string }; action: { button: string; sections: { rows: { id: string; title: string }[] }[] } };
  text?: { body: string };
}

const E164 = /^\+[1-9][0-9]{7,14}$/;

/** an image header WhatsApp accepts: an https JPEG or PNG on our own site (the room covers, Guest Hub H8) */
export const HEADER_IMAGE = /^https:\/\/(www\.)?armadaresidence\.com\/[A-Za-z0-9/_.-]+\.(jpe?g|png)$/;

/** the YCloud body of a reply-buttons message (H8: optionally with an image header — a room card); throws on anything
 *  WhatsApp would refuse */
export function buttonsPayload(from: string, to: string, body: string, buttons: ReplyButton[], externalId?: string, headerImage?: string | null): SessionPayload {
  if (!E164.test(from) || !E164.test(to)) throw new Error('buttons: from / to must be E.164');
  const text = String(body ?? '').trim();
  if (!text || text.length > SESSION_BODY_MAX) throw new Error('buttons: the body is empty or too long');
  if (!buttons.length || buttons.length > BUTTONS_MAX) throw new Error(`buttons: 1–${BUTTONS_MAX} buttons`);
  if (headerImage && !HEADER_IMAGE.test(headerImage)) throw new Error('buttons: the header image must be an https JPEG / PNG of the site');
  const ids = new Set<string>();
  for (const b of buttons) {
    const t = String(b.title ?? '').trim();
    if (!t || [...t].length > BUTTON_TITLE_MAX) throw new Error(`buttons: a title of 1–${BUTTON_TITLE_MAX} characters («${t}»)`);
    // capitals too (30 Dec 2026): the cancellation's buttons carry the booking's reference (hubcx:yes:AR-…)
    if (!/^[A-Za-z0-9:_-]{1,256}$/.test(b.id) || ids.has(b.id)) throw new Error('buttons: ids are unique, [A-Za-z0-9:_-]');
    ids.add(b.id);
  }
  return {
    from,
    to,
    type: 'interactive',
    ...(externalId ? { externalId } : {}),
    interactive: {
      type: 'button',
      ...(headerImage ? { header: { type: 'image' as const, image: { link: headerImage } } } : {}),
      body: { text },
      action: { buttons: buttons.map((b) => ({ type: 'reply' as const, reply: { id: b.id, title: b.title.trim() } })) },
    },
  };
}

/** WhatsApp's list message (27 Nov 2026 — «السعر أولًا»'s four date choices, the package question): 1–10 rows, a row
 *  title ≤ 24 characters, the button ≤ 20 */
export const LIST_ROWS_MAX = 10;
export const LIST_TITLE_MAX = 24;
export function listPayload(from: string, to: string, body: string, rows: ReplyButton[], button: string, externalId?: string): SessionPayload {
  if (!E164.test(from) || !E164.test(to)) throw new Error('list: from / to must be E.164');
  const text = String(body ?? '').trim();
  if (!text || text.length > SESSION_BODY_MAX) throw new Error('list: the body is empty or too long');
  if (!rows.length || rows.length > LIST_ROWS_MAX) throw new Error(`list: 1–${LIST_ROWS_MAX} rows`);
  const label = String(button ?? '').trim();
  if (!label || [...label].length > BUTTON_TITLE_MAX) throw new Error(`list: a button of 1–${BUTTON_TITLE_MAX} characters`);
  const ids = new Set<string>();
  for (const r of rows) {
    const t = String(r.title ?? '').trim();
    if (!t || [...t].length > LIST_TITLE_MAX) throw new Error(`list: a row title of 1–${LIST_TITLE_MAX} characters («${t}»)`);
    if (!/^[A-Za-z0-9:_-]{1,200}$/.test(r.id) || ids.has(r.id)) throw new Error('list: ids are unique, [A-Za-z0-9:_-]');
    ids.add(r.id);
  }
  return {
    from, to, type: 'interactive', ...(externalId ? { externalId } : {}),
    interactive: { type: 'list', body: { text }, action: { button: label, sections: [{ rows: rows.map((r) => ({ id: r.id, title: r.title.trim() })) }] } },
  };
}
/** reply buttons for up to three choices (with an optional image header), a list from four */
export function interactivePayload(from: string, to: string, body: string, choices: ReplyButton[], externalId?: string, headerImage?: string | null, listButton?: string | null): SessionPayload {
  // (2 Jan 2027: few choices, one with a longer name — a list holds 24 characters, a button 20)
  return choices.length > BUTTONS_MAX || (!!listButton && choices.some((b) => [...String(b.title ?? '').trim()].length > BUTTON_TITLE_MAX))
    ? listPayload(from, to, body, choices, String(listButton ?? '').trim() || 'اختر', externalId)
    : buttonsPayload(from, to, body, choices, externalId, headerImage);
}

/** the YCloud body of a plain session text */
export function textPayload(from: string, to: string, body: string, externalId?: string): SessionPayload {
  if (!E164.test(from) || !E164.test(to)) throw new Error('text: from / to must be E.164');
  const text = String(body ?? '').trim();
  if (!text || text.length > 4096) throw new Error('text: the body is empty or too long');
  return { from, to, type: 'text', ...(externalId ? { externalId } : {}), text: { body: text } };
}

/** free-form messages only within 24 h of the guest's last message (spec §6.3) */
export function windowOpen(expiresAt: string | number | Date | null | undefined, now: number = Date.now()): boolean {
  if (expiresAt === null || expiresAt === undefined || expiresAt === '') return false;
  const t = expiresAt instanceof Date ? expiresAt.getTime() : typeof expiresAt === 'number' ? expiresAt : Date.parse(expiresAt);
  return Number.isFinite(t) && t > now;
}

export interface SessionSend {
  payload: SessionPayload;
  /** the end of the guest's 24-hour window (their last message + 24 h) */
  windowExpiresAt: string | number | Date | null;
  test: boolean;
  /** the log row already written (eyab_messages / whatsapp_messages, status pending) */
  log: { table: 'eyab_messages' | 'whatsapp_messages'; id: string } | null;
  /** 30 Nov 2026, test mode only: the error code of each attempt (the retry and the badge checked without sending) */
  qaFail?: string[] | null;
}

async function finishLog(log: SessionSend['log'], r: WaResult, error: string | null, from: string): Promise<void> {
  if (!log) return;
  const env = service();
  if (!env) return;
  const res = await fetch(`${env.url}/rest/v1/rpc/wa_finish`, {
    method: 'POST',
    headers: headers(env.key),
    body: JSON.stringify({ p_table: log.table, p_id: log.id, p_status: r.status, p_ycloud_id: r.messageId, p_error_code: r.errorCode, p_error: error, p_from: from }),
  });
  if (!res.ok) console.error('whatsapp session log update failed', log.table, log.id, res.status);
}

// ── 30 Nov 2026 (Ahmed): a transient refusal is tried again (waErrorClass) — at most SEND_ATTEMPTS, with backoff, a session
// message only while the guest's 24-hour window is still open; a permanent one never. The first attempt of a timeout may
// still arrive (YCloud gives no way to ask), so a retry after a timeout keeps the same externalId; the risk of one duplicate
// line is taken over a silent guest (DECISIONS.md 2026-11-30). ──
export const SEND_ATTEMPTS = 3;
/** the wait before the next attempt after `attempt` failed with `code`, or null (never again): 1.5 s, then 5 s (+ up to
 *  0.5 s of jitter), or YCloud's Retry-After when it is longer (at most 10 s) */
export function retryDelay(code: string | null, attempt: number, retryAfterS: number | null = null, rand: () => number = Math.random): number | null {
  if (attempt >= SEND_ATTEMPTS || waErrorClass(code) !== 'transient') return null;
  const base = attempt === 1 ? 1500 : 5000;
  const ra = retryAfterS && retryAfterS > 0 ? Math.min(retryAfterS * 1000, 10_000) : 0;
  return Math.max(base + Math.floor(rand() * 500), ra);
}
let sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** checks only: the waits of the retries recorded without waiting */
export function __setSleep(f: (ms: number) => Promise<void>): void {
  sleep = f;
}

interface Attempt { result: WaResult; error: string | null; retryAfter: number | null }
const failed = (errorCode: string, detail: string | null = null, messageId: string | null = null): WaResult => ({ accepted: false, status: 'failed', messageId, errorCode, detail });
/** one POST to YCloud — never throws */
async function postOnce(key: string, payload: unknown): Promise<Attempt> {
  let res: Response;
  try {
    res = await fetch(YCLOUD_SEND, { method: 'POST', headers: { 'X-API-Key': key, 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    const code = (e as Error)?.name === 'TimeoutError' ? 'timeout' : 'network';
    return { result: failed(code, code), error: String(e).slice(0, 400), retryAfter: null };
  }
  const text = await res.text().catch(() => '');
  let body: { id?: string; status?: string; errorCode?: string; errorMessage?: string; whatsappApiError?: unknown } = {};
  try {
    body = JSON.parse(text);
  } catch { /* not JSON */ }
  const ra = Number(res.headers.get('retry-after'));
  const retryAfter = Number.isFinite(ra) && ra > 0 ? ra : null;
  if (!res.ok) return { result: failed(waErrorCode(res.status, text), waErrorDetail(res.status, text)), error: text.slice(0, 400), retryAfter };
  if (body.status === 'failed') {
    const detail = `${body.errorCode ?? ''} ${body.errorMessage ?? ''} ${body.whatsappApiError ? JSON.stringify(body.whatsappApiError) : ''}`.trim();
    return { result: failed(waErrorCode(res.status, detail), waErrorDetail(null, text), body.id ?? null), error: detail.slice(0, 400), retryAfter };
  }
  const st = String(body.status);
  return { result: { accepted: true, status: SENT.has(st) && st !== 'test' ? st : 'accepted', messageId: body.id ?? null, errorCode: null }, error: null, retryAfter: null };
}
/** the attempts of one message: a transient refusal tried again (at most SEND_ATTEMPTS) while `open()` still holds; test
 *  mode builds only — unless `qaFail` (checks, and the production check on a test conversation) names each attempt's code */
async function attempts(payload: unknown, open: () => boolean, test: boolean, qaFail: string[] | null | undefined, label: string): Promise<{ r: WaResult; error: string | null }> {
  const key = test ? 'test' : Deno.env.get('YCLOUD_API_KEY');
  if (!key) return { r: { ...failed('not_configured'), attempts: 0 }, error: 'YCLOUD_API_KEY missing' };
  for (let n = 1; ; n++) {
    if (!open()) return { r: { ...failed('window_closed'), attempts: n - 1 }, error: 'the 24-hour window is closed' };
    let a: Attempt;
    if (test) {
      const code = qaFail?.[n - 1] ?? null;
      a = code
        ? { result: failed(code, `qa ${code}`), error: `simulated ${code} (test mode)`, retryAfter: null }
        : { result: { accepted: true, status: 'test', messageId: null, errorCode: null }, error: null, retryAfter: null };
    } else {
      a = await postOnce(key, payload);
    }
    if (a.result.accepted) return { r: { ...a.result, attempts: n }, error: null };
    const wait = retryDelay(a.result.errorCode, n, a.retryAfter);
    if (wait === null) return { r: { ...a.result, attempts: n }, error: a.error };
    console.warn(`whatsapp ${label} attempt ${n} failed ${a.result.errorCode} — again in ${wait} ms`);
    await sleep(test ? 0 : wait);
  }
}

/** One free-form send. Never throws. A transient refusal is tried again (above); the console line names the kind, the
 *  outcome and the attempts only. */
export async function sendSession(s: SessionSend): Promise<WaResult> {
  const kind = s.payload.type === 'interactive' ? (s.payload.interactive?.type === 'list' ? 'list' : 'buttons') : 'text';
  const done = async (r: WaResult, error: string | null = null) => {
    await finishLog(s.log, r, error, s.payload.from);
    console.log(`whatsapp session ${kind} ${r.status}`, r.messageId ? `id=${r.messageId}` : '', r.errorCode ?? '', (r.attempts ?? 1) > 1 ? `attempts=${r.attempts}` : '', s.test ? 'TEST' : '');
    return r;
  };
  try {
    if (!windowOpen(s.windowExpiresAt)) return await done({ ...failed('window_closed'), attempts: 0 }, 'the 24-hour window is closed');
    const { r, error } = await attempts(s.payload, () => windowOpen(s.windowExpiresAt), s.test, s.qaFail, `session ${kind}`);
    return await done(r, error);
  } catch (e) {
    console.error('whatsapp session send crashed', kind, String(e).slice(0, 200));
    return failed('network');
  }
}

/** One hub template send (Guest Hub H3, 13 Nov 2026 — hub_reply_ready from the inbox): a template may go outside the
 *  24-hour window, so there is no window check; everything else as sendSession — test mode builds only, a transient refusal
 *  tried again (30 Nov 2026), never throws. The caller records the outcome (public.hub_send_finish). */
export async function sendTemplate(payload: { from: string; to: string; type: 'template' }, test: boolean, qaFail: string[] | null = null): Promise<WaResult> {
  const done = (r: WaResult) => {
    console.log(`whatsapp hub template ${r.status}`, r.messageId ? `id=${r.messageId}` : '', r.errorCode ?? '', (r.attempts ?? 1) > 1 ? `attempts=${r.attempts}` : '', test ? 'TEST' : '');
    return r;
  };
  try {
    // a template needs no open window; a transient refusal is tried again as a session message is
    const { r } = await attempts(payload, () => true, test, qaFail, 'hub template');
    return done(r);
  } catch (e) {
    console.error('whatsapp hub template crashed', String(e).slice(0, 200));
    return failed('network');
  }
}
