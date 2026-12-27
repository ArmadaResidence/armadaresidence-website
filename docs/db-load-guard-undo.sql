-- Undo of 20261227100000_db_load_guard and 20261227100100_cron_log_purge (or of the first alone) (DECISIONS.md 2026-12-27 «The database stall»). Nothing runs this by itself.
-- FIRST release the earlier wa-automation (it no longer calls hub_inbound_claim): the commit before this change in
-- docs/guest-hub/releases.jsonl. The monitor (.github/workflows/db-health.yml) needs db_health: switch it off first.
begin;
drop index if exists public.hub_messages_pending_approval;
drop index if exists public.hub_messages_held;
drop index if exists public.hub_messages_provider_id;

-- pg_cron as it was
select cron.unschedule(jobid) from cron.job where jobname = 'cron-log-purge';
select cron.schedule('job-applications-purge', '7 * * * *', 'select public.job_applications_purge()');
select cron.schedule('job-applications-sweep', '*/15 * * * *', 'select public.job_applications_kick()');
select cron.schedule('blog-due-hourly', '2 * * * *', 'select public.blog_due_tick()');
select cron.schedule('partner-enquiries-retention', '23 2 1 * *', 'select public.partner_enquiries_retention()');
select cron.schedule('guest-profiles-retention', '41 2 1 * *', 'select public.guests_retention()');
select cron.schedule('wa-arrival-reminder', '0 13 * * *', 'select public.wa_arrival_tick()');
select cron.schedule('wa-stay-review', '0 7 * * *', 'select public.wa_review_tick()');
select cron.schedule('wa-drain', '* * * * *', 'select public.wa_drain_tick()');
select cron.schedule('hub-retention', '37 2 * * *', 'select public.hub_retention()');
select cron.schedule('hub-cancel-word', '*/5 * * * *', 'select public.hub_cancel_word_tick()');
select cron.schedule('hub-inbox', '*/2 * * * *', 'select public.hub_inbox_tick()');
select cron.schedule('hub-expiry', '0 5 * * *', 'select public.hub_expiry_tick()');
select cron.schedule('hub-agent', '* * * * *', 'select public.hub_agent_kick()');
select cron.schedule('hub-radar', '17 * * * *', 'select public.hub_radar_tick()');
select cron.schedule('hub-team', '* * * * *', 'select public.hub_team_cron()');
select cron.schedule('hub-test-bookings', '*/5 * * * *', 'select internal.hub_test_bookings_tick()');
select cron.schedule('hub-departures', '*/5 * * * *', 'select public.hub_departures_tick()');
select cron.schedule('hub-comments-retention', '23 3 * * *', 'select internal.hub_comments_retention()');
select cron.schedule('hub-switch-schedule', '*/5 * * * *', 'select internal.hub_switch_schedule_tick()');
drop function if exists internal.cron_log_purge(integer, integer);
drop function if exists internal.cron_free(text);
drop function if exists public.db_health();
drop function if exists public.hub_inbound_claim(uuid);
drop table if exists public.hub_inbound_claims;

-- the inbox list as it was (supabase/migrations/20261226100000_guest_hub_review26.sql)
create or replace function public.hub_inbox_list(p jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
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
    select c.*, u.key as unit_key, coalesce(v.name_ar, u.name_ar) as unit_name, ch.kind as channel_kind, g as gp,
           -- 30 Nov 2026: «بانتظار موظف» = internal.hub_is_waiting (a failed send of ours too); «تعذّر الإرسال» its own filter
           internal.hub_is_waiting(c) as t_waiting,
           c.state <> 'closed' and c.send_failed_at is not null as t_failed,
           c.state not in ('human', 'closed') as t_assistant,
           exists (select 1 from public.hub_messages d where d.conversation_id = c.id and d.status = 'pending_approval') as t_drafts,
           c.state = 'closed' as t_closed,
           greatest(coalesce(c.last_guest_at, c.created_at), coalesce(c.last_staff_at, c.created_at), coalesce(c.last_assistant_at, c.created_at), c.created_at) as last_at
      from public.hub_conversations c
      join public.hub_units u on u.id = c.unit_id
      left join public.dining_venues v on v.id = u.dining_venue_id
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
           order by x.grp, x.last_at desc, x.id desc) from page x), '[]'::jsonb),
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
commit;
