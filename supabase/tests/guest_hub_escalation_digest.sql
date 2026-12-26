-- Guest Hub — the escalation emails in one digest (Ahmed, 26 Dec 2026 — migration 20261226300000_guest_hub_escalation_digest;
-- DECISIONS.md 2026-12-26 «Guest Hub: one escalation email»):
--   D — the first claim hands out every waiting escalation at once; the next only two hours later; a conversation answered or
--       closed meanwhile is left out (email «answered»); a test alert never counts; the wait is counted from the hand-off;
--   K — hub_agent_kick asks for a sweep exactly when a digest is due;
--   R — a refused email: its conversations come back 15 minutes later, with the newer ones; only what was «sent» is released;
--   O — the switch off: consumed, never due, never emailed later;  P — staff can call nothing of it.
-- The clock is p_now, never a wait. ONE transaction, ROLLED BACK. No email leaves: hub-agent is not called (no Vault address in
-- the local database). Every address is *.invalid. CI: .github/workflows/server-checks.yml (local database).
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
create function pg_temp._alerts(p_k text) returns text language sql stable as $$
  select a.payload ->> 'email' from public.hub_alerts a where a.kind = 'escalation_admin' and a.payload ->> 'item' = pg_temp._id(p_k)::text $$;
-- the conversations an answer names, by their fixture key
create function pg_temp._names(p_j jsonb) returns text language sql stable as $$
  select coalesce(string_agg(i.k, ',' order by e.o), '') from jsonb_array_elements(p_j -> 'items') with ordinality e(x, o)
    join public.hub_handoffs h on h.conversation_id = (e.x ->> 'conversation_id')::uuid join _ids i on i.id = h.id $$;
create temp table _t as select date_trunc('minute', now()) as t0;
grant select on _t to service_role;
create function pg_temp._at(p_min integer) returns timestamptz language sql stable as $$ select t0 + make_interval(mins => p_min) from _t $$;

-- ── fixtures: the local database may hold alerts of its own cron — out of the way, inside this transaction ──
update public.hub_alerts set acknowledged_at = coalesce(acknowledged_at, now()), payload = payload - 'digest_at' where kind = 'escalation_admin';
insert into _ids select 'admin', gen_random_uuid();
insert into auth.users (id, email, aud, role) values (pg_temp._id('admin'), 'admin@sql-digest.qa.invalid', 'authenticated', 'authenticated');
insert into public.staff (user_id, full_name, role, branch, active) values (pg_temp._id('admin'), 'QA digest admin', 'admin', null, true);
insert into _ids select 'unit', id from public.hub_units where key = 'airport-road';
insert into _ids select 'ch', c.id from public.hub_channels c where c.unit_id = pg_temp._id('unit') order by c.created_at limit 1;
-- an escalation as internal.hub_handoff_queue writes it: p_min = the hand-off's minute, the alert 11 minutes later
create function pg_temp._esc(p_k text, p_min integer, p_test boolean default false) returns void language plpgsql as $$
declare g uuid; c uuid; h uuid := gen_random_uuid();
begin
  insert into public.guest_profiles (phone, is_test) values ('+15551002' || lpad((select count(*) from _ids)::text, 3, '0'), p_test) returning id into g;
  insert into public.hub_conversations (unit_id, channel_id, guest_profile_id, state, window_expires_at, is_test)
  values (pg_temp._id('unit'), pg_temp._id('ch'), g, 'human', now() + interval '20 hours', p_test) returning id into c;
  insert into public.hub_handoffs (id, conversation_id, unit_id, branch_slug, reason, status, is_test, created_at)
  values (h, c, pg_temp._id('unit'), 'airport-road', 'human_request', 'alerted', p_test, pg_temp._at(p_min));
  insert into public.hub_alerts (kind, unit_id, payload, is_test, created_at)
  values ('escalation_admin', pg_temp._id('unit'), jsonb_build_object('item', h::text, 'handoff_id', h, 'conversation_id', c, 'branch', 'airport-road',
            'reason', 'human_request', 'why', '["no_other_staff_on_shift", "manager_already_alerted"]'::jsonb), p_test, pg_temp._at(p_min + 11));
  insert into _ids values (p_k, h);
end $$;

-- ══ D — one digest, then two hours ══
update public.settings set value = 'true'::jsonb where key = 'hub_handoff_email';
select pg_temp._check('D0 nothing waits → not due', not internal.hub_escalation_digest_due(pg_temp._at(0)));
select pg_temp._esc('a1', -90);
select pg_temp._esc('a2', -30);
select pg_temp._esc('a3', -40);
select pg_temp._esc('a4', -50);
select pg_temp._esc('at', -60, true);
update public.hub_handoffs set first_reply_at = pg_temp._at(-5) where id = pg_temp._id('a3');
update public.hub_handoffs set closed_at = pg_temp._at(-5) where id = pg_temp._id('a4');
select pg_temp._check('D1 escalations wait → due', internal.hub_escalation_digest_due(pg_temp._at(0)));
select pg_temp._service();
select pg_temp._save('d1', public.hub_escalation_admin_claim(pg_temp._at(0)));
select pg_temp._save('d1b', public.hub_escalation_admin_claim(pg_temp._at(1)));
select pg_temp._root();
select pg_temp._check('D2 ONE answer with every waiting conversation, the longest wait first; the answered, the closed and the test one left out',
  pg_temp._names(pg_temp._j('d1')) = 'a1,a2', pg_temp._j('d1')::text);
select pg_temp._check('D3 … to the system admin only, email_on true',
  pg_temp._j('d1') -> 'recipients' ? 'admin@sql-digest.qa.invalid' and (pg_temp._j('d1') ->> 'email_on')::boolean, pg_temp._j('d1')::text);
select pg_temp._check('D4 … the wait from the hand-off (90 and 30 minutes), the branch, the reason and why',
  (pg_temp._j('d1') #>> '{items,0,waiting_min}')::int = 90 and (pg_temp._j('d1') #>> '{items,1,waiting_min}')::int = 30
  and pg_temp._j('d1') #>> '{items,0,branch}' = 'airport-road' and pg_temp._j('d1') #>> '{items,0,reason}' = 'human_request'
  and jsonb_array_length(pg_temp._j('d1') #> '{items,0,why}') = 2, pg_temp._j('d1')::text);
select pg_temp._check('D5 … each alert says what happened, and stays open in the dashboard',
  pg_temp._alerts('a1') = 'sent' and pg_temp._alerts('a2') = 'sent' and pg_temp._alerts('a3') = 'answered' and pg_temp._alerts('a4') = 'answered' and pg_temp._alerts('at') is null
  and (select bool_and(a.acknowledged_at is null and (a.sent_to <> '{}') = (a.payload ->> 'email' = 'sent')) from public.hub_alerts a join _ids i on i.id::text = a.payload ->> 'item' and i.k in ('a1', 'a2', 'a3', 'a4')));
select pg_temp._check('D6 … no phone in what the email is built from', position('+1555' in pg_temp._j('d1')::text) = 0);
select pg_temp._check('D7 a second sweep right after → nothing', pg_temp._j('d1b') -> 'items' = '[]'::jsonb);
select pg_temp._esc('b1', 10);
select pg_temp._esc('b2', 50);
select pg_temp._check('D8 new escalations within the two hours → not due', not internal.hub_escalation_digest_due(pg_temp._at(119)));
select pg_temp._service();
select pg_temp._save('d2', public.hub_escalation_admin_claim(pg_temp._at(119)));
select pg_temp._save('d3', public.hub_escalation_admin_claim(pg_temp._at(120)));
select pg_temp._root();
select pg_temp._check('D9 … a claim then hands out nothing and consumes nothing', pg_temp._j('d2') -> 'items' = '[]'::jsonb);
select pg_temp._check('D10 two hours after the last → the new ones in one answer, never the old ones again', pg_temp._names(pg_temp._j('d3')) = 'b1,b2', pg_temp._j('d3')::text);

-- ══ R — a refused email ══
select pg_temp._save('ids', (select jsonb_agg(x -> 'id') from jsonb_array_elements(pg_temp._j('d3') -> 'items') x));
select pg_temp._service();
select pg_temp._save('r1', to_jsonb(public.hub_escalation_admin_release(array(select x::uuid from jsonb_array_elements_text(pg_temp._j('ids')) x), pg_temp._at(120))));
select pg_temp._root();
select pg_temp._check('R1 the two are released (email failed)', pg_temp._j('r1') = '2'::jsonb and pg_temp._alerts('b1') = 'failed' and pg_temp._alerts('b2') = 'failed');
select pg_temp._esc('b3', 121);
select pg_temp._check('R2 not again before 15 minutes', not internal.hub_escalation_digest_due(pg_temp._at(134)) and internal.hub_escalation_digest_due(pg_temp._at(135)));
select pg_temp._service();
select pg_temp._save('r2', public.hub_escalation_admin_claim(pg_temp._at(135)));
select pg_temp._save('r3', to_jsonb(public.hub_escalation_admin_release(array[pg_temp._id('a3')], pg_temp._at(136))));
select pg_temp._root();
select pg_temp._check('R3 … then the released ones and the newer one together', pg_temp._names(pg_temp._j('r2')) = 'b1,b2,b3', pg_temp._j('r2')::text);
select pg_temp._check('R4 a release of anything else changes nothing', pg_temp._j('r3') = '0'::jsonb);
select pg_temp._check('R5 the two hours start again from the email that left', not internal.hub_escalation_digest_due(pg_temp._at(136)));

-- ══ K — the sweep (hub_agent_kick reads the clock itself) ══
update public.hub_alerts set payload = payload - 'digest_at' where kind = 'escalation_admin' and payload ? 'digest_at';
select pg_temp._save('k0', public.hub_agent_kick());
select pg_temp._esc('k1', -20);
select pg_temp._save('k1', public.hub_agent_kick());
select pg_temp._save('kc', public.hub_escalation_admin_claim());
select pg_temp._save('k2', public.hub_agent_kick());
select pg_temp._check('K1 one more reason for a sweep while the digest is due, none after it',
  (pg_temp._j('k1') ->> 'alerts')::int = (pg_temp._j('k0') ->> 'alerts')::int + 1 and pg_temp._names(pg_temp._j('kc')) = 'k1'
  and (pg_temp._j('k2') ->> 'alerts')::int = (pg_temp._j('k0') ->> 'alerts')::int, concat_ws(' | ', pg_temp._j('k0')::text, pg_temp._j('k1')::text, pg_temp._j('k2')::text));

-- ══ O — the switch off ══
update public.settings set value = 'false'::jsonb where key = 'hub_handoff_email';
select pg_temp._esc('o1', 200);
select pg_temp._check('O1 off → never due', not internal.hub_escalation_digest_due(pg_temp._at(1000)));
select pg_temp._service();
select pg_temp._save('o1', public.hub_escalation_admin_claim(pg_temp._at(1000)));
select pg_temp._root();
select pg_temp._check('O2 … the alert consumed with email off, no mailbox recorded',
  (pg_temp._j('o1') ->> 'email_on')::boolean = false and pg_temp._alerts('o1') = 'off'
  and (select sent_to = '{}' from public.hub_alerts where kind = 'escalation_admin' and payload ->> 'item' = pg_temp._id('o1')::text));
update public.settings set value = 'true'::jsonb where key = 'hub_handoff_email';
select pg_temp._check('O3 … and never emailed after it is turned on', not internal.hub_escalation_digest_due(pg_temp._at(1001)));

-- ══ P — who may call it ══
select pg_temp._check('P1 the service role only',
  not has_function_privilege('authenticated', 'internal.hub_escalation_digest_due(timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.hub_escalation_admin_claim(timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.hub_escalation_admin_release(uuid[], timestamptz)', 'execute')
  and not has_function_privilege('anon', 'public.hub_escalation_admin_release(uuid[], timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.hub_escalation_admin_release(uuid[], timestamptz)', 'execute'));

select n, test, ok, detail from _r order by n;
rollback;
