/**
 * Guest Hub — the offers a turn may use, read once with the service role (hub-agent and hub-admin): the live snapshots of
 * «العروض», and beside them (24 Dec 2026, Ahmed) the celebration packages' regular prices recorded in «أسعار الخدمات»
 * (public.service_packages) as {service_package} rows — what sources/index.ts gives once the packages' offer ended. A read
 * that fails gives nothing: no source, so no price is ever stated from it.
 */
// deno-lint-ignore no-explicit-any
type Json = any;

export async function offerRows(base: string, key: string): Promise<Json[]> {
  const get = async (path: string): Promise<Json[]> => {
    try {
      const res = await fetch(`${base}/rest/v1/${path}`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
      const j = res.ok ? await res.json() : [];
      return Array.isArray(j) ? j : [];
    } catch {
      return [];
    }
  };
  const [offers, packages] = await Promise.all([
    get('offers?select=live&live=not.is.null&archived_at=is.null&is_test=eq.false'),
    get('service_packages?select=key:id,title_ar,title_en,note_ar,note_en,name_ar,name_en,items_ar,items_en,choice_ar,choice_en,branches,price&order=sort,id'),
  ]);
  return [...offers, ...packages.map((p) => ({ service_package: p }))];
}
