/**
 * Guest Hub — the answer sources (session H5, 14 Nov 2026; spec §4.1–§4.3, §4.6, §2.4.1). The PAYLOAD compose
 * receives is every fact the reply may contain — nothing outside it: the knowledge cards and the published FAQ
 * (public.hub_knowledge_for: both branch numbers, the number's own branch first; the rooftop never), the offers' live
 * snapshot (active today, this branch; members-only offers and every promo code left out; a b2b offer never with a
 * price), the venue, the guest's first name from a past booking, and the cancellation sentence of policies.json.
 * Pure functions; the reads are the engine's (engine.ts).
 */
import type { GuardPayload } from '../guard.ts';

export interface Card {
  id: string;
  key: string;
  branch: string | null;
  title: string;
  text: string;
}
export interface FaqItem {
  key: string;
  q: string;
  a: string;
}
export interface OfferItem {
  id: string;
  category: string;
  /** H11b: a «باقات بسعر خاص» offer — never a discount on the stay */
  packages?: boolean;
  title: string;
  text: string;
  valid_to: string | null;
  price?: number | null;
  /** a «باقات بسعر خاص» offer (18 Nov 2026): the «بدلًا من» prices (the guard's base prices for a discount) */
  bases?: number[];
  /** the package question's choices (Ahmed, 27 Nov 2026): hubp:<the English name's slug>, the package's name */
  choices?: { id: string; title: string }[];
  /** 24 Dec 2026 (Ahmed): the packages at their regular prices («أسعار الخدمات») once the offer ended — no offer at all: the
   *  reply never says «عرض», «خصم» or «بدلًا من» about them (guard.ts offer_words) */
  regular_prices?: boolean;
}
export interface Payload {
  cards: Card[];
  faq: { id: string; question: string; answer: string }[];
  quote: Record<string, unknown> | null;
  offers: OfferItem[] | null;
  venue: { name: string; menu_url: string | null } | null;
  first_name: string | null;
  cancellation_sentence: string;
  /** H9 fix 3 (Ahmed, 17 Nov 2026): the owner's reply rules for the turn's topics — HOW to answer, never a fact (not a
   *  source, never in the guard's facts) */
  rules?: { id: string; title: string; text: string }[];
  /** 24 Dec 2026 (Ahmed): the turn is a wish to become partners — the reply gives the sales team's contacts and never says that
   *  anyone will write or call (no request was recorded) */
  partnership?: boolean;
}

/** 24 Dec 2026 (Ahmed — the lab's s14-02: the guard refused both English answers and the guest got the team's line): the sales
 *  team's own card, word for word, when the model's partnership reply is refused — the card that carries the sales email */
export const salesCard = (p: Payload, salesEmail: string): Card | null => (salesEmail && p.cards.find((c) => c.text.includes(salesEmail) && c.text.length <= 600)) || null;

// deno-lint-ignore no-explicit-any
type Json = any;

/** the live offers a reply may describe (spec §4.3): published, active on the Riyadh day, of this branch */
export function offersFor(rows: Json[], branch: string | null, L: 'ar' | 'en', today: string): OfferItem[] {
  const regular = regularPackages(rows, branch, L, today);
  return [...(regular ? [regular] : []), ...(rows ?? [])
    .filter((r) => !r?.service_package)
    .map((r) => r?.live ?? r)
    .filter((o) => o && o.slug && (!o.valid_from || o.valid_from <= today) && (!o.valid_to || o.valid_to >= today))
    // S1: «السوشيال» with no branch known — every branch's offer (each names its branches)
    .filter((o) => !branch || !Array.isArray(o.branches) || !o.branches.length || o.branches.includes(branch))
    .filter((o) => o.audience !== 'members')
    .map((o) => (o.kind === 'packages' ? packagesItem(o, L) : {
      id: `offer:${o.slug}`, category: String(o.category ?? ''), title: String((L === 'en' ? o.title_en : o.title_ar) ?? ''),
      text: String((L === 'en' ? o.description_en : o.description_ar) ?? '').slice(0, 600), valid_to: o.valid_to ?? null,
      // a dining offer keeps its own explicit price; a stay or b2b offer is described without one (its price comes only
      // from a quote — spec §4.3, the discount rule)
      ...(o.category === 'dining' && typeof o.dining_price === 'number' ? { price: o.dining_price } : {}),
    }))
    .filter((o) => o.title)].slice(0, 5);
}

/** a «باقات بسعر خاص» offer of this branch runs today (18 Nov 2026) */
export function packagesRunning(rows: Json[], branch: string | null, today: string): boolean {
  return (rows ?? []).map((r) => r?.live ?? r).some((o) => o && o.kind === 'packages' && (!o.valid_from || o.valid_from <= today) && (!o.valid_to || o.valid_to >= today)
    && (!branch || !Array.isArray(o.branches) || o.branches.includes(branch)));
}
/** the packages can be sold today: their offer runs, or (Ahmed, 24 Dec 2026) it ended and their regular prices are recorded */
export function packagesLive(rows: Json[], branch: string | null, today: string): boolean {
  return packagesRunning(rows, branch, today) || !!regularPackages(rows, branch, 'ar', today);
}

/** the key of a package from its English name — the same as the package question's button (hubp:<key>) */
export const packageKey = (nameEn: unknown, i = 0): string =>
  String(nameEn ?? '').toLowerCase().replace(/\bpackages?\b/g, ' ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || `p${i + 1}`;

/** wording that belongs to an offer — never in an item at its regular price */
const OFFER_WORDS = /عرض|عروض|خصم|تخفيض|بدلًا من|بدلا من|\boffers?\b|\bdiscount|instead of|حتى \d|\buntil\b/i;

/** 24 Dec 2026 (Ahmed): the celebration packages once their offer ended — the packages of «أسعار الخدمات» with a recorded
 *  regular price (public.service_packages, handed over beside the offers as {service_package}), at that price. A package
 *  without one is never listed, never given a price (packageUnpriced → the team). Null while the offer runs. */
export function regularPackages(rows: Json[], branch: string | null, L: 'ar' | 'en', today: string): OfferItem | null {
  if (packagesRunning(rows, branch, today)) return null;
  const pk = (rows ?? []).map((r) => r?.service_package).filter((p) => p && Number(p.price) > 0 && (!branch || !Array.isArray(p.branches) || !p.branches.length || p.branches.includes(branch)));
  if (!pk.length) return null;
  const lines = pk.map((p: Json) => {
    const items = ((L === 'en' ? p.items_en : p.items_ar) ?? []) as string[];
    const choice = String((L === 'en' ? p.choice_en : p.choice_ar) ?? '');
    return L === 'en' ? `${p.name_en}: SAR ${Number(p.price)} incl. VAT. Includes: ${items.join('; ')}.${choice ? ` ${choice}.` : ''}`
      : `${p.name_ar}: ${Number(p.price)} ريال شامل الضريبة. تشمل: ${items.join('، ')}.${choice ? ` ${choice}.` : ''}`;
  });
  // the packages' own common note (without a sentence of the offer) and their branches
  const note = String((L === 'en' ? pk[0].note_en : pk[0].note_ar) ?? '').split(/(?<=[.؟!])\s+|\n/).filter((x) => x.trim() && !OFFER_WORDS.test(x)).join(' ');
  if (note) lines.push(note);
  const at = [...new Set(pk.flatMap((p: Json) => (Array.isArray(p.branches) ? p.branches : [])))].map((b) => PK_BRANCH[String(b)]?.[L]).filter(Boolean);
  if (at.length) lines.push(L === 'en' ? `Branches: ${at.join(' and ')}.` : `الفروع: ${at.join(' و')}.`);
  return {
    id: 'service:packages', category: 'service', packages: true, regular_prices: true,
    title: String((L === 'en' ? pk[0].title_en : pk[0].title_ar) || (L === 'en' ? 'Celebration packages' : 'باقات المناسبات')),
    text: lines.join('\n').slice(0, 2000), valid_to: null,
    choices: pk.map((p: Json, i: number) => ({ id: `hubp:${p.key || packageKey(p.name_en, i)}`, title: [...String((L === 'en' ? p.name_en : p.name_ar) ?? '').trim()].slice(0, 20).join('') })).filter((c: { title: string }) => c.title).slice(0, 10),
  };
}

/** 24 Dec 2026 (Ahmed — «if a package has no regular price recorded … hand off for that package once the offer ended»): the
 *  package the guest names is one of the ended offer's, without a recorded regular price */
export function packageUnpriced(rows: Json[], branch: string | null, today: string, words: string): boolean {
  if (packagesRunning(rows, branch, today)) return false;
  const fold = (x: unknown) => String(x ?? '').toLowerCase().replace(/[أإآ]/g, 'ا').replace(/[ىئ]/g, 'ي').replace(/ة/g, 'ه').replace(/[ً-ْـ]/g, '');
  const said = fold(words).split(/[^a-z0-9\u0621-\u064A]+/).map((w) => w.replace(/^(?:و|ب|ل)?ال/, '')).filter(Boolean);
  const priced = new Set((rows ?? []).map((r) => r?.service_package).filter((p) => p && Number(p.price) > 0).map((p: Json) => String(p.key || packageKey(p.name_en))));
  const known = (rows ?? []).map((r) => r?.live ?? r).filter((o) => o?.kind === 'packages').flatMap((o: Json) => (Array.isArray(o.packages) ? o.packages : []) as Json[]);
  return known.some((p, i) => !priced.has(packageKey(p.name_en, i))
    && [p.name_ar, p.name_en].some((n) => fold(n).split(/\s+/).map((w) => w.replace(/^ال/, '')).filter((w) => w.length > 2 && !/^(باقه|باقات|packages?)$/.test(w)).some((w) => said.includes(w))));
}

const PK_BRANCH: Record<string, { ar: string; en: string }> = { 'airport-road': { ar: 'طريق المطار', en: 'Airport Road' }, 'shafa-road': { ar: 'طريق الشفا', en: 'Shafa Road' } };
/** «باقات بسعر خاص» (18 Nov 2026): the offer as the reply may state it — the short text, each package with its price
 *  (SAR, VAT included), its «بدلًا من» price, its items and its choice note, the common note, the branches, the last
 *  day and the «المناسبات» page link (while the offer is listed there). Its own prices only — never a room price. */
export function packagesItem(o: Json, L: 'ar' | 'en'): OfferItem {
  const pk = (Array.isArray(o.packages) ? o.packages : []).filter((p: Json) => typeof p?.price === 'number' || /^\d/.test(String(p?.price ?? '')));
  const num = (x: unknown) => Number(x);
  const lines = [String((L === 'en' ? o.short_en : o.short_ar) ?? '')];
  for (const p of pk) {
    const name = String((L === 'en' ? p.name_en : p.name_ar) ?? '');
    const items = ((L === 'en' ? p.items_en : p.items_ar) ?? []) as string[];
    const choice = String((L === 'en' ? p.choice_en : p.choice_ar) ?? '');
    const was = p.was_price != null && num(p.was_price) > num(p.price) ? num(p.was_price) : null;
    lines.push(L === 'en'
      ? `${name}: SAR ${num(p.price)} incl. VAT${was ? ` (instead of SAR ${was})` : ''}. Includes: ${items.join('; ')}.${choice ? ` ${choice}.` : ''}`
      : `${name}: ${num(p.price)} ريال شامل الضريبة${was ? ` (بدلًا من ${was} ريال)` : ''}. تشمل: ${items.join('، ')}.${choice ? ` ${choice}.` : ''}`);
  }
  const note = String((L === 'en' ? o.note_en : o.note_ar) ?? '');
  if (note) lines.push(note);
  const branches = (Array.isArray(o.branches) ? o.branches : []).map((b: string) => PK_BRANCH[b]?.[L]).filter(Boolean);
  if (branches.length) lines.push(L === 'en' ? `Branches: ${branches.join(' and ')}.` : `الفروع: ${branches.join(' و')}.`);
  if (o.show_celebrations) lines.push(L === 'en' ? 'Details: https://armadaresidence.com/en/celebrations/' : 'التفاصيل: https://armadaresidence.com/celebrations/');
  return {
    id: `offer:${o.slug}`, category: String(o.category ?? ''), packages: true, title: String((L === 'en' ? o.title_en : o.title_ar) ?? ''),
    text: lines.filter(Boolean).join('\n').slice(0, 2000), valid_to: o.valid_to ?? null,
    bases: pk.map((p: Json) => (p.was_price != null ? num(p.was_price) : null)).filter((x: number | null): x is number => typeof x === 'number'),
    choices: pk.map((p: Json, i: number) => {
      const slug = packageKey(p.name_en, i);
      return { id: `hubp:${slug}`, title: [...String((L === 'en' ? p.name_en : p.name_ar) ?? slug).trim()].slice(0, 20).join('') };
    }).filter((c: { id: string; title: string }, i: number, all: { id: string }[]) => c.title && all.findIndex((x) => x.id === c.id) === i).slice(0, 10),
  };
}

export function buildPayload(k: { cards?: Json[]; faq?: Json[]; rules?: Json[] } | null, x: { offers?: OfferItem[] | null; venue?: Payload['venue']; first_name?: string | null; cancellation: string; quote?: Payload['quote'] }): Payload {
  // a rule card is never a fact: kept apart even when a read returns it among the cards
  const isRule = (c: Json) => c?.card_kind === 'rule';
  const rules = [...(k?.rules ?? []), ...(k?.cards ?? []).filter(isRule)]
    .map((c: Json) => ({ id: String(c.id), title: String(c.title ?? ''), text: String(c.text ?? '') })).filter((r) => r.text).slice(0, 5);
  return {
    ...(rules.length ? { rules } : {}),
    cards: (k?.cards ?? []).filter((c: Json) => !isRule(c)).map((c: Json) => ({ id: String(c.id), key: String(c.key), branch: c.branch ?? null, title: String(c.title ?? ''), text: String(c.text ?? '') })),
    faq: (k?.faq ?? []).map((f: Json) => ({ id: `faq:${f.key}`, question: String(f.q ?? ''), answer: String(f.a ?? '') })),
    quote: x.quote ?? null,
    offers: x.offers && x.offers.length ? x.offers : null,
    venue: x.venue ?? null,
    first_name: x.first_name ?? null,
    cancellation_sentence: x.cancellation,
  };
}

/** true when the payload holds anything a reply could be drawn from */
export const hasSource = (p: Payload) => p.cards.length > 0 || p.faq.length > 0 || !!p.quote || !!p.offers?.length || !!p.venue;

/** what the guard checks a reply against */
export function guardPayload(p: Payload): GuardPayload {
  return {
    text: [
      ...p.cards.map((c) => `${c.title}\n${c.text}`), ...p.faq.map((f) => `${f.question}\n${f.answer}`),
      p.quote ? JSON.stringify(p.quote) : '', ...(p.offers ?? []).map((o) => `${o.title}\n${o.text}\n${o.price ?? ''}\n${o.valid_to ?? ''}`),
      p.venue ? `${p.venue.name}\n${p.venue.menu_url ?? ''}` : '', p.first_name ?? '', p.cancellation_sentence,
    ].join('\n'),
    cancellation_sentence: p.cancellation_sentence,
    // a packages offer's «بدلًا من» prices are the base prices a discount may be stated with (guard rule 5)
    offers: (p.offers ?? []).flatMap((o) => (o.bases ?? []).map((b) => ({ base: b }))),
    cards_text: p.cards.map((c) => `${c.title}\n${c.text}`).join('\n'),
    // 24 Dec 2026: the packages at their regular prices only — no offer wording in the reply
    ...((p.offers ?? []).length && p.offers!.every((o) => o.regular_prices) ? { regular_only: true } : {}),
  };
}

/** the card ids a reply may cite (uuid of a card; faq:<key> and offer:<slug> are not stored as card ids) */
export const cardIds = (p: Payload, used: string[]) => used.filter((id) => p.cards.some((c) => c.id === id || c.key === id)).map((id) => p.cards.find((c) => c.id === id || c.key === id)!.id);
