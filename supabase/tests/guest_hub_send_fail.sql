-- Guest Hub — the inbox review of 30 Nov 2026 (migration 20261130100000_guest_hub_send_fail; DECISIONS.md 2026-11-30):
--   F — a failed send of ours is never silent: hub_send_finish records the attempts and the provider's codes; a final failure
--       marks the conversation «تعذّر الإرسال» (in «بانتظار موظف», the badge, the filter); a later message that reaches the
--       guest clears it; a status webhook's failure marks it too; the classes = whatsapp.ts; «إعادة الإرسال» never for a
--       permanent error or a closed window (a session message); the automatic closes never hide one;
--   S — a finished stay: the leave thanks ends the wait when nothing else waits; the review request (stay_review) closes
--       the conversation when nothing waits, never when a guest message waits, never with an open draft; a later guest
--       message opens a new one;
--   R — the backfill's revert puts a conversation back as it was — no new hand-off, no staff alert.
-- Every phone is +1555… (fictional). ROLLED BACK. CI: .github/workflows/server-checks.yml (local database).
begin;
set constraints all immediate;

create temp table _r (n serial primary key, test text, ok boolean, detail text);
create temp table _ids (k text primary key, id uuid);
grant all on _r, _ids to authenticated, anon, service_role;
grant usage on sequence _r_n_seq to authenticated, anon, service_role;
create function pg_temp._check(p_test text, p_ok boolean, p_detail text default null) returns void
language sql as $$ insert into _r (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
create function pg_temp._id(p_k text) returns uuid language sql stable as $$ select id from _ids where k = p_k $$;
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

-- ══ F — a failed send ══
select pg_temp._check('F0 the classes: 5xx transient, 131047 window, 131026 permanent, an unknown code unknown',
  internal.hub_send_error_class('server_error') = 'transient' and internal.hub_send_error_class('rate_limited') = 'transient' and internal.hub_send_error_class('timeout') = 'transient'
  and internal.hub_send_error_class('131000') = 'transient' and internal.hub_send_error_class('window_closed') = 'window' and internal.hub_send_error_class('131047') = 'window'
  and internal.hub_send_error_class('131026') = 'permanent' and internal.hub_send_error_class('recipient') = 'permanent' and internal.hub_send_error_class('132015') = 'permanent'
  and internal.hub_send_error_class('xyz') = 'unknown');
select pg_temp._conv('cf', '+15550300001', 'inquiry');
select pg_temp._msg('cf', 'g1', 'in', 'guest', 'received', '{}', interval '2 minutes');
select pg_temp._msg('cf', 'a1', 'out', 'assistant', 'queued');
select pg_temp._service();
select public.hub_send_finish(pg_temp._id('a1'), 'failed', null, 'server_error', 3, 'http 500 · INTERNAL_SERVER_ERROR «نص»');
select pg_temp._root();
select pg_temp._check('F1 a final failure: the attempts and the provider''s codes (anything else stripped)',
  (select send_attempts = 3 and error_code = 'server_error' and error_detail = 'http 500 · INTERNAL_SERVER_ERROR' from public.hub_messages where id = pg_temp._id('a1')),
  (select coalesce(error_detail, 'null') from public.hub_messages where id = pg_temp._id('a1')));
select pg_temp._check('F2 the conversation reads «تعذّر الإرسال» — in «بانتظار موظف» although the assistant has it',
  (select send_failed_at is not null and send_failed_message = pg_temp._id('a1') and internal.hub_is_waiting(c) from public.hub_conversations c where c.id = pg_temp._id('cf')));
select pg_temp._check('F3 the badge, the list and «الآن» read the one rule', pg_get_functiondef('public.hub_inbox_badge(boolean)'::regprocedure) like '%internal.hub_is_waiting(c)%'
  and pg_get_functiondef('public.hub_inbox_list(jsonb)'::regprocedure) like '%internal.hub_is_waiting(c) as t_waiting%');
select pg_temp._check('F4 «إعادة الإرسال» can still send a transient failure inside the window',
  (select internal.hub_retryable(m, c) from public.hub_messages m, public.hub_conversations c where m.id = pg_temp._id('a1') and c.id = pg_temp._id('cf')));
-- a permanent error: never offered again; a closed window: not for a session message
select pg_temp._msg('cf', 'a2', 'out', 'assistant', 'queued');
select pg_temp._service();
select public.hub_send_finish(pg_temp._id('a2'), 'failed', null, '131026', 1, 'meta 131026');
select pg_temp._root();
select pg_temp._check('F5 a permanent error (131026) is never retryable',
  (select not internal.hub_retryable(m, c) from public.hub_messages m, public.hub_conversations c where m.id = pg_temp._id('a2') and c.id = pg_temp._id('cf')));
update public.hub_conversations set window_expires_at = now() - interval '1 minute' where id = pg_temp._id('cf');
select pg_temp._check('F6 the window closed: a session message is not retryable',
  (select not internal.hub_retryable(m, c) from public.hub_messages m, public.hub_conversations c where m.id = pg_temp._id('a1') and c.id = pg_temp._id('cf')));
update public.hub_conversations set window_expires_at = now() + interval '20 hours' where id = pg_temp._id('cf');
-- the automatic close (T26: idle) never hides it
update public.hub_conversations set last_guest_at = now() - interval '3 days', last_assistant_at = now() - interval '3 days', created_at = now() - interval '3 days' where id = pg_temp._id('cf');
select pg_temp._service();
select public.hub_inbox_tick(now());
select pg_temp._root();
select pg_temp._check('F7 the idle close leaves a failed send open', (select state <> 'closed' from public.hub_conversations where id = pg_temp._id('cf')));
-- a later message that reaches the guest clears it
select pg_temp._msg('cf', 's1', 'out', 'staff', 'queued');
select pg_temp._service();
select public.hub_send_finish(pg_temp._id('s1'), 'sent', 'wamid.qa30', null);
select pg_temp._root();
select pg_temp._check('F8 a later message that reached the guest clears «تعذّر الإرسال»', (select send_failed_at is null from public.hub_conversations where id = pg_temp._id('cf')));
-- a failure by YCloud's status webhook (after accepted) marks it too
select pg_temp._msg('cf', 'a3', 'out', 'assistant', 'queued');
select pg_temp._service();
select public.hub_send_finish(pg_temp._id('a3'), 'accepted', 'wamid.qa30b', null);
select public.wa_status_update('wamid.qa30b', 'failed', null, null, '131049');
select pg_temp._root();
select pg_temp._check('F9 a failure by the status webhook marks the conversation', (select send_failed_message = pg_temp._id('a3') from public.hub_conversations where id = pg_temp._id('cf')));
select pg_temp._check('F10 the old 4-argument hub_send_finish is gone (one signature)',
  not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'hub_send_finish' and p.pronargs = 4));
select pg_temp._check('F11 staff cannot finish a send or read the helpers',
  not has_function_privilege('authenticated', 'public.hub_send_finish(uuid, text, text, text, integer, text)', 'execute')
  and not has_function_privilege('authenticated', 'internal.hub_open_items(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.hub_close_backfill_revert(uuid)', 'execute'));

-- ══ S — a finished stay ══
select pg_temp._conv('cs', '+15550300002', 'human');
select pg_temp._msg('cs', 's_q', 'in', 'guest', 'received', '{}', interval '2 days');
select pg_temp._msg('cs', 's_ph', 'out', 'phone', 'read', '{}', interval '47 hours');
select pg_temp._msg('cs', 's_tap', 'in', 'guest', 'received', '{"button_id": "hubo:leave:00000000-0000-0000-0000-000000000001"}', interval '2 hours');
update public.hub_conversations set waiting_since = now() - interval '2 hours' where id = pg_temp._id('cs');
select pg_temp._msg('cs', 's_ty', 'out', 'assistant', 'queued', '{"departure": "leave", "notice": false, "handoff": false}', interval '119 minutes');
select pg_temp._check('S1 the leave tap waits for nothing', internal.hub_open_items(pg_temp._id('cs')) = 0);
select pg_temp._service();
select public.hub_send_finish(pg_temp._id('s_ty'), 'sent', 'wamid.qa30c', null);
select pg_temp._root();
select pg_temp._check('S2 the leave thanks ends the wait (out of «بانتظار موظف»)',
  (select waiting_since is null and not internal.hub_is_waiting(c) from public.hub_conversations c where c.id = pg_temp._id('cs')));
-- the review request goes → closed (nothing waits)
with d as (insert into public.hub_departures (branch_slug, nazeel_ref, phone, first_name, language, departure_date, review_state, is_test)
            values ('shafa-road', 'QA30-1', '+15550300002', 'QA', 'ar', (now() at time zone 'Asia/Riyadh')::date, 'pending', false) returning id)
insert into _ids select 'dep1', id from d;
-- a second guest whose earlier question still waits for the team: the review request never closes it
select pg_temp._conv('cw', '+15550300003', 'human');
select pg_temp._msg('cw', 'w_q', 'in', 'guest', 'received', '{}', interval '3 hours');
select pg_temp._msg('cw', 'w_tap', 'in', 'guest', 'received', '{"button_id": "hubo:leave:00000000-0000-0000-0000-000000000002"}', interval '2 hours');
select pg_temp._msg('cw', 'w_ty', 'out', 'assistant', 'sent', '{"departure": "leave"}', interval '119 minutes');
update public.hub_conversations set waiting_since = now() - interval '3 hours' where id = pg_temp._id('cw');
with d as (insert into public.hub_departures (branch_slug, nazeel_ref, phone, first_name, language, departure_date, review_state, is_test)
            values ('shafa-road', 'QA30-2', '+15550300003', 'QA', 'ar', (now() at time zone 'Asia/Riyadh')::date, 'pending', false) returning id)
insert into _ids select 'dep2', id from d;
select pg_temp._check('S3 an earlier question with no team reply still waits', internal.hub_open_items(pg_temp._id('cw')) = 1);
select pg_temp._service();
select public.hub_departure_finish(pg_temp._id('dep1'), 'review', 'accepted', 'wamid.qa30r1', null);
select public.hub_departure_finish(pg_temp._id('dep2'), 'review', 'accepted', 'wamid.qa30r2', null);
select pg_temp._root();
select pg_temp._check('S4 the review request closes the finished stay', (select state = 'closed' and waiting_since is null from public.hub_conversations where id = pg_temp._id('cs')));
select pg_temp._check('S4 … with its event «stay_end»', exists (select 1 from public.hub_conversation_events where conversation_id = pg_temp._id('cs') and kind = 'close' and reason = 'stay_end'));
select pg_temp._check('S5 never when a guest message still waits', (select state = 'human' and waiting_since is not null from public.hub_conversations where id = pg_temp._id('cw')));
-- an open draft is never closed
select pg_temp._conv('cd', '+15550300004', 'collecting');
select pg_temp._msg('cd', 'd_q', 'in', 'guest', 'received', '{}', interval '10 minutes');
select pg_temp._msg('cd', 'd_a', 'out', 'assistant', 'sent', '{}', interval '9 minutes');
insert into public.hub_drafts (conversation_id, kind, sim, fields, is_test) values (pg_temp._id('cd'), 'stay', false, '{}'::jsonb, false);
select pg_temp._check('S6 an open booking draft is never closed', internal.hub_stay_end_close(pg_temp._id('cd_g'), 'shafa-road', false, 'stay_end') = 0);

-- ══ R — the revert of a close batch ══
select pg_temp._conv('cr', '+15550300005', 'human');
update public.hub_conversations set waiting_since = now() - interval '5 hours' where id = pg_temp._id('cr');
insert into _ids values ('batch', gen_random_uuid());
insert into public.audit_log (actor_id, actor_label, entity, entity_id, branch, action, old, new, batch_id)
select null, 'hub', 'hub_conversation', c.id::text, 'shafa-road', 'update',
       jsonb_build_object('state', c.state, 'state_changed_at', c.state_changed_at, 'waiting_since', c.waiting_since, 'escalated_at', c.escalated_at,
                          'human_reason', c.human_reason, 'owner_kind', c.owner_kind, 'owner_staff_id', c.owner_staff_id, 'handoff_id', c.handoff_id, 'handoff_closed_at', null),
       jsonb_build_object('state', 'closed', 'reason', 'stay_end_backfill'), pg_temp._id('batch')
  from public.hub_conversations c where c.id = pg_temp._id('cr');
update public.hub_conversations set state = 'closed', closed_at = now(), closed_by = null, waiting_since = null where id = pg_temp._id('cr');
create temp table _before as select count(*) n from public.hub_handoffs;
select pg_temp._service();
select pg_temp._check('R1 the revert restores the batch', (public.hub_close_backfill_revert(pg_temp._id('batch')) ->> 'restored')::int = 1);
select pg_temp._root();
select pg_temp._check('R2 … as it was (human, waiting again)', (select state = 'human' and waiting_since is not null and closed_at is null from public.hub_conversations where id = pg_temp._id('cr')));
select pg_temp._check('R3 … with no new hand-off (no staff alert)', (select count(*) from public.hub_handoffs) = (select n from _before));
select pg_temp._check('R4 … audited as the revert of the batch', exists (select 1 from public.audit_log where reverts_batch = pg_temp._id('batch') and entity_id = pg_temp._id('cr')::text));

select n, test, ok, detail from _r order by n;
rollback;
