-- Guest Hub — meal plans in the chat (Ahmed, 7 Dec 2026 — migration 20261207300000_guest_hub_meal_plans; DECISIONS.md
-- 2026-12-07 «Guest Hub: meal plans in the chat»). The assistant's total must equal the website form's for the same inputs:
--   A  accuracy: quote_stay with the FORM's arguments (src/lib/booking-form.ts: the plan code, room_only by default; the
--      children and their ages only with meals) against the ASSISTANT's (adapter/index.ts quote: the children always, the
--      ages only with meals, 'with' / 'without' in the approved breakfast flow of 6 Dec 2026, else the plan's code) — a 2026
--      stay (breakfast only), a 2027 stay, a stay across the change, a plan switched off at the branch, full board with children
--      of different ages, a plan with a discount, a guest who declines meals; meal_plans_quote offers what the form shows;
--   B  hub_book_draft stores the plan exactly like the form: the plan, its meals total and the total the form quotes; «بدون
--      وجبات» → room_only; the 6 Dec flow (breakfast with, no plan) → bed_and_breakfast; a plan switched off → not_bookable
--      and nothing stored; the answer names the plan.
-- ONE transaction, ROLLED BACK at the end. Runs in CI on a local Supabase database (.github/workflows/server-checks.yml),
-- never on production. The test numbers are fictional (+1 555 01xx). The price change of 1 Jan 2027 is
-- moved 20 days ahead of the day the test runs (rolled back), and every stay is counted from it: «before» it only breakfast has a price.
begin;
set constraints all immediate;

-- 9 Dec 2026 (DECISIONS.md «… only room only and breakfast bookable»): production keeps half board, full board, lunch only
-- and dinner only off; this file tests the engine with every plan on (rolled back).
update public.meal_plan_branches b set enabled = true where b.plan_code in ('half_board', 'full_board', 'lunch_only', 'dinner_only') and not b.enabled;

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
  perform set_config('app.batch', '', true);
end $$;
create function pg_temp._service() returns void language plpgsql as $$
begin
  perform pg_temp._root();
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  perform set_config('role', 'service_role', true);
end $$;
create function pg_temp._today() returns date language sql stable as $$ select (now() at time zone 'Asia/Riyadh')::date $$;
-- the day the prices change, and a day counted from it
create function pg_temp._d(p_days integer) returns date language sql stable as $$ select greatest(date '2027-01-01', pg_temp._today() + 20) + p_days $$;
alter table public.meal_prices disable trigger meal_prices_guard;
update public.meal_prices set effective_from = pg_temp._d(0) where effective_from = date '2027-01-01';
alter table public.meal_prices enable trigger meal_prices_guard;

-- ── fixtures: both switches on, one Airport Road room type at 300 a night, five rooms on every night used ──
update public.settings set value = jsonb_set(jsonb_set(coalesce(value, '{}'::jsonb), '{airport-road}', 'true'), '{shafa-road}', 'true') where key in ('show_prices', 'instant_booking');
insert into _ids select 'rt', id from public.room_types where branch = 'airport-road' and not is_test and active order by sort, slug limit 1;
update public.room_types set bookable = true, on_site = true, base_rate = 300, capacity = greatest(capacity, 2), units = null where id = pg_temp._id('rt');
delete from public.rate_overrides where room_type_id = pg_temp._id('rt');
-- 9 Dec 2026 («الأساسي» never prices a stay — migration 20261209500000): the fixture's nights get a dated rate at its
-- «الأساسي», a day older than any rate the test adds itself (those still win)
insert into public.rate_overrides (room_type_id, date_from, date_to, price, active, created_at)
select rt.id, internal.riyadh_today(), internal.riyadh_today() + 420, coalesce(rt.base_rate, 300), true, now() - interval '1 day' from public.room_types rt where rt.id = pg_temp._id('rt');
insert into public.inventory_days (room_type_id, night, rooms_to_sell, booked, stop_sell)
select pg_temp._id('rt'), d::date, 5, 0, false
  from (select generate_series(pg_temp._d(-12), pg_temp._d(1), interval '1 day') d
        union all select generate_series(pg_temp._d(60), pg_temp._d(62), interval '1 day')) x
on conflict (room_type_id, night) do update set rooms_to_sell = 5, booked = 0, stop_sell = false;
insert into _res select 'slug', to_jsonb(slug) from public.room_types where id = pg_temp._id('rt');

-- the website form's quote (booking-form.ts): the plan code; the children and their ages only with meals
create function pg_temp._form(p_ci date, p_co date, p_children int, p_ages int[], p_plan text) returns jsonb language sql as $$
  select public.quote_stay('airport-road', pg_temp._j('slug') #>> '{}', p_ci, p_co, 2,
    case when p_plan = 'room_only' then 0 else p_children end, case when p_plan = 'room_only' then null else p_ages end, 0, p_plan)
$$;
-- the assistant's quote (adapter/index.ts quote ← engine.ts quoteCards): the children always, their ages only with meals,
-- p_breakfast = booking.ts mealEff ('with' / 'without' in the 6 Dec flow, else the plan's code)
create function pg_temp._hub(p_ci date, p_co date, p_children int, p_ages int[], p_eff text) returns jsonb language sql as $$
  select public.quote_stay('airport-road', pg_temp._j('slug') #>> '{}', p_ci, p_co, 2, p_children,
    case when p_eff = 'without' then null else p_ages end, 0, p_eff)
$$;
create function pg_temp._tot(p_j jsonb) returns numeric language sql immutable as $$ select (p_j -> 'quote' ->> 'total')::numeric $$;
-- the plans meal_plans_quote offers as selectable (the form's cards; meals.ts plansFromQuote keeps the ok ones)
create function pg_temp._offered(p_ci date, p_co date, p_children int, p_ages int[]) returns text language sql as $$
  select string_agg(x ->> 'plan', ',' order by ord)
    from jsonb_array_elements(public.meal_plans_quote('airport-road', p_ci, p_co, 2, p_children, p_ages) -> 'plans') with ordinality t(x, ord)
   where (x ->> 'ok')::boolean
$$;

-- ══ A — the assistant's total = the form's ══
select pg_temp._check('A1 a stay before the change: only breakfast is offered, and the approved flow (with) = the form''s bed_and_breakfast',
  (
    pg_temp._offered(pg_temp._d(-12), pg_temp._d(-10), 0, null) = 'room_only,bed_and_breakfast'
    and pg_temp._tot(pg_temp._hub(pg_temp._d(-12), pg_temp._d(-10), 0, null, 'with')) = pg_temp._tot(pg_temp._form(pg_temp._d(-12), pg_temp._d(-10), 0, null, 'bed_and_breakfast'))
    and pg_temp._tot(pg_temp._form(pg_temp._d(-12), pg_temp._d(-10), 0, null, 'bed_and_breakfast')) = 600 + 2 * 2 * 20),
  pg_temp._offered(pg_temp._d(-12), pg_temp._d(-10), 0, null));
select pg_temp._check('A2 a stay after it: all six plans offered; half board — the assistant 940 = the form 940; the card''s per-night add-on × nights = the meals',
  pg_temp._offered(pg_temp._d(60), pg_temp._d(62), 0, null) = 'room_only,bed_and_breakfast,half_board,full_board,lunch_only,dinner_only'
  and pg_temp._tot(pg_temp._hub(pg_temp._d(60), pg_temp._d(62), 0, null, 'half_board')) = 940
  and pg_temp._tot(pg_temp._form(pg_temp._d(60), pg_temp._d(62), 0, null, 'half_board')) = 940
  and (select (x ->> 'per_night')::numeric * 2 from jsonb_array_elements(public.meal_plans_quote('airport-road', pg_temp._d(60), pg_temp._d(62), 2, 0, null) -> 'plans') x where x ->> 'plan' = 'half_board')
      = (pg_temp._form(pg_temp._d(60), pg_temp._d(62), 0, null, 'half_board') -> 'quote' ->> 'meals_total')::numeric,
  pg_temp._offered(pg_temp._d(60), pg_temp._d(62), 0, null));
select pg_temp._check('A3 a stay across the change: lunch and dinner unpriced before it → only breakfast; the assistant = the form (600 + 2 × 20 + 2 × 25)',
  pg_temp._offered(pg_temp._d(-1), pg_temp._d(1), 0, null) = 'room_only,bed_and_breakfast'
  and pg_temp._tot(pg_temp._hub(pg_temp._d(-1), pg_temp._d(1), 0, null, 'with')) = pg_temp._tot(pg_temp._form(pg_temp._d(-1), pg_temp._d(1), 0, null, 'bed_and_breakfast'))
  and pg_temp._tot(pg_temp._form(pg_temp._d(-1), pg_temp._d(1), 0, null, 'bed_and_breakfast')) = 690);
select pg_temp._check('A4 full board, children 4, 9 and 14: the assistant 1580 = the form 1580 (room 600 + (280 + 0 + 70 + 140) × 2)',
  pg_temp._tot(pg_temp._hub(pg_temp._d(60), pg_temp._d(62), 3, '{4,9,14}', 'full_board')) = 1580
  and pg_temp._tot(pg_temp._form(pg_temp._d(60), pg_temp._d(62), 3, '{4,9,14}', 'full_board')) = 1580);
select pg_temp._check('A5 a guest who declines meals (children, no ages): the assistant''s «without» = the form''s room only = the room 600',
  pg_temp._tot(pg_temp._hub(pg_temp._d(60), pg_temp._d(62), 2, null, 'without')) = 600
  and pg_temp._tot(pg_temp._form(pg_temp._d(60), pg_temp._d(62), 2, null, 'room_only')) = 600);
update public.meal_plans set discount_pct = 10 where code = 'half_board';
select pg_temp._check('A6 a plan with a 10 % discount: the card shows 153 a night; the assistant 906 = the form 906',
  (select (x ->> 'per_night')::numeric = 153 and (x ->> 'discount_pct')::numeric = 10
     from jsonb_array_elements(public.meal_plans_quote('airport-road', pg_temp._d(60), pg_temp._d(62), 2, 0, null) -> 'plans') x where x ->> 'plan' = 'half_board')
  and pg_temp._tot(pg_temp._hub(pg_temp._d(60), pg_temp._d(62), 0, null, 'half_board')) = 906
  and pg_temp._tot(pg_temp._form(pg_temp._d(60), pg_temp._d(62), 0, null, 'half_board')) = 906);
update public.meal_plans set discount_pct = null where code = 'half_board';
update public.meal_plan_branches set enabled = false where plan_code = 'lunch_only' and branch = 'airport-road';
select pg_temp._check('A7 a plan switched off at the branch: never offered (the form does not show it, nor the assistant)',
  pg_temp._offered(pg_temp._d(60), pg_temp._d(62), 0, null) = 'room_only,bed_and_breakfast,half_board,full_board,dinner_only',
  pg_temp._offered(pg_temp._d(60), pg_temp._d(62), 0, null));

-- ══ B — a chat booking stores the plan like the form ══
create function pg_temp._booking_draft(p_k text, p_phone text, p_ci date, p_co date, p_children int, p_ages int[], p_breakfast text, p_plan text, p_total numeric)
returns uuid language plpgsql as $$
declare v_g uuid; v_c uuid; v_d uuid;
begin
  insert into public.guest_profiles (phone, is_test) values (p_phone, false) returning id into v_g;
  insert into public.hub_conversations (unit_id, channel_id, guest_profile_id, state, window_expires_at, is_test)
  select u.id, (select c.id from public.hub_channels c where c.unit_id = u.id order by c.created_at limit 1), v_g, 'awaiting_confirmation', now() + interval '20 hours', false
    from public.hub_units u where u.key = 'airport-road' returning id into v_c;
  insert into public.hub_drafts (conversation_id, kind, status, version, fields, quote, is_test)
  values (v_c, 'stay', 'open', 3,
          jsonb_strip_nulls(jsonb_build_object('branch', 'airport-road', 'room_type', pg_temp._j('slug') #>> '{}', 'check_in', p_ci, 'check_out', p_co,
            'adults', 2, 'children', p_children, 'child_ages', to_jsonb(p_ages), 'breakfast', p_breakfast, 'meal_plan', p_plan, 'guest_name', 'QA Meals')),
          jsonb_build_object('chosen', jsonb_build_object('room', pg_temp._j('slug') #>> '{}', 'total', p_total, 'instant', true, 'extra_beds', 0)), false)
  returning id into v_d;
  insert into _ids values (p_k, v_d);
  return v_d;
end $$;

-- B1 full board with children 4, 9 and 14 at the form's total
select pg_temp._booking_draft('d1', '+15550100901', pg_temp._d(60), pg_temp._d(62), 3, '{4,9,14}', 'with', 'full_board',
  pg_temp._tot(pg_temp._form(pg_temp._d(60), pg_temp._d(62), 3, '{4,9,14}', 'full_board')));
select pg_temp._service();
select pg_temp._save('b1', public.hub_book_draft(pg_temp._id('d1'), 3, 'AR-20991231-HM01'));
select pg_temp._root();
select pg_temp._check('B1 full board with children: confirmed; the plan, its meals 980, the total 1580 = the form''s; the answer names the plan',
  pg_temp._j('b1') ->> 'status' = 'confirmed' and pg_temp._j('b1') ->> 'meal_plan' = 'full_board'
  and (select meal_plan = 'full_board' and meals_total = 980 and total = 1580 and children = 3 and children_ages = '{4,9,14}' and breakfast::text = 'with'
            and booking_source = 'assistant_whatsapp' and (pricing -> 'meals' ->> 'plan') = 'full_board'
         from public.reservations where ref = 'AR-20991231-HM01'),
  pg_temp._j('b1')::text);

-- B2 a guest who declines meals: «بدون وجبات» = breakfast without, no plan
select pg_temp._booking_draft('d2', '+15550100902', pg_temp._d(60), pg_temp._d(62), 2, null, 'without', null, 600);
select pg_temp._service();
select pg_temp._save('b2', public.hub_book_draft(pg_temp._id('d2'), 3, 'AR-20991231-HM02'));
select pg_temp._root();
select pg_temp._check('B2 declining meals: room_only, meals 0, the total = the room 600 (the form''s room only)',
  pg_temp._j('b2') ->> 'status' = 'confirmed' and pg_temp._j('b2') ->> 'meal_plan' = 'room_only'
  and (select meal_plan = 'room_only' and coalesce(meals_total, 0) = 0 and total = 600 and breakfast::text = 'without' from public.reservations where ref = 'AR-20991231-HM02'),
  pg_temp._j('b2')::text);

-- B3 the approved flow of 6 Dec 2026 (breakfast with, no plan) across the change
select pg_temp._booking_draft('d3', '+15550100903', pg_temp._d(-1), pg_temp._d(1), 0, null, 'with', null,
  pg_temp._tot(pg_temp._form(pg_temp._d(-1), pg_temp._d(1), 0, null, 'bed_and_breakfast')));
select pg_temp._service();
select pg_temp._save('b3', public.hub_book_draft(pg_temp._id('d3'), 3, 'AR-20991231-HM03'));
select pg_temp._root();
select pg_temp._check('B3 breakfast with and no plan (the 6 Dec flow) across the change: bed_and_breakfast, meals 90, the total 690 = the form''s',
  pg_temp._j('b3') ->> 'status' = 'confirmed'
  and (select meal_plan = 'bed_and_breakfast' and meals_total = 90 and total = 690 from public.reservations where ref = 'AR-20991231-HM03'),
  pg_temp._j('b3')::text);

-- B4 a plan switched off at the branch (lunch_only, A7) is refused and nothing is stored
select pg_temp._booking_draft('d4', '+15550100904', pg_temp._d(60), pg_temp._d(62), 0, null, 'with', 'lunch_only', 820);
select pg_temp._service();
select pg_temp._save('b4', public.hub_book_draft(pg_temp._id('d4'), 3, 'AR-20991231-HM04'));
select pg_temp._root();
select pg_temp._check('B4 a plan switched off: not_bookable, no reservation, the draft still open',
  pg_temp._j('b4') ->> 'status' = 'not_bookable'
  and not exists (select 1 from public.reservations where ref = 'AR-20991231-HM04')
  and (select status = 'open' and reservation_id is null from public.hub_drafts where id = pg_temp._id('d4')),
  pg_temp._j('b4')::text);

-- B5 a plan name the database does not know is never passed on: breakfast in the 6 Dec flow
select pg_temp._booking_draft('d5', '+15550100905', pg_temp._d(60), pg_temp._d(62), 0, null, 'with', 'Half Board!',
  pg_temp._tot(pg_temp._form(pg_temp._d(60), pg_temp._d(62), 0, null, 'bed_and_breakfast')));
select pg_temp._service();
select pg_temp._save('b5', public.hub_book_draft(pg_temp._id('d5'), 3, 'AR-20991231-HM05'));
select pg_temp._root();
select pg_temp._check('B5 a malformed plan code is dropped: bed_and_breakfast at the form''s total',
  pg_temp._j('b5') ->> 'status' = 'confirmed'
  and (select meal_plan = 'bed_and_breakfast' from public.reservations where ref = 'AR-20991231-HM05'),
  pg_temp._j('b5')::text);

select n, test, ok, detail from _r order by n;
rollback;
