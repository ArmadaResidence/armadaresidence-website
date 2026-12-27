-- Late guest messages (Ahmed, 27 Dec 2026 in his brief — DECISIONS.md 2026-12-27 «Late messages, and three follow-ups of the
-- stall»). After the stall of that day the assistant answered messages hours old, eight of them after a colleague had already
-- replied from the branch's phone. A guest message is LATE when it is stored more than hub_late_minutes (a setting, 15) after
-- WhatsApp / Instagram / Messenger sent it:
--   - it is stored and shown at its real time, marked «وصلت متأخرة»; it never starts or joins an assistant turn;
--   - a colleague replied after it was sent (the phone or the dashboard) → stored only; nobody did → the conversation waits for
--     the team (hub_conversations.late_since, beside its own state, like send_failed_at): the assistant keeps answering the
--     guest's on-time messages as usual and reads the late ones as history;
--   - late_since is never set by hand: internal.hub_late_refresh works it out from the messages themselves, so a guest
--     message, the phone's echoes and repeated deliveries end the same in every order;
--   - one alert per unit for a whole batch (internal.hub_late_alerts, from hub_inbox_tick), never one per message.
-- What a tap, a typed «إلغاء» or an opt-out word does with a late message is the functions' (wa-automation, social-inbound).
-- Undo: docs/late-messages-undo.sql (after the functions of before are released again).
set lock_timeout = '10s';

-- ───────────── 1. the marks ─────────────
alter table public.hub_messages add column if not exists is_late boolean not null default false;
comment on column public.hub_messages.is_late is 'A guest message stored more than hub_late_minutes after it was sent: shown «وصلت متأخرة», never handled by the assistant.';
alter table public.hub_conversations add column if not exists late_since timestamptz;
alter table public.hub_conversations add column if not exists late_at timestamptz;
alter table public.hub_conversations add column if not exists late_handoff_id uuid;
comment on column public.hub_conversations.late_since is 'The earliest late guest message no colleague has answered (internal.hub_late_refresh; NULL = none waits).';
comment on column public.hub_conversations.late_at is 'When the last late message that waits reached us (the batch''s alert goes once it is quiet).';
comment on column public.hub_conversations.late_handoff_id is 'The batch alert that covered this conversation (hub_handoffs, reason late_messages).';
create table if not exists public.hub_social_unsent (
  channel_id uuid not null references public.hub_channels (id) on delete cascade,
  provider_message_id text not null check (char_length(provider_message_id) between 1 and 200),
  unsent_at timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (channel_id, provider_message_id)
);
comment on table public.hub_social_unsent is 'Instagram: an unsend that reached us before its message (Meta delivers a message again when it was not stored). Ids and times only.';
alter table public.hub_social_unsent enable row level security;
revoke all on public.hub_social_unsent from public, anon, authenticated;
create index if not exists hub_messages_late on public.hub_messages (conversation_id, sent_at) where is_late;
create index if not exists hub_conversations_late on public.hub_conversations (late_since) where late_since is not null;

-- ───────────── 2. the rule ─────────────
create or replace function internal.hub_late_minutes() returns integer
language sql stable security definer set search_path = '' as $$
  select internal.hub_setting_int('hub_late_minutes', 15)
$$;

-- a late message that asks for an answer: not a reaction, an unsent message, the tap «سأغادر في موعدي» or an opt-out word
create or replace function internal.hub_late_ask(g public.hub_messages) returns boolean
language sql immutable set search_path = '' as $$
  select g.is_late and g.direction = 'in' and g.author = 'guest' and g.kind <> 'reaction' and not (g.payload ? 'unsent_at') and not (g.payload ? 'late_optout')
     and coalesce(g.payload ->> 'button_id', '') not like 'hubo:leave%' and coalesce(g.payload ->> 'button_id', '') not in ('سأغادر في موعدي', 'Leaving as planned')
$$;

-- a colleague wrote to this guest on this channel after that time, from the phone or the dashboard (the second is the finest
-- time WhatsApp gives: a reply in the same second is not taken for an answer)
create or replace function internal.hub_late_answered(p_channel uuid, p_profile uuid, p_at timestamptz) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.hub_conversations x join public.hub_messages m on m.conversation_id = x.id
                  where x.channel_id = p_channel and x.guest_profile_id = p_profile and m.direction = 'out' and m.author in ('staff', 'phone') and m.kind <> 'note'
                    and (m.status in ('accepted', 'sent', 'delivered', 'read') or (m.status = 'test' and x.is_test)) and date_trunc('second', m.sent_at) > p_at)
$$;

-- works out late_since from the messages; p_new = a late message has just been stored
create or replace function internal.hub_late_refresh(p_conversation uuid, p_new boolean default false) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  c public.hub_conversations;
  v_since timestamptz;
begin
  select * into c from public.hub_conversations where id = p_conversation for update;
  if c.id is null then return null; end if;
  if c.state <> 'closed' and internal.hub_social_may_reply(c)
     and not exists (select 1 from public.guest_profiles g where g.id = c.guest_profile_id and g.hub_blocked_at is not null) then
    select min(g.sent_at) into v_since from public.hub_messages g
     where g.conversation_id = c.id and g.is_late and internal.hub_late_ask(g) and not internal.hub_late_answered(c.channel_id, c.guest_profile_id, g.sent_at)
       -- «إعادة للمساعد» after it reached us: a colleague has seen it
       and not exists (select 1 from public.hub_conversation_events e where e.conversation_id = c.id and e.kind = 'resume' and e.reason = 'release' and e.at >= g.created_at);
  end if;
  if v_since is distinct from c.late_since or (p_new and v_since is not null) then
    update public.hub_conversations
       set late_since = v_since, late_at = case when v_since is null then null when p_new then now() else coalesce(late_at, now()) end,
           late_handoff_id = case when v_since is not null then late_handoff_id end
     where id = c.id;
    if (v_since is null) <> (c.late_since is null) and not c.is_test then
      insert into public.dashboard_signals (kind, branch, unit_id) select 'hub_state', u.branch_slug, u.id from public.hub_units u where u.id = c.unit_id;
    end if;
  end if;
  return v_since;
end;
$$;

-- the conversation a late message belongs to: the open one; else, when a colleague answered it already, the one of that answer
-- (closed, and it stays closed); else a new one, for the team
create or replace function internal.hub_late_conversation(p_channel public.hub_channels, p_profile uuid, p_at timestamptz, p_test boolean, p_referral jsonb) returns public.hub_conversations
language plpgsql security definer set search_path = '' as $$
declare c public.hub_conversations;
begin
  if not exists (select 1 from public.hub_conversations x where x.channel_id = p_channel.id and x.guest_profile_id = p_profile and x.state <> 'closed')
     and internal.hub_late_answered(p_channel.id, p_profile, p_at) then
    select x.* into c from public.hub_conversations x join public.hub_messages m on m.conversation_id = x.id
     where x.channel_id = p_channel.id and x.guest_profile_id = p_profile and m.direction = 'out' and m.author in ('staff', 'phone') and m.kind <> 'note' and date_trunc('second', m.sent_at) > p_at
     order by m.sent_at, m.created_at limit 1;
    return c;
  end if;
  return internal.hub_conversation_for(p_channel, p_profile, p_test, p_referral);
end;
$$;

-- the conversation went on after that time: an on-time guest message, or an answer of anyone's
create or replace function internal.hub_went_on(p_conversation uuid, p_message uuid, p_at timestamptz) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.hub_messages m where m.conversation_id = p_conversation and m.id <> p_message and m.kind <> 'note' and m.author <> 'phone_auto' and not m.is_late
                    and m.status not in ('failed', 'rejected', 'superseded', 'pending_approval', 'held') and coalesce(m.sent_at, m.created_at) > p_at)
$$;

-- a late phone reply in a conversation that went on: it answers what waited then, and leaves the rest as it is
create or replace function internal.hub_late_echo(p_conversation uuid, p_at timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare
  c public.hub_conversations;
  v_next timestamptz;
begin
  select * into c from public.hub_conversations where id = p_conversation for update;
  if c.state = 'human' and c.waiting_since is not null and c.waiting_since <= p_at and c.state_changed_at <= p_at then
    -- the on-time messages that came after it and that nobody has answered yet
    select min(g.sent_at) into v_next from public.hub_messages g
     where g.conversation_id = c.id and g.direction = 'in' and g.author = 'guest' and not g.is_late and g.kind <> 'reaction' and not (g.payload ? 'unsent_at') and g.sent_at > p_at
       and not exists (select 1 from public.hub_messages o where o.conversation_id = c.id and o.direction = 'out' and o.author in ('assistant', 'staff', 'phone') and o.kind <> 'note'
                          and o.status in ('accepted', 'sent', 'delivered', 'read', 'test') and coalesce(o.sent_at, o.created_at) >= g.sent_at
                          and not coalesce((o.payload ->> 'notice')::boolean, false) and not coalesce((o.payload ->> 'handoff')::boolean, false));
    if c.owner_kind is null then
      insert into public.hub_conversation_events (conversation_id, kind, from_value, to_value, reason, is_test) values (c.id, 'owner', null, 'phone', 'phone_reply', c.is_test);
    end if;
    perform set_config('app.hub_staff_at', p_at::text, true);
    update public.hub_conversations
       set owner_kind = coalesce(owner_kind, 'phone'), last_staff_at = greatest(coalesce(last_staff_at, p_at), p_at), first_response_at = coalesce(first_response_at, p_at), waiting_since = v_next
     where id = c.id;
    perform set_config('app.hub_staff_at', '', true);
  elsif c.state <> 'human' then
    update public.hub_conversations set last_staff_at = greatest(coalesce(last_staff_at, p_at), p_at) where id = c.id;
  end if;
end;
$$;

-- a colleague's reply (sent, or its outcome known), or a late message changed (unsent): late_since worked out again
create or replace function internal.hub_late_on_message() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.direction = 'out' then
    if new.author not in ('staff', 'phone') or new.kind = 'note' then return null; end if;
  elsif not new.is_late or tg_op = 'INSERT' then
    return null;
  end if;
  perform internal.hub_late_refresh(x.id) from public.hub_conversations x join public.hub_conversations o on o.channel_id = x.channel_id and o.guest_profile_id = x.guest_profile_id
    where o.id = new.conversation_id and x.late_since is not null;
  return null;
end;
$$;
create or replace trigger hub_messages_late_answer after insert or update of status, payload on public.hub_messages for each row
  when (new.direction = 'out' or new.is_late) execute function internal.hub_late_on_message();

-- ───────────── 3. storing: a late message is recorded, never acted on ─────────────

create or replace function public.hub_ingest_inbound(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_test boolean := coalesce((p ->> 'is_test')::boolean, false);
  ch public.hub_channels;
  g public.guest_profiles;
  c public.hub_conversations;
  v_at timestamptz := coalesce(nullif(p ->> 'sent_at', '')::timestamptz, now());
  v_kind text := coalesce(nullif(p ->> 'kind', ''), 'unsupported');
  v_pid text := nullif(left(p ->> 'provider_id', 200), '');
  v_mid uuid;
  -- 27 Dec 2026: stored more than hub_late_minutes after WhatsApp sent it
  v_late boolean := v_at < now() - make_interval(mins => internal.hub_late_minutes());
  v_name text := nullif(left(btrim(regexp_replace(coalesce(p ->> 'profile_name', ''), '[[:cntrl:]]', ' ', 'g')), 120), '');
begin
  if not internal.hub_setting_bool('hub_inbox_on') then return jsonb_build_object('stored', false, 'reason', 'inbox_off', 'late', v_late); end if;
  perform set_config('app.actor', 'whatsapp', true);
  if v_pid is null then return jsonb_build_object('stored', false, 'reason', 'no_id'); end if;
  if v_at > now() + interval '5 minutes' then v_at := now(); end if;
  select * into ch from public.hub_channels x where x.kind = 'whatsapp' and x.address = p ->> 'channel';
  if ch.id is null then return jsonb_build_object('stored', false, 'reason', 'unknown_channel'); end if;
  if exists (select 1 from public.hub_messages m where m.channel_id = ch.id and m.provider_message_id = v_pid) then
    return jsonb_build_object('stored', false, 'reason', 'duplicate');
  end if;
  if v_kind not in ('text', 'interactive', 'button_reply', 'image', 'audio', 'video', 'document', 'location', 'sticker', 'contacts', 'reaction', 'order') then
    v_kind := 'unsupported';
  end if;
  g := internal.hub_profile_for(p ->> 'phone', v_test);
  -- an inbound message counts as activity for the 24-month profile retention (spec §3.5)
  update public.guest_profiles set wa_profile_name = coalesce(v_name, wa_profile_name), last_activity_at = greatest(last_activity_at, now()) where id = g.id;
  c := case when v_late then internal.hub_late_conversation(ch, g.id, v_at, v_test, internal.hub_clean_referral(p -> 'referral'))
            else internal.hub_conversation_for(ch, g.id, v_test, internal.hub_clean_referral(p -> 'referral')) end;
  begin
    insert into public.hub_messages (conversation_id, channel_id, direction, author, kind, body, payload, provider_message_id, idempotency_key, status, sent_at,
                                     media_mime, is_test, is_late)
    values (c.id, ch.id, 'in', 'guest', v_kind, nullif(left(p ->> 'body', 8000), ''),
            case when jsonb_typeof(p -> 'payload') = 'object' then p -> 'payload' else '{}'::jsonb end,
            v_pid, 'in:' || ch.id || ':' || v_pid, 'received', v_at, nullif(left(p -> 'media' ->> 'mime', 120), ''), v_test, v_late)
    returning id into v_mid;
  exception when unique_violation then
    return jsonb_build_object('stored', false, 'reason', 'duplicate');
  end;
  update public.hub_conversations
     set last_guest_at = greatest(coalesce(last_guest_at, v_at), v_at),
         window_expires_at = greatest(coalesce(window_expires_at, v_at + interval '24 hours'), v_at + interval '24 hours'),
         -- a late one waits through late_since (internal.hub_late_refresh), so the on-time ones keep their own rules
         waiting_since = case when v_late then waiting_since else coalesce(waiting_since, v_at) end
   where id = c.id;
  if v_late then perform internal.hub_late_refresh(c.id, true); end if;
  return jsonb_build_object('stored', true, 'late', v_late, 'conversation_id', c.id, 'message_id', v_mid, 'unit', (select u.key from public.hub_units u where u.id = ch.unit_id),
                            'media_wanted', v_kind in ('image', 'audio', 'video', 'document', 'sticker') and coalesce(p -> 'media' ->> 'id', '') <> '');
end;
$$;

create or replace function public.hub_ingest_social(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_test boolean := coalesce((p ->> 'is_test')::boolean, false);
  ch public.hub_channels;
  g public.guest_profiles;
  c public.hub_conversations;
  v_at timestamptz := coalesce(nullif(p ->> 'sent_at', '')::timestamptz, now());
  v_kind text := coalesce(nullif(p ->> 'kind_msg', ''), 'unsupported');
  v_pid text := nullif(left(p ->> 'provider_id', 200), '');
  v_mid uuid;
  v_gone public.hub_social_unsent;
  -- 27 Dec 2026: stored more than hub_late_minutes after Meta sent it
  v_late boolean := v_at < now() - make_interval(mins => internal.hub_late_minutes());
  v_name text := nullif(left(btrim(regexp_replace(coalesce(p ->> 'name', ''), '[[:cntrl:]]', ' ', 'g')), 120), '');
  v_user_name text := nullif(left(btrim(regexp_replace(coalesce(p ->> 'username', ''), '[[:cntrl:]]', ' ', 'g')), 60), '');
begin
  if not internal.hub_setting_bool('hub_inbox_on') then return jsonb_build_object('stored', false, 'reason', 'inbox_off', 'late', v_late); end if;
  perform set_config('app.actor', 'meta', true);
  if v_pid is null then return jsonb_build_object('stored', false, 'reason', 'no_id'); end if;
  if v_at > now() + interval '5 minutes' then v_at := now(); end if;
  select * into ch from public.hub_channels x where x.provider = 'meta' and x.kind = p ->> 'kind' and x.address = p ->> 'channel';
  if ch.id is null then return jsonb_build_object('stored', false, 'reason', 'unknown_channel'); end if;
  if exists (select 1 from public.hub_messages m where m.channel_id = ch.id and m.provider_message_id = v_pid) then
    return jsonb_build_object('stored', false, 'reason', 'duplicate');
  end if;
  if v_kind not in ('text', 'interactive', 'button_reply', 'image', 'audio', 'video', 'document', 'location', 'sticker', 'reaction') then v_kind := 'unsupported'; end if;
  g := internal.hub_social_profile(ch, p ->> 'user', v_name, v_user_name, v_test);
  c := case when v_late then internal.hub_late_conversation(ch, g.id, v_at, v_test, null) else internal.hub_conversation_for(ch, g.id, v_test, null) end;
  begin
    insert into public.hub_messages (conversation_id, channel_id, direction, author, kind, body, payload, provider_message_id, idempotency_key, status, sent_at,
                                     media_mime, is_test, is_late)
    values (c.id, ch.id, 'in', 'guest', v_kind, nullif(left(p ->> 'body', 8000), ''),
            case when jsonb_typeof(p -> 'payload') = 'object' then p -> 'payload' else '{}'::jsonb end,
            v_pid, 'in:' || ch.id || ':' || v_pid, 'received', v_at, nullif(left(p -> 'media' ->> 'mime', 120), ''), v_test, v_late)
    returning id into v_mid;
  exception when unique_violation then
    return jsonb_build_object('stored', false, 'reason', 'duplicate');
  end;
  update public.hub_conversations
     set last_guest_at = greatest(coalesce(last_guest_at, v_at), v_at),
         window_expires_at = greatest(coalesce(window_expires_at, v_at + interval '24 hours'), v_at + interval '24 hours'),
         waiting_since = case when v_late then waiting_since else coalesce(waiting_since, v_at) end
   where id = c.id;
  if v_late then
    -- S10: a real account on a channel in «حسابات التجربة فقط» is recorded only, late or not (hub_turn_queue does it for the others)
    if not internal.hub_social_may_reply(c) then perform internal.hub_to_team(c, 'social_record_only'); end if;
    perform internal.hub_late_refresh(c.id, true);
  end if;
  -- the guest had unsent it before it reached us (public.hub_social_unsend remembered it): erased at once
  select * into v_gone from public.hub_social_unsent x where x.channel_id = ch.id and x.provider_message_id = v_pid;
  if v_gone.provider_message_id is not null then
    perform public.hub_social_unsend(jsonb_build_object('kind', ch.kind, 'channel', ch.address, 'user', p ->> 'user', 'provider_id', v_pid, 'unsent_at', v_gone.unsent_at, 'is_test', v_test));
    return jsonb_build_object('stored', true, 'unsent', true, 'late', v_late, 'conversation_id', c.id, 'message_id', v_mid, 'profile_id', g.id, 'media_wanted', false);
  end if;
  return jsonb_build_object('stored', true, 'late', v_late, 'conversation_id', c.id, 'message_id', v_mid, 'unit', (select u.key from public.hub_units u where u.id = ch.unit_id),
                            'profile_id', g.id, 'may_reply', internal.hub_social_may_reply(c),
                            'media_wanted', v_kind in ('image', 'audio', 'video', 'document', 'sticker') and coalesce(p -> 'media' ->> 'url', '') <> '');
end;
$$;

create or replace function public.hub_ingest_echo(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_test boolean := coalesce((p ->> 'is_test')::boolean, false);
  ch public.hub_channels;
  g public.guest_profiles;
  c public.hub_conversations;
  v_at timestamptz := coalesce(nullif(p ->> 'sent_at', '')::timestamptz, now());
  v_kind text := coalesce(nullif(p ->> 'kind', ''), 'unsupported');
  v_pid text := nullif(left(p ->> 'provider_id', 200), '');
  v_mid uuid;
  v_auto boolean := false;
  v_tap boolean := false;
  v_late boolean;
  v_title text := nullif(left(btrim(coalesce(p #>> '{payload,button_title}', case when p ->> 'kind' = 'text' then p ->> 'body' end, '')), 40), '');
  v_ctx text := nullif(left(coalesce(p #>> '{payload,context_id}', ''), 200), '');
begin
  if not internal.hub_setting_bool('hub_inbox_on') then return jsonb_build_object('stored', false, 'reason', 'inbox_off'); end if;
  perform set_config('app.actor', 'whatsapp', true);
  if v_pid is null then return jsonb_build_object('stored', false, 'reason', 'no_id'); end if;
  if v_at > now() + interval '5 minutes' then v_at := now(); end if;
  select * into ch from public.hub_channels x where x.kind = 'whatsapp' and x.address = p ->> 'channel';
  if ch.id is null then return jsonb_build_object('stored', false, 'reason', 'unknown_channel'); end if;
  if exists (select 1 from public.hub_messages m where m.channel_id = ch.id and m.provider_message_id = v_pid) then
    return jsonb_build_object('stored', false, 'reason', 'duplicate');
  end if;
  if v_kind not in ('text', 'interactive', 'image', 'audio', 'video', 'document', 'location', 'sticker', 'contacts', 'reaction', 'template') then
    v_kind := 'unsupported';
  end if;
  v_auto := v_kind = 'text' and exists (select 1 from public.hub_phone_auto_texts a where a.channel_id = ch.id and a.body = internal.hub_auto_text(p ->> 'body'));
  -- Ahmed, 26 Dec 2026: a Nazeel link (the contract to sign, the invoice) is sent by Nazeel's button, never a reply to the guest
  v_auto := v_auto or coalesce(p ->> 'body', '') ~* 'https?://([a-z0-9-]+\.)*nazeel\.net(/|\s|$)';
  g := internal.hub_profile_for(p ->> 'phone', v_test);
  c := internal.hub_conversation_for(ch, g.id, v_test, null);
  -- Ahmed, 26 Dec 2026 (c3972d3c): the number's own greeting reaches us one second after the guest's first message as a type
  -- YCloud cannot open, or with a small difference from the saved text — within 15 seconds of the first message of this
  -- conversation, before anyone of the team wrote, on a number whose greeting is saved: automatic, never a takeover
  if not v_auto and exists (select 1 from public.hub_phone_auto_texts a where a.channel_id = ch.id)
     and ((v_kind = 'unsupported' and nullif(btrim(coalesce(p ->> 'body', '')), '') is null)
          or (v_kind = 'text' and length(internal.hub_auto_key(p ->> 'body')) >= 40
              and exists (select 1 from public.hub_phone_auto_texts a where a.channel_id = ch.id and left(internal.hub_auto_key(a.body), 40) = left(internal.hub_auto_key(p ->> 'body'), 40))))
     and not exists (select 1 from public.hub_messages m where m.conversation_id = c.id and m.direction = 'in' and m.sent_at < v_at - interval '15 seconds')
     and not exists (select 1 from public.hub_messages m where m.conversation_id = c.id and m.direction = 'out' and m.author in ('staff', 'phone')) then
    v_auto := true;
  end if;
  -- D (Ahmed, 14 Nov 2026): a staff member's tap on one of the assistant's own buttons in the WhatsApp Business app — an
  -- interactive echo that answers an assistant message (its context id), or carries one of the titles of an assistant
  -- interactive message of the last 10 minutes, or (no text, no detail) follows one within 10 minutes
  if v_kind in ('interactive', 'text') and exists (
       select 1 from public.hub_messages a
        where a.conversation_id = c.id and a.direction = 'out' and a.author = 'assistant' and a.kind = 'interactive'
          and ((v_ctx is not null and a.provider_message_id = v_ctx)
               or (a.created_at > v_at - interval '10 minutes' and a.created_at <= v_at + interval '1 minute'
                   and (v_title is not null and exists (select 1 from jsonb_array_elements(coalesce(a.payload -> 'buttons', '[]'::jsonb)) b where b ->> 'title' = v_title)
                        or (v_kind = 'interactive' and v_title is null and v_ctx is null and nullif(btrim(coalesce(p ->> 'body', '')), '') is null))))) then
    v_tap := true;
  end if;
  if v_tap then
    begin
      insert into public.hub_messages (conversation_id, channel_id, direction, author, kind, body, payload, provider_message_id, idempotency_key, status, sent_at, is_test)
      values (c.id, ch.id, 'out', 'phone', 'note', 'ضغطة زر من الجوال' || case when v_title is not null then ': ' || v_title else '' end,
              jsonb_build_object('phone_tap', true, 'button_title', v_title), v_pid, 'echo:' || ch.id || ':' || v_pid, 'internal', v_at, v_test)
      returning id into v_mid;
    exception when unique_violation then
      return jsonb_build_object('stored', false, 'reason', 'duplicate');
    end;
    return jsonb_build_object('stored', true, 'conversation_id', c.id, 'message_id', v_mid, 'auto', false, 'tap', true);
  end if;
  begin
    insert into public.hub_messages (conversation_id, channel_id, direction, author, kind, body, payload, provider_message_id, idempotency_key, status, sent_at, is_test)
    values (c.id, ch.id, 'out', case when v_auto then 'phone_auto' else 'phone' end, v_kind, nullif(left(p ->> 'body', 8000), ''),
            case when jsonb_typeof(p -> 'payload') = 'object' then p -> 'payload' else '{}'::jsonb end,
            v_pid, 'echo:' || ch.id || ':' || v_pid, 'sent', v_at, v_test)
    returning id into v_mid;
  exception when unique_violation then
    return jsonb_build_object('stored', false, 'reason', 'duplicate');
  end;
  -- «رسالة تلقائية من الجوال»: stored and shown, nothing else (no T23, no owner, the wait kept)
  if v_auto then
    return jsonb_build_object('stored', true, 'conversation_id', c.id, 'message_id', v_mid, 'auto', true);
  end if;
  -- 27 Dec 2026: a reply from the phone that reaches us late counts from the time it was sent (staff_active_at too, so the
  -- assistant's return is not put off), and never takes over a conversation that went on after it
  v_late := v_at < now() - make_interval(mins => internal.hub_late_minutes());
  if v_late and internal.hub_went_on(c.id, v_mid, v_at) then
    perform internal.hub_late_echo(c.id, v_at);
    return jsonb_build_object('stored', true, 'late', true, 'conversation_id', c.id, 'message_id', v_mid, 'auto', false);
  end if;
  perform set_config('app.hub_staff_at', case when v_late then v_at::text else '' end, true);
  if c.state <> 'human' then
    insert into public.hub_conversation_events (conversation_id, kind, from_value, to_value, reason, is_test)
    values (c.id, 'handoff', c.state, 'human', 'phone_reply', c.is_test);
  end if;
  if c.owner_kind is distinct from 'phone' then
    insert into public.hub_conversation_events (conversation_id, kind, from_value, to_value, reason, is_test)
    values (c.id, 'owner', c.owner_kind, 'phone', 'phone_reply', c.is_test);
  end if;
  update public.hub_conversations
     set state_before_human = case when state <> 'human' and state in ('new', 'inquiry', 'collecting', 'quoted', 'awaiting_confirmation', 'booked') then state else state_before_human end,
         state_changed_at = case when state <> 'human' then now() else state_changed_at end,
         human_reason = case when state <> 'human' then 'phone_reply' else human_reason end,
         state = 'human',
         owner_kind = 'phone',
         owner_staff_id = null,
         last_staff_at = greatest(coalesce(last_staff_at, v_at), v_at),
         first_response_at = coalesce(first_response_at, case when waiting_since is not null then v_at end),
         waiting_since = null
   where id = c.id;
  perform set_config('app.hub_staff_at', '', true);
  return jsonb_build_object('stored', true, 'conversation_id', c.id, 'message_id', v_mid, 'auto', false);
end;
$$;

create or replace function public.hub_ingest_social_echo(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_test boolean := coalesce((p ->> 'is_test')::boolean, false);
  ch public.hub_channels;
  g public.guest_profiles;
  c public.hub_conversations;
  v_at timestamptz := coalesce(nullif(p ->> 'sent_at', '')::timestamptz, now());
  v_kind text := coalesce(nullif(p ->> 'kind_msg', ''), 'unsupported');
  v_pid text := nullif(left(p ->> 'provider_id', 200), '');
  v_mid uuid;
  v_late boolean;
begin
  if not internal.hub_setting_bool('hub_inbox_on') then return jsonb_build_object('stored', false, 'reason', 'inbox_off'); end if;
  perform set_config('app.actor', 'meta', true);
  if v_pid is null then return jsonb_build_object('stored', false, 'reason', 'no_id'); end if;
  if v_at > now() + interval '5 minutes' then v_at := now(); end if;
  select * into ch from public.hub_channels x where x.provider = 'meta' and x.kind = p ->> 'kind' and x.address = p ->> 'channel';
  if ch.id is null then return jsonb_build_object('stored', false, 'reason', 'unknown_channel'); end if;
  -- our own send echoed back (the id we recorded) is never a staff reply
  if exists (select 1 from public.hub_messages m where m.channel_id = ch.id and m.provider_message_id = v_pid) then
    return jsonb_build_object('stored', false, 'reason', 'duplicate');
  end if;
  if v_kind not in ('text', 'interactive', 'image', 'audio', 'video', 'document', 'sticker', 'template') then v_kind := 'unsupported'; end if;
  g := internal.hub_social_profile(ch, p ->> 'user', null, null, v_test);
  c := internal.hub_conversation_for(ch, g.id, v_test, null);
  -- S1d: our own send whose echo carries no app id and arrived before its id was recorded — the same text from us in this
  -- conversation within 2 minutes, without a provider id yet, is ours (never a staff reply)
  update public.hub_messages m set provider_message_id = v_pid
   where m.id = (select x.id from public.hub_messages x
                  where x.conversation_id = c.id and x.direction = 'out' and x.author <> 'phone' and x.provider_message_id is null
                    and x.body is not null and x.body = nullif(left(p ->> 'body', 8000), '') and x.created_at > now() - interval '2 minutes'
                  order by x.created_at desc limit 1);
  if found then return jsonb_build_object('stored', false, 'reason', 'ours'); end if;
  begin
    insert into public.hub_messages (conversation_id, channel_id, direction, author, kind, body, payload, provider_message_id, idempotency_key, status, sent_at, is_test)
    values (c.id, ch.id, 'out', 'phone', v_kind, nullif(left(p ->> 'body', 8000), ''), jsonb_build_object('source', 'meta_app'),
            v_pid, 'echo:' || ch.id || ':' || v_pid, 'sent', v_at, v_test)
    returning id into v_mid;
  exception when unique_violation then
    return jsonb_build_object('stored', false, 'reason', 'duplicate');
  end;
  -- 27 Dec 2026: a reply from the phone that reaches us late counts from the time it was sent (staff_active_at too, so the
  -- assistant's return is not put off), and never takes over a conversation that went on after it
  v_late := v_at < now() - make_interval(mins => internal.hub_late_minutes());
  if v_late and internal.hub_went_on(c.id, v_mid, v_at) then
    perform internal.hub_late_echo(c.id, v_at);
    return jsonb_build_object('stored', true, 'late', true, 'conversation_id', c.id, 'message_id', v_mid);
  end if;
  perform set_config('app.hub_staff_at', case when v_late then v_at::text else '' end, true);
  if c.state <> 'human' then
    insert into public.hub_conversation_events (conversation_id, kind, from_value, to_value, reason, is_test)
    values (c.id, 'handoff', c.state, 'human', 'phone_reply', c.is_test);
  end if;
  if c.owner_kind is distinct from 'phone' then
    insert into public.hub_conversation_events (conversation_id, kind, from_value, to_value, reason, is_test)
    values (c.id, 'owner', c.owner_kind, 'phone', 'phone_reply', c.is_test);
  end if;
  update public.hub_conversations
     set state_before_human = case when state <> 'human' and state in ('new', 'inquiry', 'collecting', 'quoted', 'awaiting_confirmation', 'booked') then state else state_before_human end,
         state_changed_at = case when state <> 'human' then now() else state_changed_at end,
         human_reason = case when state <> 'human' then 'phone_reply' else human_reason end,
         state = 'human', owner_kind = 'phone', owner_staff_id = null,
         last_staff_at = greatest(coalesce(last_staff_at, v_at), v_at),
         first_response_at = coalesce(first_response_at, case when waiting_since is not null then v_at end),
         waiting_since = null
   where id = c.id;
  perform set_config('app.hub_staff_at', '', true);
  return jsonb_build_object('stored', true, 'conversation_id', c.id, 'message_id', v_mid);
end;
$$;

create or replace function internal.hub_conv_team_before() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- 30 Nov 2026: a revert of a close batch puts the conversation back as it was — no new hand-off, no staff alert
  if coalesce(current_setting('app.hub_no_handoff', true), '') = '1' then return new; end if;
  if new.owner_kind in ('staff', 'phone') and (old.owner_kind is distinct from new.owner_kind or new.last_staff_at is distinct from old.last_staff_at) then
    -- 27 Dec 2026: a late phone reply counts from when it was sent (app.hub_staff_at, set by the echo's own store)
    new.staff_active_at := greatest(old.staff_active_at, coalesce(nullif(current_setting('app.hub_staff_at', true), '')::timestamptz, now()));
  end if;
  -- a new hand-off: into «مع الفريق», or handed again after the assistant resumed from a staff reply
  if new.state = 'human' and (old.state <> 'human' or (old.owner_kind in ('staff', 'phone') and new.owner_kind is null)) and internal.hub_alertable(new.human_reason) then
    new.handoff_id := gen_random_uuid();
  elsif new.state <> 'human' then
    new.handoff_id := null;
  end if;
  return new;
end;
$$;

-- found again after an unsure try, or a delivery that died before handling it: late once the minutes have passed, while nobody took it
create or replace function public.hub_ingest_found(p_kind text, p_channel text, p_provider_id text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  m public.hub_messages;
  c public.hub_conversations;
  v_unit text;
begin
  select x.* into m from public.hub_channels ch join public.hub_messages x on x.channel_id = ch.id and x.provider_message_id = left(p_provider_id, 200) and x.direction = 'in'
   where ch.kind = p_kind and ch.address = p_channel limit 1;
  if m.id is null then return null; end if;
  select * into c from public.hub_conversations where id = m.conversation_id;
  select u.key into v_unit from public.hub_channels ch join public.hub_units u on u.id = ch.unit_id where ch.id = m.channel_id;
  if not m.is_late and m.sent_at < now() - make_interval(mins => internal.hub_late_minutes()) and m.created_at > now() - interval '12 hours'
     and not exists (select 1 from public.hub_inbound_claims k where k.message_id = m.id)
     and not exists (select 1 from public.hub_turns t where t.conversation_id = m.conversation_id and m.id = any (t.inbound_message_ids)) then
    update public.hub_messages set is_late = true where id = m.id;
    m.is_late := true;
    perform internal.hub_late_refresh(c.id, true);
  end if;
  return jsonb_build_object('stored', true, 'late', m.is_late, 'unsent', m.payload ? 'unsent_at', 'conversation_id', m.conversation_id, 'message_id', m.id, 'unit', v_unit,
           'profile_id', c.guest_profile_id, 'may_reply', internal.hub_social_may_reply(c),
           'media_wanted', not (m.payload ? 'unsent_at') and m.kind in ('image', 'audio', 'video', 'document', 'sticker') and m.media_path is null);
end;
$$;

create or replace function public.hub_social_unsend(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_test boolean := coalesce((p ->> 'is_test')::boolean, false);
  v_pid text := nullif(left(p ->> 'provider_id', 200), '');
  v_at timestamptz := coalesce(nullif(p ->> 'unsent_at', '')::timestamptz, now());
  ch public.hub_channels;
  m public.hub_messages;
  v_turns integer := 0;
  v_skipped integer := 0;
begin
  perform set_config('app.actor', 'meta', true);
  if v_pid is null then return jsonb_build_object('found', false, 'reason', 'no_id'); end if;
  if v_at > now() + interval '5 minutes' then v_at := now(); end if;
  select * into ch from public.hub_channels x where x.provider = 'meta' and x.kind = p ->> 'kind' and x.address = p ->> 'channel';
  if ch.id is null then return jsonb_build_object('found', false, 'reason', 'unknown_channel'); end if;
  -- the guest's own inbound message on this channel, from this user (never one of ours, never another guest's)
  select g.* into m from public.hub_messages g
   where g.channel_id = ch.id and g.provider_message_id = v_pid and g.direction = 'in' and g.author = 'guest' and g.is_test = v_test
     and internal.hub_social_user((select c from public.hub_conversations c where c.id = g.conversation_id)) = p ->> 'user'
   for update;
  -- 27 Dec 2026: Meta delivers a message again when it was not stored, so its unsend can reach us first: remembered (the
  -- channel, the message id and the time only) and applied when the message comes
  if m.id is null then
    insert into public.hub_social_unsent (channel_id, provider_message_id, unsent_at) values (ch.id, v_pid, v_at) on conflict do nothing;
    return jsonb_build_object('found', false, 'reason', 'not_stored');
  end if;
  if m.payload ? 'unsent_at' then return jsonb_build_object('found', true, 'message_id', m.id, 'already', true, 'media_path', m.media_path, 'turns_changed', 0); end if;

  -- the placeholder: every word of it erased; the file marked for deletion (social-inbound deletes it at once)
  update public.hub_messages
     set body = null, translation_ar = null, translation_en = null, transcript = null, transcript_seconds = null, transcript_language = null,
         media_category = null, media_status = null, media_mime = null,
         media_pending_delete = (media_path is not null),
         payload = jsonb_build_object('unsent_at', v_at),
         purged_at = coalesce(purged_at, now())
   where id = m.id;

  -- an assistant turn that has not run yet no longer answers it; a turn left with nothing is skipped
  update public.hub_turns t
     set inbound_message_ids = array_remove(t.inbound_message_ids, m.id),
         first_inbound_id = case when t.first_inbound_id = m.id then coalesce((array_remove(t.inbound_message_ids, m.id))[1], t.first_inbound_id) else t.first_inbound_id end
   where t.conversation_id = m.conversation_id and t.status = 'pending' and m.id = any (t.inbound_message_ids);
  get diagnostics v_turns = row_count;
  update public.hub_turns t
     set status = 'skipped', error = 'guest_unsent', finished_at = now()
   where t.conversation_id = m.conversation_id and t.status = 'pending' and cardinality(t.inbound_message_ids) = 0;
  get diagnostics v_skipped = row_count;
  -- what the assistant understood from it (a turn that read it), and the queue's excerpt of it
  update public.hub_turns t set understanding = null, purged_at = coalesce(t.purged_at, now())
   where t.conversation_id = m.conversation_id and m.id = any (t.inbound_message_ids) and t.understanding is not null;
  update public.hub_unanswered u set question_excerpt = null where u.message_id = m.id and u.question_excerpt is not null;
  -- a conversation that waited only for this message no longer waits for it
  update public.hub_conversations c set waiting_since = null
   where c.id = m.conversation_id and c.waiting_since is not null and internal.hub_open_items(c.id) = 0;

  insert into public.dashboard_signals (kind, branch, unit_id)
  select 'hub_message', null, ch.unit_id where not v_test;

  return jsonb_build_object('found', true, 'message_id', m.id, 'media_path', m.media_path, 'turns_changed', v_turns, 'turns_skipped', v_skipped);
end;
$$;

-- the guest's name on Instagram / Messenger: asked of Meta after the message is stored, written here
create or replace function public.hub_social_name_set(p jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_name text := nullif(left(btrim(regexp_replace(coalesce(p ->> 'name', ''), '[[:cntrl:]]', ' ', 'g')), 120), '');
  v_user text := nullif(left(btrim(coalesce(p ->> 'username', '')), 120), '');
  v_profile uuid;
begin
  perform set_config('app.actor', 'meta', true);
  update public.hub_social_identities i set display_name = coalesce(v_name, i.display_name), username = coalesce(v_user, i.username)
    from public.hub_channels ch
   where ch.id = i.channel_id and ch.provider = 'meta' and ch.kind = p ->> 'kind' and ch.address = p ->> 'channel' and i.user_id = p ->> 'user' and i.is_test = coalesce((p ->> 'is_test')::boolean, false)
  returning i.guest_profile_id into v_profile;
  if v_profile is null then return false; end if;
  update public.guest_profiles g set wa_profile_name = v_name where g.id = v_profile and v_name is not null and g.wa_profile_name is distinct from v_name;
  return true;
end;
$$;
revoke all on function public.hub_social_name_set(jsonb) from public, anon, authenticated;
grant execute on function public.hub_social_name_set(jsonb) to service_role;
-- a stored Instagram / Messenger message of the last 12 hours was handled by the function of before: a delivery repeated
-- across the release never handles it again
insert into public.hub_inbound_claims (message_id)
select m.id from public.hub_messages m where m.direction = 'in' and m.created_at > now() - interval '12 hours'
on conflict do nothing;

-- ───────────── 4. the assistant never takes a late message ─────────────

create or replace function public.hub_turn_queue(p_conversation uuid, p_message uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c public.hub_conversations;
  u public.hub_units;
  g public.guest_profiles;
  st jsonb;
  v_turn uuid;
  v_due timestamptz;
  v_kind text;
  -- at most 3 seconds (Ahmed, 15 Nov 2026 — the wait was the largest part of a reply's time)
  v_burst integer := least(greatest(internal.hub_setting_int('hub_burst_ms', 2000), 0), 3000);
  v_test_mode boolean;
  -- «وضع الاستعداد» (16 Nov 2026)
  v_wait integer;
  v_tap boolean;
  v_until timestamptz;
  v_woke boolean;
begin
  select * into c from public.hub_conversations where id = p_conversation for update;
  if c.id is null or c.state = 'closed' then return jsonb_build_object('queued', false, 'reason', 'closed'); end if;
  if not exists (select 1 from public.hub_messages m where m.id = p_message and m.conversation_id = c.id and m.direction = 'in' and m.author = 'guest') then
    return jsonb_build_object('queued', false, 'reason', 'not_guest');
  end if;
  -- 27 Dec 2026 (Ahmed): a late message never starts a turn and never joins one, whoever asks; nor one the guest
  -- had unsent before it reached us
  if exists (select 1 from public.hub_messages m where m.id = p_message and (m.is_late or m.payload ? 'unsent_at')) then
    return jsonb_build_object('queued', false, 'reason', 'late');
  end if;
  select * into u from public.hub_units where id = c.unit_id;
  select * into g from public.guest_profiles where id = c.guest_profile_id;
  if g.hub_blocked_at is not null then return jsonb_build_object('queued', false, 'reason', 'blocked'); end if;
  -- S10 (Ahmed, 26 Nov 2026): a conversation recorded only while its channel was «حسابات التجربة فقط» returns to the assistant
  -- once the audience lets it reply (the audience «الكل», or the account marked «حساب تجربة»)
  if c.state = 'human' and c.human_reason in ('social_record_only', 'social_not_tester') and c.owner_kind is null and internal.hub_social_may_reply(c) then
    insert into public.hub_conversation_events (conversation_id, kind, from_value, to_value, reason, is_test)
    values (c.id, 'state', 'human', coalesce(c.state_before_human, 'new'), 'social_audience', c.is_test);
    update public.hub_conversations set state = coalesce(state_before_human, 'new'), state_changed_at = now(), human_reason = null
     where id = c.id returning * into c;
  end if;
  -- S10: «حسابات التجربة فقط» — an account not marked «حساب تجربة» is recorded only: with the team (social_record_only), no
  -- hand-off, no alert, no waiting email, no reply and no notice; the social team answers from Meta Business Suite
  if not internal.hub_social_may_reply(c) then
    if c.state = 'human' then
      -- already with the team because the unit is off (or its budget): marked recorded only — nobody waits
      update public.hub_conversations set human_reason = 'social_record_only', waiting_since = null
       where id = c.id and owner_kind is null and coalesce(human_reason, '') in ('assistant_off', 'unit_off', 'budget_cap', 'budget_unset', 'api_credit', 'social_not_tester');
    else
      perform internal.hub_to_team(c, 'social_record_only');
    end if;
    return jsonb_build_object('queued', false, 'reason', 'record_only');
  end if;
  st := internal.hub_assistant_state(u);
  if not (st ->> 'active')::boolean then
    perform internal.hub_to_team(c, case when st ->> 'reason' = 'unit_off' then 'assistant_off' else st ->> 'reason' end);
    return jsonb_build_object('queued', false, 'reason', st ->> 'reason');
  end if;
  v_test_mode := st ->> 'mode' = 'test';
  -- the try while the API credit is exhausted (at most every 30 minutes): reserved here
  if (st ->> 'credit_try')::boolean then
    update public.hub_alerts set payload = payload || jsonb_build_object('last_try_at', now()) where kind = 'api_credit' and acknowledged_at is null and not is_test;
  end if;
  if v_test_mode then
    -- a conversation that existed before «تجربة»: its run starts now
    if c.test_state is null then
      update public.hub_conversations set test_state = 'new' where id = c.id;
      c.test_state := 'new';
    end if;
    -- H6c: «بانتظار موظف» (a hand-off with no staff reply yet) is answered by the assistant in a test run as well
    v_kind := case when c.test_state = 'closed' then 'tag' else 'reply' end;
  else
    -- H6c: «بانتظار موظف» → the assistant keeps answering what it can; «مع موظف» → silent (tagging) until the branch's
    -- «عودة المساعد» minutes of staff silence, then the guest's message resumes it
    -- H10: a tap on the alternatives offer («اعرض البدائل» / «لا، شكرًا») is answered whoever holds the conversation
    v_kind := case when c.state = 'human' and internal.hub_human_phase(c, u) is null
                    and not exists (select 1 from public.hub_messages m where m.id = p_message and coalesce(m.payload ->> 'button_id', '') like 'hubx:%')
                   then 'tag' else 'reply' end;
  end if;
  v_tap := exists (select 1 from public.hub_messages m where m.id = p_message and (m.kind in ('interactive', 'button_reply') or m.payload ? 'button_id'));
  v_woke := v_tap and exists (select 1 from public.hub_turns x where x.conversation_id = c.id and x.status = 'pending' and x.standby_until > now() and x.standby_outcome is null);
  -- a pending turn of this conversation takes the message (the burst; a wait of «وضع الاستعداد» takes every message until it
  -- ends — one reply to all of them); a tap on our own button ends the wait at once
  update public.hub_turns set inbound_message_ids = case when p_message = any (inbound_message_ids) then inbound_message_ids else inbound_message_ids || p_message end,
         due_at = case when v_tap and standby_until > now() and standby_outcome is null then least(due_at, now() + make_interval(secs => v_burst / 1000.0)) else due_at end,
         standby_until = case when v_tap and standby_until > now() and standby_outcome is null then now() else standby_until end
   where conversation_id = c.id and status = 'pending'
  returning id, due_at, standby_until into v_turn, v_due, v_until;
  if v_turn is not null then
    return jsonb_build_object('queued', true, 'joined', true, 'turn_id', v_turn, 'due_at', v_due, 'standby_until', case when v_until > now() then v_until end, 'woke', v_woke);
  end if;
  -- «وضع الاستعداد»: the minutes to wait for a staff reply first (NULL = none — today's burst)
  v_wait := internal.hub_standby_minutes(c.id, p_message, v_kind);
  insert into public.hub_turns (conversation_id, unit_id, inbound_message_ids, first_inbound_id, kind, due_at, is_test, standby_until, standby_reason)
  values (c.id, c.unit_id, array[p_message], p_message, v_kind,
          case when v_wait is not null then now() + make_interval(mins => v_wait) else now() + make_interval(secs => v_burst / 1000.0) end, c.is_test,
          case when v_wait is not null then now() + make_interval(mins => v_wait) end,
          -- H9 fix 3: why it waited or not (shown in «المحادثات» and «المحاكي»)
          internal.hub_standby_reason(c.id, p_message, v_kind))
  on conflict do nothing
  returning id, due_at into v_turn, v_due;
  if v_turn is null then
    select t.id, t.due_at into v_turn, v_due from public.hub_turns t where t.first_inbound_id = p_message;
    return jsonb_build_object('queued', false, 'reason', 'duplicate', 'turn_id', v_turn);
  end if;
  return jsonb_build_object('queued', true, 'turn_id', v_turn, 'due_at', v_due, 'kind', v_kind, 'standby_until', case when v_wait is not null then v_due end);
end;
$$;

create or replace function public.hub_turn_claim(p_turn uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  t public.hub_turns;
  c public.hub_conversations;
  u public.hub_units;
  ch public.hub_channels;
  g public.guest_profiles;
  st jsonb;
  v_mode text;
  v_state text;
  v_draft jsonb;
  v_first boolean;
  v_rate jsonb;
  v_text text;
  v_phase text;
begin
  select * into t from public.hub_turns where id = p_turn for update skip locked;
  if t.id is null then return jsonb_build_object('claimed', false, 'reason', 'taken'); end if;
  if t.status <> 'pending' then return jsonb_build_object('claimed', false, 'reason', t.status); end if;
  if t.due_at > now() then return jsonb_build_object('claimed', false, 'reason', 'not_due', 'due_at', t.due_at); end if;
  -- H11 (Ahmed, 24 Nov 2026 — «تم، أضفنا ذلك إلى طلبك.» twice in 5 seconds): the turns of one conversation one at a time —
  -- the conversation is locked BEFORE looking for a running turn, so a second claim waits for the first to commit and sees it
  perform 1 from public.hub_conversations where id = t.conversation_id for update;
  if exists (select 1 from public.hub_turns x where x.conversation_id = t.conversation_id and x.status = 'running') then
    return jsonb_build_object('claimed', false, 'reason', 'busy');
  end if;
  select * into c from public.hub_conversations where id = t.conversation_id for update;
  select * into u from public.hub_units where id = c.unit_id;
  select * into ch from public.hub_channels where id = c.channel_id;
  select * into g from public.guest_profiles where id = c.guest_profile_id;
  -- S1: a brand unit («السوشيال») answers for the conversation's branch once the guest named it (NULL until then)
  if u.kind = 'brand' then u.branch_slug := c.branch_slug; end if;
  -- 27 Dec 2026: a turn that waited out a stall (the guest's last message, or the end of its own standby wait, more than
  -- hub_late_minutes ago) is not answered: its messages are late ones, for the team
  if t.kind = 'reply' and c.state <> 'closed' and now() - make_interval(mins => internal.hub_late_minutes())
       > (select greatest(max(m.sent_at), max(m.created_at), max(t.standby_until)) from public.hub_messages m where m.id = any (t.inbound_message_ids)) then
    update public.hub_turns set status = 'skipped', finished_at = now(), error = 'late' where id = t.id;
    update public.hub_messages set is_late = true where id = any (t.inbound_message_ids);
    perform internal.hub_late_refresh(c.id, true);
    return jsonb_build_object('claimed', false, 'reason', 'late');
  end if;
  st := internal.hub_assistant_state(u);
  if c.state = 'closed' or not (st ->> 'active')::boolean or g.hub_blocked_at is not null then
    update public.hub_turns set status = 'skipped', finished_at = now(), error = coalesce(case when c.state = 'closed' then 'closed' when g.hub_blocked_at is not null then 'blocked' end, st ->> 'reason') where id = t.id;
    perform internal.hub_to_team(c, coalesce(st ->> 'reason', 'assistant_off'));
    return jsonb_build_object('claimed', false, 'reason', coalesce(st ->> 'reason', 'closed'));
  end if;
  v_mode := case st ->> 'mode' when 'test' then 'test' when 'shadow' then 'shadow' else 'live' end;
  v_state := case when v_mode = 'test' then coalesce(c.test_state, 'new') else c.state end;
  -- H6c: waiting (handed, no staff reply) / resume (staff silent for the branch's minutes) / null (silent)
  v_phase := case when v_mode = 'test' then case when v_state = 'human' then 'waiting' end when c.state = 'human' then internal.hub_human_phase(c, u) end;
  update public.hub_turns set status = 'running', claimed_at = now(), started_at = coalesce(started_at, now()), attempts = attempts + 1, mode = v_mode,
                              kind = case when v_state = 'closed' or (v_state = 'human' and v_phase is null) then 'tag' else kind end,
                              -- «وضع الاستعداد»: no staff reply in the wait — the assistant answers after it
                              standby_outcome = case when standby_until is not null and standby_outcome is null and kind = 'reply'
                                                       and not (v_state = 'closed' or (v_state = 'human' and v_phase is null)) then 'assistant' else standby_outcome end
   where id = t.id returning * into t;
  select to_jsonb(d) - 'is_test' into v_draft from public.hub_drafts d where d.conversation_id = c.id and d.status = 'open' and d.sim = (v_mode = 'test');
  v_first := not exists (select 1 from public.hub_messages m where m.conversation_id = c.id and m.direction = 'out' and m.kind <> 'note'
                          and m.status not in ('rejected', 'superseded', 'failed') and (v_mode = 'test' or m.status <> 'test'));
  select string_agg(m.body, ' ' order by m.sent_at) into v_text from public.hub_messages m where m.id = any (t.inbound_message_ids);
  -- the rate limits of spec §7.4: guest messages processed per phone per hour, assistant replies per conversation per
  -- hour, the same text three times in ten minutes
  v_rate := jsonb_build_object(
    'phone_hour', (select coalesce(sum(cardinality(x.inbound_message_ids)), 0) from public.hub_turns x join public.hub_conversations y on y.id = x.conversation_id
                    where y.guest_profile_id = g.id and x.id <> t.id and x.status in ('done', 'running') and x.kind = 'reply' and x.created_at > now() - interval '1 hour'),
    -- H10 (bd27baf4 — three cards counted as three replies): the assistant's replies by TURN
    'replies_hour', (select count(distinct m.turn_id) from public.hub_messages m where m.conversation_id = c.id and m.author = 'assistant' and m.direction = 'out'
                      and m.created_at > now() - interval '1 hour' and not coalesce((m.payload ->> 'notice')::boolean, false)),
    'repeated', (select count(*) >= 2 from public.hub_messages m where m.conversation_id = c.id and m.direction = 'in' and m.author = 'guest'
                  and not (m.id = any (t.inbound_message_ids)) and m.created_at > now() - interval '10 minutes'
                  and btrim(lower(coalesce(m.body, ''))) = btrim(lower(coalesce(v_text, ''))) and coalesce(v_text, '') <> '')
                  -- Ahmed, 14 Nov 2026 (H6 pass 4): a repeat is suppressed ONLY when the assistant already answered that same text in
                  -- this episode, and answered its LATEST earlier copy (that copy's reply turn sent the guest a message) — so a copy
                  -- whose earlier copies got no reply from the assistant (the team owned the conversation, the model failed …) is
                  -- answered; 21:51 of 14 Nov: the 21:48 copies came while the phone owned it, so the third is answered
                  and coalesce((select exists (select 1 from public.hub_turns z join public.hub_messages o on o.turn_id = z.id
                                                where z.conversation_id = c.id and m2.id = any (z.inbound_message_ids) and z.kind = 'reply' and z.status = 'done'
                                                  and o.direction = 'out' and o.author = 'assistant' and o.status not in ('test', 'rejected', 'superseded', 'failed'))
                                  from public.hub_messages m2
                                 where m2.conversation_id = c.id and m2.direction = 'in' and m2.author = 'guest' and not (m2.id = any (t.inbound_message_ids))
                                   and btrim(lower(coalesce(m2.body, ''))) = btrim(lower(coalesce(v_text, '')))
                                 order by m2.created_at desc, m2.sent_at desc, m2.id desc limit 1), false),
    'phone_max', internal.hub_setting_int('hub_rate_phone_hour', 30), 'replies_max', internal.hub_setting_int('hub_rate_replies_hour', 20));
  return jsonb_build_object(
    'claimed', true,
    'turn', jsonb_build_object('id', t.id, 'kind', t.kind, 'mode', v_mode, 'attempts', t.attempts, 'is_test', t.is_test),
    'conversation', jsonb_build_object('id', c.id, 'state', v_state, 'real_state', c.state, 'state_before_human', c.state_before_human, 'human_phase', v_phase, 'human_reason', c.human_reason,
      'language', coalesce(c.language, g.language), 'guest_language', case when internal.hub_setting_bool('hub_extra_languages') then c.guest_language end, 'window_expires_at', c.window_expires_at, 'failed_understandings', c.failed_understandings,
      'priority', c.priority, 'topics', to_jsonb(c.topics), 'tags', to_jsonb(c.tags), 'out_of_scope', c.out_of_scope, 'first_reply', v_first,
      'created_at', c.created_at, 'is_test', c.is_test, 'branch', c.branch_slug, 'branch_pending', c.branch_pending,
      -- 16 Dec 2026: the conversation started from an ad (machine.ts adDatesFirst)
      'ad', coalesce(c.referral ->> 'source_type', '') = 'ad'),
    'unit', jsonb_build_object('id', u.id, 'key', u.key, 'kind', u.kind, 'branch', u.branch_slug, 'name_ar', u.name_ar, 'name_en', u.name_en,
      'mode', u.assistant_mode, 'skills', to_jsonb(u.skills), 'persona', u.persona_live,
      -- H7: «الفويس» and «الصور»
      'media', jsonb_build_object('voice', u.voice_on, 'images', u.images_on),
      'venue', (select jsonb_build_object('name_ar', v.name_ar, 'name_en', v.name_en, 'menu', v.menu) from public.dining_venues v where v.id = u.dining_venue_id)),
    'channel', jsonb_build_object('address', ch.address, 'sending_enabled', ch.sending_enabled, 'kind', ch.kind, 'provider', ch.provider),
    'guest', jsonb_build_object(
      -- a name from a past booking only (spec §2.9) — never the WhatsApp profile name
      'first_name', case when exists (select 1 from public.reservations r where r.profile_id = g.id and r.status = 'confirmed' and not r.is_test)
                         then nullif(split_part(btrim(coalesce(g.name, '')), ' ', 1), '') end,
      'returning', exists (select 1 from public.reservations r where r.profile_id = g.id and r.status = 'confirmed' and r.check_out <= internal.riyadh_today() and not r.is_test),
      'language', g.language,
      -- H8: a returning guest's previous room (a confirmed past stay on the same phone) — its card comes first
      'last_room', (select jsonb_build_object('branch', r.branch, 'room', rt.slug) from public.reservations r join public.room_types rt on rt.id = r.room_type_id
                     where r.phone = g.phone and r.status = 'confirmed' and not r.is_test and r.check_out <= internal.riyadh_today() order by r.check_out desc limit 1),
      -- H8: the «إياب» members' prices only for a member with recorded consent (applied by code, never inferred)
      'member', g.club_joined_at is not null and g.consent = 'granted',
      -- H8: «يُعامَل كضيف للتجربة» — a test reservation that never takes a room
      'test_guest', internal.hub_test_guest(g.phone)),
    -- H8: the live «إياب» members' codes of this branch, for a member only
    'member_codes', case when g.club_joined_at is not null and g.consent = 'granted' then
      (select coalesce(jsonb_agg(distinct o.promo_code), '[]'::jsonb) from public.offers o
        where o.audience = 'members' and o.category = 'individuals' and o.live is not null and o.archived_at is null and not o.is_test and o.promo_code is not null
          and (o.valid_to is null or o.valid_to >= internal.riyadh_today()) and (o.branches is null or cardinality(o.branches) = 0 or u.branch_slug is null or u.branch_slug = any (o.branches)))
      else '[]'::jsonb end,
    'messages', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'kind', m.kind, 'body', m.body, 'payload', m.payload, 'sent_at', m.sent_at,
                                                              'provider_message_id', m.provider_message_id,
                                                              -- H7: the stored file and a transcript already made (a retried turn)
                                                              'media_path', m.media_path, 'media_mime', m.media_mime, 'transcript', m.transcript) order by m.sent_at, m.created_at), '[]')
                   from public.hub_messages m where m.id = any (t.inbound_message_ids)),
    'history', (select coalesce(jsonb_agg(jsonb_build_object('author', case when h.direction = 'in' then 'guest' when h.author in ('staff', 'phone') then 'staff' else 'us' end, 'body', coalesce(h.body, h.transcript), 'kind', h.kind, 'at', h.sent_at) order by h.sent_at), '[]')
                  from (select m.* from public.hub_messages m
                         where m.conversation_id = c.id and not (m.id = any (t.inbound_message_ids)) and m.kind <> 'note' and coalesce(m.body, m.transcript) is not null
                           and m.status not in ('rejected', 'superseded', 'failed', 'pending_approval') and (v_mode = 'test' or m.status <> 'test')
                         order by m.sent_at desc limit 12) h),
    'draft', v_draft,
    -- 30 Nov 2026: the team's texts of this conversation (their prices: never contradicted — booking.ts teamPrices)
    'team_texts', (select coalesce(jsonb_agg(left(m.body, 1500) order by m.sent_at), '[]') from public.hub_messages m
                    where m.conversation_id = c.id and m.direction = 'out' and m.author in ('staff', 'phone') and m.kind = 'text' and m.body is not null
                      and m.status in ('accepted', 'sent', 'delivered', 'read')),
    -- H9: a departure check sent today and not answered yet — a typed answer («بمدد يومين», «طالع الساعة 11») is understood
    -- as «سأغادر في موعدي» / «أرغب في التمديد»; a late check-out question stays an ordinary question
    'departure', (select jsonb_build_object('id', d.id, 'ref', d.nazeel_ref) from public.hub_departures d
                   where d.phone = g.phone and d.branch_slug = u.branch_slug and d.answer is null and d.is_test = c.is_test
                     and d.check_state in ('accepted', 'sent', 'delivered', 'read', 'test') and d.departure_date = internal.riyadh_today()
                   order by d.check_at desc limit 1),
    -- H7: the unit's transcribed seconds today and the cap
    'voice', internal.hub_voice_state(u.id),
    -- the guest's own bookings (same phone) for a booking-status answer: ref, status, branch, dates only
    -- H10: with the room, the party, breakfast and the recorded cancellation (a reply never contradicts it; the alternatives
    -- of a cancelled stay)
    'bookings', (select coalesce(jsonb_agg(jsonb_build_object('ref', r.ref, 'status', r.status, 'branch', r.branch, 'check_in', r.check_in, 'check_out', r.check_out,
                                           'room', (select rt.slug from public.room_types rt where rt.id = r.room_type_id), 'adults', r.adults, 'children', r.children,
                                           'breakfast', r.breakfast, 'cancel_reason_code', r.cancel_reason_code, 'cancelled_at', r.cancelled_at, 'source', r.booking_source,
                                           -- 16 Dec 2026: a multi-room booking once, with its room count (its number is room 1's)
                                           'rooms', coalesce(r.group_size, 1))
                                           order by r.check_in desc), '[]')
                   from (select * from public.reservations r where r.phone = g.phone and (r.is_test = c.is_test or (r.is_test and internal.hub_test_guest(g.phone)))
                            and coalesce(r.group_no, 1) = 1
                          order by r.created_at desc limit 5) r),
    -- H10: every message we sent this guest outside the chat's text in the last 7 days — the booking templates (rendered by
    -- the engine with the variables they carried), the departure check, the review request, the arrival reminder; no phone
    'sent', (select coalesce(jsonb_agg(s.j order by s.at), '[]') from (
               select w.created_at as at, jsonb_build_object('at', w.created_at, 'template', w.template, 'meta_template', w.meta_template, 'language', w.language,
                        'status', w.status, 'ref', r.ref, 'branch', r.branch, 'check_in', r.check_in, 'check_out', r.check_out, 'total', r.total,
                        'room', (select rt.slug from public.room_types rt where rt.id = r.room_type_id), 'room_name_ar', r.room_name_ar, 'room_name_en', r.room_name_en,
                        'first_name', split_part(btrim(coalesce(r.guest_name, '')), ' ', 1), 'reason_code', coalesce(w.reason_code, r.cancel_reason_code)) as j
                 from public.whatsapp_messages w join public.reservations r on r.id = w.reservation_id
                where r.phone = g.phone and w.is_test = c.is_test and w.status not in ('failed', 'queued') and w.created_at > now() - interval '7 days'
               union all
               select e.created_at, jsonb_build_object('at', e.created_at, 'template', e.template, 'language', e.language, 'status', e.status)
                 from public.eyab_messages e
                where e.profile_id = g.id and e.is_test = c.is_test and e.status not in ('failed', 'queued') and e.created_at > now() - interval '3 days'
                  and e.template in ('stay_review', 'arrival_reminder', 'eyab_welcome', 'eyab_offer')
               union all
               select d.check_at, jsonb_build_object('at', d.check_at, 'template', 'stay_checkout_check', 'status', d.check_state)
                 from public.hub_departures d
                where d.phone = g.phone and d.is_test = c.is_test and d.check_at is not null and d.check_at > now() - interval '3 days'
                  and d.check_state in ('accepted', 'sent', 'delivered', 'read', 'test')
               order by 1 desc limit 8) s),
    -- H10: the hand-off notice ONCE per hand-off episode — whether it already went since the hand-off (no staff reply since),
    -- and whether «ما زال طلبك…» is due (30 minutes since our last message)
    -- Ahmed, 26 Dec 2026: every state with the team — 'ack_due' = no «ما زال طلبك…» / «أضفنا ذلك…» in the last hour
    'handoff', case when c.state = 'human' then jsonb_build_object(
                 'ack_due', not exists (select 1 from public.hub_messages m where m.conversation_id = c.id and m.author = 'assistant' and m.direction = 'out'
                                          and m.created_at > now() - interval '1 hour' and m.status not in ('failed', 'rejected', 'superseded')
                                          and coalesce((m.payload ->> 'waiting_ack')::boolean, false)),
                 'notice_open', c.owner_kind is null and exists (select 1 from public.hub_messages m where m.conversation_id = c.id and m.author = 'assistant' and m.direction = 'out'
                                          and m.created_at >= c.state_changed_at and m.status not in ('failed', 'rejected', 'superseded')
                                          and (coalesce((m.payload ->> 'notice')::boolean, false) or coalesce((m.payload ->> 'handoff')::boolean, false))),
                 'waiting_line_due', c.owner_kind is null and coalesce((select max(m.created_at) from public.hub_messages m where m.conversation_id = c.id and m.author = 'assistant' and m.direction = 'out'
                                                and m.status not in ('failed', 'rejected', 'superseded')), c.state_changed_at) <= now() - interval '30 minutes')
               end,
    -- Ahmed, 26 Dec 2026: the first names of the branch's team, the daily report's recipients and the staff member who holds the
    -- conversation — a guest who writes to one of them by name is the team's (read by code only, never handed to a model)
    'staff_names', (select coalesce(jsonb_agg(distinct n.x), '[]') from (
                      select split_part(btrim(s.name), ' ', 1) as x from public.hub_staff_slots s where s.active and (u.branch_slug is null or s.branch_slug = u.branch_slug)
                      union all select split_part(btrim(r.name), ' ', 1) from public.hub_report_recipients r where r.active
                      union all select split_part(btrim(coalesce(o.full_name, '')), ' ', 1) from public.staff o where o.user_id = c.owner_staff_id) n where n.x <> ''),
    -- H10 (5fb7aac4): a staff or phone message of the last 3 hours asked about leaving or extending («خروج ولا تمديد؟»)
    'staff_departure_q', exists (select 1 from public.hub_messages m where m.conversation_id = c.id and m.direction = 'out' and m.author in ('staff', 'phone')
                                   and m.sent_at > now() - interval '3 hours' and coalesce(m.body, '') ~* '(خروج|تمديد|مغادر|تطلع|تغادر|تمدد|check ?out|extend|leaving)'),
    -- S1b: every unit by its OWN licences («التراخيص»; «السوشيال» starts «بموافقة الفريق» — the system admin sets them)
    'licences', (select coalesce(jsonb_object_agg(l.topic_key, l.mode), '{}') from public.hub_licences l where l.unit_id = u.id),
    'topics', (select coalesce(jsonb_agg(jsonb_build_object('key', x.key, 'label_en', x.label_en, 'label_ar', x.label_ar, 'parent_key', x.parent_key, 'always_handoff', x.always_handoff) order by x.sort, x.key), '[]')
                 from public.hub_topics x where x.status = 'active' and not x.is_test),
    'settings', jsonb_build_object(
      'confidence_floor', coalesce((select (s.value #>> '{}')::numeric from public.settings s where s.key = 'hub_confidence_floor'), 0.7),
      'cards_per_turn', internal.hub_setting_int('hub_cards_per_turn', 5), 'reply_max_chars', internal.hub_setting_int('hub_reply_max_chars', 600),
      'failed_max', internal.hub_setting_int('hub_failed_understanding_max', 2), 'resume_minutes', internal.hub_resume_minutes(u.branch_slug), 'group_min_rooms', internal.hub_setting_int('hub_group_min_rooms', 5),
      'models', (select s.value from public.settings s where s.key = 'hub_models'), 'prices', (select s.value from public.settings s where s.key = 'hub_model_prices'),
      -- the site's own switch: prices only while the branch shows them (spec §2.5 rule 11)
      -- 3 Dec 2026: «إظهار الأسعار» per branch (machine.ts pricesShown — «السوشيال»)
      'show_prices_by_branch', (select s.value from public.settings s where s.key = 'show_prices'),
      'show_prices', coalesce((select case when u.branch_slug is null then (s.value ->> 'airport-road')::boolean and (s.value ->> 'shafa-road')::boolean
                                           else (s.value ->> u.branch_slug)::boolean end from public.settings s where s.key = 'show_prices'), false),
      -- H8: the branch's «الحجز الفوري» (off keeps the booking link as the fallback) and the instant limits (the reason texts)
      'instant_booking', coalesce((select case when u.branch_slug is null then (s.value ->> 'airport-road')::boolean and (s.value ->> 'shafa-road')::boolean
                                               else (s.value ->> u.branch_slug)::boolean end from public.settings s where s.key = 'instant_booking'), false),
      'limits', coalesce(internal.setting('instant_limits'), '{"same_day_cutoff": "20:00", "max_nights": 30}'::jsonb),
      -- Ahmed, 27 Nov 2026: «السعر أولًا» and the package question (the switches of «المفاتيح العامة»)
      'price_first', coalesce((select (s.value #>> '{}')::boolean from public.settings s where s.key = 'hub_price_first'), false),
      'package_followup', coalesce((select (s.value #>> '{}')::boolean from public.settings s where s.key = 'hub_package_followup'), false),
      -- 13 Dec 2026 (session 2): the event meal offered after the meal plans (Ahmed's switch, OFF until he approves the lines)
      'meal_events_offer', coalesce((select (s.value #>> '{}')::boolean from public.settings s where s.key = 'hub_meal_events_offer'), false),
      -- 16 Dec 2026: multi-room booking in the chat, same room type (Ahmed's switch, OFF until he approves the texts)
      'multi_room', coalesce((select (s.value #>> '{}')::boolean from public.settings s where s.key = 'hub_multi_room'), false),
      -- 24 Dec 2026: Malay and Indonesian guests (Ahmed's switch, OFF until the translations are approved and the lab passes)
      'extra_languages', internal.hub_setting_bool('hub_extra_languages')),
    -- the shared forbidden list the guard reads (internal.hub_forbidden_terms — never copied)
    'forbidden', to_jsonb(internal.hub_forbidden_terms()),
    'rate', v_rate,
    'budget', internal.hub_budget_state(),
    'today', internal.riyadh_today());
end;
$$;

create or replace function internal.hub_supersede_drafts() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.direction = 'in' and new.author = 'guest' and not new.is_late then
    update public.hub_messages set status = 'superseded' where conversation_id = new.conversation_id and status = 'pending_approval' and id <> new.id;
  end if;
  return null;
end;
$$;

create or replace function internal.hub_standby_staff() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.hub_turns set standby_outcome = 'staff', kind = 'tag', due_at = now()
   where conversation_id = new.conversation_id and status = 'pending' and standby_until is not null and standby_outcome is null
     -- 27 Dec 2026: a reply from before the guest's message (it reached us late) does not answer it
     and coalesce(new.sent_at, now()) >= (select date_trunc('second', min(m.sent_at)) from public.hub_messages m where m.id = any (hub_turns.inbound_message_ids));
  return null;
end;
$$;

create or replace function internal.hub_last_staff_at(p_conversation uuid) returns timestamptz
language sql stable security definer set search_path = '' as $$
  -- 27 Dec 2026: a reply that reached us late counts from when it was sent
  select max(least(m.created_at, coalesce(m.sent_at, m.created_at))) from public.hub_messages m
   where m.conversation_id = p_conversation and m.direction = 'out' and m.author in ('staff', 'phone') and m.kind <> 'note'
$$;

-- ───────────── 5. what waits, what closes ─────────────

create or replace function internal.hub_is_waiting(c public.hub_conversations) returns boolean
language sql stable set search_path = '' as $$
  select (c.state = 'human' and c.waiting_since is not null) or (c.state <> 'closed' and (c.send_failed_at is not null or c.late_since is not null))
$$;

create or replace function internal.hub_open_items(p_conv uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::integer
    from public.hub_conversations c
    join public.hub_messages g on g.conversation_id = c.id
   where c.id = p_conv and g.direction = 'in' and g.author = 'guest' and g.kind <> 'reaction'
     and not (g.payload ? 'unsent_at')
     -- 27 Dec 2026: a late one is open until a colleague's reply sent after it, whatever the order they reached us in
     and case when g.is_late then internal.hub_late_ask(g) and not internal.hub_late_answered(c.channel_id, c.guest_profile_id, g.sent_at) else
     g.created_at > coalesce((select max(least(m.created_at, coalesce(m.sent_at, m.created_at))) from public.hub_messages m
                                   where m.conversation_id = c.id and m.direction = 'out' and m.kind <> 'note' and m.status in ('accepted', 'sent', 'delivered', 'read')
                                     and m.author in (select unnest(case when c.state = 'human' then array['staff', 'phone'] else array['staff', 'phone', 'assistant', 'system'] end))),
                                 '-infinity'::timestamptz) end
     and coalesce(g.payload ->> 'button_id', '') not like 'hubo:leave:%'
     -- a typed leave answer: the very next message after it (either way) is the assistant's leave thanks
     and not coalesce((select n.direction = 'out' and n.author = 'assistant' and n.payload ->> 'departure' = 'leave' from public.hub_messages n
                        where n.conversation_id = c.id and n.kind <> 'note' and n.status <> 'internal' and n.created_at > g.created_at
                        order by n.created_at limit 1), false)
$$;

create or replace function internal.hub_conversation_before() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.waiting_since is not null and (tg_op = 'INSERT' or old.waiting_since is null)
     and exists (select 1 from public.guest_profiles g where g.id = new.guest_profile_id and g.hub_blocked_at is not null) then
    new.waiting_since := null;
  end if;
  -- S10 (Ahmed, 26 Nov 2026): a real account on a channel in «حسابات التجربة فقط» never waits (no waiting email, no badge)
  if new.waiting_since is not null and not internal.hub_social_may_reply(new) then
    new.waiting_since := null;
  end if;
  if tg_op = 'UPDATE' and new.waiting_since is distinct from old.waiting_since then new.escalated_at := null; end if;
  -- 27 Dec 2026: a closed conversation keeps no late wait
  if new.state = 'closed' and new.late_since is not null then
    new.late_since := null;
    new.late_at := null;
    new.late_handoff_id := null;
  end if;
  return new;
end;
$$;

create or replace function public.hub_release(p_conversation uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c public.hub_conversations;
  u public.hub_units;
  st jsonb;
  v_to text;
begin
  c := internal.hub_conv_edit(p_conversation);
  select * into u from public.hub_units where id = c.unit_id;
  st := internal.hub_assistant_state(u);
  if not (st ->> 'active')::boolean then
    raise exception '%', case when st ->> 'reason' = 'unit_off' then 'hub_unit_off' else 'hub_no_assistant' end using errcode = 'P0001';
  end if;
  if st ->> 'mode' = 'test' then raise exception 'hub_unit_test' using errcode = 'P0001'; end if;
  if c.state <> 'human' then raise exception 'nothing to change' using errcode = '22023'; end if;
  v_to := case when c.state_before_human is not null and c.state_before_human <> 'new' and c.window_expires_at > now()
                    and (c.state_before_human in ('new', 'inquiry', 'booked') or exists (select 1 from public.hub_drafts d where d.conversation_id = c.id and d.status = 'open' and not d.sim))
               then c.state_before_human else 'inquiry' end;
  insert into public.hub_conversation_events (conversation_id, kind, from_value, to_value, actor_staff_id, reason, is_test)
  values (c.id, 'resume', 'human', v_to, auth.uid(), 'release', c.is_test);
  update public.hub_conversations set state = v_to, state_changed_at = now(), owner_kind = 'assistant', owner_staff_id = null, human_reason = null, waiting_since = null where id = c.id;
  -- 27 Dec 2026: handed back by a colleague — the late messages it held are seen
  perform internal.hub_late_refresh(c.id);
  return jsonb_build_object('ok', true, 'state', v_to);
end;
$$;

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
  v_late integer := 0;
begin
  perform set_config('app.actor', 'hub', true);
  -- T25: with staff, the last staff message hub_human_close_hours ago, no guest message waiting
  with s as (select c.id, c.is_test from public.hub_conversations c
              where c.state = 'human' and c.waiting_since is null and c.last_staff_at is not null and c.last_staff_at <= p_now - make_interval(hours => v_human)
                and c.send_failed_at is null and c.late_since is null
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
              where c.state not in ('human', 'closed') and c.send_failed_at is null and c.late_since is null
                and greatest(coalesce(c.last_guest_at, c.created_at), coalesce(c.last_staff_at, c.created_at), coalesce(c.last_assistant_at, c.created_at), c.created_at)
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
  return jsonb_build_object('ok', true, 'closed_human', v_t25, 'closed_idle', v_t26, 'typed_handoffs', v_typed, 'escalations_due', v_due, 'late_alerts', v_late, 'request', v_req);
end;
$$;

-- ───────────── 6. the dashboard reads ─────────────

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
           'waiting_since', x.waiting_since, 'late_since', x.late_since, 'window_expires_at', x.window_expires_at, 'standby_until', internal.hub_standby_until(x.id), 'is_test', x.is_test, 'blocked', (x.gp).hub_blocked_at is not null,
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

create or replace function public.hub_thread(p_conversation uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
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
      'member', g.club_joined_at is not null, 'consent', g.consent, 'opted_out', g.wa_opt_out_at is not null, 'blocked', g.hub_blocked_at is not null,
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
$$;

create or replace function public.hub_now(p_branch text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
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
    select c.unit_id, c.state, c.waiting_since, c.tags, c.send_failed_at, c.late_since from public.hub_conversations c
     where not c.is_test and c.state <> 'closed' and c.unit_id in (select id from units))
  select jsonb_build_object(
    'at', now(), 'today', v_today,
    'units', (select coalesce(jsonb_agg(jsonb_build_object(
        'key', un.key, 'name_ar', un.name_ar, 'branch', un.branch_slug,
        'assistant', (select count(*) from conv x where x.unit_id = un.id and x.state <> 'human'),
        'collecting', (select count(*) from conv x where x.unit_id = un.id and x.state in ('collecting', 'quoted', 'awaiting_confirmation')),
        -- 30 Nov 2026: «بانتظار موظف» as the inbox counts it (internal.hub_is_waiting: a failed send of ours too)
        'waiting', (select count(*) from conv x where x.unit_id = un.id and ((x.state = 'human' and x.waiting_since is not null) or x.send_failed_at is not null or x.late_since is not null)),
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
$$;

-- ───────────── 7. the setting ─────────────

create or replace function internal.hub_setting_keys() returns text[]
language sql immutable set search_path = '' as $$
  select array['hub_assistant_on', 'hub_inbox_on', 'hub_models', 'hub_model_prices', 'hub_budget_daily_usd', 'hub_budget_monthly_usd',
               'hub_budget_alert_pct', 'hub_confidence_floor', 'hub_burst_ms', 'hub_quote_ttl_min', 'hub_confirm_ttl_min', 'hub_idle_close_hours',
               'hub_human_close_hours', 'hub_cancel_word_wait_hours', 'hub_reply_amber_min', 'hub_reply_red_min', 'hub_escalate_min',
               'hub_failed_understanding_max', 'hub_cards_per_turn', 'hub_reply_max_chars', 'hub_group_min_rooms', 'hub_rate_phone_hour',
               'hub_rate_replies_hour', 'hub_portfolio_limit', 'hub_portfolio_reserve', 'hub_wave_size', 'hub_wave_pause_min',
               'hub_offer_expiry_alert_days', 'hub_card_expiry_alert_days', 'hub_retention_months', 'hub_media_retention_days',
               'hub_spike_factor', 'hub_spike_min', 'hub_summary_time', 'hub_summary_money', 'hub_voice_daily_minutes',
               'hub_price_first', 'hub_package_followup', 'hub_handoff_email', 'hub_handoff_email_min', 'hub_meal_events_offer', 'hub_cards_followup', 'hub_ad_attribution', 'hub_multi_room', 'hub_extra_languages', 'hub_late_minutes']
$$;

create or replace function internal.hub_setting_int_range(p_key text) returns integer[]
language sql immutable set search_path = '' as $$
  select case p_key
    when 'hub_budget_alert_pct' then array[1, 100]
    when 'hub_burst_ms' then array[0, 3000]
    when 'hub_quote_ttl_min' then array[1, 1440]
    when 'hub_confirm_ttl_min' then array[1, 1440]
    when 'hub_idle_close_hours' then array[1, 720]
    when 'hub_human_close_hours' then array[1, 720]
    -- inside the 24-hour window, so the opt-out reply can still be sent (spec §2.3.4)
    when 'hub_cancel_word_wait_hours' then array[1, 23]
    when 'hub_reply_amber_min' then array[1, 1440]
    when 'hub_reply_red_min' then array[1, 1440]
    when 'hub_escalate_min' then array[1, 1440]
    when 'hub_failed_understanding_max' then array[1, 10]
    when 'hub_cards_per_turn' then array[1, 20]
    when 'hub_reply_max_chars' then array[100, 4096]
    when 'hub_group_min_rooms' then array[2, 50]
    when 'hub_rate_phone_hour' then array[1, 1000]
    when 'hub_rate_replies_hour' then array[1, 1000]
    when 'hub_portfolio_limit' then array[1, 1000000]
    when 'hub_portfolio_reserve' then array[0, 1000000]
    when 'hub_wave_size' then array[1, 100000]
    when 'hub_wave_pause_min' then array[0, 1440]
    when 'hub_offer_expiry_alert_days' then array[0, 90]
    when 'hub_card_expiry_alert_days' then array[0, 90]
    when 'hub_retention_months' then array[1, 60]
    when 'hub_media_retention_days' then array[1, 3650]
    when 'hub_spike_min' then array[1, 1000]
    -- H7: transcribed minutes per unit per Riyadh day (60 — «الميزانية», the system admin's)
    when 'hub_voice_daily_minutes' then array[1, 1440]
    -- 27 Dec 2026: from how many minutes a guest message is «late» (15)
    when 'hub_late_minutes' then array[5, 1440]
  end
$$;

insert into public.settings (key, value) values ('hub_late_minutes', '15'::jsonb) on conflict (key) do nothing;

-- ───────────── 8. an opt-out word is honoured, however late ─────────────
-- offers stop from now on; not when the guest asked for them again after writing it. A typed «إلغاء» is an opt-out only for a
-- guest who had no booking then and has none now — otherwise it is a question for the team and changes nothing
create or replace function public.hub_late_optout(p_phone text, p_at timestamptz, p_cancel_word boolean default false, p_test boolean default false, p_message uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r jsonb;
  m public.hub_messages;
begin
  if p_at is null then raise exception 'hub_late_optout' using errcode = '22023'; end if;
  if coalesce(p_cancel_word, false) and exists (
       select 1 from public.reservations b where b.phone = p_phone and b.is_test = coalesce(p_test, false)
          and ((b.status in ('request', 'confirmed') and b.check_out >= (p_at at time zone 'Asia/Riyadh')::date) or (b.status = 'cancelled' and b.cancelled_at >= p_at and b.created_at <= p_at))) then
    return jsonb_build_object('honoured', false, 'reason', 'booking');
  end if;
  if exists (select 1 from public.guest_profiles g where g.phone = p_phone and g.is_test = coalesce(p_test, false) and g.merged_into is null and g.consent = 'granted' and g.consent_at > p_at) then
    r := jsonb_build_object('honoured', false, 'reason', 'later_consent');
  else
    r := jsonb_build_object('honoured', true, 'changed', (public.wa_opt_out(p_phone, p_test) ->> 'changed')::boolean);
  end if;
  -- nothing for the team to answer
  if p_message is not null then
    update public.hub_messages set payload = payload || '{"late_optout": true}'::jsonb where id = p_message and is_late and direction = 'in' returning * into m;
    if m.id is not null then perform internal.hub_late_refresh(m.conversation_id); end if;
  end if;
  return r;
end;
$$;

-- ───────────── 9. one alert per unit for a batch ─────────────
create or replace function internal.hub_late_summary(p_n integer) returns text
language sql immutable set search_path = '' as $$
  select case when p_n <= 1 then 'رسالة وصلت متأخرة وتنتظر الرد'
              when p_n = 2 then 'محادثتان وصلت رسائلهما متأخرة وتنتظران الرد، وهذه الأقدم'
              when p_n <= 10 then p_n || ' محادثات وصلت رسائلها متأخرة وتنتظر الرد، وهذه الأقدم'
              else p_n || ' محادثة وصلت رسائلها متأخرة وتنتظر الرد، وهذه الأقدم' end
$$;

-- the late conversations nobody answered, not alerted yet: one hub_staff_alert per unit once the batch is quiet for 2 minutes
-- (10 at most; an echo that answers one has the time to arrive), the next at least 30 minutes later. It goes where every alert
-- goes (the colleagues on shift, else the managers; «السوشيال» its team; a test account the system admin) and, still
-- unopened with a conversation of it waiting after the branch's minutes, is escalated ONCE through the usual chain
create or replace function internal.hub_late_alerts(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  v_id uuid;
  v_n integer := 0;
begin
  update public.hub_handoffs h set closed_at = p_now
   where h.extra and h.reason = 'late_messages' and h.closed_at is null
     and not exists (select 1 from public.hub_conversations c where c.late_handoff_id = h.id and c.late_since is not null);
  for r in select c.unit_id, c.is_test, internal.hub_tester_conversation(c.id) as tester, count(*)::integer as n, array_agg(c.id order by c.late_since, c.id) as ids
             from public.hub_conversations c where c.late_since is not null and c.late_handoff_id is null and c.state <> 'closed'
            group by 1, 2, 3
           having max(c.late_at) <= p_now - interval '2 minutes' or min(c.late_at) <= p_now - interval '10 minutes'
  loop
    continue when exists (select 1 from public.hub_handoffs h where h.extra and h.reason = 'late_messages' and h.unit_id = r.unit_id and h.is_test = r.is_test
                             and internal.hub_tester_conversation(h.conversation_id) = r.tester and h.created_at > p_now - interval '30 minutes');
    v_id := internal.hub_extra_alert(r.ids[1], 'late_messages', internal.hub_late_summary(r.n), null, false, null);
    if v_id is null then continue; end if;
    update public.hub_conversations set late_handoff_id = v_id where id = any (r.ids);
    v_n := v_n + 1;
  end loop;
  for r in select h.id from public.hub_handoffs h join public.hub_team_branches b on b.branch_slug = h.branch_slug
            where h.extra and h.reason = 'late_messages' and h.closed_at is null and h.escalated_at is null and h.opened_at is null and h.alerted_at is not null
              and h.created_at <= p_now - make_interval(mins => b.escalate_minutes)
            for update of h skip locked
  loop
    perform internal.hub_handoff_queue(r.id, 'escalation', p_now);
  end loop;
  return v_n;
end;
$$;

-- ───────────── 10. who may call them ─────────────
revoke all on function internal.hub_late_minutes(), internal.hub_late_ask(public.hub_messages), internal.hub_late_answered(uuid, uuid, timestamptz), internal.hub_late_refresh(uuid, boolean),
  internal.hub_late_conversation(public.hub_channels, uuid, timestamptz, boolean, jsonb), internal.hub_went_on(uuid, uuid, timestamptz), internal.hub_late_echo(uuid, timestamptz),
  internal.hub_late_on_message(), internal.hub_late_summary(integer), internal.hub_late_alerts(timestamptz) from public, anon, authenticated;
revoke all on function public.hub_late_optout(text, timestamptz, boolean, boolean, uuid) from public, anon, authenticated;
grant execute on function public.hub_late_optout(text, timestamptz, boolean, boolean, uuid) to service_role;

reset lock_timeout;
