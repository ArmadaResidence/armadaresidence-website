-- Nazeel unit mapping SQL tests (9 Dec 2026 — migration 20261209100000_nazeel_units; DECISIONS.md 2026-12-09 «Nazeel
-- unit mapping»):
--   D — the data: 108 / 106 / 60 units, every website type's total and active count, the three Shafa Road units not
--       sold online, the inactive Airport Road units, the property codes, the six web products unmapped;
--   S — nothing guest-facing moved: room_types.units untouched (NULL), site_room_catalog unchanged;
--   R — the read: inventory / rates / rooms viewers in their branch scope only; anon and a user without the sections
--       refused; no direct table access for anon / authenticated.
-- ONE transaction, ROLLED BACK at the end. Runs in CI on a local Supabase database (.github/workflows/server-checks.yml);
-- every row of _r must have ok = true.
begin;
set constraints all immediate;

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
grant execute on function pg_temp._id(text), pg_temp._j(text), pg_temp._save(text, jsonb), pg_temp._check(text, boolean, text) to authenticated, anon, service_role;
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
create function pg_temp._as(p_k text) returns void language plpgsql as $$
declare v_sid uuid;
begin
  perform pg_temp._root();
  select s.id into v_sid from auth.sessions s where s.user_id = pg_temp._id(p_k) limit 1;
  if v_sid is null then
    v_sid := gen_random_uuid();
    insert into auth.sessions (id, user_id, created_at, updated_at) values (v_sid, pg_temp._id(p_k), now(), now());
  end if;
  insert into internal.verified_sessions (session_id, user_id, method) values (v_sid, pg_temp._id(p_k), 'code') on conflict (session_id) do nothing;
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp._id(p_k), 'role', 'authenticated', 'aal', 'aal1', 'session_id', v_sid)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp._fails(p_test text, p_sql text, p_state text) returns void language plpgsql as $$
begin
  execute p_sql;
  perform pg_temp._check(p_test, false, 'no error');
exception when others then
  perform pg_temp._check(p_test, sqlstate = p_state or sqlerrm like p_state || '%', sqlstate || ' ' || sqlerrm);
end $$;
grant execute on function pg_temp._fails(text, text, text) to authenticated, anon, service_role;

create function pg_temp._n(p_branch text, p_slug text, p_active boolean default null) returns integer language sql stable as $$
  select count(*)::integer from public.nazeel_units u join public.room_types rt on rt.id = u.room_type_id
   where rt.branch = p_branch and rt.slug = p_slug and (p_active is null or u.active = p_active)
$$;

-- ══ D — the data ══
select pg_temp._check('D1 Airport Road: P02992, 108 units in Nazeel, 108 rows, 106 active',
  (select property_code = 'P02992' and nazeel_units = 108 from public.nazeel_properties where branch = 'airport-road')
  and (select count(*) from public.nazeel_units where branch = 'airport-road') = 108
  and (select count(*) from public.nazeel_units where branch = 'airport-road' and active) = 106);
select pg_temp._check('D2 Airport Road inactive = 606 (one-bedroom-suite) and 607 (king-room)',
  (select string_agg(u.unit_no || ':' || rt.slug, ',' order by u.unit_no) from public.nazeel_units u join public.room_types rt on rt.id = u.room_type_id
    where u.branch = 'airport-road' and not u.active) = '606:one-bedroom-suite,607:king-room');
select pg_temp._check('D3 Airport Road per type (total / active): twin 10/10, king 23/22, one-bed 37/36, two-bed 37/37, accessible 1/1',
  pg_temp._n('airport-road','twin-room') = 10 and pg_temp._n('airport-road','twin-room',true) = 10
  and pg_temp._n('airport-road','king-room') = 23 and pg_temp._n('airport-road','king-room',true) = 22
  and pg_temp._n('airport-road','one-bedroom-suite') = 37 and pg_temp._n('airport-road','one-bedroom-suite',true) = 36
  and pg_temp._n('airport-road','two-bedroom-suite') = 37 and pg_temp._n('airport-road','two-bedroom-suite',true) = 37
  and pg_temp._n('airport-road','accessible-room') = 1 and (select unit_no from public.nazeel_units u join public.room_types rt on rt.id = u.room_type_id where rt.branch = 'airport-road' and rt.slug = 'accessible-room') = '120');
select pg_temp._check('D4 Airport Road: every unit sold online; the executive suites under two-bedroom-suite, king studios and king-with-view under king-room',
  not exists (select 1 from public.nazeel_units where branch = 'airport-road' and room_type_id is null)
  and (select count(*) from public.nazeel_units u join public.room_types rt on rt.id = u.room_type_id where rt.slug = 'two-bedroom-suite' and u.nazeel_type_ar = 'جناح تنفيذي') = 18
  and (select count(*) from public.nazeel_units u join public.room_types rt on rt.id = u.room_type_id where rt.branch = 'airport-road' and rt.slug = 'king-room' and u.nazeel_type_ar in ('استوديو كنج', 'غرفة كنج مع إطلالة')) = 11);
select pg_temp._check('D5 Shafa Road: P01676, 60 units, all active, 57 sold online',
  (select property_code = 'P01676' and nazeel_units = 60 from public.nazeel_properties where branch = 'shafa-road')
  and (select count(*) from public.nazeel_units where branch = 'shafa-road' and active) = 60
  and (select count(*) from public.nazeel_units where branch = 'shafa-road' and room_type_id is not null) = 57);
select pg_temp._check('D6 Shafa Road per type: king 21, accessible 1 (104), balcony 3, jacuzzi studio 6, one-bed 8, two-bed 12, two-bed jacuzzi 6',
  pg_temp._n('shafa-road','king-room') = 21 and pg_temp._n('shafa-road','accessible-room') = 1 and pg_temp._n('shafa-road','balcony-room') = 3
  and pg_temp._n('shafa-road','jacuzzi-studio') = 6 and pg_temp._n('shafa-road','one-bedroom-suite') = 8 and pg_temp._n('shafa-road','two-bedroom-suite') = 12
  and pg_temp._n('shafa-road','two-bedroom-jacuzzi-suite') = 6
  and (select unit_no from public.nazeel_units u join public.room_types rt on rt.id = u.room_type_id where rt.branch = 'shafa-road' and rt.slug = 'accessible-room') = '104');
select pg_temp._check('D7 Shafa Road not sold online: 302 «غرفة مفردة», 404 «استوديو تنفيذي», 409 «غرفتين»',
  (select string_agg(unit_no || ' ' || nazeel_type_ar, ',' order by unit_no) from public.nazeel_units where branch = 'shafa-road' and room_type_id is null)
    = '302 غرفة مفردة,404 استوديو تنفيذي,409 غرفتين');
select pg_temp._check('D8 the six Shafa Road web products, none mapped yet',
  (select count(*) from public.nazeel_web_products where branch = 'shafa-road' and room_type_id is null) = 6
  and not exists (select 1 from public.nazeel_web_products where room_type_id is not null));
select pg_temp._fails('D9 a unit cannot be mapped to the other branch''s room type',
  $q$insert into public.nazeel_units (branch, unit_no, nazeel_type_ar, room_type_id) select 'shafa-road', '999', 'غرفة كنج', id from public.room_types where branch = 'airport-road' and slug = 'king-room' and not is_test$q$, '23503');

-- ══ S — nothing guest-facing moved ══
select pg_temp._check('S1 room_types.units untouched by the migration (still NULL on every type)',
  not exists (select 1 from public.room_types where units is not null and not is_test));
select pg_temp._check('S2 internal.room_type_active_units: Airport Road king-room 22, Shafa Road king-room 21',
  internal.room_type_active_units((select id from public.room_types where branch = 'airport-road' and slug = 'king-room' and not is_test)) = 22
  and internal.room_type_active_units((select id from public.room_types where branch = 'shafa-road' and slug = 'king-room' and not is_test)) = 21);

-- ══ R — the read ══
insert into _ids values ('mgr', gen_random_uuid()), ('rec', gen_random_uuid()), ('none', gen_random_uuid());
insert into auth.users (id, email, aud, role) select id, k || '@sql-nazeel.qa.invalid', 'authenticated', 'authenticated' from _ids where k in ('mgr', 'rec', 'none');
insert into public.staff (user_id, full_name, role, branch, active) values
  (pg_temp._id('mgr'), 'QA nazeel manager', 'management', null, true),
  (pg_temp._id('rec'), 'QA nazeel reception', 'reception', 'airport-road', true),
  (pg_temp._id('none'), 'QA nazeel nobody', 'reception', 'airport-road', true);
delete from public.staff_permissions where user_id = pg_temp._id('none');

select pg_temp._as('mgr');
select pg_temp._save('mgr_air', public.room_type_physical_units('airport-road'));
select pg_temp._save('mgr_sha', public.room_type_physical_units('shafa-road'));
select pg_temp._root();
select pg_temp._check('R1 a manager reads Airport Road: P02992, 108, 106 active, five types, king-room 23 / 22 with 607 inactive',
  pg_temp._j('mgr_air') ->> 'property_code' = 'P02992' and (pg_temp._j('mgr_air') ->> 'nazeel_units')::int = 108 and (pg_temp._j('mgr_air') ->> 'active_units')::int = 106
  and jsonb_array_length(pg_temp._j('mgr_air') -> 'types') = 5
  and exists (select 1 from jsonb_array_elements(pg_temp._j('mgr_air') -> 'types') t
               where t ->> 'slug' = 'king-room' and (t ->> 'total')::int = 23 and (t ->> 'active')::int = 22 and t -> 'inactive_units' = '["607"]'::jsonb),
  pg_temp._j('mgr_air')::text);
select pg_temp._check('R2 a manager reads Shafa Road: seven types, the three units not online, six web products',
  jsonb_array_length(pg_temp._j('mgr_sha') -> 'types') = 7 and jsonb_array_length(pg_temp._j('mgr_sha') -> 'not_online') = 3
  and jsonb_array_length(pg_temp._j('mgr_sha') -> 'web_products') = 6);

select pg_temp._as('rec');
select pg_temp._save('rec_air', public.room_type_physical_units('airport-road'));
select pg_temp._root();
select pg_temp._check('R3 Airport Road reception reads its own branch', (pg_temp._j('rec_air') ->> 'active_units')::int = 106);
select pg_temp._as('rec');
select pg_temp._fails('R4 Airport Road reception is refused Shafa Road', $q$select public.room_type_physical_units('shafa-road')$q$, '42501');
select pg_temp._fails('R5 no direct read of nazeel_units for a signed-in user', $q$select count(*) from public.nazeel_units$q$, '42501');
select pg_temp._as('none');
select pg_temp._fails('R6 a user without rates / inventory / rooms is refused', $q$select public.room_type_physical_units('airport-road')$q$, '42501');
select pg_temp._anon();
select pg_temp._fails('R7 anon cannot call the read', $q$select public.room_type_physical_units('airport-road')$q$, '42501');
select pg_temp._fails('R8 anon cannot read the tables', $q$select count(*) from public.nazeel_properties$q$, '42501');
select pg_temp._root();

select n, test, ok, detail from _r order by n;
rollback;
