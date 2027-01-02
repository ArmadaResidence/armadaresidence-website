// Guest Hub, the live review of 1–2 Jan 2027 (Ahmed's brief of 2 Jan 2027 — DECISIONS.md 2027-01-02 «live review fixes + extension
// quotes») — offline, synthetic texts, no model call:
//   1  messages close together → one turn, one reply; a request for a person wins over everything beside it (hold.ts, hub_turn_fold)
//   2  the guest's own words set the language, never the ad's text; a short reply keeps it, a whole sentence changes it
//   3  «نهاية الأسبوع», «نصف الأسبوع», «الأسبوع الجاي» with no date → one labelled example night, nothing guessed; «ف الليله» = per night
//   4  every room type named in the question is priced in the same reply
//   5  more than two guests: the types that take them all first — the order only
//   6  a lost item: the details asked, then the branch team («مفقودات»), past dates stay in the past, never «found»
//   7  more nights: the room's price for each extra night from the calendar, then reception; nothing promised
//   8  an arrival time, «ما حجزت», the contract's link: their own line, no hand-off
//   9  with the team: no price list for a remark; prices only for a price question that carries its dates
//   node scripts/hub-review0102-check.mjs [1 … 9]          (FAST_CHECKS)
import { readFileSync } from 'node:fs';
import { ASK, U, WHERE, conversation } from './hub-conversation-lib.mjs';
import { COPY, fixed } from '../supabase/functions/_shared/hub/copy.ts';
import * as context from '../supabase/functions/_shared/hub/context.ts';

const mod = (f) => import(`../supabase/functions/_shared/hub/${f}.ts`).catch(() => ({}));
const [req, hold] = [await mod('requests'), await mod('hold')];
let n = 0;
const fails = [];
const check = (ok, msg) => { n++; if (!ok) fails.push(msg); };
const only = process.argv[2] ?? null;
const block = async (name, fn) => {
  if (only && only !== name) return;
  try { await fn(); } catch (e) { check(false, `${name} threw: ${e.message}\n${String(e.stack).split('\n').slice(1, 4).join('\n')}`); }
};
const say = (k, L = 'ar', v = {}) => { try { return fixed(k, L, v); } catch { return `[no line ${k}]`; } };
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const noteOf = (r) => String(r.f.note ?? '');
const prices = (r) => /\d ريال|SAR \d/.test(r.text);
const AD = { 'airport-road': 'أريد معرفة الأسعار والتوفر في أرمادا ريزيدنس - طريق المطار', 'shafa-road': 'أريد معرفة الأسعار والتوفر في أرمادا ريزيدنس - طريق الشفا' };
const FRI = '2027-01-01';
const SAT = '2027-01-02';

await block('1', async () => {
  // what the burst holds is answered once
  const a = conversation({ unit: 'airport-road', today: FRI, ad: true });
  const r = await a.step([AD['airport-road'], 'كم سعره ف الليله'], ASK({ dates_text: 'ف الليله' }));
  check(r.msgs.length === 1 && r.text.includes(say('price_from_ask')) && r.buttons.join() === 'hubt:tonight,hubt:tomorrow,hubt:weekend,hubt:other' && !r.draft.check_in, `1 the ad's text and its question → one reply, the dates question (${r.msgs.length} ${r.text.slice(0, 160)})`);
  const e = conversation({ unit: 'airport-road', today: FRI, ad: true });
  const q = await e.step([AD['airport-road'], 'Sir location and rate'], ASK({ language: 'en', intents: ['location_question', 'price_question'], topics: ['location_directions', 'price'] }), { reply: 'We are on Airport Road, minutes from Taif airport.' });
  check(q.text.includes('We are on Airport Road') && q.text.includes(say('price_from_ask', 'en')) && !/[\u0600-\u06FF]/.test(q.text) && q.next === 'collecting', `1 the Arabic ad text + "Sir location and rate" → the address and the dates question, in English (${q.next} ${q.text.slice(0, 200)})`);
  // a person asked for, whatever stands beside it
  for (const [texts, u] of [
    [['حجز إقامة', 'التحدث مع موظف'], U()],
    [['كم سعر الغرفة من 14 يناير إلى 16 يناير', 'أبغى موظف'], WHERE({ intents: ['price_question'], topics: ['price'] })],
    [['How much is the room?', 'talk to staff please'], ASK({ language: 'en' })],
  ]) {
    const c = conversation({ unit: 'airport-road', today: FRI });
    const s = await c.step(texts, u);
    check(s.next === 'human' && s.reason === 'human_request' && s.types.includes('handoff') && !prices(s), `1 «${texts.join(' / ')}» → the team (${s.types} ${s.next} ${s.text.slice(0, 120)})`);
  }
  // the buttons themselves, a second apart
  {
    const c = conversation({ unit: 'airport-road', today: FRI });
    const s = await c.step(['[button:hubq:book]', '[button:hubq:team]'], null);
    check(s.next === 'human' && s.reason === 'human_request', `1 the two buttons pressed one after the other → the team (${s.types} ${s.next})`);
  }
  for (const x of ['موظف الاستقبال قال السعر 200', 'كم سعر الغرفة', 'الموظف ما رد علي']) check(!req.asksStaff?.([x]), `1 «${x}» asks for nobody`);

  // the wait and the join (hold.ts)
  const t0 = Date.parse('2027-01-02T12:00:00Z');
  const M = (o = {}) => ({ kind: 'text', body: 'كم السعر', payload: {}, sent_at: new Date(t0).toISOString(), ...o });
  const tap = (id) => M({ kind: 'button_reply', body: 'زر', payload: { button_id: id } });
  check(hold.holdUntil?.([M()], t0 + 3000) === t0 + 8000, '1 a ready reply waits until 8 seconds after the last message');
  check(hold.holdUntil?.([tap('hubq:book')], t0 + 1000) === t0 + 4000, '1 … 4 seconds when the guest only pressed a button');
  check(hold.holdUntil?.([M()], t0 + 9000) === 0 && hold.holdUntil?.([], t0) === 0, '1 … and not at all once they passed');
  check((hold.holdUntil?.([M({ sent_at: new Date(t0 + 60_000).toISOString() })], t0) ?? Infinity) <= t0 + 8000, '1 never more than the wait itself');
  check(hold.folds?.([M()], [M({ body: 'التحدث مع موظف' })], t0 + 5000) === true, '1 a newer message joins');
  check(hold.folds?.([M()], [M({ body: 'شكرًا' })], t0 + 5000) === false && hold.folds?.([M()], [M({ kind: 'reaction', body: '👍' })], t0 + 5000) === false, '1 a thank-you or a reaction leaves the reply standing');
  check(hold.folds?.([M()], [tap('hub:confirm:d:1')], t0 + 5000) === false && hold.folds?.([M()], [tap('hubcx:yes:AR-20991231-QA01')], t0 + 5000) === false, '1 a booking or a cancellation pressed is its own turn');
  check(hold.folds?.([M()], [M({ body: 'هل يوجد إفطار؟' })], t0 + 46_000) === false, '1 a guest waiting longer than 45 seconds is answered');
  const done = (o = {}) => ({ status: 'done', decision: { actions: ['answer'], transitions: ['T5'] }, ...o });
  check(hold.foldable?.(done()) === true && hold.foldable?.(done({ booking: { ref: 'x' } })) === false && hold.foldable?.(done({ cancel_request: { request_id: 'x' } })) === false
    && hold.foldable?.(done({ decision: { actions: ['book'], transitions: ['T12'] } })) === false && hold.foldable?.(done({ decision: { actions: ['cancel_foreign'], transitions: [] } })) === false, '1 a booking or a cancellation is never done twice');
  const HA = read('supabase/functions/hub-agent/index.ts');
  const one = HA.slice(HA.indexOf('async function oneTurn('), HA.indexOf('/** S2e (SOCIAL-SPEC'));
  check(one.indexOf('foldInto(') > one.indexOf('runTurn(claim') && one.indexOf('foldInto(') < one.indexOf('notifyChatBooking(') && one.indexOf('foldInto(') < one.indexOf("'hub_turn_finish', { p_turn: turnId, p: outcome.finish }"), '1 joined before anything of the reply is recorded or sent');
  let sql = '';
  try { sql = read('supabase/migrations/20270102200000_guest_hub_live_review.sql'); } catch { /* the old tree */ }
  check(/perform 1 from public\.hub_conversations where id = v_conv for update;/.test(sql) && /for update skip locked/.test(sql) && /grant execute on function public\.hub_turn_fold\(uuid, jsonb\) to service_role/.test(sql) && !/to authenticated/.test(sql), '1 the join: the conversation locked first, the service role only');
});

await block('2', async () => {
  const c = conversation({ unit: 'airport-road', today: FRI });
  await c.step('أبغى أسعار الغرف من 14 يناير إلى 16 يناير', ASK({ arrival_text: '14 يناير', departure_text: '16 يناير', dates_text: '14 يناير إلى 16 يناير' }));
  const r = await c.step('2 adults / 2 children', U({ language: 'en', adults: 2, children: 2 }));
  check(r.cards.length > 0 && !/Two-Bedroom|Total|incl\. VAT/.test(r.text) && /الإجمالي/.test(r.text), `2 "2 adults / 2 children" in an Arabic conversation → Arabic cards (${r.text.slice(0, 120)})`);
  for (const [x, u] of [['ok', U({ language: 'en', kind: 'small_talk', intents: ['other'], ack_only: true })], ['King Room', U({ language: 'en', room_type: 'king-room' })], ['15 January', U({ language: 'en', arrival_text: '15 January', dates_text: '15 January' })]]) {
    const k = conversation({ unit: 'airport-road', today: FRI });
    await k.step('أبغى غرفة لشخصين، كم السعر؟', ASK({ adults: 2 }));
    const s = await k.step(x, u);
    check(s.f.language !== 'en' && !/[A-Za-z]{4,} [A-Za-z]{3,} [A-Za-z]{3,}/.test(s.text.replace(/https?:\S+/g, '')), `2 «${x}» does not change the language (${s.f.language} ${s.text.slice(0, 120)})`);
  }
  const k = conversation({ unit: 'airport-road', today: FRI });
  await k.step('أبغى غرفة لشخصين، كم السعر؟', ASK({ adults: 2 }));
  const sw = await k.step('How much is the King Room for two nights?', ASK({ language: 'en', room_type: 'king-room', nights: 2 }));
  check(sw.text && !/[\u0600-\u06FF]/.test(sw.text), `2 a whole English sentence changes it (${sw.text.slice(0, 140)})`);
  const ad = conversation({ unit: 'shafa-road', today: FRI, ad: true });
  const en = await ad.step([AD['shafa-road'], 'Hello, is breakfast included in the price?'], U({ kind: 'hotel_question', language: 'en', intents: ['facility_question'], topics: ['breakfast'] }));
  check(en.f.language === 'en' && !/[\u0600-\u06FF]/.test(en.text), `2 the ad's Arabic text + an English sentence → English (${en.f.language} ${en.text.slice(0, 120)})`);
  // an Arabic guest in an English conversation: two words are no sentence, a question is
  const t = (x, cur, spoken = true) => req.turnLanguage?.(x, cur, spoken);
  check(t(['غرفة'], 'en')?.keep === true && t(['كم سعر الغرفة؟'], 'en')?.keep === false, '2 the same rule the other way round');
});

await block('3', async () => {
  // Friday 19:30: «نهاية الأسبوع» → the Friday of next week, its price only, nothing taken as the stay
  const c = conversation({ unit: 'airport-road', today: FRI, now: Date.parse('2027-01-01T16:30:00Z') });
  const r = await c.step('نهاية الأسبوع', ASK({ dates_text: 'نهاية الأسبوع' }));
  check(r.text.includes(say('example_head', 'ar', { day_date: 'الجمعة 8 يناير' })) && r.text.trimEnd().endsWith(say('example_next')) && /غرفة بسرير كينج: 200 ريال/.test(r.text), `3 «نهاية الأسبوع» on a Friday → the night of Friday 8 January as an example (${r.text.slice(0, 260)})`);
  check(!r.types.includes('dates_question') && !r.draft.check_in && !r.buttons.length, `3 … no date taken, none confirmed (${JSON.stringify(r.draft)})`);
  // the button of the dates question says the same words
  for (const [day, want] of [[FRI, 'الجمعة 8 يناير'], ['2027-01-07', 'الجمعة 8 يناير'], [SAT, 'الجمعة 8 يناير']]) {
    const b = conversation({ unit: 'airport-road', today: day, ad: true });
    await b.step(AD['airport-road'], ASK());
    const p = await b.step('[button:hubt:weekend]', null, { title: 'نهاية الأسبوع' });
    check(p.types.join() === 'example_night' && p.text.includes(want) && !p.draft.check_in && p.text.endsWith(say('example_next')), `3 the button «نهاية الأسبوع» on ${day} → ${want} as an example (${p.types} ${p.text.slice(0, 120)} ${JSON.stringify(p.draft)})`);
  }
  const go = await c.step('15 يناير ليلتين لشخصين', U({ arrival_text: '15 يناير', dates_text: '15 يناير ليلتين', nights: 2, adults: 2 }));
  check(go.cards.length > 0 && go.draft.check_in === '2027-01-15' && go.draft.check_out === '2027-01-17', `3 … then the guest's own dates are quoted (${go.types} ${JSON.stringify(go.draft)})`);
  const m = conversation({ unit: 'airport-road', today: FRI });
  const h = await m.step('كم السعر التقريبي نصف الاسبوع غرفة وصالة وبكم الغرفتين', ASK({ dates_text: 'نصف الاسبوع', room_type: 'one-bedroom-suite' }));
  check(h.text.includes(say('example_head', 'ar', { day_date: 'الثلاثاء 5 يناير' })) && /جناح بغرفة وصالة: 230/.test(h.text) && /جناح بغرفتي نوم وصالة: 330/.test(h.text) && !/كينج/.test(h.text) && h.text.trimEnd().endsWith(say('example_next')),
    `3 «نصف الاسبوع غرفة وصالة وبكم الغرفتين» → next Tuesday, both types, then the next step (${h.text})`);
  const again = await m.step('وسط الأسبوع', ASK({ dates_text: 'وسط الأسبوع' }));
  check(!prices(again) && !!again.text, `3 the same period again → the dates asked, the example not repeated (${again.text.slice(0, 120)})`);
  for (const [L, text, day, room] of [['en', 'How much for a weekend?', 'Friday 8 January', 'King Room'], ['ms', 'Berapa harga bilik untuk hujung minggu?', null, null], ['id', 'Berapa harga kamar untuk akhir pekan?', null, null]]) {
    const k = conversation({ unit: 'airport-road', today: FRI, lang: 'en' });
    const s = await k.step(text, ASK({ language: L === 'en' ? 'en' : `other:${L}`, dates_text: L === 'en' ? 'a weekend' : L === 'ms' ? 'hujung minggu' : 'akhir pekan' }));
    check(s.types.includes('example_night') && (!day || (s.text.includes(day) && s.text.includes(room))) && s.text.trimEnd().endsWith(say('example_next', L)), `3 (${L}) «${text}» → an example night (${s.types} ${s.text.slice(0, 200)})`);
  }
  check(req.exampleNight?.('weekend', '2026-12-31') === '2027-01-01' && req.exampleNight?.('midweek', '2027-01-05') === '2027-01-12' && req.exampleNight?.('midweek', '2027-01-04') === '2027-01-05', '3 the night starts from tomorrow');
  // a period with its date is that date; a date written wins
  const d = conversation({ unit: 'airport-road', today: FRI });
  const w = await d.step('نهاية الأسبوع الخميس 14 يناير إلى السبت 16 يناير لشخصين', U({ adults: 2, arrival_text: 'الخميس 14 يناير', departure_text: 'السبت 16 يناير', dates_text: 'نهاية الأسبوع الخميس 14 يناير إلى السبت 16 يناير' }));
  check(w.cards.length > 0 && w.draft.check_in === '2027-01-14', `3 the weekend with its dates is quoted (${w.types} ${JSON.stringify(w.draft)})`);
  // per night is never tonight
  for (const x of ['كم سعره ف الليله', 'كم السعر في الليلة؟', 'بكم الغرفة لليلة؟']) {
    const k = conversation({ unit: 'airport-road', today: FRI, ad: true });
    const s = await k.step(x, ASK({ dates_text: 'الليلة', arrival_text: 'الليلة' }));
    check(s.text.includes(say('price_from_ask')) && !s.draft.check_in && !/1 يناير/.test(s.text), `3 «${x}» → the dates question, no tonight (${s.types} ${JSON.stringify(s.draft)} ${s.text.slice(0, 100)})`);
  }
  const ton = conversation({ unit: 'airport-road', today: FRI });
  const o = await ton.step('أبغى غرفة الليلة لشخصين', U({ adults: 2, nights: 1, dates_text: 'الليلة', arrival_text: 'الليلة' }));
  check((o.draft.check_in ?? o.draft._dates_pending?.check_in) === FRI, `3 «أبغى غرفة الليلة» is tonight (${o.types} ${JSON.stringify(o.draft)})`);
});

await block('4', async () => {
  const c = conversation({ unit: 'airport-road', today: FRI });
  const r = await c.step('غرفة وصالة وبكم الغرفتين من 14 يناير إلى 16 يناير شخصين', WHERE({ intents: ['price_question'], topics: ['price'], adults: 2, room_type: 'one-bedroom-suite', arrival_text: '14 يناير', departure_text: '16 يناير', dates_text: '14 يناير إلى 16 يناير' }));
  const rq = await conversation({ unit: 'airport-road', today: FRI }).step('أبي غرفة كينج وجناح بغرفتي نوم من 14 يناير إلى 16 يناير', U({ topics: ['booking_new', 'room_types'], arrival_text: '14 يناير', departure_text: '16 يناير', dates_text: '14 يناير إلى 16 يناير' }));
  check(!rq.types.includes('answer'), `4 two types named in a request are the request's own, no answer about rooms beside it (${rq.types})`);
  check([...r.cards].sort().join() === 'one-bedroom-suite,two-bedroom-suite' && /460/.test(r.text) && /660/.test(r.text), `4 both suites quoted in the same reply, and no other (${r.cards} ${r.types})`);
  const f = conversation({ unit: 'airport-road', today: FRI });
  const p = await f.step('كم سعر غرفة وصالة وبكم الغرفتين؟', ASK({ room_type: 'one-bedroom-suite' }));
  check(/جناح بغرفة وصالة: يبدأ من 230/.test(p.text) && /جناح بغرفتي نوم وصالة: يبدأ من 330/.test(p.text) && !/كينج/.test(p.text), `4 without dates: the two types' starting prices (${p.text.slice(0, 260)})`);
  const e = conversation({ unit: 'shafa-road', today: FRI, lang: 'en' });
  const q = await e.step('How much are the king room and the two bedroom suite from 14 January to 16 January for 2 adults?', WHERE({ language: 'en', intents: ['price_question'], topics: ['price'], adults: 2, arrival_text: '14 January', departure_text: '16 January', dates_text: '14 January to 16 January', room_type: 'king-room' }));
  check([...q.cards].sort().join() === 'king-room,two-bedroom-suite', `4 in English (${q.cards})`);
  // one type named stays one type
  const s = conversation({ unit: 'airport-road', today: FRI });
  const o = await s.step('غرفة كينج من 14 يناير إلى 16 يناير شخصين', WHERE({ adults: 2, room_type: 'king-room', arrival_text: '14 يناير', departure_text: '16 يناير', dates_text: '14 يناير إلى 16 يناير' }));
  check(o.cards[0] === 'king-room', `4 one type named comes first as before (${o.cards})`);
});

await block('5', async () => {
  const two = (x) => /^two-bedroom/.test(x);
  const c = conversation({ unit: 'shafa-road', today: FRI });
  const r = await c.step('أبغى غرفة من 14 يناير إلى 16 يناير، بالغان وطفلان', WHERE({ adults: 2, children: 2, arrival_text: '14 يناير', departure_text: '16 يناير', dates_text: '14 يناير إلى 16 يناير' }));
  check(two(r.cards[0]) && two(r.cards[1]) && !two(r.cards[2] ?? ''), `5 2 adults + 2 children at Shafa Road → the two-bedroom suites first (${r.cards})`);
  const more = await c.step('[button:hub:more:{draft}:1:{v}]', null);
  check(more.cards.length > 0 && !more.cards.some(two), `5 … the other types after them: nothing is blocked (${more.cards})`);
  const p = conversation({ unit: 'shafa-road', today: FRI });
  const k = await p.step('أبغى غرفة من 14 يناير إلى 16 يناير، بالغان', WHERE({ adults: 2, arrival_text: '14 يناير', departure_text: '16 يناير', dates_text: '14 يناير إلى 16 يناير' }));
  check(!two(k.cards[0]), `5 two guests keep the order of before (${k.cards})`);
  const b = await mod('booking');
  const card = (room, capacity, beds_max, king = true, sort = 1) => ({ room, capacity, beds_max, king, sort, fits: true, bed_ar: king ? 'سرير كينج' : 'سريران منفصلان', bed_en: king ? 'King bed' : 'Twin beds', total: 1 });
  const order = b.orderCards?.([card('king-room', 2, 0), card('one-bedroom-suite', 2, 1), card('two-bedroom-suite', 4, 1)], null, false, 3)?.map((x) => x.room) ?? [];
  check(order.join() === 'two-bedroom-suite,one-bedroom-suite,king-room', `5 three guests: the suite that holds them, the one that takes an extra bed, the king room (${order})`);
});

await block('6', async () => {
  const c = conversation({ unit: 'shafa-road', today: SAT });
  const a = await c.step(['دي الكلتش', 'لو شافوها ارسلولي'], U({ kind: 'staff_request', intents: ['other'] }));
  check(a.text === say('lost_ask') && a.next !== 'human' && a.f.tags_add?.includes('مفقودات'), `6 a lost item → the details asked, no welcome over it (${a.next} ${a.text.slice(0, 140)})`);
  const b = await c.step('الحجز باسم نورة سالم من 26 إلى 28 نوفمبر، الدور الخامس', U({ kind: 'staff_request', intents: ['other'], guest_name: 'نورة سالم', arrival_text: '26 نوفمبر', departure_text: '28 نوفمبر', dates_text: '26 إلى 28 نوفمبر' }));
  check(b.text === say('lost_thanks') && b.next === 'human' && b.reason === 'lost_item' && b.types.includes('handoff') && b.f.tags_add?.includes('مفقودات'), `6 the details → S4, the team, «مفقودات» (${b.text} ${b.next} ${b.reason} ${b.f.tags_add})`);
  check(/الكلتش/.test(noteOf(b)) && /2026-11-26 → 2026-11-28/.test(noteOf(b)) && /الدور الخامس/.test(noteOf(b)) && /نورة سالم/.test(noteOf(b)), `6 the note: the item, the dates of 2026, the floor, the name (${noteOf(b)})`);
  check(!/2027-11/.test(noteOf(b) + JSON.stringify(b.draft)) && !b.draft.check_in && !/وجدنا|عثرنا/.test(b.text), `6 a past stay is never moved to next year, and nothing is said to be found (${JSON.stringify(b.draft)})`);
  check(/^مفقودات — /.test(b.f.handoff_summary ?? ''), `6 the staff alert names it (${b.f.handoff_summary})`);
  // everything in one message: no question back
  const o = conversation({ unit: 'airport-road', today: SAT });
  const all = await o.step('نسيت عندكم شنطة سوداء، الحجز باسم سالم تجربة من 20 إلى 22 ديسمبر غرفة 304', U({ kind: 'staff_request', intents: ['other'], guest_name: 'سالم تجربة', arrival_text: '20 ديسمبر', departure_text: '22 ديسمبر', dates_text: '20 إلى 22 ديسمبر' }));
  check(all.next === 'human' && all.text === say('lost_thanks') && /2026-12-20 → 2026-12-22/.test(noteOf(all)) && /304/.test(noteOf(all)), `6 all of it at once → S4 (${all.text.slice(0, 120)} ${noteOf(all)})`);
  for (const [L, x] of [['en', 'I left my charger in the room, can you check?'], ['ms', 'Saya tertinggal pengecas di bilik'], ['id', 'Charger saya ketinggalan di kamar']]) {
    const k = conversation({ unit: 'airport-road', today: SAT, lang: 'en' });
    const s = await k.step(x, U({ kind: 'staff_request', intents: ['other'], language: L === 'en' ? 'en' : `other:${L}` }));
    check(s.text === say('lost_ask', L), `6 (${L}) «${x}» (${s.types} ${s.text.slice(0, 100)})`);
  }
  for (const x of ['نسيت أقول لكم إننا أربعة أشخاص', 'نسيت رقم الحجز', 'I forgot my booking number']) check(!req.lostWords?.([x]), `6 «${x}» is no lost item`);
  for (const L of ['ar', 'en', 'ms', 'id']) check(context.promisesTeam(say('lost_thanks', L)), `6 (${L}) S4 always goes with the team`);
});

await block('7', async () => {
  const S = { unit: 'shafa-road', today: FRI };
  const BK = (o = {}) => ({ ref: 'AR-20991231-QA01', branch: 'shafa-road', check_in: '2026-12-30', check_out: SAT, status: 'confirmed', room: 'one-bedroom-suite', ...o });
  const EXT = (o = {}) => U({ kind: 'staff_request', intents: ['stay_service_request'], topics: ['extension'], ...o });
  const quoted = (L, v) => say('extend_quoted', L, v);
  {
    const c = conversation({ ...S, bookings: [BK()] });
    const r = await c.step('أبغى أمدد ليلتين', EXT({ nights: 2 }));
    check(r.text.endsWith(quoted('ar', { room: 'جناح بغرفة وصالة', from: 'السبت 2 يناير', to: 'الاثنين 4 يناير', nights: 'ليلتان', total: '460' })), `7 the booking found, two nights → S7 from its check-out (${r.text})`);
    check(r.next === 'human' && r.reason === 'extension' && r.f.tags_add?.includes('تمديد') && r.types.includes('handoff') && !r.f.booking, `7 … then the team, tagged «تمديد», no booking made or changed (${r.next} ${r.reason} ${r.f.tags_add})`);
    check(/AR-20991231-QA01/.test(noteOf(r)) && /جناح بغرفة وصالة/.test(noteOf(r)) && /2027-01-02/.test(noteOf(r)) && /2027-01-04/.test(noteOf(r)) && /460/.test(noteOf(r)) && /الليالي الإضافية: 2/.test(noteOf(r)), `7 … the note holds the room, the dates, the nights, the total and the booking (${noteOf(r)})`);
  }
  {
    const c = conversation(S);
    const a = await c.step('أبغى أمدد إقامتي', EXT());
    check(a.text.endsWith(say('extend_details')) && a.next === 'collecting' && a.buttons.length === 5 && a.buttons.every((b) => b.startsWith('hubr:')) && !a.buttons.includes('hubr:accessible-room'), `7 no booking found → S5 with the branch's types (${a.text} ${a.buttons})`);
    const b = await c.step('جناح بغرفة وصالة، مغادرتي 2 يناير وأريد حتى 4 يناير', U({ room_type: 'one-bedroom-suite', arrival_text: '2 يناير', departure_text: '4 يناير', dates_text: '2 يناير حتى 4 يناير' }));
    check(b.text === quoted('ar', { room: 'جناح بغرفة وصالة', from: 'السبت 2 يناير', to: 'الاثنين 4 يناير', nights: 'ليلتان', total: '460' }) && b.next === 'human' && /غير موجود/.test(noteOf(b)), `7 … then the room and the dates → S7, «no booking in the hub» in the note (${b.text} ${noteOf(b)})`);
  }
  {
    // the room's button, then the date; the check-out not told: counted from today, and the team reads so
    const c = conversation(S);
    await c.step('أبغى أمدد إقامتي', EXT());
    const a = await c.step('[button:hubr:king-room]', null, { title: 'غرفة بسرير كينج' });
    check(a.text === say('extend_ask_date') && a.next === 'collecting', `7 the room's button → S6 (${a.text})`);
    const b = await c.step('اليوم فقط', U({ dates_text: 'اليوم فقط', departure_text: 'اليوم' }));
    check(b.text === quoted('ar', { room: 'غرفة بسرير كينج', from: 'الجمعة 1 يناير', to: 'السبت 2 يناير', nights: 'ليلة واحدة', total: '200' }).replace('200 ريالًا', '200 ريال') && /فحُسبت من اليوم/.test(noteOf(b)), `7 «اليوم فقط» → one more night, priced (${b.text} ${noteOf(b)})`);
  }
  {
    const c = conversation({ ...S, bookings: [BK()], gone: ['one-bedroom-suite'] });
    const r = await c.step('أبغى أمدد ليلتين', EXT({ nights: 2 }));
    check(r.text.endsWith(say('extend_unavailable')) && !prices(r) && r.next === 'human' && r.f.tags_add?.includes('تمديد') && /غير متاحة لكل الليالي/.test(noteOf(r)) && /غير متاحة/.test(r.f.handoff_summary ?? ''), `7 a night sold out → S8, no price, the team told (${r.text} ${noteOf(r)} ${r.f.handoff_summary})`);
  }
  {
    const c = conversation({ ...S, bookings: [BK()] });
    const a = await c.step('ممكن تمديد؟', EXT());
    check(a.text.endsWith(say('extend_ask_date')) && a.next === 'collecting', `7 the new date missing → S6 (${a.text})`);
    const b = await c.step('إلى 5 يناير', U({ departure_text: '5 يناير', dates_text: 'إلى 5 يناير' }));
    check(/إلى الثلاثاء 5 يناير \(3 ليالٍ\) بسعر 690 ريالًا/.test(b.text), `7 … a date → the nights until it (${b.text})`);
    // a colleague writing on the phone keeps the chat
    const w = await c.step('طيب', U({ kind: 'small_talk', intents: ['other'], ack_only: true }), { phase: 'waiting' });
    check(w.next === 'human' && !prices(w), `7 … then «طيب» stays with the team (${w.types})`);
  }
  for (const [L, x, u, from, to, n2] of [['en', 'I would like to extend my stay until 4 January', { departure_text: '4 January', dates_text: '4 January' }, 'Saturday 2 January', 'Monday 4 January', '2 nights'],
    ['ms', 'Saya mahu lanjutkan penginapan dua malam lagi', { nights: 2 }, null], ['id', 'Saya ingin memperpanjang menginap dua malam lagi', { nights: 2 }, null]]) {
    const c = conversation({ ...S, lang: 'en', bookings: [BK()] });
    const r = await c.step(x, EXT({ language: L === 'en' ? 'en' : `other:${L}`, ...u }));
    check(r.next === 'human' && r.types.includes('extend_quote') && /SAR 460/.test(r.text) && !/[\u0600-\u06FF]/.test(r.text) && (!from || r.text.includes(quoted('en', { room: 'One-Bedroom Suite', from, to, nights: n2, total: '460' }))), `7 (${L}) «${x}» (${r.types} ${r.text})`);
  }
  for (const L of ['ar', 'en', 'ms', 'id']) for (const k of ['extend_quoted', 'extend_unavailable']) check(context.promisesTeam(COPY[k]?.[L] ?? ''), `7 (${L}) ${k} always goes with the team`);
  // «السوشيال»: no price, the date noted — and another room booked in this chat is no extension
  const k = conversation({ unit: 'airport-road', today: FRI });
  const nx = await k.step('أبغى غرفة ليلتين من 14 يناير لشخصين', U({ adults: 2, nights: 2, arrival_text: '14 يناير', dates_text: '14 يناير' }));
  check(nx.cards.length > 0 && !nx.types.some((t) => /^extend/.test(t)), `7 a new stay of two nights is a stay (${nx.types})`);
  const WA = read('supabase/functions/wa-automation/index.ts');
  check(/r\.choice === 'extend' && stored && convId && msgId\) \{\s*const turn = await queueTurn\(convId, msgId, test, true\);/.test(WA), '7 «أرغب في التمديد» is the engine’s turn while the assistant may answer');
});

await block('8', async () => {
  const BK = { ref: 'AR-20991231-QA02', branch: 'shafa-road', check_in: FRI, check_out: '2027-01-03', status: 'confirmed', room: 'king-room' };
  const S = { unit: 'shafa-road', today: FRI, bookings: [BK] };
  const quiet = (r) => r.next !== 'human' && !r.types.some((t) => /handoff/.test(t));
  {
    const c = conversation(S);
    const r = await c.step('بوصل الساعة 9 مساءً إن شاء الله', U({ kind: 'hotel_question', intents: ['other'] }));
    check(r.text === say('arrival_noted') && quiet(r) && /9/.test(noteOf(r)), `8 an arrival time → S11, the time in a note, no hand-off (${r.types} ${r.text} ${noteOf(r)})`);
    const e = await conversation(S).step('نوصل الساعة 2 الظهر', U({ kind: 'hotel_question', intents: ['other'] }));
    check(e.text === `${say('arrival_noted')}\nموعد الدخول من الساعة 4:00 عصرًا.` && quiet(e), `8 before 4:00 PM: the check-in sentence with it (${e.text})`);
    const w = await conversation(S).step('أنا في الطريق', U({ kind: 'small_talk', intents: ['other'] }));
    check(w.text === say('arrival_noted') && quiet(w), `8 «أنا في الطريق» (${w.types} ${w.text})`);
    const en = await conversation({ ...S, lang: 'en' }).step('We will arrive at 1 pm', U({ language: 'en', kind: 'hotel_question', intents: ['other'] }));
    check(en.text === `${say('arrival_noted', 'en')}\nCheck-in is from 4:00 pm.`, `8 in English (${en.text})`);
    for (const x of ['هل أقدر أوصل الساعة 9 الصبح؟', 'أبغى غرفة', 'كم المسافة من المطار']) check(!req.arrivalOnly?.([x]), `8 «${x}» is no arrival time`);
  }
  for (const [L, x] of [['ar', 'أنا ما حجزت عندكم'], ['ar', 'الرقم غلط'], ['en', "I didn't book anything with you"]]) {
    const r = await conversation({ unit: 'shafa-road', today: FRI, lang: L }).step(x, U({ language: L, kind: 'staff_request', intents: ['other'] }));
    check(r.text === say('not_booked', L) && r.next === 'closed' && !r.types.some((t) => /handoff/.test(t)), `8 «${x}» → S9, closed, no hand-off (${r.types} ${r.next} ${r.text})`);
  }
  check(!req.notBooked?.(['ما حجزت لسه، بكم الغرفة؟']), '8 «ما حجزت لسه» is a guest who may book');
  for (const [L, x] of [['ar', 'يحتاج إجراء مني؟'], ['ar', 'وش هذا الرابط'], ['en', 'What is this link?']]) {
    const c = conversation({ unit: 'shafa-road', today: FRI, lang: L });
    c.us('عزيزي الضيف، يمكنك الاطلاع على عقد الإقامة والموافقة عليه من الرابط: https://contracts.example.com/c/1');
    const r = await c.step(x, U({ language: L, kind: 'hotel_question', intents: ['other'] }));
    check(r.text === say('contract_link', L) && quiet(r), `8 «${x}» after the contract's link → S10, no hand-off (${r.types} ${r.text.slice(0, 100)})`);
  }
  const no = await conversation({ unit: 'shafa-road', today: FRI }).step('وش هذا الرابط', U({ kind: 'hotel_question', intents: ['other'] }));
  check(no.text !== say('contract_link'), `8 no such link in the chat → not this line (${no.types})`);
});

await block('9', async () => {
  // the team chasing a payment from the branch phone; the chat is theirs again after their silence
  const start = async () => {
    const c = conversation({ unit: 'shafa-road', today: FRI });
    await c.step('أبغى موظف', U({ kind: 'staff_request', intents: ['human_request'] }));
    c.us('وصل التحويل؟');
    return c;
  };
  for (const phase of ['waiting', 'resume']) {
    const c = await start();
    const a = await c.step('ما حولت', U({ kind: 'hotel_question', intents: ['payment_question'], topics: ['payment'] }), { phase });
    const r = await c.step('السعر غالي', ASK(), { phase });
    check(a.next === 'human' && !prices(a), `9 [${phase}] «ما حولت» stays with the team (${a.types} ${a.next})`);
    check(r.next === 'human' && !prices(r) && !r.cards.length && !r.text.includes(say('price_from_ask')) && /السعر مرتفع/.test(noteOf(r)) && !!r.text, `9 [${phase}] «السعر غالي» → a note for the team, no list, no cards (${r.types} ${r.next} ${noteOf(r)} ${r.text.slice(0, 100)})`);
    for (const x of ['طيب', 'تمام']) {
      const k = await c.step(x, U({ kind: 'small_talk', intents: ['other'], ack_only: true }), { phase: 'waiting' });
      check(k.next === 'human' && !prices(k) && !k.cards.length, `9 «${x}» (${k.types} ${k.next})`);
    }
  }
  const c = await start();
  const q = await c.step('كم أسعار الغرف؟', ASK(), { phase: 'waiting' });
  check(!prices(q) && !q.cards.length && q.text.includes(say('price_from_ask')) && q.next === 'human', `9 a price question without dates → the dates asked, no price (${q.types} ${q.text.slice(0, 100)})`);
  const d = await c.step('كم سعر الغرفة من 14 يناير إلى 16 يناير لشخصين', ASK({ adults: 2, arrival_text: '14 يناير', departure_text: '16 يناير', dates_text: '14 يناير إلى 16 يناير' }), { phase: 'waiting' });
  check(d.cards.length > 0 && d.next === 'human', `9 a new price question with its dates is priced, the chat still the team's (${d.types} ${d.next})`);
  // several rooms handed over keep their dates: «كم سعر الغرفة الواحدة؟» after it joins the request, the dates never asked again
  const g = conversation({ unit: 'shafa-road', today: FRI });
  const g1 = await g.step('نبغى غرفتين منفصلتين من 14 يناير إلى 16 يناير لأربعة أشخاص', U({ adults: 4, rooms_count: 2, arrival_text: '14 يناير', departure_text: '16 يناير', dates_text: '14 يناير إلى 16 يناير' }));
  const g2 = await g.step('كم سعر الغرفة الواحدة بالضبط؟', ASK(), { phase: 'waiting' });
  check(g1.next === 'human' && g2.next === 'human' && !g2.text.includes(say('price_from_ask')) && g2.types.includes('handoff_add') && !!g2.text, `9 after several rooms were handed over the dates are not asked again (${g1.types} → ${g2.types} ${g2.text.slice(0, 100)})`);
  // with the assistant nothing changes
  const o = conversation({ unit: 'shafa-road', today: FRI });
  const l = await o.step('كم أسعار الغرف؟', ASK());
  check(/يبدأ من 200/.test(l.text), `9 without the team the starting prices go as before (${l.text.slice(0, 120)})`);
});

if (fails.length) {
  for (const f of fails) console.error(`✗ ${f}`);
  console.error(`hub-review0102-check: ${fails.length} of ${n} failed`);
  process.exit(1);
}
console.log(`hub-review0102-check: ${n} checks passed`);
