-- Children by age band SQL tests (7 Dec 2026 — migration 20261207600000_child_bands; DECISIONS.md 2026-12-07 «Booking
-- form: the new order and children by age band»):
--   C — internal.child_band_ages: one band per Settings tier, then the adult band; the tiers changed → the bands follow;
--       a band the tiers do not have → NULL;
--   Q — quote_stay and meal_plans_quote take p_children_bands and price exactly as the ages inside each band; exact ages
--       still work (the WhatsApp assistant); an unknown band is refused;
--   B — submit_booking: children_bands stored with the ages they stand for, the same meals total as by age; a band the
--       tiers do not have is refused (children_bands); a count that is not one per child → needs_ages; ages still work.
-- ONE transaction, ROLLED BACK at the end. Runs in CI on a local Supabase database (.github/workflows/server-checks.yml);
-- every row of _r must have ok = true.
begin;
set constraints all immediate;

-- 9 Dec 2026 (DECISIONS.md «… only room only and breakfast bookable»): production keeps half board, full board, lunch only
-- and dinner only off; this file tests the engine with every plan on (rolled back).
update public.meal_plan_branches b set enabled = true where b.plan_code in ('half_board', 'full_board', 'lunch_only', 'dinner_only') and not b.enabled;

create temp table _r (n serial primary key, test text, ok boolean, detail text);
create temp table _res (k text primary key, j jsonb);
grant all on _r, _res to authenticated, anon, service_role;
grant usage on sequence _r_n_seq to authenticated, anon, service_role;

create function pg_temp._check(p_test text, p_ok boolean, p_detail text default null) returns void
language sql as $$ insert into _r (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
create function pg_temp._j(p_k text) returns jsonb language sql stable as $$ select j from _res where k = p_k $$;
create function pg_temp._save(p_k text, p_j jsonb) returns void language sql as $$ insert into _res values (p_k, p_j) on conflict (k) do update set j = excluded.j $$;
create function pg_temp._root() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.headers', '', true);
end $$;
create function pg_temp._anon() returns void language plpgsql as $$
begin
  perform pg_temp._root();
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  perform set_config('role', 'anon', true);
end $$;
create function pg_temp._fails(p_test text, p_sql text, p_state text) returns void language plpgsql as $$
begin
  execute p_sql;
  perform pg_temp._check(p_test, false, 'no error');
exception when others then
  perform pg_temp._check(p_test, sqlstate = p_state or sqlerrm like p_state || '%', sqlstate || ' ' || sqlerrm);
end $$;

alter table public.settings disable trigger user;
insert into public.settings (key, value) values ('show_prices', '{"airport-road": true, "shafa-road": true}'), ('instant_booking', '{"airport-road": false, "shafa-road": false}'),
  ('meal_child_tiers', '[{"max_age": 6, "pct": 0}, {"max_age": 12, "pct": 50}]')
on conflict (key) do update set value = excluded.value;
alter table public.settings enable trigger user;

-- ══ C — the bands ══
select pg_temp._check('C1 the default tiers: band 0 → 6, band 1 → 12, the adult band 2 → 13',
  internal.child_band_ages('{0,1,2}') = '{6,12,13}', internal.child_band_ages('{0,1,2}')::text);
select pg_temp._check('C2 a band the tiers do not have, a negative or a NULL one → NULL; an empty list stays empty',
  internal.child_band_ages('{3}') is null and internal.child_band_ages('{-1}') is null and internal.child_band_ages('{0,null}') is null
  and internal.child_band_ages('{}') = '{}' and internal.child_band_ages(null) is null);
select pg_temp._check('C3 each band prices as every age inside it (breakfast 25)',
  internal.meal_child_price(25, (internal.child_band_ages('{0}'))[1], internal.meal_child_tiers()) = internal.meal_child_price(25, 0, internal.meal_child_tiers())
  and internal.meal_child_price(25, (internal.child_band_ages('{1}'))[1], internal.meal_child_tiers()) = internal.meal_child_price(25, 7, internal.meal_child_tiers())
  and internal.meal_child_price(25, (internal.child_band_ages('{2}'))[1], internal.meal_child_tiers()) = internal.meal_child_price(25, 17, internal.meal_child_tiers()));
update public.settings set value = '[{"max_age": 5, "pct": 0}, {"max_age": 11, "pct": 40}]' where key = 'meal_child_tiers';
select pg_temp._check('C4 the tiers changed in Settings → the bands follow (5, 11, 12)', internal.child_band_ages('{0,1,2}') = '{5,11,12}');
update public.settings set value = '[{"max_age": 6, "pct": 0}, {"max_age": 17, "pct": 50}]' where key = 'meal_child_tiers';
select pg_temp._check('C5 a last tier ending at 17 leaves no adult band', internal.child_band_ages('{1}') = '{17}' and internal.child_band_ages('{2}') is null);
update public.settings set value = '[{"max_age": 6, "pct": 0}, {"max_age": 12, "pct": 50}]' where key = 'meal_child_tiers';

-- ══ Q — the public quotes ══
insert into _res select 'rt', to_jsonb(id) from public.room_types where branch = 'airport-road' and not is_test and active order by sort, slug limit 1;
update public.room_types set base_rate = 300, bookable = true where id = (pg_temp._j('rt') #>> '{}')::uuid;
delete from public.rate_overrides where room_type_id = (pg_temp._j('rt') #>> '{}')::uuid;
-- 9 Dec 2026 («الأساسي» never prices a stay — migration 20261209500000): the fixture's nights get a dated rate at its
-- «الأساسي», a day older than any rate the test adds itself (those still win)
insert into public.rate_overrides (room_type_id, date_from, date_to, price, active, created_at)
select rt.id, internal.riyadh_today(), internal.riyadh_today() + 420, coalesce(rt.base_rate, 300), true, now() - interval '1 day' from public.room_types rt where rt.id = (pg_temp._j('rt') #>> '{}')::uuid;
insert into _res select 'slug', to_jsonb(slug) from public.room_types where id = (pg_temp._j('rt') #>> '{}')::uuid;
select pg_temp._anon();
create function pg_temp._q(p_children int, p_ages int[], p_bands int[], p_plan text) returns jsonb language sql stable as $$
  select public.quote_stay(p_branch => 'airport-road', p_room => (pg_temp._j('slug') #>> '{}'), p_check_in => date '2027-03-10', p_check_out => date '2027-03-12',
                           p_adults => 2, p_children => p_children, p_children_ages => p_ages, p_extra_beds => 0, p_breakfast => p_plan, p_children_bands => p_bands)
$$;
grant execute on function pg_temp._q(int, int[], int[], text) to anon;
select pg_temp._save('qa', pg_temp._q(2, '{3,14}', null, 'full_board'));
select pg_temp._save('qb', pg_temp._q(2, null, '{0,2}', 'full_board'));
select pg_temp._check('Q1 quote_stay by band = by age: full board, children «up to 6» and «13+» = ages 3 and 14',
  (pg_temp._j('qb') -> 'quote' ->> 'total') is not null and (pg_temp._j('qa') -> 'quote' ->> 'total') = (pg_temp._j('qb') -> 'quote' ->> 'total')
  and (pg_temp._j('qa') -> 'quote' ->> 'meals_total') = (pg_temp._j('qb') -> 'quote' ->> 'meals_total'),
  (pg_temp._j('qa') -> 'quote' ->> 'meals_total') || ' / ' || (pg_temp._j('qb') -> 'quote' ->> 'meals_total'));
select pg_temp._check('Q2 the half band: 2 adults + one child 7–12, half board, 2 nights = (2 × 85 + 42.50) × 2 = 425',
  (pg_temp._q(1, null, '{1}', 'half_board') -> 'quote' ->> 'meals_total')::numeric = 425, pg_temp._q(1, null, '{1}', 'half_board')::text);
select pg_temp._check('Q3 exact ages still work (the WhatsApp assistant): age 8 = the half band',
  (pg_temp._q(1, '{8}', null, 'half_board') -> 'quote' ->> 'meals_total')::numeric = 425);
select pg_temp._check('Q4 a band the tiers do not have is refused', (pg_temp._q(1, null, '{5}', 'half_board') ->> 'error') = 'invalid');
select pg_temp._check('Q5 no band yet: children priced later (needs_ages, no total)',
  (pg_temp._q(2, null, null, 'half_board') -> 'quote' ->> 'needs_ages')::boolean and (pg_temp._q(2, null, null, 'half_board') -> 'quote' ->> 'total') is null);
select pg_temp._save('pa', public.meal_plans_quote('airport-road', date '2027-03-10', date '2027-03-12', 2, 2, '{3,14}'));
select pg_temp._save('pb', public.meal_plans_quote(p_branch => 'airport-road', p_check_in => date '2027-03-10', p_check_out => date '2027-03-12', p_adults => 2, p_children => 2, p_children_bands => '{0,2}'));
select pg_temp._check('Q6 meal_plans_quote by band = by age (every plan''s per-night price)',
  (select string_agg((x ->> 'plan') || ':' || coalesce(x ->> 'per_night', '-'), ',' order by x ->> 'plan') from jsonb_array_elements(pg_temp._j('pa') -> 'plans') x)
  = (select string_agg((x ->> 'plan') || ':' || coalesce(x ->> 'per_night', '-'), ',' order by x ->> 'plan') from jsonb_array_elements(pg_temp._j('pb') -> 'plans') x)
  and exists (select 1 from jsonb_array_elements(pg_temp._j('pb') -> 'plans') x where x ->> 'plan' = 'full_board' and (x ->> 'per_night')::numeric = 2 * 140 + 0 + 140),
  pg_temp._j('pb')::text);
select pg_temp._check('Q7 meal_plans_quote refuses a band the tiers do not have',
  (public.meal_plans_quote(p_branch => 'airport-road', p_check_in => date '2027-03-10', p_check_out => date '2027-03-12', p_adults => 2, p_children => 1, p_children_bands => '{4}') ->> 'ok')::boolean = false);

-- ══ B — bookings ══
select pg_temp._root();
create function pg_temp._book(p_ref text, p_extra jsonb) returns jsonb language sql as $$
  select public.submit_booking(jsonb_build_object('ref', p_ref, 'branch', 'airport-road', 'room', (pg_temp._j('slug') #>> '{}'),
    'check_in', '2027-03-10', 'check_out', '2027-03-12', 'adults', '2', 'extra_beds', '0', 'name', 'QA bands', 'phone', '+966500000978', 'locale', 'ar') || p_extra)
$$;
select pg_temp._save('b1', pg_temp._book('AR-20991231-QB01', '{"meal_plan": "full_board", "children": "2", "children_bands": ["0", "2"]}'));
select pg_temp._save('b2', pg_temp._book('AR-20991231-QB02', '{"meal_plan": "full_board", "children": "2", "children_ages": ["3", "14"]}'));
select pg_temp._check('B1 by band: the bands stored, their ages beside them, the same meals total as by age',
  (select children = 2 and children_bands = '{0,2}' and children_ages = '{6,13}' and meal_plan = 'full_board' and fallback_reason is distinct from 'needs_ages'
     from public.reservations where ref = 'AR-20991231-QB01')
  and (select meals_total from public.reservations where ref = 'AR-20991231-QB01') = (select meals_total from public.reservations where ref = 'AR-20991231-QB02'),
  (select row(children, children_bands, children_ages, meals_total, fallback_reason)::text from public.reservations where ref = 'AR-20991231-QB01'));
select pg_temp._check('B2 by age (the WhatsApp assistant, an older page): no bands stored, ages as sent',
  (select children_bands is null and children_ages = '{3,14}' from public.reservations where ref = 'AR-20991231-QB02'));
select pg_temp._fails('B3 a band the Settings tiers do not have is refused (children_bands)',
  $$select pg_temp._book('AR-20991231-QB03', '{"meal_plan": "half_board", "children": "1", "children_bands": ["7"]}')$$, 'children_bands');
select pg_temp._save('b4', pg_temp._book('AR-20991231-QB04', '{"meal_plan": "half_board", "children": "2", "children_bands": ["1"]}'));
select pg_temp._check('B4 one band for two children: a request, nothing priced for them (no meals total, no total), no bands kept',
  (select status = 'request' and meals_total is null and total is null and children_bands is null and children_ages is null
     from public.reservations where ref = 'AR-20991231-QB04'),
  (select row(status, fallback_reason, meals_total, total, children_bands, children_ages)::text from public.reservations where ref = 'AR-20991231-QB04'));
select pg_temp._save('b5', pg_temp._book('AR-20991231-QB05', '{"meal_plan": "room_only", "children": "1"}'));
select pg_temp._check('B5 room only with a child: the child counted, no band asked',
  (select children = 1 and children_bands is null and children_ages is null and meal_plan = 'room_only' from public.reservations where ref = 'AR-20991231-QB05'));

select n, test, ok, detail from _r order by n;
rollback;
