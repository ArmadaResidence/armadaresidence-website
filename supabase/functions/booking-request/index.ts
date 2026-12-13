// Supabase Edge Function: booking-request (phase 1 → phase 2a, 25 Oct 2026)
//
// Order: validate → store → email reception / sales → email the sender.
// Validation (23 Oct 2026): individual bookings go through rules.ts — the SAME rules the browser form runs — plus
// a per-country phone check with libphonenumber-js; the server never trusts the client. Partner enquiries keep
// their own rules (email required, no breakfast).
// Phase 2a (DECISIONS.md 2026-10-25): an individual booking is stored by public.submit_booking (one transaction),
//   which decides CONFIRMED (a specific room type, every night priced, open and in stock, no policy gate, the quoted
//   total unchanged) or REQUEST (with the reason), or answers price_changed (nothing stored). This function never
//   decides availability itself. Confirmed → guest «تم تأكيد حجزك» (when an email was given), reception «حجز مؤكد
//   جديد», and the low-inventory alert to the central recipients when a night is now at 1 or 0. Request → the
//   phase-1 emails as before. Partner enquiries: public.partner_enquiries since 3 Nov 2026 («طلبات الشركاء»; their own emails, unchanged).
// WhatsApp (task 5 A, 28 Oct 2026): after the row is stored and after the emails, the guest gets the branch's
//   template from the branch's own number (YCloud, whatsapp-send.ts): booking_confirmed when confirmed instantly,
//   booking_request_received otherwise. Never for partner enquiries. The response's whatsapp_sent tells the success
//   page which sentence to show; a failure is logged in public.whatsapp_messages and changes nothing else.
// Routing (DECISIONS.md 2026-10-22): recipients are read from public.booking_notification_recipients —
//   booking requests:   To = active rows of scope 'branch' for the request's branch
//   partner enquiries:  To = active rows of scope 'partners' (request_type ≠ booking; never a booking)
//   both:               CC = active rows of scope 'central'; when To is empty the central rows become To —
//                       a request is never sent to nobody. Addresses never live in the repository; names,
//                       numbers and labels come from content.generated.json (written by build.py from /content).
// Emails (email.ts): one shared Outlook-safe layout, HTML + a real text/plain part. Reception notification:
//   Reply-To = the guest's email only when one was given. Guest emails: only when an email was given
//   (decision 23 Oct 2026 — phone/WhatsApp is the required contact). Partner confirmation: always (email required).
// Senders: notification from BOOKING_FROM_RECEPTION; confirmation from BOOKING_FROM_GUEST (Reply-To = the matching
//   recipients — branch or partners — or the sender address).
// Test mode (Q10): a request with header x-armada-test = BOOKING_TEST_TOKEN (secret; its hash also in
//   internal.test_tokens) is stored as is_test, skips the rate limit and sends every email to Resend's sink address
//   instead of the hotel mailboxes. Without a valid token the header is ignored.
// Secrets: RESEND_API_KEY, SUPABASE_SERVICE_ROLE_KEY (automatic), BOOKING_ALLOWED_ORIGINS, BOOKING_IP_SALT,
//   BOOKING_TEST_TOKEN.
// Email never blocks the guest: once the request is stored, a Resend failure is logged with the ref and the
//   response is still { ok, ref }. Only "not stored AND notification not emailed" returns 500.
// Abuse: honeypot field `website` (filled → 200 with a ref, nothing stored or sent); a per-IP limit of RATE_LIMIT hits
//   per RATE_WINDOW_SECONDS (429) on the address the platform sets (_shared/client-ip.ts — never a client header);
//   after validation a limit per phone (E.164 digits) and per email (lower-cased) over 24 h — bookings PHONE_LIMIT /
//   EMAIL_LIMIT, partner enquiries PARTNER_LIMIT (4 Nov 2026). Salted hashes only; all fail open. Test mode skips them
//   unless x-armada-test-limits names them (ip, phone, email), then on test-only keys.
// Deployed with verify_jwt = false (supabase/config.toml): a public form endpoint; CORS limits the origins.
import { parsePhoneNumberFromString } from 'npm:libphonenumber-js@1.12.10/min';
import { siteOrigins } from '../_shared/site-cors.ts';
import content from './content.generated.json' with { type: 'json' };
import { EMAIL, intIn, isBuiltinPlan, isMealPlan, ISO_DATE, nightsBetween, riyadhToday, teamTokenOk, validateBooking, validatePartnerContact, type BookingSource, type ValidBooking } from './rules.ts';
import {
  bookingCancelled,
  bookingConfirmation,
  bookingConfirmed,
  bookingNotification,
  confirmedNotification,
  loginCodeMail,
  lowInventoryAlert,
  partnerConfirmation,
  partnerNotification,
  staffLinkMail,
  type Mail,
  type EventQuote,
  type Quote,
} from './email.ts';
import { makeRef } from '../_shared/ref.ts';
import { emailKey, phoneKey, platformClientIp } from '../_shared/client-ip.ts';
import { BOOKING_LIMIT_WINDOW_SECONDS, BOOKING_PHONE_LIMIT } from './limits.ts';
import { verifyTurnstile } from '../_shared/turnstile.ts';
import { eyabInvite } from '../_shared/eyab-invite.ts';
import { sendWhatsApp } from './whatsapp-send.ts';
import { route } from './notify.ts';
import { WA_TEMPLATES, type WaTemplate } from './whatsapp.ts';
import { testEcho } from './test-echo.ts';
import { guestReason, isCancelReason, reasonNotifies } from './cancel-reasons.ts';

type Locale = 'ar' | 'en';

interface Payload {
  locale: Locale;
  branch: string;
  check_in: string;
  check_out: string;
  adults: string | number;
  children?: string | number;
  children_ages?: Array<string | number>;
  /** one age band per child (7 Dec 2026 — the booking form); exact ages above still accepted */
  children_bands?: Array<string | number>;
  extra_beds?: string | number;
  room?: string;
  breakfast?: string;
  /** the meal plan (6 Dec 2026, rules.ts → MEAL_PLANS); an older page sends breakfast instead */
  meal_plan?: string;
  name: string;
  phone: string;
  country?: string;
  email?: string;
  notes?: string;
  page?: string;
  /** the total the form showed (phase 2a); the database refuses to confirm on a different total */
  quoted_total?: string | number;
  /** an offer's promo code (2 Nov 2026); the database applies it or refuses it (422 fields.promo_code) */
  promo_code?: string;
  /** the booking form's marketing consent (3 Nov 2026): optional; recorded with the text version the form showed */
  marketing_consent?: boolean | string;
  consent_version?: string;
  /** the visit's first-touch source (part G): utm values, click-id presence, referrer domain, landing path */
  visit?: Record<string, unknown>;
  /** «مصدر الحجز» (11 Nov 2026): taken only together with a valid team_token (an internal device); otherwise ignored and
   *  the booking is stored as website */
  booking_source?: string;
  /** the internal device's token (content/team.json → token_sha256 holds its SHA-256) */
  team_token?: string;
  /** honeypot — hidden on the form, must stay empty */
  website?: string;
  /** QA only, with a valid test token: 'staff-emails' sends the dashboard staff emails as [TEST] samples to `to`;
   *  'status' reads Resend's last event of `ids` (26 Oct 2026); 'wa-send' sends ONE real template message with a fake
   *  ref (logged as test) to `wa_to`; 'wa-log' reads the WhatsApp log of one test ref (28 Oct 2026);
   *  'cancel-email' sends the guest cancellation email with a fake ref and `reason` to `to` (9 Nov 2026);
   *  'guest-email' sends the guest request-received (`kind` request) or confirmed (`kind` confirmed) email with a fake
   *  ref and the «انضم إلى إياب» line to `to` (9 Nov 2026) */
  preview?: string;
  kind?: string;
  wa_to?: string;
  template?: string;
  /** QA 'wa-send' (booking_cancelled) / 'cancel-email': the reason code (content/policies.json → cancellation_reasons) */
  reason?: string;
  /** QA 'wa-send': refuse the primary template before YCloud, so the v1 fallback is really sent (9 Nov 2026) */
  fail_primary?: boolean;
  to?: string[];
  ids?: string[];
  /** 'booking' (default) or a partner enquiry type from content/partners.json → enquiry_types */
  request_type?: string;
  /** partner enquiries only */
  organisation?: string;
  rooms?: string | number;
  meals?: string;
}

type Scope = 'branch' | 'partners' | 'central';

interface Recipient {
  scope: Scope;
  branch_slug: string | null;
  email: string;
}

/** Branch slugs the forms may send; 'both' is accepted on partner enquiries only. No "any" option exists. */
const KNOWN_BRANCHES: string[] = content.branches.map((b: { slug: string }) => b.slug);
const BOTH = 'both';

const RATE_LIMIT = 5;
const RATE_WINDOW_SECONDS = 3600;
/** per normalised phone and per email, over 24 h (Ahmed, 4 Nov 2026): a guest may try several dates in a day — the phone
 *  rule lives in limits.ts, read here and by the Guest Hub's adapter (14 Nov 2026) */
const PHONE_LIMIT = BOOKING_PHONE_LIMIT;
const EMAIL_LIMIT = 6;
/** partner enquiries: per phone and per email, over 24 h */
const PARTNER_LIMIT = 4;
const DAY_SECONDS = BOOKING_LIMIT_WINDOW_SECONDS;

/** Resend's delivered-sink: test-mode emails land here instead of the hotel mailboxes. */
const TEST_SINK = 'delivered@resend.dev';

/** Sender identities (decision 22 Oct 2026). Overridable by secret only to switch the verified domain. */
const FROM_RECEPTION = Deno.env.get('BOOKING_FROM_RECEPTION') ?? 'Armada Residence Bookings <no-reply@armadaresidence.com>';
const FROM_GUEST = Deno.env.get('BOOKING_FROM_GUEST') ?? 'أرمادا ريزيدنس | Armada Residence <reservation@armadaresidence.com>';

const allowedOrigins = siteOrigins;

function cors(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') ?? '';
  const allow = allowedOrigins.includes(origin) ? origin : allowedOrigins[0];
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-armada-test, x-armada-test-mail, x-armada-test-wa, x-armada-test-limits',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
}

function json(req: Request, status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors(req), 'Content-Type': 'application/json; charset=utf-8' },
  });
}

/** "2026-10-22 14:05 (Asia/Riyadh)" — the hotel's local time, whatever the runtime's zone. */
function riyadhNow(): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Riyadh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date());
  const p = (type: string) => parts.find((x) => x.type === type)?.value ?? '';
  return `${p('year')}-${p('month')}-${p('day')} ${p('hour')}:${p('minute')} (Asia/Riyadh)`;
}

/** Address part of "Name <addr>" (or the string itself). */
function addressOf(from: string): string {
  const m = from.match(/<([^>]+)>/);
  return (m ? m[1] : from).trim().toLowerCase();
}

/** ٠١٢… / ۰۱۲… → 0-9 */
const latinDigits = (s: string) => String(s ?? '').replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x06f0));

/** Valid per country (or as an international number) → E.164; anything else → null. */
function phoneE164(raw: string, country: string): string | null {
  const v = latinDigits(raw).replace(/[\s\-().]/g, '').replace(/^00/, '+');
  if (!v) return null;
  try {
    const n = v.startsWith('+') ? parsePhoneNumberFromString(v) : parsePhoneNumberFromString(v, (country || 'SA') as never);
    return n && n.isValid() ? n.number : null;
  } catch {
    return null;
  }
}

/** a salted SHA-256 of a limit key (an address, a phone, an email — never stored in clear) */
async function ipHash(key: string): Promise<string> {
  const salt = Deno.env.get('BOOKING_IP_SALT') ?? 'armada-booking';
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}:${key}`));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Constant-time string compare (test token). */
function sameSecret(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/** Test mode may also ask for no email at all (x-armada-test-mail: none) so a race test does not burn the Resend quota. */
function testWantsMail(req: Request): boolean {
  return (req.headers.get('x-armada-test-mail') ?? '').toLowerCase() !== 'none';
}

/** The test token when the request carries it AND it matches the secret; otherwise null (header ignored). */
function testToken(req: Request): string | null {
  const given = req.headers.get('x-armada-test') ?? '';
  const secret = Deno.env.get('BOOKING_TEST_TOKEN') ?? '';
  return sameSecret(given, secret) ? given : null;
}

function serviceHeaders(key: string): Record<string, string> {
  return { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
}

function serviceEnv(): { url: string; key: string } | null {
  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) {
    console.error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing');
    return null;
  }
  return { url, key };
}

/** one hit on a limit key; true = over `limit` in the window. Fails open on any error so a throttle outage never
 * blocks a guest. `test` keys live apart from real ones. */
async function overLimit(key: string, limit: number, windowSeconds: number, test: boolean): Promise<boolean> {
  const env = serviceEnv();
  if (!env) return false;
  try {
    const hash = (test ? 'test:' : '') + (await ipHash(key));
    const res = await fetch(`${env.url}/rest/v1/rpc/booking_request_hit`, {
      method: 'POST',
      headers: serviceHeaders(env.key),
      body: JSON.stringify({ p_ip_hash: hash, p_window_seconds: windowSeconds }),
    });
    if (!res.ok) {
      console.error('rate limit check failed', res.status, await res.text());
      return false;
    }
    const hits = Number(await res.text());
    return Number.isFinite(hits) && hits > limit;
  } catch (e) {
    console.error('rate limit check failed', String(e));
    return false;
  }
}

/** the per-IP limit on the platform's address only; none known → skipped (logged) */
async function rateLimited(req: Request, test: boolean): Promise<boolean> {
  const ip = platformClientIp(req);
  if (!ip) {
    console.warn('rate limit: no platform client address — per-IP limit skipped');
    return false;
  }
  return overLimit(`ip:${ip}`, RATE_LIMIT, RATE_WINDOW_SECONDS, test);
}

/** test mode applies a limit only when x-armada-test-limits names it */
function limitApplies(req: Request, token: string | null, name: 'ip' | 'phone' | 'email'): boolean {
  if (!token) return true;
  return (req.headers.get('x-armada-test-limits') ?? '').split(/[\s,]+/).includes(name);
}

// ── QA: dashboard staff email preview (Ahmed, 26 Oct 2026) ──────────────────────────────────────────────────────
// With a valid test token only. Renders the three staff emails through the SAME builders as the Auth templates and the
// login-code function (email.ts → staffLinkMail / loginCodeMail) with sample values — a reset / invite link that
// verifies nothing, the code 482917 — and sends each with the subject «[TEST] …» from no-reply@ to the given addresses.
// + one reception notification (sample ref AR-20991231-TEST). Recipients: the armadaresidence.com domain or an existing
// dashboard user (Auth) only. Nothing is stored; no Auth user,
// token or code is created. 'status' returns Resend's last event for the ids it sent.
const STAFF_FROM = 'أرمادا ريزيدنس | Armada Residence <no-reply@armadaresidence.com>';
const ADMIN_BASE = String(content.admin_url).replace(/\/$/, '');
const SAMPLE_TOKEN = 'test_0000000000000000000000000000000000000000000000000000';

async function knownStaffEmails(): Promise<Set<string>> {
  const env = serviceEnv();
  if (!env) return new Set();
  const res = await fetch(`${env.url}/auth/v1/admin/users?per_page=200`, { headers: serviceHeaders(env.key) });
  if (!res.ok) return new Set();
  const body = (await res.json()) as { users?: { email?: string }[] };
  return new Set((body.users ?? []).map((u) => String(u.email ?? '').toLowerCase()).filter(Boolean));
}

async function previewStaffEmails(req: Request, p: Payload): Promise<Response> {
  const key = Deno.env.get('RESEND_API_KEY');
  if (!key) return json(req, 500, { ok: false, error: 'RESEND_API_KEY missing' });
  const to = [...new Set((Array.isArray(p.to) ? p.to : []).map((x) => String(x).trim().toLowerCase()))].filter((x) => EMAIL.test(x)).slice(0, 5);
  const staff = await knownStaffEmails();
  const allowed = to.filter((x) => x.endsWith('@armadaresidence.com') || staff.has(x));
  if (!allowed.length || allowed.length !== to.length) return json(req, 400, { ok: false, error: 'recipients: armadaresidence.com or a dashboard user only' });
  const mails: [string, Mail][] = [
    ['invite', staffLinkMail(content, { kind: 'invite', link: `${ADMIN_BASE}/set-password?token_hash=${SAMPLE_TOKEN}&type=invite` })],
    ['recovery', staffLinkMail(content, { kind: 'recovery', link: `${ADMIN_BASE}/set-password?token_hash=${SAMPLE_TOKEN}&type=recovery` })],
    ['login-code', loginCodeMail(content, { code: '482917', requestedAt: new Date().toISOString(), device: 'Chrome · Windows' })],
    // one reception notification (26 Oct 2026): the booking emails share the same header and footer
    ['booking-notification', bookingNotification(content, {
      ref: 'AR-20991231-TEST', locale: 'ar', branch: 'airport-road', room: 'one-bedroom-suite', check_in: '2099-12-01', check_out: '2099-12-04',
      nights: 3, adults: 2, children: 0, extraBeds: 0, extraBedFee: Number(content.extra_bed_fee) || 0, needsCoordination: false, capacity: 2,
      breakfast: 'without', name: 'تجربة النظام', phone: '+966500000000', email: '', notes: 'TEST — ignore', receivedAt: 'TEST',
    } as unknown as Parameters<typeof bookingNotification>[1])],
  ];
  const sent: { kind: string; id: string | null; status: number }[] = [];
  for (const addr of allowed) {
    for (const [kind, m] of mails) {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: STAFF_FROM, to: [addr], subject: `[TEST] ${m.subject}`, html: m.html, text: m.text }),
      });
      const b = (await res.json().catch(() => ({}))) as { id?: string };
      sent.push({ kind, id: b.id ?? null, status: res.status });
    }
  }
  console.log('staff email preview sent', sent.map((x) => `${x.kind}:${x.status}`).join(' '));
  return json(req, 200, { ok: sent.every((x) => x.status < 300 && x.id), sent });
}

async function previewStatus(req: Request, p: Payload): Promise<Response> {
  const key = Deno.env.get('RESEND_API_KEY');
  if (!key) return json(req, 500, { ok: false, error: 'RESEND_API_KEY missing' });
  const ids = (Array.isArray(p.ids) ? p.ids : []).map(String).filter((x) => /^[0-9a-f-]{36}$/.test(x)).slice(0, 20);
  const out: { id: string; last_event: string | null; subject: string | null }[] = [];
  for (const id of ids) {
    const res = await fetch(`https://api.resend.com/emails/${id}`, { headers: { Authorization: `Bearer ${key}` } });
    const b = (await res.json().catch(() => ({}))) as { last_event?: string; subject?: string };
    out.push({ id, last_event: b.last_event ?? null, subject: b.subject ?? null });
  }
  return json(req, 200, { ok: true, emails: out });
}

/** QA (test token only): one REAL send of a template with sample values and a fake ref «AR-20991231-…», logged in
 *  public.whatsapp_messages as a test row (trigger 'qa') — used once after deploy to see the message arrive. */
async function previewWaSend(req: Request, p: Payload): Promise<Response> {
  const template = String(p.template ?? '') as WaTemplate;
  const branch = String(p.branch ?? '');
  const to = String(p.wa_to ?? '');
  if (!WA_TEMPLATES.includes(template) || !KNOWN_BRANCHES.includes(branch) || !/^\+[1-9]\d{7,14}$/.test(to)) return json(req, 400, { ok: false, error: 'template, branch, wa_to (E.164)' });
  const L: Locale = p.locale === 'en' ? 'en' : 'ar';
  const today = riyadhToday();
  const plus = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
  const room = content.rooms.find((r: { branch: string }) => r.branch === branch)?.slug ?? '';
  const ref = `AR-20991231-${makeRef().slice(-4)}`;
  // the total is the sample value Meta approved with the template — a test message, never a quote
  const quote = { nights: [], count: 3, room_total: 910, breakfast: 'without', breakfast_total: 0, extra_beds: 0, extra_bed_fee: 0, extra_beds_total: 0, total: 910 } as Quote;
  // a cancellation carries the reason code (9 Nov 2026); a reason that notifies nobody (test_booking) sends nothing — as booking-admin
  const reason = template === 'booking_cancelled' ? String(p.reason ?? '') : '';
  if (template === 'booking_cancelled' && !isCancelReason(reason)) return json(req, 400, { ok: false, error: 'reason' });
  if (reason && !reasonNotifies(content, reason)) return json(req, 200, { ok: true, ref, template, branch, locale: L, reason, sent: false, note: 'the reason sends the guest nothing' });
  const sentAt = new Date().toISOString();
  const r = await sendWhatsApp(content, { template, booking: { ref, locale: L, branch, room, check_in: plus(7), check_out: plus(10), name: L === 'ar' ? 'تجربة النظام' : 'System test', phone: to, quote, cancelReason: reason || null }, reservationId: null, test: false, qaLive: true, trigger: 'qa', qaFailPrimary: p.fail_primary === true });
  return json(req, 200, { ok: r.accepted, ref, template, branch, locale: L, reason: reason || undefined, sent_at: sentAt, status: r.status, ycloud_id: r.messageId, error_code: r.errorCode, fallback: Boolean(r.fallback) });
}

/** QA (test token only, 9 Nov 2026): the guest cancellation email — built by email.ts exactly as booking-admin builds it,
 *  with the reason's phrase — for a FAKE ref (AR-20991231-…), sent through Resend to `to` (armadaresidence.com or a
 *  dashboard user only, as 'staff-emails'). A reason that notifies nobody (test_booking) sends nothing. */
async function previewCancelEmail(req: Request, p: Payload): Promise<Response> {
  const key = Deno.env.get('RESEND_API_KEY');
  if (!key) return json(req, 500, { ok: false, error: 'RESEND_API_KEY missing' });
  const branch = String(p.branch ?? '');
  const reason = String(p.reason ?? '');
  const to = [...new Set((Array.isArray(p.to) ? p.to : []).map((x) => String(x).trim().toLowerCase()))].filter((x) => EMAIL.test(x)).slice(0, 2);
  if (!KNOWN_BRANCHES.includes(branch) || !isCancelReason(reason) || !to.length) return json(req, 400, { ok: false, error: 'branch, reason, to' });
  const staff = await knownStaffEmails();
  if (!to.every((x) => x.endsWith('@armadaresidence.com') || staff.has(x))) return json(req, 400, { ok: false, error: 'recipients: armadaresidence.com or a dashboard user only' });
  const ref = `AR-20991231-${makeRef().slice(-4)}`;
  if (!reasonNotifies(content, reason)) return json(req, 200, { ok: true, ref, branch, reason, sent: false, note: 'the reason sends the guest nothing' });
  const L: Locale = p.locale === 'en' ? 'en' : 'ar';
  const today = riyadhToday();
  const plus = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
  const room = content.rooms.find((r: { branch: string }) => r.branch === branch)?.slug ?? '';
  const mail = bookingCancelled(content, {
    ref, locale: L, branch, room, check_in: plus(7), check_out: plus(10), nights: 3, adults: 2, children: 0, extraBeds: 0, extraBedFee: Number(content.extra_bed_fee) || 0,
    needsCoordination: false, capacity: 2, breakfast: 'without', name: L === 'ar' ? 'تجربة النظام' : 'System test', phone: '+966500000000', email: to[0], notes: '', receivedAt: 'TEST',
    cancelReason: { ar: guestReason(content, reason, 'ar'), en: guestReason(content, reason, 'en') },
  });
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM_GUEST, to, subject: `[TEST] ${mail.subject}`, html: mail.html, text: mail.text }),
  });
  const b = (await res.json().catch(() => ({}))) as { id?: string };
  console.log('cancel email preview', ref, reason, branch, res.status);
  return json(req, 200, { ok: res.status < 300 && Boolean(b.id), ref, branch, reason, id: b.id ?? null, status: res.status });
}

/** QA (test token only, 9 Nov 2026): the guest request-received / confirmed email — built by email.ts as the live
 *  functions build it, with the «انضم إلى إياب» line — for a FAKE ref (AR-20991231-…) and a FAKE invite (a token no
 *  booking has: the club page then shows its plain form), sent to `to` (armadaresidence.com or a dashboard user only). */
async function previewGuestEmail(req: Request, p: Payload): Promise<Response> {
  const key = Deno.env.get('RESEND_API_KEY');
  if (!key) return json(req, 500, { ok: false, error: 'RESEND_API_KEY missing' });
  const branch = String(p.branch ?? '');
  const kind = p.kind === 'confirmed' ? 'confirmed' : p.kind === 'request' ? 'request' : '';
  const to = [...new Set((Array.isArray(p.to) ? p.to : []).map((x) => String(x).trim().toLowerCase()))].filter((x) => EMAIL.test(x)).slice(0, 2);
  if (!KNOWN_BRANCHES.includes(branch) || !kind || !to.length) return json(req, 400, { ok: false, error: 'branch, kind, to' });
  const staff = await knownStaffEmails();
  if (!to.every((x) => x.endsWith('@armadaresidence.com') || staff.has(x))) return json(req, 400, { ok: false, error: 'recipients: armadaresidence.com or a dashboard user only' });
  const ref = `AR-20991231-${makeRef().slice(-4)}`;
  const L: Locale = p.locale === 'en' ? 'en' : 'ar';
  const today = riyadhToday();
  const plus = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
  const room = content.rooms.find((r: { branch: string }) => r.branch === branch)?.slug ?? '';
  const site = String(content.live_url ?? content.site_url).replace(/\/$/, '');
  const fake = `00000000-0000-4000-8000-000000000000.${'0'.repeat(32)}`;
  const q = `?src=booking-email&invite=${fake}`;
  const bm = {
    ref, locale: L, branch, room, check_in: plus(7), check_out: plus(10), nights: 3, adults: 2, children: 0, extraBeds: 0, extraBedFee: Number(content.extra_bed_fee) || 0,
    needsCoordination: false, capacity: 2, breakfast: 'without' as const, name: L === 'ar' ? 'تجربة النظام' : 'System test', phone: '+966500000000', email: to[0], notes: '', receivedAt: 'TEST',
    eyabInvite: { ar: `${site}/club/${q}`, en: `${site}/en/club/${q}` },
  };
  const nights = [0, 1, 2].map((i) => ({ night: plus(7 + i), price: 200 }));
  const quote: Quote = { nights, count: 3, room_total: 600, breakfast: 'without', breakfast_total: 0, extra_beds: 0, extra_bed_fee: bm.extraBedFee, extra_beds_total: 0, total: 600 };
  const mail = kind === 'confirmed' ? bookingConfirmed(content, { ...bm, quote, confirmedBy: null }) : bookingConfirmation(content, bm);
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM_GUEST, to, subject: `[TEST] ${mail.subject}`, html: mail.html, text: mail.text }),
  });
  const b = (await res.json().catch(() => ({}))) as { id?: string };
  console.log('guest email preview', ref, kind, branch, L, res.status);
  return json(req, 200, { ok: res.status < 300 && Boolean(b.id), ref, kind, branch, locale: L, id: b.id ?? null, status: res.status });
}

/** QA (test token only): the WhatsApp log rows of one TEST ref (scripts/whatsapp-check.mjs --live). Test rows only,
 *  and only ref, template, language, branch, status, YCloud message id and error — never a phone number, a name or the
 *  message text (the table holds no text; a number inside YCloud's error text is masked). */
async function previewWaLog(req: Request, p: Payload & { ref?: string }): Promise<Response> {
  const env = serviceEnv();
  const ref = String(p.ref ?? '');
  if (!env || !/^AR-\d{8}-[A-Z0-9]{4}$/.test(ref)) return json(req, 400, { ok: false, error: 'ref' });
  const res = await fetch(`${env.url}/rest/v1/whatsapp_messages?ref=eq.${ref}&is_test=eq.true&select=ref,template,language,branch,status,ycloud_id,error_code,error&order=created_at`, { headers: serviceHeaders(env.key) });
  const rows = res.ok ? ((await res.json()) as { error: string | null }[]) : [];
  for (const r of rows) if (r.error) r.error = r.error.replace(/\+?\d[\d\s().-]{6,}\d/g, '[number]');
  return json(req, 200, { ok: res.ok, rows });
}

/** One validated submission, both request types. */
interface Row {
  locale: Locale;
  requestType: string;
  branch: string;
  check_in: string;
  check_out: string;
  nights: number;
  adults: number;
  /** NULL when the guest was not asked (room only, 6 Dec 2026) */
  children: number | null;
  childrenAges: number[];
  /** the age bands the form sent (7 Dec 2026), else [] */
  childrenBands: number[];
  extraBeds: number;
  needsCoordination: boolean;
  capacity: number;
  room: string;
  breakfast: 'with' | 'without' | null;
  /** the meal plan code (bookings only, 6 Dec 2026) */
  mealPlan?: string | null;
  /** the event meal's id (bookings only, 13 Dec 2026), '' = none */
  mealEvent?: string;
  name: string;
  phone: string;
  email: string;
  notes: string;
  page: string;
  organisation: string;
  roomsRequested: number | null;
  meals: string;
  /** an offer's promo code, upper case ('' = none) */
  promoCode: string;
  /** the marketing consent box was ticked, with the consent text's version (content/club.json) — bookings only */
  marketingConsent?: boolean;
  consentVersion?: string;
  visit?: Record<string, unknown> | null;
  /** «مصدر الحجز» (11 Nov 2026): bookings only — website unless an internal device named one */
  bookingSource?: BookingSource;
}

type Validation = { ok: true; row: Row } | { ok: false; error: string; fields?: Record<string, string> };

/** The QA room type (public.qa_fixture 'setup'): one per branch, known to rules.ts only in test mode. */
const QA_ROOMS = content.branches.map((b: { slug: string }) => ({ slug: 'qa-test-room', branch: b.slug, capacity: 2, extra_beds_max: 1, availability: 'available' }));

/** A room type the website offers now, with its names (public.site_room_types). */
interface LiveRoom {
  slug: string;
  branch: string;
  name_ar: string;
  name_en: string;
  capacity: number;
  extra_beds_max: number;
  availability: string;
}
let liveCache: { at: number; rooms: LiveRoom[] } | null = null;
/** The room types as the dashboard «الغرف» holds them right now (10 Nov 2026): public.site_room_types (the shown types
 *  of the shown branches, bookable or not), cached one minute per instance. The server rules (the type exists and is
 *  bookable, its capacity and extra beds) and the room names in the emails and WhatsApp follow the dashboard, not the
 *  content baked into this function at deploy; null (→ content.rooms) when the read fails. */
/** A plan added from «الوجبات والخطط» (13 Dec 2026) named from its own row when no quote carries the name (a request
 *  for «أي غرفة متاحة»); the six built-in plans keep the form's labels. Never throws: no name = the email's fallback. */
async function planNames(code: string | null): Promise<{ ar: string | null; en: string | null } | null> {
  const env = serviceEnv();
  if (!env || !code || isBuiltinPlan(code) || !isMealPlan(code)) return null;
  try {
    const res = await fetch(`${env.url}/rest/v1/meal_plans?code=eq.${encodeURIComponent(code)}&select=name_ar,name_en`, { headers: serviceHeaders(env.key) });
    if (!res.ok) return null;
    const rows = (await res.json()) as { name_ar: string; name_en: string }[];
    return rows[0] ? { ar: rows[0].name_ar, en: rows[0].name_en } : null;
  } catch {
    return null;
  }
}

async function liveRooms(): Promise<LiveRoom[] | null> {
  if (liveCache && Date.now() - liveCache.at < 60_000) return liveCache.rooms;
  const env = serviceEnv();
  if (!env) return null;
  try {
    const res = await fetch(`${env.url}/rest/v1/rpc/site_room_types`, { method: 'POST', headers: serviceHeaders(env.key), body: '{}' });
    if (!res.ok) {
      console.error('site_room_types failed', res.status, await res.text());
      return null;
    }
    const rows = (await res.json()) as { slug: string; branch: string; name_ar: string; name_en: string; capacity: number; extra_beds_max: number; bookable: boolean }[];
    const rooms = rows.map((r) => ({ slug: r.slug, branch: r.branch, name_ar: r.name_ar, name_en: r.name_en, capacity: Number(r.capacity), extra_beds_max: Number(r.extra_beds_max ?? 0), availability: r.bookable ? 'available' : 'sold_out' }));
    liveCache = { at: Date.now(), rooms };
    return rooms;
  } catch (e) {
    console.error('site_room_types failed', String(e));
    return null;
  }
}

function validate(p: Payload, test = false, live: LiveRoom[] | null = null, internal = false): Validation {
  const locale: Locale = p.locale === 'en' ? 'en' : 'ar';
  const requestType = String(p.request_type ?? 'booking').trim();
  if (requestType !== 'booking' && !content.enquiry_types.includes(requestType)) return { ok: false, error: 'invalid request_type' };
  const page = String(p.page ?? '').slice(0, 500);

  if (requestType === 'booking') {
    // individual bookings: every client rule, re-run here (rules.ts), with today in Asia/Riyadh
    const r = validateBooking(
      {
        branch: p.branch,
        room: p.room,
        check_in: p.check_in,
        check_out: p.check_out,
        adults: p.adults,
        children: p.children,
        children_ages: Array.isArray(p.children_ages) ? p.children_ages : undefined,
        children_bands: Array.isArray(p.children_bands) ? p.children_bands : undefined,
        extra_beds: p.extra_beds,
        breakfast: p.breakfast,
        meal_plan: p.meal_plan,
        meal_event: typeof p.meal_event === 'string' ? p.meal_event : undefined,
        name: p.name,
        phone: p.phone,
        country: p.country,
        email: p.email,
        notes: p.notes,
        promo_code: p.promo_code,
        booking_source: p.booking_source,
      },
      {
        branches: KNOWN_BRANCHES,
        rooms: test ? [...(live ?? content.rooms), ...QA_ROOMS] : live ?? content.rooms,
        today: riyadhToday(),
        phone: phoneE164,
        // «مصدر الحجز» (11 Nov 2026): only an internal device may name one; a visitor's value is dropped (website)
        internal,
      },
    );
    if (!r.ok) return { ok: false, error: 'invalid booking request', fields: r.errors as Record<string, string> };
    const d: ValidBooking = r.data;
    return {
      ok: true,
      row: { locale, requestType, branch: d.branch, check_in: d.check_in, check_out: d.check_out, nights: d.nights, adults: d.adults, children: d.children, childrenAges: d.children_ages, childrenBands: d.children_bands, extraBeds: d.extra_beds, needsCoordination: d.needs_coordination, capacity: d.capacity, room: d.room, breakfast: d.breakfast, mealPlan: d.meal_plan, mealEvent: d.meal_event, name: d.name, phone: d.phone, email: d.email, notes: d.notes, page, organisation: '', roomsRequested: null, meals: '', promoCode: d.promo_code,
        // an internal device (a valid team token, 11 Nov 2026): never a marketing consent — staff do not consent for a guest
        marketingConsent: !internal && (p.marketing_consent === true || p.marketing_consent === 'true' || p.marketing_consent === 'yes'),
        consentVersion: String(p.consent_version ?? ''),
        visit: p.visit && typeof p.visit === 'object' && !Array.isArray(p.visit) ? p.visit : null,
        bookingSource: d.booking_source },
    };
  }

  // partner enquiries: the partner form sends branch 'both' or a slug; the contact fields follow the booking form's
  // rules (rules.ts → validatePartnerContact, 26 Oct 2026): company with letters, name, phone E.164, email required
  const contact = validatePartnerContact({ organisation: p.organisation, name: p.name, phone: p.phone, country: p.country, email: p.email }, phoneE164);
  if (!contact.ok) return { ok: false, error: 'invalid partner enquiry', fields: contact.errors as Record<string, string> };
  const branchSlug = typeof p.branch === 'string' ? p.branch.trim() : '';
  if (branchSlug !== BOTH && !KNOWN_BRANCHES.includes(branchSlug)) return { ok: false, error: 'invalid branch' };
  if (!ISO_DATE.test(p.check_in) || !ISO_DATE.test(p.check_out)) return { ok: false, error: 'invalid dates' };
  if (p.check_out <= p.check_in) return { ok: false, error: 'check-out must be after check-in' };
  if (p.check_in < riyadhToday()) return { ok: false, error: 'check-in in the past' };
  const adults = intIn(p.adults, 1, 999);
  if (adults === null) return { ok: false, error: 'invalid guests' };
  const { name, phone, email, organisation } = contact.data;
  const roomsRequested = p.rooms === undefined || p.rooms === '' ? null : intIn(p.rooms, 1, 500);
  if (p.rooms !== undefined && p.rooms !== '' && roomsRequested === null) return { ok: false, error: 'invalid rooms' };
  return {
    ok: true,
    row: {
      locale,
      requestType,
      branch: branchSlug,
      check_in: p.check_in,
      check_out: p.check_out,
      nights: nightsBetween(p.check_in, p.check_out),
      adults,
      children: 0,
      childrenAges: [],
      childrenBands: [],
      extraBeds: 0,
      needsCoordination: false,
      capacity: 0,
      room: '',
      breakfast: null,
      name,
      phone,
      email,
      notes: String(p.notes ?? '').trim().slice(0, 1000),
      page,
      organisation,
      roomsRequested,
      meals: String(p.meals ?? '').trim().slice(0, 40),
      promoCode: '',
    },
  };
}

/** Partner enquiries (3 Nov 2026, «طلبات الشركاء»): public.partner_enquiry_store (service role) — the row and its first
 *  timeline event; the dashboard follows it up. Enquiries before 3 Nov 2026 stayed in public.booking_requests. */
async function storePartner(ref: string, d: Row, test: boolean): Promise<boolean> {
  const env = serviceEnv();
  if (!env) return false;
  try {
    const res = await fetch(`${env.url}/rest/v1/rpc/partner_enquiry_store`, {
      method: 'POST',
      headers: serviceHeaders(env.key),
      body: JSON.stringify({
        p: {
          ref,
          request_type: d.requestType,
          branch: d.branch,
          locale: d.locale,
          check_in: d.check_in,
          check_out: d.check_out,
          guests: d.adults,
          rooms: d.roomsRequested,
          meals: d.meals || null,
          organisation: d.organisation || null,
          name: d.name,
          phone: d.phone,
          email: d.email || null,
          message: d.notes || null,
          page: d.page || null,
          is_test: test,
        },
      }),
    });
    if (!res.ok) console.error('store failed', ref, res.status, await res.text());
    return res.ok;
  } catch (e) {
    console.error('store failed', ref, String(e));
    return false;
  }
}

/** What public.submit_booking answers (phase 2a). */
interface Outcome {
  status: 'confirmed' | 'request' | 'price_changed' | 'promo_invalid' | 'not_on_site' | 'meal_plan' | 'children_bands' | 'rates_closed';
  id?: string;
  ref?: string;
  reason?: string | null;
  is_test?: boolean;
  quote?: Quote | null;
  /** the promo code's verdict (2 Nov 2026): applied | better_offer | unpriced | ok, or — status promo_invalid — why it was refused */
  promo?: { code: string; status: string } | null;
  low?: { night: string; left: number }[];
  /** the event meal the booking was stored with (13 Dec 2026) — internal.price_event's snapshot */
  event?: EventQuote | null;
}

/** Individual bookings: ONE transaction in the database decides confirmed / request / price_changed. null = not stored. */
async function submitBooking(ref: string, d: Row, ua: string, quoted: string | number | undefined, token: string | null): Promise<Outcome | null> {
  const env = serviceEnv();
  if (!env) return null;
  try {
    // submit_booking_sourced (11 Nov 2026) = submit_booking with «مصدر الحجز» set on the stored row (service role only)
    const res = await fetch(`${env.url}/rest/v1/rpc/submit_booking_sourced`, {
      method: 'POST',
      headers: serviceHeaders(env.key),
      body: JSON.stringify({
        p: {
          ref,
          test_token: token,
          branch: d.branch,
          room: d.room || null,
          check_in: d.check_in,
          check_out: d.check_out,
          adults: d.adults,
          children: d.children,
          children_ages: d.childrenAges,
          // one band per child (7 Dec 2026): the database prices each through Settings → meal_child_tiers
          children_bands: d.childrenBands.length ? d.childrenBands : null,
          extra_beds: d.extraBeds,
          breakfast: d.breakfast,
          meal_plan: d.mealPlan ?? null,
          // the event meal (13 Dec 2026): the database decides whether it is offered (internal.price_event)
          meal_event: d.mealEvent || null,
          needs_coordination: d.needsCoordination,
          capacity: d.capacity,
          name: d.name,
          phone: d.phone,
          email: d.email || null,
          notes: d.notes || null,
          locale: d.locale,
          page: d.page || null,
          user_agent: ua.slice(0, 300),
          quoted_total: quoted === undefined || quoted === '' || quoted === null ? null : String(quoted),
          promo_code: d.promoCode || null,
          // only a version the site has shown (content/club.json: the current one or a previous one); the database records it
          marketing_consent: Boolean(d.marketingConsent) && [content.club_consent_version, ...(content.club_consent_previous ?? [])].includes(d.consentVersion),
          consent_version: d.consentVersion || null,
          // stored by submit_booking through internal.clean_visit (anything but the known keys dropped)
          visit: d.visit ?? null,
          // «مصدر الحجز»: website unless validate() saw a valid team token (the database checks the list again)
          booking_source: d.bookingSource ?? 'website',
        },
      }),
    });
    if (!res.ok) {
      const text = await res.text();
      // a code the database refuses (promo_<status>, 22023): nothing stored, the guest corrects the field
      const promo = /"message"\s*:\s*"promo_([a-z_]+)"/.exec(text);
      if (promo) return { status: 'promo_invalid', promo: { code: d.promoCode, status: promo[1] === 'format' ? 'format' : promo[1] } };
      // a branch or room type hidden from the site («المحتوى والظهور», 3 Nov 2026): nothing stored, no email
      if (/"message"\s*:\s*"not_on_site"/.test(text)) return { status: 'not_on_site' };
      // a meal plan not offered at the branch for every night of the stay (6 Dec 2026): nothing stored
      if (/"message"\s*:\s*"meal_plan"/.test(text)) return { status: 'meal_plan' };
      // a child's age band the Settings tiers no longer have (7 Dec 2026): nothing stored, the guest picks again
      if (/"message"\s*:\s*"children_bands"/.test(text)) return { status: 'children_bands' };
      // a night without a dated rate (Ahmed, 9 Dec 2026 — «الأساسي» never prices a stay): nothing stored, no request
      if (/"message"\s*:\s*"rates_closed"/.test(text)) return { status: 'rates_closed' };
      console.error('submit_booking failed', ref, res.status, text);
      return null;
    }
    return (await res.json()) as Outcome;
  } catch (e) {
    console.error('submit_booking failed', ref, String(e));
    return null;
  }
}

/** Active rows of booking_notification_recipients; [] (logged) when the table cannot be read. */
async function loadRecipients(ref: string): Promise<Recipient[]> {
  const env = serviceEnv();
  if (!env) return [];
  try {
    const res = await fetch(`${env.url}/rest/v1/booking_notification_recipients?active=eq.true&select=scope,branch_slug,email`, {
      headers: serviceHeaders(env.key),
    });
    if (!res.ok) {
      console.error('recipients: read failed', ref, res.status, await res.text());
      return [];
    }
    const rows = (await res.json()) as Recipient[];
    return rows
      .filter((r) => typeof r.email === 'string' && EMAIL.test(r.email))
      .map((r) => ({ scope: r.scope, branch_slug: r.branch_slug ?? null, email: r.email.trim().toLowerCase() }));
  } catch (e) {
    console.error('recipients: read failed', ref, String(e));
    return [];
  }
}

// the routing rule (To = the branch's / the partners' recipients, CC = the central ones; none → the central ones become To)
// lives in ./notify.ts since 16 Nov 2026 (Guest Hub H8), shared with the bookings made in the WhatsApp chat

interface Envelope {
  from: string;
  to: string[];
  cc?: string[];
  replyTo?: string[];
}

/** Returns the Resend message id, or null. `kind` and `ref` label the log line; form data is never logged. */
async function sendEmail(kind: string, ref: string, env: Envelope, mail: Mail, test: boolean, wantMail = true): Promise<string | null> {
  if (test && !wantMail) return 'skipped';
  const key = Deno.env.get('RESEND_API_KEY');
  if (!key) {
    console.error(`email ${kind} not sent`, ref, 'RESEND_API_KEY missing — request kept in the database');
    return null;
  }
  if (env.to.length === 0) {
    console.error(`email ${kind} not sent`, ref, 'no recipient');
    return null;
  }
  // test mode: every message goes to Resend's sink, never to a hotel mailbox or a guest
  const to = test ? [TEST_SINK] : env.to;
  const cc = test ? [] : env.cc ?? [];
  const hotelSide = kind !== 'confirmation' && kind !== 'guest-confirmed';
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: env.from,
        to,
        ...(cc.length ? { cc } : {}),
        ...(env.replyTo && env.replyTo.length ? { reply_to: env.replyTo } : {}),
        subject: test ? `[TEST] ${mail.subject}` : mail.subject,
        html: mail.html,
        text: mail.text,
      }),
    });
    if (!res.ok) {
      console.error(`email ${kind} not sent`, ref, 'resend', res.status, await res.text());
      return null;
    }
    const body = (await res.json().catch(() => ({}))) as { id?: string };
    const id = typeof body.id === 'string' ? body.id : '';
    // routing audit line (hotel addresses only — never the guest's own data)
    console.log(`email ${kind} sent`, ref, `id=${id}`, `to=${hotelSide ? to.join(';') : '[sender]'}`, `cc=${cc.join(';')}`, `reply_to=${hotelSide ? (env.replyTo?.length ? '[sender]' : '-') : (env.replyTo ?? []).join(';')}`, test ? 'TEST' : '');
    return id || 'sent';
  } catch (e) {
    console.error(`email ${kind} not sent`, ref, String(e));
    return null;
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== 'POST') return json(req, 405, { ok: false, error: 'method not allowed' });

  let payload: Payload;
  try {
    payload = (await req.json()) as Payload;
  } catch {
    return json(req, 400, { ok: false, error: 'invalid json' });
  }

  // Honeypot: a hidden field no person fills. Answer like a success so the bot moves on; store nothing.
  if (typeof payload.website === 'string' && payload.website.trim() !== '') {
    console.warn('honeypot hit');
    return json(req, 200, { ok: true, ref: makeRef(), status: 'request' });
  }
  const token = testToken(req);
  if (token && payload.preview === 'staff-emails') return previewStaffEmails(req, payload);
  if (token && payload.preview === 'status') return previewStatus(req, payload);
  if (token && payload.preview === 'wa-send') return previewWaSend(req, payload);
  if (token && payload.preview === 'wa-log') return previewWaLog(req, payload);
  if (token && payload.preview === 'cancel-email') return previewCancelEmail(req, payload);
  if (token && payload.preview === 'guest-email') return previewGuestEmail(req, payload);
  // an internal device (content/team.json, 11 Nov 2026): staff take many bookings from one office address, so the per-IP
  // limit does not apply to a valid team token (the per-phone / per-email limits and Turnstile still do)
  const teamOk = await teamTokenOk(payload.team_token, (content as { team_token_sha256?: string[] }).team_token_sha256 ?? []);
  if (!teamOk && limitApplies(req, token, 'ip') && (await rateLimited(req, Boolean(token)))) return json(req, 429, { ok: false, error: 'too many requests' });

  // Cloudflare Turnstile (content/turnstile.json; test mode skips it)
  if (!token) {
    const ts = await verifyTurnstile((payload as { turnstile_token?: unknown }).turnstile_token, platformClientIp(req), { enabled: Boolean(content.turnstile?.enabled), secret: Deno.env.get('TURNSTILE_SECRET_KEY') });
    if (!ts.ok) return json(req, 403, { ok: false, error: 'challenge' });
  }

  const live = await liveRooms();
  const v = validate(payload, Boolean(token), live, teamOk);
  if (!v.ok) return json(req, 422, { ok: false, error: v.error, ...(v.fields ? { fields: v.fields } : {}) });
  const d = v.row;
  // the room-type name the booking is made with (the reservation stores the same, reservations.room_name_*)
  const liveRoom = d.room ? (live ?? (content.rooms as LiveRoom[])).find((x) => x.slug === d.room && x.branch === d.branch) : undefined;
  const roomName = liveRoom ? { ar: liveRoom.name_ar, en: liveRoom.name_en } : null;

  // per phone and per email over 24 h (4 Nov 2026): one person changing networks still meets the limit
  {
    const partner = d.requestType !== 'booking';
    const kind = partner ? 'partner' : 'booking';
    const phoneMax = partner ? PARTNER_LIMIT : PHONE_LIMIT;
    const emailMax = partner ? PARTNER_LIMIT : EMAIL_LIMIT;
    if (d.phone && limitApplies(req, token, 'phone') && (await overLimit(`${kind}-phone:${phoneKey(d.phone)}`, phoneMax, DAY_SECONDS, Boolean(token)))) {
      return json(req, 429, { ok: false, error: 'too many requests' });
    }
    if (d.email && limitApplies(req, token, 'email') && (await overLimit(`${kind}-email:${emailKey(d.email)}`, emailMax, DAY_SECONDS, Boolean(token)))) {
      return json(req, 429, { ok: false, error: 'too many requests' });
    }
  }

  const ref = makeRef();
  const isPartner = d.requestType !== 'booking';
  const receivedAt = riyadhNow();
  const ua = req.headers.get('user-agent') ?? '';
  const test = Boolean(token);
  const wantMail = !test || testWantsMail(req);

  // ---- 1 + 2: validate (done) → store ----
  let stored: boolean;
  let outcome: Outcome | null = null;
  if (isPartner) {
    stored = await storePartner(ref, d, test);
  } else {
    outcome = await submitBooking(ref, d, ua, payload.quoted_total, token);
    if (outcome?.status === 'price_changed') {
      // nothing stored: the form shows the new price and the guest submits again
      return json(req, 409, { ok: false, error: 'price_changed', status: 'price_changed', quote: outcome.quote ?? null, promo: outcome.promo ?? null, event: outcome.event ?? null });
    }
    if (outcome?.status === 'not_on_site') {
      return json(req, 422, { ok: false, error: 'not on the site', fields: d.room ? { room: 'not_on_site' } : { branch: 'not_on_site' } });
    }
    if (outcome?.status === 'meal_plan') {
      return json(req, 422, { ok: false, error: 'meal plan not offered', fields: { meal_plan: 'meal_plan' } });
    }
    if (outcome?.status === 'children_bands') {
      return json(req, 422, { ok: false, error: 'age band not offered', fields: { children_bands: 'children_bands' } });
    }
    if (outcome?.status === 'rates_closed') {
      // the dates have no rate yet (9 Dec 2026): the form says so and offers the branch's WhatsApp
      return json(req, 422, { ok: false, error: 'rates_closed', fields: { check_in: 'rates_closed' } });
    }
    if (outcome?.status === 'promo_invalid') {
      return json(req, 422, { ok: false, error: 'invalid promo code', fields: { promo_code: outcome.promo?.status ?? 'unknown' } });
    }
    stored = outcome !== null;
  }

  // «انضم إلى إياب» (9 Nov 2026): a stored booking whose guest is not a member (the box unticked) is invited — the
  // success page's card and one line in the guest's email; the database decides (public.eyab_invite_token)
  const svc = serviceEnv();
  const invite = !isPartner && stored && outcome?.id && !d.marketingConsent && svc
    ? await eyabInvite(svc.url, svc.key, outcome.id, String(content.live_url ?? content.site_url))
    : null;

  // ---- 3 + 4: build the messages (email.ts, copy from content/) ----
  let notification: Mail;
  let confirmation: Mail | null;
  let lowAlert: Mail | null = null;
  const confirmed = outcome?.status === 'confirmed';
  if (isPartner) {
    const pm = { ref, locale: d.locale, requestType: d.requestType, organisation: d.organisation, branch: d.branch, check_in: d.check_in, check_out: d.check_out, nights: d.nights, guests: d.adults, rooms: d.roomsRequested, meals: d.meals, name: d.name, phone: d.phone, email: d.email, notes: d.notes, receivedAt };
    notification = partnerNotification(content, pm);
    confirmation = partnerConfirmation(content, pm);
  } else {
    const bm = { ref, locale: d.locale, branch: d.branch, room: d.room, roomName, check_in: d.check_in, check_out: d.check_out, nights: d.nights, adults: d.adults, children: d.children, extraBeds: d.extraBeds, extraBedFee: Number(outcome?.quote?.extra_bed_fee ?? content.extra_bed_fee), needsCoordination: d.needsCoordination, capacity: d.capacity, breakfast: d.breakfast as 'with' | 'without', mealPlan: outcome?.quote?.meal_plan ?? d.mealPlan ?? null, mealPlanName: outcome?.quote ? { ar: outcome.quote.meal_plan_name_ar ?? null, en: outcome.quote.meal_plan_name_en ?? null } : await planNames(outcome?.quote?.meal_plan ?? d.mealPlan ?? null), name: d.name, phone: d.phone, email: d.email, notes: d.notes, receivedAt, offer: outcome?.quote?.offer ?? null, promoCode: d.promoCode, eyabInvite: invite?.links ?? null, mealEvent: outcome?.event ?? null };
    if (confirmed && outcome?.quote) {
      const cm = { ...bm, quote: outcome.quote, confirmedBy: null };
      notification = confirmedNotification(content, cm);
      confirmation = d.email ? bookingConfirmed(content, cm) : null;
      if (outcome.low && outcome.low.length) lowAlert = lowInventoryAlert(content, { ref, branch: d.branch, room: d.room, roomName, nights: outcome.low });
    } else {
      notification = bookingNotification(content, bm);
      // the guest "request received" email goes out only when the guest gave an email (decision 23 Oct 2026)
      confirmation = d.email ? bookingConfirmation(content, bm) : null;
    }
  }

  // ---- recipients from Supabase, then send ----
  const rows = await loadRecipients(ref);
  const { to, cc, primary, central } = route(rows, d.branch, isPartner);
  if (to.length === 0) console.error('recipients: none active in booking_notification_recipients', ref);
  const confirmationReplyTo = primary.length ? primary : [addressOf(FROM_GUEST)];

  const [notificationId, confirmationId, lowId] = await Promise.all([
    sendEmail('notification', ref, { from: FROM_RECEPTION, to, cc, replyTo: d.email ? [d.email] : [] }, notification, test, wantMail),
    confirmation ? sendEmail(confirmed ? 'guest-confirmed' : 'confirmation', ref, { from: FROM_GUEST, to: [d.email], replyTo: confirmationReplyTo }, confirmation, test, wantMail) : Promise.resolve(null),
    // decision 2: the low-inventory alert goes to the central recipients only (never to nobody: falls back to To)
    lowAlert ? sendEmail('low-inventory', ref, { from: FROM_RECEPTION, to: central.length ? central : to }, lowAlert, test, wantMail) : Promise.resolve(null),
  ]);

  if (!stored && !notificationId) {
    return json(req, 500, { ok: false, error: 'could not store or forward the request' });
  }

  // ---- WhatsApp to the guest: after the row and the emails; never blocks (sendWhatsApp never throws) ----
  let whatsappSent = false;
  const waTemplate: WaTemplate = confirmed ? 'booking_confirmed' : 'booking_request_received';
  const waBooking = { ref, locale: d.locale, branch: d.branch, room: d.room, roomName, check_in: d.check_in, check_out: d.check_out, name: d.name, phone: d.phone, quote: confirmed ? outcome?.quote ?? null : null };
  if (!isPartner && stored && outcome?.id) {
    const wa = await sendWhatsApp(content, {
      template: waTemplate,
      booking: waBooking,
      reservationId: outcome.id,
      test,
      simulateFail: test && (req.headers.get('x-armada-test-wa') ?? '').toLowerCase() === 'fail',
    });
    whatsappSent = wa.accepted;
  }
  return json(req, 200, {
    ok: true,
    ref,
    stored,
    status: confirmed ? 'confirmed' : 'request',
    reason: confirmed ? null : outcome?.reason ?? null,
    quote: confirmed ? outcome?.quote ?? null : null,
    // the promo code's verdict (applied | better_offer | unpriced | ok) — the success page names the offer from the quote
    promo: outcome?.promo ?? null,
    is_test: test,
    hotel_email_sent: Boolean(notificationId),
    guest_email_sent: Boolean(confirmationId),
    // the guest's WhatsApp message was accepted by YCloud (test mode: built); the success page picks its sentence
    whatsapp_sent: whatsappSent,
    // «انضم إلى إياب» (9 Nov 2026): the signed invite of this booking (no personal data) — the success page's card
    // joins with it; absent for a member or a guest who ticked the box
    ...(invite ? { eyab_invite: invite.token } : {}),
    // Resend message ids (opaque) so a support thread can be traced; no addresses are returned.
    email_ids: { notification: notificationId, confirmation: confirmationId, low_inventory: lowId },
    // test bookings only: the emails' text and the WhatsApp parameters as sent (./test-echo.ts)
    ...(test && !isPartner ? { test_echo: testEcho(content, { notification, confirmation, low_inventory: lowAlert }, outcome?.id ? { template: waTemplate, booking: waBooking } : null) } : {}),
  });
});
