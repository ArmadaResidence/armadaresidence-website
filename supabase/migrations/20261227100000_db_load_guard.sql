-- The database stall of 27 Dec 2026: less load (Ahmed, 27 Dec 2026 — DECISIONS.md 2026-12-27 «The database stall»).
--   1. three partial indexes on hub_messages: the inbox's drafts, the held answers of hub_inbox_tick, a delivery status by
--      its YCloud id (each read the whole table or the whole index);
--   2. public.hub_inbox_list: the same rows, counts and permissions; the wide columns are read for the page's rows only, and
--      the query is planned for the filters actually chosen (the plan kept for every filter was twice as slow);
--   3. pg_cron: every job but hub-standby gets a statement timeout and steps aside while its previous run is still going,
--      and the jobs that started together on the same minute are spread. The times guests and staff see are unchanged
--      (the arrival reminder, the review request, «قائمة المغادرين», the 08:00 report);
--   4. cron.job_run_details: a daily purge of the rows older than 7 days (Ahmed approved deleting these log rows only);
--   5. public.db_health: one light question for the monitor outside Supabase (service role only);
--   6. public.hub_inbound_claims / hub_inbound_claim: a WhatsApp message delivered again is handled once, by whichever
--      delivery comes first after it is stored (wa-automation answers YCloud only once the message is stored).
-- Undo: docs/db-load-guard-undo.sql (tested on a preview branch). hub-standby is untouched (a change is only proposed).
set lock_timeout = '10s';

-- ───────────── 1. indexes ─────────────
create index if not exists hub_messages_pending_approval on public.hub_messages (conversation_id) where status = 'pending_approval';
create index if not exists hub_messages_held on public.hub_messages (conversation_id) where status = 'held';
create index if not exists hub_messages_provider_id on public.hub_messages (provider_message_id) where provider_message_id is not null;

-- ───────────── 2. the inbox list ─────────────
create or replace function public.hub_inbox_list(p jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' set plan_cache_mode = force_custom_plan as $$
declare
  v_tab text := coalesce(nullif(p ->> 'tab', ''), 'waiting');
  v_q text := btrim(coalesce(p ->> 'q', ''));
  v_digits text := regexp_replace(coalesce(p ->> 'q', ''), '[^0-9]', '', 'g');
  v_limit integer := least(greatest(coalesce((p ->> 'limit')::integer, 50), 1), 200);
  v_before timestamptz := nullif(p ->> 'before', '')::timestamptz;
  v_blocked boolean := coalesce((p ->> 'blocked')::boolean, false);
  v_rows jsonb;
  v_more boolean;
  v_counts jsonb;
  v_units jsonb;
  -- 24 Dec 2026: the units whose conversations this user reads, worked out once (was: per conversation)
  v_ok uuid[];
begin
  if not internal.can('inbox', 'view') then raise exception 'not allowed' using errcode = '42501'; end if;
  if v_tab not in ('waiting', 'assistant', 'drafts', 'all', 'closed') then raise exception 'hub_tab' using errcode = '22023'; end if;
  v_ok := internal.hub_visible_units('view');
  with base as (
    -- 27 Dec 2026: only what the counts and the order need; the conversation, its unit and its guest are read below for the
    -- rows of the page alone (every conversation with its whole guest was over the working memory: temporary files on disk)
    select c.id,
           -- 30 Nov 2026: «بانتظار موظف» = internal.hub_is_waiting (a failed send of ours too); «تعذّر الإرسال» its own filter
           c.state <> 'closed' and internal.hub_is_waiting(c) as t_waiting,
           c.state <> 'closed' and c.send_failed_at is not null as t_failed,
           c.state not in ('human', 'closed') as t_assistant,
           exists (select 1 from public.hub_messages d where d.conversation_id = c.id and d.status = 'pending_approval') as t_drafts,
           c.state = 'closed' as t_closed,
           greatest(coalesce(c.last_guest_at, c.created_at), coalesce(c.last_staff_at, c.created_at), coalesce(c.last_assistant_at, c.created_at), c.created_at) as last_at
      from public.hub_conversations c
      join public.hub_units u on u.id = c.unit_id
      join public.hub_channels ch on ch.id = c.channel_id
      join public.guest_profiles g on g.id = c.guest_profile_id
     where c.unit_id = any (v_ok)
       and (g.hub_blocked_at is not null) = v_blocked
       and (nullif(p ->> 'unit', '') is null or u.id::text = p ->> 'unit' or u.key = p ->> 'unit')
       and (nullif(p ->> 'state', '') is null or c.state = p ->> 'state')
       and (nullif(p ->> 'channel', '') is null or ch.kind = p ->> 'channel')
       -- Ahmed, 26 Dec 2026: Malay and Indonesian guests (guest_language beside language = 'en') have their own choice
       and (nullif(p ->> 'language', '') is null
            or (p ->> 'language' in ('ms', 'id') and c.guest_language = p ->> 'language')
            or (p ->> 'language' not in ('ms', 'id') and c.guest_language is null and coalesce(c.language, g.language) = p ->> 'language'))
       and (nullif(p ->> 'topic', '') is null or (p ->> 'topic') = any (c.topics))
       and (nullif(p ->> 'tag', '') is null or (p ->> 'tag') = any (c.tags))
       and (not coalesce((p ->> 'failed')::boolean, false) or (c.state <> 'closed' and c.send_failed_at is not null))
       and (nullif(p ->> 'owner', '') is null
            or (p ->> 'owner' = 'me' and c.owner_kind = 'staff' and c.owner_staff_id = auth.uid())
            or (p ->> 'owner' = 'none' and c.owner_kind is null)
            or (p ->> 'owner' in ('phone', 'assistant') and c.owner_kind = p ->> 'owner')
            or (c.owner_staff_id::text = p ->> 'owner'))
       and (v_q = ''
            or (v_q ~* '^AR-' and exists (select 1 from public.reservations r where r.profile_id = g.id and r.ref ilike v_q || '%'))
            or (v_q !~* '^AR-' and (coalesce(g.name, '') ilike '%' || v_q || '%' or coalesce(g.wa_profile_name, '') ilike '%' || v_q || '%'
                                    or (char_length(v_digits) >= 3 and coalesce(g.phone, '') like '%' || v_digits || '%'))))
  ),
  counts as (
    select jsonb_build_object('waiting', count(*) filter (where t_waiting), 'assistant', count(*) filter (where t_assistant),
                              'drafts', count(*) filter (where t_drafts), 'all', count(*) filter (where not t_closed), 'closed', count(*) filter (where t_closed),
                              'failed', count(*) filter (where t_failed)) as j
      from base
  ),
  -- 30 Nov 2026: in «بانتظار موظف» the failed sends come first, all of them on the first page; the rest by time, paged
  page as (
    (select b.*, 0 as grp from base b where v_tab = 'waiting' and b.t_failed and v_before is null)
    union all
    (select b.*, 1 as grp from base b
      where ((v_tab = 'waiting' and b.t_waiting and not b.t_failed) or (v_tab = 'assistant' and b.t_assistant) or (v_tab = 'drafts' and b.t_drafts)
             or (v_tab = 'all' and not b.t_closed) or (v_tab = 'closed' and b.t_closed))
        and (v_before is null or b.last_at < v_before)
      order by b.last_at desc, b.id desc
      limit v_limit + 1)
  ),
  shown as (
    select p.grp, p.last_at, p.t_failed, c.*, u.key as unit_key, coalesce(v.name_ar, u.name_ar) as unit_name, ch.kind as channel_kind, g as gp
      from page p
      join public.hub_conversations c on c.id = p.id
      join public.hub_units u on u.id = c.unit_id
      left join public.dining_venues v on v.id = u.dining_venue_id
      join public.hub_channels ch on ch.id = c.channel_id
      join public.guest_profiles g on g.id = c.guest_profile_id
  )
  select (select j from counts),
         coalesce((select jsonb_agg(jsonb_build_object(
           'id', x.id, 'unit_id', x.unit_id, 'unit_key', x.unit_key, 'unit_name', x.unit_name, 'channel_kind', x.channel_kind,
           'state', x.state, 'owner_kind', x.owner_kind, 'owner_staff_id', x.owner_staff_id, 'owner_name', internal.staff_name(x.owner_staff_id),
           'tags', to_jsonb(x.tags), 'topics', to_jsonb(x.topics), 'priority', x.priority, 'language', coalesce(x.language, (x.gp).language),
           'waiting_since', x.waiting_since, 'window_expires_at', x.window_expires_at, 'standby_until', internal.hub_standby_until(x.id), 'is_test', x.is_test, 'blocked', (x.gp).hub_blocked_at is not null,
           'name', internal.hub_guest_label(x.gp), 'phone_last4', right(coalesce((x.gp).phone, ''), 4), 'last_at', x.last_at,
           -- 30 Nov 2026: «تعذّر الإرسال» — the code (its Arabic reason and next step in the dashboard), never a text
           'send_failed', case when x.t_failed then (select jsonb_build_object('at', x.send_failed_at, 'code', f.error_code, 'class', internal.hub_send_error_class(f.error_code),
                                                                         'author', f.author, 'window_open', coalesce(x.window_expires_at > now(), false))
                                                     from public.hub_messages f where f.id = x.send_failed_message) end,
           'unread', (select count(*) from public.hub_messages i where i.conversation_id = x.id and i.direction = 'in'
                        and i.sent_at > coalesce(greatest(x.last_staff_at, x.last_assistant_at), '-infinity'::timestamptz)),
           'last', (select jsonb_build_object('author', l.author, 'kind', l.kind, 'line', left(split_part(coalesce(l.body, ''), chr(10), 1), 120), 'at', l.sent_at)
                      from public.hub_messages l where l.conversation_id = x.id and l.kind <> 'note' order by l.sent_at desc, l.created_at desc limit 1))
           order by x.grp, x.last_at desc, x.id desc) from shown x), '[]'::jsonb),
         (select count(*) > v_limit from page where grp = 1)
    into v_counts, v_rows, v_more;
  select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'key', u.key, 'kind', u.kind, 'name', coalesce(v.name_ar, u.name_ar), 'status', u.status) order by u.sort), '[]') into v_units
    from public.hub_units u left join public.dining_venues v on v.id = u.dining_venue_id where internal.can_unit(u.id, 'view')
       or (u.kind = 'brand' and exists (select 1 from public.hub_conversations y where y.unit_id = u.id and y.unit_id = any (v_ok)));
  return jsonb_build_object('rows', case when v_more then v_rows - (jsonb_array_length(v_rows) - 1) else v_rows end,
                            'more', v_more, 'counts', v_counts, 'units', v_units, 'timers', internal.hub_timers(),
                            'inbox_on', internal.hub_setting_bool('hub_inbox_on'), 'can_edit', internal.can('inbox', 'edit'));
end;
$$;

-- ───────────── 3. pg_cron ─────────────
-- true once per transaction and job: false while a run of the same job is still going (its lock ends with its transaction)
create or replace function internal.cron_free(p_job text)
returns boolean language sql volatile set search_path = '' as $$
  select pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('armada-cron:' || p_job, 0))
$$;
revoke all on function internal.cron_free(text) from public, anon, authenticated;

do $$
declare r record;
begin
  for r in select * from (values
    -- every minute: the WhatsApp queue, the assistant's sweep, the staff alerts and the daily report
    ('wa-drain',                    '* * * * *',     'public.wa_drain_tick()',                20),
    ('hub-agent',                   '* * * * *',     'public.hub_agent_kick()',               20),
    ('hub-team',                    '* * * * *',     'public.hub_team_cron()',                20),
    -- every 2 minutes, the odd ones (was the even ones, with every 5-minute job on the tens)
    ('hub-inbox',                   '1-59/2 * * * *', 'public.hub_inbox_tick()',              20),
    -- every 5 minutes, each on its own minute (all four were on :00, :05 …); the departures keep theirs (09:30, 19:00, 10:00)
    ('hub-departures',              '*/5 * * * *',   'public.hub_departures_tick()',          30),
    ('hub-cancel-word',             '1-59/5 * * * *', 'public.hub_cancel_word_tick()',        20),
    ('hub-switch-schedule',         '3-59/5 * * * *', 'internal.hub_switch_schedule_tick()',  20),
    ('hub-test-bookings',           '4-59/5 * * * *', 'internal.hub_test_bookings_tick()',    20),
    ('job-applications-sweep',      '8-59/15 * * * *', 'public.job_applications_kick()',      20),
    -- hourly
    ('blog-due-hourly',             '2 * * * *',     'public.blog_due_tick()',                20),
    ('job-applications-purge',      '7 * * * *',     'public.job_applications_purge()',       30),
    ('hub-radar',                   '17 * * * *',    'public.hub_radar_tick()',               60),
    -- daily: 16:00 and 10:00 Riyadh as before; hub-expiry leaves 08:00 to the daily report
    ('wa-arrival-reminder',         '0 13 * * *',    'public.wa_arrival_tick()',              60),
    ('wa-stay-review',              '0 7 * * *',     'public.wa_review_tick()',               60),
    ('hub-expiry',                  '6 5 * * *',     'public.hub_expiry_tick()',              60),
    ('hub-retention',               '37 2 * * *',    'public.hub_retention()',                120),
    ('hub-comments-retention',      '23 3 * * *',    'internal.hub_comments_retention()',     120),
    -- monthly
    ('partner-enquiries-retention', '23 2 1 * *',    'public.partner_enquiries_retention()',  120),
    ('guest-profiles-retention',    '41 2 1 * *',    'public.guests_retention()',             120)
  ) t(job, sched, fn, secs)
  loop
    perform cron.schedule(r.job, r.sched, format('set statement_timeout = %L; select %s where internal.cron_free(%L)', r.secs || 's', r.fn, r.job));
  end loop;
end $$;

-- ───────────── 4. the log of pg_cron ─────────────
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

-- ───────────── 5. the health question ─────────────
create or replace function public.db_health()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('ok', true, 'at', now(),
           'cron_age_s', extract(epoch from now() - max(r.end_time) filter (where r.status = 'succeeded'))::integer,
           'cron_runs', count(*), 'cron_failed', count(*) filter (where r.status = 'failed'))
    from (select d.status, d.end_time from cron.job_run_details d order by d.runid desc limit 300) r
$$;
revoke all on function public.db_health() from public, anon, authenticated;
grant execute on function public.db_health() to service_role;

-- ───────────── 6. a message delivered again is handled once ─────────────
create table if not exists public.hub_inbound_claims (
  message_id uuid primary key references public.hub_messages (id) on delete cascade,
  at timestamptz not null default now()
);
comment on table public.hub_inbound_claims is 'One row per WhatsApp message a delivery took to handle (the opt-out words, the held answers, the assistant''s turn). Ids and times only.';
alter table public.hub_inbound_claims enable row level security;
revoke all on public.hub_inbound_claims from public, anon, authenticated;
-- what was stored in the last 12 hours is already handled (YCloud delivers again for about 5 h 36 min at most)
insert into public.hub_inbound_claims (message_id)
select m.id from public.hub_messages m where m.direction = 'in' and m.created_at > now() - interval '12 hours'
on conflict do nothing;

-- true for the first delivery that asks; false for the others and for a message stored more than 12 hours ago
create or replace function public.hub_inbound_claim(p_message uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  insert into public.hub_inbound_claims (message_id)
  select m.id from public.hub_messages m where m.id = p_message and m.direction = 'in' and m.created_at > now() - interval '12 hours'
  on conflict do nothing;
  return found;
end;
$$;
revoke all on function public.hub_inbound_claim(uuid) from public, anon, authenticated;
grant execute on function public.hub_inbound_claim(uuid) to service_role;

reset lock_timeout;
