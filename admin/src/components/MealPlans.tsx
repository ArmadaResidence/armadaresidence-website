// «الوجبات والخطط» (Ahmed, 6 Dec 2026 — DECISIONS.md 2026-12-06 «2027 website rates, inventory, meal plans and short
// booking form»; meals, new plans and the periods: Ahmed, 13 Dec 2026 — DECISIONS.md 2026-12-13 «Seasonal meals»):
// Settings' card for
//   • «الوجبات» — the meals (breakfast, lunch and dinner built in; «+ وجبة»: names through LabelPair, the order; a meal on a
//     booking or in a plan is hidden, never deleted);
//   • «أسعار الوجبات» — per guest per night, VAT-inclusive, per branch and meal, with «يسري من» (the site's date picker, today
//     or later): a price in effect is history and is never changed — a new price is a new row from its day; a price not yet
//     in effect can be removed;
//   • «أسعار الأطفال» — the children's tiers (a setting: up to each age a % of the adult price, above the last tier the
//     adult price), for every meal, new ones included;
//   • «الخطط» — the six plans and «+ خطة» (names, its meals, an optional discount, the order; a new plan starts OFF at both
//     branches), each branch's switch with the plan's state today beside it;
//   • «فترات فتح وإيقاف الخطط» — «+ فترة»: the branches, the plans, from / to (the dashboard's range picker), the weekdays, the
//     state «إيقاف البيع» / «فتح البيع», an internal note. A night's state = the newest period covering it, else the switch.
// Every save is one audited batch with a 30 s «تراجع» through revert_batch (and «استرجاع هذا التغيير» in «السجل»), each
// section a DirtyScope, dialogs the shared Modal (× / «إلغاء» only, the unsaved-changes prompt), Western digits. A price of
// breakfast / lunch / dinner, the tiers and a built-in plan ask for the site rebuild (the fees on /policies/ and /faq/);
// availability is read at runtime, so a period, a new meal or a new plan needs none.
import { useEffect, useMemo, useState } from 'react';
import * as api from '../lib/api';
import { useSession } from '../lib/session';
import { BOOKING, BRANCH_NAMES, sar, riyadhToday, countWord, longDate, time12, YEAR, childAgeLabel } from '../lib/format';
import { CancelButton, Confirm, DirtyScope, ErrorBox, Field, Loading, Modal, NumberField, Spinner, useToast } from './ui';
import DateField from './DateField';
import LabelPair from './LabelPair';
import { mealError } from '../lib/meal-errors';

type PriceRow = Awaited<ReturnType<typeof api.mealSettings>>['prices'][number];
type Plan = api.MealPlanApi;
type MealRow = api.MealRowApi;
type Period = api.MealPeriodApi;
type MealEvent = api.MealEventApi;
/** «يُقدَّم في» (13 Dec 2026): which day a meal of a night is served — the forecast report only, never a price */
const SERVE_DAY: Record<'next_morning' | 'same_day', string> = { next_morning: 'اليوم التالي لليلة', same_day: 'نفس يوم الليلة' };
/** an event's cut-off as Riyadh date + «HH:MM» (the dashboard's date picker and a time list — no native date / time input) */
function riyadhParts(ts: string): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(ts));
  const g = (t: string) => parts.find((x) => x.type === t)?.value ?? '';
  return { date: `${g('year')}-${g('month')}-${g('day')}`, time: `${g('hour') === '24' ? '00' : g('hour')}:${g('minute')}` };
}
const TIMES = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
export function seatsText(taken: number, seats: number): string {
  return `المحجوز ${taken} من ${seats}`;
}
interface Tier {
  max_age: number;
  pct: number;
}
type MealSettings = Awaited<ReturnType<typeof api.mealSettings>>;

/** the three meals whose prices the static pages state (/policies/, /faq/): a price change there asks for a rebuild */
const STATIC_MEALS = ['breakfast', 'lunch', 'dinner'];
const DAYS = ['أحد', 'اثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'];
const ALL_DAYS = 127;

/** the price of a meal at a branch on a day: the latest row whose «يسري من» is that day or earlier */
function inEffect(rows: PriceRow[], branch: string, meal: string, day: string): PriceRow | null {
  return rows.filter((r) => r.branch === branch && r.meal === meal && r.effective_from <= day).sort((a, b) => b.effective_from.localeCompare(a.effective_from))[0] ?? null;
}
/** «مفتوحة الآن» / «مغلقة الآن حتى {date}» / «مغلقة الآن — تفتح من {date}» / «مغلقة الآن» */
export function planStatusText(st: api.MealPlanStatus | undefined): string {
  if (!st) return '';
  if (st.open) return 'مفتوحة الآن';
  if (st.reopens && st.until) return `مغلقة الآن حتى ${longDate(st.until)}`;
  if (st.from) return `مغلقة الآن — تفتح من ${longDate(st.from)}`;
  return 'مغلقة الآن';
}
/** «يوجد {n} حجز قائم بهذه الخطة في هذه الفترة — لن يتغير.» with the dashboard's counted forms; '' for none */
export function bookingsNote(n: number): string {
  if (!n) return '';
  const standing = n === 1 ? 'قائم' : n === 2 ? 'قائمان' : n % 100 >= 3 && n % 100 <= 10 ? 'قائمة' : 'قائمًا';
  const change = n === 1 ? 'لن يتغير' : n === 2 ? 'لن يتغيرا' : 'لن تتغير';
  return `يوجد ${countWord(n, BOOKING)} ${standing} بهذه الخطة في هذه الفترة — ${change}.`;
}
const daysText = (mask: number) => (mask === ALL_DAYS ? 'كل الأيام' : DAYS.filter((_, i) => mask & (1 << i)).join('، '));
const PHASE: Record<Period['phase'], string> = { current: 'سارية الآن', upcoming: 'قادمة', ended: 'منتهية' };

function Chip({ on, onClick, children, disabled, ...rest }: { on: boolean; onClick: () => void; children: React.ReactNode; disabled?: boolean } & Record<string, unknown>) {
  return (
    <button type="button" className={`chip-toggle ${on ? 'is-on' : ''}`} aria-pressed={on} onClick={onClick} disabled={disabled} {...(rest as Record<string, unknown>)}>
      {on && (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" data-check>
          <path d="M5 12l5 5L20 7" />
        </svg>
      )}
      {children}
    </button>
  );
}

export default function MealPlans({ branches, onRebuild }: { branches: api.Branch[]; onRebuild: () => Promise<void> }) {
  const { me } = useSession();
  const toast = useToast();
  const editable = api.canEdit(me, 'settings');
  const ro = !editable;
  /** a meal or a plan is the same at every branch: added, renamed or hidden only by a user of every branch */
  const everyBranch = editable && !me?.branch;
  const [s, setS] = useState<MealSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const shown = branches.filter((b) => !me?.branch || b.slug === me.branch);
  const [branch, setBranch] = useState<string>(shown[0]?.slug ?? 'airport-road');
  const [meal, setMeal] = useState<string>('breakfast');
  const [from, setFrom] = useState<string>(riyadhToday());
  const [price, setPrice] = useState<number | null>(null);
  const [tiers, setTiers] = useState<Tier[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [mealDialog, setMealDialog] = useState<MealRow | 'new' | null>(null);
  const [planDialog, setPlanDialog] = useState(false);
  const [periodDialog, setPeriodDialog] = useState<Period | 'new' | null>(null);
  const [periodBranch, setPeriodBranch] = useState<string>(shown[0]?.slug ?? 'airport-road');
  const [toDelete, setToDelete] = useState<{ kind: 'meal' | 'plan' | 'period' | 'event'; key: string; label: string } | null>(null);
  const [eventDialog, setEventDialog] = useState<MealEvent | 'new' | null>(null);
  const [serve, setServe] = useState<Record<string, 'next_morning' | 'same_day'>>({});

  const load = async () => {
    try {
      const r = await api.mealSettings();
      setS(r);
      setTiers(r.child_tiers);
      setPlans(r.plans);
      setServe(Object.fromEntries(r.meals.map((m) => [m.code, m.serve_day ?? 'same_day'])));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    load();
  }, []);
  const mealName = useMemo(() => Object.fromEntries((s?.meals ?? []).map((m) => [m.code, m.name_ar])) as Record<string, string>, [s]);
  if (!s) return error ? <ErrorBox error={error} /> : <Loading />;

  const version = JSON.stringify(s);
  const reload = async () => {
    await load();
  };
  const rebuilt = async () => {
    await load();
    await onRebuild();
  };
  /** one batch, its «تراجع» through revert_batch; `rebuild` when a static page states what changed */
  const undoable = (label: string, batch: string, rebuild: boolean) =>
    toast.undo(label, async () => {
      try {
        await api.revertBatch(batch);
      } catch (e) {
        toast(mealError(e, 'undo'), 'error');
      }
      await (rebuild ? rebuilt() : reload());
    });

  async function savePrice() {
    if (price === null) return;
    setBusy('price');
    try {
      const r = await api.mealPriceSet(branch, meal, from, price);
      const rebuild = STATIC_MEALS.includes(meal);
      undoable(`حُفظ: ${mealName[meal] ?? meal} — ${BRANCH_NAMES[branch] ?? branch} من ${from}`, r.batch_id, rebuild);
      setPrice(null);
      await (rebuild ? rebuilt() : reload());
    } catch (e) {
      toast(mealError(e, 'price'), 'error');
    } finally {
      setBusy(null);
    }
  }
  async function removePrice(row: PriceRow) {
    setBusy(`del-${row.id}`);
    try {
      const r = await api.mealPriceDelete(row.id);
      const rebuild = STATIC_MEALS.includes(row.meal);
      undoable(`حُذف: ${mealName[row.meal] ?? row.meal} من ${row.effective_from}`, r.batch_id, rebuild);
      await (rebuild ? rebuilt() : reload());
    } catch (e) {
      toast(mealError(e, 'delete'), 'error');
    } finally {
      setBusy(null);
    }
  }
  async function saveTiers() {
    setBusy('tiers');
    try {
      const r = await api.setSetting('meal_child_tiers', tiers);
      undoable('حُفظ: شرائح الأطفال', r.batch_id, true);
      await rebuilt();
    } catch (e) {
      toast(mealError(e, 'tiers'), 'error');
    } finally {
      setBusy(null);
    }
  }
  async function savePlan(p: Plan) {
    setBusy(`plan-${p.code}`);
    try {
      const orig = s?.plans.find((x) => x.code === p.code);
      const r = await api.mealPlanSave({ ...p, meals: !p.builtin && JSON.stringify(orig?.meals) !== JSON.stringify(p.meals) ? p.meals : null, active: p.active });
      undoable(`حُفظت الخطة: ${p.name_ar}`, r.batch_id, p.builtin);
      await (p.builtin ? rebuilt() : reload());
    } catch (e) {
      toast(mealError(e, 'plan'), 'error');
    } finally {
      setBusy(null);
    }
  }
  async function removeIt() {
    if (!toDelete) return;
    setBusy('delete');
    try {
      const r = toDelete.kind === 'meal' ? await api.mealDelete(toDelete.key) : toDelete.kind === 'plan' ? await api.mealPlanDelete(toDelete.key) : toDelete.kind === 'event' ? await api.mealEventDelete(toDelete.key) : await api.mealPeriodDelete(toDelete.key);
      undoable(`حُذف: ${toDelete.label}`, r.batch_id, false);
      setToDelete(null);
      await reload();
    } catch (e) {
      toast(mealError(e, toDelete.kind === 'period' ? 'period' : toDelete.kind === 'meal' ? 'meal' : toDelete.kind === 'event' ? 'event' : 'plan'), 'error');
    } finally {
      setBusy(null);
    }
  }
  const setPlan = (code: string, patch: Partial<Plan>) => setPlans(plans.map((p) => (p.code === code ? { ...p, ...patch } : p)));
  async function saveServe(m: MealRow) {
    const v = serve[m.code];
    if (!v) return;
    setBusy(`serve-${m.code}`);
    try {
      const r = await api.mealServeDaySet(m.code, v);
      undoable(`حُفظ: ${m.name_ar} يُقدَّم في ${SERVE_DAY[v]}`, r.batch_id, false);
      await reload();
    } catch (e) {
      toast(mealError(e, 'serve'), 'error');
    } finally {
      setBusy(null);
    }
  }
  async function switchEvent(ev: MealEvent, b: api.MealEventBranchApi) {
    setBusy(`ev-${ev.id}-${b.branch}`);
    try {
      const r = await api.mealEventSwitch(ev.id, b.branch, !b.enabled);
      undoable(`${b.enabled ? 'أُوقفت' : 'شُغّلت'} المناسبة: ${ev.name_ar} — ${BRANCH_NAMES[b.branch] ?? b.branch}`, r.batch_id, false);
      await reload();
    } catch (e) {
      toast(mealError(e, 'event'), 'error');
    } finally {
      setBusy(null);
    }
  }

  const meals = s.meals;
  const activeMeals = meals.filter((m) => m.active);
  const history = s.prices.filter((r) => r.branch === branch).sort((a, b) => a.meal.localeCompare(b.meal) || b.effective_from.localeCompare(a.effective_from));
  const planName = Object.fromEntries(s.plans.map((p) => [p.code, p.name_ar])) as Record<string, string>;
  const periods = s.periods.filter((p) => p.branch === periodBranch);
  const events = s.events ?? [];
  const upcoming = events.filter((e) => e.phase === 'upcoming').sort((a, b) => a.event_date.localeCompare(b.event_date));
  const ended = events.filter((e) => e.phase === 'ended');
  return (
    <section className="card p-5 grid gap-6" aria-labelledby="s-meals" data-meal-plans>
      <div>
        <h2 id="s-meals" className="font-bold text-lg mb-1">الوجبات والخطط</h2>
        <p className="text-sm text-ink-muted">للضيف في الليلة، شامل الضريبة. السعر الساري لا يُعدَّل: السعر الجديد يسري من يومه، ويبقى القديم في السجل. تظهر الأسعار في نموذج الحجز فورًا، وأسعار الإفطار والغداء والعشاء في صفحتي السياسات والأسئلة الشائعة بعد إعادة بناء الموقع (تُطلب تلقائيًا عند الحفظ).</p>
      </div>
      <ErrorBox error={error} />

      {/* ── the meals ── */}
      <div className="grid gap-3" aria-labelledby="s-meal-list" data-meal-list>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="s-meal-list" className="font-bold">الوجبات</h3>
          {everyBranch && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMealDialog('new')} data-action="add-meal">+ وجبة</button>}
        </div>
        <ul className="grid gap-1 text-sm">
          {meals.map((m) => (
            <li key={m.code} className="flex flex-wrap items-center justify-between gap-2 rounded border border-line px-3 py-2" data-meal={m.code}>
              <span>
                <strong>{m.name_ar}</strong> <span className="text-ink-muted" dir="ltr">{m.name_en}</span>
                {!m.active && <span className="chip chip-request ms-2">مخفية</span>}
              </span>
              <span className="flex flex-wrap items-center gap-2">
                <label className="text-xs text-ink-muted" htmlFor={`serve-${m.code}`}>يُقدَّم في</label>
                <select id={`serve-${m.code}`} className="field py-1 text-sm w-auto" value={serve[m.code] ?? 'same_day'} disabled={!everyBranch} onChange={(e) => setServe({ ...serve, [m.code]: e.target.value as 'next_morning' | 'same_day' })} data-serve-day={m.code}>
                  {(['next_morning', 'same_day'] as const).map((v) => <option key={v} value={v}>{SERVE_DAY[v]}</option>)}
                </select>
                {everyBranch && (serve[m.code] ?? 'same_day') !== (m.serve_day ?? 'same_day') && (
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => saveServe(m)} disabled={busy === `serve-${m.code}`} data-action="save-serve-day">{busy === `serve-${m.code}` && <Spinner />} حفظ</button>
                )}
                {everyBranch && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMealDialog(m)} aria-label={`تعديل الوجبة ${m.name_ar}`}>تعديل الوجبة</button>}
              </span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-ink-muted">«يُقدَّم في» يحدد يوم الوجبة في تقرير «الوجبات المتوقعة» فقط، ولا يغيّر أي سعر.</p>
      </div>

      <DirtyScope className="grid gap-3" version={version} data-scope="meal-prices" aria-labelledby="s-meal-prices">
        <h3 id="s-meal-prices" className="font-bold">أسعار الوجبات</h3>
        <div className="grid sm:grid-cols-3 gap-3">
          {shown.map((b) => (
            <div key={b.slug} className="rounded border border-line p-3 text-sm" data-meal-now={b.slug}>
              <div className="font-bold mb-1">{BRANCH_NAMES[b.slug] ?? b.name_ar}</div>
              {activeMeals.map((m) => {
                const now = inEffect(s.prices, b.slug, m.code, s.today);
                return (
                  <div key={m.code} className="flex justify-between gap-2">
                    <span>{m.name_ar}</span>
                    <span className="num">{now ? sar(now.price) : 'غير مُسعَّر'}</span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        {editable && (
          <div className="grid sm:grid-cols-4 gap-3 items-end">
            <Field label="الفرع" id="mp-branch">
              {shown.length > 1 ? (
                <select id="mp-branch" className="field" value={branch} onChange={(e) => setBranch(e.target.value)}>
                  {shown.map((b) => <option key={b.slug} value={b.slug}>{BRANCH_NAMES[b.slug] ?? b.name_ar}</option>)}
                </select>
              ) : (
                <span id="mp-branch" className="block py-2 font-semibold">{BRANCH_NAMES[branch] ?? branch}</span>
              )}
            </Field>
            <Field label="الوجبة" id="mp-meal">
              <select id="mp-meal" className="field" value={meal} onChange={(e) => setMeal(e.target.value)}>
                {activeMeals.map((m) => <option key={m.code} value={m.code}>{m.name_ar}</option>)}
              </select>
            </Field>
            <DateField mode="single" label="يسري من" value={from} onChange={setFrom} min="today" id="mp-from" />
            <Field label="السعر للضيف في الليلة" id="mp-price"><NumberField id="mp-price" value={price} onChange={setPrice} decimal min={0} max={9999} /></Field>
            <button type="button" className="btn btn-primary sm:col-span-4 justify-self-start" onClick={savePrice} disabled={busy === 'price' || price === null || !from} data-action="save-meal-price">
              {busy === 'price' && <Spinner />} حفظ السعر
            </button>
          </div>
        )}
        <details className="text-sm" data-meal-history>
          <summary className="cursor-pointer font-semibold">سجل الأسعار — {BRANCH_NAMES[branch] ?? branch}</summary>
          <table className="w-full mt-2">
            <thead>
              <tr className="text-ink-muted text-start"><th className="text-start py-1">الوجبة</th><th className="text-start">يسري من</th><th className="text-start">السعر</th><th className="text-start">أضافه</th><th></th></tr>
            </thead>
            <tbody>
              {history.map((r) => (
                <tr key={r.id} className="border-t border-line">
                  <td className="py-1">{mealName[r.meal] ?? r.meal}</td>
                  <td className="num" dir="ltr">{r.effective_from}</td>
                  <td className="num">{sar(r.price)}</td>
                  <td>{r.created_by ?? '—'}</td>
                  <td className="text-end">
                    {r.past ? <span className="text-xs text-ink-muted">{inEffect(s.prices, r.branch, r.meal, s.today)?.id === r.id ? 'ساري' : 'سابق'}</span>
                      : editable && <button type="button" className="btn btn-ghost btn-sm" onClick={() => removePrice(r)} disabled={busy === `del-${r.id}`} aria-label={`حذف سعر ${mealName[r.meal] ?? r.meal} من ${r.effective_from}`}>حذف السعر</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </DirtyScope>

      <DirtyScope className="grid gap-3" version={version} data-scope="meal-tiers" aria-labelledby="s-meal-tiers">
        <h3 id="s-meal-tiers" className="font-bold">أسعار الأطفال</h3>
        <p className="text-sm text-ink-muted">لكل الوجبات: حتى كل عمر نسبة من سعر البالغ؛ فوق آخر شريحة يُحسب بسعر البالغ.</p>
        {tiers.map((t, i) => (
          <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-2 items-end">
            <Field label="حتى عمر (سنة)" id={`mt-age-${i}`}><NumberField id={`mt-age-${i}`} value={t.max_age} onChange={(n) => setTiers(tiers.map((x, j) => (j === i ? { ...x, max_age: n ?? 0 } : x)))} min={0} max={17} /></Field>
            <Field label="النسبة من سعر البالغ (%)" id={`mt-pct-${i}`}><NumberField id={`mt-pct-${i}`} value={t.pct} onChange={(n) => setTiers(tiers.map((x, j) => (j === i ? { ...x, pct: n ?? 0 } : x)))} min={0} max={100} /></Field>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTiers(tiers.filter((_, j) => j !== i))} aria-label="حذف الشريحة" disabled={ro}>✕</button>
          </div>
        ))}
        {editable && tiers.length < 5 && (
          <button type="button" className="btn btn-ghost btn-sm justify-self-start" onClick={() => setTiers([...tiers, { max_age: Math.min(17, (tiers.at(-1)?.max_age ?? 0) + 1), pct: 50 }])}>+ شريحة</button>
        )}
        <p className="text-xs text-ink-muted num-ar">الحالي: {tiers.map((t) => `حتى ${countWord(t.max_age, YEAR)} ${t.pct === 0 ? 'مجانًا' : `${t.pct}%`}`).join(' · ')}، وفوق ذلك سعر البالغ.</p>
        {editable && <button type="button" className="btn btn-primary justify-self-start" onClick={saveTiers} disabled={busy === 'tiers'} data-action="save-meal-tiers">{busy === 'tiers' && <Spinner />} حفظ الشرائح</button>}
      </DirtyScope>

      {/* ── the plans ── */}
      <div className="grid gap-3" aria-labelledby="s-meal-plans-list">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="s-meal-plans-list" className="font-bold">الخطط</h3>
          {everyBranch && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPlanDialog(true)} data-action="add-plan">+ خطة</button>}
        </div>
        <p className="text-sm text-ink-muted">سعر الخطة = مجموع وجباتها، إلا إذا حُدّد لها خصم. «الغرفة فقط» متاحة دائمًا. تُعرض الخطة في نموذج الحجز فقط إذا كانت مفتوحة في كل ليلة من الإقامة (حسب الفرع وفترات الفتح والإيقاف) ولكل وجبة فيها سعر في كل ليلة. الخطة الجديدة تبدأ متوقفة في الفرعين.</p>
        {plans.map((p) => {
          const mealsEditable = everyBranch && !p.builtin && !p.booked;
          return (
            <DirtyScope key={p.code} className="rounded border border-line p-3 grid gap-3" version={version} data-scope={`meal-plan-${p.code}`} aria-label={p.name_ar}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong>{p.name_ar}{!p.active && <span className="chip chip-request ms-2">مخفية</span>}</strong>
                <span className="text-xs text-ink-muted">{p.meals.length ? p.meals.map((m) => mealName[m] ?? m).join(' + ') : 'بدون وجبات'}</span>
              </div>
              <LabelPair ar={p.name_ar} en={p.name_en} onChange={(ar, en) => setPlan(p.code, { name_ar: ar, name_en: en })} ids={{ ar: `mpl-ar-${p.code}`, en: `mpl-en-${p.code}` }} labels={{ ar: 'الاسم بالعربية', en: 'الاسم بالإنجليزية' }} disabled={ro} max={40} />
              {mealsEditable && (
                <div className="flex flex-wrap gap-2" role="group" aria-label={`وجبات الخطة ${p.name_ar}`}>
                  {activeMeals.map((m) => (
                    <Chip key={m.code} on={p.meals.includes(m.code)} onClick={() => setPlan(p.code, { meals: p.meals.includes(m.code) ? p.meals.filter((x) => x !== m.code) : [...p.meals, m.code] })} data-plan-meal={`${p.code}:${m.code}`}>{m.name_ar}</Chip>
                  ))}
                </div>
              )}
              {p.code !== 'room_only' && (
                <div className="grid sm:grid-cols-3 gap-3 items-end">
                  <Field label="خصم الخطة (%)" id={`mpl-disc-${p.code}`} hint="اتركه فارغًا لسعر الوجبات كما هو"><NumberField id={`mpl-disc-${p.code}`} value={p.discount_pct} onChange={(n) => setPlan(p.code, { discount_pct: n === 0 ? null : n })} decimal min={0} max={99} /></Field>
                  <Field label="الترتيب" id={`mpl-sort-${p.code}`}><NumberField id={`mpl-sort-${p.code}`} value={p.sort} onChange={(n) => setPlan(p.code, { sort: n ?? 0 })} min={0} max={99} /></Field>
                  <div className="grid gap-1">
                    {shown.map((b) => (
                      <div key={b.slug} className="grid gap-0.5">
                        <label className="flex items-center justify-between gap-3 text-sm">
                          <span>{BRANCH_NAMES[b.slug] ?? b.name_ar}</span>
                          <input type="checkbox" className="size-5 accent-bronze-deep" checked={!!p.branches[b.slug]} disabled={ro} onChange={(e) => setPlan(p.code, { branches: { ...p.branches, [b.slug]: e.target.checked } })} data-switch={`meal-plan:${p.code}:${b.slug}`} />
                        </label>
                        <span className="text-xs text-ink-muted" data-plan-status={`${p.code}:${b.slug}`}>{planStatusText(p.status?.[b.slug])}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {everyBranch && p.code !== 'room_only' && (
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" className="size-5 accent-bronze-deep" checked={!p.active} onChange={(e) => setPlan(p.code, { active: !e.target.checked })} data-plan-hide={p.code} />
                  <span>إخفاء الخطة (لا تُعرض للضيوف في أي فرع)</span>
                </label>
              )}
              {editable && (
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => savePlan(p)} disabled={busy === `plan-${p.code}`} data-action={`save-meal-plan-${p.code}`}>{busy === `plan-${p.code}` && <Spinner />} حفظ الخطة</button>
                  {everyBranch && !p.builtin && !p.booked && (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setToDelete({ kind: 'plan', key: p.code, label: p.name_ar })} aria-label={`حذف الخطة ${p.name_ar}`}>حذف الخطة</button>
                  )}
                </div>
              )}
            </DirtyScope>
          );
        })}
      </div>

      {/* ── the periods ── */}
      <div className="grid gap-3" aria-labelledby="s-meal-periods" data-meal-periods>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="s-meal-periods" className="font-bold">فترات فتح وإيقاف الخطط</h3>
          {editable && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPeriodDialog('new')} data-action="add-period">+ فترة</button>}
        </div>
        <p className="text-sm text-ink-muted">«إيقاف البيع» يوقف الخطة في الفترة ثم تعود كما هي في الفرع. «فتح البيع» يبيع خطة متوقفة في الفترة فقط. إذا تداخلت فترتان فالأحدث هي المعتمدة. الحجوزات القائمة لا تتغير.</p>
        {shown.length > 1 && (
          <div className="flex gap-2" role="group" aria-label="الفرع">
            {shown.map((b) => <Chip key={b.slug} on={periodBranch === b.slug} onClick={() => setPeriodBranch(b.slug)} data-period-branch={b.slug}>{BRANCH_NAMES[b.slug] ?? b.name_ar}</Chip>)}
          </div>
        )}
        {periods.length === 0 ? (
          <p className="text-sm text-ink-muted">لا توجد فترات في {BRANCH_NAMES[periodBranch] ?? periodBranch}.</p>
        ) : (
          <ul className="grid gap-2">
            {periods.map((p) => (
              <li key={p.id} className="rounded border border-line p-3 grid gap-1 text-sm" data-period={p.id} data-phase={p.phase}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong>{planName[p.plan] ?? p.plan} — {p.state === 'closed' ? 'إيقاف البيع' : 'فتح البيع'}</strong>
                  <span className={`chip ${p.phase === 'current' ? 'chip-confirmed' : p.phase === 'upcoming' ? 'chip-request' : 'bg-line text-ink-muted'}`}>{PHASE[p.phase]}</span>
                </div>
                <span>من {longDate(p.start_date)} إلى {longDate(p.end_date)} · {daysText(p.weekdays)}</span>
                {p.note && <span className="text-ink-muted">{p.note}</span>}
                <span className="text-xs text-ink-muted">أضافها {p.created_by ?? '—'}</span>
                {editable && p.phase !== 'ended' && (
                  <div className="flex flex-wrap gap-2 mt-1">
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPeriodDialog(p)} aria-label={`تعديل فترة ${planName[p.plan] ?? p.plan}`}>{p.phase === 'current' ? 'تعديل تاريخ النهاية' : 'تعديل الفترة'}</button>
                    {p.phase === 'upcoming' && (
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setToDelete({ kind: 'period', key: p.id, label: `فترة ${planName[p.plan] ?? p.plan}` })} aria-label={`حذف فترة ${planName[p.plan] ?? p.plan}`}>حذف الفترة</button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* ── event meals («وجبات المناسبات», 13 Dec 2026) ── */}
      <div className="grid gap-3" aria-labelledby="s-meal-events" data-meal-events>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="s-meal-events" className="font-bold">وجبات المناسبات</h3>
          {everyBranch && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEventDialog('new')} data-action="add-event">+ مناسبة</button>}
        </div>
        <p className="text-sm text-ink-muted">وجبة لليلة واحدة (مثل عشاء ليلة رأس السنة) يضيفها الضيف لكل ضيوف الحجز مرة واحدة. كل بالغ وكل طفل مقعد. تظهر للضيف في نموذج الحجز، وفي المساعد عند تشغيل مفتاحه، فقط عندما يكون الفرع مشغَّلًا، وليلتها ضمن الإقامة، وقبل آخر موعد للحجز، والمقاعد تكفي. المقاعد تُحسب من الحجوزات المؤكدة، والإلغاء يعيدها. المناسبة الجديدة متوقفة في كل الفروع.</p>
        {upcoming.length === 0 ? (
          <p className="text-sm text-ink-muted" data-events-empty>لا توجد مناسبات قادمة.</p>
        ) : (
          <ul className="grid gap-2">{upcoming.map((ev) => <EventItem key={ev.id} ev={ev} tiers={s.child_tiers} editable={editable} everyBranch={everyBranch} busy={busy} onSwitch={switchEvent} onEdit={() => setEventDialog(ev)} onDelete={() => setToDelete({ kind: 'event', key: ev.id, label: ev.name_ar })} />)}</ul>
        )}
        {ended.length > 0 && (
          <details>
            <summary className="cursor-pointer text-sm font-semibold">المناسبات المنتهية ({ended.length})</summary>
            <ul className="grid gap-2 mt-2">{ended.map((ev) => <EventItem key={ev.id} ev={ev} tiers={s.child_tiers} editable={false} everyBranch={false} busy={busy} onSwitch={switchEvent} onEdit={() => undefined} onDelete={() => undefined} />)}</ul>
          </details>
        )}
      </div>

      <EventDialog event={eventDialog} branches={shown} everyBranch={everyBranch} today={s.today} tiers={s.child_tiers} onClose={() => setEventDialog(null)} onSaved={async (label, batch) => { setEventDialog(null); undoable(label, batch, false); await reload(); }} />
      <MealDialog meal={mealDialog} meals={meals} onClose={() => setMealDialog(null)} onSaved={async (label, batch) => { setMealDialog(null); undoable(label, batch, false); await reload(); }} onDelete={(m) => { setMealDialog(null); setToDelete({ kind: 'meal', key: m.code, label: m.name_ar }); }} />
      <PlanDialog open={planDialog} meals={activeMeals} plans={s.plans} onClose={() => setPlanDialog(false)} onSaved={async (label, batch) => { setPlanDialog(false); undoable(label, batch, false); await reload(); }} />
      <PeriodDialog period={periodDialog} plans={s.plans.filter((p) => p.code !== 'room_only' && p.active)} branches={shown} defaultBranch={periodBranch} today={s.today} onClose={() => setPeriodDialog(null)} onSaved={async (label, batch, bookings) => { setPeriodDialog(null); undoable(bookings ? `${label} — ${bookingsNote(bookings)}` : label, batch, false); await reload(); }} />
      <Confirm open={!!toDelete} title={toDelete?.kind === 'period' ? 'حذف الفترة' : toDelete?.kind === 'meal' ? 'حذف الوجبة' : toDelete?.kind === 'event' ? 'حذف المناسبة' : 'حذف الخطة'} body={toDelete ? `حذف «${toDelete.label}»؟ يمكنك التراجع خلال 30 ثانية أو من «السجل».` : ''} confirmLabel={toDelete?.kind === 'period' ? 'حذف الفترة' : toDelete?.kind === 'meal' ? 'حذف الوجبة' : toDelete?.kind === 'event' ? 'حذف المناسبة' : 'حذف الخطة'} danger busy={busy === 'delete'} onConfirm={removeIt} onClose={() => setToDelete(null)} />
    </section>
  );
}

function MealDialog({ meal, meals, onClose, onSaved, onDelete }: { meal: MealRow | 'new' | null; meals: MealRow[]; onClose: () => void; onSaved: (label: string, batch: string) => Promise<void>; onDelete: (m: MealRow) => void }) {
  const toast = useToast();
  const isNew = meal === 'new';
  const m = meal && meal !== 'new' ? meal : null;
  const [ar, setAr] = useState('');
  const [en, setEn] = useState('');
  const [sort, setSort] = useState<number | null>(0);
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setAr(m?.name_ar ?? '');
    setEn(m?.name_en ?? '');
    setSort(m ? m.sort : Math.min(99, Math.max(0, ...meals.map((x) => x.sort)) + 1));
    setHidden(m ? !m.active : false);
  }, [meal]);
  async function save() {
    setBusy(true);
    try {
      const r = await api.mealSave(m?.code ?? null, ar, en, sort ?? 0, !hidden);
      await onSaved(isNew ? `أُضيفت الوجبة: ${ar}` : `حُفظت الوجبة: ${ar}`, r.batch_id);
    } catch (e) {
      toast(mealError(e, 'meal'), 'error');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open={!!meal} onClose={onClose} title={isNew ? 'وجبة جديدة' : `تعديل الوجبة: ${m?.name_ar ?? ''}`} busy={busy} draftKey={`meal:${m?.code ?? 'new'}`}>
      <div className="grid gap-3">
        <LabelPair ar={ar} en={en} onChange={(a, e) => { setAr(a); setEn(e); }} ids={{ ar: 'meal-ar', en: 'meal-en' }} labels={{ ar: 'اسم الوجبة بالعربية', en: 'اسم الوجبة بالإنجليزية' }} max={40} />
        {isNew && <p className="text-xs text-ink-muted">يُصنع رمز الوجبة من اسمها الإنجليزي مرة واحدة ولا يتغير. أضف سعرها لكل فرع من «أسعار الوجبات» بعد الحفظ.</p>}
        <Field label="الترتيب" id="meal-sort"><NumberField id="meal-sort" value={sort} onChange={setSort} min={0} max={99} /></Field>
        {m && !m.builtin && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-5 accent-bronze-deep" checked={hidden} onChange={(e) => setHidden(e.target.checked)} data-meal-hide />
            <span>إخفاء الوجبة (لا تظهر عند إنشاء خطة جديدة)</span>
          </label>
        )}
        <div className="flex flex-wrap gap-2 justify-end mt-2 dialog-actions">
          {m && !m.builtin && !m.booked && m.in_plans === 0 && (
            <button type="button" className="btn btn-ghost me-auto" onClick={() => onDelete(m)} disabled={busy}>حذف الوجبة</button>
          )}
          <CancelButton disabled={busy} />
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy || ar.trim().length < 2 || en.trim().length < 2} data-action="save-meal">{busy && <Spinner />} حفظ الوجبة</button>
        </div>
      </div>
    </Modal>
  );
}

function PlanDialog({ open, meals, plans, onClose, onSaved }: { open: boolean; meals: MealRow[]; plans: Plan[]; onClose: () => void; onSaved: (label: string, batch: string) => Promise<void> }) {
  const toast = useToast();
  const [ar, setAr] = useState('');
  const [en, setEn] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const [discount, setDiscount] = useState<number | null>(null);
  const [sort, setSort] = useState<number | null>(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setAr('');
    setEn('');
    setChosen([]);
    setDiscount(null);
    setSort(Math.min(99, Math.max(0, ...plans.map((p) => p.sort)) + 1));
  }, [open]);
  async function save() {
    setBusy(true);
    try {
      const r = await api.mealPlanCreate({ name_ar: ar, name_en: en, meals: chosen, discount_pct: discount, sort: sort ?? 0 });
      await onSaved(`أُضيفت الخطة: ${ar} (متوقفة في الفرعين)`, r.batch_id);
    } catch (e) {
      toast(mealError(e, 'plan'), 'error');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open={open} onClose={onClose} title="خطة جديدة" busy={busy} draftKey="meal-plan:new">
      <div className="grid gap-3">
        <LabelPair ar={ar} en={en} onChange={(a, e) => { setAr(a); setEn(e); }} ids={{ ar: 'plan-ar', en: 'plan-en' }} labels={{ ar: 'اسم الخطة بالعربية', en: 'اسم الخطة بالإنجليزية' }} max={40} />
        <div className="grid gap-1">
          <span className="text-sm font-semibold" id="plan-meals-label">وجبات الخطة</span>
          <div className="flex flex-wrap gap-2" role="group" aria-labelledby="plan-meals-label">
            {meals.map((m) => (
              <Chip key={m.code} on={chosen.includes(m.code)} onClick={() => setChosen(chosen.includes(m.code) ? chosen.filter((x) => x !== m.code) : [...chosen, m.code])} data-new-plan-meal={m.code}>{m.name_ar}</Chip>
            ))}
          </div>
        </div>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="خصم الخطة (%)" id="plan-disc" hint="اتركه فارغًا لسعر الوجبات كما هو"><NumberField id="plan-disc" value={discount} onChange={(n) => setDiscount(n === 0 ? null : n)} decimal min={0} max={99} /></Field>
          <Field label="الترتيب" id="plan-sort"><NumberField id="plan-sort" value={sort} onChange={setSort} min={0} max={99} /></Field>
        </div>
        <p className="text-xs text-ink-muted">تبدأ الخطة متوقفة في الفرعين. افتحها لفترة من «فترات فتح وإيقاف الخطط»، أو شغّلها في الفرع من بطاقتها.</p>
        <div className="flex gap-2 justify-end mt-2 dialog-actions">
          <CancelButton disabled={busy} />
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy || ar.trim().length < 2 || en.trim().length < 2 || chosen.length === 0} data-action="save-new-plan">{busy && <Spinner />} إضافة الخطة</button>
        </div>
      </div>
    </Modal>
  );
}

function PeriodDialog({ period, plans, branches, defaultBranch, today, onClose, onSaved }: {
  period: Period | 'new' | null; plans: Plan[]; branches: api.Branch[]; defaultBranch: string; today: string; onClose: () => void;
  onSaved: (label: string, batch: string, bookings: number) => Promise<void>;
}) {
  const toast = useToast();
  const isNew = period === 'new';
  const p = period && period !== 'new' ? period : null;
  const current = p?.phase === 'current';
  const [br, setBr] = useState<string[]>([]);
  const [pl, setPl] = useState<string[]>([]);
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState(today);
  const [days, setDays] = useState(ALL_DAYS);
  const [state, setState] = useState<'closed' | 'open'>('closed');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!period) return;
    setBr(p ? [p.branch] : [defaultBranch]);
    setPl(p ? [p.plan] : []);
    setStart(p?.start_date ?? today);
    setEnd(p?.end_date ?? today);
    setDays(p?.weekdays ?? ALL_DAYS);
    setState(p?.state ?? 'closed');
    setNote(p?.note ?? '');
    setCount(0);
  }, [period]);
  // the bookings already made in the period (information only): read again as the choice changes
  useEffect(() => {
    if (!period || state !== 'closed' || !br.length || !pl.length || !start || !end || end < start || !days) {
      setCount(0);
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      api.mealPeriodBookings(br, pl, start, end, days).then((r) => live && setCount(Number(r.count) || 0)).catch(() => live && setCount(0));
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [period, state, br.join(), pl.join(), start, end, days]);
  async function save() {
    setBusy(true);
    try {
      const r = await api.mealPeriodSave({ id: p?.id ?? null, branches: br, plans: pl, start, end, weekdays: days, state, note });
      const names = pl.map((c) => plans.find((x) => x.code === c)?.name_ar ?? c).join('، ');
      await onSaved(`${isNew ? 'أُضيفت' : 'حُفظت'} فترة ${state === 'closed' ? 'إيقاف' : 'فتح'}: ${names}`, r.batch_id, Number(r.bookings) || 0);
    } catch (e) {
      toast(mealError(e, 'period'), 'error');
    } finally {
      setBusy(false);
    }
  }
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const fixed = !!p; // an edit keeps its branch and plan
  return (
    <Modal open={!!period} onClose={onClose} title={isNew ? 'فترة جديدة' : current ? 'تعديل تاريخ نهاية الفترة' : 'تعديل الفترة'} busy={busy} draftKey={`meal-period:${p?.id ?? 'new'}`} wide>
      <div className="grid gap-4">
        <div className="grid gap-1">
          <span className="text-sm font-semibold" id="pd-branch-label">الفرع</span>
          {branches.length > 1 && !fixed ? (
            <div className="flex flex-wrap gap-2" role="group" aria-labelledby="pd-branch-label">
              {branches.map((b) => <Chip key={b.slug} on={br.includes(b.slug)} onClick={() => setBr(toggle(br, b.slug))} data-pd-branch={b.slug}>{BRANCH_NAMES[b.slug] ?? b.name_ar}</Chip>)}
            </div>
          ) : (
            <span className="text-sm">{br.map((b) => BRANCH_NAMES[b] ?? b).join('، ')}</span>
          )}
        </div>
        <div className="grid gap-1">
          <span className="text-sm font-semibold" id="pd-plan-label">الخطط</span>
          {fixed ? (
            <span className="text-sm">{plans.find((x) => x.code === p?.plan)?.name_ar ?? p?.plan}</span>
          ) : (
            <div className="flex flex-wrap gap-2" role="group" aria-labelledby="pd-plan-label">
              {plans.map((x) => <Chip key={x.code} on={pl.includes(x.code)} onClick={() => setPl(toggle(pl, x.code))} data-pd-plan={x.code}>{x.name_ar}</Chip>)}
            </div>
          )}
        </div>
        {current ? (
          <>
            <p className="text-sm">بدأت الفترة {longDate(start)}. يتغير تاريخ نهايتها فقط، ولا يكون قبل اليوم.</p>
            <DateField mode="single" label="إلى" value={end} onChange={setEnd} min="today" id="pd-end" />
          </>
        ) : (
          <DateField mode="range" label="من" endLabel="إلى" start={start} end={end} onChange={(a, b) => { setStart(a); setEnd(b || a); }} min="today" id="pd-range" />
        )}
        {!current && (
          <>
            <div className="grid gap-1">
              <span className="text-sm font-semibold" id="pd-days-label">أيام الأسبوع</span>
              <div className="flex flex-wrap gap-2" role="group" aria-labelledby="pd-days-label">
                <Chip on={days === ALL_DAYS} onClick={() => setDays(days === ALL_DAYS ? 0 : ALL_DAYS)} data-pd-day="all">كل الأيام</Chip>
                {DAYS.map((d, i) => <Chip key={i} on={(days & (1 << i)) !== 0} onClick={() => setDays(days ^ (1 << i))} data-pd-day={i}>{d}</Chip>)}
              </div>
            </div>
            <div className="grid gap-1">
              <span className="text-sm font-semibold" id="pd-state-label">الحالة</span>
              <div className="flex flex-wrap gap-2" role="group" aria-labelledby="pd-state-label">
                <Chip on={state === 'closed'} onClick={() => setState('closed')} data-pd-state="closed">إيقاف البيع</Chip>
                <Chip on={state === 'open'} onClick={() => setState('open')} data-pd-state="open">فتح البيع</Chip>
              </div>
            </div>
            <Field label="ملاحظة داخلية" id="pd-note" hint="لا تظهر للضيف">
              <input id="pd-note" className="field" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
            </Field>
          </>
        )}
        <p className="text-sm text-ink-muted">تتداخل مع فترة سابقة؟ الأحدث هي المعتمدة.</p>
        {state === 'closed' && count > 0 && <p className="text-sm font-semibold" role="status" data-period-bookings>{bookingsNote(count)}</p>}
        <div className="flex gap-2 justify-end mt-2 dialog-actions">
          <CancelButton disabled={busy} />
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy || !br.length || !pl.length || !start || !end || end < start || !days} data-action="save-period">{busy && <Spinner />} حفظ الفترة</button>
        </div>
      </div>
    </Modal>
  );
}

/** the Settings bands of «أسعار الأطفال» (13 Dec 2026): each with its range and, for an event, its own percentage (null = the
 *  Settings one). An event keeps exactly the Settings age limits; a percentage for a limit Settings no longer has is left out. */
function eventPcts(tiers: Tier[], own: Tier[] | null): { max_age: number; band: string; pct: number | null }[] {
  const sorted = [...tiers].sort((a, b) => a.max_age - b.max_age);
  return sorted.map((t, i) => ({
    max_age: t.max_age,
    band: i === 0 ? `حتى ${childAgeLabel(t.max_age)}` : `${sorted[i - 1].max_age + 1}–${childAgeLabel(t.max_age)}`,
    pct: own ? (own.find((o) => o.max_age === t.max_age)?.pct ?? null) : t.pct,
  }));
}
function ownPcts(tiers: Tier[], pcts: (number | null)[]): Tier[] | null {
  const out = [...tiers].sort((a, b) => a.max_age - b.max_age).flatMap((t, i) => (pcts[i] === null || pcts[i] === undefined ? [] : [{ max_age: t.max_age, pct: Number(pcts[i]) }]));
  return out.length ? out : null;
}

function EventItem({ ev, tiers, editable, everyBranch, busy, onSwitch, onEdit, onDelete }: {
  ev: MealEvent; tiers: Tier[]; editable: boolean; everyBranch: boolean; busy: string | null;
  onSwitch: (ev: MealEvent, b: api.MealEventBranchApi) => void; onEdit: () => void; onDelete: () => void;
}) {
  return (
    <li className="rounded border border-line p-3 grid gap-2 text-sm" data-event={ev.id} data-phase={ev.phase}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span><strong>{ev.name_ar}</strong> <span className="text-ink-muted" dir="ltr">{ev.name_en}</span></span>
        <span className="text-ink-muted">ليلة {longDate(ev.event_date)}</span>
      </div>
      {ev.description_ar && <span className="text-ink-muted">{ev.description_ar}</span>}
      {ev.child_tiers && <span className="text-xs text-ink-muted num-ar" data-event-pcts>نسب أطفال خاصة: {eventPcts(tiers, ev.child_tiers).filter((x) => x.pct !== null).map((x) => `${x.band} ${x.pct === 0 ? 'مجانًا' : `${x.pct}%`}`).join(' · ')}</span>}
      <ul className="grid gap-1">
        {ev.branches.map((b) => {
          const c = riyadhParts(b.cutoff_at);
          return (
            <li key={b.branch} className="flex flex-wrap items-center justify-between gap-2 rounded bg-porcelain px-2 py-1.5" data-event-branch={b.branch}>
              <span>
                <strong>{BRANCH_NAMES[b.branch] ?? b.branch}</strong> · {sar(b.price_adult)} للبالغ · <span data-seats>{seatsText(b.taken, b.seats)}</span>
                {' '}· آخر موعد {longDate(c.date)} {time12(c.time)}{b.replaces_dinner ? ' · يحل محل عشاء الخطة' : ''}
              </span>
              <span className="flex items-center gap-2">
                <span className={`chip ${b.enabled ? 'chip-confirmed' : 'bg-line text-ink-muted'}`}>{b.enabled ? 'مشغَّلة' : 'متوقفة'}</span>
                {editable && ev.phase === 'upcoming' && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => onSwitch(ev, b)} disabled={busy === `ev-${ev.id}-${b.branch}`} aria-pressed={b.enabled}
                    aria-label={`${b.enabled ? 'إيقاف' : 'تشغيل'} ${ev.name_ar} في ${BRANCH_NAMES[b.branch] ?? b.branch}`} data-event-switch={b.branch}>
                    {busy === `ev-${ev.id}-${b.branch}` && <Spinner />} {b.enabled ? 'إيقاف' : 'تشغيل'}
                  </button>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      {ev.held && <p className="text-xs text-ink-muted" data-event-locked>عليها حجوزات: لا يتغير تاريخها ولا سعرها ولا خيار العشاء، ولا تُحذف. يمكنك إيقافها أو زيادة المقاعد.</p>}
      {editable && ev.phase === 'upcoming' && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onEdit} aria-label={`تعديل المناسبة ${ev.name_ar}`}>تعديل المناسبة</button>
          {everyBranch && !ev.booked && <button type="button" className="btn btn-ghost btn-sm" onClick={onDelete} aria-label={`حذف المناسبة ${ev.name_ar}`}>حذف المناسبة</button>}
        </div>
      )}
    </li>
  );
}

type EventBranchForm = { branch: string; on: boolean; enabled: boolean; price: number | null; seats: number | null; cutDate: string; cutTime: string; replaces: boolean; held: boolean; taken: number };
function EventDialog({ event, branches, everyBranch, today, tiers, onClose, onSaved }: {
  event: MealEvent | 'new' | null; branches: api.Branch[]; everyBranch: boolean; today: string; tiers: Tier[];
  onClose: () => void; onSaved: (label: string, batch: string) => Promise<void>;
}) {
  const toast = useToast();
  const isNew = event === 'new';
  const ev = event && event !== 'new' ? event : null;
  const [ar, setAr] = useState('');
  const [en, setEn] = useState('');
  const [dar, setDar] = useState('');
  const [den, setDen] = useState('');
  const [date, setDate] = useState(today);
  const [pcts, setPcts] = useState<(number | null)[]>([]);
  const [rows, setRows] = useState<EventBranchForm[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!event) return;
    setAr(ev?.name_ar ?? '');
    setEn(ev?.name_en ?? '');
    setDar(ev?.description_ar ?? '');
    setDen(ev?.description_en ?? '');
    setDate(ev?.event_date ?? today);
    setPcts(eventPcts(tiers, ev?.child_tiers ?? []).map((x) => x.pct));
    setRows(branches.map((b) => {
      const x = ev?.branches.find((y) => y.branch === b.slug);
      const c = x ? riyadhParts(x.cutoff_at) : null;
      return { branch: b.slug, on: isNew || !!x, enabled: x?.enabled ?? false, price: x ? Number(x.price_adult) : null, seats: x ? x.seats : null,
               cutDate: c?.date ?? '', cutTime: c?.time ?? '18:00', replaces: x?.replaces_dinner ?? false, held: x?.held ?? false, taken: x?.taken ?? 0 };
    }));
  }, [event]);
  const held = !!ev?.held;
  /** the event's own fields belong to every branch (like a meal); fixed once a booking holds it (the date and the tiers) */
  const ownLocked = !everyBranch;
  const set = (i: number, patch: Partial<EventBranchForm>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const chosen = rows.filter((r) => r.on);
  const pctsOk = pcts.every((n) => n === null || (n >= 0 && n <= 100));
  const ready = pctsOk && ar.trim().length >= 2 && en.trim().length >= 2 && !!date && chosen.length > 0 && chosen.every((r) => r.price !== null && r.price > 0 && r.seats !== null && r.seats >= 1 && !!r.cutDate && !!r.cutTime);
  async function save() {
    setBusy(true);
    try {
      const r = await api.mealEventSave({
        id: ev?.id ?? null, name_ar: ar.trim(), name_en: en.trim(), description_ar: dar.trim(), description_en: den.trim(), date,
        // a held event keeps what it had; otherwise the Settings bands that have a percentage (none → the Settings ones)
        child_tiers: held ? (ev?.child_tiers ?? null) : ownPcts(tiers, pcts),
        branches: chosen.map((x) => ({ branch: x.branch, enabled: x.enabled, price_adult: Number(x.price), seats: Number(x.seats), cutoff_at: `${x.cutDate}T${x.cutTime}:00+03:00`, replaces_dinner: x.replaces })),
      });
      await onSaved(`${isNew ? 'أُضيفت' : 'حُفظت'} المناسبة: ${ar.trim()}`, r.batch_id);
    } catch (e) {
      toast(mealError(e, 'event'), 'error');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open={!!event} onClose={onClose} title={isNew ? 'مناسبة جديدة' : `تعديل المناسبة: ${ev?.name_ar ?? ''}`} busy={busy} draftKey={`meal-event:${ev?.id ?? 'new'}`} wide>
      <div className="grid gap-4">
        <LabelPair ar={ar} en={en} onChange={(a, e) => { setAr(a); setEn(e); }} ids={{ ar: 'ev-ar', en: 'ev-en' }} labels={{ ar: 'اسم المناسبة بالعربية', en: 'اسم المناسبة بالإنجليزية' }} kind="alt" max={60} disabled={ownLocked} />
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="وصف قصير بالعربية (اختياري)" id="ev-dar" hint="سطر واحد يراه الضيف تحت الاسم">
            <input id="ev-dar" className="field" value={dar} maxLength={140} onChange={(e) => setDar(e.target.value)} disabled={ownLocked} />
          </Field>
          <Field label="وصف قصير بالإنجليزية (اختياري)" id="ev-den">
            <input id="ev-den" className="field" dir="ltr" value={den} maxLength={140} onChange={(e) => setDen(e.target.value)} disabled={ownLocked} />
          </Field>
        </div>
        <DateField mode="single" label="ليلة المناسبة" value={date} onChange={setDate} min="today" id="ev-date" disabled={ownLocked || held} />
        {held && <p className="text-xs text-ink-muted" data-event-locked>عليها حجوزات، فلا يتغير تاريخها ولا نسب أطفالها.</p>}
        <div className="grid gap-2" data-event-pcts-edit>
          <p className="text-sm font-semibold">نسب الأطفال الخاصة بالمناسبة (وإلا تُستخدم نسب «أسعار الأطفال»)</p>
          {eventPcts(tiers, null).map((x, i) => (
            <div key={x.max_age} className="grid grid-cols-[1fr_1fr] gap-2 items-end" data-event-band={i}>
              <p className="text-sm num-ar pb-2" data-event-band-label>{x.band}</p>
              <Field label="النسبة من سعر البالغ (%)" id={`evt-pct-${i}`} hint={`في «أسعار الأطفال»: ${x.pct === 0 ? 'مجانًا' : `${x.pct}%`}`}>
                <NumberField id={`evt-pct-${i}`} value={pcts[i] ?? null} onChange={(n) => setPcts(pcts.map((v, j) => (j === i ? n : v)))} min={0} max={100} disabled={ownLocked || held} />
              </Field>
            </div>
          ))}
        </div>
        {rows.map((r, i) => (
          <fieldset key={r.branch} className="rounded border border-line p-3 grid gap-3" data-ev-branch={r.branch}>
            <legend className="px-1 text-sm font-semibold">{BRANCH_NAMES[r.branch] ?? r.branch}</legend>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="size-5 accent-bronze-deep" checked={r.on} onChange={(e) => set(i, { on: e.target.checked })} disabled={r.held} data-ev-include />
              <span>تُقدَّم في هذا الفرع</span>
            </label>
            {r.on && (
              <>
                <div className="grid sm:grid-cols-2 gap-3">
                  <Field label="سعر البالغ شامل الضريبة (ريال)" id={`ev-price-${r.branch}`}><NumberField id={`ev-price-${r.branch}`} value={r.price} onChange={(n) => set(i, { price: n })} decimal min={0} max={100000} disabled={r.held} /></Field>
                  <Field label="عدد المقاعد" id={`ev-seats-${r.branch}`} hint={r.taken ? `المحجوز الآن ${r.taken}` : undefined}><NumberField id={`ev-seats-${r.branch}`} value={r.seats} onChange={(n) => set(i, { seats: n })} min={1} max={5000} /></Field>
                </div>
                {r.held && <p className="text-xs text-ink-muted">عليها حجوزات في هذا الفرع: السعر وخيار العشاء ثابتان.</p>}
                <div className="grid sm:grid-cols-2 gap-3 items-end">
                  <DateField mode="single" label="آخر موعد للحجز" value={r.cutDate} onChange={(v) => set(i, { cutDate: v })} min="today" max={date} id={`ev-cut-${r.branch}`} />
                  <Field label="الساعة (بتوقيت الرياض)" id={`ev-time-${r.branch}`}>
                    <select id={`ev-time-${r.branch}`} className="field" value={r.cutTime} onChange={(e) => set(i, { cutTime: e.target.value })}>
                      {TIMES.map((t) => <option key={t} value={t}>{time12(t)}</option>)}
                    </select>
                  </Field>
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" className="size-5 accent-bronze-deep" checked={r.replaces} onChange={(e) => set(i, { replaces: e.target.checked })} disabled={r.held} data-ev-replaces />
                  <span>يحل محل عشاء الخطة في نفس الليلة (لا يُحسب عشاء الخطة تلك الليلة)</span>
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" className="size-5 accent-bronze-deep" checked={r.enabled} onChange={(e) => set(i, { enabled: e.target.checked })} data-ev-enabled />
                  <span>مشغَّلة في هذا الفرع (تظهر للضيوف)</span>
                </label>
              </>
            )}
          </fieldset>
        ))}
        <div className="flex gap-2 justify-end mt-2 dialog-actions">
          <CancelButton disabled={busy} />
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy || !ready} data-action="save-event">{busy && <Spinner />} حفظ المناسبة</button>
        </div>
      </div>
    </Modal>
  );
}
