// Arabic-first formatting (Western digits, Riyadh calendar) and the SAR noun forms used site-wide (rules.ts sarText).

export const BRANCH_NAMES: Record<string, string> = { 'airport-road': 'طريق المطار', 'shafa-road': 'طريق الشفا' };
export const BRANCH_FULL: Record<string, string> = { 'airport-road': 'أرمادا ريزيدنس – طريق المطار', 'shafa-road': 'أرمادا ريزيدنس – طريق الشفا' };

export const ROLE_LABELS: Record<string, string> = { admin: 'مدير النظام', management: 'الإدارة', sales: 'المبيعات', reception: 'الاستقبال' };
export const STATUS_LABELS: Record<string, string> = { request: 'طلب', confirmed: 'مؤكد', cancelled: 'ملغي' };
/** «مصدر الحجز» (11 Nov 2026 — reservations.booking_source; the list = rules.ts STAFF_BOOKING_SOURCES + website), in the form's order */
export const BOOKING_SOURCE_LABELS: Record<string, string> = {
  website: 'الموقع مباشرة',
  instagram: 'انستجرام',
  whatsapp: 'واتساب',
  phone: 'اتصال هاتفي',
  snapchat: 'سناب شات',
  tiktok: 'تيك توك',
  facebook: 'فيسبوك',
  walk_in: 'حضور مباشر',
  other: 'أخرى',
  // Guest Hub H8 (16 Nov 2026): a booking the assistant made in the WhatsApp chat — separate from the staff value «واتساب»
  assistant_whatsapp: 'مساعد واتساب',
};
export const bookingSourceLabel = (k: string | null | undefined): string => (k ? BOOKING_SOURCE_LABELS[k] ?? k : BOOKING_SOURCE_LABELS.website);
export const REASON_LABELS: Record<string, string> = {
  any_room: 'لم يُحدَّد نوع الغرفة',
  not_bookable: 'النوع غير متاح للحجز الفوري',
  instant_off: 'الحجز الفوري متوقف للفرع',
  needs_coordination: 'عدد الضيوف يحتاج تنسيقًا',
  extra_beds: 'طلب أسرّة إضافية',
  too_long: 'إقامة أطول من الحد',
  same_day_cutoff: 'وصول اليوم بعد موعد الإغلاق',
  no_rate: 'ليلة بلا سعر',
  closed: 'ليلة مغلقة',
  sold_out: 'لا غرف متبقية',
  needs_ages: 'أعمار الأطفال ناقصة',
  // H10 (D1, 18 Nov 2026): every booking made in the WhatsApp chat is a request reception confirms
  chat_request: 'حجز من المحادثة — يؤكده الاستقبال',
  // 16 Dec 2026: more than one room of one type in the chat — always a request, the rooms confirmed / cancelled together
  multi_room: 'أكثر من غرفة — يؤكدها الاستقبال',
};

// WhatsApp messages to the guest (task 5 A, 28 Oct 2026; booking_cancelled 29 Oct 2026): the template names, the per-attempt status and the reason a
// send failed — the codes of supabase/functions/booking-request/whatsapp.ts → waErrorCode / whatsapp-send.ts.
// 9 Nov 2026 (wa-automation): the arrival reminder and the review request join the booking's list (no «إعادة الإرسال»)
export const WA_TEMPLATE_LABELS: Record<string, string> = { booking_request_received: 'رسالة استلام الطلب', booking_confirmed: 'رسالة تأكيد الحجز', booking_cancelled: 'رسالة الإلغاء', arrival_reminder: 'تذكير الوصول', stay_review: 'طلب التقييم بعد المغادرة' };
export const WA_STATUS_LABELS: Record<string, string> = {
  pending: 'قيد الإرسال',
  accepted: 'أُرسلت',
  sent: 'أُرسلت',
  delivered: 'أُرسلت',
  read: 'أُرسلت',
  failed: 'تعذّر الإرسال',
  test: 'تجربة — لم تُرسل',
  queued: 'في انتظار الإرسال',
  skipped: 'لم تُرسل — لم تعد مستحقة',
};
/** confirm / cancel stood but a notification did not go out (booking-admin answered notify_failed and logged the ref) */
export const NOTIFY_FAILED = {
  confirm: 'تم تأكيد الحجز، لكن تعذّر إرسال الإشعارات',
  cancel: 'تم إلغاء الحجز، لكن تعذّر إرسال الإشعارات',
} as const;

export const WA_ERRORS: Record<string, string> = {
  template_not_approved: 'القالب لم تعتمده Meta بعد لرقم هذا الفرع.',
  recipient: 'رقم الضيف لا يستقبل رسائل واتساب أو غير صحيح.',
  not_configured: 'خدمة واتساب غير مهيأة على الخادم.',
  auth: 'رفضت خدمة واتساب مفتاح الربط.',
  rate_limited: 'تجاوزنا حد الإرسال مؤقتًا. أعد المحاولة بعد قليل.',
  timeout: 'لم يصل رد من خدمة واتساب في الوقت المحدد.',
  network: 'تعذّر الاتصال بخدمة واتساب.',
  stale: 'انقطع الإرسال قبل اكتماله.',
  payload: 'بيانات الحجز لا تكفي لبناء الرسالة.',
  log: 'تعذّر تسجيل الرسالة قبل إرسالها.',
  rejected: 'رفضت خدمة واتساب الرسالة.',
  not_confirmed: 'الحجز لم يعد مؤكدًا.',
  opted_out: 'أوقف الضيف رسائل العروض على واتساب.',
  // 27 Nov 2026: the reasons a reminder / review request was not sent, shown on the booking
  staff_number: 'رقم الحجز من أرقام الفريق، فلا تصله رسائل الضيوف.',
  departure_review: 'وصل الضيف طلب التقييم من قائمة المغادرين.',
};
export const waError = (code: string | null | undefined) => WA_ERRORS[code ?? ''] ?? WA_ERRORS.rejected;

const DAY_AR = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const DAY_SHORT = ['أحد', 'اثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'];
const MONTH_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

export function riyadhToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
export function addDays(iso: string, n: number): string {
  return new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
}
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
}
export function dow(iso: string): number {
  return new Date(iso + 'T00:00:00Z').getUTCDay();
}
export function dayName(iso: string, short = false): string {
  return (short ? DAY_SHORT : DAY_AR)[dow(iso)];
}
/** «الأحد 2 نوفمبر 2026» */
export function longDate(iso: string): string {
  const d = new Date(iso + 'T00:00:00Z');
  return `${DAY_AR[d.getUTCDay()]} ${d.getUTCDate()} ${MONTH_AR[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
/** «2 نوفمبر» */
export function shortDate(iso: string): string {
  const d = new Date(iso + 'T00:00:00Z');
  return `${d.getUTCDate()} ${MONTH_AR[d.getUTCMonth()]}`;
}
export function monthTitle(iso: string): string {
  const d = new Date(iso + 'T00:00:00Z');
  return `${MONTH_AR[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
export function riyadhDateTime(ts: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ts)).replace(',', '');
}

/** One noun's Arabic count forms (nominative): 1 and 2 are words, `few` is the plural (3–10), `many` the accusative
 * singular (11–99), `gen` the genitive singular (hundreds: 100, 101, 102 …), `zero` a whole phrase. */
export interface CountNoun { zero: string; one: string; two: string; few: string; many: string; gen: string }
export const NIGHT: CountNoun = { zero: 'لا ليالي', one: 'ليلة واحدة', two: 'ليلتان', few: 'ليالٍ', many: 'ليلة', gen: 'ليلة' };
export const ROOM: CountNoun = { zero: 'لا غرف', one: 'غرفة واحدة', two: 'غرفتان', few: 'غرف', many: 'غرفة', gen: 'غرفة' };
export const ROW: CountNoun = { zero: 'لا صفوف', one: 'صف واحد', two: 'صفان', few: 'صفوف', many: 'صفًا', gen: 'صف' };
export const BOOKING: CountNoun = { zero: 'لا حجوزات', one: 'حجز واحد', two: 'حجزان', few: 'حجوزات', many: 'حجزًا', gen: 'حجز' };
export const DAY: CountNoun = { zero: 'لا أيام', one: 'يوم واحد', two: 'يومان', few: 'أيام', many: 'يومًا', gen: 'يوم' };
export const ROOM_TYPE: CountNoun = { zero: 'لا أنواع', one: 'نوع واحد', two: 'نوعان', few: 'أنواع', many: 'نوعًا', gen: 'نوع' };
export const PERSON: CountNoun = { zero: 'لا أشخاص', one: 'شخص واحد', two: 'شخصان', few: 'أشخاص', many: 'شخصًا', gen: 'شخص' };

/** The one Arabic number-agreement helper of the dashboard (Ahmed, 26 Oct 2026): «ليلة واحدة» / «ليلتان» / «3 ليالٍ» /
 * «11 ليلة»; the form follows n mod 100 like sar(), so «103 ليالٍ», «111 صفًا», «100 صف». */
export function countWord(n: number, w: CountNoun): string {
  if (n === 0) return w.zero;
  if (n === 1) return w.one;
  if (n === 2) return w.two;
  const k = n % 100;
  if (k >= 3 && k <= 10) return `${n} ${w.few}`;
  if (k >= 11) return `${n} ${w.many}`;
  return `${n} ${w.gen}`;
}
// phase 2a.2 (26 Oct 2026): the code screen, remembered devices, backup codes, the defaults dialog
export const SECOND: CountNoun = { zero: 'لا ثوانٍ', one: 'ثانية واحدة', two: 'ثانيتان', few: 'ثوانٍ', many: 'ثانية', gen: 'ثانية' };
export const MINUTE: CountNoun = { zero: 'لا دقائق', one: 'دقيقة واحدة', two: 'دقيقتان', few: 'دقائق', many: 'دقيقة', gen: 'دقيقة' };
export const ATTEMPT: CountNoun = { zero: 'لا محاولات', one: 'محاولة واحدة', two: 'محاولتان', few: 'محاولات', many: 'محاولة', gen: 'محاولة' };
export const CODE: CountNoun = { zero: 'لا رموز', one: 'رمز واحد', two: 'رمزان', few: 'رموز', many: 'رمزًا', gen: 'رمز' };
export const DEVICE: CountNoun = { zero: 'لا أجهزة', one: 'جهاز واحد', two: 'جهازان', few: 'أجهزة', many: 'جهازًا', gen: 'جهاز' };
export const CHANGE: CountNoun = { zero: 'لا تغييرات', one: 'تغيير واحد', two: 'تغييران', few: 'تغييرات', many: 'تغييرًا', gen: 'تغيير' };
/** a child-age tier after «حتى» (the defaults dialog): genitive dual «سنتين»; 0 = «أقل من سنة» */
export const YEAR: CountNoun = { zero: 'أقل من سنة', one: 'سنة واحدة', two: 'سنتين', few: 'سنوات', many: 'سنة', gen: 'سنة' };
export const secondsWord = (n: number) => countWord(n, SECOND);
export const minutesWord = (n: number) => countWord(n, MINUTE);
export const attemptsWord = (n: number) => countWord(n, ATTEMPT);
export const codesWord = (n: number) => countWord(n, CODE);
export const devicesWord = (n: number) => countWord(n, DEVICE);
export const changesWord = (n: number) => countWord(n, CHANGE);
export const nightsWord = (n: number) => countWord(n, NIGHT);
export const roomsWord = (n: number) => countWord(n, ROOM);
export const rowsWord = (n: number) => countWord(n, ROW);
export const bookingsWord = (n: number) => countWord(n, BOOKING);
/** «غرفة واحدة متبقية» / «غرفتان متبقيتان» / «3 غرف متبقية» — the adjective agrees (dual only differs); `adj` is the
 * feminine singular, `dual` its dual. */
export function roomsWith(n: number, adj: string, dual: string): string {
  return `${roomsWord(n)} ${n === 2 ? dual : adj}`;
}
export const roomsLeft = (n: number) => roomsWith(n, 'متبقية', 'متبقيتان');

// «النظرة العامة» / «التقارير» text fixes (Ahmed, 4 Nov 2026): every count on those pages through countWord
export const HOUR: CountNoun = { zero: 'أقل من ساعة', one: 'ساعة واحدة', two: 'ساعتان', few: 'ساعات', many: 'ساعة', gen: 'ساعة' };
/** after «منذ» the noun is genitive and the one is bare: «منذ ساعة» / «منذ ساعتين» / «منذ 3 ساعات» / «منذ 11 ساعة» */
export const HOUR_SINCE: CountNoun = { zero: 'أقل من ساعة', one: 'ساعة', two: 'ساعتين', few: 'ساعات', many: 'ساعة', gen: 'ساعة' };
export const hoursWord = (n: number) => countWord(n, HOUR);
export const sinceHours = (n: number) => `منذ ${countWord(Math.max(0, Math.floor(n)), HOUR_SINCE)}`;
export const daysWord = (n: number) => countWord(n, DAY);
/** a measured amount (an average, a median): a whole number takes countWord («ليلتان», «3 ليالٍ»), a fraction the
 * singular after the digits («2.5 ليلة») — rounded to one decimal */
export function measureWord(x: number, w: CountNoun): string {
  const v = Math.round(x * 10) / 10;
  return Number.isInteger(v) ? countWord(v, w) : `${v.toFixed(1)} ${w.gen}`;
}
/** a duration in minutes («التقارير» reply times) → «45 دقيقة» / «3 ساعات» / «3.5 ساعة» / «يومان»; under a minute
 * «أقل من دقيقة» */
export function durationText(min: number | null | undefined): string {
  if (min === null || min === undefined) return '—';
  const m = Number(min);
  if (m < 1) return 'أقل من دقيقة';
  if (m < 60) return measureWord(Math.round(m), MINUTE);
  if (m < 48 * 60) return measureWord(m / 60, HOUR);
  return measureWord(m / 1440, DAY);
}
/** the inventory alert of «النظرة العامة»: «{room} — {branch}: نافد ليلة واحدة · مغلق ليلتان — الأيام السبعة القادمة
 * (من {date})»; a part whose count is 0 is left out */
export function inventoryAlertText(room: string, branch: string, soldout: number, closed: number, from: string): string {
  const parts = [soldout ? `نافد ${nightsWord(soldout)}` : null, closed ? `مغلق ${nightsWord(closed)}` : null].filter(Boolean).join(' · ');
  return `${room} — ${branch}: ${parts} — الأيام السبعة القادمة (من ${from})`;
}
export const roomsBooked = (n: number) => roomsWith(n, 'محجوزة', 'محجوزتان');

/** «185 ريالًا» / «200 ريال» / «3 ريالات» — the same rule as rules.ts sarText. */
export function sar(amount: number | string | null | undefined): string {
  if (amount === null || amount === undefined || amount === '') return '—';
  const a = Number(amount);
  if (!Number.isFinite(a)) return '—';
  const whole = Math.round(a * 100) % 100 === 0;
  const num = whole ? String(Math.round(a)) : a.toFixed(2);
  const n = Math.round(a);
  const k = n % 100;
  const noun = !whole ? 'ريال' : k >= 3 && k <= 10 ? 'ريالات' : k === 0 || (k <= 2 && n > 100) ? 'ريال' : 'ريالًا';
  return `${num} ${noun}`;
}

/** Sun=1 … Sat=64 bitmask helpers (rate_overrides.weekdays / set_inventory p_weekdays). */
export const WEEKDAY_BITS = [1, 2, 4, 8, 16, 32, 64];
export const WEEKDAY_LABELS = DAY_AR;
export function maskLabel(mask: number): string {
  if (mask === 127) return 'كل الأيام';
  return DAY_SHORT.filter((_, i) => mask & WEEKDAY_BITS[i]).join('، ');
}

/** CSV with a UTF-8 BOM so Excel opens Arabic text directly. */
export function toCsv(rows: Record<string, unknown>[], columns: { key: string; label: string }[]): string {
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    // a value Excel would read as a formula (+966…, =, -, @) is wrapped as a text formula so it stays verbatim
    if (/^[=+\-@]/.test(s)) return `="${s.replace(/"/g, '""')}"`;
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = columns.map((c) => esc(c.label)).join(',');
  const body = rows.map((r) => columns.map((c) => esc(r[c.key])).join(',')).join('\n');
  return '﻿' + head + '\n' + body + '\n';
}

/** Arabic-Indic (U+0660–0669) and Extended Arabic-Indic (U+06F0–06F9) digits → ASCII, so a phone keyboard in Arabic never yields NaN. */
export function west(s: string): string {
  return s.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (c) => String(c.charCodeAt(0) >= 0x06f0 ? c.charCodeAt(0) - 0x06f0 : c.charCodeAt(0) - 0x0660));
}

/** «بالغ واحد» / «بالغان» / «3 بالغين» / «11 بالغًا» — guests through the same helper. */
export const ADULT: CountNoun = { zero: 'لا بالغين', one: 'بالغ واحد', two: 'بالغان', few: 'بالغين', many: 'بالغًا', gen: 'بالغ' };
export const CHILD: CountNoun = { zero: 'بلا أطفال', one: 'طفل واحد', two: 'طفلان', few: 'أطفال', many: 'طفلًا', gen: 'طفل' };
export const adultsWord = (n: number) => countWord(n, ADULT);
export const childrenWord = (n: number) => countWord(n, CHILD);
/** a child's age as the booking form writes it (27 Nov 2026, «تسجيل أعمار الأطفال»): 0 «أقل من سنة», then «سنة واحدة»,
 *  «سنتان», «3 سنوات» … «11 سنة» — content/ui.json → quote.age_under1 / age_years */
export const AGE_YEAR: CountNoun = { zero: 'أقل من سنة', one: 'سنة واحدة', two: 'سنتان', few: 'سنوات', many: 'سنة', gen: 'سنة' };
export const childAgeLabel = (n: number) => countWord(n, AGE_YEAR);
export const CHILD_AGE_MAX = 17;
/** The children's age bands a booking was made with (7 Dec 2026 — the booking form asks a band per child instead of an
 *  age): each band as a range of the tiers stored with the booking (pricing → meals → child_tiers, Settings at booking
 *  time) — «حتى 6 سنوات»، «7–12 سنة»، «13 سنة فأكثر». null without bands. */
export function childBandsText(bands: number[] | null | undefined, pricing: Record<string, unknown> | null | undefined): string | null {
  if (!bands?.length) return null;
  const meals = (pricing?.meals ?? null) as { child_tiers?: { max_age: number }[] } | null;
  const max = (meals?.child_tiers ?? [{ max_age: 6 }, { max_age: 12 }]).map((t) => Number(t.max_age)).filter(Number.isInteger).sort((a, b) => a - b);
  const label = (b: number) =>
    b < max.length ? (b === 0 ? `حتى ${childAgeLabel(max[0])}` : `${max[b - 1] + 1}–${childAgeLabel(max[b])}`) : `${childAgeLabel((max[max.length - 1] ?? -1) + 1)} فأكثر`;
  return bands.map(label).join('، ');
}
/** the children's line in the booking details and the print sheet: the bands when the guest picked bands, else the ages */
export const childrenAgesNote = (r: { children_ages: number[] | null; children_bands?: number[] | null; pricing: Record<string, unknown> | null }): string => {
  const bands = childBandsText(r.children_bands, r.pricing);
  if (bands) return ` (الفئات: ${bands})`;
  return r.children_ages?.length ? ` (الأعمار: ${r.children_ages.join('، ')})` : '';
};
/** a request still waiting for its children's ages (stored before 27 Nov 2026): children with meals and no ages */
export const needsAgesNow = (r: { status: string; children: number | null; breakfast: string; meal_plan?: string | null; children_ages: number[] | null }) =>
  r.status === 'request' && (r.children ?? 0) > 0 && (r.meal_plan ? r.meal_plan !== 'room_only' : r.breakfast === 'with') && (r.children_ages?.length ?? 0) !== r.children;

/* ── meal plans (6 Dec 2026, «الوجبات والخطط») ── */
export const MEAL_PLAN_LABELS: Record<string, string> = {
  room_only: 'الغرفة فقط',
  bed_and_breakfast: 'شامل الإفطار',
  half_board: 'نصف إقامة',
  full_board: 'إقامة كاملة',
  lunch_only: 'الغداء فقط',
  dinner_only: 'العشاء فقط',
};
export const MEAL_LABELS: Record<string, string> = { breakfast: 'الإفطار', lunch: 'الغداء', dinner: 'العشاء' };
type MealRow = { meal_plan?: string | null; breakfast: string; breakfast_total: number | null; pricing: Record<string, unknown> | null };
/** the names of the plans and meals added from «الوجبات والخطط» (13 Dec 2026), read once from meal_settings
 *  (lib/api.ts → primeMealNames); the six plans and three meals keep the labels above */
const extraNames: { plans: Record<string, string>; meals: Record<string, string> } = { plans: {}, meals: {} };
export function setMealNames(plans: Record<string, string>, meals: Record<string, string>): void {
  extraNames.plans = { ...plans };
  extraNames.meals = { ...meals };
}
export const planLabel = (code: string): string => MEAL_PLAN_LABELS[code] ?? extraNames.plans[code] ?? code;
export const mealLabel = (code: string): string => MEAL_LABELS[code] ?? extraNames.meals[code] ?? code;
/** the plan a booking was made with: the name its price snapshot carries, else the label of its code (an older booking:
 *  its breakfast choice) */
export function mealPlanName(r: MealRow): string {
  const named = (r.pricing as { meal_plan_name_ar?: string } | null)?.meal_plan_name_ar;
  if (named) return named;
  const code = r.meal_plan ?? (r.breakfast === 'with' ? 'bed_and_breakfast' : 'room_only');
  return planLabel(code);
}
/** one line per meal of the plan with its total (adults and children, the plan's discount inside); an older booking: its breakfast */
export function mealLines(r: MealRow): { label: string; total: number | null }[] {
  const lines = ((r.pricing as { meals?: { lines?: { meal: string; name_ar?: string | null; total: number | null }[] } } | null)?.meals?.lines ?? []).filter((m) => m.total !== null && m.total !== undefined);
  // the name the booking was priced with (13 Dec 2026: on the line), else the label of its code
  if (lines.length) return lines.map((m) => ({ label: m.name_ar || mealLabel(m.meal), total: Number(m.total) }));
  return r.breakfast === 'with' ? [{ label: 'الإفطار', total: r.breakfast_total }] : [];
}
/** the event meal of a booking (13 Dec 2026): «{name} — {date} · {people}» and its price lines (the event for the whole
 *  party, then the plan's dinner of that night taken off when the event replaces it); none without an event */
type EventRow = { meal_event?: { name_ar: string; date: string; people: number; gross: number | null; total: number | null; dinner_credit?: { total: number } | null } | null; meal_event_people?: number | null };
export function eventText(r: EventRow): string {
  const e = r.meal_event;
  if (!e) return '';
  const n = Number(r.meal_event_people ?? e.people ?? 0);
  return `${e.name_ar} — ${longDate(e.date)} · ${countWord(n, PERSON)}`;
}
export function eventLines(r: EventRow): { label: string; total: number | null }[] {
  const e = r.meal_event;
  if (!e) return [];
  const out: { label: string; total: number | null }[] = [{ label: e.name_ar, total: e.gross ?? e.total }];
  const credit = Number(e.dinner_credit?.total ?? 0);
  if (credit > 0) out.push({ label: 'خصم عشاء الخطة ليلة المناسبة', total: -credit });
  return out;
}
/** the children of a booking: «—» when the guest was not asked (room only), never 0 */
export const childrenText = (n: number | null | undefined): string => (n === null || n === undefined ? '—' : String(n));
/** «الأحد 2 نوفمبر → الخميس 6 نوفمبر 2026» (the arrow follows the reading direction) */
export function dateRange(a: string, b: string): string {
  const da = new Date(a + 'T00:00:00Z');
  const db = new Date(b + 'T00:00:00Z');
  const sameYear = da.getUTCFullYear() === db.getUTCFullYear();
  const left = sameYear ? `${DAY_AR[da.getUTCDay()]} ${da.getUTCDate()} ${MONTH_AR[da.getUTCMonth()]}` : longDate(a);
  return `${left} ← ${longDate(b)}`;
}
/** «الاثنين 2 نوفمبر 2026، 14:05» (Riyadh, 24-hour, Western digits) */
export function riyadhDateTimeLong(ts: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(ts));
  const g = (t: string) => parts.find((x) => x.type === t)?.value ?? '';
  return `${longDate(`${g('year')}-${g('month')}-${g('day')}`)}، ${g('hour')}:${g('minute')}`;
}
/** «8:00 مساءً» from "20:00" */
export function time12(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  if (!Number.isFinite(h)) return hhmm;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m ?? 0).padStart(2, '0')} ${h < 12 ? 'صباحًا' : 'مساءً'}`;
}

/** Google's free booking links (10 Dec 2026 — DECISIONS.md «Google free booking links: preparation»): the twin of
 *  internal.visit_source → google_free — utm_source google + utm_medium free_booking_link (any case, trimmed); paid Google
 *  (any other medium, or a gclid) stays «جوجل». */
export const GOOGLE_FREE_LABEL = 'جوجل — رابط مجاني';
export const isGoogleFreeLink = (v: { utm_source?: string; utm_medium?: string } | null | undefined): boolean =>
  !!v && (v.utm_source ?? '').trim().toLowerCase() === 'google' && (v.utm_medium ?? '').trim().toLowerCase() === 'free_booking_link';

/** AI assistants as first-touch sources (Ahmed, 15 Dec 2026 — DECISIONS.md 2026-12-15 «AI assistants as first-touch
 *  sources»): the twin of internal.visit_ai_assistant — a host matches exactly or as a subdomain (never as a substring),
 *  any case; a utm_source also by the assistant's bare name. The key is internal.visit_source's. */
export const AI_ASSISTANTS: { key: string; label: string; hosts: string[]; bare: string }[] = [
  { key: 'ai_chatgpt', label: 'ChatGPT', hosts: ['chatgpt.com', 'chat.openai.com'], bare: 'chatgpt' },
  { key: 'ai_gemini', label: 'Gemini', hosts: ['gemini.google.com'], bare: 'gemini' },
  { key: 'ai_perplexity', label: 'Perplexity', hosts: ['perplexity.ai'], bare: 'perplexity' },
  { key: 'ai_copilot', label: 'Copilot', hosts: ['copilot.microsoft.com'], bare: 'copilot' },
  { key: 'ai_claude', label: 'Claude', hosts: ['claude.ai'], bare: 'claude' },
  { key: 'ai_deepseek', label: 'DeepSeek', hosts: ['chat.deepseek.com'], bare: 'deepseek' },
];
export function aiAssistantOf(value: string | null | undefined, bare: boolean) {
  const v = (value ?? '').trim().toLowerCase();
  if (!v) return null;
  return AI_ASSISTANTS.find((a) => a.hosts.some((h) => v === h || v.endsWith('.' + h)) || (bare && v === a.bare)) ?? null;
}
/** the assistant a stored visit names, by internal.visit_source's order: a utm_source decides alone (an AI one, or
 *  any other — then no assistant); else an ad click id means its platform; else the referrer host */
export function visitAiAssistant(v: { utm_source?: string; referrer?: string; gclid?: boolean; gbraid?: boolean; wbraid?: boolean; fbclid?: boolean; ttclid?: boolean; sccid?: boolean } | null | undefined) {
  if (!v) return null;
  if ((v.utm_source ?? '') !== '') return aiAssistantOf(v.utm_source, true);
  if (v.gclid || v.gbraid || v.wbraid || v.fbclid || v.ttclid || v.sccid) return null;
  return aiAssistantOf(v.referrer, false);
}

type VisitLike = { utm_source?: string; utm_medium?: string; referrer?: string; gclid?: boolean; gbraid?: boolean; wbraid?: boolean; fbclid?: boolean; ttclid?: boolean; sccid?: boolean };
/** the first-touch source key of a stored booking — the TypeScript twin of internal.visit_source (migrations
 *  20261104100000, 20261127100000, 20261210100000, 20261215100000) for the bookings list's Excel (CSV) column «مصدر
 *  الزيارة» (Ahmed, 15 Dec 2026); labels: metrics.ts → sourceLabel. Checked case by case in admin-format-check. */
export function visitSourceKey(visit: VisitLike | null | undefined, source: string | null | undefined): string {
  if (source === 'dashboard') return 'dashboard';
  if (!visit) return 'unknown';
  const utm = visit.utm_source ?? '';
  if (utm !== '') {
    const u = utm.toLowerCase();
    if (utm.trim().toLowerCase() === 'google' && (visit.utm_medium ?? '').trim().toLowerCase() === 'free_booking_link') return 'google_free';
    const ai = aiAssistantOf(utm, true);
    if (ai) return ai.key;
    if (/^(google|adwords|gads|google_ads|googleads|youtube)/.test(u)) return 'google';
    if (/^(meta|facebook|fb|instagram|ig|messenger)/.test(u)) return 'meta';
    if (/^(snapchat|snap)/.test(u)) return 'snapchat';
    if (/^(tiktok|tt)$/.test(u) || u.startsWith('tiktok')) return 'tiktok';
    if (/^(whatsapp|wa)$/.test(u)) return 'whatsapp';
    if (/^(email|e-mail|newsletter|resend|mail)$/.test(u)) return 'email';
    return 'utm:' + utm.trim().toLowerCase().slice(0, 60);
  }
  if (visit.gclid === true || visit.gbraid === true || visit.wbraid === true) return 'google';
  if (visit.fbclid === true) return 'meta';
  if (visit.ttclid === true) return 'tiktok';
  if (visit.sccid === true) return 'snapchat';
  const ai = aiAssistantOf(visit.referrer, false);
  if (ai) return ai.key;
  const r = visit.referrer ?? '';
  if (r !== '') {
    if (/(^|\.)(google|bing|yahoo|duckduckgo|yandex|ecosia|baidu)\./.test(r)) return 'search';
    if (/(^|\.)(facebook|instagram|fb|messenger)\.(com|me)$/.test(r)) return 'meta';
    if (/(^|\.)snapchat\.com$/.test(r)) return 'snapchat';
    if (/(^|\.)tiktok\.com$/.test(r)) return 'tiktok';
    if (/(^|\.)(x\.com|t\.co|twitter\.com)$/.test(r)) return 'x';
    if (/(^|\.)(whatsapp\.com|wa\.me)$/.test(r)) return 'whatsapp';
    return 'referral';
  }
  return 'direct';
}
