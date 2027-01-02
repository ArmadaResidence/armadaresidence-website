// «المحادثات» — Guest Hub «مركز الضيوف», session H3 (13 Nov 2026; docs/guest-hub/GUEST-HUB-SPEC.md §5.2, §5.3, §6.2–§6.4;
// copy.md §6; DECISIONS.md 2026-11-13 «Guest Hub H3 — the inbox»). The calls of the inbox and every label it shows.
// Since H5 (14 Nov 2026) the assistant writes: its replies wait as drafts («بموافقة الفريق») for «إرسال» / «تعديل ثم
// إرسال» / «رفض» (a compare-and-set on the server), its «تجربة» replies are shown and never sent, «إعادة للمساعد» returns
// a conversation to it, and «الترجمة» / «اقتراحات» call the models through hub-admin (counted in the budget). The server decides every rule
// (supabase/migrations/20261113300000_guest_hub_inbox.sql: inbox: edit + the unit scope, the 24-hour window, the
// approved template, «الإرسال من المركز», a blocked number); this file words them. Message text is read here and in
// pages/Inbox.tsx only (scripts/hub-privacy-check.mjs) — never in an export, a report or a notification.
import { supabase } from './supabase';
import * as api from './api';
import type { Saved } from './api';
import { countWord, west, type CountNoun } from './format';

export type HubState = 'new' | 'inquiry' | 'collecting' | 'quoted' | 'awaiting_confirmation' | 'booked' | 'awaiting_payment' | 'human' | 'closed';
export type Tab = 'waiting' | 'leads' | 'unanswered' | 'assistant' | 'drafts' | 'all' | 'closed' | 'orders';

export interface InboxRow {
  id: string;
  unit_id: string;
  unit_key: string;
  unit_name: string;
  channel_kind: string;
  state: HubState;
  owner_kind: 'assistant' | 'staff' | 'phone' | null;
  owner_staff_id: string | null;
  owner_name: string | null;
  tags: string[];
  topics: string[];
  priority: 'normal' | 'high';
  language: string | null;
  waiting_since: string | null;
  /** 27 Dec 2026: the earliest late guest message no colleague has answered (stored long after it was sent) */
  late_since?: string | null;
  /** 1 Jan 2027: «متابعة» — a typed booking request the guest did not complete; until when it stays there */
  lead_since?: string | null;
  lead_until?: string | null;
  /** 1 Jan 2027: «لم يُرد عليها» — the reply window closed and nobody had answered; what it is about (the hand-off's reason) */
  unanswered_at?: string | null;
  reason?: string | null;
  /** a colleague's own number («رقم داخلي») */
  internal?: boolean;
  window_expires_at: string | null;
  /** «وضع الاستعداد»: the end of the assistant's wait for a staff reply (null = none running) */
  standby_until?: string | null;
  is_test: boolean;
  blocked: boolean;
  name: string;
  phone_last4: string;
  last_at: string;
  unread: number;
  last: { author: string; kind: string; line: string; at: string } | null;
  /** 30 Nov 2026: a message of ours did not reach the guest (after its retries) — «تعذّر الإرسال» */
  send_failed?: SendFailure | null;
}
/** 30 Nov 2026 (Ahmed): a failed send of ours — its code and class (whatsapp.ts waErrorClass); the reason and the next step
 *  are worded here (sendFailureText), never by the server */
export interface SendFailure {
  at: string;
  code: string | null;
  class: 'transient' | 'window' | 'permanent' | 'unknown';
  author: 'assistant' | 'staff' | 'system';
  window_open: boolean;
  message_id?: string;
  retryable?: boolean;
}
export interface Timers {
  amber: number;
  red: number;
  escalate: number;
  human_close_hours: number;
}
export interface InboxUnit {
  id: string;
  key: string;
  kind: 'branch' | 'dining';
  name: string;
  status: 'active' | 'hidden';
}
export interface InboxList {
  rows: InboxRow[];
  more: boolean;
  counts: Record<'waiting' | 'assistant' | 'drafts' | 'all' | 'closed', number> & { failed?: number; leads?: number; unanswered?: number };
  units: InboxUnit[];
  timers: Timers;
  inbox_on: boolean;
  can_edit: boolean;
}
export interface Filters {
  tab: Tab;
  unit?: string;
  state?: string;
  owner?: string;
  channel?: string;
  language?: string;
  q?: string;
  blocked?: boolean;
  /** 1 Jan 2027: «أرقام داخلية» only */
  internal?: boolean;
  /** 30 Nov 2026: «تعذّر الإرسال» only */
  failed?: boolean;
}

export interface Msg {
  id: string;
  direction: 'in' | 'out';
  author: 'guest' | 'assistant' | 'staff' | 'phone' | 'phone_auto' | 'system';
  staff_id: string | null;
  staff_name: string | null;
  kind: string;
  body: string | null;
  payload: Record<string, unknown>;
  language: string | null;
  media_path: string | null;
  media_mime: string | null;
  media_purged: boolean;
  /** H7: a voice note's transcript («تفريغ صوتي» — guest text), its length; an image's category; what the media became */
  transcript?: string | null;
  transcript_seconds?: number | null;
  media_category?: string | null;
  media_status?: string | null;
  status: string;
  error_code: string | null;
  /** 30 Nov 2026: the provider's codes of a failure, the attempts, and whether «إعادة الإرسال» can still send it */
  error_detail?: string | null;
  send_attempts?: number | null;
  retryable?: boolean;
  sent_at: string;
  /** 27 Dec 2026: «وصلت متأخرة», and when it reached us */
  late?: boolean;
  stored_at?: string | null;
  purged: boolean;
  unanswered: boolean;
  /** H5: the staff translation (Arabic) of a guest message — on demand, never sent */
  translation?: string | null;
  approved_by_name?: string | null;
  approved_at?: string | null;
  edited_before_send?: boolean;
  turn_id?: string | null;
  /** the knowledge cards an assistant reply drew from */
  sources?: { id: string; key: string; title: string }[];
}
export interface TemplateLog {
  source: 'booking' | 'eyab';
  template: string;
  meta_template?: string | null;
  status: string;
  ref?: string | null;
  branch: string | null;
  language: string | null;
  at: string;
}
export interface HubEvent {
  kind: string;
  from: string | null;
  to: string | null;
  reason: string | null;
  at: string;
  actor: string | null;
}
export interface Thread {
  conversation: {
    id: string;
    unit_id: string;
    unit_key: string;
    unit_kind: 'branch' | 'dining' | 'brand';
    branch: string;
    unit_name: string;
    channel_kind: string;
    channel_address: string;
    /** S1: meta for Instagram / Messenger */
    channel_provider?: string;
    /** S1: «Human Agent» (once Meta approved it): staff text until the guest's last message + 7 days */
    human_agent_until?: string | null;
    /** S1: the branch named on «السوشيال» */
    branch_named?: string | null;
    sending_enabled: boolean;
    state: HubState;
    owner_kind: InboxRow['owner_kind'];
    owner_staff_id: string | null;
    owner_name: string | null;
    human_reason: string | null;
    priority: 'normal' | 'high';
    language: string | null;
    /** 24 Dec 2026: ms | id while the guest writes Malay or Indonesian (language stays en beside it) */
    guest_language?: string | null;
    window_expires_at: string | null;
    waiting_since: string | null;
    /** 27 Dec 2026 */
    late_since?: string | null;
    standby_until?: string | null;
    /** H9 fix 3: why the last reply turn waited or not (internal.hub_standby_last) */
    standby_last?: { reason: StandbyReason | null; until: string | null; outcome: string | null; at: string } | null;
    last_guest_at: string | null;
    last_staff_at: string | null;
    tags: string[];
    topics: string[];
    referral: Record<string, string> | null;
    created_at: string;
    closed_at: string | null;
    is_test: boolean;
    can_edit: boolean;
    templates_approved: string[];
    /** H5 */
    test_state?: HubState | null;
    unit_mode?: 'off' | 'test' | 'shadow' | 'licensed';
    assistant?: { active: boolean; mode: string | null; reason: string | null };
    can_release?: boolean;
    can_pause?: boolean;
    /** 1 Jan 2027: «متابعة», «إعادة فتح المحادثة» */
    lead_since?: string | null;
    lead_until?: string | null;
    reopened_at?: string | null;
    can_reopen?: boolean;
    /** 1 Jan 2027: «لم يُرد عليها», «إعادة إلى القائمة» */
    unanswered_at?: string | null;
    unanswered_from?: string | null;
    can_requeue?: boolean;
    /** 30 Nov 2026: «تعذّر الإرسال» */
    send_failed?: SendFailure | null;
  };
  guest: {
    id: string;
    name: string | null;
    wa_name: string | null;
    label: string;
    phone: string | null;
    language: string | null;
    member: boolean;
    consent: string | null;
    opted_out: boolean;
    blocked: boolean;
    /** 1 Jan 2027: a colleague's own number */
    internal?: boolean;
    marketing_hold: boolean;
    tags: string[];
    notes: string | null;
    stays: number;
    last_stay: string | null;
    bookings: { id: string; ref: string; status: string; branch: string; check_in: string; check_out: string }[];
  };
  messages: Msg[];
  templates: TemplateLog[];
  events: HubEvent[];
  episodes: { id: string; unit_name: string; state: HubState; created_at: string; closed_at: string | null }[];
  transfer_units: { id: string; name: string }[];
  team: { staff_id: string; full_name: string }[];
  timers: Timers;
}

// ── calls ──
async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) api.fail(error, fn);
  return data as T;
}
/** H9 fix 4 (18 Nov 2026): the server's tabs only — «الفريق» (?tab=team, H9 fix 3) or a link with an unknown tab reads the
 *  list as «بانتظار الرد» (the red bar «القيمة غير صالحة.» came from tab=team reaching hub_inbox_list) */
export const SERVER_TABS = ['waiting', 'leads', 'unanswered', 'assistant', 'drafts', 'all', 'closed'] as const;
export const listTab = (t: string | null | undefined): Tab => (t === 'orders' || (SERVER_TABS as readonly string[]).includes(String(t)) ? (t as Tab) : 'waiting');
/** H9 fix 4: the page's own words when the list or a conversation cannot be loaded — what failed and what to do */
export function loadError(what: 'list' | 'thread' | 'team', message: string): string {
  const head = what === 'list' ? 'تعذّر تحميل قائمة المحادثات.' : what === 'thread' ? 'تعذّر فتح هذه المحادثة.' : 'تعذّر تحميل محادثات الفريق.';
  const bare = /^القيمة غير صالحة/.test(message) || !message;
  const reason = bare ? 'أحد عوامل التصفية في الرابط غير معروف.' : message;
  const todo = bare ? 'اضغط «مسح عوامل التصفية» أو افتح «المحادثات» من القائمة الجانبية.' : 'حدّث الصفحة وأعد المحاولة؛ وإن تكرر فأبلغ مدير النظام.';
  return `${head} ${reason} ${todo}`.replace(/\s+/g, ' ').trim();
}
export const list = (f: Filters, before?: string) => {
  const tab = listTab(f.tab);
  const p: Record<string, unknown> = { tab: tab === 'orders' ? 'all' : tab };
  if (tab === 'orders') p.tag = 'order';
  for (const k of ['unit', 'state', 'owner', 'channel', 'language'] as const) if (f[k]) p[k] = f[k];
  if (f.q?.trim()) p.q = f.q.trim();
  if (f.blocked) p.blocked = true;
  if (f.internal) p.internal = true;
  if (f.failed) p.failed = true;
  if (before) p.before = before;
  return rpc<InboxList>('hub_inbox_list', { p });
};
export const thread = (id: string) => rpc<Thread>('hub_thread', { p_conversation: id });
export const takeOver = (id: string) => rpc<{ ok: boolean; changed: boolean }>('hub_take_over', { p_conversation: id });
export const close = (id: string) => rpc<{ ok: boolean; changed: boolean }>('hub_close', { p_conversation: id });
/** 1 Jan 2027 (Ahmed): a conversation closed by mistake comes back as it was — nothing is sent to the guest */
/** «إعادة إلى القائمة»: back in «بانتظار موظف» for 48 hours; nothing is sent */
export const requeue = (id: string) => rpc<Saved & { changed: boolean }>('hub_requeue', { p_conversation: id });
export const reopen = (id: string) => rpc<Saved & { changed: boolean; state: HubState }>('hub_reopen', { p_conversation: id });
/** a colleague's own number: out of «بانتظار موظف», the alerts and the assistant */
export const setInternal = (id: string, internal: boolean) => rpc<Saved & { internal: boolean }>('hub_internal_number', { p_conversation: id, p_internal: internal });
export const addNote = (id: string, text: string) => rpc<{ ok: boolean; message_id: string }>('hub_note_add', { p_conversation: id, p_text: text });
export const transfer = (id: string, unit: string, note: string) => rpc<{ ok: boolean; unit: string }>('hub_transfer', { p_conversation: id, p_unit: unit, p_note: note });
export const assign = (id: string, staff: string) => rpc<{ ok: boolean }>('hub_assign', { p_conversation: id, p_staff: staff });
export const block = (id: string, blocked: boolean) => rpc<Saved & { blocked: boolean }>('hub_block_number', { p_conversation: id, p_blocked: blocked });
export const markUnanswered = (message: string) => rpc<{ ok: boolean; changed: boolean }>('hub_mark_unanswered', { p_message: message });
export const badge = (test = false) => rpc<number>('hub_inbox_badge', { p_test: test });
export const guestConversations = (profile: string) =>
  rpc<{ total: number; open: number; by_unit: { unit_name: string; count: number }[]; can_open: boolean; episodes: { id: string; unit_name: string; state: HubState; created_at: string; closed_at: string | null; topics: string[]; closed_reason: string | null }[] }>(
    'hub_guest_conversations', { p_profile: profile });

export interface SendResult {
  ok: boolean;
  error?: string;
  existing?: boolean;
  results?: { id: string; kind: string; status: string | null; error_code: string | null }[];
}
/** a staff send through hub-admin (the user's JWT; RLS decides). `key` = this press (a repeat sends nothing twice) */
export const send = (conversation: string, mode: 'text' | 'template' | 'held', body: string | null, key: string, language?: 'ar' | 'en') =>
  api.edge<SendResult>('hub-admin', { action: 'send', conversation, mode, body, key, ...(language ? { language } : {}) });
export const retry = (message: string) => api.edge<SendResult>('hub-admin', { action: 'retry', message });
// ── 1 Dec 2026 (Ahmed): the template picker — request_follow_up / payment_received (Meta-approved 30 Nov 2026) ──
export type PickerTemplate = 'request_follow_up' | 'payment_received';
export interface TemplateOptions {
  first_name: string | null;
  language: 'ar' | 'en';
  provider: string;
  templates: { name: PickerTemplate; spec: { verified: boolean; params: { key: string; min: number; max: number; pattern?: string }[] }; languages: Partial<Record<'ar' | 'en', { body: string; shape_ok: boolean }>> }[];
}
export const templateOptions = (conversation: string) => rpc<TemplateOptions>('hub_template_options', { p_conversation: conversation });
/** a picker template sent with the values staff typed; `verified` = «تم التحقق من وصول التحويل» (payment_received) */
export const sendStaffTemplate = (conversation: string, template: PickerTemplate, params: string[], language: 'ar' | 'en', key: string, verified: boolean) =>
  api.edge<SendResult>('hub-admin', { action: 'send_template', conversation, template, params, language, key, verified });
/** the labels of the picker's fields (staff see these, never the variable numbers) */
export const TEMPLATE_PARAM_LABELS: Record<string, { label: string; hint?: string }> = {
  first_name: { label: 'الاسم الأول للضيف' },
  subject: { label: 'بخصوص', hint: 'ما كان طلب الضيف، مثل: حجز غرفة لنهاية الأسبوع.' },
  amount: { label: 'المبلغ بالريال', hint: 'أرقام فقط، بلا فواصل أو كسور.' },
  ref: { label: 'رقم الحجز أو العقد', hint: 'مثل AR-20261201-ABCD أو رقم العقد.' },
};
/** a value the server will take (the same rule as internal.hub_staff_template_spec) — the field's error, or null */
export function templateParamError(p: { key: string; min: number; max: number; pattern?: string }, raw: string): string | null {
  const v = west(raw).replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim();
  if (!v) return 'هذا الحقل مطلوب.';
  if (v.length < p.min) return `اكتب ${p.min} أحرف على الأقل.`;
  if (v.length > p.max) return `الحد الأقصى ${p.max} حرفًا.`;
  if (p.key === 'amount' && !new RegExp(p.pattern ?? '^[0-9]+$').test(v)) return 'اكتب المبلغ أرقامًا فقط، بلا فواصل أو كسور.';
  if (p.key === 'ref' && !new RegExp(p.pattern ?? '.').test(v)) return 'اكتب رقم الحجز أو العقد بالحروف اللاتينية والأرقام.';
  return null;
}
/** the value as it goes to the server (Western digits, one line) */
export const templateParamValue = (raw: string) => west(raw).replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim();
/** S6: «حذف بيانات المحادثات» (the system admin) — the texts and media of the guest's conversations on every channel */
export const dataDelete = (profile: string) =>
  api.edge<{ ok: boolean; error?: string; conversations?: number; messages?: number; media?: number; notified?: string | null }>('hub-admin', { action: 'data_delete', profile });
/** H5: a staff send of a suggested reply — the guard runs on it in hub-admin before it leaves */
export const sendSuggestion = (conversation: string, body: string, key: string, language?: 'ar' | 'en') =>
  api.edge<SendResult & { reasons?: string[] }>('hub-admin', { action: 'send', conversation, mode: 'text', body, key, suggestion: true, ...(language ? { language } : {}) });
/** H5: a draft «إرسال» (body null) or «تعديل ثم إرسال» (the edited text) — a compare-and-set, then the send */
export const approve = (message: string, body: string | null) => api.edge<SendResult>('hub-admin', { action: 'approve', message, body });
export const reject = (message: string, reason: RejectReason, note: string | null) => rpc<{ ok: boolean; changed: boolean }>('hub_draft_reject', { p_message: message, p_reason: reason, p_note: note });
export const translate = (message: string) => api.edge<{ ok: boolean; translation?: string; error?: string }>('hub-admin', { action: 'translate', message });
export const suggest = (conversation: string) =>
  api.edge<{ ok: boolean; error?: string; suggestions?: { text: string; ok: boolean; reasons: string[] }[] }>('hub-admin', { action: 'suggest', conversation });
export const release = (id: string) => rpc<{ ok: boolean; state: HubState }>('hub_release', { p_conversation: id });
export const pauseUnit = (unit: string) => rpc<Saved>('hub_pause_unit', { p_unit: unit });
export const banner = () => rpc<{ assistant_on: boolean; capped: boolean; api_credit: boolean; alert: boolean }>('hub_engine_banner');
/** «رفض» reasons (copy.md §6) */
export type RejectReason = 'wrong_info' | 'tone' | 'needs_team' | 'other';
export const REJECT_REASONS: { key: RejectReason; label: string }[] = [
  { key: 'wrong_info', label: 'معلومة غير صحيحة' }, { key: 'tone', label: 'أسلوب غير مناسب' }, { key: 'needs_team', label: 'يحتاج الفريق' }, { key: 'other', label: 'سبب آخر' },
];
/** a refusal of the assistant's calls, in Arabic */
export const ASSIST_ERRORS: Record<string, string> = {
  hub_budget_cap: 'بلغت تكلفة المساعد الحد أو لم تُحدَّد الميزانية، فلا ترجمة ولا اقتراحات الآن.',
  hub_api_credit: 'رصيد كلود انتهى، فلا ترجمة ولا اقتراحات الآن.',
  hub_model: 'تعذّر الحصول على الرد من النموذج، أعد المحاولة بعد قليل.',
  hub_nothing_to_translate: 'لا نص في هذه الرسالة.',
  hub_guard: 'الرد لا يجتاز قواعد الرد (رقم أو رابط أو كلمة غير مسموحة)، فعدّله قبل الإرسال.',
  hub_no_assistant: '«المساعد يعمل» متوقف.',
  hub_unit_off: 'المساعد متوقف في هذه الوحدة.',
  hub_unit_test: 'الوحدة في «تجربة»: تبقى المحادثة مع الفريق.',
  'not allowed': 'لا صلاحية لهذا الإجراء.',
};
export const assistError = (code: string | null | undefined) => (code ? ASSIST_ERRORS[code] ?? SEND_ERRORS[code] ?? 'تعذّر تنفيذ الطلب.' : 'تعذّر تنفيذ الطلب.');
export const newKey = () => crypto.randomUUID();

/** a short-lived link (5 minutes) to an inbound media file in the private bucket hub-media — the unit's RLS decides */
export async function mediaUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage.from('hub-media').createSignedUrl(path, 300);
  if (error || !data?.signedUrl) throw new Error('تعذّر فتح الملف الآن.');
  return data.signedUrl;
}

// ── labels (copy.md §6) ──
export const STATE_LABELS: Record<HubState, string> = {
  new: 'جديدة', inquiry: 'استفسار', collecting: 'جمع التفاصيل', quoted: 'عُرض السعر', awaiting_confirmation: 'بانتظار تأكيد الضيف', booked: 'تم الحجز',
  awaiting_payment: 'بانتظار الدفع', human: 'مع الفريق', closed: 'مغلقة',
};
/** H6c (Ahmed, 15 Nov 2026 — copy.md §6): «مع الفريق» in two halves — «بانتظار موظف» (handed, no staff reply yet: the
 *  assistant keeps answering what it can) and «مع موظف» (a staff member replied or took it: the assistant is silent until
 *  the branch's «عودة المساعد» minutes of staff silence) */
export function stateText(state: HubState, owner_kind?: string | null, human_reason?: string | null): string {
  if (state !== 'human') return STATE_LABELS[state] ?? state;
  if (human_reason === 'test_mode' || human_reason === 'cart_order') return STATE_LABELS.human;
  // S10 (Ahmed, 26 Nov 2026): a real account while the channel is «حسابات التجربة فقط» — recorded only, nobody waits
  if (human_reason === 'social_record_only') return 'تسجيل فقط';
  return owner_kind === 'staff' || owner_kind === 'phone' ? 'مع موظف' : 'بانتظار موظف';
}
export const TAB_LABELS: Record<Tab, string> = { waiting: 'بانتظار موظف', leads: 'متابعة', unanswered: 'لم يُرد عليها', assistant: 'مع المساعد', drafts: 'مسودات للموافقة', all: 'الكل', closed: 'مغلقة', orders: 'طلبات' };
/** «متابعة» (Ahmed, 1 Jan 2027): typed booking requests the guest did not complete — no alert, and they leave by themselves
 *  when the stay date passes or the reply window closes */
export const LEADS_HINT = 'طلبات حجز كتبها الضيف ولم يكملها. لا تنتظر ردًّا ولا يصل عنها تنبيه؛ راسل الضيف إن أردت، وتخرج من هنا وحدها عندما يمر موعد الإقامة أو تُغلق نافذة الرد.';
/** «لم يُرد عليها» (Ahmed, 1 Jan 2027): the reply window closed before anybody answered */
export const UNANSWERED_HINT = 'محادثات أُغلقت نافذة الرد فيها قبل أن يجيب أحد. تبقى مفتوحة بلا تنبيه: تواصل مع الضيف بالهاتف أو بقالب، ثم أغلقها أو أعدها إلى القائمة. وتعود وحدها إذا كتب الضيف من جديد.';
export const TABS: Tab[] = ['waiting', 'leads', 'unanswered', 'assistant', 'drafts', 'all', 'closed'];
/** 6 Dec 2026: «طلب حجز مكتوب» (a typed booking request handed to reception), «تعارض سعر» (the calendar's price differs from
 *  a price the team sent earlier — the dashboard alert; the thread's note names both prices) */
export const TAG_LABELS: Record<string, string> = { order: 'طلب', typed_booking: 'طلب حجز مكتوب', price_conflict: 'تعارض سعر' };
/** the tags shown as an alert (red) in the list */
export const ALERT_TAGS = new Set(['price_conflict']);
export function ownerText(kind: InboxRow['owner_kind'], name: string | null): string {
  if (kind === 'assistant') return 'المساعد';
  if (kind === 'phone') return 'الجوال';
  if (kind === 'staff') return name ?? 'موظف';
  return 'بلا مسؤول';
}
export const OWNER_FILTERS: { value: string; label: string }[] = [
  { value: '', label: 'كل المسؤولين' }, { value: 'me', label: 'أنا' }, { value: 'none', label: 'بلا مسؤول' }, { value: 'phone', label: 'الجوال' }, { value: 'assistant', label: 'المساعد' },
];
/** S1 (25 Nov 2026): the channel of a conversation — its label in «المحادثات» and the filter */
export const CHANNEL_LABELS: Record<string, string> = { whatsapp: 'واتساب', instagram: 'انستجرام', messenger: 'ماسنجر' };
export const channelLabel = (k: string | null | undefined): string => CHANNEL_LABELS[String(k ?? '')] ?? String(k ?? '');
export const CHANNEL_FILTERS: { value: string; label: string }[] = [{ value: '', label: 'كل القنوات' }, ...Object.entries(CHANNEL_LABELS).map(([value, label]) => ({ value, label }))];
/** S1: the reply window of Instagram / Messenger — 24 hours from the guest's last message; then staff text only with
 *  «Human Agent» (7 days, once approved); after that «انتهت نافذة الرد» and nothing can be sent */
export function metaWindow(windowIso: string | null, agentIso: string | null | undefined, now = Date.now()): { open: boolean; agent: boolean; text: string } {
  const w = windowState(windowIso, now);
  if (w.open) return { open: true, agent: false, text: w.text };
  const left = agentIso ? (Date.parse(agentIso) - now) / 60000 : -1;
  if (left > 0) return { open: true, agent: true, text: `انتهت نافذة الـ24 ساعة؛ يمكن رد الفريق بوسم Human Agent خلال ${durationG(left)}` };
  return { open: false, agent: false, text: 'انتهت نافذة الرد' };
}
export const LANGUAGE_FILTERS: { value: string; label: string }[] = [{ value: '', label: 'كل اللغات' }, { value: 'ar', label: 'العربية' }, { value: 'en', label: 'الإنجليزية' },
  // 26 Dec 2026 (Ahmed): Malay and Indonesian guests (hub_conversations.guest_language)
  { value: 'ms', label: 'الماليزية' }, { value: 'id', label: 'الإندونيسية' }];
export const ACTIONS = {
  take_over: 'تولّي المحادثة', release: 'إعادة للمساعد', transfer: 'تحويل', close: 'إغلاق المحادثة', note: 'ملاحظة', template: 'إرسال قالب', held: 'إرسال عند رد الضيف',
  block: 'حظر الرقم', unblock: 'إلغاء حظر الرقم', reopen: 'إعادة فتح المحادثة', requeue: 'إعادة إلى القائمة', internal: 'رقم داخلي', not_internal: 'ليس رقمًا داخليًا', unanswered: 'المساعد لم يعرف', send: 'إرسال', send_close: 'إرسال وإغلاق', retry: 'إعادة الإرسال',
  suggestions: 'اقتراحات', translate: 'الترجمة', pause: 'إيقاف المساعد مؤقتًا',
} as const;
export const MARKS = { note: 'ملاحظة داخلية — لا تصل للضيف', phone: 'من الجوال', phone_auto: 'رسالة تلقائية من الجوال',
  // 26 Dec 2026 (Ahmed): the system admin's action under a human phone reply — never the automatic label itself
  phone_auto_save: 'حفظها كرسالة تلقائية', media_gone: 'وسائط محذوفة', test: 'تجربة', template: 'قالب', unsent: 'سحب الضيف هذه الرسالة',
  // 27 Dec 2026 (Ahmed): a guest message stored long after it was sent
  late: 'وصلت متأخرة' } as const;
/** since when the conversation waits for the team: its hand-off, or a late message nobody answered — the earlier one */
export const waitsSince = (r: Pick<InboxRow, 'state' | 'waiting_since' | 'late_since'>): string | null =>
  [r.state === 'human' ? r.waiting_since : null, r.state === 'closed' ? null : r.late_since ?? null].filter((x): x is string => !!x).sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null;
/** the draft bubble's actions (copy.md §6) */
export const DRAFT_ACTIONS = { send: 'إرسال', edit: 'تعديل ثم إرسال', reject: 'رفض' } as const;
/** a guest message worth translating for staff: not Arabic (spec §2.8 — on demand) */
export const needsTranslation = (m: Pick<Msg, 'direction' | 'body' | 'language'>) =>
  m.direction === 'in' && !!m.body && (m.language ? m.language !== 'ar' : (m.body.match(/[A-Za-z]/g) ?? []).length > (m.body.match(/[\u0621-\u064A]/g) ?? []).length);

/** the delivery state of an outbound message */
export function statusText(m: Pick<Msg, 'status' | 'error_code'>): { text: string; tone: 'ok' | 'muted' | 'error' } {
  switch (m.status) {
    case 'read': return { text: 'قُرئت ✓✓', tone: 'ok' };
    case 'delivered': return { text: 'وصلت ✓✓', tone: 'muted' };
    case 'sent':
    case 'accepted': return { text: 'أُرسلت ✓', tone: 'muted' };
    case 'queued': return { text: 'جارٍ الإرسال…', tone: 'muted' };
    case 'held': return { text: 'تُرسل عند رد الضيف', tone: 'muted' };
    case 'test': return { text: 'تجربة — لم تُرسل', tone: 'muted' };
    case 'superseded': return { text: 'لم تُرسل (أُغلقت المحادثة)', tone: 'muted' };
    case 'pending_approval': return { text: 'بانتظار الموافقة', tone: 'muted' };
    case 'approved': return { text: 'وافق عليها الفريق', tone: 'muted' };
    case 'rejected': return { text: 'رفضها الفريق', tone: 'muted' };
    case 'failed': return { text: `تعذّر الإرسال${m.error_code ? ` — ${sendError(m.error_code)}` : ''}`, tone: 'error' };
    default: return { text: m.status, tone: 'muted' };
  }
}

/** a refusal from hub-admin / the send RPCs, in Arabic */
export const SEND_ERRORS: Record<string, string> = {
  hub_window_closed: 'انتهت نافذة الرد (24 ساعة من آخر رسالة للضيف): استخدم «إرسال عند رد الضيف» أو «إرسال قالب».',
  hub_window_open: 'نافذة الرد مفتوحة: أرسل الرد مباشرة.',
  hub_sending_off: 'الإرسال من المركز متوقف لهذا الرقم. يشغّله من يملك «إعدادات المساعد».',
  hub_inbox_off: '«تخزين المحادثات» متوقف، فلا يُرسل شيء من المحادثات.',
  hub_blocked: 'هذا الرقم محظور، فلا يُرسل إليه شيء.',
  hub_template_not_approved: 'هذا القالب غير معتمد لهذا الرقم بهذه اللغة.',
  hub_template_params: 'راجع الحقول: قيمة غير صالحة.',
  hub_template_unverified: 'ضع علامة على «تم التحقق من وصول التحويل» قبل الإرسال.',
  hub_template_shape: 'هذا القالب يحتاج قيمًا لا تملؤها اللوحة، فلا يُرسل من هنا.',
  hub_closed: 'هذه المحادثة مغلقة.',
  hub_body: 'اكتب الرد (حتى 4096 حرفًا).',
  hub_no_phone: 'لا يوجد رقم صالح لهذا الضيف.',
  // S1: Instagram / Messenger
  hub_no_recipient: 'لا يوجد حساب انستجرام أو ماسنجر مرتبط بهذا الضيف.',
  hub_window_meta: 'انتهت نافذة الرد: لا يُرسل شيء على انستجرام أو ماسنجر حتى يكتب الضيف من جديد.',
  hub_system_admin_only: 'هذا الإجراء لمدير النظام فقط.',
  no_token: 'مفتاح ميتا غير مضبوط على الخادم.',
  token: 'رفضت ميتا مفتاح الصفحة. يحتاج مدير النظام إلى إنشاء مفتاح جديد.',
  permission: 'ينقص تطبيق ميتا صلاحية لهذا الإرسال.',
  unavailable: 'هذا الحساب لم يعد متاحًا على ميتا.',
  rate_limit: 'تجاوزنا حد الإرسال لدى ميتا مؤقتًا. حاول بعد دقائق.',
  meta_down: 'تعذّر الوصول إلى ميتا. حاول بعد قليل.',
  no_template: 'لا توجد قوالب على انستجرام أو ماسنجر.',
  hub_retry: 'لا تُعاد إلا رسالة تعذّر إرسالها.',
  window_closed: 'انتهت نافذة الرد قبل الإرسال.',
  timeout: 'لم يرد YCloud في الوقت؛ قد تكون الرسالة وصلت. تحقّق قبل إعادة الإرسال.',
  network: 'تعذّر الاتصال بـ YCloud.',
  not_configured: 'مفتاح YCloud غير مضبوط على الخادم.',
  payload: 'تعذّر تجهيز الرسالة.',
  rejected: 'رفض واتساب الرسالة.',
  // 30 Nov 2026: the classes of a failed send (whatsapp.ts waErrorClass)
  server_error: 'تعذّر على واتساب استلام الرسالة مؤقتًا.',
  rate_limited: 'تجاوزنا حد الإرسال لدى واتساب مؤقتًا.',
  maintenance: 'خدمة واتساب في صيانة مؤقتة.',
  recipient: 'رقم الضيف لا يستقبل رسائل واتساب.',
  unsupported: 'واتساب لا يقبل هذا النوع من الرسائل.',
  template_not_approved: 'القالب غير معتمد لدى واتساب.',
  hub_retry_permanent: 'لن ينجح إرسال هذه الرسالة مرة أخرى: اتصل بالضيف أو أرسل ردًا جديدًا.',
  sending_off: 'الإرسال من المركز متوقف لهذا الرقم.',
  blocked: 'الرقم محظور.',
  closed: 'أُغلقت المحادثة.',
  'not allowed': 'لا صلاحية لهذا الإجراء.',
};
export const sendError = (code: string | null | undefined) => (code ? SEND_ERRORS[code] ?? META_SEND_ERRORS[code] ?? 'تعذّر الإرسال.' : 'تعذّر الإرسال.');
/** Meta's own codes, as YCloud's status webhook records them (30 Nov 2026) */
const META_SEND_ERRORS: Record<string, string> = {
  '131047': 'انتهت نافذة الـ24 ساعة قبل الإرسال.',
  '131026': 'رقم الضيف لا يستقبل رسائل واتساب.',
  '131049': 'لم يُسلّم واتساب الرسالة حفاظًا على جودة الرسائل.',
  '130403': 'لم يُسلّم واتساب الرسالة لأن الرقم محظور.',
  '130472': 'لم يُسلّم واتساب الرسالة (تجربة من واتساب).',
  '131000': 'خطأ مؤقت لدى واتساب.',
  '131016': 'خدمة واتساب غير متاحة مؤقتًا.',
  '131051': 'واتساب لا يقبل هذا النوع من الرسائل.',
  '131053': 'تعذّر رفع الوسائط إلى واتساب.',
};

/** 30 Nov 2026 (Ahmed): «تعذّر الإرسال» — the Arabic reason and the next step; for a closed window exactly «انتهت نافذة
 *  الـ24 ساعة — أرسل قالبًا أو اتصل بالضيف» */
export const SEND_FAILED_LABEL = 'تعذّر الإرسال';
export function sendFailureText(f: Pick<SendFailure, 'code' | 'class' | 'window_open'>, meta = false): { reason: string; next: string } {
  if (f.class === 'window' || !f.window_open) {
    return meta
      ? { reason: 'انتهت نافذة الرد.', next: 'لا يُرسل شيء على انستجرام أو ماسنجر حتى يكتب الضيف من جديد.' }
      : { reason: 'انتهت نافذة الـ24 ساعة — أرسل قالبًا أو اتصل بالضيف', next: 'استخدم «إرسال قالب» أو اتصل بالضيف هاتفيًا.' };
  }
  const reason = sendError(f.code);
  if (f.class === 'transient') return { reason: `${reason} حاولنا ثلاث مرات.`, next: 'اضغط «إعادة الإرسال»، وإن تكرر فاتصل بالضيف.' };
  if (f.class === 'permanent') {
    if (f.code === 'unsupported' || f.code === '131051' || f.code === '131053') return { reason, next: 'أرسل الرد نصًا مكتوبًا من جديد.' };
    return { reason, next: 'اتصل بالضيف هاتفيًا؛ لن تنجح إعادة الإرسال.' };
  }
  return { reason, next: 'اضغط «إعادة الإرسال»، وإن تكرر فاتصل بالضيف.' };
}

/** one line of the timeline («الأحداث») — codes only, never guest words */
const REASONS: Record<string, string> = {
  assistant_off: 'لا مساعد بعد', phone_reply: 'رد من الجوال', take_over: 'تولّاها موظف', staff_reply: 'رد موظف', assign: 'إسناد', transfer: 'تحويل',
  cancel_booking: 'طلب إلغاء حجز', staff: 'موظف', idle: 'خمول', human_timeout: '72 ساعة بعد آخر رد', blocked: 'حظر الرقم', release: 'إعادة للمساعد',
  // H5: why the assistant handed a conversation to the team (codes only)
  test_mode: 'الوحدة في «تجربة»', budget_cap: 'بلغت التكلفة الحد', budget_unset: 'الميزانية غير محددة', api_credit: 'رصيد كلود انتهى', rate_limit: 'تجاوز حد الرسائل',
  engine_error: 'خطأ في المحرك', no_source: 'لا مصدر للإجابة', guard: 'لم يجتز الرد القواعد', complaint: 'شكوى', compensation: 'طلب تعويض', human_request: 'طلب موظفًا',
  media: 'رسالة وسائط', third_language: 'لغة أخرى', out_of_scope: 'خارج خدمات أرمادا', failed_understanding: 'لم تُفهم الرسالة', draft_rejected: 'رُفضت المسودة',
  booking_change: 'تعديل حجز أو إلغاؤه', multi_room: 'أكثر من غرفة', team_price: 'سعر يخالف ما أرسله الفريق', arrive_now: 'يصل الآن بعد منتصف الليل', day_use: 'يريد الغرفة بالساعات', lost_item: 'غرض مفقود', not_booked: 'ذكر أنه لم يحجز أو أن الرقم خطأ', arrival_time: 'أبلغ بموعد وصوله', contract_link: 'سأل عن رابط العقد', remark: 'ملاحظة من الضيف', early_extension: 'وصول مبكر أو تمديد', stay_booking: 'حجز إقامة', hall_request: 'طلب القاعة',
  group_request: 'طلب مجموعة', prices_hidden: 'الأسعار مخفية', always_handoff: 'موضوع للفريق دائمًا', dining_order: 'طلب طعام', cart_order: 'طلب من القائمة',
  order_status: 'حالة طلب', table_booking: 'حجز طاولة', booking_status: 'حالة حجز', assistant: 'المساعد', handoff: 'تحويل للفريق', unit_off: 'الوحدة متوقفة',
  // S3 (26 Nov 2026): S10 — recorded only while the channel is «حسابات التجربة فقط»; back to the assistant once it may reply
  social_record_only: 'تسجيل فقط (حساب ليس حساب تجربة)', social_audience: 'سمح الجمهور برد المساعد',
  // 1 Jan 2027 (Ahmed): what ends a wait in «بانتظار موظف» without a press — and a conversation opened again
  assistant_served: 'أكمل المساعد الخدمة', ack_only: 'شكر أو تأكيد من الضيف', staff_replied: 'ردّ الفريق', phone_auto: 'رسالة تلقائية من الجوال',
  stay_done: 'انتهت الإقامة أو التقييم', lead_expired: 'انتهت مدة المتابعة', typed_booking: 'طلب حجز مكتوب لم يكتمل', handled_outside: 'عولج خارج اللوحة',
  stale: 'لم يُرد عليها: مرّ يومان وأُغلقت نافذة الرد', stale_cleanup: 'لم يُرد عليها: مرّ يومان وأُغلقت نافذة الرد', reopen: 'إعادة فتح',
  window_closed: 'أُغلقت نافذة الرد قبل أن يجيب أحد، فنُقلت إلى «لم يُرد عليها»', window_closed_cleanup: 'أُغلقت نافذة الرد قبل أن يجيب أحد، فنُقلت إلى «لم يُرد عليها»', requeue: 'أُعيدت إلى القائمة',
  internal_number: 'رقم داخلي',
  wrong_info: 'معلومة غير صحيحة', tone: 'أسلوب غير مناسب', needs_team: 'يحتاج الفريق', other: 'سبب آخر', draft: 'مسودة المساعد',
};
/** what an unanswered conversation is about, on its row */
export const reasonText = (code: string | null | undefined): string => (code ? REASONS[code] ?? '' : '');
export function eventText(e: HubEvent, units: Record<string, string> = {}): string {
  const who = e.actor ? ` — ${e.actor}` : '';
  const why = e.reason ? REASONS[e.reason] ?? e.reason : '';
  switch (e.kind) {
    case 'state': return `الحالة: ${STATE_LABELS[e.to as HubState] ?? e.to}${why ? ` (${why})` : ''}${who}`;
    case 'handoff': return `إلى الفريق${why ? ` (${why})` : ''}${who}`;
    case 'owner': return `المسؤول: ${e.to === 'staff' ? 'موظف' : e.to === 'phone' ? 'الجوال' : e.to === 'assistant' ? 'المساعد' : 'بلا مسؤول'}${who}`;
    case 'transfer': return `تحويل من ${units[e.from ?? ''] ?? e.from} إلى ${units[e.to ?? ''] ?? e.to}${who}`;
    case 'close': return `أُغلقت المحادثة${why ? ` (${why})` : ''}${who}`;
    case 'block': if (e.reason === 'internal_number') return `${e.to === 'internal' ? 'سُجّل الرقم رقمًا داخليًا' : 'لم يعد الرقم داخليًا'}${who}`;
      return `${e.to === 'blocked' ? 'حُظر الرقم' : 'أُلغي حظر الرقم'}${who}`;
    case 'unanswered': return `أُضيفت رسالة إلى «لم أعرف الإجابة»${who}`;
    case 'cancel_word': return `كلمة «إلغاء»${why ? ` (${why})` : ''}`;
    case 'resume': return `إعادة للمساعد${who}`;
    case 'test': return `تجربة: ${STATE_LABELS[e.to as HubState] ?? e.to}${why ? ` (${why})` : ''}`;
    case 'approve': return `أُرسلت مسودة المساعد${e.to === 'edited' ? ' بعد تعديلها' : ''}${who}`;
    case 'reject': return `رُفضت مسودة المساعد (${REASONS[e.to ?? ''] ?? e.to})${who}`;
    default: return `${e.kind}${who}`;
  }
}
export const TEMPLATE_LABELS: Record<string, string> = {
  booking_request_received: 'استلام طلب الحجز', booking_confirmed: 'تأكيد الحجز', booking_cancelled: 'إلغاء الحجز', arrival_reminder: 'تذكير الوصول',
  stay_review: 'طلب التقييم', eyab_welcome: 'ترحيب إياب', eyab_offer: 'عرض إياب', optout_reply: 'رد إيقاف العروض', cancel_question: 'سؤال «إلغاء»',
  cancel_booking_notice: 'إشعار إلغاء الحجز', hub_reply_ready: 'لدى الفريق رد', request_follow_up: 'متابعة طلب', payment_received: 'تأكيد استلام مبلغ',
};

// ── times (copy.md §6: «ينتظر منذ {duration}», «تنتهي نافذة الرد خلال {duration}», «انتهت نافذة الرد») ──
// after «منذ» / «خلال» the dual is genitive: «منذ دقيقتين», «خلال ساعتين»
const MIN_G: CountNoun = { zero: 'أقل من دقيقة', one: 'دقيقة واحدة', two: 'دقيقتين', few: 'دقائق', many: 'دقيقة', gen: 'دقيقة' };
const HOUR_G: CountNoun = { zero: 'أقل من ساعة', one: 'ساعة واحدة', two: 'ساعتين', few: 'ساعات', many: 'ساعة', gen: 'ساعة' };
const DAY_G: CountNoun = { zero: 'أقل من يوم', one: 'يوم واحد', two: 'يومين', few: 'أيام', many: 'يومًا', gen: 'يوم' };
export function durationG(minutes: number): string {
  const m = Math.max(0, Math.floor(minutes));
  if (m < 1) return 'أقل من دقيقة';
  if (m < 60) return countWord(m, MIN_G);
  if (m < 48 * 60) return countWord(Math.floor(m / 60), HOUR_G);
  return countWord(Math.floor(m / 1440), DAY_G);
}
export const minutesSince = (iso: string | null, now = Date.now()) => (iso ? Math.max(0, (now - Date.parse(iso)) / 60000) : 0);
export const waitingText = (iso: string, now = Date.now()) => `ينتظر منذ ${durationG(minutesSince(iso, now))}`;
/** green / amber / red from hub_reply_amber_min / hub_reply_red_min (spec §2.3.4) */
export function timerTone(iso: string | null, t: Pick<Timers, 'amber' | 'red'>, now = Date.now()): 'green' | 'amber' | 'red' | null {
  if (!iso) return null;
  const m = minutesSince(iso, now);
  return m >= t.red ? 'red' : m >= t.amber ? 'amber' : 'green';
}
export function windowState(iso: string | null, now = Date.now()): { open: boolean; text: string } {
  const left = iso ? (Date.parse(iso) - now) / 60000 : -1;
  if (left <= 0) return { open: false, text: 'انتهت نافذة الرد' };
  return { open: true, text: `تنتهي نافذة الرد خلال ${durationG(left)}` };
}

/** the inbox's keyboard shortcuts (e.code, so they work on an Arabic layout too) — the page tour lists them */
export const SHORTCUTS: { code: string; keys: string; label: string }[] = [
  { code: 'KeyN', keys: 'Alt + N', label: 'المحادثة التالية المنتظرة' },
  { code: 'KeyR', keys: 'Alt + R', label: 'كتابة رد' },
  { code: 'KeyT', keys: 'Alt + T', label: 'تولّي المحادثة' },
  { code: 'KeyC', keys: 'Alt + C', label: 'إغلاق المحادثة' },
];

/** «وضع الاستعداد» (16 Nov 2026): the countdown «المساعد يرد بعد m:ss» — the twin of _shared/hub/standby.ts → standbyLabel */
export function countdownText(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
export const standbyText = (ms: number) => `المساعد يرد بعد ${countdownText(ms)}`;

/** H9 fix 3 (Ahmed, 17 Nov 2026): why a turn waited for a staff reply or not — the twin of _shared/hub/standby.ts →
 *  standbyReasonText: «ينتظر رد الفريق — m:ss» / «لم ينتظر: …» */
export type StandbyReason = 'waiting' | 'off' | 'no_shift' | 'engaged' | 'tap' | 'tag';
export const STANDBY_REASON_TEXT: Record<Exclude<StandbyReason, 'waiting'>, string> = {
  off: 'لم ينتظر: وضع الاستعداد متوقف',
  no_shift: 'لم ينتظر: لا يوجد موظف في الوردية الآن',
  engaged: 'لم ينتظر: المحادثة جارية مع المساعد',
  tap: 'لم ينتظر: ضغطة على زر من أزرارنا',
  tag: 'لم ينتظر: المحادثة مع الفريق',
};
export function standbyReasonText(r: StandbyReason, msLeft = 0): string {
  return r === 'waiting' ? `ينتظر رد الفريق — ${countdownText(msLeft)}` : STANDBY_REASON_TEXT[r];
}

/** H9 fix 3: «المحادثات» → «الفريق» — the staff and management numbers' conversations with the line (30 days) */
export interface StaffThreadRow { who: string; kind: 'staff' | 'report'; branch: string; unit: string; name: string; role: string; last_at: string; count: number; teachings: number; cards: number }
export interface StaffThreadMsg {
  id: string; direction: 'in' | 'out'; kind: 'text' | 'audio' | 'button'; body: string | null; status: string | null; audio_seconds: number | null; at: string;
  teach: { status: string; reason: string | null; card: { id: string; key: string; kind: 'fact' | 'rule'; text_ar: string; status: string; source: string } | null } | null;
}
export const staffThreads = async () => (await rpc<{ rows: StaffThreadRow[] }>('hub_staff_threads')).rows;
export const staffThread = async (who: string, unit: string) => (await rpc<{ messages: StaffThreadMsg[] }>('hub_staff_thread', { p_who: who, p_unit: unit })).messages;
