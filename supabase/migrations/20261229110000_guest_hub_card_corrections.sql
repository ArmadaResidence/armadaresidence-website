-- Guest Hub: two published cards, corrected to Ahmed's decisions of 29 Dec 2026 (DECISIONS.md 2026-12-29 «Guest Hub: the repair session»). Data only:
-- no function, table, switch, mode or licence changes, and no guest, booking or conversation row. Each UPDATE names one card and its
-- text of today: a card corrected in the library before this runs is left as it is.
--   1. k-ca5dd7d940 (Shafa Road, learned from a staff reply on 8 Dec) said that check-out is at 2:00 pm. The official time is 12:00
--      noon at both branches, the only one the assistant states (content/policies.json → check_out).
--   2. k-d4b0ca0df7 (a reply rule of 18 Nov): the price asked again without dates now gets the approved «يبدأ من» list, sent by code.
update public.hub_knowledge_cards
   set title_ar = 'موعدا الدخول والمغادرة',
       title_en = 'Check-in and check-out times',
       text_ar = 'موعد الدخول لدينا الساعة 4:00 عصرًا، وموعد المغادرة الساعة 12:00 ظهرًا.',
       text_en = 'Our check-in time is 4:00 PM, and check-out is at 12:00 noon.',
       source = 'تصحيح — أحمد، 29 ديسمبر 2026 (الموعد الرسمي للمغادرة 12:00 ظهرًا في الفرعين)',
       source_date = date '2026-12-29',
       learn_short = 'الدخول 4:00 عصرًا والمغادرة 12:00 ظهرًا',
       live = live || jsonb_build_object(
         'title_ar', 'موعدا الدخول والمغادرة',
         'title_en', 'Check-in and check-out times',
         'text_ar', 'موعد الدخول لدينا الساعة 4:00 عصرًا، وموعد المغادرة الساعة 12:00 ظهرًا.',
         'text_en', 'Our check-in time is 4:00 PM, and check-out is at 12:00 noon.',
         'source', 'تصحيح — أحمد، 29 ديسمبر 2026 (الموعد الرسمي للمغادرة 12:00 ظهرًا في الفرعين)',
         'source_date', '2026-12-29'),
       updated_at = now()
 where key = 'k-ca5dd7d940' and id = '78265a4b-4640-4398-a72d-8b889bff8589' and status = 'published'
   and text_ar = 'موعد الدخول لدينا الساعة 4:00 عصرًا، وموعد المغادرة الساعة 2:00 ظهرًا.';

update public.hub_knowledge_cards
   set title_ar = 'الرد على السؤال عن سعر الغرفة',
       text_ar = 'عند السؤال عن سعر الغرفة: اسأل أولًا عن تاريخي الإقامة، ثم أعطِ أسعار ليالي الإقامة نفسها كما هي فعليًا في الموقع الإلكتروني. وإذا سأل الضيف عن السعر مرة أخرى دون تواريخ، تُرسَل له قائمة «يبدأ من» المعتمدة مع سؤال التواريخ مرة واحدة؛ يرسلها النظام، فلا تكتب أنت أقل سعر.',
       text_en = 'When asked about the room price: first ask for the stay dates, then give the actual prices for those same nights as shown on the website. When the guest asks for the price again without dates, the approved “from” list goes out once with the dates question; the system sends it, so never write a lowest price yourself.',
       source = 'قاعدة رد — أحمد — 29 ديسمبر 2026 (بدل قاعدة 18 نوفمبر)',
       source_date = date '2026-12-29',
       title_en = 'Answering a question about the room price',
       learn_short = 'السؤال عن سعر الغرفة: التواريخ أولًا',
       live = live || jsonb_build_object(
         'title_ar', 'الرد على السؤال عن سعر الغرفة',
         'text_ar', 'عند السؤال عن سعر الغرفة: اسأل أولًا عن تاريخي الإقامة، ثم أعطِ أسعار ليالي الإقامة نفسها كما هي فعليًا في الموقع الإلكتروني. وإذا سأل الضيف عن السعر مرة أخرى دون تواريخ، تُرسَل له قائمة «يبدأ من» المعتمدة مع سؤال التواريخ مرة واحدة؛ يرسلها النظام، فلا تكتب أنت أقل سعر.',
         'text_en', 'When asked about the room price: first ask for the stay dates, then give the actual prices for those same nights as shown on the website. When the guest asks for the price again without dates, the approved “from” list goes out once with the dates question; the system sends it, so never write a lowest price yourself.',
         'source', 'قاعدة رد — أحمد — 29 ديسمبر 2026 (بدل قاعدة 18 نوفمبر)',
         'source_date', '2026-12-29',
         'title_en', 'Answering a question about the room price'),
       updated_at = now()
 where key = 'k-d4b0ca0df7' and id = '7b4e9f8d-3b90-4b35-9ef4-6c302b1622bf' and status = 'published'
   and text_ar = 'عند السؤال عن سعر الغرفة: اسأل أولًا عن تاريخي الإقامة، ثم أعطِ أسعار ليالي الإقامة نفسها كما هي فعليًا في الموقع الإلكتروني، ولا تذكر أقل سعر.';
