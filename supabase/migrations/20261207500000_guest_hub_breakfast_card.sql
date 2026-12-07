-- Guest Hub: the Shafa Road breakfast card, in full (Ahmed, 7 Dec 2026 in chat — DECISIONS.md 2026-12-07 «Guest Hub: the
-- review lines approved; the breakfast card in full»). Data only: no function, table, switch, mode or licence changes.
-- Ahmed's own text, word for word: no amount and no age — every amount and age comes from the dashboard Settings (the
-- 6 Dec 2026 rule for copy.md §4.9; the assistant gets the children's tiers from §4.9 line 5). Knowledge cards are not
-- filled from the Settings (only the FAQ answers are, by internal.hub_fill_fees), so the card carries neither. The hours
-- are content/pricing.json → breakfast.hours_ar (7:00–10:30, both branches); the same price for visitors is Ahmed's
-- decision of 6 Dec 2026.
update public.hub_knowledge_cards
   set title_ar = 'بوفيه الإفطار — المواعيد والرسوم',
       title_en = 'Breakfast buffet — hours and fee',
       text_ar = 'يُقدَّم بوفيه الإفطار يوميًا من 7:00 إلى 10:30 صباحًا في الطابق السفلي، وهو اختياري برسوم للشخص، والسعر نفسه للنزلاء ولغير النزلاء، وللأطفال أسعار مخفّضة حسب العمر.',
       text_en = 'The breakfast buffet is served daily from 7:00 to 10:30 am downstairs. It is optional, with a fee per person; the price is the same for guests and visitors, and children have reduced prices by age.',
       learn_short = 'بوفيه الإفطار 7:00–10:30، اختياري برسوم للشخص، والسعر نفسه لغير النزلاء، وللأطفال أسعار مخفّضة حسب العمر',
       source = 'تصحيح — أحمد، 7 ديسمبر 2026 (نصّه حرفيًا؛ المبالغ والأعمار من الإعدادات وحدها)',
       source_date = date '2026-12-07',
       live = live || jsonb_build_object(
         'title_ar', 'بوفيه الإفطار — المواعيد والرسوم',
         'title_en', 'Breakfast buffet — hours and fee',
         'text_ar', 'يُقدَّم بوفيه الإفطار يوميًا من 7:00 إلى 10:30 صباحًا في الطابق السفلي، وهو اختياري برسوم للشخص، والسعر نفسه للنزلاء ولغير النزلاء، وللأطفال أسعار مخفّضة حسب العمر.',
         'text_en', 'The breakfast buffet is served daily from 7:00 to 10:30 am downstairs. It is optional, with a fee per person; the price is the same for guests and visitors, and children have reduced prices by age.',
         'source', 'تصحيح — أحمد، 7 ديسمبر 2026 (نصّه حرفيًا؛ المبالغ والأعمار من الإعدادات وحدها)',
         'source_date', '2026-12-07'),
       updated_at = now()
 where key = 'k-59deaafa6f' and id = '3de59158-2b4c-4fa6-a2e7-acb3941926e5'
   and text_ar = 'يُقدَّم الإفطار في الطابق السفلي، وهو مدفوع بأسعار الإفطار المعتمدة، والسعر نفسه للنزلاء ولغير النزلاء.';
