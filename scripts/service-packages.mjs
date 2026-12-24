// «المناسبات» after the packages offer (Ahmed, 24 Dec 2026 — DECISIONS.md 2026-12-24): the celebration packages stay on the page
// at their REGULAR prices, recorded in the dashboard «أسعار الخدمات» → «باقات المناسبات» (public.service_packages) — no offer
// wording, no end date, no «بدلًا من». Used by offers-build.mjs: a package of a live offer that runs today is the offer's; any
// other recorded package is listed at its regular price. A package without a recorded price has no row here, so it alone is
// left out (the dashboard lists it under «بلا سعر عادي»). Pure functions; checked by scripts/hub-s14-check.mjs.

/** a package's key = internal.package_key (the database) = packageKey of the assistant's sources */
export function packageKey(nameEn, ord) {
  const s = String(nameEn ?? '').toLowerCase().replace(/\bpackages?\b/g, ' ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return s || `p${ord}`;
}
const runs = (o, today) => (!o.valid_from || o.valid_from <= today) && (!o.valid_to || o.valid_to >= today);

/** the entries «المناسبات» lists beside the live offers: one per offer the packages came from */
export function regularPackageOffers(rows, offers, today) {
  const covered = new Set();
  for (const o of offers ?? []) {
    if (o.kind !== 'packages' || !runs(o, today)) continue;
    (o.packages ?? []).forEach((p, i) => covered.add(packageKey(p.name_en, i + 1)));
  }
  const groups = new Map();
  for (const r of [...(rows ?? [])].sort((a, b) => a.sort - b.sort || String(a.id).localeCompare(String(b.id)))) {
    if (covered.has(r.id) || !(Number(r.price) > 0)) continue;
    if (!groups.has(r.offer_slug)) groups.set(r.offer_slug, []);
    groups.get(r.offer_slug).push(r);
  }
  const taken = new Set((offers ?? []).map((o) => o.slug));
  return [...groups].map(([slug, list]) => ({
    // the offer's own slug keeps its cover and its #anchor; another name while that offer is still in the list (it starts later)
    id: `regular:${slug}`, slug: taken.has(slug) ? `${slug}-regular` : slug, regular: true, category: 'individuals',
    branches: [...new Set(list.flatMap((r) => r.branches ?? []))], venue: null,
    title_ar: list[0].title_ar || 'باقات المناسبات', title_en: list[0].title_en || 'Celebration packages',
    description_ar: '', description_en: '', short_ar: '', short_en: '', terms_ar: '', terms_en: '', note_ar: list[0].note_ar ?? '', note_en: list[0].note_en ?? '',
    valid_from: null, valid_to: null, kind: 'packages', percent: null, fixed_price: null, stay_nights: null, promo_code: null, room_types: [], min_nights: 1, dining_price: null,
    cta: 'whatsapp', quote_request: null, whatsapp: false, whatsapp_prefill_ar: '', whatsapp_prefill_en: '',
    show_site: true, show_home: false, show_offers: false, show_branch: false, show_partners: false, show_menu: false, show_bar: false, show_celebrations: true, sort: 0,
    packages: list.map((r) => ({ name_ar: r.name_ar, name_en: r.name_en, price: Number(r.price), items_ar: r.items_ar ?? [], items_en: r.items_en ?? [], choice_ar: r.choice_ar ?? '', choice_en: r.choice_en ?? '' })),
  }));
}
