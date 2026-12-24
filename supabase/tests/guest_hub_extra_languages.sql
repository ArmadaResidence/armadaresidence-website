-- Guest Hub — Malay and Indonesian guests (24 Dec 2026; migration 20261224800000_guest_hub_extra_languages — DECISIONS.md 2026-12-24):
--   S  the switch hub_extra_languages: OFF; on only by the system admin after the last lab run holding every msid item passed
--   L  hub_guest_lang: ar / en exactly as before while OFF, ms / id while ON; the follow-up in the guest's language
--   C  the claim, the finish and the suggestions' context; D the comments; E the lab items and the unit gate; P privileges
-- ONE transaction, ROLLED BACK at the end. Fictional ids and numbers only.
begin;
set constraints all immediate;

create temp table _r (n serial primary key, test text, ok boolean, detail text);
create temp table _ids (k text primary key, id uuid);
create temp table _res (k text primary key, j jsonb);
grant all on _r, _ids, _res to authenticated, anon, service_role;
grant usage on sequence _r_n_seq to authenticated, anon, service_role;
create function pg_temp._check(p_test text, p_ok boolean, p_detail text default null) returns void
language sql as $$ insert into _r (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
create function pg_temp._id(p_k text) returns uuid language sql stable as $$ select id from _ids where k = p_k $$;
create function pg_temp._j(p_k text) returns jsonb language sql stable as $$ select j from _res where k = p_k $$;
create function pg_temp._save(p_k text, p_j jsonb) returns void language sql as $$ insert into _res values (p_k, p_j) on conflict (k) do update set j = excluded.j $$;
create function pg_temp._root() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.headers', '', true);
  perform set_config('app.batch', '', true);
  perform set_config('app.revert_of', '', true);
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
create function pg_temp._service() returns void language plpgsql as $$
begin
  perform pg_temp._root();
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  perform set_config('role', 'service_role', true);
end $$;
create function pg_temp._fails(p_test text, p_sql text, p_state text) returns void language plpgsql as $$
begin
  execute p_sql;
  perform pg_temp._check(p_test, false, 'no error');
exception when others then
  perform pg_temp._check(p_test, sqlstate = p_state or sqlerrm = p_state, sqlstate || ' ' || sqlerrm);
end $$;
-- ── fixtures ──
insert into _ids values ('admin', gen_random_uuid()), ('mgr', gen_random_uuid());
insert into auth.users (id, email, aud, role) select id, k || '@sql-msid.qa.invalid', 'authenticated', 'authenticated' from _ids where k in ('admin', 'mgr');
insert into public.staff (user_id, full_name, role, branch, active) values
  (pg_temp._id('admin'), 'QA msid admin', 'admin', null, true), (pg_temp._id('mgr'), 'QA msid manager', 'management', null, true);
insert into _ids select 'unit', id from public.hub_units where key = 'airport-road';
insert into _ids select 'ch', c.id from public.hub_channels c where c.unit_id = pg_temp._id('unit') and c.kind = 'whatsapp' limit 1;
update public.hub_channels set verified_at = now(), sending_enabled = true where id = pg_temp._id('ch');
insert into public.staff_permissions (user_id, section, level) values
  (pg_temp._id('admin'), 'assistant', 'edit'), (pg_temp._id('admin'), 'inbox', 'edit'), (pg_temp._id('mgr'), 'assistant', 'edit')
on conflict (user_id, section) do update set level = excluded.level;
insert into public.hub_unit_members (unit_id, staff_id) values (pg_temp._id('unit'), pg_temp._id('admin')) on conflict do nothing;
update public.settings set value = 'true' where key = 'hub_inbox_on';
alter table public.settings disable trigger user;
update public.settings set value = 'true' where key = 'hub_assistant_on';
update public.settings set value = '20' where key = 'hub_budget_daily_usd';
update public.settings set value = '200' where key = 'hub_budget_monthly_usd';
alter table public.settings enable trigger user;
alter table public.hub_units disable trigger user;
update public.hub_units set assistant_mode = 'licensed' where key = 'airport-road';
alter table public.hub_units enable trigger user;
create function pg_temp._run(p_k text, p_verdict text, p_fail text, p_skip text, p_at timestamptz) returns void language plpgsql as $$
begin
  insert into _ids values (p_k, gen_random_uuid());
  insert into public.hub_eval_runs (id, trigger, units, live_hash, status, verdict, started_at, finished_at)
  values (pg_temp._id(p_k), 'manual', '{social}', 'qa-msid', 'done', p_verdict, p_at, p_at);
  insert into public.hub_eval_results (run_id, item_id, config, status, finished_at)
  select pg_temp._id(p_k), i.id, 'live', case when i.key = p_fail then 'fail' else 'pass' end, p_at
    from public.hub_test_items i where i.unit_key = 'social' and i.status = 'active' and i.key is distinct from p_skip;
end $$;

-- ══ S — the switch ══
select pg_temp._check('S1 OFF, a hub setting', (select value = 'false'::jsonb from public.settings where key = 'hub_extra_languages') and 'hub_extra_languages' = any (internal.hub_setting_keys()));
select pg_temp._fails('S2 a non-boolean is refused', $$update public.settings set value = '"yes"' where key = 'hub_extra_languages'$$, '22023');
select pg_temp._fails('S3 not even by a direct statement before the lab', $$update public.settings set value = 'true' where key = 'hub_extra_languages'$$, 'hub_not_ready');
select pg_temp._as('admin');
select pg_temp._fails('S4 the system admin before the lab: refused', $$select public.hub_setting_set('hub_extra_languages', 'true')$$, 'hub_not_ready');
select pg_temp._save('o1', public.hub_assistant_overview());
select pg_temp._check('S5 «إعدادات المساعد» names what is missing (the lab)', pg_temp._j('o1') #> '{switch_gates,hub_extra_languages}' = '["extra_lab"]'::jsonb, (pg_temp._j('o1') -> 'switch_gates')::text);
select pg_temp._root();
select pg_temp._run('r1', 'blocked', 'ms-05', null, now() - interval '5 hours');
select pg_temp._check('S6 a run with a failing Malay case: not ready', not internal.hub_extra_languages_gate());
select pg_temp._run('r2', 'pass', null, 'id-07', now() - interval '4 hours');
select pg_temp._check('S7 a run without one of the cases: not ready', not internal.hub_extra_languages_gate());
select pg_temp._run('r3', 'blocked', 's1-12', null, now() - interval '3 hours');
select pg_temp._check('S8 every Malay / Indonesian case passed but the run did not: not ready', not internal.hub_extra_languages_gate());
select pg_temp._run('r4', 'pass', null, null, now() - interval '2 hours');
select pg_temp._check('S9 the last run with them passed: ready', internal.hub_extra_languages_gate());
select pg_temp._as('mgr');
select pg_temp._fails('S10 management cannot switch it on', $$select public.hub_setting_set('hub_extra_languages', 'true')$$, 'hub_not_ready');
select pg_temp._as('admin');
select pg_temp._save('on', public.hub_setting_set('hub_extra_languages', 'true'));
select pg_temp._root();
select pg_temp._check('S11 the system admin switches it on, one audit batch', (select value = 'true'::jsonb from public.settings where key = 'hub_extra_languages') and pg_temp._j('on') ? 'batch_id');
select pg_temp._as('admin');
select pg_temp._save('undo', to_jsonb(public.revert_batch((pg_temp._j('on') ->> 'batch_id')::uuid)));
select pg_temp._root();
select pg_temp._check('S12 «تراجع» switches it off', (select value = 'false'::jsonb from public.settings where key = 'hub_extra_languages'), pg_temp._j('undo')::text);
select pg_temp._run('r5', 'blocked', 'id-03', null, now() - interval '1 hour');
select pg_temp._check('S13 a later run that failed closes the gate again', not internal.hub_extra_languages_gate());

-- ══ L / C — the conversation ══
insert into public.guest_profiles (id, phone, language, is_test) values (gen_random_uuid(), '+15005550181', 'en', false);
insert into _ids select 'g', id from public.guest_profiles where phone = '+15005550181';
insert into public.hub_conversations (unit_id, channel_id, guest_profile_id, state, window_expires_at, language, guest_language, is_test, owner_kind)
values (pg_temp._id('unit'), pg_temp._id('ch'), pg_temp._id('g'), 'inquiry', now() + interval '20 hours', 'en', 'ms', false, 'assistant');
insert into _ids select 'c', id from public.hub_conversations where guest_profile_id = pg_temp._id('g');
select pg_temp._check('L1 OFF: our lines in English as before', (select internal.hub_guest_lang(c, null) = 'en' from public.hub_conversations c where id = pg_temp._id('c')));
select pg_temp._check('L2 OFF: no language → the fallback, else Arabic', (select internal.hub_guest_lang(jsonb_populate_record(c, '{"language": null}'), 'en') = 'en'
  and internal.hub_guest_lang(jsonb_populate_record(c, '{"language": null}'), null) = 'ar' from public.hub_conversations c where id = pg_temp._id('c')));
select pg_temp._fails('L3 only ms / id', $$update public.hub_conversations set guest_language = 'fr' where id = pg_temp._id('c')$$, '23514');
insert into public.hub_messages (id, conversation_id, channel_id, direction, author, kind, body, idempotency_key, status, sent_at, is_test)
values (gen_random_uuid(), pg_temp._id('c'), pg_temp._id('ch'), 'in', 'guest', 'text', 'Ada bilik kosong esok?', 'qa-msid:1', 'received', now(), false);
insert into _ids select 'm', id from public.hub_messages where idempotency_key = 'qa-msid:1';
insert into public.hub_turns (id, conversation_id, unit_id, inbound_message_ids, first_inbound_id, kind, due_at, is_test)
values (gen_random_uuid(), pg_temp._id('c'), pg_temp._id('unit'), array[pg_temp._id('m')], pg_temp._id('m'), 'reply', now() - interval '1 second', false);
insert into _ids select 't', id from public.hub_turns where conversation_id = pg_temp._id('c');
select pg_temp._service();
select pg_temp._save('cl0', public.hub_turn_claim(pg_temp._id('t')));
select pg_temp._save('ctx0', public.hub_eval_context('social'));
select pg_temp._save('off', to_jsonb(public.hub_extra_languages_on()));
select pg_temp._root();
select pg_temp._check('C1 OFF: the claim says so and hands no Malay', (pg_temp._j('cl0') #> '{settings,extra_languages}') = 'false'::jsonb and pg_temp._j('cl0') #>> '{conversation,guest_language}' is null
  and pg_temp._j('cl0') #>> '{conversation,language}' = 'en', (pg_temp._j('cl0') -> 'conversation')::text);
select pg_temp._check('C2 the lab''s context and the functions'' read: OFF', pg_temp._j('ctx0') #> '{settings,extra_languages}' = 'false'::jsonb and pg_temp._j('off') = 'false'::jsonb);
select pg_temp._service();
select pg_temp._save('f0', public.hub_turn_finish(pg_temp._id('t'), '{"status": "done", "state": "inquiry", "failed": "reset", "language": "en", "topics": [], "messages": []}'::jsonb));
select pg_temp._root();
select pg_temp._check('C3 a finish without the key leaves the column as it was', (select guest_language = 'ms' and language = 'en' from public.hub_conversations where id = pg_temp._id('c')));
-- ON (the gate opened by one more passing run)
select pg_temp._run('r6', 'pass', null, null, now());
select pg_temp._as('admin');
select pg_temp._save('on2', public.hub_setting_set('hub_extra_languages', 'true'));
select pg_temp._root();
select pg_temp._check('L4 ON: our lines in Malay', (select internal.hub_guest_lang(c, null) = 'ms' from public.hub_conversations c where id = pg_temp._id('c')));
insert into public.hub_messages (id, conversation_id, channel_id, direction, author, kind, body, idempotency_key, status, sent_at, is_test)
values (gen_random_uuid(), pg_temp._id('c'), pg_temp._id('ch'), 'in', 'guest', 'text', 'Kamar kosong besok ada?', 'qa-msid:2', 'received', now(), false);
insert into _ids select 'm2', id from public.hub_messages where idempotency_key = 'qa-msid:2';
insert into public.hub_turns (id, conversation_id, unit_id, inbound_message_ids, first_inbound_id, kind, due_at, is_test)
values (gen_random_uuid(), pg_temp._id('c'), pg_temp._id('unit'), array[pg_temp._id('m2')], pg_temp._id('m2'), 'reply', now() - interval '1 second', false);
insert into _ids select 't2', id from public.hub_turns where first_inbound_id = pg_temp._id('m2');
select pg_temp._service();
select pg_temp._save('cl1', public.hub_turn_claim(pg_temp._id('t2')));
select pg_temp._save('f1', public.hub_turn_finish(pg_temp._id('t2'), '{"status": "done", "state": "inquiry", "failed": "reset", "language": "en", "guest_language": "id", "topics": [], "messages": []}'::jsonb));
select pg_temp._root();
select pg_temp._check('C4 ON: the claim hands the switch and the conversation''s Malay', (pg_temp._j('cl1') #> '{settings,extra_languages}') = 'true'::jsonb and pg_temp._j('cl1') #>> '{conversation,guest_language}' = 'ms');
select pg_temp._check('C5 the finish stores Indonesian beside en', (select guest_language = 'id' and language = 'en' from public.hub_conversations where id = pg_temp._id('c')));
select pg_temp._as('admin');
select pg_temp._save('as', public.hub_assist_context('suggest', pg_temp._id('c')));
select pg_temp._save('tr', public.hub_assist_context('translate', pg_temp._id('m2')));
select pg_temp._root();
select pg_temp._check('C6 the suggested replies know the language; «الترجمة» takes the Indonesian message', pg_temp._j('as') ->> 'guest_language' = 'id' and pg_temp._j('tr') ->> 'body' = 'Kamar kosong besok ada?', pg_temp._j('as')::text);
insert into public.hub_messages (id, conversation_id, channel_id, direction, author, kind, body, idempotency_key, status, sent_at, created_at, is_test)
values (gen_random_uuid(), pg_temp._id('c'), pg_temp._id('ch'), 'out', 'assistant', 'interactive', 'cards', 'qa-msid:3', 'sent', now(), now() + interval '1 minute', false);
insert into _ids select 'q', id from public.hub_messages where idempotency_key = 'qa-msid:3';
insert into public.hub_followups (conversation_id, question_message_id, kind, status, due_at) values (pg_temp._id('c'), pg_temp._id('q'), 'cards', 'queued', now() - interval '1 minute');
update public.settings set value = 'true' where key = 'hub_cards_followup';
select pg_temp._service();
select pg_temp._save('fu', public.hub_followups_claim('{"ar": "a", "en": "b", "package": {"ar": "a", "en": "b", "ms": "c", "id": "d"}, "cards": {"ar": "a2", "en": "b2", "ms": "c2", "id": "d2"}}'::jsonb));
select pg_temp._root();
select pg_temp._check('L5 the follow-up after the cards goes in Indonesian', pg_temp._j('fu') #>> '{followups,0,messages,0,body}' = 'd2', pg_temp._j('fu')::text);

-- ══ D — comments ══
select pg_temp._fails('D1 a comment''s extra language: ms / id only', $$insert into public.hub_comments (channel_id, kind, comment_id, body, commented_at, guest_language) select id, 'instagram', '9910001', 'x', now(), 'fr' from public.hub_channels limit 1$$, '23514');
select pg_temp._check('D2 the claim counts the public replies per answered language and hands the switch',
  pg_get_functiondef('public.hub_comment_claim(uuid)'::regprocedure) like '%coalesce(y.guest_language, y.language)%' and pg_get_functiondef('public.hub_comment_claim(uuid)'::regprocedure) like '%''extra_languages''%'
  and pg_get_functiondef('public.hub_comment_done(uuid, jsonb)'::regprocedure) like '%guest_language = coalesce(%');

-- ══ E — the lab ══
select pg_temp._check('E1 the 26 items on «السوشيال», each run with the languages on', (select count(*) = 26 and bool_and(unit_key = 'social' and context -> 'extra_languages' = 'true'::jsonb and added_from = 'seed') from public.hub_test_items where 'msid' = any (tags)));
select pg_temp._check('E1b the four cases of 24 Dec 2026: the public sales address, plain Malay, the switch of language', (select count(*) = 4 from public.hub_test_items i
  where (i.key in ('ms-08', 'id-08') and i.expect::text like '%"sales@armadaresidence.com"%') or (i.key = 'ms-01' and i.messages ->> 0 like 'Saya nak tempah bilik%')
     or (i.key = 'ms-11' and jsonb_array_length(i.messages) = 2 and i.expect ->> 'action' = 'conversation' and i.expect #>> '{steps,0,language}' = 'id' and not i.context ? 'kind'))
  and not exists (select 1 from public.hub_test_items i where (i.messages::text || i.expect::text) like '%sales-marketing@%'));
update public.settings set value = 'false' where key = 'hub_extra_languages';
select pg_temp._run('r7', 'blocked', 'ms-03', null, now() + interval '1 second');
select pg_temp._check('E2 while OFF a failing Malay case never blocks the mode of «السوشيال»', (select internal.hub_unit_lab(u) -> 'blocking' = '[]'::jsonb and internal.hub_test_lab_ready(u) from public.hub_units u where u.key = 'social'));
select pg_temp._run('r8', 'blocked', 's1-12', null, now() + interval '2 seconds');
select pg_temp._check('E3 any other failing case still does', (select internal.hub_unit_lab(u) -> 'blocking' = '["s1-12"]'::jsonb and not internal.hub_test_lab_ready(u) from public.hub_units u where u.key = 'social'));

-- ══ P — privileges ══
select pg_temp._check('P1 nothing new for anon / authenticated', not has_function_privilege('anon', 'public.hub_extra_languages_on()', 'execute') and not has_function_privilege('authenticated', 'public.hub_extra_languages_on()', 'execute')
  and has_function_privilege('service_role', 'public.hub_extra_languages_on()', 'execute') and not has_function_privilege('authenticated', 'internal.hub_extra_languages_gate()', 'execute')
  and not has_function_privilege('authenticated', 'internal.hub_guest_lang(public.hub_conversations, text)', 'execute'));

select n, test, ok, detail from _r order by n;
rollback;
