/**
 * Booking-request validation rules (23 Oct 2026) — ONE implementation shared by the browser form
 * (src/components/BookingForm.astro, through Vite), the Edge Function (Deno) and scripts/email-preview.mjs (Node).
 * Pure TypeScript with erasable syntax only and no runtime imports, so every runtime can load it. The phone check
 * is injected (`ctx.phone`) because the browser loads libphonenumber-js lazily and Deno imports it via npm:.
 */

export type Locale = 'ar' | 'en';
export type Breakfast = 'with' | 'without';
export const BREAKFAST: Breakfast[] = ['with', 'without'];

/** Meal plans (Ahmed, 6 Dec 2026 — DECISIONS.md «2027 website rates, inventory, meal plans and short booking form»): the
 *  six built-in codes of public.meal_plans, in the form's order (their cards are in the page). Since 13 Dec 2026 a plan can
 *  be added from «الوجبات والخطط» (any code of PLAN_CODE): names, meals and prices live in the database (meals, meal_plans,
 *  meal_prices), which alone decides whether a plan is offered for a stay. */
export const MEAL_PLANS = ['room_only', 'bed_and_breakfast', 'half_board', 'full_board', 'lunch_only', 'dinner_only'] as const;
export type BuiltinMealPlan = (typeof MEAL_PLANS)[number];
/** a plan code: one of the six, or one made from a new plan's English name (13 Dec 2026) */
export type MealPlan = string;
export type Meal = string;
/** the code a plan or meal may have (public.meal_plans / public.meals check), never a word with a meaning of its own */
export const PLAN_CODE = /^[a-z][a-z0-9_]{2,29}$/;
const PLAN_RESERVED = ['none', 'ask', 'with', 'without', 'any'];
/** The meals of the six built-in plans — the same lists as the database seed (fixed once created). */
export const PLAN_MEALS: Record<BuiltinMealPlan, Meal[]> = {
  room_only: [],
  bed_and_breakfast: ['breakfast'],
  half_board: ['breakfast', 'dinner'],
  full_board: ['breakfast', 'lunch', 'dinner'],
  lunch_only: ['lunch'],
  dinner_only: ['dinner'],
};
export const isBuiltinPlan = (v: unknown): v is BuiltinMealPlan => (MEAL_PLANS as readonly string[]).includes(String(v));
export const isMealPlan = (v: unknown): v is MealPlan => PLAN_CODE.test(String(v)) && !PLAN_RESERVED.includes(String(v));
/** The plan of a request: an explicit plan, else the former breakfast choice (an older page), else null. */
export function resolveMealPlan(plan: unknown, breakfast: unknown): MealPlan | null {
  const p = String(plan ?? '').trim();
  if (p) return isMealPlan(p) ? p : null;
  const b = String(breakfast ?? '').trim();
  if (b === 'with') return 'bed_and_breakfast';
  if (b === 'without') return 'room_only';
  return null;
}
/** The breakfast column a plan stores (kept for every reader of reservations.breakfast); a new plan's meals are the
 *  database's — the database sets the stored column itself (submit_booking). */
export const planBreakfast = (plan: MealPlan): Breakfast => (isBuiltinPlan(plan) && PLAN_MEALS[plan].includes('breakfast') ? 'with' : 'without');
/** «{meals} يوميًا» / "{meals} daily" for a plan without an approved line of its own (13 Dec 2026): the meal names joined
 *  with « و» in Arabic, "A, B and c" in English (the first name as written, the others lower-cased at their first letter). */
export function mealsDailyLine(names: string[], L: Locale, pattern: string): string {
  const n = names.map((x) => String(x ?? '').trim()).filter(Boolean);
  if (!n.length) return '';
  let joined: string;
  if (L === 'ar') joined = n.join(' و');
  else {
    const t = n.map((x, i) => (i === 0 ? x : x.charAt(0).toLowerCase() + x.slice(1)));
    joined = t.length === 1 ? t[0] : `${t.slice(0, -1).join(', ')} and ${t[t.length - 1]}`;
  }
  return pattern.replace('{meals}', joined);
}

export const ADULTS_MIN = 1;
export const ADULTS_MAX = 20;
export const CHILDREN_MIN = 0;
/** Children have no business limit (decision 23 Oct 2026); this is only a technical sanity bound. */
export const CHILDREN_MAX = 20;
/** Extra beds: 0–2 per room type (rooms.json → extra_beds_max); each one adds one adult to the room's capacity. */
export const EXTRA_BEDS_MAX = 2;

export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const E164 = /^\+[1-9]\d{7,14}$/;

/**
 * Name: Arabic or Latin letters (with their marks), spaces, hyphen, apostrophe; at least 3 characters after
 * trimming; no digits of any script (Arabic-Indic digits belong to the Arabic script block, so digits are
 * excluded explicitly).
 */
const NAME_CHAR = /^(?:(?=[\p{L}\p{M}])[\p{Script=Arabic}\p{Script=Latin}]|[\s'’\-])$/u;
export function validName(raw: string): boolean {
  const s = (raw ?? '').trim();
  if ([...s].length < 3 || [...s].length > 120) return false;
  if (/\p{N}/u.test(s)) return false;
  if (!/[\p{L}]/u.test(s)) return false;
  return [...s].every((c) => NAME_CHAR.test(c));
}

export function validEmail(raw: string): boolean {
  const s = (raw ?? '').trim();
  return s.length <= 254 && EMAIL.test(s);
}

/** Company / organisation (partner enquiries): at least 2 characters after trimming, at least one letter of any
 * script (so "3M" passes and "112" does not), at most 160. */
export function validOrganisation(raw: string): boolean {
  const s = (raw ?? '').trim().replace(/\s+/g, ' ');
  const n = [...s].length;
  return n >= 2 && n <= 160 && /\p{L}/u.test(s);
}

export type PartnerField = 'organisation' | 'name' | 'phone' | 'email';
export interface PartnerContact {
  organisation: string;
  name: string;
  phone: string;
  email: string;
}

/** The contact fields of the partner enquiry form (26 Oct 2026, mirroring the booking form): company, contact name
 * (validName), phone (E.164 through the injected check, Saudi Arabia for national numbers), email (required). */
export function validatePartnerContact(
  p: { organisation?: unknown; name?: unknown; phone?: unknown; country?: unknown; email?: unknown },
  phone: (raw: string, country: string) => string | null,
): { ok: true; data: PartnerContact } | { ok: false; errors: Partial<Record<PartnerField, FieldError>> } {
  const errors: Partial<Record<PartnerField, FieldError>> = {};
  const organisation = String(p.organisation ?? '').trim().replace(/\s+/g, ' ');
  if (!organisation) errors.organisation = 'required';
  else if (!validOrganisation(organisation)) errors.organisation = 'organisation';
  const name = String(p.name ?? '').trim().replace(/\s+/g, ' ');
  if (!name) errors.name = 'required';
  else if (!validName(name)) errors.name = 'name';
  const rawPhone = String(p.phone ?? '').trim();
  const e164 = rawPhone ? phone(rawPhone, String(p.country ?? 'SA').toUpperCase() || 'SA') : null;
  if (!rawPhone) errors.phone = 'required';
  else if (!e164 || !E164.test(e164)) errors.phone = 'phone';
  const email = String(p.email ?? '').trim();
  if (!email) errors.email = 'required';
  else if (!validEmail(email)) errors.email = 'email';
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, data: { organisation, name, phone: e164 as string, email } };
}

/** Today's date in Asia/Riyadh as YYYY-MM-DD (the hotel's calendar day, whatever the device's zone). */
export function riyadhToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function validIsoDate(s: string): boolean {
  if (!ISO_DATE.test(s ?? '')) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function nightsBetween(checkIn: string, checkOut: string): number {
  return Math.round((Date.parse(checkOut + 'T00:00:00Z') - Date.parse(checkIn + 'T00:00:00Z')) / 86400000);
}

export function addDays(iso: string, days: number): string {
  return new Date(Date.parse(iso + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);
}

/** Arabic counted-noun form: 1 → one, 2 → two, 3–10 → few, 11+ (and 0) → many. English uses the same keys. */
export type PluralKey = 'one' | 'two' | 'few' | 'many';
export function pluralKey(n: number): PluralKey {
  if (n === 1) return 'one';
  if (n === 2) return 'two';
  if (n >= 3 && n <= 10) return 'few';
  return 'many';
}
export function plural(forms: Record<PluralKey, string>, n: number): string {
  return forms[pluralKey(n)].replace('{n}', String(n));
}

/** Integer in [min, max] from a string of ASCII digits (no signs, no decimals). */
export function intIn(v: unknown, min: number, max: number): number | null {
  const s = String(v ?? '').trim();
  if (!/^\d{1,3}$/.test(s)) return null;
  const n = Number(s);
  return n >= min && n <= max ? n : null;
}

export interface RuleRoom {
  slug: string;
  branch: string;
  capacity: number;
  extra_beds_max: number;
  availability: string;
}

export interface BookingInput {
  branch: string;
  room?: string;
  check_in: string;
  check_out: string;
  adults: string | number;
  children?: string | number;
  extra_beds?: string | number;
  /** the former breakfast choice (with / without) — still accepted from an older page; the step form sends meal_plan */
  breakfast?: string;
  /** the meal plan (6 Dec 2026): one of MEAL_PLANS */
  meal_plan?: string;
  /** one age (0–17) per child — asked only when children > 0 and the plan has meals (6 Dec 2026; breakfast before) */
  children_ages?: Array<string | number>;
  /** one age band per child (7 Dec 2026 — the booking form): an index into Settings → meal_child_tiers (childBands);
   *  sent instead of children_ages; an older page and the WhatsApp assistant still send exact ages */
  children_bands?: Array<string | number>;
  /** an event meal for the whole party (13 Dec 2026 — «وجبات المناسبات»): the event's id, '' / absent = none. The database
   *  decides whether it is offered (internal.price_event); its children need their ages like a plan's */
  meal_event?: string;
  name: string;
  phone: string;
  country?: string;
  email?: string;
  notes?: string;
  /** an offer's promo code (2 Nov 2026) — optional; the database decides whether it applies */
  promo_code?: string;
  /** «مصدر الحجز» (11 Nov 2026): asked and required on internal devices only (ctx.internal); ignored otherwise */
  booking_source?: string;
}

export type FieldError =
  | 'required'
  | 'branch'
  | 'room'
  | 'date_format'
  | 'past'
  | 'dates'
  | 'adults'
  | 'children'
  | 'extra_beds'
  | 'children_ages'
  | 'children_bands'
  | 'breakfast'
  | 'meal_plan'
  | 'meal_event'
  | 'name'
  | 'organisation'
  | 'phone'
  | 'email'
  | 'format'
  | 'booking_source';

export interface RuleContext {
  branches: string[];
  rooms: RuleRoom[];
  today: string;
  /** Returns the E.164 number when `raw` is a valid number for `country` (or a valid international number). */
  phone: (raw: string, country: string) => string | null;
  /** an internal device (a valid team token — teamTokenOk, 11 Nov 2026): «مصدر الحجز» is required; otherwise website */
  internal?: boolean;
}

export interface ValidBooking {
  branch: string;
  room: string;
  check_in: string;
  check_out: string;
  nights: number;
  adults: number;
  /** NULL when the guest was not asked (room only in the step form — staff see «—», never 0) */
  children: number | null;
  extra_beds: number;
  /** adults > capacity + extra beds requested — never blocks (23 Oct 2026); reception coordinates with the guest */
  needs_coordination: boolean;
  /** the capacity needs_coordination was measured against (the room's, or the branch's largest with «أي غرفة متاحة») */
  capacity: number;
  /** derived from the plan: with when the plan includes breakfast */
  breakfast: Breakfast;
  meal_plan: MealPlan;
  /** one age per child when the plan has meals and children > 0 (meal pricing only), else [] */
  children_ages: number[];
  /** one age band per child when the form sent bands (7 Dec 2026), else [] */
  children_bands: number[];
  /** the event meal's id (13 Dec 2026), '' = none */
  meal_event: string;
  name: string;
  phone: string;
  email: string;
  notes: string;
  /** the promo code upper-cased ('' = none) */
  promo_code: string;
  /** «مصدر الحجز» (11 Nov 2026): the staff's pick on an internal device, else always 'website' («الموقع مباشرة») */
  booking_source: BookingSource;
}

/** «مصدر الحجز» (Ahmed, 11 Nov 2026 — DECISIONS.md «Internal devices and the booking source»): what staff pick on an
 *  internal device, in the form's order; every other booking is 'website'. The same list is the check constraint of
 *  public.reservations.booking_source (migration 20261111100000) and the dashboard's labels (admin/src/lib/format.ts). */
export const STAFF_BOOKING_SOURCES = ['instagram', 'whatsapp', 'phone', 'snapchat', 'tiktok', 'facebook', 'walk_in', 'other'] as const;
export const DIRECT_BOOKING_SOURCE = 'website';
export type BookingSource = (typeof STAFF_BOOKING_SOURCES)[number] | typeof DIRECT_BOOKING_SOURCE;

/** The source a booking is stored with: a visitor's booking is always 'website', whatever the request carries; an
 *  internal device must name one of STAFF_BOOKING_SOURCES (null = missing / unknown → the field's error). */
export function resolveBookingSource(raw: unknown, internal: boolean): BookingSource | null {
  if (!internal) return DIRECT_BOOKING_SOURCE;
  const v = String(raw ?? '').trim();
  return (STAFF_BOOKING_SOURCES as readonly string[]).includes(v) ? (v as BookingSource) : null;
}

/** An internal device's token is valid when its SHA-256 (hex) is one of `hashes` (content/team.json → token_sha256).
 *  Web Crypto — the same code in the browser, Deno and Node. Anything but a short printable string is refused. */
export async function teamTokenOk(token: unknown, hashes: readonly string[]): Promise<boolean> {
  if (typeof token !== 'string' || !token || token.length > 200 || !/^[!-~]+$/.test(token) || !hashes.length) return false;
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const hex = Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  let hit = false;
  for (const h of hashes) {
    // compare every listed hash in full (no early exit on the first differing character)
    let diff = h.length ^ hex.length;
    for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ (h.charCodeAt(i) || 0);
    if (diff === 0) hit = true;
  }
  return hit;
}

/** An offer's promo code (2 Nov 2026, «العروض»): letters A–Z, digits and hyphens, 3–20 characters, upper case. */
export const PROMO_CODE = /^[A-Z0-9][A-Z0-9-]{2,19}$/;
/** The code as the database stores it: trimmed, upper-cased, Arabic-Indic digits converted; '' = none, null = malformed. */
export function normalisePromo(raw: unknown): string | null {
  const s = String(raw ?? '')
    .trim()
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .toUpperCase();
  if (!s) return '';
  return PROMO_CODE.test(s) ? s : null;
}

/** Children's ages are needed only to price meals (Q2; every meal since 6 Dec 2026): children > 0 and a plan with meals.
 *  `plan` is a plan code or the former breakfast choice (with / without). */
export function needsChildAges(children: number | null, plan: string): boolean {
  const p = isMealPlan(plan) ? plan : resolveMealPlan('', plan);
  return (children ?? 0) > 0 && p !== null && p !== 'room_only';
}
export const CHILD_AGE_MAX = 17;
/** the technical bound of a band index (the database checks it against the Settings tiers) */
export const CHILD_BAND_MAX = 9;

/** Settings → meal_child_tiers (6 Dec 2026): ascending max_age, each a share of the adult meal price (pct). */
export interface ChildTier {
  max_age: number;
  pct: number;
}
/** One age band of the booking form (7 Dec 2026): ages from..to (to null = and over) priced at pct % of the adult price. */
export interface ChildBand {
  index: number;
  from: number;
  to: number | null;
  pct: number;
}
/** The bands the booking form offers for each child: one per Settings tier (ascending), then the adult price above the
 *  last tier — while that tier ends before 17 (the same rule as internal.child_band_ages in the database). The labels and
 *  limits come from here, never typed. */
export function childBands(tiers: ChildTier[]): ChildBand[] {
  const sorted = [...tiers].filter((t) => Number.isInteger(t.max_age) && t.max_age >= 0 && t.max_age <= CHILD_AGE_MAX).sort((a, b) => a.max_age - b.max_age);
  const out: ChildBand[] = [];
  let from = 0;
  for (const t of sorted) {
    out.push({ index: out.length, from, to: t.max_age, pct: Number(t.pct) });
    from = t.max_age + 1;
  }
  if (from <= CHILD_AGE_MAX) out.push({ index: out.length, from, to: null, pct: 100 });
  return out;
}

/** Every field rule of the individual booking form. Returns per-field errors, or the normalised values. */
/** an event meal's id (public.meal_events.id) */
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validateBooking(p: BookingInput, ctx: RuleContext): { ok: true; data: ValidBooking } | { ok: false; errors: Partial<Record<keyof BookingInput, FieldError>> } {
  const errors: Partial<Record<keyof BookingInput, FieldError>> = {};
  const branch = String(p.branch ?? '').trim();
  if (!branch) errors.branch = 'required';
  else if (!ctx.branches.includes(branch)) errors.branch = 'branch';

  const roomSlug = String(p.room ?? '').trim();
  const room = roomSlug ? ctx.rooms.find((r) => r.slug === roomSlug && r.branch === branch) : undefined;
  if (roomSlug && !errors.branch && (!room || room.availability === 'sold_out')) errors.room = 'room';

  const ci = String(p.check_in ?? '').trim();
  const co = String(p.check_out ?? '').trim();
  if (!ci) errors.check_in = 'required';
  else if (!validIsoDate(ci)) errors.check_in = 'date_format';
  else if (ci < ctx.today) errors.check_in = 'past';
  if (!co) errors.check_out = 'required';
  else if (!validIsoDate(co)) errors.check_out = 'date_format';
  else if (!errors.check_in && co <= ci) errors.check_out = 'dates';

  const adults = intIn(p.adults, ADULTS_MIN, ADULTS_MAX);
  // the plan first (6 Dec 2026): room only asks no children — an absent field is stored NULL, never 0
  const plan = resolveMealPlan(p.meal_plan, p.breakfast);
  if (plan === null) {
    const sent = String(p.meal_plan ?? '').trim() || String(p.breakfast ?? '').trim();
    const field: 'meal_plan' | 'breakfast' = p.meal_plan !== undefined || p.breakfast === undefined ? 'meal_plan' : 'breakfast';
    errors[field] = sent ? field : 'required';
  }
  const childrenBlank = String(p.children ?? '').trim() === '';
  const children = childrenBlank ? (plan === 'room_only' ? null : 0) : intIn(p.children, CHILDREN_MIN, CHILDREN_MAX);
  if (adults === null) errors.adults = 'adults';
  if (children === null && !childrenBlank) errors.children = 'children';
  // Extra beds (23 Oct 2026, rule change): the extra bed is a suggestion, never a requirement — party size never
  // blocks (only the technical bounds above). Still enforced: extra beds ≤ the room's extra_beds_max (with «أي غرفة
  // متاحة»: ≤ the highest extra_beds_max among the branch's bookable room types). Adults above capacity + extra beds
  // only set needs_coordination. Children are not counted against the capacity.
  const extraRaw = String(p.extra_beds ?? '').trim();
  const extraBeds = extraRaw === '' ? 0 : intIn(extraRaw, 0, EXTRA_BEDS_MAX);
  const bedsAllowed = room ? room.extra_beds_max : branchMaxExtraBeds(ctx.rooms, branch);
  if (extraBeds === null || extraBeds > bedsAllowed) errors.extra_beds = 'extra_beds';
  const capacity = room ? room.capacity : branchMaxCapacity(ctx.rooms, branch);

  // Children's ages (Q2): needed only to price breakfast. Required since 27 Nov 2026 (Ahmed — DECISIONS.md «Children's
  // ages required»): with children and breakfast, exactly one valid age (0–17) per child. None, fewer than the children or
  // an empty one → 'required'; more than the children or an invalid value → 'children_ages'. An older page that sends no
  // ages is refused (422 fields.children_ages) and nothing is stored, so no new request waits on reason needs_ages.
  // Since 7 Dec 2026 the booking form sends one age BAND per child instead (children_bands — Settings → meal_child_tiers;
  // the database prices each band through the same tiers): the same rule on the bands — none, fewer or an empty one →
  // 'required'; more than the children or a non-index → 'children_bands'. Exact ages still work (an older page).
  // the event meal (13 Dec 2026): a well-formed id or none; its children need their ages (bands) like a plan's
  const event = String(p.meal_event ?? '').trim();
  if (event && !UUID.test(event)) errors.meal_event = 'meal_event';
  const agesAsked = children !== null && plan !== null && (needsChildAges(children, plan) || (!!event && children > 0));
  let ages: number[] = [];
  let bands: number[] = [];
  const bandsSent = Array.isArray(p.children_bands) && p.children_bands.length > 0;
  if (agesAsked && bandsSent) {
    const raw = p.children_bands as Array<string | number>;
    const given = raw.filter((a) => String(a ?? '').trim() !== '');
    if (raw.length > children) errors.children_bands = 'children_bands';
    else if (given.length < children) errors.children_bands = 'required';
    else {
      bands = raw.map((a) => intIn(a, 0, CHILD_BAND_MAX)).filter((a): a is number => a !== null);
      if (bands.length !== children) errors.children_bands = 'children_bands';
      // the ages the bands stand for, sent beside them (the form): kept when there is one valid age per child — the
      // database reads them only until it takes bands (migration 20261207600000), then the bands win
      const sentAges = (Array.isArray(p.children_ages) ? p.children_ages : []).map((a) => intIn(a, 0, CHILD_AGE_MAX));
      if (sentAges.length === children && sentAges.every((a) => a !== null)) ages = sentAges as number[];
    }
  } else if (agesAsked) {
    const raw = Array.isArray(p.children_ages) ? p.children_ages : [];
    const given = raw.filter((a) => String(a ?? '').trim() !== '');
    if (raw.length > children) errors.children_ages = 'children_ages';
    else if (given.length < children) errors.children_ages = 'required';
    else {
      ages = raw.map((a) => intIn(a, 0, CHILD_AGE_MAX)).filter((a): a is number => a !== null);
      if (ages.length !== children) errors.children_ages = 'children_ages';
    }
  }

  const name = String(p.name ?? '').trim().replace(/\s+/g, ' ');
  if (!name) errors.name = 'required';
  else if (!validName(name)) errors.name = 'name';

  const rawPhone = String(p.phone ?? '').trim();
  const e164 = rawPhone ? ctx.phone(rawPhone, String(p.country ?? 'SA').toUpperCase()) : null;
  if (!rawPhone) errors.phone = 'required';
  else if (!e164 || !E164.test(e164)) errors.phone = 'phone';

  const email = String(p.email ?? '').trim();
  if (email && !validEmail(email)) errors.email = 'email';

  const promo = normalisePromo(p.promo_code);
  if (promo === null) errors.promo_code = 'format';

  const source = resolveBookingSource(p.booking_source, Boolean(ctx.internal));
  if (source === null) errors.booking_source = 'booking_source';

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    data: {
      branch,
      room: room ? room.slug : '',
      check_in: ci,
      check_out: co,
      nights: nightsBetween(ci, co),
      adults: adults as number,
      children,
      extra_beds: extraBeds as number,
      needs_coordination: (adults as number) > capacity + (extraBeds as number),
      capacity,
      breakfast: planBreakfast(plan as MealPlan),
      meal_plan: plan as MealPlan,
      children_ages: ages,
      children_bands: bands,
      meal_event: event.toLowerCase(),
      name,
      phone: e164 as string,
      email,
      notes: String(p.notes ?? '').trim().slice(0, 1000),
      promo_code: promo as string,
      booking_source: source as BookingSource,
    },
  };
}

const bookableAt = (rooms: RuleRoom[], branch: string) => rooms.filter((r) => r.branch === branch && r.availability !== 'sold_out');

/** Highest extra_beds_max among the bookable room types of a branch (0 when none) — read from data, never hardcoded. */
export function branchMaxExtraBeds(rooms: RuleRoom[], branch: string): number {
  return bookableAt(rooms, branch).reduce((m, r) => Math.max(m, r.extra_beds_max ?? 0), 0);
}

/** Largest capacity among the bookable room types of a branch (0 when none). */
export function branchMaxCapacity(rooms: RuleRoom[], branch: string): number {
  return bookableAt(rooms, branch).reduce((m, r) => Math.max(m, r.capacity), 0);
}

/** Most adults any single unit of a branch takes, its extra beds included (0 when none). */
export function branchMaxAdults(rooms: RuleRoom[], branch: string): number {
  return bookableAt(rooms, branch).reduce((m, r) => Math.max(m, r.capacity + (r.extra_beds_max ?? 0)), 0);
}

/** Extra beds needed for `adults` in `room` (0 when the room's capacity is enough). */
export function bedsNeeded(room: RuleRoom, adults: number): number {
  return Math.max(0, adults - room.capacity);
}

/**
 * VAT (Ahmed, 9 Dec 2026 — DECISIONS.md 2026-12-09 «VAT-inclusive prices, the VAT breakdown, an automatic «يبدأ من»»).
 * Every price stays VAT-inclusive; the booking summary also shows the part before VAT and the VAT. The ONE place the
 * rate lives: the form, the success page and the guest email fill {rate} in their copy from it — never typed in copy.
 */
export const VAT_RATE_PCT = 15;

/** Split a VAT-inclusive total: vat = total × rate / (100 + rate), rounded to halalas, and before-VAT = total − vat, so
 *  the two always add up to the total exactly. */
export function vatSplit(total: number, ratePct: number = VAT_RATE_PCT): { net: number; vat: number } {
  const cents = Math.round(Number(total) * 100);
  const vat = Math.round((cents * ratePct) / (100 + ratePct));
  return { net: (cents - vat) / 100, vat: vat / 100 };
}

/**
 * A SAR amount in a guest-facing sentence (24 Oct 2026). English: "SAR 470". Arabic: the number, then the noun in
 * the form the number takes — «ريالات» after 3–10, «ريال» after round hundreds/thousands and 1–2 past them (200 ريال,
 * 102 ريال), «ريالًا» otherwise (185 ريالًا). Whole amounts print without decimals, others with two.
 */
export function sarText(amount: number, L: Locale): string {
  const whole = Math.round(amount * 100) % 100 === 0;
  const num = whole ? String(Math.round(amount)) : amount.toFixed(2);
  if (L === 'en') return `SAR ${num}`;
  const n = Math.round(amount);
  const k = n % 100;
  const noun = !whole ? 'ريال' : k >= 3 && k <= 10 ? 'ريالات' : k === 0 || (k <= 2 && n > 100) ? 'ريال' : 'ريالًا';
  return `${num} ${noun}`;
}

// ── Job applications (careers page «انضم إلى فريقنا», Ahmed 28 Oct 2026) ─────────────────────────────────────────
// ONE implementation for the careers form (src/components/CareersForm.astro) and the job-application Edge Function.
// The option keys are the values the database accepts (public.job_applications); their labels live in careers.json.

export const JOB_DEPARTMENTS = ['front-office', 'housekeeping', 'restaurant-cafe', 'sales-marketing', 'maintenance', 'admin-finance', 'other'] as const;
export type JobDepartment = (typeof JOB_DEPARTMENTS)[number];
export const JOB_EXPERIENCE = ['lt1', '1-3', '3-5', 'gt5'] as const;
export type JobExperience = (typeof JOB_EXPERIENCE)[number];
/** «أي فرع» / "Either" — the preferred-property value besides the branch slugs */
export const JOB_ANY_BRANCH = 'any';
export const JOB_CITY_MIN = 2;
export const JOB_CITY_MAX = 60;
export const JOB_NOTE_MAX = 500;
export const CV_MAX_BYTES = 5 * 1024 * 1024;
/** "%PDF-": a CV must START with these bytes — the file name and the browser's type are never trusted */
export const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d];

export function isPdfHead(head: ArrayLike<number> | null | undefined): boolean {
  if (!head || head.length < PDF_MAGIC.length) return false;
  return PDF_MAGIC.every((b, i) => head[i] === b);
}

/** A LinkedIn profile link: https only, host linkedin.com or a subdomain of it (www., sa., …); returns the normalised
 *  URL (no fragment) or null. */
export function linkedInUrl(raw: string): string | null {
  const s = String(raw ?? '').trim();
  if (!s || s.length > 300) return null;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  if (host !== 'linkedin.com' && !host.endsWith('.linkedin.com')) return null;
  u.hash = '';
  return u.toString();
}

/** The latest «متاح للبدء من» date the picker offers: 31 December of next year (the site's date range). */
export function jobMaxDate(today: string): string {
  return `${Number(today.slice(0, 4)) + 1}-12-31`;
}

/** What the form / the function knows about each uploaded file: its name, its size in bytes and its first bytes. */
export interface JobFile {
  name: string;
  size: number;
  head: ArrayLike<number> | null;
}

export interface JobInput {
  name: string;
  phone: string;
  country?: string;
  email: string;
  nationality: string;
  department: string;
  branch: string;
  city: string;
  consent: unknown;
  experience?: string;
  available_from?: string;
  note?: string;
  linkedin?: string;
  files: JobFile[];
}

export type JobField = 'name' | 'phone' | 'email' | 'nationality' | 'department' | 'branch' | 'city' | 'cv' | 'consent' | 'experience' | 'available_from' | 'note' | 'linkedin';
export type JobError = 'required' | 'name' | 'phone' | 'email' | 'nationality' | 'department' | 'branch' | 'city' | 'cv_type' | 'cv_size' | 'cv_count' | 'consent' | 'experience' | 'available_from' | 'note' | 'linkedin';

export interface JobContext {
  /** branch slugs (branches.json); JOB_ANY_BRANCH is accepted besides them */
  branches: string[];
  /** ISO 3166 codes the nationality list offers */
  countries: string[];
  today: string;
  phone: (raw: string, country: string) => string | null;
}

export interface ValidJob {
  name: string;
  phone: string;
  email: string;
  nationality: string;
  department: JobDepartment;
  branch: string;
  city: string;
  experience: JobExperience | null;
  available_from: string | null;
  note: string;
  linkedin: string | null;
  cv: { name: string; size: number };
}

const consentGiven = (v: unknown) => v === true || ['true', 'on', 'yes', '1'].includes(String(v ?? '').trim().toLowerCase());

/** Every rule of the job-application form. Returns per-field errors, or the normalised values. */
export function validateJobApplication(p: JobInput, ctx: JobContext): { ok: true; data: ValidJob } | { ok: false; errors: Partial<Record<JobField, JobError>> } {
  const errors: Partial<Record<JobField, JobError>> = {};

  const name = String(p.name ?? '').trim().replace(/\s+/g, ' ');
  if (!name) errors.name = 'required';
  else if (!validName(name)) errors.name = 'name';

  const rawPhone = String(p.phone ?? '').trim();
  const e164 = rawPhone ? ctx.phone(rawPhone, String(p.country ?? 'SA').toUpperCase() || 'SA') : null;
  if (!rawPhone) errors.phone = 'required';
  else if (!e164 || !E164.test(e164)) errors.phone = 'phone';

  const email = String(p.email ?? '').trim();
  if (!email) errors.email = 'required';
  else if (!validEmail(email)) errors.email = 'email';

  const nationality = String(p.nationality ?? '').trim().toUpperCase();
  if (!nationality) errors.nationality = 'required';
  else if (!/^[A-Z]{2}$/.test(nationality) || !ctx.countries.includes(nationality)) errors.nationality = 'nationality';

  const department = String(p.department ?? '').trim();
  if (!department) errors.department = 'required';
  else if (!(JOB_DEPARTMENTS as readonly string[]).includes(department)) errors.department = 'department';

  const branch = String(p.branch ?? '').trim();
  if (!branch) errors.branch = 'required';
  else if (branch !== JOB_ANY_BRANCH && !ctx.branches.includes(branch)) errors.branch = 'branch';

  const city = String(p.city ?? '').trim().replace(/\s+/g, ' ');
  const cityLen = [...city].length;
  if (!city) errors.city = 'required';
  else if (cityLen < JOB_CITY_MIN || cityLen > JOB_CITY_MAX || !/\p{L}/u.test(city)) errors.city = 'city';

  const files = Array.isArray(p.files) ? p.files.filter((f) => f && Number(f.size) > 0) : [];
  if (files.length === 0) errors.cv = 'required';
  else if (files.length > 1) errors.cv = 'cv_count';
  else if (Number(files[0].size) > CV_MAX_BYTES) errors.cv = 'cv_size';
  else if (!isPdfHead(files[0].head)) errors.cv = 'cv_type';

  if (!consentGiven(p.consent)) errors.consent = 'consent';

  const experience = String(p.experience ?? '').trim();
  if (experience && !(JOB_EXPERIENCE as readonly string[]).includes(experience)) errors.experience = 'experience';

  const from = String(p.available_from ?? '').trim();
  if (from && (!validIsoDate(from) || from < ctx.today || from > jobMaxDate(ctx.today))) errors.available_from = 'available_from';

  // the browser sends a textarea's line breaks as CRLF: count them as one character, as the counter does
  const note = String(p.note ?? '').replace(/\r\n?/g, '\n').trim();
  if (note.length > JOB_NOTE_MAX) errors.note = 'note';

  const rawLinkedIn = String(p.linkedin ?? '').trim();
  const linkedin = rawLinkedIn ? linkedInUrl(rawLinkedIn) : null;
  if (rawLinkedIn && !linkedin) errors.linkedin = 'linkedin';

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    data: {
      name,
      phone: e164 as string,
      email,
      nationality,
      department: department as JobDepartment,
      branch,
      city,
      experience: (experience || null) as JobExperience | null,
      available_from: from || null,
      note,
      linkedin,
      cv: { name: String(files[0].name ?? ''), size: Number(files[0].size) },
    },
  };
}

// ── «إياب» / Eyab and the marketing consent (3 Nov 2026) ──

/** The first-touch visit values kept with a club sign-up (and, part G, a booking): no personal data. */
export interface UtmValues {
  source?: string;
  medium?: string;
  campaign?: string;
  content?: string;
}
/** ?src= of a QR code or a link (e.g. breakfast-airport): lower-case letters, digits, hyphen, underscore; '' = none. */
export function clubSource(raw: unknown): string {
  const s = String(raw ?? '').trim().toLowerCase();
  return /^[a-z0-9_-]{1,64}$/.test(s) ? s : '';
}
/** The UTM values as stored: each trimmed, without control characters, at most 100 characters; empty ones dropped. */
export function cleanUtm(raw: unknown): UtmValues {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: UtmValues = {};
  for (const k of ['source', 'medium', 'campaign', 'content'] as const) {
    // eslint-disable-next-line no-control-regex
    const v = String(o[k] ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim().slice(0, 100);
    if (v) out[k] = v;
  }
  return out;
}

export type ClubField = 'phone' | 'email' | 'consent';
export interface ClubInput {
  phone: string;
  country?: string;
  name?: string;
  email?: string;
  consent: unknown;
}
export interface ValidClubJoin {
  phone: string;
  name: string;
  email: string;
}
/** The club form (Ahmed, 3 Nov 2026): the mobile number (required, E.164 through the injected check), the name
 * (optional: control characters and extra spaces removed, at most 80 characters, never refused), the email
 * (optional, validated when given) and the consent (required to join). */
export function validateClubJoin(p: ClubInput, ctx: Pick<RuleContext, 'phone'>): { ok: true; data: ValidClubJoin } | { ok: false; errors: Partial<Record<ClubField, 'required' | 'phone' | 'email' | 'consent'>> } {
  const errors: Partial<Record<ClubField, 'required' | 'phone' | 'email' | 'consent'>> = {};
  const rawPhone = String(p.phone ?? '').trim();
  const e164 = rawPhone ? ctx.phone(rawPhone, String(p.country ?? 'SA').toUpperCase()) : null;
  if (!rawPhone) errors.phone = 'required';
  else if (!e164 || !E164.test(e164)) errors.phone = 'phone';
  const email = String(p.email ?? '').trim();
  if (email && !validEmail(email)) errors.email = 'email';
  if (!(p.consent === true || ['true', 'on', 'yes', '1'].includes(String(p.consent ?? '').trim().toLowerCase()))) errors.consent = 'consent';
  if (Object.keys(errors).length) return { ok: false, errors };
  // eslint-disable-next-line no-control-regex
  const name = String(p.name ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
  return { ok: true, data: { phone: e164 as string, name, email: email.toLowerCase() } };
}
