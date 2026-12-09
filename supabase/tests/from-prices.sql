-- «يبدأ من» automatic (9 Dec 2026 — migration 20261209300000_room_from_prices_30; DECISIONS.md 2026-12-09 «VAT-inclusive
-- prices, the VAT breakdown, an automatic «يبدأ من»», part C):
--   W — the window: the lowest room-only rate of the next 30 nights only (day 30 and later never count);
--   N — the nights: a stop-sold night, a night with 0 rooms to sell and a night without any rate never count;
--   T — the room types: not bookable, not on the site, hidden in «المحتوى والظهور» → no row; prices hidden at the branch → no
--       row; nothing open in 30 nights → no row (the site keeps «السعر حسب التاريخ…»);
--   S — one source: public.room_from_prices (the website, anon) = public.hub_from_prices (the assistant, service role);
--       the rule's day count is internal.from_price_days() = 30; the internal rule is not callable by anon.
-- ONE transaction, ROLLED BACK at the end. CI: .github/workflows/server-checks.yml (local database).
begin;
set constraints all immediate;

create temp table _r (n serial primary key, test text, ok boolean, detail text);
create temp table _ids (k text primary key, id uuid);
create temp table _slug (s text);
grant all on _r, _ids, _slug to authenticated, anon, service_role;
grant usage on sequence _r_n_seq to authenticated, anon, service_role;
create function pg_temp._check(p_test text, p_ok boolean, p_detail text default null) returns void
language sql as $$ insert into _r (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
create function pg_temp._id(p_k text) returns uuid language sql stable as $$ select id from _ids where k = p_k $$;
create function pg_temp._d(p_days integer) returns date language sql stable as $$ select (now() at time zone 'Asia/Riyadh')::date + p_days $$;
grant execute on function pg_temp._id(text), pg_temp._d(integer) to authenticated, anon, service_role;

-- the website's answer for the test room type, read as anon (as the room pages do); null = no row
create function pg_temp._site() returns numeric language plpgsql as $$
declare v numeric;
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  perform set_config('role', 'anon', true);
  select f.from_price into v from public.room_from_prices() f
   where f.branch = 'airport-road' and f.room_slug = (select s from _slug limit 1);
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
  return v;
end $$;
-- the assistant's answer, read as the service role
create function pg_temp._hub() returns numeric language plpgsql as $$
declare v numeric;
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  perform set_config('role', 'service_role', true);
  select f.from_price into v from public.hub_from_prices('airport-road', 60) f
   where f.room_slug = (select s from _slug limit 1);
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
  return v;
end $$;

update public.settings set value = jsonb_set(jsonb_set(coalesce(value, '{}'::jsonb), '{airport-road}', 'true'), '{shafa-road}', 'true') where key = 'show_prices';
insert into _ids select 'rt', id from public.room_types where branch = 'airport-road' and not is_test and active order by sort, slug limit 1;
update public.room_types set bookable = true, on_site = true, base_rate = 300, units = null where id = pg_temp._id('rt');
insert into _slug select slug from public.room_types where id = pg_temp._id('rt');
update public.site_visibility set live_visible = true
 where key in ('branch:airport-road', 'room:airport-road/' || (select slug from public.room_types where id = pg_temp._id('rt')));
delete from public.rate_overrides where room_type_id = pg_temp._id('rt');
delete from public.inventory_days where room_type_id = pg_temp._id('rt') and night between pg_temp._d(0) and pg_temp._d(45);
-- days 0–45 open with 2 rooms, except day 5 (stop-sold) and day 7 (0 rooms to sell)
insert into public.inventory_days (room_type_id, night, rooms_to_sell, booked, stop_sell)
select pg_temp._id('rt'), pg_temp._d(n), case when n = 7 then 0 else 2 end, 0, n = 5 from generate_series(0, 45) n;
-- cheaper single nights: day 5 (stop-sold) 120, day 7 (no room) 100, day 30 (outside 30 nights) 90, day 29 (the last
-- night inside) 240 — «يبدأ من» = 240
insert into public.rate_overrides (room_type_id, date_from, date_to, price, active)
values (pg_temp._id('rt'), pg_temp._d(5), pg_temp._d(5), 120, true), (pg_temp._id('rt'), pg_temp._d(7), pg_temp._d(7), 100, true),
       (pg_temp._id('rt'), pg_temp._d(30), pg_temp._d(30), 90, true), (pg_temp._id('rt'), pg_temp._d(29), pg_temp._d(29), 240, true);

select pg_temp._check('W1 the lowest rate of the next 30 nights (day 29 in, day 30 out)', pg_temp._site() = 240, coalesce(pg_temp._site()::text, 'none'));
select pg_temp._check('N1 a stop-sold night (120) and a night with 0 rooms to sell (100) never count', pg_temp._site() > 120, coalesce(pg_temp._site()::text, 'none'));
select pg_temp._check('S1 the assistant reads the same price (p_days 60 ignored — one window)', pg_temp._hub() = pg_temp._site(), coalesce(pg_temp._hub()::text, 'none'));
select pg_temp._check('S2 the rule''s day count lives once: internal.from_price_days() = 30', internal.from_price_days() = 30);

-- a night with no rate at all (no override, no base rate) never counts: only day 29's 240 is left after removing the base
update public.room_types set base_rate = null where id = pg_temp._id('rt');
delete from public.rate_overrides where room_type_id = pg_temp._id('rt') and price <> 240;
select pg_temp._check('N2 nights without a rate never count (only the priced night 29 → 240)', pg_temp._site() = 240, coalesce(pg_temp._site()::text, 'none'));
delete from public.rate_overrides where room_type_id = pg_temp._id('rt');
select pg_temp._check('T1 no priced night in 30 days → no row («السعر حسب التاريخ…» stays)', pg_temp._site() is null and pg_temp._hub() is null);
update public.room_types set base_rate = 300 where id = pg_temp._id('rt');
-- 9 Dec 2026 (Ahmed — migration 20261209500000_no_base_rate_pricing): «الأساسي» never prices a night
select pg_temp._check('T2 «الأساسي» alone never prices a night → still no row', pg_temp._site() is null and pg_temp._hub() is null,
  coalesce(pg_temp._site()::text, 'none'));
insert into public.rate_overrides (room_type_id, date_from, date_to, price, active) values (pg_temp._id('rt'), pg_temp._d(0), pg_temp._d(45), 300, true);
select pg_temp._check('T2b a dated rate prices the nights (300, room only, VAT-inclusive as stored)', pg_temp._site() = 300, coalesce(pg_temp._site()::text, 'none'));

update public.inventory_days set stop_sell = true where room_type_id = pg_temp._id('rt') and night between pg_temp._d(0) and pg_temp._d(29);
select pg_temp._check('T3 every night of the 30 closed → no row', pg_temp._site() is null and pg_temp._hub() is null);
update public.inventory_days set stop_sell = false where room_type_id = pg_temp._id('rt') and night between pg_temp._d(0) and pg_temp._d(29);

update public.room_types set bookable = false where id = pg_temp._id('rt');
select pg_temp._check('T4 a type not bookable on the website → no row', pg_temp._site() is null and pg_temp._hub() is null);
update public.room_types set bookable = true, on_site = false where id = pg_temp._id('rt');
select pg_temp._check('T5 a type not shown on the site (on_site off) → no row', pg_temp._site() is null and pg_temp._hub() is null);
update public.room_types set on_site = true where id = pg_temp._id('rt');

update public.site_visibility set live_visible = false where key = 'room:airport-road/' || (select slug from public.room_types where id = pg_temp._id('rt'));
select pg_temp._check('T6 a type hidden in «المحتوى والظهور» → no row (when its visibility row exists)',
  not exists (select 1 from public.site_visibility where key = 'room:airport-road/' || (select slug from public.room_types where id = pg_temp._id('rt')))
  or (pg_temp._site() is null and pg_temp._hub() is null));
update public.site_visibility set live_visible = true where key = 'room:airport-road/' || (select slug from public.room_types where id = pg_temp._id('rt'));

update public.settings set value = jsonb_set(value, '{airport-road}', 'false') where key = 'show_prices';
select pg_temp._check('T7 prices hidden at the branch → no row', pg_temp._site() is null and pg_temp._hub() is null);
update public.settings set value = jsonb_set(value, '{airport-road}', 'true') where key = 'show_prices';
select pg_temp._check('T8 back on → the price again', pg_temp._site() = 300, coalesce(pg_temp._site()::text, 'none'));

select pg_temp._check('S3 anon reads public.room_from_prices; never the internal rule nor hub_from_prices',
  has_function_privilege('anon', 'public.room_from_prices()', 'execute')
  and not has_function_privilege('anon', 'internal.room_from_rows(text, boolean)', 'execute')
  and not has_function_privilege('anon', 'public.hub_from_prices(text, integer)', 'execute'));

select n, test, ok, detail from _r order by n;
rollback;
