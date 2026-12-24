/**
 * Guest Hub «مركز الضيوف» — the fixed guest messages (session H5, 14 Nov 2026; docs/guest-hub/copy.md, spec §2.1).
 * Every fixed message is the text of copy.md, read through text.generated.json (scripts/hub-text-build.mjs) and filled
 * by code — the model never writes one. hub-copy-check proves the generated file equals copy.md, the singular address,
 * no automated wording, and every button title ≤ 20 characters and never an opt-out word.
 * Pure TypeScript with erasable syntax only (hub-agent under Deno; the checks under Node).
 */
import text from './text.generated.json' with { type: 'json' };
import { EXTRA_LANGS, isExtra, MSID, type Lang } from './lang.ts';

export type { BaseLang, ExtraLang, Lang } from './lang.ts';
// deno-lint-ignore no-explicit-any
const C = (text as any).copy as Record<string, { ar: string; en: string; extra?: { ar: string[]; en: string[] }; buttons?: { ar: string[]; en: string[] } }>;
// 24 Dec 2026 (Ahmed): the Malay and Indonesian lines of copy-ms-id.md beside the Arabic and English ones — COPY[key][L], its
// `extra` and `buttons`; a line without a translation keeps the English (hub-msid-check fails on a missing one). Reached only
// for a guest whose language is ms / id (the switch hub_extra_languages)
for (const [k, v] of Object.entries(C)) {
  // deno-lint-ignore no-explicit-any
  const m = v as any;
  for (const l of EXTRA_LANGS) {
    if (Array.isArray(m.en)) m[l] = m.en.map((x: string, i: number) => MSID.copy[`${k}.${i}`]?.[l] ?? x);
    else m[l] = MSID.copy[k]?.[l] ?? m.en;
    for (const s of ['extra', 'buttons']) if (m[s]) m[s][l] = m[s].en.map((x: string, i: number) => MSID.copy[`${k}.${s}.${i}`]?.[l] ?? x);
  }
}
// deno-lint-ignore no-explicit-any
export const COPY: any = C;

/** the keys of the fixed notices and replies */
export type NoticeKey =
  | 'handoff' | 'no_source' | 'complaint' | 'change_cancel' | 'multi_room' | 'early_extension' | 'media' | 'hall_group_ack' | 'out_of_scope'
  | 'third_language' | 'package_handed' | 'package_same_day' | 'meals_visitor';

/** {name} → its value; a placeholder left unfilled is a bug, never sent */
export function fill(tpl: string, vars: Record<string, string | number> = {}): string {
  const out = tpl.replace(/\{([a-z_]+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
  const left = /\{[a-z_]+\}/.exec(out);
  if (left) throw new Error(`hub copy: ${left[0]} is not filled`);
  return out;
}

/** one fixed message of copy.md in the guest's language; on «السوشيال» (`brand`) its social twin when copy.md §4.7 has one
 *  (S3, 26 Nov 2026: the social team, never reception; a booking request's confirmation by WhatsApp) */
export function fixed(key: string, L: Lang, vars: Record<string, string | number> = {}, brand = false): string {
  const m = (brand && C[`${key}_social`]) || C[key];
  if (!m) throw new Error(`hub copy: unknown message ${key}`);
  // deno-lint-ignore no-explicit-any
  return fill(L === 'ar' ? m.ar : L === 'en' ? m.en : (m as any)[L], vars);
}

/** the third-language reply: both lines, Arabic first (copy.md §5); `extra`: «اللغات الإضافية» is on — the line names the four languages
 *  (Ahmed, 24 Dec 2026) */
export const thirdLanguage = (extra = false) => (extra ? `${C.third_language_extra.ar}\n${C.third_language_extra.en}` : `${C.third_language.ar}\n${C.third_language.en}`);

export interface Persona {
  tone?: number;
  emoji?: boolean;
  greeting_new_ar?: string;
  greeting_new_en?: string;
  greeting_returning_ar?: string;
  greeting_returning_en?: string;
}

/** the first line of an episode's first reply (copy.md §1): the unit's greeting; a returning guest by the name of a past
 *  booking only — never the WhatsApp profile name. The persona's greetings, else copy.md's. */
export function greeting(p: Persona | null | undefined, L: Lang, unitName: string, firstName: string | null): string {
  // the persona's own greetings are written in Arabic and English; ms / id take copy-ms-id.md's
  if (isExtra(L)) return firstName ? fixed('greeting_returning', L, { first_name: firstName }) : fixed('greeting_new', L, { unit_name: unitName });
  if (firstName) {
    const t = (L === 'en' ? p?.greeting_returning_en : p?.greeting_returning_ar) || (L === 'en' ? C.greeting_returning.en : C.greeting_returning.ar);
    return fill(t, { first_name: firstName, unit_name: unitName });
  }
  const t = (L === 'en' ? p?.greeting_new_en : p?.greeting_new_ar) || (L === 'en' ? C.greeting_new.en : C.greeting_new.ar);
  return fill(t, { unit_name: unitName });
}

/** the guest's salaam («السلام عليكم» and its variants — diacritics, tatweel, «سلام عليكم», «اسلام عليكم», «السلام عليك»)
 *  (copy.md §1.5, Ahmed 14 Nov 2026): the Arabic reply then opens with «وعليكم السلام» */
export function hasSalaam(text: string | null | undefined): boolean {
  const s = String(text ?? '').replace(/[\u064B-\u065F\u0670\u0640]/g, '').replace(/[ی]/g, 'ي').replace(/[ک]/g, 'ك');
  if (/(?:^|[^ء-ي])(?:ال|ا)?سلام\s*(?:عليكم|عليك|عليكما)(?![ء-ي])/.test(s)) return true;
  // «سلام» on its own (H6 pass 5 — Ahmed's test of 15 Nov 00:16: it got no «وعليكم السلام»)
  return /^\s*(?:ال)?سلام\s*[.!،,؟?]*\s*$/.test(s);
}

const looseKey = (t: string) => String(t ?? '').toLowerCase().replace(/[ً-ٰٟـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
  .replace(/[“”"«».,!?؟،]/g, '').replace(/\s+/g, ' ').trim();
/** the languages a typed button title is read in: Arabic and English, and the guest's ms / id while the switch is on */
export const titleLangs = (extra: Lang | null = null): Lang[] => (isExtra(extra) ? ['ar', 'en', extra] : ['ar', 'en']);
/** the guest typed one of our quick replies' titles (Ahmed, 15 Nov 2026: the same result as the button) — its id */
export function buttonForText(text: string, kind: 'branch' | 'dining' | 'brand', extra: Lang | null = null): string | null {
  const k = looseKey(text);
  if (!k) return null;
  for (const L of titleLangs(extra)) for (const b of quickReplies(kind, L)) if (looseKey(b.title) === k) return b.id;
  return null;
}

/** a model-written reply without the greeting lines the code adds itself («وعليكم السلام»، «مرحبًا بك في …», "Welcome to …") */
export function stripOpening(reply: string, L: Lang = 'ar'): string {
  let r = String(reply ?? '').trim();
  for (let i = 0; i < 2; i++) {
    r = r.replace(/^وعليكم\s+السلام(?:\s+ورحمة\s+الله(?:\s+وبركاته)?)?\s*[،,.!]?\s*/u, '')
      .replace(/^(?:مرحبًا|مرحبا|أهلًا|أهلا)\s+بك\s+في\s+[^.!\n]*[.!]?\s*/u, '')
      .replace(/^welcome to [^.!\n]*[.!]?\s*/i, '')
      .trim();
    if (isExtra(L)) r = r.replace(/^wa'?a?laikumu?s?salam[^.!,\n]*[.!,]?\s*/i, '').replace(/^selamat datang (?:ke|di) [^.!\n]*[.!]?\s*/i, '').trim();
  }
  return r;
}
/** the first line of an episode's first reply with a salaam: «وعليكم السلام، مرحبًا بك في {unit_name}.» */
export const salaamGreeting = (g: string, L: Lang = 'ar') => isExtra(L) ? `${fixed('salaam_line', L).replace(/\.$/, '')}, ${g.charAt(0).toLowerCase()}${g.slice(1)}`
  : `${C.salaam_line.ar.replace(/\.$/, '')}، ${g}`;

/** the ids of the hub's own buttons — routed by id before the opt-out matcher (spec §2.5 rule 12) */
export const QUICK_IDS = {
  branch: ['hubq:book', 'hubq:question', 'hubq:team'],
  dining: ['hubq:menu', 'hubq:offers', 'hubq:team'],
} as const;
export const DATES_IDS = ['hubd:yes', 'hubd:other'] as const;
/** 1 Dec 2026: the after-midnight question's two quick replies (copy.md §2.3) */
export const NIGHT_IDS = ['hubn:now', 'hubn:evening'] as const;
/** a title of the after-midnight question typed (either language) → its id */
export function nightButtonForText(text: string, extra: Lang | null = null): string | null {
  const k = looseKey(text);
  if (!k) return null;
  const b = C.dates_night.buttons as Record<Lang, string[]>;
  for (const L of titleLangs(extra)) for (let i = 0; i < 2; i++) if (looseKey(b[L][i]) === k) return NIGHT_IDS[i];
  return null;
}

/** the greeting's three quick replies (copy.md §1.4) */
export function quickReplies(kind: 'branch' | 'dining' | 'brand', L: Lang): { id: string; title: string }[] {
  // S1c (25 Nov 2026): «السوشيال» (kind brand) takes the branch's three — QUICK_IDS has no 'brand' (the Messenger greeting
  // of 21:41 crashed on it)
  kind = kind === 'dining' ? 'dining' : 'branch';
  const q = kind === 'dining' ? C.quick_dining : C.quick_branch;
  // deno-lint-ignore no-explicit-any
  const titles = (q as any)[L] as string[];
  return QUICK_IDS[kind].map((id, i) => ({ id, title: titles[i] }));
}

/** the booking-status answer (copy.md §5): the status words of the booking */
export function statusText(status: string, L: Lang): string {
  const e = C.booking_status.extra as Record<Lang, string[]>;
  const list = e[L];
  return status === 'confirmed' ? list[0] : status === 'request' ? list[1] : list[2];
}

/** every guest-facing fixed text (both languages), for the checks */
export function allFixedTexts(): { key: string; lang: Lang; text: string }[] {
  const out: { key: string; lang: Lang; text: string }[] = [];
  for (const [k, v] of Object.entries(C)) {
    if (k.startsWith('email_')) continue;
    if (typeof v.ar === 'string') out.push({ key: k, lang: 'ar', text: v.ar });
    if (typeof v.en === 'string') out.push({ key: k, lang: 'en', text: v.en });
    if (Array.isArray(v.ar)) (v.ar as unknown as string[]).forEach((t, i) => out.push({ key: `${k}.${i}`, lang: 'ar', text: t }));
    if (Array.isArray(v.en)) (v.en as unknown as string[]).forEach((t, i) => out.push({ key: `${k}.${i}`, lang: 'en', text: t }));
  }
  return out;
}

/** every button title the hub sends (quick replies, dates, results), for the checks */
export function allButtonTitles(): string[] {
  // deno-lint-ignore no-explicit-any
  const c = C as any;
  return [
    ...c.quick_branch.ar, ...c.quick_branch.en, ...c.quick_dining.ar, ...c.quick_dining.en,
    ...c.dates_confirm.buttons.ar, ...c.dates_confirm.buttons.en,
    ...c.result_nothing_instant.extra.ar, ...c.result_nothing_instant.extra.en,
    // H8 (16 Nov 2026): the room card's «احجز», «غرف أخرى», the summary's three
    c.btn_book.ar, c.btn_book.en, c.btn_more.ar, c.btn_more.en, c.btn_summary.ar, c.btn_summary.en, ...c.btn_summary.extra.ar, ...c.btn_summary.extra.en,
  ];
}
