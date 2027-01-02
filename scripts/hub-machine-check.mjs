// Guest Hub — the state machine (14 Nov 2026, session H5; docs/guest-hub/GUEST-HUB-SPEC.md §2.3.3, §2.5, §2.6;
// DECISIONS.md 2026-11-14 «Guest Hub H5 — the engine»). OFFLINE and fast (FAST_CHECKS): supabase/functions/_shared/hub/
// machine.ts is a pure function, so every transition T1–T35 has its own case here, plus random sequences that must keep
// the invariants: one open draft; «مع الفريق» silent; no booking without a confirm tap; a cart message never answered.
// The skills of H5 (room_booking, hall_request, group_request OFF) and of H8 (ON) are both exercised.
//   node scripts/hub-machine-check.mjs
import { quoteKey, summarySays } from '../supabase/functions/_shared/hub/booking.ts';
import { promisesTeam } from '../supabase/functions/_shared/hub/context.ts';
import { decide, handoffNote, missingSlots, noteSlots, replyLicence, ASSISTANT_STATES } from '../supabase/functions/_shared/hub/machine.ts';

let n = 0;
const fails = [];
const check = (ok, msg) => {
  n++;
  if (!ok) fails.push(msg);
};

const U = (o = {}) => ({
  intents: ['other'], topics: [], new_topic_hint: null, branch: null, check_in: null, check_out: null, nights: null, dates_text: null, dates_calendar: null,
  room_type: null, breakfast: null, adults: null, children: null, child_ages: null, extra_beds: null, rooms_count: null, guest_name: null, booking_ref: null,
  language: 'ar', complaint: false, confidence: {}, ...o,
});
const H5 = ['shared_knowledge', 'stay_services'];
const H8 = ['shared_knowledge', 'stay_services', 'room_booking', 'hall_request', 'group_request'];
const CTX = (o = {}) => ({
  unit_kind: 'branch', unit_branch: 'airport-road', skills: H5, show_prices: true, window_open: true, failed_understandings: 0, failed_max: 2,
  out_of_scope: 0, out_of_scope_max: 3, group_min_rooms: 5, licences: { parking: 'shadow', complaint: 'blocked' }, always_handoff: ['complaint', 'deposit', 'rooftop'],
  bookings: [], first_reply: true, ...o,
});
const guest = (u, o = {}) => ({ type: 'guest', understanding: u, kind: 'text', ...o });
const run = (state, event, ctx = {}, draft = null) => decide({ state, event, draft, ctx: CTX(ctx) });
const has = (d, t) => d.transitions.includes(t);
const acts = (d) => d.actions.map((a) => a.type);
const ho = (d) => d.actions.find((a) => a.type === 'handoff');
const DRAFT = { id: 'd1', kind: 'stay', version: 2, fields: { branch: 'airport-road', check_in: '2026-12-01', check_out: '2026-12-03', room_type: 'twin-room', adults: 2, breakfast: 'without', guest_name: 'سارة أحمد' } };
const full = { branch: 'airport-road', check_in: '2026-12-01', check_out: '2026-12-03', nights: 2, room_type: 'twin-room', adults: 2, breakfast: 'without' };

// ── one case per transition ──
let d = run('closed', guest(U({ intents: ['greeting'] })));
check(has(d, 'T1') && has(d, 'T4') && d.next === 'inquiry', 'T1: a guest message after «closed» opens a new episode («new»), here a greeting');
d = run('new', guest(U({ intents: ['human_request'] })));
check(has(d, 'T2') && d.next === 'human' && ho(d)?.notice === 'handoff', 'T2: a hand-off trigger on the first turn → «مع الفريق», the general notice');
d = run('new', guest(U({ intents: ['stay_booking'], ...full })), { skills: H8 });
check(has(d, 'T3') && d.next === 'quoted' && d.draft_patch?.kind === 'stay', 'T3 (H8): a stay with every slot → a draft, the quote');
d = run('new', guest(U({ intents: ['stay_booking'], check_in: '2026-12-01', check_out: '2026-12-03' })), { skills: H8 });
check(has(d, 'T3') && has(d, 'T8') && d.next === 'collecting' && d.actions[0].type === 'ask', 'T3 (H8): slots missing → ask');
d = run('collecting', guest(U({ intents: ['hall_request'], check_in: '2026-12-01', adults: 40, guest_name: 'شركة' })), { skills: H8 }, { ...DRAFT, kind: 'hall', fields: { check_in: '2026-12-01', adults: 40 } });
check(has(d, 'T3b') && d.next === 'inquiry' && acts(d).includes('partner_enquiry'), 'T3b (H8): a complete hall request → the partner enquiry, back to «استفسار»');
d = run('new', guest(U({ intents: ['greeting'] })));
check(has(d, 'T4') && d.actions[0].type === 'chat' && d.actions[0].mode === 'chat' && d.actions[0].buttons === 'quick', 'T4: a greeting only → the model reply with the three quick replies (H6 pass 5)');
d = run('new', guest(U({ intents: ['facility_question'], topics: ['parking'] })));
check(has(d, 'T5') && d.next === 'inquiry' && d.actions[0].type === 'answer', 'T5: a question → answer, «استفسار»');
d = run('quoted', guest(U({ intents: ['facility_question'], topics: ['parking'] })), { skills: H8 }, DRAFT);
check(has(d, 'T6') && d.next === 'quoted' && !d.draft_close, 'T6: a question mid-flow → answered in place, the draft kept');
d = run('inquiry', guest(U({ intents: ['stay_booking'], check_in: '2026-12-01', check_out: '2026-12-03' })), { skills: H8 });
check(has(d, 'T7') && d.next === 'collecting', 'T7 (H8): a booking intent from «استفسار» → a draft');
d = run('collecting', guest(U({ intents: ['stay_booking'], adults: 2 })), { skills: H8 }, { ...DRAFT, fields: { branch: 'airport-road' } });
check(has(d, 'T8') && d.actions[0].type === 'ask' && d.actions[0].slots.length <= 2 && d.actions[0].slots[0] === 'dates', 'T8 (H8): at most two slots, in the form\'s order (dates first)');
d = run('collecting', guest(U({ intents: ['stay_booking'], ...full })), { skills: H8 }, { ...DRAFT, fields: {} });
check(has(d, 'T9') && d.next === 'quoted' && acts(d).includes('quote'), 'T9 (H8): every slot → quote');
d = run('collecting', guest(U({ intents: ['stay_booking'], ...full, room_type: 'any' })), { skills: H8 }, { ...DRAFT, fields: {} });
check(has(d, 'T9') && acts(d).includes('send_room_cards'), 'T9 (H8): «any» room → room cards');
d = run('collecting', guest(U({ intents: ['stay_booking'], ...full })), { skills: H8, show_prices: false }, { ...DRAFT, fields: {} });
check(has(d, 'T9b') && d.next === 'human', 'T9b (H8): prices hidden → the reception');
d = run('quoted', guest(U({ intents: ['stay_booking'], adults: 3 })), { skills: H8 }, DRAFT);
check(has(d, 'T10') && ['quoted', 'collecting', 'awaiting_confirmation'].includes(d.next) && acts(d).includes('quote'), 'T10 (H8): a changed slot → re-quote (the room and the name known: straight to the new summary)');
d = run('quoted', { type: 'tap', button: 'room', draft_id: 'd1', version: 2, room: 'twin-room' }, { skills: H8 }, DRAFT);
check(has(d, 'T11') && d.next === 'awaiting_confirmation' && acts(d).includes('send_summary'), 'T11 (H8): a room picked, the name known → the summary');
d = run('quoted', { type: 'tap', button: 'room', draft_id: 'd1', version: 2, room: 'twin-room' }, { skills: H8 }, { ...DRAFT, fields: { ...DRAFT.fields, guest_name: null } });
check(has(d, 'T11b') && d.next === 'collecting' && d.actions[0].slots?.[0] === 'guest_name', 'T11b (H8): the name missing → ask it');
d = run('awaiting_confirmation', { type: 'tap', button: 'confirm', draft_id: 'd1', version: 2 }, { skills: H8 }, DRAFT);
check(has(d, 'T12') && acts(d).includes('book'), 'T12 (H8): «تأكيد الحجز» with the current version → book');
d = run('awaiting_confirmation', { type: 'tap', button: 'confirm', draft_id: 'd1', version: 2 }, { skills: H8, window_open: false }, DRAFT);
check(!acts(d).includes('book'), 'T12: never a booking once the window is closed');
d = run('awaiting_confirmation', { type: 'book_result', result: 'confirmed' }, { skills: H8 }, DRAFT);
check(d.next === 'booked' && d.actions[0].key === 'result_confirmed' && d.draft_close === 'confirmed', 'T12: the booking confirmed → «تم الحجز»');
d = run('awaiting_confirmation', { type: 'book_result', result: 'price_changed' }, { skills: H8 }, DRAFT);
check(has(d, 'T13') && d.next === 'awaiting_confirmation' && acts(d).includes('send_summary'), 'T13: price changed → the new summary');
d = run('awaiting_confirmation', { type: 'book_result', result: 'sold_out', others: true }, { skills: H8 }, DRAFT);
check(has(d, 'T14') && d.next === 'quoted' && acts(d).includes('send_room_cards'), 'T14: sold out → the other rooms');
d = run('awaiting_confirmation', { type: 'tap', button: 'change', draft_id: 'd1', version: 2 }, { skills: H8 }, DRAFT);
check(has(d, 'T15') && d.next === 'collecting', 'T15: «تعديل» → ask what to change');
d = run('awaiting_confirmation', { type: 'tap', button: 'confirm', draft_id: 'd1', version: 1 }, { skills: H8 }, DRAFT);
check(has(d, 'T16') && !acts(d).includes('book') && d.actions[0].key === 'result_older_summary', 'T16: an older summary tapped → «تغيّر هذا الملخص», never a booking');
d = run('awaiting_confirmation', { type: 'tap', button: 'not_now', draft_id: 'd1', version: 2 }, { skills: H8 }, DRAFT);
check(has(d, 'T17') && d.next === 'quoted' && d.actions[0].key === 'result_not_now', 'T17: «ليس الآن» → back to «عُرض السعر», the draft kept');
d = run('booked', guest(U({ intents: ['facility_question'], topics: ['wifi'] })), { skills: H8 });
check(has(d, 'T18') && d.next === 'booked', 'T18: a question after the booking → answered, «تم الحجز»');
d = run('booked', guest(U({ intents: ['stay_booking'], check_in: '2027-01-05', check_out: '2027-01-07' })), { skills: H8 }, DRAFT);
check(has(d, 'T19') && d.next === 'collecting' && d.draft_replace === true, 'T19: a new stay after the booking → a new draft (the booked one closed)');
d = run('booked', guest(U({ intents: ['booking_cancel'] })));
check(has(d, 'T20') && d.next === 'human' && ho(d).notice === 'change_cancel', 'T20: change / cancel a booking → staff (v1), the change-or-cancel notice');
d = run('inquiry', guest(U({ intents: ['facility_question'], complaint: true })));
check(has(d, 'T21') && d.next === 'human' && ho(d).notice === 'complaint' && d.priority === 'high', 'T21: a complaint → staff, the complaint notice, high priority');
d = run('inquiry', { type: 'staff_take_over' });
check(has(d, 'T22') && d.next === 'human', 'T22: staff take over');
d = run('inquiry', { type: 'echo' });
check(has(d, 'T23') && d.next === 'human' && d.reason === 'phone_reply', 'T23: a reply from the phone (echo) → staff');
d = decide({ state: 'human', event: { type: 'release', window_open: true }, draft: null, ctx: CTX({ state_before_human: 'quoted', draft_open: true }) });
check(has(d, 'T24') && d.next === 'quoted', 'T24: «إعادة للمساعد» → the state before, the draft open and the window open');
d = decide({ state: 'human', event: { type: 'release', window_open: false }, draft: null, ctx: CTX({ state_before_human: 'quoted', draft_open: true, window_open: false }) });
check(has(d, 'T24') && d.next === 'inquiry', 'T24: the window closed → «استفسار»');
d = run('human', { type: 'human_timeout', guest_waiting: false });
check(has(d, 'T25') && d.next === 'closed', 'T25: 72 h after the last staff message, nobody waiting → closed');
d = run('human', { type: 'human_timeout', guest_waiting: true });
check(d.next === 'human', 'T25: a guest waiting → stays open');
d = run('quoted', { type: 'idle_timeout' }, {}, DRAFT);
check(has(d, 'T26') && d.next === 'closed' && d.draft_close === 'abandoned', 'T26: idle → closed, the draft abandoned');
d = run('human', { type: 'staff_close' });
check(has(d, 'T27') && d.next === 'closed', 'T27: «إغلاق المحادثة»');
d = run('booked', { type: 'payment_link', tap_enabled: false });
check(has(d, 'T28') && d.next === 'booked', 'T28: never «بانتظار الدفع» before Tap is enabled');
d = run('booked', { type: 'payment_link', tap_enabled: true });
check(d.next === 'awaiting_payment', 'T28: with Tap enabled → «بانتظار الدفع»');
for (const r of ['assistant_off', 'unit_off', 'budget_cap', 'api_credit', 'rate_limit']) {
  d = run('inquiry', { type: 'kill', reason: r });
  check(has(d, 'T29') && d.next === 'human' && acts(d).every((a) => a === 'noop'), `T29: ${r} → staff, no assistant output`);
}
d = run('inquiry', guest(null), { failed_understandings: 1 });
check(has(d, 'T30') && d.next === 'human' && d.failed === 'inc', 'T30: the second failed understanding in a row → staff');
d = run('inquiry', guest(null), { failed_understandings: 0 });
check(!has(d, 'T30') && d.next === 'inquiry' && d.actions[0].key === 'how_help' && d.failed === 'inc', 'T30: the first failure → the question back, counted');
d = run('inquiry', guest(U({ intents: ['dining_order'] }), { cart: true }), { unit_kind: 'dining' });
check(has(d, 'T31') && d.next === 'human' && acts(d).includes('tag_order') && !d.actions.some((a) => ['answer', 'fixed', 'handoff'].includes(a.type)) && d.tags_add?.includes('order'),
  'T31: a /menu/ cart message on a dining number → the café team, tagged «طلب», nothing to the guest');
d = run('inquiry', { type: 'cancel_word', active_booking: true });
check(has(d, 'T32') && d.hold === 'set' && d.next === 'inquiry', 'T32: a typed «إلغاء» with an active booking → the hold and the question, the state unchanged');
d = run('inquiry', { type: 'cancel_word', active_booking: false });
check(d.optout === true && d.hold === null, 'T32: without an active booking → today\'s opt-out');
d = run('inquiry', { type: 'cancel_answer', choice: 'offers' });
check(has(d, 'T33') && d.optout && d.hold === 'lift', 'T33: «إيقاف رسائل العروض» → the opt-out');
d = run('inquiry', { type: 'cancel_answer', choice: 'booking' });
check(has(d, 'T34') && d.next === 'human' && ho(d).notice === 'change_cancel' && d.hold === 'lift', 'T34: «إلغاء حجزي» → the hold lifted, staff');
d = run('inquiry', { type: 'cancel_timeout' });
check(has(d, 'T35') && d.optout && d.hold === 'lift', 'T35: no answer → the opt-out as a precaution');

// ── the skills of H8 are off: the booking conversation before H8 (H6 pass 5, copy.md §4.0) ──
d = run('new', guest(U({ intents: ['stay_booking'], ...full })));
check(d.next === 'quoted' && d.actions.some((a) => a.type === 'quote' && a.lite) && d.draft_patch?.fields?.check_in === '2026-12-01', 'pass 5: a complete stay request → quoted from the rate calendar, the draft kept');
d = run('new', guest(U({ intents: ['availability_question'], check_in: '2026-12-01', check_out: '2026-12-03' })));
check(d.next === 'collecting' && d.actions[0].type === 'ask' && d.actions[0].slots.join() === 'adults', 'pass 5: an availability question with dates → the number of guests asked');
d = run('new', guest(U({ intents: ['hall_request'], adults: 60 })));
check(d.next === 'collecting' && d.actions[0].type === 'ask' && d.actions[0].slots.join() === 'event_date,layout,coffee_break', '15 Nov: a hall request → the missing details asked first (date, layout, coffee break)', JSON.stringify(d.actions));
d = run('new', guest(U({ intents: ['group_request'], rooms_count: 8 })));
check(d.next === 'collecting' && d.actions[0].type === 'ask' && d.actions[0].slots.join() === 'dates,adults,guest_name,organisation', '15 Nov: a group request → the dates, the guests, the name and (optional) the company asked', JSON.stringify(d.actions));
// H9 fix 3 (Ahmed, 17 Nov 2026): a room price only for dates — the dates and the guests asked, never «يبدأ من»
d = run('new', guest(U({ intents: ['price_question'] })));
check(d.next === 'collecting' && d.actions[0].type === 'ask' && d.actions[0].slots.join() === 'dates,adults' && d.draft_patch?.fields._price_asks === 1, 'fix 3: a room price question without dates → the dates and the guests asked (H5 skills)', JSON.stringify(d.actions));
d = run('new', guest(U({ intents: ['price_question'] })), { skills: H8 });
check(d.next === 'collecting' && d.actions[0].type === 'ask' && d.actions[0].slots.join() === 'dates,adults', 'fix 3: the same with the booking in the chat (H8)', JSON.stringify(d.actions));
d = run('collecting', guest(U({ intents: ['price_question'] })), { skills: H8 }, { id: 'p1', kind: 'stay', version: 1, fields: { branch: 'airport-road', _price_asks: 1 } });
check(d.actions[0].type === 'fixed' && d.actions[0].key === 'price_needs_dates' && d.next === 'collecting', 'fix 3: the guest insists without dates → «تختلف الأسعار حسب التواريخ» and the website link, no price', JSON.stringify(d.actions));
d = run('new', guest(U({ intents: ['price_question'], room_type: 'twin-room' })), { skills: H8 });
check(d.actions[0].type === 'ask' && d.draft_patch.fields.room_type === 'twin-room', 'fix 3: a type named without dates → the dates asked, the type kept');
d = run('new', guest(U({ intents: ['price_question'], check_in: '2026-12-01', check_out: '2026-12-03', adults: 2, breakfast: 'without', dates_read: { status: 'exact' } })), { skills: H8 });
check(acts(d).includes('quote') && !acts(d).includes('from_price'), 'fix 3: with the dates → the stay quoted (quote_stay, the room cards)');
d = run('new', guest(U({ intents: ['price_question'], branch: 'shafa-road' })));
check(d.actions[0].type === 'ask' && d.draft_patch.fields.branch === 'airport-road', 'fix 3: a branch number keeps its own branch for the quote');
d = run('new', guest(U({ intents: ['price_question'] })), { show_prices: false });
check(d.next === 'human', 'H5: prices hidden → the reception (spec §2.5 rule 11)');
d = run('new', guest(U({ intents: ['price_question'], check_in: '2026-12-01', check_out: '2026-12-03' })));
check(d.next === 'collecting' && d.actions[0].type === 'ask', 'pass 5: a price question with dates → the booking conversation');
d = run('new', guest(U({ intents: ['stay_booking'], rooms_count: 3 })));
check(d.next === 'collecting' && d.actions[0].type === 'ask' && d.draft_patch?.kind === 'group', '15 Nov: 3 rooms → the details first (a group draft)');
// the group flow (Ahmed, 15 Nov 2026 21:20): ask what is missing (at most twice), route ONCE, a later detail updates the request
{
  const G = (fields) => ({ id: 'g1', kind: 'group', status: 'open', version: 1, fields });
  let g = run('collecting', guest(U({ intents: ['stay_booking'], kind: 'booking', check_in: '2026-12-01', check_out: '2026-12-04', adults: 6, guest_name: 'سالم' })), {}, G({ rooms_count: 3, _asks: 1 }));
  check(g.next === 'human' && ho(g)?.reason === 'multi_room' && ho(g)?.notice === 'multi_room' && ho(g).note.slots.rooms_count === 3 && ho(g).note.slots.guest_name === 'سالم' && g.draft_patch.fields._routed === true,
    'group: 3 rooms with every detail → the reception ONCE, the details in the note (the staff alert line)', JSON.stringify(g.actions));
  g = run('collecting', guest(U({ intents: ['stay_booking'], kind: 'booking', adults: 20 })), {}, G({ rooms_count: 6, _asks: 2 }));
  check(acts(g).join() === 'partner_enquiry' && g.next === 'inquiry' && g.draft_patch.fields._route === 'sales', 'group: 6 rooms, partial details after two questions → sales (the partner enquiry), never a third question', JSON.stringify(g.actions));
  g = run('new', guest(U({ intents: ['stay_booking'], kind: 'booking', topics: ['umrah'], rooms_count: 4, check_in: '2026-12-01', check_out: '2026-12-03', adults: 12, guest_name: 'مكتب', organisation: 'مكتب النور للعمرة' })));
  check(acts(g).join() === 'partner_enquiry', 'group: an Umrah office (4 rooms) → sales');
  g = run('human', guest(U({ intents: ['stay_booking'], kind: 'booking', rooms_count: 6 })), { human_phase: 'waiting' }, G({ rooms_count: 3, guest_name: 'سالم', _routed: true, _route: 'reception' }));
  check(acts(g).join() === 'request_update' && !acts(g).includes('handoff_add') && !acts(g).includes('handoff'), 'group: «أكثر من ٥ غرف» after the hand-off → that request updated, never a new hand-off', JSON.stringify(g.actions));
  g = run('inquiry', guest(U({ intents: ['stay_booking'], kind: 'booking', check_in: '2026-12-10', check_out: '2026-12-12' })), {}, G({ rooms_count: 8, _routed: true, _route: 'sales', _ref: 'AR-20261115-ABCD' }));
  check(acts(g).join() === 'request_update' && g.actions[0].route === 'sales' && g.actions[0].fields._ref === 'AR-20261115-ABCD', 'group: a date after the sales request → the enquiry updated (its ref)');
  const h = run('collecting', guest(U({ intents: ['hall_request'], kind: 'booking', check_in: '2026-12-05', adults: 40, layout: 'مسرح', coffee_break: true, guest_name: 'هدى' })), {}, { id: 'h1', kind: 'hall', status: 'open', version: 1, fields: { _asks: 1 } });
  check(acts(h).join() === 'partner_enquiry' && h.draft_patch.kind === 'hall', 'hall: every detail → sales (the partner enquiry)', JSON.stringify(h.actions));
}
// H9 fix 3: Hijri dates are read by code — no refusal; dates the resolver cannot settle → ONE question (T41)
d = run('new', guest(U({ intents: ['stay_booking'], dates_calendar: 'hijri', check_in: '2026-11-19', dates_read: { status: 'exact', check_in: '2026-11-19' } })), { skills: H8 });
check(!acts(d).includes('fixed') && d.draft_patch.fields.check_in === '2026-11-19', 'fix 3: a Hijri date is used like any date (no «نتعامل بالميلادي»)', JSON.stringify(d.actions));
d = run('new', guest(U({ intents: ['stay_booking'], dates_read: { status: 'confirm', check_in: '2026-11-19', check_out: '2026-11-21', candidates: ['2026-11-19', '2026-11-21'], why: 'bare_day' } })), { skills: H8 });
check(has(d, 'T41') && d.actions[0].type === 'dates_question' && d.actions[0].pending.check_in === '2026-11-19' && d.draft_patch.fields._dates_pending.check_out === '2026-11-21', 'T41: a day the code is not sure of → the confirm question with the dates pending');
d = run('new', guest(U({ intents: ['stay_booking'], dates_read: { status: 'confirm', check_in: '2026-11-19', check_out: '2026-11-21', candidates: ['2026-11-19', '2026-11-21'], why: 'weekend' } })), { skills: H8 });
// 2 Jan 2027 (Ahmed): a weekend with no date is never guessed and confirmed — one night shown as an example, its date asked
check(has(d, 'T96') && !has(d, 'T41') && d.actions[0].type === 'example_night' && new Date(`${d.actions[0].night}T00:00:00Z`).getUTCDay() === 5 && !d.draft_patch.fields.check_in && !d.draft_patch.fields._dates_pending,
  'T96: «الويكند» → a Friday night as an example, no date taken', JSON.stringify(d));
const PEND = { id: 'w1', kind: 'stay', version: 1, fields: { branch: 'airport-road', adults: 2, _dates_pending: { check_in: '2026-11-19', check_out: '2026-11-21' } } };
d = run('collecting', guest(null, { kind: 'button', button_id: 'hubd:yes' }), { skills: H8 }, PEND);
check(has(d, 'T42') && d.draft_patch.fields.check_in === '2026-11-19' && d.draft_patch.fields.check_out === '2026-11-21' && d.draft_patch.fields._dates_pending === null, 'T42: «نعم» (the button) → the dates shown, the booking continues', JSON.stringify(d.draft_patch));
d = run('collecting', guest(U({ intents: ['thanks_or_closing'], kind: 'small_talk', ack_only: true }), { affirm: true }), { skills: H8 }, PEND);
check(has(d, 'T42') && d.draft_patch.fields.check_in === '2026-11-19', 'fix 3: a typed «نعم» → the same');
// H10 (18 Nov 2026): the alternatives offer's buttons (T43) and «لماذا أُلغي؟» (T44)
{
  const RC = { ref: 'AR-20261118-AB12', status: 'cancelled', branch: 'airport-road', check_in: '2026-12-08', check_out: '2026-12-10', room: 'king-room', adults: 2, cancel_reason_code: 'no_availability' };
  let x = run('human', guest(null, { kind: 'button', button_id: 'hubx:alts' }), { skills: H8, recent_cancel: RC, human_phase: null });
  check(has(x, 'T43') && acts(x).includes('alternatives') && x.resumed === true && x.next === 'quoted', 'T43: «اعرض البدائل» — even with the team — the alternatives, the assistant resumed', JSON.stringify(x));
  x = run('booked', guest(null, { kind: 'button', button_id: 'hubx:no' }), { skills: H8, recent_cancel: RC });
  check(has(x, 'T43') && x.actions[0].key === 'thanks_after_cancel', 'T43: «لا، شكرًا» → the plain courtesy');
  x = run('booked', guest(U({ intents: ['booking_cancel'] }), { flags: { cancel_why: true } }), { skills: H8, recent_cancel: RC, bookings: [RC] });
  check(has(x, 'T44') && x.actions[0].type === 'cancel_reason' && x.actions[1].type === 'alternatives' && x.next !== 'human', 'T44: «لماذا أُلغي؟» → the reason, then the alternatives (never «تعديل الحجز أو إلغاؤه…»)');
  x = run('booked', guest(U({ intents: ['booking_cancel', 'complaint'], complaint: true }), { flags: { cancel_why: true } }), { skills: H8, recent_cancel: RC, bookings: [RC] });
  check(has(x, 'T44') && x.actions[0].type === 'cancel_reason', 'T44: «لماذا أُلغي؟» read as a complaint too → still the reason and the alternatives (lab h10-03)');
  x = run('booked', guest(U({ intents: ['booking_cancel'] }), { flags: { cancel_why: true } }), { skills: H8, recent_cancel: null });
  check(x.next === 'human', 'T44: no recorded cancellation → the team as before');
  x = run('inquiry', guest(U({ intents: ['other'] }), { flags: { payment: true } }));
  check(x.next === 'human' && x.reason === 'payment', 'H10: a payment question → the team at once');
  x = run('inquiry', guest(null, { flags: { question: true } }));
  check(x.next === 'human' && !x.actions.some((a) => a.type === 'fixed' && a.key === 'how_help'), 'H10: a failed understanding of a question → never «كيف نساعدك؟» alone');
  x = run('inquiry', guest(U({ intents: ['thanks_or_closing'], kind: 'small_talk' })), { recent_cancel: RC, confirmed_upcoming: false });
  check(x.actions[0]?.key === 'thanks_after_cancel', 'H10: thanks after a cancellation → «العفو، يسعدنا خدمتك في أي وقت.»');
  const sig = 'order::2026-12-02,2026-11-05';
  x = run('collecting', guest(U({ intents: ['stay_booking'], dates_read: { status: 'order', check_in: '2026-12-02', check_out: '2026-11-05', candidates: ['2026-12-02', '2026-11-05'], why: null } })), { skills: H8 },
    { id: 'w2', kind: 'stay', version: 1, fields: { branch: 'airport-road', _dq: sig } });
  // the review of 7 Dec 2026: once more in other words first (ask again), the team on the second
  check(x.next === 'collecting' && x.actions.some((a) => a.type === 'ask' && a.again === true) && x.draft_patch?.fields?._dq_again === true, '7 Dec 2026: the same date question → asked once more in other words first', JSON.stringify(x.actions));
  x = run('collecting', guest(U({ intents: ['stay_booking'], dates_read: { status: 'order', check_in: '2026-12-02', check_out: '2026-11-05', candidates: ['2026-12-02', '2026-11-05'], why: null } })), { skills: H8 },
    { id: 'w2', kind: 'stay', version: 1, fields: { branch: 'airport-road', _dq: sig, _dq_again: true } });
  check(x.next === 'human' && x.reason === 'dates_unclear', 'H10: the same date question is never asked a third time (89fa56da) → the team', JSON.stringify(x.actions));
}
// 1 Dec 2026 (Ahmed): the after-midnight question — the night read carries the guest's Hijri flag; «مساء اليوم» = check-in
// today (the pending dates); «أصل الآن» = the team, reason arrive_now
{
  const NP = { id: 'w3', kind: 'stay', version: 1, fields: { branch: 'airport-road', adults: 2, _dates_pending: { check_in: '2026-12-01', check_out: '2026-12-02' }, _dq: 'confirm:night:2026-12-01,2026-12-02' } };
  let x = run('new', guest(U({ intents: ['stay_booking'], dates_read: { status: 'confirm', check_in: '2026-12-01', check_out: '2026-12-02', candidates: ['2026-12-01', '2026-12-02'], why: 'night', hijri: false } })), { skills: H8 });
  check(x.actions[0].type === 'dates_question' && x.actions[0].why === 'night' && x.actions[0].hijri === false, 'night: the question asked, no Hijri flag', JSON.stringify(x.actions));
  x = run('new', guest(U({ intents: ['stay_booking'], dates_read: { status: 'confirm', check_in: '2026-12-01', check_out: '2026-12-03', candidates: ['2026-12-01', '2026-12-03'], why: 'relative', hijri: true } })), { skills: H8 });
  check(x.actions[0].type === 'dates_question' && x.actions[0].hijri === true, 'a Hijri date written → the confirm action carries it');
  x = run('collecting', guest(null, { kind: 'button', button_id: 'hubn:evening' }), { skills: H8 }, NP);
  check(has(x, 'T42') && x.draft_patch.fields.check_in === '2026-12-01' && x.draft_patch.fields.check_out === '2026-12-02' && x.draft_patch.fields._dates_pending === null && x.next !== 'human', '«مساء اليوم» → check-in today, the booking continues', JSON.stringify(x.draft_patch));
  x = run('collecting', guest(null, { kind: 'button', button_id: 'hubn:now' }), { skills: H8 }, NP);
  check(x.next === 'human' && x.reason === 'arrive_now' && x.actions[0].type === 'handoff' && x.actions[0].reason === 'arrive_now' && x.actions[0].note.slots.branch === 'airport-road' && !('_dq' in x.actions[0].note.slots), '«أصل الآن» → the team, reason arrive_now (the note without internal keys)', JSON.stringify(x));
  x = run('collecting', guest(null, { kind: 'button', button_id: 'hubn:evening' }), { skills: H8 }, { id: 'w4', kind: 'stay', version: 1, fields: { branch: 'airport-road' } });
  check(x.actions[0].type === 'ask' && x.actions[0].slots.join() === 'dates', '«مساء اليوم» with nothing pending → the dates asked');
}
d = run('collecting', guest(null, { kind: 'button', button_id: 'hubd:other' }), { skills: H8 }, PEND);
check(d.actions[0].type === 'ask' && d.actions[0].slots.join() === 'dates' && d.draft_patch.fields.check_in === null, 'fix 3: «تواريخ أخرى» → the dates asked again');
d = run('awaiting_confirmation', guest(U({ intents: ['stay_booking'], kind: 'booking', dates_read: { status: 'confirm', check_in: '2026-12-15', candidates: ['2026-12-15'], why: 'day_passed' } })), { skills: H8 }, DRAFT);
check(d.actions[0].type === 'dates_question' && !acts(d).includes('send_summary'), 'fix 3: «لا ابيها يوم 15» on 17 Nov → a question about 15 Dec, never the old summary again');
d = run('collecting', guest(U({ intents: ['stay_booking'], dates_read: { status: 'past', candidates: ['2026-11-15'], why: 'past' } })), { skills: H8 });
check(d.actions[0].type === 'dates_question' && d.actions[0].status === 'past', 'fix 3: a past date → asked');
d = run('collecting', guest(U({ intents: ['stay_booking'], check_in: '2026-11-19', dates_read: { status: 'exact', check_in: '2026-11-19' }, adults: 4 })), { skills: H8 });
check(d.actions[0].type === 'ask' && d.actions[0].slots.join() === 'departure', 'fix 3: an arrival alone → only the departure or the nights asked', JSON.stringify(d.actions));
// a correction re-quotes and sends ONE new summary (Ahmed's 17 Nov sequence: 26 → 27 Nov corrected to 19 → 20)
{
  const OLD = { id: 's1', kind: 'stay', version: 3, fields: { branch: 'airport-road', check_in: '2026-11-26', check_out: '2026-11-27', room_type: 'two-bedroom-suite', adults: 4, breakfast: 'without', guest_name: 'محمد تجربة' },
    quote: { key: 'k-old', cards: [{ room: 'two-bedroom-suite', total: 310 }], chosen: { room: 'two-bedroom-suite', total: 310 } } };
  d = run('awaiting_confirmation', guest(U({ intents: ['stay_booking'], kind: 'booking', check_in: '2026-11-19', check_out: '2026-11-20', nights: 1, dates_read: { status: 'exact' } })), { skills: H8 }, OLD);
  const sums = d.actions.filter((a) => a.type === 'send_summary');
  check(acts(d).includes('quote') && sums.length === 1 && sums[0].version === 4 && d.draft_patch.fields.check_in === '2026-11-19' && d.draft_patch.fields.check_out === '2026-11-20', 'fix 3: a correction patches the dates at once, re-quotes and sends ONE new summary (version 4)', JSON.stringify(d.actions));
}
// frustration is not a complaint (Ahmed, 17 Nov 2026: «لا تضحك علي…» was handed off as a complaint)
d = run('collecting', guest(U({ intents: ['stay_booking', 'complaint'], kind: 'booking', complaint: true, frustrated: true, check_in: '2026-11-19', check_out: '2026-11-20', adults: 4, dates_read: { status: 'exact' } }), { flags: { misread: true } }), { skills: H8 });
check(d.next !== 'human' && !ho(d) && d.apology === true && d.draft_patch.fields.check_in === '2026-11-19', 'fix 3: frustration with the conversation → no hand-off, an apology, the stay fixed', JSON.stringify(d));
// 29 Dec 2026 (Ahmed): «سوء الفهم» only for a guest who says we misunderstood — never for annoyance alone or a plain price question
d = run('collecting', guest(U({ intents: ['price_question'], kind: 'booking', frustrated: true, topics: ['price'] }), { flags: { bare_price: true } }), { skills: H8 });
check(!d.apology, '29 Dec: a plain price question gets no apology, whatever the model called it', JSON.stringify(d.apology));
d = run('inquiry', guest(U({ intents: ['complaint'], complaint: true, topics: ['complaint'] })));
check(d.next === 'human' && ho(d)?.notice === 'complaint' && !d.apology, 'fix 3: a real complaint (the stay or the service) still goes to the team, high priority');
d = run('collecting', guest(U({ intents: ['human_request'], kind: 'sensitive', sensitive: 'abuse', frustrated: true })), { skills: H8 });
check(d.next === 'human' && ho(d)?.reason === 'human_request', 'fix 3: a guest who asks for a person while annoyed still gets the team');

// ── the H6 gaps (14 Nov 2026): mixed messages, the price questions that are not about rooms, contacts, early check-in ──
const ansThenAsk = (d) => d.next === 'collecting' && d.actions[0]?.type === 'answer' && d.actions[0].mixed === true && d.actions[1]?.type === 'ask';
const ansThenTeam = (d, reason) => d.next === 'human' && d.actions[0]?.type === 'answer' && d.actions[0].mixed === true && d.actions[1]?.type === 'handoff' && ho(d).reason === reason && ho(d).notice === 'handoff';
d = run('new', guest(U({ intents: ['stay_booking', 'facility_question'], topics: ['booking_new', 'kitchen'] })));
check(ansThenAsk(d) && JSON.stringify(d.actions[0].topics) === '["kitchen"]', 'gaps / pass 5: «أبغى غرفة فيها مطبخ» → the kitchen answered first (its topic only), then the dates asked');
d = run('new', guest(U({ intents: ['stay_booking'], topics: ['extra_bed'] })));
check(ansThenAsk(d), 'gaps / pass 5: an extra bed asked as a booking → the rule and fee answered, then the stay details asked');
d = run('new', guest(U({ intents: ['availability_question'], topics: ['accessible'] })));
check(ansThenAsk(d), 'gaps / pass 5: the accessible room asked as availability → answered, then the stay details asked');
d = run('new', guest(U({ intents: ['price_question', 'hall_request'], topics: ['price', 'hall'] })));
check(d.next === 'collecting' && d.actions[0]?.type === 'answer' && d.actions[0].mixed === true && d.actions[1]?.type === 'ask' && JSON.stringify(d.actions[0].topics) === '["hall"]', 'gaps / 15 Nov: «كم سعر القاعة؟» → the hall card («عن طريق المبيعات») first, then the details asked');
d = run('new', guest(U({ intents: ['hall_request', 'facility_question'], topics: ['hall'] })), { unit_branch: 'shafa-road' });
check(d.actions[0]?.type === 'answer' && d.actions[1]?.type === 'ask', 'gaps / 15 Nov: a hall question with a request on Shafa Road → "no hall here" answered, then the details');
d = run('new', guest(U({ intents: ['hall_request'], topics: ['hall'], adults: 30 })));
check(d.next === 'collecting' && acts(d).join() === 'ask', 'gaps / 15 Nov: a hall request alone («أبغى أحجز القاعة لاجتماع 30 شخص») → the missing details only');
d = run('new', guest(U({ intents: ['group_request'], topics: ['groups_corporate'], rooms_count: 8 })));
check(d.next === 'collecting' && acts(d).join() === 'ask', 'gaps / 15 Nov: a group request alone → the missing details only');
d = run('new', guest(U({ intents: ['stay_booking'], topics: ['booking_new', 'price'], ...full })));
check(d.next === 'quoted' && acts(d).join() === 'quote', 'pass 5: a plain complete stay request → the quote alone');
d = run('new', guest(U({ intents: ['stay_booking', 'facility_question'], topics: ['kitchen'] })), { skills: H8 });
check(d.next === 'collecting' && acts(d).join() === 'answer,ask', 'gaps / H8: a stay that names a feature → the feature answered, then the details of the stay asked');
for (const [topics, what] of [[['breakfast'], 'the breakfast'], [['menu'], 'a coffee'], [['laundry', 'price'], 'the laundry'], [['website', 'price'], 'booking on the website'], [['eyab'], 'the membership']]) {
  d = run('new', guest(U({ intents: ['price_question'], topics })));
  check(d.actions[0].type === 'answer' && d.next === 'inquiry', `gaps: the price of ${what} → its own source, never the room «يبدأ من» list`);
}
d = run('new', guest(U({ intents: ['price_question', 'dining_menu'], topics: ['price'] })));
check(d.actions[0].type === 'answer', 'gaps: a menu price question → the menu link (dining_menu), never the room list');
for (const topics of [[], ['price'], ['price', 'room_types'], ['booking_new', 'price', 'availability']]) {
  d = run('new', guest(U({ intents: ['price_question'], topics })));
  check(d.actions.some((a) => a.type === 'ask' && a.slots.includes('dates')) && !acts(d).includes('from_price'), `fix 3: a room price question (${topics.join(', ') || 'no topic'}) → the dates asked, never «يبدأ من»`);
}
d = run('new', guest(U({ intents: ['facility_question'], topics: ['groups_corporate'] })));
check(d.actions[0].type === 'answer' && d.next === 'inquiry', 'gaps: "the sales number?" (groups topic, a question) → answered, not a group request');
d = run('new', guest(U({ intents: ['stay_booking'], topics: ['groups_corporate'], organisation: 'شركة الأفق' })));
check(d.next === 'collecting' && d.draft_patch?.kind === 'group', 'gaps / 15 Nov: a company asking to book → still the group request (its details first)');
d = run('new', guest(U({ intents: ['stay_booking'], topics: ['groups_corporate'] })));
check(d.draft_patch?.kind !== 'group', '7 Dec 2026 (Ahmed): the groups topic with no company, agency or office named → a stay, never sales');
d = run('new', guest(U({ intents: ['stay_service_request'], topics: ['early_late'], dates_text: 'أبغى أوصل الساعة 11 الصبح' })));
check(d.next === 'human' && ho(d)?.notice === 'early_extension', 'gaps: «أبغى أوصل الساعة 11 الصبح» → the early check-in notice AND the team');
d = run('new', guest(U({ intents: ['stay_service_request'], topics: ['early_late'], dates_text: 'Can I check in early, around 10?' })));
check(d.next === 'human' && ho(d)?.notice === 'early_extension', 'gaps: an early check-in in English → the notice and the team');
d = run('new', guest(U({ intents: ['stay_service_request'], topics: ['early_late'], dates_text: 'أبغى أطلع الساعة 4 العصر' })));
check(d.actions[0].type === 'answer' && d.next === 'inquiry', 'gaps: a late check-out → answered from its fees (never the early notice)');
d = run('new', guest(U({ intents: ['policy_question'], topics: ['early_late'] })));
check(d.actions[0].type === 'answer', 'gaps: the early / late policy asked with no time → answered');

// ── hand-offs of spec §2.6 ──
d = run('new', guest(U({ intents: ['human_request'], topics: ['human_request'] })));
check(d.next === 'human' && ho(d).notice === 'handoff', '"are you a bot / a person?" → human_request → the team at once');
d = run('inquiry', guest(U({ intents: ['out_of_scope'], topics: ['out_of_scope'] })), { out_of_scope: 0 });
check(d.next === 'inquiry' && d.actions[0].type === 'chat' && d.actions[0].mode === 'redirect' && d.out_of_scope_inc, 'out of scope → the polite redirect, counted (H6 pass 5)');
d = run('inquiry', guest(U({ intents: ['out_of_scope'] })), { out_of_scope: 2 });
check(d.next === 'inquiry' && d.actions[0].mode === 'redirect' && !acts(d).includes('handoff'), 'the third out-of-scope message → still the redirect, never a hand-off (H6 pass 5)');
d = run('new', guest(U({ intents: ['other'], language: 'other:fr' })));
check(d.next === 'human' && d.actions[0].key === 'third_language' && acts(d).includes('handoff'), 'a third language → the bilingual reply, then the team');
d = run('inquiry', guest(null, { kind: 'media' }));
check(d.next === 'inquiry' && d.actions[0]?.type === 'fixed' && d.actions[0].key === 'media_ask_text' && !ho(d), '7 Dec 2026: a document / video / file → asked once to write it as text (0b1021cc)');
d = run('inquiry', guest(null, { kind: 'media' }), { prev_media_ask: true });
check(d.next === 'human' && ho(d).notice === 'media', '7 Dec 2026: media again right after that question → the media notice and the team');
d = run('inquiry', guest(U({ intents: ['policy_question'], topics: ['deposit'] })));
check(d.next === 'human', 'an always_handoff topic → the team');
d = run('inquiry', guest(U({ intents: ['compensation_request'] })));
check(d.next === 'human' && d.priority === 'high', 'compensation → the team, high');
d = run('inquiry', guest(U({ intents: ['stay_service_request'], topics: ['extension'] })));
// 2 Jan 2027 (Ahmed): priced before reception — the room and the dates asked once (the chat's booking skill on), then the quote and the team
check(d.next === 'collecting' && d.actions.some((a) => a.type === 'fixed' && a.key === 'extend_ask_date'), 'an extension with the booking skill off → the date asked, for the reception', JSON.stringify(d));
d = run('inquiry', guest(U({ intents: ['stay_service_request'], topics: ['extension'] })), { skills: H8 });
check(d.next === 'collecting' && has(d, 'T91') && acts(d).includes('extend_details') && !ho(d), 'T91: an extension, no booking known → what the price needs, no hand-off yet', JSON.stringify(d));
d = run('inquiry', guest(U({ intents: ['dining_order'] })), { unit_branch: 'shafa-road' });
check(d.next === 'human', 'an order written on the Shafa Road number → its team');
d = run('inquiry', guest(U({ intents: ['booking_status'], booking_ref: 'AR-20261201-ABCD' })), { bookings: [{ ref: 'AR-20261201-ABCD', status: 'confirmed', branch: 'airport-road', check_in: '2026-12-01', check_out: '2026-12-03' }] });
check(d.actions[0].type === 'booking_status' && d.next === 'inquiry', 'a booking status of the guest\'s own booking (same phone) → the fixed answer');
d = run('inquiry', guest(U({ intents: ['booking_status'], booking_ref: 'AR-20261201-ZZZZ' })), { bookings: [] });
check(d.next === 'human', 'another phone\'s reference → the team');
d = run('inquiry', { type: 'answer_result', ok: false });
check(d.next === 'human' && ho(d).notice === 'no_source' && ho(d).reason === 'no_source', 'no source → the no-source notice, «لم أعرف الإجابة»');
d = run('inquiry', { type: 'answer_result', ok: true, partial: true });
check(d.next === 'human' && ho(d).notice === 'no_source', 'a partly answered question → the answer, then the team');
d = run('inquiry', { type: 'guard_failed' });
check(d.next === 'human' && ho(d).notice === 'handoff' && ho(d).reason === 'guard', 'the guard refused twice → the fixed fallback, the team');
d = run('inquiry', guest(null, { kind: 'button', button_id: 'hubq:team' }));
check(d.next === 'human', 'the quick reply «التحدث مع موظف» → the team');
d = run('inquiry', guest(U({ intents: ['thanks_or_closing'] })));
check(d.actions[0].type === 'chat' && d.actions[0].mode === 'chat' && d.next === 'inquiry', 'thanks → a model-written reply (fallback copy.md §1.6), never silence (H6 pass 5)');

// ── H6 pass 5 (Ahmed, 15 Nov 2026): the natural-conversation policy ──
d = run('inquiry', guest(U({ kind: 'small_talk', intents: ['greeting'], ack_only: true })), { last_from_us: true });
check(acts(d).join() === 'noop' && d.next === 'inquiry', 'pass 5: a bare acknowledgement right after our answer → no reply, no gap');
d = run('inquiry', guest(U({ kind: 'small_talk', intents: ['greeting'], ack_only: true })), { last_from_us: false });
check(d.actions[0].type === 'chat', 'pass 5: an acknowledgement with nothing of ours before it → a reply');
d = run('inquiry', guest(null, { kind: 'reaction' }));
check(acts(d).join() === 'noop' && d.next === 'inquiry', 'pass 5: a reaction (or an unreadable kind) → nothing, never the team');
d = run('new', guest(U({ kind: 'small_talk', intents: ['greeting'] })));
check(d.actions[0].type === 'chat' && d.actions[0].buttons === 'quick' && d.next === 'inquiry', 'pass 5: a greeting → the model reply with the quick replies');
d = run('inquiry', guest(U({ kind: 'unclear', intents: ['other'] })), { failed_understandings: 0 });
check(d.actions[0].type === 'chat' && d.actions[0].mode === 'clarify' && d.failed === 'inc', 'pass 5: unclear → one clarifying question');
d = run('inquiry', guest(U({ kind: 'unclear', intents: ['other'] })), { failed_understandings: 1 });
check(d.next === 'human' && ho(d).notice === 'handoff' && ho(d).reason === 'unclear', 'pass 5: still unclear after the question → the team (not a gap)');
d = run('inquiry', guest(U({ kind: 'out_of_scope', intents: ['other'] })));
check(d.actions[0].mode === 'redirect' && d.next === 'inquiry', 'pass 5: out of scope by kind → the redirect');
d = run('inquiry', guest(U({ kind: 'sensitive', sensitive: 'abuse', intents: ['other'] })));
check(d.next === 'human' && d.priority === 'high' && ho(d).reason === 'abuse', 'pass 5: abuse or threats → the team, high');
d = run('inquiry', guest(U({ kind: 'sensitive', sensitive: 'bot', intents: ['other'] })));
check(d.next === 'human' && ho(d).reason === 'human_request', 'pass 5: are you a bot → the team at once');
d = run('inquiry', guest(U({ kind: 'staff_request', intents: ['stay_service_request'], topics: ['housekeeping'] })));
check(d.next === 'human' && ho(d).reason === 'staff_request' && d.actions[0].type === 'answer' && d.actions[0].nogap, 'pass 5: a staff request → its sourced part answered (never a gap), then the team');
d = run('inquiry', guest(U({ kind: 'staff_request', intents: ['stay_service_request'] })));
check(d.next === 'human' && acts(d).join() === 'handoff', 'pass 5: a staff request with no source → the team only');
d = run('inquiry', guest(null, { kind: 'button', button_id: 'hubq:question' }));
check(d.actions[0].type === 'fixed' && d.actions[0].key === 'ask_question', 'pass 5: «لدي سؤال» → «تفضّل، اكتب سؤالك.»');
d = run('new', guest(null, { kind: 'button', button_id: 'hubq:book' }));
check(d.next === 'collecting' && d.actions[0].type === 'ask' && d.actions[0].slots.join() === 'dates,adults', 'pass 5: «حجز إقامة» → the dates and the guests asked (room_booking off)');
const DR = { id: 'd1', kind: 'stay', version: 1, fields: { branch: 'airport-road', check_in: '2026-12-01', check_out: '2026-12-03' } };
d = run('collecting', guest(U({ kind: 'booking', intents: ['stay_booking'], adults: 2 })), {}, DR);
check(d.next === 'quoted' && d.actions.some((a) => a.type === 'quote' && a.lite), 'pass 5: dates and guests known → the quote from the rate calendar');
d = run('quoted', guest(U({ kind: 'booking', intents: ['stay_booking'], guest_name: 'محمد أحمد' })), {}, { ...DR, fields: { ...DR.fields, adults: 2 } });
check(d.next === 'quoted' && acts(d).join() === 'fixed' && d.actions[0].key === 'booking_link' && d.actions[0].buttons === 'team', 'pass 5: quoted, nothing the quote depends on changed → the booking link again, no second quote');
d = run('quoted', guest(U({ kind: 'booking', intents: ['stay_booking'], adults: 3 })), {}, { ...DR, fields: { ...DR.fields, adults: 2 } });
check(d.next === 'quoted' && d.actions.some((a) => a.type === 'quote'), 'pass 5: quoted, the guests changed → quoted again');
d = run('collecting', guest(U({ kind: 'booking', intents: ['stay_booking'], adults: 2 })), { show_prices: false }, DR);
check(d.next === 'human' && ho(d).reason === 'prices_hidden', 'pass 5: prices hidden → the team');

// ── the note (spec §2.6) ──
const note = handoffNote({ intent: 'stay_booking', slots: noteSlots(U({ ...full })), stopped: 'inquiry' }, 'أُجيب عن سؤال');
check(/^يريد: حجز إقامة — /.test(note) && note.includes('الوصول: 2026-12-01') && note.includes('الفرع: طريق المطار') && /\nتوقف عند: استفسار — أُجيب عن سؤال$/.test(note), `the hand-off note: «يريد: …» · «توقف عند: …» — ${note}`);
check(!/[٠-٩]/.test(note), 'the note: Western digits');
check(JSON.stringify(missingSlots({ branch: 'airport-road' })) === JSON.stringify(['dates', 'room_type', 'adults', 'breakfast', 'guest_name']), 'the slots in the booking form\'s order');
check(missingSlots({ branch: 'x', check_in: 'a', check_out: 'b', room_type: 'r', adults: 2, breakfast: 'with', children: 1, guest_name: 'n' }).includes('child_ages'), 'children\'s ages only with breakfast');

// ── random sequences: the invariants ──
const STATES = ['none', 'new', 'inquiry', 'collecting', 'quoted', 'awaiting_confirmation', 'booked', 'human', 'closed'];
const INTENTS = ['greeting', 'stay_booking', 'price_question', 'facility_question', 'complaint', 'human_request', 'booking_cancel', 'out_of_scope', 'thanks_or_closing', 'dining_order', 'hall_request'];
let seed = 20261114;
// xorshift32 (integer arithmetic only — a float LCG loses its low bits)
const rnd = (k) => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  seed >>>= 0;
  return seed % k;
};
const randomEvent = (draft) => {
  const r = rnd(10);
  if (r < 5) {
    const i = INTENTS[rnd(INTENTS.length)];
    const u = U({ intents: [i], ...(rnd(2) ? full : {}), complaint: i === 'complaint', rooms_count: rnd(5) === 0 ? 1 + rnd(8) : null });
    return guest(rnd(12) === 0 ? null : u, { cart: rnd(6) === 0 });
  }
  if (r === 5) return { type: 'tap', button: ['confirm', 'change', 'not_now', 'room'][rnd(4)], draft_id: draft?.id ?? 'x', version: draft ? draft.version - rnd(2) : 1, room: 'twin-room' };
  if (r === 6) return { type: 'book_result', result: ['confirmed', 'request', 'price_changed', 'sold_out', 'error'][rnd(5)], others: !!rnd(2) };
  if (r === 7) return { type: 'answer_result', ok: !!rnd(2), partial: !!rnd(2) };
  if (r === 8) return { type: ['staff_take_over', 'echo', 'staff_close', 'idle_timeout'][rnd(4)] };
  return { type: 'kill', reason: 'budget_cap' };
};
// 1 Jan 2027 (Ahmed): a press books while ITS summary still says what the draft says, whatever its version and the step; a summary
// sent before its details were kept is the current version only, under the summary itself or on a complete draft (H11)
const pressHolds = (d, v, state) => {
  const q = d.quote ?? null;
  const says = q?.sums?.[String(v)];
  if (says) return q.chosen?.room === d.fields.room_type && Number(q.chosen.total) === Number(says.total) && ['check_in', 'check_out', 'room_type', 'adults', 'breakfast', 'guest_name'].every((k) => String(says.f[k] ?? '') === String(d.fields[k] ?? ''));
  return v === d.version && (state === 'awaiting_confirmation' || (state === 'collecting' && ['check_in', 'check_out', 'room_type', 'adults', 'guest_name'].every((k) => d.fields[k])));
};
let books = 0;
let oldBooks = 0;
let violations = [];
for (let s = 0; s < 400; s++) {
  let state = STATES[rnd(STATES.length)];
  let draft = rnd(2) ? { ...DRAFT } : null;
  // every second walk carries a summary already sent, its details kept (an older press may hold — or not, once a detail moved)
  const sent = s % 2 && draft ? { at: new Date().toISOString(), key: 'k', cards: [], chosen: { room: 'twin-room', total: 700, at: 'x' }, sums: { 1: summarySays(DRAFT.fields, 700), 2: summarySays(DRAFT.fields, 700) } } : null;
  if (sent) draft.quote = sent;
  let lastTapConfirm = false;
  const skills = rnd(2) ? H8 : H5;
  const kind = rnd(4) === 0 ? 'dining' : 'branch';
  for (let k = 0; k < 12; k++) {
    // the walk reaches the summary often enough to tap it with the current version
    const ev = state === 'awaiting_confirmation' && draft && rnd(2) ? { type: 'tap', button: 'confirm', draft_id: draft.id, version: draft.version } : randomEvent(draft);
    const out = decide({ state, event: ev, draft, ctx: CTX({ skills, unit_kind: kind }) });
    if (!STATES.includes(out.next) && out.next !== 'awaiting_payment') violations.push(`unknown state ${out.next}`);
    // «مع الفريق» is silent: a guest message gets no output
    if (state === 'human' && ev.type === 'guest' && out.actions.some((a) => a.type !== 'noop')) violations.push(`human spoke on ${JSON.stringify(ev).slice(0, 60)}`);
    // a booking only after a confirm tap on the current summary
    if (out.actions.some((a) => a.type === 'book')) {
      books++;
      if (draft && ev.version < draft.version) oldBooks++;
      const look = out.actions.find((a) => a.type === 'book')?.lookup === true;
      // a look-up (H8): a confirm tap on a draft no longer open — the database answers its reservation or stale, never a new one
      if (look ? !(ev.type === 'tap' && ev.button === 'confirm' && (!draft || draft.id !== ev.draft_id)) : !(ev.type === 'tap' && ev.button === 'confirm' && draft && ev.draft_id === draft.id && pressHolds(draft, ev.version, state))) violations.push('a booking without a confirm tap');
    }
    // a cart message on a dining number is never answered
    if (ev.type === 'guest' && ev.cart && kind === 'dining' && state !== 'human' && out.actions.some((a) => ['answer', 'fixed', 'handoff', 'from_price'].includes(a.type))) violations.push('a cart message answered');
    // one open draft: a patch never opens a second kind while one is open (the database keeps one; the machine patches)
    if (out.draft_patch && draft && out.draft_patch.kind !== draft.kind && !out.draft_replace) violations.push(`two drafts (${state} ${draft.kind} → ${out.draft_patch.kind} ${out.transitions})`);
    if (!out.transitions.every((t) => /^T\d+[b-d]?$/.test(t))) violations.push(`a bad transition name ${out.transitions}`);
    state = out.next;
    if (out.draft_replace) draft = null;
    if (out.draft_patch) draft = { id: draft?.id ?? `d${s}`, kind: out.draft_patch.kind, version: (draft?.version ?? 0) + 1, fields: out.draft_patch.fields, ...(sent && draft ? { quote: sent } : {}) };
    if (out.draft_close) draft = null;
    lastTapConfirm = ev.type === 'tap';
  }
}
violations = [...new Set(violations)];
check(violations.length === 0, `random sequences keep the invariants — ${violations.slice(0, 5).join(' | ')}`);
check(books > 0, `the random walk reached bookings through confirm taps (${books})`);
check(ASSISTANT_STATES.length === 6, 'six assistant states');

// ── a turn with several topics takes the MOST restrictive licence among them (spec §2.10; H6 pass 3, 14 Nov 2026) ──
{
  const L = { price: 'auto', laundry: 'shadow', parking: 'auto', complaint: 'blocked', wifi: 'auto' };
  check(replyLicence(['laundry', 'price'], L) === 'shadow' && replyLicence(['price', 'laundry'], L) === 'shadow',
    'licence: auto + shadow → shadow, whichever topic comes first («بكم غسيل الملابس؟» = laundry + price is a draft)');
  check(replyLicence(['price', 'complaint'], L) === 'blocked' && replyLicence(['complaint', 'price', 'laundry'], L) === 'blocked', 'licence: auto + blocked → blocked');
  check(replyLicence(['price', 'parking'], L) === 'auto' && replyLicence(['wifi'], L) === 'auto', 'licence: auto + auto → auto');
  check(replyLicence([], L) === 'shadow' && replyLicence(['price', 'careers'], L) === 'shadow', 'licence: no topic, or a topic without a licence row → shadow');
  // the decide step: a blocked licence anywhere in the turn hands off, as the engine sends nothing by itself for a shadow one
  const dl = run('new', guest(U({ intents: ['price_question'], topics: ['price', 'parking'] })), { licences: { price: 'auto', parking: 'blocked' }, always_handoff: [] });
  check(dl.next === 'human' && ho(dl)?.reason === 'always_handoff', 'decide: auto + blocked (the second topic) → the team');
  const da = run('new', guest(U({ intents: ['facility_question'], topics: ['parking', 'wifi'] })), { licences: { parking: 'auto', wifi: 'auto' }, always_handoff: [] });
  check(da.next !== 'human' && acts(da).includes('answer'), 'decide: auto + auto → answered');
  const ds = run('new', guest(U({ intents: ['price_question'], topics: ['laundry', 'price'] })), { licences: { price: 'auto', laundry: 'shadow' }, always_handoff: [] });
  check(ds.next !== 'human' && acts(ds).includes('answer') && !acts(ds).includes('from_price'), 'decide: laundry + price → an answer from the laundry cards (never the room list), sent as a draft (shadow)');
}

// ── never silent (H6 pass 4, Ahmed 14 Nov 2026): in every assistant-owned state a guest message always gets something —
// an answer, a question, a fixed reply, or the hand-off with its notice; never «لم أعرف الإجابة» for a greeting or thanks ──
{
  const SAYS = new Set(['answer', 'ask', 'quote', 'send_room_cards', 'send_summary', 'from_price', 'fixed', 'booking_status', 'partner_enquiry', 'chat']);
  const speaks = (dd) => dd.actions.some((a) => SAYS.has(a.type) || (a.type === 'handoff' && a.notice));
  const EVENTS = [
    ['a greeting', guest(U({ intents: ['greeting'], topics: ['greeting'] }))],
    ['thanks', guest(U({ intents: ['thanks_or_closing'], topics: ['thanks_closing'] }))],
    ['a greeting + thanks', guest(U({ intents: ['greeting', 'thanks_or_closing'] }))],
    ['a sourced question', guest(U({ intents: ['facility_question'], topics: ['parking'] }))],
    ['a question with no topic', guest(U({ intents: ['other'] }))],
    ['a failed understanding', guest(null)],
    ['media', guest(null, { kind: 'media' })],
    ['«حجز إقامة»', guest(null, { kind: 'button', button_id: 'hubq:book' })],
    ['«لدي سؤال»', guest(null, { kind: 'button', button_id: 'hubq:question' })],
    ['«التحدث مع موظف»', guest(null, { kind: 'button', button_id: 'hubq:team' })],
    ['a stay request', guest(U({ intents: ['stay_booking'], topics: ['booking_new'], check_in: '2026-12-01', check_out: '2026-12-03' }))],
    ['out of scope', guest(U({ intents: ['out_of_scope'], topics: ['out_of_scope'] }))],
    ['a complaint', guest(U({ intents: ['other'], complaint: true }))],
    ['a person asked for', guest(U({ intents: ['human_request'] }))],
  ];
  const silent = [];
  for (const st of ASSISTANT_STATES) {
    for (const skills of [H5, H8]) {
      for (const [label, ev] of EVENTS) {
        const dd = run(st, ev, { skills, first_reply: st === 'new' }, st === 'new' || st === 'inquiry' ? null : DRAFT);
        if (!speaks(dd)) silent.push(`${st}/${skills === H5 ? 'H5' : 'H8'}: ${label} → ${acts(dd).join(',') || 'nothing'}`);
      }
    }
  }
  check(silent.length === 0, `never silent in an assistant-owned state — ${silent.slice(0, 6).join(' | ')}`);
  for (const st of ASSISTANT_STATES.filter((x) => x !== 'new')) {
    const g = run(st, guest(U({ intents: ['greeting'], topics: ['greeting'] })), { first_reply: false }, st === 'inquiry' ? null : DRAFT);
    check(g.actions.length === 1 && g.actions[0].type === 'chat' && g.actions[0].mode === 'chat' && (g.actions[0].buttons === 'quick') === !['collecting', 'quoted'].includes(st),
      `${st}: a greeting mid-episode → the model reply (the quick replies outside a booking)`);
    const th = run(st, guest(U({ intents: ['thanks_or_closing'], topics: ['thanks_closing'] })), { first_reply: false }, st === 'inquiry' ? null : DRAFT);
    check(th.actions.length === 1 && th.actions[0].type === 'chat' && th.actions[0].mode === 'chat', `${st}: thanks mid-episode → the model reply`);
  }
}

// ── H6c (Ahmed, 15 Nov 2026): «مع الفريق» in two halves — «بانتظار موظف» and «مع موظف» ──
{
  const W = { human_phase: 'waiting', state_before_human: 'inquiry', first_reply: false };
  let w = run('human', guest(U({ intents: ['facility_question'], topics: ['parking'] })), W);
  check(has(w, 'T36') && w.next === 'human' && acts(w).includes('answer') && w.resume_state === 'inquiry',
    'T36: «بانتظار موظف» — a sourced question is answered in place, the conversation stays with the team');
  w = run('human', guest(U({ intents: ['greeting'], topics: ['greeting'], kind: 'small_talk' })), W);
  // 26 Dec 2026 (Ahmed): a greeting while the team has the conversation → «ما زال طلبك مع فريقنا…» (once an hour), never a fresh welcome
  check(has(w, 'T65') && w.next === 'human' && acts(w).join() === 'team_ack' && w.actions[0].kind === 'waiting', 'T65: «بانتظار موظف» — a greeting gets the still-with-the-team line, never a welcome');
  w = run('human', guest(U({ intents: ['human_request'] })), W);
  check(has(w, 'T37') && w.next === 'human' && acts(w).join() === 'handoff_add' && !w.actions.some((x) => x.type === 'handoff'),
    'T37: «بانتظار موظف» — a second thing for the team joins the SAME hand-off (handoff_add, never the fixed notice again)');
  w = run('human', guest(null, { kind: 'media' }), W);
  check(has(w, 'T37') && acts(w).join() === 'handoff_add' && w.actions[0].reason === 'media', 'T37: «بانتظار موظف» — media joins the hand-off with an acknowledgement');
  w = run('human', { type: 'answer_result', ok: false }, W);
  check(has(w, 'T37') && acts(w).join() === 'handoff_add' && w.actions[0].reason === 'no_source' && w.next === 'human', 'T37: «بانتظار موظف» — no source for a question: added to the hand-off (and «لم أعرف الإجابة»)');
  w = run('human', guest(U({ intents: ['complaint'], complaint: true })), W);
  check(has(w, 'T37') && w.actions[0].type === 'handoff_add' && w.actions[0].priority === 'high' && w.priority === 'high', 'T37: a complaint while waiting raises the priority, no second notice');
  w = run('human', guest(U({ intents: ['stay_booking'], kind: 'booking', check_in: '2026-12-01', check_out: '2026-12-03' })), W);
  check(has(w, 'T36') && w.next === 'human' && w.resume_state === 'collecting' && acts(w).includes('ask'),
    'T36: a booking asked while waiting goes on (the dates and the guests), the conversation stays with the team, its flow kept');
  w = run('human', guest(U({ intents: ['facility_question'], topics: ['parking'] })), { human_phase: null, state_before_human: 'inquiry' });
  check(w.next === 'human' && acts(w).join() === 'noop', '«مع موظف» (a staff reply, the branch minutes not passed): silent');
  w = run('human', guest(U({ intents: ['facility_question'], topics: ['parking'] })), { human_phase: 'resume', state_before_human: 'quoted' }, DRAFT);
  check(has(w, 'T38') && w.resumed === true && w.next === 'quoted' && acts(w).includes('answer'),
    'T38: after the branch\'s «عودة المساعد» minutes of staff silence the guest\'s message resumes the assistant, in the flow before');
  w = run('human', guest(U({ intents: ['human_request'] })), { human_phase: 'resume', state_before_human: 'inquiry' });
  check(has(w, 'T38') && w.resumed === true && w.next === 'human' && ho(w)?.notice === 'handoff', 'T38: a resumed turn that hands off again is a NEW hand-off (its notice, its own staff alert)');
  w = run('human', guest(U({ intents: ['facility_question'], topics: ['parking'] })), { human_phase: 'waiting', state_before_human: 'new' });
  check(w.resume_state === 'inquiry', 'a hand-off from «جديدة» continues as «استفسار»');
  // the random invariant, both halves: a waiting turn never leaves «مع الفريق» and never repeats the notice
  const pool = [U({ intents: ['facility_question'], topics: ['parking'] }), U({ intents: ['human_request'] }), U({ intents: ['complaint'], complaint: true }), U({ intents: ['greeting'], kind: 'small_talk' }),
    U({ intents: ['out_of_scope'], kind: 'out_of_scope' }), U({ intents: ['booking_cancel'] }), null];
  let bad = 0;
  for (let i = 0; i < 300; i++) {
    const u = pool[i % pool.length];
    const r = run('human', u ? guest(u) : guest(null, { kind: 'media' }), { ...W, state_before_human: ASSISTANT_STATES[i % ASSISTANT_STATES.length] }, i % 2 ? DRAFT : null);
    if (r.next !== 'human' || r.actions.some((x) => x.type === 'handoff')) bad++;
  }
  check(bad === 0, `300 waiting turns: always «مع الفريق», never a second hand-off notice (${bad} broke it)`);
}

// ── 26 Dec 2026 (Ahmed's brief): a typed answer to our own question; a package named while a stay is open ──
{
  const qf = { ...DRAFT.fields, room_type: null, breakfast: null, _bf_asked: 1 };
  const Q = { ...DRAFT, fields: qf, quote: { key: quoteKey(qf), cards: [{ room: 'twin-room', total: 610 }] } };
  const w = run('quoted', guest(U({ kind: 'booking', intents: ['stay_booking'], breakfast: 'without' })), { skills: H8, first_reply: false }, Q);
  check(has(w, 'T66') && acts(w).includes('fixed') && !acts(w).includes('handoff') && w.next === 'quoted', `T66: «بدون إفطار» typed after our own question → acknowledged with the next step (${w.transitions} ${acts(w)})`);
  const p = run('quoted', guest(U({ kind: 'booking', intents: ['package_order'], topics: ['offers'], package: 'gold' })), { skills: H8, first_reply: false }, { ...Q, fields: { ...Q.fields, breakfast: 'without' } });
  check(has(p, 'T67') && acts(p).includes('package_noted') && !acts(p).includes('handoff') && p.next !== 'human', `T67: a package named while a stay is open joins it, no hand-off (${p.transitions} ${acts(p)})`);
}

// ── 29 Dec 2026 (Ahmed — the repair session): what the guest means, before any booking rule; the whole conversations are in
// scripts/hub-review29-check.mjs ──
{
  const O = { skills: H8, first_reply: false, today: '2026-11-20', enquiry_open: true, price_first: true };
  const F = (f) => ({ flags: f });
  const base = { branch: 'airport-road', check_in: '2026-12-01', check_out: '2026-12-03', nights: 2, adults: 2 };
  const Q = { ...DRAFT, fields: base, quote: { key: quoteKey(base), cards: [{ room: 'twin-room', total: 610 }] } };
  const S = (o = {}) => U({ kind: 'booking', intents: ['stay_booking'], ...o });
  let w = run('new', guest(null, { kind: 'unsupported' }), { ...O, first_reply: true, enquiry_open: false });
  check(has(w, 'T68') && acts(w).join() === 'unopened_first' && w.next === 'inquiry', `T68: the first message cannot be opened → the approved text with the dates (${acts(w)})`);
  w = run('collecting', guest(null, { kind: 'unsupported' }), { ...O, beside_readable: true }, Q);
  check(acts(w).join() === 'noop' && w.next === 'collecting', 'T68: … beside a readable message: recorded only');
  w = run('inquiry', guest(null, { kind: 'unsupported' }), { ...O, prev_unsupported: true });
  check(w.next === 'human', 'T68: … two in a row → the team');
  w = run('collecting', guest(S({ intents: ['booking_cancel'] }), F({ drop: true })), O, { ...DRAFT, kind: 'package', fields: { package: 'silver' } });
  check(has(w, 'T69') && w.next === 'inquiry' && w.draft_close === 'abandoned', `T69: «كنسل» with no booking drops the enquiry (${w.next})`);
  w = run('collecting', guest(S({ intents: ['booking_cancel'] }), F({ drop: true })), { ...O, bookings: [{ ref: 'AR-20991231-TEST', status: 'confirmed', branch: 'airport-road', check_in: '2026-12-01', check_out: '2026-12-03' }] }, Q);
  check(!has(w, 'T69'), 'T69: … never while a booking stands on the number');
  w = run('quoted', guest(S({ breakfast: 'without' }), F({ no: true })), { ...O, prev_followup: true }, Q);
  check(has(w, 'T69') && w.next === 'quoted' && w.reason === 'not_now', 'T69: «لا» after our follow-up rests the enquiry');
  w = run('quoted', guest(S(), F({ later: true })), O, Q);
  check(has(w, 'T70') && acts(w).join() === 'fixed' && w.next === 'quoted', 'T70: later → a thank-you, nothing sent again');
  w = run('quoted', guest(S({ intents: ['price_question'], topics: ['price'], room_type: 'one-bedroom-suite', rooms_count: 2 }), F({ count: 2, bare_price: true, room_price: true })), O, Q);
  check(has(w, 'T71') && acts(w).join() === 'stay_prices,count_question' && w.next === 'collecting', `T71: «وعدد 2» → the price, one question (${acts(w)})`);
  w = run('quoted', guest(U({ kind: 'hotel_question', intents: ['price_question'], topics: ['price'] }), F({ bare_price: true })), O, Q);
  check(has(w, 'T72') && acts(w)[0] === 'price_repeat' && w.next === 'quoted', `T72: the price asked after the cards → the totals (${acts(w)})`);
  w = run('quoted', guest(U({ kind: 'hotel_question', intents: ['price_question'], topics: ['price'] }), F({ too_expensive: true })), O, Q);
  check(has(w, 'T73') && acts(w).join() === 'answer' && w.next === 'quoted', `T73: too expensive → never the next booking question (${acts(w)})`);
  w = run('inquiry', guest(U({ kind: 'hotel_question', intents: ['price_question'], topics: ['price'] }), F({ day_use: true, bare_price: true })), O);
  check(has(w, 'T74') && acts(w)[0] === 'night_only' && w.next === 'collecting' && w.draft_patch.fields._night_told === true, `T74: by the hour → by the night only, once (${acts(w)})`);
  w = run('collecting', guest(S(), F({ day_use: true })), O, { ...DRAFT, fields: { ...base, _night_told: true } });
  check(has(w, 'T75') && w.next === 'human' && w.reason === 'day_use', 'T75: … asked again → the team');
  w = run('quoted', guest(S({ branch: 'shafa-road' })), O, Q);
  check(has(w, 'T76') && w.draft_patch.fields.branch === 'shafa-road' && acts(w).includes('quote'), `T76: the other branch, the same dates quoted there (${acts(w)})`);
  w = run('quoted', guest(S({ rooms_count: 2 })), { ...O, skills: ['shared_knowledge', 'stay_services', 'room_booking'] }, Q);
  check(has(w, 'T77') && acts(w)[0] === 'stay_prices' && acts(w).includes('handoff') && w.next === 'human', `T77: several rooms → one room's price, then the hand-off (${acts(w)})`);
  w = run('collecting', guest(U({ kind: 'staff_request', intents: ['booking_change'], topics: ['booking_change'] })), O, Q);
  check(has(w, 'T78') && w.next === 'collecting' && acts(w).join() === 'ask', `T78: a change of an enquiry never booked → an edit (${w.next} ${acts(w)})`);
{
  // T79 is the engine's (what this turn would say is in front of the guest already) — its replies are run by hub-review29-check
  const eng = (await import('node:fs')).readFileSync(new URL('../supabase/functions/_shared/hub/engine.ts', import.meta.url), 'utf8');
  check(eng.includes("'T79'") && eng.includes("'again', undefined, step"), 'T79: a repeat never leaves the message without its own sentence');
  // T80, the last word (30 Dec 2026), is the engine's too — every state and kind of message is run by hub-last-word-check
  check(eng.includes("'T80'") && eng.includes('!maySilence(msgs)'), 'T80: a reply turn never ends without a reply');
}
{
  const P = guest(S({ intents: ['price_question'], topics: ['price'], dates_text: 'أيام الأسبوع' }), F({ other_days: true, bare_price: true }));
  w = run('quoted', P, O, Q);
  check(has(w, 'T81') && acts(w).includes('price_from') && !w.draft_close, `T81: the price for other days → the «يبدأ من» list with the dates question (${acts(w)})`);
}
{
  // 1 Jan 2027 (Ahmed's five fixes) — the conversations are in hub-review0101-check
  const pkg = (o = {}) => U({ kind: 'hotel_question', intents: ['package_order'], topics: ['offers'], package: 'gold', ...o });
  w = run('inquiry', guest(pkg(), F({ package_change: true, package_asks: true })), O);
  check(has(w, 'T82') && w.next === 'human' && ho(w).notice === 'no_source' && acts(w).join() === 'handoff', `T82: a change to a package → the team, no order (${acts(w)})`);
  w = run('inquiry', guest(pkg({ has_room_booking: false }), F({ package_change: true })), O);
  check(!has(w, 'T82'), 'T82: … an order that gives its details is an order');
  w = run('inquiry', guest(pkg(), F({ package_asks: true })), O);
  check(has(w, 'T83') && acts(w).join() === 'answer' && !w.draft_patch, `T83: a question with an order's intent → answered (${acts(w)})`);
  w = run('inquiry', guest(pkg(), F({ package_asks: false })), O);
  check(!has(w, 'T83') && acts(w).includes('package_ask'), `T83: … an order as before (${acts(w)})`);
  const Q2 = { ...Q, quote: { key: quoteKey(base), cards: [{ room: 'twin-room', total: 610 }, { room: 'king-room', total: 640 }] } };
  w = run('quoted', guest(U({ kind: 'hotel_question', intents: ['price_question'], topics: ['price'] }), F({ compare: ['small', 'cheap'] })), O, Q2);
  check(has(w, 'T84') && acts(w).join() === 'compare' && w.next === 'quoted', `T84: the smallest and the cheapest (${acts(w)})`);
  w = run('quoted', guest(S({ dates_read: { status: 'exact', check_in: '2026-12-10', check_out: '2026-12-11', nights: 1, candidates: [], why: null, hijri: false }, check_in: '2026-12-10', check_out: '2026-12-11' }), F({ compare: ['cheap'] })), O, Q2);
  check(!has(w, 'T84'), 'T84: … new dates are quoted, not compared');
  const MINE = { ...O, bookings: [{ ref: 'AR-20991231-TEST', status: 'confirmed', branch: 'shafa-road', check_in: '2026-12-01', check_out: '2026-12-03' }] };
  w = run('inquiry', guest(U({ kind: 'hotel_question', intents: ['price_question'], topics: ['breakfast', 'price'] })), MINE);
  check(has(w, 'T85') && acts(w).join() === 'answer' && w.actions[0].branch === 'shafa-road' && !w.actions[0].topics.includes('price'), `T85: a guest with a booking to come (${acts(w)})`);
  w = run('inquiry', guest(U({ kind: 'hotel_question', intents: ['price_question'], topics: ['price'] }), F({ bare_price: true })), MINE);
  check(has(w, 'T85') && w.actions[0].key === 'booking_found', `T85: … the bare price → that booking named (${acts(w)})`);
  w = run('inquiry', guest(U({ kind: 'hotel_question', intents: ['price_question'], topics: ['price'] }), F({ bare_price: true, new_stay: true })), MINE);
  check(!has(w, 'T85'), 'T85: … never when another stay is asked for');
  const X = { id: 'x', kind: 'extend', version: 1, fields: { _asked: 1 } };
  w = run('collecting', guest(S(), F({ today_only: true })), O, X);
  check(has(w, 'T86') && acts(w).join() === 'extend_confirm' && w.actions[0].until === '2026-11-21' && w.next === 'collecting', `T86: «اليوم فقط» → tomorrow's date in one question (${acts(w)})`);
  w = run('collecting', guest(S(), F({ only_word: true })), O, { ...X, fields: { _asked: 1, _until: '2026-11-21' } });
  check(w.next === 'human' && acts(w).join() === 'extend_handed,handoff' && ho(w).note.slots.extend_until === '2026-11-21', `T86: … «فقط» settles it (${acts(w)})`);
}
}

// ── 1 Jan 2027, night: the booking-path hotfix (the whole conversations: hub-hotfix0101-check) ──
{
  const q = { at: new Date().toISOString(), key: 'k', cards: [], chosen: { room: 'twin-room', total: 700, at: 'x' }, sums: { 1: summarySays(DRAFT.fields, 700) } };
  const press = (fields = {}, state = 'collecting') => run(state, { type: 'tap', button: 'confirm', draft_id: 'd1', version: 1 }, { skills: H8 }, { ...DRAFT, version: 5, fields: { ...DRAFT.fields, ...fields }, quote: q });
  let w = press();
  check(has(w, 'T12') && acts(w).join() === 'book' && w.actions[0].version === 5, `T12: an older summary that still says what the draft says books the current version (${acts(w)})`);
  w = press({ adults: 1 });
  check(has(w, 'T16') && acts(w).join() === 'fixed,send_summary' && w.next === 'awaiting_confirmation', `T16: … and one that does not → «هذا الملخص تغيّر» and the current summary (${acts(w)})`);
  w = run('awaiting_confirmation', { type: 'tap', button: 'no_button', draft_id: 'd1', version: 5 }, { skills: H8 }, { ...DRAFT, version: 5, quote: q });
  check(has(w, 'T87') && acts(w).join() === 'send_summary' && w.actions[0].plain === true && w.next === 'awaiting_confirmation', `T87: «ما ظهر الزر» → the summary as plain text (${acts(w)})`);
  w = run('inquiry', { ...guest(null), cv: true });
  check(has(w, 'T88') && w.next === 'inquiry' && acts(w).join() === 'fixed' && w.actions[0].key === 'cv_received', `T88: a CV → its line, no hand-off (${acts(w)})`);
  check(promisesTeam('وسيتواصل معك فريق الاستقبال هنا.') && promisesTeam('Our team will reply to you here.') && !promisesTeam('يبدأ تسجيل الدخول الساعة 2:00 ظهرًا.'), 'T89: the promise of the team is recognised (the engine hands the conversation over — hub-hotfix0101-check 5)');
  check(oldBooks > 0, `the random walks book from an older summary that still holds (${oldBooks})`);
}

// ── 2 Jan 2027: the live review of 1–2 Jan (the whole conversations: hub-review0102-check) ──
{
  const O = { skills: H8, first_reply: false, today: '2026-11-20', price_first: true, unit_branch: 'shafa-road' };
  const F = (f) => ({ flags: f });
  const Q = (o = {}) => U({ kind: 'hotel_question', intents: ['other'], ...o });
  const MINE = { ...O, bookings: [{ ref: 'AR-20991231-TEST', status: 'confirmed', branch: 'shafa-road', room: 'king-room', check_in: '2026-11-19', check_out: '2026-11-21' }] };
  let w = run('inquiry', guest(Q(), F({ extend: true, extend_span: { nights: 2 } })), MINE);
  check(has(w, 'T90') && w.next === 'human' && acts(w).join() === 'extend_quote,handoff' && w.actions[0].from === '2026-11-21' && w.actions[0].until === '2026-11-23' && ho(w).reason === 'extension', `T90: the guest's booking known → the two nights after it priced, then reception (${acts(w)} ${JSON.stringify(w.actions[0])})`);
  w = run('inquiry', guest(Q(), F({ lost: true, lost_info: { item: 'حقيبة', check_in: null, check_out: null, place: null, name: null } })), O);
  check(has(w, 'T92') && acts(w).join() === 'fixed' && w.actions[0].key === 'lost_ask' && w.next === 'inquiry', `T92: a lost item → its details (${acts(w)})`);
  w = run('inquiry', guest(Q(), F({ lost_info: { item: null, check_in: '2026-11-02', check_out: '2026-11-04', place: 'الدور الخامس', name: 'نورة سالم' } })), { ...O, lost_open: true });
  check(has(w, 'T92') && w.next === 'human' && w.actions[0].key === 'lost_thanks' && ho(w).reason === 'lost_item', `T92: … the details → the branch team (${acts(w)})`);
  w = run('inquiry', guest(Q(), F({ not_booked: true })), O);
  check(has(w, 'T93') && w.next === 'closed' && !ho(w) && w.actions[0].key === 'not_booked', `T93: «ما حجزت» → its line, closed (${acts(w)})`);
  w = run('inquiry', guest(Q(), F({ arrival_only: true })), MINE);
  check(has(w, 'T94') && acts(w).join() === 'arrival_noted' && w.next === 'inquiry', `T94: an arrival time → noted, no hand-off (${acts(w)})`);
  w = run('inquiry', guest(Q(), F({ asks_link: true })), { ...O, contract_link: true });
  check(has(w, 'T95') && w.actions[0].key === 'contract_link' && !ho(w), `T95: the contract's link (${acts(w)})`);
  w = run('inquiry', guest(Q({ intents: ['price_question'], topics: ['price'], dates_text: 'نهاية الأسبوع', dates_read: { status: 'ambiguous', check_in: null, check_out: null, nights: null, candidates: [], why: 'weekend', hijri: false } }), F({ bare_price: true })), O);
  check(has(w, 'T96') && acts(w).includes('example_night') && w.next === 'collecting' && !w.draft_patch.fields.check_in, `T96: a period with no date → one night as an example, no date kept (${acts(w)})`);
  w = run('human', guest(Q({ intents: ['price_question'], topics: ['price'] }), F({ too_expensive: true, bare_price: true })), { ...O, human_phase: 'waiting', state_before_human: 'inquiry' });
  check(has(w, 'T97') && w.next === 'human' && acts(w).join() === 'handoff_add', `T97: «السعر غالي» with the team → the note, no list (${acts(w)})`);
}

// every transition of the spec has a case above
const SPEC = (await import('node:fs')).readFileSync(new URL('../docs/guest-hub/GUEST-HUB-SPEC.md', import.meta.url), 'utf8');
const named = [...new Set([...SPEC.matchAll(/^\| (T\d+b?) \|/gm)].map((m) => m[1]))];
const SRC = (await import('node:fs')).readFileSync(new URL(import.meta.url), 'utf8');
for (const t of named) check(new RegExp(`['\`]${t}[: ]`).test(SRC), `a case for ${t}`);
check(named.length >= 37, `the spec's transitions (${named.length})`);

if (fails.length) {
  for (const f of fails) console.error(`✗ ${f}`);
  console.error(`hub-machine-check: ${fails.length} of ${n} failed`);
  process.exit(1);
}
console.log(`hub-machine-check: ${n} checks passed`);
