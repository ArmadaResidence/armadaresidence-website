-- Guest Hub: a complaint, a payment, an invoice, an identity document, a booking change or cancellation, a compensation, a problem
-- photo or a price objection is never released by age (Ahmed, 1 Jan 2027, in the planning chat: «keep … everything your extra rule
-- keeps open»). internal.hub_wait_verdict as of 20270101100000 with two conditions more: such a conversation is neither «stale»
-- (48 hours) nor «in_stay» (the day of the request is over) — a colleague answers it or closes it. No data is changed.
create or replace function internal.hub_wait_verdict(c public.hub_conversations, p_now timestamptz default now()) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  v_guest integer;          -- the guest's messages
  v_real timestamptz;       -- the last real request (stored at)
  v_any timestamptz;        -- the last message that waits for a reply, a greeting or «؟؟» included (sent at)
  v_any_in timestamptz;     -- … stored at
  v_tap boolean;            -- the last message is «سأغادر في موعدي»
  v_staff timestamptz;      -- the team's last message (dashboard or phone)
  v_auto timestamptz;       -- the last automatic message of the phone (Nazeel's link, the greeting)
  v_serve timestamptz;      -- the assistant's last completed answer
  v_team timestamptz;       -- its last «سيكمل معك الفريق» line
  v_leave timestamptz;      -- its «thank you for staying» line
  v_chat timestamptz;       -- any reply of the assistant
  v_last timestamptz := greatest(c.last_guest_at, c.reopened_at);
  v_old boolean;
begin
  v_old := coalesce(v_last, c.created_at) <= p_now - interval '48 hours' and coalesce(c.window_expires_at, '-infinity') <= p_now
           and not (c.state = 'human' and internal.hub_person_only(c.human_reason));
  -- a send of ours that failed, or a late message: a colleague's, until it is too old
  if c.state <> 'human' or c.send_failed_at is not null or c.late_since is not null then
    return case when v_old then 'stale' else 'open' end;
  end if;
  if c.reopened_at is null or c.reopened_at < greatest(c.last_guest_at, c.last_staff_at) then
    if c.human_reason = 'typed_booking' and c.owner_kind is null and coalesce(c.last_guest_at, '-infinity') <= c.state_changed_at then return 'lead'; end if;
    with g as (
      select m.created_at as cat, m.sent_at as sat, m.kind,
             coalesce(m.payload ->> 'button_id', '') like 'hubo:leave%' or coalesce(m.payload ->> 'button_id', '') in ('سأغادر في موعدي', 'Leaving as planned') as lv,
             m.kind = 'sticker' or (m.kind in ('text', 'audio') and not (m.payload ? 'button_id') and internal.hub_ack_text(coalesce(m.body, m.transcript))) as ack,
             m.kind in ('text', 'audio') and not (m.payload ? 'button_id') and internal.hub_nudge_text(coalesce(m.body, m.transcript)) as nudge,
             -- a message the assistant answered with small talk only asked for nothing
             exists (select 1 from public.hub_turns t where t.conversation_id = c.id and m.id = any (t.inbound_message_ids) and t.kind = 'reply' and t.status = 'done' and t.mode = 'live'
                        and jsonb_array_length(coalesce(t.decision -> 'actions', '[]'::jsonb)) > 0
                        and not exists (select 1 from jsonb_array_elements_text(t.decision -> 'actions') a where a not in ('chat', 'noop'))) as chat
        from public.hub_messages m
       where m.conversation_id = c.id and m.direction = 'in' and m.author = 'guest' and m.kind <> 'reaction'
         and not internal.hub_control_event(m.kind, m.payload) and not (m.payload ? 'unsent_at'))
    select count(*)::integer, max(g.cat) filter (where not (g.lv or g.ack or g.nudge or g.chat)), max(g.sat) filter (where not (g.lv or g.ack or g.chat)),
           max(g.cat) filter (where not (g.lv or g.ack or g.chat)), (array_agg(g.lv order by g.sat desc, g.cat desc))[1]
      into v_guest, v_real, v_any, v_any_in, v_tap from g;
    -- (a conversation made by hand, without a message: nothing to judge)
    if v_guest = 0 then return case when v_old then 'stale' else 'open' end; end if;
    with o as (
      select m.sent_at as sat, m.created_at as cat, m.author, m.payload,
             coalesce(m.body, '') ~* 'https?://([a-z0-9-]+\.)*nazeel\.net(/|\s|$)' as nazeel, coalesce(t.decision -> 'actions', '[]'::jsonb) as acts, t.id as turn
        from public.hub_messages m left join public.hub_turns t on t.id = m.turn_id
       where m.conversation_id = c.id and m.direction = 'out' and m.kind <> 'note' and m.status in ('accepted', 'sent', 'delivered', 'read')),
    k as (
      select o.*, coalesce((o.payload ->> 'notice')::boolean, false) or coalesce((o.payload ->> 'handoff')::boolean, false)
                  or o.acts ?| array['handoff', 'handoff_add', 'team_ack', 'extend_handed'] as team_line,
             coalesce(o.payload ->> 'departure', '') = 'leave' as leave_line
        from o)
    select max(k.sat) filter (where k.author in ('staff', 'phone') and not k.nazeel), max(k.sat) filter (where k.author = 'phone_auto' or (k.author = 'phone' and k.nazeel)),
           max(k.cat) filter (where k.author in ('assistant', 'system') and not k.team_line and not k.leave_line
                                and (k.author = 'system' or exists (select 1 from jsonb_array_elements_text(k.acts) a where a not in ('chat', 'noop', 'tag')))),
           max(k.cat) filter (where k.author = 'assistant' and k.team_line), max(k.cat) filter (where k.leave_line), max(k.cat) filter (where k.author = 'assistant')
      into v_staff, v_auto, v_serve, v_team, v_leave, v_chat from k;
    -- B2: the team answered, and what the guest sent since is an acknowledgment (the same second: he still waits)
    if v_staff is not null and v_staff > coalesce(v_any, '-infinity') then return 'staff_replied'; end if;
    -- B4: the departure is finished — but a complaint, a payment or an invoice is not
    if (v_leave is not null or coalesce(v_tap, false)) and (v_real is null or (not internal.hub_person_only(c.human_reason) and (coalesce(v_tap, false) or v_leave >= v_real))) then return 'stay_done'; end if;
    if v_any is null then return case when v_auto is not null then 'phone_auto' else 'ack_only' end; end if;
    -- only greetings, and they were answered
    if v_real is null and v_chat is not null and v_chat >= v_any_in and coalesce(v_team, '-infinity') < v_any_in then return 'ack_only'; end if;
    -- B1: the assistant went on and answered the latest request
    if v_real is not null and v_serve is not null and v_serve >= v_real and v_serve > coalesce(v_team, '-infinity') and not internal.hub_person_only(c.human_reason) then return 'assistant_served'; end if;
  end if;
  -- B7: the day of the request is over
  if internal.hub_in_stay(c) and not internal.hub_person_only(c.human_reason) and (coalesce(v_last, c.created_at) at time zone 'Asia/Riyadh')::date < (p_now at time zone 'Asia/Riyadh')::date then return 'in_stay'; end if;
  -- B8
  if v_old then return 'stale'; end if;
  return 'open';
end;
$$;
