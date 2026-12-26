/**
 * Single access point to /content/*.json.
 * Components never type prices, times, phone numbers or addresses — they call these helpers.
 */
import branchesJson from '../../content/branches.json';
import roomsJson from '../../content/rooms.json';
import pricingJson from '../../content/pricing.json';
import policiesJson from '../../content/policies.json';
import contactJson from '../../content/contact.json';
import legalJson from '../../content/legal.json';
import offersJson from '../../content/offers.json';
import siteTextsJson from '../../content/site-texts.json';
import seoJson from '../../content/seo.json';
import uiJson from '../../content/ui.json';
import taifJson from '../../content/taif-guide.json';
import hallsJson from '../../content/halls.json';
import lqipJson from '../../content/lqip.json';
import partnersJson from '../../content/partners.json';
import partnersPagesJson from '../../content/partners-pages.json';
import careersJson from '../../content/careers.json';
import clubJson from '../../content/club.json';
import turnstileJson from '../../content/turnstile.json';
import teamJson from '../../content/team.json';
import { sarText } from '../../supabase/functions/booking-request/rules.ts';

export type Locale = 'ar' | 'en';
export const LOCALES: Locale[] = ['ar', 'en'];
export const DEFAULT_LOCALE: Locale = 'ar';

/** Rendered wherever a fact is missing from content/. qa.py fails the build while it is present. */
export const TODO = '[TODO: confirm]';

/** One image as the pages render it (`${base}-${w}.webp` / `.avif`); the shape of SitePhoto and of a story scene. */
interface MediaImage { base: string; widths: number[]; width: number; height: number; formats?: string[]; alt_ar: string; alt_en: string; cover?: boolean; /** «إظهار في المعرض» (2 Nov 2026; absent = shown) */ in_gallery?: boolean }
/** The photos published from the dashboard «الصور» (1 Nov 2026) — content/media.generated.json, written on every build by
 *  scripts/media-build.mjs (gitignored; absent in astro dev and empty without the service-role key). A target published
 *  there replaces that target's photos from rooms.json / branches.json (scripts/photos-import.mjs); everything else is
 *  unchanged. */
export interface MediaData {
  rooms?: Record<string, { photos: MediaImage[]; og_image?: string }>;
  branches?: Record<string, { photos: MediaImage[]; og_image?: string; story?: Record<string, MediaImage> }>;
  sections?: Record<string, { photos: MediaImage[] }>;
  /** dining venues' photos (target dining, key = venue slug), the hall's (hall, key = halls.json slug) and the Discover
   *  Taif places' covers (place, key = taif-guide.json places[].key) — 2 Nov 2026 */
  dining?: Record<string, { photos: MediaImage[]; og_image?: string }>;
  halls?: Record<string, { photos: MediaImage[]; og_image?: string }>;
  /** a place's built-in photo published from «الصور» (6 Nov 2026) is `builtin`: the page keeps its own files */
  places?: Record<string, { photos: (MediaImage | { builtin: true; cover?: boolean; alt_ar: string; alt_en: string })[] }>;
  /** the partners pages' photo slots (target partners, key = content/partners-photos.json slots[].key — 2 Nov 2026),
   *  each cropped to its legacy photo's ratio */
  partners?: Record<string, { photos: MediaImage[] }>;
  /** the articles' photos «المدونة» (target blog, key = the article slug — 3 Nov 2026): the cover and the photos of the
   *  text, each with its id (`:::photo media:<id>`) and its OG crop */
  articles?: Record<string, { photos: (MediaImage & { id: string; og?: string })[] }>;
  /** the published dining venues (active and coming soon; a hidden one never reaches the build) */
  venues?: Venue[];
  home?: { poster: { base: string; widths: number[]; width: number; height: number; position: string }; poster_mobile: { base: string; widths: number[]; width: number; height: number; position: string }; video?: { mp4: string; webm: string; mobile_mp4?: string; mobile_webm?: string; seconds: number; width?: number; height?: number; mobile_width?: number; mobile_height?: number }; alt_ar: string; alt_en: string; og_image?: string } | null;
  lqip?: Record<string, string>;
}
const mediaFiles = import.meta.glob<MediaData>('../../content/media.generated.json', { eager: true, import: 'default' });
export const media: MediaData = Object.values(mediaFiles)[0] ?? {};

/** «المحتوى والظهور» (3 Nov 2026): content/content.generated.json (scripts/content-build.mjs, gitignored; absent in astro
 *  dev) — the texts published from the dashboard (applied over the content files by path; build.py checked each
 *  field's anchor), what is hidden from the site, and the announcement bar's announcements. */
export interface Announcement {
  id: string;
  kind: 'offer' | 'custom';
  offer: string | null;
  text_ar: string;
  text_en: string;
  link: string | null;
  link_label_ar: string;
  link_label_en: string;
  starts_on: string | null;
  ends_on: string | null;
}
interface ContentGen {
  source: string;
  today?: string | null;
  texts: { key: string; file: string; path_ar: string[]; path_en: string[]; ar: string; en: string }[];
  hidden: { branches: string[]; rooms: string[]; sections: string[] };
  announcements: Announcement[];
}
const contentFiles = import.meta.glob<ContentGen>('../../content/content.generated.json', { eager: true, import: 'default' });
export const contentGen: ContentGen = Object.values(contentFiles)[0] ?? { source: 'none', texts: [], hidden: { branches: [], rooms: [], sections: [] }, announcements: [] };

/** The room types as the dashboard «الغرف» holds them (10 Nov 2026; build.py resolve_rooms → content/rooms.generated.json):
 *  the shown types in their order with every field the pages use, the branches' unit totals (the sum of the shown types'
 *  physical counts once each has one, else branches.json → units) and the types not shown. Absent (astro dev, a scratch
 *  build, the project unreachable) → rooms.json and branches.json as they are. */
interface RoomsGen {
  source: string;
  rooms: unknown[];
  branch_units: Record<string, number>;
  hidden: string[];
}
const roomsGenFiles = import.meta.glob<RoomsGen>('../../content/rooms.generated.json', { eager: true, import: 'default' });
export const roomsGen: RoomsGen | null = Object.values(roomsGenFiles)[0] ?? null;

/** a content file with the texts published from the dashboard applied (a copy; the file itself is the seed / fallback) */
function withTexts<T>(file: string, json: T): T {
  const mine = contentGen.texts.filter((t) => t.file === file);
  if (!mine.length) return json;
  const out = structuredClone(json) as Record<string, unknown>;
  const set = (path: string[], value: string) => {
    let o = out as Record<string, unknown>;
    for (const k of path.slice(0, -1)) o = o[k] as Record<string, unknown>;
    o[path[path.length - 1]] = value;
  };
  for (const t of mine) {
    set(t.path_ar, t.ar);
    set(t.path_en, t.en);
  }
  return out as T;
}

/** visibility on the site (3 Nov 2026): a hidden branch hides its room types, its hall and its venues too */
export const branchVisible = (slug: string): boolean => !contentGen.hidden.branches.includes(slug);
export const roomVisible = (branch: string, slug: string): boolean => branchVisible(branch) && !contentGen.hidden.rooms.includes(`${branch}/${slug}`);
export type SiteSection = 'hall' | 'gallery' | 'offers' | 'dining';
export const sectionVisible = (s: SiteSection): boolean => !contentGen.hidden.sections.includes(s);
/** the /offers/ page exists (its links: the header, the footer, the contact page, the offer cards and the bar) */
export const offersPageLive: boolean = sectionVisible('offers');
/** a site path that is hidden: a hidden branch (all its pages), room type, hall or section page */
export function hiddenPath(href: string): boolean {
  const [path, query = ''] = href.replace(/^\/en(?=\/)/, '').split('#')[0].split('?');
  const seg = path.split('/').filter(Boolean);
  if (!seg.length) return false;
  if (contentGen.hidden.branches.includes(seg[0])) return true;
  if (seg.length >= 2 && contentGen.hidden.rooms.includes(`${seg[0]}/${seg[1]}`)) return true;
  if (seg[1] === 'hall' && !sectionVisible('hall')) return true;
  if (['gallery', 'offers', 'dining'].includes(seg[0]) && !sectionVisible(seg[0] as SiteSection)) return true;
  // a booking link preselecting a hidden branch
  const branch = /(?:^|&)branch=([a-z-]+)/.exec(query)?.[1];
  return seg[0] === 'booking' && !!branch && !branchVisible(branch);
}
/** article HTML with its links to hidden pages unwrapped (the text stays) */
export function unlinkHidden(html: string): string {
  if (!contentGen.hidden.branches.length && !contentGen.hidden.rooms.length && !contentGen.hidden.sections.length) return html;
  return html.replace(/<a\b[^>]*\bhref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g, (m, href: string, text: string) => (href.startsWith('/') && hiddenPath(href) ? text : m));
}

/** a branch with its published media (photos, og_image, story scene images) when the dashboard published it */
function withMedia<T extends { slug: string; story?: { key: string; image: object }[] }>(b: T): T {
  const m = media.branches?.[b.slug];
  if (!m) return b;
  const story = b.story?.map((sc) => (m.story?.[sc.key] ? { ...sc, image: { ...sc.image, ...m.story[sc.key] } } : sc));
  return { ...b, photos: m.photos, ...(m.og_image ? { og_image: m.og_image } : {}), ...(story ? { story } : {}) } as T;
}
const branchesData = ((): typeof branchesJson => {
  const b = withTexts('branches.json', branchesJson);
  if (!roomsGen) return b;
  // the unit counts the dashboard computed (build.py resolve_rooms)
  return { ...b, branches: b.branches.map((x) => (roomsGen.branch_units[x.slug] ? { ...x, units: roomsGen.branch_units[x.slug] } : x)) } as typeof branchesJson;
})();
/** every branch, hidden ones included (facts: names, addresses — never a link to a hidden page) */
export const allBranches = branchesData.branches.map(withMedia);
/** the branches the site shows (pages, links, the booking form, the WhatsApp chooser) */
export const branches = allBranches.filter((b) => branchVisible(b.slug));
export type Branch = (typeof allBranches)[number];
export type BranchSlug = 'airport-road' | 'shafa-road';

/* ---------- rooms.json (final structure, 8 Oct 2026 second batch) ---------- */

export interface RatePlan {
  code: string;
  base_price?: number;
  breakfast_included: boolean;
  show_on_site: boolean;
  phase?: number;
}

export interface RoomFeatures {
  kitchen: boolean;
  living_room: boolean;
  balcony: boolean;
  jacuzzi: boolean;
  washer: boolean;
  fridge: boolean;
  kettle: boolean;
  laundry_ar?: string;
  laundry_en?: string;
}

export interface Room {
  slug: string;
  branch: string;
  /** the room type's stable code (Google free booking links, 10 Dec 2026): AR-… / SR-…, never changed once set */
  type_code?: string;
  name_ar: string;
  name_en: string;
  category: string;
  base_price: number;
  currency: string;
  pricing_mode: 'starting_from' | 'calendar' | 'hidden';
  in_room_amenities: string[];
  size_m2: number;
  capacity: number;
  /** 0–2 extra beds this room type takes (23 Oct 2026); each adds one adult to the capacity. */
  extra_beds_max: number;
  included_guests: number;
  bed_ar: string;
  bed_en: string;
  features: RoomFeatures;
  active: boolean;
  show_on_site: boolean;
  description_ar: string;
  description_en: string;
  verified: boolean;
  rate_plans: RatePlan[];
  availability: 'available' | 'sold_out';
  availability_ar?: string;
  availability_en?: string;
  /** legacy_main_image is reference only — never rendered (phase 1 keeps the placeholder). */
  legacy_main_image?: string;
  /** Approved photos written by scripts/photos-import.mjs (30 Oct 2026), the cover first; absent → placeholder. */
  photos?: SitePhoto[];
  /** 1200 × 630 crop of the cover (scripts/photos-import.mjs) — the page's og:image and JSON-LD image. */
  og_image?: string;
}

/** One imported photo: `${base}-${w}.webp` / `.avif` for every width, 3:2, alt in both languages from the manifest. */
export interface SitePhoto {
  base: string;
  widths: number[];
  width: number;
  height: number;
  formats?: string[];
  alt_ar: string;
  alt_en: string;
  caption_ar?: string;
  caption_en?: string;
  cover?: boolean;
  /** «صورة الجوال» of a branch cover (7 Nov 2026): its 9:16 phone files (scripts/media-build.mjs), shown under 768 px */
  mobile?: { base: string; widths: number[]; width: number; height: number; position?: string };
  /** the «فرعانا» card gradient's measured strength over this cover (desktop / phone; photos-engine cardScrim) */
  card_scrim?: { lg: number; m: number };
}

/** Room availability resolved by build.py from the dashboard (site_room_types; phase 2a.1): `"branch/slug": "available" |
 *  "sold_out"`. Absent (astro dev, a scratch build) → rooms.json as is. */
const availabilityOverride: Record<string, 'available' | 'sold_out'> = (() => {
  try {
    return JSON.parse(process.env.ROOM_AVAILABILITY || '{}');
  } catch {
    return {};
  }
})();

/** Only rooms with show_on_site: true exist as far as the site is concerned. */
/** every room type the site knows: the dashboard's (rooms.generated.json) or the seed */
const roomSource: Room[] = (roomsGen ? roomsGen.rooms : withTexts('rooms.json', roomsJson).rooms) as unknown as Room[];
export const rooms: Room[] = roomSource
  .filter((r) => r.show_on_site && roomVisible(r.branch, r.slug))
  .map((r) => (availabilityOverride[`${r.branch}/${r.slug}`] ? { ...r, availability: availabilityOverride[`${r.branch}/${r.slug}`] } : r))
  // the dashboard's published photos (media.generated.json) replace the imported ones of that room type
  .map((r) => {
    const m = media.rooms?.[`${r.branch}/${r.slug}`];
    return m ? { ...r, photos: m.photos as SitePhoto[], ...(m.og_image ? { og_image: m.og_image } : {}) } : r;
  });

/** «الغرف والأجنحة» on the home page (7 Nov 2026): room_types.show_home from the dashboard, resolved by build.py
 *  (ROOM_HOME); absent (astro dev, a scratch build) → rooms.json → show_home. Only rooms open on the site appear:
 *  shown (not hidden in «المحتوى والظهور») and bookable («متاحة للحجز على الموقع» → availability available). */
const homeOverride: Record<string, boolean> = (() => {
  try {
    return JSON.parse(process.env.ROOM_HOME || '{}');
  } catch {
    return {};
  }
})();
export const homeRooms: Room[] = rooms.filter((r) => {
  const k = `${r.branch}/${r.slug}`;
  const on = k in homeOverride ? homeOverride[k] : !!(r as Room & { show_home?: boolean }).show_home;
  return on && r.availability === 'available';
});

/** Structural features rendered as chips (cards + room page), in display order. Equipment (fridge, kettle, Wi-Fi…) lives in in_room_amenities. */
export const FEATURE_KEYS: (keyof RoomFeatures)[] = ['kitchen', 'living_room', 'balcony', 'jacuzzi'];
/** Features that go into the SEO description (seo.json → features_clause_note). */
const SEO_FEATURE_KEYS: (keyof RoomFeatures)[] = ['kitchen', 'living_room', 'balcony', 'jacuzzi', 'fridge'];

export const pricing = withTexts('pricing.json', pricingJson);
/** The fees the static site states (E1, 2 Nov 2026): Settings read at build time by build.py (resolve_fees →
 *  content/fees.generated.json, gitignored), pricing.json as the seed / fallback (astro dev). */
type Fees = {
  extra_bed_per_night: number; breakfast_adult: number; breakfast_child_tiers?: { max_age: number; price: number }[];
  /** 26 Dec 2026: the breakfast's next dated price («الوجبات والخطط») — null while none is set */
  breakfast_next?: { from: string; adult: number; child_tiers: { max_age: number; price: number }[] } | null;
};
const feeFiles = import.meta.glob<Fees>('../../content/fees.generated.json', { eager: true, import: 'default' });
export const fees: Fees = Object.values(feeFiles)[0] ?? {
  extra_bed_per_night: pricingJson.extra_bed_per_night,
  breakfast_adult: pricingJson.breakfast.addon_price_per_person,
  breakfast_child_tiers: pricingJson.breakfast.child_tiers,
};
/** the children's breakfast (Ahmed, 15 Nov 2026) from Settings' child tiers: free up to the age of the last free tier,
 *  the first paid tier's price up to its age, the adult price above — the ONE derivation (qa.py and the hub's
 *  internal.hub_fill_fees state the same rule) */
export function breakfastChildren(f: Fees = fees): { free_age: number; child_age: number; child_price: number } {
  const tiers = [...(f.breakfast_child_tiers ?? pricingJson.breakfast.child_tiers)].sort((a, b) => a.max_age - b.max_age);
  const free = tiers.filter((t) => t.price === 0);
  const paid = tiers.find((t) => t.price > 0) ?? tiers[tiers.length - 1];
  return { free_age: free.length ? free[free.length - 1].max_age : 0, child_age: paid.max_age, child_price: paid.price };
}
/** a fee in the page language through the riyal formatter (rules.ts → sarText): «50 ريالًا» / "SAR 50" */
export const feeText = (locale: Locale, amount: number): string => sarText(amount, locale);
/** a guest text with its placeholders filled: the fees {extra_bed}, {breakfast}, then the facts of withFacts */
/** «سنوات» for 3 to 10, «سنة» otherwise (Ahmed, 7 Dec 2026): an age typed before its unit agrees with the number */
export const yearsWord = (n: number): string => (n >= 3 && n <= 10 ? 'سنوات' : 'سنة');
const feeDate = (locale: Locale, iso: string, shift = 0): string => {
  const d = new Date(Date.parse(`${iso}T12:00:00Z`) + shift * 86400e3);
  return `${d.getUTCDate()} ${ui(locale).datepicker.months[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};
/** 26 Dec 2026 (Ahmed: a guest read SAR 20 on the site and was charged 25 for a 2027 stay): the validity of the static breakfast
 *  price and the next dated one, '' while no later price is set (qa.py checks it on the pages). Every price and age band comes from
 *  the dated price list: the adult, each paid band from the age after the band before it, then the free band — ui.json →
 *  fees.breakfast_next* (wording: Ahmed, 26 Dec 2026, in the planning chat) */
export function breakfastNext(locale: Locale): string {
  const n = fees.breakfast_next;
  if (!n) return '';
  const T = ui(locale).fees;
  const age = (y: number) => (locale === 'ar' ? `${y} ${yearsWord(y)}` : String(y));
  const bands = [...n.child_tiers].sort((a, b) => a.max_age - b.max_age).map((t, i, all) => ({ ...t, min: i ? all[i - 1].max_age + 1 : 0 }));
  const free = bands.filter((b) => b.price === 0 && b.min === 0);
  const say = (b: (typeof bands)[number]) => (b.min ? T.breakfast_next_child : T.breakfast_next_child_upto)
    .replace('{price}', feeText(locale, b.price)).replace('{min}', String(b.min)).replace('{max}', age(b.max_age));
  const prices = [T.breakfast_next_adult.replace('{price}', feeText(locale, n.adult)), ...bands.filter((b) => !free.includes(b)).map(say),
    ...free.map((b) => T.breakfast_next_free.replace('{max}', age(b.max_age)))].join(T.breakfast_next_join);
  return T.breakfast_next.replace('{until}', feeDate(locale, n.from, -1)).replace('{from}', feeDate(locale, n.from)).replace('{prices}', prices);
}
export const withFees = (locale: Locale, source: string): string =>
  withFacts(locale, (() => {
    const k = breakfastChildren();
    const next = source.includes('{breakfast}') ? breakfastNext(locale) : '';
    // the paragraph that states the price is followed by its validity
    const text = next ? source.split('\n').map((l) => (l.includes('{breakfast}') ? `${l.trimEnd()} ${next}` : l)).join('\n') : source;
    return text.replace(/\{(breakfast_free_age|breakfast_child_age)\} (?:سنوات|سنة)/g, (_m, ph: string) => {
      const n = ph === 'breakfast_free_age' ? k.free_age : k.child_age;
      return `${n} ${yearsWord(n)}`;
    }).replace(/\{extra_bed\}/g, feeText(locale, fees.extra_bed_per_night)).replace(/\{breakfast\}/g, feeText(locale, fees.breakfast_adult))
      .replace(/\{breakfast_free_age\}/g, String(k.free_age)).replace(/\{breakfast_child_age\}/g, String(k.child_age)).replace(/\{breakfast_child\}/g, feeText(locale, k.child_price));
  })());
export const policies = withTexts('policies.json', policiesJson);
export const contact = contactJson;
export const legal = legalJson;
export const offers = offersJson;
export const siteTexts = withTexts('site-texts.json', siteTextsJson);
export const seo = seoJson;
/** Cloudflare Turnstile's public site key while the setting is on (content/turnstile.json, 4 Nov 2026); '' = off */
export const turnstileKey: string = turnstileJson.enabled && turnstileJson.site_key ? String(turnstileJson.site_key) : '';
/** internal devices (content/team.json, 11 Nov 2026): the SHA-256 of the team tokens and how long a mark lasts */
export const teamHashes: string[] = teamJson.token_sha256;
export const teamMaxDays: number = teamJson.max_age_days;

export type UI = (typeof uiJson)['ar'];
export const ui = (locale: Locale): UI => uiJson[locale] as UI;

export const SITE_URL: string = seo.site_url.replace(/\/$/, '');
export const GTM_ID: string = contact.gtm_container;
/** the cookie banner's policy version and how long a choice is kept (policies.json → cookie_consent, 7 Nov 2026) */
export const cookieConsent: { version: string; max_age_days: number } = policiesJson.cookie_consent;

/* ---------- small helpers ---------- */

/** Localized field lookup: L('ar', branch, 'name') → branch.name_ar. Missing/null → TODO marker. */
export function L(locale: Locale, obj: object, key: string): string {
  const v = (obj as Record<string, unknown>)[`${key}_${locale}`];
  if (v === null || v === undefined || v === '') return TODO;
  return String(v);
}

/** Replace {placeholders}. Missing values render the TODO marker so they never pass QA silently. */
export function fill(template: string, vars: Record<string, string | number | null | undefined>): string {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => {
    const v = vars[k];
    return v === null || v === undefined ? TODO : String(v);
  });
}

/**
 * Editorial notes in square brackets (e.g. "[مرحلة 3: …]") never reach the visitor.
 * Scope (Ahmed, 9 Oct 2026): applied ONLY to displayed body copy — `paragraphs()` and the /policies texts.
 * Never call it on JSON keys, attributes, `L()` lookups, seo.json titles/descriptions or JSON-LD builders;
 * qa.py's bracket check likewise scans visible text only (not <title>, meta attributes or ld+json).
 */
export function stripBrackets(text: string): string {
  // spaces and tabs only: a blank line is a paragraph break and must reach paragraphs() (6 Nov 2026 — collapsing every
  // whitespace run here turned «عن أرمادا ريزيدنس»'s three paragraphs into one)
  return text
    .replace(/[^\S\n]*\[[^\]]*\]/g, '')
    .replace(/[^\S\n]{2,}/g, ' ')
    .replace(/[^\S\n]+\n/g, '\n')
    .trim();
}

/** body copy → its paragraphs: a blank line (two line breaks, spaces between them allowed) separates two */
export function paragraphs(text: string): string[] {
  return stripBrackets(text)
    .split(/\n[^\S\n]*\n/)
    .map((p) => p.trim().replace(/\s*\n\s*/g, ' '))
    .filter(Boolean);
}

export function otherLocale(locale: Locale): Locale {
  return locale === 'ar' ? 'en' : 'ar';
}

/** `path` is locale-independent and always starts and ends with "/". */
export function localePath(locale: Locale, path: string): string {
  const clean = path.startsWith('/') ? path : `/${path}`;
  const withSlash = clean.endsWith('/') ? clean : `${clean}/`;
  return locale === DEFAULT_LOCALE ? withSlash : `/en${withSlash}`;
}

export function absoluteUrl(path: string): string {
  return `${SITE_URL}${path}`;
}

export function dir(locale: Locale): 'rtl' | 'ltr' {
  return locale === 'ar' ? 'rtl' : 'ltr';
}

/* ---------- branches & rooms ---------- */

export function branchBySlug(slug: string): Branch {
  const b = allBranches.find((x) => x.slug === slug);
  if (!b) throw new Error(`Unknown branch slug: ${slug}`);
  return b;
}

export function roomsFor(branchSlug: string): Room[] {
  return rooms.filter((r) => r.branch === branchSlug);
}

export function branchPath(locale: Locale, slug: string): string {
  return localePath(locale, `/${slug}/`);
}

export function roomPath(locale: Locale, room: Room): string {
  return localePath(locale, `/${room.branch}/${room.slug}/`);
}

/** Branch / room a page books for: the header, menu and footer booking links prefill it (Ahmed, 24 Oct 2026). */
export type BookingContext = { branch: string; room?: string };

/** /booking/ with the context's ?branch=&room= (the drawer and the /booking/ page prefill from it). */
export function bookingPath(locale: Locale, ctx?: BookingContext): string {
  const base = localePath(locale, '/booking/');
  if (!ctx) return base;
  return `${base}?branch=${ctx.branch}${ctx.room ? `&room=${ctx.room}` : ''}`;
}

export function branchShort(locale: Locale, slug: string): string {
  const s = (seo.branch_short as Record<string, { ar: string; en: string }>)[slug];
  return s ? s[locale] : TODO;
}

/** Branch contact from contact.json (the authoritative phone/WhatsApp source). */
export function branchContact(slug: string) {
  const c = (contact.branches as Record<string, { phone: string; phone_display: string; whatsapp: string }>)[slug];
  if (!c) throw new Error(`No contact entry for branch ${slug}`);
  return c;
}

/** Rate plans sold in this phase (show_on_site: true) — phase 1: room_only only. */
export function visibleRatePlans(room: Room): RatePlan[] {
  return room.rate_plans.filter((p) => p.show_on_site);
}

export function ratePlanMeta(code: string): { name_ar: string; name_en: string } {
  const plans = pricing.rate_plans as unknown as Record<string, { name_ar: string; name_en: string }>;
  return plans[code] ?? { name_ar: TODO, name_en: TODO };
}

/** True features in display order, as localized labels. */
export function roomFeatureLabels(locale: Locale, room: Room): string[] {
  return FEATURE_KEYS.filter((k) => room.features[k] === true).map((k) => featureLabel(locale, k));
}

export function inRoomAmenityLabels(locale: Locale, room: Room): string[] {
  const map = ui(locale).room.in_room as Record<string, string>;
  return room.in_room_amenities.map((code) => map[code] ?? TODO);
}

export function soldOutLabel(locale: Locale, room: Room): string {
  const own = locale === 'ar' ? room.availability_ar : room.availability_en;
  return own || ui(locale).room.sold_out;
}

/* ---------- pricing ---------- */

/** «يبدأ من {price} ريال / الليلة — شامل الضريبة» from pricing.json for the given plan price (default: room base_price). */
export function priceLine(locale: Locale, room: Room, price: number | undefined = room.base_price): string {
  if (pricesHidden(room)) return locale === 'ar' ? pricing.display_ar : pricing.display_en;
  if (typeof price !== 'number') return TODO;
  return fill(locale === 'ar' ? pricing.display_ar : pricing.display_en, { price });
}

/** Decision 9 Oct 2026: no stay price in the static site — pricing.json display_mode "hidden" / room pricing_mode
 *  "hidden". Phase 2a (DECISIONS.md 2026-10-25): display_mode "runtime" keeps the static output price-free as well —
 *  prices then come from Supabase at runtime (src/lib/prices.ts) in the booking form and on room pages only.
 *  starting_from and calendar stay implemented; switching the values back re-enables the static price lines. */
export function pricesHidden(room?: Room): boolean {
  const mode = (pricing as { display_mode?: string }).display_mode;
  return mode === 'hidden' || mode === 'runtime' || room?.pricing_mode === 'hidden';
}

/** Phase 2a: prices are read from Supabase at runtime (pricing.json display_mode "runtime"). */
export function runtimePrices(): boolean {
  return (pricing as { display_mode?: string }).display_mode === 'runtime';
}

/** Decision 9 Oct 2026: the breakfast price is never shown on the site — only pricing.json → breakfast.site_line. */
export function breakfastLine(locale: Locale): string {
  const b = pricing.breakfast as unknown as { site_line_ar: string; site_line_en: string };
  return locale === 'ar' ? b.site_line_ar : b.site_line_en;
}

/** Lowest base_price across every room type (sold-out included) — never typed by hand. */
export function minBasePrice(): number {
  return Math.min(...roomSource.filter((r) => typeof r.base_price === 'number').map((r) => r.base_price));
}

/** Home hero line «الأسعار تبدأ من {price} ريالًا لليلة شاملة الضريبة» from site-texts.json. */
export function heroPriceLine(locale: Locale): string {
  const h = siteTexts.hero as unknown as { price_line_ar: string; price_line_en: string };
  return fill(locale === 'ar' ? h.price_line_ar : h.price_line_en, { price: minBasePrice() });
}

/** «السرير الإضافي 50 ريالًا لليلة …» — the one fee sentence allowed while prices are hidden (decision 23 Oct 2026):
 *  booking form, WhatsApp message and /policies/ only; the amount comes from pricing.json. qa.py enforces it. */
export function extraBedFeeLine(locale: Locale): string {
  return fill(ui(locale).form.extra_bed_fee, { fee: feeText(locale, fees.extra_bed_per_night) });
}

export function guestsWord(locale: Locale, n: number | null | undefined): string {
  if (n === null || n === undefined) return TODO;
  const map = ui(locale).room.guests as Record<string, string>;
  return map[String(n)] ?? String(n);
}

/** Lowest available (not sold out) price for a branch, or null when none. */
export function minPriceFor(branchSlug: string): number | null {
  const prices = roomsFor(branchSlug)
    .filter((r) => r.availability !== 'sold_out' && typeof r.base_price === 'number')
    .map((r) => r.base_price);
  return prices.length ? Math.min(...prices) : null;
}

/* ---------- links ---------- */

export function telHref(e164: string): string {
  return `tel:${e164}`;
}

export function waHref(e164: string, text?: string): string {
  const base = `https://wa.me/${e164.replace(/[^\d]/g, '')}`;
  return text ? `${base}?text=${encodeURIComponent(text)}` : base;
}

export function mailHref(email: string): string {
  return `mailto:${email}`;
}

/* ---------- SEO ---------- */

export interface PageSeo {
  title: string;
  description: string;
  noindex: boolean;
  ogImage?: string;
}

export function pageSeo(locale: Locale, key: string): PageSeo {
  // the unit counts and room-type count a description names follow the dashboard «الغرف» (10 Nov 2026, withRoomFacts)
  const raw = (seo.pages as Record<string, Record<string, unknown>>)[key];
  const p = raw ? withRoomFacts(raw) : raw;
  if (!p) throw new Error(`seo.json has no page "${key}"`);
  return {
    title: L(locale, p, 'title'),
    description: L(locale, p, 'description'),
    noindex: Boolean(p.noindex),
    ogImage: typeof p.og_image === 'string' ? p.og_image : undefined,
  };
}

const tidy = (s: string) => s.replace(/\s{2,}/g, ' ').replace(/\s+([،,.])/g, '$1').trim();

/** the room's name already names its bed (SEO audit row 2, 11 Nov 2026): King Room / «غرفة بسرير كينج» with a king
 *  bed, Twin Room / «غرفة سريرين منفصلين» with two single beds — judged on both languages, so a type added in «الغرف»
 *  follows the same rule */
const BED_NAMED: [RegExp, RegExp][] = [
  [/كينج|\bking\b/i, /كينج|\bking\b/i],
  [/سريرين|\btwin\b/i, /سريران|سريرين|\bsingle\b|\btwin\b/i],
];
export const bedInName = (room: Room): boolean =>
  BED_NAMED.some(([n, b]) => (n.test(room.name_ar) || n.test(room.name_en)) && (b.test(room.bed_ar) || b.test(room.bed_en)));

/** the guest count in words (seo.json → room_templates.capacity_words_*; Ahmed, 11 Nov 2026: «لشخص واحد», «لشخصين» …) */
function capacityWords(locale: Locale, n: number, t: Record<string, unknown>): string {
  const words = t[`capacity_words_${locale}`] as Record<string, string>;
  return fill(words[String(n)] ?? words.other, { n });
}

/**
 * Room page title/description from seo.json → room_templates, filled from rooms.json (the dashboard «الغرف»).
 * Description (SEO audit rows 1–2, 11 Nov 2026): the room, its size, the guests in words, the branch, then the bed
 * (unless the name names it) and the features, then the short cancellation sentence of policies.json while it fits.
 * Keeps within max_title_chars / max_description_chars by dropping, in order: the size clause (title); the
 * cancellation sentence, the size clause, then the features (description). `title_overrides` (row 4) replaces the
 * template for one page whose template cannot fit.
 */
export function roomSeo(locale: Locale, room: Room): PageSeo {
  const t = seo.room_templates as unknown as Record<string, unknown>;
  const maxT = Number(t.max_title_chars ?? 60);
  const maxD = Number(t.max_description_chars ?? 155);
  const name = L(locale, room, 'name');
  const short = branchShort(locale, room.branch);
  const bed = L(locale, room, 'bed');
  const sep = locale === 'ar' ? '، ' : ', ';
  const lower = (s: string) => (locale === 'en' ? s.toLowerCase() : s);
  const feats = SEO_FEATURE_KEYS.filter((k) => room.features[k] === true).map((k) => lower(featureLabel(locale, k)));
  const detailsOf = (withFeats: boolean) => {
    const parts = [...(bedInName(room) ? [] : [lower(bed)]), ...(withFeats ? feats : [])];
    return parts.length ? `: ${parts.join(sep)}` : '';
  };
  const vars: Record<string, string | number> = {
    room: name,
    room_lower: lower(name),
    branch_short: short,
    size: room.size_m2,
    capacity: room.capacity,
    capacity_words: capacityWords(locale, room.capacity, t),
    bed,
    bed_lower: lower(bed),
    price: room.base_price,
    size_clause: fill(String(t[`size_clause_${locale}`]), { size: room.size_m2 }),
    size_clause_short: fill(String(t[`size_clause_short_${locale}`]), { size: room.size_m2 }),
    details_clause: detailsOf(true),
  };
  const override = (t.title_overrides as Record<string, Record<string, string>> | undefined)?.[`${room.branch}/${room.slug}`]?.[`title_${locale}`];
  const titleTpl = override ?? String(t[`title_${locale}`]);
  const descTpl = String(t[`description_${locale}`]);

  let title = tidy(fill(titleTpl, vars));
  if (title.length > maxT) title = tidy(fill(titleTpl, { ...vars, size_clause_short: '' }));
  if (title.length > maxT) title = tidy(`${name} – ${short}`);

  const cancel = `${cancellationText(locale, 'short')}.`;
  const plain = (v: Record<string, string | number>) => tidy(fill(descTpl, v));
  let description = `${plain(vars)} ${cancel}`;
  if (description.length > maxD) description = plain(vars);
  if (description.length > maxD) description = plain({ ...vars, size_clause: '' });
  if (description.length > maxD) description = plain({ ...vars, size_clause: '', details_clause: detailsOf(false) });

  return { title, description, noindex: room.availability === 'sold_out' };
}

export function siteName(locale: Locale): string {
  return locale === 'ar' ? seo.site_name_ar : seo.site_name_en;
}

export function footerLine(locale: Locale): string {
  return fill(locale === 'ar' ? legal.footer_line_ar : legal.footer_line_en, { year: new Date().getFullYear() });
}

export function amenityLabel(locale: Locale, code: string): string {
  const map = ui(locale).amenities as Record<string, string>;
  return map[code] ?? TODO;
}

export function featureLabel(locale: Locale, code: string): string {
  const map = ui(locale).room.features as Record<string, string>;
  return map[code] ?? TODO;
}

/* ---------- Discover Taif (content/taif-guide.json) ---------- */

export const taif = taifJson;
type PlaceJson = (typeof taifJson.places)[number];
/** a guide place; `image` is the published cover from the dashboard «الصور» (target place) when there is one — the same
 *  slot and size (3:2, the guide's width × height), its own widths and alt texts — else the guide's own photo */
export type Place = Omit<PlaceJson, 'image'> & { image: PlaceJson['image'] & { published?: boolean } };
export const taifPlaces: Place[] = taifJson.places.map((p) => {
  const cover = media.places?.[p.key]?.photos?.[0];
  if (!cover) return p;
  // the built-in photo published from «الصور» (6 Nov 2026): the page keeps its own files, with the published descriptions
  if ('builtin' in cover) return { ...p, image: { ...p.image, alt_ar: cover.alt_ar, alt_en: cover.alt_en } };
  return { ...p, image: { ...p.image, base: cover.base, widths: cover.widths, alt_ar: cover.alt_ar, alt_en: cover.alt_en, published: true } };
});
export type TaifCategory = (typeof taifJson.categories)[number];

export function placeImage(locale: Locale, place: Place) {
  const img = place.image;
  return {
    src: `${img.base}-${img.widths.includes(800) ? 800 : img.widths[0]}.webp`,
    srcset: img.widths.map((w) => `${img.base}-${w}.webp ${w}w`).join(', '),
    width: img.width,
    height: img.height,
    alt: locale === 'ar' ? img.alt_ar : img.alt_en,
  };
}

export function categoryLabel(locale: Locale, key: string): string {
  const c = taif.categories.find((x) => x.key === key);
  return c ? (locale === 'ar' ? c.label_ar : c.label_en) : TODO;
}

/* ---------- Partners (content/partners.json + partners-pages.json) ---------- */

/**
 * The partners pages follow the dashboard «الغرف» (10 Nov 2026): partners-pages.json is generated from the legacy copy
 * with the seed's facts (scripts/legacy-partners-content.py); here the unit counts and the room-type count written in
 * its texts and figures are replaced by the dashboard's (only a number next to a unit / room-type word, or the `n` /
 * `count` of a figure about units — the generator's guard writes no other), the unit table keeps only the rows whose
 * room types are shown (a row of a type the dashboard added is appended) with their beds, and the rooming calculator
 * offers only the types shown. Without rooms.generated.json the files are used as they are.
 */
const seedUnits = Object.fromEntries((branchesJson.branches as { slug: string; units?: number }[]).map((b) => [b.slug, Number(b.units ?? 0)]));
const UNIT_WORD = String.raw`(?=(?:\s|&nbsp;|<[^>]+>)*(?:units?|Units?|apartments|Apartments|hotel apartments|وحدة|وحدات|شقة|شقق))`;
const TYPE_WORD = String.raw`(?=\s*(?:room types|Room types|نوع غرفة|أنواع))`;
function factsMap(): { units: Map<string, string>; types: [string, string] } | null {
  if (!roomsGen) return null;
  const a = String(roomsGen.branch_units['airport-road'] ?? seedUnits['airport-road']);
  const s = String(roomsGen.branch_units['shafa-road'] ?? seedUnits['shafa-road']);
  const units = new Map<string, string>([
    [String(seedUnits['airport-road'] + seedUnits['shafa-road']), String(Number(a) + Number(s))],
    [String(seedUnits['airport-road']), a],
    [String(seedUnits['shafa-road']), s],
  ]);
  const seedTypes = String((partnersJson.facts as { room_types: number }).room_types);
  const shown = (roomsGen.rooms as { show_on_site?: boolean; branch: string; slug: string }[]).filter((r) => r.show_on_site && roomVisible(r.branch, r.slug)).length;
  return { units, types: [seedTypes, String(shown)] };
}
function withRoomFacts<T>(json: T): T {
  const m = factsMap();
  if (!m || ([...m.units].every(([k, v]) => k === v) && m.types[0] === m.types[1])) return json;
  const unitRe = new RegExp(String.raw`\b(${[...m.units.keys()].join('|')})\b${UNIT_WORD}`, 'g');
  const typeRe = new RegExp(String.raw`\b${m.types[0]}\b${TYPE_WORD}`, 'g');
  const text = (t: string) => t.replace(unitRe, (x) => m.units.get(x) ?? x).replace(typeRe, m.types[1]);
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return text(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      const about = JSON.stringify(o);
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(o)) {
        if ((k === 'n' || k === 'count') && (typeof x === 'number' || typeof x === 'string')) {
          const str = String(x);
          let to: string | undefined;
          if (/unit|apartment|وحد|شق/i.test(about) && m.units.has(str)) to = m.units.get(str);
          else if (/room type|نوع|أنواع/i.test(about) && str === m.types[0]) to = m.types[1];
          out[k] = to === undefined ? x : typeof x === 'number' ? Number(to) : to;
        } else out[k] = walk(x);
      }
      return out;
    }
    return v;
  };
  return walk(json) as T;
}

const HOTEL: Record<string, { en: string; ar: string }> = { 'airport-road': { en: 'Airport', ar: 'المطار' }, 'shafa-road': { en: 'Shafa Road', ar: 'طريق الشفا' }, both: { en: 'Both', ar: 'الفندقان' } };
const occupancy = (n: number) => ({ en: n === 1 ? '1 guest' : `${n} guests`, ar: ({ 1: 'ضيف واحد', 2: 'ضيفان', 4: 'حتى 4 ضيوف' } as Record<number, string>)[n] ?? `${n} ضيوف` });
/** the calculator's curated types and the room types each stands for (scripts/legacy-partners-content.py → calc_units) */
const CALC_ROOMS: Record<string, string[]> = {
  single: ['airport-road/king-room'],
  twin: ['airport-road/twin-room'],
  king: ['airport-road/king-room', 'shafa-road/king-room'],
  suite1: ['airport-road/one-bedroom-suite', 'shafa-road/one-bedroom-suite'],
  suite2: ['airport-road/two-bedroom-suite', 'shafa-road/two-bedroom-suite'],
  suite2j: ['shafa-road/two-bedroom-jacuzzi-suite'],
};
function withRoomTable(pages: Record<string, unknown>): Record<string, unknown> {
  if (!roomsGen) return pages;
  const shown = (roomsGen.rooms as Room[]).filter((r) => r.show_on_site && roomVisible(r.branch, r.slug));
  const byKey = new Map(shown.map((r) => [`${r.branch}/${r.slug}`, r]));
  const curated = new Map((partnersJson.room_table.rows as { room: string; beds_ar?: string; beds_en?: string }[]).map((r) => [r.room, r]));
  const used = new Set<string>();
  const rows: Record<string, unknown>[] = (pages.units as Record<string, any>[]).flatMap((u): Record<string, unknown>[] => {
    const refs = String(u.room).split('|').map((x) => x.trim()).filter((k) => byKey.has(k));
    refs.forEach((k) => used.add(k));
    if (!refs.length) return [];
    const where = [...new Set(refs.map((k) => k.split('/')[0]))];
    const key = where.length > 1 ? 'both' : where[0];
    const c = curated.get(u.room);
    const first = byKey.get(refs[0])!;
    const beds = c?.beds_en || c?.beds_ar ? u.beds : { en: first.bed_en, ar: first.bed_ar };
    return [{ ...u, beds, hotel_key: key, hotel: HOTEL[key], room: refs.join(' | ') }];
  });
  for (const r of shown) {
    const k = `${r.branch}/${r.slug}`;
    if (used.has(k)) continue;
    rows.push({ type: { en: r.name_en, ar: r.name_ar }, occupancy: occupancy(r.capacity), beds: { en: r.bed_en, ar: r.bed_ar }, hotel: HOTEL[r.branch], best: { en: '—', ar: '—' }, hotel_key: r.branch, room: k });
  }
  const prop = (k: string) => (k.startsWith('airport-road/') ? 'airport' : 'shafa');
  const calcKeys = new Set(Object.values(CALC_ROOMS).flat());
  const calc = (pages.calc_units as Record<string, any>[]).flatMap((u) => {
    const refs = (CALC_ROOMS[u.key] ?? []).filter((k) => byKey.has(k));
    return refs.length ? [{ ...u, props: [...new Set(refs.map(prop))] }] : CALC_ROOMS[u.key] ? [] : [u];
  });
  for (const r of shown) {
    const k = `${r.branch}/${r.slug}`;
    if (!calcKeys.has(k)) calc.push({ key: `${r.branch}-${r.slug}`, en: r.name_en, ar: r.name_ar, cap: r.capacity, props: [prop(k)] });
  }
  return { ...pages, units: rows, calc_units: calc };
}

export const partners = ((): typeof partnersJson => {
  const p = withRoomFacts(partnersJson);
  if (!roomsGen) return p;
  const a = roomsGen.branch_units['airport-road'] ?? p.facts.units_airport;
  const s = roomsGen.branch_units['shafa-road'] ?? p.facts.units_shafa;
  return { ...p, facts: { ...p.facts, units_airport: a, units_shafa: s, units_total: a + s } };
})();
export const partnersPages = withRoomTable(withRoomFacts(partnersPagesJson) as unknown as Record<string, unknown>) as unknown as typeof partnersPagesJson;

/** Careers page «انضم إلى فريقنا» (28 Oct 2026): page copy, the job-application form and its emails. */
export type CareersText = (typeof careersJson)['ar'];
export const careers = (locale: Locale): CareersText => careersJson[locale] as unknown as CareersText;

/* ---------- club.json — «إياب» / Eyab (3 Nov 2026) ---------- */
export type ClubText = (typeof clubJson)['ar'];
export const clubText = (locale: Locale): ClubText => clubJson[locale] as unknown as ClubText;
/** the ONE marketing consent (offers + ads): the version every stored consent names, and its wording per language */
export const marketingConsent = { version: clubJson.consent.version, ar: clubJson.consent.ar, en: clubJson.consent.en };
export const clubFollowUrl = clubJson.follow_url;
/** the privacy section the club form and the booking form's box link to (/policies/#club, /en/policies/#club) */
export const clubPrivacyHref = (locale: Locale): string => `${localePath(locale, '/policies/')}#${clubJson.privacy_anchor}`;
/** the link after the consent text: «سياسة الخصوصية» / "Privacy Policy" (6 Nov 2026) */
export const consentLinkText = (locale: Locale): string => (locale === 'ar' ? clubJson.consent.link_ar : clubJson.consent.link_en);

/* ---------- the facts a guest text may name as placeholders (the «من نحن» page, 6 Nov 2026) ---------- */
/** {shafa_opened} {airport_opened} {shafa_units} {airport_units} {airport_minutes} {shafa_room_min} {airport_room_min}
 *  {suite_max}: from branches.json (opened_*, units, drive_time_airport_min) and rooms.json (each branch's smallest room
 *  shown on the site, the largest suite). The same names are the only fact placeholders internal.copy_problems allows. */
export function factValues(locale: Locale): Record<string, string> {
  const b = (slug: string) => allBranches.find((x) => x.slug === slug) as unknown as Record<string, unknown> | undefined;
  const sizes = (pred: (r: Room) => boolean) => rooms.filter((r) => pred(r) && typeof r.size_m2 === 'number').map((r) => r.size_m2 as number);
  const min = (xs: number[]) => (xs.length ? String(Math.min(...xs)) : TODO);
  const max = (xs: number[]) => (xs.length ? String(Math.max(...xs)) : TODO);
  const val = (slug: string, key: string) => {
    const v = b(slug)?.[key];
    return v === null || v === undefined || v === '' ? TODO : String(v);
  };
  return {
    shafa_opened: val('shafa-road', `opened_${locale}`),
    airport_opened: val('airport-road', `opened_${locale}`),
    shafa_units: val('shafa-road', 'units'),
    airport_units: val('airport-road', 'units'),
    airport_minutes: val('airport-road', 'drive_time_airport_min'),
    shafa_room_min: min(sizes((r) => r.branch === 'shafa-road')),
    airport_room_min: min(sizes((r) => r.branch === 'airport-road')),
    suite_max: max(sizes((r) => r.category === 'suite')),
  };
}
/** a guest text with its fact placeholders filled (unknown {names} are left for the fee filler / QA) */
export function withFacts(locale: Locale, text: string): string {
  const v = factValues(locale);
  return text.replace(/\{([a-z_]+)\}/g, (m, k: string) => (k in v ? v[k] : m));
}

/** the cancellation policy (policies.json → cancellation, 6 Nov 2026): the full sentence and the short line */
export const cancellationText = (locale: Locale, form: 'full' | 'short' = 'full'): string =>
  form === 'full' ? (locale === 'ar' ? policiesJson.cancellation.ar : policiesJson.cancellation.en) : locale === 'ar' ? policiesJson.cancellation.short_ar : policiesJson.cancellation.short_en;

/** "airport-road/king-room" or "a | b" → the referenced rooms (first match used for bedding). */
export function roomsByRef(ref: string): Room[] {
  return ref
    .split('|')
    .map((s) => s.trim())
    .map((s) => {
      const [branch, slug] = s.split('/');
      return rooms.find((r) => r.branch === branch && r.slug === slug);
    })
    .filter((r): r is Room => Boolean(r));
}

export interface PartnerRow {
  label: string;
  occupancy: string;
  beds: string;
  hotel: string;
  recommended: string;
}

/** Partner-facing unit table: labels/occupancy/recommendation from partners.json, bedding from rooms.json. */
export function partnerRows(locale: Locale): PartnerRow[] {
  const t = ui(locale).partners;
  return partners.room_table.rows.map((row) => {
    const refs = roomsByRef(row.room);
    const override = locale === 'ar' ? (row as { beds_ar?: string }).beds_ar : (row as { beds_en?: string }).beds_en;
    const beds = override || (refs[0] ? L(locale, refs[0], 'bed') : TODO);
    const hotel = row.hotel === 'both' ? t.both_hotels : branchShort(locale, row.hotel);
    return {
      label: locale === 'ar' ? row.label_ar : row.label_en,
      occupancy: String(row.occupancy),
      beds,
      hotel,
      recommended: locale === 'ar' ? row.recommended_ar : row.recommended_en,
    };
  });
}

/** Photos of a room or a branch (rooms.json / branches.json → photos, scripts/photos-import.mjs); [] until imported. */
export function photosOf(x: object): SitePhoto[] {
  const p = (x as { photos?: SitePhoto[] }).photos;
  return Array.isArray(p) ? p : [];
}

/** og_image of a room or a branch (its cover's 1200 × 630 crop) when photos were imported. */
export function ogImageOf(x: object): string | undefined {
  const v = (x as { og_image?: unknown }).og_image;
  return typeof v === 'string' && v ? v : undefined;
}

/** Props for Photo.astro / GallerySlider from an imported photo, alt in the page language. */
export function photoProps(locale: Locale, p: SitePhoto, { mobileSizes }: { mobileSizes?: string } = {}) {
  const set = (ext: string) => p.widths.map((w) => `${p.base}-${w}.${ext} ${w}w`).join(', ');
  const m = p.mobile;
  const mset = (ext: string) => (m ? m.widths.map((w) => `${m.base}-${w}.${ext} ${w}w`).join(', ') : '');
  return {
    mobile: m ? { srcset: mset('webp'), avifSrcset: p.formats?.includes('avif') ? mset('avif') : undefined, width: m.width, height: m.height, sizes: mobileSizes } : undefined,
    src: `${p.base}-${p.widths[Math.min(1, p.widths.length - 1)]}.webp`,
    srcset: set('webp'),
    avifSrcset: p.formats?.includes('avif') ? set('avif') : undefined,
    alt: L(locale, p, 'alt'),
    width: p.width,
    height: p.height,
    // scripts/lqip.mjs previews every -800 file (the smallest approved width, 480, has none)
    lqip: lqip(`${p.base}-${p.widths.includes(800) ? 800 : p.widths[0]}.webp`),
  };
}

/** <link rel="preload"> attributes for a page's LCP photo (approved 30 Oct 2026): the AVIF set the <picture> picks
 *  first (browsers without AVIF skip a typed preload), else the WebP set (webpOnly: the GallerySlider shows WebP). */
export function photoPreload(p: SitePhoto, sizes: string, { webpOnly = false } = {}) {
  const avif = !webpOnly && p.formats?.includes('avif');
  const ext = avif ? 'avif' : 'webp';
  return {
    rel: 'preload',
    as: 'image',
    type: `image/${ext}`,
    imagesrcset: p.widths.map((w) => `${p.base}-${w}.${ext} ${w}w`).join(', '),
    imagesizes: sizes,
    fetchpriority: 'high',
  } as const;
}

/** Tiny blurred preview for an approved photo (item 13) — generated by scripts/lqip.mjs, keyed by public path. */
export function lqip(src: string): string | undefined {
  const v = (lqipJson as Record<string, string>)[src] ?? media.lqip?.[src];
  return typeof v === 'string' ? v : undefined;
}

/** Count-up figures (item 6) — every value from content/. Unit counts only while every branch has show_units. */
export interface StatItem {
  value: number;
  label: string;
  suffix?: string;
}
const unitsVisible = (branchesJson.branches as { show_units?: boolean }[]).every((b) => b.show_units);
export function siteStats(locale: Locale): StatItem[] {
  const s = ui(locale).stats;
  const items: StatItem[] = [{ value: rooms.length, label: s.room_types }];
  if (unitsVisible) items.push({ value: branches.reduce((n, b) => n + Number((b as { units?: number }).units ?? 0), 0), label: s.units });
  items.push({ value: 24, label: s.hours });
  const hall = (hallsJson.halls as { capacity: number }[])[0];
  if (hall) items.push({ value: hall.capacity, label: s.hall });
  if (!unitsVisible) items.push({ value: taif.places.length, label: s.places });
  return items;
}
export function branchStats(locale: Locale, branch: Branch): StatItem[] {
  const s = ui(locale).stats;
  const items: StatItem[] = [{ value: roomsFor(branch.slug).length, label: s.room_types_branch }];
  if (unitsVisible) items.push({ value: Number((branch as { units?: number }).units ?? 0), label: s.units_branch });
  items.push({ value: 24, label: s.hours });
  const hall = (hallsJson.halls as { branch: string; capacity: number }[]).find((h) => h.branch === branch.slug);
  if (hall) items.push({ value: hall.capacity, label: s.hall });
  const drive = Object.entries((branch as unknown as { drive_times_min?: Record<string, number | string> }).drive_times_min ?? {}).find(([, v]) => typeof v === 'number');
  if (drive && items.length < 4) {
    const n = drive[1] as number;
    const place = (ui(locale).drive_times as Record<string, string>)[drive[0]] ?? drive[0];
    items.push({ value: n, label: fill(n >= 3 && n <= 10 ? s.drive_few : s.drive_many, { place }) });
  }
  return items;
}

export function partnersPath(locale: Locale, sub = ''): string {
  return localePath(locale, sub ? `/partners/${sub}/` : '/partners/');
}

/* ---------- Dining venues (dashboard «المطاعم والمقاهي», 2 Nov 2026) ---------- */

export interface VenueDay {
  open: string;
  close: string;
}
export type VenueHours = { mode: '24h' } | { mode: 'weekly'; days: Record<string, VenueDay | null> } | null;
/** One published venue (public.dining_site_manifest → content/media.generated.json → venues). */
export interface Venue {
  id: string;
  slug: string;
  branch: string;
  kind: 'restaurant' | 'cafe' | 'restaurant_cafe';
  name_ar: string;
  name_en: string;
  location: 'lobby' | 'rooftop' | 'other';
  location_note_ar: string;
  location_note_en: string;
  /** the SVG logo written by media-build (/images/media/dining-<slug>-logo-<hash>.svg) */
  logo?: string;
  hours: VenueHours;
  audience: 'public' | 'guests' | null;
  phone: string | null;
  whatsapp: string | null;
  extension: string | null;
  menu: 'none' | 'internal' | 'custom';
  menu_url: string | null;
  description_ar: string;
  description_en: string;
  status: 'active' | 'coming_soon';
  sort: number;
}
/** active and coming-soon venues in site order (branch, then the dashboard's order); hidden ones never reach the build */
export const venues: Venue[] = (media.venues ?? []).filter((v) => (v.status === 'active' || v.status === 'coming_soon') && branchVisible(v.branch));
/** /dining/ and the venue pages exist only once at least one venue is active (Ahmed, 1 Nov 2026) and the section is shown
 *  («المحتوى والظهور», 3 Nov 2026 — hidden: no dining page, each branch page keeps its café card) */
export const diningLive: boolean = sectionVisible('dining') && venues.some((v) => v.status === 'active');
/** the pages built: every active venue, and the coming-soon teasers once /dining/ exists */
export const venuePages: Venue[] = diningLive ? venues : [];
export const activeVenuesFor = (branchSlug: string): Venue[] => (diningLive ? venues.filter((v) => v.status === 'active' && v.branch === branchSlug) : []);
export const venuePath = (locale: Locale, v: Venue): string => localePath(locale, `/dining/${v.slug}/`);
export const venueName = (locale: Locale, v: Venue): string => (locale === 'en' && v.name_en ? v.name_en : v.name_ar);
export function venuePhotos(v: Venue): SitePhoto[] {
  return (media.dining?.[v.slug]?.photos ?? []) as SitePhoto[];
}
export const venueOg = (v: Venue): string | undefined => media.dining?.[v.slug]?.og_image;
/** the venue's kind, its place in the hotel and who may come in, as display facts */
export function venueFacts(locale: Locale, v: Venue): string[] {
  const d = ui(locale).dining as unknown as { kinds: Record<string, string>; locations: Record<string, string>; audience: Record<string, string> };
  const where = v.location === 'other' ? (locale === 'ar' ? v.location_note_ar : v.location_note_en) : d.locations[v.location];
  return [d.kinds[v.kind], where, v.audience ? d.audience[v.audience] : ''].filter(Boolean);
}
// the week starts on Sunday, as in the date picker (Ahmed, 2 Nov 2026)
const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
/** opening hours as display lines: «على مدار الساعة», or consecutive days with the same times grouped
 *  («الأحد – الخميس: 07:00 – 23:00», «الجمعة: مغلق») */
export function venueHoursLines(locale: Locale, v: Venue): { days: string; time: string }[] {
  const d = ui(locale).dining as unknown as { hours_24h: string; closed: string; days: Record<string, string> };
  if (!v.hours) return [];
  if (v.hours.mode === '24h') return [{ days: '', time: d.hours_24h }];
  const days = v.hours.days;
  const sig = (k: string) => (days[k] ? `${days[k]!.open}–${days[k]!.close}` : 'x');
  const out: { days: string; time: string }[] = [];
  let i = 0;
  while (i < DAY_KEYS.length) {
    let j = i;
    while (j + 1 < DAY_KEYS.length && sig(DAY_KEYS[j + 1]) === sig(DAY_KEYS[i])) j++;
    const first = d.days[DAY_KEYS[i]];
    const label = i === j ? first : `${first} – ${d.days[DAY_KEYS[j]]}`;
    const day = days[DAY_KEYS[i]];
    out.push({ days: label, time: day ? `${day.open} – ${day.close}` : d.closed });
    i = j + 1;
  }
  return out;
}
/** schema.org openingHoursSpecification of a venue */
export function venueOpening(v: Venue): Record<string, unknown>[] {
  const NAMES: Record<string, string> = { sat: 'Saturday', sun: 'Sunday', mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday' };
  if (!v.hours) return [];
  if (v.hours.mode === '24h') return [{ '@type': 'OpeningHoursSpecification', dayOfWeek: Object.values(NAMES), opens: '00:00', closes: '23:59' }];
  const days = v.hours.days;
  return DAY_KEYS.filter((k) => days[k]).map((k) => ({ '@type': 'OpeningHoursSpecification', dayOfWeek: NAMES[k], opens: days[k]!.open, closes: days[k]!.close === '24:00' ? '23:59' : days[k]!.close }));
}
/** title / description of a venue page from seo.json → venue_templates (the venue's own description, cut at a word) */
export function venueSeo(locale: Locale, v: Venue): PageSeo {
  const t = (seo as unknown as { venue_templates: Record<string, string | number> }).venue_templates;
  const maxT = Number(t.max_title_chars ?? 60);
  const maxD = Number(t.max_description_chars ?? 155);
  const name = venueName(locale, v);
  const branch = branchShort(locale, v.branch);
  let title = fill(String(t[`title_${locale}`]), { name, branch });
  if (title.length > maxT) title = `${name} | ${siteName(locale)}`;
  if (title.length > maxT) title = name.slice(0, maxT);
  let description = v.status === 'coming_soon'
    ? fill(String(t[`teaser_description_${locale}`]), { name, branch })
    : (locale === 'ar' ? v.description_ar : v.description_en).replace(/\s+/g, ' ').trim();
  if (description.length > maxD) {
    const cut = description.slice(0, maxD - 1);
    description = `${cut.slice(0, Math.max(cut.lastIndexOf(' '), maxD - 30)).replace(/[،,.;:—–-]+$/, '')}…`;
  }
  return { title, description, noindex: false };
}

/* ---------- The hall (halls.json; its page /airport-road/hall/ since 2 Nov 2026) ---------- */

export type Hall = (typeof hallsJson.halls)[number];
/** the hall pages the site shows (the section and its branch visible — 3 Nov 2026) */
export const halls: Hall[] = (hallsJson.halls as Hall[]).filter((h) => sectionVisible('hall') && branchVisible(h.branch));
export const hallFor = (branchSlug: string): Hall | undefined => halls.find((h) => h.branch === branchSlug);
export const hallPath = (locale: Locale, h: Hall): string => localePath(locale, `/${h.branch}/hall/`);
export function hallPhotos(h: Hall): SitePhoto[] {
  return (media.halls?.[h.slug]?.photos ?? []) as SitePhoto[];
}
export const hallOg = (h: Hall): string | undefined => media.halls?.[h.slug]?.og_image;
