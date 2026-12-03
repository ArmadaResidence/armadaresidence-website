-- Guest Hub — prices per branch on «السوشيال» and the engine's reason on a comment (3 Dec 2026; migration
-- 20261203100000_guest_hub_social_prices — DECISIONS.md 2026-12-03 «Guest Hub: prices per branch on «السوشيال»»):
--   the claims hand the engine «إظهار الأسعار» per branch beside the single value; hub_comment_done writes the engine's
--   reason (a code only) and «التعليقات» reads it; the eight lab cases. ONE transaction, ROLLED BACK at the end. Fictional ids only.
begin;
set constraints all immediate;

create temp table _r (n serial primary key, test text, ok boolean, detail text);
create temp table _res (k text primary key, j jsonb);
grant all on _r, _res to authenticated, anon, service_role;
grant usage on sequence _r_n_seq to authenticated, anon, service_role;
create function pg_temp._check(p_test text, p_ok boolean, p_detail text default null) returns void
language sql as $$ insert into _r (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
create function pg_temp._j(p_k text) returns jsonb language sql stable as $$ select j from _res where k = p_k $$;
create function pg_temp._save(p_k text, p_j jsonb) returns void language sql as $$ insert into _res values (p_k, p_j) on conflict (k) do update set j = excluded.j $$;
create function pg_temp._root() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.headers', '', true);
end $$;
create function pg_temp._service() returns void language plpgsql as $$
begin
  perform pg_temp._root();
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  perform set_config('role', 'service_role', true);
end $$;

-- A. the per-branch map in both claims
update public.settings set value = '{"airport-road": false, "shafa-road": true}'::jsonb where key = 'show_prices';
select pg_temp._save('ctx', public.hub_eval_context('social'));
select pg_temp._save('ctxA', public.hub_eval_context('airport-road'));
select pg_temp._check('A1 «السوشيال»: the single value is both branches together (false), the map per branch beside it',
  (pg_temp._j('ctx') #>> '{settings,show_prices}')::boolean = false
  and pg_temp._j('ctx') #> '{settings,show_prices_by_branch}' = '{"airport-road": false, "shafa-road": true}'::jsonb, pg_temp._j('ctx') #>> '{settings}');
select pg_temp._check('A2 a branch unit keeps its own value', (pg_temp._j('ctxA') #>> '{settings,show_prices}')::boolean = false
  and (pg_temp._j('ctxA') #> '{settings,show_prices_by_branch}') is not null);
select pg_temp._check('A3 the live turn''s claim reads the same map',
  pg_get_functiondef('public.hub_turn_claim(uuid)'::regprocedure) like '%''show_prices_by_branch'', (select s.value from public.settings s where s.key = ''show_prices'')%');

-- B. the engine's reason on a comment
select pg_temp._service();
select pg_temp._save('store', public.hub_social_channels_store('{"page_id": "100000000000077", "page_name": "QA Page 77", "ig_id": "17800000000000077", "ig_username": "qa_ig77"}'::jsonb));
select pg_temp._root();
insert into public.hub_comments (channel_id, kind, comment_id, body, commented_at, is_test)
select ch.id, 'instagram', '18000000000000771', 'qa', now(), true from public.hub_channels ch where ch.provider = 'meta' and ch.kind = 'instagram' and ch.address = '17800000000000077';
insert into public.hub_comments (channel_id, kind, comment_id, body, commented_at, is_test)
select ch.id, 'instagram', '18000000000000772', 'qa', now(), true from public.hub_channels ch where ch.provider = 'meta' and ch.kind = 'instagram' and ch.address = '17800000000000077';
select pg_temp._service();
select pg_temp._save('d1', public.hub_comment_done((select id from public.hub_comments where comment_id = '18000000000000771'),
  '{"class": "price", "language": "ar", "state": "handed_off", "handoff_reason": "comment_question", "answer_reason": "prices_hidden"}'::jsonb));
select pg_temp._save('d2', public.hub_comment_done((select id from public.hub_comments where comment_id = '18000000000000772'),
  '{"class": "price", "language": "ar", "state": "replied", "answer_reason": "Not A Code!"}'::jsonb));
select pg_temp._root();
select pg_temp._check('B1 hub_comment_done writes the engine''s reason, and the comment''s hand-off as before',
  (select answer_reason = 'prices_hidden' and handoff_id is not null from public.hub_comments where comment_id = '18000000000000771'));
select pg_temp._check('B2 anything that is not a code is never stored', (select answer_reason is null from public.hub_comments where comment_id = '18000000000000772'));
select pg_temp._check('B3 the column refuses words', (select count(*) = 1 from pg_constraint where conname = 'hub_comments_answer_reason_check'));
select pg_temp._check('B4 «التعليقات» lists it', pg_get_functiondef('public.hub_comments_list(jsonb)'::regprocedure) like '%''answer_reason'', c.answer_reason%');

-- C. the lab
select pg_temp._check('C1 the eight cases of 3 Dec 2026 on «السوشيال»', (select count(*) = 8 from public.hub_test_items
  where key in ('c2-21', 'c2-22', 'c2-23', 'c2-24', 'c2-25', 'c2-26', 's4-01', 's4-02') and unit_key = 'social' and 'prices-per-branch' = any (tags) and status = 'active'));
select pg_temp._check('C2 the S2e items c2-15 / c2-16 kept as they were', (select count(*) = 2 from public.hub_test_items where key in ('c2-15', 'c2-16') and 's2e' = any (tags)));
select pg_temp._check('C3 c2-22: Airport Road''s prices hidden, no branch → the dates asked', (select expect ->> 'answer' = 'ask' and context #>> '{show_prices,airport-road}' = 'false'
  from public.hub_test_items where key = 'c2-22'));

select n, test, ok, detail from _r order by n;
rollback;
