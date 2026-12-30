-- «صوتك» / "Your Voice" — the anonymous monthly staff evaluation (Ahmed, 29–30 Dec 2026 — DECISIONS.md 2026-12-30 «Your
-- Voice»; the whole design and the anonymity rules: docs/your-voice/SPEC.md).
--
-- NEW OBJECTS ONLY, plus the dashboard section `voice` (its row and the system admins' level). No existing table, function,
-- policy or job is changed, and no scheduled job is added. Undo: docs/your-voice/undo.sql.
--
-- What the tables may never hold (SPEC §2): a name, phone, email, department, address, device or time of a rater; a card's
-- code (only its HMAC, keyed from Vault); a link from an answer to a card, to a submission or to another answer.
--   - every answer is its own row: a random uuid, the round, what is rated, the question, the value — no time, no order;
--   - Postgres itself remembers which rows were written together (the hidden xmin) and where (ctid). So a submission does not
--     only add its rows: it writes EVERY row of the round again, in a random order, with new ids, in its one transaction.
--     After each submission all rows of the round — and all its cards — carry the same mark, and the mark says nothing;
--   - comments arrive encrypted for the round's readers (src/lib/voice-crypto.ts); the server sees and stores ciphertext.
-- Nothing here answers a count, an answer or a comment of a round before it is closed; closing is built in the next session.
-- One exception, decided by Ahmed (30 Dec 2026): the number of USED CARDS per branch, only after the round has stopped.
set lock_timeout = '10s';
select set_config('app.actor', 'migration', true);

-- ───────────────────────────────────────────── 1. the dashboard section ─────────────────────────────────────────────
-- none for everyone by default; the system admins get edit. It never opens a comment (those are the frozen readers' alone).
insert into public.sections (key, label_ar, sort, editable, presets, max_level) values
  ('voice', 'صوت الموظفين', 75, true, '{"admin": "edit", "management": "none", "sales": "none", "reception": "none"}', 'edit')
on conflict (key) do nothing;
insert into public.staff_permissions (user_id, section, level)
select s.user_id, 'voice', 'edit' from public.staff s where s.role = 'admin'
on conflict do nothing;

-- ───────────────────────────────────────────── 2. the set-up ─────────────────────────────────────────────
-- its own branch list, apart from the website's `branches`
create table internal.voice_branches (
  key text primary key check (key ~ '^[a-z][a-z0-9-]{1,39}$'),
  names jsonb not null check (names ? 'ar'),
  sort smallint not null default 0,
  active boolean not null default true
);
insert into internal.voice_branches (key, names, sort) values
  ('airport-road', '{"ar": "طريق المطار", "en": "Airport Road"}', 1),
  ('shafa-road', '{"ar": "طريق الشفا", "en": "Shafa Road"}', 2);

-- what can be rated: the management (shared), a department (one branch or shared), a supervisor (one branch, the POSITION
-- only — never a name). The workplace and the hotel of each branch come from the branch list.
create table internal.voice_targets (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('management', 'department', 'supervisor')),
  branch text references internal.voice_branches (key),
  names jsonb not null check (names ? 'ar' and char_length(names ->> 'ar') between 2 and 60),
  sort smallint not null default 0,
  active boolean not null default true,
  check ((kind = 'management' and branch is null) or (kind = 'supervisor' and branch is not null) or kind = 'department')
);
create unique index voice_targets_one_management on internal.voice_targets (kind) where kind = 'management';
insert into internal.voice_targets (kind, branch, names, sort)
select 'department', b.key, d.names, d.sort
  from internal.voice_branches b
 cross join (values
   ('{"ar": "الاستقبال", "en": "Reception"}'::jsonb, 1),
   ('{"ar": "التدبير الفندقي", "en": "Housekeeping"}', 2),
   ('{"ar": "المطعم والمقهى", "en": "Restaurant and café"}', 3),
   ('{"ar": "الصيانة", "en": "Maintenance"}', 4)) d(names, sort);
insert into internal.voice_targets (kind, branch, names, sort) values
  ('management', null, '{"ar": "الإدارة العامة", "en": "General management"}', 0),
  ('department', null, '{"ar": "المبيعات والتسويق", "en": "Sales and marketing"}', 11),
  ('department', null, '{"ar": "الإدارة والمحاسبة", "en": "Administration and accounting"}', 12);

-- the thanks list. Names live only here (and in a round's frozen copy); they are never rated and never audited
create table internal.voice_colleagues (
  id uuid primary key default gen_random_uuid(),
  branch text not null references internal.voice_branches (key),
  name text not null check (char_length(name) between 2 and 60)
);
create unique index voice_colleagues_name on internal.voice_colleagues (branch, name);

-- one row: whom to contact about harassment or danger, per language
create table internal.voice_settings (
  one boolean primary key default true check (one),
  contact jsonb
);
insert into internal.voice_settings (one) values (true);

-- the comment readers: a dashboard account, the title the staff page shows, and the key pair its owner made in the browser.
-- The private key only ever arrives wrapped (by the passphrase, and by the recovery code)
create table internal.voice_readers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete restrict,
  title jsonb not null check (title ? 'ar' and char_length(title ->> 'ar') between 2 and 60),
  public_key text,
  wrapped_pass jsonb,
  wrapped_recovery jsonb,
  key_created_at timestamptz,
  active boolean not null default true,
  check ((public_key is null) = (wrapped_pass is null) and (public_key is null) = (wrapped_recovery is null) and (public_key is null) = (key_created_at is null))
);
create unique index voice_readers_active on internal.voice_readers (user_id) where active;

-- ───────────────────────────────────────────── 3. the question bank ─────────────────────────────────────────────
-- stable keys; a question sits in one section of the short round and one of the full round (NULL = not asked in that type).
-- Texts are data per language: another language is more rows, never a schema change
create table internal.voice_sections (
  key text primary key,
  sort smallint not null
);
create table internal.voice_questions (
  key text primary key check (key ~ '^[a-z][a-z0-9_]{1,39}$'),
  target text not null check (target in ('workplace', 'hotel', 'management', 'department', 'supervisor', 'colleague', 'general')),
  type text not null check (type in ('agree', 'quality', 'freq', 'choice', 'comment', 'thanks')),
  short_section text references internal.voice_sections (key),
  full_section text references internal.voice_sections (key),
  sort smallint not null,
  -- asked only when an earlier round exists («رأيت تحسنًا بعد التقييم السابق»)
  from_second boolean not null default false,
  -- the option keys of a choice, in order; the scales' keys are in voice_scales
  options text[],
  active boolean not null default true,
  check ((type = 'choice') = (options is not null)),
  check (short_section is not null or full_section is not null)
);
create table internal.voice_scales (
  type text primary key check (type in ('agree', 'quality', 'freq')),
  options text[] not null
);
create table internal.voice_texts (
  kind text not null check (kind in ('section', 'question', 'option')),
  key text not null,
  lang text not null check (lang ~ '^[a-z]{2}$'),
  text text not null check (char_length(text) between 1 and 200),
  primary key (kind, key, lang)
);
insert into internal.voice_scales (type, options) values
  ('agree', '{1,2,3,4,5}'), ('quality', '{1,2,3,4,5}'), ('freq', '{never,few,weekly,daily}');

do $seed$
declare
  s jsonb := $json$
{
 "scales": [
  ["agree.1", "لا أوافق إطلاقًا", "Strongly disagree"], ["agree.2", "لا أوافق", "Disagree"], ["agree.3", "محايد", "Not sure"], ["agree.4", "أوافق", "Agree"], ["agree.5", "أوافق تمامًا", "Strongly agree"],
  ["quality.1", "ضعيف جدًا", "Very poor"], ["quality.2", "ضعيف", "Poor"], ["quality.3", "مقبول", "Fair"], ["quality.4", "جيد", "Good"], ["quality.5", "ممتاز", "Very good"],
  ["freq.never", "لم يحدث", "Never"], ["freq.few", "مرة أو مرتين", "Once or twice"], ["freq.weekly", "كل أسبوع", "Every week"], ["freq.daily", "كل يوم تقريبًا", "Almost every day"]
 ],
 "sections": [
  ["workplace", "بيئة العمل", "Your workplace"],
  ["hotel", "الفندق في آخر 30 يومًا", "The hotel in the last 30 days"],
  ["cleaning", "النظافة", "Cleaning"],
  ["upkeep", "الصيانة والسلامة", "Maintenance and safety"],
  ["prices", "الأسعار والحجوزات", "Prices and bookings"],
  ["service", "خدمة الضيف", "Guest service"],
  ["dining", "المطعم والمقهى", "Restaurant and café"],
  ["people", "الإدارة والأقسام", "Management and departments"],
  ["staff", "الموظفون والأقسام", "Staff and departments"],
  ["management", "الإدارة العامة", "General management"],
  ["supervisor", "المسؤول المباشر", "Your direct supervisor"],
  ["last", "كلمة أخيرة", "One last word"]
 ],
 "questions": [
  ["work_load", "workplace", "agree", "workplace", "workplace", false, "حجم العمل والورديات مناسبان", "The amount of work and the shifts are right"],
  ["work_opinion", "workplace", "agree", "workplace", "workplace", false, "أستطيع إبداء رأيي في طريقة أداء عملي", "I can give my opinion on how I do my work"],
  ["work_tools", "workplace", "agree", "workplace", "workplace", false, "أحصل على الأدوات والمساندة التي أحتاجها", "I get the tools and help I need"],
  ["work_respect", "workplace", "agree", "workplace", "workplace", false, "يسود الاحترام بين العاملين", "Staff treat each other with respect"],
  ["work_clear", "workplace", "agree", "workplace", "workplace", false, "أعرف المطلوب مني بوضوح", "I know clearly what I have to do"],
  ["work_told", "workplace", "agree", "workplace", "workplace", false, "أُبلَّغ بأي تغيير يخص عملي في وقت مناسب", "I am told in good time about changes to my work"],
  ["work_better", "workplace", "agree", "workplace", "workplace", true, "رأيت تحسنًا بعد التقييم السابق", "I saw things get better after the last evaluation"],
  ["work_rota", "workplace", "agree", null, "workplace", false, "أعرف جدول وردياتي قبل وقت كافٍ", "I know my shift times early enough"],
  ["work_break", "workplace", "agree", null, "workplace", false, "مكان الراحة وتناول الطعام مناسب", "The place to rest and eat is good"],
  ["work_valued", "workplace", "agree", null, "workplace", false, "يُقدَّر جهدي عندما أؤدي عملي جيدًا", "My effort is valued when I do my work well"],
  ["work_training", "workplace", "agree", null, "workplace", false, "أحصل على تدريب يفيدني في عملي", "I get training that helps me in my work"],
  ["work_recommend", "workplace", "agree", null, "workplace", false, "أنصح صديقًا بالعمل في أرمادا ريزيدنس", "I would tell a friend to work at Armada Residence"],

  ["hotel_clean", "hotel", "quality", "hotel", "hotel", false, "نظافة الغرف والممرات", "Cleanliness of the rooms and corridors"],
  ["hotel_repairs", "hotel", "quality", "hotel", "hotel", false, "سرعة إصلاح الأعطال", "How fast things are repaired"],
  ["hotel_service", "hotel", "quality", "hotel", "hotel", false, "خدمة الضيف من الوصول إلى المغادرة", "Guest service from arrival to departure"],
  ["hotel_dining", "hotel", "quality", "hotel", "hotel", false, "جودة المطعم والمقهى", "Quality of the restaurant and café"],
  ["hotel_staff", "hotel", "quality", "hotel", "hotel", false, "مظهر الموظفين وتعاملهم مع الضيف", "How staff look and how they treat guests"],
  ["hotel_value", "hotel", "quality", "hotel", "hotel", false, "السعر مقابل ما يحصل عليه الضيف", "The price for what the guest gets"],

  ["clean_room", "hotel", "quality", null, "cleaning", false, "نظافة الغرفة عند تسليمها للضيف", "How clean the room is when the guest gets it"],
  ["clean_bathroom", "hotel", "quality", null, "cleaning", false, "نظافة دورات المياه", "How clean the bathrooms are"],
  ["clean_public", "hotel", "quality", null, "cleaning", false, "نظافة المداخل والممرات والمصاعد", "How clean the entrances, corridors and lifts are"],
  ["clean_supplies", "hotel", "quality", null, "cleaning", false, "توفر البياضات ومواد التنظيف في وقتها", "Linen and cleaning supplies are there on time"],
  ["clean_where", "hotel", "choice", null, "cleaning", false, "ما المكان الذي يحتاج إلى اهتمام أكبر؟", "Which place needs more care?",
   [["rooms", "الغرف", "Rooms"], ["bathrooms", "دورات المياه", "Bathrooms"], ["corridors", "الممرات", "Corridors"], ["restaurant", "المطعم", "Restaurant"], ["staff_areas", "أماكن الموظفين", "Staff areas"]]],

  ["fix_speed", "hotel", "quality", null, "upkeep", false, "سرعة إصلاح العطل بعد الإبلاغ عنه", "How fast a fault is repaired after it is reported"],
  ["fix_ac_water", "hotel", "quality", null, "upkeep", false, "التكييف والمياه الساخنة في الغرف", "Air conditioning and hot water in the rooms"],
  ["fix_lifts", "hotel", "quality", null, "upkeep", false, "المصاعد والإنارة والإنترنت", "Lifts, lights and internet"],
  ["fix_again", "hotel", "freq", null, "upkeep", false, "كم مرة عاد العطل نفسه بعد إصلاحه؟", "How often did the same fault come back after repair?"],
  ["fix_emergency", "hotel", "choice", null, "upkeep", false, "أعرف ما أفعله عند الحريق أو الطوارئ", "I know what to do in a fire or an emergency",
   [["yes", "نعم", "Yes"], ["unsure", "لست متأكدًا", "I am not sure"], ["no", "لا", "No"]]],

  ["price_room", "hotel", "quality", null, "prices", false, "سعر الغرفة مقابل ما يحصل عليه الضيف", "The room price for what the guest gets"],
  ["price_dining", "hotel", "quality", null, "prices", false, "أسعار المطعم والمقهى", "Restaurant and café prices"],
  ["price_known", "hotel", "choice", null, "prices", false, "أعرف سعر اليوم والعروض قبل أن يسألني الضيف", "I know today's price and offers before the guest asks",
   [["always", "دائمًا", "Always"], ["sometimes", "أحيانًا", "Sometimes"], ["rarely", "نادرًا", "Rarely"]]],
  ["price_objection", "hotel", "freq", null, "prices", false, "كم مرة سمعت اعتراضًا على السعر؟", "How often did you hear a guest object to the price?"],
  ["price_about", "hotel", "choice", null, "prices", false, "على ماذا يعترض الضيف أكثر؟", "What do guests object to most?",
   [["night", "سعر الليلة", "Price per night"], ["breakfast", "الإفطار", "Breakfast"], ["extra_bed", "السرير الإضافي", "Extra bed"], ["platforms", "فرق السعر بين المنصات", "Different prices on different sites"]]],

  ["guest_checkin", "hotel", "quality", null, "service", false, "سرعة تسجيل الوصول والمغادرة", "Speed of check-in and check-out"],
  ["guest_complaint", "hotel", "quality", null, "service", false, "متابعة شكوى الضيف حتى تُحل", "Following a guest's complaint until it is solved"],
  ["guest_match", "hotel", "quality", null, "service", false, "مطابقة الغرفة لما رآه الضيف عند الحجز", "The room is what the guest saw when booking"],
  ["guest_top", "hotel", "choice", null, "service", false, "ما الشكوى التي تسمعها أكثر من غيرها؟", "Which complaint do you hear most?",
   [["cleaning", "النظافة", "Cleaning"], ["faults", "الأعطال", "Faults"], ["price", "السعر", "Price"], ["waiting", "الانتظار", "Waiting"], ["noise", "الضوضاء", "Noise"]]],

  ["dine_quality", "hotel", "quality", null, "dining", false, "جودة الطعام والمشروبات", "Quality of the food and drinks"],
  ["dine_speed", "hotel", "quality", null, "dining", false, "سرعة تقديم الطلب", "How fast orders are served"],
  ["dine_buffet", "hotel", "quality", null, "dining", false, "تنوع بوفيه الإفطار وتجديده", "Choice at the breakfast buffet and how often it is refilled"],
  ["dine_rooms", "hotel", "quality", null, "dining", false, "خدمة الطلبات إلى الغرف", "Bringing orders to the rooms"],

  ["staff_enough", "workplace", "agree", null, "staff", false, "عدد الموظفين في الوردية يكفي حجم العمل", "There are enough staff on the shift for the work"],
  ["staff_new", "workplace", "agree", null, "staff", false, "يتدرب الموظف الجديد قبل أن يتعامل مع الضيوف", "New staff are trained before they deal with guests"],

  ["mgmt_overall", "management", "quality", "people", "management", false, "التقييم العام للإدارة العامة", "General management overall"],
  ["mgmt_clear", "management", "quality", null, "management", false, "وضوح القرارات والتعليمات", "Decisions and instructions are clear"],
  ["mgmt_fair", "management", "quality", null, "management", false, "العدل في المعاملة", "Fair treatment"],
  ["mgmt_listen", "management", "quality", null, "management", false, "الاستماع إلى الملاحظات والرد عليها", "Listening to comments and answering them"],
  ["mgmt_means", "management", "quality", null, "management", false, "توفير ما يلزم لأداء العمل", "Giving us what we need to do the work"],
  ["mgmt_comment", "management", "comment", null, "management", false, "تعليق على الإدارة العامة", "Comment on general management"],

  ["dept_overall", "department", "quality", "people", "staff", false, "التقييم العام", "Overall"],
  ["dept_help", "department", "quality", null, "staff", false, "التعاون", "Working together"],
  ["dept_speed", "department", "quality", null, "staff", false, "سرعة الاستجابة", "How fast they respond"],
  ["dept_skill", "department", "quality", null, "staff", false, "إتقان العمل", "Quality of their work"],
  ["dept_respect", "department", "quality", null, "staff", false, "الاحترام في التعامل", "Respect"],
  ["dept_comment", "department", "comment", null, "staff", false, "تعليق على هذا القسم", "Comment on this department"],

  ["sup_clear", "supervisor", "quality", null, "supervisor", false, "وضوح التوجيه", "Clear instructions"],
  ["sup_fair", "supervisor", "quality", null, "supervisor", false, "العدل في توزيع العمل", "Sharing the work fairly"],
  ["sup_respect", "supervisor", "quality", null, "supervisor", false, "الاحترام في التعامل", "Respect"],
  ["sup_support", "supervisor", "quality", null, "supervisor", false, "المساندة عند الحاجة", "Help when I need it"],
  ["sup_comment", "supervisor", "comment", null, "supervisor", false, "تعليق على المسؤول المباشر", "Comment on your direct supervisor"],

  ["thanks", "colleague", "thanks", "last", "last", false, "زميل تود أن تشكره", "A colleague you want to thank"],
  ["say_change", "general", "comment", "last", "last", false, "ما أول شيء تقترح تغييره؟", "What is the first thing you would change?"],
  ["say_keep", "general", "comment", null, "last", false, "ما الذي تريد أن نستمر عليه؟", "What should we keep doing?"],
  ["say_idea", "general", "comment", null, "last", false, "فكرة ترضي الضيف أو توفر في التكلفة أو تزيد الحجوزات", "An idea to please guests, save money or bring more bookings"]
 ]
}
$json$;
begin
  insert into internal.voice_texts (kind, key, lang, text)
  select 'option', x.v ->> 0, l.lang, x.v ->> l.i from jsonb_array_elements(s -> 'scales') x(v) cross join (values ('ar', 1), ('en', 2)) l(lang, i);
  insert into internal.voice_sections (key, sort)
  select x.v ->> 0, x.n from jsonb_array_elements(s -> 'sections') with ordinality x(v, n);
  insert into internal.voice_texts (kind, key, lang, text)
  select 'section', x.v ->> 0, l.lang, x.v ->> l.i from jsonb_array_elements(s -> 'sections') x(v) cross join (values ('ar', 1), ('en', 2)) l(lang, i);
  insert into internal.voice_questions (key, target, type, short_section, full_section, sort, from_second, options)
  select x.v ->> 0, x.v ->> 1, x.v ->> 2, x.v ->> 3, x.v ->> 4, x.n, (x.v ->> 5)::boolean,
         case when x.v ->> 2 = 'choice' then array(select o.v ->> 0 from jsonb_array_elements(x.v -> 8) with ordinality o(v, n) order by o.n) end
    from jsonb_array_elements(s -> 'questions') with ordinality x(v, n);
  insert into internal.voice_texts (kind, key, lang, text)
  select 'question', x.v ->> 0, l.lang, x.v ->> l.i from jsonb_array_elements(s -> 'questions') x(v) cross join (values ('ar', 6), ('en', 7)) l(lang, i);
  insert into internal.voice_texts (kind, key, lang, text)
  select 'option', (x.v ->> 0) || '.' || (o.v ->> 0), l.lang, o.v ->> l.i
    from jsonb_array_elements(s -> 'questions') x(v) cross join jsonb_array_elements(x.v -> 8) o(v) cross join (values ('ar', 1), ('en', 2)) l(lang, i)
   where x.v ->> 2 = 'choice';
end $seed$;

-- ───────────────────────────────────────────── 4. the rounds, the cards, what arrives ─────────────────────────────────────────────
-- ONE DAY per round (Ahmed, 30 Dec 2026): 00:00 to 23:59 Riyadh of its date, by itself. One real round per calendar month.
create table internal.voice_rounds (
  id uuid primary key default gen_random_uuid(),
  is_test boolean not null default false,
  date date not null,
  month date not null,
  type text not null check (type in ('short', 'full')),
  -- draft → armed (its copy frozen; it starts and stops by its own hours) → closed (the next session)
  status text not null default 'draft' check (status in ('draft', 'armed', 'closed')),
  opens_at timestamptz not null,
  -- exclusive: 24:00 of the date = «23:59»
  closes_at timestamptz not null,
  -- the cards issued per branch
  cards jsonb not null default '{}'::jsonb,
  -- the full copy made when the round is armed: sections, questions, scales, texts, targets, colleagues, readers, contact
  frozen jsonb,
  check (month = date - (extract(day from date)::integer - 1)),
  check (closes_at > opens_at),
  check ((status = 'draft') = (frozen is null))
);
create unique index voice_rounds_month on internal.voice_rounds (month) where not is_test;

-- a card is the HMAC of its code, its round, its branch and whether it was used. No number, no time
create table internal.voice_cards (
  hash bytea primary key check (octet_length(hash) = 32),
  round_id uuid not null references internal.voice_rounds (id) on delete cascade,
  branch text not null references internal.voice_branches (key),
  used boolean not null default false
);
create index voice_cards_round on internal.voice_cards (round_id);

create table internal.voice_answers (
  id uuid primary key default gen_random_uuid(),
  round_id uuid not null references internal.voice_rounds (id) on delete cascade,
  target text not null,
  question text not null,
  value text not null
);
create index voice_answers_round on internal.voice_answers (round_id);

-- the comments as they arrive (ciphertext), until the round is closed
create table internal.voice_inbox (
  id uuid primary key default gen_random_uuid(),
  round_id uuid not null references internal.voice_rounds (id) on delete cascade,
  target text not null,
  question text not null,
  body jsonb not null
);
create index voice_inbox_round on internal.voice_inbox (round_id);

-- the comments of a closed round, for its readers (filled by the closing of the next session)
create table internal.voice_comments (
  id uuid primary key default gen_random_uuid(),
  round_id uuid not null references internal.voice_rounds (id) on delete cascade,
  target text not null,
  question text not null,
  body jsonb not null
);
create index voice_comments_round on internal.voice_comments (round_id);

-- how many wrong codes were tried in each hour: a number, nothing else
create table internal.voice_wrong_codes (
  hour timestamptz primary key,
  n integer not null default 1
);

-- the key of the cards' HMAC, in Vault only
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'voice_card_key') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'voice_card_key', '«صوتك»: the key of the cards'' HMAC (30 Dec 2026)');
  end if;
end $$;

-- nobody reaches a table: RLS on, no policy, no grant — the functions below are the only doors
do $$
declare t text;
begin
  foreach t in array array['voice_branches', 'voice_targets', 'voice_colleagues', 'voice_settings', 'voice_readers', 'voice_sections', 'voice_questions', 'voice_scales',
                           'voice_texts', 'voice_rounds', 'voice_cards', 'voice_answers', 'voice_inbox', 'voice_comments', 'voice_wrong_codes'] loop
    execute format('alter table internal.%I enable row level security', t);
    execute format('revoke all on internal.%I from public, anon, authenticated, service_role', t);
  end loop;
end $$;
-- the row versions a rewrite leaves behind are cleared at the next pass of autovacuum, not after 20 % of the table
alter table internal.voice_answers set (autovacuum_vacuum_scale_factor = 0, autovacuum_vacuum_threshold = 1);
alter table internal.voice_inbox set (autovacuum_vacuum_scale_factor = 0, autovacuum_vacuum_threshold = 1);
alter table internal.voice_cards set (autovacuum_vacuum_scale_factor = 0, autovacuum_vacuum_threshold = 1);
comment on table internal.voice_answers is '«صوتك»: one answer = one row, tied to nothing. Never add a time, an order, a card, a submission or a user (docs/your-voice/SPEC.md §2).';
comment on table internal.voice_cards is '«صوتك»: only the HMAC of a card''s code. `used` is the one thing a submission writes on it.';

-- the audit: configuration only. Colleagues have their own entry without a name (voice_colleagues_set); cards, answers and
-- comments have none
create trigger voice_targets_audit after insert or update or delete on internal.voice_targets
  for each row execute function internal.audit('kind', 'branch', 'names', 'active');
create trigger voice_readers_audit after insert or update or delete on internal.voice_readers
  for each row execute function internal.audit('user_id', 'title', 'active', 'key_created_at', 'public_key');
create trigger voice_rounds_audit after insert or update or delete on internal.voice_rounds
  for each row execute function internal.audit('is_test', 'date', 'type', 'status', 'closes_at', 'cards');

-- ───────────────────────────────────────────── 5. the rules of a round, held by the table itself ─────────────────────────────────────────────
create function internal.voice_state(r internal.voice_rounds) returns text
language sql stable set search_path = '' as $$
  select case when r.status = 'closed' then 'closed'
              when now() >= r.closes_at then 'stopped'
              when r.status = 'draft' then 'draft'
              when now() < r.opens_at then 'scheduled'
              else 'running' end
$$;

create function internal.voice_round_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_state text := internal.voice_state(old);
begin
  if tg_op = 'DELETE' then
    -- a real round is never deleted once its day has come
    if not old.is_test and old.status <> 'draft' and now() >= old.opens_at then raise exception 'voice_started' using errcode = '22023'; end if;
    return old;
  end if;
  if new.id <> old.id or new.is_test <> old.is_test then raise exception 'voice_fixed' using errcode = '22023'; end if;
  if v_state = 'closed' then raise exception 'voice_closed' using errcode = '22023'; end if;
  if old.status = 'armed' and now() >= old.opens_at then
    -- started: nothing of it changes but its end, and a round that has stopped never opens again
    if new.date <> old.date or new.type <> old.type or new.opens_at <> old.opens_at or new.cards <> old.cards or new.frozen is distinct from old.frozen
       or new.status = 'draft' then raise exception 'voice_started' using errcode = '22023'; end if;
    if new.closes_at < old.closes_at or (v_state = 'stopped' and new.closes_at <> old.closes_at) then raise exception 'voice_stopped' using errcode = '22023'; end if;
  end if;
  return new;
end;
$$;
create trigger voice_rounds_guard before update or delete on internal.voice_rounds for each row execute function internal.voice_round_guard();

create function internal.voice_midnight(p_date date) returns timestamptz
language sql immutable set search_path = '' as $$ select (p_date::timestamp + interval '0 hours') at time zone 'Asia/Riyadh' $$;

-- the texts of one key, every language: {"ar": …, "en": …}
create function internal.voice_text(p_kind text, p_key text) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_object_agg(t.lang, t.text), '{}'::jsonb) from internal.voice_texts t where t.kind = p_kind and t.key = p_key
$$;

create function internal.voice_hash(p_code text) returns bytea
language sql stable set search_path = '' as $$
  select extensions.hmac(convert_to(p_code, 'UTF8'), convert_to(internal.vault_value('voice_card_key'), 'UTF8'), 'sha256')
$$;

-- the copy a round is armed with. p_comments false = no reader has a key: no comment field, no reader line
create function internal.voice_freeze(p_round internal.voice_rounds, p_comments boolean) returns jsonb
language sql stable set search_path = '' as $$
  with q as (
    select x.key, x.target, x.type, x.sort, x.options, case when p_round.type = 'full' then x.full_section else x.short_section end as section
      from internal.voice_questions x
     where x.active
       and (p_comments or x.type <> 'comment')
       and (not x.from_second or exists (select 1 from internal.voice_rounds e where not e.is_test and e.status <> 'draft' and e.date < p_round.date and e.id <> p_round.id))
  )
  select jsonb_build_object(
    'v', 1,
    'type', p_round.type,
    'comments', p_comments,
    'branches', (select jsonb_agg(jsonb_build_object('key', b.key, 'names', b.names) order by b.sort) from internal.voice_branches b where b.active),
    'scales', (select jsonb_object_agg(s.type, (select jsonb_agg(jsonb_build_object('key', o.k, 'names', internal.voice_text('option', s.type || '.' || o.k)) order by o.n)
                                                  from unnest(s.options) with ordinality o(k, n))) from internal.voice_scales s),
    'sections', (select jsonb_agg(jsonb_build_object('key', c.key, 'names', internal.voice_text('section', c.key), 'questions',
                   (select jsonb_agg(jsonb_build_object('key', q.key, 'target', q.target, 'type', q.type, 'names', internal.voice_text('question', q.key))
                                     || case when q.type = 'choice' then jsonb_build_object('options',
                                          (select jsonb_agg(jsonb_build_object('key', o.k, 'names', internal.voice_text('option', q.key || '.' || o.k)) order by o.n)
                                             from unnest(q.options) with ordinality o(k, n))) else '{}'::jsonb end order by q.sort)
                      from q where q.section = c.key)) order by c.sort)
                   from internal.voice_sections c where exists (select 1 from q where q.section = c.key)),
    'targets', (select jsonb_agg(t.j order by t.kind, t.sort, t.key) from (
                  select 'management' as key, x.kind, x.sort, jsonb_build_object('key', 'management', 'kind', 'management', 'branch', null, 'names', x.names) as j
                    from internal.voice_targets x where x.kind = 'management' and x.active
                  union all
                  select x.kind || ':' || x.id, x.kind, x.sort, jsonb_build_object('key', x.kind || ':' || x.id, 'kind', x.kind, 'branch', x.branch, 'names', x.names)
                    from internal.voice_targets x where x.kind <> 'management' and x.active and (p_round.type = 'full' or x.kind <> 'supervisor')) t),
    'colleagues', coalesce((select jsonb_agg(jsonb_build_object('key', 'colleague:' || c.id, 'branch', c.branch, 'name', c.name) order by c.name) from internal.voice_colleagues c), '[]'::jsonb),
    'readers', case when p_comments then coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'title', r.title, 'public_key', r.public_key) order by r.key_created_at, r.id)
                  from internal.voice_readers r where r.active and r.public_key is not null), '[]'::jsonb) else '[]'::jsonb end,
    'contact', (select s.contact from internal.voice_settings s))
$$;

-- ───────────────────────────────────────────── 6. the staff page: two functions, POST only, anon only ─────────────────────────────────────────────
-- A failure answers a state, never an error: an error would reach the database's log with its context. What is logged is the
-- SQLSTATE alone. For the same reason each takes the request's raw body as ONE unnamed text (Content-Type: text/plain) and
-- reads the JSON itself: a body PostgREST or Postgres stumbles over before the function runs would be quoted in the log.

create function internal.voice_wrong() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_hour timestamptz := date_trunc('hour', now());
begin
  insert into internal.voice_wrong_codes as w (hour) values (v_hour) on conflict (hour) do update set n = w.n + 1;
  delete from internal.voice_wrong_codes where hour < v_hour - interval '90 days';
  return jsonb_build_object('state', 'wrong');
end;
$$;

-- the code as printed or typed → the card's HMAC (NULL = not a code)
create function internal.voice_card(p_code text) returns bytea
language sql stable security definer set search_path = '' as $$
  select case when c.code ~ '^[A-HJKMNP-Z2-9]{12}$' then internal.voice_hash(c.code) end
    from (select upper(regexp_replace(left(coalesce(p_code, ''), 40), '[^A-Za-z0-9]', '', 'g')) as code) c
$$;

-- what the round lets a card do now: ok | not_started | ended
create function internal.voice_gate(r internal.voice_rounds) returns text
language sql stable set search_path = '' as $$
  select case internal.voice_state(r) when 'closed' then 'ended' when 'stopped' then 'ended' when 'running' then 'ok' else 'not_started' end
$$;

-- body {"p_code": …}. It never says that a card is USED: whoever kept a copy of the codes could otherwise watch, card by card and
-- minute by minute, who has taken part. That answer comes only from voice_submit, and only to a complete evaluation
create function public.voice_open(text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_hash bytea;
  c internal.voice_cards;
  r internal.voice_rounds;
  v_gate text;
  f jsonb;
begin
  if coalesce(current_setting('request.method', true), 'POST') <> 'POST' then return jsonb_build_object('state', 'error'); end if;
  if octet_length($1) > 20000 then return internal.voice_wrong(); end if;
  v_hash := internal.voice_card($1::jsonb ->> 'p_code');
  if v_hash is not null then select * into c from internal.voice_cards x where x.hash = v_hash; end if;
  if c.hash is null then return internal.voice_wrong(); end if;
  select * into r from internal.voice_rounds x where x.id = c.round_id;
  v_gate := internal.voice_gate(r);
  if v_gate <> 'ok' then return jsonb_build_object('state', v_gate, 'date', r.date, 'test', r.is_test); end if;
  f := r.frozen;
  return jsonb_build_object(
    'state', 'ok', 'round', r.id, 'test', r.is_test, 'type', r.type, 'date', r.date,
    -- extended into another day (an outage): the page does not say «يوم {date} فقط»
    'one_day', r.closes_at <= internal.voice_midnight(r.date + 1),
    'branch', (select b.v from jsonb_array_elements(f -> 'branches') b(v) where b.v ->> 'key' = c.branch),
    'scales', f -> 'scales', 'sections', f -> 'sections',
    'targets', coalesce((select jsonb_agg(t.v - 'branch' order by t.n) from jsonb_array_elements(f -> 'targets') with ordinality t(v, n)
                          where t.v ->> 'branch' is null or t.v ->> 'branch' = c.branch), '[]'::jsonb),
    'colleagues', coalesce((select jsonb_agg(t.v - 'branch' order by t.n) from jsonb_array_elements(f -> 'colleagues') with ordinality t(v, n) where t.v ->> 'branch' = c.branch), '[]'::jsonb),
    'readers', f -> 'readers', 'contact', f -> 'contact');
exception when others then
  raise warning 'voice_open: %', sqlstate;
  return jsonb_build_object('state', 'error');
end;
$$;

-- is this the shape of one encrypted comment (src/lib/voice-crypto.ts), for exactly the round's readers?
create function internal.voice_body_ok(p jsonb, p_readers jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(
    jsonb_typeof(p) = 'object' and (select count(*) = 4 and bool_and(k in ('v', 'iv', 'ct', 'keys')) from jsonb_object_keys(p) k)
    and p -> 'v' = '1'::jsonb
    and p ->> 'iv' ~ '^[A-Za-z0-9+/]{16}$'
    -- 2048 padded bytes + the 16 of GCM's tag, always the same length
    and char_length(p ->> 'ct') = 2752 and p ->> 'ct' ~ '^[A-Za-z0-9+/]+$'
    and jsonb_typeof(p -> 'keys') = 'array' and jsonb_array_length(p -> 'keys') = jsonb_array_length(p_readers)
    and not exists (
      select 1 from jsonb_array_elements(p_readers) with ordinality r(v, n)
       where not coalesce((select jsonb_typeof(k.v) = 'object' and (select count(*) = 4 and bool_and(kk in ('r', 'epk', 'iv', 'k')) from jsonb_object_keys(k.v) kk)
                                  and k.v ->> 'r' = r.v ->> 'id' and k.v ->> 'epk' ~ '^[A-Za-z0-9+/]{87}=$'
                                  and k.v ->> 'iv' ~ '^[A-Za-z0-9+/]{16}$' and k.v ->> 'k' ~ '^[A-Za-z0-9+/]{64}$'
                             from jsonb_array_elements(p -> 'keys') with ordinality k(v, n) where k.n = r.n), false)), false)
$$;

-- body {"p_code", "p_answers": [{"t": target, "q": question, "v": value}], "p_comments": [{"t", "q", "c": the encrypted comment}]}
create function public.voice_submit(text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  p_body jsonb;
  p_answers jsonb;
  p_comments jsonb;
  v_hash bytea;
  c internal.voice_cards;
  r internal.voice_rounds;
  v_gate text;
  f jsonb;
  v_n integer;
  v_ok integer;
begin
  if coalesce(current_setting('request.method', true), 'POST') <> 'POST' then return jsonb_build_object('state', 'error'); end if;
  -- 400 short answers and 60 comments of a fixed length are far under this
  if octet_length($1) > 1000000 then return jsonb_build_object('state', 'invalid'); end if;
  p_body := $1::jsonb;
  p_answers := p_body -> 'p_answers';
  p_comments := coalesce(p_body -> 'p_comments', '[]'::jsonb);
  v_hash := internal.voice_card(p_body ->> 'p_code');
  if v_hash is not null then select * into c from internal.voice_cards x where x.hash = v_hash; end if;
  if c.hash is null then return internal.voice_wrong(); end if;
  select * into r from internal.voice_rounds x where x.id = c.round_id;
  v_gate := internal.voice_gate(r);
  if v_gate <> 'ok' then return jsonb_build_object('state', v_gate, 'date', r.date, 'test', r.is_test); end if;
  f := r.frozen;

  -- the whole body is judged BEFORE the card's `used` is looked at: a used and an unused card get the same answer to anything
  -- but a complete evaluation, so nobody can ask about a card without spending it
  if jsonb_typeof(p_answers) is distinct from 'array' or jsonb_typeof(p_comments) is distinct from 'array' then return jsonb_build_object('state', 'invalid'); end if;
  if jsonb_array_length(p_answers) > 400 or jsonb_array_length(p_comments) > 60 then return jsonb_build_object('state', 'invalid'); end if;
  if jsonb_array_length(p_answers) + jsonb_array_length(p_comments) = 0 then return jsonb_build_object('state', 'empty'); end if;

  -- every answer names a question of this round, something this branch can rate, and a value of its scale; none twice
  with qs as (
    select q.v ->> 'key' as key, q.v ->> 'target' as target, q.v ->> 'type' as type, q.v -> 'options' as options
      from jsonb_array_elements(f -> 'sections') s(v) cross join jsonb_array_elements(s.v -> 'questions') q(v)
  ), ts as (
    select t.v ->> 'key' as key, t.v ->> 'kind' as kind from jsonb_array_elements(f -> 'targets') t(v) where t.v ->> 'branch' is null or t.v ->> 'branch' = c.branch
    union all select t.v ->> 'key', 'colleague' from jsonb_array_elements(f -> 'colleagues') t(v) where t.v ->> 'branch' = c.branch
    union all values ('workplace:' || c.branch, 'workplace'), ('hotel:' || c.branch, 'hotel'), ('general', 'general')
  ), sent as (
    select a.v ->> 't' as t, a.v ->> 'q' as q, a.v ->> 'v' as val, a.v -> 'c' as body, a.comment
      from (select v, false as comment from jsonb_array_elements(p_answers) x(v) union all select v, true from jsonb_array_elements(p_comments) x(v)) a
     where jsonb_typeof(a.v) = 'object'
  )
  select count(*), count(*) filter (where (s.comment and q.type = 'comment' and internal.voice_body_ok(s.body, f -> 'readers'))
                                       or (not s.comment and case q.type when 'comment' then false when 'thanks' then s.val = '1'
                                             else exists (select 1 from jsonb_array_elements(case when q.type = 'choice' then q.options else f -> 'scales' -> q.type end) o(v)
                                                           where o.v ->> 'key' = s.val) end))
    into v_n, v_ok
    from sent s join qs q on q.key = s.q join ts t on t.key = s.t and t.kind = q.target;
  if v_n <> jsonb_array_length(p_answers) + jsonb_array_length(p_comments) or v_ok <> v_n then return jsonb_build_object('state', 'invalid'); end if;
  if exists (select 1 from (select v from jsonb_array_elements(p_answers) x(v) union all select v from jsonb_array_elements(p_comments) x(v)) a group by a.v ->> 't', a.v ->> 'q' having count(*) > 1)
     or (select count(distinct a.v ->> 't') from (select v from jsonb_array_elements(p_answers) x(v) union all select v from jsonb_array_elements(p_comments) x(v)) a where a.v ->> 't' like 'supervisor:%') > 1
     or (select count(*) from jsonb_array_elements(p_answers) a(v) where a.v ->> 't' like 'colleague:%') > 1 then
    return jsonb_build_object('state', 'invalid');
  end if;

  -- one submission of a round at a time (every row of the round is written again below). ALL its cards are locked, not only this
  -- one: a lock leaves a mark on a row (the hidden xmax), and the last card used would keep it. Then everything is read again
  perform pg_advisory_xact_lock(hashtextextended('voice:' || c.round_id::text, 0));
  perform 1 from internal.voice_cards x where x.round_id = r.id order by x.hash for update;
  select * into c from internal.voice_cards x where x.hash = v_hash;
  if c.hash is null then return internal.voice_wrong(); end if;
  select * into r from internal.voice_rounds x where x.id = c.round_id;
  v_gate := internal.voice_gate(r);
  if v_gate <> 'ok' then return jsonb_build_object('state', v_gate, 'date', r.date, 'test', r.is_test); end if;
  if c.used then return jsonb_build_object('state', 'used'); end if;

  -- the answers: the round's rows and the new ones, all written now, in a random order, under new ids
  with old as (delete from internal.voice_answers a where a.round_id = r.id returning a.target, a.question, a.value)
  insert into internal.voice_answers (round_id, target, question, value)
  select r.id, x.t, x.q, x.v
    from (select o.target as t, o.question as q, o.value as v from old o union all select a.v ->> 't', a.v ->> 'q', a.v ->> 'v' from jsonb_array_elements(p_answers) a(v)) x
   order by gen_random_uuid();
  with old as (delete from internal.voice_inbox a where a.round_id = r.id returning a.target, a.question, a.body)
  insert into internal.voice_inbox (round_id, target, question, body)
  select r.id, x.t, x.q, x.b
    from (select o.target as t, o.question as q, o.body as b from old o union all select a.v ->> 't', a.v ->> 'q', a.v -> 'c' from jsonb_array_elements(p_comments) a(v)) x
   order by gen_random_uuid();
  -- the card is used; every card of the round is written with it, so none is marked by when it was used
  update internal.voice_cards x set used = x.used or x.hash = v_hash where x.round_id = r.id;
  return jsonb_build_object('state', 'ok');
exception when others then
  raise warning 'voice_submit: %', sqlstate;
  return jsonb_build_object('state', 'error');
end;
$$;

-- ───────────────────────────────────────────── 7. the dashboard ─────────────────────────────────────────────
create function internal.voice_need(p_level public.perm_level) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not internal.can('voice', p_level) then raise exception 'not allowed' using errcode = '42501'; end if;
end;
$$;
create function internal.voice_need_admin() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (internal.is_system_admin() and internal.can('voice', 'edit')) then raise exception 'not allowed' using errcode = '42501'; end if;
end;
$$;

-- names per language: Arabic required, the others optional, trimmed; NULL = not valid
create function internal.voice_names(p jsonb, p_max integer) returns jsonb
language sql immutable set search_path = '' as $$
  select case when bool_and(e.k ~ '^[a-z]{2}$' and char_length(e.t) between 2 and p_max and e.t !~ '[<>[:cntrl:]]') and bool_or(e.k = 'ar') then jsonb_object_agg(e.k, e.t) end
    from (select x.key as k, btrim(regexp_replace(x.value, '\s+', ' ', 'g')) as t from jsonb_each_text(case when jsonb_typeof(p) = 'object' then p else '{}'::jsonb end) x) e
   where e.t <> ''
$$;

create function public.voice_setup() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_admin boolean := internal.is_system_admin() and internal.can('voice', 'edit');
begin
  perform internal.voice_need('view');
  return jsonb_build_object(
    'can_edit', internal.can('voice', 'edit'), 'system_admin', v_admin,
    'branches', (select jsonb_agg(jsonb_build_object('key', b.key, 'names', b.names) order by b.sort) from internal.voice_branches b where b.active),
    'targets', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'kind', t.kind, 'branch', t.branch, 'names', t.names, 'sort', t.sort) order by t.kind, t.sort, t.names ->> 'ar'), '[]'::jsonb)
                  from internal.voice_targets t where t.active),
    'colleagues', (select coalesce(jsonb_object_agg(b.key, (select coalesce(jsonb_agg(c.name order by c.name), '[]'::jsonb) from internal.voice_colleagues c where c.branch = b.key)), '{}'::jsonb)
                     from internal.voice_branches b where b.active),
    'contact', (select s.contact from internal.voice_settings s),
    'readers', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'title', r.title, 'name', s.full_name, 'active', coalesce(s.active, false), 'has_key', r.public_key is not null, 'me', r.user_id = auth.uid()) order by s.full_name), '[]'::jsonb)
                  from internal.voice_readers r left join public.staff s on s.user_id = r.user_id where r.active),
    'staff', case when v_admin then (select coalesce(jsonb_agg(jsonb_build_object('user_id', s.user_id, 'name', s.full_name, 'email', u.email) order by s.full_name), '[]'::jsonb)
                  from public.staff s join auth.users u on u.id = s.user_id
                 where s.active and not exists (select 1 from internal.voice_readers r where r.user_id = s.user_id and r.active)) end);
end;
$$;

-- add, rename, move or remove (p_active false) a department or a supervisor position. `previous` = the row as it was («تراجع»)
create function public.voice_target_save(p_id uuid, p_kind text, p_branch text, p_names jsonb, p_active boolean default true) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_old internal.voice_targets;
  v_names jsonb := internal.voice_names(p_names, 60);
  v_id uuid;
  v_batch uuid;
begin
  perform internal.voice_need('edit');
  if v_names is null then raise exception 'voice_name' using errcode = '22023'; end if;
  if p_id is not null then
    select * into v_old from internal.voice_targets where id = p_id for update;
    if v_old.id is null then raise exception 'voice_gone' using errcode = '22023'; end if;
    p_kind := v_old.kind;
  end if;
  if p_kind is null or p_kind not in ('department', 'supervisor', 'management') or (p_id is null and p_kind = 'management') then raise exception 'voice_kind' using errcode = '22023'; end if;
  if p_kind = 'management' and (p_branch is not null or not p_active) then raise exception 'voice_kind' using errcode = '22023'; end if;
  if (p_kind = 'supervisor' and p_branch is null) or (p_branch is not null and not exists (select 1 from internal.voice_branches b where b.key = p_branch and b.active)) then
    raise exception 'voice_branch' using errcode = '22023';
  end if;
  if p_active and exists (select 1 from internal.voice_targets t where t.active and t.kind = p_kind and t.branch is not distinct from p_branch and t.names ->> 'ar' = v_names ->> 'ar' and t.id is distinct from p_id) then
    raise exception 'voice_twice' using errcode = '22023';
  end if;
  if (select count(*) from internal.voice_targets t where t.active) >= 80 and p_id is null then raise exception 'voice_many' using errcode = '22023'; end if;
  v_batch := internal.begin_batch();
  if p_id is null then
    insert into internal.voice_targets (kind, branch, names, sort)
    values (p_kind, p_branch, v_names, coalesce((select max(t.sort) + 1 from internal.voice_targets t where t.kind = p_kind), 1)) returning id into v_id;
  else
    update internal.voice_targets set branch = p_branch, names = v_names, active = p_active where id = p_id returning id into v_id;
  end if;
  return jsonb_build_object('ok', true, 'batch_id', v_batch, 'id', v_id,
    'previous', case when v_old.id is not null then jsonb_build_object('id', v_old.id, 'kind', v_old.kind, 'branch', v_old.branch, 'names', v_old.names, 'active', v_old.active) end);
end;
$$;

-- the thanks list of a branch, whole. The audit says how many, never who
create function public.voice_colleagues_set(p_branch text, p_names text[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_names text[];
  v_was integer;
begin
  perform internal.voice_need('edit');
  if not exists (select 1 from internal.voice_branches b where b.key = p_branch and b.active) then raise exception 'voice_branch' using errcode = '22023'; end if;
  select coalesce(array_agg(distinct n.t), '{}') into v_names from (select btrim(regexp_replace(x, '\s+', ' ', 'g')) as t from unnest(coalesce(p_names, '{}')) x) n where n.t <> '';
  if cardinality(v_names) > 200 or exists (select 1 from unnest(v_names) x where char_length(x) not between 2 and 60 or x ~ '[<>[:cntrl:]]') then raise exception 'voice_colleague' using errcode = '22023'; end if;
  select count(*) into v_was from internal.voice_colleagues c where c.branch = p_branch;
  delete from internal.voice_colleagues c where c.branch = p_branch and not c.name = any (v_names);
  insert into internal.voice_colleagues (branch, name) select p_branch, x from unnest(v_names) x on conflict (branch, name) do nothing;
  insert into public.audit_log (actor_id, actor_label, entity, entity_id, action, old, new, batch_id)
  values (auth.uid(), coalesce((internal.me()).full_name, '—'), 'voice_colleagues', p_branch, 'update', jsonb_build_object('count', v_was), jsonb_build_object('count', cardinality(v_names)), internal.begin_batch());
  return jsonb_build_object('ok', true, 'count', cardinality(v_names));
end;
$$;

-- whom the staff page names for harassment or danger; NULL = the line is left out. The audit does not repeat the details
create function public.voice_contact_set(p_contact jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_new jsonb := case when p_contact is not null and p_contact <> '{}'::jsonb then internal.voice_names(p_contact, 160) end;
  v_was jsonb;
begin
  perform internal.voice_need('edit');
  if v_new is null and p_contact is not null and p_contact <> '{}'::jsonb then raise exception 'voice_contact' using errcode = '22023'; end if;
  select s.contact into v_was from internal.voice_settings s where s.one for update;
  update internal.voice_settings set contact = v_new where one;
  insert into public.audit_log (actor_id, actor_label, entity, entity_id, action, old, new, batch_id)
  values (auth.uid(), coalesce((internal.me()).full_name, '—'), 'voice_settings', 'contact', 'update', jsonb_build_object('set', v_was is not null), jsonb_build_object('set', v_new is not null), internal.begin_batch());
  return jsonb_build_object('ok', true, 'previous', v_was);
end;
$$;

-- who may read the comments: the system admin alone names or removes a reader (`voice: edit` never opens a comment)
create function public.voice_reader_save(p_user uuid, p_title jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_title jsonb := internal.voice_names(p_title, 60);
  v_id uuid;
begin
  perform internal.voice_need_admin();
  if v_title is null then raise exception 'voice_name' using errcode = '22023'; end if;
  if not exists (select 1 from public.staff s where s.user_id = p_user and s.active) then raise exception 'voice_user' using errcode = '22023'; end if;
  perform internal.begin_batch();
  update internal.voice_readers set title = v_title where user_id = p_user and active returning id into v_id;
  if v_id is null then
    if (select count(*) from internal.voice_readers r where r.active) >= 5 then raise exception 'voice_many' using errcode = '22023'; end if;
    insert into internal.voice_readers (user_id, title) values (p_user, v_title) returning id into v_id;
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
-- a removed reader keeps the rounds frozen with them (their key stays with their row) and gets no later one; without any
-- round of theirs the row goes
create function public.voice_reader_remove(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform internal.voice_need_admin();
  perform internal.begin_batch();
  if exists (select 1 from internal.voice_rounds r cross join jsonb_array_elements(r.frozen -> 'readers') x(v) where x.v ->> 'id' = p_id::text) then
    update internal.voice_readers set active = false where id = p_id and active;
  else
    delete from internal.voice_readers where id = p_id and active;
  end if;
  if not found then raise exception 'voice_gone' using errcode = '22023'; end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- a round as the dashboard sees it. The used cards: only after it has stopped (Ahmed, 30 Dec 2026)
create function internal.voice_round_json(r internal.voice_rounds) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', r.id, 'test', r.is_test, 'date', r.date, 'type', r.type, 'state', internal.voice_state(r), 'armed', r.status <> 'draft', 'opens_at', r.opens_at, 'closes_at', r.closes_at,
    'cards', r.cards, 'comments', (r.frozen ->> 'comments')::boolean,
    -- whose account stands behind each title the staff page shows
    'readers', case when r.status <> 'draft' then (select coalesce(jsonb_agg(jsonb_build_object('title', x.v -> 'title', 'name', s.full_name) order by x.n), '[]'::jsonb)
      from jsonb_array_elements(r.frozen -> 'readers') with ordinality x(v, n) left join internal.voice_readers k on k.id::text = x.v ->> 'id' left join public.staff s on s.user_id = k.user_id) end,
    'used', case when internal.voice_state(r) in ('stopped', 'closed') and r.status <> 'draft' then
      (select coalesce(jsonb_object_agg(x.branch, x.n), '{}'::jsonb) from (select c.branch, count(*) filter (where c.used) as n from internal.voice_cards c where c.round_id = r.id group by c.branch) x) end)
$$;

create function public.voice_rounds() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform internal.voice_need('view');
  return jsonb_build_object(
    'can_edit', internal.can('voice', 'edit'), 'system_admin', internal.is_system_admin() and internal.can('voice', 'edit'), 'now', now(),
    'branches', (select jsonb_agg(jsonb_build_object('key', b.key, 'names', b.names) order by b.sort) from internal.voice_branches b where b.active),
    'rounds', (select coalesce(jsonb_agg(internal.voice_round_json(r) order by r.date desc, r.is_test), '[]'::jsonb) from internal.voice_rounds r),
    -- what the staff page will not show, before a round is armed
    'missing', jsonb_build_object(
      'supervisors', (select coalesce(jsonb_agg(b.key order by b.sort), '[]'::jsonb) from internal.voice_branches b where b.active and not exists (select 1 from internal.voice_targets t where t.active and t.kind = 'supervisor' and t.branch = b.key)),
      'colleagues', (select coalesce(jsonb_agg(b.key order by b.sort), '[]'::jsonb) from internal.voice_branches b where b.active and not exists (select 1 from internal.voice_colleagues c where c.branch = b.key)),
      'contact', (select s.contact is null from internal.voice_settings s),
      'reader_key', not exists (select 1 from internal.voice_readers r where r.active and r.public_key is not null),
      'readers_without_key', (select count(*) from internal.voice_readers r where r.active and r.public_key is null)),
    'readers', (select coalesce(jsonb_agg(jsonb_build_object('title', r.title, 'name', s.full_name) order by r.key_created_at, r.id), '[]'::jsonb)
                  from internal.voice_readers r left join public.staff s on s.user_id = r.user_id where r.active and r.public_key is not null),
    -- not while a round is open: it would move with the people taking part
    'wrong_codes_24h', case when not exists (select 1 from internal.voice_rounds r where internal.voice_state(r) = 'running') then
      (select coalesce(sum(w.n), 0) from internal.voice_wrong_codes w where w.hour > now() - interval '24 hours') end);
end;
$$;

create function public.voice_round_save(p_id uuid, p_date date, p_type text, p_test boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r internal.voice_rounds;
  v_batch uuid;
begin
  perform internal.voice_need('edit');
  if p_type is null or p_type not in ('short', 'full') then raise exception 'voice_type' using errcode = '22023'; end if;
  if p_date is null or p_date < internal.riyadh_today() or p_date > internal.riyadh_today() + 400 then raise exception 'voice_date' using errcode = '22023'; end if;
  if p_test then perform internal.voice_need_admin(); end if;
  if p_id is not null then
    select * into r from internal.voice_rounds where id = p_id for update;
    if r.id is null then raise exception 'voice_gone' using errcode = '22023'; end if;
    if r.status <> 'draft' then raise exception 'voice_not_draft' using errcode = '22023'; end if;
    p_test := r.is_test;
  end if;
  if not p_test and exists (select 1 from internal.voice_rounds x where not x.is_test and x.id is distinct from p_id and x.month = p_date - (extract(day from p_date)::integer - 1)) then
    raise exception 'voice_month' using errcode = '22023';
  end if;
  v_batch := internal.begin_batch();
  if p_id is null then
    insert into internal.voice_rounds (is_test, date, month, type, opens_at, closes_at)
    values (p_test, p_date, p_date - (extract(day from p_date)::integer - 1), p_type, internal.voice_midnight(p_date), internal.voice_midnight(p_date + 1)) returning * into r;
  else
    update internal.voice_rounds set date = p_date, month = p_date - (extract(day from p_date)::integer - 1), type = p_type, opens_at = internal.voice_midnight(p_date), closes_at = internal.voice_midnight(p_date + 1)
     where id = p_id returning * into r;
  end if;
  return jsonb_build_object('ok', true, 'batch_id', v_batch, 'round', internal.voice_round_json(r));
end;
$$;

-- one card code: 12 characters of A–Z without I, L, O and 2–9, each drawn without bias
create function internal.voice_code() returns text
language plpgsql volatile set search_path = '' as $$
declare
  v_abc constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_out text := '';
  b bytea;
begin
  while char_length(v_out) < 12 loop
    b := extensions.gen_random_bytes(24);
    for i in 0..23 loop
      -- 248 = 8 × 31: a byte above it would favour the first letters
      if get_byte(b, i) < 248 and char_length(v_out) < 12 then v_out := v_out || substr(v_abc, get_byte(b, i) % 31 + 1, 1); end if;
    end loop;
  end loop;
  return v_out;
end;
$$;

-- issue (or replace) every card of a round that has not started: the codes are returned ONCE, for printing
create function public.voice_cards_issue(p_round uuid, p_counts jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r internal.voice_rounds;
  b record;
  v_counts jsonb := '{}'::jsonb;
  v_out jsonb := '[]'::jsonb;
  v_codes text[];
  v_n integer;
  v_total integer := 0;
begin
  perform internal.voice_need('edit');
  -- the round's own lock first, as every other writer of its cards takes it
  perform pg_advisory_xact_lock(hashtextextended('voice:' || p_round::text, 0));
  select * into r from internal.voice_rounds where id = p_round for update;
  if r.id is null then raise exception 'voice_gone' using errcode = '22023'; end if;
  if r.is_test then perform internal.voice_need_admin(); end if;
  -- a round of today is issued while it is a draft; once armed it is running
  if internal.voice_state(r) not in ('draft', 'scheduled') then raise exception 'voice_started' using errcode = '22023'; end if;
  if jsonb_typeof(p_counts) is distinct from 'object' or exists (select 1 from jsonb_each_text(p_counts) x where x.value !~ '^\d{1,3}$' or not exists (select 1 from internal.voice_branches v where v.key = x.key and v.active)) then
    raise exception 'voice_counts' using errcode = '22023';
  end if;
  perform internal.begin_batch();
  delete from internal.voice_cards c where c.round_id = r.id;
  for b in select v.key from internal.voice_branches v where v.active order by v.sort loop
    v_n := coalesce((p_counts ->> b.key)::integer, 0);
    v_total := v_total + v_n;
    if v_total > 400 then raise exception 'voice_counts' using errcode = '22023'; end if;
    v_codes := '{}';
    while cardinality(v_codes) < v_n loop
      v_codes := array(select distinct x from unnest(v_codes || internal.voice_code()) x);
    end loop;
    insert into internal.voice_cards (hash, round_id, branch) select internal.voice_hash(x), r.id, b.key from unnest(v_codes) x order by gen_random_uuid();
    v_counts := v_counts || jsonb_build_object(b.key, v_n);
    v_out := v_out || jsonb_build_object('branch', b.key, 'codes', coalesce((select jsonb_agg(x order by gen_random_uuid()) from unnest(v_codes) x), '[]'::jsonb));
  end loop;
  if v_total = 0 then raise exception 'voice_counts' using errcode = '22023'; end if;
  update internal.voice_rounds set cards = v_counts where id = r.id returning * into r;
  return jsonb_build_object('ok', true, 'round', internal.voice_round_json(r), 'cards', v_out);
end;
$$;

-- arm: the copy is frozen; the round then starts at 00:00 of its day and stops at 23:59 by itself
create function public.voice_round_arm(p_round uuid, p_without_comments boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r internal.voice_rounds;
  v_comments boolean;
begin
  perform internal.voice_need('edit');
  select * into r from internal.voice_rounds where id = p_round for update;
  if r.id is null then raise exception 'voice_gone' using errcode = '22023'; end if;
  if r.is_test then perform internal.voice_need_admin(); end if;
  if r.status <> 'draft' then raise exception 'voice_not_draft' using errcode = '22023'; end if;
  if now() >= r.closes_at then raise exception 'voice_date' using errcode = '22023'; end if;
  if not exists (select 1 from internal.voice_cards c where c.round_id = r.id) then raise exception 'voice_no_cards' using errcode = '22023'; end if;
  v_comments := exists (select 1 from internal.voice_readers x where x.active and x.public_key is not null);
  -- the brief's clear confirmation: no reader has a key → the round opens without comments, and only when that was accepted
  if not v_comments and not p_without_comments then raise exception 'voice_no_reader' using errcode = '22023'; end if;
  perform internal.begin_batch();
  update internal.voice_rounds set status = 'armed', frozen = internal.voice_freeze(r, v_comments) where id = r.id returning * into r;
  return jsonb_build_object('ok', true, 'round', internal.voice_round_json(r));
end;
$$;
-- back to a draft, before its day: the copy is thrown away, the cards stay good
create function public.voice_round_disarm(p_round uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r internal.voice_rounds;
begin
  perform internal.voice_need('edit');
  select * into r from internal.voice_rounds where id = p_round for update;
  if r.id is null then raise exception 'voice_gone' using errcode = '22023'; end if;
  if internal.voice_state(r) <> 'scheduled' then raise exception 'voice_started' using errcode = '22023'; end if;
  perform internal.begin_batch();
  update internal.voice_rounds set status = 'draft', frozen = null where id = r.id returning * into r;
  return jsonb_build_object('ok', true, 'round', internal.voice_round_json(r));
end;
$$;
-- an outage: the system admin moves the end of a RUNNING round, up to 48 hours after its day. One audit row says so
create function public.voice_round_extend(p_round uuid, p_hours integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r internal.voice_rounds;
begin
  perform internal.voice_need_admin();
  if p_hours is null or p_hours not between 1 and 24 then raise exception 'voice_hours' using errcode = '22023'; end if;
  -- the submissions' lock, so the end never moves in the middle of one
  perform pg_advisory_xact_lock(hashtextextended('voice:' || p_round::text, 0));
  select * into r from internal.voice_rounds where id = p_round for update;
  if r.id is null then raise exception 'voice_gone' using errcode = '22023'; end if;
  if internal.voice_state(r) <> 'running' then raise exception 'voice_stopped' using errcode = '22023'; end if;
  if r.closes_at + make_interval(hours => p_hours) > internal.voice_midnight(r.date + 1) + interval '48 hours' then raise exception 'voice_hours' using errcode = '22023'; end if;
  perform internal.begin_batch();
  update internal.voice_rounds set closes_at = closes_at + make_interval(hours => p_hours) where id = r.id returning * into r;
  return jsonb_build_object('ok', true, 'round', internal.voice_round_json(r));
end;
$$;
-- a test round: whole, at any time, by the system admin. A real round: only before its day (the table's own guard says so too)
create function public.voice_round_delete(p_round uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r internal.voice_rounds;
begin
  perform internal.voice_need('edit');
  perform pg_advisory_xact_lock(hashtextextended('voice:' || p_round::text, 0));
  select * into r from internal.voice_rounds where id = p_round for update;
  if r.id is null then raise exception 'voice_gone' using errcode = '22023'; end if;
  if r.is_test then perform internal.voice_need_admin();
  elsif r.status <> 'draft' and now() >= r.opens_at then raise exception 'voice_started' using errcode = '22023'; end if;
  perform internal.begin_batch();
  delete from internal.voice_rounds where id = r.id;
  return jsonb_build_object('ok', true);
end;
$$;

-- ───────────────────────────────────────────── 8. the reader's key ─────────────────────────────────────────────
-- any signed-in staff account may ask whether it is a reader; the key screen needs no other permission
create function public.voice_me() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce((select jsonb_build_object('reader', true, 'title', r.title, 'has_key', r.public_key is not null, 'created_at', r.key_created_at, 'public_key', r.public_key,
                                             'wrapped_pass', r.wrapped_pass, 'wrapped_recovery', r.wrapped_recovery,
                                             -- every reader sees who else may open the comments: nobody is added behind their back
                                             'readers', (select jsonb_agg(jsonb_build_object('title', o.title, 'name', s.full_name, 'has_key', o.public_key is not null) order by o.title ->> 'ar', s.full_name)
                                                           from internal.voice_readers o left join public.staff s on s.user_id = o.user_id where o.active))
                     from internal.voice_readers r join internal.me() m on m.user_id = r.user_id where r.active), '{"reader": false}'::jsonb)
$$;

-- a private key as the browser wraps it: PBKDF2-SHA256 (600,000 rounds or more) → AES-256-GCM over the PKCS #8 bytes
create function internal.voice_wrap_ok(p jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_typeof(p) = 'object' and (select count(*) = 5 and bool_and(k in ('v', 'iter', 'salt', 'iv', 'ct')) from jsonb_object_keys(p) k)
    and p -> 'v' = '1'::jsonb and jsonb_typeof(p -> 'iter') = 'number' and p ->> 'iter' ~ '^\d{6,7}$' and (p ->> 'iter')::integer between 600000 and 5000000
    and p ->> 'salt' ~ '^[A-Za-z0-9+/]{22}==$' and p ->> 'iv' ~ '^[A-Za-z0-9+/]{16}$'
    and length(p ->> 'ct') between 180 and 320 and p ->> 'ct' ~ '^[A-Za-z0-9+/]+={0,2}$', false)
$$;

create function public.voice_key_create(p_public_key text, p_wrapped_pass jsonb, p_wrapped_recovery jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r internal.voice_readers;
begin
  select x.* into r from internal.voice_readers x join internal.me() m on m.user_id = x.user_id where x.active for update of x;
  if r.id is null then raise exception 'not allowed' using errcode = '42501'; end if;
  if r.public_key is not null then raise exception 'voice_key_exists' using errcode = '22023'; end if;
  if coalesce(p_public_key, '') !~ '^[A-Za-z0-9+/]{87}=$' or not internal.voice_wrap_ok(p_wrapped_pass) or not internal.voice_wrap_ok(p_wrapped_recovery) then raise exception 'voice_key' using errcode = '22023'; end if;
  perform internal.begin_batch();
  update internal.voice_readers set public_key = p_public_key, wrapped_pass = p_wrapped_pass, wrapped_recovery = p_wrapped_recovery, key_created_at = now() where id = r.id;
  return jsonb_build_object('ok', true);
end;
$$;
-- a new passphrase over the same key (opened in the browser by the old one or by the recovery code)
create function public.voice_key_rewrap(p_wrapped_pass jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  select x.id into v_id from internal.voice_readers x join internal.me() m on m.user_id = x.user_id where x.active and x.public_key is not null for update of x;
  if v_id is null then raise exception 'not allowed' using errcode = '42501'; end if;
  if not internal.voice_wrap_ok(p_wrapped_pass) then raise exception 'voice_key' using errcode = '22023'; end if;
  update internal.voice_readers set wrapped_pass = p_wrapped_pass where id = v_id;
  return jsonb_build_object('ok', true);
end;
$$;

-- the one door to the ciphertext: a CLOSED round, and the caller is one of the readers frozen in it. Nobody else — not
-- `voice: edit`, not the system admin, not another round's reader
create function public.voice_comments_read(p_round uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  r internal.voice_rounds;
  v_reader internal.voice_readers;
begin
  select * into r from internal.voice_rounds where id = p_round and status = 'closed';
  if r.id is not null then
    select x.* into v_reader from internal.voice_readers x join internal.me() m on m.user_id = x.user_id
     where exists (select 1 from jsonb_array_elements(r.frozen -> 'readers') f(v) where f.v ->> 'id' = x.id::text) limit 1;
  end if;
  if v_reader.id is null then raise exception 'not allowed' using errcode = '42501'; end if;
  return jsonb_build_object('reader', v_reader.id, 'wrapped_pass', v_reader.wrapped_pass, 'wrapped_recovery', v_reader.wrapped_recovery,
    'comments', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'target', c.target, 'question', c.question, 'body', c.body) order by c.id), '[]'::jsonb) from internal.voice_comments c where c.round_id = r.id));
end;
$$;

-- ───────────────────────────────────────────── 9. who may call what ─────────────────────────────────────────────
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where p.proname like 'voice\_%' and n.nspname in ('internal', 'public') loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    if f.nspname = 'public' then
      if f.proname in ('voice_open', 'voice_submit') then execute format('grant execute on function %s to anon', f.sig);
      else execute format('grant execute on function %s to authenticated', f.sig); end if;
    end if;
  end loop;
end $$;

reset lock_timeout;
