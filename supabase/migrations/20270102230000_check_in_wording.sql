-- «الدخول من الساعة 4:00 عصرًا» for «الوصول من الساعة 4:00 عصرًا» wherever it is the check-in time (Ahmed, 2 Jan 2027, in the session's chat —
-- DECISIONS.md 2027-01-02 «The check-in time: «الدخول», not «الوصول»»): a guest may arrive at any hour. The repository's files (content/*.json, the
-- article) carry the same change in the same commit; this is its half in the dashboard: six texts of «المحتوى والظهور» (seed and draft follow the
-- file; the three published ones are published again), the answer «check-in-out» of «الأسئلة الشائعة» and one article of «المدونة». Only these
-- phrases change (replace()), Arabic only, the English as it is. It stops if a phrase is not where expected, if one of these rows holds an
-- unpublished edit, or if anything is left behind. Nothing is deleted; no guest, booking or conversation row, no knowledge card, no switch.
select set_config('app.actor', 'أحمد محمد حلمي (via Claude)', true);
select internal.begin_batch();

create temp table _in (scope text, key text, old text, new text) on commit drop;
insert into _in values
  ('content', 'home.about.body', 'الوصول من الساعة 4:00 عصرًا', 'الدخول من الساعة 4:00 عصرًا'),
  ('content', 'branch.airport-road.description', 'الوصول من الساعة 4:00 عصرًا', 'الدخول من الساعة 4:00 عصرًا'),
  ('content', 'branch.airport-road.story.lobby.body', 'الوصول من الساعة 4:00 عصرًا', 'الدخول من الساعة 4:00 عصرًا'),
  ('content', 'branch.shafa-road.description', 'والوصول من الساعة 4:00 عصرًا', 'والدخول من الساعة 4:00 عصرًا'),
  ('content', 'branch.shafa-road.story.lobby.body', 'والوصول من 4:00 عصرًا', 'والدخول من 4:00 عصرًا'),
  ('content', 'policy.checkin.body', 'الوصول من الساعة 4:00 عصرًا', 'الدخول من الساعة 4:00 عصرًا'),
  ('faq', 'check-in-out', 'الوصول من الساعة 4:00 عصرًا', 'الدخول من الساعة 4:00 عصرًا'),
  ('article', 'umrah-via-taif', 'الوصول من 4:00 عصرًا', 'الدخول من 4:00 عصرًا');

-- every phrase where it is today, and no unpublished edit that this would publish
do $$
declare n integer;
begin
  select count(*) into n from _in s where not (
    (s.scope = 'content' and exists (select 1 from public.content_fields f where f.key = s.key and not internal.content_pending(f)
       and strpos(f.draft_ar, s.old) > 0 and strpos(f.seed_ar, s.old) > 0 and (f.live_ar is null or strpos(f.live_ar, s.old) > 0)))
    or (s.scope = 'faq' and exists (select 1 from public.faq_items f where f.key = s.key and not f.is_test and not internal.faq_pending(f) and strpos(f.a_ar, s.old) > 0))
    or (s.scope = 'article' and exists (select 1 from public.articles a where a.slug = s.key and not a.is_test
       and a.live is not distinct from internal.article_snapshot(a) and strpos(a.body_ar, s.old) > 0)));
  if n > 0 then raise exception 'check_in_wording: % phrase(s) not where expected', n; end if;
end $$;

-- «المحتوى والظهور»
update public.content_fields f
   set seed_ar = replace(f.seed_ar, s.old, s.new), draft_ar = replace(f.draft_ar, s.old, s.new), live_ar = replace(f.live_ar, s.old, s.new),
       published_at = case when f.live_ar is null then f.published_at else now() end
  from _in s where s.scope = 'content' and f.key = s.key;
select internal.content_revision(f.key, 'save', f.draft_ar, f.draft_en) from public.content_fields f join _in s on s.scope = 'content' and s.key = f.key;
select internal.content_revision(f.key, 'publish', f.live_ar, f.live_en) from public.content_fields f join _in s on s.scope = 'content' and s.key = f.key where f.live_ar is not null;
insert into public.media_publish_jobs (targets, dry_run, requested_label, is_test)
select jsonb_agg(jsonb_build_object('target', 'content', 'key', f.key) order by f.sort), false, current_setting('app.actor'), false
  from public.content_fields f join _in s on s.scope = 'content' and s.key = f.key where f.live_ar is not null
having count(*) > 0;

-- «الأسئلة الشائعة»
update public.faq_items f set a_ar = replace(f.a_ar, s.old, s.new) from _in s where s.scope = 'faq' and f.key = s.key and not f.is_test;
update public.faq_items f set live = internal.faq_snapshot(f), published_at = now() from _in s where s.scope = 'faq' and f.key = s.key and not f.is_test and f.live is not null;
insert into public.media_publish_jobs (targets, dry_run, requested_label, is_test)
values ('[{"target": "faq", "key": "faq"}]'::jsonb, false, current_setting('app.actor'), false);

-- «المدونة» (published_at kept: the blog's order and dates do not move for a wording fix)
update public.articles a set body_ar = replace(a.body_ar, s.old, s.new) from _in s where s.scope = 'article' and a.slug = s.key and not a.is_test;
update public.articles a set live = internal.article_snapshot(a) from _in s where s.scope = 'article' and a.slug = s.key and not a.is_test and a.live is not null;
insert into public.media_publish_jobs (targets, dry_run, requested_label, is_test)
values ('[{"target": "article", "key": "umrah-via-taif"}]'::jsonb, false, current_setting('app.actor'), false);

-- nothing left behind, nothing waiting to be published, nothing a publish would refuse
do $$
declare n integer;
begin
  select count(*) into n from _in s where
    (s.scope = 'content' and exists (select 1 from public.content_fields f where f.key = s.key and (strpos(f.seed_ar || f.draft_ar || coalesce(f.live_ar, ''), s.old) > 0
       or strpos(f.draft_ar, s.new) = 0 or internal.content_pending(f) or jsonb_array_length(internal.content_check(f) -> 'missing') > 0)))
    or (s.scope = 'faq' and exists (select 1 from public.faq_items f where f.key = s.key and not f.is_test and (strpos(f.a_ar || coalesce(f.live::text, ''), s.old) > 0
       or strpos(f.a_ar, s.new) = 0 or internal.faq_pending(f) or jsonb_array_length(internal.faq_check(f) -> 'missing') > 0)))
    or (s.scope = 'article' and exists (select 1 from public.articles a where a.slug = s.key and not a.is_test and (strpos(a.body_ar || coalesce(a.live::text, ''), s.old) > 0
       or strpos(a.body_ar, s.new) = 0 or a.live is distinct from internal.article_snapshot(a))));
  if n > 0 then raise exception 'check_in_wording: % phrase(s) not replaced', n; end if;
end $$;
