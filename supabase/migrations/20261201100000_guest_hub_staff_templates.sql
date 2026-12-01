-- Guest Hub — two Meta-approved Utility templates in the conversation's template picker (Ahmed, 1 Dec 2026 in chat;
-- DECISIONS.md 2026-12-01). request_follow_up and payment_received were approved by Meta on 30 Nov 2026, ar + en, on both
-- branch numbers; their bodies are read from YCloud (GET only — never edited or resubmitted from here) into hub_templates.
--   request_follow_up: {{1}} the guest's first name · {{2}} what the request was about (free text typed by staff)
--   payment_received:  {{1}} the guest's first name · {{2}} the amount in SAR (digits only) · {{3}} the booking ref or the
--                      contract number — sent only after «تم التحقق من وصول التحويل» is ticked (recorded on the message)
-- Same permissions, logging and failure handling as hub_reply_ready: inbox: edit in the unit (internal.hub_conv_edit), the
-- channel's «الإرسال من المركز», never to a blocked number, WhatsApp only (a Meta channel has no templates), APPROVED for that
-- number and language; one hub_messages row per press (idempotent by the key), its outcome through hub_send_finish, a failure
-- marks «تعذّر الإرسال» (the trigger of 20261130100000); «إعادة الإرسال» rebuilds the same template with the same values.
-- Also: hub_templates.shape (the header / buttons / variable counts YCloud reports — what the payload must carry), stored by
-- both template reads; hub_templates_due reads a channel again while a template it may send has no shape yet.
-- Every UPDATE / DELETE has a WHERE.

alter table public.hub_templates add column if not exists shape jsonb check (shape is null or jsonb_typeof(shape) = 'object');
comment on column public.hub_templates.shape is 'As YCloud reports the template (1 Dec 2026): {"body_vars": n, "header": null | {"format", "vars"}, "buttons": [{"type", "text", "vars"}]} — what a send must fill.';

-- ── the two template reads store the shape too ──
create or replace function public.hub_templates_store(p_channel uuid, p_user uuid, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_batch uuid;
  r jsonb;
  v_n integer := 0;
  v_keep text[] := '{}';
begin
  if not exists (select 1 from public.hub_channels c where c.id = p_channel) then raise exception 'not_found' using errcode = '22023'; end if;
  if coalesce(jsonb_typeof(p_items), '') <> 'array' or jsonb_array_length(p_items) > 500 then raise exception 'hub_templates: a list' using errcode = '22023'; end if;
  perform internal.hub_act_as(p_user);
  v_batch := internal.begin_batch();
  for r in select * from jsonb_array_elements(p_items) loop
    continue when coalesce(r ->> 'name', '') !~ '^[a-z0-9_]+$' or char_length(r ->> 'name') > 512 or coalesce(r ->> 'language', '') !~ '^[a-z]{2,3}(_[A-Z]{2})?$'
               or char_length(coalesce(r ->> 'status', '')) not between 1 and 40;
    insert into public.hub_templates as t (channel_id, name, language, category, status, reason, read_at, body, shape)
    values (p_channel, r ->> 'name', r ->> 'language', nullif(left(coalesce(r ->> 'category', ''), 40), ''), upper(r ->> 'status'),
            nullif(left(coalesce(r ->> 'reason', ''), 300), ''), now(), nullif(left(coalesce(r ->> 'body', ''), 2000), ''),
            case when jsonb_typeof(r -> 'shape') = 'object' then r -> 'shape' end)
    on conflict (channel_id, name, language) do update
       set category = excluded.category, status = excluded.status, reason = excluded.reason, read_at = excluded.read_at, body = coalesce(excluded.body, t.body),
           shape = coalesce(excluded.shape, t.shape);
    v_keep := v_keep || ((r ->> 'name') || '|' || (r ->> 'language'));
    v_n := v_n + 1;
  end loop;
  delete from public.hub_templates where channel_id = p_channel and (name || '|' || language) <> all(v_keep);
  perform set_config('request.jwt.claims', '', true);
  return jsonb_build_object('ok', true, 'batch_id', v_batch, 'count', v_n);
end;
$$;

create or replace function public.hub_template_read_store(p_channel uuid, p_item jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.hub_channels c where c.id = p_channel) then raise exception 'not_found' using errcode = '22023'; end if;
  if coalesce(p_item ->> 'name', '') !~ '^[a-z0-9_]+$' or char_length(p_item ->> 'name') > 512 or coalesce(p_item ->> 'language', '') !~ '^[a-z]{2,3}(_[A-Z]{2})?$'
     or char_length(coalesce(p_item ->> 'status', '')) not between 1 and 40 then raise exception 'hub_template_item' using errcode = '22023'; end if;
  insert into public.hub_templates as t (channel_id, name, language, category, status, reason, body, read_at, shape)
  values (p_channel, p_item ->> 'name', p_item ->> 'language', nullif(left(coalesce(p_item ->> 'category', ''), 40), ''), upper(p_item ->> 'status'),
          nullif(left(coalesce(p_item ->> 'reason', ''), 300), ''), nullif(left(coalesce(p_item ->> 'body', ''), 2000), ''), now(),
          case when jsonb_typeof(p_item -> 'shape') = 'object' then p_item -> 'shape' end)
  on conflict (channel_id, name, language) do update
     set category = excluded.category, status = excluded.status, reason = excluded.reason, body = coalesce(excluded.body, t.body), read_at = excluded.read_at,
         shape = coalesce(excluded.shape, t.shape);
  return jsonb_build_object('ok', true);
end;
$$;

-- the daily read, and at once for a channel whose sendable templates have no shape yet (the first minute after this release)
create or replace function public.hub_templates_due() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('channel_id', c.id, 'waba_id', c.waba_id)), '[]'::jsonb)
    from public.hub_channels c
   where c.waba_id is not null and c.verified_at is not null
     and (exists (select 1 from (values ('hub_staff_alert', 'ar'), ('hub_daily_report', 'ar'), ('hub_reply_ready', 'ar')) w(name, language)
                  where not exists (select 1 from public.hub_templates t where t.channel_id = c.id and t.name = w.name and t.language = w.language
                                      and t.status = 'APPROVED' and t.body is not null and t.read_at > now() - interval '1 day'))
          or exists (select 1 from public.hub_templates t where t.channel_id = c.id and t.status = 'APPROVED' and t.shape is null
                        and t.name in ('request_follow_up', 'payment_received', 'hub_reply_ready') and t.read_at < now() - interval '10 minutes'));
$$;

-- ── what each picker template takes (the server's own rule — the dashboard only mirrors it) ──
create or replace function internal.hub_staff_template_spec(p_name text) returns jsonb
language sql immutable set search_path = '' as $$
  select case p_name
    when 'request_follow_up' then jsonb_build_object('verified', false, 'params', jsonb_build_array(
      jsonb_build_object('key', 'first_name', 'min', 1, 'max', 40),
      jsonb_build_object('key', 'subject', 'min', 2, 'max', 120)))
    when 'payment_received' then jsonb_build_object('verified', true, 'params', jsonb_build_array(
      jsonb_build_object('key', 'first_name', 'min', 1, 'max', 40),
      jsonb_build_object('key', 'amount', 'min', 1, 'max', 7, 'pattern', '^[1-9][0-9]{0,6}$'),
      jsonb_build_object('key', 'ref', 'min', 3, 'max', 30, 'pattern', '^[A-Za-z0-9][A-Za-z0-9/-]{2,29}$')))
  end;
$$;

-- a value as WhatsApp takes a variable: no newline or tab, never more than one space in a row, trimmed
create or replace function internal.hub_template_value(p text) returns text
language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(regexp_replace(coalesce(p, ''), '[\r\n\t]+', ' ', 'g'), ' {2,}', ' ', 'g'));
$$;

-- the guest's first name for {{1}}: the name given when booking, else the WhatsApp profile name (its first word)
create or replace function internal.hub_first_name(g public.guest_profiles) returns text
language sql stable set search_path = '' as $$
  select nullif(left(split_part(internal.hub_template_value(coalesce(nullif(btrim(g.name), ''), g.wa_profile_name, '')), ' ', 1), 40), '');
$$;

-- ── the picker: what this conversation can send ──
create or replace function public.hub_template_options(p_conversation uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  c public.hub_conversations;
  g public.guest_profiles;
  ch public.hub_channels;
begin
  select * into c from public.hub_conversations where id = p_conversation;
  if c.id is null or not internal.can_conv(c, 'edit') then raise exception 'not_found' using errcode = '22023'; end if;
  select * into g from public.guest_profiles where id = c.guest_profile_id;
  select * into ch from public.hub_channels where id = c.channel_id;
  return jsonb_build_object(
    'first_name', internal.hub_first_name(g),
    'language', case when coalesce(c.language, g.language) = 'en' then 'en' else 'ar' end,
    'provider', ch.provider,
    'templates', (select coalesce(jsonb_agg(jsonb_build_object('name', n.name, 'spec', internal.hub_staff_template_spec(n.name),
        'languages', (select coalesce(jsonb_object_agg(t.language, jsonb_build_object('body', t.body,
                         'shape_ok', t.shape is null or (coalesce((t.shape -> 'header' ->> 'vars')::int, 0) = 0 and coalesce(t.shape -> 'header' ->> 'format', 'TEXT') = 'TEXT'
                                                          and not exists (select 1 from jsonb_array_elements(coalesce(t.shape -> 'buttons', '[]')) b where coalesce((b ->> 'vars')::int, 0) > 0)))), '{}')
                        from public.hub_templates t where t.channel_id = c.channel_id and t.name = n.name and t.status = 'APPROVED' and t.language in ('ar', 'en') and t.body is not null))
      order by n.o), '[]') from (values ('request_follow_up', 1), ('payment_received', 2)) n(name, o)));
end;
$$;

-- ── the send: one row per press, built by the server from the stored body ──
create or replace function public.hub_send_template(p_conversation uuid, p_template text, p_params jsonb, p_language text, p_key uuid, p_verified boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c public.hub_conversations;
  t public.hub_templates;
  ctx jsonb;
  spec jsonb := internal.hub_staff_template_spec(p_template);
  v_key text;
  v_lang text := case when p_language = 'en' then 'en' else 'ar' end;
  v_vals text[] := '{}';
  v_body text;
  v_id uuid;
  v_out jsonb;
  p jsonb;
  v text;
  i integer := 0;
begin
  c := internal.hub_conv_edit(p_conversation);
  if p_key is null or spec is null then raise exception 'hub_send' using errcode = '22023'; end if;
  v_key := 'staff:' || p_key::text;
  if exists (select 1 from public.hub_messages m where m.idempotency_key = v_key || ':template') then
    select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'kind', m.kind, 'status', m.status, 'send', false)), '[]') into v_out
      from public.hub_messages m where m.idempotency_key = v_key || ':template' and m.conversation_id = c.id;
    return jsonb_build_object('ok', true, 'existing', true, 'messages', v_out);
  end if;
  if c.state = 'closed' then raise exception 'hub_closed' using errcode = 'P0001'; end if;
  ctx := internal.hub_send_context(c);
  if ctx ->> 'provider' = 'meta' then raise exception 'hub_template_not_approved' using errcode = 'P0001'; end if;
  if (spec ->> 'verified')::boolean and p_verified is not true then raise exception 'hub_template_unverified' using errcode = 'P0001'; end if;
  if coalesce(jsonb_typeof(p_params), '') <> 'array' or jsonb_array_length(p_params) <> jsonb_array_length(spec -> 'params') then
    raise exception 'hub_template_params' using errcode = '22023';
  end if;
  for p in select * from jsonb_array_elements(spec -> 'params') loop
    v := internal.hub_template_value(p_params ->> i);
    if char_length(v) < (p ->> 'min')::int or char_length(v) > (p ->> 'max')::int or (p ? 'pattern' and v !~ (p ->> 'pattern')) then
      raise exception 'hub_template_params' using errcode = '22023', detail = p ->> 'key';
    end if;
    v_vals := v_vals || v;
    i := i + 1;
  end loop;
  select * into t from public.hub_templates where channel_id = c.channel_id and name = p_template and language = v_lang and status = 'APPROVED' and body is not null;
  if t.id is null then raise exception 'hub_template_not_approved' using errcode = 'P0001'; end if;
  if t.shape is not null and (coalesce((t.shape -> 'header' ->> 'vars')::int, 0) > 0 or coalesce(t.shape -> 'header' ->> 'format', 'TEXT') <> 'TEXT'
       or exists (select 1 from jsonb_array_elements(coalesce(t.shape -> 'buttons', '[]')) b where coalesce((b ->> 'vars')::int, 0) > 0)
       or coalesce((t.shape ->> 'body_vars')::int, array_length(v_vals, 1)) <> array_length(v_vals, 1)) then
    raise exception 'hub_template_shape' using errcode = 'P0001';
  end if;
  -- the thread shows what the guest receives: the stored body with the values
  v_body := t.body;
  for i in 1 .. array_length(v_vals, 1) loop
    v_body := replace(v_body, '{{' || i || '}}', v_vals[i]);
  end loop;
  insert into public.hub_messages (conversation_id, channel_id, direction, author, staff_id, kind, body, payload, language, idempotency_key, status, sent_at, is_test)
  values (c.id, c.channel_id, 'out', 'staff', auth.uid(), 'template', v_body,
          jsonb_build_object('template', p_template, 'params', to_jsonb(v_vals)) || case when (spec ->> 'verified')::boolean then jsonb_build_object('verified', true, 'verified_by', auth.uid()) else '{}'::jsonb end,
          v_lang, v_key || ':template', 'queued', now(), c.is_test)
  returning id into v_id;
  perform internal.hub_to_staff(c, auth.uid(), 'staff_reply');
  return jsonb_build_object('ok', true, 'messages', jsonb_build_array(jsonb_build_object('id', v_id, 'kind', 'template', 'template', p_template, 'params', to_jsonb(v_vals),
                            'language', v_lang, 'shape', t.shape, 'body', t.body, 'channel_id', c.channel_id, 'send', true))) || ctx;
end;
$$;

-- «إعادة الإرسال»: the same template with the same values (30 Nov 2026's rule otherwise unchanged)
create or replace function public.hub_send_retry(p_message uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  m public.hub_messages;
  c public.hub_conversations;
  ctx jsonb;
  t public.hub_templates;
begin
  select * into m from public.hub_messages where id = p_message for update;
  if m.id is null then raise exception 'not_found' using errcode = '22023'; end if;
  c := internal.hub_conv_edit(m.conversation_id);
  -- 30 Nov 2026: the assistant's messages too (and its buttons); never a permanent error
  if m.direction <> 'out' or m.author not in ('staff', 'assistant') or m.status <> 'failed' or m.kind not in ('text', 'template', 'interactive') then raise exception 'hub_retry' using errcode = '22023'; end if;
  if internal.hub_send_error_class(m.error_code) = 'permanent' then raise exception 'hub_retry_permanent' using errcode = 'P0001'; end if;
  if c.state = 'closed' then raise exception 'hub_closed' using errcode = 'P0001'; end if;
  ctx := internal.hub_send_context(c);
  if m.kind in ('text', 'interactive') and not (c.window_expires_at > now()) then raise exception 'hub_window_closed' using errcode = 'P0001'; end if;
  if m.kind = 'template' and m.payload ? 'params' then
    select * into t from public.hub_templates where channel_id = c.channel_id and name = m.payload ->> 'template' and language = m.language and status = 'APPROVED';
    if t.id is null then raise exception 'hub_template_not_approved' using errcode = 'P0001'; end if;
  end if;
  update public.hub_messages set status = 'queued', error_code = null, error_detail = null, send_attempts = null where id = m.id;
  if m.author = 'staff' then perform internal.hub_to_staff(c, auth.uid(), 'staff_reply'); end if;
  return jsonb_build_object('ok', true, 'messages', jsonb_build_array(jsonb_build_object('id', m.id, 'kind', m.kind, 'body', case when m.kind in ('text', 'interactive') then m.body when m.payload ? 'params' then t.body end,
                            'payload', case when m.kind = 'interactive' then m.payload end,
                            'template', m.payload ->> 'template', 'params', m.payload -> 'params', 'shape', t.shape, 'channel_id', c.channel_id,
                            'language', m.language, 'send', true))) || ctx;
end;
$$;

revoke execute on function public.hub_template_options(uuid), public.hub_send_template(uuid, text, jsonb, text, uuid, boolean) from public, anon;
grant execute on function public.hub_template_options(uuid), public.hub_send_template(uuid, text, jsonb, text, uuid, boolean) to authenticated;
revoke execute on function internal.hub_staff_template_spec(text), internal.hub_template_value(text), internal.hub_first_name(public.guest_profiles) from public, anon, authenticated;
