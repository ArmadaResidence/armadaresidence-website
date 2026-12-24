-- Guest Hub — a guest message is never lost to a collision (24 Dec 2026; migration 20261224600000_guest_hub_ingest_guard —
-- DECISIONS.md 2026-12-24): the store repeated with the same provider id keeps ONE row; hub_ingest_found hands the stored row
-- back; hub_ingest_failed = one alert and one email per 15 minutes, no word, name or number; hub_alert_ack = the system admin.
-- ONE transaction, ROLLED BACK at the end. Fictional ids and numbers only.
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
create function pg_temp._root() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.headers', '', true);
  perform set_config('app.batch', '', true);
  perform set_config('app.revert_of', '', true);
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
create function pg_temp._service() returns void language plpgsql as $$
begin
  perform pg_temp._root();
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  perform set_config('role', 'service_role', true);
end $$;
create function pg_temp._fails(p_test text, p_sql text, p_state text) returns void language plpgsql as $$
begin
  execute p_sql;
  perform pg_temp._check(p_test, false, 'no error');
exception when others then
  perform pg_temp._check(p_test, sqlstate = p_state or sqlerrm = p_state, sqlstate || ' ' || sqlerrm);
end $$;
-- ── fixtures ──
insert into _ids values ('admin', gen_random_uuid()), ('view', gen_random_uuid());
insert into auth.users (id, email, aud, role) select id, k || '@sql-ingest.qa.invalid', 'authenticated', 'authenticated' from _ids where k in ('admin', 'view');
insert into public.staff (user_id, full_name, role, branch, active) values
  (pg_temp._id('admin'), 'QA ingest admin', 'admin', null, true), (pg_temp._id('view'), 'QA ingest viewer', 'management', null, true);
update public.settings set value = 'true' where key = 'hub_inbox_on';
create temp table _ch as select ch.address, ch.id, u.key from public.hub_channels ch join public.hub_units u on u.id = ch.unit_id where ch.kind = 'whatsapp' and u.key in ('airport-road', 'shafa-road');
grant all on _ch to service_role;

-- ══ A — the same message twice, and the row handed back ══
select pg_temp._service();
select pg_temp._save('i1', public.hub_ingest_inbound(jsonb_build_object('channel', (select address from _ch where key = 'airport-road'), 'phone', '+15005550111', 'provider_id', 'qa-ingest-1', 'sent_at', now(), 'kind', 'text', 'body', 'hello', 'is_test', true)));
select pg_temp._save('i2', public.hub_ingest_inbound(jsonb_build_object('channel', (select address from _ch where key = 'airport-road'), 'phone', '+15005550111', 'provider_id', 'qa-ingest-1', 'sent_at', now(), 'kind', 'text', 'body', 'hello', 'is_test', true)));
select pg_temp._save('f1', public.hub_ingest_found('whatsapp', (select address from _ch where key = 'airport-road'), 'qa-ingest-1'));
select pg_temp._save('f2', coalesce(public.hub_ingest_found('whatsapp', (select address from _ch where key = 'shafa-road'), 'qa-ingest-1'), 'null'::jsonb));
select pg_temp._save('f3', coalesce(public.hub_ingest_found('whatsapp', (select address from _ch where key = 'airport-road'), 'qa-ingest-none'), 'null'::jsonb));
select pg_temp._root();
select pg_temp._check('A1 stored once, the repeat answers «duplicate»', (pg_temp._j('i1') ->> 'stored')::boolean and not (pg_temp._j('i2') ->> 'stored')::boolean and pg_temp._j('i2') ->> 'reason' = 'duplicate'
  and (select count(*) = 1 from public.hub_messages where provider_message_id = 'qa-ingest-1'), pg_temp._j('i1')::text || pg_temp._j('i2')::text);
select pg_temp._check('A2 the stored row handed back', pg_temp._j('f1') ->> 'message_id' = pg_temp._j('i1') ->> 'message_id' and pg_temp._j('f1') ->> 'conversation_id' = pg_temp._j('i1') ->> 'conversation_id'
  and (pg_temp._j('f1') ->> 'stored')::boolean and pg_temp._j('f1') ->> 'unit' = 'airport-road' and not (pg_temp._j('f1') ->> 'media_wanted')::boolean, pg_temp._j('f1')::text);
select pg_temp._check('A3 another number or an unknown id: nothing', pg_temp._j('f2') = 'null'::jsonb and pg_temp._j('f3') = 'null'::jsonb);

-- ══ B — every try failed ══
select pg_temp._service();
select pg_temp._save('t1', public.hub_ingest_failed(jsonb_build_object('kind', 'whatsapp', 'channel', (select address from _ch where key = 'shafa-road'), 'provider_id', 'qa-lost-0', 'sent_at', '2026-12-24T05:26:00Z', 'attempts', 4, 'code', 'deadlock', 'is_test', true)));
select pg_temp._save('l1', public.hub_ingest_failed(jsonb_build_object('kind', 'whatsapp', 'channel', (select address from _ch where key = 'shafa-road'), 'provider_id', 'qa-lost-1', 'sent_at', '2026-12-24T05:26:00Z', 'attempts', 4, 'code', 'Dead lock; +15005550111')));
select pg_temp._save('l2', public.hub_ingest_failed(jsonb_build_object('kind', 'whatsapp', 'channel', (select address from _ch where key = 'shafa-road'), 'provider_id', 'qa-lost-1', 'sent_at', '2026-12-24T05:26:00Z', 'attempts', 4, 'code', 'deadlock')));
select pg_temp._save('l3', public.hub_ingest_failed(jsonb_build_object('kind', 'whatsapp', 'channel', (select address from _ch where key = 'airport-road'), 'provider_id', 'qa-lost-2', 'sent_at', '2026-12-24T05:27:00Z', 'attempts', 4, 'code', 'deadlock')));
select pg_temp._save('l4', public.hub_ingest_failed(jsonb_build_object('kind', 'instagram', 'channel', 'unknown-account', 'provider_id', 'qa-lost-3', 'attempts', 'x', 'comment', true)));
select pg_temp._root();
select pg_temp._check('B1 a test message: the alert, nobody emailed', (pg_temp._j('t1') ->> 'created')::boolean and pg_temp._j('t1') -> 'recipients' = '[]'::jsonb and exists (select 1 from public.hub_alerts where kind = 'ingest_failed' and is_test));
select pg_temp._check('B2 the first lost message: its branch and time, the system admins', (pg_temp._j('l1') ->> 'created')::boolean and pg_temp._j('l1') ->> 'branch' = 'shafa-road' and (pg_temp._j('l1') ->> 'at')::timestamptz = '2026-12-24T05:26:00Z'
  and pg_temp._j('l1') -> 'recipients' ? 'admin@sql-ingest.qa.invalid' and not pg_temp._j('l1') -> 'recipients' ? 'view@sql-ingest.qa.invalid', pg_temp._j('l1')::text);
select pg_temp._check('B3 the same message again: no second alert', not (pg_temp._j('l2') ->> 'created')::boolean and pg_temp._j('l2') -> 'recipients' = '[]'::jsonb);
select pg_temp._check('B4 another one within 15 minutes: listed, no second email', (pg_temp._j('l3') ->> 'created')::boolean and pg_temp._j('l3') -> 'recipients' = '[]'::jsonb and (select sent_at is null from public.hub_alerts where id = (pg_temp._j('l3') ->> 'alert_id')::uuid));
select pg_temp._check('B5 an unknown account is still told', (pg_temp._j('l4') ->> 'created')::boolean and (select unit_id is null and (payload ->> 'comment')::boolean and payload -> 'attempts' = 'null'::jsonb from public.hub_alerts where id = (pg_temp._j('l4') ->> 'alert_id')::uuid), pg_temp._j('l4')::text);
select pg_temp._check('B6 no provider id and no number kept', (select count(*) = 4 and bool_and(payload::text !~ 'qa-lost' and payload::text !~ '5005550111' and payload ->> 'code' in ('deadlock', 'other') and payload ->> 'item' ~ '^[0-9a-f]{32}$') from public.hub_alerts where kind = 'ingest_failed'),
  (select string_agg(payload::text, ' ') from public.hub_alerts where kind = 'ingest_failed'));
update public.hub_alerts set sent_at = now() - interval '16 minutes' where id = (pg_temp._j('l1') ->> 'alert_id')::uuid;
select pg_temp._service();
select pg_temp._save('l5', public.hub_ingest_failed(jsonb_build_object('kind', 'whatsapp', 'channel', (select address from _ch where key = 'airport-road'), 'provider_id', 'qa-lost-4', 'sent_at', now())));
select pg_temp._root();
select pg_temp._check('B7 after 15 minutes: emailed again', pg_temp._j('l5') -> 'recipients' ? 'admin@sql-ingest.qa.invalid', pg_temp._j('l5')::text);

-- ══ C — closing it, and who may call what ══
select pg_temp._as('view');
select pg_temp._fails('C1 only the system admin closes it', format('select public.hub_alert_ack(%L)', pg_temp._j('l1') ->> 'alert_id'), '42501');
select pg_temp._fails('C2 not for a dashboard user', $q$ select public.hub_ingest_failed('{}'::jsonb) $q$, '42501');
select pg_temp._fails('C3 not for a dashboard user either', $q$ select public.hub_ingest_found('whatsapp', 'x', 'y') $q$, '42501');
select pg_temp._as('admin');
select public.hub_alert_ack((pg_temp._j('l1') ->> 'alert_id')::uuid);
select pg_temp._fails('C4 once', format('select public.hub_alert_ack(%L)', pg_temp._j('l1') ->> 'alert_id'), 'not_found');
select pg_temp._root();
insert into public.hub_alerts (kind, payload, is_test) values ('spike', '{"item":"qa"}', true);
select pg_temp._as('admin');
select pg_temp._fails('C5 no other alert through it', format('select public.hub_alert_ack(%L)', (select id from public.hub_alerts where kind = 'spike' and payload ->> 'item' = 'qa')), 'not_found');
select pg_temp._root();
select pg_temp._check('C6 closed, by whom', (select acknowledged_at is not null and acknowledged_by = pg_temp._id('admin') from public.hub_alerts where id = (pg_temp._j('l1') ->> 'alert_id')::uuid));

select n, test, ok, detail from _r order by n;
rollback;
