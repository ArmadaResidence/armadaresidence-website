// Guest Hub H8 (16 Nov 2026 — DECISIONS.md 2026-11-16 «Guest Hub H8»): a booking made in the WhatsApp chat gets exactly
// what a website booking gets once it is stored — the official template (`booking_confirmed` → booking_confirmed_v2, or
// `booking_request_received`) from the branch's own number, the reception email (the confirmed booking or the request)
// to the branch's recipients with the central ones copied, and the low-inventory alert to the central recipients; the
// guest's record is linked by the reservation's own insert trigger. Never `booking_confirmed` v1 (WA_TEMPLATE_NAMES).
//   - A QA conversation (is_test): the template built and logged as test, never sent; the emails to Resend's sink.
//   - A number with «يُعامَل كضيف للتجربة» on (a test reservation): the template REALLY sent (its log row marked test), so
//     Ahmed sees the real flow; no reception email (not reception's workload).
// The routing rule is the website's (`route`, also used by index.ts). No log line carries the guest's name or phone.
import { bookingCancelled, bookingNotification, cancelRequestMail, confirmedNotification, lowInventoryAlert, refundAlertMail, type Mail, type Quote } from './email.ts';
import { sendWhatsApp, type WaResult } from './whatsapp-send.ts';
import { guestReason } from './cancel-reasons.ts';
import { EMAIL } from './rules.ts';

// deno-lint-ignore no-explicit-any
type Json = any;

export const TEST_SINK = 'delivered@resend.dev';
const FROM_RECEPTION = Deno.env.get('BOOKING_FROM_RECEPTION') ?? 'Armada Residence Bookings <no-reply@armadaresidence.com>';

export interface Recipient {
  scope: string;
  branch_slug: string | null;
  email: string;
}

export function unique(list: string[]): string[] {
  return Array.from(new Set(list.map((s) => s.trim().toLowerCase()).filter(Boolean)));
}

/**
 * Bookings: To = the branch's active recipients. Partner enquiries: To = the active partners recipients.
 * CC = the active central recipients. No primary recipient → the central recipients become To.
 * Never the same address twice. `primary` is what the confirmation's Reply-To points at.
 */
export function route(rows: Recipient[], branchSlug: string, isPartner: boolean): { to: string[]; cc: string[]; primary: string[]; central: string[] } {
  const primary = unique(
    rows.filter((r) => (isPartner ? r.scope === 'partners' : r.scope === 'branch' && r.branch_slug === branchSlug)).map((r) => r.email),
  );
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

/** "2026-10-22 14:05 (Asia/Riyadh)" — the hotel's local time (index.ts riyadhNow) */
export function riyadhStamp(d = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d);
  const p = (type: string) => parts.find((x) => x.type === type)?.value ?? '';
  return `${p('year')}-${p('month')}-${p('day')} ${p('hour')}:${p('minute')} (Asia/Riyadh)`;
}

/** what the reception emails and the template need, from hub_book_draft's answer (the stored booking) */
export interface ChatBooking {
  status: 'confirmed' | 'request';
  id: string;
  ref: string;
  reason: string | null;
  quote: Quote | null;
  low: { night: string; left: number }[];
  test: boolean;
  test_guest: boolean;
  phone: string;
  name: string;
  locale: 'ar' | 'en';
  branch: string;
  room_slug: string;
  room_name_ar: string | null;
  room_name_en: string | null;
  check_in: string;
  check_out: string;
  adults: number;
  children: number;
  extra_beds: number;
  breakfast: 'with' | 'without';
  capacity: number;
  needs_coordination: boolean;
  /** 16 Dec 2026 (multi-room, same type — hub_book_draft_multi): the rooms (one request each, room 1's ref = `ref`) */
  rooms?: number;
  refs?: string[];
}
export function chatBooking(r: Json): ChatBooking | null {
  if (!r || (r.status !== 'confirmed' && r.status !== 'request') || typeof r.ref !== 'string' || typeof r.id !== 'string') return null;
  return {
    status: r.status, id: r.id, ref: r.ref, reason: r.reason ?? null, quote: r.quote ?? null, low: Array.isArray(r.low) ? r.low : [],
    test: r.test === true, test_guest: r.test_guest === true, phone: String(r.phone ?? ''), name: String(r.name ?? ''),
    locale: r.locale === 'en' ? 'en' : 'ar', branch: String(r.branch ?? ''), room_slug: String(r.room_slug ?? ''), room_name_ar: r.room_name_ar ?? null, room_name_en: r.room_name_en ?? null,
    check_in: String(r.check_in ?? ''), check_out: String(r.check_out ?? ''), adults: Number(r.adults ?? 1), children: Number(r.children ?? 0), extra_beds: Number(r.extra_beds ?? 0),
    breakfast: r.breakfast === 'with' ? 'with' : 'without', capacity: Number(r.capacity ?? 0), needs_coordination: r.needs_coordination === true,
    ...(Number(r.rooms) > 1 && Array.isArray(r.refs) ? { rooms: Number(r.rooms), refs: (r.refs as unknown[]).map(String) } : {}),
  };
}
/** 16 Dec 2026: the room name of a multi-room booking in the guest's template and the emails («2 × غرفة كينج» — the approved
 *  two_rooms format) */
export const groupRoomName = (n: number, name: { ar: string | null; en: string | null }): { ar: string | null; en: string | null } =>
  n > 1 ? { ar: name.ar ? `${n} × ${name.ar}` : null, en: name.en ? `${n} × ${name.en}` : null } : name;

/** the WhatsApp line the reception email carries in its notes (never the guest's own words) */
export const CHAT_NOTE = 'حجز من محادثة واتساب (مساعد واتساب)';

export interface NotifyEnv {
  url: string;
  key: string;
}

async function recipients(env: NotifyEnv): Promise<Recipient[]> {
  try {
    const res = await fetch(`${env.url}/rest/v1/booking_notification_recipients?active=eq.true&select=scope,branch_slug,email`, {
      headers: { apikey: env.key, Authorization: `Bearer ${env.key}` },
    });
    if (!res.ok) return [];
    return ((await res.json()) as Recipient[]).filter((r) => typeof r.email === 'string' && EMAIL.test(r.email))
      .map((r) => ({ scope: r.scope, branch_slug: r.branch_slug ?? null, email: r.email.trim().toLowerCase() }));
  } catch {
    return [];
  }
}

async function send(kind: string, ref: string, to: string[], cc: string[], replyTo: string[], mail: Mail, test: boolean): Promise<boolean> {
  const key = Deno.env.get('RESEND_API_KEY');
  if (!key || !to.length) {
    console.error(`hub booking email ${kind} not sent`, ref, key ? 'no recipient' : 'RESEND_API_KEY missing');
    return false;
  }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM_RECEPTION, to: test ? [TEST_SINK] : to, ...(!test && cc.length ? { cc } : {}), ...(replyTo.length ? { reply_to: replyTo } : {}),
        subject: test ? `[TEST] ${mail.subject}` : mail.subject, html: mail.html, text: mail.text }),
    });
    console.log(`hub booking email ${kind}`, ref, res.ok ? 'sent' : `refused ${res.status}`, test ? 'TEST' : '');
    return res.ok;
  } catch (e) {
    console.error(`hub booking email ${kind} not sent`, ref, String(e).slice(0, 80));
    return false;
  }
}

/** the template first (the guest's result line follows it), then the reception emails; never throws */
export async function notifyChatBooking(content: Json, b: ChatBooking, env: NotifyEnv): Promise<{ whatsapp: string; emails: number }> {
  const confirmed = b.status === 'confirmed';
  const rooms = Number(b.rooms ?? 1);
  // 16 Dec 2026: a multi-room request — ONE template and ONE reception email for the whole booking (room 1's ref)
  const roomName = groupRoomName(rooms, { ar: b.room_name_ar, en: b.room_name_en });
  let whatsapp = 'skipped';
  try {
    const wa = await sendWhatsApp(content, {
      template: confirmed ? 'booking_confirmed' : 'booking_request_received',
      booking: { ref: b.ref, locale: b.locale, branch: b.branch, room: b.room_slug, roomName, check_in: b.check_in, check_out: b.check_out, name: b.name, phone: b.phone,
        quote: confirmed ? b.quote : null },
      reservationId: b.id,
      // a QA conversation: built, never sent; a test guest: really sent, the log row marked test
      test: b.test && !b.test_guest,
      ...(b.test_guest ? { qaLive: true } : {}),
      trigger: 'auto',
    });
    whatsapp = wa.status;
  } catch {
    whatsapp = 'failed';
  }
  // a test guest's booking is not reception's workload: no email
  if (b.test_guest) return { whatsapp, emails: 0 };
  const nights = Math.max(1, Math.round((Date.parse(b.check_out) - Date.parse(b.check_in)) / 86_400_000));
  const bm = {
    ref: b.ref, locale: b.locale, branch: b.branch, room: b.room_slug, roomName, check_in: b.check_in, check_out: b.check_out, nights, adults: b.adults, children: b.children,
    extraBeds: b.extra_beds, extraBedFee: Number(b.quote?.extra_bed_fee ?? content.extra_bed_fee ?? 0), needsCoordination: b.needs_coordination, capacity: b.capacity,
    breakfast: b.breakfast, name: b.name, phone: b.phone, email: '', notes: CHAT_NOTE, receivedAt: riyadhStamp(), offer: b.quote?.offer ?? null, promoCode: '',
    group: rooms > 1 ? { size: rooms, refs: b.refs ?? [b.ref], total: Number.isFinite(Number(b.quote?.total)) ? Number(b.quote!.total) : null } : null,
  };
  const notification = confirmed && b.quote ? confirmedNotification(content, { ...bm, quote: b.quote, confirmedBy: null }) : bookingNotification(content, bm);
  const low = confirmed && b.low.length ? lowInventoryAlert(content, { ref: b.ref, branch: b.branch, room: b.room_slug, roomName, nights: b.low }) : null;
  const rows = await recipients(env);
  const { to, cc, central } = route(rows, b.branch, false);
  let emails = 0;
  if (await send('notification', b.ref, to, cc, [], notification, b.test)) emails++;
  if (low && (await send('low-inventory', b.ref, central.length ? central : to, [], [], low, b.test))) emails++;
  return { whatsapp, emails };
}

// ══ 6 Dec 2026 (DECISIONS.md «Cancellation permission, cancellation requests, assistant cancellations, instant chat bookings»):
// the ONE guest notification of a cancellation — the dashboard's direct cancel, an approved «طلب إلغاء» (booking-admin) and the
// assistant's cancellation (wa-automation) all call it after the database cancelled the booking: the guest «إلغاء الحجز» email
// (when the booking has an email; Reply-To the branch's recipients) with the reason's guest phrase, then booking_cancelled
// (booking_cancelled_v2 with the reason, v1 when v2 is refused) from the branch's own number. The reason test_booking sends
// nothing (the caller checks reasonNotifies). `force` (test bookings only): 'fail-read' | 'fail-send' | 'fail-wa' | 'fail-wa-v2'.
const FROM_GUEST = Deno.env.get('BOOKING_FROM_GUEST') ?? 'أرمادا ريزيدنس | Armada Residence <reservation@armadaresidence.com>';
const addressOf = (from: string) => ((/<([^>]+)>/.exec(from)?.[1]) ?? from).trim().toLowerCase();

export interface CancelledNotice {
  ok: boolean;
  ref?: string;
  emails: { guest: string | null } | null;
  notify_failed: boolean;
  whatsapp: { accepted: boolean; status: string; error_code: string | null; fallback: boolean } | null;
}

async function readCancelled(id: string, env: NotifyEnv): Promise<Json | null> {
  const sel = 'id,ref,status,branch,check_in,check_out,nights,adults,children,extra_beds,extra_bed_fee_per_night,needs_coordination,capacity_at_request,breakfast,guest_name,phone,email,notes,locale,pricing,is_test,cancel_reason_code,room_name_ar,room_name_en,room_types(slug),group_ref,group_size';
  try {
    const res = await fetch(`${env.url}/rest/v1/reservations?id=eq.${encodeURIComponent(id)}&select=${encodeURIComponent(sel)}`, { headers: { apikey: env.key, Authorization: `Bearer ${env.key}` } });
    if (!res.ok) return null;
    return ((await res.json()) as Json[])[0] ?? null;
  } catch {
    return null;
  }
}

export async function notifyCancellation(content: Json, id: string, env: NotifyEnv, force = ''): Promise<CancelledNotice> {
  const r = force === 'fail-read' ? null : await readCancelled(id, env);
  if (!r) {
    console.error('cancel: notifications not sent', id, 'reservation read failed');
    return { ok: false, emails: null, notify_failed: true, whatsapp: null };
  }
  // 16 Dec 2026: a multi-room booking is cancelled as a whole — the guest hears ONCE, with the number they were given
  if (r.group_ref) r.ref = r.group_ref;
  const roomName = groupRoomName(Number(r.group_size ?? 1), { ar: r.room_name_ar ?? null, en: r.room_name_en ?? null });
  const room = (r.room_types as { slug?: string } | null)?.slug ?? '';
  let g: string | null = null;
  if (r.email) {
    const cancelReason = { ar: guestReason(content, r.cancel_reason_code, 'ar'), en: guestReason(content, r.cancel_reason_code, 'en') };
    const bm = { ref: r.ref, locale: r.locale, branch: r.branch, room, roomName, check_in: r.check_in, check_out: r.check_out, nights: r.nights, adults: r.adults, children: r.children,
      extraBeds: r.extra_beds, extraBedFee: Number(r.extra_bed_fee_per_night ?? content.extra_bed_fee), needsCoordination: r.needs_coordination, capacity: r.capacity_at_request ?? 0,
      breakfast: r.breakfast, name: r.guest_name, phone: r.phone, email: r.email, notes: r.notes ?? '', receivedAt: riyadhStamp(), cancelReason };
    const { primary } = route(await recipients(env), r.branch, false);
    g = await sendGuest(r.ref, r.email, primary.length ? primary : [addressOf(FROM_GUEST)], bookingCancelled(content, bm), r.is_test === true, force === 'fail-send');
    if (!g) console.error('cancel: notifications not sent', r.ref, 'guest');
  }
  let wa: WaResult;
  try {
    wa = await sendWhatsApp(content, {
      template: 'booking_cancelled', reservationId: r.id, test: r.is_test === true,
      booking: { ref: r.ref, locale: r.locale, branch: r.branch, room, roomName, check_in: r.check_in, check_out: r.check_out, name: r.guest_name, phone: r.phone, quote: r.pricing, cancelReason: r.cancel_reason_code },
      simulateFail: force === 'fail-wa' ? true : force === 'fail-wa-v2' ? 'primary' : false,
    });
  } catch {
    wa = { accepted: false, status: 'failed', messageId: null, errorCode: 'exception' };
  }
  return { ok: true, ref: r.ref, emails: r.email ? { guest: g } : null, notify_failed: Boolean(r.email) && !g,
    whatsapp: { accepted: wa.accepted, status: wa.status, error_code: wa.errorCode, fallback: Boolean(wa.fallback) } };
}

async function sendGuest(ref: string, to: string, replyTo: string[], mail: Mail, test: boolean, forceFail: boolean): Promise<string | null> {
  const key = Deno.env.get('RESEND_API_KEY');
  if (forceFail || !key) {
    console.error('email guest-cancelled not sent', ref, forceFail ? 'forced failure (test booking)' : 'RESEND_API_KEY missing');
    return null;
  }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM_GUEST, to: test ? [TEST_SINK] : [to], reply_to: replyTo, subject: test ? `[TEST] ${mail.subject}` : mail.subject, html: mail.html, text: mail.text }),
    });
    if (!res.ok) {
      console.error('email guest-cancelled not sent', ref, 'resend', res.status);
      return null;
    }
    const body = (await res.json().catch(() => ({}))) as { id?: string };
    console.log('email guest-cancelled sent', ref, `id=${body.id ?? ''}`, 'to=[guest]', test ? 'TEST' : '');
    return body.id ?? 'sent';
  } catch (e) {
    console.error('email guest-cancelled not sent', ref, String(e).slice(0, 80));
    return null;
  }
}

/** «طلب إلغاء» (6 Dec 2026): ONE email to the users who hold «إلغاء الحجوزات» in the booking's branch
 *  (public.cancel_request_approvers) — the ref, the dates, who asked and the reason; never the guest's name or phone.
 *  Test requests go to Resend's sink. Returns whether it was accepted. */
export async function notifyCancelRequest(content: Json, requestId: string, env: NotifyEnv): Promise<boolean> {
  try {
    const res = await fetch(`${env.url}/rest/v1/rpc/cancel_request_approvers`, {
      method: 'POST', headers: { apikey: env.key, Authorization: `Bearer ${env.key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_request: requestId }),
    });
    if (!res.ok) return false;
    const d = (await res.json()) as Json;
    const to = unique(((d?.emails ?? []) as string[]).filter((e) => typeof e === 'string' && EMAIL.test(e)));
    const q = d?.request;
    const b = d?.booking;
    if (!q || !b || q.status !== 'pending') return false;
    const mail = cancelRequestMail(content, {
      ref: b.ref, branch: b.branch, check_in: b.check_in, check_out: b.check_out, room: b.room_name_ar ?? '', requested_by: q.requested_label, source: q.source,
      reason_code: q.reason_code, why: q.why ?? null, test: q.is_test === true,
    });
    if (!to.length) {
      console.error('cancel request email not sent', b.ref, 'no approver');
      return false;
    }
    const ok = await send('cancel-request', b.ref, to, [], [], mail, q.is_test === true);
    if (ok) await fetch(`${env.url}/rest/v1/rpc/cancel_request_emailed`, { method: 'POST', headers: { apikey: env.key, Authorization: `Bearer ${env.key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_request: requestId }) }).catch(() => null);
    return ok;
  } catch (e) {
    console.error('cancel request email not sent', requestId, String(e).slice(0, 80));
    return false;
  }
}

/** 6 Dec 2026 (Ahmed): the guest cancelled a booking with a payment recorded in the WhatsApp chat — ONE email to the holders
 *  of «إلغاء الحجوزات» in its branch (public.cancel_refund_approvers); the dashboard shows the alert until «تم الاسترداد».
 *  Never throws; false when nothing went out. */
export async function notifyRefund(content: Json, reservationId: string, env: NotifyEnv): Promise<boolean> {
  try {
    const res = await fetch(`${env.url}/rest/v1/rpc/cancel_refund_approvers`, {
      method: 'POST', headers: { apikey: env.key, Authorization: `Bearer ${env.key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_id: reservationId }),
    });
    if (!res.ok) return false;
    const d = (await res.json()) as Json;
    const b = d?.booking;
    const to = unique(((d?.emails ?? []) as string[]).filter((e) => typeof e === 'string' && EMAIL.test(e)));
    if (!b || !b.refund_pending) return false;
    if (!to.length) {
      console.error('refund alert not sent', b.ref, 'no holder');
      return false;
    }
    const mail = refundAlertMail(content, { ref: b.ref, branch: b.branch, check_in: b.check_in, check_out: b.check_out, room: b.room_name_ar ?? '', late: b.late === true, test: b.is_test === true });
    return await send('refund-alert', b.ref, to, [], [], mail, b.is_test === true);
  } catch (e) {
    console.error('refund alert not sent', reservationId, String(e).slice(0, 80));
    return false;
  }
}
