// Supabase Edge Function: booking-admin (phase 2a, DECISIONS.md 2026-10-25, decisions 6 + 7)
//
// The dashboard's confirm / cancel. verify_jwt = true: the caller is a signed-in dashboard user. The status change
// itself runs in the database AS THAT USER (the user's JWT is forwarded to PostgREST), so RLS and internal.can_branch
// decide — this function adds no authority of its own. Only after the database has changed the status does it read
// the reservation with the service role and send the emails (email is never sent from the browser):
//   confirm → guest «تم تأكيد حجزك» (when an email exists), reception «حجز مؤكد جديد» (To branch, CC central),
//             low-inventory alert to the central recipients when a night is now at 1 or 0.
//   cancel  → guest «إلغاء الحجز» (when an email exists). No reception email: the dashboard shows the change.
//             The reason (9 Nov 2026, DECISIONS.md «Cancellation reason to the guest»): staff pick one (reason_code,
//             required — public.staff_cancel_reservation refuses without it); the optional note is internal and never
//             sent. The guest reads the reason's phrase (content/policies.json → cancellation_reasons, cancel-reasons.ts)
//             as the email row «سبب الإلغاء» and as booking_cancelled_v2 {{6}} (v1 booking_cancelled when v2 is refused —
//             whatsapp-send.ts). The reason test_booking sends the guest nothing (no email, no WhatsApp).
// WhatsApp (task 5 A, 28 Oct 2026): confirm → after the emails, the guest gets booking_confirmed from the branch's own
//   number (../booking-request/whatsapp-send.ts; never blocks, logged in public.whatsapp_messages).
//   cancel (29 Oct 2026) → after the emails (or none, without a guest email), booking_cancelled the same way — a
//   request or a confirmed booking alike; a repeated cancel (already) sends nothing.
//   reinstate (20 Nov 2026) → public.admin_reinstate_reservation AS THE CALLER (the system admin, or the service role
//   for an approved fix): a booking cancelled by mistake back to confirmed, then exactly the confirm notifications.
//   cancel-request / cancel-approve / cancel-reject (6 Dec 2026): «طلب إلغاء» by a user without «إلغاء الحجوزات», the
//   holders' email; approval = the same cancellation and notifications (notify.ts notifyCancellation); a rejection needs a reason.
//   whatsapp-resend → public.staff_whatsapp_resend AS THE USER (bookings:edit + branch scope; only a template whose
//   last attempt failed) claims a new attempt, then this function sends it. Test bookings: built and logged, not sent.
// A notification that cannot go out after the status changed (the reservation read fails, a confirmed booking has no
// price snapshot, or an email that should go is not accepted by Resend) is never silent: console.error with the ref and
// notify_failed: true in the answer — the dashboard then shows «تم تأكيد الحجز، لكن تعذّر إرسال الإشعارات» /
// «تم إلغاء الحجز، لكن تعذّر إرسال الإشعارات». The status change itself stands either way.
// Test bookings (is_test) send every email to Resend's sink; for them only, the body field test_notify ('fail-read' |
// 'fail-send' | 'fail-wa' | 'fail-wa-v2') forces the read, the email sends, the WhatsApp send or only its v2 template to fail so the dashboard e2e can prove
// each failure path. Secrets: RESEND_API_KEY, BOOKING_FROM_RECEPTION,
// BOOKING_FROM_GUEST, SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY (automatic); browser origins in
// ../_shared/cors.ts (ADMIN_ALLOWED_ORIGINS adds to them).
import content from '../booking-request/content.generated.json' with { type: 'json' };
import { EMAIL } from '../booking-request/rules.ts';
import { eyabInvite } from '../_shared/eyab-invite.ts';
import { bookingConfirmed, confirmedNotification, lowInventoryAlert, type Mail, type Quote } from '../booking-request/email.ts';
import { cors, preflight } from '../_shared/cors.ts';
import { sendSession, sendWhatsApp, textPayload, type WaResult } from '../booking-request/whatsapp-send.ts';
import { testEcho } from '../booking-request/test-echo.ts';
import type { WaBooking, WaTemplate } from '../booking-request/whatsapp.ts';
import { isCancelReason, reasonNotifies } from '../booking-request/cancel-reasons.ts';
import { groupRoomName, notifyCancellation, notifyCancelRequest } from '../booking-request/notify.ts';

const TEST_SINK = 'delivered@resend.dev';
const FROM_RECEPTION = Deno.env.get('BOOKING_FROM_RECEPTION') ?? 'Armada Residence Bookings <no-reply@armadaresidence.com>';
const FROM_GUEST = Deno.env.get('BOOKING_FROM_GUEST') ?? 'أرمادا ريزيدنس | Armada Residence <reservation@armadaresidence.com>';

function json(req: Request, status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'Content-Type': 'application/json; charset=utf-8' } });
}

function riyadhNow(): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date());
  const p = (type: string) => parts.find((x) => x.type === type)?.value ?? '';
  return `${p('year')}-${p('month')}-${p('day')} ${p('hour')}:${p('minute')} (Asia/Riyadh)`;
}

function addressOf(from: string): string {
  const m = from.match(/<([^>]+)>/);
  return (m ? m[1] : from).trim().toLowerCase();
}

const url = () => Deno.env.get('SUPABASE_URL') ?? '';
const anonKey = () => Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const serviceKey = () => Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

/** PostgREST RPC with the service role (the hub's own sends — never a staff decision). */
async function rpcService<T>(fn: string, args: Record<string, unknown>): Promise<T | null> {
  try {
    const key = serviceKey();
    const res = await fetch(`${url()}/rest/v1/rpc/${fn}`, {
      method: 'POST', headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args),
    });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

/** 6 Dec 2026: the guest's reply after a rejected request — 'sent' | 'test' | 'flagged' (reception follows up) | 'failed' */
async function rejectReply(requestId: string): Promise<string> {
  const b = await rpcService<{ ok: boolean; message_id?: string; send?: boolean; error?: string; body?: string; context?: { from: string; to: string; provider?: string; window_expires_at: string | null; test?: boolean } }>(
    'hub_cancel_reject_reply', { p_request: requestId });
  if (!b?.ok || !b.message_id) return 'failed';
  if (!b.send || !b.context || b.context.provider === 'meta') {
    if (b.send) await rpcService('hub_send_finish', { p_message: b.message_id, p_status: 'failed', p_ycloud_id: null, p_error_code: 'no_recipient' });
    console.log('booking-admin: rejection reply flagged for reception', b.error ?? 'meta');
    return 'flagged';
  }
  let s: WaResult;
  try {
    s = await sendSession({ payload: textPayload(b.context.from, b.context.to, String(b.body ?? ''), b.message_id), windowExpiresAt: b.context.window_expires_at, test: b.context.test === true, log: null });
  } catch {
    s = { accepted: false, status: 'failed', messageId: null, errorCode: 'payload' };
  }
  const status = s.accepted ? s.status : 'failed';
  await rpcService('hub_send_finish', { p_message: b.message_id, p_status: status, p_ycloud_id: s.messageId, p_error_code: s.errorCode, p_attempts: s.attempts ?? 1, p_error_detail: s.detail ?? null });
  return s.accepted ? (status === 'test' ? 'test' : 'sent') : 'flagged';
}

/** PostgREST RPC as the signed-in user: RLS + can_branch apply exactly as in the dashboard. */
async function rpcAsUser(jwt: string, fn: string, args: Record<string, unknown>): Promise<{ ok: boolean; status: number; body: unknown }> {
  const res = await fetch(`${url()}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: anonKey(), Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  const text = await res.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch { /* plain text error */ }
  return { ok: res.ok, status: res.status, body };
}

interface ReservationRow {
  id: string;
  ref: string;
  status: string;
  branch: string;
  room_slug: string | null;
  /** the room-type name the booking was made with (10 Nov 2026) */
  roomName: { ar: string | null; en: string | null };
  check_in: string;
  check_out: string;
  nights: number;
  adults: number;
  children: number;
  extra_beds: number;
  extra_bed_fee_per_night: number | null;
  needs_coordination: boolean;
  capacity_at_request: number | null;
  breakfast: 'with' | 'without';
  guest_name: string;
  phone: string;
  email: string | null;
  notes: string | null;
  locale: 'ar' | 'en';
  pricing: Quote | null;
  is_test: boolean;
  confirmed_by_label: string | null;
  /** 9 Nov 2026: the reason staff picked at cancellation (null before) */
  cancel_reason_code: string | null;
  /** 16 Dec 2026 (multi-room chat booking): the group this room belongs to — confirmed together, notified once */
  group_id?: string | null;
  group_ref?: string | null;
  group_size?: number | null;
}

/** The reservation after the change (service role; the guest data stays inside the function). */
async function loadReservation(id: string): Promise<ReservationRow | null> {
  const key = serviceKey();
  // confirmed_by references auth.users, not public.staff: PostgREST cannot embed the staff name (PGRST200 — the read
  // failed and the dashboard's confirm / cancel sent nothing until 28 Oct 2026), so the name is a second read below
  const sel = 'id,ref,status,branch,check_in,check_out,nights,adults,children,extra_beds,extra_bed_fee_per_night,needs_coordination,capacity_at_request,breakfast,guest_name,phone,email,notes,locale,pricing,is_test,cancel_reason_code,room_name_ar,room_name_en,room_types(slug),confirmed_by,group_id,group_ref,group_size';
  const res = await fetch(`${url()}/rest/v1/reservations?id=eq.${encodeURIComponent(id)}&select=${encodeURIComponent(sel)}`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  if (!res.ok) {
    console.error('reservation read failed', id, res.status, await res.text());
    return null;
  }
  const rows = (await res.json()) as Array<Record<string, unknown>>;
  const r = rows[0];
  if (!r) return null;
  const rt = r.room_types as { slug: string } | null;
  let label: string | null = null;
  if (typeof r.confirmed_by === 'string') {
    const s = await fetch(`${url()}/rest/v1/staff?user_id=eq.${encodeURIComponent(r.confirmed_by)}&select=full_name`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
    if (s.ok) label = ((await s.json()) as { full_name: string }[])[0]?.full_name ?? null;
  }
  return { ...(r as unknown as ReservationRow), room_slug: rt?.slug ?? null, roomName: { ar: (r.room_name_ar as string | null) ?? null, en: (r.room_name_en as string | null) ?? null }, confirmed_by_label: label };
}

interface Recipient {
  scope: 'branch' | 'partners' | 'central';
  branch_slug: string | null;
  email: string;
}

async function loadRecipients(ref: string): Promise<Recipient[]> {
  const key = serviceKey();
  try {
    const res = await fetch(`${url()}/rest/v1/booking_notification_recipients?active=eq.true&select=scope,branch_slug,email`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
    if (!res.ok) {
      console.error('recipients: read failed', ref, res.status, await res.text());
      return [];
    }
    const rows = (await res.json()) as Recipient[];
    return rows.filter((r) => typeof r.email === 'string' && EMAIL.test(r.email)).map((r) => ({ ...r, email: r.email.trim().toLowerCase() }));
  } catch (e) {
    console.error('recipients: read failed', ref, String(e));
    return [];
  }
}

/** The WhatsApp values of a stored reservation (E.164 phone, the booking's language). */
const waBooking = (r: ReservationRow): WaBooking => ({ ref: r.ref, locale: r.locale, branch: r.branch, room: r.room_slug ?? '', roomName: r.roomName, check_in: r.check_in, check_out: r.check_out, name: r.guest_name, phone: r.phone, quote: r.pricing, cancelReason: r.cancel_reason_code });
const waOut = (w: WaResult) => ({ accepted: w.accepted, status: w.status, error_code: w.errorCode, fallback: Boolean(w.fallback) });

const unique = (list: string[]) => Array.from(new Set(list.map((s) => s.trim().toLowerCase()).filter(Boolean)));

function route(rows: Recipient[], branch: string) {
  const primary = unique(rows.filter((r) => r.scope === 'branch' && r.branch_slug === branch).map((r) => r.email));
  const central = unique(rows.filter((r) => r.scope === 'central').map((r) => r.email));
  let to = primary;
  let cc = central;
  if (to.length === 0) {
    to = central;
    cc = [];
  }
  cc = cc.filter((e) => !to.includes(e));
  return { to, cc, primary, central };
}

async function sendEmail(kind: string, ref: string, env: { from: string; to: string[]; cc?: string[]; replyTo?: string[] }, mail: Mail, test: boolean, forceFail = false): Promise<string | null> {
  if (forceFail) {
    console.error(`email ${kind} not sent`, ref, 'forced failure (test booking)');
    return null;
  }
  const key = Deno.env.get('RESEND_API_KEY');
  if (!key) {
    console.error(`email ${kind} not sent`, ref, 'RESEND_API_KEY missing');
    return null;
  }
  if (env.to.length === 0) {
    console.error(`email ${kind} not sent`, ref, 'no recipient');
    return null;
  }
  const to = test ? [TEST_SINK] : env.to;
  const cc = test ? [] : env.cc ?? [];
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.from, to, ...(cc.length ? { cc } : {}), ...(env.replyTo?.length ? { reply_to: env.replyTo } : {}), subject: test ? `[TEST] ${mail.subject}` : mail.subject, html: mail.html, text: mail.text }),
    });
    if (!res.ok) {
      console.error(`email ${kind} not sent`, ref, 'resend', res.status, await res.text());
      return null;
    }
    const body = (await res.json().catch(() => ({}))) as { id?: string };
    const hotelSide = kind !== 'guest-confirmed' && kind !== 'guest-cancelled';
    console.log(`email ${kind} sent`, ref, `id=${body.id ?? ''}`, `to=${hotelSide ? to.join(';') : '[guest]'}`, `cc=${cc.join(';')}`, test ? 'TEST' : '');
    return body.id ?? 'sent';
  } catch (e) {
    console.error(`email ${kind} not sent`, ref, String(e));
    return null;
  }
}

/** After a confirmation (the dashboard's confirm, or a reinstatement): the reception, guest and low-inventory emails, then
 * the guest's WhatsApp — the same for both. `claimedId`: the WhatsApp attempt the reinstatement RPC claimed. */
/** 16 Dec 2026: the rooms of a multi-room booking (service role): every room's ref, in order, and the total for all rooms */
async function loadGroup(groupId: string): Promise<{ refs: string[]; total: number | null } | null> {
  const key = serviceKey();
  try {
    const res = await fetch(`${url()}/rest/v1/reservations?group_id=eq.${encodeURIComponent(groupId)}&select=ref,total,group_no&order=group_no.asc`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
    if (!res.ok) return null;
    const rows = (await res.json()) as { ref: string; total: number | null }[];
    if (!rows.length) return null;
    const totals = rows.map((r) => Number(r.total));
    return { refs: rows.map((r) => r.ref), total: totals.every(Number.isFinite) ? Math.round(totals.reduce((a, b) => a + b, 0) * 100) / 100 : null };
  } catch {
    return null;
  }
}

async function notifyConfirmed(req: Request, id: string, out: { ref?: string; low?: { night: string; left: number }[] }, force: string, what: string, claimedId?: string, extra: Record<string, unknown> = {}): Promise<Response> {
  const res0 = force === 'fail-read' ? null : await loadReservation(id);
  // 16 Dec 2026 (multi-room): the group is confirmed as a whole — ONE reception email and ONE template for all rooms, with
  // the number the guest was given (room 1's), «N × {room}» and the total for all rooms
  const grp = res0?.group_id && Number(res0.group_size ?? 1) > 1 ? await loadGroup(res0.group_id) : null;
  const res = res0 && grp ? { ...res0, ref: res0.group_ref ?? res0.ref, roomName: groupRoomName(Number(res0.group_size), res0.roomName),
    pricing: res0.pricing && grp.total !== null ? { ...res0.pricing, total: grp.total } : res0.pricing } : res0;
  if (!res || !res.pricing) {
    console.error(`${what}: notifications not sent`, out.ref ?? id, !res ? 'reservation read failed' : 'no price snapshot');
    return json(req, 200, { ...extra, ok: true, ref: out.ref, low: out.low ?? [], emails: null, notify_failed: true });
  }
  const bm = { ref: res.ref, locale: res.locale, branch: res.branch, room: res.room_slug ?? '', roomName: res.roomName, check_in: res.check_in, check_out: res.check_out, nights: res.nights, adults: res.adults, children: res.children, extraBeds: res.extra_beds, extraBedFee: Number(res.extra_bed_fee_per_night ?? content.extra_bed_fee), needsCoordination: res.needs_coordination, capacity: res.capacity_at_request ?? 0, breakfast: res.breakfast, name: res.guest_name, phone: res.phone, email: res.email ?? '', notes: res.notes ?? '', receivedAt: riyadhNow(), quote: res0?.pricing ?? res.pricing, confirmedBy: res.confirmed_by_label ?? 'staff', eyabInvite: null as { ar: string; en: string } | null,
    group: grp ? { size: Number(res0!.group_size), refs: grp.refs, total: grp.total } : null };
  // «انضم إلى إياب» (9 Nov 2026): the guest email's one line when the guest is not a member (the database decides)
  if (res.email) bm.eyabInvite = (await eyabInvite(url(), serviceKey(), res.id, String(content.live_url ?? content.site_url)))?.links ?? null;
  const rows = await loadRecipients(res.ref);
  const { to, cc, primary, central } = route(rows, res.branch);
  const fail = force === 'fail-send';
  const lowDue = Boolean(out.low && out.low.length);
  const hotelMail = confirmedNotification(content, bm);
  const guestMail = res.email ? bookingConfirmed(content, bm) : null;
  const [n, g, l] = await Promise.all([
    sendEmail('confirmed-notification', res.ref, { from: FROM_RECEPTION, to, cc, replyTo: res.email ? [res.email] : [] }, hotelMail, res.is_test, fail),
    guestMail ? sendEmail('guest-confirmed', res.ref, { from: FROM_GUEST, to: [res.email ?? ''], replyTo: primary.length ? primary : [addressOf(FROM_GUEST)] }, guestMail, res.is_test, fail) : Promise.resolve(null),
    lowDue ? sendEmail('low-inventory', res.ref, { from: FROM_RECEPTION, to: central.length ? central : to }, lowInventoryAlert(content, { ref: res.ref, branch: res.branch, room: res.room_slug ?? '', roomName: res.roomName, nights: out.low! }), res.is_test, fail) : Promise.resolve(null),
  ]);
  const missed = [!n && 'reception', res.email && !g && 'guest', lowDue && !l && 'low-inventory'].filter(Boolean);
  if (missed.length) console.error(`${what}: notifications not sent`, res.ref, missed.join(','));
  // after the emails: the guest's WhatsApp confirmation (one per ref — an instant confirmation never reaches here; a
  // reinstatement sends the attempt its RPC claimed)
  const wa = await sendWhatsApp(content, { template: 'booking_confirmed', booking: waBooking(res), reservationId: res.id, test: res.is_test, simulateFail: force === 'fail-wa', claimedId, trigger: claimedId ? 'reinstate' : undefined });
  // test bookings only: the emails' text and the WhatsApp parameters as sent (booking-request/test-echo.ts)
  const echo = res.is_test ? { test_echo: testEcho(content, { notification: hotelMail, confirmation: guestMail }, { template: 'booking_confirmed', booking: waBooking(res) }) } : {};
  return json(req, 200, { ...extra, ok: true, ref: res.ref, low: out.low ?? [], emails: { notification: n, guest: g, low_inventory: l }, notify_failed: missed.length > 0, whatsapp: waOut(wa), ...echo });
}

interface CancelOut { ok: boolean; id?: string; ref?: string; was?: string; already?: boolean; is_test?: boolean; reason_code?: string }

/** after the database cancelled a booking (a direct cancellation or an approved request): the guest's email and WhatsApp
 *  through the ONE shared path (../booking-request/notify.ts notifyCancellation — the assistant uses it too) */
async function cancelled(req: Request, id: string, out: CancelOut, testNotify: string, reasonCode?: string): Promise<Response> {
  if (out.already) return json(req, 200, { ...out, emails: null, notify_failed: false });
  // «حجز تجريبي»: the status changes, the guest is told nothing
  if (!reasonNotifies(content, out.reason_code ?? reasonCode)) {
    console.log('cancel: guest not notified (reason test_booking)', out.ref);
    return json(req, 200, { ...out, emails: null, notify_failed: false, guest_notified: false, whatsapp: null });
  }
  const force = out.is_test === true ? testNotify : '';
  const n = await notifyCancellation(content, id, { url: url(), key: serviceKey() }, force);
  if (!n.ok) return json(req, 200, { ...out, emails: null, notify_failed: true });
  return json(req, 200, { ...out, emails: n.emails, notify_failed: n.notify_failed, guest_notified: true, whatsapp: n.whatsapp });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return preflight(req);
  if (req.method !== 'POST') return json(req, 405, { ok: false, error: 'method not allowed' });
  const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!jwt) return json(req, 401, { ok: false, error: 'sign in' });

  let body: { action?: string; id?: string; ref?: string; room_type_id?: string | null; reason_code?: string; note?: string; template?: string; test_notify?: string; guest_reply?: string };
  try {
    body = await req.json();
  } catch {
    return json(req, 400, { ok: false, error: 'invalid json' });
  }
  const id = String(body.id ?? '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json(req, 400, { ok: false, error: 'invalid id' });

  if (body.action === 'confirm') {
    const r = await rpcAsUser(jwt, 'staff_confirm_reservation', { p_id: id, p_room_type: body.room_type_id ?? null });
    if (!r.ok) return json(req, r.status === 401 || r.status === 403 ? 403 : 400, { ok: false, error: (r.body as { message?: string })?.message ?? 'confirm failed' });
    const out = r.body as { ok: boolean; ref?: string; is_test?: boolean; reason?: string; nights?: unknown; low?: { night: string; left: number }[] };
    if (!out.ok) return json(req, 200, out);
    const force = out.is_test === true ? String(body.test_notify ?? '') : '';
    return await notifyConfirmed(req, id, out, force, 'confirm');
  }

  // reinstate (20 Nov 2026 — DECISIONS.md «Reinstating a cancelled booking»): a booking cancelled by mistake back to
  // confirmed. public.admin_reinstate_reservation runs AS THE CALLER — the system admin, or the service role for a fix
  // Ahmed approved — and decides everything (the typed-back ref, the nights still free, never an overbooking); then the
  // same notifications as a confirmation, the WhatsApp through the attempt it claimed.
  if (body.action === 'reinstate') {
    const r = await rpcAsUser(jwt, 'admin_reinstate_reservation', { p_id: id, p_ref: String(body.ref ?? '') });
    if (!r.ok) return json(req, r.status === 401 || r.status === 403 ? 403 : 400, { ok: false, error: (r.body as { message?: string })?.message ?? 'reinstate failed' });
    const out = r.body as { ok: boolean; ref?: string; reason?: string; nights?: unknown; low?: { night: string; left: number }[]; message_id?: string | null; batch_id?: string };
    if (!out.ok) return json(req, 200, out);
    return await notifyConfirmed(req, id, out, '', 'reinstate', out.message_id ?? undefined, { reinstated: true, batch_id: out.batch_id });
  }

  if (body.action === 'cancel') {
    // the reason is required (the database refuses without one too); the note is optional and internal. Since 6 Dec 2026
    // the database also needs «إلغاء الحجوزات» (bookings_cancel: edit) — without it the dashboard sends «طلب إلغاء» instead
    if (!isCancelReason(body.reason_code)) return json(req, 400, { ok: false, error: 'a reason must be picked' });
    const r = await rpcAsUser(jwt, 'staff_cancel_reservation', { p_id: id, p_reason_code: body.reason_code, p_note: String(body.note ?? '').trim() || null });
    if (!r.ok) return json(req, r.status === 401 || r.status === 403 ? 403 : 400, { ok: false, error: (r.body as { message?: string })?.message ?? 'cancel failed' });
    return await cancelled(req, id, r.body as CancelOut, String(body.test_notify ?? ''), body.reason_code);
  }

  // «طلب إلغاء» (6 Dec 2026): a user without «إلغاء الحجوزات» asks; the booking is untouched. ONE email to the holders in the
  // booking's branch (public.cancel_request_approvers — never the guest's name or phone)
  if (body.action === 'cancel-request') {
    if (!isCancelReason(body.reason_code)) return json(req, 400, { ok: false, error: 'a reason must be picked' });
    const r = await rpcAsUser(jwt, 'staff_cancel_request', { p_id: id, p_reason_code: body.reason_code, p_note: String(body.note ?? '').trim() || null });
    if (!r.ok) return json(req, r.status === 401 || r.status === 403 ? 403 : 400, { ok: false, error: (r.body as { message?: string })?.message ?? 'request failed' });
    const out = r.body as { ok: boolean; created?: boolean; request_id?: string; ref?: string };
    const emailed = out.created && out.request_id ? await notifyCancelRequest(content, out.request_id, { url: url(), key: serviceKey() }) : false;
    return json(req, 200, { ...out, emailed });
  }

  // «موافقة» on a request (id = the request): the normal cancellation in the database, then the same guest notifications
  if (body.action === 'cancel-approve') {
    const r = await rpcAsUser(jwt, 'staff_cancel_request_decide', { p_request: id, p_approve: true, p_reject_reason: null });
    if (!r.ok) return json(req, r.status === 401 || r.status === 403 ? 403 : 400, { ok: false, error: (r.body as { message?: string })?.message ?? 'approve failed' });
    const out = r.body as CancelOut & { decided?: boolean; status?: string };
    if (out.decided) return json(req, 200, { ...out, emails: null, notify_failed: false });
    return await cancelled(req, String(out.id ?? ''), out, String(body.test_notify ?? ''), out.reason_code);
  }

  // «رفض» (a reason, 3–500 letters): the booking stays as it is; the requester sees the outcome in the dashboard. A request
  // the GUEST made in a conversation (6 Dec 2026, Ahmed) also needs a short guest-facing reply: sent in that conversation,
  // or — outside the 24-hour window, sending off, a blocked number — recorded as failed, so «المحادثات» shows «تعذّر
  // الإرسال» and reception sends the follow-up template. The guest is never left without an answer.
  if (body.action === 'cancel-reject') {
    const r = await rpcAsUser(jwt, 'staff_cancel_request_decide', {
      p_request: id, p_approve: false, p_reject_reason: String(body.note ?? '').trim(), p_guest_reply: String(body.guest_reply ?? '').trim() || null,
    });
    if (!r.ok) return json(req, r.status === 401 || r.status === 403 ? 403 : 400, { ok: false, error: (r.body as { message?: string })?.message ?? 'reject failed' });
    const out = r.body as { ok: boolean; rejected?: boolean; guest_reply?: boolean; ref?: string };
    if (!out.rejected || !out.guest_reply) return json(req, 200, out);
    return json(req, 200, { ...out, reply: await rejectReply(id) });
  }

  if (body.action === 'whatsapp-resend') {
    const template = String(body.template ?? '') as WaTemplate;
    const r = await rpcAsUser(jwt, 'staff_whatsapp_resend', { p_id: id, p_template: template });
    if (!r.ok) return json(req, r.status === 401 || r.status === 403 ? 403 : 400, { ok: false, error: (r.body as { message?: string })?.message ?? 'resend failed' });
    const out = r.body as { ok: boolean; reason?: string; message_id?: string };
    if (!out.ok || !out.message_id) return json(req, 200, out);
    const res = await loadReservation(id);
    if (!res) return json(req, 200, { ok: false, reason: 'not_found' });
    const wa = await sendWhatsApp(content, { template, booking: waBooking(res), reservationId: res.id, test: res.is_test, claimedId: out.message_id, trigger: 'resend' });
    return json(req, 200, { ok: true, ref: res.ref, whatsapp: waOut(wa) });
  }

  return json(req, 400, { ok: false, error: 'unknown action' });
});
