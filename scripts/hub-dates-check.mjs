// Guest Hub — the dates of a stay resolved by CODE (H9 fix 3, Ahmed 17 Nov 2026; DECISIONS.md 2026-11-17). OFFLINE and
// fast (FAST_CHECKS): supabase/functions/_shared/hub/dates.ts on a fixed "today" — Tuesday 17 Nov 2026, then a Thursday
// and a Saturday — so «الخميس اللي جاي» can never again read as 26 Nov. The Hijri dates through Intl islamic-umalqura.
//   node scripts/hub-dates-check.mjs
import { readFileSync } from 'node:fs';
import { confirmDateText, hijriText, hourFor, nowLine, readNights, resolveStay, riyadhClock, stayDateText, fromHijri, normalize, wordsToDigits } from '../supabase/functions/_shared/hub/dates.ts';
import { applyDates, relativeConfirm } from '../supabase/functions/_shared/hub/understand.ts';
import { nightsText } from '../supabase/functions/_shared/hub/booking.ts';
import { COPY, fixed, nightButtonForText } from '../supabase/functions/_shared/hub/copy.ts';

let n = 0;
const fails = [];
const check = (ok, msg) => {
  n++;
  if (!ok) fails.push(msg);
};
const R = (arrival, today, extra = {}) => resolveStay({ arrival_text: arrival, ...extra }, today);
const eq = (r, ci, co, status = 'exact') => r.status === status && r.check_in === ci && (co === undefined || r.check_out === co);

const TUE = '2026-11-17';
const THU = '2026-11-19';
const SAT = '2026-11-21';

// ── the suite of the brief, today = Tuesday 17 Nov 2026 ──
check(eq(R('الخميس الجاي', TUE), '2026-11-19'), '«الخميس الجاي» → 19 Nov');
check(eq(R('الخميس اللي جاي', TUE), '2026-11-19'), '«الخميس اللي جاي» → 19 Nov (it read 26 Nov on 17 Nov 2026)');
check(eq(R('يوم الخميس اللي جاي', TUE), '2026-11-19'), '«يوم الخميس اللي جاي» → 19 Nov');
check(eq(R('الخميس القادم', TUE), '2026-11-19'), '«الخميس القادم» → 19 Nov');
check(eq(R('هذا الخميس', TUE), '2026-11-19'), '«هذا الخميس» → 19 Nov');
check(eq(R('ليلة الجمعة', TUE), '2026-11-19', '2026-11-20', 'confirm'), '«ليلة الجمعة» → check-in Thursday 19 Nov, out Friday 20 (relative words: confirmed, 30 Nov 2026)');
check(eq(R('بكرة', TUE), '2026-11-18'), '«بكرة» → 18 Nov');
check(eq(R('بكره', TUE), '2026-11-18'), '«بكره» → 18 Nov');
check(eq(R('بعد بكرة', TUE), '2026-11-19'), '«بعد بكرة» → 19 Nov');
check(eq(R('بعد بكره', TUE), '2026-11-19'), '«بعد بكره» → 19 Nov');
check(eq(R('اليوم', TUE), TUE) && eq(R('الليلة', TUE), TUE), '«اليوم» / «الليلة» → today');
check(R('كم سعر الليلة', TUE).status !== 'exact', '«سعر الليلة» is the price of a night, never tonight');
check(eq(R('يوم تسعتاشر', TUE), '2026-11-19'), '«يوم تسعتاشر» → 19 Nov');
check(eq(R('يوم ١٩', TUE), '2026-11-19'), '«يوم ١٩» (Arabic-Indic) → 19 Nov');
check(eq(R('الخميس يوم تسعتاشر', TUE), '2026-11-19'), '«الخميس يوم تسعتاشر» (the weekday and the day agree) → 19 Nov');
check(eq(R('٩ جمادى الآخرة', TUE), '2026-11-19'), '«٩ جمادى الآخرة» → 19 Nov (Umm al-Qura)');
check(eq(R('9 جمادى الآخرة 1448', TUE), '2026-11-19'), '«9 جمادى الآخرة 1448» → 19 Nov');
check(R('٩ جمادى الآخرة', TUE).hijri === true, 'a Hijri date is marked Hijri');
let r = R('الويكند', TUE);
check(r.status === 'confirm' && r.check_in === '2026-11-19' && r.check_out === '2026-11-21' && r.why === 'weekend', '«الويكند» → 19–21 Nov with a confirm');
check(eq(R('أول الشهر الجاي', TUE), '2026-12-01'), '«أول الشهر الجاي» → 1 Dec');
r = R('الأسبوع الجاي', TUE);
check(r.status === 'ambiguous' && r.why === 'week' && r.candidates[0] === '2026-11-22', '«الأسبوع الجاي» alone → a question (the week starts Sunday 22 Nov)');
check(eq(R('الخميس الأسبوع الجاي', TUE), '2026-11-26'), '«الخميس الأسبوع الجاي» → Thursday of next week, 26 Nov');
check(eq(R('19 نوفمبر', TUE), '2026-11-19') && eq(R('١٩ نوفمبر', TUE), '2026-11-19') && eq(R('19/11', TUE), '2026-11-19'), '19 نوفمبر / ١٩ نوفمبر / 19/11 → 19 Nov');
check(eq(R('تسعتاشر نوفمبر', TUE), '2026-11-19'), '«تسعتاشر نوفمبر» → 19 Nov');
check(eq(R('5 يناير', TUE), '2027-01-05'), 'a month already passed this year → next year (5 Jan 2027)');
r = R('15 نوفمبر', TUE);
check(r.status === 'past' && r.candidates[0] === '2026-11-15', 'an explicit past date → past (asked, never guessed)');
r = R('يوم 15', TUE);
check(r.status === 'confirm' && r.check_in === '2026-12-15' && r.why === 'day_passed', '«يوم 15» on 17 Nov → 15 Dec, confirmed (the 17 Nov sequence resent the old summary)');
r = R('الخميس يوم 20', TUE);
check(r.status === 'confirm' && r.why === 'weekday_mismatch' && r.candidates.includes('2026-11-19') && r.candidates.includes('2026-11-20'), 'a weekday that does not match the day → both candidates');

// arrival + departure, nights
r = resolveStay({ arrival_text: 'يوم تسعتاشر', departure_text: 'يوم عشرين' }, TUE);
check(eq(r, '2026-11-19', '2026-11-20') && r.nights === 1, '«يوم تسعتاشر … الخروج يوم عشرين» → 19 → 20, 1 night');
r = resolveStay({ dates_text: 'لا عفواً، بيها يوم تسعتاشر الخميس يوم تسعتاشر الخروج يوم عشرين' }, TUE);
check(eq(r, '2026-11-19', '2026-11-20'), 'Ahmed\'s voice note as one text → 19 → 20');
r = resolveStay({ dates_text: 'من 20 إلى 22 ديسمبر' }, TUE);
check(eq(r, '2026-12-20', '2026-12-22'), '«من 20 إلى 22 ديسمبر» → 20 → 22 Dec');
r = resolveStay({ arrival_text: 'الخميس الجاي', nights: 2 }, TUE);
check(eq(r, '2026-11-19', '2026-11-21', 'confirm') && r.why === 'relative', 'the Thursday and 2 nights → 19 → 21 (relative: confirmed)');
check(readNights('ليلة واحدة') === 1 && readNights('ليلتين') === 2 && readNights('3 ليالي') === 3 && readNights('تلات ليالي') === null || readNights('٣ ليالٍ') === 3, 'nights in words');
check(readNights('ليلة واحدة') === 1 && readNights('ليلتين') === 2 && readNights('2 nights') === 2 && readNights('ليلة الجمعة') === null, 'nights: one, two, "2 nights"; «ليلة الجمعة» is a date, not a count');
r = resolveStay({ arrival_text: 'الخميس اللي جاي', departure_text: 'ليلة واحدة' }, TUE);
check(eq(r, '2026-11-19', '2026-11-20', 'confirm'), '«الخميس اللي جاي … ليلة واحدة» → 19 → 20 (relative: confirmed)');
r = resolveStay({ arrival_text: 'الخميس الجاي' }, TUE);
check(r.status === 'exact' && r.check_in === '2026-11-19' && r.check_out === null, 'an arrival alone: the departure stays to be asked');
r = resolveStay({ arrival_text: 'يوم 20', departure_text: 'يوم 19' }, TUE);
check(r.status === 'order', 'a departure before the arrival → a question');
// a correction keeps the length of the stay it corrects
r = resolveStay({ arrival_text: 'يوم 19' }, TUE, { check_in: '2026-11-26', check_out: '2026-11-27' });
check(eq(r, '2026-11-19', '2026-11-20'), 'a correction «لا، يوم 19» of a 26 → 27 draft → 19 → 20');
r = resolveStay({ nights: 2 }, TUE, { check_in: '2026-11-19', check_out: '2026-11-20' });
check(eq(r, '2026-11-19', '2026-11-21'), 'nights alone change the draft\'s departure');
r = resolveStay({ arrival_text: 'كلام ما له علاقة' }, TUE);
check(r.status === 'ambiguous' && r.why === 'unreadable', 'words that are not a date → asked, never guessed');

// ── the same suite with today = Thursday 19 Nov 2026 ──
check(eq(R('الخميس الجاي', THU), '2026-11-26'), 'Thursday today: «الخميس الجاي» → next week\'s 26 Nov');
check(eq(R('الخميس اللي جاي', THU), '2026-11-26'), 'Thursday today: «الخميس اللي جاي» → 26 Nov');
check(eq(R('ليلة الجمعة', THU), '2026-11-19', '2026-11-20', 'confirm'), 'Thursday today: «ليلة الجمعة» → tonight 19 → 20 (confirmed)');
check(eq(R('بكرة', THU), '2026-11-20') && eq(R('بعد بكرة', THU), '2026-11-21'), 'Thursday today: بكرة 20, بعد بكرة 21');
r = R('الويكند', THU);
check(r.status === 'confirm' && r.check_in === '2026-11-19' && r.check_out === '2026-11-21', 'Thursday today: «الويكند» → 19–21, confirmed');
check(eq(R('اليوم الخميس', THU), '2026-11-19'), 'Thursday today: «اليوم الخميس» → today');
check(eq(R('يوم تسعتاشر', THU), '2026-11-19'), 'Thursday today: «يوم تسعتاشر» → today');
check(eq(R('أول الشهر الجاي', THU), '2026-12-01'), 'Thursday today: «أول الشهر الجاي» → 1 Dec');
check(eq(R('٩ جمادى الآخرة', THU), '2026-11-19'), 'Thursday today: «٩ جمادى الآخرة» → today');
r = R('الأسبوع الجاي', THU);
check(r.status === 'ambiguous' && r.candidates[0] === '2026-11-22', 'Thursday today: «الأسبوع الجاي» → asked (Sunday 22 Nov)');

// ── today = Saturday 21 Nov 2026 ──
check(eq(R('الخميس الجاي', SAT), '2026-11-26'), 'Saturday today: «الخميس الجاي» → 26 Nov');
check(eq(R('ليلة الجمعة', SAT), '2026-11-26', '2026-11-27', 'confirm'), 'Saturday today: «ليلة الجمعة» → 26 → 27 (confirmed)');
check(eq(R('بكرة', SAT), '2026-11-22') && eq(R('بعد بكرة', SAT), '2026-11-23'), 'Saturday today: بكرة 22, بعد بكرة 23');
r = R('الويكند', SAT);
check(r.status === 'confirm' && r.check_in === '2026-11-26' && r.check_out === '2026-11-28', 'Saturday today: «الويكند» → the coming 26–28, confirmed');
check(eq(R('السبت الجاي', SAT), '2026-11-28'), 'Saturday today: «السبت الجاي» → next Saturday');
r = R('يوم تسعتاشر', SAT);
check(r.status === 'confirm' && r.check_in === '2026-12-19', 'Saturday today: «يوم تسعتاشر» has passed → 19 Dec, confirmed');
check(eq(R('أول الشهر الجاي', SAT), '2026-12-01'), 'Saturday today: «أول الشهر الجاي» → 1 Dec');

// English
check(eq(R('next Thursday', TUE), '2026-11-19') && eq(R('tomorrow', TUE), '2026-11-18') && eq(R('the 19th', TUE), '2026-11-19'), 'English: next Thursday, tomorrow, the 19th');
check(eq(R('19 November', TUE), '2026-11-19') && eq(R('Dec 1', TUE), '2026-12-01'), 'English month names');

// the display: weekday + Gregorian + Hijri
const longDate = (iso, L) => {
  const d = new Date(`${iso}T00:00:00Z`);
  const W = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  const M = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  return L === 'ar' ? `${W[d.getUTCDay()]} ${d.getUTCDate()} ${M[d.getUTCMonth()]} ${d.getUTCFullYear()}` : `Thu, ${d.getUTCDate()} Nov ${d.getUTCFullYear()}`;
};
check(stayDateText(longDate, '2026-11-19', 'ar') === 'الخميس 19 نوفمبر 2026 (9 جمادى الآخرة 1448)', 'the stay date «الخميس 19 نوفمبر 2026 (9 جمادى الآخرة 1448)»');
check(hijriText('2026-11-19', 'en') === '9 Jumada al-Akhirah 1448', 'the Hijri date in English');
check(fromHijri(1, 9, 1448, '2026-11-17') !== null && fromHijri(9, 6, null, '2026-11-17') === '2026-11-19', 'fromHijri: Ramadan 1448 exists, 9 Jumada al-Akhirah → 19 Nov');
check(normalize('أبيها يوم ١٩') === 'ابيها يوم 19' && wordsToDigits('واحد وعشرين نوفمبر') === '21 نوفمبر', 'normalize and spoken numbers');

// the engine uses the resolver, never the model's dates
const und = readFileSync(new URL('../supabase/functions/_shared/hub/understand.ts', import.meta.url), 'utf8');
const eng = readFileSync(new URL('../supabase/functions/_shared/hub/engine.ts', import.meta.url), 'utf8');
const prm = readFileSync(new URL('../docs/guest-hub/prompts.md', import.meta.url), 'utf8');
check(/resolveStay/.test(und) && /applyDates/.test(eng), 'understand.ts resolves the dates in code (applyDates → resolveStay), the engine calls it');
check(/arrival_text/.test(prm) && /Never compute/i.test(prm), 'prompts.md §1: the model returns the date words (arrival_text / departure_text) and never computes a date');

// ── H10 (18 Nov 2026): the brief's cases, today = Wednesday 18 Nov 2026 (Asia/Riyadh); the Hijri shown beside each from
// the same Umm al-Qura table. On 18 Nov «2026/12/2» was read as 12 Feb 2027 and «1448/6/22» as 22 Jun 2027. ──
const WED = '2026-11-18';
const H10 = [
  ['2 ديسمبر', '2026-12-02'], ['5 ديسمبر', '2026-12-05'], ['٢ ديسمبر', '2026-12-02'], ['2/12', '2026-12-02'], ['Dec 2', '2026-12-02'],
  ['8 جمادى الآخرة', '2026-11-18'], ['10 جمادى الآخرة 1448', '2026-11-20'],
  ['2026/12/2', '2026-12-02'], ['٢٠٢٦/١٢/٢', '2026-12-02'], ['2026-12-05', '2026-12-05'], ['يوم الاربعاء 2026/12/2', '2026-12-02'],
  ['2/12/2026', '2026-12-02'], ['١٤٤٨/٦/٨', '2026-11-18'], ['1448/6/10', '2026-11-20'], ['10/6/1448', '2026-11-20'],
];
for (const [w, iso] of H10) check(eq(R(w, WED), iso), `H10: «${w}» → ${iso} (got ${JSON.stringify(R(w, WED))})`);
check(hijriText('2026-11-18', 'ar') === '8 جمادى الآخرة 1448', 'H10: 18 Nov 2026 = 8 جمادى الآخرة 1448');
check(hijriText('2026-11-20', 'ar') === '10 جمادى الآخرة 1448', 'H10: 20 Nov 2026 = 10 جمادى الآخرة 1448');
check(hijriText('2026-12-02', 'ar') === '22 جمادى الآخرة 1448', `H10: 2 Dec 2026 = 22 جمادى الآخرة 1448 (got ${hijriText('2026-12-02', 'ar')})`);
{
  const r = resolveStay({ arrival_text: 'يوم الاربعاء 2026/12/2', departure_text: 'يوم السبت 2026/12/5' }, WED);
  check(eq(r, '2026-12-02', '2026-12-05'), `H10: «الدخول 2026/12/2 والخروج 2026/12/5» → 2–5 Dec (got ${JSON.stringify(r)})`);
  const t = resolveStay({ dates_text: 'الدخول يوم الاربعاء 2026/12/2 والخروج يوم السبت 2026/12/5' }, WED);
  check(eq(t, '2026-12-02', '2026-12-05'), `H10: the same in one text (got ${JSON.stringify(t)})`);
  const h = resolveStay({ arrival_text: '١٤٤٨/٦/٨', departure_text: '١٤٤٨/٦/١٠' }, '2026-11-17');
  check(eq(h, '2026-11-18', '2026-11-20'), `H10: a Hijri range «١٤٤٨/٦/٨ — ١٤٤٨/٦/١٠» is read, never refused (got ${JSON.stringify(h)})`);
  const typo = resolveStay({ arrival_text: '2026/12/2', departure_text: '2026/11/5' }, WED);
  check(typo.status === 'order' && typo.check_in === '2026-12-02', 'H10: a departure before the arrival → ONE order question');
}

// ── 30 Nov 2026 (Ahmed): relative day names — table-driven, a fixed "now" (DECISIONS.md 2026-11-30) ──
// The failing case: Shafa Road, a guest back from Umrah at 05:00 Riyadh on Monday 30 Nov 2026, «من الاثنين إلى الأربعاء»
// (two nights) — read as 7 → 9 Dec. A weekday equal to today's is TODAY; only «الجاي» / «القادم» / "next" moves it on.
const MON = '2026-11-30';
const S = (inp, today, hour = 12, prev = null) => resolveStay(inp, today, prev, hour);
r = S({ arrival_text: 'الاثنين', departure_text: 'الاربعاء' }, MON, 5);
check(r.check_in === '2026-11-30' && r.check_out === '2026-12-02' && r.nights === 2, 'THE 30 NOV CASE: «الاثنين» → «الاربعاء» at 05:00 Monday → 30 Nov → 2 Dec, 2 nights (it read 7 → 9 Dec)');
check(r.status === 'confirm' && r.why === 'relative' && r.candidates.join() === '2026-11-30,2026-12-02', 'THE 30 NOV CASE: relative words → confirmed with the guest before booking');
r = S({ dates_text: 'من الاثنين إلى الأربعاء' }, MON, 5);
check(r.check_in === '2026-11-30' && r.check_out === '2026-12-02', 'THE 30 NOV CASE as one text «من الاثنين إلى الأربعاء» → 30 Nov → 2 Dec');
const T = [
  // [words, today, hour, check_in, check_out|null, status, why|null, label]
  [{ arrival_text: 'الاثنين' }, MON, 12, MON, null, 'exact', null, "today's weekday alone → today"],
  [{ arrival_text: 'يوم الاثنين' }, MON, 12, MON, null, 'exact', null, '«يوم الاثنين» on a Monday → today'],
  [{ arrival_text: 'اثنين' }, MON, 12, null, null, 'ambiguous', null, '«اثنين» alone is the number two, never a weekday'],
  [{ arrival_text: 'يوم اثنين' }, MON, 12, MON, null, 'exact', null, '«يوم اثنين» (no «ال») → the weekday → today'],
  [{ arrival_text: 'الاثنين الجاي' }, MON, 12, '2026-12-07', null, 'exact', null, '«الاثنين الجاي» on a Monday → next week (7 Dec)'],
  [{ arrival_text: 'الاثنين القادم' }, MON, 12, '2026-12-07', null, 'exact', null, '«الاثنين القادم» → 7 Dec'],
  [{ arrival_text: 'next monday' }, MON, 12, '2026-12-07', null, 'exact', null, '"next Monday" on a Monday → 7 Dec'],
  [{ arrival_text: 'monday' }, MON, 12, MON, null, 'exact', null, '"Monday" on a Monday → today'],
  [{ arrival_text: 'الثلاثاء' }, MON, 12, '2026-12-01', null, 'exact', null, 'another weekday → its next occurrence (Tue 1 Dec)'],
  [{ arrival_text: 'الأحد' }, MON, 12, '2026-12-06', null, 'exact', null, 'Sunday on a Monday → 6 Dec (never the past Sunday)'],
  [{ arrival_text: 'الخميس الجاية' }, MON, 12, '2026-12-03', null, 'exact', null, '«الخميس الجاية» → the coming Thursday 3 Dec'],
  [{ arrival_text: 'الاثنين', departure_text: 'الاثنين' }, MON, 12, MON, '2026-12-07', 'confirm', 'relative', "arrival today's weekday, departure the same weekday → a week"],
  [{ arrival_text: 'اليوم', nights: 2 }, MON, 12, MON, '2026-12-02', 'confirm', 'relative', '«اليوم» + 2 nights → confirmed'],
  [{ arrival_text: 'الحين', nights: 1 }, MON, 14, MON, '2026-12-01', 'confirm', 'relative', '«الحين» at 14:00 → today'],
  [{ arrival_text: 'هالحين' }, MON, 16, MON, null, 'exact', null, '«هالحين» at 16:00 → today'],
  [{ arrival_text: 'الليلة', nights: 1 }, MON, 3, MON, '2026-12-01', 'confirm', 'night', '«الليلة» at 03:00 → the night question'],
  [{ arrival_text: 'الحين' }, MON, 5, MON, null, 'confirm', 'night', '«الحين» at 05:00 → the night question'],
  [{ arrival_text: 'now' }, MON, 1, MON, null, 'confirm', 'night', '"now" at 01:00 → the night question'],
  [{ arrival_text: 'tonight', nights: 2 }, MON, 6, MON, '2026-12-02', 'confirm', 'relative', '"tonight" at 06:00 → no longer ambiguous'],
  [{ arrival_text: 'اليوم', nights: 1 }, MON, 4, MON, '2026-12-01', 'confirm', 'relative', '«اليوم» at 04:00 is today (only tonight / now are asked)'],
  [{ arrival_text: 'بكرة', nights: 1 }, MON, 12, '2026-12-01', '2026-12-02', 'confirm', 'relative', '«بكرة» → 1 Dec, confirmed'],
  [{ arrival_text: 'بكره' }, MON, 12, '2026-12-01', null, 'exact', null, '«بكره» → 1 Dec (the departure still to come)'],
  [{ arrival_text: 'غدًا' }, MON, 12, '2026-12-01', null, 'exact', null, '«غدًا» → 1 Dec'],
  [{ arrival_text: 'بعد بكرة' }, MON, 12, '2026-12-02', null, 'exact', null, '«بعد بكرة» → 2 Dec'],
  [{ arrival_text: 'tomorrow', nights: 3 }, MON, 12, '2026-12-01', '2026-12-04', 'confirm', 'relative', '"tomorrow" + 3 nights'],
  [{ arrival_text: 'نهاية الأسبوع' }, MON, 12, '2026-12-03', '2026-12-05', 'confirm', 'weekend', '«نهاية الأسبوع» → Thu 3 → Sat 5 Dec'],
  [{ arrival_text: 'الويكند' }, MON, 12, '2026-12-03', '2026-12-05', 'confirm', 'weekend', '«الويكند» → Thu → Sat'],
  [{ arrival_text: '5/12', departure_text: '7/12' }, MON, 12, '2026-12-05', '2026-12-07', 'exact', null, '5/12 → 7/12: day/month (Saudi order), not relative'],
  [{ arrival_text: '٥/١٢', departure_text: '٧/١٢' }, MON, 12, '2026-12-05', '2026-12-07', 'exact', null, 'Arabic-Indic day/month'],
  [{ arrival_text: '3 ديسمبر', departure_text: '5 ديسمبر' }, MON, 12, '2026-12-03', '2026-12-05', 'exact', null, 'an Arabic month name'],
  [{ arrival_text: 'December 3', departure_text: 'December 5' }, MON, 12, '2026-12-03', '2026-12-05', 'exact', null, 'an English month name'],
  [{ arrival_text: '29 نوفمبر' }, MON, 12, null, null, 'past', 'past', 'a past check-in is never accepted'],
  [{ arrival_text: '22 جمادى الآخرة' }, MON, 12, '2026-12-02', null, 'exact', null, 'a Hijri date (Umm al-Qura)'],
];
for (const [inp, today, hour, ci, co, st, why, label] of T) {
  const x = S(inp, today, hour);
  const ok = x.status === st && (ci === null ? !x.check_in : x.check_in === ci) && (co === null || x.check_out === co) && (why === null || x.why === why);
  check(ok, `30 Nov table: ${label} — got ${x.status}/${x.why} ${x.check_in}→${x.check_out}`);
}
// the confirmation is asked once: the draft holding the dates, or the same dates repeated after the question, is a «نعم»
const rel = S({ arrival_text: 'الاثنين', departure_text: 'الاربعاء' }, MON, 12);
check(relativeConfirm(rel, { check_in: MON, check_out: '2026-12-02' }).status === 'exact', 'dates already on the draft → not asked again');
check(relativeConfirm(rel, { _dq: `confirm:relative:${MON},2026-12-02` }).status === 'exact', 'the same dates repeated after the question → taken as yes');
// an arrival read from relative words, then the nights in a later turn → the whole stay confirmed (the draft's _dates_rel)
const u0 = { arrival_text: 'بكرة', departure_text: null, dates_text: null, nights: null, check_in: null, check_out: null };
const a1 = applyDates({ ...u0 }, MON, null, null, 12);
check(a1.check_in === '2026-12-01' && a1.dates_rel === true, 'a relative arrival alone → exact arrival, marked for confirmation later');
const a2 = applyDates({ ...u0, arrival_text: null, nights: 2 }, MON, { check_in: '2026-12-01', check_out: null, _dates_rel: true }, null, 12);
check(a2.dates_read?.status === 'confirm' && a2.dates_read?.why === 'relative' && !a2.check_in, 'then «ليلتين» → the stay 1 → 3 Dec confirmed before booking');
// the clock: the model gets the Riyadh date, time and weekday in Arabic and English; the night hour only for the real today
const c5 = riyadhClock('2026-11-30T02:00:00Z');
check(c5.date === MON && c5.time === '05:00' && c5.weekday_ar === 'الاثنين' && c5.weekday_en === 'Monday', 'riyadhClock: 02:00 UTC = 05:00 Monday in Riyadh');
check(nowLine(MON, '2026-11-30T02:12:00Z') === 'NOW (Asia/Riyadh): 2026-11-30 05:12, Monday / الاثنين', 'nowLine: date, time, weekday in English and Arabic');
check(hourFor(MON, '2026-11-30T02:00:00Z') === 5 && hourFor('2026-11-17', '2026-11-30T02:00:00Z') === null, "hourFor: only when the clock's date is the turn's today");

// ── 1 Dec 2026 (Ahmed, in chat): the confirmation line's dates, the nights wording, the after-midnight question ──
const D1 = '2026-12-01';
check(confirmDateText('2026-11-30', 'ar', '2026-11-30') === 'الاثنين 30 نوفمبر', `confirm date ar, this year: «${confirmDateText('2026-11-30', 'ar', '2026-11-30')}»`);
check(confirmDateText('2026-12-02', 'en', '2026-11-30') === 'Wednesday 2 December', `confirm date en, this year: "${confirmDateText('2026-12-02', 'en', '2026-11-30')}"`);
check(confirmDateText('2027-01-03', 'ar', '2026-12-30') === 'الأحد 3 يناير 2027', 'confirm date: the year only when the stay is not in this year');
check(confirmDateText('2027-01-03', 'en', '2026-12-30') === 'Sunday 3 January 2027', 'confirm date en: the year next year');
check(!/\(/.test(confirmDateText('2026-12-10', 'ar', D1)), 'confirm date: no Hijri unless the guest wrote one');
check(confirmDateText('2026-11-30', 'ar', '2026-11-30', true) === `الاثنين 30 نوفمبر (${hijriText('2026-11-30', 'ar')})`, 'confirm date: the Hijri date when the guest wrote one');
check(confirmDateText('2026-11-30', 'en', '2026-11-30', true) === `Monday 30 November (${hijriText('2026-11-30', 'en')})`, 'confirm date en: the Hijri date when written');
// the filled example of Ahmed's message
const ex = fixed('dates_confirm', 'ar', { check_in: confirmDateText('2026-11-30', 'ar', '2026-11-30'), check_out: confirmDateText('2026-12-02', 'ar', '2026-11-30'), nights_text: nightsText(2, 'ar') });
check(ex === 'للتأكيد: إقامتك من الاثنين 30 نوفمبر إلى الأربعاء 2 ديسمبر، ليلتان. هل هذا صحيح؟', `the Arabic example: «${ex}»`);
const exEn = fixed('dates_confirm', 'en', { check_in: confirmDateText('2026-11-30', 'en', '2026-11-30'), check_out: confirmDateText('2026-12-02', 'en', '2026-11-30'), nights_text: nightsText(2, 'en') });
check(exEn === 'To confirm: your stay is from Monday 30 November to Wednesday 2 December, 2 nights. Is that right?', `the English example: "${exEn}"`);
// nights: 1 «ليلة واحدة», 2 «ليلتان», 3–10 «N ليالٍ», 11 and above «N ليلة»; "1 night" / "N nights"
for (const [k, ar, en] of [[1, 'ليلة واحدة', '1 night'], [2, 'ليلتان', '2 nights'], [3, '3 ليالٍ', '3 nights'], [7, '7 ليالٍ', '7 nights'], [10, '10 ليالٍ', '10 nights'], [11, '11 ليلة', '11 nights'], [15, '15 ليلة', '15 nights'], [30, '30 ليلة', '30 nights'], [100, '100 ليلة', '100 nights']]) {
  check(nightsText(k, 'ar') === ar, `nights ${k} ar: «${nightsText(k, 'ar')}» ≠ «${ar}»`);
  check(nightsText(k, 'en') === en, `nights ${k} en: "${nightsText(k, 'en')}" ≠ "${en}"`);
}
// the after-midnight question: one question, two buttons, today's weekday and date
const nq = fixed('dates_night', 'ar', { weekday_date: confirmDateText(D1, 'ar', D1) });
check(nq === 'هل وصولك الآن، أم مساء اليوم الثلاثاء 1 ديسمبر؟', `the night question ar: «${nq}»`);
const nqEn = fixed('dates_night', 'en', { weekday_date: confirmDateText(D1, 'en', D1) });
check(nqEn === 'Are you arriving now, or this evening, Tuesday 1 December?', `the night question en: "${nqEn}"`);
check(JSON.stringify({ ar: COPY.dates_night.buttons.ar, en: COPY.dates_night.buttons.en }) === JSON.stringify({ ar: ['أصل الآن', 'مساء اليوم'], en: ['Arriving now', 'This evening'] }), 'the night buttons from copy.md');
for (const b of [...COPY.dates_night.buttons.ar, ...COPY.dates_night.buttons.en]) check([...b].length <= 20, `button ≤ 20: ${b}`);
check(nightButtonForText('أصل الآن') === 'hubn:now' && nightButtonForText('مساء اليوم') === 'hubn:evening' && nightButtonForText('This evening') === 'hubn:evening' && nightButtonForText('arriving now') === 'hubn:now', 'typed titles → the night ids');
check(nightButtonForText('نعم') === null, 'another word is not a night button');

if (fails.length) {
  console.error(`hub-dates-check: ${fails.length} of ${n} failed`);
  for (const f of fails) console.error(`  ✗ ${f}`);
  process.exit(1);
}
console.log(`hub-dates-check: ${n} checks passed`);
