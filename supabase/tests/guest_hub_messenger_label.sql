-- Guest Hub (23 Dec 2026; migration 20261223100000_guest_hub_messenger_label — DECISIONS.md 2026-12-23 «Meta App Review
--   result; Messenger without the profile»): the inbox label of a social guest with no name and no phone — «ضيف ماسنجر» /
--   «ضيف انستجرام» + the last four of the platform user id, «@username» when Instagram gave one; a named guest unchanged.
-- ONE transaction, ROLLED BACK at the end. Fictional ids only.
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

-- ── fixtures: the two Meta channels, a Messenger guest and an Instagram guest with no name, a named guest, a phone ──
update public.settings set value = 'true' where key = 'hub_inbox_on';
select pg_temp._service();
select pg_temp._save('store', public.hub_social_channels_store('{"page_id": "100000000000093", "page_name": "QA Page", "ig_id": "17800000000000093", "ig_username": "qa_ig"}'::jsonb));
select pg_temp._save('fb', public.hub_ingest_social(jsonb_build_object('kind', 'messenger', 'channel', '100000000000093', 'user', '9300000000004321', 'provider_id', 'mid.label.fb',
  'kind_msg', 'text', 'body', 'QA hello')));
select pg_temp._save('ig', public.hub_ingest_social(jsonb_build_object('kind', 'instagram', 'channel', '17800000000000093', 'user', '9300000000008765', 'provider_id', 'mid.label.ig',
  'kind_msg', 'text', 'body', 'QA hello')));
select pg_temp._save('igu', public.hub_ingest_social(jsonb_build_object('kind', 'instagram', 'channel', '17800000000000093', 'user', '9300000000005555', 'provider_id', 'mid.label.igu',
  'kind_msg', 'text', 'body', 'QA hello', 'username', 'qa_user')));
select pg_temp._save('named', public.hub_ingest_social(jsonb_build_object('kind', 'messenger', 'channel', '100000000000093', 'user', '9300000000006666', 'provider_id', 'mid.label.named',
  'kind_msg', 'text', 'body', 'QA hello', 'name', 'QA Named')));
select pg_temp._root();
create function pg_temp._label(p_k text) returns text language sql stable as $$
  select internal.hub_guest_label(g) from public.guest_profiles g join public.hub_conversations c on c.guest_profile_id = g.id where c.id = (pg_temp._j(p_k) ->> 'conversation_id')::uuid
$$;

select pg_temp._check('A1 a Messenger guest with no name: «ضيف ماسنجر» + the last four of the user id', pg_temp._label('fb') = 'ضيف ماسنجر 4321', pg_temp._label('fb'));
select pg_temp._check('A2 an Instagram guest with no name and no username: «ضيف انستجرام» + the last four', pg_temp._label('ig') = 'ضيف انستجرام 8765', pg_temp._label('ig'));
select pg_temp._check('A3 an Instagram guest with a username: @username', pg_temp._label('igu') = '@qa_user', pg_temp._label('igu'));
select pg_temp._check('A4 a name Meta gave is kept as before', pg_temp._label('named') = 'QA Named', pg_temp._label('named'));
select pg_temp._check('A5 a WhatsApp guest keeps «…» + the phone''s last four',
  (select internal.hub_guest_label(g) from public.guest_profiles g where g.phone is not null and nullif(btrim(coalesce(g.name, '')), '') is null
     and nullif(btrim(coalesce(g.wa_profile_name, '')), '') is null limit 1) is not distinct from
  (select '…' || right(g.phone, 4) from public.guest_profiles g where g.phone is not null and nullif(btrim(coalesce(g.name, '')), '') is null
     and nullif(btrim(coalesce(g.wa_profile_name, '')), '') is null limit 1));

select n, test, ok, detail from _r order by n;
rollback;
