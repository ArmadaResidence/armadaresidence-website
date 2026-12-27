// Bookings list (DASHBOARD-SPEC §3.5 + decision 6; phase 2a.1): filters (stay and request date through the site's
// picker, past allowed), realtime, details drawer with price breakdown, status history and internal notes; confirm
// (room type pick + per-night checks) and cancel (reason); WhatsApp template; CSV export (Excel-safe). Dates read
// «الأحد 2 نوفمبر 2026»; guests with Arabic agreement. Confirm and cancel send emails and are never undoable (said in
// the drawer). Branch scope locks the branch filter; bookings = view makes everything read-only.
// Task 5 (28 Oct 2026): the drawer lists each WhatsApp message sent to the guest («أُرسلت» / «تعذّر الإرسال» + the
// reason in Arabic) with «إعادة الإرسال» on a failed one (bookings: edit; the RPC checks the branch scope again), and
// «طباعة» prints one A4 sheet of the stored booking with the two signature blocks (PrintSheet, print-only CSS).
// 6 Dec 2026 (Ahmed — DECISIONS.md 2026-12-06): «إلغاء الحجز» only with «إلغاء الحجوزات» (bookings_cancel: edit — the
// server checks it); without it the same dialog sends «طلب إلغاء» (the booking stays as it is). A pending request shows on
// the booking and in «طلبات الإلغاء» (?cancel_requests=1) with «موافقة» / «رفض» for the holders; the requester sees the
// outcome there and on the booking. A chat booking's extra bed shows as «بانتظار الاستقبال».
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, useSearchParams } from 'react-router-dom';
import { createPoll } from '../lib/poll';
import { supabase } from '../lib/supabase';
import * as api from '../lib/api';
import type { Reservation, RoomType, StatusHistory, CalendarCell, WhatsAppMessage } from '../lib/api';
import { useSession } from '../lib/session';
import { childrenAgesNote, childrenText, eventLines, eventText, mealLines, mealPlanName, BOOKING_SOURCE_LABELS, BRANCH_FULL, BRANCH_NAMES, NOTIFY_FAILED, bookingSourceLabel, REASON_LABELS, STATUS_LABELS, WA_STATUS_LABELS, WA_TEMPLATE_LABELS, CHILD_AGE_MAX, adultsWord, childAgeLabel, childrenWord, needsAgesNow, dateRange, longDate, nightsWord, riyadhDateTimeLong, roomsLeft, roomsWord, sar, toCsv, riyadhToday, waError, west } from '../lib/format';
import { BranchSelect, CancelButton, Confirm, Drawer, Empty, ErrorBox, Field, Loading, Modal, Spinner, useToast } from '../components/ui';
import DateField from '../components/DateField';
import { BookingGuestBadges } from './Guests';
import { CANCEL_REASONS, cancelReasonStaff, guestPhrase, guestReasonOf, isCancelReasonCode } from '../lib/cancel-reasons';
import { GOOGLE_FREE_LABEL, isGoogleFreeLink, visitAiAssistant, visitSourceKey } from '../lib/format';
import { sourceLabel } from '../lib/metrics';

/** a multi-room booking in the chat (16 Dec 2026): how many rooms, which one this is — reception must see it everywhere */
const groupSize = (r: Pick<Reservation, 'group_size'>) => (r.group_size && r.group_size > 1 ? r.group_size : 0);
const groupRoomsText = (n: number) => `${roomsWord(n)} من النوع نفسه`;
const groupThisRoom = (r: Pick<Reservation, 'group_no' | 'group_size'>) => `الغرفة ${r.group_no ?? 1} من ${r.group_size ?? 1}`;

type Status = '' | 'request' | 'confirmed' | 'cancelled';

export default function Bookings() {
  const { me } = useSession();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const locked = me?.branch ?? null;
  const editable = api.canEdit(me, 'bookings');
  const canCancel = editable && api.canEdit(me, 'bookings_cancel');
  // «طلبات الإلغاء» (6 Dec 2026): ?cancel_requests=1 shows the requests above the list
  const [reqView, setReqView] = useState(params.get('cancel_requests') === '1');
  const [pendingCount, setPendingCount] = useState(0);
  // 6 Dec 2026: the paid bookings the guest cancelled in the chat, waiting for a refund (the holders' alert)
  const [refundCount, setRefundCount] = useState(0);
  const loadPending = useCallback(() => {
    api.cancelRequestsPending().then((x) => setPendingCount(Number(x) || 0)).catch(() => setPendingCount(0));
    api.refundsPending().then((x) => setRefundCount(Number(x) || 0)).catch(() => setRefundCount(0));
  }, []);
  useEffect(() => { loadPending(); }, [loadPending]);
  // 13 Dec 2026: a plan or meal added from «الوجبات والخطط» named by its own row where a booking carries only its code
  const [, setNamesReady] = useState(false);
  useEffect(() => {
    if (api.canView(me, 'settings')) void api.primeMealNames().then(() => setNamesReady(true));
  }, [me]);
  const [branch, setBranch] = useState(locked ?? params.get('branch') ?? '');
  const [status, setStatus] = useState<Status>((params.get('status') as Status) ?? '');
  const [coord, setCoord] = useState(params.get('coord') === '1');
  const [kind, setKind] = useState<'' | 'instant' | 'staff' | 'request'>((params.get('kind') as '' | 'instant' | 'staff' | 'request') ?? '');
  // ?arrive= / ?depart= (the overview cards «الوصول اليوم» / «المغادرة اليوم», 4 Nov 2026): a removable chip
  const ISO = /^\d{4}-\d{2}-\d{2}$/;
  const [arriveOn, setArriveOn] = useState(ISO.test(params.get('arrive') ?? '') ? params.get('arrive')! : '');
  const [departOn, setDepartOn] = useState(ISO.test(params.get('depart') ?? '') ? params.get('depart')! : '');
  // «مصدر الحجز» (11 Nov 2026): ?src=<key>
  const [bookingSource, setBookingSource] = useState(BOOKING_SOURCE_LABELS[params.get('src') ?? ''] ? params.get('src')! : '');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [stayFrom, setStayFrom] = useState('');
  const [stayTo, setStayTo] = useState('');
  const [createdFrom, setCreatedFrom] = useState('');
  const [createdTo, setCreatedTo] = useState('');
  const [rows, setRows] = useState<Reservation[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [roomTypes, setRoomTypes] = useState<RoomType[]>([]);
  const [open, setOpen] = useState<Reservation | null>(null);
  const [branches, setBranches] = useState<api.Branch[]>([]);
  // ?ref=AR-… (the quick search, 3 Nov 2026): find that booking and open its details
  const refParam = params.get('ref');
  const [wanted, setWanted] = useState<string | null>(null);
  useEffect(() => {
    if (!refParam) return;
    setWanted(refParam);
    setSearch(refParam);
  }, [refParam]);
  useEffect(() => {
    if (!wanted || !rows) return;
    const r = rows.find((x) => x.ref === wanted);
    if (r) {
      setOpen(r);
      setWanted(null);
    }
  }, [rows, wanted]);

  useEffect(() => {
    api.branches().then(setBranches).catch(() => {});
    api.roomTypes().then(setRoomTypes).catch(() => {});
  }, []);

  // search is debounced: one query per pause, not per keystroke
  const timer = useRef(0);
  useEffect(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setQuery(search), 300);
    return () => window.clearTimeout(timer.current);
  }, [search]);

  const load = useCallback(async () => {
    try {
      setError(null);
      const list = await api.reservations({ branch: branch || undefined, status: status || undefined, needsCoordination: coord, confirmation: kind || undefined, search: query, arriveOn: arriveOn || undefined, departOn: departOn || undefined, bookingSource: bookingSource || undefined, stayFrom: stayFrom || undefined, stayTo: stayTo || undefined, createdFrom: createdFrom || undefined, createdTo: createdTo || undefined });
      setRows(list);
      return list;
    } catch (e) {
      setError((e as Error).message);
      setRows([]);
      return null;
    }
  }, [branch, status, coord, kind, query, arriveOn, departOn, bookingSource, stayFrom, stayTo, createdFrom, createdTo]);

  useEffect(() => {
    load();
    const p = new URLSearchParams();
    if (branch && !locked) p.set('branch', branch);
    if (status) p.set('status', status);
    if (coord) p.set('coord', '1');
    if (kind) p.set('kind', kind);
    if (arriveOn) p.set('arrive', arriveOn);
    if (departOn) p.set('depart', departOn);
    if (bookingSource) p.set('src', bookingSource);
    if (reqView) p.set('cancel_requests', '1');
    setParams(p, { replace: true });
  }, [load, branch, status, coord, kind, arriveOn, departOn, bookingSource, locked, setParams, reqView]);

  // realtime: a new or changed booking refreshes the list (RLS filters what each user receives), through lib/poll.ts
  const liveLoad = useRef(load);
  liveLoad.current = load;
  useEffect(() => {
    const poll = createPoll(async () => (await liveLoad.current()) !== null);
    const ch = supabase
      .channel('reservations-list')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'reservations' }, poll.kick)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'booking_cancel_requests' }, () => loadPending())
      .subscribe();
    return () => {
      poll.stop();
      void supabase.removeChannel(ch);
    };
  }, [loadPending]);

  const rtName = useCallback((id: string | null) => (id ? roomTypes.find((r) => r.id === id)?.name_ar ?? '—' : 'أي غرفة متاحة'), [roomTypes]);

  // the guided tour's «التأكيد» step opens the first request in the list
  const firstRequest = useMemo(() => rows?.find((r) => r.status === 'request')?.id ?? null, [rows]);
  const firstTest = useMemo(() => (me?.role === 'admin' ? rows?.find((r) => r.status === 'cancelled' && r.cancel_reason_code === 'test_booking')?.id ?? null : null), [rows, me]);
  const counts = useMemo(() => {
    const c = { request: 0, confirmed: 0, cancelled: 0, coord: 0 };
    for (const r of rows ?? []) {
      c[r.status]++;
      if (r.needs_coordination && r.status !== 'cancelled') c.coord++;
    }
    return c;
  }, [rows]);

  function exportCsv() {
    if (!rows?.length) return;
    const cols = [
      { key: 'ref', label: 'رقم الحجز' }, { key: 'status_ar', label: 'الحالة' }, { key: 'branch_ar', label: 'الفرع' }, { key: 'room', label: 'نوع الغرفة' }, { key: 'group_rooms', label: 'عدد الغرف في الحجز' }, { key: 'group_ref_ar', label: 'رقم الحجز عند الضيف' },
      { key: 'check_in', label: 'الوصول' }, { key: 'check_out', label: 'المغادرة' }, { key: 'nights', label: 'الليالي' }, { key: 'adults', label: 'البالغون' },
      { key: 'children', label: 'الأطفال' }, { key: 'extra_beds', label: 'أسرّة إضافية' }, { key: 'breakfast_ar', label: 'خطة الوجبات' }, { key: 'meals_total', label: 'إجمالي الوجبات' }, { key: 'event_ar', label: 'المناسبة' }, { key: 'meal_event_total', label: 'إجمالي المناسبة' }, { key: 'guest_name', label: 'الاسم' },
      { key: 'phone', label: 'الجوال' }, { key: 'email', label: 'البريد' }, { key: 'total', label: 'الإجمالي' }, { key: 'needs_coordination', label: 'يحتاج تنسيق' },
      { key: 'fallback_ar', label: 'سبب الطلب' }, { key: 'booking_source_ar', label: 'مصدر الحجز' }, { key: 'visit_source_ar', label: 'مصدر الزيارة' }, { key: 'created', label: 'وقت الطلب' }, { key: 'notes', label: 'ملاحظات الضيف' }, { key: 'internal_notes', label: 'ملاحظات داخلية' },
    ];
    const data = rows.map((r) => ({
      ...r,
      status_ar: STATUS_LABELS[r.status],
      branch_ar: BRANCH_NAMES[r.branch] ?? r.branch,
      room: (r.room_name_ar ?? rtName(r.room_type_id)),
      group_rooms: groupSize(r) > 0 ? `${groupThisRoom(r)}` : '',
      group_ref_ar: groupSize(r) > 0 ? r.group_ref ?? '' : '',
      breakfast_ar: mealPlanName(r),
      children: childrenText(r.children),
      meals_total: r.meals_total ?? '',
      event_ar: eventText(r),
      meal_event_total: r.meal_event_total ?? '',
      needs_coordination: r.needs_coordination ? 'نعم' : '',
      fallback_ar: r.fallback_reason ? REASON_LABELS[r.fallback_reason] ?? r.fallback_reason : '',
      booking_source_ar: bookingSourceLabel(r.booking_source),
      // the first-touch source (15 Dec 2026): internal.visit_source's key, named as «النظرة العامة» / «التقارير» name it
      visit_source_ar: sourceLabel(visitSourceKey(r.visit, r.source)),
      created: riyadhDateTimeLong(r.created_at),
    }));
    const blob = new Blob([toCsv(data, cols)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `bookings-${riyadhToday()}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <div>
      <div className="flex flex-wrap items-end gap-3 mb-4">
        <h1 className="text-2xl font-bold me-auto">الحجوزات</h1>
        <button type="button" className={`btn btn-sm ${reqView ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={reqView} onClick={() => setReqView((v) => !v)} data-action="cancel-requests" data-tour="cancel-requests">
          طلبات الإلغاء{pendingCount > 0 && <span className="chip chip-flag ms-1 num-ar" data-cancel-pending>{pendingCount}</span>}
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={exportCsv} disabled={!rows?.length}>تصدير Excel (CSV)</button>
      </div>
      <div className="card p-3 sm:p-4 mb-4 grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3" data-tour="booking-filters">
        <BranchSelect id="f-branch" branches={branches} value={branch} onChange={setBranch} allLabel="الفرعان" />
        <Field label="الحالة" id="f-status">
          <select id="f-status" className="field" value={status} onChange={(e) => setStatus(e.target.value as Status)}>
            <option value="">الكل</option>
            <option value="request">طلب</option>
            <option value="confirmed">مؤكد</option>
            <option value="cancelled">ملغي</option>
          </select>
        </Field>
        <Field label="النوع" id="f-kind">
          <select id="f-kind" className="field" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            <option value="">الكل</option>
            <option value="instant">تأكيد فوري</option>
            <option value="staff">أكّده الفريق</option>
            <option value="request">طلبات</option>
          </select>
        </Field>
        <Field label="مصدر الحجز" id="f-source">
          <select id="f-source" className="field" value={bookingSource} onChange={(e) => setBookingSource(e.target.value)} data-filter="booking-source">
            <option value="">الكل</option>
            {Object.entries(BOOKING_SOURCE_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </Field>
        <Field label="بحث" id="f-q" hint="رقم الحجز، الاسم أو الجوال">
          <input id="f-q" className="field" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="AR-… / اسم / 05…" />
        </Field>
        <div className="col-span-2">
          <DateField mode="range" label="الإقامة من" endLabel="الإقامة إلى" start={stayFrom} end={stayTo} onChange={(a, b) => { setStayFrom(a); setStayTo(b); }} min="past" id="f-stay" />
        </div>
        <div className="col-span-2">
          <DateField mode="range" label="تاريخ الطلب من" endLabel="تاريخ الطلب إلى" start={createdFrom} end={createdTo} onChange={(a, b) => { setCreatedFrom(a); setCreatedTo(b); }} min="past" id="f-created" />
        </div>
        <label className="flex items-center gap-2 text-sm font-semibold col-span-2 md:col-span-1 self-end min-h-11">
          <input type="checkbox" checked={coord} onChange={(e) => setCoord(e.target.checked)} className="size-4 accent-bronze-deep" /> يحتاج تنسيق فقط
        </label>
      </div>
      <div className="flex flex-wrap gap-2 mb-3 text-xs">
        <span className="chip chip-request">طلبات: <b className="num-ar">{counts.request}</b></span>
        <span className="chip chip-confirmed">مؤكد: <b className="num-ar">{counts.confirmed}</b></span>
        <span className="chip chip-cancelled">ملغي: <b className="num-ar">{counts.cancelled}</b></span>
        {counts.coord > 0 && <span className="chip chip-flag">يحتاج تنسيق: <b className="num-ar">{counts.coord}</b></span>}
        {arriveOn && <button type="button" className="chip chip-request" onClick={() => setArriveOn('')} aria-label={`إزالة عامل التصفية: الوصول ${longDate(arriveOn)}`} data-filter-chip="arrive">الوصول: <span className="num-ar">{longDate(arriveOn)}</span> ×</button>}
        {departOn && <button type="button" className="chip chip-request" onClick={() => setDepartOn('')} aria-label={`إزالة عامل التصفية: المغادرة ${longDate(departOn)}`} data-filter-chip="depart">المغادرة: <span className="num-ar">{longDate(departOn)}</span> ×</button>}
      </div>
      {refundCount > 0 && canCancel && (
        <p className="card p-3 mb-4 border-bronze text-sm num-ar" role="status" data-refund-alert>حجوزات ألغاها الضيوف وعليها دفعة مسجّلة، بانتظار الاسترداد: <b>{refundCount}</b>. افتح الحجز، وتواصل مع الضيف حسب سياسة الإلغاء، ثم اضغط «تم الاسترداد».</p>
      )}
      {reqView && <CancelRequests canDecide={canCancel} onOpen={(ref) => { setSearch(ref); setWanted(ref); }} onChanged={(msg, k) => { toast(msg, k); load(); loadPending(); }} />}
      <ErrorBox error={error} />
      {rows === null ? (
        <Loading />
      ) : rows.length === 0 ? (
        <Empty text="لا حجوزات تطابق الفلتر." />
      ) : (
        <ul className="grid gap-2" data-list="bookings">
          {rows.map((r, i) => (
            <li key={r.id} className="reveal" style={{ animationDelay: `${Math.min(i, 10) * 60}ms` }}>
              <button type="button" onClick={() => setOpen(r)} className="card w-full text-start p-3 sm:p-4 hover:border-bronze transition-colors grid grid-cols-[auto_1fr_auto] gap-3 items-center" data-ref={r.ref} data-status={r.status} data-tour={[i === 0 ? 'booking-row' : '', r.id === firstRequest ? 'booking-request-row' : '', r.id === firstTest ? 'booking-test-row' : ''].join(' ').trim() || undefined}>
                <span className={`chip chip-${r.status}`}>{STATUS_LABELS[r.status]}</span>
                <span className="min-w-0">
                  <span className="block font-bold truncate">
                    {r.guest_name} <span className="num text-ink-muted font-semibold text-xs">{r.ref}</span>
                    {r.is_test && <span className="chip chip-test ms-2">تجربة</span>}
                  </span>
                  <span className="block text-sm text-ink-muted truncate num-ar">
                    {BRANCH_NAMES[r.branch]} · {(r.room_name_ar ?? rtName(r.room_type_id))} · {dateRange(r.check_in, r.check_out)} · {nightsWord(r.nights)}
                  </span>
                  <span className="flex flex-wrap gap-1 mt-1">
                    {groupSize(r) > 0 && <span className="chip chip-flag num-ar" data-row-rooms={r.group_size ?? undefined}>{roomsWord(groupSize(r))} في الحجز · {groupThisRoom(r)}</span>}
                    {r.needs_coordination && r.status !== 'cancelled' && <span className="chip chip-flag">يحتاج تنسيق</span>}
                    {r.confirmation === 'instant' && <span className="chip chip-request">تأكيد فوري</span>}
                    {r.status === 'request' && r.fallback_reason && <span className="chip chip-request">{REASON_LABELS[r.fallback_reason] ?? r.fallback_reason}</span>}
                    {r.extra_beds > 0 && <span className="chip chip-request num-ar">أسرّة إضافية: {r.extra_beds}</span>}
                    {r.status !== 'cancelled' && (r.pending_items ?? []).some((x) => x.kind === 'extra_bed') && <span className="chip chip-flag" data-row-pending>سرير إضافي بانتظار الاستقبال</span>}
                    {r.status === 'cancelled' && r.cancel_late && <span className="chip chip-cancelled" data-row-late>إلغاء متأخر</span>}
                    {r.refund_pending_at && <span className="chip chip-flag" data-row-refund>استرداد مطلوب</span>}
                    {r.booking_source && r.booking_source !== 'website' && <span className="chip chip-request" data-row-source={r.booking_source}>{bookingSourceLabel(r.booking_source)}</span>}
                  </span>
                </span>
                <span className="text-end">
                  <span className="block font-bold num-ar">{r.total !== null ? sar(r.total) : '—'}</span>
                  <span className="block text-xs text-ink-muted num-ar">{riyadhDateTimeLong(r.created_at)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {/* keyed by the booking: every open starts from the saved values (decision B — reopening shows the saved values) */}
      <Details key={open?.id ?? 'none'} r={open} roomTypes={roomTypes} editable={editable} canCancel={canCancel} onClose={() => setOpen(null)} onChanged={(msg, kind) => { toast(msg, kind); load(); loadPending(); setOpen(null); }}
        onRefresh={async (msg) => {
          // the details stay open on the same booking, read again (its ages, the new price, no more «تسجيل أعمار الأطفال»)
          toast(msg);
          const id = open?.id;
          const list = await load();
          const again = list?.find((x) => x.id === id);
          if (again) setOpen(again);
        }} />
    </div>
  );
}

function Details({ r, roomTypes, editable, canCancel, onClose, onChanged, onRefresh }: { r: Reservation | null; roomTypes: RoomType[]; editable: boolean; canCancel: boolean; onClose: () => void; onChanged: (msg: string, kind?: 'ok' | 'error') => void; onRefresh: (msg: string) => void }) {
  const toast = useToast();
  const [history, setHistory] = useState<StatusHistory[]>([]);
  const [notes, setNotes] = useState(r?.internal_notes ?? '');
  const savedNotes = useRef(r?.internal_notes ?? '');
  const [notesVersion, setNotesVersion] = useState(r?.internal_notes ?? '');
  const [notesBusy, setNotesBusy] = useState(false);
  const [notesError, setNotesError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [refundOpen, setRefundOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  // «تسجيل أعمار الأطفال» (27 Nov 2026): a request with children + breakfast stored without the ages (reason needs_ages)
  const [agesOpen, setAgesOpen] = useState(false);
  const [ages, setAges] = useState<string[]>([]);
  // «حذف نهائي» (10 Nov 2026): the system admin only, a booking cancelled as «حجز تجريبي»; the ref typed back enables it
  const { me } = useSession();
  const [delOpen, setDelOpen] = useState(false);
  const [delRef, setDelRef] = useState('');
  // 9 Nov 2026: a picked reason (required — its phrase reaches the guest) + an optional internal note (never sent)
  const [reason, setReason] = useState('');
  const [cancelNote, setCancelNote] = useState('');
  const [pickRt, setPickRt] = useState<string>(r?.room_type_id ?? '');
  const [nightIssues, setNightIssues] = useState<{ reason: string; nights: CalendarCell[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [wa, setWa] = useState<WhatsAppMessage[] | null>(null);
  const [waBusy, setWaBusy] = useState<string | null>(null);
  const [waFail, setWaFail] = useState<string | null>(null);
  // the other rooms of a multi-room booking (16 Dec 2026)
  const [groupRows, setGroupRows] = useState<Pick<Reservation, 'id' | 'ref' | 'status' | 'group_no'>[] | null>(null);
  useEffect(() => {
    setGroupRows(null);
    if (r?.group_id && groupSize(r) > 0) api.groupRooms(r.group_id).then(setGroupRows).catch(() => setGroupRows([]));
  }, [r]);
  const loadWa = useCallback(() => {
    if (r) api.whatsappMessages(r.id).then(setWa).catch(() => setWa([]));
  }, [r]);
  // «طلب إلغاء» (6 Dec 2026): this booking's requests (the latest first)
  const [reqs, setReqs] = useState<api.CancelRequest[] | null>(null);
  const [decide, setDecide] = useState<{ req: api.CancelRequest; approve: boolean } | null>(null);
  const loadReqs = useCallback(() => {
    if (r) api.cancelRequestsOf(r.id).then(setReqs).catch(() => setReqs([]));
  }, [r]);
  useEffect(() => { loadReqs(); }, [loadReqs]);
  const pendingReq = (reqs ?? []).find((q) => q.status === 'pending') ?? null;
  const lastReq = (reqs ?? [])[0] ?? null;

  useEffect(() => {
    if (!r) return;
    loadWa();
    setNotes(r.internal_notes ?? '');
    savedNotes.current = r.internal_notes ?? '';
    setNotesVersion(r.internal_notes ?? '');
    setPickRt(r.room_type_id ?? '');
    setNightIssues(null);
    setError(null);
    api.reservationHistory(r.id).then(setHistory).catch(() => setHistory([]));
  }, [r, loadWa]);

  if (!r) return null;
  const rts = roomTypes.filter((t) => t.branch === r.branch && t.bookable);
  const rtName = (id: string | null) => (id ? roomTypes.find((t) => t.id === id)?.name_ar ?? '—' : 'أي غرفة متاحة');
  const pricing = r.pricing as { nights?: { night: string; price: number; label?: string }[]; breakfast_adult?: number } | null;

  async function doConfirm() {
    setBusy(true);
    setError(null);
    try {
      const out = await api.confirmReservation(r!.id, pickRt || null);
      if (!out.ok) {
        if (out.reason === 'needs_ages') setError('أعمار الأطفال ناقصة. سجّلها من «تسجيل أعمار الأطفال» ثم أكّد الحجز.');
        else if (out.reason === 'meal_event_seats') setError(`لا تكفي المقاعد المتبقية في «${out.event ?? 'المناسبة'}» لضيوف هذا الحجز. يمكن لمن يملك صلاحية «الوجبات والخطط» زيادة المقاعد، أو تواصل مع الضيف.`);
        else setNightIssues({ reason: out.reason ?? '', nights: out.nights ?? [] });
        if (out.room_ref) setError(`تعذّر تأكيد الغرفة ${out.room_ref}، فلم تُؤكَّد أي غرفة من الحجز.`);
        return;
      }
      setConfirmOpen(false);
      // the booking is confirmed either way; a notification that did not go out is never silent
      if (out.notify_failed) onChanged(NOTIFY_FAILED.confirm, 'error');
      else onChanged(`تم تأكيد الحجز ${out.ref}${out.low?.length ? ' — وأُرسل تنبيه المخزون' : ''}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function doSaveAges() {
    if (ages.length !== (r!.children ?? 0) || ages.some((a) => a === '')) return setError('اختر عمر كل طفل.');
    setBusy(true);
    setError(null);
    try {
      const out = await api.setChildrenAges(r!.id, ages.map(Number));
      setAgesOpen(false);
      onRefresh(`سُجّلت أعمار الأطفال للحجز ${out.ref}${out.total !== null ? ` — الإجمالي ${sar(out.total)}` : ''}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function doRefund() {
    setBusy(true);
    setError(null);
    try {
      const out = await api.refundDone(r!.id);
      setRefundOpen(false);
      onChanged(out.already ? `سبق تسجيل الاسترداد للحجز ${r!.ref}.` : `سُجّل الاسترداد للحجز ${r!.ref}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function doCancel() {
    if (!isCancelReasonCode(reason)) return setError('اختر سبب الإلغاء.');
    setBusy(true);
    setError(null);
    try {
      // without «إلغاء الحجوزات»: a request — the booking stays as it is until a holder approves
      if (!canCancel) {
        const q = await api.cancelRequest(r!.id, reason, cancelNote.trim());
        setCancelOpen(false);
        loadReqs();
        if (q.already_cancelled) return onChanged(`الحجز ${r!.ref} ملغي بالفعل.`);
        if (q.pending) return onChanged(`يوجد طلب إلغاء بانتظار الموافقة لهذا الحجز.`);
        return onChanged(`أُرسل طلب إلغاء الحجز ${r!.ref} — يبقى الحجز كما هو حتى الموافقة${q.emailed ? '' : ' (تعذّر إرسال البريد، والطلب ظاهر في «طلبات الإلغاء»)'}`);
      }
      const out = await api.cancelReservation(r!.id, reason, cancelNote.trim());
      setCancelOpen(false);
      if (out.notify_failed) return onChanged(NOTIFY_FAILED.cancel, 'error');
      onChanged(`أُلغي الحجز ${r!.ref}${r!.status === 'confirmed' ? ' وأُعيدت الغرف إلى المخزون' : ''}${out.guest_notified === false ? ' — لم يُرسَل شيء للضيف' : ''}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const canDelete = me?.role === 'admin' && r?.status === 'cancelled' && r?.cancel_reason_code === 'test_booking';
  const refTyped = west(delRef).trim().toUpperCase() === r?.ref;
  async function doDelete() {
    if (!refTyped) return;
    setBusy(true);
    setError(null);
    try {
      const out = await api.deleteTestBooking(r!.id, west(delRef).trim().toUpperCase());
      setDelOpen(false);
      onChanged(`حُذف الحجز التجريبي ${out.ref} نهائيًا — يمكن استرجاعه من «السجل»`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  // 28 Oct 2026 (decision B): the notes save with their own button, never on blur — a blur-save fought the unsaved
  // guard (the confirm itself moved the focus and saved what the user meant to discard)
  async function saveNotes() {
    if (notes === savedNotes.current) return;
    setNotesBusy(true);
    setNotesError(null);
    try {
      await api.saveInternalNotes(r!.id, notes);
      savedNotes.current = notes;
      setNotesVersion(notes);
      toast('حُفظت الملاحظات');
    } catch (e) {
      setNotesError((e as Error).message);
    } finally {
      setNotesBusy(false);
    }
  }
  async function resendWa(template: string) {
    setWaBusy(template);
    setWaFail(null);
    try {
      const out = await api.resendWhatsApp(r!.id, template);
      if (!out.ok) setWaFail(out.reason === 'already_sent' ? 'أُرسلت هذه الرسالة من قبل.' : out.reason === 'status' ? 'تغيّرت حالة الحجز؛ هذه الرسالة لم تعد مناسبة.' : 'لا توجد محاولة فاشلة لإعادتها.');
      else if (out.whatsapp?.accepted) toast(out.whatsapp.status === 'test' ? 'بُنيت الرسالة (حجز تجريبي، لم تُرسل)' : 'أُرسلت رسالة واتساب للضيف');
      else setWaFail(`تعذّر الإرسال مرة أخرى: ${waError(out.whatsapp?.error_code)}`);
    } catch (e) {
      setWaFail((e as Error).message);
    } finally {
      setWaBusy(null);
      loadWa();
    }
  }
  // the latest attempt per template, in the order the guest receives them
  const waLatest = (['booking_request_received', 'booking_confirmed', 'arrival_reminder', 'stay_review', 'booking_cancelled'] as const)
    .map((t) => ({ t, list: (wa ?? []).filter((m) => m.template === t) }))
    .filter((x) => x.list.length)
    .map((x) => ({ ...x.list[x.list.length - 1], attempts: x.list.length }));
  // each template only while the booking is in its status (public.staff_whatsapp_resend checks the same)
  const WA_STATUS_OF = { booking_request_received: 'request', booking_confirmed: 'confirmed', booking_cancelled: 'cancelled' } as const;
  const waResendable = (m: WhatsAppMessage) => editable && m.status === 'failed' && m.template in WA_STATUS_OF && r.status === WA_STATUS_OF[m.template as keyof typeof WA_STATUS_OF];
  const waTemplate = () => {
    const lines = [
      `السلام عليكم ${r.guest_name}،`,
      r.status === 'confirmed' ? `تم تأكيد حجزك رقم ${r.ref} في ${BRANCH_NAMES[r.branch]}.` : `بخصوص طلب الحجز رقم ${r.ref} في ${BRANCH_NAMES[r.branch]}:`,
      `نوع الغرفة: ${(r.room_name_ar ?? rtName(r.room_type_id))}`,
      `الوصول: ${longDate(r.check_in)} — المغادرة: ${longDate(r.check_out)} (${nightsWord(r.nights)})`,
      r.offer && Number(r.discount_total) > 0 ? `العرض: ${r.offer.title_ar} (خصم ${sar(r.discount_total)})` : '',
      r.total !== null ? `الإجمالي شامل الضريبة: ${sar(r.total)} — الدفع عند الوصول.` : '',
      'أرمادا ريزيدنس',
    ].filter(Boolean);
    return `https://wa.me/${r.phone.replace(/\D/g, '')}?text=${encodeURIComponent(lines.join('\n'))}`;
  };

  return (
    <Drawer open={!!r} onClose={onClose} draftKey={`booking:${r.ref}`} title={<span>{r.guest_name} <span className="num text-sm text-ink-muted">{r.ref}</span></span>} busy={busy || notesBusy}>
      <div className="flex flex-wrap gap-2 mb-4" data-dirty-version={notesVersion}>
        <span className={`chip chip-${r.status}`}>{STATUS_LABELS[r.status]}</span>
        {r.confirmation === 'instant' && <span className="chip chip-request">تأكيد فوري من الموقع</span>}
        {r.needs_coordination && <span className="chip chip-flag">يحتاج تنسيق</span>}
        {r.is_test && <span className="chip chip-test">تجربة</span>}
        {r.status === 'request' && r.fallback_reason && <span className="chip chip-request">{REASON_LABELS[r.fallback_reason] ?? r.fallback_reason}</span>}
        {groupSize(r) > 0 && <span className="chip chip-flag num-ar" data-detail-rooms={r.group_size ?? undefined}>{roomsWord(groupSize(r))} في الحجز</span>}
      </div>
      {/* the guest (3 Nov 2026): «عضو إياب», «ضيف عائد (N)», the consent — recorded in person by reception */}
      <div className="mb-4"><BookingGuestBadges reservation={r.id} editable={editable} /></div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm mb-5 num-ar">
        <dt className="text-ink-muted">الفرع</dt><dd className="font-semibold">{BRANCH_NAMES[r.branch]}</dd>
        <dt className="text-ink-muted">نوع الغرفة</dt><dd className="font-semibold">{(r.room_name_ar ?? rtName(r.room_type_id))}</dd>
        {groupSize(r) > 0 && (<>
          <dt className="text-ink-muted">عدد الغرف في الحجز</dt>
          <dd className="font-semibold" data-detail-group>
            {groupRoomsText(groupSize(r))} · {groupThisRoom(r)}
            <span className="block font-normal">رقم الحجز عند الضيف: <span className="num whitespace-nowrap" dir="ltr">{r.group_ref}</span></span>
            {groupRows && groupRows.length > 1 && (
              <span className="block text-xs text-ink-muted font-normal mt-0.5" data-detail-group-rooms>
                الغرف: {groupRows.map((g, i) => (<span key={g.id}>{i > 0 && ' · '}{g.id === r.id ? <span className="num whitespace-nowrap" dir="ltr">{g.ref}</span> : <Link className="link-bronze num whitespace-nowrap" dir="ltr" to={`?ref=${encodeURIComponent(g.ref)}`}>{g.ref}</Link>} ({STATUS_LABELS[g.status]})</span>))}
              </span>
            )}
            <span className="block text-xs text-ink-muted font-normal">تُؤكَّد الغرف كلها وتُلغى معًا.</span>
          </dd>
        </>)}
        <dt className="text-ink-muted">الوصول</dt><dd className="font-semibold">{longDate(r.check_in)}</dd>
        <dt className="text-ink-muted">المغادرة</dt><dd className="font-semibold">{longDate(r.check_out)} · {nightsWord(r.nights)}</dd>
        <dt className="text-ink-muted">الضيوف</dt><dd className="font-semibold">{adultsWord(r.adults)}{r.children ? ` · ${childrenWord(r.children)}${childrenAgesNote(r)}` : r.children === null ? ` · الأطفال: ${childrenText(r.children)}` : ''}{r.capacity_at_request ? <span className="text-ink-muted"> · سعة الغرفة {r.capacity_at_request}</span> : null}</dd>
        <dt className="text-ink-muted">أسرّة إضافية</dt><dd className="font-semibold">{r.extra_beds}{r.extra_bed_fee_per_night ? ` (${sar(r.extra_bed_fee_per_night)} لليلة)` : ''}</dd>
        <dt className="text-ink-muted">خطة الوجبات</dt><dd className="font-semibold" data-meal-plan>{mealPlanName(r)}</dd>
        {r.meal_event && (<><dt className="text-ink-muted">المناسبة</dt><dd className="font-semibold" data-meal-event>{eventText(r)}</dd></>)}
        {r.offer && (<><dt className="text-ink-muted">العرض</dt><dd className="font-semibold" data-offer>{r.offer.title_ar}{r.discount_total ? ` · خصم ${sar(r.discount_total)}` : ''}</dd></>)}
        {r.promo_code && (<><dt className="text-ink-muted">كود العرض</dt><dd className="font-semibold latin" dir="ltr">{r.promo_code}</dd></>)}
        <dt className="text-ink-muted">الجوال</dt><dd className="font-semibold num"><a className="underline" href={`tel:${r.phone}`}>{r.phone}</a></dd>
        <dt className="text-ink-muted">البريد</dt><dd className="font-semibold latin">{r.email ? <a className="underline" href={`mailto:${r.email}`}>{r.email}</a> : '—'}</dd>
        {r.notes && (<><dt className="text-ink-muted">ملاحظات الضيف</dt><dd className="whitespace-pre-wrap">{r.notes}</dd></>)}
        <dt className="text-ink-muted">مصدر الحجز</dt><dd className="font-semibold" data-booking-source={r.booking_source ?? 'website'}>{bookingSourceLabel(r.booking_source)}</dd>
        <dt className="text-ink-muted">المصدر</dt><dd>{r.source === 'website' ? 'الموقع' : 'اللوحة'} · {r.locale === 'en' ? 'النسخة الإنجليزية' : 'النسخة العربية'} · {riyadhDateTimeLong(r.created_at)}</dd>
        {r.status === 'cancelled' && r.cancel_reason_code && (
          <>
            <dt className="text-ink-muted">سبب الإلغاء</dt><dd className="font-semibold" data-cancel-reason={r.cancel_reason_code}>{cancelReasonStaff(r.cancel_reason_code)}{r.cancelled_via && <span className="text-ink-muted font-normal" data-cancelled-via={r.cancelled_via}> · {CANCELLED_VIA[r.cancelled_via]}</span>}</dd>
            <dt className="text-ink-muted">ما وصل للضيف</dt>
            <dd data-cancel-guest>{guestReasonOf(r.cancel_reason_code).notify ? <><bdi>«{guestPhrase(r.cancel_reason_code, r.locale)}»</bdi> <span className="text-ink-muted">· بالبريد{r.email ? '' : ' (لا يوجد بريد)'} وواتساب</span></> : <span className="text-ink-muted">لم يُرسَل شيء للضيف (حجز تجريبي)</span>}</dd>
            {r.cancel_reason && (<><dt className="text-ink-muted">ملاحظة الإلغاء</dt><dd className="whitespace-pre-wrap" data-cancel-note>{r.cancel_reason} <span className="text-ink-muted">· داخلية</span></dd></>)}
            {r.cancel_late && (<><dt className="text-ink-muted">موعد الإلغاء</dt><dd className="font-semibold" data-cancel-late>إلغاء متأخر — بعد موعد الإلغاء المجاني <span className="text-ink-muted font-normal">· لم يُذكر للضيف أي رسوم</span></dd></>)}
          </>
        )}
        {!r.cancel_reason_code && r.cancel_reason && (<><dt className="text-ink-muted">سبب الإلغاء</dt><dd>{r.cancel_reason}</dd></>)}
        {r.visit && (<><dt className="text-ink-muted">مصدر الزيارة</dt><dd data-booking-visit><VisitLine v={r.visit} /></dd></>)}
        {r.ad_referral && (<><dt className="text-ink-muted">مصدر الإعلان</dt><dd data-booking-ad><AdLine a={r.ad_referral} /></dd></>)}
      </dl>

      {(r.pending_items ?? []).length > 0 && r.status !== 'cancelled' && (
        <div className="card p-3 mb-5 border-bronze" data-pending-items>
          <h3 className="font-bold text-sm mb-1">بانتظار الاستقبال</h3>
          <ul className="text-sm grid gap-1 num-ar">
            {(r.pending_items ?? []).map((x, i) => (
              <li key={i}>سرير إضافي × {x.count}{x.fee_per_night ? ` · ${sar(x.fee_per_night)} لليلة` : ''} — طلبه الضيف من المحادثة، وهو خارج الإجمالي. أكّد توفره مع الضيف.</li>
            ))}
          </ul>
        </div>
      )}
      {r.refund_pending_at && (
        <div className="card p-3 mb-5 border-bronze" data-refund-card>
          <h3 className="font-bold text-sm mb-1">استرداد مطلوب</h3>
          <p className="text-sm">ألغى الضيف هذا الحجز وعليه دفعة مسجّلة. تواصل مع الضيف لاسترداد المبلغ حسب سياسة الإلغاء، ثم اضغط «تم الاسترداد».</p>
          {canCancel && <button type="button" className="btn btn-primary btn-sm mt-2" onClick={() => setRefundOpen(true)} disabled={busy} data-action="refund-done">تم الاسترداد</button>}
        </div>
      )}
      <Confirm open={refundOpen} onClose={() => setRefundOpen(false)} title="تم الاسترداد" confirmLabel="تأكيد الاسترداد" onConfirm={doRefund} busy={busy}
        body={`سجّل أن المبلغ أُعيد للضيف على الحجز ${r.ref}. يُغلق التنبيه وتصبح حالة الدفع «مُسترد».`}>
        <ErrorBox error={error} />
      </Confirm>
      {lastReq && (
        <div className={`card p-3 mb-5 ${lastReq.status === 'pending' ? 'border-bronze' : ''}`} data-cancel-request={lastReq.status}>
          <h3 className="font-bold text-sm mb-1">{lastReq.status === 'pending' ? 'طلب إلغاء بانتظار الموافقة' : lastReq.status === 'approved' ? 'طلب الإلغاء: تمت الموافقة' : lastReq.status === 'rejected' ? 'طلب الإلغاء: رُفض' : 'طلب الإلغاء: أُغلق'}</h3>
          <p className="text-sm num-ar">{cancelRequestWho(lastReq)} · {riyadhDateTimeLong(lastReq.created_at)} · السبب: {cancelReasonStaff(lastReq.reason_code)}</p>
          {lastReq.note && <p className="text-sm whitespace-pre-wrap mt-1">{lastReq.note} <span className="text-ink-muted">· داخلية</span></p>}
          {lastReq.why && <p className="text-xs text-ink-muted mt-1">{CANCEL_WHY[lastReq.why]}</p>}
          {lastReq.status === 'rejected' && <p className="text-sm mt-1" data-reject-reason>رفضه {lastReq.decided_label ?? '—'}: {lastReq.reject_reason}</p>}
          {lastReq.status === 'approved' && <p className="text-sm mt-1">وافق عليه {lastReq.decided_label ?? '—'}{lastReq.decided_at ? ` · ${riyadhDateTimeLong(lastReq.decided_at)}` : ''}</p>}
          {lastReq.status === 'pending' && canCancel && (
            <div className="flex gap-2 mt-2">
              <button type="button" className="btn btn-danger btn-sm" onClick={() => setDecide({ req: lastReq, approve: true })} data-action="cancel-approve">موافقة</button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDecide({ req: lastReq, approve: false })} data-action="cancel-reject">رفض</button>
            </div>
          )}
        </div>
      )}
      {decide && <CancelDecision req={decide.req} approve={decide.approve} onClose={() => setDecide(null)} onDone={(msg, k) => { setDecide(null); loadReqs(); onChanged(msg, k); }} />}

      {r.total !== null && (
        <div className="card p-3 mb-5 bg-soft">
          <h3 className="font-bold text-sm mb-2">تفاصيل السعر</h3>
          <table className="w-full text-sm num-ar">
            <tbody>
              <tr><td>الغرفة · {nightsWord(r.nights)}</td><td className="text-end font-semibold">{sar(r.room_total)}</td></tr>
              {pricing?.nights && new Set(pricing.nights.map((n) => Number(n.price))).size > 1 && pricing.nights.map((n) => (
                <tr key={n.night} className="text-ink-muted"><td className="ps-3">{longDate(n.night)}{n.label ? ` — ${n.label}` : ''}</td><td className="text-end">{sar(n.price)}</td></tr>
              ))}
              {mealLines(r).map((m) => <tr key={m.label} data-meal-line><td>{m.label}</td><td className="text-end font-semibold">{sar(m.total)}</td></tr>)}
              {eventLines(r).map((m) => <tr key={`ev-${m.label}`} data-event-line><td>{m.label}</td><td className="text-end font-semibold">{m.total !== null && m.total < 0 ? `− ${sar(-m.total)}` : sar(m.total)}</td></tr>)}
              {r.extra_beds > 0 && <tr><td>الأسرّة الإضافية · {r.extra_beds}</td><td className="text-end font-semibold">{sar(r.extra_beds_total)}</td></tr>}
              {r.offer && Number(r.discount_total) > 0 && (
                <>
                  <tr className="border-t border-line"><td className="pt-1">الإجمالي قبل العرض</td><td className="pt-1 text-end font-semibold">{sar(r.base_total)}</td></tr>
                  <tr data-offer-discount><td>خصم العرض · {r.offer.title_ar}</td><td className="text-end font-semibold">{sar(r.discount_total)}</td></tr>
                </>
              )}
              <tr className="border-t border-line"><td className="pt-1 font-bold">الإجمالي شامل الضريبة</td><td className="pt-1 text-end font-bold">{sar(r.total)}</td></tr>
            </tbody>
          </table>
          <p className="text-xs text-ink-muted mt-2">الدفع عند الوصول إلى الفندق.</p>
        </div>
      )}

      <div className="flex flex-wrap gap-2 mb-1">
        {editable && needsAgesNow(r) && <button type="button" className="btn btn-primary" onClick={() => { setAges(Array.from({ length: r.children ?? 0 }, () => '')); setError(null); setAgesOpen(true); }} data-action="set-ages">تسجيل أعمار الأطفال</button>}
        {editable && r.status === 'request' && <button type="button" className={`btn ${needsAgesNow(r) ? 'btn-ghost' : 'btn-primary'}`} onClick={() => { setPickRt(r.room_type_id ?? ''); setNightIssues(null); setError(null); setConfirmOpen(true); }} data-action="confirm" data-tour="booking-confirm">{groupSize(r) > 0 ? `تأكيد الغرف كلها (${groupSize(r)})` : 'تأكيد الحجز'}</button>}
        {editable && r.status !== 'cancelled' && !(pendingReq && !canCancel) && <button type="button" className={`btn ${canCancel ? 'btn-danger' : 'btn-ghost'}`} onClick={() => { setReason(''); setCancelNote(''); setError(null); setCancelOpen(true); }} data-action={canCancel ? 'cancel' : 'cancel-request'} data-tour="booking-cancel">{canCancel ? (groupSize(r) > 0 ? `إلغاء الغرف كلها (${groupSize(r)})` : 'إلغاء الحجز') : 'طلب إلغاء'}</button>}
        <a className="btn btn-ghost" href={waTemplate()} target="_blank" rel="noopener">واتساب الضيف</a>
        <button type="button" className="btn btn-ghost" onClick={() => window.print()} data-action="print">طباعة</button>
        {canDelete && <button type="button" className="btn btn-danger" onClick={() => { setDelRef(''); setError(null); setDelOpen(true); }} data-action="delete-test" data-tour="booking-delete-test">حذف نهائي</button>}
      </div>
      {canDelete && <p className="text-xs text-ink-muted mb-5" data-delete-test-hint>حجز تجريبي ملغي: «حذف نهائي» يزيله من كل القوائم والتقارير، ويُحفظ في «السجل» لاسترجاعه.</p>}
      {editable && r.status !== 'cancelled' && <p className="text-xs text-ink-muted mb-5">التأكيد والإلغاء يُرسَلان للضيف بالبريد وواتساب، وللاستقبال بالبريد، لذلك لا يمكن التراجع عنهما.{!canCancel && ' إلغاء الحجز يحتاج موافقة من يملك صلاحية «إلغاء الحجوزات»: أرسل «طلب إلغاء».'}</p>}
      {!editable && <p className="text-xs text-ink-muted mb-5">صلاحيتك هنا للعرض فقط.</p>}

      <section className="card p-3 mb-5" data-wa-section>
        <h3 className="font-bold text-sm mb-2">رسائل واتساب للضيف</h3>
        {wa === null ? (
          <p className="text-sm text-ink-muted">جارٍ التحميل…</p>
        ) : waLatest.length === 0 ? (
          <p className="text-sm text-ink-muted">لم تُرسل رسائل واتساب تلقائية لهذا الحجز.</p>
        ) : (
          <ul className="grid gap-2 text-sm num-ar">
            {waLatest.map((m) => (
              <li key={m.template} className="grid gap-1" data-wa={m.template} data-wa-status={m.status}>
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{WA_TEMPLATE_LABELS[m.template]}</span>
                  <span className={`chip ${m.status === 'failed' || m.status === 'skipped' ? 'chip-cancelled' : m.status === 'test' ? 'chip-test' : m.status === 'pending' || m.status === 'queued' ? 'chip-request' : 'chip-confirmed'}`}>{WA_STATUS_LABELS[m.status] ?? m.status}</span>
                  <span className="text-xs text-ink-muted">{riyadhDateTimeLong(m.created_at)}{m.attempts > 1 ? ` · المحاولة ${m.attempts}` : ''}</span>
                </span>
                {(m.status === 'failed' || m.status === 'skipped') && <span className="text-ink-muted" data-wa-reason>{waError(m.error_code)}</span>}
                {m.template === 'booking_cancelled' && <WaCancelLine m={m} all={(wa ?? []).filter((x) => x.template === 'booking_cancelled')} locale={r.locale} />}
                {waResendable(m) && (
                  <span>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => resendWa(m.template)} disabled={waBusy !== null} data-action="wa-resend">{waBusy === m.template && <Spinner />} إعادة الإرسال</button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        <ErrorBox error={waFail} />
      </section>

      <Field label="ملاحظات داخلية" id="internal-notes" hint="لا يراها الضيف.">
        <textarea id="internal-notes" className="field min-h-24" value={notes} onChange={(e) => setNotes(e.target.value)} disabled={!editable} />
      </Field>
      {editable && (
        <div className="flex items-center gap-2 mt-2">
          <button type="button" className="btn btn-ghost btn-sm" onClick={saveNotes} disabled={notesBusy || notes === savedNotes.current} data-action="save-notes">{notesBusy && <Spinner />} حفظ الملاحظات</button>
        </div>
      )}
      <ErrorBox error={notesError} />

      <h3 className="font-bold text-sm mt-5 mb-2">سجل الحالة</h3>
      <ol className="text-sm grid gap-1 num-ar">
        {history.map((h) => (
          <li key={h.id} className="flex flex-wrap gap-x-2 text-ink-muted">
            <span>{riyadhDateTimeLong(h.at)}</span>
            <span className="text-ink font-semibold">{h.from_status ? `${STATUS_LABELS[h.from_status]} ← ` : ''}{STATUS_LABELS[h.to_status]}</span>
            <span>· {h.actor_label === 'website' ? 'الموقع' : h.actor_label}</span>
            {h.note && <span>· {REASON_LABELS[h.note] ?? cancelReasonStaff(h.note) ?? h.note}</span>}
          </li>
        ))}
      </ol>

      <Modal open={confirmOpen} onClose={() => { setConfirmOpen(false); setNightIssues(null); setError(null); }} title="تأكيد الحجز" busy={busy}>
        <p className="text-sm text-ink-muted mb-3">يُخصم من مخزون كل ليلة، ويُرسَل التأكيد للضيف بالبريد (إن وُجد) وواتساب، مع إشعار للاستقبال. لا يمكن التراجع بعد الإرسال.</p>
        {groupSize(r) > 0 && <p className="text-sm font-semibold mb-3 num-ar" data-confirm-group>يؤكَّد {groupRoomsText(groupSize(r))} معًا بالنوع نفسه، أو لا يُؤكَّد شيء إن تعذّرت غرفة منها.</p>}
        <Field label="نوع الغرفة" id="confirm-rt">
          <select id="confirm-rt" className="field" value={pickRt} onChange={(e) => { setPickRt(e.target.value); setNightIssues(null); }}>
            <option value="">— اختر —</option>
            {rts.map((t) => <option key={t.id} value={t.id}>{t.name_ar}</option>)}
          </select>
        </Field>
        {nightIssues && (
          <div className="mt-3 rounded border border-error/40 bg-error/10 p-3 text-sm">
            <p className="font-bold text-error mb-1">{REASON_LABELS[nightIssues.reason] ?? nightIssues.reason} — تحقق من الليالي:</p>
            <ul className="grid gap-0.5 num-ar">
              {nightIssues.nights.map((n) => (
                <li key={n.night} className="flex justify-between"><span>{longDate(n.night)}</span><span>{n.price === null ? 'بلا سعر' : sar(n.price)} · {!n.has_row || n.stop_sell ? 'مغلقة' : roomsLeft(n.rooms_to_sell)}</span></li>
              ))}
            </ul>
            <p className="mt-2 text-ink-muted">افتح تقويم الأسعار / المخزون، صحّح الليالي، ثم أعد التأكيد.</p>
          </div>
        )}
        <ErrorBox error={error} />
        <div className="flex gap-2 justify-end mt-5">
          <CancelButton label="رجوع" disabled={busy} />
          <button type="button" className="btn btn-primary" onClick={doConfirm} disabled={busy || !pickRt} data-action="confirm-go">{busy && <Spinner />} تأكيد</button>
        </div>
      </Modal>

      <Modal open={agesOpen} onClose={() => { setAgesOpen(false); setError(null); }} title="تسجيل أعمار الأطفال" draftKey={`ages:${r.ref}`} busy={busy}>
        <p className="text-sm text-ink-muted mb-3">سعر وجبات الأطفال يختلف حسب العمر. اسأل الضيف عن عمر كل طفل، ثم احفظ لحساب الوجبات وإجمالي الحجز. لا يُرسَل شيء للضيف.</p>
        <div className="grid gap-3 grid-cols-2" data-ages-dialog>
          {ages.map((v, i) => (
            <Field key={i} label={`عمر الطفل ${i + 1}`} id={`age-${i}`}>
              <select id={`age-${i}`} className="field" value={v} onChange={(e) => { const next = [...ages]; next[i] = e.target.value; setAges(next); setError(null); }}>
                <option value="">— اختر العمر —</option>
                {Array.from({ length: CHILD_AGE_MAX + 1 }, (_, a) => <option key={a} value={String(a)}>{childAgeLabel(a)}</option>)}
              </select>
            </Field>
          ))}
        </div>
        <ErrorBox error={error} />
        <div className="flex gap-2 justify-end mt-5">
          <CancelButton disabled={busy} />
          <button type="button" className="btn btn-primary" onClick={doSaveAges} disabled={busy || ages.some((a) => a === '')} data-action="set-ages-go">{busy && <Spinner />} حفظ</button>
        </div>
      </Modal>
      <Confirm open={cancelOpen} onClose={() => { setCancelOpen(false); setError(null); }} title={canCancel ? (groupSize(r) > 0 ? `إلغاء الغرف كلها (${groupSize(r)})` : 'إلغاء الحجز') : 'طلب إلغاء الحجز'} confirmLabel={canCancel ? (groupSize(r) > 0 ? `إلغاء الغرف كلها (${groupSize(r)})` : 'إلغاء الحجز') : 'إرسال طلب الإلغاء'} danger={canCancel} onConfirm={doCancel} busy={busy}
        body={!canCancel ? 'يبقى الحجز كما هو، ولا يُرسَل شيء للضيف، حتى يوافق من يملك صلاحية «إلغاء الحجوزات». يصلهم الطلب بالبريد وفي «طلبات الإلغاء».'
          : r.status === 'confirmed' ? 'سيُعاد المخزون لكل ليلة، ويُرسَل الإلغاء للضيف بالبريد (إن وُجد) وواتساب. لا يمكن التراجع بعد الإرسال.' : 'سيُغلق الطلب، ويُرسَل الإلغاء للضيف بالبريد (إن وُجد) وواتساب. لا يمكن التراجع بعد الإرسال.'}>
        <Field label="سبب الإلغاء (إلزامي)" id="cancel-reason">
          <select id="cancel-reason" className="field" value={reason} onChange={(e) => { setReason(e.target.value); setError(null); }} aria-describedby="cancel-guest-line">
            <option value="">— اختر السبب —</option>
            {CANCEL_REASONS.map((x) => <option key={x.code} value={x.code}>{x.staff}</option>)}
          </select>
        </Field>
        <p id="cancel-guest-line" className="text-sm mt-1 mb-3" data-cancel-preview aria-live="polite">
          {!reason ? <span className="text-ink-muted">يرى الضيف السبب في رسالة الإلغاء.</span>
            : guestReasonOf(reason).notify ? <>{canCancel ? 'يصل للضيف' : 'بعد الموافقة يصل للضيف'}: <b>«سبب الإلغاء: {guestPhrase(reason, r.locale)}»</b></>
            : <span className="font-semibold">لن يُرسَل شيء للضيف — لا بريد ولا واتساب.</span>}
        </p>
        <Field label="ملاحظة (اختيارية)" id="cancel-note" hint="داخلية — لا تُرسَل للضيف.">
          <textarea id="cancel-note" className="field min-h-16" maxLength={500} value={cancelNote} onChange={(e) => setCancelNote(e.target.value)} />
        </Field>
        <ErrorBox error={error} />
      </Confirm>
      <Modal open={delOpen} onClose={() => { setDelOpen(false); setError(null); }} title="حذف نهائي للحجز التجريبي" draftKey={`delete-test:${r.ref}`} busy={busy}>
        <p className="text-sm mb-3">يُحذف هذا الحجز من كل القوائم والتقارير، ومعه سجل حالته ورسائل واتساب الخاصة به، وملف الضيف إن كان هذا الحجز هو من أنشأه. التوفر لا يتغير: الحجز ملغي ولا يشغل غرفة. تُحفظ نسخة كاملة، ويمكن استرجاعه من «السجل».</p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm mb-4 num-ar card p-3 bg-soft" data-delete-summary>
          <dt className="text-ink-muted">رقم الحجز</dt><dd className="font-semibold num" dir="ltr">{r.ref}</dd>
          <dt className="text-ink-muted">الفرع</dt><dd className="font-semibold">{BRANCH_NAMES[r.branch]}</dd>
          <dt className="text-ink-muted">التواريخ</dt><dd className="font-semibold">{dateRange(r.check_in, r.check_out)} · {nightsWord(r.nights)}</dd>
          <dt className="text-ink-muted">المبلغ</dt><dd className="font-semibold">{r.total !== null ? sar(r.total) : '—'}</dd>
        </dl>
        <Field label="اكتب رقم الحجز للتأكيد" id="delete-ref" hint={`كما يظهر أعلاه: ${r.ref}`}>
          <input id="delete-ref" className="field num" dir="ltr" autoComplete="off" spellCheck={false} value={delRef} onChange={(e) => { setDelRef(e.target.value); setError(null); }} />
        </Field>
        <ErrorBox error={error} />
        <div className="flex gap-2 justify-end mt-5">
          <CancelButton disabled={busy} />
          <button type="button" className="btn btn-danger" onClick={doDelete} disabled={busy || !refTyped} data-action="delete-test-go">{busy && <Spinner />} حذف نهائي</button>
        </div>
      </Modal>
      {createPortal(<PrintSheet r={r} room={(r.room_name_ar ?? rtName(r.room_type_id))} />, document.body)}
    </Drawer>
  );
}

// ── «طلبات الإلغاء» (6 Dec 2026) ──
const CANCEL_WHY: Record<string, string> = {
  past_deadline: 'طلبه الضيف على واتساب بعد موعد الإلغاء المجاني.',
  not_confirmed: 'طلبه الضيف على واتساب لحجز غير مؤكد بعد.',
  phone_mismatch: 'طُلب على واتساب من رقم غير رقم الحجز.',
};
const CANCELLED_VIA: Record<string, string> = { dashboard: 'من اللوحة', approval: 'بموافقة على طلب إلغاء', assistant: 'ألغاه الضيف من محادثة واتساب' };
const REQ_STATUS: Record<string, string> = { pending: 'بانتظار الموافقة', approved: 'تمت الموافقة', rejected: 'رُفض', closed: 'أُغلق' };
const cancelRequestWho = (q: api.CancelRequest) => (q.source === 'assistant' ? 'المساعد (بطلب الضيف على واتساب)' : `طلبه ${q.requested_label}`);

/** «موافقة» (the normal cancellation — the guest is told) or «رفض» (a reason, 3–500 letters) */
function CancelDecision({ req, approve, onClose, onDone }: { req: api.CancelRequest; approve: boolean; onClose: () => void; onDone: (msg: string, kind?: 'ok' | 'error') => void }) {
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState('');
  const [reply, setReply] = useState('');
  const needsReply = !approve && req.needs_reply === true;
  const replyOk = !needsReply || west(reply).trim().length >= 2;
  const [error, setError] = useState<string | null>(null);
  async function go() {
    setBusy(true);
    setError(null);
    try {
      if (approve) {
        const out = await api.approveCancelRequest(req.id);
        if (out.decided) return onDone(`سبق البتّ في هذا الطلب (${REQ_STATUS[out.status ?? ''] ?? out.status}).`);
        if (out.notify_failed) return onDone(NOTIFY_FAILED.cancel, 'error');
        return onDone(`أُلغي الحجز ${req.ref} بالموافقة على الطلب${out.guest_notified === false ? ' — لم يُرسَل شيء للضيف' : ''}`);
      }
      if (west(why).trim().length < 3) {
        setBusy(false);
        return setError('اكتب سبب الرفض (3 أحرف على الأقل).');
      }
      if (!replyOk) {
        setBusy(false);
        return setError('اكتب ردًا قصيرًا يصل للضيف (حرفان على الأقل).');
      }
      const out = await api.rejectCancelRequest(req.id, west(why).trim(), needsReply ? west(reply).trim() : undefined);
      if (out.decided) return onDone('سبق البتّ في هذا الطلب.');
      const tail = !out.guest_reply ? '' : out.reply === 'sent' || out.reply === 'test' ? ' — وصل ردك للضيف في المحادثة'
        : ' — لم يصل الرد للضيف الآن، والمحادثة ظاهرة للاستقبال في «المحادثات» ليرسل قالب المتابعة';
      return onDone(`رُفض طلب إلغاء الحجز ${req.ref} — الحجز باقٍ كما هو${tail}`, out.guest_reply && out.reply !== 'sent' && out.reply !== 'test' ? 'error' : 'ok');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={onClose} title={approve ? 'الموافقة على طلب الإلغاء' : 'رفض طلب الإلغاء'} draftKey={`cancel-decide:${req.id}`} busy={busy}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm mb-4 num-ar card p-3 bg-soft" data-decide-summary>
        <dt className="text-ink-muted">رقم الحجز</dt><dd className="font-semibold num" dir="ltr">{req.ref}</dd>
        <dt className="text-ink-muted">الضيف</dt><dd className="font-semibold">{req.guest_name}</dd>
        <dt className="text-ink-muted">التواريخ</dt><dd className="font-semibold">{dateRange(req.check_in, req.check_out)}</dd>
        <dt className="text-ink-muted">الطلب</dt><dd>{cancelRequestWho(req)} · {cancelReasonStaff(req.reason_code)}</dd>
      </dl>
      {approve ? (
        <p className="text-sm mb-3">يُلغى الحجز كما يُلغى من اللوحة: يُعاد المخزون إن كان مؤكدًا، ويُرسَل الإلغاء للضيف بالبريد (إن وُجد) وواتساب مع السبب «{guestPhrase(req.reason_code, 'ar')}». لا يمكن التراجع بعد الإرسال.</p>
      ) : (
        <Field label="سبب الرفض (إلزامي)" id="reject-why" hint="يراه من طلب الإلغاء. لا يُرسَل للضيف.">
          <textarea id="reject-why" className="field min-h-16" maxLength={500} value={why} onChange={(e) => { setWhy(e.target.value); setError(null); }} />
        </Field>
      )}
      {needsReply && (
        <Field label="رد للضيف (إلزامي)" id="reject-reply" hint="طلب الضيف الإلغاء في محادثة واتساب، فيصله هذا الرد هناك. إن انتهت نافذة الـ24 ساعة تظهر المحادثة للاستقبال في «المحادثات» ليرسل قالب المتابعة.">
          <textarea id="reject-reply" className="field min-h-16" maxLength={500} value={reply} onChange={(e) => { setReply(e.target.value); setError(null); }} data-reject-reply />
        </Field>
      )}
      <ErrorBox error={error} />
      <div className="flex gap-2 justify-end mt-5">
        <CancelButton disabled={busy} />
        <button type="button" className={`btn ${approve ? 'btn-danger' : 'btn-primary'}`} onClick={go} disabled={busy || (!approve && (west(why).trim().length < 3 || !replyOk))} data-action={approve ? 'cancel-approve-go' : 'cancel-reject-go'}>{busy && <Spinner />} {approve ? 'إلغاء الحجز' : 'رفض الطلب'}</button>
      </div>
    </Modal>
  );
}

/** the list: pending first (the holders decide here or on the booking), then «طلباتي» and the decided ones */
function CancelRequests({ canDecide, onOpen, onChanged }: { canDecide: boolean; onOpen: (ref: string) => void; onChanged: (msg: string, kind?: 'ok' | 'error') => void }) {
  const [tab, setTab] = useState<'pending' | 'mine' | 'decided'>('pending');
  const [list, setList] = useState<api.CancelRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [decide, setDecide] = useState<{ req: api.CancelRequest; approve: boolean } | null>(null);
  const load = useCallback(() => {
    setError(null);
    api.cancelRequests(tab).then(setList).catch((e) => { setError((e as Error).message); setList([]); });
  }, [tab]);
  useEffect(() => { setList(null); load(); }, [load]);
  return (
    <section className="card p-3 sm:p-4 mb-4" data-cancel-requests>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <h2 className="font-bold me-auto">طلبات الإلغاء</h2>
        {(['pending', 'mine', 'decided'] as const).map((t) => (
          <button key={t} type="button" className={`btn btn-sm ${tab === t ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={tab === t} onClick={() => setTab(t)} data-req-tab={t}>
            {t === 'pending' ? 'بانتظار الموافقة' : t === 'mine' ? 'طلباتي' : 'منتهية'}
          </button>
        ))}
      </div>
      <ErrorBox error={error} />
      {list === null ? <Loading /> : list.length === 0 ? (
        <p className="text-sm text-ink-muted">{tab === 'pending' ? 'لا طلبات إلغاء بانتظار الموافقة.' : 'لا طلبات.'}</p>
      ) : (
        <ul className="grid gap-2" data-list="cancel-requests">
          {list.map((q) => (
            <li key={q.id} className="border border-line rounded p-3 grid gap-1 text-sm num-ar" data-req={q.ref} data-req-status={q.status}>
              <span className="flex flex-wrap items-center gap-2">
                <span className={`chip ${q.status === 'pending' ? 'chip-flag' : q.status === 'approved' ? 'chip-cancelled' : 'chip-confirmed'}`}>{REQ_STATUS[q.status]}</span>
                <b>{q.guest_name}</b> <span className="num text-ink-muted text-xs">{q.ref}</span>
                {q.is_test && <span className="chip chip-test">تجربة</span>}
              </span>
              <span className="text-ink-muted">{BRANCH_NAMES[q.branch]} · {q.room_name_ar ?? '—'} · {dateRange(q.check_in, q.check_out)}</span>
              <span>{cancelRequestWho(q)} · {riyadhDateTimeLong(q.created_at)} · السبب: {cancelReasonStaff(q.reason_code)}</span>
              {q.why && <span className="text-xs text-ink-muted">{CANCEL_WHY[q.why]}</span>}
              {q.status === 'rejected' && <span>رفضه {q.decided_label ?? '—'}: {q.reject_reason}</span>}
              {q.status === 'approved' && <span>وافق عليه {q.decided_label ?? '—'}</span>}
              <span className="flex flex-wrap gap-2 mt-1">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => onOpen(q.ref)} data-action="open-booking">فتح الحجز</button>
                {q.status === 'pending' && canDecide && (
                  <>
                    <button type="button" className="btn btn-danger btn-sm" onClick={() => setDecide({ req: q, approve: true })} data-action="cancel-approve">موافقة</button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDecide({ req: q, approve: false })} data-action="cancel-reject">رفض</button>
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {decide && <CancelDecision req={decide.req} approve={decide.approve} onClose={() => setDecide(null)} onDone={(msg, k) => { setDecide(null); load(); onChanged(msg, k); }} />}
    </section>
  );
}

/** booking_cancelled in the WhatsApp log (9 Nov 2026): the template version sent (v2 with the reason, v1 = the fallback after
 *  v2 was refused, or a message from before 9 Nov 2026) and the reason's phrase it carried. */
function WaCancelLine({ m, all, locale }: { m: WhatsAppMessage; all: WhatsAppMessage[]; locale: string }) {
  const v2 = /_v2$/.test(m.meta_template ?? '');
  const refusedV2 = !v2 && all.some((x) => x.meta_template === 'booking_cancelled_v2' && x.status === 'failed');
  return (
    <span className="text-ink-muted" data-wa-cancel data-wa-version={v2 ? 'v2' : 'v1'}>
      القالب: <span className="latin" dir="ltr">{v2 ? 'v2' : 'v1'}</span>
      {v2 && m.reason_code ? <> · السبب المُرسَل: <bdi>«{guestPhrase(m.reason_code, locale)}»</bdi></> : null}
      {refusedV2 ? ' · رُفض القالب v2 فأُرسل v1 بدون السبب' : !v2 && !m.meta_template ? ' · قبل إضافة السبب' : !v2 ? ' · بدون السبب' : null}
    </span>
  );
}

/** «طباعة» (task 5 C): one A4 sheet of the STORED booking — logo, branch, ref, status, booking date, the guest's
 * fields, the price breakdown, the notes, the coordination flag and two signature blocks. Hidden on screen; the print
 * stylesheet (styles.css → .print-sheet) shows it alone. Arabic, RTL, Western digits (format.ts).
 * 29 Oct 2026: the price block follows the confirmation email — «الغرفة · N ليالٍ», every night on its own line, breakfast,
 * extra beds, the total, then the pay-at-hotel line (a long stay flows into columns so the sheet stays one page).
 * 2 Nov 2026: an offer adds «الإجمالي قبل العرض» and «خصم العرض · {name}» above the total, and its name / code to the fields. */
/** the visit's first-touch source (3 Nov 2026): utm values, the ad click ids present, the referrer, the landing page */
function VisitLine({ v }: { v: NonNullable<Reservation['visit']> }) {
  const utm = [v.utm_source, v.utm_medium, v.utm_campaign, v.utm_content].filter(Boolean).join(' / ');
  const ai = visitAiAssistant(v);
  const clicks = ([['gclid', 'جوجل'], ['gbraid', 'جوجل'], ['wbraid', 'جوجل'], ['fbclid', 'ميتا'], ['ttclid', 'تيك توك'], ['sccid', 'سناب شات']] as const).filter(([k]) => v[k]).map(([, l]) => l).filter((l, i, a) => a.indexOf(l) === i);
  return (
    <span className="grid gap-0.5">
      {isGoogleFreeLink(v) && <span data-visit-source="google_free"><span className="text-ink-muted">المصدر: </span>{GOOGLE_FREE_LABEL}</span>}
      {ai && <span data-visit-source={ai.key}><span className="text-ink-muted">المصدر: </span><span className="latin" dir="ltr">{ai.label}</span></span>}
      {utm && <span><span className="text-ink-muted">UTM: </span><span className="latin" dir="ltr">{utm}</span></span>}
      {clicks.length > 0 && <span><span className="text-ink-muted">نقرة إعلان: </span>{clicks.join('، ')}</span>}
      {v.referrer && <span><span className="text-ink-muted">جاء من: </span><span className="latin" dir="ltr">{v.referrer}</span></span>}
      {v.landing && <span><span className="text-ink-muted">أول صفحة: </span><span className="latin" dir="ltr">{v.landing}</span></span>}
      {typeof v.ads_consent === 'boolean' && <span><span className="text-ink-muted">موافقة الإعلانات: </span>{v.ads_consent ? 'نعم' : 'لا'}</span>}
      {!utm && !clicks.length && !v.referrer && !v.landing && <span>—</span>}
    </span>
  );
}

const AD_PLATFORM: Record<string, string> = { facebook: 'فيسبوك', instagram: 'انستجرام', whatsapp_status: 'حالة واتساب', other: 'منصة أخرى' };
/** «مصدر الإعلان» (27 Nov 2026): the WhatsApp ad the chat booking came from — internal only */
function AdLine({ a }: { a: NonNullable<Reservation['ad_referral']> }) {
  return (
    <span className="grid gap-0.5">
      <span><span className="text-ink-muted">الحملة: </span>{a.campaign ? <span className="latin" dir="ltr">{a.campaign}</span> : 'غير مسمّاة'}</span>
      {a.headline && <span><span className="text-ink-muted">الإعلان: </span>{a.headline}</span>}
      {a.ad_id && <span><span className="text-ink-muted">رقم الإعلان: </span><span className="latin" dir="ltr">{a.ad_id}</span></span>}
      <span><span className="text-ink-muted">المنصة: </span>{AD_PLATFORM[a.platform ?? 'other'] ?? 'منصة أخرى'}{a.ctwa_clid ? ' · معرّف النقرة محفوظ' : ''}</span>
      {a.via === 'earlier_conversation' && <span className="text-ink-muted">من محادثة إعلان سابقة للضيف خلال 7 أيام</span>}
      {a.via === 'same_phone_site' && <span className="text-ink-muted">حجز من الموقع بنفس رقم جوال محادثة إعلان خلال 7 أيام</span>}
      {a.via === 'same_phone_staff' && <span className="text-ink-muted">حجز عن طريق الاستقبال بنفس رقم جوال محادثة إعلان خلال 7 أيام</span>}
    </span>
  );
}

function PrintSheet({ r, room }: { r: Reservation; room: string }) {
  const nights = (r.pricing as { nights?: { night: string; price: number; label?: string | null }[] } | null)?.nights ?? [];
  const row = (k: string, v: ReactNode) => (<><dt>{k}</dt><dd>{v}</dd></>);
  const sign = (title: string) => (
    <div className="sheet-sign" data-sign={title}>
      <h3>{title}</h3>
      <p><span>الاسم</span><i /></p>
      <p><span>التوقيع</span><i /></p>
      <p><span>التاريخ</span><i /></p>
    </div>
  );
  return (
    <div className="print-sheet" dir="rtl" lang="ar" aria-hidden="true" data-print-sheet data-nights={r.nights}>
      <header className="sheet-head">
        <img src={`${import.meta.env.BASE_URL}logo-bronze.svg`} alt="أرمادا ريزيدنس" />
        <div>
          <p className="sheet-branch">{BRANCH_FULL[r.branch] ?? r.branch}</p>
          <p className="sheet-ref">رقم الحجز <b dir="ltr">{r.ref}</b></p>
        </div>
      </header>
      <p className="sheet-meta">
        <span>الحالة: <b>{STATUS_LABELS[r.status]}{r.confirmation === 'instant' ? ' (تأكيد فوري من الموقع)' : ''}</b></span>
        <span>تاريخ الحجز: <b>{riyadhDateTimeLong(r.created_at)}</b></span>
        <span data-sheet-source>مصدر الحجز: <b>{bookingSourceLabel(r.booking_source)}</b></span>
        {groupSize(r) > 0 && <span data-sheet-rooms>عدد الغرف: <b>{groupRoomsText(groupSize(r))} — {groupThisRoom(r)} — رقم الحجز عند الضيف <span dir="ltr">{r.group_ref}</span></b></span>}
        {r.is_test && <span><b>حجز تجريبي</b></span>}
      </p>
      <dl className="sheet-fields">
        {row('اسم الضيف', r.guest_name)}
        {row('الجوال', <span dir="ltr">{r.phone}</span>)}
        {row('البريد الإلكتروني', r.email ? <span dir="ltr">{r.email}</span> : '—')}
        {row('الوصول', longDate(r.check_in))}
        {row('المغادرة', `${longDate(r.check_out)} · ${nightsWord(r.nights)}`)}
        {row('نوع الغرفة', room)}
        {row('الضيوف', `${adultsWord(r.adults)}${r.children ? ` · ${childrenWord(r.children)}${childrenAgesNote(r)}` : r.children === null ? ` · الأطفال: ${childrenText(r.children)}` : ''}`)}
        {row('أسرّة إضافية', `${r.extra_beds}${r.extra_beds && r.extra_bed_fee_per_night ? ` (${sar(r.extra_bed_fee_per_night)} لليلة)` : ''}`)}
        {row('خطة الوجبات', mealPlanName(r))}
        {r.meal_event && row('المناسبة', eventText(r))}
        {r.offer && row('العرض', r.offer.title_ar)}
        {r.promo_code && row('كود العرض', <span dir="ltr">{r.promo_code}</span>)}
        {row('يحتاج تنسيق', r.needs_coordination ? 'نعم — عدد الضيوف أكبر من سعة الغرفة والأسرّة الإضافية' : 'لا')}
      </dl>
      <section className="sheet-price">
        <h2>تفاصيل السعر</h2>
        {r.total === null ? (
          <p>لم يُحسب السعر بعد (يُحسب عند التأكيد).</p>
        ) : (
          <>
            <table>
              <tbody>
                <tr><td>الغرفة · {nightsWord(r.nights)}</td><td>{sar(r.room_total)}</td></tr>
                {nights.length > 0 && (
                  <tr className="sheet-nights-row">
                    <td colSpan={2}>
                      <ul className="sheet-nights" data-cols={nights.length > 16 ? 3 : nights.length > 8 ? 2 : 1}>
                        {nights.map((n) => <li key={n.night} data-night={n.night}><span>{longDate(n.night)}{n.label ? ` — ${n.label}` : ''}</span><span>{sar(n.price)}</span></li>)}
                      </ul>
                    </td>
                  </tr>
                )}
                {mealLines(r).map((m) => <tr key={m.label}><td>{m.label}</td><td>{sar(m.total)}</td></tr>)}
                {eventLines(r).map((m) => <tr key={`ev-${m.label}`}><td>{m.label}</td><td>{m.total !== null && m.total < 0 ? `− ${sar(-m.total)}` : sar(m.total)}</td></tr>)}
                {r.extra_beds > 0 && <tr><td>الأسرّة الإضافية · {r.extra_beds}</td><td>{sar(r.extra_beds_total)}</td></tr>}
                {r.offer && Number(r.discount_total) > 0 && (
                  <>
                    <tr><td>الإجمالي قبل العرض</td><td>{sar(r.base_total)}</td></tr>
                    <tr data-offer-discount><td>خصم العرض · {r.offer.title_ar}</td><td>{sar(r.discount_total)}</td></tr>
                  </>
                )}
                <tr className="sheet-total"><td>الإجمالي شامل الضريبة</td><td>{sar(r.total)}</td></tr>
              </tbody>
            </table>
            <p className="sheet-note">الدفع عند الوصول إلى الفندق.</p>
          </>
        )}
      </section>
      <section className="sheet-notes">
        <h2>ملاحظات الضيف</h2>
        <p>{r.notes || '—'}</p>
      </section>
      <div className="sheet-signs">
        {sign('توقيع الضيف')}
        {sign('توقيع موظف الاستقبال')}
      </div>
    </div>
  );
}
