/**
 * Guest Hub H8 — booking in the chat (16 Nov 2026; spec §2.5 rules 2–6, §2.7, §6.2; copy.md §3, §4.1–4.3).
 * Pure helpers the executor (engine.ts) uses: the order of the room cards (Ahmed, 16 Nov 2026: photo cards only, at most
 * three at a time — the types that fit the party first, a returning guest's previous type first of all), each card's body
 * and its «احجز» button, the summary (copy.md §4.1, version N) with its three buttons, the counted words with Arabic number
 * agreement, and the hub's booking button ids (`hub:book:<draft>:<type>:<version>` …), routed by id before the opt-out
 * matcher (spec §2.5 rule 12). No I/O.
 */
import { COPY, fill, titleLangs, type Lang } from './copy.ts';
import { isExtra, pick, unit as countWord } from './lang.ts';
import { mealChosen, PLAN_CODE, planName, plansFlow } from './meals.ts';

// deno-lint-ignore no-explicit-any
type Json = any;

export const CARDS_PER_PAGE = 3;

/** D1 (Ahmed, 18 Nov 2026 — DECISIONS.md «Guest Hub H10») made every chat booking a REQUEST. Replaced 6 Dec 2026 (Ahmed —
 *  DECISIONS.md 2026-12-06 «… instant chat bookings»): the assistant books through the website's instant path and NEVER
 *  stores a request — it shows only the types the website confirms instantly; an extra bed is a pending item for reception
 *  (the room confirmed without it, only when the adults fit the room's beds); no room → the nearest dates (no request);
 *  any other reason the website would not confirm → reception (a hand-off). hub_book_draft rolls back any request. */
export const CHAT_REQUEST_ONLY = false;

/** a card the engine shows available (never a type sold out or closed for these nights) */
export const shownAvailable = (c: Pick<QuoteCard, 'instant' | 'reason'>): boolean => c.instant || !['sold_out', 'closed', 'no_rate'].includes(String(c.reason ?? ''));

/** one room type quoted for the guest's stay (the adapter's quote + the catalog) */
export interface QuoteCard {
  room: string;
  name_ar: string;
  name_en: string;
  size_m2: number | null;
  bed_ar: string | null;
  bed_en: string | null;
  capacity: number;
  /** the extra beds this quote carries (the guest's, or what the party needs above the capacity) */
  extra_beds: number;
  total: number;
  base_total: number | null;
  instant: boolean;
  reason: string | null;
  offer: string | null;
  /** an «إياب» members' code applied by code (only for a member with recorded consent) */
  promo_code: string | null;
  /** adults ≤ capacity: no extra bed needed */
  fits: boolean;
  /** 6 Dec 2026: the extra beds the guest asked for — never in the quote or the booking; a pending item reception confirms */
  pending_beds?: number;
  sort: number;
  /** 16 Dec 2026 (multi-room, same type): N rooms of this type — total / base_total are for all N rooms; room_total = the
   *  room-only part of all N; nights = one room's price per night; meals_total = every room's meals; free = the rooms the
   *  website may still sell on every night (≥ N on a card shown) */
  rooms?: number;
  room_total?: number;
  meals_total?: number;
  nights?: { date: string; price: number }[];
  free?: number;
}
/** what the draft keeps (hub_drafts.quote): the cards of the last quote, and the summary's chosen room */
export interface DraftQuote {
  at: string;
  /** the quote's own fields (dates, guests, breakfast …): a change re-quotes */
  key: string;
  cards: QuoteCard[];
  chosen?: (QuoteCard & { at: string }) | null;
}

/** 30 Nov 2026 (Ahmed — HAEDR, Shafa Road: room cards of 03:01 were shown again after the calendar changed at 18:43): a
 *  stored quote is used again only while it is this young; older, or of other dates / guests / breakfast, the cards are
 *  quoted again from the live rate calendar (quote_stay) — never an old figure */
export const QUOTE_FRESH_MS = 10 * 60_000;
export const quoteFresh = (q: Pick<DraftQuote, 'at' | 'key'> | null | undefined, key: string, now: number = Date.now()): boolean =>
  !!q && sameQuoteKey(q.key, key) && Number.isFinite(Date.parse(q.at)) && now - Date.parse(q.at) >= 0 && now - Date.parse(q.at) < QUOTE_FRESH_MS;

/** 30 Nov 2026 (Ahmed — Abdulmalik, Airport Road: the team sent 1,810, the assistant then drafted 1,740 for the same stay):
 *  the amounts the team wrote in this conversation (the inbox or the branch phone) — a number with its currency («1,810
 *  ريال», «250 ريالًا», «SAR 1,810», «٢٥٠ ر.س»); Arabic-Indic digits read, thousands separators dropped */
export function teamPrices(texts: readonly unknown[] | null | undefined): number[] {
  const out = new Set<number>();
  for (const t of texts ?? []) {
    const s = String(t ?? '').replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660)).replace(/[٬،]/g, (c) => (c === '٬' ? ',' : '، '));
    const num = '(\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.(\\d{1,2}))?';
    const after = new RegExp(`${num}\\s*(?:ريال|ريالًا|ريالا|ريالات|ر\\.\\s?س|ر\\s?س|SAR|SR|riyals?)`, 'giu');
    const before = new RegExp(`(?:SAR|SR)\\s*${num}`, 'giu');
    for (const re of [after, before]) {
      for (const m of s.matchAll(re)) {
        const n = Number(`${m[1].replace(/,/g, '')}${m[2] ? `.${m[2]}` : ''}`);
        if (Number.isFinite(n) && n >= 50 && n <= 200_000) out.add(n);
      }
    }
  }
  return [...out].sort((a, b) => a - b);
}
/** a price the assistant is about to send that the team's prices of the conversation do not contain (none sent → never) */
export const contradictsTeam = (totals: readonly number[], team: readonly number[]): boolean =>
  team.length > 0 && totals.some((x) => !team.some((y) => Math.abs(y - x) < 0.005));

/** every child's age known (one valid age 0–17 per child) */
export const agesComplete = (f: Record<string, unknown>): boolean => {
  const n = Number(f.children ?? 0);
  return n <= 0 || (Array.isArray(f.child_ages) && f.child_ages.length === n && f.child_ages.every((a) => Number.isInteger(a) && (a as number) >= 0 && (a as number) <= 17));
};
/** the price flow (Ahmed, 6 Dec 2026): the breakfast a quote is priced with — «with» only once the guest chose it AND every
 *  child's age is known (the ages price it); otherwise the room alone, the breakfast prices stated beside it */
export const breakfastEff = (f: Record<string, unknown>): 'with' | 'without' => (mealEff(f) === 'without' ? 'without' : 'with');
/** meal plans in the chat (Ahmed, 7 Dec 2026): what a quote is priced with — 'without' until a meal choice is made with
 *  every child's age known; 'with' = breakfast in the approved flow of 6 Dec 2026 (no plan code); else the plan's code, sent
 *  to quote_stay exactly as the booking form sends it (p_breakfast takes a plan code) */
export const mealEff = (f: Record<string, unknown>): string =>
  f.breakfast === 'with' && mealChosen(f) && agesComplete(f) ? (typeof f.meal_plan === 'string' && PLAN_CODE.test(f.meal_plan) ? f.meal_plan : 'with') : 'without';
/** the meal words of a card: the plan's name (or «بدون وجبات») in the plans flow; the breakfast words otherwise */
export const mealText = (f: Record<string, unknown>, L: Lang, eff = true): string =>
  plansFlow(f) ? ((eff ? mealEff(f) === 'without' : f.breakfast !== 'with') ? String(COPY.meals_none_button[L]) : planName(f, L)) : breakfastText(eff ? breakfastEff(f) : f.breakfast, L);

/** the fields a quote depends on (breakfast as it is priced — breakfastEff: not chosen and «بدون إفطار» quote the same) */
export const QUOTE_KEYS = ['branch', 'check_in', 'check_out', 'adults', 'children', 'child_ages', 'breakfast', 'extra_beds', 'room_type'] as const;
/** 16 Dec 2026: a multi-room stay adds its room count — a one-room key stays exactly as before (the drafts already stored) */
export const quoteKey = (f: Record<string, unknown>): string => {
  const base = QUOTE_KEYS.filter((k) => k !== 'room_type').map((k) => (k === 'breakfast' ? mealEff(f) : k === 'child_ages' && mealEff(f) === 'without' ? null : f[k] ?? null));
  // S14 (24 Dec 2026): the types of a named feature only («غرفة بجاكوزي») — its own key; every other key as before
  const key = roomsOf(f) > 1 ? [...base, roomsOf(f)] : base;
  return JSON.stringify(typeof f._match === 'string' && f._match ? [...key, f._match] : key);
};
/** 29 Dec 2026: two keys of one stay — «بدون أطفال» after the cards changes no price, so the cards are not sent again (the keys
 *  stored on open drafts stay as they are) */
export const sameQuoteKey = (a: string | null | undefined, b: string | null | undefined): boolean => {
  if (a === b) return true;
  const norm = (k: string | null | undefined): string => {
    try {
      const v = JSON.parse(String(k));
      if (Array.isArray(v) && v[4] === 0) v[4] = null;
      return JSON.stringify(v);
    } catch {
      return String(k);
    }
  };
  return !!a && !!b && norm(a) === norm(b);
};
/** S14: a room type shown for the stay — any, or the types carrying the feature the guest named */
export const matchesFeature = (key: string, f: Record<string, unknown>): boolean => !(typeof f._match === 'string' && f._match) || key.includes(f._match);

// ── the breakfast prices (Ahmed, 6 Dec 2026): ALWAYS the dashboard Settings (breakfast.adult, breakfast.child_tiers) as the
// claim hands them over — never a typed amount; the same prices for hotel guests and for visitors (item 4) ──
export interface BreakfastFees { adult: number; tiers: { max_age: number; price: number }[] }
export function breakfastFees(fees: Json): BreakfastFees | null {
  const b = fees?.breakfast;
  const adult = Number(b?.adult);
  if (!b || !Number.isFinite(adult) || adult <= 0) return null;
  const tiers = (Array.isArray(b.child_tiers) ? b.child_tiers : [])
    .map((x: Json) => ({ max_age: Number(x?.max_age), price: Number(x?.price) }))
    .filter((x: { max_age: number; price: number }) => Number.isInteger(x.max_age) && x.max_age >= 0 && x.max_age <= 17 && Number.isFinite(x.price) && x.price >= 0)
    .sort((x: { max_age: number }, y: { max_age: number }) => x.max_age - y.max_age);
  return { adult, tiers };
}
/** «6 سنوات» / «12 سنة» — "6 years" */
export function ageText(n: number, L: Lang): string {
  if (isExtra(L)) return countWord('years', L, { n });
  if (L === 'en') return n === 1 ? '1 year' : `${n} years`;
  return n >= 3 && n <= 10 ? `${n} سنوات` : `${n} سنة`;
}
/** the children's part of a breakfast line: each tier in order, then the adult price above the last one */
export function childTerms(b: BreakfastFees, L: Lang, sarText: (n: number, L: Lang) => string): string {
  let out = '';
  for (const t of b.tiers) {
    out += t.price === 0 ? fill(COPY.bf_child_free[L], { age: ageText(t.max_age, L) }) : fill(COPY.bf_child_paid[L], { price: sarText(t.price, L), age: ageText(t.max_age, L) });
  }
  const last = b.tiers[b.tiers.length - 1];
  if (last) out += fill(COPY.bf_child_over[L], { age: ageText(last.max_age, L) });
  return out;
}
/** the breakfast prices as a list, one line per tier (Ahmed, 6 Dec 2026): the adult, each child tier in order (free when
 * its price is 0), then the adult price above the last tier — every amount and age from the Settings */
export function breakfastList(b: BreakfastFees, L: Lang, sarText: (n: number, L: Lang) => string): string {
  const out = [fill(COPY.bf_list_adult[L], { adult: sarText(b.adult, L) })];
  for (const t of b.tiers) {
    out.push(t.price === 0 ? fill(COPY.bf_list_free[L], { age: ageText(t.max_age, L) }) : fill(COPY.bf_list_paid[L], { price: sarText(t.price, L), age: ageText(t.max_age, L) }));
  }
  const last = b.tiers[b.tiers.length - 1];
  if (last) out.push(fill(COPY.bf_list_over[L], { age: ageText(last.max_age, L) }));
  return out.join('\n');
}
/** one of the price flow's breakfast lines (copy.md §4.9), filled from the Settings */
export function breakfastLine(key: 'bf_offer' | 'bf_included' | 'bf_ask' | 'bf_ages' | 'bf_fact', b: BreakfastFees, L: Lang, sarText: (n: number, L: Lang) => string): string {
  return fill(COPY[key][L], { adult: sarText(b.adult, L), children: childTerms(b, L, sarText), breakfast_list: breakfastList(b, L, sarText) });
}
/** the two breakfast buttons (ids routed by machine.ts: hubb:with / hubb:without) */
export const breakfastButtons = (L: Lang): { id: string; title: string }[] =>
  [{ id: 'hubb:with', title: String(COPY.breakfast_text[L]) }, { id: 'hubb:without', title: String((COPY.breakfast_text.extra as Record<string, string[]>)[L][0]) }];
/** the website's booking page with what it can prefill (src/lib/booking-form.ts: branch, room, check_in, check_out) */
export function prefilledUrl(base: string, f: Record<string, unknown>): string {
  const q = new URLSearchParams();
  if (f.branch === 'airport-road' || f.branch === 'shafa-road') q.set('branch', f.branch);
  if (typeof f.room_type === 'string' && f.room_type !== 'any' && /^[a-z0-9-]{1,64}$/.test(f.room_type)) q.set('room', f.room_type);
  for (const k of ['check_in', 'check_out'] as const) if (typeof f[k] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(String(f[k]))) q.set(k, String(f[k]));
  const s = q.toString();
  return s ? `${base}${base.includes('?') ? '&' : '?'}${s}` : base;
}

/** the cards in the order the guest sees them (copy.md §3, 16 Nov 2026) */
/** 26 Dec 2026 (Ahmed — item 10): one king bed before twin beds for a couple — read from the type's own bed line («الغرف») */
const twinBeds = (c: QuoteCard): number => (/توأم|مفرد|منفصل|سريرين|سريران|twin|single|two separate/i.test(`${c.bed_ar ?? ''} ${c.bed_en ?? ''} ${c.room}`) ? (/كينج|king/i.test(`${c.bed_ar ?? ''} ${c.bed_en ?? ''}`) ? 1 : 2) : 0);
export function orderCards(cards: QuoteCard[], lastRoom: string | null, couple = false): QuoteCard[] {
  const rank = (c: QuoteCard) => [c.room === lastRoom ? 0 : 1, c.fits ? 0 : 1, couple ? twinBeds(c) : 0, c.instant ? 0 : 1, c.sort];
  return [...cards].sort((a, b) => {
    const x = rank(a);
    const y = rank(b);
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i];
    return a.room.localeCompare(b.room);
  });
}
export const pageOf = <T>(list: T[], page: number): T[] => list.slice(page * CARDS_PER_PAGE, page * CARDS_PER_PAGE + CARDS_PER_PAGE);
export const hasMore = (list: unknown[], page: number): boolean => list.length > (page + 1) * CARDS_PER_PAGE;

// ── counted words (Arabic number agreement, Western digits) ──
export function nightsText(n: number, L: Lang): string {
  if (isExtra(L)) return countWord('nights', L, { n });
  if (L === 'en') return n === 1 ? '1 night' : `${n} nights`;
  if (n === 1) return 'ليلة واحدة';
  if (n === 2) return 'ليلتان';
  if (n >= 3 && n <= 10) return `${n} ليالٍ`;
  return `${n} ليلة`;
}
export function adultsText(n: number, L: Lang): string {
  if (isExtra(L)) return countWord('adults', L, { n });
  if (L === 'en') return n === 1 ? '1 adult' : `${n} adults`;
  if (n === 1) return 'بالغ واحد';
  if (n === 2) return 'بالغان';
  if (n >= 3 && n <= 10) return `${n} بالغين`;
  return `${n} بالغًا`;
}
export function childrenText(n: number, L: Lang): string {
  if (isExtra(L)) return countWord('children', L, { n });
  if (L === 'en') return n === 1 ? '1 child' : `${n} children`;
  if (n === 1) return 'طفل واحد';
  if (n === 2) return 'طفلان';
  if (n >= 3 && n <= 10) return `${n} أطفال`;
  return `${n} طفلًا`;
}
export function bedsText(n: number, L: Lang): string {
  if (isExtra(L)) return countWord('extra_beds', L, { n });
  if (L === 'en') return n === 1 ? '1 extra bed' : `${n} extra beds`;
  if (n === 1) return 'سرير إضافي واحد';
  if (n === 2) return 'سريران إضافيان';
  return `${n} أسرّة إضافية`;
}
export const guestsText = (adults: number, children: number, L: Lang): string =>
  children > 0 ? `${adultsText(adults, L)}${L === 'ar' ? '، ' : ', '}${childrenText(children, L)}` : adultsText(adults, L);
export const breakfastText = (b: unknown, L: Lang): string => (b === 'with' ? COPY.breakfast_text[L] : COPY.breakfast_text.extra[L][0]);

/** a request's reason in the guest's words: the booking form's own texts (content quote_reasons), {n} / {time} filled */
export function reasonText(content: Json, reason: string | null, L: Lang, limits: Json = null): string {
  const q = content?.quote_reasons ?? {};
  const r = pick(L, q.ar?.[reason ?? ''] ?? q.ar?.instant_off ?? '', q.en?.[reason ?? ''] ?? q.en?.instant_off ?? '');
  return String(r).replace('{n}', String(limits?.max_nights ?? 30)).replace('{time}', String(limits?.same_day_cutoff ?? '20:00'));
}
export function badge(content: Json, c: Pick<QuoteCard, 'instant' | 'reason'>, L: Lang, limits: Json = null): string {
  if (CHAT_REQUEST_ONLY) return '';
  const q = (k: string) => pick(L, content?.quote?.ar?.[k] ?? '', content?.quote?.en?.[k] ?? '');
  return c.instant ? q('instant_badge') : `${q('request_badge')}\n${reasonText(content, c.reason, L, limits)}`;
}

export interface Fmt {
  sarText: (n: number, L: Lang) => string;
  longDate: (iso: string, L: Lang) => string;
  content: Json;
  limits?: Json;
  /** S3 (26 Nov 2026): «السوشيال» — the request footer of copy.md §4.7 (the confirmation by WhatsApp) */
  brand?: boolean;
}
const nightsOf = (f: Record<string, unknown>) => Math.max(1, Math.round((Date.parse(String(f.check_out)) - Date.parse(String(f.check_in))) / 86_400_000));

/** one room card's body (copy.md §3): the name, size and beds, breakfast and nights, the total (an offer strikes the base
 *  total through), the badge with the reason */
export function cardBody(c: QuoteCard, f: Record<string, unknown>, L: Lang, fmt: Fmt): string {
  const beds = [pick(L, c.bed_ar, c.bed_en) || null, c.extra_beds > 0 ? bedsText(c.extra_beds, L) : null].filter(Boolean).join(' · ');
  const total = c.base_total && c.base_total > c.total ? `~${fmt.sarText(c.base_total, L)}~ ${fmt.sarText(c.total, L)}` : fmt.sarText(c.total, L);
  const lines = String(COPY.room_card[L]).split('\n');
  const out: string[] = [];
  for (const line of lines) {
    if (line.includes('{size_m2}')) {
      const size = c.size_m2 ? `${c.size_m2} ${L === 'ar' ? 'م²' : 'm²'}` : '';
      const l = [size, beds].filter(Boolean).join(' · ');
      if (l) out.push(l);
      continue;
    }
    out.push(fill(line, {
      room_name: pick(L, c.name_ar, c.name_en), breakfast_text: mealText(f, L), nights_text: nightsText(nightsOf(f), L),
      // H9 fix 3: the stay's dates on every card (weekday, Gregorian, Hijri — fmt.longDate)
      check_in: fmt.longDate(String(f.check_in), L), check_out: fmt.longDate(String(f.check_out), L),
      total, badge: badge(fmt.content, c, L, fmt.limits),
    }));
    // D1: no badge line at all (the line held only {badge})
    if (line.trim() === '{badge}' && !out[out.length - 1]) out.pop();
    if (line.includes('{total}') && c.offer) out.push(c.offer);
  }
  const pending = pendingBedLine(c, L, fmt);
  if (pending) out.push(pending);
  return out.join('\n');
}

/** the summary (copy.md §4.1): the bracketed lines only when they apply; the cancellation sentence exactly */
export function summaryBody(c: QuoteCard, f: Record<string, unknown>, L: Lang, fmt: Fmt, branchName: string): string {
  const adults = Number(f.adults ?? 1);
  const children = Number(f.children ?? 0);
  const discount = c.base_total && c.base_total > c.total ? Math.round((c.base_total - c.total) * 100) / 100 : 0;
  const total = discount ? `~${fmt.sarText(c.base_total!, L)}~ ${fmt.sarText(c.total, L)}` : fmt.sarText(c.total, L);
  const instant = CHAT_REQUEST_ONLY ? (fmt.brand ? COPY.chat_request_footer_social : COPY.chat_request_footer)[L] : c.instant ? COPY.instant_line[L] : fill(COPY.request_line[L], { reason: reasonText(fmt.content, c.reason, L, fmt.limits) });
  const vars: Record<string, string> = {
    branch_name: branchName, check_in: fmt.longDate(String(f.check_in), L), check_out: fmt.longDate(String(f.check_out), L), nights_text: nightsText(nightsOf(f), L),
    room_name: pick(L, c.name_ar, c.name_en), guests_text: guestsText(adults, children, L), extra_beds_text: bedsText(c.extra_beds, L),
    breakfast_text: breakfastText(f.breakfast, L), guest_name: String(f.guest_name ?? '').trim(), total, discount: discount ? fmt.sarText(discount, L) : '',
    offer_name: c.offer ?? '', instant_line: instant, cancellation_sentence: pick(L, fmt.content?.cancellation_line?.ar, fmt.content?.cancellation_line?.en),
  };
  const out: string[] = [];
  const pending = pendingBedLine(c, L, fmt);
  // 13 Dec 2026 (seasonal meals, session 2): the event meal the guest added, on its own line after the meals (copy.md §4.13)
  const ev = eventLine(f, L, fmt);
  for (const raw of String(COPY.summary[L]).split('\n')) {
    const opt = /^\[(.*)\]$/.exec(raw);
    // meal plans (7 Dec 2026): the plans flow names the plan on its own line («الوجبات: …»); the breakfast line otherwise
    if (raw.includes('{breakfast_text}') && plansFlow(f)) {
      out.push(fill(COPY.summary_meals_line[L], { meal_text: mealText(f, L, false) }));
      if (ev) out.push(ev);
      continue;
    }
    if (raw.includes('{breakfast_text}') && ev) {
      out.push(fill(raw, vars), ev);
      continue;
    }
    if (opt) {
      if (raw.includes('{extra_beds_text}') && c.extra_beds <= 0) continue;
      if (raw.includes('{discount}') && !discount) continue;
      out.push(fill(opt[1], vars));
      continue;
    }
    out.push(fill(raw, vars));
    if (pending && raw.includes('{instant_line}')) out.push(pending);
  }
  if (pending && !out.includes(pending)) out.push(pending);
  return out.join('\n');
}

/** the summary's event line «المناسبة: {event} ليلة {night} — {amount}» — only for the event the guest added (its price for
 *  the whole party from the engine's _events; '' without one) */
export function eventLine(f: Record<string, unknown>, L: Lang, fmt: Pick<Fmt, 'sarText' | 'longDate'>): string {
  if (typeof f.meal_event !== 'string' || !Array.isArray(f._events)) return '';
  const e = (f._events as Record<string, unknown>[]).find((x) => x?.id === f.meal_event);
  if (!e || e.total === null || e.total === undefined) return '';
  return fill(COPY.summary_event_line[L], { event: pick(L, e.ar, e.en), event_night: fmt.longDate(String(e.date), L), amount: fmt.sarText(Number(e.total), L) });
}
/** 6 Dec 2026 (copy.md §4.10): the extra bed the guest asked for — confirmed by reception, outside the total; the fee from
 *  the dashboard Settings (content.extra_bed_fee, a number — never typed) */
export function pendingBedLine(c: Pick<QuoteCard, 'pending_beds'>, L: Lang, fmt: Pick<Fmt, 'sarText' | 'content'>): string {
  if (!c.pending_beds || c.pending_beds <= 0) return '';
  const fee = Number(fmt.content?.extra_bed_fee ?? 0);
  return fee > 0 ? fill(COPY.extra_bed_pending[L], { fee: fmt.sarText(fee, L) }) : '';
}

// ── multi-room booking, same type (Ahmed, 16 Dec 2026 — DECISIONS.md 2026-12-16 «Multi-room booking in the assistant»;
// copy.md §4.15, «مقترح») ──
/** the draft's room count: 2 … 50 (the machine keeps it within hub_group_min_rooms − 1), else 1 (one room) */
export const roomsOf = (f: Record<string, unknown>): number => {
  const n = Number(f.rooms ?? 0);
  return Number.isInteger(n) && n >= 2 && n <= 50 ? n : 1;
};
/** the party over N rooms — internal.hub_party_split's twin (hub-multiroom-check compares them): the adults as evenly as
 *  possible (the first rooms one more), the children from the last room backwards, each age with its child; null when a
 *  room would have no adult */
export function partySplit(adults: number, children: number, ages: number[] | null, n: number): { adults: number; children: number; ages: number[] | null }[] | null {
  if (!Number.isInteger(n) || n < 1 || !Number.isInteger(adults) || adults < n) return null;
  const kids = Array.from({ length: n }, () => 0);
  const kAges: number[][] = Array.from({ length: n }, () => []);
  const hasAges = Array.isArray(ages) && children > 0 && ages.length === children;
  for (let j = 0; j < Math.max(0, children); j++) {
    const room = n - 1 - (j % n);
    kids[room]++;
    if (hasAges) kAges[room].push(ages![j]);
  }
  return kids.map((c, i) => ({ adults: Math.floor(adults / n) + (i < adults % n ? 1 : 0), children: c, ages: hasAges && c > 0 ? kAges[i] : null }));
}
/** «غرفتان» / «3 غرف» / «11 غرفة» — "2 rooms" */
export function roomsText(n: number, L: Lang): string {
  if (isExtra(L)) return countWord('rooms', L, { n });
  if (L === 'en') return n === 1 ? '1 room' : `${n} rooms`;
  if (n === 1) return 'غرفة واحدة';
  if (n === 2) return 'غرفتان';
  if (n >= 3 && n <= 10) return `${n} غرف`;
  return `${n} غرفة`;
}
/** the room name of a card of N rooms («2 × غرفة كينج», the approved two_rooms format of copy.md §4.12) */
export const multiName = (c: Pick<QuoteCard, 'name_ar' | 'name_en' | 'rooms'>, L: Lang): string =>
  `${c.rooms ?? 1} × ${pick(L, c.name_ar, c.name_en)}`;
/** one room's room-only price for the stay (all rooms / N) */
export const perRoomTotal = (c: Pick<QuoteCard, 'room_total' | 'total' | 'rooms'>): number =>
  Math.round(((c.room_total ?? c.total) / Math.max(1, c.rooms ?? 1)) * 100) / 100;
/** a card of N rooms: the one-room card with «N × {room}» and the total for all rooms, then its line (copy.md §4.15) */
export function cardBodyMulti(c: QuoteCard, f: Record<string, unknown>, L: Lang, fmt: Fmt): string {
  const named = { ...c, name_ar: multiName(c, 'ar'), name_en: multiName(c, L === 'ar' ? 'en' : L) };
  return `${cardBody(named, f, L, fmt)}\n${fill(COPY.multi_card_line[L], { rooms_text: roomsText(c.rooms ?? 1, L), per_room_total: fmt.sarText(perRoomTotal(c), L) })}`;
}
/** the summary of a multi-room request (copy.md §4.15): the price per room per night × rooms × nights (or night by night),
 *  the meals for all rooms when chosen, the total for all rooms; the request footer of §4.4 (approved) */
export function summaryMultiBody(c: QuoteCard, f: Record<string, unknown>, L: Lang, fmt: Fmt, branchName: string): string {
  const n = c.rooms ?? roomsOf(f);
  const nights = nightsOf(f);
  const discount = c.base_total && c.base_total > c.total ? Math.round((c.base_total - c.total) * 100) / 100 : 0;
  const total = discount ? `~${fmt.sarText(c.base_total!, L)}~ ${fmt.sarText(c.total, L)}` : fmt.sarText(c.total, L);
  const roomsTotal = c.room_total ?? c.total;
  const per = c.nights ?? [];
  const same = per.length > 0 && per.every((x) => Math.abs(x.price - per[0].price) < 0.005);
  const priceLines = same
    ? fill(COPY.multi_price_same[L], { price: fmt.sarText(per[0].price, L), rooms_text: roomsText(n, L), nights_text: nightsText(nights, L), rooms_total: fmt.sarText(roomsTotal, L) })
    : [...per.map((x) => fill(COPY.multi_price_night[L], { night: fmt.longDate(x.date, L), price: fmt.sarText(x.price, L) })),
       fill(COPY.multi_price_rooms[L], { per_room_total: fmt.sarText(perRoomTotal(c), L), rooms_text: roomsText(n, L), rooms_total: fmt.sarText(roomsTotal, L) })].join('\n');
  const meals = Number(c.meals_total ?? 0);
  const vars: Record<string, string> = {
    branch_name: branchName, check_in: fmt.longDate(String(f.check_in), L), check_out: fmt.longDate(String(f.check_out), L), nights_text: nightsText(nights, L),
    rooms_count: String(n), room_name: pick(L, c.name_ar, c.name_en), guests_text: guestsText(Number(f.adults ?? 1), Number(f.children ?? 0), L),
    price_lines: priceLines, breakfast_text: breakfastText(f.breakfast, L), meals_line: meals > 0 ? fill(COPY.multi_meals_total[L], { meals_total: fmt.sarText(meals, L) }) : '',
    guest_name: String(f.guest_name ?? '').trim(), total, discount: discount ? fmt.sarText(discount, L) : '', offer_name: c.offer ?? '',
    instant_line: String((fmt.brand ? COPY.chat_request_footer_social : COPY.chat_request_footer)[L]), cancellation_sentence: pick(L, fmt.content?.cancellation_line?.ar, fmt.content?.cancellation_line?.en),
  };
  const out: string[] = [];
  for (const raw of String(COPY.summary_multi[L]).split('\n')) {
    const opt = /^\[(.*)\]$/.exec(raw);
    if (raw.includes('{breakfast_text}') && plansFlow(f)) {
      out.push(fill(COPY.summary_meals_line[L], { meal_text: mealText(f, L, false) }));
      continue;
    }
    if (opt) {
      if (raw.includes('{meals_line}') && !vars.meals_line) continue;
      if (raw.includes('{discount}') && !discount) continue;
      out.push(fill(opt[1], vars));
      continue;
    }
    out.push(fill(raw, vars));
  }
  return out.join('\n');
}

// ── the hub's booking buttons: ids [a-z0-9:_-], routed by id (never the opt-out matcher) ──
export type TapButton = 'room' | 'confirm' | 'change' | 'not_now' | 'more' | 'request' | 'other_dates' | 'take';
const VERB: Record<TapButton, string> = { room: 'book', confirm: 'confirm', change: 'change', not_now: 'notnow', more: 'more', request: 'request', other_dates: 'otherdates', take: 'take' };
const BUTTON_OF = Object.fromEntries(Object.entries(VERB).map(([k, v]) => [v, k])) as Record<string, TapButton>;
export const btnId = {
  book: (draft: string, room: string, v: number) => `hub:book:${draft}:${room}:${v}`,
  confirm: (draft: string, v: number) => `hub:confirm:${draft}:${v}`,
  change: (draft: string, v: number) => `hub:change:${draft}:${v}`,
  notNow: (draft: string, v: number) => `hub:notnow:${draft}:${v}`,
  more: (draft: string, page: number, v: number) => `hub:more:${draft}:${page}:${v}`,
  request: (draft: string, v: number) => `hub:request:${draft}:${v}`,
  otherDates: (draft: string, v: number) => `hub:otherdates:${draft}:${v}`,
  /** 16 Dec 2026 (multi-room): «احجز المتاح» — the free rooms of that type (1 … 9) */
  take: (draft: string, room: string, n: number, v: number) => `hub:take:${draft}:${room}:${n}:${v}`,
};
export interface Tap { button: TapButton; draft_id: string; version: number; room?: string; page?: number; rooms?: number }
/** a booking button's id → the tap (null for any other id) */
export function parseTap(id: string | null | undefined): Tap | null {
  const tk = /^hub:take:([a-z0-9-]{1,64}):([a-z0-9-]{1,64}):([1-9]):([0-9]{1,6})$/.exec(String(id ?? ''));
  if (tk) return { button: 'take', draft_id: tk[1], room: tk[2], rooms: Number(tk[3]), version: Number(tk[4]) };
  const m = /^hub:(book|confirm|change|notnow|more|request|otherdates):([a-z0-9-]{1,64}):(?:([a-z0-9-]{1,64}):)?([0-9]{1,6})$/.exec(String(id ?? ''));
  if (!m) return null;
  const button = BUTTON_OF[m[1]];
  const t: Tap = { button, draft_id: m[2], version: Number(m[4]) };
  if (button === 'room') {
    if (!m[3]) return null;
    t.room = m[3];
  } else if (button === 'more') {
    if (!m[3] || !/^[0-9]{1,3}$/.test(m[3])) return null;
    t.page = Number(m[3]);
  } else if (m[3]) return null;
  return t;
}
/** 26 Dec 2026 (Ahmed): is the summary of this card a REQUEST («إرسال طلب الحجز») or an instant booking («تأكيد الحجز»)? One rule
 *  for the button under the summary (summaryButtons) and for the line that points to it (machine.ts T11) — several rooms, or a
 *  stay the website would not confirm instantly, is a request */
export const summaryIsRequest = (c: { rooms?: number; instant?: boolean }): boolean => CHAT_REQUEST_ONLY || (c.rooms ?? 1) > 1 || c.instant === false;
/** the line for a guest who writes again while the summary waits: the one that names the button shown under it */
export const summaryPendingKey = (c: { rooms?: number; instant?: boolean }): 'summary_pending' | 'summary_pending_instant' => (summaryIsRequest(c) ? 'summary_pending' : 'summary_pending_instant');
/** the summary's three buttons, the more-rooms button, the nothing-instant buttons (copy.md §4.2, §4.3) */
export function summaryButtons(draft: string, v: number, L: Lang, request = false): { id: string; title: string }[] {
  const b = COPY.btn_summary;
  // 16 Dec 2026: a multi-room summary is a request — «إرسال طلب الحجز» (copy.md §4.4, approved)
  return [{ id: btnId.confirm(draft, v), title: CHAT_REQUEST_ONLY || request ? COPY.btn_send_request[L] : b[L] }, { id: btnId.change(draft, v), title: b.extra[L][0] }, { id: btnId.notNow(draft, v), title: b.extra[L][1] }];
}
export const takeButton = (draft: string, room: string, n: number, v: number, L: Lang) => [{ id: btnId.take(draft, room, n, v), title: COPY.btn_take_free[L] as string }];
export const bookButton = (draft: string, room: string, v: number, L: Lang) => [{ id: btnId.book(draft, room, v), title: COPY.btn_book[L] as string }];
export const moreButton = (draft: string, page: number, v: number, L: Lang) => [{ id: btnId.more(draft, page, v), title: COPY.btn_more[L] as string }];
export function nothingInstantButtons(draft: string, v: number, L: Lang): { id: string; title: string }[] {
  const e = COPY.result_nothing_instant.extra[L] as string[];
  return [{ id: btnId.request(draft, v), title: e[0] }, { id: btnId.otherDates(draft, v), title: e[1] }];
}
/** a summary button's title typed out (or «احجز» on the one card) → that button, while a summary or one card is open */
export function typedSummaryButton(text: string, extra: Lang | null = null): 'confirm' | 'change' | 'not_now' | null {
  const k = String(text ?? '').replace(/[«»“”".!،,]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  for (const L of titleLangs(extra)) {
    const b = COPY.btn_summary;
    if (k === String(b[L]).toLowerCase() || k === String(COPY.btn_send_request[L]).toLowerCase()) return 'confirm';
    if (k === String(b.extra[L][0]).toLowerCase()) return 'change';
    if (k === String(b.extra[L][1]).toLowerCase()) return 'not_now';
  }
  return null;
}
