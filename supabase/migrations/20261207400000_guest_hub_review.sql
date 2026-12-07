-- Guest Hub: the conversation review of 30 Nov – 7 Dec 2026 (Ahmed's brief of 7 Dec 2026 — DECISIONS.md 2026-12-07
-- «Guest Hub: the conversation review of 30 Nov – 7 Dec»). Data only: no function, table, switch, mode or licence changes.

-- 1 · fix 9 (4cc8e162): the Shafa Road breakfast card learned from a staff reply on 2 Dec 2026 said breakfast is free.
--     Breakfast is paid at the prices in Settings, the same for guests and visitors (Ahmed, 6 Dec 2026 — the meal plans);
--     no amount is typed here (the price flow and the FAQ read Settings). The card keeps its key, branch and topics.
update public.hub_knowledge_cards
   set title_ar = 'الإفطار في الطابق السفلي — مدفوع، والسعر نفسه لغير النزلاء',
       title_en = 'Breakfast downstairs — paid, the same price for visitors',
       text_ar = 'يُقدَّم الإفطار في الطابق السفلي، وهو مدفوع بأسعار الإفطار المعتمدة، والسعر نفسه للنزلاء ولغير النزلاء.',
       text_en = 'Breakfast is served downstairs. It is paid, at the approved breakfast prices, and the price is the same for guests and visitors.',
       learn_short = 'الإفطار في الطابق السفلي مدفوع، والسعر نفسه لغير النزلاء',
       source = 'تصحيح — أحمد، 7 ديسمبر 2026 (الإفطار مدفوع بأسعار الإعدادات، والسعر نفسه لغير النزلاء — قرار 6 ديسمبر 2026)',
       source_date = date '2026-12-07',
       live = live || jsonb_build_object(
         'title_ar', 'الإفطار في الطابق السفلي — مدفوع، والسعر نفسه لغير النزلاء',
         'title_en', 'Breakfast downstairs — paid, the same price for visitors',
         'text_ar', 'يُقدَّم الإفطار في الطابق السفلي، وهو مدفوع بأسعار الإفطار المعتمدة، والسعر نفسه للنزلاء ولغير النزلاء.',
         'text_en', 'Breakfast is served downstairs. It is paid, at the approved breakfast prices, and the price is the same for guests and visitors.',
         'source', 'تصحيح — أحمد، 7 ديسمبر 2026 (الإفطار مدفوع بأسعار الإعدادات، والسعر نفسه لغير النزلاء — قرار 6 ديسمبر 2026)',
         'source_date', '2026-12-07'),
       updated_at = now()
 where key = 'k-59deaafa6f' and id = '3de59158-2b4c-4fa6-a2e7-acb3941926e5'
   and text_ar = 'يُقدَّم الإفطار لدينا في الطابق السفلي، وهو مجاني.';
