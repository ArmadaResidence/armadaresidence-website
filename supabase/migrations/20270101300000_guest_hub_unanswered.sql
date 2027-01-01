-- Guest Hub (Ahmed, 1 Jan 2027, in the planning chat — DECISIONS.md 2027-01-01 «Guest Hub: «بانتظار موظف» is what can be answered now»):
--   1. «بانتظار موظف» holds only what a colleague can still answer in the chat: the guest's reply window is open, or the team is
--      writing from the phone — and the case really waits under the rules of 20270101100000;
--   2. what waits with the window closed moves to «لم يُرد عليها»: kept open, no alert, counted; a colleague moves it back or closes
--      it, and the guest's next message brings it back by itself;
--   3. an exchange of greetings asks for nothing.
-- Nothing is sent and nothing is deleted. Until the clean-up (internal.hub_queue_cleanup) was counted and run again, the rules settle
-- nothing by themselves.

-- ── 1. the columns ──
alter table public.hub_conversations
  add column unanswered_at timestamptz,
  add column unanswered_from timestamptz,
  add column requeued_at timestamptz,
  add column requeued_by uuid references auth.users (id) on delete set null;
comment on column public.hub_conversations.unanswered_at is '1 Jan 2027: in «لم يُرد عليها» since — the reply window closed and nobody had answered. Open, not in «بانتظار موظف», no alert.';
comment on column public.hub_conversations.unanswered_from is 'Since when it had waited, for «إعادة إلى القائمة» and «إعادة فتح المحادثة».';
comment on column public.hub_conversations.requeued_at is '1 Jan 2027: put back in «بانتظار موظف» by a colleague — it stays there 48 hours.';
create index hub_conversations_unanswered on public.hub_conversations (unit_id, unanswered_at) where unanswered_at is not null;
-- counted first: the rules wait for the clean-up
update internal.hub_queue_rules set active_at = null where id;

-- ── 2. the words and the window ──
-- a greeting alone (never «؟؟», «الو» or "sir": those ask for somebody)
create function internal.hub_greeting_text(p text) returns boolean
language sql immutable set search_path = '' as $$
  select internal.hub_plain_words(p) ~ '^(السلام عليكم( ورحمه الله( وبركاته)?)?|وعليكم السلام( ورحمه الله( وبركاته)?)?|سلام( عليكم)?|مرحبا(بك|بكم)?|يا ?هلا|هلا( والله)?|اهلا( وسهلا| بك| بكم)?|هاي|(صباح|مسا|مساء) ?ال(خير|نور)|مسالخير|مسالنور|hi|hello|hey|as+al+am.{0,24}|wa ?alaikum.{0,24}|good (morning|evening|afternoon))$'
$$;
-- until when a colleague can still write to the guest in the chat: 24 hours after his last message; on Instagram and Messenger
-- seven days, once Meta approved «Human Agent» for the unit
create function internal.hub_reply_until(c public.hub_conversations) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select case when exists (select 1 from public.hub_channels ch join public.hub_units u on u.id = ch.unit_id where ch.id = c.channel_id and ch.provider = 'meta' and u.meta_human_agent)
              then greatest(c.window_expires_at, c.last_guest_at + interval '7 days') else c.window_expires_at end
$$;
-- can be answered now: the window is open (none yet = nothing to close), the team wrote from the phone in the last 30 minutes, or a
-- colleague put it back in the last 48 hours and nothing came since
create function internal.hub_actionable(c public.hub_conversations, p_now timestamptz default now()) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(internal.hub_reply_until(c) > p_now, true)
      or coalesce(c.owner_kind = 'phone' and c.last_staff_at > p_now - interval '30 minutes', false)
      or coalesce(c.requeued_at > p_now - interval '48 hours' and c.requeued_at >= coalesce(greatest(c.last_guest_at, c.last_staff_at), '-infinity'), false)
$$;
-- what an unanswered conversation is about, for the counts
create function internal.hub_case_type(p_reason text) returns text
language sql immutable set search_path = '' as $$
  select case when p_reason in ('complaint', 'compensation', 'problem_photo') then 'complaint' when p_reason in ('payment', 'invoice', 'price_objection') then 'payment'
              when p_reason in ('booking_change', 'cancel_booking') then 'change' else 'other' end
$$;

-- ── 3. who waits ──
create or replace function internal.hub_is_waiting(c public.hub_conversations) returns boolean
language sql stable set search_path = '' as $$
  select c.unanswered_at is null
     and ((c.state = 'human' and c.waiting_since is not null) or (c.state <> 'closed' and (c.send_failed_at is not null or c.late_since is not null)))
$$;
-- as of 20270101200000, with three changes: a verdict «unanswered» (the window closed), a greeting asks for nothing, and a greeting
-- answered with «ما زال طلبك مع الفريق» does not undo an answer that came before it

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
  v_last timestamptz := greatest(c.last_guest_at, c.reopened_at, c.requeued_at);
  v_old boolean;
  v_live boolean := internal.hub_actionable(c, p_now);
  v_ask timestamptz;        -- the last message that asks for something, «؟؟» included, a greeting not (stored at)
  v_greet timestamptz;      -- the last greeting alone (stored at)
begin
  v_old := coalesce(v_last, c.created_at) <= p_now - interval '48 hours' and coalesce(c.window_expires_at, '-infinity') <= p_now
           and not (c.state = 'human' and internal.hub_person_only(c.human_reason));
  -- a send of ours that failed, or a late message: a colleague's, until it is too old
  if c.state <> 'human' or c.send_failed_at is not null or c.late_since is not null then
    return case when v_old then 'stale' when v_live then 'open' else 'unanswered' end;
  end if;
  if c.reopened_at is null or c.reopened_at < greatest(c.last_guest_at, c.last_staff_at) then
    if c.human_reason = 'typed_booking' and c.owner_kind is null and coalesce(c.last_guest_at, '-infinity') <= c.state_changed_at then return 'lead'; end if;
    with g as (
      select m.created_at as cat, m.sent_at as sat, m.kind,
             coalesce(m.payload ->> 'button_id', '') like 'hubo:leave%' or coalesce(m.payload ->> 'button_id', '') in ('سأغادر في موعدي', 'Leaving as planned') as lv,
             m.kind = 'sticker' or (m.kind in ('text', 'audio') and not (m.payload ? 'button_id') and internal.hub_ack_text(coalesce(m.body, m.transcript))) as ack,
             m.kind in ('text', 'audio') and not (m.payload ? 'button_id') and internal.hub_nudge_text(coalesce(m.body, m.transcript)) as nudge,
             m.kind in ('text', 'audio') and not (m.payload ? 'button_id') and internal.hub_greeting_text(coalesce(m.body, m.transcript)) as greet,
             -- a message the assistant answered with small talk only asked for nothing
             exists (select 1 from public.hub_turns t where t.conversation_id = c.id and m.id = any (t.inbound_message_ids) and t.kind = 'reply' and t.status = 'done' and t.mode = 'live'
                        and jsonb_array_length(coalesce(t.decision -> 'actions', '[]'::jsonb)) > 0
                        and not exists (select 1 from jsonb_array_elements_text(t.decision -> 'actions') a where a not in ('chat', 'noop'))) as chat
        from public.hub_messages m
       where m.conversation_id = c.id and m.direction = 'in' and m.author = 'guest' and m.kind <> 'reaction'
         and not internal.hub_control_event(m.kind, m.payload) and not (m.payload ? 'unsent_at'))
    select count(*)::integer, max(g.cat) filter (where not (g.lv or g.ack or g.nudge or g.greet or g.chat)), max(g.sat) filter (where not (g.lv or g.ack or g.chat)),
           max(g.cat) filter (where not (g.lv or g.ack or g.chat)), (array_agg(g.lv order by g.sat desc, g.cat desc))[1],
           max(g.cat) filter (where not (g.lv or g.ack or g.greet or g.chat)), max(g.cat) filter (where g.greet)
      into v_guest, v_real, v_any, v_any_in, v_tap, v_ask, v_greet from g;
    -- (a conversation made by hand, without a message: nothing to judge)
    if v_guest = 0 then return case when v_old then 'stale' when v_live then 'open' else 'unanswered' end; end if;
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
    -- 1 Jan 2027: only greetings, and somebody greeted back — whoever wrote it, and whatever the greeting said of the team
    if v_ask is null and v_greet is not null and not internal.hub_person_only(c.human_reason) and (coalesce(v_chat >= v_any_in, false) or coalesce(v_auto >= v_any, false)) then return 'ack_only'; end if;
    -- B1: the assistant went on and answered the latest request
    if v_real is not null and v_serve is not null and v_serve >= v_real
       and (v_serve > coalesce(v_team, '-infinity') or (v_greet > v_serve and v_greet <= v_team and coalesce(v_ask, '-infinity') <= v_serve)) and not internal.hub_person_only(c.human_reason) then return 'assistant_served'; end if;
  end if;
  -- B7: the day of the request is over
  if internal.hub_in_stay(c) and not internal.hub_person_only(c.human_reason) and (coalesce(v_last, c.created_at) at time zone 'Asia/Riyadh')::date < (p_now at time zone 'Asia/Riyadh')::date then return 'in_stay'; end if;
  -- B8
  if v_old then return 'stale'; end if;
  -- 1 Jan 2027: nobody can answer it in the chat any more → «لم يُرد عليها»
  return case when v_live then 'open' else 'unanswered' end;
end;
$$;

-- one waiting conversation by its verdict: «unanswered» is kept open, out of the queue, its alerts over
create or replace function internal.hub_settle_one(p_id uuid, p_verdict text, p_now timestamptz default now()) returns text
language plpgsql security definer set search_path = '' as $$
declare
  c public.hub_conversations;
  v_until timestamptz;
begin
  if p_verdict = 'open' then return null; end if;
  if p_verdict = 'unanswered' then
    select * into c from public.hub_conversations where id = p_id for update;
    if c.unanswered_at is not null or c.state = 'closed' then return null; end if;
    insert into public.hub_conversation_events (conversation_id, kind, from_value, to_value, reason, at, is_test)
    values (c.id, 'state', c.state, c.state, case when current_setting('app.hub_cleanup', true) = '1' then 'window_closed_cleanup' else 'window_closed' end, p_now, c.is_test);
    update public.hub_conversations set unanswered_at = p_now, unanswered_from = coalesce(c.waiting_since, c.late_since, c.send_failed_at, c.last_guest_at, c.created_at), waiting_since = null
     where id = c.id;
    perform internal.hub_alerts_done(c.id, p_now);
    return 'moved';
  end if;
  if p_verdict = 'in_stay' then
    perform internal.hub_close_core(p_id, 'handled_outside', null, p_now);
    return 'closed';
  elsif p_verdict = 'stale' then
    perform internal.hub_close_core(p_id, 'stale', null, p_now);
    return 'closed';
  elsif p_verdict = 'staff_replied' then
    -- it stays with the team («مع موظف»), nobody waits
    update public.hub_conversations set waiting_since = null, unanswered_at = null where id = p_id;
    perform internal.hub_alerts_done(p_id, p_now);
    return 'cleared';
  elsif p_verdict = 'lead' then
    select * into c from public.hub_conversations where id = p_id;
    v_until := internal.hub_lead_until(c, p_now);
    if v_until is null then
      perform internal.hub_close_core(p_id, 'lead_expired', null, p_now);
      return 'closed';
    end if;
    if internal.hub_settle_release(p_id, 'typed_booking', p_now) = 'released' then
      update public.hub_conversations set lead_since = p_now, lead_until = v_until where id = p_id;
    end if;
    return 'lead';
  end if;
  return internal.hub_settle_release(p_id, p_verdict, p_now);
end;
$$;

create or replace function internal.hub_settle_release(p_id uuid, p_reason text, p_now timestamptz default now()) returns text
language plpgsql security definer set search_path = '' as $$
declare
  c public.hub_conversations;
  u public.hub_units;
  st jsonb;
  v_to text;
begin
  select * into c from public.hub_conversations where id = p_id for update;
  if c.id is null or c.state <> 'human' then return 'none'; end if;
  select * into u from public.hub_units where id = c.unit_id;
  st := internal.hub_assistant_state(u, p_now);
  perform internal.hub_alerts_done(c.id, p_now);
  if not (st ->> 'active')::boolean or coalesce(st ->> 'mode', '') not in ('shadow', 'licensed') then
    update public.hub_conversations set waiting_since = null, unanswered_at = null where id = c.id;
    return 'cleared';
  end if;
  v_to := case when c.state_before_human is not null and c.state_before_human <> 'new' and c.window_expires_at > p_now
                    and (c.state_before_human in ('inquiry', 'booked') or exists (select 1 from public.hub_drafts d where d.conversation_id = c.id and d.status = 'open' and not d.sim))
               then c.state_before_human else 'inquiry' end;
  insert into public.hub_conversation_events (conversation_id, kind, from_value, to_value, reason, at, is_test)
  values (c.id, 'resume', 'human', v_to, p_reason, p_now, c.is_test);
  update public.hub_conversations set state = v_to, state_changed_at = p_now, owner_kind = 'assistant', owner_staff_id = null, human_reason = null, waiting_since = null where id = c.id;
  return 'released';
end;
$$;

-- «لم يُرد عليها» is judged too: a reply of the team, two days, the day of an extension
create or replace function internal.hub_queue_settle(p_now timestamptz default now(), p_limit integer default 200) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  v text;
  v_done jsonb := '{}'::jsonb;
begin
  for r in select x.id from public.hub_conversations x
            where (internal.hub_is_waiting(x) or (x.unanswered_at is not null and x.state <> 'closed'))
              and not exists (select 1 from public.hub_turns t where t.conversation_id = x.id and t.status in ('pending', 'running'))
              and not exists (select 1 from public.hub_messages m where m.conversation_id = x.id and m.status = 'queued')
            order by x.waiting_since nulls last limit least(greatest(coalesce(p_limit, 200), 1), 1000)
            for update of x skip locked
  loop
    select internal.hub_wait_verdict(x, p_now) into v from public.hub_conversations x where x.id = r.id;
    if internal.hub_settle_one(r.id, v, p_now) is not null then v_done := jsonb_set(v_done, array[v], to_jsonb(coalesce((v_done ->> v)::integer, 0) + 1)); end if;
  end loop;
  return v_done;
end;
$$;

-- ── 4. the one-time clean-up, with the new rule: counted, then run (nothing is sent, nothing deleted) ──
-- U_… = moved to «لم يُرد عليها»: a complaint, a payment, a change or cancellation, another case only a person settles; U_short = 24 to 48 hours old
create or replace function internal.hub_queue_cleanup(p_apply boolean default false, p_limit integer default 200, p_batch uuid default null, p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  c public.hub_conversations;
  v text;
  v_rule text;
  v_did text;
  v_batch uuid := p_batch;
  v_n integer := 0;
  v_counts jsonb := '{}'::jsonb;
  v_left boolean := false;
  v_hclosed timestamptz;
begin
  perform set_config('app.hub_cleanup', '1', true);
  if p_apply then
    perform set_config('app.actor', 'hub', true);
    if v_batch is null then v_batch := internal.begin_batch(); else perform set_config('app.batch', v_batch::text, true); end if;
  end if;
  for r in select x.id, x.human_reason, internal.hub_wait_verdict(x, p_now) as verdict, coalesce(x.window_expires_at, '-infinity') > p_now as win,
                  coalesce(x.last_guest_at, x.created_at) <= p_now - interval '48 hours' as old48, u.branch_slug as b
             from public.hub_conversations x join public.hub_units u on u.id = x.unit_id join public.guest_profiles g on g.id = x.guest_profile_id
            where internal.hub_is_waiting(x) and not x.is_test and g.hub_blocked_at is null
            order by x.waiting_since nulls last, x.id
  loop
    v := r.verdict;
    v_rule := case v when 'assistant_served' then 'B1' when 'staff_replied' then 'B2' when 'ack_only' then 'B2' when 'lead' then 'B3' when 'stay_done' then 'B4' when 'phone_auto' then 'B5'
                     when 'stale' then 'B8' when 'unanswered' then case when internal.hub_person_only(r.human_reason) then 'U_' || internal.hub_case_type(r.human_reason) else 'U_short' end when 'in_stay' then case when r.old48 and not r.win then 'B7_B8' else 'B7' end else 'waiting' end;
    v_did := case when v_rule in ('waiting', 'B7') then 'kept' when v = 'unanswered' then 'moved' when r.win then 'settled' else 'closed' end;
    if p_apply and v_did <> 'kept' then
      if v_n >= p_limit then v_left := true; exit; end if;
      v_n := v_n + 1;
      select * into c from public.hub_conversations where id = r.id for update;
      if v_did = 'closed' then
        select h.closed_at into v_hclosed from public.hub_handoffs h where h.id = c.handoff_id;
        perform internal.hub_close_core(r.id, case v when 'stale' then 'stale_cleanup' when 'in_stay' then 'handled_outside' else v end, null, p_now);
        insert into public.audit_log (actor_id, actor_label, entity, entity_id, branch, action, old, new, batch_id)
        values (null, 'hub', 'hub_conversation', r.id::text, r.b, 'update',
                jsonb_build_object('state', c.state, 'state_changed_at', c.state_changed_at, 'waiting_since', c.waiting_since, 'escalated_at', c.escalated_at, 'handoff_id', c.handoff_id,
                                   'handoff_closed_at', v_hclosed, 'human_reason', c.human_reason),
                jsonb_build_object('state', 'closed', 'reason', v, 'rule', v_rule), v_batch);
      else
        if v_did = 'moved' then
          insert into public.audit_log (actor_id, actor_label, entity, entity_id, branch, action, old, new, batch_id)
          values (null, 'hub', 'hub_conversation', r.id::text, r.b, 'update', jsonb_build_object('state', c.state, 'waiting_since', c.waiting_since, 'human_reason', c.human_reason),
                  jsonb_build_object('state', c.state, 'unanswered', true, 'rule', v_rule), v_batch);
        end if;
        perform internal.hub_settle_one(r.id, v, p_now);
      end if;
    end if;
    v_counts := jsonb_set(v_counts, array[v_rule || '_' || v_did], to_jsonb(coalesce((v_counts ->> (v_rule || '_' || v_did))::integer, 0) + 1));
  end loop;
  if p_apply and not v_left then update internal.hub_queue_rules set active_at = coalesce(active_at, p_now) where id; end if;
  perform set_config('app.hub_cleanup', '', true);
  return jsonb_build_object('applied', p_apply, 'batch_id', v_batch, 'counts', v_counts, 'done', v_n, 'more', v_left, 'rules_on', internal.hub_queue_on());
end;
$$;

-- what one clean-up moved to «لم يُرد عليها», back in the queue as it was (the closed ones: public.hub_close_backfill_revert)
create function internal.hub_unanswered_undo(p_batch uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare a public.audit_log; v_n integer := 0;
begin
  for a in select * from public.audit_log x where x.batch_id = p_batch and x.entity = 'hub_conversation' and x.new ->> 'unanswered' = 'true' loop
    update public.hub_conversations c set unanswered_at = null, waiting_since = (a.old ->> 'waiting_since')::timestamptz where c.id = a.entity_id::uuid and c.unanswered_at is not null;
    if found then v_n := v_n + 1; end if;
  end loop;
  return v_n;
end;
$$;

-- ── 5. back to the queue ──
create or replace function internal.hub_reopen_core(p_id uuid, p_actor uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c public.hub_conversations;
  s jsonb;
  v_state text;
  v_h uuid;
  v_wait timestamptz;
  v_batch uuid;
  v_had boolean;
begin
  select * into c from public.hub_conversations where id = p_id for update;
  if c.id is null then raise exception 'not_found' using errcode = '22023'; end if;
  if c.state <> 'closed' then return jsonb_build_object('ok', true, 'changed', false, 'state', c.state); end if;
  if exists (select 1 from public.hub_conversations y where y.guest_profile_id = c.guest_profile_id and y.channel_id = c.channel_id and y.id <> c.id and y.state <> 'closed') then
    raise exception 'hub_reopen_newer' using errcode = 'P0001';
  end if;
  v_had := c.closed_from is not null;
  s := coalesce(c.closed_from, '{}'::jsonb);
  v_state := coalesce(s ->> 'state', (select e.from_value from public.hub_conversation_events e where e.conversation_id = c.id and e.kind = 'close' order by e.at desc, e.id desc limit 1), 'human');
  if v_state not in ('new', 'inquiry', 'collecting', 'quoted', 'awaiting_confirmation', 'booked', 'awaiting_payment', 'human') then v_state := 'human'; end if;
  if v_state = 'human' then
    v_h := case when v_had then nullif(s ->> 'handoff_id', '')::uuid
                else (select h.id from public.hub_handoffs h where h.conversation_id = c.id and not coalesce(h.extra, false) order by h.created_at desc limit 1) end;
    -- closed before the snapshot existed: since the first message nobody of the team answered
    v_wait := case when v_had then nullif(s ->> 'waiting_since', '')::timestamptz
                   else (select min(m.sent_at) from public.hub_messages m
                          where m.conversation_id = c.id and m.direction = 'in' and m.author = 'guest' and m.kind not in ('reaction', 'sticker') and not internal.hub_control_event(m.kind, m.payload)
                            and not (m.payload ? 'unsent_at') and not internal.hub_ack_text(coalesce(m.body, m.transcript)) and m.sent_at > coalesce(c.last_staff_at, '-infinity')) end;
  end if;
  v_batch := internal.begin_batch();
  -- the same conversation again: no new hand-off, no staff alert, nothing to the guest
  perform set_config('app.hub_no_handoff', '1', true);
  begin
    update public.hub_conversations
       set state = v_state, state_changed_at = now(), closed_at = null, closed_by = null, closed_from = null, waiting_since = v_wait, handoff_id = v_h,
           send_failed_at = nullif(s ->> 'send_failed_at', '')::timestamptz, send_failed_message = nullif(s ->> 'send_failed_message', '')::uuid,
           reopened_at = now(), reopened_by = p_actor,
           -- 1 Jan 2027: opened again after the window closed = put back in the queue by a colleague (48 hours)
           requeued_at = case when coalesce(c.window_expires_at, '-infinity') <= now() then now() end, requeued_by = case when coalesce(c.window_expires_at, '-infinity') <= now() then p_actor end
     where id = c.id;
  exception when unique_violation then
    raise exception 'hub_reopen_newer' using errcode = 'P0001';
  end;
  -- a colleague is on it: no waiting email for it
  update public.hub_conversations set escalated_at = now() where id = c.id and waiting_since is not null;
  perform set_config('app.hub_no_handoff', '', true);
  update public.hub_handoffs set closed_at = null where id = v_h;
  insert into public.hub_conversation_events (conversation_id, kind, from_value, to_value, actor_staff_id, reason, is_test)
  values (c.id, 'state', 'closed', v_state, p_actor, 'reopen', c.is_test);
  insert into public.audit_log (actor_id, actor_label, entity, entity_id, branch, action, old, new, batch_id)
  select p_actor, 'hub', 'hub_conversation', c.id::text, u.branch_slug, 'update', jsonb_build_object('state', 'closed', 'closed_at', c.closed_at),
         jsonb_build_object('state', v_state, 'reason', 'reopen', 'waiting_since', v_wait), v_batch from public.hub_units u where u.id = c.unit_id;
  perform internal.hub_late_refresh(c.id);
  return jsonb_build_object('ok', true, 'changed', true, 'state', v_state, 'batch_id', v_batch);
end;
$$;

-- «إعادة إلى القائمة»: a colleague puts one back in «بانتظار موظف» (48 hours); nothing is sent, no alert
create function public.hub_requeue(p_conversation uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c public.hub_conversations; v_batch uuid;
begin
  c := internal.hub_conv_edit(p_conversation);
  select * into c from public.hub_conversations where id = c.id for update;
  if c.state = 'closed' or c.unanswered_at is null then return jsonb_build_object('ok', true, 'changed', false); end if;
  v_batch := internal.begin_batch();
  update public.hub_conversations set unanswered_at = null, requeued_at = now(), requeued_by = auth.uid(),
         waiting_since = case when state = 'human' then coalesce(waiting_since, unanswered_from, now()) end where id = c.id;
  -- a colleague is on it: no waiting email for it
  update public.hub_conversations set escalated_at = now() where id = c.id and waiting_since is not null;
  insert into public.hub_conversation_events (conversation_id, kind, from_value, to_value, actor_staff_id, reason, is_test)
  values (c.id, 'state', c.state, c.state, auth.uid(), 'requeue', c.is_test);
  insert into public.audit_log (actor_id, actor_label, entity, entity_id, branch, action, old, new, batch_id)
  select auth.uid(), 'hub', 'hub_conversation', c.id::text, u.branch_slug, 'update', jsonb_build_object('unanswered_at', c.unanswered_at), jsonb_build_object('reason', 'requeue'), v_batch
    from public.hub_units u where u.id = c.unit_id;
  return jsonb_build_object('ok', true, 'changed', true, 'batch_id', v_batch);
end;
$$;

-- ── 6. the functions that change ──
create or replace function internal.hub_conversation_before()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- 1 Jan 2027: «لم يُرد عليها» ends with the guest's next message (his first request still waits, whatever he wrote), a reply of
  -- the team, or another state
  if tg_op = 'UPDATE' and old.unanswered_at is not null and new.unanswered_at is not distinct from old.unanswered_at
     and (new.state is distinct from old.state or new.last_guest_at is distinct from old.last_guest_at or new.last_staff_at is distinct from old.last_staff_at) then
    new.unanswered_at := null;
    if new.state = 'human' and new.last_staff_at is not distinct from old.last_staff_at then new.waiting_since := coalesce(new.waiting_since, new.last_guest_at); end if;
  end if;
  if new.waiting_since is not null and (tg_op = 'INSERT' or old.waiting_since is null)
     and exists (select 1 from public.guest_profiles g where g.id = new.guest_profile_id and (g.hub_blocked_at is not null or g.hub_internal_at is not null)) then
    new.waiting_since := null;
  end if;
  -- S10 (Ahmed, 26 Nov 2026): a real account on a channel in «حسابات التجربة فقط» never waits (no waiting email, no badge)
  if new.waiting_since is not null and not internal.hub_social_may_reply(new) then
    new.waiting_since := null;
  end if;
  if tg_op = 'UPDATE' and new.waiting_since is distinct from old.waiting_since then new.escalated_at := null; end if;
  -- 1 Jan 2027 (Ahmed): a late message of a colleague's number waits for nobody
  if new.late_since is not null and (tg_op = 'INSERT' or old.late_since is null)
     and exists (select 1 from public.guest_profiles g where g.id = new.guest_profile_id and g.hub_internal_at is not null) then
    new.late_since := null;
    new.late_at := null;
  end if;
  -- what it was, for «إعادة فتح المحادثة»
  if tg_op = 'UPDATE' and new.state = 'closed' and old.state <> 'closed' then
    new.closed_from := jsonb_strip_nulls(jsonb_build_object('state', old.state, 'human_reason', old.human_reason, 'owner_kind', old.owner_kind, 'waiting_since', coalesce(old.waiting_since, case when old.unanswered_at is not null then old.unanswered_from end),
                                                            'handoff_id', old.handoff_id, 'send_failed_at', old.send_failed_at, 'send_failed_message', old.send_failed_message));
  end if;
  -- «متابعة»: the guest wrote again, the team took it, it was booked or closed
  if tg_op = 'UPDATE' and old.lead_since is not null and new.lead_since is not distinct from old.lead_since
     and (new.state in ('human', 'booked', 'closed') or new.last_guest_at is distinct from old.last_guest_at or new.last_staff_at is distinct from old.last_staff_at) then
    new.lead_since := null;
    new.lead_until := null;
  end if;
  -- 27 Dec 2026: a closed conversation keeps no late wait
  if new.state = 'closed' and new.late_since is not null then
    new.late_since := null;
    new.late_at := null;
    new.late_handoff_id := null;
  end if;
  return new;
end;
$function$;

create or replace function public.hub_inbox_tick(p_now timestamp with time zone DEFAULT now())
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  v_late integer := 0;
  v_settled jsonb := '{}'::jsonb;
begin
  perform set_config('app.actor', 'hub', true);
  -- 1 Jan 2027 (Ahmed): who really waits — what was answered, acknowledged, finished or is too old leaves «بانتظار موظف»
  if internal.hub_queue_on() then v_settled := internal.hub_queue_settle(p_now); end if;
  -- T25: with staff, the last staff message hub_human_close_hours ago, no guest message waiting
  with s as (select c.id, c.is_test from public.hub_conversations c
              where c.state = 'human' and c.waiting_since is null and coalesce(greatest(c.last_staff_at, c.reopened_at), case when internal.hub_queue_on() then c.last_guest_at end) <= p_now - make_interval(hours => v_human)
                and c.send_failed_at is null and c.late_since is null
                -- 1 Jan 2027: «لم يُرد عليها» stays open until a colleague answers, moves or closes it
                and c.unanswered_at is null
              for update skip locked),
       e as (insert into public.hub_conversation_events (conversation_id, kind, from_value, to_value, reason, at, is_test)
             select s.id, 'close', 'human', 'closed', 'human_timeout', p_now, s.is_test from s returning conversation_id)
  update public.hub_conversations c set state = 'closed', state_changed_at = p_now, closed_at = p_now, closed_by = null from s where c.id = s.id;
  get diagnostics v_t25 = row_count;
  -- 1 Jan 2027 (Ahmed — it replaces the hand-off of 6 Dec 2026): a booking request the guest TYPED (the open stay draft's _typed)
  -- and did not complete, 30 minutes after the last message either way, is a lead to follow up: «متابعة», never «بانتظار
  -- موظف», no alert, nothing sent. The conversation stays the assistant's. It ends with the window or the day of arrival
  update public.hub_conversations c set lead_since = null, lead_until = null
   where c.lead_since is not null and (c.lead_until is null or c.lead_until <= p_now
         or not exists (select 1 from public.hub_drafts d where d.conversation_id = c.id and d.status = 'open' and d.kind = 'stay' and not d.sim and d.reservation_id is null));
  v_typed := 0;
  for r in select c.id, c.state, c.is_test, c.channel_id, d.fields, internal.hub_lead_until(c, p_now) as until from public.hub_conversations c
             join public.hub_drafts d on d.conversation_id = c.id and d.status = 'open' and d.kind = 'stay' and not d.sim
            where c.state in ('collecting', 'quoted', 'awaiting_confirmation') and c.send_failed_at is null and c.lead_since is null
              and coalesce(d.fields ->> '_typed', '') = 'true' and d.reservation_id is null
              and greatest(coalesce(c.last_guest_at, c.created_at), coalesce(c.last_assistant_at, c.created_at), coalesce(c.last_staff_at, c.created_at), c.created_at)
                  <= p_now - interval '30 minutes'
              and not exists (select 1 from public.hub_turns t where t.conversation_id = c.id and t.status in ('pending', 'running'))
            for update of c skip locked
  loop
    continue when r.until is null;
    insert into public.hub_conversation_events (conversation_id, kind, from_value, to_value, reason, at, is_test)
    values (r.id, 'state', r.state, r.state, 'typed_booking', p_now, r.is_test);
    update public.hub_conversations c
       set lead_since = p_now, lead_until = r.until, tags = (select coalesce(array_agg(distinct x), '{}') from unnest(c.tags || array['typed_booking']) x)
     where c.id = r.id;
    -- (the same details are noted once)
    insert into public.hub_messages (conversation_id, channel_id, direction, author, kind, body, payload, idempotency_key, status, sent_at, is_test)
    values (r.id, r.channel_id, 'out', 'system', 'note',
            'طلب حجز مكتوب لم يكتمل — تابع مع الضيف'
            || coalesce(' — الفرع: ' || case r.fields ->> 'branch' when 'airport-road' then 'طريق المطار' when 'shafa-road' then 'طريق الشفا' end, '')
            || coalesce(' · الوصول: ' || (r.fields ->> 'check_in'), '') || coalesce(' · المغادرة: ' || (r.fields ->> 'check_out'), '')
            || coalesce(' · البالغون: ' || (r.fields ->> 'adults'), '') || coalesce(' · الأطفال: ' || nullif(r.fields ->> 'children', '0'), '')
            || coalesce(' · الغرفة: ' || nullif(r.fields ->> 'room_type', 'any'), '')
            || coalesce(' · الإفطار: ' || case r.fields ->> 'breakfast' when 'with' then 'مع الإفطار' when 'without' then 'بدون إفطار' end, ''),
            jsonb_build_object('handoff_note', true, 'typed_booking', true), 'typed:' || r.id || ':' || md5(r.fields::text),
            case when r.is_test then 'test' else 'internal' end, p_now, r.is_test)
    on conflict (idempotency_key) do nothing;
    v_typed := v_typed + 1;
  end loop;
  -- T26: any other open state idle for hub_idle_close_hours (no message either way)
  with s as (select c.id, c.state, c.is_test from public.hub_conversations c
              where c.state not in ('human', 'closed') and c.send_failed_at is null and c.late_since is null
                and greatest(coalesce(c.last_guest_at, c.created_at), coalesce(c.last_staff_at, c.created_at), coalesce(c.last_assistant_at, c.created_at), coalesce(c.reopened_at, c.created_at), c.created_at)
                    <= p_now - make_interval(hours => v_idle)
              for update skip locked),
       e as (insert into public.hub_conversation_events (conversation_id, kind, from_value, to_value, reason, at, is_test)
             select s.id, 'close', s.state, 'closed', 'idle', p_now, s.is_test from s returning conversation_id)
  update public.hub_conversations c set state = 'closed', state_changed_at = p_now, closed_at = p_now, closed_by = null, waiting_since = null from s where c.id = s.id;
  get diagnostics v_t26 = row_count;
  update public.hub_messages m set status = 'superseded'
   where m.status = 'held' and exists (select 1 from public.hub_conversations c where c.id = m.conversation_id and c.state = 'closed');
  -- 27 Dec 2026: the late messages nobody answered — ONE alert per unit for the whole batch
  begin
    v_late := internal.hub_late_alerts(p_now);
  exception when others then
    raise warning 'hub_late_alerts: %', sqlerrm;
  end;
  -- the escalation email: wa-automation claims and sends (hub_escalations_claim)
  select count(*) into v_due from public.hub_conversations c
   where c.state = 'human' and c.waiting_since is not null and c.escalated_at is null and not c.is_test and c.waiting_since <= p_now - make_interval(mins => v_esc)
     and internal.hub_still_waiting(c.id, null, p_now);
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
  return jsonb_build_object('ok', true, 'closed_human', v_t25, 'closed_idle', v_t26, 'typed_leads', v_typed, 'settled', v_settled, 'escalations_due', v_due, 'late_alerts', v_late, 'request', v_req);
end;
$function$;

-- (one email per hand-off and wait: a guest who writes again after his window had closed waits anew)
create or replace function public.hub_escalations_claim(p_now timestamp with time zone DEFAULT now(), p_limit integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_esc integer := internal.hub_setting_int('hub_escalate_min', 30);
  v_on boolean := internal.hub_conv_alert_email_on();
  r record;
  v_to text[];
  v_out jsonb := '[]'::jsonb;
begin
  for r in select c.id, c.state, c.waiting_since, c.handoff_id, c.last_staff_at, u.branch_slug, u.kind as unit_kind, c.branch_slug as conv_branch, coalesce(v.name_ar, u.name_ar) as unit_name
             from public.hub_conversations c join public.hub_units u on u.id = c.unit_id left join public.dining_venues v on v.id = u.dining_venue_id
            where c.state = 'human' and c.waiting_since is not null and c.escalated_at is null and not c.is_test
              and c.waiting_since <= p_now - make_interval(mins => v_esc)
              and internal.hub_still_waiting(c.id, null, p_now)
            order by c.waiting_since limit least(greatest(coalesce(p_limit, 20), 1), 100)
            for update of c skip locked loop
    update public.hub_conversations set escalated_at = p_now where id = r.id;
    -- (1 Jan 2027) already emailed for this hand-off, and no colleague replied since
    continue when exists (select 1 from public.hub_handoffs h where h.id = r.handoff_id and h.emailed_at > coalesce(greatest(r.last_staff_at, r.waiting_since), '-infinity'));
    update public.hub_handoffs set emailed_at = p_now where id = r.handoff_id;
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
$function$;

create or replace function public.hub_now(p_branch text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_br text[] := internal.metrics_branches('now', p_branch);
  v_today date := internal.riyadh_today();
  v_from timestamptz := (internal.riyadh_today()::timestamp at time zone 'Asia/Riyadh');
  v_month timestamptz := (date_trunc('month', internal.riyadh_today())::timestamp at time zone 'Asia/Riyadh');
  v_out jsonb;
begin
  with units as (
    select u.id, u.key, u.kind, u.branch_slug, u.name_ar, u.sort from public.hub_units u
     where u.branch_slug = any (v_br) and u.status <> 'hidden' and not u.is_test),
  conv as (
    select c.unit_id, c.state, c.waiting_since, c.tags, c.send_failed_at, c.late_since, c.lead_since from public.hub_conversations c
     where not c.is_test and c.state <> 'closed' and c.unanswered_at is null and c.unit_id in (select id from units)
       and not exists (select 1 from public.guest_profiles g where g.id = c.guest_profile_id and g.hub_internal_at is not null))
  select jsonb_build_object(
    'at', now(), 'today', v_today,
    'units', (select coalesce(jsonb_agg(jsonb_build_object(
        'key', un.key, 'name_ar', un.name_ar, 'branch', un.branch_slug,
        'assistant', (select count(*) from conv x where x.unit_id = un.id and x.state <> 'human'),
        'collecting', (select count(*) from conv x where x.unit_id = un.id and x.state in ('collecting', 'quoted', 'awaiting_confirmation')),
        -- 30 Nov 2026: «بانتظار موظف» as the inbox counts it (internal.hub_is_waiting: a failed send of ours too)
        'waiting', (select count(*) from conv x where x.unit_id = un.id and ((x.state = 'human' and x.waiting_since is not null) or x.send_failed_at is not null or x.late_since is not null)),
        'leads', (select count(*) from conv x where x.unit_id = un.id and x.lead_since is not null),
        'with_staff', (select count(*) from conv x where x.unit_id = un.id and x.state = 'human' and x.waiting_since is null and x.send_failed_at is null and x.late_since is null),
        'send_failed', (select count(*) from conv x where x.unit_id = un.id and x.send_failed_at is not null),
        'longest_wait_min', (select floor(extract(epoch from now() - min(least(case when x.state = 'human' then x.waiting_since end, x.late_since))) / 60)::int from conv x where x.unit_id = un.id),
        'orders_waiting', (select count(*) from conv x where x.unit_id = un.id and 'order' = any (x.tags) and x.waiting_since is not null))
        order by un.sort, un.key), '[]'::jsonb) from units un),
    -- the assistant's own replies today: live reply turns that answered (never the message table — no text is ever read here)
    'replies_today', (select count(*) from public.hub_turns t
                       where t.kind = 'reply' and t.status = 'done' and t.mode = 'live' and not t.is_test and t.finished_at >= v_from and t.unit_id in (select id from units)
                         and exists (select 1 from jsonb_array_elements_text(coalesce(t.decision -> 'actions', '[]'::jsonb)) a where a not in ('noop', 'tag', 'handoff'))),
    -- S3 (A2): the hand-offs of this screen's own units — never a social one (its Airport Road placeholder)
    'handoffs_today', (select count(*) from public.hub_handoffs h where not h.is_test and not h.extra and h.created_at >= v_from and h.unit_id in (select id from units)),
    'bookings_today', (select jsonb_build_object(
        'site', count(*) filter (where r.booking_source = 'website'),
        'assistant', count(*) filter (where r.booking_source = 'assistant_whatsapp'),
        'staff', count(*) filter (where r.booking_source not in ('website', 'assistant_whatsapp')),
        'assistant_instant', count(*) filter (where r.booking_source = 'assistant_whatsapp' and r.confirmation = 'instant'),
        'assistant_request', count(*) filter (where r.booking_source = 'assistant_whatsapp' and r.confirmation is distinct from 'instant'))
       from public.reservations r where not r.is_test and r.created_at >= v_from and r.branch = any (v_br)),
    'revenue', jsonb_build_object(
        'today', (select coalesce(sum(internal.res_revenue(r.id)), 0) from public.reservations r
                   where not r.is_test and r.status = 'confirmed' and r.booking_source = 'assistant_whatsapp' and r.created_at >= v_from and r.branch = any (v_br)),
        'month', (select coalesce(sum(internal.res_revenue(r.id)), 0) from public.reservations r
                   where not r.is_test and r.status = 'confirmed' and r.booking_source = 'assistant_whatsapp' and r.created_at >= v_month and r.branch = any (v_br))),
    'feed', (select coalesce(jsonb_agg(jsonb_build_object('kind', s.kind, 'unit', (select un.name_ar from units un where un.id = s.unit_id),
                                                          'branch', s.branch, 'at', s.at) order by s.at desc), '[]'::jsonb)
               from (select * from public.dashboard_signals s
                      where s.at > now() - interval '24 hours' and s.branch = any (v_br)
                        and s.kind in ('hub_message', 'hub_handoff', 'hub_booking', 'hub_order', 'booking')
                      order by s.at desc limit 40) s))
  into v_out;
  return internal.money(v_out);
end;
$function$;

create or replace function public.hub_inbox_list(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
declare
  v_tab text := coalesce(nullif(p ->> 'tab', ''), 'waiting');
  v_q text := btrim(coalesce(p ->> 'q', ''));
  v_digits text := regexp_replace(coalesce(p ->> 'q', ''), '[^0-9]', '', 'g');
  v_limit integer := least(greatest(coalesce((p ->> 'limit')::integer, 50), 1), 200);
  v_before timestamptz := nullif(p ->> 'before', '')::timestamptz;
  v_blocked boolean := coalesce((p ->> 'blocked')::boolean, false);
  v_internal boolean := coalesce((p ->> 'internal')::boolean, false);
  v_rows jsonb;
  v_more boolean;
  v_counts jsonb;
  v_units jsonb;
  -- 24 Dec 2026: the units whose conversations this user reads, worked out once (was: per conversation)
  v_ok uuid[];
begin
  if not internal.can('inbox', 'view') then raise exception 'not allowed' using errcode = '42501'; end if;
  if v_tab not in ('waiting', 'leads', 'unanswered', 'assistant', 'drafts', 'all', 'closed') then raise exception 'hub_tab' using errcode = '22023'; end if;
  v_ok := internal.hub_visible_units('view');
  with base as (
    -- 27 Dec 2026: only what the counts and the order need; the conversation, its unit and its guest are read below for the
    -- rows of the page alone (every conversation with its whole guest was over the working memory: temporary files on disk)
    select c.id,
           -- 30 Nov 2026: «بانتظار موظف» = internal.hub_is_waiting (a failed send of ours too); «تعذّر الإرسال» its own filter
           c.state <> 'closed' and internal.hub_is_waiting(c) as t_waiting,
           c.state <> 'closed' and c.send_failed_at is not null as t_failed,
           c.state not in ('human', 'closed') as t_assistant,
           -- 1 Jan 2027: a typed booking request not completed — to follow up, nobody waits
           c.state not in ('human', 'closed') and c.lead_since is not null and c.lead_until > now() as t_leads,
           exists (select 1 from public.hub_messages d where d.conversation_id = c.id and d.status = 'pending_approval') as t_drafts,
           c.state <> 'closed' and c.unanswered_at is not null as t_unanswered,
           c.state = 'closed' as t_closed,
           greatest(coalesce(c.last_guest_at, c.created_at), coalesce(c.last_staff_at, c.created_at), coalesce(c.last_assistant_at, c.created_at), c.created_at) as last_at
      from public.hub_conversations c
      join public.hub_units u on u.id = c.unit_id
      join public.hub_channels ch on ch.id = c.channel_id
      join public.guest_profiles g on g.id = c.guest_profile_id
     where c.unit_id = any (v_ok)
       and (g.hub_blocked_at is not null) = v_blocked
       and (v_blocked or (g.hub_internal_at is not null) = v_internal)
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
    select jsonb_build_object('waiting', count(*) filter (where t_waiting), 'leads', count(*) filter (where t_leads), 'unanswered', count(*) filter (where t_unanswered), 'assistant', count(*) filter (where t_assistant),
                              'drafts', count(*) filter (where t_drafts), 'all', count(*) filter (where not t_closed), 'closed', count(*) filter (where t_closed),
                              'failed', count(*) filter (where t_failed)) as j
      from base
  ),
  -- 30 Nov 2026: in «بانتظار موظف» the failed sends come first, all of them on the first page; the rest by time, paged
  page as (
    (select b.*, 0 as grp from base b where v_tab = 'waiting' and b.t_failed and b.t_waiting and v_before is null)
    union all
    (select b.*, 1 as grp from base b
      where ((v_tab = 'waiting' and b.t_waiting and not b.t_failed) or (v_tab = 'leads' and b.t_leads) or (v_tab = 'unanswered' and b.t_unanswered) or (v_tab = 'assistant' and b.t_assistant) or (v_tab = 'drafts' and b.t_drafts)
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
           'waiting_since', x.waiting_since, 'late_since', x.late_since, 'window_expires_at', x.window_expires_at, 'standby_until', internal.hub_standby_until(x.id), 'is_test', x.is_test, 'blocked', (x.gp).hub_blocked_at is not null, 'internal', (x.gp).hub_internal_at is not null,
           'lead_since', x.lead_since, 'lead_until', x.lead_until,
           'unanswered_at', x.unanswered_at, 'reason', case when x.unanswered_at is not null then x.human_reason end,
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
$function$;

create or replace function public.hub_thread(p_conversation uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  c public.hub_conversations;
  g public.guest_profiles;
  u public.hub_units;
  ch public.hub_channels;
  st jsonb;
begin
  select * into c from public.hub_conversations where id = p_conversation;
  if c.id is null or not internal.can_conv(c, 'view') then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into g from public.guest_profiles where id = c.guest_profile_id;
  select * into u from public.hub_units where id = c.unit_id;
  select * into ch from public.hub_channels where id = c.channel_id;
  st := internal.hub_assistant_state(u);
  return jsonb_build_object(
    'conversation', jsonb_build_object(
      'id', c.id, 'unit_id', u.id, 'unit_key', u.key, 'unit_kind', u.kind, 'branch', u.branch_slug,
      'unit_name', coalesce((select v.name_ar from public.dining_venues v where v.id = u.dining_venue_id), u.name_ar),
      'channel_kind', ch.kind, 'channel_address', ch.address, 'sending_enabled', ch.sending_enabled,
      'state', c.state, 'state_before_human', c.state_before_human, 'test_state', c.test_state, 'owner_kind', c.owner_kind, 'owner_staff_id', c.owner_staff_id,
      'owner_name', internal.staff_name(c.owner_staff_id), 'human_reason', c.human_reason, 'priority', c.priority,
      'language', coalesce(c.language, g.language), 'guest_language', c.guest_language, 'window_expires_at', c.window_expires_at, 'waiting_since', c.waiting_since, 'late_since', c.late_since,
      -- S1: the conversation's branch on «السوشيال», and staff text with «Human Agent» (7 days) once Meta approved it
      'branch_named', c.branch_slug, 'channel_provider', ch.provider,
      'human_agent_until', case when ch.provider = 'meta' and (select x.meta_human_agent from public.hub_units x where x.id = ch.unit_id) then c.last_guest_at + interval '7 days' end,
      -- 30 Nov 2026: «تعذّر الإرسال» (the failed message's id and code; its reason and next step in the dashboard)
      'send_failed', case when c.state <> 'closed' and c.send_failed_at is not null then (select jsonb_build_object('at', c.send_failed_at, 'message_id', f.id, 'code', f.error_code,
                        'class', internal.hub_send_error_class(f.error_code), 'author', f.author, 'retryable', internal.hub_retryable(f, c),
                        'window_open', coalesce(c.window_expires_at > now(), false)) from public.hub_messages f where f.id = c.send_failed_message) end,
      'last_guest_at', c.last_guest_at, 'last_staff_at', c.last_staff_at, 'tags', to_jsonb(c.tags), 'topics', to_jsonb(c.topics),
      'referral', c.referral, 'created_at', c.created_at, 'closed_at', c.closed_at, 'is_test', c.is_test,
      'can_edit', internal.can_conv(c, 'edit'),
      -- 1 Jan 2027: «متابعة», and «إعادة فتح المحادثة» while no newer conversation of this guest is open on this number
      'lead_since', c.lead_since, 'lead_until', c.lead_until, 'reopened_at', c.reopened_at,
      -- 1 Jan 2027: «لم يُرد عليها», and «إعادة إلى القائمة»
      'unanswered_at', c.unanswered_at, 'unanswered_from', c.unanswered_from, 'can_requeue', c.state <> 'closed' and c.unanswered_at is not null and internal.can_conv(c, 'edit'),
      'can_reopen', c.state = 'closed' and internal.can_conv(c, 'edit')
                    and not exists (select 1 from public.hub_conversations y where y.guest_profile_id = c.guest_profile_id and y.channel_id = c.channel_id and y.id <> c.id and y.state <> 'closed'),
      'unit_mode', u.assistant_mode,
      'assistant', jsonb_build_object('active', (st ->> 'active')::boolean, 'mode', st ->> 'mode', 'reason', st ->> 'reason'),
      'can_release', internal.can_conv(c, 'edit') and c.state = 'human' and (st ->> 'active')::boolean and st ->> 'mode' in ('shadow', 'licensed'),
      'can_pause', internal.can_unit(c.unit_id, 'edit') and u.assistant_mode <> 'off',
      -- «وضع الاستعداد»: the countdown «المساعد يرد بعد m:ss»
      'standby_until', internal.hub_standby_until(c.id),
      -- H9 fix 3: why the last turn waited or not («ينتظر رد الفريق» / «لم ينتظر: …»)
      'standby_last', internal.hub_standby_last(c.id),
      'templates_approved', (select coalesce(jsonb_agg(t.language order by t.language), '[]') from public.hub_templates t
                              where t.channel_id = c.channel_id and t.name = 'hub_reply_ready' and t.status = 'APPROVED')),
    'guest', jsonb_build_object(
      'id', g.id, 'name', g.name, 'wa_name', g.wa_profile_name, 'label', internal.hub_guest_label(g), 'phone', g.phone, 'language', g.language,
      'member', g.club_joined_at is not null, 'consent', g.consent, 'opted_out', g.wa_opt_out_at is not null, 'blocked', g.hub_blocked_at is not null, 'internal', g.hub_internal_at is not null,
      'marketing_hold', g.marketing_hold_at is not null, 'tags', to_jsonb(g.tags), 'notes', g.notes,
      'stays', (select count(*) from public.reservations r where r.profile_id = g.id and r.status = 'confirmed' and r.check_out <= (now() at time zone 'Asia/Riyadh')::date and not r.is_test),
      'last_stay', (select max(r.check_out) from public.reservations r where r.profile_id = g.id and r.status = 'confirmed' and r.check_out <= (now() at time zone 'Asia/Riyadh')::date and not r.is_test),
      'bookings', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'ref', r.ref, 'status', r.status, 'branch', r.branch, 'check_in', r.check_in, 'check_out', r.check_out)
                                             order by r.check_in desc), '[]')
                     from (select * from public.reservations r where r.profile_id = g.id and internal.can_branch(r.branch) order by r.check_in desc limit 10) r)),
    'messages', (select coalesce(jsonb_agg(jsonb_build_object(
                   'id', m.id, 'direction', m.direction, 'author', m.author, 'staff_id', m.staff_id, 'staff_name', internal.staff_name(m.staff_id),
                   'kind', m.kind, 'body', m.body, 'payload', m.payload, 'language', m.language, 'media_path', m.media_path, 'media_mime', m.media_mime,
                   -- H7: «تفريغ صوتي» and the image's category
                   'transcript', m.transcript, 'transcript_seconds', m.transcript_seconds, 'media_category', m.media_category, 'media_status', m.media_status,
                   'media_purged', m.media_purged_at is not null or m.media_pending_delete, 'status', m.status, 'error_code', m.error_code,
                   'error_detail', m.error_detail, 'send_attempts', m.send_attempts, 'retryable', internal.hub_retryable(m, c),
                   -- 27 Dec 2026: «وصلت متأخرة» and when it reached us
                   'late', m.is_late, 'stored_at', case when m.is_late then m.created_at end,
                   'sent_at', m.sent_at, 'purged', m.purged_at is not null, 'unanswered', exists (select 1 from public.hub_unanswered q where q.message_id = m.id),
                   'translation', m.translation_ar, 'approved_by_name', internal.staff_name(m.approved_by), 'approved_at', m.approved_at,
                   'edited_before_send', m.edited_before_send, 'turn_id', m.turn_id,
                   'sources', (select coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'key', k.key, 'title', coalesce(k.live ->> 'title_ar', k.title_ar)) order by k.key), '[]')
                                 from public.hub_knowledge_cards k where k.id = any (m.source_card_ids)))
                   order by m.sent_at, m.created_at), '[]') from public.hub_messages m where m.conversation_id = c.id),
    'templates', (select coalesce(jsonb_agg(t order by t ->> 'at'), '[]') from (
                    select jsonb_build_object('source', 'booking', 'template', w.template, 'meta_template', w.meta_template, 'status', w.status, 'ref', w.ref,
                                              'branch', w.branch, 'language', w.language, 'at', w.created_at) t
                      from public.whatsapp_messages w join public.reservations r on r.id = w.reservation_id
                     where r.profile_id = g.id and internal.can_branch(r.branch) and w.status not in ('skipped')
                    union all
                    select jsonb_build_object('source', 'eyab', 'template', e.template, 'status', e.status, 'branch', e.branch, 'language', e.language, 'at', e.created_at)
                      from public.eyab_messages e where e.profile_id = g.id and e.status not in ('skipped') and internal.can_branch(e.branch)) s),
    'events', (select coalesce(jsonb_agg(jsonb_build_object('kind', e.kind, 'from', e.from_value, 'to', e.to_value, 'reason', e.reason, 'at', e.at,
                                                           'actor', internal.staff_name(e.actor_staff_id)) order by e.at, e.id), '[]')
                 from public.hub_conversation_events e where e.conversation_id = c.id),
    'episodes', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'unit_name', xu.name_ar, 'state', x.state, 'created_at', x.created_at, 'closed_at', x.closed_at)
                                           order by x.created_at desc), '[]')
                   from public.hub_conversations x join public.hub_units xu on xu.id = x.unit_id
                  where x.guest_profile_id = g.id and x.id <> c.id and internal.can_conv(x, 'view')),
    'transfer_units', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', coalesce(v.name_ar, t.name_ar)) order by t.sort), '[]')
                         from public.hub_units t left join public.dining_venues v on v.id = t.dining_venue_id where t.status = 'active' and t.id <> u.id),
    'team', (select coalesce(jsonb_agg(jsonb_build_object('staff_id', s.user_id, 'full_name', s.full_name) order by s.full_name), '[]')
               from public.hub_unit_members m join public.staff s on s.user_id = m.staff_id
               join public.staff_permissions sp on sp.user_id = s.user_id and sp.section = 'inbox' and sp.level >= 'edit'
              where m.unit_id = u.id and s.active),
    'timers', internal.hub_timers());
end;
$function$;

-- «لم يُرد عليها» in the team's reports: a conversation once, when its window closes; never the clean-up's
create or replace function internal.hub_report_data(p_day date, p_to timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_from timestamptz := (p_day::timestamp at time zone 'Asia/Riyadh');
  v_to timestamptz := coalesce(p_to, ((p_day + 1)::timestamp at time zone 'Asia/Riyadh'));
  v_branches jsonb := '{}'::jsonb;
  b text;
  v jsonb;
begin
  foreach b in array array['airport-road', 'shafa-road'] loop
    with conv as (
           select distinct c.id from public.hub_conversations c join public.hub_units u on u.id = c.unit_id join public.hub_messages m on m.conversation_id = c.id
            where u.branch_slug = b and not c.is_test and m.direction = 'in' and m.author = 'guest' and m.sent_at >= v_from and m.sent_at < v_to),
         ho as (select h.* from public.hub_handoffs h where h.branch_slug = b and not h.is_test and not h.extra and h.created_at >= v_from and h.created_at < v_to),
         sends as (select s.* from public.hub_staff_sends s join ho on ho.id = s.handoff_id)
    select jsonb_build_object(
      'conversations', (select count(*) from conv),
      'handed', (select count(distinct ho.conversation_id) from ho),
      'assistant', (select count(*) from conv where not exists (select 1 from ho where ho.conversation_id = conv.id)
                       and exists (select 1 from public.hub_messages m where m.conversation_id = conv.id and m.author = 'assistant' and m.direction = 'out'
                                     and m.status in ('accepted', 'sent', 'delivered', 'read') and m.sent_at >= v_from and m.sent_at < v_to)),
      'reply_avg_min', (select round(avg(extract(epoch from (ho.first_reply_at - ho.created_at)) / 60.0))::integer from ho where ho.first_reply_at is not null),
      'replied', (select count(*) from ho where ho.first_reply_at is not null),
      'bookings', (select count(*) from public.reservations r where r.branch = b and r.booking_source = 'assistant_whatsapp' and not r.is_test
                     and r.created_at >= v_from and r.created_at < v_to),
      -- H10 (D1): the outcome of the chat bookings of the day, as they stand («4 (3 مؤكدة، 1 ملغاة)»)
      'bookings_confirmed', (select count(*) from public.reservations r where r.branch = b and r.booking_source = 'assistant_whatsapp' and not r.is_test
                     and r.created_at >= v_from and r.created_at < v_to and r.status = 'confirmed'),
      'bookings_cancelled', (select count(*) from public.reservations r where r.branch = b and r.booking_source = 'assistant_whatsapp' and not r.is_test
                     and r.created_at >= v_from and r.created_at < v_to and r.status = 'cancelled'),
      'bookings_waiting', (select count(*) from public.reservations r where r.branch = b and r.booking_source = 'assistant_whatsapp' and not r.is_test
                     and r.created_at >= v_from and r.created_at < v_to and r.status = 'request'),
      -- H11: the chat booking requests of the day left unconfirmed more than 15 minutes (the faults line)
      'requests_late', (select count(*) from public.hub_handoffs x where x.extra and x.reason = 'booking_request' and x.branch_slug = b and not x.is_test
                     and x.escalated_at is not null and x.created_at >= v_from and x.created_at < v_to),
      'reviews', (select count(*) from public.whatsapp_messages w where w.branch = b and w.template = 'stay_review' and not w.is_test
                    and w.status in ('accepted', 'sent', 'delivered', 'read') and w.created_at >= v_from and w.created_at < v_to)
                 -- H9: and the review requests of «قائمة المغادرين»
                 + (select count(*) from public.hub_departures d where d.branch_slug = b and not d.is_test
                      and d.review_state in ('accepted', 'sent', 'delivered', 'read') and d.review_at >= v_from and d.review_at < v_to),
      'unanswered', (select count(*) from public.hub_unanswered q join public.hub_units u on u.id = q.unit_id
                       where u.branch_slug = b and not q.is_test and q.created_at >= v_from and q.created_at < v_to),
      -- 1 Jan 2027 (Ahmed): nobody answered while the guest could still be written to (moved to «لم يُرد عليها», or closed after 48 hours)
      'no_reply', (select count(distinct e.conversation_id) from public.hub_conversation_events e join public.hub_conversations x on x.id = e.conversation_id join public.hub_units u on u.id = x.unit_id
                         where (e.kind = 'state' and e.reason = 'window_closed'
                              or e.kind = 'close' and e.reason = 'stale' and not exists (select 1 from public.hub_conversation_events y where y.conversation_id = e.conversation_id and y.kind = 'state'
                                   and y.reason in ('window_closed', 'window_closed_cleanup') and y.at < e.at and y.at > e.at - interval '3 days')) and not e.is_test and e.at >= v_from and e.at < v_to and u.branch_slug = b),
      'model_failures', (select count(*) from public.hub_turns t join public.hub_units u on u.id = t.unit_id
                           where u.branch_slug = b and not t.is_test and t.status = 'failed' and t.created_at >= v_from and t.created_at < v_to),
      'send_failures', (select count(*) from public.hub_messages m join public.hub_conversations c on c.id = m.conversation_id join public.hub_units u on u.id = c.unit_id
                          where u.branch_slug = b and not c.is_test and m.direction = 'out' and m.status = 'failed' and m.created_at >= v_from and m.created_at < v_to)
                       + (select count(*) from sends where sends.status = 'failed'),
      -- H7: the voice notes and images that failed (never a cap: it has its own email)
      'voice_failures', (select count(*) from public.hub_messages m join public.hub_conversations c on c.id = m.conversation_id join public.hub_units u on u.id = c.unit_id
                           where u.branch_slug = b and not c.is_test and m.direction = 'in' and m.kind = 'audio'
                             and m.media_status in ('failed_download', 'failed_transcribe', 'empty', 'unknown_language') and m.created_at >= v_from and m.created_at < v_to),
      'image_failures', (select count(*) from public.hub_messages m join public.hub_conversations c on c.id = m.conversation_id join public.hub_units u on u.id = c.unit_id
                           where u.branch_slug = b and not c.is_test and m.direction = 'in' and m.kind = 'image'
                             and m.media_status in ('failed_download', 'failed_vision') and m.created_at >= v_from and m.created_at < v_to),
      -- 15 Nov 2026: the staff alerts of the branch's hand-offs refused or failed (never silent)
      'staff_refused', (select count(*) from sends where sends.status in ('failed', 'skipped') and coalesce(sends.error_code, '') <> 'qa'),
      'alerts_sent', (select count(*) from sends where sends.status in ('accepted', 'sent', 'delivered', 'read')),
      'alerts_delivered', (select count(*) from sends where sends.status in ('delivered', 'read')),
      'alerts_read', (select count(*) from sends where sends.status = 'read'),
      'escalated', (select count(*) from ho where ho.escalated_at is not null),
      'opened', (select count(*) from ho where ho.opened_at is not null),
      'opened_link', (select count(*) from ho where ho.opened_via = 'link'),
      'email_only', (select count(*) from ho where ho.status = 'email_only'),
      'reasons', (select coalesce(jsonb_object_agg(z.reason, z.n), '{}'::jsonb) from (select coalesce(ho.reason, 'handoff') as reason, count(*) as n from ho group by 1) z),
      -- H9 «الخروج أو التمديد»: the day's departures of the list — the checks sent, «خروج», «تمديد», no answer
      'dep_on', exists (select 1 from public.hub_departure_config f where f.branch_slug = b and (f.check_on or f.review_on))
                or exists (select 1 from public.hub_departures d where d.branch_slug = b and not d.is_test and d.departure_date = p_day),
      'dep_rows', (select count(*) from public.hub_departures d where d.branch_slug = b and not d.is_test and d.departure_date = p_day),
      'dep_sent', (select count(*) from public.hub_departures d where d.branch_slug = b and not d.is_test and d.departure_date = p_day
                     and d.check_state in ('accepted', 'sent', 'delivered', 'read')),
      'dep_leave', (select count(*) from public.hub_departures d where d.branch_slug = b and not d.is_test and d.departure_date = p_day and d.answer = 'leave'),
      'dep_extend', (select count(*) from public.hub_departures d where d.branch_slug = b and not d.is_test and d.departure_date = p_day and d.answer = 'extend'),
      'dep_none', (select count(*) from public.hub_departures d where d.branch_slug = b and not d.is_test and d.departure_date = p_day and d.answer is null
                     and d.check_state in ('accepted', 'sent', 'delivered', 'read')),
      'dep_dry', (select count(*) from public.hub_departures d where d.branch_slug = b and not d.is_test and d.departure_date = p_day and d.check_state = 'dry_run'),
      'dep_late', (select count(*) from public.hub_departures d where d.branch_slug = b and not d.is_test and d.departure_date = p_day
                     and d.check_state = 'skipped' and d.check_code in ('late', 'limit_late')),
      -- H9 fix 1: that day's morning list was not uploaded by 08:30 (a branch in use) — the 08:30 reminder's fault line
      'dep_missing', coalesce(p_to, now()) >= ((p_day)::timestamp + time '08:30') at time zone 'Asia/Riyadh'
                     and exists (select 1 from public.hub_departure_config f where f.branch_slug = b and f.remind_on)
                     and not exists (select 1 from public.hub_departure_uploads x where x.branch_slug = b and not x.is_test and x.departure_date = p_day
                                       and x.created_at < ((p_day)::timestamp + time '08:30') at time zone 'Asia/Riyadh')
    ) into v;
    v_branches := v_branches || jsonb_build_object(b, v);
  end loop;
  return jsonb_build_object('day', p_day, 'partial', p_to is not null, 'until', v_to, 'branches', v_branches,
    -- the daily and test reports refused or failed (they belong to no hand-off)
    'reports_refused', (select count(*) from public.hub_staff_sends s where s.kind in ('report', 'report_test') and s.status in ('failed', 'skipped')
                          and coalesce(s.error_code, '') <> 'qa' and not s.is_test and s.created_at >= v_from and s.created_at < v_to),
    -- H7b: the cards published from the dashboard (the learned ones are listed below)
    'cards', (select count(*) from public.hub_knowledge_cards k where not k.is_test and k.learn_kind is null and k.published_at >= v_from and k.published_at < v_to),
    -- H7b: the facts learned that day (teaching and staff replies), numbered for «امسح N» — still active; and what needs Ahmed's decision
    'learned', (select coalesce(jsonb_agg(jsonb_build_object('n', k.learn_no, 'short', coalesce(k.learn_short, k.title_ar), 'branch', k.learn_scope, 'kind', k.learn_kind,
                                                            'by', k.learn_by_name) order by k.learn_no), '[]'::jsonb)
                  from public.hub_knowledge_cards k where not k.is_test and k.learn_day = p_day and k.learn_no is not null and k.status <> 'archived' and k.learned_at <= v_to),
    'decisions', (select count(*) from public.hub_card_jobs j where not j.is_test and j.decision is not null and j.finished_at >= v_from and j.finished_at <= v_to),
    'budget_alerts', (select count(*) from public.hub_alerts a where a.kind in ('budget_pct', 'budget_cap', 'api_credit') and not a.is_test and a.created_at >= v_from and a.created_at < v_to),
    -- H9: the sends held back by the shared limit that day (kept and tried again — never dropped silently)
    'limit_deferred', (select count(*) from public.whatsapp_messages w where not w.is_test and w.deferred_at >= v_from and w.deferred_at < v_to)
                    + (select count(*) from public.eyab_messages e where not e.is_test and e.deferred_at >= v_from and e.deferred_at < v_to)
                    + (select count(*) from public.hub_departures d where not d.is_test and ((d.check_deferred_at >= v_from and d.check_deferred_at < v_to)
                                                                                         or (d.review_deferred_at >= v_from and d.review_deferred_at < v_to))),
    -- S1 (25 Nov 2026): the day's conversations by channel («المحادثات: 34 (واتساب 25، انستجرام 6، ماسنجر 3)»)
    'channels', (select jsonb_build_object('whatsapp', count(*) filter (where z.kind = 'whatsapp'), 'instagram', count(*) filter (where z.kind = 'instagram'),
                                           'messenger', count(*) filter (where z.kind = 'messenger'), 'total', count(*))
                   from (select distinct c.id, ch.kind from public.hub_conversations c join public.hub_channels ch on ch.id = c.channel_id
                           join public.hub_messages m on m.conversation_id = c.id
                          where not c.is_test and m.direction = 'in' and m.author = 'guest' and m.sent_at >= v_from and m.sent_at < v_to) z),
    'built_at', now());
end;
$function$;

create or replace function public.report_hub(p_branch text, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_br text[] := internal.metrics_branches('reports', p_branch);
  v_a timestamptz;
  v_b timestamptz;
  v_rate numeric := coalesce((internal.setting('wa_message_cost') ->> 'utility')::numeric, 0);
  v_out jsonb;
begin
  perform internal.metrics_period(p_from, p_to);
  v_a := p_from::timestamp at time zone 'Asia/Riyadh';
  v_b := (p_to + 1)::timestamp at time zone 'Asia/Riyadh';
  with units as (
    select u.id, u.key, u.name_ar, u.branch_slug, u.sort from public.hub_units u where u.branch_slug = any (v_br) and not u.is_test),
  conv as (
    select c.* from public.hub_conversations c where not c.is_test and c.created_at >= v_a and c.created_at < v_b and c.unit_id in (select id from units)),
  -- the assistant's first reply: the episode's first live reply turn that answered (from the episode's first guest message —
  -- the conversation's start); the turns, never the message table (no text is read by a report)
  first_ai as (
    select t.conversation_id, min(t.finished_at) as at from public.hub_turns t join conv c on c.id = t.conversation_id
     where t.kind = 'reply' and t.status = 'done' and t.mode = 'live' and not t.is_test
       and exists (select 1 from jsonb_array_elements_text(coalesce(t.decision -> 'actions', '[]'::jsonb)) a where a not in ('noop', 'tag', 'handoff')) group by 1),
  ai_rt as (
    select c.unit_id, extract(epoch from a.at - c.created_at) / 60.0 as min from conv c join first_ai a on a.conversation_id = c.id where a.at >= c.created_at),
  ho as (
    select h.* from public.hub_handoffs h where not h.is_test and not h.extra and h.created_at >= v_a and h.created_at < v_b and h.unit_id in (select id from units)),
  staff_rt as (select h.unit_id, extract(epoch from h.first_reply_at - h.created_at) / 60.0 as min from ho h where h.first_reply_at is not null),
  drafts as (
    select d.*, c.unit_id from public.hub_drafts d join conv c on c.id = d.conversation_id where d.kind = 'stay' and not d.sim and not d.is_test),
  bk as (
    select r.* from public.reservations r where not r.is_test and r.booking_source = 'assistant_whatsapp' and r.created_at >= v_a and r.created_at < v_b and r.branch = any (v_br)),
  topics as (
    select k, count(*) as n from public.hub_turns t cross join lateral unnest(t.topics) k
     where not t.is_test and t.kind = 'reply' and t.created_at >= v_a and t.created_at < v_b and t.unit_id in (select id from units)
       and k not in ('greeting', 'thanks_closing') group by k order by n desc, k limit 10)
  select jsonb_build_object(
    'period', jsonb_build_object('from', p_from, 'to', p_to),
    'units', (select coalesce(jsonb_agg(jsonb_build_object(
        'key', un.key, 'name_ar', un.name_ar, 'branch', un.branch_slug,
        'conversations', (select count(*) from conv c where c.unit_id = un.id),
        'handed_off', (select count(distinct h.conversation_id) from ho h where h.unit_id = un.id),
        'assistant_only', (select count(*) from conv c where c.unit_id = un.id and exists (select 1 from first_ai a where a.conversation_id = c.id)
                            and not exists (select 1 from ho h where h.conversation_id = c.id)),
        'no_reply', (select count(distinct e.conversation_id) from public.hub_conversation_events e join public.hub_conversations x on x.id = e.conversation_id
                         where (e.kind = 'state' and e.reason = 'window_closed'
                              or e.kind = 'close' and e.reason = 'stale' and not exists (select 1 from public.hub_conversation_events y where y.conversation_id = e.conversation_id and y.kind = 'state'
                                   and y.reason in ('window_closed', 'window_closed_cleanup') and y.at < e.at and y.at > e.at - interval '3 days')) and not e.is_test and e.at >= v_a and e.at < v_b and x.unit_id = un.id),
        'ai_median_min', (select round(percentile_cont(0.5) within group (order by x.min)::numeric, 1) from ai_rt x where x.unit_id = un.id),
        'ai_p90_min', (select round(percentile_cont(0.9) within group (order by x.min)::numeric, 1) from ai_rt x where x.unit_id = un.id),
        'staff_median_min', (select round(percentile_cont(0.5) within group (order by x.min)::numeric, 1) from staff_rt x where x.unit_id = un.id),
        'staff_p90_min', (select round(percentile_cont(0.9) within group (order by x.min)::numeric, 1) from staff_rt x where x.unit_id = un.id),
        'quoted', (select count(*) from drafts d where d.unit_id = un.id and d.quote is not null),
        'booked', (select count(*) from drafts d where d.unit_id = un.id and d.reservation_id is not null),
        -- «وضع الاستعداد»: the waits answered by staff inside them / by the assistant after them
        'standby_staff', (select count(*) from public.hub_turns t where t.unit_id = un.id and not t.is_test and t.standby_outcome = 'staff'
                           and t.created_at >= v_a and t.created_at < v_b),
        'standby_assistant', (select count(*) from public.hub_turns t where t.unit_id = un.id and not t.is_test and t.standby_outcome = 'assistant'
                               and t.created_at >= v_a and t.created_at < v_b),
        'model_cost_usd', (select round(coalesce(sum(x.cost_usd), 0), 4) from public.hub_usage_daily x
                            where x.unit_id = un.id and not x.is_test and x.source in ('turn', 'staff') and x.day between p_from and p_to))
        order by un.sort, un.key), '[]'::jsonb) from units un),
    -- 1 Jan 2027: what is in «لم يُرد عليها» now, by what it is about
    'unanswered_open', (select jsonb_build_object('total', count(*), 'complaint', count(*) filter (where k = 'complaint'), 'payment', count(*) filter (where k = 'payment'),
                                                  'change', count(*) filter (where k = 'change'), 'other', count(*) filter (where k = 'other'))
                          from (select internal.hub_case_type(c.human_reason) as k from public.hub_conversations c
                                 where c.unanswered_at is not null and c.state <> 'closed' and not c.is_test and c.unit_id in (select id from units)) z),
    'bookings', (select jsonb_build_object('instant', count(*) filter (where b.confirmation = 'instant'), 'request', count(*) filter (where b.confirmation is distinct from 'instant'),
                                           'confirmed', count(*) filter (where b.status = 'confirmed'),
                                           'revenue', coalesce(sum(internal.res_revenue(b.id)) filter (where b.status = 'confirmed'), 0)) from bk b),
    'sales_requests', (select jsonb_build_object('hall', count(*) filter (where e.request_type = 'event'), 'group', count(*) filter (where e.request_type <> 'event'))
                         from public.partner_enquiries e where not e.is_test and e.page_url = 'whatsapp' and e.created_at >= v_a and e.created_at < v_b
                           and (e.branch = any (v_br) or e.branch = 'both')),
    'topics', (select coalesce(jsonb_agg(jsonb_build_object('key', t.k, 'label_ar', coalesce(x.label_ar, t.k), 'count', t.n) order by t.n desc, t.k), '[]'::jsonb)
                 from topics t left join public.hub_topics x on x.key = t.k),
    -- S2e (Ahmed's §6): the conversations per channel (WhatsApp, Instagram, Messenger); «السوشيال» counted by its
    -- conversation's branch, or — branch unknown — for a user who sees every branch
    'by_channel', (select jsonb_build_object('whatsapp', count(*) filter (where ch.kind not in ('instagram', 'messenger')),
                                             'instagram', count(*) filter (where ch.kind = 'instagram'), 'messenger', count(*) filter (where ch.kind = 'messenger'))
                     from public.hub_conversations c join public.hub_channels ch on ch.id = c.channel_id join public.hub_units u on u.id = c.unit_id
                    where not c.is_test and c.created_at >= v_a and c.created_at < v_b and not u.is_test
                      and (u.branch_slug = any (v_br) or (u.branch_slug is null and (c.branch_slug = any (v_br) or (c.branch_slug is null and cardinality(v_br) >= 2))))),
    'whatsapp', (select jsonb_build_object('templates', n, 'estimate_usd', round(n * v_rate, 4)) from (
        select (select count(*) from public.hub_staff_sends s where not s.is_test and s.status in ('accepted', 'sent', 'delivered', 'read') and s.created_at >= v_a and s.created_at < v_b)
             + (select count(*) from public.whatsapp_messages w join bk b on b.ref = w.ref where w.status in ('accepted', 'sent', 'delivered', 'read')) as n) z))
  into v_out;
  return internal.money(v_out);
end;
$function$;

-- ── 7. who may call what ──
revoke all on function internal.hub_greeting_text(text), internal.hub_reply_until(public.hub_conversations), internal.hub_actionable(public.hub_conversations, timestamptz),
  internal.hub_case_type(text), internal.hub_unanswered_undo(uuid) from public, anon, authenticated;
revoke all on function public.hub_requeue(uuid) from public, anon;
grant execute on function public.hub_requeue(uuid) to authenticated;
