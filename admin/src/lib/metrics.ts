// «النظرة العامة» and «التقارير» (Ahmed, 4 Nov 2026 — phase 2b session 6; DECISIONS.md 2026-11-04 «Phase 2b session 6»).
// Every figure comes from the permission-checked RPCs of migration 20261104100000_metrics (computed in Postgres, test
// rows excluded, Riyadh days, branch scope); without «الأرقام المالية» the RPCs leave the money keys out, so a money
// field is `undefined` here and the UI shows nothing in its place (never 0). This file holds the calls, the types, the
// labels and the one-line «كيف نحسب» definitions shown beside each card and chart.
import { supabase } from './supabase';
import { fail } from './api';
import { addDays, AI_ASSISTANTS, GOOGLE_FREE_LABEL, riyadhToday } from './format';

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) fail(error, name);
  return data as T;
}
const b = (branch: string) => branch || null;

// ───────────────────────── types ─────────────────────────
export interface BranchRef { slug: string; name_ar: string }
export type ByBranch<T> = Record<string, T>;
export interface Cards {
  today: string;
  branches: BranchRef[];
  arrivals: { total: number; by_branch: ByBranch<number> };
  departures: { total: number; by_branch: ByBranch<number> };
  tonight: { sold: number; left: number; pct: number | null; by_branch: ByBranch<{ pct: number | null; sold: number; left: number }> };
  pending: { total: number; requests: number; partners: number; by_branch: ByBranch<number>; partners_both: number };
}
export type AlertItem =
  | { kind: 'inventory'; branch: string; room_type_id: string; room_name: string; soldout: number; closed: number; first: string }
  | { kind: 'coordination'; ref: string; branch: string; status: string; check_in: string }
  | { kind: 'reply'; ref: string; branch: string; created_at: string; hours: number }
  | { kind: 'partner'; id: string; ref: string; branch: string; request_type: string; created_at: string; hours: number }
  | { kind: 'rate'; id: string; branch: string; room_type_id: string; room_name: string; flag: 'below_base' | 'above_threshold'; date_from: string; date_to: string };
export interface Alerts { count: number; hours: number; items: AlertItem[] }
export interface TonightBranch { slug: string; name_ar: string; sold: number; left: number; closed: number; closed_types: number; types: number; pct: number | null }
export interface Tonight { night: string; branches: TonightBranch[] }
export interface Club {
  today: string; week_from: string; all: number; today_count: number; week: number;
  sources: Record<string, { all: number; today: number; week: number }>;
}
export interface ForwardNight { night: string; dow: number; weekend: boolean; by_branch: ByBranch<{ pct: number | null; sold: number | null; left: number | null; closed: number }> }
export interface Forward { from: string; branches: BranchRef[]; nights: ForwardNight[] }
export interface TrendDay { night: string; pct: number | null; sold: number; left: number; nights: number; revenue?: number; adr?: number | null }
export interface Trend { from: string; to: string; days: TrendDay[]; totals: { pct: number | null; nights: number; revenue?: number; adr?: number | null } }
export interface RecentRow { ref: string; guest_name: string; branch: string; check_in: string; check_out: string; nights: number; status: 'request' | 'confirmed' | 'cancelled'; confirmation: string | null; created_at: string; source: string }
export interface Sources { from: string; to: string; total: number; sources: { key: string; bookings: number; share: number }[]; partners: Record<string, number> }

export interface Perf { from: string; to: string; pct: number | null; sold: number; left: number; nights: number; revenue?: number; adr?: number | null; bookings: number }
export interface PerfRow { branch: string; room_type_id?: string; name_ar?: string; nights: number; pct: number | null; revenue?: number; adr?: number | null }
export interface Performance {
  branches: BranchRef[];
  current: Perf;
  compare: Perf | null;
  daily: { current: { i: number; night: string; pct: number | null }[]; compare: { i: number; night: string; pct: number | null }[] | null };
  table: PerfRow[];
  subtotals: PerfRow[];
  total: Omit<PerfRow, 'branch'>;
  /** the meals apart from the rooms (6 Dec 2026): confirmed bookings, spread over their nights; revenue withheld without «الأرقام المالية» */
  meals?: MealsRevenue;
  meals_compare?: MealsRevenue | null;
}
export interface MealsRevenue {
  revenue?: number;
  by_plan: { plan: string; name_ar: string | null; name_en: string | null; bookings: number; revenue?: number }[];
  /** 13 Dec 2026: the same revenue per meal — every meal of «الوجبات والخطط», the new ones included (read from the snapshot) */
  by_meal?: { meal: string; name_ar: string | null; name_en: string | null; bookings: number; revenue?: number }[];
  /** 13 Dec 2026: per event night in the period — bookings, people (counts) and revenue («الأرقام المالية» only) */
  events?: { id: string; name_ar: string; name_en: string; date: string; bookings: number; people: number; revenue?: number }[];
}
/** «الوجبات المتوقعة» (13 Dec 2026 — public.report_meals_forecast): per serving day, the adults and the children by the
 *  Settings bands for every meal, and the people of each event. Confirmed bookings only, no money. */
export interface ForecastCell { adults: number; children: Record<string, number> }
export interface MealsForecast {
  ok: boolean; branch: string; from: string; to: string;
  bands: { key: number; from: number; to: number | null }[];
  meals: { code: string; name_ar: string; name_en: string; serve_day: 'next_morning' | 'same_day' }[];
  events: { id: string; name_ar: string; name_en: string; date: string }[];
  days: { day: string; meals: Record<string, ForecastCell>; events: Record<string, ForecastCell> }[];
}
export const reportMealsForecast = (branch: string, from: string, to: string) => rpc<MealsForecast>('report_meals_forecast', { p_branch: branch, p_from: from, p_to: to });
export interface Behaviour {
  bookings: number; avg_los: number | null; avg_lead: number | null; same_day_share: number | null;
  weekdays: { dow: number; pct: number | null; sold: number; left: number }[];
  los: Record<'1' | '2' | '3' | '4-6' | '7+', number>;
}
export interface SourcesReport {
  bookings: number;
  sources: { key: string; bookings: number; nights: number; revenue?: number; revenue_share?: number | null }[];
  campaigns: { campaign: string; platform: string; bookings: number; revenue?: number; avg_value?: number }[];
}
/** «حسب مصدر الحجز» (11 Nov 2026 — public.report_booking_sources): confirmed bookings by reservations.booking_source */
export interface BookingSourcesReport {
  bookings: number;
  sources: { key: string; bookings: number; nights: number; revenue?: number; revenue_share?: number | null }[];
}
/** «حسب إعلان واتساب» (27 Nov 2026 — public.report_ad_referrals): per campaign and ad, the WhatsApp conversations an ad
 *  started in the period and the confirmed bookings made from them; revenue withheld without «الأرقام المالية» */
export interface AdReferralsReport {
  conversations: number; bookings: number;
  ads: { ad_id: string; campaign: string | null; headline: string | null; conversations: number; bookings: number; nights: number; revenue?: number }[];
}
export interface Cancellations {
  confirmed: number; cancelled: number; rate: number | null; declined: number;
  buckets: Record<'0' | '1-3' | '4-7' | '8-30' | '30+', number>;
  reply_median_minutes: number | null; reply_count: number; requests: number;
  partners_median_minutes: number | null; partners_count: number; no_show: boolean;
}
export interface ClubPartners {
  members: number; joined: number; weeks: { week_from: string; members: number }[];
  sources: Record<string, { all: number; joined: number }>;
  booked_members: number; unsubscribed: number; unsubscribe_rate: number | null;
  funnel: Record<string, number>; enquiries: number; conversion: number | null;
}

// ───────────────────────── calls ─────────────────────────
export const overviewCards = (branch: string) => rpc<Cards>('overview_cards', { p_branch: b(branch) });
export const overviewAlerts = (branch: string) => rpc<Alerts>('overview_alerts', { p_branch: b(branch) });
export const overviewTonight = (branch: string) => rpc<Tonight>('overview_tonight', { p_branch: b(branch) });
export const overviewClub = (branch: string) => rpc<Club>('overview_club', { p_branch: b(branch) });
export const overviewForward = (branch: string) => rpc<Forward>('overview_forward', { p_branch: b(branch), p_days: 14 });
export const overviewTrend = (branch: string, from: string, to: string) => rpc<Trend>('overview_trend', { p_branch: b(branch), p_from: from, p_to: to });
export const overviewRecent = (branch: string) => rpc<RecentRow[]>('overview_recent', { p_branch: b(branch) });
export const overviewSources = (branch: string) => rpc<Sources>('overview_sources', { p_branch: b(branch) });

export const reportPerformance = (branch: string, p: Period, c: Period | null) =>
  rpc<Performance>('report_performance', { p_branch: b(branch), p_from: p.from, p_to: p.to, p_cmp_from: c?.from ?? null, p_cmp_to: c?.to ?? null });
export const reportBehaviour = (branch: string, p: Period) => rpc<Behaviour>('report_behaviour', { p_branch: b(branch), p_from: p.from, p_to: p.to });
export const reportSources = (branch: string, p: Period) => rpc<SourcesReport>('report_sources', { p_branch: b(branch), p_from: p.from, p_to: p.to });
export const reportBookingSources = (branch: string, p: Period) => rpc<BookingSourcesReport>('report_booking_sources', { p_branch: b(branch), p_from: p.from, p_to: p.to });
export const reportAdReferrals = (branch: string, p: Period) => rpc<AdReferralsReport>('report_ad_referrals', { p_branch: b(branch), p_from: p.from, p_to: p.to });
export const reportCancellations = (branch: string, p: Period) => rpc<Cancellations>('report_cancellations', { p_branch: b(branch), p_from: p.from, p_to: p.to });
export const reportClubPartners = (branch: string, p: Period) => rpc<ClubPartners>('report_club_partners', { p_branch: b(branch), p_from: p.from, p_to: p.to });
/** «المحادثات والمساعد» (Guest Hub H8, 16 Nov 2026 — public.report_hub; spec §5.9): by unit, the assistant's bookings, the
 *  requests sent to sales, the top topics and the cost; revenue withheld without «الأرقام المالية» */
export interface HubReportUnit {
  key: string; name_ar: string; branch: string; conversations: number; handed_off: number; assistant_only: number;
  ai_median_min: number | null; ai_p90_min: number | null; staff_median_min: number | null; staff_p90_min: number | null;
  quoted: number; booked: number; model_cost_usd: number;
  /** «وضع الاستعداد» (16 Nov 2026): the waits answered by staff inside them / by the assistant after them */
  standby_staff?: number; standby_assistant?: number;
  /** 1 Jan 2027: nobody answered while the guest could still be written to — moved to «لم يُرد عليها», or closed after two days */
  no_reply?: number;
}
export interface HubReport {
  period: Period;
  units: HubReportUnit[];
  bookings: { instant: number; request: number; confirmed: number; revenue?: number };
  sales_requests: { hall: number; group: number };
  topics: { key: string; label_ar: string; count: number }[];
  whatsapp: { templates: number; estimate_usd: number };
  /** S2e (Ahmed's §6): the conversations per channel */
  by_channel?: { whatsapp: number; instagram: number; messenger: number };
  /** 1 Jan 2027: what is in «لم يُرد عليها» now, by what it is about */
  unanswered_open?: { total: number; complaint: number; payment: number; change: number; other: number };
}
/** «الإلغاء وطلبات الإلغاء» (Ahmed, 6 Dec 2026 — public.report_cancel_control): who cancelled (the assistant included) and
 *  why, the cancellation requests and what became of them, and the assistant's bookings — confirmed vs handed off */
export interface CancelControl {
  cancelled: number;
  /** 6 Dec 2026: cancelled by the guest after the free-cancellation deadline; paid bookings cancelled still waiting for a refund */
  late?: number;
  refunds_pending?: number;
  by_user: { who: string; n: number }[];
  by_reason: { reason: string; n: number }[];
  by_via: { dashboard: number; approval: number; assistant: number; before: number };
  requests: { total: number; pending: number; approved: number; rejected: number; closed: number; assistant: number };
  assistant_bookings: { confirmed: number; request: number; handed_off: number };
  handoff_reasons: { reason: string; n: number }[];
}
export const reportCancelControl = (branch: string, p: Period) => rpc<CancelControl>('report_cancel_control', { p_branch: b(branch), p_from: p.from, p_to: p.to });
/** the assistant's hand-off reasons when it could not book (6 Dec 2026) */
export const BOOK_HANDOFF_LABELS: Record<string, string> = {
  not_instant: 'لا يتأكد فورًا', multi_room: 'أكثر من غرفة', no_quote: 'لا سعر للتواريخ', room_off: 'نوع غير معروض',
  book_error: 'خطأ أثناء الحجز', booking_limit: 'حد الحجوزات للرقم',
};

/** «الآن» (Guest Hub H8 — public.hub_now): counts and times only; the page casts it to its NowData */
export const hubNow = (branch: string) => rpc<unknown>('hub_now', { p_branch: b(branch) });
export const reportHub = (branch: string, p: Period) => rpc<HubReport>('report_hub', { p_branch: b(branch), p_from: p.from, p_to: p.to });

// ───────────────────────── periods ─────────────────────────
export interface Period { from: string; to: string }
export type PeriodKey = '7' | '30' | '90' | 'month' | 'last_month' | 'custom';
export const PERIOD_OPTIONS: { value: PeriodKey; label: string }[] = [
  { value: '7', label: 'آخر 7 أيام' },
  { value: '30', label: 'آخر 30 يومًا' },
  { value: '90', label: 'آخر 90 يومًا' },
  { value: 'month', label: 'هذا الشهر' },
  { value: 'last_month', label: 'الشهر الماضي' },
  { value: 'custom', label: 'فترة مخصّصة' },
];
/** a period ending today (Riyadh) — «آخر 30 يومًا» = today and the 29 nights before */
export function periodOf(key: PeriodKey, custom?: Period): Period {
  const t = riyadhToday();
  switch (key) {
    case '7': return { from: addDays(t, -6), to: t };
    case '90': return { from: addDays(t, -89), to: t };
    case 'month': return { from: `${t.slice(0, 8)}01`, to: t };
    case 'last_month': {
      const first = `${t.slice(0, 8)}01`;
      const end = addDays(first, -1);
      return { from: `${end.slice(0, 8)}01`, to: end };
    }
    case 'custom': return custom ?? { from: addDays(t, -29), to: t };
    default: return { from: addDays(t, -29), to: t };
  }
}
export const periodDays = (p: Period) => Math.round((Date.parse(p.to) - Date.parse(p.from)) / 86400000) + 1;

export type CompareKey = 'previous' | 'last_year' | 'custom' | 'none';
export const COMPARE_OPTIONS: { value: CompareKey; label: string }[] = [
  { value: 'previous', label: 'الفترة السابقة' },
  { value: 'last_year', label: 'الفترة نفسها من العام الماضي' },
  { value: 'custom', label: 'فترة مخصّصة' },
  { value: 'none', label: 'بلا مقارنة' },
];
const minusYear = (iso: string) => {
  const y = Number(iso.slice(0, 4)) - 1;
  const md = iso.slice(5) === '02-29' ? '02-28' : iso.slice(5);
  return `${y}-${md}`;
};
export function compareOf(key: CompareKey, p: Period, custom?: Period): Period | null {
  if (key === 'none') return null;
  if (key === 'last_year') return { from: minusYear(p.from), to: minusYear(p.to) };
  if (key === 'custom') return custom ?? null;
  const n = periodDays(p);
  return { from: addDays(p.from, -n), to: addDays(p.from, -1) };
}

// ───────────────────────── labels ─────────────────────────
/** the first-touch source keys of internal.visit_source; 'utm:<value>' shows the value itself */
export const SOURCE_LABELS: Record<string, string> = {
  google: 'جوجل',
  // Google's free booking links (10 Dec 2026): utm_source=google + utm_medium=free_booking_link — apart from paid Google
  google_free: GOOGLE_FREE_LABEL,
  // AI assistants (15 Dec 2026): from utm_source or the referrer host, before the search-engine rule
  ...Object.fromEntries(AI_ASSISTANTS.map((a) => [a.key, a.label])),
  meta: 'ميتا (فيسبوك وإنستغرام)',
  snapchat: 'سناب شات',
  tiktok: 'تيك توك',
  x: 'إكس',
  whatsapp: 'واتساب',
  email: 'البريد',
  search: 'بحث مجاني',
  referral: 'مواقع أخرى',
  direct: 'مباشر',
  dashboard: 'أُدخل من اللوحة',
  unknown: 'غير معروف',
};
export const sourceLabel = (k: string) => (k.startsWith('utm:') ? k.slice(4) : SOURCE_LABELS[k] ?? k);

export const CLUB_SOURCE_LABELS: { key: string; label: string }[] = [
  { key: 'breakfast-airport', label: 'إفطار طريق المطار' },
  { key: 'breakfast-shafa', label: 'إفطار طريق الشفا' },
  { key: 'site', label: 'الموقع' },
  { key: 'booking', label: 'نموذج الحجز' },
  { key: 'booking-page', label: 'بعد الحجز — الصفحة' },
  { key: 'booking-email', label: 'بعد الحجز — الإيميل' },
  { key: 'reception', label: 'الاستقبال' },
  { key: 'other', label: 'أخرى' },
];
export const LOS_BUCKETS: { key: keyof Behaviour['los']; label: string }[] = [
  { key: '1', label: 'ليلة واحدة' },
  { key: '2', label: 'ليلتان' },
  { key: '3', label: '3 ليالٍ' },
  { key: '4-6', label: '4–6 ليالٍ' },
  { key: '7+', label: '7 ليالٍ أو أكثر' },
];
export const CANCEL_BUCKETS: { key: keyof Cancellations['buckets']; label: string }[] = [
  { key: '0', label: 'يوم الوصول' },
  { key: '1-3', label: '1–3 أيام قبل الوصول' },
  { key: '4-7', label: '4–7 أيام' },
  { key: '8-30', label: '8–30 يومًا' },
  { key: '30+', label: 'أكثر من 30 يومًا' },
];
export const FUNNEL: { key: string; label: string }[] = [
  { key: 'new', label: 'جديد' },
  { key: 'contacted', label: 'تم التواصل' },
  { key: 'quoted', label: 'أُرسل عرض سعر' },
  { key: 'confirmed', label: 'مؤكد' },
  { key: 'lost', label: 'لم يتم' },
];

/** «كيف نحسب»: one line per card / chart (Ahmed, 4 Nov 2026) */
export const HOW = {
  arrivals: 'الحجوزات المؤكدة التي موعد وصولها اليوم بتوقيت الرياض.',
  departures: 'الحجوزات المؤكدة التي موعد مغادرتها اليوم بتوقيت الرياض.',
  tonight: 'المحجوز ÷ (المحجوز + المتاح للبيع) في مخزون الموقع لليلة اليوم، دون الليالي المغلقة.',
  pending: 'طلبات الحجز التي لم تُؤكَّد ولم تُلغَ، مع طلبات الشركاء التي ما زالت «جديد».',
  alerts: 'أنواع غرف نفدت أو أُغلقت في الأيام السبعة القادمة، وحجوزات تحتاج تنسيقًا، وطلبات بلا رد بعد المدة المحددة في الإعدادات، وأسعار نُبّه عليها في الأيام الأربعة عشر القادمة.',
  donut: 'وحدات مخزون الموقع لليلة اليوم: المحجوز والمتاح للبيع في الليالي المفتوحة، والمغلق (إيقاف بيع أو بلا مخزون) خارج النسبة.',
  club: 'الأعضاء الحاليون في إياب؛ «هذا الأسبوع» من يوم الأحد بتوقيت الرياض.',
  forward: 'نسبة المباع من مخزون الموقع لكل ليلة من الليالي الأربع عشرة القادمة؛ ليالي الخميس والجمعة مظلّلة.',
  trend: 'نسبة المباع من مخزون الموقع لكل ليلة في الفترة؛ المتوسط = مجموع المحجوز ÷ مجموع (المحجوز + المتاح).',
  adr: 'متوسط سعر الليلة = إيراد الغرف من الحجوزات المؤكدة ÷ عدد الليالي المباعة، بعد خصم العرض.',
  revenue: 'إيراد الغرف من الحجوزات المؤكدة موزّعًا على ليالي الإقامة في الفترة، بعد خصم العرض؛ دون الإفطار والأسرّة الإضافية.',
  nights: 'ليالي الحجوزات المؤكدة الواقعة في الفترة.',
  avgPct: 'مجموع المحجوز ÷ مجموع (المحجوز + المتاح للبيع) في الليالي المفتوحة خلال الفترة.',
  recent: 'آخر 10 حجوزات وطلبات مسجّلة، ومصدر أول زيارة لكل منها.',
  sources: 'الحجوزات المؤكدة المسجّلة هذا الشهر حسب مصدر أول زيارة؛ ما سُجّل قبل حفظ المصدر يظهر «غير معروف».',
  partners: 'طلبات الشركاء حسب حالتها الحالية.',
  bookings: 'الحجوزات المؤكدة التي سُجّلت في الفترة (تاريخ الحجز بتوقيت الرياض).',
  dailyCompare: 'نسبة المباع لكل ليلة: الفترة الحالية بخط متصل، وفترة المقارنة بخط متقطع.',
  table: 'الليالي ونسبة المباع والإيراد ومتوسط سعر الليلة لكل نوع غرفة في الفترة.',
  los: 'متوسط عدد ليالي الحجوزات المؤكدة المسجّلة في الفترة.',
  lead: 'متوسط الأيام بين تسجيل الحجز ويوم الوصول.',
  sameDay: 'نسبة الحجوزات التي سُجّلت في يوم الوصول نفسه.',
  weekdays: 'نسبة المباع من مخزون الموقع حسب ليلة الأسبوع خلال الفترة.',
  losDist: 'توزيع الحجوزات المؤكدة المسجّلة في الفترة حسب عدد الليالي.',
  srcTable: 'الحجوزات المؤكدة المسجّلة في الفترة حسب مصدر أول زيارة، وإيراد غرفها كاملًا.',
  hubConversations: 'المحادثات التي بدأت في الفترة مع وحدات مركز الضيوف (دون محادثات الاختبار): ما أجاب عنه المساعد دون تحويل، وما حُوّل إلى الفريق.',
  hubFirstReply: 'من أول رسالة للضيف إلى أول رد للمساعد، ومن تحويل المحادثة إلى أول رد من الفريق؛ الوسيط ونسبة 90٪ (90٪ من الردود أسرع من هذا الرقم).',
  hubConversion: 'حجوزات الإقامة في المحادثة التي عُرض فيها السعر، وكم منها صار حجزًا.',
  hubBookings: 'الحجوزات التي سجّلها المساعد في المحادثة («مساعد واتساب»): تأكيد فوري أو طلب حجز يراجعه الاستقبال؛ الإيراد للحجوزات المؤكدة بتعريف التقارير نفسه.',
  hubSales: 'طلبات القاعة والمجموعات التي جمعها المساعد وأرسلها للمبيعات («طلبات الشركاء»).',
  hubTopics: 'أكثر المواضيع في رسائل الضيوف في الفترة، دون التحية والشكر.',
  hubNoReply: 'محادثات أُغلقت نافذة الرد فيها خلال الفترة قبل أن يجيب أحد من الفريق، وتُحسب كل محادثة مرة واحدة. لا يشمل تنظيف القائمة في 1 يناير 2027. «المفتوحة الآن» هي ما في تبويب «لم يُرد عليها» هذه اللحظة، أيًّا كانت الفترة.',
  hubStandby: 'المرات التي انتظر فيها المساعد رد الفريق أولًا («وضع الاستعداد» في «الفريق والتقارير»): ردّ موظف خلال مدة الانتظار فتوقف المساعد، أو انتهت المدة دون رد فأجاب المساعد. محادثات الاختبار غير محسوبة.',
  hubCost: 'تكلفة نماذج المساعد للمحادثات الحقيقية (دون مختبر الاختبار والمحاكي) بالدولار، وتقدير رسائل واتساب بالقوالب حسب سعر الرسالة في الإعدادات.',
  adReferrals: 'محادثات واتساب التي بدأت بالضغط على إعلان في الفترة، والحجوزات المؤكدة المسجّلة فيها من تلك المحادثات (أو من محادثة إعلان للضيف نفسه خلال 7 أيام قبلها) وإيراد غرفها. اسم الحملة من رقم الإعلان. للاستخدام الداخلي فقط، ولا يُرسل شيء منه إلى أي منصة إعلانية.',
  bookingSources: 'الحجوزات المؤكدة المسجّلة في الفترة حسب مصدر الحجز: «الموقع مباشرة» لحجوزات الزوّار، وما اختاره الفريق على الأجهزة الداخلية (انستجرام، واتساب…)، وإيراد غرفها كاملًا.',
  campaigns: 'الحجوزات المؤكدة التي حملت اسم حملة (utm_campaign)؛ متوسط قيمة الحجز = إيراد الغرف ÷ عدد الحجوزات.',
  cancelRate: 'الحجوزات التي أُلغيت بعد تأكيدها ÷ كل الحجوزات التي تأكدت، من الحجوزات المسجّلة في الفترة.',
  cancelBuckets: 'الأيام بين الإلغاء ويوم الوصول.',
  reply: 'نصف طلبات الحجز رُدّ عليها في أقل من هذه المدة.',
  partnersReply: 'نصف طلبات الشراكة تم التواصل معها في أقل من هذه المدة.',
  newMembers: 'الأعضاء الجدد في كل أسبوع يبدأ يوم الأحد.',
  clubSources: 'الأعضاء الحاليون حسب مصدر الانضمام، والجدد منهم في الفترة.',
  bookedMembers: 'أعضاء إياب الذين لهم حجز غير ملغى سُجّل في الفترة، بمطابقة ملف الضيف.',
  unsubscribe: 'من سحب موافقته في الفترة ÷ (الأعضاء الحاليين + من سحب موافقته).',
  funnel: 'طلبات الشركاء المسجّلة في الفترة حسب حالتها الأخيرة؛ التحويل = المؤكد ÷ كل الطلبات غير المؤرشفة.',
} as const;

// ───────────────────────── formatting ─────────────────────────
/** «60٪» with Western digits; null → «—» */
export function pctText(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return '—';
  const v = Math.round(Number(n) * 10) / 10;
  return `${Number.isInteger(v) ? v : v.toFixed(1)}٪`;
}
export { durationText } from './format';
/** change against the comparison: «+12.5٪» / «−3 ن.م» (percentage points for a %) */
export function changeText(cur: number | null | undefined, prev: number | null | undefined, points = false): { text: string; dir: 'up' | 'down' | 'flat' } | null {
  if (cur === null || cur === undefined || prev === null || prev === undefined) return null;
  const c = Number(cur);
  const p = Number(prev);
  if (points) {
    const d = Math.round((c - p) * 10) / 10;
    return { text: `${d > 0 ? '+' : d < 0 ? '−' : ''}${Math.abs(d)} نقطة`, dir: d > 0 ? 'up' : d < 0 ? 'down' : 'flat' };
  }
  if (p === 0) return c === 0 ? { text: '0٪', dir: 'flat' } : null;
  const d = Math.round(((c - p) / p) * 1000) / 10;
  return { text: `${d > 0 ? '+' : d < 0 ? '−' : ''}${Math.abs(d)}٪`, dir: d > 0 ? 'up' : d < 0 ? 'down' : 'flat' };
}
