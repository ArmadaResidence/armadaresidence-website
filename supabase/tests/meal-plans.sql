-- Meal plans and per-meal prices (6 Dec 2026 — migration 20261206500000_meal_plans; DECISIONS.md 2026-12-06 «2027 website
-- rates, inventory, meal plans and short booking form»):
--   S — the seed: six plans on at both branches, Ahmed's prices (breakfast 20 → 25 from 1 Jan 2027, lunch 55, dinner 60 from
--       1 Jan 2027), the child tiers (free to 6, half to 12);
--   P — pricing: per meal per night at the price in effect that night, children by tier, the plan discount, a stay across
--       31 Dec, a plan without a price on a night (unpriced), a plan off at a branch;
--   Q — meal_plans_quote (anon) and quote_stay with a plan;
--   B — submit_booking: the plan stored, room only without children (NULL), an older page's breakfast choice, a plan not
--       offered refused;
--   H — the history guard and the dashboard RPCs (settings: edit; the previous value returned);
--   F — site_fees and the services price list read the breakfast in effect.
-- ONE transaction, ROLLED BACK at the end. Runs in CI on a local Supabase database (.github/workflows/server-checks.yml);
-- every row of _r must have ok = true.
begin;
set constraints all immediate;

alter table public.staff disable trigger staff_last_admin;
update public.staff set active = false where user_id in (select id from auth.users where email like '%@qa.invalid');
alter table public.staff enable trigger staff_last_admin;

create temp table _r (n serial primary key, test text, ok boolean, detail text);
create temp table _ids (k text primary key, id uuid);
create temp table _res (k text primary key, j jsonb);
grant all on _r, _ids, _res to authenticated, anon, service_role;
grant usage on sequence _r_n_seq to authenticated, anon, service_role;

create function pg_temp._check(p_test text, p_ok boolean, p_detail text default null) returns void
language sql as $$ insert into _r (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
create function pg_temp._id(p_k text) returns uuid language sql stable as $$ select id from _ids where k = p_k $$;
create function pg_temp._j(p_k text) returns jsonb language sql stable as $$ select j from _res where k = p_k $$;
create function pg_temp._save(p_k text, p_j jsonb) returns void language sql as $$ insert into _res values (p_k, p_j) on conflict (k) do update set j = excluded.j $$;
create function pg_temp._root() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.headers', '', true);
  perform set_config('app.batch', '', true);
end $$;
create function pg_temp._as(p_k text) returns void language plpgsql as $$
declare v_sid uuid;
begin
  perform pg_temp._root();
  select s.id into v_sid from auth.sessions s where s.user_id = pg_temp._id(p_k) order by s.created_at, s.id limit 1;
  if v_sid is null then
    v_sid := gen_random_uuid();
    insert into auth.sessions (id, user_id, created_at, updated_at) values (v_sid, pg_temp._id(p_k), now(), now());
  end if;
  insert into internal.verified_sessions (session_id, user_id, method) values (v_sid, pg_temp._id(p_k), 'code') on conflict (session_id) do nothing;
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp._id(p_k), 'role', 'authenticated', 'aal', 'aal1', 'session_id', v_sid)::text, true);
  perform set_config('role', 'authenticated', true);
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
create function pg_temp._d(p_days integer) returns date language sql stable as $$ select (now() at time zone 'Asia/Riyadh')::date + p_days $$;
create function pg_temp._m(p_branch text, p_ci date, p_co date, p_adults int, p_ages int[], p_plan text) returns jsonb language sql stable as
  $$ select internal.price_meals(p_branch, p_ci, p_co, p_adults, coalesce(cardinality(p_ages), 0), p_ages, p_plan) $$;
grant execute on function pg_temp._d(integer) to authenticated, anon, service_role;

-- fixed stays: one in 2026 (breakfast only priced), one in 2027, one across 31 Dec — all in the future while this runs
-- (a run on or after 1 Jan 2027 shifts the 2026 checks to «no 2026 night is left»: then S/P use the seeded rows directly)
insert into _ids values ('admin', gen_random_uuid()), ('viewer', gen_random_uuid()), ('shafa', gen_random_uuid());
insert into auth.users (id, email, aud, role) select id, k || '@sql-meals.qa.invalid', 'authenticated', 'authenticated' from _ids;
insert into public.staff (user_id, full_name, role, branch, active) values
  (pg_temp._id('admin'), 'QA admin', 'admin', null, true),
  (pg_temp._id('viewer'), 'QA viewer', 'reception', 'airport-road', true),
  (pg_temp._id('shafa'), 'QA shafa', 'management', 'shafa-road', true);
select pg_temp._as('admin');
select public.set_permissions(pg_temp._id('viewer'), null, 'reception'::public.staff_role, false, null, true);
select public.set_permissions(pg_temp._id('shafa'), null, 'management'::public.staff_role, false, null, true);
select pg_temp._root();
alter table public.settings disable trigger user;
insert into public.settings (key, value) values ('show_prices', '{"airport-road": true, "shafa-road": true}'), ('instant_booking', '{"airport-road": false, "shafa-road": false}')
on conflict (key) do update set value = excluded.value;
alter table public.settings enable trigger user;

-- ══ S — the seed ══
select pg_temp._check('S1 six plans in order, room only first, the meals of each',
  (select string_agg(code || ':' || array_to_string(meals, '+'), ',' order by sort) from public.meal_plans)
   = 'room_only:,bed_and_breakfast:breakfast,half_board:breakfast+dinner,full_board:breakfast+lunch+dinner,lunch_only:lunch,dinner_only:dinner',
  (select string_agg(code, ',' order by sort) from public.meal_plans));
select pg_temp._check('S2 (9 Dec 2026) room only and breakfast on at both branches, the four other plans off',
  (select count(*) = 12 and bool_and(enabled = (plan_code in ('room_only', 'bed_and_breakfast'))) from public.meal_plan_branches));
select pg_temp._check('S2b (9 Dec 2026) the lunch / dinner FAQ question unpublished, its text kept',
  (select f.hidden and (f.live ->> 'hidden')::boolean and f.q_ar <> '' and f.a_ar <> '' from public.faq_items f where f.key = 'meal-plans'));
-- 9 Dec 2026 (DECISIONS.md «… only room only and breakfast bookable»): production keeps half board, full board, lunch only
-- and dinner only off; this file tests the engine with every plan on (rolled back).
update public.meal_plan_branches b set enabled = true where b.plan_code in ('half_board', 'full_board', 'lunch_only', 'dinner_only') and not b.enabled;
select pg_temp._check('S3 the prices: breakfast 20 / 25 from 2027-01-01, lunch 55 and dinner 60 from 2027-01-01, both branches',
  (select count(*) = 8 from public.meal_prices)
  and internal.meal_price('shafa-road', 'breakfast', date '2026-12-31') = 20 and internal.meal_price('shafa-road', 'breakfast', date '2027-01-01') = 25
  and internal.meal_price('airport-road', 'lunch', date '2026-12-31') is null and internal.meal_price('airport-road', 'lunch', date '2027-01-01') = 55
  and internal.meal_price('airport-road', 'dinner', date '2027-06-01') = 60);
select pg_temp._check('S4 the child tiers: free up to 6, half up to 12, the adult price from 13',
  internal.meal_child_price(60, 3, internal.meal_child_tiers()) = 0 and internal.meal_child_price(60, 6, internal.meal_child_tiers()) = 0
  and internal.meal_child_price(60, 8, internal.meal_child_tiers()) = 30 and internal.meal_child_price(25, 12, internal.meal_child_tiers()) = 12.5
  and internal.meal_child_price(60, 14, internal.meal_child_tiers()) = 60);
select pg_temp._check('S5 the bookings before: breakfast with → bed_and_breakfast, without → room_only, meals_total = the breakfast charged',
  not exists (select 1 from public.reservations r where r.meal_plan is null
                 or (r.breakfast::text = 'with' and r.meal_plan <> 'bed_and_breakfast') or (r.breakfast::text = 'without' and r.meal_plan <> 'room_only')
                 or (r.breakfast::text = 'with' and r.meals_total is distinct from r.breakfast_total)));

-- ══ P — pricing (internal.price_meals; dates fixed — pricing does not look at today) ══
select pg_temp._check('P1 a 2026 night: breakfast 20 × 2 adults = 40; half board unpriced (no dinner price yet)',
  (pg_temp._m('airport-road', date '2026-12-30', date '2026-12-31', 2, null, 'bed_and_breakfast') ->> 'meals_total')::numeric = 40
  and (pg_temp._m('airport-road', date '2026-12-30', date '2026-12-31', 2, null, 'half_board') ->> 'ok')::boolean = false
  and pg_temp._m('airport-road', date '2026-12-30', date '2026-12-31', 2, null, 'half_board') ->> 'reason' = 'unpriced'
  and pg_temp._m('airport-road', date '2026-12-30', date '2026-12-31', 2, null, 'half_board') -> 'unpriced' = '["dinner"]'::jsonb,
  pg_temp._m('airport-road', date '2026-12-30', date '2026-12-31', 2, null, 'half_board')::text);
select pg_temp._check('P2 2027, 2 adults, one night: half board 170, full board 280, lunch only 110, dinner only 120, room only 0',
  (pg_temp._m('shafa-road', date '2027-03-10', date '2027-03-11', 2, null, 'half_board') ->> 'meals_total')::numeric = 170
  and (pg_temp._m('shafa-road', date '2027-03-10', date '2027-03-11', 2, null, 'full_board') ->> 'meals_total')::numeric = 280
  and (pg_temp._m('shafa-road', date '2027-03-10', date '2027-03-11', 2, null, 'lunch_only') ->> 'meals_total')::numeric = 110
  and (pg_temp._m('shafa-road', date '2027-03-10', date '2027-03-11', 2, null, 'dinner_only') ->> 'meals_total')::numeric = 120
  and (pg_temp._m('shafa-road', date '2027-03-10', date '2027-03-11', 2, null, 'room_only') ->> 'meals_total')::numeric = 0);
select pg_temp._check('P3 children 3, 8 and 14, full board, one 2027 night: 280 + 0 + 70 + 140 = 490; lunch and dinner kept apart',
  (pg_temp._m('airport-road', date '2027-07-01', date '2027-07-02', 2, '{3,8,14}', 'full_board') ->> 'meals_total')::numeric = 490
  and (select (l ->> 'total')::numeric from jsonb_array_elements(pg_temp._m('airport-road', date '2027-07-01', date '2027-07-02', 2, '{3,8,14}', 'full_board') -> 'lines') l where l ->> 'meal' = 'lunch') = 55 * 2 + 27.5 + 55
  and (select (l ->> 'total')::numeric from jsonb_array_elements(pg_temp._m('airport-road', date '2027-07-01', date '2027-07-02', 2, '{3,8,14}', 'full_board') -> 'lines') l where l ->> 'meal' = 'dinner') = 60 * 2 + 30 + 60,
  pg_temp._m('airport-road', date '2027-07-01', date '2027-07-02', 2, '{3,8,14}', 'full_board')::text);
select pg_temp._check('P4 children without their ages: needs_ages, no total; room only never asks',
  (pg_temp._m('airport-road', date '2027-07-01', date '2027-07-02', 2, null, 'half_board') || '{}'::jsonb) ->> 'needs_ages' = 'false'
  and (internal.price_meals('airport-road', date '2027-07-01', date '2027-07-02', 2, 2, null, 'half_board') ->> 'needs_ages')::boolean
  and internal.price_meals('airport-road', date '2027-07-01', date '2027-07-02', 2, 2, null, 'half_board') ->> 'meals_total' is null
  and not (internal.price_meals('airport-road', date '2027-07-01', date '2027-07-02', 2, 2, null, 'room_only') ->> 'needs_ages')::boolean);
select pg_temp._check('P5 a stay across 31 Dec: breakfast 2 × 20 + 2 × 25 = 90; lunch-only unpriced (31 Dec has none)',
  (pg_temp._m('airport-road', date '2026-12-31', date '2027-01-02', 2, null, 'bed_and_breakfast') ->> 'meals_total')::numeric = 90
  and pg_temp._m('airport-road', date '2026-12-31', date '2027-01-02', 2, null, 'bed_and_breakfast') ->> 'per_night' is null
  and pg_temp._m('airport-road', date '2026-12-31', date '2027-01-02', 2, null, 'lunch_only') ->> 'reason' = 'unpriced');
update public.meal_plans set discount_pct = 10 where code = 'half_board';
select pg_temp._check('P6 a plan discount: half board 10 % off → 2 × 85 × 0.9 = 153, the discount 17 named',
  (pg_temp._m('airport-road', date '2027-03-10', date '2027-03-11', 2, null, 'half_board') ->> 'meals_total')::numeric = 153
  and (pg_temp._m('airport-road', date '2027-03-10', date '2027-03-11', 2, null, 'half_board') ->> 'discount')::numeric = 17);
update public.meal_plans set discount_pct = null where code = 'half_board';
update public.meal_plan_branches set enabled = false where plan_code = 'lunch_only' and branch = 'shafa-road';
select pg_temp._check('P7 a plan off at a branch: reason off; still on at the other',
  pg_temp._m('shafa-road', date '2027-03-10', date '2027-03-11', 2, null, 'lunch_only') ->> 'reason' = 'off'
  and (pg_temp._m('airport-road', date '2027-03-10', date '2027-03-11', 2, null, 'lunch_only') ->> 'ok')::boolean);
select pg_temp._fails('P8 «الغرفة فقط» can never be switched off', $$update public.meal_plan_branches set enabled = false where plan_code = 'room_only' and branch = 'airport-road'$$, 'room_only_always');
select pg_temp._fails('P9 a plan''s meals are fixed', $$update public.meal_plans set meals = '{breakfast}' where code = 'full_board'$$, 'meal_plan_fixed');

-- ══ Q — the public quotes ══
select pg_temp._anon();
select pg_temp._save('q1', public.meal_plans_quote('shafa-road', pg_temp._d(30), pg_temp._d(32), 2, 0, null));
select pg_temp._check('Q1 meal_plans_quote (anon): room only first, lunch-only (off at Shafa) left out, each plan with its add-on',
  (pg_temp._j('q1') ->> 'ok')::boolean and (pg_temp._j('q1') -> 'plans' -> 0 ->> 'plan') = 'room_only'
  and not exists (select 1 from jsonb_array_elements(pg_temp._j('q1') -> 'plans') x where x ->> 'plan' = 'lunch_only')
  and not exists (select 1 from jsonb_array_elements(pg_temp._j('q1') -> 'plans') x where x ? 'lines'),
  pg_temp._j('q1')::text);
select pg_temp._check('Q2 meal_plans_quote refuses a past arrival', (public.meal_plans_quote('shafa-road', pg_temp._d(-1), pg_temp._d(1)) ->> 'ok')::boolean = false);
select pg_temp._root();
insert into _ids select 'rt', id from public.room_types where branch = 'airport-road' and not is_test and active order by sort, slug limit 1;
update public.room_types set base_rate = 300, bookable = true where id = pg_temp._id('rt');
delete from public.rate_overrides where room_type_id = pg_temp._id('rt');
-- 9 Dec 2026 («الأساسي» never prices a stay — migration 20261209500000): the fixture's nights get a dated rate at its
-- «الأساسي», a day older than any rate the test adds itself (those still win)
insert into public.rate_overrides (room_type_id, date_from, date_to, price, active, created_at)
select rt.id, pg_temp._d(0), pg_temp._d(420), coalesce(rt.base_rate, 300), true, now() - interval '1 day' from public.room_types rt where rt.id = pg_temp._id('rt');
insert into _res select 'slug', to_jsonb(slug) from public.room_types where id = pg_temp._id('rt');
select pg_temp._anon();
select pg_temp._save('q2', public.quote_stay('airport-road', (pg_temp._j('slug') #>> '{}'), date '2027-03-10', date '2027-03-12', 2, 1, '{8}', 0, 'half_board'));
select pg_temp._check('Q3 quote_stay with a plan: room 600 + half board (2 × 85 + 42.50) × 2 = 425 → total 1025; breakfast with',
  (pg_temp._j('q2') -> 'quote' ->> 'room_total')::numeric = 600 and (pg_temp._j('q2') -> 'quote' ->> 'meals_total')::numeric = 425
  and (pg_temp._j('q2') -> 'quote' ->> 'total')::numeric = 1025 and pg_temp._j('q2') -> 'quote' ->> 'breakfast' = 'with'
  and pg_temp._j('q2') -> 'quote' ->> 'meal_plan' = 'half_board',
  pg_temp._j('q2')::text);
select pg_temp._check('Q4 quote_stay still takes the former breakfast choice (with = breakfast plan)',
  (public.quote_stay('airport-road', (pg_temp._j('slug') #>> '{}'), date '2027-03-10', date '2027-03-11', 2, 0, null, 0, 'with') -> 'quote' ->> 'meal_plan') = 'bed_and_breakfast');
select pg_temp._check('Q5 an unknown plan is refused', (public.quote_stay('airport-road', 'x', date '2027-03-10', date '2027-03-11', 2, 0, null, 0, 'brunch') ->> 'error') = 'invalid');

-- ══ B — bookings ══
select pg_temp._root();
create function pg_temp._book(p_ref text, p_extra jsonb) returns jsonb language sql as $$
  select public.submit_booking(jsonb_build_object('ref', p_ref, 'branch', 'airport-road', 'room', (pg_temp._j('slug') #>> '{}'),
    'check_in', '2027-03-10', 'check_out', '2027-03-12', 'adults', '2', 'extra_beds', '0', 'name', 'QA meals', 'phone', '+966500000977', 'locale', 'ar') || p_extra)
$$;
select pg_temp._save('b1', pg_temp._book('AR-20991231-QM01', '{"meal_plan": "room_only"}'));
select pg_temp._check('B1 room only without children: children and ages NULL, meals_total 0, breakfast without',
  (select children is null and children_ages is null and meal_plan = 'room_only' and meals_total = 0 and breakfast::text = 'without'
     from public.reservations where ref = 'AR-20991231-QM01'),
  (select row(children, meal_plan, meals_total, breakfast)::text from public.reservations where ref = 'AR-20991231-QM01'));
select pg_temp._save('b2', pg_temp._book('AR-20991231-QM02', '{"meal_plan": "full_board", "children": "2", "children_ages": ["3", "14"]}'));
select pg_temp._check('B2 full board with children: the plan, the meals total and its per-night snapshot stored',
  (select meal_plan = 'full_board' and children = 2 and children_ages = '{3,14}' and breakfast::text = 'with'
          and (pricing -> 'meals' ->> 'plan') = 'full_board' and jsonb_array_length(pricing -> 'meals' -> 'lines') = 3
          and (pricing -> 'meals' -> 'child_tiers') is not null
     from public.reservations where ref = 'AR-20991231-QM02'));
select pg_temp._save('b3', pg_temp._book('AR-20991231-QM03', '{"breakfast": "with", "children": "0"}'));
select pg_temp._check('B3 an older page (breakfast with): bed_and_breakfast, children 0',
  (select meal_plan = 'bed_and_breakfast' and children = 0 from public.reservations where ref = 'AR-20991231-QM03'));
select pg_temp._fails('B4 a plan off at the branch is refused (meal_plan)', $$select pg_temp._book('AR-20991231-QM04', '{"meal_plan": "lunch_only", "branch": "shafa-road", "room": ""}')$$, 'meal_plan');
select pg_temp._fails('B5 a plan without a price on a night is refused', format($$select public.submit_booking(jsonb_build_object('ref', 'AR-20991231-QM05', 'branch', 'airport-road', 'room', '', 'check_in', %L, 'check_out', '2027-01-02', 'adults', '2', 'extra_beds', '0', 'meal_plan', 'dinner_only', 'name', 'QA meals', 'phone', '+966500000977', 'locale', 'ar'))$$, date '2026-12-31'), 'meal_plan');

-- ══ H — the history and the dashboard ══
select pg_temp._fails('H1 a price in effect is history: no update', $$update public.meal_prices set price = 21 where meal = 'breakfast' and branch = 'airport-road' and effective_from = date '2026-01-01'$$, 'meal_price_past');
select pg_temp._fails('H2 … and no delete', $$delete from public.meal_prices where meal = 'breakfast' and branch = 'airport-road' and effective_from = date '2026-01-01'$$, 'meal_price_past');
select pg_temp._fails('H3 a new price never starts in the past', $$insert into public.meal_prices (branch, meal, effective_from, price) values ('airport-road', 'lunch', date '2026-01-02', 50)$$, 'meal_price_past');
select pg_temp._as('viewer');
select pg_temp._fails('H4 reception (settings: view) cannot set a price', format($$select public.meal_price_set('airport-road', 'lunch', %L, 50)$$, pg_temp._d(40)), '42501');
select pg_temp._check('H5 … but reads «الوجبات والخطط»', (public.meal_settings() -> 'plans' -> 0 ->> 'code') = 'room_only');
select pg_temp._as('admin');
select pg_temp._save('h6', public.meal_price_set('airport-road', 'lunch', pg_temp._d(400), 58));
select pg_temp._check('H6 the admin schedules a lunch price: a new row, one audit batch', (pg_temp._j('h6') ->> 'previous') is null
  and exists (select 1 from public.audit_log a where a.batch_id = (pg_temp._j('h6') ->> 'batch_id')::uuid and a.entity = 'meal_prices'));
select pg_temp._save('h7', public.meal_price_set('airport-road', 'lunch', pg_temp._d(400), 59));
select pg_temp._check('H7 the same day again: that future row''s price changes, the previous one returned', (pg_temp._j('h7') ->> 'previous')::numeric = 58
  and internal.meal_price('airport-road', 'lunch', pg_temp._d(400)) = 59);
select pg_temp._save('h8', public.meal_price_delete((pg_temp._j('h6') ->> 'id')::uuid));
select pg_temp._check('H8 a future price can be removed («تراجع»)', (pg_temp._j('h8') ->> 'ok')::boolean
  and internal.meal_price('airport-road', 'lunch', pg_temp._d(400)) = 55);
select pg_temp._save('h9', public.meal_plan_save('half_board', 'نصف إقامة', 'Half board', 5, 2, '{"airport-road": true, "shafa-road": false}'));
select pg_temp._check('H9 meal_plan_save: names, discount, a branch off; the previous plan returned',
  (pg_temp._j('h9') -> 'previous' ->> 'discount_pct') is null
  and (select (x ->> 'discount_pct')::numeric = 5 and not (x -> 'branches' ->> 'shafa-road')::boolean
         from jsonb_array_elements(public.meal_settings() -> 'plans') x where x ->> 'code' = 'half_board'));
select pg_temp._as('shafa');
select pg_temp._fails('H10 a one-branch user cannot switch the other branch', $$select public.meal_plan_save('half_board', 'نصف إقامة', 'Half board', 5, 2, '{"airport-road": false, "shafa-road": false}')$$, '42501');
select pg_temp._as('admin');
select pg_temp._save('h11', public.set_setting('meal_child_tiers', '[{"max_age": 5, "pct": 0}, {"max_age": 11, "pct": 40}]'));
select pg_temp._check('H11 the child tiers through the settings check', (pg_temp._j('h11') ->> 'ok')::boolean
  and internal.meal_child_price(100, 9, internal.meal_child_tiers()) = 40);
select pg_temp._fails('H12 malformed tiers are refused', $$select public.set_setting('meal_child_tiers', '[{"max_age": 12, "pct": 50}, {"max_age": 6, "pct": 0}]')$$, 'settings.meal_child_tiers');
select pg_temp._root();

-- ══ F — the fees the site and the assistant state ══
update public.settings set value = '[{"max_age": 6, "pct": 0}, {"max_age": 12, "pct": 50}]' where key = 'meal_child_tiers';
alter table public.meal_prices disable trigger meal_prices_guard;
insert into public.meal_prices (branch, meal, effective_from, price) values ('airport-road', 'breakfast', internal.riyadh_today(), 30)
on conflict (branch, meal, effective_from) do update set price = excluded.price;
alter table public.meal_prices enable trigger meal_prices_guard;
select pg_temp._check('F1 site_fees: the breakfast in effect today and its child tiers as prices',
  (public.site_fees() ->> 'breakfast_adult')::numeric = 30 and public.site_fees() -> 'breakfast_child_tiers' = '[{"max_age": 6, "price": 0}, {"max_age": 12, "price": 15}]'::jsonb,
  public.site_fees()::text);
select pg_temp._as('admin');
select pg_temp._check('F2 the services price list reads the same', (public.hub_service_prices() -> 'breakfast' ->> 'adult')::numeric = 30);
select pg_temp._root();
select pg_temp._check('F3 the assistant''s fee fill: 30 ريالًا', internal.hub_fill_fees('{breakfast}', 'ar') = '30 ريالًا');

select n, test, ok, detail from _r order by n;
rollback;
