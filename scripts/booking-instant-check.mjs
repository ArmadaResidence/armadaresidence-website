// Runtime prices + instant confirmation on the site (phase 2a, DECISIONS.md 2026-10-25) — Playwright against a built
// site (local dist/ server or the live site). Supabase is STUBBED: the two price RPCs and the booking endpoint are
// intercepted, so nothing is sent, no price is read from the real project and the check runs with the production
// switches off. What it asserts, AR + EN, 1440 and 375 px:
//   quote    — no price before a room type + both dates; «أي غرفة متاحة» shows the pick-room hint; with a room the
//              breakdown appears (room × nights, breakfast, extra beds, total) and sums correctly; instant badge +
//              «أكّد الحجز» label; a reason badge when the stub says not instant; children + breakfast asks the ages
//              and no total until they are set; switch off (prices:false) → no price, label back to «أرسل الطلب»
//   instant  — submit → quoted_total sent → confirmed → the success page's confirmed variant with the breakdown and
//              a booking_confirmed dataLayer event carrying value + currency
//   fallback — 409 price_changed → new price shown, nothing navigates; sold_out at submit → the request page with
//              the "another guest" line and booking_request (reason)
//   whatsapp — (task 5 A, 28 Oct 2026) the line under the phone field; whatsapp_sent → &wa=1 and the confirmed /
//              request page says the message was sent; a message YCloud refused (whatsapp_sent false, e.g. a stubbed
//              YCloud error) → today's sentence unchanged
//   room page — the «يبدأ من» line is filled from room_from_prices without moving the booking card (CLS 0), stays
//              hidden for a room without a price, and the static HTML carries no price
//   node scripts/booking-instant-check.mjs [BASE_URL]
import { chromium } from 'playwright';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { openPicker, pickRange, press, tapDay } from './datepicker-helpers.mjs';
import { childBands, sarText, validateBooking, VAT_RATE_PCT, vatSplit } from '../supabase/functions/booking-request/rules.ts';
import { noteTurnstile, stubTurnstile, turnstileProblem } from './turnstile-stub.mjs';

const BASE = (process.argv[2] || 'http://127.0.0.1:4330').replace(/\/$/, '');
const PRE = new URL(BASE).pathname.replace(/\/$/, '');
const ui = JSON.parse(readFileSync('content/ui.json', 'utf8'));
const seo = JSON.parse(readFileSync('content/seo.json', 'utf8'));
const club = JSON.parse(readFileSync('content/club.json', 'utf8'));
const policies = JSON.parse(readFileSync('content/policies.json', 'utf8'));
// each room type's capacity and extra beds, from the build's catalog (the dashboard's when the build has it)
const catalog = JSON.parse(readFileSync(existsSync('content/rooms.generated.json') ? 'content/rooms.generated.json' : 'content/rooms.json', 'utf8'));
const ROOM_FIT = new Map((catalog.rooms ?? catalog).map((r) => [`${r.branch}/${r.slug}`, { capacity: r.capacity, beds: r.extra_beds_max ?? 0 }]));
const cookieVersion = policies.cookie_consent.version;
const sha = (t) => createHash('sha256').update(t).digest('hex');
// «انضم إلى إياب» (9 Nov 2026): the signed invite the booking function returns for a guest who is not a member
const INVITE = `11111111-2222-4333-8444-555555555555.${'a'.repeat(32)}`;

const riyadhToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const CI = addDays(riyadhToday(), 20);
const CO = addDays(riyadhToday(), 22);

const fails = [];
let checks = 0;
const check = (ok, label, detail = '') => {
  checks++;
  if (!ok) fails.push(`${label}${detail ? ` — ${detail}` : ''}`);
};

// ── children's ages required (27 Nov 2026 — DECISIONS.md «Children's ages required»): rules.ts, no browser ──
{
  const ctx = {
    branches: ['airport-road'],
    rooms: [{ slug: 'king-room', branch: 'airport-road', name: 'King', capacity: 2, extra_beds_max: 0, availability: 'available' }],
    today: CI,
    phone: () => '+966500000000',
  };
  const good = { branch: 'airport-road', room: 'king-room', check_in: CI, check_out: CO, adults: '2', children: '0', extra_beds: '0', breakfast: 'with', name: 'تجربة النظام', phone: '0500000000' };
  const err = (p) => {
    const r = validateBooking({ ...good, ...p }, ctx);
    return r.ok ? 'ok' : r.errors.children_ages ?? `other:${Object.keys(r.errors).join(',')}`;
  };
  check(err({ children: '2' }) === 'required', 'rules: 2 children + breakfast + no ages → required', err({ children: '2' }));
  check(err({ children: '2', children_ages: [] }) === 'required', 'rules: 2 children + breakfast + an empty list → required');
  check(err({ children: '2', children_ages: ['5'] }) === 'required', 'rules: 2 children + one age → required', err({ children: '2', children_ages: ['5'] }));
  check(err({ children: '2', children_ages: ['5', ''] }) === 'required', 'rules: 2 children + one age and an empty select → required');
  check(err({ children: '2', children_ages: ['5', '11'] }) === 'ok', 'rules: 2 children + both ages → ok', err({ children: '2', children_ages: ['5', '11'] }));
  check(err({ children: '2', children_ages: [0, 17] }) === 'ok', 'rules: ages 0 and 17 (numbers) → ok');
  check(err({ children: '2', children_ages: ['5', '18'] }) === 'children_ages', 'rules: an age above 17 → children_ages');
  check(err({ children: '2', children_ages: ['5', 'x'] }) === 'children_ages', 'rules: a non-number age → children_ages');
  check(err({ children: '2', children_ages: ['5', '6', '7'] }) === 'children_ages', 'rules: more ages than children → children_ages');
  check(err({ children: '2', breakfast: 'without' }) === 'ok', 'rules: 2 children + without breakfast + no ages → ok');
  check(err({ children: '0', breakfast: 'with' }) === 'ok', 'rules: no children + breakfast → ok');
  const okd = validateBooking({ ...good, children: '2', children_ages: ['5', '11'] }, ctx);
  check(okd.ok && okd.data.children_ages.join() === '5,11', 'rules: the ages are kept as numbers', JSON.stringify(okd.ok ? okd.data.children_ages : okd.errors));
  const nod = validateBooking({ ...good, children: '2', breakfast: 'without', children_ages: ['5', '11'] }, ctx);
  check(nod.ok && nod.data.children_ages.length === 0, 'rules: without breakfast the ages are dropped');
  // meal plans (6 Dec 2026): the step form sends meal_plan; room only asks no children (stored NULL); every meal plan
  // needs one age per child; an unknown plan or none at all is the meal_plan field's error
  const plan = (p) => validateBooking({ ...good, breakfast: undefined, ...p }, ctx);
  const ro = plan({ meal_plan: 'room_only', children: '' });
  check(ro.ok && ro.data.children === null && ro.data.meal_plan === 'room_only' && ro.data.breakfast === 'without', 'rules: room only without children → children NULL', JSON.stringify(ro.ok ? ro.data : ro.errors));
  const fb = plan({ meal_plan: 'full_board', children: '2' });
  check(!fb.ok && fb.errors.children_ages === 'required', 'rules: full board + 2 children + no ages → required');
  const fb2 = plan({ meal_plan: 'full_board', children: '2', children_ages: ['3', '14'] });
  check(fb2.ok && fb2.data.breakfast === 'with' && fb2.data.children === 2, 'rules: full board with both ages → ok, breakfast with');
  const lo = plan({ meal_plan: 'lunch_only', children: '1', children_ages: ['8'] });
  check(lo.ok && lo.data.breakfast === 'without', 'rules: lunch only → no breakfast column');
  // 13 Dec 2026 (seasonal meals): a plan added in the dashboard has a code the rules cannot list — any well-formed code
  // passes here and the database decides (submit_booking → «meal_plan» → 422 fields.meal_plan); a malformed or reserved one never
  const bad = plan({ meal_plan: 'Brunch!' });
  check(!bad.ok && bad.errors.meal_plan === 'meal_plan', 'rules: a malformed plan → meal_plan');
  const reserved = plan({ meal_plan: 'none' });
  check(!reserved.ok && reserved.errors.meal_plan === 'meal_plan', 'rules: a reserved word is no plan');
  const added = plan({ meal_plan: 'ramadan_package_2', children: '' });
  check(added.ok && added.data.meal_plan === 'ramadan_package_2' && added.data.breakfast === 'without', 'rules: a plan added in the dashboard passes (breakfast derived «without»; the database prices it)', JSON.stringify(added.ok ? added.data : added.errors));
  const none = plan({ meal_plan: '' });
  check(!none.ok && none.errors.meal_plan === 'required', 'rules: no plan and no breakfast → meal_plan required');
  // children by age band (7 Dec 2026): the form sends one band per child (Settings → meal_child_tiers) instead of an age
  const band = (p) => {
    const r = validateBooking({ ...good, ...p }, ctx);
    return r.ok ? 'ok' : r.errors.children_bands ?? r.errors.children_ages ?? `other:${Object.keys(r.errors).join(',')}`;
  };
  check(band({ children: '2', children_bands: ['0', '2'] }) === 'ok', 'rules: 2 children + both bands → ok');
  check(band({ children: '2', children_bands: ['0', ''] }) === 'required', 'rules: 2 children + one band and an empty one → required');
  check(band({ children: '2', children_bands: ['0', '1', '2'] }) === 'children_bands', 'rules: more bands than children → children_bands');
  check(band({ children: '1', children_bands: ['x'] }) === 'children_bands', 'rules: a band that is not an index → children_bands');
  check(band({ children: '1', children_bands: ['1'], children_ages: ['30'] }) === 'ok', 'rules: bands win over ages');
  const bd = validateBooking({ ...good, children: '2', children_bands: ['0', '2'] }, ctx);
  check(bd.ok && bd.data.children_bands.join() === '0,2' && bd.data.children_ages.length === 0, 'rules: the bands kept as numbers, no ages', JSON.stringify(bd.ok ? bd.data : bd.errors));
  const ba = validateBooking({ ...good, children: '2', children_bands: ['0', '2'], children_ages: ['6', '13'] }, ctx);
  check(ba.ok && ba.data.children_bands.join() === '0,2' && ba.data.children_ages.join() === '6,13', 'rules: the ages the bands stand for are kept beside them (an older database reads them)');
  const nb = validateBooking({ ...good, children: '1', meal_plan: 'room_only', children_bands: ['1'] }, ctx);
  check(nb.ok && nb.data.children_bands.length === 0 && nb.data.children === 1, 'rules: room only → no band kept, the child counted');
  check(
    JSON.stringify(childBands([{ max_age: 12, pct: 50 }, { max_age: 6, pct: 0 }])) ===
      JSON.stringify([{ index: 0, from: 0, to: 6, pct: 0 }, { index: 1, from: 7, to: 12, pct: 50 }, { index: 2, from: 13, to: null, pct: 100 }]),
    'rules: childBands — one band per tier (sorted), then the adult price',
  );
  check(childBands([{ max_age: 6, pct: 0 }, { max_age: 17, pct: 50 }]).length === 2, 'rules: childBands — no adult band after a tier ending at 17');
}

/** quote_stay answer for the stub, from the request body (prices like the seed: king 185, two-bedroom 240). */
function quoteFor(args, mode) {
  const nightly = args.p_room === 'two-bedroom-suite' ? 240 : 185;
  const n = Math.round((Date.parse(args.p_check_out) - Date.parse(args.p_check_in)) / 86400000);
  // 9 Dec 2026: mode.labelled — nights at two prices carrying the renamed guest label «سعر الليلة» / "Nightly rate"
  const nights = Array.from({ length: n }, (_, i) => ({ night: addDays(args.p_check_in, i), price: mode.labelled && i % 2 ? nightly + 15 : nightly,
    label: mode.labelled ? 'سعر الليلة' : null, label_en: mode.labelled ? 'Nightly rate' : null }));
  // «الأساسي» never prices a stay (9 Dec 2026): a night without a dated rate → no price, reason no_rate (quote_stay)
  if (mode.noRate) return { ok: true, prices: false, instant: false, reason: 'no_rate', limits: {} };
  const kids = args.p_children || 0;
  // children by age band (7 Dec 2026): a band is priced as the oldest age it covers (Settings tiers 6 / 12 → 6, 12, 13)
  const ages = Array.isArray(args.p_children_bands) ? args.p_children_bands.map((b) => [6, 12, 13][b]) : args.p_children_ages;
  // the meal plan (6 Dec 2026): the form sends a plan code; an older page with / without — breakfast plans price breakfast
  const hasBf = ['with', 'bed_and_breakfast', 'half_board', 'full_board'].includes(args.p_breakfast);
  const needsAges = hasBf && kids > 0 && !(Array.isArray(ages) && ages.length === kids);
  const bf = hasBf && !needsAges ? (args.p_adults * 20 + (ages || []).reduce((s, a) => s + (a <= 6 ? 0 : a <= 12 ? 10 : 20), 0)) * n : hasBf ? null : 0;
  const beds = (args.p_extra_beds || 0) * 50 * n;
  const room_total = nights.reduce((x, y) => x + y.price, 0);
  let total = bf === null ? null : room_total + bf + beds;
  // an event meal (13 Dec 2026, session 2): 150 per adult, the children by band (0 % / 50 % / adult), once for the party
  const EV_ID = '11111111-2222-4333-8444-555555555555';
  const evBands = Array.isArray(args.p_children_bands) ? args.p_children_bands : null;
  const evNeeds = kids > 0 && !(evBands && evBands.length === kids);
  const event = args.p_meal_event === EV_ID && mode.events ? { id: EV_ID, name_ar: 'عشاء ليلة رأس السنة', name_en: 'New Year gala dinner', date: args.p_check_in, ok: true,
    people: (args.p_adults || 1) + kids, adults: args.p_adults || 1, children: kids, adult_price: 150, adults_total: 150 * (args.p_adults || 1),
    gross: evNeeds ? null : 150 * (args.p_adults || 1) + (evBands ?? []).reduce((x, b) => x + [0, 75, 150][b], 0), dinner_credit: null, needs_ages: evNeeds,
    total: evNeeds ? null : 150 * (args.p_adults || 1) + (evBands ?? []).reduce((x, b) => x + [0, 75, 150][b], 0) } : null;
  if (event) total = event.total === null || total === null ? null : total + event.total;
  // an offer the server applied (2 Nov 2026, «العروض»): 10 % of the room, its name; the total before it stays visible
  const offer = mode.offer && total !== null ? { id: 'o1', slug: 'qa-autumn-stay', title_ar: 'عرض الخريف', title_en: 'Autumn offer', kind: 'percent', promo_code: null, discount: room_total / 10 } : null;
  const base_total = total;
  if (offer) total -= offer.discount;
  const reason = mode.reason ?? (args.p_extra_beds > 0 ? 'extra_beds' : null);
  return {
    ok: true,
    prices: mode.prices !== false,
    instant: mode.prices !== false && !reason && !needsAges,
    reason: mode.prices === false ? 'instant_off' : reason,
    room: { slug: args.p_room, name_ar: 'x', name_en: 'x' },
    ...(mode.prices !== false ? { quote: { event, event_total: event?.total ?? null, nights, count: n, room_total, breakfast: hasBf ? 'with' : 'without', meal_plan: hasBf ? 'bed_and_breakfast' : 'room_only', meals: { lines: hasBf ? [{ meal: 'breakfast', total: bf }] : [] }, meals_total: bf, breakfast_total: bf, needs_ages: needsAges, breakfast_adult: 20, extra_beds: args.p_extra_beds || 0, extra_bed_fee: 50, extra_beds_total: beds, total, currency: 'SAR', base_total, discount: offer ? offer.discount : 0, offer } } : {}),
  };
}

async function run(width, lang) {
  const tag = `${lang}@${width}`;
  const L = lang === 'en' ? 'en' : 'ar';
  const S = ui[L];
  // BASE already carries the Pages sub-path (PRE); only the language prefix is added to it
  const pre = lang === 'en' ? '/en' : '';
  const browser = await chromium.launch({ channel: 'chrome' });
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, locale: L === 'ar' ? 'ar-SA' : 'en-US', hasTouch: width < 768, isMobile: width < 768 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => fails.push(`${tag} page error: ${e.message}`));

  // ── stubs ──
  // plans: null = every plan offered; a list = only those (the others not offered for the dates)
  const mode = { prices: true, reason: null, submit: 'confirmed', wa: true, offer: false, plans: null, noRate: false, labelled: false, closed: [], extra: false, events: false };
  // public.rates_until (9 Dec 2026): Airport Road's last dated night 60 days ahead, Shafa Road's past the calendar's default
  const RATES_END = { 'airport-road': addDays(riyadhToday(), 60), 'shafa-road': addDays(riyadhToday(), 900) };
  await ctx.route(/\/rest\/v1\/rpc\/rates_until/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(RATES_END) }));
  const rpcCalls = [];
  const submits = [];
  await ctx.route(/\/rest\/v1\/rpc\/quote_stay/, async (route) => {
    const args = route.request().postDataJSON();
    rpcCalls.push(args);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoteFor(args, mode)) });
  });
  // the plan cards (6 Dec 2026): meal_plans_quote answered here — breakfast 20, lunch 55, dinner 60 per adult per night
  await ctx.route(/\/rest\/v1\/rpc\/meal_plans_quote/, async (route) => {
    const a = route.request().postDataJSON();
    const per = (m) => m.reduce((s, x) => s + (x === 'breakfast' ? 20 : x === 'lunch' ? 55 : 60), 0) * (a.p_adults || 1);
    const P = { room_only: [], bed_and_breakfast: ['breakfast'], half_board: ['breakfast', 'dinner'], full_board: ['breakfast', 'lunch', 'dinner'], lunch_only: ['lunch'], dinner_only: ['dinner'] };
    const plans = Object.entries(P).map(([plan, meals], i) => {
      // 13 Dec 2026: a plan closed for the stay by a period of «فترات فتح وإيقاف الخطط» answers ok false, reason closed
      const closed = (mode.closed ?? []).includes(plan);
      const ok = (!mode.plans || mode.plans.includes(plan)) && !closed;
      return { plan, name_ar: plan, name_en: plan, meals, ok, reason: ok ? null : closed ? 'closed' : 'off', sort: i, per_night: ok ? per(meals) : null };
    });
    // a plan added in the dashboard (13 Dec 2026): its names and its meals' names travel with the answer
    if (mode.extra) plans.push({ plan: 'ramadan_package', name_ar: 'باقة رمضان', name_en: 'Ramadan package', meals: ['iftar', 'suhoor'], ok: true, reason: null, sort: 9, per_night: 100 * (a.p_adults || 1),
      meal_names: [{ code: 'iftar', name_ar: 'الإفطار الرمضاني', name_en: 'Iftar' }, { code: 'suhoor', name_ar: 'السحور', name_en: 'Suhoor' }] });
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, prices: true, plans, child_tiers: [{ max_age: 6, pct: 0 }, { max_age: 12, pct: 50 }] }) });
  });
  // event meals (13 Dec 2026, session 2): meal_events_quote — one event on the arrival night while mode.events, else none
  const eventCalls = [];
  await ctx.route(/\/rest\/v1\/rpc\/meal_events_quote/, async (route) => {
    const a = route.request().postDataJSON();
    eventCalls.push(a);
    const kids = a.p_children || 0;
    const bands = Array.isArray(a.p_children_bands) && a.p_children_bands.length === kids ? a.p_children_bands : null;
    const needs = kids > 0 && !bands;
    const events = mode.events ? [{ id: '11111111-2222-4333-8444-555555555555', name_ar: 'عشاء ليلة رأس السنة', name_en: 'New Year gala dinner', description_ar: 'بوفيه مفتوح', description_en: 'Open buffet',
      date: a.p_check_in, ok: true, people: (a.p_adults || 1) + kids, adults: a.p_adults || 1, children: kids, adult_price: 150, adults_total: 150 * (a.p_adults || 1),
      gross: needs ? null : 150 * (a.p_adults || 1) + (bands ?? []).reduce((x, b) => x + [0, 75, 150][b], 0), needs_ages: needs,
      total: needs ? null : 150 * (a.p_adults || 1) + (bands ?? []).reduce((x, b) => x + [0, 75, 150][b], 0) }] : [];
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, events }) });
  });
  await ctx.route(/\/rest\/v1\/rpc\/room_from_prices/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ branch: 'airport-road', room_slug: 'king-room', from_price: 185 }]) }),
  );
  // room availability (phase 2a.1, dashboard «الغرف»): the dashboard turned the Shafa jacuzzi studio OFF and the Airport
  // accessible room ON since the last build — the form must drop the first and offer the second. The two room types the
  // quote steps use (king-room, two-bedroom-suite) are declared bookable here too, so the check never depends on what
  // «الغرف» holds on the day of the build (24 Nov 2026: the Airport two-bedroom suite was switched off in the dashboard,
  // the build left it out of the form, and three deploys failed on selectOption('two-bedroom-suite') — DECISIONS.md
  // 2026-11-24 «The deploys of 23–24 Nov»). When the build already offers it, the row changes nothing.
  const SITE_ROOMS = [
    { branch: 'airport-road', slug: 'two-bedroom-suite', name_ar: 'جناح بغرفتي نوم وصالة', name_en: 'Two-Bedroom Suite', bookable: true, capacity: 4, extra_beds_max: 1 },
    { branch: 'shafa-road', slug: 'jacuzzi-studio', name_ar: 'استوديو جاكوزي', name_en: 'Jacuzzi Studio', bookable: false, capacity: 2, extra_beds_max: 0 },
    { branch: 'airport-road', slug: 'accessible-room', name_ar: 'غرفة مهيأة لذوي الاحتياجات الخاصة', name_en: 'Accessible Room', bookable: true, capacity: 2, extra_beds_max: 0 },
    { branch: 'airport-road', slug: 'king-room', name_ar: 'غرفة بسرير كينج', name_en: 'King Room', bookable: true, capacity: 2, extra_beds_max: 0 },
  ];
  await ctx.route(/\/rest\/v1\/rpc\/site_room_types/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(SITE_ROOMS) }));
  await ctx.route(/\/functions\/v1\/booking-request/, async (route) => {
    const body = route.request().postDataJSON();
    submits.push(body);
    noteTurnstile(body);
    const ref = `AR-20991231-T${submits.length}`.padEnd(16, 'X').slice(0, 16);
    if (mode.submit === 'price_changed') {
      const q = quoteFor({ p_room: body.room, p_check_in: body.check_in, p_check_out: body.check_out, p_adults: Number(body.adults), p_children: Number(body.children), p_children_ages: body.children_ages?.map(Number), p_children_bands: body.children_bands?.map(Number), p_extra_beds: Number(body.extra_beds), p_breakfast: body.breakfast }, { prices: true }).quote;
      q.nights = q.nights.map((n) => ({ ...n, price: n.price + 15 }));
      q.room_total += 15 * q.count;
      q.total += 15 * q.count;
      return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'price_changed', status: 'price_changed', quote: q }) });
    }
    // an older page that sends no ages (27 Nov 2026): the server refuses with 422 fields.children_ages, nothing stored
    if (mode.submit === 'ages_422') return route.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'invalid', fields: { children_ages: 'required' } }) });
    // a band the Settings tiers no longer have (7 Dec 2026): 422 fields.children_bands, nothing stored
    // a night without a dated rate (9 Dec 2026): 422 fields.check_in = rates_closed, nothing stored
    if (mode.submit === 'rates_422') return route.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'rates_closed', fields: { check_in: 'rates_closed' } }) });
    if (mode.submit === 'bands_422') return route.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'age band not offered', fields: { children_bands: 'children_bands' } }) });
    if (mode.submit === 'sold_out') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, ref, stored: true, status: 'request', reason: 'sold_out', quote: null, whatsapp_sent: mode.wa, ...(body.marketing_consent ? {} : { eyab_invite: INVITE }) }) });
    // confirmed at exactly the quoted total (the real server refuses any other): the nightly rate follows it
    const q = quoteFor({ p_room: body.room, p_check_in: body.check_in, p_check_out: body.check_out, p_adults: Number(body.adults), p_children: Number(body.children), p_children_ages: body.children_ages?.map(Number), p_children_bands: body.children_bands?.map(Number), p_extra_beds: Number(body.extra_beds), p_breakfast: body.breakfast }, { prices: true }).quote;
    const quoted = Number(body.quoted_total);
    if (Number.isFinite(quoted) && quoted > 0) {
      const room = quoted - (q.breakfast_total || 0) - q.extra_beds_total;
      q.nights = q.nights.map((n) => ({ ...n, price: room / q.count }));
      q.room_total = room;
      q.total = quoted;
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, ref, stored: true, status: 'confirmed', reason: null, quote: q, is_test: false, whatsapp_sent: mode.wa, ...(body.marketing_consent ? {} : { eyab_invite: INVITE }) }) });
  });
  // the club function (the success page's «انضم إلى إياب» card): recorded, never sent
  const clubCalls = [];
  await ctx.route(/\/functions\/v1\/club/, async (route) => {
    const body = route.request().postDataJSON();
    clubCalls.push(body);
    if (body.consent !== true) return route.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'invalid', fields: { consent: 'consent' } }) });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
  });
  // GTM and wa.me never leave the machine
  await ctx.route(/googletagmanager\.com|wa\.me/, (route) => route.fulfill({ status: 204, body: '' }));
  await stubTurnstile(ctx);
  // a local build has no PUBLIC_BOOKING_ENDPOINT, so the page carries no Supabase origin and would never call the
  // RPCs: give the built HTML a stub origin (the stubs above catch every request to it). A build with a real origin
  // is left as is — the stubs match the paths whatever the host.
  const STUB = 'https://stub.supabase.invalid';
  await ctx.route((u) => u.origin === new URL(BASE).origin, async (route) => {
    // the documents, and the pages the view-transition router fetches (19 Nov 2026: the ad flow navigates in the page)
    const rt = route.request().resourceType();
    if (rt !== 'document' && rt !== 'fetch') return route.continue();
    const res = await route.fetch();
    if (!/text\/html/.test(res.headers()['content-type'] || '')) return route.fulfill({ response: res });
    let body = await res.text();
    body = body
      .replace(/"supabaseUrl":""/g, `"supabaseUrl":"${STUB}"`)
      .replace(/"anonKey":""/g, '"anonKey":"stub-key"')
      .replace(/"endpoint":""/g, `"endpoint":"${STUB}/functions/v1/booking-request"`)
      .replace(/"clubEndpoint":""/g, `"clubEndpoint":"${STUB}/functions/v1/club"`)
      // Astro renders an empty attribute bare: data-supabase-url (no value)
      .replace(/data-supabase-url(?=[\s>])/g, `data-supabase-url="${STUB}"`)
      .replace(/data-supabase-key(?=[\s>])/g, 'data-supabase-key="stub-key"');
    await route.fulfill({ response: res, body, headers: { ...res.headers(), 'content-type': 'text/html; charset=utf-8' } });
  });

  // ── room page: from-price fills without a layout shift; static HTML carries no price ──
  await page.goto(`${BASE}${pre}/airport-road/king-room/`, { waitUntil: 'networkidle' });
  const html = await page.content();
  check(!/\d\s*(?:ريال|ر\.س|SAR)\b/.test(html.replace(/السرير الإضافي 50 ريالًا|Extra bed: SAR 50/g, '')), `${tag} room page: no static price in the HTML`);
  const slot = page.locator('[data-from-price]');
  check((await slot.count()) === 1, `${tag} room page: one from-price slot`);
  const line = page.locator('[data-from-line]');
  await line.waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
  const lineText = (await line.textContent().catch(() => '')) || '';
  const expectedAmount = L === 'ar' ? '185 ريالًا' : 'SAR 185';
  check(lineText.includes(expectedAmount) && lineText === S.price.from_line.replace('{amount}', expectedAmount), `${tag} room page: from-price line = template with ${expectedAmount}`, lineText);
  const cardTop = await page.locator('[data-book-card]').boundingBox();
  check(!!cardTop, `${tag} room page: booking card present`);
  // a room without a published price keeps the static line
  await page.goto(`${BASE}${pre}/airport-road/twin-room/`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(500);
  check((await page.locator('[data-from-line]').isHidden()) && (await page.locator('[data-from-static]').isVisible()), `${tag} room page: no price → static line stays`);

  // ── booking page: room availability follows the dashboard at runtime ──
  await page.goto(`${BASE}${pre}/booking/?branch=shafa-road&room=jacuzzi-studio`, { waitUntil: 'networkidle' });
  await page.waitForSelector('form[data-booking-ready]');
  {
    const f0 = page.locator('form[data-booking-form]').first();
    await page.waitForFunction(() => !document.querySelector('form[data-booking-form] select[name="room"] option[value="jacuzzi-studio"]'), null, { timeout: 8000 }).catch(() => {});
    check((await f0.locator('select[name="room"] option[value="jacuzzi-studio"]').count()) === 0, `${tag} rooms: a room turned off in the dashboard leaves the form`);
    check((await f0.locator('select[name="room"]').inputValue()) === '', `${tag} rooms: its prefilled selection cleared to «أي غرفة متاحة»`);
    check((await f0.locator('[data-room-note]').textContent()).trim() === S.form.room_cleared, `${tag} rooms: the room-cleared note is shown`);
    const added = f0.locator('select[name="room"] optgroup[data-branch="airport-road"] option[value="accessible-room"]');
    check((await added.count()) === 1 && (await added.textContent()) === (L === 'ar' ? 'غرفة مهيأة لذوي الاحتياجات الخاصة' : 'Accessible Room'), `${tag} rooms: a room turned on since the build is offered under its branch`);
  }
  await page.goto(`${BASE}${pre}/booking/?branch=airport-road&room=accessible-room`, { waitUntil: 'networkidle' });
  await page.waitForSelector('form[data-booking-ready]');
  await page.waitForFunction(() => document.querySelector('form[data-booking-form] select[name="room"]')?.value === 'accessible-room', null, { timeout: 8000 }).catch(() => {});
  check((await page.locator('form[data-booking-form] select[name="room"]').first().inputValue()) === 'accessible-room', `${tag} rooms: a link to the newly offered room preselects it`);

  // ── booking page: quote flow ──
  // an ad landing (11 Nov 2026): ?gclid= on the form's page; advertising consent is granted before the submit below
  await page.goto(`${BASE}${pre}/booking/?branch=airport-road&gclid=qa-granted`, { waitUntil: 'networkidle' });
  await page.waitForSelector('form[data-booking-ready]');
  const form = page.locator('form[data-booking-form]').first();
  const quoteBox = form.locator('[data-quote]');
  check(await quoteBox.isHidden(), `${tag} quote: hidden before dates`);
  // the order (7 Dec 2026): branch → dates → guests → room type; the guests are asked before the meals
  check(await form.locator('[data-stepper="children"]').isVisible(), `${tag} order: the children asked with the guests, before the meals`);
  const order = await form.evaluate((f) => {
    const els = ['select[name="branch"]', '[data-nights]', '[data-guests]', 'select[name="room"]', '[data-beds-wrap]', '[data-meals]', '[data-bands]', '[data-plans]', '[data-quote]', 'input[name="name"]', '[data-submit]', '[data-quote-pay]', '[data-cancel-line]'].map((q) => f.querySelector(q));
    return els.every(Boolean) && els.every((el, i) => i === 0 || !!(els[i - 1].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING));
  });
  check(order, `${tag} order: branch, dates, guests, room, extra beds, meals, bands, plans, price, details, confirm, pay line, cancellation`);
  check(((await form.locator('[data-cancel-line]').textContent()) ?? '').replace(/\u00a0/g, ' ').includes(policies.cancellation[`short_${L}`]), `${tag} order: the approved short cancellation sentence under the pay line`, await form.locator('[data-cancel-line]').textContent());
  await pickRange(page, form, CI, CO);
  await page.waitForTimeout(500);
  // the smallest room type of the branch that takes 2 adults is preselected — never the accessible room
  const pre0 = await form.locator('select[name="room"]').inputValue();
  check(!!pre0 && !pre0.includes('accessible'), `${tag} room: the smallest room type that fits preselected`, pre0);
  check(await form.locator('[data-room-guests]').isVisible(), `${tag} room: its included guests shown`);
  await form.locator('select[name="room"]').selectOption('');
  await page.waitForTimeout(500);
  check((await quoteBox.isVisible()) && (await form.locator('[data-quote-note]').textContent()) === S.quote.pick_room, `${tag} quote: «أي غرفة متاحة» → pick-room hint, no price`);
  await form.locator('input[name="adults"]').fill('3');
  await form.locator('input[name="adults"]').dispatchEvent('blur');
  await page.waitForTimeout(300);
  check((await form.locator('select[name="room"]').inputValue()) === '', `${tag} room: a room the guest chose («أي غرفة متاحة» too) is never replaced by the preselection`);
  await form.locator('input[name="adults"]').fill('2');
  await form.locator('input[name="adults"]').dispatchEvent('blur');
  // «أي غرفة متاحة» quotes nothing for the guest; the availability check behind it (no_availability, 19 Nov 2026)
  // asks each room type of the branch by name — never a quote without one
  check(rpcCalls.every((c) => c.p_room), `${tag} quote: no quote without a room type`, JSON.stringify(rpcCalls.map((c) => c.p_room)));
  rpcCalls.length = 0;
  await form.locator('select[name="room"]').selectOption('king-room');
  // the step form (6 Dec 2026): without = «بدون وجبات»; with = «مع وجبات» → «شامل الإفطار» (its card enabled by its price)
  const breakfast = async (f, v) => {
    if (v === 'without') return f.locator('label:has(input[name="meals"][value="none"])').click();
    await f.locator('label:has(input[name="meals"][value="with"])').click();
    await f.locator('input[name="meal_plan"][value="bed_and_breakfast"]:not([disabled])').waitFor({ state: 'attached', timeout: 8000 });
    // the plan cards just opened: no «اختر خطة الوجبات» yet and no card marked invalid (the submit asks)
    const early = await f.evaluate((form) => ({
      err: !form.querySelector('[data-error-for="meal_plan"]')?.classList.contains('hidden'),
      inv: [...form.querySelectorAll('input[name="meal_plan"]')].some((i) => i.getAttribute('aria-invalid') === 'true'),
    }));
    check(!early.err && !early.inv, `${tag} meals: no plan error before a plan could be picked`, JSON.stringify(early));
    await f.locator('label:has(input[name="meal_plan"][value="bed_and_breakfast"])').click();
  };
  await breakfast(form, 'without');
  await page.waitForFunction(() => document.querySelector('[data-quote-table]:not(.hidden)'), null, { timeout: 8000 });
  const money = (n) => (L === 'ar' ? `${n} ${n % 100 >= 3 && n % 100 <= 10 ? 'ريالات' : n % 100 === 0 || (n % 100 <= 2 && n > 100) ? 'ريال' : 'ريالًا'}` : `SAR ${n}`);
  const totalCell = () => form.locator('[data-quote-row="total"] td').nth(1).textContent();
  check((await totalCell()) === money(370), `${tag} quote: total = 2 × 185`, await totalCell());
  // the VAT breakdown (Ahmed, 9 Dec 2026): before VAT and VAT 15 % above the unchanged total, adding up to it exactly
  {
    const sp = vatSplit(370);
    const rowText = (k) => form.locator(`[data-quote-row="${k}"]`).evaluate((r) => [...r.cells].map((c) => c.textContent).join(' | '));
    const net = await rowText('net');
    const vat = await rowText('vat');
    check(net === `${S.quote.vat_base_line} | ${sarText(sp.net, L)}`, `${tag} quote: «${S.quote.vat_base_line}» ${sarText(sp.net, L)}`, net);
    check(vat === `${S.quote.vat_line.replace('{rate}', String(VAT_RATE_PCT))} | ${sarText(sp.vat, L)}`, `${tag} quote: VAT ${VAT_RATE_PCT}% ${sarText(sp.vat, L)}`, vat);
    check((await form.locator('[data-quote-row="net"]').isVisible()) && (await form.locator('[data-quote-row="vat"]').isVisible()), `${tag} quote: both VAT rows visible`);
    const order = await form.evaluate((f) => [...f.querySelectorAll('[data-quote-table] tr')].map((r) => r.dataset.quoteRow || '').filter((k) => ['net', 'vat', 'total'].includes(k)).join(','));
    check(order === 'net,vat,total', `${tag} quote: before VAT, VAT, then the total`, order);
  }
  if (width < 640) {
    // the sticky total bar on phones (7 Dec 2026, Ahmed): the floating WhatsApp button is hidden while it is on screen
    await page.waitForTimeout(500);
    const r = await page.evaluate(() => {
      const bar = document.querySelector('form[data-booking-form] [data-total-bar]')?.getBoundingClientRect();
      const fabs = [...document.querySelectorAll('.wa-fab')];
      return { bar: bar && bar.height > 0 ? { top: bar.top, bottom: bar.bottom } : null, fabs: fabs.length, shown: fabs.filter((e) => getComputedStyle(e).visibility !== 'hidden' && e.getBoundingClientRect().width > 0).length };
    });
    check(!!r.bar, `${tag} quote: the total bar on a phone`, JSON.stringify(r));
    check(r.shown === 0, `${tag} quote: the floating WhatsApp button hidden while the sticky bar is on`, JSON.stringify(r));
  }
  check((await form.locator('[data-quote-badge]').textContent()) === S.quote.instant_badge, `${tag} quote: instant badge`);
  check((await form.locator('[data-submit-label]').textContent()) === S.quote.submit_instant, `${tag} quote: submit label «أكّد الحجز»`);
  check(await form.locator('[data-quote-pay]').isVisible(), `${tag} quote: pay-at-hotel note`);
  // meals with a child → one row of age bands per child (Settings → meal_child_tiers), no total until each has one
  await form.locator('input[name="children"]').fill('1');
  await form.locator('input[name="children"]').dispatchEvent('blur');
  await page.waitForTimeout(400);
  check(await form.locator('[data-bands]').isHidden(), `${tag} bands: not asked without meals`);
  await breakfast(form, 'with');
  await page.waitForTimeout(600);
  check(await form.locator('[data-bands]').isVisible(), `${tag} bands: asked with children + meals`);
  check((await form.locator('[data-band-row]').count()) === 1, `${tag} bands: one row per child`);
  check((await form.locator('[data-band-row] legend').textContent()) === S.form.child_n.replace('{n}', '1'), `${tag} bands: the row is «الطفل 1»`, await form.locator('[data-band-row] legend').textContent());
  const bandTexts = await form.locator('[data-band-row] .band-box').allTextContents();
  check(bandTexts.length === 3, `${tag} bands: one button per Settings tier and the adult price (3)`, JSON.stringify(bandTexts));
  check(bandTexts[0].includes(S.form.band_free) && bandTexts[1].includes(S.form.band_half) && bandTexts[2].includes(S.form.band_adult), `${tag} bands: free, half, adult — from the tiers`, JSON.stringify(bandTexts));
  check((await form.locator('[data-bands-hint]').textContent()) === S.quote.ages_hint, `${tag} bands: the hint says why`);
  check(await form.locator('[data-band-row] input').first().evaluate((x) => x.required && x.type === 'radio'), `${tag} bands: required radios`);
  await page.waitForFunction(() => document.querySelector('[data-quote-row="total"] td:nth-child(2)')?.textContent === '—', null, { timeout: 8000 });
  check((await form.locator('[data-submit-label]').textContent()) === S.form.submit, `${tag} bands: no instant without the bands`);
  check(await form.locator('[data-quote-badge]').isHidden(), `${tag} bands: no badge while a band is missing`);
  await form.locator('[data-band-row] label').nth(1).click();
  await page.waitForFunction((t) => document.querySelector('[data-quote-row="total"] td:nth-child(2)')?.textContent === t, money(370 + (40 + 10) * 2), { timeout: 8000 });
  check(true, `${tag} bands: breakfast priced with the half band (2 × 20 + 10) × 2`);
  // the buttons of a row the same height; in Arabic each age on one line; every label carries its unit (7 Dec 2026)
  {
    const geo = await form.locator('[data-band-row]').first().evaluate((row) =>
      [...row.querySelectorAll('.band-box')].map((b) => {
        const m = b.firstElementChild;
        const cs = getComputedStyle(m);
        const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.25;
        return { h: Math.round(b.getBoundingClientRect().height), lines: Math.round(m.getBoundingClientRect().height / lh), text: m.textContent };
      }),
    );
    check(new Set(geo.map((g) => g.h)).size === 1, `${tag} bands: the buttons of a row the same height`, JSON.stringify(geo));
    if (L === 'ar') check(geo.every((g) => g.lines === 1), `${tag} bands: each age on one line`, JSON.stringify(geo));
    const want = L === 'ar' ? ['حتى 6 سنوات', '7–12 سنة', '13 سنة فأكثر'] : ['Up to 6 years', '7–12 years', '13 years and over'];
    check(JSON.stringify(geo.map((g) => g.text.replace(/ /g, ' '))) === JSON.stringify(want), `${tag} bands: the ages with their unit`, JSON.stringify(geo.map((g) => g.text)));
  }
  const lastQ = rpcCalls.at(-1) ?? {};
  check(JSON.stringify(lastQ.p_children_bands) === '[1]' || JSON.stringify(lastQ.p_children_ages) === '[12]', `${tag} bands: sent to quote_stay (the band, or the age it stands for)`, JSON.stringify(lastQ));
  // the plan card: the price for all guests, labelled «لليلة، لكل الضيوف»
  check((await form.locator('[data-plan="bed_and_breakfast"] [data-plan-per]').isVisible()) && (await form.locator('[data-plan="bed_and_breakfast"] [data-plan-per]').textContent()) === S.form.plan_all_guests, `${tag} plans: «لليلة، لكل الضيوف» under the price`);
  check(await form.locator('[data-plan="bed_and_breakfast"]').evaluate((x) => x.classList.contains('col-span-2')), `${tag} plans: «شامل الإفطار» full width`);
  // back to a simple instant stay: no meals → no bands, the child stays counted
  await breakfast(form, 'without');
  check(await form.locator('[data-stepper="children"]').isVisible(), `${tag} meals: the children stay with the guests without meals`);
  await form.locator('input[name="children"]').fill('0');
  await form.locator('input[name="children"]').dispatchEvent('blur');
  await page.waitForFunction((t) => document.querySelector('[data-quote-row="total"] td:nth-child(2)')?.textContent === t, money(370), { timeout: 8000 });
  check(await form.locator('[data-bands]').isHidden(), `${tag} bands: hidden again without meals`);
  // ── plans not offered for the dates are hidden (7 Dec 2026, Ahmed): never «غير متاحة»; a plan alone takes the full width;
  // no plan at all → no meals question, the stay is room only ──
  // what the guest really sees (the computed display, not the class: an unlayered rule once beat .hidden)
  const shownPlans = () => form.evaluate((f) => [...f.querySelectorAll('[data-plan]')].filter((c) => getComputedStyle(c).display !== 'none').map((c) => c.dataset.plan));
  const nudge = async () => {
    // the plans are asked again on any change of the party: one adult more, then back
    await form.locator('[data-stepper="adults"] [data-step="1"]').click();
    await page.waitForTimeout(400);
    await form.locator('[data-stepper="adults"] [data-step="-1"]').click();
    await page.waitForTimeout(900);
  };
  mode.plans = ['room_only', 'bed_and_breakfast', 'half_board'];
  await breakfast(form, 'with');
  await page.waitForFunction(() => document.querySelector('[data-plan="lunch_only"]')?.classList.contains('hidden'), null, { timeout: 8000 }).catch(() => {});
  check(JSON.stringify(await shownPlans()) === '["bed_and_breakfast","half_board"]', `${tag} plans: only the offered plans shown`, JSON.stringify(await shownPlans()));
  {
    const planText = await form.locator('[data-plans]').evaluate((x) => x.innerText);
    check(Object.values(S.form.plan_unavailable).every((v) => !planText.includes(v)), `${tag} plans: no «غير متاحة» text`, planText);
  }
  mode.plans = ['room_only', 'half_board'];
  await nudge();
  check(JSON.stringify(await shownPlans()) === '["half_board"]', `${tag} plans: one plan offered → shown alone`, JSON.stringify(await shownPlans()));
  check(await form.locator('[data-plan="half_board"]').evaluate((x) => x.classList.contains('col-span-2')), `${tag} plans: a plan alone takes the full width`);
  check(!(await form.locator('input[name="meal_plan"][value="bed_and_breakfast"]').isChecked()), `${tag} plans: a hidden plan is unselected`);
  mode.plans = ['room_only'];
  await nudge();
  check(await form.locator('[data-meals]').isHidden(), `${tag} plans: none offered → no meals question`);
  check(await form.locator('input[name="meals"][value="none"]').isChecked(), `${tag} plans: none offered → the stay is room only`);
  check(await form.locator('input[name="name"]').isVisible(), `${tag} plans: none offered → the guest's details open`);
  // seasonal meals (13 Dec 2026): a plan closed for the stay is hidden exactly like an unpriced one; a plan added in the
  // dashboard gets its own card with its names, «{meals} يوميًا» and its price, and is sent as its code
  mode.plans = null;
  mode.closed = ['half_board'];
  mode.extra = true;
  await nudge();
  await breakfast(form, 'with');
  await page.waitForFunction(() => !!document.querySelector('[data-plan="ramadan_package"]'), null, { timeout: 8000 }).catch(() => {});
  {
    const sp = await shownPlans();
    check(!sp.includes('half_board') && sp.includes('ramadan_package'), `${tag} plans: a closed plan hidden, the new plan shown`, JSON.stringify(sp));
    const card = form.locator('[data-plan="ramadan_package"]');
    const want = L === 'ar' ? 'الإفطار الرمضاني والسحور يوميًا' : 'Iftar and suhoor daily';
    check((await card.locator('[data-plan-name]').textContent())?.trim() === (L === 'ar' ? 'باقة رمضان' : 'Ramadan package'), `${tag} plans: the new plan's own name`, await card.innerText());
    check((await card.locator('[data-plan-meals]').textContent())?.trim() === want, `${tag} plans: the new plan's meals line «${want}»`, await card.locator('[data-plan-meals]').textContent());
    check(/200/.test((await card.locator('[data-plan-price]').textContent()) ?? ''), `${tag} plans: the new plan's price per night`, await card.locator('[data-plan-price]').textContent());
    check(!(await form.locator('[data-plans]').evaluate((x) => x.innerText)).includes(S.form.plan_unavailable.unpriced), `${tag} plans: a closed plan shows no text`);
    await card.click();
    await page.waitForFunction(() => document.querySelector('input[name="meal_plan"][value="ramadan_package"]')?.checked, null, { timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(700);
    check(rpcCalls.some((c) => c.p_breakfast === 'ramadan_package'), `${tag} plans: the new plan sent to quote_stay as its code`, JSON.stringify(rpcCalls.map((c) => c.p_breakfast)));
  }
  mode.closed = [];
  mode.extra = false;
  await nudge();
  check(await form.locator('[data-meals]').isVisible(), `${tag} plans: offered again → the meals question is back`);
  check(!(await form.locator('input[name="meals"][value="none"]').isChecked()), `${tag} plans: offered again → the question unanswered (it was answered for the guest)`);
  await breakfast(form, 'without');
  await page.waitForFunction((t) => document.querySelector('[data-quote-row="total"] td:nth-child(2)')?.textContent === t, money(370), { timeout: 8000 });
  // event meals (13 Dec 2026, session 2): a card under the meal step while meal_events_quote offers one — «بدون وجبات» too;
  // choosing it with a child opens the children's bands; its price joins the total and has its own row; unticked → as before
  check(await form.locator('[data-events]').isHidden(), `${tag} events: none offered → no card`);
  const kidsTo = async (n) => {
    await form.locator('input[name="children"]').fill(String(n));
    await form.locator('input[name="children"]').dispatchEvent('blur');
    await page.waitForTimeout(400);
  };
  await kidsTo(1);
  check(await form.locator('[data-bands]').isHidden(), `${tag} events: «بدون وجبات» with a child and no event → no bands`);
  mode.events = true;
  await nudge();
  await form.locator('[data-events]').waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
  check(await form.locator('[data-events]').isVisible(), `${tag} events: offered → the card under the meal step`);
  {
    const card = form.locator('[data-event-list] [data-event]').first();
    const txt = (await card.innerText().catch(() => '')) ?? '';
    check(txt.includes(L === 'ar' ? 'عشاء ليلة رأس السنة' : 'New Year gala dinner') && txt.includes(L === 'ar' ? 'بوفيه مفتوح' : 'Open buffet'), `${tag} events: the card's name and description`, txt);
    check(txt.includes(S.form.meal_event_adults.replace('{amount}', money(300))), `${tag} events: the adults' amount while the child's band is missing`, txt);
    await card.click();
    await page.waitForTimeout(500);
    check(await form.locator('[data-bands]').isVisible(), `${tag} events: chosen with a child → the bands open with «بدون وجبات»`);
    await form.locator('[data-band-row] label').nth(1).click();
    await page.waitForFunction((t) => document.querySelector('[data-quote-row="total"] td:nth-child(2)')?.textContent === t, money(745), { timeout: 8000 }).catch(() => {});
    check((await totalCell()) === money(745), `${tag} events: total = 370 + 2 × 150 + the child 75`, await totalCell());
    const evRow = await form.locator('[data-event-row="event"]').innerText().catch(() => '');
    check(evRow.includes(L === 'ar' ? 'عشاء ليلة رأس السنة' : 'New Year gala dinner') && evRow.includes(money(375)), `${tag} events: its own row with the party's price`, evRow);
    check(rpcCalls.some((c) => c.p_meal_event === '11111111-2222-4333-8444-555555555555' && Array.isArray(c.p_children_bands)), `${tag} events: quote_stay asked with the event and the bands`);
    check((await card.innerText()).includes(S.form.meal_event_add.replace('{amount}', money(375))), `${tag} events: the card's price for every guest once the band is known`, await card.innerText());
    await card.click();
    await page.waitForFunction((t) => document.querySelector('[data-quote-row="total"] td:nth-child(2)')?.textContent === t, money(370), { timeout: 8000 }).catch(() => {});
    check((await totalCell()) === money(370) && (await form.locator('[data-bands]').isHidden()), `${tag} events: unticked → the total and the step as before`, await totalCell());
  }
  await kidsTo(0);
  mode.events = false;
  await nudge();
  await page.waitForTimeout(600);
  check(await form.locator('[data-events]').isHidden(), `${tag} events: no longer offered → the card goes`);
  // extra beds (Ahmed, 7 Dec 2026): right under the room type, only for a room that takes one
  check(await form.evaluate((f) => f.querySelector('select[name="room"]').closest('.field')?.nextElementSibling === f.querySelector('[data-beds-wrap]')), `${tag} beds: the extra beds come right after the room type`);
  await form.locator('select[name="room"]').selectOption('');
  await page.waitForTimeout(200);
  check(await form.locator('[data-beds-wrap]').isHidden(), `${tag} beds: hidden with «أي غرفة متاحة»`);
  check((await form.locator('input[name="extra_beds"]').inputValue()) === '0', `${tag} beds: 0 with «أي غرفة متاحة»`);
  await form.locator('select[name="room"]').selectOption('king-room');
  await page.waitForTimeout(200);
  check(await form.locator('[data-beds-wrap]').isHidden(), `${tag} beds: hidden for a room that takes none`);
  // extra bed → request with the reason
  await form.locator('select[name="room"]').selectOption('two-bedroom-suite');
  await page.waitForTimeout(200);
  check(await form.locator('[data-beds-wrap]').isVisible(), `${tag} beds: shown for a room that takes one`);
  await form.locator('input[name="extra_beds"]').fill('1');
  await form.locator('input[name="extra_beds"]').dispatchEvent('blur');
  await page.waitForFunction((t) => document.querySelector('[data-quote-badge]')?.textContent?.includes(t), S.quote.reasons.extra_beds, { timeout: 8000 });
  check((await totalCell()) === money(480 + 100), `${tag} quote: extra bed priced (2 × 240 + 2 × 50)`, await totalCell());
  check((await form.locator('[data-submit-label]').textContent()) === S.form.submit, `${tag} quote: request label with a reason`);
  await form.locator('input[name="extra_beds"]').fill('0');
  await form.locator('input[name="extra_beds"]').dispatchEvent('blur');
  await form.locator('select[name="room"]').selectOption('king-room');
  await page.waitForFunction((t) => { const b = document.querySelector('[data-quote-badge]'); return b && !b.classList.contains('hidden') && b.textContent === t; }, S.quote.instant_badge, { timeout: 8000 });
  // switch off → no price at all
  mode.prices = false;
  await form.locator('select[name="room"]').selectOption('two-bedroom-suite');
  await page.waitForFunction(() => document.querySelector('[data-quote]')?.classList.contains('hidden'), null, { timeout: 8000 });
  check((await form.locator('[data-submit-label]').textContent()) === S.form.submit, `${tag} quote: switch off → no price, request label`);
  mode.prices = true;
  await form.locator('select[name="room"]').selectOption('king-room');
  await page.waitForFunction((t) => { const b = document.querySelector('[data-quote-badge]'); return b && !b.classList.contains('hidden') && b.textContent === t; }, S.quote.instant_badge, { timeout: 8000 });

  // ── an offer applied by the server: its name and discount, the total before it struck through ──
  mode.offer = true;
  await form.locator('select[name="room"]').selectOption('two-bedroom-suite');
  await page.waitForFunction(() => !document.querySelector('[data-quote-row="discount"]')?.classList.contains('hidden'), null, { timeout: 8000 });
  {
    const cells = await form.locator('[data-quote-row="discount"] td').allTextContents();
    check(cells[0] === S.quote.offer_line.replace('{title}', L === 'ar' ? 'عرض الخريف' : 'Autumn offer') && cells[1] === `− ${money(48)}`, `${tag} offer: the line names the offer and its discount`, cells.join(' | '));
    const was = await form.locator('[data-quote-row="total"] td').nth(1).locator('s').textContent().catch(() => '');
    check(was === money(480) && (await totalCell()).endsWith(money(432)), `${tag} offer: the total before the offer struck through next to the offer total`, `${was} / ${await totalCell()}`);
  }
  mode.offer = false;
  await form.locator('select[name="room"]').selectOption('king-room');
  await page.waitForFunction(() => document.querySelector('[data-quote-row="discount"]')?.classList.contains('hidden'), null, { timeout: 8000 });
  await page.waitForFunction((t) => document.querySelector('[data-quote-row="total"] td:nth-child(2)')?.textContent === t, money(370), { timeout: 8000 });
  check((await form.locator('[data-quote-row="total"] s').count()) === 0, `${tag} offer: no struck-through total without an offer`);

  // ── fill the guest and submit: price_changed first, then confirmed ──
  const hint = (await form.locator('[data-phone-input]').evaluate((i) => (i.getAttribute('aria-describedby') || '').split(/\s+/).map((id) => document.getElementById(id)?.textContent?.trim() ?? '').join(' | '))) || '';
  check(hint.includes(S.form.phone_hint), `${tag} whatsapp: the line under the phone field`, hint);
  await form.locator('input[name="name"]').fill('تجربة النظام');
  await form.locator('[data-phone-input]').fill('0500000000');
  await form.locator('input[name="email"]').fill('guest@example.com');
  // the marketing consent (3 Nov 2026): one optional box, unticked, labelled; not sent as a consent until ticked
  const mc = form.locator('[data-marketing-consent]');
  check((await mc.count()) === 1 && !(await mc.isChecked()), `${tag} consent: the marketing box exists and is unticked`);
  check((await mc.evaluate((i) => i.labels?.[0]?.textContent?.trim() ?? '')) === club.consent[L], `${tag} consent: its label is the approved text`);
  check((await form.locator('[data-consent-details]').textContent())?.trim() === club.consent[`link_${L}`] && ((await form.locator('[data-consent-details]').getAttribute('href')) || '').endsWith('/policies/#club'), `${tag} consent: «${club.consent[`link_${L}`]}» links the privacy section`);
  mode.submit = 'price_changed';
  await form.locator('[data-submit]').click();
  await page.waitForFunction(() => !document.querySelector('[data-quote-changed]')?.classList.contains('hidden'), null, { timeout: 10000 });
  check(page.url().includes('/booking/'), `${tag} price_changed: stayed on the form`);
  check(submits.at(-1)?.quoted_total === '370', `${tag} price_changed: quoted_total was sent`, String(submits.at(-1)?.quoted_total));
  check(submits.at(-1)?.marketing_consent === false && !('consent_version' in submits.at(-1)), `${tag} consent: unticked → marketing_consent false, no version`, JSON.stringify({ m: submits.at(-1)?.marketing_consent, v: submits.at(-1)?.consent_version }));
  check((await totalCell()) === money(400), `${tag} price_changed: new total shown (2 × 200)`, await totalCell());
  check(!(await form.locator('[data-submit]').isDisabled()), `${tag} price_changed: submit enabled again`);
  mode.submit = 'confirmed';
  // advertising consent granted (a stored «قبول الكل»): the conversion carries the HASHED email / phone (9 Nov 2026)
  await page.evaluate((v) => {
    localStorage.setItem('armada-consent', JSON.stringify({ v, t: Date.now(), analytics: true, ads: true }));
    window.gtag('consent', 'update', { analytics_storage: 'granted', ad_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted' });
  }, cookieVersion);
  // ticked from the keyboard
  await mc.focus();
  await page.keyboard.press('Space');
  check(await mc.isChecked(), `${tag} consent: Space ticks the box`);
  await form.locator('[data-submit]').click();
  await page.waitForURL(/\/booking\/success\//, { timeout: 15000 });
  check(submits.at(-1)?.quoted_total === '400', `${tag} confirm: the re-quoted total was sent`);
  check(submits.at(-1)?.marketing_consent === true && submits.at(-1)?.consent_version === club.consent.version, `${tag} consent: ticked → marketing_consent true with the text version`);
  check(new URL(page.url()).searchParams.get('mc') === '1' && (await page.locator('[data-eyab-invite]').isHidden()), `${tag} consent: ticked → mc=1, no «انضم إلى إياب» card on the success page`);
  check(!(await page.evaluate(() => Object.keys(sessionStorage).some((k) => k.startsWith('armada_invite_')))), `${tag} invite: ticked → no invite kept for the page`);
  const url = new URL(page.url());
  // ads consent granted: Google's own cookie keeps the click ID — the success URL stays plain (src/lib/click-ids.ts)
  check(!url.searchParams.has('gclid'), `${tag} click ID: ads consent granted → the success URL carries no gclid`, url.search);
  check(url.searchParams.get('s') === 'confirmed' && !url.search.includes('guest') && !url.search.includes('0500'), `${tag} confirm: success URL carries the status and no personal data`);
  await page.waitForSelector('[data-breakdown]:not(.hidden)', { timeout: 8000 });
  check((await page.locator('[data-heading]').textContent()) === S.success.confirmed_heading, `${tag} success: confirmed heading`);
  check((await page.title()) === seo.pages['booking-success'][`title_confirmed_${L}`], `${tag} success: confirmed document title`, await page.title());
  check((await page.locator('[data-rows]').textContent()).includes(money(400)), `${tag} success: breakdown total`);
  {
    const sp = vatSplit(400);
    const rows = await page.locator('[data-rows] tr').evaluateAll((trs) => trs.map((r) => [...r.cells].map((c) => c.textContent).join(' | ')));
    const iNet = rows.indexOf(`${S.quote.vat_base_line} | ${sarText(sp.net, L)}`);
    const iVat = rows.indexOf(`${S.quote.vat_line.replace('{rate}', String(VAT_RATE_PCT))} | ${sarText(sp.vat, L)}`);
    const iTot = rows.indexOf(`${S.quote.total_line} | ${money(400)}`);
    check(iNet >= 0 && iVat === iNet + 1 && iTot === iVat + 1, `${tag} success: before VAT ${sarText(sp.net, L)}, VAT ${sarText(sp.vat, L)}, then the total`, JSON.stringify(rows));
  }
  const dl = await page.evaluate(() => (window.dataLayer || []).filter((e) => e.event === 'booking_confirmed'));
  const confRef = url.searchParams.get('ref');
  check(dl.length === 1 && dl[0].value === 400 && dl[0].currency === 'SAR' && dl[0].room_type === 'king-room' && !JSON.stringify(dl[0]).includes('guest@') && !JSON.stringify(dl[0]).includes('500000000"'), `${tag} success: booking_confirmed with value, no personal data`, JSON.stringify(dl[0] ?? null));
  check(dl[0]?.transaction_id === confRef && dl[0]?.event_id === confRef && typeof dl[0]?.value === 'number' && !('lead_type' in dl[0]), `${tag} success: transaction_id = event_id = the booking ref, value a number`, JSON.stringify(dl[0] ?? null));
  const ud = dl[0]?.user_data ?? {};
  check(ud.email_sha256 === sha('guest@example.com') && ud.phone_sha256 === sha('966500000000') && ud.phone_e164_sha256 === sha('+966500000000') && Object.keys(ud).length === 3, `${tag} success: user_data = the normalised email / phone, SHA-256 (advertising consent granted)`, JSON.stringify(ud));
  // once per booking: a reload of the confirmation page pushes nothing (the one-shot ticket is gone, the ref remembered)
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-heading]');
  check((await page.evaluate(() => (window.dataLayer || []).filter((e) => e.event === 'booking_confirmed' || e.event === 'booking_request').length)) === 0, `${tag} success: a reload pushes no second booking_confirmed`);
  await page.evaluate(() => localStorage.removeItem('armada-consent'));
  check(url.searchParams.get('wa') === '1', `${tag} whatsapp: accepted → &wa=1 on the success URL`);
  const confSteps = await page.locator('[data-steps]').textContent();
  check(confSteps.includes(S.success.whatsapp_sent_confirmed), `${tag} whatsapp: confirmed page says the confirmation went to WhatsApp`);

  // ── the request page's WhatsApp sentence: accepted (email given) → the new sentence next to the email step ──
  await page.goto(`${BASE}${pre}/booking/success/?ref=AR-20991231-WAOK&branch=airport-road&s=request&c=email&wa=1`, { waitUntil: 'networkidle' });
  const waLi = page.locator('[data-next="whatsapp"]');
  check((await waLi.isVisible()) && (await waLi.textContent()).trim() === S.success.whatsapp_sent_request, `${tag} whatsapp: request page, accepted → «${S.success.whatsapp_sent_request.slice(0, 24)}…»`);
  check(await page.locator('[data-next="email"]').isVisible(), `${tag} whatsapp: request page keeps the email step when an email was given`);
  check((await page.evaluate(() => (window.dataLayer || []).filter((e) => e.event === 'booking_request' || e.event === 'booking_confirmed').length)) === 0, `${tag} success: a success URL opened without the booking form's ticket pushes no conversion`);

  // ── sold out at submit → request page with the reason; the WhatsApp message failed (stubbed YCloud error) ──
  mode.submit = 'sold_out';
  mode.wa = false;
  // an ad landing with no consent stored (11 Nov 2026): the click ID must reach the success page — the conversion page
  await page.goto(`${BASE}${pre}/booking/?branch=airport-road&room=king-room&gclid=test`, { waitUntil: 'networkidle' });
  await page.waitForSelector('form[data-booking-ready]');
  const f2 = page.locator('form[data-booking-form]').first();
  await pickRange(page, f2, CI, CO);
  await breakfast(f2, 'without');
  await page.waitForFunction((t) => { const b = document.querySelector('[data-quote-badge]'); return b && !b.classList.contains('hidden') && b.textContent === t; }, S.quote.instant_badge, { timeout: 8000 });
  await f2.locator('input[name="name"]').fill('تجربة النظام');
  await f2.locator('[data-phone-input]').fill('0500000000');
  await f2.locator('[data-submit]').click();
  await page.waitForURL(/\/booking\/success\//, { timeout: 15000 });
  await page.waitForSelector('[data-fallback]:not(.hidden)', { timeout: 8000 });
  {
    const u = new URL(page.url());
    check(u.searchParams.get('gclid') === 'test' && u.searchParams.get('s') === 'request' && u.searchParams.get('ref')?.startsWith('AR-'), `${tag} click ID: consent not granted → the success URL keeps gclid=test (url passthrough)`, u.search);
  }
  check((await page.locator('[data-fallback]').textContent()) === S.success.fallback_line.replace('{reason}', S.success.sold_out_race), `${tag} fallback: sold-out line on the request page`);
  check((await page.locator('[data-heading]').textContent()) === S.success.heading, `${tag} fallback: request heading`);
  check((await page.title()) === seo.pages['booking-success'][`title_${L}`], `${tag} fallback: request keeps today's document title`, await page.title());
  const dl2 = await page.evaluate(() => (window.dataLayer || []).filter((e) => e.event === 'booking_request'));
  check(dl2.length === 1 && dl2[0].reason === 'sold_out', `${tag} fallback: booking_request with the reason`);
  check(typeof dl2[0]?.value === 'number' && dl2[0].value > 0 && dl2[0]?.currency === 'SAR' && dl2[0]?.event_id === new URL(page.url()).searchParams.get('ref') && dl2[0]?.lead_type === 'booking_request' && !('user_data' in (dl2[0] ?? {})), `${tag} fallback: booking_request (Lead, lead_type) with the quoted total, SAR, event_id = ref; no user_data without advertising consent`, JSON.stringify(dl2[0] ?? null));
  check(!new URL(page.url()).searchParams.has('wa'), `${tag} whatsapp: not accepted → no &wa on the success URL`);
  check(new URL(page.url()).searchParams.get('mc') === '0' && (await page.locator('[data-eyab-invite]').isVisible()), `${tag} consent: unticked → the «انضم إلى إياب» card on the success page`);
  {
    // the card (9 Nov 2026): the approved copy, the ONE consent, no join without it, then invite-join with the token only
    const I = club[L].invite;
    const card = page.locator('[data-eyab-invite]');
    check((await card.locator('h2').textContent()).trim() === I.title && (await card.locator('p').first().textContent()).trim() === I.text, `${tag} invite: the card's title and text are the approved copy`);
    check((await card.locator('[data-invite-submit] [data-label]').textContent()).trim() === I.button, `${tag} invite: the button «${I.button}»`);
    const box = card.locator('[data-invite-consent]');
    check(!(await box.isChecked()) && (await box.evaluate((i) => i.labels?.[0]?.textContent?.trim() ?? '')) === club.consent[L], `${tag} invite: the consent box is unticked and carries the approved text`);
    check(((await card.locator('[data-consent-details]').getAttribute('href')) || '').endsWith('/policies/#club'), `${tag} invite: the privacy link`);
    check(!new URL(page.url()).search.includes(INVITE.slice(0, 8)), `${tag} invite: the token is not in the URL`);
    const before = clubCalls.length;
    await card.locator('[data-invite-submit]').click();
    await page.waitForTimeout(200);
    check(clubCalls.length === before && (await card.locator('[data-invite-error]').isVisible()) && (await box.getAttribute('aria-invalid')) === 'true', `${tag} invite: without the consent nothing is sent and the error shows`);
    check((await page.evaluate(() => document.activeElement?.hasAttribute('data-invite-consent'))) === true, `${tag} invite: focus moves to the consent box`);
    await box.check();
    await card.locator('[data-invite-submit]').click();
    await page.waitForSelector('[data-invite-done]:not(.hidden)', { timeout: 8000 });
    const sent = clubCalls.at(-1) ?? {};
    check(sent.action === 'invite-join' && sent.token === INVITE && sent.consent === true && sent.consent_version === club.consent.version && sent.lang === L, `${tag} invite: invite-join with the token, the consent and its version`, JSON.stringify(sent));
    check(!('phone' in sent) && !('name' in sent) && !('email' in sent), `${tag} invite: the page sends no personal data (the function reads the booking)`);
    check((await page.locator('[data-invite-done]').textContent()).trim() === I.welcome && (await page.locator('[data-invite-form]').isHidden()), `${tag} invite: «${I.welcome}» replaces the card's form`);
    const cj = await page.evaluate(() => (window.dataLayer || []).filter((e) => e.event === 'club_join'));
    check(cj.length === 1 && cj[0].source === 'booking-page' && cj[0].currency === 'SAR' && Object.keys(cj[0]).length === 3, `${tag} invite: dataLayer club_join { source: booking-page, currency } only`, JSON.stringify(cj));
    check(!(await page.evaluate(() => Object.keys(sessionStorage).some((k) => k.startsWith('armada_invite_')))), `${tag} invite: the invite is dropped after joining`);
  }
  check((await page.locator('[data-next="whatsapp"]').textContent()).trim() === S.success.next_whatsapp && (await page.locator('[data-next="whatsapp"]').isVisible()), `${tag} whatsapp: not accepted → today's sentence unchanged`);
  check(!(await page.locator('[data-steps]').textContent()).includes(S.success.whatsapp_sent_request), `${tag} whatsapp: not accepted → no "sent" sentence`);
  // a success page opened without this booking's invite (a member, a reload in another tab): no card
  await page.goto(`${BASE}${pre}/booking/success/?ref=AR-20991231-NOIN&branch=airport-road&s=request&c=email&mc=0`, { waitUntil: 'networkidle' });
  check(await page.locator('[data-eyab-invite]').isHidden(), `${tag} invite: no invite for the booking → no card`);
  // a confirmed booking whose WhatsApp failed: the confirmed steps exactly as before
  await page.goto(`${BASE}${pre}/booking/success/?ref=AR-20991231-WANO&branch=airport-road&s=confirmed`, { waitUntil: 'networkidle' });
  check(!(await page.locator('[data-steps]').textContent()).includes(S.success.whatsapp_sent_confirmed) && (await page.locator('[data-steps] li').count()) === S.success.confirmed_steps.length, `${tag} whatsapp: confirmed, not accepted → steps unchanged`);

  // ── an ad landing → «قبول الكل» → an internal navigation → the language switch → an instant booking (19 Nov 2026 —
  // DECISIONS.md 2026-11-19 «Tracking for the December campaigns»); then a sold-out search (no_availability) ──
  {
    const p2 = await ctx.newPage();
    p2.on('pageerror', (e) => fails.push(`${tag} ad flow page error: ${e.message}`));
    await p2.addInitScript(() => {
      try { localStorage.setItem('armada-consent-test', '1'); } catch { /* */ }
    });
    const other = lang === 'en' ? '' : '/en';
    const AD = '?utm_source=meta&utm_medium=paid_social&utm_campaign=dec26_bookings_airport&utm_content=qa1&fbclid=FBIQA';
    await p2.goto(`${BASE}${pre}/airport-road/${AD}`, { waitUntil: 'load' });
    await p2.evaluate(() => localStorage.removeItem('armada-consent'));
    await p2.reload({ waitUntil: 'load' });
    check(await p2.locator('[data-cookie-accept]').isVisible(), `${tag} ad flow: the banner on the landing`);
    await p2.click('[data-cookie-accept]');
    const g = await p2.evaluate(() => (window.dataLayer || []).filter((e) => e.event === 'consent_granted'));
    check(g.length === 1 && g[0].consent_new === 'analytics,ads', `${tag} ad flow: «قبول الكل» → consent_granted`, JSON.stringify(g));
    await p2.locator('main a[href$="/airport-road/king-room/"]').first().click();
    await p2.waitForURL(/king-room/);
    await p2.waitForTimeout(300);
    const vpv = await p2.evaluate(() => (window.dataLayer || []).filter((e) => e.event === 'virtual_page_view').map((e) => e.page_view_id));
    check(JSON.stringify(vpv) === '[2]', `${tag} ad flow: the room page → virtual_page_view { page_view_id: 2 }`, JSON.stringify(vpv));
    await p2.locator(`header a[hreflang="${lang === 'en' ? 'ar' : 'en'}"]`).first().click();
    await p2.waitForURL((u) => u.pathname.startsWith(`${PRE}${other}/airport-road/king-room/`));
    await p2.waitForLoadState('load');
    const visit = await p2.evaluate(() => JSON.parse(sessionStorage.getItem('armada-visit') || 'null'));
    check(visit?.utm_source === 'meta' && visit?.utm_campaign === 'dec26_bookings_airport' && visit?.fbclid === true && visit?.landing === `${PRE}${pre}/airport-road/`, `${tag} ad flow: the first-touch source survives the navigation and the language switch`, JSON.stringify(visit));
    const S2 = ui[lang === 'en' ? 'ar' : 'en'];
    await p2.locator(`main a[href="${PRE}${other}/booking/?branch=airport-road&room=king-room"]`).first().click();
    await p2.waitForSelector('form[data-booking-ready]', { timeout: 10000 });
    const f3 = p2.locator('form[data-booking-form]:visible').first();
    await pickRange(p2, f3, CI, CO);
    await f3.locator('label:has(input[name="meals"][value="none"])').click();
    await p2.waitForFunction((t) => [...document.querySelectorAll('[data-quote-badge]')].some((b) => !b.classList.contains('hidden') && b.textContent === t), S2.quote.instant_badge, { timeout: 8000 });
    await f3.locator('input[name="name"]').fill('تجربة النظام');
    await f3.locator('[data-phone-input]').fill('0500000000');
    mode.submit = 'confirmed';
    mode.wa = true;
    await f3.locator('[data-submit]').click();
    await p2.waitForURL(/\/booking\/success\//, { timeout: 15000 });
    const sent = submits.at(-1) ?? {};
    check(sent.visit?.utm_source === 'meta' && sent.visit?.utm_medium === 'paid_social' && sent.visit?.utm_campaign === 'dec26_bookings_airport' && sent.visit?.fbclid === true && !JSON.stringify(sent.visit).includes('FBIQA'), `${tag} ad flow: the booking carries the campaign source (booleans for the click IDs, never the ID)`, JSON.stringify(sent.visit));
    await p2.waitForSelector('[data-heading]');
    const conf = await p2.evaluate(() => (window.dataLayer || []).filter((e) => e.event === 'booking_confirmed'));
    check(conf.length === 1 && conf[0].value > 0, `${tag} ad flow: one booking_confirmed on the success page`, JSON.stringify(conf));
    const fbc = (await ctx.cookies()).find((k) => k.name === '_fbc');
    check(!!fbc && fbc.value.endsWith('.FBIQA'), `${tag} ad flow: _fbc kept to the booking`, fbc?.value);
    check(!new URL(p2.url()).searchParams.has('fbclid'), `${tag} ad flow: ads consent granted → the success URL is plain`, p2.url());

    // sold out: the chosen type on a night of the stay, then every type («أي غرفة متاحة»)
    await p2.evaluate(() => localStorage.removeItem('armada-consent'));
    await p2.goto(`${BASE}${pre}/booking/?branch=airport-road&room=king-room`, { waitUntil: 'networkidle' });
    await p2.waitForSelector('form[data-booking-ready]');
    const f4 = p2.locator('form[data-booking-form]').first();
    mode.reason = 'sold_out';
    await pickRange(p2, f4, CI, CO);
    await f4.locator('label:has(input[name="meals"][value="none"])').click();
    await p2.waitForFunction((t) => document.querySelector('[data-quote-badge]')?.textContent?.includes(t), S.quote.reasons.sold_out, { timeout: 8000 });
    let na = await p2.evaluate(() => (window.dataLayer || []).filter((e) => e.event === 'no_availability'));
    check(na.length === 1 && na[0].property === 'airport-road' && na[0].room_type === 'king-room' && na[0].check_in === CI && na[0].nights === 2 && na[0].utm_source === 'meta' && na[0].utm_campaign === 'dec26_bookings_airport', `${tag} no_availability: the room type sold out → one event`, JSON.stringify(na));
    check(na.every((e) => Object.keys(e).sort().join() === 'check_in,event,nights,property,room_type,utm_campaign,utm_source'), `${tag} no_availability: no personal data`, JSON.stringify(na[0] ?? {}));
    await f4.locator('select[name="room"]').selectOption('');
    await p2.waitForFunction(() => (window.dataLayer || []).filter((e) => e.event === 'no_availability').length >= 2, null, { timeout: 8000 }).catch(() => {});
    na = await p2.evaluate(() => (window.dataLayer || []).filter((e) => e.event === 'no_availability'));
    check(na.length === 2 && na[1].room_type === 'any' && na[1].property === 'airport-road', `${tag} no_availability: «أي غرفة متاحة» with every type sold out → room_type any`, JSON.stringify(na));
    mode.reason = null;
    await f4.locator('select[name="room"]').selectOption('king-room');
    await p2.waitForFunction((t) => { const b = document.querySelector('[data-quote-badge]'); return b && !b.classList.contains('hidden') && b.textContent === t; }, S.quote.instant_badge, { timeout: 8000 });
    check((await p2.evaluate(() => (window.dataLayer || []).filter((e) => e.event === 'no_availability').length)) === 2, `${tag} no_availability: an available search pushes nothing`);
    await p2.close();
  }

  // ── the preselection counts the children (Ahmed, 7 Dec 2026): two adults and two children → a room type for four guests
  // (capacity + extra beds); the guests included in the room price stay the room's own; a room the guest picked stays ──
  {
    const p4 = await ctx.newPage();
    p4.on('pageerror', (e) => fails.push(`${tag} preselect page error: ${e.message}`));
    await p4.goto(`${BASE}${pre}/booking/?branch=airport-road`, { waitUntil: 'networkidle' });
    await p4.waitForSelector('form[data-booking-ready]');
    const f6 = p4.locator('form[data-booking-form]').first();
    const fit = (slug) => ROOM_FIT.get(`airport-road/${slug}`) ?? (slug === 'two-bedroom-suite' ? { capacity: 4, beds: 1 } : null);
    const r2 = await f6.locator('select[name="room"]').inputValue();
    for (let i = 0; i < 2; i++) await f6.locator('[data-stepper="children"] [data-step="1"]').click();
    await p4.waitForTimeout(500);
    const r4 = await f6.locator('select[name="room"]').inputValue();
    const g = fit(r4);
    check(!!r4 && !!g && g.capacity + g.beds >= 4 && !r4.includes('accessible'), `${tag} preselect: 2 adults + 2 children → a room type for four guests`, `${r2} → ${r4} ${JSON.stringify(g)}`);
    const hint = (await f6.locator('[data-room-guests]').textContent())?.trim();
    check(!!g && hint === S.form.room_guests_hint.replace('{n}', String(g.capacity)), `${tag} preselect: the guests included in the price stay the room's own`, hint);
    // the guest picks the king room: more children never replace it
    await f6.locator('select[name="room"]').selectOption('king-room');
    await f6.locator('[data-stepper="children"] [data-step="1"]').click();
    await p4.waitForTimeout(500);
    check((await f6.locator('select[name="room"]').inputValue()) === 'king-room', `${tag} preselect: a room the guest picked stays when the guests change`);
    await p4.close();
  }

  // ── children's age bands required (27 Nov 2026 for ages; bands 7 Dec 2026): the submit is blocked on the first child
  // without a band; the server's 422 shows on the bands; complete bands → the normal (instant) decision ──
  {
    const p3 = await ctx.newPage();
    p3.on('pageerror', (e) => fails.push(`${tag} bands page error: ${e.message}`));
    await p3.goto(`${BASE}${pre}/booking/?branch=airport-road&room=king-room`, { waitUntil: 'networkidle' });
    await p3.waitForSelector('form[data-booking-ready]');
    const f5 = p3.locator('form[data-booking-form]').first();
    await pickRange(p3, f5, CI, CO);
    await f5.locator('input[name="children"]').fill('2');
    await f5.locator('input[name="children"]').dispatchEvent('blur');
    await f5.locator('label:has(input[name="meals"][value="with"])').click();
    await f5.locator('input[name="meal_plan"][value="bed_and_breakfast"]:not([disabled])').waitFor({ state: 'attached', timeout: 8000 });
    await f5.locator('label:has(input[name="meal_plan"][value="bed_and_breakfast"])').click();
    await f5.locator('input[name="name"]').fill('تجربة النظام');
    await f5.locator('[data-phone-input]').fill('0500000000');
    await p3.waitForFunction(() => document.querySelectorAll('form[data-booking-form] [data-band-row]').length === 2, null, { timeout: 8000 });
    await p3.waitForFunction(() => document.querySelector('[data-quote-row="total"] td:nth-child(2)')?.textContent === '—', null, { timeout: 8000 });
    check(await f5.locator('[data-quote-badge]').isHidden(), `${tag} bands required: no badge before the bands`);
    const n0 = submits.length;
    await f5.locator('[data-submit]').click();
    await p3.waitForTimeout(400);
    const bandErr = f5.locator('[data-error-for="children_bands"]');
    const focusRow = () => p3.evaluate(() => document.activeElement?.closest('[data-band-row]')?.getAttribute('data-band-row') ?? null);
    check(submits.length === n0, `${tag} bands required: nothing sent without the bands`);
    check((await focusRow()) === '0', `${tag} bands required: focus on the first child without a band`, String(await focusRow()));
    check((await bandErr.isVisible()) && (await bandErr.textContent()) === S.form.errors.children_bands, `${tag} bands required: the inline error`, await bandErr.textContent());
    check((await f5.locator('[data-band-row].is-invalid').count()) === 2, `${tag} bands required: both rows marked`);
    await f5.locator('[data-band-row="0"] label').nth(1).click();
    await f5.locator('[data-submit]').click();
    await p3.waitForTimeout(400);
    check(submits.length === n0 && (await focusRow()) === '1', `${tag} bands required: one left → focus on the second child, nothing sent`);
    check((await f5.locator('[data-band-row].is-invalid').count()) === 1, `${tag} bands required: only the empty row stays marked`);
    await f5.locator('[data-band-row="1"] label').nth(0).click();
    await p3.waitForFunction((t) => { const b = document.querySelector('form[data-booking-form] [data-quote-badge]'); return b && !b.classList.contains('hidden') && b.textContent === t; }, S.quote.instant_badge, { timeout: 8000 });
    check(await bandErr.isHidden(), `${tag} bands required: the error clears once every child has a band`);
    // the server refuses a band (the Settings tiers changed under the page): shown on the bands, nothing navigates
    mode.submit = 'bands_422';
    await f5.locator('[data-submit]').click();
    await p3.waitForFunction(() => !document.querySelector('form[data-booking-form] [data-error-for="children_bands"]')?.classList.contains('hidden'), null, { timeout: 10000 });
    check(p3.url().includes('/booking/') && (await bandErr.textContent()) === S.form.errors.children_bands, `${tag} bands required: the server's 422 shown inline on the bands`);
    check((await focusRow()) !== null, `${tag} bands required: focus moved to the bands after the 422`);
    const sentB = submits.at(-1) ?? {};
    check(JSON.stringify(sentB.children_bands) === '["1","0"]' && JSON.stringify(sentB.children_ages) === '["12","6"]', `${tag} bands required: the bands sent, with the ages they stand for`, JSON.stringify({ b: sentB.children_bands, a: sentB.children_ages }));
    mode.submit = 'confirmed';
    await f5.locator('[data-submit]').click();
    await p3.waitForURL(/\/booking\/success\//, { timeout: 15000 });
    check(new URL(p3.url()).searchParams.get('s') === 'confirmed', `${tag} bands required: complete bands → instant booking`, p3.url());
    await p3.close();
  }

  // ── «الأساسي» never prices a stay (Ahmed, 9 Dec 2026): the calendar stops the day after the branch's last dated night;
  //    dates past it (an old link) and a server refusal show «لم تُفتح أسعار هذه التواريخ بعد…»; the renamed night label ──
  {
    const p4 = await ctx.newPage();
    p4.on('pageerror', (e) => fails.push(`${tag} rates page error: ${e.message}`));
    const U = RATES_END['airport-road'];
    const mobile = width < 768;
    await p4.goto(`${BASE}${pre}/booking/?branch=airport-road`, { waitUntil: 'networkidle' });
    await p4.waitForSelector('form[data-booking-ready]');
    const f6 = p4.locator('form[data-booking-form]').first();
    await p4.waitForFunction(() => !!document.querySelector('form[data-booking-form] [data-daterange]')?.getAttribute('data-dr-max'), null, { timeout: 8000 }).catch(() => {});
    check((await f6.locator('[data-daterange]').getAttribute('data-dr-max')) === addDays(U, 1), `${tag} rates: the calendar's last departure = the day after the last dated night`,
      String(await f6.locator('[data-daterange]').getAttribute('data-dr-max')));
    /** a day's state in the open picker after paging forward to it: enabled | disabled | absent (beyond the last month) */
    const dayState = async (dlg, iso) => {
      const cell = dlg.locator(`td[data-date="${iso}"]`);
      for (let i = 0; i < 30 && !(await cell.count()); i++) {
        const next = dlg.locator('[data-dr-next]');
        if ((await next.getAttribute('aria-disabled')) === 'true') break;
        await press(next, mobile);
      }
      if (!(await cell.count())) return 'absent';
      return (await cell.getAttribute('aria-disabled')) === 'true' ? 'disabled' : 'enabled';
    };
    {
      const dlg = await openPicker(p4, f6, 'start', { mobile });
      await tapDay(dlg, U, { mobile });
      const dep = await dayState(dlg, addDays(U, 1));
      const past = await dayState(dlg, addDays(U, 2));
      check(dep === 'enabled', `${tag} rates: the day after the last dated night can be the departure`, dep);
      check(past !== 'enabled', `${tag} rates: no departure after it`, past);
      await press(f6.locator('dialog[data-dr-dialog][open] [data-dr-done]'), mobile).catch(() => {});
    }
    // another branch, another limit: Shafa Road's rates run past the calendar's own last day
    await f6.locator('select[name="branch"]').selectOption('shafa-road');
    await p4.waitForTimeout(200);
    // (its limit is set; past the calendar's own last day the picker keeps its own — src/lib/daterange.ts → maxOf)
    check((await f6.locator('[data-daterange]').getAttribute('data-dr-max')) === addDays(RATES_END['shafa-road'], 1), `${tag} rates: per branch — Shafa Road's own limit`,
      String(await f6.locator('[data-daterange]').getAttribute('data-dr-max')));
    {
      const dlg = await openPicker(p4, f6, 'start', { mobile });
      await tapDay(dlg, U, { mobile });
      const later = await dayState(dlg, addDays(U, 2));
      check(later === 'enabled', `${tag} rates: per branch — Shafa Road takes a departure past Airport Road's limit`, later);
      await press(f6.locator('dialog[data-dr-dialog][open] [data-dr-done]'), mobile).catch(() => {});
    }
    await p4.close();

    // an old link with dates past the last dated night: the message, never a price, nothing sent
    const p5 = await ctx.newPage();
    await p5.goto(`${BASE}${pre}/booking/?branch=airport-road&room=king-room&check_in=${U}&check_out=${addDays(U, 3)}`, { waitUntil: 'networkidle' });
    await p5.waitForSelector('form[data-booking-ready]');
    const f7 = p5.locator('form[data-booking-form]').first();
    const note = f7.locator('[data-quote-note]');
    await p5.waitForFunction((t) => document.querySelector('form[data-booking-form] [data-quote-note]')?.textContent === t, S.form.rates_closed, { timeout: 8000 }).catch(() => {});
    check((await note.textContent()) === S.form.rates_closed && (await note.isVisible()), `${tag} rates: an old link past the last dated night → the message`, await note.textContent());
    check(await f7.locator('[data-quote-table]').isHidden().catch(() => true), `${tag} rates: no price shown for those dates`);
    await f7.locator('label:has(input[name="meals"][value="none"])').click().catch(() => {});
    await f7.locator('input[name="name"]').fill('تجربة النظام');
    await f7.locator('[data-phone-input]').fill('0500000000');
    const n1 = submits.length;
    await f7.locator('[data-submit]').click();
    await p5.waitForTimeout(500);
    check(submits.length === n1, `${tag} rates: those dates are never sent`);
    check((await f7.locator('[data-error-for="check_in"]').textContent()) === S.form.rates_closed && (await f7.locator('[data-form-error]').isVisible()), `${tag} rates: the message on the dates and the WhatsApp hand-off`,
      await f7.locator('[data-error-for="check_in"]').textContent());
    await p5.close();

    // the server's quote (no_rate) and its refusal (422 rates_closed) for dates inside the calendar
    const p6 = await ctx.newPage();
    await p6.goto(`${BASE}${pre}/booking/?branch=airport-road`, { waitUntil: 'networkidle' });
    await p6.waitForSelector('form[data-booking-ready]');
    const f8 = p6.locator('form[data-booking-form]').first();
    mode.noRate = true;
    await pickRange(p6, f8, CI, CO, { mobile });
    await f8.locator('select[name="room"]').selectOption('king-room');
    await p6.waitForFunction((t) => document.querySelector('form[data-booking-form] [data-quote-note]')?.textContent === t, S.form.rates_closed, { timeout: 8000 }).catch(() => {});
    check((await f8.locator('[data-quote-note]').textContent()) === S.form.rates_closed, `${tag} rates: quote_stay no_rate → the message, no price`, await f8.locator('[data-quote-note]').textContent());
    await f8.locator('label:has(input[name="meals"][value="none"])').click().catch(() => {});
    await f8.locator('input[name="name"]').fill('تجربة النظام');
    await f8.locator('[data-phone-input]').fill('0500000000');
    mode.submit = 'rates_422';
    await f8.locator('[data-submit]').click();
    await p6.waitForFunction(() => !document.querySelector('form[data-booking-form] [data-error-for="check_in"]')?.classList.contains('hidden'), null, { timeout: 10000 }).catch(() => {});
    check(p6.url().includes('/booking/') && (await f8.locator('[data-error-for="check_in"]').textContent()) === S.form.rates_closed, `${tag} rates: the server's 422 rates_closed shown, nothing navigates`);
    mode.submit = 'confirmed';
    mode.noRate = false;

    // the nights list of a 2027-style quote (two prices): «سعر الليلة» / "Nightly rate", never «أسعار الموقع 2027»
    mode.labelled = true;
    await f8.locator('select[name="room"]').selectOption('two-bedroom-suite');
    await p6.waitForFunction(() => !document.querySelector('form[data-booking-form] [data-quote-nights]')?.classList.contains('hidden'), null, { timeout: 8000 }).catch(() => {});
    const list = (await f8.locator('[data-quote-nights-list]').textContent()) ?? '';
    const want = L === 'en' ? 'Nightly rate' : 'سعر الليلة';
    check(list.includes(want) && !/أسعار الموقع|Website rates/.test(list), `${tag} rates: the nights list reads «${want}»`, list);
    mode.labelled = false;
    await p6.close();
  }

  await browser.close();
}


const t0 = Date.now();
for (const width of [1440, 375]) for (const lang of ['ar', 'en']) {
  try {
    await run(width, lang);
  } catch (e) {
    fails.push(`${lang}@${width} exception: ${e?.stack || e}`);
  }
}
checks++;
if (turnstileProblem()) fails.push(`Turnstile: ${turnstileProblem()}`);
console.log(`${checks} checks in ${Math.round((Date.now() - t0) / 1000)}s`);
if (fails.length) {
  console.log(`FAIL (${fails.length})`);
  for (const f of [...new Set(fails)]) console.log('  - ' + f);
  process.exit(1);
}
console.log('✓ instant-confirmation checks passed (AR + EN, 1440 + 375; Supabase stubbed)');
