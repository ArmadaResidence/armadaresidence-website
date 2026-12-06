// Guest Hub — the price flow (Ahmed, 6 Dec 2026 — the conversation review of 6 Dec 2026; DECISIONS.md 2026-12-06). OFFLINE and
// fast (FAST_CHECKS): the REAL engine with the model stubbed and the inventory adapter as the calendar — nothing stored,
// nothing sent, no model called. Every amount comes from the Settings sample handed to the claim, never from the code:
//   A. no children — the room alone quoted first; in the SAME message after the cards: the breakfast price per adult and per
//      child (the Settings) with the «مع الإفطار» / «بدون إفطار» buttons; a typed request also gets its details and the
//      website link prefilled with the branch, the room and the dates;
//   B. children under and over the free age — the ages asked once (with the prices), then the total with breakfast: a child
//      up to 6 free, up to 12 the child price, older the adult price;
//   C. the guest chooses breakfast → the total with breakfast (the adapter asked with breakfast «with»);
//   D. the guest declines breakfast → no quote with breakfast, no hand-off;
//   E. never the same question twice: the ages asked a second time → the team (ask_repeat); the breakfast question again on
//      the same details → the team;
//   F. a price conflict — the team sent 650, the calendar gives 715 → the calendar's price goes (never silence) and
//      reception gets the tag «تعارض سعر» with both prices; the guest objects → the team (price_objection), no negotiation;
//   G. a visitor asks the breakfast price → the Settings' fact (the same price for hotel guests and visitors);
//   H. other Settings → other amounts (no amount typed in the code).
//   node scripts/hub-price-flow-check.mjs
import { runItem } from '../supabase/functions/_shared/hub/eval.ts';
import { breakfastFees, breakfastLine, breakfastList, childTerms, prefilledUrl } from '../supabase/functions/_shared/hub/booking.ts';
import { longDate } from '../supabase/functions/booking-request/email.ts';
import { sarText } from '../supabase/functions/booking-request/rules.ts';
import { CONTENT, claimFor, knowledgeFor } from './hub-fixtures-lib.mjs';

let n = 0;
const fails = [];
const check = (ok, msg) => {
  n++;
  if (!ok) fails.push(msg);
};

// test Settings (the shape of the dashboard's breakfast setting); the values are the sample's, never read by the code
const FEES = { breakfast: { adult: 20, child_tiers: [{ price: 0, max_age: 6 }, { price: 10, max_age: 12 }] }, extra_bed_per_night: 50 };
const ROOMS = [
  ['king-room', 'غرفة بسرير كينج', 'King Room', 2, 0], ['balcony-room', 'غرفة مع بلكونة', 'Room with Balcony', 2, 1], ['jacuzzi-studio', 'استديو بجاكوزي', 'Studio with Jacuzzi', 2, 0],
  ['one-bedroom-suite', 'جناح بغرفة وصالة', 'One-Bedroom Suite', 2, 1],
].map(([key, ar, en, cap, beds], i) => ({ branch: 'shafa-road', key, name_ar: ar, name_en: en, size_m2: 40, bed_ar: 'سرير كينج', bed_en: 'King bed', capacity: cap, extra_beds_max: beds, bookable: true, sort: i + 1 }));
const calendar = { 'king-room': 210, 'balcony-room': 210, 'jacuzzi-studio': 715, 'one-bedroom-suite': 225 };
function adapter(fees = FEES) {
  const calls = [];
  const b = fees.breakfast;
  return {
    calls,
    source: 'fixture',
    roomTypes: async (br) => (br === 'shafa-road' ? ROOMS : []),
    fromPrice: async () => null,
    quote: async (s) => {
      calls.push(s);
      const nights = Math.round((Date.parse(s.check_out) - Date.parse(s.check_in)) / 86400000);
      const kids = s.breakfast === 'with' ? (s.child_ages ?? []).reduce((a, age) => a + (b.child_tiers.find((t) => age <= t.max_age)?.price ?? b.adult), 0) : 0;
      const total = (calendar[s.room_type] ?? 0) * nights + (s.breakfast === 'with' ? (b.adult * s.adults + kids) * nights : 0);
      return { kind: 'quote', total, base_total: null, instant: true, reason: null, nights: [], offer: null, promo: null };
    },
    book: async () => ({ kind: 'not_bookable', reason: 'test' }),
  };
}
const U = (o = {}) => ({ kind: 'booking', sensitive: null, ack_only: false, intents: ['stay_booking'], topics: ['booking_new'], new_topic_hint: null, branch: null, check_in: null, check_out: null,
  nights: null, dates_text: null, dates_calendar: null, room_type: null, breakfast: null, adults: null, children: null, child_ages: null, extra_beds: null, rooms_count: null,
  guest_name: null, booking_ref: null, language: 'ar', complaint: false, confidence: { kind: 0.95, intents: 0.95 }, ...o });
function model(script, seen = []) {
  const q = [...script];
  return async (c) => {
    if (c.layer === 'understand' || c.layer === 'tag') return { ok: true, text: JSON.stringify(q.shift() ?? U()), input_tokens: 10, output_tokens: 5, latency_ms: 1 };
    if (c.layer === 'compose') {
      seen.push(JSON.stringify(c));
      return { ok: true, text: JSON.stringify({ reply: 'تفضّل.', used_card_ids: [], unanswered: [] }), input_tokens: 10, output_tokens: 5, latency_ms: 1 };
    }
    return { ok: false, text: '', input_tokens: 0, output_tokens: 0, latency_ms: 1, error: 'other' };
  };
}
const base = claimFor({ id: 'pf', unit: 'shafa-road', language: 'ar', messages: ['x'] });
const ctxOf = (fees = FEES) => ({ unit: { ...base.unit, skills: ['shared_knowledge', 'stay_services', 'room_booking'] }, channel: base.channel, licences: base.licences, topics: base.topics,
  forbidden: base.forbidden, fees, today: '2026-12-06', settings: { ...base.settings, show_prices: true, instant_booking: true, limits: { max_nights: 90, same_day_cutoff: '23:45' } } });
const CTX = ctxOf();
const clock = Date.parse('2026-12-06T09:00:00Z');
const deps = (a, m) => ({ model: m, knowledge: async (u, t, L, b) => knowledgeFor(u, t, L, b), offers: async () => [], adapter: a, content: CONTENT,
  longDate: (iso, L) => longDate(CONTENT, iso, L), sarText: (x, L) => sarText(x, L), covers: async () => ({}), now: () => clock });
const item = (messages, context = {}) => ({ key: 'pf', unit_key: 'shafa-road', language: 'ar', messages, context, expect: { action: 'conversation', steps: [] } });
const msgs = (f) => f?.messages ?? [];
const cards = (f) => msgs(f).filter((m) => typeof m.payload?.room_card === 'string');
const total = (m) => /الإجمالي: (\d+)/.exec(m.body)?.[1];
const bodies = (f) => msgs(f).map((m) => m.body ?? '').join('\n');
const D = { arrival_text: '20/12/2026', departure_text: '21/12/2026', branch: 'shafa-road' };
const bf = breakfastFees(FEES);
const OFFER = breakfastLine('bf_offer', bf, 'ar', sarText);

// the lines built from the Settings
check(childTerms(bf, 'ar', sarText) === '، ومجاني للأطفال حتى 6 سنوات، و10 ريالات للطفل حتى 12 سنة، ومن هم فوق 12 سنة بسعر البالغ', `lines: the children's tiers in order (${childTerms(bf, 'ar', sarText)})`);
// copy.md §4.9 as Ahmed approved it (6 Dec 2026 in chat): the prices as a list, one line per tier, every amount and age from the Settings
const NL = String.fromCharCode(10);
const LIST_AR = ['• البالغ: 20 ريالًا', '• الأطفال حتى 6 سنوات: مجانًا', '• الأطفال حتى 12 سنة: 10 ريالات', '• فوق 12 سنة: سعر البالغ'].join(NL);
const LIST_EN = ['• Adult: SAR 20', '• Children up to 6 years: free', '• Children up to 12 years: SAR 10', '• Above 12 years: adult price'].join(NL);
check(breakfastList(bf, 'ar', sarText) === LIST_AR, `lines: the Arabic list, one line per tier (${breakfastList(bf, 'ar', sarText)})`);
check(breakfastList(bf, 'en', sarText) === LIST_EN, `lines: the English list (${breakfastList(bf, 'en', sarText)})`);
check(OFFER === ['الأسعار أعلاه للإقامة بدون إفطار.', 'سعر الإفطار في اليوم، شامل الضريبة:', LIST_AR, 'هل تريد إضافة الإفطار؟'].join(NL), `lines: line 1 (bf_offer) word for word (${OFFER})`);
check(breakfastLine('bf_offer', bf, 'en', sarText) === ['The prices above are for your stay without breakfast.', 'Breakfast per day, VAT included:', LIST_EN, 'Would you like to add breakfast?'].join(NL), `lines: line 1 in English (${breakfastLine('bf_offer', bf, 'en', sarText)})`);
check(breakfastLine('bf_included', bf, 'ar', sarText) === 'الأسعار أعلاه شاملة الإفطار.' && breakfastLine('bf_included', bf, 'en', sarText) === 'The prices above include breakfast.', 'lines: line 2 (bf_included) carries no price');
check(breakfastLine('bf_ask', bf, 'ar', sarText) === ['سعر الإفطار في اليوم، شامل الضريبة:', LIST_AR, 'هل تريد إقامتك مع الإفطار أو بدونه؟'].join(NL)
  && breakfastLine('bf_ask', bf, 'en', sarText) === ['Breakfast per day, VAT included:', LIST_EN, 'Would you like your stay with breakfast or without?'].join(NL), 'lines: line 3 (bf_ask) with the list');
check(breakfastLine('bf_ages', bf, 'ar', sarText) === 'كم عمر كل طفل؟ نحتاج الأعمار لحساب سعر الإفطار للأطفال.' && breakfastLine('bf_ages', bf, 'en', sarText) === "How old is each child? We need the ages to work out the children's breakfast.", 'lines: line 4 (bf_ages) carries no price');
{
  const one = breakfastList({ adult: 25, tiers: [{ max_age: 4, price: 5 }] }, 'ar', sarText);
  check(one === ['• البالغ: 25 ريالًا', '• الأطفال حتى 4 سنوات: 5 ريالات', '• فوق 4 سنوات: سعر البالغ'].join(NL), `lines: other Settings → other lines, a paid first tier (${one})`);
  check(breakfastList({ adult: 25, tiers: [] }, 'ar', sarText) === '• البالغ: 25 ريالًا', 'lines: no child tier → the adult line only');
}
check(breakfastFees(null) === null && breakfastFees({ breakfast: { adult: 0 } }) === null, 'lines: no Settings → no breakfast line (never a typed price)');
check(prefilledUrl('https://armadaresidence.com/booking/', { branch: 'shafa-road', room_type: 'king-room', check_in: '2026-12-20', check_out: '2026-12-21' })
  === 'https://armadaresidence.com/booking/?branch=shafa-road&room=king-room&check_in=2026-12-20&check_out=2026-12-21', 'lines: the prefilled link');

// ── A. no children, a typed request (dates + guests in one message): the room alone, then the breakfast prices + buttons ──
{
  const a = adapter();
  const run = await runItem(CTX, item(['أبغى أحجز في الشفا من 20/12/2026 إلى 21/12/2026 شخصين']), deps(a, model([U({ ...D, adults: 2, children: 0 })])));
  const f = run.finishes.at(-1);
  check(!run.outcome.error, `A no error (${run.outcome.error})`);
  const c = cards(f);
  check(c.length === 3 && c.every((x) => !/مع الإفطار/.test(x.body)), `A three room-only cards (${c.length})`);
  check(a.calls.filter((s) => s.room_type).every((s) => s.breakfast === 'without'), 'A quote_stay asked for the room alone (breakfast «without»)');
  const byRoom = Object.fromEntries(c.map((x) => [x.payload.room_card, total(x)]));
  check(byRoom['king-room'] === '210', `A King = the calendar's 210, no breakfast added (${JSON.stringify(byRoom)})`);
  const bm = msgs(f).find((m) => m.body?.includes('الأسعار أعلاه للإقامة بدون إفطار'));
  check(!!bm, `A the breakfast message after the cards (${bodies(f)})`);
  check(!!bm && bm.body.includes(OFFER), 'A … with the adult and child prices from the Settings');
  check(!!bm && JSON.stringify(bm.payload?.buttons?.map((b) => b.id)) === '["hubb:with","hubb:without"]', `A … and the two breakfast buttons (${JSON.stringify(bm?.payload)})`);
  check(!!bm && /^طلبك: /.test(bm.body) && /فرع طريق الشفا|طريق الشفا/.test(bm.body), `A … the typed request's details confirmed first (${bm?.body})`);
  check(!!bm && /branch=shafa-road/.test(bm.body) && /check_in=2026-12-20/.test(bm.body) && /check_out=2026-12-21/.test(bm.body), 'A … and the website link prefilled');
  check(msgs(f).indexOf(bm) > msgs(f).indexOf(c.at(-1)), 'A the breakfast line comes after the cards');
  check(f?.state !== 'human', `A no hand-off (${f?.state} ${f?.reason})`);
}

// ── B. children under and over the free age: the ages asked once with the prices, then the total with breakfast ──
{
  const a = adapter();
  const m = model([U({ ...D, adults: 2, children: 3 }), U({ breakfast: 'with' }), U({ child_ages: [3, 9, 14] })]);
  const run = await runItem(CTX, item(['من 20/12/2026 إلى 21/12/2026 شخصين و3 أطفال', '[button:hubb:with]', 'أعمارهم 3 و9 و14']), deps(a, m));
  const f = run.finishes;
  check(!run.outcome.error, `B no error (${run.outcome.error})`);
  check(cards(f[0]).length === 3 && a.calls.filter((s) => s.room_type).slice(0, 3).every((s) => s.breakfast === 'without' && s.child_ages === null), 'B the room alone first (no ages asked of quote_stay)');
  const ask = msgs(f[1]).find((x) => x.body?.includes('كم عمر كل طفل'));
  check(!!ask && ask.body.includes('نحتاج الأعمار لحساب سعر الإفطار للأطفال') && !ask.body.includes('ريال'), `B breakfast chosen → the ages asked once, line 4 without prices (the list was in line 1) (${bodies(f[1])})`);
  check(bodies(f[0]).includes('• الأطفال حتى 6 سنوات: مجانًا') && bodies(f[0]).includes('• الأطفال حتى 12 سنة: 10 ريالات'), "B … the children's prices were listed with the room-only prices");
  const q = a.calls.filter((s) => s.room_type && s.breakfast === 'with');
  check(q.length >= 3 && q.every((s) => JSON.stringify(s.child_ages) === '[3,9,14]' && s.adults === 2 && s.children === 3), `B then quoted with breakfast and the ages (${JSON.stringify(q[0])})`);
  const king = cards(f[2]).find((x) => x.payload.room_card === 'king-room');
  // 210 + 2 × 20 + 0 (3, free) + 10 (9) + 20 (14, the adult price) = 280
  check(!!king && total(king) === '280', `B King with breakfast: 210 + 40 + 0 + 10 + 20 = 280 (${king && total(king)})`);
  check(!bodies(f[2]).includes('كم عمر كل طفل'), 'B the ages are not asked again');
}

// ── C. the guest chooses breakfast (no children) → the total with breakfast ──
{
  const a = adapter();
  const run = await runItem(CTX, item(['من 20/12/2026 إلى 21/12/2026 شخصين', '[button:hubb:with]']), deps(a, model([U({ ...D, adults: 2, children: 0 }), U({ breakfast: 'with' })])));
  const f = run.finishes;
  const king = cards(f[1]).find((x) => x.payload.room_card === 'king-room');
  check(!!king && total(king) === '250' && /مع الإفطار/.test(king.body), `C breakfast chosen → King 210 + 2 × 20 = 250, «مع الإفطار» (${king && total(king)} ${bodies(f[1])})`);
  check(bodies(f[1]).includes('الأسعار أعلاه شاملة الإفطار') && !bodies(f[1]).includes('هل تريد إضافة الإفطار'), 'C … the breakfast line says the prices include it, no second question');
  check(f[1]?.state !== 'human', 'C no hand-off');
}

// ── D. the guest declines breakfast → no breakfast quote, no hand-off ──
{
  const a = adapter();
  const run = await runItem(CTX, item(['من 20/12/2026 إلى 21/12/2026 شخصين', '[button:hubb:without]']), deps(a, model([U({ ...D, adults: 2, children: 0 }), U({ breakfast: 'without' })])));
  const f = run.finishes;
  check(!run.outcome.error && !a.calls.some((s) => s.breakfast === 'with'), `D declined → never quoted with breakfast (${run.outcome.error})`);
  check(f[1]?.state !== 'human' && !bodies(f[1]).includes('هل تريد إضافة الإفطار'), `D no hand-off, the breakfast question not asked again (${f[1]?.state} ${f[1]?.reason})`);
  check(f[1]?.draft_patch?.fields?.breakfast === 'without' || JSON.stringify(f[1]).includes('"breakfast":"without"'), 'D the choice is kept on the draft');
}

// ── E. never the same question twice ──
{
  // the ages asked, then not given → the second time the team
  const a = adapter();
  const m = model([U({ ...D, adults: 2, children: 2 }), U({ breakfast: 'with' }), U(), U()]);
  const run = await runItem(CTX, item(['من 20/12/2026 إلى 21/12/2026 شخصين وطفلين', '[button:hubb:with]', 'مع الإفطار', 'مع الإفطار']), deps(a, m));
  const f = run.finishes;
  const asks = f.filter((x) => bodies(x).includes('كم عمر كل طفل')).length;
  const h = f.find((x) => x?.state === 'human');
  check(asks === 1, `E the ages asked once only (${asks})`);
  check(h?.reason === 'ask_repeat', `E … the second time → the team, ask_repeat (${f.map((x) => `${x?.state}/${x?.reason}`).join(' ')})`);
}
{
  // Item 1's loop (Airport Road, 1 night, 3 guests, «مع أم بدون» asked six times): the dates and guests known, the guest asks
  // «with or without?» again and again → the prices once, then never the same question twice
  const a = adapter();
  const m = model([U({ ...D, adults: 3, children: 0 }), U(), U(), U(), U()]);
  const run = await runItem(CTX, item(['من 20/12/2026 إلى 21/12/2026 ثلاث أشخاص', 'كم السعر مع وبدون فطور', 'كم السعر مع وبدون فطور', 'كم السعر مع وبدون فطور', 'كم السعر مع وبدون فطور']), deps(a, m));
  const f = run.finishes;
  const asked = f.filter((x) => msgs(x).some((y) => (y.payload?.buttons ?? []).some((b) => b.id === 'hubb:with'))).length;
  check(!run.outcome.error && asked <= 2, `E the breakfast buttons at most twice, never in a loop (${asked}: ${f.map((x) => `${x?.state}/${x?.reason}`).join(' ')})`);
  check(f.every((x) => msgs(x).length > 0 || x?.state === 'human'), 'E never silent: every turn sends something or goes to the team');
}

// ── F. a price conflict and a price objection ──
{
  // Item 2 (Shafa Road, jacuzzi studio: the team sent 650 / 665, the calendar gives 715)
  const a = adapter();
  const it = item(['من 20/12/2026 إلى 21/12/2026 شخصين'], { team_texts: ['الاستديو بجاكوزي 650 ريال لليلة', 'مع الإفطار 665 ريال'] });
  const run = await runItem(CTX, it, deps(a, model([U({ ...D, adults: 2, children: 0, room_type: 'jacuzzi-studio' })])));
  const f = run.finishes.at(-1);
  check(!run.outcome.error && msgs(f).length > 0, `F a conflict is never silence (${run.outcome.error} ${msgs(f).length})`);
  const j = cards(f).find((x) => x.payload.room_card === 'jacuzzi-studio');
  check(!!j && total(j) === '715', `F the calendar's 715 goes (${j && total(j)} — ${bodies(f)})`);
  check((f?.tags_add ?? []).includes('price_conflict') && /650/.test(f?.note ?? '') && /715/.test(f?.note ?? ''), `F reception's alert: the tag and both prices in the note (${f?.note})`);
}
{
  const a = adapter();
  const it = item(['من 20/12/2026 إلى 21/12/2026 شخصين', 'ليش السعر زاد؟ الموظف قال لي 650'], { team_texts: ['الاستديو بجاكوزي 650 ريال لليلة'] });
  const run = await runItem(CTX, it, deps(a, model([U({ ...D, adults: 2, children: 0, room_type: 'jacuzzi-studio' }), U({ intents: ['price_question'], topics: ['price'] })])));
  const f = run.finishes.at(-1);
  check(f?.state === 'human' && f?.reason === 'price_objection', `F the guest objects to the changed price → the team, price_objection (${f?.state} ${f?.reason})`);
  check(!/\d{3}/.test(bodies(f)), `F … with no new price, no negotiation (${bodies(f)})`);
}
{
  // an objection with no team price in the conversation is not price_objection (the price flow continues)
  const a = adapter();
  const run = await runItem(CTX, item(['من 20/12/2026 إلى 21/12/2026 شخصين', 'غالي']), deps(a, model([U({ ...D, adults: 2, children: 0 }), U({ intents: ['price_question'], topics: ['price'] })])));
  check(run.finishes.at(-1)?.reason !== 'price_objection', `F «غالي» with no team price → not the objection hand-off (${run.finishes.at(-1)?.reason})`);
}

// ── G. a visitor asks the breakfast price → the Settings' fact, the same for guests and visitors ──
{
  const seen = [];
  const a = adapter();
  const m = model([U({ kind: 'hotel_question', intents: ['facility_question'], topics: ['breakfast'] })], seen);
  const run = await runItem(CTX, item(['كم سعر الفطور لغير النزلاء؟']), deps(a, m));
  const fact = breakfastLine('bf_fact', bf, 'ar', sarText);
  const S = seen.join(" ");
  check(!run.outcome.error && S.includes("fee-breakfast") && S.includes(fact), `G the breakfast fact from the Settings reaches the reply (${run.outcome.error})`);
  check(fact.includes('السعر نفسه لنزلاء الفندق ولغير النزلاء') && fact.includes('20 ريالًا'), `G … the same price for visitors (${fact})`);
  check(run.finishes.at(-1)?.state !== 'human', `G answered, not handed off (${run.finishes.at(-1)?.state} ${run.finishes.at(-1)?.reason})`);
}

// ── H. other Settings → other amounts (nothing typed in the code) ──
{
  const fees = { breakfast: { adult: 35, child_tiers: [{ price: 0, max_age: 4 }, { price: 15, max_age: 10 }] }, extra_bed_per_night: 50 };
  const a = adapter(fees);
  const run = await runItem(ctxOf(fees), item(['من 20/12/2026 إلى 21/12/2026 شخصين']), deps(a, model([U({ ...D, adults: 2, children: 0 })])));
  const b = bodies(run.finishes.at(-1));
  check(b.includes('• البالغ: 35 ريالًا') && b.includes('• الأطفال حتى 4 سنوات: مجانًا') && b.includes('• الأطفال حتى 10 سنوات: 15 ريالًا') && b.includes('• فوق 10 سنوات: سعر البالغ') && !b.includes('20 ريالًا'), `H the Settings' amounts, never typed ones (${b})`);
  const runNo = await runItem(ctxOf(null), item(['من 20/12/2026 إلى 21/12/2026 شخصين']), deps(adapter(), model([U({ ...D, adults: 2, children: 0 })])));
  check(!/• البالغ|سعر الإفطار في اليوم/.test(bodies(runNo.finishes.at(-1))), 'H no breakfast Settings → no breakfast price at all');
}

if (fails.length) {
  console.error(`hub-price-flow-check: ${fails.length} of ${n} failed`);
  for (const f of fails) console.error(`  ✗ ${f}`);
  process.exit(1);
}
console.log(`hub-price-flow-check: ${n} checks passed`);
