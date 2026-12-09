// «الغرف» (10 Nov 2026): add / edit / show-hide / reorder / delete of room types in the dashboard — the offline check
// lives with the dashboard's tests (admin/tests/rooms-page-check.mjs: a stubbed session, no Supabase project reached);
// 9 Dec 2026: the physical units of «المخزون» / «الأسعار» (admin/tests/calendar-units-check.mjs, the Nazeel mapping).
// Run here as part of the suite (CI static, Linux — they open a browser), one after the other; any failure fails it.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

let failed = false;
for (const f of ['rooms-page-check.mjs', 'calendar-units-check.mjs']) {
  const r = spawnSync(process.execPath, [fileURLToPath(new URL(`../admin/tests/${f}`, import.meta.url))], { stdio: 'inherit' });
  if (r.status !== 0) failed = true;
}
process.exit(failed ? 1 : 0);
