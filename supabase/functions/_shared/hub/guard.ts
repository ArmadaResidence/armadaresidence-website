/**
 * Guest Hub — the output guard (session H5, 14 Nov 2026; spec §2.4.2 — all nine rules). Every composed reply and every
 * suggested reply that is sent passes it; a refusal → one retry with the reason → the fixed fallback and a hand-off.
 *   1 numbers only from the payload · 2 links only armadaresidence.com or the payload's own · 3 the shared forbidden list
 *   (internal.hub_forbidden_terms, handed over by the turn), the plural address, the old cancellation strings, deposit
 *   words, the rooftop restaurant, pool / spa / transfer / gym unless a card states them · 4 menu prices (rule 1 and the
 *   dining payload) · 5 a discount only with its base price · 6 the conversation's language · 7 shape (≤ 600, two
 *   questions, no headings, no bold, no emoji, one exclamation mark) · 8 no self-description and no claim to be a person ·
 *   9 the cancellation sentence verbatim.
 * Pure TypeScript with erasable syntax only; scripts/hub-guard-check.mjs runs every rule's sample and clean twin.
 */

import { isExtra, readMsId, type ExtraLang, type Lang } from './lang.ts';

export interface GuardPayload {
  /** everything the reply may state (cards, FAQ, quote, offers, venue, first name, the cancellation sentence) */
  text: string;
  cancellation_sentence: string;
  /** a percent / fixed offer appears in the payload with its base price */
  offers?: { base?: number | null; price?: number | null }[];
  /** H10 (18 Nov 2026): the knowledge cards' own text — a payment or transfer policy may be stated only when a CARD states it */
  cards_text?: string;
  /** H10: the guest has a confirmed upcoming booking — the only time an appointment line («بانتظارك في الموعد») may be written */
  confirmed_upcoming?: boolean;
  /** 24 Dec 2026 (Ahmed): the packages at their regular prices after their offer ended — «عرض», «خصم», «بدلًا من» refused */
  regular_only?: boolean;
}
export interface GuardOptions {
  language: Lang;
  max_chars: number;
  /** the shared forbidden list (internal.hub_forbidden_terms) */
  forbidden: string[];
  emoji_allowed?: boolean;
  /** the review of 7 Dec 2026: a reply that IS the hand-off acknowledgement may say who follows up; every other reply may not
   *  (the code's notice says it — two different promises contradicted each other in ec38c6c4) */
  handoff_ok?: boolean;
}

export const AR_DIGITS = /[٠-٩۰-۹]/;
/**
 * H9 fix 4 (Ahmed, 18 Nov 2026): leaked reasoning or meta text in a model's reply — never sent. A tag (<thinking>, <reply>),
 * (any tag — <message>, <no_reasoning>, <creative> were seen), a prompt field name (FACTS, LAST_MESSAGES, BRANCH_OF_THIS_NUMBER …), a line that starts as a thought or a label («The user
 * …», "I should …", "Let me …", "Draft:", «الرد:», «ملاحظة:», «التفكير:»), or a run of four English words in a reply to an
 * Arabic message. Returns what it found (a short code) or null. Used by the staff path's guard (staffGuard, summaryOk).
 */
export const META_LINE_EN = /^\s*[("'*_-]*\s*(?:the (?:user|colleague|guest|message|sender|staff member)\b|i (?:should|need to|must)\b|let me (?:think|check the|reply|answer|write)\b|okay,? so\b|hmm\b|thinking\b|reasoning\b|analysis\b|draft\s*:|reply\s*:|response\s*:|answer\s*:|output\s*:|note\s*:|final\s*:)/im;
export const META_LINE_AR = /^\s*[(«"*_-]*\s*(?:الرد|ردي|المسودة|التفكير|التحليل|ملاحظة|ملاحظه|الملاحظة|الجواب|الإجابة)\s*[:：]/m;
// any tag at all (the lab of 18 Nov 2026: Opus wrapped replies in <message>, <no_reasoning>, <creative>)
const META_TAG = /<\/?\s*[A-Za-z_][\w:-]*(?:\s[^<>]*)?\/?>/;
const META_FIELD = /\b(?:FACTS|LAST_MESSAGES|HISTORY|SENDER|MESSAGE|BRANCH_OF_THIS_NUMBER|STARTS_WITH_TEACH_WORD|LAST_TEACHING|FIRST_NAME|NOW|KIND|PAYLOAD)\b|\b[A-Z]{2,}_[A-Z_]{2,}\b/;
export function metaText(reply: string, message = ''): string | null {
  const s = String(reply ?? '');
  if (META_TAG.test(s)) return 'tag';
  if (META_FIELD.test(s)) return 'field';
  if (META_LINE_EN.test(s) || META_LINE_AR.test(s)) return 'line';
  // a reply to an Arabic message that carries an English passage (four English words in a row, links left out)
  const arabicMessage = /[ء-ي]/.test(message) && !/[A-Za-z]{3,}/.test(String(message).replace(/https?:\/\/\S+/g, ''));
  if (arabicMessage && /(?:\b[A-Za-z][A-Za-z'’]*\b[\s,]+){3}\b[A-Za-z][A-Za-z'’]*\b/.test(s.replace(/https?:\/\/\S+/g, ' '))) return 'english';
  return null;
}
/**
 * 26 Dec 2026 (Ahmed): a source / citation line never reaches a guest, in any language — «المصدر: …», "Source: …", "Sumber: …" — nor a
 * knowledge card's own id (k-…). The label counts anywhere with a colon, and with a dash only at the start of a line. The line the
 * dashboard shows under a reply comes from the message's source_card_ids, never from its text.
 */
const SOURCE_WORD = '(?:ال)?(?:مصدر|مصادر|مرجع|مراجع)(?:\\s+(?:المعلومة|المعلومات|الرد|الإجابة))?|sources?|references?|citations?|sumber(?:\\s+(?:maklumat|informasi))?|rujukan|referensi';
const SOURCE_ANY = new RegExp(`(?<![\\p{L}])(?:${SOURCE_WORD})\\s*[*_]*\\s*[:：]`, 'iu');
const SOURCE_LINE = new RegExp(`^[\\s>*_•\\-–—([«"]*(?:${SOURCE_WORD})\\s*[*_]*\\s*[:：\\-–—]`, 'iu');
const CARD_ID = /(?<![\p{L}\d/.-])k-[a-z0-9]{2,}(?:-[a-z0-9]+)*(?![\p{L}\d])/u;
export const sourceLine = (text: string): boolean => {
  const s = String(text ?? '');
  return SOURCE_ANY.test(s) || s.split('\n').some((l) => SOURCE_LINE.test(l)) || CARD_ID.test(s.replace(URL_RE, ' '));
};
/** the reply without its whole citation lines (what is left inside a sentence is refused by the guard) */
export const stripSourceLines = (text: string): string =>
  String(text ?? '').split('\n').filter((l) => !SOURCE_LINE.test(l)).join('\n').replace(/\n{3,}/g, '\n\n').trim();
/**
 * 29 Dec 2026 (Ahmed — b1eae7fc: "The payload gives no price for them on your dates"): our own internal words never reach a guest, in
 * any language — the names of what the model is given (payload, context, field, null, JSON, tool, prompt, a snake_case key, an unfilled
 * {placeholder}, the knowledge base) and "the information provided". Returns the word found; one the hotel's own card uses passes
 */
/* What only ever names our own data is refused as it stands; a word a hotel also uses («check-in instructions», "the available information",
 * "kitchen tools", "rose fields", "a prompt reply", «حقول الورد») only where the sentence speaks of what the model was given (the review of 29 Dec 2026) */
const NOT_TOLD = "(?:do(?:es)?n[’']?t|do(?:es)? not|did(?:n[’']?t| not)|gives?|says?|states?|mentions?|has no|have no|is empty|contains? no|lacks?|only)";
const INTERNAL_RE: RegExp[] = [
  /\b(?:payload|json|undefined|metadata|schema|placeholder|database|parameters|dataset)\b/i,
  /\bnull\b(?! and void)/i,
  /\b(?:NaN|APIs?)\b/,
  /\btokens?\b(?! of\b)/i,
  /\b(?:variables|(?:the|this|a) variable)\b(?! (?:rates?|prices?|weather))/i,
  /\bprompts?\b(?!(?:,| and)? ?(?:reply|replies|response|responses|payment|arrival|departure|service|attention|assistance|help|support|confirmation|check|friendly|professional|courteous)\b)/i,
  /(?<!\b(?:kitchen|cooking|cleaning|barbecue|bbq|grilling|basic|serving|hair|shaving|grooming|repair|maintenance) )\btools?\b/i,
  /\bcontexts?\b/i,
  /(?<!\b(?:rose|flower|lavender|strawberry|football|soccer|sports?|playing|play|green|open|farm|grape) )\bfields?\b(?=\s+(?:is|are|was|were|has|have|says?|gives?|shows?|holds?|named|called|name|value|null|empty|missing)\b)|\b(?:empty|missing|required|date|price|text|data|input) fields?\b/i,
  /\b(?:the|this|user|model|tool|my) (?:input|output)\b/i,
  /\b(?:my|system|given|these internal|internal) instructions?\b|\binstructions? (?:i|we) (?:was|were|have been|am|are) given\b|\b(?:per|according to|following|follow) (?:my|our) instructions?\b|(?<!\b(?:check-in|check-out|arrival|parking|access|entry|safety|care|cancellation|payment) )\binstructions? (?:do(?:es)?n[’']?t|do(?:es)? not|says?|tells? (?:me|us)|forbids?|allows?)\b/i,
  /\b(?:knowledge (?:base|cards?)|source (?:cards?|ids?|text)|system message)\b/i,
  /\b(?:provided|given|supplied) (?:cards?|facts?|text)\b|\bfacts (?:provided|given|supplied)\b/i,
  new RegExp(`\\b(?:in|from|on|per|to|within|under) (?:the |our |my |this )?(?:provided|given|available|supplied) (?:information|data|details)\\b|\\b(?:provided|given|available|supplied) (?:information|data|details) (?:here |we have )?${NOT_TOLD}\\b`, 'i'),
  new RegExp(`\\b(?:in|from|on|per|to) (?:the )?(?:information|data|details) (?:provided|given|available|supplied)\\b|\\b(?:information|data|details) (?:provided|given|available|supplied) (?:here |to (?:me|us) )?${NOT_TOLD}\\b`, 'i'),
  /\b(?:information|data|details) (?:(?:i|we) (?:was|were|have been) given|(?:provided|given|supplied) to (?:me|us)|available to me)\b/i,
  /\b(?:konteks|basis data|pangkalan data|kad pengetahuan|kartu pengetahuan)\b/i,
  /\b(?:dalam|di|dari|daripada|pada|berdasarkan|menurut|mengikut) (?:maklumat|informasi|data) yang (?:diberikan|disediakan|tersedia)\b|\b(?:maklumat|informasi|data) yang (?:diberikan|disediakan|tersedia)(?: (?:di sini|kepada (?:saya|kami)))? (?:tidak|tiada|tak|belum|hanya)\b/i,
  /(?<![\p{L}\d/@.])[a-z]{2,}(?:_[a-z]+)+(?![\p{L}\d@])/u,
  /\{\w+\}|\[(?:TODO|MISSING|object)[^\]]*\]/,
  /(?<![ء-ي])(?:و|ف|ب|ل|ك)?(?:ال)?(?:بايلود|برومبت|جيسون|مدخلات|مخرجات|قاعدة البيانات|قاعدة المعرفة|بطاقة المعرفة|بطاقات المعرفة|المعطيات)(?![ء-ي])/u,
  /(?<![ء-ي])(?:في|من|حسب|وفق|بحسب|ضمن) السياق(?![ء-ي])|(?<![ء-ي])(?:ال)?سياق (?:المحادثة|المعطى|المتاح|المتوفر|المقدم)(?![ء-ي])|(?<![ء-ي])(?:و|ف)?السياق (?:لا|لم|غير|فارغ)(?![ء-ي])/u,
  /(?<![ء-ي])(?:هذا )?(?:ال)?حقل (?:السعر|التاريخ|الاسم|البيانات|النص|فارغ|غير|لا|[a-z])|(?<![ء-ي])الحقول (?:فارغة|الفارغة|المطلوبة|غير|لا|[a-z])/u,
  /(?<![ء-ي])(?:المعلومات|البيانات|التفاصيل) المعطاة(?![ء-ي])/u,
  /(?<![ء-ي])(?:و|ف)?(?:في|من|ضمن|حسب|بحسب|وفق|وفقًا ل|وفقا ل|بناءً على|بناء على|لل|بال)\s*(?:ال)?(?:معلومات|بيانات|تفاصيل) (?:المقدمة|المتاحة|المتوفرة|المزوّدة|المزودة)(?! (?:على|في|ب|عبر) ?(?:ال)?(?:موقع|صفح|رابط|تطبيق))(?![ء-ي])/u,
  /(?<![ء-ي])(?:المعلومات|البيانات|التفاصيل) (?:المقدمة|المتاحة|المتوفرة|المزوّدة|المزودة)(?: (?:هنا|لي|لنا|لدي|لدينا))? (?:لا|لم|ليس|ليست|غير)(?![ء-ي])/u,
];
export function internalWord(text: string, pay = ''): string | null {
  const s = String(text ?? '');
  for (const re of INTERNAL_RE) {
    const m = re.exec(s);
    if (m && !lower(pay).includes(lower(m[0]))) return m[0];
  }
  return null;
}
/**
 * 29 Dec 2026 (Ahmed — b7b96fcb: «لديناكل»): two Arabic words the model wrote without the space between them. The space is put back, so a
 * good reply never waits on it — and only where no correct word can stand (the review of 29 Dec 2026 — «لكننا», «لكنها», «يتوفران» were
 * split): «ة», «ى» and «ًا» only ever end a word; «لدينا», «يمكننا», «يسعدنا», «هذه», «هذا» take no ending; «لديك», «يمكنك», «وصولك»,
 * «مغادرتك» take the plural and the dual alone; every other word («لكن», «يتوفر», «نحن» …) only before «ال…»
 */
const ENDS_WORD = /(?<=[ء-غف-ي])(?:[ىة]|ًا|اً)(?=[ء-غف-ي])/gu;
const WHOLE_WORDS = /(?<![ء-ي])((?:و|ف)?(?:لدينا|يمكننا|يسعدنا|هذه|هذا))(?=(?!ما(?![ء-ي]))[ء-غف-ي]{2,})/gu;
const WITH_PLURAL = /(?<![ء-ي])((?:و|ف)?(?:لديك|يمكنك|وصولك|مغادرتك))(?=(?!(?:ما|من|م|ن)(?![ء-ي]))[ء-غف-ي]{2,})/gu;
const BEFORE_AL = /(?<![ء-ي])((?:و|ف)?(?:لكن|نحن|يتوفر|تتوفر))(?=ال[ء-غف-ي]{2,})/gu;
export const unjoin = (text: string): string => String(text ?? '').replace(ENDS_WORD, '$& ').replace(WHOLE_WORDS, '$1 ').replace(WITH_PLURAL, '$1 ').replace(BEFORE_AL, '$1 ');

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>()«»"“”]+|\b[a-z0-9.-]+\.(?:com|sa|net|org|gl|page)(?:\/[^\s<>()«»"“”]*)?/gi;
const EMOJI_RE = /\p{Extended_Pictographic}/u;

/** the plural address forms of the guest (Ahmed, 4 Nov 2026 — singular only), as whole words */
export const PLURAL_ADDRESS = ['يمكنكم', 'بإمكانكم', 'تستطيعون', 'تواصلوا', 'احجزوا', 'راسلونا', 'اتصلوا', 'أرسلوا', 'اختاروا', 'زوروا', 'لديكم', 'معكم', 'خدمتكم',
  'إقامتكم', 'حجزكم', 'نرحب بكم', 'تفضلوا',
  // H9 fix 3 (c115, the simulator 17 Nov 2026): the group and booking forms the model reached for
  'تحتاجون', 'تحتاجونها', 'تريدون', 'ترغبون', 'تودون', 'وصولكم', 'مغادرتكم', 'اسمكم', 'أسماءكم', 'غرفتكم', 'حجزتم', 'وصلتم', 'تصلون', 'ستصلون', 'أنتم',
  // 30 Dec 2026 (the final replay — «سجّلنا أنكم زوجان»)
  'أنكم', 'إنكم', 'أنّكم', 'إنّكم',
  'لكم', 'بكم', 'إليكم', 'عندكم', 'منكم', 'لخدمتكم', 'تخبرونا', 'أخبرونا', 'زودونا', 'اكتبوا', 'أرسلوا لنا'];
/** H9 fix 3 (Ahmed, 17 Nov 2026): a room price is the total of the guest's dates only — never «يبدأ من» / a lowest price */
export const FROM_PRICE_RE: RegExp[] = [
  /(?:يبد[أا]|تبد[أا]|ابتداء[ًا]?|بدء[ًا]?|اعتبارا|اعتبارًا)\s+(?:\S+\s+){0,2}?من\s+\d[\d,.]*\s*(?:ريال|ريالا|ريالات|ر\.س|sar)/u,
  /(?:أقل|اقل|أدنى|ادنى|أرخص|ارخص)\s+(?:سعر|الأسعار|الاسعار|الأسعار)/u,
  /\b(?:starting (?:at|from)|as low as|from)\s+sar\s*\d|\b(?:starting (?:at|from)|as low as)\s+\d[\d,.]*\s*(?:sar|riyals?)|\b(?:lowest|cheapest) (?:price|rate)s?\b/i,
];
/** H10 (Ahmed, 18 Nov 2026 — b3ae2a56: "We do not take bank transfers in advance", then staff accepted a transfer): a
 *  payment or transfer policy (how, when, by transfer, cash or card, prepayment, refunds) — refused unless a knowledge card
 *  in the payload states it; the question itself is always handed to the team (machine.ts) */
// (lab, 18 Nov 2026 — q075: "children up to 12 pay SAR 12.50" is a price, not a payment policy): the means and the timing
// of a payment only — never a bare «يدفع» / "pay" before an amount
export const PAYMENT_POLICY_RE: RegExp[] = [
  /(?:^|[^ء-ي])(?:و|ف|ب|ل)?(?:ال)?(?:سداد|تسديد|يسدد|يُسدَّد|يُسدد|تحويل|تحويل بنكي|حواله|حوالة|دفعه مسبقه|دفعة مسبقة|استرداد|استرجاع المبلغ|ايبان|آيبان|مدى|فيزا|نقدا|نقدًا|كاش|حساب بنكي|مقدمًا|مقدما)(?![ء-ي])/u,
  /(?:^|[^ء-ي])(?:و|ف|ب|ل)?(?:ال)?(?:دفع|يدفع|يُدفع|ندفع|تدفع)\s+(?:عند|في|مسبق|مقدم|قبل|اونلاين|أونلاين|إلكتروني|الكتروني|بالبطاق|نقد|كاش|عبر|بواسطة|من خلال)/u,
  /\b(?:prepay|prepayment|prepaid|bank transfers?|wire transfers?|transfers? (?:to|in advance)|iban|cash|credit cards?|debit cards?|mada|visa|mastercard|apple pay|refunds?|online payment)\b/i,
  /\b(?:pay|pays|paid|paying|payment)\s+(?:is\s+|are\s+)?(?:made\s+)?(?:at|on|upon|in advance|online|by|via|before|when you arrive|through)\b|\bno (?:pre)?payment\b|\bpayment (?:method|methods|is|on)\b/i,
];
export const paymentPolicy = (s: string): boolean => PAYMENT_POLICY_RE.some((re) => re.test(String(s ?? '')));
/** H10: an appointment line («بانتظارك في الموعد», "we look forward to hosting you") — only with a confirmed upcoming booking
 *  (41e1a3fb: written right after reception had cancelled the booking) */
export const APPOINTMENT_RE = /بانتظارك|في انتظارك|ننتظرك|ننتظر وصولك|بانتظار وصولك|نراك|نلقاك|نتطلع (?:إلى|الى) (?:استقبالك|لقائك|رؤيتك|وصولك)|موعد وصولك|look(?:ing)? forward to (?:hosting|welcoming|seeing|having) you|see you (?:soon|then|on|there)|we(?:'ll| will)? await you|until your arrival/i;

/** the first plural-address word of a text (named in the retry) */
export function pluralWord(text: string): string | null {
  for (const w of PLURAL_ADDRESS) if (has(text, w)) return w;
  return null;
}
/** facilities never affirmed unless a card in the payload states them (spec §2.5 rule 8) */
export const FACILITY_WORDS = ['مسبح', 'حمام سباحة', 'سبا', 'ساونا', 'توصيل من المطار', 'توصيل إلى المطار', 'نقل من المطار', 'نقل إلى المطار', 'جيم', 'نادي رياضي',
  'صالة رياضية', 'pool', 'swimming', 'spa', 'sauna', 'airport transfer', 'airport pickup', 'shuttle', 'gym', 'fitness'];
/** the rooftop restaurant while its knowledge is hidden (12 Nov 2026) */
export const ROOFTOP_WORDS = ['لاريو', 'lario', 'rooftop', 'روف توب', 'روفتوب', 'مطعم السطح'];
/** deposit words — always (Ahmed, 8 Oct 2026) */
export const DEPOSIT_WORDS = ['عربون', 'تأمين', 'مبلغ تأمين', 'deposit', 'security amount'];
/** rule 8 (13 Nov 2026): nothing that presents the reply as automated, and no claim to be a person — whole words */
export const SELF_WORDS_AR = ['ذكاء اصطناعي', 'الذكاء الاصطناعي', 'روبوت', 'بوت', 'مساعد', 'مساعد آلي', 'أنا', 'اسمي', 'موظف خدمة العملاء', 'إنسان', 'شخص حقيقي'];
/** «آلي» is matched by its exact letters: unified it would read «إلى» */
export const SELF_EXACT_AR = /(^|[^ء-ي])(?:و|ف|ب|ك|ل)?(?:ال)?آلي(?:ًا|ا)?(?![ء-ي])/u;
/** the first person singular (Ahmed, 14 Nov 2026 — the H6 gaps: q100 wrote «فلا أستطيع تأكيدهما هنا»): the reply speaks
 *  as the property, «نحن» — these verbs as whole words are refused. «أرسل» is also the singular imperative to the guest
 *  («أرسل لنا…»), which passes */
export const FIRST_PERSON_AR = ['أنا', 'أستطيع', 'أقدر', 'أعرف', 'أؤكد', 'أتأكد', 'سأتأكد', 'أرسل', 'سأرسل', 'أنصح', 'أقترح', 'أعتقد', 'أرى', 'أعتذر', 'أملك', 'أعطي', 'أساعد', 'أزود', 'أخبر'];
const IMPERATIVE_SEND = /(^|[^ء-ي])(?:و|ف)?أرسل\s+(?:لنا|إلينا)(?![ء-ي])/gu;
/** a first-person verb by its exact letters (unified, «أرسل» would read «ارسل» = the imperative too) */
export function firstPerson(text: string): string | null {
  const t = String(text ?? '').replace(IMPERATIVE_SEND, ' ');
  for (const w of FIRST_PERSON_AR) {
    const e = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(^|[^\\u0621-\\u064A])(?:و|ف)?(?:ب|ك|ل)?${e}(?:ك|ه|ها|هما|هم)?(?![\\u0621-\\u064A])`, 'u').test(t)) return w;
  }
  return null;
}
/** a line about what the reply cannot answer or confirm (Ahmed, 14 Nov 2026 — prompts.md §2 FACTS): the reply answers
 *  what the payload covers; the hand-off notice after it says the team continues. A fact «لا توجد…» is not one of these */
/** matched on the unified text (أ إ آ → ا, ة → ه): a few words may sit between the parts («لا تتوفر لدينا عنه معلومة») */
export const NON_ANSWER_AR: RegExp[] = [
  /لا (?:تتوفر|يتوفر|توجد|يوجد) (?:لدينا|عندنا)(?:\s+\S+){0,3}?\s+(?:معلومه|معلومات|تفاصيل|بيانات)/u,
  // 29 Dec 2026 (the replay): «لا توجد معلومة لدينا عن…», «لا يوجد لدينا فيه ما يؤكد…», «غير مذكور في التفاصيل», «ليس لدينا سعر …»
  /لا (?:تتوفر|يتوفر|توجد|يوجد) (?:معلومه|معلومات|بيانات)/u,
  /لا (?:يوجد|يتوفر|توجد|تتوفر) (?:لدينا|عندنا)(?:\s+\S+){0,2}?\s+ما (?:يوكد|يؤكد|يوضح|يثبت)/u,
  /(?:غير|ليس|ليست) (?:مذكور|مذكوره)(?![\p{L}])|لم (?:يذكر|تذكر)(?![\p{L}])/u,
  /(?:ليس|لا يوجد|لا يتوفر|لا تتوفر|لا توجد) (?:لدينا|عندنا)(?:\s+\S+){0,2}?\s+(?:سعر|اسعار)(?![\p{L}])/u,
  /(?:ليس|ليست) (?:لدينا|عندنا)(?:\s+\S+){0,2}?\s+(?:معلومه|معلومات|تفاصيل)/u,
  /لا (?:نملك|نعرف|نعلم)(?:\s+\S+){0,2}?\s*(?:معلومه|معلومات|تفاصيل)?/u,
  /لا (?:نستطيع|يمكننا|نقدر)(?: ان)? (?:نؤكد|تاكيد|نجزم|الجزم|نحدد|تحديد)/u,
  /لا (?:تتوفر|يتوفر) (?:لدينا )?هنا/u,
  /سيوافيك|سيفيدك/u,
  // H11 (the lab, 24 Nov 2026 — h10-21: «فلم يتوفر لدينا ما يؤكده»)
  /(?:لم|لا) (?:يتوفر|تتوفر|يتوافر) (?:لدينا|عندنا) ما (?:يوكد|يؤكد|يوضح|يثبت)/u,
  /لم (?:نتمكن|نستطع) من (?:تاكيد|التاكيد|تأكيد)/u,
];
/** the review of 7 Dec 2026: a promise of who follows up («سيتابع معك الاستقبال», "the team will contact you") */
export const FOLLOW_UP_AR: RegExp[] = [/(?:سيتابع|سيتواصل|سيكمل|سيرد|سيعود|سيقوم)\s+(?:معك|عليك|اليك|إليك)?\s*(?:\S+\s+){0,2}?(?:الاستقبال|فريق|الفريق|المبيعات|احد|موظف)/u,
  /(?:الاستقبال|فريق الاستقبال|الفريق|فريقنا|المبيعات|فريق المبيعات)\s+(?:سيتابع|سيتواصل|سيكمل|سيرد|سيعود)/u];
export const FOLLOW_UP_EN = /\b(?:will|'ll) (?:follow up|contact you|get back to you|reach out|be in touch|continue with you)\b|\bour (?:team|reception|sales team) will\b/i;
export const NON_ANSWER_EN = ["we don't have a price", 'we do not have a price', 'is not mentioned in', "we don't have that information", "we don't have information", 'we do not have information', "we can't confirm", 'we cannot confirm', "i can't confirm",
  'the reception will let you know', 'the team will let you know'];
/** dialect words (Modern Standard Arabic only — 13 Nov 2026; H6 pass 5: the model now writes small talk), as whole words;
 *  a word the payload itself holds passes (the «إياب» slogan «حيّاك دايم») */
export const DIALECT_AR = ['تمام', 'فطار', 'الفطار', 'بالفطار', 'وش', 'ايش', 'إيش', 'أبغى', 'ابغى', 'تبغى', 'تبي', 'أبي', 'زين', 'الحين', 'دحين', 'عشان', 'علشان', 'ليش', 'شلون', 'وايد', 'بس',
  'هلا', 'هلا والله', 'مو', 'يعطيك العافية', 'يعطيكم العافية', 'أبشر', 'ابشر', 'تامر', 'تأمر', 'طال عمرك', 'ازيك', 'إزيك', 'كده', 'دلوقتي',
  // S2e (26 Nov 2026, the lab's h11-19): the guest's own dialect echoed back («بكرة», «اليوم الجاي»)
  'بكرة', 'بكره', 'الجاي', 'اللي جاي'];
/** S2e: the Modern Standard Arabic the retry asks for in place of a dialect word (the ones a reply is likeliest to echo) */
export const DIALECT_MSA: Record<string, string> = {
  'تمام': 'حسنًا', 'فطار': 'إفطار', 'الفطار': 'الإفطار', 'بالفطار': 'مع الإفطار', 'بكرة': 'غدًا', 'بكره': 'غدًا', 'الجاي': 'القادم', 'اللي جاي': 'القادم', 'عشان': 'لأن / لكي', 'علشان': 'لأن / لكي', 'بس': 'فقط / لكن',
  'الحين': 'الآن', 'دحين': 'الآن', 'ليش': 'لماذا', 'وش': 'ماذا', 'ايش': 'ماذا', 'إيش': 'ماذا', 'زين': 'جيد', 'مو': 'ليس', 'أبغى': 'أرغب', 'ابغى': 'أرغب',
  'تبغى': 'ترغب', 'تبي': 'ترغب', 'أبي': 'أرغب', 'وايد': 'كثيرًا', 'شلون': 'كيف', 'كده': 'هكذا', 'دلوقتي': 'الآن', 'هلا': 'أهلًا بك', 'هلا والله': 'أهلًا بك',
  'أبشر': 'بكل سرور', 'ابشر': 'بكل سرور', 'يعطيك العافية': 'شكرًا لك', 'يعطيكم العافية': 'شكرًا لك', 'تامر': 'بكل سرور', 'تأمر': 'بكل سرور',
  'طال عمرك': 'حفظك الله', 'ازيك': 'كيف حالك', 'إزيك': 'كيف حالك',
};
/** 24 Dec 2026 (Ahmed): the same rules in Malay and Indonesian — read only for a reply in one of the two (GuardOptions.language) */
const xw = (s: string) => new RegExp(`(?<![\\p{L}])(?:${s})(?![\\p{L}])`, 'iu');
/**
 * «شقق مخدومة» in Malay, Indonesian and English (Ahmed, 24 Dec 2026): never in a reply, whatever its language — refused like the
 * shared list's «شقق مخدومة», and an automatic failure of a lab case (bannedTerms).
 */
export const SERVICED_TERMS: { term: string; re: RegExp }[] = [
  { term: 'pangsapuri servis', re: xw('pangsapuri[\\s-]+servis') },
  { term: 'apartmen servis', re: xw('apartmen[\\s-]+servis') },
  { term: 'apartemen servis', re: xw('apartemen[\\s-]+servis') },
  { term: 'serviced apartment', re: xw('serviced[\\s-]+apartments?') },
];
/** Ahmed, 24 Dec 2026: our words in a reply the model writes (prompts.md §12) — another word is sent back once with ours («wording»);
 *  a word alone never hands the guest to the team (engine.ts compose). «term» = the ones that also fail a lab case */
export const MSID_WORDING: Record<ExtraLang, { re: RegExp; use: string; term?: string }[]> = {
  ms: [
    { re: xw('semalam'), use: 'untuk satu malam', term: 'semalam' },
    { re: xw('pelepasan|perlepasan|keberangkatan|(?:tarikh|hari|waktu|masa) (?:keluar|berlepas|bertolak)'), use: 'daftar keluar' },
    { re: xw('pangsapuri(?: hotel)?'), use: 'apartmen hotel' },
  ],
  id: [
    { re: xw('keberangkatan'), use: 'check-out', term: 'keberangkatan' },
    { re: xw('(?:tanggal|tgl|hari|waktu|jam) (?:keluar|pulang|berangkat)'), use: 'check-out' },
    { re: xw('apartmen(?: hotel)?'), use: 'apartemen hotel' },
  ],
};
/** the terms that fail a lab case wherever a reply carries them (codes: a–z and _) */
export function bannedTerms(text: string, language: string): string[] {
  const t = String(text ?? '');
  const words = isExtra(language) ? MSID_WORDING[language].filter((x) => x.term && x.re.test(t)).map((x) => String(x.term)) : [];
  // 26 Dec 2026 (Ahmed): any source line in a guest reply fails the case
  if (sourceLine(t)) words.push('source line');
  return [...SERVICED_TERMS.filter((x) => x.re.test(t)).map((x) => x.term), ...words].map((x) => x.replace(/ /g, '_'));
}
export const MSID_RULES: { code: string; re: RegExp; unless?: (p: GuardPayload, pay: string) => boolean }[] = [
  // «شقق مخدومة» in any wording, and the plain "apartmen / pangsapuri" beside «servis»
  { code: 'forbidden:serviced', re: xw('(?:apartmen|apartemen|pangsapuri|unit|kondominium)\\s+(?:ber)?(?:servis|service|layanan|berkhidmat|khidmat|perkhidmatan)|serviced?') },
  { code: 'deposit', re: xw('deposit|cagaran|wang jaminan|uang jaminan|jaminan|uang muka|wang pendahuluan|dp') },
  { code: 'from_price', re: xw('(?:bermula|mulai|mula)\\s+(?:dari|daripada|dengan|pada)\\s+(?:harga\\s+)?(?:sar\\s*)?\\d[\\d,.]*|(?:serendah|paling murah|termurah|harga terendah)') },
  { code: 'first_person_msid', re: xw('saya|aku|sy') },
  { code: 'self_description', re: xw('robot|bot|pembantu maya|pembantu digital|asisten(?: virtual| digital)?|pembantu|kecerdasan buatan|kepintaran buatan|otomatis|automatik|manusia sebenar|manusia sungguhan') },
  { code: 'payment', re: xw('tunai|kartu kredit|kad kredit|kartu debit|kad debit|transfer bank|pindahan bank|pindahan wang|prabayar|bayar di muka|pengembalian dana|bayaran balik|(?:di)?bayar(?:an)? (?:di|saat|ketika|semasa|apabila|sebelum|melalui|secara|dengan)|pembayaran (?:di|saat|dilakukan|melalui|secara)'),
    unless: (p) => paymentPolicy(p.cards_text ?? '') },
  { code: 'appointment', re: xw('(?:kami )?(?:menantikan|menanti|menunggu|tunggu) (?:kedatangan|ketibaan|anda)|sampai jumpa|jumpa anda|sampai bertemu'), unless: (p) => p.confirmed_upcoming === true },
  { code: 'facility', re: xw('kolam(?: renang)?'), unless: (_p, pay) => /pool/i.test(pay) },
  { code: 'facility', re: xw('gim|gimnasium|gym|pusat kecergasan|pusat kebugaran|fitness'), unless: (_p, pay) => /gym|fitness/i.test(pay) },
  { code: 'facility', re: xw('(?:antar[- ]?jemput|jemputan|penjemputan|pengangkutan|transportasi|shuttle)(?: (?:ke|dari|dari dan ke|ke dan dari))? ?(?:bandara|lapangan terbang)|layanan antar[- ]?jemput|perkhidmatan jemputan'), unless: (_p, pay) => /airport (?:transfer|pickup)|shuttle/i.test(pay) },
  { code: 'rooftop', re: xw('restoran (?:di )?(?:atas )?(?:bumbung|atap)') },
  { code: 'non_answer', re: xw('kami (?:tidak|belum|tak) (?:memiliki|mempunyai|punya|ada|menemukan) (?:informasi|maklumat|detail|butiran)|kami (?:tidak|tak|belum) (?:dapat|bisa|boleh) (?:memastikan|mengesahkan|mengonfirmasi|mengkonfirmasi)|(?:informasi|maklumat) (?:ini |itu |tersebut )?(?:tidak|belum) tersedia') },
];
/** who follows up is the code's notice alone — never in a composed reply */
const MSID_FOLLOW_UP = xw('(?:tim|pasukan|resepsionis|penyambut tetamu|bagian penjualan|pasukan jualan|staf)(?: \\S+){0,2} (?:akan|segera) (?:menghubungi|membalas|membantu|menindaklanjuti|menyambung|melanjutkan|menjawab)|akan (?:dihubungi|kami hubungi)');
const MSID_DISCOUNT = xw('diskaun|diskon|potongan(?: harga)?|korting');
const MSID_CANCEL = xw('batal|batalkan|pembatalan|membatalkan|dibatalkan');
/** the ms / id reply's own problems (codes of `guard`) */
export function extraProblems(text: string, p: GuardPayload, pay: string, language: ExtraLang, handoffOk = false): string[] {
  const r: string[] = [];
  for (const x of MSID_RULES) if (x.re.test(text) && !x.unless?.(p, pay)) r.push(x.code);
  if (!handoffOk && MSID_FOLLOW_UP.test(text)) r.push('non_answer');
  if (MSID_DISCOUNT.test(text) && !(p.offers ?? []).some((o) => typeof o.base === 'number' && numberRuns(text).includes(String(Math.round(o.base))))) r.push('discount');
  if (MSID_CANCEL.test(text) && p.cancellation_sentence && !text.includes(p.cancellation_sentence)) r.push('cancellation');
  // written in the guest's language: never an English reply, never clearly the other of the two
  const w = readMsId([text.replace(/https?:\/\/\S+/g, ' ')]);
  if (w.en >= 3 && w.en >= w.ms + w.id + w.common) r.push('language');
  else if (language === 'ms' ? w.id >= w.ms + 2 : w.ms >= w.id + 2) r.push('language');
  return r;
}
export const SELF_WORDS_EN = ['ai', 'a.i.', 'bot', 'chatbot', 'robot', 'automated', 'automatic', 'assistant', 'virtual', 'i', "i'm", 'my name', 'human', 'real person', 'language model'];

const lower = (s: string) => s.toLowerCase();
/** Arabic letters unified for matching (hamza forms, ta marbuta, alef maqsura, diacritics) */
export const unify = (s: string) => lower(s).replace(/[ًٌٍَُِّْـ]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
const AR_LETTER = '[\\u0621-\\u064A]';

/** an Arabic whole word, with the common prefixes (و ف ب ك ل ال) and never followed by another letter */
function arWord(text: string, word: string): boolean {
  const w = unify(word).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');
  const re = new RegExp(`(^|[^\\u0621-\\u064A])(?:و|ف|ب|ك|ل)?(?:ال)?${w}(?!${AR_LETTER})`, 'u');
  return re.test(unify(text));
}
function enWord(text: string, word: string): boolean {
  const w = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');
  return new RegExp(`(^|[^a-z0-9'])${w}(?![a-z0-9'])`, 'i').test(text);
}
const has = (text: string, word: string) => (/[\u0600-\u06FF]/.test(word) ? arWord(text, word) : enWord(text, word));

/** every run of Western digits (a time 2:00 is two runs) */
export const numberRuns = (s: string) => (s.match(/\d+/g) ?? []).map((x) => x.replace(/^0+(?=\d)/, ''));

/** digit groups on one line, with spaces, hyphens, dots or brackets between them (a candidate phone number) */
const DIGIT_GROUPS = /[+(]?\d[\d  ().-]*\d/g;
/** a phone number in any common spacing (H6 gaps) — +966 53 662 2288 · +966536622288 · 00966 53 662 2288 ·
 *  053 662 2288 · 053-662-2288 · (053) 662 2288 · 536622288 — as its number: digits only, the international prefix and a
 *  Saudi trunk 0 resolved (05… = 9665…). Null for anything that is not a phone (a price, a time, a date, a list). */
export function phoneKey(raw: string): string | null {
  const s = raw.trim();
  let d = s.replace(/\D/g, '');
  if (d.length < 9 || d.length > 15) return null;
  if (s.startsWith('+')) return d;
  if (d.startsWith('00')) return d.slice(2);
  if (d.startsWith('966')) return d;
  if (d.startsWith('0')) return `966${d.slice(1)}`;
  if (/^5\d{8}$/.test(d)) return `966${d}`;
  return null;
}
/** every phone number of a text, with the span it takes */
export const phonesIn = (s: string) => [...String(s ?? '').matchAll(DIGIT_GROUPS)].map((m) => ({ raw: m[0], key: phoneKey(m[0]) })).filter((x): x is { raw: string; key: string } => !!x.key);
export const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
export const emailsIn = (s: string) => (String(s ?? '').match(EMAIL_RE) ?? []).map((e) => e.toLowerCase());

export interface GuardResult {
  ok: boolean;
  reasons: string[];
  /** H9 fix 3: what the retry names (the plural word found) */
  detail?: Record<string, string>;
}

/** 26 Dec 2026 (Ahmed's item 2): «الباقات متاحة حتى 31 ديسمبر» and «سعر الباقة ثابت لا يتغير بتاريخ المناسبة» are wrong — the packages
 *  go on, the price follows the occasion's date */
export const packageMisstated = (text: string): boolean => text.split(/[\n.؟!]+/).some((x) => {
  const ar = unify(x);
  if (/باق(?:ه|ات|اتنا|تنا)|الباق/.test(ar)
    && (/(?:متاح|متوفر|متوافر|تتوفر|نوفر|نقدم|ساري|مستمر|قائم)\S*\s+(?:\S+\s+){0,4}?(?:حتي|لغايه|الي)\s+(?:\S+\s+){0,2}?\d/.test(ar) && !/سعر|اسعار/.test(ar)
      || /(?:تنتهي|ينتهي|تتوقف)\s/.test(ar) && !/سعر|اسعار|عرض/.test(ar)
      || /(?:سعر|اسعار)\S*\s[^،]*?ثابت|لا\s+(?:يتغير|تتغير|يختلف|تختلف)\s[^،]*?(?:تاريخ|موعد|يوم)/.test(ar))) return true;
  return /\bpackages?\b/i.test(x)
    && (/\b(?:available|offered|valid|running|run|continue)\b[^,;]{0,40}\b(?:until|till|through|up to)\b[^,;]{0,20}\d/i.test(x) && !/\bprices?\b/i.test(x)
      || /\bpackages?\b[^,;]{0,30}\b(?:ends?|expires?)\b/i.test(x) && !/\b(?:prices?|offer)\b/i.test(x)
      || /\bprices?\b[^,;]{0,40}\bfixed\b|\bdo(?:es)?(?: not|n[’']t) (?:change|vary|depend)[^,;]{0,40}\bdate/i.test(x));
});
/** 26 Dec 2026 (Ahmed's item 9): no «ليس لدينا فرع في الرياض» and no plan or date about Riyadh */
export const riyadhMisstated = (text: string): boolean => text.split(/[\n.؟!]+/).some((x) => {
  const ar = unify(x);
  if (/الرياض/.test(ar) && (/(?:لا|ليس|ليست|لم|ما|غير)\s[^،]*?(?:فرع|فروع|فندق|موجود)|(?:فرع|فروع)[^،]*?(?:لا|ليس|غير)/.test(ar) || /قريبا|قادم|سنفتتح|سيفتتح|سيفتح|سنفتح|افتتاح|الايام القادمه|مستقبلا/.test(ar))) return true;
  return /\briyadh\b/i.test(x) && (/\b(?:no|not|without)\b|n[’']t\b|\btidak\b|\btiada\b|\bbelum\b/i.test(x) || /\b(?:soon|coming|opening|open(?:s|ed)?|plan(?:s|ned|ning)?|future|segera|akan)\b/i.test(x));
});

/** «ليس لدينا X», "we do not have X": X in none of the payload's texts → the word, else null (what we lack is said only from a card) */
export function unsourcedNo(text: string, payload: string): string | null {
  const pay = unify(payload);
  for (const m of unify(text).matchAll(/(?:ليس|ليست|لا يوجد|لا توجد|لا يتوفر|لا تتوفر)\s+(?:لدينا|عندنا)\s+[«"]?(\p{L}+)/gu)) {
    const stem = m[1].replace(/^(?:وال|بال|ال)/u, '').replace(/(?:ات|ين|ون|ه)$/u, '');
    if (stem.length >= 3 && !/^(?:معلوم|تفاصيل|بيان|سعر|اسعار|اي|عرض|عروض|غرف|حجز|توافر)/u.test(stem) && !pay.includes(stem)) return m[1];
  }
  // 30 Dec 2026 (the final replay — «لا توجد جلسة خارجية لدينا»): the same with «لدينا» at the end; the noun «يوجد / يتوفر» itself
  // follows «لا» («الجلسة الخارجية لا تتوفر لدينا» is caught above only when a noun follows)
  for (const m of unify(text).matchAll(/(?:لا يوجد|لا توجد|لا يتوفر|لا تتوفر)\s+[«"]?(\p{L}+)[»"]?(?:\s+\p{L}+){0,2}\s+(?:لدينا|عندنا)(?!\p{L})/gu)) {
    if (/^(?:لدينا|عندنا|في|علي|الي|من|هنا|حاليا)$/u.test(m[1])) continue;
    const stem = m[1].replace(/^(?:وال|بال|ال)/u, '').replace(/(?:ات|ين|ون|ه)$/u, '');
    if (stem.length >= 3 && !/^(?:معلوم|تفاصيل|بيان|سعر|اسعار|اي|عرض|عروض|غرف|حجز|توافر|استديو|جناح)/u.test(stem) && !pay.includes(stem)) return m[1];
  }
  for (const m of text.toLowerCase().replace(/’/g, "'").matchAll(/\b(?:we (?:do not|don't) have|there (?:is|are) no)\s+(?:a |an |any )?([a-z]{4,})/g)) {
    const stem = m[1].replace(/(?:ies|es|s)$/, '');
    if (!/^(?:information|detail|price|room|booking|availab|offer|other|separate|specific|extra)/.test(m[1]) && !pay.toLowerCase().includes(stem)) return m[1];
  }
  return null;
}

export function guard(reply: string, p: GuardPayload, o: GuardOptions): GuardResult {
  const r: string[] = [];
  const text = String(reply ?? '').trim();
  if (!text) return { ok: false, reasons: ['empty'] };
  const pay = p.text ?? '';
  // 0 · 26 Dec 2026: no source / citation line, no card id
  if (sourceLine(text)) r.push('source_line');
  // 0b · 29 Dec 2026: our internal words
  const internal = internalWord(text.replace(EMAIL_RE, ' ').replace(URL_RE, ' '), pay);
  if (internal) r.push('internal');
  // 1a · emails and phone numbers (H6 gaps): each one must be in the payload — a phone in any common spacing, an email
  // whatever its case — and is then taken out, so its domain is not read as a link nor its digits as numbers
  const payEmails = new Set(emailsIn(pay));
  let rest = text;
  for (const e of emailsIn(text)) if (!payEmails.has(e)) r.push('email');
  rest = rest.replace(EMAIL_RE, ' ');
  const payPhones = new Set(phonesIn(pay).map((x) => x.key));
  for (const ph of phonesIn(rest)) {
    if (!payPhones.has(ph.key)) r.push('phone');
    rest = rest.replace(ph.raw, ' ');
  }
  // 2 · links (checked first, then taken out so their digits do not count as numbers)
  const urls = rest.match(URL_RE) ?? [];
  for (const u of urls) {
    const clean = u.replace(/[.,،؛!?؟]+$/, '');
    let host = '';
    try {
      host = new URL(/^https?:/i.test(clean) ? clean : `https://${clean}`).hostname.toLowerCase();
    } catch {
      host = '';
    }
    if (!(host === 'armadaresidence.com' || host === 'www.armadaresidence.com' || pay.includes(clean))) r.push('link');
  }
  const noUrls = rest.replace(URL_RE, ' ');
  // 1b · H11 (882141b2, 20 Nov 2026 — «حجزك رقم [removed]» matched no reservation): a booking reference only as the
  // PAYLOAD writes it (the guest's own bookings, a reference the guest gave)
  for (const ref of text.match(/AR-\d{8}-[A-Z0-9]{4}/g) ?? []) if (!pay.includes(ref)) {
    r.push('ref');
    break;
  }
  // 1 · numbers: every one in the payload
  if (AR_DIGITS.test(text)) r.push('digits');
  const allowed = new Set(numberRuns(pay));
  for (const n of numberRuns(noUrls)) if (!allowed.has(n)) {
    r.push('number');
    break;
  }
  // 3 · the shared forbidden list, the plural address, deposit words, the rooftop, facilities without a card
  // the shared list is matched as the database matches it (internal.hub_card_check): its exact letters, lower case —
  // some terms differ from allowed words by one hamza only («اياب» / «إياب»)
  for (const w of o.forbidden) if (w && lower(text).includes(lower(w))) {
    r.push(`forbidden:${w}`);
    break;
  }
  // Ahmed, 24 Dec 2026: «شقق مخدومة» in Malay / Indonesian (and English), in a reply of any language
  if (SERVICED_TERMS.some((x) => x.re.test(text))) r.push('forbidden:serviced');
  const plural = pluralWord(text);
  if (plural) r.push('plural_address');
  // H9 fix 3: no «يبدأ من» / lowest price
  if (FROM_PRICE_RE.some((re) => re.test(text))) r.push('from_price');
  // H10: a payment or transfer policy only from a card; an appointment line only with a confirmed upcoming booking
  if (paymentPolicy(text) && !paymentPolicy(p.cards_text ?? '')) r.push('payment');
  if (APPOINTMENT_RE.test(text) && !p.confirmed_upcoming) r.push('appointment');
  // 29 Dec 2026 (the replay — «ليس لدينا جلسة خارجية», in no card): that we do not have something is a fact too — only from a source
  const absent = unsourcedNo(text, p.text);
  if (absent) r.push('negative');
  for (const w of DEPOSIT_WORDS) if (has(text, w)) {
    r.push('deposit');
    break;
  }
  for (const w of ROOFTOP_WORDS) if (has(text, w)) {
    r.push('rooftop');
    break;
  }
  for (const w of FACILITY_WORDS) if (has(text, w) && !has(pay, w)) {
    r.push('facility');
    break;
  }
  // 5 · a discount only with its base price (or «أسعار خاصة — اطلب عرض سعر»)
  if (/خصم|تخفيض|discount|%|٪|off\b/i.test(text) && !/أسعار خاصة|special (group )?rates/i.test(text)) {
    const bases = (p.offers ?? []).map((x) => x.base).filter((x): x is number => typeof x === 'number');
    if (!bases.some((b) => numberRuns(text).includes(String(Math.round(b))))) r.push('discount');
  }
  // 5b · 24 Dec 2026: the packages after their offer ended are no offer
  if (p.regular_only && /(?:^|[\s«(،])(?:و|ب|ف|ل)?(?:ال)?(?:عرض|عروض|خصم|خصومات|تخفيض)(?=[\s»)،.:؟!]|$)|بدلًا من|بدلا من|\boffers?\b|\bdiscount|\binstead of SAR/i.test(text)) r.push('offer_words');
  // 5c · 26 Dec 2026 (Ahmed): the packages never end and their price depends on the occasion's date; Riyadh — no «no branch» line
  // and no promise, only «فروعنا حاليًا في الطائف»
  if (packageMisstated(text)) r.push('package_dates');
  if (riyadhMisstated(text)) r.push('riyadh');
  // 6 · the conversation's language
  // (links left out: a URL is Latin in any language)
  const ar = (noUrls.match(/[\u0621-\u064A]/g) ?? []).length;
  const la = (noUrls.match(/[A-Za-z]/g) ?? []).length;
  if (o.language === 'ar' && la > ar) r.push('language');
  if (o.language !== 'ar' && ar > la) r.push('language');
  if (isExtra(o.language)) r.push(...extraProblems(text, p, pay, o.language, o.handoff_ok));
  // Ahmed, 24 Dec 2026: our own words in Malay / Indonesian — the words found and ours travel in `detail` (the retry names them)
  const wording = isExtra(o.language) ? MSID_WORDING[o.language].flatMap((x) => { const m = x.re.exec(text); return m ? [`«${m[0]}» → «${x.use}»`] : []; }).join(', ') : '';
  if (wording) r.push('wording');
  // 7 · shape
  if ([...text].length > o.max_chars) r.push('too_long');
  if ((text.match(/[?؟]/g) ?? []).length > 2) r.push('questions');
  if (/^\s*#/m.test(text) || /\*\*|__/.test(text)) r.push('markdown');
  if (!o.emoji_allowed && EMOJI_RE.test(text)) r.push('emoji');
  if ((text.match(/!/g) ?? []).length > 1) r.push('exclamation');
  // 6b · Modern Standard Arabic only (the payload's own words pass)
  // S2e: the word found travels in `detail` (the retry names it, the turn records it)
  let dialect: string | null = null;
  if (o.language === 'ar') for (const w of DIALECT_AR) if (arWord(text, w) && !arWord(pay, w)) {
    r.push('dialect');
    dialect = w;
    break;
  }
  // 8 · no self-description, no claim to be a person («مساعدتك» passes — a whole word only)
  if (SELF_WORDS_AR.some((w) => arWord(text, w)) || SELF_EXACT_AR.test(text) || SELF_WORDS_EN.some((w) => enWord(text, w))) r.push('self_description');
  // 8b · the first person singular (H6 gaps): «نحن», never «أستطيع» / «أؤكد» …
  if (firstPerson(text)) r.push('first_person');
  // 8c · no line about what the reply cannot answer or confirm (the notice after it does that)
  if (NON_ANSWER_AR.some((re) => re.test(unify(text))) || NON_ANSWER_EN.some((w) => text.toLowerCase().replace(/’/g, "'").includes(w))) r.push('non_answer');
  // 8d · who follows up is the code's notice alone (7 Dec 2026): «سيتابع معك الاستقبال» then the sales notice never again
  else if (!o.handoff_ok && (FOLLOW_UP_AR.some((re) => re.test(unify(text))) || FOLLOW_UP_EN.test(text))) r.push('non_answer');
  // 9 · the cancellation policy: the approved sentence, word for word
  if (/إلغاء|الإلغاء|cancel/i.test(text) && p.cancellation_sentence && !text.includes(p.cancellation_sentence)) r.push('cancellation');
  const detail: Record<string, string> = { ...(plural ? { plural } : {}), ...(internal ? { internal } : {}), ...(r.includes('language') ? { language: o.language } : {}), ...(dialect ? { dialect } : {}), ...(wording ? { wording } : {}), ...(absent ? { negative: absent } : {}) };
  return { ok: r.length === 0, reasons: [...new Set(r)], ...(Object.keys(detail).length ? { detail } : {}) };
}

/** the reason handed back to the model on the one retry (English, short) */
export const RETRY_REASONS: Record<string, string> = {
  empty: 'The reply was empty.',
  source_line: 'Never write where the information comes from: no «المصدر», "Source" or "Sumber" line and no card id. The ids go in "used_card_ids" only.',
  internal: 'The guest must never read our internal words (payload, context, field, null, JSON, tool, prompt, a key name, "the information provided"). Say only the fact itself in the hotel\'s own words, or leave it out.',
  digits: 'Use Western digits (0-9) only.',
  number: 'A number in the reply is not in the PAYLOAD. Use only numbers written in the PAYLOAD.',
  ref: 'A booking reference in the reply is not in the PAYLOAD. Never write a booking reference the PAYLOAD does not give.',
  phone: 'A phone number in the reply is not in the PAYLOAD. Give only the phone numbers written in the PAYLOAD.',
  email: 'An email address in the reply is not in the PAYLOAD. Give only the email addresses written in the PAYLOAD.',
  link: 'A link in the reply is not allowed. Use only links written in the PAYLOAD.',
  plural_address: 'Address the guest in the singular, never the plural — the guest is one person even when booking for a group («تحتاج»، «لديك»، «وصولك»، «اسمك»، «لك»), never «تحتاجون»، «لديكم»، «وصولكم»، «لكم».',
  from_price: 'Never write «يبدأ من», a lowest price or "starting at": a room price is only the total of the guest\'s own dates from the PAYLOAD quote.',
  deposit: 'Never mention a deposit or a security amount.',
  rooftop: 'Never mention a rooftop restaurant.',
  facility: 'Never mention a pool, spa, airport transfer or gym unless the PAYLOAD states it.',
  discount: 'A discount must appear with its base price from the PAYLOAD.',
  package_dates: 'The packages never end: only the offer PRICES have a last day. Never write that the packages are available until a date, or that a package price is fixed or does not change with the date. Give the prices of the PAYLOAD, and say «أسعار العرض لمناسبة حتى …» / "offer prices for an occasion up to …" only of the prices.',
  riyadh: 'About Riyadh or any other city say only that our properties are currently in Taif: Airport Road and Shafa Road. Never write that we have no branch there, never a plan, a date or a promise.',
  offer_words: 'The packages in the PAYLOAD are at their regular prices, not an offer: never write «عرض», «خصم», «بدلًا من», "offer", "discount" or "instead of". Give the packages, their items and their prices only.',
  language: 'Reply in the conversation language only.',
  too_long: 'The reply is too long. Keep it under the limit.',
  questions: 'Ask at most two questions.',
  markdown: 'No headings and no bold.',
  emoji: 'No emoji.',
  dialect: 'Write Modern Standard Arabic only, never dialect words (e.g. «وش», «أبغى», «زين», «الحين», «هلا», «أبشر», «يعطيك العافية»).',
  exclamation: 'At most one exclamation mark.',
  self_description: 'Never describe yourself and never use the words assistant, bot, AI, automated, or I. Speak as the property in the plural.',
  cancellation: 'Quote the PAYLOAD cancellation_sentence word for word, or do not mention cancellation.',
  negative: 'The PAYLOAD does not say that we lack this: never state it. Answer what the PAYLOAD covers and list the rest in "unanswered".',
  non_answer: 'Delete every sentence about what the PAYLOAD does not cover, about what you cannot confirm, or about who will tell the guest later (e.g. «لا تتوفر لدينا معلومة…», «سيوافيك الاستقبال…»). Keep only the facts the PAYLOAD gives and list the rest in "unanswered" — the system adds the hand-off notice after your reply.',
  payment: 'Never state how, when or by what means payment is made (transfer, cash, card, prepayment, refunds): the PAYLOAD cards do not state it. Leave the payment part out and list it in "unanswered".',
  appointment: 'The guest has no confirmed upcoming booking: never write an appointment line («بانتظارك في الموعد», "we look forward to hosting you"). End the reply without it.',
  wording: 'Use our own words for the stay, never another one.',
  'forbidden:serviced': 'Never "serviced apartment", «pangsapuri servis», «apartmen servis» or «apartemen servis»: write «apartmen hotel» in Malay, «apartemen hotel» in Indonesian, "hotel apartments" in English.',
  first_person_msid: 'Speak as the property («kami»), never «saya» or «aku».',
  first_person: 'Speak as the property in the first person plural («نستطيع», «نؤكد», «لدينا»), never the singular («أستطيع», «أؤكد», «أنا»). Do not mention what you cannot answer.',
};
export const retryReason = (reasons: string[], detail?: Record<string, string>) =>
  reasons.map((x) => (x.startsWith('forbidden:') && !RETRY_REASONS[x] ? 'A forbidden term was used; follow the WORDS rules.'
    : x === 'plural_address' && detail?.plural ? `${RETRY_REASONS[x]} The plural word «${detail.plural}» must become its singular form.`
    // S2e: the exact dialect word and its Modern Standard Arabic (never the same word again)
    : x === 'dialect' && detail?.dialect ? `${RETRY_REASONS[x]} The reply used the dialect word «${detail.dialect}»: remove it and write it in Modern Standard Arabic${DIALECT_MSA[detail.dialect] ? ` («${DIALECT_MSA[detail.dialect]}»)` : ''}. Never repeat a dialect word the guest wrote.`
    : x === 'negative' && detail?.negative ? `${RETRY_REASONS[x]} (It is about «${detail.negative}».)`
    : x === 'internal' && detail?.internal ? `${RETRY_REASONS[x]} Remove «${detail.internal}».`
    // 29 Dec 2026: the language named (319d4a27 — an English guest in a conversation that began in Arabic)
    : x === 'language' && detail?.language ? `${RETRY_REASONS[x]} Write the whole reply in ${{ ar: 'Arabic', en: 'English', ms: 'Malay', id: 'Indonesian' }[detail.language] ?? 'the conversation language'}, whatever language the earlier messages are in.`
    : x === 'wording' && detail?.wording ? `${RETRY_REASONS[x]} Replace ${detail.wording}.`
    : RETRY_REASONS[x] ?? x)).join(' ');
/** the reply's only problem is a word that is not ours: said once, then sent (never a reason to hand the guest to the team) */
export const wordingOnly = (g: GuardResult): boolean => g.reasons.length > 0 && g.reasons.every((x) => x === 'wording');
