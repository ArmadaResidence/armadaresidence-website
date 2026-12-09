// Offers — one total everywhere (2 Nov 2026, DECISIONS.md 2026-11-02 «Offers…»): for each offer type, the quote the
// price engine returns (public.price_stay_offer — the figures of supabase/tests/offers.sql P1–P6: a 200 / 150 / 200 room,
// 2 adults, breakfast 20 per adult) goes through the guest and reception emails and the WhatsApp «booking_confirmed»
// message; every one of them must state the same total the quote and the stored booking carry (offers.sql Q2 proves
// quote = submit_booking = the stored row on a preview branch), name the offer and its discount, and never present the
// total before the offer as the amount to pay.
//   node scripts/offers-engine-check.mjs
import { readFileSync } from 'node:fs';
import { bookingConfirmation, bookingConfirmed, bookingNotification, confirmedNotification, sar } from '../supabase/functions/booking-request/email.ts';
import { waParams } from '../supabase/functions/booking-request/whatsapp.ts';
import { VAT_RATE_PCT, vatSplit } from '../supabase/functions/booking-request/rules.ts';

const content = JSON.parse(readFileSync('supabase/functions/booking-request/content.generated.json', 'utf8'));
const fails = [];
let checks = 0;
const check = (ok, label, detail = '') => {
  checks++;
  if (!ok) fails.push(`${label}${detail ? ` — ${detail}` : ''}`);
};

const nights = [
  { night: '2026-11-12', price: 200 },
  { night: '2026-11-13', price: 150, label: 'QA', label_en: 'QA' },
  { night: '2026-11-14', price: 200 },
];
const base = { nights, count: 3, room_total: 550, breakfast: 'without', breakfast_total: 0, extra_beds: 0, extra_bed_fee: 50, extra_beds_total: 0, currency: 'SAR' };
const offer = (kind, discount, extra = {}) => ({ slug: `qa-${kind}`, title_ar: `عرض ${kind}`, title_en: `Offer ${kind}`, kind, promo_code: null, discount, ...extra });
// [label, quote] — the engine's own figures (offers.sql)
const cases = [
  ['percent 10 %', { ...base, base_total: 550, discount: 55, total: 495, offer: offer('percent', 55, { percent: 10 }) }],
  ['fixed price 160', { ...base, base_total: 550, discount: 80, total: 470, offer: offer('fixed_price', 80, { fixed_price: 160 }) }],
  ['free breakfast', { ...base, breakfast: 'with', breakfast_total: 120, base_total: 670, discount: 120, total: 550, offer: offer('free_breakfast', 120) }],
  ['stay 3 pay 2', { ...base, base_total: 550, discount: 150, total: 400, offer: offer('stay_pay', 150, { stay_nights: 3, stay_pay_mode: 'per_booking' }) }],
  ['promo code 10 %', { ...base, base_total: 550, discount: 55, total: 495, offer: offer('percent', 55, { percent: 10, promo_code: 'QA-TEN' }) }],
  ['no offer', { ...base, base_total: 550, discount: 0, total: 550, offer: null }],
];

const booking = {
  ref: 'AR-20991231-QOFR', locale: 'ar', branch: 'airport-road', room: 'one-bedroom-suite', check_in: '2026-11-12', check_out: '2026-11-15', nights: 3,
  adults: 2, children: 0, extraBeds: 0, extraBedFee: 50, needsCoordination: false, capacity: 2, breakfast: 'without',
  name: 'ضيف تجريبي', phone: '+966500000000', email: 'guest@example.com', notes: '', receivedAt: '2026-11-02 12:00 (Asia/Riyadh)',
};
const plain = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');

for (const [label, q] of cases) {
  const d = { ...booking, breakfast: q.breakfast, quote: q, confirmedBy: null };
  const guest = bookingConfirmed(content, d);
  const hotel = confirmedNotification(content, d);
  for (const L of ['ar', 'en']) {
    const total = sar(q.total, L);
    const Q = content.quote[L];
    // the guest email carries both languages; the reception email is Arabic only
    for (const [who, mail] of [['guest', guest], ...(L === 'ar' ? [['reception', hotel]] : [])]) {
      const html = plain(mail.html);
      check(html.includes(`${Q.total_line} ${total}`), `${label}: ${who} email (${L}) states the total ${total}`);
      check(mail.text.includes(`${Q.total_line}: ${total}`), `${label}: ${who} text/plain (${L}) states the total ${total}`);
      if (q.offer) {
        const named = `${sar(q.discount, L)} — ${q.offer[`title_${L}`]}`;
        check(html.includes(Q.discount_line) && html.includes(named), `${label}: ${who} email (${L}) names the offer and its discount`, named);
        check(!html.includes(`${Q.total_line} ${sar(q.base_total, L)}`), `${label}: ${who} email (${L}) never shows the total before the offer as the total`);
      } else {
        check(!html.includes(Q.discount_line), `${label}: ${who} email (${L}) has no offer line`);
      }
    }
    const wa = waParams(content, 'booking_confirmed', { ref: booking.ref, locale: L, branch: booking.branch, room: booking.room, check_in: booking.check_in, check_out: booking.check_out, name: booking.name, phone: booking.phone, quote: q });
    check(wa[6] === total, `${label}: WhatsApp {{7}} (${L}) = ${total}`, wa[6]);
  }
}

// a request (no price in the email): the offer and its discount for reception and the guest, and the code
const req = { ...booking, offer: offer('percent', 55, { promo_code: 'QA-TEN' }), promoCode: 'QA-TEN' };
for (const [who, mail] of [['reception request', bookingNotification(content, req)], ['guest request', bookingConfirmation(content, req)]]) {
  const html = plain(mail.html);
  check(html.includes('عرض percent') && html.includes(sar(55, 'ar')), `${who}: names the offer and its discount`);
  check(html.includes('QA-TEN'), `${who}: carries the promo code`);
}
const reqCode = { ...booking, offer: null, promoCode: 'QA-TEN' };
check(plain(bookingNotification(content, reqCode).html).includes('QA-TEN'), 'a request without a priced room still carries the promo code to reception');

// the guests line in the guest emails (Ahmed, 7 Dec 2026): Arabic counts agree with their number — «بالغ واحد / بالغان /
// 3 بالغين / 11 بالغًا», «طفل واحد / طفلان / 3 أطفال / 11 طفلًا» — in the request-received and the confirmed email alike
// (the functions' content.generated.json, built from ui.json → form.plural). Offline: nothing is sent.
const GUESTS = [
  [1, 0, 'بالغ واحد', '1 adult'],
  [2, 0, 'بالغان', '2 adults'],
  [2, 2, 'بالغان · طفلان', '2 adults · 2 children'],
  [3, 1, '3 بالغين · طفل واحد', '3 adults · 1 child'],
  [4, 3, '4 بالغين · 3 أطفال', '4 adults · 3 children'],
  [11, 11, '11 بالغًا · 11 طفلًا', '11 adults · 11 children'],
];
const noBreaks = (t) => t.replace(/ /g, ' ');
for (const [adults, children, ar, en] of GUESTS) {
  const d = { ...booking, adults, children, quote: cases[5][1], confirmedBy: null };
  for (const [who, mail] of [['request received', bookingConfirmation(content, d)], ['confirmed', bookingConfirmed(content, d)]]) {
    for (const [L, want] of [['ar', ar], ['en', en]]) {
      check(noBreaks(plain(mail.html)).includes(want), `guests ${adults} + ${children}: ${who} email (${L}) reads «${want}»`);
      check(noBreaks(mail.text).includes(want), `guests ${adults} + ${children}: ${who} text/plain (${L}) reads «${want}»`);
    }
    check(!noBreaks(plain(mail.html)).includes('2 بالغين') && !noBreaks(plain(mail.html)).includes('2 أطفال'), `guests ${adults} + ${children}: ${who} email never «2 بالغين» / «2 أطفال»`);
  }
}

// ── the VAT breakdown (Ahmed, 9 Dec 2026 — DECISIONS.md 2026-12-09, part B): prices stay VAT-inclusive; the guest's
// confirmation shows the price before VAT and the VAT above the unchanged total, both from vatSplit (rules.ts — the ONE
// place of the rate); before VAT + VAT = the total to the halala; the rate is never typed in the copy; the internal
// emails keep their one-page print without the two rows.
check(VAT_RATE_PCT === 15, 'VAT: the rate is 15 % (rules.ts VAT_RATE_PCT)', String(VAT_RATE_PCT));
for (const [total, net, vat] of [[910, 791.3, 118.7], [1150, 1000, 150], [633, 550.43, 82.57], [495, 430.43, 64.57], [0.01, 0.01, 0], [200, 173.91, 26.09]]) {
  const sp = vatSplit(total);
  check(sp.net === net && sp.vat === vat, `VAT: vatSplit(${total}) = ${net} + ${vat}`, JSON.stringify(sp));
}
for (let c = 1; c <= 600000; c += 997) {
  const total = c / 100;
  const sp = vatSplit(total);
  const exact = (total * VAT_RATE_PCT) / (100 + VAT_RATE_PCT);
  if (Math.round(sp.net * 100) + Math.round(sp.vat * 100) !== c || Math.abs(sp.vat - exact) > 0.005 + 1e-9 || Math.round(sp.vat * 100) / 100 !== sp.vat) {
    check(false, `VAT: vatSplit(${total}) adds up and rounds to the halala`, JSON.stringify(sp));
    break;
  }
}
for (const L of ['ar', 'en']) {
  const Q = content.quote[L];
  check(typeof Q.vat_base_line === 'string' && Q.vat_base_line.length > 0, `VAT: ui.json quote.vat_base_line (${L})`);
  check(typeof Q.vat_line === 'string' && Q.vat_line.includes('{rate}') && !/\d/.test(Q.vat_base_line + Q.vat_line.replace('{rate}', '')), `VAT: the rate is filled from VAT_RATE_PCT, never typed (${L})`, Q.vat_line);
}
for (const [label, q] of cases) {
  const d = { ...booking, breakfast: q.breakfast, quote: q, confirmedBy: null };
  const guest = bookingConfirmed(content, d);
  const hotel = confirmedNotification(content, d);
  const sp = vatSplit(q.total);
  for (const L of ['ar', 'en']) {
    const Q = content.quote[L];
    const netRow = `${Q.vat_base_line} ${sar(sp.net, L)}`;
    const vatRow = `${Q.vat_line.replace('{rate}', String(VAT_RATE_PCT))} ${sar(sp.vat, L)}`;
    const html = plain(guest.html);
    check(html.includes(netRow) && html.includes(vatRow), `VAT ${label}: guest email (${L}) shows «${netRow}» and «${vatRow}»`);
    check(guest.text.includes(netRow.replace(`${Q.vat_base_line} `, `${Q.vat_base_line}: `)) && guest.text.includes(vatRow.replace(' ' + sar(sp.vat, L), `: ${sar(sp.vat, L)}`)), `VAT ${label}: guest text/plain (${L}) shows both rows`);
    const iNet = html.indexOf(netRow), iVat = html.indexOf(vatRow), iTot = html.indexOf(`${Q.total_line} ${sar(q.total, L)}`);
    check(iNet >= 0 && iNet < iVat && iVat < iTot, `VAT ${label}: guest email (${L}) — before VAT, VAT, then the total`);
  }
  check(!plain(hotel.html).includes(content.quote.ar.vat_base_line), `VAT ${label}: the reception email keeps its one-page print (no VAT rows)`);
  check(Math.round(sp.net * 100) + Math.round(sp.vat * 100) === Math.round(q.total * 100), `VAT ${label}: before VAT + VAT = ${q.total}`);
}
// the form and the success page compute it with the same helper and copy (the browser check booking-instant-check reads them)
for (const f of ['src/lib/booking-form.ts', 'src/pages/[...lang]/booking/success.astro']) {
  const src = readFileSync(f, 'utf8');
  check(src.includes('vatSplit(') && src.includes('VAT_RATE_PCT') && src.includes('vat_base_line') && src.includes('vat_line'), `VAT: ${f} uses vatSplit, VAT_RATE_PCT and the copy`);
}

console.log(`${checks} checks`);
if (fails.length) {
  console.log(`FAIL (${fails.length})`);
  for (const f of fails) console.log(`  - ${f}`);
  process.exit(1);
}
console.log('✓ offers: the same total in the quote, the stored booking (offers.sql), the guest and reception emails and WhatsApp; the offer and its discount named; the guest confirmation VAT rows add up to the total');
