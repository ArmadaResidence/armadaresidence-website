// «المحادثات» — Guest Hub «مركز الضيوف», session H3 (13 Nov 2026; docs/guest-hub/GUEST-HUB-SPEC.md §5.2, §5.10, §6.2–§6.4;
// copy.md §6; DECISIONS.md 2026-11-13 «Guest Hub H3 — the inbox»). There is no assistant yet: every conversation is
// handled by staff. DESKTOP-FIRST (Ahmed: reception reviews on the reception computer): three panes from 1280 px —
// the list · the thread · the guest panel — and stacked screens below (list → thread → panel).
//   - The list: the tabs «بانتظار موظف» · «مع المساعد» · «مسودات للموافقة» · «الكل» · «مغلقة» (+ «طلبات» once a dining
//     unit is live), the filters (unit, state, owner, language, blocked numbers), the search (name, number, AR- ref), the
//     response timer (green / amber / red from hub_reply_amber_min / hub_reply_red_min), URL parameters ?tab ?unit ?state
//     ?owner ?q ?c.
//   - The thread: guest and outbound bubbles, the booking and «إياب» templates sent to this guest (from their own logs,
//     labelled «قالب»), internal notes, the timeline, delivery ticks, a media viewer (5-minute signed links of hub-media),
//     the window's remaining time.
//   - The composer: free text inside the 24-hour window; after it «إرسال عند رد الضيف» (the answer held, hub_reply_ready
//     now) and «إرسال قالب». A failed send shows «إعادة الإرسال».
//   - The actions: «تولّي المحادثة», «تحويل» (a note required), «إغلاق المحادثة», «ملاحظة», «حظر الرقم» (with «تراجع»),
//     the owner. H5 (14 Nov 2026): «إعادة للمساعد» (T24, only while the unit's assistant may write), «إيقاف المساعد
//     مؤقتًا» (any inbox: edit member), the assistant's drafts («إرسال» · «تعديل ثم إرسال» · «رفض» with a reason — a
//     compare-and-set on the server) with the cards they drew from, its «تجربة» replies (never sent), «الترجمة» of a
//     guest message and «اقتراحات» (three replies; the guard runs on the one sent). «بطاقات الغرف» comes with H8.
//   - Shortcuts (Alt + N / R / T / C), live updates (Realtime on hub_conversations / hub_messages under RLS, and
//     dashboard_signals), Western digits, the shared dialogs and their dirty guard, light and dark, the page tour.
import { withTimeout } from '../lib/errors';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { createPoll } from '../lib/poll';
import { supabase } from '../lib/supabase';
import * as api from '../lib/api';
import { canEdit } from '../lib/api';
import { BRANCH_NAMES, riyadhDateTime, shortDate, STATUS_LABELS, west } from '../lib/format';
import tplDefs from '../../../supabase/functions/_shared/hub/hub-templates.json';
import {
  stateText, ACTIONS, DRAFT_ACTIONS, LEADS_HINT, UNANSWERED_HINT, LANGUAGE_FILTERS, MARKS, OWNER_FILTERS, REJECT_REASONS, SHORTCUTS, STATE_LABELS, TABS, TAB_LABELS, TAG_LABELS, ALERT_TAGS, TEMPLATE_LABELS, approve, assign, assistError, banner,
  block, close, eventText, list, markUnanswered, mediaUrl, needsTranslation, newKey, ownerText, pauseUnit, reject, reasonText, release, reopen, requeue, retry, send, sendError, sendFailureText, sendSuggestion, setInternal, statusText, suggest, takeOver, SEND_FAILED_LABEL,
  standbyReasonText, standbyText, thread, timerTone, templateOptions, sendStaffTemplate, templateParamError, templateParamValue, TEMPLATE_PARAM_LABELS, transfer, translate, waitingText, waitsSince, windowState, addNote, listTab, loadError, CHANNEL_FILTERS, channelLabel, metaWindow, dataDelete,
  type Filters, type HubState, type InboxList, type PickerTemplate, type TemplateOptions, type InboxRow, type Msg, type RejectReason, type Tab, type Thread,
} from '../lib/inbox';
import { CancelButton, Confirm, DirtyScope, ErrorBox, Field, Loading, Modal, Spinner, useToast } from '../components/ui';
import { flagWrong, flaggedIn, phoneAutoAdd } from '../lib/lab';
import { useSession } from '../lib/session';
import { handoffSeen } from '../lib/team';
import StaffThreads from '../components/StaffThreads';
import { MEDIA_CATEGORY_LABELS, MEDIA_STATUS_LABELS } from '../lib/hub';
import { CommentsTab } from './InboxComments';

type View = 'list' | 'thread' | 'panel';

export default function Inbox() {
  const toast = useToast();
  const [sp, setSp] = useSearchParams();
  const filters: Filters = useMemo(() => ({
    // H9 fix 4: only a tab the list knows (?tab=team is «الفريق», read apart; an unknown value reads «بانتظار الرد»)
    tab: listTab(sp.get('tab')),
    unit: sp.get('unit') ?? '',
    state: sp.get('state') ?? '',
    owner: sp.get('owner') ?? '',
    language: sp.get('language') ?? '',
    // S1 (25 Nov 2026): واتساب / انستجرام / ماسنجر
    channel: sp.get('channel') ?? '',
    q: sp.get('q') ?? '',
    blocked: sp.get('blocked') === '1',
    // 1 Jan 2027: «أرقام داخلية» only
    internal: sp.get('internal') === '1',
    // 30 Nov 2026: «تعذّر الإرسال» only
    failed: sp.get('failed') === '1',
  }), [sp]);
  const selected = sp.get('c');
  const [data, setData] = useState<InboxList | null>(null);
  const [rows, setRows] = useState<InboxRow[]>([]);
  // H10 (Ahmed, 18 Nov 2026): «عرض المزيد» — the rows after the first 50 of a filter (the server's cursor `before`)
  const [extra, setExtra] = useState<InboxRow[]>([]);
  const [more, setMore] = useState(false);
  const [moreBusy, setMoreBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [t, setT] = useState<Thread | null>(null);
  const [tError, setTError] = useState<string | null>(null);
  const [view, setView] = useState<View>(selected ? 'thread' : 'list');
  const [now, setNow] = useState(() => Date.now());
  const [q, setQ] = useState(filters.q ?? '');
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const [dialog, setDialog] = useState<null | 'transfer' | 'note' | 'close' | 'block' | 'internal' | 'template'>(null);
  const [media, setMedia] = useState<{ url: string; mime: string | null } | null>(null);
  const [draft, setDraft] = useState<{ kind: 'edit' | 'reject'; m: Msg } | null>(null);
  const [engine, setEngine] = useState<{ assistant_on: boolean; capped: boolean; api_credit: boolean; alert: boolean } | null>(null);
  useEffect(() => {
    banner().then(setEngine).catch(() => setEngine(null));
  }, []);

  const setParam = useCallback((patch: Record<string, string | null>) => {
    setSp((p) => {
      const n = new URLSearchParams(p);
      for (const [k, v] of Object.entries(patch)) {
        if (v === null || v === '') n.delete(k);
        else n.set(k, v);
      }
      return n;
    }, { replace: true });
  }, [setSp]);

  // 27 Dec 2026: the answer of an earlier filter or conversation never replaces a newer one; false = the read failed (the poll waits)
  const listSeq = useRef(0);
  const loadList = useCallback(async (): Promise<boolean> => {
    const n = ++listSeq.current;
    try {
      const d = await list(filters);
      if (n !== listSeq.current) return true;
      setData(d);
      setRows(d.rows);
      setExtra((x) => {
        const kept = x.filter((r) => !d.rows.some((y) => y.id === r.id));
        if (!kept.length) setMore(d.more);
        return kept;
      });
      setError(null);
      return true;
    } catch (e) {
      if (n === listSeq.current) setError(loadError('list', (e as Error).message));
      return false;
    }
  }, [filters]);
  // a new filter starts from its first page
  useEffect(() => {
    setExtra([]);
    setMore(false);
  }, [filters]);
  const loadMore = useCallback(async () => {
    const all = [...rows, ...extra];
    const last = all[all.length - 1];
    if (!last) return;
    setMoreBusy(true);
    try {
      const d = await list(filters, last.last_at);
      setExtra((x) => [...x, ...d.rows.filter((r) => !all.some((y) => y.id === r.id))]);
      setMore(d.more);
    } catch (e) {
      setError(loadError('list', (e as Error).message));
    } finally {
      setMoreBusy(false);
    }
  }, [filters, rows, extra]);
  const threadSeq = useRef(0);
  const seenFor = useRef('');
  const loadThread = useCallback(async (): Promise<boolean> => {
    const n = ++threadSeq.current;
    if (!selected) {
      setT(null);
      return true;
    }
    try {
      const d = await thread(selected);
      if (n !== threadSeq.current) return true;
      setT(d);
      // H6c: opening the thread counts as opening its waiting hand-off (the escalation to the manager then waits) — said
      // once per wait, not at every refresh (27 Dec 2026)
      const wait = `${selected}|${d?.conversation?.state ?? ''}|${d?.conversation?.waiting_since ?? ''}|${d?.conversation?.late_since ?? ''}`;
      if (seenFor.current !== wait) {
        seenFor.current = wait;
        void handoffSeen(selected);
      }
      setTError(null);
      return true;
    } catch (e) {
      if (n === threadSeq.current) {
        setT(null);
        setTError(loadError('thread', (e as Error).message));
      }
      return false;
    }
  }, [selected]);
  useEffect(() => void loadList(), [loadList]);
  useEffect(() => void loadThread(), [loadThread]);
  useEffect(() => setQ(filters.q ?? ''), [filters.q]);
  useEffect(() => {
    const i = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(i);
  }, []);

  // live: Realtime under RLS + the signals (kind, unit and time only)
  const listRef = useRef(loadList);
  const threadRef = useRef(loadThread);
  const selectedRef = useRef(selected);
  listRef.current = loadList;
  threadRef.current = loadThread;
  selectedRef.current = selected;
  useEffect(() => {
    // 27 Dec 2026 (DECISIONS.md «The database stall»): through the shared poll (lib/poll.ts) — one read at a time, 3 seconds
    // apart at least, none in a hidden tab, a longer wait after a failure; the open thread is read again only when a row
    // of its own conversation changed
    const lists = createPoll(() => listRef.current());
    const threads = createPoll(() => threadRef.current(), { gap: 1_000 });
    const bump = (p: { table: string; new: unknown; old: unknown }) => {
      lists.kick();
      if (p.table === 'dashboard_signals' || !selectedRef.current) return;
      const row = { ...(p.old as object), ...(p.new as object) } as { id?: string; conversation_id?: string };
      const of = p.table === 'hub_messages' ? row.conversation_id : row.id;
      if (!of || of === selectedRef.current) threads.kick();
    };
    const ch = supabase
      .channel('inbox-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'hub_conversations' }, bump)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'hub_messages' }, bump)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'dashboard_signals' }, bump)
      .subscribe();
    return () => {
      lists.stop();
      threads.stop();
      void supabase.removeChannel(ch);
    };
  }, []);

  const open = (id: string) => {
    setParam({ c: id });
    setView('thread');
  };
  const reload = async () => {
    await Promise.all([loadList(), loadThread()]);
  };
  const edit = !!t?.conversation.can_edit;
  const c = t?.conversation;
  const busyRef = useRef(false);

  async function act(label: string, fn: () => Promise<unknown>, done?: string) {
    if (busyRef.current) return;
    busyRef.current = true;
    try {
      await fn();
      if (done) toast(done);
      await reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      busyRef.current = false;
    }
    void label;
  }
  const doTakeOver = () => c && act('take', () => takeOver(c.id), 'تولّيت المحادثة.');

  // keyboard shortcuts (not while typing)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || document.querySelector('dialog[open]')) return;
      const sc = SHORTCUTS.find((s) => s.code === e.code);
      if (!sc) return;
      e.preventDefault();
      if (sc.code === 'KeyN') {
        const next = [...rows].filter((r) => (r.waiting_since || r.late_since) && r.id !== selected).sort((a, b) => Date.parse(waitsSince(a) ?? a.waiting_since!) - Date.parse(waitsSince(b) ?? b.waiting_since!))[0];
        if (next) open(next.id);
        else toast('لا محادثة أخرى تنتظر.');
      } else if (sc.code === 'KeyR') {
        setView('thread');
        composerRef.current?.focus();
      } else if (sc.code === 'KeyT') {
        if (edit && c && c.state !== 'closed') void doTakeOver();
      } else if (sc.code === 'KeyC') {
        if (edit && c && c.state !== 'closed') setDialog('close');
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });

  const unitNames = useMemo(() => Object.fromEntries((data?.units ?? []).map((u) => [u.key, u.name])), [data]);
  const diningLive = (data?.units ?? []).some((u) => u.kind === 'dining' && u.status === 'active');
  const tabs: Tab[] = diningLive ? [...TABS.slice(0, -1), 'orders', 'closed'] : TABS;
  // H9 fix 3: «الفريق» — the staff and management numbers' conversations (the system admin; «الفريق والتقارير» edit: its branches)
  const { me } = useSession();
  const staffTab = me?.role === 'admin' || canEdit(me, 'hub_team');
  const teamOn = staffTab && sp.get('tab') === 'team';
  // S2 (26 Nov 2026): «التعليقات» — the public comments of Instagram and Facebook (the server decides who may see them)
  const commentsOn = !teamOn && sp.get('tab') === 'comments';

  const tabBar = (
    <div className="inbox-tabs" role="tablist" aria-label="تبويبات المحادثات" data-tour="inbox-tabs">
      {tabs.map((k) => {
        const n = k === 'orders' ? null : data?.counts[k as keyof InboxList['counts']];
        return (
          <button key={k} type="button" role="tab" aria-selected={!teamOn && !commentsOn && filters.tab === k} className={`inbox-tab ${!teamOn && !commentsOn && filters.tab === k ? 'is-on' : ''}`}
            onClick={() => setParam({ tab: k === 'waiting' ? null : k })} data-tab={k}>
            {TAB_LABELS[k]}{n !== null && n !== undefined ? <span className="num inbox-count" data-count={k}>{n}</span> : null}
          </button>
        );
      })}
      <button type="button" role="tab" aria-selected={commentsOn} className={`inbox-tab ${commentsOn ? 'is-on' : ''}`} onClick={() => setParam({ tab: 'comments', c: null })} data-tab="comments" data-tour="inbox-comments">التعليقات</button>
      {staffTab && (
        <button type="button" role="tab" aria-selected={teamOn} className={`inbox-tab ${teamOn ? 'is-on' : ''}`} onClick={() => setParam({ tab: 'team', c: null })} data-tab="team">الفريق</button>
      )}
    </div>
  );
  return (
    <div className="inbox grid gap-3" data-page="inbox" data-view={view}>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">المحادثات</h1>
          <p className="text-sm text-ink-muted">محادثات واتساب لوحداتك. مسودات المساعد تنتظر موافقتك في «مسودات للموافقة»، وردود «تجربة» لا تصل للضيف.</p>
        </div>
        <p className="text-xs text-ink-muted max-lg:hidden" data-tour="inbox-shortcuts" data-shortcuts>
          {SHORTCUTS.map((s) => <span key={s.code} className="ms-3"><kbd className="num">{s.keys}</kbd> {s.label}</span>)}
        </p>
      </div>
      {engine?.assistant_on && (engine.api_credit || engine.capped) && (
        <p className="note-amber text-sm" role="status" data-engine-banner>
          {engine.api_credit ? 'المساعد موقوف في كل الوحدات بسبب رصيد أنثروبيك: لا يرد على الضيوف، والمحادثات الجديدة للفريق حتى «استئناف المساعد».' : 'بلغت تكلفة المساعد الحد: كل المحادثات الجديدة تذهب إلى الفريق حتى تبدأ الفترة التالية.'}
        </p>
      )}
      {data && !data.inbox_on && (
        <p className="note-amber text-sm" role="note" data-inbox-off>«تخزين المحادثات» متوقف: لا تُحفظ الرسائل الجديدة ولا يُرسل شيء من هنا حتى يُشغَّل من «إعدادات المساعد».</p>
      )}
      <ErrorBox error={error} />
      {error && (
        <p className="text-sm" data-error-reset>
          <button type="button" className="btn btn-ghost" onClick={() => setSp(new URLSearchParams(), { replace: true })}>مسح عوامل التصفية</button>
        </p>
      )}

      {teamOn ? (
        <div className="grid gap-2" data-team-tab>
          <div className="card">{tabBar}</div>
          <StaffThreads />
        </div>
      ) : commentsOn ? (
        <div className="grid gap-2" data-comments>
          <div className="card">{tabBar}</div>
          <CommentsTab />
        </div>
      ) : (
      <div className="inbox-grid">
        {/* ── the list ── */}
        <section className="inbox-pane pane-list card" aria-label="قائمة المحادثات" data-pane="list" data-tour="inbox-list">
          {tabBar}
          <form className="grid gap-2 p-3 border-b border-line" data-tour="inbox-filters" data-filters role="search" onSubmit={(e) => { e.preventDefault(); setParam({ q: west(q).trim() || null }); }}>
            <label className="sr-only" htmlFor="inbox-q">بحث بالاسم أو الرقم أو رقم الحجز</label>
            <input id="inbox-q" className="field" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="الاسم أو الرقم أو AR-…" autoComplete="off" data-no-dirty data-search />
            <div className="grid grid-cols-2 gap-2">
              <select className="field" aria-label="الوحدة" value={filters.unit} onChange={(e) => setParam({ unit: e.target.value || null })} data-no-dirty data-filter="unit">
                <option value="">كل الوحدات</option>
                {(data?.units ?? []).map((u) => <option key={u.id} value={u.key}>{u.name}</option>)}
              </select>
              <select className="field" aria-label="الحالة" value={filters.state} onChange={(e) => setParam({ state: e.target.value || null })} data-no-dirty data-filter="state">
                <option value="">كل الحالات</option>
                {(Object.keys(STATE_LABELS) as HubState[]).map((s) => <option key={s} value={s}>{STATE_LABELS[s]}</option>)}
              </select>
              <select className="field" aria-label="المسؤول" value={filters.owner} onChange={(e) => setParam({ owner: e.target.value || null })} data-no-dirty data-filter="owner">
                {OWNER_FILTERS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
              <select className="field" aria-label="اللغة" value={filters.language} onChange={(e) => setParam({ language: e.target.value || null })} data-no-dirty data-filter="language">
                {LANGUAGE_FILTERS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
              <select className="field" aria-label="القناة" value={filters.channel} onChange={(e) => setParam({ channel: e.target.value || null })} data-no-dirty data-filter="channel">
                {CHANNEL_FILTERS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>
            <label className="flex items-center gap-2 text-xs min-h-8">
              <input type="checkbox" className="size-4 accent-bronze-deep" checked={!!filters.blocked} onChange={(e) => setParam({ blocked: e.target.checked ? '1' : null })} data-no-dirty data-filter="blocked" />
              الأرقام المحظورة فقط
            </label>
            <label className="flex items-center gap-2 text-xs min-h-8">
              <input type="checkbox" className="size-4 accent-bronze-deep" checked={!!filters.internal} onChange={(e) => setParam({ internal: e.target.checked ? '1' : null })} data-no-dirty data-filter="internal" />
              الأرقام الداخلية فقط
            </label>
            <label className="flex items-center gap-2 text-xs min-h-8" data-tour="inbox-failed">
              <input type="checkbox" className="size-4 accent-bronze-deep" checked={!!filters.failed} onChange={(e) => setParam({ failed: e.target.checked ? '1' : null })} data-no-dirty data-filter="failed" />
              {SEND_FAILED_LABEL} فقط{data?.counts.failed ? <span className="num inbox-count is-error" data-count="failed">{data.counts.failed}</span> : null}
            </label>
          </form>
          {filters.tab === 'leads' && <p className="text-xs text-ink-muted p-3 border-b border-line" data-leads-hint>{LEADS_HINT}</p>}
          {filters.tab === 'unanswered' && <p className="text-xs text-ink-muted p-3 border-b border-line" data-unanswered-hint>{UNANSWERED_HINT}</p>}
          <ul className="inbox-rows" data-rows>
            {!data && !error && <li className="p-4"><Loading /></li>}
            {data && rows.length === 0 && <li className="p-4 text-sm text-ink-muted" data-empty>لا محادثات هنا.</li>}
            {[...rows, ...extra].map((r) => {
              const since = waitsSince(r);
              const tone = since ? timerTone(since, data!.timers, now) : null;
              return (
                <li key={r.id}>
                  <button type="button" className={`inbox-row ${selected === r.id ? 'is-on' : ''}`} onClick={() => open(r.id)} aria-current={selected === r.id ? 'true' : undefined} data-conv-row={r.id} data-tone={tone ?? 'none'}>
                    <span className="flex items-center justify-between gap-2 min-w-0">
                      <span className="font-semibold truncate" data-row-name>{r.priority === 'high' && <span className="text-error" aria-label="أولوية عالية">● </span>}{r.name}</span>
                      {r.unread > 0 && <span className="inbox-count num" aria-label={`غير مقروءة: ${r.unread}`} data-unread>{r.unread}</span>}
                    </span>
                    <span className="flex flex-wrap items-center gap-1 text-xs">
                      <span className="inbox-chip" data-row-unit>{r.unit_name}</span>
                      <span className="inbox-chip" data-row-channel={r.channel_kind}><ChannelIcon kind={r.channel_kind} /> {channelLabel(r.channel_kind)}</span>
                      <span className="inbox-chip" data-row-state data-phase={r.state === 'human' ? (r.owner_kind === 'staff' || r.owner_kind === 'phone' ? 'staff' : 'waiting') : undefined}>{r.unanswered_at ? TAB_LABELS.unanswered : stateText(r.state, r.owner_kind)}</span>
                      {r.unanswered_at && reasonText(r.reason) && <span className="inbox-chip is-bronze" data-row-reason={r.reason}>{reasonText(r.reason)}</span>}
                      {r.tags.map((g) => <span key={g} className={`inbox-chip ${ALERT_TAGS.has(g) ? 'is-error' : 'is-bronze'}`} data-tag={g}>{TAG_LABELS[g] ?? g}</span>)}
                      {r.is_test && <span className="inbox-chip is-test">{MARKS.test}</span>}
                      {r.internal && <span className="inbox-chip" data-row-internal>{ACTIONS.internal}</span>}
                      {r.lead_until && <span className="inbox-chip" data-row-lead><span>متابعة حتى <span className="num">{riyadhDateTime(r.lead_until)}</span></span></span>}
                      {r.send_failed && <span className="inbox-chip is-error" title={sendFailureText(r.send_failed, r.channel_kind !== 'whatsapp').reason} data-send-failed={r.send_failed.class}>{SEND_FAILED_LABEL}</span>}
                      {r.late_since && <span className="inbox-chip is-error" title={`أُرسلت ${riyadhDateTime(r.late_since)}`} data-row-late>{MARKS.late}</span>}
                      {r.standby_until && <StandbyCountdown until={r.standby_until} className="inbox-chip is-bronze" />}
                    </span>
                    <span className="text-xs text-ink-muted truncate" data-row-last>{r.last?.kind === 'template' ? MARKS.template : r.last?.line || (r.last ? 'وسائط أو رسالة بلا نص' : '')}</span>
                    <span className="flex items-center justify-between gap-2 text-xs text-ink-muted">
                      <span>{ownerText(r.owner_kind, r.owner_name)}</span>
                      {since ? <span className={`inbox-timer is-${tone}`} data-timer>{waitingText(since, now)}</span> : <span className="num">{riyadhDateTime(r.last_at)}</span>}
                    </span>
                  </button>
                </li>
              );
            })}
            {more && (
              <li className="p-3 text-center">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => void loadMore()} disabled={moreBusy} data-more aria-busy={moreBusy || undefined}>
                  {moreBusy ? 'جارٍ التحميل…' : 'عرض المزيد'}
                </button>
              </li>
            )}
          </ul>
        </section>

        {/* ── the thread ── */}
        <section className="inbox-pane pane-thread card" aria-label="المحادثة" data-pane="thread" data-tour="inbox-thread">
          {!selected ? (
            <p className="p-6 text-sm text-ink-muted" data-no-thread>اختر محادثة من القائمة.</p>
          ) : tError ? (
            <div className="p-4"><ErrorBox error={tError} /></div>
          ) : !t ? (
            <div className="p-6"><Loading /></div>
          ) : (
            <ThreadView t={t} now={now} edit={edit} unitNames={unitNames} composerRef={composerRef}
              onBack={() => setView('list')} onPanel={() => setView('panel')} onChanged={reload}
              onTakeOver={() => void doTakeOver()} onDialog={setDialog} onMedia={setMedia} onDraft={setDraft}
              onRelease={() => c && act('release', () => release(c.id), 'عادت المحادثة إلى المساعد.')}
              onPause={() => c && act('pause', async () => {
                const r = await pauseUnit(c.unit_id);
                toast.undo('أُوقف المساعد في هذه الوحدة مؤقتًا — يعيد تشغيله مدير النظام', async () => {
                  await api.revertBatch(r.batch_id);
                  await reload();
                });
              })}
              onReopen={() => c && act('reopen', () => reopen(c.id), 'أُعيد فتح المحادثة كما كانت، ولم يُرسل شيء للضيف.')}
              onRequeue={() => c && act('requeue', () => requeue(c.id), 'عادت المحادثة إلى «بانتظار موظف»، ولم يُرسل شيء للضيف.')}
              onNotInternal={() => c && act('not-internal', () => setInternal(c.id, false), 'لم يعد الرقم داخليًا، ويرد المساعد على رسائله الجديدة.')}
              onUnanswered={(id) => act('unanswered', () => markUnanswered(id), 'أُضيفت الرسالة إلى «لم أعرف الإجابة».')} />
          )}
        </section>

        {/* ── the guest panel ── */}
        <aside className="inbox-pane pane-panel card" aria-label="الضيف" data-pane="panel" data-tour="inbox-panel">
          {t ? <GuestPanel t={t} edit={edit} onBack={() => setView('thread')} onOpen={open} onAssign={(s) => act('assign', () => assign(t.conversation.id, s), 'أُسند المسؤول.')} /> : <p className="p-6 text-sm text-ink-muted">بيانات الضيف تظهر هنا.</p>}
        </aside>
      </div>
      )}

      {t && c && (
        <>
          <TransferDialog open={dialog === 'transfer'} t={t} onClose={() => setDialog(null)} onDone={async () => { setDialog(null); await reload(); }} />
          <NoteDialog open={dialog === 'note'} id={c.id} onClose={() => setDialog(null)} onDone={async () => { setDialog(null); await reload(); }} />
          <TemplateDialog open={dialog === 'template'} t={t} onClose={() => setDialog(null)} onDone={async () => { setDialog(null); await reload(); }} />
          <DraftEditDialog open={draft?.kind === 'edit'} m={draft?.m ?? null} onClose={() => setDraft(null)} onDone={async () => { setDraft(null); await reload(); }} />
          <DraftRejectDialog open={draft?.kind === 'reject'} m={draft?.m ?? null} onClose={() => setDraft(null)} onDone={async () => { setDraft(null); await reload(); }} />
          <Confirm open={dialog === 'close'} title={ACTIONS.close} onClose={() => setDialog(null)} confirmLabel={ACTIONS.close}
            body="تُغلق هذه المحادثة. إن كتب الضيف بعدها تبدأ محادثة جديدة، ولا يُرسل رد مؤجَّل بعد الإغلاق."
            onConfirm={() => { setDialog(null); void act('close', () => close(c.id), 'أُغلقت المحادثة.'); }} />
          <Confirm open={dialog === 'internal'} title={ACTIONS.internal} onClose={() => setDialog(null)} confirmLabel={ACTIONS.internal}
            body="هذا رقم زميل أو جهة تابعة لأرمادا، لا ضيف: تخرج محادثاته من «بانتظار موظف»، ولا يصل عنها تنبيه، ولا يرد عليها المساعد، وتُغلق هذه المحادثة. تبقى الرسائل محفوظة في «الكل»، ويمكن التراجع."
            onConfirm={() => {
              setDialog(null);
              void act('internal', async () => {
                const was = c.state;
                await setInternal(c.id, true);
                toast.undo('سُجّل الرقم رقمًا داخليًا', async () => {
                  await setInternal(c.id, false);
                  if (was !== 'closed') await reopen(c.id);
                  await reload();
                });
              });
            }} />
          <Confirm open={dialog === 'block'} title={ACTIONS.block} danger onClose={() => setDialog(null)} confirmLabel={ACTIONS.block}
            body="لن تنتظر رسائل هذا الرقم ردًّا، ولن يُرسل إليه شيء من «المحادثات»، وتُغلق هذه المحادثة. تبقى رسائله محفوظة، ويمكن إلغاء الحظر."
            onConfirm={() => {
              setDialog(null);
              void act('block', async () => {
                await block(c.id, true);
                toast.undo('حُظر الرقم', async () => {
                  await block(c.id, false);
                  await reload();
                });
              });
            }} />
        </>
      )}
      <Modal open={!!media} onClose={() => setMedia(null)} title="عرض الوسائط" wide>
        {media && (
          <div className="grid gap-3" data-media-viewer>
            {media.mime?.startsWith('image/') ? <img src={media.url} alt="صورة أرسلها الضيف" className="max-h-[70vh] mx-auto" />
              : media.mime?.startsWith('audio/') ? <audio src={media.url} controls className="w-full" />
              : media.mime?.startsWith('video/') ? <video src={media.url} controls className="max-h-[70vh] mx-auto" />
              : <a className="link" href={media.url} target="_blank" rel="noreferrer">فتح الملف</a>}
            <p className="text-xs text-ink-muted">رابط مؤقت لخمس دقائق.</p>
            <div className="flex justify-end"><CancelButton label="إغلاق" /></div>
          </div>
        )}
      </Modal>
    </div>
  );
}

type Item = { at: string; kind: 'msg'; m: Msg } | { at: string; kind: 'tpl'; i: Thread['templates'][number] } | { at: string; kind: 'event'; e: Thread['events'][number] };

function ThreadView({ t, now, edit, unitNames, composerRef, onBack, onPanel, onChanged, onTakeOver, onDialog, onMedia, onUnanswered, onDraft, onRelease, onPause, onReopen, onRequeue, onNotInternal }: {
  t: Thread; now: number; edit: boolean; unitNames: Record<string, string>; composerRef: React.RefObject<HTMLTextAreaElement | null>;
  onBack: () => void; onPanel: () => void; onChanged: () => Promise<void>; onTakeOver: () => void;
  onDialog: (d: 'transfer' | 'note' | 'close' | 'block' | 'internal' | 'template') => void; onMedia: (m: { url: string; mime: string | null }) => void; onUnanswered: (id: string) => void;
  onDraft: (d: { kind: 'edit' | 'reject'; m: Msg }) => void; onRelease: () => void; onPause: () => void; onReopen: () => void; onRequeue: () => void; onNotInternal: () => void;
}) {
  const toast = useToast();
  const c = t.conversation;
  const items: Item[] = useMemo(() => [
    ...t.messages.map((m) => ({ at: m.sent_at, kind: 'msg' as const, m })),
    ...t.templates.map((i) => ({ at: i.at, kind: 'tpl' as const, i })),
    ...t.events.map((e) => ({ at: e.at, kind: 'event' as const, e })),
  ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)), [t]);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [t.messages.length, c.id]);
  const mine = c.owner_kind === 'staff';
  const closed = c.state === 'closed';
  // H6 (14 Nov 2026): «إبلاغ: رد خاطئ» on an assistant reply that went to the guest — the counters of «التراخيص», an entry
  // in «لم أعرف الإجابة» and one alert to the admins; never a licence change by itself
  const [flagged, setFlagged] = useState<string[]>([]);
  const [flagging, setFlagging] = useState<Msg | null>(null);
  const [flagNote, setFlagNote] = useState('');
  const [flagBusy, setFlagBusy] = useState(false);
  useEffect(() => {
    flaggedIn(c.id).then(setFlagged).catch(() => setFlagged([]));
  }, [c.id, t.messages.length]);
  async function doFlag() {
    if (!flagging) return;
    setFlagBusy(true);
    try {
      await flagWrong(flagging.id, flagNote.trim() || null);
      setFlagged((x) => [...x, flagging.id]);
      setFlagging(null);
      setFlagNote('');
      toast('سُجّل أن الرد خاطئ: أُضيف السؤال إلى «لم أعرف الإجابة» ووصل تنبيه لمدير النظام. لم يتغير أي ترخيص.');
      await onChanged();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setFlagBusy(false);
    }
  }

  // H6 gaps (14 Nov 2026): «رسالة تلقائية من الجوال» — the system admin marks a greeting or an away message the WhatsApp
  // Business app sent by itself; its text is saved for this number, and the next one stays with the assistant and keeps the wait
  const sysAdmin = useSession().me?.role === 'admin';
  const [autoAsk, setAutoAsk] = useState<Msg | null>(null);
  const [autoBusy, setAutoBusy] = useState(false);
  async function doAuto() {
    if (!autoAsk) return;
    setAutoBusy(true);
    try {
      await phoneAutoAdd(autoAsk.id);
      setAutoAsk(null);
      toast('حُفظ نص الرسالة لهذا الرقم: إذا أرسلها الجوال مرة أخرى تظهر «رسالة تلقائية من الجوال» ولا تنتقل المحادثة إلى الفريق.');
      await onChanged();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setAutoBusy(false);
    }
  }

  async function openMedia(m: Msg) {
    try {
      onMedia({ url: await mediaUrl(m.media_path!), mime: m.media_mime });
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }
  const [busyDraft, setBusyDraft] = useState<string | null>(null);
  const [translations, setTranslations] = useState<Record<string, string>>({});
  async function sendDraft(m: Msg) {
    if (busyDraft) return;
    setBusyDraft(m.id);
    try {
      const r = await approve(m.id, null);
      if (!r.ok) toast(sendError(r.error ?? r.results?.[0]?.error_code), 'error');
      else toast(r.existing ? 'هذه المسودة أُرسلت أو تجاوزتها رسالة أحدث.' : 'أُرسل رد المساعد.');
      await onChanged();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusyDraft(null);
    }
  }
  async function doTranslate(m: Msg) {
    try {
      const r = await translate(m.id);
      if (!r.ok || !r.translation) toast(assistError(r.error), 'error');
      else setTranslations((x) => ({ ...x, [m.id]: r.translation! }));
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }
  async function doRetry(m: Msg) {
    try {
      const r = await retry(m.id);
      if (!r.ok) toast(sendError(r.error ?? r.results?.[0]?.error_code), 'error');
      else toast('أُعيد الإرسال.');
      await onChanged();
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }

  return (
    <div className="flex flex-col h-full min-h-0" data-thread={c.id} data-state={c.state}>
      <header className="flex flex-wrap items-center gap-2 p-3 border-b border-line">
        <button type="button" className="btn btn-ghost btn-sm inbox-narrow" onClick={onBack} data-action="back-list">رجوع إلى القائمة</button>
        <div className="min-w-0 grow">
          <h2 className="font-bold truncate" data-thread-name>{t.guest.label}</h2>
          <p className="text-xs text-ink-muted">
            <span data-thread-channel={c.channel_kind}><ChannelIcon kind={c.channel_kind} /> {channelLabel(c.channel_kind)}</span> · {c.unit_name} · <span data-thread-state>{c.unanswered_at ? TAB_LABELS.unanswered : stateText(c.state, c.owner_kind, c.human_reason)}</span> · {ownerText(c.owner_kind, c.owner_name)}{c.is_test ? ` · ${MARKS.test}` : ''}
          </p>
          {c.standby_until && <span className="text-xs text-bronze-text" data-standby-reason="waiting">ينتظر رد الفريق —</span>}
          {c.standby_until && <StandbyCountdown until={c.standby_until} className="text-xs font-semibold text-bronze-text" onEnd={() => window.setTimeout(() => void onChanged(), 12_000)} />}
          {/* H9 fix 3: why the last turn waited or not */}
          {!c.standby_until && c.standby_last?.reason && c.standby_last.reason !== 'tag' && (
            <span className="text-xs text-ink-muted" data-standby-reason={c.standby_last.reason}>
              {c.standby_last.reason === 'waiting' ? (c.standby_last.outcome === 'staff' ? 'انتظر رد الفريق — ردّ الفريق' : 'انتظر رد الفريق ثم ردّ المساعد') : standbyReasonText(c.standby_last.reason)}
            </span>
          )}
        </div>
        <button type="button" className="btn btn-ghost btn-sm inbox-narrow" onClick={onPanel} data-action="open-panel">الضيف</button>
      </header>
      {c.send_failed && !closed && (() => {
        // 30 Nov 2026 (Ahmed): a message of ours did not reach the guest — the reason, the next step, «إعادة الإرسال» when it can work
        const sf = c.send_failed;
        const txt = sendFailureText(sf, c.channel_provider === 'meta');
        const failedMsg = t.messages.find((x) => x.id === sf.message_id);
        return (
          <div className="note-error text-sm flex flex-wrap items-center justify-between gap-2 p-3 border-b border-line" role="alert" data-send-failed-banner={sf.class}>
            <p className="min-w-0"><strong>{SEND_FAILED_LABEL}</strong> — {txt.reason} <span className="text-ink-muted">{txt.next}</span></p>
            {edit && sf.retryable && failedMsg && <button type="button" className="btn btn-ghost btn-sm" onClick={() => void doRetry(failedMsg)} data-action="retry-banner">{ACTIONS.retry}</button>}
          </div>
        );
      })()}
      {c.late_since && !closed && (
        // 27 Dec 2026 (Ahmed): stored long after it was sent and nobody replied since — the team's, never the assistant's
        <p className="note-amber text-sm p-3 border-b border-line" role="status" data-late-banner>
          <strong>{MARKS.late}</strong> — رسالة أرسلها الضيف <span className="num">{riyadhDateTime(c.late_since)}</span> ولم يرد عليها أحد بعدها. المساعد لا يرد عليها، وتنتظر رد الفريق.
        </p>
      )}
      {edit && !closed && (
        <div className="flex flex-wrap gap-2 p-2 border-b border-line" data-tour="inbox-actions" data-actions>
          {!(mine && c.owner_staff_id && c.state === 'human') && <button type="button" className="btn btn-ghost btn-sm" onClick={onTakeOver} data-action="take-over" aria-keyshortcuts="Alt+T">{ACTIONS.take_over}</button>}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onDialog('transfer')} disabled={!t.transfer_units.length} data-action="transfer">{ACTIONS.transfer}</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onDialog('note')} data-action="note">{ACTIONS.note}</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onDialog('close')} data-action="close" aria-keyshortcuts="Alt+C">{ACTIONS.close}</button>
          {t.guest.internal ? <button type="button" className="btn btn-ghost btn-sm" onClick={onNotInternal} data-action="not-internal">{ACTIONS.not_internal}</button>
            : <button type="button" className="btn btn-ghost btn-sm" onClick={() => onDialog('internal')} data-action="internal">{ACTIONS.internal}</button>}
          {!t.guest.blocked && <button type="button" className="btn btn-ghost btn-sm text-error" onClick={() => onDialog('block')} data-action="block">{ACTIONS.block}</button>}
          {c.can_release && <button type="button" className="btn btn-ghost btn-sm" onClick={onRelease} data-action="release" data-tour="inbox-release">{ACTIONS.release}</button>}
          {c.can_pause && <button type="button" className="btn btn-ghost btn-sm" onClick={onPause} data-action="pause">{ACTIONS.pause}</button>}
        </div>
      )}
      {c.lead_since && !closed && (
        <p className="note-amber text-sm p-3 border-b border-line" role="status" data-lead-banner>
          <strong>{TAB_LABELS.leads}</strong> — كتب الضيف طلب حجز ولم يكمله. لا تنتظر المحادثة ردًّا{c.lead_until ? <>، وتبقى في «{TAB_LABELS.leads}» حتى <span className="num">{riyadhDateTime(c.lead_until)}</span></> : null}.
        </p>
      )}
      {c.unanswered_at && !closed && (
        // 1 Jan 2027 (Ahmed): the window closed and nobody had answered — open, no alert; back to the queue or closed by a colleague
        <div className="note-amber text-sm p-3 border-b border-line flex flex-wrap items-center gap-2" role="status" data-unanswered-banner>
          <p className="grow"><strong>{TAB_LABELS.unanswered}</strong> — أُغلقت نافذة الرد قبل أن يجيب أحد{c.unanswered_from ? <>. ينتظر الضيف منذ <span className="num">{riyadhDateTime(c.unanswered_from)}</span></> : null}.</p>
          {edit && c.can_requeue && <button type="button" className="btn btn-ghost btn-sm" onClick={onRequeue} data-action="requeue">{ACTIONS.requeue}</button>}
        </div>
      )}
      {edit && closed && (c.can_reopen || t.guest.internal) && (
        // 1 Jan 2027 (Ahmed): closed by mistake → back as it was; nothing is sent to the guest
        <div className="flex flex-wrap items-center gap-2 p-2 border-b border-line" data-actions-closed>
          {c.can_reopen && !t.guest.internal && <button type="button" className="btn btn-ghost btn-sm" onClick={onReopen} data-action="reopen">{ACTIONS.reopen}</button>}
          {t.guest.internal && <button type="button" className="btn btn-ghost btn-sm" onClick={onNotInternal} data-action="not-internal">{ACTIONS.not_internal}</button>}
        </div>
      )}
      <div className="inbox-scroll" ref={scroller} data-timeline role="log" aria-label="رسائل المحادثة" tabIndex={0} aria-live="polite">
        {items.map((x, k) => {
          if (x.kind === 'event') return <p key={`e${k}`} className="inbox-event" data-event={x.e.kind}>{eventText(x.e, unitNames)} <span className="num">{riyadhDateTime(x.e.at)}</span></p>;
          if (x.kind === 'tpl') {
            return (
              <div key={`t${k}`} className="inbox-bubble is-out is-template" data-template-log={x.i.template}>
                <span className="inbox-chip">{MARKS.template}</span> {TEMPLATE_LABELS[x.i.template] ?? x.i.template}{x.i.ref ? <span className="latin num" dir="ltr"> {x.i.ref}</span> : null}
                <span className="inbox-meta"><span className="num">{riyadhDateTime(x.i.at)}</span> · {statusText({ status: x.i.status, error_code: null }).text}</span>
              </div>
            );
          }
          const m = x.m;
          const out = m.direction === 'out';
          if (m.kind === 'note') {
            return (
              <div key={m.id} className="inbox-note" data-msg={m.id} data-kind="note">
                <span className="inbox-chip is-bronze">{MARKS.note}</span>
                <p className="whitespace-pre-wrap">{m.body}</p>
                <span className="inbox-meta">{m.staff_name ?? ''} · <span className="num">{riyadhDateTime(m.sent_at)}</span></span>
              </div>
            );
          }
          // S13 (Ahmed, 3 Dec 2026): a message the guest unsent — its words and media were erased; only the placeholder stays
          if (m.payload?.unsent_at) {
            return (
              <div key={m.id} className="inbox-bubble is-in" data-msg={m.id} data-author={m.author} data-unsent>
                <p className="text-ink-muted italic">{MARKS.unsent}</p>
                <span className="inbox-meta"><span className="num">{riyadhDateTime(String(m.payload.unsent_at))}</span></span>
              </div>
            );
          }
          const st = statusText(m);
          return (
            <div key={m.id} className={`inbox-bubble ${out ? 'is-out' : 'is-in'} ${m.status === 'pending_approval' ? 'is-draft' : ''}`} data-msg={m.id} data-author={m.author} data-status={m.status}
              data-tour={m.status === 'pending_approval' ? 'inbox-draft' : undefined}>
              {m.late && <span className="inbox-chip is-error" data-late>{MARKS.late}</span>}
              {m.author === 'phone' && <span className="inbox-chip">{MARKS.phone}</span>}
              {m.author === 'phone_auto' && <span className="inbox-chip" data-auto-chip>{MARKS.phone_auto}</span>}
              {m.author === 'assistant' && <span className="inbox-chip" data-assistant-chip>{m.status === 'test' ? MARKS.test : m.status === 'pending_approval' ? 'مسودة المساعد' : 'المساعد'}</span>}
              {m.kind === 'template' && <span className="inbox-chip">{MARKS.template} · {TEMPLATE_LABELS[String(m.payload?.template ?? '')] ?? String(m.payload?.template ?? '')}</span>}
              {m.purged ? <p className="text-ink-muted text-xs">حُذف النص بعد 12 شهرًا.</p> : m.body ? <p className="whitespace-pre-wrap" dir="auto">{m.body}</p> : null}
              {m.media_path && !m.media_purged && (m.kind === 'image' || m.kind === 'audio')
                ? <InlineMedia m={m} onOpen={() => void openMedia(m)} />
                : m.media_path && !m.media_purged && <button type="button" className="btn btn-ghost btn-sm" onClick={() => void openMedia(m)} data-action="media">عرض الوسائط</button>}
              {/* H7: «تفريغ صوتي» (guest text, the 12-month retention), an image's category (nothing read from it), the outcome */}
              {m.transcript && !m.purged && (
                <div className="grid gap-1 border-t border-line pt-1" data-msg-transcript>
                  <span className="inbox-chip w-fit">تفريغ صوتي{m.transcript_seconds ? <> · <span className="num">{Math.max(1, Math.round(m.transcript_seconds))}</span> ث</> : null}</span>
                  <p className="whitespace-pre-wrap" dir="auto">{m.transcript}</p>
                </div>
              )}
              {m.media_category && <span className="inbox-chip w-fit" data-media-category={m.media_category}>{MEDIA_CATEGORY_LABELS[m.media_category] ?? m.media_category}</span>}
              {m.media_status && !['transcribed', 'classified'].includes(m.media_status) && (
                <p className="text-xs text-ink-muted" data-media-status={m.media_status}>{MEDIA_STATUS_LABELS[m.media_status] ?? m.media_status}</p>
              )}
              {(m.media_purged || (!m.media_path && ['image', 'audio', 'video', 'document', 'sticker'].includes(m.kind))) && <p className="text-xs text-ink-muted">{m.media_purged ? MARKS.media_gone : 'وسائط لم تُحفظ'}</p>}
              {m.kind === 'location' && <p className="text-xs text-ink-muted">موقع</p>}
              {m.author === 'assistant' && (m.sources?.length ?? 0) > 0 && (
                <p className="text-xs text-ink-muted border-t border-line pt-1" data-msg-sources>للفريق فقط، لا يصل للضيف — البطاقة المستخدمة: {m.sources!.map((x) => x.title).join('، ')}</p>
              )}
              {(m.translation || translations[m.id]) && <p className="text-xs border-t border-line pt-1" data-msg-translation>الترجمة: {m.translation || translations[m.id]}</p>}
              {needsTranslation(m) && !m.translation && !translations[m.id] && edit && (
                <button type="button" className="inbox-link" onClick={() => void doTranslate(m)} data-action="translate">{ACTIONS.translate}</button>
              )}
              {m.author === 'assistant' && m.status === 'pending_approval' && edit && !closed && (
                <span className="flex flex-wrap gap-2" data-draft-actions>
                  <button type="button" className="btn btn-primary btn-sm" disabled={!!busyDraft} onClick={() => void sendDraft(m)} data-action="draft-send">{busyDraft === m.id && <Spinner />} {DRAFT_ACTIONS.send}</button>
                  <button type="button" className="btn btn-ghost btn-sm" disabled={!!busyDraft} onClick={() => onDraft({ kind: 'edit', m })} data-action="draft-edit">{DRAFT_ACTIONS.edit}</button>
                  <button type="button" className="btn btn-ghost btn-sm" disabled={!!busyDraft} onClick={() => onDraft({ kind: 'reject', m })} data-action="draft-reject">{DRAFT_ACTIONS.reject}</button>
                </span>
              )}
              <span className="inbox-meta">
                {out && m.staff_name ? `${m.staff_name} · ` : ''}<span className="num">{riyadhDateTime(m.sent_at)}</span>
                {m.late && m.stored_at && <span data-late-stored> · وصلت <span className="num">{riyadhDateTime(m.stored_at)}</span></span>}
                {out && <> · <span className={st.tone === 'error' ? 'text-error' : st.tone === 'ok' ? 'text-ok' : ''} data-msg-status>{st.text}</span></>}
              </span>
              {out && m.status === 'failed' && edit && !closed && m.retryable !== false && <button type="button" className="btn btn-ghost btn-sm" onClick={() => void doRetry(m)} data-action="retry">{ACTIONS.retry}</button>}
              {m.author === 'assistant' && ['queued', 'accepted', 'sent', 'delivered', 'read'].includes(m.status) && (flagged.includes(m.id)
                ? <span className="text-xs text-ink-muted" data-flagged>أُبلغ أنه رد خاطئ</span>
                : edit && <button type="button" className="inbox-link" onClick={() => setFlagging(m)} data-action="flag-wrong">إبلاغ: رد خاطئ</button>)}
              {m.author === 'phone' && m.kind === 'text' && sysAdmin && <button type="button" className="inbox-link" onClick={() => setAutoAsk(m)} data-action="phone-auto">{MARKS.phone_auto_save}</button>}
              {!out && edit && m.author === 'guest' && (m.unanswered
                ? <span className="text-xs text-ink-muted" data-unanswered>في «لم أعرف الإجابة»</span>
                : <button type="button" className="inbox-link" onClick={() => onUnanswered(m.id)} data-action="unanswered">{ACTIONS.unanswered}</button>)}
            </div>
          );
        })}
      </div>
      {edit && !closed && <Composer key={c.id} t={t} now={now} composerRef={composerRef} onSent={onChanged} onTemplate={() => onDialog('template')} />}
      {autoAsk && <Confirm open title={MARKS.phone_auto_save} onClose={() => setAutoAsk(null)} busy={autoBusy} confirmLabel="حفظ نصها لهذا الرقم"
        body="استخدمها لرسالة يرسلها تطبيق واتساب للأعمال من الجوال تلقائيًا، مثل رسالة الترحيب أو رسالة الغياب. يُحفظ نصها كما هو لهذا الرقم، وإذا وصلت مرة أخرى بالنص نفسه تظهر «رسالة تلقائية من الجوال»: لا تنتقل المحادثة إلى الفريق، ولا يتوقف المساعد، ولا تُحسب ردًا من الفريق. تُعرض النصوص المحفوظة في «إعدادات المساعد» ويمكن حذفها من هناك."
        onConfirm={() => void doAuto()} />}
      {flagging && <Modal open onClose={() => setFlagging(null)} title="إبلاغ: رد خاطئ" busy={flagBusy} draftKey={`flag:${flagging.id}`}>
        {(
          <div className="grid gap-3" data-flag-form>
            <p className="text-sm text-ink-muted">يُضاف سؤال الضيف إلى «لم أعرف الإجابة» لتصحيح البطاقة، ويصل تنبيه لمدير النظام، ويُحسب في أرقام «التراخيص». لا يتغير أي ترخيص تلقائيًا.</p>
            <Field label="ما الخطأ؟ (ملاحظة داخلية، اختيارية)" id="flag-note">
              <textarea id="flag-note" className="field min-h-20" maxLength={500} value={flagNote} onChange={(e) => setFlagNote(e.target.value)} disabled={flagBusy} data-field="flag-note" />
            </Field>
            <div className="flex justify-end gap-2">
              <CancelButton disabled={flagBusy} />
              <button type="button" className="btn btn-primary" onClick={() => void doFlag()} disabled={flagBusy} data-action="flag-save">{flagBusy && <Spinner />} تسجيل أنه خاطئ</button>
            </div>
          </div>
        )}
      </Modal>}
      {!edit && <p className="p-3 text-xs text-ink-muted border-t border-line">صلاحيتك هنا للعرض فقط.</p>}
      {closed && edit && <p className="p-3 text-xs text-ink-muted border-t border-line" data-closed-note>المحادثة مغلقة. إن كتب الضيف تبدأ محادثة جديدة.</p>}
    </div>
  );
}

function Composer({ t, now, composerRef, onSent, onTemplate }: { t: Thread; now: number; composerRef: React.RefObject<HTMLTextAreaElement | null>; onSent: () => Promise<void>; onTemplate: () => void }) {
  const toast = useToast();
  const c = t.conversation;
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const key = useRef<string | null>(null);
  const [fromSuggestion, setFromSuggestion] = useState(false);
  const [sugs, setSugs] = useState<{ text: string; ok: boolean; reasons: string[] }[] | null>(null);
  const [sugBusy, setSugBusy] = useState(false);
  // S1: Instagram / Messenger — 24 hours, then «Human Agent» (7 days, once approved), then nothing can be sent (no template)
  const meta = c.channel_provider === 'meta';
  const w = meta ? metaWindow(c.window_expires_at, c.human_agent_until, now) : windowState(c.window_expires_at, now);
  async function getSuggestions() {
    if (sugBusy) return;
    setSugBusy(true);
    try {
      const r = await suggest(c.id);
      if (!r.ok) toast(assistError(r.error), 'error');
      else setSugs(r.suggestions ?? []);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setSugBusy(false);
    }
  }
  const blocker = t.guest.blocked ? 'hub_blocked' : !c.sending_enabled ? 'hub_sending_off' : meta && !w.open ? 'hub_window_meta' : null;

  async function go(mode: 'text' | 'held', closeAfter = false) {
    const body = text.trim();
    if (!body || busy) return;
    key.current ??= newKey();
    setBusy(true);
    try {
      const L = c.language === 'en' ? 'en' : 'ar';
      const r = fromSuggestion && mode === 'text' ? await sendSuggestion(c.id, body, key.current, L) : await send(c.id, mode, body, key.current, L);
      if (!r.ok) {
        toast(r.error === 'hub_guard' ? assistError('hub_guard') : sendError(r.error ?? r.results?.find((x) => x.status === 'failed')?.error_code), 'error');
      } else {
        // 30 Nov 2026: «إرسال وإغلاق» — the reply reached YCloud, then the conversation closes (a later guest message opens a new one)
        let closedNow = false;
        if (closeAfter && mode === 'text' && (r.results ?? []).every((x) => x.status !== 'failed')) {
          try {
            closedNow = (await close(c.id)).ok;
          } catch (e) {
            toast(`أُرسل الرد، لكن تعذّر إغلاق المحادثة: ${(e as Error).message}`, 'error');
          }
        }
        toast(mode === 'held' ? 'أُرسل قالب «لدى الفريق رد»، ويُرسل ردك عندما يكتب الضيف.' : r.existing ? 'أُرسل هذا الرد من قبل.' : closedNow ? 'أُرسل الرد وأُغلقت المحادثة.' : 'أُرسل الرد.');
        setText('');
        key.current = null;
        setFromSuggestion(false);
        setSugs(null);
        setVersion((v) => v + 1);
      }
      await onSent();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <DirtyScope version={version} draftKey={`inbox:${c.id}`} className="border-t border-line p-3 grid gap-2" data-composer data-window-open={w.open ? 'yes' : 'no'} data-tour="inbox-composer">
      <p className={`text-xs ${w.open ? 'text-ink-muted' : 'text-error'}`} data-window>{w.text}</p>
      {blocker && <p className="note-amber text-xs" role="note" data-blocker={blocker}>{sendError(blocker)}</p>}
      <label className="sr-only" htmlFor={`reply-${c.id}`}>الرد</label>
      <textarea id={`reply-${c.id}`} ref={composerRef} className="field" rows={3} maxLength={meta ? 1000 : 4096} value={text} disabled={busy || !!blocker}
        placeholder={w.open ? 'اكتب ردك…' : 'اكتب ردك؛ يُرسل عندما يكتب الضيف'} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void go(w.open ? 'text' : 'held'); } }} data-reply aria-keyshortcuts="Alt+R" />
      {sugs && (
        <ul className="grid gap-1" data-suggestions>
          {sugs.length === 0 && <li className="text-xs text-ink-muted">لا اقتراحات من المعرفة لهذا السؤال.</li>}
          {sugs.map((x, i) => (
            <li key={i} className="inbox-note flex flex-wrap items-start justify-between gap-2" data-suggestion={i} data-suggestion-ok={x.ok ? 'yes' : 'no'}>
              <span className="whitespace-pre-wrap min-w-0" dir="auto">{x.text}</span>
              {x.ok
                ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setText(x.text); setFromSuggestion(true); }} data-action="suggestion-use">استخدام</button>
                : <span className="text-xs text-error">لا يجتاز قواعد الرد</span>}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {w.open && <button type="button" className="btn btn-ghost btn-sm" onClick={() => void getSuggestions()} disabled={busy || sugBusy || !!blocker} data-action="suggestions" data-tour="inbox-suggestions">{sugBusy && <Spinner />} {ACTIONS.suggestions}</button>}
        {!meta && <button type="button" className="btn btn-ghost btn-sm" onClick={onTemplate} disabled={busy || !!blocker} data-action="template">{ACTIONS.template}</button>}
        {w.open
          ? <>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void go('text', true)} disabled={busy || !!blocker || !text.trim()} data-action="send-close" data-tour="inbox-send-close">{ACTIONS.send_close}</button>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => void go('text')} disabled={busy || !!blocker || !text.trim()} data-action="send">{busy && <Spinner />} {ACTIONS.send}</button>
            </>
          : <button type="button" className="btn btn-primary btn-sm" onClick={() => void go('held')} disabled={busy || !!blocker || !text.trim() || !c.templates_approved.length} data-action="held">{busy && <Spinner />} {ACTIONS.held}</button>}
      </div>
    </DirtyScope>
  );
}

/** «إرسال قالب» (1 Dec 2026 — Ahmed): the conversation's template picker. hub_reply_ready (after the 24-hour window) and the
 *  two Utility templates Meta approved on 30 Nov 2026 — request_follow_up, payment_received — on this number only, in the
 *  languages approved for it. {{1}} is prefilled with the guest's first name; the language follows the guest's; staff fill the
 *  rest and read the preview (the body as the guest receives it) before sending; payment_received needs «تم التحقق من وصول
 *  التحويل». The server checks every value again (public.hub_send_template). */
function TemplateDialog({ open, t, onClose, onDone }: { open: boolean; t: Thread; onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const c = t.conversation;
  const approved = c.templates_approved;
  const windowOpen = windowState(c.window_expires_at, Date.now()).open;
  const [opts, setOpts] = useState<TemplateOptions | null>(null);
  const [optsErr, setOptsErr] = useState<string | null>(null);
  const [name, setName] = useState<'hub_reply_ready' | PickerTemplate>(windowOpen ? 'request_follow_up' : 'hub_reply_ready');
  const [lang, setLang] = useState<'ar' | 'en'>(c.language === 'en' ? 'en' : 'ar');
  const [vals, setVals] = useState<Record<string, string>>({});
  const [touched, setTouched] = useState(false);
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const key = useRef<string | null>(null);
  useEffect(() => {
    if (!open) return;
    let live = true;
    // every opening starts clean, on the conversation shown now
    setName(windowOpen ? 'request_follow_up' : 'hub_reply_ready');
    setLang(c.language === 'en' ? 'en' : 'ar');
    setVals({});
    setTouched(false);
    setVerified(false);
    setOpts(null);
    key.current = null;
    setOptsErr(null);
    templateOptions(c.id).then((o) => {
      if (!live) return;
      setOpts(o);
      setLang(o.language);
      setVals((v) => ({ first_name: o.first_name ?? '', ...v }));
    }).catch((e) => live && setOptsErr((e as Error).message));
    return () => { live = false; };
  }, [open, c.id]);
  const picked = name === 'hub_reply_ready' ? null : opts?.templates.find((x) => x.name === name) ?? null;
  const langs = (n: typeof name): ('ar' | 'en')[] => (n === 'hub_reply_ready' ? (approved as ('ar' | 'en')[]) : (['ar', 'en'] as const).filter((l) => opts?.templates.find((x) => x.name === n)?.languages[l]?.shape_ok));
  const usable = (n: typeof name) => (n === 'hub_reply_ready' ? !windowOpen && approved.length > 0 : langs(n).length > 0);
  // the language: the guest's when approved for this template, else the other one
  const L: 'ar' | 'en' = langs(name).includes(lang) ? lang : langs(name)[0] ?? lang;
  const replyName = c.unit_kind === 'branch' ? (L === 'en' ? `Armada Residence – ${c.branch === 'shafa-road' ? 'Shafa Road' : 'Airport Road'}` : `أرمادا ريزيدنس – ${BRANCH_NAMES[c.branch] ?? ''}`) : c.unit_name;
  const errors = picked ? picked.spec.params.map((p) => templateParamError(p, vals[p.key] ?? '')) : [];
  const body = name === 'hub_reply_ready'
    ? (tplDefs as unknown as { hub_reply_ready: Record<'ar' | 'en', { body: string }> }).hub_reply_ready[L].body.replace('{{1}}', replyName)
    : (picked?.languages[L]?.body ?? '').replace(/\{\{(\d)\}\}/g, (_, d: string) => {
      const p = picked?.spec.params[Number(d) - 1];
      const v = p ? templateParamValue(vals[p.key] ?? '') : '';
      return v || `[${p ? TEMPLATE_PARAM_LABELS[p.key]?.label ?? p.key : d}]`;
    });
  const needsCheck = !!picked?.spec.verified;
  const ready = usable(name) && (!picked || (errors.every((e) => !e) && (!needsCheck || verified)));
  async function go() {
    if (picked && errors.some((e) => e)) {
      setTouched(true);
      document.querySelector<HTMLInputElement>('[data-template-dialog] [aria-invalid="true"]')?.focus();
      return;
    }
    if (!ready) return;
    key.current ??= newKey();
    setBusy(true);
    try {
      const r = picked
        ? await sendStaffTemplate(c.id, picked.name, picked.spec.params.map((p) => templateParamValue(vals[p.key] ?? '')), L, key.current, verified)
        : await send(c.id, 'template', null, key.current, L);
      if (!r.ok) toast(sendError(r.error ?? r.results?.[0]?.error_code), 'error');
      else {
        toast('أُرسل القالب.');
        key.current = null;
        await onDone();
      }
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }
  const choices: { key: typeof name; label: string; note: string }[] = [
    { key: 'request_follow_up', label: TEMPLATE_LABELS.request_follow_up, note: 'اعتذار عن التأخر في الرد على طلب الضيف، ودعوة للرد ليتابع معه الاستقبال.' },
    { key: 'payment_received', label: TEMPLATE_LABELS.payment_received, note: 'تأكيد وصول مبلغ لحجز أو عقد — بعد التحقق من وصول التحويل فقط.' },
    { key: 'hub_reply_ready', label: TEMPLATE_LABELS.hub_reply_ready, note: 'يُرسل بعد انتهاء نافذة الرد ليدعو الضيف إلى متابعة المحادثة.' },
  ];
  return (
    <Modal open={open} onClose={onClose} title={ACTIONS.template} busy={busy}>
      <div className="grid gap-3" data-template-dialog data-dirty-version={opts ? 1 : 0}>
        <ErrorBox error={optsErr} />
        <div className="grid gap-1" role="radiogroup" aria-label="القالب">
          {choices.map((x) => {
            const ok = name === x.key || (opts ? usable(x.key) : x.key === 'hub_reply_ready' && usable(x.key));
            const why = x.key === 'hub_reply_ready' && windowOpen ? ' (نافذة الرد مفتوحة)' : !ok ? ' (غير معتمد على هذا الرقم)' : '';
            return (
              <label key={x.key} className={`flex items-start gap-2 rounded border border-line p-2 ${ok ? '' : 'opacity-60'}`} data-template-choice={x.key}>
                <input type="radio" name="tpl" checked={name === x.key} disabled={busy || !ok} onChange={() => { setName(x.key); setTouched(false); setVerified(false); }} />
                <span className="grid">
                  <span className="text-sm font-semibold">{x.label}<span className="font-normal text-ink-muted">{why}</span> <span className="latin text-xs text-ink-muted" dir="ltr">{x.key}</span></span>
                  <span className="text-xs text-ink-muted">{x.note}</span>
                </span>
              </label>
            );
          })}
        </div>
        <div className="segmented w-fit" role="radiogroup" aria-label="لغة القالب">
          {(['ar', 'en'] as const).map((l) => (
            <button key={l} type="button" role="radio" aria-checked={L === l} className={`seg ${L === l ? 'is-on' : ''}`} disabled={!langs(name).includes(l) || busy} onClick={() => setLang(l)} data-lang={l}>
              {l === 'ar' ? 'العربية' : 'الإنجليزية'}{langs(name).includes(l) ? '' : ' (غير معتمد)'}
            </button>
          ))}
        </div>
        {picked && picked.spec.params.map((p, i) => {
          const id = `tpl-${p.key}`;
          const err = touched || (vals[p.key] ?? '') !== '' ? errors[i] : null;
          const lab = TEMPLATE_PARAM_LABELS[p.key] ?? { label: p.key };
          return (
            <Field key={p.key} label={lab.label} id={id} hint={err ? undefined : lab.hint}>
              <input id={id} className="input" value={vals[p.key] ?? ''} maxLength={p.max + 10} disabled={busy}
                dir={p.key === 'amount' || p.key === 'ref' ? 'ltr' : 'auto'} inputMode={p.key === 'amount' ? 'numeric' : undefined}
                aria-invalid={err ? 'true' : undefined} aria-describedby={err ? `${id}-err` : undefined}
                onChange={(e) => setVals((v) => ({ ...v, [p.key]: e.target.value }))} onBlur={() => setTouched(true)} data-template-param={p.key} />
              {err && <p id={`${id}-err`} className="text-xs text-error mt-1">{err}</p>}
            </Field>
          );
        })}
        <div className="grid gap-1">
          <span className="text-xs text-ink-muted">معاينة ما يصل للضيف</span>
          <blockquote className="inbox-note whitespace-pre-wrap" dir={L === 'en' ? 'ltr' : 'rtl'} data-template-preview>{body}</blockquote>
        </div>
        {needsCheck && (
          <label className="flex items-center gap-2 text-sm" data-template-verified>
            <input type="checkbox" checked={verified} disabled={busy} onChange={(e) => setVerified(e.target.checked)} />
            تم التحقق من وصول التحويل
          </label>
        )}
        <div className="flex justify-end gap-2">
          <CancelButton disabled={busy} />
          <button type="button" className="btn btn-primary" onClick={() => void go()} disabled={busy || !ready && !(picked && errors.some((e) => e))} data-action="template-send" data-autofocus>{busy && <Spinner />} إرسال القالب</button>
        </div>
      </div>
    </Modal>
  );
}

function TransferDialog({ open, t, onClose, onDone }: { open: boolean; t: Thread; onClose: () => void; onDone: () => Promise<void> }) {
  const [unit, setUnit] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function go() {
    if (!unit) return setErr('اختر الوحدة.');
    if (note.trim().length < 2) return setErr('اكتب ملاحظة للفريق الآخر.');
    setBusy(true);
    try {
      await transfer(t.conversation.id, unit, note.trim());
      setBusy(false);
      await onDone();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <Modal open={open} onClose={onClose} title={ACTIONS.transfer} busy={busy} draftKey={`inbox-transfer:${t.conversation.id}`}>
      <div className="grid gap-3" data-transfer-dialog>
        <p className="text-sm text-ink-muted">تنتقل المحادثة إلى فريق الوحدة الأخرى، ويبقى الضيف يراسل الرقم نفسه.</p>
        <Field label="إلى الوحدة" id="tr-unit">
          <select id="tr-unit" className="field" value={unit} onChange={(e) => setUnit(e.target.value)} disabled={busy}>
            <option value="">اختر الوحدة</option>
            {t.transfer_units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </Field>
        <Field label="ملاحظة للفريق (مطلوبة)" id="tr-note">
          <textarea id="tr-note" className="field" rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} disabled={busy} />
        </Field>
        {err && <p className="text-sm media-err" role="alert">{err}</p>}
        <div className="flex justify-end gap-2">
          <CancelButton disabled={busy} />
          <button type="button" className="btn btn-primary" onClick={() => void go()} disabled={busy} data-action="transfer-go">{busy && <Spinner />} {ACTIONS.transfer}</button>
        </div>
      </div>
    </Modal>
  );
}

function NoteDialog({ open, id, onClose, onDone }: { open: boolean; id: string; onClose: () => void; onDone: () => Promise<void> }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function go() {
    if (!text.trim()) return setErr('اكتب الملاحظة.');
    setBusy(true);
    try {
      await addNote(id, text.trim());
      setText('');
      setBusy(false);
      await onDone();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <Modal open={open} onClose={onClose} title={ACTIONS.note} busy={busy} draftKey={`inbox-note:${id}`}>
      <div className="grid gap-3" data-note-dialog>
        <p className="text-sm text-ink-muted">{MARKS.note}.</p>
        <Field label="الملاحظة" id="note-text">
          <textarea id="note-text" className="field" rows={4} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} disabled={busy} />
        </Field>
        {err && <p className="text-sm media-err" role="alert">{err}</p>}
        <div className="flex justify-end gap-2">
          <CancelButton disabled={busy} />
          <button type="button" className="btn btn-primary" onClick={() => void go()} disabled={busy} data-action="note-save">{busy && <Spinner />} حفظ الملاحظة</button>
        </div>
      </div>
    </Modal>
  );
}

/** S1: the channel's mark beside its name (decorative — the name is the label) */
function ChannelIcon({ kind }: { kind: string }) {
  const d = kind === 'instagram'
    ? 'M7 3h10a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4Zm5 5a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm5.5-1.5h.01'
    : kind === 'messenger'
      ? 'M12 3C7 3 3 6.7 3 11.3c0 2.6 1.3 4.9 3.3 6.4V21l3-1.7c.9.3 1.8.4 2.7.4 5 0 9-3.7 9-8.3S17 3 12 3Zm-4 10 3-3.2 2 2 3-3.2'
      : 'M12 3a9 9 0 0 0-7.8 13.5L3 21l4.6-1.2A9 9 0 1 0 12 3Zm-3 5.5c.3 2.6 3.3 5.6 6 6';
  return <svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="inline-block align-[-1px]"><path d={d} /></svg>;
}

function GuestPanel({ t, edit, onBack, onOpen, onAssign }: { t: Thread; edit: boolean; onBack: () => void; onOpen: (id: string) => void; onAssign: (staff: string) => void }) {
  const g = t.guest;
  const c = t.conversation;
  const [owner, setOwner] = useState(c.owner_staff_id ?? '');
  useEffect(() => setOwner(c.owner_staff_id ?? ''), [c.owner_staff_id]);
  // S6 (Ahmed, 25 Nov 2026): «حذف بيانات المحادثات» — the system admin only (the RPC decides); bookings and requests stay
  const toast = useToast();
  const sysAdmin = useSession().me?.role === 'admin';
  const [delAsk, setDelAsk] = useState(false);
  const [delBusy, setDelBusy] = useState(false);
  async function doDelete() {
    setDelBusy(true);
    try {
      // S3: never a silent press — no answer in 20 s is an error on the screen
      const r = await withTimeout(dataDelete(g.id));
      if (!r.ok) toast(sendError(r.error), 'error');
      else {
        setDelAsk(false);
        toast(r.notified === 'failed' ? 'حُذفت بيانات المحادثات، لكن تعذّر إبلاغ الضيف.' : r.notified ? 'حُذفت بيانات المحادثات وأُبلغ الضيف.' : 'حُذفت بيانات المحادثات. نافذة الرد مغلقة، فلم يُرسل شيء للضيف.');
      }
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setDelBusy(false);
    }
  }
  return (
    <div className="grid gap-4 p-3" data-guest-panel>
      <Confirm open={delAsk} title="حذف بيانات المحادثات" danger busy={delBusy} onClose={() => setDelAsk(false)} confirmLabel="حذف بيانات المحادثات" onConfirm={() => void doDelete()}>
        <p>تُحذف نصوص كل محادثات هذا الضيف ووسائطها على كل القنوات، ولا يمكن استرجاعها. تبقى الحجوزات والطلبات كما هي، ويُبلغ الضيف إذا كانت نافذة الرد مفتوحة.</p>
      </Confirm>
      <button type="button" className="btn btn-ghost btn-sm justify-self-start inbox-narrow" onClick={onBack} data-action="back-thread">رجوع إلى المحادثة</button>
      <section className="grid gap-1">
        <h2 className="font-bold">{g.label}</h2>
        <dl className="inbox-dl text-sm">
          <dt>الجوال</dt><dd className="latin num" dir="ltr">{g.phone ?? '—'}</dd>
          {g.wa_name && g.name && <><dt>اسم واتساب</dt><dd dir="auto">{g.wa_name}</dd></>}
          <dt>اللغة</dt><dd data-guest-language>{c.guest_language === 'ms' ? 'الماليزية' : c.guest_language === 'id' ? 'الإندونيسية' : (c.language ?? g.language) === 'en' ? 'الإنجليزية' : 'العربية'}</dd>
          <dt>إياب</dt><dd>{g.member ? 'عضو' : 'ليس عضوًا'}</dd>
          <dt>الموافقة</dt><dd>{g.consent === 'granted' ? 'موافق' : g.consent === 'withdrawn' ? 'سحب الموافقة' : 'بلا موافقة'}</dd>
          <dt>رسائل العروض</dt><dd>{g.opted_out ? 'أوقفها' : g.marketing_hold ? 'معلّقة مؤقتًا' : 'تصله'}</dd>
          <dt>الإقامات</dt><dd className="num">{g.stays}{g.stays ? ' · ضيف عائد' : ''}</dd>
          <dt>آخر إقامة</dt><dd className="num">{g.last_stay ? shortDate(g.last_stay) : '—'}</dd>
          {g.internal && <><dt>نوع الرقم</dt><dd data-internal>{ACTIONS.internal}</dd></>}
          {g.blocked && <><dt>الرقم</dt><dd className="text-error" data-blocked>محظور</dd></>}
        </dl>
        {sysAdmin && <button type="button" className="btn btn-ghost btn-sm text-error justify-self-start" onClick={() => setDelAsk(true)} data-action="data-delete">حذف بيانات المحادثات</button>}
      </section>
      {c.referral && (
        <section className="grid gap-1" data-referral>
          <h3 className="label">جاء من إعلان</h3>
          <p className="text-sm" dir="auto">{c.referral.headline ?? c.referral.source_type ?? 'إعلان'}</p>
        </section>
      )}
      <section className="grid gap-1">
        <h3 className="label">الحجوزات</h3>
        {!g.bookings.length ? <p className="text-sm text-ink-muted">لا حجوزات تظهر لك.</p> : (
          <ul className="grid gap-1 text-sm" data-guest-bookings>
            {g.bookings.map((b) => (
              <li key={b.id} className="flex flex-wrap gap-x-2">
                <a className="link latin num" dir="ltr" href={`bookings?ref=${encodeURIComponent(b.ref)}`}>{b.ref}</a>
                <span>{STATUS_LABELS[b.status] ?? b.status}</span>
                <span>{BRANCH_NAMES[b.branch] ?? b.branch}</span>
                <span className="num">{shortDate(b.check_in)} ← {shortDate(b.check_out)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      {(g.tags.length > 0 || g.notes) && (
        <section className="grid gap-1">
          <h3 className="label">وسوم وملاحظات العميل</h3>
          {g.tags.length > 0 && <p className="text-sm">{g.tags.join('، ')}</p>}
          {g.notes && <p className="text-sm whitespace-pre-wrap">{g.notes}</p>}
        </section>
      )}
      {edit && c.state !== 'closed' && t.team.length > 0 && (
        <section className="grid gap-1" data-assign>
          <label className="label" htmlFor="inbox-owner">المسؤول عن المحادثة</label>
          <div className="flex gap-2">
            <select id="inbox-owner" className="field" value={owner} onChange={(e) => setOwner(e.target.value)} data-no-dirty>
              <option value="">اختر</option>
              {t.team.map((m) => <option key={m.staff_id} value={m.staff_id}>{m.full_name}</option>)}
            </select>
            <button type="button" className="btn btn-ghost btn-sm" disabled={!owner || owner === c.owner_staff_id} onClick={() => onAssign(owner)} data-action="assign">إسناد</button>
          </div>
        </section>
      )}
      {t.episodes.length > 0 && (
        <section className="grid gap-1">
          <h3 className="label">محادثات سابقة</h3>
          <ul className="grid gap-1 text-sm" data-episodes>
            {t.episodes.map((e) => (
              <li key={e.id}><button type="button" className="inbox-link" onClick={() => onOpen(e.id)}>{e.unit_name} · {STATE_LABELS[e.state]} · <span className="num">{shortDate(e.created_at.slice(0, 10))}</span></button></li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** «تعديل ثم إرسال» (H5): the draft's text edited by the staff member, then the same compare-and-set and send */
function DraftEditDialog({ open, m, onClose, onDone }: { open: boolean; m: Msg | null; onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const [text, setText] = useState(m?.body ?? '');
  const [busy, setBusy] = useState(false);
  useEffect(() => setText(m?.body ?? ''), [m?.id]);
  async function go() {
    if (!m || !text.trim()) return;
    setBusy(true);
    try {
      const r = await approve(m.id, text.trim());
      if (!r.ok) toast(sendError(r.error ?? r.results?.[0]?.error_code), 'error');
      else {
        toast(r.existing ? 'هذه المسودة أُرسلت أو تجاوزتها رسالة أحدث.' : 'أُرسل الرد بعد تعديله.');
        setBusy(false);
        await onDone();
        return;
      }
    } catch (e) {
      toast((e as Error).message, 'error');
    }
    setBusy(false);
  }
  return (
    <Modal open={open} onClose={onClose} title={DRAFT_ACTIONS.edit} busy={busy} draftKey={m ? `inbox-draft-edit:${m.id}` : undefined}>
      <div className="grid gap-3" data-draft-edit-dialog>
        <p className="text-sm text-ink-muted">عدّل رد المساعد ثم أرسله. يُرسل باسم الفرع من الرقم نفسه.</p>
        <Field label="الرد" id="draft-edit-text">
          <textarea id="draft-edit-text" className="field" rows={5} maxLength={4096} value={text} onChange={(e) => setText(e.target.value)} disabled={busy} dir="auto" />
        </Field>
        <div className="flex justify-end gap-2">
          <CancelButton disabled={busy} />
          <button type="button" className="btn btn-primary" onClick={() => void go()} disabled={busy || !text.trim()} data-action="draft-edit-send">{busy && <Spinner />} {ACTIONS.send}</button>
        </div>
      </div>
    </Modal>
  );
}

/** «رفض» (copy.md §6): a reason from the short list + an optional note; the conversation goes to the staff member */
function DraftRejectDialog({ open, m, onClose, onDone }: { open: boolean; m: Msg | null; onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const [reason, setReason] = useState<RejectReason | ''>('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setReason('');
    setNote('');
    setErr(null);
  }, [m?.id]);
  async function go() {
    if (!m) return;
    if (!reason) return setErr('اختر سبب الرفض.');
    setBusy(true);
    try {
      await reject(m.id, reason, note.trim() || null);
      toast('رُفضت المسودة، والمحادثة معك الآن.');
      setBusy(false);
      await onDone();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <Modal open={open} onClose={onClose} title={DRAFT_ACTIONS.reject} busy={busy} draftKey={m ? `inbox-draft-reject:${m.id}` : undefined}>
      <div className="grid gap-3" data-draft-reject-dialog>
        <fieldset className="grid gap-1">
          <legend className="label">سبب الرفض</legend>
          {REJECT_REASONS.map((r) => (
            <label key={r.key} className="flex items-center gap-2 min-h-8 text-sm">
              <input type="radio" name="draft-reason" className="size-4 accent-bronze-deep" checked={reason === r.key} onChange={() => setReason(r.key)} disabled={busy} data-reject-reason={r.key} />
              {r.label}
            </label>
          ))}
        </fieldset>
        <Field label="ملاحظة (اختيارية، لا تصل للضيف)" id="draft-reject-note">
          <textarea id="draft-reject-note" className="field" rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} disabled={busy} />
        </Field>
        {err && <p className="text-sm media-err" role="alert">{err}</p>}
        <div className="flex justify-end gap-2">
          <CancelButton disabled={busy} />
          <button type="button" className="btn btn-primary" onClick={() => void go()} disabled={busy} data-action="draft-reject-go">{busy && <Spinner />} {DRAFT_ACTIONS.reject}</button>
        </div>
      </div>
    </Modal>
  );
}

/** H7: an image or a voice note shown in the thread — a 5-minute signed link of hub-media (the unit's RLS decides), loaded
 *  when the bubble mounts; the image opens the viewer */
function InlineMedia({ m, onOpen }: { m: Msg; onOpen: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    mediaUrl(m.media_path!).then((u) => live && setUrl(u)).catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [m.media_path]);
  if (failed) return <button type="button" className="btn btn-ghost btn-sm" onClick={onOpen} data-action="media">عرض الوسائط</button>;
  if (!url) return <p className="text-xs text-ink-muted" data-media-loading>جارٍ تحميل الوسائط…</p>;
  if (m.kind === 'audio') return <audio src={url} controls preload="metadata" className="w-full max-w-xs" data-inline-audio aria-label="رسالة صوتية من الضيف" />;
  return (
    <button type="button" className="inbox-media-thumb" onClick={onOpen} data-inline-image aria-label="فتح الصورة">
      <img src={url} alt="صورة أرسلها الضيف" className="max-h-56 max-w-full rounded" loading="lazy" />
    </button>
  );
}

/** «وضع الاستعداد»: «المساعد يرد بعد m:ss», counting down each second; gone at 0:00 (the reply arrives through Realtime) */
function StandbyCountdown({ until, className, onEnd }: { until: string; className?: string; onEnd?: () => void }) {
  const end = Date.parse(until);
  const [left, setLeft] = useState(() => end - Date.now());
  useEffect(() => {
    setLeft(end - Date.now());
    const i = window.setInterval(() => {
      const l = end - Date.now();
      setLeft(l);
      if (l <= 0) {
        window.clearInterval(i);
        onEnd?.();
      }
    }, 1000);
    return () => window.clearInterval(i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [end]);
  if (!Number.isFinite(end) || left <= 0) return null;
  return <span className={className} role="timer" aria-live="off" data-standby>{standbyText(left)}</span>;
}
