-- Undo of 20261227200200_db_watch (DECISIONS.md 2026-12-27): the job off, db_health as in 20261227100000_db_load_guard. The one-row
-- table and the topic in Vault stay, unread (to remove the topic: select vault.delete_secret by its id, by hand).
begin;
select cron.unschedule('db-watch');
create or replace function public.db_health()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('ok', true, 'at', now(),
           'cron_age_s', extract(epoch from now() - max(r.end_time) filter (where r.status = 'succeeded'))::integer,
           'cron_runs', count(*), 'cron_failed', count(*) filter (where r.status = 'failed'))
    from (select d.status, d.end_time from cron.job_run_details d order by d.runid desc limit 300) r
$$;
commit;
