// Guest Hub — the conversation review of 26 Dec 2026 (Ahmed's brief and its addendum — DECISIONS.md 2026-12-26 «Guest Hub: the
// conversation review of 26 Dec»), offline (FAST_CHECKS), through the real engine with stubs. Synthetic texts only.
//   2. the packages after the offer's last day: the prices of the occasion's date; the cards, the prompt and the guard never say
//      that the packages end or that a price is fixed;
//   3. a package named while a room is being booked: one shared state; an ad's first reply at most two messages;
//   4. dates: «14\1», an arrival then a departure in two messages, «12/28»;
//   5. «بدون إفطار» typed after our own question: acknowledged, then the next step;
//   6. (SQL) the automatic phone messages; the dashboard's labels;
//   7. with the team: one line at most once an hour, a greeting or a staff member's name never resumes, 30 minutes;
//   8. the Shafa Road classification; 9. Riyadh; 10. couples: king beds first; 11. the inbox language filter;
//   15. the line about a waiting summary names the button really under it («تأكيد الحجز» / «إرسال طلب الحجز»), four languages;
//   16. the guest's name is asked only once a room that can take the stay is chosen;
//   17. never «نعم، يتوفر…» about a type right before the line that says it is not available on the dates;
//   18. Instagram / Messenger: the line that points to the breakfast / meal buttons carries them again;
//   13. a weekday against the date already given; 14. «ما رديتوا علي» → an apology for the wait.
//   node scripts/hub-review26-check.mjs
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { knownDates, occasionOf, packageLabel, runTurn, twoMessages } from '../supabase/functions/_shared/hub/engine.ts';
import { syncPackage } from '../supabase/functions/_shared/hub/machine.ts';
import { branchElsewhere, coupleWords, staffNamed, staffNames, waitingWords } from '../supabase/functions/_shared/hub/context.ts';
import { monthNamed, notedDate, resolveStay } from '../supabase/functions/_shared/hub/dates.ts';
import { offersFor, packagePriceOn, packagesDay, packageUnpriced } from '../supabase/functions/_shared/hub/sources/index.ts';
import { orderCards, quoteKey, summaryButtons, summaryIsRequest, summaryPendingKey } from '../supabase/functions/_shared/hub/booking.ts';
import { packageMisstated, riyadhMisstated } from '../supabase/functions/_shared/hub/guard.ts';
import { BRANCH_ONLY } from '../supabase/functions/_shared/hub/retrieval.ts';
import { fixed } from '../supabase/functions/_shared/hub/copy.ts';
import { sendBodies } from '../supabase/functions/_shared/hub/meta.ts';
import { longDate } from '../supabase/functions/booking-request/email.ts';
import { sarText } from '../supabase/functions/booking-request/rules.ts';
import { CONTENT, claimFor, knowledgeFor } from './hub-fixtures-lib.mjs';

let n = 0;
const fails = [];
const check = (ok, msg) => {
  n++;
  if (!ok) fails.push(msg);
};
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

const TODAY = '2026-12-26';
const T = (branch, key, ar, en, bed, capacity) => ({ branch, key, name_ar: ar, name_en: en, size_m2: 40, bed_ar: bed[0], bed_en: bed[1], capacity, extra_beds_max: 0, bookable: true, sort: key === 'twin-room' ? 1 : 2 });
const KING = ['سرير كينج', 'King bed'];
const TWIN = ['سريران مفردان', 'Two single beds'];
const both = (key, ar, en, bed, c) => ['airport-road', 'shafa-road'].map((b) => T(b, key, ar, en, bed, c));
const ROOMS = [...both('twin-room', 'غرفة سريرين منفصلين', 'Twin Room', TWIN, 2), ...both('king-room', 'غرفة بسرير كينج', 'King Room', KING, 2),
  ...both('two-bedroom-suite', 'جناح بغرفتي نوم وصالة', 'Two-Bedroom Suite', ['سرير كينج + سريران مفردان', 'King bed + two single beds'], 4)];
const adapter = () => ({
  source: 'fixture', roomTypes: async (b) => ROOMS.filter((r) => !b || r.branch === b), fromPrice: async () => null, fromPrices: async () => [],
  quote: async (s) => ({ kind: 'quote', total: 400 * Math.max(1, (Date.parse(s.check_out) - Date.parse(s.check_in)) / 86400000), base_total: null, instant: true, reason: null, nights: [], offer: null, promo: null }),
  book: async (d) => ({ kind: 'confirmed', ref: d.ref, total: 400, reason: null, booking: { status: 'confirmed', ref: d.ref, id: 'r1' } }),
});
const P = (ar, en, price, was) => ({ name_ar: ar, name_en: en, price, was_price: was, items_ar: ['تزيين الغرفة'], items_en: ['Room decoration'] });
const PACKS = [P('الباقة الفضية', 'Silver Package', 299, 450), P('الباقة الذهبية', 'Gold Package', 450, 600), P('الباقة البلاتينية', 'Platinum Package', 799, 1200)];
const OFFERS = [
  { live: { slug: 'celebration-packages', category: 'individuals', kind: 'packages', branches: ['airport-road', 'shafa-road'], valid_from: null, valid_to: '2026-12-31', title_ar: 'باقات المناسبات', title_en: 'Celebration Packages',
    short_ar: 'تزيين الغرف لمناسبتك. ثلاث باقات في فرعي طريق المطار وطريق الشفا، حتى 31 ديسمبر 2026.', short_en: 'Room decoration for your occasion. Three packages at both branches, until 31 December 2026.',
    note_ar: 'الأسعار شاملة الضريبة ولا تشمل سعر الغرفة.', note_en: 'Prices include VAT and do not include the room rate.', packages: PACKS } },
  ...PACKS.map((p, i) => ({ service_package: { key: ['silver', 'gold', 'platinum'][i], ...p, price: [450, 600, 1200][i], branches: ['airport-road', 'shafa-road'], title_ar: 'باقات المناسبات', title_en: 'Celebration Packages', note_ar: 'لا تشمل سعر الغرفة.', note_en: 'The room is not included.' } })),
];
const U = (o = {}) => ({ kind: 'hotel_question', sensitive: null, ack_only: false, intents: ['other'], topics: [], new_topic_hint: null, branch: null, check_in: null, check_out: null,
  nights: null, dates_text: null, dates_calendar: null, arrival_text: null, departure_text: null, room_type: null, breakfast: null, adults: null, children: null, child_ages: null, extra_beds: null, rooms_count: null,
  guest_name: null, booking_ref: null, package: null, language: 'ar', complaint: false, frustrated: false, confidence: { kind: 0.95, intents: 0.95 }, ...o });
const composed = [];
const deps = (u, o = {}) => ({
  model: async (c) => {
    if (c.layer === 'understand' || c.layer === 'tag') return { ok: true, text: typeof u === 'string' ? u : JSON.stringify(u), input_tokens: 10, output_tokens: 5, latency_ms: 1 };
    if (c.layer === 'compose') {
      composed.push(JSON.stringify(c));
      return { ok: true, text: JSON.stringify({ reply: o.reply ?? 'لدينا ثلاث باقات لتزيين الغرف.', used_card_ids: [], unanswered: o.unanswered ?? [] }), input_tokens: 10, output_tokens: 5, latency_ms: 1 };
    }
    return { ok: false, text: '', input_tokens: 0, output_tokens: 0, latency_ms: 1, error: 'other' };
  },
  knowledge: async (x, t, L, b) => (o.nocards ? { cards: [], faq: [] } : knowledgeFor(x, t, L, b)), offers: async () => o.offers ?? OFFERS, adapter: o.adapter ?? adapter(), content: CONTENT,
  longDate: (x, L) => longDate(CONTENT, x, L), sarText: (x, L) => sarText(x, L), covers: async () => ({}),
});
function claim(text, o = {}) {
  const c = claimFor({ id: 'r26', unit: o.unit ?? 'airport-road', language: o.lang ?? 'ar', messages: [text] });
  c.unit = { ...c.unit, skills: ['shared_knowledge', 'stay_services', 'room_booking', 'group_request', 'hall_request'] };
  c.settings = { ...c.settings, show_prices: true, show_prices_by_branch: { 'airport-road': true, 'shafa-road': true }, instant_booking: true, limits: { max_nights: 90, same_day_cutoff: '23:45' }, group_min_rooms: 5, package_followup: true };
  c.today = o.today ?? TODAY;
  if (o.multi) c.settings.multi_room = true;
  if (o.brand) c.unit = { ...c.unit, kind: 'brand', branch: null };
  c.turn = { ...c.turn, mode: 'live' };
  c.conversation = { ...c.conversation, state: o.state ?? 'inquiry', first_reply: o.first ?? false, ad: o.ad ?? false, window_expires_at: '2099-01-01T00:00:00Z', human_phase: o.phase ?? null, state_before_human: o.before ?? null };
  Object.assign(c, { bookings: [], sent: [], history: o.history ?? [], draft: o.draft ?? null, handoff: o.handoff ?? null, departure: null, staff_names: o.staff_names ?? [], team_texts: o.team_texts ?? [] });
  const tap = /^\[button:(.+)\]$/.exec(text);
  if (tap) c.messages = [{ id: 'm1', kind: 'button_reply', body: 'x', payload: { button_id: tap[1] } }];
  if (o.kind) c.messages = [{ id: 'm1', kind: o.kind, body: null, payload: { type: o.kind, media_id: 'x' } }];
  return c;
}
const run = (text, u, o = {}) => runTurn(claim(text, o), deps(u, o));
const bodies = (r) => r.finish.messages.map((m) => m.body).join('\n');
const acts = (r) => r.finish.decision.actions;
const tr = (r) => r.finish.decision.transitions;
const cardsOf = (r) => r.finish.messages.map((m) => m.payload?.room_card).filter(Boolean);
const H = (...xs) => xs.map(([author, body], i) => ({ author, body, kind: 'text', at: new Date(Date.parse('2026-12-26T09:00:00Z') + i * 60000).toISOString() }));
const D = (fields, o = {}) => ({ id: '00000000-0000-4000-8000-000000000001', kind: 'stay', version: 2, fields: { branch: 'airport-road', ...fields }, quote: null, ...o });
const DATES = { check_in: '2027-01-14', check_out: '2027-01-15' };
const DW = { arrival_text: '14 يناير', departure_text: '15 يناير', dates_text: 'من 14 إلى 15 يناير' };

// ═══ 2. the packages after the offer ═══
{
  const at = (occ, L = 'ar') => offersFor(OFFERS, 'airport-road', L, TODAY, occ);
  const none = at(null)[0];
  check(none.id === 'offer:celebration-packages' && none.valid_to === null, '2 no date: the offer, no «valid until» on the packages');
  check(/299 ريال/.test(none.text) && /هذه أسعار العرض لمناسبة حتى 31 ديسمبر 2026\. الباقات نفسها مستمرة/.test(none.text) && /لمناسبة من 1 يناير 2027: الباقة الفضية 450 ريال، الباقة الذهبية 600 ريال، الباقة البلاتينية 1200 ريال، شاملة الضريبة/.test(none.text), `2 no date: both prices, each with its dates (${none.text})`);
  check(!/في فرعي طريق المطار وطريق الشفا، حتى/.test(none.text) && !/both branches, until/.test(at(null, 'en')[0].text), '2 the short text no longer says that the packages end');
  const before = at('2026-12-30');
  check(before.length === 1 && /299 ريال/.test(before[0].text) && !/الأسعار المعتادة/.test(before[0].text), '2 an occasion up to 31 Dec: the offer prices alone');
  const after = at('2027-01-14');
  check(after.length === 1 && after[0].regular_prices === true && /450 ريال شامل الضريبة/.test(after[0].text) && !/299|799/.test(after[0].text), `2 an occasion after 31 Dec: the regular prices alone (${after.map((x) => x.id)})`);
  check(offersFor(OFFERS, 'airport-road', 'ar', '2027-01-01')[0].regular_prices === true, '2 from 1 January: the regular prices by themselves');
  check(packagesDay(OFFERS, 'airport-road', TODAY, '2027-01-02') === '2027-01-02' && packagesDay(OFFERS, 'airport-road', TODAY, '2026-12-31') === TODAY, '2 the day that prices a package');
  check(packagePriceOn(OFFERS, 'airport-road', TODAY, '2027-01-14', 'الذهبية')?.price === 600 && packagePriceOn(OFFERS, 'airport-road', TODAY, '2026-12-30', 'gold')?.price === 450 && packagePriceOn(OFFERS, 'airport-road', TODAY, '2027-01-14', 'x') === null, '2 one package on a date');
  const noPlat = OFFERS.filter((x) => x.service_package?.key !== 'platinum');
  check(packageUnpriced(noPlat, 'airport-road', '2027-01-14', 'البلاتينية') && !packageUnpriced(noPlat, 'airport-road', TODAY, 'البلاتينية'), '2 a package without a regular price → the team, for a date after the offer only');
  check(monthNamed(['كم أسعار الباقات في يناير؟'], TODAY) === '2027-01-01' && monthNamed(['your packages in January?'], TODAY) === '2027-01-01' && monthNamed(['مناسبتي شهر ١'], TODAY) === '2027-01-01' && monthNamed(['في ديسمبر'], TODAY) === TODAY && monthNamed(['14 يناير'], TODAY) === null && monthNamed(['may I ask?'], TODAY) === null && monthNamed(['كم السعر'], TODAY) === null, '2 a month named alone');
  const q = U({ intents: ['offer_question'], topics: ['offers'] });
  composed.length = 0;
  const r1 = await run('كم أسعار الباقات لمناسبة يوم 14 يناير؟', { ...q, arrival_text: '14 يناير', dates_text: '14 يناير' }, {});
  check(/450 ريال/.test(composed.at(-1)) && !/299 ريال/.test(composed.at(-1)) && r1.finish.state !== 'human', '2 the model is given the regular prices only (14 January)');
  const pick = r1.finish.messages.find((m) => m.payload?.package_question);
  check(pick?.body === 'أي باقة تناسبك؟', `2 / 598d0dd8 the date already given: only which package (${pick?.body})`);
  composed.length = 0;
  await run('وكم سعر الذهبية؟', q, { history: H(['guest', 'مناسبتي يوم 14 يناير'], ['us', 'يسعدنا ذلك.']) });
  check(!/299 ريال/.test(composed.at(-1)), '2 the date written earlier in the conversation counts');
  composed.length = 0;
  await run('كم أسعار الباقات؟', q, {});
  check(/299 ريال/.test(composed.at(-1)) && /الأسعار المعتادة لمناسبة من 1 يناير 2027/.test(composed.at(-1)), '2 no date → both, with their dates');
  // the wrong sentences never leave
  for (const x of ['الباقات متاحة حتى 31 ديسمبر 2026.', 'تتوفر باقات المناسبات لدينا حتى 31 ديسمبر.', 'سعر الباقة ثابت ولا يتغير بتاريخ المناسبة.', 'تنتهي الباقات قريبًا.', 'The packages are available until 31 December 2026.', 'The package price is fixed.', "The package price doesn't change with the occasion date."]) check(packageMisstated(x), `2 refused: ${x}`);
  for (const x of ['أسعار عرض الباقات لمناسبة حتى 31 ديسمبر 2026: الفضية 299 ريال.', 'سعر الباقة الذهبية 600 ريال لمناسبة من 1 يناير 2027.', 'لدينا ثلاث باقات في فرعي طريق المطار وطريق الشفا.', 'Offer prices for an occasion up to 31 December: Silver Package SAR 299.', 'اطلب الباقة قبل موعد مناسبتك بيوم على الأقل.']) check(!packageMisstated(x), `2 passes: ${x}`);
  const bad = await run('كم أسعار الباقات؟', q, { reply: 'الباقات متاحة حتى 31 ديسمبر 2026.' });
  check(bad.finish.guard_refusals.flat().includes('package_dates') && !bodies(bad).includes('متاحة حتى'), '2 the guard refuses «متاحة حتى»');
  const pr = read('docs/guest-hub/prompts.md');
  check(!/never depends on a date/.test(pr) && /The packages themselves never end/.test(pr), '2 the compose rule rewritten');
}

// ═══ 3. a package while a room is being booked ═══
{
  const pk = (o = {}) => U({ kind: 'booking', intents: ['package_order'], topics: ['offers'], ...o });
  // 3cd67b52: the dates known, the package named now — priced on the arrival day, no «هل لديك حجز؟», the stay goes on
  const r = await run('وأبغى الباقة الذهبية مع الغرفة', pk({ package: 'الذهبية' }), { state: 'collecting', draft: D({ ...DATES }) });
  check(acts(r)[0] === 'package_noted' && r.finish.state !== 'human' && !acts(r).includes('handoff') && !acts(r).includes('package_ask'), `3 noted with the booking, the stay goes on (${acts(r)} ${r.finish.state})`);
  check(bodies(r).includes('سجّلنا الباقة الذهبية مع حجزك ليوم الخميس 14 يناير 2027') && bodies(r).includes('600 ريال'), `3 the package's price on the arrival day (${bodies(r).slice(0, 200)})`);
  check(!/هل لديك حجز|تاريخ مناسبتك/.test(bodies(r)), '3 neither the booking nor the date is asked');
  check(r.finish.draft?.kind === 'stay' && r.finish.draft.fields.package_request === 'الذهبية — 2027-01-14' && r.finish.draft.fields.check_in === DATES.check_in, `3 one shared draft (${JSON.stringify(r.finish.draft?.fields.package_request)})`);
  // the cards already sent: one line, never the cards explained again
  const first = await run('غرفة لشخصين', U({ kind: 'booking', intents: ['stay_booking'], topics: ['booking_new'], adults: 2 }), { state: 'collecting', draft: D({ ...DATES }) });
  check(cardsOf(first).length > 0, `3 — the room cards (${acts(first)})`);
  const d1 = first.finish.draft;
  const shown = { id: d1.id, kind: 'stay', version: 3, fields: d1.fields, quote: d1.quote };
  const after = await run('أضيفوا الباقة الفضية', pk({ package: 'الفضية' }), { state: 'quoted', draft: shown });
  check(acts(after)[0] === 'package_noted' && !bodies(after).includes(fixed('cards_again', 'ar')) && bodies(after).includes(fixed('book_next', 'ar')) && after.finish.state === 'quoted', `3 after the cards: noted, the next step (${bodies(after)})`);
  // the pending arrival: the package never throws the dates away
  const pend = await run('نبي الباقة البلاتينية', pk({ package: 'البلاتينية' }), { state: 'collecting', draft: D({ nights: 1, _dates_pending: { check_in: '2027-01-14', check_out: null } }) });
  check(pend.finish.draft?.kind === 'stay' && !!pend.finish.draft.fields._dates_pending && !acts(pend).includes('handoff'), `3 the arrival waiting for «نعم» is kept (${acts(pend)})`);
  const yes = await run('[button:hubd:yes]', U(), { state: 'collecting', draft: D({ nights: 1, adults: 2, _pkg: 'الذهبية', _pkg_on: true, _dates_pending: { check_in: '2027-01-14', check_out: null } }) });
  check(yes.finish.draft?.fields.check_in === '2027-01-14' && yes.finish.draft.fields.check_out === '2027-01-15', `3 «نعم» keeps the night already given (${yes.finish.draft?.fields.check_out})`);
  // a day of the stay is the occasion's; a day outside it is asked once
  const inside = await run('الباقة الذهبية يوم 15 يناير', pk({ package: 'الذهبية', arrival_text: '15 يناير', dates_text: '15 يناير' }), { state: 'collecting', draft: D({ check_in: '2027-01-14', check_out: '2027-01-17', adults: 2 }) });
  check(inside.finish.draft?.fields._pkg_date === '2027-01-15' && inside.finish.draft.fields.check_in === '2027-01-14', `3 a day inside the stay is the occasion's (${JSON.stringify(inside.finish.draft?.fields)})`);
  const outside = await run('الباقة الذهبية يوم 20 يناير', pk({ package: 'الذهبية', arrival_text: '20 يناير', dates_text: '20 يناير' }), { state: 'collecting', draft: D({ ...DATES, adults: 2 }) });
  check(bodies(outside) === `هل تاريخ مناسبتك هو يوم وصولك، ${bodies(outside).split('، ')[1]}` && /14 يناير/.test(bodies(outside)) && outside.finish.messages.length === 1, `3 a day outside the stay: one short question (${bodies(outside)})`);
  // the package order first, then the room: the date and the branch are kept, nothing asked twice
  const order = { id: 'p1', kind: 'package', version: 1, fields: { branch: 'shafa-road', package: 'الذهبية', date: '2027-01-14', _branch_src: 'guest' }, quote: null };
  const room = await run('ونحتاج غرفة ليلة واحدة لشخصين', U({ kind: 'booking', intents: ['stay_booking'], topics: ['booking_new'], nights: 1, adults: 2 }), { state: 'collecting', draft: order, unit: 'shafa-road' });
  check(room.finish.draft?.kind === 'stay' && room.finish.draft.fields.check_in === '2027-01-14' && room.finish.draft.fields.check_out === '2027-01-15' && cardsOf(room).length > 0 && room.finish.state === 'quoted', `3 the room quoted from the occasion's date (${acts(room)} ${JSON.stringify(room.finish.draft?.fields)})`);
  check(/^الذهبية — 2027-01-14$/.test(String(room.finish.draft?.fields.package_request)), '3 the package travels with the booking');
  // the same after the order reached reception
  const routed = await run('كم سعر الغرفة ليلة لشخصين؟', U({ kind: 'booking', intents: ['price_question', 'stay_booking'], topics: ['price'], nights: 1, adults: 2 }), { state: 'human', phase: 'waiting', before: 'collecting', handoff: { notice_open: true, ack_due: true },
    unit: 'shafa-road', draft: { ...order, fields: { ...order.fields, _routed: true } } });
  check(cardsOf(routed).length > 0 && routed.finish.state === 'human', `3 the hand-off of the package never blocks the room quote (${acts(routed)})`);
  // booked: reception gets the package with the booking and the guest is told which, where and when
  const chosen = { ...d1.quote, chosen: { room: 'king-room', name_ar: 'غرفة بسرير كينج', name_en: 'King Room', total: 400 } };
  const booked = await run(`[button:hub:confirm:${d1.id}:4]`, U(), { state: 'awaiting_confirmation', draft: { id: d1.id, kind: 'stay', version: 4, quote: chosen, fields: syncPackage({ ...d1.fields, room_type: 'king-room', guest_name: 'سالم أحمد', breakfast: 'without', _pkg_on: true, _pkg: 'الذهبية', _key: d1.quote?.key }) } });
  check(!acts(booked).includes('handoff') || (bodies(booked).includes('الباقة الذهبية في') && /طلب الباقة/.test(booked.finish.note ?? '')), `3 with the booking: the package handed with its date (${acts(booked)} ${bodies(booked)})`);
  // the date given before the package was named (598d0dd8)
  const tap = await run('[button:hubp:gold-]', U(), { history: H(['guest', 'عندي مناسبة يوم 14 يناير، ايش الباقات؟'], ['us', 'لدينا ثلاث باقات.']) });
  check(!/ما تاريخ|تاريخ مناسبتك/.test(bodies(tap)), `3 the occasion's date already given is not asked again (${bodies(tap)})`);
  // an ad's first reply: two messages at most
  const ad = await run('ابغى تفاصيل باقات العرسان وسعر الغرفة', U({ kind: 'booking', intents: ['offer_question', 'price_question'], topics: ['offers', 'price'] }), { ad: true, first: true, state: 'new' });
  check(ad.finish.messages.length <= 2 && ad.finish.messages.length > 0, `3 an ad's first reply: at most two messages (${ad.finish.messages.length}: ${acts(ad)})`);
  const adStay = await run('ابغى الباقة الذهبية مع غرفة من 14 إلى 15 يناير لشخصين', pk({ package: 'الذهبية', ...DW, adults: 2 }), { ad: true, first: true, state: 'new' });
  check(adStay.finish.messages.length <= 2 && cardsOf(adStay).length === 1, `3 … with the dates: the first card and «غرف أخرى» (${adStay.finish.messages.length} ${JSON.stringify(adStay.finish.messages.at(-1)?.payload?.buttons)})`);
  check(adStay.finish.messages.at(-1).payload.buttons.some((b) => b.id.startsWith('hub:more:')), '3 … the other rooms one tap away');
  const three = twoMessages([{ seq: 1, kind: 'text', body: 'a', payload: {} }, { seq: 2, kind: 'interactive', body: 'dates', payload: { buttons: [] } }, { seq: 3, kind: 'interactive', body: 'pick', payload: { package_question: true } }], () => []);
  check(three.length === 2 && three[1].body === 'pick', '3 the package question is the one kept');
}

// ═══ 4 and 13. the dates ═══
{
  const s = (dates_text, prev = null, today = TODAY) => resolveStay({ arrival_text: dates_text, departure_text: null, dates_text, nights: null }, today, prev);
  check(s('14\\1').check_in === '2027-01-14' && s('١٤\\١').check_in === '2027-01-14' && s('14/1').check_in === '2027-01-14', '4 «14\\1» = «14/1»');
  const md = s('١٢/٢٨');
  check(md.status === 'confirm' && md.check_in === '2026-12-28' && md.candidates.join() === '2026-12-28', `4 «١٢/٢٨» = 28 December, confirmed (${JSON.stringify(md)})`);
  check(notedDate(['الوصول يوم 14 يناير'], TODAY) === '2027-01-14' && notedDate(['بكرة'], TODAY) === null && notedDate(['يوم الخميس'], TODAY) === null, '4 a day written earlier');
  const stay = (o) => U({ kind: 'booking', intents: ['stay_booking'], topics: ['booking_new'], ...o });
  const dep = await run('المغادرة 15يناير', stay({ departure_text: '15يناير', dates_text: 'المغادرة 15يناير' }), { state: 'collecting', history: H(['guest', 'الوصول يوم 14 يناير']) });
  check(dep.finish.draft?.fields.check_in === '2027-01-14' && dep.finish.draft.fields.check_out === '2027-01-15', `4 the arrival then the departure in two messages: one stay (${JSON.stringify(dep.finish.draft?.fields)})`);
  const conf = await run('غرفة لشخصين يوم ١٢/٢٨', stay({ arrival_text: '١٢/٢٨', dates_text: '١٢/٢٨', adults: 2 }), {});
  check(/28 ديسمبر/.test(bodies(conf)) && !/يناير/.test(bodies(conf)) && acts(conf).includes('dates_question'), `4 … the question about 28 December alone (${bodies(conf)})`);
  // 13: 14 January 2027 is a Thursday — «الخميس» confirms it, «الجمعة» is the day after it; without a date the next Thursday
  const k = { ...D(DATES).fields };
  check(resolveStay({ arrival_text: 'الخميس', departure_text: null, dates_text: 'الخميس', nights: null }, TODAY, { check_in: k.check_in, check_out: null }).check_in === '2027-01-14', '13 a weekday that agrees with the date given is that date');
  check(resolveStay({ arrival_text: 'الخميس', departure_text: null, dates_text: 'الخميس', nights: null }, TODAY, null).check_in === '2026-12-31', '13 no date given: the next occurrence');
  const wk = await run('ايوه يوم الخميس', stay({ arrival_text: 'الخميس', dates_text: 'يوم الخميس' }), { state: 'collecting', history: H(['guest', 'مناسبتنا يوم 14 يناير'], ['us', 'يسعدنا ذلك.']) });
  const f = wk.finish.draft?.fields ?? {};
  check((f.check_in ?? f._dates_pending?.check_in) === '2027-01-14', `13 «يوم الخميس» after «14 يناير» (${JSON.stringify(f)})`);
  const coming = await run('لا خلها الخميس الجاي', stay({ arrival_text: 'الخميس الجاي', dates_text: 'الخميس الجاي' }), { state: 'collecting', history: H(['guest', 'مناسبتنا يوم 14 يناير'], ['us', 'يسعدنا ذلك.']) });
  const g = coming.finish.draft?.fields ?? {};
  check((g.check_in ?? g._dates_pending?.check_in) !== '2027-01-14', '13 «الخميس الجاي» is still the coming one');
  check(knownDates({ today: TODAY, draft: null, history: [] }) === null && knownDates({ today: TODAY, draft: { kind: 'package', fields: { date: '2027-01-14', _nights: 2 } }, history: [] })._noted === '2027-01-14', '4 the dates on the table');
  check(knownDates({ today: TODAY, draft: { kind: 'stay', fields: { _dates_reset: true } }, history: H(['guest', '14 يناير']) })._heard === null, '4 «تواريخ أخرى» puts the earlier day aside');
  check(occasionOf({ today: TODAY, draft: { kind: 'stay', fields: { check_in: '2027-01-14' } }, history: [] }, null, []) === '2027-01-14', '2 the occasion defaults to the arrival');
}

// ═══ 5. «بدون إفطار» typed ═══
{
  const first = await run('غرفة لشخصين', U({ kind: 'booking', intents: ['stay_booking'], topics: ['booking_new'], adults: 2 }), { state: 'collecting', draft: D({ ...DATES }) });
  const d1 = first.finish.draft;
  const draft = { id: d1.id, kind: 'stay', version: 3, fields: d1.fields, quote: d1.quote };
  for (const [text, L] of [['بدون إفطار', 'ar'], ['Without breakfast', 'en'], ['بدون فطور', 'ar']]) {
    const r = await run(text, U({ kind: 'booking', intents: ['stay_booking'], topics: ['breakfast'], breakfast: 'without', language: L }), { state: 'quoted', draft, lang: L });
    check(r.finish.messages.length === 1 && bodies(r) === fixed('bf_without_ok', L) && r.finish.draft?.fields.breakfast === 'without', `5 «${text}» → acknowledged, the next step (${bodies(r)})`);
  }
  const plans = await run('بدون وجبات', U({ kind: 'booking', intents: ['stay_booking'], breakfast: 'without' }), { state: 'quoted', draft: { ...draft, fields: { ...draft.fields, _plans: [{ c: 'bed_and_breakfast', ar: 'شامل الإفطار', en: 'Breakfast' }] } } });
  check(/بدون (?:وجبات|إفطار)/.test(bodies(plans)) && !bodies(plans).includes(fixed('cards_again', 'ar')), `5 «بدون وجبات» with the plans (${bodies(plans)})`);
}

// ═══ 7 and 14. with the team ═══
{
  const waiting = { state: 'human', phase: 'waiting', before: 'inquiry', handoff: { notice_open: true, waiting_line_due: false, ack_due: true } };
  const STILL = fixed('still_waiting', 'ar');
  const ADDED = fixed('handoff_added', 'ar');
  const greet = U({ intents: ['greeting'], topics: ['greeting'], kind: 'small_talk' });
  const g = await run('السلام عليكم', greet, waiting);
  check(bodies(g).endsWith(STILL) && !acts(g).includes('chat') && g.finish.state === 'human' && g.finish.realert === true, `7 a greeting → the still-with-the-team line, the staff alerted (${bodies(g)})`);
  const g2 = await run('السلام عليكم', greet, { ...waiting, handoff: { ...waiting.handoff, ack_due: false } });
  // 30 Dec 2026 (Ahmed): a line again when nothing else would go — never silence; the staff alerted again once an hour as before
  check(g2.finish.messages.length === 1 && bodies(g2).endsWith(STILL) && g2.finish.realert !== true, `7 … within the hour: the line, the staff not alerted again (${bodies(g2)})`);
  const person = await run('أبغى أكلم الفريق', U({ intents: ['human_request'] }), waiting);
  check(bodies(person) === STILL, `7 a second «أبغى الفريق» (${bodies(person)})`);
  // (2 Jan 2027: more nights have their own flow, priced — S5; the further request here is another one)
  const ext = await run('نبغى نمدد ليلتين واكتبوا لنا الإجمالي', U({ kind: 'staff_request', intents: ['booking_change'], topics: ['booking_change'] }), waiting);
  check(bodies(ext) === fixed('extend_details', 'ar') && ext.finish.state !== 'inquiry', `7 more nights asked while waiting → what the price needs (${bodies(ext)})`);
  const add = await run('نبغى سرير أطفال في الغرفة واكتبوا لنا الإجمالي', U({ kind: 'staff_request', intents: ['booking_change'], topics: ['booking_change'] }), waiting);
  check(bodies(add) === ADDED && add.finish.handoff_add === true && add.finish.realert === true, `7 a new request → «أضفنا ذلك…» (${bodies(add)} ${acts(add)})`);
  const photo = await run('x', U(), { ...waiting, kind: 'image' });
  check(bodies(photo) === ADDED, `7 a photo added to the request (598d0dd8) (${bodies(photo)})`);
  const un = await run('x', U(), { ...waiting, kind: 'unsupported' });
  check(bodies(un) === ADDED || bodies(un) === STILL, `7 a message type we cannot open: the team has it (${bodies(un)})`);
  const social = fixed('still_waiting', 'ar', {}, true);
  check(social !== STILL && /فريقنا/.test(social), '7 «السوشيال» has its own line');
  // a staff member by name, after 30 minutes of staff silence: the team's still
  const named = { ...waiting, phase: 'resume', handoff: { notice_open: false, waiting_line_due: false, ack_due: true }, staff_names: ['أحمد محمد'] };
  const n1 = await run('is it Ahmed?', U({ language: 'en', kind: 'unclear' }), { ...named, lang: 'en' });
  check(bodies(n1) === fixed('still_waiting', 'en') && n1.finish.state === 'human' && n1.finish.resumed === false, `7 «is it Ahmed?» is the team's (${bodies(n1)} ${n1.finish.resumed})`);
  const n2 = await run('يا أحمد كم المتبقي علي؟', U({ intents: ['price_question'], topics: ['price'] }), named);
  check(n2.finish.state === 'human' && n2.finish.resumed === false && bodies(n2) === STILL, `7 a request to a staff member by name is never taken over (${acts(n2)})`);
  const n3 = await run('السلام عليكم', greet, named);
  check(n3.finish.resumed === false && bodies(n3).endsWith(STILL), '7 a greeting never takes it back');
  const back = await run('هل يوجد موقف سيارات؟', U({ intents: ['facility_question'], topics: ['parking'] }), { ...named, first: true, reply: 'الموقف مجاني للنزلاء.' });
  check(back.finish.resumed === true && acts(back)[0] === 'answer' && bodies(back) === 'الموقف مجاني للنزلاء.', `7 a new question after 30 minutes: answered, no fresh greeting (${bodies(back)})`);
  check(staffNames(['أحمد محمد'], ['مرحبًا معك خالد من الاستقبال']).join() === 'ahmed,khaled' && staffNamed(['Hi Khalid'], ['khaled']) && !staffNamed(['اسمي أحمد'], ['ahmed']) && !staffNamed(['كم سعر الغرفة'], ['ahmed']), '7 the names');
  // 14
  for (const x of ['ما رديتوا علي', 'لسه أنتظر', 'ما زلت أنتظر ردكم', 'وينكم', 'محد رد علي', "You didn't reply, I am still waiting", 'nobody answered me', 'still waiting for your reply', 'no response yet', 'saya masih menunggu', 'belum dibalas']) check(waitingWords([x]), `14 read: ${x}`);
  for (const x of ['still waiting for the towels', 'هل يوجد رد فعل؟', 'انتظر التاكسي عند الباب', 'I will wait for you at the entrance', 'متى الرد على طلبات التوظيف؟', 'كم سعر الغرفة']) check(!waitingWords([x]), `14 not a wait for an answer: ${x}`);
  const w = await run('ما رديتوا علي ولسه أنتظر', U({ kind: 'sensitive', intents: ['complaint'], frustrated: true }), waiting);
  check(bodies(w) === `نعتذر عن الانتظار. ${STILL}` && !bodies(w).includes('سوء الفهم') && !acts(w).includes('ask'), `14 the wait's apology and the line, nothing asked again (${bodies(w)} ${acts(w)})`);
  const wen = await run("You didn't reply, I am still waiting", U({ kind: 'unclear', intents: ['other'], frustrated: true, language: 'en' }), { ...waiting, lang: 'en' });
  check(bodies(wen) === `${fixed('wait_apology', 'en')} ${fixed('still_waiting', 'en')}`, `14 English (${bodies(wen)})`);
  const w2 = await run('ما رديتوا علي', U({ kind: 'sensitive', intents: ['complaint'], frustrated: true }), { state: 'inquiry' });
  check(bodies(w2).startsWith('نعتذر عن الانتظار.') && w2.finish.state === 'human' && !bodies(w2).includes('سوء الفهم'), `14 while the assistant holds the chat: the apology and the team (${bodies(w2)})`);
}

// ═══ 8 – 10 ═══
{
  check(BRANCH_ONLY.includes('k-shafa-classification'), '8 the classification card only for its branch');
  // the social unit: «عندكم فرع في الرياض؟» is answered from the one card, no «في أي فرع تقصد؟»; a package's price for a day is no stay
  for (const x of ['عندكم فرع في الرياض؟', 'هل لديكم فروع في جدة', 'Do you have a branch in Riyadh?']) check(branchElsewhere([x]), `9 a branch elsewhere: ${x}`);
  for (const x of ['كم يبعد فرع الشفا عن مكة؟', 'أنا من الرياض وأبغى غرفة', 'وين فرع طريق المطار؟', 'How far is the branch from Makkah?', 'أبغى جدتي معي في الفرع']) check(!branchElsewhere([x]), `9 no branch elsewhere: ${x}`);
  {
    const taif = { id: 'c-taif', key: 'k-branches-taif-only', unit_keys: ['airport-road', 'shafa-road'], branch: 'airport-road', title: 'فروعنا حاليًا في الطائف', text: 'فروعنا حاليًا في الطائف: طريق المطار وطريق الشفا.' };
    const other = { id: 'c-x', key: 'k-airport-overview', unit_keys: ['airport-road'], branch: 'airport-road', title: 'x', text: 'x' };
    const c = claim('عندكم فرع في الرياض؟');
    c.unit = { ...c.unit, key: 'social', kind: 'brand', branch: null };
    const d = deps(U({ intents: ['location_question'], topics: ['location_directions'] }), { reply: 'فروعنا حاليًا في الطائف: طريق المطار وطريق الشفا.' });
    const r = await runTurn(c, { ...d, knowledge: async () => ({ cards: [other, taif], faq: [] }) });
    check(r.finish.messages.length === 1 && r.finish.messages[0].body.includes('في الطائف') && !r.finish.branch_pending, `9 the social unit answers where the properties are (${r.finish.messages.map((m) => m.body)})`);
    const p = await runTurn(claim('كم أسعار باقات المناسبات لمناسبة يوم 5 يناير؟'), deps(U({ intents: ['offer_question', 'price_question'], topics: ['offers'], arrival_text: '5 يناير' }), { reply: 'أسعار الباقات لمناسبة يوم الثلاثاء 5 يناير 2027: الفضية 450 ريال.' }));
    check(p.finish.state === 'inquiry' && p.finish.messages.length <= 2 && p.finish.messages[0].body.includes('5 يناير 2027') && !p.finish.guard?.length, `2 the packages' price for a day: answered with that day, no nights asked, no stay opened (${p.finish.state} ${JSON.stringify(p.finish.guard)} ${p.finish.messages.map((m) => m.body)})`);
  }
  for (const x of ['لا يوجد لدينا فرع في الرياض.', 'ليس لدينا فرع في الرياض حاليًا.', 'سنفتتح فرعًا في الرياض قريبًا.', 'We have no branch in Riyadh.', "We don't have a property in Riyadh yet.", 'A Riyadh branch is coming soon.']) check(riyadhMisstated(x), `9 refused: ${x}`);
  for (const x of ['فروعنا حاليًا في الطائف: طريق المطار وطريق الشفا.', 'Our properties are currently in Taif: Airport Road and Shafa Road.', 'المسافة من الرياض إلى الطائف بالسيارة طويلة.']) check(!riyadhMisstated(x), `9 passes: ${x}`);
  const c = (room, bed, sort, o = {}) => ({ room, name_ar: room, name_en: room, bed_ar: bed[0], bed_en: bed[1], fits: true, instant: true, sort, capacity: 2, total: 1, ...o });
  const list = [c('twin-room', TWIN, 1), c('two-bedroom-suite', ['سرير كينج + سريران مفردان', 'King bed + two single beds'], 2), c('king-room', KING, 3)];
  check(orderCards(list, null, true).map((x) => x.room).join() === 'king-room,two-bedroom-suite,twin-room' && orderCards(list, null).map((x) => x.room).join() === 'twin-room,two-bedroom-suite,king-room', '10 a couple: king beds first; nobody else changes');
  for (const x of ['نحن عرسان جدد', 'شهر عسل', 'ذكرى زواجنا', 'it is our honeymoon', 'our anniversary', 'bulan madu']) check(coupleWords([x]), `10 a couple: ${x}`);
  for (const x of ['غرفة لي ولأخي', 'a couple of nights', 'رحلة عمل']) check(!coupleWords([x]), `10 not a couple: ${x}`);
  const r = await run('غرفة لنا أنا وزوجتي، ذكرى زواجنا', U({ kind: 'booking', intents: ['stay_booking'], topics: ['booking_new'], adults: 2 }), { state: 'collecting', draft: D({ ...DATES }) });
  check(cardsOf(r)[0] === 'king-room' && r.finish.draft?.fields._couple === true, `10 the cards (${cardsOf(r)})`);
  const later = await run('لشخصين', U({ kind: 'booking', intents: ['stay_booking'], topics: ['booking_new'], adults: 2 }), { state: 'collecting', draft: D({ ...DATES }), history: H(['guest', 'نبغى نحتفل بشهر العسل'], ['us', 'مبارك لكما.']) });
  check(cardsOf(later)[0] === 'king-room', `10 named earlier in the conversation (${cardsOf(later)})`);
}

// ═══ 15. the button named = the button shown ═══
{
  const card = (o = {}) => ({ room: 'king-room', name_ar: 'غرفة بسرير كينج', name_en: 'King Room', size_m2: 40, bed_ar: 'سرير كينج', bed_en: 'King bed', capacity: 2, extra_beds: 0, total: 400, base_total: null, instant: true, reason: null, offer: null, promo_code: null, fits: true, sort: 1, ...o });
  check(!summaryIsRequest(card()) && !summaryIsRequest(card({ pending_beds: 1 })) && summaryIsRequest(card({ rooms: 2, instant: false })) && summaryIsRequest(card({ instant: false })), '15 one rule: several rooms or a stay not confirmed instantly = a request; an extra bed asked = an instant booking with a note');
  const F = { branch: 'airport-road', ...DATES, adults: 2, breakfast: 'without', room_type: 'king-room', guest_name: 'سالم أحمد' };
  const FIRST = { ar: ['تأكيد الحجز', 'إرسال طلب الحجز'], en: ['Confirm booking', 'Send booking request'], ms: ['Sahkan tempahan', 'Hantar permintaan'], id: ['Konfirmasi pemesanan', 'Kirim permintaan'] };
  for (const L of ['ar', 'en', 'ms', 'id']) {
    for (const c of [card(), card({ pending_beds: 1 }), card({ rooms: 2, instant: false, reason: 'multi_room' }), card({ instant: false, reason: 'stay_too_long' })]) {
      const shown = summaryButtons('d1', 2, L, summaryIsRequest(c))[0].title;
      const line = fixed(summaryPendingKey(c), L);
      const other = FIRST[L].find((x) => x !== shown);
      check(FIRST[L].includes(shown) && line.includes(shown) && !line.includes(other), `15 ${L}: the line names «${shown}» (${line})`);
    }
  }
  check(fixed('summary_pending_instant', 'ar') === 'ملخص حجزك أعلاه جاهز. اضغط زر «تأكيد الحجز» تحته ليتأكد حجزك.' && fixed('summary_pending_instant', 'en') === 'Your booking summary above is ready. Tap “Confirm booking” under it to confirm your booking.', '15 Ahmed\'s wording');
  // through the engine: the summary really sent, then the guest writes again
  for (const [name, fields, multi] of [['one room', F, false], ['an extra bed asked', { ...F, extra_beds: 1 }, false], ['two rooms', { ...F, adults: 4, rooms: 2 }, true]]) {
    for (const lang of ['ar', 'en']) {
      const ad = { ...adapter(), roomsFree: async () => 3 };
      const o = { lang, adapter: ad, multi: true };
      const s1 = await run(lang === 'ar' ? 'تمام' : 'ok', U({ kind: 'booking', intents: ['stay_booking'], language: lang }), { ...o, state: 'quoted', draft: D(fields) });
      const sum = s1.finish.messages.find((m) => m.payload?.summary);
      check(!!sum, `15 ${name} ${lang}: the summary goes (${tr(s1)} ${bodies(s1).slice(0, 120)})`);
      if (!sum) continue;
      const btn = sum.payload.buttons[0].title;
      check(btn === FIRST[lang][multi ? 1 : 0], `15 ${name} ${lang}: the button under the summary «${btn}»`);
      const dr = { id: D(fields).id, kind: 'stay', version: sum.payload.summary, fields: { ...fields, ...(s1.finish.draft?.fields ?? {}) }, quote: s1.finish.quote ?? s1.finish.draft?.quote ?? null };
      const s2 = await run(lang === 'ar' ? 'طيب أبي أتمم الحجز' : 'I want to complete the booking', U({ kind: 'booking', intents: ['stay_booking'], language: lang }), { ...o, state: 'awaiting_confirmation', draft: dr });
      const line = fixed(multi ? 'summary_pending' : 'summary_pending_instant', lang);
      check(bodies(s2).includes(line) && line.includes(btn), `15 ${name} ${lang}: the next line names that button (${tr(s2)} ${bodies(s2).slice(0, 160)})`);
      check(!s2.finish.messages.some((m) => m.payload?.buttons), `15 ${name} ${lang}: WhatsApp keeps the summary's buttons — none sent again`);
      if (!multi && name === 'one room') {
        const s3 = await run('طيب أبي أتمم الحجز', U({ kind: 'booking', intents: ['stay_booking'] }), { ...o, lang: 'ar', state: 'awaiting_confirmation', draft: { ...dr, fields: { ...dr.fields, phone: '+966500000000' } }, brand: true });
        const m3 = s3.finish.messages.find((m) => m.payload?.buttons);
        check(!!m3 && m3.body === fixed('summary_pending_instant', 'ar') && m3.payload.buttons[0].title === 'تأكيد الحجز' && m3.payload.buttons[0].id.endsWith(`:${sum.payload.summary}`), `15 Instagram / Messenger: the line carries the summary's own buttons (${JSON.stringify(m3?.payload ?? bodies(s3))})`);
      }
    }
  }
}

// ═══ 16. the name only once a room is chosen ═══
{
  const NAME = /الاسم|اسمك|باسم|name/;
  const sold = (keys, all = false) => ({ ...adapter(), altDates: async () => [],
    quote: async (s) => (all || keys.includes(s.room_type) ? { kind: 'quote', total: 400, base_total: null, instant: false, reason: 'sold_out', nights: [], offer: null, promo: null } : adapter().quote(s)) });
  const off = (keys) => ({ ...adapter(), roomTypes: async (b) => ROOMS.filter((r) => !b || r.branch === b).map((r) => (keys.includes(`${r.branch}/${r.key}`) ? { ...r, bookable: false } : r)) });
  const W = U({ kind: 'booking', intents: ['stay_booking'], breakfast: 'without' });
  const S = { ...DATES, adults: 2 };
  const reply = 'ما الاسم الكامل للحجز؟';
  // the named type sold out, the breakfast answered: the rooms that are free, never the name
  const a = await run('بدون إفطار', W, { state: 'quoted', draft: D({ ...S, room_type: 'two-bedroom-suite' }), adapter: sold(['two-bedroom-suite']), reply });
  check(cardsOf(a).length > 0 && !cardsOf(a).includes('two-bedroom-suite') && !NAME.test(bodies(a).replace(/أو اكتب اسمها/g, '')), `16 the named type is sold out → the free rooms, no name asked (${tr(a)} ${bodies(a).slice(-160)})`);
  check(a.finish.draft.fields.room_type === 'any' && a.finish.state === 'quoted', '16 … and it is no longer the chosen room');
  const a2 = await run('بدون إفطار', W, { state: 'quoted', draft: { ...D({}), version: 3, fields: a.finish.draft.fields, quote: a.finish.quote ?? a.finish.draft.quote ?? null }, adapter: sold(['two-bedroom-suite']), reply });
  check(!NAME.test(bodies(a2).replace(/أو اكتب اسمها/g, '')) && /اضغط زر الحجز/.test(bodies(a2)), `16 «بدون إفطار» again → the next step, no name (${tr(a2)} ${bodies(a2)})`);
  // the type switched off here (T50), then «بدون إفطار»
  const NM = off(['airport-road/two-bedroom-suite']);
  const b = await run('أبغى الجناح بغرفتين نوم', U({ kind: 'booking', intents: ['stay_booking'], room_type: 'two-bedroom-suite' }), { state: 'quoted', draft: D({ ...S }), adapter: NM, reply });
  check(tr(b).includes('T50') && bodies(b).includes('طريق الشفا') && !NAME.test(bodies(b)), `16 a type switched off here: the other branch offered (${tr(b)})`);
  const bf = b.finish.draft.fields;
  check(bf.room_type === 'any' && bf._offer_branch === 'shafa-road' && bf._offer_room === 'two-bedroom-suite', '16 … the type kept for «نعم» only');
  const b2 = await run('بدون إفطار', W, { state: 'collecting', draft: { ...D({}), version: 3, fields: bf }, adapter: NM, reply, history: H(['guest', 'أبغى الجناح بغرفتين نوم'], ['us', bodies(b)]) });
  check(cardsOf(b2).length > 0 && !cardsOf(b2).includes('two-bedroom-suite') && !NAME.test(bodies(b2).replace(/أو اكتب اسمها/g, '')), `16 «بدون إفطار» after it → the rooms available here, no name (${tr(b2)} ${bodies(b2).slice(-160)})`);
  check(!b2.finish.draft.fields._offer_branch && !b2.finish.draft.fields._offer_room, '16 … the old offer is closed («نعم» later answers the question of that moment)');
  const b3 = await run('نعم', U({ kind: 'booking', intents: ['stay_booking'] }), { state: 'collecting', draft: { ...D({}), version: 3, fields: bf }, adapter: NM, reply });
  check(b3.finish.draft.fields.branch === 'shafa-road' && b3.finish.draft.fields.room_type === 'two-bedroom-suite' && cardsOf(b3).includes('two-bedroom-suite'), `16 «نعم» → that type at the other branch (${tr(b3)} ${JSON.stringify(b3.finish.draft.fields)})`);
  // a draft of before this fix (the switched-off type still its room), the line just said: the rooms here, never silence
  const b4 = await run('بدون إفطار', W, { state: 'collecting', draft: D({ ...S, room_type: 'two-bedroom-suite', _offer_branch: 'shafa-road' }), adapter: NM, reply, history: H(['guest', 'أبغى الجناح بغرفتين نوم'], ['us', bodies(b)]) });
  check(cardsOf(b4).length > 0 && !NAME.test(bodies(b4).replace(/أو اكتب اسمها/g, '')), `16 … also for a draft that began before (${tr(b4)} ${bodies(b4).slice(0, 120)})`);
  // nothing free on these dates: the line about the dates, never the name after it
  const c = await run('بدون إفطار', W, { state: 'quoted', draft: D({ ...S, room_type: 'king-room' }), adapter: sold([], true), reply });
  check(c.finish.messages.length > 0 && !NAME.test(bodies(c)), `16 no room at all on these dates → no name (${tr(c)} ${bodies(c)})`);
  // Instagram / Messenger: the mobile number the same way (the name given)
  const g = await run('بدون إفطار', W, { state: 'quoted', brand: true, draft: D({ ...S, room_type: 'two-bedroom-suite', guest_name: 'سالم أحمد' }), adapter: sold(['two-bedroom-suite']), reply });
  check(cardsOf(g).length > 0 && !bodies(g).includes(fixed('ask_phone', 'ar')), `16 Instagram / Messenger: no mobile number before a room (${tr(g)})`);
  // a room that is free, named by the guest: the name is the next question, as before
  const d = await run('أبغى غرفة كينج بدون إفطار', U({ kind: 'booking', intents: ['stay_booking'], room_type: 'king-room', breakfast: 'without' }), { state: 'quoted', draft: D({ ...S }), reply });
  check(NAME.test(bodies(d)) && cardsOf(d).join() === 'king-room', `16 the room named and free → its card and the name (${tr(d)} ${bodies(d).slice(-80)})`);
}

// ═══ 17. no «نعم، يتوفر…» before «لا يتوفر … في هذه التواريخ» ═══
{
  const YES = 'نعم، يتوفر في الفرع هذا النوع من الغرف.';
  const PARK = 'المواقف متوفرة مجانًا لضيوفنا.';
  const S = { ...DATES, adults: 2 };
  const quoteOf = (reason) => ({ kind: 'quote', total: 400, base_total: null, instant: false, reason, nights: [], offer: null, promo: null });
  const closed = (keys, reason = 'closed') => ({ ...adapter(), altDates: async () => [], quote: async (s) => (keys.includes(s.room_type) ? quoteOf(reason) : adapter().quote(s)) });
  const ALL = ['king-room', 'twin-room', 'two-bedroom-suite'];
  const ask = (topics, o = {}) => U({ kind: 'booking', intents: ['stay_booking', 'facility_question'], topics, room_type: 'king-room', ...o });
  const go = async (text, u, o) => {
    composed.length = 0;
    const x = await run(text, u, { state: 'inquiry', draft: D({ ...S }), reply: YES, ...o });
    return { x, all: bodies(x), calls: composed.length };
  };
  for (const reason of ['closed', 'sold_out']) {
    const { x, all, calls } = await go('عندكم الغرفة الكينج؟ أبغاها للتواريخ نفسها', ask(['accessible', 'room_types']), { adapter: closed(['king-room'], reason) });
    check(calls === 0 && !all.includes('نعم') && all.includes('لا يتوفر غرفة بسرير كينج في هذه التواريخ') && cardsOf(x).length > 0 && !cardsOf(x).includes('king-room') && x.finish.state === 'quoted', `17 ${reason}: only the line about the dates, then the free rooms (${calls} ${all.slice(0, 200)})`);
  }
  const free = await go('عندكم الغرفة الكينج؟ أبغاها للتواريخ نفسها', ask(['accessible']), {});
  check(free.calls === 1 && free.all.includes(YES) && cardsOf(free.x)[0] === 'king-room', `17 the type is free: the answer stays (${free.calls} ${free.all.slice(0, 160)})`);
  const mixed = await go('عندكم الغرفة الكينج؟ وفيه مواقف؟', ask(['accessible', 'parking']), { adapter: closed(['king-room']), reply: PARK });
  check(mixed.calls === 1 && mixed.all.includes(PARK) && mixed.all.indexOf(PARK) < mixed.all.indexOf('لا يتوفر غرفة بسرير كينج'), `17 the other question keeps its answer (${mixed.all.slice(0, 200)})`);
  const none = await go('عندكم الغرفة الكينج؟', ask(['availability', 'jacuzzi_balcony']), { adapter: closed(ALL, 'sold_out') });
  check(none.calls === 0 && !none.all.includes('نعم') && /لا تتوفر غرفة/.test(none.all), `17 nothing free at all: only the line about the dates (${none.all.slice(0, 160)})`);
  const OFF = { ...adapter(), roomTypes: async (b) => ROOMS.filter((r) => !b || r.branch === b).map((r) => (r.branch === 'airport-road' && r.key === 'king-room' ? { ...r, bookable: false } : r)) };
  const off = await go('عندكم الغرفة الكينج؟', ask(['accessible']), { adapter: OFF });
  check(off.calls === 0 && !off.all.includes('نعم') && tr(off.x).includes('T50') && off.all.includes('طريق الشفا'), `17 switched off here: only the line with the other branch (${tr(off.x)} ${off.all.slice(0, 160)})`);
  const offer = await go('عندكم الغرفة الكينج؟ وفيه عروض؟', ask(['accessible'], { intents: ['stay_booking', 'offer_question'] }), { adapter: closed(['king-room']), reply: 'لدينا ثلاث باقات لتزيين الغرف.' });
  check(offer.calls === 1 && offer.all.includes('ثلاث باقات'), `17 a question about offers is still answered (${offer.all.slice(0, 160)})`);
  const en = await go('Do you have the king room? For the same dates', ask(['accessible'], { language: 'en' }), { lang: 'en', adapter: closed(['king-room']), reply: 'Yes, we have this room type.' });
  check(en.calls === 0 && !/Yes, we have/.test(en.all) && cardsOf(en.x).length > 0, `17 English the same (${en.all.slice(0, 160)})`);
  const two = await go('عندكم غرفتين كينج؟', ask(['accessible'], { rooms_count: 2, adults: 4 }), { multi: true, adapter: { ...adapter(), roomsFree: async (b, k) => (k === 'king-room' ? 0 : 3) } });
  check(two.calls === 0 && !two.all.includes('نعم'), `17 several rooms, none of that type free (${two.all.slice(0, 160)})`);
}

// ═══ 18. Instagram / Messenger: the options go again with the line that points to them ═══
{
  const plan = (code, name_ar, name_en, meals, per_night) => ({ code, name_ar, name_en, meals, ok: true, per_night, total: per_night });
  const PL = [plan('bed_and_breakfast', 'شامل الإفطار', 'Breakfast included', ['breakfast'], 50), plan('half_board', 'نصف إقامة', 'Half board', ['breakfast', 'dinner'], 170), plan('full_board', 'إقامة كاملة', 'Full board', ['breakfast', 'lunch', 'dinner'], 280)];
  const fees = { legacy: undefined, plans: async () => PL, none: async () => [] };
  const word = U({ kind: 'booking', intents: ['stay_booking'] });
  // Ahmed, 1 Jan 2027: where the buttons stand right under the line it says so («أدناه»); on WhatsApp they are in the message before
  const before = { ar: fixed('ask_again_breakfast', 'ar'), en: fixed('ask_again_breakfast', 'en') };
  const under = { ar: fixed('ask_again_buttons', 'ar'), en: fixed('ask_again_buttons', 'en') };
  check(under.ar === 'اختر من فضلك أحد الأزرار أدناه، أو اكتب اسم الخيار كما يظهر على الزر.', '18 the line over its buttons, word for word (Ahmed, 1 Jan 2027)');
  for (const [name, mealPlans] of Object.entries(fees)) {
    for (const lang of name === 'legacy' ? ['ar', 'en'] : ['ar']) {
      for (const brand of [true, false]) {
        const o = { lang, brand, adapter: { ...adapter(), ...(mealPlans ? { mealPlans } : {}) } };
        const w = { ...word, language: lang };
        const line = brand && name !== 'none' ? under : before;
        const s1 = await run(lang === 'ar' ? 'أبي غرفة كينج' : 'the king room', { ...w, room_type: 'king-room' }, { ...o, state: 'quoted', draft: D({ ...DATES, adults: 2 }) });
        const d1 = { ...D({}), version: 3, fields: { ...s1.finish.draft.fields, _last_ask: 'breakfast' }, quote: s1.finish.quote ?? s1.finish.draft.quote };
        const s2 = await run(lang === 'ar' ? 'مع فتور' : 'hmm', w, { ...o, state: 'collecting', draft: d1 });
        const m = s2.finish.messages.find((x) => x.body === line[lang]);
        const where = `18 ${name} ${lang} ${brand ? 'Instagram / Messenger' : 'WhatsApp'}`;
        if (name === 'none') {
          check(!m?.payload?.buttons, `${where}: no plan at all → no buttons`);
          continue;
        }
        check(!!m, `${where}: the line goes (${tr(s2)} ${bodies(s2).slice(0, 160)})`);
        const ids = (m?.payload?.buttons ?? []).map((b) => b.id);
        const want = !brand ? '' : name === 'legacy' ? 'hubb:with,hubb:without' : 'hubm:bed_and_breakfast,hubm:half_board,hubm:full_board,hubm:none';
        check(ids.join() === want, `${where}: ${brand ? 'the same options under it' : 'nothing sent again — the buttons of the message stay'} (${ids})`);
        if (!brand) continue;
        // the options are quick replies of that very message, and a tap on one is taken
        const sent = sendBodies('1000000001', { body: m.body, buttons: m.payload.buttons });
        check(sent.length === 1 && sent[0].message.quick_replies?.length === ids.length && sent[0].message.quick_replies.every((q, i) => q.payload === ids[i] && q.title), `${where}: as quick replies`);
        const s3 = await run(`[button:${ids.at(-1)}]`, w, { ...o, state: 'collecting', draft: { ...d1, fields: { ...d1.fields, ...(s2.finish.draft?.fields ?? {}) } } });
        check(s3.finish.draft?.fields.breakfast === 'without' && !bodies(s3).includes(line[lang]), `${where}: a tap on the last option goes on without meals (${tr(s3)} ${JSON.stringify(s3.finish.draft?.fields ?? {}).slice(0, 160)})`);
      }
    }
  }
}

// ═══ the migration, the dashboard ═══
{
  const file = readdirSync(new URL('../supabase/migrations/', import.meta.url)).find((x) => /^20261226\d+_guest_hub_review26\.sql$/.test(x));
  const sql = file ? read(`supabase/migrations/${file}`) : '';
  check(!!sql, 'M the migration exists');
  check(/create or replace function internal\.hub_branch_only_cards\(\)[\s\S]*?k-shafa-classification/.test(sql), '8 the SQL list = retrieval.ts');
  check(!/least\(internal\.hub_resume_minutes\(u\.branch_slug\), 15\)/.test(sql) && /'ack_due'/.test(sql) && /interval '1 hour'/.test(sql) && /'staff_names'/.test(sql), '7 30 minutes, the hourly line, the staff names');
  check(/sign\\?\.nazeel|nazeel/.test(sql) && /phone_auto/.test(sql), '6 the automatic phone messages');
  check(!/\+?966\d{8}|05\d{8}/.test(sql), 'M no phone in the migration');
  for (const m of sql.matchAll(/^\s*(update|delete from)\s+public\.[\s\S]*?;/gim)) check(/\bwhere\b/i.test(m[0]), `M a WHERE on every UPDATE / DELETE: ${m[0].slice(0, 80)}`);
  const inbox = read('admin/src/pages/Inbox.tsx') + read('admin/src/lib/inbox.ts');
  check(/value: 'ms'/.test(inbox) && /value: 'id'/.test(inbox) && /ماليزي|الماليزية|الملايو/.test(inbox), '11 Malay and Indonesian in the language filter');
  check(existsSync(new URL('../supabase/tests/guest_hub_review26.sql', import.meta.url)), 'M its SQL test');
  check(packageLabel('الذهبية', OFFERS, 'ar') === 'الباقة الذهبية', '3 the package\'s own name');
}

for (const f of fails) console.log(`✗ ${f}`);
console.log(fails.length ? `hub-review26-check: ${fails.length} of ${n} failed` : `hub-review26-check: ${n} checks passed`);
process.exit(fails.length ? 1 : 0);
