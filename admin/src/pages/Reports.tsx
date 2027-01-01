// «التقارير» (Ahmed, 4 Nov 2026 — phase 2b session 6; DECISIONS.md 2026-11-04). Controls: the period and a comparison
// (previous period, the same period last year, or custom), the branch, «Excel» (one .xlsx, a sheet per section) and «PDF»
// (the browser's print to A4 landscape, every section in order — styles.css @media print). Five sections, linked at the
// top: الأداء، سلوك الحجز، المصادر والحملات، الإلغاء والرد، إياب والشركاء. Every figure comes from the bookings
// recorded in this system; money only with «الأرقام المالية» (withheld by the RPCs). No no-show card: bookings do not
// record a no-show.
// Print (Ahmed, 5 Nov 2026): our own running header (the logo, «تقرير الأداء», the period, the comparison, the branch)
// and footer («طُبع في …» · «للاستخدام الداخلي») repeat on every page — a real <table> frame (Chrome repeats a table's
// <thead> / <tfoot> on every page, even when its one cell runs over many; CSS display: table does not), transparent on
// screen (display: contents); @page has no margin, so the browser prints none of its own (no URL). styles.css.
// Guest Hub H8 (16 Nov 2026): a sixth section «المحادثات والمساعد» (public.report_hub, spec §5.9); the daily WhatsApp
// report's ?hub_r=YYYY-MM-DD lands here with ?day= — that day as the period, scrolled to the section.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import * as K from '../lib/knowledge';
import { flushSync } from 'react-dom';
import * as api from '../lib/api';
import * as m from '../lib/metrics';
import { workbook, type Sheet } from '../lib/xlsx';
import { useSession } from '../lib/session';
import { BRANCH_NAMES, DAY, NIGHT, YEAR, countWord, bookingSourceLabel, dateRange, longDate, measureWord, nightsWord, riyadhDateTimeLong, riyadhToday, sar, shortDate } from '../lib/format';
import { BranchSelect, ErrorBox, Field } from '../components/ui';
import { cancelReasonStaff } from '../lib/cancel-reasons';
import DateField from '../components/DateField';
import { AnimatedNumber, Bars, ChartCard, DataTable, HBars, HowTip, Legend, Lines, useFirstLoad } from '../components/charts';
import { Icon } from '../components/icons';
import { CLASS_LABELS as COMMENT_CLASS_LABELS, STATE_LABELS as COMMENT_STATE_LABELS, commentCounts, type CommentCounts } from '../lib/comments';

type Sect<T> = { data: T | null; error: string | null };
/** the short branch name («طريق المطار») — the database's name_ar is the full «أرمادا ريزيدنس – …» */
const bn = (b: { slug: string; name_ar: string }) => BRANCH_NAMES[b.slug] ?? b.name_ar;
const empty = <T,>(): Sect<T> => ({ data: null, error: null });
const DOW = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const SECTIONS = [
  { id: 'performance', label: 'الأداء' },
  { id: 'behaviour', label: 'سلوك الحجز' },
  { id: 'sources', label: 'المصادر والحملات' },
  { id: 'cancellations', label: 'الإلغاء والرد' },
  { id: 'club', label: 'إياب والشركاء' },
  { id: 'hub', label: 'المحادثات والمساعد' },
  { id: 'forecast', label: 'الوجبات المتوقعة' },
];
/** a model or WhatsApp cost in US dollars (the budget's own currency) */
const usd = (n: number | null | undefined) => `${Number(n ?? 0).toFixed(2)} دولار`;
const bname = (slug: string) => BRANCH_NAMES[slug] ?? slug;
const num = (n: number | null | undefined) => (n === null || n === undefined ? '' : Number(n));

export default function Reports() {
  const { me } = useSession();
  const money = api.canView(me, 'finance');
  const today = riyadhToday();
  const [branches, setBranches] = useState<api.Branch[]>([]);
  const [branch, setBranch] = useState(me?.branch ?? '');
  // ?day=YYYY-MM-DD (the daily report's link): that one day, «المحادثات والمساعد» in view
  const [params] = useSearchParams();
  const dayParam = /^\d{4}-\d{2}-\d{2}$/.test(params.get('day') ?? '') ? params.get('day')! : null;
  const [periodKey, setPeriodKey] = useState<m.PeriodKey>(dayParam ? 'custom' : '30');
  const [custom, setCustom] = useState<m.Period>(() => (dayParam ? { from: dayParam, to: dayParam } : m.periodOf('30')));
  const [cmpKey, setCmpKey] = useState<m.CompareKey>('previous');
  const [cmpCustom, setCmpCustom] = useState<m.Period>(() => m.compareOf('previous', m.periodOf('30'))!);
  const period = useMemo(() => m.periodOf(periodKey, custom), [periodKey, custom]);
  const cmp = useMemo(() => m.compareOf(cmpKey, period, cmpCustom), [cmpKey, period, cmpCustom]);
  const [perf, setPerf] = useState<Sect<m.Performance>>(empty);
  const [beh, setBeh] = useState<Sect<m.Behaviour>>(empty);
  const [src, setSrc] = useState<Sect<m.SourcesReport>>(empty);
  const [bsrc, setBsrc] = useState<Sect<m.BookingSourcesReport>>(empty);
  const [adr, setAdr] = useState<Sect<m.AdReferralsReport>>(empty);
  const [can, setCan] = useState<Sect<m.Cancellations>>(empty);
  const [cp, setCp] = useState<Sect<m.ClubPartners>>(empty);
  const [hub, setHub] = useState<Sect<m.HubReport>>(empty);
  const [cc, setCc] = useState<Sect<m.CancelControl>>(empty);
  const scrolled = useRef(false);
  const first = useFirstLoad(!!perf.data);
  // the time on the printout: the moment of printing (set synchronously before the print layout)
  const [printedAt, setPrintedAt] = useState(() => new Date().toISOString());
  /** «الوجبات المتوقعة» prints alone (one A4 page per branch): its own title and range in the running header */
  const [forecastPrint, setForecastPrint] = useState<string | null>(null);
  const printForecast = (rangeText: string) => {
    flushSync(() => setForecastPrint(rangeText));
    document.body.dataset.printForecast = '1';
    const done = () => {
      delete document.body.dataset.printForecast;
      setForecastPrint(null);
      removeEventListener('afterprint', done);
    };
    addEventListener('afterprint', done);
    window.print();
  };
  useEffect(() => {
    const before = () => flushSync(() => setPrintedAt(new Date().toISOString()));
    addEventListener('beforeprint', before);
    return () => removeEventListener('beforeprint', before);
  }, []);

  useEffect(() => {
    api.branches().then(setBranches).catch(() => setBranches([]));
  }, []);
  const load = useCallback(async () => {
    const run = <T,>(p: Promise<T>, set: (s: Sect<T>) => void) => p.then((data) => set({ data, error: null })).catch((e: Error) => set({ data: null, error: e.message }));
    await Promise.all([
      run(m.reportPerformance(branch, period, cmp), setPerf),
      run(m.reportBehaviour(branch, period), setBeh),
      run(m.reportSources(branch, period), setSrc),
      run(m.reportBookingSources(branch, period), setBsrc),
      run(m.reportAdReferrals(branch, period), setAdr),
      run(m.reportCancellations(branch, period), setCan),
      run(m.reportClubPartners(branch, period), setCp),
      run(m.reportHub(branch, period), setHub),
      run(m.reportCancelControl(branch, period), setCc),
    ]);
  }, [branch, period, cmp]);
  useEffect(() => void load(), [load]);
  useEffect(() => {
    if (!dayParam || scrolled.current || !hub.data) return;
    scrolled.current = true;
    document.getElementById('hub')?.scrollIntoView({ block: 'start' });
  }, [dayParam, hub.data]);

  const scope = branch ? bname(branch) : (perf.data?.branches.map((b) => bn(b)).join(' و') || 'الفرعان');
  const periodText = dateRange(period.from, period.to);
  const cmpText = cmp ? dateRange(cmp.from, cmp.to) : null;

  function exportXlsx() {
    const sheets = buildSheets({ perf: perf.data, beh: beh.data, src: src.data, bsrc: bsrc.data, adr: adr.data, can: can.data, cp: cp.data, hub: hub.data, cc: cc.data, money, scope, periodText, cmpText });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(workbook(sheets));
    a.download = `armada-reports-${period.from}-${period.to}.xlsx`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  return (
    <div className="grid gap-5 reports" data-page="reports">
      {/* print only: the running header and footer of every page (screen: not shown; the frame lets the page flow) */}
      <table className="report-print-frame" role="presentation">
      <thead className="report-print-head" aria-hidden="true" data-print-head><tr><td>
        <div className="report-print-head-in">
          <img src={`${import.meta.env.BASE_URL}logo-bronze.svg`} alt="" className="report-print-logo" />
          <div>
            <p className="report-print-title">{forecastPrint ? 'الوجبات المتوقعة' : 'تقرير الأداء'}</p>
            <p className="num-ar">{forecastPrint ?? <>الفترة: {periodText}{cmpText ? ` · المقارنة: ${cmpText}` : ''} · الفرع: {scope}</>}</p>
          </div>
        </div>
      </td></tr></thead>
      <tbody className="report-print-body"><tr><td>
      <div className="flex flex-wrap items-end gap-3">
        <div className="me-auto">
          <h1 className="text-2xl font-bold">التقارير</h1>
          <p className="text-sm text-ink-muted mt-1 num-ar" data-report-scope>{scope} · {periodText}{cmpText ? ` · المقارنة: ${cmpText}` : ''}</p>
        </div>
        <div className="flex flex-wrap items-end gap-3 print:hidden" data-report-controls>
          <Field label="الفترة" id="rp-period">
            <select id="rp-period" data-tour="report-period" className="field w-auto" value={periodKey} onChange={(e) => setPeriodKey(e.target.value as m.PeriodKey)} data-period>
              {m.PERIOD_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </Field>
          {periodKey === 'custom' && (
            <div className="min-w-[280px]"><DateField mode="range" label="من" endLabel="إلى" start={custom.from} end={custom.to} min="past" max={today} id="rp-custom" onChange={(a, b) => a && b && setCustom({ from: a, to: b })} /></div>
          )}
          <Field label="المقارنة" id="rp-cmp">
            <select id="rp-cmp" data-tour="report-period" className="field w-auto" value={cmpKey} onChange={(e) => setCmpKey(e.target.value as m.CompareKey)} data-compare>
              {m.COMPARE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </Field>
          {cmpKey === 'custom' && (
            <div className="min-w-[280px]"><DateField mode="range" label="مقارنة من" endLabel="إلى" start={cmpCustom.from} end={cmpCustom.to} min="past" id="rp-cmp-custom" onChange={(a, b) => a && b && setCmpCustom({ from: a, to: b })} /></div>
          )}
          <BranchSelect id="rp-branch" label="الفرع" branches={branches} value={branch} onChange={setBranch} allLabel="الفرعان" />
          <button type="button" className="btn btn-ghost" onClick={exportXlsx} disabled={!perf.data} data-action="xlsx" data-tour="report-export"><Icon name="download" size={18} /> Excel</button>
          <button type="button" className="btn btn-ghost" onClick={() => window.print()} data-action="pdf" data-tour="report-export"><Icon name="print" size={18} /> PDF</button>
        </div>
      </div>

      <nav aria-label="أقسام التقرير" className="print:hidden">
        <ul className="flex flex-wrap gap-2" data-report-links>
          {SECTIONS.map((s) => <li key={s.id}><a href={`#${s.id}`} className="chip chip-request" onClick={(e) => { e.preventDefault(); document.getElementById(s.id)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); }}>{s.label}</a></li>)}
        </ul>
      </nav>
      <p className="text-sm text-ink-muted note-scope" data-scope-note>كل الأرقام من الحجوزات المسجّلة في اللوحة. حجوزات المنصات الأخرى تدخل بعد ربط مدير القنوات.</p>
      <Performance s={perf} money={money} first={first} hasCmp={!!cmp} />
      <BehaviourSection s={beh} first={first} />
      <SourcesSection s={src} bs={bsrc} ad={adr} money={money} first={first} />
      <CancelSection s={can} first={first} />
      <CancelControlSection s={cc} first={first} />
      <ClubSection s={cp} first={first} />
      <HubSection s={hub} money={money} first={first} />
      <CommentsSection from={period.from} to={period.to} />
      <ForecastSection branches={branches} branch={branch} onPrint={printForecast} />
      </td></tr></tbody>
      <tfoot className="report-print-foot" aria-hidden="true" data-print-foot><tr><td>
        <div className="report-print-foot-in">
          <span className="num-ar">طُبع في {riyadhDateTimeLong(printedAt)} (بتوقيت الرياض)</span>
          <span>للاستخدام الداخلي</span>
        </div>
      </td></tr></tfoot>
      </table>
    </div>
  );
}

function SectionHead({ id, title }: { id: string; title: string }) {
  return <h2 id={`${id}-h`} className="text-xl font-bold scroll-mt-20">{title}</h2>;
}
function Kpi({ title, how, value, change, k }: { title: string; how: string; value: ReactNode; change?: { text: string; dir: 'up' | 'down' | 'flat' } | null; k: string }) {
  return (
    <div className="card p-3 report-kpi" data-kpi={k}>
      <div className="flex items-center gap-1"><span className="text-xs font-semibold text-ink-muted">{title}</span><HowTip text={how} /></div>
      <div className="text-2xl font-bold mt-1">{value}</div>
      {change !== undefined && <div className="text-xs text-ink-muted mt-1 num-ar" data-change={change?.dir ?? 'none'}>{change ? <>{change.dir === 'up' ? '▲' : change.dir === 'down' ? '▼' : '•'} {change.text} عن فترة المقارنة</> : 'لا بيانات للمقارنة'}</div>}
    </div>
  );
}

// ───────────────────────── الأداء ─────────────────────────
function Performance({ s, money, first, hasCmp }: { s: Sect<m.Performance>; money: boolean; first: boolean; hasCmp: boolean }) {
  const d = s.data;
  const cur = d?.current;
  const prev = d?.compare ?? null;
  const ch = (a: number | null | undefined, b: number | null | undefined, pts = false) => (hasCmp ? m.changeText(a, b, pts) : undefined);
  const daily = d?.daily;
  const n = daily?.current.length ?? 0;
  const every = n > 60 ? 14 : n > 31 ? 7 : n > 14 ? 3 : 1;
  const headMoney = money ? ['الإيراد', 'متوسط سعر الليلة'] : [];
  const rowMoney = (r: { revenue?: number; adr?: number | null }) => (money ? [r.revenue === undefined ? '—' : sar(r.revenue), r.adr == null ? '—' : sar(r.adr)] : []);
  return (
    <section id="performance" aria-labelledby="performance-h" className="grid gap-3 report-section" data-section="performance">
      <SectionHead id="performance" title="الأداء" />
      <ErrorBox error={s.error} />
      {cur && (
        <>
          <div className={`grid grid-cols-2 ${money ? 'md:grid-cols-5' : 'md:grid-cols-3'} gap-3`}>
            <Kpi k="pct" title="المباع من مخزون الموقع" how={m.HOW.avgPct} value={<AnimatedNumber value={cur.pct} first={first} format={(x) => m.pctText(x)} />} change={ch(cur.pct, prev?.pct, true)} />
            {money && cur.revenue !== undefined && <Kpi k="revenue" title="الإيراد" how={m.HOW.revenue} value={<AnimatedNumber value={cur.revenue} first={first} format={(x) => sar(Math.round(x))} />} change={ch(cur.revenue, prev?.revenue)} />}
            {money && cur.adr !== undefined && <Kpi k="adr" title="متوسط سعر الليلة" how={m.HOW.adr} value={cur.adr === null ? '—' : <AnimatedNumber value={cur.adr} first={first} format={(x) => sar(Math.round(x))} />} change={ch(cur.adr, prev?.adr)} />}
            <Kpi k="bookings" title="الحجوزات المؤكدة" how={m.HOW.bookings} value={<AnimatedNumber value={cur.bookings} first={first} />} change={ch(cur.bookings, prev?.bookings)} />
            <Kpi k="nights" title="الليالي المباعة" how={m.HOW.nights} value={<AnimatedNumber value={cur.nights} first={first} />} change={ch(cur.nights, prev?.nights)} />
          </div>
          {daily && (
            <ChartCard title="المباع لكل ليلة" how={m.HOW.dailyCompare} id="perf-daily"
              summary={`نسبة المباع لكل ليلة في الفترة الحالية (متوسط ${m.pctText(cur.pct)})${prev ? ` مقابل فترة المقارنة (متوسط ${m.pctText(prev.pct)})` : ''}.`}
              table={{ head: ['الليلة', 'الفترة الحالية', ...(daily.compare ? ['ليلة المقارنة', 'فترة المقارنة'] : [])], rows: daily.current.map((x, i) => [longDate(x.night), m.pctText(x.pct), ...(daily.compare ? [daily.compare[i] ? longDate(daily.compare[i].night) : '—', m.pctText(daily.compare[i]?.pct)] : [])]) }}>
              <Legend items={[{ key: 'cur', label: 'الفترة الحالية', cls: 's1' }, ...(daily.compare ? [{ key: 'cmp', label: 'فترة المقارنة', cls: 's2', dashed: true }] : [])]} />
              <Lines first={first} label="المباع لكل ليلة" max={100} unit="٪" xLabelEvery={every}
                series={[
                  { key: 'cur', label: 'الفترة الحالية', cls: 's1', points: daily.current.map((x) => ({ label: shortDate(x.night), value: x.pct, tip: `${longDate(x.night)}: ${x.pct === null ? 'مغلق' : m.pctText(x.pct)}` })) },
                  ...(daily.compare ? [{ key: 'cmp', label: 'فترة المقارنة', cls: 's2', dashed: true, points: daily.current.map((_, i) => { const c = daily.compare![i]; return { label: '', value: c?.pct ?? null, tip: c ? `المقارنة ${longDate(c.night)}: ${c.pct === null ? 'مغلق' : m.pctText(c.pct)}` : '' }; }) }] : []),
                ]} />
            </ChartCard>
          )}
          <section className="card p-4" aria-labelledby="perf-table-h" data-perf-table>
            <div className="flex items-start gap-2 mb-3"><h3 id="perf-table-h" className="font-bold">حسب الفرع ونوع الغرفة</h3><HowTip text={m.HOW.table} /></div>
            <DataTable caption="حسب الفرع ونوع الغرفة"
              data={{ head: ['الفرع / نوع الغرفة', 'الليالي', 'المباع', ...headMoney], rows: (d!.branches ?? []).flatMap((b) => [
                ...d!.table.filter((r) => r.branch === b.slug).map((r) => [`${bn(b)} — ${r.name_ar}`, r.nights, m.pctText(r.pct), ...rowMoney(r)]),
                ...d!.subtotals.filter((r) => r.branch === b.slug).map((r) => [`مجموع ${bn(b)}`, r.nights, m.pctText(r.pct), ...rowMoney(r)]),
              ]) }}
              foot={[['الإجمالي', d!.total.nights, m.pctText(d!.total.pct), ...rowMoney(d!.total)]]} />
          </section>
          {/* 6 Dec 2026: the meals revenue apart from the rooms (the room revenue above stays rooms only) */}
          {money && d!.meals && d!.meals.revenue !== undefined && (
            <section className="card p-4" aria-labelledby="perf-meals-h" data-perf-meals>
              <div className="flex items-start gap-2 mb-3"><h3 id="perf-meals-h" className="font-bold">إيراد الوجبات</h3><HowTip text="إجمالي الوجبات في الحجوزات المؤكدة موزّعًا على ليالي الإقامة في الفترة، منفصلًا عن إيراد الغرف." /></div>
              <DataTable caption="إيراد الوجبات حسب الخطة"
                data={{ head: ['الخطة', 'الحجوزات', 'الإيراد'], rows: d!.meals.by_plan.map((x) => [x.name_ar ?? x.plan, x.bookings, x.revenue === undefined ? '—' : sar(x.revenue)]) }}
                foot={[['الإجمالي', d!.meals.by_plan.reduce((a, x) => a + x.bookings, 0), sar(d!.meals.revenue ?? 0)]]} />
              {(d!.meals.by_meal ?? []).length > 0 && (
                <div className="mt-4" data-perf-meals-by-meal>
                  <DataTable caption="إيراد الوجبات حسب الوجبة"
                    data={{ head: ['الوجبة', 'الحجوزات', 'الإيراد'], rows: d!.meals.by_meal!.map((x) => [x.name_ar ?? x.meal, x.bookings, x.revenue === undefined ? '—' : sar(x.revenue)]) }}
                    foot={[['الإجمالي', '—', sar(d!.meals.revenue ?? 0)]]} />
                </div>
              )}
            </section>
          )}
          {/* 13 Dec 2026: the event meals of the period — the people always, the revenue with «الأرقام المالية» only */}
          {(d!.meals?.events ?? []).length > 0 && (
            <section className="card p-4" aria-labelledby="perf-events-h" data-perf-events>
              <div className="flex items-start gap-2 mb-3"><h3 id="perf-events-h" className="font-bold">وجبات المناسبات</h3><HowTip text="المناسبات التي تقع ليلتها في الفترة: الحجوزات المؤكدة التي أضافتها وعدد الأشخاص (كل بالغ وكل طفل)، والإيراد بعد خصم عشاء الخطة عندما تحل محله." /></div>
              <DataTable caption="وجبات المناسبات"
                data={{ head: ['المناسبة', 'الليلة', 'الحجوزات', 'الأشخاص', ...(money ? ['الإيراد'] : [])],
                        rows: d!.meals!.events!.map((x) => [x.name_ar, longDate(x.date), x.bookings, x.people, ...(money ? [x.revenue === undefined ? '—' : sar(x.revenue)] : [])]) }} />
            </section>
          )}
        </>
      )}
    </section>
  );
}

// ───────────────────────── الوجبات المتوقعة ─────────────────────────
/** the band's label from the Settings tiers («حتى 6 سنوات» / «7–12 سنة» / «13 سنة فأكثر»); -1 = no recorded age */
function bandText(b: { key: number; from: number; to: number | null } | undefined, key: string): string {
  if (key === '-1' || !b) return 'بلا عمر مسجَّل';
  if (b.to === null) return `${countWord(b.from, YEAR)} فأكثر`;
  if (b.from === 0) return `حتى ${countWord(b.to, YEAR)}`;
  return `${b.from}–${countWord(b.to, YEAR)}`;
}
function ForecastSection({ branches, branch, onPrint }: { branches: api.Branch[]; branch: string; onPrint: (rangeText: string) => void }) {
  const today = riyadhToday();
  const [range, setRange] = useState<{ from: string; to: string }>(() => {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 6);
    return { from: today, to: d.toISOString().slice(0, 10) };
  });
  const list = branch ? [branch] : branches.map((b) => b.slug);
  const [data, setData] = useState<Record<string, m.MealsForecast>>({});
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    if (!list.length) return;
    Promise.all(list.map((b) => m.reportMealsForecast(b, range.from, range.to).then((x) => [b, x] as const)))
      .then((xs) => live && (setData(Object.fromEntries(xs)), setErr(null)))
      .catch((e) => live && setErr((e as Error).message === 'range' ? 'اختر فترة لا تزيد على 93 يومًا.' : (e as Error).message));
    return () => {
      live = false;
    };
  }, [list.join(), range.from, range.to]);
  const rangeText = dateRange(range.from, range.to);
  function exportXlsx() {
    const sheets: Sheet[] = list.filter((b) => data[b]).map((b) => {
      const f = data[b];
      const { head, rows } = forecastTable(f);
      return { name: `الوجبات ${bname(b)}`, blocks: [{ title: `${bname(b)} · ${rangeText} · من حجوزات الموقع والمساعد واللوحة فقط — لا تشمل حجوزات نزيل.`, rows: [head, ...rows] }] };
    });
    if (!sheets.length) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(workbook(sheets));
    a.download = `armada-meals-forecast-${range.from}-${range.to}.xlsx`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  return (
    <section id="forecast" aria-labelledby="forecast-h" className="grid gap-3 report-section" data-section="forecast">
      <SectionHead id="forecast" title="الوجبات المتوقعة" />
      <p className="text-sm text-ink-muted" data-forecast-scope>من حجوزات الموقع والمساعد واللوحة فقط — لا تشمل حجوزات نزيل.</p>
      <div className="flex flex-wrap items-end gap-3 print:hidden" data-forecast-controls>
        <div className="min-w-[280px]"><DateField mode="range" label="من" endLabel="إلى" start={range.from} end={range.to} min="past" id="fc-range" onChange={(a, b) => a && b && setRange({ from: a, to: b })} /></div>
        <button type="button" className="btn btn-ghost" onClick={exportXlsx} disabled={!Object.keys(data).length} data-action="forecast-xlsx"><Icon name="download" size={18} /> Excel</button>
        <button type="button" className="btn btn-ghost" onClick={() => onPrint(`${rangeText} · من حجوزات الموقع والمساعد واللوحة فقط — لا تشمل حجوزات نزيل.`)} data-action="forecast-print"><Icon name="print" size={18} /> طباعة</button>
      </div>
      <p className="text-xs text-ink-muted">الحجوزات المؤكدة فقط، بلا حجوزات التجربة. يوم كل وجبة من «يُقدَّم في» في «الوجبات والخطط»، والأطفال حسب فئات «أسعار الأطفال». أعداد فقط بلا مبالغ.</p>
      <ErrorBox error={err} />
      {list.filter((b) => data[b]).map((b) => {
        const t = forecastTable(data[b]);
        return (
          <section key={b} className="card p-4 forecast-branch" aria-labelledby={`fc-${b}-h`} data-forecast-branch={b}>
            <h3 id={`fc-${b}-h`} className="font-bold mb-3">{bname(b)}</h3>
            <DataTable caption={`الوجبات المتوقعة — ${bname(b)}`} data={{ head: t.head, rows: t.rows }} />
          </section>
        );
      })}
    </section>
  );
}
/** one row per serving day: for each meal its adults and its children per band; then each event's people */
function forecastTable(f: m.MealsForecast): { head: string[]; rows: (string | number)[][] } {
  const keys = [...f.bands.map((b) => String(b.key))];
  const hasUnknown = f.days.some((d) => [...Object.values(d.meals), ...Object.values(d.events)].some((c) => (c.children?.['-1'] ?? 0) > 0));
  if (hasUnknown) keys.push('-1');
  const meals = f.meals.filter((ml) => f.days.some((d) => d.meals[ml.code]) || ['breakfast', 'lunch', 'dinner'].includes(ml.code));
  const head = ['اليوم'];
  for (const ml of meals) {
    head.push(`${ml.name_ar} · بالغون`);
    for (const k of keys) head.push(`${ml.name_ar} · أطفال ${bandText(f.bands.find((b) => String(b.key) === k), k)}`);
  }
  for (const ev of f.events) head.push(`${ev.name_ar} · أشخاص`);
  const rows = f.days.map((d) => {
    const r: (string | number)[] = [longDate(d.day)];
    for (const ml of meals) {
      const c = d.meals[ml.code];
      r.push(c?.adults ?? 0);
      for (const k of keys) r.push(c?.children?.[k] ?? 0);
    }
    for (const ev of f.events) {
      const c = d.events[ev.id];
      r.push(c ? c.adults + Object.values(c.children ?? {}).reduce((a, n) => a + Number(n), 0) : 0);
    }
    return r;
  });
  return { head, rows };
}

// ───────────────────────── سلوك الحجز ─────────────────────────
function BehaviourSection({ s, first }: { s: Sect<m.Behaviour>; first: boolean }) {
  const d = s.data;
  return (
    <section id="behaviour" aria-labelledby="behaviour-h" className="grid gap-3 report-section" data-section="behaviour">
      <SectionHead id="behaviour" title="سلوك الحجز" />
      <ErrorBox error={s.error} />
      {d && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Kpi k="bookings" title="الحجوزات المؤكدة" how={m.HOW.bookings} value={<AnimatedNumber value={d.bookings} first={first} />} />
            <Kpi k="los" title="متوسط مدة الإقامة" how={m.HOW.los} value={d.avg_los === null ? '—' : <AnimatedNumber value={d.avg_los} first={first} format={(x) => measureWord(x, NIGHT)} />} />
            <Kpi k="lead" title="متوسط الحجز المسبق" how={m.HOW.lead} value={d.avg_lead === null ? '—' : <AnimatedNumber value={d.avg_lead} first={first} format={(x) => measureWord(x, DAY)} />} />
            <Kpi k="same-day" title="حجوزات اليوم نفسه" how={m.HOW.sameDay} value={<AnimatedNumber value={d.same_day_share} first={first} format={(x) => m.pctText(x)} />} />
          </div>
          <div className="grid lg:grid-cols-2 gap-4">
            <ChartCard title="المباع حسب ليلة الأسبوع" how={m.HOW.weekdays} id="weekdays"
              summary={`نسبة المباع حسب ليلة الأسبوع: ${d.weekdays.map((w) => `${DOW[w.dow]} ${m.pctText(w.pct)}`).join('، ')}.`}
              table={{ head: ['الليلة', 'المباع', 'محجوز', 'متاح'], rows: d.weekdays.map((w) => [DOW[w.dow], m.pctText(w.pct), w.sold, w.left]) }}>
              <Bars first={first} label="المباع حسب ليلة الأسبوع" height={180}
                slots={d.weekdays.map((w) => ({ key: String(w.dow), label: DOW[w.dow], shade: w.dow === 4 || w.dow === 5, bars: [{ series: 1, value: w.pct, tip: `${DOW[w.dow]}: ${w.pct === null ? 'مغلق' : `${m.pctText(w.pct)} — محجوز ${w.sold}، متاح ${w.left}`}` }] }))} />
            </ChartCard>
            <ChartCard title="توزيع مدة الإقامة" how={m.HOW.losDist} id="los"
              summary={`الحجوزات حسب عدد الليالي: ${m.LOS_BUCKETS.map((b) => `${b.label} ${d.los[b.key]}`).join('، ')}.`}
              table={{ head: ['المدة', 'الحجوزات'], rows: m.LOS_BUCKETS.map((b) => [b.label, d.los[b.key]]) }}>
              <HBars first={first} rows={m.LOS_BUCKETS.map((b) => ({ key: b.key, label: b.label, value: d.los[b.key], text: String(d.los[b.key]) }))} />
            </ChartCard>
          </div>
        </>
      )}
    </section>
  );
}

// ───────────────────────── المصادر والحملات ─────────────────────────
function SourcesSection({ s, bs, ad, money, first }: { s: Sect<m.SourcesReport>; bs: Sect<m.BookingSourcesReport>; ad: Sect<m.AdReferralsReport>; money: boolean; first: boolean }) {
  const d = s.data;
  const e = bs.data;
  const w = ad.data;
  return (
    <section id="sources" aria-labelledby="sources-h" className="grid gap-3 report-section" data-section="sources">
      <SectionHead id="sources" title="المصادر والحملات" />
      <ErrorBox error={bs.error} />
      {/* «حسب مصدر الحجز» (11 Nov 2026): website = a visitor; the others were picked by staff on an internal device */}
      {e && (
        <ChartCard title="حسب مصدر الحجز" how={m.HOW.bookingSources} id="booking-src"
          summary={e.bookings ? `الحجوزات المؤكدة حسب مصدر الحجز: ${e.sources.map((x) => `${bookingSourceLabel(x.key)} ${x.bookings}`).join('، ')}.` : 'لا حجوزات مؤكدة في الفترة.'}
          table={{ head: ['مصدر الحجز', 'الحجوزات', 'الليالي', ...(money ? ['الإيراد', 'حصة الإيراد'] : [])], rows: e.sources.map((x) => [bookingSourceLabel(x.key), x.bookings, x.nights, ...(money ? [sar(x.revenue ?? 0), m.pctText(x.revenue_share)] : [])]) }}>
          {e.bookings === 0 ? <p className="text-sm text-ink-muted">لا حجوزات مؤكدة في الفترة.</p> : (
            <HBars first={first} rows={e.sources.map((x) => ({ key: x.key, label: bookingSourceLabel(x.key), value: x.bookings, text: money && x.revenue !== undefined ? `${x.bookings} · ${sar(x.revenue)} · ${m.pctText(x.revenue_share)}` : `${x.bookings} · ${nightsWord(x.nights)}` }))} />
          )}
        </ChartCard>
      )}
      <ErrorBox error={s.error} />
      {d && (
        <div className="grid lg:grid-cols-2 gap-4">
          <ChartCard title="حسب مصدر أول زيارة" how={m.HOW.srcTable} id="src"
            summary={d.bookings ? `الحجوزات المؤكدة حسب المصدر: ${d.sources.map((x) => `${m.sourceLabel(x.key)} ${x.bookings}`).join('، ')}.` : 'لا حجوزات مؤكدة في الفترة.'}
            table={{ head: ['المصدر', 'الحجوزات', 'الليالي', ...(money ? ['الإيراد', 'حصة الإيراد'] : [])], rows: d.sources.map((x) => [m.sourceLabel(x.key), x.bookings, x.nights, ...(money ? [sar(x.revenue ?? 0), m.pctText(x.revenue_share)] : [])]) }}>
            {d.bookings === 0 ? <p className="text-sm text-ink-muted">لا حجوزات مؤكدة في الفترة.</p> : (
              <HBars first={first} cls="s2" rows={d.sources.map((x) => ({ key: x.key, label: m.sourceLabel(x.key), value: x.bookings, text: money && x.revenue !== undefined ? `${x.bookings} · ${sar(x.revenue)} · ${m.pctText(x.revenue_share)}` : `${x.bookings} · ${nightsWord(x.nights)}` }))} />
            )}
          </ChartCard>
          <section className="card p-4" aria-labelledby="camp-h" data-campaigns>
            <div className="flex items-start gap-2 mb-3"><h3 id="camp-h" className="font-bold">الحملات (utm_campaign)</h3><HowTip text={m.HOW.campaigns} /></div>
            <DataTable caption="الحملات" data={{ head: ['الحملة', 'المنصة', 'الحجوزات', ...(money ? ['الإيراد', 'متوسط قيمة الحجز'] : [])], rows: d.campaigns.map((c) => [c.campaign, m.sourceLabel(c.platform), c.bookings, ...(money ? [sar(c.revenue ?? 0), sar(c.avg_value ?? 0)] : [])]) }} />
          </section>
        </div>
      )}
      <ErrorBox error={ad.error} />
      {/* «حسب إعلان واتساب» (27 Nov 2026): click-to-WhatsApp ads — internal only, nothing is sent to an ad platform */}
      {w && (
        <section className="card p-4" aria-labelledby="wa-ads-h" data-wa-ads>
          <div className="flex items-start gap-2 mb-3"><h3 id="wa-ads-h" className="font-bold">حسب إعلان واتساب</h3><HowTip text={m.HOW.adReferrals} /></div>
          {w.ads.length === 0 ? <p className="text-sm text-ink-muted">لا محادثات بدأت من إعلان في الفترة.</p> : (
            <DataTable caption="حسب إعلان واتساب" data={{ head: ['الحملة', 'الإعلان', 'المحادثات', 'الحجوزات', 'الليالي', ...(money ? ['الإيراد'] : [])], rows: w.ads.map((a) => [a.campaign ?? 'غير مسمّاة', adText(a), a.conversations, a.bookings, a.nights, ...(money ? [sar(a.revenue ?? 0)] : [])]) }} />
          )}
        </section>
      )}
    </section>
  );
}

/** an ad's line: its headline and ID (Meta's referral carries no campaign name; ad_campaigns maps the ID) */
const adText = (a: { ad_id: string; headline: string | null }) => (a.headline ? `${a.headline} · ${a.ad_id}` : a.ad_id);

// ───────────────────────── الإلغاء والرد ─────────────────────────
function CancelSection({ s, first }: { s: Sect<m.Cancellations>; first: boolean }) {
  const d = s.data;
  return (
    <section id="cancellations" aria-labelledby="cancellations-h" className="grid gap-3 report-section" data-section="cancellations">
      <SectionHead id="cancellations" title="الإلغاء والرد" />
      <ErrorBox error={s.error} />
      {d && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Kpi k="cancel-rate" title="نسبة الإلغاء" how={m.HOW.cancelRate} value={<AnimatedNumber value={d.rate} first={first} format={(x) => m.pctText(x)} />} />
            <Kpi k="cancelled" title="أُلغيت بعد التأكيد" how={m.HOW.cancelRate} value={<span className="num-ar">{d.cancelled} من {d.confirmed}</span>} />
            <Kpi k="reply" title="وقت الرد المعتاد" how={m.HOW.reply} value={<span className="num-ar">{m.durationText(d.reply_median_minutes)}</span>} />
            <Kpi k="partners-reply" title="أول تواصل مع الشركاء (الوسيط)" how={m.HOW.partnersReply} value={<span className="num-ar">{m.durationText(d.partners_median_minutes)}</span>} />
          </div>
          <p className="text-xs text-ink-muted num-ar" data-declined>طلبات أُلغيت قبل تأكيدها: {d.declined} · طلبات حجز في الفترة: {d.requests}، رُدّ على {d.reply_count} منها.</p>
          <ChartCard title="الإلغاء حسب المدة قبل الوصول" how={m.HOW.cancelBuckets} id="cancel-buckets"
            summary={`الحجوزات الملغاة بعد تأكيدها حسب المدة قبل الوصول: ${m.CANCEL_BUCKETS.map((b) => `${b.label} ${d.buckets[b.key]}`).join('، ')}.`}
            table={{ head: ['المدة قبل الوصول', 'الإلغاءات'], rows: m.CANCEL_BUCKETS.map((b) => [b.label, d.buckets[b.key]]) }}>
            <HBars first={first} rows={m.CANCEL_BUCKETS.map((b) => ({ key: b.key, label: b.label, value: d.buckets[b.key], text: String(d.buckets[b.key]) }))} />
          </ChartCard>
        </>
      )}
    </section>
  );
}

// ───────────────────────── الإلغاء وطلبات الإلغاء (6 Dec 2026) ─────────────────────────
const reasonText = (code: string) => (code === 'none' ? 'بلا سبب مسجّل' : cancelReasonStaff(code) ?? code);
function CancelControlSection({ s, first }: { s: Sect<m.CancelControl>; first: boolean }) {
  const d = s.data;
  return (
    <section id="cancel-control" aria-labelledby="cancel-control-h" className="grid gap-3 report-section" data-section="cancel-control">
      <SectionHead id="cancel-control" title="من ألغى ولماذا" />
      <ErrorBox error={s.error} />
      {d && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Kpi k="cc-cancelled" title="الإلغاءات في الفترة" how="كل الحجوزات التي أُلغيت في الفترة (الطلبات والمؤكدة)، بلا حجوزات التجربة." value={<AnimatedNumber value={d.cancelled} first={first} />} />
            <Kpi k="cc-requests" title="طلبات الإلغاء" how="طلبات الإلغاء التي أرسلها موظفون لا يملكون «إلغاء الحجوزات»، أو المساعد لحجز ليس على رقم الضيف." value={<span className="num-ar">موافقة {d.requests.approved} · رفض {d.requests.rejected} · معلّق {d.requests.pending}</span>} />
            <Kpi k="cc-assistant" title="ألغاها المساعد" how="حجوزات ألغاها الضيف بنفسه في محادثة واتساب بعد تأكيد رقم الحجز والتواريخ بالزر، قبل موعد الإلغاء المجاني أو بعده." value={<AnimatedNumber value={d.by_via.assistant} first={first} />} />
            <Kpi k="cc-bot-bookings" title="حجوزات المساعد" how="حجوزات سجّلها المساعد في المحادثة: مؤكدة فورًا، أو حُوّلت للاستقبال لأنها لا تتأكد فورًا." value={<span className="num-ar">مؤكدة {d.assistant_bookings.confirmed} · حُوّلت {d.assistant_bookings.handed_off}</span>} />
          </div>
          <div className="grid lg:grid-cols-2 gap-4">
            <section className="card p-4" aria-labelledby="cc-user-h" data-cc-users>
              <h3 id="cc-user-h" className="font-bold mb-3">حسب من ألغى</h3>
              <DataTable caption="الإلغاءات حسب المستخدم" data={{ head: ['المستخدم', 'الإلغاءات'], rows: d.by_user.map((u) => [u.who, u.n]) }} foot={[['الإجمالي', d.cancelled]]} />
            </section>
            <section className="card p-4" aria-labelledby="cc-reason-h" data-cc-reasons>
              <h3 id="cc-reason-h" className="font-bold mb-3">حسب السبب</h3>
              <DataTable caption="الإلغاءات حسب السبب" data={{ head: ['السبب', 'الإلغاءات'], rows: d.by_reason.map((r) => [reasonText(r.reason), r.n]) }} foot={[['الإجمالي', d.cancelled]]} />
            </section>
          </div>
          <p className="text-xs text-ink-muted num-ar" data-cc-via>من اللوحة {d.by_via.dashboard} · بموافقة على طلب {d.by_via.approval} · المساعد {d.by_via.assistant} · قبل 6 ديسمبر 2026 {d.by_via.before}. إلغاء متأخر (بعد موعد الإلغاء المجاني) {d.late ?? 0} · بانتظار الاسترداد {d.refunds_pending ?? 0}. طلبات المساعد {d.requests.assistant} من {d.requests.total}.</p>
          {d.handoff_reasons.length > 0 && (
            <p className="text-xs text-ink-muted num-ar" data-cc-handoffs>أسباب تحويل حجوزات المساعد: {d.handoff_reasons.map((h) => `${m.BOOK_HANDOFF_LABELS[h.reason] ?? h.reason} ${h.n}`).join('، ')}.</p>
          )}
        </>
      )}
    </section>
  );
}

// ───────────────────────── إياب والشركاء ─────────────────────────
function ClubSection({ s, first }: { s: Sect<m.ClubPartners>; first: boolean }) {
  const d = s.data;
  const wmax = d ? Math.max(4, ...d.weeks.map((w) => w.members)) : 4;
  const funnelTotal = d?.enquiries ?? 0;
  return (
    <section id="club" aria-labelledby="club-h" className="grid gap-3 report-section" data-section="club">
      <SectionHead id="club" title="إياب والشركاء" />
      <ErrorBox error={s.error} />
      {d && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Kpi k="joined" title="أعضاء جدد في الفترة" how={m.HOW.newMembers} value={<AnimatedNumber value={d.joined} first={first} />} />
            <Kpi k="booked-members" title="أعضاء حجزوا في الفترة" how={m.HOW.bookedMembers} value={<AnimatedNumber value={d.booked_members} first={first} />} />
            <Kpi k="unsubscribe" title="نسبة إلغاء الاشتراك" how={m.HOW.unsubscribe} value={<><AnimatedNumber value={d.unsubscribe_rate} first={first} format={(x) => m.pctText(x)} />{d.unsubscribe_rate === null && '—'}</>} />
            <Kpi k="conversion" title="تحويل طلبات الشركاء" how={m.HOW.funnel} value={<><AnimatedNumber value={d.conversion} first={first} format={(x) => m.pctText(x)} />{d.conversion === null && '—'}</>} />
          </div>
          <div className="grid lg:grid-cols-2 gap-4">
            <ChartCard title="أعضاء جدد كل أسبوع" how={m.HOW.newMembers} id="weeks"
              summary={`الأعضاء الجدد كل أسبوع: ${d.weeks.map((w) => `أسبوع ${shortDate(w.week_from)} ${w.members}`).join('، ')}.`}
              table={{ head: ['الأسبوع من', 'الأعضاء الجدد'], rows: d.weeks.map((w) => [longDate(w.week_from), w.members]) }}>
              <Bars first={first} label="أعضاء جدد كل أسبوع" height={180} max={wmax} unit="" xLabelEvery={d.weeks.length > 12 ? 4 : d.weeks.length > 6 ? 2 : 1}
                slots={d.weeks.map((w) => ({ key: w.week_from, label: shortDate(w.week_from), bars: [{ series: 1, value: w.members, tip: `أسبوع ${longDate(w.week_from)}: ${w.members}` }] }))} />
            </ChartCard>
            <ChartCard title="الأعضاء حسب المصدر" how={m.HOW.clubSources} id="club-sources"
              summary={`الأعضاء الحاليون ${d.members}: ${m.CLUB_SOURCE_LABELS.map((x) => `${x.label} ${d.sources[x.key]?.all ?? 0}`).join('، ')}.`}
              table={{ head: ['المصدر', 'الأعضاء', 'الجدد في الفترة'], rows: m.CLUB_SOURCE_LABELS.map((x) => [x.label, d.sources[x.key]?.all ?? 0, d.sources[x.key]?.joined ?? 0]) }}>
              <HBars first={first} rows={m.CLUB_SOURCE_LABELS.map((x) => ({ key: x.key, label: x.label, value: d.sources[x.key]?.all ?? 0, text: `${d.sources[x.key]?.all ?? 0} · جدد ${d.sources[x.key]?.joined ?? 0}` }))} />
            </ChartCard>
          </div>
          <ChartCard title="مسار طلبات الشركاء" how={m.HOW.funnel} id="funnel"
            summary={`طلبات الشركاء في الفترة ${funnelTotal} حسب حالتها الأخيرة: ${m.FUNNEL.map((f) => `${f.label} ${d.funnel[f.key] ?? 0}`).join('، ')}؛ التحويل ${m.pctText(d.conversion)}.`}
            table={{ head: ['الحالة الأخيرة', 'الطلبات'], rows: [...m.FUNNEL.map((f) => [f.label, d.funnel[f.key] ?? 0]), ['مؤرشف', d.funnel.archived ?? 0]] }}>
            <HBars first={first} cls="s2" max={Math.max(1, funnelTotal)} rows={m.FUNNEL.map((f) => ({ key: f.key, label: f.label, value: d.funnel[f.key] ?? 0, text: `${d.funnel[f.key] ?? 0}${funnelTotal ? ` · ${Math.round(((d.funnel[f.key] ?? 0) / funnelTotal) * 1000) / 10}٪` : ''}` }))} />
            {(d.funnel.archived ?? 0) > 0 && <p className="text-xs text-ink-muted mt-2 num-ar">مؤرشف (خارج النسبة): {d.funnel.archived}</p>}
          </ChartCard>
        </>
      )}
    </section>
  );
}

// ───────────────────────── المحادثات والمساعد (Guest Hub H8) ─────────────────────────
/** H9 fix 3 (Ahmed, 17 Nov 2026): the daily report's link (?hub_r=) lands here — «يحتاج قرارك» one click away */
function DecisionsLink() {
  const { me } = useSession();
  const [n, setN] = useState<number | null>(null);
  useEffect(() => {
    if (!api.canView(me, 'knowledge')) return;
    K.decisions().then((r) => setN(r.length)).catch(() => setN(null));
  }, [me]);
  if (!n) return null;
  return (
    <p className="note-amber text-sm no-print" role="status" data-decisions-link>
      يحتاج قرارك: <span className="num">{n}</span> — <Link className="link-bronze" to="/knowledge?tab=decisions">فتح «يحتاج قرارك» في قاعدة المعرفة</Link>
    </p>
  );
}

function HubSection({ s, money, first }: { s: Sect<m.HubReport>; money: boolean; first: boolean }) {
  const d = s.data;
  const t = d ? d.units.reduce((a, u) => ({ conv: a.conv + u.conversations, ai: a.ai + u.assistant_only, ho: a.ho + u.handed_off, q: a.q + u.quoted, bk: a.bk + u.booked, cost: a.cost + Number(u.model_cost_usd ?? 0) }),
    { conv: 0, ai: 0, ho: 0, q: 0, bk: 0, cost: 0 }) : null;
  const share = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null);
  return (
    <section id="hub" aria-labelledby="hub-h" className="grid gap-3 report-section" data-section="hub">
      <SectionHead id="hub" title="المحادثات والمساعد" />
      <ErrorBox error={s.error} />
      <DecisionsLink />
      {d && t && (
        <>
          <div className={`grid grid-cols-2 ${money ? 'md:grid-cols-6' : 'md:grid-cols-5'} gap-3`}>
            <Kpi k="hub-conv" title="المحادثات" how={m.HOW.hubConversations} value={<AnimatedNumber value={t.conv} first={first} />} />
            <Kpi k="hub-ai" title="أجاب عنها المساعد" how={m.HOW.hubConversations} value={<span className="num-ar">{m.pctText(share(t.ai, t.conv))}</span>} />
            <Kpi k="hub-handoff" title="حُوّلت إلى الفريق" how={m.HOW.hubConversations} value={<span className="num-ar">{m.pctText(share(t.ho, t.conv))}</span>} />
            <Kpi k="hub-conversion" title="من عرض السعر إلى الحجز" how={m.HOW.hubConversion} value={<span className="num-ar">{t.q ? `${t.bk} من ${t.q}` : '—'}</span>} />
            <Kpi k="hub-bookings" title="حجوزات المساعد" how={m.HOW.hubBookings} value={<span className="num-ar">فوري {d.bookings.instant} · طلب {d.bookings.request}</span>} />
            {money && d.bookings.revenue !== undefined && <Kpi k="hub-revenue" title="إيراد حجوزات المساعد" how={m.HOW.hubBookings} value={<AnimatedNumber value={d.bookings.revenue} first={first} format={(x) => sar(Math.round(x))} />} />}
          </div>
          {d.by_channel && (
            <p className="text-sm text-ink-muted" data-hub-channels>المحادثات حسب القناة: واتساب <span className="num">{d.by_channel.whatsapp}</span> · انستجرام <span className="num">{d.by_channel.instagram}</span> · ماسنجر <span className="num">{d.by_channel.messenger}</span></p>
          )}
          <section className="card p-4" aria-labelledby="hub-units-h" data-hub-units>
            <div className="flex items-start gap-2 mb-3"><h3 id="hub-units-h" className="font-bold">حسب الوحدة</h3><HowTip text={m.HOW.hubFirstReply} /></div>
            <DataTable caption="المحادثات حسب الوحدة"
              data={{ head: ['الوحدة', 'المحادثات', 'المساعد وحده', 'حُوّلت', 'أول رد للمساعد (الوسيط · 90٪)', 'أول رد للفريق (الوسيط · 90٪)', 'عُرض السعر', 'حُجز', 'تكلفة النماذج'],
                rows: d.units.map((u) => [u.name_ar, u.conversations, u.assistant_only, u.handed_off,
                  `${m.durationText(u.ai_median_min)} · ${m.durationText(u.ai_p90_min)}`, `${m.durationText(u.staff_median_min)} · ${m.durationText(u.staff_p90_min)}`,
                  u.quoted, u.booked, usd(u.model_cost_usd)]) }}
              foot={[['الإجمالي', t.conv, t.ai, t.ho, '', '', t.q, t.bk, usd(t.cost)]]} />
          </section>
          <p className="text-sm flex items-center gap-2" data-hub-no-reply>لم يُرد عليها: <span className="num font-semibold">{d.units.reduce((a, u) => a + (u.no_reply ?? 0), 0)}</span> <HowTip text={m.HOW.hubNoReply} /></p>
          {d.unanswered_open && (
            <p className="text-sm text-ink-muted" data-hub-unanswered>
              المفتوحة الآن: <span className="num font-semibold">{d.unanswered_open.total}</span> — شكاوى <span className="num">{d.unanswered_open.complaint}</span> · دفع وفواتير <span className="num">{d.unanswered_open.payment}</span> · تعديل أو إلغاء <span className="num">{d.unanswered_open.change}</span> · أخرى <span className="num">{d.unanswered_open.other}</span>
            </p>
          )}
          <section className="card p-4" aria-labelledby="hub-standby-h" data-hub-standby>
            <div className="flex items-start gap-2 mb-3"><h3 id="hub-standby-h" className="font-bold">وضع الاستعداد</h3><HowTip text={m.HOW.hubStandby} /></div>
            <DataTable caption="وضع الاستعداد حسب الوحدة"
              data={{ head: ['الوحدة', 'رد الفريق خلال الانتظار', 'رد المساعد بعد الانتظار'],
                rows: d.units.map((u) => [u.name_ar, u.standby_staff ?? 0, u.standby_assistant ?? 0]) }}
              foot={[['الإجمالي', d.units.reduce((a, u) => a + (u.standby_staff ?? 0), 0), d.units.reduce((a, u) => a + (u.standby_assistant ?? 0), 0)]]} />
          </section>
          <div className="grid lg:grid-cols-2 gap-4">
            <ChartCard title="أكثر المواضيع" how={m.HOW.hubTopics} id="hub-topics"
              summary={d.topics.length ? `أكثر المواضيع في الفترة: ${d.topics.map((x) => `${x.label_ar} ${x.count}`).join('، ')}.` : 'لا رسائل في الفترة.'}
              table={{ head: ['الموضوع', 'المرات'], rows: d.topics.map((x) => [x.label_ar, x.count]) }}>
              {d.topics.length === 0 ? <p className="text-sm text-ink-muted">لا رسائل في الفترة.</p> : (
                <HBars first={first} rows={d.topics.map((x) => ({ key: x.key, label: x.label_ar, value: x.count, text: String(x.count) }))} />
              )}
            </ChartCard>
            <section className="card p-4 grid gap-2 content-start" aria-labelledby="hub-cost-h" data-hub-cost>
              <div className="flex items-start gap-2"><h3 id="hub-cost-h" className="font-bold">المبيعات والتكلفة</h3><HowTip text={m.HOW.hubCost} /></div>
              <p className="text-sm num-ar" data-hub-sales>طلبات للمبيعات: القاعة {d.sales_requests.hall} · المجموعات {d.sales_requests.group}</p>
              <p className="text-sm num-ar" data-hub-model>تكلفة النماذج: {usd(t.cost)}</p>
              <p className="text-sm num-ar" data-hub-wa>رسائل واتساب بالقوالب: {d.whatsapp.templates} · تقدير {usd(d.whatsapp.estimate_usd)}</p>
            </section>
          </div>
        </>
      )}
    </section>
  );
}

// ───────────────────────── Excel ─────────────────────────
function buildSheets(x: { perf: m.Performance | null; beh: m.Behaviour | null; src: m.SourcesReport | null; bsrc: m.BookingSourcesReport | null; adr: m.AdReferralsReport | null; can: m.Cancellations | null; cp: m.ClubPartners | null; hub: m.HubReport | null; cc?: m.CancelControl | null; money: boolean; scope: string; periodText: string; cmpText: string | null }): Sheet[] {
  const head = `${x.scope} · ${x.periodText}${x.cmpText ? ` · المقارنة: ${x.cmpText}` : ''} · كل الأرقام من الحجوزات المسجّلة في اللوحة`;
  const sheets: Sheet[] = [];
  const p = x.perf;
  if (p) {
    const mh = x.money ? ['الإيراد', 'متوسط سعر الليلة'] : [];
    const mv = (r: { revenue?: number; adr?: number | null }) => (x.money ? [num(r.revenue), num(r.adr)] : []);
    sheets.push({ name: 'الأداء', blocks: [
      { title: head, rows: [['المؤشر', 'الفترة الحالية', ...(p.compare ? ['فترة المقارنة'] : [])],
        ['المباع من مخزون الموقع (٪)', num(p.current.pct), ...(p.compare ? [num(p.compare.pct)] : [])],
        ...(x.money ? [['الإيراد', num(p.current.revenue), ...(p.compare ? [num(p.compare.revenue)] : [])], ['متوسط سعر الليلة', num(p.current.adr), ...(p.compare ? [num(p.compare.adr)] : [])]] : []),
        ['الحجوزات المؤكدة', p.current.bookings, ...(p.compare ? [p.compare.bookings] : [])],
        ['الليالي المباعة', p.current.nights, ...(p.compare ? [p.compare.nights] : [])]] },
      { title: 'المباع لكل ليلة', rows: [['الليلة', 'الفترة الحالية (٪)', ...(p.daily.compare ? ['ليلة المقارنة', 'فترة المقارنة (٪)'] : [])],
        ...p.daily.current.map((d, i) => [d.night, num(d.pct), ...(p.daily.compare ? [p.daily.compare[i]?.night ?? '', num(p.daily.compare[i]?.pct)] : [])])] },
      { title: 'حسب الفرع ونوع الغرفة', rows: [['الفرع', 'نوع الغرفة', 'الليالي', 'المباع (٪)', ...mh],
        ...p.branches.flatMap((b) => [
          ...p.table.filter((r) => r.branch === b.slug).map((r) => [bn(b), r.name_ar ?? '', r.nights, num(r.pct), ...mv(r)]),
          ...p.subtotals.filter((r) => r.branch === b.slug).map((r) => [`مجموع ${bn(b)}`, '', r.nights, num(r.pct), ...mv(r)]),
        ]),
        ['الإجمالي', '', p.total.nights, num(p.total.pct), ...mv(p.total)]] },
    ] });
  }
  const b = x.beh;
  if (b) sheets.push({ name: 'سلوك الحجز', blocks: [
    { title: head, rows: [['المؤشر', 'القيمة'], ['الحجوزات المؤكدة', b.bookings], ['متوسط مدة الإقامة (ليلة)', num(b.avg_los)], ['متوسط الحجز المسبق (يوم)', num(b.avg_lead)], ['حجوزات اليوم نفسه (٪)', num(b.same_day_share)]] },
    { title: 'المباع حسب ليلة الأسبوع', rows: [['الليلة', 'المباع (٪)', 'محجوز', 'متاح'], ...b.weekdays.map((w) => [DOW[w.dow], num(w.pct), w.sold, w.left])] },
    { title: 'توزيع مدة الإقامة', rows: [['المدة', 'الحجوزات'], ...m.LOS_BUCKETS.map((k) => [k.label, b.los[k.key]])] },
  ] });
  const s = x.src;
  const bs = x.bsrc;
  if (s) sheets.push({ name: 'المصادر والحملات', blocks: [
    ...(bs ? [{ title: `حسب مصدر الحجز · ${head}`, rows: [['مصدر الحجز', 'الحجوزات', 'الليالي', ...(x.money ? ['الإيراد', 'حصة الإيراد (٪)'] : [])], ...bs.sources.map((r) => [bookingSourceLabel(r.key), r.bookings, r.nights, ...(x.money ? [num(r.revenue), num(r.revenue_share)] : [])])] }] : []),
    { title: head, rows: [['المصدر', 'الحجوزات', 'الليالي', ...(x.money ? ['الإيراد', 'حصة الإيراد (٪)'] : [])], ...s.sources.map((r) => [m.sourceLabel(r.key), r.bookings, r.nights, ...(x.money ? [num(r.revenue), num(r.revenue_share)] : [])])] },
    { title: 'الحملات', rows: [['الحملة', 'المنصة', 'الحجوزات', ...(x.money ? ['الإيراد', 'متوسط قيمة الحجز'] : [])], ...s.campaigns.map((c) => [c.campaign, m.sourceLabel(c.platform), c.bookings, ...(x.money ? [num(c.revenue), num(c.avg_value)] : [])])] },
    ...(x.adr ? [{ title: 'حسب إعلان واتساب', rows: [['الحملة', 'الإعلان', 'المحادثات', 'الحجوزات', 'الليالي', ...(x.money ? ['الإيراد'] : [])], ...x.adr.ads.map((a) => [a.campaign ?? 'غير مسمّاة', adText(a), a.conversations, a.bookings, a.nights, ...(x.money ? [num(a.revenue)] : [])])] }] : []),
  ] });
  const c = x.can;
  if (c) sheets.push({ name: 'الإلغاء والرد', blocks: [
    { title: head, rows: [['المؤشر', 'القيمة'], ['نسبة الإلغاء (٪)', num(c.rate)], ['أُلغيت بعد التأكيد', c.cancelled], ['تأكدت', c.confirmed], ['طلبات أُلغيت قبل تأكيدها', c.declined],
      ['وقت الرد المعتاد (دقيقة)', num(c.reply_median_minutes)], ['طلبات رُدّ عليها', c.reply_count], ['أول تواصل مع الشركاء — الوسيط (دقيقة)', num(c.partners_median_minutes)]] },
    { title: 'الإلغاء حسب المدة قبل الوصول', rows: [['المدة', 'الإلغاءات'], ...m.CANCEL_BUCKETS.map((k) => [k.label, c.buckets[k.key]])] },
  ] });
  const cc = x.cc;
  if (cc) sheets.push({ name: 'من ألغى ولماذا', blocks: [
    { title: head, rows: [['المؤشر', 'القيمة'], ['الإلغاءات في الفترة', cc.cancelled], ['إلغاء متأخر (بعد موعد الإلغاء المجاني)', cc.late ?? 0], ['بانتظار الاسترداد', cc.refunds_pending ?? 0], ['من اللوحة', cc.by_via.dashboard], ['بموافقة على طلب', cc.by_via.approval], ['المساعد', cc.by_via.assistant],
      ['طلبات الإلغاء', cc.requests.total], ['وافق عليها', cc.requests.approved], ['رُفضت', cc.requests.rejected], ['معلّقة', cc.requests.pending], ['من المساعد', cc.requests.assistant],
      ['حجوزات المساعد المؤكدة', cc.assistant_bookings.confirmed], ['حجوزات المساعد المحوّلة للاستقبال', cc.assistant_bookings.handed_off]] },
    { title: 'حسب من ألغى', rows: [['المستخدم', 'الإلغاءات'], ...cc.by_user.map((u) => [u.who, u.n])] },
    { title: 'حسب السبب', rows: [['السبب', 'الإلغاءات'], ...cc.by_reason.map((r) => [reasonText(r.reason), r.n])] },
  ] });
  const cp = x.cp;
  if (cp) sheets.push({ name: 'إياب والشركاء', blocks: [
    { title: head, rows: [['المؤشر', 'القيمة'], ['الأعضاء الحاليون', cp.members], ['أعضاء جدد في الفترة', cp.joined], ['أعضاء حجزوا في الفترة', cp.booked_members], ['ألغوا الاشتراك', cp.unsubscribed], ['نسبة إلغاء الاشتراك (٪)', num(cp.unsubscribe_rate)], ['تحويل طلبات الشركاء (٪)', num(cp.conversion)]] },
    { title: 'أعضاء جدد كل أسبوع', rows: [['الأسبوع من', 'الأعضاء الجدد'], ...cp.weeks.map((w) => [w.week_from, w.members])] },
    { title: 'الأعضاء حسب المصدر', rows: [['المصدر', 'الأعضاء', 'الجدد في الفترة'], ...m.CLUB_SOURCE_LABELS.map((k) => [k.label, cp.sources[k.key]?.all ?? 0, cp.sources[k.key]?.joined ?? 0])] },
    { title: 'مسار طلبات الشركاء', rows: [['الحالة الأخيرة', 'الطلبات'], ...m.FUNNEL.map((f) => [f.label, cp.funnel[f.key] ?? 0]), ['مؤرشف', cp.funnel.archived ?? 0]] },
  ] });
  const h = x.hub;
  if (h) sheets.push({ name: 'المحادثات والمساعد', blocks: [
    { title: head, rows: [['الوحدة', 'المحادثات', 'المساعد وحده', 'حُوّلت', 'أول رد للمساعد — الوسيط (دقيقة)', 'أول رد للمساعد — 90٪ (دقيقة)', 'أول رد للفريق — الوسيط (دقيقة)', 'أول رد للفريق — 90٪ (دقيقة)', 'عُرض السعر', 'حُجز', 'تكلفة النماذج (دولار)'],
      ...h.units.map((u) => [u.name_ar, u.conversations, u.assistant_only, u.handed_off, num(u.ai_median_min), num(u.ai_p90_min), num(u.staff_median_min), num(u.staff_p90_min), u.quoted, u.booked, num(u.model_cost_usd)])] },
    { title: 'حجوزات المساعد', rows: [['المؤشر', 'القيمة'], ['تأكيد فوري', h.bookings.instant], ['طلب حجز', h.bookings.request], ['مؤكدة', h.bookings.confirmed], ...(x.money ? [['الإيراد', num(h.bookings.revenue)]] : []),
      ['طلبات القاعة للمبيعات', h.sales_requests.hall], ['طلبات المجموعات للمبيعات', h.sales_requests.group], ['رسائل واتساب بالقوالب', h.whatsapp.templates], ['تقدير تكلفة واتساب (دولار)', num(h.whatsapp.estimate_usd)]] },
    { title: 'لم يُرد عليها', rows: [['الوحدة', 'المحادثات'], ...h.units.map((u) => [u.name_ar, u.no_reply ?? 0]), ...(h.unanswered_open ? [['المفتوحة الآن', h.unanswered_open.total], ['شكاوى', h.unanswered_open.complaint], ['دفع وفواتير', h.unanswered_open.payment], ['تعديل أو إلغاء', h.unanswered_open.change], ['أخرى', h.unanswered_open.other]] : [])] },
    { title: 'وضع الاستعداد', rows: [['الوحدة', 'رد الفريق خلال الانتظار', 'رد المساعد بعد الانتظار'], ...h.units.map((u) => [u.name_ar, u.standby_staff ?? 0, u.standby_assistant ?? 0])] },
    { title: 'أكثر المواضيع', rows: [['الموضوع', 'المرات'], ...h.topics.map((t) => [t.label_ar, t.count])] },
  ] });
  return sheets;
}

/** S2 (26 Nov 2026): the public comments of Instagram and Facebook in the period — by type and what became of them (no text) */
function CommentsSection({ from, to }: { from: string; to: string }) {
  const [d, setD] = useState<CommentCounts | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    commentCounts(from, to).then((x) => live && (setD(x), setErr(null))).catch((e) => live && setErr((e as Error).message));
    return () => {
      live = false;
    };
  }, [from, to]);
  const n = (x: number | undefined) => x ?? 0;
  return (
    <section id="comments" aria-labelledby="comments-h" className="grid gap-3 report-section" data-section="comments" data-tour="report-comments">
      <SectionHead id="comments" title="التعليقات" />
      <ErrorBox error={err} />
      {d && (
        <section className="card p-4" data-comment-counts>
          <p className="text-sm text-ink-muted mb-3">تعليقات انستجرام وفيسبوك العامة في الفترة: <span className="num">{n(d.total)}</span> (انستجرام <span className="num">{n(d.by_kind?.instagram)}</span> · فيسبوك <span className="num">{n(d.by_kind?.facebook)}</span>) — أُرسلت <span className="num">{n(d.private_sent)}</span> رسالة خاصة.</p>
          <DataTable caption="التعليقات حسب النوع"
            data={{ head: ['النوع', 'العدد'], rows: (['question', 'price', 'complaint', 'praise', 'spam', 'other'] as const).map((k) => [COMMENT_CLASS_LABELS[k], n(d.by_class?.[k])]) }}
            foot={[['الإجمالي', n(d.total)]]} />
          <div className="mt-3">
            <DataTable caption="ما حدث للتعليقات"
              data={{ head: ['الحالة', 'العدد'], rows: (['replied', 'handed_off', 'review', 'skipped', 'test', 'failed'] as const).map((k) => [COMMENT_STATE_LABELS[k], n(d.by_state?.[k])]) }} />
          </div>
        </section>
      )}
    </section>
  );
}
