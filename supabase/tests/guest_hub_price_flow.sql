-- Guest Hub — the price flow (Ahmed, 6 Dec 2026; migration 20261206100000_guest_hub_price_flow — DECISIONS.md 2026-12-06
--   «Guest Hub: the price flow, typed booking requests, price conflicts»): a booking request the guest typed and did not
--   complete goes to «متابعة» after 30 quiet minutes (hub_inbox_tick; to reception until 1 Jan 2027) — the tag, the note; never a test run's
--   draft, never a request made with the buttons, never twice.
-- ONE transaction, ROLLED BACK at the end. Fictional ids and numbers only.
begin;
set constraints all immediate;

create temp table _r (n serial primary key, test text, ok boolean, detail text);
create temp table _ids (k text primary key, id uuid);
grant all on _r, _ids to authenticated, anon, service_role;
grant usage on sequence _r_n_seq to authenticated, anon, service_role;
create function pg_temp._check(p_test text, p_ok boolean, p_detail text default null) returns void
language sql as $$ insert into _r (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
create function pg_temp._id(p_k text) returns uuid language sql stable as $$ select id from _ids where k = p_k $$;
create temp table _js (k text primary key, v jsonb);
grant all on _js to authenticated, anon, service_role;
create function pg_temp._save(p_k text, p_v jsonb) returns void language sql as $$ insert into _js values (p_k, p_v) on conflict (k) do update set v = excluded.v $$;
create function pg_temp._j(p_k text) returns jsonb language sql stable as $$ select v from _js where k = p_k $$;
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

update public.settings set value = 'true'::jsonb where key = 'hub_inbox_on';
insert into _ids select 'unit', id from public.hub_units where key = 'shafa-road';
insert into _ids select 'ch', c.id from public.hub_channels c where c.unit_id = pg_temp._id('unit') order by c.created_at limit 1;
create function pg_temp._conv(p_k text, p_phone text, p_state text) returns void language plpgsql as $$
declare g uuid; c uuid;
begin
  insert into public.guest_profiles (phone, is_test) values (p_phone, false) returning id into g;
  insert into public.hub_conversations (unit_id, channel_id, guest_profile_id, state, window_expires_at, is_test, human_reason, owner_kind)
  values (pg_temp._id('unit'), pg_temp._id('ch'), g, p_state, now() + interval '20 hours', false, case when p_state = 'human' then 'phone_reply' end,
          case when p_state = 'human' then 'phone' end) returning id into c;
  insert into _ids values (p_k, c), (p_k || '_g', g);
end $$;
create function pg_temp._msg(p_conv text, p_k text, p_dir text, p_author text, p_status text, p_payload jsonb default '{}'::jsonb, p_age interval default interval '0') returns void language plpgsql as $$
declare m uuid;
begin
  insert into public.hub_messages (conversation_id, channel_id, direction, author, kind, body, payload, idempotency_key, status, sent_at, created_at, is_test)
  values (pg_temp._id(p_conv), pg_temp._id('ch'), p_dir, p_author, 'text', 'qa', p_payload, 'qa30:' || p_k || ':' || gen_random_uuid(), p_status, now() - p_age, now() - p_age, false)
  returning id into m;
  insert into _ids values (p_k, m);
end $$;

-- ══ T — a typed booking request the guest did not complete (item 3) ══
create function pg_temp._draft(p_conv text, p_fields jsonb, p_sim boolean default false) returns void language plpgsql as $$
begin
  insert into public.hub_drafts (conversation_id, kind, status, sim, version, fields, is_test)
  values (pg_temp._id(p_conv), 'stay', 'open', p_sim, 2, p_fields, false);
end $$;
create function pg_temp._age(p_conv text, p_age interval) returns void language plpgsql as $$
begin
  update public.hub_conversations set last_guest_at = now() - p_age, last_assistant_at = now() - p_age, created_at = now() - p_age - interval '5 minutes'
   where id = pg_temp._id(p_conv);
end $$;
select pg_temp._conv('ta', '+15550600001', 'quoted');
select pg_temp._draft('ta', '{"_typed": true, "branch": "airport-road", "check_in": "2099-12-08", "check_out": "2099-12-09", "adults": 3, "room_type": "any"}');
select pg_temp._age('ta', interval '40 minutes');
select pg_temp._conv('tb', '+15550600002', 'quoted');
select pg_temp._draft('tb', '{"_typed": true, "branch": "airport-road", "check_in": "2099-12-08", "check_out": "2099-12-09", "adults": 2}');
select pg_temp._age('tb', interval '10 minutes');
select pg_temp._conv('tc', '+15550600003', 'quoted');
select pg_temp._draft('tc', '{"branch": "airport-road", "check_in": "2099-12-08", "check_out": "2099-12-09", "adults": 2}');
select pg_temp._age('tc', interval '40 minutes');
select pg_temp._conv('td', '+15550600004', 'collecting');
select pg_temp._draft('td', '{"_typed": true, "branch": "shafa-road", "check_in": "2099-12-08", "check_out": "2099-12-10", "adults": 2}', true);
select pg_temp._age('td', interval '40 minutes');
select pg_temp._conv('te', '+15550600005', 'inquiry');
select pg_temp._draft('te', '{"_typed": true, "branch": "shafa-road", "check_in": "2099-12-08", "check_out": "2099-12-10", "adults": 2}');
select pg_temp._age('te', interval '40 minutes');
create temp table _h0 as select count(*) n from public.hub_handoffs where reason = 'typed_booking';
select pg_temp._service();
select pg_temp._save('tick', public.hub_inbox_tick(now()));
select pg_temp._root();
-- 1 Jan 2027 (Ahmed — DECISIONS.md 2027-01-01 «Guest Hub: who really waits»): the request goes to «متابعة» instead of the team's queue
select pg_temp._check('T1 a typed request not completed for 30 minutes → «متابعة»: still the assistant''s, nobody waits',
  (select state = 'quoted' and lead_since is not null and lead_until is not null and waiting_since is null and human_reason is null from public.hub_conversations where id = pg_temp._id('ta')));
select pg_temp._check('T2 … tagged «طلب حجز مكتوب» (typed_booking)', (select 'typed_booking' = any (tags) from public.hub_conversations where id = pg_temp._id('ta')));
select pg_temp._check('T3 … no hand-off, so no staff alert',
  (select count(*) from public.hub_handoffs where reason = 'typed_booking') = (select n from _h0)
  and not exists (select 1 from public.hub_handoffs h where h.conversation_id = pg_temp._id('ta')));
select pg_temp._check('T4 … an internal note with the details (never sent)',
  exists (select 1 from public.hub_messages m where m.conversation_id = pg_temp._id('ta') and m.kind = 'note' and m.status = 'internal'
          and m.body like 'طلب حجز مكتوب لم يكتمل%' and m.body like '%طريق المطار%' and m.body like '%البالغون: 3%' and m.provider_message_id is null));
select pg_temp._check('T5 … counted in the tick''s answer', (pg_temp._j('tick') ->> 'typed_leads')::int >= 1, pg_temp._j('tick')::text);
select pg_temp._check('T6 only 10 minutes quiet → still with the assistant', (select state = 'quoted' from public.hub_conversations where id = pg_temp._id('tb')));
select pg_temp._check('T7 a request not typed (the buttons) → never handed for this', (select state = 'quoted' from public.hub_conversations where id = pg_temp._id('tc')));
select pg_temp._check('T8 a test run''s draft (sim) never counts', (select state = 'collecting' from public.hub_conversations where id = pg_temp._id('td')));
select pg_temp._check('T9 a conversation no longer in the booking flow → not handed', (select state = 'inquiry' from public.hub_conversations where id = pg_temp._id('te')));
select pg_temp._service();
select public.hub_inbox_tick(now());
select pg_temp._root();
select pg_temp._check('T10 a second tick notes nothing again (no hand-off, one note)',
  (select count(*) from public.hub_handoffs h where h.conversation_id = pg_temp._id('ta')) = 0
  and (select count(*) from public.hub_messages m where m.conversation_id = pg_temp._id('ta') and m.kind = 'note') = 1);
select pg_temp._check('T11 the new hand-off reasons alert reception', internal.hub_alertable('price_objection') and internal.hub_alertable('ask_repeat'));

select n, test, ok, detail from _r order by n;
rollback;
