-- Guest Hub — the credit hold (29 Nov 2026 — migration 20261129100000_guest_hub_credit_hold; DECISIONS.md 2026-11-29
-- «Guest Hub: the credit hold»):
--   H — a credit / billing / usage-limit answer opens ONE hold; every unit inactive (reason api_credit — never alertable),
--       the unit modes untouched, the lab capped; no guest is a try any more;
--   N — the system admin's notices ONCE each (held, then recovered): the email of every active role-admin, their
--       «التقارير» number with the WhatsApp window and its channel when one is open;
--   P — the probe every 30 minutes while not recovered; a success marks it recovered, the hold stays open;
--   R — only the system admin releases it («استئناف المساعد»), audited; nothing switches back by itself;
--   B — the staff banner (20261129200000): every signed-in staff user reads the hold (reception included), nobody else;
--   T — the test mode (20261129200000): a TEST hold never stops a unit or shows the banner; its notices, probe and
--       recovery run apart from the live hold; hub_credit_test_clear releases the test hold only;
--   X — the privileges.
-- Everything happens INSIDE this transaction, which is ROLLED BACK. Every address is *.invalid.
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
create function pg_temp._fails(p_test text, p_sql text, p_state text) returns void language plpgsql as $$
begin
  execute p_sql;
  perform pg_temp._check(p_test, false, 'no error');
exception when others then
  perform pg_temp._check(p_test, sqlstate = p_state or sqlerrm = p_state, sqlstate || ' ' || sqlerrm);
end $$;
create function pg_temp._active(p_unit text) returns jsonb language sql stable as $$
  select internal.hub_assistant_state(u) from public.hub_units u where u.key = p_unit
$$;

-- ── fixtures: the assistant on, budgets set, the two branch units and «السوشيال» in «يرد تلقائيًا» (the gates bypassed
-- inside this transaction only — the triggers disabled around the two updates, as guest_hub_standby.sql) ──
insert into _ids values ('admin', gen_random_uuid()), ('mgr', gen_random_uuid()), ('rec', gen_random_uuid()), ('stranger', gen_random_uuid());
insert into auth.users (id, email, aud, role) select id, k || '@sql-credithold.qa.invalid', 'authenticated', 'authenticated' from _ids where k in ('admin', 'mgr', 'rec', 'stranger');
insert into public.staff (user_id, full_name, role, branch, active) values
  (pg_temp._id('admin'), 'QA hold admin', 'admin', null, true),
  (pg_temp._id('mgr'), 'QA hold management', 'management', null, true),
  (pg_temp._id('rec'), 'QA hold reception', 'reception', 'airport-road', true);
insert into public.staff_permissions (user_id, section, level) values
  (pg_temp._id('admin'), 'assistant', 'edit'), (pg_temp._id('mgr'), 'assistant', 'edit')
on conflict (user_id, section) do update set level = excluded.level;
update public.settings set value = 'true' where key = 'hub_inbox_on';
alter table public.settings disable trigger user;
update public.settings set value = 'true' where key = 'hub_assistant_on';
update public.settings set value = '20' where key = 'hub_budget_daily_usd';
update public.settings set value = '200' where key = 'hub_budget_monthly_usd';
alter table public.settings enable trigger user;
alter table public.hub_units disable trigger user;
update public.hub_units set assistant_mode = 'licensed', status = 'active' where key in ('airport-road', 'shafa-road', 'social');
alter table public.hub_units enable trigger user;
delete from public.hub_usage_daily where day >= date_trunc('month', (now() at time zone 'Asia/Riyadh')::date);
update public.hub_credit_holds set released_at = now() where released_at is null;
insert into public.hub_report_recipients (position, name, phone, staff_user_id, active, consent_at)
values (3, 'QA hold admin', '+15551199601', pg_temp._id('admin'), true, now());
insert into _ids select 'rcp', id from public.hub_report_recipients where phone = '+15551199601';
insert into _ids select 'chA', c.id from public.hub_channels c join public.hub_units u on u.id = c.unit_id where u.key = 'airport-road' and c.kind = 'whatsapp' limit 1;

-- ══ H — the hold opens once; every unit stops; the modes stay ══
select pg_temp._check('H0 no hold: Airport Road active', (pg_temp._active('airport-road') ->> 'active')::boolean, pg_temp._active('airport-road')::text);
select pg_temp._service();
select pg_temp._save('m1', public.hub_api_credit_mark(true));
select pg_temp._save('m2', public.hub_api_credit_mark(true));
select pg_temp._root();
select pg_temp._check('H1 the first credit answer opens ONE hold; the second opens none',
  (pg_temp._j('m1') ->> 'new_hold')::boolean and not (pg_temp._j('m2') ->> 'new_hold')::boolean
  and (select count(*) = 1 from public.hub_credit_holds where released_at is null and not is_test));
select pg_temp._check('H2 every unit inactive, reason api_credit (Airport Road, Shafa Road, «السوشيال»)',
  (select bool_and(not (internal.hub_assistant_state(u) ->> 'active')::boolean and internal.hub_assistant_state(u) ->> 'reason' = 'api_credit')
     from public.hub_units u where u.key in ('airport-road', 'shafa-road', 'social')));
select pg_temp._check('H3 … the unit modes are untouched', (select bool_and(assistant_mode = 'licensed') from public.hub_units where key in ('airport-road', 'shafa-road', 'social')));
select pg_temp._check('H4 … api_credit is never alertable (no staff WhatsApp, no hand-off row)', not internal.hub_alertable('api_credit'));
select pg_temp._check('H5 the budget state: api_credit, credit_hold, the lab capped',
  (internal.hub_budget_state() ->> 'api_credit')::boolean and (internal.hub_budget_state() ->> 'credit_hold')::boolean and (internal.hub_budget_state() ->> 'lab_capped')::boolean);
update public.hub_credit_holds set started_at = now() - interval '3 hours' where released_at is null and not is_test;
select pg_temp._check('H6 hours later still inactive — no guest message is a try any more',
  not (pg_temp._active('airport-road') ->> 'active')::boolean and (pg_temp._active('airport-road') ->> 'credit_try') is null);

-- ══ N — the held notice, once ══
insert into public.hub_staff_messages (who_kind, who_id, channel_id, direction, body, status, kind, created_at)
values ('report', pg_temp._id('rcp'), pg_temp._id('chA'), 'in', 'QA', 'received', 'text', now() - interval '2 hours');
select pg_temp._service();
select pg_temp._save('n1', public.hub_credit_notices_claim(now()));
select pg_temp._save('n2', public.hub_credit_notices_claim(now()));
select pg_temp._root();
select pg_temp._check('N1 the held notice: the role-admin''s email', pg_temp._j('n1') ->> 'notice' = 'held'
  and pg_temp._j('n1') -> 'emails' ? 'admin@sql-credithold.qa.invalid' and not (pg_temp._j('n1') -> 'emails' ? 'mgr@sql-credithold.qa.invalid'), pg_temp._j('n1')::text);
select pg_temp._check('N2 … their «التقارير» number with the open window and its channel',
  exists (select 1 from jsonb_array_elements(pg_temp._j('n1') -> 'whatsapp') w
           where w ->> 'to' = '+15551199601' and (w ->> 'channel_id')::uuid = pg_temp._id('chA') and (w ->> 'window_expires_at')::timestamptz > now() + interval '21 hours'), pg_temp._j('n1')::text);
select pg_temp._check('N3 … ONCE (the second claim hands nothing)', pg_temp._j('n2') ->> 'notice' is null, pg_temp._j('n2')::text);
select pg_temp._service();
select pg_temp._save('nf', public.hub_credit_notice_finish((pg_temp._j('n1') ->> 'hold_id')::uuid, 'held', 'sent', 'sent'));
select pg_temp._root();
select pg_temp._check('N4 the outcome recorded', (select held_email = 'sent' and held_wa = 'sent' from public.hub_credit_holds where id = (pg_temp._j('n1') ->> 'hold_id')::uuid));

-- ══ P — the probe every 30 minutes; a success = recovered, still held ══
update public.hub_credit_holds set started_at = now() - interval '10 minutes', last_probe_at = null where released_at is null and not is_test;
select pg_temp._service();
select pg_temp._save('p1', public.hub_credit_probe_claim(now()));
select pg_temp._root();
select pg_temp._check('P1 ten minutes after the start: no probe yet', not (pg_temp._j('p1') ->> 'probe')::boolean);
update public.hub_credit_holds set started_at = now() - interval '31 minutes' where released_at is null and not is_test;
select pg_temp._service();
select pg_temp._save('p2', public.hub_credit_probe_claim(now()));
select pg_temp._save('p3', public.hub_credit_probe_claim(now()));
select pg_temp._save('ok', public.hub_api_credit_mark(false));
select pg_temp._root();
select pg_temp._check('P2 thirty minutes on: ONE probe (the next one 30 minutes later)', (pg_temp._j('p2') ->> 'probe')::boolean and not (pg_temp._j('p3') ->> 'probe')::boolean);
select pg_temp._check('P3 a success marks it recovered — the hold stays open, every unit still stopped',
  (pg_temp._j('ok') ->> 'recovered')::boolean and (select recovered_at is not null and released_at is null from public.hub_credit_holds where released_at is null and not is_test)
  and not (pg_temp._active('shafa-road') ->> 'active')::boolean);
select pg_temp._service();
select pg_temp._save('n3', public.hub_credit_notices_claim(now()));
select pg_temp._save('n4', public.hub_credit_notices_claim(now()));
select pg_temp._save('p4', public.hub_credit_probe_claim(now() + interval '2 hours'));
select pg_temp._root();
select pg_temp._check('N5 the recovered notice, ONCE', pg_temp._j('n3') ->> 'notice' = 'recovered' and pg_temp._j('n4') ->> 'notice' is null, pg_temp._j('n3')::text);
select pg_temp._check('P4 no probe once recovered', not (pg_temp._j('p4') ->> 'probe')::boolean);

-- ══ R — only the system admin releases it ══
select pg_temp._as('mgr');
select pg_temp._save('s1', public.hub_credit_status());
select pg_temp._fails('R1 management cannot release it', $$select public.hub_credit_release()$$, '42501');
select pg_temp._as('admin');
select pg_temp._save('r1', public.hub_credit_release());
select pg_temp._root();
select pg_temp._check('R0 the status for a viewer: held, recovered, not the system admin',
  (pg_temp._j('s1') ->> 'held')::boolean and pg_temp._j('s1') ->> 'recovered_at' is not null and not (pg_temp._j('s1') ->> 'system_admin')::boolean, pg_temp._j('s1')::text);
select pg_temp._check('R2 the system admin releases it: every unit active again, in the mode it kept',
  (pg_temp._j('r1') ->> 'ok')::boolean and (select count(*) = 0 from public.hub_credit_holds where released_at is null and not is_test)
  and (select bool_and((internal.hub_assistant_state(u) ->> 'active')::boolean and u.assistant_mode = 'licensed') from public.hub_units u where u.key in ('airport-road', 'shafa-road', 'social')));
select pg_temp._check('R3 … audited in one batch by the admin', exists (select 1 from public.audit_log a where a.entity = 'hub_credit_holds' and a.action = 'update'
  and a.batch_id = (pg_temp._j('r1') ->> 'batch_id')::uuid and a.actor_id = pg_temp._id('admin') and a.new ->> 'released_at' is not null));
select pg_temp._as('admin');
select pg_temp._fails('R4 nothing to release', $$select public.hub_credit_release()$$, '22023');
select pg_temp._root();
-- a new credit answer after the release opens a NEW hold
select pg_temp._service();
select pg_temp._save('m3', public.hub_api_credit_mark(true));
select pg_temp._root();
select pg_temp._check('R5 a new credit answer after the release opens a new hold', (pg_temp._j('m3') ->> 'new_hold')::boolean);


-- ══ B — the staff banner: every signed-in staff user, nobody else ══
select pg_temp._as('rec');
select pg_temp._save('b1', public.hub_credit_banner());
select pg_temp._fails('B0 reception has no «إعدادات المساعد» status', $$select public.hub_credit_status()$$, '42501');
select pg_temp._as('stranger');
select pg_temp._fails('B2 a signed-in user who is not staff reads nothing', $$select public.hub_credit_banner()$$, '42501');
select pg_temp._root();
select pg_temp._check('B1 reception (one branch, no assistant permission) sees the hold: held and since, nothing else',
  (pg_temp._j('b1') ->> 'held')::boolean and pg_temp._j('b1') ->> 'started_at' is not null and (select count(*) = 2 from jsonb_object_keys(pg_temp._j('b1'))), pg_temp._j('b1')::text);
select pg_temp._as('admin');
select pg_temp._save('r2', public.hub_credit_release());
select pg_temp._as('rec');
select pg_temp._save('b3', public.hub_credit_banner());
select pg_temp._root();
select pg_temp._check('B3 released: the banner goes for everyone', not (pg_temp._j('b3') ->> 'held')::boolean, pg_temp._j('b3')::text);

-- ══ T — the test mode: a TEST hold never stops a unit ══
select pg_temp._service();
select pg_temp._save('t1', public.hub_api_credit_mark(true, true));
select pg_temp._save('t2', public.hub_api_credit_mark(true, true));
select pg_temp._root();
select pg_temp._check('T1 a test credit answer opens ONE test hold, no live one',
  (pg_temp._j('t1') ->> 'new_hold')::boolean and not (pg_temp._j('t2') ->> 'new_hold')::boolean
  and (select count(*) = 1 from public.hub_credit_holds where released_at is null and is_test)
  and (select count(*) = 0 from public.hub_credit_holds where released_at is null and not is_test));
select pg_temp._check('T2 … every unit still active, the budget not held by it',
  (select bool_and((internal.hub_assistant_state(u) ->> 'active')::boolean) from public.hub_units u where u.key in ('airport-road', 'shafa-road', 'social'))
  and not (internal.hub_budget_state() ->> 'credit_hold')::boolean);
select pg_temp._as('rec');
select pg_temp._save('t3', public.hub_credit_banner());
select pg_temp._root();
select pg_temp._check('T3 … no staff banner for a test hold', not (pg_temp._j('t3') ->> 'held')::boolean);
select pg_temp._service();
select pg_temp._save('tl', public.hub_credit_notices_claim(now()));
select pg_temp._save('tn1', public.hub_credit_notices_claim(now(), true));
select pg_temp._save('tn2', public.hub_credit_notices_claim(now(), true));
select pg_temp._save('tp0', public.hub_credit_probe_claim(now(), true));
select pg_temp._save('tp1', public.hub_credit_probe_claim(now() + interval '31 minutes', true));
select pg_temp._save('tok', public.hub_api_credit_mark(false, true));
select pg_temp._save('tn3', public.hub_credit_notices_claim(now(), true));
select pg_temp._save('ts', public.hub_credit_test_state());
select pg_temp._save('tc', public.hub_credit_test_clear());
select pg_temp._save('tc2', public.hub_credit_test_clear());
select pg_temp._root();
select pg_temp._check('T4 the live claim hands nothing; the test claim hands the held notice once (is_test)',
  pg_temp._j('tl') ->> 'notice' is null and pg_temp._j('tn1') ->> 'notice' = 'held' and (pg_temp._j('tn1') ->> 'is_test')::boolean and pg_temp._j('tn2') ->> 'notice' is null,
  pg_temp._j('tn1')::text);
select pg_temp._check('T5 the test probe waits 30 minutes, then one; the stubbed success marks it recovered; the recovered notice once',
  not (pg_temp._j('tp0') ->> 'probe')::boolean and (pg_temp._j('tp1') ->> 'probe')::boolean and (pg_temp._j('tok') ->> 'recovered')::boolean
  and pg_temp._j('tn3') ->> 'notice' = 'recovered');
select pg_temp._check('T6 the QA state: test open and recovered, no live hold, the live budget not held',
  (pg_temp._j('ts') ->> 'test_open')::boolean and (pg_temp._j('ts') ->> 'recovered')::boolean and not (pg_temp._j('ts') ->> 'live_open')::boolean
  and not (pg_temp._j('ts') ->> 'budget_credit_hold')::boolean, pg_temp._j('ts')::text);
select pg_temp._check('T7 the clear releases the test hold only, once',
  (pg_temp._j('tc') ->> 'released')::boolean and not (pg_temp._j('tc2') ->> 'released')::boolean
  and (select count(*) = 0 from public.hub_credit_holds where released_at is null));

-- ══ X — the privileges ══
select pg_temp._check('X1 staff cannot open, probe, claim or finish the notices',
  not has_function_privilege('authenticated', 'public.hub_api_credit_mark(boolean, boolean)', 'execute')
  and not has_function_privilege('authenticated', 'public.hub_credit_probe_claim(timestamptz, boolean)', 'execute')
  and not has_function_privilege('authenticated', 'public.hub_credit_notices_claim(timestamptz, boolean)', 'execute')
  and not has_function_privilege('authenticated', 'public.hub_credit_notice_finish(uuid, text, text, text)', 'execute')
  and not has_function_privilege('authenticated', 'public.hub_credit_test_clear()', 'execute')
  and not has_function_privilege('authenticated', 'public.hub_credit_test_state()', 'execute')
  and not has_function_privilege('anon', 'public.hub_credit_release()', 'execute')
  and not has_function_privilege('anon', 'public.hub_credit_banner()', 'execute'));
select pg_temp._check('X2 no direct write on the holds for staff',
  not has_table_privilege('authenticated', 'public.hub_credit_holds', 'insert') and not has_table_privilege('authenticated', 'public.hub_credit_holds', 'update'));

select n, test, ok, detail from _r order by n;
rollback;
