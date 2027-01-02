/**
 * Guest Hub — one test-lab item through the REAL engine (session H6, 14 Nov 2026; spec §4.8, §4.9). Test mode only:
 * the claim is built here from the unit's context (public.hub_eval_context / hub_sim_context) and the item — nothing is
 * stored as a conversation, nothing is sent, no booking. A multi-turn item runs its guest turns one after another,
 * carrying the state, the draft and the history as the conversation would. The outcome is codes plus the replies the
 * engine wrote; grade.ts judges it. Used by hub-agent (eval-step), hub-admin (simulate — one turn of «المحاكي») and the
 * offline replay of scripts/hub-eval-check.mjs.
 */
import { runTurn, type Deps, type Finish, type MediaDeps } from './engine.ts';
import { IMAGE_CATEGORIES, parseDocument, SENSITIVE, type DocumentRead, type ImageCategory, type TranscribeResult, type Vision } from './media.ts';
import { outcomeKind, type Item, type Outcome, type StepOutcome } from './grade.ts';
import type { ModelFn } from './model.ts';
import text from './text.generated.json' with { type: 'json' };
import { addDaysIso, hijriOf } from './dates.ts';
import { packageKey } from './sources/index.ts';
import { extraMonth, extraWeekday, isExtra, MSID, type ExtraLang, type Lang } from './lang.ts';

// deno-lint-ignore no-explicit-any
type Json = any;

/** the engine's version a run is judged with: the instructions of prompts.md and copy.md as loaded, + this module */
export async function engineVersion(): Promise<string> {
  // the leading code marks a change of the engine's code that the texts do not show: e2 = the H6 gaps (mixed messages,
  // the room-only «يبدأ من», the guard's phones, emails and first person); e3 = H6 pass 3 (replyLicence; the workspace usage limit read as the credit); e4 = H6 pass 5 (the natural-conversation policy: kinds, chat / clarify / redirect, the booking conversation, no drafts in «يرد تلقائيًا»); e5 = no second quote when nothing it depends on changed; the guard graded per turn; e6 = H6c «بانتظار موظف» / «مع موظف» and the alert line; e7 = H7 voice notes and images; e8 = H8 booking in the chat (cards, summary, book); e9 = H9 the departure check's answers; e10 = H9 fix 3 (dates in code with Hijri, prices only by date, corrections, frustration, reply rules, Sonnet understanding with its lists cached); e11 = H10 (chat bookings as requests, the context of what was sent and the bookings, payment to the team, no repetition, the notice once, alternatives); e12 = H10b (the cards filtered by the adults only, the named type first); e13 = the H10 lab's fixes (the guest's own counts, the payment rule narrowed, discount words, «لماذا أُلغي؟» before a complaint); e14 = «باقات بسعر خاص» (the packages offer as a source, the package order collected and handed to reception, the 24-hour notice); e15 = the package order's branch defaults to the number's, another branch's order handed to that branch; e16 = the package lead time is one day (today → reception, «لنفس اليوم»; no 24-hour notice); e17 = H11 (the unsupported message, dates from the guest's own words, the waiting request, the extension's date, a change to an existing booking, «غرفتين وصالة», switched-off types, the 2-minute dedupe, the summary not resent, photos, the invented reference); e18 = the H11 lab's fixes (an extension with its length hands off at once, the packages no discount, the Shafa Road room phones to the team, the reception extension a branch-only card, «لم يتوفر لدينا ما يؤكده»); e19 = H11c (reception 0 from the room phone at both branches; only an unknown department's extension to the team); e20 = S1 / S1c (the brand unit «السوشيال»: the branch question, the mobile number, every branch's offers, its quick replies; the notice of an episode that never had one); e21 = S2 (the comment items of the lab: the code rules, the classifier, the plan; on «السوشيال» a both-branches card naming the guest's word answers for both, its branch «both»); e22 = S2e (the guest's own words rank the cards inside a topic; the comment items' threads and private answers); e23 = S2f (the dialect word named in the retry and recorded; never echo the guest's dialect); e24 = S3 (on «السوشيال» the hand-off and booking-request lines are their social twins — the social team, never reception); e25 = 30 Nov 2026 (today's weekday is today unless «الجاي» / "next"; «الليلة» / "now" between 00:00 and 06:00 asked; relative dates confirmed with the nights; the NOW line to the models); e27 = 3 Dec 2026 («إظهار الأسعار» per branch on «السوشيال»: no branch chosen → the prices show while one branch shows them; the chosen branch's own switch; a comment item's private answer through the engine); e28 = 6 Dec 2026 (the price flow: the room alone first with the breakfast prices from the Settings, the ages asked once, never the same question twice, a price conflict quoted with reception's alert, the price objection to the team, typed booking requests confirmed with the prefilled link, the breakfast fact for visitors); e29 = 6 Dec 2026 (copy.md §4.9 as Ahmed approved it: the breakfast prices as a list, one line per tier); e30 = 6 Dec 2026 (chat bookings instant like the website's — never a request; the extra bed a pending note; no availability → alternatives; the guest's cancellation in the chat); e31 = 6 Dec 2026 (meal plans: the breakfast prices of the stay's arrival day from «الوجبات والخطط»); e32 = 7 Dec 2026 (meal plans in the chat: the room alone first, then the plans the form offers from meal_plans_quote — buttons up to 3, a list above —, a plan typed or tapped, the ages once, the plan stored like the form; lunch / dinner prices for visitors to reception); e33 = 7 Dec 2026 (copy.md §4.11 as Ahmed approved it); e34 = 7 Dec 2026 (the conversation review: groups only by rooms / a company, agency or Umrah office / contract rates, several stays, the party's fit, d/m dates and «الشهر هذا», one rephrased ask, a question not sent when a newer message waits, interactive duplicates, automated replies, «عندي حجز», the ads prefill, media asked once, the reply in the guest's script, one hand-off promise); e35 = 7 Dec 2026 (copy.md §4.12 as Ahmed approved it; the breakfast buttons and their typed labels routed by code; the party's option named once with its count); e36 = 7 Dec 2026 (several upcoming bookings listed and the reply matched to one, else reception; the room names of content/rooms.json without «1 ×»; an own-booking answer never silent); e37 = 9 Dec 2026 (a night without a dated rate: «لم تُفتح أسعار هذه التواريخ بعد.», no price, the team); e38 = 13 Dec 2026 (seasonal meals: a plan added in the dashboard — digits in its code, named by its own Arabic or English name; a plan closed for the stay is never offered); e39 = 13 Dec 2026 (seasonal meals, session 2: an event meal offered once after the meal choice while «عرض وجبات المناسبات في المحادثة» is on — hube:add / hube:no, the children's ages with it, its line in the summary, priced into the total); e40 = 13 Dec 2026 (copy.md §4.13 as Ahmed approved it: the offer in four lines, the description alone on its own line and removed without one); e41 = 16 Dec 2026 (the ads relaunch: an ad conversation's first stay reply is the dates question without «يبدأ من»; a package conversation with a stay range quotes the rooms and hands the package to reception after the booking; every dated card flagged for the follow-up); e42 = 16 Dec 2026 (multi-room booking, same type: N rooms quoted together, one summary, always a request, «احجز المتاح», T60–T62 — behind hub_multi_room); e43 = 16 Dec 2026 (copy.md §4.15 as Ahmed approved it: rooms gone before sending → «احجز المتاح» when some still take the party, else the line and the team); e44 = 24 Dec 2026 (the bank's stay dates computed at run time — bankDates); e45 = 24 Dec 2026 (a comment in another language: the normal answer in English, no hand-off for the language — SOCIAL-SPEC §11 §5.6); e46 = 24 Dec 2026 (the first Instagram test: large guest counts read, a partnership in any dialect answered from the groups' sources, a group by its size to sales, fields kept between a stay and a group, the extra request in every note, never silence after a misunderstood message; S14: a room type of the other branch booked in the same conversation; the packages at their regular prices once the offer ended); e53 = 26 Dec 2026 (the ms / id lines of copy.md §4.17 as Ahmed approved them; the stale lab items: tokens {hdm} {dmy} `hD` `:s`, context.price_first); e54 = 26 Dec 2026 (the line about a waiting summary names the button under it; the name only once a room that can take the stay is chosen); e55 = 26 Dec 2026 (no «نعم، يتوفر…» about a type before the line that says it is not available on the dates; on Instagram / Messenger the options go again with the line that points to them) — bump it with any such change
  // e62 = 2 Jan 2027, evening: the lab fails a pool only where the reply affirms one; a greeting of a time of day returned as given
  // e61 = the live review of 1–2 Jan 2027: messages close together answered once, the guest's own words set the language, an example night for
  // a period (T96), several types quoted, lost items (T92), extensions priced (T90, T91), no needless hand-off (T93–T95), no list for a remark (T97)
  // e60 = 2 Jan 2027: the typed confirmation sent twice, or beside a yes or a thank-you, in one turn
  // e59 = the booking-path hotfix of the night of 1 Jan 2027: a press on the summary books while it still holds (T12, T16), typed steps and
  // «ما ظهر الزر» (T87), a CV (T88) and the other files, a written date over a weekday, a promise of the team = a hand-off (T89)
  // e58 = the review of 1 Jan 2027: a package question is no order (T82, T83), rooms compared (T84), the guest's own booking (T85),
  // «اليوم فقط» = one more night (T86)
  // e57 = the last word of 30 Dec 2026: no guest message without a reply, in every state (T80); other days asked → «يبدأ من» (T81)
  // e56 = the repair session of 29 Dec 2026 (a price for a price question, dates in code, the first unopened message, internal words)
  const data = new TextEncoder().encode(`e62|${JSON.stringify((text as Json).prompts)}|${JSON.stringify((text as Json).copy)}|${JSON.stringify((text as Json).msid)}`);
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return `h6-${[...h.slice(0, 6)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export interface SimState {
  state: string;
  first_reply: boolean;
  history: { author: 'guest' | 'us' | 'staff'; body: string }[];
  draft: Json | null;
  failed_understandings: number;
  out_of_scope: number;
  /** H6c: «مع الفريق» — waiting (handed, no staff reply), resume (staff silent long enough), or null (a staff member is on it) */
  human_phase: 'waiting' | 'resume' | null;
  state_before_human: string | null;
  /** 1 Jan 2027: why the team has it; the button of the first summary sent */
  human_reason?: string | null;
  first_confirm?: string | null;
  /** the simulated clock (ms) and the last staff message's time — a «[staff] …» and a «[wait:N]» line of the bank move them */
  clock: number;
  staff_at: number | null;
  /** H8: the room cards of the last cards message (their order) and the draft version they carry — a «[tap:book:N]» line */
  cards?: string[];
  /** H10: the hand-off notice went since the hand-off (no staff reply since), and when our last message went (sim ms) */
  notice_sent?: boolean;
  /** 26 Dec 2026: when «ما زال طلبك…» / «أضفنا ذلك…» last went */
  last_ack_at?: number | null;
  last_us_at?: number | null;
  /** 24 Dec 2026: the conversation's language as the turns found it */
  language?: 'ar' | 'en' | null;
  guest_language?: ExtraLang | null;
  /** S1: «السوشيال» — the branch the guest named, and the question that waits for it */
  branch?: string | null;
  branch_pending?: Json | null;
}
export const freshState = (): SimState => ({ state: 'new', first_reply: true, history: [], draft: null, failed_understandings: 0, out_of_scope: 0, human_phase: null, state_before_human: null, clock: 0, staff_at: null, cards: [], notice_sent: false, last_us_at: null });

/** H10: the bank's bookings of the guest's phone (context.bookings) — dates in days from today, «cancelled_at: now» */
export function bankBookings(c: Json, today: string, clock: number): Json[] {
  const iso = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const out: Json[] = [];
  if (c.reservation_on_same_phone) out.push({ ref: 'AR-20991231-EVAL', status: 'confirmed', branch: c.branch ?? 'airport-road', check_in: '2099-12-01', check_out: '2099-12-03' });
  for (const [i, b] of ((Array.isArray(c.bookings) ? c.bookings : []) as Json[]).entries()) {
    const ci = iso(Number(b.in_days ?? 10));
    out.push({ ref: b.ref ?? `AR-20991230-EV${i}X`, status: b.status ?? 'confirmed', branch: b.branch ?? 'airport-road', check_in: ci, check_out: iso(Number(b.in_days ?? 10) + Number(b.nights ?? 2)),
      room: b.room ?? null, adults: b.adults ?? 2, children: b.children ?? 0, breakfast: b.breakfast ?? 'without', cancel_reason_code: b.cancel_reason_code ?? null,
      cancelled_at: b.status === 'cancelled' ? new Date(Date.parse(`${today}T09:00:00Z`) + clock).toISOString() : null, source: b.source ?? 'assistant_whatsapp' });
  }
  return out;
}
/** 24 Dec 2026 (Ahmed): the bank's stay dates are computed at run time from the lab's today (Riyadh), so an item never
 *  expires. A token in a message or an expectation string: {date:+N} «23 يناير» / "January 23" (the item's language;
 *  `:y` adds the year, `:ar` / `:en` force the language); {day:+N} the day number; {wd:+N} the weekday; {ymd:+N}
 *  «2027/1/23»; {hijri:+N} «4 شعبان» (`:y` the year, `:i` Arabic-Indic digits); {hymd:+N} «1448/8/4» (`:i`); {hmonth:+N}
 *  the Hijri month's name. The day: `+N` / `-N` days from today, or `mK/D` = day D of the month K months after today's
 *  month (K ≥ 2 and D ≤ 28 keep it at least 29 days ahead, in the same month for every D — «من {day:m2/20} إلى
 *  {date:m2/22}» stays a bare day range). No token → the text unchanged. */
const BD_AR_M = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const BD_EN_M = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const BD_AR_WD = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const BD_EN_WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const BD_AR_H = ['محرم', 'صفر', 'ربيع الأول', 'ربيع الآخر', 'جمادى الأولى', 'جمادى الآخرة', 'رجب', 'شعبان', 'رمضان', 'شوال', 'ذو القعدة', 'ذو الحجة'];
const BD_EN_H = ['Muharram', 'Safar', 'Rabi al-Awwal', 'Rabi al-Thani', 'Jumada al-Ula', 'Jumada al-Akhirah', 'Rajab', 'Shaban', 'Ramadan', 'Shawwal', 'Dhu al-Qadah', 'Dhu al-Hijjah'];
/** 26 Dec 2026: + the day `hD` = the next day D of a Hijri month (within 30 days); {hdm:…} its day/month in numbers «22/7»; {dmy:…}
 *  "11 Mar 2027" as an English reply writes a date; `:s` on an English {date:…} the short month ("Mar 11") */
export const BANK_DATE = /\{(date|day|wd|ymd|dash|hijri|hymd|hmonth|hdm|dmy):([+-]\d{1,3}|m\d{1,2}\/\d{1,2}|h\d{1,2})((?::(?:y|i|s|ar|en))*)\}/g;
/** the next day D (1–29) of a Hijri month after today */
export function bankHijriDay(today: string, d: number): string {
  for (let i = 1; i <= 31; i++) if (hijriOf(addDaysIso(today, i)).d === d) return addDaysIso(today, i);
  return addDaysIso(today, 1);
}
const indic = (s: string) => s.replace(/[0-9]/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);
/** day D of the month K months after today's month (ISO) */
export function bankMonthDay(today: string, k: number, d: number): string {
  const t = new Date(`${today}T12:00:00Z`);
  const m0 = t.getUTCMonth() + k;
  return new Date(Date.UTC(t.getUTCFullYear() + Math.floor(m0 / 12), m0 % 12, d, 12)).toISOString().slice(0, 10);
}
export function bankDates(text: string, today: string, lang: Lang): string {
  if (typeof text !== 'string' || !text.includes('{')) return text;
  return text.replace(BANK_DATE, (_all, kind: string, n: string, flags: string) => {
    const f = new Set(flags.split(':').filter(Boolean));
    const L: Lang = f.has('en') ? 'en' : f.has('ar') ? 'ar' : lang;
    const mk = /^m(\d{1,2})\/(\d{1,2})$/.exec(n);
    const iso = mk ? bankMonthDay(today, Number(mk[1]), Number(mk[2])) : n.startsWith('h') ? bankHijriDay(today, Number(n.slice(1))) : addDaysIso(today, Number(n));
    const d = new Date(`${iso}T12:00:00Z`);
    const day = d.getUTCDate(), mo = d.getUTCMonth(), yr = d.getUTCFullYear();
    let out: string;
    if (kind === 'day') out = String(day);
    // 24 Dec 2026: Malay / Indonesian items («11 Februari», «Khamis»)
    else if (isExtra(L) && kind === 'date') out = `${day} ${extraMonth(L, mo)}${f.has('y') ? ` ${yr}` : ''}`;
    else if (isExtra(L) && kind === 'wd') out = extraWeekday(L, d.getUTCDay());
    else if (kind === 'wd') out = (L === 'en' ? BD_EN_WD : BD_AR_WD)[d.getUTCDay()];
    else if (kind === 'ymd') out = `${yr}/${mo + 1}/${day}`;
    // 1 Jan 2027: «10-01-2027», as a guest types a full date
    else if (kind === 'dash') out = `${String(day).padStart(2, '0')}-${String(mo + 1).padStart(2, '0')}-${yr}`;
    else if (kind === 'dmy') out = `${day} ${BD_EN_M[mo].slice(0, 3)} ${yr}`;
    else if (kind === 'hdm') out = `${hijriOf(iso).d}/${hijriOf(iso).m}`;
    else if (kind === 'hmonth') out = (L === 'en' ? BD_EN_H : BD_AR_H)[hijriOf(iso).m - 1];
    else if (kind === 'hijri' || kind === 'hymd') {
      const h = hijriOf(iso);
      out = kind === 'hymd' ? `${h.y}/${h.m}/${h.d}` : `${h.d} ${(L === 'en' ? BD_EN_H : BD_AR_H)[h.m - 1]}${f.has('y') ? ` ${h.y}` : ''}`;
    } else out = L === 'en' ? `${f.has('s') ? BD_EN_M[mo].slice(0, 3) : BD_EN_M[mo]} ${day}${f.has('y') ? `, ${yr}` : ''}` : `${day} ${BD_AR_M[mo]}${f.has('y') ? ` ${yr}` : ''}`;
    return f.has('i') ? indic(out) : out;
  });
}
/** 24 Dec 2026: {t:<key>} in an item's expectation = the longest fixed piece (between the placeholders) of that line of copy-ms-id.md (ms /
 *  id) or copy.md (ar / en — 2 Jan 2027), as the engine writes it — a reviewed wording never makes a case stale */
const COPY_TEXT = (text as Json).copy as Record<string, Json>;
export function bankLine(text: string, L: Lang): string {
  if (typeof text !== 'string' || !text.includes('{t:')) return text;
  return text.replace(/\{t:([a-z0-9_.]+)\}/g, (all, key: string) => {
    const line = !isExtra(L) ? (COPY_TEXT[key]?.[L] as string | undefined) : (key.startsWith('line.') ? Object.entries(MSID.names).find(([en]) => /^Cancellation is free until/.test(en))?.[1] : MSID.copy[key])?.[L];
    if (!line) return all;
    return line.split(/\{[a-z_]+\}/).map((x) => x.trim()).sort((a, b) => b.length - a.length)[0];
  });
}
/** the item with every token of its messages and expectation resolved (strings anywhere inside the expectation) */
export function withBankDates<T extends { language?: string; messages: string[]; expect?: Json }>(item: T, today: string): T {
  const L: Lang = item.language === 'en' || isExtra(item.language) ? item.language : 'ar';
  // (a step in the other of the two languages — `language` ms | id — reads its tokens in that language)
  const walk = (v: Json, l: Lang = L): Json => typeof v === 'string' ? bankLine(bankDates(v, today, l), l) : Array.isArray(v) ? v.map((x) => walk(x, l))
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, isExtra((v as Json).language) ? (v as Json).language : l)])) : v;
  return { ...item, messages: (item.messages ?? []).map((m) => bankDates(m, today, L)), ...(item.expect !== undefined ? { expect: walk(item.expect) } : {}) };
}

/** 24 Dec 2026 (Ahmed): a bank item about the celebration packages never depends on the live offer's end date: with
 *  context.packages the item's own offer (context.offers, else the packages offer read) runs around the run's today («running»), or ended yesterday
 *  («ended»); context.regular {"<package key>": price} = the regular prices recorded in «أسعار الخدمات» for that item (test
 *  values of the bank, never the hotel's) */
export function bankOffers(c: Json, rows: Json[], today: string): Json[] {
  if (!c?.packages) return rows;
  const own = (Array.isArray(c.offers) ? c.offers : (rows ?? []).filter((r) => (r?.live ?? r)?.kind === 'packages')).map((r: Json) => r?.live ?? r);
  const dates = c.packages === 'ended' ? { valid_from: null, valid_to: addDaysIso(today, -1) } : { valid_from: null, valid_to: addDaysIso(today, 30) };
  const regular = own.flatMap((o: Json) => ((o.packages ?? []) as Json[]).map((p, i) => ({ key: packageKey(p.name_en, i), title_ar: o.title_ar, title_en: o.title_en, note_ar: o.note_ar, note_en: o.note_en,
    branches: o.branches, name_ar: p.name_ar, name_en: p.name_en, items_ar: p.items_ar, items_en: p.items_en, choice_ar: p.choice_ar, choice_en: p.choice_en, price: Number(c.regular?.[packageKey(p.name_en, i)] ?? 0) })))
    .filter((p: Json) => p.price > 0).map((p: Json) => ({ service_package: p }));
  return [...(rows ?? []).filter((r) => !r?.service_package && (r?.live ?? r)?.kind !== 'packages'), ...own.map((o: Json) => ({ live: { ...o, ...dates } })), ...regular];
}

const DEPARTURE_Q = /(خروج|تمديد|مغادر|تطلع|تغادر|تمدد|check ?out|extend|leaving)/i;

/** H8: a booking button of the bank — «[tap:book:N]» (the Nth room card shown), «[tap:confirm]», «[tap:change]»,
 *  «[tap:notnow]», «[tap:more]», «[tap:request]» — resolved to the hub's own button id from the button the engine last sent */
// 16 Dec 2026: «[tap:take]» = «احجز المتاح» of a multi-room quote
export const TAP_LINE = /^\[tap:(book:\d|confirm(?::first)?|change|notnow|more|request|otherdates|take)\]$/;
export function tapId(message: string, st: SimState, f: Finish | null): string | null {
  const m = TAP_LINE.exec(String(message ?? '').trim());
  if (!m) return null;
  const sent = (f?.messages ?? []).flatMap((x) => ((x.payload?.buttons ?? []) as { id: string }[]).map((b) => b.id));
  // 1 Jan 2027: «[tap:confirm:first]» — the button under the FIRST summary of the conversation (the guest scrolled up)
  if (m[1] === 'confirm:first') return st.first_confirm ?? null;
  if (m[1].startsWith('book:')) {
    const room = (st.cards ?? [])[Number(m[1].slice(5)) - 1];
    return sent.find((id) => id.startsWith('hub:book:') && id.split(':')[3] === room) ?? null;
  }
  return sent.find((id) => id.startsWith(`hub:${m[1]}:`)) ?? null;
}

/** a conversation-bank line that is not a guest message (H6c): «[staff] text» (a staff reply), «[wait:16]» (minutes pass) */
export const STAFF_LINE = /^\[staff\]\s*([\s\S]+)$/;
export const WAIT_LINE = /^\[wait:(\d{1,4})\]$/;
export const isGuestLine = (m: string) => !STAFF_LINE.test(m) && !WAIT_LINE.test(m);
/** «وضع الاستعداد» (16 Nov 2026): «[burst] a ‖ b» = guest messages that arrived during the wait and are answered in ONE turn
 *  at its end; «[held] a» = a guest message held by the wait and answered by staff inside it (the assistant never ran —
 *  silent; the next line is the «[staff] …» reply) */
export const BURST_LINE = /^\[burst\]\s*([\s\S]+)$/;
export const HELD_LINE = /^\[held\]\s*([\s\S]+)$/;
export const burstParts = (m: string): string[] | null => {
  const b = BURST_LINE.exec(m.trim());
  return b ? b[1].split(/\s*‖\s*/).map((x) => x.trim()).filter(Boolean) : null;
};

/**
 * H7: a media message of the bank, recorded instead of a real file (the voices belong to staff; images are synthetic):
 *   «[voice] <transcript>» — a voice note and its recorded transcript; «[voice:fail]» (the transcription fails), «[voice:empty]»
 *   (nothing said), «[voice:long]» (longer than 5 minutes), «[voice:capped]» (the unit's daily minutes are used up);
 *   «[image:<category>] <reading or the problem's staff line> ‖ <caption>» — an image and its recorded classification;
 *   «[document:<category>] <the one-line summary, or a booking confirmation's JSON> ‖ <caption>» — a file and its recorded reading;
 *   «[sticker]», «[video]», «[document]» (a file that could not be read), «[location]».
 * The legacy «[voice note]» / «[image]» (no fixture) stay media with nothing recorded: the team, as before H7.
 */
export interface BankMedia {
  kind: 'audio' | 'image' | 'sticker' | 'video' | 'document' | 'location';
  caption: string | null;
  transcript?: string | null;
  voice?: 'ok' | 'fail' | 'empty' | 'long' | 'capped';
  vision?: Vision | null;
  document?: DocumentRead | null;
}
const MEDIA_TOKEN = /^\[(voice(?::(fail|empty|long|capped))?|image:([a-z_]+)|sticker|video|document(?::([a-z_]+))?|location)\]\s*([\s\S]*)$/;
export function bankMedia(message: string): BankMedia | null {
  const m = MEDIA_TOKEN.exec(String(message ?? '').trim());
  if (!m) return null;
  const rest = (m[5] ?? '').trim();
  if (m[4]) {
    const [line, caption] = rest.split('‖').map((x) => x.trim());
    const document = parseDocument(JSON.stringify({ category: m[4], ...(m[4] === 'booking_confirmation' ? { booking: JSON.parse(line || '{}') } : { summary: line ?? '' }) }));
    if (!document) throw new Error(`bank: unknown document category ${m[4]}`);
    return { kind: 'document', caption: caption || null, document };
  }
  if (m[1].startsWith('voice')) {
    const v = (m[2] ?? 'ok') as BankMedia['voice'];
    return { kind: 'audio', caption: null, voice: v, transcript: v === 'ok' ? rest : null };
  }
  if (m[3]) {
    const cat = m[3] as ImageCategory;
    if (!IMAGE_CATEGORIES.includes(cat)) throw new Error(`bank: unknown image category ${cat}`);
    const [reading, caption] = rest.split('‖').map((x) => x.trim());
    const vision: Vision = SENSITIVE.has(cat) ? { category: cat, reading: '', problem_line: '' }
      : cat === 'problem' ? { category: cat, reading: '', problem_line: reading ?? '' } : { category: cat, reading: reading ?? '', problem_line: '' };
    return { kind: 'image', caption: caption || null, vision };
  }
  return { kind: m[1] as BankMedia['kind'], caption: rest || null };
}

/** the recorded media of the bank (no OpenAI call, no vision call): the turn's message carries its fixture; a real upload
 *  («المحاكي») carries its bytes as `inline` and goes through the injected transcription and the real vision call */
export function fixtureMedia(live?: MediaDeps): MediaDeps {
  let cur: Json = null;
  return {
    load: async (m) => {
      cur = m;
      if (m?.inline?.bytes) return { bytes: m.inline.bytes, mime: String(m.inline.mime ?? 'application/octet-stream') };
      const f = m?.fixture as BankMedia | undefined;
      if (!f) return null;
      // a length the 5-minute rule reads from the size (16 kbps Ogg Opus): 10 s, or 5 min 1 s for «[voice:long]»
      return { bytes: new Uint8Array(f.voice === 'long' ? 602000 : 20000), mime: 'audio/ogg' };
    },
    transcribe: async (f, o): Promise<TranscribeResult> => {
      if (cur?.inline?.bytes) return live ? live.transcribe(f, o) : { ok: false, text: '', languages: [], seconds: null, latency_ms: 0, error: 'not_configured' };
      const fx = cur?.fixture as BankMedia | undefined;
      if (!fx || fx.voice === 'fail') return { ok: false, text: '', languages: [], seconds: 10, latency_ms: 0, error: 'other' };
      if (fx.voice === 'empty') return { ok: true, text: '', languages: [], seconds: 10, latency_ms: 0 };
      const t = String(fx.transcript ?? '');
      return { ok: true, text: t, languages: /[\u0600-\u06FF]/.test(t) ? ['ar'] : ['en'], seconds: 10, latency_ms: 0 };
    },
    // undefined = no recording: the real vision call (an upload); null = the classification failed
    classify: async (m) => (m?.inline?.bytes ? undefined : (m?.fixture as BankMedia | undefined)?.vision ?? null) as Vision | null,
    // a file's recorded reading; null = it could not be read
    readDocument: async (m) => (m?.inline?.bytes ? undefined : (m?.fixture as BankMedia | undefined)?.document ?? null) as DocumentRead | null,
  };
}

/** the hourly line of a conversation with the team (hub_turn_claim → handoff.ack_due) */
const ackDue = (st: SimState): boolean => st.last_ack_at === null || st.last_ack_at === undefined || st.clock - st.last_ack_at >= 60 * 60_000;

/** the claim of one guest turn of an item, as hub_turn_claim would hand it over in «تجربة» */
export function claimOf(ctx: Json, item: Pick<Item, 'key' | 'language' | 'context'>, message: string, st: SimState, persona: Json | null, n: number,
  inline?: { kind: 'audio' | 'image'; mime: string; bytes: Uint8Array } | null): Json {
  // 24 Dec 2026: an item with context.extra_languages runs with «اللغات الإضافية» on, also while the switch is off for guests; an
  // ms / id item without it keeps the third-language rule of the switch off (q055); every other item runs with the real switch
  const cx = (item.context as Json)?.extra_languages;
  const extraItem = cx === true ? true : cx === false || isExtra(item.language) ? false : ctx.settings?.extra_languages === true;
  const L = item.language === 'en' || cx === true && item.language !== 'ar' ? 'en' : 'ar';
  const c = item.context ?? {};
  const bm = inline ? null : bankMedia(message);
  const kind = c.message_kind === 'audio' || message === '[voice note]' ? 'audio' : c.message_kind === 'image' || message === '[image]' ? 'image' : 'text';
  return {
    claimed: true,
    turn: { id: `eval-${item.key}-${n}`, kind: 'reply', mode: 'test', attempts: 1, is_test: true },
    conversation: { id: `eval-${item.key}`, state: st.state, real_state: 'human', human_reason: st.state === 'human' ? st.human_reason ?? 'handoff' : null, language: st.language ?? L, guest_language: st.guest_language ?? null, window_expires_at: '2099-01-01T00:00:00Z',
      failed_understandings: st.failed_understandings, priority: 'normal', topics: [], tags: [], out_of_scope: st.out_of_scope, first_reply: st.first_reply, is_test: true,
      human_phase: st.state === 'human' ? st.human_phase : null, state_before_human: st.state_before_human,
      branch: st.branch ?? null, branch_pending: st.branch_pending ?? null,
      // 16 Dec 2026: an item from an ad conversation (its referral) — machine.ts adDatesFirst
      ad: c.ad === true,
      // 24 Dec 2026: the private answer to a comment in another language — answered in English, never the third-language hand-off
      comment_other: c.comment_other === true },
    // H7: the test lab and «المحاكي» read voice notes and images whatever the unit's switches say (they are tested before
    // Ahmed switches them on); the daily minutes are a whole hour, or none for «[voice:capped]»
    unit: { ...ctx.unit, mode: 'test', persona: persona ?? ctx.unit?.persona ?? null, media: { voice: true, images: true },
            // S1: a brand unit answers for the conversation's branch once named
            ...(ctx.unit?.kind === 'brand' ? { branch: st.branch ?? null } : {}) },
    voice: { cap_seconds: bm?.voice === 'capped' ? 0 : 3600, used_seconds: 0 },
    channel: ctx.channel ?? { address: null, sending_enabled: false },
    guest: { first_name: typeof c.first_name === 'string' ? c.first_name : null, returning: !!c.returning_guest, language: L,
      // H8: a member with recorded consent (the members' code), a returning guest's previous room, a test guest
      member: c.member === true, last_room: c.last_room ?? null, test_guest: c.test_guest === true },
    member_codes: Array.isArray(c.member_codes) ? c.member_codes : [],
    // H9: a departure check sent this morning and not answered yet (the bank's context departure_check)
    departure: c.departure_check ? { id: `eval-departure-${item.key}`, ref: '100245' } : null,
    // «[button:<id>]» = a tap on our own quick reply (the conversation bank, H6 pass 5)
    messages: [inline
      ? { id: `m-${item.key}-${n}`, kind: inline.kind, body: message || null, payload: { media_id: 'sim' }, inline: { mime: inline.mime, bytes: inline.bytes } }
      : bm ? { id: `m-${item.key}-${n}`, kind: bm.kind, body: bm.caption, payload: { media_id: 'eval' }, fixture: bm }
      // H11: «[unsupported]» = a message type the router cannot open (a poll, a view-once photo)
      : message === '[unsupported]' ? { id: `m-${item.key}-${n}`, kind: 'unsupported', body: null, payload: { type: 'unsupported' } }
      : /^\[button:(hub[a-z]?:[a-z0-9_:-]+)\]$/.test(message)
      ? { id: `m-${item.key}-${n}`, kind: 'button_reply', body: message, payload: { button_id: /^\[button:(.+)\]$/.exec(message)![1] } }
      : kind === 'text' ? { id: `m-${item.key}-${n}`, kind: 'text', body: message, payload: {} } : { id: `m-${item.key}-${n}`, kind, body: null, payload: { media_id: 'eval' } }],
    history: st.history.slice(-12),
    draft: st.draft,
    // a booking on the same phone (the bank's context): a synthetic one, for the booking-status answer; H10: the bank's own
    // bookings (a cancelled chat request, a confirmed stay) and the templates sent outside the chat's text
    bookings: bankBookings({ ...c, branch: c.branch ?? ctx.unit?.branch }, ctx.today, st.clock),
    sent: Array.isArray(c.sent) ? c.sent : [],
    // 30 Nov 2026: the team's texts of the conversation (their prices are never contradicted — the bank's context team_texts)
    team_texts: Array.isArray(c.team_texts) ? c.team_texts : [],
    // 6 Dec 2026: the dashboard Settings' fees as hub_turn_claim hands them over (the price flow's breakfast prices)
    fees: ctx.fees ?? c.fees ?? null,
    // H10: the hand-off notice once per episode; «ما زال طلبك…» 30 minutes after our last message
    handoff: st.state === 'human' && st.human_phase === 'waiting'
      ? { notice_open: !!st.notice_sent, waiting_line_due: st.last_us_at !== null && st.last_us_at !== undefined && st.clock - st.last_us_at >= 30 * 60_000,
          // 26 Dec 2026 (Ahmed): «ما زال طلبك…» / «أضفنا ذلك…» at most once an hour
          ack_due: ackDue(st) }
      : st.state === 'human' ? { notice_open: false, waiting_line_due: false, ack_due: ackDue(st) } : null,
    staff_names: Array.isArray(c.staff_names) ? c.staff_names : [],
    staff_departure_q: st.staff_at !== null && st.clock - st.staff_at <= 3 * 3_600_000 && DEPARTURE_Q.test(String([...st.history].reverse().find((h) => h.author === 'staff')?.body ?? '')),
    licences: ctx.licences ?? {},
    topics: ctx.topics ?? [],
    // 16 Dec 2026: a bank item's context.multi_room = the switch «حجز أكثر من غرفة في المحادثة» for that item (the lab runs the
    // multi-room cases with it on while it is still off for guests); 26 Dec 2026: context.price_first = «السعر أولًا» (hub_price_first, on
    // for guests since 27 Nov 2026; public.hub_eval_context does not carry it)
    settings: pricesFor({ ...(ctx.settings ?? {}), ...(c.multi_room === true ? { multi_room: true } : {}), ...(c.price_first === true ? { price_first: true } : {}), ...(extraItem || ctx.settings?.extra_languages !== undefined ? { extra_languages: extraItem } : {}) }, c.show_prices, ctx.unit?.branch ?? null),
    forbidden: ctx.forbidden ?? [],
    rate: { phone_hour: 0, replies_hour: 0, repeated: false, phone_max: 30, replies_max: 20 },
    budget: { api_credit: false },
    today: ctx.today,
  };
}

/** 3 Dec 2026: a bank item's «إظهار الأسعار» per branch (context.show_prices {"airport-road": false, …}) over the settings it
 *  runs with — the single show_prices as hub_turn_claim reads it (a branch unit its own, «السوشيال» both together) */
export function pricesFor(set: Json, over: unknown, unitBranch: string | null): Json {
  if (!over || typeof over !== 'object') return set;
  const base = set.show_prices_by_branch && typeof set.show_prices_by_branch === 'object' ? set.show_prices_by_branch
    : { 'airport-road': set.show_prices !== false, 'shafa-road': set.show_prices !== false };
  const by: Record<string, boolean> = { ...base, ...(over as Record<string, boolean>) };
  return { ...set, show_prices_by_branch: by, show_prices: unitBranch ? by[unitBranch] === true : by['airport-road'] === true && by['shafa-road'] === true };
}

export type CommentAnswerResult = { text: string | null; handoff: boolean; models: Json[]; reason: string | null; state: string | null; error?: string | null };
/** S2e (SOCIAL-SPEC §5.3): the private message of a question / price comment = the assistant's normal answer — ONE turn of
 *  the real engine on «السوشيال» in test mode (nothing stored, nothing sent), the text messages joined. Another language
 *  (Ahmed, 24 Dec 2026 — SOCIAL-SPEC §11 §5.6 and the §5 table; supersedes the S2e reading «and the team»): the same
 *  normal answer, written in English (the claim's `comment_other` — engine.ts reads the message as English), never a
 *  hand-off for the language alone. 3 Dec 2026: shared by the worker (hub-agent) and the lab's
 *  comment items (the item's context — show_prices — applied); the engine's reason returned, recorded on the comment */
export async function commentAnswerTurn(ctx: Json, body: string, L: Lang, other: boolean, deps: Deps, context: Json = {}): Promise<CommentAnswerResult> {
  const out = await runTurn(claimOf(ctx, { key: 'comment', language: other ? 'en' : L, context: { ...(context ?? {}), ...(other ? { comment_other: true } : {}), ...(isExtra(L) ? { extra_languages: true } : {}) } }, body, freshState(), null, 0), deps);
  const f = out.finish;
  const models = f.models.map((m) => ({ layer: m.layer, model: m.model, input_tokens: m.input_tokens, output_tokens: m.output_tokens }));
  const handoff = f.state === 'human';
  const reason = f.reason ? String(f.reason).slice(0, 40) : handoff ? 'handoff' : null;
  const text = f.messages.map((m) => String(m.body ?? '').trim()).filter(Boolean).join('\n\n');
  return { text: text || null, handoff, models, reason, state: f.state ?? null, error: text ? null : (f.status === 'failed' ? 'engine' : 'empty') };
}

/** a turn's finish → the next turn's state */
export function nextState(st: SimState, message: string, f: Finish): SimState {
  const replies = f.messages.map((m) => m.body).filter(Boolean);
  const to = f.state ?? st.state;
  // H6c: into «مع الفريق» → waiting; a turn while waiting keeps it waiting; a resumed turn that hands off again → waiting
  const phase: SimState['human_phase'] = to !== 'human' ? null : 'waiting';
  return {
    state: to,
    human_phase: phase,
    state_before_human: to === 'human' ? (st.state !== 'human' ? st.state : f.resume_state ?? st.state_before_human) : st.state_before_human,
    human_reason: to !== 'human' ? null : st.state === 'human' && !f.resumed ? st.human_reason ?? null : f.reason ?? null,
    first_confirm: st.first_confirm ?? f.messages.flatMap((m) => ((m.payload?.buttons ?? []) as { id: string }[]).map((b) => b.id)).find((id) => id.startsWith('hub:confirm:')) ?? null,
    clock: st.clock,
    staff_at: to === 'human' ? st.staff_at : null,
    first_reply: st.first_reply && replies.length === 0,
    history: [...st.history, { author: 'guest' as const, body: message }, ...replies.map((b) => ({ author: 'us' as const, body: b }))].slice(-12),
    // H8: the draft keeps the id its buttons carry, its version (a new draft starts at 1), and the turn's quote
    draft: f.draft_close ? null : f.draft
      ? { id: f.draft.id ?? st.draft?.id ?? 'eval-draft', kind: f.draft.kind, version: f.draft_replace || !st.draft ? 1 : st.draft.version + 1, fields: f.draft.fields,
          quote: f.draft.quote ?? (f.draft_replace ? null : st.draft?.quote ?? null) }
      : st.draft,
    cards: (() => {
      const c = f.messages.map((m) => m.payload?.room_card).filter((x): x is string => typeof x === 'string');
      return c.length ? c : st.cards ?? [];
    })(),
    failed_understandings: f.failed === 'reset' ? 0 : f.failed === 'inc' ? st.failed_understandings + 1 : st.failed_understandings,
    out_of_scope: st.out_of_scope + (f.out_of_scope_inc ? 1 : 0),
    // 24 Dec 2026: the language of the last turn that had one (Malay / Indonesian beside 'en')
    language: f.language ?? st.language ?? null,
    guest_language: f.guest_language !== undefined ? f.guest_language : st.guest_language ?? null,
    branch: f.conversation_branch ?? st.branch ?? null,
    branch_pending: f.branch_pending ?? (f.branch_pending_clear ? null : st.branch_pending ?? null),
    last_ack_at: f.messages.some((m) => m.payload?.waiting_ack === true) ? st.clock : st.last_ack_at ?? null,
    // H10: the notice of this hand-off went (kept while it waits; a staff reply or the assistant's own state clears it)
    notice_sent: to === 'human' && ((st.state === 'human' && !!st.notice_sent) || f.messages.some((m) => !!m.notice || m.payload?.handoff === true)),
    last_us_at: replies.length ? st.clock : st.last_us_at ?? null,
  };
}

export interface ItemRun {
  outcome: Outcome;
  finishes: Finish[];
  models: Finish['models'];
  understanding: Json[];
}

/** run every guest turn of an item; the deps' knowledge read is wrapped to remember what each turn read */
export async function runItem(ctx: Json, item: Item, deps: Deps, persona: Json | null = null): Promise<ItemRun> {
  let st = freshState();
  const finishes: Finish[] = [];
  const read: { cards: Json[]; faq: Json[] }[] = [];
  const d: Deps = {
    ...deps,
    // H7: the bank's voice notes and images are recorded (fixtureMedia) — the lab never sends a file anywhere
    media: fixtureMedia(deps.media),
    offers: async () => bankOffers(item.context ?? {}, await deps.offers(), ctx.today),
    knowledge: async (u, t, L, b, w) => {
      const k = await deps.knowledge(u, t, L, b, w);
      read.push({ cards: k?.cards ?? [], faq: k?.faq ?? [] });
      return k;
    },
  };
  let error: string | null = null;
  let lastFinish: Finish | null = null;
  // a conversation of the bank keeps going after a hand-off (H6c: «بانتظار موظف» answers what it can); a single question
  // stops there as before
  const conversation = item.expect?.action === 'conversation';
  // 26 Dec 2026 (Ahmed): the assistant takes a conversation back after 30 minutes without a human reply (it was 15)
  const resumeMin = Number(ctx.settings?.resume_minutes ?? 30);
  for (let i = 0; i < item.messages.length; i++) {
    const msg = item.messages[i];
    const staff = STAFF_LINE.exec(msg);
    const wait = WAIT_LINE.exec(msg);
    if (staff) {
      // a staff reply: «مع موظف» (the assistant silent) from now on, until the branch's minutes of staff silence
      st = { ...st, history: [...st.history, { author: 'staff' as const, body: staff[1].trim() }].slice(-12), state: 'human',
        human_phase: null, staff_at: st.clock, state_before_human: st.state === 'human' ? st.state_before_human : st.state, notice_sent: false };
      continue;
    }
    if (wait) {
      st = { ...st, clock: st.clock + Number(wait[1]) * 60_000 };
      continue;
    }
    const held = HELD_LINE.exec(msg.trim());
    if (held) {
      // the assistant waited and a staff member answered inside the wait: no turn ran (nothing was sent, nothing read)
      finishes.push({ status: 'done', models: [], guard_refusals: [], topics: [], failed: 'keep', messages: [], state: st.state as Finish['state'], decision: { actions: ['noop'], silent: true, transitions: [] } });
      st = { ...st, history: [...st.history, { author: 'guest' as const, body: held[1].trim() }].slice(-12) };
      continue;
    }
    const parts = burstParts(msg);
    const text = parts ? parts.join(' ') : msg;
    if (st.state === 'human' && st.human_phase === null && st.staff_at !== null) {
      if (st.clock - st.staff_at >= resumeMin * 60_000) st = { ...st, human_phase: 'resume' };
      else {
        // «مع موظف»: silent — the message only tagged (no reply)
        finishes.push({ status: 'done', models: [], guard_refusals: [], topics: [], failed: 'keep', messages: [], state: 'human', decision: { actions: ['noop'], silent: true, transitions: [] } });
        st = { ...st, history: [...st.history, { author: 'guest' as const, body: msg }].slice(-12) };
        continue;
      }
    }
    try {
      // H8: a «[tap:…]» line taps the button the engine last sent (its draft id and version)
      const tid = TAP_LINE.test(msg.trim()) ? tapId(msg, st, lastFinish) : null;
      if (TAP_LINE.test(msg.trim()) && !tid) {
        error = 'tap_missing';
        break;
      }
      const claim = claimOf(ctx, item, tid ? `[button:${tid}]` : text, st, persona, i);
      // a burst: every message of the wait in the one turn, as public.hub_turn_claim hands them
      // (2 Jan 2027: a burst may hold our own buttons — «[button:<id>]»)
      if (parts) claim.messages = parts.map((body, k) => {
        const b = /^\[button:(hub[a-z]?:[a-z0-9_:-]+)\]$/.exec(body);
        return { id: `m-${item.key}-${i}-${k}`, kind: b ? 'button_reply' : 'text', body, payload: b ? { button_id: b[1] } : {} };
      });
      const out = await runTurn(claim, d);
      lastFinish = out.finish;
      finishes.push(out.finish);
      if (out.credit === 'exhausted') {
        error = 'api_credit';
        break;
      }
      st = nextState(st, text, out.finish);
      if (!conversation && (out.finish.state === 'human' || out.finish.state === 'closed')) break;
      if (out.finish.state === 'closed') break;
    } catch (e) {
      error = String((e as Error)?.name ?? 'engine').toLowerCase().replace(/[^a-z_]/g, '') || 'engine';
      break;
    }
  }
  const last = finishes[finishes.length - 1];
  const cards = read.flatMap((r) => r.cards);
  const keyOf = (id: string) => cards.find((c) => c.id === id || c.key === id)?.key ?? null;
  const used = new Set<string>();
  const faqUsed = new Set<string>();
  for (const f of finishes) {
    for (const m of f.messages) {
      for (const id of m.source_card_ids ?? []) {
        const k = keyOf(id);
        if (k) used.add(k);
      }
      for (const id of (m as Json).used ?? []) {
        if (typeof id === 'string' && id.startsWith('faq:')) faqUsed.add(id.slice(4));
        else if (typeof id === 'string') {
          const k = keyOf(id);
          if (k) used.add(k);
        }
      }
    }
  }
  const outcome: Outcome = {
    kind: last ? outcomeKind(last) : 'none',
    state: last?.state ?? null,
    reason: last?.reason ?? null,
    transitions: finishes.flatMap((f) => ((f.decision?.transitions as string[]) ?? [])),
    topics: [...new Set(finishes.flatMap((f) => f.topics ?? []))],
    card_keys: [...used],
    faq_keys: [...faqUsed],
    faq_read: [...new Set(read.flatMap((r) => r.faq.map((f) => String(f.key))))],
    replies: finishes.flatMap((f) => f.messages.map((m) => ({ body: m.body, notice: !!m.notice }))),
    guard_refusals: finishes.flatMap((f) => f.guard_refusals ?? []),
    error: error ?? (last?.error === 'engine_error' ? 'engine_error' : null),
    // H6 pass 5: what each guest message got (the conversation bank grades every step)
    steps: finishes.map((f): StepOutcome => ({ kind: outcomeKind(f), state: f.state ?? null, replies: f.messages.map((m) => ({ body: m.body, notice: !!m.notice })),
      gap: (f.decision as Json)?.gap === true, guard_refusals: (f.guard_refusals ?? []).length,
      // H7: what the voice notes and images became, the priority and the staff alert's line
      media: (f.media ?? []).map((x) => x.status), categories: (f.media ?? []).map((x) => x.category).filter((x): x is ImageCategory => !!x),
      priority: f.priority ?? null, summary: f.handoff_summary ?? null, handoff_branch: f.handoff_branch ?? null,
      cards: f.messages.filter((m) => typeof m.payload?.room_card === 'string').length })),
  };
  return { outcome, finishes, models: finishes.flatMap((f) => f.models), understanding: finishes.map((f) => f.understanding ?? null) };
}
