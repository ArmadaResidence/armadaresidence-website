-- Guest Hub — the live review of 1–2 Jan 2027 (Ahmed's brief of 2 Jan 2027 — DECISIONS.md 2027-01-02 «live review fixes + extension
-- quotes»). Two functions, no table, no switch, no mode, no licence; nothing is deleted and no guest, booking or conversation row changes:
--   1. public.hub_turn_fold — messages close together get ONE reply: a turn whose reply is ready but not sent hands its messages to the
--      newer turn that already waits in the same conversation, and ends without a reply of its own (hub-agent asks, hold.ts decides);
--   2. internal.hub_person_only — a lost item joins the cases only a person settles (never released by an answer, by age or by the day's end).

-- The turn that holds its reply (running) → its messages go to the front of the pending one, in the order they were sent. The
-- conversation is locked first, as in hub_turn_claim; the pending turn is taken only when nobody holds it («busy»: hub-agent asks again —
-- a claim locks the turn first and the conversation second, so waiting here could lock the two against each other).
create or replace function public.hub_turn_fold(p_turn uuid, p jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_conv uuid;
  a public.hub_turns;
  b public.hub_turns;
  v_ids uuid[];
begin
  select conversation_id into v_conv from public.hub_turns where id = p_turn;
  if v_conv is null then return jsonb_build_object('folded', false, 'reason', 'not_found'); end if;
  perform 1 from public.hub_conversations where id = v_conv for update;
  select * into a from public.hub_turns where id = p_turn for update;
  if a.status <> 'running' or a.kind <> 'reply' then return jsonb_build_object('folded', false, 'reason', 'not_running'); end if;
  select * into b from public.hub_turns where conversation_id = v_conv and status = 'pending' and kind = 'reply' and id <> a.id
   order by created_at limit 1 for update skip locked;
  if b.id is null then
    return jsonb_build_object('folded', false, 'reason',
      case when exists (select 1 from public.hub_turns x where x.conversation_id = v_conv and x.status = 'pending' and x.kind = 'reply' and x.id <> a.id) then 'busy' else 'none' end);
  end if;
  -- what this turn spent and what a voice note or an image became are kept; no reply, no state, no draft of its own
  perform public.hub_turn_finish(a.id, jsonb_build_object('status', 'skipped', 'error', 'folded', 'failed', 'keep', 'topics', '[]'::jsonb, 'messages', '[]'::jsonb,
    'models', coalesce(p -> 'models', '[]'::jsonb), 'audio', coalesce(p -> 'audio', '[]'::jsonb), 'media', coalesce(p -> 'media', '[]'::jsonb),
    'guard_refusals', coalesce(p -> 'guard_refusals', '[]'::jsonb)));
  select array_agg(m.id order by m.sent_at, m.created_at, m.id) into v_ids
    from public.hub_messages m where m.id = any (a.inbound_message_ids || b.inbound_message_ids);
  -- a reply was already being written: no wait for the team starts again («وضع الاستعداد»)
  update public.hub_turns
     set inbound_message_ids = coalesce(v_ids, a.inbound_message_ids || b.inbound_message_ids),
         due_at = case when standby_until > now() and standby_outcome is null then now() else due_at end,
         standby_until = case when standby_until > now() and standby_outcome is null then now() else standby_until end
   where id = b.id;
  return jsonb_build_object('folded', true, 'turn_id', b.id, 'messages', cardinality(v_ids));
end $$;
revoke all on function public.hub_turn_fold(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.hub_turn_fold(uuid, jsonb) to service_role;

create or replace function internal.hub_person_only(p_reason text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_reason, '') in ('complaint', 'compensation', 'problem_photo', 'payment', 'booking_change', 'cancel_booking', 'invoice', 'id_document', 'price_objection', 'lost_item')
$$;
