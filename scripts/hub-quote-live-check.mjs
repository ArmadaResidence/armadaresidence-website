// Guest Hub — room prices only from the LIVE rate calendar (Ahmed, 30 Nov 2026 — HAEDR, Shafa Road: the cards quoted
// 250 / 300 / 330 for the night of 9 Dec at 03:01 were the calendar of that moment; the December rates and breakfast changed
// at 18:43–19:18 the same day, and a stored quote was shown again whatever its age; DECISIONS.md 2026-11-30). OFFLINE and
// fast (FAST_CHECKS): the REAL engine with the model stubbed and the inventory adapter as the calendar — nothing stored,
// nothing sent, no model called.
//   1. HAEDR's case: Shafa Road, 9 → 10 Dec, two adults and a child of one, with breakfast → the adapter (quote_stay) is
//      asked for those exact dates, each room type, breakfast «with», the two adults, the child and its age; each card shows
//      the adapter's total exactly (King 210 + breakfast 2 × 20 = 250; the child up to 6 free) — the engine never computes
//      a price itself;
//   2. a stored quote is used again only while it is younger than QUOTE_FRESH_MS (10 minutes): «غرف أخرى» 11 minutes later
//      → every card quoted again from the changed calendar (never the old figure); 5 minutes later → the stored cards;
//   3. another breakfast choice or other guests → quoted again at once (quoteFresh compares the quote's key);
//   4. the summary always re-quotes the chosen type (the price the guest confirms is the calendar's).
//   node scripts/hub-quote-live-check.mjs
import { runItem } from '../supabase/functions/_shared/hub/eval.ts';
import { QUOTE_FRESH_MS, quoteFresh, quoteKey } from '../supabase/functions/_shared/hub/booking.ts';
import { longDate } from '../supabase/functions/booking-request/email.ts';
import { sarText } from '../supabase/functions/booking-request/rules.ts';
import { CONTENT, claimFor, knowledgeFor } from './hub-fixtures-lib.mjs';

let n = 0;
const fails = [];
const check = (ok, msg) => {
  n++;
  if (!ok) fails.push(msg);
};

// the calendar: room rate per night (the dashboard's rate_overrides / base rate) + breakfast 20 per adult per night,
// children up to 6 free, 10 up to 12 (Settings since 30 Nov 2026, a management decision) — what quote_stay returns
const ROOMS = [
  ['king-room', 'غرفة بسرير كينج', 'King Room', 35, 2, 0], ['balcony-room', 'غرفة مع بلكونة', 'Room with Balcony', 45, 2, 1], ['jacuzzi-studio', 'استديو بجاكوزي', 'Studio with Jacuzzi', 40, 2, 0],
  ['one-bedroom-suite', 'جناح بغرفة وصالة', 'One-Bedroom Suite', 45, 2, 1],
].map(([key, ar, en, size, cap, beds], i) => ({ branch: 'shafa-road', key, name_ar: ar, name_en: en, size_m2: size, bed_ar: 'سرير كينج', bed_en: 'King bed', capacity: cap, extra_beds_max: beds, bookable: true, sort: i + 1 }));
const calendar = { 'king-room': 210, 'balcony-room': 210, 'jacuzzi-studio': 225, 'one-bedroom-suite': 225 };
const breakfast = { adult: 20, tiers: [{ max_age: 6, price: 0 }, { max_age: 12, price: 10 }] };
function adapter() {
  const calls = [];
  return {
    calls,
    source: 'fixture',
    roomTypes: async (b) => (b === 'shafa-road' ? ROOMS : []),
    fromPrice: async () => null,
    quote: async (s) => {
      calls.push(s);
      const nights = Math.round((Date.parse(s.check_out) - Date.parse(s.check_in)) / 86400000);
      const kids = s.breakfast === 'with' ? (s.child_ages ?? []).reduce((a, age) => a + (breakfast.tiers.find((t) => age <= t.max_age)?.price ?? breakfast.adult), 0) : 0;
      const total = (calendar[s.room_type] ?? 0) * nights + (s.breakfast === 'with' ? (breakfast.adult * s.adults + kids) * nights : 0);
      return { kind: 'quote', total, base_total: null, instant: true, reason: null, nights: [], offer: null, promo: null };
    },
    book: async () => ({ kind: 'not_bookable', reason: 'test' }),
  };
}
const U = (o = {}) => ({ kind: 'booking', sensitive: null, ack_only: false, intents: ['stay_booking'], topics: ['booking_new'], new_topic_hint: null, branch: null, check_in: null, check_out: null,
  nights: null, dates_text: null, dates_calendar: null, room_type: null, breakfast: null, adults: null, children: null, child_ages: null, extra_beds: null, rooms_count: null,
  guest_name: null, booking_ref: null, language: 'ar', complaint: false, confidence: { kind: 0.95, intents: 0.95 }, ...o });
function model(script) {
  const q = [...script];
  return async (c) => {
    if (c.layer === 'understand' || c.layer === 'tag') return { ok: true, text: JSON.stringify(q.shift() ?? U()), input_tokens: 10, output_tokens: 5, latency_ms: 1 };
    if (c.layer === 'compose') return { ok: true, text: JSON.stringify({ reply: 'تفضّل.', used_card_ids: [], unanswered: [] }), input_tokens: 10, output_tokens: 5, latency_ms: 1 };
    return { ok: false, text: '', input_tokens: 0, output_tokens: 0, latency_ms: 1, error: 'other' };
  };
}
const base = claimFor({ id: 'q30', unit: 'shafa-road', language: 'ar', messages: ['x'] });
const CTX = { unit: { ...base.unit, skills: ['shared_knowledge', 'stay_services', 'room_booking'] }, channel: base.channel, licences: base.licences, topics: base.topics, forbidden: base.forbidden,
  today: '2026-11-30', settings: { ...base.settings, show_prices: true, instant_booking: true, limits: { max_nights: 90, same_day_cutoff: '23:45' } } };
let clock = Date.parse('2026-11-30T00:01:00Z');
const deps = (a, m) => ({ model: m, knowledge: async (u, t, L, b) => knowledgeFor(u, t, L, b), offers: async () => [], adapter: a, content: CONTENT,
  longDate: (iso, L) => longDate(CONTENT, iso, L), sarText: (x, L) => sarText(x, L), covers: async () => ({}), now: () => clock });
const item = (messages) => ({ key: 'q30', unit_key: 'shafa-road', language: 'ar', messages, context: {}, expect: { action: 'conversation', steps: [] } });
const cards = (f) => (f?.messages ?? []).filter((m) => typeof m.payload?.room_card === 'string');
const total = (m) => /الإجمالي: (\d+)/.exec(m.body)?.[1];
const D = { arrival_text: '9/12/2026', departure_text: '10/12/2026' };

// ── 1. HAEDR's case: the adapter asked for the exact stay, every card = the calendar's total ──
{
  const a = adapter();
  const m = model([U(), U({ ...D, room_type: null }), U({ adults: 2, children: 1 }), U({ child_ages: [1] })]);
  const run = await runItem(CTX, item(['أبغى أحجز', 'تاريخ الوصول 9/12/2026 تاريخ المغادرة 10/12/2026', 'شخصين و طفل', 'مع الإفطار', 'عمره سنة']), deps(a, m));
  const f = run.finishes;
  const last = f[f.length - 1];
  const c = cards(last);
  check(!run.outcome.error, `1 no error (${run.outcome.error})`);
  check(c.length === 3, `1 three cards (${c.length})`);
  // the price flow (Ahmed, 6 Dec 2026): the room-only cards first (no child ages asked of quote_stay), then — breakfast chosen,
  // the age given — every card quoted again with breakfast
  const q0 = a.calls.filter((s) => s.room_type && s.breakfast === 'without');
  check(q0.length >= 3 && q0.every((s) => s.child_ages === null), `1 the first quote is the room alone (${q0.length})`);
  const q = a.calls.filter((s) => s.room_type && s.breakfast === 'with');
  check(q.length >= 3 && q.every((s) => s.branch === 'shafa-road' && s.check_in === '2026-12-09' && s.check_out === '2026-12-10' && s.breakfast === 'with' && s.adults === 2 && s.children === 1 && JSON.stringify(s.child_ages) === '[1]'),
    `1 quote_stay asked for 9 → 10 Dec, breakfast «with», 2 adults, 1 child of 1 (${JSON.stringify(q[0])})`);
  const byRoom = Object.fromEntries(c.map((x) => [x.payload.room_card, total(x)]));
  // (2 Jan 2027, Ahmed: three guests — the types whose guests and extra beds fit them all come first)
  check(c[0]?.payload.room_card !== 'king-room' && byRoom['king-room'] === '250' && byRoom['balcony-room'] === '250' && byRoom['one-bedroom-suite'] === '265',
    `1 the cards = the calendar: Balcony 250, One-Bedroom Suite 265, King 250 — breakfast 20 × 2 adults, the child of one free (${JSON.stringify(byRoom)})`);
  check(c.every((x) => /من الأربعاء 9 ديسمبر 2026/.test(x.body) && /ليلة واحدة/.test(x.body) && /مع الإفطار/.test(x.body)), '1 each card states the dates with the weekday, the nights and breakfast');

}

// the pure rule
{
  const key = quoteKey({ check_in: '2026-12-09', check_out: '2026-12-10', adults: 2, children: 1, child_ages: [1], breakfast: 'with', branch: 'shafa-road' });
  const at = '2026-11-30T00:01:00.000Z';
  const t0 = Date.parse(at);
  check(quoteFresh({ at, key }, key, t0 + 5 * 60_000), '2 a quote 5 minutes old with the same stay → used again');
  check(!quoteFresh({ at, key }, key, t0 + QUOTE_FRESH_MS + 1), '2 a quote older than 10 minutes → quoted again from the calendar');
  check(!quoteFresh({ at, key }, key, t0 + 18 * 3600_000), "2 HAEDR's 03:01 quote at 21:00 → quoted again (never the old 250 / 300 / 330)");
  const other = quoteKey({ check_in: '2026-12-09', check_out: '2026-12-10', adults: 2, children: 1, child_ages: [1], breakfast: 'without', branch: 'shafa-road' });
  check(!quoteFresh({ at, key }, other, t0 + 60_000), '3 another breakfast choice → quoted again at once');
  check(!quoteFresh(null, key, t0), '3 no stored quote → quoted');
  check(!quoteFresh({ at: 'x', key }, key, t0), '3 an unreadable time → quoted');
}

// ── 2b. the engine: «غرف أخرى» on a stored quote — older than 10 minutes → every card quoted again from the changed calendar;
// (2 Jan 2027: for three guests the studio is the fourth card — the types that take them all first)
// 5 minutes → the stored cards (no new quote). The calendar and the clock move right after the first cards went (covers()) ──
async function moreAfter(minutes) {
  clock = Date.parse('2026-11-30T00:01:00Z');
  Object.assign(calendar, { 'king-room': 210, 'balcony-room': 210, 'jacuzzi-studio': 225, 'one-bedroom-suite': 225 });
  const a = adapter();
  let moved = false;
  const d = deps(a, model([U(), U({ ...D }), U({ adults: 2, children: 1 }), U({ child_ages: [1] })]));
  let sends = 0;
  d.covers = async () => {
    // the price flow: the room-only cards first, the cards with breakfast second — the calendar moves after the second
    if (!moved && ++sends === 2) {
      moved = true;
      calendar['jacuzzi-studio'] = 240;
      calendar['king-room'] = 230;
      clock += minutes * 60_000;
    }
    return {};
  };
  const run = await runItem(CTX, item(['أبغى أحجز', 'تاريخ الوصول 9/12/2026 تاريخ المغادرة 10/12/2026', 'شخصين و طفل', 'مع الإفطار', 'عمره سنة', '[tap:more]']), d);
  return { run, a };
}
{
  const { run, a } = await moreAfter(11);
  const f = run.finishes;
  const more = cards(f[5]);
  check(!run.outcome.error && more.length >= 1, `2b «غرف أخرى» 11 minutes later sends the next cards (${run.outcome.error ?? more.length})`);
  const one = more.find((x) => x.payload.room_card === 'jacuzzi-studio');
  check(!!one && total(one) === '280', `2b … quoted again from the live calendar: Studio with Jacuzzi 240 + 40 = 280, not the stored 265 (${one && total(one)})`);
  check(a.calls.filter((s) => s.room_type === 'jacuzzi-studio').length >= 2, '2b quote_stay asked again for the stay');
}
{
  const { run, a } = await moreAfter(5);
  const f = run.finishes;
  const more = cards(f[5]);
  const one = more.find((x) => x.payload.room_card === 'jacuzzi-studio');
  check(!!one && total(one) === '265', `2b «غرف أخرى» 5 minutes later → the stored quote (265) (${one && total(one)})`);
  check(a.calls.filter((s) => s.room_type === 'jacuzzi-studio' && s.breakfast === 'with').length === 1, '2b … and no second quote');
}

// ── 4. a price the team already sent is never contradicted (Ahmed, 30 Nov 2026 — Abdulmalik, Airport Road: the team sent
// «غرفة بسرير كينج: الإجمالي 1,810 ريال», the assistant then drafted 1,740 for the same stay) ──
{
  const { teamPrices, contradictsTeam } = await import('../supabase/functions/_shared/hub/booking.ts');
  const staffText = 'أهلًا بك، ونعتذر عن تأخر الرد. لإقامتك من الخميس 17 ديسمبر إلى الخميس 24 ديسمبر (7 ليالٍ) لشخصين مع الإفطار:\nغرفة بسرير كينج: الإجمالي 1,810 ريال شامل الضريبة والإفطار.\nوالإلغاء مجاني حتى الساعة 2 ظهرًا يوم الوصول.';
  check(JSON.stringify(teamPrices([staffText])) === '[1810]', `4 the team's price read from its text: 1,810 (never the 2 of «2 ظهرًا», never the 7 nights) (${JSON.stringify(teamPrices([staffText]))})`);
  check(JSON.stringify(teamPrices(['السعر ٢٥٠ ريالًا لليلة', 'Total SAR 1,740', 'السعر 300 ر.س'])) === '[250,300,1740]', '4 Arabic-Indic digits, «ريالًا», «SAR 1,740», «ر.س»');
  check(!contradictsTeam([1740], []) && contradictsTeam([1740], [1810]) && !contradictsTeam([1810], [1810]), '4 no team price → free; 1,740 against the team\'s 1,810 → contradicts; the same → not');

  Object.assign(calendar, { 'king-room': 210, 'balcony-room': 210, 'jacuzzi-studio': 225, 'one-bedroom-suite': 225 });
  clock = Date.parse('2026-11-30T00:01:00Z');
  const run = async (texts) => {
    const a = adapter();
    const d = deps(a, model([U({ ...D, adults: 2, children: 0, breakfast: 'with' })]));
    const it = { ...item(['تاريخ الوصول 9/12/2026 تاريخ المغادرة 10/12/2026 شخصين مع الإفطار']), context: { team_texts: texts } };
    return (await runItem(CTX, it, d)).finishes[0];
  };
  // 6 Dec 2026 (Ahmed — replaces the block of 30 Nov 2026, which left the guest with nothing): the calendar's price goes,
  // reception gets the conflict in the dashboard (an internal note with both prices, the tag «تعارض سعر»)
  const f1 = await run(['غرفة بسرير كينج: الإجمالي 260 ريال شامل الضريبة والإفطار.']);
  check(cards(f1).length === 3 && f1?.state === 'quoted', `4 the team sent 260, the calendar gives 250 → the calendar's cards still go, never silence (${cards(f1).length} ${f1?.state})`);
  check((f1?.tags_add ?? []).includes('price_conflict') && /260 ريالًا/.test(f1?.note ?? '') && /250 ريالًا/.test(f1?.note ?? ''), `4 … and reception gets the alert: the tag and a note with both prices (${f1?.note})`);
  check(f1?.price_conflict && JSON.stringify(f1.price_conflict.team) === '[260]', '4 … recorded on the finish');
  const f2 = await run(['الأسعار: كينج 250 ريال، بلكونة 250 ريال، استديو بجاكوزي 265 ريال']);
  check(cards(f2).length === 3 && !(f2?.tags_add ?? []).includes('price_conflict'), `4 the team's prices = the calendar's → the cards go, no alert (${cards(f2).length})`);
  const f3 = await run([]);
  check(cards(f3).length === 3, '4 no team price in the conversation → the calendar\'s cards as before');
}

// ── 1 Dec 2026 (Ahmed): the engine's dates confirmation (no Hijri, no year this year) and the after-midnight question ──
{
  const ctx1 = { ...CTX, today: '2026-12-01' };
  const a = adapter();
  // «الليلة» at 02:30 Riyadh on Tuesday 1 Dec → «هل وصولك الآن، أم مساء اليوم الثلاثاء 1 ديسمبر؟» + «أصل الآن» / «مساء اليوم»
  clock = Date.parse('2026-11-30T23:30:00Z');
  let run = await runItem(ctx1, item(['أبغى غرفة الليلة لليلة واحدة']), deps(a, model([U({ arrival_text: 'الليلة', nights: 1, branch: 'shafa-road' })])));
  let m = run.finishes.at(-1)?.messages ?? [];
  const q = m.find((x) => /مساء اليوم/.test(x.body ?? ''));
  check(q?.body.split(String.fromCharCode(10)).at(-1) === 'هل وصولك الآن، أم مساء اليوم الثلاثاء 1 ديسمبر؟', `night: the question (${JSON.stringify(m.map((x) => x.body))})`);
  check(JSON.stringify(q?.payload?.buttons) === JSON.stringify([{ id: 'hubn:now', title: 'أصل الآن' }, { id: 'hubn:evening', title: 'مساء اليوم' }]), `night: the two buttons (${JSON.stringify(q?.payload)})`);
  // «أصل الآن» tapped → the team, reason arrive_now
  run = await runItem(ctx1, { ...item(['أبغى غرفة الليلة لليلة واحدة', '[button:hubn:now]']) }, deps(adapter(), model([U({ arrival_text: 'الليلة', nights: 1, branch: 'shafa-road' })])));
  const fN = run.finishes.at(-1);
  check(fN?.state === 'human' && fN?.reason === 'arrive_now', `«أصل الآن» → the team, arrive_now (${fN?.state} ${fN?.reason})`);
  // «مساء اليوم» typed → check-in today, the booking continues (never the team)
  run = await runItem(ctx1, item(['أبغى غرفة الليلة لليلة واحدة', 'مساء اليوم']), deps(adapter(), model([U({ arrival_text: 'الليلة', nights: 1, branch: 'shafa-road' })])));
  const fE = run.finishes.at(-1);
  check(fE?.state !== 'human' && run.finishes.some((f) => f.draft?.fields?.check_in === '2026-12-01' || f.draft_patch?.fields?.check_in === '2026-12-01' || JSON.stringify(f).includes('"check_in":"2026-12-01"')), `«مساء اليوم» typed → check-in today, no hand-off (${fE?.state} ${fE?.reason})`);
  // the same at 14:00 → the dates confirmation: Gregorian only, no year
  clock = Date.parse('2026-12-01T11:00:00Z');
  run = await runItem(ctx1, item(['أبغى غرفة من بكرة لليلتين']), deps(adapter(), model([U({ arrival_text: 'بكرة', nights: 2, branch: 'shafa-road' })])));
  m = run.finishes.at(-1)?.messages ?? [];
  const cf = m.find((x) => /للتأكيد/.test(x.body ?? ''));
  check(cf?.body.split(String.fromCharCode(10)).at(-1) === 'للتأكيد: إقامتك من الأربعاء 2 ديسمبر إلى الجمعة 4 ديسمبر، ليلتان. هل هذا صحيح؟', `confirm: Gregorian only, no year (${JSON.stringify(m.map((x) => x.body))})`);
  clock = Date.parse('2026-11-30T00:01:00Z');
}

if (fails.length) {
  console.error(`hub-quote-live-check: ${fails.length} of ${n} failed`);
  for (const f of fails) console.error(`  ✗ ${f}`);
  process.exit(1);
}
console.log(`hub-quote-live-check: ${n} checks passed`);
