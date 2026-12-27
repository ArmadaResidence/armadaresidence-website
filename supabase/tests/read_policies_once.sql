-- The permission of a read, asked once per query (27 Dec 2026 — migration 20261227200100_read_policies_once; DECISIONS.md
-- 2026-12-27): for every role, branch and permission the rows of rate_overrides, staff, staff_permissions and staff_wa_test are
-- the ones the policies of before gave, row by row; the plan asks once. ONE transaction, ROLLED BACK at the end.
begin;
create temp table _r (n serial primary key, test text, ok boolean, detail text);
create temp table _u (k text primary key, id uuid, sid uuid);
create temp table _seen (k text, t text, now_ids text, old_ids text, n integer);
grant all on _r, _u, _seen to authenticated, anon;
grant usage on sequence _r_n_seq to authenticated, anon;
create function pg_temp._check(p_test text, p_ok boolean, p_detail text default null) returns void
language sql as $$ insert into _r (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;

-- the policies of before, word by word, row by row — as the same user, past the policies
create function pg_temp._before(p_t text) returns text language plpgsql security definer set search_path = '' as $$
declare v text;
begin
  case p_t
    when 'rate_overrides' then select md5(string_agg(x.id::text, ',' order by x.id)) || ' ' || count(*) into v from public.rate_overrides x where internal.can('rates', 'view') and internal.can_room_type(x.room_type_id);
    when 'staff' then select md5(string_agg(x.user_id::text, ',' order by x.user_id)) || ' ' || count(*) into v from public.staff x where x.user_id = auth.uid() or internal.can('users', 'view');
    when 'staff_permissions' then select md5(string_agg(x.user_id::text || x.section || x.level, ',' order by x.user_id, x.section)) || ' ' || count(*) into v from public.staff_permissions x where x.user_id = auth.uid() or internal.can('users', 'view');
    when 'staff_wa_test' then select md5(string_agg(x.user_id::text, ',' order by x.user_id)) || ' ' || count(*) into v from public.staff_wa_test x where x.user_id = auth.uid();
  end case;
  return coalesce(v, '0');
end $$;
create function pg_temp._now(p_t text) returns text language plpgsql set search_path = '' as $$
declare v text;
begin
  case p_t
    when 'rate_overrides' then select md5(string_agg(x.id::text, ',' order by x.id)) || ' ' || count(*) into v from public.rate_overrides x;
    when 'staff' then select md5(string_agg(x.user_id::text, ',' order by x.user_id)) || ' ' || count(*) into v from public.staff x;
    when 'staff_permissions' then select md5(string_agg(x.user_id::text || x.section || x.level, ',' order by x.user_id, x.section)) || ' ' || count(*) into v from public.staff_permissions x;
    when 'staff_wa_test' then select md5(string_agg(x.user_id::text, ',' order by x.user_id)) || ' ' || count(*) into v from public.staff_wa_test x;
  end case;
  return coalesce(v, '0');
end $$;

-- ── the users: every role × (every branch, each branch), then the odd ones ──
insert into _u (k, id, sid) select r || '/' || coalesce(b, 'all'), gen_random_uuid(), gen_random_uuid()
  from unnest(array['admin', 'management', 'sales', 'reception']) r, unnest(array[null, 'airport-road', 'shafa-road']) b;
insert into _u (k, id, sid) select k, gen_random_uuid(), gen_random_uuid() from unnest(array['no rates', 'rates, no users', 'users, no rates', 'inactive', 'no code', 'no staff row']) k;
insert into auth.users (id, email, aud, role) select id, 'once-' || substr(id::text, 1, 8) || '@sql.qa.invalid', 'authenticated', 'authenticated' from _u;
insert into public.staff (user_id, full_name, role, branch, active)
select id, 'QA ' || k, (case when k like '%/%' then split_part(k, '/', 1) else 'management' end)::public.staff_role, case when k like '%/%' then nullif(split_part(k, '/', 2), 'all') end, k <> 'inactive'
  from _u where k <> 'no staff row';
insert into public.staff_permissions (user_id, section, level) select id, 'rates', 'none' from _u where k in ('no rates', 'users, no rates')
  on conflict (user_id, section) do update set level = excluded.level;
insert into public.staff_permissions (user_id, section, level) select id, 'users', 'edit' from _u where k = 'users, no rates'
  on conflict (user_id, section) do update set level = excluded.level;
insert into public.staff_permissions (user_id, section, level) select id, 'users', 'none' from _u where k = 'rates, no users'
  on conflict (user_id, section) do update set level = excluded.level;
insert into auth.sessions (id, user_id, created_at, updated_at) select sid, id, now(), now() from _u;
insert into internal.verified_sessions (session_id, user_id, method) select sid, id, 'code' from _u where k <> 'no code';
insert into public.staff_wa_test (user_id, phone) select id, '+1555070' || lpad((row_number() over (order by k))::text, 4, '0') from _u where k in ('admin/all', 'sales/all', 'reception/airport-road') on conflict do nothing;
-- the rates: every room type of both branches, a retired one and a test room type's
insert into public.room_types (branch, slug, name_ar, name_en, capacity, extra_beds_max, base_rate, is_test, active, sort)
select b, 'qa-once-' || b, 'غرفة تجربة', 'QA once', 2, 0, 100, true, true, 990 from unnest(array['airport-road', 'shafa-road']) b;
-- (the rates the migrations load are out of this transaction's way: the policies of before need a millisecond for each row)
alter table public.rate_overrides disable trigger user;
delete from public.rate_overrides where id is not null;
insert into public.rate_overrides (room_type_id, date_from, date_to, weekdays, price, active)
select rt.id, internal.riyadh_today() + g, internal.riyadh_today() + g, 127, 300, g % 2 = 0 from public.room_types rt, generate_series(1, 6) g;
alter table public.rate_overrides enable trigger user;

do $$
declare u record; t text;
begin
  for u in select * from _u loop
    perform set_config('request.jwt.claims', json_build_object('sub', u.id, 'role', 'authenticated', 'aal', 'aal1', 'session_id', u.sid)::text, true);
    perform set_config('role', 'authenticated', true);
    foreach t in array array['rate_overrides', 'staff', 'staff_permissions', 'staff_wa_test'] loop
      insert into _seen values (u.k, t, pg_temp._now(t), pg_temp._before(t), 0);
    end loop;
    perform set_config('role', 'postgres', true);
  end loop;
end $$;
select set_config('request.jwt.claims', '', true);
update _seen set n = case when now_ids = '0' then 0 else split_part(now_ids, ' ', 2)::integer end where t is not null;
select pg_temp._check('R1 ' || t || ': the same rows as before for ' || count(*) || ' users (every role × branch, and the odd ones)', bool_and(now_ids = old_ids) and count(*) = 18,
  string_agg(k || ' ' || now_ids || ' / ' || old_ids, ' | ') filter (where now_ids <> old_ids)) from _seen group by t order by t;
select pg_temp._check('R2 the comparison is no empty one: everything, one branch, or nothing — as the matrix says',
  (select n from _seen where t = 'rate_overrides' and k = 'admin/all') = (select count(*) from public.rate_overrides)
  and (select n from _seen where t = 'rate_overrides' and k = 'management/airport-road') = (select count(*) from public.rate_overrides o join public.room_types rt on rt.id = o.room_type_id where rt.branch = 'airport-road' and not rt.is_test)
  and (select n from _seen where t = 'rate_overrides' and k = 'management/shafa-road') = (select count(*) from public.rate_overrides o join public.room_types rt on rt.id = o.room_type_id where rt.branch = 'shafa-road' and not rt.is_test)
  and (select bool_and(n = 0) from _seen where t = 'rate_overrides' and k in ('no rates', 'users, no rates', 'inactive', 'no code', 'no staff row'))
  and (select n > 0 from _seen where t = 'rate_overrides' and k = 'reception/shafa-road'),
  (select string_agg(k || '=' || n, ', ' order by k) from _seen where t = 'rate_overrides'));
select pg_temp._check('R3 test room types: only who holds the users'' edit, as before', (select n from _seen where t = 'rate_overrides' and k = 'management/all') = (select count(*) from public.rate_overrides o join public.room_types rt on rt.id = o.room_type_id where not rt.is_test));
do $$ begin
  perform set_config('role', 'anon', true);
  perform 1 from public.rate_overrides;
  perform set_config('role', 'postgres', true);
  perform pg_temp._check('R4 a visitor reads none of them', false);
exception when insufficient_privilege then
  perform set_config('role', 'postgres', true);
  perform pg_temp._check('R4 a visitor reads none of them', true);
end $$;
-- the plan: the permission in sub-selects that run once, never in the filter of the rows
create temp table _plan (t text, l text);
grant all on _plan to authenticated;
do $$
declare t text; l text; u record;
begin
  select * into u from _u where k = 'management/airport-road';
  perform set_config('request.jwt.claims', json_build_object('sub', u.id, 'role', 'authenticated', 'aal', 'aal1', 'session_id', u.sid)::text, true);
  perform set_config('role', 'authenticated', true);
  foreach t in array array['rate_overrides', 'staff', 'staff_permissions', 'staff_wa_test'] loop
    for l in execute format('explain (verbose, costs off) select * from public.%I', t) loop insert into _plan values (t, l); end loop;
  end loop;
  perform set_config('role', 'postgres', true);
end $$;
select pg_temp._check('R5 ' || t || ': no permission function in the filter of the rows, all of them in an InitPlan', bool_or(l ~ 'InitPlan') and not bool_or(l ~ '(Filter|Index Cond).*(can|uid|room_type)\s*\('), string_agg(l, ' ⏎ ')) from _plan group by t order by t;
select pg_temp._check('R6 the list of room types is no way around: a signed-in user gets his own only, a visitor nothing',
  has_function_privilege('authenticated', 'internal.readable_room_types()', 'execute') and not has_function_privilege('anon', 'internal.readable_room_types()', 'execute'));
select n, test, ok, detail from _r order by ok, n;
rollback;
