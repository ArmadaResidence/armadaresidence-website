-- Seasonal meals, session 2 (13 Dec 2026 — migration 20261213200000_meal_events; DECISIONS.md 2026-12-13 «Seasonal meals,
-- session 2: event meals and the meals forecast»):
--   S — the seed: the serving days, no event, the assistant's switch OFF;
--   O — offered or not: the branch switch, a stay without the night (and the check-out day), after the cut-off, seats short;
--   P — the price: adults + children with the Settings tiers and with the event's own tiers, quote_stay with the event, the
--       dinner credit with half board (only that night, only when the option is on);
--   B — the booking: instant with the event (stored, seats taken), a cancel gives them back, a request holds none, the staff
--       confirm re-checks the seats, a booking that no longer fits answers price_changed (nothing stored), a malformed id;
--   D — the dashboard: save / switch / delete / serving day, the rules once booked (date, price, seats, delete), revert;
--   R — permissions: reception read-only, a one-branch user at its branch only, anon nowhere; the forecast's scope;
--   F — the forecast: known answers on a fixture across a month end with an event night replacing dinner.
-- The race (two bookings at once for the last seats) needs two connections: scripts/meal-events-race-local.mjs (CI).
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
grant execute on function pg_temp._d(integer) to authenticated, anon, service_role;

insert into _ids values ('admin', gen_random_uuid()), ('viewer', gen_random_uuid()), ('shafa', gen_random_uuid());
insert into auth.users (id, email, aud, role) select id, k || '@sql-events.qa.invalid', 'authenticated', 'authenticated' from _ids;
insert into public.staff (user_id, full_name, role, branch, active) values
  (pg_temp._id('admin'), 'QA admin', 'admin', null, true),
  (pg_temp._id('viewer'), 'QA viewer', 'reception', 'airport-road', true),
  (pg_temp._id('shafa'), 'QA shafa', 'management', 'shafa-road', true);
select pg_temp._as('admin');
select public.set_permissions(pg_temp._id('viewer'), null, 'reception'::public.staff_role, false, null, true);
select public.set_permissions(pg_temp._id('shafa'), null, 'management'::public.staff_role, false, null, true);
select pg_temp._root();
alter table public.settings disable trigger user;
insert into public.settings (key, value) values ('show_prices', '{"airport-road": true, "shafa-road": true}'), ('instant_booking', '{"airport-road": true, "shafa-road": false}'),
  ('instant_limits', '{"same_day_cutoff": "23:59", "max_nights": 30}')
on conflict (key) do update set value = excluded.value;
update public.settings set value = '[{"max_age": 6, "pct": 0}, {"max_age": 12, "pct": 50}]' where key = 'meal_child_tiers';
alter table public.settings enable trigger user;
-- the engine with every plan on (rolled back): production keeps four of them off (9 Dec 2026)
update public.meal_plan_branches b set enabled = true where not b.enabled;

-- the room fixture: two room types at Airport Road (the race uses two), one at Shafa Road; a dated rate and rooms to sell
insert into _ids select 'rt', id from public.room_types where branch = 'airport-road' and not is_test and active order by sort, slug limit 1;
insert into _ids select 'rt2', id from public.room_types where branch = 'airport-road' and not is_test and active order by sort, slug offset 1 limit 1;
insert into _ids select 'rts', id from public.room_types where branch = 'shafa-road' and not is_test and active order by sort, slug limit 1;
update public.room_types set base_rate = 300, bookable = true, on_site = true where id in (pg_temp._id('rt'), pg_temp._id('rt2'), pg_temp._id('rts'));
delete from public.rate_overrides where room_type_id in (pg_temp._id('rt'), pg_temp._id('rt2'), pg_temp._id('rts'));
insert into public.rate_overrides (room_type_id, date_from, date_to, price, active, created_at)
select rt.id, pg_temp._d(0), pg_temp._d(500), 300, true, now() - interval '1 day' from public.room_types rt where rt.id in (pg_temp._id('rt'), pg_temp._id('rt2'), pg_temp._id('rts'));
insert into public.inventory_days (room_type_id, night, rooms_to_sell, booked, stop_sell)
select rt, pg_temp._d(n), 20, 0, false from unnest(array[pg_temp._id('rt'), pg_temp._id('rt2')]) rt, generate_series(30, 50) n
on conflict (room_type_id, night) do update set rooms_to_sell = 20, booked = 0, stop_sell = false;
insert into _res select 'slug', to_jsonb(slug) from public.room_types where id = pg_temp._id('rt');

-- the event: Airport Road, the night of today + 40, SAR 200 a person, 6 seats, sales until today + 30
insert into public.meal_events (name_ar, name_en, description_ar, description_en, event_date)
values ('عشاء ليلة رأس السنة', 'New Year''s Eve gala dinner', 'عشاء احتفالي في القاعة', 'A gala dinner in the hall', pg_temp._d(40));
insert into _ids select 'ev', id from public.meal_events where name_en = 'New Year''s Eve gala dinner';
insert into public.meal_event_branches (event_id, branch, enabled, price_adult, seats, cutoff_at, replaces_dinner)
values (pg_temp._id('ev'), 'airport-road', false, 200, 6, now() + interval '30 days', false);

create function pg_temp._offer(p_ci integer, p_co integer, p_adults integer default 2, p_kids integer default 0, p_ages integer[] default null, p_plan text default null) returns jsonb
language sql stable as $$
  select public.meal_events_quote('airport-road', pg_temp._d(p_ci), pg_temp._d(p_co), p_adults, p_kids, p_ages, null, p_plan) -> 'events'
$$;
create function pg_temp._book(p_ref text, p_extra jsonb, p_quote boolean default true) returns jsonb language plpgsql as $$
declare
  v_room text := coalesce(p_extra ->> 'room', pg_temp._j('slug') #>> '{}');
  q jsonb;
begin
  if p_quote then
    q := public.quote_stay('airport-road', v_room, pg_temp._d(39), pg_temp._d(41), coalesce((p_extra ->> 'adults')::int, 2), 0, null, 0, 'room_only', null, null,
                           nullif(p_extra ->> 'meal_event', '')::uuid);
  end if;
  return public.submit_booking(jsonb_build_object('ref', p_ref, 'branch', 'airport-road', 'room', v_room,
    'check_in', pg_temp._d(39), 'check_out', pg_temp._d(41), 'adults', '2', 'children', '0', 'extra_beds', '0', 'meal_plan', 'room_only',
    'name', 'QA events', 'phone', '+966500000977', 'locale', 'ar', 'quoted_total', q -> 'quote' ->> 'total') || p_extra);
end $$;

-- ══ S — the seed ══
select pg_temp._check('S1 the serving days: breakfast the morning after the night, lunch and dinner the same day',
  (select string_agg(code || ':' || serve_day, ',' order by sort) from public.meals where builtin) = 'breakfast:next_morning,lunch:same_day,dinner:same_day');
select pg_temp._check('S2 the assistant''s event offer is OFF', (select value = 'false'::jsonb from public.settings where key = 'hub_meal_events_offer'));
select pg_temp._check('S3 a new meal serves the same day by default', (select column_default like '%same_day%' from information_schema.columns
  where table_schema = 'public' and table_name = 'meals' and column_name = 'serve_day'));

-- ══ O — offered or not ══
select pg_temp._check('O1 the branch switch OFF (the default): not offered', jsonb_array_length(pg_temp._offer(39, 41)) = 0);
update public.meal_event_branches set enabled = true where event_id = pg_temp._id('ev');
select pg_temp._check('O2 switched on: offered for a stay holding the night, priced for the party (2 × 200)',
  jsonb_array_length(pg_temp._offer(39, 41)) = 1 and (pg_temp._offer(39, 41) -> 0 ->> 'total')::numeric = 400
  and (pg_temp._offer(39, 41) -> 0 ->> 'people')::int = 2 and pg_temp._offer(39, 41) -> 0 ->> 'name_ar' = 'عشاء ليلة رأس السنة');
select pg_temp._check('O3 a stay without the night: not offered (after it; and when the event day is the check-out day)',
  jsonb_array_length(pg_temp._offer(41, 43)) = 0 and jsonb_array_length(pg_temp._offer(38, 40)) = 0 and jsonb_array_length(pg_temp._offer(40, 41)) = 1);
select pg_temp._check('O4 seats short: 6 seats — 4 adults + 3 children not offered, 4 + 2 offered',
  jsonb_array_length(pg_temp._offer(39, 41, 4, 3, array[4, 8, 10])) = 0 and jsonb_array_length(pg_temp._offer(39, 41, 4, 2, array[4, 8])) = 1);
update public.meal_event_branches set cutoff_at = now() - interval '1 minute' where event_id = pg_temp._id('ev');
select pg_temp._check('O5 after the cut-off: not offered', jsonb_array_length(pg_temp._offer(39, 41)) = 0
  and (internal.price_event('airport-road', pg_temp._id('ev'), pg_temp._d(39), pg_temp._d(41), 2, 0, null, null, true) ->> 'reason') = 'cutoff');
update public.meal_event_branches set cutoff_at = now() + interval '30 days' where event_id = pg_temp._id('ev');
select pg_temp._fails('O6 a cut-off after the event''s night is refused',
  format($$update public.meal_event_branches set cutoff_at = (%L::date + 2)::timestamp at time zone 'Asia/Riyadh' where event_id = %L$$, pg_temp._d(40), pg_temp._id('ev')), 'meal_event_cutoff');
alter table public.settings disable trigger user;
update public.settings set value = '{"airport-road": false, "shafa-road": true}' where key = 'show_prices';
select pg_temp._check('O7 the branch shows no prices: nothing offered', jsonb_array_length(pg_temp._offer(39, 41)) = 0);
update public.settings set value = '{"airport-road": true, "shafa-road": true}' where key = 'show_prices';
alter table public.settings enable trigger user;

-- ══ P — the price ══
select pg_temp._check('P1 children with the Settings tiers (6 free, 12 half): 2 × 200 + ages 2, 9, 11 → 0 + 100 + 100 = 600',
  (pg_temp._offer(39, 41, 2, 3, array[2, 9, 11]) -> 0 ->> 'total')::numeric = 600
  and (pg_temp._offer(39, 41, 2, 3, array[2, 9, 11]) -> 0 ->> 'children_total')::numeric = 200);
select pg_temp._check('P2 children without ages: not priced yet (needs_ages, no total)', (pg_temp._offer(39, 41, 2, 2) -> 0 ->> 'needs_ages')::boolean
  and (pg_temp._offer(39, 41, 2, 2) -> 0 ->> 'total') is null);
-- the event's own percentages (13 Dec 2026): the Settings age limits always, only each band's percentage differs
update public.meal_events set child_tiers = '[{"max_age": 12, "pct": 25}]' where id = pg_temp._id('ev');
select pg_temp._check('P3 the event''s own percentage for «7–12» (a quarter), «0–6» from Settings (free): ages 2, 9, 11 → 0 + 50 + 50 → 500',
  (pg_temp._offer(39, 41, 2, 3, array[2, 9, 11]) -> 0 ->> 'total')::numeric = 500
  and (pg_temp._offer(39, 41, 2, 3, array[2, 9, 11]) -> 0 -> 'child_tiers') = '[{"max_age": 6, "pct": 0}, {"max_age": 12, "pct": 25}]'::jsonb);
select pg_temp._check('P3b a child picked by band is priced as the band on the event''s percentages, never a dearer tier: bands 0, 1, 1 → 0 + 50 + 50 → 500',
  (public.meal_events_quote('airport-road', pg_temp._d(39), pg_temp._d(41), 2, 3, null, array[0, 1, 1], null) -> 'events' -> 0 ->> 'total')::numeric = 500);
update public.meal_events set child_tiers = '[{"max_age": 3, "pct": 0}, {"max_age": 10, "pct": 25}]' where id = pg_temp._id('ev');
select pg_temp._check('P3c a percentage for an age limit Settings does not have is ignored (the Settings tiers): ages 2, 9, 11 → 0 + 100 + 100 → 600',
  (pg_temp._offer(39, 41, 2, 3, array[2, 9, 11]) -> 0 ->> 'total')::numeric = 600);
-- Settings change later: the event follows the new limits; its percentage stays only where the limit is unchanged
update public.meal_events set child_tiers = '[{"max_age": 6, "pct": 10}, {"max_age": 12, "pct": 25}]' where id = pg_temp._id('ev');
alter table public.settings disable trigger user;
update public.settings set value = '[{"max_age": 5, "pct": 0}, {"max_age": 12, "pct": 50}]' where key = 'meal_child_tiers';
alter table public.settings enable trigger user;
select pg_temp._check('P3d Settings now 0–5 / 6–12: the event''s «12» keeps a quarter, «0–5» takes Settings (the event''s «6» is gone): ages 2, 6, 11 → 0 + 50 + 50 → 500',
  (pg_temp._offer(39, 41, 2, 3, array[2, 6, 11]) -> 0 ->> 'total')::numeric = 500
  and (pg_temp._offer(39, 41, 2, 3, array[2, 6, 11]) -> 0 -> 'child_tiers') = '[{"max_age": 5, "pct": 0}, {"max_age": 12, "pct": 25}]'::jsonb);
select pg_temp._check('P3e the new bands priced safely: bands 0, 1, 2 → 0 + 50 + the adult 200 → 650',
  (public.meal_events_quote('airport-road', pg_temp._d(39), pg_temp._d(41), 2, 3, null, array[0, 1, 2], null) -> 'events' -> 0 ->> 'total')::numeric = 650);
alter table public.settings disable trigger user;
update public.settings set value = '[{"max_age": 6, "pct": 0}, {"max_age": 12, "pct": 50}]' where key = 'meal_child_tiers';
alter table public.settings enable trigger user;
update public.meal_events set child_tiers = null where id = pg_temp._id('ev');
select pg_temp._save('q0', public.quote_stay('airport-road', pg_temp._j('slug') #>> '{}', pg_temp._d(39), pg_temp._d(41), 2, 0, null, 0, 'room_only', null, null, null));
select pg_temp._save('q1', public.quote_stay('airport-road', pg_temp._j('slug') #>> '{}', pg_temp._d(39), pg_temp._d(41), 2, 0, null, 0, 'room_only', null, null, pg_temp._id('ev')));
select pg_temp._check('P4 quote_stay with the event: the stay''s total + 400, event_total, the snapshot in the quote',
  (pg_temp._j('q1') -> 'quote' ->> 'total')::numeric = (pg_temp._j('q0') -> 'quote' ->> 'total')::numeric + 400
  and (pg_temp._j('q1') -> 'quote' ->> 'event_total')::numeric = 400 and (pg_temp._j('q1') -> 'quote' -> 'event' ->> 'ok')::boolean
  and pg_temp._j('q0') -> 'quote' -> 'event' is null,
  pg_temp._j('q1')::text);
-- the dinner credit: half board (breakfast + dinner), dinner priced on the event night
select pg_temp._save('hb0', public.quote_stay('airport-road', pg_temp._j('slug') #>> '{}', pg_temp._d(39), pg_temp._d(41), 2, 0, null, 0, 'half_board', null, null, pg_temp._id('ev')));
select pg_temp._check('P5 «يحل محل عشاء الخطة» OFF: no credit, the event 400 and the plan''s dinners both charged',
  pg_temp._j('hb0') -> 'quote' -> 'event' -> 'dinner_credit' = 'null'::jsonb and (pg_temp._j('hb0') -> 'quote' ->> 'event_total')::numeric = 400,
  (pg_temp._j('hb0') -> 'quote' -> 'event')::text);
update public.meal_event_branches set replaces_dinner = true where event_id = pg_temp._id('ev');
select pg_temp._save('hb1', public.quote_stay('airport-road', pg_temp._j('slug') #>> '{}', pg_temp._d(39), pg_temp._d(41), 2, 0, null, 0, 'half_board', null, null, pg_temp._id('ev')));
select pg_temp._save('dp', to_jsonb(internal.meal_price('airport-road', 'dinner', pg_temp._d(40))));
select pg_temp._check('P6 ON with half board: that night''s plan dinner for the party credited, the plan itself unchanged',
  (pg_temp._j('hb1') -> 'quote' -> 'event' -> 'dinner_credit' ->> 'total')::numeric
    = round((pg_temp._j('dp') #>> '{}')::numeric * 2 * (100 - coalesce((pg_temp._j('hb1') -> 'quote' -> 'meals' ->> 'discount_pct')::numeric, 0)) / 100, 2)
  and (pg_temp._j('hb1') -> 'quote' ->> 'event_total')::numeric = 400 - (pg_temp._j('hb1') -> 'quote' -> 'event' -> 'dinner_credit' ->> 'total')::numeric
  and (pg_temp._j('hb1') -> 'quote' ->> 'meals_total')::numeric = (pg_temp._j('hb0') -> 'quote' ->> 'meals_total')::numeric
  and (pg_temp._j('hb1') -> 'quote' -> 'event' -> 'dinner_credit' ->> 'night')::date = pg_temp._d(40),
  (pg_temp._j('hb1') -> 'quote' -> 'event')::text);
select pg_temp._save('bb1', public.quote_stay('airport-road', pg_temp._j('slug') #>> '{}', pg_temp._d(39), pg_temp._d(41), 2, 0, null, 0, 'bed_and_breakfast', null, null, pg_temp._id('ev')));
select pg_temp._check('P7 ON with a plan without dinner (breakfast): no credit', pg_temp._j('bb1') -> 'quote' -> 'event' -> 'dinner_credit' = 'null'::jsonb
  and (pg_temp._j('bb1') -> 'quote' ->> 'event_total')::numeric = 400);
update public.meal_event_branches set replaces_dinner = false where event_id = pg_temp._id('ev');
select pg_temp._save('q2', public.quote_stay('airport-road', pg_temp._j('slug') #>> '{}', pg_temp._d(41), pg_temp._d(43), 2, 0, null, 0, 'room_only', null, null, pg_temp._id('ev')));
select pg_temp._check('P8 quote_stay with the event on a stay without its night: the price without it, event ok false',
  not (pg_temp._j('q2') -> 'quote' -> 'event' ->> 'ok')::boolean and pg_temp._j('q2') -> 'quote' -> 'event_total' is null);

-- ══ B — the booking ══
select pg_temp._save('b1', pg_temp._book('AR-20991231-EV01', jsonb_build_object('meal_event', pg_temp._id('ev'))));
select pg_temp._check('B1 an instant booking with the event: confirmed, the event stored (id, people, total, snapshot) and in the total',
  pg_temp._j('b1') ->> 'status' = 'confirmed'
  and (select meal_event_id = pg_temp._id('ev') and meal_event_people = 2 and meal_event_total = 400 and meal_event ->> 'name_en' = 'New Year''s Eve gala dinner'
              and total = (pg_temp._j('q0') -> 'quote' ->> 'total')::numeric + 400 and pricing -> 'event' ->> 'id' = pg_temp._id('ev')::text
         from public.reservations where ref = 'AR-20991231-EV01'), pg_temp._j('b1')::text);
select pg_temp._check('B2 its seats taken: 2 of 6', internal.meal_event_taken(pg_temp._id('ev'), 'airport-road') = 2);
insert into _ids select 'r1', id from public.reservations where ref = 'AR-20991231-EV01';
select pg_temp._as('admin');
select pg_temp._save('c1', public.staff_cancel_reservation(pg_temp._id('r1'), 'guest_request', null));
select pg_temp._root();
select pg_temp._check('B3 a cancellation gives the seats back', internal.meal_event_taken(pg_temp._id('ev'), 'airport-road') = 0);
alter table public.settings disable trigger user;
update public.settings set value = '{"airport-road": false, "shafa-road": false}' where key = 'instant_booking';
alter table public.settings enable trigger user;
select pg_temp._save('b4', pg_temp._book('AR-20991231-EV02', jsonb_build_object('meal_event', pg_temp._id('ev'), 'adults', '4'), false));
select pg_temp._check('B4 a request with the event: stored with it, holds no seat',
  pg_temp._j('b4') ->> 'status' = 'request' and internal.meal_event_taken(pg_temp._id('ev'), 'airport-road') = 0
  and (select meal_event_id = pg_temp._id('ev') and meal_event_people = 4 from public.reservations where ref = 'AR-20991231-EV02'), pg_temp._j('b4')::text);
insert into _ids select 'r2', id from public.reservations where ref = 'AR-20991231-EV02';
-- three confirmed people meanwhile (6 seats): the 4 of the request no longer fit
insert into public.reservations (ref, status, confirmation, source, branch, room_type_id, check_in, check_out, adults, children, extra_beds, breakfast,
                                 guest_name, phone, locale, is_test, total, confirmed_at, meal_event_id, meal_event_people, meal_event_total)
values ('AR-20991231-EV03', 'confirmed', 'staff', 'website', 'airport-road', pg_temp._id('rt2'), pg_temp._d(39), pg_temp._d(41), 3, 0, 0, 'without',
        'QA events', '+966500000976', 'ar', false, 1200, now(), pg_temp._id('ev'), 3, 600);
insert into _ids select 'r3', id from public.reservations where ref = 'AR-20991231-EV03';
select pg_temp._as('admin');
select pg_temp._save('sc1', public.staff_confirm_reservation(pg_temp._id('r2')));
select pg_temp._root();
select pg_temp._check('B5 the staff confirm re-checks the seats: 3 taken + 4 > 6 → meal_event_seats, still a request',
  pg_temp._j('sc1') ->> 'reason' = 'meal_event_seats' and (select status = 'request' from public.reservations where id = pg_temp._id('r2')), pg_temp._j('sc1')::text);
update public.reservations set meal_event_people = 2 where id = pg_temp._id('r3');
select pg_temp._as('admin');
select pg_temp._save('sc2', public.staff_confirm_reservation(pg_temp._id('r2')));
select pg_temp._root();
select pg_temp._check('B6 2 taken + 4 = 6 → confirmed, the event in its total',
  (pg_temp._j('sc2') ->> 'ok')::boolean and (select status = 'confirmed' and meal_event_total = 800 from public.reservations where id = pg_temp._id('r2'))
  and internal.meal_event_taken(pg_temp._id('ev'), 'airport-road') = 6, pg_temp._j('sc2')::text);
alter table public.settings disable trigger user;
update public.settings set value = '{"airport-road": true, "shafa-road": false}' where key = 'instant_booking';
alter table public.settings enable trigger user;
select pg_temp._save('b7', pg_temp._book('AR-20991231-EV04', jsonb_build_object('meal_event', pg_temp._id('ev'), 'room', (select slug from public.room_types where id = pg_temp._id('rt2'))), false));
select pg_temp._check('B7 the seats gone: a booking with the event answers price_changed, nothing stored',
  pg_temp._j('b7') ->> 'status' = 'price_changed' and not (pg_temp._j('b7') -> 'event' ->> 'ok')::boolean
  and not exists (select 1 from public.reservations where ref = 'AR-20991231-EV04'), pg_temp._j('b7')::text);
select pg_temp._fails('B8 a malformed event id is refused', $$select pg_temp._book('AR-20991231-EV05', '{"meal_event": "nope"}'::jsonb, false)$$, 'meal_event');
select pg_temp._save('b9', pg_temp._book('AR-20991231-EV06', '{}'::jsonb));
select pg_temp._check('B9 a booking without an event is stored as before (no event columns; the inventory decides confirmed or request)',
  pg_temp._j('b9') ->> 'status' in ('confirmed', 'request') and not (pg_temp._j('b9') ? 'event' and pg_temp._j('b9') -> 'event' <> 'null'::jsonb)
  and (select meal_event_id is null and meal_event is null and meal_event_total is null and meal_event_people is null from public.reservations where ref = 'AR-20991231-EV06'),
  pg_temp._j('b9')::text);
select pg_temp._as('admin');
select pg_temp._save('rein', public.admin_reinstate_reservation(pg_temp._id('r1'), 'AR-20991231-EV01'));
select pg_temp._root();
select pg_temp._check('B10 a reinstate with the seats gone → meal_event_seats, still cancelled',
  pg_temp._j('rein') ->> 'reason' = 'meal_event_seats' and (select status = 'cancelled' from public.reservations where id = pg_temp._id('r1')), pg_temp._j('rein')::text);

-- ══ D — the dashboard ══
select pg_temp._as('admin');
select pg_temp._save('d1', public.meal_event_save(null, 'عشاء العيد', 'Eid dinner', null, null, pg_temp._d(60), null,
  jsonb_build_array(jsonb_build_object('branch', 'shafa-road', 'price_adult', 150, 'seats', 40, 'cutoff_at', now() + interval '50 days', 'replaces_dinner', true))));
select pg_temp._root();
select pg_temp._check('D1 «+ مناسبة»: one batch, the event and its Shafa Road row (OFF)', (pg_temp._j('d1') ->> 'ok')::boolean
  and (select count(*) = 1 and bool_and(not b.enabled and b.price_adult = 150 and b.seats = 40 and b.replaces_dinner) from public.meal_event_branches b where b.event_id = (pg_temp._j('d1') ->> 'id')::uuid)
  and (select count(*) = 2 from public.audit_log a where a.batch_id = (pg_temp._j('d1') ->> 'batch_id')::uuid), pg_temp._j('d1')::text);
select pg_temp._as('admin');
insert into _ids values ('ev2', (pg_temp._j('d1') ->> 'id')::uuid);
select pg_temp._save('d2', public.meal_event_switch(pg_temp._id('ev2'), 'shafa-road', true));
select pg_temp._root();
select pg_temp._check('D2 the switch: ON, one batch', (select enabled from public.meal_event_branches where event_id = pg_temp._id('ev2'))
  and exists (select 1 from public.audit_log a where a.batch_id = (pg_temp._j('d2') ->> 'batch_id')::uuid));
select pg_temp._as('admin');
select pg_temp._save('d3', public.revert_batch((pg_temp._j('d2') ->> 'batch_id')::uuid));
select pg_temp._root();
select pg_temp._check('D3 «تراجع» of the switch: OFF again', (select not enabled from public.meal_event_branches where event_id = pg_temp._id('ev2')));
select pg_temp._as('admin');
select pg_temp._save('d4', public.meal_event_save(pg_temp._id('ev2'), 'عشاء العيد', 'Eid dinner', 'عشاء خاص', null, pg_temp._d(61), null,
  jsonb_build_array(jsonb_build_object('branch', 'shafa-road', 'price_adult', 175, 'seats', 30, 'cutoff_at', now() + interval '50 days', 'replaces_dinner', false))));
select pg_temp._root();
select pg_temp._check('D4 an edit before any booking: the date and the price change', (select event_date = pg_temp._d(61) and description_ar = 'عشاء خاص' from public.meal_events where id = pg_temp._id('ev2'))
  and (select price_adult = 175 and seats = 30 from public.meal_event_branches where event_id = pg_temp._id('ev2')));
select pg_temp._as('admin');
select pg_temp._save('d5', public.revert_batch((pg_temp._j('d4') ->> 'batch_id')::uuid));
select pg_temp._root();
select pg_temp._check('D5 «استرجاع هذا التغيير» of the edit: the earlier date and price back', (select event_date = pg_temp._d(60) and description_ar is null from public.meal_events where id = pg_temp._id('ev2'))
  and (select price_adult = 150 and seats = 40 and replaces_dinner from public.meal_event_branches where event_id = pg_temp._id('ev2')), pg_temp._j('d5')::text);
select pg_temp._as('admin');
select pg_temp._fails('D6 once booked: the date never changes', format($$select public.meal_event_save(%L, 'عشاء ليلة رأس السنة', 'New Year''s Eve gala dinner', 'عشاء احتفالي في القاعة', 'A gala dinner in the hall', %L, null, %L::jsonb)$$,
  pg_temp._id('ev'), pg_temp._d(42), jsonb_build_array(jsonb_build_object('branch', 'airport-road', 'price_adult', 200, 'seats', 6, 'cutoff_at', now() + interval '30 days'))), 'meal_event_booked');
select pg_temp._fails('D7 once booked: the price never changes', format($$select public.meal_event_save(%L, 'عشاء ليلة رأس السنة', 'New Year''s Eve gala dinner', 'عشاء احتفالي في القاعة', 'A gala dinner in the hall', %L, null, %L::jsonb)$$,
  pg_temp._id('ev'), pg_temp._d(40), jsonb_build_array(jsonb_build_object('branch', 'airport-road', 'price_adult', 250, 'seats', 6, 'cutoff_at', now() + interval '30 days'))), 'meal_event_booked');
select pg_temp._fails('D8 the seats never below those taken (6 taken)', format($$select public.meal_event_save(%L, 'عشاء ليلة رأس السنة', 'New Year''s Eve gala dinner', 'عشاء احتفالي في القاعة', 'A gala dinner in the hall', %L, null, %L::jsonb)$$,
  pg_temp._id('ev'), pg_temp._d(40), jsonb_build_array(jsonb_build_object('branch', 'airport-road', 'price_adult', 200, 'seats', 5, 'cutoff_at', now() + interval '30 days'))), 'meal_event_seats');
select pg_temp._save('d9', public.meal_event_save(pg_temp._id('ev'), 'عشاء ليلة رأس السنة', 'New Year''s Eve gala dinner', 'عشاء احتفالي في القاعة', 'A gala dinner in the hall', pg_temp._d(40), null,
  jsonb_build_array(jsonb_build_object('branch', 'airport-road', 'price_adult', 200, 'seats', 10, 'cutoff_at', now() + interval '20 days', 'enabled', true))));
select pg_temp._root();
select pg_temp._check('D9 once booked, the seats and the cut-off may still change', (select seats = 10 from public.meal_event_branches where event_id = pg_temp._id('ev')));
select pg_temp._as('admin');
select pg_temp._fails('D10 an event with bookings is never deleted (switched off only)', format($$select public.meal_event_delete(%L)$$, pg_temp._id('ev')), 'meal_event_booked');
select pg_temp._save('d11', public.meal_event_delete(pg_temp._id('ev2')));
select pg_temp._root();
select pg_temp._check('D11 an event never booked is deleted with its rows', not exists (select 1 from public.meal_events where id = pg_temp._id('ev2'))
  and not exists (select 1 from public.meal_event_branches where event_id = pg_temp._id('ev2')));
select pg_temp._as('admin');
select pg_temp._save('d12', public.revert_batch((pg_temp._j('d11') ->> 'batch_id')::uuid));
select pg_temp._root();
select pg_temp._check('D12 «استرجاع» of the delete: the event and its row back', exists (select 1 from public.meal_events where id = pg_temp._id('ev2'))
  and exists (select 1 from public.meal_event_branches where event_id = pg_temp._id('ev2') and branch = 'shafa-road'), pg_temp._j('d12')::text);
select pg_temp._as('admin');
select pg_temp._save('d13', public.revert_batch((pg_temp._j('d1') ->> 'batch_id')::uuid));
select pg_temp._root();
select pg_temp._check('D13 «تراجع» of the creation: removed again', not exists (select 1 from public.meal_events where id = pg_temp._id('ev2')), pg_temp._j('d13')::text);
select pg_temp._as('admin');
select pg_temp._save('d14', public.meal_serve_day_set('lunch', 'next_morning'));
select pg_temp._root();
select pg_temp._check('D14 «يُقدَّم في» of lunch: the morning after', (select serve_day = 'next_morning' from public.meals where code = 'lunch'));
select pg_temp._as('admin');
select pg_temp._save('d15', public.revert_batch((pg_temp._j('d14') ->> 'batch_id')::uuid));
select pg_temp._root();
select pg_temp._check('D15 «تراجع»: the same day again', (select serve_day = 'same_day' from public.meals where code = 'lunch'), pg_temp._j('d15')::text);
select pg_temp._as('admin');
select pg_temp._fails('D16 a serving day out of the list is refused', $$select public.meal_serve_day_set('lunch', 'evening')$$, 'serve_day');
select pg_temp._check('D17 meal_settings: the events with their rows, the seats taken, held; the meals'' serving days',
  (select (e ->> 'held')::boolean and (e -> 'branches' -> 0 ->> 'taken')::int = 6 from jsonb_array_elements(public.meal_settings() -> 'events') e where e ->> 'id' = pg_temp._id('ev')::text)
  and (select m ->> 'serve_day' = 'next_morning' from jsonb_array_elements(public.meal_settings() -> 'meals') m where m ->> 'code' = 'breakfast'));
select pg_temp._fails('D18 a past date for a new event is refused', format($$select public.meal_event_save(null, 'عشاء', 'Dinner', null, null, %L, null, %L::jsonb)$$, pg_temp._d(-1),
  jsonb_build_array(jsonb_build_object('branch', 'shafa-road', 'price_adult', 100, 'seats', 10, 'cutoff_at', now() - interval '3 days'))), 'meal_event_past');
select pg_temp._fails('D19 tiers out of order are refused', format($$select public.meal_event_save(null, 'عشاء', 'Dinner', null, null, %L, '[{"max_age": 12, "pct": 50}, {"max_age": 6, "pct": 0}]', %L::jsonb)$$, pg_temp._d(60),
  jsonb_build_array(jsonb_build_object('branch', 'shafa-road', 'price_adult', 100, 'seats', 10, 'cutoff_at', now() + interval '3 days'))), 'meal_event_tiers');
select pg_temp._fails('D20 a percentage for an age limit Settings does not have is refused', format($$select public.meal_event_save(null, 'عشاء', 'Dinner', null, null, %L, '[{"max_age": 10, "pct": 25}]', %L::jsonb)$$, pg_temp._d(60),
  jsonb_build_array(jsonb_build_object('branch', 'shafa-road', 'price_adult', 100, 'seats', 10, 'cutoff_at', now() + interval '3 days'))), 'meal_event_tiers');
select pg_temp._fails('D21 a percentage over 100 is refused', format($$select public.meal_event_save(null, 'عشاء', 'Dinner', null, null, %L, '[{"max_age": 12, "pct": 120}]', %L::jsonb)$$, pg_temp._d(60),
  jsonb_build_array(jsonb_build_object('branch', 'shafa-road', 'price_adult', 100, 'seats', 10, 'cutoff_at', now() + interval '3 days'))), 'meal_event_tiers');
select pg_temp._save('d22', public.meal_event_save(null, 'عشاء الخميس', 'Thursday dinner', null, null, pg_temp._d(61), '[{"max_age": 12, "pct": 25}]',
  jsonb_build_array(jsonb_build_object('branch', 'shafa-road', 'price_adult', 100, 'seats', 10, 'cutoff_at', now() + interval '3 days'))));
select pg_temp._save('d23', public.meal_event_save(null, 'عشاء الجمعة', 'Friday dinner', null, null, pg_temp._d(62), '[]',
  jsonb_build_array(jsonb_build_object('branch', 'shafa-road', 'price_adult', 100, 'seats', 10, 'cutoff_at', now() + interval '3 days'))));
select pg_temp._root();
select pg_temp._check('D22 a Settings band''s percentage is stored; an empty list is stored as none',
  (select child_tiers = '[{"max_age": 12, "pct": 25}]'::jsonb from public.meal_events where id = (pg_temp._j('d22') ->> 'id')::uuid)
  and (select child_tiers is null from public.meal_events where id = (pg_temp._j('d23') ->> 'id')::uuid), pg_temp._j('d22')::text);
select pg_temp._root();

-- ══ R — permissions ══
select pg_temp._as('viewer');
select pg_temp._check('R1 reception reads «وجبات المناسبات» (its branch rows only)', (select bool_and(b ->> 'branch' = 'airport-road')
  from jsonb_array_elements(public.meal_settings() -> 'events') e, jsonb_array_elements(e -> 'branches') b));
select pg_temp._fails('R2 reception cannot switch an event', format($$select public.meal_event_switch(%L, 'airport-road', false)$$, pg_temp._id('ev')), '42501');
select pg_temp._as('shafa');
select pg_temp._fails('R3 a one-branch user: another branch''s row refused', format($$select public.meal_event_switch(%L, 'airport-road', false)$$, pg_temp._id('ev')), '42501');
select pg_temp._fails('R4 a one-branch user: a new event (every branch) refused', format($$select public.meal_event_save(null, 'عشاء', 'Dinner', null, null, %L, null, %L::jsonb)$$, pg_temp._d(60),
  jsonb_build_array(jsonb_build_object('branch', 'shafa-road', 'price_adult', 100, 'seats', 10, 'cutoff_at', now() + interval '3 days'))), '42501');
select pg_temp._save('r5', public.meal_event_save(pg_temp._id('ev'), 'عشاء ليلة رأس السنة', 'New Year''s Eve gala dinner', 'عشاء احتفالي في القاعة', 'A gala dinner in the hall', pg_temp._d(40), null,
  jsonb_build_array(jsonb_build_object('branch', 'shafa-road', 'price_adult', 220, 'seats', 30, 'cutoff_at', now() + interval '20 days'))));
select pg_temp._root();
select pg_temp._check('R5 … its own branch''s row of an existing event: added, Airport Road untouched',
  exists (select 1 from public.meal_event_branches where event_id = pg_temp._id('ev') and branch = 'shafa-road' and price_adult = 220)
  and exists (select 1 from public.meal_event_branches where event_id = pg_temp._id('ev') and branch = 'airport-road' and seats = 10));
select pg_temp._as('shafa');
select pg_temp._fails('R6 … and never the event''s own fields', format($$select public.meal_event_save(%L, 'عشاء آخر', 'New Year''s Eve gala dinner', 'عشاء احتفالي في القاعة', 'A gala dinner in the hall', %L, null, '[]'::jsonb)$$,
  pg_temp._id('ev'), pg_temp._d(40)), '42501');
select pg_temp._fails('R7 the forecast of another branch is refused', format($$select public.report_meals_forecast('airport-road', %L, %L)$$, pg_temp._d(0), pg_temp._d(7)), '42501');
select pg_temp._anon();
select pg_temp._fails('R8 anon: no dashboard RPC', format($$select public.meal_event_switch(%L, 'airport-road', false)$$, pg_temp._id('ev')), '42501');
select pg_temp._fails('R9 anon: no forecast', format($$select public.report_meals_forecast('airport-road', %L, %L)$$, pg_temp._d(0), pg_temp._d(7)), '42501');
select pg_temp._fails('R10 anon: no direct read of the events', $$select count(*) from public.meal_events$$, '42501');
select pg_temp._check('R11 anon: the offer is public (meal_events_quote)', jsonb_array_length(pg_temp._offer(39, 41)) >= 0);
select pg_temp._root();

-- ══ F — the forecast (Shafa Road, a fixture across a month end, fixed 2027 dates) ══
insert into public.meal_events (name_ar, name_en, event_date) values ('عشاء نهاية الشهر', 'Month-end dinner', date '2027-01-31');
insert into _ids select 'evf', id from public.meal_events where name_en = 'Month-end dinner';
insert into public.meal_event_branches (event_id, branch, enabled, price_adult, seats, cutoff_at, replaces_dinner)
values (pg_temp._id('evf'), 'shafa-road', false, 100, 50, timestamptz '2027-01-31 18:00+03', true);
create function pg_temp._fx(p_ref text, p_ci date, p_co date, p_adults integer, p_children integer, p_ages integer[], p_plan text,
                            p_status text default 'confirmed', p_test boolean default false, p_event uuid default null) returns void
language sql as $$
  insert into public.reservations (ref, status, confirmation, source, branch, room_type_id, check_in, check_out, adults, children, children_ages, extra_beds, breakfast,
                                   guest_name, phone, locale, is_test, total, confirmed_at, cancelled_at, meal_plan, meal_event_id, meal_event_people, meal_event_total)
  values (p_ref, p_status::public.reservation_status, case when p_status = 'confirmed' then 'staff' end, 'website', 'shafa-road', pg_temp._id('rts'), p_ci, p_co,
          p_adults, p_children, p_ages, 0, (case when p_plan in ('bed_and_breakfast', 'half_board', 'full_board') then 'with' else 'without' end)::public.breakfast_choice,
          'QA forecast', '+966500000975', 'ar', p_test, 1000, case when p_status = 'confirmed' then now() end, case when p_status = 'cancelled' then now() end, p_plan,
          p_event, case when p_event is not null then p_adults + p_children end, case when p_event is not null then 100 end)
$$;
-- A: 2 adults + 2 children (5 and 10), bed & breakfast, nights 30 Jan, 31 Jan, 1 Feb
select pg_temp._fx('AR-20991231-FX01', date '2027-01-30', date '2027-02-02', 2, 2, array[5, 10], 'bed_and_breakfast');
-- B: 1 adult, half board, the night of 31 Jan, the event (it replaces that night's dinner)
select pg_temp._fx('AR-20991231-FX02', date '2027-01-31', date '2027-02-01', 1, 0, null, 'half_board', 'confirmed', false, pg_temp._id('evf'));
-- C: 3 adults, half board, the night of 1 Feb — dinner on 1 Feb, breakfast on 2 Feb
select pg_temp._fx('AR-20991231-FX03', date '2027-02-01', date '2027-02-02', 3, 1, null, 'half_board');
-- left out: a test booking, a cancelled one, a request
select pg_temp._fx('AR-20991231-FX04', date '2027-01-30', date '2027-02-02', 9, 0, null, 'full_board', 'confirmed', true);
select pg_temp._fx('AR-20991231-FX05', date '2027-01-30', date '2027-02-02', 9, 0, null, 'full_board', 'cancelled');
select pg_temp._fx('AR-20991231-FX06', date '2027-01-30', date '2027-02-02', 9, 0, null, 'full_board', 'request');
select pg_temp._as('shafa');
select pg_temp._save('f', public.report_meals_forecast('shafa-road', date '2027-01-30', date '2027-02-02'));
select pg_temp._root();
create function pg_temp._cell(p_day text, p_meal text, p_what text) returns text language sql stable as $$
  select coalesce((select d -> 'meals' -> p_meal ->> p_what from jsonb_array_elements(pg_temp._j('f') -> 'days') d where d ->> 'day' = p_day), '-')
$$;
create function pg_temp._kids(p_day text, p_meal text) returns text language sql stable as $$
  select coalesce((select (d -> 'meals' -> p_meal -> 'children')::text from jsonb_array_elements(pg_temp._j('f') -> 'days') d where d ->> 'day' = p_day), '"-"')
$$;
select pg_temp._check('F1 four days, the bands of the Settings tiers (0–6, 7–12, 13–17)',
  jsonb_array_length(pg_temp._j('f') -> 'days') = 4
  and (pg_temp._j('f') -> 'bands')::text = '[{"to": 6, "key": 0, "from": 0}, {"to": 12, "key": 1, "from": 7}, {"to": null, "key": 2, "from": 13}]', (pg_temp._j('f') -> 'bands')::text);
select pg_temp._check('F2 breakfast: none on 30 Jan (the arrival day), 31 Jan 2 adults, 1 Feb 2 + 1, 2 Feb (the check-out morning) 2 + 3',
  pg_temp._cell('2027-01-30', 'breakfast', 'adults') = '-' and pg_temp._cell('2027-01-31', 'breakfast', 'adults') = '2'
  and pg_temp._cell('2027-02-01', 'breakfast', 'adults') = '3' and pg_temp._cell('2027-02-02', 'breakfast', 'adults') = '5', (pg_temp._j('f') -> 'days')::text);
select pg_temp._check('F3 the children by band on the breakfasts (5 → 0–6, 10 → 7–12; a child without a recorded age → -1)',
  pg_temp._kids('2027-01-31', 'breakfast')::jsonb = '{"0": 1, "1": 1}'::jsonb and pg_temp._kids('2027-02-02', 'breakfast')::jsonb = '{"-1": 1, "0": 1, "1": 1}'::jsonb,
  pg_temp._kids('2027-02-02', 'breakfast'));
select pg_temp._check('F4 dinner the same day: none on 31 Jan (the event replaces it), 3 on 1 Feb',
  pg_temp._cell('2027-01-31', 'dinner', 'adults') = '-' and pg_temp._cell('2027-02-01', 'dinner', 'adults') = '3');
select pg_temp._check('F5 the event on its date: 1 adult; on no other day',
  (select d -> 'events' -> pg_temp._id('evf')::text ->> 'adults' from jsonb_array_elements(pg_temp._j('f') -> 'days') d where d ->> 'day' = '2027-01-31') = '1'
  and (select count(*) = 1 from jsonb_array_elements(pg_temp._j('f') -> 'days') d where d -> 'events' <> '{}'::jsonb)
  and (pg_temp._j('f') -> 'events' -> 0 ->> 'name_ar') = 'عشاء نهاية الشهر');
select pg_temp._check('F6 counts only: no amount anywhere in the report', pg_temp._j('f')::text !~ '"(revenue|total|price|value)"');
update public.meals set serve_day = 'same_day' where code = 'breakfast';
select pg_temp._as('shafa');
select pg_temp._save('f', public.report_meals_forecast('shafa-road', date '2027-01-30', date '2027-02-02'));
select pg_temp._root();
select pg_temp._check('F7 the serving day changes the report only: breakfast served the same day → 30 Jan 2, 1 Feb 2 + 3, nothing on 2 Feb',
  pg_temp._cell('2027-01-30', 'breakfast', 'adults') = '2' and pg_temp._cell('2027-02-01', 'breakfast', 'adults') = '5' and pg_temp._cell('2027-02-02', 'breakfast', 'adults') = '-');
update public.meals set serve_day = 'next_morning' where code = 'breakfast';
select pg_temp._as('shafa');
select pg_temp._fails('F8 a range over 92 days is refused', $$select public.report_meals_forecast('shafa-road', date '2027-01-01', date '2027-06-01')$$, '22023');
select pg_temp._root();

select n, test, ok, coalesce(detail, '') from _r order by n;
rollback;
