-- Guest Hub — a guest message is never lost to a collision (Ahmed, 24 Dec 2026 — DECISIONS.md 2026-12-24 «Guest messages lost to
-- a deadlock»). When a guest message is stored at the moment an assistant turn ends, Postgres may end one of the two; the
-- receivers (wa-automation, social-inbound → _shared/hub/ingest.ts) now try the store again. This file holds what they need:
--   1. public.hub_ingest_found — the stored message of a provider id: a retry that answers «duplicate» because the first try had
--      committed after all goes on with it (one row per provider id: the unique key of hub_messages is unchanged).
--   2. public.hub_ingest_failed — every try failed: one open alert «ingest_failed» for the system admin and, at most once in
--      15 minutes, the addresses for one email. Channel, branch, time and an error code only: no word, name or number (the
--      provider's id can hold a phone number — only its md5 is kept, to alert once per message).
--   3. public.hub_alert_ack — the system admin closes such an alert after checking the phone.
-- No switch, mode, licence or audience changes. No phone number in this file. Every UPDATE carries a WHERE.

alter table public.hub_alerts drop constraint hub_alerts_kind_check;
alter table public.hub_alerts add constraint hub_alerts_kind_check check (kind = any (array[
  'budget_pct', 'budget_cap', 'portfolio_pct', 'quality_drop', 'offer_ending', 'card_expiring', 'spike', 'escalation', 'complaint', 'webhook_silent',
  'template_rejected', 'api_credit', 'flagged_wrong', 'model_error', 'voice_cap', 'staff_send', 'departures_missing', 'send_limit', 'booking_request',
  'handoff_unanswered', 'escalation_admin', 'ingest_failed']));

create function public.hub_ingest_found(p_kind text, p_channel text, p_provider_id text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('stored', true, 'conversation_id', m.conversation_id, 'message_id', m.id,
           'unit', (select u.key from public.hub_units u where u.id = ch.unit_id),
           'profile_id', c.guest_profile_id, 'may_reply', internal.hub_social_may_reply(c),
           'media_wanted', m.kind in ('image', 'audio', 'video', 'document', 'sticker') and m.media_path is null)
    from public.hub_channels ch
    join public.hub_messages m on m.channel_id = ch.id and m.provider_message_id = left(p_provider_id, 200) and m.direction = 'in'
    join public.hub_conversations c on c.id = m.conversation_id
   where ch.kind = p_kind and ch.address = p_channel
   limit 1
$$;
revoke all on function public.hub_ingest_found(text, text, text) from public, anon, authenticated;
grant execute on function public.hub_ingest_found(text, text, text) to service_role;
comment on function public.hub_ingest_found(text, text, text) is 'The stored inbound message of a provider id (24 Dec 2026): a retried store that answers «duplicate» goes on with it.';

create function public.hub_ingest_failed(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_test boolean := coalesce((p ->> 'is_test')::boolean, false);
  v_kind text := case when p ->> 'kind' in ('whatsapp', 'instagram', 'messenger') then p ->> 'kind' else 'whatsapp' end;
  v_at timestamptz := coalesce(nullif(p ->> 'sent_at', '')::timestamptz, now());
  ch public.hub_channels;
  u public.hub_units;
  v_id uuid;
  v_to text[] := '{}';
begin
  select * into ch from public.hub_channels x where x.kind = v_kind and x.address = p ->> 'channel';
  select * into u from public.hub_units x where x.id = ch.unit_id;
  insert into public.hub_alerts (kind, unit_id, payload, is_test)
  values ('ingest_failed', u.id, jsonb_build_object('item', md5(coalesce(p ->> 'provider_id', '') || ':' || coalesce(p ->> 'channel', '')), 'channel', v_kind, 'branch', u.branch_slug,
            'comment', coalesce((p ->> 'comment')::boolean, false), 'at', v_at, 'attempts', case when p ->> 'attempts' ~ '^[0-9]{1,2}$' then (p ->> 'attempts')::integer end,
            'code', case when p ->> 'code' ~ '^(deadlock|timeout|unreachable|http_[0-9]{3})$' then p ->> 'code' else 'other' end), v_test)
  on conflict do nothing returning id into v_id;
  if v_id is null then return jsonb_build_object('created', false, 'recipients', '[]'::jsonb); end if;
  -- one email at most every 15 minutes (a longer fault is one email; every message stays listed in «التنبيهات»)
  if not v_test and not exists (select 1 from public.hub_alerts a where a.kind = 'ingest_failed' and a.sent_at > now() - interval '15 minutes') then
    v_to := array(select x.email from public.staff s join auth.users x on x.id = s.user_id where s.active and s.role = 'admin' and x.email is not null order by x.email);
    update public.hub_alerts set sent_at = now(), sent_to = v_to where id = v_id and coalesce(array_length(v_to, 1), 0) > 0;
  end if;
  return jsonb_build_object('created', true, 'alert_id', v_id, 'unit_name', u.name_ar, 'branch', u.branch_slug, 'at', v_at, 'recipients', to_jsonb(v_to));
end;
$$;
revoke all on function public.hub_ingest_failed(jsonb) from public, anon, authenticated;
grant execute on function public.hub_ingest_failed(jsonb) to service_role;
comment on function public.hub_ingest_failed(jsonb) is 'A guest message no retry could store (24 Dec 2026): one open alert for the system admin, one email at most every 15 minutes; no guest words, name or number.';

create function public.hub_alert_ack(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not internal.is_system_admin() then raise exception 'not allowed' using errcode = '42501'; end if;
  update public.hub_alerts set acknowledged_at = now(), acknowledged_by = auth.uid() where id = p_id and kind = 'ingest_failed' and acknowledged_at is null;
  if not found then raise exception 'not_found' using errcode = '22023'; end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.hub_alert_ack(uuid) from public, anon;
grant execute on function public.hub_alert_ack(uuid) to authenticated, service_role;
comment on function public.hub_alert_ack(uuid) is 'The system admin closes an «ingest_failed» alert after checking the phone (24 Dec 2026).';
