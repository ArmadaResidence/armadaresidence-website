/**
 * Guest Hub — the live review of 1–2 Jan 2027 (Ahmed — DECISIONS.md 2027-01-02 «live review fixes + extension quotes»): what a guest's
 * own words ask for, read by code only. Pure functions, no I/O:
 *   - the ads' prefilled text is never the guest's wording, nor the language of the conversation (ownWords, turnLanguage);
 *   - a request for a person, a lost item, an extension, an arrival time, «لم أحجز», a question about the contract link;
 *   - a vague period («نهاية الأسبوع») and the night shown as its example; «في الليلة» is per night, never tonight;
 *   - the room types named in one question.
 * Every regular expression reads the normalised Arabic of dates.ts (ة→ه, أإآ→ا, ى→ي).
 */
import { addDaysIso, normalize, resolveStay, wordsToDigits } from './dates.ts';
import { adsPrefill, scriptLang } from './context.ts';
import { readMsId } from './lang.ts';

type Lang = 'ar' | 'en' | 'ms' | 'id';
const words = (s: string): number => s.split(/\s+/).filter((x) => /\p{L}/u.test(x)).length;

// ── the guest's own words ──
/** the turn without the ads' prefilled message when the guest wrote anything else beside it */
const GREETS_ONLY = /^(?:ال)?(?:سلام(?: عليكم(?: ورحمه الله(?: وبركاته)?)?)?|هلا|مرحبا|اهلا|صباح الخير|مساء الخير|hi|hello|hey|salam|assalamu ?alaikum|selamat \w+|halo)[\s.،!؟?]*$/i;
export function ownWords(texts: string[]): { texts: string[]; own: string[]; prefill: boolean } {
  const lines = texts.map((x) => x.split('\n').filter((l) => !adsPrefill([l.trim()])).join('\n').trim());
  const prefill = texts.some((x, i) => x.trim() !== lines[i] && x.split('\n').some((l) => adsPrefill([l.trim()])));
  const own = lines.filter((x) => x);
  // (a greeting beside it leaves the ad's question to be answered; the language is the greeting's all the same)
  return prefill && own.some((x) => !GREETS_ONLY.test(normalize(x))) ? { texts: own, own, prefill: true } : { texts, own: prefill ? own : texts, prefill };
}

// ── the language ──
const THANKS = /\b(?:thank(?:s| you)(?: (?:so|very) much| a lot)?|no problem|see you(?: soon)?)\b/gi;
const EN_MARK = /\b(?:i|i'm|i'd|i've|we|we're|you|your|my|our|me|us|it|is|are|am|was|do|does|did|can|could|will|would|should|want|need|have|has|had|how|what|where|when|which|who|why|there|send|show|give|tell|looking|like|book me|let|prices?|rates?|cost)\b/i;
const AR_MARK = /(?:^|\s)و?(?:هل|كم|بكم|وين|فين|اين|متي|كيف|ايش|وش|شو|ماذا|لماذا|ليش|ليه|ابغي|ابغا|ابي|اريد|نريد|نبغي|نبي|ودي|بدي|عايز|محتاج|احتاج|نحتاج|ممكن|عندكم|عندي|لديكم|لدي|انا|احنا|نحن|يوجد|فيه|ارسل|ارسلو|ارسلوا|اعطني|عطني|اعطوني|تقدر|تقدرون|اقدر|كان|هذا|هذي|هذه|لو سمحت)(?=\s|$)/;
const MSID_MARK = /(?<![\p{L}-])(?:saya|kami|anda|awak|kamu|nak|mahu|mau|ingin|boleh|bisa|berapa|adakah|apakah|ada|bila|kapan|di mana|dimana|macam mana|bagaimana|gimana|tolong|perlukan|butuh|kenapa|kalau|hantar|kirim)(?![\p{L}-])/iu;
/** a whole sentence in the language its words are in — never digits, «2 adults 2 children», ok / yes / no, a room's name or a date */
export function fullSentence(text: string, lang: Lang): boolean {
  const t = String(text ?? '').replace(/https?:\/\/\S+|www\.\S+|\S+@\S+|\bAR-\d{8}-[A-Z0-9]+\b/gi, ' ').replace(/[’‘`]/g, "'").replace(THANKS, ' ');
  if (lang === 'ar') return AR_MARK.test(normalize(t)) && words(normalize(t)) >= 2;
  return words(t) >= 3 && (lang === 'en' ? EN_MARK : MSID_MARK).test(t);
}
/**
 * the language of this turn: the guest's own words set it (never the ads' text); once set, a short reply keeps it and only a whole
 * sentence in another language changes it. `spoken`: the guest already wrote something of their own in this conversation.
 * null = the words say nothing (the conversation's language stands)
 */
export function turnLanguage(texts: string[], current: Lang, spoken: boolean): { script: 'ar' | 'en' | null; keep: boolean } {
  const script = scriptLang(texts);
  if (!spoken || !script) return { script, keep: spoken };
  const same = current === 'ar' ? script === 'ar' : script === 'en';
  // (Malay and Indonesian are Latin too: which of the three is lang.ts's own reading, once the message is a sentence)
  const last = [...texts].reverse().find((x) => /\p{L}/u.test(x)) ?? '';
  const sentence = script === 'ar' ? texts.some((x) => fullSentence(x, 'ar')) : texts.some((x) => fullSentence(x, 'en') || fullSentence(x, 'ms'));
  if (current === 'ms' || current === 'id') return sentence || script === 'ar' ? { script: sentence ? script : null, keep: !sentence } : { script: null, keep: true };
  if (same) {
    // an English conversation that turns to Malay or Indonesian: the same script — only a sentence of theirs changes it
    const r = readMsId([last]);
    return { script, keep: script === 'en' && r.ms + r.id + r.common > r.en ? !sentence : true };
  }
  return sentence ? { script, keep: false } : { script: null, keep: true };
}

// ── a person asked for ──
const STAFF_AR = /(?:^|\s)(?:ابغي|ابغا|ابي|اريد|نبغي|نبي|ودي|بدي|عايز|محتاج|ممكن|حولني|حولوني|حولوا|وصلني|وصلوني|كلمني|كلموني|يكلمني|يتواصل|خلي|خلو|اكلم|نكلم|اتكلم|نتكلم|التكلم|اتحدث|التحدث|تحدث|اتواصل|التواصل|تواصل|رد من|طلب)(?:\s+(?:ل|مع|علي|الي|احد|اكلم|اتكلم|اتحدث|التحدث|اتواصل|التواصل|يكلمني|معي|معاي|من|رد|عن طريق)){0,3}\s+(?:ل|ب|مع\s+)?(?:ال)?(?:موظف|موظفه|موظفين|موظفي|موظفكم|انسان|بشر|شخص حقيقي|خدمه العملاء|مسؤول|مسوول)(?=\s|$|[.،!؟?])/;
const STAFF_SHORT = /^(?:ال)?(?:موظف|موظفه|خدمه العملاء|رد بشري|موظف لو سمحت|موظف من فضلك)$/;
const STAFF_EN = /\b(?:talk|speak|chat|connect(?: me)?|transfer me|put me (?:through|on)|get me|contact)\s+(?:directly\s+)?(?:to|with)?\s*(?:an?|the|your|some|any)?\s*(?:real\s+|live\s+|human\s+|actual\s+)?(?:staff(?: member)?|person|human|agent|representative|employee|someone|somebody|team member|customer (?:service|care))\b|\b(?:i (?:want|need)|can i (?:have|get)) (?:an?|the)\s+(?:real |live |human )?(?:agent|human|staff member|representative)\b/i;
const STAFF_MSID = /(?<![\p{L}])(?:cakap|bercakap|bicara|berbicara|hubungi|hubungkan|sambungkan|ngobrol)\s+(?:saya\s+)?(?:dengan|ke|kepada|sama)?\s*(?:kakitangan|staf|staff|petugas|karyawan|resepsionis|orang|manusia|cs)(?![\p{L}])/iu;
/** «أبغى موظف»، «التحدث مع موظف»، "talk to staff" — said anywhere in the turn, it is the turn's request */
export const asksStaff = (texts: string[]): boolean => texts.some((x) => {
  const t = normalize(x).replace(/\s+/g, ' ').trim();
  return STAFF_AR.test(t) || STAFF_SHORT.test(t) || STAFF_EN.test(x) || STAFF_MSID.test(x);
});

// ── per night ──
const PER_NIGHT = /(?:^|\s)(?:(?:في|ف|ب|بال|كل|عن|علي)\s*(?:ال)?ليله(?:\s+(?:ال)?واحده)?|لليله(?:\s+(?:ال)?واحده)?|ل\s+ليله)(?=\s|$|[.،!؟?])/;
const TONIGHT = /(?:^|\s)(?:ابغي|ابغا|ابي|اريد|نبغي|نبي|ودي|بدي|احجز|نحجز|حجز|وصول|نوصل|اوصل|متوفر|متاح|فاضي|غرفه|غرف|جناح)\s+(?:لنا\s+|لي\s+)?الليله(?=\s|$|[.،!؟?])|الليله\s*(?:هذي|هذه|هاذي|دي|ذي)|هالليله|\btonight\b/i;
const PRICE_AR = /سعر|اسعار|(?:^|\s)و?(?:بكم|بكام|بقديش|كم)(?=\s|$)|تكلف|price|cost|how much|\brates?\b/i;
/** a price question whose «في الليلة / ف الليله / لليلة / per night» means per night — no stay tonight is asked */
export const perNight = (texts: string[]): boolean => {
  const t = texts.map((x) => normalize(x)).join(' \n ');
  return PRICE_AR.test(t) && (PER_NIGHT.test(t) || /\bper night\b|\ba night\b|\bnightly\b|\b(?:each|every) night\b/i.test(texts.join(' '))) && !TONIGHT.test(t);
};

// ── a vague period ──
export type Period = 'weekend' | 'midweek' | 'week';
const weekday = (iso: string): number => new Date(`${iso}T00:00:00Z`).getUTCDay();
const nextDay = (from: string, wd: number): string => addDaysIso(from, (wd - weekday(from) + 7) % 7);
/** the one night shown as the example (Ahmed, 2 Jan 2027): the weekend → the next Friday night from tomorrow on, midweek → the next
 *  Tuesday night from tomorrow on, next week → the Tuesday night of the coming week (weeks start on Sunday) */
export function exampleNight(period: Period, today: string): string {
  const tomorrow = addDaysIso(today, 1);
  if (period === 'weekend') return nextDay(tomorrow, 5);
  if (period === 'midweek') return nextDay(tomorrow, 2);
  return addDaysIso(nextDay(tomorrow, 0), 2);
}
/** the vague period the dates' reading ended in — never when the guest also gave a day */
export function vaguePeriod(read: { why?: string | null; status?: string } | null | undefined): Period | null {
  const w = read?.why ?? null;
  return (w === 'weekend' || w === 'midweek' || w === 'week') && read?.status !== 'exact' ? w : null;
}

// ── the room types of one question ──
const ONE_BED = /غرفه\s+(?:نوم\s+)?و\s*صاله|(?:^|\s)(?:ال)?جناح\s+ب?غرفه(?=\s|$)|\bone[- ]bed(?:room)?s?\b|\b1[- ]?bed(?:room)?s?\b/i;
const TWO_BED = /غرفتين\s+(?:نوم\s+)?و\s*صاله|غرفتي\s+نوم|\btwo[- ]bed(?:room)?s?\b|\b2[- ]?bed(?:room)?s?\b/i;
// «وبكم الغرفتين» beside «غرفة وصالة»: the suite with two bedrooms, never two rooms
const TWO_AFTER = /(?:^|\s)(?:و|ب|وب)?(?:ال)?غرفتين(?=\s|$|[.،!؟?])/;
const KING = /كينج|كنج|\bking\b/i;
const TWIN = /توام|تؤام|سريرين|\btwin\b/i;
const STUDIO = /استديو|ستوديو|استوديو|\bstudio\b/i;
/** every room type the guest names in this turn, as the keys of the dashboard — two or more, else null (one type is the understanding's) */
export function namedTypes(texts: string[], keys: string[]): string[] | null {
  const t = texts.map((x) => normalize(x)).join(' ').replace(/[^\p{L}\p{N}\s-]/gu, ' ').replace(/\s+/g, ' ');
  const plain = (k: string) => !/accessible|jacuzzi|balcony|terrace|view/.test(k);
  const pick = (re: RegExp): string[] => keys.filter((k) => re.test(k) && plain(k));
  const out: string[] = [];
  const add = (ks: string[]) => { for (const k of ks) if (!out.includes(k)) out.push(k); };
  const one = ONE_BED.test(t);
  const two = TWO_BED.test(t) || (one && TWO_AFTER.test(t.replace(/غرفتين\s+و\s*صاله/g, ' ')));
  if (KING.test(t)) add(pick(/^king-room/));
  if (TWIN.test(t)) add(pick(/^twin/));
  if (STUDIO.test(t)) add(keys.filter((k) => /studio/.test(k) && !/accessible/.test(k)));
  if (one) add(pick(/^one-bedroom/));
  if (two) add(pick(/^two-bedroom/));
  return out.length >= 2 ? out : null;
}

// ── lost items ──
const LOST_AR = /(?:^|\s)(?:و|ف)?(?:نسيت|نسينا|ناسي|ناسيه|ناسين)(?!\s+(?:اقول|اسال|اسالك|اسالكم|اكتب|ارسل|اذكر|اخبر|اخبرك|اضيف|احجز|اغير|اعدل|الغي|ارد|رقم|كلمه|الرقم|الباسورد|اسم|الاسم|موعد|تاريخ|السعر))(?=\s)|(?:^|\s)(?:ضاع|ضاعت|ضايع|ضايعه|ضيعت|ضيعنا|فقدت|فقدنا|مفقود|مفقوده|مفقودات|المفقودات)(?=\s|$)|لو\s+(?:احد\s+)?(?:شاف|شفت|لقي|لقيت|لاقي|حصل|وجد)\S*(?=\s|$).{0,40}(?:ارسل|رسل|خبر|بلغ|كلم|احتفظ|حفظ|امان|عندكم)|(?:هل\s+)?(?:لقيتو|لقيتوا|حصلتو|حصلتوا|وجدتم)\s+(?:لي\s+)?\S+|تركت\s+(?:\S+\s+){0,3}(?:عندكم|في الغرفه|بالغرفه|في الفندق)|خليت\s+(?:\S+\s+){0,3}(?:عندكم|في الغرفه|بالغرفه)/;
const LOST_EN = /\b(?:i|we)(?:'ve| have| think i| might have)?\s+(?:accidentally\s+)?(?:left|forgot|lost|misplaced)\s+(?:my|our|a|an|some|the)\s+(?!hotel|building|booking|reservation|name|password|number|price|key at|keys at)\S+|\bleft\b.{1,40}\b(?:behind|in (?:the|my|our) (?:room|suite|hotel|wardrobe|safe|bathroom))\b|\blost (?:and found|item|items|property)\b|\bleft something\b/i;
const LOST_MSID = /(?<![\p{L}])(?:tertinggal|ketinggalan|kehilangan|barang hilang|tercicir)(?![\p{L}])/iu;
export const lostWords = (texts: string[]): boolean => texts.some((x) => LOST_AR.test(normalize(x)) || LOST_EN.test(x.replace(/[’‘]/g, "'")) || LOST_MSID.test(x));
/** the item in the guest's words: what follows «نسيت» / "left my", else the sentence itself — for the team's note only */
export function lostItem(texts: string[]): string | null {
  for (const x of texts) {
    const m = /(?:نسيت|نسينا|ناسي[ةه]?|ضاعت?(?:\s+(?:مني|علي|لي))?|ضي[ّ]?عت|فقدت|تركت|خليت)\s+([^\n.،,؟?!]{2,80})/u.exec(x)
      ?? /\b(?:left|forgot|lost|misplaced)\s+((?:my|our|an?|some|the)\s+[^\n.,?!]{2,80})/i.exec(x) ?? /(?:tertinggal|ketinggalan|kehilangan)\s+([^\n.,?!]{2,80})/iu.exec(x);
    if (m && !/^(?:عندكم|في|بال|لديكم|هنا|di|at|in)\s*\S*$/iu.test(m[1].trim())) return m[1].replace(/^(?:عندكم|لديكم|هناك|عندك)\s+/u, '').trim().slice(0, 80);
  }
  const said = texts.find((x) => /\p{L}/u.test(x) && !/^\[/.test(x));
  return said ? said.trim().replace(/\s+/g, ' ').slice(0, 80) : null;
}
const ORDINALS = '(?:الارضي|ارضي|الاول|الثاني|الثالث|الرابع|الخامس|السادس|السابع|الثامن|التاسع|العاشر|الاخير)';
/** the floor or the room the guest remembers */
export function placeGiven(texts: string[]): string | null {
  const t = texts.map((x) => wordsToDigits(normalize(x)).replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))).join(' ');
  const raw = texts.map((x) => normalize(x)).join(' ');
  const room = /(?:^|\s)(?:ال)?غرفه\s*(?:رقم(?:ها)?\s*)?[:#]?\s*(\d{2,4})(?!\d)|\b(?:room|bilik|kamar)\s*(?:no\.?|number|nombor|nomor|#)?\s*(\d{2,4})\b/i.exec(t);
  const floor = new RegExp(`(?:الدور|دور|الطابق|طابق)\\s*(?:رقم\\s*)?(${ORDINALS}|\\d{1,2})`).exec(raw) ?? /\b(\d{1,2})(?:st|nd|rd|th)?\s*floor\b|\bfloor\s*(\d{1,2})\b|\b((?:first|second|third|fourth|fifth|sixth|seventh|ground|top)) floor\b|\b(?:tingkat|lantai)\s*(?:ke-?)?(\d{1,2})\b/i.exec(texts.join(' '));
  const parts = [room ? `غرفة ${room[1] ?? room[2]}` : '', floor ? `الدور ${(floor[1] ?? floor[2] ?? floor[3] ?? floor[4] ?? '').trim()}` : ''].filter(Boolean);
  return parts.length ? parts.join('، ') : null;
}
/** the name the booking was under */
export function nameGiven(texts: string[]): string | null {
  for (const x of texts) {
    const m = /(?:باسم|بأسم|بإسم|الاسم|الإسم|اسمي|إسمي|أسمي)\s*[:：]?\s*((?:[\u0621-\u064A]{2,}\s*){1,4})/u.exec(x) ?? /(?:under (?:the name(?: of)?|my name)|name(?: is|:)|booked (?:as|by)|atas nama|nama(?: saya|:)?)\s*:?\s*([A-Za-z][A-Za-z' -]{1,50})/i.exec(x);
    if (!m) continue;
    const stop = /\s+(?:من|في|الي|إلى|الى|وكان|كان|والحجز|الحجز|الدور|الطابق|غرفة|غرفه|رقم|يوم|بتاريخ|تاريخ|from|on|in|room|floor|between|dari|bilik|kamar|tingkat|lantai)(?:\s|$)[\s\S]*$/u;
    const n = m[1].replace(stop, '').trim();
    if (n.length >= 2) return n.slice(0, 60);
  }
  return null;
}
/** the dates of a stay that is over: read backwards from today — never moved to next year */
export function pastStay(input: { arrival_text?: string | null; departure_text?: string | null; dates_text?: string | null } | null, texts: string[], today: string): { check_in: string; check_out: string | null } | null {
  // (read from a day in the past on: the nearest one that puts the stay before today — at most a year back)
  const bases = [-30, -90, -180, -270, -340, -364].map((n) => addDaysIso(today, n));
  const fit = (r: { check_in: string | null; check_out: string | null }) => (r.check_in && r.check_in <= today ? { check_in: r.check_in, check_out: r.check_out && r.check_out > r.check_in && r.check_out <= addDaysIso(today, 1) ? r.check_out : null } : null);
  const named = (s: string | null | undefined) => !!s && /\d/.test(wordsToDigits(normalize(s)));
  const tries = [input && (named(input.arrival_text) || named(input.departure_text) || named(input.dates_text)) ? input : null, ...texts.filter(named).map((x) => ({ dates_text: dateSpan(x) }))];
  for (const x of tries) {
    if (!x) continue;
    const y = x as { arrival_text?: string | null; departure_text?: string | null; dates_text?: string | null };
    for (const from of bases) {
      const r = fit(resolveStay({ arrival_text: y.arrival_text ?? null, departure_text: y.departure_text ?? null, dates_text: y.dates_text ?? null, nights: null }, from));
      if (r) return r;
    }
  }
  return null;
}
/** the part of a message that holds its dates («… من 26 إلى 28 نوفمبر، الدور الخامس») */
function dateSpan(text: string): string {
  const t = wordsToDigits(normalize(text));
  const m = /(?:من\s+|from\s+|dari\s+)?\d{1,2}\s*(?:[/.-]\s*\d{1,2})?(?:[^\d\n،,؛;]{0,24}\d{1,2}(?:\s*[/.-]\s*\d{1,2})?)?(?:\s*\p{L}{3,10})?(?:\s*\d{4})?/u.exec(t);
  return m ? m[0].trim() : t;
}

// ── extending the stay ──
const EXTEND_AR = /(?:^|\s)(?:و|ف|ب|ل|لل)?(?:ال)?(?:تمديد|تمديدات|امدد|نمدد|يمدد|تمدد|تمديدي|بمدد|بنمدد|امد|نمد)(?=\s|$|[.،!؟?])|(?:^|\s)(?:اجلس|نجلس|اقعد|نقعد|ابقي|نبقي|اضيف|نضيف|ازيد|نزيد|ابغي|ابغا|ابي|نبغي|نبي|اريد|نريد)\s+(?:كمان\s+|بعد\s+)?(?:ليله|ليلتين|ليالي|يوم|يومين|\d+ ليالي|\d+ ايام)\s+(?:زياده|زيادة|اضافيه|اضافيتين|اضافي|اضافيين|ثانيه|كمان|اخري)|(?:^|\s)(?:ليله|ليلتين|يوم|يومين)\s+(?:زياده|اضافيه|اضافي|اضافيتين)(?=\s|$)/;
const EXTEND_EN = /\b(?:extend(?:ing|ed)?|extension)\b(?!.{0,20}\b(?:number|phone|dial|cord|cable)\b)|\b(?:stay|need|want)\b.{0,20}\b(?:(?:one|two|three|a|another|\d)\s+)?(?:more|extra|additional) (?:nights?|days?)\b|\b(?:another|an extra|one more) night\b/i;
const EXTEND_MSID = /(?<![\p{L}])(?:lanjutkan|sambung|menyambung|tambah|menambah|perpanjang|memperpanjang|perpanjangan)\b.{0,24}(?:penginapan|menginap|malam|inap|bilik|kamar)/iu;
export const extendWords = (texts: string[]): boolean => texts.some((x) => EXTEND_AR.test(normalize(x)) || EXTEND_EN.test(x) || EXTEND_MSID.test(x));
/** the extra nights named («ليلتين», «3 ليالي», «اليوم فقط» = one) */
export function extraNights(texts: string[], nights: number | null | undefined): number | null {
  if (nights && nights > 0 && nights <= 60) return nights;
  const t = texts.map((x) => wordsToDigits(normalize(x))).join(' ');
  const n = /(?:^|\s)(\d{1,2})\s*(?:ليالي|ليال|ليله|ايام|يوم|nights?|days?|malam|hari)(?=\s|$|[.،!؟?])/i.exec(t) ?? /\b(\d{1,2}) (?:more|extra|additional) (?:nights?|days?)\b/i.exec(t);
  if (n && Number(n[1]) > 0 && Number(n[1]) <= 60) return Number(n[1]);
  if (/(?:^|\s)(?:ليلتين|يومين|ليلتان|يومان)(?=\s|$|[.،!؟?])|\btwo (?:more |extra )?(?:nights|days)\b/i.test(t)) return 2;
  if (/(?:^|\s)(?:ليله|يوم)\s+(?:واحده|واحد|زياده|اضافيه|اضافي|كمان|ثانيه|بس|فقط)(?=\s|$|[.،!؟?])|(?:^|\s)اليوم\s+(?:فقط|بس)(?=\s|$|[.،!؟?])|^(?:ليله|ليله واحده|اليوم)$|\b(?:one|another|an extra|a) (?:more |extra )?night\b|\btonight only\b|\bjust tonight\b/i.test(t.trim())) return 1;
  return null;
}

// ── an arrival time, or on the way ──
const ON_WAY = /(?:^|\s)(?:(?:انا|احنا|حنا)\s+)?(?:في|ب|ف)?\s*(?:ال)?طريق(?:\s+(?:اليكم|لكم|عندكم|الحين|الان))?(?=\s*$|[.،!])|(?:^|\s)(?:جايين|جاي|جاين|قريبين|قربنا|قربت|اقتربنا)(?:\s+(?:لكم|عندكم|بالطريق|في الطريق|الحين|منكم))*(?=\s*$|[.،!])|\bon (?:my|our|the) way\b|\b(?:almost|nearly) there\b|\bdalam perjalanan\b|\botw\b/i;
const ARRIVE = /(?:^|\s)(?:و|س|ب|سن|بن)?(?:اوصل|نوصل|بوصل|بنوصل|واصل|واصلين|ساصل|سنصل|اصل|نصل|وصولي|وصولنا|الوصول|وقت الوصول|موعد الوصول|حضوري|نجي|اجي|بجي|بنجي|نكون عندكم|اكون عندكم)(?=\s|$)|\b(?:i|we)(?:'ll| will| should)?(?: be)? (?:arriv(?:e|ing)|reach(?:ing)?|get(?:ting)? there|come|coming|check(?:ing)? in)\b|\b(?:my |our )?(?:arrival(?: time)?|eta)\b|\barriving\b|\b(?:tiba|sampai)\b/i;
/** the hour written, 0–24 («الساعة 9 مساءً», «9:30م», "around 9pm") — null when none */
export function clockGiven(texts: string[]): { minutes: number; text: string } | null {
  const t = texts.join(' ').replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  const m = /(?:الساعه|ساعه|حوالي|علي|تقريبا|around|at|by|about|approximately|pukul|jam)\s*(?:حوالي\s*|about\s*|around\s*)?(\d{1,2})(?:\s*[:.]\s*(\d{2}))?\s*(صباحا|الصبح|الصباح|صباح|ص|ظهرا|الظهر|عصرا|العصر|مساء|المساء|المغرب|العشاء|الليل|ليلا|بالليل|م|am|pm|a\.m\.?|p\.m\.?|pagi|petang|malam|sore|siang)?(?![\p{L}\d/])/iu.exec(t)
    ?? /(?<![\d/])(\d{1,2})(?:\s*[:.]\s*(\d{2}))?\s*(صباحا|الصبح|صباح|ص|ظهرا|الظهر|عصرا|العصر|مساء|المساء|المغرب|العشاء|الليل|ليلا|بالليل|م|am|pm|a\.m\.?|p\.m\.?|pagi|petang|malam|sore)(?![\p{L}\d/])/iu.exec(t);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  if (h > 24 || min > 59) return null;
  const s = (m[3] ?? '').toLowerCase();
  const pm = /^(?:ظهرا|الظهر|عصرا|العصر|مساء|المساء|المغرب|العشاء|الليل|ليلا|بالليل|م|pm|p\.m\.?|petang|malam|sore|siang)$/.test(s);
  const am = /^(?:صباحا|الصبح|الصباح|صباح|ص|am|a\.m\.?|pagi)$/.test(s);
  if (pm && h < 12) h += 12;
  if (am && h === 12) h = 0;
  // no part of the day: 1 to 11 said of an arrival is the afternoon or the evening
  if (!pm && !am && h >= 1 && h <= 11) h += 12;
  return { minutes: (h % 24) * 60 + min, text: m[0].trim() };
}
/** a message that only tells when the guest comes, or that they are on the way */
export function arrivalOnly(texts: string[]): boolean {
  const t = texts.map((x) => normalize(x)).join(' ').replace(/\s+/g, ' ').trim();
  if (!t || words(t) > 16 || /[؟?]/.test(texts.join(''))) return false;
  // («أبغى أوصل الساعة 11» asks for an early check-in — a request, not news)
  if (/(?:^|\s)(?:هل|كم|بكم|وين|ممكن|ينفع|اقدر|نقدر|ابكر|بدري|مبكر|مبكرا|ابغي|ابغا|ابي|اريد|نبغي|نبي|ودي|بدي|احجز|نحجز|حجز|غرفه|سعر)(?=\s|$)|\b(?:can|could|may|is it|possible|how|where|early|want|like to|book|room|price)\b|(?<![\p{L}])(?:boleh|bisa|awal)(?![\p{L}])/iu.test(t)) return false;
  return ON_WAY.test(t) || ON_WAY.test(texts.join(' ')) || ((ARRIVE.test(t) || ARRIVE.test(texts.join(' '))) && !!clockGiven(texts));
}

/** the per-night words taken out of a text before its dates are read («كم سعره ف الليله» holds no tonight) */
export const withoutPerNight = (text: string): string => text
  .replace(/(^|[\s\n])(?:(?:في|ف|ب|كل|عن|على)\s*(?:ال)?ليل[ةه]|لليل[ةه]|ل\s+ليل[ةه])(?:\s+(?:ال)?واحد[ةه])?(?=[\s\n.،!؟?]|$)/gu, '$1')
  .replace(/\b(?:per|a|each|every) night\b|\bnightly\b/gi, ' ');

// ── «لم أحجز», the number is wrong ──
const NOT_BOOKED = /(?:^|\s)(?:ما|لم|مو|مب|مش)\s*(?:انا\s*)?(?:حجزت|حجزنا|حاجز|حاجزين|احجز|نحجز|عندي حجز|عندنا حجز|لدي حجز|قمت ب(?:ال)?حجز)(?!\s*(?:لسه|لسا|للحين|الي الان|حتي الان|بعد|الا))|(?:^|\s)(?:ال)?رقم\s+(?:غلط|خطا|خاطي|خاطئ|مو صحيح|مب صحيح|غير صحيح)|(?:غلطان|غلطانين|مخطئ|اخطات|غلطتو|غلطتوا)\s*(?:ب|في)?\s*(?:ال)?رقم|(?:ليس|مو|مب|مش)\s+(?:هذا\s+)?(?:حجزي|لي)(?=\s*$|[.،!])/;
const NOT_BOOKED_EN = /\b(?:wrong (?:number|person)|(?:i|we) (?:didn'?t|did not|never|haven'?t|have not) (?:book(?:ed)?|ma(?:k|d)e (?:a|any) (?:booking|reservation)|reserve[d]?)|not my (?:booking|reservation)|salah nombor|salah nomor|(?:saya|kami) (?:tidak|tak|belum pernah) (?:buat tempahan|memesan|tempah|pesan))\b/i;
const YET = /(?:^|\s)(?:لسه|لسا|للحين|بعدني|باقي)(?=\s|$)|\byet\b/i;
export const notBooked = (texts: string[]): boolean => {
  const t = texts.map((x) => normalize(x)).join(' ').replace(/\s+/g, ' ').trim();
  return !!t && words(t) <= 14 && !/[؟?]/.test(texts.join('')) && !YET.test(t) && !PRICE_AR.test(t.replace(/رقم|الرقم/g, '')) && (NOT_BOOKED.test(t) || NOT_BOOKED_EN.test(texts.join(' ').replace(/[’‘]/g, "'")));
};

/** «الرقم غلط», "wrong number": said of the number itself, whatever we asked before it */
export const wrongNumber = (texts: string[]): boolean => /(?:^|\s)(?:ال)?رقم\s+(?:غلط|خطا|خاطي|خاطئ|مو صحيح|مب صحيح|غير صحيح)|\bwrong (?:number|person)\b|\bsalah (?:nombor|nomor)\b/i.test(texts.map((x) => normalize(x)).join(' '));

// ── the contract link the branch's phone sent ──
/** Nazeel's link, or a link sent with the word «عقد» / "contract" */
export const contractLink = (body: string | null | undefined): boolean => /https?:\/\/(?:[a-z0-9-]+\.)*nazeel\.net(?:\/|\s|$)/i.test(String(body ?? '')) || (/https?:\/\//i.test(String(body ?? '')) && /عقد|contract/i.test(String(body ?? '')));
const ASK_LINK = /(?:^|\s)(?:وش|ايش|شو|ما|ماهو|ماهي|ايه|وشو)\s*(?:هو\s+|هي\s+)?(?:هذا|هذي|هذه|هاذا|هالرابط|هالعقد|هالرساله|هاي|ذا|ذي)?\s*(?:ال)?(?:رابط|لينك|رساله|عقد)?(?=\s|$|[؟?])|(?:يحتاج|يلزم|مطلوب|لازم|المطلوب|محتاج|احتاج)\s*(?:مني|منا|اسوي|افعل|نسوي|اوقع|اوافق|اي|شي|اجراء|افتح|هو|ايش|وش)|(?:الرابط|العقد|اللينك)|كيف\s+(?:اوقع|اوافق|افتح)/;
const ASK_LINK_EN = /\b(?:what(?:'s| is)? (?:this|that|the)(?: link| message| contract)?|(?:do i|should i|need) .{0,20}(?:do|sign|open|approve|action)|(?:the|this) (?:link|contract)|how (?:do|can) i (?:sign|open|approve))\b|\b(?:pautan|tautan|link|kontrak) (?:ini|itu|apa)\b|\bapa (?:ini|pautan|link|tautan)\b/i;
const LINK_TROUBLE = /(?:ما|مو|لا|مب|مش)\s*(?:يفتح|يشتغل|اشتغل|فتح|يضبط|راضي)|(?:خطا|مشكله|منتهي|معلق)|\b(?:not working|doesn'?t (?:open|work)|expired|error|broken)\b/i;
/** a question about the link or what it asks for — a link that does not open is a problem for the team, not this */
export const asksAboutLink = (texts: string[]): boolean => {
  const t = texts.map((x) => normalize(x)).join(' ').replace(/\s+/g, ' ').trim();
  return !!t && words(t) <= 16 && !LINK_TROUBLE.test(t) && !LINK_TROUBLE.test(texts.join(' ')) && (ASK_LINK.test(t) || ASK_LINK_EN.test(texts.join(' ').replace(/[’‘]/g, "'")));
};

// ── the dates of an extension ──
const LEAVES = /(?:^|\s)(?:و|ف|ب)?(?:ال)?(?:مغادره|مغادرتي|مغادرتنا|خروج|خروجي|خروجنا|اخرج|نخرج|اطلع|نطلع|اغادر|نغادر|حجزي|حجزنا|ينتهي|تنتهي)(?=\s|$)|\b(?:check(?:ing)?[- ]?out|leav(?:e|ing)|depart(?:ure|ing)?|booked until|ends?)\b|(?<![\p{L}])(?:daftar keluar|keluar|check-?out)(?![\p{L}])/iu;
const LONGER = /(?:^|\s)(?:و|ف|ب|ل|لل)?(?:ال)?(?:تمديد|امدد|نمدد|امد|التمديد|اجلس|نجلس|ابقي|نبقي|اقعد|نقعد)(?=\s|$)|(?:^|\s)(?:الي|حتي|لين|لغايه|لحد|لـ)(?=\s|$)|\b(?:extend|until|till|stay)\b|(?<![\p{L}])(?:hingga|sampai|lanjut\w*|sambung|perpanjang)(?![\p{L}])/iu;
/**
 * the dates a guest gives for more nights: `from` = the check-out they have now, `until` = the new one, `nights` = the extra nights. Two days
 * in one message are the two of them in order; one day is the new date, unless it is said of leaving («مغادرتي 5 يناير»)
 */
export function extendSpan(texts: string[], today: string): { from: string | null; until: string | null; nights: number | null } | null {
  const nights = extraNights(texts, null);
  const read = (x: string): string | null => {
    // the day itself, without the words around it («إلى بعد بكرة», «يوم المغادرة غدًا», "extend until the 7th")
    const tail = x.replace(/^[\s\S]*?(?:^|\s)(?:إلى|الى|حتى|حتي|لين|لغاية|لحد|until|till|to|hingga|sampai|ke)\s+/iu, '');
    const bare = normalize(x).split(/\s+/).filter((w) => !new RegExp(LEAVES.source, 'iu').test(w) && !new RegExp(LONGER.source, 'iu').test(w)).join(' ').replace(/^(?:يوم|تاريخ|بتاريخ|on|in)\s+(?=\S)/, '');
    for (const t of [x, tail, bare]) {
      if (!t.trim()) continue;
      const r = resolveStay({ arrival_text: null, departure_text: null, dates_text: t, nights: null }, today);
      const d = r.check_in ?? (r.status === 'confirm' ? r.candidates?.[0] ?? null : null);
      if (d && d >= today) return d;
    }
    return null;
  };
  const all = texts.join('\n');
  const whole = resolveStay({ arrival_text: null, departure_text: null, dates_text: all, nights: null }, today);
  if (whole.check_in && whole.check_out && whole.check_in >= today && !nights) return { from: whole.check_in, until: whole.check_out, nights: null };
  const found: { iso: string; leaves: boolean; longer: boolean }[] = [];
  for (const part of all.split(/[\n،,;؛.]+|\s(?=و(?:ابغي|أبغى|ابغى|أبي|ابي|أريد|اريد|نبغى|نبي|ودي|حتى|إلى|الى|أمدد|امدد|التمديد|تمديد))|\s(?=(?:and|but|dan|until|till|hingga|sampai)\s)/u)) {
    // (the extra nights are no date: «ليلتين», «يومين», «3 ليالي»)
    const said = part.replace(/(^|\s)(?:\d{1,2}\s*)?(?:ليال[يٍ]?|ليلتين|ليلتان|ليل[ةه]|يومين|أيام|ايام|nights?|days?|malam|hari)(?=\s|$)/giu, '$1').trim();
    const iso = said ? read(said) : null;
    if (!iso) continue;
    const n = normalize(part);
    found.push({ iso, leaves: LEAVES.test(n) || LEAVES.test(part), longer: LONGER.test(n) || LONGER.test(part) });
  }
  const days = [...new Set(found.map((x) => x.iso))].sort();
  if (days.length >= 2) return { from: days[0], until: days[days.length - 1], nights };
  if (days.length === 1) {
    const one = found.find((x) => x.iso === days[0])!;
    if (one.leaves && (!one.longer || nights)) return { from: one.iso, until: null, nights };
    // (today itself is no new check-out: «اليوم فقط» is one more night)
    if (one.iso > today) return { from: null, until: one.iso, nights };
  }
  return nights ? { from: null, until: null, nights } : null;
}
/** an hour, or a later check-out: «أمدد الخروج إلى الساعة 3» is the late check-out, never more nights */
const HOURS_ONLY = /(?:^|\s)(?:ال|لل)?(?:ساعه|ساعات|ساعتين|العصر|الظهر|المغرب)(?=\s|$)|(?:تاخير|متاخر|وقت|موعد)\s*(?:ال)?(?:خروج|المغادره|مغادره)|\blate check|\b(?:hours?|o'?clock|\d\s*(?:am|pm))\b|(?<![\p{L}])(?:pukul|jam)(?![\p{L}])/iu;
const THEFT = /سرق|سرقه|انسرق|مسروق|\b(?:stole|stolen|theft|steal)\b|(?<![\p{L}])(?:dicuri|kecurian)(?![\p{L}])/iu;

export interface RequestFlags {
  hours: boolean;
  asks_staff: boolean;
  lost: boolean;
  extend: boolean;
  arrival_only: boolean;
  not_booked: boolean;
  asks_link: boolean;
}
/** 2 Jan 2027 (Ahmed): what the turn asks for, whatever else it holds. A theft is a complaint, never lost property */
export const requestFlags = (texts: string[]): RequestFlags => ({
  hours: texts.some((x) => HOURS_ONLY.test(normalize(x)) || HOURS_ONLY.test(x)), asks_staff: asksStaff(texts), lost: lostWords(texts) && !texts.some((x) => THEFT.test(normalize(x))), extend: extendWords(texts) && !texts.some((x) => HOURS_ONLY.test(normalize(x)) || HOURS_ONLY.test(x)), arrival_only: arrivalOnly(texts), not_booked: notBooked(texts), asks_link: asksAboutLink(texts),
});
