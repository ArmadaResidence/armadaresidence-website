-- Guest Hub — the price flow, typed booking requests, breakfast for visitors (Ahmed, 6 Dec 2026 — DECISIONS.md 2026-12-06
-- «Guest Hub: the price flow, typed booking requests, price conflicts»). The price flow, the price-conflict alert and the
-- breakfast prices for visitors live in the Edge Functions (machine.ts, engine.ts, booking.ts); this migration adds only the
-- database half of item 3: a booking request the guest TYPED and did not complete goes to reception after 30 quiet minutes
-- (hub_inbox_tick, every 2 minutes — reason typed_booking, tag «طلب حجز مكتوب», an internal note with the details); the
-- staff alert follows from the hand-off as for any other (internal.hub_conv_team_before / _after).
-- No setting, switch, template, email or fee changes. Every UPDATE carries a WHERE.

create or replace function public.hub_inbox_tick(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_human integer := internal.hub_setting_int('hub_human_close_hours', 72);
  v_idle integer := internal.hub_setting_int('hub_idle_close_hours', 24);
  v_esc integer := internal.hub_setting_int('hub_escalate_min', 30);
  v_t25 integer;
  v_t26 integer;
  v_typed integer;
  r record;
  v_due integer;
  v_req bigint;
  v_url text;
  v_token text;
begin
  perform set_config('app.actor', 'hub', true);
  -- T25: with staff, the last staff message hub_human_close_hours ago, no guest message waiting
  with s as (select c.id, c.is_test from public.hub_conversations c
              where c.state = 'human' and c.waiting_since is null and c.last_staff_at is not null and c.last_staff_at <= p_now - make_interval(hours => v_human)
                and c.send_failed_at is null
              for update skip locked),
       e as (insert into public.hub_conversation_events (conversation_id, kind, from_value, to_value, reason, at, is_test)
             select s.id, 'close', 'human', 'closed', 'human_timeout', p_now, s.is_test from s returning conversation_id)
  update public.hub_conversations c set state = 'closed', state_changed_at = p_now, closed_at = p_now, closed_by = null from s where c.id = s.id;
  get diagnostics v_t25 = row_count;
  -- 6 Dec 2026 (Ahmed — the conversation review, item 3): a booking request the guest TYPED (the stay's details written, not
  -- tapped — the open stay draft's _typed) and not completed: 30 minutes after the last message either way, with no booking
  -- made, the conversation goes to reception (hand-off reason typed_booking, tag «طلب حجز مكتوب», a note with the details) —
  -- never closed in silence. Nothing is sent to the guest. A test run's draft (sim) never counts.
  v_typed := 0;
  for r in select c.id, c.state, c.is_test, c.channel_id, d.fields from public.hub_conversations c
             join public.hub_drafts d on d.conversation_id = c.id and d.status = 'open' and d.kind = 'stay' and not d.sim
            where c.state in ('collecting', 'quoted', 'awaiting_confirmation') and c.send_failed_at is null
              and coalesce(d.fields ->> '_typed', '') = 'true' and d.reservation_id is null
              and greatest(coalesce(c.last_guest_at, c.created_at), coalesce(c.last_assistant_at, c.created_at), coalesce(c.last_staff_at, c.created_at), c.created_at)
                  <= p_now - interval '30 minutes'
              and not exists (select 1 from public.hub_turns t where t.conversation_id = c.id and t.status in ('pending', 'running'))
            for update of c skip locked
  loop
    insert into public.hub_conversation_events (conversation_id, kind, from_value, to_value, reason, at, is_test)
    values (r.id, 'handoff', r.state, 'human', 'typed_booking', p_now, r.is_test);
    update public.hub_conversations c
       set state_before_human = r.state, state = 'human', state_changed_at = p_now, human_reason = 'typed_booking', owner_kind = null, owner_staff_id = null,
           waiting_since = coalesce(c.waiting_since, p_now),
           tags = (select coalesce(array_agg(distinct x), '{}') from unnest(c.tags || array['typed_booking']) x)
     where c.id = r.id;
    insert into public.hub_messages (conversation_id, channel_id, direction, author, kind, body, payload, idempotency_key, status, sent_at, is_test)
    values (r.id, r.channel_id, 'out', 'system', 'note',
            'طلب حجز مكتوب لم يكتمل — تابع مع الضيف'
            || coalesce(' — الفرع: ' || case r.fields ->> 'branch' when 'airport-road' then 'طريق المطار' when 'shafa-road' then 'طريق الشفا' end, '')
            || coalesce(' · الوصول: ' || (r.fields ->> 'check_in'), '') || coalesce(' · المغادرة: ' || (r.fields ->> 'check_out'), '')
            || coalesce(' · البالغون: ' || (r.fields ->> 'adults'), '') || coalesce(' · الأطفال: ' || nullif(r.fields ->> 'children', '0'), '')
            || coalesce(' · الغرفة: ' || nullif(r.fields ->> 'room_type', 'any'), '')
            || coalesce(' · الإفطار: ' || case r.fields ->> 'breakfast' when 'with' then 'مع الإفطار' when 'without' then 'بدون إفطار' end, ''),
            jsonb_build_object('handoff_note', true, 'typed_booking', true), 'typed:' || r.id || ':' || to_char(p_now, 'YYYYMMDDHH24MISS'),
            case when r.is_test then 'test' else 'internal' end, p_now, r.is_test)
    on conflict (idempotency_key) do nothing;
    v_typed := v_typed + 1;
  end loop;
  -- T26: any other open state idle for hub_idle_close_hours (no message either way)
  with s as (select c.id, c.state, c.is_test from public.hub_conversations c
              where c.state not in ('human', 'closed') and c.send_failed_at is null
                and greatest(coalesce(c.last_guest_at, c.created_at), coalesce(c.last_staff_at, c.created_at), coalesce(c.last_assistant_at, c.created_at), c.created_at)
                    <= p_now - make_interval(hours => v_idle)
              for update skip locked),
       e as (insert into public.hub_conversation_events (conversation_id, kind, from_value, to_value, reason, at, is_test)
             select s.id, 'close', s.state, 'closed', 'idle', p_now, s.is_test from s returning conversation_id)
  update public.hub_conversations c set state = 'closed', state_changed_at = p_now, closed_at = p_now, closed_by = null, waiting_since = null from s where c.id = s.id;
  get diagnostics v_t26 = row_count;
  update public.hub_messages m set status = 'superseded'
   where m.status = 'held' and exists (select 1 from public.hub_conversations c where c.id = m.conversation_id and c.state = 'closed');
  -- the escalation email: wa-automation claims and sends (hub_escalations_claim)
  select count(*) into v_due from public.hub_conversations c
   where c.state = 'human' and c.waiting_since is not null and c.escalated_at is null and not c.is_test and c.waiting_since <= p_now - make_interval(mins => v_esc);
  if v_due > 0 then
    v_url := internal.vault_value('job_sweep_url');
    v_token := internal.vault_value('wa_cron_token');
    if coalesce(v_url, '') <> '' and coalesce(v_token, '') <> '' and v_url ~ '/functions/v1/' then
      v_req := net.http_post(
        url := regexp_replace(v_url, '/functions/v1/.*$', '/functions/v1/wa-automation'),
        body := jsonb_build_object('action', 'hub-escalate'),
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-armada-cron', v_token),
        timeout_milliseconds := 30000);
    end if;
  end if;
  return jsonb_build_object('ok', true, 'closed_human', v_t25, 'closed_idle', v_t26, 'typed_handoffs', v_typed, 'escalations_due', v_due, 'request', v_req);
end;
$$;
