// Booking cancellation control and instant chat bookings (Ahmed, 6 Dec 2026 — DECISIONS.md 2026-12-06 «Cancellation
// permission, cancellation requests, assistant cancellations, instant chat bookings»). OFFLINE and fast (FAST_CHECKS):
// nothing stored, nothing sent, no model called. The database rules are proved by supabase/tests/booking-cancel-control.sql
// (server-checks.yml, a local database); this check holds the code around them:
//   A. cancel.ts: the confirmation — one message per booking of the guest's own number, soonest first, at most three, its
//      two buttons (hubcx:yes|no:<ref>, ≤ 20 letters, never an opt-out word), the reply after the tap by the database's status;
//   B. the router: a tap on those buttons is routed by its id before the opt-out words and before the other hub buttons;
//   C. the machine: «أبي ألغي حجزي» on a branch number with a booking of this phone → T53 (the confirmation), never the
//      model; a change, a social channel or no booking → the team (T20); the engine sends the confirmation whatever the
//      licence of booking_change («للفريق دائمًا» holds the model's words, not this fixed flow);
//   D. the wiring: wa-automation — the candidates, the database's decision with the policy's deadline, the official
//      cancellation template and email BEFORE the reply line, the approvers' email for a request; booking-admin — cancel,
//      cancel-request, cancel-approve, cancel-reject through the ONE shared notifyCancellation;
//   E. the migration: «إلغاء الحجوزات» changed only by the system admin (a trigger on every path), staff_cancel_reservation
//      needs it, the reception logins start without it, hub_book_draft never sets app.hub_chat_request and never stores a
//      request, the alternatives, the report; every UPDATE / DELETE with a WHERE; no phone or email address;
//   F. the copy: copy.md §4.10 approved by Ahmed (6 Dec 2026), singular, no typed amount; the staff email's wording in ui.json.
//   node scripts/hub-cancel-check.mjs
import { readFileSync } from 'node:fs';
import { cancelConfirmations, cancelReply, cancelTap, CANCEL_MAX } from '../supabase/functions/_shared/hub/cancel.ts';
import { route } from '../supabase/functions/_shared/hub/webhook.ts';
import { decide } from '../supabase/functions/_shared/hub/machine.ts';
import { runTurn } from '../supabase/functions/_shared/hub/engine.ts';
import { claimOf, freshState } from '../supabase/functions/_shared/hub/eval.ts';
import { isOptOut } from '../supabase/functions/wa-automation/templates.ts';
import { interactivePayload } from '../supabase/functions/booking-request/whatsapp-send.ts';
import { sendBodies } from '../supabase/functions/_shared/hub/meta.ts';
import { longDate, refundAlertMail } from '../supabase/functions/booking-request/email.ts';
import { sarText } from '../supabase/functions/booking-request/rules.ts';
import { CONTENT, claimFor, knowledgeFor } from './hub-fixtures-lib.mjs';

let n = 0;
const fails = [];
const check = (ok, msg) => {
  n++;
  if (!ok) fails.push(msg);
};
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const TEXT = JSON.parse(read('supabase/functions/_shared/hub/text.generated.json')).copy;
const branchName = (slug, L) => (slug === 'shafa-road' ? (L === 'en' ? 'Shafa Road' : 'طريق الشفا') : L === 'en' ? 'Airport Road' : 'طريق المطار');
const date = (iso, L) => longDate(CONTENT, iso, L);

// ── A. cancel.ts ──
{
  const cands = [
    { ref: 'AR-20991231-CX03', branch: 'shafa-road', status: 'confirmed', check_in: '2099-12-20', check_out: '2099-12-22' },
    { ref: 'AR-20991231-CX01', branch: 'airport-road', status: 'request', check_in: '2099-12-10', check_out: '2099-12-12' },
    { ref: 'AR-20991231-CX02', branch: 'airport-road', status: 'confirmed', check_in: '2099-12-15', check_out: '2099-12-16' },
    { ref: 'AR-20991231-CX04', branch: 'airport-road', status: 'confirmed', check_in: '2099-12-25', check_out: '2099-12-26' },
  ];
  const c = cancelConfirmations(cands, 'ar', branchName, date);
  check(CANCEL_MAX === 3 && c.length === 3 && c.map((x) => x.ref).join() === 'AR-20991231-CX01,AR-20991231-CX02,AR-20991231-CX03', `A one confirmation per booking, soonest first, at most three (${c.map((x) => x.ref)})`);
  check(c[0].body.startsWith('هل تريد إلغاء حجزك رقم AR-20991231-CX01 في طريق المطار، من ') && c[0].body.endsWith('؟') && c[0].body.includes(date('2099-12-10', 'ar')), 'A the body: the ref, the branch, the dates (copy.md §4.10)');
  const ids = c.flatMap((x) => x.buttons.map((b) => b.id));
  check(ids.every((id) => /^hubcx:(yes|no):AR-\d{8}-[A-Z0-9]{4,8}$/.test(id)) && c.every((x) => x.buttons.length === 2), 'A two buttons each, hubcx:yes|no:<ref>');
  for (const L of ['ar', 'en']) {
    const t = cancelConfirmations(cands, L, branchName, date)[0].buttons.map((b) => b.title);
    check(t.every((x) => x.length <= 20 && !isOptOut(x)), `A the titles (${L}) ≤ 20 letters and never an opt-out word (${t})`);
  }
  // 30 Dec 2026: the confirmation was never delivered since 6 Dec — the message builder refused the reference's capitals. It
  // is built here as hub-agent builds it, and the tap that comes back is read again
  for (const L of ['ar', 'en', 'ms', 'id']) {
    const x = cancelConfirmations(cands, L, (slug) => slug, (iso) => iso)[0];
    let ids = [];
    try { ids = interactivePayload('+966500000001', '+966500000002', x.body, x.buttons, 'm1').interactive.action.buttons.map((b) => b.reply.id); } catch (e) { console.error(String(e)); }
    check(ids.length === 2 && cancelTap(ids[0])?.choice === 'yes' && cancelTap(ids[1])?.choice === 'no' && ids.every((id) => cancelTap(id)?.ref === x.ref), `A the WhatsApp message is built with both buttons (${L})`);
    check(sendBodies('1234567890', { body: x.body, buttons: x.buttons, header_image: null }).length >= 1, `A the Instagram / Messenger message is built (${L})`);
  }
  check(cancelTap('hubcx:yes:AR-20991231-CX01')?.choice === 'yes' && cancelTap('hubcx:no:AR-20991231-CX01')?.ref === 'AR-20991231-CX01', 'A a tap round-trips');
  check(cancelTap('hubcx:maybe:AR-20991231-CX01') === null && cancelTap('hubcx:yes:AR-1') === null && cancelTap('hubcw:booking') === null && cancelTap(null) === null, 'A anything else is not a cancellation tap');
  check(cancelReply('cancelled', 'AR-20991231-CX01', 'ar') === TEXT.cancel_done.ar.replace('{ref}', 'AR-20991231-CX01'), 'A cancelled → «أُلغي حجزك…»');
  check(cancelReply('requested', 'AR-20991231-CX01', 'en') === TEXT.cancel_requested.en.replace('{ref}', 'AR-20991231-CX01'), 'A requested → the reception line');
  check(cancelReply('kept', 'X', 'ar') === TEXT.cancel_kept.ar.replace('{ref}', 'X') && cancelReply('already', 'X', 'ar') === TEXT.cancel_already.ar.replace('{ref}', 'X'), 'A kept / already');
  check(cancelReply('not_found', 'X', 'ar') === null, 'A not_found → nothing said');
  // 6 Dec 2026 (Ahmed): a paid booking — the done line and the refund sentence in ONE message; a late one says nothing more
  check(cancelReply('cancelled', 'AR-20991231-CX01', 'ar', { paid: true }) === `${TEXT.cancel_done.ar.replace('{ref}', 'AR-20991231-CX01')} ${TEXT.cancel_refund.ar}`, 'A a paid booking → the done line + «سيتواصل معك فريقنا بخصوص استرداد المبلغ.»');
  check(cancelReply('cancelled', 'AR-20991231-CX01', 'en', { paid: true }).endsWith(TEXT.cancel_refund.en), 'A … in English too');
  check(!/رسوم|fee|charge/i.test(`${TEXT.cancel_done.ar} ${TEXT.cancel_done.en} ${TEXT.cancel_refund.ar} ${TEXT.cancel_refund.en}`), 'A no fee is ever mentioned to the guest (a late cancellation included)');
  check(TEXT.cancel_done.ar === 'أُلغي حجزك رقم {ref}، وأرسلنا لك تفاصيل الإلغاء. يسعدنا استقبالك في وقت آخر.' && TEXT.cancel_requested.ar === 'وصل طلب إلغاء حجزك رقم {ref} إلى فريقنا، وسنرد عليك في هذه المحادثة.'
    && TEXT.cancel_done.en === 'Booking {ref} is cancelled, and we’ve sent you the cancellation details. We’d be glad to welcome you another time.'
    && TEXT.cancel_requested.en === 'Your request to cancel booking {ref} has reached our team; we’ll reply to you in this chat.', 'A the done and request lines word for word as Ahmed approved them');
  check(TEXT.no_avail_alts.ar.startsWith('للأسف، لا تتوفر غرفة') && TEXT.no_avail_none.ar.startsWith('للأسف، لا تتوفر غرفة') && TEXT.no_avail_alts.en.startsWith('Sorry, there’s no room available')
    && TEXT.no_avail_none.en.startsWith('Sorry, there’s no room available'), 'A both no-availability lines start with «للأسف» / “Sorry”');
  check(TEXT.extra_bed_pending.ar === 'طلب السرير الإضافي يؤكده لك فريق الاستقبال حسب التوافر ({fee} لليلة)، ولم يُحسب ضمن الإجمالي.'
    && TEXT.extra_bed_pending.en === 'Your extra bed is confirmed by our reception team subject to availability ({fee} a night), and it is not included in the total.', 'A the extra-bed line word for word');
}

// ── B. the router ──
{
  const club = CONTENT.club_whatsapp;
  const tap = (id, text) => route({ kind: 'interactive', buttonId: id, buttonSource: 'interactive', text, payload: {} }, club);
  const r = tap('hubcx:yes:AR-20991231-CX01', 'نعم، ألغِ الحجز');
  check(r.kind === 'cancel_confirm' && r.choice === 'yes' && r.ref === 'AR-20991231-CX01', 'B «نعم، ألغِ الحجز» → cancel_confirm by its id');
  check(tap('hubcx:no:AR-20991231-CX01', 'لا، أبقِ الحجز').kind === 'cancel_confirm', 'B «لا، أبقِ الحجز» → cancel_confirm');
  check(tap('hubcx:yes:AR-20991231-CX01', 'إلغاء').kind === 'cancel_confirm', 'B a tap whose title reads «إلغاء» is still the tap, never the opt-out matcher');
  check(tap('hub:confirm:d:3', 'تأكيد الحجز').kind === 'hub_button', 'B the other hub buttons unchanged');
  check(route({ kind: 'text', buttonId: null, buttonSource: null, text: 'hubcx:yes:AR-20991231-CX01', payload: {} }, club).kind === 'none', 'B a typed id is not a tap');
}

// ── C. the machine and the engine ──
const today = '2026-12-06';
const mine = (o = {}) => ({ ref: 'AR-20261201-AB12', status: 'confirmed', branch: 'shafa-road', check_in: '2026-12-10', check_out: '2026-12-12', ...o });
const U = (o = {}) => ({ kind: 'staff_request', sensitive: null, ack_only: false, intents: ['booking_cancel'], topics: ['booking_change'], new_topic_hint: null, branch: null, check_in: null, check_out: null,
  nights: null, dates_text: null, dates_calendar: null, room_type: null, breakfast: null, adults: null, children: null, child_ages: null, extra_beds: null, rooms_count: null,
  guest_name: null, booking_ref: null, language: 'ar', complaint: false, confidence: { kind: 0.95, intents: 0.95 }, ...o });
const ctx = (o = {}) => ({ unit_kind: 'branch', unit_branch: 'shafa-road', skills: ['room_booking', 'shared_knowledge'], show_prices: true, instant_booking: true, window_open: true,
  failed_understandings: 0, failed_max: 2, out_of_scope: 0, out_of_scope_max: 3, group_min_rooms: 5, licences: {}, always_handoff: ['booking_change'], bookings: [mine()], first_reply: false, today, ...o });
{
  const ev = (u) => ({ type: 'guest', kind: 'text', understanding: u });
  let x = decide({ state: 'inquiry', event: ev(U()), draft: null, ctx: ctx() });
  check(x.transitions.includes('T53') && x.actions[0]?.type === 'cancel_offer' && x.actions[0].refs.join() === 'AR-20261201-AB12' && x.next !== 'human', `C «أبي ألغي حجزي» with an upcoming booking of this phone → T53, the confirmation (${x.transitions})`);
  x = decide({ state: 'inquiry', event: ev(U({ booking_ref: 'AR-20991231-QAC2' })), draft: null, ctx: ctx({ bookings: [mine(), mine({ ref: 'AR-20991231-QAC2' })] }) });
  check(x.actions[0]?.refs?.join() === 'AR-20991231-QAC2', 'C a reference the guest wrote → that booking only');
  x = decide({ state: 'inquiry', event: ev(U()), draft: null, ctx: ctx({ bookings: [mine({ check_out: '2026-12-01' }), mine({ status: 'cancelled', ref: 'AR-20991231-QAC3' })] }) });
  check(x.next === 'human' && x.transitions.includes('T20'), 'C no upcoming booking (past or cancelled) → the team (T20)');
  x = decide({ state: 'inquiry', event: ev(U()), draft: null, ctx: ctx({ unit_kind: 'brand' }) });
  check(x.next === 'human' && x.transitions.includes('T20'), 'C a social channel → the team (T20)');
  x = decide({ state: 'inquiry', event: ev(U({ intents: ['booking_change'] })), draft: null, ctx: ctx() });
  check(x.next === 'human' && x.transitions.includes('T20'), 'C a change (not a cancellation) → the team (T20)');
  // 6 Dec 2026 (Ahmed): a reference typed that is not on this number → a request (T54), never its details
  x = decide({ state: 'inquiry', event: ev(U({ booking_ref: 'AR-20991231-QAF1' })), draft: null, ctx: ctx() });
  check(x.transitions.includes('T54') && x.actions[0]?.type === 'cancel_foreign' && x.actions[0].ref === 'AR-20991231-QAF1' && x.next !== 'human', `C a reference not on this number → T54, a request (${x.transitions})`);
  x = decide({ state: 'inquiry', event: { type: 'cancel_result', ok: false }, draft: null, ctx: ctx() });
  check(x.next === 'human' && x.transitions.includes('T20'), 'C … not found → the team (T20)');
}
{
  const base = claimFor({ id: 'cx', unit: 'shafa-road', language: 'ar', messages: ['x'] });
  const C = { unit: { ...base.unit, skills: ['shared_knowledge', 'stay_services', 'room_booking'] }, channel: base.channel, licences: { ...base.licences, booking_change: 'blocked' }, topics: base.topics,
    forbidden: base.forbidden, today, fees: base.fees, settings: { ...base.settings, show_prices: true, instant_booking: true } };
  const item = { key: 'cx', unit_key: 'shafa-road', language: 'ar', messages: ['أبي ألغي حجزي'], context: {}, expect: { action: 'conversation', steps: [] } };
  const claim = claimOf(C, item, 'أبي ألغي حجزي', { ...freshState(), state: 'inquiry', first_reply: false }, null, 0);
  claim.turn.mode = 'live';
  claim.conversation.is_test = false;
  claim.bookings = [mine()];
  claim.today = today;
  const model = async (c) => (c.layer === 'understand' || c.layer === 'tag'
    ? { ok: true, text: JSON.stringify(U()), input_tokens: 1, output_tokens: 1, latency_ms: 1 }
    : { ok: false, text: '', input_tokens: 0, output_tokens: 0, latency_ms: 1, error: 'never' });
  const adapter = { source: 'x', roomTypes: async () => [], fromPrice: async () => null, quote: async () => ({ kind: 'error', error: 'x' }), book: async () => ({ kind: 'error', error: 'x' }) };
  const out = await runTurn(claim, { model, knowledge: async (u, t, L, b) => knowledgeFor(u, t, L, b), offers: async () => [], adapter, content: CONTENT,
    longDate: date, sarText: (v, L) => sarText(v, L), covers: async () => ({}) });
  const m = out.finish.messages.find((x) => (x.payload?.buttons ?? []).some((b) => b.id === 'hubcx:yes:AR-20261201-AB12'));
  check(!!m && m.kind === 'interactive' && m.body.includes('AR-20261201-AB12') && m.licensed === true, `C the engine: the confirmation sent and licensed although booking_change is «للفريق دائمًا» (${out.finish.reason})`);
  check(out.finish.state !== 'human', 'C … and the conversation is not handed off');
  // the reference typed from another number: the request through the adapter, the request line, the holders' email by hub-agent
  const calls = [];
  const ad2 = { ...adapter, cancelForeign: async (c, ref) => { calls.push([c, ref]); return { status: 'requested', request_id: 'req-1', created: true }; } };
  const claim2 = claimOf(C, { ...item, messages: ['ألغِ الحجز AR-20991231-QAF1'] }, 'ألغِ الحجز AR-20991231-QAF1', { ...freshState(), state: 'inquiry', first_reply: false }, null, 0);
  claim2.turn.mode = 'live';
  claim2.conversation.is_test = false;
  claim2.bookings = [mine()];
  claim2.today = today;
  const model2 = async (c) => (c.layer === 'understand' || c.layer === 'tag'
    ? { ok: true, text: JSON.stringify(U({ booking_ref: 'AR-20991231-QAF1' })), input_tokens: 1, output_tokens: 1, latency_ms: 1 }
    : { ok: false, text: '', input_tokens: 0, output_tokens: 0, latency_ms: 1, error: 'never' });
  const out2 = await runTurn(claim2, { model: model2, knowledge: async (u, t, L, b) => knowledgeFor(u, t, L, b), offers: async () => [], adapter: ad2, content: CONTENT,
    longDate: date, sarText: (v, L) => sarText(v, L), covers: async () => ({}) });
  check(calls.length === 1 && calls[0][1] === 'AR-20991231-QAF1', `C the engine: the request through hub_cancel_foreign (${JSON.stringify(calls)})`);
  check(out2.finish.messages.some((m) => m.body.includes(TEXT.cancel_requested.ar.replace('{ref}', 'AR-20991231-QAF1'))) && out2.finish.cancel_request?.request_id === 'req-1' && out2.finish.state === 'human' && out2.finish.reason === 'cancel_booking',
    `C … «وصل طلب إلغاء حجزك…», the request handed to hub-agent; the line promises an answer here, so the conversation waits with the team (1 Jan 2027) (${out2.finish.reason})`);
  check(!out2.finish.messages.some((m) => /2026-12-10|ديسمبر/.test(m.body)), 'C … never the booking\'s dates');
  const ad3 = { ...adapter, cancelForeign: async () => ({ status: 'not_found' }) };
  const out3 = await runTurn(claim2, { model: model2, knowledge: async (u, t, L, b) => knowledgeFor(u, t, L, b), offers: async () => [], adapter: ad3, content: CONTENT,
    longDate: date, sarText: (v, L) => sarText(v, L), covers: async () => ({}) });
  check(out3.finish.state === 'human' && !out3.finish.cancel_request, 'C … a reference that does not exist → the team, no request');
}

// ── D. the wiring ──
{
  const wa = read('supabase/functions/wa-automation/index.ts');
  const fn = wa.slice(wa.indexOf('async function cancelConfirm('), wa.indexOf('/** H9: the departure check'));
  check(/'hub_cancel_booking', \{\s*p_ref: ref, p_phone: m\.from, p_deadline: deadline, p_test: test, \.\.\.\(conversation \? \{ p_conversation: conversation \} : \{\}\)/.test(fn) && /cancellation_deadline_time/.test(fn), 'D wa-automation: hub_cancel_booking with the policy\'s deadline time and the conversation');
  check(/paid \? await notifyRefund\(content, r\.data\.id, env\)/.test(fn) && /cancelReply\(status, ref, L, \{ paid \}\)/.test(fn), 'D … a paid booking → the holders\' refund email and the refund sentence');
  check(fn.indexOf('notifyCancellation(content') > 0 && fn.indexOf('notifyCancellation(content') < fn.indexOf('const line = cancelReply('), 'D … the official cancellation template and email BEFORE the reply line');
  check(/status === 'requested' && r\.data\.created && r\.data\.request_id/.test(fn) && /notifyCancelRequest\(content/.test(fn), 'D … a new request → the approvers\' email once');
  check(/if \(r\.kind === 'cancel_confirm'\)/.test(wa) && wa.indexOf("if (r.kind === 'cancel_confirm')") < wa.indexOf("if (r.kind === 'none' || r.kind === 'hub_button'"), 'D the tap is handled before any assistant turn');
  check(/const cands = await cancelCandidates\(m\.from, test\)/.test(wa) && /hub_cancel_word_clear/.test(wa), 'D «إلغاء حجزي» with a booking to cancel → the confirmation (the question cleared, no hand-off)');
  check(/hub_social_fixed_begin/.test(fn + wa.slice(wa.indexOf('async function sendFixed('), wa.indexOf('async function sendCancelConfirmations('))), 'D every line of ours is recorded in the conversation (never a staff reply, «المحادثات» shows it)');
  const ba = read('supabase/functions/booking-admin/index.ts');
  for (const a of ['cancel', 'cancel-request', 'cancel-approve', 'cancel-reject']) check(ba.includes(`body.action === '${a}'`), `D booking-admin: ${a}`);
  check(/rpcAsUser\(jwt, 'staff_cancel_request_decide'/.test(ba) && /rpcAsUser\(jwt, 'staff_cancel_request'/.test(ba), 'D … as the user (the database decides who may)');
  check(!/bookingCancelled\(/.test(ba) && /notifyCancellation\(content, id/.test(ba), 'D … one shared cancellation notice (notify.ts), never a second copy');
  const nt = read('supabase/functions/booking-request/notify.ts');
  check(/export async function notifyCancellation/.test(nt) && /template: 'booking_cancelled'/.test(nt), 'D notify.ts: the booking_cancelled template (v2 + v1 fallback) for every path');
  const cr = nt.slice(nt.indexOf('export async function notifyCancelRequest'));
  check(!/guest_name|phone|email:/.test(cr.slice(0, cr.indexOf('\n}\n'))), 'D the request email never carries the guest\'s name or phone');
  const ha = read('supabase/functions/hub-agent/index.ts');
  check(/if \(cr\?\.created && claim\.turn\.mode !== 'test'\)/.test(ha) && /notifyCancelRequest\(content, cr\.request_id/.test(ha) && /delete outcome\.finish\.cancel_request/.test(ha), 'D hub-agent: a request made in the chat → the holders\' email once, never in a test run');
  // the rejection of a request the guest made: a guest reply in the conversation, or the conversation flagged for reception
  const rj = ba.slice(ba.indexOf("if (body.action === 'cancel-reject')"), ba.indexOf("if (body.action === 'whatsapp-resend')"));
  check(/p_guest_reply/.test(rj) && /rejectReply\(id\)/.test(rj), 'D booking-admin: cancel-reject sends the guest reply');
  const rr = ba.slice(ba.indexOf('async function rejectReply('), ba.indexOf('/** PostgREST RPC as the signed-in user'));
  check(/'hub_cancel_reject_reply'/.test(rr) && /sendSession\(/.test(rr) && /'hub_send_finish'/.test(rr) && /'flagged'/.test(rr), 'D … sent inside the window, else recorded as failed (reception follows up), never silent');
  const rm = nt.slice(nt.indexOf('export async function notifyRefund'));
  check(/cancel_refund_approvers/.test(rm) && /refundAlertMail\(/.test(rm) && !/guest_name|phone|total/.test(rm.slice(0, rm.indexOf('\n}\n'))), 'D notify.ts: the refund email to the holders — never the guest\'s name, phone or the amount');
  const build = read('build.py');
  check(/"cancellation_deadline_time": content\["policies\.json"\]\["cancellation"\]\["deadline_time"\]/.test(build), 'D build.py hands the policy\'s deadline time to the functions');
}

// ── E. the migration ──
{
  const mg = read('supabase/migrations/20261206200000_booking_cancel_control.sql');
  const code = mg.replace(/--[^\n]*/g, '');
  check(/\('bookings_cancel', 'إلغاء الحجوزات'/.test(mg) && /"reception": "none"/.test(mg), 'E the section «إلغاء الحجوزات», the reception preset none');
  check(/when s\.role = 'reception' then 'none'/.test(mg), 'E the reception logins start without it; nobody gains it');
  check(/create trigger staff_permissions_cancel_guard before insert or update or delete on public\.staff_permissions/.test(mg) && /internal\.is_system_admin\(\)/.test(mg.slice(mg.indexOf('cancel_perm_guard'), mg.indexOf('create trigger'))), 'E only the system admin changes it — a trigger on every path');
  const scr = mg.slice(mg.indexOf('create or replace function public.staff_cancel_reservation'), mg.indexOf('create function public.staff_cancel_request('));
  check(/internal\.can\('bookings_cancel', 'edit'\)/.test(scr) && /cancel_permission/.test(scr), 'E staff_cancel_reservation needs «إلغاء الحجوزات» on the server');
  const bd = mg.slice(mg.indexOf('create or replace function public.hub_book_draft'), mg.indexOf('create function public.report_cancel_control'));
  check(!/set_config\('app\.hub_chat_request'/.test(bd) && /raise exception 'hub_not_instant'/.test(bd) && /'extra_beds', 0/.test(bd) && /pending_items = jsonb_build_array/.test(bd), 'E hub_book_draft: never a request (rolled back), the room alone, the extra bed a pending item');
  check(/if v_adults > rt\.capacity then return jsonb_build_object\('status', 'not_instant'/.test(bd), 'E … adults above the room\'s beds: nothing booked');
  check(/create function public\.hub_alt_dates_for\(p_branch text, p_room text, p_check_in date, p_nights integer\)/.test(mg), 'E the alternatives by branch + slug');
  check(/app\.actor', 'المساعد'/.test(mg) && /'assistant'\)/.test(mg), 'E the assistant\'s cancellation audited as «المساعد», cancelled_via assistant');
  for (const st of code.split(';')) {
    if (/\b(update|delete)\b/i.test(st) && /^\s*(update|delete)\b/im.test(st) && !/\bwhere\b/i.test(st)) check(false, `E an UPDATE / DELETE without a WHERE: ${st.trim().slice(0, 80)}`);
  }
  check(!/\+9665\d{8}|@armadaresidence\.com/.test(mg), 'E no phone number or email address');
  check(/create function public\.report_cancel_control/.test(mg) && /'by_user'/.test(mg) && /'المساعد'/.test(mg), 'E the report by user (the assistant included) and by reason');
}

// ── E2. the instant cancellation (20261206300000) ──
{
  // the refund email: the AR- reference in the subject, the late line only when late, never the amount
  const m1 = refundAlertMail(CONTENT, { ref: 'AR-20991231-QRF1', branch: 'airport-road', check_in: '2099-12-20', check_out: '2099-12-22', room: 'غرفة الفحص', late: true });
  const m2 = refundAlertMail(CONTENT, { ref: 'AR-20991231-QRF1', branch: 'airport-road', check_in: '2099-12-20', check_out: '2099-12-22', room: 'غرفة الفحص', late: false });
  check(m1.subject.includes('AR-20991231-QRF1') && m1.subject.startsWith('استرداد مبلغ حجز ملغى') && m1.text.includes('أُلغي بعد موعد الإلغاء المجاني.') && !m2.text.includes('أُلغي بعد موعد الإلغاء المجاني.'),
    `E2 the refund email: subject and the late line (${m1.subject})`);
  check(!/ريال|SAR|\+966/.test(m1.text) && m1.html.includes('/bookings?ref=AR-20991231-QRF1'), 'E2 … never an amount or a phone; «فتح الحجز» opens the booking');
  const mg = read('supabase/migrations/20261206300000_booking_cancel_instant.sql');
  const code = mg.replace(/--[^\n]*/g, '');
  const hb = mg.slice(mg.indexOf('create function public.hub_cancel_booking'), mg.indexOf('create function public.hub_cancel_foreign'));
  check(/if v_res\.phone is distinct from p_phone then/.test(hb) && /'phone_mismatch'/.test(hb), 'E2 another number → a request (phone_mismatch)');
  check(!/'past_deadline'|'not_confirmed'/.test(hb) && /internal\.cancel_reservation_core\(v_res\.id, 'guest_request', null, null, 'المساعد', 'assistant'\)/.test(hb), 'E2 the guest\'s own booking → cancelled at once (a request or confirmed, before or after the deadline)');
  check(/v_late := v_local >= \(v_res\.check_in \+ p_deadline\)/.test(hb) && /cancel_late = v_late/.test(hb), 'E2 … after the deadline recorded as late');
  check(/internal\.booking_paid\(v_res\.id\)/.test(hb) && /refund_pending_at = case when v_paid then now\(\) end/.test(hb), 'E2 … a payment recorded → the refund alert');
  check(/payment_received/.test(mg) && /'verified'/.test(mg) && /payment_status = 'paid'/.test(mg), 'E2 a payment = payment_status paid or a verified «payment_received» for the ref');
  const dc = mg.slice(mg.indexOf('create function public.staff_cancel_request_decide'), mg.indexOf('create function public.hub_cancel_reject_reply'));
  check(/raise exception 'a guest reply must be given'/.test(dc) && /v_needs := v_req\.source = 'assistant' and v_req\.conversation_id is not null/.test(dc), 'E2 a rejection of the guest\'s request needs a guest reply');
  const rr = mg.slice(mg.indexOf('create function public.hub_cancel_reject_reply'), mg.indexOf('create function public.staff_refund_done'));
  check(/'window_closed'/.test(rr) && /set status = 'failed'/.test(rr), 'E2 … outside the window the reply is recorded as failed («تعذّر الإرسال» for reception)');
  check(/'late', \(select count\(\*\) from c where cancel_late\)/.test(mg) && /'refunds_pending'/.test(mg), 'E2 the report counts late cancellations and refunds');
  for (const st of code.split(';')) {
    if (/^\s*(update|delete)\b/im.test(st) && !/\bwhere\b/i.test(st)) check(false, `E2 an UPDATE / DELETE without a WHERE: ${st.trim().slice(0, 80)}`);
  }
  check(!/\+9665\d{8}|@armadaresidence\.com/.test(mg), 'E2 no phone number or email address');
  const ui = JSON.parse(read('content/ui.json'));
  const why = ui.ar.staff_email.cancel_request.why;
  check(Object.keys(why).join() === 'phone_mismatch' && why.phone_mismatch === 'طُلب الإلغاء على واتساب من رقم غير رقم الحجز.', 'E2 the request email keeps only «طُلب الإلغاء على واتساب من رقم غير رقم الحجز.»');
}

// ── F. the copy ──
{
  const copy = read('docs/guest-hub/copy.md');
  const sec = copy.slice(copy.indexOf('**4.10 '), copy.indexOf('**4.11 '));
  check(/\*\*Approved by Ahmed, 6 Dec 2026 in chat\*\*/.test(sec) && /a payment to refund[^|]*approved by Ahmed, 6 Dec 2026 in chat/.test(sec) && !/awaiting/.test(sec), 'F copy.md §4.10 approved by Ahmed (6 Dec 2026), the refund row included');
  for (const k of ['cancel_confirm_q', 'cancel_done', 'cancel_refund', 'cancel_requested', 'cancel_kept', 'cancel_already', 'no_avail_alts', 'no_avail_none', 'no_avail_named', 'extra_bed_pending']) {
    const t = TEXT[k];
    check(!!t?.ar && !!t?.en, `F ${k} in both languages`);
    check(!/يمكنكم|تواصلوا|لديكم|نرجو منكم|أرسلوا/.test(t?.ar ?? ''), `F ${k}: the guest in the singular`);
    check(!/\d{2,}/.test(`${t?.ar ?? ''} ${t?.en ?? ''}`), `F ${k}: no typed amount or number`);
  }
  const m = CONTENT.staff_email?.ar?.cancel_request;
  check(!!m && /\{ref\}/.test(m.subject) && /AR-|\{ref\}/.test(m.subject) && !!m.button, 'F the approvers\' email: subject with the AR- ref, a button');
}

if (fails.length) {
  for (const f of fails) console.error(`✗ ${f}`);
  console.error(`hub-cancel-check: ${fails.length} of ${n} failed`);
  process.exit(1);
}
console.log(`hub-cancel-check: ${n} checks passed`);
