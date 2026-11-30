-- Guest Hub — «تعذّر الإرسال» for the failed sends of the 7 days before the 30 Nov 2026 release (Ahmed, 30 Nov 2026 in chat:
-- «mark the failed messages from the last 7 days with «تعذّر الإرسال» in the dashboard, with the same badge, reason and next
-- step as new failures. Resend nothing.»; DECISIONS.md 2026-11-30). The same rule as a new failure (the trigger
-- internal.hub_message_send_state of 20261130100000): a failed message of ours (assistant / staff / system) marks its open
-- conversation unless a later message of ours reached the guest. Nothing is sent. Every UPDATE has a WHERE.

with f as (
  select distinct on (m.conversation_id) m.conversation_id, m.id, m.created_at
    from public.hub_messages m
    join public.hub_conversations c on c.id = m.conversation_id
   where m.direction = 'out' and m.status = 'failed' and m.kind <> 'note' and m.author in ('assistant', 'staff', 'system')
     and m.created_at > timestamptz '2026-11-23 21:00:00+00' and m.created_at < timestamptz '2026-11-30 19:12:00+00'
     and c.state <> 'closed' and c.send_failed_at is null
     and not exists (select 1 from public.hub_messages n
                      where n.conversation_id = m.conversation_id and n.direction = 'out' and n.kind <> 'note'
                        and n.author in ('assistant', 'staff', 'system', 'phone') and n.status in ('accepted', 'sent', 'delivered', 'read')
                        and n.created_at > m.created_at)
   order by m.conversation_id, m.created_at desc)
update public.hub_conversations c
   set send_failed_at = f.created_at, send_failed_message = f.id
  from f
 where c.id = f.conversation_id and c.send_failed_at is null;

-- one audit row of the count (never a name, a phone or a text)
insert into public.audit_log (actor_id, actor_label, entity, entity_id, branch, action, old, new, batch_id)
select null, 'hub', 'hub_send_failed_mark', '2026-11-30', null, 'update', null,
       jsonb_build_object('conversations', (select count(*) from public.hub_conversations where send_failed_at < timestamptz '2026-11-30 19:12:00+00')), gen_random_uuid();
