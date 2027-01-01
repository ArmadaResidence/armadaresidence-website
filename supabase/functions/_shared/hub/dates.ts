/**
 * Guest Hub — the dates of a stay, resolved by CODE (H9 fix 3, Ahmed 17 Nov 2026; spec §2.2.1). The understanding returns
 * the guest's date words as written (arrival_text, departure_text, dates_text) and a stated number of nights; this module
 * turns them into ISO dates against TODAY in Asia/Riyadh — the model never computes a date (on 17 Nov 2026 it read
 * «الخميس اللي جاي» as 26 Nov). Pure: no clock (today is an argument), no I/O.
 *
 * Read: «اليوم» / «الليلة», «بكرة», «بعد بكرة», «بعد N أيام»; a weekday with or without «الجاي» / «اللي جاي» / «القادم» /
 * «هذا» (the coming one; today's weekday → next week's); «الأسبوع الجاي» (+ a weekday → that day of next week; alone → a
 * question); «الويكند» (Thursday → Saturday, confirmed); «ليلة الجمعة» (the night before Friday: check-in Thursday);
 * «أول الشهر الجاي»; a day with a Gregorian month name or number («19 نوفمبر», «19/11», «يوم 19 شهر 12»), spoken numbers
 * («تسعتاشر», «الخامس عشر»), Arabic-Indic or Western digits; a bare day («يوم تسعتاشر») — this month, or next month when
 * it has passed (confirmed); a Hijri date (Umm al-Qura, with or without the year — Intl islamic-umalqura); nights («ليلة
 * واحدة», «ليلتين», «3 ليالي», "2 nights").
 *
 * 30 Nov 2026 (Ahmed — a guest wrote «من الاثنين إلى الأربعاء» at 05:00 on Monday 30 Nov and was read as 7–9 Dec): a weekday
 * equal to today's weekday is TODAY; only «الجاي» / «القادم» / «اللي جاي» / "next" moves it a week ahead; any other weekday is
 * its next occurrence. «الليلة» / "tonight" / «الحين» / «الآن» / "now" between 00:00 and 06:00 Riyadh is asked (why 'night'),
 * never guessed. Dates read from relative words (today, tomorrow, a weekday, the weekend, «بعد N أيام») are confirmed with
 * the guest before a booking or a request (why 'relative', copy.md §2.1) — `relative` on the read.
 *
 * 26 Dec 2026 (Ahmed — the conversations of that day): a backslash between the day and the month reads as a slash («14\1»);
 * «12/28» — a second number that is no month — is the 28th of December (confirmed), never 12 → 28 of a month; a weekday
 * written alone («Thursday evening to Friday evening») is read against the date the guest already gave, and falls back to
 * its next occurrence only when no date was given (`noted`).
 *
 * 29 Dec 2026 (Ahmed — the conversations of 26–29 Dec): "31.12" is the 31st of December (a dot between a day and a month reads
 * as a slash); a month as a length of stay («شهر», «لمدة شهر», "a month"); a day and a month on both sides is never a bare day
 * («1-4-2027 … 1-5-2027» is a stay of 30 nights); a three-digit year («3/1/027»); misspelled month names next to a day («5
 * janvery»); «اليله» = tonight, «الربوع» = Wednesday; «نص الأسبوع» → the coming Tuesday, confirmed; «الأسبوع الجاي نفس اليوم» →
 * today + 7; two numbers joined by «و» are a range of days only when one of them cannot be a child's age; «سعر اليوم» is the
 * price of a night, never today. A stay longer than LONG_STAY_NIGHTS is confirmed with the guest before any price.
 *
 * 1 Jan 2027 (Ahmed — «من يوم الاحد 10-01-2027 الى يوم الثلاثاء 12-01-2027» read as 3 → 5 January): a date written with its day and its
 * month always wins over a weekday in the same message — «today's weekday is today», «its next occurrence» and a weekday read against a
 * date given earlier hold only for a weekday with no written date. When the two disagree the guest is asked ONCE, both dates offered
 * (why 'weekday_mismatch', the written one first); the same words again after that question mean the written date.
 *
 * Never a silent guess: a past date, a departure on or before the arrival, a weekday that does not match the day given,
 * «الأسبوع الجاي» alone, the weekend or a bare day that has passed → a status other than 'exact' and the candidate(s), and
 * the engine asks ONE short question showing them (copy.md §2).
 */
import { extraDate, isExtra, type Lang } from './lang.ts';

export type DateStatus = 'none' | 'exact' | 'confirm' | 'ambiguous' | 'past' | 'order';
export interface StayRead {
  status: DateStatus;
  check_in: string | null;
  check_out: string | null;
  nights: number | null;
  /** confirm / ambiguous: the dates to show (ISO); past: the past date */
  candidates: string[];
  /** why a question is asked: weekend · week · day_passed · weekday_mismatch · month_start · hijri_unclear · arrival_only … */
  why: string | null;
  /** the guest gave a Hijri date (the reply shows both calendars anyway) */
  hijri: boolean;
  /** 30 Nov 2026: the dates came from relative words (today, tomorrow, a weekday, the weekend…) — confirmed before booking */
  relative?: boolean;
  /** 1 Jan 2027: a written date and a weekday that disagree — the two stays to choose from, the written one first */
  pairs?: { check_in: string; check_out: string | null }[];
}

const DAY_MS = 86400000;
export const addDaysIso = (iso: string, n: number): string => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const weekdayOf = (iso: string): number => new Date(`${iso}T00:00:00Z`).getUTCDay();
const isoOf = (y: number, m: number, d: number): string | null => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null;
};
/** 29 Dec 2026 (Ahmed): a stay longer than this is confirmed with the guest before any price */
export const LONG_STAY_NIGHTS = 14;
export const nightsOf = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);

/** the letters unified (hamza forms, alef maqsura, taa marbuta, diacritics, tatweel), digits Western, lower case */
export function normalize(s: string | null | undefined): string {
  return String(s ?? '')
    .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x06f0))
    // the review of 7 Dec 2026 (0cbc6398 — «10ديسمبر 12ديسمبر2026»): a number glued to an Arabic word is read apart
    .replace(/(\d)([\u0621-\u064A])/g, '$1 $2').replace(/([\u0621-\u064A])(\d)/g, '$1 $2')
    .replace(/[ً-ٰٟـ]/g, '')
    // 29 Dec 2026: a letter held down («يناييير», «كمممم») is one letter
    .replace(/([\u0621-\u064A])\1{2,}/g, '$1')
    // 26 Dec 2026: «14\1», «١٤\١» — the backslash of a phone keyboard is a slash
    .replace(/\\/g, '/')
    // 29 Dec 2026 (adf7a21d): «31.12», «5.1.2027» — a day and a month joined by a dot
    .replace(/(?<![\d./-])(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4}))?(?![\d/-]|\.\d)/g, (all, d, mo, y) => (Number(d) >= 1 && Number(d) <= 31 && Number(mo) >= 1 && Number(mo) <= 12 ? `${d}/${mo}${y ? `/${y}` : ''}` : all))
    // 1 Jan 2027: «10 01 2027» — a day, a month and a year with spaces between them
    .replace(/(?<![\d./-])(\d{1,2}) (\d{1,2}) (20\d\d)(?![\d/-])/g, (all, d, mo, y) => (Number(d) >= 1 && Number(d) <= 31 && Number(mo) >= 1 && Number(mo) <= 12 ? `${d}/${mo}/${y}` : all))
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .toLowerCase()
    .replace(/[،,.!؟?؛;:"“”«»()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// ── numbers said in words (Gulf, Egyptian and MSA forms), 1–31 ──
const UNITS: [string, number][] = [
  ['واحد|وحده|احد|الاول|اول|الحادي|حادي', 1], ['اتنين|اثنين|ثنين|اثنان|الثاني|ثاني', 2], ['تلاته|تلاث|تلات|ثلاثه|ثلاث|الثالث|ثالث', 3],
  ['اربعه|اربع|الرابع|رابع', 4], ['خمسه|خمس|الخامس|خامس', 5], ['سته|ست|السادس|سادس', 6], ['سبعه|سبع|السابع|سابع', 7],
  ['تمانيه|تمنيه|ثمانيه|ثماني|تمن|ثمان|الثامن|ثامن', 8], ['تسعه|تسع|التاسع|تاسع', 9],
];
const TEENS: [string, number][] = [
  ['حداشر|احداشر|احدعش|حدعش|احدعشر|احد عشر|الحادي عشر|حادي عشر', 11], ['اطناشر|اتناشر|اثنعش|ثنعش|اثنا عشر|اثني عشر|اتنين عشر|الثاني عشر|ثاني عشر', 12],
  ['تلتاشر|تلاتاشر|ثلطعش|ثلاثطعش|ثلاثه عشر|ثلاث عشر|ثلاث عشره|الثالث عشر', 13], ['اربعتاشر|اربعطعش|اربعه عشر|اربع عشره|اربع عشر|الرابع عشر', 14],
  ['خمستاشر|خمسطعش|خمسه عشر|خمس عشره|خمس عشر|الخامس عشر', 15], ['ستاشر|سطعش|ستطعش|سته عشر|ست عشره|ست عشر|السادس عشر', 16],
  ['سبعتاشر|سبعطعش|سبعه عشر|سبع عشره|سبع عشر|السابع عشر', 17], ['تمنتاشر|تمانتاشر|ثمنطعش|ثمانطعش|ثمانيه عشر|ثماني عشره|ثمان عشر|الثامن عشر', 18],
  ['تسعتاشر|تسعطعش|تسعه عشر|تسع عشره|تسع عشر|التاسع عشر', 19],
];
const TENS: [string, number][] = [['عشرين|عشرون|العشرين|العشرون', 20], ['تلاتين|ثلاثين|ثلاثون|الثلاثين|الثلاثون', 30], ['عشره|عشر|العاشر|عاشر', 10]];
const EN_NUM: [string, number][] = [
  ['first|1st', 1], ['second|2nd', 2], ['third|3rd', 3], ['fourth', 4], ['fifth', 5], ['sixth', 6], ['seventh', 7], ['eighth', 8], ['ninth', 9], ['tenth', 10],
  ['eleventh', 11], ['twelfth', 12], ['thirteenth', 13], ['fourteenth', 14], ['fifteenth', 15], ['sixteenth', 16], ['seventeenth', 17], ['eighteenth', 18],
  ['nineteenth', 19], ['twentieth', 20], ['thirtieth', 30],
];
const B = '(?<![\\p{L}\\d])';
const E = '(?![\\p{L}\\d])';
const P = '(?:و|ب|ل|ف)?';
const rx = (s: string, f = 'gu') => new RegExp(s, f);

/** spoken numbers → digits (the compounds first: «واحد وعشرين» = 21) */
export function wordsToDigits(s: string): string {
  // H11 (5aac4c87, 19 Nov 2026 — «يوم واحد» read as the 1st of next month): «يوم واحد» / «يوم وحده» is a length of stay,
  // never a day of the month — unless a month follows («يوم واحد ديسمبر»)
  // 29 Dec 2026 (1196e390, c23e9ecc): tonight and today as guests write them; «واحد شعبان», «خمسة يناير» — a spoken unit
  // right before a month's name is the day
  s = s.replace(/(?<![\p{L}])(?:اليله|اليلة|الليليه|هالليله|الليلادي|الليلاده)(?![\p{L}])/gu, 'الليله').replace(/(?<![\p{L}])(?:النهارده|النهاردا|انهارده|النهردا)(?![\p{L}])/gu, 'اليوم');
  s = fixMonths(s);
  for (const [u, uv] of UNITS) s = s.replace(rx(`${B}(?:${u})\\s+(?=(?:من\\s+)?(?:${MONTH_WORDS})${E})`), `${uv} `);
  let out = s.replace(/(?<![\p{L}])(?:يوم|ليله) (?:واحد|وحده|واحده)(?![\p{L}])(?!\s*(?:من\s*)?(?:شهر|ال?(?:يناير|فبراير|مارس|ابريل|مايو|يونيو|يوليو|اغسطس|سبتمبر|اكتوبر|نوفمبر|ديسمبر)))/gu, 'ليله واحده');
  for (const [tens, tv] of TENS.slice(0, 2)) {
    for (const [u, uv] of UNITS) out = out.replace(rx(`${B}(${u})\\s*و\\s*(${tens})${E}`), String(uv + tv));
  }
  for (const [w, v] of TEENS) out = out.replace(rx(`${B}${P}(?:${w})${E}`), ` ${v} `);
  for (const [w, v] of TENS) out = out.replace(rx(`${B}${P}(?:${w})${E}`), ` ${v} `);
  // units only where a day is expected (after «يوم» / «تاريخ» / «ال» or before a month) — «واحد» alone is a count
  for (const [w, v] of UNITS) out = out.replace(rx(`(يوم|تاريخ|بتاريخ)\\s+(?:${w})${E}`), `$1 ${v}`);
  for (const [w, v] of EN_NUM) out = out.replace(rx(`\\b(?:${w})\\b`, 'gi'), String(v));
  out = out.replace(/\b(\d{1,2})(?:st|nd|rd|th)\b/g, '$1');
  return out.replace(/\s+/g, ' ').trim();
}

// ── names ──
const WEEKDAYS: [string, number][] = [
  ['الاحد|sunday|sun', 0], ['الاثنين|الاتنين|الثنين|monday|mon', 1], ['الثلاثاء|الثلاثا|التلات|التلاتاء|ثلاثاء|tuesday|tue|tues', 2],
  ['الاربعاء|الاربعا|الاربع|اربعاء|الربوع|الاربوع|ربوع|wednesday|wed', 3], ['الخميس|خميس|thursday|thu|thurs', 4], ['الجمعه|جمعه|friday|fri', 5], ['السبت|سبت|saturday|sat', 6],
];
const G_MONTHS: [string, number][] = [
  ['يناير|جانفي|كانون الثاني|january|jan', 1], ['فبراير|فيفري|شباط|february|feb', 2], ['مارس|اذار|march|mar', 3], ['ابريل|افريل|نيسان|april|apr', 4],
  ['مايو|ايار|may', 5], ['يونيو|يونيه|جوان|حزيران|june|jun', 6], ['يوليو|يوليه|جويليه|تموز|july|jul', 7], ['اغسطس|اوت|august|aug', 8],
  ['سبتمبر|ايلول|september|sept|sep', 9], ['اكتوبر|تشرين الاول|october|oct', 10], ['نوفمبر|نوفنمبر|نوفنبر|نوفمير|نوفبر|نوفيمبر|نوفمبير|تشرين الثاني|november|nov', 11], ['ديسمبر|ديسمير|ديسنبر|دسمبر|ديسيمبر|كانون الاول|december|dec', 12],
];
const H_MONTHS: [string, number][] = [
  ['محرم', 1], ['صفر', 2], ['ربيع الاول|ربيع اول|ربيع 1', 3], ['ربيع الاخر|ربيع الثاني|ربيع ثاني|ربيع اخر|ربيع 2', 4],
  ['جمادي الاولي|جمادي الاول|جماد الاول|جمادي اول|جماد اول|جمادي 1', 5], ['جمادي الاخره|جمادي الاخر|جمادي الثانيه|جمادي الثاني|جماد الثاني|جماد الاخر|جمادي ثاني|جمادي 2', 6],
  ['رجب', 7], ['شعبان', 8], ['رمضان', 9], ['شوال', 10], ['ذو القعده|ذي القعده|القعده', 11], ['ذو الحجه|ذي الحجه|الحجه', 12],
];
const MONTH_WORDS = [...G_MONTHS, ...H_MONTHS].map(([w]) => w).join('|');
/** the distance between two words (a letter added, dropped, changed or two swapped) */
function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}
const MONTH_FULL: [string, number][] = [
  ['يناير', 1], ['فبراير', 2], ['ابريل', 4], ['يونيو', 6], ['يوليو', 7], ['اغسطس', 8], ['سبتمبر', 9], ['اكتوبر', 10], ['نوفمبر', 11], ['ديسمبر', 12],
  ['january', 1], ['february', 2], ['march', 3], ['april', 4], ['august', 8], ['september', 9], ['october', 10], ['november', 11], ['december', 12],
];
const KNOWN_WORDS = new Set([...G_MONTHS, ...H_MONTHS, ...WEEKDAYS].flatMap(([w]) => w.split('|')));
/** words guests write beside a number that look like a month's name and are not one */
const NOT_MONTHS = new Set(['اكتب', 'اكتبه', 'اكتبها', 'اكتبي', 'اكبر', 'اكثر', 'اكتر', 'التوفر', 'توفر', 'مكتوب', 'كتبت', 'سراير', 'سرير', 'سرائر', 'كبير', 'كبار', 'صغير', 'تعبير', 'match', 'marsh', 'much', 'apartment']);
/** 29 Dec 2026 (64c48399 — "5 janvery"): a misspelled month's name right after or before a day number → the month. One letter
 *  off (two in a name of seven letters or more, or an English one), its first letter right when two are off — «٣ سراير» is three
 *  beds, not February, «مكتوب» not October; two months as near → left as is */
function fixMonths(s: string): string {
  return s.replace(/(?<![\p{L}\d/])(\d{1,2}\s*(?:من\s+|of\s+)?)?(\p{L}{4,12})(?![\p{L}])(?=(\s*\d{1,2}(?!\d|\s*\/))?)/gu, (all, before: string | undefined, w: string, after: string | undefined) => {
    if ((!before && !after) || KNOWN_WORDS.has(w) || NOT_MONTHS.has(w) || (before && !(Number(before.match(/\d+/)![0]) >= 1 && Number(before.match(/\d+/)![0]) <= 31))) return all;
    // (a word that only follows — «شخصين 5» — must be nearer than one after a day: one letter)
    const latin = /^[a-z]/.test(w);
    const near = MONTH_FULL.filter(([m]) => /^[a-z]/.test(m) === latin && (!latin || m[0] === w[0]))
      .map(([m, v]) => ({ m, v, d: editDistance(w, m), max: before && (latin ? m.length >= 7 : m.length >= 6) ? 2 : 1 })).filter((x) => x.d <= x.max && (x.d < 2 || (x.m[0] === w[0] && Math.abs(x.m.length - w.length) < 2))).sort((x, y) => x.d - y.d);
    if (!near.length || (near[1] && near[1].d === near[0].d && near[1].v !== near[0].v)) return all;
    return `${before ?? ''}${near[0].m}`;
  });
}
const AR_HIJRI_NAMES = ['محرم', 'صفر', 'ربيع الأول', 'ربيع الآخر', 'جمادى الأولى', 'جمادى الآخرة', 'رجب', 'شعبان', 'رمضان', 'شوال', 'ذو القعدة', 'ذو الحجة'];
const EN_HIJRI_NAMES = ['Muharram', 'Safar', 'Rabi al-Awwal', 'Rabi al-Thani', 'Jumada al-Ula', 'Jumada al-Akhirah', 'Rajab', 'Shaban', 'Ramadan', 'Shawwal', 'Dhu al-Qadah', 'Dhu al-Hijjah'];

const NEXT_MOD = '(?:الجاي|الجايه|اللي جاي|اللي جايه|الي جاي|الي جايه|اللي بيجي|القادم|القادمه|المقبل|المقبله|الجديد)';
const AFTER_NEXT = '(?:بعد الجاي|اللي بعده|الي بعده|بعد القادم|after next)';

/** the Umm al-Qura date of a Gregorian day: {d, m, y} */
export function hijriOf(iso: string): { d: number; m: number; y: number } {
  const parts = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { day: 'numeric', month: 'numeric', year: 'numeric', timeZone: 'UTC' })
    .formatToParts(new Date(`${iso}T12:00:00Z`));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? NaN);
  return { d: get('day'), m: get('month'), y: get('year') };
}
/** «9 جمادى الآخرة 1448» / "9 Jumada al-Akhirah 1448" */
export function hijriText(iso: string, L: Lang): string {
  const h = hijriOf(iso);
  return `${h.d} ${(L === 'ar' ? AR_HIJRI_NAMES : EN_HIJRI_NAMES)[h.m - 1]} ${h.y}`;
}
/** the Gregorian day of a Hijri date, on or after `from` (the year given or the first one that comes), within two years */
export function fromHijri(d: number, m: number, y: number | null, from: string): string | null {
  for (let i = 0; i < 760; i++) {
    const iso = addDaysIso(from, i);
    const h = hijriOf(iso);
    if (h.d === d && h.m === m && (y === null || h.y === y)) return iso;
    if (y !== null && h.y > y) return null;
  }
  return null;
}
/** a stay date as every reply shows it (H9 fix 3): «الخميس 19 نوفمبر 2026 (9 جمادى الآخرة 1448)» — the booking form's
 *  long date (deps.longDate) followed by the Umm al-Qura date */
// 24 Dec 2026: Malay and Indonesian guests read the Gregorian date alone (weekday, day, month's name, year)
export const stayDateText = (longDate: (iso: string, L: Lang) => string, iso: string, L: Lang): string => (isExtra(L) ? longDate(iso, L) : `${longDate(iso, L)} (${hijriText(iso, L)})`);

const AR_WEEKDAY_NAMES = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const EN_WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const AR_MONTH_NAMES = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const EN_MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** the dates confirmation line's dates (copy.md §2.1 — Ahmed, 1 Dec 2026 in chat): «الاثنين 30 نوفمبر» / "Monday 30 November";
 *  the year only when the day is not in today's year; the Hijri date only when the guest wrote a Hijri date */
export function confirmDateText(iso: string, L: Lang, today: string, hijri = false): string {
  if (isExtra(L)) return extraDate(iso, L, today);
  const d = new Date(`${iso}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  const wd = (L === 'en' ? EN_WEEKDAY_NAMES : AR_WEEKDAY_NAMES)[d.getUTCDay()];
  const mo = (L === 'en' ? EN_MONTH_NAMES : AR_MONTH_NAMES)[d.getUTCMonth()];
  const year = iso.slice(0, 4) !== String(today).slice(0, 4) ? ` ${d.getUTCFullYear()}` : '';
  const h = hijri ? ` (${hijriText(iso, L)})` : '';
  return `${wd} ${d.getUTCDate()} ${mo}${year}${h}`;
}

/** the day and the month alone («31 ديسمبر», "31 December") — the example of a date question */
export function dayMonthText(iso: string, L: Lang): string {
  if (isExtra(L)) return extraDate(iso, L, iso).replace(/^[^,]*,\s*/, '');
  const d = new Date(`${iso}T12:00:00Z`);
  return `${d.getUTCDate()} ${(L === 'en' ? EN_MONTH_NAMES : AR_MONTH_NAMES)[d.getUTCMonth()]}`;
}

// ── one date expression ──
interface One {
  iso: string | null;
  /** a question is needed even though a date was found */
  confirm?: string | null;
  /** other candidates (a weekday that does not match the day) */
  alt?: string[];
  /** the weekend's Saturday, the night's next day */
  until?: string | null;
  past?: string | null;
  hijri?: boolean;
  week?: string | null;
  /** 30 Nov 2026: read from relative words (today, tomorrow, a weekday, the weekend, «بعد N أيام») */
  relative?: boolean;
  /** 26 Dec 2026: the weekday alone, with nothing that places it in a week (no day, no «الجاي», no «هذا») */
  weekday?: number;
}

const findName = (s: string, list: [string, number][], prefix = true): { v: number; at: number; len: number } | null => {
  let best: { v: number; at: number; len: number } | null = null;
  for (const [w, v] of list) {
    const m = rx(`${B}${prefix ? P : ''}(?:${w})${E}`, 'u').exec(s);
    if (m && (!best || m.index < best.at)) best = { v, at: m.index, len: m[0].length };
  }
  return best;
};

/** the next occurrence of a weekday strictly after today (today's weekday → next week's) */
const nextWeekday = (today: string, wd: number): string => addDaysIso(today, ((wd - weekdayOf(today) + 7) % 7) || 7);
/** the Sunday that starts next week (the Saudi week: Sunday → Saturday) */
const nextWeekStart = (today: string): string => addDaysIso(today, 7 - weekdayOf(today));

const NOT_NOW = /(?<![\p{L}])(?:not|n't|isn't|yet|ما|مو|مش|لسه|لسا|غير|لم)(?![\p{L}])[^\n]*(?<![\p{L}])(?:now|الحين|هالحين|الان|حالا)(?![\p{L}])|for now(?![\p{L}])/u;
const NOT_FIXED = /(?<![\p{L}])(?:not|isn't|isnt|no)(?![\p{L}])[^\n]*(?:confirm|decid|fixed|sure|final|date)|(?<![\p{L}])(?:ما|مو|مش|لسه|لسا|غير|لم)(?![\p{L}])[^\n]*(?:موكد|تاكد|اكد|حدد|محدد|تحدد|يتحدد|قرر|ثابت|اعرف|عارف|ادري)/u;
/** 26 Dec 2026 (598d0dd8): the guest says the date is not settled yet («التاريخ مو مؤكد الحين», "date is not confirmed now") —
 *  no date words at all: nothing is asked about them and the dates already on the draft stay */
export const dateNotSettled = (raw: string | null | undefined): boolean => {
  const s = normalize(raw);
  return !!s && (NOT_FIXED.test(s) || NOT_NOW.test(s)) && !/\d/.test(s);
};

/** 29 Dec 2026: words the understanding copies as dates that name no stay day at all — the price of a day («بسعر اليوم»), the
 *  days of the week in general («الأيام العادية», "weekdays"), a length in hours or minutes, yesterday, «قريبًا» — and two children's
 *  ages («٧ و٤»): nothing is asked back about them, and no date is taken from them */
export function namesNoDay(raw: string | null | undefined): boolean {
  const s = wordsToDigits(normalize(raw));
  if (!s) return false;
  if (AGES_LIKE.test(s) && (s.match(/\d{1,2}/g) ?? []).every((x) => Number(x) <= 17)) return true;
  const rest = ` ${s} `.replace(/\s(?:ب|ال|و)?(?:سعر|اسعار|السعر)\s+(?:اليوم|الليله|الليلة|يوم|ليله)(?=\s)/gu, ' ')
    .replace(/\s(?:في |ف |ب)?(?:ال)?(?:ايام|يام)\s+(?:ال)?(?:عاديه|الاسبوع|اسبوع)(?=\s)|\sweek ?days?(?=\s)/gu, ' ')
    .replace(/(?:\d{1,3}\s*)?(?:ساعه|ساعات|ساعتين|دقيقه|دقايق|دقائق|hours?|minutes?|mins?)(?=\s)/gu, ' ')
    .replace(/\s(?:امس|امبارح|البارح|البارحه|yesterday|قريبا?|قريب|soon|ان شاء الله|انشاء الله|انشالله|ان شالله|باذن الله)(?=\s)/gu, ' ')
    .replace(/\s(?:في|ف|ب|و|او|بكم|كم|من|خلال|ثلاث|يبي|لي|وشوي|شوي|الطريق|in|on|for|about|around|the)(?=\s)/gu, ' ').replace(/\s+/g, ' ').trim();
  return rest !== s && !/\d/.test(rest) && !findName(rest, G_MONTHS) && !findName(rest, H_MONTHS, false) && !findName(rest, WEEKDAYS)
    && !/(?:اليوم|الليله|بكره|بكرا|غدا|باكر|الاسبوع|اسبوع|ويكند|شهر|يوم|today|tonight|tomorrow|week|month)/u.test(rest);
}

/** 1 Jan 2027 (Ahmed): the weekday written beside a date, and the day nearest to that date that falls on it. «ليلة الجمعة 14/1» is the
 *  night before Friday — Thursday the 14th agrees with it */
const weekdayBeside = (s: string): { v: number; night: boolean } | null => {
  const w = findName(s, WEEKDAYS);
  return w ? { v: w.v, night: /(?:ليله|night of)\s*$/u.test(s.slice(0, w.at)) } : null;
};
const agrees = (iso: string, w: { v: number; night: boolean }): boolean => weekdayOf(iso) === w.v || (w.night && weekdayOf(iso) === (w.v + 6) % 7);
const nearestWeekday = (iso: string, wd: number, from: string): string => {
  const d = addDaysIso(iso, ((wd - weekdayOf(iso) + 10) % 7) - 3);
  return d >= from ? d : addDaysIso(d, 7);
};
/** the written date wins; a weekday that contradicts it → both offered, the written one first */
function withWeekday(o: One | null, s: string, from: string): One | null {
  const w = o?.iso ? weekdayBeside(s) : null;
  if (!o?.iso || !w) return o;
  if (agrees(o.iso, w)) return { ...o, confirm: null, alt: undefined };
  return { ...o, alt: [nearestWeekday(o.iso, w.v, from)], confirm: 'weekday_mismatch' };
}

/** one expression (the arrival's or the departure's words) → its date. `after`: a departure's arrival (a bare day after it) */
export function readOne(raw: string, today: string, after: string | null = null, hour: number | null = null): One | null {
  // a weekday written without «ال» after «يوم» («يوم اثنين», «يوم خميس») — never «اثنين» alone (two); before the spoken
  // numbers turn «اثنين» into 2
  // the review of 7 Dec 2026 (ab46b412 — «اذا اليوم الثاني بس» was stored as today): «the second day» is the next day — read
  // as «بكره» before the spoken numbers turn «الثاني» into 2 and «اليوم» is read as today
  let s = wordsToDigits(normalize(raw)
    .replace(/(?<![\p{L}])(?:(?:في |ب)?اليوم (?:الثاني|التاني|اللي بعده|الي بعده|التالي)|ثاني يوم|تاني يوم|اليوم اللي بعد)(?![\p{L}])/gu, 'بكره')
    .replace(/(?<![\p{L}])(يوم|ليله)\s+(اثنين|اتنين|ثنين|ثلاثاء|ثلاثا|تلات|اربعاء|اربعا|احد|خميس|جمعه|سبت)(?![\p{L}])/gu, '$1 ال$2'));
  if (!s) return null;
  const year = Number(today.slice(0, 4));

  // year first, any separator («2026/12/2», «2026-12-02», «1448/6/22»): a 14xx year is Hijri (Umm al-Qura), a 20xx year
  // Gregorian (H10, 18 Nov 2026 — «2026/12/2» was read as 12 Feb 2027: the day/month rule caught «12/2» inside it)
  let m = /(?<!\d)(\d{4})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(\d{1,2})(?!\d)/.exec(s);
  if (m) {
    const y = Number(m[1]);
    if (y >= 1400 && y < 1500) return hijriDay(Number(m[3]), Number(m[2]), y, today);
    const iso = isoOf(y, Number(m[2]), Number(m[3]));
    return iso ? (iso < today ? { iso: null, past: iso } : withWeekday({ iso }, s, after ?? today)) : null;
  }
  // day/month/year with a four-digit year last («2/12/2026», «22/6/1448»)
  m = /(?<!\d)(\d{1,2})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(\d{4})(?!\d)/.exec(s);
  if (m && Number(m[3]) >= 1400 && Number(m[3]) < 1500) return hijriDay(Number(m[1]), Number(m[2]), Number(m[3]), today);
  m = /(?<!\d)(\d{1,2})\s*[/\-.]\s*(\d{1,2})(?:\s*[/\-.]\s*(\d{2,4})(?!\d|\s*\/))?(?!\d)/.exec(s);
  if (m) {
    let d = Number(m[1]);
    let mo = Number(m[2]);
    // 26 Dec 2026 (354ac6cd — «١٢/٢٨» read as 12 → 28 January): a slash and a second number that is no month, the first one
    // a month → the month then the day, asked back («هل تقصد الوصول يوم …؟»); a dash («10-15») and two numbers that are no
    // months («26 / 30») stay a range of days
    if (!m[3] && mo > 12 && mo <= 31 && d >= 1 && d <= 12 && /\d\s*\/\s*\d/.test(m[0]) && !findName(s, G_MONTHS) && !findName(s, H_MONTHS, false)) {
      const md = dayMonth(mo, d, null, today);
      return !md ? { iso: null, confirm: 'unclear' } : md.iso && !after ? { ...md, confirm: 'month_day' } : md;
    }
    // H11 (4d9cf8aa, b69f08cc — «٢١-٢٢», «٢٦ / ٣٠»): two days with no month (the second is no month) — a range of days
    if (!m[3] && mo > 12 && mo <= 31 && d <= 31 && !findName(s, G_MONTHS) && !findName(s, H_MONTHS, false)) {
      const a = bareDay(d, today, null);
      const b = a.iso ? bareDay(mo, today, a.iso) : null;
      return { ...a, until: b?.iso ?? null };
    }
    if (mo > 12 && d <= 12) [d, mo] = [mo, d];
    // 29 Dec 2026 (d1c1a323 — «3/1/027»): a year of three digits is 2000 + its last two; any other is no year
    const y = m[3] ? (m[3].length === 4 ? Number(m[3]) : m[3].length === 2 || Number(m[3]) < 100 ? 2000 + (Number(m[3]) % 100) : null) : null;
    const g = dayMonth(d, mo, y, today);
    // 1 Jan 2027: the weekday written beside it says which of the readings is meant (day/month, month/day, the Hijri month)
    const w = weekdayBeside(s);
    if (w && g?.iso && !agrees(g.iso, w)) {
      const sw = d <= 12 && mo <= 12 && d !== mo ? dayMonth(mo, d, y, today) : null;
      if (sw?.iso && sw.iso >= (after ?? today) && agrees(sw.iso, w) && nightsOf(after ?? today, sw.iso) <= 60) return { iso: sw.iso };
      const hi = !y ? fromHijri(d, mo, null, today) : null;
      if (hi && nightsOf(today, hi) <= 75 && nightsOf(today, g.iso) > 75 && agrees(hi, w)) return { iso: hi, hijri: true };
    }
    if (w && g?.iso) return withWeekday(g, s, after ?? today);
    // H11 (4307a28e, 21 Nov 2026 — «22/6» read as 22 June 2027 on 21 Nov): a day/month whose month is this or next Hijri
    // month and whose Gregorian reading is months away — the guest may mean the Hijri date: both shown, never a guess
    if (!y && g?.iso && nightsOf(today, g.iso) > 75) {
      const h = hijriOf(today);
      if (mo === h.m || mo === (h.m % 12) + 1) {
        const hi = fromHijri(d, mo, null, today);
        if (hi && nightsOf(today, hi) <= 75) return { iso: hi, alt: [g.iso], confirm: 'calendar', hijri: true };
      }
    }
    // the review of 7 Dec 2026 (0cbc6398 — «12/10» on 7 Dec read as 12 Oct 2027): day/month first; when that reading is
    // past or more than 60 days away and the other order is within 60 days, the guest picks (two buttons) — never a guess.
    // A departure follows its arrival's order without a second question.
    if (!y && d !== mo && d <= 12 && mo <= 12) {
      const sw = dayMonth(mo, d, null, today);
      const base = after ?? today;
      const far = (o: One | null) => !o?.iso || nightsOf(base, o.iso) > 60;
      if (sw?.iso && sw.iso >= base && nightsOf(base, sw.iso) <= 60 && far(g)) {
        if (after) return { iso: sw.iso };
        return { iso: sw.iso, alt: g?.iso ? [g.iso] : [], confirm: 'dm_order' };
      }
    }
    return g;
  }

  // Hijri: a day with a Hijri month (the calendar word optional)
  const hm = findName(s, H_MONTHS, false);
  if (hm) {
    const before = s.slice(0, hm.at);
    const dm = /(\d{1,2})\s*(?:من\s*)?$/.exec(before.trim());
    const ym = /^\s*(?:عام|سنه)?\s*(1[34]\d\d)/.exec(s.slice(hm.at + hm.len));
    if (!dm) return { iso: null, hijri: true, confirm: 'hijri_unclear' };
    const iso = fromHijri(Number(dm[1]), hm.v, ym ? Number(ym[1]) : null, ym ? addDaysIso(today, -400) : today);
    if (!iso) return { iso: null, hijri: true, confirm: 'hijri_unclear' };
    return iso < today ? { iso: null, past: iso, hijri: true } : { iso, hijri: true };
  }

  // the review of 7 Dec 2026 (da65c450 — «٢٥ الي ٣٠ الشهر هذا»): a day of this month or of next month
  const thisM = /(?:(?:ال)?شهر\s*(?:هذا|الحالي|ذا|هاذا)|هذا\s*الشهر|هالشهر|this month)/u.test(s);
  const nextM = /(?:(?:ال)?شهر\s*(?:الجاي|القادم|الجايه|المقبل|اللي جاي|الي جاي)|next month)/u.test(s);
  if ((thisM || nextM) && !findName(s, G_MONTHS) && !findName(s, H_MONTHS, false)) {
    const dm = /(?<!\d)(\d{1,2})(?!\d)(?!\s*(?:اشخاص|شخص|بالغ|ليالي|ليال|ليله|ليلتين|غرف|غرفه|اطفال|طفل|nights?|people|adults?|rooms?))/u.exec(s);
    if (dm && Number(dm[1]) >= 1 && Number(dm[1]) <= 31) {
      const t0 = new Date(`${today}T00:00:00Z`);
      const mo0 = t0.getUTCMonth() + 1;
      const mo = nextM ? (mo0 % 12) + 1 : mo0;
      const y = nextM && mo0 === 12 ? year + 1 : year;
      const iso = isoOf(y, mo, Number(dm[1]));
      if (!iso) return { iso: null, confirm: 'unclear' };
      if (iso < (after ?? today)) return { iso: null, past: iso };
      return withWeekday({ iso }, s, after ?? today);
    }
  }
  // a day with a Gregorian month name, or «شهر N»
  const gm = findName(s, G_MONTHS);
  const mNum = /(?:شهر|الشهر)\s*(\d{1,2})(?!\d)/.exec(s);
  if (gm || (mNum && Number(mNum[1]) <= 12)) {
    const mo = gm ? gm.v : Number(mNum![1]);
    const cut = gm ? gm.at : mNum!.index;
    const before = s.slice(0, cut).replace(/(?:يوم|تاريخ|بتاريخ|ال|from|on|the)\s*$/u, '').trim();
    const dm = /(\d{1,2})(?!\d)\s*(?:من|of)?\s*$/.exec(before) ?? /^\s*(\d{1,2})(?!\d)/.exec(s.slice(cut + (gm ? gm.len : mNum![0].length)));
    const ym = /(20\d\d)/.exec(s.slice(cut));
    if (dm) return withWeekday(dayMonth(Number(dm[1]), mo, ym ? Number(ym[1]) : null, today), s, after ?? today);
    // 29 Dec 2026 (1687a23a — «بعد أول أسبوع في شهر 1»): after the month's first week → its 8th, confirmed
    if (/(?:بعد\s*(?:اول|الاول)?\s*(?:اسبوع|الاسبوع)(?:\s*(?:اول|الاول))?|after the first week)/.test(s)) return { iso: dayMonth(8, mo, ym ? Number(ym[1]) : null, today)?.iso ?? null, confirm: 'month_start' };
    // 1 Jan 2027 (Ahmed — f18083d3): «بداية يناير», "early January" name no day — asked, never the 1st; «أول يناير» is the 1st, confirmed
    if (/(?:بدايه|بدايات|مطلع|اوائل|early|beginning|start)/.test(s)) return { iso: null, confirm: 'vague' };
    if (/اول/.test(s)) return { iso: dayMonth(1, mo, ym ? Number(ym[1]) : null, today)?.iso ?? null, confirm: 'month_start' };
  }

  // 29 Dec 2026: New Year's Eve — the night of 31 December
  if (/(?:ليله\s*)?راس السنه(?!\s*(?:ال)?هجري)|new year'?s? eve/u.test(s) && !/بعد|after/.test(s)) return { iso: isoOf(year, 12, 31), until: isoOf(year + 1, 1, 1), relative: true };

  // relative days
  if (rx(`${B}(?:بعد بكره|بعد بكرا|بعد بكره|بعد غد|بعد الغد|بعد باكر|day after tomorrow)${E}`, 'u').test(s)) return { iso: addDaysIso(today, 2), relative: true };
  const inN = /(?:بعد|in)\s*(\d{1,2})\s*(?:ايام|يوم|days?)/.exec(s);
  if (inN) return { iso: addDaysIso(today, Number(inN[1])), relative: true };
  if (rx(`${B}(?:بعد يومين|in two days)${E}`, 'u').test(s)) return { iso: addDaysIso(today, 2), relative: true };
  if (rx(`${B}(?:بعد اسبوع|in a week)${E}`, 'u').test(s)) return { iso: addDaysIso(today, 7), relative: true };
  if (rx(`${B}(?:بكره|بكرا|بكرة|غدا|غدوه|الغد|باكر|باچر|بكير|tomorrow)${E}`, 'u').test(s)) return { iso: addDaysIso(today, 1), relative: true };
  // the review of 7 Dec 2026: «the next day» in English (the Arabic forms are read as «بكره» at the top)
  if (rx(`${B}(?:(?:the )?next day|the following day)${E}`, 'u').test(s)) return { iso: addDaysIso(today, 1), relative: true };

  // the weekend: Thursday → Saturday, always confirmed
  if (rx(`${B}(?:ال)?(?:ويكند|ويك اند|wee?kend)${E}|نهايه الاسبوع|اخر الاسبوع|end of the week`, 'u').test(s)) {
    const wd = weekdayOf(today);
    const thu = wd === 4 || wd === 5 ? today : nextWeekday(today, 4);
    const sat = wd === 5 ? addDaysIso(today, 1) : addDaysIso(thu, 2);
    return { iso: thu, until: sat, confirm: 'weekend', relative: true };
  }

  // 29 Dec 2026 (952c0531, 56beabca): the middle of the week → the coming Tuesday, one night, always confirmed
  if (/(?:نص|نصف|وسط|منتصف|نص ف)\s*(?:هذا\s*|هال)?(?:ال)?اسبوع|mid[ -]?week|middle of the week/u.test(s)) {
    const next = rx(`(?:الاسبوع|اسبوع)\\s*${NEXT_MOD}|next week`, 'u').test(s);
    const tue = next ? addDaysIso(nextWeekStart(today), 2) : nextWeekday(today, 2);
    return { iso: tue, until: addDaysIso(tue, 1), confirm: 'midweek', relative: true };
  }

  // the first of next month
  if (/(?:اول|بدايه|مطلع)\s*(?:ال)?شهر\s*(?:الجاي|القادم|الجايه|المقبل|اللي جاي|الي جاي)|(?:beginning|start) of next month|next month/.test(s)) {
    const d = new Date(`${today}T00:00:00Z`);
    const iso = isoOf(d.getUTCMonth() === 11 ? year + 1 : year, d.getUTCMonth() === 11 ? 1 : d.getUTCMonth() + 2, 1)!;
    return { iso, confirm: /اول|بدايه|مطلع|beginning|start/.test(s) ? null : 'month_start', relative: true };
  }

  // a weekday — «ليلة الجمعة» is the night before Friday
  const wd = findName(s, WEEKDAYS);
  const weekNext = rx(`(?:الاسبوع|اسبوع)\\s*${NEXT_MOD}|next week`, 'u').test(s);
  // 30 Nov 2026: only «الجاي» / «القادم» / «اللي جاي» / "next" moves today's weekday a week ahead
  const saidNext = weekNext || rx(`${B}${NEXT_MOD}${E}|${AFTER_NEXT}|${B}next${E}`, 'u').test(s);
  // 29 Dec 2026 (a9575c86 — «غرفة الأطفال ٣ سراير» read as the 3rd): «ال» and "on" are words of their own, never the end of another
  const dayNum = /(?:(?<![\p{L}])(?:[وبلف]|لل|من )?(?:يوم|تاريخ|ال|the|on)|(?<![\p{L}])لل)\s*(\d{1,2})(?!\d)/u.exec(s)
    ?? (wd ? /^\s*(?:يوم\s*)?(\d{1,2})(?!\d)(?!\s*(?:اشخاص|شخص|بالغ|ليالي|ليال|ليله|غرف|غرفه|اطفال|طفل|nights?|people|adults?|rooms?))/u.exec(s.slice(wd.at + wd.len)) : null)
    // the review of 7 Dec 2026 (8424df89 — «الوصول 24 الخميس» read as Thursday 10 Dec): the day number right before the weekday
    ?? (wd ? /(?<!\d)(\d{1,2})\s*(?:يوم\s*)?$/u.exec(s.slice(0, wd.at).trim()) : null);
  // «الليلة» = tonight, never «سعر الليلة» (the price of a night); «الحين» / «الآن» / "now" = today
  // 26 Dec 2026 (598d0dd8): "the date is not confirmed now" / «ما تأكد التاريخ الحين» is no arrival today
  // 29 Dec 2026 (0ac83021 — «بسعر اليوم بكم؟»): «سعر اليوم» is the price of a night, as «سعر الليلة»
  const notNow = NOT_NOW.test(s);
  const nowWord = (!notNow && /(?<![\p{L}])(?:الحين|هالحين|الحين|الان|حالا|now|right now)(?![\p{L}])/u.test(s)) || /(?<![\p{L}])tonight(?![\p{L}])/u.test(s)
    || /(?<!(?:سعر|كم|بكم|اسعار|price)\s)(?<![\p{L}])الليله(?![\p{L}])(?!\s*(?:ب\s*كم|بكم|كم|سعرها|بسعر))/u.test(s);
  const todayWord = nowWord || /(?<!(?:سعر|بسعر|اسعار)\s)(?<![\p{L}])اليوم(?![\p{L}])|(?<![\p{L}])today(?![\p{L}'])/u.test(s);
  // 00:00–06:00 Riyadh: «الليلة» / "tonight" / "now" may mean the night already under way — one short question (why 'night')
  const night0 = nowWord && hour !== null && hour >= 0 && hour < 6 && !after;
  if (wd) {
    const night = /(?:ليله|night of)\s*$/u.test(s.slice(0, wd.at));
    const base = after ?? today;
    if (todayWord && wd.v === weekdayOf(today) && !night) return night0 ? { iso: today, confirm: 'night', relative: true } : { iso: today, relative: true };
    // a departure's weekday is the first one after its arrival («الخروج يوم الجمعة»); an arrival's weekday equal to today's
    // weekday is today unless «الجاي» / "next" is said
    let iso = weekNext ? addDaysIso(nextWeekStart(today), wd.v)
      : !after && !night && wd.v === weekdayOf(today) && !saidNext ? today
      : nextWeekday(base, wd.v);
    if (rx(AFTER_NEXT, 'u').test(s)) iso = addDaysIso(iso, 7);
    // «ليلة الجمعة»: the night before Friday — check-in Thursday, check-out Friday
    if (night) return { iso: addDaysIso(iso, -1), until: iso, relative: true };
    if (dayNum && Number(dayNum[1]) <= 31) {
      const byDay = bareDay(Number(dayNum[1]), today, after);
      if (byDay.iso && byDay.iso === iso) return { iso };
      if (byDay.iso && weekdayOf(byDay.iso) === wd.v) return { iso: byDay.iso };
      // 1 Jan 2027: the day written first, the weekday beside it second
      return byDay.iso ? { iso: byDay.iso, alt: [iso], confirm: 'weekday_mismatch' } : { iso, alt: [], confirm: 'weekday_mismatch' };
    }
    const placed = saidNext || rx(`${B}(?:هذا|هذي|هالاسبوع|هذا الاسبوع|this|coming)${E}`, 'u').test(s);
    return { iso, relative: true, ...(placed ? {} : { weekday: wd.v }) };
  }
  // 29 Dec 2026 (7ab194e8): «الأسبوع الجاي نفس اليوم» — this same day, a week from today
  if (weekNext && /نفس\s*(?:هذا\s*|هاذا\s*|هاليوم|ال)?\s*(?:اليوم|يوم|هاليوم)|same day/u.test(s)) return { iso: addDaysIso(today, 7), relative: true };
  if (weekNext) return { iso: null, week: nextWeekStart(today), confirm: 'week', relative: true };
  if (todayWord) return night0 ? { iso: today, confirm: 'night', relative: true } : { iso: today, relative: true };

  // 29 Dec 2026 (c222240f — «٣١ شهر»): a day that no month can be, with «شهر» and nothing after it → that day
  const dayMonthWord = /(?<!\d)(1[3-9]|2\d|3[01])\s*(?:ال)?شهر$/u.exec(s);
  if (dayMonthWord) return bareDay(Number(dayMonthWord[1]), today, after);
  // a bare day: «يوم 19», «يوم تسعتاشر», «ال19»
  if (dayNum && Number(dayNum[1]) >= 1 && Number(dayNum[1]) <= 31) return bareDay(Number(dayNum[1]), today, after);
  return null;
}

/** a numeric Hijri date (day, month, year) → its Gregorian day (Umm al-Qura); a past one is 'past' */
function hijriDay(d: number, mo: number, y: number, today: string): One {
  if (mo < 1 || mo > 12 || d < 1 || d > 30) return { iso: null, hijri: true, confirm: 'hijri_unclear' };
  const iso = fromHijri(d, mo, y, addDaysIso(today, -400));
  if (!iso) return { iso: null, hijri: true, confirm: 'hijri_unclear' };
  return iso < today ? { iso: null, past: iso, hijri: true } : { iso, hijri: true };
}

function dayMonth(d: number, mo: number, y: number | null, today: string): One | null {
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const year = Number(today.slice(0, 4));
  if (y) {
    const iso = isoOf(y, mo, d);
    return iso ? (iso < today ? { iso: null, past: iso } : { iso }) : null;
  }
  const iso = isoOf(year, mo, d);
  if (!iso) return null;
  if (iso >= today) return { iso };
  // a month that has passed this year: next year's (December → January); the same month passed → past
  const thisMonth = Number(today.slice(5, 7));
  if (mo < thisMonth) return { iso: isoOf(year + 1, mo, d) };
  return { iso: null, past: iso };
}

/** a day number alone: this month when it is today or later, else next month (confirmed — never silently); after an
 *  arrival (a departure's day), the first such day after it */
function bareDay(d: number, today: string, after: string | null): One {
  const base = after ?? today;
  const y = Number(base.slice(0, 4));
  const mo = Number(base.slice(5, 7));
  const here = isoOf(y, mo, d);
  if (here && (after ? here > after : here >= today)) return { iso: here };
  const ny = mo === 12 ? y + 1 : y;
  const nm = mo === 12 ? 1 : mo + 1;
  const next = isoOf(ny, nm, d);
  return after ? { iso: next } : { iso: next, confirm: 'day_passed', past: here };
}

/** 29 Dec 2026 (0ac83021): a stay given in months — «شهر», «لمدة شهر», «شهر كامل», «شهرين», "a month", "2 months" — never «شهر 1»,
 *  «شهر ديسمبر» or «الشهر الجاي» */
export function readMonths(raw: string | null | undefined): number | null {
  const s = wordsToDigits(normalize(raw));
  if (!s) return null;
  if (/(?<![\p{L}])شهرين(?![\p{L}])|(?:two|2) months/u.test(s)) return 2;
  const n = /(?<!\d)([2-6])\s*(?:شهور|اشهر|months)/u.exec(s);
  if (n) return Number(n[1]);
  if (/(?<![\p{L}])(?:a|one|1|full|whole) month(?![\p{L}])/u.test(s)) return 1;
  // «شهر» with a day right before it («٣١ شهر») or a month after it is no length
  if (/(?<![\p{L}])(?:لمده|مده|كامل)\s*(?:ال)?شهر(?![\p{L}])(?!\s*\d)|(?<![\p{L}])شهر\s*(?:كامل|واحد)(?!\s*(?:يوم|تاريخ)\s*\d)/u.test(s)) return 1;
  if (new RegExp(`(?<![\\p{L}])(?<!\\d\\s*)شهر(?![\\p{L}])(?=\\s*$|\\s*(?:فقط|بس|تقريبا|ابتداء|يبدا|بدايه)|\\s*من\\s*(?:يوم|تاريخ|\\d))`, 'u').test(s)) return 1;
  return null;
}
/** the same day `n` months later (31 January + 1 → the last day of February) */
export function addMonthsIso(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}

/** the nights the guest states in words («ليلة واحدة», «ليلتين», «3 ليالي», "2 nights", «يومين» — days as nights) */
const FULL_DAY = /(?:^|\s)(?:ال)?(?:احد|اثنين|اتنين|ثلاثاء|ثلاثا|اربعاء|اربعا|خميس|جمعه|سبت)\s+(?:كامل|كامله)(?![\p{L}])/u;
export function readNights(raw: string | null | undefined): number | null {
  const s = wordsToDigits(normalize(raw));
  if (!s) return null;
  if (/ليلتين|ليلتان|two nights/.test(s)) return 2;
  // («يوم 31 ليلة واحدة»: 31 is the day, one is the nights)
  let m = /(\d{1,2})\s*(?:ليالي|ليال|ليله(?!\s*(?:واحده|وحده))|ليلة|nights?)/.exec(s);
  if (m) return Number(m[1]);
  if (/(?:ليله|ليلة)\s*(?:واحده|وحده|بس|فقط)|(?:one|a single) night|(?<![\p{L}])ليله(?![\p{L}])(?!\s*(?:ال|[وبلف]ال)?(?:احد|اثنين|اتنين|ثلاثاء|اربعاء|خميس|جمعه|سبت))/u.test(s)) return 1;
  // 29 Dec 2026 (f4ddd6a0 — "1day" after the arrival, asked for the dates again; «يوم الجمعة كاملة»): one day is one night
  if (/(?<![\p{L}\d])(?:1|one|a|single)\s*-?\s*day(?![\p{L}])/u.test(s) && !/(?:per|each|every|in|after)\s+(?:1|one|a)\s*day/.test(s)) return 1;
  if (FULL_DAY.test(s)) return 1;
  m = /(\d{1,2})\s*(?:ايام|days?)(?![\p{L}])/u.exec(s);
  if (m && !/بعد|\b(?:after|in|every)\s*$/.test(s.slice(0, m.index))) return Number(m[1]);
  if (/(?:لمده|for)\s*(?:يومين|two days)|^يومين$|(?<![\p{L}])يومين(?![\p{L}])/u.test(s) && !/بعد يومين/.test(s)) return 2;
  if (/(?:لمده|for)\s*(?:اسبوع|a week)|اسبوع كامل/.test(s)) return 7;
  return null;
}

/** 29 Dec 2026: the ranges guests write with one month — «28-30 ديسمبر», "Dec 28-30", «5 و 6 يناير» (`two`: asked back), «من 31 ل 2
 *  يناير», «من الخميس للسبت» — written out as an arrival, «الى» and a departure */
function rangeWords(s: string): { s: string; two: boolean } {
  const names = MONTH_WORDS;
  let two = false;
  let out = ` ${s} `.replace(/\sلل(?=(?:احد|اثنين|اتنين|ثلاثاء|ثلاثا|اربعاء|اربعا|ربوع|خميس|جمعه|سبت)\s)/gu, ' الى ال').replace(/\s(?:ل|لي)(?=\s\d)/gu, ' الى');
  out = out.replace(new RegExp(`(?<![\\d/-])(\\d{1,2})\\s*([-–—]|و|and|&)\\s*(?:يوم\\s*)?(\\d{1,2})\\s*(?:من\\s+|of\\s+)?(${names})(?![\\p{L}])`, 'gu'), (all, a: string, j: string, b: string, m: string) => {
    if (Number(a) < 1 || Number(a) > 31 || Number(b) < 1 || Number(b) > 31 || a === b) return all;
    if (!/[-–—]/.test(j)) two = true;
    return Number(a) < Number(b) ? `${a} ${m} الى ${b} ${m}` : `يوم ${a} الى ${b} ${m}`;
  });
  out = out.replace(new RegExp(`(?<![\\p{L}])(${names})\\s*(\\d{1,2})\\s*[-–—]\\s*(\\d{1,2})(?![\\d/])`, 'gu'), (all, m: string, a: string, b: string) => (Number(a) < Number(b) && Number(b) <= 31 ? `${a} ${m} الى ${b} ${m}` : all));
  return { s: out.replace(/\s+/g, ' ').trim(), two };
}

/** words that start a departure inside one text («الخروج يوم 20», «إلى 22», "until") */
const DEP_SPLIT = /\s(?:و)?(?:الخروج|خروج|المغادره|مغادره|اغادر|نغادر|اطلع|نطلع|بطلع|ونطلع|واطلع|الي|الى|لين|لغايه|لحد|حتى|until|till|to|checkout|check out|leaving)\s/u;

/** H11 (b69f08cc, 23 Nov 2026 — «26 لين 30», «الوصول ٢٦ / المغادرة ٣٠», «٢٦» then «٣٠» on the next line): two day numbers
 *  and nothing that names a month — the arrival day and the departure day */
const RANGE_WORDS = /(?:^|\s)(?:ال)?(?:وصول|دخول|خروج|مغادره|الوصول|الدخول|الخروج|المغادره|من|الي|الى|لين|لحد|حتى|يوم|تاريخ|بتاريخ|from|to|until|till|check ?in|check ?out|arrival|departure|arrive|leave|and|و)(?=\s|$)/gu;
/** 29 Dec 2026 (d72c4971 — «٧ و٤», two children's ages, read as 7 January to 4 February): numbers joined by «و» alone, or by a
 *  dash, that can both be a child's age (0–17) name no days */
const AGES_LIKE = /^(?:(?:ال)?(?:اعمار|عمر|اعمارهم|عمرهم|اطفال)\s*)?\d{1,2}(?:\s*(?:و|and)\s*\d{1,2})+(?:\s*(?:سنه|سنوات|سنين|years?))?$/u;
export function dayRange(raw: string): { arr: number; dep: number } | null {
  const s = wordsToDigits(normalize(raw));
  if (!s || findName(s, G_MONTHS) || findName(s, H_MONTHS, false) || findName(s, WEEKDAYS)) return null;
  if (AGES_LIKE.test(s) && (s.match(/\d{1,2}/g) ?? []).every((x) => Number(x) <= 17)) return null;
  // «2/12», «5-7»: a day and a month (readOne) — a slash never joins a range, a dash only when the second is no month
  if (s.includes('/')) return null;
  const dash = /(\d{1,2})\s*[-–—]\s*(\d{1,2})/.exec(s);
  if (dash && Number(dash[2]) <= 12) return null;
  const rest = ` ${s} `.replace(/[-–—]/g, ' ').replace(RANGE_WORDS, ' ').replace(RANGE_WORDS, ' ').replace(/\s+/g, ' ').trim();
  const m = /^(\d{1,2}) (\d{1,2})$/.exec(rest);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return a >= 1 && a <= 31 && b >= 1 && b <= 31 && a !== b ? { arr: a, dep: b } : null;
}
/** a bare day number as written in an arrival or departure field («26», «٢٦», "26th") → «يوم 26» */
const bareNumber = (s: string): string => {
  const n = wordsToDigits(normalize(s)).replace(/^(?:ال)?(?:وصول|دخول|خروج|مغادره|الوصول|الدخول|الخروج|المغادره|من|الي|الى|لين|حتى|from|to|until)\s+/u, '');
  // 29 Dec 2026 (be80f91f — «2712»): four digits given as the arrival or the departure are a day and a month
  const dm = /^(\d{2})(\d{2})$/.exec(n);
  if (dm && Number(dm[1]) >= 1 && Number(dm[1]) <= 31 && Number(dm[2]) >= 1 && Number(dm[2]) <= 12) return `${Number(dm[1])}/${Number(dm[2])}`;
  return /^\d{1,2}$/.test(n) && Number(n) >= 1 && Number(n) <= 31 ? `يوم ${n}` : s;
};

/** the review of 29 Dec 2026 («12/31 to 1/2» read as 31 December to 1 February): two dates in numbers, one of which can only be the
 *  month then the day — the other was written the same way. Both are named by their month, so nothing reads them the other way round
 *  again; and since neither can be anything else, they are not asked back (a single «12/28» still is) */
const NUMERIC_DATE = /(?<![\d/.-])(\d{1,2})\s*[/.-]\s*(\d{1,2})(?:\s*[/.-]\s*(\d{4}|\d{2,3}))?(?![\d/.-])/g;
function sameOrder(arr: string, dep: string): [string, string] {
  const read = [arr, dep].map((x) => {
    const s = wordsToDigits(normalize(x));
    const m = [...s.matchAll(NUMERIC_DATE)];
    return m.length === 1 && !findName(s, G_MONTHS) && !findName(s, H_MONTHS, false) ? { s, m: m[0], a: Number(m[0][1]), b: Number(m[0][2]) } : null;
  });
  const monthFirst = (x: { a: number; b: number }) => x.a >= 1 && x.a <= 12 && x.b > 12 && x.b <= 31;
  const [p, q] = read;
  if (!p || !q || !(monthFirst(p) || monthFirst(q)) || ![p, q].every((x) => x.a >= 1 && x.a <= 12 && x.b >= 1 && x.b <= 31)) return [arr, dep];
  return [p, q].map((x) => {
    const y = x.m[3] ? ` ${x.m[3].length === 4 ? x.m[3] : 2000 + (Number(x.m[3]) % 100)}` : '';
    return `${x.s.slice(0, x.m.index)}${x.b} ${AR_MONTH_NAMES[x.a - 1]}${y}${x.s.slice(x.m.index! + x.m[0].length)}`;
  }) as [string, string];
}

export interface DateInput {
  arrival_text?: string | null;
  departure_text?: string | null;
  dates_text?: string | null;
  nights?: number | null;
  /** 29 Dec 2026: the whole date phrase beside the arrival's and the departure's words — read for a length in months, and
   *  instead of an arrival whose words name no day («around 9pm») */
  phrase?: string | null;
}

/** the stay's dates from the guest's words. `prev`: the dates of the open draft — a new arrival alone keeps the stay's
 *  length (a correction «لا، يوم 19» of a 1-night stay is 19 → 20) */
export function resolveStay(inp: DateInput, today: string, prev: { check_in?: string | null; check_out?: string | null; noted?: string | null; heard?: string | null; nights?: number | null } | null = null, hour: number | null = null): StayRead {
  const none: StayRead = { status: 'none', check_in: null, check_out: null, nights: null, candidates: [], why: null, hijri: false };
  let arr = String(inp.arrival_text ?? '').trim();
  let dep = String(inp.departure_text ?? '').trim();
  let all = String(inp.dates_text ?? '').trim();
  const phrase = String(inp.phrase ?? '').trim() || all;
  // H11: two bare day numbers in one field («26 لين 30», «٢١-٢٢»), or one bare number in each field
  // 29 Dec 2026 (f1ec685e — "around 9pm" given as the arrival beside «28-30 Dec»): the arrival's words name no day and the
  // whole phrase does → the whole phrase
  // one field that holds the whole range («28-30 Dec», «من 31 ل 2 يناير») is read as one text
  let two = false;
  if (!dep && (arr || all)) {
    const w = rangeWords(wordsToDigits(normalize(arr || all)));
    if (w.s !== wordsToDigits(normalize(arr || all)) && /\sالى\s/u.test(` ${w.s} `)) {
      two = w.two;
      all = w.s;
      arr = '';
    }
  }
  if (arr && !dep && phrase && phrase !== arr && !readOne(bareNumber(arr), today, null, hour) && !dayRange(arr) && (DEP_SPLIT.test(` ${wordsToDigits(normalize(phrase))} `) || readOne(phrase, today, null, hour))) {
    arr = '';
    all = rangeWords(wordsToDigits(normalize(phrase))).s;
  }
  const range = dayRange(!dep ? (arr || all) : '');
  if (range) {
    arr = `يوم ${range.arr}`;
    dep = `يوم ${range.dep}`;
  } else {
    if (arr) arr = bareNumber(arr);
    if (dep) dep = bareNumber(dep);
    // 29 Dec 2026 (9431079b — «من يوم 2 إلى يوم 6 يناير»): the departure's month is the bare arrival day's too
    if (arr && dep) arr = monthOfDeparture(arr, dep);
  }
  if (!arr && !dep && all) {
    // one text: «من 20 إلى 22 ديسمبر», «الخميس يوم 19 والخروج يوم 20»
    let n = ` ${wordsToDigits(normalize(all))} `;
    // the review of 7 Dec 2026 (0cbc6398): «10 ديسمبر 12 ديسمبر 2026» — two day-and-month pairs, no word between
    if (!DEP_SPLIT.test(n)) {
      const names = G_MONTHS.map(([w]) => w).join('|');
      const pairs = [...n.matchAll(new RegExp(`(?<!\\d)\\d{1,2}\\s*(?:من\\s*)?(?:${names})`, 'gu'))];
      if (pairs.length === 2 && pairs[1].index! > pairs[0].index!) n = `${n.slice(0, pairs[1].index)} الى ${n.slice(pairs[1].index)}`;
      // 26 Dec 2026: two numeric dates («28/12 - 30/12», «14\1 15\1»)
      const num = [...n.matchAll(/(?<!\d)\d{1,2}\s*\/\s*\d{1,2}(?:\s*\/\s*\d{2,4})?(?!\d)/g)];
      if (!pairs.length && num.length === 2) n = `${n.slice(0, num[1].index).replace(/[-–—/]\s*$/, '')} الى ${n.slice(num[1].index)}`;
    }
    const sp = DEP_SPLIT.exec(n);
    if (sp) {
      arr = n.slice(0, sp.index).trim();
      dep = n.slice(sp.index + sp[0].length).trim();
      // the month of the departure applies to a bare arrival day («من 20 إلى 22 ديسمبر»)
      if (/^\D*\d{1,2}\D*$/.test(arr) && !findName(arr, G_MONTHS) && !findName(arr, H_MONTHS, false) && !findName(arr, WEEKDAYS)) {
        const m = monthOfDeparture(arr, dep);
        arr = m !== arr ? m : `يوم ${arr.replace(/[^\d]/g, '')}`;
      }
      if (/^\d{1,2}$/.test(dep)) dep = `يوم ${dep}`;
    } else arr = all;
  }
  [arr, dep] = sameOrder(arr, dep);
  // 29 Dec 2026 (c222240f «٣١ حضور، مغادرة ١ شهر»): the departure's «١ شهر» is the first of the month, never a month's length
  const dm = /^(\d{1,2})\s*(?:ال)?شهر$/.exec(wordsToDigits(normalize(dep)));
  if (dm && arr) dep = `يوم ${dm[1]}`;
  const months = dm && arr ? null : readMonths(phrase || arr);
  // («يوم الجمعة كاملة» — the arrival's own field holds only «يوم الجمعة»)
  const written = readNights(`${arr} ${dep} ${all}`);
  let nightsStated = !dep && FULL_DAY.test(wordsToDigits(normalize(phrase))) && (written ?? 1) === 1 ? 1 : inp.nights && inp.nights > 0 && inp.nights <= 60 ? inp.nights : written;
  // «شهر» → 30 nights until the arrival is known, then the same day of the next month
  if (months && !(nightsStated && nightsStated > 1 && nightsStated !== 30 * months)) nightsStated = 30 * months;
  let a = arr ? readOne(arr, today, null, hour) : null;
  // 26 Dec 2026: «١٢/٢٨» read by the model as 16 nights — only nights the guest wrote count beside it
  if (a?.confirm === 'month_day') nightsStated = readNights(`${arr} ${dep} ${all}`);
  // 26 Dec 2026 (598d0dd8 — 14 January given, then "Thursday evening to Friday evening" read as 31 December): a weekday alone
  // means the date already given when they agree, else the first such weekday from that date on — never the coming one
  const noted = prev?.check_in ?? prev?.noted ?? prev?.heard ?? null;
  if (a?.iso && a.weekday !== undefined && noted && noted >= today) {
    const same = weekdayOf(noted) === a.weekday;
    a = { ...a, iso: same ? noted : addDaysIso(noted, (a.weekday - weekdayOf(noted) + 7) % 7) };
  }
  const read: StayRead = { ...none, nights: nightsStated ?? null };
  if (!a && !dep) {
    // nights alone change the stay of the draft («ليلتين بدل ليلة»); words we cannot read are asked about, never guessed
    if (nightsStated && (prev?.check_in ?? prev?.noted)) return withNights(String(prev!.check_in ?? prev!.noted), nightsStated, today);
    return arr && !nightsStated ? { ...read, status: 'ambiguous', why: 'unreadable' } : read;
  }
  if (a?.hijri) read.hijri = true;
  if (a?.relative) read.relative = true;
  if (a && !a.iso) {
    if (a.past) return { ...read, status: 'past', candidates: [a.past], why: 'past' };
    if (a.week) return { ...read, status: 'ambiguous', candidates: [a.week], why: 'week' };
    return { ...read, status: 'ambiguous', candidates: [], why: a.confirm ?? 'unclear' };
  }
  let ci = a?.iso ?? prev?.check_in ?? null;
  // 26 Dec 2026 (3cd67b52): the departure alone («المغادرة 15 يناير») after an arrival given a message earlier — one stay
  if (!ci && dep) {
    const from = prev?.noted ?? prev?.heard ?? null;
    const d = from && from >= today ? readOne(dep, today, from) : null;
    if (from && d?.iso && d.iso > from && nightsOf(from, d.iso) <= 60) ci = from;
  }
  let co: string | null = null;
  let depAlt: string | null = null;
  // 29 Dec 2026 (6be43f3c): in and out the same day («والخروج نفس اليوم», the same date twice) — no order to ask about: we book by the night
  if (ci && dep && /(?:^|\s)(?:ب?نفس|في نفس)\s+(?:ال)?(?:يوم|تاريخ)(?=\s|$)|\bsame\s+(?:day|date)\b/i.test(normalize(dep))) return { ...read, check_in: ci, check_out: ci, status: 'order', candidates: [ci, ci], why: 'same_day' };
  if (dep && ci) {
    const d = readOne(dep, today, ci);
    if (d?.relative) read.relative = true;
    if (d?.confirm === 'weekday_mismatch') depAlt = d.alt?.[0] ?? null;
    if (d?.iso) co = d.iso;
    else if (d?.past) return { ...read, check_in: ci, status: 'order', candidates: [ci, d.past], why: 'order' };
  }
  // 7 Dec 2026: an arrival read in the other order («12/10» → 10 Dec) whose departure only fits day/month («15/10»): the
  // guest wrote day/month — both dates in that order
  if (a?.confirm === 'dm_order' && a.alt?.[0] && dep) {
    const d2 = readOne(dep, today, a.alt[0]);
    if (d2?.iso && d2.iso > a.alt[0] && nightsOf(a.alt[0], d2.iso) <= 60 && (!co || co <= ci! || nightsOf(ci!, co) > 60)) {
      const n = nightsOf(a.alt[0], d2.iso);
      // (the review of 29 Dec 2026 — «2/4 to 20/4»: a long stay is confirmed on this path too)
      return { ...read, ...(n > LONG_STAY_NIGHTS ? { status: 'confirm' as const, candidates: [a.alt[0], d2.iso], why: 'long_stay' as const } : { status: 'exact' as const }), check_in: a.alt[0], check_out: d2.iso, nights: n };
    }
  }
  if (!co && a?.until && !nightsStated) co = a.until;
  if (!co && ci && months && nightsStated === 30 * months) {
    co = addMonthsIso(ci, months);
    nightsStated = nightsOf(ci, co);
    read.nights = nightsStated;
  }
  if (!co && ci && nightsStated) co = addDaysIso(ci, nightsStated);
  // 26 Dec 2026 (3cd67b52): the nights given before the date («ليلة واحدة», then «14\1») complete the stay
  if (!co && ci && a?.iso && !prev?.check_in && prev?.nights && prev.nights > 0 && prev.nights <= 60) co = addDaysIso(ci, prev.nights);
  // a new arrival alone keeps the stay's length of the draft it corrects
  if (!co && ci && a?.iso && prev?.check_in && prev?.check_out && prev.check_in !== ci) co = addDaysIso(ci, Math.max(1, nightsOf(prev.check_in, prev.check_out)));
  if (!co && ci && !a?.iso && prev?.check_out && prev.check_out > ci) co = prev.check_out;
  // a bare departure day that fell into the next month far after the arrival («يوم 20 … يوم 19»): asked, never 30 nights
  // (29 Dec 2026, 0ac83021 — «1-4-2027 … 1-5-2027»: a departure written with its own month is no bare day)
  if (ci && co && dep && !namesMonth(dep) && nightsOf(ci, co) > 27) {
    return { ...read, check_in: ci, check_out: co, status: 'order', candidates: [ci, co], why: 'order' };
  }
  if (ci && co && co <= ci) return { ...read, check_in: ci, check_out: co, status: 'order', candidates: [ci, co], why: co === ci ? 'same_day' : 'order' };
  if (ci && co && nightsOf(ci, co) > 60) return { ...read, status: 'ambiguous', candidates: [ci, co], why: 'too_long' };
  const out: StayRead = { ...read, check_in: ci, check_out: co, nights: ci && co ? nightsOf(ci, co) : nightsStated ?? null };
  // 30 Nov 2026: «الليلة» / "now" between 00:00 and 06:00 — asked (copy.md §2.3 «dates_night»), the stay shown as pending
  if (a?.confirm === 'night') return { ...out, status: 'confirm', candidates: [ci!, ...(co ? [co] : [])], why: 'night' };
  // H11: a Hijri / Gregorian reading of the same day — the two arrival dates to choose from (the departure waits)
  if (a?.confirm === 'dm_order') return { ...out, status: 'confirm', candidates: [ci!, ...(a.alt ?? [])], why: 'dm_order' };
  if (a?.confirm === 'calendar') return { ...out, check_out: null, nights: nightsStated ?? null, status: 'confirm', candidates: [ci!, ...(a.alt ?? [])], why: 'calendar' };
  // 1 Jan 2027 (Ahmed): a written date and a weekday that contradict each other — asked once, both days offered, the written one first
  if (ci && ((a?.confirm === 'weekday_mismatch' && a.alt?.[0]) || depAlt)) {
    const other = a?.confirm === 'weekday_mismatch' ? a.alt?.[0] ?? null : null;
    const ci2 = other ?? ci;
    const co2 = depAlt && depAlt > ci2 ? depAlt : other && co ? (dep ? (co > ci2 ? co : null) : addDaysIso(ci2, nightsOf(ci, co))) : co;
    const days = other ? [ci, ci2] : co && co2 && co2 !== co ? [co, co2] : null;
    if (days) return { ...out, status: 'confirm', candidates: days, why: 'weekday_mismatch', pairs: [{ check_in: ci, check_out: co }, { check_in: ci2, check_out: co2 }] };
  }
  if (a?.confirm) return { ...out, status: 'confirm', candidates: [ci!, ...(co ? [co] : []), ...(a.alt ?? [])], why: a.confirm };
  // two days joined by «و» («5 و 6 يناير») — the arrival and the departure, or two nights: asked back
  if (ci && co && two) return { ...out, status: 'confirm', candidates: [ci, co], why: 'two_days' };
  // 29 Dec 2026 (Ahmed): an unusually long stay is confirmed with the guest before any price
  if (ci && co && nightsOf(ci, co) > LONG_STAY_NIGHTS) return { ...out, status: 'confirm', candidates: [ci, co], why: 'long_stay' };
  // 30 Nov 2026: both dates known and read from relative words — confirmed with the guest before a booking (copy.md §2.1)
  if (ci && co && out.relative) return { ...out, status: 'confirm', candidates: [ci, co], why: 'relative' };
  return { ...out, status: ci ? 'exact' : 'none' };
}

/** 1 Jan 2027 (Ahmed): the dates the guest WROTE in a message (a day with its month, or a day number right beside a weekday), in order, each
 *  with the weekday written next to it */
function writtenDates(text: string, today: string): { words: string; weekday: number | null; at: number }[] {
  const s = wordsToDigits(normalize(text));
  const wd = WEEKDAYS.map(([w]) => w).join('|');
  const date = `(?:\\d{4}\\s*[/-]\\s*\\d{1,2}\\s*[/-]\\s*\\d{1,2}|\\d{1,2}\\s*[/-]\\s*\\d{1,2}\\s*[/-]\\s*\\d{2,4}|\\d{1,2}\\s*/\\s*\\d{1,2}|\\d{1,2}\\s*(?:من\\s+|of\\s+)?(?:شهر\\s*)?(?:${MONTH_WORDS})(?![\\p{L}])(?:\\s*20\\d\\d)?|(?:${MONTH_WORDS})\\s*\\d{1,2}|\\d{1,2}\\s*(?:من\\s+)?شهر\\s*\\d{1,2})`;
  const near = '\\s*(?:الموافق|الموافقه|بتاريخ|تاريخ|يوم|[-–—]|the)?\\s*';
  const found: { words: string; weekday: number | null; at: number }[] = [];
  const re = rx(`(?:(?<![\\p{L}\\d])(?:[وبلف]|لل)?(${wd})(?![\\p{L}])${near})?(?<![\\d/-])(${date})(?![\\d/])(?:\\s*(?:يوم\\s*)?(${wd})(?![\\p{L}]))?`);
  for (const m of s.matchAll(re)) {
    // (a weekday after the date belongs to it only when no weekday stands before it)
    const w = m[1] ?? m[3] ?? null;
    found.push({ words: `${w ? `${w} ` : ''}${m[2]}`, weekday: w ? findName(w, WEEKDAYS, false)?.v ?? null : null, at: m.index! });
  }
  // («الاحد 10 الى الثلاثاء 12 يناير»: the first day without its month)
  const bare = rx(`(?<![\\p{L}\\d])(?:[وبلف]|لل)?(${wd})(?![\\p{L}])${near}(\\d{1,2})(?!\\d|\\s*(?:[/:-]\\s*\\d|:|اشخاص|شخص|بالغ|ليالي|ليال|ليله|غرف|غرفه|اطفال|طفل|nights?|people|adults?|rooms?|am|pm))`);
  for (const m of s.matchAll(bare)) if (Number(m[2]) >= 1 && Number(m[2]) <= 31 && !found.some((x) => x.at === m.index)) found.push({ words: `${m[1]} ${m[2]}`, weekday: findName(m[1], WEEKDAYS, false)?.v ?? null, at: m.index! });
  return found.sort((x, y) => x.at - y.at).filter((x) => !!readOne(x.words, today)?.iso);
}
/** «من الاحد الى الثلاثاء 10/1 الى 12/1»: two weekdays, then their two dates → each date beside its own weekday */
export function pairRange(text: string): string {
  const s = ` ${wordsToDigits(normalize(text))} `;
  const wd = WEEKDAYS.map(([w]) => w).join('|');
  const to = '\\s*(?:و\\s*)?(?:الي|الى|حتى|لين|لغايه|to|until|till|[-–—])\\s*(?:يوم\\s*)?';
  const day = `\\d{1,2}(?:\\s*[/-]\\s*\\d{1,2}(?:\\s*[/-]\\s*\\d{2,4})?|\\s*(?:من\\s+)?(?:${MONTH_WORDS}))?(?![\\p{L}\\d])`;
  const m = rx(`(?<![\\p{L}])(?:[وبلف]|لل)?(${wd})${to}(${wd})\\s*(?:الموافق|بتاريخ|تاريخ|يوم|من|from)?\\s*(${day})${to}(${day})`, 'u').exec(s);
  return m ? `${s.slice(0, m.index)} ${m[1]} ${m[3]} الى ${m[2]} ${m[4]} ${s.slice(m.index + m[0].length)}`.replace(/\s+/g, ' ').trim() : text;
}
/** 1 Jan 2027 (Ahmed — the number was lost on its way to the model and «يوم الاحد» alone was read): a weekday the understanding returns
 *  without its number is completed with the date the guest wrote — the date always wins over the weekday */
export function completeDates<U extends { arrival_text?: string | null; departure_text?: string | null; dates_text?: string | null }>(u: U, texts: string[] | null, today: string): U {
  const dayOnly = (x: string | null | undefined): boolean => !!x && !/\d/.test(wordsToDigits(normalize(x))) && !!findName(normalize(x), WEEKDAYS);
  if (![u.arrival_text, u.departure_text, u.dates_text].some(dayOnly)) return u;
  const text = texts?.length ? texts.join('\n') : String(u.dates_text ?? '');
  const w = writtenDates(text, today);
  const day = (x: string | null | undefined) => (x ? findName(normalize(x), WEEKDAYS)?.v ?? null : null);
  let arr = u.arrival_text;
  let dep = u.departure_text;
  if (!w.length) return u;
  const take = (x: string | null | undefined, list: typeof w) => list.find((k) => k.weekday !== null && k.weekday === day(x)) ?? null;
  const used = new Set<number>();
  if (dayOnly(arr)) {
    const m = take(arr, w) ?? w[0];
    used.add(m.at);
    arr = m.weekday !== null ? m.words : `${arr} ${m.words}`;
  }
  if (dayOnly(dep)) {
    const left = w.filter((k) => !used.has(k.at));
    const m = take(dep, left) ?? left[0] ?? null;
    if (m) dep = m.weekday !== null ? m.words : `${dep} ${m.words}`;
  }
  if (arr !== u.arrival_text || dep !== u.departure_text) return { ...u, arrival_text: arr, departure_text: dep };
  // the weekday only in the whole phrase: the guest's own message is read instead
  return !arr && !dep && dayOnly(u.dates_text) ? { ...u, dates_text: text } : u;
}

/** the words of a date that carry their own month: a name, «شهر N» or a day/month in numbers */
const namesMonth = (raw: string): boolean => {
  const s = wordsToDigits(normalize(raw));
  return !!findName(s, G_MONTHS) || !!findName(s, H_MONTHS, false) || /(?:شهر|الشهر)\s*\d{1,2}(?!\d)/.test(s) || /(?<!\d)\d{1,2}\s*[/-]\s*(?:0?[1-9]|1[0-2])(?!\d)/.test(s);
};
/** a bare arrival day («20», «يوم 2») before a departure that names a month («22 ديسمبر») → the arrival in that month */
const monthOfDeparture = (arr: string, dep: string): string => {
  const a = wordsToDigits(normalize(arr));
  const day = /^\D*(\d{1,2})\D*$/.exec(a);
  if (!day || findName(a, G_MONTHS) || findName(a, H_MONTHS, false) || findName(a, WEEKDAYS) || /شهر|month/.test(a)) return arr;
  const d = wordsToDigits(normalize(dep));
  const dd = /(\d{1,2})/.exec(d);
  const m = findName(d, G_MONTHS) ?? findName(d, H_MONTHS, false);
  // («من 28 إلى 3 يناير»: the arrival is in the month before — left to the bare day's own rule)
  if (!m || (dd && Number(dd[1]) <= Number(day[1]))) return arr;
  return `${day[1]} ${d.slice(m.at, m.at + m.len)}`;
};

function withNights(ci: string, n: number, today: string): StayRead {
  const co = addDaysIso(ci, n);
  if (ci >= today && n > LONG_STAY_NIGHTS) return { status: 'confirm', check_in: ci, check_out: co, nights: n, candidates: [ci, co], why: 'long_stay', hijri: false };
  return { status: ci >= today ? 'exact' : 'past', check_in: ci >= today ? ci : null, check_out: ci >= today ? co : null, nights: n, candidates: ci >= today ? [] : [ci], why: ci >= today ? null : 'past', hijri: false };
}

// ── the clock (30 Nov 2026): the current Riyadh date, time and weekday for the model, in Arabic and English ──
const AR_WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const EN_WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export interface RiyadhClock { date: string; time: string; hour: number; weekday_ar: string; weekday_en: string }
/** the wall clock in Asia/Riyadh (UTC+3, no daylight saving) */
export function riyadhClock(at: Date | number | string = Date.now()): RiyadhClock {
  const t = new Date(typeof at === 'string' ? Date.parse(at) : at).getTime() + 3 * 3600_000;
  const d = new Date(t);
  const date = d.toISOString().slice(0, 10);
  const wd = d.getUTCDay();
  return { date, time: d.toISOString().slice(11, 16), hour: d.getUTCHours(), weekday_ar: AR_WEEKDAYS[wd], weekday_en: EN_WEEKDAYS[wd] };
}
/** the hour that counts for «الليلة» / "now": the clock's when its date is the turn's today, else none (a replay or a fixed
 *  test date never meets the night question by accident) */
export const hourFor = (today: string, at: Date | number | string = Date.now()): number | null => {
  const c = riyadhClock(at);
  return c.date === today ? c.hour : null;
};
/** the line every model call gets: «NOW (Asia/Riyadh): 2026-11-30 05:12, Monday / الاثنين» — the date of the turn (today)
 *  with its weekday; the time only when the clock agrees with that date */
export function nowLine(today: string, at: Date | number | string = Date.now()): string {
  const c = riyadhClock(at);
  const wd = new Date(`${today}T00:00:00Z`).getUTCDay();
  return `NOW (Asia/Riyadh): ${today}${c.date === today ? ` ${c.time}` : ''}, ${EN_WEEKDAYS[wd]} / ${AR_WEEKDAYS[wd]}`;
}

/** 26 Dec 2026: the day a guest named earlier in the conversation, newest first — a day with its month only («14 يناير»,
 *  «14/1», "14 January"), never a weekday, a bare day or «بكرة»; read with today's rules, so a past one never counts */
export function notedDate(texts: string[], today: string): string | null {
  for (const raw of texts) {
    const s = wordsToDigits(normalize(raw));
    if (!s || !(findName(s, G_MONTHS) || findName(s, H_MONTHS, false) || /(?<!\d)\d{1,2}\s*\/\s*\d{1,2}(?!\d)/.test(s))) continue;
    const r = resolveStay({ arrival_text: null, departure_text: null, dates_text: raw, nights: null }, today);
    if (r.check_in && r.check_in >= today && !r.relative && (r.status === 'exact' || (r.status === 'confirm' && r.why !== 'dm_order' && r.why !== 'calendar' && r.why !== 'month_start'))) return r.check_in;
  }
  return null;
}

/** 26 Dec 2026: a month named with no day («في يناير», «شهر ١», "in January") — its first day, today for the running month (for the
 *  prices of an occasion, never for a stay). Null when a day is named or no month is */
export function monthNamed(texts: string[], today: string): string | null {
  for (const raw of texts) {
    const s = wordsToDigits(normalize(raw));
    const m = /(?:^|\s)(?:في|ب|بشهر|شهر|خلال|اول|اخر|نهايه|بدايه|منتصف|لشهر|ل|in|for|during|early|mid|late|next|of|this)\s*(?:شهر\s*)?(\p{L}{3,}|\d{1,2})(?=$|[\s،,.؟?!])/giu;
    for (const x of s.matchAll(m)) {
      const w = x[1];
      const n = /^\d/.test(w) ? (/شهر/.test(x[0]) ? Number(w) : 0) : findName(w, G_MONTHS)?.v ?? 0;
      if (n < 1 || n > 12) continue;
      if (/^\p{L}/u.test(w) && new RegExp(`\\d{1,2}\\s*(?:من\\s*)?(?:شهر\\s*)?${w}|${w}\\s*\\d{1,2}(?!\\d)`, 'u').test(s)) continue;
      const y = Number(today.slice(0, 4)) + (n < Number(today.slice(5, 7)) ? 1 : 0);
      const first = `${y}-${String(n).padStart(2, '0')}-01`;
      return first < today ? today : first;
    }
  }
  return null;
}

/** the review of 7 Dec 2026 (ec38c6c4 — two stays in one conversation, one recorded): two or more separate stays in the
 *  guest's words — each line / part read on its own; only complete, non-overlapping stays count; a correction («لا، قصدي…»)
 *  is never two stays */
export function multiStays(text: string, today: string): { check_in: string; check_out: string }[] | null {
  const n = normalize(text);
  if (/(?:^|\s)(?:لا|قصدي|اقصد|عفوا|بدل|بالغلط|غلط|sorry|i mean|actually|correction)(?=\s|$)/u.test(n)) return null;
  const parts = text.split(/\n+|،|؛|;|\s(?:ثم|وبعدين|وبعدها|بعدها|وبعد ذلك|then|and then|after that)\s|\s+و(?=من\s)|\s+and(?=\s+from\s)/u)
    .map((x) => String(x ?? '').trim()).filter(Boolean);
  if (parts.length < 2) return null;
  const found: { check_in: string; check_out: string }[] = [];
  for (const part of parts) {
    const r = resolveStay({ arrival_text: null, departure_text: null, dates_text: part, nights: null }, today);
    if (r.check_in && r.check_out && (r.status === 'exact' || (r.status === 'confirm' && r.why === 'relative'))) {
      if (!found.some((f) => f.check_in === r.check_in && f.check_out === r.check_out)) found.push({ check_in: r.check_in, check_out: r.check_out });
    }
  }
  found.sort((a, b) => a.check_in.localeCompare(b.check_in));
  for (let i = 1; i < found.length; i++) if (found[i].check_in < found[i - 1].check_out) return null;
  return found.length >= 2 ? found : null;
}
