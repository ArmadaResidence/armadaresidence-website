// The price answers of the LOCAL-BUILD browser checks (Ahmed, 27 Dec 2026 — DECISIONS.md 2026-12-27 «The database
// stall»): a check that judges a build on this machine or a runner never reaches the production database. Every page
// with the booking form asks for its prices at load; on 26 Dec the checks of 12 deploys sent 14,397 such requests.
//
// live-data.mjs answers from here when check-all serves a local build (ARMADA_LIVE_DATA=fixture). The answers have the
// exact shapes of the seven read-only RPCs (read from production 27 Dec 2026) and one consistent set of made-up
// prices: every night 200 (a two-bedroom suite 255), breakfast 20 an adult, children free up to 6 and half up to 12,
// rates to 31 December of next year. The room types are the build's own (content/rooms.generated.json, else rooms.json,
// with dist/_availability.json's open / closed), so the form shows what the build shows. A check that is about a price
// keeps its own stub, which always wins. The real integration is judged once per deploy by live-smoke-check.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const J = (f) => JSON.parse(readFileSync(f, 'utf8'));
const DAY = 864e5;
const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const TIERS = [{ pct: 0, max_age: 6 }, { pct: 50, max_age: 12 }];
const BREAKFAST = 20;
const MEAL = { meal: 'breakfast', name_ar: 'الإفطار', name_en: 'Breakfast' };
const PLANS = {
  room_only: { name_ar: 'الغرفة فقط', name_en: 'Room only', meals: [] },
  bed_and_breakfast: { name_ar: 'شامل الإفطار', name_en: 'Breakfast included', meals: ['breakfast'] },
};
const PLAN_OF = { without: 'room_only', with: 'bed_and_breakfast' };

/** the build's room types as site_room_types answers them */
export function roomTypes(root = '.') {
  const file = ['rooms.generated.json', 'rooms.json'].map((f) => join(root, 'content', f)).find(existsSync);
  const avail = existsSync(join(root, 'dist', '_availability.json')) ? J(join(root, 'dist', '_availability.json')) : {};
  return J(file).rooms.filter((r) => r.show_on_site).map((r) => {
    const k = `${r.branch}/${r.slug}`;
    return { branch: r.branch, slug: r.slug, name_ar: r.name_ar, name_en: r.name_en, bookable: (avail.rooms?.[k] ?? r.availability) === 'available',
      capacity: r.capacity, extra_beds_max: r.extra_beds_max ?? 0, show_home: Boolean(avail.home?.[k] ?? r.show_home) };
  });
}

const nightly = (r) => ((r?.capacity ?? 2) > 2 ? 255 : 200);
/** one child's share of the adult price: by band (Settings tiers, then the adult price) or by age */
const share = (a) => {
  const n = Number(a.p_children) || 0;
  const list = Array.isArray(a.p_children_bands) ? a.p_children_bands.map((b) => [0, 0.5, 1][b] ?? 1)
    : Array.isArray(a.p_children_ages) ? a.p_children_ages.map((y) => (y <= 6 ? 0 : y <= 12 ? 0.5 : 1)) : [];
  return list.length === n ? list : null; // null = the ages are still missing
};
function plan(code, a, nights) {
  const p = PLANS[code];
  const shares = share(a);
  const needs = p.meals.length > 0 && shares === null;
  const adults = Number(a.p_adults) || 1;
  const adultsTotal = p.meals.length * BREAKFAST * adults * nights;
  const childrenTotal = needs ? null : p.meals.length * BREAKFAST * (shares ?? []).reduce((s, x) => s + x, 0) * nights;
  const total = needs ? null : adultsTotal + childrenTotal;
  return { ok: true, plan: code, sort: Object.keys(PLANS).indexOf(code), meals: p.meals, reason: null, name_ar: p.name_ar, name_en: p.name_en, discount: 0, unpriced: [],
    per_night: total === null ? null : total / nights, meal_names: p.meals.map(() => ({ code: MEAL.meal, name_ar: MEAL.name_ar, name_en: MEAL.name_en })), needs_ages: needs,
    meals_total: total, discount_pct: null, breakfast_total: total,
    lines: p.meals.map(() => ({ ...MEAL, adults, adult_price: BREAKFAST, adults_total: adultsTotal, children_total: childrenTotal, total })) };
}

/** fn + its arguments → the answer (parsed). Unknown function → undefined. */
export function fixtureAnswer(fn, a = {}, { rooms = roomTypes(), today = new Date(Date.now() + 3 * 36e5).toISOString().slice(0, 10) } = {}) {
  const until = `${Number(today.slice(0, 4)) + 1}-12-31`;
  const nights = Math.round((Date.parse(a.p_check_out) - Date.parse(a.p_check_in)) / DAY);
  const stay = Number.isFinite(nights) && nights > 0;
  switch (fn) {
    case 'rates_until':
      return Object.fromEntries([...new Set(rooms.map((r) => r.branch))].map((b) => [b, until]));
    case 'site_room_types':
      return rooms;
    case 'room_from_prices':
      return rooms.filter((r) => r.bookable).map((r) => ({ branch: r.branch, room_slug: r.slug, from_price: nightly(r) }));
    case 'offer_from_prices':
      return [];
    case 'meal_events_quote':
      return { ok: true, events: [] };
    case 'meal_plans_quote':
      if (!stay) return { ok: false };
      return { ok: true, prices: true, plans: Object.keys(PLANS).map((c) => { const { lines, ...p } = plan(c, a, nights); return p; }), child_tiers: TIERS };
    case 'quote_stay': {
      const room = rooms.find((r) => r.branch === a.p_branch && r.slug === a.p_room);
      const code = PLAN_OF[a.p_breakfast] ?? a.p_breakfast;
      if (!stay || !room || !PLANS[code]) return { ok: false, prices: false, instant: false, reason: 'unknown' };
      if (addDays(a.p_check_out, -1) > until) return { ok: true, prices: false, instant: false, reason: 'no_rate', limits: {} };
      const beds = Number(a.p_extra_beds) || 0;
      const m = plan(code, a, nights);
      const roomTotal = nightly(room) * nights;
      const total = m.meals_total === null ? null : roomTotal + m.meals_total + beds * 50 * nights;
      const reason = beds ? 'extra_beds' : null;
      return { ok: true, prices: true, instant: !reason && total !== null && room.bookable, reason, limits: { same_day_cutoff: '23:45', max_nights: 90 }, promo: null,
        room: { slug: room.slug, name_ar: room.name_ar, name_en: room.name_en },
        quote: { count: nights, nights: Array.from({ length: nights }, (_, i) => ({ night: addDays(a.p_check_in, i), price: nightly(room), label: null, label_en: null })), room_total: roomTotal,
          currency: 'SAR', meal_plan: code, meal_plan_name_ar: m.name_ar, meal_plan_name_en: m.name_en, plan_ok: true, meals: m, meals_total: m.meals_total,
          breakfast: code === 'room_only' ? 'without' : 'with', breakfast_total: m.meals_total, breakfast_adult: BREAKFAST, needs_ages: m.needs_ages,
          extra_beds: beds, extra_bed_fee: 50, extra_beds_total: beds * 50 * nights, base_total: total, discount: 0, offer: null, total } };
    }
    default:
      return undefined;
  }
}
