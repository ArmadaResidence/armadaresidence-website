// Seasonal meals, session 2 (13 Dec 2026 — DECISIONS.md 2026-12-13 «Seasonal meals, session 2»): two bookings at the same
// moment for an event's last seats — only one wins. Two connections are needed (a SQL test is one transaction), so this
// runs against the LOCAL Supabase database of the CI runner only (`supabase db start`, after the SQL tests): any URL that is
// not localhost is refused (CLAUDE.md §11 «Test targets»).
//   A: books 2 people with the event (room type 1), keeps its transaction open 2 s, then commits;
//   B: starts 0.4 s later, books 2 people with the event (room type 2 — another inventory lock, so only the event's row
//      lock can serialise them). The event has 2 seats: A confirmed with the event, B price_changed (nothing stored).
// The fixture rows are committed on the throwaway database and removed at the end.
//   node scripts/meal-events-race-local.mjs
import { spawn, spawnSync } from 'node:child_process';

const DB_URL = process.env.DB_URL || 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
if (!['127.0.0.1', 'localhost', '::1'].includes(new URL(DB_URL).hostname)) {
  console.error('meal-events-race-local: refused — not the local database');
  process.exit(2);
}
const psql = (sql) => spawnSync('psql', [DB_URL, '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8' });
const run = (sql) => new Promise((resolve) => {
  const p = spawn('psql', [DB_URL, '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1'], { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  p.stdout.on('data', (d) => (out += d));
  p.stderr.on('data', (d) => (err += d));
  p.on('close', (code) => resolve({ code, out, err }));
  p.stdin.end(sql);
});

const SETUP = `
begin;
alter table public.settings disable trigger user;
insert into public.settings (key, value) values ('show_prices', '{"airport-road": true, "shafa-road": true}'), ('instant_booking', '{"airport-road": true, "shafa-road": false}')
on conflict (key) do update set value = excluded.value;
alter table public.settings enable trigger user;
create temp table _rt as select id, slug from public.room_types where branch = 'airport-road' and not is_test and active order by sort, slug limit 2;
update public.room_types set bookable = true, on_site = true where id in (select id from _rt);
insert into public.rate_overrides (room_type_id, date_from, date_to, price, active, created_at)
select id, (now() at time zone 'Asia/Riyadh')::date, (now() at time zone 'Asia/Riyadh')::date + 90, 300, true, now() from _rt;
insert into public.inventory_days (room_type_id, night, rooms_to_sell, booked, stop_sell)
select id, (now() at time zone 'Asia/Riyadh')::date + n, 5, 0, false from _rt, generate_series(55, 57) n
on conflict (room_type_id, night) do update set rooms_to_sell = 5, booked = 0, stop_sell = false;
insert into public.meal_events (name_ar, name_en, event_date) values ('سباق المقاعد', 'Seat race', (now() at time zone 'Asia/Riyadh')::date + 56);
insert into public.meal_event_branches (event_id, branch, enabled, price_adult, seats, cutoff_at)
select id, 'airport-road', true, 100, 2, now() + interval '10 days' from public.meal_events where name_en = 'Seat race';
commit;
select string_agg(slug, ',' order by slug) from (select slug from public.room_types where branch = 'airport-road' and not is_test and active order by sort, slug limit 2) x;
select id from public.meal_events where name_en = 'Seat race';
`;
const setup = psql(SETUP);
if (setup.status !== 0) {
  console.error('setup failed', setup.stderr);
  process.exit(1);
}
const [slugs, ev] = setup.stdout.trim().split('\n').map((s) => s.trim());
const [roomA, roomB] = slugs.split(',');
const book = (ref, room) => `select public.submit_booking(jsonb_build_object('ref', '${ref}', 'branch', 'airport-road', 'room', '${room}',
  'check_in', (now() at time zone 'Asia/Riyadh')::date + 55, 'check_out', (now() at time zone 'Asia/Riyadh')::date + 57,
  'adults', '2', 'children', '0', 'extra_beds', '0', 'meal_plan', 'room_only', 'meal_event', '${ev}',
  'name', 'QA race', 'phone', '+966500000974', 'locale', 'ar',
  'quoted_total', public.quote_stay('airport-road', '${room}', (now() at time zone 'Asia/Riyadh')::date + 55, (now() at time zone 'Asia/Riyadh')::date + 57,
                                    2, 0, null, 0, 'room_only', null, null, '${ev}'::uuid) -> 'quote' ->> 'total')) ->> 'status';`;

const a = run(`begin;\n${book('AR-20991231-RACEA', roomA)}\nselect pg_sleep(2);\ncommit;\n`);
await new Promise((r) => setTimeout(r, 400));
const b = run(`${book('AR-20991231-RACEB', roomB)}\n`);
const [ra, rb] = await Promise.all([a, b]);
const sa = ra.out.trim().split('\n')[0];
const sb = rb.out.trim().split('\n')[0];
const stored = psql(`select string_agg(ref || ':' || status || ':' || coalesce(meal_event_people::text, '-'), ',' order by ref) from public.reservations where ref like 'AR-20991231-RACE%';`).stdout.trim();
const taken = psql(`select internal.meal_event_taken('${ev}'::uuid, 'airport-road');`).stdout.trim();
console.log(`A: ${sa}${ra.code ? ` (exit ${ra.code}: ${ra.err.trim()})` : ''}`);
console.log(`B: ${sb}${rb.code ? ` (exit ${rb.code}: ${rb.err.trim()})` : ''}`);
console.log(`stored: ${stored || '—'} · seats taken: ${taken} of 2`);

psql(`begin; delete from public.reservation_nights where reservation_id in (select id from public.reservations where ref like 'AR-20991231-RACE%');
  delete from public.reservation_status_history where reservation_id in (select id from public.reservations where ref like 'AR-20991231-RACE%');
  delete from public.reservations where ref like 'AR-20991231-RACE%'; delete from public.meal_event_branches where event_id = '${ev}'::uuid;
  delete from public.meal_events where id = '${ev}'::uuid; commit;`);

const ok = sa === 'confirmed' && sb === 'price_changed' && stored === 'AR-20991231-RACEA:confirmed:2' && taken === '2';
console.log(ok ? '✓ the last seats: one booking wins, the other gets the price without the event' : '✗ the race was not serialised by the event lock');
process.exit(ok ? 0 : 1);
