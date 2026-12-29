-- The undo of the repair session (docs/guest-hub/undo-repair29.sql): after it, the seven functions are exactly production's of 30 Dec 2026
-- 00:36 Riyadh (md5 of pg_get_functiondef) the reply rule is as it was,
-- and the check-out card stays corrected (Ahmed, 30 Dec 2026). Local database only; one transaction, rolled back.
begin;
create temp table _r (n int, test text, ok boolean, detail text);
create temp table _card (row jsonb);
insert into _card values
  ('{"archived_at":null,"archived_by":null,"card_kind":"fact","created_at":"2026-12-08T18:28:45.216116+00:00","created_by":null,"draft_origin":null,"expires_on":null,"faq_item_id":null,"first_published_at":"2026-12-08T18:28:45.216116+00:00","id":"78265a4b-4640-4398-a72d-8b889bff8589","is_test":false,"key":"k-ca5dd7d940","learn_by_name":"الفريق","learn_day":"2026-12-08","learn_kind":"staff_reply","learn_no":1,"learn_scope":"shafa-road","learn_short":"الدخول 4:00 عصرًا والمغادرة 2:00 ظهرًا","learn_who":null,"learned_at":"2026-12-08T18:28:45.216116+00:00","live":{"expires_on":null,"key":"k-ca5dd7d940","sort":922,"source":"رد الفريق — الفريق — 8 ديسمبر 2026","source_date":"2026-12-08","text_ar":"موعد الدخول لدينا الساعة 4:00 عصرًا، وموعد المغادرة الساعة 2:00 ظهرًا.","text_en":"Our check-in time is 4:00 PM, and check-out is at 2:00 PM.","title_ar":"موعدا الدخول والمغادرة","title_en":"Check-in and check-out times","topic_keys":["checkin_checkout"],"unit_keys":["shafa-road"]},"price_note":null,"published_at":"2026-12-08T18:28:45.216116+00:00","published_by":null,"replaces_keys":[],"sort":922,"source":"رد الفريق — الفريق — 8 ديسمبر 2026","source_date":"2026-12-08","status":"published","text_ar":"موعد الدخول لدينا الساعة 4:00 عصرًا، وموعد المغادرة الساعة 2:00 ظهرًا.","text_en":"Our check-in time is 4:00 PM, and check-out is at 2:00 PM.","title_ar":"موعدا الدخول والمغادرة","title_en":"Check-in and check-out times","topic_keys":["checkin_checkout"],"unit_keys":["shafa-road"],"updated_at":"2026-12-08T18:28:45.216116+00:00","updated_by":null,"verified_at":"2026-12-08T18:28:45.216116+00:00","verified_by":null}'::jsonb),
  ('{"archived_at":null,"archived_by":null,"card_kind":"rule","created_at":"2026-11-18T09:53:44.123804+00:00","created_by":null,"draft_origin":null,"expires_on":null,"faq_item_id":null,"first_published_at":"2026-11-18T09:53:44.123804+00:00","id":"7b4e9f8d-3b90-4b35-9ef4-6c302b1622bf","is_test":false,"key":"k-d4b0ca0df7","learn_by_name":"أحمد حلمي","learn_day":"2026-11-18","learn_kind":"teach","learn_no":1,"learn_scope":"both","learn_short":"سعر الغرفة: اسأل عن التاريخ وأعطِ سعر لياليه لا أقل سعر","learn_who":null,"learned_at":"2026-11-18T09:53:44.123804+00:00","live":{"expires_on":null,"key":"k-d4b0ca0df7","sort":106,"source":"قاعدة رد — أحمد حلمي — 18 نوفمبر 2026","source_date":"2026-11-18","text_ar":"عند السؤال عن سعر الغرفة: اسأل أولًا عن تاريخي الإقامة، ثم أعطِ أسعار ليالي الإقامة نفسها كما هي فعليًا في الموقع الإلكتروني، ولا تذكر أقل سعر.","text_en":"When asked about the room price: first ask for the stay dates, then give the actual prices for those same nights as shown on the website, and do not quote the lowest price.","title_ar":"الرد على السؤال عن سعر الغرفة","title_en":"Answering a question about the room price","topic_keys":["price","booking_new"],"unit_keys":[]},"price_note":null,"published_at":"2026-11-18T09:53:44.123804+00:00","published_by":null,"replaces_keys":[],"sort":106,"source":"قاعدة رد — أحمد حلمي — 18 نوفمبر 2026","source_date":"2026-11-18","status":"published","text_ar":"عند السؤال عن سعر الغرفة: اسأل أولًا عن تاريخي الإقامة، ثم أعطِ أسعار ليالي الإقامة نفسها كما هي فعليًا في الموقع الإلكتروني، ولا تذكر أقل سعر.","text_en":"When asked about the room price: first ask for the stay dates, then give the actual prices for those same nights as shown on the website, and do not quote the lowest price.","title_ar":"الرد على السؤال عن سعر الغرفة","title_en":"Answering a question about the room price","topic_keys":["price","booking_new"],"unit_keys":[],"updated_at":"2026-11-18T10:01:55.721072+00:00","updated_by":null,"verified_at":"2026-11-18T09:53:44.123804+00:00","verified_by":null}'::jsonb);
-- the two cards as production holds them before the release (without the ids of the people)
insert into public.hub_knowledge_cards
  select (jsonb_populate_record(null::public.hub_knowledge_cards, row)).* from _card;
create temp table _before as select key, to_jsonb(c) - 'updated_at' as row from public.hub_knowledge_cards c where key in ('k-ca5dd7d940', 'k-d4b0ca0df7');
insert into _r select 1, 'both cards are there as production holds them', count(*) = 2, count(*)::text from _before;

\ir ../migrations/20261229110000_guest_hub_card_corrections.sql
insert into _r select 2, 'the correction changes both cards, the published text included', count(*) = 2, count(*)::text
  from public.hub_knowledge_cards c join _before b using (key) where to_jsonb(c) - 'updated_at' <> b.row and c.live ->> 'text_ar' = c.text_ar and c.live ->> 'text_en' = c.text_en;
insert into _r select 3, 'check-out 12:00 noon in both languages', text_ar like '%12:00 ظهرًا%' and text_en like '%12:00 noon%', text_ar from public.hub_knowledge_cards where key = 'k-ca5dd7d940';

\ir ../../docs/guest-hub/undo-repair29.sql
insert into _r select 4, 'the undo puts the reply rule back, every field', count(*) = 1, count(*)::text
  from public.hub_knowledge_cards c join _before b using (key) where key = 'k-d4b0ca0df7' and to_jsonb(c) - 'updated_at' = b.row;
insert into _r select 5, 'the check-out card stays at 12:00 noon: its text and what is published, in both languages', count(*) = 1, count(*)::text
  from public.hub_knowledge_cards where key = 'k-ca5dd7d940' and status = 'published'
   and text_ar = 'موعد الدخول لدينا الساعة 4:00 عصرًا، وموعد المغادرة الساعة 12:00 ظهرًا.' and live ->> 'text_ar' = text_ar
   and text_en = 'Our check-in time is 4:00 PM, and check-out is at 12:00 noon.' and live ->> 'text_en' = text_en;
insert into _r select 10 + row_number() over (order by w.fn), 'the function ' || w.fn || ' is production''s again', md5(pg_get_functiondef(w.fn::regprocedure)) = w.md5, md5(pg_get_functiondef(w.fn::regprocedure))
  from (values ('internal.hub_late_ask(public.hub_messages)', '21568a5c94e176319e5baa8292dd041e'),
               ('internal.hub_open_items(uuid)', '7b2bd98fa368a732530275cc6dfe8c28'),
               ('public.hub_card_job_finish(uuid, jsonb)', '4608e6fbca0217ca7e41c5cfa5e398ab'),
               ('public.hub_decisions_list()', '8da40dd892eca24b989704994094dc01'),
               ('public.hub_ingest_inbound(jsonb)', 'd5cd69122454b870e68e95cb9402388a'),
               ('public.hub_turn_queue(uuid, uuid)', 'a24b4e0c445cc2cf0e46672ae595291f'),
               ('public.hub_unanswered_list(text)', 'dfe4d675ca09ae966c80068003bb7213')) w(fn, md5);
insert into _r select 20, 'the rights did not change: nothing for anon; the dashboard reads its two lists; the rest is the service role''s',
  bool_and(not has_function_privilege('anon', w.fn, 'execute')) and bool_and(has_function_privilege('authenticated', w.fn, 'execute') = w.staff), string_agg(w.fn, ', ')
  from (values ('public.hub_ingest_inbound(jsonb)', false), ('public.hub_turn_queue(uuid, uuid)', false), ('public.hub_card_job_finish(uuid, jsonb)', false), ('public.hub_decisions_list()', true), ('public.hub_unanswered_list(text)', true)) w(fn, staff);

-- 30 Dec 2026: the second release (20261230060000_guest_hub_repair_again) and its undo: the same change and the same way back
create temp table _fns (fn text, md5 text);
insert into _fns values ('internal.hub_late_ask(public.hub_messages)', '21568a5c94e176319e5baa8292dd041e'), ('internal.hub_open_items(uuid)', '7b2bd98fa368a732530275cc6dfe8c28'),
  ('public.hub_card_job_finish(uuid, jsonb)', '4608e6fbca0217ca7e41c5cfa5e398ab'), ('public.hub_decisions_list()', '8da40dd892eca24b989704994094dc01'),
  ('public.hub_ingest_inbound(jsonb)', 'd5cd69122454b870e68e95cb9402388a'), ('public.hub_turn_queue(uuid, uuid)', 'a24b4e0c445cc2cf0e46672ae595291f'),
  ('public.hub_unanswered_list(text)', 'dfe4d675ca09ae966c80068003bb7213');
\ir ../migrations/20261230060000_guest_hub_repair_again.sql
insert into _r select 30, 'the second release changes all seven functions', bool_and(md5(pg_get_functiondef(fn::regprocedure)) <> md5) and count(*) = 7, count(*)::text from _fns;
insert into _r select 31, 'the second release: the reply rule of 29 Dec, published; the check-out card untouched at 12:00 noon', count(*) = 2, count(*)::text from public.hub_knowledge_cards c
 where (key = 'k-d4b0ca0df7' and source = 'قاعدة رد — أحمد — 29 ديسمبر 2026 (بدل قاعدة 18 نوفمبر)' and live ->> 'text_ar' = text_ar and live ->> 'text_en' = text_en and text_ar like '%«يبدأ من»%')
    or (key = 'k-ca5dd7d940' and text_ar like '%12:00 ظهرًا.' and live ->> 'text_ar' = text_ar);
\ir ../../docs/guest-hub/undo-repair29.sql
insert into _r select 32, 'its undo: the seven functions are production''s again', bool_and(md5(pg_get_functiondef(fn::regprocedure)) = md5) and count(*) = 7, count(*)::text from _fns;
insert into _r select 33, 'its undo: the rule as it was, every field; the check-out card still at 12:00 noon', count(*) = 2, count(*)::text from public.hub_knowledge_cards c join _before b using (key)
 where (key = 'k-d4b0ca0df7' and to_jsonb(c) - 'updated_at' = b.row) or (key = 'k-ca5dd7d940' and c.text_ar like '%12:00 ظهرًا.' and c.live ->> 'text_ar' = c.text_ar);

-- a second run changes nothing, and a card edited after the release is left alone
\ir ../../docs/guest-hub/undo-repair29.sql
insert into _r select 21, 'run twice: the rule as it was, the check-out card still at 12:00', count(*) = 2, count(*)::text from public.hub_knowledge_cards c join _before b using (key)
 where (key = 'k-d4b0ca0df7' and to_jsonb(c) - 'updated_at' = b.row) or (key = 'k-ca5dd7d940' and c.text_ar like '%12:00 ظهرًا.' and c.live ->> 'text_ar' = c.text_ar);
update public.hub_knowledge_cards set text_ar = 'نص عدّله أحمد', source = 'تعديل لاحق' where key in ('k-ca5dd7d940', 'k-d4b0ca0df7');
\ir ../../docs/guest-hub/undo-repair29.sql
insert into _r select 22, 'a card edited after the release is left alone', count(*) = 2, count(*)::text from public.hub_knowledge_cards where key in ('k-ca5dd7d940', 'k-d4b0ca0df7') and text_ar = 'نص عدّله أحمد';
select n, test, ok, detail from _r order by n;
rollback;
