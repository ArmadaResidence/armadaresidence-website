-- Undo of the two migrations of 30 Dec 2026: 20261229100000_guest_hub_repair and 20261229110000_guest_hub_card_corrections.
-- NOT a migration. Written on 30 Dec 2026 at 00:36 Riyadh from what production held before the release: pg_get_functiondef of the seven
-- replaced functions and the two cards as they were. Tested by supabase/tests/guest_hub_repair29_undo.sql and by the step «The undo of the
-- repair session» of server-checks.yml (a local database; the earlier SQL tests pass after it).
-- To undo, in this order:
--   1. the functions first: node scripts/fn-release.mjs --rollback 0022f34 hub-agent hub-admin
--      (what it would deploy, without deploying: the same command with --check);
--   2. then this file: copy it into a NEW migration (never edit or delete the applied two), dry run, `supabase db push`.
-- internal.hub_control_event is new and stays, unused. The rights of the seven functions do not change (create or replace keeps them).
-- Part 2 is safe to run twice, and leaves a card alone that was edited after the release.

-- ───────────── 1. the seven functions as they were ─────────────
-- internal.hub_late_ask(g hub_messages) — md5 21568a5c94e176319e5baa8292dd041e
CREATE OR REPLACE FUNCTION internal.hub_late_ask(g hub_messages)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select g.is_late and g.direction = 'in' and g.author = 'guest' and g.kind <> 'reaction' and not (g.payload ? 'unsent_at') and not (g.payload ? 'late_optout')
     and coalesce(g.payload ->> 'button_id', '') not like 'hubo:leave%' and coalesce(g.payload ->> 'button_id', '') not in ('سأغادر في موعدي', 'Leaving as planned')
$function$;

-- internal.hub_open_items(p_conv uuid) — md5 7b2bd98fa368a732530275cc6dfe8c28
CREATE OR REPLACE FUNCTION internal.hub_open_items(p_conv uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

-- public.hub_card_job_finish(p_job uuid, p jsonb) — md5 4608e6fbca0217ca7e41c5cfa5e398ab
CREATE OR REPLACE FUNCTION public.hub_card_job_finish(p_job uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  j public.hub_card_jobs;
  m jsonb;
  f jsonb;
  v_cost numeric := 0;
  v_status text := case when p ->> 'status' in ('learned', 'decision', 'empty', 'rejected', 'failed') then p ->> 'status' else 'failed' end;
  v_msg public.hub_messages;
  v_name text;
  v_branch text;
  v_r jsonb;
  v_ids uuid[] := '{}';
  v_decision jsonb := case when jsonb_typeof(p -> 'decision') = 'object' and p #>> '{decision,kind}' in ('price', 'contradiction')
                           then jsonb_build_object('kind', p #>> '{decision,kind}', 'conflicts', coalesce(p #> '{decision,conflicts}', '[]'::jsonb)) end;
begin
  select * into j from public.hub_card_jobs where id = p_job for update;
  if j.id is null then raise exception 'not_found' using errcode = '22023'; end if;
  if j.status <> 'running' then return jsonb_build_object('ok', false, 'reason', 'not_running'); end if;
  for m in select * from jsonb_array_elements(coalesce(p -> 'models', '[]'::jsonb)) loop
    if coalesce((m ->> 'input_tokens')::bigint, 0) + coalesce((m ->> 'output_tokens')::bigint, 0) > 0 then
      v_cost := v_cost + internal.hub_usage_add(j.unit_id, 'draft_card', 'staff', m ->> 'model', (m ->> 'input_tokens')::bigint, (m ->> 'output_tokens')::bigint, j.is_test);
    end if;
  end loop;
  -- one learning per question: a later reply of the same cluster learns nothing more
  if v_status = 'learned' and exists (select 1 from public.hub_card_jobs x where x.cluster_id = j.cluster_id and x.status in ('done', 'learned') and x.id <> j.id) then
    v_status := 'skipped';
  end if;
  if v_status = 'learned' then
    select * into v_msg from public.hub_messages where id = j.staff_message_id;
    select u.branch_slug into v_branch from public.hub_units u where u.id = j.unit_id;
    v_name := coalesce(nullif(btrim(coalesce(p ->> 'staff_name', '')), ''),
                       (select nullif(split_part(btrim(s.full_name), ' ', 1), '') from public.staff s where s.user_id = v_msg.staff_id), 'الفريق');
    for f in select * from jsonb_array_elements(coalesce(p -> 'facts', '[]'::jsonb)) limit 2 loop
      v_r := internal.hub_learn_insert('staff_reply', v_branch, case when v_msg.staff_id is not null then 'staff:' || v_msg.staff_id end, v_name, v_msg.staff_id, f, '{}', j.is_test);
      if coalesce((v_r ->> 'ok')::boolean, false) then v_ids := v_ids || (v_r ->> 'id')::uuid; end if;
    end loop;
    if cardinality(v_ids) = 0 then v_status := case when v_decision is not null then 'decision' else 'rejected' end;
    else
      update public.hub_unanswered set status = 'answered', resolved_card_id = v_ids[1], resolved_by = v_msg.staff_id, resolved_at = now()
       where cluster_id = j.cluster_id and status = 'open';
    end if;
  end if;
  update public.hub_card_jobs set status = v_status, reason = case when v_status = 'skipped' then 'has_learned' when p ->> 'reason' ~ '^[a-z_]{2,40}$' then p ->> 'reason' end,
         decision = case when v_status in ('learned', 'decision') then v_decision end, learned_ids = v_ids, card_id = v_ids[1],
         cost_usd = cost_usd + v_cost, finished_at = now()
   where id = j.id;
  return jsonb_build_object('ok', true, 'status', v_status, 'cards', to_jsonb(v_ids), 'cost_usd', v_cost);
end;
$function$;

-- public.hub_decisions_list() — md5 8da40dd892eca24b989704994094dc01
CREATE OR REPLACE FUNCTION public.hub_decisions_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not internal.can('knowledge', 'view') then raise exception 'forbidden' using errcode = '42501'; end if;
  return jsonb_build_object('rows', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', j.id, 'kind', j.decision ->> 'kind', 'at', j.finished_at, 'unit', u.key, 'branch', u.branch_slug, 'topic_key', q.topic_key,
      'unanswered_id', q.id,
      'question', case when internal.can_unit(j.unit_id, 'view') then q.question_excerpt end,
      'reply', case when internal.can_unit(j.unit_id, 'view') then left(m.body, 600) end,
      'staff', coalesce(internal.staff_name(m.staff_id), 'الجوال'),
      'conflicts', (select coalesce(jsonb_agg(jsonb_build_object('key', k.key, 'title_ar', k.title_ar, 'text_ar', k.text_ar)), '[]'::jsonb)
                      from public.hub_knowledge_cards k where k.key in (select jsonb_array_elements_text(coalesce(j.decision -> 'conflicts', '[]'::jsonb)))))
      order by j.finished_at desc), '[]'::jsonb)
    from public.hub_card_jobs j join public.hub_units u on u.id = j.unit_id join public.hub_unanswered q on q.id = j.unanswered_id
    join public.hub_messages m on m.id = j.staff_message_id
   where j.decision is not null and j.decided is null and not j.is_test and internal.can_branch(u.branch_slug)));
end;
$function$;

-- public.hub_ingest_inbound(p jsonb) — md5 d5cd69122454b870e68e95cb9402388a
CREATE OR REPLACE FUNCTION public.hub_ingest_inbound(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

-- public.hub_turn_queue(p_conversation uuid, p_message uuid) — md5 a24b4e0c445cc2cf0e46672ae595291f
CREATE OR REPLACE FUNCTION public.hub_turn_queue(p_conversation uuid, p_message uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

-- public.hub_unanswered_list(p_status text) — md5 dfe4d675ca09ae966c80068003bb7213
CREATE OR REPLACE FUNCTION public.hub_unanswered_list(p_status text DEFAULT 'open'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_rows jsonb;
begin
  if not internal.can('knowledge', 'view') then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_status not in ('open', 'answered', 'dismissed') then raise exception 'hub_status' using errcode = '22023'; end if;
  select coalesce(jsonb_agg(x order by x ->> 'last_at' desc), '[]'::jsonb) into v_rows from (
    select jsonb_build_object(
             'id', g.cluster_id, 'count', count(*), 'topic_key', max(g.topic_key),
             'topic_label', (select t.label_ar from public.hub_topics t where t.key = max(g.topic_key)),
             'first_at', min(g.created_at), 'last_at', max(g.created_at),
             'units', (select jsonb_agg(distinct coalesce(v.name_ar, u.name_ar)) from public.hub_unanswered y join public.hub_units u on u.id = y.unit_id
                        left join public.dining_venues v on v.id = u.dining_venue_id where y.cluster_id = g.cluster_id and y.status = p_status),
             'excerpts', coalesce((select jsonb_agg(e) from (select distinct y.question_excerpt as e from public.hub_unanswered y
                                    where y.cluster_id = g.cluster_id and y.status = p_status and y.question_excerpt is not null and internal.can_unit(y.unit_id, 'view')
                                    limit 3) z), '[]'::jsonb),
             'hidden_excerpts', count(*) filter (where g.question_excerpt is not null and not internal.can_unit(g.unit_id, 'view')),
             'resolved_card_id', max(g.resolved_card_id::text), 'resolved_faq_id', max(g.resolved_faq_id::text), 'resolved_at', max(g.resolved_at),
             'draft_card', (select jsonb_build_object('id', k.id, 'key', k.key, 'title_ar', k.title_ar, 'title_en', k.title_en, 'source', k.source,
                                                      'price_note', k.price_note, 'status', k.status, 'problems', jsonb_array_length(internal.hub_card_check(k) -> 'missing'))
                              from public.hub_knowledge_cards k where k.id = (max(g.draft_card_id::text))::uuid and k.status <> 'archived'),
             -- H7b «يحتاج قرارك»: a staff reply that was not learned (a price or a contradiction) — the staff wording for the unit's team only
             'decision', (select jsonb_build_object('kind', j.decision ->> 'kind', 'at', j.finished_at,
                                                    'reply', case when internal.can_unit(j.unit_id, 'view') then left(m.body, 300) end,
                                                    'conflicts', (select coalesce(jsonb_agg(jsonb_build_object('key', k.key, 'title_ar', k.title_ar)), '[]'::jsonb)
                                                                    from public.hub_knowledge_cards k where k.key in (select jsonb_array_elements_text(j.decision -> 'conflicts'))))
                            from public.hub_card_jobs j join public.hub_messages m on m.id = j.staff_message_id
                           where j.cluster_id = g.cluster_id and j.decision is not null order by j.finished_at desc limit 1),
             'is_test', bool_or(g.is_test)) as x
      from public.hub_unanswered g
     where g.status = p_status and (not g.is_test or internal.is_admin())
     group by g.cluster_id
     limit 500) q;
  return jsonb_build_object('rows', v_rows,
    'open', (select count(distinct y.cluster_id) from public.hub_unanswered y where y.status = 'open' and (not y.is_test or internal.is_admin())));
end;
$function$;

-- ───────────── 2. the two cards as they were ─────────────
-- k-ca5dd7d940: this puts back «المغادرة الساعة 2:00 ظهرًا», which is not the official time (12:00 noon — Ahmed, 29 Dec 2026)
update public.hub_knowledge_cards
   set title_ar = 'موعدا الدخول والمغادرة',
       title_en = 'Check-in and check-out times',
       text_ar = 'موعد الدخول لدينا الساعة 4:00 عصرًا، وموعد المغادرة الساعة 2:00 ظهرًا.',
       text_en = 'Our check-in time is 4:00 PM, and check-out is at 2:00 PM.',
       source = 'رد الفريق — الفريق — 8 ديسمبر 2026',
       source_date = date '2026-12-08',
       learn_short = 'الدخول 4:00 عصرًا والمغادرة 2:00 ظهرًا',
       live = '{"expires_on":null,"key":"k-ca5dd7d940","sort":922,"source":"رد الفريق — الفريق — 8 ديسمبر 2026","source_date":"2026-12-08","text_ar":"موعد الدخول لدينا الساعة 4:00 عصرًا، وموعد المغادرة الساعة 2:00 ظهرًا.","text_en":"Our check-in time is 4:00 PM, and check-out is at 2:00 PM.","title_ar":"موعدا الدخول والمغادرة","title_en":"Check-in and check-out times","topic_keys":["checkin_checkout"],"unit_keys":["shafa-road"]}'::jsonb,
       updated_at = now()
 where key = 'k-ca5dd7d940' and id = '78265a4b-4640-4398-a72d-8b889bff8589' and status = 'published'
   and text_ar = 'موعد الدخول لدينا الساعة 4:00 عصرًا، وموعد المغادرة الساعة 12:00 ظهرًا.';

-- k-d4b0ca0df7: the price rule of 18 Nov
update public.hub_knowledge_cards
   set title_ar = 'الرد على السؤال عن سعر الغرفة',
       title_en = 'Answering a question about the room price',
       text_ar = 'عند السؤال عن سعر الغرفة: اسأل أولًا عن تاريخي الإقامة، ثم أعطِ أسعار ليالي الإقامة نفسها كما هي فعليًا في الموقع الإلكتروني، ولا تذكر أقل سعر.',
       text_en = 'When asked about the room price: first ask for the stay dates, then give the actual prices for those same nights as shown on the website, and do not quote the lowest price.',
       source = 'قاعدة رد — أحمد حلمي — 18 نوفمبر 2026',
       source_date = date '2026-11-18',
       learn_short = 'سعر الغرفة: اسأل عن التاريخ وأعطِ سعر لياليه لا أقل سعر',
       live = '{"expires_on":null,"key":"k-d4b0ca0df7","sort":106,"source":"قاعدة رد — أحمد حلمي — 18 نوفمبر 2026","source_date":"2026-11-18","text_ar":"عند السؤال عن سعر الغرفة: اسأل أولًا عن تاريخي الإقامة، ثم أعطِ أسعار ليالي الإقامة نفسها كما هي فعليًا في الموقع الإلكتروني، ولا تذكر أقل سعر.","text_en":"When asked about the room price: first ask for the stay dates, then give the actual prices for those same nights as shown on the website, and do not quote the lowest price.","title_ar":"الرد على السؤال عن سعر الغرفة","title_en":"Answering a question about the room price","topic_keys":["price","booking_new"],"unit_keys":[]}'::jsonb,
       updated_at = now()
 where key = 'k-d4b0ca0df7' and id = '7b4e9f8d-3b90-4b35-9ef4-6c302b1622bf' and status = 'published'
   and source = 'قاعدة رد — أحمد — 29 ديسمبر 2026 (بدل قاعدة 18 نوفمبر)';
