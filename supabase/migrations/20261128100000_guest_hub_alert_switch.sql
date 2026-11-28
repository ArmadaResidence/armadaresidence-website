-- Guest Hub — one switch for every conversation-alert email (Ahmed, 28 Nov 2026 — DECISIONS.md 2026-11-28 «Guest Hub:
-- one switch for every conversation-alert email»). Every UPDATE has a WHERE.
--
-- The bug: with «تنبيه التحويل بلا رد» (public.settings → hub_handoff_email) OFF since 28 Nov 2026 08:34 UTC, the branch
-- reception mailboxes still received «محادثة بانتظار الرد — … — AR-HUB-…» — public.hub_escalations_claim (H3, the waiting
-- email at hub_escalate_min = 30, wa-automation) never read the switch; neither did public.hub_complaint_claim (the
-- complaint email, hub-agent). Only the 27 Nov unanswered-transfer path (public.hub_handoffs_unanswered_claim) did.
--
-- The decision: while the switch is off NO conversation-alert email of any type goes to ANY mailbox (branch mailboxes,
-- info@, the social team, the admins of a test account). On, the info@ escalation follows 27 Nov 2026 (15 minutes with no
-- written team reply, the hub_escalation recipients else hub_summary = info@ only, plus the dashboard alert); the waiting
-- and complaint emails keep their H3 / H5 / S3 rules. The dashboard's alerts work in both states. A claim made while off
-- consumes its item (escalated_at / unanswered_at / the complaint alert), so nothing queued is emailed when it is switched
-- on later. Each claim answers email_on; the functions send only when it is true AND their own read of the switch at send
-- time is on (supabase/functions/_shared/hub/conv-alerts.ts).

create or replace function internal.hub_conv_alert_email_on() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select (s.value #>> '{}')::boolean from public.settings s where s.key = 'hub_handoff_email'), false)
$$;
revoke execute on function internal.hub_conv_alert_email_on() from public, anon, authenticated;

-- public.hub_escalations_claim (20261126800000_guest_hub_s3.sql) + the switch: off → the waiting period is consumed and
-- no recipient is handed out
create or replace function public.hub_escalations_claim(p_now timestamptz default now(), p_limit integer default 20) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_esc integer := internal.hub_setting_int('hub_escalate_min', 30);
  v_on boolean := internal.hub_conv_alert_email_on();
  r record;
  v_to text[];
  v_out jsonb := '[]'::jsonb;
begin
  for r in select c.id, c.state, c.waiting_since, u.branch_slug, u.kind as unit_kind, c.branch_slug as conv_branch, coalesce(v.name_ar, u.name_ar) as unit_name
             from public.hub_conversations c join public.hub_units u on u.id = c.unit_id left join public.dining_venues v on v.id = u.dining_venue_id
            where c.state = 'human' and c.waiting_since is not null and c.escalated_at is null and not c.is_test
              and c.waiting_since <= p_now - make_interval(mins => v_esc)
            order by c.waiting_since limit least(greatest(coalesce(p_limit, 20), 1), 100)
            for update of c skip locked loop
    update public.hub_conversations set escalated_at = p_now where id = r.id;
    if not v_on then
      -- Ahmed, 28 Nov 2026: the switch is off — consumed, never emailed
      continue;
    end if;
    select coalesce(array_agg(x.email order by x.email), '{}') into v_to from public.booking_notification_recipients x
     where x.scope = 'branch' and x.active and x.branch_slug = r.branch_slug;
    -- S1c (Ahmed, 25 Nov 2026): a test account's conversation emails only the active admins
    if internal.hub_tester_conversation(r.id) then
      v_to := array(select u.email from public.staff s join auth.users u on u.id = s.user_id where s.active and s.role = 'admin' and u.email is not null order by u.email);
    -- S8 (Ahmed, 26 Nov 2026): «السوشيال» → the social team, never a branch or central recipient
    elsif r.unit_kind = 'brand' then
      v_to := internal.hub_social_team_emails();
    elsif cardinality(v_to) = 0 then
      select coalesce(array_agg(x.email order by x.email), '{}') into v_to from public.booking_notification_recipients x where x.scope = 'central' and x.active;
    end if;
    v_out := v_out || jsonb_build_object('id', r.id, 'short', upper(left(replace(r.id::text, '-', ''), 8)), 'unit_name', r.unit_name, 'state', r.state,
                                         'waiting_min', floor(extract(epoch from p_now - r.waiting_since) / 60)::integer, 'recipients', to_jsonb(v_to),
                                         'email_on', true);
  end loop;
  return v_out;
end;
$$;

-- public.hub_complaint_claim (20261126800000_guest_hub_s3.sql) + the switch: off → the dashboard alert only
create or replace function public.hub_complaint_claim(p_conversation uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c public.hub_conversations;
  u public.hub_units;
  v_to text[];
  v_id uuid;
begin
  select * into c from public.hub_conversations where id = p_conversation;
  if c.id is null or c.is_test then return jsonb_build_object('ok', false, 'reason', 'test'); end if;
  select * into u from public.hub_units where id = c.unit_id;
  insert into public.hub_alerts (kind, unit_id, payload) values ('complaint', u.id, jsonb_build_object('item', c.id::text))
  on conflict do nothing returning id into v_id;
  if v_id is null then return jsonb_build_object('ok', false, 'reason', 'already'); end if;
  -- Ahmed, 28 Nov 2026: the switch is off — the alert stays in the dashboard, no email to anyone
  if not internal.hub_conv_alert_email_on() then
    update public.hub_alerts set sent_to = '{}', payload = payload || jsonb_build_object('email', 'switch_off') where id = v_id;
    return jsonb_build_object('ok', false, 'reason', 'switch_off', 'email_on', false);
  end if;
  select coalesce(array_agg(x.email order by x.email), '{}') into v_to from public.booking_notification_recipients x where x.scope = 'branch' and x.branch_slug = u.branch_slug and x.active;
  -- S8 (Ahmed, 26 Nov 2026): a complaint on «السوشيال» → the social team's addresses (a test account's → the admins, S1c)
  if u.kind = 'brand' then
    v_to := case when internal.hub_tester_conversation(c.id)
                 then array(select au.email from public.staff s join auth.users au on au.id = s.user_id where s.active and s.role = 'admin' and au.email is not null order by au.email)
                 else internal.hub_social_team_emails() end;
  elsif cardinality(v_to) = 0 then
    select coalesce(array_agg(x.email order by x.email), '{}') into v_to from public.booking_notification_recipients x where x.scope = 'central' and x.active;
  end if;
  update public.hub_alerts set sent_at = now(), sent_to = v_to where id = v_id;
  return jsonb_build_object('ok', true, 'id', c.id, 'short', upper(left(replace(c.id::text, '-', ''), 8)),
                            'unit_name', coalesce((select v.name_ar from public.dining_venues v where v.id = u.dining_venue_id), u.name_ar), 'recipients', to_jsonb(v_to),
                            'email_on', true);
end;
$$;

-- public.hub_handoffs_unanswered_claim (20261127400000_guest_hub_ads.sql): the dashboard alert in both states (it was
-- skipped while off); the email items and the recipients only while on. On = the 27 Nov 2026 decision unchanged: after
-- hub_handoff_email_min (15) minutes with no written team reply, the hub_escalation recipients, else hub_summary (info@).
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
revoke all on function public.hub_escalations_claim(timestamptz, integer), public.hub_complaint_claim(uuid),
  public.hub_handoffs_unanswered_claim(timestamptz) from public, anon, authenticated;
grant execute on function public.hub_escalations_claim(timestamptz, integer), public.hub_complaint_claim(uuid),
  public.hub_handoffs_unanswered_claim(timestamptz) to service_role;
