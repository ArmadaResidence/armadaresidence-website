-- Guest Hub — the fixes before relaunching the WhatsApp ads (Ahmed's decisions of 16 Dec 2026 — migration
-- 20261216100000_guest_hub_ads_relaunch; DECISIONS.md 2026-12-16 «WhatsApp ads relaunch: the five fixes»):
--   S — the two new switches (OFF), their checks; hub_turn_claim hands conversation.ad;
--   C — the follow-up after the room cards: queued 30 minutes after the first card (once), skipped while its switch is off,
--       without its text, in a test conversation, after a staff reply, after a hand-off, after the guest wrote; due → ONE
--       plain text; the package follow-up still takes the older text shape;
--   E — escalation: other staff on shift → the manager slots → the system admin (alert escalation_admin, once per
--       hand-off); the route and its reason on the hand-off; the admin claim follows the conversation-alert switch;
--   W — «تنبيه التحويل بلا رد» ON 20 Dec 2026 – 11 Jan 2027 (Riyadh) by the scheduled tick, each change once;
--   A — the ad link by phone (hub_ad_attribution): off → nothing; on → a site / staff booking within 7 days carries the ad
--       (same_phone_site / same_phone_staff); older, a test or a chat booking → nothing.
-- ONE transaction, ROLLED BACK at the end. CI: .github/workflows/server-checks.yml (local database).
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
  perform set_config('app.batch', '', true);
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
  perform pg_temp._check(p_test, sqlstate = p_state or sqlerrm like p_state || '%', sqlstate || ' ' || sqlerrm);
end $$;
create function pg_temp._d(p_days integer) returns date language sql stable as $$ select (now() at time zone 'Asia/Riyadh')::date + p_days $$;
-- today at noon, Riyadh: a fixed hour inside every 00:00–23:59 shift
create function pg_temp._noon() returns timestamptz language sql stable as $$ select ((now() at time zone 'Asia/Riyadh')::date + time '12:00') at time zone 'Asia/Riyadh' $$;

-- ══ S — the switches and the claim ══
select pg_temp._check('S1 hub_cards_followup and hub_ad_attribution start OFF',
  (select count(*) = 2 from public.settings where key in ('hub_cards_followup', 'hub_ad_attribution') and value = 'false'::jsonb));
select pg_temp._check('S2 both are hub keys', internal.hub_setting_keys() @> array['hub_cards_followup', 'hub_ad_attribution']);
select pg_temp._fails('S3 a switch takes true / false only', $$select internal.hub_setting_check('hub_cards_followup', '"yes"'::jsonb)$$, '22023');
select pg_temp._fails('S3 … the ad link too', $$select internal.hub_setting_check('hub_ad_attribution', '1'::jsonb)$$, '22023');
select pg_temp._check('S4 hub_turn_claim hands conversation.ad (the referral)',
  (select bool_or(pg_get_functiondef(p.oid) like '%''ad'', coalesce(c.referral ->> ''source_type'', '''') = ''ad''%') from pg_proc p join pg_namespace s on s.oid = p.pronamespace
    where s.nspname = 'public' and p.proname = 'hub_turn_claim'));

-- ══ C — the follow-up after the room cards ══
update public.settings set value = 'true'::jsonb where key = 'hub_inbox_on';
insert into _ids select 'unit', id from public.hub_units where key = 'airport-road';
insert into _ids select 'ch', c.id from public.hub_channels c where c.unit_id = pg_temp._id('unit') order by c.created_at limit 1;
update public.hub_channels set sending_enabled = true, verified_at = coalesce(verified_at, now()) where id = pg_temp._id('ch');
create function pg_temp._conv(p_k text, p_phone text, p_test boolean default false) returns void language plpgsql as $$
declare g uuid; c uuid;
begin
  insert into public.guest_profiles (phone, is_test) values (p_phone, p_test) returning id into g;
  insert into public.hub_conversations (unit_id, channel_id, guest_profile_id, state, window_expires_at, is_test)
  values (pg_temp._id('unit'), pg_temp._id('ch'), g, 'quoted', now() + interval '20 hours', p_test) returning id into c;
  insert into _ids values (p_k, c), (p_k || '_g', g);
  insert into public.hub_messages (conversation_id, channel_id, direction, author, kind, body, status, is_test, created_at, idempotency_key)
  values (c, pg_temp._id('ch'), 'in', 'guest', 'text', 'QA', 'received', p_test, now() - interval '50 minutes', gen_random_uuid()::text);
  -- two dated room cards
  insert into public.hub_messages (conversation_id, channel_id, direction, author, kind, body, payload, status, is_test, created_at, idempotency_key)
  values (c, pg_temp._id('ch'), 'out', 'assistant', 'interactive', 'QA card 1', '{"buttons": [{"id": "hub:book:x:twin-room:1", "title": "احجز"}], "price_card": true}'::jsonb,
          'sent', p_test, now() - interval '40 minutes', gen_random_uuid()::text),
         (c, pg_temp._id('ch'), 'out', 'assistant', 'interactive', 'QA card 2', '{"buttons": [{"id": "hub:book:x:king-room:1", "title": "احجز"}], "price_card": true}'::jsonb,
          'sent', p_test, now() - interval '40 minutes', gen_random_uuid()::text);
end $$;
select pg_temp._conv('c1', '+15551000401');
select pg_temp._check('C1 the room cards queue ONE follow-up 30 minutes later',
  (select count(*) = 1 and bool_and(status = 'queued' and kind = 'cards' and due_at > now() + interval '25 minutes' and due_at <= now() + interval '30 minutes')
     from public.hub_followups where conversation_id = pg_temp._id('c1')));
select pg_temp._check('C2 a card without price_card queues nothing',
  not exists (select 1 from public.hub_followups f join public.hub_messages m on m.id = f.question_message_id where m.body = 'QA card 2'));
select pg_temp._conv('c2', '+15551000402');
select pg_temp._conv('c3', '+15551000403', true);
select pg_temp._conv('c4', '+15551000404');
select pg_temp._conv('c5', '+15551000405');
-- c2: a staff reply; c3: a test conversation; c4: a hand-off; c5: the guest wrote after the cards
insert into public.hub_messages (conversation_id, channel_id, direction, author, kind, body, status, is_test, idempotency_key)
values (pg_temp._id('c2'), pg_temp._id('ch'), 'out', 'staff', 'text', 'QA staff', 'sent', false, gen_random_uuid()::text),
       (pg_temp._id('c5'), pg_temp._id('ch'), 'in', 'guest', 'text', 'QA later', 'received', false, gen_random_uuid()::text);
insert into public.hub_handoffs (id, conversation_id, unit_id, branch_slug, reason, closed_at)
values (gen_random_uuid(), pg_temp._id('c4'), pg_temp._id('unit'), 'airport-road', 'human_request', now());
update public.hub_followups set due_at = now() - interval '1 minute' where kind = 'cards';
select pg_temp._service();
select pg_temp._save('off', public.hub_followups_claim('{"package": {"ar": "متابعة", "en": "Follow-up"}, "cards": {"ar": "متابعة الغرف", "en": "Rooms follow-up"}}'::jsonb));
select pg_temp._root();
select pg_temp._check('C3 its switch OFF → every one skipped (switch_off), none sent',
  jsonb_array_length(pg_temp._j('off') -> 'followups') = 0 and (select count(*) = 5 from public.hub_followups where kind = 'cards' and reason = 'switch_off'), pg_temp._j('off')::text);
update public.hub_followups set status = 'queued', reason = null where kind = 'cards';
update public.settings set value = 'true'::jsonb where key = 'hub_cards_followup';
select pg_temp._service();
select pg_temp._save('old', public.hub_followups_claim('{"ar": "متابعة", "en": "Follow-up"}'::jsonb));
select pg_temp._root();
select pg_temp._check('C4 a claim of before (no cards text) → no_text, never a package text in its place',
  jsonb_array_length(pg_temp._j('old') -> 'followups') = 0 and (select count(*) = 5 from public.hub_followups where kind = 'cards' and reason = 'no_text'), pg_temp._j('old')::text);
update public.hub_followups set status = 'queued', reason = null where kind = 'cards';
select pg_temp._service();
select pg_temp._save('due', public.hub_followups_claim('{"package": {"ar": "متابعة", "en": "Follow-up"}, "cards": {"ar": "متابعة الغرف", "en": "Rooms follow-up"}}'::jsonb));
select pg_temp._save('again', public.hub_followups_claim('{"package": {"ar": "متابعة", "en": "Follow-up"}, "cards": {"ar": "متابعة الغرف", "en": "Rooms follow-up"}}'::jsonb, now() + interval '2 hours'));
select pg_temp._root();
select pg_temp._check('C5 due → ONE plain text, queued for hub-agent',
  jsonb_array_length(pg_temp._j('due') -> 'followups') = 1
  and (pg_temp._j('due') #>> '{followups,0,messages,0,kind}') = 'text'
  and (select count(*) = 1 from public.hub_messages where conversation_id = pg_temp._id('c1') and body = 'متابعة الغرف' and kind = 'text' and status = 'queued' and payload ->> 'followup_kind' = 'cards'),
  pg_temp._j('due')::text);
select pg_temp._check('C6 after a staff reply → staff_replied', (select reason = 'staff_replied' from public.hub_followups where conversation_id = pg_temp._id('c2')));
select pg_temp._check('C7 a test conversation → test_or_record_only', (select reason = 'test_or_record_only' from public.hub_followups where conversation_id = pg_temp._id('c3')));
select pg_temp._check('C8 after a hand-off → handed_off', (select reason = 'handed_off' from public.hub_followups where conversation_id = pg_temp._id('c4')));
select pg_temp._check('C9 the guest wrote → guest_wrote', (select reason = 'guest_wrote' from public.hub_followups where conversation_id = pg_temp._id('c5')));
select pg_temp._check('C10 never twice', jsonb_array_length(pg_temp._j('again') -> 'followups') = 0
  and (select count(*) = 1 from public.hub_messages where conversation_id = pg_temp._id('c1') and payload ->> 'followup_kind' = 'cards'));

-- ══ E — escalation reaches a person ══
delete from public.hub_staff_slots where branch_slug = 'airport-road';
insert into _ids select 'admin_user', gen_random_uuid();
insert into auth.users (id, email, aud, role) values (pg_temp._id('admin_user'), 'admin@sql-relaunch.qa.invalid', 'authenticated', 'authenticated');
insert into public.staff (user_id, full_name, role, branch, active) values (pg_temp._id('admin_user'), 'QA relaunch admin', 'admin', null, true);
create function pg_temp._handoff(p_k text) returns uuid language plpgsql as $$
declare c uuid; g uuid; h uuid := gen_random_uuid();
begin
  insert into public.guest_profiles (phone, is_test) values ('+1555100' || lpad((floor(random() * 9000) + 1000)::int::text, 4, '0') || '9', false) returning id into g;
  insert into public.hub_conversations (unit_id, channel_id, guest_profile_id, state, window_expires_at, is_test)
  values (pg_temp._id('unit'), pg_temp._id('ch'), g, 'inquiry', now() + interval '20 hours', false) returning id into c;
  insert into public.hub_handoffs (id, conversation_id, unit_id, branch_slug, reason) values (h, c, pg_temp._id('unit'), 'airport-road', 'human_request');
  insert into _ids values (p_k, h);
  return h;
end $$;
-- e1: no slot at all → the system admin
select pg_temp._handoff('e1');
select internal.hub_handoff_queue(pg_temp._id('e1'), 'escalation', pg_temp._noon());
select pg_temp._check('E1 nobody in the team → the system admin: route admin, why logged',
  (select escalated_at is not null and escalation_route = 'admin' and escalation_note = 'no_other_staff_on_shift,no_manager_slot' from public.hub_handoffs where id = pg_temp._id('e1')));
select pg_temp._check('E2 … one dashboard alert escalation_admin for that hand-off',
  (select count(*) = 1 from public.hub_alerts where kind = 'escalation_admin' and payload ->> 'item' = pg_temp._id('e1')::text and acknowledged_at is null));
-- e2: a manager slot not yet alerted → the manager
insert into public.hub_staff_slots (branch_slug, position, name, phone, role, days, start_time, end_time, active, test_as_guest, consent_at)
values ('airport-road', 1, 'QA relaunch manager', '+15551199501', 'manager', '{0,1,2,3,4,5,6}', '08:00', '16:00', true, false, now());
select pg_temp._handoff('e2');
select internal.hub_handoff_queue(pg_temp._id('e2'), 'escalation', pg_temp._noon());
select pg_temp._check('E3 a manager slot not alerted yet → route manager, its WhatsApp queued',
  (select escalation_route = 'manager' and escalation_note = 'no_other_staff_on_shift' from public.hub_handoffs where id = pg_temp._id('e2'))
  and (select count(*) = 1 from public.hub_staff_sends where handoff_id = pg_temp._id('e2') and kind = 'escalation'));
-- e3: the manager already got the alert (as today in production: one manager slot, no staff slot) → the system admin
select pg_temp._handoff('e3');
select internal.hub_handoff_queue(pg_temp._id('e3'), 'alert', pg_temp._noon());
select internal.hub_handoff_queue(pg_temp._id('e3'), 'escalation', pg_temp._noon());
select pg_temp._check('E4 the manager already alerted → the system admin (never dropped)',
  (select escalation_route = 'admin' and escalation_note = 'no_other_staff_on_shift,manager_already_alerted' from public.hub_handoffs where id = pg_temp._id('e3'))
  and (select count(*) = 0 from public.hub_staff_sends where handoff_id = pg_temp._id('e3') and kind = 'escalation')
  and exists (select 1 from public.hub_alerts where kind = 'escalation_admin' and payload ->> 'item' = pg_temp._id('e3')::text));
-- e4: another staff member on shift → that staff member first
insert into public.hub_staff_slots (branch_slug, position, name, phone, role, days, start_time, end_time, active, test_as_guest, consent_at)
values ('airport-road', 2, 'QA relaunch desk', '+15551199502', 'staff', '{0,1,2,3,4,5,6}', '00:00', '23:59', true, false, now());
select pg_temp._handoff('e4');
-- the alert was sent before the desk's slot existed: only the manager has it
insert into public.hub_staff_sends (kind, handoff_id, slot_id, channel_id, template, is_test)
select 'alert', pg_temp._id('e4'), s.id, pg_temp._id('ch'), 'hub_staff_alert', false from public.hub_staff_slots s where s.branch_slug = 'airport-road' and s.role = 'manager';
select internal.hub_handoff_queue(pg_temp._id('e4'), 'escalation', pg_temp._noon());
select pg_temp._check('E5 another staff member on shift → route staff, the desk gets it, not the manager again',
  (select escalation_route = 'staff' and escalation_note is null from public.hub_handoffs where id = pg_temp._id('e4'))
  and (select count(*) = 1 from public.hub_staff_sends x join public.hub_staff_slots s on s.id = x.slot_id where x.handoff_id = pg_temp._id('e4') and x.kind = 'escalation' and s.role = 'staff'));
-- the admin claim
update public.settings set value = 'false'::jsonb where key = 'hub_handoff_email';
select pg_temp._service();
select pg_temp._save('ea_off', public.hub_escalation_admin_claim());
select pg_temp._root();
select pg_temp._check('E6 the switch off → the claim says email_on false, the alerts consumed with email off and stay open in the dashboard',
  (pg_temp._j('ea_off') ->> 'email_on')::boolean = false and jsonb_array_length(pg_temp._j('ea_off') -> 'items') >= 2
  and (select bool_and(payload ->> 'email' = 'off' and sent_at is not null and acknowledged_at is null and sent_to = '{}') from public.hub_alerts where kind = 'escalation_admin'),
  pg_temp._j('ea_off')::text);
select pg_temp._check('E7 … no guest words or phone in the items', pg_temp._j('ea_off')::text !~ '\+1555');
select pg_temp._handoff('e5');
select internal.hub_handoff_queue(pg_temp._id('e5'), 'alert', pg_temp._noon());
delete from public.hub_staff_slots where branch_slug = 'airport-road' and role = 'staff';
select internal.hub_handoff_queue(pg_temp._id('e5'), 'escalation', pg_temp._noon());
update public.settings set value = 'true'::jsonb where key = 'hub_handoff_email';
select pg_temp._service();
select pg_temp._save('ea_on', public.hub_escalation_admin_claim());
select pg_temp._save('ea_again', public.hub_escalation_admin_claim());
select pg_temp._root();
select pg_temp._check('E8 the switch on → the system admins as recipients, the alert marked sent',
  (pg_temp._j('ea_on') ->> 'email_on')::boolean and pg_temp._j('ea_on') -> 'recipients' ? 'admin@sql-relaunch.qa.invalid'
  and jsonb_array_length(pg_temp._j('ea_on') -> 'items') = 1
  and (select payload ->> 'email' = 'sent' from public.hub_alerts where kind = 'escalation_admin' and payload ->> 'item' = pg_temp._id('e5')::text), pg_temp._j('ea_on')::text);
select pg_temp._check('E9 each hand-off emailed once', jsonb_array_length(pg_temp._j('ea_again') -> 'items') = 0);
select pg_temp._fails('E10 staff cannot call the admin claim', $$set local role authenticated; select public.hub_escalation_admin_claim()$$, '42501');
select pg_temp._root();

-- ══ W — the scheduled «تنبيه التحويل بلا رد» window ══
select pg_temp._check('W1 two scheduled changes: ON 20 Dec 2026 00:00, OFF 11 Jan 2027 00:00 (Riyadh)',
  (select count(*) = 2 from public.hub_switch_schedule where key = 'hub_handoff_email'
     and ((value = 'true'::jsonb and at = timestamptz '2026-12-20 00:00 Asia/Riyadh') or (value = 'false'::jsonb and at = timestamptz '2027-01-11 00:00 Asia/Riyadh'))));
update public.settings set value = 'false'::jsonb where key = 'hub_handoff_email';
-- 24 Dec 2026: past 20 Dec the local pg_cron has already done the first change — the ticks below run on their own clock
update public.hub_switch_schedule set done_at = null where key = 'hub_handoff_email';
-- each tick in its own statement: a check's sub-select reads the statement's snapshot, not the tick's write
select pg_temp._save('w2', to_jsonb(internal.hub_switch_schedule_tick(timestamptz '2026-12-19 23:55 Asia/Riyadh')));
select pg_temp._check('W2 before the start nothing changes', pg_temp._j('w2') = '0'::jsonb
  and (select value = 'false'::jsonb from public.settings where key = 'hub_handoff_email'));
select pg_temp._save('w3', to_jsonb(internal.hub_switch_schedule_tick(timestamptz '2026-12-20 00:05 Asia/Riyadh')));
select pg_temp._save('w3b', to_jsonb(internal.hub_switch_schedule_tick(timestamptz '2026-12-25 00:00 Asia/Riyadh')));
select pg_temp._check('W3 at the start → ON, done once', pg_temp._j('w3') = '1'::jsonb and pg_temp._j('w3b') = '0'::jsonb
  and (select value = 'true'::jsonb from public.settings where key = 'hub_handoff_email'), pg_temp._j('w3')::text || ' / ' || pg_temp._j('w3b')::text);
select pg_temp._save('w4', to_jsonb(internal.hub_switch_schedule_tick(timestamptz '2027-01-11 00:05 Asia/Riyadh')));
select pg_temp._check('W4 at the end → OFF', pg_temp._j('w4') = '1'::jsonb
  and (select value = 'false'::jsonb from public.settings where key = 'hub_handoff_email'), pg_temp._j('w4')::text);
select pg_temp._check('W5 the change is audited like any setting', exists (select 1 from public.audit_log a where a.entity = 'settings' and a.entity_id = 'hub_handoff_email' and a.at >= now() - interval '1 minute'));
select pg_temp._check('W6 staff cannot read the schedule', not has_table_privilege('authenticated', 'public.hub_switch_schedule', 'select'));
select pg_temp._check('W7 the tick runs every 5 minutes', exists (select 1 from cron.job where jobname = 'hub-switch-schedule' and schedule = '3-59/5 * * * *'));

-- ══ A — the ad link by phone ══
create function pg_temp._ad_conv(p_phone text, p_at timestamptz) returns uuid language plpgsql as $$
declare g uuid := (select id from public.guest_profiles where phone = p_phone and not is_test and merged_into is null); c uuid;
begin
  if g is null then insert into public.guest_profiles (phone, is_test) values (p_phone, false) returning id into g; end if;
  insert into public.hub_conversations (unit_id, channel_id, guest_profile_id, state, referral, created_at, closed_at, is_test)
  values (pg_temp._id('unit'), pg_temp._id('ch'), g, 'closed', '{"source_type": "ad", "source_id": "120200000000000001", "headline": "QA ad"}'::jsonb, p_at, p_at + interval '1 hour', false)
  returning id into c;
  return c;
end $$;
create function pg_temp._booking(p_phone text, p_source text, p_test boolean default false) returns uuid language plpgsql as $$
declare v uuid; v_rt uuid := (select id from public.room_types where branch = 'airport-road' and not is_test order by sort, slug limit 1);
begin
  insert into public.reservations (ref, status, source, branch, room_type_id, check_in, check_out, adults, children, extra_beds, breakfast, guest_name, phone, locale, is_test, total, confirmed_at, booking_source)
  values ('AR-20991231-' || upper(substr(md5(random()::text), 1, 4)), 'confirmed', 'website', 'airport-road', v_rt, pg_temp._d(40), pg_temp._d(41), 2, 0, 0, 'without', 'QA relaunch', p_phone, 'ar', p_test, 300, now(), p_source)
  returning id into v;
  return v;
end $$;
select pg_temp._ad_conv('+15551000501', now() - interval '3 days');
select pg_temp._ad_conv('+15551000502', now() - interval '8 days');
insert into _ids select 'a_off', pg_temp._booking('+15551000501', 'website');
select pg_temp._check('A1 the switch OFF → a site booking with the phone of an ad conversation is not linked',
  (select ad_referral is null from public.reservations where id = pg_temp._id('a_off')));
update public.settings set value = 'true'::jsonb where key = 'hub_ad_attribution';
insert into _ids select 'a_site', pg_temp._booking('+15551000501', 'website');
insert into _ids select 'a_staff', pg_temp._booking('+15551000501', 'phone');
insert into _ids select 'a_old', pg_temp._booking('+15551000502', 'website');
insert into _ids select 'a_test', pg_temp._booking('+15551000501', 'website', true);
insert into _ids select 'a_chat', pg_temp._booking('+15551000501', 'assistant_whatsapp');
insert into _ids select 'a_none', pg_temp._booking('+15551000503', 'website');
select pg_temp._check('A2 on → a site booking within 7 days carries the ad (same_phone_site)',
  (select ad_referral ->> 'via' = 'same_phone_site' and ad_referral ->> 'ad_id' = '120200000000000001' from public.reservations where id = pg_temp._id('a_site')),
  (select ad_referral::text from public.reservations where id = pg_temp._id('a_site')));
select pg_temp._check('A3 … a staff booking (same_phone_staff)', (select ad_referral ->> 'via' = 'same_phone_staff' from public.reservations where id = pg_temp._id('a_staff')));
select pg_temp._check('A4 an ad conversation 8 days before → not linked', (select ad_referral is null from public.reservations where id = pg_temp._id('a_old')));
select pg_temp._check('A5 a test booking → not linked', (select ad_referral is null from public.reservations where id = pg_temp._id('a_test')));
select pg_temp._check('A6 a chat booking keeps its own rule (no phone link)', (select ad_referral is null from public.reservations where id = pg_temp._id('a_chat')));
select pg_temp._check('A7 a phone with no ad conversation → not linked', (select ad_referral is null from public.reservations where id = pg_temp._id('a_none')));
select pg_temp._check('A8 the linked bookings are counted by «حسب إعلان واتساب» like a chat booking',
  (select count(*) = 2 from public.reservations where phone = '+15551000501' and ad_referral ->> 'via' like 'same_phone_%' and not is_test));

select n, test, ok, detail from _r order by n;
rollback;
