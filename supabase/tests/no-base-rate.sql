-- «الأساسي» never prices a stay (Ahmed, 9 Dec 2026 — migration 20261209500000_no_base_rate_pricing; DECISIONS.md
-- 2026-12-09 «No price without a dated rate»):
--   R — the night: internal.rate_on gives no price for a night with only «الأساسي»; internal.price_stay is incomplete;
--   Q — the website's quote (anon): no price, reason no_rate; the same stay with a dated rate on every night is priced;
--   B — booking: submit_booking (the website) and submit_booking_sourced (the assistant's hub_book_draft goes through it)
--       raise rates_closed and store nothing; «أي غرفة متاحة» after the branch's last dated night too; before it a
--       request is stored as before;
--   S — staff: the price a staff confirm / children's ages recompute (internal.price_stay_offer) is incomplete → no_rate;
--   A — the assistant's nearest dates (internal.night_rate_ok) never count a night with only «الأساسي»;
--   U — public.rates_until(): per branch, the last night with a dated rate (anon may read it; the internal rule not);
--   L — the guest-facing label: no rate carries «أسعار الموقع 2027» / "Website rates 2027"; a 2027 night reads
--       «سعر الليلة» / "Nightly rate".
-- ONE transaction, ROLLED BACK at the end. CI: .github/workflows/server-checks.yml (local database).
begin;
set constraints all immediate;

create temp table _r (n serial primary key, test text, ok boolean, detail text);
create temp table _ids (k text primary key, id uuid);
create temp table _v (k text primary key, v jsonb);
grant all on _r, _ids, _v to authenticated, anon, service_role;
grant usage on sequence _r_n_seq to authenticated, anon, service_role;
create function pg_temp._check(p_test text, p_ok boolean, p_detail text default null) returns void
language sql as $$ insert into _r (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
create function pg_temp._id(p_k text) returns uuid language sql stable as $$ select id from _ids where k = p_k $$;
create function pg_temp._d(p_days integer) returns date language sql stable as $$ select (now() at time zone 'Asia/Riyadh')::date + p_days $$;
create function pg_temp._slug() returns text language sql stable as $$ select slug from public.room_types where id = pg_temp._id('rt') $$;
grant execute on function pg_temp._id(text), pg_temp._d(integer), pg_temp._slug() to authenticated, anon, service_role;

-- the website's quote, read as anon (as the booking form does)
create function pg_temp._quote(p_in integer, p_out integer) returns jsonb language plpgsql as $$
declare v jsonb; v_slug text := pg_temp._slug(); v_in date := pg_temp._d(p_in); v_out date := pg_temp._d(p_out);
begin
  -- the slug and dates read as postgres first: anon reads no table
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  perform set_config('role', 'anon', true);
  v := public.quote_stay('airport-road', v_slug, v_in, v_out, 2, 0, null, 0, 'room_only', null, null);
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
  return v;
end $$;
-- a booking as booking-request sends it; the error message when refused (null = stored)
create function pg_temp._book(p_ref text, p_room text, p_in integer, p_out integer, p_fn text default 'submit_booking') returns text language plpgsql as $$
declare v jsonb; p jsonb;
begin
  p := jsonb_build_object('ref', p_ref, 'test_token', null, 'branch', 'airport-road', 'room', p_room, 'check_in', pg_temp._d(p_in), 'check_out', pg_temp._d(p_out),
                          'adults', 2, 'children', 0, 'extra_beds', 0, 'meal_plan', 'room_only', 'needs_coordination', false, 'capacity', 2,
                          'name', 'QA Rates', 'phone', '+966500000981', 'locale', 'ar', 'user_agent', 'sql', 'quoted_total', null);
  if p_fn = 'submit_booking_sourced' then v := public.submit_booking_sourced(p || jsonb_build_object('booking_source', 'assistant_whatsapp'));
  else v := public.submit_booking(p); end if;
  insert into _v values (p_ref, v) on conflict (k) do update set v = excluded.v;
  return null;
exception when others then
  return sqlerrm;
end $$;

-- ── fixtures: one Airport Road type on the site, «الأساسي» 300, days 0–120 open with rooms, dated rates on days 0–59 only ──
update public.settings set value = jsonb_set(jsonb_set(coalesce(value, '{}'::jsonb), '{airport-road}', 'true'), '{shafa-road}', 'true') where key = 'show_prices';
insert into _ids select 'rt', id from public.room_types where branch = 'airport-road' and not is_test and active order by sort, slug limit 1;
-- only this type is offered at Airport Road for the test (rates_until reads the types on the site)
update public.room_types set bookable = false where branch = 'airport-road' and id <> pg_temp._id('rt');
update public.room_types set bookable = true, on_site = true, base_rate = 300, capacity = greatest(capacity, 2), units = null where id = pg_temp._id('rt');
update public.site_visibility set live_visible = true where key in ('branch:airport-road', 'room:airport-road/' || pg_temp._slug());
delete from public.rate_overrides where room_type_id = pg_temp._id('rt');
delete from public.inventory_days where room_type_id = pg_temp._id('rt') and night between pg_temp._d(0) and pg_temp._d(130);
insert into public.inventory_days (room_type_id, night, rooms_to_sell, booked, stop_sell)
select pg_temp._id('rt'), pg_temp._d(n), 3, 0, false from generate_series(0, 130) n;
insert into public.rate_overrides (room_type_id, date_from, date_to, price, active, label, label_en)
values (pg_temp._id('rt'), pg_temp._d(0), pg_temp._d(59), 250, true, 'سعر الليلة', 'Nightly rate');

-- ── R ──
select pg_temp._check('R1 a night with only «الأساسي» has no price', (select r.price is null from internal.rate_on(pg_temp._id('rt'), pg_temp._d(70)) r));
select pg_temp._check('R2 a night with a dated rate keeps it', (select r.price = 250 from internal.rate_on(pg_temp._id('rt'), pg_temp._d(20)) r));
select pg_temp._check('R3 a stay crossing the last dated night is incomplete, no total',
  (select not (x ->> 'complete')::boolean and x ->> 'room_total' is null and x ->> 'total' is null
     from internal.price_stay(pg_temp._id('rt'), pg_temp._d(58), pg_temp._d(61), 2, 0, null, 0, 'room_only') x));

-- ── Q ──
insert into _v values ('q_out', pg_temp._quote(70, 72)), ('q_cross', pg_temp._quote(58, 61)), ('q_in', pg_temp._quote(20, 22));
select pg_temp._check('Q1 the website quotes no price after the last dated night (reason no_rate)',
  (select (v ->> 'prices')::boolean = false and v ->> 'reason' = 'no_rate' and v -> 'quote' is null from _v where k = 'q_out'), (select v::text from _v where k = 'q_out'));
select pg_temp._check('Q2 one night without a dated rate is enough (58 → 61: no price)',
  (select (v ->> 'prices')::boolean = false and v ->> 'reason' = 'no_rate' from _v where k = 'q_cross'), (select v::text from _v where k = 'q_cross'));
select pg_temp._check('Q3 a stay with a dated rate on every night is priced (2 × 250)',
  (select (v ->> 'prices')::boolean and (v #>> '{quote,room_total}')::numeric = 500 from _v where k = 'q_in'), (select v::text from _v where k = 'q_in'));

-- ── B ──
select pg_temp._check('B1 the website: a stay with one night without a dated rate is refused (rates_closed)',
  pg_temp._book('AR-20991231-NBR1', pg_temp._slug(), 58, 61) = 'rates_closed', pg_temp._book('AR-20991231-NBR1', pg_temp._slug(), 58, 61));
select pg_temp._check('B2 the assistant''s booking path (submit_booking_sourced) is refused the same way',
  pg_temp._book('AR-20991231-NBR2', pg_temp._slug(), 70, 72, 'submit_booking_sourced') = 'rates_closed');
select pg_temp._check('B3 «أي غرفة متاحة» after the branch''s last dated night is refused', pg_temp._book('AR-20991231-NBR3', null, 59, 61) = 'rates_closed');
select pg_temp._check('B4 nothing was stored — no booking, no request', not exists (select 1 from public.reservations where ref in ('AR-20991231-NBR1', 'AR-20991231-NBR2', 'AR-20991231-NBR3')));
-- (each booking in its own statement: a row inserted inside a statement is not seen by that statement's own subqueries)
insert into _v values ('b5', to_jsonb(coalesce(pg_temp._book('AR-20991231-NBR4', null, 58, 60), 'stored')));
insert into _v values ('b6', to_jsonb(coalesce(pg_temp._book('AR-20991231-NBR5', pg_temp._slug(), 30, 32), 'stored')));
select pg_temp._check('B5 «أي غرفة متاحة» ending on the day after the last dated night is a request as before',
  exists (select 1 from public.reservations where ref = 'AR-20991231-NBR4' and status = 'request'), (select v::text from _v where k = 'b5'));
select pg_temp._check('B6 a stay with dated rates is still stored with its price (2 × 250; instant or a request by the branch switches)',
  exists (select 1 from public.reservations where ref = 'AR-20991231-NBR5' and room_total = 500), (select v::text from _v where k = 'b6'));

-- ── S ──
select pg_temp._check('S1 a staff confirm / children''s ages re-price (price_stay_offer) is incomplete → no total',
  (select not (x ->> 'complete')::boolean and x ->> 'total' is null
     from internal.price_stay_offer(pg_temp._id('rt'), pg_temp._d(70), pg_temp._d(72), 2, 0, null, 0, 'room_only', null, pg_temp._d(0), false) x));

-- ── A ──
select pg_temp._check('A1 the assistant''s nearest dates never count a night with only «الأساسي»',
  not internal.night_rate_ok(pg_temp._id('rt'), pg_temp._d(70), pg_temp._d(72)) and internal.night_rate_ok(pg_temp._id('rt'), pg_temp._d(20), pg_temp._d(22)));
select pg_temp._check('A2 hub_alt_dates offers no stay after the last dated night',
  not exists (select 1 from jsonb_array_elements(public.hub_alt_dates(pg_temp._id('rt'), pg_temp._d(70), 2)) x where (x ->> 'check_out')::date > pg_temp._d(60)),
  public.hub_alt_dates(pg_temp._id('rt'), pg_temp._d(70), 2)::text);

-- ── U ──
select pg_temp._check('U1 rates_until = the branch''s last dated night', (public.rates_until() ->> 'airport-road')::date = pg_temp._d(59), public.rates_until()::text);
select pg_temp._check('U2 anon reads public.rates_until(); never the internal rule',
  has_function_privilege('anon', 'public.rates_until()', 'execute') and not has_function_privilege('anon', 'internal.rates_until(text, boolean)', 'execute'));
update public.rate_overrides set weekdays = 127 & ~(1 << extract(dow from pg_temp._d(59))::int) where room_type_id = pg_temp._id('rt');
select pg_temp._check('U3 a weekday the rate leaves out is not a dated night', (public.rates_until() ->> 'airport-road')::date < pg_temp._d(59), public.rates_until()::text);

-- ── L ──
select pg_temp._check('L1 no rate carries the old label any more',
  not exists (select 1 from public.rate_overrides where label = 'أسعار الموقع 2027' or label_en = 'Website rates 2027'));
insert into _ids select 'shafa', rt.id from public.room_types rt
 where rt.branch = 'shafa-road' and rt.slug = 'king-room' and exists (select 1 from public.rate_overrides o where o.room_type_id = rt.id and o.date_from >= '2027-01-01');
select pg_temp._check('L2 a 2027 night reads «سعر الليلة» / "Nightly rate" (no 2027 rates here → skipped)',
  pg_temp._id('shafa') is null
  or (select bool_and(n ->> 'label' = 'سعر الليلة' and n ->> 'label_en' = 'Nightly rate')
        from jsonb_array_elements((internal.price_stay(pg_temp._id('shafa'), '2027-03-01', '2027-03-03', 2, 0, null, 0, 'room_only')) -> 'nights') n));

select n, test, ok, detail from _r order by n;
rollback;
