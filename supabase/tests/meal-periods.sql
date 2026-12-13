-- Seasonal meals, session 1 (13 Dec 2026 — migration 20261213100000_meal_periods; DECISIONS.md 2026-12-13 «Seasonal meals:
-- periods, new meals and plans»):
--   S — the seed: the three meals and the six plans built in, no period;
--   A — periods: precedence (the newest covering the night and its weekday), weekdays, switch ON + closed = stop-sell that
--       reopens, switch OFF + open = sold only inside, the stay's edge nights, room only refused, quote / submit / the
--       chat's submit refused for a closed plan, an existing booking unchanged, the state per night, the status line;
--   B — new meals and plans: a meal priced, a plan quoted with the child tiers and its discount, OFF at both branches when
--       created, its names on the quote lines, booked, then never deleted (hidden only);
--   C — revert_batch: a period, a plan, a meal, a switch, a deleted period, a deleted meal and a deleted plan;
--   R — permissions: reception read-only, a one-branch user at its branch only, anon nowhere.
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
create function pg_temp._ok(p_branch text, p_ci date, p_co date, p_plan text) returns boolean language sql stable as
  $$ select (internal.price_meals(p_branch, p_ci, p_co, 2, 0, null, p_plan) ->> 'ok')::boolean $$;
create function pg_temp._why(p_branch text, p_ci date, p_co date, p_plan text) returns text language sql stable as
  $$ select internal.price_meals(p_branch, p_ci, p_co, 2, 0, null, p_plan) ->> 'reason' $$;
-- a period written directly (fixed 2027 dates: pricing never looks at today); its created_at = now + n seconds (the order)
create function pg_temp._period(p_branch text, p_plan text, p_from date, p_to date, p_state text, p_n integer, p_wd integer default 127) returns uuid
language sql as $$
  insert into public.meal_plan_periods (branch, plan_code, start_date, end_date, weekdays, state, created_at)
  values (p_branch, p_plan, p_from, p_to, p_wd, p_state, clock_timestamp() + make_interval(secs => p_n)) returning id
$$;
grant execute on function pg_temp._d(integer) to authenticated, anon, service_role;

insert into _ids values ('admin', gen_random_uuid()), ('viewer', gen_random_uuid()), ('shafa', gen_random_uuid());
insert into auth.users (id, email, aud, role) select id, k || '@sql-periods.qa.invalid', 'authenticated', 'authenticated' from _ids;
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
update public.settings set value = '[{"max_age": 6, "pct": 0}, {"max_age": 12, "pct": 50}]' where key = 'meal_child_tiers';
alter table public.settings enable trigger user;

-- the room fixture (Airport Road and Shafa Road, a dated rate on every night)
insert into _ids select 'rt', id from public.room_types where branch = 'airport-road' and not is_test and active order by sort, slug limit 1;
insert into _ids select 'rts', id from public.room_types where branch = 'shafa-road' and not is_test and active order by sort, slug limit 1;
update public.room_types set base_rate = 300, bookable = true where id in (pg_temp._id('rt'), pg_temp._id('rts'));
delete from public.rate_overrides where room_type_id in (pg_temp._id('rt'), pg_temp._id('rts'));
insert into public.rate_overrides (room_type_id, date_from, date_to, price, active, created_at)
select rt.id, pg_temp._d(0), pg_temp._d(500), 300, true, now() - interval '1 day' from public.room_types rt where rt.id in (pg_temp._id('rt'), pg_temp._id('rts'));
insert into _res select 'slug', to_jsonb(slug) from public.room_types where id = pg_temp._id('rt');
insert into _res select 'slugs', to_jsonb(slug) from public.room_types where id = pg_temp._id('rts');
create function pg_temp._book(p_ref text, p_extra jsonb) returns jsonb language sql as $$
  select public.submit_booking(jsonb_build_object('ref', p_ref, 'branch', 'airport-road', 'room', (pg_temp._j('slug') #>> '{}'),
    'check_in', '2027-03-20', 'check_out', '2027-03-22', 'adults', '2', 'children', '0', 'extra_beds', '0', 'name', 'QA periods', 'phone', '+966500000978', 'locale', 'ar') || p_extra)
$$;

-- ══ S — the seed ══
select pg_temp._check('S1 the three meals built in, in order, with the names the code used',
  (select string_agg(code || ':' || name_ar || ':' || name_en || ':' || builtin::text, ',' order by sort) from public.meals)
   = 'breakfast:الإفطار:Breakfast:true,lunch:الغداء:Lunch:true,dinner:العشاء:Dinner:true');
select pg_temp._check('S2 the six plans built in and active; no period', (select count(*) = 6 and bool_and(builtin and active) from public.meal_plans)
  and not exists (select 1 from public.meal_plan_periods));
-- the engine with every plan on (rolled back): production keeps four of them off (9 Dec 2026)
update public.meal_plan_branches b set enabled = true where not b.enabled;

-- ══ A — periods ══
insert into _ids values ('pa1', pg_temp._period('airport-road', 'bed_and_breakfast', date '2027-03-10', date '2027-03-15', 'closed', 1));
select pg_temp._check('A1 switch ON + closed 10–15 Mar: 8→10 sold (10 Mar is the check-out day), 9→11 not, 16→18 sold again, 15→16 not',
  pg_temp._ok('airport-road', date '2027-03-08', date '2027-03-10', 'bed_and_breakfast')
  and not pg_temp._ok('airport-road', date '2027-03-09', date '2027-03-11', 'bed_and_breakfast')
  and pg_temp._ok('airport-road', date '2027-03-16', date '2027-03-18', 'bed_and_breakfast')
  and not pg_temp._ok('airport-road', date '2027-03-15', date '2027-03-16', 'bed_and_breakfast'));
select pg_temp._check('A2 the reason of a closed stay is closed; the other branch is not touched',
  pg_temp._why('airport-road', date '2027-03-09', date '2027-03-11', 'bed_and_breakfast') = 'closed'
  and pg_temp._ok('shafa-road', date '2027-03-09', date '2027-03-11', 'bed_and_breakfast'));
insert into _ids values ('pa3', pg_temp._period('airport-road', 'bed_and_breakfast', date '2027-03-12', date '2027-03-13', 'open', 2));
select pg_temp._check('A3 a newer open period inside the closed one wins on its nights only: 12→14 sold, 11→13 not',
  pg_temp._ok('airport-road', date '2027-03-12', date '2027-03-14', 'bed_and_breakfast')
  and not pg_temp._ok('airport-road', date '2027-03-11', date '2027-03-13', 'bed_and_breakfast'));
insert into _ids values ('pa4', pg_temp._period('airport-road', 'bed_and_breakfast', date '2027-03-01', date '2027-03-31', 'closed', 3));
select pg_temp._check('A4 … and a newer closed period over both wins again: 12→14 not sold',
  not pg_temp._ok('airport-road', date '2027-03-12', date '2027-03-14', 'bed_and_breakfast'));
-- weekdays: Fridays only (1 << 5) in April 2027 (1 Apr 2027 is a Thursday; 2 and 9 Apr are Fridays)
insert into _ids values ('pa5', pg_temp._period('airport-road', 'half_board', date '2027-04-01', date '2027-04-30', 'closed', 4, 32));
select pg_temp._check('A5 a Friday-only closure: Thursday night 1→2 Apr sold, Friday night 2→3 not, Saturday 3→5 sold',
  pg_temp._ok('airport-road', date '2027-04-01', date '2027-04-02', 'half_board')
  and not pg_temp._ok('airport-road', date '2027-04-02', date '2027-04-03', 'half_board')
  and pg_temp._ok('airport-road', date '2027-04-03', date '2027-04-05', 'half_board'));
update public.meal_plan_branches set enabled = false where plan_code = 'lunch_only' and branch = 'shafa-road';
insert into _ids values ('pa6', pg_temp._period('shafa-road', 'lunch_only', date '2027-05-01', date '2027-05-10', 'open', 5));
select pg_temp._check('A6 switch OFF + open 1–10 May: 2→4 sold, 9→11 sold (10 is its last night), 10→12 not (11 outside), June off',
  pg_temp._ok('shafa-road', date '2027-05-02', date '2027-05-04', 'lunch_only') and pg_temp._ok('shafa-road', date '2027-05-09', date '2027-05-11', 'lunch_only')
  and not pg_temp._ok('shafa-road', date '2027-05-10', date '2027-05-12', 'lunch_only')
  and pg_temp._why('shafa-road', date '2027-06-01', date '2027-06-03', 'lunch_only') = 'off');
select pg_temp._anon();
select pg_temp._save('q6', public.meal_plans_quote('shafa-road', date '2027-05-02', date '2027-05-04', 2, 0, null));
select pg_temp._save('q6b', public.meal_plans_quote('shafa-road', date '2027-06-01', date '2027-06-03', 2, 0, null));
select pg_temp._check('A7 meal_plans_quote lists the switched-off plan inside its open period, not outside it',
  exists (select 1 from jsonb_array_elements(pg_temp._j('q6') -> 'plans') x where x ->> 'plan' = 'lunch_only' and (x ->> 'ok')::boolean)
  and not exists (select 1 from jsonb_array_elements(pg_temp._j('q6b') -> 'plans') x where x ->> 'plan' = 'lunch_only'), pg_temp._j('q6')::text);
select pg_temp._save('q8', public.meal_plans_quote('airport-road', date '2027-03-09', date '2027-03-11', 2, 0, null));
select pg_temp._check('A8 … and a closed plan comes back not ok (reason closed): the form leaves it out like an unpriced one',
  exists (select 1 from jsonb_array_elements(pg_temp._j('q8') -> 'plans') x where x ->> 'plan' = 'bed_and_breakfast' and not (x ->> 'ok')::boolean and x ->> 'reason' = 'closed'));
select pg_temp._save('q9', public.quote_stay('airport-road', (pg_temp._j('slug') #>> '{}'), date '2027-03-09', date '2027-03-11', 2, 0, null, 0, 'bed_and_breakfast'));
select pg_temp._check('A9 quote_stay with a closed plan: plan_ok false, no total', (pg_temp._j('q9') -> 'quote' ->> 'plan_ok')::boolean = false
  and pg_temp._j('q9') -> 'quote' ->> 'total' is null, pg_temp._j('q9')::text);
select pg_temp._root();
select pg_temp._fails('A10 «الغرفة فقط» never gets a period', $$insert into public.meal_plan_periods (branch, plan_code, start_date, end_date, state) values ('airport-road', 'room_only', date '2027-03-01', date '2027-03-02', 'closed')$$, '23514');
select pg_temp._fails('A11 a period ends on or after its start', $$insert into public.meal_plan_periods (branch, plan_code, start_date, end_date, state) values ('airport-road', 'half_board', date '2027-03-02', date '2027-03-01', 'closed')$$, '23514');
select pg_temp._fails('A12 submit_booking refuses a plan closed on a night of the stay (nothing stored)',
  $$select pg_temp._book('AR-20991231-QP01', '{"meal_plan": "bed_and_breakfast", "check_in": "2027-03-09", "check_out": "2027-03-11"}')$$, 'meal_plan');
select pg_temp._fails('A13 … and so does the chat''s submit_booking_sourced',
  $$select public.submit_booking_sourced(jsonb_build_object('ref', 'AR-20991231-QP02', 'branch', 'airport-road', 'room', '', 'check_in', '2027-03-09', 'check_out', '2027-03-11', 'adults', '2', 'children', '0', 'extra_beds', '0', 'meal_plan', 'bed_and_breakfast', 'name', 'QA periods', 'phone', '+966500000978', 'locale', 'ar', 'booking_source', 'assistant_whatsapp'))$$, 'meal_plan');
select pg_temp._check('A14 nothing was stored for the refused bookings', not exists (select 1 from public.reservations where ref in ('AR-20991231-QP01', 'AR-20991231-QP02')));
-- an existing booking is never changed by a period
select pg_temp._save('b0', pg_temp._book('AR-20991231-QP03', '{"meal_plan": "full_board", "check_in": "2027-06-20", "check_out": "2027-06-22"}'));
insert into _res select 'b0row', to_jsonb(r) - 'updated_at' from public.reservations r where r.ref = 'AR-20991231-QP03';
select pg_temp._as('admin');
select pg_temp._save('a15', public.meal_period_save(null, array['airport-road'], array['full_board'], date '2027-06-01', date '2027-06-30', 127, 'closed', 'QA'));
select pg_temp._root();
select pg_temp._check('A15 a closed period over an existing booking: the booking unchanged, its count returned as information',
  (pg_temp._j('a15') ->> 'bookings')::int >= 1
  and (select to_jsonb(r) - 'updated_at' from public.reservations r where r.ref = 'AR-20991231-QP03') = pg_temp._j('b0row'), pg_temp._j('a15')::text);
select pg_temp._as('admin');
select pg_temp._check('A16 the bookings count follows the weekdays (Saturdays only: the stay''s nights are Sunday and Monday → 0)',
  (public.meal_period_bookings(array['airport-road'], array['full_board'], date '2027-06-01', date '2027-06-30', 64) ->> 'count')::int = 0
  and (public.meal_period_bookings(array['airport-road'], array['full_board'], date '2027-06-01', date '2027-06-30', 127) ->> 'count')::int >= 1);
select pg_temp._check('A17 meal_plan_states: breakfast at Airport Road closed on 1 Mar by a period (A4 closes all of March), open on 28 Feb by the switch; room only fixed',
  exists (select 1 from public.meal_plan_states('airport-road', date '2027-02-27', date '2027-03-01') s where s.plan_code = 'bed_and_breakfast' and s.night = date '2027-03-01' and not s.open and s.source = 'period')
  and exists (select 1 from public.meal_plan_states('airport-road', date '2027-02-27', date '2027-03-01') s where s.plan_code = 'bed_and_breakfast' and s.night = date '2027-02-28' and s.open and s.source = 'switch')
  and exists (select 1 from public.meal_plan_states('airport-road', date '2027-02-27', date '2027-03-01') s where s.plan_code = 'room_only' and s.open and s.source = 'fixed'));
-- the status line: a stop-sell from today for 5 nights (switch on) and an opening in 3 days (switch off)
select pg_temp._save('a18', public.meal_period_save(null, array['shafa-road'], array['half_board'], pg_temp._d(0), pg_temp._d(4), 127, 'closed', null));
select pg_temp._root();
update public.meal_plan_branches set enabled = false where plan_code = 'dinner_only' and branch = 'shafa-road';
select pg_temp._as('admin');
select pg_temp._save('a18b', public.meal_period_save(null, array['shafa-road'], array['dinner_only'], pg_temp._d(3), pg_temp._d(9), 127, 'open', null));
select pg_temp._root();
select pg_temp._check('A18 the status: «مغلقة الآن حتى» the last closed night (reopens), «تفتح من» an opening date, «مفتوحة الآن»',
  internal.meal_plan_status('shafa-road', 'half_board') = jsonb_build_object('open', false, 'next_change', pg_temp._d(5), 'until', pg_temp._d(4), 'from', pg_temp._d(5), 'reopens', true)
  and (internal.meal_plan_status('shafa-road', 'dinner_only') ->> 'from')::date = pg_temp._d(3) and not (internal.meal_plan_status('shafa-road', 'dinner_only') ->> 'reopens')::boolean
  and (internal.meal_plan_status('airport-road', 'room_only') ->> 'open')::boolean,
  internal.meal_plan_status('shafa-road', 'half_board')::text);
select pg_temp._as('admin');
select pg_temp._check('A19 meal_settings carries the status per branch and the periods with their phase',
  (select (x -> 'status' -> 'shafa-road' ->> 'open')::boolean = false from jsonb_array_elements(public.meal_settings() -> 'plans') x where x ->> 'code' = 'half_board')
  and (select count(*) >= 2 from jsonb_array_elements(public.meal_settings() -> 'periods') x where x ->> 'phase' in ('current', 'upcoming')));
-- the edit rules
select pg_temp._fails('A20 a new period never starts in the past', format($$select public.meal_period_save(null, array['shafa-road'], array['half_board'], %L, %L, 127, 'closed', null)$$, pg_temp._d(-1), pg_temp._d(2)), 'period_past');
select pg_temp._fails('A21 a current period: only its end changes', format($$select public.meal_period_save(%L, null, null, %L, %L, 127, 'open', null)$$, (pg_temp._j('a18') -> 'ids' ->> 0), pg_temp._d(0), pg_temp._d(4)), 'period_current');
select pg_temp._fails('A22 … never before today', format($$select public.meal_period_save(%L, null, null, %L, %L, 127, 'closed', null)$$, (pg_temp._j('a18') -> 'ids' ->> 0), pg_temp._d(0), pg_temp._d(-1)), 'dates');
select pg_temp._save('a23', public.meal_period_save((pg_temp._j('a18') -> 'ids' ->> 0)::uuid, null, null, pg_temp._d(0), pg_temp._d(1), 127, 'closed', null));
select pg_temp._root();
select pg_temp._check('A23 … and its end moves earlier (not before today)', (select end_date = pg_temp._d(1) from public.meal_plan_periods where id = (pg_temp._j('a18') -> 'ids' ->> 0)::uuid));
select pg_temp._as('admin');
select pg_temp._fails('A24 a current period cannot be deleted', format($$select public.meal_period_delete(%L)$$, (pg_temp._j('a18') -> 'ids' ->> 0)), 'period_started');
select pg_temp._fails('A25 room only is not offered in the periods dialog', format($$select public.meal_period_save(null, array['shafa-road'], array['room_only'], %L, %L, 127, 'closed', null)$$, pg_temp._d(3), pg_temp._d(4)), 'room_only_always');
select pg_temp._root();

-- ══ B — new meals and plans ══
select pg_temp._as('admin');
select pg_temp._save('m1', public.meal_save(null, 'الإفطار الرمضاني', 'Iftar', 3));
select pg_temp._save('m2', public.meal_save(null, 'السحور', 'Suhoor', 4));
select pg_temp._save('m3', public.meal_save(null, 'وجبة', 'Iftar', 5));
select pg_temp._root();
select pg_temp._check('B1 a new meal gets a stable code from its English name, unique',
  pg_temp._j('m1') ->> 'code' = 'iftar' and pg_temp._j('m2') ->> 'code' = 'suhoor' and pg_temp._j('m3') ->> 'code' = 'iftar_2'
  and exists (select 1 from public.meals where code = 'iftar' and not builtin and active));
select pg_temp._as('admin');
select public.meal_delete('iftar_2');
select pg_temp._save('m4', public.meal_price_set('shafa-road', 'iftar', date '2027-02-01', 70));
select pg_temp._save('m5', public.meal_price_set('shafa-road', 'suhoor', date '2027-02-01', 40));
select pg_temp._check('B2 the new meals priced per branch with «يسري من»', internal.meal_price('shafa-road', 'iftar', date '2027-02-10') = 70
  and internal.meal_price('shafa-road', 'suhoor', date '2027-02-10') = 40 and internal.meal_price('airport-road', 'iftar', date '2027-02-10') is null);
select pg_temp._save('p1', public.meal_plan_create('باقة رمضان', 'Ramadan package', array['iftar', 'suhoor'], 10, 6));
select pg_temp._root();
select pg_temp._check('B3 «+ خطة»: its code, both branches OFF', pg_temp._j('p1') ->> 'code' = 'ramadan_package'
  and (select count(*) = 2 and not bool_or(enabled) from public.meal_plan_branches where plan_code = 'ramadan_package'));
select pg_temp._as('admin');
select pg_temp._fails('B4 a plan name already taken is refused', $$select public.meal_plan_create('باقة رمضان', 'Another', array['iftar'], null, 7)$$, 'plan_name_taken');
select pg_temp._fails('B5 a plan needs at least one meal of the list', $$select public.meal_plan_create('خطة', 'Plan x', array[]::text[], null, 7)$$, 'plan_meals');
select pg_temp._fails('B6 … never an unknown meal', $$select public.meal_plan_create('خطة', 'Plan x', array['brunch'], null, 7)$$, 'plan_meals');
select pg_temp._anon();
select pg_temp._check('B7 OFF at both branches: not in meal_plans_quote',
  not exists (select 1 from jsonb_array_elements(public.meal_plans_quote('shafa-road', date '2027-02-10', date '2027-02-11', 2, 0, null) -> 'plans') x where x ->> 'plan' = 'ramadan_package'));
select pg_temp._as('admin');
select pg_temp._save('p2', public.meal_period_save(null, array['shafa-road'], array['ramadan_package'], date '2027-02-08', date '2027-03-09', 127, 'open', 'رمضان'));
select pg_temp._anon();
select pg_temp._save('q10', public.meal_plans_quote('shafa-road', date '2027-02-10', date '2027-02-11', 2, 1, array[8]));
select pg_temp._check('B8 opened for Ramadan: (70 + 40) × 2 + (35 + 20) for a child of 8 = 275, less 10 % = 247.50; its meal names on the quote',
  (select (x ->> 'meals_total')::numeric = 247.5 and (x ->> 'discount')::numeric = 27.5 and x -> 'meal_names' = '[{"code": "iftar", "name_ar": "الإفطار الرمضاني", "name_en": "Iftar"}, {"code": "suhoor", "name_ar": "السحور", "name_en": "Suhoor"}]'::jsonb
     from jsonb_array_elements(pg_temp._j('q10') -> 'plans') x where x ->> 'plan' = 'ramadan_package' and (x ->> 'ok')::boolean), pg_temp._j('q10')::text);
select pg_temp._save('q11', public.quote_stay('shafa-road', (pg_temp._j('slugs') #>> '{}'), date '2027-02-10', date '2027-02-12', 2, 1, array[8], 0, 'ramadan_package'));
select pg_temp._check('B9 quote_stay: room 600 + 495 = 1095; each meal line carries its names; breakfast without',
  (pg_temp._j('q11') -> 'quote' ->> 'total')::numeric = 1095 and pg_temp._j('q11') -> 'quote' ->> 'breakfast' = 'without'
  and (select string_agg(l ->> 'name_ar', '+' order by l ->> 'meal') from jsonb_array_elements(pg_temp._j('q11') -> 'quote' -> 'meals' -> 'lines') l) = 'الإفطار الرمضاني+السحور'
  and pg_temp._j('q11') -> 'quote' ->> 'meal_plan_name_ar' = 'باقة رمضان', pg_temp._j('q11')::text);
select pg_temp._check('B10 … not after Ramadan', (public.quote_stay('shafa-road', (pg_temp._j('slugs') #>> '{}'), date '2027-03-09', date '2027-03-11', 2, 0, null, 0, 'ramadan_package') -> 'quote' ->> 'plan_ok')::boolean = false);
select pg_temp._root();
select pg_temp._save('b1', public.submit_booking(jsonb_build_object('ref', 'AR-20991231-QP04', 'branch', 'shafa-road', 'room', (pg_temp._j('slugs') #>> '{}'),
  'check_in', '2027-02-10', 'check_out', '2027-02-12', 'adults', '2', 'children', '1', 'children_ages', '["8"]'::jsonb, 'extra_beds', '0', 'meal_plan', 'ramadan_package',
  'name', 'QA periods', 'phone', '+966500000978', 'locale', 'ar')));
select pg_temp._check('B11 a booking with the new plan: the plan, its meals total, breakfast without',
  (select meal_plan = 'ramadan_package' and meals_total = 495 and breakfast::text = 'without' and (pricing -> 'meals' -> 'lines' -> 0 ->> 'name_en') is not null
     from public.reservations where ref = 'AR-20991231-QP04'));
select pg_temp._as('admin');
select pg_temp._fails('B12 a booked plan is never deleted', $$select public.meal_plan_delete('ramadan_package')$$, 'meal_plan_booked');
select pg_temp._fails('B13 … nor its meals changed', $$select public.meal_plan_save('ramadan_package', 'باقة رمضان', 'Ramadan package', 10, 6, '{"airport-road": false, "shafa-road": false}', array['iftar'])$$, 'meal_plan_fixed');
select pg_temp._fails('B14 a meal in a plan is never deleted', $$select public.meal_delete('suhoor')$$, 'meal_in_plan');
select pg_temp._save('b15', public.meal_plan_save('ramadan_package', 'باقة رمضان', 'Ramadan package', 10, 6, '{"airport-road": false, "shafa-road": false}', null, false));
select pg_temp._anon();
select pg_temp._check('B15 a hidden plan is never offered, even inside its open period',
  not exists (select 1 from jsonb_array_elements(public.meal_plans_quote('shafa-road', date '2027-02-10', date '2027-02-11', 2, 0, null) -> 'plans') x where x ->> 'plan' = 'ramadan_package'));
select pg_temp._as('admin');
select pg_temp._save('p3', public.meal_plan_create('خطة مؤقتة', 'Temp plan', array['dinner'], null, 7));
select pg_temp._save('p3s', public.meal_plan_save('temp_plan', 'خطة مؤقتة', 'Temp plan', null, 7, '{"airport-road": false, "shafa-road": false}', array['lunch', 'dinner']));
select pg_temp._root();
select pg_temp._check('B16 an unbooked new plan''s meals can change', (select meals = '{lunch,dinner}' from public.meal_plans where code = 'temp_plan'));
select pg_temp._as('admin');
select pg_temp._save('p3p', public.meal_period_save(null, array['airport-road'], array['temp_plan'], date '2027-08-01', date '2027-08-02', 127, 'open', null));
select pg_temp._save('p3d', public.meal_plan_delete('temp_plan'));
select pg_temp._root();
select pg_temp._check('B17 … and the plan deleted with its switches and periods', not exists (select 1 from public.meal_plans where code = 'temp_plan')
  and not exists (select 1 from public.meal_plan_branches where plan_code = 'temp_plan') and not exists (select 1 from public.meal_plan_periods where plan_code = 'temp_plan'));
select pg_temp._as('admin');
select pg_temp._fails('B18 the six plans are never deleted', $$select public.meal_plan_delete('lunch_only')$$, 'meal_plan_builtin');
select pg_temp._fails('B19 a meal with a price in effect is never deleted', $$select public.meal_delete('breakfast')$$, 'meal_priced');
select pg_temp._root();
select pg_temp._fails('B20 the three meals are never deleted, not even directly', $$delete from public.meals where code = 'dinner'$$, 'meal_builtin');
select pg_temp._fails('B21 a meal in a plan is never deleted directly either', $$delete from public.meal_prices where meal = 'iftar'; delete from public.meals where code = 'iftar'$$, 'meal_in_plan');

-- ══ C — «تراجع» through revert_batch ══
select pg_temp._as('admin');
select pg_temp._save('c1', public.meal_period_save(null, array['airport-road', 'shafa-road'], array['half_board', 'full_board'], date '2027-09-01', date '2027-09-30', 127, 'closed', null));
select pg_temp._root();
select pg_temp._check('C1 one «+ فترة» = one row per branch × plan, one batch', jsonb_array_length(pg_temp._j('c1') -> 'ids') = 4
  and (select count(*) = 4 from public.audit_log a where a.batch_id = (pg_temp._j('c1') ->> 'batch_id')::uuid and a.entity = 'meal_plan_periods'));
select pg_temp._as('admin');
select public.revert_batch((pg_temp._j('c1') ->> 'batch_id')::uuid);
select pg_temp._root();
select pg_temp._check('C2 … undone: the four periods gone', not exists (select 1 from public.meal_plan_periods where start_date = date '2027-09-01'));
select pg_temp._as('admin');
select pg_temp._save('c3', public.meal_period_save(null, array['airport-road'], array['half_board'], date '2027-10-01', date '2027-10-05', 127, 'closed', 'C3'));
select pg_temp._root();
insert into _res select 'c3row', to_jsonb(p) - 'updated_at' - 'created_by' from public.meal_plan_periods p where p.id = (pg_temp._j('c3') -> 'ids' ->> 0)::uuid;
select pg_temp._as('admin');
select pg_temp._save('c3e', public.meal_period_save((pg_temp._j('c3') -> 'ids' ->> 0)::uuid, null, null, date '2027-10-02', date '2027-10-09', 2, 'open', 'C3 edit'));
select public.revert_batch((pg_temp._j('c3e') ->> 'batch_id')::uuid);
select pg_temp._save('c3d', public.meal_period_delete((pg_temp._j('c3') -> 'ids' ->> 0)::uuid));
select public.revert_batch((pg_temp._j('c3d') ->> 'batch_id')::uuid);
select pg_temp._root();
select pg_temp._check('C3 an edit and a delete of an upcoming period undone: back as it was, its place in the order kept',
  (select to_jsonb(p) - 'updated_at' - 'created_by' from public.meal_plan_periods p where p.id = (pg_temp._j('c3') -> 'ids' ->> 0)::uuid) = pg_temp._j('c3row'));
select pg_temp._as('admin');
select pg_temp._save('c4', public.meal_plan_create('خطة للتراجع', 'Undo plan', array['breakfast', 'lunch'], 5, 8));
select public.revert_batch((pg_temp._j('c4') ->> 'batch_id')::uuid);
select pg_temp._root();
select pg_temp._check('C4 «+ خطة» undone: the plan and its switches gone', not exists (select 1 from public.meal_plans where code = 'undo_plan')
  and not exists (select 1 from public.meal_plan_branches where plan_code = 'undo_plan'));
select pg_temp._as('admin');
select pg_temp._save('c5', public.meal_save('suhoor', 'سحور رمضان', 'Ramadan suhoor', 9, true));
select public.revert_batch((pg_temp._j('c5') ->> 'batch_id')::uuid);
select pg_temp._root();
select pg_temp._check('C5 a meal''s names and order undone', (select name_ar = 'السحور' and name_en = 'Suhoor' and sort = 4 from public.meals where code = 'suhoor'));
select pg_temp._as('admin');
select pg_temp._save('c6', public.meal_plan_save('half_board', 'نصف إقامة', 'Half board', null, 2, '{"airport-road": false, "shafa-road": true}'));
select public.revert_batch((pg_temp._j('c6') ->> 'batch_id')::uuid);
select pg_temp._root();
select pg_temp._check('C6 a switch undone', (select enabled from public.meal_plan_branches where plan_code = 'half_board' and branch = 'airport-road'));
select pg_temp._as('admin');
select pg_temp._save('c7', public.meal_save(null, 'وجبة خفيفة', 'Snack', 10));
select pg_temp._save('c7p', public.meal_price_set('airport-road', 'snack', pg_temp._d(30), 15));
select public.revert_batch((pg_temp._j('c7p') ->> 'batch_id')::uuid);
select public.revert_batch((pg_temp._j('c7') ->> 'batch_id')::uuid);
select pg_temp._root();
select pg_temp._check('C7 a new meal''s price, then the meal itself, undone', not exists (select 1 from public.meals where code = 'snack')
  and not exists (select 1 from public.meal_prices where meal = 'snack'));
select pg_temp._as('admin');
select pg_temp._save('c8', public.meal_plan_save('ramadan_package', 'باقة رمضان', 'Ramadan package', 10, 6, '{"airport-road": false, "shafa-road": false}', null, true));
select public.revert_batch((pg_temp._j('c8') ->> 'batch_id')::uuid);
select pg_temp._root();
select pg_temp._check('C8 showing a hidden plan undone (hidden again)', (select not active from public.meal_plans where code = 'ramadan_package'));
select pg_temp._as('admin');
-- 14 Dec 2026: a deleted meal and a deleted plan come back through «تراجع» (the confirm says so — Ahmed, 14 Dec 2026 in chat)
select pg_temp._save('c9m', public.meal_save(null, 'وجبة المساء', 'Evening bite', 11));
select pg_temp._save('c9p', public.meal_price_set('shafa-road', pg_temp._j('c9m') ->> 'code', pg_temp._d(30), 12));
select pg_temp._save('c9d', public.meal_delete(pg_temp._j('c9m') ->> 'code'));
select pg_temp._root();
select pg_temp._check('C9a «حذف الوجبة» removes the meal and its coming price', not exists (select 1 from public.meals where code = pg_temp._j('c9m') ->> 'code')
  and not exists (select 1 from public.meal_prices where meal = pg_temp._j('c9m') ->> 'code'));
select pg_temp._as('admin');
select public.revert_batch((pg_temp._j('c9d') ->> 'batch_id')::uuid);
select pg_temp._root();
select pg_temp._check('C9 a deleted meal undone: back with its names, order and coming price',
  exists (select 1 from public.meals where code = pg_temp._j('c9m') ->> 'code' and name_ar = 'وجبة المساء' and name_en = 'Evening bite' and sort = 11 and active)
  and internal.meal_price('shafa-road', pg_temp._j('c9m') ->> 'code', pg_temp._d(31)) = 12);
select pg_temp._as('admin');
select pg_temp._save('c10', public.meal_plan_create('خطة تجربة الحذف', 'Delete test plan', array['lunch'], null, 9));
select pg_temp._save('c10p', public.meal_period_save(null, array['airport-road'], array[pg_temp._j('c10') ->> 'code'], pg_temp._d(40), pg_temp._d(41), 127, 'closed', 'C10'));
select pg_temp._save('c10d', public.meal_plan_delete(pg_temp._j('c10') ->> 'code'));
select public.revert_batch((pg_temp._j('c10d') ->> 'batch_id')::uuid);
select pg_temp._root();
select pg_temp._check('C10 a deleted plan undone: back with its two switches and its period',
  exists (select 1 from public.meal_plans where code = pg_temp._j('c10') ->> 'code' and name_ar = 'خطة تجربة الحذف' and meals = '{lunch}')
  and (select count(*) = 2 from public.meal_plan_branches where plan_code = pg_temp._j('c10') ->> 'code' and not enabled)
  and exists (select 1 from public.meal_plan_periods where plan_code = pg_temp._j('c10') ->> 'code' and note = 'C10' and start_date = pg_temp._d(40)));
select pg_temp._as('admin');

-- ══ R — permissions ══
select pg_temp._as('viewer');
select pg_temp._check('R1 reception reads «الوجبات والخطط» with the meals and the periods', jsonb_array_length(public.meal_settings() -> 'meals') >= 5
  and jsonb_typeof(public.meal_settings() -> 'periods') = 'array');
select pg_temp._fails('R2 … but adds no period', format($$select public.meal_period_save(null, array['airport-road'], array['half_board'], %L, %L, 127, 'closed', null)$$, pg_temp._d(5), pg_temp._d(6)), '42501');
select pg_temp._fails('R3 … no meal', $$select public.meal_save(null, 'وجبة', 'Meal x', 1)$$, '42501');
select pg_temp._fails('R4 … no plan', $$select public.meal_plan_create('خطة', 'Plan y', array['lunch'], null, 9)$$, '42501');
select pg_temp._check('R5 … and reads the states of its own branch', (select count(*) > 0 from public.meal_plan_states('airport-road', pg_temp._d(1), pg_temp._d(2))));
select pg_temp._fails('R6 … never of the other branch', format($$select * from public.meal_plan_states('shafa-road', %L, %L)$$, pg_temp._d(1), pg_temp._d(2)), '42501');
select pg_temp._as('shafa');
select pg_temp._save('r7', public.meal_period_save(null, array['shafa-road'], array['half_board'], pg_temp._d(20), pg_temp._d(21), 127, 'closed', null));
select pg_temp._check('R7 a one-branch user adds a period at its branch', (pg_temp._j('r7') ->> 'ok')::boolean);
select pg_temp._fails('R8 … never at the other', format($$select public.meal_period_save(null, array['airport-road'], array['half_board'], %L, %L, 127, 'closed', null)$$, pg_temp._d(20), pg_temp._d(21)), '42501');
select pg_temp._fails('R9 … and never deletes the other branch''s period', format($$select public.meal_period_delete(%L)$$, (pg_temp._j('c3') -> 'ids' ->> 0)), '42501');
select pg_temp._fails('R10 … creates no plan (every branch)', $$select public.meal_plan_create('خطة', 'Plan z', array['lunch'], null, 9)$$, '42501');
select pg_temp._anon();
select pg_temp._fails('R11 anon reads no period', $$select count(*) from public.meal_plan_periods$$, '42501');
select pg_temp._fails('R12 anon reads no meal table', $$select count(*) from public.meals$$, '42501');
select pg_temp._fails('R13 anon has no states', format($$select * from public.meal_plan_states('airport-road', %L, %L)$$, pg_temp._d(1), pg_temp._d(2)), '42501');
select pg_temp._root();

select n, test, ok, detail from _r order by n;
rollback;
