// «مركز الضيوف» — the dashboard side of session H1 (13 Nov 2026; docs/guest-hub/GUEST-HUB-SPEC.md §5.6, copy.md §6;
// DECISIONS.md 2026-11-13 «Guest Hub H1 — foundations»): the calls of «إعدادات المساعد» and every label it shows.
// The server decides every rule (public.hub_* in supabase/migrations/20261113100000_guest_hub_foundation.sql); this file
// words them. Nothing here switches anything on by itself: the gates come from the server — the engine gate is missing
// until H5, so every mode but «متوقف» and «المساعد يعمل» stay off; «تخزين المحادثات» may be switched on since H2 (13 Nov
// 2026) and stays off until Ahmed switches it. H2 adds «استقبال واتساب»: the one webhook's events and, for the system
// admin, «تحديث أحداث الاستقبال» (hub-admin update_webhook_events).
import { supabase } from './supabase';
import * as api from './api';
import type { Saved } from './api';

export type UnitMode = 'off' | 'test' | 'shadow' | 'licensed';
export type GateCode = 'hidden' | 'channel' | 'persona' | 'skills' | 'menu_link' | 'test_lab' | 'engine' | 'inbox_engine' | 'inbox_on' | 'decided_off' | 'budget' | 'system_admin' | 'extra_lab';

export interface HubChannel {
  id: string;
  kind: string;
  address: string;
  waba_id: string | null;
  display_name: string | null;
  connected: boolean;
  verified_at: string | null;
  provider_status: string | null;
  quality_rating: string | null;
  messaging_limit: string | null;
  sending_enabled: boolean;
}
export interface HubMember {
  staff_id: string;
  full_name: string;
  role: api.Role;
  branch: string | null;
  active: boolean;
}
export interface HubUnit {
  id: string;
  key: string;
  kind: 'branch' | 'dining';
  name_ar: string;
  name_en: string;
  branch: string;
  status: 'active' | 'hidden';
  mode: UnitMode;
  skills: string[];
  sort: number;
  persona_published: boolean;
  venue: { id: string; slug: string; name_ar: string; name_en: string; status: string; menu: string } | null;
  channels: HubChannel[];
  members: HubMember[];
  /** what «تجربة» still lacks (H5) */
  gates: GateCode[];
  /** what «بموافقة الفريق» / «يرد تلقائيًا» still lack — the test lab of H6 among them */
  gates_shadow?: GateCode[];
  persona?: Persona | null;
  /** H6: the persona being edited (not yet published) and the latest full test-lab run of the unit */
  persona_draft?: Persona | Record<string, never>;
  persona_pending?: boolean;
  knowledge_hidden?: boolean;
  lab?: UnitLab;
  /** H7: «الفويس» / «الصور» (off until the system admin switches one on) and today's transcribed seconds */
  voice_on?: boolean;
  images_on?: boolean;
  voice_used_seconds?: number;
}
export interface Persona {
  tone: number;
  emoji: boolean;
  greeting_new_ar: string;
  greeting_new_en: string;
  greeting_returning_ar: string;
  greeting_returning_en: string;
}
export interface UnitLab {
  run_id: string | null;
  finished_at?: string;
  trigger?: string;
  items?: number;
  passed?: number;
  blocking?: string[];
  gaps?: string[];
}
export interface HubStaff {
  staff_id: string;
  full_name: string;
  role: api.Role;
  branch: string | null;
}
export interface HubRecipient {
  id: string;
  email: string;
  active: boolean;
  filter_confirmed_at: string | null;
}
export interface HubTemplate {
  channel_id: string;
  unit: string;
  name: string;
  language: string;
  category: string | null;
  status: string;
  reason: string | null;
  read_at: string;
}
export interface HubAlert {
  id: string;
  kind: string;
  unit: string | null;
  payload: Record<string, unknown>;
  created_at: string;
}
/** spent and left (spec §7.3) — internal.hub_budget_state */
export interface BudgetState {
  day: string;
  month: string;
  alert_pct: number;
  daily_budget: number | null;
  monthly_budget: number | null;
  daily_spent: number;
  monthly_spent: number;
  unset: boolean;
  capped: boolean;
  daily_capped: boolean;
  monthly_capped: boolean;
  daily_alert: boolean;
  monthly_alert: boolean;
  api_credit: boolean;
  api_credit_since: string | null;
  api_credit_last_try: string | null;
}
export interface HubOverview {
  can_edit: boolean;
  system_admin?: boolean;
  budget?: BudgetState;
  all_branches: boolean;
  engine_ready: boolean;
  inbox_ready: boolean;
  units: HubUnit[];
  staff: HubStaff[];
  settings: Record<string, unknown>;
  switch_gates: { hub_assistant_on: GateCode[]; hub_inbox_on: GateCode[] };
  recipients: HubRecipient[] | null;
  templates: HubTemplate[];
  alerts: HubAlert[];
}

export async function overview(): Promise<HubOverview> {
  const { data, error } = await supabase.rpc('hub_assistant_overview');
  if (error) api.fail(error, 'hub_assistant_overview');
  return data as HubOverview;
}
async function saved(fn: string, args: Record<string, unknown>): Promise<Saved> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) api.fail(error, fn);
  return data as Saved;
}
export const unitSave = (id: string, nameAr: string, nameEn: string) => saved('hub_unit_save', { p_id: id, p_name_ar: nameAr, p_name_en: nameEn, p_sort: null });
export const membersSet = (unit: string, staff: string[]) => saved('hub_unit_members_set', { p_unit: unit, p_staff: staff });
export const modeSet = (unit: string, mode: UnitMode) => saved('hub_unit_mode_set', { p_unit: unit, p_mode: mode });
export const settingSet = (key: string, value: unknown) => saved('hub_setting_set', { p_key: key, p_value: value });
/** «إيقاف مؤقت» of a unit (H5): any inbox: edit member; resuming is the system admin's (hub_unit_mode_set) */
/** the credit hold (29 Nov 2026): its state (assistant: view) and «استئناف المساعد» (the system admin only) */
export interface CreditHold {
  held: boolean;
  started_at: string | null;
  last_probe_at: string | null;
  probes: number;
  recovered_at: string | null;
  held_email: string | null;
  held_wa: string | null;
  system_admin: boolean;
}
export async function creditStatus(): Promise<CreditHold> {
  const { data, error } = await supabase.rpc('hub_credit_status');
  if (error) api.fail(error, 'hub_credit_status');
  return data as CreditHold;
}
export const creditRelease = () => saved('hub_credit_release', {});
export const pauseUnit = (unit: string) => saved('hub_pause_unit', { p_unit: unit });
/** H7: «الفويس» / «الصور» of one unit — on: the system admin; off: any assistant: edit holder of the branch (null = unchanged) */
export const mediaSet = (unit: string, voice: boolean | null, images: boolean | null) => saved('hub_unit_media_set', { p_unit: unit, p_voice: voice, p_images: images });
export const MEDIA_SWITCHES = {
  voice: { label: 'الفويس', on: 'تُفرَّغ الرسائل الصوتية ويُرد عليها نصًا', off: 'تذهب الرسائل الصوتية إلى الفريق دون تفريغ' },
  images: { label: 'الصور', on: 'تُصنَّف الصور أولًا ويُرد على لقطات الشاشة، وتذهب المستندات وصور المشاكل إلى الفريق', off: 'تذهب الصور إلى الفريق دون قراءة' },
} as const;
/** H7: an image's category (copy.md §6) — the only thing stored about an image */
export const MEDIA_CATEGORY_LABELS: Record<string, string> = {
  id_document: 'مستند هوية', payment: 'إيصال دفع أو بطاقة', screenshot: 'لقطة شاشة', problem: 'صورة مشكلة', place: 'صورة غرفة أو مكان', other: 'صورة أخرى',
};
/** H7: what a voice note or an image became (copy.md §6) */
export const MEDIA_STATUS_LABELS: Record<string, string> = {
  transcribed: 'فُرّغت', classified: 'صُنّفت', too_long: 'أطول من خمس دقائق — للفريق', voice_capped: 'بعد حد التفريغ اليومي — للفريق',
  failed_download: 'تعذّر تنزيل الملف', failed_transcribe: 'تعذّر التفريغ', empty: 'لا كلام في التسجيل', unknown_language: 'لغة لم تُعرف', failed_vision: 'تعذّرت قراءة الصورة',
};

// ── «الميزانية» (H5, 14 Nov 2026 — spec §5.6 item 5, §7.3) ──
export interface BudgetOverview {
  state: BudgetState;
  system_admin: boolean;
  prices: Record<string, { input: number; output: number; long_from?: number; long_input?: number; long_output?: number; read_at?: string; source?: string }> | null;
  models: Record<string, string> | null;
  by_unit: { unit: string; name: string; today: number | null; month: number | null }[];
  by_layer: { layer: string; source: string; calls: number; today: number | null; month: number | null; seconds?: number | null }[];
  /** H7: OpenAI's transcription — its own line, outside the Claude budget */
  audio?: { today_seconds: number; month_seconds: number; today_usd: number; month_usd: number; cap_minutes: number } | null;
}
export async function budgetOverview(): Promise<BudgetOverview> {
  const { data, error } = await supabase.rpc('hub_budget_overview');
  if (error) api.fail(error, 'hub_budget_overview');
  return data as BudgetOverview;
}
export const LAYER_LABELS: Record<string, string> = { understand: 'الفهم', tag: 'تصنيف المواضيع', compose: 'كتابة الرد', translate: 'الترجمة', suggest: 'الاقتراحات', draft_card: 'مسودات البطاقات',
  summary: 'سطر تنبيه الفريق', staff_chat: 'محادثة الزملاء', vision: 'قراءة الصور', transcribe: 'تفريغ الرسائل الصوتية (OpenAI)' };
/** H7: whole minutes of seconds, in words (Western digits) */
export function minutesOf(seconds: number | null | undefined): string {
  const m = Math.round(Math.max(0, Number(seconds ?? 0)) / 60);
  if (m === 0) return 'أقل من دقيقة';
  if (m === 1) return 'دقيقة واحدة';
  if (m === 2) return 'دقيقتان';
  return m % 100 >= 3 && m % 100 <= 10 ? `${m} دقائق` : `${m} دقيقة`;
}
// H6 (14 Nov 2026): the test lab and the simulator are counted apart (spec §7.3)
export const SOURCE_LABELS: Record<string, string> = { turn: 'المحادثات', staff: 'طلبات الفريق', test_lab: 'مختبر الاختبار', simulator: 'المحاكي' };
export const MODEL_LABELS: Record<string, string> = { understand: 'الفهم', tag: 'تصنيف المواضيع', translate: 'الترجمة', compose: 'كتابة الرد', suggest: 'الاقتراحات',
  vision: 'قراءة الصور', transcribe: 'تفريغ الرسائل الصوتية' };
/** USD as the page writes it: «4.25 دولار» (Western digits) */
export const usd = (n: number | null | undefined) => `${(Math.round(Number(n ?? 0) * 100) / 100).toFixed(2)} دولار`;
/** the state line of the budget: capped, the credit, an alert, or fine */
export function budgetLine(b: BudgetState): { tone: 'error' | 'amber' | 'ok'; text: string } {
  if (b.api_credit) return { tone: 'error', text: 'المساعد موقوف في كل الوحدات: رفضت أنثروبيك الطلبات بسبب الرصيد أو الفوترة أو حد الاستخدام. لا يصل للضيوف أي رد منه، وما زالت الرسائل تُسجَّل. لا يعود إلا بـ«استئناف المساعد».' };
  if (b.unset) return { tone: 'amber', text: 'الميزانية غير محددة، فلا يعمل المساعد في أي وحدة.' };
  if (b.capped) return { tone: 'error', text: 'بلغت التكلفة الحد: كل المحادثات تذهب إلى الفريق حتى تبدأ الفترة التالية أو تُرفع الميزانية.' };
  if (b.daily_alert || b.monthly_alert) return { tone: 'amber', text: `بلغت التكلفة ${b.alert_pct}% من الميزانية ${b.daily_alert ? 'اليومية' : 'الشهرية'}.` };
  return { tone: 'ok', text: 'التكلفة داخل الميزانية.' };
}
export const recipientsSet = (list: { id?: string; email: string; active: boolean; filter_confirmed: boolean }[]) =>
  saved('hub_summary_recipients_set', { p_recipients: list });

export interface VerifyResult {
  ok: boolean;
  error?: string;
  display_name?: string | null;
  status?: string | null;
  quality_rating?: string | null;
  messaging_limit?: string | null;
}
// ── «استقبال واتساب» (H2, 13 Nov 2026): the one YCloud webhook's events ──
/** the events of the one endpoint, as the page names them */
export const WEBHOOK_EVENTS: { key: string; label: string; hub: boolean }[] = [
  { key: 'whatsapp.inbound_message.received', label: 'الرسائل الواردة', hub: false },
  { key: 'whatsapp.message.updated', label: 'حالات التسليم', hub: false },
  { key: 'whatsapp.smb.message.echoes', label: 'الردود من جوال الفرع', hub: true },
  { key: 'whatsapp.phone_number.quality_updated', label: 'جودة الرقم', hub: true },
];
export interface WebhookStatus {
  system_admin: boolean;
  registered: boolean;
  events: string[];
  registered_at: string | null;
}
export async function webhookStatus(): Promise<WebhookStatus> {
  const { data, error } = await supabase.rpc('hub_webhook_status');
  if (error) api.fail(error, 'hub_webhook_status');
  return data as WebhookStatus;
}
export const WEBHOOK_ERRORS: Record<string, string> = {
  hub_webhook_not_registered: 'لم يُسجَّل استقبال ردود واتساب بعد.',
  hub_webhook_unexpected: 'ردّ YCloud بما لم نتوقعه، فلم يُغيَّر شيء. أعد المحاولة أو راجع حساب YCloud.',
  hub_ycloud: 'تعذّر الاتصال بـ YCloud الآن، أعد المحاولة بعد قليل.',
  hub_ycloud_not_configured: 'مفتاح YCloud غير مضبوط على الخادم.',
  hub_store: 'أُضيفت الأحداث في YCloud لكن تعذّر حفظها هنا، اضغط الزر مرة أخرى.',
};
export const webhookError = (code: string | undefined) => WEBHOOK_ERRORS[code ?? ''] ?? WEBHOOK_ERRORS.hub_ycloud;
/** H3 (13 Nov 2026): READ the one endpoint's events at YCloud (GET only) and record them — the page shows what YCloud has */
export const readWebhookEvents = () => api.edge<{ ok: boolean; error?: string; events?: string[]; changed?: boolean }>('hub-admin', { action: 'read_webhook_events' });
/** H3: «الإرسال من المركز» of a channel (assistant: edit, every branch; a verified channel only — spec §7.1) */
export const channelSendingSet = (channel: string, on: boolean) => saved('hub_channel_sending_set', { p_channel: channel, p_on: on });
export const updateWebhookEvents = () =>
  api.edge<{ ok: boolean; error?: string; added?: string[]; unchanged?: boolean; events?: string[] }>('hub-admin', { action: 'update_webhook_events' });

export const verifyChannel = (channel: string) => api.edge<VerifyResult>('hub-admin', { action: 'verify_channel', channel });
export const refreshTemplates = () => api.edge<{ ok: boolean; results: { channel: string; ok: boolean; count?: number; error?: string }[] }>('hub-admin', { action: 'refresh_templates' });

// ── labels (copy.md §6 for the modes; the rest written for this page) ──
export const MODE_LABELS: Record<UnitMode, string> = { off: 'متوقف', test: 'تجربة', shadow: 'بموافقة الفريق', licensed: 'يرد تلقائيًا في المواضيع المفعّلة' };
export const MODES: UnitMode[] = ['off', 'test', 'shadow', 'licensed'];
export const GATE_LABELS: Record<GateCode, string> = {
  hidden: 'الوحدة مخفية، والوحدة المخفية لا تُشغَّل أبدًا',
  channel: 'قناة واتساب متصلة وتم التحقق منها',
  persona: 'نشر شخصية الوحدة (الأسلوب والتحية)',
  skills: 'مهارة واحدة على الأقل',
  menu_link: 'رابط قائمة الطعام في «المطاعم والمقاهي»',
  test_lab: 'آخر تشغيل كامل لأسئلة الوحدة في «مختبر الاختبار» بلا سؤال راسب إلا «فجوة معروفة»',
  engine: 'محرك المساعد',
  budget: 'تحديد الميزانية اليومية والشهرية في «الميزانية»',
  system_admin: 'يشغّله مدير النظام وحده',
  extra_lab: 'آخر تشغيل في «مختبر الاختبار» يشمل أسئلة الماليزي والإندونيسي، ناجحًا بلا سؤال راسب منها',
  inbox_engine: 'استقبال الرسائل وتخزينها — يُبنى في الجلسة التالية',
  inbox_on: 'تشغيل «تخزين المحادثات» أولًا',
  decided_off: 'قرار 13 نوفمبر 2026: ملخص الصباح بلا أرقام مالية',
};
export const gateText = (g: string) => GATE_LABELS[g as GateCode] ?? g;
export const KIND_LABELS: Record<HubUnit['kind'], string> = { branch: 'فرع', dining: 'مطعم أو مقهى' };
export const STATUS_LABELS: Record<HubUnit['status'], string> = { active: 'ظاهرة', hidden: 'مخفية' };
/** the switches of «المفاتيح العامة» (spec §7.1) */
export const SWITCHES: { key: 'hub_assistant_on' | 'hub_inbox_on' | 'hub_price_first' | 'hub_package_followup' | 'hub_handoff_email' | 'hub_meal_events_offer' | 'hub_cards_followup' | 'hub_ad_attribution' | 'hub_multi_room' | 'hub_extra_languages'; label: string; text: string }[] = [
  { key: 'hub_assistant_on', label: 'المساعد يعمل', text: 'المفتاح العام: عند إيقافه لا يكتب المساعد شيئًا في أي وحدة، وتبقى الرسائل التلقائية الحالية كما هي.' },
  { key: 'hub_inbox_on', label: 'تخزين المحادثات', text: 'تخزين رسائل واتساب وعرضها في «المحادثات» (نص الرسالة يُحفظ 12 شهرًا والوسائط 90 يومًا).' },
  // Ahmed, 27 Nov 2026 — from the ads analysis (docs/whatsapp-ads-analysis-2026-11-27.md)
  { key: 'hub_price_first', label: 'السعر أولًا', text: 'عند السؤال عن سعر الغرفة بلا تواريخ: يرسل المساعد «يبدأ من» لكل نوع غرفة في الفرع من تقويم الأسعار (أقل سعر متاح في الثلاثين يومًا القادمة)، ثم يسأل عن الموعد بأزرار: الليلة، بكرة، نهاية الأسبوع، تاريخ آخر.' },
  { key: 'hub_package_followup', label: 'سؤال الباقة ومتابعتها', text: 'بعد قائمة الباقات يسأل المساعد عن الباقة بأزرار وعن تاريخ المناسبة. إن لم يرد الضيف تُرسل متابعة واحدة بعد 3 ساعات داخل نافذة واتساب (24 ساعة) فقط، ولا تُرسل إن كتب الضيف أو ألغى الاشتراك أو كانت المحادثة مع الفريق.' },
  // Ahmed, 28 Nov 2026: this one switch governs EVERY conversation-alert email (DECISIONS.md 2026-11-28)
  { key: 'hub_handoff_email', label: 'تنبيه التحويل بلا رد', text: 'مفتاح كل إيميلات تنبيه المحادثات. عند تشغيله: التصعيد الذي لم يجد أحدًا من الفريق يصل لمدير النظام في إيميل واحد مجمّع، مرة كل ساعتين على الأكثر، بالمحادثات التي ما زالت بانتظار الرد، وتُرسل إيميلات «محادثة بانتظار الرد» و«شكوى من ضيف» كالمعتاد. عند إيقافه لا يصل أي إيميل تنبيه عن المحادثات لأي بريد (الفروع ومدير النظام وغيرهما). التنبيهات داخل اللوحة تعمل في الحالتين، ولا يغيّر هذا المفتاح رسائل واتساب للفريق.' },
  // 13 Dec 2026 (seasonal meals, session 2): OFF until Ahmed switches it on
  // Ahmed, 16 Dec 2026 (the ads relaunch): both OFF — the follow-up until he approves its text (copy.md §4.14), the ad link
  // until the privacy sentence is approved and published on /policies/
  { key: 'hub_cards_followup', label: 'متابعة بعد عرض الغرف', text: 'إن رأى الضيف كروت الغرف بأسعار تواريخه ثم لم يكتب شيئًا 30 دقيقة، تُرسل له رسالة متابعة واحدة داخل نافذة واتساب (24 ساعة) فقط. لا تُرسل بعد رد من الفريق أو تحويل، ولا في محادثات التجربة أو التسجيل فقط، ولا لمن ألغى الاشتراك.' },
  { key: 'hub_ad_attribution', label: 'ربط الحجز بالإعلان بنفس رقم الجوال', text: 'إذا حجز ضيف من الموقع أو عن طريق الاستقبال برقم جوال بدأ محادثة من إعلان خلال الأيام السبعة السابقة، يُنسب الحجز لذلك الإعلان في «التقارير» ← «حسب إعلان واتساب». لا يُرسل شيء إلى أي منصة إعلانية. يُشغَّل بعد نشر جملة الخصوصية المحدّثة في صفحة السياسات.' },
  // Ahmed, 16 Dec 2026 (multi-room booking in the chat): OFF until he approves its texts (copy.md §4.15) and the targeted lab is green
  { key: 'hub_multi_room', label: 'حجز أكثر من غرفة في المحادثة', text: 'يحجز المساعد غرفتين أو أكثر من نوع الغرفة نفسه في الفرع نفسه وللتواريخ نفسها (حتى 4 غرف؛ 5 غرف فأكثر تذهب للمبيعات كطلب مجموعة). يتأكد من توفر كل الغرف معًا، ويرسل ملخصًا واحدًا بالسعر لكل غرفة ولكل ليلة والإجمالي، ويسجّل الحجز «طلبًا» يؤكده الاستقبال دائمًا — يظهر عدد الغرف في الحجوزات والإيميل وتنبيه واتساب، وتُؤكَّد الغرف وتُلغى معًا. أنواع غرف مختلفة في الطلب نفسه تذهب للفريق كما هي اليوم.' },
  // Ahmed, 24 Dec 2026: OFF until the translations (docs/guest-hub/copy-ms-id.md) are reviewed and approved and the lab with the
  // new cases passes
  { key: 'hub_extra_languages', label: 'اللغات الإضافية (ماليزي وإندونيسي)', text: 'عند تشغيله يرد المساعد بالماليزية أو الإندونيسية على من يكتب بهما، في واتساب وانستجرام وماسنجر والتعليقات، بالأسعار والمعلومات نفسها. ملاحظات الفريق وتنبيهاته تبقى بالعربية، ورسائل القوالب والإيميلات تصل هؤلاء الضيوف بالإنجليزية. عند إيقافه تبقى القاعدة الحالية: رسالة ثابتة ثم تحويل للفريق.' },
  { key: 'hub_meal_events_offer', label: 'عرض وجبات المناسبات في المحادثة', text: 'عندما تشمل الإقامة ليلة عليها وجبة مناسبة متاحة في «الوجبات والخطط» (الفرع مشغَّل، قبل آخر موعد للحجز، والمقاعد تكفي)، يعرضها المساعد مرة واحدة بعد اختيار الوجبات بسعرها لكل الضيوف، بزرّي «أضف المناسبة» و«لا، شكرًا». لا تُعرض لمن لا يقيم في الفندق.' },
];
export const NOT_YET = 'في «تجربة» لا يصل شيء للضيف وتبقى المحادثة مع الفريق. «بموافقة الفريق» يحتاج آخر تشغيل كامل لأسئلة الوحدة في «مختبر الاختبار» بلا سؤال راسب إلا «فجوة معروفة»، ثم ينتظر كل رد ضغطة من الفريق. «يرد تلقائيًا» يرسل وحده فقط في المواضيع التي فعّلها مدير النظام في «التراخيص».';

/** YCloud's template status in Arabic (the raw value stays beside it) */
export const TEMPLATE_STATUS: Record<string, string> = {
  APPROVED: 'معتمد',
  PENDING: 'قيد المراجعة',
  IN_REVIEW: 'قيد المراجعة',
  REJECTED: 'مرفوض',
  PAUSED: 'موقوف مؤقتًا',
  DISABLED: 'معطّل',
  DELETED: 'محذوف',
  LIMIT_EXCEEDED: 'تجاوز الحد',
};
export const templateStatus = (s: string) => TEMPLATE_STATUS[s] ?? s;
export const LANGUAGE_LABELS: Record<string, string> = { ar: 'العربية', en: 'الإنجليزية', ms: 'الماليزية', id: 'الإندونيسية' };
export const CATEGORY_LABELS: Record<string, string> = { UTILITY: 'خدمي', MARKETING: 'تسويقي', AUTHENTICATION: 'تحقق' };
export const QUALITY_LABELS: Record<string, string> = { GREEN: 'عالية', HIGH: 'عالية', YELLOW: 'متوسطة', MEDIUM: 'متوسطة', RED: 'منخفضة', LOW: 'منخفضة', UNKNOWN: 'غير معروفة' };
export const qualityText = (q: string | null) => (q ? QUALITY_LABELS[q.toUpperCase()] ?? q : 'لم تُقرأ بعد');
/** 16 Dec 2026: why an escalation found nobody else (hub_handoffs.escalation_note / the alert's why) */
export const ESCALATION_WHY: Record<string, string> = {
  no_channel: 'الإرسال من المركز متوقف على رقم الفرع',
  no_other_staff_on_shift: 'لا يوجد موظف آخر في الوردية',
  manager_already_alerted: 'مدير الاستقبال وصله التنبيه من قبل',
  no_manager_slot: 'لا يوجد رقم لمدير الاستقبال',
};
export const ALERT_LABELS: Record<string, string> = {
  budget_pct: 'اقتربت تكلفة المساعد من الميزانية',
  budget_cap: 'بلغت تكلفة المساعد الحد',
  portfolio_pct: 'اقترب حد الإرسال المشترك',
  quality_drop: 'انخفضت جودة رقم واتساب',
  offer_ending: 'عرض ينتهي قريبًا',
  card_expiring: 'بطاقة معرفة تنتهي قريبًا',
  spike: 'سؤال يتكرر فجأة',
  escalation: 'محادثة تنتظر الرد طويلًا',
  complaint: 'شكوى من ضيف',
  webhook_silent: 'لم تصل رسائل من واتساب منذ مدة',
  template_rejected: 'قالب واتساب مرفوض أو موقوف',
  api_credit: 'رصيد كلود انتهى',
  flagged_wrong: 'رد خاطئ أُرسل لضيف',
  model_error: 'تعذّر الوصول إلى نموذج المساعد',
  voice_cap: 'بلغ تفريغ الرسائل الصوتية حده اليومي',
  staff_send: 'رسالة للفريق لم تُرسل (تنبيه أو تقرير)',
  departures_missing: 'لم تُرفع قائمة المغادرين اليوم حتى 8:30',
  send_limit: 'رسائل أُجّلت بسبب حد الإرسال المشترك',
  handoff_unanswered: 'محادثة محوّلة لم يصلها رد مكتوب من الفريق',
  // 16 Dec 2026: an escalation that found nobody else in «الفريق والتقارير»
  escalation_admin: 'تصعيد لم يجد أحدًا من الفريق — وصل لمدير النظام',
  // 24 Dec 2026: a guest message no try could store — checked on the branch's phone, then closed by the system admin
  ingest_failed: 'رسالة ضيف لم تُسجَّل',
};
export const VERIFY_ERRORS: Record<string, string> = {
  hub_channel_not_found: 'لم يُعثر على هذا الرقم في حساب واتساب للأعمال على YCloud.',
  hub_channel_unknown: 'هذه القناة غير معروفة.',
  hub_ycloud: 'تعذّر الاتصال بـ YCloud الآن، أعد المحاولة بعد قليل.',
  hub_ycloud_not_configured: 'مفتاح YCloud غير مضبوط على الخادم.',
  hub_store: 'قُرئت البيانات لكن تعذّر حفظها، أعد المحاولة.',
};
export const verifyError = (code: string | undefined) => VERIFY_ERRORS[code ?? ''] ?? VERIFY_ERRORS.hub_ycloud;

/** the gates a server refusal names (hub_not_ready: the codes in its details) */
export function gatesOf(e: unknown): GateCode[] | null {
  const x = e as { raw?: string; details?: string };
  if (!/^hub_not_ready/.test(x?.raw ?? '')) return null;
  try {
    const v = JSON.parse(x.details ?? '[]') as unknown;
    return Array.isArray(v) ? (v as GateCode[]) : [];
  } catch {
    return [];
  }
}

/** who may join a unit's team: active staff of its branch or of every branch */
export const eligible = (staff: HubStaff[], unit: HubUnit) => staff.filter((s) => s.branch === null || s.branch === unit.branch);

/** the address of a WhatsApp number as the dashboard shows it (+966 53 662 2277) */
export function phoneText(e164: string): string {
  const m = /^\+966(\d{2})(\d{3})(\d{4})$/.exec(e164);
  return m ? `+966 ${m[1]} ${m[2]} ${m[3]}` : e164;
}

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** «تمت المراجعة» (24 Dec 2026): the system admin closes an «ingest_failed» alert after checking the phone */
export async function alertAck(id: string): Promise<void> {
  const { error } = await supabase.rpc('hub_alert_ack', { p_id: id });
  if (error) api.fail(error, 'hub_alert_ack');
}

/** H9 «حد الإرسال المشترك» (assistant: view): the unique recipients of templates in the last 24 hours, the limit, the 20 %
 *  reserve, what is held back now, and the tier each number reports */
export interface LimitStatus { limit: number; reserve: number; used: number; checks: number; reviews: number; deferred: number; pct: number; at: string;
  tiers: { unit: string; tier: string | null; quality: string | null }[] }
export async function sendLimitStatus(): Promise<LimitStatus> {
  const { data, error } = await supabase.rpc('hub_send_limit_status');
  if (error) api.fail(error, 'hub_send_limit_status');
  return data as LimitStatus;
}
