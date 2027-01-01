// «صوت الموظفين» (/voice — Ahmed, 30 Dec 2026; docs/your-voice/SPEC.md §7): the set-up and the rounds of «صوتك», the anonymous
// monthly staff evaluation.
//   «الجولات» (?tab=rounds): one day per round — 00:00 to 23:59 Riyadh of its date, by itself. Draft → cards issued and
//     printed → «تجهيز الجولة» (what is missing is shown first; the round's copy is frozen) → open → stopped. The number of
//     used cards per branch appears only after the stop. Extending is for an outage: the system admin, while the round is open.
//     «عرض المشاركة» (Ahmed, 1 Jan 2027; the system admin alone, while the round is open): the used cards of both branches
//     together and, per branch, under 5 or not — a press asks for it, the database takes it at most once an hour.
//   «الإعداد» (?tab=setup): departments, supervisor POSITIONS (never names), the thanks list per branch, the report contact,
//     and — the system admin alone — who may read the comments.
// No average, answer or comment of a round is shown anywhere here, because the database gives none.
import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import DateField from '../components/DateField';
import VoiceCards from '../components/VoiceCards';
import { CancelButton, Confirm, DirtyScope, Empty, ErrorBox, Field, Loading, Modal, NumberField, Segmented, Spinner, useToast } from '../components/ui';
import { countWord, longDate, riyadhToday } from '../lib/format';
import * as V from '../lib/voice';

type Tab = 'rounds' | 'setup';
const TABS: { key: Tab; label: string }[] = [{ key: 'setup', label: 'الإعداد' }, { key: 'rounds', label: 'الجولات' }];

export default function Voice() {
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('tab') === 'setup' ? 'setup' : 'rounds';
  return (
    <div className="grid gap-5 max-w-5xl" data-page="voice">
      <div className="max-w-3xl">
        <h1 className="text-2xl font-bold">صوت الموظفين</h1>
        <p className="text-sm text-ink-muted mt-1">
          تقييم شهري بلا أسماء: يسحب الموظف بطاقة عشوائية من صندوق مغلق ويقيّم من جواله. الجولة يوم واحد، تفتح وتتوقف وحدها، ولا تعرض اللوحة أي نتيجة أثناءها.
        </p>
      </div>
      <div className="inbox-tabs" role="tablist" aria-label="أقسام صوت الموظفين">
        {TABS.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} className={`inbox-tab ${tab === t.key ? 'is-on' : ''}`} onClick={() => setParams({ tab: t.key }, { replace: true })} data-tab={t.key}>{t.label}</button>
        ))}
      </div>
      {tab === 'setup' ? <SetupTab /> : <RoundsTab />}
    </div>
  );
}

const useLoad = <T,>(get: () => Promise<T>) => {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setData(await get());
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [get]);
  useEffect(() => { void load(); }, [load]);
  return { data, error, load };
};

// ═══ «الجولات» ═══
type Dialog = { kind: 'edit'; round: V.Round | null } | { kind: 'cards' | 'arm' | 'disarm' | 'extend' | 'delete'; round: V.Round };

function RoundsTab() {
  const { data, error, load } = useLoad(V.rounds);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const close = () => setDialog(null);
  const done = async () => { close(); await load(); };
  if (!data) return error ? <ErrorBox error={error} /> : <Loading />;
  const round = dialog && dialog.round;
  return (
    <div className="grid gap-4">
      <ErrorBox error={error} />
      {data.can_edit && <div><button type="button" className="btn btn-primary" onClick={() => setDialog({ kind: 'edit', round: null })} data-action="round-new">+ جولة جديدة</button></div>}
      {!data.rounds.length && <Empty text="لا جولات بعد." />}
      {data.rounds.map((r) => <RoundCard key={r.id} r={r} data={data} onDo={(kind) => setDialog({ kind, round: r } as Dialog)} />)}
      {(data.wrong_codes_24h ?? 0) > 0 && <p className="text-xs text-ink-muted" data-wrong-codes>محاولات برمز غير صحيح في آخر 24 ساعة: {data.wrong_codes_24h}</p>}
      {dialog?.kind === 'edit' && <RoundDialog round={round} admin={data.system_admin} onClose={close} onDone={done} />}
      {dialog?.kind === 'cards' && round && <CardsDialog round={round} branches={data.branches} onClose={close} reload={load} />}
      {dialog?.kind === 'arm' && round && <ArmDialog round={round} data={data} onClose={close} onDone={done} />}
      {dialog?.kind === 'extend' && round && <ExtendDialog round={round} onClose={close} onDone={done} />}
      {dialog?.kind === 'disarm' && round && (
        <Ask title="إرجاع الجولة إلى مسودة؟" body="لن تفتح الجولة في يومها حتى تجهزها من جديد. البطاقات المطبوعة تبقى صالحة." label="إرجاع إلى مسودة" go={() => V.roundDisarm(round.id)} said="رجعت الجولة إلى مسودة." onClose={close} onDone={done} />
      )}
      {dialog?.kind === 'delete' && round && (
        <Ask title={`حذف ${V.roundName(round)}؟`} danger label={round.test ? 'حذف الجولة التجريبية' : 'حذف الجولة'} go={() => V.roundDelete(round.id)} said="حُذفت الجولة." onClose={close} onDone={done}
          body={round.test ? 'تُحذف الجولة التجريبية وبطاقاتها وكل ما أُرسل فيها نهائيًا. لا يمكن التراجع.' : 'تُحذف الجولة وتتوقف بطاقاتها المطبوعة عن العمل. لا يمكن التراجع.'} />
      )}
    </div>
  );
}

/** the participation of an open round: asked by a press only, never by itself (no refresh, nothing kept after the page) */
function useParticipation(round: string) {
  const [seen, setSeen] = useState<V.Participation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const look = async () => {
    setBusy(true);
    setError(null);
    try {
      setSeen(await V.participation(round));
    } catch (e) {
      setSeen(null);
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { seen, busy, error, look };
}
function ParticipationBox({ p, branches }: { p: V.Participation; branches: V.VoiceBranch[] }) {
  return (
    <div className="rounded border border-line p-3 grid gap-2 text-sm" data-participation>
      {p.used !== null && <p className="font-semibold">شارك {p.used} من {p.total} حتى الساعة {V.clockText(p.taken_at)}.</p>}
      <ul className="flex flex-wrap gap-x-8 gap-y-1">
        {branches.filter((b) => b.key in p.five_or_more).map((b) => <li key={b.key} data-participation-branch={b.key}>{b.names.ar}: <b>{p.five_or_more[b.key] ? '5 أو أكثر' : 'أقل من 5'}</b></li>)}
      </ul>
      <p className="text-ink-muted">يتحدث الرقم مرة كل ساعة.</p>
      {p.few && <p data-participation-few>أقل من 5 مشاركات: إذا توقفت الجولة الآن فلن تُحفظ أي نتيجة، ويبقى عدد المشاركات فقط.</p>}
    </div>
  );
}

function RoundCard({ r, data, onDo }: { r: V.Round; data: V.Rounds; onDo: (k: 'edit' | 'cards' | 'arm' | 'disarm' | 'extend' | 'delete') => void }) {
  const issued = V.total(r.cards);
  const can = data.can_edit && (!r.test || data.system_admin);
  const before = r.state === 'draft' || r.state === 'scheduled';
  const part = useParticipation(r.id);
  const canLook = r.state === 'running' && data.system_admin;
  const says: Record<V.Round['state'], string> = {
    draft: issued ? 'البطاقات صادرة، والجولة لم تُجهَّز بعد. لن تفتح قبل «تجهيز الجولة».' : 'الخطوة التالية: إصدار البطاقات وطباعتها.',
    scheduled: `تفتح وحدها أول يوم ${longDate(r.date)} وتتوقف ${V.endText(r)}.`,
    running: `مفتوحة حتى ${V.endText(r)}. لا تعرض اللوحة أي نتيجة أثناءها.`,
    stopped: 'انتهت الجولة. الإجابات محفوظة، ولا تعرضها اللوحة قبل شاشة الإغلاق القادمة.',
    closed: 'أُغلقت الجولة.',
  };
  return (
    <section className="card p-4 grid gap-3" data-round={r.id} data-state={r.state}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="text-lg font-bold">{V.roundName(r)}</h2>
        <span className={`voice-chip is-${r.state}`} data-round-state>{V.STATE[r.state]}</span>
        <span className="text-sm text-ink-muted">{longDate(r.date)} · {V.TYPE[r.type]}</span>
      </div>
      <p className="text-sm">{says[r.state]}</p>
      <dl className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
        {data.branches.map((b) => (
          <div key={b.key} data-branch={b.key}>
            <dt className="text-ink-muted">{b.names.ar}</dt>
            <dd className="font-semibold">{V.cardsWord(r.cards[b.key] ?? 0)}{r.used && <span data-used> · استُخدم منها {r.used[b.key] ?? 0}</span>}</dd>
          </div>
        ))}
        {r.armed && <div><dt className="text-ink-muted">التعليقات</dt><dd className="font-semibold">{r.comments ? `مشفّرة، يفتحها ${V.readersText(r.readers ?? [])}` : 'بلا تعليقات'}</dd></div>}
      </dl>
      {canLook && <div role="status" className={part.seen ? '' : 'sr-only'}>{part.seen && <ParticipationBox p={part.seen} branches={data.branches} />}</div>}
      {canLook && part.error && <ErrorBox error={part.error} />}
      {can && (
        <div className="flex flex-wrap gap-2">
          {r.state === 'draft' && <button type="button" className={`btn btn-sm ${issued ? 'btn-primary' : 'btn-ghost'}`} disabled={!issued} onClick={() => onDo('arm')} data-action="round-arm">تجهيز الجولة</button>}
          {before && <button type="button" className={`btn btn-sm ${issued ? 'btn-ghost' : 'btn-primary'}`} onClick={() => onDo('cards')} data-action="round-cards">{issued ? 'إصدار بطاقات بديلة' : 'إصدار البطاقات'}</button>}
          {r.state === 'draft' && <button type="button" className="btn btn-ghost btn-sm" onClick={() => onDo('edit')} data-action="round-edit">تعديل</button>}
          {r.state === 'scheduled' && <button type="button" className="btn btn-ghost btn-sm" onClick={() => onDo('disarm')} data-action="round-disarm">إرجاع إلى مسودة</button>}
          {canLook && <button type="button" className="btn btn-ghost btn-sm" disabled={part.busy} onClick={() => void part.look()} data-action="round-participation">{part.busy && <Spinner />} عرض المشاركة</button>}
          {r.state === 'running' && data.system_admin && <button type="button" className="btn btn-ghost btn-sm" onClick={() => onDo('extend')} data-action="round-extend">تمديد بسبب عطل</button>}
          {(before || r.test) && <button type="button" className="btn btn-ghost btn-sm" onClick={() => onDo('delete')} data-action="round-delete">حذف</button>}
        </div>
      )}
    </section>
  );
}

/** a confirm whose action answers with a toast, or with its error inside the dialog */
function Ask({ title, body, label, danger, go, said, onClose, onDone }: { title: string; body: string; label: string; danger?: boolean; go: () => Promise<unknown>; said: string; onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Confirm open title={title} body={body} confirmLabel={label} danger={danger} busy={busy} onClose={onClose} onConfirm={async () => {
      setBusy(true);
      setError(null);
      try {
        await go();
        toast(said);
        await onDone();
      } catch (e) {
        setError((e as Error).message);
        setBusy(false);
      }
    }}><ErrorBox error={error} /></Confirm>
  );
}

function RoundDialog({ round, admin, onClose, onDone }: { round: V.Round | null; admin: boolean; onClose: () => void; onDone: () => Promise<void> }) {
  const [date, setDate] = useState(round?.date ?? '');
  const [type, setType] = useState<V.RoundType>(round?.type ?? 'short');
  const [test, setTest] = useState(round?.test ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await V.roundSave(round?.id ?? null, date, type, test);
      await onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={round ? `تعديل ${V.roundName(round)}` : 'جولة جديدة'} busy={busy}>
      <div className="grid gap-4">
        <DateField mode="single" label="يوم الجولة" value={date} onChange={(d) => { setDate(d); if (d) setType(V.typeOf(d)); }} id="voice-date" />
        <p className="text-xs text-ink-muted -mt-2">تفتح أول اليوم وتتوقف 11:59 مساءً بتوقيت الرياض، وتُسمّى باسم شهرها. جولة واحدة في الشهر للفرعين معًا.</p>
        <div>
          <p className="label">النوع</p>
          <Segmented<V.RoundType> label="نوع الجولة" value={type} onChange={setType} options={[{ value: 'short', label: 'قصيرة (نحو 3 دقائق)' }, { value: 'full', label: 'كاملة (8 إلى 10 دقائق)' }]} />
          <p className="text-xs text-ink-muted mt-1">الكاملة في يناير وأبريل ويوليو وأكتوبر.</p>
        </div>
        {admin && !round && (
          <label className="flex items-start gap-2 text-sm cursor-pointer">
            <input type="checkbox" className="mt-1" checked={test} onChange={(e) => setTest(e.target.checked)} data-field="test" />
            <span>جولة تجريبية: مكتوب عليها «جولة تجريبية»، ويمكن حذفها كاملة في أي وقت.</span>
          </label>
        )}
        <ErrorBox error={error} />
        <div className="flex gap-2 justify-end">
          <CancelButton disabled={busy} />
          <button type="button" className="btn btn-primary" disabled={busy || !date} onClick={() => void save()} data-action="round-save">{busy && <Spinner />} حفظ</button>
        </div>
      </div>
    </Modal>
  );
}

/** the codes exist only in this dialog's memory, from the answer until it is closed */
function CardsDialog({ round, branches, onClose, reload }: { round: V.Round; branches: V.VoiceBranch[]; onClose: () => void; reload: () => Promise<void> }) {
  const issued = V.total(round.cards) > 0;
  const [counts, setCounts] = useState<Record<string, number | null>>(() => Object.fromEntries(branches.map((b) => [b.key, issued ? round.cards[b.key] ?? 0 : Math.floor(50 / branches.length)])));
  const [cards, setCards] = useState<V.IssuedCards[] | null>(null);
  const [printed, setPrinted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sum = V.total(Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, v ?? 0])));
  const issue = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await V.cardsIssue(round.id, Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, v ?? 0])));
      setCards(r.cards);
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (cards) {
    const sheets = cards.reduce((a, b) => a + Math.ceil(b.codes.length / 10), 0);
    return (
      <Modal key="ready" open onClose={onClose} title="البطاقات جاهزة للطباعة" busy={!printed}>
        <VoiceCards round={round} cards={cards} branches={branches} />
        <div className="grid gap-3 text-sm" data-cards-ready>
          <p><b>{cards.map((c) => `${V.branchName(branches, c.branch)}: ${V.cardsWord(c.codes.length)}`).join(' · ')}</b> — {countWord(sheets, { zero: '', one: 'ورقة A4 واحدة', two: 'ورقتا A4', few: 'أوراق A4', many: 'ورقة A4', gen: 'ورقة A4' })}</p>
          <p>تظهر الرموز هذه المرة فقط. اطبعها الآن بمقاس 100٪ على ورق A4. وإذا حفظتها PDF فاحذف الملف بعد الطباعة.</p>
          <p className="text-ink-muted">قصّ على الخطوط، واطوِ كل بطاقة من المنتصف فيصبح الرمز في الداخل، ثم ضعها في صندوق الفرع. لا تكتب على البطاقة شيئًا ولا تسجل من أخذها.</p>
          <label className="flex items-start gap-2 cursor-pointer">
            <input type="checkbox" className="mt-1" checked={printed} onChange={(e) => setPrinted(e.target.checked)} data-field="printed" data-no-dirty />
            <span>طبعت البطاقات وراجعتها. لن تظهر الرموز بعد إغلاق هذه النافذة.</span>
          </label>
        </div>
        <div className="flex gap-2 justify-end mt-5 dialog-actions">
          <CancelButton label="إغلاق" disabled={!printed} />
          <button type="button" className="btn btn-primary" onClick={() => window.print()} data-action="cards-print">طباعة البطاقات</button>
        </div>
      </Modal>
    );
  }
  return (
    <Modal key="form" open onClose={onClose} title={issued ? 'إصدار بطاقات بديلة' : 'إصدار البطاقات'} busy={busy}>
      <div className="grid gap-4">
        {issued && <p className="rounded border border-bronze/50 bg-soft px-3 py-2 text-sm" role="note">كل البطاقات الصادرة من قبل لهذه الجولة تتوقف عن العمل، حتى المطبوعة منها.</p>}
        <div className="grid grid-cols-2 gap-3">
          {branches.map((b) => (
            <Field key={b.key} label={b.names.ar} id={`cards-${b.key}`}>
              <NumberField id={`cards-${b.key}`} value={counts[b.key]} min={0} max={300} onChange={(n) => setCounts((c) => ({ ...c, [b.key]: n }))} />
            </Field>
          ))}
        </div>
        <p className="text-sm" data-cards-sum>المجموع: {V.cardsWord(sum)}. اجعل لكل فرع عدد موظفيه وبضع بطاقات زائدة.</p>
        <ErrorBox error={error} />
        <div className="flex gap-2 justify-end">
          <CancelButton disabled={busy} />
          <button type="button" className="btn btn-primary" disabled={busy || sum < 1 || sum > 400} onClick={() => void issue()} data-action="cards-issue">{busy && <Spinner />} إصدار</button>
        </div>
      </div>
    </Modal>
  );
}

/** what is missing, and what the staff page will therefore not show */
export function missingLines(m: V.Rounds['missing'], branches: V.VoiceBranch[], type: V.RoundType): { what: string; then: string }[] {
  const at = (keys: string[]) => (keys.length === branches.length ? '' : ` في ${keys.map((k) => V.branchName(branches, k)).join(' و')}`);
  return [
    ...(type === 'full' && m.supervisors.length ? [{ what: `لا وظائف مسؤولين${at(m.supervisors)}`, then: 'لن يظهر قسم «المسؤول المباشر».' }] : []),
    ...(m.colleagues.length ? [{ what: `لا أسماء زملاء${at(m.colleagues)}`, then: 'لن يظهر «زميل تود أن تشكره».' }] : []),
    ...(m.contact ? [{ what: 'لا جهة تواصل للبلاغات', then: 'لن يظهر سطر التحرش والخطر.' }] : []),
    ...(m.reader_key ? [{ what: 'لا قارئ تعليقات لديه مفتاح', then: 'لن تظهر خانات التعليقات ولا سطر من يفتحها.' }] : []),
    ...(!m.reader_key && m.readers_without_key ? [{ what: 'قارئ أو أكثر بلا مفتاح', then: 'لن يستطيع فتح تعليقات هذه الجولة، ولن يظهر اسمه.' }] : []),
  ];
}

function ArmDialog({ round, data, onClose, onDone }: { round: V.Round; data: V.Rounds; onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lines = missingLines(data.missing, data.branches, round.type);
  const noComments = data.missing.reader_key;
  const arm = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await V.roundArm(round.id, noComments && ack);
      toast(r.round.state === 'running' ? 'الجولة مفتوحة الآن.' : `الجولة جاهزة، وتفتح وحدها يوم ${longDate(r.round.date)}.`);
      await onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={`تجهيز ${V.roundName(round)}`} busy={busy}>
      <div className="grid gap-4 text-sm">
        <p>{round.date === riyadhToday() ? 'تفتح الجولة فورًا' : `تفتح الجولة وحدها أول يوم ${longDate(round.date)}`} وتتوقف 11:59 مساءً. {data.branches.map((b) => `${b.names.ar}: ${V.cardsWord(round.cards[b.key] ?? 0)}`).join(' · ')}.</p>
        {lines.length ? (
          <div className="rounded border border-line p-3" data-missing>
            <p className="font-semibold mb-2">ناقص الآن، وما لن يظهر للموظف بسببه:</p>
            <ul className="grid gap-2">{lines.map((l) => <li key={l.what}><b>{l.what}.</b> {l.then}</li>)}</ul>
            <p className="mt-3"><Link className="link-bronze" to="/voice?tab=setup">استكمال الإعداد</Link></p>
          </div>
        ) : <p className="rounded border border-line p-3" data-missing="none">الإعداد مكتمل: وظائف المسؤولين والزملاء وجهة التواصل ومفتاح القارئ.</p>}
        {!noComments && <p data-arm-readers>يفتح تعليقات هذه الجولة <b>{V.readersText(data.readers)}</b> فقط، ويرى الموظف هذا اللقب قبل أن يكتب.</p>}
        <p className="text-ink-muted">تُحفظ نسخة من الأسئلة والأقسام والأسماء والقرّاء لهذه الجولة؛ أي تعديل لاحق في الإعداد يخص الجولات التالية.</p>
        {noComments && (
          <label className="flex items-start gap-2 cursor-pointer">
            <input type="checkbox" className="mt-1" checked={ack} onChange={(e) => setAck(e.target.checked)} data-field="without-comments" />
            <span><b>أفهم أن هذه الجولة ستكون بلا أي تعليقات مكتوبة.</b></span>
          </label>
        )}
        <ErrorBox error={error} />
        <div className="flex gap-2 justify-end">
          <CancelButton disabled={busy} />
          <button type="button" className="btn btn-primary" disabled={busy || (noComments && !ack)} onClick={() => void arm()} data-action="arm-go">{busy && <Spinner />} تجهيز الجولة</button>
        </div>
      </div>
    </Modal>
  );
}

function ExtendDialog({ round, onClose, onDone }: { round: V.Round; onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const [hours, setHours] = useState<number | null>(3);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await V.roundExtend(round.id, hours ?? 0);
      toast(`مُدّدت الجولة حتى ${V.endText(r.round)}.`);
      await onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Confirm open title="تمديد الجولة بسبب عطل" confirmLabel={`تمديد ${countWord(hours ?? 0, V.HOUR)}`} busy={busy || !hours} onConfirm={() => void go()} onClose={onClose}
      body={`تتوقف الجولة الآن ${V.endText(round)}. التمديد للأعطال فقط، ويُسجَّل باسمك في «السجل»، ولا يمكن بعد أن تتوقف الجولة.`}>
      <Field label="عدد الساعات" id="voice-hours" hint="من 1 إلى 24">
        <NumberField id="voice-hours" value={hours} min={1} max={24} onChange={setHours} />
      </Field>
      <ErrorBox error={error} />
    </Confirm>
  );
}

// ═══ «الإعداد» ═══
function SetupTab() {
  const { data, error, load } = useLoad(V.setup);
  if (!data) return error ? <ErrorBox error={error} /> : <Loading />;
  return (
    <div className="grid gap-4">
      <ErrorBox error={error} />
      <p className="text-sm text-ink-muted">أي تعديل هنا يخص الجولات التي لم تُجهَّز بعد.{data.can_edit ? '' : ' صلاحيتك هنا للعرض فقط.'}</p>
      <Targets kind="department" title="الأقسام" hint="يختار الموظف الأقسام التي تعامل معها ثم يقيّمها." add="+ قسم" data={data} reload={load} />
      <Targets kind="supervisor" title="وظائف المسؤولين" hint="الوظيفة فقط، لا اسم الشخص. تظهر في الجولة الكاملة." add="+ وظيفة" data={data} reload={load} />
      {data.branches.map((b) => <Colleagues key={b.key} branch={b} names={data.colleagues[b.key] ?? []} edit={data.can_edit} reload={load} />)}
      <Contact contact={data.contact} edit={data.can_edit} reload={load} />
      <Readers data={data} reload={load} />
    </div>
  );
}

const SHARED = '';
function Targets({ kind, title, hint, add, data, reload }: { kind: 'department' | 'supervisor'; title: string; hint: string; add: string; data: V.Setup; reload: () => Promise<void> }) {
  const toast = useToast();
  const [edit, setEdit] = useState<{ id: string | null; branch: string; ar: string; en: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = data.targets.filter((t) => t.kind === kind);
  const groups = [...data.branches.map((b) => ({ key: b.key, label: b.names.ar })), ...(kind === 'department' ? [{ key: SHARED, label: 'مشترك للفرعين' }] : [])];
  const save = async () => {
    if (!edit) return;
    setBusy(true);
    setError(null);
    try {
      const r = await V.targetSave({ id: edit.id, kind, branch: edit.branch || null, names: { ar: edit.ar, en: edit.en } });
      setEdit(null);
      await reload();
      const back = r.previous;
      toast.undo(back ? 'حُفظ التعديل.' : 'أُضيف.', async () => {
        await V.targetSave(back ? { ...back } : { id: r.id, kind, branch: edit.branch || null, names: { ar: edit.ar, en: edit.en }, active: false });
        await reload();
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const remove = async (t: V.Target) => {
    try {
      await V.targetSave({ ...t, active: false });
      await reload();
      toast.undo(`أُزيل «${t.names.ar}».`, async () => { await V.targetSave({ ...t, active: true }); await reload(); });
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  return (
    <section className="card p-4 grid gap-3" data-card={kind}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div><h2 className="font-bold">{title}</h2><p className="text-sm text-ink-muted">{hint}</p></div>
        {data.can_edit && <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setError(null); setEdit({ id: null, branch: data.branches[0].key, ar: '', en: '' }); }} data-action={`${kind}-add`}>{add}</button>}
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {groups.map((g) => {
          const mine = list.filter((t) => (t.branch ?? SHARED) === g.key);
          return (
            <div key={g.key} data-group={g.key || 'shared'}>
              <h3 className="text-sm font-semibold text-ink-muted mb-1">{g.label}</h3>
              {!mine.length && <p className="text-sm text-ink-muted">لا شيء بعد.</p>}
              <ul>
                {mine.map((t) => (
                  <li key={t.id} className="flex items-center justify-between gap-2 border-t border-line py-1.5" data-target={t.id}>
                    <span>{t.names.ar}{!t.names.en && <span className="text-xs text-ink-muted"> · بلا اسم إنجليزي</span>}</span>
                    {data.can_edit && (
                      <span className="flex gap-1">
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setError(null); setEdit({ id: t.id, branch: t.branch ?? SHARED, ar: t.names.ar, en: t.names.en ?? '' }); }} aria-label={`تعديل ${t.names.ar}`} data-action="target-edit">تعديل</button>
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void remove(t)} aria-label={`إزالة ${t.names.ar}`} data-action="target-remove">إزالة</button>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
      {edit && (
        <Modal open onClose={() => setEdit(null)} title={edit.id ? 'تعديل' : kind === 'department' ? 'قسم جديد' : 'وظيفة جديدة'} busy={busy}>
          <div className="grid gap-4">
            <Field label="الفرع" id="target-branch">
              <select id="target-branch" className="field" value={edit.branch} onChange={(e) => setEdit({ ...edit, branch: e.target.value })}>
                {groups.map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}
              </select>
            </Field>
            <Field label={kind === 'department' ? 'اسم القسم' : 'اسم الوظيفة'} id="target-ar" hint={kind === 'supervisor' ? 'مثل «مشرف الاستقبال». لا تكتب اسم الشخص.' : undefined}>
              <input id="target-ar" className="field" value={edit.ar} maxLength={60} onChange={(e) => setEdit({ ...edit, ar: e.target.value })} data-autofocus />
            </Field>
            <Field label="بالإنجليزية (اختياري)" id="target-en"><input id="target-en" className="field latin" dir="ltr" value={edit.en} maxLength={60} onChange={(e) => setEdit({ ...edit, en: e.target.value })} /></Field>
            <ErrorBox error={error} />
            <div className="flex gap-2 justify-end">
              <CancelButton disabled={busy} />
              <button type="button" className="btn btn-primary" disabled={busy || edit.ar.trim().length < 2} onClick={() => void save()} data-action="target-save">{busy && <Spinner />} حفظ</button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}

/** names stay out of the browser's draft store, the audit log and every message */
function Colleagues({ branch, names, edit, reload }: { branch: V.VoiceBranch; names: string[]; edit: boolean; reload: () => Promise<void> }) {
  const toast = useToast();
  const saved = names.join('\n');
  const [text, setText] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setText(saved), [saved]);
  const list = V.nameLines(text);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await V.colleaguesSet(branch.key, list);
      await reload();
      toast.undo(`حُفظت قائمة ${branch.names.ar}: ${countWord(list.length, V.NAME)}.`, async () => { await V.colleaguesSet(branch.key, names); await reload(); });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <DirtyScope className="card p-4 grid gap-2" version={saved} data-no-draft data-card={`colleagues-${branch.key}`}>
      <h2 className="font-bold">زملاء {branch.names.ar}</h2>
      <p className="text-sm text-ink-muted">لقائمة «زميل تود أن تشكره» فقط، ولا يُقيَّم أحد بالاسم. الصق القائمة، اسم في كل سطر.</p>
      <textarea className="field" rows={6} value={text} disabled={!edit} onChange={(e) => setText(e.target.value)} aria-label={`أسماء زملاء ${branch.names.ar}`} spellCheck={false} data-field="names" />
      <ErrorBox error={error} />
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm text-ink-muted" data-names-count>{countWord(list.length, V.NAME)}</span>
        {edit && <button type="button" className="btn btn-primary btn-sm" disabled={busy || text === saved} onClick={() => void save()} data-action="colleagues-save">{busy && <Spinner />} حفظ القائمة</button>}
      </div>
    </DirtyScope>
  );
}

function Contact({ contact, edit, reload }: { contact: V.Names | null; edit: boolean; reload: () => Promise<void> }) {
  const toast = useToast();
  const [ar, setAr] = useState(contact?.ar ?? '');
  const [en, setEn] = useState(contact?.en ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saved = `${contact?.ar ?? ''}|${contact?.en ?? ''}`;
  useEffect(() => { setAr(contact?.ar ?? ''); setEn(contact?.en ?? ''); }, [saved]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await V.contactSet(ar.trim() ? { ar, en } : null);
      await reload();
      toast.undo(ar.trim() ? 'حُفظت جهة التواصل.' : 'أُزيلت جهة التواصل.', async () => { await V.contactSet(r.previous); await reload(); });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <DirtyScope className="card p-4 grid gap-3" version={saved} data-no-draft data-card="contact">
      <div><h2 className="font-bold">جهة التواصل للبلاغات</h2><p className="text-sm text-ink-muted">تظهر في السطر: «للتحرش أو الخطر، لا تكتب هنا. تواصل مباشرة مع …». تكون شخصًا يصل إليه أي موظف، مع رقمه.</p></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="بالعربية" id="contact-ar"><input id="contact-ar" className="field" value={ar} maxLength={160} disabled={!edit} onChange={(e) => setAr(e.target.value)} /></Field>
        <Field label="بالإنجليزية (اختياري)" id="contact-en"><input id="contact-en" className="field latin" dir="ltr" value={en} maxLength={160} disabled={!edit} onChange={(e) => setEn(e.target.value)} /></Field>
      </div>
      <ErrorBox error={error} />
      {edit && <div className="text-end"><button type="button" className="btn btn-primary btn-sm" disabled={busy || `${ar}|${en}` === saved || (!ar.trim() && !!en.trim())} onClick={() => void save()} data-action="contact-save">{busy && <Spinner />} حفظ</button></div>}
    </DirtyScope>
  );
}

function Readers({ data, reload }: { data: V.Setup; reload: () => Promise<void> }) {
  const toast = useToast();
  const [add, setAdd] = useState<{ user: string; ar: string; en: string } | null>(null);
  const [remove, setRemove] = useState<V.Reader | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (!add) return;
    setBusy(true);
    setError(null);
    try {
      await V.readerSave(add.user, { ar: add.ar, en: add.en });
      setAdd(null);
      toast('أُضيف قارئ التعليقات. عليه أن ينشئ مفتاحه بنفسه قبل تجهيز الجولة.');
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const mine = data.readers.find((r) => r.me);
  return (
    <section className="card p-4 grid gap-3" data-card="readers">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="max-w-2xl">
          <h2 className="font-bold">قارئو التعليقات</h2>
          <p className="text-sm text-ink-muted">التعليقات مشفّرة في جوال الموظف، ولا يفتحها إلا من هنا بعبارة مرور لا يعرفها أحد غيره. يظهر لقبه للموظف قبل أن يكتب. لا يفتحها مدير النظام ولا من له صلاحية هذا القسم، إلا إذا كان قارئًا مذكورًا هنا.</p>
        </div>
        {data.system_admin && <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setError(null); setAdd({ user: '', ar: 'مالك المنشأة', en: 'the hotel owner' }); }} data-action="reader-add">+ قارئ</button>}
      </div>
      {!data.readers.length && <p className="text-sm">لا قارئ بعد؛ الجولة تكون بلا تعليقات.</p>}
      <ul>
        {data.readers.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-line py-2" data-reader={r.id}>
            <span><b>{r.title.ar}</b> <span className="text-sm text-ink-muted">({r.name ?? 'حساب محذوف'}{r.active ? '' : ' — حساب موقوف'})</span></span>
            <span className="flex items-center gap-2 text-sm">
              <span data-reader-key>{r.has_key ? 'لديه مفتاح' : 'لم ينشئ مفتاحه بعد'}</span>
              {data.system_admin && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRemove(r)} aria-label={`إزالة ${r.title.ar}`} data-action="reader-remove">إزالة</button>}
            </span>
          </li>
        ))}
      </ul>
      {mine && <p className="text-sm"><Link className="link-bronze" to="/voice-key" data-link="my-key">{mine.has_key ? 'مفتاح التعليقات الخاص بك' : 'أنشئ مفتاح التعليقات الخاص بك'}</Link></p>}
      {add && (
        <Modal open onClose={() => setAdd(null)} title="قارئ تعليقات جديد" busy={busy}>
          <div className="grid gap-4">
            <Field label="حساب اللوحة" id="reader-user" hint="من ليس له حساب يُدعى أولًا من «المستخدمون والصلاحيات»، ولا يحتاج أي صلاحية.">
              <select id="reader-user" className="field" value={add.user} onChange={(e) => setAdd({ ...add, user: e.target.value })}>
                <option value="">اختر الحساب</option>
                {(data.staff ?? []).map((s) => <option key={s.user_id} value={s.user_id}>{s.name} — {s.email}</option>)}
              </select>
            </Field>
            <Field label="اللقب الذي يراه الموظف" id="reader-ar" hint="اكتب صفة صاحب هذا الحساب فعلًا، فالموظف يقرر ما يكتبه بناءً عليها."><input id="reader-ar" className="field" value={add.ar} maxLength={60} onChange={(e) => setAdd({ ...add, ar: e.target.value })} /></Field>
            <Field label="اللقب بالإنجليزية" id="reader-en"><input id="reader-en" className="field latin" dir="ltr" value={add.en} maxLength={60} onChange={(e) => setAdd({ ...add, en: e.target.value })} /></Field>
            <ErrorBox error={error} />
            <div className="flex gap-2 justify-end">
              <CancelButton disabled={busy} />
              <button type="button" className="btn btn-primary" disabled={busy || !add.user || add.ar.trim().length < 2} onClick={() => void save()} data-action="reader-save">{busy && <Spinner />} إضافة</button>
            </div>
          </div>
        </Modal>
      )}
      {remove && (
        <Ask title={`إزالة «${remove.title.ar}» من قارئي التعليقات؟`} danger label="إزالة القارئ" go={() => V.readerRemove(remove.id)} said="أُزيل القارئ." onClose={() => setRemove(null)} onDone={async () => { setRemove(null); await reload(); }}
          body="لن يفتح تعليقات الجولات التالية. الجولات التي جُهّزت وهو قارئ تبقى مفتوحة له بمفتاحه. وإذا أُضيف من جديد ينشئ مفتاحًا جديدًا." />
      )}
    </section>
  );
}
