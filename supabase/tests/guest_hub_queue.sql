-- Guest Hub — who really waits for the team (Ahmed, 1 Jan 2027; migration 20270101100000_guest_hub_queue — DECISIONS.md 2027-01-01
-- «Guest Hub: who really waits»):
--   W — the words of an acknowledgment and of a greeting;
--   V — the verdict of a waiting conversation, one case per rule (B1–B5, B7, B8) and what must keep waiting;
--   N — an acknowledgment after the team's reply opens no wait;
--   A — the alerts follow the same definition, one waiting email per hand-off;
--   C — the one-time clean-up: counted first, nothing settles before it, audited, undone by its batch;
--   T — every 2 minutes after it: released, cleared, closed with its reason;
--   L — «متابعة»; R — «إعادة فتح المحادثة»; I — «رقم داخلي»; P — who may do what, «لم يُرد عليها».
-- Every phone is +1555… (fictional), every text synthetic. ONE transaction, ROLLED BACK. CI: server-checks.yml (local database).
begin;
set constraints all immediate;

create temp table _r (n serial primary key, test text, ok boolean, detail text);
create temp table _ids (k text primary key, id uuid);
create temp table _js (k text primary key, v jsonb);
grant all on _r, _ids, _js to authenticated, anon, service_role;
grant usage on sequence _r_n_seq to authenticated, anon, service_role;
create function pg_temp._check(p_test text, p_ok boolean, p_detail text default null) returns void
language sql as $$ insert into _r (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
create function pg_temp._id(p_k text) returns uuid language sql stable as $$ select id from _ids where k = p_k $$;
create function pg_temp._save(p_k text, p_v jsonb) returns void language sql as $$ insert into _js values (p_k, p_v) on conflict (k) do update set v = excluded.v $$;
create function pg_temp._j(p_k text) returns jsonb language sql stable as $$ select v from _js where k = p_k $$;
create function pg_temp._root() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('app.batch', '', true);
end $$;
create function pg_temp._service() returns void language plpgsql as $$
begin
  perform pg_temp._root();
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  perform set_config('role', 'service_role', true);
end $$;
create function pg_temp._as(p_k text) returns void language plpgsql as $$
declare v_sid uuid;
begin
  perform pg_temp._root();
  select s.id into v_sid from auth.sessions s where s.user_id = pg_temp._id(p_k) order by s.created_at, s.id limit 1;
  if v_sid is null then
    v_sid := gen_random_uuid();
    insert into auth.sessions (id, user_id, created_at, updated_at) values (v_sid, pg_temp._id(p_k), now(), now());
  end if;
  insert into internal.verified_sessions (session_id, user_id, method) values (v_sid, pg_temp._id(p_k), 'code') on conflict (session_id) do nothing;
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp._id(p_k), 'role', 'authenticated', 'aal', 'aal1', 'session_id', v_sid)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp._fails(p_test text, p_sql text, p_state text) returns void language plpgsql as $$
begin
  execute p_sql;
  perform pg_temp._check(p_test, false, 'no error');
exception when others then
  perform pg_temp._check(p_test, sqlstate = p_state or sqlerrm like p_state || '%', sqlstate || ' ' || sqlerrm);
end $$;

-- ── fixtures: the assistant on, two branch units licensed, a reception user of Shafa Road, an admin and a viewer ──
alter table public.settings disable trigger user;
update public.settings set value = 'true' where key in ('hub_inbox_on', 'hub_assistant_on', 'hub_handoff_email');
update public.settings set value = '20' where key = 'hub_budget_daily_usd';
update public.settings set value = '200' where key = 'hub_budget_monthly_usd';
alter table public.settings enable trigger user;
alter table public.hub_units disable trigger user;
update public.hub_units set assistant_mode = 'licensed' where key in ('airport-road', 'shafa-road');
alter table public.hub_units enable trigger user;
update public.hub_channels set sending_enabled = true, verified_at = now() where provider <> 'meta';
update public.hub_conversations set state = 'closed', closed_at = now() where state <> 'closed';
insert into _ids values ('admin', gen_random_uuid()), ('rec', gen_random_uuid()), ('viewer', gen_random_uuid());
insert into auth.users (id, email, aud, role) select id, k || '@sql-queue.qa.invalid', 'authenticated', 'authenticated' from _ids where k in ('admin', 'rec', 'viewer');
insert into public.staff (user_id, full_name, role, branch, active) values (pg_temp._id('admin'), 'QA queue admin', 'admin', null, true),
  (pg_temp._id('rec'), 'QA queue reception', 'reception', 'shafa-road', true), (pg_temp._id('viewer'), 'QA queue viewer', 'management', null, true);
update public.staff_permissions set level = 'view' where user_id = pg_temp._id('viewer') and section = 'inbox';
insert into _ids select 'unit', id from public.hub_units where key = 'shafa-road';
insert into _ids select 'ch', c.id from public.hub_channels c where c.unit_id = pg_temp._id('unit') order by c.created_at limit 1;
insert into public.hub_unit_members (unit_id, staff_id) select pg_temp._id('unit'), id from _ids where k in ('admin', 'rec', 'viewer') on conflict do nothing;
update public.booking_notification_recipients set active = false where scope in ('branch', 'hub_escalation') and active;
insert into public.booking_notification_recipients (scope, branch_slug, email, active) values ('branch', 'shafa-road', 'queue-branch@sql.qa.invalid', true);

-- a conversation with the team: p_age = when the guest's last message came; p_win = is its 24-hour window open
create function pg_temp._conv(p_k text, p_phone text, p_reason text, p_age interval default interval '40 minutes', p_owner text default null) returns void language plpgsql as $$
declare g uuid; c uuid; h uuid;
begin
  insert into public.guest_profiles (phone, is_test) values (p_phone, false) returning id into g;
  insert into public.hub_conversations (unit_id, channel_id, guest_profile_id, state, state_before_human, human_reason, owner_kind, is_test, created_at, state_changed_at, last_guest_at, window_expires_at)
  values (pg_temp._id('unit'), pg_temp._id('ch'), g, 'quoted', 'quoted', null, 'assistant', false, now() - p_age - interval '10 minutes', now() - p_age, now() - p_age, now() - p_age + interval '24 hours') returning id into c;
  update public.hub_conversations set state = 'human', human_reason = p_reason, owner_kind = p_owner, state_changed_at = now() - p_age + interval '1 minute' where id = c;
  update public.hub_conversations set waiting_since = now() - p_age, last_staff_at = case when p_owner is not null then now() - p_age - interval '5 minutes' end where id = c;
  insert into _ids values (p_k, c), (p_k || '_g', g);
  select handoff_id into h from public.hub_conversations where id = c;
  if h is not null then
    update public.hub_handoffs set created_at = now() - p_age where id = h;
    insert into _ids values (p_k || '_h', h);
  end if;
end $$;
-- a message, p_age ago; p_actions = the decision of the turn that wrote it (or that answered it, for a guest's)
create function pg_temp._msg(p_conv text, p_dir text, p_author text, p_body text, p_age interval, p_payload jsonb default '{}'::jsonb, p_actions jsonb default null, p_kind text default 'text') returns uuid language plpgsql as $$
declare m uuid; t uuid;
begin
  insert into public.hub_messages (conversation_id, channel_id, direction, author, kind, body, payload, idempotency_key, status, sent_at, created_at, is_test)
  values (pg_temp._id(p_conv), pg_temp._id('ch'), p_dir, p_author, p_kind, p_body, p_payload, 'qaq:' || gen_random_uuid(), case when p_dir = 'in' then 'received' else 'sent' end, now() - p_age, now() - p_age, false)
  returning id into m;
  if p_actions is not null then
    insert into public.hub_turns (conversation_id, unit_id, inbound_message_ids, first_inbound_id, status, kind, mode, decision, due_at, finished_at)
    values (pg_temp._id(p_conv), pg_temp._id('unit'), case when p_dir = 'in' then array[m] else '{}'::uuid[] end, m, 'done', 'reply', 'live', jsonb_build_object('actions', p_actions), now() - p_age, now() - p_age)
    returning id into t;
    if p_dir = 'out' then update public.hub_messages set turn_id = t where id = m; end if;
  end if;
  return m;
end $$;
create function pg_temp._verdict(p_k text, p_now timestamptz default now()) returns text language sql stable as $$
  select internal.hub_wait_verdict(c, p_now) from public.hub_conversations c where c.id = pg_temp._id(p_k)
$$;
create function pg_temp._is(p_test text, p_k text, p_want text) returns void language sql as $$ select pg_temp._check(p_test, pg_temp._verdict(p_k) = p_want, pg_temp._verdict(p_k)) $$;

-- ══ W — the words ══
select pg_temp._check('W1 acknowledgments', bool_and(internal.hub_ack_text(x)), string_agg(x, ' | ') filter (where not internal.hub_ack_text(x))) from unnest(array[
  'ok', 'okk', 'Okkk', 'OK 👍', 'تمام', 'طيب', 'شكرًا', 'شكرا لك', 'الله يسلمك', '🙏', '👍', 'ان شاءالله', 'إن شاء الله', 'انشاءالله', 'Shukran & *Wa-iyyaakum*', 'Okey thank you',
  'Thank you so much', 'يعطيك العافية', 'الله يعطيكم العافية', 'جزاك الله خيرًا', 'تم التوقيع', 'أبشر', 'ما قصرتوا', 'مشكور يا الغالي', 'terima kasih banyak', 'الحمدلله', 'InshaAllah', 'أوك', 'مع السلامة']) x;
select pg_temp._check('W2 never one: a question, a number, «نعم», a greeting, a request after the thank-you', not bool_or(internal.hub_ack_text(x)), string_agg(x, ' | ') filter (where internal.hub_ack_text(x))) from unnest(array[
  'نعم', 'لا', 'تمام بس متى الدخول', 'شكرا، كم السعر؟', 'ok?', 'طيب 2', 'الفاتورة', 'شكرا وابغى فاتورة', 'yes', 'دقيقة', 'السلام عليكم', '؟؟', 'تم التحويل وين الفاتورة', 'اليوم فقط', '', 'وصلت',
  'thank you can I have the invoice', 'تمام ارسل الموقع']) x;
select pg_temp._check('W3 a greeting or a nudge alone', bool_and(internal.hub_nudge_text(x))) from unnest(array['السلام عليكم', 'السلام عليكم ورحمة الله وبركاته', '؟؟', 'Hello', 'الو', 'Assalamu alaikum']) x;
select pg_temp._check('W4 a greeting with a question is a question', not bool_or(internal.hub_nudge_text(x))) from unnest(array['السلام عليكم كم السعر', 'hello price', 'تمام']) x;

-- ══ V — the verdicts ══
select pg_temp._conv('open', '+15550910001', 'no_source');
select pg_temp._msg('open', 'in', 'guest', 'نص تجريبي: سؤال بلا مصدر', interval '40 minutes');
select pg_temp._msg('open', 'out', 'assistant', 'سيكمل معك الفريق', interval '39 minutes', '{"notice": true}', '["handoff"]');
select pg_temp._is('V1 a request handed off and nobody answered → it waits', 'open', 'open');
select pg_temp._msg('open', 'in', 'guest', 'تمام', interval '38 minutes', '{}', '["noop"]');
select pg_temp._is('V2 … «تمام» after the hand-off line answers nothing: it still waits', 'open', 'open');
select pg_temp._msg('open', 'in', 'guest', '؟؟', interval '37 minutes');
select pg_temp._is('V3 … «؟؟» neither', 'open', 'open');

select pg_temp._conv('b1', '+15550910002', 'no_source');
select pg_temp._msg('b1', 'in', 'guest', 'سؤال أول', interval '60 minutes');
select pg_temp._msg('b1', 'out', 'assistant', 'سيكمل معك الفريق', interval '59 minutes', '{"notice": true}', '["handoff"]');
select pg_temp._msg('b1', 'in', 'guest', 'كم سعر الغرفة؟', interval '40 minutes');
select pg_temp._msg('b1', 'out', 'assistant', 'بطاقات الغرف', interval '39 minutes', '{}', '["send_room_cards"]');
select pg_temp._is('V4 B1 the assistant went on and quoted → not waiting', 'b1', 'assistant_served');
select pg_temp._conv('b1p', '+15550910003', 'complaint');
select pg_temp._msg('b1p', 'in', 'guest', 'شكوى تجريبية', interval '60 minutes');
select pg_temp._msg('b1p', 'out', 'assistant', 'سيكمل معك الفريق', interval '59 minutes', '{"notice": true}', '["handoff"]');
select pg_temp._msg('b1p', 'in', 'guest', 'ما كلمة مرور الواي فاي؟', interval '40 minutes');
select pg_temp._msg('b1p', 'out', 'assistant', 'الإجابة', interval '39 minutes', '{}', '["answer"]');
select pg_temp._is('V5 a complaint keeps waiting after another question was answered', 'b1p', 'open');
select pg_temp._conv('b1m', '+15550910004', 'no_source');
select pg_temp._msg('b1m', 'in', 'guest', 'سؤالان', interval '40 minutes');
select pg_temp._msg('b1m', 'out', 'assistant', 'الإجابة، والباقي مع الفريق', interval '39 minutes', '{"handoff": true}', '["answer", "handoff"]');
select pg_temp._is('V6 an answer merged with the hand-off line is no completed answer', 'b1m', 'open');
select pg_temp._conv('b1t', '+15550910005', 'no_source');
select pg_temp._msg('b1t', 'in', 'guest', 'سؤال', interval '40 minutes');
select pg_temp._msg('b1t', 'out', 'assistant', 'إجابة', interval '39 minutes', '{}', '["answer"]');
select pg_temp._msg('b1t', 'out', 'assistant', 'ما زال طلبك مع الفريق', interval '20 minutes', '{}', '["team_ack"]');
select pg_temp._is('V7 a later «ما زال طلبك مع الفريق» line: it waits', 'b1t', 'open');

select pg_temp._conv('b2', '+15550910006', 'phone_reply', interval '40 minutes', 'phone');
select pg_temp._msg('b2', 'in', 'guest', 'أبغى مناشف', interval '60 minutes');
select pg_temp._msg('b2', 'out', 'phone', 'حاضر', interval '50 minutes');
select pg_temp._msg('b2', 'in', 'guest', 'الله يسلمك 🙏', interval '40 minutes');
select pg_temp._is('V8 B2 the team replied from the phone, then an acknowledgment', 'b2', 'staff_replied');
select pg_temp._conv('b2q', '+15550910007', 'phone_reply', interval '40 minutes', 'phone');
select pg_temp._msg('b2q', 'out', 'phone', 'حاضر', interval '50 minutes');
select pg_temp._msg('b2q', 'in', 'guest', 'شكرا، ومتى الفطور؟', interval '40 minutes');
select pg_temp._is('V9 … a question after the reply waits', 'b2q', 'open');
select pg_temp._conv('b2g', '+15550910008', 'phone_reply', interval '40 minutes', 'phone');
select pg_temp._msg('b2g', 'out', 'phone', 'حاضر', interval '50 minutes');
select pg_temp._msg('b2g', 'in', 'guest', 'السلام عليكم', interval '40 minutes');
select pg_temp._is('V10 … a new greeting waits for a reply', 'b2g', 'open');

select pg_temp._conv('b3', '+15550910009', 'typed_booking');
select pg_temp._msg('b3', 'in', 'guest', 'تفاصيل حجز مكتوبة', interval '40 minutes');
select pg_temp._is('V11 B3 a typed booking request not completed → «متابعة»', 'b3', 'lead');

select pg_temp._conv('b4', '+15550910010', 'phone_reply', interval '40 minutes', 'phone');
select pg_temp._msg('b4', 'in', 'guest', 'سأغادر في موعدي', interval '40 minutes', '{"button_id": "hubo:leave:x"}', null, 'button_reply');
select pg_temp._msg('b4', 'out', 'assistant', 'شكرًا لإقامتك', interval '39 minutes', '{"departure": "leave"}');
select pg_temp._is('V12 B4 a finished departure', 'b4', 'stay_done');
select pg_temp._conv('b4i', '+15550910011', 'invoice');
select pg_temp._msg('b4i', 'in', 'guest', 'أحتاج الفاتورة', interval '50 minutes');
select pg_temp._msg('b4i', 'in', 'guest', 'سأغادر في موعدي', interval '40 minutes', '{"button_id": "hubo:leave:x"}', null, 'button_reply');
select pg_temp._msg('b4i', 'out', 'assistant', 'شكرًا لإقامتك', interval '39 minutes', '{"departure": "leave"}');
select pg_temp._is('V13 … but the invoice is still owed', 'b4i', 'open');

select pg_temp._conv('b5', '+15550910012', 'phone_reply', interval '40 minutes', 'phone');
select pg_temp._msg('b5', 'out', 'phone', 'لتوقيع العقد https://sign.nazeel.net/x', interval '50 minutes');
select pg_temp._msg('b5', 'in', 'guest', 'تم التوقيع', interval '40 minutes');
select pg_temp._is('V14 B5 only Nazeel''s automatic link and «تم التوقيع»', 'b5', 'phone_auto');
select pg_temp._conv('b5q', '+15550910013', 'no_source');
select pg_temp._msg('b5q', 'in', 'guest', 'سؤال حقيقي', interval '50 minutes');
select pg_temp._msg('b5q', 'out', 'phone_auto', 'لتوقيع العقد https://sign.nazeel.net/x', interval '40 minutes');
select pg_temp._is('V15 … the link is no reply to a question', 'b5q', 'open');

select pg_temp._conv('b7', '+15550910014', 'extension', interval '30 hours');
select pg_temp._msg('b7', 'in', 'guest', 'أرغب في التمديد', interval '30 hours');
select pg_temp._is('V16 B7 an extension, the day after', 'b7', 'in_stay');
select pg_temp._check('V17 … not on the day itself', pg_temp._verdict('b7', now() - interval '29 hours 59 minutes') = 'open'
  or ((now() - interval '30 hours') at time zone 'Asia/Riyadh')::date <> ((now() - interval '29 hours 59 minutes') at time zone 'Asia/Riyadh')::date, pg_temp._verdict('b7', now() - interval '29 hours 59 minutes'));

select pg_temp._conv('b8', '+15550910015', 'no_source', interval '50 hours');
select pg_temp._msg('b8', 'in', 'guest', 'سؤال قديم', interval '50 hours');
select pg_temp._is('V18 B8 48 hours without a guest message and the window closed', 'b8', 'stale');
select pg_temp._check('V19 … 47 hours: not stale yet — the window is closed, so «لم يُرد عليها»', pg_temp._verdict('b8', now() - interval '3 hours') = 'unanswered', pg_temp._verdict('b8', now() - interval '3 hours'));
select pg_temp._check('V19c … 20 hours: the window is open, it waits', pg_temp._verdict('b8', now() - interval '30 hours') = 'open', pg_temp._verdict('b8', now() - interval '30 hours'));
-- what only a person settles is never released by age (Ahmed, 1 Jan 2027)
select pg_temp._conv('pold', '+15550910090', 'payment', interval '60 hours');
select pg_temp._msg('pold', 'in', 'guest', 'حوّلت المبلغ، هل وصل؟', interval '60 hours');
select pg_temp._is('V19a a payment of 60 hours ago, the window closed: «لم يُرد عليها», never stale', 'pold', 'unanswered');
select pg_temp._conv('pext', '+15550910091', 'booking_change', interval '60 hours');
select pg_temp._msg('pext', 'in', 'guest', 'أرغب في تعديل حجزي وتمديده', interval '60 hours');
update public.hub_conversations set tags = array['تمديد'] where id = pg_temp._id('pext');
select pg_temp._is('V19b … nor closed by the end of its day', 'pext', 'unanswered');
select pg_temp._conv('chat', '+15550910016', 'human_request', interval '40 minutes', 'phone');
select pg_temp._msg('chat', 'out', 'phone', 'أهلًا', interval '50 minutes');
select pg_temp._msg('chat', 'in', 'guest', 'الجو جميل عندكم اليوم', interval '40 minutes', '{}', '["chat"]');
select pg_temp._is('V20 small talk the assistant answered asks for nothing', 'chat', 'staff_replied');

-- ══ N — no new wait ══
create function pg_temp._in(p_phone text, p_body text, p_kind text default 'text') returns jsonb language sql as $$
  select public.hub_ingest_inbound(jsonb_build_object('channel', (select address from public.hub_channels where id = pg_temp._id('ch')), 'phone', p_phone, 'provider_id', 'wamid.q.' || gen_random_uuid(),
    'sent_at', now(), 'kind', p_kind, 'body', p_body, 'profile_name', 'QA'))
$$;
select pg_temp._conv('n1', '+15550910020', 'phone_reply', interval '40 minutes', 'phone');
update public.hub_conversations set waiting_since = null where id = pg_temp._id('n1');
select pg_temp._service();
select pg_temp._in('+15550910020', 'okk');
select pg_temp._in('+15550910020', null, 'reaction');
select pg_temp._root();
select pg_temp._check('N1 «okk» and a reaction after the team''s reply open no wait', (select waiting_since is null and last_guest_at > now() - interval '1 minute' from public.hub_conversations where id = pg_temp._id('n1')));
select pg_temp._service();
select pg_temp._in('+15550910020', 'طيب والفاتورة؟');
select pg_temp._root();
select pg_temp._check('N2 a request does', (select waiting_since is not null from public.hub_conversations where id = pg_temp._id('n1')));
select pg_temp._service();
select pg_temp._in('+15550910020', 'شكرا');
select pg_temp._root();
select pg_temp._check('N3 «شكرا» after it does not end it', (select waiting_since is not null from public.hub_conversations where id = pg_temp._id('n1')));
update public.hub_conversations set state = 'closed', closed_at = now() where id = pg_temp._id('n1');

-- ══ A — the alerts ══
select pg_temp._service();
select pg_temp._save('esc', public.hub_escalations_claim(now(), 100));
select pg_temp._root();
select pg_temp._check('A1 the waiting email: every conversation that waits, none of the others',
  (select bool_and(exists (select 1 from jsonb_array_elements(pg_temp._j('esc')) x where x ->> 'id' = pg_temp._id(k)::text)) from unnest(array['open', 'b1p', 'b1m', 'b1t', 'b2q', 'b2g', 'b4i', 'b5q']) k)
  and not exists (select 1 from jsonb_array_elements(pg_temp._j('esc')) x join _ids i on i.id::text = x ->> 'id' where i.k in ('b1', 'b2', 'b3', 'b4', 'b5', 'b7', 'b8', 'chat')),
  (select string_agg(i.k, ' ' order by i.k) from jsonb_array_elements(pg_temp._j('esc')) x join _ids i on i.id::text = x ->> 'id'));
-- the wait is set again for the same hand-off: no second email; after a colleague replied: one
update public.hub_conversations set waiting_since = null where id = pg_temp._id('open');
update public.hub_conversations set waiting_since = now() - interval '35 minutes' where id = pg_temp._id('open');
select pg_temp._service();
select pg_temp._save('esc2', public.hub_escalations_claim(now(), 100));
select pg_temp._root();
select pg_temp._check('A2 one email per hand-off', not exists (select 1 from jsonb_array_elements(pg_temp._j('esc2')) x where x ->> 'id' = pg_temp._id('open')::text)
  and (select escalated_at is not null from public.hub_conversations where id = pg_temp._id('open')));
select pg_temp._save('un', (select public.hub_handoffs_unanswered_claim(now())));
select pg_temp._check('A3 «تحويل بلا رد» only for who waits',
  exists (select 1 from public.hub_alerts a where a.kind = 'handoff_unanswered' and a.payload ->> 'conversation_id' = pg_temp._id('open')::text)
  and not exists (select 1 from public.hub_alerts a join _ids i on i.id::text = a.payload ->> 'conversation_id' where a.kind = 'handoff_unanswered' and i.k in ('b1', 'b3', 'b7', 'b8')));
select pg_temp._check('A4 no managers'' escalation for a hand-off that waits no more', internal.hub_handoff_queue(pg_temp._id('b1_h'), 'escalation', now()) = 0
  and (select escalated_at is null from public.hub_handoffs where id = pg_temp._id('b1_h')));

-- ══ C — the clean-up ══
create temp table _before as select id, state, waiting_since, handoff_id from public.hub_conversations;
select pg_temp._service();
select public.hub_inbox_tick(now());
select pg_temp._root();
select pg_temp._check('C1 before the clean-up nothing settles by itself', not internal.hub_queue_on()
  and not exists (select 1 from public.hub_conversations c join _before b on b.id = c.id join _ids i on i.id = c.id where c.state is distinct from b.state or c.waiting_since is distinct from b.waiting_since));
select pg_temp._save('dry', internal.hub_queue_cleanup(false));
select pg_temp._check('C2 the dry run counts each rule and changes nothing', pg_temp._j('dry') -> 'counts' ->> 'B1_settled' = '1' and pg_temp._j('dry') -> 'counts' ->> 'B2_settled' = '2'
  and pg_temp._j('dry') -> 'counts' ->> 'B3_closed' is null and pg_temp._j('dry') -> 'counts' ->> 'B4_settled' = '1' and pg_temp._j('dry') -> 'counts' ->> 'B5_settled' = '1'
  and pg_temp._j('dry') -> 'counts' ->> 'B7_kept' = '1' and pg_temp._j('dry') -> 'counts' ->> 'B8_closed' = '1' and pg_temp._j('dry') -> 'counts' ->> 'waiting_kept' = '8'
  and pg_temp._j('dry') -> 'counts' ->> 'U_payment_moved' = '1' and pg_temp._j('dry') -> 'counts' ->> 'U_change_moved' = '1'
  and not exists (select 1 from public.hub_conversations c join _before b on b.id = c.id where c.state is distinct from b.state or c.waiting_since is distinct from b.waiting_since), pg_temp._j('dry')::text);
-- a small page first: it says there is more, and the rules stay off
select pg_temp._save('c1', internal.hub_queue_cleanup(true, 1));
select pg_temp._check('C3 by pages: the rules start only after the last one', (pg_temp._j('c1') ->> 'more')::boolean and not internal.hub_queue_on(), pg_temp._j('c1')::text);
select pg_temp._save('c2', internal.hub_queue_cleanup(true, 200, (pg_temp._j('c1') ->> 'batch_id')::uuid));
select pg_temp._check('C4 the last page switches the rules on', not (pg_temp._j('c2') ->> 'more')::boolean and internal.hub_queue_on(), pg_temp._j('c2')::text);
select pg_temp._check('C5 who waits stays as it was', not exists (select 1 from public.hub_conversations c join _before b on b.id = c.id join _ids i on i.id = c.id
  where i.k in ('open', 'b1p', 'b1m', 'b1t', 'b2q', 'b2g', 'b4i', 'b5q', 'b7') and (c.state is distinct from b.state or c.waiting_since is distinct from b.waiting_since or c.handoff_id is distinct from b.handoff_id)));
select pg_temp._check('C6 a closed window → closed as «إغلاق المحادثة» does, with its reason, and audited', (select c.state = 'closed' and c.closed_by is null and c.waiting_since is null from public.hub_conversations c where c.id = pg_temp._id('b8'))
  and exists (select 1 from public.hub_conversation_events e where e.conversation_id = pg_temp._id('b8') and e.kind = 'close' and e.reason = 'stale_cleanup')
  and exists (select 1 from public.audit_log a where a.entity = 'hub_conversation' and a.entity_id = pg_temp._id('b8')::text and a.batch_id = (pg_temp._j('c1') ->> 'batch_id')::uuid and a.new ->> 'rule' = 'B8'));
select pg_temp._check('C7 an open window → out of the queue, not closed: back to the assistant where it stood',
  (select c.state = 'quoted' or c.state = 'inquiry' from public.hub_conversations c where c.id = pg_temp._id('b1')) and (select c.waiting_since is null and c.owner_kind = 'assistant' from public.hub_conversations c where c.id = pg_temp._id('b1'))
  and (select c.state = 'human' and c.waiting_since is null and c.owner_kind = 'phone' from public.hub_conversations c where c.id = pg_temp._id('b2')));
select pg_temp._check('C8 nothing was sent or queued', not exists (select 1 from public.hub_messages m where m.status in ('queued', 'pending')));
select pg_temp._save('rev', public.hub_close_backfill_revert((pg_temp._j('c1') ->> 'batch_id')::uuid));
select pg_temp._check('C9 the batch can be undone', (pg_temp._j('rev') ->> 'restored')::int = 1 and (select state = 'human' and waiting_since is not null from public.hub_conversations where id = pg_temp._id('b8')), pg_temp._j('rev')::text);

-- ══ T — every 2 minutes ══
select pg_temp._service();
select pg_temp._save('tick', public.hub_inbox_tick(now()));
select pg_temp._root();
select pg_temp._check('T1 a stale one closes with its reason («لم يُرد عليها»)', exists (select 1 from public.hub_conversation_events e where e.conversation_id = pg_temp._id('b8') and e.kind = 'close' and e.reason = 'stale')
  and (select state = 'closed' from public.hub_conversations where id = pg_temp._id('b8')), pg_temp._j('tick')::text);
select pg_temp._check('T2 an extension of yesterday closes «عولج خارج اللوحة»', exists (select 1 from public.hub_conversation_events e where e.conversation_id = pg_temp._id('b7') and e.kind = 'close' and e.reason = 'handled_outside'));
select pg_temp._check('T3 who waits still waits', (select bool_and(c.state = 'human' and c.waiting_since is not null) from public.hub_conversations c join _ids i on i.id = c.id where i.k in ('open', 'b1p', 'b1m', 'b1t', 'b2q', 'b2g', 'b4i', 'b5q')));
select pg_temp._conv('t4', '+15550910021', 'no_source');
select pg_temp._msg('t4', 'in', 'guest', 'سؤال', interval '5 minutes');
select pg_temp._msg('t4', 'out', 'assistant', 'إجابة', interval '4 minutes', '{}', '["answer"]');
insert into public.hub_turns (conversation_id, unit_id, inbound_message_ids, first_inbound_id, status, kind) values (pg_temp._id('t4'), pg_temp._id('unit'), '{}', gen_random_uuid(), 'pending', 'reply');
select pg_temp._service();
select public.hub_inbox_tick(now());
select pg_temp._root();
select pg_temp._check('T4 never while a reply is being written', (select state = 'human' from public.hub_conversations where id = pg_temp._id('t4')));
update public.hub_turns set status = 'done' where conversation_id = pg_temp._id('t4') and status = 'pending';
select pg_temp._service();
select public.hub_inbox_tick(now());
select pg_temp._root();
select pg_temp._check('T5 … then the hand-off is cleared and its alerts are done', (select state <> 'human' and handoff_id is null and waiting_since is null from public.hub_conversations where id = pg_temp._id('t4'))
  and (select closed_at is not null from public.hub_handoffs where id = pg_temp._id('t4_h'))
  and exists (select 1 from public.hub_conversation_events e where e.conversation_id = pg_temp._id('t4') and e.kind = 'resume' and e.reason = 'assistant_served'));
select pg_temp._conv('t6', '+15550910022', 'assistant_off', interval '60 hours');
update public.hub_conversations set send_failed_at = now() - interval '60 hours' where id = pg_temp._id('t6');
select pg_temp._service();
select public.hub_inbox_tick(now());
select pg_temp._root();
select pg_temp._check('T6 a send that failed 60 hours ago is stale too', (select state = 'closed' from public.hub_conversations where id = pg_temp._id('t6')));

-- ══ L — «متابعة» ══
create function pg_temp._lead(p_k text, p_phone text, p_in text, p_quiet interval) returns void language plpgsql as $$
declare g uuid; c uuid;
begin
  insert into public.guest_profiles (phone, is_test) values (p_phone, false) returning id into g;
  insert into public.hub_conversations (unit_id, channel_id, guest_profile_id, state, is_test, created_at, last_guest_at, last_assistant_at, window_expires_at)
  values (pg_temp._id('unit'), pg_temp._id('ch'), g, 'quoted', false, now() - p_quiet - interval '5 minutes', now() - p_quiet, now() - p_quiet, now() - p_quiet + interval '24 hours') returning id into c;
  insert into public.hub_drafts (conversation_id, kind, status, sim, version, fields, is_test)
  values (c, 'stay', 'open', false, 2, jsonb_build_object('_typed', true, 'branch', 'shafa-road', 'check_in', p_in, 'check_out', '2099-12-31', 'adults', 2), false);
  insert into _ids values (p_k, c), (p_k || '_g', g);
end $$;
select pg_temp._lead('l1', '+15550910030', '2099-12-08', interval '40 minutes');
select pg_temp._lead('l2', '+15550910031', '2020-01-01', interval '40 minutes');
create temp table _h0 as select count(*) n from public.hub_handoffs;
select pg_temp._service();
select pg_temp._save('lt', public.hub_inbox_tick(now()));
select pg_temp._root();
select pg_temp._check('L1 a typed request not completed: «متابعة», still the assistant''s, nobody waits, no hand-off', (select c.state = 'quoted' and c.lead_since is not null and c.lead_until = c.window_expires_at
  and c.waiting_since is null and not internal.hub_is_waiting(c) from public.hub_conversations c where c.id = pg_temp._id('l1')) and (select count(*) from public.hub_handoffs) = (select n from _h0));
select pg_temp._check('L2 never when the day of arrival has passed', (select lead_since is null from public.hub_conversations where id = pg_temp._id('l2')));
select pg_temp._as('rec');
select pg_temp._save('ltab', public.hub_inbox_list('{"tab": "leads"}'::jsonb));
select pg_temp._root();
select pg_temp._check('L3 the tab lists it with its end', (pg_temp._j('ltab') -> 'counts' ->> 'leads')::int = 1 and pg_temp._j('ltab') -> 'rows' -> 0 ->> 'id' = pg_temp._id('l1')::text and pg_temp._j('ltab') -> 'rows' -> 0 ->> 'lead_until' is not null);
select pg_temp._service();
select public.hub_inbox_tick(now());
select public.hub_inbox_tick(now() + interval '25 hours');
select pg_temp._root();
select pg_temp._check('L4 over with the window; one note whatever the ticks', (select lead_since is null from public.hub_conversations where id = pg_temp._id('l1'))
  and (select count(*) from public.hub_messages where conversation_id = pg_temp._id('l1') and kind = 'note') = 1);
select pg_temp._lead('l5', '+15550910032', '2099-12-08', interval '40 minutes');
select pg_temp._service();
select public.hub_inbox_tick(now());
select pg_temp._in('+15550910032', 'رجعت لكم');
select pg_temp._root();
select pg_temp._check('L5 the guest''s next message takes it off the list', (select lead_since is null and state = 'quoted' from public.hub_conversations where id = pg_temp._id('l5')));
-- one of before (handed off as typed_booking), its window open
select pg_temp._lead('l6', '+15550910033', '2099-12-08', interval '40 minutes');
update public.hub_conversations set state = 'human', state_before_human = 'quoted', human_reason = 'typed_booking', owner_kind = null, state_changed_at = now() where id = pg_temp._id('l6');
update public.hub_conversations set waiting_since = now() where id = pg_temp._id('l6');
select pg_temp._msg('l6', 'in', 'guest', 'تفاصيل حجز', interval '40 minutes');
select pg_temp._service();
select public.hub_inbox_tick(now());
select pg_temp._root();
select pg_temp._check('L6 a lead handed off before this moves from the queue to «متابعة»', (select state = 'quoted' and lead_since is not null and waiting_since is null from public.hub_conversations where id = pg_temp._id('l6')));

-- ══ R — reopening ══
select pg_temp._as('rec');
select public.hub_close(pg_temp._id('open'));
select pg_temp._root();
create temp table _sends as select count(*) n from public.hub_staff_sends;
select pg_temp._as('rec');
select pg_temp._save('th', public.hub_thread(pg_temp._id('open')));
select pg_temp._save('re', public.hub_reopen(pg_temp._id('open')));
select pg_temp._root();
select pg_temp._check('R1 reopened where it was: with the team, waiting since the same time, the same hand-off',
  (pg_temp._j('th') -> 'conversation' ->> 'can_reopen')::boolean and (pg_temp._j('re') ->> 'changed')::boolean
  and (select c.state = 'human' and c.human_reason = 'no_source' and c.waiting_since is not null and c.handoff_id = pg_temp._id('open_h') and c.closed_at is null and c.reopened_by = pg_temp._id('rec') from public.hub_conversations c where c.id = pg_temp._id('open'))
  and (select closed_at is null from public.hub_handoffs where id = pg_temp._id('open_h')), pg_temp._j('re')::text);
select pg_temp._check('R2 nothing to the guest, no staff alert, no waiting email', (select count(*) from public.hub_staff_sends) = (select n from _sends) and not exists (select 1 from public.hub_messages where status = 'queued')
  and (select escalated_at is not null from public.hub_conversations where id = pg_temp._id('open')));
select pg_temp._check('R3 in the timeline and in «السجل»', exists (select 1 from public.hub_conversation_events e where e.conversation_id = pg_temp._id('open') and e.reason = 'reopen' and e.actor_staff_id = pg_temp._id('rec'))
  and exists (select 1 from public.audit_log a where a.entity_id = pg_temp._id('open')::text and a.actor_id = pg_temp._id('rec') and a.new ->> 'reason' = 'reopen'));
select pg_temp._service();
select public.hub_inbox_tick(now());
select pg_temp._root();
select pg_temp._check('R4 the next tick leaves it', (select state = 'human' and waiting_since is not null from public.hub_conversations where id = pg_temp._id('open')));
-- closed before the snapshot existed (b2q: the guest's question after the phone's reply)
select pg_temp._as('rec');
select public.hub_close(pg_temp._id('b2q'));
select pg_temp._root();
update public.hub_conversations set closed_from = null where id = pg_temp._id('b2q');
select internal.hub_reopen_core(pg_temp._id('b2q'), null);
select pg_temp._check('R5 one closed before this existed: its state from the closing, the wait from the unanswered message', (select state = 'human' and waiting_since is not null from public.hub_conversations where id = pg_temp._id('b2q')));
select pg_temp._as('rec');
select public.hub_close(pg_temp._id('b2g'));
select pg_temp._service();
select pg_temp._in('+15550910008', 'سؤال جديد');
select pg_temp._as('rec');
select pg_temp._save('th2', public.hub_thread(pg_temp._id('b2g')));
select pg_temp._fails('R6 refused while a newer conversation of the guest is open', format('select public.hub_reopen(%L)', pg_temp._id('b2g')), 'hub_reopen_newer');
select pg_temp._check('R7 … and the button is not offered', not (pg_temp._j('th2') -> 'conversation' ->> 'can_reopen')::boolean);
select pg_temp._as('viewer');
select pg_temp._fails('R8 a viewer cannot reopen', format('select public.hub_reopen(%L)', pg_temp._id('b2g')), '42501');

-- ══ I — «رقم داخلي» ══
select pg_temp._as('rec');
select pg_temp._save('in', public.hub_internal_number(pg_temp._id('b5q'), true));
select pg_temp._root();
select pg_temp._check('I1 marked: the conversation closes, audited', (select state = 'closed' from public.hub_conversations where id = pg_temp._id('b5q'))
  and (select hub_internal_at is not null and hub_internal_by = pg_temp._id('rec') from public.guest_profiles where id = pg_temp._id('b5q_g'))
  and exists (select 1 from public.audit_log a where a.batch_id = (pg_temp._j('in') ->> 'batch_id')::uuid and a.entity = 'guest_profiles'));
select pg_temp._service();
select pg_temp._save('in2', pg_temp._in('+15550910013', 'يا جماعة وين التقرير؟'));
select pg_temp._save('in3', public.hub_turn_queue((pg_temp._j('in2') ->> 'conversation_id')::uuid, (pg_temp._j('in2') ->> 'message_id')::uuid));
select pg_temp._root();
select pg_temp._check('I2 the next message is stored, nobody waits, the assistant does not answer', (pg_temp._j('in2') ->> 'stored')::boolean and pg_temp._j('in3') ->> 'reason' = 'internal'
  and (select not internal.hub_is_waiting(c) from public.hub_conversations c where c.id = (pg_temp._j('in2') ->> 'conversation_id')::uuid), pg_temp._j('in3')::text);
select pg_temp._check('I3 no marketing, reminder or review either', internal.hub_staff_excluded('+15550910013') and not internal.hub_staff_excluded('+15550910001'));
select pg_temp._as('rec');
select pg_temp._save('il', public.hub_inbox_list('{"tab": "all"}'::jsonb));
select pg_temp._save('il2', public.hub_inbox_list('{"tab": "all", "internal": true}'::jsonb));
select pg_temp._root();
select pg_temp._check('I4 out of the inbox, found under «أرقام داخلية»', not exists (select 1 from jsonb_array_elements(pg_temp._j('il') -> 'rows') x where x ->> 'id' = pg_temp._j('in2') ->> 'conversation_id')
  and exists (select 1 from jsonb_array_elements(pg_temp._j('il2') -> 'rows') x where x ->> 'id' = pg_temp._j('in2') ->> 'conversation_id' and (x ->> 'internal')::boolean));
select pg_temp._as('rec');
select public.hub_internal_number((pg_temp._j('in2') ->> 'conversation_id')::uuid, false);
select pg_temp._root();
select pg_temp._check('I5 «تراجع»: a guest again', not internal.hub_staff_excluded('+15550910013'));

-- ══ P — permissions and the report ══
select pg_temp._check('P1 the rules and the clean-up are the database''s own', not has_function_privilege('authenticated', 'internal.hub_queue_cleanup(boolean, integer, uuid, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'internal.hub_reopen_core(uuid, uuid)', 'execute') and not has_function_privilege('anon', 'public.hub_reopen(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.hub_internal_number(uuid, boolean)', 'execute'));
select pg_temp._as('admin');
select pg_temp._save('rep', public.report_hub('shafa-road', (now() at time zone 'Asia/Riyadh')::date, (now() at time zone 'Asia/Riyadh')::date));
select pg_temp._root();
select pg_temp._check('P2 «لم يُرد عليها» in «التقارير» and in the daily report: what closed stale, never the clean-up''s',
  (pg_temp._j('rep') -> 'units' -> 0 ->> 'no_reply')::int = 2 and (internal.hub_report_data((now() at time zone 'Asia/Riyadh')::date) -> 'branches' -> 'shafa-road' ->> 'no_reply')::int = 2,
  coalesce(pg_temp._j('rep') -> 'units' -> 0 ->> 'no_reply', 'null'));

-- ══ U — what can be answered now, and «لم يُرد عليها» (Ahmed, 1 Jan 2027, the follow-up) ══
select pg_temp._check('U1 greetings alone', bool_and(internal.hub_greeting_text(x)), string_agg(x, ' | ') filter (where not internal.hub_greeting_text(x)))
  from unnest(array['السلام عليكم', 'وعليكم السلام ورحمة الله وبركاته', 'مرحبا', 'مساء الخير', 'مسالخير', 'Hello', 'good morning', 'هلا والله']) x;
select pg_temp._check('U2 never one: «؟؟», a call, a request', not bool_or(internal.hub_greeting_text(x)), string_agg(x, ' | ') filter (where internal.hub_greeting_text(x)))
  from unnest(array['؟؟', 'الو', 'sir', 'السلام عليكم كم السعر', 'hello, towels please', 'تمام', '']) x;

select pg_temp._conv('u1', '+15550910101', 'staff_request', interval '30 hours');
select pg_temp._msg('u1', 'in', 'guest', 'أحتاج مناشف', interval '30 hours');
select pg_temp._is('U3 30 hours: nobody can answer in the chat → not waiting', 'u1', 'unanswered');
update public.hub_conversations set owner_kind = 'phone', last_staff_at = now() - interval '10 minutes' where id = pg_temp._id('u1');
select pg_temp._is('U4 … but the team is writing from the phone now → it waits', 'u1', 'open');
update public.hub_conversations set owner_kind = 'phone', last_staff_at = now() - interval '31 minutes' where id = pg_temp._id('u1');
select pg_temp._is('U5 … not half an hour after its last message', 'u1', 'unanswered');
update public.hub_conversations set owner_kind = null, last_staff_at = null where id = pg_temp._id('u1');

select pg_temp._conv('u2', '+15550910102', 'staff_request');
select pg_temp._msg('u2', 'in', 'guest', 'السلام عليكم', interval '40 minutes');
select pg_temp._msg('u2', 'out', 'assistant', 'وعليكم السلام، أهلًا بعودتك. سيكمل معك الفريق', interval '39 minutes', '{"notice": true}', '["handoff"]');
select pg_temp._is('U6 a greeting and our greeting, no request: not waiting, whatever our line said of the team', 'u2', 'ack_only');
select pg_temp._msg('u2', 'in', 'guest', '؟؟', interval '20 minutes');
select pg_temp._is('U7 … «؟؟» after it waits', 'u2', 'open');
select pg_temp._conv('u3', '+15550910103', 'no_source');
select pg_temp._msg('u3', 'in', 'guest', 'متى الفطور؟', interval '60 minutes');
select pg_temp._msg('u3', 'out', 'assistant', 'الإجابة', interval '59 minutes', '{}', '["answer"]');
select pg_temp._msg('u3', 'in', 'guest', 'السلام عليكم', interval '40 minutes');
select pg_temp._msg('u3', 'out', 'assistant', 'وعليكم السلام. ما زال طلبك مع الفريق', interval '39 minutes', '{}', '["team_ack"]');
select pg_temp._is('U8 a greeting after a completed answer undoes nothing', 'u3', 'assistant_served');
select pg_temp._conv('u4', '+15550910104', 'staff_request');
select pg_temp._msg('u4', 'in', 'guest', 'أحتاج مناشف', interval '60 minutes');
select pg_temp._msg('u4', 'out', 'assistant', 'سيكمل معك الفريق', interval '59 minutes', '{"notice": true}', '["handoff"]');
select pg_temp._msg('u4', 'in', 'guest', 'السلام عليكم', interval '40 minutes');
select pg_temp._msg('u4', 'out', 'assistant', 'وعليكم السلام. ما زال طلبك مع الفريق', interval '39 minutes', '{}', '["team_ack"]');
select pg_temp._is('U9 a request nobody answered, then a greeting: it waits', 'u4', 'open');

-- Instagram and Messenger: seven days for a colleague («Human Agent»)
select pg_temp._conv('u5', '+15550910105', 'complaint', interval '30 hours');
select pg_temp._msg('u5', 'in', 'guest', 'شكوى تجريبية', interval '30 hours');
insert into public.hub_channels (unit_id, provider, kind, address, page_id) select u.id, 'meta', 'instagram', '17841400000000099', '100000000000099' from public.hub_units u
 where u.key = 'social' and not exists (select 1 from public.hub_channels ch where ch.provider = 'meta');
update public.hub_units u set meta_human_agent = true where u.id in (select ch.unit_id from public.hub_channels ch where ch.provider = 'meta');
select pg_temp._check('U10 on a Meta channel with «Human Agent» it can be answered for seven days, then not',
  (select internal.hub_actionable(x, now()) and not internal.hub_actionable(x, now() + interval '6 days')
     from (select c.* from public.hub_conversations c where c.id = pg_temp._id('u5')) y
     cross join lateral (select (jsonb_populate_record(null::public.hub_conversations, to_jsonb(y) || jsonb_build_object('channel_id', (select ch.id from public.hub_channels ch where ch.provider = 'meta' limit 1)))).*) x),
  (select count(*) from public.hub_channels ch where ch.provider = 'meta')::text);
select pg_temp._is('U11 … on WhatsApp 24 hours', 'u5', 'unanswered');

-- the one-time clean-up moved the two old ones: open, out of the queue, no alert
select pg_temp._check('U12 the clean-up keeps them open and marks them', (select bool_and(c.state = 'human' and c.unanswered_at is not null and c.unanswered_from is not null and c.waiting_since is null and not internal.hub_is_waiting(c))
  from public.hub_conversations c where c.id in (pg_temp._id('pold'), pg_temp._id('pext')))
  and (select count(*) from public.hub_conversation_events e where e.conversation_id in (pg_temp._id('pold'), pg_temp._id('pext')) and e.reason = 'window_closed_cleanup') = 2);
-- live: every 2 minutes
select pg_temp._conv('u6', '+15550910106', 'payment', interval '100 hours');
select pg_temp._msg('u6', 'in', 'guest', 'حوّلت المبلغ', interval '100 hours');
select pg_temp._service();
select public.hub_inbox_tick(now());
select public.hub_inbox_tick(now());
select pg_temp._save('uesc', public.hub_escalations_claim(now(), 100));
select pg_temp._root();
select pg_temp._check('U13 the window closes: moved once, open, never closed by the 72 hours', (select c.state = 'human' and c.unanswered_at is not null and c.waiting_since is null from public.hub_conversations c where c.id = pg_temp._id('u6'))
  and (select c.state = 'human' and c.unanswered_at is not null from public.hub_conversations c where c.id = pg_temp._id('u1'))
  and (select count(*) from public.hub_conversation_events e where e.conversation_id = pg_temp._id('u6') and e.reason = 'window_closed') = 1);
select pg_temp._check('U14 no waiting email for any of them, nothing sent', not exists (select 1 from jsonb_array_elements(pg_temp._j('uesc')) x join _ids i on i.id::text = x ->> 'id' where i.k in ('u1', 'u5', 'u6', 'pold', 'pext'))
  and not exists (select 1 from public.hub_messages where status = 'queued'));
select pg_temp._as('rec');
select pg_temp._save('utab', public.hub_inbox_list('{"tab": "unanswered"}'::jsonb));
select pg_temp._save('uwait', public.hub_inbox_list('{"tab": "waiting"}'::jsonb));
select pg_temp._save('uth', public.hub_thread(pg_temp._id('u6')));
select pg_temp._save('unow', public.hub_now('shafa-road'));
select pg_temp._root();
select pg_temp._check('U15 the tab lists them with what they are about, «بانتظار موظف» does not',
  (select count(*) from jsonb_array_elements(pg_temp._j('utab') -> 'rows') x join _ids i on i.id::text = x ->> 'id' where i.k in ('u1', 'u5', 'u6', 'pold', 'pext') and x ->> 'reason' is not null and x ->> 'unanswered_at' is not null) = 5
  and (pg_temp._j('utab') -> 'counts' ->> 'unanswered')::int = jsonb_array_length(pg_temp._j('utab') -> 'rows')
  and not exists (select 1 from jsonb_array_elements(pg_temp._j('uwait') -> 'rows') x join _ids i on i.id::text = x ->> 'id' where i.k in ('u1', 'u5', 'u6', 'pold', 'pext'))
  and (pg_temp._j('uwait') -> 'counts' ->> 'waiting')::int = (pg_temp._j('unow') -> 'units' -> 0 ->> 'waiting')::int, pg_temp._j('utab') ->> 'counts');
select pg_temp._check('U16 … and the thread offers «إعادة إلى القائمة»', (pg_temp._j('uth') -> 'conversation' ->> 'can_requeue')::boolean and pg_temp._j('uth') -> 'conversation' ->> 'unanswered_at' is not null);
-- a colleague puts one back
select pg_temp._as('viewer');
select pg_temp._fails('U17 a viewer cannot', format('select public.hub_requeue(%L)', pg_temp._id('u6')), '42501');
select pg_temp._as('rec');
select pg_temp._save('urq', public.hub_requeue(pg_temp._id('u6')));
select pg_temp._save('urq2', public.hub_requeue(pg_temp._id('u6')));
select pg_temp._service();
select public.hub_inbox_tick(now());
select pg_temp._save('uesc2', public.hub_escalations_claim(now(), 100));
select pg_temp._root();
select pg_temp._check('U18 back in the queue since the first wait, once, no email, the next tick leaves it', (pg_temp._j('urq') ->> 'changed')::boolean and not (pg_temp._j('urq2') ->> 'changed')::boolean
  and (select internal.hub_is_waiting(c) and c.unanswered_at is null and c.waiting_since < now() - interval '99 hours' and c.requeued_by = pg_temp._id('rec') from public.hub_conversations c where c.id = pg_temp._id('u6'))
  and not exists (select 1 from jsonb_array_elements(pg_temp._j('uesc2')) x where x ->> 'id' = pg_temp._id('u6')::text)
  and exists (select 1 from public.hub_conversation_events e where e.conversation_id = pg_temp._id('u6') and e.reason = 'requeue' and e.actor_staff_id = pg_temp._id('rec')));
select pg_temp._check('U19 … 47 hours later it still waits, after 48 it is in the tab again', pg_temp._verdict('u6', now() + interval '47 hours') = 'open' and pg_temp._verdict('u6', now() + interval '49 hours') = 'unanswered');
-- the guest writes again: back by himself, waiting since his message; the alert may go again for this wait
update public.hub_handoffs set emailed_at = now() - interval '90 hours' where id = pg_temp._id('u5_h');
select pg_temp._service();
select pg_temp._in('+15550910105', 'تمام');
select pg_temp._root();
select pg_temp._check('U20 the guest''s next message, even «تمام», brings it back', (select internal.hub_is_waiting(c) and c.unanswered_at is null and c.escalated_at is null and c.waiting_since > now() - interval '1 hour' from public.hub_conversations c where c.id = pg_temp._id('u5')));
select pg_temp._service();
select pg_temp._save('uesc3', public.hub_escalations_claim(now() + interval '40 minutes', 100));
select pg_temp._root();
select pg_temp._check('U21 … and its one waiting email', (select count(*) from jsonb_array_elements(pg_temp._j('uesc3')) x where x ->> 'id' = pg_temp._id('u5')::text) = 1);
-- closing from the tab, and opening it again
select pg_temp._as('rec');
select public.hub_close(pg_temp._id('u1'));
select public.hub_reopen(pg_temp._id('u1'));
select pg_temp._root();
select pg_temp._check('U22 closed from the tab, opened again: in the queue for a colleague, as it had waited', (select c.state = 'human' and internal.hub_is_waiting(c) and c.requeued_at is not null and c.waiting_since < now() - interval '29 hours'
  from public.hub_conversations c where c.id = pg_temp._id('u1')) and pg_temp._verdict('u1') = 'open', pg_temp._verdict('u1'));
-- a colleague answers from the phone: neither waiting nor unanswered
update public.hub_conversations set last_staff_at = now(), owner_kind = 'phone' where id = pg_temp._id('pold');
select pg_temp._check('U23 the team''s reply ends it', (select unanswered_at is null and waiting_since is null and state = 'human' from public.hub_conversations where id = pg_temp._id('pold')));
-- the reports: a conversation once; the tab by what it is about
select pg_temp._as('admin');
select pg_temp._save('rep3', public.report_hub('shafa-road', (now() at time zone 'Asia/Riyadh')::date, (now() at time zone 'Asia/Riyadh')::date));
select pg_temp._root();
select pg_temp._check('U24 «لم يُرد عليها» in the reports: u1, u5 and u6 once each, never the clean-up''s two',
  (pg_temp._j('rep3') -> 'units' -> 0 ->> 'no_reply')::int = (pg_temp._j('rep') -> 'units' -> 0 ->> 'no_reply')::int + 3
  and (internal.hub_report_data((now() at time zone 'Asia/Riyadh')::date) -> 'branches' -> 'shafa-road' ->> 'no_reply')::int = (pg_temp._j('rep3') -> 'units' -> 0 ->> 'no_reply')::int, pg_temp._j('rep3') -> 'units' -> 0 ->> 'no_reply');
select pg_temp._check('U25 … and what is in the tab now, by type', (pg_temp._j('rep3') -> 'unanswered_open' ->> 'change')::int = 1
  and (pg_temp._j('rep3') -> 'unanswered_open' ->> 'total')::int = (select count(*) from public.hub_conversations c where c.unanswered_at is not null and c.state <> 'closed' and c.unit_id = pg_temp._id('unit')), pg_temp._j('rep3') ->> 'unanswered_open');
select pg_temp._save('undo', to_jsonb(internal.hub_unanswered_undo((pg_temp._j('c1') ->> 'batch_id')::uuid)));
select pg_temp._check('U26 the clean-up''s move can be undone', (pg_temp._j('undo'))::text::int >= 1
  and (select internal.hub_is_waiting(c) and c.unanswered_at is null from public.hub_conversations c where c.id = pg_temp._id('pext')), pg_temp._j('undo')::text);
select pg_temp._check('U27 the rules are the database''s own, the button needs a user', not has_function_privilege('authenticated', 'internal.hub_unanswered_undo(uuid)', 'execute') and not has_function_privilege('anon', 'public.hub_requeue(uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.hub_requeue(uuid)', 'execute'));

select n, test, ok, detail from _r order by n;
rollback;
