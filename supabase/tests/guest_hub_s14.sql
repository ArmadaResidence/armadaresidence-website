-- Guest Hub — the fixes after the first Instagram test (24 Dec 2026; migrations 20261224400000_guest_hub_social_fixes and
-- 20261224500000_guest_hub_s14_bank — DECISIONS.md 2026-12-24):
--   A — the inbox works out the user's units once: the same units as internal.can_conv for every role, the same rows;
--   B — a request for sales from «السوشيال»: stored with a branch, the mobile given in the chat and the extra request;
--   C — «أسعار الخدمات»: the packages' regular prices — nothing recorded by itself, who may record one, «تراجع», the audit;
--   D — the lab items. ONE transaction, ROLLED BACK at the end. Fictional ids and test prices only.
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
insert into _ids values ('admin', gen_random_uuid()), ('recA', gen_random_uuid()), ('view', gen_random_uuid());
insert into auth.users (id, email, aud, role) select id, k || '@sql-hubs14.qa.invalid', 'authenticated', 'authenticated' from _ids where k in ('admin', 'recA', 'view');
insert into public.staff (user_id, full_name, role, branch, active) values
  (pg_temp._id('admin'), 'QA S14 admin', 'admin', null, true),
  (pg_temp._id('recA'), 'QA S14 reception A', 'reception', 'airport-road', true),
  (pg_temp._id('view'), 'QA S14 viewer', 'management', null, true);
insert into public.staff_permissions (user_id, section, level) values
  (pg_temp._id('admin'), 'inbox', 'edit'), (pg_temp._id('admin'), 'settings', 'edit'), (pg_temp._id('admin'), 'knowledge', 'view'),
  (pg_temp._id('recA'), 'inbox', 'edit'), (pg_temp._id('recA'), 'settings', 'edit'), (pg_temp._id('recA'), 'knowledge', 'view'),
  (pg_temp._id('view'), 'inbox', 'none'), (pg_temp._id('view'), 'settings', 'view'), (pg_temp._id('view'), 'knowledge', 'view')
on conflict (user_id, section) do update set level = excluded.level;
update public.settings set value = 'true' where key = 'hub_inbox_on';
insert into _ids select 'u:' || key, id from public.hub_units;
insert into public.hub_unit_members (unit_id, staff_id)
select pg_temp._id('u:' || k), pg_temp._id('admin') from unnest(array['airport-road', 'shafa-road', 'social']) k on conflict do nothing;
-- a reception login wrongly added to «السوشيال» still never reads it (S3)
insert into public.hub_unit_members (unit_id, staff_id)
select pg_temp._id('u:' || k), pg_temp._id('recA') from unnest(array['airport-road', 'social']) k on conflict do nothing;
select pg_temp._service();
select pg_temp._save('store', public.hub_social_channels_store('{"page_id": "100000000000014", "page_name": "QA Page", "ig_id": "17800000000000014", "ig_username": "qa_ig14"}'::jsonb));
select pg_temp._save('in1', public.hub_ingest_social(jsonb_build_object('kind', 'instagram', 'channel', '17800000000000014', 'user', '9300000000000014', 'provider_id', 'mid.qa.s14.1',
  'kind_msg', 'text', 'body', 'عندنا مجموعة')));
select pg_temp._root();
insert into _ids select 'c1', (pg_temp._j('in1') ->> 'conversation_id')::uuid;
insert into public.guest_profiles (id, phone, name, is_test) values (gen_random_uuid(), '+15550200141', 'ضيف الفحص', false);
insert into _ids select 'g2', id from public.guest_profiles where phone = '+15550200141';
insert into public.hub_conversations (guest_profile_id, channel_id, unit_id, state, last_guest_at)
select pg_temp._id('g2'), ch.id, ch.unit_id, 'inquiry', now() from public.hub_channels ch where ch.unit_id = pg_temp._id('u:airport-road') and ch.kind = 'whatsapp' limit 1;
insert into _ids select 'c2', id from public.hub_conversations where guest_profile_id = pg_temp._id('g2');

-- ══ A — the inbox ══
create function pg_temp._same(p_k text) returns boolean language plpgsql as $$
declare v boolean;
begin
  perform pg_temp._as(p_k);
  perform set_config('role', 'postgres', true);  -- the claims stay: the internal helpers read auth.uid()
  select coalesce(bool_and(internal.can_conv(c, 'view') = (c.unit_id = any (internal.hub_visible_units('view')))), false) into v from public.hub_conversations c;
  perform pg_temp._root();
  return v;
end $$;
select pg_temp._check('A1 the units worked out once = internal.can_conv on every conversation, for the admin', pg_temp._same('admin'));
select pg_temp._check('A1 … for a reception login', pg_temp._same('recA'));
select pg_temp._check('A1 … for a user without the inbox', pg_temp._same('view'));
select pg_temp._as('admin');
select pg_temp._save('la', public.hub_inbox_list('{"tab": "all", "limit": 200}'));
select pg_temp._save('lw', public.hub_inbox_list('{"tab": "all", "channel": "whatsapp", "limit": 200}'));
select pg_temp._save('ba', to_jsonb(public.hub_inbox_badge(true)));
select pg_temp._as('recA');
select pg_temp._save('lr', public.hub_inbox_list('{"tab": "all", "limit": 200}'));
select pg_temp._as('view');
select pg_temp._fails('A2 no inbox permission → refused as before', $q$select public.hub_inbox_list('{}'::jsonb)$q$, '42501');
select pg_temp._root();
select pg_temp._check('A3 the admin lists both conversations; the filter «واتساب» only the WhatsApp one',
  (select count(*) = 2 from jsonb_array_elements(pg_temp._j('la') -> 'rows') r where r ->> 'id' in (pg_temp._id('c1')::text, pg_temp._id('c2')::text))
  and (select bool_and(r ->> 'channel_kind' = 'whatsapp') and count(*) filter (where r ->> 'id' = pg_temp._id('c2')::text) = 1 from jsonb_array_elements(pg_temp._j('lw') -> 'rows') r));
select pg_temp._check('A4 the reception lists its branch only, never «السوشيال», in the rows and the units',
  (select count(*) filter (where r ->> 'id' = pg_temp._id('c2')::text) = 1 and count(*) filter (where r ->> 'unit_key' <> 'airport-road') = 0 from jsonb_array_elements(pg_temp._j('lr') -> 'rows') r)
  , pg_temp._j('lr')::text);
select pg_temp._check('A5 the badge counts', jsonb_typeof(pg_temp._j('ba')) = 'number');
select pg_temp._check('A6 hub_inbox_list never asks per conversation', (select prosrc !~ 'can_conv' from pg_proc where oid = 'public.hub_inbox_list(jsonb)'::regprocedure)
  and (select prosrc !~ 'can_conv' from pg_proc where oid = 'public.hub_inbox_badge(boolean)'::regprocedure));

-- ══ B — a request for sales from «السوشيال» ══
insert into public.hub_turns (conversation_id, unit_id, inbound_message_ids, first_inbound_id, status, kind)
select m.conversation_id, c.unit_id, array[m.id], m.id, 'done', 'reply' from public.hub_messages m join public.hub_conversations c on c.id = m.conversation_id
 where m.conversation_id = pg_temp._id('c1') order by m.created_at limit 1 on conflict do nothing;
insert into _ids select 't1', id from public.hub_turns where conversation_id = pg_temp._id('c1') limit 1;
update public.hub_conversations set branch_slug = null where id = pg_temp._id('c1');
select pg_temp._service();
select pg_temp._save('p1', public.hub_partner_from_turn(pg_temp._id('t1'), '{"ref": "AR-20991224-QASA", "kind": "group", "update": false,
  "fields": {"adults": 60, "check_in": "2099-12-20", "check_out": "2099-12-23", "phone": "+15550200142", "extra_request": "جولة سياحية"}}'));
select pg_temp._save('p2', public.hub_partner_from_turn(pg_temp._id('t1'), '{"ref": "AR-20991224-QASA", "kind": "group", "update": true, "fields": {"extra_request": "باص للمجموعة"}}'));
select pg_temp._save('p3', public.hub_partner_from_turn(pg_temp._id('t1'), '{"ref": "AR-20991224-QASA", "kind": "group", "update": true, "fields": {"extra_request": "باص للمجموعة"}}'));
select pg_temp._save('p4', public.hub_partner_from_turn(pg_temp._id('t1'), '{"ref": "AR-20991224-QASB", "kind": "group", "update": false, "fields": {"branch": "shafa-road", "adults": 30}}'));
select pg_temp._root();
select pg_temp._check('B1 no branch named → the enquiry is for both, with the mobile of the chat, the guests and the extra request',
  (select count(*) = 1 and bool_and(branch = 'both' and phone = '+15550200142' and guests = 60 and message like '%انستجرام%' and message like '%جولة سياحية%' and page_url = 'instagram')
     from public.partner_enquiries where ref = 'AR-20991224-QASA'), pg_temp._j('p1')::text);
select pg_temp._check('B2 the sales email has the same branch and note', pg_temp._j('p1') #>> '{mail,branch}' = 'both' and pg_temp._j('p1') #>> '{mail,notes}' like '%جولة سياحية%');
select pg_temp._check('B3 a later extra request joins the message, once',
  (select length(message) - length(replace(message, 'باص للمجموعة', '')) = length('باص للمجموعة') from public.partner_enquiries where ref = 'AR-20991224-QASA'));
select pg_temp._check('B4 the branch the guest named', (select branch = 'shafa-road' from public.partner_enquiries where ref = 'AR-20991224-QASB'));

-- ══ C — «أسعار الخدمات» ══
select pg_temp._check('C1 the migration recorded no price', (select count(*) = 0 from public.service_packages));
insert into public.offers (slug, category, branches, title_ar, title_en, valid_to, live)
values ('qa-packages-s14', 'individuals', '{airport-road,shafa-road}', 'باقات الفحص', 'QA packages', internal.riyadh_today() + 5,
        jsonb_build_object('slug', 'qa-packages-s14', 'kind', 'packages', 'title_ar', 'باقات الفحص', 'title_en', 'QA packages', 'note_ar', 'ملاحظة', 'note_en', 'Note',
          'branches', '["airport-road", "shafa-road"]'::jsonb, 'valid_to', internal.riyadh_today() + 5,
          'packages', '[{"name_ar": "باقة أ", "name_en": "Qa Alpha Package", "price": 101, "was_price": 202, "items_ar": ["بند"], "items_en": ["item"]},
                        {"name_ar": "باقة ب", "name_en": "Qa Beta Package", "price": 303, "items_ar": ["بند"], "items_en": ["item"]}]'::jsonb));
select pg_temp._as('view');
select pg_temp._save('l0', public.hub_service_prices());
select pg_temp._fails('C2 settings: view records no price', $q$select public.service_package_price_set('qa-alpha', 202)$q$, '42501');
select pg_temp._as('recA');
select pg_temp._fails('C2 a single-branch user neither', $q$select public.service_package_price_set('qa-alpha', 202)$q$, '42501');
select pg_temp._fails('C2 no direct write', $q$insert into public.service_packages (id, offer_slug, name_ar, name_en, price) values ('x1', 'x', 'اسم', 'name', 1)$q$, '42501');
select pg_temp._as('admin');
select pg_temp._fails('C3 zero is no price', $q$select public.service_package_price_set('qa-alpha', 0)$q$, 'package_price');
select pg_temp._fails('C3 an unknown package is refused', $q$select public.service_package_price_set('qa-nothing', 5)$q$, 'not_found');
select pg_temp._save('s1', public.service_package_price_set('qa-alpha', 222));
select pg_temp._save('s2', public.service_package_price_set('qa-alpha', 234));
select pg_temp._save('l1', public.hub_service_prices());
select pg_temp._root();
select pg_temp._check('C4 the list: each package of the offer, no regular price until recorded, who may edit',
  (select count(*) = 2 and bool_and(x -> 'price' = 'null'::jsonb and (x ->> 'running')::boolean) from jsonb_array_elements(pg_temp._j('l0') -> 'packages') x where x ->> 'offer' = 'qa-packages-s14')
  and not (pg_temp._j('l0') ->> 'can_edit_packages')::boolean and (pg_temp._j('l1') ->> 'can_edit_packages')::boolean, pg_temp._j('l0')::text);
select pg_temp._check('C5 recorded, changed, the price before handed back for «تراجع», audited',
  pg_temp._j('s1') -> 'before' = 'null'::jsonb and (pg_temp._j('s2') ->> 'before')::numeric = 222
  and (select (x ->> 'price')::numeric = 234 from jsonb_array_elements(pg_temp._j('l1') -> 'packages') x where x ->> 'key' = 'qa-alpha')
  and (select count(*) = 2 from public.audit_log a where a.entity = 'service_packages' and a.entity_id = 'qa-alpha' and a.actor_id = pg_temp._id('admin')));
select pg_temp._check('C6 the package kept with its items and branches',
  (select name_ar = 'باقة أ' and items_ar = '["بند"]'::jsonb and branches = '{airport-road,shafa-road}' from public.service_packages where id = 'qa-alpha'));
update public.offers set archived_at = now(), live = null where slug = 'qa-packages-s14';
select pg_temp._as('admin');
select pg_temp._save('l2', public.hub_service_prices());
select pg_temp._save('s3', public.service_package_price_set('qa-alpha', null));
select pg_temp._root();
select pg_temp._check('C7 the offer gone: the recorded package still listed, not running',
  (select not (x ->> 'running')::boolean and (x ->> 'price')::numeric = 234 from jsonb_array_elements(pg_temp._j('l2') -> 'packages') x where x ->> 'key' = 'qa-alpha'), pg_temp._j('l2') ->> 'packages');
select pg_temp._check('C8 removed', not exists (select 1 from public.service_packages where id = 'qa-alpha') and (pg_temp._j('s3') ->> 'before')::numeric = 234);
select pg_temp._check('C9 the key = the package question''s button', internal.package_key('Silver Package', 1) = 'silver' and internal.package_key('Packages', 3) = 'p3' and internal.package_key(null, 2) = 'p2');

-- ══ D — the lab ══
select pg_temp._check('D1 the fourteen items of 24 Dec 2026', (select count(*) = 14 and bool_and(status = 'active' and jsonb_array_length(expect -> 'steps') = jsonb_array_length(messages)) from public.hub_test_items where 's14' = any (tags)));
select pg_temp._check('D2 every package item carries its own offer, whatever the live offer''s end date',
  (select bool_and(context ->> 'packages' in ('running', 'ended') and jsonb_array_length(context -> 'offers') = 1) from public.hub_test_items where key in ('h11-12', 'h11-14', 'h11-17', 'q067', 's1-04', 's14-20', 's14-21', 's14-22')));

select n, test, ok, detail from _r order by n;
rollback;
