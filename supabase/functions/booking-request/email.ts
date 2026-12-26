/**
 * Email layout for the four booking-request emails (Part C, 23 Oct 2026): booking notification, booking
 * "request received" to the guest, partner notification, partner confirmation.
 *
 * One shared, Outlook-safe frame: table layout, inline CSS (plus a <style> block only for the mobile and dark-mode
 * overrides that clients honour), max-width 600 px, bulletproof buttons (VML for Outlook, a styled <a> elsewhere),
 * a hidden preheader, color-scheme meta for dark mode, and a real text/plain part for every message. Brand: navy
 * #142A3B, bronze #A97C50, porcelain #F3EFE7 (emails cannot read the site's CSS variables, so the hex values are
 * inline here). Fonts: IBM Plex Sans Arabic / Manrope with safe fallback stacks. The only image is the logo, a 2x
 * PNG of the approved SVG (emails cannot show SVG — scripts/email-logo.mjs).
 *
 * Pure TypeScript with erasable syntax only; its one runtime import is rules.ts (itself import-free — the VAT rate and
 * split, 9 Dec 2026): the Edge Function (Deno) sends it and scripts/email-preview.mjs (Node) renders the same output
 * for review. Copy comes only from content/ (approved); no wording is written here.
 */
import { VAT_RATE_PCT, vatSplit } from './rules.ts';

// deno-lint-ignore no-explicit-any
type Content = any;
type Locale = 'ar' | 'en';

export interface Mail {
  subject: string;
  html: string;
  text: string;
}

export interface BookingMail {
  ref: string;
  locale: Locale;
  branch: string;
  room: string;
  /** the room-type name the booking was made with (reservations.room_name_ar / _en, 10 Nov 2026) — wins over content */
  roomName?: { ar: string | null; en: string | null } | null;
  check_in: string;
  check_out: string;
  nights: number;
  adults: number;
  /** NULL when the guest was not asked (room only in the step form, 6 Dec 2026) — staff see «—», never 0 */
  children: number | null;
  /** the meal plan (6 Dec 2026): its code and, when the booking carries them, its names as the guest saw them */
  mealPlan?: string | null;
  mealPlanName?: { ar: string | null; en: string | null } | null;
  /** extra beds requested (0–2) and the fee per bed per night at request time (pricing.json) */
  extraBeds: number;
  extraBedFee: number;
  /** adults > capacity + extra beds requested (never blocks); the capacity it was measured against */
  needsCoordination: boolean;
  capacity: number;
  breakfast: 'with' | 'without';
  name: string;
  phone: string;
  email: string;
  notes: string;
  receivedAt: string;
  /** the offer the stay was priced with (2 Nov 2026, «العروض») and the promo code the guest entered ('' / absent = none) */
  offer?: QuoteOffer | null;
  promoCode?: string;
  /** the event meal of the booking (13 Dec 2026, «وجبات المناسبات»): the snapshot internal.price_event wrote — a request
   *  without a room price carries it here; a priced stay also in quote.event */
  mealEvent?: EventQuote | null;
  /** the guest «إلغاء الحجز» only (9 Nov 2026): the guest phrase of the reason staff picked, both languages
   *  (cancel-reasons.ts → guestReason; content/policies.json → cancellation_reasons) — the row «سبب الإلغاء: …» */
  cancelReason?: { ar: string; en: string } | null;
  /** «انضم إلى إياب» (9 Nov 2026): the guest is not a member and did not tick the booking form's box — the request /
   *  confirmed email adds one line linking /club/ (ar) and /en/club/ (en) with the signed invite (club.json → invite) */
  eyabInvite?: { ar: string; en: string } | null;
  /** 16 Dec 2026 (multi-room chat booking, same type): the booking's rooms — one reservation per room, confirmed and
   *  cancelled together; the reception emails show the count, every room's number and the total for all rooms */
  group?: { size: number; refs: string[]; total: number | null } | null;
}

/** An event meal as internal.price_event prices it for the party (13 Dec 2026): once for the whole party, after any offer */
export interface EventQuote {
  id: string;
  name_ar: string;
  name_en: string;
  date: string;
  ok?: boolean;
  people: number;
  /** before the plan-dinner credit, and the credit (the plan's dinner of the event night, when the event replaces it) */
  gross: number | null;
  dinner_credit?: { night: string; total: number } | null;
  total: number | null;
}

/** The offer a quote / a booking carries (public.price_stay_offer → offer). */
export interface QuoteOffer {
  slug: string;
  title_ar: string;
  title_en: string;
  kind: string;
  promo_code?: string | null;
  discount: number;
}

/** Price breakdown of a stay as public.submit_booking / staff_confirm_reservation return it (VAT-inclusive SAR). */
export interface Quote {
  nights: { night: string; price: number; label?: string | null; label_en?: string | null }[];
  count: number;
  room_total: number;
  breakfast: 'with' | 'without';
  breakfast_total: number;
  /** the meal plan (6 Dec 2026, internal.price_stay): its code, names and every meal's line; absent on older quotes */
  meal_plan?: string | null;
  meal_plan_name_ar?: string | null;
  meal_plan_name_en?: string | null;
  meals?: { lines?: { meal: string; name_ar?: string | null; name_en?: string | null; adults?: number; total: number | null }[]; discount_pct?: number | null } | null;
  meals_total?: number | null;
  extra_beds: number;
  extra_bed_fee: number;
  extra_beds_total: number;
  /** the total the guest pays (after the offer) */
  total: number;
  /** the total before the offer and the offer's discount (2 Nov 2026); absent on quotes stored before offers */
  base_total?: number | null;
  discount?: number | null;
  offer?: QuoteOffer | null;
  /** the event meal (13 Dec 2026) and its total, inside total */
  event?: EventQuote | null;
  event_total?: number | null;
}

/** A confirmed booking (phase 2a, decision 7): instant from the website or confirmed by staff in the dashboard. */
export interface ConfirmedMail extends BookingMail {
  quote: Quote;
  /** null = instant from the website; otherwise the staff label («استقبال طريق المطار», a manager's name) */
  confirmedBy: string | null;
}

/** Low-inventory alert (decision 2): the affected nights of one confirmed booking now at 1 or 0 rooms left. */
export interface LowInventoryMail {
  ref: string;
  branch: string;
  room: string;
  /** the room-type name the booking was made with (reservations.room_name_ar / _en, 10 Nov 2026) — wins over content */
  roomName?: { ar: string | null; en: string | null } | null;
  nights: { night: string; left: number }[];
}

export interface PartnerMail {
  ref: string;
  locale: Locale;
  requestType: string;
  organisation: string;
  branch: string;
  check_in: string;
  check_out: string;
  nights: number;
  guests: number;
  rooms: number | null;
  meals: string;
  name: string;
  phone: string;
  email: string;
  notes: string;
  receivedAt: string;
}

// ── palette (brand 2026) ──────────────────────────────────────────────────────────────────────────────────────
const NAVY = '#142A3B';
const BRONZE = '#A97C50';
const BRONZE_DEEP = '#976E47'; // white text ≥ 4.5:1
const PORCELAIN = '#F3EFE7';
const WHITE = '#FFFFFF';
const INK = '#142A3B';
const MUTED = '#4A5A66'; // 7.1:1 on white, 6.3:1 on porcelain
const LINE = '#E3DBCF';
const FONT = {
  ar: "'IBM Plex Sans Arabic', 'Segoe UI', Tahoma, Arial, sans-serif",
  en: "Manrope, 'Segoe UI', Helvetica, Arial, sans-serif",
};
/** Branch tag colours for the reception notification (distinct per branch, white text ≥ 4.5:1). */
const BRANCH_TAG: Record<string, string> = { 'airport-road': BRONZE_DEEP, 'shafa-road': NAVY };

// ── helpers ───────────────────────────────────────────────────────────────────────────────────────────────────
export function esc(s: string): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
}
function fill(t: string, vars: Record<string, string>): string {
  return String(t ?? '').replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
}
function pluralForm(forms: Record<string, string>, n: number): string {
  const k = n === 1 ? 'one' : n === 2 ? 'two' : n >= 3 && n <= 10 ? 'few' : 'many';
  return String(forms[k] ?? '{n}').replace('{n}', String(n));
}
const wa = (e164: string, text?: string) => `https://wa.me/${String(e164).replace(/\D/g, '')}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
const tel = (e164: string) => `tel:${String(e164).replace(/[^\d+]/g, '')}`;


function branchOf(c: Content, slug: string) {
  return c.branches.find((b: { slug: string }) => b.slug === slug) ?? c.branches[0];
}
function branchName(c: Content, slug: string, L: Locale): string {
  if (slug === 'both') return c.branches.map((b: Record<string, string>) => b[`name_${L}`]).join(' + ');
  return branchOf(c, slug)[`name_${L}`];
}
/** the stored name of the booking first (a renamed room type never renames an old booking — 10 Nov 2026), then the
 *  content's, then «أي غرفة متاحة» */
function roomName(c: Content, slug: string, branch: string, L: Locale, stored?: { ar: string | null; en: string | null } | null): string {
  if (slug && stored?.[L]) return String(stored[L]);
  const r = slug ? c.rooms.find((x: { slug: string; branch: string }) => x.slug === slug && x.branch === branch) : null;
  return r ? r[`name_${L}`] : c.labels[L].any_room;
}
/** The meal plan of a booking in a language (6 Dec 2026): the names the quote carries, else the booking's, else the form's
 *  label for the code; an older booking without a plan reads its breakfast choice. */
function planText(c: Content, d: BookingMail, L: Locale): string {
  const lab = c.labels[L];
  const q = (d as Partial<ConfirmedMail>).quote ?? null;
  const code = q?.meal_plan ?? d.mealPlan ?? (d.breakfast === 'with' ? 'bed_and_breakfast' : 'room_only');
  const named = (q ? q[`meal_plan_name_${L}`] : null) ?? d.mealPlanName?.[L] ?? lab.meal_plans?.[code];
  return named || (d.breakfast === 'with' ? lab.breakfast_with : lab.breakfast_without);
}
const planLabel = (c: Content, L: Locale): string => c.labels[L].meal_plan ?? c.labels[L].breakfast;
/** the booking's event meal (13 Dec 2026) — the quote's when priced, else the stored snapshot; none when not offered */
function eventOf(d: BookingMail): EventQuote | null {
  const e = (d as Partial<ConfirmedMail>).quote?.event ?? d.mealEvent ?? null;
  return e && e.ok !== false && e.id ? e : null;
}
/** the summary row «المناسبة: {name} — {date}» (no row without an event) */
function eventRows(c: Content, d: BookingMail, L: Locale, amount = false): [string, string][] {
  const e = eventOf(d);
  if (!e) return [];
  const price = amount && e.total !== null && e.total !== undefined ? ` — ${sar(Number(e.total), L)}` : '';
  return [[c.labels[L].meal_event_label, `${(L === 'en' ? e.name_en : e.name_ar) || e.name_ar} — ${longDate(c, e.date, L)}${price}`]];
}
const childrenText = (n: number | null | undefined): string => (n === null || n === undefined ? '—' : String(n));

function guestsLine(c: Content, adults: number, children: number | null, L: Locale): string {
  const P = c.labels[L].plural;
  return children ? `${pluralForm(P.adults, adults)} · ${pluralForm(P.children, children)}` : pluralForm(P.adults, adults);
}

// ── frame ─────────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * Print (task 5 B, 28 Oct 2026): the internal emails (reception / sales / management — booking request, confirmed
 * booking, partner enquiry, low-inventory alert) print on ONE A4 page in Chrome, Edge and Safari: white page, no colour
 * band (the navy header turns white and swaps the reversed logo for the bronze one, 120 px), black text, tighter
 * spacing, 12 px (9 pt) minimum, the action buttons left out (links are useless on paper), no page break inside a row.
 * Screen rendering is untouched; guest emails and the Auth templates do not carry it (opts.print). The hidden print
 * logo is excluded from Outlook desktop (conditional comment), which cannot honour display:none on images.
 */
const PRINT_CSS = `
  .print-logo { display:none; }
  @media print {
    @page { size: A4; margin: 10mm; }
    html, body, .bg-page, .bg-card, .bg-soft, .pill, .hdr { background:#FFFFFF !important; }
    body { margin:0 !important; }
    .page-pad { padding:0 !important; }
    .container { width:100% !important; max-width:none !important; }
    .hdr { padding:0 0 6px !important; text-align:right !important; border-bottom:1px solid ${BRONZE}; }
    .hdr .screen-logo { display:none !important; }
    .hdr .print-logo { display:block !important; width:120px !important; max-width:120px !important; height:auto !important; margin:0 !important; }
    .hdr-rule { display:none !important; }
    .px, .bg-card { padding:8px 0 0 !important; }
    .pxf { padding:6px 0 0 !important; }
    .t-ink, .t-muted, .t-bronze, h1, h2, p, td, span { color:#000000 !important; }
    .tag { background:#FFFFFF !important; color:#000000 !important; border:1px solid #000000; }
    .stack { display:none !important; }
    div[style*="line-height"][style*="font-size:0"] { height:6px !important; line-height:6px !important; }
    h1 { font-size:16px !important; line-height:21px !important; margin:0 0 6px !important; }
    h2 { font-size:12px !important; line-height:16px !important; margin:8px 0 4px !important; }
    p { font-size:12px !important; line-height:16px !important; margin-bottom:4px !important; }
    .kvbox > tbody > tr > td { padding:6px 8px !important; }
    .kv td { font-size:12px !important; line-height:16px !important; }
    .kv tr + tr td { padding-top:3px !important; }
    .kv tr { display:inline-table; width:50%; vertical-align:top; }
    .kv td.k { padding-inline-end:8px !important; }
    .kv tr.wide { width:100%; }
    .kv tr.pn { width:33.33%; }
    .kv tr.pn td.k { width:58% !important; }
    .kv tr.wk td.k { width:22% !important; }
    .bd { border-color:#9A9A9A !important; }
    tr, .kv, .bg-soft { break-inside:avoid; page-break-inside:avoid; }
  }`;

function doc(opts: { lang: Locale; title: string; preheader: string; body: string; print?: boolean }): string {
  const dir = opts.lang === 'ar' ? 'rtl' : 'ltr';
  // the preheader is followed by invisible spacers so clients do not pull body text into the preview line
  const spacer = '&#8199;&#65279;&#847;'.repeat(40);
  return `<!DOCTYPE html>
<html lang="${opts.lang}" dir="${dir}" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no, url=no">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${esc(opts.title)}</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
<style>
  body { margin:0; padding:0; width:100% !important; -webkit-text-size-adjust:100%; -ms-text-size-adjust:100%; }
  table { border-collapse:collapse; mso-table-lspace:0pt; mso-table-rspace:0pt; }
  img { border:0; outline:none; text-decoration:none; -ms-interpolation-mode:bicubic; }
  a { text-decoration:none; }
  @media (max-width: 520px) {
    .container { width:100% !important; }
    .px { padding-left:20px !important; padding-right:20px !important; }
    .pxf { padding-left:8px !important; padding-right:8px !important; }
    .stack, .stack > tbody, .stack > tbody > tr, .stack td.btn-cell { display:block !important; width:100% !important; }
    .stack td.btn-cell { padding:0 0 10px 0 !important; }
    .stack td.btn-cell a { display:block !important; }
    .kv td { display:block !important; width:100% !important; padding:2px 0 !important; }
    .kv td.k { padding-top:10px !important; }
  }
  @media (prefers-color-scheme: dark) {
    .bg-page { background:#0F1F2B !important; }
    .bg-card { background:#182F41 !important; }
    .bg-soft { background:#0F1F2B !important; }
    .t-ink { color:#F3EFE7 !important; }
    .t-muted { color:#C7CFD6 !important; }
    .t-bronze { color:#C9A27A !important; }
    .bd { border-color:#2A4357 !important; }
    .pill { background:#0F1F2B !important; color:#F3EFE7 !important; }
    .btn-ghost { background:#182F41 !important; color:#F3EFE7 !important; }
    .btn-solid { background:#976E47 !important; border-color:#976E47 !important; }
  }
  [data-ogsc] .bg-page { background:#0F1F2B !important; }
  [data-ogsc] .bg-card { background:#182F41 !important; }
  [data-ogsc] .bg-soft { background:#0F1F2B !important; }
  [data-ogsc] .t-ink { color:#F3EFE7 !important; }
  [data-ogsc] .t-muted { color:#C7CFD6 !important; }
  /* numbers a client might auto-link (CR, VAT, refs): keep the text colour, no underline (Apple, Gmail, Outlook.com) */
  a[x-apple-data-detectors] { color:inherit !important; text-decoration:none !important; font-size:inherit !important; font-family:inherit !important; font-weight:inherit !important; line-height:inherit !important; }
  u + #body a, #MessageViewBody a { color:inherit; text-decoration:none; font-size:inherit; font-family:inherit; font-weight:inherit; line-height:inherit; }
  .nolink, .nolink a { color:inherit !important; text-decoration:none !important; }${opts.print ? PRINT_CSS : ''}
</style>
</head>
<body id="body" class="bg-page" style="margin:0; padding:0; background:${PORCELAIN};">
<div style="display:none; font-size:1px; line-height:1px; max-height:0; max-width:0; opacity:0; overflow:hidden; mso-hide:all;">${esc(opts.preheader)}${spacer}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="bg-page" bgcolor="${PORCELAIN}" style="background:${PORCELAIN};">
<tr><td align="center"${opts.print ? ' class="page-pad"' : ''} style="padding:24px 12px;">
<!--[if mso]><table role="presentation" width="600" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" class="container" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%; max-width:600px;">
${opts.body}
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`;
}

/** Dark mode (1 Nov 2026): the Gmail apps invert background colours (iOS turned the navy band light blue under the
 * light logo) but never a background image, so the band and its bronze rule also carry their colour as a one-colour
 * linear-gradient — the same colour, so the light rendering is unchanged; Apple Mail and Outlook keep the bgcolor. */
const fixedBg = (hex: string) => `background:${hex}; background-color:${hex}; background-image:linear-gradient(${hex}, ${hex});`;

function header(c: Content, altText?: string, print = false): string {
  const alt = altText ?? `${c.brand.ar} | ${c.brand.en}`;
  if (!print) {
    return `<tr><td bgcolor="${NAVY}" align="center" style="${fixedBg(NAVY)} padding:28px 24px;">
<img src="${esc(c.email_logo_url)}" width="180" height="41" alt="${esc(alt)}" style="display:block; margin:0 auto; width:180px; max-width:180px; height:auto; color:${PORCELAIN}; font-family:${FONT.en}; font-size:18px;">
</td></tr>
<tr><td bgcolor="${BRONZE}" height="2" style="${fixedBg(BRONZE)} height:2px; font-size:0; line-height:0;">&nbsp;</td></tr>`;
  }
  // print: the bronze logo (the same approved artwork, not reversed) waits hidden and replaces the reversed one on paper
  const printLogo = String(c.email_logo_url).replace('-reversed', '');
  return `<tr><td class="hdr" bgcolor="${NAVY}" align="center" style="${fixedBg(NAVY)} padding:28px 24px;">
<img src="${esc(c.email_logo_url)}" width="180" height="41" alt="${esc(alt)}" class="screen-logo" style="display:block; margin:0 auto; width:180px; max-width:180px; height:auto; color:${PORCELAIN}; font-family:${FONT.en}; font-size:18px;">
<!--[if !mso]><!--><img src="${esc(printLogo)}" width="120" height="27" alt="" class="print-logo" style="display:none; width:120px; height:auto; mso-hide:all;"><!--<![endif]-->
</td></tr>
<tr><td class="hdr-rule" bgcolor="${BRONZE}" height="2" style="${fixedBg(BRONZE)} height:2px; font-size:0; line-height:0;">&nbsp;</td></tr>`;
}

function card(inner: string): string {
  return `<tr><td class="bg-card px" bgcolor="${WHITE}" style="background:${WHITE}; padding:32px 36px;">${inner}</td></tr>`;
}

/** A number that must neither wrap nor turn into a link: no-break span in the text colour, a zero-width non-joiner
 * after every 3 digits (invisible; it stops Gmail's and others' number detection). */
function plainNumber(n: string): string {
  return `<span class="nolink" style="white-space:nowrap; color:inherit; text-decoration:none;">${esc(String(n)).replace(/(\d{3})(?=\d)/g, '$1&#8204;')}</span>`;
}
/** The legal block of every email (Ahmed, 26 Oct 2026): two fixed lines per language — the entity, then
 * «{CR label} {cr} · {VAT label} {vat}»; each label + number pair never wraps. From legal.json (content.generated → legal). */
function footer(c: Content, langs: Locale[]): string {
  const p = (L: Locale, inner: string, last: boolean, size: number) =>
    `<p dir="${L === 'ar' ? 'rtl' : 'ltr'}" class="t-muted" style="margin:0 0 ${last ? 10 : 2}px; font-family:${FONT[L]}; font-size:${size}px; line-height:18px; color:${MUTED};">${inner}</p>`;
  const lines = langs
    .map((L) => {
      const g = c.legal[L];
      const pair = (label: string, n: string) => `<span style="white-space:nowrap;">${esc(label)} ${plainNumber(n)}</span>`;
      return p(L, esc(g.entity), false, 12) + p(L, `${pair(g.cr_label, g.cr)} &middot; ${pair(g.vat_label, g.vat)}`, true, 11);
    })
    .join('');
  // .pxf: narrower side padding on phones, so the numbers line stays one line from 360 px up (below that it can only
  // break at the «·», never inside a number)
  return `<tr><td class="pxf" align="center" style="padding:20px 36px 8px; text-align:center;">${lines}</td></tr>`;
}
/** the same two lines for the text/plain part */
function legalText(c: Content, L: Locale): string {
  const g = c.legal[L];
  return `${g.entity}\n${g.cr_label} ${g.cr} · ${g.vat_label} ${g.vat}`;
}

function section(L: Locale, inner: string): string {
  const dir = L === 'ar' ? 'rtl' : 'ltr';
  const align = L === 'ar' ? 'right' : 'left';
  return `<div dir="${dir}" lang="${L}" style="text-align:${align}; font-family:${FONT[L]};">${inner}</div>`;
}

function headline(L: Locale, text: string): string {
  return `<h1 class="t-ink" style="margin:0 0 12px; font-family:${FONT[L]}; font-size:24px; line-height:32px; font-weight:700; color:${INK};">${esc(text)}</h1>`;
}
function para(L: Locale, text: string, opts: { muted?: boolean; size?: number } = {}): string {
  const color = opts.muted ? MUTED : INK;
  return `<p class="${opts.muted ? 't-muted' : 't-ink'}" style="margin:0 0 14px; font-family:${FONT[L]}; font-size:${opts.size ?? 16}px; line-height:${(opts.size ?? 16) + 10}px; color:${color};">${esc(text)}</p>`;
}
function subhead(L: Locale, text: string): string {
  return `<h2 class="t-bronze" style="margin:24px 0 10px; font-family:${FONT[L]}; font-size:13px; line-height:18px; font-weight:700; letter-spacing:0.5px; text-transform:uppercase; color:#8A6239;">${esc(text)}</h2>`;
}
function refPill(L: Locale, label: string, ref: string): string {
  return `<p style="margin:0 0 20px; font-family:${FONT[L]};"><span class="t-muted" style="font-size:13px; color:${MUTED};">${esc(label)}</span><br>
<span class="pill" dir="ltr" style="display:inline-block; margin-top:6px; padding:7px 16px; border:1px solid ${BRONZE}; border-radius:999px; background:${PORCELAIN}; color:${INK}; font-family:${FONT.en}; font-size:16px; font-weight:700; letter-spacing:0.5px;">${esc(ref)}</span></p>`;
}
function hairline(): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td height="1" style="height:1px; background:${BRONZE}; font-size:0; line-height:0;">&nbsp;</td></tr></table>`;
}
/** Values with no Arabic letters (phone, email, ref, dates, times) are isolated left-to-right so an RTL cell does
 *  not reorder them (e.g. "+966…" rendering as "…966+"). */
function ltrSafe(val: string): string {
  return /[؀-ۿ]/.test(val) ? esc(val) : `<span dir="ltr" style="unicode-bidi:isolate; direction:ltr;">${esc(val)}</span>`;
}
/** Highlighted note (extra beds awaiting confirmation): bronze side rule on porcelain, prominent but calm. */
function flagNote(L: Locale, lines: string[]): string {
  const side = L === 'ar' ? 'right' : 'left';
  const body = lines
    .map((t, i) => `<p class="t-ink" style="margin:${i ? '4px' : '0'} 0 0; font-family:${FONT[L]}; font-size:${i ? 14 : 16}px; line-height:${i ? 21 : 24}px; font-weight:${i ? 400 : 700}; color:${INK};">${esc(t)}</p>`)
    .join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="bg-soft" style="background:${PORCELAIN}; border-${side}:4px solid ${BRONZE}; border-radius:4px;"><tr><td style="padding:12px 16px;">${body}</td></tr></table>`;
}

/** A key/value row: [key, value] or [key, value, print class] (kvCard below); the text part reads key and value only. */
type KvRow = [string, string] | [string, string, string];
/** 16 Dec 2026: a multi-room booking's rows (ui.json → email.ar.group_*), right after the reference */
function groupRows(c: Content, d: BookingMail): KvRow[] {
  const g = d.group;
  if (!g || g.size < 2) return [];
  const M = c.email.ar;
  return [[M.group_rooms_label, String(g.size)], [M.group_refs_label, g.refs.join('، ')], ...(g.total !== null && Number.isFinite(g.total) ? ([[M.group_total_label, sar(g.total, 'ar')]] as KvRow[]) : [])];
}
/** the flag first in the reception email and the subject's suffix of a multi-room booking ('' / [] otherwise) */
const groupFlag = (c: Content, d: BookingMail): string[] => (d.group && d.group.size > 1 ? [fill(c.email.ar.group_flag, { n: String(d.group.size) })] : []);
const groupSubject = (c: Content, d: BookingMail): string => (d.group && d.group.size > 1 ? fill(c.email.ar.group_subject_suffix, { n: String(d.group.size) }) : '');
/** Key/value rows inside a soft card; stacks to one column on phones. */
/** rows: [key, value] or [key, value, print class] — 'wide' (a full line on paper: notes, totals) or 'pn' (a
 * per-night price, three to a line on paper); screen rendering ignores the class. */
function kvCard(L: Locale, rows: KvRow[]): string {
  const k = L === 'ar' ? 'right' : 'left';
  const body = rows
    .map(
      ([key, val, cls], i) => `<tr${cls ? ` class="${cls}"` : ''}>
<td class="k t-muted" width="38%" valign="top" style="padding:${i ? 9 : 0}px 0 0; text-align:${k}; font-family:${FONT[L]}; font-size:14px; line-height:20px; color:${MUTED};">${esc(key)}</td>
<td class="t-ink" valign="top" style="padding:${i ? 9 : 0}px 0 0; text-align:${k}; font-family:${FONT[L]}; font-size:15px; line-height:21px; font-weight:600; color:${INK};">${ltrSafe(val)}</td>
</tr>`,
    )
    .join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="kvbox bg-soft bd" style="background:${PORCELAIN}; border:1px solid ${LINE}; border-radius:8px;">
<tr><td style="padding:16px 18px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="kv" dir="${L === 'ar' ? 'rtl' : 'ltr'}">${body}</table></td></tr></table>`;
}
/** Bulletproof button: VML roundrect for Outlook, a padded <a> everywhere else. */
function button(L: Locale, href: string, label: string, variant: 'solid' | 'bronze' | 'ghost' = 'solid'): string {
  const bg = variant === 'solid' ? NAVY : variant === 'bronze' ? BRONZE_DEEP : WHITE;
  const fg = variant === 'ghost' ? INK : WHITE;
  const stroke = variant === 'ghost' ? `strokecolor="${BRONZE}" strokeweight="1px"` : 'stroke="f"';
  const border = variant === 'ghost' ? `border:1px solid ${BRONZE};` : `border:1px solid ${bg};`;
  const width = Math.max(150, Math.min(260, label.length * 9 + 48));
  return `<!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${esc(href)}" style="height:44px; v-text-anchor:middle; width:${width}px;" arcsize="10%" ${stroke} fillcolor="${bg}"><w:anchorlock/><center style="color:${fg}; font-family:Arial, sans-serif; font-size:15px; font-weight:bold;">${esc(label)}</center></v:roundrect><![endif]--><!--[if !mso]><!-- --><a href="${esc(href)}" target="_blank" class="${variant === 'ghost' ? 'btn-ghost' : 'btn-solid'}" style="display:inline-block; padding:12px 22px; ${border} border-radius:4px; background:${bg}; color:${fg}; font-family:${FONT[L]}; font-size:15px; line-height:20px; font-weight:700; text-decoration:none; text-align:center;">${esc(label)}</a><!--<![endif]-->`;
}
function buttons(L: Locale, items: string[]): string {
  const cells = items.map((b) => `<td class="btn-cell" style="padding-${L === 'ar' ? 'left' : 'right'}:10px;">${b}</td>`).join('');
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" class="stack" dir="${L === 'ar' ? 'rtl' : 'ltr'}" style="margin:6px 0 4px;"><tr>${cells}</tr></table>`;
}
/** Between the Arabic and the English block: one bronze hairline with air around it. */
function langDivider(): string {
  return `<div style="height:28px; line-height:28px; font-size:0;">&nbsp;</div>${hairline()}<div style="height:28px; line-height:28px; font-size:0;">&nbsp;</div>`;
}
/** «انضم إلى إياب» (9 Nov 2026): one short line with its link, under the branch card of the guest's request / confirmed
 *  email — only when the booking carries an invite (eyabInvite). */
function inviteLine(c: Content, L: Locale, url: string | undefined): string {
  if (!url) return '';
  const I = c.club_invite[L];
  return `<p class="t-ink" style="margin:0 0 14px; font-family:${FONT[L]}; font-size:15px; line-height:24px; color:${INK};">${esc(I.text)} <a href="${esc(url)}" class="t-bronze" style="color:#8A6239; font-weight:700; text-decoration:underline;">${esc(I.email_link)}</a></p>`;
}
const inviteText = (c: Content, L: Locale, url: string | undefined): string[] => (url ? ['', `${c.club_invite[L].text} ${c.club_invite[L].email_link}: ${url}`] : []);

/** Form labels carry "(اختياري)" / "(optional)"; in a summary the hint is noise. */
const plainLabel = (s: string) => String(s ?? '').replace(/\s*[(（][^)）]*[)）]\s*$/, '');

// ── plain-text helpers ────────────────────────────────────────────────────────────────────────────────────────
const textRows = (rows: KvRow[]) => rows.map(([k, v]) => `${k}: ${v}`).join('\n');
const RULE = '----------------------------------------';

// ══ 1. Booking notification (reception, Arabic, work tool) ═══════════════════════════════════════════════════
export function bookingNotification(c: Content, d: BookingMail): Mail {
  const L: Locale = 'ar';
  const lab = c.labels.ar;
  const M = c.email.ar;
  const b = branchOf(c, d.branch);
  const tagBg = BRANCH_TAG[d.branch] ?? NAVY;
  const breakfast = planText(c, d, L);
  const rows: KvRow[] = [
    [M.ref, d.ref],
    ...groupRows(c, d),
    [lab.branch, b.name_ar],
    [lab.check_in, d.check_in],
    [lab.check_out, d.check_out],
    [lab.nights, pluralForm(lab.plural.nights, d.nights)],
    [lab.adults, String(d.adults)],
    [lab.children, childrenText(d.children)],
    [plainLabel(lab.room_type), roomName(c, d.room, d.branch, 'ar', d.roomName)],
    ...(d.extraBeds ? ([[lab.extra_beds, String(d.extraBeds)]] as [string, string][]) : []),
    [planLabel(c, L), breakfast],
    ...eventRows(c, d, L, true),
    ...offerRows(c, d, 'ar'),
    [lab.full_name, d.name],
    [lab.phone, d.phone],
    [plainLabel(lab.email), d.email || '—'],
    [plainLabel(lab.notes), d.notes || '—', 'wide'],
    [M.language, d.locale],
    [M.received_at, d.receivedAt],
  ];
  const subject = fill(M.hotel_subject, { branch: b.name_ar, ref: d.ref }) + groupSubject(c, d);
  // extra beds: prominent, with the estimated total (fee × nights × beds) for reception — never shown on the site
  const bedsLines = d.extraBeds
    ? [
        fill(M.extra_beds_flag, { beds: String(d.extraBeds) }),
        fill(M.extra_beds_estimate, { total: String(d.extraBedFee * d.nights * d.extraBeds), beds: String(d.extraBeds), fee: String(d.extraBedFee), nights: pluralForm(lab.plural.nights, d.nights) }),
      ]
    : [];
  // party size above capacity + extra beds: never blocks, reception coordinates — shown first and prominently
  const coordination = [...groupFlag(c, d), ...(d.needsCoordination ? [fill(M.coordination_flag, { n: String(d.adults), capacity: String(d.capacity), beds: String(d.extraBeds) })] : [])];
  const inner = section(
    L,
    `<p style="margin:0 0 14px;"><span class="tag" style="display:inline-block; padding:5px 12px; border-radius:999px; background:${tagBg}; color:${WHITE}; font-family:${FONT.ar}; font-size:13px; font-weight:700;">${esc(b.name_ar)}</span>
<span class="t-muted" dir="ltr" style="display:inline-block; margin-inline-start:8px; font-family:${FONT.en}; font-size:13px; color:${MUTED};">${esc(d.ref)} · ${esc(d.receivedAt)}</span></p>
${headline(L, M.hotel_intro)}
${coordination.length ? `${flagNote(L, coordination)}<div style="height:12px; line-height:12px; font-size:0;">&nbsp;</div>` : ''}
${bedsLines.length ? `${flagNote(L, bedsLines)}<div style="height:16px; line-height:16px; font-size:0;">&nbsp;</div>` : ''}
${buttons(L, [button(L, wa(d.phone), M.notif_wa_guest, 'solid'), button(L, tel(d.phone), M.notif_call, 'ghost')])}
<div style="height:18px; line-height:18px; font-size:0;">&nbsp;</div>
${kvCard(L, rows)}
<div style="height:16px; line-height:16px; font-size:0;">&nbsp;</div>
${para(L, d.email ? M.notif_reply_hint : M.notif_no_email, { muted: true, size: 13 })}
${para(L, M.hotel_footer, { muted: true, size: 12 })}`,
  );
  const html = doc({ lang: 'ar', title: subject, preheader: `${b.name_ar} · ${pluralForm(lab.plural.nights, d.nights)} · ${breakfast} — ${d.ref}`, body: header(c, undefined, true) + card(inner) + footer(c, ['ar']), print: true });
  const text = [
    M.hotel_intro,
    ...(coordination.length ? ['', ...coordination] : []),
    ...(bedsLines.length ? ['', ...bedsLines] : []),
    '',
    textRows(rows),
    '',
    `${M.notif_wa_guest}: ${wa(d.phone)}`,
    `${M.notif_call}: ${tel(d.phone)}`,
    '',
    d.email ? M.notif_reply_hint : M.notif_no_email,
    M.hotel_footer,
  ].join('\n');
  return { subject, html, text };
}

// ══ 2. Booking "request received" (guest, Arabic first then English, premium) ════════════════════════════════
export function bookingConfirmation(c: Content, d: BookingMail): Mail {
  const b = branchOf(c, d.branch);
  const block = (L: Locale) => {
    const lab = c.labels[L];
    const M = c.email[L];
    const breakfast = planText(c, d, L);
    const rows: [string, string][] = [
      [lab.branch, b[`name_${L}`]],
      [lab.check_in, d.check_in],
      [lab.check_out, d.check_out],
      [lab.nights, pluralForm(lab.plural.nights, d.nights)],
      [M.guests, guestsLine(c, d.adults, d.children, L)],
      [plainLabel(lab.room_type), roomName(c, d.room, d.branch, L, d.roomName)],
      ...(d.extraBeds ? ([[lab.extra_beds, String(d.extraBeds)]] as [string, string][]) : []),
      [planLabel(c, L), breakfast],
      ...eventRows(c, d, L, true),
      ...offerRows(c, d, L),
    ];
    // the fee line from the request's own fee (its snapshot of Settings), through the riyal formatter (2 Nov 2026)
    const bedsNote = d.extraBeds ? [fill(M.extra_beds_flag, { beds: String(d.extraBeds) }), fill(c.labels[L].extra_bed_fee, { fee: sar(d.extraBedFee, L) })] : [];
    const waText = fill(c.wa_prefill[L].branch, { branch: b[`name_${L}`] });
    const html = section(
      L,
      `${headline(L, c.success_heading[L])}
${para(L, fill(M.guest_greeting, { name: d.name }))}
${para(L, fill(M.guest_body, { branch: b[`name_${L}`] }))}
${refPill(L, M.ref, d.ref)}
${subhead(L, M.guest_summary)}
${kvCard(L, rows)}
${bedsNote.length ? `<div style="height:12px; line-height:12px; font-size:0;">&nbsp;</div>${flagNote(L, bedsNote)}` : ''}
${subhead(L, M.next_heading)}
${para(L, M.next_guest)}
${subhead(L, M.branch_card)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="bd" style="border:1px solid ${LINE}; border-radius:8px;"><tr><td style="padding:16px 18px;">
<p class="t-ink" style="margin:0 0 4px; font-family:${FONT[L]}; font-size:16px; line-height:24px; font-weight:700; color:${INK};">${esc(b[`name_${L}`])}</p>
<p class="t-muted" style="margin:0 0 6px; font-family:${FONT[L]}; font-size:14px; line-height:21px; color:${MUTED};">${esc(b[`address_${L}`])}</p>
<p class="t-muted" style="margin:0 0 12px; font-family:${FONT[L]}; font-size:14px; line-height:21px; color:${MUTED};">${esc(c.check_in_line[L])} · ${esc(c.check_out_line[L])}</p>
${buttons(L, [button(L, wa(b.whatsapp, waText), M.wa_button, 'solid'), button(L, b.maps_url, M.map_button, 'ghost')])}
</td></tr></table>
<div style="height:18px; line-height:18px; font-size:0;">&nbsp;</div>
${inviteLine(c, L, d.eyabInvite?.[L])}
${para(L, c.cancellation_line[L], { muted: true, size: 14 })}
${para(L, M.guest_footer, { muted: true, size: 13 })}`,
    );
    const text = [
      c.success_heading[L],
      fill(M.guest_greeting, { name: d.name }),
      fill(M.guest_body, { branch: b[`name_${L}`] }),
      '',
      `${M.ref}: ${d.ref}`,
      '',
      M.guest_summary,
      textRows(rows),
      ...(bedsNote.length ? ['', ...bedsNote] : []),
      '',
      M.next_heading,
      M.next_guest,
      '',
      `${M.branch_card}: ${b[`name_${L}`]}`,
      b[`address_${L}`],
      `${c.check_in_line[L]} · ${c.check_out_line[L]}`,
      `${M.wa_button}: ${wa(b.whatsapp, waText)}`,
      `${M.map_button}: ${b.maps_url}`,
      ...inviteText(c, L, d.eyabInvite?.[L]),
      '',
      c.cancellation_line[L],
      M.guest_footer,
    ].join('\n');
    return { html, text };
  };
  const ar = block('ar');
  const en = block('en');
  const subject = `${fill(c.email.ar.guest_subject, { ref: d.ref })} | ${String(c.email.en.guest_subject).replace(' ({ref})', '')}`;
  const html = doc({
    lang: 'ar',
    title: subject,
    preheader: fill(c.email.ar.preheader_guest, { ref: d.ref }),
    body: header(c) + card(`${ar.html}${langDivider()}${en.html}`) + footer(c, ['ar', 'en']),
  });
  const text = `${ar.text}\n\n${RULE}\n\n${en.text}\n\n${legalText(c, 'ar')}\n${legalText(c, 'en')}`;
  return { subject, html, text };
}

// ══ 3. Partner notification (sales, Arabic, work tool) ═══════════════════════════════════════════════════════
export function partnerNotification(c: Content, d: PartnerMail): Mail {
  const L: Locale = 'ar';
  const pl = c.partner_labels.ar;
  const M = c.email.ar;
  const typeName = c.request_types.ar[d.requestType] ?? d.requestType;
  const rows: KvRow[] = [
    [M.ref, d.ref],
    [pl.reqtype, typeName],
    [pl.company, d.organisation || '—'],
    [pl.person, d.name],
    [pl.email, d.email || '—'],
    [pl.phone, d.phone],
    [pl.property, branchName(c, d.branch, 'ar')],
    [pl.checkin, d.check_in],
    [pl.checkout, d.check_out],
    [c.labels.ar.nights, pluralForm(c.labels.ar.plural.nights, d.nights)],
    [pl.guests, String(d.guests)],
    [pl.rooms, d.rooms === null ? '—' : String(d.rooms)],
    [pl.meals, d.meals ? (c.meal_labels?.ar?.[d.meals] ?? d.meals) : '—'],
    [pl.notes, d.notes || '—', 'wide'],
    [M.language, d.locale],
    [M.received_at, d.receivedAt],
  ];
  const subject = fill(M.partner_subject, { organisation: d.organisation || d.name, ref: d.ref });
  const inner = section(
    L,
    `<p style="margin:0 0 14px;"><span class="tag" style="display:inline-block; padding:5px 12px; border-radius:999px; background:${PORCELAIN}; border:1px solid ${BRONZE}; color:${INK}; font-family:${FONT.ar}; font-size:13px; font-weight:700;">${esc(typeName)}</span>
<span class="t-muted" dir="ltr" style="display:inline-block; margin-inline-start:8px; font-family:${FONT.en}; font-size:13px; color:${MUTED};">${esc(d.ref)} · ${esc(d.receivedAt)}</span></p>
${headline(L, M.partner_intro)}
${buttons(L, [button(L, wa(d.phone), M.notif_wa_guest, 'solid'), button(L, tel(d.phone), M.notif_call, 'ghost')])}
<div style="height:18px; line-height:18px; font-size:0;">&nbsp;</div>
${kvCard(L, rows)}
<div style="height:16px; line-height:16px; font-size:0;">&nbsp;</div>
${para(L, M.notif_reply_hint, { muted: true, size: 13 })}
${para(L, M.hotel_footer, { muted: true, size: 12 })}`,
  );
  const html = doc({ lang: 'ar', title: subject, preheader: `${typeName} · ${d.organisation || d.name} — ${d.ref}`, body: header(c, undefined, true) + card(inner) + footer(c, ['ar']), print: true });
  const text = [M.partner_intro, '', textRows(rows), '', `${M.notif_wa_guest}: ${wa(d.phone)}`, `${M.notif_call}: ${tel(d.phone)}`, '', M.notif_reply_hint, M.hotel_footer].join('\n');
  return { subject, html, text };
}

// ══ 4. Partner confirmation (partner, Arabic first then English, premium) ════════════════════════════════════
export function partnerConfirmation(c: Content, d: PartnerMail): Mail {
  const block = (L: Locale) => {
    const M = c.email[L];
    const pl = c.partner_labels[L];
    const typeName = c.request_types[L][d.requestType] ?? d.requestType;
    const rows: [string, string][] = [
      [pl.company, d.organisation || '—'],
      [pl.person, d.name],
      [pl.reqtype, typeName],
      [pl.property, branchName(c, d.branch, L)],
      [pl.checkin, d.check_in],
      [pl.checkout, d.check_out],
      [c.labels[L].nights, pluralForm(c.labels[L].plural.nights, d.nights)],
      [pl.guests, String(d.guests)],
      [pl.rooms, d.rooms === null ? '—' : String(d.rooms)],
      [pl.meals, d.meals ? (c.meal_labels?.[L]?.[d.meals] ?? d.meals) : '—'],
      [pl.notes, d.notes || '—'],
    ];
    const waText = c.wa_prefill[L].partners;
    const html = section(
      L,
      `${headline(L, c.success_heading[L])}
${para(L, fill(M.guest_greeting, { name: d.name }))}
${para(L, M.partner_guest_body)}
${refPill(L, M.ref, d.ref)}
${subhead(L, M.partner_guest_summary)}
${kvCard(L, rows)}
${subhead(L, M.next_heading)}
${para(L, c.partner_reply_line[L])}
<p class="t-muted" style="margin:0 0 14px; font-family:${FONT[L]}; font-size:14px; line-height:24px; color:${MUTED};">${esc(M.partner_guest_whatsapp)} ${ltrSafe(c.sales_phone_display)}</p>
${buttons(L, [button(L, wa(c.sales_whatsapp, waText), M.wa_sales_button, 'solid')])}
<div style="height:14px; line-height:14px; font-size:0;">&nbsp;</div>
${para(L, M.partner_guest_footer, { muted: true, size: 13 })}`,
    );
    const text = [
      c.success_heading[L],
      fill(M.guest_greeting, { name: d.name }),
      M.partner_guest_body,
      '',
      `${M.ref}: ${d.ref}`,
      '',
      M.partner_guest_summary,
      textRows(rows),
      '',
      M.next_heading,
      c.partner_reply_line[L],
      `${M.partner_guest_whatsapp} ${c.sales_phone_display} — ${wa(c.sales_whatsapp, waText)}`,
      '',
      M.partner_guest_footer,
    ].join('\n');
    return { html, text };
  };
  const ar = block('ar');
  const en = block('en');
  const subject = `${fill(c.email.ar.partner_guest_subject, { ref: d.ref })} | ${c.email.en.partner_guest_subject}`;
  const html = doc({
    lang: 'ar',
    title: subject,
    preheader: fill(c.email.ar.preheader_partner, { ref: d.ref }),
    body: header(c) + card(`${ar.html}${langDivider()}${en.html}`) + footer(c, ['ar', 'en']),
  });
  const text = `${ar.text}\n\n${RULE}\n\n${en.text}\n\n${legalText(c, 'ar')}\n${legalText(c, 'en')}`;
  return { subject, html, text };
}

// ══ 5–8. Phase 2a (DECISIONS.md 2026-10-25): confirmed booking, confirmed notification, low inventory, cancellation ═

/** «ريالًا» / «ريال» / «ريالات» by number (Arabic), "SAR n" (English); whole amounts without decimals. */
export function sar(amount: number, L: Locale): string {
  const a = Number(amount) || 0;
  const whole = Math.round(a * 100) % 100 === 0;
  const num = whole ? String(Math.round(a)) : a.toFixed(2);
  if (L === 'en') return `SAR ${num}`;
  const n = Math.round(a);
  const k = n % 100;
  const noun = !whole ? 'ريال' : k >= 3 && k <= 10 ? 'ريالات' : k === 0 || (k <= 2 && n > 100) ? 'ريال' : 'ريالًا';
  return `${num} ${noun}`;
}

/** «الاثنين 2 نوفمبر 2026» / "Mon, 2 Nov 2026" — the date-picker format (ui.json → datepicker), approved 25 Oct 2026. */
export function longDate(c: Content, iso: string, L: Locale): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  const dp = c.datepicker[L];
  const vars = { weekday: dp.weekdays[d.getUTCDay()], weekday_short: dp.weekdays_short[d.getUTCDay()], day: String(d.getUTCDate()), month: dp.months[d.getUTCMonth()], month_short: dp.months_short[d.getUTCMonth()], year: String(d.getUTCFullYear()) };
  return fill(dp.field_format, vars);
}

/** The key of an «العرض: {title}» line: «العرض» / "Offer" (the label before the title). */
function offerKey(c: Content, L: Locale): string {
  return fill(c.quote[L].offer_line, { title: '' }).replace(/[\s:：]+$/u, '');
}
/** The offer rows of a booking that is not priced in the email (a request): the offer and its discount, or the code. */
function offerRows(c: Content, d: BookingMail, L: Locale): [string, string][] {
  const Q = c.quote[L];
  const rows: [string, string][] = [];
  if (d.offer && Number(d.offer.discount) > 0) {
    rows.push([offerKey(c, L), d.offer[`title_${L}`] || d.offer.title_ar]);
    rows.push([Q.discount_line, sar(Number(d.offer.discount), L)]);
  }
  const code = d.offer?.promo_code || d.promoCode;
  if (code) rows.push([Q.promo_line, code]);
  return rows;
}

/** Price rows of a quote: room × nights (per-night list when the rates differ), breakfast, extra beds, total. With `vat`
 *  (the guest's confirmation, Ahmed 9 Dec 2026) the price before VAT and the VAT sit above the total (vatSplit: the two
 *  add up to the total exactly); the internal emails keep their one-page print without them. */
function priceRows(c: Content, q: Quote, L: Locale, vat = false): [string, string, string][] {
  const lab = c.labels[L];
  const Q = c.quote[L];
  const nightsWord = pluralForm(lab.plural.nights, q.count);
  const prices = q.nights.map((n) => Number(n.price));
  const uniform = prices.every((p) => p === prices[0]);
  const rows: [string, string, string][] = [];
  rows.push([fill(Q.room_line, { nights: nightsWord }), uniform ? `${q.count} × ${sar(prices[0], L)} = ${sar(q.room_total, L)}` : sar(q.room_total, L), 'wide']);
  // rates differ across the stay: one row per night (dates and amounts never share a bidi run)
  // the override label of the night's language: Arabic text never appears in English content
  const labelOf = (n: Quote['nights'][number]) => (L === 'en' ? n.label_en : n.label) || '';
  if (!uniform) for (const n of q.nights) rows.push([longDate(c, n.night, L), labelOf(n) ? `${sar(Number(n.price), L)} — ${labelOf(n)}` : sar(Number(n.price), L), 'pn']);
  // with an offer line, breakfast and extra beds share one line on paper (the 30-night internal email stays one page)
  // the meal plan (6 Dec 2026): one line per meal of the plan (its discount already in each line); an older quote its breakfast
  const meals = (q.meals?.lines ?? []).filter((m) => m.total !== null && m.total !== undefined);
  const extraLines = (meals.length || (q.breakfast === 'with' ? 1 : 0)) + (q.extra_beds > 0 ? 1 : 0);
  const sub = extraLines > 2 || (q.offer && Number(q.discount) > 0 && extraLines > 1) ? 'half' : 'wide';
  if (meals.length) for (const m of meals) rows.push([(L === 'en' ? m.name_en : m.name_ar) || lab.meal_names?.[m.meal] || m.meal, sar(Number(m.total), L), sub]);
  else if (q.breakfast === 'with') rows.push([Q.breakfast_line, sar(q.breakfast_total, L), sub]);
  if (q.extra_beds > 0) rows.push([fill(Q.extra_beds_line, { beds: String(q.extra_beds) }), sar(q.extra_beds_total, L), sub]);
  // the event meal (13 Dec 2026): its price for the party, then the plan's dinner of that night it replaces (as a minus)
  const ev = q.event && q.event.ok !== false && q.event.total !== null && q.event.total !== undefined ? q.event : null;
  if (ev) {
    rows.push([(L === 'en' ? ev.name_en : ev.name_ar) || ev.name_ar, sar(Number(ev.gross ?? ev.total), L), 'wide']);
    if (ev.dinner_credit && Number(ev.dinner_credit.total) > 0) rows.push([Q.event_dinner_credit, `− ${sar(Number(ev.dinner_credit.total), L)}`, 'wide']);
  }
  // an offer (2 Nov 2026): the total before it, the offer's name, its discount, then the total the guest pays
  // (one line: the internal email of a 30-night stay still prints on one A4 page; total + discount = the total before it)
  if (q.offer && Number(q.discount) > 0) {
    const title = q.offer[`title_${L}`] || q.offer.title_ar;
    rows.push([Q.discount_line, `${sar(Number(q.discount), L)} — ${title}`, 'wide wk']);
  }
  if (vat && q.total !== null && q.total !== undefined) {
    const split = vatSplit(Number(q.total));
    rows.push([Q.vat_base_line, sar(split.net, L), 'wide']);
    rows.push([fill(Q.vat_line, { rate: String(VAT_RATE_PCT) }), sar(split.vat, L), 'wide']);
  }
  rows.push([Q.total_line, sar(q.total, L), 'wide']);
  return rows;
}

// ══ 5. Booking confirmed (guest, Arabic first then English) ═════════════════════════════════════════════════
export function bookingConfirmed(c: Content, d: ConfirmedMail): Mail {
  const b = branchOf(c, d.branch);
  const block = (L: Locale) => {
    const lab = c.labels[L];
    const M = c.email[L];
    const breakfast = planText(c, d, L);
    const rows: [string, string][] = [
      [lab.branch, b[`name_${L}`]],
      [plainLabel(lab.room_type), roomName(c, d.room, d.branch, L, d.roomName)],
      [lab.check_in, longDate(c, d.check_in, L)],
      [lab.check_out, longDate(c, d.check_out, L)],
      [lab.nights, pluralForm(lab.plural.nights, d.nights)],
      [M.guests, guestsLine(c, d.adults, d.children, L)],
      ...(d.extraBeds ? ([[lab.extra_beds, String(d.extraBeds)]] as [string, string][]) : []),
      [planLabel(c, L), breakfast],
      ...eventRows(c, d, L),
    ];
    const price = priceRows(c, d.quote, L, true);
    const waText = fill(c.wa_prefill[L].branch, { branch: b[`name_${L}`] });
    const html = section(
      L,
      `${headline(L, M.confirmed_heading)}
${para(L, fill(M.guest_greeting, { name: d.name }))}
${para(L, fill(M.confirmed_body, { branch: b[`name_${L}`] }))}
${refPill(L, M.booking_ref_label, d.ref)}
${subhead(L, M.booking_summary)}
${kvCard(L, rows)}
${subhead(L, M.price_heading)}
${kvCard(L, price)}
<div style="height:12px; line-height:12px; font-size:0;">&nbsp;</div>
${flagNote(L, [M.pay_at_hotel])}
${subhead(L, M.next_heading)}
${para(L, M.confirmed_next)}
${subhead(L, M.branch_card)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="bd" style="border:1px solid ${LINE}; border-radius:8px;"><tr><td style="padding:16px 18px;">
<p class="t-ink" style="margin:0 0 4px; font-family:${FONT[L]}; font-size:16px; line-height:24px; font-weight:700; color:${INK};">${esc(b[`name_${L}`])}</p>
<p class="t-muted" style="margin:0 0 6px; font-family:${FONT[L]}; font-size:14px; line-height:21px; color:${MUTED};">${esc(b[`address_${L}`])}</p>
<p class="t-muted" style="margin:0 0 12px; font-family:${FONT[L]}; font-size:14px; line-height:21px; color:${MUTED};">${esc(c.check_in_line[L])} · ${esc(c.check_out_line[L])}</p>
${buttons(L, [button(L, wa(b.whatsapp, waText), M.wa_button, 'solid'), button(L, b.maps_url, M.map_button, 'ghost')])}
</td></tr></table>
<div style="height:18px; line-height:18px; font-size:0;">&nbsp;</div>
${inviteLine(c, L, d.eyabInvite?.[L])}
${para(L, c.cancellation_line[L], { muted: true, size: 14 })}
${para(L, M.confirmed_footer, { muted: true, size: 13 })}`,
    );
    const text = [
      M.confirmed_heading,
      fill(M.guest_greeting, { name: d.name }),
      fill(M.confirmed_body, { branch: b[`name_${L}`] }),
      '',
      `${M.booking_ref_label}: ${d.ref}`,
      '',
      M.booking_summary,
      textRows(rows),
      '',
      M.price_heading,
      textRows(price),
      M.pay_at_hotel,
      '',
      M.next_heading,
      M.confirmed_next,
      '',
      `${M.branch_card}: ${b[`name_${L}`]}`,
      b[`address_${L}`],
      `${c.check_in_line[L]} · ${c.check_out_line[L]}`,
      `${M.wa_button}: ${wa(b.whatsapp, waText)}`,
      `${M.map_button}: ${b.maps_url}`,
      ...inviteText(c, L, d.eyabInvite?.[L]),
      '',
      c.cancellation_line[L],
      M.confirmed_footer,
    ].join('\n');
    return { html, text };
  };
  const ar = block('ar');
  const en = block('en');
  const subject = fill(c.email.ar.confirmed_subject, { branch: b.name_ar, ref: d.ref });
  const html = doc({
    lang: 'ar',
    title: subject,
    preheader: fill(c.email.ar.preheader_confirmed, { ref: d.ref }),
    body: header(c) + card(`${ar.html}${langDivider()}${en.html}`) + footer(c, ['ar', 'en']),
  });
  const text = `${ar.text}\n\n${RULE}\n\n${en.text}\n\n${legalText(c, 'ar')}\n${legalText(c, 'en')}`;
  return { subject, html, text };
}

// ══ 6. Confirmed booking notification (reception, Arabic, work tool) ═════════════════════════════════════════
export function confirmedNotification(c: Content, d: ConfirmedMail): Mail {
  const L: Locale = 'ar';
  const lab = c.labels.ar;
  const M = c.email.ar;
  const b = branchOf(c, d.branch);
  const tagBg = BRANCH_TAG[d.branch] ?? NAVY;
  const breakfast = planText(c, d, L);
  const by = d.confirmedBy ? fill(M.confirmed_by_staff, { name: d.confirmedBy }) : M.confirmed_by_website;
  const rows: KvRow[] = [
    [M.booking_ref_label, d.ref],
    ...groupRows(c, d),
    [M.status_label, by],
    [lab.branch, b.name_ar],
    [plainLabel(lab.room_type), roomName(c, d.room, d.branch, 'ar', d.roomName)],
    [lab.check_in, longDate(c, d.check_in, 'ar')],
    [lab.check_out, longDate(c, d.check_out, 'ar')],
    [lab.nights, pluralForm(lab.plural.nights, d.nights)],
    [lab.adults, String(d.adults)],
    [lab.children, childrenText(d.children)],
    ...(d.extraBeds ? ([[lab.extra_beds, String(d.extraBeds)]] as [string, string][]) : []),
    [planLabel(c, L), breakfast],
    ...eventRows(c, d, L),
    [lab.full_name, d.name],
    [lab.phone, d.phone],
    [plainLabel(lab.email), d.email || '—'],
    [plainLabel(lab.notes), d.notes || '—', 'wide'],
    [M.language, d.locale],
    [M.received_at, d.receivedAt],
  ];
  const price = priceRows(c, d.quote, 'ar');
  const subject = fill(M.confirmed_hotel_subject, { branch: b.name_ar, ref: d.ref }) + groupSubject(c, d);
  const inner = section(
    L,
    `<p style="margin:0 0 14px;"><span class="tag" style="display:inline-block; padding:5px 12px; border-radius:999px; background:${tagBg}; color:${WHITE}; font-family:${FONT.ar}; font-size:13px; font-weight:700;">${esc(b.name_ar)}</span>
<span class="t-muted" dir="ltr" style="display:inline-block; margin-inline-start:8px; font-family:${FONT.en}; font-size:13px; color:${MUTED};">${esc(d.ref)} · ${esc(d.receivedAt)}</span></p>
${headline(L, M.confirmed_hotel_intro)}
${flagNote(L, [...groupFlag(c, d), M.close_other_platforms])}
<div style="height:16px; line-height:16px; font-size:0;">&nbsp;</div>
${buttons(L, [button(L, wa(d.phone), M.notif_wa_guest, 'solid'), button(L, tel(d.phone), M.notif_call, 'ghost')])}
<div style="height:18px; line-height:18px; font-size:0;">&nbsp;</div>
${kvCard(L, rows)}
${subhead(L, M.price_heading)}
${kvCard(L, price)}
<div style="height:16px; line-height:16px; font-size:0;">&nbsp;</div>
${para(L, M.pay_at_hotel, { muted: true, size: 13 })}
${para(L, M.confirmed_hotel_footer, { muted: true, size: 12 })}`,
  );
  const html = doc({ lang: 'ar', title: subject, preheader: `${b.name_ar} · ${pluralForm(lab.plural.nights, d.nights)} · ${sar(d.quote.total, 'ar')} — ${d.ref}`, body: header(c, undefined, true) + card(inner) + footer(c, ['ar']), print: true });
  const text = [
    M.confirmed_hotel_intro,
    '',
    M.close_other_platforms,
    '',
    textRows(rows),
    '',
    M.price_heading,
    textRows(price),
    M.pay_at_hotel,
    '',
    `${M.notif_wa_guest}: ${wa(d.phone)}`,
    `${M.notif_call}: ${tel(d.phone)}`,
    '',
    M.confirmed_hotel_footer,
  ].join('\n');
  return { subject, html, text };
}

// ══ 7. Low-inventory alert (central recipients, Arabic) ══════════════════════════════════════════════════════
export function lowInventoryAlert(c: Content, d: LowInventoryMail): Mail {
  const L: Locale = 'ar';
  const M = c.email.ar;
  const b = branchOf(c, d.branch);
  const room = roomName(c, d.room, d.branch, 'ar', d.roomName);
  const rows: [string, string][] = d.nights.map((n) => [`${M.low_night} ${longDate(c, n.night, 'ar')}`, n.left <= 0 ? M.low_zero : M.low_one]);
  const subject = fill(M.low_subject, { branch: b.name_ar, room, ref: d.ref });
  const first = d.nights[0]?.night ?? '';
  const href = `${String(c.admin_url).replace(/\/$/, '')}/inventory?branch=${encodeURIComponent(d.branch)}&from=${encodeURIComponent(first)}`;
  const inner = section(
    L,
    `<p style="margin:0 0 14px;"><span class="tag" style="display:inline-block; padding:5px 12px; border-radius:999px; background:${BRANCH_TAG[d.branch] ?? NAVY}; color:${WHITE}; font-family:${FONT.ar}; font-size:13px; font-weight:700;">${esc(b.name_ar)}</span>
<span class="t-ink" style="display:inline-block; margin-inline-start:8px; font-family:${FONT.ar}; font-size:14px; font-weight:700; color:${INK};">${esc(room)}</span></p>
${headline(L, fill(M.low_intro, { ref: d.ref }))}
${kvCard(L, rows)}
<div style="height:18px; line-height:18px; font-size:0;">&nbsp;</div>
${buttons(L, [button(L, href, M.low_button, 'bronze')])}
<div style="height:8px; line-height:8px; font-size:0;">&nbsp;</div>
${para(L, M.close_other_platforms, { muted: true, size: 13 })}
${para(L, M.hotel_footer, { muted: true, size: 12 })}`,
  );
  const html = doc({ lang: 'ar', title: subject, preheader: `${b.name_ar} · ${room} — ${d.ref}`, body: header(c, undefined, true) + card(inner) + footer(c, ['ar']), print: true });
  const text = [fill(M.low_intro, { ref: d.ref }), `${b.name_ar} — ${room}`, '', textRows(rows), '', `${M.low_button}: ${href}`, M.close_other_platforms, M.hotel_footer].join('\n');
  return { subject, html, text };
}

// ══ 8. Booking cancelled (guest, Arabic first then English) ══════════════════════════════════════════════════
export function bookingCancelled(c: Content, d: BookingMail): Mail {
  const b = branchOf(c, d.branch);
  const block = (L: Locale) => {
    const lab = c.labels[L];
    const M = c.email[L];
    const rows: [string, string][] = [
      [lab.branch, b[`name_${L}`]],
      [plainLabel(lab.room_type), roomName(c, d.room, d.branch, L, d.roomName)],
      [lab.check_in, longDate(c, d.check_in, L)],
      [lab.check_out, longDate(c, d.check_out, L)],
      [lab.nights, pluralForm(lab.plural.nights, d.nights)],
    ];
    // the reason staff picked, as the guest reads it (9 Nov 2026) — the same phrase as WhatsApp booking_cancelled_v2 {{6}}
    if (d.cancelReason?.[L]) rows.push([M.cancel_reason_label, d.cancelReason[L]]);
    const waText = fill(c.wa_prefill[L].branch, { branch: b[`name_${L}`] });
    const html = section(
      L,
      `${headline(L, M.cancel_heading)}
${para(L, fill(M.guest_greeting, { name: d.name }))}
${para(L, fill(M.cancel_body, { ref: d.ref, branch: b[`name_${L}`] }))}
${refPill(L, M.booking_ref_label, d.ref)}
${kvCard(L, rows)}
<div style="height:18px; line-height:18px; font-size:0;">&nbsp;</div>
${buttons(L, [button(L, wa(b.whatsapp, waText), M.wa_button, 'solid')])}`,
    );
    const text = [M.cancel_heading, fill(M.guest_greeting, { name: d.name }), fill(M.cancel_body, { ref: d.ref, branch: b[`name_${L}`] }), '', `${M.booking_ref_label}: ${d.ref}`, textRows(rows), '', `${M.wa_button}: ${wa(b.whatsapp, waText)}`].join('\n');
    return { html, text };
  };
  const ar = block('ar');
  const en = block('en');
  const subject = fill(c.email.ar.cancel_subject, { ref: d.ref });
  const html = doc({ lang: 'ar', title: subject, preheader: fill(c.email.ar.preheader_cancel, { ref: d.ref }), body: header(c) + card(`${ar.html}${langDivider()}${en.html}`) + footer(c, ['ar', 'en']) });
  const text = `${ar.text}\n\n${RULE}\n\n${en.text}\n\n${legalText(c, 'ar')}\n${legalText(c, 'en')}`;
  return { subject, html, text };
}

// ══ 9–11. Dashboard staff emails (Ahmed, 26 Oct 2026): the invitation and the password reset (the Supabase Auth
// templates — scripts/auth-templates.mjs renders them into supabase/templates/ with the Go-template link
// `{{ .SiteURL }}/set-password?token_hash={{ .TokenHash }}&type=…`) and the sign-in code (login-code function).
// The booking emails' frame: porcelain page, navy header band with the hosted PNG logo (alt «أرمادا ريزيدنس»), white
// card, bronze button, the English part in its own LTR section under a hairline, the legal footer line. One subject
// per email, with its AR- tag (Hostinger filter). Copy from ui.json → staff_email only.
export interface StaffLinkMail {
  kind: 'invite' | 'recovery';
  /** the button's target; a Go-template link in the Auth templates, a sample link in previews */
  link: string;
}
export interface LoginCodeMail {
  code: string;
  /** ISO timestamp of the request (shown in Asia/Riyadh) */
  requestedAt: string;
  /** «Chrome · Windows» */
  device: string;
}

/** «إن لم يعمل الزر، انسخ هذا الرابط:» and the URL in smaller left-to-right text that wraps anywhere */
function fallbackLink(L: Locale, label: string, url: string): string {
  const align = L === 'ar' ? 'right' : 'left';
  return `<p class="t-muted" style="margin:18px 0 4px; font-family:${FONT[L]}; font-size:13px; line-height:20px; color:${MUTED};">${esc(label)}</p>
<p dir="ltr" style="margin:0 0 6px; text-align:${align}; font-family:${FONT.en}; font-size:12px; line-height:18px; color:${MUTED}; word-break:break-all; overflow-wrap:anywhere;"><a href="${esc(url)}" target="_blank" class="t-bronze" style="color:#8A6239; text-decoration:underline; word-break:break-all; overflow-wrap:anywhere;">${esc(url)}</a></p>`;
}

/** The invitation / the password reset. */
export function staffLinkMail(c: Content, d: StaffLinkMail): Mail {
  const block = (L: Locale) => {
    const S = c.staff_email[L][d.kind];
    const html = section(
      L,
      `${headline(L, S.heading)}
${para(L, S.body)}
${buttons(L, [button(L, d.link, S.button, 'bronze')])}
${fallbackLink(L, c.staff_email[L].fallback_label, d.link)}
<div style="height:12px; line-height:12px; font-size:0;">&nbsp;</div>
${para(L, S.ignore, { muted: true, size: 13 })}`,
    );
    const text = [S.heading, '', S.body, '', `${S.button}:`, d.link, '', S.ignore].join('\n');
    return { html, text };
  };
  const ar = block('ar');
  const en = block('en');
  const subject = c.staff_email.ar[d.kind].subject;
  const html = doc({
    lang: 'ar',
    title: subject,
    preheader: c.staff_email.ar[d.kind].preheader,
    body: header(c, c.brand.ar) + card(`${ar.html}${langDivider()}${en.html}`) + footer(c, ['ar', 'en']),
  });
  const text = `${ar.text}\n\n${RULE}\n\n${en.text}\n\n${legalText(c, 'ar')}\n${legalText(c, 'en')}`;
  return { subject, html, text };
}

/** «الاثنين 26 أكتوبر 2026، 3:41 مساءً» / "Mon, 26 Oct 2026, 3:41 pm" in Asia/Riyadh */
function riyadhStamp(c: Content, iso: string, L: Locale): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(iso));
  const g = (t: string) => parts.find((x) => x.type === t)?.value ?? '';
  const h = Number(g('hour')) % 24;
  const S = c.staff_email[L].login_code;
  const time = `${h % 12 === 0 ? 12 : h % 12}:${g('minute')} ${h < 12 ? S.am : S.pm}`;
  return `${longDate(c, `${g('year')}-${g('month')}-${g('day')}`, L)}${L === 'ar' ? '، ' : ', '}${time}`;
}

/** The code itself: large spaced Western digits, left-to-right, in a bronze-ruled box. */
function codeBox(code: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:6px auto 18px;"><tr>
<td dir="ltr" class="pill bd" bgcolor="${PORCELAIN}" style="padding:14px 18px 14px 28px; border:1px solid ${BRONZE}; border-radius:8px; background:${PORCELAIN}; color:${INK}; font-family:${FONT.en}; font-size:32px; line-height:38px; font-weight:700; letter-spacing:10px; text-align:center; mso-line-height-rule:exactly;">${esc(code)}</td>
</tr></table>`;
}

/** The sign-in code (second step). The code appears in the body only, never in the subject or the preheader. */
export function loginCodeMail(c: Content, d: LoginCodeMail): Mail {
  const block = (L: Locale) => {
    const S = c.staff_email[L].login_code;
    const requested = fill(S.requested, { time: riyadhStamp(c, d.requestedAt, L), device: d.device });
    const html = section(
      L,
      `${headline(L, S.heading)}
${para(L, S.intro)}
${codeBox(d.code)}
${para(L, S.validity)}
${para(L, requested, { muted: true, size: 14 })}
${para(L, S.ignore, { muted: true, size: 13 })}`,
    );
    const text = [S.heading, '', S.intro, '', d.code, '', S.validity, requested, '', S.ignore].join('\n');
    return { html, text };
  };
  const ar = block('ar');
  const en = block('en');
  const subject = c.staff_email.ar.login_code.subject;
  const html = doc({
    lang: 'ar',
    title: subject,
    preheader: c.staff_email.ar.login_code.preheader,
    body: header(c, c.brand.ar) + card(`${ar.html}${langDivider()}${en.html}`) + footer(c, ['ar', 'en']),
  });
  const text = `${ar.text}\n\n${RULE}\n\n${en.text}\n\n${legalText(c, 'ar')}\n${legalText(c, 'en')}`;
  return { subject, html, text };
}

// ══ 11–13. Job applications (careers page «انضم إلى فريقنا», Ahmed 28 Oct 2026) ════════════════════════════════
// Copy from careers.json (content.generated.json → careers). The jobs email is internal (Arabic, one A4 page in print);
// the applicant's confirmation is Arabic first then English with no promise; the admin alert says an application was
// dropped unsent by the 7-day purge (no personal data — there is none left).

export interface JobMail {
  ref: string;
  locale: Locale;
  name: string;
  phone: string;
  email: string;
  nationality: string;
  department: string;
  branch: string;
  city: string;
  experience: string | null;
  available_from: string | null;
  note: string;
  linkedin: string | null;
  cvFile: string;
  cvBytes: number;
  receivedAt: string;
}
export interface JobAlertMail {
  ref: string;
  department: string;
  branch: string;
  submittedAt: string;
  attempts: number;
  lastError: string;
}

/** «مصر» / "Egypt" — the nationality as the page showed it (Intl region names; the code when unknown). */
function countryName(cc: string, L: Locale): string {
  try {
    return new Intl.DisplayNames([L], { type: 'region' }).of(cc) ?? cc;
  } catch {
    return cc;
  }
}
/** A paragraph whose {ref} stays one left-to-right unit inside an Arabic sentence (no «-AR-20261028 JOBS» reorder). */
function paraWithRef(L: Locale, tpl: string, ref: string): string {
  const [before, after = ''] = tpl.split('{ref}');
  return `<p class="t-ink" style="margin:0 0 14px; font-family:${FONT[L]}; font-size:16px; line-height:26px; color:${INK};">${esc(before)}<span dir="ltr" style="unicode-bidi:isolate; direction:ltr; white-space:nowrap;">${esc(ref)}</span>${esc(after)}</p>`;
}
function jobBranch(c: Content, slug: string, L: Locale): string {
  return slug === 'any' ? c.careers[L].form.branch_any : branchName(c, slug, L);
}
function fileSize(c: Content, bytes: number, L: Locale): string {
  const f = c.careers[L].form;
  return bytes >= 1024 * 1024 ? fill(f.cv_size_mb, { n: (bytes / 1024 / 1024).toFixed(1) }) : fill(f.cv_size_kb, { n: String(Math.max(1, Math.round(bytes / 1024))) });
}

// ══ 11. Job application (the careers recipients — the jobs mailbox; Arabic, prints on one A4 page) ══════════════
export function jobApplicationNotification(c: Content, d: JobMail): Mail {
  const L: Locale = 'ar';
  const F = c.careers.ar.form;
  const M = c.careers.ar.email;
  const dept = F.departments[d.department] ?? d.department;
  const rows: [string, string, string?][] = [
    [c.email.ar.ref, d.ref],
    [plainLabel(F.department), dept],
    [plainLabel(F.branch), jobBranch(c, d.branch, 'ar')],
    [plainLabel(F.full_name), d.name],
    [plainLabel(F.phone), d.phone],
    [plainLabel(F.email), d.email],
    [plainLabel(F.nationality), countryName(d.nationality, 'ar')],
    [plainLabel(F.city), d.city],
    [plainLabel(F.experience), d.experience ? F.experience_options[d.experience] ?? d.experience : '—'],
    [plainLabel(F.available_from), d.available_from ? longDate(c, d.available_from, 'ar') : '—'],
    [plainLabel(F.linkedin), d.linkedin || '—', 'wide'],
    [plainLabel(F.note), d.note || '—', 'wide'],
    [M.cv_label, d.cvFile],
    [M.cv_size_label, fileSize(c, d.cvBytes, 'ar')],
    [M.consent_label, M.consent_value],
    [M.language_label, d.locale],
    [M.submitted_at, d.receivedAt],
  ];
  const subject = fill(M.jobs_subject, { department: dept, name: d.name, ref: d.ref });
  const inner = section(
    L,
    `<p style="margin:0 0 14px;"><span class="tag" style="display:inline-block; padding:5px 12px; border-radius:999px; background:${PORCELAIN}; border:1px solid ${BRONZE}; color:${INK}; font-family:${FONT.ar}; font-size:13px; font-weight:700;">${esc(dept)}</span>
<span class="t-muted" dir="ltr" style="display:inline-block; margin-inline-start:8px; font-family:${FONT.en}; font-size:13px; color:${MUTED};">${esc(d.ref)} · ${esc(d.receivedAt)}</span></p>
${headline(L, M.jobs_intro)}
${kvCard(L, rows as ([string, string] | [string, string, string])[])}
<div style="height:16px; line-height:16px; font-size:0;">&nbsp;</div>
${para(L, M.reply_hint, { muted: true, size: 13 })}
${para(L, M.retention_hint, { muted: true, size: 13 })}
${para(L, M.footer, { muted: true, size: 12 })}`,
  );
  const html = doc({ lang: 'ar', title: subject, preheader: fill(M.jobs_preheader, { department: dept, branch: jobBranch(c, d.branch, 'ar'), ref: d.ref }), body: header(c, undefined, true) + card(inner) + footer(c, ['ar']), print: true });
  const text = [M.jobs_intro, '', textRows(rows.map(([k, v]) => [k, v] as [string, string])), '', M.reply_hint, M.retention_hint, M.footer, '', legalText(c, 'ar')].join('\n');
  return { subject, html, text };
}

// ══ 12. Job application received (the applicant, Arabic first then English — no promise) ═══════════════════════
export function jobApplicationConfirmation(c: Content, d: Pick<JobMail, 'ref' | 'name'>): Mail {
  const block = (L: Locale) => {
    const M = { ...c.careers.ar.email, ...c.careers[L].email };
    const lines = [fill(M.retention_line, { email: c.jobs_email }), fill(M.rights_line, { email: c.jobs_email })];
    const html = section(
      L,
      `${headline(L, fill(M.applicant_greeting, { name: d.name }))}
${paraWithRef(L, c.careers[L].success, d.ref)}
${refPill(L, c.email[L].ref, d.ref)}
${lines.map((t) => para(L, t, { muted: true, size: 14 })).join('\n')}
${para(L, M.applicant_footer, { muted: true, size: 12 })}`,
    );
    const text = [fill(M.applicant_greeting, { name: d.name }), fill(c.careers[L].success, { ref: d.ref }), '', `${c.email[L].ref}: ${d.ref}`, '', ...lines, '', M.applicant_footer].join('\n');
    return { html, text };
  };
  const ar = block('ar');
  const en = block('en');
  const subject = `${fill(c.careers.ar.email.applicant_subject, { ref: d.ref })} | ${fill(c.careers.en.email.applicant_subject, { ref: d.ref })}`;
  const html = doc({
    lang: 'ar',
    title: subject,
    preheader: fill(c.careers.ar.email.applicant_preheader, { ref: d.ref }),
    body: header(c) + card(`${ar.html}${langDivider()}${en.html}`) + footer(c, ['ar', 'en']),
  });
  const text = `${ar.text}\n\n${RULE}\n\n${en.text}\n\n${legalText(c, 'ar')}\n${legalText(c, 'en')}`;
  return { subject, html, text };
}

// ══ 13. Job application dropped unsent (the dashboard admins — users:edit; Arabic) ════════════════════════════
export function jobApplicationAlert(c: Content, d: JobAlertMail): Mail {
  const L: Locale = 'ar';
  const F = c.careers.ar.form;
  const M = c.careers.ar.email;
  const rows: [string, string][] = [
    [c.email.ar.ref, d.ref],
    [plainLabel(F.department), F.departments[d.department] ?? d.department],
    [plainLabel(F.branch), jobBranch(c, d.branch, 'ar')],
    [M.alert_submitted, d.submittedAt],
    [M.alert_attempts, String(d.attempts)],
    [M.alert_last_error, d.lastError || '—'],
  ];
  const subject = fill(M.alert_subject, { ref: d.ref });
  const inner = section(L, `${headline(L, fill(M.alert_intro, { ref: d.ref }))}
${kvCard(L, rows)}
<div style="height:16px; line-height:16px; font-size:0;">&nbsp;</div>
${para(L, M.alert_hint, { muted: true, size: 13 })}`);
  const html = doc({ lang: 'ar', title: subject, preheader: subject, body: header(c, undefined, true) + card(inner) + footer(c, ['ar']), print: true });
  const text = [fill(M.alert_intro, { ref: d.ref }), '', textRows(rows), '', M.alert_hint, '', legalText(c, 'ar')].join('\n');
  return { subject, html, text };
}

// ══ 14. A dining venue opened (dining-notify, 2 Nov 2026 — one email per address on «أبلغني عند الافتتاح»; ar then en) ══
export interface DiningOpeningMail {
  slug: string;
  branch: string;
  nameAr: string;
  nameEn: string;
}
export function diningOpening(c: Content, d: DiningOpeningMail): Mail {
  const site = String(c.live_url ?? c.site_url).replace(/\/$/, ''); // where the site answers today (seo.json → live_url)
  const block = (L: Locale) => {
    const M = c.dining_email[L];
    const vars = { name: L === 'ar' ? d.nameAr : d.nameEn || d.nameAr, branch: branchName(c, d.branch, L) };
    const href = `${site}${L === 'ar' ? '' : '/en'}/dining/${d.slug}/`;
    const html = section(
      L,
      `${headline(L, fill(M.headline, vars))}
${para(L, fill(M.body, vars))}
${buttons(L, [button(L, href, M.cta, 'bronze')])}
<div style="height:14px; line-height:14px; font-size:0;">&nbsp;</div>
${para(L, M.footer, { muted: true, size: 13 })}`,
    );
    const text = [fill(M.headline, vars), '', fill(M.body, vars), '', `${M.cta}: ${href}`, '', M.footer].join('\n');
    return { html, text };
  };
  const ar = block('ar');
  const en = block('en');
  const subject = `${fill(c.dining_email.ar.subject, { name: d.nameAr })} | ${fill(c.dining_email.en.subject, { name: d.nameEn || d.nameAr })}`;
  const html = doc({
    lang: 'ar',
    title: subject,
    preheader: fill(c.dining_email.ar.preheader, { name: d.nameAr, branch: branchName(c, d.branch, 'ar') }),
    body: header(c) + card(`${ar.html}${langDivider()}${en.html}`) + footer(c, ['ar', 'en']),
  });
  const text = `${ar.text}\n\n${RULE}\n\n${en.text}\n\n${legalText(c, 'ar')}\n${legalText(c, 'en')}`;
  return { subject, html, text };
}

// ══ 15. «إياب» welcome (club function, 3 Nov 2026 — when a sign-up gives an email; ar then en) ══
export interface ClubWelcomeMail {
  /** the signed unsubscribe page per language (/club/unsubscribe/?t=…) */
  unsubscribe: Record<Locale, string>;
  /** the name the sign-up gave (optional, 8 Nov 2026): its first word greets the member */
  name?: string | null;
}
/** the first word of a sign-up's name when it is a plain name (letters of any script, with ' or - inside, ≤ 30
 *  characters; «عبد» / «أبو» + the next word); anything else (digits, symbols, an e-mail, a phone number) → null and the greeting stays unnamed */
export function clubFirstName(name: string | null | undefined): string | null {
  const words = String(name ?? '').trim().split(/\s+/);
  // an Arabic compound first name keeps its second word: «عبد الله», «أبو بكر» (never «يا عبد»)
  const first = /^(عبد|أبو|ابو)$/.test(words[0] ?? '') && words[1] ? `${words[0]} ${words[1]}` : (words[0] ?? '');
  if (first.includes(' ')) return first.length <= 30 && first.split(' ').every((w) => /^\p{L}[\p{L}\p{M}]*$/u.test(w)) ? first : null;
  return first.length <= 30 && /^\p{L}[\p{L}\p{M}'’-]*$/u.test(first) && !/['’-]$/.test(first) ? first : null;
}
/** «حيّاك دايم يا {الاسم الأول}.» / "Always welcome, {first name}." when a name was given, else the plain greeting */
function clubGreeting(c: Content, L: Locale, name: string | null | undefined): string {
  const M = c.club_email[L];
  const first = clubFirstName(name);
  return first ? fill(M.greeting_named, { name: first }) : M.greeting;
}
export function clubWelcome(c: Content, d: ClubWelcomeMail): Mail {
  const block = (L: Locale) => {
    const M = c.club_email[L];
    const body = `${clubGreeting(c, L, d.name)} ${M.body}`;
    const html = section(
      L,
      `${headline(L, M.headline)}
${para(L, body)}
${buttons(L, [button(L, c.club_follow_url, M.follow, 'ghost')])}
<div style="height:14px; line-height:14px; font-size:0;">&nbsp;</div>
<p class="t-muted" style="margin:0 0 14px; font-family:${FONT[L]}; font-size:13px; line-height:20px; color:${MUTED};">${esc(M.unsubscribe_line)} <a href="${esc(d.unsubscribe[L])}" target="_blank" style="color:${MUTED}; text-decoration:underline;">${esc(M.unsubscribe)}</a></p>`,
    );
    const text = [M.headline, '', body, '', `${M.follow}: ${c.club_follow_url}`, '', `${M.unsubscribe_line} ${M.unsubscribe}: ${d.unsubscribe[L]}`].join('\n');
    return { html, text };
  };
  const ar = block('ar');
  const en = block('en');
  const subject = `${c.club_email.ar.subject} | ${c.club_email.en.subject}`;
  const html = doc({ lang: 'ar', title: subject, preheader: `${clubGreeting(c, 'ar', d.name)} ${c.club_email.ar.body}`, body: header(c) + card(`${ar.html}${langDivider()}${en.html}`) + footer(c, ['ar', 'en']) });
  const text = `${ar.text}\n\n${RULE}\n\n${en.text}\n\n${legalText(c, 'ar')}\n${legalText(c, 'en')}`;
  return { subject, html, text };
}

// ══ 16. A member-only offer «إرسال للأعضاء» (club function, 3 Nov 2026 — one email per member; ar then en) ══
export interface MemberOfferMail {
  titleAr: string;
  titleEn: string;
  descriptionAr: string;
  descriptionEn: string;
  code: string;
  validTo: string | null;
  /** the booking links per language (through the club function's activity redirect) */
  book: Record<Locale, string>;
  /** the signed unsubscribe page per language */
  unsubscribe: Record<Locale, string>;
}
export function memberOffer(c: Content, d: MemberOfferMail): Mail {
  const block = (L: Locale) => {
    const M = c.club_offer_email[L];
    const U = c.club_email[L];
    const title = L === 'ar' ? d.titleAr : d.titleEn || d.titleAr;
    const desc = L === 'ar' ? d.descriptionAr : d.descriptionEn || d.descriptionAr;
    const until = d.validTo ? fill(M.valid_until, { date: longDate(c, d.validTo, L) }) : '';
    const html = section(
      L,
      `${para(L, M.intro, { muted: true, size: 14 })}
${headline(L, title)}
${desc ? para(L, desc) : ''}
${refPill(L, M.code_label, d.code)}
${until ? para(L, until, { muted: true, size: 14 }) : ''}
${buttons(L, [button(L, d.book[L], M.cta, 'bronze')])}
<div style="height:14px; line-height:14px; font-size:0;">&nbsp;</div>
<p class="t-muted" style="margin:0 0 14px; font-family:${FONT[L]}; font-size:13px; line-height:20px; color:${MUTED};">${esc(U.unsubscribe_line)} <a href="${esc(d.unsubscribe[L])}" target="_blank" style="color:${MUTED}; text-decoration:underline;">${esc(U.unsubscribe)}</a></p>`,
    );
    const text = [M.intro, '', title, desc, '', `${M.code_label}: ${d.code}`, until, '', `${M.cta}: ${d.book[L]}`, '', `${U.unsubscribe_line} ${U.unsubscribe}: ${d.unsubscribe[L]}`].filter((x, i, a) => !(x === '' && a[i - 1] === '')).join('\n');
    return { html, text };
  };
  const ar = block('ar');
  const en = block('en');
  const subject = `${fill(c.club_offer_email.ar.subject, { title: d.titleAr })} | ${fill(c.club_offer_email.en.subject, { title: d.titleEn || d.titleAr })}`;
  const html = doc({ lang: 'ar', title: subject, preheader: c.club_offer_email.ar.intro, body: header(c) + card(`${ar.html}${langDivider()}${en.html}`) + footer(c, ['ar', 'en']) });
  const text = `${ar.text}\n\n${RULE}\n\n${en.text}\n\n${legalText(c, 'ar')}\n${legalText(c, 'en')}`;
  return { subject, html, text };
}

// ══ 14. Site-deploy alert (6 Nov 2026, DECISIONS.md 2026-11-06 «A failed deploy is never silent») ══════════════
// To the dashboard's active admins, once per failed run of the website's deploy workflow (Edge Function
// site-deploy-report). Arabic only, internal: the one header with the reversed logo (dark-mode safe), the legal
// footer, one A4 page in print. Copy from ui.json → staff_email.ar.deploy_alert; the step and the trigger are named in
// Arabic (the technical step name stays in the run's log); the time as the other emails write it (longDate + 12 h).

export type DeployTrigger = 'push' | 'schedule' | 'dashboard' | 'watchdog' | 'manual' | 'workflow_dispatch' | 'repository_dispatch' | 'other';
export interface DeployAlertMail {
  kind: 'deploy' | 'watchdog';
  run_url: string;
  commit: string;
  commit_title: string | null;
  /** what started the run (site_deploys.event) */
  event: string;
  /** «job › step» as GitHub names it, or null */
  failed_step: string | null;
  started_at: string | null;
  last_success_at: string | null;
  test?: boolean;
}

/** a GitHub «job › step» → one of the alert's step keys (setup | media | build | qa | deploy | unknown) */
export function deployStepKey(raw: string | null | undefined): 'setup' | 'media' | 'build' | 'qa' | 'checks' | 'deploy' | 'unknown' {
  const s = String(raw ?? '').trim();
  if (!s) return 'unknown';
  const [job, step = ''] = s.split(' › ');
  // the check jobs that gate the deploy since 9 Nov 2026 (checks · static / browser … / pixel guard): any step of theirs
  if (/^checks\b/i.test(job)) return 'checks';
  if (/qa\.py|QA gate/i.test(step)) return 'qa';
  if (/^Build\b|Sub-path rewrite/i.test(step)) return 'build';
  if (/media|ffmpeg|HEIC/i.test(step)) return 'media';
  if (/pages|deploy/i.test(step) || (/^deploy$/i.test(job) && !step)) return 'deploy';
  if (/checkout|setup-|Set up|npm ci|Install|dry runs only/i.test(step)) return 'setup';
  if (/^deploy$/i.test(job)) return 'deploy';
  if (/^build$/i.test(job) && !step) return 'build';
  return 'unknown';
}

/** site_deploys.event → one of the alert's trigger keys (a dispatch whose origin is unknown counts as manual) */
export function deployTriggerKey(event: string | null | undefined): 'push' | 'schedule' | 'dashboard' | 'watchdog' | 'manual' | 'other' {
  const e = String(event ?? '');
  if (e === 'push' || e === 'schedule' || e === 'dashboard' || e === 'watchdog' || e === 'manual') return e;
  if (e === 'workflow_dispatch') return 'manual';
  return 'other';
}

export function deployAlertMail(c: Content, d: DeployAlertMail): Mail {
  const L: Locale = 'ar';
  const M = c.staff_email.ar.deploy_alert;
  const short = String(d.commit).slice(0, 7);
  const subject = `${d.test ? M.test_prefix : ''}${fill(d.kind === 'watchdog' ? M.subject_watchdog : M.subject_deploy, { commit: short })}`;
  const lead = d.kind === 'watchdog' ? M.lead_watchdog : M.lead_deploy;
  const when = (ts: string | null) => (ts ? `${riyadhStamp(c, ts, L)}${M.time_suffix}` : M.not_recorded);
  const rows: [string, string][] = [
    [M.label_commit, `${short}${d.commit_title ? ` — ${d.commit_title}` : ''}`],
    [M.label_step, M.steps[deployStepKey(d.failed_step)]],
    [M.label_trigger, M.triggers[deployTriggerKey(d.event)]],
    [M.label_time, when(d.started_at)],
    [M.label_last_ok, when(d.last_success_at)],
  ];
  const inner = section(
    L,
    `${headline(L, lead)}
${para(L, M.meaning)}
${kvCard(L, rows)}
<div style="height:18px; line-height:18px; font-size:0;">&nbsp;</div>
${buttons(L, [button(L, d.run_url, M.button, 'bronze')])}
<div style="height:8px; line-height:8px; font-size:0;">&nbsp;</div>
${para(L, M.foot, { muted: true, size: 12 })}`,
  );
  const html = doc({ lang: 'ar', title: subject, preheader: `${lead} — ${short}`, body: header(c, undefined, true) + card(inner) + footer(c, ['ar']), print: true });
  const text = [lead, '', M.meaning, '', textRows(rows), '', `${M.button}: ${d.run_url}`, '', M.foot, '', legalText(c, 'ar')].join('\n');
  return { subject, html, text };
}

// The live-checks alert (9 Nov 2026, Ahmed): the deploy published the site, then a check of the PUBLISHED site failed
// (.github/workflows/live-checks.yml → site-deploy-report, stage live_failed). An email of its own — not the «فشل تحديث
// الموقع» one — with the failed jobs and the run link; the same sender and recipients (the dashboard's active admins).
// Copy: ui.json → staff_email.ar.live_alert (the time line and the test prefix shared with deploy_alert).
export interface LiveAlertMail {
  run_url: string;
  commit: string;
  commit_title: string | null;
  /** the failed jobs as GitHub names them («live · booking», …) */
  failed_jobs: string[];
  started_at: string | null;
  test?: boolean;
}
export function liveAlertMail(c: Content, d: LiveAlertMail): Mail {
  const L: Locale = 'ar';
  const M = c.staff_email.ar.live_alert;
  const D = c.staff_email.ar.deploy_alert;
  const short = String(d.commit).slice(0, 7);
  const subject = `${d.test ? D.test_prefix : ''}${fill(M.subject, { commit: short })}`;
  const jobs = d.failed_jobs.length ? d.failed_jobs.join('، ') : D.steps.unknown;
  const rows: [string, string][] = [
    [M.label_commit, `${short}${d.commit_title ? ` — ${d.commit_title}` : ''}`],
    [M.label_jobs, jobs],
    [M.label_time, d.started_at ? `${riyadhStamp(c, d.started_at, L)}${D.time_suffix}` : D.not_recorded],
  ];
  const inner = section(
    L,
    `${headline(L, M.lead)}
${para(L, M.meaning)}
${kvCard(L, rows)}
<div style="height:18px; line-height:18px; font-size:0;">&nbsp;</div>
${buttons(L, [button(L, d.run_url, M.button, 'bronze')])}
<div style="height:8px; line-height:8px; font-size:0;">&nbsp;</div>
${para(L, M.foot, { muted: true, size: 12 })}`,
  );
  const html = doc({ lang: 'ar', title: subject, preheader: `${M.lead} — ${short}`, body: header(c, undefined, true) + card(inner) + footer(c, ['ar']), print: true });
  const text = [M.lead, '', M.meaning, '', textRows(rows), '', `${M.button}: ${d.run_url}`, '', M.foot, '', legalText(c, 'ar')].join('\n');
  return { subject, html, text };
}

// ══ The weekly Storage → R2 backup failed (9 Nov 2026) — to the dashboard's active admins, Arabic only ═══════════════
export interface BackupAlertMail {
  run_url: string;
  /** failed = the run stopped before it finished; mismatch = R2 current/ does not match Storage after the run */
  reason: 'failed' | 'mismatch';
  counts: { storage_files: number; storage_bytes: number; r2_files: number; r2_bytes: number } | null;
  started_at: string | null;
  test?: boolean;
}
export function backupAlertMail(c: Content, d: BackupAlertMail): Mail {
  const L: Locale = 'ar';
  const M = c.staff_email.ar.backup_alert;
  const D = c.staff_email.ar.deploy_alert;
  const subject = `${d.test ? D.test_prefix : ''}${M.subject}`;
  const rows: [string, string][] = [
    [M.label_reason, d.reason === 'mismatch' ? M.reason_mismatch : M.reason_failed],
    ...(d.counts ? ([[M.label_counts, fill(M.counts, { storage: String(d.counts.storage_files), r2: String(d.counts.r2_files) })]] as [string, string][]) : []),
    [M.label_time, d.started_at ? `${riyadhStamp(c, d.started_at, L)}${D.time_suffix}` : D.not_recorded],
  ];
  const inner = section(
    L,
    `${headline(L, M.lead)}
${para(L, M.meaning)}
${kvCard(L, rows)}
<div style="height:18px; line-height:18px; font-size:0;">&nbsp;</div>
${buttons(L, [button(L, d.run_url, M.button, 'bronze')])}
<div style="height:8px; line-height:8px; font-size:0;">&nbsp;</div>
${para(L, M.foot, { muted: true, size: 12 })}`,
  );
  const html = doc({ lang: 'ar', title: subject, preheader: M.lead, body: header(c, undefined, true) + card(inner) + footer(c, ['ar']), print: true });
  const text = [M.lead, '', M.meaning, '', textRows(rows), '', `${M.button}: ${d.run_url}`, '', M.foot, '', legalText(c, 'ar')].join('\n');
  return { subject, html, text };
}

// ══ Guest Hub: a WhatsApp number's quality fell below High — to the active admins, Arabic only ══════════════════════════
// The wording approved by Ahmed (13 Nov 2026, copy.md §7 row 4; it replaces the H2 draft): subject «جودة رقم واتساب —
// {unit_name} — AR-HUB-{yyyymmdd}», two sentences and «فتح إعدادات المساعد». Ratings: High «مرتفع», Medium «متوسط», Low «منخفض».
export interface HubQualityMail {
  unit_name: string;
  /** E.164 (not in the approved body; kept for the caller's log) */
  address: string;
  rating: string;
  /** ISO time of the event */
  at: string;
  test?: boolean;
}
/** Meta's / YCloud's rating → the approved Arabic word (GREEN / HIGH, YELLOW / MEDIUM, RED / LOW; FLAGGED reads as low) */
export function hubQualityRating(c: Content, rating: string): string {
  const R = c.staff_email.ar.hub_quality.ratings as Record<string, string>;
  const k = String(rating ?? '').toUpperCase();
  return R[k] ?? k;
}
export function hubQualityMail(c: Content, d: HubQualityMail): Mail {
  const L: Locale = 'ar';
  const M = c.staff_email.ar.hub_quality;
  const D = c.staff_email.ar.deploy_alert;
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(d.at)).replace(/-/g, '');
  const subject = `${d.test ? D.test_prefix : ''}${fill(M.subject, { unit_name: d.unit_name, yyyymmdd: day })}`;
  const lead = fill(M.lead, { unit_name: d.unit_name, rating: hubQualityRating(c, d.rating) });
  const url = `${String(c.admin_url ?? 'https://admin.armadaresidence.com').replace(/\/$/, '')}/assistant`;
  const inner = section(
    L,
    `${headline(L, lead)}
${para(L, M.meaning)}
<div style="height:18px; line-height:18px; font-size:0;">&nbsp;</div>
${buttons(L, [button(L, url, M.button, 'bronze')])}`,
  );
  const html = doc({ lang: 'ar', title: subject, preheader: lead, body: header(c, undefined, true) + card(inner) + footer(c, ['ar']), print: true });
  const text = [lead, '', M.meaning, '', `${M.button}: ${url}`, '', legalText(c, 'ar')].join('\n');
  return { subject, html, text };
}

// ══ Guest Hub S1 (25 Nov 2026): «طلب حذف بيانات» — to the active admins, Arabic only ══════════════════════════════════
// copy.md §7 «Data deletion request»: the channel only — no guest words, no phone, no account name.
export interface HubDataDeleteMail {
  channel: 'whatsapp' | 'instagram' | 'messenger';
  /** ISO time of the request */
  at: string;
  test?: boolean;
}
export function hubDataDeleteMail(c: Content, d: HubDataDeleteMail): Mail {
  const L: Locale = 'ar';
  const M = c.staff_email.ar.hub_data_delete;
  const D = c.staff_email.ar.deploy_alert;
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(d.at)).replace(/-/g, '');
  const channel = String(M.channels?.[d.channel] ?? d.channel);
  const subject = `${d.test ? D.test_prefix : ''}${fill(M.subject, { channel, yyyymmdd: day })}`;
  const lead = fill(M.lead, { channel });
  const url = `${String(c.admin_url ?? 'https://admin.armadaresidence.com').replace(/\/$/, '')}/assistant?tab=social`;
  const inner = section(
    L,
    `${headline(L, lead)}
${para(L, M.meaning)}
<div style="height:18px; line-height:18px; font-size:0;">&nbsp;</div>
${buttons(L, [button(L, url, M.button, 'bronze')])}`,
  );
  const html = doc({ lang: 'ar', title: subject, preheader: lead, body: header(c, undefined, true) + card(inner) + footer(c, ['ar']), print: true });
  const text = [lead, '', M.meaning, '', `${M.button}: ${url}`, '', legalText(c, 'ar')].join('\n');
  return { subject, html, text };
}

// ══ Guest Hub H3 (13 Nov 2026): «محادثة بانتظار الرد» — to the branch's reception recipients, Arabic only ══════════════
// copy.md §7 row 1: subject «محادثة بانتظار الرد — {unit_name} — AR-HUB-{id}»; «محادثة في {unit_name} تنتظر الرد منذ
// {duration}.» · «الحالة: {state_label}» · «فتح المحادثة». No guest words and no phone number (spec §2.6, §5.9).
export interface HubWaitingMail {
  conversation_id: string;
  /** the short id of the subject (8 hex, upper case) */
  short: string;
  unit_name: string;
  /** hub_conversations.state */
  state: string;
  waiting_min: number;
  test?: boolean;
}
/** «35 دقيقة» / «دقيقتان» / «ساعة واحدة» / «3 ساعات» / «يومان» — counted nouns (ui.json forms) */
export function hubDuration(c: Content, minutes: number): string {
  const M = c.staff_email.ar.hub_waiting;
  const m = Math.max(1, Math.floor(Number(minutes) || 0));
  if (m < 60) return pluralForm(M.minutes, m);
  if (m < 48 * 60) return pluralForm(M.hours, Math.floor(m / 60));
  return pluralForm(M.days, Math.floor(m / 1440));
}
export function hubWaitingMail(c: Content, d: HubWaitingMail): Mail {
  const L: Locale = 'ar';
  const M = c.staff_email.ar.hub_waiting;
  const D = c.staff_email.ar.deploy_alert;
  const subject = `${d.test ? D.test_prefix : ''}${fill(M.subject, { unit_name: d.unit_name, id: d.short })}`;
  const lead = fill(M.lead, { unit_name: d.unit_name, duration: hubDuration(c, d.waiting_min) });
  const state = fill(M.state, { state_label: M.states[d.state] ?? d.state });
  const url = `${String(c.admin_url ?? 'https://admin.armadaresidence.com').replace(/\/$/, '')}/inbox?c=${encodeURIComponent(d.conversation_id)}`;
  const inner = section(
    L,
    `${headline(L, lead)}
${para(L, state)}
<div style="height:18px; line-height:18px; font-size:0;">&nbsp;</div>
${buttons(L, [button(L, url, M.button, 'bronze')])}`,
  );
  const html = doc({ lang: 'ar', title: subject, preheader: lead, body: header(c, undefined, true) + card(inner) + footer(c, ['ar']), print: true });
  const text = [lead, state, '', `${M.button}: ${url}`, '', legalText(c, 'ar')].join('\n');
  return { subject, html, text };
}

// ══ 6 Dec 2026: «طلب إلغاء حجز» — a cancellation request waiting for a holder of «إلغاء الحجوزات» (ui.json →
// staff_email.ar.cancel_request). The ref, the branch, the stay, who asked and why; never the guest's name or phone ══
export interface CancelRequestMail {
  ref: string;
  branch: string;
  check_in: string;
  check_out: string;
  room: string;
  requested_by: string;
  source: 'staff' | 'assistant' | string;
  reason_code: string;
  why: string | null;
  test?: boolean;
}
export function cancelRequestMail(c: Content, d: CancelRequestMail): Mail {
  const L: Locale = 'ar';
  const M = c.staff_email.ar.cancel_request;
  const D = c.staff_email.ar.deploy_alert;
  const branch = branchOf(c, d.branch)?.name_ar ?? d.branch;
  const who = d.source === 'assistant' ? M.assistant : d.requested_by;
  const subject = `${d.test ? D.test_prefix : ''}${fill(M.subject, { branch, ref: d.ref })}`;
  const lead = fill(M.lead, { requested_by: who, ref: d.ref, branch });
  const stay = fill(M.stay, { room: d.room || '—', check_in: longDate(c, d.check_in, 'ar'), check_out: longDate(c, d.check_out, 'ar') });
  const staffReason = String((c.cancel_reasons?.reasons ?? {})[d.reason_code]?.staff_ar ?? d.reason_code);
  const reason = fill(M.reason, { reason: staffReason });
  const why = d.why ? String(M.why?.[d.why] ?? '') : '';
  const url = `${String(c.admin_url ?? 'https://admin.armadaresidence.com').replace(/\/$/, '')}/bookings?cancel_requests=1&ref=${encodeURIComponent(d.ref)}`;
  const inner = section(
    L,
    `${headline(L, lead)}
${para(L, stay)}
${para(L, reason)}
${why ? para(L, why) : ''}
<div style="height:18px; line-height:18px; font-size:0;">&nbsp;</div>
${buttons(L, [button(L, url, M.button, 'bronze')])}`,
  );
  const html = doc({ lang: 'ar', title: subject, preheader: lead, body: header(c, undefined, true) + card(inner) + footer(c, ['ar']), print: true });
  const text = [lead, stay, reason, why, '', `${M.button}: ${url}`, '', legalText(c, 'ar')].filter((x, i, a) => x !== '' || a[i - 1] !== '').join('\n');
  return { subject, html, text };
}

// ══ 6 Dec 2026: «استرداد مبلغ حجز ملغى» — the guest cancelled a paid booking in the chat; ONE email to the holders ══
export interface RefundAlertMail {
  ref: string;
  branch: string;
  check_in: string;
  check_out: string;
  room: string;
  late: boolean;
  test?: boolean;
}
export function refundAlertMail(c: Content, d: RefundAlertMail): Mail {
  const L: Locale = 'ar';
  const M = c.staff_email.ar.refund_alert;
  const D = c.staff_email.ar.deploy_alert;
  const branch = branchOf(c, d.branch)?.name_ar ?? d.branch;
  const subject = `${d.test ? D.test_prefix : ''}${fill(M.subject, { branch, ref: d.ref })}`;
  const lead = fill(M.lead, { ref: d.ref, branch });
  const stay = fill(M.stay, { room: d.room || '—', check_in: longDate(c, d.check_in, 'ar'), check_out: longDate(c, d.check_out, 'ar') });
  const late = d.late ? String(M.late) : '';
  const url = `${String(c.admin_url ?? 'https://admin.armadaresidence.com').replace(/\/$/, '')}/bookings?ref=${encodeURIComponent(d.ref)}`;
  const inner = section(
    L,
    `${headline(L, lead)}
${para(L, stay)}
${late ? para(L, late) : ''}
${para(L, M.action)}
<div style="height:18px; line-height:18px; font-size:0;">&nbsp;</div>
${buttons(L, [button(L, url, M.button, 'bronze')])}`,
  );
  const html = doc({ lang: 'ar', title: subject, preheader: lead, body: header(c, undefined, true) + card(inner) + footer(c, ['ar']), print: true });
  const text = [lead, stay, late, M.action, '', `${M.button}: ${url}`, '', legalText(c, 'ar')].filter((x, i, a) => x !== '' || a[i - 1] !== '').join('\n');
  return { subject, html, text };
}

// ══ Guest Hub H4 (14 Nov 2026): «تنبيهات مركز الضيوف» — knowledge cards and offers ending soon, to the active admins ══
// copy.md §7 row 5: subject «تنبيهات مركز الضيوف — {date} — AR-HUB-{yyyymmdd}»; heading «تنتهي قريبًا»; one line per item
// «بطاقة: {title} — تنتهي {date}» / «عرض: {name} — ينتهي {date}»; the button «فتح قاعدة المعرفة». Sent only with a list.
export interface HubExpiryItem {
  type: 'card' | 'offer';
  title: string;
  /** the Riyadh date it ends (YYYY-MM-DD) */
  ends: string;
}
export interface HubExpiryMail {
  /** the Riyadh date of the run (YYYY-MM-DD) */
  date: string;
  items: HubExpiryItem[];
  test?: boolean;
}
export function hubExpiryLines(c: Content, items: HubExpiryItem[]): string[] {
  const M = c.staff_email.ar.hub_expiry;
  return items.map((i) => i.type === 'card'
    ? fill(M.card_line, { title: i.title, date: longDate(c, i.ends, 'ar') })
    : fill(M.offer_line, { name: i.title, date: longDate(c, i.ends, 'ar') }));
}
export function hubExpiryMail(c: Content, d: HubExpiryMail): Mail {
  const L: Locale = 'ar';
  const M = c.staff_email.ar.hub_expiry;
  const D = c.staff_email.ar.deploy_alert;
  const subject = `${d.test ? D.test_prefix : ''}${fill(M.subject, { date: longDate(c, d.date, 'ar'), yyyymmdd: d.date.replace(/-/g, '') })}`;
  const lines = hubExpiryLines(c, d.items);
  const url = `${String(c.admin_url ?? 'https://admin.armadaresidence.com').replace(/\/$/, '')}/knowledge?tab=expiring`;
  const inner = section(
    L,
    `${headline(L, M.heading)}
${lines.map((l) => para(L, l)).join('\n')}
<div style="height:18px; line-height:18px; font-size:0;">&nbsp;</div>
${buttons(L, [button(L, url, M.button, 'bronze')])}`,
  );
  const html = doc({ lang: 'ar', title: subject, preheader: lines[0] ?? M.heading, body: header(c, undefined, true) + card(inner) + footer(c, ['ar']), print: true });
  const text = [M.heading, '', ...lines, '', `${M.button}: ${url}`, '', legalText(c, 'ar')].join('\n');
  return { subject, html, text };
}

/** «ملخص مركز الضيوف» (H6c, 15 Nov 2026 — copy.md §7 «Morning summary»): the email archive of the daily WhatsApp report —
 *  the same eleven figures (the template's lines, «المطار X · الشفا Y»), never money; to the hub_summary recipients */
export interface HubDailyMail {
  day: string;
  /** reportVars() of _shared/hub/staff.ts — the eleven values of hub_daily_report */
  vars: string[];
}
export function hubDailyMail(c: Content, d: HubDailyMail): Mail {
  const L: Locale = 'ar';
  const M = c.staff_email.ar.hub_daily;
  const v = d.vars;
  const keys = { conversations: v[1], assistant: v[2], handed: v[3], reply_avg: v[4], bookings: v[5], checkout: v[6], reviews: v[7], unanswered: v[8], cards: v[9], faults: v[10] };
  const subject = fill(M.subject, { date: longDate(c, d.day, 'ar'), yyyymmdd: d.day.slice(0, 10).replace(/-/g, '') });
  const lines = (M.lines as string[]).map((l) => fill(l, keys));
  const url = `${String(c.admin_url ?? 'https://admin.armadaresidence.com').replace(/\/$/, '')}/?hub_r=${d.day.slice(0, 10)}`;
  const inner = section(
    L,
    `${headline(L, M.heading)}
${lines.map((l) => para(L, l)).join('\n')}
<div style="height:18px; line-height:18px; font-size:0;">&nbsp;</div>
${buttons(L, [button(L, url, M.button, 'bronze')])}
${para(L, M.footer)}`,
  );
  const html = doc({ lang: 'ar', title: subject, preheader: lines[0] ?? M.heading, body: header(c, undefined, true) + card(inner) + footer(c, ['ar']), print: true });
  const text = [M.heading, '', ...lines, '', `${M.button}: ${url}`, M.footer, '', legalText(c, 'ar')].join('\n');
  return { subject, html, text };
}

// ══ Guest Hub H5 (14 Nov 2026): the engine's staff emails — Arabic only, no guest words, no phone number ══════════════
const hubDay = (at: string | Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at)).replace(/-/g, '');
const hubAdmin = (c: Content, path: string) => `${String(c.admin_url ?? 'https://admin.armadaresidence.com').replace(/\/$/, '')}${path}`;
function hubPlainMail(c: Content, subject: string, lines: string[], url: string, label: string, link?: { label: string; url: string }): Mail {
  const L: Locale = 'ar';
  // an optional link on its own line after the text (the credit hold's billing page — Ahmed, 29 Nov 2026)
  const linkHtml = link
    ? `\n<p class="t-ink" style="margin:0 0 14px; font-family:${FONT[L]}; font-size:16px; line-height:26px; color:${INK};">${esc(link.label)} <a href="${esc(link.url)}" dir="ltr" style="unicode-bidi:isolate; direction:ltr; color:#8A6239; text-decoration:underline;">${esc(link.url)}</a></p>`
    : '';
  const inner = section(
    L,
    `${headline(L, lines[0])}
${lines.slice(1).map((l) => para(L, l)).join('\n')}${linkHtml}
<div style="height:18px; line-height:18px; font-size:0;">&nbsp;</div>
${buttons(L, [button(L, url, label, 'bronze')])}`,
  );
  const html = doc({ lang: 'ar', title: subject, preheader: lines[0], body: header(c, undefined, true) + card(inner) + footer(c, ['ar']), print: true });
  const text = [...lines, ...(link ? [`${link.label} ${link.url}`] : []), '', `${label}: ${url}`, '', legalText(c, 'ar')].join('\n');
  return { subject, html, text };
}

/** «شكوى من ضيف» (copy.md §7 row 2): to the branch's reception recipients, once per conversation */
export interface HubComplaintMail {
  conversation_id: string;
  short: string;
  unit_name: string;
  test?: boolean;
}
export function hubComplaintMail(c: Content, d: HubComplaintMail): Mail {
  const M = c.staff_email.ar.hub_complaint;
  const D = c.staff_email.ar.deploy_alert;
  const subject = `${d.test ? D.test_prefix : ''}${fill(M.subject, { unit_name: d.unit_name, id: d.short })}`;
  return hubPlainMail(c, subject, [fill(M.lead, { unit_name: d.unit_name })], hubAdmin(c, `/inbox?c=${encodeURIComponent(d.conversation_id)}`), M.button);
}

/** «تحويل بلا رد» (Ahmed, 27 Nov 2026 — copy.md §7): a transferred conversation with no written team reply after N
 *  minutes — ONE email per hand-off; the branch, the topic (the conversation's topic labels, else the hand-off reason),
 *  the conversation's link; no guest word, no phone in the subject or the body */
export interface HubHandoffMail {
  conversation_id: string;
  short: string;
  branch: string | null;
  unit_kind: string;
  unit_name: string;
  topic: string | null;
  reason: string | null;
  waiting_min: number;
  minutes: number;
  test?: boolean;
}
export function hubHandoffMail(c: Content, d: HubHandoffMail): Mail {
  const M = c.staff_email.ar.hub_handoff_unanswered;
  const D = c.staff_email.ar.deploy_alert;
  const B = M.branches as Record<string, string>;
  const branch = d.unit_kind === 'brand' ? B.brand : (d.branch && B[d.branch]) || d.unit_name;
  const topic = d.topic || (d.reason && (M.reasons as Record<string, string>)[d.reason]) || M.topic_none;
  const subject = `${d.test ? D.test_prefix : ''}${fill(M.subject, { minutes: hubDuration(c, d.minutes), branch_name: branch, id: d.short })}`;
  return hubPlainMail(c, subject, [fill(M.lead, { branch_name: branch, duration: hubDuration(c, d.waiting_min) }), fill(M.topic, { topic })],
    hubAdmin(c, `/inbox?c=${encodeURIComponent(d.conversation_id)}`), M.button);
}

/** «تصعيد لم يجد أحدًا من الفريق» (copy.md §7 — Ahmed's decisions of 16 and 26 Dec 2026): the escalations that found no other
 *  staff member on shift and no manager slot left, in ONE email to the system admin(s) — at most one in two hours, only while the
 *  conversation-alert emails are on. Each conversation still waiting: its branch, how long, its topic and its link; one that
 *  escalated twice is listed once, from its first wait. Codes and names only — no guest words, no phone. */
export interface HubEscalationItem {
  conversation_id: string;
  branch: string | null;
  unit_name: string;
  topic: string | null;
  reason: string | null;
  why: string[];
  waiting_min: number;
}
export function hubEscalationAdminMail(c: Content, d: { items: HubEscalationItem[]; at: string; test?: boolean }): Mail {
  const L: Locale = 'ar';
  const M = c.staff_email.ar.hub_escalation_admin;
  const H = c.staff_email.ar.hub_handoff_unanswered;
  const B = H.branches as Record<string, string>;
  const W = M.why as Record<string, string>;
  const byConversation = new Map<string, HubEscalationItem>();
  for (const x of [...d.items].sort((a, b) => b.waiting_min - a.waiting_min)) if (!byConversation.has(x.conversation_id)) byConversation.set(x.conversation_id, x);
  const rows = [...byConversation.values()].map((x, i) => ({
    title: fill(M.item, { n: String(i + 1), branch_name: (x.branch && B[x.branch]) || x.unit_name || B.brand, duration: hubDuration(c, x.waiting_min) }),
    topic: fill(H.topic, { topic: x.topic || (x.reason && (H.reasons as Record<string, string>)[x.reason]) || H.topic_none }),
    url: hubAdmin(c, `/inbox?c=${encodeURIComponent(x.conversation_id)}`),
  }));
  const why = [...new Set(d.items.flatMap((x) => x.why))].map((k) => W[k]).filter(Boolean);
  const count = pluralForm(M.count, rows.length);
  const subject = `${d.test ? c.staff_email.ar.deploy_alert.test_prefix : ''}${fill(M.subject, { count, yyyymmdd: hubDay(d.at) })}`;
  const lead = fill(M.lead, { count });
  const after = [...(why.length ? [fill(M.why_line, { why: why.join('، ') })] : []), M.action];
  const list = rows
    .map((r) => `<div style="margin:0 0 14px; padding:0 0 14px; border-bottom:1px solid ${BRONZE};">
<p class="t-ink" style="margin:0; font-family:${FONT[L]}; font-size:16px; line-height:26px; font-weight:700; color:${INK};">${esc(r.title)}</p>
<p class="t-ink" style="margin:0; font-family:${FONT[L]}; font-size:15px; line-height:25px; color:${INK};">${esc(r.topic)}</p>
<p style="margin:0; font-family:${FONT[L]}; font-size:15px; line-height:25px;"><a href="${esc(r.url)}" target="_blank" class="t-bronze" style="color:#8A6239; text-decoration:underline;">${esc(M.open)}</a></p>
</div>`)
    .join('\n');
  const inbox = hubAdmin(c, '/inbox');
  const inner = section(L, `${headline(L, lead)}
${para(L, M.meaning)}
${list}
${after.map((l) => para(L, l)).join('\n')}
<div style="height:18px; line-height:18px; font-size:0;">&nbsp;</div>
${buttons(L, [button(L, inbox, M.button, 'bronze')])}`);
  const html = doc({ lang: 'ar', title: subject, preheader: lead, body: header(c, undefined, true) + card(inner) + footer(c, ['ar']), print: true });
  const text = [lead, M.meaning, '', ...rows.flatMap((r) => [r.title, r.topic, `${M.open}: ${r.url}`, '']), ...after, '', `${M.button}: ${inbox}`, '', legalText(c, 'ar')].join('\n');
  return { subject, html, text };
}

/** «رسالة ضيف لم تُسجَّل» (copy.md §7, Ahmed's request of 24 Dec 2026, the wordings approved by him the same day; «Meta Business Suite» on its own line): a guest message that no try could
 *  store — the system admin(s), one email at most every 15 minutes; the channel, the branch and the time, never a guest word */
export function hubIngestFailedMail(c: Content, d: { channel: string; branch: string | null; at: string; comment?: boolean; test?: boolean }): Mail {
  const M = c.staff_email.ar.hub_ingest_failed;
  const D = c.staff_email.ar.deploy_alert;
  const channel = String((M.channels as Record<string, string>)[d.channel] ?? d.channel);
  const branch = String((M.branches as Record<string, string>)[d.branch ?? ''] ?? '');
  const where = branch ? `${channel} — ${branch}` : channel;
  const place = branch ? `${channel} ${branch}` : channel;
  // «24 ديسمبر 2026», Western digits, Riyadh's day
  const [y, m, dd] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(d.at)).split('-').map(Number);
  const date = `${dd} ${c.datepicker.ar.months[m - 1]} ${y}`;
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(d.at));
  const subject = `${d.test ? D.test_prefix : ''}${fill(M.subject, { where, yyyymmdd: hubDay(d.at) })}`;
  const action = d.branch ? [M.action_phone] : [d.comment ? M.action_comment : M.action_social, M.social_tool];
  const lines = [fill(d.comment ? M.lead_comment : M.lead, { place, date, time }), ...action, M.more];
  return hubPlainMail(c, subject, lines, hubAdmin(c, '/assistant'), M.button);
}

/** «رصيد كلود انتهى — المساعد متوقف» (copy.md §7, Ahmed's brief of 14 Nov 2026): ONE email to the active admins */
export function hubApiCreditMail(c: Content, d: { at: string; test?: boolean }): Mail {
  const M = c.staff_email.ar.hub_api_credit;
  const D = c.staff_email.ar.deploy_alert;
  const subject = `${d.test ? D.test_prefix : ''}${fill(M.subject, { yyyymmdd: hubDay(d.at) })}`;
  return hubPlainMail(c, subject, M.lines as string[], hubAdmin(c, '/assistant'), M.button);
}

/** «المساعد موقوف — رصيد أنثروبيك» / «عاد الاتصال بأنثروبيك» (copy.md §7 — the credit hold, Ahmed's brief of 29 Nov 2026;
 *  the session's wording for his review): to the system admin(s), ONCE when the hold opens and ONCE when a probe succeeds */
export function hubCreditHoldMail(c: Content, d: { kind: 'held' | 'recovered'; at: string; test?: boolean }): Mail {
  const M = c.staff_email.ar.hub_credit_hold;
  const D = c.staff_email.ar.deploy_alert;
  const K = d.kind === 'held' ? M.held : M.recovered;
  const subject = `${d.test ? D.test_prefix : ''}${fill(K.subject, { yyyymmdd: hubDay(d.at) })}`;
  const link = d.kind === 'held' && M.held.billing_url ? { label: String(M.held.billing_label), url: String(M.held.billing_url) } : undefined;
  return hubPlainMail(c, subject, K.lines as string[], hubAdmin(c, '/assistant'), M.button, link);
}

/** «ميزانية المساعد» (copy.md §7, the session's wording): at the alert percentage and at the cap, once per budget and period */
export interface HubBudgetMail {
  budget: 'daily' | 'monthly';
  spent: number;
  limit: number;
  pct: number;
  cap: boolean;
  at: string;
  test?: boolean;
}
export function hubBudgetMail(c: Content, d: HubBudgetMail): Mail {
  const M = c.staff_email.ar.hub_budget;
  const D = c.staff_email.ar.deploy_alert;
  const usd = (n: number) => `${Math.round(n * 100) / 100} دولار`;
  const subject = `${d.test ? D.test_prefix : ''}${fill(M.subject, { budget_label: M.budget_labels[d.budget], yyyymmdd: hubDay(d.at) })}`;
  const line = fill(M.line, { spent: usd(d.spent), budget: usd(d.limit), pct: String(Math.round(d.pct)), period_label: M.period_labels[d.budget] });
  return hubPlainMail(c, subject, d.cap ? [line, M.cap_line] : [line], hubAdmin(c, '/assistant'), M.button);
}

// ══ Guest Hub H6 (14 Nov 2026): a sent reply flagged wrong, a question spike — to the active admins, no guest words ═══
/** «رد خاطئ أُرسل لضيف» (copy.md §7, the session's wording for Ahmed's review): once per flagged reply */
export interface HubFlaggedMail {
  conversation_id: string;
  unit_name: string;
  /** the topics' Arabic labels */
  topics: string[];
  at: string;
  test?: boolean;
}
export function hubFlaggedMail(c: Content, d: HubFlaggedMail): Mail {
  const M = c.staff_email.ar.hub_flagged;
  const D = c.staff_email.ar.deploy_alert;
  const subject = `${d.test ? D.test_prefix : ''}${fill(M.subject, { unit_name: d.unit_name, yyyymmdd: hubDay(d.at) })}`;
  const lines = [fill(M.lead, { unit_name: d.unit_name }), fill(M.topics, { topics: d.topics.length ? d.topics.join('، ') : M.no_topic }), M.licence];
  return hubPlainMail(c, subject, lines, hubAdmin(c, `/inbox?c=${encodeURIComponent(d.conversation_id)}`), M.button);
}

/** «ارتفاع في سؤال» (copy.md §7, the session's wording): a topic asked more than hub_spike_factor × its daily average */
export interface HubSpikeMail {
  topic: string;
  /** the unit the spike was counted in (Ahmed, 14 Nov 2026) */
  unit_name: string;
  count: number;
  avg: number;
  factor: number;
  at: string;
  test?: boolean;
}
export function hubSpikeCount(c: Content, n: number): string {
  const T = c.staff_email.ar.hub_spike.times;
  const m = n % 100;
  if (n === 1) return T.one;
  if (n === 2) return T.two;
  return fill(m >= 3 && m <= 10 ? T.few : T.many, { n: String(n) });
}
/** «تعذّر الوصول إلى نموذج المساعد» (copy.md §7, H6 pass 3 — the session's wording): three turns in 30 minutes in one unit
 *  could not reach the model; each went to the team with the no-source notice. Codes and counts only. */
export interface HubModelErrorMail { unit_name: string; count: number; kinds: string[]; at: string; test?: boolean }
export function hubModelErrorMail(c: Content, d: HubModelErrorMail): Mail {
  const M = c.staff_email.ar.hub_model_error;
  const D = c.staff_email.ar.deploy_alert;
  const subject = `${d.test ? D.test_prefix : ''}${fill(M.subject, { unit_name: d.unit_name, yyyymmdd: hubDay(d.at) })}`;
  const kinds = [...new Set(d.kinds.map((k) => M.kinds[k] ?? M.kinds.other))].join('، ');
  const line = fill(M.lead, { unit_name: d.unit_name, count: hubSpikeCount(c, d.count), kinds });
  return hubPlainMail(c, subject, [line, M.next], hubAdmin(c, '/assistant'), M.button);
}

/** «حد الرسائل الصوتية اليومي» (copy.md §7, H7 — the session's wording): a unit's transcribed voice minutes reached the daily cap
 *  (Settings hub_voice_daily_minutes); once per unit and Riyadh day. Codes and counts only. */
export interface HubVoiceCapMail { unit_name: string; minutes: number; at: string; test?: boolean }
export function hubVoiceCapMail(c: Content, d: HubVoiceCapMail): Mail {
  const M = c.staff_email.ar.hub_voice_cap;
  const D = c.staff_email.ar.deploy_alert;
  const subject = `${d.test ? D.test_prefix : ''}${fill(M.subject, { unit_name: d.unit_name, yyyymmdd: hubDay(d.at) })}`;
  const n = Math.max(0, Math.round(d.minutes));
  const minutes = n === 1 ? 'دقيقة واحدة' : n === 2 ? 'دقيقتان' : n % 100 >= 3 && n % 100 <= 10 ? `${n} دقائق` : `${n} دقيقة`;
  return hubPlainMail(c, subject, [fill(M.lead, { unit_name: d.unit_name, minutes }), M.next], hubAdmin(c, '/assistant'), M.button);
}

export function hubSpikeMail(c: Content, d: HubSpikeMail): Mail {
  const M = c.staff_email.ar.hub_spike;
  const D = c.staff_email.ar.deploy_alert;
  const subject = `${d.test ? D.test_prefix : ''}${fill(M.subject, { topic: d.topic, yyyymmdd: hubDay(d.at) })}`;
  const line = fill(M.lead, { topic: d.topic, unit_name: d.unit_name, count: hubSpikeCount(c, d.count), factor: String(d.factor) });
  return hubPlainMail(c, subject, [line, M.next], hubAdmin(c, '/radar'), M.button);
}
