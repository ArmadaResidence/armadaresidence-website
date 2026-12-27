-- Late guest messages (27 Dec 2026 — migration 20261227200000_guest_hub_late_messages; DECISIONS.md 2026-12-27 «Late messages,
-- and three follow-ups of the stall»). The cases of Ahmed's brief, one by one:
--   T — the threshold is the setting hub_late_minutes (15), read when the message is stored;
--   O — a batch of old messages in EVERY order (24 orders each), with a repeated delivery: no colleague's reply, a reply after
--       both, a reply between them, a reply before both — the same end whatever the order; WhatsApp and Instagram;
--   A — the assistant: never a turn for a late message (whoever asks), an on-time message answered as usual with the late ones
--       as history, a turn that waited out a stall handed over instead of answered;
--   B — an old booking button books nothing; an old «إلغاء» cancels nothing and stops the offers only for a guest without a
--       booking; an old opt-out word is honoured, unless the guest asked for the offers again after it;
--   G — ONE alert per unit for a batch, never per message; not sent once answered; one escalation; the next one 30 minutes later;
--   D — what ends the wait (a reply from the dashboard, «إعادة للمساعد», the close) and what does not (a failed reply); a
--       blocked guest never waits; the automatic closes leave it; the inbox, «الآن» and the badge count it;
--   P — nobody but the service role; the message log keeps its privacy.
-- Every phone is +1555… (fictional). ONE transaction, ROLLED BACK at the end. CI: .github/workflows/server-checks.yml.
begin;
set constraints all immediate;
create temp table _r (n serial primary key, test text, ok boolean, detail text);
create temp table _ids (k text primary key, id uuid);
create temp table _res (k text primary key, j jsonb);
create temp table _end (scenario text, channel text, perm text, f text);
grant all on _r, _ids, _res, _end to authenticated, anon, service_role;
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
insert into auth.users (id, email, aud, role) values (pg_temp._id('admin'), 'admin@sql-late.qa.invalid', 'authenticated', 'authenticated');
insert into public.staff (user_id, full_name, role, branch, active) values (pg_temp._id('admin'), 'QA late admin', 'admin', null, true);
insert into public.staff_permissions (user_id, section, level) values (pg_temp._id('admin'), 'inbox', 'edit'), (pg_temp._id('admin'), 'now', 'view'), (pg_temp._id('admin'), 'assistant', 'edit')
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

-- ═══ T — the threshold ═══
select pg_temp._save('t14', pg_temp._put('wa', '+15550900001', 'in', 't14', interval '14 minutes'));
select pg_temp._save('t16', pg_temp._put('wa', '+15550900002', 'in', 't16', interval '16 minutes'));
select pg_temp._check('T1 14 minutes: on time; 16 minutes: late', not (pg_temp._j('t14') ->> 'late')::boolean and (pg_temp._j('t16') ->> 'late')::boolean);
update public.settings set value = '30' where key = 'hub_late_minutes';
select pg_temp._save('t29', pg_temp._put('wa', '+15550900003', 'in', 't29', interval '29 minutes'));
select pg_temp._check('T2 the setting decides: 29 minutes is on time while it is 30', not (pg_temp._j('t29') ->> 'late')::boolean);
update public.settings set value = '15' where key = 'hub_late_minutes';
do $$ begin update public.settings set value = '4' where key = 'hub_late_minutes'; perform pg_temp._check('T3 from 5 minutes to a day, a whole number', false);
exception when others then perform pg_temp._check('T3 from 5 minutes to a day, a whole number', sqlstate = '22023', sqlerrm); end $$;
select pg_temp._check('T4 stored at its real time, marked, waiting for the team; the conversation''s own state and wait untouched',
  (select m.is_late and m.sent_at = now() - interval '16 minutes' from public.hub_messages m where m.provider_message_id = 't16')
  and (select c.state = 'new' and c.waiting_since is null and c.late_since = now() - interval '16 minutes' and internal.hub_is_waiting(c) from pg_temp._conv(pg_temp._j('t16')) c),
  (select row_to_json(c)::text from pg_temp._conv(pg_temp._j('t16')) c));
select pg_temp._check('T5 the on-time one: exactly as before', (select not m.is_late from public.hub_messages m where m.provider_message_id = 't14')
  and (select c.state = 'new' and c.waiting_since = now() - interval '14 minutes' and c.late_since is null and not internal.hub_is_waiting(c) from pg_temp._conv(pg_temp._j('t14')) c));

-- ═══ O — every order ═══
do $$
declare
  sc record; o record; ch text; ev text; who text; n integer := 0; j jsonb; v_conv uuid; v_kind text;
begin
  for sc in select * from (values
      -- scenario, the age of the colleague's reply (NULL = nobody replied)
      ('no reply', null::interval), ('a reply after both', interval '60 minutes'), ('a reply between them', interval '150 minutes'), ('a reply before both', interval '300 minutes')) x(k, e)
  loop
    foreach ch in array array['wa', 'ig'] loop
      for o in select array[a, b, c, d] as p from unnest(array['g1', 'g2', 'dup', 'echo']) a, unnest(array['g1', 'g2', 'dup', 'echo']) b, unnest(array['g1', 'g2', 'dup', 'echo']) c, unnest(array['g1', 'g2', 'dup', 'echo']) d
                where a not in (b, c, d) and b not in (c, d) and c <> d loop
        n := n + 1;
        who := case when ch = 'wa' then '+1555100' || lpad(n::text, 4, '0') else '92000000' || lpad(n::text, 8, '0') end;
        v_conv := null;
        foreach ev in array o.p loop
          continue when ev = 'echo' and sc.e is null;
          j := case ev when 'g1' then pg_temp._put(ch, who, 'in', 'o' || n || ':g1', interval '200 minutes', 'كم سعر الغرفة؟')
                       when 'dup' then pg_temp._put(ch, who, 'in', 'o' || n || ':g1', interval '200 minutes', 'كم سعر الغرفة؟')
                       when 'g2' then pg_temp._put(ch, who, 'in', 'o' || n || ':g2', interval '100 minutes', 'هل من رد؟')
                       else pg_temp._put(ch, who, 'echo', 'o' || n || ':e', sc.e, 'أهلًا بك، معك الاستقبال.') end;
          v_conv := coalesce(v_conv, (j ->> 'conversation_id')::uuid);
          if (j ->> 'stored')::boolean and ev <> 'echo' then perform public.hub_turn_queue((j ->> 'conversation_id')::uuid, (j ->> 'message_id')::uuid); end if;
        end loop;
        insert into _end select sc.k, ch, array_to_string(o.p, '>'), concat_ws(' · ', c.state, coalesce(c.owner_kind, 'nobody'), 'late ' || coalesce((extract(epoch from now() - c.late_since) / 60)::integer::text, 'none'),
              'wait ' || coalesce((extract(epoch from now() - c.waiting_since) / 60)::integer::text, 'none'), 'waiting ' || internal.hub_is_waiting(c),
              'staff ' || coalesce((extract(epoch from now() - c.last_staff_at) / 60)::integer::text, 'none'), 'active ' || coalesce((extract(epoch from now() - c.staff_active_at) / 60)::integer::text, 'none'),
              (select count(*) filter (where m.direction = 'in') || ' in ' || count(*) filter (where m.is_late) || ' late ' || count(*) filter (where m.author = 'phone') || ' phone' from public.hub_messages m where m.conversation_id = c.id),
              (select count(*) from public.hub_conversations x where x.guest_profile_id = c.guest_profile_id) || ' conversation', (select count(*) from public.hub_turns t where t.conversation_id = c.id) || ' turns',
              (select count(*) from public.hub_handoffs h where h.conversation_id = c.id) || ' alerts')
          from public.hub_conversations c where c.id = v_conv;
      end loop;
    end loop;
  end loop;
end $$;
select pg_temp._check('O1 192 batches: every scenario ends the same in its 24 orders, on WhatsApp and on Instagram', (select count(*) = 192 from _end)
  and (select count(*) = 8 from (select distinct scenario, channel, f from _end) x), (select string_agg(distinct scenario || '/' || channel || ': ' || f, ' | ') from _end));
select pg_temp._check('O2 nobody replied → the assistant keeps the conversation, the team has the wait since the first message',
  (select bool_and(f = 'new · nobody · late 200 · wait none · waiting true · staff none · active none · 2 in 2 late 0 phone · 1 conversation · 0 turns · 0 alerts') from _end where scenario = 'no reply'),
  (select min(f) from _end where scenario = 'no reply'));
select pg_temp._check('O3 a colleague replied after both → stored only: with the phone, nobody waits, no turn, no alert',
  (select bool_and(f = 'human · phone · late none · wait none · waiting false · staff 60 · active 60 · 2 in 2 late 1 phone · 1 conversation · 0 turns · 0 alerts') from _end where scenario = 'a reply after both'),
  (select min(f) from _end where scenario = 'a reply after both'));
select pg_temp._check('O4 a reply between them → only the second one waits',
  (select bool_and(f = 'human · phone · late 100 · wait none · waiting true · staff 150 · active 150 · 2 in 2 late 1 phone · 1 conversation · 0 turns · 0 alerts') from _end where scenario = 'a reply between them'),
  (select min(f) from _end where scenario = 'a reply between them'));
select pg_temp._check('O5 a reply before both answers neither',
  (select bool_and(f = 'human · phone · late 200 · wait none · waiting true · staff 300 · active 300 · 2 in 2 late 1 phone · 1 conversation · 0 turns · 0 alerts') from _end where scenario = 'a reply before both'),
  (select min(f) from _end where scenario = 'a reply before both'));
-- the colleague's conversation was already closed when the guest's message reached us
select pg_temp._save('oc1', pg_temp._put('wa', '+15550900010', 'echo', 'oc1', interval '60 minutes', 'أهلًا بك'));
update public.hub_conversations set state = 'closed', closed_at = now() where id = (pg_temp._j('oc1') ->> 'conversation_id')::uuid;
select pg_temp._save('oc2', pg_temp._put('wa', '+15550900010', 'in', 'oc2', interval '90 minutes'));
select pg_temp._save('oc3', pg_temp._put('wa', '+15550900010', 'in', 'oc3', interval '30 minutes'));
select pg_temp._check('O6 already answered in a closed conversation → stored there, it stays closed; one nobody answered → a new one that waits',
  pg_temp._j('oc2') ->> 'conversation_id' = pg_temp._j('oc1') ->> 'conversation_id' and (select c.state = 'closed' and c.late_since is null from pg_temp._conv(pg_temp._j('oc2')) c)
  and pg_temp._j('oc3') ->> 'conversation_id' <> pg_temp._j('oc1') ->> 'conversation_id' and (select c.late_since is not null from pg_temp._conv(pg_temp._j('oc3')) c));
-- a colleague's reply in the same second as the guest's message is no answer; the number's automatic greeting neither
insert into public.hub_phone_auto_texts (channel_id, body) select pg_temp._id('ch_airport-road'), internal.hub_auto_text('مرحبًا بك في أرمادا ريزيدنس، سنرد عليك قريبًا.');
select pg_temp._save('oa1', pg_temp._put('wa', '+15550900011', 'in', 'oa1', interval '60 minutes'));
select pg_temp._save('oa2', pg_temp._put('wa', '+15550900011', 'echo', 'oa2', interval '50 minutes', 'مرحبًا بك في أرمادا ريزيدنس، سنرد عليك قريبًا.'));
select pg_temp._check('O7 the number''s automatic text is no colleague''s reply: still waiting, the conversation not taken over',
  (pg_temp._j('oa2') ->> 'auto')::boolean and (select c.state = 'new' and c.late_since is not null from pg_temp._conv(pg_temp._j('oa1')) c));

-- ═══ A — the assistant ═══
select pg_temp._save('a1', pg_temp._put('wa', '+15550900020', 'in', 'a1', interval '120 minutes', 'كم سعر الغرفة؟'));
select pg_temp._save('aq1', public.hub_turn_queue((pg_temp._j('a1') ->> 'conversation_id')::uuid, (pg_temp._j('a1') ->> 'message_id')::uuid));
select pg_temp._save('a2', pg_temp._put('wa', '+15550900020', 'in', 'a2', interval '0', 'هل يوجد موقف سيارات؟'));
select pg_temp._save('aq2', public.hub_turn_queue((pg_temp._j('a2') ->> 'conversation_id')::uuid, (pg_temp._j('a2') ->> 'message_id')::uuid));
select pg_temp._save('a3', pg_temp._put('wa', '+15550900020', 'in', 'a3', interval '40 minutes', 'ومتى الإفطار؟'));
select pg_temp._save('aq3', public.hub_turn_queue((pg_temp._j('a3') ->> 'conversation_id')::uuid, (pg_temp._j('a3') ->> 'message_id')::uuid));
update public.hub_turns set due_at = now() - interval '1 second' where conversation_id = (pg_temp._j('a1') ->> 'conversation_id')::uuid;
select pg_temp._save('ac', public.hub_turn_claim((pg_temp._j('aq2') ->> 'turn_id')::uuid));
select pg_temp._check('A1 a late message: no turn; one that arrives while the assistant is about to answer does not join it',
  pg_temp._j('aq1') = '{"queued": false, "reason": "late"}'::jsonb and pg_temp._j('aq3') ->> 'reason' = 'late' and (pg_temp._j('aq2') ->> 'queued')::boolean);
select pg_temp._check('A2 the on-time message is answered as usual, alone; the late ones are its history, in their real order',
  (pg_temp._j('ac') ->> 'claimed')::boolean and jsonb_array_length(pg_temp._j('ac') -> 'messages') = 1 and pg_temp._j('ac') -> 'messages' -> 0 ->> 'body' = 'هل يوجد موقف سيارات؟'
  and (select array_agg(h ->> 'body' order by i) = array['كم سعر الغرفة؟', 'ومتى الإفطار؟'] from jsonb_array_elements(pg_temp._j('ac') -> 'history') with ordinality x(h, i)), (pg_temp._j('ac') -> 'history')::text);
select pg_temp._check('A3 … and the team keeps the wait of the late ones', (select c.late_since = now() - interval '120 minutes' and internal.hub_is_waiting(c) from pg_temp._conv(pg_temp._j('a1')) c));
select pg_temp._save('aw', pg_temp._put('wa', '+15550900021', 'in', 'aw', interval '1 minute', 'أين الفرع؟'));
select pg_temp._save('awq', public.hub_turn_queue((pg_temp._j('aw') ->> 'conversation_id')::uuid, (pg_temp._j('aw') ->> 'message_id')::uuid));
update public.hub_messages set sent_at = now() - interval '3 hours', created_at = now() - interval '3 hours' where provider_message_id = 'aw';
update public.hub_turns set due_at = now() - interval '3 hours', standby_until = null where id = (pg_temp._j('awq') ->> 'turn_id')::uuid;
select pg_temp._save('awc', public.hub_turn_claim((pg_temp._j('awq') ->> 'turn_id')::uuid));
select pg_temp._check('A4 a turn that waited out a stall is not answered 3 hours later: skipped, its message late, the team has it',
  pg_temp._j('awc') ->> 'reason' = 'late' and (select status = 'skipped' and error = 'late' from public.hub_turns where id = (pg_temp._j('awq') ->> 'turn_id')::uuid)
  and (select is_late from public.hub_messages where provider_message_id = 'aw') and (select c.late_since is not null from pg_temp._conv(pg_temp._j('aw')) c), pg_temp._j('awc')::text);
-- a pending turn of «وضع الاستعداد» (30 minutes) is no stall
select pg_temp._save('as', pg_temp._put('wa', '+15550900022', 'in', 'as', interval '1 minute', 'أين الفرع؟'));
select pg_temp._save('asq', public.hub_turn_queue((pg_temp._j('as') ->> 'conversation_id')::uuid, (pg_temp._j('as') ->> 'message_id')::uuid));
update public.hub_messages set sent_at = now() - interval '30 minutes', created_at = now() - interval '30 minutes' where provider_message_id = 'as';
update public.hub_turns set due_at = now(), standby_until = now(), standby_reason = 'waiting' where id = (pg_temp._j('asq') ->> 'turn_id')::uuid;
select pg_temp._check('A5 a turn that waited its 30 minutes of «وضع الاستعداد» is answered', (public.hub_turn_claim((pg_temp._j('asq') ->> 'turn_id')::uuid) ->> 'claimed')::boolean);
-- a delivery that stored the message and died: the next one, after the minutes, finds it unhandled
select pg_temp._save('af', pg_temp._put('wa', '+15550900023', 'in', 'af', interval '1 minute'));
update public.hub_messages set sent_at = now() - interval '40 minutes' where provider_message_id = 'af';
select pg_temp._save('aff', public.hub_ingest_found('whatsapp', pg_temp._addr('airport-road'), 'af'));
select pg_temp._check('A6 stored on time but found unhandled 40 minutes later → late, for the team', (pg_temp._j('aff') ->> 'late')::boolean and (select c.late_since is not null from pg_temp._conv(pg_temp._j('af')) c));
select pg_temp._save('ag', pg_temp._put('wa', '+15550900024', 'in', 'ag', interval '1 minute'));
select public.hub_inbound_claim((pg_temp._j('ag') ->> 'message_id')::uuid);
update public.hub_messages set sent_at = now() - interval '40 minutes' where provider_message_id = 'ag';
select pg_temp._check('A7 … but not one a delivery already handled', not (public.hub_ingest_found('whatsapp', pg_temp._addr('airport-road'), 'ag') ->> 'late')::boolean);

-- ═══ B — old buttons and words ═══
select pg_temp._save('b0', pg_temp._put('wa', '+15550900030', 'in', 'b0', interval '0', 'أبغى أحجز'));
insert into public.hub_drafts (conversation_id, kind, status, version, fields, quote, is_test) values ((pg_temp._j('b0') ->> 'conversation_id')::uuid, 'stay', 'open', 2, '{"adults": 2}', '{"total": 400}', false);
insert into _ids select 'draft', id from public.hub_drafts where conversation_id = (pg_temp._j('b0') ->> 'conversation_id')::uuid;
create temp table _before as select (select count(*) from public.reservations) as r, (select count(*) from public.hub_drafts where status <> 'open') as d, (select count(*) from public.hub_turns) as t;
select pg_temp._save('b1', pg_temp._put('wa', '+15550900030', 'in', 'b1', interval '5 hours', 'تأكيد الحجز', 'interactive', jsonb_build_object('button_id', 'hub:confirm:' || pg_temp._id('draft') || ':2', 'button_title', 'تأكيد الحجز')));
select public.hub_turn_queue((pg_temp._j('b1') ->> 'conversation_id')::uuid, (pg_temp._j('b1') ->> 'message_id')::uuid);
select pg_temp._check('B1 an old tap on «تأكيد الحجز»: no booking, the draft as it was, no turn; the team has it',
  (select r = (select count(*) from public.reservations) and d = (select count(*) from public.hub_drafts where status <> 'open') and t = (select count(*) from public.hub_turns) from _before)
  and (select c.late_since is not null from pg_temp._conv(pg_temp._j('b1')) c) and (select status = 'open' and version = 2 from public.hub_drafts where id = pg_temp._id('draft')));
select pg_temp._save('b2', pg_temp._put('wa', '+15550900031', 'in', 'b2', interval '5 hours', 'سأغادر في موعدي', 'button_reply', '{"button_id": "hubo:leave:x"}'));
select pg_temp._check('B2 an old «سأغادر في موعدي» asks nothing of anybody', (select c.late_since is null and not internal.hub_is_waiting(c) from pg_temp._conv(pg_temp._j('b2')) c));
create function pg_temp._booking(p_phone text, p_status text) returns uuid language plpgsql as $$
declare v uuid;
begin
  insert into public.reservations (ref, branch, room_type_id, status, guest_name, phone, check_in, check_out, adults, children, breakfast, total, is_test, created_at, cancelled_at, cancel_reason_code)
  select 'AR-20991231-' || upper(substr(md5(random()::text), 1, 4)), 'airport-road', rt.id, p_status::public.reservation_status, 'ضيف تجربة', p_phone, internal.riyadh_today() + 3, internal.riyadh_today() + 5, 2, 0, 'without', 400, false, now() - interval '2 days',
         case when p_status = 'cancelled' then now() - interval '1 hour' end, case when p_status = 'cancelled' then 'guest_request' end
    from public.room_types rt where rt.branch = 'airport-road' order by rt.slug limit 1
  returning id into v;
  return v;
end $$;
insert into _ids select 'res', pg_temp._booking('+15550900032', 'request');
insert into _ids select 'res2', pg_temp._booking('+15550900033', 'cancelled');
select pg_temp._save('b3', pg_temp._put('wa', '+15550900032', 'in', 'b3', interval '5 hours', 'إلغاء'));
select pg_temp._save('bo3', public.hub_late_optout('+15550900032', now() - interval '5 hours', true, false, (pg_temp._j('b3') ->> 'message_id')::uuid));
select pg_temp._save('b4', pg_temp._put('wa', '+15550900033', 'in', 'b4', interval '5 hours', 'إلغاء'));
select pg_temp._save('bo4', public.hub_late_optout('+15550900033', now() - interval '5 hours', true, false, (pg_temp._j('b4') ->> 'message_id')::uuid));
select pg_temp._save('b5', pg_temp._put('wa', '+15550900034', 'in', 'b5', interval '5 hours', 'إلغاء'));
select pg_temp._save('bo5', public.hub_late_optout('+15550900034', now() - interval '5 hours', true, false, (pg_temp._j('b5') ->> 'message_id')::uuid));
select pg_temp._check('B3 an old «إلغاء» of a guest with a booking: the booking stands, the offers stand, no question; the team has it',
  pg_temp._j('bo3') = '{"honoured": false, "reason": "booking"}'::jsonb and (select status = 'request' from public.reservations where id = pg_temp._id('res'))
  and (select wa_opt_out_at is null and marketing_hold_at is null and cancel_word_pending_at is null from public.guest_profiles where phone = '+15550900032' and not is_test)
  and (select c.late_since is not null from pg_temp._conv(pg_temp._j('b3')) c), pg_temp._j('bo3')::text);
select pg_temp._check('B4 … whose booking was cancelled after they wrote it: the same (it was about the booking)',
  pg_temp._j('bo4') ->> 'reason' = 'booking' and (select c.late_since is not null from pg_temp._conv(pg_temp._j('b4')) c));
select pg_temp._check('B5 an old «إلغاء» of a guest without a booking is an opt-out: honoured, and nothing waits',
  (pg_temp._j('bo5') ->> 'honoured')::boolean and (select wa_opt_out_at is not null from public.guest_profiles where phone = '+15550900034' and not is_test)
  and (select c.late_since is null and not internal.hub_is_waiting(c) from pg_temp._conv(pg_temp._j('b5')) c), pg_temp._j('bo5')::text);
select pg_temp._save('b6', pg_temp._put('wa', '+15550900032', 'in', 'b6', interval '4 hours', 'إلغاء الاشتراك'));
select pg_temp._save('bo6', public.hub_late_optout('+15550900032', now() - interval '4 hours', false, false, (pg_temp._j('b6') ->> 'message_id')::uuid));
select pg_temp._check('B6 «إلغاء الاشتراك» is honoured for everybody, a booking or not; the earlier question still waits',
  (pg_temp._j('bo6') ->> 'honoured')::boolean and (select wa_opt_out_at is not null from public.guest_profiles where phone = '+15550900032' and not is_test)
  and (select status = 'request' from public.reservations where id = pg_temp._id('res')) and (select c.late_since = now() - interval '5 hours' from pg_temp._conv(pg_temp._j('b6')) c));
insert into public.guest_profiles (phone, is_test, consent, consent_at) values ('+15550900035', false, 'granted', now() - interval '1 hour');
select pg_temp._save('bo7', public.hub_late_optout('+15550900035', now() - interval '4 hours', false, false, null));
select pg_temp._check('B7 … unless the guest asked for the offers again after writing it', pg_temp._j('bo7') ->> 'reason' = 'later_consent'
  and (select wa_opt_out_at is null from public.guest_profiles where phone = '+15550900035'), pg_temp._j('bo7')::text);

-- ═══ G — one alert for a batch (Shafa Road has nobody; Airport Road a colleague on shift) ═══
update public.hub_conversations set late_since = null, late_at = null where late_since is not null; -- the cases above are done
delete from public.hub_staff_sends where id is not null;
update public.hub_conversations set late_handoff_id = null where late_handoff_id is not null; -- a database an earlier run left alerts in
delete from public.hub_handoffs where reason = 'late_messages';
do $$ begin
  for i in 1..7 loop
    perform pg_temp._save('g' || i, pg_temp._put('wa', '+155509010' || lpad(i::text, 2, '0'), 'in', 'g' || i || 'a', make_interval(mins => 60 * i), 'سؤال'));
    perform pg_temp._put('wa', '+155509010' || lpad(i::text, 2, '0'), 'in', 'g' || i || 'b', make_interval(mins => 60 * i - 5), 'سؤال آخر');
  end loop;
end $$;
select pg_temp._put('wa', '+15550901007', 'echo', 'g7e', interval '30 minutes', 'أهلًا بك');
select pg_temp._check('G1 not at once: the batch is still arriving', internal.hub_late_alerts(now()) = 0);
select pg_temp._save('ga2', to_jsonb(internal.hub_late_alerts(now() + interval '2 minutes')));
select pg_temp._check('G2 quiet for 2 minutes → ONE alert for 12 messages of 6 conversations (the answered one is not among them)', pg_temp._j('ga2') = '1'
  and (select count(*) = 1 from public.hub_staff_sends) and (select count(*) = 6 from public.hub_conversations where late_handoff_id is not null and late_since is not null));
insert into _ids select 'h1', id from public.hub_handoffs where reason = 'late_messages' and closed_at is null order by created_at limit 1;
select pg_temp._check('G3 … to the colleague on shift, with the count, on the oldest one', (select h.extra and h.branch_slug = 'airport-road' and h.summary = '6 محادثات وصلت رسائلها متأخرة وتنتظر الرد، وهذه الأقدم'
     and h.conversation_id = (pg_temp._j('g6') ->> 'conversation_id')::uuid from public.hub_handoffs h where h.id = pg_temp._id('h1'))
  and (select s.slot_id = (select id from public.hub_staff_slots where branch_slug = 'airport-road' and position = 1) and s.template = 'hub_staff_alert' from public.hub_staff_sends s),
  (select summary from public.hub_handoffs where id = pg_temp._id('h1')));
select pg_temp._check('G4 the next runs send nothing more', internal.hub_late_alerts(now() + interval '4 minutes') = 0 and internal.hub_late_alerts(now() + interval '6 minutes') = 0 and (select count(*) = 1 from public.hub_staff_sends));
select pg_temp._put('wa', '+15550901008', 'in', 'g8', interval '90 minutes', 'سؤال');
select pg_temp._save('ga5a', to_jsonb(internal.hub_late_alerts(now() + interval '20 minutes')));
select pg_temp._save('ga5b', to_jsonb(internal.hub_late_alerts(now() + interval '31 minutes')));
select pg_temp._check('G5 another late one 5 minutes later waits for the next summary: 30 minutes apart at least', pg_temp._j('ga5a') = '0' and pg_temp._j('ga5b') = '1'
  and (select summary = 'رسالة وصلت متأخرة وتنتظر الرد' from public.hub_handoffs where reason = 'late_messages' and id <> pg_temp._id('h1')));
select pg_temp._check('G6 nobody opened it: ONE escalation through the usual chain (no manager here → the system admin''s digest)',
  (select escalated_at is not null and escalation_route = 'admin' from public.hub_handoffs where id = pg_temp._id('h1')) and (select count(*) = 1 from public.hub_alerts where kind = 'escalation_admin' and payload ->> 'handoff_id' = pg_temp._id('h1')::text));
do $$ begin
  for i in 1..6 loop perform pg_temp._put('wa', '+155509010' || lpad(i::text, 2, '0'), 'echo', 'g' || i || 'e', interval '20 minutes', 'أهلًا بك'); end loop;
end $$;
select internal.hub_late_alerts(now() + interval '32 minutes');
select pg_temp._check('G7 all six answered → the batch is closed, and an alert not sent yet is not sent', (select closed_at is not null from public.hub_handoffs where id = pg_temp._id('h1'))
  and jsonb_array_length((select coalesce(jsonb_agg(x), '[]') from jsonb_array_elements(public.hub_staff_sends_claim()) x where x -> 'handoff' ->> 'summary' like '6 %')) = 0);
select pg_temp._check('G8 the wording by the count', internal.hub_late_summary(1) = 'رسالة وصلت متأخرة وتنتظر الرد' and internal.hub_late_summary(2) like 'محادثتان %' and internal.hub_late_summary(3) like '3 محادثات %'
  and internal.hub_late_summary(10) like '10 محادثات %' and internal.hub_late_summary(11) like '11 محادثة %' and char_length(internal.hub_late_summary(100000)) <= 120);
select pg_temp._save('gs', pg_temp._put('wa', '+15550901050', 'in', 'gs', interval '90 minutes', 'سؤال', 'text', '{}', 'shafa-road'));
select pg_temp._save('ga9', to_jsonb(internal.hub_late_alerts(now() + interval '35 minutes')));
select pg_temp._check('G9 each unit its own: Shafa Road''s summary does not wait for Airport Road''s', pg_temp._j('ga9') = '1'
  and (select count(*) = 1 from public.hub_handoffs where reason = 'late_messages' and branch_slug = 'shafa-road'));
select pg_temp._check('G10 none of it is a hand-off of the daily report (extra), and no waiting email', not exists (select 1 from public.hub_handoffs where reason = 'late_messages' and not extra));

-- ═══ D — what ends the wait ═══
select pg_temp._save('d1', pg_temp._put('wa', '+15550902001', 'in', 'd1', interval '60 minutes'));
select pg_temp._as('admin');
select pg_temp._save('dl', public.hub_inbox_list('{"tab": "waiting", "limit": 200}'::jsonb));
select pg_temp._save('dt', public.hub_thread((pg_temp._j('d1') ->> 'conversation_id')::uuid));
select pg_temp._save('dn', public.hub_now('airport-road'));
select pg_temp._save('db', to_jsonb(public.hub_inbox_badge()));
select pg_temp._save('ds', public.hub_send_begin((pg_temp._j('d1') ->> 'conversation_id')::uuid, 'text', 'أهلًا بك، كيف نساعدك؟', gen_random_uuid()));
select pg_temp._root();
select pg_temp._check('D1 «المحادثات»: in «بانتظار موظف» with the late wait, and the message marked with when it reached us',
  (select count(*) = 1 from jsonb_array_elements(pg_temp._j('dl') -> 'rows') r where r ->> 'id' = pg_temp._j('d1') ->> 'conversation_id' and r ->> 'late_since' is not null)
  and pg_temp._j('dt') -> 'conversation' ->> 'late_since' is not null
  and (select bool_and((m ->> 'late')::boolean and m ->> 'stored_at' is not null and (m ->> 'sent_at')::timestamptz = now() - interval '60 minutes') from jsonb_array_elements(pg_temp._j('dt') -> 'messages') m where m ->> 'direction' = 'in'),
  left(pg_temp._j('dt')::text, 300));
select pg_temp._check('D2 «الآن» and the badge count it', (select (u ->> 'waiting')::integer >= 1 and (u ->> 'longest_wait_min')::integer >= 59 from jsonb_array_elements(pg_temp._j('dn') -> 'units') u where u ->> 'key' = 'airport-road')
  and (pg_temp._j('db') #>> '{}')::integer >= 1, (pg_temp._j('dn') -> 'units')::text);
select pg_temp._check('D3 a reply from the dashboard still on its way does not end the wait', (select c.late_since is not null from pg_temp._conv(pg_temp._j('d1')) c));
select public.hub_send_finish((pg_temp._j('ds') -> 'messages' -> 0 ->> 'id')::uuid, 'failed', null, '131047');
select pg_temp._check('D4 … nor one that failed', (select c.late_since is not null from pg_temp._conv(pg_temp._j('d1')) c));
update public.hub_messages set status = 'queued', error_code = null where id = (pg_temp._j('ds') -> 'messages' -> 0 ->> 'id')::uuid;
select public.hub_send_finish((pg_temp._j('ds') -> 'messages' -> 0 ->> 'id')::uuid, 'accepted', 'yc-d1', null);
select pg_temp._check('D5 … sent: it does', (select c.late_since is null and c.late_at is null and not internal.hub_is_waiting(c) from pg_temp._conv(pg_temp._j('d1')) c), (select row_to_json(c)::text from pg_temp._conv(pg_temp._j('d1')) c));
select pg_temp._save('d6', pg_temp._put('wa', '+15550902002', 'in', 'd6', interval '60 minutes'));
select pg_temp._as('admin');
select public.hub_take_over((pg_temp._j('d6') ->> 'conversation_id')::uuid);
select pg_temp._save('dr', public.hub_release((pg_temp._j('d6') ->> 'conversation_id')::uuid));
select pg_temp._root();
select pg_temp._check('D6 «إعادة للمساعد»: a colleague saw it, the wait ends', (select c.late_since is null and c.state <> 'human' from pg_temp._conv(pg_temp._j('d6')) c), pg_temp._j('dr')::text);
select pg_temp._save('d7', pg_temp._put('wa', '+15550902003', 'in', 'd7', interval '60 minutes'));
select pg_temp._as('admin');
select public.hub_close((pg_temp._j('d7') ->> 'conversation_id')::uuid);
select pg_temp._root();
select pg_temp._check('D7 the close too', (select c.late_since is null and c.state = 'closed' from pg_temp._conv(pg_temp._j('d7')) c));
insert into public.guest_profiles (phone, is_test, hub_blocked_at) values ('+15550902004', false, now());
select pg_temp._save('d8', pg_temp._put('wa', '+15550902004', 'in', 'd8', interval '60 minutes'));
select pg_temp._check('D8 a blocked number never waits', (select c.late_since is null from pg_temp._conv(pg_temp._j('d8')) c));
select pg_temp._save('d9', pg_temp._put('wa', '+15550902005', 'in', 'd9', interval '60 minutes'));
update public.hub_conversations set created_at = now() - interval '90 days', last_guest_at = now() - interval '90 days' where id = (pg_temp._j('d9') ->> 'conversation_id')::uuid;
select public.hub_inbox_tick(now());
select pg_temp._check('D9 the automatic closes leave a conversation with a late message nobody answered', (select c.state <> 'closed' and c.late_since is not null from pg_temp._conv(pg_temp._j('d9')) c));
select pg_temp._save('d10', pg_temp._put('ig', '9300000000000001', 'in', 'd10', interval '60 minutes'));
select public.hub_social_unsend(jsonb_build_object('kind', 'instagram', 'channel', '17800000000000001', 'user', '9300000000000001', 'provider_id', 'd10', 'at', now()));
select pg_temp._check('D10 the guest unsent it: nothing waits', (select c.late_since is null from pg_temp._conv(pg_temp._j('d10')) c), (select payload::text from public.hub_messages where provider_message_id = 'd10'));
-- Meta delivers again what was not stored: the unsend may be stored before the message it is about
select pg_temp._save('d14u', public.hub_social_unsend(jsonb_build_object('kind', 'instagram', 'channel', '17800000000000001', 'user', '9300000000000014', 'provider_id', 'd14', 'at', now())));
select pg_temp._save('d14', pg_temp._put('ig', '9300000000000014', 'in', 'd14', interval '1 minute', 'رسالة سُحبت'));
select pg_temp._save('d14q', public.hub_turn_queue((pg_temp._j('d14') ->> 'conversation_id')::uuid, (pg_temp._j('d14') ->> 'message_id')::uuid));
select pg_temp._check('D14 an unsend that reached us first: the message is stored without its words, nobody waits, no turn',
  not coalesce((pg_temp._j('d14u') ->> 'found')::boolean, false) and (pg_temp._j('d14') ->> 'unsent')::boolean and not (pg_temp._j('d14q') ->> 'queued')::boolean
  and (select body is null and payload ? 'unsent_at' from public.hub_messages where provider_message_id = 'd14') and (select c.waiting_since is null and c.late_since is null from pg_temp._conv(pg_temp._j('d14')) c),
  jsonb_build_object('u', pg_temp._j('d14u'), 'm', pg_temp._j('d14'), 'q', pg_temp._j('d14q'), 'c', (select row_to_json(c) from pg_temp._conv(pg_temp._j('d14')) c))::text);
select pg_temp._save('d15', to_jsonb(public.hub_social_name_set(jsonb_build_object('kind', 'instagram', 'channel', '17800000000000001', 'user', '9300000000000014', 'name', 'QA Name', 'username', 'qa_name'))));
select pg_temp._save('d15b', to_jsonb(public.hub_social_name_set(jsonb_build_object('kind', 'instagram', 'channel', '17800000000000001', 'user', '9300000000009999', 'name', 'Nobody'))));
select pg_temp._check('D15 the guest''s name, learned after the message is stored; nobody else''s', pg_temp._j('d15') = 'true'::jsonb and pg_temp._j('d15b') = 'false'::jsonb
  and (select display_name = 'QA Name' and username = 'qa_name' from public.hub_social_identities where user_id = '9300000000000014') and (select count(*) = 1 from public.guest_profiles where wa_profile_name = 'QA Name'));
alter table public.hub_units disable trigger user;
update public.hub_units set social_mode = 'test' where key = 'social';
alter table public.hub_units enable trigger user;
select pg_temp._save('d11', pg_temp._put('ig', '9300000000000002', 'in', 'd11', interval '60 minutes'));
select pg_temp._check('D11 «حسابات التجربة فقط»: a real account''s late message is recorded only, as today', (select c.state = 'human' and c.human_reason = 'social_record_only' and c.late_since is null and not internal.hub_is_waiting(c) from pg_temp._conv(pg_temp._j('d11')) c),
  (select row_to_json(c)::text from pg_temp._conv(pg_temp._j('d11')) c));
-- a late reply from the phone in a conversation that went on since
select pg_temp._save('d12', pg_temp._put('wa', '+15550902006', 'in', 'd12', interval '1 minute', 'سؤال جديد'));
select pg_temp._save('d12e', pg_temp._put('wa', '+15550902006', 'echo', 'd12e', interval '60 minutes', 'أهلًا بك'));
select pg_temp._check('D12 a colleague''s reply of an hour ago does not take over a conversation that went on since', (pg_temp._j('d12e') ->> 'late')::boolean
  and (select c.state = 'new' and c.owner_kind is null and c.waiting_since = now() - interval '1 minute' and c.last_staff_at = now() - interval '60 minutes' from pg_temp._conv(pg_temp._j('d12')) c), (select row_to_json(c)::text from pg_temp._conv(pg_temp._j('d12')) c));
select pg_temp._save('d13', pg_temp._put('wa', '+15550902007', 'in', 'd13', interval '1 minute', 'سؤال'));
select pg_temp._save('d13e', pg_temp._put('wa', '+15550902007', 'echo', 'd13e', interval '0', 'أهلًا بك'));
select pg_temp._check('D13 an on-time reply from the phone: exactly as before', (select c.state = 'human' and c.owner_kind = 'phone' and c.waiting_since is null and c.staff_active_at = now() from pg_temp._conv(pg_temp._j('d13')) c));

-- ═══ P ═══
select pg_temp._check('P1 the service role only', has_function_privilege('service_role', 'public.hub_late_optout(text, timestamptz, boolean, boolean, uuid)', 'execute')
  and not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'internal') and p.proname like 'hub\_late\_%'
                    and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))));
select pg_temp._check('P2 the alert holds a count, never a guest''s word', not exists (select 1 from public.hub_handoffs where reason = 'late_messages' and summary ~ '(سؤال|سعر)'));

select n, test, ok, detail from _r order by ok, n;
rollback;
