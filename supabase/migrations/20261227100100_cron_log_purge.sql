-- The log of pg_cron, emptied daily (Ahmed, 27 Dec 2026 in his brief: «Ahmed approves deleting these log rows only» —
-- DECISIONS.md 2026-12-27 «The database stall»). Nothing is deleted when this file is applied: the job runs at 04:41 Riyadh.
-- The rows of cron.job_run_details older than 7 days and nothing else. After 20261227100000_db_load_guard (internal.cron_free).
-- Undo: docs/db-load-guard-undo.sql.
set lock_timeout = '10s';

-- 619,595 rows on 27 Dec 2026 and never emptied. At most 100,000 a night, the oldest first: the backlog leaves in about a week
create or replace function internal.cron_log_purge(p_days integer default 7, p_limit integer default 100000)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_n integer;
begin
  if p_days is null or p_days < 7 then raise exception 'cron_log_purge: at least 7 days are kept' using errcode = '22023'; end if;
  delete from cron.job_run_details d
   where d.runid in (select x.runid from cron.job_run_details x
                      where coalesce(x.end_time, x.start_time) < now() - make_interval(days => p_days)
                      order by x.runid limit least(greatest(coalesce(p_limit, 0), 0), 200000));
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function internal.cron_log_purge(integer, integer) from public, anon, authenticated;
select cron.schedule('cron-log-purge', '41 1 * * *', $c$set statement_timeout = '120s'; select internal.cron_log_purge() where internal.cron_free('cron-log-purge')$c$);
