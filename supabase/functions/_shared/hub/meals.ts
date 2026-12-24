/**
 * Guest Hub — meal plans in the chat (Ahmed, 7 Dec 2026 — DECISIONS.md 2026-12-07 «Guest Hub: meal plans in the chat»).
 * Pure helpers the engine and the machine use. The plans come ONLY from public.meal_plans_quote — the booking form's own
 * source — for the same branch, dates and party (the adapter's mealPlans): a plan the form would not offer (switched off at
 * the branch, a meal without a price on a night) is never shown; names, prices, ages and discounts are never typed here.
 *  - offered(): the plans the form shows selectable (ok, «الغرفة فقط» left out — it is «بدون وجبات»);
 *  - legacy(): only breakfast is offered (a 2026 stay) → the approved breakfast flow of 6 Dec 2026 stays exactly as it is;
 *  - the choices: one per plan + «بدون وجبات» — reply buttons up to three, a WhatsApp list above (the sender's rule);
 *  - matchPlan(): a plan typed («نصف إقامة»، «مع الغداء»، "full board") → its code, «بدون وجبات», or unclear.
 * The draft keeps `breakfast` ('with' = with meals, 'without' = no meals — the field of 6 Dec 2026) and `meal_plan` (the
 * code; none = breakfast, the approved flow) and `_plans` (the offered plans shown, compact) — `_plans` set = the plans flow.
 * No I/O.
 */
import { COPY, fill, titleLangs, type Lang } from './copy.ts';
import { pick } from './lang.ts';

// deno-lint-ignore no-explicit-any
type Json = any;

/** one plan of meal_plans_quote, as the adapter hands it over */
export interface PlanOption {
  code: string;
  name_ar: string;
  name_en: string;
  meals: string[];
  ok: boolean;
  reason: string | null;
  /** the add-on for the party per night (the form's figure: per_night, else meals_total ÷ nights) */
  per_night: number | null;
  meals_total: number | null;
  discount_pct: number | null;
}
/** what the draft keeps of a plan shown (fields._plans) */
export interface PlanBrief { c: string; ar: string; en: string }

// 13 Dec 2026 (Ahmed, «Seasonal meals»): a plan added in the dashboard — its code made from its English name, digits allowed
export const PLAN_CODE = /^[a-z][a-z0-9_]{2,29}$/;
export const BUTTONS_MAX = 3;
export const BUTTON_TITLE_MAX = 20;
export const LIST_TITLE_MAX = 24;

/** meal_plans_quote's answer → the plans (null when it cannot be read or the branch shows no prices: the approved flow) */
export function plansFromQuote(r: Json, nights: number): PlanOption[] | null {
  if (!r || r.ok !== true || r.prices !== true || !Array.isArray(r.plans)) return null;
  return r.plans
    .filter((x: Json) => x && typeof x.plan === 'string' && PLAN_CODE.test(x.plan))
    .map((x: Json): PlanOption => {
      const total = x.meals_total === null || x.meals_total === undefined ? null : Number(x.meals_total);
      const per = x.per_night === null || x.per_night === undefined ? (total !== null && nights > 0 ? Math.round((total / nights) * 100) / 100 : null) : Number(x.per_night);
      return {
        code: x.plan, name_ar: String(x.name_ar ?? ''), name_en: String(x.name_en ?? ''), meals: Array.isArray(x.meals) ? x.meals.map(String) : [],
        ok: x.ok === true, reason: x.reason ? String(x.reason) : null, per_night: Number.isFinite(per) ? per : null, meals_total: Number.isFinite(total) ? total : null,
        discount_pct: Number.isFinite(Number(x.discount_pct)) && x.discount_pct !== null ? Number(x.discount_pct) : null,
      };
    });
}

/** the plans the booking form shows selectable for this stay: on at the branch, every meal priced — «الغرفة فقط» is the
 *  «بدون وجبات» choice, never a plan card */
export const offered = (list: PlanOption[] | null | undefined): PlanOption[] => (list ?? []).filter((x) => x.ok && x.code !== 'room_only' && x.meals.length > 0);
/** only breakfast is offered (e.g. a 2026 stay): the approved breakfast flow of 6 Dec 2026, unchanged */
export const legacy = (list: PlanOption[] | null | undefined): boolean => {
  const o = offered(list);
  return o.length === 1 && o[0].code === 'bed_and_breakfast';
};
export const brief = (list: PlanOption[]): PlanBrief[] => offered(list).map((x) => ({ c: x.code, ar: x.name_ar, en: x.name_en }));

// ── the draft's meal choice ──
/** the plans flow: the draft keeps the plans shown */
export const plansFlow = (f: Record<string, unknown>): boolean => Array.isArray(f._plans) && (f._plans as unknown[]).length > 0;
/** the meal choice is made: «بدون وجبات», or with meals and (in the plans flow) which plan */
export const mealChosen = (f: Record<string, unknown>): boolean =>
  f.breakfast === 'without' || (f.breakfast === 'with' && (!plansFlow(f) || (typeof f.meal_plan === 'string' && PLAN_CODE.test(f.meal_plan))));
/** the plan the booking takes: 'room_only', or the code ('bed_and_breakfast' when breakfast was chosen in the approved flow) */
export function mealCode(f: Record<string, unknown>): string {
  if (f.breakfast !== 'with') return 'room_only';
  return typeof f.meal_plan === 'string' && PLAN_CODE.test(f.meal_plan) ? f.meal_plan : 'bed_and_breakfast';
}
/** the plan's name in the guest's language, from the plans shown (the database's names) */
export function planName(f: Record<string, unknown>, L: Lang): string {
  const code = mealCode(f);
  if (code === 'room_only') return String(COPY.meals_none_button[L]);
  const p = (Array.isArray(f._plans) ? (f._plans as PlanBrief[]) : []).find((x) => x && x.c === code);
  return p ? pick(L, p.ar, p.en) : '';
}

// ── the choices (buttons up to three, a WhatsApp list above) ──
const clip = (s: string, n: number) => ([...s].length > n ? `${[...s].slice(0, n - 1).join('')}…` : s);
export function planChoices(list: PlanOption[] | PlanBrief[], L: Lang): { buttons: { id: string; title: string }[]; list_button?: string } {
  const plans = (list as (PlanOption | PlanBrief)[]).map((x) => ('c' in x ? { code: x.c, ar: x.ar, en: x.en } : { code: x.code, ar: x.name_ar, en: x.name_en }))
    .filter((x) => x.code !== 'room_only');
  const all = [...plans.map((x) => ({ id: `hubm:${x.code}`, title: pick(L, x.ar, x.en).trim() })), { id: 'hubm:none', title: String(COPY.meals_none_button[L]) }];
  const asList = all.length > BUTTONS_MAX || all.some((b) => [...b.title].length > BUTTON_TITLE_MAX);
  const max = asList ? LIST_TITLE_MAX : BUTTON_TITLE_MAX;
  const buttons = all.slice(0, 10).map((b) => ({ id: b.id, title: clip(b.title, max) }));
  return asList ? { buttons, list_button: String(COPY.meals_list_button[L]) } : { buttons };
}
/** a plan button's id → 'none' | 'ask' | the code (null for any other id) */
export function parsePlanTap(id: string | null | undefined): string | null {
  const m = /^hubm:([a-z][a-z0-9_]{1,29})$/.exec(String(id ?? ''));
  if (!m) return null;
  return m[1] === 'none' || m[1] === 'ask' || PLAN_CODE.test(m[1]) ? m[1] : null;
}

// ── the plan lines (copy.md §4.11): «• {plan}: {amount}», the adults' add-on while the children's ages are not known ──
export function planLines(list: PlanOption[], L: Lang, sarText: (n: number, L: Lang) => string, adultsOnly: boolean): string {
  return offered(list).map((x) => {
    const name = pick(L, x.name_ar, x.name_en);
    if (x.per_night === null) return fill(COPY.meals_line_noprice[L], { plan: name });
    return fill(COPY[adultsOnly ? 'meals_line_adults' : 'meals_line'][L], { plan: name, amount: sarText(x.per_night, L) });
  }).join('\n');
}

// ── a plan typed by the guest ──
const norm = (s: string) => String(s ?? '').toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/ـ/g, '')
  .replace(/[ً-ْ]/g, '').replace(/[«»"“”.!؟?،,]/g, ' ').replace(/\s+/g, ' ').trim();
const NAMES: [string, RegExp][] = [
  ['full_board', /اقامه كامله|الاقامه الكامله|كل الوجبات|جميع الوجبات|ثلاث وجبات|3 وجبات|فول بورد|\bfull[ -]?board\b|\ball meals\b|\bthree meals\b/],
  ['half_board', /نص(?:ف)? اقامه|نصف الاقامه|هاف بورد|\bhalf[ -]?board\b/],
  ['room_only', /بدون (?:اي )?(?:وجبات|وجبه|اكل|طعام)|بلا وجبات|\bno meals?\b|\bwithout meals?\b/],
  ['bed_and_breakfast', /شامل (?:ال)?(?:افطار|فطور)|(?:ال)?(?:افطار|فطور) فقط|\bbreakfast included\b|\bbed (?:and|&) breakfast\b|\bb ?& ?b\b|\bbreakfast only\b/],
  ['lunch_only', /(?:ال)?غداء (?:فقط|بس)|\blunch only\b/],
  ['dinner_only', /(?:ال)?عشاء? (?:فقط|بس)|\bdinner only\b/],
];
const NEG = /(?:بدون|بلا|من غير|without|\bno\b)\s+(?:ال)?/;
const B = /(?:^|\s|و)(?:ال)?(?:افطار|فطور|فطار)(?=\s|$)|\bbreakfast\b/;
// «غدا» alone is «غدًا» (tomorrow) once the tanween is stripped — only «غداء» is lunch
const LU = /(?:^|\s|و)(?:ال)?غداء(?=\s|$)|\blunch\b/;
const DI = /(?:^|\s|و)(?:ال)?عشاء?(?=\s|$)|\bdinner\b/;
const GENERIC = /وجبات|وجبه|خطه (?:ال)?(?:اكل|وجبات)|خطط|\bmeals?\b|\bmeal plans?\b/;
/** 13 Dec 2026 (Ahmed, «Seasonal meals»): a plan of the list shown named by its own Arabic or English name («باقة رمضان»،
 *  "Ramadan package") — the database's names, longest first, the whole name as words in the message (≥ 4 letters) */
function byName(t: string, briefs: PlanBrief[] | null | undefined): string | null {
  const names = (briefs ?? []).flatMap((b) => [b.ar, b.en].map((n) => ({ c: b.c, n: norm(String(n ?? '')) })))
    .filter((x) => x.c && x.c !== 'room_only' && [...x.n].length >= 4).sort((a, b) => b.n.length - a.n.length);
  for (const x of names) {
    const i = t.indexOf(x.n);
    if (i < 0) continue;
    const before = i === 0 ? ' ' : t[i - 1];
    const after = t[i + x.n.length] ?? ' ';
    if ((before === ' ' || before === 'و' || before === 'ب') && after === ' ') return x.c;
  }
  return null;
}
/** a plan in the guest's words → its code, 'none' («بدون وجبات»), 'unclear' (meals named, the plan not clear, or a plan
 *  not offered), or null (no meal choice in the message). `codes` = the plans offered (null: any known plan) */
export function matchPlan(text: string, codes: string[] | null, briefs?: PlanBrief[] | null): string | null {
  const t = norm(text);
  if (!t) return null;
  const allowed = (c: string) => c === 'room_only' || !codes || codes.includes(c);
  const own = byName(t, briefs);
  if (own) return allowed(own) ? own : 'unclear';
  // «الغرفة فقط» (the plan's own name) only as the whole answer — never a guest's «أبغى غرفة بس» read elsewhere (H11)
  if (/^(?:ال)?غرفه (?:فقط|بس)$|^room only$/.test(t)) return 'none';
  for (const [code, re] of NAMES) {
    if (re.test(t)) return code === 'room_only' ? 'none' : allowed(code) ? code : 'unclear';
  }
  // the meals named: one plan when their set is a plan's set; «بدون إفطار» alone = no meals
  const neg = (re: RegExp) => { const m = re.exec(t); return !!m && NEG.test(t.slice(Math.max(0, m.index - 12), m.index + 1)); };
  const b = B.test(t);
  const l = LU.test(t);
  const d = DI.test(t);
  if ((b || l || d) && [b && neg(B), l && neg(LU), d && neg(DI)].filter(Boolean).length === [b, l, d].filter(Boolean).length) return 'none';
  const key = `${b ? 'b' : ''}${l ? 'l' : ''}${d ? 'd' : ''}`;
  const code = ({ bld: 'full_board', bd: 'half_board', b: 'bed_and_breakfast', l: 'lunch_only', d: 'dinner_only' } as Record<string, string>)[key];
  if (code) return allowed(code) ? code : 'unclear';
  if (key || GENERIC.test(t)) return 'unclear';
  return null;
}
/** lunch or dinner named with a price word — a price the assistant never states outside the plans of a stay (Ahmed, 7 Dec
 *  2026: lunch and dinner for visitors go to reception) */
export const LUNCH_DINNER = /غداء|عشاء|(?:^|\s|و)(?:ال)?عشا(?=\s|$)|\blunch\b|\bdinner\b/;
export const MEAL_PRICE_WORD = /سعر|اسعار|بكم|كم|تكلف|\bprice\b|\bcost\b|\bhow much\b|\bcharge\b/;
export const lunchDinnerPrice = (text: string): boolean => {
  const t = norm(text);
  return LUNCH_DINNER.test(t) && MEAL_PRICE_WORD.test(t);
};
/** a plan by its own name only («نصف إقامة»، «إقامة كاملة»، "full board", «بدون وجبات») — the code whether or not it is offered
 *  (a plan not offered for the stay is dropped when the stay is quoted), 'none', or null */
export function namedPlan(text: string, briefs?: PlanBrief[] | null): string | null {
  const t = norm(text);
  const own = byName(t, briefs);
  if (own) return own;
  for (const [code, re] of NAMES) if (re.test(t)) return code === 'room_only' ? 'none' : code;
  return null;
}
const YES = /^(?:نعم|ايوه|ايوا|اي|اكيد|اوكي|اوك|تمام نعم|yes|yeah|yep|sure|ok|okay)$/;
const PRICE_ASK = /سعر|اسعار|بكم|(?:^|\s)كم(?=\s|$)|\bprice\b|\bcost\b|\bhow much\b/;
/** a short message while the plans are shown → the plan's button id (hubm:<code> | hubm:none | hubm:ask), else null. A
 *  question or a price question is left to the understanding; «نعم» to «هل تريد إضافة خطة وجبات؟» shows the options */
/** Ahmed, 7 Dec 2026 (check c): the two breakfast buttons of the approved flow («مع الإفطار» / «بدون إفطار», "With breakfast" /
 *  "Without breakfast") typed as their label — with or without «ال», «فطور» for «إفطار» — while breakfast is not chosen and
 *  no plan list is shown → the button's own id (hubb:with | hubb:without), else null */
const BF_WITH = /^(?:مع|ب)\s*(?:ال)?(?:افطار|فطور|فطار)$|^with breakfast$/;
const BF_WITHOUT = /^(?:بدون|بلا|من غير)\s*(?:ال)?(?:افطار|فطور|فطار)$|^(?:without|no) breakfast$/;
export function breakfastButtonForText(texts: string[], draft: { kind?: string; fields?: Record<string, unknown> } | null | undefined, state: string, lang: Lang | null = null): string | null {
  const f = draft?.fields ?? {};
  if (!draft || draft.kind !== 'stay' || !['collecting', 'quoted', 'awaiting_confirmation'].includes(state) || plansFlow(f) || texts.length !== 1) return null;
  if (f.breakfast === 'with' || f.breakfast === 'without') return null;
  const t = norm(texts[0]);
  if (!t) return null;
  const extra = (COPY.breakfast_text.extra ?? {}) as Record<string, string[]>;
  for (const L of titleLangs(lang)) {
    if (t === norm(String(COPY.breakfast_text[L]))) return 'hubb:with';
    if ((extra[L] ?? []).some((x) => t === norm(x))) return 'hubb:without';
  }
  if (BF_WITH.test(t)) return 'hubb:with';
  if (BF_WITHOUT.test(t)) return 'hubb:without';
  return null;
}
export function planButtonForText(texts: string[], draft: { kind?: string; fields?: Record<string, unknown> } | null | undefined, state: string): string | null {
  const f = draft?.fields ?? {};
  if (!draft || draft.kind !== 'stay' || !['collecting', 'quoted', 'awaiting_confirmation'].includes(state) || !plansFlow(f) || texts.length !== 1) return null;
  const raw = String(texts[0] ?? '');
  const t = norm(raw);
  if (!t || /[?؟]/.test(raw) || PRICE_ASK.test(t) || t.split(' ').length > 6) return null;
  if (YES.test(t)) return !mealChosen(f) && !f._dates_pending && !f._dq ? 'hubm:ask' : null;
  const hit = matchPlan(raw, (f._plans as PlanBrief[]).map((x) => x.c), f._plans as PlanBrief[]);
  return hit ? `hubm:${hit === 'unclear' ? 'ask' : hit}` : null;
}
