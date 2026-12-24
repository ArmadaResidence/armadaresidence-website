// «أسعار الخدمات» — read-only (Guest Hub H4, 14 Nov 2026; docs/guest-hub/GUEST-HUB-SPEC.md §4.4, §5.5 [مقرر — 12 نوفمبر
// 2026: existing fees only]). Each fee where it is already kept, never copied: breakfast per adult and the child tiers and
// the extra bed from Settings (hub_service_prices → settings) — «تعديل من الإعدادات»; late check-out and the lost key card
// from content/policies.json as the site publishes them — «تعديل من المحتوى»; the hall «عن طريق المبيعات». Nothing is
// editable here; an editable list comes with the first new service Ahmed defines.
// 24 Dec 2026 (Ahmed): «باقات المناسبات» — the regular price of each celebration package, recorded here by the team
// (settings: edit on every branch): what the assistant gives once the packages' offer ended. Nothing is filled by itself:
// the offer's «بدلًا من» is only a suggestion the user accepts.
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import * as api from '../lib/api';
import { useSession } from '../lib/session';
import { longDate, sar, west } from '../lib/format';
import { POLICY_FEES, packagePriceSet, servicePrices, type ServicePackage, type ServicePrices as Prices } from '../lib/knowledge';
import { CancelButton, ErrorBox, Loading, Modal, Spinner, useToast } from '../components/ui';

const ageText = (n: number) => (n === 1 ? 'سنة واحدة' : n === 2 ? 'سنتين' : n <= 10 ? `${n} سنوات` : `${n} سنة`);

export default function ServicePrices() {
  const { me } = useSession();
  const [p, setP] = useState<Prices | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => servicePrices().then(setP, (e: Error) => setError(e.message)), []);
  useEffect(() => void load(), [load]);
  if (error) return <ErrorBox error={error} />;
  if (!p) return <Loading />;
  const settings = api.canView(me, 'settings');
  const content = api.canView(me, 'content');
  const edit = (to: '/settings' | '/content', label: string) => (to === '/settings' ? settings : content)
    ? <Link className="btn btn-ghost btn-sm" to={to} data-edit-link={to}>{label}</Link>
    : <span className="text-xs text-ink-muted" data-edit-link={to}>{label}</span>;
  const tiers = [...(p.breakfast?.child_tiers ?? [])].sort((a, b) => a.max_age - b.max_age);
  const rows: { key: string; label: string; value: string; where: ReactNode }[] = [
    { key: 'breakfast_adult', label: 'الإفطار للشخص البالغ، لكل ليلة', value: sar(p.breakfast?.adult), where: edit('/settings', 'تعديل من الإعدادات') },
    ...tiers.map((t, i) => ({
      key: `breakfast_child_${t.max_age}`,
      label: `الإفطار للطفل ${i === 0 ? `حتى ${ageText(t.max_age)}` : `من ${ageText(tiers[i - 1].max_age + 1)} إلى ${ageText(t.max_age)}`}، لكل ليلة`,
      value: Number(t.price) === 0 ? 'مجانًا' : sar(t.price),
      where: edit('/settings', 'تعديل من الإعدادات'),
    })),
    { key: 'extra_bed', label: 'السرير الإضافي، لكل ليلة', value: sar(p.extra_bed_per_night), where: edit('/settings', 'تعديل من الإعدادات') },
    { key: 'late_2pm', label: 'المغادرة المتأخرة حتى الساعة 2:00 ظهرًا (حسب التوافر)', value: sar(POLICY_FEES.late_2pm), where: edit('/content', 'تعديل من المحتوى') },
    { key: 'late_4pm', label: 'المغادرة المتأخرة حتى الساعة 4:00 عصرًا (حسب التوافر)', value: sar(POLICY_FEES.late_4pm), where: edit('/content', 'تعديل من المحتوى') },
    { key: 'key_card', label: 'فقدان بطاقة الغرفة', value: sar(POLICY_FEES.key_card), where: edit('/content', 'تعديل من المحتوى') },
    { key: 'hall', label: 'القاعة', value: 'عن طريق المبيعات', where: <span className="text-xs text-ink-muted">لا يذكر المساعد سعرًا للقاعة</span> },
  ];
  return (
    <div className="grid gap-5 max-w-4xl" data-page="service-prices">
      <div className="max-w-3xl">
        <h1 className="text-2xl font-bold">أسعار الخدمات</h1>
        <p className="text-sm text-ink-muted mt-1">
          الرسوم كما هي محفوظة في مصادرها، وهي ما يذكره المساعد. الأسعار شاملة الضريبة. خدمة ليس لها سعر هنا يُحيلها المساعد للاستقبال.
        </p>
      </div>
      <div className="card p-2 overflow-x-auto" data-tour="prices-table">
        <table className="kn-prices w-full text-sm">
          <thead>
            <tr><th scope="col">الخدمة</th><th scope="col">السعر</th><th scope="col">مصدره</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} data-price={r.key}>
                <th scope="row">{r.label}</th>
                <td className="num" data-value>{r.value}</td>
                <td>{r.where}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!!p.packages?.length && <Packages rows={p.packages} canEdit={!!p.can_edit_packages} reload={load} />}
    </div>
  );
}

/** the celebration packages: today's price in the offer, and the regular price after it */
function Packages({ rows, canEdit, reload }: { rows: ServicePackage[]; canEdit: boolean; reload: () => Promise<void> }) {
  const toast = useToast();
  const [row, setRow] = useState<ServicePackage | null>(null);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const missing = rows.filter((r) => r.price == null);
  const open = (r: ServicePackage) => {
    setValue(r.price == null ? '' : String(r.price));
    setError(null);
    setRow(r);
  };
  async function save(r: ServicePackage, price: number | null) {
    setBusy(true);
    setError(null);
    try {
      const x = await packagePriceSet(r.key, price);
      // the offer ended: «المناسبات» on the website shows this price — rebuilt now (while it runs, the daily build after its end does it)
      if (!r.running) void api.siteRebuild('settings');
      setRow(null);
      await reload();
      toast.undo(price == null ? `أُزيل السعر العادي: ${r.name}` : `حُفظ السعر العادي: ${r.name}`, async () => {
        await packagePriceSet(r.key, x.before);
        if (!r.running) void api.siteRebuild('settings');
        await reload();
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const n = Number(west(value).replace(',', '.').trim());
  const ok = value.trim() !== '' && Number.isFinite(n) && n > 0;
  return (
    <section className="card p-4 grid gap-3" data-packages>
      <h2 className="font-bold">باقات المناسبات</h2>
      <p className="text-sm text-ink-muted">السعر العادي هو ما يذكره المساعد وتعرضه صفحة «المناسبات» في الموقع بعد انتهاء عرض الباقات، شاملًا الضريبة. باقة بلا سعر عادي لا تظهر في الموقع بعد انتهاء العرض، ويحوّل المساعد السؤال عنها إلى الفريق.</p>
      {missing.length > 0 && <p className="note-amber text-sm" role="note" data-packages-missing>بلا سعر عادي: {missing.map((r) => r.name).join('، ')}</p>}
      <ul className="grid gap-2 text-sm">
        {rows.map((r) => (
          <li key={r.key} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] items-center border-t border-line pt-2" data-package={r.key}>
            <span className="min-w-0">
              <strong>{r.name}</strong>
              <span className="block text-ink-muted">
                {r.running && r.offer_price != null ? <>في العرض: <span className="num">{sar(r.offer_price)}</span>{r.valid_to ? <> حتى <span className="num">{longDate(r.valid_to)}</span></> : null}</> : 'انتهى العرض'}
              </span>
              <span className="block">السعر العادي: <span className="num" data-package-price>{r.price == null ? 'غير مسجّل' : sar(r.price)}</span></span>
            </span>
            {canEdit && <button type="button" className="btn btn-ghost btn-sm min-h-11" onClick={() => open(r)} data-action="package-price">{r.price == null ? 'تسجيل السعر العادي' : 'تعديل السعر العادي'}</button>}
          </li>
        ))}
      </ul>
      <Modal open={!!row} onClose={() => setRow(null)} title={row ? `السعر العادي — ${row.name}` : ''} busy={busy} draftKey={`package-price:${row?.key ?? ''}`}>
        {row && (
          <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); if (ok && !busy) void save(row, n); }}>
            <label className="grid gap-1 text-sm">
              <span>السعر بالريال، شامل الضريبة</span>
              <input className="field num" dir="ltr" inputMode="decimal" value={value} onChange={(e) => setValue(west(e.target.value))} aria-invalid={!!error} data-package-input />
            </label>
            {row.was_price != null && (
              <button type="button" className="btn btn-ghost btn-sm justify-self-start" onClick={() => setValue(String(row.was_price))} data-action="package-was">استخدام السعر المكتوب في العرض بعد «بدلًا من»: <span className="num">{sar(row.was_price)}</span></button>
            )}
            {error && <p className="text-sm text-error" role="alert">{error}</p>}
            <div className="dialog-actions flex flex-wrap gap-2 justify-end">
              {row.price != null && <button type="button" className="btn btn-ghost text-error" disabled={busy} onClick={() => void save(row, null)} data-action="package-remove">إزالة السعر</button>}
              <CancelButton />
              <button type="submit" className="btn btn-primary" disabled={!ok || busy} data-action="package-save">{busy && <Spinner />} حفظ</button>
            </div>
          </form>
        )}
      </Modal>
    </section>
  );
}
