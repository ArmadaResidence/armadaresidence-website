-- Guest Hub — the live review of 1–2 Jan 2027 (Ahmed, 2 Jan 2027; migration 20270102200000_guest_hub_live_review — DECISIONS.md 2027-01-02
-- «live review fixes + extension quotes»):
--   F — public.hub_turn_fold: a reply that is ready but not sent gives its messages to the newer turn, in the order they were sent; nothing
--       is lost, nothing is sent twice, what it spent is counted; nothing to join, a turn that no longer runs, a tag turn → not folded;
--   S — «وضع الاستعداد»: a reply was already being written, so no wait starts again;
--   L — a lost item is a case only a person settles; P — service role only.
-- Every phone is +1555… (fictional), every text synthetic. ONE transaction, ROLLED BACK. CI: server-checks.yml (local database).
begin;
set constraints all immediate;

create temp table _r (n serial primary key, test text, ok boolean, detail text);
create temp table _ids (k text primary key, id uuid);
create temp table _js (k text primary key, v jsonb);
grant all on _r, _ids, _js to authenticated, anon, service_role;
grant usage on sequence _r_n_seq to authenticated, anon, service_role;
create function pg_temp._check(p_test text, p_ok boolean, p_detail text default null) returns void
language sql as $$ insert into _r (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
create function pg_temp._id(p_k text) returns uuid language sql stable as $$ select id from _ids where k = p_k $$;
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

-- ── fixtures: the assistant on, Shafa Road answering ──
alter table public.settings disable trigger user;
update public.settings set value = 'true' where key in ('hub_inbox_on', 'hub_assistant_on');
update public.settings set value = '20' where key = 'hub_budget_daily_usd';
update public.settings set value = '200' where key = 'hub_budget_monthly_usd';
alter table public.settings enable trigger user;
alter table public.hub_units disable trigger user;
update public.hub_units set assistant_mode = 'licensed' where key = 'shafa-road';
alter table public.hub_units enable trigger user;
insert into _ids select 'unit', id from public.hub_units where key = 'shafa-road';
insert into _ids select 'ch', c.id from public.hub_channels c where c.unit_id = pg_temp._id('unit') order by c.created_at limit 1;
create function pg_temp._conv(p_k text, p_phone text) returns void language plpgsql as $$
declare g uuid; c uuid;
begin
  insert into public.guest_profiles (phone, is_test) values (p_phone, false) returning id into g;
  insert into public.hub_conversations (unit_id, channel_id, guest_profile_id, state, owner_kind, is_test, last_guest_at, window_expires_at)
  values (pg_temp._id('unit'), pg_temp._id('ch'), g, 'new', 'assistant', false, now(), now() + interval '24 hours') returning id into c;
  insert into _ids values (p_k, c);
end $$;
create function pg_temp._msg(p_k text, p_conv text, p_body text, p_age interval) returns void language plpgsql as $$
declare m uuid;
begin
  insert into public.hub_messages (conversation_id, channel_id, direction, author, kind, body, idempotency_key, status, sent_at, created_at, is_test)
  values (pg_temp._id(p_conv), pg_temp._id('ch'), 'in', 'guest', 'text', p_body, 'qalr:' || gen_random_uuid(), 'received', now() - p_age, now() - p_age, false) returning id into m;
  insert into _ids values (p_k, m);
end $$;
create function pg_temp._turn(p_k text, p_conv text, p_msgs text[], p_status text, p_kind text default 'reply', p_standby timestamptz default null) returns void language plpgsql as $$
declare t uuid;
begin
  insert into public.hub_turns (conversation_id, unit_id, inbound_message_ids, first_inbound_id, status, kind, mode, due_at, standby_until)
  values (pg_temp._id(p_conv), pg_temp._id('unit'), array(select pg_temp._id(x) from unnest(p_msgs) with ordinality q(x, o) order by o), pg_temp._id(p_msgs[1]), p_status, p_kind, 'live',
          coalesce(p_standby, now()), p_standby) returning id into t;
  insert into _ids values (p_k, t);
end $$;

-- ══ F — the fold ══
select pg_temp._conv('c1', '+15550920001');
select pg_temp._msg('m1', 'c1', 'نص تجريبي أول', interval '9 seconds');
select pg_temp._msg('m2', 'c1', 'نص تجريبي ثان', interval '8 seconds');
select pg_temp._msg('m3', 'c1', 'نص تجريبي ثالث', interval '2 seconds');
select pg_temp._turn('t1', 'c1', array['m1', 'm2'], 'running');
select pg_temp._service();
select pg_temp._save('q1', public.hub_turn_queue(pg_temp._id('c1'), pg_temp._id('m3')));
select pg_temp._root();
select pg_temp._check('F1 a message that arrives while a reply is being written waits in its own turn', (pg_temp._j('q1') ->> 'queued')::boolean and (pg_temp._j('q1') ->> 'turn_id')::uuid <> pg_temp._id('t1'), pg_temp._j('q1')::text);
insert into _ids values ('t2', (pg_temp._j('q1') ->> 'turn_id')::uuid);
select pg_temp._service();
select pg_temp._save('f1', public.hub_turn_fold(pg_temp._id('t1'), '{"models": [{"layer": "understand", "model": "claude-sonnet-5-5", "input_tokens": 1000, "output_tokens": 100, "ok": true}], "media": [], "audio": []}'::jsonb));
select pg_temp._root();
select pg_temp._check('F2 the ready reply joins the newer turn', (pg_temp._j('f1') ->> 'folded')::boolean and (pg_temp._j('f1') ->> 'turn_id')::uuid = pg_temp._id('t2') and (pg_temp._j('f1') ->> 'messages')::int = 3, pg_temp._j('f1')::text);
select pg_temp._check('F3 … with every message, in the order they were sent', (select inbound_message_ids = array[pg_temp._id('m1'), pg_temp._id('m2'), pg_temp._id('m3')] and status = 'pending' from public.hub_turns where id = pg_temp._id('t2')));
select pg_temp._check('F4 … the first turn ends without a reply, what it spent counted', (select status = 'skipped' and error = 'folded' and cost_usd > 0 from public.hub_turns where id = pg_temp._id('t1'))
  and not exists (select 1 from public.hub_messages where conversation_id = pg_temp._id('c1') and direction = 'out'), (select status || ' ' || coalesce(error, '') || ' ' || cost_usd from public.hub_turns where id = pg_temp._id('t1')));
select pg_temp._check('F5 … and the conversation is as it was', (select state = 'new' and owner_kind = 'assistant' and failed_understandings = 0 from public.hub_conversations where id = pg_temp._id('c1')));
select pg_temp._service();
select pg_temp._save('f2', public.hub_turn_fold(pg_temp._id('t1')));
select pg_temp._save('fin', public.hub_turn_finish(pg_temp._id('t1'), '{"status": "done", "messages": [{"kind": "text", "body": "رد متأخر"}]}'::jsonb));
select pg_temp._save('cl', public.hub_turn_claim(pg_temp._id('t2')));
select pg_temp._root();
select pg_temp._check('F6 folded once; its own reply can never follow', pg_temp._j('f2') ->> 'reason' = 'not_running' and pg_temp._j('fin') ->> 'reason' = 'not_running'
  and not exists (select 1 from public.hub_messages where conversation_id = pg_temp._id('c1') and direction = 'out'), pg_temp._j('f2')::text || pg_temp._j('fin')::text);
update public.hub_turns set due_at = now() - interval '1 second' where id = pg_temp._id('t2') and status = 'pending';
select pg_temp._service();
select pg_temp._save('cl2', case when (pg_temp._j('cl') ->> 'claimed')::boolean then pg_temp._j('cl') else public.hub_turn_claim(pg_temp._id('t2')) end);
select pg_temp._root();
select pg_temp._check('F7 the joined turn is claimed with the three messages', (pg_temp._j('cl2') ->> 'claimed')::boolean and jsonb_array_length(pg_temp._j('cl2') -> 'messages') = 3
  and pg_temp._j('cl2') -> 'messages' -> 0 ->> 'body' = 'نص تجريبي أول', left(pg_temp._j('cl2')::text, 300));

select pg_temp._conv('c2', '+15550920002');
select pg_temp._msg('n1', 'c2', 'نص تجريبي', interval '3 seconds');
select pg_temp._turn('u1', 'c2', array['n1'], 'running');
select pg_temp._service();
select pg_temp._save('g1', public.hub_turn_fold(pg_temp._id('u1')));
select pg_temp._save('g2', public.hub_turn_fold(gen_random_uuid()));
select pg_temp._root();
select pg_temp._check('F8 nothing newer waits → not folded, the turn goes on', not (pg_temp._j('g1') ->> 'folded')::boolean and pg_temp._j('g1') ->> 'reason' = 'none'
  and (select status = 'running' from public.hub_turns where id = pg_temp._id('u1')), pg_temp._j('g1')::text);
select pg_temp._check('F9 an unknown turn', pg_temp._j('g2') ->> 'reason' = 'not_found');
select pg_temp._conv('c3', '+15550920003');
select pg_temp._msg('o1', 'c3', 'نص تجريبي', interval '3 seconds');
select pg_temp._msg('o2', 'c3', 'نص تجريبي', interval '1 second');
select pg_temp._turn('v1', 'c3', array['o1'], 'running');
select pg_temp._turn('v2', 'c3', array['o2'], 'pending', 'tag');
select pg_temp._service();
select pg_temp._save('h1', public.hub_turn_fold(pg_temp._id('v1')));
select pg_temp._root();
select pg_temp._check('F10 a tag-only turn (a colleague has the chat) takes nothing', pg_temp._j('h1') ->> 'reason' = 'none' and (select cardinality(inbound_message_ids) = 1 from public.hub_turns where id = pg_temp._id('v2')), pg_temp._j('h1')::text);

-- ══ S — «وضع الاستعداد» ══
select pg_temp._conv('c4', '+15550920004');
select pg_temp._msg('p1', 'c4', 'نص تجريبي', interval '5 seconds');
select pg_temp._msg('p2', 'c4', 'نص تجريبي', interval '1 second');
select pg_temp._turn('w1', 'c4', array['p1'], 'running');
select pg_temp._turn('w2', 'c4', array['p2'], 'pending', 'reply', now() + interval '5 minutes');
select pg_temp._service();
select pg_temp._save('s1', public.hub_turn_fold(pg_temp._id('w1')));
select pg_temp._root();
select pg_temp._check('S1 a reply was already being written: the joined turn does not wait for the team again', (pg_temp._j('s1') ->> 'folded')::boolean
  and (select due_at <= now() and standby_until <= now() and cardinality(inbound_message_ids) = 2 from public.hub_turns where id = pg_temp._id('w2')), pg_temp._j('s1')::text);

-- ══ L — a lost item ══
select pg_temp._check('L1 a lost item is a person''s case, as a complaint is', internal.hub_person_only('lost_item') and internal.hub_person_only('complaint') and internal.hub_person_only('price_objection'));
select pg_temp._check('L2 … the others as before', not internal.hub_person_only('no_source') and not internal.hub_person_only('extension') and not internal.hub_person_only(null));

-- ══ P — who may ask ══
select pg_temp._check('P1 service role only', has_function_privilege('service_role', 'public.hub_turn_fold(uuid, jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.hub_turn_fold(uuid, jsonb)', 'execute') and not has_function_privilege('anon', 'public.hub_turn_fold(uuid, jsonb)', 'execute'));

select n, test, ok, detail from _r order by n;
rollback;
