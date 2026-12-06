// Verifies the 2027 website rates on the live database (read-only, the public RPCs with the publishable key):
// for 24 dates per branch, a one-night quote_stay per room type must equal website_price in
// data/imports/website-rates-2027.csv; room_from_prices must still answer. Prints a summary; exit 1 on any mismatch.
// Usage: node scripts/rates-2027-verify.mjs --production
import { readFileSync } from 'node:fs';
import { MAP, readCsv } from './rates-2027-migration.mjs';

if (!process.argv.includes('--production')) { console.error('Refused: reads the production project; pass --production.'); process.exit(2); }
const site = JSON.parse(readFileSync('content/contact.json', 'utf8'));
const env = Object.fromEntries(readFileSync('.env', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const url = env.SUPABASE_URL, anon = env.SUPABASE_ANON_KEY;
if (!url?.includes('wwzxwettsuwtakwwbfly') || !anon) throw new Error('production URL / anon key missing');
void site;
const rpc = async (fn, body) => {
  const r = await fetch(`${url}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: anon, authorization: `Bearer ${anon}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${fn}: ${r.status} ${await r.text()}`);
  return r.json();
};
const csv = new Map(readCsv(readFileSync('data/imports/website-rates-2027.csv', 'utf8')).map((r) => [`${r.date}|${r.branch}|${r.group}`, r.price]));
const DATES = ['2027-01-01', '2027-01-05', '2027-01-08', '2027-02-14', '2027-03-09', '2027-03-10', '2027-03-11', '2027-03-12',
  '2027-04-20', '2027-05-15', '2027-05-16', '2027-05-17', '2027-05-18', '2027-06-30', '2027-07-01', '2027-07-15',
  '2027-07-29', '2027-08-05', '2027-08-20', '2027-08-31', '2027-09-22', '2027-09-23', '2027-09-24', '2027-10-13', '2027-11-27', '2027-12-31'];
const next = (d) => new Date(Date.parse(`${d}T00:00:00Z`) + 864e5).toISOString().slice(0, 10);
let ok = 0; const bad = []; const closed = [];
for (const [branch, rooms] of Object.entries(MAP)) {
  for (const [slug, group] of Object.entries(rooms)) {
    for (const d of DATES) {
      const q = await rpc('quote_stay', { p_branch: branch, p_room: slug, p_check_in: d, p_check_out: next(d), p_adults: 1 });
      const got = Number(q?.quote?.nights?.[0]?.price);
      const want = csv.get(`${d}|${branch}|${group}`);
      if (got === want) ok++;
      else if (slug === 'accessible-room' && q?.reason === 'not_bookable') closed.push(`${branch}/${d}`);
      else bad.push({ branch, slug, d, got, want, reason: q?.reason ?? q?.error });
    }
  }
}
const from = await rpc('room_from_prices', {});
console.log(JSON.stringify({ samples: ok + bad.length, matched: ok, mismatched: bad.slice(0, 20), closed_off_site: closed.length, room_from_prices: Array.isArray(from) ? from.length : from }));
if (bad.length || !Array.isArray(from) || !from.length) process.exit(1);
