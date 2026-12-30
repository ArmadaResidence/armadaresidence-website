// «مفتاح التعليقات» (/voice-key — 30 Dec 2026; docs/your-voice/SPEC.md §3): the comment reader's own screen. Reached with no
// dashboard permission at all, on a phone too. The key pair is made in this browser; what is sent is the public key and the
// private key wrapped twice (the passphrase, the recovery code). The passphrase, the recovery code and the open key live in
// this component's memory only — never a draft, a storage or a log.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import { ErrorBox, Loading, Spinner, useToast } from '../components/ui';
import { PasswordChecklist, PasswordField } from '../components/PasswordField';
import { riyadhDateTimeLong } from '../lib/format';
import * as V from '../lib/voice';
import { PASS_MIN, cleanCode, createReaderKey, cryptoReady, rewrapReaderKey } from '../../../src/lib/voice-crypto';

const rules = (a: string, b: string) => [
  { key: 'length', text: `${PASS_MIN} أحرف أو أكثر`, met: [...a].length >= PASS_MIN },
  { key: 'match', text: 'العبارتان متطابقتان', met: a.length > 0 && a === b },
];

export default function VoiceKey() {
  const toast = useToast();
  const [me, setMe] = useState<V.MyKey | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [recovery, setRecovery] = useState<string | null>(null);
  const [kept, setKept] = useState(false);
  const [hide, setHide] = useState(0);
  const load = useCallback(async () => {
    try {
      setMe(await V.myKey());
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  // the recovery code is on the screen once: leaving before it is kept asks first
  useEffect(() => {
    if (!recovery || kept) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', ask);
    return () => removeEventListener('beforeunload', ask);
  }, [recovery, kept]);

  if (!me) return error ? <ErrorBox error={error} /> : <Loading />;
  if (!me.reader) return <Navigate to="/" replace />;
  const list = rules(next, again);
  const ok = list.every((r) => r.met);
  const clear = () => { setCurrent(''); setNext(''); setAgain(''); setHide((n) => n + 1); };

  async function create(e: FormEvent) {
    e.preventDefault();
    if (!ok || busy) return;
    if (!cryptoReady()) return setError('متصفحك قديم ولا يستطيع إنشاء المفتاح. افتح اللوحة من متصفح أحدث.');
    setBusy(true);
    setError(null);
    try {
      const k = await createReaderKey(next);
      await V.keyCreate(k);
      clear();
      setRecovery(k.recovery);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function change(e: FormEvent) {
    e.preventDefault();
    if (!ok || busy || !me?.wrapped_pass || !me.wrapped_recovery) return;
    setBusy(true);
    setError(null);
    try {
      let w = await rewrapReaderKey(me.wrapped_pass, current, next).catch(() => null);
      if (!w && cleanCode(current).length === 24) w = await rewrapReaderKey(me.wrapped_recovery, cleanCode(current), next).catch(() => null);
      if (!w) return setError('عبارة المرور الحالية أو رمز الاسترداد غير صحيح.');
      await V.keyRewrap(w);
      clear();
      toast('تغيّرت عبارة المرور.');
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const fields = (
    <>
      <div>
        <label className="label" htmlFor="voice-pass">{me.has_key ? 'عبارة المرور الجديدة' : 'عبارة المرور'}</label>
        <PasswordField id="voice-pass" value={next} onChange={setNext} autoComplete="off" data-1p-ignore data-lpignore="true" resetKey={hide} aria-describedby="voice-rules" />
      </div>
      <div>
        <label className="label" htmlFor="voice-pass-2">اكتبها مرة أخرى</label>
        <PasswordField id="voice-pass-2" value={again} onChange={setAgain} autoComplete="off" data-1p-ignore data-lpignore="true" resetKey={hide} />
      </div>
      <PasswordChecklist id="voice-rules" items={list} />
      <ErrorBox error={error} />
    </>
  );

  return (
    <div className="max-w-xl grid gap-4" data-page="voice-key" data-no-draft>
      <div>
        <h1 className="text-2xl font-bold">مفتاح التعليقات</h1>
        <p className="text-sm text-ink-muted mt-1">أنت قارئ التعليقات في «صوتك» بلقب «{me.title?.ar}». التعليقات مشفّرة، ولا تُفتح إلا بعبارة مرورك.</p>
      </div>
      {recovery ? (
        <section className="card p-5 grid gap-4" data-stage="recovery">
          <h2 className="font-bold">أُنشئ المفتاح. احفظ رمز الاسترداد الآن</h2>
          <div id="voice-recovery-print" className="rounded border border-line p-4 text-center">
            <p className="font-bold">رمز استرداد مفتاح التعليقات — «صوتك»</p>
            <p className="latin num text-xl font-semibold tracking-wider my-3 break-words" dir="ltr" data-recovery>{recovery}</p>
            <p className="text-sm">أُنشئ في {riyadhDateTimeLong(new Date().toISOString())}. احفظ هذه الورقة في مكان مغلق، ولا تصوّرها ولا ترسلها لأحد.</p>
          </div>
          <p className="text-sm">يظهر هذا الرمز مرة واحدة. إذا نسيت عبارة المرور فهو الطريق الوحيد إلى التعليقات؛ ولا يستطيع أحد إعادتها إذا ضاع الاثنان.</p>
          <div><button type="button" className="btn btn-primary" onClick={() => window.print()} data-action="recovery-print">طباعة رمز الاسترداد</button></div>
          <label className="flex items-start gap-2 text-sm cursor-pointer">
            <input type="checkbox" className="mt-1" checked={kept} onChange={(e) => setKept(e.target.checked)} data-field="kept" data-no-dirty />
            <span>طبعت الرمز أو كتبته، وحفظته في مكان آمن.</span>
          </label>
          <div><button type="button" className="btn btn-ghost" disabled={!kept} onClick={() => { setRecovery(null); void load(); }} data-action="recovery-done">تم</button></div>
        </section>
      ) : me.has_key ? (
        <form className="card p-5 grid gap-4" onSubmit={(e) => void change(e)} data-stage="ready">
          <p className="text-sm" data-key-ready><b>مفتاحك جاهز.</b> أُنشئ في {riyadhDateTimeLong(me.created_at ?? '')}. تظهر التعليقات هنا بعد إغلاق الجولة.</p>
          <h2 className="font-bold">تغيير عبارة المرور</h2>
          <div>
            <label className="label" htmlFor="voice-current">عبارة المرور الحالية أو رمز الاسترداد</label>
            <PasswordField id="voice-current" value={current} onChange={setCurrent} autoComplete="off" data-1p-ignore data-lpignore="true" resetKey={hide} />
          </div>
          {fields}
          <div><button type="submit" className="btn btn-primary" disabled={!ok || !current || busy} data-action="key-change">{busy && <Spinner />} تغيير عبارة المرور</button></div>
        </form>
      ) : (
        <form className="card p-5 grid gap-4" onSubmit={(e) => void create(e)} data-stage="new">
          <p className="text-sm">اختر عبارة مرور طويلة تتذكرها ولا تستخدمها في مكان آخر. لا نحفظها ولا نستطيع إعادتها إليك.</p>
          {fields}
          <div><button type="submit" className="btn btn-primary" disabled={!ok || busy} data-action="key-create">{busy && <Spinner />} إنشاء المفتاح</button></div>
        </form>
      )}
      {!recovery && !!me.readers?.length && (
        <section className="card p-5 text-sm" data-all-readers>
          <h2 className="font-bold mb-2">من يستطيع فتح التعليقات</h2>
          <ul className="grid gap-1">{me.readers.map((r, i) => <li key={i}><b>{r.title.ar}</b> (حساب {r.name ?? 'محذوف'}){r.has_key ? '' : ' — بلا مفتاح بعد'}</li>)}</ul>
          <p className="text-ink-muted mt-2">إذا رأيت اسمًا لا تعرفه فأخبر مدير النظام قبل تجهيز الجولة.</p>
        </section>
      )}
    </div>
  );
}
