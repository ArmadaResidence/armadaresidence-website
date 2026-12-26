-- Guest Hub — one switch for every conversation-alert email (28 Nov 2026 — migration 20261128100000_guest_hub_alert_switch;
-- DECISIONS.md 2026-11-28 «Guest Hub: one switch for every conversation-alert email»):
--   O — the switch OFF: the waiting email (hub_escalations_claim), the complaint email (hub_complaint_claim) and the
--       unanswered-transfer email (hub_handoffs_unanswered_claim) hand out NO item to email and NO mailbox at all — not a
--       branch, not central, not hub_summary (info@), not hub_escalation, not the admins; the dashboard alerts are still
--       opened; what was claimed while off is never emailed after the switch is turned on;
--   N — the switch ON: the waiting email to the branch's reception (central when it has none); the unanswered
--       transfer of 27 Nov 2026 — 15 minutes with no written team reply — opens the dashboard alert, and emails only an active
--       hub_escalation recipient, never hub_summary (info@) since 26 Dec 2026; the complaint email; email_on true on every answer.
-- The switch is changed only INSIDE this transaction, which is ROLLED BACK. Every address is *.invalid.
-- CI: .github/workflows/server-checks.yml (local database).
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
-- the mailboxes the answer hands out (any string with an @ anywhere in it)
create function pg_temp._mailboxes(p jsonb) returns integer language sql immutable as $$
  select (length(coalesce(p::text, '')) - length(replace(coalesce(p::text, ''), '@', '')))
$$;

-- ── fixtures: QA recipients in every scope a conversation alert has ever used ──
insert into public.booking_notification_recipients (email, scope, branch_slug, active, filter_confirmed_at) values
  ('qa-branch-ar@sql-alertswitch.qa.invalid', 'branch', 'airport-road', true, null),
  ('qa-central@sql-alertswitch.qa.invalid', 'central', null, true, null),
  ('qa-info@sql-alertswitch.qa.invalid', 'hub_summary', null, true, now());
update public.settings set value = 'true'::jsonb where key = 'hub_inbox_on';
insert into _ids select 'unit', id from public.hub_units where key = 'airport-road';
insert into _ids select 'ch', c.id from public.hub_channels c where c.unit_id = pg_temp._id('unit') order by c.created_at limit 1;
create function pg_temp._conv(p_k text, p_phone text, p_wait interval) returns void language plpgsql as $$
declare g uuid; c uuid;
begin
  insert into public.guest_profiles (phone, is_test) values (p_phone, false) returning id into g;
  insert into public.hub_conversations (unit_id, channel_id, guest_profile_id, state, window_expires_at, is_test)
  values (pg_temp._id('unit'), pg_temp._id('ch'), g, 'human', now() + interval '20 hours', false) returning id into c;
  update public.hub_conversations set waiting_since = now() - p_wait, escalated_at = null where id = c;
  insert into _ids values (p_k, c);
end $$;
create function pg_temp._handoff(p_k text, p_conv text, p_age interval) returns void language plpgsql as $$
begin
  insert into _ids values (p_k, gen_random_uuid());
  insert into public.hub_handoffs (id, conversation_id, unit_id, branch_slug, reason, status, is_test, created_at)
  values (pg_temp._id(p_k), pg_temp._id(p_conv), pg_temp._id('unit'), 'airport-road', 'no_source', 'alerted', false, now() - p_age);
end $$;

-- ══ O — the switch OFF ══
update public.settings set value = 'false'::jsonb where key = 'hub_handoff_email';
select pg_temp._check('O0 the switch reads OFF', not internal.hub_conv_alert_email_on());
select pg_temp._conv('c_off', '+15551000901', interval '45 minutes');
select pg_temp._conv('c_off2', '+15551000902', interval '45 minutes');
select pg_temp._handoff('h_off', 'c_off', interval '20 minutes');
select pg_temp._service();
select pg_temp._save('esc_off', public.hub_escalations_claim(now(), 100));
select pg_temp._save('cmp_off', public.hub_complaint_claim(pg_temp._id('c_off2')));
select pg_temp._save('una_off', public.hub_handoffs_unanswered_claim(now()));
select pg_temp._root();
select pg_temp._check('O1 the waiting email: nothing to send', pg_temp._j('esc_off') = '[]'::jsonb, pg_temp._j('esc_off')::text);
select pg_temp._check('O1 … the waiting period is consumed (never emailed later)',
  (select bool_and(escalated_at is not null) from public.hub_conversations where id in (pg_temp._id('c_off'), pg_temp._id('c_off2'))));
select pg_temp._check('O2 the complaint email: refused switch_off, email_on false, no recipient',
  (pg_temp._j('cmp_off') ->> 'ok') = 'false' and (pg_temp._j('cmp_off') ->> 'reason') = 'switch_off' and (pg_temp._j('cmp_off') ->> 'email_on') = 'false'
  and not (pg_temp._j('cmp_off') ? 'recipients'), pg_temp._j('cmp_off')::text);
select pg_temp._check('O2 … the dashboard alert «شكوى» still opened, sent to nobody',
  (select count(*) = 1 and bool_and(sent_at is null and sent_to = '{}' and payload ->> 'email' = 'switch_off' and acknowledged_at is null)
     from public.hub_alerts where kind = 'complaint' and payload ->> 'item' = pg_temp._id('c_off2')::text));
select pg_temp._check('O3 the unanswered transfer: no email item, no recipient, email_on false',
  jsonb_array_length(pg_temp._j('una_off') -> 'items') = 0 and pg_temp._j('una_off') -> 'recipients' = '[]'::jsonb and (pg_temp._j('una_off') ->> 'email_on') = 'false',
  pg_temp._j('una_off')::text);
select pg_temp._check('O3 … the dashboard alert still opened, the hand-off consumed',
  (select unanswered_at is not null from public.hub_handoffs where id = pg_temp._id('h_off'))
  and (select count(*) = 1 from public.hub_alerts where kind = 'handoff_unanswered' and acknowledged_at is null and payload ->> 'item' = pg_temp._id('h_off')::text));
select pg_temp._check('O4 NO mailbox at all in any conversation-alert claim while OFF (branch, central, info@, escalation, admins)',
  pg_temp._mailboxes(pg_temp._j('esc_off')) + pg_temp._mailboxes(pg_temp._j('cmp_off')) + pg_temp._mailboxes(pg_temp._j('una_off')) = 0,
  concat_ws(' | ', pg_temp._j('esc_off')::text, pg_temp._j('cmp_off')::text, pg_temp._j('una_off')::text));
select pg_temp._check('O4 … and no complaint alert records a mailbox',
  not exists (select 1 from public.hub_alerts where kind = 'complaint' and payload ->> 'item' = pg_temp._id('c_off2')::text and cardinality(coalesce(sent_to, '{}')) > 0));

-- ══ N — the switch ON ══
update public.settings set value = 'true'::jsonb where key = 'hub_handoff_email';
select pg_temp._check('N0 the switch reads ON', internal.hub_conv_alert_email_on());
select pg_temp._service();
select pg_temp._save('esc_late', public.hub_escalations_claim(now(), 100));
select pg_temp._save('una_late', public.hub_handoffs_unanswered_claim(now()));
select pg_temp._root();
select pg_temp._check('N1 what was claimed while OFF is never emailed after switching ON',
  not exists (select 1 from jsonb_array_elements(pg_temp._j('esc_late')) e where e ->> 'id' in (pg_temp._id('c_off')::text, pg_temp._id('c_off2')::text))
  and not exists (select 1 from jsonb_array_elements(pg_temp._j('una_late') -> 'items') e where e ->> 'handoff' = pg_temp._id('h_off')::text),
  pg_temp._j('esc_late')::text || ' | ' || pg_temp._j('una_late')::text);

select pg_temp._conv('c_on', '+15551000911', interval '35 minutes');
select pg_temp._conv('c_young', '+15551000912', interval '10 minutes');
select pg_temp._handoff('h16', 'c_on', interval '16 minutes');
select pg_temp._handoff('h14', 'c_young', interval '14 minutes');
select pg_temp._service();
select pg_temp._save('esc_on', public.hub_escalations_claim(now(), 100));
select pg_temp._save('una_on', public.hub_handoffs_unanswered_claim(now()));
select pg_temp._save('cmp_on', public.hub_complaint_claim(pg_temp._id('c_on')));
select pg_temp._root();
select pg_temp._check('N2 the waiting email: the branch reception, email_on true (the 10-minute one waits)',
  (select e -> 'recipients' = '["qa-branch-ar@sql-alertswitch.qa.invalid"]'::jsonb and (e ->> 'email_on') = 'true'
     from jsonb_array_elements(pg_temp._j('esc_on')) e where e ->> 'id' = pg_temp._id('c_on')::text)
  and not exists (select 1 from jsonb_array_elements(pg_temp._j('esc_on')) e where e ->> 'id' = pg_temp._id('c_young')::text), pg_temp._j('esc_on')::text);
select pg_temp._check('N3 the unanswered transfer with no hub_escalation recipient (26 Dec 2026) → no item, no mailbox: never info@ (hub_summary)',
  jsonb_array_length(pg_temp._j('una_on') -> 'items') = 0 and pg_temp._mailboxes(pg_temp._j('una_on')) = 0 and (pg_temp._j('una_on') ->> 'email_on') = 'true', pg_temp._j('una_on')::text);
select pg_temp._check('N3 … the dashboard alert opened once (no_recipient), the 14-minute one waits',
  (select count(*) = 1 from public.hub_alerts where kind = 'handoff_unanswered' and acknowledged_at is null and payload ->> 'item' = pg_temp._id('h16')::text and payload ->> 'email' = 'no_recipient')
  and not exists (select 1 from public.hub_alerts where kind = 'handoff_unanswered' and payload ->> 'item' = pg_temp._id('h14')::text));
select pg_temp._check('N4 the complaint email: the branch reception, email_on true',
  (pg_temp._j('cmp_on') ->> 'ok') = 'true' and pg_temp._j('cmp_on') -> 'recipients' = '["qa-branch-ar@sql-alertswitch.qa.invalid"]'::jsonb and (pg_temp._j('cmp_on') ->> 'email_on') = 'true',
  pg_temp._j('cmp_on')::text);
-- an active hub_escalation recipient still gets it (27 Nov 2026)
insert into public.booking_notification_recipients (email, scope, active, filter_confirmed_at) values ('qa-escalation@sql-alertswitch.qa.invalid', 'hub_escalation', true, now());
select pg_temp._handoff('h20', 'c_on', interval '20 minutes');
select pg_temp._service();
select pg_temp._save('una_esc', public.hub_handoffs_unanswered_claim(now()));
select pg_temp._root();
select pg_temp._check('N5 with an active hub_escalation recipient → that recipient only',
  pg_temp._j('una_esc') -> 'recipients' = '["qa-escalation@sql-alertswitch.qa.invalid"]'::jsonb and jsonb_array_length(pg_temp._j('una_esc') -> 'items') = 1
  and (pg_temp._j('una_esc') -> 'items' -> 0 ->> 'handoff')::uuid = pg_temp._id('h20') and (pg_temp._j('una_esc') -> 'items' -> 0 ->> 'minutes')::int = 15, pg_temp._j('una_esc')::text);
select pg_temp._check('N6 staff cannot read the switch helper or claim',
  not has_function_privilege('authenticated', 'internal.hub_conv_alert_email_on()', 'execute')
  and not has_function_privilege('authenticated', 'public.hub_escalations_claim(timestamptz, integer)', 'execute')
  and not has_function_privilege('authenticated', 'public.hub_complaint_claim(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.hub_handoffs_unanswered_claim(timestamptz)', 'execute'));

select n, test, ok, detail from _r order by n;
rollback;
