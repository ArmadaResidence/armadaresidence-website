// Backup before the 2027 website-rates import (Ahmed, 6 Dec 2026).
// Exports every rate override, inventory row and booking touching 2027 to
// backups/2027-before-import-<timestamp>.json (gitignored: it holds guest data).
// Read-only. The service key is read from the Supabase CLI's output in memory only.
// Usage: node scripts/rates-2027-backup.mjs --production
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const REF = 'wwzxwettsuwtakwwbfly';
if (!process.argv.includes('--production')) {
  console.error('Refused: this reads the production project; pass --production.');
  process.exit(2);
}
const cli = (args) => {
  const r = spawnSync('npx', ['--yes', 'supabase@2.120.0', ...args], { encoding: 'utf8', shell: true });
  if (r.status !== 0) throw new Error(`supabase ${args[0]} failed`);
  return r.stdout;
};
const keys = JSON.parse(cli(['projects', 'api-keys', '--project-ref', REF, '-o', 'json']));
const service = keys.find((k) => k.name === 'service_role')?.api_key;
if (!service) throw new Error('no service key');
const URL_ = `https://${REF}.supabase.co/rest/v1`;
const H = { apikey: service, authorization: `Bearer ${service}` };

async function all(path) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const r = await fetch(`${URL_}/${path}`, { headers: { ...H, range: `${from}-${from + 999}` } });
    if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
    const rows = await r.json();
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

const overrides = await all('rate_overrides?select=*&date_to=gte.2027-01-01&date_from=lte.2027-12-31&order=created_at');
const inventory = await all('inventory_days?select=*&night=gte.2027-01-01&night=lte.2027-12-31&order=room_type_id,night');
const nights = await all('reservation_nights?select=*&night=gte.2027-01-01&night=lte.2027-12-31&order=night');
const ids = [...new Set(nights.map((n) => n.reservation_id))];
const reservations = ids.length ? await all(`reservations?select=*&id=in.(${ids.join(',')})`) : [];
const roomTypes = await all('room_types?select=id,branch,slug,name_en,base_rate,bookable,on_site,active,units&order=branch,sort');

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
mkdirSync('backups', { recursive: true });
const file = `backups/2027-before-import-${stamp}.json`;
writeFileSync(file, JSON.stringify({ taken_at: new Date().toISOString(), project: REF, room_types: roomTypes, rate_overrides: overrides, inventory_days: inventory, reservation_nights: nights, reservations }, null, 1));
console.log(JSON.stringify({ file, rate_overrides: overrides.length, inventory_days: inventory.length, reservation_nights: nights.length, reservations: reservations.length }));
