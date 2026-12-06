// «الوجبات والخطط» (Ahmed, 6 Dec 2026 — DECISIONS.md 2026-12-06 «2027 website rates, inventory, meal plans and short
// booking form»): Settings' card for the meal prices, the children's tiers and the six plans. A price is per guest per
// night, VAT-inclusive, per branch and meal, with «يسري من» (the site's date picker, today or later): a price in effect is
// history and is never changed — a new price is a new row from its day (public.meal_price_set); a price not yet in effect
// can be removed. The children's tiers are a setting (set_setting meal_child_tiers: up to each age a % of the adult price,
// above the last tier the adult price). Each plan: bilingual names (LabelPair, the rates' name helper), an optional
// discount %, its order and on / off per branch («الغرفة فقط» is always on). Every save is one audited batch with a 30 s
// «تراجع» (the previous value saved back; the tiers through revert_batch), each section a DirtyScope (the unsaved-changes
// prompt), Western digits, and asks for a site rebuild (the fees on /policies/ and /faq/).
import { useEffect, useState } from 'react';
import * as api from '../lib/api';
import { useSession } from '../lib/session';
import { BRANCH_NAMES, sar, riyadhToday, countWord, YEAR } from '../lib/format';
import { DirtyScope, ErrorBox, Field, Loading, NumberField, Spinner, useToast } from './ui';
import DateField from './DateField';
import LabelPair from './LabelPair';
import { mealError } from '../lib/meal-errors';

type Meal = 'breakfast' | 'lunch' | 'dinner';
const MEALS: { key: Meal; label: string }[] = [
  { key: 'breakfast', label: 'الإفطار' },
  { key: 'lunch', label: 'الغداء' },
  { key: 'dinner', label: 'العشاء' },
];
const MEAL_WORD: Record<string, string> = { breakfast: 'الإفطار', lunch: 'الغداء', dinner: 'العشاء' };

interface PriceRow {
  id: string;
  branch: string;
  meal: Meal;
  effective_from: string;
  price: number;
  created_at: string;
  created_by: string | null;
  past: boolean;
}
interface Plan {
  code: string;
  name_ar: string;
  name_en: string;
  meals: Meal[];
  discount_pct: number | null;
  sort: number;
  branches: Record<string, boolean>;
}
interface Tier {
  max_age: number;
  pct: number;
}
interface MealSettings {
  today: string;
  prices: PriceRow[];
  plans: Plan[];
  child_tiers: Tier[];
}

/** the price of a meal at a branch on a day: the latest row whose «يسري من» is that day or earlier */
function inEffect(rows: PriceRow[], branch: string, meal: Meal, day: string): PriceRow | null {
  return rows.filter((r) => r.branch === branch && r.meal === meal && r.effective_from <= day).sort((a, b) => b.effective_from.localeCompare(a.effective_from))[0] ?? null;
}

export default function MealPlans({ branches, onRebuild }: { branches: api.Branch[]; onRebuild: () => Promise<void> }) {
  const { me } = useSession();
  const toast = useToast();
  const editable = api.canEdit(me, 'settings');
  const ro = !editable;
  const [s, setS] = useState<MealSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const shown = branches.filter((b) => !me?.branch || b.slug === me.branch);
  const [branch, setBranch] = useState<string>(shown[0]?.slug ?? 'airport-road');
  const [meal, setMeal] = useState<Meal>('breakfast');
  const [from, setFrom] = useState<string>(riyadhToday());
  const [price, setPrice] = useState<number | null>(null);
  const [tiers, setTiers] = useState<Tier[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);

  const load = async () => {
    try {
      const r = await api.mealSettings();
      setS(r);
      setTiers(r.child_tiers);
      setPlans(r.plans);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    load();
  }, []);
  if (!s) return error ? <ErrorBox error={error} /> : <Loading />;

  const version = JSON.stringify(s);
  const after = async () => {
    await load();
    await onRebuild();
  };

  async function savePrice() {
    if (price === null) return;
    setBusy('price');
    try {
      const r = await api.mealPriceSet(branch, meal, from, price);
      const label = `${MEAL_WORD[meal]} — ${BRANCH_NAMES[branch] ?? branch} من ${from}`;
      toast.undo(`حُفظ: ${label}`, async () => {
        if (r.previous !== null && r.previous !== undefined) await api.mealPriceSet(branch, meal, from, Number(r.previous));
        else await api.mealPriceDelete(r.id);
        await after();
      });
      setPrice(null);
      await after();
    } catch (e) {
      toast(mealError(e, 'price'), 'error');
    } finally {
      setBusy(null);
    }
  }
  async function removePrice(row: PriceRow) {
    setBusy(`del-${row.id}`);
    try {
      await api.mealPriceDelete(row.id);
      toast.undo(`حُذف: ${MEAL_WORD[row.meal]} من ${row.effective_from}`, async () => {
        await api.mealPriceSet(row.branch, row.meal, row.effective_from, row.price);
        await after();
      });
      await after();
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
      toast.undo('حُفظ: شرائح الأطفال', async () => {
        await api.revertBatch(r.batch_id);
        await after();
      });
      await after();
    } catch (e) {
      toast(mealError(e, 'tiers'), 'error');
    } finally {
      setBusy(null);
    }
  }
  async function savePlan(p: Plan) {
    setBusy(`plan-${p.code}`);
    try {
      const r = await api.mealPlanSave(p);
      const prev = r.previous as Plan;
      toast.undo(`حُفظت الخطة: ${p.name_ar}`, async () => {
        await api.mealPlanSave(prev);
        await after();
      });
      await after();
    } catch (e) {
      toast(mealError(e, 'plan'), 'error');
    } finally {
      setBusy(null);
    }
  }
  const setPlan = (code: string, patch: Partial<Plan>) => setPlans(plans.map((p) => (p.code === code ? { ...p, ...patch } : p)));

  const history = s.prices.filter((r) => r.branch === branch).sort((a, b) => a.meal.localeCompare(b.meal) || b.effective_from.localeCompare(a.effective_from));
  return (
    <section className="card p-5 grid gap-6" aria-labelledby="s-meals" data-meal-plans>
      <div>
        <h2 id="s-meals" className="font-bold text-lg mb-1">الوجبات والخطط</h2>
        <p className="text-sm text-ink-muted">للضيف في الليلة، شامل الضريبة. السعر الساري لا يُعدَّل: السعر الجديد يسري من يومه، ويبقى القديم في السجل. تظهر الأسعار في نموذج الحجز فورًا، وفي صفحتي السياسات والأسئلة الشائعة بعد إعادة بناء الموقع (تُطلب تلقائيًا عند الحفظ).</p>
      </div>
      <ErrorBox error={error} />

      <DirtyScope className="grid gap-3" version={version} data-scope="meal-prices" aria-labelledby="s-meal-prices">
        <h3 id="s-meal-prices" className="font-bold">أسعار الوجبات</h3>
        <div className="grid sm:grid-cols-3 gap-3">
          {shown.map((b) => (
            <div key={b.slug} className="rounded border border-line p-3 text-sm" data-meal-now={b.slug}>
              <div className="font-bold mb-1">{BRANCH_NAMES[b.slug] ?? b.name_ar}</div>
              {MEALS.map((m) => {
                const now = inEffect(s.prices, b.slug, m.key, s.today);
                return (
                  <div key={m.key} className="flex justify-between gap-2">
                    <span>{m.label}</span>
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
              <select id="mp-meal" className="field" value={meal} onChange={(e) => setMeal(e.target.value as Meal)}>
                {MEALS.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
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
                  <td className="py-1">{MEAL_WORD[r.meal]}</td>
                  <td className="num" dir="ltr">{r.effective_from}</td>
                  <td className="num">{sar(r.price)}</td>
                  <td>{r.created_by ?? '—'}</td>
                  <td className="text-end">
                    {r.past ? <span className="text-xs text-ink-muted">{inEffect(s.prices, r.branch, r.meal, s.today)?.id === r.id ? 'ساري' : 'سابق'}</span>
                      : editable && <button type="button" className="btn btn-ghost btn-sm" onClick={() => removePrice(r)} disabled={busy === `del-${r.id}`} aria-label={`حذف سعر ${MEAL_WORD[r.meal]} من ${r.effective_from}`}>حذف السعر</button>}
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

      <div className="grid gap-3" aria-labelledby="s-meal-plans-list">
        <h3 id="s-meal-plans-list" className="font-bold">الخطط</h3>
        <p className="text-sm text-ink-muted">سعر الخطة = مجموع وجباتها، إلا إذا حُدّد لها خصم. «الغرفة فقط» متاحة دائمًا. تُعرض الخطة في نموذج الحجز فقط إذا كانت مفعّلة في الفرع ولكل وجبة سعر في كل ليلة من الإقامة.</p>
        {plans.map((p) => (
          <DirtyScope key={p.code} className="rounded border border-line p-3 grid gap-3" version={version} data-scope={`meal-plan-${p.code}`} aria-label={p.name_ar}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong>{p.name_ar}</strong>
              <span className="text-xs text-ink-muted">{p.meals.length ? p.meals.map((m) => MEAL_WORD[m]).join(' + ') : 'بدون وجبات'}</span>
            </div>
            <LabelPair ar={p.name_ar} en={p.name_en} onChange={(ar, en) => setPlan(p.code, { name_ar: ar, name_en: en })} ids={{ ar: `mpl-ar-${p.code}`, en: `mpl-en-${p.code}` }} labels={{ ar: 'الاسم بالعربية', en: 'الاسم بالإنجليزية' }} disabled={ro} max={40} />
            {p.code !== 'room_only' && (
              <div className="grid sm:grid-cols-3 gap-3 items-end">
                <Field label="خصم الخطة (%)" id={`mpl-disc-${p.code}`} hint="اتركه فارغًا لسعر الوجبات كما هو"><NumberField id={`mpl-disc-${p.code}`} value={p.discount_pct} onChange={(n) => setPlan(p.code, { discount_pct: n === 0 ? null : n })} decimal min={0} max={99} /></Field>
                <Field label="الترتيب" id={`mpl-sort-${p.code}`}><NumberField id={`mpl-sort-${p.code}`} value={p.sort} onChange={(n) => setPlan(p.code, { sort: n ?? 0 })} min={0} max={99} /></Field>
                <div className="grid gap-1">
                  {shown.map((b) => (
                    <label key={b.slug} className="flex items-center justify-between gap-3 text-sm">
                      <span>{BRANCH_NAMES[b.slug] ?? b.name_ar}</span>
                      <input type="checkbox" className="size-5 accent-bronze-deep" checked={!!p.branches[b.slug]} disabled={ro} onChange={(e) => setPlan(p.code, { branches: { ...p.branches, [b.slug]: e.target.checked } })} data-switch={`meal-plan:${p.code}:${b.slug}`} />
                    </label>
                  ))}
                </div>
              </div>
            )}
            {editable && <button type="button" className="btn btn-primary btn-sm justify-self-start" onClick={() => savePlan(p)} disabled={busy === `plan-${p.code}`} data-action={`save-meal-plan-${p.code}`}>{busy === `plan-${p.code}` && <Spinner />} حفظ الخطة</button>}
          </DirtyScope>
        ))}
      </div>
    </section>
  );
}
