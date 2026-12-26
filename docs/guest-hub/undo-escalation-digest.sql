-- Undo of 20261226300000_guest_hub_escalation_digest (one email per escalated conversation, and info@'s copies, as before 26 Dec
-- 2026). Not a migration. The three definitions are the ones live before it; the two new functions (hub_escalation_digest_due,
-- hub_escalation_admin_release) stay, unused. To undo:
--   1. hub-agent first. `fn-release.mjs --rollback` alone cannot rebuild it (its worktree lacks the gitignored
--      content.generated.json — DECISIONS.md 8 Dec 2026, wa-automation v52). On main: put back the escalation parts of
--      supabase/functions/hub-agent/index.ts, booking-request/email.ts and content/ui.json as in 358e4d1 (the code of hub-agent
--      v88), run build.py, commit, then `node scripts/fn-release.mjs --deploy hub-agent`.
--   2. Copy this file into a NEW migration and push it. Never delete or edit the applied one.
create or replace function public.hub_agent_kick() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_due integer;
  v_lab integer;
  v_jobs integer;
  v_alerts integer;
  v_req bigint;
begin
  select count(*) into v_due from public.hub_turns t
   where (t.status = 'pending' and t.due_at <= now() - interval '20 seconds') or (t.status = 'running' and t.claimed_at < now() - interval '3 minutes');
  select count(*) into v_lab from public.hub_eval_results r join public.hub_eval_runs u on u.id = r.run_id
   where u.status in ('queued', 'running') and (r.status = 'pending' or (r.status = 'running' and r.claimed_at < now() - interval '4 minutes'));
  select count(*) into v_jobs from public.hub_card_jobs j where j.status = 'pending' or (j.status = 'running' and j.claimed_at < now() - interval '4 minutes');
  -- H7b: a «تعلّم:» the router's call missed
  v_jobs := v_jobs + (select count(*) from public.hub_teach_jobs t where t.status = 'pending' or (t.status = 'running' and t.claimed_at < now() - interval '4 minutes'));
  select count(*) into v_alerts from public.hub_alerts a where a.kind in ('flagged_wrong', 'spike') and a.sent_at is null and a.acknowledged_at is null and not a.is_test;
  -- the credit hold (29 Nov 2026): a notice due (held / recovered) or a probe due
  v_alerts := v_alerts + (select count(*) from public.hub_credit_holds h
                           where h.released_at is null and not h.is_test
                             and (h.held_notified_at is null or (h.recovered_at is not null and h.recovered_notified_at is null)
                                  or (h.recovered_at is null and coalesce(h.last_probe_at, h.started_at) <= now() - interval '30 minutes')));
  -- S2: a comment the inbound call missed, or a stuck one
  v_due := v_due + (select count(*) from public.hub_comments c where (c.state = 'new' and c.received_at <= now() - interval '20 seconds')
                                                                  or (c.state = 'processing' and c.claimed_at < now() - interval '3 minutes' and c.attempts < 3));
  if v_due + v_lab + v_jobs + v_alerts > 0 then v_req := internal.hub_agent_post('sweep'); end if;
  return jsonb_build_object('ok', true, 'due', v_due, 'lab', v_lab, 'jobs', v_jobs, 'alerts', v_alerts, 'request', v_req);
end;
$$;

create or replace function public.hub_escalation_admin_claim(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_to text[] := array(select u.email from public.staff s join auth.users u on u.id = s.user_id where s.active and s.role = 'admin' and u.email is not null order by u.email);
  v_on boolean := internal.hub_conv_alert_email_on();
  v_out jsonb;
begin
  with x as (update public.hub_alerts a set sent_at = p_now, sent_to = case when v_on then v_to else '{}' end,
                    payload = a.payload || jsonb_build_object('email', case when not v_on then 'off' when coalesce(array_length(v_to, 1), 0) = 0 then 'no_admin' else 'sent' end)
              where a.kind = 'escalation_admin' and a.acknowledged_at is null and a.sent_at is null and not a.is_test
             returning a.id, a.unit_id, a.payload, a.created_at)
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'unit_id', x.unit_id, 'unit_name', (select u.name_ar from public.hub_units u where u.id = x.unit_id),
           'conversation_id', x.payload ->> 'conversation_id', 'branch', x.payload ->> 'branch', 'reason', x.payload ->> 'reason', 'why', x.payload -> 'why', 'at', x.created_at)
           order by x.created_at), '[]') into v_out from x;
  return jsonb_build_object('items', v_out, 'recipients', to_jsonb(v_to), 'email_on', v_on);
end;
$$;

create or replace function public.hub_handoffs_unanswered_claim(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_on boolean := internal.hub_conv_alert_email_on();
  v_min integer := coalesce((select (s.value #>> '{}')::integer from public.settings s where s.key = 'hub_handoff_email_min'), 15);
  v_to text[] := '{}';
  r record;
  v_topic text;
  v_out jsonb := '[]'::jsonb;
begin
  if v_on then
    select coalesce(array_agg(x.email order by x.email), '{}') into v_to from public.booking_notification_recipients x where x.scope = 'hub_escalation' and x.active;
    if cardinality(v_to) = 0 then
      select coalesce(array_agg(x.email order by x.email), '{}') into v_to from public.booking_notification_recipients x where x.scope = 'hub_summary' and x.active;
    end if;
  end if;
  for r in select h.id, h.conversation_id, h.unit_id, h.created_at, h.reason, c.topics, coalesce(c.branch_slug, u.branch_slug) as branch, u.kind as unit_kind,
                  u.name_ar as unit_name
             from public.hub_handoffs h join public.hub_conversations c on c.id = h.conversation_id join public.hub_units u on u.id = h.unit_id
            where not h.is_test and not coalesce(h.extra, false) and h.first_reply_at is null and h.closed_at is null and h.unanswered_at is null
              and h.created_at <= p_now - make_interval(mins => v_min) and h.created_at > p_now - interval '2 days'
              and c.state = 'human' and not c.is_test
            order by h.created_at limit 20
            for update of h skip locked loop
    update public.hub_handoffs set unanswered_at = p_now where id = r.id;
    select string_agg(t.label_ar, '، ' order by t.label_ar) into v_topic from public.hub_topics t where t.key = any (coalesce(r.topics, '{}'));
    insert into public.hub_alerts (kind, unit_id, payload)
    values ('handoff_unanswered', r.unit_id, jsonb_build_object('item', r.id::text, 'conversation_id', r.conversation_id, 'branch', r.branch, 'reason', r.reason, 'topic', v_topic)
                                             || case when v_on then '{}'::jsonb else jsonb_build_object('email', 'switch_off') end)
    on conflict do nothing;
    if v_on then
      v_out := v_out || jsonb_build_object('handoff', r.id, 'conversation_id', r.conversation_id, 'short', upper(left(replace(r.conversation_id::text, '-', ''), 8)),
        'branch', r.branch, 'unit_kind', r.unit_kind, 'unit_name', r.unit_name, 'reason', r.reason, 'topic', v_topic,
        'waiting_min', floor(extract(epoch from p_now - r.created_at) / 60)::integer, 'minutes', v_min);
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'items', v_out, 'recipients', to_jsonb(v_to), 'email_on', v_on);
end;
$$;
