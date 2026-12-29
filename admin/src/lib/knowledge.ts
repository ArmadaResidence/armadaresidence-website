// «قاعدة المعرفة» and «أسعار الخدمات» — the dashboard side of Guest Hub H4 (14 Nov 2026; docs/guest-hub/GUEST-HUB-SPEC.md
// §4.4, §4.6, §4.7, §5.4, §5.5; DECISIONS.md 2026-11-14 «Guest Hub H4 — the knowledge base»). The server decides every
// rule (public.hub_* in supabase/migrations/20261114100000_guest_hub_knowledge.sql); this file calls it and words it.
// Reads: hub_cards_library (cards + pending + check + state, RLS knowledge: view), hub_knowledge_meta, hub_unanswered_list
// (the guest's words only through the unit scope), hub_knowledge_faq, hub_expiring, hub_service_prices. Writes:
// hub_card_save / hub_card_archive / hub_card_restore (one audit batch each; «تراجع» of an archive = restore),
// hub_knowledge_publish (never undoable), hub_unanswered_topic_set, hub_unanswered_resolve.
import { supabase } from './supabase';
import { fail, type Saved } from './api';
import type { CopyProblem } from './copy';
import { problemText } from './copy';
import policies from '../../../content/policies.json';

export const CARD_MAX = { title: 120, text: 1200, source: 300 };

export interface KnowledgeUnit {
  key: string;
  kind: 'branch' | 'dining';
  name_ar: string;
  status: 'active' | 'hidden';
  knowledge_hidden: boolean;
}
export interface KnowledgeTopic {
  key: string;
  label_ar: string;
  parent_key: string | null;
  always_handoff: boolean;
  faq_keys: string[];
}
export interface KnowledgeMeta {
  units: KnowledgeUnit[];
  topics: KnowledgeTopic[];
  card_days: number;
  offer_days: number;
  today: string;
}
export interface CardFields {
  key: string;
  unit_keys: string[];
  topic_keys: string[];
  title_ar: string;
  title_en: string;
  text_ar: string;
  text_en: string;
  source: string;
  source_date: string | null;
  expires_on: string | null;
}
export type CardProblemCode = CopyProblem['code'] | 'source_required' | 'source_date_required' | 'topic_required' | 'topic_unknown' | 'unit_unknown' | 'expiry_before_source';
export interface CardProblem extends Omit<CopyProblem, 'code' | 'part'> {
  code: CardProblemCode;
  part: 'title' | 'text' | 'meta';
}
export type CardState = 'draft' | 'published' | 'expired' | 'archived';
export interface Card extends CardFields {
  id: string;
  status: 'draft' | 'published' | 'archived';
  state: CardState;
  live: (CardFields & { sort: number }) | null;
  pending: boolean;
  check: { missing: CardProblem[] };
  /** H6: a draft written from a staff reply keeps the price that reply stated apart (never in the text) */
  price_note?: string | null;
  draft_origin?: { kind: 'staff_reply'; job: string; unanswered: string; cluster: string; date: string } | null;
  verified_by: string | null;
  verified_by_name: string | null;
  verified_at: string | null;
  published_at: string | null;
  first_published_at: string | null;
  faq_item_id: string | null;
  sort: number;
  is_test: boolean;
  /** H7b «التعلّم» (15 Nov 2026): learned by WhatsApp («تعلّم:») or from a staff reply — active at once, no «نشر» */
  learn_kind?: 'teach' | 'staff_reply' | null;
  learn_scope?: 'airport-road' | 'shafa-road' | 'both' | null;
  learn_by_name?: string | null;
  learn_day?: string | null;
  learn_no?: number | null;
  learned_at?: string | null;
  replaces_keys?: string[] | null;
}
/** «تعلّمها المساعد» (H7b): how a learned card came in, for its chip */
export const LEARN_LABEL: Record<'teach' | 'staff_reply', string> = { teach: 'تعليم واتساب', staff_reply: 'من رد الفريق' };
export const SOURCE_FILTER = [
  { value: 'all', label: 'كل المصادر' },
  { value: 'learned', label: 'تعلّمها المساعد' },
  { value: 'dashboard', label: 'من اللوحة' },
] as const;
export const isLearned = (c: Pick<Card, 'learn_kind'>) => c.learn_kind === 'teach' || c.learn_kind === 'staff_reply';
export interface QueueRow {
  id: string;
  count: number;
  topic_key: string | null;
  topic_label: string | null;
  first_at: string;
  last_at: string;
  units: string[] | null;
  excerpts: string[];
  hidden_excerpts: number;
  resolved_card_id: string | null;
  resolved_faq_id: string | null;
  resolved_at: string | null;
  /** H6: the draft card written from a staff reply to this question (prompts.md §7) — never published by itself */
  draft_card?: { id: string; key: string; title_ar: string; title_en: string; source: string; price_note: string | null; status: string; problems: number } | null;
  /** H7b «يحتاج قرارك»: a staff reply that was not learned (a price, a contradiction) — the staff wording for the unit's team only */
  decision?: { kind: DecisionReason; note?: string | null; at: string; reply: string | null; conflicts: { key: string; title_ar: string }[] } | null;
}
/** why a staff reply was not learned — 29 Dec 2026 (Ahmed) adds the approved policies and one guest's case */
export type DecisionReason = 'price' | 'contradiction' | 'policy' | 'one_off';
const POLICY_NOTE: Record<string, string> = { check_out: 'موعد المغادرة', check_in: 'موعد الوصول', cancellation: 'الإلغاء', breakfast_hours: 'مواعيد الإفطار', child_ages: 'أعمار الأطفال' };
/** the policy it goes against, for «تخالف السياسة المعتمدة» */
export const decisionNote = (d: { kind: DecisionReason; note?: string | null }): string => (d.kind === 'policy' && d.note && POLICY_NOTE[d.note] ? ` (${POLICY_NOTE[d.note]})` : '');
export const DECISION_LABEL: Record<DecisionReason, string> = {
  policy: 'تخالف السياسة المعتمدة — لم يتعلّمها المساعد',
  one_off: 'تخص حالة ضيف واحد — لم يتعلّمها المساعد',
  price: 'فيه سعر — لم يتعلّمه المساعد',
  contradiction: 'يتعارض مع بطاقة منشورة — لم يتعلّمه المساعد',
};
export interface FaqRead {
  id: string;
  key: string;
  category: string;
  q_ar: string;
  q_en: string;
  a_ar: string;
  a_en: string;
  pending: boolean;
  topics: string[];
}
export interface ExpiringItem {
  kind: 'card' | 'offer';
  id: string;
  key: string;
  title: string | null;
  ends: string;
}
export interface PublishResult {
  ok: boolean;
  reason?: 'blocked' | 'nothing' | 'gate';
  count?: number;
  /** H6: the test lab's gate — eval_required (a run is needed), eval_running, eval_blocked (the list), eval_stale */
  gate?: { ok?: boolean; gate: string; run_id?: string; blocked?: { key: string; unit: string }[]; known_gaps?: { key: string }[] };
  blocked?: { id: string; key: string; title_ar: string; missing: CardProblem[] }[];
}

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) fail(error, fn);
  return data as T;
}

export async function cards(): Promise<Card[]> {
  const { data, error } = await supabase.from('hub_cards_library').select('*').order('sort').order('key');
  if (error) fail(error, 'hub_cards_library');
  return (data ?? []) as Card[];
}
export const meta = () => rpc<KnowledgeMeta>('hub_knowledge_meta');
export const saveCard = (id: string | null, f: CardFields) => rpc<Saved & { id: string; key: string; check: { missing: CardProblem[] } }>('hub_card_save', { p_id: id, p: f });
export const archiveCard = (id: string) => rpc<Saved & { changed: boolean }>('hub_card_archive', { p_id: id });
export const restoreCard = (id: string) => rpc<Saved & { changed: boolean }>('hub_card_restore', { p_id: id });
/** «نشر» through the test lab (H6): a dry run says what blocks; the publish names the gate run that passed */
export const publish = (run: string | null = null) => rpc<PublishResult>('hub_knowledge_publish', { p_dry_run: false, p_eval_run: run });
export const publishCheck = () => rpc<PublishResult>('hub_knowledge_publish', { p_dry_run: true, p_eval_run: null });
export const queue = (status: 'open' | 'answered' | 'dismissed' = 'open') => rpc<{ rows: QueueRow[]; open: number }>('hub_unanswered_list', { p_status: status });
export const setQueueTopic = (id: string, topic: string | null) => rpc<Saved>('hub_unanswered_topic_set', { p_id: id, p_topic: topic });
export interface FaqDraft {
  category: 'booking' | 'stay' | 'branches' | 'business';
  q_ar: string;
  q_en: string;
  a_ar: string;
  a_en: string;
}
export const resolve = (id: string, p: { action: 'card' | 'faq' | 'both' | 'dismiss'; card_id?: string; faq?: FaqDraft }) =>
  rpc<Saved & { count: number; card_id: string | null; faq_id: string | null }>('hub_unanswered_resolve', { p_id: id, p });
export const faqRead = () => rpc<FaqRead[]>('hub_knowledge_faq');
export const expiring = () => rpc<{ today: string; card_days: number; offer_days: number; items: ExpiringItem[] }>('hub_expiring');
export interface ServicePrices {
  breakfast: { adult: number; child_tiers: { max_age: number; price: number }[] } | null;
  extra_bed_per_night: number | null;
  /** 24 Dec 2026: the celebration packages — the offer's price while it runs, the regular price the assistant gives after it */
  packages?: ServicePackage[];
  can_edit_packages?: boolean;
}
export interface ServicePackage {
  key: string; offer: string; name: string; offer_price: number | null; was_price: number | null; valid_to: string | null; running: boolean; price: number | null;
}
export const servicePrices = () => rpc<ServicePrices>('hub_service_prices');
/** record (or, with null, remove) the regular price of one package — the previous one comes back for «تراجع» */
export const packagePriceSet = (key: string, price: number | null) =>
  rpc<{ ok: boolean; before: number | null; price: number | null }>('service_package_price_set', { p_key: key, p_price: price });

/** late check-out and the lost key card: content/policies.json, as the site publishes them («تعديل من المحتوى») */
const P = policies as unknown as { late_checkout?: Record<string, number | boolean>; key_card_loss_sar?: number };
export const POLICY_FEES = {
  late_2pm: Number(P.late_checkout?.['until_14:00'] ?? NaN),
  late_4pm: Number(P.late_checkout?.['until_16:00'] ?? NaN),
  key_card: Number(P.key_card_loss_sar ?? NaN),
};

export const blankCard = (topic?: string | null, title = ''): CardFields => ({
  key: '', unit_keys: [], topic_keys: topic ? [topic] : [], title_ar: title.slice(0, CARD_MAX.title), title_en: '', text_ar: '', text_en: '', source: '', source_date: null, expires_on: null,
});
export const pickCard = (c: Card): CardFields => ({
  key: c.key, unit_keys: [...c.unit_keys], topic_keys: [...c.topic_keys], title_ar: c.title_ar, title_en: c.title_en, text_ar: c.text_ar, text_en: c.text_en,
  source: c.source, source_date: c.source_date, expires_on: c.expires_on,
});

export const STATE_LABEL: Record<CardState, string> = { draft: 'مسودة لم تُنشر', published: 'منشورة', expired: 'منتهية', archived: 'مؤرشفة' };
export const QUEUE_STATUS: { value: 'open' | 'answered' | 'dismissed'; label: string }[] = [
  { value: 'open', label: 'مفتوحة' },
  { value: 'answered', label: 'تمت الإجابة' },
  { value: 'dismissed', label: 'متجاهلة' },
];

/** a check problem of a card in Arabic (the shared copy texts, plus the card's own) */
export function cardProblemText(p: CardProblem): string {
  const part = p.part === 'title' ? 'العنوان: ' : p.part === 'text' ? 'النص: ' : '';
  switch (p.code) {
    case 'source_required': return 'اكتب المصدر: من أين جاءت المعلومة (مثل «أحمد، 30 أكتوبر 2026» أو «branches.json»).';
    case 'source_date_required': return 'اختر تاريخ المصدر.';
    case 'topic_required': return 'اختر موضوعًا واحدًا على الأقل.';
    case 'topic_unknown': return 'أحد المواضيع لم يعد موجودًا؛ اختر من القائمة.';
    case 'unit_unknown': return 'إحدى الوحدات غير موجودة.';
    case 'expiry_before_source': return 'تاريخ الانتهاء قبل تاريخ المصدر.';
    case 'phone_typed': return `${part}لا يُكتب في البطاقة إلا أرقام أرمادا ريزيدنس (الفرعان والمبيعات والمقهى)${p.lang ? ` (${p.lang === 'ar' ? 'العربية' : 'الإنجليزية'})` : ''}.`;
    default: return part + problemText(p as unknown as CopyProblem);
  }
}

/** the units a card is about, in words: «كل الوحدات» when untagged */
export function unitsText(keys: string[], units: KnowledgeUnit[]): string {
  if (!keys.length) return 'كل الوحدات';
  return keys.map((k) => units.find((u) => u.key === k)?.name_ar ?? k).join('، ');
}
export function topicLabel(key: string, topics: KnowledgeTopic[]): string {
  return topics.find((t) => t.key === key)?.label_ar ?? key;
}
/** days from today to an ISO date (Riyadh dates, both inclusive of the day itself) */
export function daysUntil(today: string, iso: string): number {
  return Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}
/** the Riyadh day of a timestamp (YYYY-MM-DD) */
export function riyadhDay(ts: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ts));
}

/** H9 fix 3 (Ahmed, 17 Nov 2026): «يحتاج قرارك» in one place — the staff replies that were not learned (a price, a
 *  contradiction), each with «اعتماد كمعلومة» (a card made from it) or «تجاهل»; the daily report's link opens it */
export interface Decision {
  id: string; kind: DecisionReason; note?: string | null; at: string; unit: string; branch: string; topic_key: string | null; unanswered_id: string;
  question: string | null; reply: string | null; staff: string; conflicts: { key: string; title_ar: string; text_ar: string }[];
}
export const decisions = async () => (await rpc<{ rows: Decision[] }>('hub_decisions_list')).rows;
export const decide = (id: string, decided: 'approved' | 'dismissed', card: string | null = null) =>
  rpc<{ ok: boolean; previous: { decided: string | null } }>('hub_decision_set', { p_job: id, p_decided: decided, p_card: card });
export const DECISION_KIND: Record<Decision['kind'], string> = { policy: 'تخالف السياسة المعتمدة', one_off: 'تخص حالة ضيف واحد', price: 'سعر في رد الفريق', contradiction: 'يتعارض مع معلومة مسجّلة' };
