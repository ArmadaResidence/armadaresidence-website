/**
 * Runtime prices (phase 2a, DECISIONS.md 2026-10-25 decision 4): the site never bakes a price into HTML or JS — it
 * reads two read-only Supabase RPCs at runtime with the project's publishable key (public by design; RLS and the
 * EXECUTE grants protect everything else). `quote_stay` prices one stay for the booking form; `room_from_prices`
 * gives «يبدأ من» per room type for the room pages — since 9 Dec 2026 the ONE rule internal.room_from_rows (migration
 * 20261209300000): the lowest room-only rate of the next 30 nights that are open, have a room to sell and a rate, for
 * types offered on the site; the assistant reads the same rule. Read at runtime, so it is right every day. Both answer nothing
 * while the branch's show_prices switch is off, and every caller must render fine with no price at all.
 * Pure browser module: no imports from content/ (the strings travel with the component that uses it).
 */
import { sarText, type Locale } from '../../supabase/functions/booking-request/rules.ts';

export interface QuoteNight {
  night: string;
  price: number;
  /** override label in Arabic / English (English content shows label_en or none — never Arabic text) */
  label: string | null;
  label_en?: string | null;
}
export interface Quote {
  nights: QuoteNight[];
  count: number;
  room_total: number | null;
  breakfast: 'with' | 'without';
  breakfast_total: number | null;
  needs_ages: boolean;
  breakfast_adult: number;
  extra_beds: number;
  extra_bed_fee: number;
  extra_beds_total: number;
  total: number | null;
  currency: 'SAR';
  /** the meal plan (6 Dec 2026): its code, names and each meal's line (adults and children, the plan's discount inside) */
  meal_plan?: string | null;
  meal_plan_name_ar?: string | null;
  meal_plan_name_en?: string | null;
  plan_ok?: boolean;
  meals?: { lines?: { meal: string; name_ar?: string | null; name_en?: string | null; adults?: number; total: number | null }[]; discount_pct?: number | null } | null;
  meals_total?: number | null;
  /** the total before the offer and its discount (2 Nov 2026, «العروض» — the server applies at most one offer) */
  base_total?: number | null;
  discount?: number;
  offer?: QuoteOffer | null;
  /** the event meal the guest picked (13 Dec 2026, «وجبات المناسبات») and its total — inside total; ok false = not offered */
  event?: EventPrice | null;
  event_total?: number | null;
}
/** An event meal priced for the whole party (internal.price_event): once, after any offer. */
export interface EventPrice {
  id: string;
  name_ar: string;
  name_en: string;
  description_ar?: string | null;
  description_en?: string | null;
  /** the night it belongs to (ISO) */
  date: string;
  ok: boolean;
  reason?: string | null;
  people: number;
  adults: number;
  children: number;
  adult_price: number;
  adults_total: number;
  children_total: number | null;
  /** before the plan-dinner credit; the credit (the plan's dinner of that night, when the event replaces it) */
  gross: number | null;
  dinner_credit?: { night: string; adult_price: number; total: number } | null;
  replaces_dinner?: boolean;
  needs_ages?: boolean;
  total: number | null;
}
export interface QuoteOffer {
  id: string;
  slug: string;
  title_ar: string;
  title_en: string;
  kind: string;
  promo_code: string | null;
  discount: number;
}
export interface QuoteResult {
  ok: boolean;
  prices: boolean;
  instant: boolean;
  reason: string | null;
  /** the instant limits (Settings) so the reasons can say «أطول من {n} ليلة» / «بعد الساعة {time}» */
  limits?: { same_day_cutoff?: string; max_nights?: number };
  room?: { slug: string; name_ar: string; name_en: string };
  quote?: Quote;
  /** the typed promo code and what the database says about it (applied | better_offer | unpriced | unknown | …) */
  promo?: { code: string; status: string } | null;
}
export interface QuoteParams {
  branch: string;
  room: string;
  check_in: string;
  check_out: string;
  adults: number;
  children: number;
  children_ages: number[] | null;
  /** one age band per child (7 Dec 2026 — Settings → meal_child_tiers); children_ages then carries the ages they stand
   *  for, used only while the database does not take bands yet (withBands) */
  children_bands?: number[] | null;
  extra_beds: number;
  /** the meal plan code (6 Dec 2026) — or the former with / without; '' = room only */
  breakfast: string;
  /** upper case, '' = none */
  promo_code?: string;
  /** the event meal's id (13 Dec 2026) — sent only when one is picked, so the form works before the database has it */
  meal_event?: string;
}
export interface Supa {
  url: string;
  key: string;
}

async function rpc<T>(s: Supa, fn: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`${s.url}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: s.key, Authorization: `Bearer ${s.key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
    signal,
  });
  if (!res.ok) throw new Error(`${fn} ${res.status}`);
  return (await res.json()) as T;
}

/** The children's age bands (7 Dec 2026): the two quotes take p_children_bands once migration 20261207600000 is on the
 *  database. Until then the RPC refuses the unknown argument, and the same quote is asked again with the ages the bands
 *  stand for (the oldest age of each band, which the database prices as that band) — so the form works before and after
 *  the migration, and stops retrying on this page once it knows. */
let bandsArg: boolean | null = null;
async function withBands<T>(fn: string, args: Record<string, unknown>, bands: number[] | null | undefined, ages: number[] | null, s: Supa, signal?: AbortSignal): Promise<T> {
  if (bands && bandsArg !== false) {
    try {
      const out = await rpc<T>(s, fn, { ...args, p_children_ages: null, p_children_bands: bands }, signal);
      bandsArg = true;
      return out;
    } catch (e) {
      if (signal?.aborted || bandsArg === true) throw e;
      bandsArg = false;
    }
  }
  return rpc<T>(s, fn, { ...args, p_children_ages: ages }, signal);
}

/** Price of one stay, or null when the service cannot be reached (the form then shows no price, never an error). */
export async function quoteStay(s: Supa, p: QuoteParams, signal?: AbortSignal): Promise<QuoteResult | null> {
  if (!s.url || !s.key) return null;
  try {
    return await withBands<QuoteResult>(
      'quote_stay',
      {
        p_branch: p.branch,
        p_room: p.room,
        p_check_in: p.check_in,
        p_check_out: p.check_out,
        p_adults: p.adults,
        p_children: p.children,
        p_extra_beds: p.extra_beds,
        p_breakfast: p.breakfast || 'without',
        ...(p.promo_code ? { p_promo_code: p.promo_code } : {}),
        ...(p.meal_event ? { p_meal_event: p.meal_event } : {}),
      },
      p.children_bands,
      p.children_ages,
      s,
      signal,
    );
  } catch {
    return null;
  }
}

/** The last night with a dated rate per branch (public.rates_until, 9 Dec 2026 — «الأساسي» never prices a stay): the
 *  calendar's last departure is the day after it. A branch with no dated rate answers null; null overall = unreachable
 *  (the calendar keeps its default and the server still refuses such nights). */
export async function ratesUntil(s: Supa): Promise<Record<string, string | null> | null> {
  if (!s.url || !s.key) return null;
  try {
    const r = await rpc<Record<string, string | null>>(s, 'rates_until', {});
    return r && typeof r === 'object' ? r : null;
  } catch {
    return null;
  }
}

/** One plan of public.meal_plans_quote (6 Dec 2026): priced for the party when the branch shows prices. */
export interface MealPlanPrice {
  plan: string;
  name_ar: string;
  name_en: string;
  meals: string[];
  /** the plan's meals by name, in order (13 Dec 2026 — the database's names) */
  meal_names?: { code: string; name_ar: string; name_en: string }[];
  ok: boolean;
  /** closed: stop-sold on a night of the stay by a period of «الوجبات والخطط» (13 Dec 2026) — shown like unpriced */
  reason?: 'off' | 'unpriced' | 'closed' | 'unknown' | null;
  unpriced?: string[];
  needs_ages?: boolean;
  discount_pct?: number | null;
  meals_total?: number | null;
  per_night?: number | null;
}
export interface MealPlansResult {
  ok: boolean;
  prices?: boolean;
  plans?: MealPlanPrice[];
  /** Settings → meal_child_tiers (when prices are shown): the children's age bands */
  child_tiers?: { max_age: number; pct: number }[] | null;
}
/** The plans a branch offers for a stay, priced for the party; null when the service cannot be reached. */
export async function mealPlansQuote(
  s: Supa,
  p: { branch: string; check_in: string; check_out: string; adults: number; children: number; children_ages: number[] | null; children_bands?: number[] | null },
  signal?: AbortSignal,
): Promise<MealPlansResult | null> {
  if (!s.url || !s.key) return null;
  try {
    return await withBands<MealPlansResult>(
      'meal_plans_quote',
      { p_branch: p.branch, p_check_in: p.check_in, p_check_out: p.check_out, p_adults: p.adults, p_children: p.children },
      p.children_bands,
      p.children_ages,
      s,
      signal,
    );
  } catch {
    return null;
  }
}

/** The event meals offered for a stay and a party (public.meal_events_quote, 13 Dec 2026): only those offered — the branch
 *  switch on, the night inside the stay, before the cut-off, seats for the party — each priced for the whole party once
 *  (the plan prices its dinner credit). [] when none; null when the service (or the function) cannot be reached. */
export async function mealEventsQuote(
  s: Supa,
  p: { branch: string; check_in: string; check_out: string; adults: number; children: number; children_ages: number[] | null; children_bands?: number[] | null; plan: string },
  signal?: AbortSignal,
): Promise<EventPrice[] | null> {
  if (!s.url || !s.key) return null;
  try {
    const r = await rpc<{ ok: boolean; events?: EventPrice[] }>(
      s,
      'meal_events_quote',
      { p_branch: p.branch, p_check_in: p.check_in, p_check_out: p.check_out, p_adults: p.adults, p_children: p.children,
        p_children_ages: p.children_bands ? null : p.children_ages, p_children_bands: p.children_bands ?? null, p_plan: p.plan || 'room_only' },
      signal,
    );
    return r && r.ok && Array.isArray(r.events) ? r.events.filter((e) => e && e.ok) : [];
  } catch {
    return null;
  }
}

const FROM_KEY = 'armada_from_prices';
const FROM_TTL = 5 * 60 * 1000;
let fromInflight: Promise<Map<string, number>> | null = null;

/** «يبدأ من» per `branch/slug`, cached for five minutes per tab; an empty map when nothing is published or offline. */
export function roomFromPrices(s: Supa): Promise<Map<string, number>> {
  if (!s.url || !s.key) return Promise.resolve(new Map());
  try {
    const raw = sessionStorage.getItem(FROM_KEY);
    if (raw) {
      const c = JSON.parse(raw) as { at: number; rows: [string, number][] };
      if (Date.now() - c.at < FROM_TTL) return Promise.resolve(new Map(c.rows));
    }
  } catch {
    /* storage unavailable */
  }
  fromInflight ??= rpc<{ branch: string; room_slug: string; from_price: number }[]>(s, 'room_from_prices', {})
    .then((rows) => {
      const m = new Map(rows.map((r) => [`${r.branch}/${r.room_slug}`, Number(r.from_price)]));
      try {
        sessionStorage.setItem(FROM_KEY, JSON.stringify({ at: Date.now(), rows: [...m] }));
      } catch {
        /* storage unavailable */
      }
      return m;
    })
    .catch(() => new Map<string, number>())
    .finally(() => (fromInflight = null));
  return fromInflight;
}

export interface SiteRoomType {
  branch: string;
  slug: string;
  name_ar: string;
  name_en: string;
  bookable: boolean;
  capacity: number;
  extra_beds_max: number;
}
const ROOMS_KEY = 'armada_site_rooms';
let roomsInflight: Promise<SiteRoomType[] | null> | null = null;

/** Room availability on the website (dashboard «الغرف», phase 2a.1): every active room type with its `bookable` flag,
 *  cached five minutes per tab; null when the service cannot be reached (the static list then stands). */
export function siteRoomTypes(s: Supa): Promise<SiteRoomType[] | null> {
  if (!s.url || !s.key) return Promise.resolve(null);
  try {
    const raw = sessionStorage.getItem(ROOMS_KEY);
    if (raw) {
      const c = JSON.parse(raw) as { at: number; rows: SiteRoomType[] };
      if (Date.now() - c.at < FROM_TTL) return Promise.resolve(c.rows);
    }
  } catch {
    /* storage unavailable */
  }
  roomsInflight ??= rpc<SiteRoomType[]>(s, 'site_room_types', {})
    .then((rows) => {
      try {
        sessionStorage.setItem(ROOMS_KEY, JSON.stringify({ at: Date.now(), rows }));
      } catch {
        /* storage unavailable */
      }
      return rows;
    })
    .catch(() => null)
    .finally(() => (roomsInflight = null));
  return roomsInflight;
}

/** «185 ريالًا» / "SAR 185" (rules.ts sarText — one rule for the site, the emails and the dashboard). */
export const money = (amount: number, locale: Locale): string => sarText(amount, locale);

/** "20:00" → «8:00 مساءً» / "8:00 pm" — guests read 12-hour times, like the rest of the site (approved 25 Oct 2026). */
export function time12(hhmm: string, locale: Locale): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm);
  if (!m) return hhmm;
  const h = Number(m[1]);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const pm = h >= 12;
  return locale === 'ar' ? `${h12}:${m[2]} ${pm ? 'مساءً' : 'صباحًا'}` : `${h12}:${m[2]} ${pm ? 'pm' : 'am'}`;
}
