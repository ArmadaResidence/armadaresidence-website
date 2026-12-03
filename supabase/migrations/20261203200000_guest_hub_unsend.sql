-- Guest Hub S13 (Ahmed, 3 Dec 2026 — DECISIONS.md 2026-12-03 «Guest Hub S13: unsent messages»): a guest unsends an
-- Instagram direct message (Meta's `messages` webhook with message.is_deleted; Messenger sends no such event). The stored
-- message is matched by its platform message id; its text, translations, transcript, button title and media reference are
-- erased (the file is deleted by social-inbound at once, else by the media sweep); a pending assistant turn no longer
-- answers it; the understanding of a turn that read it and the «لم أعرف الإجابة» excerpt of it are erased. The message row
-- stays as the placeholder «سحب الضيف هذه الرسالة» with its time (payload.unsent_at). Nothing is sent to the guest; no staff
-- alert. Written by hand — never edited once applied (CLAUDE.md §12). No unit mode, licence or switch changes. No phone
-- number in this file. Every UPDATE carries a WHERE.

-- p: {kind (instagram | messenger), channel (the account id), user (the IGSID / PSID), provider_id (the mid), unsent_at, is_test}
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
  if m.id is null then return jsonb_build_object('found', false, 'reason', 'not_stored'); end if;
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
revoke execute on function public.hub_social_unsend(jsonb) from public, anon, authenticated;
grant execute on function public.hub_social_unsend(jsonb) to service_role;

-- «بانتظار موظف» never counts a message the guest unsent (the rest as 20261130100000_guest_hub_send_fail)
create or replace function internal.hub_open_items(p_conv uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::integer
    from public.hub_conversations c
    join public.hub_messages g on g.conversation_id = c.id
   where c.id = p_conv and g.direction = 'in' and g.author = 'guest' and g.kind <> 'reaction'
     and not (g.payload ? 'unsent_at')
     and g.created_at > coalesce((select max(m.created_at) from public.hub_messages m
                                   where m.conversation_id = c.id and m.direction = 'out' and m.kind <> 'note' and m.status in ('accepted', 'sent', 'delivered', 'read')
                                     and m.author in (select unnest(case when c.state = 'human' then array['staff', 'phone'] else array['staff', 'phone', 'assistant', 'system'] end))),
                                 '-infinity'::timestamptz)
     and coalesce(g.payload ->> 'button_id', '') not like 'hubo:leave:%'
     -- a typed leave answer: the very next message after it (either way) is the assistant's leave thanks
     and not coalesce((select n.direction = 'out' and n.author = 'assistant' and n.payload ->> 'departure' = 'leave' from public.hub_messages n
                        where n.conversation_id = c.id and n.kind <> 'note' and n.status <> 'internal' and n.created_at > g.created_at
                        order by n.created_at limit 1), false)
$$;
