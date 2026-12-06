-- Meal plans: the two texts of 20261207100000_meal_texts_drafts published (Ahmed, 7 Dec 2026 in chat: «The FAQ question and
-- the policy sentence: approved. Publish both now»). Exactly what «نشر» does in «الأسئلة الشائعة» and «المحتوى والظهور»
-- (faq_publish / content_publish) for these two rows only — on 7 Dec 2026 they were the only pending FAQ item and content
-- field: the question unhidden and its live snapshot written; the policy draft made live with its revision; one site job each.
-- The next deploy builds them. Every UPDATE names its row.

select set_config('app.actor', 'أحمد — اعتماد 7 ديسمبر 2026', true);
select internal.begin_batch();

-- 1. «الأسئلة الشائعة»: the meal-plans question shown and published
update public.faq_items f set hidden = false
 where f.key = 'meal-plans' and f.hidden;
update public.faq_items f set live = internal.faq_snapshot(f), published_at = now(),
       first_published_at = coalesce(f.first_published_at, now())
 where f.key = 'meal-plans' and internal.faq_pending(f) and jsonb_array_length(internal.faq_check(f) -> 'missing') = 0;
insert into public.media_publish_jobs (targets, dry_run, requested_label, is_test)
select '[{"target": "faq", "key": "faq"}]'::jsonb, false, 'أحمد (اعتماد 7 ديسمبر 2026)', false
 where exists (select 1 from public.faq_items f where f.key = 'meal-plans' and f.live is not null and not f.hidden);

-- 2. «السياسات — الدفع والاسترداد: النص»: the draft with the meal-plans sentence made live
update public.content_fields f set live_ar = f.draft_ar, live_en = f.draft_en, published_at = now()
 where f.key = 'policy.payment.body' and internal.content_pending(f)
   and position('خطط الوجبات' in f.draft_ar) > 0 and position('Meal plan prices' in f.draft_en) > 0
   and jsonb_array_length(internal.content_check(f) -> 'missing') = 0;
select internal.content_revision('policy.payment.body', 'publish', f.live_ar, f.live_en)
  from public.content_fields f
 where f.key = 'policy.payment.body' and position('خطط الوجبات' in coalesce(f.live_ar, '')) > 0;
insert into public.media_publish_jobs (targets, dry_run, requested_label, is_test)
select '[{"target": "content", "key": "policy.payment.body"}]'::jsonb, false, 'أحمد (اعتماد 7 ديسمبر 2026)', false
 where exists (select 1 from public.content_fields f where f.key = 'policy.payment.body' and position('خطط الوجبات' in coalesce(f.live_ar, '')) > 0);
