// Multi-room booking in the chat, same type (Ahmed, 16 Dec 2026 — DECISIONS.md 2026-12-16 «Multi-room booking in the
// assistant»), OFFLINE and fast (FAST_CHECKS): the REAL engine (engine.ts → machine.ts → booking.ts) with the model and the
// inventory stubbed — nothing stored, nothing sent, no model called.
//   P  booking.ts partySplit = internal.hub_party_split (the same cases as supabase/tests/guest_hub_multi_room.sql);
//   W  roomsText / multiName; the button «احجز المتاح» (hub:take) round-trips through parseTap; ≤ 20 characters;
//   M  machine: 2–4 rooms of one type with the switch on → the stay flow with fields.rooms; the switch off, mixed types,
//      5 rooms or more, fewer adults than rooms → as before (the team / sales);
//   E  the engine: N rooms → cards of N rooms of the types that take the party (N × capacity) with N free every night, the
//      request footer — never «تأكيد فوري»; the summary (copy.md §4.15): price per room per night × rooms × nights, the total,
//      «إرسال طلب الحجز»; the request → «وصل طلب حجزك … (غرفتان — …)»; fewer free than asked → «احجز المتاح» or the team;
//      a party no type takes → N rooms (T60) — but an extra-bed fit keeps the approved proposal; the switch off → unchanged;
//   N  the staff side: the reception email's room rows and subject, the chat-booking notify's room name «N × …»;
//   G  the migration = its generator; the copy (§4.15 «مقترح»), the switch OFF, the dashboard's labels.
//   node scripts/hub-multiroom-check.mjs
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { runItem, claimOf, freshState } from '../supabase/functions/_shared/hub/eval.ts';
import { runTurn } from '../supabase/functions/_shared/hub/engine.ts';
import { decide, maxRooms } from '../supabase/functions/_shared/hub/machine.ts';
import { partySplit, roomsText, multiName, btnId, parseTap, roomsOf } from '../supabase/functions/_shared/hub/booking.ts';
import { COPY } from '../supabase/functions/_shared/hub/copy.ts';
import { bookingNotification, longDate } from '../supabase/functions/booking-request/email.ts';
import { sarText } from '../supabase/functions/booking-request/rules.ts';
import { CONTENT, claimFor, knowledgeFor } from './hub-fixtures-lib.mjs';

let n = 0;
const fails = [];
const check = (ok, msg) => {
  n++;
  if (!ok) fails.push(msg);
};
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

// ── P — the party over the rooms (the SQL test's cases) ──
check(JSON.stringify(partySplit(5, 3, [1, 4, 9], 2)) === JSON.stringify([{ adults: 3, children: 1, ages: [4] }, { adults: 2, children: 2, ages: [1, 9] }]),
  `P1 5 adults, 3 children over 2 rooms (${JSON.stringify(partySplit(5, 3, [1, 4, 9], 2))})`);
check(JSON.stringify(partySplit(3, 0, null, 3)) === JSON.stringify([1, 1, 1].map((a) => ({ adults: a, children: 0, ages: null }))), 'P2 3 adults over 3 rooms');
check(partySplit(1, 0, null, 2) === null, 'P3 fewer adults than rooms → none');
check(JSON.stringify(partySplit(4, 2, null, 2)) === JSON.stringify([{ adults: 2, children: 1, ages: null }, { adults: 2, children: 1, ages: null }]), 'P4 children without ages: counts only');
{
  const SQL = read('supabase/tests/guest_hub_multi_room.sql');
  check(SQL.includes(`internal.hub_party_split(5, 3, '[1, 4, 9]', 2) = '[{"adults": 3, "children": 1, "ages": [4]}, {"adults": 2, "children": 2, "ages": [1, 9]}]'::jsonb`),
    'P5 the SQL test asserts the same split for its twin');
}

// ── W — words and buttons ──
check(['ar', 'en'].every((L) => [1, 2, 3, 10, 11].map((k) => roomsText(k, L)).join('|') === (L === 'ar' ? 'غرفة واحدة|غرفتان|3 غرف|10 غرف|11 غرفة' : '1 room|2 rooms|3 rooms|10 rooms|11 rooms')),
  'W1 roomsText ar / en');
check(multiName({ name_ar: 'غرفة كينج', name_en: 'King Room', rooms: 2 }, 'ar') === '2 × غرفة كينج', 'W2 multiName «2 × …» (the approved two_rooms format)');
{
  const id = btnId.take('d-1', 'king-room', 2, 3);
  const t = parseTap(id);
  check(/^[a-z0-9:_-]{1,256}$/.test(id) && t?.button === 'take' && t.room === 'king-room' && t.rooms === 2 && t.version === 3 && t.draft_id === 'd-1', `W3 hub:take round-trips (${id})`);
  check(parseTap('hub:take:d-1:king-room:0:3') === null && parseTap('hub:take:d-1:king-room:12:3') === null, 'W4 take: 1–9 rooms only');
  check([COPY.btn_take_free.ar, COPY.btn_take_free.en].every((x) => typeof x === 'string' && x.length <= 20 && !/إلغاء|إيقاف|stop|unsubscribe/i.test(x)), 'W5 «احجز المتاح» ≤ 20 characters, never an opt-out word');
  check(roomsOf({ rooms: 2 }) === 2 && roomsOf({ rooms: 1 }) === 1 && roomsOf({}) === 1 && roomsOf({ rooms: '3' }) === 3, 'W6 roomsOf');
}

// ── fixtures (as hub-booking-check: Shafa Road's types) ──
const ROOMS = [
  ['king-room', 'غرفة كينج', 'King Room', 24, 2, 0], ['balcony-room', 'غرفة بالبلكونة', 'Balcony Room', 26, 2, 1], ['jacuzzi-studio', 'استوديو بجاكوزي', 'Jacuzzi Studio', 30, 2, 0],
  ['one-bedroom-suite', 'جناح بغرفة نوم', 'One-Bedroom Suite', 45, 2, 1], ['two-bedroom-suite', 'جناح بغرفتي نوم', 'Two-Bedroom Suite', 70, 4, 1],
].map(([key, ar, en, size, cap, beds], i) => ({ branch: 'shafa-road', key, name_ar: ar, name_en: en, size_m2: size, bed_ar: 'سرير كبير', bed_en: 'King bed', capacity: cap, extra_beds_max: beds, bookable: true, sort: i + 1 }));
const COVERS = Object.fromEntries(ROOMS.map((r) => [`shafa-road/${r.key}`, `https://armadaresidence.com/images/media/shafa-road-${r.key}-0123456789.og.jpg`]));
function adapter(opts = {}) {
  const calls = [];
  return {
    calls, source: 'fixture',
    roomTypes: async (b) => (b === 'shafa-road' ? ROOMS : []),
    fromPrice: async () => 300,
    roomsFree: async (b, room) => {
      calls.push(['free', room]);
      return typeof opts.free === 'function' ? opts.free(room) : opts.free ?? 9;
    },
    quote: async (s) => {
      calls.push(['quote', s]);
      const i = ROOMS.findIndex((r) => r.key === s.room_type);
      const nights = Math.round((Date.parse(s.check_out) - Date.parse(s.check_in)) / 86400000);
      const room = (300 + i * 50) * nights;
      const meals = s.breakfast === 'with' ? 20 * s.adults * nights : 0;
      return { kind: 'quote', total: room + meals, room_total: room, meals_total: meals, base_total: null, instant: true, reason: null,
        nights: Array.from({ length: nights }, (_, k) => ({ date: `2026-12-${String(8 + k).padStart(2, '0')}`, price: 300 + i * 50 })), offer: null, promo: null };
    },
    altDates: async () => [],
    book: async (d) => {
      calls.push(['book', d]);
      return { kind: 'confirmed', ref: d.ref, total: 600, booking: { status: 'confirmed', ref: d.ref, id: 'r1' } };
    },
    bookMulti: async (d) => {
      calls.push(['bookMulti', d]);
      if (opts.bookMulti) return opts.bookMulti(d);
      return { kind: 'request', ref: d.refs[0], total: 1200, reason: 'multi_room', booking: { status: 'request', ref: d.refs[0], refs: d.refs, rooms: d.refs.length } };
    },
  };
}
const U = (o = {}) => ({ kind: 'booking', sensitive: null, ack_only: false, intents: ['stay_booking'], topics: ['booking_new'], new_topic_hint: null, branch: null, check_in: null, check_out: null,
  nights: null, dates_text: null, dates_calendar: null, room_type: null, breakfast: null, adults: null, children: null, child_ages: null, extra_beds: null, rooms_count: null,
  rooms_mixed: null, guest_name: null, booking_ref: null, language: 'ar', complaint: false, confidence: { kind: 0.95, intents: 0.95 }, ...o });
function model(script) {
  const q = [...script];
  return async (c) => {
    if (c.layer === 'understand' || c.layer === 'tag') return { ok: true, text: JSON.stringify(q.shift() ?? U()), input_tokens: 10, output_tokens: 5, latency_ms: 1 };
    if (c.layer === 'compose') return { ok: true, text: JSON.stringify({ reply: /ASK_FOR/.test(c.user) ? 'متى موعد وصولك ومغادرتك؟' : 'تفضّل.', used_card_ids: [], unanswered: [] }), input_tokens: 10, output_tokens: 5, latency_ms: 1 };
    return { ok: false, text: '', input_tokens: 0, output_tokens: 0, latency_ms: 1, error: 'other' };
  };
}
const base = claimFor({ id: 'mr', unit: 'shafa-road', language: 'ar', messages: ['x'] });
const CTX = (on = true) => ({
  unit: { ...base.unit, skills: ['shared_knowledge', 'stay_services', 'room_booking'] },
  channel: base.channel, licences: base.licences, topics: base.topics, forbidden: base.forbidden, today: '2026-11-16', fees: base.fees,
  settings: { ...base.settings, show_prices: true, instant_booking: true, multi_room: on, limits: { max_nights: 90, same_day_cutoff: '23:45' } },
});
const deps = (a, m) => ({
  model: m, knowledge: async (u, t, L, b) => knowledgeFor(u, t, L, b), offers: async () => [], adapter: a, content: CONTENT,
  longDate: (iso, L) => longDate(CONTENT, iso, L), sarText: (x, L) => sarText(x, L), covers: async () => COVERS,
});
const D = { check_in: '2026-12-08', check_out: '2026-12-10', arrival_text: '8 ديسمبر', departure_text: '10 ديسمبر', branch: 'shafa-road' };
const item = (messages, context = {}) => ({ key: 'mr', unit_key: 'shafa-road', language: 'ar', messages, context, expect: { action: 'conversation', steps: [] } });
const cardsOf = (f) => (f?.messages ?? []).filter((m) => typeof m.payload?.room_card === 'string');
const textOf = (f) => (f?.messages ?? []).map((m) => m.body).join('\n');
const trans = (f) => (f?.decision?.transitions ?? []).join(',');

// ── M — the machine's routing ──
{
  const ctx = (o = {}) => ({ unit_kind: 'branch', unit_branch: 'shafa-road', skills: ['shared_knowledge', 'stay_services', 'room_booking'], show_prices: true, window_open: true,
    failed_understandings: 0, failed_max: 2, out_of_scope: 0, out_of_scope_max: 3, group_min_rooms: 5, licences: { booking_new: 'auto', price: 'auto' }, always_handoff: ['complaint'],
    bookings: [], first_reply: false, today: '2026-11-16', multi_room: true, instant_booking: true, ...o });
  const dec = (u, c = {}) => decide({ state: 'inquiry', event: { type: 'guest', understanding: u, kind: 'text' }, draft: null, ctx: ctx(c) });
  check(maxRooms({ group_min_rooms: 5 }) === 4, 'M1 the max = hub_group_min_rooms − 1 = 4');
  const two = dec(U({ ...D, adults: 4, rooms_count: 2 }));
  check(two.draft_patch?.kind === 'stay' && two.draft_patch.fields.rooms === 2 && !two.actions.some((a) => a.type === 'handoff'), `M2 2 rooms, switch on → the stay flow with rooms 2 (${JSON.stringify(two.actions.map((a) => a.type))})`);
  const four = dec(U({ ...D, adults: 4, rooms_count: 4 }));
  check(four.draft_patch?.fields?.rooms === 4, 'M3 4 rooms → the stay flow');
  const off = dec(U({ ...D, adults: 4, rooms_count: 2 }), { multi_room: false });
  check(!(off.draft_patch?.fields?.rooms > 1), `M4 the switch off → never a multi-room draft (${JSON.stringify(off.actions.map((a) => a.type))})`);
  const five = dec(U({ ...D, adults: 10, rooms_count: 5 }));
  check(!(five.draft_patch?.fields?.rooms > 1), `M5 5 rooms is a group (sales) — not the chat (${JSON.stringify(five.actions.map((a) => a.type))})`);
  const mixed = dec(U({ ...D, adults: 4, rooms_count: 2, rooms_mixed: true }));
  check(!(mixed.draft_patch?.fields?.rooms > 1), `M6 different room types → today's path (${JSON.stringify(mixed.actions.map((a) => a.type))})`);
  const few = dec(U({ ...D, adults: 1, rooms_count: 2 }));
  check(few.actions.some((a) => a.type === 'handoff' && a.reason === 'multi_room'), `M7 fewer adults than rooms → the team (${JSON.stringify(few.actions)})`.slice(0, 300));
  const org = dec(U({ ...D, adults: 4, rooms_count: 2, organisation: 'شركة النخبة للسفر' }));
  check(!(org.draft_patch?.fields?.rooms > 1), 'M8 a company / b2b request → sales as before');
}

// ── E — the engine ──
{
  const a = adapter();
  const run = await runItem(CTX(), item(['أبغى غرفتين من 8 إلى 10 ديسمبر، 4 أشخاص', '[tap:book:1]', 'بدون إفطار', 'محمد أحمد', '[tap:confirm]']),
    deps(a, model([U({ ...D, adults: 4, rooms_count: 2 }), U({ intents: ['other'], guest_name: 'محمد أحمد' })])));
  // «بدون إفطار» is the breakfast button's title typed: routed by code (T53), no understanding
  const f = run.finishes;
  if (process.env.MRDBG) for (const x of f) console.log(x.state, trans(x), JSON.stringify(x.messages.map((m) => [m.body?.slice(0, 160), (m.payload?.buttons ?? []).map((b) => b.id)])));
  check(!run.outcome.error, `E1 the run has no error (${run.outcome.error})`);
  const c1 = cardsOf(f[0]);
  check(c1.length >= 1 && c1.length <= 3, `E2 the dates, 4 adults, 2 rooms → photo cards (${c1.length}; ${trans(f[0])})`);
  check(c1.every((x) => x.body.includes('2 × ') && x.body.includes('غرفتان من هذا النوع') && !x.body.includes('تأكيد فوري')), `E3 each card: «2 × {room}», «غرفتان من هذا النوع · … للغرفة الواحدة», never «تأكيد فوري» (${c1[0]?.body})`);
  check(a.calls.filter((c) => c[0] === 'free').length >= 1, 'E4 the rooms free on every night read (hub_rooms_free)');
  const qs = a.calls.filter((c) => c[0] === 'quote').map((c) => c[1]);
  check(qs.length > 0 && qs.every((q) => q.adults === 2), `E5 each room priced with its share of the party (2 + 2): ${JSON.stringify(qs.map((q) => q.adults))}`);
  const sum = (f[3]?.messages ?? []).find((m) => (m.payload?.buttons ?? []).some((b) => b.id.startsWith('hub:confirm:')));
  check(!!sum, `E6 the name → ONE summary (${trans(f[3])}: ${textOf(f[3]).slice(0, 200)})`);
  if (sum) {
    check(/سعر الغرفة لليلة: .+ × غرفتان × ليلتان = /.test(sum.body), `E7 the summary: the price per room per night × rooms × nights (${sum.body})`);
    check(/الغرف: 2 × /.test(sum.body) && /الإجمالي للغرف كلها: .+ شامل الضريبة/.test(sum.body) && sum.body.includes(COPY.chat_request_footer.ar), `E8 … the rooms, the total for all rooms, the request footer of §4.4 (${sum.body})`);
    check(sum.payload.buttons[0].title === COPY.btn_send_request.ar, `E9 … «إرسال طلب الحجز» (${sum.payload.buttons[0].title})`);
  }
  const res = f[4];
  check(/^وصل طلب حجزك رقم AR-\d{8}-[A-Z0-9]+ \(غرفتان — /.test(textOf(res)), `E10 «إرسال طلب الحجز» → «وصل طلب حجزك رقم … (غرفتان — …)» (${textOf(res).slice(0, 200)})`);
}
{
  // live: the summary's confirm tap → the adapter's bookMulti with N distinct refs, never the one-room book()
  const a0 = adapter();
  const run = await runItem(CTX(), item(['x', '[tap:book:1]', 'بدون إفطار', 'محمد أحمد']),
    deps(a0, model([U({ ...D, adults: 4, rooms_count: 2 }), U({ intents: ['other'], guest_name: 'محمد أحمد' })])));
  const btn = run.finishes.flatMap((x) => x.messages).flatMap((m) => m.payload?.buttons ?? []).map((b) => b.id).filter((id) => id.startsWith('hub:confirm:')).pop();
  const [, , did, ver] = String(btn).split(':');
  const fields = [...run.finishes].reverse().find((x) => x.draft?.fields)?.draft.fields;
  const quote = [...run.finishes].reverse().find((x) => x.draft?.quote)?.draft.quote;
  const c = claimOf(CTX(), item(['x']), `[button:${btn}]`, { ...freshState(), state: 'awaiting_confirmation', first_reply: false }, null, 0);
  c.turn.mode = 'live';
  c.conversation.is_test = false;
  c.draft = { id: did, kind: 'stay', version: Number(ver), fields, quote };
  const a = adapter();
  const out = await runTurn(c, deps(a, model([])));
  const bm = a.calls.filter((x) => x[0] === 'bookMulti');
  check(bm.length === 1 && bm[0][1].refs.length === 2 && new Set(bm[0][1].refs).size === 2 && bm[0][1].refs.every((r) => /^AR-\d{8}-[A-Z0-9]{4,8}$/.test(r)) && bm[0][1].id === did,
    `E11 the confirm tap (live) → bookMulti once with 2 distinct new refs (${JSON.stringify(bm.map((x) => x[1]))})`);
  check(!a.calls.some((x) => x[0] === 'book'), 'E11 … never the one-room book()');
  check(out.finish.booking?.status === 'request' && textOf(out.finish).includes(`وصل طلب حجزك رقم ${bm[0]?.[1].refs[0]} (غرفتان — `), `E11 … the result names room 1's ref and the rooms (${textOf(out.finish).slice(0, 160)})`);
}
{
  // Ahmed, 16 Dec 2026 (copy.md §4.15, approved): the rooms went between the summary and «إرسال طلب الحجز» — never without a
  // next step: some still free that take the party → the line + «احجز المتاح»; none → the line, then the team
  const a0 = adapter();
  const run = await runItem(CTX(), item(['x', '[tap:book:1]', 'بدون إفطار', 'محمد أحمد']),
    deps(a0, model([U({ ...D, adults: 4, rooms_count: 2 }), U({ intents: ['other'], guest_name: 'محمد أحمد' })])));
  const btn = run.finishes.flatMap((x) => x.messages).flatMap((m) => m.payload?.buttons ?? []).map((b) => b.id).filter((id) => id.startsWith('hub:confirm:')).pop();
  const [, , did, ver] = String(btn).split(':');
  const fields0 = [...run.finishes].reverse().find((x) => x.draft?.fields)?.draft.fields;
  const quote0 = [...run.finishes].reverse().find((x) => x.draft?.quote)?.draft.quote;
  const tapOn = async (room, bookMulti) => {
    const r = ROOMS.find((x) => x.key === room);
    const c = claimOf(CTX(), item(['x']), `[button:${btn}]`, { ...freshState(), state: 'awaiting_confirmation', first_reply: false }, null, 0);
    c.turn.mode = 'live';
    c.conversation.is_test = false;
    c.draft = { id: did, kind: 'stay', version: Number(ver), fields: { ...fields0, room_type: room },
      // (the room swapped under the summary by this test: a draft from before 1 Jan 2027, without what its summary said)
      quote: { ...quote0, sums: undefined, chosen: { ...(quote0?.chosen ?? {}), room, name_ar: r.name_ar, name_en: r.name_en } } };
    const a = adapter({ bookMulti });
    return { a, out: await runTurn(c, deps(a, model([]))) };
  };
  {
    const { out } = await tapOn('two-bedroom-suite', () => ({ kind: 'rooms_short', free: 1, rooms: 2 }));
    const t = textOf(out.finish);
    const take = (out.finish.messages ?? []).flatMap((m) => m.payload?.buttons ?? []).find((b) => b.id.startsWith('hub:take:'));
    check(t.includes('للأسف لم يعد متاحًا من جناح بغرفتي نوم في تواريخك إلا غرفة واحدة، ولم يُسجَّل أي طلب. هل تريد أن نكمل الطلب بالمتاح؟'),
      `E15 the rooms went, 1 still free (the party fits it) → the approved line with its question (${t.slice(0, 200)})`);
    check(!!take && take.title === COPY.btn_take_free.ar && new RegExp(`^hub:take:${did}:two-bedroom-suite:1:${ver}$`).test(take.id), `E16 … with «احجز المتاح» for the rooms free (${take?.id} ${take?.title})`);
    check(out.finish.state !== 'human' && !out.finish.booking && !t.includes('سبقك ضيف آخر'), `E17 … no hand-off, nothing booked, never the old sold-out line (${out.finish.state})`);
  }
  {
    const { out } = await tapOn('two-bedroom-suite', () => ({ kind: 'rooms_short', free: 0, rooms: 2 }));
    const t = textOf(out.finish);
    check(t.includes('للأسف لم يعد متاحًا من جناح بغرفتي نوم في تواريخك، ولم يُسجَّل أي طلب. سيكمل معك فريق الاستقبال هنا لترتيب حجزك.'),
      `E18 the rooms went, none left → the approved line (${t.slice(0, 200)})`);
    check(out.finish.state === 'human' && !(out.finish.messages ?? []).some((m) => (m.payload?.buttons ?? []).some((b) => b.id.startsWith('hub:take:'))) && !out.finish.booking,
      `E19 … then the team (state ${out.finish.state}), no «احجز المتاح», nothing booked`);
  }
  {
    // 1 king room free can't take 4 adults: the «none» case, never a take that fails at the summary
    const { out } = await tapOn('king-room', () => ({ kind: 'rooms_short', free: 1, rooms: 2 }));
    check(textOf(out.finish).includes('ولم يُسجَّل أي طلب. سيكمل معك فريق الاستقبال') && out.finish.state === 'human', `E20 1 free that cannot take the party → the «none» line and the team (${textOf(out.finish).slice(0, 160)})`);
  }
  {
    const en = await (async () => {
      const r = ROOMS.find((x) => x.key === 'two-bedroom-suite');
      return COPY.result_multi_short.en.includes('Would you like us to continue with what is available?') && COPY.result_multi_gone.en.includes('Our reception team will continue with you here') && !!r;
    })();
    check(en, 'E21 the English lines of both cases (text.generated.json)');
  }
}
{
  // fewer free than asked: the type with 1 free → «احجز المتاح» only if the party still fits it; none → the team
  const a = adapter({ free: (room) => (room === 'two-bedroom-suite' ? 1 : 0) });
  const run = await runItem(CTX(), item(['x']), deps(a, model([U({ ...D, adults: 4, rooms_count: 2 })])));
  const t = textOf(run.finishes[0]);
  const take = (run.finishes[0]?.messages ?? []).flatMap((m) => m.payload?.buttons ?? []).find((b) => b.id.startsWith('hub:take:'));
  check(/لا تتوفر غرفتان من جناح بغرفتي نوم في تواريخك، والمتاح منها غرفة واحدة\./.test(t) && !!take && /:two-bedroom-suite:1:/.test(take.id), `E12 1 of 2 free (the party fits it) → the line and «احجز المتاح» (${t.slice(0, 160)})`);
  check(cardsOf(run.finishes[0]).length === 0 && !a.calls.some((c) => c[0] === 'bookMulti'), 'E13 … nothing booked without the guest’s tap');
  const none = await runItem(CTX(), item(['x']), deps(adapter({ free: 0 }), model([U({ ...D, adults: 4, rooms_count: 2 })])));
  check(textOf(none.finishes[0]).includes('لا تتوفر غرفتان من نوع واحد في تواريخك') && none.finishes[0]?.state === 'human', `E14 none free → the line and the team (${textOf(none.finishes[0]).slice(0, 120)})`);
}
{
  // a party no type takes: 6 adults → 2 rooms of the 4-bed suite (T60); 5 adults fit the suite + its extra bed → the approved proposal
  const six = await runItem(CTX(), item(['x']), deps(adapter(), model([U({ ...D, adults: 6 })])));
  check(trans(six.finishes[0]).includes('T60') && cardsOf(six.finishes[0]).length > 0 && cardsOf(six.finishes[0]).every((c) => c.body.includes('2 × ')), `E15 6 adults → 2 rooms of a type that takes them (T60) (${trans(six.finishes[0])})`);
  const five = await runItem(CTX(), item(['x']), deps(adapter(), model([U({ ...D, adults: 5 })])));
  check(!trans(five.finishes[0]).includes('T60'), `E16 5 adults = the suite with its extra bed → the approved extra-bed proposal, not 2 rooms (${trans(five.finishes[0])})`);
  const offSix = await runItem(CTX(false), item(['x']), deps(adapter(), model([U({ ...D, adults: 6 })])));
  check(!trans(offSix.finishes[0]).includes('T60') && cardsOf(offSix.finishes[0]).length === 0, 'E17 the switch off → today’s path (no multi-room cards)');
  const offTwo = await runItem(CTX(false), item(['x']), deps(adapter(), model([U({ ...D, adults: 4, rooms_count: 2 })])));
  check(!cardsOf(offTwo.finishes[0]).some((c) => c.body.includes('2 × ')), 'E18 the switch off, «غرفتين» → no multi-room card');
}

// ── N — what reception receives ──
{
  // notify.ts reads Deno.env at load — its helper is checked in its source
  const NT = read('supabase/functions/booking-request/notify.ts');
  const g = /export const groupRoomName = /.test(NT) && /`\$\{n\} × \$\{name\.ar\}`/.test(NT);
  check(g && /const roomName = groupRoomName\(/.test(NT), 'N1 the chat notify names the rooms «2 × …» (notify.ts groupRoomName)');
  const EM = read('supabase/functions/booking-request/email.ts');
  check(/groupRows/.test(EM) && /groupFlag/.test(EM) && /groupSubject/.test(EM), 'N2 the reception emails carry the group rows, flag and subject');
  const UI = JSON.parse(read('content/ui.json'));
  check(UI.ar?.email?.group_subject_suffix?.includes('{n}') && UI.ar?.email?.group_flag?.includes('تُؤكَّد الغرف وتُلغى معًا') && UI.en?.email?.group_flag?.includes('together'), 'N3 ui.json: the subject suffix and the flag');
  check(typeof bookingNotification === 'function', 'N4 bookingNotification exported');
  const ADM = read('supabase/functions/booking-admin/index.ts');
  check(/loadGroup/.test(ADM) && /groupRoomName/.test(ADM), 'N5 booking-admin: the confirmation of a group names its rooms');
}

// ── G — the migration, the copy, the switch, the dashboard ──
{
  let ok = true;
  try {
    execFileSync(process.execPath, ['scripts/hub-multi-room-migration.mjs', '--check'], { stdio: 'pipe' });
  } catch {
    ok = false;
  }
  check(ok, 'G1 the migration = its generator (node scripts/hub-multi-room-migration.mjs --check)');
  let okq = true;
  try {
    execFileSync(process.execPath, ['scripts/hub-multi-room-qa-migration.mjs', '--check'], { stdio: 'pipe' });
  } catch {
    okq = false;
  }
  const QA = read('supabase/migrations/20261216300000_guest_hub_multi_room_qa.sql');
  check(okq && /and not exists \(select 1 from public\.hub_drafts d0 join public\.hub_conversations c0 on c0\.id = d0\.conversation_id\s+where d0\.id = p_draft and c0\.is_test\) then/.test(QA)
    && (QA.match(/^\s*(update|delete from)\s[^;]*;/gims) ?? []).every((u) => /\bwhere\b/i.test(u)) && !/settings set value/.test(QA) && /update public\.hub_test_items t[\s\S]*?where t\.key = f\.e ->> 'key' and t\.added_from = 'seed';/.test(QA),
    'G1b 20261216300000 = its generator: only a QA conversation (is_test) books while the switch is OFF; c120–c129 moved (WHERE); no switch changed');
  const AG = read('supabase/functions/hub-agent/index.ts');
  check(/qaMultiRoom = body\.multi_room === true;/.test(AG) && /if \(qaMultiRoom && claim\.conversation\?\.is_test === true && claim\.settings\)/.test(AG) && /qaMultiRoom = false;\n    \}/.test(AG),
    'G1c hub-agent: qa-turn `multi_room` turns the skill on for a TEST conversation only, reset after the turn');
  const MIG = read('supabase/migrations/20261216200000_guest_hub_multi_room.sql');
  check(/insert into public\.settings \(key, value\) values \('hub_multi_room', 'false'/.test(MIG), 'G2 the switch hub_multi_room seeded OFF');
  check(!/update public\.settings set value = 'true'/.test(MIG), 'G3 the migration switches nothing on');
  const ups = MIG.match(/^\s*(update|delete from)\s[^;]*;/gims) ?? [];
  check(ups.every((u) => /\bwhere\b/i.test(u)), 'G4 every UPDATE / DELETE has a WHERE');
  check(!/\+9665\d{8}/.test(MIG), 'G5 no Saudi number in the migration');
  const C = read('docs/guest-hub/copy.md');
  check(/\*\*4\.15 Multi-room booking[^\n]*Approved by Ahmed, 16 Dec 2026 in chat/.test(C) && !/\*\*4\.15 Multi-room booking[^\n]*مقترح/.test(C) && /Staff-facing lines of this section \(approved by Ahmed, 16 Dec 2026 in chat\)/.test(C), 'G6 copy.md §4.15 recorded as approved by Ahmed (16 Dec 2026 in chat), no «مقترح»');
  check(['summary_multi', 'multi_price_same', 'multi_card_line', 'result_multi_request', 'multi_rooms_short', 'multi_rooms_none', 'result_multi_short', 'result_multi_gone', 'btn_take_free']
    .every((k) => COPY[k]?.ar && COPY[k]?.en), 'G7 every §4.15 text in both languages (text.generated.json)');
  check(!/(يمكنكم|تواصلوا|احجزوا)/.test(['summary_multi', 'multi_rooms_short', 'multi_rooms_none', 'result_multi_request', 'result_multi_short', 'result_multi_gone'].map((k) => COPY[k].ar).join('\n')), 'G8 the guest is addressed in the singular');
  const HUB = read('admin/src/lib/hub.ts');
  check(/key: 'hub_multi_room', label: 'حجز أكثر من غرفة في المحادثة'/.test(HUB), 'G9 «إعدادات المساعد» lists the switch');
  const BK = read('admin/src/pages/Bookings.tsx');
  check(/data-row-rooms/.test(BK) && /data-detail-group/.test(BK) && /data-sheet-rooms/.test(BK) && /تأكيد الغرف كلها/.test(BK), 'G10 «الحجوزات»: the list, the details, the print sheet, the buttons');
  const ENG = read('supabase/functions/_shared/hub/engine.ts');
  check(/multi_room: set\.multi_room === true/.test(ENG), 'G11 the engine reads the switch from the claim’s settings');
}

if (fails.length) {
  console.error(`hub-multiroom-check: ${fails.length} of ${n} failed`);
  for (const f of fails) console.error(`  ✗ ${f}`);
  process.exit(1);
}
console.log(`✓ hub-multiroom-check: ${n}/${n} passed`);
