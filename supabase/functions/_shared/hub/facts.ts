/**
 * Guest Hub — what code reads in a message that already states its facts (Ahmed, 29 Dec 2026 — DECISIONS.md 2026-12-29 «Guest Hub:
 * the repair session»):
 *   - siteRequest: our own website's booking request, handed over to WhatsApp by the booking form with one line per field
 *     (content/ui.json → form.whatsapp_message; the labels reach here through scripts/hub-text-build.mjs, so a changed label can never
 *     drift). Every field is read by its label — the English one lost its dates when a model read it as prose.
 *   - agesGiven: the children's ages («٧ و٤», «العمر 11 و6 سنوات») — ages are never dates.
 *   - exampleDates: the dates our questions show as an example, from today — a typed example goes past.
 * Pure: no I/O. scripts/hub-review29-check.mjs proves each piece.
 */
import text from './text.generated.json' with { type: 'json' };
import { confirmDateText, dayMonthText, normalize, wordsToDigits } from './dates.ts';
import { perNight } from './requests.ts';
import type { Lang } from './copy.ts';
import type { Understanding } from './understand.ts';

type Labels = Record<string, string>;
// deno-lint-ignore no-explicit-any
const SITE = (text as any).site_request as Record<string, { labels: Labels; any_room: string; no_meals: string }>;

export interface SiteRequest {
  branch: 'airport-road' | 'shafa-road' | null;
  room: string | null;
  check_in: string | null;
  check_out: string | null;
  adults: number | null;
  children: number | null;
  extra_beds: number | null;
  /** the meals' own words («بدون وجبات», a plan's name) and whether they are «without» */
  meals: string | null;
  no_meals: boolean;
  name: string | null;
  notes: string | null;
}
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const num = (s: string | undefined): number | null => (s && /^\d{1,2}$/.test(s.trim()) ? Number(s.trim()) : null);

/** the website's request, or null: at least the dates and two more of its labelled lines */
export function siteRequest(texts: string[]): SiteRequest | null {
  const lines = texts.join('\n').split('\n').map((l) => wordsToDigitsOnly(l).trim()).filter(Boolean);
  for (const s of Object.values(SITE ?? {})) {
    const got: Record<string, string> = {};
    for (const l of lines) for (const [k, label] of Object.entries(s.labels)) if (!(k in got) && l.startsWith(`${label}:`)) got[k] = l.slice(label.length + 1).trim();
    if (Object.keys(got).length < 3 || !('branch' in got)) continue;
    const b = got.branch;
    const same = (a: string, z: string) => a.trim().toLowerCase() === z.trim().toLowerCase();
    return {
      branch: /الشفا|shafa/i.test(b) ? 'shafa-road' : /المطار|airport/i.test(b) ? 'airport-road' : null,
      room: got.room ? (same(got.room, s.any_room) ? 'any' : got.room) : null,
      check_in: ISO.test(got.check_in ?? '') ? got.check_in : null,
      check_out: ISO.test(got.check_out ?? '') ? got.check_out : null,
      adults: num(got.adults), children: num(got.children), extra_beds: num(got.extra_beds),
      meals: got.breakfast ?? null, no_meals: !!got.breakfast && same(got.breakfast, s.no_meals),
      name: got.name || null, notes: got.notes || null,
    };
  }
  return null;
}
/** Arabic-Indic digits only (a name or a note keeps its words) */
const wordsToDigitsOnly = (s: string): string => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));

/** the request's fields over the model's reading: every one is as the form wrote it */
export function applySiteRequest(u: Understanding, r: SiteRequest, rooms: { key: string; branch: string; name_ar: string; name_en: string }[]): Understanding {
  const n = (s: string) => normalize(s).replace(/\s+/g, ' ').trim().toLowerCase();
  const row = r.room && r.room !== 'any' ? rooms.find((x) => (!r.branch || x.branch === r.branch) && (n(x.name_ar) === n(r.room!) || n(x.name_en) === n(r.room!))) : null;
  return {
    ...u, kind: 'booking', intents: ['stay_booking'], topics: ['booking_new'], complaint: false, sensitive: null, frustrated: false,
    branch: r.branch ?? u.branch, room_type: r.room === 'any' ? 'any' : row?.key ?? u.room_type,
    ...(r.check_in ? { arrival_text: r.check_in, departure_text: r.check_out, dates_text: null, nights: null } : {}),
    adults: r.adults ?? u.adults, children: r.children ?? u.children, child_ages: null, extra_beds: r.extra_beds ?? u.extra_beds, rooms_count: null,
    breakfast: r.meals ? (r.no_meals ? 'without' : 'with') : u.breakfast, guest_name: r.name ?? u.guest_name,
  } as Understanding;
}

// ── the children's ages ──
const AGE_WORD = /(?:^|\s)(?:ال)?(?:عمر\S*|اعمار\S*|سنه|سنين|سنوات|سنتين|شهور|اشهر)(?=\s|$)|\b(?:years?|yrs?|y\/?o|ages?|aged|months? old|tahun|umur|usia)\b/i;
const DATE_WORD = /(?:^|\s)(?:يوم|ليله|ليالي|ليال|شهر|تاريخ|من|الي|حتي|وصول\S*|مغادر\S*|دخول|خروج|بكره|بكرا|اليوم|الليله|الاحد|الاثنين|الثلاثاء|الاربعاء|الخميس|الجمعه|السبت|يناير|فبراير|مارس|ابريل|مايو|يونيو|يوليو|اغسطس|سبتمبر|اكتوبر|نوفمبر|ديسمبر|رجب|شعبان|رمضان|شوال|محرم|صفر)(?=\s|$)|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*\b|\b(?:check|arriv\w*|leav\w*|nights?|from|until|tonight|tomorrow)\b|\d{4}/i;
const COUNTED = /\d{1,2}\s*(?:بالغ\S*|كبار|كبير|اشخاص|شخص|افراد|انفار|نفر|ضيوف|ضيف|اطفال|طفل|عيال|اولاد|بنات|غرف|غرفه|adults?|child(?:ren)?|kids?|guests?|persons?|people|rooms?|dewasa|anak|kanak-kanak)|(?:بالغين|البالغين|اطفال|الاطفال|عدد\s+\S+|adults?|children|kids)\s*[:=]?\s*\d{1,2}(?=\s|$)/gi;
/** the ages a message gives: its numbers up to 17 beside an age word, or alone while we wait for them. Null = the message is
 *  not about ages (or it also holds a date) */
export function agesGiven(texts: string[], awaiting: boolean): number[] | null {
  const t = wordsToDigits(normalize(texts.join(' '))).replace(/[-–،,.:/&+()]/g, ' ').replace(/(^|\s)و\s*(?=\d)/g, ' ').replace(/\s+/g, ' ').trim()
    // twins are two children of one age
    .replace(/(?:^|\s)(?:و)?(?:ال)?(?:توام|توءم|توامين|تواءم|twins?)\s*(?:(?:عمرهم|عمرهما|اعمارهم|aged?|of)\s*)?(\d{1,2})(?!\d)/gi, ' $1 $1');
  if (!t || DATE_WORD.test(t)) return null;
  const said = AGE_WORD.test(t);
  if (!said && !(awaiting && /^[\d\s]+$/.test(t))) return null;
  const nums = (t.replace(COUNTED, ' ').match(/(?<!\d)\d{1,2}(?!\d)/g) ?? []).map(Number);
  return nums.length && nums.every((n) => n <= 17) ? nums : null;
}
/** the ages in the understanding — the numbers taken out of its dates; kept as the ages only when there is one per child */
export function applyAges(u: Understanding, ages: number[] | null, children: number): Understanding {
  if (!ages) return u;
  const kids = Number(u.children ?? 0) || children;
  // the model counted them right («٧ سنوات وتوأم ٤ سنوات» = 7, 4, 4): its ages stand
  if (kids > 0 && ages.length !== kids && Array.isArray(u.child_ages) && u.child_ages.length === kids) ages = u.child_ages as number[];
  return { ...u, dates_text: null, arrival_text: null, departure_text: null, check_in: null, check_out: null, dates_read: null, ...(kids > 0 && ages.length === kids ? { child_ages: ages } : { child_ages: null }) } as Understanding;
}

// ── «كم الليلة؟» ──
/** «كم الليلة؟», «بكم الليلة عندكم؟» ask the price of a night, never tonight's (14034682) — the tonight a model read from those words
 *  is taken out; «كم الغرفة الليلة؟» and «الليلة» alone stay tonight */
export function nightlyPrice(u: Understanding, texts: string[]): Understanding {
  const said = [u.dates_text, u.arrival_text].filter(Boolean).map((x) => normalize(x));
  // 2 Jan 2027 (Ahmed): «كم سعره ف الليله», «لليلة», "per night" — the price of a night, no stay tonight and no length of a stay
  if (perNight(texts) && !u.departure_text && said.every((x) => /^(?:(?:في|ف|ب|كل|ل)\s*)?(?:ال|ل)?ليله(?:\s+(?:ال)?واحده)?$|^(?:per|a|each|every)?\s*night(?:ly)?$|^tonight$/.test(x))) {
    return { ...u, dates_text: null, arrival_text: null, check_in: null, check_out: null, dates_read: null, nights: Number(u.nights ?? 0) > 1 ? u.nights : null } as Understanding;
  }
  if (!said.length || u.departure_text || u.nights || !said.every((x) => /^(?:ال)?ليله$/.test(x))) return u;
  const per = texts.some((x) => /(?:^|\s)و?(?:كم|بكم|بكام|بقديش|سعر|اسعار|كم سعر)\s+(?:ال)?ليله(?=\s|$)(?!\s*(?:هذي|هذه|هاذي|دي|ذي))/.test(normalize(x)));
  return per ? { ...u, dates_text: null, arrival_text: null, check_in: null, check_out: null, dates_read: null } as Understanding : u;
}

// ── the example of a date question ──
const add = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** the coming Thursday (never today) and the Sunday after it, as the questions of copy.md §2.3 and §4.12 show them */
export function exampleDates(today: string, L: Lang): { example: string; example_from: string; example_to: string } {
  const wd = new Date(`${today}T00:00:00Z`).getUTCDay();
  const thu = add(today, ((4 - wd + 7) % 7) || 7);
  return { example: confirmDateText(thu, L, today), example_from: dayMonthText(thu, L), example_to: dayMonthText(add(thu, 3), L) };
}
