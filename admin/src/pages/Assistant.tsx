// «إعدادات المساعد» — Guest Hub «مركز الضيوف», session H1 (13 Nov 2026; docs/guest-hub/GUEST-HUB-SPEC.md §5.6 items 1,
// 2 «الفريق» and «المفاتيح», 3, 6 and 9; DECISIONS.md 2026-11-13 «Guest Hub H1 — foundations»). The shell of the
// assistant's settings, before any assistant exists:
//   - «الوحدات»: the four units (the lobby café and the rooftop shown «مخفية»), their channel (the number, its WABA,
//     «تحقق من القناة» — YCloud read through hub-admin: quality and messaging limit), each unit's team («تعديل الفريق»,
//     the shared Modal and its dirty guard) and its mode (off · test · shadow · licensed) with what it still lacks —
//     every mode but «متوقف» is refused by the server in H1, and the page says so before asking it;
//   - «المفاتيح العامة»: «المساعد يعمل» (refused until the engine exists) and «تخزين المحادثات» (may be switched on
//     since H2, 13 Nov 2026 — off until Ahmed switches it), with the same note;
//   - «استقبال واتساب» (H2): the events of the one YCloud webhook and, for the system admin only, «تحديث أحداث
//     الاستقبال» (hub-admin update_webhook_events: adds the echo and quality events, never removes one);
//   - «قوالب واتساب»: «تحديث حالة القوالب» (YCloud read) and the table of hub_templates;
//   - «ملخص الصباح»: the recipients of the morning summary (scope hub_summary) — an address is active only once its
//     mailbox filter is confirmed (CLAUDE.md §8); a page-level form with its own «حفظ»;
//   - «التنبيهات»: the open alerts of hub_alerts (none in H1).
//   - «الميزانية» (H5, 14 Nov 2026): the daily and monthly budget (USD) and the alert percentage — the system admin edits
//     them —, spent today and this month by unit and by layer, the model prices with the date they were read, and the
//     Claude API credit state; the gates of each mode («تجربة» first; «بموافقة الفريق» waits for the test lab of H6).
// H6 (14 Nov 2026): the page is in tabs (?tab=) — «الإعدادات» (all of the above), «الشخصية», «التراخيص», «مختبر الاختبار»
// and «المحاكي» (pages/AssistantLab.tsx). «بموافقة الفريق» and «يرد تلقائيًا» may now be chosen with assistant: edit once
// the unit's latest full test-lab run has no failing question but a known gap (the server checks it).
// Every change is one audited batch with the 30 s «تراجع» toast (the YCloud reads mirror YCloud and are not undone).
// assistant: view sees everything read-only; edit changes it; the channels, templates, switches and recipients need
// every branch (a single-branch editor sees its branch's units only).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { LabPanel, LicencesPanel, PersonaPanel, SimulatorPanel } from './AssistantLab';
import { SocialPanel } from './AssistantSocial';
import { phoneAutoList, phoneAutoRemove, type PhoneAutoRow } from '../lib/lab';
import type { CreditHold, GateCode, Persona } from '../lib/hub';
import * as api from '../lib/api';
import { BRANCH_NAMES, ROLE_LABELS, riyadhDateTime, west } from '../lib/format';
import {
  ALERT_LABELS, CATEGORY_LABELS, ESCALATION_WHY, EMAIL_RE, KIND_LABELS, LANGUAGE_LABELS, LAYER_LABELS, MODEL_LABELS, MODES, MODE_LABELS, NOT_YET, SOURCE_LABELS, STATUS_LABELS, SWITCHES,
  WEBHOOK_EVENTS, budgetLine, budgetOverview, creditRelease, creditStatus, eligible, gateText, gatesOf, usd, type BudgetOverview,
  MEDIA_SWITCHES, mediaSet, minutesOf, channelSendingSet, membersSet, modeSet, overview, phoneText, qualityText, readWebhookEvents, recipientsSet, refreshTemplates, settingSet, templateStatus, unitSave, updateWebhookEvents, verifyChannel, verifyError,
  webhookError, webhookStatus, type HubOverview, type HubUnit, type UnitMode, type WebhookStatus,
} from '../lib/hub';
import { CancelButton, Confirm, DirtyScope, ErrorBox, Field, Loading, Modal, Spinner, useToast } from '../components/ui';
import { sendRefusalText } from '../lib/team';
import { alertAck, sendLimitStatus, type LimitStatus } from '../lib/hub';

type Row = { id?: string; email: string; active: boolean; filter_confirmed: boolean };
type Tab = 'settings' | 'persona' | 'licences' | 'lab' | 'sim' | 'social';
const TABS: { key: Tab; label: string }[] = [
  { key: 'settings', label: 'الإعدادات' },
  { key: 'persona', label: 'الشخصية' },
  { key: 'licences', label: 'التراخيص' },
  { key: 'lab', label: 'مختبر الاختبار' },
  { key: 'sim', label: 'المحاكي' },
  // S1 (25 Nov 2026): Instagram and Messenger, the test accounts, the data deletion requests
  { key: 'social', label: 'السوشيال' },
];

export default function Assistant() {
  const toast = useToast();
  const [o, setO] = useState<HubOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [team, setTeam] = useState<HubUnit | null>(null);
  const [naming, setNaming] = useState<HubUnit | null>(null);
  const [blocked, setBlocked] = useState<{ title: string; gates: string[] } | null>(null);
  const [formBusy, setFormBusy] = useState(false);
  const [hook, setHook] = useState<WebhookStatus | null>(null);
  // H6 gaps: the texts the WhatsApp Business app sends by itself, per number («رسالة تلقائية من الجوال»)
  const [autos, setAutos] = useState<{ can_edit: boolean; rows: PhoneAutoRow[] } | null>(null);
  const [autoDel, setAutoDel] = useState<PhoneAutoRow | null>(null);
  // H7: switching «الفويس» / «الصور» on asks first (the system admin, after a test in «المحاكي»)
  const [mediaOn, setMediaOn] = useState<{ u: HubUnit; k: 'voice' | 'images' } | null>(null);
  const readOnce = useRef(false);
  const [params, setParams] = useSearchParams();
  const tab = (TABS.some((t) => t.key === params.get('tab')) ? params.get('tab') : 'settings') as Tab;
  const setTab = (t: Tab) => {
    const p = new URLSearchParams(params);
    if (t === 'settings') p.delete('tab');
    else p.set('tab', t);
    setParams(p, { replace: true });
  };
  // the persona being edited in «الشخصية», for «المحاكي» (an unsaved persona may be tried there)
  const [editingPersona, setEditingPersona] = useState<Record<string, Persona>>({});
  const onEditing = useCallback((unit: string, p: Persona) => setEditingPersona((x) => (x[unit] === p ? x : { ...x, [unit]: p })), []);

  const load = async () => {
    try {
      setError(null);
      const ov = await overview();
      setO(ov);
      // H3: the events as YCloud has them (a GET, recorded) — for those who may read YCloud; the others see the record
      if (ov.can_edit && ov.all_branches && !readOnce.current) {
        readOnce.current = true;
        await readWebhookEvents().catch(() => null);
      }
      // the webhook's events: shown when the server answers (an older server without the RPC simply hides the card)
      setHook(await webhookStatus().catch(() => null));
      setAutos(await phoneAutoList().catch(() => null));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    load();
  }, []);

  const edit = !!o?.can_edit;
  const global = edit && !!o?.all_branches;

  /** after a saved change: reload and offer «تراجع» */
  async function after(batch: string, label: string) {
    toast.undo(label, async () => {
      await api.revertBatch(batch);
      await load();
    });
    await load();
  }

  async function setMode(u: HubUnit, mode: UnitMode) {
    if (mode === u.mode) return;
    // the gates of that mode: «تجربة» first; «بموافقة الفريق» / «يرد تلقائيًا» also need the test lab (H6). Any user with
    // assistant: edit chooses the mode (Ahmed's H6 brief, 14 Nov 2026)
    const gates: string[] = mode === 'test' ? u.gates : (u.gates_shadow ?? u.gates);
    if (mode !== 'off' && gates.length) {
      setBlocked({ title: `لا يُشغَّل المساعد في ${u.name_ar} الآن`, gates });
      return;
    }
    setBusy(`mode:${u.id}`);
    try {
      const r = await modeSet(u.id, mode);
      await after(r.batch_id, `${u.name_ar} — ${MODE_LABELS[mode]}`);
    } catch (e) {
      const g = gatesOf(e);
      if (g) setBlocked({ title: `لا يُشغَّل المساعد في ${u.name_ar} الآن`, gates: g });
      else toast((e as Error).message, 'error');
    } finally {
      setBusy(null);
    }
  }

  async function setSwitch(key: string, label: string, on: boolean, gates: string[]) {
    if (on && gates.length) {
      setBlocked({ title: `لا يُشغَّل «${label}» الآن`, gates });
      return;
    }
    setBusy(`switch:${key}`);
    try {
      const r = await settingSet(key, on);
      await after(r.batch_id, `${label} — ${on ? 'يعمل' : 'متوقف'}`);
    } catch (e) {
      const g = gatesOf(e);
      if (g) setBlocked({ title: `لا يُشغَّل «${label}» الآن`, gates: g });
      else toast((e as Error).message, 'error');
    } finally {
      setBusy(null);
    }
  }

  async function verify(u: HubUnit, channelId: string) {
    setBusy(`verify:${channelId}`);
    try {
      const r = await verifyChannel(channelId);
      if (!r.ok) toast(verifyError(r.error), 'error');
      else toast(`تم التحقق من قناة ${u.name_ar} — الجودة: ${qualityText(r.quality_rating ?? null)}، حد الرسائل: ${r.messaging_limit ?? 'غير معروف'}`);
      await load();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(null);
    }
  }

  /** H7: «الفويس» / «الصور» — on: the system admin (asked first); off: any assistant: edit holder of the branch; «تراجع» */
  async function setMedia(u: HubUnit, k: 'voice' | 'images', on: boolean) {
    setBusy(`media:${u.id}:${k}`);
    try {
      const r = await mediaSet(u.id, k === 'voice' ? on : null, k === 'images' ? on : null);
      setMediaOn(null);
      await after(r.batch_id, `${u.name_ar} — «${MEDIA_SWITCHES[k].label}» ${on ? 'مفعّل' : 'متوقف'}`);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(null);
    }
  }

  /** «الإرسال من المركز» (H3): staff replies leave this number only while it is on; «تراجع» switches it back */
  async function setSending(u: HubUnit, channelId: string, on: boolean) {
    setBusy(`sending:${channelId}`);
    try {
      await channelSendingSet(channelId, on);
      toast.undo(`${u.name_ar} — الإرسال من المركز ${on ? 'مفعّل' : 'متوقف'}`, async () => {
        await channelSendingSet(channelId, !on);
        await load();
      });
      await load();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(null);
    }
  }

  /** remove a saved automatic text (the system admin; audited): the same text from that phone is a phone reply again */
  async function removeAuto(row: PhoneAutoRow) {
    setBusy(`auto:${row.id}`);
    try {
      await phoneAutoRemove(row.id);
      setAutoDel(null);
      toast('حُذف النص المحفوظ. إذا أرسل الجوال هذه الرسالة مرة أخرى تُعامل كرد من الجوال.');
      await load();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(null);
    }
  }

  /** 24 Dec 2026: a lost guest message checked on the phone → its alert closed (the system admin) */
  async function ackAlert(id: string) {
    setBusy(`ack:${id}`);
    try {
      await alertAck(id);
      await load();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(null);
    }
  }

  async function addWebhookEvents() {
    setBusy('webhook');
    try {
      const r = await updateWebhookEvents();
      if (!r.ok) toast(webhookError(r.error), 'error');
      else if (r.unchanged) toast('الأحداث الأربعة مفعّلة بالفعل في YCloud — لم يتغير شيء.');
      else toast('أُضيف حدثا «الردود من جوال الفرع» و«جودة الرقم» إلى استقبال واتساب، وبقيت الأحداث السابقة كما هي.');
      await load();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(null);
    }
  }

  async function refresh() {
    setBusy('templates');
    try {
      const r = await refreshTemplates();
      const n = r.results.reduce((s, x) => s + (x.count ?? 0), 0);
      if (r.ok) toast(`حُدّثت حالة القوالب من YCloud (${n} قالبًا مع لغاته).`);
      else toast('حُدّث بعض القوالب وتعذّر الباقي، أعد المحاولة بعد قليل.', 'error');
      await load();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(null);
    }
  }

  if (!o) {
    return (
      <div className="grid gap-5 max-w-5xl">
        <h1 className="text-2xl font-bold">إعدادات المساعد</h1>
        <ErrorBox error={error} />
        {!error && <Loading />}
      </div>
    );
  }

  const unitName = (key: string | null) => o.units.find((u) => u.key === key)?.name_ar ?? key ?? 'كل الوحدات';

  return (
    <div className="grid gap-5 max-w-5xl min-w-0 [&>*]:min-w-0" data-page="assistant">
      <div>
        <h1 className="text-2xl font-bold">إعدادات المساعد</h1>
        <p className="text-sm text-ink-muted mt-1">
          وحدات «مركز الضيوف» وفرقها وقنواتها ومفاتيحها. {o.can_edit ? '' : 'صلاحيتك هنا للعرض فقط.'}
        </p>
        <p className="note-amber text-sm mt-3" role="note" data-hub-not-yet>{NOT_YET}</p>
        {o.budget && budgetLine(o.budget).tone !== 'ok' && (
          <p className="note-amber text-sm mt-3" role="status" data-budget-banner>{budgetLine(o.budget).text}</p>
        )}
      </div>
      <ErrorBox error={error} />
      <div className="inbox-tabs" role="tablist" aria-label="أقسام إعدادات المساعد" data-tour="hub-tabs">
        {TABS.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} className={`inbox-tab ${tab === t.key ? 'is-on' : ''}`} onClick={() => setTab(t.key)} data-tab={t.key}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'persona' && <PersonaPanel o={o} edit={edit} onChanged={load} onEditing={onEditing} />}
      {tab === 'licences' && <LicencesPanel o={o} />}
      {tab === 'social' && <SocialPanel />}
      {tab === 'lab' && <LabPanel o={o} edit={edit} onChanged={load} />}
      {tab === 'sim' && (edit ? <SimulatorPanel o={o} editingPersona={editingPersona} /> : <p className="card p-4 text-sm text-ink-muted" data-sim-view-only>المحاكي لمن يملك صلاحية التعديل في «إعدادات المساعد».</p>)}
      {tab === 'settings' && (<>

      {/* ── المفاتيح العامة ── */}
      <section className="card p-4" aria-labelledby="hub-switches-h" data-tour="hub-switches" data-hub-switches>
        <h2 id="hub-switches-h" className="font-bold text-lg mb-3">المفاتيح العامة</h2>
        <ul className="grid gap-3">
          {SWITCHES.map((s) => {
            const on = o.settings[s.key] === true;
            const gates = (o.switch_gates as Record<string, GateCode[] | undefined>)[s.key] ?? [];
            return (
              <li key={s.key} className="grid gap-1 border-b border-line last:border-0 pb-3 last:pb-0" data-switch={s.key}>
                <label className="flex items-center justify-between gap-3 min-h-11">
                  <span className="font-semibold">{s.label}</span>
                  <span className="flex items-center gap-2">
                    <span className={`text-sm font-semibold ${on ? 'text-ok' : 'text-ink-muted'}`} data-switch-state>{on ? 'يعمل' : 'متوقف'}</span>
                    <input
                      type="checkbox"
                      role="switch"
                      className="size-5 accent-bronze-deep"
                      checked={on}
                      aria-checked={on}
                      aria-label={s.label}
                      disabled={!global || busy !== null}
                      onChange={(e) => setSwitch(s.key, s.label, e.target.checked, gates)}
                      data-switch-input={s.key}
                    />
                  </span>
                </label>
                <p className="text-xs text-ink-muted">{s.text}</p>
                {!on && gates.length > 0 && (
                  <p className="text-xs text-ink-muted" data-switch-gates={s.key}>قبل التشغيل ينقص: {gates.map(gateText).join('، ')}.</p>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      {/* ── الرسائل المتأخرة (27 Dec 2026) ── */}
      <LateCard key={`late-${String(o.settings.hub_late_minutes)}`} o={o} edit={global} onSaved={async (batch, label) => {
        toast.undo(label, async () => {
          await api.revertBatch(batch);
          await load();
        });
        await load();
      }} />

      {/* ── الميزانية (H5) ── */}
      <BudgetCard key={JSON.stringify([o.settings.hub_budget_daily_usd, o.settings.hub_budget_monthly_usd, o.settings.hub_budget_alert_pct])}
        o={o} onSaved={async (batches, label) => {
          toast.undo(label, async () => {
            for (const b of [...batches].reverse()) await api.revertBatch(b);
            await load();
          });
          await load();
        }} />

      {/* ── حد الإرسال المشترك (H9) ── */}
      <SendLimitCard />

      {/* ── استقبال واتساب (H2) ── */}
      {hook && (
        <section className="card p-4 grid gap-3" aria-labelledby="hub-webhook-h" data-tour="hub-webhook" data-hub-webhook>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="hub-webhook-h" className="font-bold text-lg">استقبال واتساب</h2>
            {hook.system_admin && hook.registered && WEBHOOK_EVENTS.some((e) => !hook.events.includes(e.key)) && (
              <button type="button" className="btn btn-ghost btn-sm" disabled={busy !== null} onClick={addWebhookEvents} data-action="webhook-events">
                {busy === 'webhook' && <Spinner />} تحديث أحداث الاستقبال
              </button>
            )}
          </div>
          <p className="text-xs text-ink-muted">
            ما يصل من واتساب إلى عنوان الاستقبال الوحيد في YCloud (المسجَّل في «عروض إياب على واتساب»)، كما يقرؤه هذا القسم من YCloud عند فتح الصفحة. الزر يضيف ما ينقص من الحدثين الجديدين فقط ولا يحذف أي حدث، ويظهر لمدير النظام وحده حين ينقص حدث.
          </p>
          {!hook.registered ? (
            <p className="text-sm text-ink-muted" data-webhook-none>استقبال ردود واتساب غير مسجَّل بعد.</p>
          ) : (
            <ul className="grid gap-1 text-sm" data-webhook-events>
              {WEBHOOK_EVENTS.map((e) => {
                const on = hook.events.includes(e.key);
                return (
                  <li key={e.key} className="flex flex-wrap items-center gap-2" data-webhook-event={e.key} data-on={on ? 'yes' : 'no'}>
                    <span className={`font-semibold ${on ? 'text-ok' : 'text-ink-muted'}`}>{on ? 'مفعّل' : 'غير مفعّل'}</span>
                    <span>{e.label}</span>
                    <span className="latin text-xs text-ink-muted" dir="ltr">{e.key}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {/* ── الوحدات ── */}
      <section className="grid gap-4" aria-labelledby="hub-units-h" data-tour="hub-units">
        <h2 id="hub-units-h" className="font-bold text-lg">الوحدات</h2>
        {o.units.map((u) => (
          <article key={u.id} className="card p-4 grid gap-3" aria-labelledby={`hub-unit-${u.key}`} data-unit={u.key} data-unit-status={u.status}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 id={`hub-unit-${u.key}`} className="font-bold text-lg">
                  {u.kind === 'dining' && u.venue ? u.venue.name_ar : u.name_ar}
                  <span className={`ms-2 text-xs font-semibold ${u.status === 'active' ? 'text-ok' : 'text-ink-muted'}`} data-unit-chip>{STATUS_LABELS[u.status]}</span>
                </h3>
                <p className="text-xs text-ink-muted">
                  {KIND_LABELS[u.kind]} · {BRANCH_NAMES[u.branch] ?? u.branch}
                  {u.kind === 'dining' && (u.venue ? ` · المكان في «المطاعم والمقاهي»: ${u.venue.status === 'active' ? 'منشور' : u.venue.status === 'coming_soon' ? 'قريبًا' : 'مخفي'}` : ' · لم يُربط بمكان')}
                </p>
              </div>
              {edit && u.kind === 'branch' && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setNaming(u)} data-action="unit-name">تعديل الاسم</button>
              )}
            </div>

            {/* the channel */}
            <div className="grid gap-1" data-unit-channel>
              <h4 className="label">القناة</h4>
              {u.channels.length === 0 ? (
                <p className="text-sm text-ink-muted">بلا رقم واتساب بعد{u.status === 'hidden' ? ' — تُربط القناة عند تشغيل الوحدة' : ''}.</p>
              ) : (
                u.channels.map((c) => (
                  <div key={c.id} className="flex flex-wrap items-center justify-between gap-2" data-channel={c.address}>
                    <div className="text-sm min-w-0">
                      <span className="latin font-semibold" dir="ltr">{phoneText(c.address)}</span>
                      {c.display_name && <span className="ms-2">{c.display_name}</span>}
                      <div className="text-xs text-ink-muted num-ar">
                        {c.connected ? 'متصلة' : 'غير متصلة'} ·{' '}
                        {c.verified_at ? `تم التحقق ${riyadhDateTime(c.verified_at)} · الجودة: ${qualityText(c.quality_rating)} · حد الرسائل: ${c.messaging_limit ?? 'غير معروف'}` : 'لم يتم التحقق بعد'}
                        {' · '}الإرسال من المركز: {c.sending_enabled ? 'مفعّل' : 'متوقف'}
                      </div>
                      {c.waba_id && <div className="text-xs text-ink-muted">حساب واتساب للأعمال: <span className="latin" dir="ltr">{c.waba_id}</span></div>}
                      {autos && (
                        <div className="mt-2 grid gap-1" data-phone-autos={c.address}>
                          <div className="text-xs font-semibold">الرسائل التلقائية من الجوال</div>
                          {autos.rows.filter((a) => a.channel_id === c.id).length === 0 ? (
                            <p className="text-xs text-ink-muted">لا توجد. يحفظها مدير النظام من «المحادثات» على رسالة أرسلها الجوال تلقائيًا (ترحيب أو غياب).</p>
                          ) : (
                            autos.rows.filter((a) => a.channel_id === c.id).map((a) => (
                              <div key={a.id} className="flex flex-wrap items-start justify-between gap-2 rounded-md border border-line p-2" data-phone-auto={a.id}>
                                <p className="text-xs whitespace-pre-wrap min-w-0 break-words">{a.body}</p>
                                <span className="flex items-center gap-2">
                                  <span className="text-xs text-ink-muted num">{riyadhDateTime(a.created_at)}{a.created_by ? ` · ${a.created_by}` : ''}</span>
                                  {autos.can_edit && (
                                    <button type="button" className="btn btn-ghost btn-sm" disabled={busy !== null} onClick={() => setAutoDel(a)} data-action="phone-auto-remove">حذف النص</button>
                                  )}
                                </span>
                              </div>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                    {global && (
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="flex items-center gap-2 text-sm min-h-11" title={c.verified_at ? undefined : 'تحقّق من القناة أولًا'}>
                          <input type="checkbox" role="switch" className="size-5 accent-bronze-deep" checked={c.sending_enabled} aria-checked={c.sending_enabled}
                            disabled={busy !== null || !c.verified_at} onChange={(e) => setSending(u, c.id, e.target.checked)} data-channel-sending={c.address} />
                          الإرسال من المركز
                        </label>
                        <button type="button" className="btn btn-ghost btn-sm" disabled={busy !== null} onClick={() => verify(u, c.id)} data-action="channel-verify" data-tour="hub-verify">
                          {busy === `verify:${c.id}` && <Spinner />} تحقق من القناة
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>

            {/* the team */}
            <div className="grid gap-1" data-unit-team data-tour="hub-team">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="label">الفريق</h4>
                {/* H6c: who gets the WhatsApp alerts lives in «الفريق والتقارير» */}
                <Link to="/hub-team" className="inbox-link text-sm" data-action="team-page">موظفو التنبيهات في «الفريق والتقارير»</Link>
                {edit && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTeam(u)} data-action="team-edit">تعديل الفريق</button>
                )}
              </div>
              {u.members.length ? (
                <ul className="flex flex-wrap gap-2" data-members>
                  {u.members.map((m) => (
                    <li key={m.staff_id} className="text-sm rounded-full border border-line px-3 py-1" data-member={m.staff_id}>
                      {m.full_name} <span className="text-xs text-ink-muted">({ROLE_LABELS[m.role] ?? m.role}{m.active ? '' : '، موقوف'})</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-ink-muted">لا أحد في فريق هذه الوحدة بعد — لا يرى محادثاتها أحد.</p>
              )}
            </div>

            {/* the mode */}
            <div className="grid gap-2" data-unit-mode={u.mode} data-tour="hub-mode">
              <h4 className="label" id={`hub-mode-${u.key}`}>وضع المساعد</h4>
              <div className="segmented flex-wrap w-fit max-w-full" role="radiogroup" aria-labelledby={`hub-mode-${u.key}`}>
                {MODES.map((m) => (
                  <button
                    type="button"
                    key={m}
                    role="radio"
                    aria-checked={m === u.mode}
                    className={`seg ${m === u.mode ? 'is-on' : ''}`}
                    disabled={!edit || busy !== null}
                    onClick={() => setMode(u, m)}
                    data-mode={m}
                  >
                    {MODE_LABELS[m]}
                  </button>
                ))}
              </div>
              {u.gates.length > 0 && (
                <p className="text-xs text-ink-muted" data-unit-gates>قبل «تجربة» ينقص: {u.gates.map(gateText).join('، ')}.</p>
              )}
              {u.status === 'active' && u.gates.length === 0 && (
                <p className="text-xs text-ink-muted" data-unit-gates-ok>«تجربة» جاهزة: في «تجربة» لا يصل شيء للضيف، وتظهر ردود المساعد في «المحادثات» موسومة «تجربة».</p>
              )}
              {u.status === 'active' && (u.gates_shadow ?? []).length > 0 && (
                <p className="text-xs text-ink-muted" data-unit-gates-shadow>قبل «بموافقة الفريق» ينقص: {(u.gates_shadow ?? []).map(gateText).join('، ')}.</p>
              )}
              {u.status === 'active' && u.lab && (
                <p className="text-xs text-ink-muted" data-unit-lab>
                  {u.lab.run_id
                    ? <>آخر تشغيل كامل لمختبر الاختبار: <span className="num">{riyadhDateTime(u.lab.finished_at ?? '')}</span> — نجح <span className="num">{u.lab.passed ?? 0} / {u.lab.items ?? 0}</span>
                      {(u.lab.blocking ?? []).length ? <>، وراسب بلا «فجوة معروفة»: <span className="num latin" dir="ltr">{(u.lab.blocking ?? []).join(', ')}</span></> : '، ولا سؤال راسب إلا فجوة معروفة'}
                      {(u.lab.gaps ?? []).length ? <> · فجوات معروفة: <span className="num">{(u.lab.gaps ?? []).length}</span></> : null}.</>
                    : 'لم يُشغَّل مختبر الاختبار لهذه الوحدة بعد.'}
                </p>
              )}
            </div>

            {/* H7: voice notes and images — each behind its switch, off until the system admin switches it on */}
            {u.status === 'active' && (
              <div className="grid gap-2" data-unit-media data-tour="hub-media">
                <h4 className="label">الرسائل الصوتية والصور</h4>
                <div className="flex flex-wrap gap-2">
                  {(['voice', 'images'] as const).map((k) => {
                    const on = k === 'voice' ? !!u.voice_on : !!u.images_on;
                    const canOn = !!o.system_admin && edit;
                    return (
                      <button
                        key={k}
                        type="button"
                        role="switch"
                        aria-checked={on}
                        className={`btn btn-sm ${on ? 'btn-primary' : 'btn-ghost'}`}
                        disabled={busy !== null || !edit || (!on && !canOn)}
                        onClick={() => (on ? void setMedia(u, k, false) : setMediaOn({ u, k }))}
                        data-media-switch={k}
                        data-on={on ? 'true' : 'false'}
                      >
                        «{MEDIA_SWITCHES[k].label}»: {on ? 'مفعّل' : 'متوقف'}
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-ink-muted" data-media-state>
                  {u.voice_on ? MEDIA_SWITCHES.voice.on : MEDIA_SWITCHES.voice.off}. {u.images_on ? MEDIA_SWITCHES.images.on : MEDIA_SWITCHES.images.off}.
                  {u.voice_on ? <> التفريغ اليوم: <span className="num">{minutesOf(u.voice_used_seconds)}</span> من <span className="num">{minutesOf((o.settings.hub_voice_daily_minutes as number ?? 60) * 60)}</span>.</> : null}
                </p>
                {!o.system_admin && <p className="text-xs text-ink-muted" data-media-admin>يشغّلهما مدير النظام بعد تجربتهما في «المحاكي»، ويستطيع من يملك التعديل إيقافهما.</p>}
              </div>
            )}
          </article>
        ))}
      </section>

      {/* ── قوالب واتساب ── */}
      <section className="card p-4 grid gap-3" aria-labelledby="hub-templates-h" data-tour="hub-templates" data-hub-templates>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="hub-templates-h" className="font-bold text-lg">قوالب واتساب</h2>
          {global && (
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy !== null} onClick={refresh} data-action="templates-refresh">
              {busy === 'templates' && <Spinner />} تحديث حالة القوالب
            </button>
          )}
        </div>
        <p className="text-xs text-ink-muted">القوالب المعتمدة من Meta لكل رقم كما يعرضها YCloud. القراءة فقط — لا يُنشأ قالب أو يُعدَّل من هنا. لن يرسل المركز إلا قالبًا حالته «معتمد» على رقمه.</p>
        {o.templates.length === 0 ? (
          <p className="text-sm text-ink-muted" data-templates-empty>لم تُقرأ القوالب بعد{global ? ' — اضغط «تحديث حالة القوالب».' : '.'}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-templates>
              <thead>
                <tr className="text-start text-ink-muted">
                  <th className="text-start font-semibold py-2 pe-3">الرقم</th>
                  <th className="text-start font-semibold py-2 pe-3">القالب</th>
                  <th className="text-start font-semibold py-2 pe-3">اللغة</th>
                  <th className="text-start font-semibold py-2 pe-3">الفئة</th>
                  <th className="text-start font-semibold py-2 pe-3">الحالة</th>
                  <th className="text-start font-semibold py-2">آخر قراءة</th>
                </tr>
              </thead>
              <tbody>
                {o.templates.map((t) => (
                  <tr key={`${t.channel_id}:${t.name}:${t.language}`} className="border-t border-line" data-template={`${t.unit}:${t.name}:${t.language}`} data-template-status={t.status}>
                    <td className="py-2 pe-3">{unitName(t.unit)}</td>
                    <td className="py-2 pe-3"><span className="latin" dir="ltr">{t.name}</span></td>
                    <td className="py-2 pe-3">{LANGUAGE_LABELS[t.language] ?? t.language}</td>
                    <td className="py-2 pe-3">{t.category ? CATEGORY_LABELS[t.category] ?? t.category : '—'}</td>
                    <td className={`py-2 pe-3 font-semibold ${t.status === 'APPROVED' ? 'text-ok' : t.status === 'REJECTED' || t.status === 'PAUSED' || t.status === 'DISABLED' ? 'text-error' : ''}`}>
                      {templateStatus(t.status)}
                    </td>
                    <td className="py-2 num-ar">{riyadhDateTime(t.read_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ── ملخص الصباح ── */}
      {o.recipients !== null && <Summary o={o} edit={global} onSaved={after} />}

      {/* ── التنبيهات ── */}
      <section className="card p-4 grid gap-2" aria-labelledby="hub-alerts-h" data-tour="hub-alerts" data-hub-alerts>
        <h2 id="hub-alerts-h" className="font-bold text-lg">التنبيهات</h2>
        {o.alerts.length === 0 ? (
          <p className="text-sm text-ink-muted" data-alerts-empty>لا تنبيهات مفتوحة.</p>
        ) : (
          <ul className="grid gap-2">
            {o.alerts.map((a) => (
              <li key={a.id} className="text-sm" data-alert={a.kind}>
                {ALERT_LABELS[a.kind] ?? a.kind} — {unitName(a.unit)} <span className="text-xs text-ink-muted num-ar">{riyadhDateTime(a.created_at)}</span>
                {/* 27 Nov 2026: a transfer with no written team reply — its branch, topic and the conversation */}
                {a.kind === 'handoff_unanswered' && (() => {
                  const p = (a.payload ?? {}) as Record<string, unknown>;
                  const br = p.branch === 'airport-road' ? 'طريق المطار' : p.branch === 'shafa-road' ? 'طريق الشفا' : '';
                  return (
                    <span className="block text-xs text-ink-muted" data-alert-detail>
                      {br && <>الفرع: {br} · </>}الموضوع: {String(p.topic ?? '') || 'غير محدد'} ·{' '}
                      <a className="link-bronze" href={`${import.meta.env.BASE_URL}inbox?c=${encodeURIComponent(String(p.conversation_id ?? ''))}`}>فتح المحادثة</a>
                    </span>
                  );
                })()}
                {/* 16 Dec 2026: an escalation that reached the system admin — why nobody else, the email, the conversation */}
                {a.kind === 'escalation_admin' && (() => {
                  const p = (a.payload ?? {}) as Record<string, unknown>;
                  const br = p.branch === 'airport-road' ? 'طريق المطار' : p.branch === 'shafa-road' ? 'طريق الشفا' : '';
                  const why = (Array.isArray(p.why) ? (p.why as string[]) : []).map((k) => ESCALATION_WHY[k] ?? k).join('، ');
                  const mail = p.email === 'sent' ? 'أُرسل في الإيميل المجمّع لمدير النظام' : p.email === 'answered' ? 'لم يُرسل إيميل (رد الفريق قبله)' : p.email === 'failed' ? 'تعذّر إرسال الإيميل، وتُعاد المحاولة' : p.email === 'off' ? 'لم يُرسل إيميل («تنبيه التحويل بلا رد» متوقف)' : p.email === 'no_admin' ? 'لم يُرسل إيميل (لا بريد لمدير النظام)' : '';
                  return (
                    <span className="block text-xs text-ink-muted" data-alert-detail>
                      {br && <>الفرع: {br} · </>}{why && <>السبب: {why} · </>}{mail && <>{mail} · </>}
                      <a className="link-bronze" href={`${import.meta.env.BASE_URL}inbox?c=${encodeURIComponent(String(p.conversation_id ?? ''))}`}>فتح المحادثة</a>
                    </span>
                  );
                })()}
                {/* 24 Dec 2026: a guest message no try could store — where and when, and «تمت المراجعة» for the system admin */}
                {a.kind === 'ingest_failed' && (() => {
                  const p = (a.payload ?? {}) as Record<string, unknown>;
                  const ch = p.channel === 'instagram' ? 'انستجرام' : p.channel === 'messenger' ? 'ماسنجر' : 'واتساب';
                  return (
                    <span className="block text-xs text-ink-muted" data-alert-detail>
                      {p.comment ? 'تعليق على ' : ''}{ch} · <span className="num-ar">{p.at ? riyadhDateTime(String(p.at)) : ''}</span> · {ch === 'واتساب' ? 'راجعها من جوال الفرع' : 'راجعها من Meta Business Suite'}
                      {o.system_admin && <button type="button" className="btn btn-ghost btn-sm ms-2" data-action="alert-ack" disabled={busy === `ack:${a.id}`} onClick={() => void ackAlert(a.id)}>تمت المراجعة</button>}
                    </span>
                  );
                })()}
                {/* 15 Nov 2026: a staff send refused or failed — why, and how many since the alert opened */}
                {a.kind === 'staff_send' && (
                  <span className="block text-xs text-ink-muted" data-alert-detail>
                    {sendRefusalText(String((a.payload as Record<string, unknown> | null)?.last_code ?? ''))} · العدد: <span className="num">{Number((a.payload as Record<string, unknown> | null)?.count ?? 1)}</span>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      </>)}

      <Modal open={!!team} onClose={() => setTeam(null)} title={team ? `فريق ${team.kind === 'dining' && team.venue ? team.venue.name_ar : team.name_ar}` : ''} draftKey={team ? `hub-team:${team.id}` : undefined} busy={formBusy}>
        {team && (
          <TeamForm
            key={team.id}
            unit={team}
            staff={eligible(o.staff, team)}
            busy={formBusy}
            setBusy={setFormBusy}
            onSaved={async (batch) => {
              const name = team.name_ar;
              setTeam(null);
              await after(batch, `حُفظ فريق ${name}`);
            }}
          />
        )}
      </Modal>

      <Modal open={!!naming} onClose={() => setNaming(null)} title={naming ? `اسم ${naming.name_ar}` : ''} draftKey={naming ? `hub-name:${naming.id}` : undefined} busy={formBusy}>
        {naming && (
          <NameForm
            key={naming.id}
            unit={naming}
            busy={formBusy}
            setBusy={setFormBusy}
            onSaved={async (batch, name) => {
              setNaming(null);
              await after(batch, `حُفظ اسم الوحدة «${name}»`);
            }}
          />
        )}
      </Modal>

      {mediaOn && (
        <Confirm open title={`تشغيل «${MEDIA_SWITCHES[mediaOn.k].label}» في ${mediaOn.u.name_ar}`} confirmLabel={`تشغيل «${MEDIA_SWITCHES[mediaOn.k].label}»`}
          busy={busy === `media:${mediaOn.u.id}:${mediaOn.k}`} onClose={() => setMediaOn(null)}
          body={mediaOn.k === 'voice'
            ? 'من الآن تُفرَّغ كل رسالة صوتية تصل إلى هذا الرقم ويُرد عليها نصًا. الرسالة الأطول من خمس دقائق، أو بعد بلوغ حد التفريغ اليومي، أو التي يتعذّر تفريغها تذهب إلى الفريق. جرّب رسالة صوتية في «المحاكي» قبل التشغيل.'
            : 'من الآن تُصنَّف كل صورة تصل إلى هذا الرقم أولًا: الهوية والجواز وإيصال الدفع والبطاقة البنكية تذهب إلى الفريق دون قراءة، ولقطات الشاشة يُرد عليها، وصور المشاكل تذهب إلى الفريق بأولوية عالية. جرّب صورة في «المحاكي» قبل التشغيل.'}
          onConfirm={() => void setMedia(mediaOn.u, mediaOn.k, true)} />
      )}
      {autoDel && (
        <Confirm open title="حذف نص رسالة تلقائية" danger confirmLabel="حذف النص" busy={busy === `auto:${autoDel.id}`} onClose={() => setAutoDel(null)}
          body="إذا أرسل الجوال هذه الرسالة مرة أخرى تُعامل كرد من الجوال: تنتقل المحادثة إلى الفريق. الرسائل التي ظهرت «رسالة تلقائية من الجوال» من قبل تبقى كما هي."
          onConfirm={() => void removeAuto(autoDel)} />
      )}
      <Modal open={!!blocked} onClose={() => setBlocked(null)} title={blocked?.title ?? ''}>
        {blocked && (
          <div className="grid gap-3" data-hub-blocked>
            <p className="text-sm">ينقص قبل التشغيل:</p>
            <ul className="list-disc ps-5 text-sm">
              {blocked.gates.map((g) => <li key={g} data-gate={g}>{gateText(g)}</li>)}
            </ul>
            <p className="text-xs text-ink-muted">{NOT_YET}</p>
            <div className="flex justify-end">
              <CancelButton label="إغلاق" />
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

function TeamForm({ unit, staff, busy, setBusy, onSaved }: { unit: HubUnit; staff: HubOverview['staff']; busy: boolean; setBusy: (b: boolean) => void; onSaved: (batch: string) => Promise<void> }) {
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(unit.members.map((m) => m.staff_id)));
  const [error, setError] = useState<string | null>(null);
  const toggle = (id: string, on: boolean) => setChosen((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });
  async function save() {
    setError(null);
    setBusy(true);
    try {
      const r = await membersSet(unit.id, [...chosen]);
      setBusy(false);
      await onSaved(r.batch_id);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <div className="grid gap-4" data-team-form>
      <p className="text-sm text-ink-muted">فريق الوحدة وحده يرى محادثاتها ويرد عليها. يظهر هنا من نطاقه فرع الوحدة أو كل الفروع.</p>
      <fieldset className="grid gap-1">
        <legend className="sr-only">أعضاء الفريق</legend>
        {staff.map((s) => (
          <label key={s.staff_id} className="flex items-center gap-3 text-sm min-h-11">
            <input type="checkbox" className="size-4 accent-bronze-deep" checked={chosen.has(s.staff_id)} disabled={busy} onChange={(e) => toggle(s.staff_id, e.target.checked)} data-team-member={s.staff_id} />
            <span>{s.full_name}</span>
            <span className="text-xs text-ink-muted">{ROLE_LABELS[s.role] ?? s.role} · {s.branch ? BRANCH_NAMES[s.branch] ?? s.branch : 'كل الفروع'}</span>
          </label>
        ))}
        {!staff.length && <p className="text-sm text-ink-muted">لا يوجد مستخدمون مفعّلون في نطاق هذا الفرع.</p>}
      </fieldset>
      {error && <p className="text-sm media-err" role="alert" data-form-error>{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <CancelButton disabled={busy} />
        <button type="button" className="btn btn-primary" onClick={save} disabled={busy} data-action="team-save">{busy && <Spinner />} حفظ الفريق</button>
      </div>
    </div>
  );
}

function NameForm({ unit, busy, setBusy, onSaved }: { unit: HubUnit; busy: boolean; setBusy: (b: boolean) => void; onSaved: (batch: string, name: string) => Promise<void> }) {
  const [ar, setAr] = useState(unit.name_ar);
  const [en, setEn] = useState(unit.name_en);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    setError(null);
    if (ar.trim().length < 2 || en.trim().length < 2) {
      setError('الاسمان مطلوبان، من حرفين إلى 80 حرفًا.');
      return;
    }
    setBusy(true);
    try {
      const r = await unitSave(unit.id, ar.trim(), en.trim());
      setBusy(false);
      await onSaved(r.batch_id, ar.trim());
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <div className="grid gap-4" data-name-form>
      <p className="text-xs text-ink-muted">اسم الوحدة يظهر للفريق في اللوحة فقط، ولا يصل للضيف. مفتاحها ثابت: <span className="latin" dir="ltr">{unit.key}</span></p>
      <Field label="الاسم بالعربية" id="hub-name-ar">
        <input id="hub-name-ar" className="field" value={ar} maxLength={80} onChange={(e) => setAr(e.target.value)} disabled={busy} autoComplete="off" />
      </Field>
      <Field label="الاسم بالإنجليزية" id="hub-name-en">
        <input id="hub-name-en" className="field latin" dir="ltr" value={en} maxLength={80} onChange={(e) => setEn(e.target.value)} disabled={busy} autoComplete="off" />
      </Field>
      {error && <p className="text-sm media-err" role="alert" data-form-error>{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <CancelButton disabled={busy} />
        <button type="button" className="btn btn-primary" onClick={save} disabled={busy} data-action="name-save">{busy && <Spinner />} حفظ</button>
      </div>
    </div>
  );
}

function Summary({ o, edit, onSaved }: { o: HubOverview; edit: boolean; onSaved: (batch: string, label: string) => Promise<void> }) {
  const toast = useToast();
  const initial = useMemo<Row[]>(() => (o.recipients ?? []).map((r) => ({ id: r.id, email: r.email, active: r.active, filter_confirmed: !!r.filter_confirmed_at })), [o.recipients]);
  const [rows, setRows] = useState<Row[]>(initial);
  const [add, setAdd] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => setRows(initial), [initial]);
  const set = (i: number, patch: Partial<Row>) => setRows((l) => l.map((r, j) => (j === i ? { ...r, ...patch, active: patch.filter_confirmed === false ? false : patch.active ?? r.active } : r)));
  const changed = JSON.stringify(rows) !== JSON.stringify(initial);

  function addRow() {
    const e = add.trim().toLowerCase();
    if (!EMAIL_RE.test(e)) {
      setProblem('اكتب بريدًا صحيحًا.');
      return;
    }
    if (rows.some((r) => r.email === e)) {
      setProblem('هذا البريد في القائمة من قبل.');
      return;
    }
    if (rows.length >= 10) {
      setProblem('عشرة عناوين على الأكثر.');
      return;
    }
    setProblem(null);
    setRows((l) => [...l, { email: e, active: false, filter_confirmed: false }]);
    setAdd('');
  }

  async function save() {
    setProblem(null);
    setBusy(true);
    try {
      const r = await recipientsSet(rows.map((x) => ({ ...(x.id ? { id: x.id } : {}), email: x.email, active: x.active, filter_confirmed: x.filter_confirmed })));
      await onSaved(r.batch_id, 'حُفظ مستلمو ملخص الصباح');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const time = typeof o.settings.hub_summary_time === 'string' ? o.settings.hub_summary_time : '08:00';
  return (
    <section className="card p-4 grid gap-3" aria-labelledby="hub-summary-h" data-tour="hub-summary" data-hub-summary>
      <h2 id="hub-summary-h" className="font-bold text-lg">ملخص الصباح</h2>
      <p className="text-xs text-ink-muted num-ar">
        بريد يومي للإدارة الساعة {time} بتوقيت الرياض عن أمس، بلا أرقام مالية — يبدأ الإرسال حين يُبنى المساعد. كل عنوان يحتاج قبل تفعيله فلتر «نقل إلى الوارد» في بريد Hostinger (المرسل no-reply والعنوان يحتوي AR-).
      </p>
      <DirtyScope version={JSON.stringify(initial)} data-scope="hub-summary" className="grid gap-2">
        <ul className="grid gap-2" data-recipients>
          {rows.map((r, i) => (
            <li key={r.id ?? r.email} className="grid sm:grid-cols-[1fr_auto_auto_auto] items-center gap-x-4 gap-y-1 border-b border-line last:border-0 pb-2" data-recipient={r.email}>
              <span className="latin text-sm break-all" dir="ltr">{r.email}</span>
              <label className="flex items-center gap-2 text-sm min-h-11">
                <input type="checkbox" className="size-4 accent-bronze-deep" checked={r.filter_confirmed} disabled={!edit || busy} onChange={(e) => set(i, { filter_confirmed: e.target.checked })} data-recipient-filter />
                فلتر البريد مؤكَّد
              </label>
              <label className="flex items-center gap-2 text-sm min-h-11">
                <input type="checkbox" role="switch" className="size-4 accent-bronze-deep" checked={r.active} aria-checked={r.active} disabled={!edit || busy || !r.filter_confirmed} onChange={(e) => set(i, { active: e.target.checked })} data-recipient-active />
                مفعّل
              </label>
              {edit && (
                <button type="button" className="btn btn-ghost btn-sm text-error" disabled={busy} onClick={() => setRows((l) => l.filter((_, j) => j !== i))} aria-label={`إزالة ${r.email}`} data-action="recipient-remove">إزالة</button>
              )}
            </li>
          ))}
          {!rows.length && <li className="text-sm text-ink-muted">لا مستلمين بعد.</li>}
        </ul>
        {edit && (
          <div className="flex flex-wrap items-end gap-2">
            <div className="grow min-w-[12rem]">
              <Field label="إضافة بريد" id="hub-summary-add">
                <input id="hub-summary-add" className="field latin" dir="ltr" type="email" inputMode="email" value={add} onChange={(e) => setAdd(e.target.value)} disabled={busy} autoComplete="off" />
              </Field>
            </div>
            <button type="button" className="btn btn-ghost" onClick={addRow} disabled={busy || !add.trim()} data-action="recipient-add">إضافة</button>
          </div>
        )}
        {problem && <p className="text-sm media-err" role="alert">{problem}</p>}
        {edit && (
          <div className="flex justify-end">
            <button type="button" className="btn btn-primary" onClick={save} disabled={busy || !changed} data-action="recipients-save">{busy && <Spinner />} حفظ المستلمين</button>
          </div>
        )}
      </DirtyScope>
    </section>
  );
}

const MODELS_ORDER = ['understand', 'tag', 'translate', 'compose', 'suggest', 'vision', 'transcribe'];

/** «الميزانية» (H5, spec §5.6 item 5, §7.3): the system admin sets the budgets; everyone with assistant: view reads them */
// «حد الإرسال المشترك» (H9, 16 Nov 2026): the unique recipients of templates in the last 24 hours across both branch
// numbers (one Meta portfolio, 2,000 — the tier read from YCloud), the 20 % reserve kept for booking confirmations, staff
// alerts and hub_reply_ready, and what the limit holds back now (kept and tried again, never dropped)
function SendLimitCard() {
  const [s, setS] = useState<LimitStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    sendLimitStatus().then(setS, (e: Error) => setError(e.message));
  }, []);
  return (
    <section className="card p-4 grid gap-3" aria-labelledby="hub-limit-h" data-tour="hub-limit" data-hub-limit>
      <h2 id="hub-limit-h" className="font-bold text-lg">حد الإرسال المشترك</h2>
      <p className="text-sm text-ink-muted max-w-3xl">
        رقما الفرعين في حساب Meta واحد: حد مشترك لعدد من تصلهم قوالب واتساب خلال آخر 24 ساعة (ومنها عروض «إياب»). يبقى 20% احتياطيًا لتأكيدات الحجز وتنبيهات الفريق ورسالة «لدى الفريق رد». الأولوية: الرسائل الأساسية، ثم رسائل الخروج، ثم طلبات التقييم، ثم التسويق — وما يقترب من الحد يتأجل ولا يضيع.
      </p>
      <ErrorBox error={error} />
      {!s && !error && <Loading />}
      {s && (
        <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm" data-limit-figures>
          <div><dt className="text-ink-muted">المستخدم الآن</dt><dd className="num text-lg font-semibold" data-used>{s.used} <span className="text-sm font-normal text-ink-muted">({s.pct}%)</span></dd></div>
          <div><dt className="text-ink-muted">الحد</dt><dd className="num text-lg font-semibold" data-limit>{s.limit}</dd></div>
          <div><dt className="text-ink-muted">الاحتياطي</dt><dd className="num text-lg font-semibold" data-reserve>{s.reserve}</dd></div>
          <div><dt className="text-ink-muted">مؤجَّل الآن</dt><dd className="num text-lg font-semibold" data-deferred>{s.deferred}</dd></div>
        </dl>
      )}
      {s && <p className="text-xs text-ink-muted">مستوى الحساب كما قرأناه من YCloud: {s.tiers.map((t) => `${t.unit === 'airport-road' ? 'طريق المطار' : 'طريق الشفا'} ${t.tier ?? 'لم يُقرأ بعد'}`).join(' · ') || 'لم يُقرأ بعد'}. يتغير الحد وحده عندما ترفعه Meta.</p>}
    </section>
  );
}

/** 27 Dec 2026 (Ahmed): from how many minutes a guest message is «وصلت متأخرة» (hub_late_minutes) */
function LateCard({ o, edit, onSaved }: { o: HubOverview; edit: boolean; onSaved: (batch: string, label: string) => Promise<void> }) {
  const toast = useToast();
  const was = Number(o.settings.hub_late_minutes ?? 15);
  const [min, setMin] = useState(String(was));
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  async function save() {
    const v = Number(west(min).trim());
    if (!Number.isInteger(v) || v < 5 || v > 1440) {
      toast('اكتب عددًا صحيحًا من 5 إلى 1440 دقيقة.', 'error');
      return;
    }
    if (v === was) {
      toast('لا تغيير.');
      return;
    }
    setBusy(true);
    try {
      const r = await settingSet('hub_late_minutes', v);
      setVersion((x) => x + 1);
      await onSaved(r.batch_id, 'حُفظ وقت الرسائل المتأخرة');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card p-4 grid gap-3" aria-labelledby="hub-late-h" data-hub-late>
      <h2 id="hub-late-h" className="font-bold text-lg">الرسائل المتأخرة</h2>
      <p className="text-xs text-ink-muted">رسالة الضيف التي تصلنا بعد إرسالها بأكثر من هذا الوقت تظهر في «المحادثات» بعلامة «وصلت متأخرة»، ولا يرد عليها المساعد ولا ينفّذ منها شيئًا. إن لم يرد عليها الفريق من قبل تنتظر في «بانتظار موظف»، ويصل تنبيه واحد لكل فرع عن كل دفعة.</p>
      <DirtyScope version={version} draftKey="hub-late" className="flex flex-wrap items-end gap-2">
        <Field label="تُعدّ الرسالة متأخرة بعد (دقيقة)" id="hub-late-min">
          <input id="hub-late-min" className="field num" inputMode="numeric" value={min} onChange={(e) => setMin(e.target.value)} disabled={!edit || busy} data-late-minutes />
        </Field>
        {edit && <button type="button" className="btn btn-primary btn-sm" onClick={() => void save()} disabled={busy} data-action="late-save">{busy && <Spinner />} حفظ</button>}
      </DirtyScope>
    </section>
  );
}

function BudgetCard({ o, onSaved }: { o: HubOverview; onSaved: (batches: string[], label: string) => Promise<void> }) {
  const toast = useToast();
  const [b, setB] = useState<BudgetOverview | null>(null);
  const [daily, setDaily] = useState(o.settings.hub_budget_daily_usd === null || o.settings.hub_budget_daily_usd === undefined ? '' : String(o.settings.hub_budget_daily_usd));
  const [monthly, setMonthly] = useState(o.settings.hub_budget_monthly_usd === null || o.settings.hub_budget_monthly_usd === undefined ? '' : String(o.settings.hub_budget_monthly_usd));
  const [pct, setPct] = useState(String(o.settings.hub_budget_alert_pct ?? 80));
  // H7: the daily transcription minutes per unit (the system admin's)
  const [voiceMin, setVoiceMin] = useState(String(o.settings.hub_voice_daily_minutes ?? 60));
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  // the credit hold (29 Nov 2026): its state, and «استئناف المساعد» for the system admin
  const [hold, setHold] = useState<CreditHold | null>(null);
  const [releaseOpen, setReleaseOpen] = useState(false);
  const [releasing, setReleasing] = useState(false);
  useEffect(() => {
    budgetOverview().then(setB).catch(() => setB(null));
    creditStatus().then(setHold).catch(() => setHold(null));
  }, [o]);
  const admin = !!o.system_admin;
  const st = b?.state ?? o.budget;
  async function release() {
    setReleasing(true);
    try {
      await creditRelease();
      setReleaseOpen(false);
      toast('عاد المساعد للعمل في الوحدات بأوضاعها السابقة.');
      setHold(await creditStatus().catch(() => null));
      budgetOverview().then(setB).catch(() => undefined);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setReleasing(false);
    }
  }
  async function save() {
    const num = (x: string) => (x.trim() === '' ? null : Number(west(x).trim()));
    const want: [string, number | null][] = [['hub_budget_daily_usd', num(daily)], ['hub_budget_monthly_usd', num(monthly)], ['hub_budget_alert_pct', num(pct)], ['hub_voice_daily_minutes', num(voiceMin)]];
    const whole = (k: string) => k === 'hub_budget_alert_pct' || k === 'hub_voice_daily_minutes';
    if (want.some(([k, v]) => (v === null && whole(k)) || (v !== null && (!Number.isFinite(v) || v < 0 || (k === 'hub_budget_alert_pct' && (v < 1 || v > 100 || !Number.isInteger(v)))
      || (k === 'hub_voice_daily_minutes' && (v < 1 || v > 1440 || !Number.isInteger(v))))))) {
      toast('اكتب أرقامًا صحيحة: الميزانية بالدولار، ونسبة التنبيه من 1 إلى 100، ودقائق التفريغ من 1 إلى 1440.', 'error');
      return;
    }
    setBusy(true);
    const batches: string[] = [];
    try {
      for (const [k, v] of want) {
        // a key not stored yet reads as its default (the voice minutes: 60) — only a changed field is saved
        const was = o.settings[k] ?? (k === 'hub_voice_daily_minutes' ? 60 : null);
        if (JSON.stringify(was) === JSON.stringify(v)) continue;
        const r = await settingSet(k, v);
        batches.push(r.batch_id);
      }
      setVersion((x) => x + 1);
      if (batches.length) await onSaved(batches, 'حُفظت الميزانية');
      else toast('لا تغيير.');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }
  const line = st ? budgetLine(st) : null;
  return (
    <section className="card p-4 grid gap-3" aria-labelledby="hub-budget-h" data-tour="hub-budget" data-hub-budget>
      <h2 id="hub-budget-h" className="font-bold text-lg">الميزانية</h2>
      <p className="text-xs text-ink-muted">تكلفة نماذج كلود لكل المحادثات والترجمة والاقتراحات. عند نسبة التنبيه يصل بريد لمديري النظام، وعند بلوغ الحد تذهب كل المحادثات إلى الفريق حتى تبدأ الفترة التالية. الأيام والأشهر بتوقيت الرياض.</p>
      {line && <p className={`text-sm font-semibold ${line.tone === 'error' ? 'text-error' : line.tone === 'amber' ? 'text-ink' : 'text-ok'}`} data-budget-state={line.tone}>{line.text}</p>}
      {st && (
        <dl className="inbox-dl text-sm" data-budget-spent>
          <dt>اليوم</dt><dd className="num">{usd(st.daily_spent)} من {st.daily_budget === null ? 'غير محددة' : usd(st.daily_budget)}</dd>
          <dt>هذا الشهر</dt><dd className="num">{usd(st.monthly_spent)} من {st.monthly_budget === null ? 'غير محددة' : usd(st.monthly_budget)}</dd>
          <dt>رصيد كلود</dt><dd data-api-credit={st.api_credit ? 'out' : 'ok'}>{st.api_credit ? `انتهى منذ ${riyadhDateTime(st.api_credit_since ?? '')}` : 'متاح'}</dd>
        </dl>
      )}
      {hold?.held && (
        <div className="grid gap-2 rounded border border-error p-3" data-credit-hold={hold.recovered_at ? 'recovered' : 'held'}>
          <p className="text-sm font-semibold">{hold.recovered_at
            ? `عاد الاتصال بأنثروبيك في ${riyadhDateTime(hold.recovered_at)}، والمساعد ما زال موقوفًا حتى «استئناف المساعد».`
            : `المساعد موقوف منذ ${riyadhDateTime(hold.started_at ?? '')}. نجرّب الاتصال بأنثروبيك كل 30 دقيقة دون أي ضيف${hold.last_probe_at ? `، وآخر تجربة ${riyadhDateTime(hold.last_probe_at)}` : ''}.`}</p>
          <p className="text-xs text-ink-muted">لا يصل للضيوف أي رد من المساعد، وتنتقل المحادثات إلى الفريق دون رسالة، وما زالت الرسائل تُسجَّل في «المحادثات». أوضاع الوحدات لم تتغير وتعود كما كانت عند الاستئناف.</p>
          {admin
            ? <div className="flex justify-end"><button type="button" className="btn btn-primary btn-sm" onClick={() => setReleaseOpen(true)} data-action="credit-release">استئناف المساعد</button></div>
            : <p className="text-xs text-ink-muted">يستأنفه مدير النظام فقط.</p>}
        </div>
      )}
      {releaseOpen && (
        <Confirm open title="استئناف المساعد" confirmLabel="استئناف المساعد" busy={releasing} onClose={() => setReleaseOpen(false)} onConfirm={() => void release()}
          body={hold?.recovered_at ? 'يعود المساعد للرد في كل الوحدات بأوضاعها السابقة.' : 'لم تنجح أي تجربة اتصال بأنثروبيك بعد. إن لم يكن الرصيد متاحًا سيُوقَف المساعد مرة أخرى عند أول طلب يُرفض.'} />
      )}
      <DirtyScope version={version} draftKey="hub-budget" className="grid gap-2 sm:grid-cols-3" data-budget-form>
        <Field label="الميزانية اليومية (دولار)" id="hub-budget-daily">
          <input id="hub-budget-daily" className="field num" inputMode="decimal" value={daily} onChange={(e) => setDaily(e.target.value)} disabled={!admin || busy} data-budget="daily" />
        </Field>
        <Field label="الميزانية الشهرية (دولار)" id="hub-budget-monthly">
          <input id="hub-budget-monthly" className="field num" inputMode="decimal" value={monthly} onChange={(e) => setMonthly(e.target.value)} disabled={!admin || busy} data-budget="monthly" />
        </Field>
        <Field label="نسبة التنبيه (%)" id="hub-budget-pct">
          <input id="hub-budget-pct" className="field num" inputMode="numeric" value={pct} onChange={(e) => setPct(e.target.value)} disabled={!admin || busy} data-budget="pct" />
        </Field>
        <Field label="حد تفريغ الرسائل الصوتية لكل وحدة يوميًا (دقيقة)" id="hub-voice-min">
          <input id="hub-voice-min" className="field num" inputMode="numeric" value={voiceMin} onChange={(e) => setVoiceMin(e.target.value)} disabled={!admin || busy} data-budget="voice-minutes" />
        </Field>
        {admin && (
          <div className="sm:col-span-3 flex justify-end">
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void save()} disabled={busy} data-action="budget-save">{busy && <Spinner />} حفظ الميزانية</button>
          </div>
        )}
      </DirtyScope>
      {!admin && <p className="text-xs text-ink-muted" data-budget-readonly>يعدّل الميزانية مدير النظام وحده.</p>}
      {b?.audio && (
        <div className="grid gap-1" data-budget-audio>
          <h3 className="label">تفريغ الرسائل الصوتية (OpenAI)</h3>
          <p className="text-xs text-ink-muted">تُحسب بالدقيقة على حساب OpenAI، خارج ميزانية كلود أعلاه. عند بلوغ حد الوحدة اليومي تذهب الرسائل الصوتية إلى الفريق حتى نهاية اليوم، ويصل بريد واحد لمديري النظام.</p>
          <dl className="inbox-dl text-sm">
            <dt>اليوم</dt><dd className="num">{minutesOf(b.audio.today_seconds)} — {usd(b.audio.today_usd)}</dd>
            <dt>هذا الشهر</dt><dd className="num">{minutesOf(b.audio.month_seconds)} — {usd(b.audio.month_usd)}</dd>
            <dt>الحد لكل وحدة يوميًا</dt><dd className="num">{minutesOf(b.audio.cap_minutes * 60)}</dd>
          </dl>
        </div>
      )}
      {b && (
        <div className="grid gap-3 lg:grid-cols-2">
          <div className="min-w-0 overflow-x-auto">
            <h3 className="label mb-1">حسب الوحدة</h3>
            {b.by_unit.length ? (
              <table className="w-full text-sm" data-budget-units>
                <thead><tr><th className="text-start">الوحدة</th><th className="text-start">اليوم</th><th className="text-start">الشهر</th></tr></thead>
                <tbody>{b.by_unit.map((x) => <tr key={x.unit}><td>{x.name}</td><td className="num">{usd(x.today)}</td><td className="num">{usd(x.month)}</td></tr>)}</tbody>
              </table>
            ) : <p className="text-sm text-ink-muted" data-budget-none>لا تكلفة هذا الشهر بعد.</p>}
          </div>
          <div className="min-w-0 overflow-x-auto">
            <h3 className="label mb-1">حسب المرحلة</h3>
            {b.by_layer.length ? (
              <table className="w-full text-sm" data-budget-layers>
                <thead><tr><th className="text-start">المرحلة</th><th className="text-start">الطلبات</th><th className="text-start">الشهر</th></tr></thead>
                <tbody>{b.by_layer.map((x) => <tr key={`${x.layer}:${x.source}`}><td>{LAYER_LABELS[x.layer] ?? x.layer} · {SOURCE_LABELS[x.source] ?? x.source}</td><td className="num">{x.calls}</td><td className="num">{usd(x.month)}</td></tr>)}</tbody>
              </table>
            ) : <p className="text-sm text-ink-muted">لا طلبات بعد.</p>}
          </div>
          <div className="lg:col-span-2">
            <h3 className="label mb-1">النماذج وأسعارها</h3>
            <ul className="grid gap-1 text-sm" data-budget-prices>
              {MODELS_ORDER.filter((k) => b.models?.[k]).map((k) => {
                const m = b.models![k];
                const p = b.prices?.[m];
                return (
                  <li key={k} data-budget-model={k}>
                    {MODEL_LABELS[k]}: <span className="latin" dir="ltr">{m}</span>
                    {p && typeof (p as { per_minute?: number }).per_minute === 'number'
                      ? <> — <span className="num">{(p as { per_minute?: number }).per_minute}</span> دولار للدقيقة{p.read_at ? <>، قُرئت من صفحة أسعار OpenAI <span className="num">{p.read_at}</span></> : null}</>
                      : p ? <> — <span className="num">{p.input} / {p.output}</span> دولار لكل مليون رمز (دخل / خرج){p.read_at ? <>، قُرئت من صفحة أسعار أنثروبيك <span className="num">{p.read_at}</span></> : null}</> : ' — بلا سعر مسجّل'}
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}
    </section>
  );
}
