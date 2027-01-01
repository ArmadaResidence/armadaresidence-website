-- «صوتك» SQL tests (30 Dec 2026 — migrations 20261230140000_your_voice, 20270101400000_your_voice_participation; docs/your-voice/SPEC.md):
--   A — who reaches what: no role reads a table; anon has the two card functions only; `voice` view / edit / system admin / reader;
--   B — the shape of the tables: nothing ties a card to an answer or two answers together, no time, no trigger, no foreign key but the round;
--   C — the set-up and its audit (never a colleague's name, never the contact);
--   D — rounds, cards, arming, the frozen copy;  E — what a card may do in every state;  F — what a submission may hold;
--   G — nothing of a round is readable before it is closed;  H — stop, extend, delete;  J — a test round leaves nothing behind;
--   K — the reader's key;  L — a closed round's comments, for its frozen reader alone;
--   P — the participation of an open round (1 Jan 2027): the system admin alone, once an hour, never a branch's number.
-- Invented data only. ONE transaction, ROLLED BACK at the end; the local database only (scripts/sql-test-run.mjs).
begin;
set constraints all immediate;
create temp table _r (n serial primary key, test text, ok boolean, detail text);
create temp table _ids (k text primary key, id uuid);
create temp table _res (k text primary key, j jsonb);
grant all on _r, _ids, _res to authenticated, anon, service_role;
grant usage on sequence _r_n_seq to authenticated, anon, service_role;
create function pg_temp._check(p_test text, p_ok boolean, p_detail text default null) returns void
language sql as $$ insert into _r (test, ok, detail) values (p_test, coalesce(p_ok, false), left(replace(p_detail, chr(10), ' '), 300)) $$;
create function pg_temp._id(p_k text) returns uuid language sql stable as $$ select id from _ids where k = p_k $$;
create function pg_temp._j(p_k text) returns jsonb language sql stable as $$ select j from _res where k = p_k $$;
create function pg_temp._save(p_k text, p_j jsonb) returns void language sql as $$ insert into _res values (p_k, p_j) on conflict (k) do update set j = excluded.j $$;
create function pg_temp._root() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.method', 'POST', true);
  perform set_config('app.batch', '', true);
end $$;
create function pg_temp._as(p_k text) returns void language plpgsql as $$
declare v_sid uuid;
begin
  perform pg_temp._root();
  select s.id into v_sid from auth.sessions s where s.user_id = pg_temp._id(p_k) limit 1;
  if v_sid is null then
    v_sid := gen_random_uuid();
    insert into auth.sessions (id, user_id, created_at, updated_at) values (v_sid, pg_temp._id(p_k), now(), now());
  end if;
  insert into internal.verified_sessions (session_id, user_id, method) values (v_sid, pg_temp._id(p_k), 'code') on conflict (session_id) do nothing;
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp._id(p_k), 'role', 'authenticated', 'aal', 'aal1', 'session_id', v_sid)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp._anon() returns void language plpgsql as $$
begin
  perform pg_temp._root();
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  perform set_config('role', 'anon', true);
end $$;
create function pg_temp._fails(p_test text, p_sql text, p_state text) returns void language plpgsql as $$
begin
  execute p_sql;
  perform pg_temp._check(p_test, false, 'no error');
exception when others then
  perform pg_temp._check(p_test, sqlstate = p_state or sqlerrm like p_state || '%', sqlstate || ' ' || sqlerrm);
end $$;
create function pg_temp._today() returns date language sql stable as $$ select (now() at time zone 'Asia/Riyadh')::date $$;
-- the shape of one encrypted comment for p_n readers
create function pg_temp._body(p_readers jsonb) returns jsonb language sql as $$
  select jsonb_build_object('v', 1, 'iv', repeat('A', 16), 'ct', repeat('B', 2752), 'keys',
    (select coalesce(jsonb_agg(jsonb_build_object('r', r.v ->> 'id', 'epk', repeat('C', 87) || '=', 'iv', repeat('D', 16), 'k', repeat('E', 64)) order by r.n), '[]') from jsonb_array_elements(p_readers) with ordinality r(v, n)))
$$;
-- the two card functions as the page calls them: one text, the request's body
create function pg_temp._open(p_code text) returns jsonb language sql volatile as $$ select public.voice_open(jsonb_build_object('p_code', p_code)::text) $$;
create function pg_temp._submit(p_code text, p_answers jsonb, p_comments jsonb default '[]') returns jsonb language sql volatile as $$
  select public.voice_submit(jsonb_build_object('p_code', p_code, 'p_answers', p_answers, 'p_comments', p_comments)::text) $$;
create function pg_temp._wrap() returns jsonb language sql as $$ select jsonb_build_object('v', 1, 'iter', 600000, 'salt', repeat('A', 22) || '==', 'iv', repeat('B', 16), 'ct', repeat('C', 206) || '==') $$;
grant execute on all functions in schema pg_temp to authenticated, anon, service_role;

-- ── staff: the system admin, a second admin (a reader), a voice:edit user, a voice:view user, nobody, a reader without any permission ──
insert into _ids values ('admin', gen_random_uuid()), ('edit', gen_random_uuid()), ('view', gen_random_uuid()), ('none', gen_random_uuid()), ('reader', gen_random_uuid()), ('reader2', gen_random_uuid());
insert into auth.users (id, email, aud, role) select id, k || '@sql-voice.qa.invalid', 'authenticated', 'authenticated' from _ids;
insert into public.staff (user_id, full_name, role, branch, active) values
  (pg_temp._id('admin'), 'QA admin', 'admin', null, true), (pg_temp._id('edit'), 'QA edit', 'management', null, true), (pg_temp._id('view'), 'QA view', 'management', null, true),
  (pg_temp._id('none'), 'QA none', 'management', null, true), (pg_temp._id('reader'), 'QA reader', 'reception', 'airport-road', true), (pg_temp._id('reader2'), 'QA reader 2', 'management', null, true);
select pg_temp._check('A1 the section is there: none by default, edit for the role admin', (select presets = '{"admin": "edit", "management": "none", "sales": "none", "reception": "none"}'::jsonb and max_level = 'edit' from public.sections where key = 'voice'));
select pg_temp._as('admin');
select public.set_permissions(pg_temp._id('edit'), '{"voice": "edit"}'::jsonb);
select public.set_permissions(pg_temp._id('view'), '{"voice": "view"}'::jsonb);
select public.set_permissions(pg_temp._id('none'), '{"bookings": "edit"}'::jsonb);
select public.set_permissions(pg_temp._id('reader'), '{}'::jsonb);
select pg_temp._root();
select pg_temp._check('A1 a new management user gets no level for voice', coalesce((select level = 'none' from public.staff_permissions where user_id = pg_temp._id('reader2') and section = 'voice'), true));

-- ── A: no table for anyone ──
do $$
declare t text; ro text; n integer := 0; bad text := '';
begin
  foreach ro in array array['anon', 'authenticated', 'service_role'] loop
    for t in select tablename from pg_tables where schemaname = 'internal' and tablename like 'voice\_%' loop
      n := n + 1;
      if has_table_privilege(ro, 'internal.' || t, 'select') or has_table_privilege(ro, 'internal.' || t, 'insert') or has_table_privilege(ro, 'internal.' || t, 'update') or has_table_privilege(ro, 'internal.' || t, 'delete') then bad := bad || ' ' || ro || ':' || t; end if;
    end loop;
  end loop;
  perform pg_temp._check('A2 no role of the API reads or writes a voice table (' || n || ' role × table)', bad = '' and n = 48, bad || ' ' || n);
  select string_agg(tablename, ' ') into bad from pg_tables where schemaname = 'internal' and tablename like 'voice\_%' and not rowsecurity;
  perform pg_temp._check('A2 row level security is on everywhere, without a policy', bad is null and not exists (select 1 from pg_policies where tablename like 'voice\_%'), bad);
  select string_agg(p.proname || ' ' || ro2.r, ', ') into bad from pg_proc p join pg_namespace s on s.oid = p.pronamespace cross join (values ('anon'), ('authenticated'), ('service_role')) ro2(r)
   where p.proname like 'voice\_%' and s.nspname in ('public', 'internal')
     and has_function_privilege(ro2.r, p.oid, 'execute') is distinct from (s.nspname = 'public' and ((ro2.r = 'anon') = (p.proname in ('voice_open', 'voice_submit'))) and ro2.r <> 'service_role');
  perform pg_temp._check('A3 anon calls the two card functions only; the dashboard''s are for signed-in users; service_role calls none', bad is null, bad);
  perform pg_temp._check('A4 the voice tables are in no publication (Realtime)', not exists (select 1 from pg_publication_tables where tablename like 'voice\_%'));
end $$;

-- ── B: the shape ──
select pg_temp._check('B1 an answer is its id, the round, the target, the question and the value',
  (select string_agg(column_name || ':' || data_type, ',' order by ordinal_position) from information_schema.columns where table_schema = 'internal' and table_name = 'voice_answers') = 'id:uuid,round_id:uuid,target:text,question:text,value:text');
select pg_temp._check('B1 a card is its hash, the round, the branch and used',
  (select string_agg(column_name || ':' || data_type, ',' order by ordinal_position) from information_schema.columns where table_schema = 'internal' and table_name = 'voice_cards') = 'hash:bytea,round_id:uuid,branch:text,used:boolean');
select pg_temp._check('B1 an incoming comment is its id, the round, the target, the question and the ciphertext',
  (select string_agg(column_name || ':' || data_type, ',' order by ordinal_position) from information_schema.columns where table_schema = 'internal' and table_name = 'voice_inbox') = 'id:uuid,round_id:uuid,target:text,question:text,body:jsonb');
select pg_temp._check('B2 their only foreign keys: the round, and a card''s branch',
  (select string_agg(conrelid::regclass || '→' || confrelid::regclass, ',' order by conrelid::regclass::text, confrelid::regclass::text) from pg_constraint
    where contype = 'f' and conrelid in ('internal.voice_answers'::regclass, 'internal.voice_cards'::regclass, 'internal.voice_inbox'::regclass, 'internal.voice_comments'::regclass))
  = 'internal.voice_answers→internal.voice_rounds,internal.voice_cards→internal.voice_branches,internal.voice_cards→internal.voice_rounds,internal.voice_comments→internal.voice_rounds,internal.voice_inbox→internal.voice_rounds');
select pg_temp._check('B2 their only indexes: the primary key and the round',
  (select string_agg(regexp_replace(indexdef, '^.* USING ', ''), ' ' order by tablename, indexname) from pg_indexes where schemaname = 'internal' and tablename in ('voice_answers', 'voice_cards', 'voice_inbox', 'voice_comments'))
  = 'btree (id) btree (round_id) btree (hash) btree (round_id) btree (id) btree (round_id) btree (id) btree (round_id)');
select pg_temp._check('B3 no trigger on cards, answers, comments, colleagues or the settings',
  not exists (select 1 from pg_trigger where not tgisinternal and tgrelid in ('internal.voice_answers'::regclass, 'internal.voice_cards'::regclass, 'internal.voice_inbox'::regclass, 'internal.voice_comments'::regclass, 'internal.voice_colleagues'::regclass, 'internal.voice_settings'::regclass)));
select pg_temp._check('B4 no new scheduled job', not exists (select 1 from cron.job where command ilike '%voice%'));
select pg_temp._check('B5 every question, section and option has its Arabic and its English',
  not exists (select 1 from (select 'question' as kind, key from internal.voice_questions union all select 'section', key from internal.voice_sections
                 union all select 'option', s.type || '.' || o from internal.voice_scales s cross join unnest(s.options) o union all select 'option', q.key || '.' || o from internal.voice_questions q cross join unnest(q.options) o) x
               cross join (values ('ar'), ('en')) l(lang) where not exists (select 1 from internal.voice_texts t where t.kind = x.kind and t.key = x.key and t.lang = l.lang))
  and not exists (select 1 from internal.voice_texts t where t.text ~ '[٠-٩]'));

-- ── C: the set-up ──
select pg_temp._as('none');
select pg_temp._fails('C1 without voice: the set-up is refused', 'select public.voice_setup()', '42501');
select pg_temp._fails('C1 without voice: the rounds are refused', 'select public.voice_rounds()', '42501');
select pg_temp._as('view');
select pg_temp._check('C2 view reads the set-up: two branches, 8 + 2 departments, the management', (select jsonb_array_length(s -> 'branches') = 2 and jsonb_array_length(s -> 'targets') = 11 and not (s ->> 'can_edit')::boolean and s -> 'staff' = 'null'::jsonb from public.voice_setup() s));
select pg_temp._fails('C2 view changes nothing: a position', $$select public.voice_target_save(null, 'supervisor', 'airport-road', '{"ar": "مشرف الاستقبال"}')$$, '42501');
select pg_temp._fails('C2 view changes nothing: colleagues', $$select public.voice_colleagues_set('airport-road', array['قالب تجربة'])$$, '42501');
select pg_temp._fails('C2 view changes nothing: a round', $$select public.voice_round_save(null, pg_temp._today() + 40, 'short')$$, '42501');
select pg_temp._as('edit');
select pg_temp._save('sup1', public.voice_target_save(null, 'supervisor', 'airport-road', '{"ar": "  مشرف   الاستقبال ", "en": "Reception supervisor"}'));
select pg_temp._save('sup2', public.voice_target_save(null, 'supervisor', 'airport-road', '{"ar": "مشرف التدبير الفندقي", "en": "Housekeeping supervisor"}'));
select pg_temp._save('sup3', public.voice_target_save(null, 'supervisor', 'shafa-road', '{"ar": "مشرف الاستقبال", "en": "Reception supervisor"}'));
select pg_temp._check('C3 a position is trimmed and returned', (select x ->> 'kind' = 'supervisor' and x -> 'names' ->> 'ar' = 'مشرف الاستقبال' from jsonb_array_elements(public.voice_setup() -> 'targets') x where x ->> 'id' = pg_temp._j('sup1') ->> 'id'));
select pg_temp._fails('C3 the same position twice in one branch', $$select public.voice_target_save(null, 'supervisor', 'airport-road', '{"ar": "مشرف الاستقبال"}')$$, 'voice_twice');
select pg_temp._fails('C3 a position needs a branch', $$select public.voice_target_save(null, 'supervisor', null, '{"ar": "مشرف ليلي"}')$$, 'voice_branch');
select pg_temp._fails('C3 the management is one', $$select public.voice_target_save(null, 'management', null, '{"ar": "إدارة ثانية"}')$$, 'voice_kind');
select pg_temp._fails('C3 a name needs its Arabic', $$select public.voice_target_save(null, 'department', null, '{"en": "Spa"}')$$, 'voice_name');
select pg_temp._save('ren', public.voice_target_save((pg_temp._j('sup2') ->> 'id')::uuid, null, 'airport-road', '{"ar": "مشرفة التدبير الفندقي"}'));
select pg_temp._check('C4 a rename returns the row as it was («تراجع»)', pg_temp._j('ren') -> 'previous' -> 'names' ->> 'ar' = 'مشرف التدبير الفندقي', pg_temp._j('ren')::text);
select public.voice_colleagues_set('airport-road', array['  سالم   التجريبي ', 'سالم التجريبي', 'ليلى المثال', '']);
select public.voice_colleagues_set('shafa-road', array['هادي النموذج']);
select pg_temp._check('C5 colleagues are trimmed, once each', (public.voice_setup() -> 'colleagues' -> 'airport-road') = '["سالم التجريبي", "ليلى المثال"]'::jsonb, (public.voice_setup() -> 'colleagues')::text);
select public.voice_contact_set('{"ar": "مدير الموارد البشرية — تحويلة 000", "en": "HR manager — ext. 000"}');
select pg_temp._fails('C6 voice: edit names no comment reader', $$select public.voice_reader_save(pg_temp._id('edit'), '{"ar": "مدير"}')$$, '42501');
select pg_temp._fails('C6 voice: edit makes no test round', $$select public.voice_round_save(null, pg_temp._today(), 'short', true)$$, '42501');
select pg_temp._root();
select pg_temp._check('C7 the audit never repeats a colleague''s name or the contact', not exists (select 1 from public.audit_log where at >= now() and coalesce(old::text, '') || coalesce(new::text, '') || coalesce(entity_id, '') ~ 'التجريبي|المثال|النموذج|تحويلة'));
select pg_temp._check('C7 the audit says how many colleagues, and by whom', (select new ->> 'count' = '2' and actor_id = pg_temp._id('edit') from public.audit_log where entity = 'voice_colleagues' and entity_id = 'airport-road' order by id desc limit 1));

-- ── K: readers and their key ──
select pg_temp._as('admin');
select pg_temp._check('K1 the system admin sees the staff to choose from', jsonb_array_length(public.voice_setup() -> 'staff') >= 6);
select pg_temp._save('r1', public.voice_reader_save(pg_temp._id('reader'), '{"ar": "مالك المنشأة", "en": "the hotel owner"}'));
select pg_temp._as('none');
select pg_temp._check('K2 not a reader: voice_me says so, nothing else', public.voice_me() = '{"reader": false}'::jsonb);
select pg_temp._fails('K2 not a reader: no key', $$select public.voice_key_create(repeat('A', 87) || '=', pg_temp._wrap(), pg_temp._wrap())$$, '42501');
select pg_temp._as('reader');
select pg_temp._check('K3 a reader without any permission reaches the key screen', (select (m ->> 'reader')::boolean and not (m ->> 'has_key')::boolean from public.voice_me() m));
select pg_temp._fails('K3 … and nothing else of voice', 'select public.voice_rounds()', '42501');

-- ── D: rounds and cards (the first without any reader's key) ──
select pg_temp._as('edit');
select pg_temp._fails('D1 a date that has passed', $$select public.voice_round_save(null, pg_temp._today() - 1, 'short')$$, 'voice_date');
select pg_temp._fails('D1 an unknown type', $$select public.voice_round_save(null, pg_temp._today() + 1, 'long')$$, 'voice_type');
select pg_temp._save('a', public.voice_round_save(null, pg_temp._today() + 70, 'short'));
select pg_temp._check('D2 one day: opens at 00:00 and stops at 24:00 Riyadh of its date', (select (r ->> 'opens_at')::timestamptz = (pg_temp._today() + 70)::timestamp at time zone 'Asia/Riyadh' and (r ->> 'closes_at')::timestamptz = (pg_temp._today() + 71)::timestamp at time zone 'Asia/Riyadh' and r ->> 'state' = 'draft' from (select pg_temp._j('a') -> 'round' as r) x));
select pg_temp._fails('D3 one real round per month', $$select public.voice_round_save(null, (date_trunc('month', pg_temp._today() + 70) + interval '3 days')::date, 'full')$$, 'voice_month');
select pg_temp._fails('D4 no cards, no round', $$select public.voice_round_arm((pg_temp._j('a') -> 'round' ->> 'id')::uuid)$$, 'voice_no_cards');
select pg_temp._fails('D5 counts: an unknown branch', $$select public.voice_cards_issue((pg_temp._j('a') -> 'round' ->> 'id')::uuid, '{"moon": 5}')$$, 'voice_counts');
select pg_temp._save('a_old', public.voice_cards_issue((pg_temp._j('a') -> 'round' ->> 'id')::uuid, '{"airport-road": 4, "shafa-road": 2}'));
select pg_temp._save('a_cards', public.voice_cards_issue((pg_temp._j('a') -> 'round' ->> 'id')::uuid, '{"airport-road": 30, "shafa-road": 20}'));
select pg_temp._check('D6 50 codes, all different, 12 characters of the 31', (select count(distinct c) = 50 and bool_and(c ~ '^[A-HJKMNP-Z2-9]{12}$') from jsonb_array_elements(pg_temp._j('a_cards') -> 'cards') b cross join jsonb_array_elements_text(b -> 'codes') c));
select pg_temp._root();
select pg_temp._check('D7 replacing cancels the earlier cards; only HMACs are stored', (select count(*) = 50 from internal.voice_cards where round_id = (pg_temp._j('a') -> 'round' ->> 'id')::uuid)
  and not exists (select 1 from jsonb_array_elements(pg_temp._j('a_old') -> 'cards') b cross join jsonb_array_elements_text(b -> 'codes') c join internal.voice_cards k on k.hash = internal.voice_hash(c)));
select pg_temp._check('D7 the hash is no plain digest of the code', not exists (select 1 from jsonb_array_elements(pg_temp._j('a_cards') -> 'cards') b cross join jsonb_array_elements_text(b -> 'codes') c join internal.voice_cards k on k.hash = extensions.digest(c, 'sha256')));
select pg_temp._check('D7 no code in the audit', not exists (select 1 from public.audit_log l cross join jsonb_array_elements(pg_temp._j('a_cards') -> 'cards') b cross join jsonb_array_elements_text(b -> 'codes') c where l.new::text like '%' || c || '%'));
select pg_temp._as('edit');
select pg_temp._fails('D8 no reader has a key: refused until confirmed', $$select public.voice_round_arm((pg_temp._j('a') -> 'round' ->> 'id')::uuid)$$, 'voice_no_reader');
select pg_temp._save('a_armed', public.voice_round_arm((pg_temp._j('a') -> 'round' ->> 'id')::uuid, true));
select pg_temp._root();
select pg_temp._check('D8 armed without comments: no comment question, no reader, no «since last time»', (select (frozen ->> 'comments') = 'false' and frozen -> 'readers' = '[]' and frozen::text not like '%"comment"%' and frozen::text not like '%work_better%' and frozen::text not like '%"supervisor%' from internal.voice_rounds where id = (pg_temp._j('a') -> 'round' ->> 'id')::uuid));
select pg_temp._as('edit');
select pg_temp._fails('D9 an armed round is not edited', $$select public.voice_round_save((pg_temp._j('a') -> 'round' ->> 'id')::uuid, pg_temp._today() + 71, 'full')$$, 'voice_not_draft');
select public.voice_round_disarm((pg_temp._j('a') -> 'round' ->> 'id')::uuid);
select pg_temp._check('D9 back to a draft before its day, with its cards', (select x ->> 'state' = 'draft' and x -> 'cards' ->> 'airport-road' = '30' from jsonb_array_elements(public.voice_rounds() -> 'rounds') x where x ->> 'id' = pg_temp._j('a') -> 'round' ->> 'id'));
select pg_temp._anon();
select pg_temp._check('E1 a card of a draft: not started, with the date', (select o ->> 'state' = 'not_started' and (o ->> 'date')::date = pg_temp._today() + 70 and (select count(*) = 3 from jsonb_object_keys(o)) from pg_temp._open(pg_temp._j('a_cards') -> 'cards' -> 0 -> 'codes' ->> 0) o));
select pg_temp._check('E1 … and its submission stores nothing', pg_temp._submit(pg_temp._j('a_cards') -> 'cards' -> 0 -> 'codes' ->> 0, '[{"t": "workplace:airport-road", "q": "work_load", "v": "4"}]') ->> 'state' = 'not_started');

-- the reader makes the key
select pg_temp._as('reader');
select pg_temp._fails('K4 a key of the wrong shape', $$select public.voice_key_create('abc', pg_temp._wrap(), pg_temp._wrap())$$, 'voice_key');
select pg_temp._fails('K4 fewer than 600,000 rounds', $$select public.voice_key_create(repeat('A', 87) || '=', pg_temp._wrap() || '{"iter": 599999}', pg_temp._wrap())$$, 'voice_key');
select public.voice_key_create(repeat('A', 87) || '=', pg_temp._wrap(), pg_temp._wrap());
select pg_temp._fails('K5 the key is made once', $$select public.voice_key_create(repeat('B', 87) || '=', pg_temp._wrap(), pg_temp._wrap())$$, 'voice_key_exists');
select public.voice_key_rewrap(pg_temp._wrap() || jsonb_build_object('iv', repeat('Z', 16)));
select pg_temp._check('K5 a reader sees every reader, title and account', (select public.voice_me() -> 'readers' @> '[{"name": "QA reader", "has_key": true}]'));
select pg_temp._check('K5 a new passphrase changes its wrap only', (select m -> 'wrapped_pass' ->> 'iv' = repeat('Z', 16) and m -> 'wrapped_recovery' ->> 'iv' = repeat('B', 16) and m ->> 'public_key' = repeat('A', 87) || '=' from public.voice_me() m));
select pg_temp._root();
select pg_temp._check('K6 the audit shows a new or changed PUBLIC key and never the wrapped private one', exists (select 1 from public.audit_log where at >= now() and entity = 'voice_readers' and new ->> 'public_key' = repeat('A', 87) || '=')
  and not exists (select 1 from public.audit_log where entity = 'voice_readers' and coalesce(old::text, '') || coalesce(new::text, '') ~ 'wrapped|iter|BBBBBBBB|CCCCCCCC'));

-- a FULL round today, armed with comments: it is running at once
select pg_temp._as('edit');
select pg_temp._save('b', public.voice_round_save(null, pg_temp._today(), 'full'));
select pg_temp._save('b_cards', public.voice_cards_issue((pg_temp._j('b') -> 'round' ->> 'id')::uuid, '{"airport-road": 8, "shafa-road": 3}'));
select pg_temp._save('b_armed', public.voice_round_arm((pg_temp._j('b') -> 'round' ->> 'id')::uuid));
select pg_temp._check('D10 a round of today is running once armed, with comments', pg_temp._j('b_armed') -> 'round' ->> 'state' = 'running' and (pg_temp._j('b_armed') -> 'round' ->> 'comments')::boolean, pg_temp._j('b_armed')::text);
create function pg_temp._code(p_branch integer, p_n integer) returns text language sql stable as $$ select pg_temp._j('b_cards') -> 'cards' -> p_branch -> 'codes' ->> p_n $$;
grant execute on function pg_temp._code(integer, integer) to anon, authenticated;

-- a change of the set-up after arming never reaches the round
select public.voice_target_save((pg_temp._j('sup1') ->> 'id')::uuid, null, 'airport-road', '{"ar": "اسم جديد للوظيفة"}');
select public.voice_colleagues_set('airport-road', array['موظف لاحق']);

-- ── E: open ──
select pg_temp._anon();
select pg_temp._save('open', pg_temp._open(pg_temp._code(0, 0)));
select pg_temp._check('E2 an open card: its branch, 11 sections, the targets and colleagues of its branch only', (select o ->> 'state' = 'ok' and o -> 'branch' ->> 'key' = 'airport-road' and jsonb_array_length(o -> 'sections') = 11
   and (select count(*) = 9 from jsonb_array_elements(o -> 'targets')) and jsonb_array_length(o -> 'colleagues') = 2 and jsonb_array_length(o -> 'readers') = 1 and (o ->> 'one_day')::boolean and not (o ->> 'test')::boolean from (select pg_temp._j('open') as o) x),
  (select string_agg(t ->> 'key', ' ') from jsonb_array_elements(pg_temp._j('open') -> 'targets') t));
select pg_temp._check('E2 … as they were when it was armed', pg_temp._j('open')::text like '%مشرف الاستقبال%' and pg_temp._j('open')::text not like '%اسم جديد%' and pg_temp._j('open')::text not like '%موظف لاحق%');
select pg_temp._check('E2 … and nothing about the round''s numbers', not (pg_temp._j('open') ?| array['used', 'cards', 'count', 'closes_at']), (select string_agg(k, ' ') from jsonb_object_keys(pg_temp._j('open')) k));
select pg_temp._check('E3 the code as printed or typed in small letters', pg_temp._open(lower(substr(pg_temp._code(0, 0), 1, 4) || '-' || substr(pg_temp._code(0, 0), 5, 4) || '-' || substr(pg_temp._code(0, 0), 9))) ->> 'state' = 'ok');
select pg_temp._check('E4 a wrong code, an empty one, a long one: one answer', (select bool_and(pg_temp._open(c) = '{"state": "wrong"}'::jsonb) from (values ('AAAA-BBBB-CCCC'), (''), (null), (repeat('A', 5000)), ('كود')) x(c)));
select pg_temp._check('E4 the same answer from a submission', pg_temp._submit('AAAABBBBCCCC', '[]') = '{"state": "wrong"}'::jsonb);
select set_config('request.method', 'GET', true);
select pg_temp._check('E5 never over GET', pg_temp._open(pg_temp._code(0, 0)) = '{"state": "error"}'::jsonb and pg_temp._submit(pg_temp._code(0, 0), '[]') = '{"state": "error"}'::jsonb);
select set_config('request.method', 'POST', true);

-- ── F: submit ──
create function pg_temp._sends(p_test text, p_answers text, p_want text, p_comments jsonb default '[]') returns void language plpgsql as $$
declare v text;
begin
  v := pg_temp._submit(pg_temp._code(0, 0), p_answers::jsonb, p_comments) ->> 'state';
  perform pg_temp._check(p_test, v = p_want, v);
end $$;
grant execute on function pg_temp._sends(text, text, text, jsonb) to anon;
select pg_temp._sends('F1 nothing answered', '[]', 'empty');
select pg_temp._sends('F2 not a list', '{"t": 1}', 'invalid');
select pg_temp._sends('F2 a list of anything', '[1, "x", null]', 'invalid');
select pg_temp._sends('F3 the other branch''s workplace', '[{"t": "workplace:shafa-road", "q": "work_load", "v": "4"}]', 'invalid');
select pg_temp._sends('F3 a value off the scale', '[{"t": "workplace:airport-road", "q": "work_load", "v": "6"}]', 'invalid');
select pg_temp._sends('F3 an option of another question', '[{"t": "hotel:airport-road", "q": "clean_where", "v": "night"}]', 'invalid');
select pg_temp._sends('F3 an unknown question', '[{"t": "workplace:airport-road", "q": "salary", "v": "4"}]', 'invalid');
select pg_temp._sends('F3 a question of the first round only', '[{"t": "workplace:airport-road", "q": "work_better", "v": "4"}]', 'invalid');
select pg_temp._sends('F4 the same answer twice', '[{"t": "workplace:airport-road", "q": "work_load", "v": "4"}, {"t": "workplace:airport-road", "q": "work_load", "v": "5"}]', 'invalid');
select pg_temp._sends('F4 two supervisors', '[' || (select string_agg(format('{"t": "%s", "q": "sup_clear", "v": "4"}', t ->> 'key'), ',') from jsonb_array_elements(pg_temp._j('open') -> 'targets') t where t ->> 'kind' = 'supervisor') || ']', 'invalid');
select pg_temp._sends('F4 two thanks', '[' || (select string_agg(format('{"t": "%s", "q": "thanks", "v": "1"}', t ->> 'key'), ',') from jsonb_array_elements(pg_temp._j('open') -> 'colleagues') t) || ']', 'invalid');
select pg_temp._sends('F5 a comment sent as an answer (plain text)', '[{"t": "general", "q": "say_change", "v": "نص مكشوف"}]', 'invalid');
select pg_temp._sends('F5 a comment that is not encrypted', '[]', 'invalid', '[{"t": "general", "q": "say_change", "c": "نص مكشوف"}]');
select pg_temp._sends('F5 a comment for another reader', '[]', 'invalid', jsonb_build_array(jsonb_build_object('t', 'general', 'q', 'say_change', 'c', pg_temp._body('[{"id": "00000000-0000-0000-0000-000000000000"}]'))));
select pg_temp._sends('F5 a comment with a field too many', '[]', 'invalid', jsonb_build_array(jsonb_build_object('t', 'general', 'q', 'say_change', 'c', pg_temp._body(pg_temp._j('open') -> 'readers') || '{"text": "x"}')));
select pg_temp._root();
select pg_temp._check('F6 every refusal stored nothing and left the card unused', (select count(*) = 0 from internal.voice_answers) and (select count(*) = 0 from internal.voice_inbox) and (select count(*) = 0 from internal.voice_cards where used));
select pg_temp._anon();
select pg_temp._sends('F7 a real submission', '[{"t": "workplace:airport-road", "q": "work_load", "v": "4"}, {"t": "hotel:airport-road", "q": "clean_where", "v": "rooms"}, {"t": "hotel:airport-road", "q": "fix_again", "v": "never"}, {"t": "management", "q": "mgmt_fair", "v": "2"}, {"t": "'
  || (select t ->> 'key' from jsonb_array_elements(pg_temp._j('open') -> 'targets') t where t ->> 'kind' = 'supervisor' limit 1) || '", "q": "sup_clear", "v": "5"}, {"t": "' || (pg_temp._j('open') -> 'colleagues' -> 0 ->> 'key') || '", "q": "thanks", "v": "1"}]', 'ok',
  jsonb_build_array(jsonb_build_object('t', 'general', 'q', 'say_change', 'c', pg_temp._body(pg_temp._j('open') -> 'readers')), jsonb_build_object('t', 'management', 'q', 'mgmt_comment', 'c', pg_temp._body(pg_temp._j('open') -> 'readers'))));
select pg_temp._sends('F8 the same card again', '[{"t": "workplace:airport-road", "q": "work_load", "v": "1"}]', 'used');
select pg_temp._check('F8 … opening it says nothing about that: a used and an unused card get the same answer', pg_temp._open(pg_temp._code(0, 0)) = pg_temp._open(pg_temp._code(0, 1)) and pg_temp._open(pg_temp._code(0, 0)) ->> 'state' = 'ok');
select pg_temp._sends('F8 … nor does an empty submission', '[]', 'empty');
select pg_temp._sends('F8 … nor one that is not whole', '[{"t": "workplace:airport-road", "q": "work_load", "v": "9"}]', 'invalid');
select pg_temp._check('F8 … nor anything the function cannot read', (select bool_and(public.voice_submit(x) = '{"state": "error"}'::jsonb and public.voice_open(x) = '{"state": "error"}'::jsonb) from (values ('{"p_code": "'), (''), ('{"p_code": "\u0000"}')) v(x)));
select pg_temp._submit(pg_temp._code(1, 0), '[{"t": "workplace:shafa-road", "q": "work_load", "v": "3"}]');
select pg_temp._root();
select pg_temp._check('F9 stored: the answers and comments of both, one card used in each branch', (select count(*) = 7 from internal.voice_answers) and (select count(*) = 2 from internal.voice_inbox) and (select string_agg(branch, ',' order by branch) = 'airport-road,shafa-road' from internal.voice_cards where used));

-- ── G: nothing before the round is closed ──
select pg_temp._as('admin');
select pg_temp._check('G1 while it runs, not even the system admin sees a used card', (select x -> 'used' = 'null'::jsonb and x ->> 'state' = 'running' from jsonb_array_elements(public.voice_rounds() -> 'rounds') x where x ->> 'id' = pg_temp._j('b') -> 'round' ->> 'id'));
select pg_temp._fails('G2 the system admin reads no comment', $$select public.voice_comments_read((pg_temp._j('b') -> 'round' ->> 'id')::uuid)$$, '42501');
select pg_temp._as('reader');
select pg_temp._fails('G2 the reader reads none before it is closed', $$select public.voice_comments_read((pg_temp._j('b') -> 'round' ->> 'id')::uuid)$$, '42501');
select pg_temp._as('edit');
select pg_temp._fails('G2 voice: edit reads none', $$select public.voice_comments_read((pg_temp._j('b') -> 'round' ->> 'id')::uuid)$$, '42501');
select pg_temp._fails('G3 the tables themselves are refused', 'select count(*) from internal.voice_answers', '42501');
select pg_temp._root();
select pg_temp._check('G4 no entry of the audit log speaks of a card used, an answer or a comment', not exists (select 1 from public.audit_log where entity in ('voice_cards', 'voice_answers', 'voice_inbox', 'voice_comments')));

-- ── P: the participation while the round is open (Ahmed, 1 Jan 2027) ──
create function pg_temp._look(p_round text default 'b') returns jsonb language sql volatile as $$ select public.voice_participation((pg_temp._j(p_round) -> 'round' ->> 'id')::uuid) $$;
grant execute on function pg_temp._look(text) to anon, authenticated, service_role;
select pg_temp._as('edit');
select pg_temp._fails('P1 voice: edit does not get it', 'select pg_temp._look()', '42501');
select pg_temp._as('view');
select pg_temp._fails('P1 nor voice: view', 'select pg_temp._look()', '42501');
select pg_temp._as('reader');
select pg_temp._fails('P1 nor a comment reader', 'select pg_temp._look()', '42501');
select pg_temp._as('none');
select pg_temp._fails('P1 nor a user without the section', 'select pg_temp._look()', '42501');
select pg_temp._anon();
select pg_temp._fails('P1 nor anon', 'select pg_temp._look()', '42501');
select pg_temp._root();
select set_config('role', 'service_role', true);
select pg_temp._fails('P1 nor the service role', 'select pg_temp._look()', '42501');
select pg_temp._root();
select pg_temp._check('P1 a refused press saved nothing and is in no log', not exists (select 1 from internal.voice_participation) and not exists (select 1 from public.audit_log where entity = 'voice_participation'));
select pg_temp._as('admin');
select pg_temp._save('p1', pg_temp._look());
select pg_temp._check('P2 the system admin: both branches together, out of the cards issued', (select p ->> 'used' = '2' and p ->> 'total' = '11' and (p ->> 'few')::boolean and (p ->> 'taken_at')::timestamptz = now() from (select pg_temp._j('p1') as p) x), pg_temp._j('p1')::text);
select pg_temp._check('P2 per branch a yes or a no, nothing else', pg_temp._j('p1') -> 'five_or_more' = '{"airport-road": false, "shafa-road": false}'::jsonb and (select string_agg(k, ',' order by k) from jsonb_object_keys(pg_temp._j('p1')) k) = 'few,five_or_more,taken_at,total,used', pg_temp._j('p1')::text);
-- four more evaluations: five cards of Airport Road are used now
select pg_temp._anon();
select pg_temp._check('P3 four more evaluations arrive', (select bool_and(pg_temp._submit(pg_temp._code(0, n), '[{"t": "workplace:airport-road", "q": "work_load", "v": "4"}]') ->> 'state' = 'ok') from generate_series(2, 5) n));
select pg_temp._as('admin');
select pg_temp._check('P3 another press within the hour: the same saved number', pg_temp._look() = pg_temp._j('p1'));
select pg_temp._root();
update internal.voice_participation set taken_at = now() - interval '59 minutes 59 seconds' where round_id = (pg_temp._j('b') -> 'round' ->> 'id')::uuid;
select pg_temp._as('admin');
select pg_temp._check('P3 a second before the hour: still the same', (select p ->> 'used' = '2' and p -> 'five_or_more' = pg_temp._j('p1') -> 'five_or_more' from pg_temp._look() p));
select pg_temp._root();
update internal.voice_participation set taken_at = now() - interval '60 minutes' where round_id = (pg_temp._j('b') -> 'round' ->> 'id')::uuid;
select pg_temp._as('admin');
select pg_temp._save('p2', pg_temp._look());
select pg_temp._check('P4 after the hour: the new number with its own time', (select p ->> 'used' = '6' and p ->> 'total' = '11' and not (p ->> 'few')::boolean and (p ->> 'taken_at')::timestamptz = now() from (select pg_temp._j('p2') as p) x), pg_temp._j('p2')::text);
select pg_temp._check('P4 five used cards turn a branch to «5 and more», one leaves the other under it', pg_temp._j('p2') -> 'five_or_more' = '{"airport-road": true, "shafa-road": false}'::jsonb, pg_temp._j('p2')::text);
select pg_temp._check('P5 the list of rounds still holds no number of the open round', (select x -> 'used' = 'null'::jsonb and x ->> 'state' = 'running' and not x ? 'participation' from jsonb_array_elements(public.voice_rounds() -> 'rounds') x where x ->> 'id' = pg_temp._j('b') -> 'round' ->> 'id'));
select pg_temp._root();
select pg_temp._check('P5 one saved row per round, without any number of a branch', (select count(*) = 1 and bool_and(used = 6 and not exists (select 1 from jsonb_each(five_or_more) e where jsonb_typeof(e.value) <> 'boolean')) from internal.voice_participation)
  and (select string_agg(column_name || ':' || data_type, ',' order by ordinal_position) from information_schema.columns where table_schema = 'internal' and table_name = 'voice_participation') = 'round_id:uuid,taken_at:timestamp with time zone,used:integer,five_or_more:jsonb');
select pg_temp._check('P6 every look is in the audit, by name, without the number', (select count(*) = 4 and bool_and(actor_id = pg_temp._id('admin') and actor_label = 'QA admin' and entity_id = pg_temp._j('b') -> 'round' ->> 'id' and old is null and new is null and branch is null and batch_id is not null) from public.audit_log where entity = 'voice_participation'),
  (select string_agg(coalesce(old::text, '-') || coalesce(new::text, '-'), ' ') from public.audit_log where entity = 'voice_participation'));
select pg_temp._check('P7 looking changed no round, card, answer or comment', (select count(*) filter (where used) = 6 and count(*) = 11 from internal.voice_cards where round_id = (pg_temp._j('b') -> 'round' ->> 'id')::uuid) and (select closes_at = (pg_temp._j('b_armed') -> 'round' ->> 'closes_at')::timestamptz and status = 'armed' from internal.voice_rounds where id = (pg_temp._j('b') -> 'round' ->> 'id')::uuid));
select pg_temp._as('admin');
select pg_temp._fails('P8 not before a round has begun', $$select pg_temp._look('a')$$, 'voice_not_running');
select pg_temp._fails('P8 not of a round that is not there', 'select public.voice_participation(gen_random_uuid())', 'voice_gone');
select pg_temp._fails('P8 nor of no round at all', 'select public.voice_participation(null)', 'voice_gone');
-- a round with cards in one branch only: the sum would be that branch's exact number
select pg_temp._save('p_t', public.voice_round_save(null, pg_temp._today(), 'short', true));
select pg_temp._save('p_cards', public.voice_cards_issue((pg_temp._j('p_t') -> 'round' ->> 'id')::uuid, '{"airport-road": 2, "shafa-road": 0}'));
select public.voice_round_arm((pg_temp._j('p_t') -> 'round' ->> 'id')::uuid);
select pg_temp._anon();
select pg_temp._submit(pg_temp._j('p_cards') -> 'cards' -> 0 -> 'codes' ->> 0, '[{"t": "workplace:airport-road", "q": "work_load", "v": "4"}]');
select pg_temp._as('admin');
select pg_temp._check('P9 cards in one branch only: no number at all, only under five or not', (select p -> 'used' = 'null'::jsonb and p ->> 'total' = '2' and (p ->> 'few')::boolean and p -> 'five_or_more' = '{"airport-road": false}'::jsonb from pg_temp._look('p_t') p), pg_temp._look('p_t')::text);
select public.voice_round_delete((pg_temp._j('p_t') -> 'round' ->> 'id')::uuid);
select pg_temp._look();
select pg_temp._root();
select pg_temp._check('P9 the saved row of a deleted test round goes with the next look', (select count(*) = 1 and bool_and(round_id = (pg_temp._j('b') -> 'round' ->> 'id')::uuid) from internal.voice_participation));

-- ── H: a running round ──
select pg_temp._as('edit');
select pg_temp._fails('H1 no new cards once it runs', $$select public.voice_cards_issue((pg_temp._j('b') -> 'round' ->> 'id')::uuid, '{"airport-road": 5}')$$, 'voice_started');
select pg_temp._fails('H1 not back to a draft', $$select public.voice_round_disarm((pg_temp._j('b') -> 'round' ->> 'id')::uuid)$$, 'voice_started');
select pg_temp._fails('H1 not deleted', $$select public.voice_round_delete((pg_temp._j('b') -> 'round' ->> 'id')::uuid)$$, 'voice_started');
select pg_temp._fails('H2 voice: edit does not extend it', $$select public.voice_round_extend((pg_temp._j('b') -> 'round' ->> 'id')::uuid, 3)$$, '42501');
select pg_temp._as('admin');
select pg_temp._fails('H1 nor by the system admin', $$select public.voice_round_delete((pg_temp._j('b') -> 'round' ->> 'id')::uuid)$$, 'voice_started');
select pg_temp._save('ext', public.voice_round_extend((pg_temp._j('b') -> 'round' ->> 'id')::uuid, 3));
select pg_temp._check('H3 the system admin extends a running round', (pg_temp._j('ext') -> 'round' ->> 'closes_at')::timestamptz = (pg_temp._today() + 1)::timestamp at time zone 'Asia/Riyadh' + interval '3 hours');
select pg_temp._fails('H3 never by more than a day at once', $$select public.voice_round_extend((pg_temp._j('b') -> 'round' ->> 'id')::uuid, 25)$$, 'voice_hours');
select public.voice_round_extend((pg_temp._j('b') -> 'round' ->> 'id')::uuid, 24);
select pg_temp._fails('H3 nor past two days after its date', $$select public.voice_round_extend((pg_temp._j('b') -> 'round' ->> 'id')::uuid, 24)$$, 'voice_hours');
select pg_temp._fails('H4 a round that has not started is not extended', $$select public.voice_round_extend((pg_temp._j('a') -> 'round' ->> 'id')::uuid, 1)$$, 'voice_stopped');
select pg_temp._root();
select pg_temp._check('H5 the extension is in the audit, by name', (select actor_id = pg_temp._id('admin') and old ? 'closes_at' and new ? 'closes_at' from public.audit_log where entity = 'voice_rounds' and entity_id = pg_temp._j('b') -> 'round' ->> 'id' order by id desc limit 1));
select pg_temp._anon();
select pg_temp._check('H6 extended into the next day, the page no longer says «one day only»', (pg_temp._open(pg_temp._code(0, 1)) ->> 'one_day') = 'false');
select pg_temp._root();
select pg_temp._fails('H7 the table itself keeps a started round as it is', $$update internal.voice_rounds set type = 'short' where id = (pg_temp._j('b') -> 'round' ->> 'id')::uuid$$, 'voice_started');
select pg_temp._fails('H7 … and its end never moves back', $$update internal.voice_rounds set closes_at = closes_at - interval '1 hour' where id = (pg_temp._j('b') -> 'round' ->> 'id')::uuid$$, 'voice_stopped');

-- its day passes (only the clock is moved here, with the guard off)
alter table internal.voice_rounds disable trigger voice_rounds_guard;
update internal.voice_rounds set opens_at = now() - interval '25 hours', closes_at = now() - interval '1 hour' where id = (pg_temp._j('b') -> 'round' ->> 'id')::uuid;
alter table internal.voice_rounds enable trigger voice_rounds_guard;
select pg_temp._anon();
select pg_temp._check('H8 after the stop a card gets «ended», used or not', pg_temp._open(pg_temp._code(0, 0)) ->> 'state' = 'ended' and pg_temp._open(pg_temp._code(0, 1)) ->> 'state' = 'ended' and pg_temp._submit(pg_temp._code(0, 1), '[{"t": "workplace:airport-road", "q": "work_load", "v": "4"}]') ->> 'state' = 'ended');
select pg_temp._as('view');
select pg_temp._check('H9 the wrong codes are counted again once no round is open', public.voice_rounds() ->> 'wrong_codes_24h' ~ '^\d+$');
select pg_temp._check('H9 the used cards per branch only now', (select x -> 'used' = '{"airport-road": 5, "shafa-road": 1}'::jsonb and x ->> 'state' = 'stopped' from jsonb_array_elements(public.voice_rounds() -> 'rounds') x where x ->> 'id' = pg_temp._j('b') -> 'round' ->> 'id'));
select pg_temp._as('admin');
select pg_temp._fails('P10 after the stop the participation is refused: the list has the number of each branch', 'select pg_temp._look()', 'voice_not_running');
select pg_temp._fails('H10 a stopped round is never opened again', $$select public.voice_round_extend((pg_temp._j('b') -> 'round' ->> 'id')::uuid, 1)$$, 'voice_stopped');
select pg_temp._fails('H10 nor deleted', $$select public.voice_round_delete((pg_temp._j('b') -> 'round' ->> 'id')::uuid)$$, 'voice_started');
select pg_temp._root();
select pg_temp._fails('H10 nor by the table', $$update internal.voice_rounds set closes_at = now() + interval '1 hour' where id = (pg_temp._j('b') -> 'round' ->> 'id')::uuid$$, 'voice_stopped');
select pg_temp._as('reader');
select pg_temp._fails('G5 stopped is not closed: the reader still reads nothing', $$select public.voice_comments_read((pg_temp._j('b') -> 'round' ->> 'id')::uuid)$$, '42501');

-- ── L: closed (the next session closes; here only the status and one comment are put there) ──
select pg_temp._as('admin');
select public.voice_reader_save(pg_temp._id('reader2'), '{"ar": "قارئ لاحق"}');
select pg_temp._as('reader2');
select public.voice_key_create(repeat('F', 87) || '=', pg_temp._wrap(), pg_temp._wrap());
select pg_temp._root();
insert into internal.voice_comments (round_id, target, question, body) values ((pg_temp._j('b') -> 'round' ->> 'id')::uuid, 'general', 'say_change', '{"v": 1}');
update internal.voice_rounds set status = 'closed' where id = (pg_temp._j('b') -> 'round' ->> 'id')::uuid;
select pg_temp._as('admin');
select pg_temp._fails('P10 nor of a closed round', 'select pg_temp._look()', 'voice_not_running');
select pg_temp._as('reader');
select pg_temp._check('L1 the frozen reader gets the closed round''s ciphertext', (select jsonb_array_length(c -> 'comments') = 1 from public.voice_comments_read((pg_temp._j('b') -> 'round' ->> 'id')::uuid) c));
select pg_temp._as('reader2');
select pg_temp._fails('L2 a reader of later rounds gets nothing of this one', $$select public.voice_comments_read((pg_temp._j('b') -> 'round' ->> 'id')::uuid)$$, '42501');
select pg_temp._as('admin');
select pg_temp._fails('L2 the system admin gets nothing', $$select public.voice_comments_read((pg_temp._j('b') -> 'round' ->> 'id')::uuid)$$, '42501');
select public.voice_reader_remove((pg_temp._j('r1') ->> 'id')::uuid);
select pg_temp._as('reader');
select pg_temp._check('L3 a removed reader keeps the rounds frozen with them …', jsonb_array_length(public.voice_comments_read((pg_temp._j('b') -> 'round' ->> 'id')::uuid) -> 'comments') = 1);
select pg_temp._check('L3 … and is no reader of a later one', public.voice_me() = '{"reader": false}'::jsonb);
select pg_temp._root();
select pg_temp._fails('L4 a closed round never changes again', $$update internal.voice_rounds set status = 'armed' where id = (pg_temp._j('b') -> 'round' ->> 'id')::uuid$$, 'voice_closed');

-- ── J: a test round ──
select pg_temp._as('admin');
select pg_temp._save('t', public.voice_round_save(null, pg_temp._today(), 'short', true));
select pg_temp._save('t_cards', public.voice_cards_issue((pg_temp._j('t') -> 'round' ->> 'id')::uuid, '{"airport-road": 2, "shafa-road": 1}'));
select public.voice_round_arm((pg_temp._j('t') -> 'round' ->> 'id')::uuid);
select pg_temp._anon();
select pg_temp._check('J1 a test round says so', (pg_temp._open(pg_temp._j('t_cards') -> 'cards' -> 0 -> 'codes' ->> 0) ->> 'test')::boolean);
select pg_temp._submit(pg_temp._j('t_cards') -> 'cards' -> 0 -> 'codes' ->> 0, '[{"t": "workplace:airport-road", "q": "work_load", "v": "4"}]');
select pg_temp._root();
select pg_temp._check('D11 from the second round on it asks what got better', (select internal.voice_freeze(r, true)::text like '%work_better%' from internal.voice_rounds r where r.id = (pg_temp._j('a') -> 'round' ->> 'id')::uuid));
select pg_temp._save('before', jsonb_build_object('cards', (select count(*) from internal.voice_cards where round_id <> (pg_temp._j('t') -> 'round' ->> 'id')::uuid), 'answers', (select count(*) from internal.voice_answers where round_id <> (pg_temp._j('t') -> 'round' ->> 'id')::uuid)));
select pg_temp._as('edit');
select pg_temp._fails('J2 only the system admin deletes it', $$select public.voice_round_delete((pg_temp._j('t') -> 'round' ->> 'id')::uuid)$$, '42501');
select pg_temp._as('admin');
select public.voice_round_delete((pg_temp._j('t') -> 'round' ->> 'id')::uuid);
select pg_temp._root();
select pg_temp._check('J3 a running test round is deleted whole: round, cards, answers, comments', not exists (select 1 from internal.voice_rounds where is_test)
  and not exists (select 1 from internal.voice_cards where round_id = (pg_temp._j('t') -> 'round' ->> 'id')::uuid) and not exists (select 1 from internal.voice_answers where round_id = (pg_temp._j('t') -> 'round' ->> 'id')::uuid)
  and not exists (select 1 from internal.voice_inbox where round_id = (pg_temp._j('t') -> 'round' ->> 'id')::uuid));
select pg_temp._check('J3 the real rounds are untouched', (select count(*) from internal.voice_cards) = (pg_temp._j('before') ->> 'cards')::integer and (select count(*) from internal.voice_answers) = (pg_temp._j('before') ->> 'answers')::integer and (select count(*) = 2 from internal.voice_rounds));
select pg_temp._as('edit');
select public.voice_round_delete((pg_temp._j('a') -> 'round' ->> 'id')::uuid);
select pg_temp._check('J4 a real round before its day may be deleted', not exists (select 1 from jsonb_array_elements(public.voice_rounds() -> 'rounds') x where x ->> 'id' = pg_temp._j('a') -> 'round' ->> 'id'));

select pg_temp._root();
select pg_temp._check('E6 wrong codes: a number per hour, nothing else', (select count(*) = 1 and min(n) = 6 from internal.voice_wrong_codes) and (select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns where table_schema = 'internal' and table_name = 'voice_wrong_codes') = 'hour,n', (select string_agg(n::text, ',') from internal.voice_wrong_codes));
select n, test, ok, detail from _r order by n;
rollback;
