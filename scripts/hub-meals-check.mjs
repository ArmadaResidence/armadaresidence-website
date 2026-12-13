// Guest Hub — meal plans in the chat (Ahmed, 7 Dec 2026 — DECISIONS.md 2026-12-07 «Guest Hub: meal plans in the chat").
// OFFLINE and fast (FAST_CHECKS): the REAL engine with the model stubbed and the inventory adapter as the dashboard's data —
// nothing stored, nothing sent, no model called. The adapter below prices the meals the way public.price_meals does (each meal
// night by night at the price in effect that night, the child tiers, the plan's discount) so the totals can be checked; the
// database itself is checked by supabase/tests/guest_hub_meal_plans.sql and the live comparison by
// scripts/hub-meals-accuracy.mjs. Cases:
//   A. a 2026 stay (breakfast the only plan offered) → the approved breakfast flow of 6 Dec 2026 exactly, no plan list;
//   B. a 2027 stay → the room alone first, then every plan the form offers with its price per night and «بدون وجبات» (six
//      choices → a WhatsApp list with «اختر الخطة»);
//   C. a plan picked (half board) → the total with it, quote_stay asked with the plan's code as the form sends it;
//   D. full board with children of 4, 9 and 14 → the ages asked once, then the total by the tiers; = the form's total;
//   E. a branch where plans are switched off → never offered; three choices → reply buttons;
//   F. a plan with a discount → the discounted price per night and total;
//   G. a stay across 31 Dec → lunch / dinner unpriced on 31 Dec → breakfast only → the approved flow, 20 + 25;
//   H. a plan typed («نصف إقامة»، "full board"، «مع الغداء») → that plan; unclear («مع وجبات») → the options once, then the team;
//   I. the guest declines meals → never quoted with a plan, the summary says «الوجبات: بدون وجبات»;
//   J. the booking carries the plan: the summary names it, the draft keeps breakfast with + the code, the WhatsApp
//      confirmation's {{6}} reads «room — plan» (the existing variable);
//   K. a lunch or dinner price asked outside a stay → reception (meal_price), never a price; breakfast keeps its fact;
//   L. the pure helpers: matchPlan, planChoices, plansFromQuote, the form's arguments = the assistant's;
//   N. seasonal meals (13 Dec 2026): a plan added in the dashboard offered and matched by its own names; a closed plan never;
//   O. event meals (13 Dec 2026, session 2): offered once after the meal choice only while the switch is on, added / declined
//      by id or typed, priced into the total and named in the summary, the ages asked with children; never to a visitor.
//   node scripts/hub-meals-check.mjs
import { readFileSync } from 'node:fs';
import { runItem } from '../supabase/functions/_shared/hub/eval.ts';
import { mealEff } from '../supabase/functions/_shared/hub/booking.ts';
import { matchPlan, namedPlan, offered, planButtonForText, planChoices, plansFromQuote, legacy } from '../supabase/functions/_shared/hub/meals.ts';
import { turnFlags } from '../supabase/functions/_shared/hub/context.ts';
import { waParams } from '../supabase/functions/booking-request/whatsapp.ts';
import { longDate } from '../supabase/functions/booking-request/email.ts';
import { sarText } from '../supabase/functions/booking-request/rules.ts';
import { CONTENT, claimFor, knowledgeFor } from './hub-fixtures-lib.mjs';

let n = 0;
const fails = [];
const check = (ok, msg) => {
  n++;
  if (!ok) fails.push(msg);
};

// ── the dashboard's data (the meal_plans migration's seed: plans, names, dated prices, tiers) ──
const PLAN_ROWS = [
  ['room_only', 'الغرفة فقط', 'Room only', []], ['bed_and_breakfast', 'شامل الإفطار', 'Breakfast included', ['breakfast']],
  ['half_board', 'نصف إقامة', 'Half board', ['breakfast', 'dinner']], ['full_board', 'إقامة كاملة', 'Full board', ['breakfast', 'lunch', 'dinner']],
  ['lunch_only', 'الغداء فقط', 'Lunch only', ['lunch']], ['dinner_only', 'العشاء فقط', 'Dinner only', ['dinner']],
];
const PRICES = { breakfast: [['2026-01-01', 20], ['2027-01-01', 25]], lunch: [['2027-01-01', 55]], dinner: [['2027-01-01', 60]] };
const TIERS = [{ max_age: 6, pct: 0 }, { max_age: 12, pct: 50 }];
const r2 = (x) => Math.round(x * 100) / 100;
const rowsOf = (opts) => [...PLAN_ROWS, ...(opts?.extra ?? [])];
const mealPrice = (meal, day, opts) => ({ ...PRICES, ...(opts?.prices ?? {}) }[meal] ?? []).filter(([d]) => d <= day).map(([, p]) => p).at(-1) ?? null;
const childPrice = (p, age) => r2((p * (TIERS.find((t) => age <= t.max_age)?.pct ?? 100)) / 100);
const nightsOf = (ci, co) => {
  const out = [];
  for (let t = Date.parse(`${ci}T00:00:00Z`); t < Date.parse(`${co}T00:00:00Z`); t += 86400000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
};
/** public.price_meals, as the SQL does it */
function priceMeals(code, ci, co, adults, kids, ages, opts) {
  const row = rowsOf(opts).find((x) => x[0] === code);
  // 13 Dec 2026: a period closes a plan for the stay (internal.meal_plan_open_for_stay → reason 'closed')
  const closed = (opts.closed ?? []).includes(code);
  const enabled = code === 'room_only' || (!(opts.off ?? []).includes(code) && !closed);
  const disc = opts.discount?.[code] ?? 0;
  const needsAges = row[3].length > 0 && kids > 0 && (ages ?? []).length !== kids;
  const nights = nightsOf(ci, co);
  let total = 0;
  let unpriced = false;
  let uniform = true;
  for (const meal of row[3]) {
    const ps = nights.map((d) => mealPrice(meal, d, opts));
    if (ps.some((p) => p === null)) unpriced = true;
    if (new Set(ps).size > 1) uniform = false;
    if (unpriced || needsAges) continue;
    const a = ps.reduce((s, p) => s + p, 0) * adults;
    const c = ps.reduce((s, p) => s + (ages ?? []).reduce((x, age) => x + childPrice(p, age), 0), 0);
    total += r2((a + c) * (100 - disc) / 100);
  }
  const ok = enabled && !unpriced;
  return { plan: code, name_ar: row[1], name_en: row[2], meals: row[3], sort: rowsOf(opts).indexOf(row), ok, reason: closed ? 'closed' : !enabled ? 'off' : unpriced ? 'unpriced' : null,
    needs_ages: needsAges, discount_pct: disc || null, meals_total: unpriced || needsAges ? null : r2(total),
    per_night: uniform && !unpriced && !needsAges ? r2(total / nights.length) : null };
}
/** public.meal_plans_quote */
function mealPlansQuote(p, opts) {
  const plans = rowsOf(opts).filter((x) => x[0] === 'room_only' || !(opts.off ?? []).includes(x[0]))
    .map((x) => priceMeals(x[0], p.p_check_in, p.p_check_out, p.p_adults, p.p_children, p.p_children_ages, opts));
  return { ok: true, prices: true, plans, child_tiers: TIERS };
}
const ROOMS = [
  ['king-room', 'غرفة بسرير كينج', 'King Room', 2], ['balcony-room', 'غرفة مع بلكونة', 'Room with Balcony', 2], ['one-bedroom-suite', 'جناح بغرفة وصالة', 'One-Bedroom Suite', 2],
].map(([key, ar, en, cap], i) => ({ branch: 'shafa-road', key, name_ar: ar, name_en: en, size_m2: 40, bed_ar: 'سرير كينج', bed_en: 'King bed', capacity: cap, extra_beds_max: 0, bookable: true, sort: i + 1 }));
const CAL = { 'king-room': 300, 'balcony-room': 320, 'one-bedroom-suite': 400 };
/** quote_stay: the room night by night + the plan (p_breakfast: without / with / a plan's code) */
function quoteStay(s, opts) {
  const nights = nightsOf(s.check_in, s.check_out);
  const room = CAL[s.room_type] * nights.length;
  const code = s.breakfast === 'with' ? 'bed_and_breakfast' : s.breakfast === 'without' || !s.breakfast ? 'room_only' : s.breakfast;
  const m = priceMeals(code, s.check_in, s.check_out, s.adults, s.children, s.child_ages, opts);
  if (!m.ok || m.meals_total === null) return { kind: 'not_bookable', reason: 'no_rate' };
  // 13 Dec 2026: the event meal the guest added, priced into the total (quote_stay p_meal_event → internal.price_stay_event)
  const e = s.meal_event ? (opts.events ?? []).find((x) => x.id === s.meal_event) : null;
  const ev = e ? eventPrice(e, { ...s, plan: code }) : null;
  return { kind: 'quote', total: r2(room + m.meals_total + (ev?.total ?? 0)), base_total: null, instant: true, reason: null, nights: [], offer: null, promo: null, meal_plan: code };
}
function adapter(opts = {}) {
  const calls = [];
  const planCalls = [];
  return {
    calls, planCalls, source: 'fixture',
    roomTypes: async (br) => (br === 'shafa-road' ? ROOMS : []),
    fromPrice: async () => null,
    quote: async (s) => {
      calls.push(s);
      return quoteStay(s, opts);
    },
    // the dashboard adapter's mealPlans (adapter/index.ts) with meal_plans_quote answered here
    mealPlans: opts.noPlans ? undefined : async (s) => {
      const agesKnown = s.children <= 0 || (Array.isArray(s.child_ages) && s.child_ages.length === s.children);
      const args = { p_branch: s.branch, p_check_in: s.check_in, p_check_out: s.check_out, p_adults: Math.max(1, s.adults), p_children: agesKnown ? s.children : 0, p_children_ages: agesKnown && s.children > 0 ? s.child_ages : null };
      planCalls.push(args);
      return plansFromQuote(mealPlansQuote(args, opts), nightsOf(s.check_in, s.check_out).length);
    },
    book: async () => ({ kind: 'not_bookable', reason: 'test' }),
    // 13 Dec 2026 (seasonal meals, session 2): meal_events_quote — the events whose night is in the stay, priced for the party
    mealEvents: async (s) => (opts.events ?? []).filter((e) => s.check_in <= e.date && e.date < s.check_out).map((e) => eventPrice(e, s)),
  };
}
/** internal.price_event as the SQL does it: the adults, the children by the tiers (their ages known), less the plan's dinner of
 *  that night when the event replaces it */
function eventPrice(e, s) {
  const agesKnown = s.children <= 0 || (Array.isArray(s.child_ages) && s.child_ages.length === s.children);
  const adults = r2(e.price * s.adults);
  const kids = agesKnown ? r2((s.child_ages ?? []).reduce((x, age) => x + childPrice(e.price, age), 0)) : null;
  const plan = rowsOf({}).find((x) => x[0] === s.plan);
  const credit = e.replaces && plan?.[3].includes('dinner') ? r2((mealPrice('dinner', e.date, {}) ?? 0) * s.adults) : 0;
  return { id: e.id, name_ar: e.ar, name_en: e.en, description_ar: e.dar ?? null, description_en: null, date: e.date, adults_total: adults, children: s.children,
    needs_ages: !agesKnown, total: kids === null ? null : r2(adults + kids - credit), credit };
}
const FEES = { breakfast: { adult: 20, child_tiers: [{ price: 0, max_age: 6 }, { price: 10, max_age: 12 }] }, extra_bed_per_night: 50 };
const U = (o = {}) => ({ kind: 'booking', sensitive: null, ack_only: false, intents: ['stay_booking'], topics: ['booking_new'], new_topic_hint: null, branch: null, check_in: null, check_out: null,
  nights: null, dates_text: null, dates_calendar: null, room_type: null, breakfast: null, adults: null, children: null, child_ages: null, extra_beds: null, rooms_count: null,
  guest_name: null, booking_ref: null, language: 'ar', complaint: false, confidence: { kind: 0.95, intents: 0.95 }, ...o });
const Q = (o = {}) => U({ kind: 'hotel_question', intents: ['facility_question'], topics: [], ...o });
function model(script) {
  const q = [...script];
  return async (c) => {
    if (c.layer === 'understand' || c.layer === 'tag') return { ok: true, text: JSON.stringify(q.shift() ?? U()), input_tokens: 10, output_tokens: 5, latency_ms: 1 };
    if (c.layer === 'compose') return { ok: true, text: JSON.stringify({ reply: 'تفضّل.', used_card_ids: [], unanswered: [] }), input_tokens: 10, output_tokens: 5, latency_ms: 1 };
    return { ok: false, text: '', input_tokens: 0, output_tokens: 0, latency_ms: 1, error: 'other' };
  };
}
const base = claimFor({ id: 'mp', unit: 'shafa-road', language: 'ar', messages: ['x'] });
const CTX = { unit: { ...base.unit, skills: ['shared_knowledge', 'stay_services', 'room_booking'] }, channel: base.channel, licences: base.licences, topics: base.topics,
  forbidden: base.forbidden, fees: FEES, today: '2026-12-07', settings: { ...base.settings, show_prices: true, instant_booking: true, limits: { max_nights: 90, same_day_cutoff: '23:45' } } };
const clock = Date.parse('2026-12-07T09:00:00Z');
const deps = (a, m) => ({ model: m, knowledge: async (u, t, L, b) => knowledgeFor(u, t, L, b), offers: async () => [], adapter: a, content: CONTENT,
  longDate: (iso, L) => longDate(CONTENT, iso, L), sarText: (x, L) => sarText(x, L), covers: async () => ({}), now: () => clock });
const item = (messages, context = {}) => ({ key: 'mp', unit_key: 'shafa-road', language: 'ar', messages, context, expect: { action: 'conversation', steps: [] } });
const msgs = (f) => f?.messages ?? [];
const cards = (f) => msgs(f).filter((m) => typeof m.payload?.room_card === 'string');
const total = (m) => /الإجمالي: ([\d,.]+)/.exec(m?.body ?? '')?.[1]?.replace(/,/g, '');
const bodies = (f) => msgs(f).map((m) => m.body ?? '').join('\n');
const planMsg = (f) => msgs(f).find((m) => (m.payload?.buttons ?? []).some((b) => String(b.id).startsWith('hubm:')));
const ids = (m) => (m?.payload?.buttons ?? []).map((b) => b.id);
const states = (fs) => fs.map((x) => `${x?.state}/${x?.reason ?? ''}`).join(' ');
const D27 = { arrival_text: '10/01/2027', departure_text: '12/01/2027', branch: 'shafa-road' };
const D26 = { arrival_text: '20/12/2026', departure_text: '22/12/2026', branch: 'shafa-road' };
const king = (f) => cards(f).find((x) => x.payload.room_card === 'king-room');
/** the booking form's quote_stay arguments for the same stay (src/lib/booking-form.ts quoteParams): the plan's code
 *  (room_only when none); the children only with meals; their ages only when a plan with meals needs them */
const formArgs = (st, plan, ages) => {
  const meals = plan !== 'room_only';
  return { ...st, children: meals ? st.children : 0, child_ages: meals && st.children > 0 ? ages : null, breakfast: plan };
};

// ── A. a 2026 stay: breakfast the only plan → the approved breakfast flow exactly ──
{
  const a = adapter();
  const run = await runItem(CTX, item(['من 20/12/2026 إلى 22/12/2026 شخصين']), deps(a, model([U({ ...D26, adults: 2, children: 0 })])));
  const f = run.finishes.at(-1);
  check(!run.outcome.error, `A no error (${run.outcome.error})`);
  check(a.planCalls.length >= 1, 'A the plans were read for the stay (meal_plans_quote)');
  check(!planMsg(f), `A no plan list for a breakfast-only stay (${bodies(f)})`);
  const bm = msgs(f).find((m) => m.body?.includes('الأسعار أعلاه للإقامة بدون إفطار'));
  check(!!bm && JSON.stringify(ids(bm)) === '["hubb:with","hubb:without"]', `A the approved breakfast message and its two buttons (${bm?.body})`);
  check(a.calls.every((s) => s.breakfast === 'without'), 'A the room alone first');
  check(total(king(f)) === '600', `A King 2 × 300 = 600 (${total(king(f))})`);
  // «مع الإفطار» → 'with' (never a plan code) in the approved flow
  const a2 = adapter();
  const run2 = await runItem(CTX, item(['من 20/12/2026 إلى 22/12/2026 شخصين', 'مع الإفطار']), deps(a2, model([U({ ...D26, adults: 2, children: 0 }), U({ breakfast: 'with' })])));
  const k2 = king(run2.finishes[1]);
  check(a2.calls.some((s) => s.breakfast === 'with') && !a2.calls.some((s) => /_/.test(String(s.breakfast))), `A «مع الإفطار» typed → quote_stay with «with», exactly as before (${a2.calls.map((s) => s.breakfast).join(',')})`);
  check(total(k2) === '680' && /مع الإفطار/.test(k2?.body ?? ''), `A King with breakfast 600 + 2 × 2 × 20 = 680 (${total(k2)})`);
  check(bodies(run2.finishes[1]).includes('الأسعار أعلاه شاملة الإفطار'), 'A the approved «included» line');
  // the adapter without mealPlans (an older engine path) → the approved flow too
  const a3 = adapter({ noPlans: true });
  const run3 = await runItem(CTX, item(['من 10/01/2027 إلى 12/01/2027 شخصين']), deps(a3, model([U({ ...D27, adults: 2, children: 0 })])));
  check(!planMsg(run3.finishes.at(-1)) && bodies(run3.finishes.at(-1)).includes('الأسعار أعلاه للإقامة بدون إفطار'), 'A plans not readable → the approved breakfast flow');
}

// ── B. a 2027 stay: the room alone, then the plans with their price per night and «بدون وجبات» ──
{
  const a = adapter();
  const run = await runItem(CTX, item(['أبغى أحجز من 10/01/2027 إلى 12/01/2027 شخصين']), deps(a, model([U({ ...D27, adults: 2, children: 0 })])));
  const f = run.finishes.at(-1);
  check(!run.outcome.error, `B no error (${run.outcome.error})`);
  check(cards(f).length === 3 && a.calls.filter((s) => s.room_type).every((s) => s.breakfast === 'without'), 'B the room price without meals first (three cards, quote_stay «without»)');
  check(cards(f).every((c) => /بدون وجبات/.test(c.body)), `B … each card says «بدون وجبات» (${cards(f)[0]?.body})`);
  check(total(king(f)) === '600', `B King 600 (${total(king(f))})`);
  const pm = planMsg(f);
  check(!!pm && msgs(f).indexOf(pm) > msgs(f).indexOf(cards(f).at(-1)), 'B the plans come after the cards');
  check(!!pm && pm.body.includes(['الأسعار أعلاه للإقامة بدون وجبات.', 'خطط الوجبات المتاحة لإقامتك، والسعر لليلة شامل الضريبة:'].join(String.fromCharCode(10))), `B … with the meals lines (${pm?.body})`);
  // the form's own figures per night for 2 adults: B&B 2 × 25, half 2 × 85, full 2 × 140, lunch 2 × 55, dinner 2 × 60
  for (const [nm, amt] of [['شامل الإفطار', '50 ريالًا'], ['نصف إقامة', '170 ريالًا'], ['إقامة كاملة', '280 ريالًا'], ['الغداء فقط', '110 ريالات'], ['العشاء فقط', '120 ريالًا']]) {
    check(!!pm && pm.body.includes(`• ${nm}: ${amt} لليلة`), `B the plan line «${nm}: ${amt} لليلة» (${pm?.body})`);
  }
  check(!!pm && !pm.body.includes('الغرفة فقط'), 'B «الغرفة فقط» is the «بدون وجبات» choice, never a plan line');
  check(JSON.stringify(ids(pm)) === '["hubm:bed_and_breakfast","hubm:half_board","hubm:full_board","hubm:lunch_only","hubm:dinner_only","hubm:none"]', `B six choices, «بدون وجبات» last (${JSON.stringify(ids(pm))})`);
  check(pm?.payload?.list_button === 'اختر الخطة', `B more than three → a WhatsApp list with «اختر الخطة» (${pm?.payload?.list_button})`);
  check(!bodies(f).includes('سعر الإفطار في اليوم'), 'B no breakfast list beside the plans');
  check(f?.state !== 'human', 'B no hand-off');
}

// ── C. a plan picked → the total with it, quote_stay asked with the plan's code ──
{
  const a = adapter();
  const run = await runItem(CTX, item(['من 10/01/2027 إلى 12/01/2027 شخصين', '[button:hubm:half_board]']), deps(a, model([U({ ...D27, adults: 2, children: 0 })])));
  const f = run.finishes[1];
  check(f?.decision?.transitions?.includes('T55'), `C the plan's button is routed by id (T55) (${f?.decision?.transitions})`);
  const half = a.calls.filter((s) => s.breakfast === 'half_board');
  check(half.length >= 1, `C quote_stay asked with «half_board» as the form sends it (${a.calls.map((s) => s.breakfast).join(',')})`);
  const k = king(f);
  check(total(k) === '940' && /نصف إقامة/.test(k?.body ?? ''), `C King with half board: 600 + 2 nights × 2 × (25 + 60) = 940, the card names the plan (${total(k)} ${k?.body})`);
  const st = { branch: 'shafa-road', room_type: 'king-room', check_in: '2027-01-10', check_out: '2027-01-12', adults: 2, children: 0, extra_beds: 0 };
  check(quoteStay(formArgs(st, 'half_board', null), {}).total === Number(total(k)), 'C = the form\'s total for the same stay and plan');
  check(bodies(f).includes('الأسعار أعلاه تشمل خطة الوجبات: نصف إقامة.'), `C the line naming the plan (${bodies(f)})`);
  check(!planMsg(f), 'C the plans are not offered again');
}

// ── D. full board with children of 4, 9 and 14: the ages asked once, then the total by the tiers ──
{
  const a = adapter();
  const m = model([U({ ...D27, adults: 2, children: 3 }), U({ child_ages: [4, 9, 14] })]);
  const run = await runItem(CTX, item(['من 10/01/2027 إلى 12/01/2027 شخصين و3 أطفال', '[button:hubm:full_board]', 'أعمارهم 4 و9 و14']), deps(a, m));
  const f = run.finishes;
  check(!run.outcome.error, `D no error (${run.outcome.error})`);
  const pm = planMsg(f[0]);
  check(!!pm && pm.body.includes('• إقامة كاملة: 280 ريالًا لليلة للبالغين، ووجبات الأطفال حسب العمر'), `D the ages unknown → the adults' add-on, as the form says it (${pm?.body})`);
  check(a.planCalls[0]?.p_children === 0 && a.planCalls[0]?.p_children_ages === null, 'D meal_plans_quote asked as the form does without the ages (children 0)');
  check(bodies(f[1]).includes('كم عمر كل طفل؟ نحتاج الأعمار لحساب سعر الوجبات للأطفال.'), `D full board picked → the ages asked once (${bodies(f[1])})`);
  check(!a.calls.some((s) => s.breakfast === 'full_board' && s.child_ages === null), 'D never quoted with the plan before the ages');
  const k = king(f[2]);
  // 600 + 2 nights × [2 × 140 + (4: free) + (9: 50 % → 70) + (14: adult → 140)] = 600 + 2 × 490 = 1580
  check(total(k) === '1580', `D King with full board: 600 + 2 × (280 + 0 + 70 + 140) = 1580 (${total(k)})`);
  const st = { branch: 'shafa-road', room_type: 'king-room', check_in: '2027-01-10', check_out: '2027-01-12', adults: 2, children: 3, extra_beds: 0 };
  check(quoteStay(formArgs(st, 'full_board', [4, 9, 14]), {}).total === Number(total(k)), 'D = the form\'s total for the same party, ages and plan');
  const q = a.calls.find((s) => s.breakfast === 'full_board');
  const fa = formArgs(st, 'full_board', [4, 9, 14]);
  check(!!q && q.children === fa.children && JSON.stringify(q.child_ages) === JSON.stringify(fa.child_ages) && q.adults === fa.adults, `D the assistant's quote_stay arguments = the form's (${JSON.stringify(q)})`);
  check(!bodies(f[2]).includes('كم عمر كل طفل'), 'D the ages are not asked again');
}

// ── E. a branch where plans are switched off: never offered; three choices → reply buttons ──
{
  const a = adapter({ off: ['full_board', 'lunch_only', 'half_board'] });
  const run = await runItem(CTX, item(['من 10/01/2027 إلى 12/01/2027 شخصين']), deps(a, model([U({ ...D27, adults: 2, children: 0 })])));
  const pm = planMsg(run.finishes.at(-1));
  check(JSON.stringify(ids(pm)) === '["hubm:bed_and_breakfast","hubm:dinner_only","hubm:none"]', `E only the plans on at the branch (${JSON.stringify(ids(pm))})`);
  check(!!pm && !pm.payload.list_button, 'E three choices → reply buttons, no list');
  check(!!pm && !/نصف إقامة|إقامة كاملة|الغداء فقط/.test(pm.body), 'E a plan switched off is never named');
  // a plan typed that the branch does not offer → the options again, never quoted with it
  const a2 = adapter({ off: ['full_board'] });
  const run2 = await runItem(CTX, item(['من 10/01/2027 إلى 12/01/2027 شخصين', 'إقامة كاملة']), deps(a2, model([U({ ...D27, adults: 2, children: 0 })])));
  check(!a2.calls.some((s) => s.breakfast === 'full_board'), 'E a plan switched off typed → never quoted');
  check(ids(planMsg(run2.finishes[1])).includes('hubm:half_board'), `E … the options shown again (${bodies(run2.finishes[1])})`);
}

// ── F. a plan with a discount ──
{
  const a = adapter({ discount: { half_board: 10 } });
  const run = await runItem(CTX, item(['من 10/01/2027 إلى 12/01/2027 شخصين', '[button:hubm:half_board]']), deps(a, model([U({ ...D27, adults: 2, children: 0 })])));
  const pm = planMsg(run.finishes[0]);
  check(!!pm && pm.body.includes('• نصف إقامة: 153 ريالًا لليلة'), `F the discounted price per night (170 less 10 % = 153) (${pm?.body})`);
  const k = king(run.finishes[1]);
  check(total(k) === '906', `F King with half board less 10 %: 600 + 306 = 906 (${total(k)})`);
  const st = { branch: 'shafa-road', room_type: 'king-room', check_in: '2027-01-10', check_out: '2027-01-12', adults: 2, children: 0, extra_beds: 0 };
  check(quoteStay(formArgs(st, 'half_board', null), { discount: { half_board: 10 } }).total === 906, 'F = the form\'s total');
}

// ── G. a stay across 31 Dec: lunch and dinner unpriced on 31 Dec → breakfast only → the approved flow ──
{
  const a = adapter();
  const run = await runItem(CTX, item(['من 31/12/2026 إلى 02/01/2027 شخصين', '[button:hubb:with]']), deps(a, model([U({ arrival_text: '31/12/2026', departure_text: '02/01/2027', branch: 'shafa-road', adults: 2, children: 0 }), U({ breakfast: 'with' })])));
  const f = run.finishes;
  check(!planMsg(f[0]) && bodies(f[0]).includes('الأسعار أعلاه للإقامة بدون إفطار'), `G only breakfast offered across 31 Dec → the approved breakfast flow (${bodies(f[0])})`);
  const k = king(f[1]);
  check(total(k) === '690', `G King with breakfast: 600 + 2 × 20 (31 Dec) + 2 × 25 (1 Jan) = 690 (${total(k)})`);
  const st = { branch: 'shafa-road', room_type: 'king-room', check_in: '2026-12-31', check_out: '2027-01-02', adults: 2, children: 0, extra_beds: 0 };
  check(quoteStay(formArgs(st, 'bed_and_breakfast', null), {}).total === 690, 'G = the form\'s total (bed_and_breakfast)');
}

// ── H. a plan typed; unclear → the options once, then the team ──
{
  for (const [text, code] of [['نصف إقامة', 'half_board'], ['full board', 'full_board'], ['مع الغداء', 'lunch_only'], ['فطور وعشاء', 'half_board'], ['بدون وجبات', 'none']]) {
    const a = adapter();
    const run = await runItem(CTX, item(['من 10/01/2027 إلى 12/01/2027 شخصين', text]), deps(a, model([U({ ...D27, adults: 2, children: 0 })])));
    const f = run.finishes[1];
    check(f?.decision?.transitions?.includes('T55'), `H «${text}» → read as the plan's button (${f?.decision?.transitions})`);
    if (code === 'none') check(!a.calls.some((s) => s.breakfast !== 'without'), 'H «بدون وجبات» → never quoted with meals');
    else check(a.calls.some((s) => s.breakfast === code), `H «${text}» → quoted with ${code} (${a.calls.map((s) => s.breakfast).join(',')})`);
  }
  // a plan named inside a longer message (by the understanding's path)
  const a = adapter();
  const run = await runItem(CTX, item(['أبغى أحجز من 10/01/2027 إلى 12/01/2027 شخصين نصف إقامة لو سمحت']), deps(a, model([U({ ...D27, adults: 2, children: 0, breakfast: 'with' })])));
  check(a.calls.some((s) => s.breakfast === 'half_board') && !planMsg(run.finishes.at(-1)), `H a plan named with the stay → quoted with it at once (${a.calls.map((s) => s.breakfast).join(',')})`);
  // unclear: the options once, then the team
  const a2 = adapter();
  const run2 = await runItem(CTX, item(['من 10/01/2027 إلى 12/01/2027 شخصين', 'مع وجبات', 'مع الإفطار والغداء']), deps(a2, model([U({ ...D27, adults: 2, children: 0 })])));
  const f2 = run2.finishes;
  check(ids(planMsg(f2[1])).length === 6 && bodies(f2[1]).startsWith('خطط الوجبات المتاحة لإقامتك'), `H unclear → the options shown again once (${bodies(f2[1])})`);
  check(f2[2]?.state === 'human' && f2[2]?.reason === 'ask_repeat', `H unclear again → the team (ask_repeat) (${states(f2)})`);
  // «نعم» to «هل تريد إضافة خطة وجبات؟» → the options
  const a3 = adapter();
  const run3 = await runItem(CTX, item(['من 10/01/2027 إلى 12/01/2027 شخصين', 'نعم']), deps(a3, model([U({ ...D27, adults: 2, children: 0 })])));
  check(ids(planMsg(run3.finishes[1])).length === 6, `H «نعم» → the options (${bodies(run3.finishes[1])})`);
}

// ── I. the guest declines meals ──
{
  const a = adapter();
  const m = model([U({ ...D27, adults: 2, children: 0 }), U({ guest_name: 'سالم أحمد' })]);
  const run = await runItem(CTX, item(['من 10/01/2027 إلى 12/01/2027 شخصين', '[tap:book:1]', '[button:hubm:none]', 'سالم أحمد']), deps(a, m));
  const f = run.finishes;
  check(!run.outcome.error, `I no error (${run.outcome.error})`);
  check(!a.calls.some((s) => s.breakfast !== 'without'), 'I «بدون وجبات» → never quoted with a plan');
  check(ids(planMsg(f[1])).includes('hubm:none') && f[2]?.state !== 'human' && !planMsg(f[2]), `I «احجز» → the plans asked; «بدون وجبات» → no hand-off, the plans not offered again (${states(f)})`);
  const sum = msgs(f.at(-1)).find((x) => x.payload?.summary);
  check(!!sum && sum.body.includes('الوجبات: بدون وجبات') && !sum.body.includes('الإفطار:'), `I the summary: «الوجبات: بدون وجبات» (${sum?.body ?? bodies(f.at(-1))})`);
}

// ── J. the booking carries the plan: the summary, the draft, the WhatsApp confirmation's {{6}} ──
{
  const a = adapter();
  const m = model([U({ ...D27, adults: 2, children: 0, room_type: 'king-room', guest_name: 'سالم أحمد' })]);
  const run = await runItem(CTX, item(['أبغى غرفة بسرير كينج من 10/01/2027 إلى 12/01/2027 شخصين باسم سالم أحمد', '[button:hubm:half_board]']), deps(a, m));
  const f = run.finishes;
  const sum = msgs(f.at(-1)).find((x) => x.payload?.summary);
  check(!!sum && sum.body.includes('الوجبات: نصف إقامة') && /الإجمالي: 940/.test(sum.body), `J the summary names the plan with its total (${sum?.body ?? bodies(f.at(-1))})`);
  const fl = [...f].reverse().find((x) => x?.draft?.fields)?.draft?.fields ?? {};
  check(fl.breakfast === 'with' && fl.meal_plan === 'half_board' && mealEff(fl) === 'half_board', `J the draft: breakfast with + half_board (hub_book_draft passes it as meal_plan) (${JSON.stringify({ b: fl.breakfast, p: fl.meal_plan })})`);
  // the WhatsApp confirmation: the existing {{6}} «room — plan» from the stored quote (no new template)
  const p = waParams(CONTENT, 'booking_confirmed', { ref: 'AR-20991231-TEST', locale: 'ar', branch: 'shafa-road', room: 'king-room', roomName: { ar: 'غرفة بسرير كينج', en: 'King Room' },
    check_in: '2027-01-10', check_out: '2027-01-12', name: 'سالم', phone: '+966500000000', quote: { total: 940, meal_plan: 'half_board', meal_plan_name_ar: 'نصف إقامة', meal_plan_name_en: 'Half board' } }, 'booking_confirmed_v2');
  check(p[5] === 'غرفة بسرير كينج — نصف إقامة', `J the confirmation's room line names the plan («${p[5]}»)`);
}

// ── K. a lunch or dinner price outside a stay → reception; breakfast keeps its fact ──
{
  const a = adapter();
  const run = await runItem(CTX, item(['كم سعر الغداء عندكم؟']), deps(a, model([Q()])));
  const f = run.finishes.at(-1);
  check(f?.state === 'human' && f?.reason === 'meal_price', `K a lunch price → reception (meal_price) (${f?.state}/${f?.reason})`);
  check(bodies(f).includes('أسعار الغداء والعشاء يؤكدها لك فريق الاستقبال') && !/\d/.test(bodies(f)), `K … with the meals line, no price (${bodies(f)})`);
  const run2 = await runItem(CTX, item(['how much is dinner for visitors?']), deps(adapter(), model([Q({ language: 'en' })])));
  check(run2.finishes.at(-1)?.reason === 'meal_price', 'K a dinner price in English → reception');
  check(!turnFlags(['أصل غدًا كم السعر؟']).meal_price && turnFlags(['بكم العشاء']).meal_price, 'K «غدًا» (tomorrow) is no lunch; «بكم العشاء» is');
}

// ── L. the pure helpers ──
{
  check(matchPlan('أصل غدًا', null) === null && matchPlan('مع الإفطار والغداء', null) === 'unclear' && matchPlan('بدون إفطار', null) === 'none', 'L matchPlan: tomorrow is no lunch; an unknown set is unclear; «بدون إفطار» = no meals');
  check(matchPlan('نصف إقامة', ['bed_and_breakfast']) === 'unclear', 'L matchPlan: a plan not offered → unclear');
  check(namedPlan('أبغى غرفة بس') === null && matchPlan('الغرفة فقط', null) === 'none', 'L «غرفة بس» elsewhere is no meal choice; «الغرفة فقط» as the answer is');
  check(planButtonForText(['كم سعر نصف إقامة'], { kind: 'stay', fields: { _plans: [{ c: 'half_board' }] } }, 'quoted') === null, 'L a price question is no tap');
  check(planButtonForText(['نصف إقامة'], { kind: 'stay', fields: {} }, 'quoted') === null, 'L no plans shown → no tap');
  const ch = planChoices([{ c: 'bed_and_breakfast', ar: 'شامل الإفطار', en: 'Breakfast included' }], 'en');
  check(JSON.stringify(ch) === '{"buttons":[{"id":"hubm:bed_and_breakfast","title":"Breakfast included"},{"id":"hubm:none","title":"No meals"}]}', `L planChoices in English (${JSON.stringify(ch)})`);
  check(plansFromQuote({ ok: true, prices: false, plans: [] }, 2) === null && plansFromQuote(null, 2) === null, 'L prices hidden or no answer → null (the approved flow)');
  const pl = plansFromQuote(mealPlansQuote({ p_check_in: '2026-12-20', p_check_out: '2026-12-22', p_adults: 2, p_children: 0, p_children_ages: null }, {}), 2);
  check(legacy(pl) && offered(pl).length === 1, 'L a 2026 stay: breakfast only → legacy');
}

// ── M. copy.md §4.11 as Ahmed approved it (7 Dec 2026 in chat): his three changes and the English twins ──
{
  const T = JSON.parse(readFileSync('supabase/functions/_shared/hub/text.generated.json', 'utf8')).copy;
  const NL = String.fromCharCode(10);
  const HEAD_AR = 'خطط الوجبات المتاحة لإقامتك، والسعر لليلة شامل الضريبة:', HEAD_EN = 'Meal plans available for your stay; the price is per night, VAT included:';
  check(T.meals_offer?.ar === ['الأسعار أعلاه للإقامة بدون وجبات.', HEAD_AR, '{plans_list}', 'هل تريد إضافة خطة وجبات؟'].join(NL)
    && T.meals_offer?.en === ['The prices above are for your stay without meals.', HEAD_EN, '{plans_list}', 'Would you like to add a meal plan?'].join(NL), `M1 meals_offer as approved (${JSON.stringify(T.meals_offer)})`);
  check(T.meals_ask?.ar === [HEAD_AR, '{plans_list}', 'اختر الخطة التي تناسبك، أو اختر «بدون وجبات».'].join(NL)
    && T.meals_ask?.en === [HEAD_EN, '{plans_list}', 'Choose the plan that suits you, or choose “No meals”.'].join(NL), `M2 meals_ask as approved (${JSON.stringify(T.meals_ask)})`);
  check(T.meals_lite?.ar === [HEAD_AR, '{plans_list}', 'يمكنك اختيار الخطة عند إكمال الحجز.'].join(NL)
    && T.meals_lite?.en === [HEAD_EN, '{plans_list}', 'You can choose the plan when you complete the booking.'].join(NL), `M3 meals_lite as approved (${JSON.stringify(T.meals_lite)})`);
  check(!JSON.stringify(T).includes('لليلة شاملة الضريبة') && !JSON.stringify(T).includes('تختار الخطة'), 'M4 no line keeps the wording Ahmed replaced');
  const md = readFileSync('docs/guest-hub/copy.md', 'utf8');
  const s411 = md.slice(md.indexOf('**4.11 Meal plans in the chat'), md.indexOf('**4.12 From the conversation review'));
  check(s411.includes('**Approved by Ahmed, 7 Dec 2026 in chat**') && !/Awaiting approval/i.test(s411), 'M5 §4.11 recorded as approved by Ahmed, 7 Dec 2026 in chat');
}
// ── N. seasonal meals (Ahmed, 13 Dec 2026 — DECISIONS.md 2026-12-13 «Seasonal meals»): a plan added in the dashboard is offered
//    and matched by its own names; a plan closed by a period for the stay is never offered ──
{
  const RAMADAN = { extra: [['ramadan_package_2', 'باقة رمضان', 'Ramadan package', ['iftar', 'suhoor']]], prices: { iftar: [['2027-01-01', 70]], suhoor: [['2027-01-01', 30]] } };
  const a = adapter({ ...RAMADAN, off: ['half_board', 'full_board', 'lunch_only', 'dinner_only'] });
  const run = await runItem(CTX, item(['من 10/01/2027 إلى 12/01/2027 شخصين']), deps(a, model([U({ ...D27, adults: 2, children: 0 })])));
  const pm = planMsg(run.finishes.at(-1));
  check(JSON.stringify(ids(pm)) === '["hubm:bed_and_breakfast","hubm:ramadan_package_2","hubm:none"]', `N a new plan (a digit in its code) offered beside the others (${JSON.stringify(ids(pm))})`);
  check(!!pm && pm.body.includes('• باقة رمضان: 200 ريال لليلة'), `N … its price per night from its meals: 2 × (70 + 30) = 200 (${pm?.body})`);
  for (const text of ['باقة رمضان', 'ابغى باقة رمضان', 'Ramadan package', '[button:hubm:ramadan_package_2]']) {
    const a2 = adapter({ ...RAMADAN, off: ['half_board', 'full_board', 'lunch_only', 'dinner_only'] });
    const r2 = await runItem(CTX, item(['من 10/01/2027 إلى 12/01/2027 شخصين', text]), deps(a2, model([U({ ...D27, adults: 2, children: 0 })])));
    check(a2.calls.some((x) => x.breakfast === 'ramadan_package_2'), `N «${text}» → quoted with the new plan (${a2.calls.map((x) => x.breakfast).join(',')})`);
    if (!text.startsWith('[')) check(r2.finishes[1]?.decision?.transitions?.includes('T55'), `N «${text}» → read as the plan's button (${r2.finishes[1]?.decision?.transitions})`);
  }
  const k = await (async () => {
    const a3 = adapter({ ...RAMADAN });
    const r3 = await runItem(CTX, item(['من 10/01/2027 إلى 12/01/2027 شخصين', '[button:hubm:ramadan_package_2]']), deps(a3, model([U({ ...D27, adults: 2, children: 0 })])));
    return king(r3.finishes[1]);
  })();
  check(total(k) === '1000' && /باقة رمضان/.test(k?.body ?? ''), `N King with the new plan: 600 + 2 nights × 200 = 1000, the card names it (${total(k)} ${k?.body})`);
  // a plan closed for the stay by a period: never offered, never quoted, typed → the options again
  const a4 = adapter({ closed: ['half_board'] });
  const r4 = await runItem(CTX, item(['من 10/01/2027 إلى 12/01/2027 شخصين', 'نصف إقامة']), deps(a4, model([U({ ...D27, adults: 2, children: 0 })])));
  check(!ids(planMsg(r4.finishes[0])).includes('hubm:half_board') && !/نصف إقامة/.test(planMsg(r4.finishes[0])?.body ?? ''), `N a closed plan is never offered or named (${JSON.stringify(ids(planMsg(r4.finishes[0])))} ${planMsg(r4.finishes[0])?.body})`);
  check(!a4.calls.some((x) => x.breakfast === 'half_board'), 'N a closed plan typed → never quoted');
  check(offered(plansFromQuote({ ok: true, prices: true, plans: [{ plan: 'half_board', name_ar: 'نصف إقامة', name_en: 'Half board', meals: ['breakfast', 'dinner'], ok: false, reason: 'closed', per_night: null, meals_total: null }] }, 2)).length === 0, 'N offered() drops reason closed');
  check(matchPlan('باقة رمضان', ['bed_and_breakfast'], [{ c: 'bed_and_breakfast', ar: 'شامل الإفطار', en: 'Breakfast included' }]) === null, 'N the new plan not shown → no meal choice read, never guessed');
  check(namedPlan('باقة رمضانية', [{ c: 'ramadan_package_2', ar: 'باقة رمضان', en: 'Ramadan package' }]) === null, 'N a name only as whole words');
}

// ── O. event meals (seasonal meals, session 2 — 13 Dec 2026): offered once after the meal choice, only while the switch is on;
//    «أضف المناسبة» → priced into the total and named in the summary; «لا، شكرًا» → nothing; with children the ages asked;
//    never when the event night is outside the stay; never to a visitor (no stay) ──
{
  const EV = { id: '11111111-2222-4333-8444-555555555555', ar: 'عشاء ليلة رأس السنة', en: 'New Year gala dinner', dar: 'بوفيه مفتوح', date: '2027-01-11', price: 150, replaces: true };
  const ON = { ...CTX, settings: { ...CTX.settings, meal_events_offer: true } };
  const evMsg = (f) => msgs(f).find((m) => (m.payload?.buttons ?? []).some((b) => String(b.id).startsWith('hube:')));
  const named = 'أبغى غرفة بسرير كينج من 10/01/2027 إلى 12/01/2027 شخصين باسم سالم أحمد';
  const U1 = U({ ...D27, adults: 2, children: 0, room_type: 'king-room', guest_name: 'سالم أحمد' });
  // O1 the switch off: never offered, the summary at once
  {
    const a = adapter({ events: [EV] });
    const run = await runItem(CTX, item([named, '[button:hubm:half_board]']), deps(a, model([U1])));
    check(!run.finishes.some((f) => evMsg(f)), 'O1 the switch off → no event offered');
    check(!!msgs(run.finishes.at(-1)).find((x) => x.payload?.summary), 'O1 … the summary as before');
  }
  // O2 the switch on: the offer after the plan, its name, night, description, the price for the party, two buttons
  {
    const a = adapter({ events: [EV] });
    const run = await runItem(ON, item([named, '[button:hubm:half_board]']), deps(a, model([U1])));
    const m = evMsg(run.finishes.at(-1));
    check(!!m, `O2 the switch on → the event offered after the plan (${bodies(run.finishes.at(-1))})`);
    check(JSON.stringify(ids(m)) === `["hube:add:${EV.id}","hube:no"]`, `O2 … «أضف المناسبة» / «لا، شكرًا» by id (${JSON.stringify(ids(m))})`);
    // 2 × 150 = 300, less the half board's dinner of that night (2 × 60) = 180
    check(!!m && m.body.includes('عشاء ليلة رأس السنة') && m.body.includes('180 ريالًا') && m.body.includes('لجميع الضيوف، يُحسب مرة واحدة'), `O2 … its name, description and price for the party (${m?.body})`);
    // copy.md §4.13 (approved by Ahmed, 13 Dec 2026 in chat): four lines, the description exactly as typed on its own line
    const lines = (m?.body ?? '').split('\n');
    check(lines.length === 4 && lines[0].startsWith('تصادف إقامتك عشاء ليلة رأس السنة ليلة ') && lines[1] === 'بوفيه مفتوح'
      && lines[2] === 'السعر 180 ريالًا لجميع الضيوف، يُحسب مرة واحدة وشامل الضريبة.' && lines[3] === 'هل تريد إضافة المناسبة إلى حجزك؟',
      `O2 … the four approved lines, the description alone on the second (${JSON.stringify(lines)})`);
    check(!!m && (m.payload?.buttons ?? []).map((x) => x.title).join('|') === 'أضف المناسبة|لا، شكرًا', `O2 … the buttons' titles (${(m?.payload?.buttons ?? []).map((x) => x.title).join('|')})`);
    check(!msgs(run.finishes.at(-1)).find((x) => x.payload?.summary), 'O2 … the summary waits for the answer');
  }
  // O3 «أضف المناسبة» → the total with it, the summary's event line; quote_stay asked with p_meal_event
  {
    const a = adapter({ events: [EV] });
    const run = await runItem(ON, item([named, '[button:hubm:half_board]', `[button:hube:add:${EV.id}]`]), deps(a, model([U1])));
    const f = run.finishes.at(-1);
    check(run.finishes.some((x) => x?.decision?.transitions?.includes('T58')), `O3 the event's button is routed by id (T58) (${run.finishes.map((x) => x?.decision?.transitions).join(' | ')})`);
    check(a.calls.some((x) => x.meal_event === EV.id), 'O3 quote_stay asked with the event');
    const sum = msgs(f).find((x) => x.payload?.summary);
    check(!!sum && /الإجمالي: 1,?120/.test(sum.body) && sum.body.includes('المناسبة: عشاء ليلة رأس السنة'), `O3 the summary: 940 + 180 = 1120 and the event line (${sum?.body ?? bodies(f)})`);
    const fl = [...run.finishes].reverse().find((x) => x?.draft?.fields)?.draft?.fields ?? {};
    check(fl.meal_event === EV.id, `O3 the draft keeps the event (hub_book_draft passes it as meal_event) (${fl.meal_event})`);
  }
  // O4 «لا، شكرًا» → nothing added; not offered again
  {
    const a = adapter({ events: [EV] });
    const run = await runItem(ON, item([named, '[button:hubm:half_board]', '[button:hube:no]']), deps(a, model([U1])));
    const f = run.finishes.at(-1);
    const sum = msgs(f).find((x) => x.payload?.summary);
    check(!!sum && /الإجمالي: 940/.test(sum.body) && !sum.body.includes('المناسبة:'), `O4 «لا، شكرًا» → the summary without the event (${sum?.body ?? bodies(f)})`);
    check(!a.calls.some((x) => x.meal_event) && !evMsg(f), 'O4 … never quoted with it, not offered again');
  }
  // O5 «بدون وجبات» with children: the event offered with the adults' amount, added → the ages asked, then the total
  {
    const a = adapter({ events: [{ ...EV, replaces: false }] });
    const m = model([U({ ...D27, adults: 2, children: 1, room_type: 'king-room', guest_name: 'سالم أحمد' }), U({ child_ages: [9] })]);
    const run = await runItem(ON, item(['أبغى غرفة بسرير كينج من 10/01/2027 إلى 12/01/2027 شخصين وطفل باسم سالم أحمد', '[button:hubm:none]', `[button:hube:add:${EV.id}]`, 'عمره 9']), deps(a, m));
    const f = run.finishes;
    const om = evMsg(f[1]);
    check(!!om && om.body.split('\n')[2] === 'السعر 300 ريال للبالغين، ويُضاف سعر الأطفال حسب أعمارهم، ويُحسب مرة واحدة وشامل الضريبة.', `O5 the adults' amount while the child's age is missing (${om?.body})`);
    check(/عمر/.test(bodies(f[2])), `O5 added with a child → the age asked (${bodies(f[2])})`);
    const sum = msgs(f.at(-1)).find((x) => x.payload?.summary);
    // 600 + 2 × 150 + the child of 9 at 50 % = 75 → 975
    check(!!sum && /الإجمالي: 975/.test(sum.body), `O5 the total with the event for 2 adults and a child of 9: 600 + 300 + 75 = 975 (${sum?.body ?? bodies(f.at(-1))})`);
  }
  // O2b an event without a description: its line removed entirely — three lines, no blank line; O2c the same in English
  {
    const a = adapter({ events: [{ ...EV, dar: null }] });
    const run = await runItem(ON, item([named, '[button:hubm:half_board]']), deps(a, model([U1])));
    const m = evMsg(run.finishes.at(-1));
    const lines = (m?.body ?? '').split('\n');
    check(lines.length === 3 && !/\n\s*\n/.test(m?.body ?? '') && lines[1] === 'السعر 180 ريالًا لجميع الضيوف، يُحسب مرة واحدة وشامل الضريبة.',
      `O2b no description → the line removed, no blank line (${JSON.stringify(lines)})`);
    const ae = adapter({ events: [{ ...EV, dar: null }] });
    const re = await runItem(ON, { ...item(['I want a king room from 10/01/2027 to 12/01/2027 for two, name Salem Ahmed', '[button:hubm:half_board]']), language: 'en' },
      deps(ae, model([U({ ...D27, adults: 2, children: 0, room_type: 'king-room', guest_name: 'Salem Ahmed', language: 'en' })])));
    const me = evMsg(re.finishes.at(-1));
    const le = (me?.body ?? '').split('\n');
    check(!!me && (le.length === 3 && le[0].startsWith('Your stay coincides with New Year gala dinner on the night of ') && le[2] === 'Would you like to add the event to your booking?'
      && (me.payload?.buttons ?? []).map((x) => x.title).join('|') === 'Add the event|No, thanks'),
      `O2c English: three lines without a description, «Add the event» (${JSON.stringify(le)})`);
  }
  // O6 the event's night outside the stay → never offered; O7 «نعم» typed while offered → added
  {
    const a = adapter({ events: [{ ...EV, date: '2027-01-20' }] });
    const run = await runItem(ON, item([named, '[button:hubm:half_board]']), deps(a, model([U1])));
    check(!run.finishes.some((f) => evMsg(f)), 'O6 the event night outside the stay → not offered');
    const a2 = adapter({ events: [EV] });
    const run2 = await runItem(ON, item([named, '[button:hubm:half_board]', 'نعم']), deps(a2, model([U1, U({ intents: ['other'] })])));
    check(a2.calls.some((x) => x.meal_event === EV.id), `O7 «نعم» typed while the event waits → added (${a2.calls.map((x) => x.meal_event ?? '-').join(',')})`);
  }
  // O8 a visitor (no stay) asking about the gala dinner → never quoted or offered (reception, as for lunch / dinner)
  {
    const a = adapter({ events: [EV] });
    const run = await runItem(ON, item(['كم سعر عشاء ليلة رأس السنة؟']), deps(a, model([Q()])));
    check(!run.finishes.some((f) => evMsg(f)) && !/150|180|300/.test(bodies(run.finishes.at(-1))), `O8 a visitor → no event offered or priced (${bodies(run.finishes.at(-1))})`);
  }
}

if (fails.length) {
  console.error(`hub-meals-check: ${fails.length} of ${n} checks failed`);
  for (const x of fails) console.error(`  ✗ ${x}`);
  process.exit(1);
}
console.log(`hub-meals-check: ${n} checks passed`);
