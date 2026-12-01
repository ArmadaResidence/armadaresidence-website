-- Guest Hub — the conversation's template picker (migration 20261201100000_guest_hub_staff_templates; Ahmed, 1 Dec 2026;
-- DECISIONS.md 2026-12-01): request_follow_up and payment_received, Meta-approved 30 Nov 2026.
--   O — hub_template_options: {{1}} = the guest's first name (the booking name, else the WhatsApp profile name), the
--       language follows the guest's, each template with the languages APPROVED on this number; inbox: edit only;
--   T — hub_send_template: inbox: edit in the unit, the channel's «الإرسال من المركز», never a blocked number, APPROVED for
--       that number and language only; each value checked (the amount digits only, the ref, the lengths); payment_received
--       only with «تم التحقق من وصول التحويل»; one queued row with the body as the guest receives it, the values and the
--       check recorded; the same press twice stores nothing again; a template whose shape takes more than its body refused;
--   R — «إعادة الإرسال» rebuilds the same template with the same values; a failure marks «تعذّر الإرسال».
--   Y — the template reads store the shape; hub_templates_due reads a channel whose sendable template has no shape yet.
-- Every phone is +1555… (fictional). ROLLED BACK. CI: .github/workflows/server-checks.yml (local database).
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
create function pg_temp._as(p_k text) returns void language plpgsql as $$
declare v_sid uuid;
begin
  perform pg_temp._root();
  v_sid := gen_random_uuid();
  insert into auth.sessions (id, user_id, created_at, updated_at) values (v_sid, pg_temp._id(p_k), now(), now());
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
  perform pg_temp._check(p_test, sqlstate = p_state or sqlerrm like p_state || '%', sqlstate || ' ' || sqlerrm);
end $$;

-- ══ fixtures ══
update public.settings set value = 'true'::jsonb where key = 'hub_inbox_on';
insert into _ids values ('recA', gen_random_uuid()), ('recS', gen_random_uuid()), ('viewer', gen_random_uuid());
insert into auth.users (id, email, aud, role) select id, lower(k) || '@sql-hubtpl.qa.invalid', 'authenticated', 'authenticated' from _ids;
insert into public.staff (user_id, full_name, role, branch, active) values
  (pg_temp._id('recA'), 'استقبال طريق المطار QA-T', 'reception', 'airport-road', true),
  (pg_temp._id('recS'), 'استقبال طريق الشفا QA-T', 'reception', 'shafa-road', true),
  (pg_temp._id('viewer'), 'QA-T viewer', 'management', null, true);
update public.staff_permissions set level = 'view' where user_id = pg_temp._id('viewer') and section = 'inbox';
insert into _ids select 'unit', id from public.hub_units where key = 'airport-road';
insert into _ids select 'ch', c.id from public.hub_channels c where c.unit_id = pg_temp._id('unit') and c.provider = 'ycloud' order by c.created_at limit 1;
insert into public.hub_unit_members (unit_id, staff_id) values (pg_temp._id('unit'), pg_temp._id('recA')), (pg_temp._id('unit'), pg_temp._id('viewer')) on conflict do nothing;
update public.hub_channels set verified_at = now(), sending_enabled = true where id = pg_temp._id('ch');
-- the templates as YCloud reports them (body + shape), Arabic and English for request_follow_up, Arabic only for payment_received
delete from public.hub_templates where channel_id = pg_temp._id('ch') and name in ('request_follow_up', 'payment_received');
insert into public.hub_templates (channel_id, name, language, category, status, body, shape) values
  (pg_temp._id('ch'), 'request_follow_up', 'ar', 'UTILITY', 'APPROVED', E'مرحبًا {{1}}،\nنعتذر عن تأخرنا في الرد على طلبك بخصوص {{2}}.', '{"body_vars": 2, "header": null, "buttons": []}'),
  (pg_temp._id('ch'), 'request_follow_up', 'en', 'UTILITY', 'APPROVED', E'Hello {{1}},\nWe apologize regarding {{2}}.', '{"body_vars": 2, "header": null, "buttons": []}'),
  (pg_temp._id('ch'), 'payment_received', 'ar', 'UTILITY', 'APPROVED', E'مرحبًا {{1}}،\nنؤكد استلام مبلغ {{2}} ريال لحجزك رقم {{3}}.', null),
  (pg_temp._id('ch'), 'payment_received', 'en', 'UTILITY', 'PENDING', E'Hello {{1}}, SAR {{2}} for {{3}}.', null);
create function pg_temp._conv(p_k text, p_phone text, p_name text, p_wa text, p_lang text) returns void language plpgsql as $$
declare g uuid; c uuid;
begin
  insert into public.guest_profiles (phone, name, wa_profile_name, language, is_test) values (p_phone, p_name, p_wa, p_lang, false) returning id into g;
  insert into public.hub_conversations (unit_id, channel_id, guest_profile_id, state, window_expires_at, language, is_test)
  values (pg_temp._id('unit'), pg_temp._id('ch'), g, 'inquiry', now() - interval '2 hours', p_lang, false) returning id into c;
  insert into _ids values (p_k, c), (p_k || '_g', g);
end $$;
select pg_temp._conv('c1', '+15550401001', 'سارة أحمد', 'Sara A', 'ar');
select pg_temp._conv('c2', '+15550401002', null, 'John Smith', 'en');

-- ══ O — the options ══
select pg_temp._as('recA');
select pg_temp._save('o1', public.hub_template_options(pg_temp._id('c1')));
select pg_temp._save('o2', public.hub_template_options(pg_temp._id('c2')));
select pg_temp._root();
select pg_temp._check('O1 {{1}} = the booking name''s first word, the guest''s language', pg_temp._j('o1') ->> 'first_name' = 'سارة' and pg_temp._j('o1') ->> 'language' = 'ar', pg_temp._j('o1')::text);
select pg_temp._check('O2 … else the WhatsApp profile name''s first word; English', pg_temp._j('o2') ->> 'first_name' = 'John' and pg_temp._j('o2') ->> 'language' = 'en');
select pg_temp._check('O3 the two templates in order, only the APPROVED languages (payment_received English pending → absent)',
  (select string_agg(x ->> 'name', ',' order by o) from jsonb_array_elements(pg_temp._j('o1') -> 'templates') with ordinality as t(x, o)) = 'request_follow_up,payment_received'
  and pg_temp._j('o1') #> '{templates,0,languages}' ? 'en' and not (pg_temp._j('o1') #> '{templates,1,languages}' ? 'en')
  and (pg_temp._j('o1') #>> '{templates,1,spec,verified}')::boolean, pg_temp._j('o1')::text);
select pg_temp._as('recS');
select pg_temp._fails('O4 another branch''s reception cannot read the options', format('select public.hub_template_options(%L)', pg_temp._id('c1')), 'not_found');

-- ══ T — the send ══
insert into _ids values ('k1', gen_random_uuid()), ('k2', gen_random_uuid()), ('k3', gen_random_uuid());
select pg_temp._as('viewer');
select pg_temp._fails('T1 inbox: view cannot send', format('select public.hub_send_template(%L, %L, %L, %L, %L)', pg_temp._id('c1'), 'request_follow_up', '["سارة","حجز"]', 'ar', gen_random_uuid()), '42501');
select pg_temp._as('recA');
select pg_temp._fails('T2 payment_received without «تم التحقق من وصول التحويل»', format('select public.hub_send_template(%L, %L, %L, %L, %L, false)', pg_temp._id('c1'), 'payment_received', '["سارة","1810","AR-20261201-ABCD"]', 'ar', gen_random_uuid()), 'hub_template_unverified');
select pg_temp._fails('T3 an amount with a separator refused', format('select public.hub_send_template(%L, %L, %L, %L, %L, true)', pg_temp._id('c1'), 'payment_received', '["سارة","1,810","AR-20261201-ABCD"]', 'ar', gen_random_uuid()), '22023');
select pg_temp._fails('T3 … Arabic-Indic digits refused (the dashboard sends Western)', format('select public.hub_send_template(%L, %L, %L, %L, %L, true)', pg_temp._id('c1'), 'payment_received', '["سارة","١٨١٠","AR-20261201-ABCD"]', 'ar', gen_random_uuid()), '22023');
select pg_temp._fails('T3 … a missing value refused', format('select public.hub_send_template(%L, %L, %L, %L, %L)', pg_temp._id('c1'), 'request_follow_up', '["سارة"]', 'ar', gen_random_uuid()), '22023');
select pg_temp._fails('T3 … an empty subject refused', format('select public.hub_send_template(%L, %L, %L, %L, %L)', pg_temp._id('c1'), 'request_follow_up', '["سارة","  "]', 'ar', gen_random_uuid()), '22023');
select pg_temp._fails('T4 a language not APPROVED on this number refused', format('select public.hub_send_template(%L, %L, %L, %L, %L, true)', pg_temp._id('c1'), 'payment_received', '["Sara","1810","AR-20261201-ABCD"]', 'en', gen_random_uuid()), 'hub_template_not_approved');
select pg_temp._fails('T4 … a template outside the picker refused', format('select public.hub_send_template(%L, %L, %L, %L, %L)', pg_temp._id('c1'), 'hub_reply_ready', '["x"]', 'ar', gen_random_uuid()), '22023');
select pg_temp._save('t5', public.hub_send_template(pg_temp._id('c1'), 'payment_received', '["سارة","1810","AR-20261201-ABCD"]', 'ar', pg_temp._id('k1'), true));
select pg_temp._root();
select pg_temp._check('T5 one row to send, from the unit''s number to the guest, after the window too',
  jsonb_array_length(pg_temp._j('t5') -> 'messages') = 1 and (pg_temp._j('t5') #>> '{messages,0,send}')::boolean and pg_temp._j('t5') #>> '{messages,0,template}' = 'payment_received'
  and pg_temp._j('t5') #> '{messages,0,params}' = '["سارة","1810","AR-20261201-ABCD"]'::jsonb and pg_temp._j('t5') ->> 'to' = '+15550401001', pg_temp._j('t5')::text);
select pg_temp._check('T6 the stored row: the body as the guest receives it, the values, the check and who ticked it',
  (select kind = 'template' and author = 'staff' and status = 'queued' and language = 'ar' and body = E'مرحبًا سارة،\nنؤكد استلام مبلغ 1810 ريال لحجزك رقم AR-20261201-ABCD.'
          and payload ->> 'template' = 'payment_received' and (payload ->> 'verified')::boolean and payload ->> 'verified_by' = pg_temp._id('recA')::text and staff_id = pg_temp._id('recA')
     from public.hub_messages where id = (pg_temp._j('t5') #>> '{messages,0,id}')::uuid));
select pg_temp._as('recA');
select pg_temp._save('t7', public.hub_send_template(pg_temp._id('c1'), 'payment_received', '["سارة","1810","AR-20261201-ABCD"]', 'ar', pg_temp._id('k1'), true));
select pg_temp._root();
select pg_temp._check('T7 the same press twice: nothing stored or sent again', (pg_temp._j('t7') ->> 'existing')::boolean and not (pg_temp._j('t7') #>> '{messages,0,send}')::boolean
  and (select count(*) from public.hub_messages where conversation_id = pg_temp._id('c1') and kind = 'template') = 1);
select pg_temp._check('T8 the conversation goes to staff (the same as hub_reply_ready)', (select state = 'human' and owner_kind = 'staff' from public.hub_conversations where id = pg_temp._id('c1')));
select pg_temp._as('recA');
select pg_temp._save('t9', public.hub_send_template(pg_temp._id('c2'), 'request_follow_up', '["John","a room  for\nthe weekend"]', 'en', pg_temp._id('k2')));
select pg_temp._root();
select pg_temp._check('T9 request_follow_up in English: one line per value, the body filled',
  (select body = E'Hello John,\nWe apologize regarding a room for the weekend.' and payload -> 'params' = '["John","a room for the weekend"]'::jsonb and not (payload ? 'verified')
     from public.hub_messages where id = (pg_temp._j('t9') #>> '{messages,0,id}')::uuid));
-- a shape that takes more than the body (a URL variable) is refused
update public.hub_templates set shape = '{"body_vars": 2, "header": null, "buttons": [{"type": "URL", "text": "x", "vars": 1}]}' where channel_id = pg_temp._id('ch') and name = 'request_follow_up' and language = 'ar';
select pg_temp._as('recA');
select pg_temp._fails('T10 a template whose button needs a value refused', format('select public.hub_send_template(%L, %L, %L, %L, %L)', pg_temp._id('c1'), 'request_follow_up', '["سارة","حجز"]', 'ar', gen_random_uuid()), 'hub_template_shape');
select pg_temp._root();
update public.hub_channels set sending_enabled = false where id = pg_temp._id('ch');
select pg_temp._as('recA');
select pg_temp._fails('T11 «الإرسال من المركز» off: nothing leaves', format('select public.hub_send_template(%L, %L, %L, %L, %L, true)', pg_temp._id('c1'), 'payment_received', '["سارة","1810","AR-1234"]', 'ar', gen_random_uuid()), 'hub_sending_off');
select pg_temp._root();
update public.hub_channels set sending_enabled = true where id = pg_temp._id('ch');
update public.guest_profiles set hub_blocked_at = now() where id = pg_temp._id('c2_g');
select pg_temp._as('recA');
select pg_temp._fails('T12 a blocked number: nothing leaves', format('select public.hub_send_template(%L, %L, %L, %L, %L)', pg_temp._id('c2'), 'request_follow_up', '["John","x y"]', 'en', gen_random_uuid()), 'hub_blocked');
select pg_temp._root();
update public.guest_profiles set hub_blocked_at = null where id = pg_temp._id('c2_g');

-- ══ R — a failure and «إعادة الإرسال» ══
select pg_temp._service();
select public.hub_send_finish((pg_temp._j('t5') #>> '{messages,0,id}')::uuid, 'failed', null, 'server_error', 3, 'http 500');
select pg_temp._root();
select pg_temp._check('R1 a failed template marks «تعذّر الإرسال»', (select send_failed_message = (pg_temp._j('t5') #>> '{messages,0,id}')::uuid from public.hub_conversations where id = pg_temp._id('c1')));
select pg_temp._as('recA');
select pg_temp._save('r2', public.hub_send_retry((pg_temp._j('t5') #>> '{messages,0,id}')::uuid));
select pg_temp._root();
select pg_temp._check('R2 «إعادة الإرسال» rebuilds the same template with the same values (and the stored body to check)',
  pg_temp._j('r2') #>> '{messages,0,template}' = 'payment_received' and pg_temp._j('r2') #> '{messages,0,params}' = '["سارة","1810","AR-20261201-ABCD"]'::jsonb
  and pg_temp._j('r2') #>> '{messages,0,body}' like '%{{2}}%' and pg_temp._j('r2') #>> '{messages,0,language}' = 'ar', pg_temp._j('r2')::text);

-- ══ Y — the shape ══
select pg_temp._service();
select public.hub_template_read_store(pg_temp._id('ch'), '{"name": "payment_received", "language": "ar", "status": "APPROVED", "category": "UTILITY", "body": "x {{1}} {{2}} {{3}}", "shape": {"body_vars": 3, "header": null, "buttons": []}}');
select public.hub_template_read_store(pg_temp._id('ch'), '{"name": "payment_received", "language": "ar", "status": "APPROVED", "category": "UTILITY", "body": "x {{1}} {{2}} {{3}}"}');
select pg_temp._root();
select pg_temp._check('Y1 the read stores the shape, and a read without one keeps it', (select shape -> 'body_vars' = '3' from public.hub_templates where channel_id = pg_temp._id('ch') and name = 'payment_received' and language = 'ar'));
update public.hub_templates set shape = null, read_at = now() - interval '1 hour' where channel_id = pg_temp._id('ch') and name = 'payment_received' and language = 'ar';
select pg_temp._service();
select pg_temp._check('Y2 a channel whose sendable template has no shape is read again', public.hub_templates_due() @> jsonb_build_array(jsonb_build_object('channel_id', pg_temp._id('ch'))));

select n, test, ok, detail from _r order by n;
rollback;
