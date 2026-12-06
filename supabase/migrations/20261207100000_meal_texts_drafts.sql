-- Meal plans: two texts for /faq/ and /policies/ as DRAFTS, awaiting Ahmed's approval (Ahmed, 6 Dec 2026 in chat — his
-- wording, «marked awaiting approval», no amounts typed). Nothing here reaches the site: the FAQ item is hidden and never
-- published (a publish of the FAQ page keeps a hidden item off the page), the policy text is a draft beside the live one.
-- Ahmed approves by unhiding the question in «الأسئلة الشائعة» and publishing, and by publishing «الدفع والاسترداد: النص»
-- in «المحتوى والظهور».

-- who: the revision history and the audit name Ahmed's text, not a person who typed it
select set_config('app.actor', 'نص أحمد (6 ديسمبر 2026) — بانتظار الاعتماد', true);

-- 1. «الأسئلة الشائعة»: a new question in «أثناء الإقامة», hidden, unpublished (live NULL)
insert into public.faq_items (key, category, sort, q_ar, q_en, a_ar, a_en, hidden)
select 'meal-plans', 'stay', (select max(x.sort) + 1 from public.faq_items x),
       'هل تتوفر وجبات غداء وعشاء؟',
       'Do you offer lunch and dinner?',
       'نعم، ابتداءً من الأول من يناير 2027 تتوفر خطط وجبات تشمل الإفطار والغداء والعشاء، تختار منها أثناء الحجز ويظهر سعرها في إجمالي حجزك. الأطفال حتى 6 سنوات مجانًا، وحتى 12 سنة بنصف السعر.',
       'Yes. From 1 January 2027, meal plans with breakfast, lunch and dinner are available; you choose one while booking and its price appears in your booking total. Children up to 6 eat free, and up to 12 at half price.',
       true
where not exists (select 1 from public.faq_items x where x.key = 'meal-plans');

-- 2. «المحتوى والظهور» → «السياسات — الدفع والاسترداد: النص»: the draft = the text in force with Ahmed's sentence after its
--    first sentence; the live text is unchanged until he publishes
update public.content_fields f
   set draft_ar = replace(coalesce(f.live_ar, f.seed_ar), 'يُسدَّد المبلغ عند الوصول في الاستقبال.',
                          'يُسدَّد المبلغ عند الوصول في الاستقبال. أسعار خطط الوجبات للشخص في اليوم، وتُضاف إلى إجمالي الحجز.'),
       draft_en = replace(coalesce(f.live_en, f.seed_en), 'Payment is made at reception on arrival.',
                          'Payment is made at reception on arrival. Meal plan prices are per person per day and are added to the booking total.')
 where f.key = 'policy.payment.body'
   and position('يُسدَّد المبلغ عند الوصول في الاستقبال.' in coalesce(f.live_ar, f.seed_ar)) > 0
   and position('Payment is made at reception on arrival.' in coalesce(f.live_en, f.seed_en)) > 0
   and position('خطط الوجبات' in coalesce(f.draft_ar, '')) = 0;

select internal.content_revision('policy.payment.body', 'save', f.draft_ar, f.draft_en)
  from public.content_fields f
 where f.key = 'policy.payment.body' and position('خطط الوجبات' in f.draft_ar) > 0;
