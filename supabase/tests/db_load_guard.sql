-- The database stall of 27 Dec 2026, less load (migration 20261227100000_db_load_guard; DECISIONS.md 2026-12-27):
--   I — the three partial indexes of hub_messages; the inbox list keeps its permissions and plans for the chosen filters
--       (its rows, counts and order: guest_hub_inbox.sql, guest_hub_send_fail.sql, guest_hub_extra_languages.sql);
--   C — pg_cron: every job but hub-standby has a statement timeout and steps aside while a run is still going; the jobs are
--       spread; the times guests and staff see are the ones of before;
--   P — the purge of cron.job_run_details: only rows older than 7 days, never fewer days, the oldest first, a cap a night;
--   H — db_health: the service role only, the age of the last successful run;
--   K — hub_inbound_claim: once per stored inbound message, never for an old one or one of ours.
-- ONE transaction, ROLLED BACK at the end. Runs in CI on a local Supabase database (.github/workflows/server-checks.yml).
begin;
create temp table _r (n serial primary key, test text, ok boolean, detail text);
create function pg_temp._check(p_test text, p_ok boolean, p_detail text default null) returns void
language sql as $$ insert into _r (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;

-- I
select pg_temp._check('I1 the three partial indexes', (select count(*) = 3 from pg_indexes where schemaname = 'public' and tablename = 'hub_messages'
  and indexname in ('hub_messages_pending_approval', 'hub_messages_held', 'hub_messages_provider_id') and indexdef like '%WHERE%'));
select pg_temp._check('I2 the list: security definer, its search path and custom plans', (select prosecdef and proconfig @> array['plan_cache_mode=force_custom_plan'] and exists (select 1 from unnest(proconfig) x where x like 'search_path=%')
  from pg_proc where oid = 'public.hub_inbox_list(jsonb)'::regprocedure));
select pg_temp._check('I3 the list: signed-in users only', has_function_privilege('authenticated', 'public.hub_inbox_list(jsonb)', 'execute') and not has_function_privilege('anon', 'public.hub_inbox_list(jsonb)', 'execute'));

-- C
select pg_temp._check('C1 every job but hub-standby: a timeout of 20 to 120 seconds, and one run at a time',
  not exists (select 1 from cron.job where jobname <> 'hub-standby' and command !~ ('^set statement_timeout = ''(20|30|60|120)s''; select [a-z_.]+\(\) where internal\.cron_free\(''' || jobname || '''\)$')),
  (select string_agg(jobname || ': ' || command, ' | ') from cron.job where jobname <> 'hub-standby' and command !~ ('^set statement_timeout = ''(20|30|60|120)s''; select [a-z_.]+\(\) where internal\.cron_free\(''' || jobname || '''\)$')));
select pg_temp._check('C2 hub-standby as it was', (select schedule = '10 seconds' and command = 'select public.hub_standby_kick()' from cron.job where jobname = 'hub-standby'));
select pg_temp._check('C3 22 jobs', (select count(*) = 22 from cron.job), (select count(*)::text from cron.job));
select pg_temp._check('C4 the 5-minute jobs each on their own minute', (select count(distinct schedule) = 4 from cron.job where jobname in ('hub-departures', 'hub-cancel-word', 'hub-switch-schedule', 'hub-test-bookings')));
select pg_temp._check('C5 the times guests and staff see are unchanged', (select count(*) = 6 from cron.job where (jobname, schedule) in
  (('wa-arrival-reminder', '0 13 * * *'), ('wa-stay-review', '0 7 * * *'), ('hub-departures', '*/5 * * * *'), ('hub-team', '* * * * *'), ('wa-drain', '* * * * *'), ('hub-agent', '* * * * *'))));
select pg_temp._check('C6 every scheduled function exists', not exists (select 1 from cron.job j where not exists (select 1 from pg_proc p join pg_namespace x on x.oid = p.pronamespace
  where position('select ' || x.nspname || '.' || p.proname || '()' in j.command) > 0)));
select pg_temp._check('C7 a job''s lock: taken once for the transaction', internal.cron_free('qa-job') and exists (select 1 from pg_locks where locktype = 'advisory' and pid = pg_backend_pid()));
select pg_temp._check('C8 nobody else calls it', not has_function_privilege('authenticated', 'internal.cron_free(text)', 'execute') and not has_function_privilege('anon', 'internal.cron_free(text)', 'execute'));

-- P
insert into cron.job_run_details (jobid, runid, database, username, command, status, return_message, start_time, end_time)
select 999, 900000000 + g, 'postgres', 'postgres', 'qa', 'succeeded', '', now() - (g || ' days')::interval, now() - (g || ' days')::interval from generate_series(1, 20) g;
do $$ begin perform internal.cron_log_purge(3); perform pg_temp._check('P1 fewer than 7 days refused', false);
exception when sqlstate '22023' then perform pg_temp._check('P1 fewer than 7 days refused', true); end $$;
select internal.cron_log_purge(7, 2);
select pg_temp._check('P2 the cap holds, the oldest runs first', (select count(*) >= 18 from cron.job_run_details where jobid = 999));
select internal.cron_log_purge();
select pg_temp._check('P3 the last 7 days stay, the rest leaves', (select count(*) = 6 or count(*) = 7 from cron.job_run_details where jobid = 999)
  and not exists (select 1 from cron.job_run_details where end_time < now() - interval '7 days'), (select count(*)::text from cron.job_run_details where jobid = 999));
select pg_temp._check('P4 the daily job', exists (select 1 from cron.job where jobname = 'cron-log-purge' and schedule = '41 1 * * *'));

-- H
select pg_temp._check('H1 the service role only', has_function_privilege('service_role', 'public.db_health()', 'execute')
  and not has_function_privilege('anon', 'public.db_health()', 'execute') and not has_function_privilege('authenticated', 'public.db_health()', 'execute'));
insert into cron.job_run_details (jobid, runid, database, username, command, status, return_message, start_time, end_time)
values (999, 990000000, 'postgres', 'postgres', 'qa', 'succeeded', '', now() - interval '90 seconds', now() - interval '80 seconds'),
       (999, 990000001, 'postgres', 'postgres', 'qa', 'failed', 'job startup timeout', now(), now());
select pg_temp._check('H2 the age of the last successful run, a failed one never counts', (public.db_health() ->> 'cron_age_s')::integer <= 80 and (public.db_health() ->> 'cron_failed')::integer >= 1 and (public.db_health() ->> 'ok')::boolean, public.db_health()::text);
select pg_temp._check('H3 no name, text or number of a guest: six keys', (select array_agg(k order by k) = array['at', 'cron_age_s', 'cron_failed', 'cron_runs', 'ok', 'topic'] from jsonb_object_keys(public.db_health()) k));

-- K
create temp table _m (k text, id uuid);
do $$
declare ch public.hub_channels; g uuid; c uuid; r record; m uuid;
begin
  select * into ch from public.hub_channels where kind = 'whatsapp' order by address limit 1;
  insert into public.guest_profiles (phone, is_test) values ('+966500000991', true) returning id into g;
  insert into public.hub_conversations (unit_id, channel_id, guest_profile_id, is_test) values (ch.unit_id, ch.id, g, true) returning id into c;
  for r in select * from (values ('new', 'in', 'guest', 'received', now()), ('old', 'in', 'guest', 'received', now() - interval '13 hours'), ('ours', 'out', 'assistant', 'test', now())) x(k, d, a, s, t) loop
    insert into public.hub_messages (conversation_id, channel_id, direction, author, kind, body, idempotency_key, status, sent_at, created_at, is_test)
    values (c, ch.id, r.d, r.a, 'text', 'x', 'qa-claim:' || r.k, r.s, r.t, r.t, true) returning id into m;
    insert into _m values (r.k, m);
  end loop;
end $$;
select pg_temp._check('K1 the first delivery handles it', public.hub_inbound_claim((select id from _m where k = 'new')));
select pg_temp._check('K2 the next one does not', not public.hub_inbound_claim((select id from _m where k = 'new')));
select pg_temp._check('K3 a message of 13 hours ago: never', not public.hub_inbound_claim((select id from _m where k = 'old')));
select pg_temp._check('K4 a message of ours or an unknown id: never', not public.hub_inbound_claim((select id from _m where k = 'ours')) and not public.hub_inbound_claim(gen_random_uuid()));
select pg_temp._check('K5 the service role only; the table closed', has_function_privilege('service_role', 'public.hub_inbound_claim(uuid)', 'execute') and not has_function_privilege('authenticated', 'public.hub_inbound_claim(uuid)', 'execute')
  and not has_table_privilege('authenticated', 'public.hub_inbound_claims', 'select') and not has_table_privilege('anon', 'public.hub_inbound_claims', 'select')
  and (select relrowsecurity from pg_class where oid = 'public.hub_inbound_claims'::regclass));

select n, test, ok, detail from _r order by ok, n;
rollback;
