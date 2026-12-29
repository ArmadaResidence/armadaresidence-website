-- Guest Hub — the repair session (29 Dec 2026 — migration 20261229100000_guest_hub_repair; DECISIONS.md 2026-12-29 «Guest Hub: the
-- repair session»):
--   C — a message the guest withdrew or edited, or a WhatsApp system notice, is recorded and nothing waits on it: no turn, no window,
--       no wait, no late alert; a message that cannot be opened (131060) keeps its turn;
--   D — a staff reply that contradicts a published policy, or settles one guest's case, waits in «يحتاج قرارك» with its reason;
--   P — nobody but the service role; no switch, mode, licence, price or audience touched by the migration.
-- Every phone is +1555… (fictional). ONE transaction, ROLLED BACK at the end. CI: .github/workflows/server-checks.yml.
begin;
set constraints all immediate;
-- 30 Dec 2026: the release was undone (20261229223800_guest_hub_repair_undo); the repair's own functions are put in place for this test only
\ir ../migrations/20261229100000_guest_hub_repair.sql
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

-- ── fixtures: the assistant on, both branches and «السوشيال» licensed, one colleague on shift all day at Airport Road ──
alter table public.settings disable trigger user;
update public.settings set value = 'true' where key in ('hub_inbox_on', 'hub_assistant_on');
update public.settings set value = 'false' where key = 'hub_multi_room';
update public.settings set value = '20' where key = 'hub_budget_daily_usd';
update public.settings set value = '200' where key = 'hub_budget_monthly_usd';
update public.settings set value = '15' where key = 'hub_late_minutes';
alter table public.settings enable trigger user;
alter table public.hub_units disable trigger user;
update public.hub_units set assistant_mode = 'licensed' where key in ('airport-road', 'shafa-road', 'social');
update public.hub_units set social_mode = 'live' where key = 'social';
alter table public.hub_units enable trigger user;
update public.hub_channels set sending_enabled = true, verified_at = now() where provider <> 'meta';
insert into _ids values ('admin', gen_random_uuid());
insert into auth.users (id, email, aud, role) values (pg_temp._id('admin'), 'admin@sql-repair.qa.invalid', 'authenticated', 'authenticated');
insert into public.staff (user_id, full_name, role, branch, active) values (pg_temp._id('admin'), 'QA repair admin', 'admin', null, true);
insert into public.staff_permissions (user_id, section, level) values (pg_temp._id('admin'), 'inbox', 'edit'), (pg_temp._id('admin'), 'knowledge', 'publish'), (pg_temp._id('admin'), 'now', 'view'), (pg_temp._id('admin'), 'assistant', 'edit')
on conflict (user_id, section) do update set level = excluded.level;
insert into _ids select 'u_' || key, id from public.hub_units;
insert into public.hub_unit_members (unit_id, staff_id) select id, pg_temp._id('admin') from public.hub_units on conflict do nothing;
insert into _ids select 'ch_' || u.key, c.id from public.hub_channels c join public.hub_units u on u.id = c.unit_id where c.provider <> 'meta' and u.kind = 'branch';
delete from public.hub_staff_slots where branch_slug in ('airport-road', 'shafa-road');
insert into public.hub_staff_slots (branch_slug, position, name, phone, role, days, start_time, end_time, active, consent_at) values
  ('airport-road', 1, 'زميل', '+15559990001', 'staff', '{0,1,2,3,4,5,6}', (now() at time zone 'Asia/Riyadh' - interval '1 hour')::time, (now() at time zone 'Asia/Riyadh' + interval '1 hour')::time, true, now()),
  ('airport-road', 2, 'مدير', '+15559990002', 'manager', '{0,1,2,3,4,5,6}', '08:00', '16:00', false, now());
select public.hub_social_channels_store('{"page_id": "100000000000001", "page_name": "QA Page", "ig_id": "17800000000000001", "ig_username": "qa_ig"}'::jsonb);
create function pg_temp._addr(p_unit text) returns text language sql stable as $$ select address from public.hub_channels where id = pg_temp._id('ch_' || p_unit) $$;
-- one delivery: a guest's message or the phone's echo, sent p_age ago, on WhatsApp or Instagram
create function pg_temp._put(p_ch text, p_who text, p_dir text, p_pid text, p_age interval, p_body text default 'سؤال', p_kind text default 'text', p_payload jsonb default '{}'::jsonb, p_unit text default 'airport-road') returns jsonb
language plpgsql as $$
begin
  if p_ch = 'wa' and p_dir = 'in' then
    return public.hub_ingest_inbound(jsonb_build_object('channel', pg_temp._addr(p_unit), 'phone', p_who, 'provider_id', p_pid, 'sent_at', now() - p_age, 'kind', p_kind, 'body', p_body, 'payload', p_payload));
  elsif p_ch = 'wa' then
    return public.hub_ingest_echo(jsonb_build_object('channel', pg_temp._addr(p_unit), 'phone', p_who, 'provider_id', p_pid, 'sent_at', now() - p_age, 'kind', p_kind, 'body', p_body));
  elsif p_dir = 'in' then
    return public.hub_ingest_social(jsonb_build_object('kind', 'instagram', 'channel', '17800000000000001', 'user', p_who, 'provider_id', p_pid, 'sent_at', now() - p_age, 'kind_msg', p_kind, 'body', p_body, 'payload', p_payload));
  end if;
  return public.hub_ingest_social_echo(jsonb_build_object('kind', 'instagram', 'channel', '17800000000000001', 'user', p_who, 'provider_id', p_pid, 'sent_at', now() - p_age, 'kind_msg', p_kind, 'body', p_body));
end $$;
create function pg_temp._conv(p_j jsonb) returns public.hub_conversations language sql stable as $$ select c from public.hub_conversations c where c.id = (p_j ->> 'conversation_id')::uuid $$;


-- ═══ C — nothing waits on a withdrawn or edited message ═══
select pg_temp._save('c1', pg_temp._put('wa', '+15550910001', 'in', 'rep-c1', interval '1 minute', 'سؤال عن الغرف'));
create temp table _before as select * from pg_temp._conv(pg_temp._j('c1'));
do $$
declare k text; v_j jsonb; v_q jsonb; v_id uuid; c public.hub_conversations; b _before;
begin
  select * into b from _before;
  foreach k in array array['revoke', 'edit', 'system'] loop
    v_j := pg_temp._put('wa', '+15550910001', 'in', 'rep-c-' || k, interval '0', null, 'unsupported', jsonb_build_object('type', k));
    v_id := (v_j ->> 'message_id')::uuid;
    c := pg_temp._conv(v_j);
    perform pg_temp._check('C1 ' || k || ': recorded in the same conversation', v_id is not null and c.id = b.id, v_j::text);
    v_q := public.hub_turn_queue(c.id, v_id);
    perform pg_temp._check('C2 ' || k || ': no turn', not coalesce((v_q ->> 'queued')::boolean, false) and v_q ->> 'reason' = 'control', v_q::text);
    perform pg_temp._check('C3 ' || k || ': the wait and the window stay as the last real message left them',
      c.waiting_since is not distinct from b.waiting_since and c.window_expires_at is not distinct from b.window_expires_at, row_to_json(c)::text);
  end loop;
end $$;
select pg_temp._save('c4', pg_temp._put('wa', '+15550910002', 'in', 'rep-c4', interval '0', null, 'unsupported', '{"type": "unsupported", "code": "131060"}'));
select pg_temp._save('c4q', public.hub_turn_queue((pg_temp._j('c4') ->> 'conversation_id')::uuid, (pg_temp._j('c4') ->> 'message_id')::uuid));
select pg_temp._check('C4 a first message that cannot be opened keeps its turn', (pg_temp._j('c4q') ->> 'queued')::boolean, pg_temp._j('c4q')::text);
select pg_temp._save('c5', pg_temp._put('wa', '+15550910003', 'in', 'rep-c5', interval '40 minutes', null, 'unsupported', '{"type": "edit"}'));
select pg_temp._check('C5 a late edit asks nobody for anything', not internal.hub_late_ask((select m from public.hub_messages m where m.provider_message_id = 'rep-c5'))
  and (select internal.hub_open_items(c.id) = 0 from pg_temp._conv(pg_temp._j('c5')) c), (select row_to_json(c)::text from pg_temp._conv(pg_temp._j('c5')) c));
select pg_temp._save('c6', pg_temp._put('wa', '+15550910003', 'in', 'rep-c6', interval '30 minutes', 'سؤال قديم'));
select pg_temp._check('C6 … a late question still does', internal.hub_late_ask((select m from public.hub_messages m where m.provider_message_id = 'rep-c6')));

-- ═══ D — a staff reply against a policy, or one guest's case ═══
create function pg_temp._reply(p_k text, p_who text, p_question text, p_reply text) returns void language plpgsql as $$
declare j jsonb; m public.hub_messages; v_q uuid := gen_random_uuid();
begin
  j := pg_temp._put('wa', p_who, 'in', 'rep-' || p_k, interval '1 minute', p_question);
  select * into m from public.hub_messages where id = (j ->> 'message_id')::uuid;
  insert into public.hub_unanswered (id, cluster_id, unit_id, conversation_id, message_id, question_excerpt, topic_key)
  select v_q, v_q, c.unit_id, m.conversation_id, m.id, p_question, 'checkin_checkout' from public.hub_conversations c where c.id = m.conversation_id;
  insert into public.hub_messages (conversation_id, channel_id, direction, author, staff_id, kind, body, idempotency_key, status, sent_at)
  values (m.conversation_id, m.channel_id, 'out', 'staff', pg_temp._id('admin'), 'text', p_reply, 'rep:' || p_k, 'sent', now());
  perform pg_temp._save(p_k, public.hub_card_job_claim(3));
end $$;
select pg_temp._reply('d1', '+15550910011', 'متى موعد المغادرة؟', 'المغادرة الساعة 2 ظهرًا');
select pg_temp._save('d1f', public.hub_card_job_finish((pg_temp._j('d1') #>> '{jobs,0,job_id}')::uuid, '{"status": "decision", "decision": {"kind": "policy", "note": "check_out", "conflicts": []}, "models": []}'));
select pg_temp._reply('d2', '+15550910012', 'هل يمكن البقاء بعد موعد المغادرة؟', 'خلاص نخليك هالمرة');
select pg_temp._save('d2f', public.hub_card_job_finish((pg_temp._j('d2') #>> '{jobs,0,job_id}')::uuid, '{"status": "decision", "decision": {"kind": "one_off", "conflicts": []}, "models": []}'));
select pg_temp._as('admin');
select pg_temp._save('dl', public.hub_decisions_list());
select pg_temp._save('du', public.hub_unanswered_list('open'));
select pg_temp._root();
select pg_temp._check('D1 against the check-out time: nothing learned, «يحتاج قرارك» with the policy named', pg_temp._j('d1f') ->> 'status' = 'decision'
  and exists (select 1 from jsonb_array_elements(pg_temp._j('dl') -> 'rows') r where r ->> 'kind' = 'policy' and r ->> 'note' = 'check_out')
  and not exists (select 1 from public.hub_knowledge_cards where learn_kind = 'staff_reply'), left(pg_temp._j('dl')::text, 500));
select pg_temp._check('D2 one guest''s case: the same, with its own reason', pg_temp._j('d2f') ->> 'status' = 'decision'
  and exists (select 1 from jsonb_array_elements(pg_temp._j('dl') -> 'rows') r where r ->> 'kind' = 'one_off'));
select pg_temp._check('D3 the open question shows it too', exists (select 1 from jsonb_array_elements(pg_temp._j('du') -> 'rows') r where r #>> '{decision,kind}' = 'policy' and r #>> '{decision,note}' = 'check_out'),
  left(pg_temp._j('du')::text, 500));
select pg_temp._reply('d4', '+15550910013', 'متى موعد المغادرة عندكم؟', 'الساعة 12');
select pg_temp._save('d4f', public.hub_card_job_finish((pg_temp._j('d4') #>> '{jobs,0,job_id}')::uuid, '{"status": "decision", "decision": {"kind": "free text, never", "note": "Drop Table"}, "models": []}'));
select pg_temp._check('D4 an unknown reason is not stored', (select decision is null from public.hub_card_jobs where id = (pg_temp._j('d4') #>> '{jobs,0,job_id}')::uuid));

-- ═══ P ═══
select pg_temp._check('P1 the service role only', has_function_privilege('service_role', 'public.hub_card_job_finish(uuid, jsonb)', 'execute') and not has_function_privilege('authenticated', 'public.hub_card_job_finish(uuid, jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.hub_turn_queue(uuid, uuid)', 'execute') and not has_function_privilege('anon', 'public.hub_ingest_inbound(jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'internal.hub_control_event(text, jsonb)', 'execute'));

select n, test, ok, detail from _r order by ok, n;
rollback;
