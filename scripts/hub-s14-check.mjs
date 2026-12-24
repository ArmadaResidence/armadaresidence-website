// Guest Hub — the fixes after the first Instagram test, S14 and the packages after their offer (Ahmed, 24 Dec 2026 —
// DECISIONS.md 2026-12-24 «Guest Hub: the first Instagram test…», «Guest Hub S14», «The celebration packages after their
// offer»), offline (FAST_CHECKS), through the real engine with stubs:
//   A. a partnership request in any dialect or in English → ONE reading: the groups' sources, never a room booking;
//   B. a group by its size (5 rooms or more even in the largest type — hub_group_min_rooms) → sales at once, at most one
//      question; a family never; a stated room count decides alone; the fields kept between a stay and a group; the extra
//      request (a tour …) in the note, the enquiry and the booking's hand-off; large counts read; never silence;
//   C. S14: a room type only the other branch has → one line, that branch's cards and prices, the booking there; both
//      directions, «السوشيال» too; back to the first branch; that branch's WhatsApp from content/contact.json;
//   D. the packages after their offer: the regular prices of «أسعار الخدمات» only, no offer wording, a package without one →
//      the team; the lab items independent of the offer's end date;
//   E. the migrations: the inbox's units worked out once, the enquiry from «السوشيال», no price inserted; the wiring.
//   node scripts/hub-s14-check.mjs
import { readFileSync } from 'node:fs';
import { runTurn } from '../supabase/functions/_shared/hub/engine.ts';
import { crossBranch, groupBySize, joinExtra } from '../supabase/functions/_shared/hub/machine.ts';
import { validateUnderstanding } from '../supabase/functions/_shared/hub/understand.ts';
import { familyWords, groupWords, partnerWords, roomFeature, twinWords } from '../supabase/functions/_shared/hub/context.ts';
import { offersFor, packagesLive, packageUnpriced, buildPayload, guardPayload } from '../supabase/functions/_shared/hub/sources/index.ts';
import { bankOffers } from '../supabase/functions/_shared/hub/eval.ts';
import { guard } from '../supabase/functions/_shared/hub/guard.ts';
import { fixed } from '../supabase/functions/_shared/hub/copy.ts';
import { longDate } from '../supabase/functions/booking-request/email.ts';
import { sarText } from '../supabase/functions/booking-request/rules.ts';
import { CONTENT, claimFor, knowledgeFor } from './hub-fixtures-lib.mjs';
import { packageKey, regularPackageOffers } from './service-packages.mjs';

let n = 0;
const fails = [];
const check = (ok, msg) => {
  n++;
  if (!ok) fails.push(msg);
};
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

// ── stubs: the room types as the dashboard has them (which branch each exists at; the numbers are the bank's) ──
const TODAY = '2026-12-24';
const T = (branch, key, ar, en, capacity, bookable = true) => ({ branch, key, name_ar: ar, name_en: en, size_m2: 40, bed_ar: 'سرير', bed_en: 'bed', capacity, extra_beds_max: 0, bookable, sort: 1 });
const both = (key, ar, en, c, a = true) => [T('airport-road', key, ar, en, c, a), T('shafa-road', key, ar, en, c)];
const ROOMS = [...both('king-room', 'غرفة بسرير كينج', 'King Room', 2), ...both('two-bedroom-suite', 'جناح بغرفتي نوم وصالة', 'Two-Bedroom Suite', 4),
  ...both('accessible-room', 'غرفة مهيأة', 'Accessible Room', 2, false), T('airport-road', 'twin-room', 'غرفة سريرين منفصلين', 'Twin Room', 2),
  T('shafa-road', 'balcony-room', 'غرفة مع بلكونة', 'Room with Balcony', 2), T('shafa-road', 'jacuzzi-studio', 'استديو بجاكوزي', 'Jacuzzi Studio', 2),
  T('shafa-road', 'two-bedroom-jacuzzi-suite', 'جناح بغرفتي نوم وجاكوزي', 'Two-Bedroom Jacuzzi Suite', 4)];
const adapter = () => ({
  source: 'fixture', roomTypes: async (b) => ROOMS.filter((r) => !b || r.branch === b), fromPrice: async () => null, fromPrices: async () => [],
  quote: async (s) => ({ kind: 'quote', total: s.branch === 'shafa-road' ? 640 : 400, base_total: null, instant: true, reason: null, nights: [], offer: null, promo: null }),
  book: async (d) => ({ kind: 'confirmed', ref: d.ref, total: 640, reason: null, booking: { status: 'confirmed', ref: d.ref, id: 'r1' } }),
});
const U = (o = {}) => ({ kind: 'hotel_question', sensitive: null, ack_only: false, intents: ['other'], topics: [], new_topic_hint: null, branch: null, check_in: null, check_out: null,
  nights: null, dates_text: null, dates_calendar: null, arrival_text: null, departure_text: null, room_type: null, breakfast: null, adults: null, children: null, child_ages: null, extra_beds: null, rooms_count: null,
  guest_name: null, booking_ref: null, language: 'ar', complaint: false, confidence: { kind: 0.95, intents: 0.95 }, ...o });
const composed = [];
const deps = (u, o = {}) => ({
  model: async (c) => {
    if (c.layer === 'understand' || c.layer === 'tag') return { ok: true, text: typeof u === 'string' ? u : JSON.stringify(u), input_tokens: 10, output_tokens: 5, latency_ms: 1 };
    if (c.layer === 'compose') {
      composed.push(JSON.stringify(c));
      return { ok: true, text: JSON.stringify({ reply: o.reply ?? 'فريق المبيعات يسعد بخدمتك.', used_card_ids: [], unanswered: [] }), input_tokens: 10, output_tokens: 5, latency_ms: 1 };
    }
    return { ok: false, text: '', input_tokens: 0, output_tokens: 0, latency_ms: 1, error: 'other' };
  },
  knowledge: async (x, t, L, b) => knowledgeFor(x, t, L, b), offers: async () => o.offers ?? [], adapter: adapter(), content: CONTENT,
  longDate: (x, L) => longDate(CONTENT, x, L), sarText: (x, L) => sarText(x, L), covers: async () => ({}),
});
function claim(text, o = {}) {
  const c = claimFor({ id: 's14', unit: o.unit ?? 'airport-road', language: o.lang ?? 'ar', messages: [text] });
  if (o.social) c.unit = { ...c.unit, key: 'social', kind: 'brand', branch: o.branch ?? null };
  c.unit = { ...c.unit, skills: ['shared_knowledge', 'stay_services', 'room_booking', 'group_request', 'hall_request'] };
  c.settings = { ...c.settings, show_prices: true, show_prices_by_branch: { 'airport-road': true, 'shafa-road': true }, instant_booking: true, limits: { max_nights: 90, same_day_cutoff: '23:45' }, group_min_rooms: 5 };
  c.today = o.today ?? TODAY;
  c.turn = { ...c.turn, mode: 'live' };
  c.conversation = { ...c.conversation, state: o.state ?? 'inquiry', first_reply: false, window_expires_at: '2099-01-01T00:00:00Z', human_phase: null, branch: o.branch ?? null };
  Object.assign(c, { bookings: [], sent: [], history: o.history ?? [], draft: o.draft ?? null, handoff: null, departure: null });
  const tap = /^\[button:(.+)\]$/.exec(text);
  if (tap) c.messages = [{ id: 'm1', kind: 'button_reply', body: 'تأكيد الحجز', payload: { button_id: tap[1] } }];
  return c;
}
const run = (text, u, o = {}) => runTurn(claim(text, o), deps(u, o));
const bodies = (r) => r.finish.messages.map((m) => m.body).join('\n');
const acts = (r) => r.finish.decision.actions;
const tr = (r) => r.finish.decision.transitions;
const cardsOf = (r) => r.finish.messages.map((m) => m.payload?.room_card).filter(Boolean);
const STAY = { kind: 'booking', intents: ['stay_booking'], topics: ['booking_new'] };
const DATES = { check_in: '2027-01-14', check_out: '2027-01-16' };
const DW = { ...DATES, arrival_text: '14 يناير', departure_text: '16 يناير', dates_text: 'من 14 إلى 16 يناير' }; // the guest's words (the engine reads the dates itself)

// ═══ A. a partnership ═══
{
  for (const x of ['عايزين نعمل شراكة مع حضراتكم', 'نبغى نعمل شراكة معاكم', 'ودنا نكون شركاء معكم', 'We would like a partnership with your hotel', 'I want to become a partner', 'Can we partner with you?']) check(partnerWords([x]), `A read as a partnership: ${x}`);
  for (const x of ['أبغى غرفة لي ولشريك حياتي', 'a room for me and my partner', 'هل الدفع مشترك؟', 'غرفة لشخصين']) check(!partnerWords([x]), `A no partnership: ${x}`);
  // the model read the Egyptian message as a group request, the English one as «other» — the same action and topics
  const eg = await run('مساء الخير، عايزين نعمل شراكة مع حضراتكم', U({ kind: 'booking', intents: ['group_request'], topics: ['groups_corporate', 'booking_new'] }), { social: true });
  const en = await run('Good evening, we would like a partnership with you', U({ intents: ['other'], topics: ['groups_corporate'], language: 'en' }), { social: true, lang: 'en', reply: 'Our sales team is glad to help.' });
  check(JSON.stringify(acts(eg)) === JSON.stringify(['answer']) && JSON.stringify(acts(eg)) === JSON.stringify(acts(en)), `A the same decision in both languages (${acts(eg)} / ${acts(en)})`);
  check(!eg.finish.draft && JSON.stringify(eg.finish.topics) === JSON.stringify(['groups_corporate']), `A no booking draft, topic groups_corporate (${eg.finish.topics})`);
  // the lab's s14-02 (24 Dec 2026): the model promised «our sales team will contact you» twice — the guard refuses it, and the
  // guest still gets the sales contacts (the approved card, word for word), never the team with no answer
  for (const [L, q, reply] of [['en', 'Good evening, we would like a partnership with you', 'Thank you! Our sales team will contact you shortly.'], ['ar', 'نبغى نعمل شراكة معاكم', 'سيتواصل معك فريق المبيعات قريبًا.']]) {
    const p = await run(q, U({ intents: ['other'], topics: ['groups_corporate'], language: L }), { social: true, lang: L, reply });
    check(p.finish.state !== 'human' && !acts(p).includes('handoff') && p.finish.guard_refusals.length > 0, `A ${L}: refused twice → no hand-off (${p.finish.state} ${acts(p)} ${JSON.stringify(p.finish.guard_refusals)})`);
    check(/sales@/.test(bodies(p)) && !/will contact|سيتواصل/.test(bodies(p)), `A ${L}: … the sales contacts themselves (${bodies(p).slice(0, 160)})`);
  }
  // the cause: on «السوشيال» the word «with» kept one groups card and dropped the sales contacts from the model's facts
  for (const q of ['Good evening, we would like to set up a partnership with your hotel', 'Hi, can we partner with you?']) {
    composed.length = 0;
    await run(q, U({ topics: ['groups_corporate'], language: 'en' }), { social: true, lang: 'en', reply: 'Our sales team is glad to help.' });
    check(composed.at(-1)?.includes('sales@') && composed.at(-1).includes('k-sales-contact'), `A the model is given the sales contacts: ${q}`);
  }
  // another question the guard refuses twice is still the team's
  const other = await run('Is the pool heated?', U({ topics: ['facilities'], language: 'en' }), { lang: 'en', reply: 'Our team will contact you shortly.' });
  check(!/sales@/.test(bodies(other)), 'A only a partnership falls back to the sales contacts');
  const stay = await run('نبغى نعمل شراكة معاكم ونحجز 8 غرف يوم 14 يناير', U({ ...STAY, intents: ['group_request'], ...DW, rooms_count: 8, adults: 16, guest_name: 'سالم أحمد' }));
  check(acts(stay).includes('partner_enquiry'), `A a partnership with rooms and dates → the sales request (${acts(stay)})`);
}

// ═══ B. a group by its size, the fields, the extra request ═══
{
  const v = validateUnderstanding(U({ adults: 60 }));
  check(v.ok && v.value.adults === 60, 'B 60 guests are read');
  const big = validateUnderstanding(U({ adults: 5000, nights: 2 }));
  check(big.ok && big.value.adults === null && big.value.nights === 2, 'B a count out of range is dropped alone, the rest of the message is read');
  check(validateUnderstanding(U({ extra_request: '  جولة سياحية\nفي الطائف ' })).value.extra_request === 'جولة سياحية في الطائف', 'B the extra request in one line');
  check(!/\d{7}/.test(String(validateUnderstanding(U({ extra_request: 'اتصلوا على 0500000000' })).value.extra_request)), 'B no long number in the extra request');
  check(!validateUnderstanding(U({ extra_request: 5 })).ok, 'B an extra request is a text');
  check(groupBySize(17, { max_capacity: 4, group_min_rooms: 5 }) && !groupBySize(16, { max_capacity: 4, group_min_rooms: 5 }) && !groupBySize(60, { max_capacity: null, group_min_rooms: 5 }), 'B the rule: more guests than four of the largest type take');
  check(joinExtra('جولة', 'باص') === 'جولة؛ باص' && joinExtra('جولة', 'جولة') === 'جولة', 'B the extra requests join once');
  check(groupWords(['عندنا قروب']) && groupWords(['a group of 60']) && !groupWords(['غرفة عائلية']) && familyWords(['مع العائلة']) && familyWords(['a family trip']), 'B group and family words');
  // the dates known from the stay draft, the guests now: sales at once, everything kept
  const draft = { id: 'd1', kind: 'stay', version: 2, fields: { branch: 'airport-road', ...DATES, extra_request: 'جولة سياحية في الطائف' } };
  const g = await run('عندنا مجموعة 60 ضيف', U({ ...STAY, adults: 60 }), { state: 'collecting', draft });
  check(acts(g).includes('partner_enquiry') && !acts(g).includes('ask'), `B 60 guests as a group → sales at once (${acts(g)} ${tr(g)})`);
  check(g.finish.partner?.fields.check_in === DATES.check_in && g.finish.partner?.fields.adults === 60 && g.finish.partner?.fields.extra_request === 'جولة سياحية في الطائف', `B the dates, the guests and the tour in the enquiry (${JSON.stringify(g.finish.partner?.fields)})`);
  check(/جولة سياحية/.test(g.finish.note ?? ''), `B the tour in the note (${g.finish.note})`);
  check(!bodies(g).includes('كم') && bodies(g).includes(CONTENT.sales_phone_display), 'B the sales confirmation with its contacts, no question');
  // on «السوشيال» with no dates: one question, then routed whatever is missing
  const s1 = await run('نبي نحجز لمجموعة 60 شخص ونحتاج جولة سياحية', U({ ...STAY, intents: ['group_request'], adults: 60, extra_request: 'جولة سياحية' }), { social: true });
  check(acts(s1).includes('ask') && s1.finish.draft?.kind === 'group' && s1.finish.draft.fields.adults === 60 && s1.finish.draft.fields.extra_request === 'جولة سياحية', `B no dates → one question, the count and the tour kept (${acts(s1)} ${JSON.stringify(s1.finish.draft?.fields)})`);
  check(/جولة سياحية/.test(s1.finish.note ?? ''), 'B … the tour already written for the team');
  const s2 = await run('لسه ما حددنا', U({ kind: 'booking', intents: ['other'] }), { social: true, state: 'collecting', draft: { id: 'd2', version: 1, ...s1.finish.draft } });
  check(acts(s2).includes('partner_enquiry') && s2.finish.partner?.fields.adults === 60, `B the second message → sales, no second question (${acts(s2)})`);
  // the count alone, the group written earlier in the conversation
  const hist = [{ author: 'guest', body: 'We are a tourism group' }, { author: 'us', body: 'How many guests?' }];
  const c1 = await run('60 guests', U({ ...STAY, intents: ['stay_booking'], adults: 60, language: 'en' }), { social: true, lang: 'en', state: 'collecting', history: hist, draft: { id: 'd3', kind: 'stay', version: 1, fields: { ...DATES } } });
  check(acts(c1).includes('partner_enquiry'), `B the count alone after «a group» → sales (${acts(c1)})`);
  // a family, a small group, a stated room count: as before
  const f = await run('احنا عائلة كبيرة 20 شخص ومجموعتنا كلها أهل', U({ ...STAY, ...DW, adults: 20 }));
  check(!acts(f).includes('partner_enquiry'), `B a family is never a group by its size (${acts(f)})`);
  const small = await run('قروب 6 أشخاص', U({ ...STAY, ...DW, adults: 6 }));
  check(!acts(small).includes('partner_enquiry'), `B a small group stays a booking (${acts(small)})`);
  const rooms = await run('مجموعة 18 شخص في 3 غرف', U({ ...STAY, intents: ['group_request'], ...DW, adults: 18, rooms_count: 3, guest_name: 'سالم أحمد' }));
  check(!acts(rooms).includes('partner_enquiry'), `B the stated rooms decide alone (${acts(rooms)})`);
  // the instant booking with an extra request → confirmed, then the team
  const DR = { id: '11111111-1111-4111-8111-111111111111', kind: 'stay', version: 3, status: 'open', fields: { branch: 'airport-road', ...DATES, adults: 2, children: 0, room_type: 'king-room', breakfast: 'without', guest_name: 'سالم أحمد', extra_request: 'جولة سياحية' },
    quote: { at: new Date().toISOString(), key: 'k', cards: [], chosen: { room: 'king-room', name_ar: 'غرفة بسرير كينج', name_en: 'King Room', total: 640, instant: true } } };
  const b = await run(`[button:hub:confirm:${DR.id}:3]`, U(), { state: 'awaiting_confirmation', draft: DR });
  check(tr(b).includes('T12') || tr(b).includes('T13'), `B the booking tap books (${tr(b)})`);
  check(acts(b).includes('handoff') && /جولة سياحية/.test(b.finish.note ?? ''), `B the booking confirmed, the tour handed to the team (${acts(b)} ${b.finish.note})`);
  // a message not understood twice whose fixed line was just sent → the team, never silence
  const silent = await run('؟؟', 'not json', { history: [{ author: 'us', body: fixed('how_help', 'ar'), at: new Date().toISOString() }] });
  check(silent.finish.messages.length > 0 || silent.finish.state === 'human', `B never silence after a misunderstood message (${silent.finish.state} ${bodies(silent)})`);
}

// ═══ C. S14 ═══
{
  check(roomFeature(['أبغى غرفة بجاكوزي']) === 'jacuzzi' && roomFeature(['a room with a balcony']) === 'balcony' && roomFeature(['غرفة بدون جاكوزي']) === null && roomFeature(['غرفة عادية']) === null, 'C the feature words');
  const line = (room, L = 'ar', at = 'shafa-road') => fixed('room_other_branch', L, { room, other_branch: at === 'shafa-road' ? (L === 'en' ? 'our Shafa Road branch' : 'فرع طريق الشفا') : (L === 'en' ? 'our Airport Road branch' : 'فرع طريق المطار') });
  // Airport Road → a jacuzzi type, everything given: the line, Shafa Road's card with its price
  const a = await run('أبغى استديو جاكوزي من 14 إلى 16 يناير لشخصين', U({ ...STAY, ...DW, adults: 2, room_type: 'jacuzzi-studio', topics: ['booking_new', 'jacuzzi_balcony'] }));
  check(bodies(a).startsWith(line('استديو بجاكوزي')) && tr(a).includes('T63') && !acts(a).includes('handoff'), `C Airport Road → the line, no hand-off (${tr(a)} ${bodies(a).slice(0, 160)})`);
  check(a.finish.draft?.fields.branch === 'shafa-road' && a.finish.draft.fields._cross_from === 'airport-road' && bodies(a).includes('640'), `C the stay at Shafa Road, its price (${JSON.stringify(a.finish.draft?.fields)} ${bodies(a)})`);
  // without dates: the line and the dates question, then the cards without the line again
  const b1 = await run('عندكم استديو جاكوزي؟ أبغى أحجزه', U({ ...STAY, room_type: 'jacuzzi-studio', topics: ['jacuzzi_balcony', 'room_types'] }));
  check(bodies(b1).startsWith(line('استديو بجاكوزي')) && acts(b1).join() === 'fixed,ask', `C no dates → the line and one question (${acts(b1)})`);
  const b2 = await run('من 14 إلى 16 يناير لشخصين', U({ ...STAY, ...DW, adults: 2 }), { state: 'collecting', draft: { id: 'd1', version: 1, ...b1.finish.draft } });
  check(!bodies(b2).includes('موجود في') && b2.finish.draft.fields.branch === 'shafa-road' && bodies(b2).includes('640'), `C the next turn: Shafa Road's cards, the line once (${bodies(b2).slice(0, 120)})`);
  // a feature with no type: every type that has it, and only those
  const c1 = await run('أبغى غرفة بجاكوزي من 14 إلى 16 يناير لشخصين', U({ ...STAY, ...DW, adults: 2 }));
  check(bodies(c1).includes('استديو بجاكوزي وجناح بغرفتي نوم وجاكوزي') && cardsOf(c1).length > 0 && cardsOf(c1).every((k) => k.includes('jacuzzi')), `C «جاكوزي» with no type → its types only (${cardsOf(c1)} ${bodies(c1).slice(0, 120)})`);
  // Shafa Road → the twin room of Airport Road
  const d = await run('أبغى غرفة بسريرين منفصلين من 14 إلى 16 يناير لشخصين', U({ ...STAY, ...DW, adults: 2, room_type: 'twin-room' }), { unit: 'shafa-road' });
  check(bodies(d).startsWith(line('غرفة سريرين منفصلين', 'ar', 'airport-road')) && d.finish.draft?.fields.branch === 'airport-road' && bodies(d).includes('400'), `C Shafa Road → Airport Road's twin room (${bodies(d).slice(0, 140)})`);
  // the lab's s14-14: the model named no type — the code reads the two separate beds
  for (const [q, L] of [["Hello, I'd like a twin room from January 14 to 16 for 2 people", 'en'], ['أبغى غرفة بسريرين منفصلين من 14 إلى 16 يناير لشخصين', 'ar']]) {
    const x = await run(q, U({ ...STAY, ...DW, adults: 2, language: L }), { unit: 'shafa-road', lang: L });
    check(bodies(x).startsWith(line(L === 'en' ? 'Twin Room' : 'غرفة سريرين منفصلين', L, 'airport-road')) && cardsOf(x).length > 0 && cardsOf(x).every((k) => k.includes('twin')) && !acts(x).includes('handoff'),
      `C ${L}: twin beds read by the code at Shafa Road → the line, then Airport Road's cards (${tr(x)} ${bodies(x).slice(0, 140)})`);
  }
  for (const x of ['غرفة بسريرين منفصلين', 'غرفة سريرين', 'غرفه توين', 'أبي سريرين مفردة', 'a twin room please', 'room with two separate beds', 'twin beds']) check(twinWords([x]), `C twin beds: ${x}`);
  for (const x of ['غرفة مع سريرين إضافيين', 'two extra beds', 'we have twins, 4 years old', 'our twin boys', 'غرفة بدون سريرين', 'not a twin room', 'غرفة بسرير كينج', 'جناح غرفتين نوم']) check(!twinWords([x]), `C not twin beds: ${x}`);
  const suite = await run('two-bedroom suite with twin beds from January 14 to 16 for 4', U({ ...STAY, ...DW, adults: 4, language: 'en' }), { unit: 'shafa-road', lang: 'en' });
  check(!tr(suite).includes('T63'), `C a suite with twin beds is not the twin room (${tr(suite)})`);
  const named = await run('غرفة كينج بسريرين منفصلين من 14 إلى 16 يناير لشخصين', U({ ...STAY, ...DW, adults: 2, room_type: 'king-room' }), { unit: 'shafa-road' });
  check(!tr(named).includes('T63'), 'C the type the model read stays');
  // «السوشيال»: a branch chosen, and English
  const s = await run('I want a jacuzzi studio from January 14 to 16 for 2', U({ ...STAY, ...DW, adults: 2, room_type: 'jacuzzi-studio', language: 'en' }), { social: true, branch: 'airport-road', lang: 'en', draft: { id: 'd1', kind: 'stay', version: 1, fields: { branch: 'airport-road' } }, state: 'collecting' });
  check(bodies(s).startsWith(line('Jacuzzi Studio', 'en')) && s.finish.conversation_branch === 'shafa-road' && !acts(s).includes('handoff'), `C «السوشيال» with a branch chosen (${tr(s)} ${bodies(s).slice(0, 140)})`);
  // a type of this branch, or of both: nothing changes
  const k = await run('أبغى غرفة كينج من 14 إلى 16 يناير لشخصين', U({ ...STAY, ...DW, adults: 2, room_type: 'king-room' }));
  check(!tr(k).includes('T63') && k.finish.draft.fields.branch === 'airport-road', `C a type both branches have stays here (${tr(k)})`);
  const h = await run('أبغى غرفة بجاكوزي من 14 إلى 16 يناير لشخصين', U({ ...STAY, ...DW, adults: 2 }), { unit: 'shafa-road' });
  check(!tr(h).includes('T63') && cardsOf(h).every((x) => x.includes('jacuzzi')), `C at Shafa Road itself: no line, its jacuzzi types (${cardsOf(h)})`);
  // back to the first branch: named, or a type it has
  const draft = { id: 'd1', kind: 'stay', version: 2, fields: { branch: 'shafa-road', _cross_from: 'airport-road', room_type: 'jacuzzi-studio', ...DATES, adults: 2 } };
  const back = await run('لا خلاص أبغى في فرع المطار', U({ ...STAY, branch: 'airport-road' }), { state: 'quoted', draft });
  check(back.finish.draft.fields.branch === 'airport-road' && back.finish.draft.fields.room_type === 'any' && !bodies(back).includes('موجود في'), `C back to the first branch when named (${JSON.stringify(back.finish.draft.fields)})`);
  const back2 = await run('طيب ورني غرفة كينج عندكم', U({ ...STAY, room_type: 'king-room' }), { state: 'quoted', draft });
  check(back2.finish.draft.fields.branch === 'airport-road' && back2.finish.draft.fields.room_type === 'king-room', 'C back for a type the first branch has');
  // that branch's number
  const w = await run('أفضل أكلم فرع الشفا مباشرة', U({ kind: 'sensitive', sensitive: 'human', intents: ['human_request'], branch: 'shafa-road' }), { state: 'quoted', draft });
  const num = CONTENT.branches.find((x) => x.slug === 'shafa-road').whatsapp;
  check(tr(w).includes('T64') && bodies(w).replace(/\s/g, '').includes(num) && !acts(w).includes('handoff'), `C the branch's WhatsApp number from content (${tr(w)})`);
  check(JSON.parse(read('content/contact.json')) && JSON.stringify(JSON.parse(read('content/contact.json'))).replace(/\s/g, '').includes(num), 'C … the number is contact.json\'s');
  const wh = await run('أبغى أكلم موظف', U({ kind: 'sensitive', sensitive: 'human', intents: ['human_request'] }), { state: 'quoted', draft });
  check(acts(wh).includes('handoff'), 'C a person asked for here is the team\'s, as before');
  // the switched-off type (H11): «نعم» read with the branch's name is the same yes
  const off = await run('ايه تمام فرع الشفا', U({ ...STAY, branch: 'shafa-road' }), { state: 'collecting', draft: { id: 'd1', kind: 'stay', version: 1, fields: { branch: 'airport-road', room_type: 'accessible-room', ...DATES, adults: 2, _offer_branch: 'shafa-road' } } });
  check(tr(off).includes('T50') && off.finish.draft.fields.branch === 'shafa-road' && !acts(off).includes('handoff'), `C the offered branch accepted by its name (${tr(off)} ${JSON.stringify(off.finish.draft?.fields)})`);
  // no rooms read → nothing is claimed
  check(crossBranch({ room_sites: undefined }, U({ room_type: 'jacuzzi-studio' }), {}, { branch: 'airport-road' }).length === 0, 'C no room data → no claim about a branch');
}

// ═══ D. the packages after their offer ═══
{
  const bank = read('tests/hub-bank/conversations-packages.jsonl').trim().split('\n').map((x) => JSON.parse(x));
  const OFFER = bank.find((x) => x.id === 'pk-01').offers;
  const run1 = bankOffers({ packages: 'running', offers: OFFER }, [], '2029-05-01');
  const ended = bankOffers({ packages: 'ended', offers: OFFER }, [{ live: { kind: 'packages', slug: 'x', packages: [] } }], '2029-05-01');
  const reg = bankOffers({ packages: 'ended', offers: OFFER, regular: { silver: 515, gold: 725 } }, [], '2029-05-01');
  check(packagesLive(run1, 'airport-road', '2029-05-01') && offersFor(run1, 'airport-road', 'ar', '2029-05-01')[0].text.includes('299'), 'D a lab item runs on any day');
  check(ended.length === 1 && !packagesLive(ended, 'airport-road', '2029-05-01') && offersFor(ended, 'airport-road', 'ar', '2029-05-01').length === 0, 'D ended with no regular price → no source at all, never the offer\'s prices');
  for (const L of ['ar', 'en']) {
    const [x, ...rest] = offersFor(reg, 'shafa-road', L, '2029-05-01');
    check(x?.regular_prices && rest.length === 0 && x.text.includes('515') && x.text.includes('725') && !/299|450|600|799|1200/.test(x.text), `D ${L}: the regular prices only (${x?.text.slice(0, 90)})`);
    check(!/عرض|خصم|بدلًا|offer|discount|instead|2026|celebrations/i.test(`${x.title}\n${x.text}`), `D ${L}: no offer wording, no end date, no empty page (${x.text.slice(-160)})`);
    check(!/البلاتينية|Platinum/.test(x.text) && x.choices.length === 2, `D ${L}: a package without a regular price is not listed`);
  }
  check(packageUnpriced(reg, 'airport-road', '2029-05-01', 'بكم الباقة البلاتينية؟') && !packageUnpriced(reg, 'airport-road', '2029-05-01', 'بكم الباقة الفضية') && packageUnpriced(ended, null, '2029-05-01', 'the gold package') && !packageUnpriced(run1, null, '2029-05-01', 'الذهبية'), 'D the package named without a regular price');
  const Q = (o = {}) => U({ intents: ['offer_question'], topics: ['offers'], ...o });
  const day = { today: '2029-05-01' };
  const plat = await run('بكم الباقة البلاتينية؟', Q({ package: 'البلاتينية' }), { ...day, offers: reg });
  check(plat.finish.state === 'human' && !/\d{3}/.test(bodies(plat)), `D a package without a regular price → the team, no price (${plat.finish.state} ${bodies(plat)})`);
  const silver = await run('بكم الباقة الفضية؟', Q({ package: 'الفضية' }), { ...day, offers: reg, reply: 'الباقة الفضية بسعر 515 ريال شامل الضريبة.' });
  check(bodies(silver).includes('515') && silver.finish.state !== 'human', `D the regular price given (${bodies(silver)})`);
  const bad = await run('بكم الباقة الفضية؟', Q({ package: 'الفضية' }), { ...day, offers: reg, reply: 'عرض الباقة الفضية بسعر 515 ريال بدلًا من 725 ريال.' });
  check(!/عرض|بدلًا/.test(bodies(bad)) && bad.finish.guard_refusals.flat().includes('offer_words'), 'D offer wording refused by the guard');
  const none = await run('عندكم باقات تزيين؟', Q({ topics: ['decoration'] }), { ...day, offers: ended });
  check(none.finish.state === 'human', 'D ended and nothing recorded → the team');
  const photos = await run('أبغى صور باقات العرسان', Q(), { ...day, offers: ended });
  check(photos.finish.state === 'human' && !bodies(photos).includes('celebrations'), 'D photos of ended packages → the team, never the empty page');
  const gp = guardPayload(buildPayload({ cards: [], faq: [] }, { offers: offersFor(run1, 'airport-road', 'ar', '2029-05-01'), cancellation: '' }));
  check(guard('عرض الباقة الفضية بسعر 299 ريال بدلًا من 450 ريال.', gp, { language: 'ar', max_chars: 600, forbidden: [] }).ok, 'D while the offer runs its own wording is allowed');
}

// ═══ D2. «المناسبات» on the website after the offer (Ahmed, 24 Dec 2026) ═══
{
  const pk = (name, price) => ({ name_ar: `باقة ${name}`, name_en: `${name} Package`, price, was_price: 999, items_ar: ['بند'], items_en: ['Item'], choice_ar: '', choice_en: '' });
  const offer = { slug: 'celebration-packages', kind: 'packages', category: 'individuals', valid_from: '2026-11-18', valid_to: '2026-12-31', packages: [pk('Silver', 299), pk('Gold', 600), pk('Platinum', 799)] };
  const row = (id, sort, price) => ({ id, offer_slug: 'celebration-packages', sort, title_ar: 'باقات', title_en: 'Packages', note_ar: 'ملاحظة', note_en: 'Note', name_ar: `باقة ${id}`, name_en: `${id} Package`, items_ar: ['بند'], items_en: ['Item'], choice_ar: '', choice_en: '', branches: ['airport-road', 'shafa-road'], price });
  const rows = [row('gold', 2, '725.00'), row('silver', 1, 515)];
  const wait = regularPackageOffers(rows, [offer], '2026-12-31');
  check(wait.length === 1 && wait[0].valid_from === '2027-01-01' && wait[0].slug === 'celebration-packages-regular' && wait[0].cover_slug === 'celebration-packages', `D2 while the offer runs: ready for the day after it, the offer's own cover (${JSON.stringify(wait.map((x) => [x.slug, x.valid_from]))})`);
  check(regularPackageOffers(rows, [{ ...offer, valid_to: null }], '2026-12-31').length === 0, 'D2 an offer with no end date: nothing waits');
  const [r, ...more] = regularPackageOffers(rows, [], '2027-01-01');
  check(r && more.length === 0 && r.packages.map((p) => p.price).join() === '515,725' && r.packages.every((p) => p.was_price === undefined), `D2 after it: the recorded packages in order at the regular prices (${JSON.stringify(r?.packages.map((p) => [p.name_en, p.price]))})`);
  check(regularPackageOffers(rows, [offer], '2027-01-01')[0]?.packages.length === 2, 'D2 the same while the ended offer is still in the list');
  check(r.valid_from === null && r.slug === 'celebration-packages', 'D2 after it: shown at once, under the offer\'s own address');
  check(r.valid_to === null && !r.short_ar && !r.whatsapp_prefill_ar && r.show_celebrations && !r.show_home && !r.show_offers && !r.show_branch && !r.show_bar, 'D2 no date, no offer text, only on «المناسبات»');
  check(regularPackageOffers([], [], '2027-01-01').length === 0 && regularPackageOffers([row('silver', 1, null)], [], '2027-01-01').length === 0, 'D2 no recorded price → not on the page');
  check(packageKey('Silver Package', 1) === 'silver' && packageKey('Packages', 3) === 'p3' && packageKey(null, 2) === 'p2', 'D2 the key = internal.package_key');
  const B = read('scripts/offers-build.mjs');
  check(B.includes('/rest/v1/service_packages?select=') && B.includes('regularPackageOffers(packages, listed, day)'), 'D2 the build reads the recorded prices');
  const O = read('src/lib/offers.ts');
  check(O.includes("[data-offer-from]") && read('src/components/OfferList.astro').includes('hidden data-offer-from={o.valid_from}') && /cron: '5 21 31 12 \*'/.test(read('.github/workflows/deploy.yml')) && /cron: '7 21 \* \* \*'/.test(read('.github/workflows/deploy.yml')), 'D2 the switch: the browser from the day after, and the scheduled builds');
  const U = JSON.parse(read('content/ui.json'));
  check(U.ar.celebrations.regular_short === 'تزيين الغرف لمناسبة تبقى في الذاكرة. ثلاث باقات في فرعي طريق المطار وطريق الشفا.' && !/2026|until/.test(U.en.celebrations.regular_short), 'D2 the sentence without the date (Ahmed, 24 Dec 2026)');
  const P = read('admin/src/pages/ServicePrices.tsx');
  check((P.match(/if \(!r\.running\) void api\.siteRebuild\('settings'\)/g) ?? []).length === 2, 'D2 a price saved after the offer (and its «تراجع») rebuilds the site');
}

// ═══ E. the migrations and the wiring ═══
{
  const M = read('supabase/migrations/20261224400000_guest_hub_social_fixes.sql');
  const list = M.slice(M.indexOf('function public.hub_inbox_list'), M.indexOf('function public.hub_inbox_badge'));
  check(list.includes("v_ok := internal.hub_visible_units('view')") && list.includes('c.unit_id = any (v_ok)') && !list.includes('can_conv('), 'E the inbox works the units out once');
  check(/not \(u\.kind = 'brand' and internal\.hub_is_reception\(\)\)/.test(M) && M.includes('internal.can_unit(u.id, p_level)'), 'E the same rule as internal.can_conv');
  check(M.includes("'branch', v_branch") && M.includes("'both');") && M.includes('طلبات إضافية: '), 'E a sales request from «السوشيال» has a branch and the extra request');
  check(!/insert into public\.service_packages[^;]*values \('/.test(M) && !/hub_set_mode|social_mode\s*=|hub_licence/.test(M), 'E no price, mode, audience or licence written');
  check([...M.matchAll(/^\s*(update|delete from) public\.[\s\S]*?;/gm)].every((x) => /\bwhere\b/i.test(x[0])), 'E every UPDATE / DELETE has a WHERE');
  for (const f of ['hub-agent', 'hub-admin']) check(/offerRows\(url\(\), serviceKey\(\)\)/.test(read(`supabase/functions/${f}/index.ts`)), `E ${f} hands the recorded regular prices beside the offers`);
  const S = read('admin/src/pages/AssistantSocial.tsx');
  check(!S.includes('(«حسابات التجربة فقط» الآن)') && S.includes('data-comment-audience'), 'E «التعليقات» shows the audience in force, never a typed one');
}

if (fails.length) {
  for (const f of fails) console.error(`✗ ${f}`);
  console.error(`hub-s14-check: ${fails.length} of ${n} failed`);
  process.exit(1);
}
console.log(`✓ hub-s14-check: ${n} checks`);
