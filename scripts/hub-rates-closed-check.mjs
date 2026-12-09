// Guest Hub — a stay without a dated rate (Ahmed, 9 Dec 2026 — DECISIONS.md 2026-12-09 «No price without a dated rate»).
// OFFLINE and fast (FAST_CHECKS): the REAL engine with the model stubbed and the inventory adapter answering as quote_stay
// does once «الأساسي» no longer prices a night (prices false, reason no_rate) — nothing stored, nothing sent, no model called:
//   A. the adapter: quote_stay's no_rate answer is «not bookable, no_rate» — never a price;
//   B. a stay in 2028 (no dated rate on any type) → «لم تُفتح أسعار هذه التواريخ بعد.» (copy.md, Ahmed's wording), no price,
//      no room card, no booking link, then the usual hand-off notice and the team (T55); Arabic and English;
//   C. one type priced and another not → the priced card goes (the rule needs EVERY type without a rate);
//   D. the copy: text.generated.json carries Ahmed's two lines word for word.
//   node scripts/hub-rates-closed-check.mjs
import { readFileSync } from 'node:fs';
import { runItem } from '../supabase/functions/_shared/hub/eval.ts';
import { quoteResult } from '../supabase/functions/_shared/hub/adapter/index.ts';
import { longDate } from '../supabase/functions/booking-request/email.ts';
import { sarText } from '../supabase/functions/booking-request/rules.ts';
import { CONTENT, claimFor, knowledgeFor } from './hub-fixtures-lib.mjs';

let n = 0;
const fails = [];
const check = (ok, msg) => {
  n++;
  if (!ok) fails.push(msg);
};
const TEXT = JSON.parse(readFileSync(new URL('../supabase/functions/_shared/hub/text.generated.json', import.meta.url), 'utf8')).copy;

// ── A ──
{
  const r = quoteResult({ ok: true, prices: false, instant: false, reason: 'no_rate', limits: {} });
  check(r.kind === 'not_bookable' && r.reason === 'no_rate', `A quote_stay no_rate → not_bookable no_rate (${JSON.stringify(r)})`);
}

// ── D ──
check(TEXT.rates_closed?.ar === 'لم تُفتح أسعار هذه التواريخ بعد.' && TEXT.rates_closed?.en === "Rates for these dates aren't open yet.", `D the line word for word (${JSON.stringify(TEXT.rates_closed)})`);

const ROOMS = [['king-room', 'غرفة بسرير كينج', 'King Room'], ['balcony-room', 'غرفة مع بلكونة', 'Room with Balcony'], ['one-bedroom-suite', 'جناح بغرفة وصالة', 'One-Bedroom Suite']]
  .map(([key, ar, en], i) => ({ branch: 'shafa-road', key, name_ar: ar, name_en: en, size_m2: 40, bed_ar: 'سرير كينج', bed_en: 'King bed', capacity: 2, extra_beds_max: 0, bookable: true, sort: i + 1 }));
/** priced: the room types that still have a dated rate on every night (none for 2028) */
function adapter(priced = []) {
  const calls = [];
  return {
    calls,
    source: 'fixture',
    roomTypes: async (br) => (br === 'shafa-road' ? ROOMS : []),
    fromPrice: async () => null,
    quote: async (s) => {
      calls.push(s);
      if (!priced.includes(s.room_type)) return quoteResult({ ok: true, prices: false, instant: false, reason: 'no_rate', limits: {} });
      return { kind: 'quote', total: 420, base_total: null, instant: true, reason: null, nights: [], offer: null, promo: null };
    },
    book: async () => ({ kind: 'not_bookable', reason: 'test' }),
  };
}
const U = (o = {}) => ({ kind: 'booking', sensitive: null, ack_only: false, intents: ['stay_booking'], topics: ['booking_new'], new_topic_hint: null, branch: null, check_in: null, check_out: null,
  nights: null, dates_text: null, dates_calendar: null, room_type: null, breakfast: null, adults: null, children: null, child_ages: null, extra_beds: null, rooms_count: null,
  guest_name: null, booking_ref: null, language: 'ar', complaint: false, confidence: { kind: 0.95, intents: 0.95 }, ...o });
const model = (u) => async (c) => {
  if (c.layer === 'understand' || c.layer === 'tag') return { ok: true, text: JSON.stringify(u), input_tokens: 10, output_tokens: 5, latency_ms: 1 };
  if (c.layer === 'compose') return { ok: true, text: JSON.stringify({ reply: 'تفضّل.', used_card_ids: [], unanswered: [] }), input_tokens: 10, output_tokens: 5, latency_ms: 1 };
  return { ok: false, text: '', input_tokens: 0, output_tokens: 0, latency_ms: 1, error: 'other' };
};
const base = claimFor({ id: 'rc', unit: 'shafa-road', language: 'ar', messages: ['x'] });
const CTX = { unit: { ...base.unit, skills: ['shared_knowledge', 'stay_services', 'room_booking'] }, channel: base.channel, licences: base.licences, topics: base.topics,
  forbidden: base.forbidden, fees: { breakfast: { adult: 20, child_tiers: [{ price: 0, max_age: 6 }] }, extra_bed_per_night: 50 }, today: '2027-01-05',
  settings: { ...base.settings, show_prices: true, instant_booking: true, limits: { max_nights: 90, same_day_cutoff: '23:45' } } };
const clock = Date.parse('2027-01-05T09:00:00Z');
const deps = (a, m) => ({ model: m, knowledge: async (u, t, L, b) => knowledgeFor(u, t, L, b), offers: async () => [], adapter: a, content: CONTENT,
  longDate: (iso, L) => longDate(CONTENT, iso, L), sarText: (x, L) => sarText(x, L), covers: async () => ({}), now: () => clock });
const item = (messages, language = 'ar') => ({ key: 'rc', unit_key: 'shafa-road', language, messages, context: {}, expect: { action: 'conversation', steps: [] } });
const msgs = (f) => f?.messages ?? [];
const bodies = (f) => msgs(f).map((m) => m.body ?? '').join('\n');
const STAY = { branch: 'shafa-road', arrival_text: '10/02/2028', departure_text: '12/02/2028', adults: 2, children: 0, breakfast: 'without' };

// ── B ──
for (const L of ['ar', 'en']) {
  const a = adapter();
  const text = L === 'en' ? 'I want to book Shafa Road from 10/02/2028 to 12/02/2028 for two' : 'أبغى أحجز في الشفا من 10/02/2028 إلى 12/02/2028 شخصين';
  const run = await runItem(CTX, item([text], L), deps(a, model(U({ ...STAY, language: L }))));
  const f = run.finishes.at(-1);
  const all = bodies(f);
  check(!run.outcome.error, `B ${L} no error (${run.outcome.error})`);
  check(a.calls.some((s) => s.check_in === '2028-02-10' && s.check_out === '2028-02-12'), `B ${L} the 2028 stay was quoted (${JSON.stringify(a.calls.slice(0, 1))})`);
  check(all.includes(TEXT.rates_closed[L]), `B ${L} «${TEXT.rates_closed[L]}» sent (${all})`);
  check(!msgs(f).some((m) => typeof m.payload?.room_card === 'string'), `B ${L} no room card`);
  check(!/\d+\s*(ريال|SAR)|SAR\s*\d|الإجمالي|Total/.test(all), `B ${L} no price (${all})`);
  check(!/\/booking\//.test(all), `B ${L} no booking link`);
  check(f?.state === 'human', `B ${L} then the team (${f?.state} ${f?.reason})`);
  check(all.indexOf(TEXT.rates_closed[L]) >= 0 && all.indexOf(TEXT.handoff[L]) > all.indexOf(TEXT.rates_closed[L]), `B ${L} the rates line, then the usual hand-off notice (${all})`);
  check((run.transitions ?? f?.transitions ?? []).length === 0 || JSON.stringify(run).includes('T55'), `B ${L} T55 recorded`);
}

// ── C ──
{
  const a = adapter(['king-room']);
  const run = await runItem(CTX, item(['أبغى أحجز في الشفا من 10/02/2028 إلى 12/02/2028 شخصين']), deps(a, model(U(STAY))));
  const f = run.finishes.at(-1);
  check(!bodies(f).includes(TEXT.rates_closed.ar), `C one type still priced → no rates line (${bodies(f)})`);
  check(msgs(f).some((m) => m.payload?.room_card === 'king-room'), 'C … its card is sent');
}

console.log(`${n} checks`);
if (fails.length) {
  console.log(`FAIL (${fails.length})`);
  for (const f of fails) console.log('  - ' + f);
  process.exit(1);
}
console.log('✓ hub rates-closed checks passed (a stay without a dated rate: the line, no price, the team)');
