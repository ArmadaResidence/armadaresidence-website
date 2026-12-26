-- Guest Hub — the conversation review of 26 Dec 2026 (migration 20261226100000_guest_hub_review26 — DECISIONS.md 2026-12-26):
--   A — the assistant's return: 30 minutes for both branches, no 15-minute cap;
--   B — the automatic phone messages: a Nazeel link and the number's own greeting are no takeover; a human reply still is;
--   C — the cards: the packages go on, the properties in Taif, the Shafa Road classification only for its branch;
--   D — the inbox's language filter: Malay and Indonesian;
--   F — the website's breakfast price: the next dated price;
--   E — the lab items. ONE transaction, ROLLED BACK at the end. Fictional numbers and texts only.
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
insert into _ids values ('admin', gen_random_uuid());
insert into auth.users (id, email, aud, role) select id, k || '@sql-hubr26.qa.invalid', 'authenticated', 'authenticated' from _ids where k = 'admin';
insert into public.staff (user_id, full_name, role, branch, active) values (pg_temp._id('admin'), 'QA R26 admin', 'admin', null, true);
insert into public.staff_permissions (user_id, section, level) values (pg_temp._id('admin'), 'inbox', 'edit') on conflict (user_id, section) do update set level = excluded.level;
insert into public.hub_unit_members (unit_id, staff_id) select id, pg_temp._id('admin') from public.hub_units where key in ('airport-road', 'shafa-road') on conflict do nothing;
update public.settings set value = 'true' where key = 'hub_inbox_on';
insert into _ids select 'ch:' || u.key, c.id from public.hub_channels c join public.hub_units u on u.id = c.unit_id where u.key in ('airport-road', 'shafa-road');
delete from public.hub_phone_auto_texts where channel_id in (pg_temp._id('ch:airport-road'), pg_temp._id('ch:shafa-road'));
insert into public.hub_phone_auto_texts (channel_id, body) values (pg_temp._id('ch:shafa-road'), internal.hub_auto_text('شكرًا لتواصلك مع أرمادا ريزيدنس، اكتب طلبك وسيرد عليك فريق الاستقبال قريبًا بإذن الله.'));
create function pg_temp._in(p_branch text, p_phone text, p_pid text, p_body text, p_at timestamptz) returns jsonb language sql as $$
  select public.hub_ingest_inbound(jsonb_build_object('channel', (select address from public.hub_channels where id = pg_temp._id('ch:' || p_branch)), 'phone', p_phone, 'provider_id', p_pid,
                                                      'sent_at', p_at, 'kind', 'text', 'body', p_body)) $$;
create function pg_temp._echo(p_branch text, p_phone text, p_pid text, p_kind text, p_body text, p_at timestamptz) returns jsonb language sql as $$
  select public.hub_ingest_echo(jsonb_build_object('channel', (select address from public.hub_channels where id = pg_temp._id('ch:' || p_branch)), 'phone', p_phone, 'provider_id', p_pid,
                                                   'sent_at', p_at, 'kind', p_kind, 'body', p_body)) $$;
create function pg_temp._conv(p_k text) returns public.hub_conversations language sql stable as $$ select c from public.hub_conversations c where c.id = (pg_temp._j(p_k) ->> 'conversation_id')::uuid $$;
create function pg_temp._author(p_pid text) returns text language sql stable as $$ select author from public.hub_messages where provider_message_id = p_pid $$;

-- ══ A — 30 minutes ══
select pg_temp._check('A1 both branches at 30 minutes, the default 30', (select count(*) = 2 and bool_and(resume_minutes = 30) from public.hub_team_branches)
  and internal.hub_resume_minutes('no-such-branch') = 30);

-- ══ B — the phone's messages ══
select pg_temp._save('b1', pg_temp._in('shafa-road', '+15550200261', 'R26-1', 'مساء الخير', now() - interval '5 seconds'));
select pg_temp._save('b1e', pg_temp._echo('shafa-road', '+15550200261', 'R26-1E', 'unsupported', null, now() - interval '4 seconds'));
select pg_temp._check('B1 the greeting that arrives as a type we cannot open, a second after the first message: automatic, no takeover',
  (pg_temp._j('b1e') ->> 'auto')::boolean and pg_temp._author('R26-1E') = 'phone_auto' and (pg_temp._conv('b1')).owner_kind is distinct from 'phone', pg_temp._j('b1e')::text);
select pg_temp._save('b2', pg_temp._in('shafa-road', '+15550200262', 'R26-2', 'مرحبا', now() - interval '5 seconds'));
select pg_temp._save('b2e', pg_temp._echo('shafa-road', '+15550200262', 'R26-2E', 'text', E'شكرًا لتواصلك مع أرمادا ريزيدنس،\nاكتب طلبك وسيرد عليك فريق الاستقبال قريبًا.', now() - interval '3 seconds'));
select pg_temp._check('B2 the saved greeting with a small difference: automatic', pg_temp._author('R26-2E') = 'phone_auto' and (pg_temp._conv('b2')).owner_kind is distinct from 'phone', pg_temp._j('b2e')::text);
select pg_temp._save('b3', pg_temp._in('airport-road', '+15550200263', 'R26-3', 'مرحبا', now() - interval '2 hours'));
select pg_temp._save('b3e', pg_temp._echo('airport-road', '+15550200263', 'R26-3E', 'text', 'مرحبًا، للموافقة على العقد يرجى فتح الرابط: https://sign.nazeel.net/a/qa', now()));
select pg_temp._save('b3i', pg_temp._echo('airport-road', '+15550200263', 'R26-3I', 'text', 'نشكر لكم زيارتكم، يمكنكم تحميل الفاتورة: https://inv.nazeel.net/a/qa', now()));
select pg_temp._check('B3 a Nazeel contract or invoice link is automatic whenever it is sent', pg_temp._author('R26-3E') = 'phone_auto' and pg_temp._author('R26-3I') = 'phone_auto'
  and (pg_temp._conv('b3')).owner_kind is distinct from 'phone' and (pg_temp._conv('b3')).last_staff_at is null);
select pg_temp._save('b3h', pg_temp._echo('airport-road', '+15550200263', 'R26-3H', 'text', 'أهلًا بك، غرفتك جاهزة.', now()));
select pg_temp._check('B4 a human reply is still a takeover', pg_temp._author('R26-3H') = 'phone' and (pg_temp._conv('b3')).state = 'human' and (pg_temp._conv('b3')).owner_kind = 'phone');
select pg_temp._save('b5', pg_temp._in('airport-road', '+15550200265', 'R26-5', 'مرحبا', now() - interval '5 seconds'));
select pg_temp._echo('airport-road', '+15550200265', 'R26-5E', 'unsupported', null, now() - interval '4 seconds');
select pg_temp._check('B5 a number without a saved greeting: such a message is a person''s', pg_temp._author('R26-5E') = 'phone');
select pg_temp._save('b6', pg_temp._in('shafa-road', '+15550200266', 'R26-6', 'مرحبا', now() - interval '20 minutes'));
select pg_temp._in('shafa-road', '+15550200266', 'R26-6b', 'هل من رد؟', now() - interval '5 seconds');
select pg_temp._echo('shafa-road', '+15550200266', 'R26-6E', 'unsupported', null, now() - interval '3 seconds');
select pg_temp._check('B6 later in the conversation it is a person''s', pg_temp._author('R26-6E') = 'phone' and (pg_temp._conv('b6')).owner_kind = 'phone');

-- ══ A — the phase ══
update public.hub_conversations set staff_active_at = now() - interval '20 minutes' where id = (pg_temp._conv('b3')).id;
select pg_temp._check('A2 20 minutes after a human reply the assistant stays silent',
  (select internal.hub_human_phase(c, u) is null from public.hub_conversations c join public.hub_units u on u.id = c.unit_id where c.id = (pg_temp._conv('b3')).id));
update public.hub_conversations set staff_active_at = now() - interval '31 minutes' where id = (pg_temp._conv('b3')).id;
select pg_temp._check('A3 31 minutes after it takes the conversation back',
  (select internal.hub_human_phase(c, u) = 'resume' from public.hub_conversations c join public.hub_units u on u.id = c.unit_id where c.id = (pg_temp._conv('b3')).id));

-- ══ C — the cards ══
select pg_temp._check('C1 the two cards published with their new texts, each passing the cards'' own check',
  (select count(*) = 2 and bool_and(status = 'published' and live ->> 'text_ar' = text_ar and live ->> 'text_en' = text_en and jsonb_array_length(internal.hub_card_check(k) -> 'missing') = 0)
     from public.hub_knowledge_cards k where key in ('k-packages-no-jacuzzi', 'k-branches-taif-only')));
select pg_temp._check('C2 no published card says that a package''s price is fixed or that there is no branch in Riyadh',
  not exists (select 1 from public.hub_knowledge_cards where status = 'published' and (live ->> 'text_ar' ~ 'سعر الباقة ثابت|الرياض' or live ->> 'text_en' ~* 'package.{0,40}fixed|riyadh')));
create function pg_temp._keys(j jsonb) returns text[] language sql immutable as $$ select coalesce(array_agg(x ->> 'key'), '{}') from jsonb_array_elements(j -> 'cards') x $$;
select pg_temp._service();
select pg_temp._save('c3a', public.hub_knowledge_for('airport-road', '{classification}', 'ar'));
select pg_temp._save('c3b', public.hub_knowledge_for('shafa-road', '{classification}', 'ar'));
select pg_temp._save('c3c', public.hub_knowledge_for('airport-road', '{classification}', 'ar', 'shafa-road'));
select pg_temp._root();
select pg_temp._check('C3 the Shafa Road classification: its number, or when the guest names Shafa Road — never on Airport Road by itself',
  not ('k-shafa-classification' = any (pg_temp._keys(pg_temp._j('c3a')))) and 'k-shafa-classification' = any (pg_temp._keys(pg_temp._j('c3b'))) and 'k-shafa-classification' = any (pg_temp._keys(pg_temp._j('c3c'))),
  pg_temp._keys(pg_temp._j('c3a'))::text);

-- ══ D — the language filter ══
update public.hub_conversations set language = 'en', guest_language = 'ms' where id = (pg_temp._conv('b1')).id;
update public.hub_conversations set language = 'en', guest_language = 'id' where id = (pg_temp._conv('b2')).id;
update public.hub_conversations set language = 'en', guest_language = null where id = (pg_temp._conv('b6')).id;
select pg_temp._as('admin');
select pg_temp._save('d_' || l, public.hub_inbox_list(jsonb_build_object('tab', 'all', 'language', l))) from unnest(array['ms', 'id', 'en']) l;
select pg_temp._root();
create function pg_temp._rows(j jsonb) returns text[] language sql immutable as $$ select coalesce(array_agg(x ->> 'id'), '{}') from jsonb_array_elements(j -> 'rows') x $$;
select pg_temp._check('D1 Malay, Indonesian and English each list their own guests',
  (pg_temp._j('b1') ->> 'conversation_id') = any (pg_temp._rows(pg_temp._j('d_ms'))) and not ((pg_temp._j('b2') ->> 'conversation_id') = any (pg_temp._rows(pg_temp._j('d_ms'))))
  and (pg_temp._j('b2') ->> 'conversation_id') = any (pg_temp._rows(pg_temp._j('d_id')))
  and (pg_temp._j('b6') ->> 'conversation_id') = any (pg_temp._rows(pg_temp._j('d_en'))) and not ((pg_temp._j('b1') ->> 'conversation_id') = any (pg_temp._rows(pg_temp._j('d_en')))),
  left(pg_temp._j('d_ms')::text, 300));

-- ══ F — the website's breakfast price ══
delete from public.meal_prices where meal = 'breakfast' and effective_from > internal.riyadh_today();
select pg_temp._check('F1 no later price: no validity line', public.site_fees() -> 'breakfast_next' = 'null'::jsonb and (public.site_fees() ->> 'breakfast_adult')::numeric > 0, public.site_fees()::text);
insert into public.meal_prices (branch, meal, effective_from, price) values ('airport-road', 'breakfast', internal.riyadh_today() + 30, 31), ('shafa-road', 'breakfast', internal.riyadh_today() + 30, 31);
select pg_temp._check('F2 the next dated price: its day, the adult price and the children''s',
  (public.site_fees() #>> '{breakfast_next,from}')::date = internal.riyadh_today() + 30 and (public.site_fees() #>> '{breakfast_next,adult}')::numeric = 31
  and (select (t ->> 'price')::numeric = 15.5 from jsonb_array_elements(public.site_fees() #> '{breakfast_next,child_tiers}') t where (t ->> 'max_age')::int = 12), (public.site_fees() -> 'breakfast_next')::text);

-- ══ E — the lab ══
select pg_temp._check('E1 the items of 26 Dec 2026, active; the packages ones carry the bank''s own offer',
  (select count(*) >= 14 and bool_and(status = 'active' and added_from = 'seed') and bool_and(not (context ? 'packages') or jsonb_array_length(context -> 'offers') = 1)
     from public.hub_test_items where 'r26' = any (tags)));
select pg_temp._check('E2 no mode, licence or switch changed by the migration', (select value from public.settings where key = 'hub_extra_languages') = 'false'::jsonb
  and not exists (select 1 from public.hub_units where assistant_mode <> 'off'));

select n, test, ok, detail from _r where not ok order by n;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from _r;
rollback;
