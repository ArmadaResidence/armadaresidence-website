-- Guest Hub: the Shafa Road breakfast card, in full (Ahmed, 7 Dec 2026 in chat — DECISIONS.md 2026-12-07 «Guest Hub: the
-- review lines approved; the breakfast card in full»). Data only: no function, table, switch, mode or licence changes.
-- The hours are content/pricing.json → breakfast.hours_ar (7:00–10:30, both branches); the children's ages are the live
-- Settings (breakfast.child_tiers / meal_child_tiers: free up to 6, half up to 12 — the published FAQ says the same); the
-- same price for visitors is Ahmed's decision of 6 Dec 2026, restated in his brief of 7 Dec 2026. No amount is typed.
update public.hub_knowledge_cards
   set title_ar = 'بوفيه الإفطار — المواعيد والرسوم والأطفال',
       title_en = 'Breakfast buffet — hours, fee and children',
       text_ar = 'يُقدَّم بوفيه الإفطار يوميًا من 7:00 إلى 10:30 صباحًا في الطابق السفلي، وهو اختياري برسوم للشخص في الليلة، والأطفال حتى 6 سنوات مجانًا ومن 7 إلى 12 سنة بنصف الرسوم، والسعر نفسه للنزلاء ولغير النزلاء.',
       text_en = 'The breakfast buffet is served daily from 7:00 to 10:30 am downstairs. It is optional, charged per person per night; children up to 6 eat free and children from 7 to 12 pay half. The price is the same for guests and visitors.',
       learn_short = 'بوفيه الإفطار 7:00–10:30، اختياري، الأطفال حتى 6 مجانًا ومن 7 إلى 12 بنصف الرسوم، والسعر نفسه لغير النزلاء',
       source = 'تصحيح — أحمد، 7 ديسمبر 2026 (المواعيد من content/pricing.json، أعمار الأطفال من الإعدادات، والسعر نفسه لغير النزلاء — قرار 6 ديسمبر 2026)',
       source_date = date '2026-12-07',
       live = live || jsonb_build_object(
         'title_ar', 'بوفيه الإفطار — المواعيد والرسوم والأطفال',
         'title_en', 'Breakfast buffet — hours, fee and children',
         'text_ar', 'يُقدَّم بوفيه الإفطار يوميًا من 7:00 إلى 10:30 صباحًا في الطابق السفلي، وهو اختياري برسوم للشخص في الليلة، والأطفال حتى 6 سنوات مجانًا ومن 7 إلى 12 سنة بنصف الرسوم، والسعر نفسه للنزلاء ولغير النزلاء.',
         'text_en', 'The breakfast buffet is served daily from 7:00 to 10:30 am downstairs. It is optional, charged per person per night; children up to 6 eat free and children from 7 to 12 pay half. The price is the same for guests and visitors.',
         'source', 'تصحيح — أحمد، 7 ديسمبر 2026 (المواعيد من content/pricing.json، أعمار الأطفال من الإعدادات، والسعر نفسه لغير النزلاء — قرار 6 ديسمبر 2026)',
         'source_date', '2026-12-07'),
       updated_at = now()
 where key = 'k-59deaafa6f' and id = '3de59158-2b4c-4fa6-a2e7-acb3941926e5'
   and text_ar = 'يُقدَّم الإفطار في الطابق السفلي، وهو مدفوع بأسعار الإفطار المعتمدة، والسعر نفسه للنزلاء ولغير النزلاء.';
