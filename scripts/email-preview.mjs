// Email previews (Part C, 23 Oct 2026; + the dashboard staff emails 26 Oct 2026): renders the booking-request emails with the REAL layout
// (supabase/functions/booking-request/email.ts, loaded by Node's type stripping) and the generated content, then
// screenshots each at 600 px and 375 px, light and dark (prefers-color-scheme), with Playwright.
// Sample data only (clearly marked «تجربة» / test). The logo loads from public/ so the preview works before deploy.
//   node scripts/email-preview.mjs            → screenshots/email/*.png + *.html, and a .txt with each text part
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  bookingCancelled,
  bookingConfirmation,
  bookingConfirmed,
  bookingNotification,
  clubWelcome,
  confirmedNotification,
  deployAlertMail,
  diningOpening,
  jobApplicationAlert,
  jobApplicationConfirmation,
  jobApplicationNotification,
  loginCodeMail,
  memberOffer,
  lowInventoryAlert,
  partnerConfirmation,
  partnerNotification,
  staffLinkMail,
} from '../supabase/functions/booking-request/email.ts';

const content = JSON.parse(readFileSync('supabase/functions/booking-request/content.generated.json', 'utf8'));
content.email_logo_url = pathToFileURL(resolve('public/email/armada-residence-logo-reversed@2x.png')).href;

const OUT = 'screenshots/email';
mkdirSync(OUT, { recursive: true });

const booking = {
  ref: 'AR-20261023-TEST',
  locale: 'ar',
  branch: 'airport-road',
  room: 'one-bedroom-suite',
  check_in: '2026-11-02',
  check_out: '2026-11-05',
  nights: 3,
  adults: 3,
  children: 1,
  extraBeds: 1,
  extraBedFee: 50,
  needsCoordination: false,
  capacity: 2,
  breakfast: 'with',
  name: 'تجربة النظام',
  phone: '+966500000000',
  email: 'guest@example.com',
  notes: 'TEST — ignore',
  receivedAt: '2026-10-23 14:05 (Asia/Riyadh)',
};
const partner = {
  ref: 'AR-20261023-PTST',
  locale: 'ar',
  requestType: 'umrah-group',
  organisation: 'شركة تجربة للسفر',
  branch: 'both',
  check_in: '2026-11-10',
  check_out: '2026-11-13',
  nights: 3,
  guests: 40,
  rooms: 20,
  meals: 'breakfast',
  name: 'تجربة النظام',
  phone: '+966500000000',
  email: 'partner@example.com',
  notes: 'TEST — ignore',
  receivedAt: '2026-10-23 14:07 (Asia/Riyadh)',
};

// phase 2a (25 Oct 2026): a confirmed 3-night stay with breakfast for 2 adults + a child of 8 — sample figures only
const confirmed = {
  ...booking,
  room: 'two-bedroom-suite',
  adults: 2,
  children: 1,
  extraBeds: 0,
  capacity: 4,
  quote: {
    nights: [
      { night: '2026-11-02', price: 240 },
      { night: '2026-11-03', price: 240 },
      { night: '2026-11-04', price: 280, label: 'نهاية الأسبوع' },
    ],
    count: 3,
    room_total: 760,
    breakfast: 'with',
    breakfast_total: 150,
    extra_beds: 0,
    extra_bed_fee: 50,
    extra_beds_total: 0,
    total: 910,
  },
  confirmedBy: null,
};

const mails = {
  'booking-notification': bookingNotification(content, booking),
  'booking-confirmation': bookingConfirmation(content, booking),
  'booking-confirmed-guest': bookingConfirmed(content, confirmed),
  'booking-confirmed-notification': confirmedNotification(content, confirmed),
  // an offer (2 Nov 2026): the guest and reception see the total before it, its name, its code and the discount
  'booking-confirmed-guest-offer': bookingConfirmed(content, { ...confirmed, quote: { ...confirmed.quote, base_total: 910, discount: 76, total: 834, offer: { slug: 'winter-stay', title_ar: 'خصم الشتاء على الإقامة', title_en: 'Winter stay discount', kind: 'percent', promo_code: 'WINTER10', discount: 76 } } }),
  'booking-notification-offer': bookingNotification(content, { ...booking, offer: { slug: 'winter-stay', title_ar: 'خصم الشتاء على الإقامة', title_en: 'Winter stay discount', kind: 'percent', promo_code: 'WINTER10', discount: 76 }, promoCode: 'WINTER10' }),
  'booking-confirmation-offer': bookingConfirmation(content, { ...booking, offer: { slug: 'winter-stay', title_ar: 'خصم الشتاء على الإقامة', title_en: 'Winter stay discount', kind: 'percent', promo_code: 'WINTER10', discount: 76 }, promoCode: 'WINTER10' }),
  'booking-confirmed-by-staff-notification': confirmedNotification(content, { ...confirmed, confirmedBy: 'استقبال طريق المطار', quote: { ...confirmed.quote, breakfast: 'without', breakfast_total: 0, total: 760 } }),
  // seasonal meals (13 Dec 2026): a plan added in the dashboard — its names and its meals' names travel with the quote
  'booking-confirmed-guest-new-plan': bookingConfirmed(content, { ...confirmed, quote: { ...confirmed.quote, breakfast: 'without', breakfast_total: 0, meal_plan: 'ramadan_package', meal_plan_name_ar: 'باقة رمضان', meal_plan_name_en: 'Ramadan package', meals_total: 600,
    meals: { lines: [{ meal: 'iftar', name_ar: 'الإفطار الرمضاني', name_en: 'Iftar', total: 420 }, { meal: 'suhoor', name_ar: 'السحور', name_en: 'Suhoor', total: 180 }] }, total: 1360 } }),
  'booking-confirmed-notification-new-plan': confirmedNotification(content, { ...confirmed, quote: { ...confirmed.quote, breakfast: 'without', breakfast_total: 0, meal_plan: 'ramadan_package', meal_plan_name_ar: 'باقة رمضان', meal_plan_name_en: 'Ramadan package', meals_total: 600,
    meals: { lines: [{ meal: 'iftar', name_ar: 'الإفطار الرمضاني', name_en: 'Iftar', total: 420 }, { meal: 'suhoor', name_ar: 'السحور', name_en: 'Suhoor', total: 180 }] }, total: 1360 } }),
  'booking-notification-new-plan': bookingNotification(content, { ...booking, breakfast: 'without', mealPlan: 'ramadan_package', mealPlanName: { ar: 'باقة رمضان', en: 'Ramadan package' } }),
  // seasonal meals, session 2 (13 Dec 2026): an event meal on the booking — its row, its price for the party and the plan's
  // dinner of that night taken off (half board, the event replaces it)
  'booking-confirmed-guest-event': bookingConfirmed(content, { ...confirmed, quote: { ...confirmed.quote, total: 1360, event_total: 280,
    event: { id: '11111111-2222-4333-8444-555555555555', name_ar: 'عشاء ليلة رأس السنة', name_en: 'New Year gala dinner', date: '2026-12-31', ok: true, people: 2, gross: 400, dinner_credit: { night: '2026-12-31', total: 120 }, total: 280 } } }),
  'booking-confirmed-notification-event': confirmedNotification(content, { ...confirmed, quote: { ...confirmed.quote, total: 1360, event_total: 280,
    event: { id: '11111111-2222-4333-8444-555555555555', name_ar: 'عشاء ليلة رأس السنة', name_en: 'New Year gala dinner', date: '2026-12-31', ok: true, people: 2, gross: 400, dinner_credit: { night: '2026-12-31', total: 120 }, total: 280 } } }),
  'booking-notification-event': bookingNotification(content, { ...booking, mealEvent: { id: '11111111-2222-4333-8444-555555555555', name_ar: 'عشاء ليلة رأس السنة', name_en: 'New Year gala dinner', date: '2026-12-31', ok: true, people: 2, gross: 400, total: 400 } }),
  'low-inventory-alert': lowInventoryAlert(content, { ref: 'AR-20261023-TEST', branch: 'airport-road', room: 'two-bedroom-suite', nights: [{ night: '2026-11-02', left: 1 }, { night: '2026-11-03', left: 0 }] }),
  'booking-cancelled': bookingCancelled(content, { ...confirmed, cancelReason: { ar: content.cancel_reasons.reasons.guest_request.guest_ar, en: content.cancel_reasons.reasons.guest_request.guest_en } }),
  'booking-notification-no-email': bookingNotification(content, { ...booking, email: '' }),
  'booking-notification-coordination-no-email': bookingNotification(content, { ...booking, branch: 'shafa-road', room: 'king-room', adults: 3, children: 0, extraBeds: 0, needsCoordination: true, capacity: 2, breakfast: 'without', email: '' }),
  'partner-notification': partnerNotification(content, partner),
  'partner-confirmation': partnerConfirmation(content, partner),
  // dashboard staff emails (26 Oct 2026): the Auth templates with a sample link (GoTrue fills the real one) and the code
  'staff-invite': staffLinkMail(content, { kind: 'invite', link: 'https://admin.armadaresidence.com/set-password?token_hash=pkce_0123456789abcdef0123456789abcdef0123456789abcdef01234567&type=invite' }),
  'staff-recovery': staffLinkMail(content, { kind: 'recovery', link: 'https://admin.armadaresidence.com/set-password?token_hash=pkce_0123456789abcdef0123456789abcdef0123456789abcdef01234567&type=recovery' }),
  // careers (28 Oct 2026): the jobs mailbox (CV attached at send time), the applicant, the purge alert to the admins
  'job-application': jobApplicationNotification(content, { ref: 'AR-20261028-JOBS', locale: 'ar', name: 'تجربة النظام', phone: '+966500000000', email: 'applicant@example.com', nationality: 'EG', department: 'front-office', branch: 'any', city: 'الطائف', experience: '1-3', available_from: '2026-12-01', note: 'TEST — ignore', linkedin: 'https://www.linkedin.com/in/test', cvFile: 'CV-AR-20261028-JOBS.pdf', cvBytes: 245760, receivedAt: '2026-10-28 14:05 (Asia/Riyadh)' }),
  'job-application-confirmation': jobApplicationConfirmation(content, { ref: 'AR-20261028-JOBS', name: 'تجربة النظام' }),
  'job-application-purge-alert': jobApplicationAlert(content, { ref: 'AR-20261028-JOBS', department: 'front-office', branch: 'airport-road', submittedAt: '2026-10-21 14:05 (Asia/Riyadh)', attempts: 12, lastError: 'resend 401 API key is invalid' }),
  'staff-login-code': loginCodeMail(content, { code: '482917', requestedAt: '2026-10-26T12:41:00Z', device: 'Chrome · Windows' }),
  // dining (2 Nov 2026): the one opening email of «أبلغني عند الافتتاح»
  'dining-opening': diningOpening(content, { slug: 'lario', branch: 'airport-road', nameAr: 'لاريو — مطعم ومقهى عالمي', nameEn: 'LARIO — International Dining & Café' }),
  // «إياب» (3 Nov 2026): the welcome email of a sign-up with an email
  'club-welcome': clubWelcome(content, { unsubscribe: { ar: 'https://armadaresidence.com/club/unsubscribe/?t=00000000-0000-4000-8000-000000000000.0123456789abcdef0123456789abcdef', en: 'https://armadaresidence.com/en/club/unsubscribe/?t=00000000-0000-4000-8000-000000000000.0123456789abcdef0123456789abcdef' } }),
  // the welcome of a sign-up that gave a name (8 Nov 2026): «حيّاك دايم يا أحمد.»
  'club-welcome-named': clubWelcome(content, { name: 'أحمد محمد حلمي', unsubscribe: { ar: 'https://armadaresidence.com/club/unsubscribe/?t=x', en: 'https://armadaresidence.com/en/club/unsubscribe/?t=x' } }),
  // «إرسال للأعضاء» (3 Nov 2026): a member-only offer with its code
  'club-member-offer': memberOffer(content, { titleAr: 'خصم 15٪ لأعضاء إياب', titleEn: '15% off for club members', descriptionAr: 'على كل الليالي حتى نهاية الشهر في فرع طريق المطار.', descriptionEn: 'On every night until the end of the month at Airport Road.', code: 'CLUB15', validTo: '2026-11-30', book: { ar: 'https://armadaresidence.com/booking/?promo=CLUB15', en: 'https://armadaresidence.com/en/booking/?promo=CLUB15' }, unsubscribe: { ar: 'https://armadaresidence.com/club/unsubscribe/?t=x', en: 'https://armadaresidence.com/en/club/unsubscribe/?t=x' } }),
  // the site-deploy alert to the admins (6 Nov 2026): a failed dashboard rebuild and the watchdog's stop
  'deploy-alert': deployAlertMail(content, { kind: 'deploy', run_url: 'https://github.com/ArmadaResidence/armadaresidence-website/actions/runs/42112958082', commit: '1020de3f00000000000000000000000000000000', commit_title: 'fix(qa): hero loop budgets follow the new spec', event: 'dashboard', failed_step: 'build › QA gate (qa.py exits non-zero on any failure)', started_at: '2026-11-05T21:28:30Z', last_success_at: '2026-11-05T20:50:00Z', test: true }),
  'deploy-alert-watchdog': deployAlertMail(content, { kind: 'watchdog', run_url: 'https://github.com/ArmadaResidence/armadaresidence-website/actions/runs/42112958082', commit: '1020de3f00000000000000000000000000000000', commit_title: null, event: 'watchdog', failed_step: null, started_at: '2026-11-05T21:28:30Z', last_success_at: null, test: true }),
};

const browser = await chromium.launch({ channel: 'chrome' });
const shots = [];
for (const [name, mail] of Object.entries(mails)) {
  writeFileSync(`${OUT}/${name}.html`, mail.html);
  writeFileSync(`${OUT}/${name}.txt`, `Subject: ${mail.subject}\n\n${mail.text}\n`);
  if (!mail.text || mail.text.trim().length < 40) throw new Error(`${name}: text/plain part is empty`);
  for (const width of name.endsWith('no-email') ? [600] : [600, 375]) {
    for (const scheme of name.endsWith('no-email') ? ['light'] : ['light', 'dark']) {
      const ctx = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: scheme, deviceScaleFactor: 1 });
      const page = await ctx.newPage();
      await page.goto(pathToFileURL(resolve(`${OUT}/${name}.html`)).href, { waitUntil: 'load' });
      const file = `${OUT}/${name}-${width}-${scheme}.png`;
      await page.screenshot({ path: file, fullPage: true });
      shots.push(file);
      await ctx.close();
    }
  }
}
await browser.close();
console.log(`${shots.length} screenshots in ${OUT}/`);
for (const [name, mail] of Object.entries(mails)) console.log(`  ${name}: "${mail.subject}" — html ${mail.html.length} B, text ${mail.text.length} B`);
