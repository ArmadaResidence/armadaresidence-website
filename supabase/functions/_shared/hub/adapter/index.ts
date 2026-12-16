/**
 * Guest Hub — the inventory adapter (session H5, 14 Nov 2026; spec §8.1, §4.2). ONE interface, one result shape; the
 * assistant never reads a rate, a room or the inventory any other way. Today's source is the dashboard (`dashboard`
 * below — the same RPCs as the website: site_room_catalog, room_from_prices, quote_stay; and, from H8,
 * submit_booking_sourced through hub_book_draft). Nazeel comes only after their written reply (12 Nov 2026), as a second
 * implementation of the same interface; scripts/hub-adapter-check.mjs runs every implementation through the same cases.
 * `book` (H8, 16 Nov 2026): «تأكيد الحجز» on the current summary → public.hub_book_draft (one reservation per draft, the
 * website's own transaction); `modify` and `cancel` exist in the interface and are never callable by the assistant in v1
 * (staff only, spec §2.5).
 */
import { BOOKING_LIMIT_WINDOW_SECONDS, BOOKING_PHONE_LIMIT } from '../../../booking-request/limits.ts';
import { plansFromQuote, type PlanOption } from '../meals.ts';

export interface RoomType {
  branch: string;
  key: string;
  name_ar: string;
  name_en: string;
  size_m2: number | null;
  bed_ar: string | null;
  bed_en: string | null;
  capacity: number;
  extra_beds_max: number;
  bookable: boolean;
  sort: number;
}
export interface Stay {
  branch: string;
  room_type: string;
  check_in: string;
  check_out: string;
  adults: number;
  children: number;
  child_ages: number[] | null;
  extra_beds: number;
  /** 'with' / 'without' (the breakfast choice of 6 Dec 2026) or a meal plan's code (7 Dec 2026) — quote_stay's p_breakfast */
  breakfast: string;
  promo_code?: string | null;
  /** 13 Dec 2026 (seasonal meals, session 2): the event meal the guest added — quote_stay's p_meal_event */
  meal_event?: string | null;
}
/** an event meal offered for a stay and a party (public.meal_events_quote — the booking form's own source) */
export interface EventOption {
  id: string; name_ar: string; name_en: string; description_ar: string | null; description_en: string | null; date: string;
  total: number | null; adults_total: number; children: number; needs_ages: boolean;
}
/** the party a meal-plan list is priced for — as the booking form sends it to meal_plans_quote */
export interface PlanStay {
  branch: string;
  check_in: string;
  check_out: string;
  adults: number;
  children: number;
  child_ages: number[] | null;
}
export interface QuoteLine {
  date: string;
  price: number;
}
export type AdapterResult =
  | { kind: 'confirmed'; ref: string; total: number; booking?: Record<string, unknown> }
  | { kind: 'request'; ref: string; total: number | null; reason: string; booking?: Record<string, unknown> }
  | { kind: 'quote'; total: number; base_total: number | null; instant: boolean; reason: string | null; nights: QuoteLine[]; offer: string | null; offer_en?: string | null; promo?: string | null; extra_beds?: number;
      /** 16 Dec 2026 (multi-room): the room-only part and the meals part of the total, as quote_stay prices them */
      room_total?: number; meals_total?: number }
  | { kind: 'price_changed'; new_total: number }
  /** H8: a second tap on «تأكيد الحجز» — the reservation that draft already made (nothing sent twice) */
  | { kind: 'already'; ref: string; status: string }
  /** H8: a tap on an older summary, a draft no longer open, details missing, the per-phone limit */
  | { kind: 'stale' }
  | { kind: 'incomplete' }
  | { kind: 'limit' }
  | { kind: 'sold_out' }
  /** 6 Dec 2026 (Ahmed): the stay is valid but the website would not confirm it instantly (its reason) — the assistant
   *  never stores a request: reception takes it (hand-off) */
  | { kind: 'not_instant'; reason: string }
  | { kind: 'not_bookable'; reason: string }
  /** 16 Dec 2026 (multi-room, decision 3): fewer rooms of the type free on every night than the guest asked — nothing stored */
  | { kind: 'rooms_short'; free: number; rooms: number }
  | { kind: 'error'; error: string };

export interface InventoryAdapter {
  readonly source: string;
  roomTypes(branch: string): Promise<RoomType[]>;
  /** «يبدأ من» — public.room_from_prices, the website's rule (9 Dec 2026: the lowest room-only rate of the next 30 open
   *  nights with a room to sell, internal.room_from_rows), null when none or prices are hidden */
  fromPrice(branch: string, type: string): Promise<number | null>;
  /** «السعر أولًا» (Ahmed, 27 Nov 2026): every room type of the branch with its «يبدأ من» (public.hub_from_prices — since
   *  9 Dec 2026 the website's own rule internal.room_from_rows, 30 nights; `days` is ignored; a type with no open night
   *  is left out) */
  fromPrices?(branch: string, days: number): Promise<{ key: string; price: number }[]>;
  quote(stay: Stay): Promise<AdapterResult>;
  /** 6 Dec 2026 (meal plans): the breakfast prices in effect on a day at a branch, in the shape of site_fees' breakfast
   *  ({adult, child_tiers [{max_age, price}]}) — from public.meal_plans_quote; null when it cannot be read or prices are hidden */
  breakfastOn?(branch: string, day: string): Promise<{ adult: number; child_tiers: { max_age: number; price: number }[] } | null>;
  /** meal plans in the chat (Ahmed, 7 Dec 2026): the plans the booking form offers for this branch, stay and party —
   *  public.meal_plans_quote, the form's own source; null when it cannot be read or the branch shows no prices */
  mealPlans?(stay: PlanStay): Promise<PlanOption[] | null>;
  /** 13 Dec 2026: the event meals offered for this stay, party and plan (only those offered); [] when none, null when unread */
  mealEvents?(stay: PlanStay & { plan: string }): Promise<EventOption[] | null>;
  book(draft: { id: string; version: number; ref: string }): Promise<AdapterResult>;
  /** 16 Dec 2026 (Ahmed — multi-room booking, same type): the rooms of one type the website may still sell on EVERY night of
   *  the stay (public.hub_rooms_free; a closed night = 0); 0 when it cannot be read */
  roomsFree?(branch: string, type: string, checkIn: string, checkOut: string): Promise<number>;
  /** 16 Dec 2026: «إرسال طلب الحجز» on a summary of N rooms → public.hub_book_draft_multi (N requests in one transaction, all
   *  or none, one group; refs[0] = the number the guest sees) */
  bookMulti?(draft: { id: string; version: number; refs: string[] }): Promise<AdapterResult>;
  /** 6 Dec 2026: the nearest arrival dates (same nights, at most 3) with a room of that type open and priced —
   *  public.hub_alt_dates_for; [] when none or the read fails */
  altDates?(branch: string, type: string, checkIn: string, nights: number): Promise<{ check_in: string; check_out: string }[]>;
  modify?(ref: string): Promise<AdapterResult>;
  cancel?(ref: string): Promise<AdapterResult>;
  /** 6 Dec 2026 (Ahmed): a reference typed in the conversation that is not on the guest's number → a cancellation request
   *  (public.hub_cancel_foreign: requested | already | own | not_found); never the booking's details */
  cancelForeign?(conversation: string, ref: string): Promise<{ status: string; request_id?: string; created?: boolean }>;
}

/** the per-phone booking rule of booking-request (reused, never copied — spec §7.4): H8's book() applies it */
export const BOOKING_LIMIT = { per_phone: BOOKING_PHONE_LIMIT, window_seconds: BOOKING_LIMIT_WINDOW_SECONDS } as const;

type Rpc = (fn: string, args: Record<string, unknown>) => Promise<unknown>;

// deno-lint-ignore no-explicit-any
type Json = any;

/** the dashboard source (spec §8.1): the website's own RPCs, read at the moment of the turn */
export function dashboardAdapter(rpc: Rpc): InventoryAdapter {
  let catalog: Promise<RoomType[]> | null = null;
  let froms: Promise<Map<string, number>> | null = null;
  const all = () =>
    (catalog ??= (async () => {
      const rows = (await rpc('site_room_catalog', {})) as Json[];
      return (Array.isArray(rows) ? rows : [])
        .filter((r) => r && r.on_site)
        .map((r) => ({
          branch: String(r.branch), key: String(r.slug), name_ar: String(r.name_ar ?? ''), name_en: String(r.name_en ?? ''),
          size_m2: typeof r.size_m2 === 'number' ? r.size_m2 : null, bed_ar: r.bed_ar ?? null, bed_en: r.bed_en ?? null,
          capacity: Number(r.capacity ?? 0), extra_beds_max: Number(r.extra_beds_max ?? 0), bookable: r.bookable !== false, sort: Number(r.sort ?? 0),
        }))
        .sort((a, b) => a.branch.localeCompare(b.branch) || a.sort - b.sort || a.key.localeCompare(b.key));
    })());
  return {
    source: 'dashboard',
    async roomTypes(branch) {
      return (await all()).filter((r) => r.branch === branch);
    },
    async fromPrice(branch, type) {
      froms ??= (async () => {
        const rows = (await rpc('room_from_prices', {})) as Json[];
        return new Map((Array.isArray(rows) ? rows : []).filter((r) => r && Number.isFinite(Number(r.from_price))).map((r) => [`${r.branch}/${r.room_slug}`, Number(r.from_price)]));
      })();
      const v = (await froms).get(`${branch}/${type}`);
      return typeof v === 'number' && v > 0 ? v : null;
    },
    async fromPrices(branch, days) {
      const rows = (await rpc('hub_from_prices', { p_branch: branch, p_days: days })) as Json[];
      return (Array.isArray(rows) ? rows : []).filter((r) => r && Number(r.from_price) > 0).map((r) => ({ key: String(r.room_slug), price: Number(r.from_price) }));
    },
    async breakfastOn(branch, day) {
      try {
        const next = new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
        const r = (await rpc('meal_plans_quote', { p_branch: branch, p_check_in: day, p_check_out: next, p_adults: 1, p_children: 0, p_children_ages: null })) as Json;
        const plan = Array.isArray(r?.plans) ? r.plans.find((x: Json) => x?.plan === 'bed_and_breakfast') : null;
        const adult = Number(plan?.meals_total);
        if (!r?.ok || !r.prices || !plan?.ok || !Number.isFinite(adult) || adult <= 0) return null;
        const tiers = (Array.isArray(r.child_tiers) ? r.child_tiers : []).map((t: Json) => ({ max_age: Number(t?.max_age), price: Math.round(adult * Number(t?.pct) / 100 * 100) / 100 }));
        return { adult, child_tiers: tiers.filter((t: { max_age: number; price: number }) => Number.isInteger(t.max_age) && Number.isFinite(t.price)) };
      } catch {
        return null;
      }
    },
    async mealPlans(s) {
      try {
        // the form's arguments (src/lib/booking-form.ts runPlans): adults at least 1; the children with their ages only once
        // every age is known, else none (the adults' add-on)
        const agesKnown = s.children <= 0 || (Array.isArray(s.child_ages) && s.child_ages.length === s.children);
        const r = await rpc('meal_plans_quote', { p_branch: s.branch, p_check_in: s.check_in, p_check_out: s.check_out, p_adults: Math.max(1, s.adults),
          p_children: agesKnown ? Math.max(0, s.children) : 0, p_children_ages: agesKnown && s.children > 0 ? s.child_ages : null });
        const n = Math.round((Date.parse(`${s.check_out}T00:00:00Z`) - Date.parse(`${s.check_in}T00:00:00Z`)) / 86_400_000);
        return plansFromQuote(r, n);
      } catch {
        return null;
      }
    },
    async mealEvents(s) {
      try {
        const agesKnown = s.children <= 0 || (Array.isArray(s.child_ages) && s.child_ages.length === s.children);
        const r = (await rpc('meal_events_quote', { p_branch: s.branch, p_check_in: s.check_in, p_check_out: s.check_out, p_adults: Math.max(1, s.adults),
          p_children: Math.max(0, s.children), p_children_ages: agesKnown && s.children > 0 ? s.child_ages : null, p_children_bands: null, p_plan: s.plan })) as Json;
        if (!r?.ok || !Array.isArray(r.events)) return null;
        return (r.events as Json[]).filter((x) => x?.ok && x.id).map((x) => ({
          id: String(x.id), name_ar: String(x.name_ar), name_en: String(x.name_en), description_ar: x.description_ar ?? null, description_en: x.description_en ?? null,
          date: String(x.date), total: x.total === null || x.total === undefined ? null : Number(x.total), adults_total: Number(x.adults_total ?? 0),
          children: Number(x.children ?? 0), needs_ages: x.needs_ages === true,
        }));
      } catch {
        return null;
      }
    },
    async quote(s) {
      if (!(await all()).some((r) => r.branch === s.branch && r.key === s.room_type)) return { kind: 'not_bookable', reason: 'not_bookable' };
      let q: Json;
      try {
        q = await rpc('quote_stay', {
          p_branch: s.branch, p_room: s.room_type, p_check_in: s.check_in, p_check_out: s.check_out, p_adults: s.adults, p_children: s.children,
          p_children_ages: s.child_ages, p_extra_beds: s.extra_beds, p_breakfast: s.breakfast, ...(s.promo_code ? { p_promo_code: s.promo_code } : {}),
          ...(s.meal_event ? { p_meal_event: s.meal_event } : {}),
        });
      } catch (e) {
        return { kind: 'error', error: String((e as Error)?.message ?? e).slice(0, 80) };
      }
      return quoteResult(q);
    },
    async book(d) {
      // H8 (16 Nov 2026): hub_book_draft → submit_booking_sourced, ONE reservation per draft (spec §2.7)
      let r: Json;
      try {
        r = await rpc('hub_book_draft', { p_draft: d.id, p_version: d.version, p_ref: d.ref });
      } catch (e) {
        return { kind: 'error', error: String((e as Error)?.message ?? e).slice(0, 80) };
      }
      return bookResult(r);
    },
    async roomsFree(branch, type, checkIn, checkOut) {
      try {
        const n = Number(await rpc('hub_rooms_free', { p_branch: branch, p_room: type, p_check_in: checkIn, p_check_out: checkOut }));
        return Number.isInteger(n) && n > 0 ? n : 0;
      } catch {
        return 0;
      }
    },
    async bookMulti(d) {
      let r: Json;
      try {
        r = await rpc('hub_book_draft_multi', { p_draft: d.id, p_version: d.version, p_refs: d.refs });
      } catch (e) {
        return { kind: 'error', error: String((e as Error)?.message ?? e).slice(0, 80) };
      }
      return bookResult(r);
    },
    async cancelForeign(conversation, ref) {
      try {
        const r = (await rpc('hub_cancel_foreign', { p_conversation: conversation, p_ref: ref })) as Json;
        return { status: String(r?.status ?? 'not_found'), request_id: r?.request_id ? String(r.request_id) : undefined, created: r?.created === true };
      } catch {
        return { status: 'error' };
      }
    },
    async altDates(branch, type, checkIn, nights) {
      try {
        const rows = (await rpc('hub_alt_dates_for', { p_branch: branch, p_room: type, p_check_in: checkIn, p_nights: nights })) as Json[];
        return (Array.isArray(rows) ? rows : []).filter((x) => x && x.check_in && x.check_out).map((x) => ({ check_in: String(x.check_in), check_out: String(x.check_out) }));
      } catch {
        return [];
      }
    },
  };
}

/** hub_book_draft's answer → the one result shape (the stored booking's details ride along for the notifications) */
export function bookResult(r: Json): AdapterResult {
  switch (r?.status) {
    case 'confirmed':
      return { kind: 'confirmed', ref: String(r.ref), total: Number(r.quote?.total ?? 0), booking: r };
    case 'request':
      return { kind: 'request', ref: String(r.ref), total: Number.isFinite(Number(r.quote?.total)) ? Number(r.quote.total) : null, reason: String(r.reason ?? 'request'), booking: r };
    case 'already':
      return { kind: 'already', ref: String(r.ref), status: String(r.booking_status ?? '') };
    case 'price_changed':
      return { kind: 'price_changed', new_total: Number(r.new_total) };
    case 'sold_out':
      return { kind: 'sold_out' };
    case 'not_instant':
      return { kind: 'not_instant', reason: String(r.reason ?? 'request').slice(0, 40) };
    case 'not_bookable':
      return { kind: 'not_bookable', reason: String(r.reason ?? 'not_bookable') };
    case 'stale':
    case 'not_found':
      return { kind: 'stale' };
    case 'incomplete':
      return { kind: 'incomplete' };
    case 'limit':
      return { kind: 'limit' };
    case 'rooms_short':
      return { kind: 'rooms_short', free: Math.max(0, Number(r.free ?? 0)), rooms: Number(r.rooms ?? 0) };
    default:
      return { kind: 'error', error: String(r?.status ?? 'no_answer').slice(0, 40) };
  }
}

/** quote_stay's answer ({ok, prices, instant, reason, quote: {nights, total, base_total, offer …}}) → the one result shape */
export function quoteResult(q: Json): AdapterResult {
  if (!q || typeof q !== 'object') return { kind: 'error', error: 'no_answer' };
  const r = q.reason ? String(q.reason) : null;
  if (q.ok === false || q.prices === false || !q.quote) {
    if (r === 'sold_out') return { kind: 'sold_out' };
    return { kind: 'not_bookable', reason: r ?? (q.prices === false ? 'prices_hidden' : 'not_bookable') };
  }
  const x = q.quote;
  const total = Number(x.total);
  if (!Number.isFinite(total) || total <= 0) return r === 'sold_out' ? { kind: 'sold_out' } : { kind: 'not_bookable', reason: r ?? 'no_rate' };
  const nights = Array.isArray(x.nights) ? x.nights.map((n: Json) => ({ date: String(n.night ?? n.date ?? ''), price: Number(n.price ?? 0) })) : [];
  const base = Number(x.base_total);
  return {
    kind: 'quote', total, base_total: Number.isFinite(base) && base > total ? base : null,
    instant: q.instant === true, reason: q.instant === true ? null : r ?? 'request', nights,
    offer: x.offer && typeof x.offer === 'object' ? String(x.offer.title_ar ?? x.offer.title ?? x.offer.slug ?? '') || null : null,
    offer_en: x.offer && typeof x.offer === 'object' ? String(x.offer.title_en ?? x.offer.title_ar ?? '') || null : null,
    // H8: the code's verdict (an «إياب» members' code is kept only when applied) and the extra beds priced
    promo: typeof q.promo?.status === 'string' ? String(q.promo.status) : null,
    extra_beds: Number.isFinite(Number(x.extra_beds)) ? Number(x.extra_beds) : undefined,
    ...(Number.isFinite(Number(x.room_total)) ? { room_total: Number(x.room_total) } : {}),
    ...(Number.isFinite(Number(x.meals_total)) ? { meals_total: Number(x.meals_total) } : {}),
  };
}
