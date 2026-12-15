-- Google free booking links — preparation (10 Dec 2026 — migration 20261210100000_google_type_codes; DECISIONS.md
-- 2026-12-10 «Google free booking links: preparation»):
--   C — the codes: every room type of both branches has its code, the expected one; the shape and uniqueness hold; a code
--       once set never changes (a NULL code may still be set once, by a migration);
--   K — site_room_catalog (anon) returns each shown type's type_code;
--   V — visit_source: utm_source=google + utm_medium=free_booking_link → google_free; paid Google stays google.
--   A — visit_source: AI assistants from utm_source or the referrer host (15 Dec 2026).
-- ONE transaction, ROLLED BACK at the end. CI: .github/workflows/server-checks.yml (local database). Never on production.
begin;
set constraints all immediate;

create temp table _r (n serial primary key, test text, ok boolean, detail text);
grant all on _r to authenticated, anon, service_role;
grant usage on sequence _r_n_seq to authenticated, anon, service_role;
create function pg_temp._check(p_test text, p_ok boolean, p_detail text default null) returns void
language sql as $$ insert into _r (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;

create temp table _want (branch text, slug text, code text);
insert into _want values
  ('airport-road', 'twin-room', 'AR-TWIN'), ('airport-road', 'king-room', 'AR-KING'), ('airport-road', 'one-bedroom-suite', 'AR-1BR'),
  ('airport-road', 'two-bedroom-suite', 'AR-2BR'), ('airport-road', 'accessible-room', 'AR-ACC'),
  ('shafa-road', 'king-room', 'SR-KING'), ('shafa-road', 'balcony-room', 'SR-BALC'), ('shafa-road', 'jacuzzi-studio', 'SR-JSTUDIO'),
  ('shafa-road', 'one-bedroom-suite', 'SR-1BR'), ('shafa-road', 'two-bedroom-suite', 'SR-2BR'),
  ('shafa-road', 'two-bedroom-jacuzzi-suite', 'SR-2BRJ'), ('shafa-road', 'accessible-room', 'SR-ACC');

select pg_temp._check('C1 every seeded room type has its expected code',
  not exists (select 1 from _want w left join public.room_types rt on rt.branch = w.branch and rt.slug = w.slug and not rt.is_test
               where rt.type_code is distinct from w.code),
  (select string_agg(w.branch || '/' || w.slug || '=' || coalesce(rt.type_code, 'null'), ', ')
     from _want w left join public.room_types rt on rt.branch = w.branch and rt.slug = w.slug and not rt.is_test
    where rt.type_code is distinct from w.code));

do $$ begin
  update public.room_types set type_code = 'AR-OTHER' where branch = 'airport-road' and slug = 'twin-room' and not is_test;
  perform pg_temp._check('C2 a set code never changes', false, 'the update went through');
exception when others then
  perform pg_temp._check('C2 a set code never changes', sqlerrm = 'type_code_locked', sqlerrm);
end $$;

do $$ begin
  update public.room_types set type_code = null where branch = 'shafa-road' and slug = 'king-room' and not is_test;
  perform pg_temp._check('C3 a set code is never cleared', false, 'the update went through');
exception when others then
  perform pg_temp._check('C3 a set code is never cleared', sqlerrm = 'type_code_locked', sqlerrm);
end $$;

do $$ begin
  insert into public.room_types (branch, slug, name_ar, name_en, capacity, extra_beds_max, type_code)
  values ('shafa-road', 'qa-code-shape', 'اختبار', 'QA', 2, 0, 'sr-lower');
  perform pg_temp._check('C4 the shape is checked', false, 'the insert went through');
exception when others then
  perform pg_temp._check('C4 the shape is checked', sqlstate = '23514', sqlerrm);
end $$;

do $$ begin
  insert into public.room_types (branch, slug, name_ar, name_en, capacity, extra_beds_max, type_code)
  values ('shafa-road', 'qa-code-dup', 'اختبار', 'QA', 2, 0, 'SR-KING');
  perform pg_temp._check('C5 a code is unique', false, 'the insert went through');
exception when others then
  perform pg_temp._check('C5 a code is unique', sqlstate = '23505', sqlerrm);
end $$;

-- a type without a code may get one once (a later migration for a new type)
insert into public.room_types (branch, slug, name_ar, name_en, capacity, extra_beds_max) values ('shafa-road', 'qa-code-new', 'اختبار', 'QA', 2, 0);
update public.room_types set type_code = 'SR-QANEW' where branch = 'shafa-road' and slug = 'qa-code-new';
select pg_temp._check('C6 a NULL code may be set once', (select type_code from public.room_types where branch = 'shafa-road' and slug = 'qa-code-new') = 'SR-QANEW');
-- an update that does not change the code passes (the dashboard's saves and undo)
update public.room_types set type_code = 'SR-QANEW', capacity = 3 where branch = 'shafa-road' and slug = 'qa-code-new';
select pg_temp._check('C7 an update with the same code passes', (select capacity from public.room_types where branch = 'shafa-road' and slug = 'qa-code-new') = 3);
delete from public.room_types where branch = 'shafa-road' and slug = 'qa-code-new';

-- K: the build's catalog, read as anon
set local role anon;
create temp table _cat as select jsonb_array_elements(public.site_room_catalog()) as x;
reset role;
select pg_temp._check('K1 site_room_catalog returns type_code for every shown type',
  not exists (select 1 from _cat c join _want w on w.branch = c.x ->> 'branch' and w.slug = c.x ->> 'slug'
               where (c.x ->> 'on_site')::boolean and (c.x ->> 'type_code') is distinct from w.code)
  and exists (select 1 from _cat c where (c.x ->> 'on_site')::boolean and c.x ? 'type_code'));
select pg_temp._check('K2 a type not shown carries its key only', not exists (select 1 from _cat c where not (c.x ->> 'on_site')::boolean and c.x ? 'type_code'));

-- V: the visit's source
select pg_temp._check('V1 google + free_booking_link → google_free',
  internal.visit_source('{"utm_source": "google", "utm_medium": "free_booking_link", "landing": "/booking/"}'::jsonb, 'website') = 'google_free');
select pg_temp._check('V2 the same, any case and spaces',
  internal.visit_source('{"utm_source": " Google ", "utm_medium": "FREE_BOOKING_LINK"}'::jsonb, 'website') = 'google_free');
select pg_temp._check('V3 google + cpc stays paid Google', internal.visit_source('{"utm_source": "google", "utm_medium": "cpc"}'::jsonb, 'website') = 'google');
select pg_temp._check('V4 google without a medium stays google', internal.visit_source('{"utm_source": "google"}'::jsonb, 'website') = 'google');
select pg_temp._check('V5 a gclid alone stays google', internal.visit_source('{"gclid": true}'::jsonb, 'website') = 'google');
select pg_temp._check('V6 free_booking_link from another source is not Google',
  internal.visit_source('{"utm_source": "bing", "utm_medium": "free_booking_link"}'::jsonb, 'website') = 'utm:bing');
select pg_temp._check('V7 the dashboard and no visit as before',
  internal.visit_source('{"utm_source": "google", "utm_medium": "free_booking_link"}'::jsonb, 'dashboard') = 'dashboard'
  and internal.visit_source(null, 'website') = 'unknown');

-- A: AI assistants as named first-touch sources (15 Dec 2026) — one case per assistant from utm_source and one from the
--    referrer host; hosts exactly or as a subdomain, case-insensitive, never as a substring
create temp table _ai (n int, utm text, ref text, want text);
insert into _ai values
  (1, 'chatgpt.com', 'chatgpt.com', 'ai_chatgpt'), (2, 'chatgpt', 'chat.openai.com', 'ai_chatgpt'),
  (3, 'gemini.google.com', 'gemini.google.com', 'ai_gemini'), (4, 'perplexity.ai', 'www.perplexity.ai', 'ai_perplexity'),
  (5, 'copilot.microsoft.com', 'copilot.microsoft.com', 'ai_copilot'), (6, 'claude.ai', 'claude.ai', 'ai_claude'),
  (7, 'chat.deepseek.com', 'chat.deepseek.com', 'ai_deepseek');
select pg_temp._check('A1 each assistant from utm_source',
  not exists (select 1 from _ai where internal.visit_source(jsonb_build_object('utm_source', utm, 'landing', '/'), 'website') is distinct from want),
  (select string_agg(utm || '=' || coalesce(internal.visit_source(jsonb_build_object('utm_source', utm), 'website'), 'null'), ', ')
     from _ai where internal.visit_source(jsonb_build_object('utm_source', utm), 'website') is distinct from want));
select pg_temp._check('A2 each assistant from the referrer host',
  not exists (select 1 from _ai where internal.visit_source(jsonb_build_object('referrer', ref, 'landing', '/'), 'website') is distinct from want),
  (select string_agg(ref || '=' || coalesce(internal.visit_source(jsonb_build_object('referrer', ref), 'website'), 'null'), ', ')
     from _ai where internal.visit_source(jsonb_build_object('referrer', ref), 'website') is distinct from want));
select pg_temp._check('A3 the bare names and any case',
  internal.visit_source('{"utm_source": "gemini"}', 'website') = 'ai_gemini' and internal.visit_source('{"utm_source": "Perplexity"}', 'website') = 'ai_perplexity'
  and internal.visit_source('{"utm_source": "copilot"}', 'website') = 'ai_copilot' and internal.visit_source('{"utm_source": "claude"}', 'website') = 'ai_claude'
  and internal.visit_source('{"utm_source": "deepseek"}', 'website') = 'ai_deepseek' and internal.visit_source('{"utm_source": " ChatGPT.com "}', 'website') = 'ai_chatgpt'
  and internal.visit_source('{"referrer": "Chat.OpenAI.com"}', 'website') = 'ai_chatgpt');
select pg_temp._check('A4 gemini.google.com is not «بحث مجاني»; google.com still is',
  internal.visit_source('{"referrer": "gemini.google.com"}', 'website') = 'ai_gemini'
  and internal.visit_source('{"referrer": "www.google.com"}', 'website') = 'search');
select pg_temp._check('A5 a Google click id with an AI referrer is still Google',
  internal.visit_source('{"gclid": true, "referrer": "chatgpt.com"}', 'website') = 'google'
  and internal.visit_source('{"gbraid": true, "referrer": "gemini.google.com"}', 'website') = 'google'
  and internal.visit_source('{"wbraid": true, "referrer": "perplexity.ai"}', 'website') = 'google');
select pg_temp._check('A6 never a substring: look-alike hosts and values are not assistants',
  internal.visit_source('{"referrer": "notchatgpt.com"}', 'website') = 'referral'
  and internal.visit_source('{"referrer": "chatgpt.com.evil.net"}', 'website') = 'referral'
  and internal.visit_source('{"referrer": "myclaude.ai"}', 'website') = 'referral'
  and internal.visit_source('{"referrer": "deepseek.com"}', 'website') = 'referral'
  and internal.visit_source('{"utm_source": "chatgpt_ads"}', 'website') = 'utm:chatgpt_ads'
  and internal.visit_source('{"utm_source": "claudette"}', 'website') = 'utm:claudette');
select pg_temp._check('A7 an unknown utm_source is still shown as itself; staff-entered stays the dashboard',
  internal.visit_source('{"utm_source": "partner-x"}', 'website') = 'utm:partner-x'
  and internal.visit_source('{"utm_source": "chatgpt.com"}', 'dashboard') = 'dashboard'
  and internal.visit_source('{"referrer": "claude.ai"}', 'dashboard') = 'dashboard');
select pg_temp._check('A8 a utm_source wins over an AI referrer; an AI utm wins over the Google / Meta rules',
  internal.visit_source('{"utm_source": "facebook", "referrer": "chatgpt.com"}', 'website') = 'meta'
  and internal.visit_source('{"utm_source": "chatgpt.com", "referrer": "www.google.com"}', 'website') = 'ai_chatgpt'
  and internal.visit_source('{"utm_source": "google", "utm_medium": "free_booking_link", "referrer": "gemini.google.com"}', 'website') = 'google_free');
select pg_temp._check('A9 the platform of an assistant is its key', internal.source_platform('ai_chatgpt') = 'ai_chatgpt');

select n, test, ok, detail from _r order by n;
rollback;
