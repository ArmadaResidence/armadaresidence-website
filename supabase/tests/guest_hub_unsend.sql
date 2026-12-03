-- Guest Hub S13 (3 Dec 2026; migration 20261203200000_guest_hub_unsend — DECISIONS.md 2026-12-03 «Guest Hub S13: unsent
--   messages»): an Instagram message the guest unsent — matched by its mid on its channel and user; text, translations,
--   transcript, button title, media reference erased; the placeholder (payload.unsent_at); a pending turn no longer answers
--   it (skipped when nothing is left); the understanding and the queue's excerpt erased; the wait cleared; idempotent;
--   another user's / an unknown mid / an outbound message never touched; service role only.
-- ONE transaction, ROLLED BACK at the end. Fictional ids only.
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

-- ── fixtures: the two Meta channels of «السوشيال», storage on, three guest messages and one of ours ──
update public.settings set value = 'true' where key = 'hub_inbox_on';
insert into _ids select 'unit', id from public.hub_units where key = 'social';
select pg_temp._service();
select pg_temp._save('store', public.hub_social_channels_store('{"page_id": "100000000000091", "page_name": "QA Page", "ig_id": "17800000000000091", "ig_username": "qa_ig"}'::jsonb));
select pg_temp._save('m1', public.hub_ingest_social(jsonb_build_object('kind', 'instagram', 'channel', '17800000000000091', 'user', '9100000000000091', 'provider_id', 'mid.unsend.1',
  'kind_msg', 'text', 'body', 'QA unsent words')));
select pg_temp._save('m2', public.hub_ingest_social(jsonb_build_object('kind', 'instagram', 'channel', '17800000000000091', 'user', '9100000000000091', 'provider_id', 'mid.unsend.2',
  'kind_msg', 'image', 'media', jsonb_build_object('url', 'https://scontent.example/qa.jpg'))));
select pg_temp._save('m3', public.hub_ingest_social(jsonb_build_object('kind', 'instagram', 'channel', '17800000000000091', 'user', '9100000000000091', 'provider_id', 'mid.unsend.3',
  'kind_msg', 'text', 'body', 'QA kept words')));
select pg_temp._save('o1', public.hub_ingest_social(jsonb_build_object('kind', 'instagram', 'channel', '17800000000000091', 'user', '9100000000000092', 'provider_id', 'mid.unsend.other',
  'kind_msg', 'text', 'body', 'QA another guest')));
select pg_temp._root();
insert into _ids values ('c1', (pg_temp._j('m1') ->> 'conversation_id')::uuid), ('m1', (pg_temp._j('m1') ->> 'message_id')::uuid),
  ('m2', (pg_temp._j('m2') ->> 'message_id')::uuid), ('m3', (pg_temp._j('m3') ->> 'message_id')::uuid), ('o1', (pg_temp._j('o1') ->> 'message_id')::uuid);
update public.hub_messages set translation_en = 'QA translation', payload = payload || '{"button_title": "QA title"}'::jsonb where id = pg_temp._id('m1');
update public.hub_messages set media_path = 'social/' || pg_temp._id('c1') || '/' || pg_temp._id('m2') || '.jpg', media_mime = 'image/jpeg', media_size = 10 where id = pg_temp._id('m2');
-- the pending turn (one per conversation) reading m2 + m3, and a finished one that understood m1
insert into _ids values ('t13', gen_random_uuid()), ('tdone', gen_random_uuid());
insert into public.hub_turns (id, conversation_id, unit_id, inbound_message_ids, first_inbound_id, status, kind)
values (pg_temp._id('t13'), pg_temp._id('c1'), pg_temp._id('unit'), array[pg_temp._id('m2'), pg_temp._id('m3')], pg_temp._id('m2'), 'pending', 'reply');
insert into public.hub_turns (id, conversation_id, unit_id, inbound_message_ids, first_inbound_id, status, kind, understanding)
values (pg_temp._id('tdone'), pg_temp._id('c1'), pg_temp._id('unit'), array[pg_temp._id('m1')], pg_temp._id('m1'), 'done', 'reply', '{"dates_text": "QA"}'::jsonb);
insert into public.hub_unanswered (unit_id, conversation_id, message_id, question_excerpt) values (pg_temp._id('unit'), pg_temp._id('c1'), pg_temp._id('m1'), 'QA unsent words');

-- A. refusals
select pg_temp._fails('A1 anon cannot call hub_social_unsend', $$set local role anon; select public.hub_social_unsend('{}'::jsonb)$$, '42501');
select pg_temp._root();
select pg_temp._fails('A2 authenticated cannot call hub_social_unsend', $$set local role authenticated; select public.hub_social_unsend('{}'::jsonb)$$, '42501');
select pg_temp._root();
select pg_temp._service();
select pg_temp._save('u_unknown', public.hub_social_unsend(jsonb_build_object('kind', 'instagram', 'channel', '17800000000000091', 'user', '9100000000000091', 'provider_id', 'mid.unsend.none')));
select pg_temp._save('u_wrong_user', public.hub_social_unsend(jsonb_build_object('kind', 'instagram', 'channel', '17800000000000091', 'user', '9100000000000091', 'provider_id', 'mid.unsend.other')));
select pg_temp._save('u_bad_channel', public.hub_social_unsend(jsonb_build_object('kind', 'instagram', 'channel', '17899999999999999', 'user', '9100000000000091', 'provider_id', 'mid.unsend.1')));
select pg_temp._root();
select pg_temp._check('A3 an unknown mid, another guest''s message, an unknown channel → nothing found, nothing changed',
  not (pg_temp._j('u_unknown') ->> 'found')::boolean and not (pg_temp._j('u_wrong_user') ->> 'found')::boolean and pg_temp._j('u_bad_channel') ->> 'reason' = 'unknown_channel'
  and (select body = 'QA another guest' and not payload ? 'unsent_at' from public.hub_messages where id = pg_temp._id('o1')));

-- B. the text message
select pg_temp._service();
select pg_temp._save('u1', public.hub_social_unsend(jsonb_build_object('kind', 'instagram', 'channel', '17800000000000091', 'user', '9100000000000091', 'provider_id', 'mid.unsend.1',
  'unsent_at', '2026-12-03T10:00:00Z')));
select pg_temp._root();
select pg_temp._check('B1 found; its text, translation and button title erased; the placeholder with its time',
  (pg_temp._j('u1') ->> 'found')::boolean and (select body is null and translation_en is null and payload = jsonb_build_object('unsent_at', '2026-12-03T10:00:00+00:00'::timestamptz)
     and purged_at is not null and direction = 'in' from public.hub_messages where id = pg_temp._id('m1')), pg_temp._j('u1')::text);
select pg_temp._check('B2 the finished turn that read it: its understanding erased; the pending turn (m2, m3) untouched',
  (select inbound_message_ids = array[pg_temp._id('m2'), pg_temp._id('m3')] and first_inbound_id = pg_temp._id('m2') and status = 'pending' from public.hub_turns where id = pg_temp._id('t13'))
  and (select understanding is null and purged_at is not null from public.hub_turns where id = pg_temp._id('tdone')));
select pg_temp._check('B3 the «لم أعرف الإجابة» excerpt of it erased', (select question_excerpt is null from public.hub_unanswered where message_id = pg_temp._id('m1')));
select pg_temp._check('B4 the other messages untouched', (select body = 'QA kept words' from public.hub_messages where id = pg_temp._id('m3')));

-- C. the photo
select pg_temp._service();
select pg_temp._save('u2', public.hub_social_unsend(jsonb_build_object('kind', 'instagram', 'channel', '17800000000000091', 'user', '9100000000000091', 'provider_id', 'mid.unsend.2')));
select pg_temp._root();
select pg_temp._check('C1 the photo: the path handed back for deletion, marked for the media sweep, its mime erased',
  pg_temp._j('u2') ->> 'media_path' like 'social/%.jpg' and (select media_pending_delete and media_mime is null and payload ? 'unsent_at' from public.hub_messages where id = pg_temp._id('m2')));
select pg_temp._check('C2 the pending turn no longer reads it: m3 alone, the first message moved',
  (select inbound_message_ids = array[pg_temp._id('m3')] and first_inbound_id = pg_temp._id('m3') and status = 'pending' from public.hub_turns where id = pg_temp._id('t13')));
select pg_temp._service();
select pg_temp._save('done', to_jsonb(public.hub_media_done(array[pg_temp._id('m2')])));
select pg_temp._save('u2b', public.hub_social_unsend(jsonb_build_object('kind', 'instagram', 'channel', '17800000000000091', 'user', '9100000000000091', 'provider_id', 'mid.unsend.2')));
select pg_temp._root();
select pg_temp._check('C3 after the deletion the path is gone; a repeated event changes nothing (already)',
  (select media_path is null and media_purged_at is not null from public.hub_messages where id = pg_temp._id('m2')) and (pg_temp._j('u2b') ->> 'already')::boolean
  and (pg_temp._j('u2b') ->> 'turns_changed')::int = 0);

-- D. «بانتظار موظف»
update public.hub_conversations set state = 'human', waiting_since = now() where id = pg_temp._id('c1');
select pg_temp._check('D1 an unsent message is never an open item (m3 still is)', internal.hub_open_items(pg_temp._id('c1')) = 1);
select pg_temp._service();
select pg_temp._save('u3', public.hub_social_unsend(jsonb_build_object('kind', 'instagram', 'channel', '17800000000000091', 'user', '9100000000000091', 'provider_id', 'mid.unsend.3')));
select pg_temp._root();
select pg_temp._check('D2 when the last waiting message is unsent the conversation stops waiting; the turn left with nothing is skipped — never answered',
  (select waiting_since is null from public.hub_conversations where id = pg_temp._id('c1'))
  and (select status = 'skipped' and error = 'guest_unsent' and finished_at is not null and cardinality(inbound_message_ids) = 0 from public.hub_turns where id = pg_temp._id('t13')));
select pg_temp._check('D3 nothing was sent: no outbound message in the conversation',
  not exists (select 1 from public.hub_messages where conversation_id = pg_temp._id('c1') and direction = 'out'));

select n, test, ok, detail from _r order by n;
rollback;
