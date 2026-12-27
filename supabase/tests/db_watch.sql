-- Who watches the watch (27 Dec 2026 — migration 20261227200200_db_watch; DECISIONS.md 2026-12-27): db_health leaves its time;
-- 45 minutes without it → one push, one more when it is back; a stall of the database itself is no broken watch; a push ntfy
-- did not take is tried again, three times at most; the topic only in Vault. The clock is given (p_now); every push stays in the
-- queue of this transaction, which is ROLLED BACK: nothing is sent.
begin;
create temp table _r (n serial primary key, test text, ok boolean, detail text);
create function pg_temp._check(p_test text, p_ok boolean, p_detail text default null) returns void
language sql as $$ insert into _r (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
create function pg_temp._pushes() returns bigint language sql volatile as $$ select count(*) from net.http_request_queue where url = 'https://ntfy.sh/' $$;
create temp table _t (k text primary key, v text);
create function pg_temp._tick(p_k text, p_at interval) returns void language plpgsql as $$
begin
  insert into _t values (p_k, internal.db_watch_tick(now() + p_at) || ' ' || pg_temp._pushes()) on conflict (k) do update set v = excluded.v;
end $$;
create function pg_temp._v(p_k text) returns text language sql stable as $$ select v from _t where k = p_k $$;
-- net's queue is empty of ours; the watch as on its first day
update internal.db_watch set asked_at = null, awake_since = now(), ticked_at = now(), told_at = null, push = null, push_id = null, push_tries = 0, topic_mark = null where one;
do $$ begin if exists (select 1 from vault.secrets where name = 'ntfy_topic') then update vault.secrets set name = 'ntfy_topic_before' where name = 'ntfy_topic'; end if; end $$;

do $$ begin perform public.db_watch_topic('short'); perform pg_temp._check('W2 … anything else is refused', false);
exception when sqlstate '22023' then perform pg_temp._check('W2 … anything else is refused', true); end $$;
select public.db_watch_topic('qa-topic-000001');
select pg_temp._check('W3 in Vault, and db_health answers only the first characters of its hash', internal.vault_value('ntfy_topic') = 'qa-topic-000001'
  and public.db_health() ->> 'topic' = left(encode(extensions.digest('qa-topic-000001', 'sha256'), 'hex'), 12) and public.db_health()::text not like '%qa-topic%');
select public.db_watch_topic('qa-topic-000002');
select pg_temp._check('W4 a topic changed in GitHub replaces it', internal.vault_value('ntfy_topic') = 'qa-topic-000002' and (select count(*) = 1 from vault.secrets where name = 'ntfy_topic'));
select pg_temp._check('W5 db_health left its time', (select asked_at = now() from internal.db_watch));

select pg_temp._tick('t10', interval '10 minutes'), pg_temp._tick('t30', interval '30 minutes'), pg_temp._tick('t44', interval '44 minutes');
select pg_temp._check('W6 under 45 minutes: nothing', pg_temp._v('t44') = 'ok 0', pg_temp._v('t44'));
select pg_temp._tick('t46', interval '46 minutes');
select pg_temp._check('W7 45 minutes without a question → one push', pg_temp._v('t46') = 'silent 1', pg_temp._v('t46'));
select pg_temp._check('W8 … to the topic, with the time of the last question and what to do', (select b ->> 'topic' = 'qa-topic-000002' and b ->> 'message' like '%' || to_char(now() at time zone 'Asia/Riyadh', 'HH24:MI') || '%Run workflow' and b ->> 'message' !~ '[٠-٩]'
  from (select convert_from(body, 'UTF8')::jsonb as b from net.http_request_queue where url = 'https://ntfy.sh/' order by id desc limit 1) x));
select pg_temp._tick('t56', interval '56 minutes');
insert into net._http_response (id, status_code, created) select push_id, 200, now() from internal.db_watch;
select pg_temp._tick('t66', interval '66 minutes'), pg_temp._tick('t86', interval '86 minutes'), pg_temp._tick('t106', interval '106 minutes'), pg_temp._tick('t126', interval '126 minutes');
select pg_temp._check('W9 the silence goes on for hours → no second push', pg_temp._v('t126') = 'ok 1' and (select push is null from internal.db_watch), pg_temp._v('t126'));
update internal.db_watch set asked_at = now() + interval '130 minutes' where one;
select pg_temp._tick('t136', interval '136 minutes');
select pg_temp._check('W10 the questions are back → one push', pg_temp._v('t136') = 'back 2', pg_temp._v('t136'));
insert into net._http_response (id, status_code, created) select push_id, 200, now() from internal.db_watch;
select pg_temp._tick('t146', interval '146 minutes');
select pg_temp._check('W11 … and only one', pg_temp._v('t146') = 'ok 2', pg_temp._v('t146'));

-- the database itself stood still for 11 hours, and its first job runs before the watch asks again
select pg_temp._tick('s0', interval '13 hours');
select pg_temp._check('W12 after a stall of the database: no push, the 45 minutes start again', pg_temp._v('s0') = 'ok 2', pg_temp._v('s0'));
select pg_temp._tick('s1', interval '13 hours 20 minutes'), pg_temp._tick('s2', interval '13 hours 40 minutes');
select pg_temp._check('W13 … still nothing 40 minutes later', pg_temp._v('s2') = 'ok 2', pg_temp._v('s2'));
select pg_temp._tick('s3', interval '13 hours 50 minutes');
select pg_temp._check('W14 … and the push when the watch really did not come back', pg_temp._v('s3') = 'silent 3', pg_temp._v('s3'));
-- ntfy does not take it
insert into net._http_response (id, status_code, created) select push_id, 503, now() from internal.db_watch;
select pg_temp._tick('r1', interval '14 hours');
insert into net._http_response (id, status_code, error_msg, created) select push_id, null, 'timeout', now() from internal.db_watch;
select pg_temp._tick('r2', interval '14 hours 10 minutes');
insert into net._http_response (id, status_code, created) select push_id, 500, now() from internal.db_watch;
select pg_temp._tick('r3', interval '14 hours 20 minutes'), pg_temp._tick('r4', interval '14 hours 30 minutes');
select pg_temp._check('W15 a push ntfy refused is tried again at the next runs, three times in all', pg_temp._v('r1') = 'push again 4' and pg_temp._v('r2') = 'push again 5' and pg_temp._v('r3') = 'push lost 5' and pg_temp._v('r4') = 'ok 5',
  concat_ws(' | ', pg_temp._v('r1'), pg_temp._v('r2'), pg_temp._v('r3'), pg_temp._v('r4')));
select pg_temp._check('W16 the job: five times an hour, one run at a time', (select schedule = '12,22,32,42,52 * * * *' and command = 'set statement_timeout = ''20s''; select internal.db_watch_tick() where internal.cron_free(''db-watch'')' from cron.job where jobname = 'db-watch'));
select pg_temp._check('W17 the service role only; the row closed', has_function_privilege('service_role', 'public.db_health()', 'execute') and has_function_privilege('service_role', 'public.db_watch_topic(text)', 'execute')
  and not has_function_privilege('authenticated', 'public.db_watch_topic(text)', 'execute') and not has_function_privilege('anon', 'public.db_watch_topic(text)', 'execute')
  and not has_function_privilege('authenticated', 'internal.db_watch_tick(timestamptz)', 'execute') and not has_table_privilege('authenticated', 'internal.db_watch', 'select') and not has_table_privilege('anon', 'internal.db_watch', 'select'));
select n, test, ok, detail from _r order by ok, n;
rollback;
