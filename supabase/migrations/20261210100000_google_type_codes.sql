-- Google free booking links — preparation (Ahmed, 10 Dec 2026 — DECISIONS.md 2026-12-10 «Google free booking links:
-- preparation»). Nothing guest-facing changes and no rate, inventory, meal price or setting is touched.
--
-- 1. room_types.type_code: one short, stable code per room type (the room ID Google / Adchieve will see). Set here once;
--    a code once set never changes (trigger), is unique, and has one shape: the branch prefix (AR- / SR-) and 2–12 capital
--    letters or digits. Every type of both branches gets its code, the accessible rooms too (they are not sent to Google
--    while they stay closed, but the code is ready and stable). The audit trigger records the change (no batch: not undoable).
-- 2. site_room_catalog (the build, publishable key) returns type_code, so the booking form accepts ?room=<type_code>.
-- 3. internal.visit_source: utm_source=google + utm_medium=free_booking_link is its own source, «جوجل — رابط مجاني»
--    (key google_free), apart from paid Google (google). Every other visit reads as before.

-- ───────────────────────────────────────────── 1. the codes ─────────────────────────────────────────────

alter table public.room_types
  add constraint room_types_type_code_shape check (type_code is null or type_code ~ '^(AR|SR)-[A-Z0-9]{2,12}$');
create unique index room_types_type_code_key on public.room_types (type_code) where type_code is not null;

create function internal.room_type_code_lock() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.type_code is not null and new.type_code is distinct from old.type_code then
    raise exception 'type_code_locked' using errcode = 'P0001', hint = 'a room type keeps its type_code (its Google room ID) for ever';
  end if;
  return new;
end;
$$;
revoke execute on function internal.room_type_code_lock() from public, anon, authenticated;
create trigger room_types_type_code_lock before update of type_code on public.room_types
  for each row execute function internal.room_type_code_lock();

update public.room_types set type_code = v.code
  from (values ('airport-road', 'twin-room', 'AR-TWIN'),
               ('airport-road', 'king-room', 'AR-KING'),
               ('airport-road', 'one-bedroom-suite', 'AR-1BR'),
               ('airport-road', 'two-bedroom-suite', 'AR-2BR'),
               ('airport-road', 'accessible-room', 'AR-ACC'),
               ('shafa-road', 'king-room', 'SR-KING'),
               ('shafa-road', 'balcony-room', 'SR-BALC'),
               ('shafa-road', 'jacuzzi-studio', 'SR-JSTUDIO'),
               ('shafa-road', 'one-bedroom-suite', 'SR-1BR'),
               ('shafa-road', 'two-bedroom-suite', 'SR-2BR'),
               ('shafa-road', 'two-bedroom-jacuzzi-suite', 'SR-2BRJ'),
               ('shafa-road', 'accessible-room', 'SR-ACC')) as v (branch, slug, code)
 where room_types.branch = v.branch and room_types.slug = v.slug and not room_types.is_test and room_types.type_code is null;

-- ───────────────────────────────────────────── 2. the build's catalog ─────────────────────────────────────────────

create or replace function public.site_room_catalog() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(
           case when x.shown then jsonb_build_object(
             'branch', x.branch, 'slug', x.slug, 'on_site', true, 'name_ar', x.name_ar, 'name_en', x.name_en, 'category', x.category,
             'size_m2', x.size_m2, 'bed_ar', x.bed_ar, 'bed_en', x.bed_en, 'capacity', x.capacity, 'extra_beds_max', x.extra_beds_max,
             'base_rate', x.base_rate, 'units', x.units, 'features', x.features, 'amenities', x.amenities,
             'description_ar', x.description_ar, 'description_en', x.description_en, 'sort', x.sort,
             'bookable', x.bookable, 'show_home', x.show_home, 'type_code', x.type_code)
           else jsonb_build_object('branch', x.branch, 'slug', x.slug, 'on_site', false) end
           order by x.branch, x.sort, x.slug), '[]'::jsonb)
    from (select rt.*, (rt.on_site and internal.site_visible(rt.branch, rt.slug)) as shown
            from public.room_types rt join public.branches b on b.slug = rt.branch
           where rt.active and not rt.is_test and b.active) x
$$;
revoke execute on function public.site_room_catalog() from public;
grant execute on function public.site_room_catalog() to anon, authenticated;

-- ───────────────────────────────────────────── 3. the visit's source ─────────────────────────────────────────────

create or replace function internal.visit_source(p_visit jsonb, p_source text) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_source = 'dashboard' then 'dashboard'
    when p_visit is null then 'unknown'
    when nullif(p_visit ->> 'utm_source', '') is not null then
      case
        -- Google's free booking links (10 Dec 2026): their own source, never counted as paid Google
        when lower(btrim(p_visit ->> 'utm_source')) = 'google' and lower(btrim(coalesce(p_visit ->> 'utm_medium', ''))) = 'free_booking_link' then 'google_free'
        when lower(p_visit ->> 'utm_source') ~ '^(google|adwords|gads|google_ads|googleads|youtube)' then 'google'
        when lower(p_visit ->> 'utm_source') ~ '^(meta|facebook|fb|instagram|ig|messenger)' then 'meta'
        when lower(p_visit ->> 'utm_source') ~ '^(snapchat|snap)' then 'snapchat'
        when lower(p_visit ->> 'utm_source') ~ '^(tiktok|tt)$' or lower(p_visit ->> 'utm_source') like 'tiktok%' then 'tiktok'
        when lower(p_visit ->> 'utm_source') ~ '^(whatsapp|wa)$' then 'whatsapp'
        when lower(p_visit ->> 'utm_source') ~ '^(email|e-mail|newsletter|resend|mail)$' then 'email'
        else 'utm:' || left(lower(btrim(p_visit ->> 'utm_source')), 60)
      end
    when (p_visit ->> 'gclid') = 'true' or (p_visit ->> 'gbraid') = 'true' or (p_visit ->> 'wbraid') = 'true' then 'google'
    when (p_visit ->> 'fbclid') = 'true' then 'meta'
    when (p_visit ->> 'ttclid') = 'true' then 'tiktok'
    when (p_visit ->> 'sccid') = 'true' then 'snapchat'
    when nullif(p_visit ->> 'referrer', '') is not null then
      case
        when p_visit ->> 'referrer' ~ '(^|\.)(google|bing|yahoo|duckduckgo|yandex|ecosia|baidu)\.' then 'search'
        when p_visit ->> 'referrer' ~ '(^|\.)(facebook|instagram|fb|messenger)\.(com|me)$' then 'meta'
        when p_visit ->> 'referrer' ~ '(^|\.)snapchat\.com$' then 'snapchat'
        when p_visit ->> 'referrer' ~ '(^|\.)tiktok\.com$' then 'tiktok'
        when p_visit ->> 'referrer' ~ '(^|\.)(x\.com|t\.co|twitter\.com)$' then 'x'
        when p_visit ->> 'referrer' ~ '(^|\.)(whatsapp\.com|wa\.me)$' then 'whatsapp'
        else 'referral'
      end
    else 'direct'
  end
$$;
