-- Who watches the watch (Ahmed, 27 Dec 2026 — DECISIONS.md 2026-12-27 «Late messages, and three follow-ups of the stall»). The
-- watch outside Supabase is a chain of GitHub runs 10 minutes apart; if it breaks, only GitHub's late schedule starts it again
-- and nobody is told. From now on the database remembers the last time it was asked (public.db_health), and a pg_cron job tells
-- Ahmed's phone — the same ntfy topic — when nobody asked for 45 minutes, once, and once when the questions are back.
--   - the database can only push while it runs itself: a stall of its own is the other watch's; after one, the 45 minutes start
--     again, so a stall is never reported as a broken watch;
--   - a push ntfy did not take is tried again at the next run, three times at most;
--   - the topic is a secret: GitHub's watch hands it over once (public.db_watch_topic, service role), Vault keeps it, and only
--     the first characters of its hash are ever answered, so a topic changed in GitHub is followed.
-- Undo: docs/db-watch-undo.sql.
set lock_timeout = '10s';

create table if not exists internal.db_watch (
  one boolean primary key default true check (one),
  asked_at timestamptz,
  -- the database has been awake without a break since then (its own job ran)
  awake_since timestamptz not null default now(),
  ticked_at timestamptz not null default now(),
  -- the push that said the watch is silent (NULL = none is out)
  told_at timestamptz,
  topic_mark text,
  push jsonb,
  push_id bigint,
  push_tries integer not null default 0
);
comment on table internal.db_watch is 'One row: when the watch outside Supabase last asked public.db_health, and the push that says it stopped. No secret (the ntfy topic is in Vault).';
alter table internal.db_watch enable row level security;
revoke all on internal.db_watch from public, anon, authenticated;
insert into internal.db_watch (one) values (true) on conflict do nothing;

-- the health question: as before, and it leaves its time. A database that cannot write is not well
create or replace function public.db_health()
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_ok boolean := true;
  v_mark text;
  j jsonb;
begin
  begin
    set local lock_timeout = '3s';
    update internal.db_watch set asked_at = now() where one returning topic_mark into v_mark;
  exception when others then
    v_ok := false;
  end;
  select jsonb_build_object('ok', v_ok, 'at', now(),
           'cron_age_s', extract(epoch from now() - max(r.end_time) filter (where r.status = 'succeeded'))::integer,
           'cron_runs', count(*), 'cron_failed', count(*) filter (where r.status = 'failed'), 'topic', v_mark)
    into j from (select d.status, d.end_time from cron.job_run_details d order by d.runid desc limit 300) r;
  return j;
end;
$$;
revoke all on function public.db_health() from public, anon, authenticated;
grant execute on function public.db_health() to service_role;

-- GitHub's watch hands over its ntfy topic (the repository secret NTFY_TOPIC)
create or replace function public.db_watch_topic(p_topic text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if coalesce(p_topic, '') !~ '^[A-Za-z0-9_-]{8,64}$' then raise exception 'db_watch_topic' using errcode = '22023'; end if;
  select s.id into v_id from vault.secrets s where s.name = 'ntfy_topic';
  if v_id is null then
    perform vault.create_secret(p_topic, 'ntfy_topic', 'The ntfy topic of the health watch, handed over by GitHub (27 Dec 2026)');
  else
    perform vault.update_secret(v_id, p_topic);
  end if;
  update internal.db_watch set topic_mark = left(encode(extensions.digest(p_topic, 'sha256'), 'hex'), 12) where one;
  return true;
end;
$$;
revoke all on function public.db_watch_topic(text) from public, anon, authenticated;
grant execute on function public.db_watch_topic(text) to service_role;

create or replace function internal.db_watch_push(p_push jsonb) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_topic text := internal.vault_value('ntfy_topic');
begin
  if v_topic is null then return null; end if;
  return net.http_post(url := 'https://ntfy.sh/', body := p_push || jsonb_build_object('topic', v_topic), timeout_milliseconds := 15000);
end;
$$;

create or replace function internal.db_watch_tick(p_now timestamptz default now()) returns text
language plpgsql security definer set search_path = '' as $$
declare
  w internal.db_watch;
  v_push jsonb;
  v_out text := 'ok';
  v_status integer;
  v_seen boolean;
begin
  select * into w from internal.db_watch where one for update;
  -- its own runs are 10 to 20 minutes apart: a longer gap = the database itself stood still
  if p_now - w.ticked_at > interval '25 minutes' then w.awake_since := p_now; end if;
  if w.told_at is null and p_now - greatest(coalesce(w.asked_at, w.awake_since), w.awake_since) >= interval '45 minutes' then
    w.told_at := p_now;
    v_out := 'silent';
    v_push := jsonb_build_object('title', 'أرمادا: مراقبة قاعدة البيانات واقفة', 'priority', 4, 'tags', jsonb_build_array('warning'),
      'message', case when w.asked_at is null then 'لم يصل أي فحص حتى الآن.' else 'آخر فحص وصل الساعة ' || to_char(w.asked_at at time zone 'Asia/Riyadh', 'HH24:MI') || '.' end
        || E'\nالقاعدة نفسها شغالة، لكن لو وقفت مش هيوصلك إشعار.\nلتشغيل المراقبة من GitHub:\nActions > Database health every 10 minutes > Run workflow');
  elsif w.told_at is not null and w.asked_at > w.told_at then
    w.told_at := null;
    v_out := 'back';
    v_push := jsonb_build_object('title', 'أرمادا: مراقبة قاعدة البيانات رجعت تعمل', 'priority', 3, 'tags', jsonb_build_array('white_check_mark'),
      'message', 'آخر فحص وصل الساعة ' || to_char(w.asked_at at time zone 'Asia/Riyadh', 'HH24:MI') || '.');
  end if;
  if v_push is not null then
    w.push := v_push;
    w.push_tries := 1;
    w.push_id := internal.db_watch_push(v_push);
  elsif w.push is not null then
    -- the last push: taken, not answered yet, or to be tried again
    select r.status_code, true into v_status, v_seen from net._http_response r where r.id = w.push_id;
    if v_status between 200 and 299 then
      w.push := null;
    elsif w.push_tries >= 3 then
      w.push := null;
      v_out := 'push lost';
      raise warning 'db_watch: ntfy did not take the push after 3 tries';
    elsif w.push_id is null or v_seen then
      w.push_tries := w.push_tries + 1;
      w.push_id := internal.db_watch_push(w.push);
      v_out := 'push again';
    end if;
  end if;
  update internal.db_watch set awake_since = w.awake_since, ticked_at = p_now, told_at = w.told_at, push = w.push, push_id = w.push_id, push_tries = w.push_tries where one;
  return v_out;
end;
$$;
revoke all on function internal.db_watch_push(jsonb), internal.db_watch_tick(timestamptz) from public, anon, authenticated;

-- five times an hour, on minutes no other job but the every-minute ones starts at (:02 is the blog's)
select cron.schedule('db-watch', '12,22,32,42,52 * * * *', $$set statement_timeout = '20s'; select internal.db_watch_tick() where internal.cron_free('db-watch')$$);

reset lock_timeout;
