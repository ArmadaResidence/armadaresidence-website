// Audit log (decision 9; phase 2a.1 item 3): who, when, old → new; bulk edits grouped by batch; «استرجاع هذا التغيير»
// per group (revert_batch: refused for booking status changes, for groups the caller may not edit, and when the
// current values moved on — conflict → nothing changes); groups already reverted show «مُسترجَع»; revert groups say
// which change they reversed. Date filter = the site's picker (past allowed); «تحميل المزيد» pages by id.
// 10 Nov 2026: the publish entries (media_publish_jobs, with their GitHub run links) reach the system admin only — the
// database's row-level security, the type filter follows; a test booking deleted with «حذف نهائي» shows its chip and
// «استرجاع الحجز» (admin_test_booking_restore) to the system admin.
import { useEffect, useMemo, useState } from 'react';
import * as api from '../lib/api';
import type { AuditActor, AuditRow, DeletedTestBooking } from '../lib/api';
import { useSession } from '../lib/session';
import { BRANCH_NAMES, longDate, riyadhDateTime, riyadhDateTimeLong, rowsWord, sar } from '../lib/format';
import DateField from '../components/DateField';
import { BranchSelect, CancelButton, Empty, ErrorBox, Field, Loading, Modal, Spinner, useToast } from '../components/ui';
import { SANITY_TAG } from '../lib/rates';

const ENTITY: Record<string, string> = { room_types: 'نوع غرفة', rate_overrides: 'استثناء سعر', inventory_days: 'مخزون', settings: 'إعدادات', staff: 'مستخدم', staff_permissions: 'صلاحيات', reservations: 'حجز', security_events: 'أمان الدخول', site_defaults: 'الإعدادات الافتراضية', media_items: 'صورة', media_publish_jobs: 'نشر على الموقع', dining_venues: 'مطعم أو مقهى', offers: 'عرض', offer_popups: 'نافذة منبثقة', articles: 'مقال', faq_items: 'سؤال شائع', partner_enquiries: 'طلب شراكة', partner_enquiries_export: 'تصدير طلبات الشركاء', site_visibility: 'ظهور على الموقع', content_fields: 'نص في الموقع', announcements: 'شريط الإعلان', eyab_campaigns: 'حملة إياب على واتساب', staff_wa_test: 'رقم التجربة على واتساب', wa_webhook: 'استقبال ردود واتساب', guest_profiles: 'ملف عميل', hub_units: 'وحدة في مركز الضيوف', hub_unit_members: 'فريق وحدة', hub_channels: 'قناة واتساب للمركز', hub_templates: 'قالب واتساب للمركز', booking_notification_recipients: 'مستلم ملخص الصباح', voice_rounds: 'جولة صوتك', voice_participation: 'المشاركة في جولة صوتك', voice_targets: 'قسم أو وظيفة في صوتك', voice_colleagues: 'قائمة الزملاء في صوتك', voice_settings: 'جهة التواصل في صوتك', voice_readers: 'قارئ تعليقات صوتك' };
// phase 2a.2 (26 Oct 2026): one line per security event (devices, backup codes) — never a code or a token
const REVOKE_REASON: Record<string, string> = { admin: 'بواسطة مدير النظام', self: 'بواسطة المستخدم', password_change: 'بعد تغيير كلمة المرور', deactivated: 'بعد إيقاف الحساب' };
function securityLine(r: AuditRow): string {
  const d = (r.new?.detail ?? {}) as Record<string, unknown>;
  switch (r.new?.event) {
    case 'device_remembered':
      return `تذكّر جهاز: ${String(d.label ?? '')}`;
    case 'devices_revoked':
      return `إلغاء الأجهزة المتذكَّرة (${Number(d.count ?? 0)}) ${REVOKE_REASON[String(d.reason)] ?? ''}`.trim();
    case 'backup_codes_generated':
      return `إنشاء رموز طوارئ (${Number(d.count ?? 10)})${Number(d.replaced ?? 0) ? ` — أُلغي ${Number(d.replaced)} من الرموز السابقة` : ''}`;
    case 'backup_code_used':
      return `دخول برمز طوارئ — المتبقي ${Number(d.left ?? 0)}`;
  }
  return String(r.new?.event ?? '');
}
const ACTOR: Record<string, string> = { website: 'الموقع', seed: 'الاستيراد الأول', migration: 'تحديث النظام', auth: 'نظام الدخول', system: 'النظام' };
const FIELD: Record<string, string> = { sanity_flag: 'تنبيه السعر', sanity_base: 'الأساسي عند الحفظ', sanity_multiplier: 'المضاعف عند الحفظ', is_default: 'الافتراضي', kind: 'النوع', saved_at: 'وقت الحفظ', base_rate: 'السعر الأساسي', bookable: 'متاحة على الموقع', active: 'فعّال', slug: 'المعرّف', date_from: 'من', date_to: 'إلى', weekdays: 'أيام الأسبوع', price: 'السعر', label: 'التسمية', label_en: 'التسمية بالإنجليزية', night: 'الليلة', rooms_to_sell: 'المتبقي', booked: 'المحجوز', stop_sell: 'مغلق', value: 'القيمة', full_name: 'الاسم', role: 'القالب', branch: 'الفرع', ref: 'رقم الحجز', status: 'الحالة', confirmation: 'التأكيد', fallback_reason: 'السبب', room_type_id: 'نوع الغرفة', check_in: 'الوصول', check_out: 'المغادرة', total: 'الإجمالي', payment_status: 'الدفع', cancel_reason: 'ملاحظة الإلغاء', cancel_reason_code: 'سبب الإلغاء', internal_notes: 'ملاحظات داخلية', level: 'المستوى', created_at: 'أُنشئ',
  // media «الصور» (1 Nov 2026)
  target: 'الصفحة', target_key: 'المفتاح', slot: 'الخانة', sort: 'الترتيب', alt_ar: 'النص البديل', alt_en: 'النص البديل بالإنجليزية', focal_x: 'التركيز أفقيًا', focal_y: 'التركيز رأسيًا',
  // «الغرف» — the room-type catalog (10 Nov 2026)
  name_ar: 'الاسم', name_en: 'الاسم بالإنجليزية', category: 'الفئة', size_m2: 'المساحة', bed_ar: 'السرير', bed_en: 'السرير بالإنجليزية',
  capacity: 'السعة', extra_beds_max: 'الأسرّة الإضافية', units: 'الوحدات الفعلية', features: 'المزايا', amenities: 'التجهيزات',
  description_ar: 'الوصف', description_en: 'الوصف بالإنجليزية', on_site: 'ظاهر على الموقع', show_home: 'في الصفحة الرئيسية', type_code: 'رمز مدير القنوات',
  file_name: 'الملف', bytes: 'الحجم', upload_state: 'الرفع', published_at: 'نُشرت', targets: 'الصفحات', dry_run: 'تجربة', dispatch: 'طلب البناء', run_url: 'سجل البناء', error: 'الخطأ' };
const LEVEL: Record<string, string> = { none: 'لا شيء', view: 'عرض', edit: 'تعديل', publish: 'نشر' };
const MEDIA_VALUE: Record<string, string> = { draft: 'مسودة', published: 'منشورة', archived: 'مؤرشفة', queued: 'في الانتظار', building: 'جارٍ البناء', failed: 'فشل', pending: 'يُرفع', ready: 'مكتمل', dispatched: 'طُلب', no_token: 'بلا مفتاح', home: 'الصفحة الرئيسية', branch: 'فرع', room: 'نوع غرفة', section: 'قسم' };
const ROLE: Record<string, string> = { admin: 'مدير النظام', management: 'الإدارة', sales: 'المبيعات', reception: 'الاستقبال' };
const SKIP = new Set(['created_at', 'room_type_id', 'sha256']);
/** a room type added or deleted (10 Nov 2026): the lines that name it, not its whole catalog */
const ROOM_TYPE_KEYS = ['name_ar', 'name_en', 'branch', 'slug', 'units', 'base_rate'];

function fmt(k: string, v: unknown): string {
  if (v === null || v === undefined) return '—';
  if (typeof v === 'boolean') return v ? (k === 'stop_sell' ? 'مغلق' : 'نعم') : (k === 'stop_sell' ? 'مفتوح' : 'لا');
  if (k === 'level') return LEVEL[String(v)] ?? String(v);
  if (k === 'role') return ROLE[String(v)] ?? String(v);
  if (k === 'branch') return BRANCH_NAMES[String(v)] ?? String(v);
  if (k === 'night' || k === 'date_from' || k === 'date_to' || k === 'check_in' || k === 'check_out') return longDate(String(v));
  if (k === 'base_rate' || k === 'price' || k === 'total' || k === 'sanity_base') return sar(v as number);
  if (k === 'sanity_flag') return SANITY_TAG[String(v)] ?? String(v);
  if (k === 'sanity_multiplier') return `${Number(v)}×`;
  if ((k === 'status' || k === 'upload_state' || k === 'dispatch' || k === 'target') && MEDIA_VALUE[String(v)]) return MEDIA_VALUE[String(v)];
  if (k === 'bytes') return `${(Number(v) / 1048576).toFixed(1)} ميغابايت`;
  if (k === 'focal_x' || k === 'focal_y') return `${Math.round(Number(v) * 100)}%`;
  if (k === 'published_at') return riyadhDateTime(String(v));
  if (typeof v === 'object') return JSON.stringify(v);
  // long texts (a room type's description) in one line
  const t = String(v);
  return t.length > 90 ? `${t.slice(0, 90).trim()}…` : t;
}
function diff(row: AuditRow): string[] {
  if (row.entity === 'security_events') return [securityLine(row)];
  const keys = new Set([...Object.keys(row.old ?? {}), ...Object.keys(row.new ?? {})]);
  const out: string[] = [];
  for (const k of keys) {
    if (SKIP.has(k)) continue;
    if (row.entity === 'room_types' && (row.action === 'insert' || row.action === 'delete') && !ROOM_TYPE_KEYS.includes(k)) continue;
    if (row.entity === 'room_types' && (k === 'id' || k === 'is_test')) continue;
    const a = row.old?.[k];
    const b = row.new?.[k];
    if (JSON.stringify(a) === JSON.stringify(b)) continue;
    out.push(`${FIELD[k] ?? k}: ${row.action === 'insert' ? fmt(k, b) : row.action === 'delete' ? fmt(k, a) : `${fmt(k, a)} ← ${fmt(k, b)}`}`);
  }
  return out;
}
const rowTitle = (x: AuditRow) => (x.entity === 'inventory_days' ? longDate(x.entity_id.split(':')[1]) : x.entity === 'staff_permissions' ? (x.entity_id.split(':')[1] ?? x.entity_id) : x.entity_id.slice(0, 8));

const PAGE = 300;

export default function Audit() {
  const { me } = useSession();
  const toast = useToast();
  const locked = me?.branch ?? null;
  const [rows, setRows] = useState<AuditRow[] | null>(null);
  const [more, setMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [reverted, setReverted] = useState<Set<string>>(new Set());
  const [restores, setRestores] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [entity, setEntity] = useState('');
  const [actor, setActor] = useState('');
  const [branch, setBranch] = useState(locked ?? '');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [confirm, setConfirm] = useState<{ key: string; rows: AuditRow[] } | null>(null);
  const [busy, setBusy] = useState(false);
  // «حذف نهائي» of a test booking (10 Nov 2026): its delete batch → the archive entry (the system admin only — RLS
  // answers nobody else), for the chip and «استرجاع الحجز»
  const [deletedTests, setDeletedTests] = useState<Map<string, DeletedTestBooking>>(new Map());
  const [restoreOf, setRestoreOf] = useState<DeletedTestBooking | null>(null);
  const loadDeletedTests = async (all: AuditRow[]) => {
    if (me?.role !== 'admin') return setDeletedTests(new Map());
    const ids = Array.from(new Set(all.filter((x) => x.entity === 'reservations' && x.action === 'delete' && x.batch_id).map((x) => x.batch_id as string)));
    setDeletedTests(new Map((await api.deletedTestBookings(ids)).map((d) => [d.batch_id, d])));
  };
  // who made each change (8 Nov 2026): name + sign-in email by actor_id; «—» when none was recorded
  const [actors, setActors] = useState<AuditActor[]>([]);
  useEffect(() => {
    api.auditActors().then(setActors).catch((e) => setError((e as Error).message));
  }, []);
  const actorById = useMemo(() => new Map(actors.map((a) => [a.user_id, a])), [actors]);
  const staffUsers = useMemo(() => actors.filter((a) => a.is_staff), [actors]);

  const filters = useMemo(() => ({ entity: entity || undefined, actor: actor || undefined, branch: branch || undefined, from: from || undefined, to: to || undefined }), [entity, actor, branch, from, to]);

  const load = async () => {
    try {
      setError(null);
      const r = await api.audit(filters, PAGE);
      setRows(r);
      setMore(r.length === PAGE);
      const ids = Array.from(new Set(r.map((x) => x.batch_id).filter((x): x is string => !!x)));
      setReverted(await api.revertedBatches(ids));
      setRestores(await api.defaultsBatches(ids));
      await loadDeletedTests(r);
    } catch (e) {
      setError((e as Error).message);
      setRows([]);
    }
  };
  useEffect(() => {
    load();
  }, [filters]); // eslint-disable-line react-hooks/exhaustive-deps

  async function loadMore() {
    if (!rows?.length) return;
    setLoadingMore(true);
    try {
      const r = await api.audit(filters, PAGE, rows[rows.length - 1].id);
      const all = [...rows, ...r];
      setRows(all);
      setMore(r.length === PAGE);
      const ids = Array.from(new Set(all.map((x) => x.batch_id).filter((x): x is string => !!x)));
      setReverted(await api.revertedBatches(ids));
      setRestores(await api.defaultsBatches(ids));
      await loadDeletedTests(all);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setLoadingMore(false);
    }
  }

  // group bulk edits (same batch_id) into one entry that expands per row
  const groups = useMemo(() => {
    const out: { key: string; rows: AuditRow[] }[] = [];
    const idx = new Map<string, number>();
    for (const r of rows ?? []) {
      const k = r.batch_id ?? `single-${r.id}`;
      if (idx.has(k)) out[idx.get(k)!].rows.push(r);
      else {
        idx.set(k, out.length);
        out.push({ key: k, rows: [r] });
      }
    }
    return out;
  }, [rows]);

  // the server's internal.audit_section: a room-type row is «الأسعار» only when the base rate is all that changed (10 Nov 2026)
  const roomSection = (r: AuditRow) => {
    if (r.action !== 'update') return 'rooms';
    const changed = Object.keys(r.new ?? {}).filter((k) => JSON.stringify(r.old?.[k]) !== JSON.stringify(r.new?.[k]));
    return changed.length > 0 && changed.every((k) => k === 'base_rate') ? 'rates' : 'rooms';
  };
  const sectionOf = (r: AuditRow) => (r.entity === 'room_types' ? roomSection(r) : r.entity === 'rate_overrides' ? 'rates' : r.entity === 'inventory_days' ? 'inventory' : r.entity === 'settings' ? (r.entity_id.startsWith('hub_') ? 'assistant' : 'settings') : r.entity === 'hub_units' || r.entity === 'hub_unit_members' || (r.entity === 'booking_notification_recipients' && ((r.new ?? r.old) as Record<string, unknown> | null)?.scope === 'hub_summary') ? 'assistant' : r.entity === 'staff' || r.entity === 'staff_permissions' || r.entity === 'site_defaults' ? 'users' : null);
  const canRevert = (g: { rows: AuditRow[] }) => {
    const r = g.rows[0];
    if (!r.batch_id || r.entity === 'reservations' || reverted.has(r.batch_id)) return false;
    return g.rows.every((x) => {
      const s = sectionOf(x);
      return !!s && api.canEdit(me, s) && (x.branch === null ? me?.branch === null : !me?.branch || me.branch === x.branch);
    });
  };

  async function doRevert() {
    if (!confirm) return;
    setBusy(true);
    try {
      const r = await api.revertBatch(confirm.key);
      setConfirm(null);
      toast(`استُرجع التغيير (${rowsWord(r.rows)})`);
      await load();
    } catch (e) {
      const err = e as Error & { details?: string };
      setConfirm(null);
      toast(err.message + (err.details ? ` — ${conflictText(err.details)}` : ''), 'error');
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function doRestoreTest() {
    if (!restoreOf) return;
    setBusy(true);
    try {
      const out = await api.restoreTestBooking(restoreOf.batch_id);
      setRestoreOf(null);
      toast(out.already ? `الحجز ${out.ref} مُسترجَع من قبل` : `استُرجع الحجز التجريبي ${out.ref} — يعود ملغيًا بنفس الرقم`);
      await load();
    } catch (e) {
      setRestoreOf(null);
      toast((e as Error).message, 'error');
      await load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <h1 className="text-2xl font-bold mb-4">سجل التدقيق</h1>
      <div className="card p-3 sm:p-4 mb-4 grid grid-cols-2 md:grid-cols-4 gap-3">
        <Field label="النوع" id="a-entity">
          <select id="a-entity" className="field" value={entity} onChange={(e) => setEntity(e.target.value)}>
            <option value="">الكل</option>
            {Object.entries(ENTITY).filter(([k]) => k !== 'media_publish_jobs' || me?.role === 'admin').map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        <BranchSelect id="a-branch" branches={Object.entries(BRANCH_NAMES).map(([slug, name_ar]) => ({ slug, name_ar }))} value={branch} onChange={setBranch} allLabel="الكل" />
        <Field label="المستخدم" id="a-actor">
          <select id="a-actor" className="field" value={actor} onChange={(e) => setActor(e.target.value)}>
            <option value="">الكل</option>
            {staffUsers.map((a) => (
              <option key={a.user_id} value={a.user_id}>{a.full_name ?? a.email ?? '—'}{a.email && a.full_name ? ` — ${a.email}` : ''}{a.active ? '' : ' (موقوف)'}</option>
            ))}
            <option value={api.NO_ACTOR}>بلا مستخدم مسجَّل (—)</option>
          </select>
        </Field>
        <div className="col-span-2 md:col-span-4 lg:col-span-2">
          <DateField mode="range" label="من" endLabel="إلى" start={from} end={to} onChange={(a, b) => { setFrom(a); setTo(b); }} min="past" id="a-dates" />
        </div>
      </div>
      <ErrorBox error={error} />
      {rows === null ? (
        <Loading />
      ) : groups.length === 0 ? (
        <Empty text="لا سجلات." />
      ) : (
        <>
          <ul className="grid gap-2" data-list="audit">
            {groups.map((g) => {
              const r = g.rows[0];
              const isRevert = !!r.reverts_batch;
              const wasReverted = !!r.batch_id && reverted.has(r.batch_id);
              return (
                <li key={g.key} className="card p-3 text-sm" data-batch={r.batch_id ?? undefined} data-reverted={wasReverted || undefined}>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-ink-muted">
                    <span className="num-ar">{riyadhDateTimeLong(r.at)}</span>
                    <ActorName row={r} actor={r.actor_id ? actorById.get(r.actor_id) : undefined} />
                    <span>{ENTITY[r.entity] ?? r.entity}</span>
                    {r.branch && <span>{BRANCH_NAMES[r.branch]}</span>}
                    <span>{r.entity === 'voice_participation' ? 'عرض' : r.action === 'insert' ? 'إضافة' : r.action === 'delete' ? 'حذف' : 'تعديل'}</span>
                    {g.rows.length > 1 && <span className="chip chip-request">تعديل جماعي · <span className="num-ar">{rowsWord(g.rows.length)}</span></span>}
                    {isRevert && <span className="chip chip-request">استرجاع لتغيير سابق</span>}
                    {!!r.batch_id && restores.has(r.batch_id) && <span className="chip chip-flag" data-restore-batch>استعادة الإعدادات الافتراضية</span>}
                    {Array.from(new Set(g.rows.map((x) => String(x.new?.sanity_flag ?? '')).filter((f) => f in SANITY_TAG))).map((f) => (
                      <span key={f} className="chip chip-request" data-sanity={f}>{SANITY_TAG[f]}</span>
                    ))}
                    {!!r.batch_id && deletedTests.has(r.batch_id) && <span className="chip chip-flag" data-deleted-test={deletedTests.get(r.batch_id)!.ref}>حذف نهائي لحجز تجريبي · <span className="num" dir="ltr">{deletedTests.get(r.batch_id)!.ref}</span></span>}
                    {wasReverted && <span className="chip chip-cancelled" style={{ textDecoration: 'none' }}>مُسترجَع</span>}
                    {!!r.batch_id && deletedTests.has(r.batch_id) && !deletedTests.get(r.batch_id)!.restored_at && !wasReverted && (
                      <button type="button" className="btn btn-ghost btn-sm ms-auto" onClick={() => setRestoreOf(deletedTests.get(r.batch_id!)!)} data-action="restore-test">استرجاع الحجز</button>
                    )}
                    {canRevert(g) && (
                      <button type="button" className="btn btn-ghost btn-sm ms-auto" onClick={() => setConfirm(g)} data-action="revert">استرجاع هذا التغيير</button>
                    )}
                  </div>
                  {g.rows.length === 1 ? (
                    <ul className="mt-1 grid gap-0.5 num-ar">{diff(r).map((d, i) => <li key={i}>{d}</li>)}</ul>
                  ) : (
                    <details className="mt-1">
                      <summary className="cursor-pointer text-bronze-text">{diff(r).slice(0, 2).join(' · ')} … (اعرض الكل)</summary>
                      <ul className="mt-1 grid gap-0.5 text-ink-muted num-ar">
                        {g.rows.map((x) => <li key={x.id}>{rowTitle(x)}: {diff(x).join(' · ')}</li>)}
                      </ul>
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
          {more && (
            <div className="text-center mt-4">
              <button type="button" className="btn btn-ghost" onClick={loadMore} disabled={loadingMore}>{loadingMore && <Spinner />} تحميل المزيد</button>
            </div>
          )}
        </>
      )}

      <Modal open={!!restoreOf} onClose={() => setRestoreOf(null)} title="استرجاع الحجز التجريبي" busy={busy}>
        {restoreOf && (
          <>
            <p className="text-sm mb-3">يعود الحجز <span className="num font-semibold" dir="ltr">{restoreOf.ref}</span> ملغيًا بنفس الرقم، ومعه لياليه وسجل حالته ورسائل واتساب الخاصة به كما كانت. لا يُرسَل شيء للضيف، ولا يتغير التوفر. الاسترجاع نفسه يُسجَّل.</p>
            <p className="text-sm text-ink-muted mb-3 num-ar">{BRANCH_NAMES[restoreOf.branch]} · {longDate(restoreOf.check_in)} · {restoreOf.total !== null ? sar(restoreOf.total) : '—'} · حذفه {restoreOf.deleted_by_label} في {riyadhDateTimeLong(restoreOf.deleted_at)}</p>
            <div className="flex gap-2 justify-end">
              <CancelButton disabled={busy} />
              <button type="button" className="btn btn-primary" onClick={doRestoreTest} disabled={busy} data-action="restore-test-go">{busy && <Spinner />} استرجاع</button>
            </div>
          </>
        )}
      </Modal>
      <Modal open={!!confirm} onClose={() => setConfirm(null)} title="استرجاع هذا التغيير" busy={busy}>
        {confirm && (
          <>
            <p className="text-sm text-ink-muted mb-3">تُستعاد القيم القديمة فقط إذا كانت القيم الحالية لم تتغير منذ هذا التعديل؛ وإلا يظهر تعارض ولا يتغير شيء. الاسترجاع نفسه يُسجَّل.</p>
            <ul className="text-sm grid gap-0.5 max-h-60 overflow-auto num-ar">
              {confirm.rows.map((x) => <li key={x.id}>{rowTitle(x)}: {diff(x).join(' · ')}</li>)}
            </ul>
            <div className="flex gap-2 justify-end mt-5">
              <CancelButton disabled={busy} />
              <button type="button" className="btn btn-primary" onClick={doRevert} disabled={busy} data-action="revert-go">{busy && <Spinner />} استرجاع</button>
            </div>
          </>
        )}
      </Modal>
    </div>
  );
}

/** who made the change (8 Nov 2026): the staff name and sign-in email; «—» when no actor was recorded (migrations,
 *  system jobs, the website, the seed, SQL outside the dashboard) — then the recorded source in muted text */
function ActorName({ row, actor }: { row: AuditRow; actor: AuditActor | undefined }) {
  if (!row.actor_id) {
    const source = ACTOR[row.actor_label] ?? row.actor_label;
    return (
      <span data-actor="none" className="inline-flex flex-wrap items-baseline gap-x-1.5">
        <span className="text-ink font-bold">—</span>
        {source && <span>({source})</span>}
      </span>
    );
  }
  const name = actor?.full_name ?? row.actor_label ?? '—';
  return (
    <span data-actor={row.actor_id} className="inline-flex flex-wrap items-baseline gap-x-1.5">
      <span className="text-ink font-bold">{name}</span>
      {actor?.email && <span dir="ltr" className="break-all">{actor.email}</span>}
    </span>
  );
}

/** Conflict detail from revert_batch → «المخزون 2027-02-02: المتوقع 3، الحالي 2» */
function conflictText(details: string): string {
  try {
    const list = JSON.parse(details) as { entity: string; id: string; expected?: Record<string, unknown>; current?: Record<string, unknown>; reason?: string }[];
    return list.slice(0, 3).map((c) => {
      const name = `${ENTITY[c.entity] ?? c.entity} ${c.entity === 'inventory_days' ? longDate(c.id.split(':')[1]) : ''}`.trim();
      if (c.reason === 'booked') return `${name}: الليلة فيها حجوزات`;
      const keys = Object.keys({ ...(c.expected ?? {}), ...(c.current ?? {}) }).filter((k) => JSON.stringify(c.expected?.[k]) !== JSON.stringify(c.current?.[k]));
      return `${name}: ${keys.map((k) => `${FIELD[k] ?? k} المتوقع ${fmt(k, c.expected?.[k])}، الحالي ${fmt(k, c.current?.[k])}`).join('، ')}`;
    }).join(' · ');
  } catch {
    return '';
  }
}
