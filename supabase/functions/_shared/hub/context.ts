/**
 * Guest Hub H10 (Ahmed, 18 Nov 2026 — DECISIONS.md «Guest Hub H10»): what the assistant knows before it replies, and what
 * code reads in the guest's own words.
 *   - sentLines: every message we sent the guest outside the chat's text — the booking templates RENDERED with the very
 *     variables they carried (booking-request/whatsapp.ts → waParams over the bodies read from YCloud), the departure check,
 *     the review request, the arrival reminder — so a reply never contradicts a cancellation the guest just received.
 *   - guestBookings: every booking of this phone with its current status and the recorded cancellation reason's phrase.
 *   - turnFlags: payment, invoice, a link alone, «لماذا أُلغي؟», a discount, a room price among other questions, a short
 *     departure answer («خروج», «خرجت», «طالع», «بمشي», «تمديد»), a question mark.
 *   - nearSame: two replies that say the same thing (the no-repetition rule).
 * Pure: no I/O. scripts/hub-h10-check.mjs proves each piece.
 */
import { waParams, type WaTemplate } from '../../booking-request/whatsapp.ts';
import templates from '../../booking-request/whatsapp-templates.json' with { type: 'json' };
import { normalize } from './dates.ts';
import type { GuestBooking, TurnFlags } from './machine.ts';
import type { Lang } from './copy.ts';
import { baseOf, pick } from './lang.ts';
import { lunchDinnerPrice } from './meals.ts';

// deno-lint-ignore no-explicit-any
type Json = any;

const BOOKING_LOGS: WaTemplate[] = ['booking_request_received', 'booking_confirmed', 'booking_cancelled'];
const OTHER_LINES: Record<string, { ar: string; en: string }> = {
  stay_checkout_check: { ar: 'رسالة المغادرة: هل ستغادر في موعدك أم ترغب في تمديد الإقامة؟', en: 'Departure message: are you leaving as planned or would you like to extend your stay?' },
  stay_review: { ar: 'رسالة طلب تقييم الإقامة على جوجل.', en: 'A request to review the stay on Google.' },
  arrival_reminder: { ar: 'رسالة تذكير بموعد الوصول غدًا.', en: 'A reminder of tomorrow’s arrival.' },
  eyab_welcome: { ar: 'رسالة الترحيب بعضوية إياب.', en: 'The Eyab membership welcome message.' },
  eyab_offer: { ar: 'رسالة عرض لأعضاء إياب.', en: 'An offer message for Eyab members.' },
  hub_reply_ready: { ar: 'رسالة: ردّنا جاهز، اضغط «متابعة المحادثة».', en: 'Message: our reply is ready, tap “Continue the chat”.' },
};

/** a template body as read from YCloud (any account holds the same text) */
function bodyOf(meta: string, L: Lang): string | null {
  // deno-lint-ignore no-explicit-any
  const acc = (templates as any).accounts ?? {};
  for (const a of Object.values(acc) as Json[]) {
    const b = a?.templates?.[`${meta}.${baseOf(L)}`]?.body;
    if (typeof b === 'string') return b;
  }
  return null;
}
const fillBody = (body: string, vars: string[]) => body.replace(/\{\{(\d+)\}\}/g, (_, n) => vars[Number(n) - 1] ?? '');

/** one line per message sent outside the chat's text, oldest first: «[الوقت] النص» */
export function sentLines(rows: Json[] | null | undefined, content: Json, L: Lang): string[] {
  const out: string[] = [];
  for (const r of rows ?? []) {
    if (!r || r.status === 'failed') continue;
    const when = String(r.at ?? '').slice(0, 16).replace('T', ' ');
    const lang: Lang = r.language === 'en' ? 'en' : 'ar';
    let text = '';
    if (BOOKING_LOGS.includes(r.template)) {
      const meta = String(r.meta_template ?? (r.template === 'booking_confirmed' ? 'booking_confirmed_v2' : r.template === 'booking_cancelled' ? 'booking_cancelled_v2' : r.template));
      try {
        const vars = waParams(content, r.template, {
          ref: String(r.ref ?? ''), locale: lang, branch: String(r.branch ?? ''), room: String(r.room ?? ''),
          roomName: { ar: r.room_name_ar ?? null, en: r.room_name_en ?? null }, check_in: String(r.check_in ?? ''), check_out: String(r.check_out ?? ''),
          name: String(r.first_name ?? ''), phone: '', quote: r.total != null ? ({ total: Number(r.total) } as Json) : null, cancelReason: r.reason_code ?? null,
        }, meta);
        const body = bodyOf(meta, lang);
        text = body ? fillBody(body, vars) : '';
      } catch {
        text = '';
      }
      if (!text) text = `${r.template} ${r.ref ?? ''}`.trim();
    } else {
      const l = OTHER_LINES[String(r.template)];
      if (!l) continue;
      text = l[baseOf(L)];
    }
    out.push(`[${when}] ${text.replace(/\s*\n\s*/g, ' ')}`);
  }
  return out.slice(-8);
}

/** the guest phrase of a cancellation reason (policies.json → cancellation_reasons; the fallback for none) */
export function reasonPhrase(content: Json, code: string | null | undefined, L: Lang): string {
  const c = content?.cancel_reasons;
  const r = (code && c?.reasons?.[code]) || c?.reasons?.[c?.fallback ?? 'other'];
  return pick(L, r?.guest_ar, r?.guest_en);
}

/** every booking of this phone as the reply reads it (no phone, no name) */
export function guestBookings(rows: GuestBooking[] | null | undefined, content: Json, L: Lang): Record<string, unknown>[] {
  return (rows ?? []).slice(0, 6).map((b) => ({
    ref: b.ref, status: b.status === 'request' ? 'requested' : b.status, branch: b.branch, check_in: b.check_in, check_out: b.check_out,
    ...(b.status === 'cancelled' ? { cancel_reason: reasonPhrase(content, b.cancel_reason_code ?? null, L) } : {}),
  }));
}

/** a confirmed booking that has not ended */
export const confirmedUpcoming = (rows: GuestBooking[] | null | undefined, today: string): boolean =>
  (rows ?? []).some((b) => b.status === 'confirmed' && String(b.check_out) >= today);
/** the latest booking cancelled in the last 7 days whose stay has not started */
export function recentCancel(rows: GuestBooking[] | null | undefined, today: string, now = Date.now()): GuestBooking | null {
  const c = (rows ?? []).filter((b) => b.status === 'cancelled' && String(b.check_in) >= today && (!b.cancelled_at || now - Date.parse(b.cancelled_at) <= 7 * 86_400_000));
  c.sort((a, b) => String(b.cancelled_at ?? '').localeCompare(String(a.cancelled_at ?? '')));
  return c[0] ?? null;
}

const URL_RE = /https?:\/\/\S+|www\.\S+/gi;
const HAS_URL = /https?:\/\/\S+|www\.\S+/i;
const W = (s: string) => new RegExp(`(?:^|\\s)(?:و|ف|ب|ل)?(?:ال)?(?:${s})(?=\\s|$)`, 'u');
const PAY_AR = W('تحويل|حواله|احول|حول لك|احولك|حولت|نحول|ايبان|رقم الحساب|حساب بنكي|الحساب البنكي|بنك|البنك|الراجحي|الاهلي|عربون|دفعه|دفعه مقدمه|الدفع|ادفع|دفعت|ندفع|يدفع|سداد|اسدد|سددت|استرجاع|استرداد|ارجاع المبلغ|ترجيع المبلغ|فلوسي|مدي|فيزا|كاش|نقدا|ماستر كارد|ابل باي|اونلاين|مقدما|مبلغ الايجار');
const PAY_EN = /\b(?:pay|paid|paying|payment|payments|prepay|prepayment|transfer|transferred|bank|iban|refund|refunds|deposit|cash|card|credit|debit|visa|mada|mastercard|apple pay|online payment)\b/i;
const INVOICE = /فاتوره|فواتير|ايصال|invoice|receipt/i;
const WHY = W('لماذا|ليش|ليه|لما|سبب|وش السبب|ايش السبب|وش صار|ايش صار');
const CANCELLED = /الغا|الغي|انلغ|ملغ|الغيت|ينلغي|cancel/;
// whole words (the lab's c111: «يخصمون على شي» — deducting on a cancellation — is no discount question)
const DISCOUNT_AR = W('خصم|خصومات|تخفيض|تخفيظ|تخفيضات|ارخص|عرض خاص');
const DISCOUNT_EN = /\b(?:discounts?|cheaper|lower price|best price|deals?)\b/i;
const PRICE_WORD = /سعر|اسعار|بكم|تكلف|كم الغرفه|كم الليله|كم الجناح|كم الشقه|price|cost|how much|rate/i;
const ROOM_WORD = W('غرفه|غرف|الغرفه|ليله|الليله|جناح|شقه|وحده|room|rooms|night|suite|apartment');
const LEAVE = /^(?:خروج|الخروج|خرجت|خرجنا|طالع|طالعين|بطلع|بنطلع|راح اطلع|مغادره|مغادر|بغادر|اغادر|سنغادر|بمشي|بنمشي|ماشي|ماشين|مشينا|leaving|check ?out|checking out|checkout)(?:\s+(?:ان شاء الله|انشاءالله|اليوم|الحين|بس|فقط|شكرا|today|now|thanks|thank you))*$/i;
const EXTEND = /^(?:تمديد|التمديد|بمدد|ابي امدد|ابغى امدد|نمدد|امدد|ابي تمديد|extend|extension|extending)(?:\s+\S+){0,3}$/i;
const QWORD = /^(?:هل|كم|متي|وين|فين|ليش|كيف|ايش|وش|شو|اي|ماذا|لماذا|متى|what|when|where|how|is|are|do|does|can|could|why|which)\b/i;
// H11 (Ahmed, 24 Nov 2026 — bd27baf4 19 Nov 10:50): a change to a booking the guest ALREADY has («عندي حجز … أبي أقدّمه»)
// is the team's (the change_cancel notice) — never room cards
const HAVE_BOOKING = /(?:عندي|عندنا|لدي|لدينا|معي)\s*(?:حجز|حجوزات)|حجزي|حجزنا|حاجز|حاجزين|حجزت\s*(?:عندكم|لديكم|معكم)|\b(?:i|we)(?: already)? (?:have|had|made|got) (?:a |an |my |our )?(?:booking|reservation)|\b(?:my|our) (?:booking|reservation)\b|\b(?:booking|reservation) above\b|\babove (?:booking|reservation)\b/i;
const CHANGE_WORDS = /اقدم|نقدم|تقديم|ااخر|اءخر|ناخر|اخره|اخرها|تاخير|ااجل|اجله|ناجل|تاجيل|اغير|نغير|تغيير|اعدل|نعدل|تعديل|ابدل|نبدل|تبديل|\b(?:change|move|postpone|reschedule|modify|amend|bring forward|shift)\b/i;
// H11: photos or a video asked for (9 conversations) — never a hand-off for that alone
const PHOTO_WORDS = /(?:ارسل|ارسلي|ارسلو|ارسلوا|ابي|ابغي|ابغا|ممكن|عندكم|فيه|وريني|ورني|اشوف|نشوف|شوف|اريد|اود|بدي|عايز|محتاج|ابغى)\s+(?:لي\s+)?(?:\S+\s+)?(?:صور|صوره|فيديو|فديو|مقطع)|(?:صور|صوره|فيديو|مقطع)\s+(?:لل|ال|ل)?(?:غرف|غرفه|جناح|اجنحه|شقه|شقق|باق|الباق|استديو|مكان|فندق|فرع|مطعم|قاعه|الغرف|الغرفه|الجناح|الشقه|الاستديو)|(?:الصور|الفيديو)\s+(?:غير|مو|ما|مب|مش)\s*(?:كافي|كافيه|واضح|واضحه)|\b(?:photos?|pictures?|pics|videos?)\s+of\b|\b(?:send|share|see|show)\b.{0,20}\b(?:photos?|pictures?|pics|videos?)\b|\bany (?:photos?|pictures?|videos?)\b|\b(?:send|share|show)\b.{0,20}\b(?:view|look)\b/i;
// H11 (4307a28e): a guest who wants only a room («أبغى غرفة بس») is never offered the packages
// H11 (Ahmed, 24 Nov 2026): a room-phone extension asked. Known (24 Nov 2026, later the same day): reception 0 at BOTH
// branches, the restaurant 333 at Airport Road and 222 at Shafa Road (cards); any other department's extension is unknown
const ROOM_PHONE = /(?:^|\s)(?:و|ف|ب|ل)?(?:ال)?(?:تحويله|تحويلات)(?=\s|$)|(?:هاتف|تلفون|تليفون|جوال)\s*(?:ال)?غرفه|\b(?:extension|room phone|phone in the room)\b/i;
// H11c (Ahmed, 24 Nov 2026): an extension asked for a department whose number no card gives (room service, housekeeping,
// maintenance, laundry, security, the management…) → the team, never an invented one (normalised text: ة→ه, أ→ا)
const OTHER_DEPT = /(?:^|\s)(?:و|ف|ب|ل|لل)?(?:ال)?(?:خدمه\s*(?:ال)?غرف|روم\s*سي?رفس|تنظيف|نظافه|هاوس\s*كيبي?نج|صيانه|مغسله|غسيل|لاندري|امن|حراسه|اداره|مدير|كونسيرج)(?=\s|$)|\b(?:room service|housekeeping|cleaning|maintenance|laundry|security|manager|management|concierge)\b/i;
// 6 Dec 2026 (Ahmed — the conversation review: staff quoted 650 / 665, the calendar 715, the guest got nothing): the guest
// objects to a price or refers to a price the team sent earlier — the team takes it, the assistant never negotiates
const OBJECT_AR = /قالو(?:ا)? ?(?:لي|لنا)|الموظف(?:ه)? قال|قال(?:ت)? لي الموظف|قلتو(?:ا)?|قلتم|ارسلتو(?:ا)?|ارسلتم|ارسلو(?:ا)? لي|عطوني|اعطوني سعر|السعر كان|كان السعر|كان ب|السعر (?:تغير|زاد|ارتفع|مختلف|الاول|السابق|القديم)|(?:تغير|زاد|ارتفع) السعر|ليش (?:السعر|غالي|زاد|تغير|اختلف)|ليه (?:السعر|غالي|زاد|تغير|اختلف)|(?:مو|مب|مش|غير|ماهو) نفس السعر|سعر (?:ثاني|مختلف|غير)|غالي|اغلي|مبالغ|خصم مثل|نفس اللي (?:قلتو|ارسلتو|قالو)/;
const OBJECT_EN = /\b(?:you (?:said|told|quoted|sent)|(?:was|were) quoted|quoted me|told me (?:it was|the price)|earlier price|previous price|different price|price (?:changed|went up|increased)|more expensive|too expensive|why (?:is )?(?:the )?price|the price was|not the same price|same price as)\b/i;
const ROOM_ONLY = /(?:غرفه|غرفة|الغرفه|الغرفة|room)\s*(?:بس|فقط|only|just)|(?:just|only) (?:a )?room/i;

// the review of 7 Dec 2026 (Ahmed — bc369395): «عندي حجز» / "I already have a reservation" — a booking the guest says they
// have: looked up by the WhatsApp number (machine.ts), never a new stay's questions
const HAS_BOOKING = HAVE_BOOKING;
// the review of 7 Dec 2026 (7c4e40fd — another business's auto-reply answered ~130 times): an automated reply, not a guest
const AUTO_AR = /رد\s*(?:تلقائي|اوتوماتيكي)|هذا\s*رد\s*الي|رساله\s*تلقائيه|هذه\s*رساله\s*اليه|(?:شكرا|نشكرك)\s*(?:لك\s*)?(?:علي\s*)?(?:ل)?(?:تواصلك|تواصلكم|اتصالك|مراسلتك)\s*(?:مع|ب)\s*(?!ارمادا)\S+|خارج\s*(?:اوقات|ساعات)\s*(?:العمل|الدوام)\s*(?:الرسمي|الرسميه)?\s*(?:وسيتم|وسنقوم|سيتم|سنقوم)/;
const AUTO_EN = /\b(?:auto(?:matic|mated)?[- ]?(?:reply|response|message)|out of (?:the )?office|this is an automated|do not reply to this|our (?:working|business|office) hours are)\b|\bthank(?:s| you) for (?:contacting|reaching out to|messaging|choosing) (?!armada)[a-z]/i;
/** an automated reply of another business (the text alone) */
export function autoReplyText(texts: string[]): boolean {
  return texts.some((x) => AUTO_AR.test(normalize(x)) || AUTO_EN.test(x));
}
/** the same inbound text again and again (3 or more near-same guest messages in the recent history and this turn) */
export function repeatedInbound(history: { author?: string; body?: string | null }[], texts: string[]): boolean {
  const guest = [...history.filter((h) => h.author === 'guest').map((h) => String(h.body ?? '')), ...texts].filter((x) => x.trim().length >= 12);
  const last = guest[guest.length - 1];
  // a guest who repeats an unanswered question is no bot: our replies came between the copies
  if (!last || history.filter((h) => h.author === 'us').length < 2) return false;
  return guest.filter((x) => nearSame(x, last)).length >= 3;
}
// the review of 7 Dec 2026 (9ae47a4c, ~26 conversations): the click-to-WhatsApp ads' prefilled message
const ADS_AR = /^(?:السلام عليكم\s*)?(?:مرحبا\s*)?(?:ابغي|ابغا|ابي|اريد|ودي|حاب|بدي)\s+(?:اعرف|معرفه)\s+(?:ال)?(?:اسعار|سعر)(?:\s+و\s*(?:ال)?(?:توفر|توافر))?(?:\s+(?:في|عند|لدي)\s+ارمادا(?:\s+ريزيدنس)?(?:\s+(?:-\s*|–\s*)?(?:فرع\s+)?(?:طريق\s+)?(?:المطار|الشفا))?)?$/;
const ADS_EN = /^(?:(?:hi|hello)[,!.]?)?\s*i(?:'d| would)? like to know (?:the |your )?(?:prices?|rates?)(?: and (?:the )?availability)?(?: (?:at|of) armada(?: residence)?(?:\s*[-–]?\s*(?:the )?(?:airport|shafa) road(?: branch)?)?)?\s*[.!?]*$/i;
// Ahmed, 7 Dec 2026: sales / partners only when the guest says they are a company, a travel agency or an Umrah office, or
// asks for contract / B2B rates (5 rooms or more is the rooms count's) — never the headcount, a nationality or a country code
const B2B_AR = /(?:^|\s)(?:شركه|شركتنا|الشركه|مؤسسه|مؤسستنا|مكتب\s*(?:سياحي|سياحه|سفر|عمره|حج|الحج والعمره|حملات)|مكتبنا|وكاله\s*(?:سفر|سياحه)|وكالتنا|حملات?\s*(?:عمره|حج)|اسعار\s*(?:ال)?(?:شركات|عقود|عقد|جمله|خاصه للشركات)|عقد\s*(?:سنوي|اسعار|تعاون|مع)|اتفاقيه\s*(?:اسعار|تعاون)|تعاقد|b2b)(?=\s|$)/;
const B2B_EN = /\b(?:our company|a company|corporate (?:rate|rates|account)|travel agen(?:cy|t)|tour operator|umrah (?:office|company|agency|operator)|contract(?:ed)? rates?|b2b|wholesale rates?|agency rates?)\b/i;
export function b2bWords(texts: string[]): boolean {
  return texts.some((x) => B2B_AR.test(normalize(x)) || B2B_EN.test(x));
}
// 24 Dec 2026 (Ahmed — the first Instagram test: the partnership request answered in English, read as a room booking in Egyptian
// Arabic): a wish to become partners, in either language — the same answer from the groups' sources (engine.ts). «شريك» alone
// and "my partner" (a spouse) are no partnership
const PARTNER_AR = /(?:^|\s)(?:و|ف|ب|ل|لل)?(?:ال)?(?:شراكه|شراكات|شراكتنا|شراكتكم)(?=\s|$)|(?:نكون|نصير|نبقي|تكونو[ا]?|تكونون|اكون|نبغي نكون|نصبح)\s+شركاء|شركاء\s+(?:لكم|معكم|معاكم|لارمادا|مع ارمادا)|شريك\s+(?:لكم|معكم|معاكم|تجاري|اعمال|استراتيجي)/;
const PARTNER_EN = /\bpartnerships?\b|\b(?:become|be|becoming|being) (?:your |a |an |official |business )*partners?\b|\bpartner(?:ing)? (?:up )?with (?:you|armada|your (?:hotel|company|property))\b|\b(?:business|commercial|strategic) partners?\b/i;
// 1 Jan 2027 (Ahmed — 555ca702: an offer to finance the business went to the team as a payment question): somebody who offers an
// investment, a financing or a commercial deal wants the partners' answer. A guest's own way to pay («هل عندكم تقسيط؟») is not one
const PROPOSAL_AR = /(?:^|\s)(?:و|ف|ب|ل|لل)?(?:ال)?(?:استثمار|استثمارات|استثماري|استثماريه|مستثمر|مستثمرين|مستثمرون|تمويلي|تمويليه)(?=\s|$)|(?:عرض|عروض|فرصه|فرص|شركه|شركات|خدمات|حلول|جهه|برنامج|برامج)\s+(?:ال)?تمويل|تمويل\s+(?:ال)?(?:مشروع|مشاريع|شركات|شركتكم|منشات|اعمال|توسع|تجاري)|(?:عرض|مقترح|اقتراح)\s+(?:عمل\s+)?(?:تجاري|شراكه|تعاون)|تعاون\s+(?:تجاري|استراتيجي)/;
const PROPOSAL_EN = /\b(?:invest(?:ment|ments|or|ors|ing)?|financing|funding)\b(?=.{0,60}\b(?:offer|proposal|opportunit|project|business|compan|hotel|property|partner|you))|\b(?:business|commercial|investment|financing|funding|partnership) (?:proposal|offer|opportunit(?:y|ies)|deal)\b|\b(?:we|i) (?:offer|provide|represent)\b.{0,60}\b(?:financing|funding|invest\w*|loans?)\b/i;
export const proposalWords = (texts: string[]): boolean => texts.some((x) => PROPOSAL_AR.test(normalize(x)) || PROPOSAL_EN.test(x));
export function partnerWords(texts: string[]): boolean {
  return proposalWords(texts) || texts.some((x) => PARTNER_AR.test(normalize(x)) || PARTNER_EN.test(x));
}
// the guest names a group («مجموعة»، «قروب»، «وفد»، "a group of 60") — or says they are a family, which is never a group by its
// size (Ahmed, 7 Dec 2026)
const GROUP_AR = /(?:^|\s)(?:و|ف|ب|ل|لل)?(?:ال)?(?:مجموعه|مجموعات|مجموعتنا|قروب|قروبات|كروب|جروب|جروبات|وفد|وفود|معتمرين|حجاج)(?=\s|$)/;
const GROUP_EN = /\b(?:groups?|delegations?)\b/i;
const FAMILY_AR = /(?:^|\s)(?:و|ف|ب|ل|لل)?(?:ال)?(?:عائله|عايله|عيله|عائلتي|عيلتي|عائلتنا|عوائل|اهلي|اهلنا|اهل|قرايب|قرايبي|اقارب|اقاربي)(?=\s|$)/;
const FAMILY_EN = /\b(?:family|families|relatives)\b/i;
export const groupWords = (texts: string[]): boolean => texts.some((x) => GROUP_AR.test(normalize(x)) || GROUP_EN.test(x));
export const familyWords = (texts: string[]): boolean => texts.some((x) => FAMILY_AR.test(normalize(x)) || FAMILY_EN.test(x));
/** 24 Dec 2026 (S14): a room's feature named without its type («غرفة بجاكوزي»، "a room with a balcony") — the part of the type
 *  keys that carries it; the machine shows those types only */
export function roomFeature(texts: string[]): 'jacuzzi' | 'balcony' | null {
  const t = normalize(texts.join(' '));
  if (/(?:بدون|بلا|من غير|ما ابغي|ما ابي|لا اريد|without|no|not)\s+(?:a\s+|ال)?(?:جاكوزي|جكوزي|بلكون|شرفه|jacuzzi|balcony)/i.test(t)) return null;
  return /جاكوزي|جكوزي|جاكوزى|jacuzzi|hot tub/i.test(t) ? 'jacuzzi' : /بلكون|بلكونه|شرفه|balcony/i.test(t) ? 'balcony' : null;
}
export function adsPrefill(texts: string[]): boolean {
  return texts.length === 1 && (ADS_AR.test(normalize(texts[0])) || ADS_EN.test(texts[0].trim()));
}
/** the review of 7 Dec 2026 (f9adb857 — «Assalamualikum» answered in Arabic): the language of the guest's latest words, by
 *  their script — Arabic letters → ar, Latin letters only → en; neither (an emoji, a number) → null */
export function scriptLang(texts: string[]): 'ar' | 'en' | null {
  // a link, an e-mail address or a booking reference is no wording (H10's link-only message)
  const words = texts.map((x) => x.replace(/https?:\/\/\S+|www\.\S+|\S+@\S+|\bAR-\d{8}-[A-Z0-9]+\b/gi, ' '));
  const last = [...words].reverse().find((x) => /\p{L}/u.test(x));
  if (!last) return null;
  if (/[؀-ۿ]/.test(last)) return 'ar';
  // a short Latin word («ok», «hi») keeps the conversation's language; a Latin message of four letters or more is English
  return (last.match(/[A-Za-z]/g) ?? []).length >= 4 ? 'en' : null;
}

/** 26 Dec 2026 (Ahmed's item 9): «عندكم فرع في الرياض؟» — a branch asked about in another city (never a distance): the answer is where
 *  the properties are, whichever number or channel it reached, with no «في أي فرع تقصد؟» */
const OTHER_CITY = /الرياض|جد[ةه](?![\u0621-\u064A])|مك[ةه](?![\u0621-\u064A])|المدينة المنورة|الدمام|[أا]بها|تبوك|حائل|جا?زان|نجران|ينبع|القصيم|\b(?:riyadh|riyad|jeddah|makkah|mecca|mekah|mekkah|madinah|medina|dammam|khobar|abha|tabuk|hail|jazan|najran|yanbu|qassim)\b/i;
const BRANCH_WORD = /فرع|فروع|\b(?:branch(?:es)?|locations?|propert(?:y|ies)|hotels? in|cawangan|cabang)\b/i;
const DISTANCE_WORD = /يبعد|تبعد|بعيد|مساف|كيلو|\b(?:far|distance|km|minutes|jauh|jarak)\b/i;
export const branchElsewhere = (texts: string[]): boolean => texts.some((x) => OTHER_CITY.test(x) && BRANCH_WORD.test(x) && !DISTANCE_WORD.test(x));

/** Ahmed, 7 Dec 2026 (copy.md §4.12 booking_found_many): the guest's reply after we listed their upcoming bookings — a ref
 *  (whole, or its last part), a branch named, or dates (the understanding's, already resolved in code) — matched to ONE of
 *  those bookings; anything that does not single one out → null (the conversation goes to reception) */
export function pickBooking(texts: string[], bookings: Record<string, unknown>[], u: { check_in?: string | null; check_out?: string | null; branch?: string | null } | null, today: string): string | null {
  const own = bookings.filter((b) => (b.status === 'confirmed' || b.status === 'request') && (!today || String(b.check_out ?? '') >= today));
  if (!own.length) return null;
  const raw = texts.join(' ');
  const flat = raw.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660)).toUpperCase().replace(/\s+/g, '');
  const byRef = own.filter((b) => {
    const ref = String(b.ref ?? '').toUpperCase();
    const tail = ref.split('-').pop() ?? '';
    return (ref && flat.includes(ref)) || (tail.length >= 3 && new RegExp(`(^|[^A-Z0-9])${tail}($|[^A-Z0-9])`).test(raw.toUpperCase()));
  });
  if (byRef.length === 1) return String(byRef[0].ref);
  if (byRef.length > 1) return null;
  const t = normalize(raw);
  const branch = /المطار/.test(t) || /airport/i.test(raw) ? 'airport-road' : /الشفا/.test(t) || /shafa/i.test(raw) ? 'shafa-road' : (u?.branch ?? null);
  let left = own;
  let named = false;
  if (branch === 'airport-road' || branch === 'shafa-road') {
    left = left.filter((b) => b.branch === branch);
    named = true;
  }
  const ci = u?.check_in ?? null;
  if (ci) {
    left = left.filter((b) => String(b.check_in) === ci || (String(b.check_in) <= ci && ci < String(b.check_out)));
    named = true;
  }
  return named && left.length === 1 ? String(left[0].ref) : null;
}

// 26 Dec 2026 (Ahmed — 598d0dd8): the guest says nobody answered them, or that they are still waiting for the reply — in any of the
// guests' languages; waiting for a thing («still waiting for the towels») is a complaint about the stay, not this
const WAITING_AR = /(?:ما|لم)\s*(?:يتم|تم)\s*(?:ال)?رد(?=\s|$)|(?:ما|لم|محد|ليش ما|ليه ما|لحد الان ما|للحين ما)\s*(?:حد\s*)?(?:رديتو?ا?|رديتم|رد علي|تردون|ترد|تردو ا?|تردوا|ردو ا?|ردوا|رد|جاوبتو?ا?|جاوب|جاني رد|وصلني رد|وصلنا رد)(?=\s|$)|(?:انتظر|ننتظر|منتظر|منتظرين|مستني|مستنيه|استني|بانتظار)\s*(?:ال)?(?:رد|ردكم|ردك|الرد|جوابكم|جواب|الجواب|اجابه|اجابتكم|من زمان|من ساعه|من بدري|لسه|لحد الان|للحين)|(?:لسه|لسا|ما زلت|مازلت|لا زلت|لازلت|الي الان|للحين|لين الحين)\s*(?:و?انا\s*)?(?:انتظر|منتظر|ننتظر|مستني|منتظره|بانتظار)|^(?:وينكم|وين الرد|فين الرد|اين الرد|وين ردكم|فينكم|ماحد يرد|محد يرد|مافي رد|ما في رد|لا يوجد رد)(?=\s|$)/u;
const WAITING_EN = /\b(?:you|nobody|no ?one|anyone)\s+(?:did ?n[o']?t|have ?n[o']?t|has ?n[o']?t|never|not|do ?n[o']?t|does ?n[o']?t)\s+(?:\w+\s+)?(?:repl(?:y|ied)|respond(?:ed)?|answer(?:ed)?|get back|got back)|\bno (?:reply|response|answer)\b|\b(?:nobody|no ?one) (?:is )?(?:repl(?:ied|ying)|respond(?:ed|ing)|answer(?:ed|ing))|\b(?:still|been) waiting\b(?!\s+(?:for|on)\s+(?!you\b|your\b|a\s+(?:reply|response)|an\s+answer|the\s+(?:reply|response|answer)|reply|response|an?\s+update))|\bwaiting for (?:your|a|the) (?:reply|response|answer)/i;
const WAITING_MSID = /\b(?:belum|tak|tidak|tiada|tidak ada)\s+(?:di)?(?:balas|jawab|respon|balasan|jawaban|jawapan|respons)|\bmasih\s+(?:menunggu|tunggu|nunggu)\b/i;
export const waitingWords = (texts: string[]): boolean => texts.some((x) => {
  const raw = x.replace(/[’‘]/g, "'");
  return WAITING_AR.test(normalize(x)) || WAITING_EN.test(raw) || WAITING_MSID.test(raw);
});

// 26 Dec 2026 (Ahmed — item 10): a couple — newlyweds, a honeymoon, an anniversary, husband and wife
const COUPLE_AR = /(?:^|\s)(?:و|ف|ب|ل|لل)?(?:ال)?(?:عروسين|عرسان|عريس|عروس|عروسه|معرس|زوجين|شهر\s*(?:ال)?عسل|ذكري\s*(?:ال)?زواج(?:نا|ي)?|عيد\s*(?:ال)?زواج(?:نا|ي)?|متزوجين\s*جدد|زوجتي|زوجي|مدامتي|المدام)(?=\s|$)/u;
const COUPLE_EN = /\b(?:honeymoon(?:ers)?|newly ?weds?|just married|newly married|(?:wedding |marriage |our |my )?anniversary|a couple|married couple|couples|my wife|my husband|bride|groom)\b/i;
const COUPLE_MSID = /\b(?:bulan madu|pengantin(?: baru)?|pasangan|suami isteri|suami istri|isteri saya|istri saya|suami saya|ulang tahun (?:perkahwinan|pernikahan|perkawinan))\b/i;
export const coupleWords = (texts: string[]): boolean => texts.some((x) => COUPLE_AR.test(normalize(x)) || (COUPLE_EN.test(x) && !/\ba couple of\b/i.test(x)) || COUPLE_MSID.test(x));

// 26 Dec 2026 (Ahmed — 758d9893): the guest writes to a staff member by name. The names are the branch's («الفريق والتقارير») and
// the ones the team signed with in this conversation; an Arabic and a Latin spelling of one name are the same name
const NAME_PAIRS: Record<string, string> = {
  احمد: 'ahmed', ahmad: 'ahmed', ahmet: 'ahmed', محمد: 'mohamed', mohammed: 'mohamed', mohammad: 'mohamed', muhammad: 'mohamed', muhammed: 'mohamed', mohamad: 'mohamed', محمود: 'mahmoud', mahmood: 'mahmoud', mahmud: 'mahmoud',
  علي: 'ali', aly: 'ali', عمر: 'omar', umar: 'omar', عمرو: 'amr', خالد: 'khaled', khalid: 'khaled', عبدالله: 'abdullah', abdallah: 'abdullah', عبدالرحمن: 'abdulrahman', abdelrahman: 'abdulrahman', abdurrahman: 'abdulrahman',
  يوسف: 'yousef', yusuf: 'yousef', youssef: 'yousef', yousuf: 'yousef', ابراهيم: 'ibrahim', ebrahim: 'ibrahim', حسن: 'hassan', hasan: 'hassan', حسين: 'hussein', hussain: 'hussein', husain: 'hussein', مصطفي: 'mustafa', mostafa: 'mustafa',
  سعيد: 'saeed', saied: 'saeed', سعد: 'saad', سالم: 'salem', salim: 'salem', فهد: 'fahad', fahd: 'fahad', فيصل: 'faisal', faysal: 'faisal', سلطان: 'sultan', ناصر: 'nasser', naser: 'nasser', طارق: 'tarek', tariq: 'tarek', tarik: 'tarek',
  كريم: 'karim', kareem: 'karim', هاني: 'hany', hani: 'hany', سامي: 'sami', samy: 'sami', رامي: 'rami', ramy: 'rami', وليد: 'waleed', walid: 'waleed', ياسر: 'yasser', yasir: 'yasser', اسلام: 'islam', حازم: 'hazem', ماجد: 'majed', majid: 'majed',
  فاطمه: 'fatima', fatimah: 'fatima', ساره: 'sara', sarah: 'sara', نوره: 'noura', nora: 'noura', nura: 'noura', مريم: 'maryam', mariam: 'maryam', ريم: 'reem', rim: 'reem', عبدالعزيز: 'abdulaziz', بندر: 'bandar', تركي: 'turki', مشعل: 'mishal',
};
const nameKey = (w: string): string => NAME_PAIRS[w] ?? w;
const nameWords = (s: string): string[] => normalize(s).replace(/عبد\s+(?=ال)/g, 'عبد').replace(/[^\p{L}\s]/gu, ' ').split(/\s+/).filter((w) => w.length >= 3);
/** the staff names of a conversation: the first names the claim gives, and the name a staff message signs with («معك أحمد») */
export function staffNames(names: unknown, teamTexts: unknown): string[] {
  const out = (Array.isArray(names) ? names : []).map((x) => nameWords(String(x ?? ''))[0]).filter(Boolean);
  for (const x of Array.isArray(teamTexts) ? teamTexts : []) {
    const m = /(?:معك|معاك|معاكم|معكم|انا|اخوك|اخوكم)\s+(?:اخوك\s+)?(\p{L}{3,})|(?:this is|i am|i'm|my name is)\s+(\p{L}{3,})/iu.exec(normalize(String(x ?? '')));
    const w = m?.[1] ?? m?.[2];
    if (w && NAME_PAIRS[w] !== undefined || w && Object.values(NAME_PAIRS).includes(w)) out.push(w as string);
  }
  return [...new Set(out.map(nameKey))];
}
export function staffNamed(texts: string[], names: string[]): boolean {
  if (!names.length) return false;
  return texts.some((x) => {
    const t = normalize(x);
    // the guest's own name («اسمي أحمد», "under the name Ahmed") is no call to a colleague
    if (/(?:اسمي|باسم|الاسم|بأسم|اسم الحجز)|\b(?:my name|name is|under the name|booked (?:by|under))\b/i.test(t)) return false;
    return nameWords(t).some((w) => names.includes(nameKey(w.replace(/^يا/, ''))) || names.includes(nameKey(w)));
  });
}

// ── 29 Dec 2026 (Ahmed — the review of 26–29 Dec: the model read the guest correctly and the code after it went wrong) ──
/** a service with its own price source («كم سعر الفطور؟») — never the room's price */
const SERVICE_PRICE = /فطور|افطار|فطار|غداء|الغدا|عشاء|العشا|وجب|بوفيه|قهوه|مشروب|منيو|قاعه|باقه|باقات|الباق|تنسيق|سرير اضافي|موقف|مواقف|غسيل|مغسله|كوي|توصيل|تمديد|\b(?:breakfast|lunch|dinner|meals?|buffet|menu|coffee|hall|packages?|extra bed|parking|laundry|ironing|delivery|transfer)\b/i;
const HOW_MUCH = /(?:^|\s)و?(?:بكم|بكام|بقديش|قديش|قداش|كمو)(?=\s|$)|(?:^|\s)و?كم\s+(?:هو\s+|هي\s+|يكون\s+|تكون\s+|بيكون\s+)?(?:ال)?(?:سعر\S*|اسعار\S*|مبلغ|تكلف\S*|يكلف\S*|بيكلف|اجمالي|مجموع|حساب|يطلع|تطلع|بيطلع|يجي|تجي|بيجي)(?=\s|$)|(?:^|\s)(?:ال)?(?:سعر|اسعار)\S*\s+(?:كم|بكم)(?=\s|$)|(?:^|\s)(?:وش|ايش|شنو|شو|ما|ماهو|ماهي|ما هو|ما هي|ايه)\s+(?:هو\s+|هي\s+)?(?:ال)?(?:سعر|اسعار)|(?:عطني|عطنا|اعطني|اعطيني|عطيني|ارسل|ارسلي|زودني|تزويدي|تزويدنا|اعرف|معرفه|نعرف|ابي|ابغي|اريد|ودي|محتاج|ممكن)\s+(?:لي\s+|لنا\s+)?(?:ب|ال|بال)?(?:سعر|اسعار)\S*|\b(?:how much|what(?:'?s| is| are| would be) the (?:price|rate|cost|total)s?|price please)\b/i;
/** the price asked in so many words, no service named: «كم السعر؟», «كم سعرو», "how much is it?" */
export const barePrice = (texts: string[]): boolean => texts.some((x) => HOW_MUCH.test(normalize(x))) && !texts.some((x) => SERVICE_PRICE.test(normalize(x)));
// «يا الغالي» addresses the reader, it is no word about the price
const DEAR = /يا\s*ا?ل?غالي\S*|(?:حبيبي|اخوي|اخي|استاذي|عزيزي)\s+ا?ل?غالي\S*/g;
const EXPENSIVE_AR = /(?:^|\s)(?:ال)?(?:سعر|اسعار)\S*\s+(?:\S+\s+){0,2}?(?:مرتفع\S*|عالي\S*|غالي\S*|مبالغ\S*|كثير|كبير)(?=\s|$)|(?:^|\s)(?:غالي|غاليه|غالين|غاليين|مبالغ فيه)(?=\s|$)|فوق\s+(?:ال)?(?:ميزاني\S*|قدر\S*)/;
const EXPENSIVE_EN = /\b(?:too|very|so|quite|bit|little|really)\s+(?:expensive|high|much|pricey|costly)\b|\b(?:expensive|pricey)\b|\bover (?:my|our) budget\b/i;
/** the guest says the price is too high */
export const tooExpensive = (texts: string[]): boolean => texts.some((x) => EXPENSIVE_AR.test(normalize(x).replace(DEAR, ' ')) || EXPENSIVE_EN.test(x));
const CHECK_VERB = '(?:س|ب|با|ن|بن)?ا?(?:شوف|شاور|ستشير|فكر|راجع|تاكد|تاكيد|سال|درس|رتب|نسق)';
const LATER_AR = new RegExp(`(?:^|\\s)و?(?:راح |رح |خليني |خلني |لازم |ابي |ابغي |ودي )?${CHECK_VERB}(?=\\s|$).*(?:\\sثم\\s|بعدين|بعدها|لاحقا|(?:^|\\s)و(?:س|ب|با|ن)?ا?(?:رد|رجع|خبر|بلغ|كد|عطي|كلم|قوم|تواصل))|(?:^|\\s)و?(?:س|ب|با|راح |رح )?ا?(?:رد|رجع|خبر|بلغ|كلم|تواصل|عطي)(?:ك|كم)?\\s+(?:\\S+\\s+)?(?:عليك|عليكم|لك|لكم|معك|معكم|خبر|لاحقا|بعدين|قريب\\S*)(?=\\s|$)`);
const LATER_EN = /\b(?:i'?ll|i will|let me|we'?ll|we will|i need to|i have to)\s+(?:\w+\s+){0,3}(?:check|think|confirm|get back|let you know|decide|come back)\b/i;
/** the guest will check and come back («أشوف أوضاعي ثم أؤكد») — nothing is asked, nothing is sent again */
// «قريبًا إن شاء الله» alone: no date yet — nothing is asked again
const SOON = /^(?:(?:ان شاء الله|انشاء الله|انشالله|ان شالله|باذن الله)\s+)?(?:قريبا?|عن قريب|في القريب)(?:\s+(?:جدا|ان شاء الله|انشاء الله|انشالله|ان شالله|باذن الله))*$|^(?:very )?soon(?:,?\s*(?:in\s?sha\s?a?llah|god willing))?[.!]*$/i;
export const laterWords = (texts: string[]): boolean => texts.some((x) => LATER_AR.test(normalize(x)) || LATER_EN.test(x) || SOON.test(normalize(x).replace(/[^\p{L}\s,.!]/gu, '').trim()));
/** the number of nights we took refused («ما راح آخذ 4 ليالٍ») and no other given — the departure is asked, never kept */
const NOT_NIGHTS = /(?:^|\s)(?:ما|مو|مب|مش|لن|ماهو|مابي|مابغي|ماراح|مانبي|مانبغي)\s+(?:\S+\s+){0,3}?(?:\d{1,2}\s*(?:ليال|ليالي|ليله|ايام|يوم)|ليلتين|يومين)(?=\s|$)|\b(?:not|n't|won't take|don't want)\s+(?:\w+\s+){0,3}?\d{1,2}\s*(?:nights?|days?)\b/i;
export const deniesNights = (texts: string[]): boolean => texts.some((x) => NOT_NIGHTS.test(normalize(x)));
/** an approximate price («عطنا الأسعار تقريبًا») */
export const approxWords = (texts: string[]): boolean => texts.some((x) => /(?:^|\s)(?:تقريبا|تقريبي\S*|تقديري\S*|علي وجه التقريب|بشكل تقريبي)(?=\s|$)/.test(normalize(x)) || /\b(?:approx\w*|roughly|rough (?:idea|price)|estimate\w*|ballpark)\b/i.test(x));
/** a service's own price asked («بكم بالإفطار؟») */
export const servicePrice = (texts: string[]): boolean => texts.some((x) => HOW_MUCH.test(normalize(x)) && SERVICE_PRICE.test(normalize(x)));
/** «محتاج جناح» while one suite only is among the rooms shown → that suite */
export function suiteShown<U extends { room_type: string | null }>(u: U, texts: string[], shown: string[]): U {
  if (u.room_type || !/(?:^|\s)(?:ال)?(?:جناح|سويت)(?=\s|$)|\bsuite\b/i.test(normalize(texts.join(' ')))) return u;
  const s = [...new Set(shown.filter((k) => /suite/.test(k)))];
  return s.length === 1 ? { ...u, room_type: s[0] } : u;
}
const DROP_AR = /(?:^|\s)(?:كنسل|كنسله|كنسلها|كنسلت|كنسلو|كنسلوا|كنسلي|بطلت|هونت|خلاص\s+(?:ما\s*(?:ابي|ابغي|نبي|نبغي|احتاج)|مابي|مابغي|بطلت)|غيرت رايي|صرفت النظر|ما عاد (?:ابي|ابغي|احتاج)|الغي (?:الطلب|الموضوع))(?=\s|$)/;
const DROP_EN = /\b(?:never ?mind|forget (?:it|about it)|no longer (?:need|interested)|not interested any ?more|changed my mind)\b/i;
/** the guest drops the enquiry («كنسل») — a booking cancellation only when a booking exists (machine.ts) */
export const dropWords = (texts: string[]): boolean => texts.some((x) => DROP_AR.test(normalize(x)) || DROP_EN.test(x));
const MISREAD_AR = /فهمت(?:ني|وني|ي)?\s*(?:غلط|خطا)|(?:ما|لم|مو|مب|مش|منت|ماهو)\s*(?:فهمت|تفهم|فاهم|فهمتني|فهمتوني|تفهمون|تفهمني|فاهمني)|سوء\s*(?:ال)?فهم|(?:ما|لم|مو|مب|مش)\s*(?:قلت|قلنا|اقل|طلبت|سالت|اقصد|قصدي|هذا|هذي|كذا|كده|هيك)|(?:^|\s)(?:قلت|قلنا|اقول|نقول|قايل|قايله|ذكرت|كتبت|وضحت)\s*(?:لك|لكم|لكي|لكن)|(?:^|\s)(?:قصدي|اقصد|غلط|خطا|ركز|ركزي)(?=\s|$)|تضحك|تستهبل|تستهز|ليس\s+(?:هذا|ذلك)/;
const MISREAD_EN = /\b(?:mis-?underst\w+|not what i\b|i (?:already |just )?(?:said|told you|asked|wrote|meant|mean)\b|wrong\b|that'?s not\b|(?:you|u) (?:are|'?re) not (?:reading|listening|understanding|getting)|did ?n'?t (?:ask|say)|read (?:my|the) message|are you (?:kidding|joking))/i;
const MISREAD_MSID = /\b(?:salah (?:faham|paham)|bukan (?:itu|begitu)|maksud saya|saya (?:sudah|dah) (?:cakap|kata|bilang|tulis|beritahu))\b/i;
/** the guest says we misunderstood — the only case of «نعتذر عن سوء الفهم» (Ahmed, 29 Dec 2026) */
export const misreadWords = (texts: string[]): boolean => texts.some((x) => MISREAD_AR.test(normalize(x)) || MISREAD_EN.test(x.replace(/[’‘]/g, "'")) || MISREAD_MSID.test(x));
/** «؟؟» alone — a guest waiting for an answer; a single «؟» counts only when the guest's message before it was one too */
export const nudgeOnly = (texts: string[], before: string[] = []): boolean => {
  if (!texts.length || !texts.every((x) => /^[\s؟?!.…]+$/.test(x) && /[؟?]/.test(x))) return false;
  const marks = (x: string) => (x.match(/[؟?]/g) ?? []).length;
  return texts.reduce((n, x) => n + marks(x), 0) >= 2 || (before.length > 0 && /^[\s؟?!.…]+$/.test(before[before.length - 1]) && /[؟?]/.test(before[before.length - 1]));
};
// a stay by the hour, or in and out the same day: never «في ساعتين أوصل», «الساعة 2», «24 ساعة», a late departure or an extension
const HOUR_OTHER = /(?:بعد|خلال|قبل|باقي|كل|مدار|حوالي\s+بعد)\s+(?:\S+\s+)?ب?(?:ال)?(?:ساعه|ساعتين|ساعات|\d+\s*ساعات?)|الساعه\s*\S*|24\s*ساعه|\b(?:in|within|after|before|every|last|past)\s+(?:\w+\s+){0,2}hours?\b|\b24\s*(?:hours?|h)\b/gi;
const HOUR_SKIP = /تاخ|متاخر|تمدي|امدد|نمدد|زياد|اضافي|اوصل|نوصل|وصول|الطريق|انتظر|منتظر|استن|\b(?:late|later|early|extend|extra|wait(?:ed|ing)?|arriv\w+|drive|away)\b/i;
const HOURS_AR = /(?:^|\s)(?:ل|ب|و)?(?:ال)?(?:ساعتين|ساعات|\d+\s*ساعات?|(?:ثلاث|اربع|خمس|ست|سبع|ثمان|كم)\s*ساع(?:ات|ه))(?=\s|$)|بالساعه|بالساعات|(?:^|\s)ساعه\s*(?:وحده|واحده|فقط|بس)(?=\s|$)/;
const DAYUSE_AR = /(?:خروج|مغادر|دخول|وصول|حضور|طلع|نطلع|اطلع|نمشي|امشي)\S*\s.*نفس اليوم|نفس اليوم\s.*(?:خروج|مغادر|طلع|نمشي|امشي)|(?:استخدام|اقامه|حجز)\s+(?:ال)?نهار|بدون مبيت|(?:من\s+)?(?:ال)?(?:وصول|دخول|حضور)\s+(?:ال)?صباح\S*\s+و(?:ال)?(?:خروج|مغادره)\s+(?:ال)?(?:ليل|مساء|مغرب|عصر)/;
const DAYUSE_EN = /\bday[- ]?use\b|\bby the hour\b|\bhourly\b|\b(?:for|only|just)\s+(?:a few|a couple of|\d+|two|three|four|five)\s+hours?\b|\bsame[- ]day (?:check[- ]?out|stay|use)\b|\b(?:no|without) overnight\b/i;
export const dayUse = (texts: string[]): boolean => texts.some((x) => {
  const t = normalize(x);
  if (DAYUSE_AR.test(t) || DAYUSE_EN.test(x)) return true;
  return !HOUR_SKIP.test(t) && HOURS_AR.test(t.replace(HOUR_OTHER, ' '));
});
const COUNT_NOUN = '(?:غرف|غرفه|غرفتين|اشخاص|شخص|شخصين|افراد|فرد|نفر|انفار|ضيوف|ضيف|بالغ|بالغين|كبار|اطفال|طفل|ليالي|ليال|ليله|ليلتين|اسره|سرير|سريرين|ايام|يوم|يومين|اجنحه|جناح|جناحين|شقق|شقه|شقتين|وحدات|وحده)';
const COUNT_BARE = new RegExp(`(?:^|\\s)و?\\s*عدد\\s*:?\\s*(\\d{1,2}|واحد|اثنين|اثنان|ثلاثه|اربعه|خمسه|سته)(?=\\s|$)(?!\\s+${COUNT_NOUN})`);
const COUNT_WORDS: Record<string, number> = { واحد: 1, اثنين: 2, اثنان: 2, ثلاثه: 3, اربعه: 4, خمسه: 5, سته: 6 };
/** «… وعدد 2» with no noun: rooms or guests? One short question, never a guess (Ahmed, 29 Dec 2026) */
export function bareCount(texts: string[]): number | null {
  for (const x of texts) {
    const t = normalize(x);
    const m = COUNT_BARE.exec(t);
    if (!m || /(?:غرف|شقق|اجنحه|اشخاص|افراد|ضيوف|بالغين|كبار|اطفال|اسره|ليالي)\s*$/.test(t.slice(0, m.index))) continue;
    const n = COUNT_WORDS[m[1]] ?? Number(m[1]);
    if (n >= 2 && n <= 12) return n;
  }
  return null;
}
const PHOTO_MORE = /(?:توجد|يوجد|عندك|لديكم|لديك|متوفر|متوفره|فيها|فيه|شي)\s+(?:\S+\s+)?(?:صور|صوره|فيديو)(?=\s|$)|(?:^|\s)(?:صور|فيديو)\s+(?:اضافيه|اكثر|زياده|ثانيه|اخري|واضحه|حقيقيه|لها|له|لل\S+|ل\S*غرف\S*)|^(?:ال)?(?:صور|الصور|صوره|فيديو)$/;
// «فيه مدخل خاص للعرسان؟» asks about the building, not about a package
const PLACE_WORDS = /مدخل|مصعد|موقف|مواقف|بارك|قاعه|مسبح|خصوصي|باب /;
const DECOR_WORDS = /باق[هات]|الباق|باكج|بكج|باكيج|بكيج|تنسيي*ق|تزيين|ورد|بالون/;
/** «باقة», «تنسيق», an occasion — the only messages after which «أي باقة تناسبك؟» is asked */
export const packageWords = (texts: string[]): boolean => texts.some((x) => !(PLACE_WORDS.test(normalize(x)) && !DECOR_WORDS.test(normalize(x))) && (/باق[هات]|الباق|باكج|بكج|باكيج|بكيج|تنسيي*ق|تزيين|تجهيز|عرسان|عريس|عروس|مناسب[هات]|زواج|ذكري|عيد ميلاد|خطوب|شهر\s*(?:ال)?عسل|مفاجا|ورد|بالون/.test(normalize(x)) || /\b(?:packages?|decorat\w+|occasions?|honeymoon\w*|anniversar\w+|birthdays?|surprise|wedding|roses?|balloons?|pakej|paket)\b/i.test(x)));
const PLAIN_NO = /^(?:لا|لاا+|كلا|لا شكرا|لا مشكور|لا يعطيك العافيه|لا ما ابي|لا ما ابغي|مشكور لا|شكرا لا|no|no,? thanks|no,? thank you|nope|not now|tidak|tak|tidak,? terima kasih|tak,? terima kasih)$/i;
export const plainNo = (texts: string[]): boolean => texts.length === 1 && PLAIN_NO.test(normalize(texts[0]).replace(/[^\p{L}\s,]/gu, '').trim());

/** what code reads in the guest's own words this turn */
/** 30 Dec 2026 (Ahmed — no guest message without a reply): a bare thank-you or «ok», in the four languages, or emoji alone — the only
 *  typed words a turn may leave without a reply. «نعم», «دقيقة», «؟» are not among them */
const ACK_PHRASES = ['جزاك الله خيرا', 'جزاك الله خير', 'جزاكم الله خيرا', 'جزاكم الله خير', 'الله يعطيك العافيه', 'الله يعطيكم العافيه', 'يعطيك العافيه', 'يعطيكم العافيه', 'بارك الله فيك', 'بارك الله فيكم',
  'الله يعافيك', 'الله يسلمك', 'ان شاء الله', 'ان شالله', 'انشاء الله', 'انشالله', 'باذن الله', 'شكرا', 'الشكر', 'مشكورين', 'مشكوره', 'مشكور', 'تسلمون', 'تسلم', 'العفو', 'تمام', 'اوكيه', 'اوكي', 'اوك', 'طيب', 'حسنا', 'تم',
  'in sha allah', 'inshallah', 'insha allah', 'jazakallahu khairan', 'jazakallah khair', 'jazakallah', 'thank you', 'thanks', 'thx', 'okay', 'okey', 'okk', 'ok', 'terima kasih', 'makasih', 'oke', 'baiklah', 'baik'];
const ACK_BESIDE = new Set(['لك', 'لكم', 'جزيلا', 'جدا', 'كثير', 'كثيرا', 'يا', 'اخي', 'اختي', 'الغالي', 'حبيبي', 'so', 'much', 'very', 'you', 'brother', 'bro', 'sir', 'dear', 'banyak', 'ya']);
export function bareAck(text: string): boolean {
  const raw = String(text ?? '');
  if (!raw.trim()) return false;
  if (/[؟?]|\d|[٠-٩]/.test(raw)) return false;
  const words = normalize(raw).replace(/[^\p{L}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  // emoji alone (a thumbs up typed instead of a reaction)
  if (!words) return /\p{Extended_Pictographic}/u.test(raw);
  let rest = ` ${words} `;
  for (const p of ACK_PHRASES) rest = rest.replaceAll(` ${p} `, '  ').replaceAll(` و${p} `, '  ');
  return rest.trim() !== words && rest.split(/\s+/).filter(Boolean).every((w) => ACK_BESIDE.has(w));
}
/** the messages of a turn that may end without a reply (Ahmed, 30 Dec 2026): a reaction, a bare thank-you or «ok», an edit or a deletion */
export function maySilence(msgs: { kind?: string | null; body?: string | null; transcript?: string | null; payload?: Record<string, unknown> | null }[]): boolean {
  return msgs.length > 0 && msgs.every((m) => m.kind === 'reaction'
    || (m.kind === 'unsupported' && ['revoke', 'edit', 'system'].includes(String(m.payload?.type ?? '')))
    || ((m.kind === 'text' || m.kind === 'audio') && !m.payload?.button_id && bareAck(String(m.body ?? m.transcript ?? ''))));
}
/** 30 Dec 2026: what is no guest message at all — another business's automated reply (Ahmed, 7 Dec 2026: the team, nothing sent), and the
 *  loop it makes: one long text for the fifth time, each copy within 20 seconds of a message of ours. A person who asks the same thing
 *  three times is a guest, and gets a reply each time */
export function robotTurn(msgs: { kind?: string | null; sent_at?: string | null }[], texts: string[], history: { author?: string; body?: string | null; at?: string | null }[]): boolean {
  if (!texts.length || !msgs.every((m) => m.kind === 'text')) return false;
  if (autoReplyText(texts)) return true;
  const last = texts[texts.length - 1];
  if (last.trim().length < 20) return false;
  let us = NaN;
  let copies = 0;
  for (const h of [...history, { author: 'guest', body: last, at: msgs[msgs.length - 1].sent_at }]) {
    const at = Date.parse(String(h.at ?? ''));
    if (h.author === 'us') us = at;
    else if (h.author === 'guest' && nearSame(String(h.body ?? ''), last) && at - us >= 0 && at - us <= 20_000) copies++;
  }
  return copies >= 5;
}
/** 30 Dec 2026 (450fcd86 — «طيب الحجز في ايام الاسبوع كم السعر للغرفه؟» after the prices of 1 January): the price of other days than the
 *  stay's, none of them named — never the same totals again */
const PLAIN = (texts: string[]): string => texts.map((x) => normalize(x).replace(/[^\p{L}\p{N}\s]/gu, ' ')).join(' ').replace(/\s+/g, ' ').trim();
/** 1 Jan 2027 (Ahmed — 65c2837a: «اليوم», then «فقط», to «حتى أي تاريخ ترغب في التمديد؟»): the whole message says today —
 *  one more night, the departure tomorrow, confirmed in one question (machine.ts extendDate). «ليلة واحدة», «يوم واحد» state the length
 *  itself: nothing to confirm (oneNight) */
const TODAY_ONLY = /^(?:(?:فقط|بس|just|only)\s+)?(?:(?:لين|حتي|الي|ل|لحد|يعني|until|till|for)\s+)?(?:(?:ل|لل)?(?:ال)?(?:يوم|اليوم|ليله|الليله|ليوم)(?:\s+(?:هذا|هذه|ذا|واحد|واحده|وحده|وحده|اضافي|اضافيه|زياده))*|today|tonight|one (?:more )?(?:night|day)|hari ini|malam ini|satu (?:hari|malam)(?: lagi)?)(?:\s+(?:فقط|بس|وبس|لا غير|only|sahaja|saja|aja))*$/;
const ONLY_WORD = /^(?:فقط|بس|وبس|لا غير|only|just that|that s it|sahaja|saja)$/;
const ONE_NIGHT = /(?:^|\s)(?:واحد|واحده|وحده|اضافي|اضافيه|زياده)(?=\s|$)|\b(?:one|satu)\b/i;
export const oneNight = (texts: string[]): boolean => TODAY_ONLY.test(PLAIN(texts)) && ONE_NIGHT.test(PLAIN(texts));
export const todayOnly = (texts: string[]): boolean => TODAY_ONLY.test(PLAIN(texts)) && !ONE_NIGHT.test(PLAIN(texts));
export const onlyWord = (texts: string[]): boolean => ONLY_WORD.test(PLAIN(texts));

/** 1 Jan 2027 (Ahmed — f18083d3: «لو ألغي باقة الورد يتغير السعر؟» became an order, answered «نعم، يتغير السعر» with no source): a question
 *  whether a change to a package is possible or changes its price. No source of ours says so — the team's, never invented */
const PK_CHANGE = /(?:^|\s)(?:و|ف|ل)?(?:الغي|نلغي|الغاء|الغينا|اشيل|نشيل|شيل|شلت|شلنا|احذف|نحذف|حذف|استبدل|نستبدل|استبدال|ابدل|نبدل|تبديل|بدل|اغير|نغير|تغيير|نقص|انقص|ننقص)(?=\s|$)|\b(?:remove|take out|leave out|drop|replace|swap|switch|change|cancel|buang|tukar|ganti|hilangkan)\b/i;
const PK_WITHOUT = /(?:^|\s)(?:و)?(?:بدون|من غير|بلا)(?!\s+(?:ال)?(?:غرفه|اقامه|سكن|حجز|مبيت))(?=\s)|\b(?:without|tanpa)\b(?! (?:a |the )?(?:room|stay|booking))/i;
const PRICE_EFFECT = /يتغير|بيتغير|تتغير|يقل|يقلل|ينقص|يزيد|ينزل|يفرق|يختلف|(?:كم|بكم)\s+(?:يصير|تصير|يكون|يطلع|راح)|سعر|السعر|خصم|ارخص|\b(?:price|cost|cheaper|less|how much|discount|harga|murah)\b/i;
export const packageChange = (texts: string[]): boolean => texts.some((x) => {
  const n = normalize(x);
  return (PK_CHANGE.test(n) && (PRICE_EFFECT.test(n) || asksSomething(x))) || (PK_WITHOUT.test(n) && PRICE_EFFECT.test(n));
});
/** the words of somebody who asks («ممكن أشوف…», «لو…», «أستفسر») — a question mark is not needed */
const ASKS_WORDS = /(?:^|\s)(?:و|ف)?(?:ممكن|لو|اذا|هل|كم|بكم|وش|ايش|شنو|استفسر|استفسار|اسال|سوال|اشوف|نشوف|اعرف)(?=\s|$)|\b(?:can|could|does|do|is|are|if|what|how|which|just asking|boleh|bisa|berapa|apakah|kalau)\b/i;
const asksSomething = (x: string): boolean => /[?؟]/.test(x) || ASKS_WORDS.test(normalize(x));
/** the words of somebody who orders a package — «أبغى أعرف / أشوف…» is no order */
const ORDERS = /(?:^|\s)(?:و|ف)?(?:ابغي|ابغا|ابي|ابيها|ابغاها|اريد|اريدها|ودي|نبي|نبغي|نبيها|بدي|اطلب|نطلب|طلب|احجز|نحجز|احجزها|احجزوا|اعتمد|نعتمد|جهزوا|جهزو|رتبوا|رتبو|ناخذ|باخذ|بناخذ|اخذ|خذ|اخترت|نختار|اختار)(?=\s|$)(?!\s+(?:ان\s+)?(?:اعرف|نعرف|اسال|استفسر|استفسار|اشوف|نشوف|شوف|صور|صوره|نموذج|تفاصيل|معلومات))|\b(?:order|book|reserve|we(?:'ll| will) take|i(?:'ll| will) (?:take|have|go)|go (?:with|for)|i(?:'d| would) like(?! to (?:know|see|ask))|(?:i|we) want(?! to (?:know|see|ask))|please (?:arrange|prepare)|pesan|tempah)\b/i;
export const packageAsks = (texts: string[]): boolean => texts.some(asksSomething) && !texts.some((x) => ORDERS.test(normalize(x)));
/** a sample of a package's set-up asked for («ممكن أشوف نموذج تنسيق الباقة الفضية؟») is a photo request */
const SAMPLE = /(?:^|\s)(?:ال)?(?:نموذج|نماذج|عينه|عينات)(?=\s|$)|(?:^|\s)(?:شكل|كيف شكل)\s+(?:ال)?(?:تنسيق|باقه|تزيين)|\b(?:samples?|how (?:does|do) (?:it|they|the \w+) look|contoh)\b/i;
/** 1 Jan 2027 (403fd02c): the smallest, the largest or the cheapest of the rooms just shown */
const CMP_SMALL = /(?:^|\s)(?:و|ف|ب)?(?:ال)?(?:اصغر|اصغرها)(?=\s|$)|(?:اقل|اصغر)\s+(?:ال)?مساح[هات]+|مساح[هات]+\s+(?:اقل|اصغر)|\b(?:smallest|least space|paling kecil|terkecil)\b/i;
const CMP_LARGE = /(?:^|\s)(?:و|ف|ب)?(?:ال)?(?:اوسع|اوسعها|اكبرها)(?=\s|$)|(?:^|\s)(?:و|ف|ب)?(?:ال)?اكبر\s+(?:ال)?(?:مساح[هات]+|غرف[هات]*|جناح|وحده|خيار)|(?:^|\s)الاكبر(?=\s|$)|\b(?:largest|biggest|most spacious|paling (?:besar|luas)|terbesar|terluas)\b/i;
const CMP_CHEAP = /(?:^|\s)(?:و|ف|ب)?(?:الارخص|ارخصها|اقلها سعرا?)(?=\s|$)|(?:^|\s)(?:و|ف|ب)?ارخص\s+(?:ال)?(?:غرف[هات]*|سعر|خيار|شي|شيء|وحده|نوع|جناح|واحده|واحد)|(?:اقل|ادني)\s+(?:ال)?(?:سعرا?|اسعار|تكلفه)|(?:ال)?سعر\s+(?:ال)?اقل|\b(?:cheapest|lowest (?:price|rate|total)|least expensive|paling murah|termurah)\b/i;
export function compareWords(texts: string[]): ('small' | 'large' | 'cheap')[] {
  const n = texts.map(normalize).join(' ');
  return [...(CMP_SMALL.test(n) ? ['small' as const] : []), ...(CMP_LARGE.test(n) ? ['large' as const] : []), ...(CMP_CHEAP.test(n) ? ['cheap' as const] : [])];
}
/** 1 Jan 2027 (758d9893): another booking asked for, besides the one the guest already has */
const NEW_STAY = /حجز\s+(?:جديد|ثاني|ثان|تاني|اخر|اضافي)|(?:احجز|نحجز)\s+(?:مره|مرة)\s+(?:ثانيه|اخري)|(?:غرفه|ليله|ليالي|اقامه)\s+(?:ثانيه|اخري|اضافيه|جديده)|\b(?:another|new|second|additional) (?:booking|reservation|stay|room)\b|\bbook (?:again|another)\b/i;
export const newStayWords = (texts: string[]): boolean => texts.some((x) => NEW_STAY.test(normalize(x)));
/** 1 Jan 2027 (758d9893 — "Your website says that from 1 January 2027 breakfast is…" recorded as the arrival): the words between quotation
 *  marks, and what "your website says…" reports, are not the guest's own dates. null = nothing of the kind in the message */
const QUOTED = /«[^»\n]{6,}»|“[^”\n]{6,}”|"[^"\n]{6,}"|(?:^|\n)\s*>[^\n]+/g;
const REPORTED = /(?:(?:^|[\s.،,؛;(])(?:(?:مكتوب|مذكور|كاتبين|ذاكرين|موجود)\s+(?:عندكم\s+)?(?:في|ب)\s*(?:ال)?(?:موقع\p{L}*|سياس\p{L}*|صفح\p{L}*|اعلان\p{L}*)|(?:موقعكم|الموقع|سياستكم|صفحتكم|اعلانكم)\s+(?:يقول|تقول|يذكر|مكتوب|كاتب|ذاكر)))[^\n.!?؟]*|\b(?:your|the) (?:website|site|policy|page|ad|post)\b[^\n.!?؟]{0,20}\b(?:says?|said|states?|mentions?|shows?|reads?)\b[^\n!?؟]*?(?=(?:\.\s)|[\n!?؟]|$)/giu;
export function withoutQuotes(text: string): string | null {
  const raw = String(text ?? '');
  const norm = raw.replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
  // the letters keep their places (one for one), so a part found in the unified text is cut from the guest's own
  let cut = raw;
  const blank = (m: string, at: number): void => { cut = cut.slice(0, at) + ' '.repeat(m.length) + cut.slice(at + m.length); };
  for (const m of norm.matchAll(QUOTED)) blank(m[0], m.index!);
  for (const m of norm.matchAll(REPORTED)) blank(m[0], m.index!);
  return cut === raw ? null : cut;
}
const OTHER_DAYS = /(?:^|\s)(?:في |ف |ب|باقي |بقيه )?(?:ال)?(?:ايام|يام)\s+(?:ال)?(?:عاديه|اسبوع|ثانيه|اخرى|اخري|تانيه|غير|ما ?فيها)(?=\s|$)|(?:^|\s)(?:باقي|بقيه)\s+(?:ال)?(?:ايام|اسبوع)(?=\s|$)|(?:^|\s)(?:تاريخ|تواريخ|وقت|مواعيد)\s+(?:ثاني|ثانيه|اخر|اخرى|اخري|تاني|تانيه|غير)(?=\s|$)|\bweek ?days?\b|\bother (?:days?|dates?|nights?)\b|\bnormal days?\b|\banother (?:day|date|night)\b|\bhari biasa\b|\bhari lain\b/i;
export const otherDays = (texts: string[]): boolean => texts.some((x) => OTHER_DAYS.test(normalize(x)));

export function turnFlags(texts: string[]): TurnFlags {
  const raw = texts.join('\n');
  const t = normalize(raw);
  const noLinks = raw.replace(URL_RE, ' ');
  const linkOnly = texts.length > 0 && HAS_URL.test(raw) && !noLinks.replace(/[\s\p{P}\p{S}]/gu, '').length;
  const short = t.split(' ').filter(Boolean).length <= 6;
  const tl = t.replace(/\s+/g, ' ').trim();
  return {
    payment: (PAY_AR.test(t) || PAY_EN.test(raw)) && !proposalWords(texts),
    invoice: INVOICE.test(t),
    link_only: linkOnly,
    cancel_why: WHY.test(t) && CANCELLED.test(t),
    discount: DISCOUNT_AR.test(t) || DISCOUNT_EN.test(raw),
    room_price: PRICE_WORD.test(t) && ROOM_WORD.test(t),
    departure_word: short && LEAVE.test(tl) ? 'leave' : short && EXTEND.test(tl) ? 'extend' : null,
    question: /[?؟]/.test(raw) || texts.some((x) => QWORD.test(normalize(x))),
    change_existing: HAVE_BOOKING.test(t) && CHANGE_WORDS.test(t),
    photos: PHOTO_WORDS.test(t) || texts.some((x) => PHOTO_MORE.test(normalize(x))) || (SAMPLE.test(t) && packageWords(texts)),
    room_only: ROOM_ONLY.test(t),
    room_phone: ROOM_PHONE.test(t),
    other_extension: ROOM_PHONE.test(t) && OTHER_DEPT.test(t),
    price_objection: OBJECT_AR.test(t) || OBJECT_EN.test(raw),
    // 7 Dec 2026 (Ahmed): a lunch or dinner price — reception's outside a stay's meal plans (machine.ts)
    meal_price: lunchDinnerPrice(raw),
    has_booking: HAS_BOOKING.test(t) || HAS_BOOKING.test(raw),
    auto_reply: autoReplyText(texts),
    ads_prefill: adsPrefill(texts),
    b2b: b2bWords(texts),
    partnership: partnerWords(texts),
    group_words: groupWords(texts) || partnerWords(texts),
    family: familyWords(texts),
    room_feature: roomFeature(texts),
    suites: /(?:^|\s)(?:و|ب|ف|لل|ل)?(?:ال)?(?:جناح|اجنحه|سويت|سويتات)(?=\s|$)|\bsuites?\b/i.test(t),
    waiting_complaint: waitingWords(texts),
    couple: coupleWords(texts),
    bare_price: barePrice(texts),
    other_days: otherDays(texts),
    today_only: todayOnly(texts),
    one_night: oneNight(texts),
    only_word: onlyWord(texts),
    package_change: packageChange(texts),
    package_asks: packageAsks(texts),
    compare: compareWords(texts),
    new_stay: newStayWords(texts),
    bare_ack: texts.length > 0 && texts.every(bareAck),
    too_expensive: tooExpensive(texts),
    later: laterWords(texts),
    drop: dropWords(texts),
    misread: misreadWords(texts),
    nudge: nudgeOnly(texts),
    day_use: dayUse(texts),
    count: bareCount(texts),
    no: plainNo(texts),
    denies_nights: deniesNights(texts),
    bare_number: texts.length === 1 && /^\s*[\d٠-٩]{1,2}\s*$/.test(texts[0]) ? Number(texts[0].trim().replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))) : null,
    approx: approxWords(texts),
    service_price: servicePrice(texts),
    open_ended: /يوم\s*ب\s*ي?وم|كل يوم بيوم|(?:مو|مش|غير|ما هو|ماهو) (?:واضح|محدد|معروف|اكيد)|\b(?:day by day|not sure (?:yet|when|how long)|no fixed date)\b/i.test(t),
    names_booking: /حجز|\b(?:booking|reservation|tempahan|reservasi)\b/i.test(t),
  };
}

/** 29 Dec 2026 (Ahmed — one reply per turn): the question a composed answer ends with, taken out when our own question follows it in
 *  the same reply («أي باقة تفضّل؟» right before «أي باقة تناسبك؟»). `about`: only the sentences on that subject */
const ASKS = /[؟?]\s*$|(?:^|\s)(?:و|ف)?(?:اخبرنا|حدد لنا|حدد|اكتب لنا|زودنا|اختر|شاركنا)(?=\s|$)|\b(?:tell us|let us know|please (?:share|choose|pick|tell)|which .*\?)/i;
export function dropTrailingAsk(text: string, about: RegExp | null = null): string {
  const parts = String(text ?? '').split(/(?<=[.؟?!])[ \t]+|\n/);
  const seps = [...String(text ?? '').matchAll(/(?<=[.؟?!])[ \t]+|\n/g)].map((m) => m[0]);
  const drop = parts.map((p) => ASKS.test(normalizeKeep(p)) && !/https?:/.test(p) && (!about || about.test(normalize(p))));
  // a question goes wherever it stands; «أخبرنا…» only at the end
  if (!about) for (let i = parts.length - 2; i >= 0; i--) if (!drop[i + 1] && !/[؟?]\s*$/.test(parts[i])) drop[i] = false;
  let out = '';
  parts.forEach((p, i) => { if (!drop[i]) out += (out ? (seps[i - 1] ?? ' ') : '') + p; });
  return out.trim();
}
const normalizeKeep = (s: string): string => s.replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').trim();
/** «299 ريال» → «299 ريالًا»: the noun follows its number («3 ريالات»، «11 ريالًا»، «100 ريال») — `word` is the site's own rule (sarText) */
export const riyalWord = (text: string, sar: (n: number) => string): string => String(text ?? '')
  .replace(/(\d[\d,]*)([ \u00a0])(?:ريالات|ريالًا|ريالا|ريال)(?![\p{L}\u064B-\u0652])/gu, (all, n: string, sp: string) => {
    const v = Number(n.replace(/,/g, ''));
    const w = Number.isInteger(v) && v > 2 ? /[\p{L}\u064B-\u0652]+$/u.exec(sar(v))?.[0] : null;
    return w ? `${n}${sp}${w}` : all;
  });

/** two replies that say the same thing: the same words once normalised, or 85 % of the words in common */
export function nearSame(a: string, b: string): boolean {
  const n = (s: string) => normalize(s).replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  const x = n(a);
  const y = n(b);
  if (!x || !y) return false;
  if (x === y) return true;
  // 29 Dec 2026 (f47f72db — the gold package after the silver one): other numbers, another message
  const digits = (s: string) => (s.match(/\d+/g) ?? []).join(' ');
  if (digits(x) !== digits(y)) return false;
  const A = new Set(x.split(' '));
  const B = new Set(y.split(' '));
  if (Math.min(A.size, B.size) < 4) return false;
  let common = 0;
  for (const w of A) if (B.has(w)) common++;
  return common / Math.max(A.size, B.size) >= 0.85;
}

/** H11 (Ahmed, 24 Nov 2026 — 0fb68f52): «غرفتين وصالة», «شقة غرفتين», «جناح غرفتين» name ONE unit, the type «جناح بغرفتي نوم
 *  وصالة» — never two one-bedroom suites, unless the guest clearly asks for two units («شقتين», «جناحين», «2 أجنحة»).
 *  A jacuzzi in the same words names «جناح بغرفتي نوم وجاكوزي» (at Shafa Road only). Code, so the model's reading never decides. */
// 1 Jan 2027 (Ahmed — b72bc089 «غرفتين وصاله مع الفطور», then «ابغا غرفتين بكم» sent to the team as two rooms): the sitting room joined by
// «مع», «ب» or «+», written first («صالة وغرفتين»), or the rooms as a number («2 غرف وصالة») is the same suite
const SITTING = '(?:صاله|صالون|مجلس|جلسه)';
const TWO_BED = new RegExp(`(?<![\\p{L}])(?:غرفتين|غرفتان|غرفتي نوم|غرفتين نوم|(?:2|اثنين|اتنين)\\s*غرف(?:\\s*نوم)?)\\s*(?:و\\s*|مع\\s*|ب\\s*|\\+\\s*)?(?:ال)?${SITTING}`
  + `|(?<![\\p{L}])(?:ال)?${SITTING}\\s*(?:و\\s*|مع\\s*|\\+\\s*)(?:غرفتين|غرفتان|غرفتي نوم)`
  + '|(?:شقه|جناح|سويت)\\s*(?:ب|من|فيه?ا?|مع)?\\s*(?:غرفتين|غرفتي نوم|غرفتان)|two[- ]bed(?:room)?s?\\b|2[- ]bed(?:room)?s?\\b|(?:two|2) rooms and a (?:living|sitting)', 'u');
/** the guest counts units: «شقتين», «جناحين», «غرفتين منفصلتين», "2 rooms" */
const TWO_UNITS = /(?<![\p{L}])(?:شقتين|جناحين|شقتان|جناحان|سويتين|(?:2|اثنين|اتنين|ثنتين)\s*(?:شقق|شقه|اجنحه|جناح|وحدات|وحده)|(?:غرفتين|غرفتان)\s*(?:نوم\s*)?(?:منفصل|مستقل|مفصول|مختلف|متجاور|كل وحده|كل واحده))|two (?:suites|apartments|units)|2 (?:suites|apartments|units)|(?:two|2) (?:separate|individual|different) (?:rooms|bedrooms)/u;
/** «غرفتين» again while the stay is already for a two-bedroom suite: the same suite, unless the guest counts units */
const TWO_ROOMS_WORD = /(?<![\p{L}])(?:ال|ل|لل|ب)?(?:غرفتين|غرفتان|غرفتي)(?![\p{L}])/u;
const MORE_UNITS = /(?<![\p{L}])(?:منفصل\p{L}*|مستقل\p{L}*|زياده|اضافيه?|ثانيه|كمان|ايضا|غيرها|اكثر من (?:غرفه|جناح|شقه))(?![\p{L}])/u;
const SUITES_2BR = new Set(['two-bedroom-suite', 'two-bedroom-jacuzzi-suite']);
/** 24 Dec 2026 (Ahmed — the lab's s14-14: "a twin room" asked for at Shafa Road, which has none, was read with no type): a room
 *  with two separate beds is the type «غرفة سريرين منفصلين», whichever branch has it — in code, like the jacuzzi and the balcony.
 *  Extra beds, twins (children) and a two-bedroom suite are not it. */
const TWIN = /سريرين\s*(?:منفصل|مفصول|منفرد|مفرد|فردي|سنجل|سينجل|توين)|(?<![\p{L}])غرف\p{L}*\s*(?:فيها\s*|بها\s*|ب\s*)?سريرين(?!\s*(?:اضافي|زياد))|(?<![\p{L}])توين(?![\p{L}])|\btwin[- ]?(?:bed(?:ded|s)?|rooms?)\b|\b(?:two|2) (?:single|separate|twin|individual) beds\b|\broom with (?:two|2) beds\b/iu;
const NOT_TWIN = /(?:بدون|بلا|من غير|مو|مش|ليس|لا اريد|ما ابغي|ما ابي|not|no|without)\s+(?:a\s+)?(?:غرف\p{L}*\s*)?(?:ب?سريرين|توين|twin)/iu;
export const twinWords = (texts: string[]): boolean => {
  const t = normalize(texts.join(' '));
  return TWIN.test(t) && !NOT_TWIN.test(t);
};
export function roomWords<U extends { room_type: string | null; rooms_count: number | null; branch?: string | null; rooms_mixed?: boolean | null }>(u: U, texts: string[], numberBranch: string | null, types: string[] = [], known: string | null = null): U {
  void numberBranch;
  const t = normalize(texts.join(' '));
  // only when the model named no type, one kind of room is asked for and the dashboard has the type
  if (twinWords(texts) && types.includes('twin-room') && !u.rooms_mixed && (!u.room_type || u.room_type === 'any') && !/جناح|سويت|شقه|suite|apartment|bedroom/i.test(t)) return { ...u, room_type: 'twin-room' };
  if (known && SUITES_2BR.has(known) && Number(u.rooms_count ?? 0) === 2 && (!u.room_type || u.room_type === 'any' || SUITES_2BR.has(u.room_type)) && TWO_ROOMS_WORD.test(t) && !TWO_UNITS.test(t) && !MORE_UNITS.test(t)) {
    return { ...u, room_type: u.room_type && u.room_type !== 'any' ? u.room_type : known, rooms_count: null };
  }
  if (!TWO_BED.test(t) || TWO_UNITS.test(t)) return u;
  // S14 (Ahmed, 24 Dec 2026): on any number — a type of the other branch alone is quoted there (machine.ts crossBranch)
  const jac = /جاكوزي|jacuzzi/.test(t);
  return { ...u, room_type: jac ? 'two-bedroom-jacuzzi-suite' : 'two-bedroom-suite', rooms_count: u.rooms_count && u.rooms_count > 1 ? null : u.rooms_count };
}

// ── 1 Jan 2027 (Ahmed — «سيكمل معك الاستقبال» in a conversation that stayed «جمع التفاصيل»): a promise of the team is a hand-off ──
const TEAM_PROMISE = [
  // 2 Jan 2027: «أبلغنا الاستقبال…», «أبلغنا فريق الفرع بالبحث…» — told the team, so the team has it
  /(?:^|\s)ابلغنا (?:الاستقبال|الفريق|فريق)|\bwe(?:'ve| have) (?:asked|told|informed|notified) (?:the |our )?(?:reception|branch team|team|colleagues?)\b|\bkami (?:telah|sudah) (?:meminta|memaklumkan|memberi tahu) (?:pasukan|penyambut|tim|resepsionis)/iu,
  /سي(?:كمل|تابع|رد|ردون|جيب|وافي)(?:ك|ون)? ?(?:معك|عليك|لك|احد|الفريق|فريق)|سيطلع عليها احد|سيتواصل معك|سنتاكد من الفريق|سنتحقق مع (?:الفريق|فريق)|سنعود اليك|سنرد عليك/u,
  /\bwill (?:continue|follow up|be in touch|get back|reply|respond)(?: \w+){0,2} (?:with|to) you\b|\b(?:team|reception|colleague|member|them|they)\b[^.!?\n]{0,60}\bwill (?:continue|contact|reply|assist|call|look)\b|\bwe(?:'ll| will) (?:check with|get back|reply to you)\b/iu,
  /\b(?:pasukan|ahli|tim|anggota|mereka)\b[^.!?\n]{0,160}\bakan (?:menyambung|meneruskan|melanjutkan|menghubungi|membalas|melihat\w*|menindaklanjuti)\b|\bkami akan membalas\b/iu,
];
/** does this reply tell the guest that the team will go on with it? (the sales team's own enquiry, and a booking request's line, have their
 *  own alerts) */
export function promisesTeam(body: string): boolean {
  const t = String(body ?? '').replace(/[\u064B-\u0652]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/[’]/g, "'");
  const s = t.split(/(?<=[.!?؟\n])\s*/).filter((x) => !/فريق المبيعات|sales team|pasukan jualan|tim penjualan|tim sales/iu.test(x)
    // (the website link's line offers the team as a choice)
    && !/^(?:or choose|او اختر|atau pilih)/iu.test(x.trim()));
  return s.some((x) => TEAM_PROMISE.some((re) => re.test(x)));
}
/** the hand-offs whose request only the team can arrange or look at: an answer of ours in between never settles them (the ones only a
 *  person may close — a complaint, a payment … — are the database's own list, internal.hub_person_only) */
export const TEAM_ARRANGES = new Set(['multi_room', 'extra_bed', 'not_instant', 'package_order', 'extension', 'early_extension', 'arrive_now', 'booking_status', 'media', 'handoff']);
