-- Guest Hub — the escalation emails in one digest (Ahmed, 26 Dec 2026 in chat — DECISIONS.md 2026-12-26 «Guest Hub: one escalation
-- email»). Before: one email per escalated conversation to the system admin and a second one per conversation to info@ (the
-- morning-summary mailbox), all in a burst, because hub-agent claimed them only in a sweep started for other work.
--   1. public.hub_escalation_admin_claim hands out every escalation still waiting, for ONE email: the first at once, then at most
--      one in two hours (internal.hub_escalation_digest_due). A conversation the team answered meanwhile is left out.
--   2. public.hub_escalation_admin_release — the email was refused: its conversations wait for a new try 15 minutes later.
--   3. public.hub_agent_kick asks for a sweep when that digest is due, so it no longer waits for other work.
--   4. public.hub_handoffs_unanswered_claim: no fallback to the hub_summary mailbox (info@) any more — an email only to an
--      active hub_escalation recipient (none today). The dashboard alert is unchanged; so are the morning summary, the
--      reception's «محادثة بانتظار الرد» and the complaint email.
-- No switch, mode, licence, audience or recipient changes; no guest, booking or conversation row is written. No phone number or
-- address in this file. Every UPDATE carries a WHERE. Undo: docs/guest-hub/undo-escalation-digest.sql.

-- due: the conversation-alert emails are on, an escalation waits, and the last digest is two hours old. digest_at is written on
-- the alerts of each digest (the time of the email; after a refused one, set back so the next try comes 15 minutes later)
create function internal.hub_escalation_digest_due(p_now timestamptz default now()) returns boolean
language sql stable security definer set search_path = '' as $$
  select internal.hub_conv_alert_email_on()
     and exists (select 1 from public.hub_alerts a
                  where a.kind = 'escalation_admin' and a.acknowledged_at is null and a.sent_at is null and not a.is_test)
     and not exists (select 1 from public.hub_alerts a
                      where a.kind = 'escalation_admin' and not a.is_test and (a.payload ->> 'digest_at')::timestamptz > p_now - interval '2 hours')
$$;
revoke execute on function internal.hub_escalation_digest_due(timestamptz) from public, anon, authenticated;
grant execute on function internal.hub_escalation_digest_due(timestamptz) to postgres, service_role;

-- the switch off: as before, every alert is consumed with email «off» (never emailed when it is turned on later)
create or replace function public.hub_escalation_admin_claim(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_to text[] := array(select u.email from public.staff s join auth.users u on u.id = s.user_id where s.active and s.role = 'admin' and u.email is not null order by u.email);
  v_on boolean := internal.hub_conv_alert_email_on();
  v_out jsonb := '[]'::jsonb;
begin
  -- two sweeps at once: the second waits here, then finds the digest no longer due
  perform pg_advisory_xact_lock(hashtextextended('hub_escalation_digest', 0));
  if not v_on or internal.hub_escalation_digest_due(p_now) then
    with q as (select a.id, coalesce(h.created_at, a.created_at) as since, (h.first_reply_at is not null or h.closed_at is not null) as answered,
                      (select string_agg(t.label_ar, '، ' order by t.label_ar) from public.hub_topics t where t.key = any (coalesce(c.topics, '{}'))) as topic
                 from public.hub_alerts a
                 left join public.hub_handoffs h on h.id = (a.payload ->> 'handoff_id')::uuid
                 left join public.hub_conversations c on c.id = h.conversation_id
                where a.kind = 'escalation_admin' and a.acknowledged_at is null and a.sent_at is null and not a.is_test),
         m as (select q.*, case when not v_on then 'off' when coalesce(q.answered, false) then 'answered'
                                when cardinality(v_to) = 0 then 'no_admin' else 'sent' end as email from q),
         x as (update public.hub_alerts a
                  set sent_at = p_now, sent_to = case when m.email = 'sent' then v_to else '{}' end,
                      payload = a.payload || jsonb_build_object('email', m.email)
                                          || case when m.email = 'sent' then jsonb_build_object('digest_at', p_now) else '{}'::jsonb end
                 from m where a.id = m.id
               returning a.id, a.unit_id, a.payload, a.created_at, m.since, m.topic, m.email)
    select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'unit_id', x.unit_id, 'unit_name', (select u.name_ar from public.hub_units u where u.id = x.unit_id),
             'conversation_id', x.payload ->> 'conversation_id', 'branch', x.payload ->> 'branch', 'reason', x.payload ->> 'reason', 'topic', x.topic,
             'why', x.payload -> 'why', 'at', x.created_at, 'waiting_min', floor(extract(epoch from p_now - x.since) / 60)::integer)
             order by x.since, x.id) filter (where x.email <> 'answered'), '[]') into v_out from x;
  end if;
  return jsonb_build_object('items', v_out, 'recipients', to_jsonb(v_to), 'email_on', v_on);
end;
$$;
revoke all on function public.hub_escalation_admin_claim(timestamptz) from public, anon, authenticated;
grant execute on function public.hub_escalation_admin_claim(timestamptz) to service_role;

create function public.hub_escalation_admin_release(p_ids uuid[], p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_n integer;
begin
  update public.hub_alerts a
     set sent_at = null, sent_to = '{}',
         payload = a.payload || jsonb_build_object('email', 'failed', 'digest_at', p_now - interval '2 hours' + interval '15 minutes')
   where a.id = any (p_ids) and a.kind = 'escalation_admin' and a.payload ->> 'email' = 'sent' and a.sent_at is not null;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function public.hub_escalation_admin_release(uuid[], timestamptz) from public, anon, authenticated;
grant execute on function public.hub_escalation_admin_release(uuid[], timestamptz) to service_role;

-- public.hub_agent_kick (20261129100000_guest_hub_credit_hold.sql) + the digest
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
  -- 26 Dec 2026: the system admin's escalation digest is due (at most one sweep in two hours for it)
  if internal.hub_escalation_digest_due() then v_alerts := v_alerts + 1; end if;
  -- S2: a comment the inbound call missed, or a stuck one
  v_due := v_due + (select count(*) from public.hub_comments c where (c.state = 'new' and c.received_at <= now() - interval '20 seconds')
                                                                  or (c.state = 'processing' and c.claimed_at < now() - interval '3 minutes' and c.attempts < 3));
  if v_due + v_lab + v_jobs + v_alerts > 0 then v_req := internal.hub_agent_post('sweep'); end if;
  return jsonb_build_object('ok', true, 'due', v_due, 'lab', v_lab, 'jobs', v_jobs, 'alerts', v_alerts, 'request', v_req);
end;
$$;

-- public.hub_handoffs_unanswered_claim (20261128100000_guest_hub_alert_switch.sql) without the hub_summary fallback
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
                                             || case when not v_on then jsonb_build_object('email', 'switch_off') when cardinality(v_to) = 0 then jsonb_build_object('email', 'no_recipient') else '{}'::jsonb end)
    on conflict do nothing;
    if v_on and cardinality(v_to) > 0 then
      v_out := v_out || jsonb_build_object('handoff', r.id, 'conversation_id', r.conversation_id, 'short', upper(left(replace(r.conversation_id::text, '-', ''), 8)),
        'branch', r.branch, 'unit_kind', r.unit_kind, 'unit_name', r.unit_name, 'reason', r.reason, 'topic', v_topic,
        'waiting_min', floor(extract(epoch from p_now - r.created_at) / 60)::integer, 'minutes', v_min);
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'items', v_out, 'recipients', to_jsonb(v_to), 'email_on', v_on);
end;
$$;
