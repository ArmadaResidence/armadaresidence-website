-- Guest Hub (23 Dec 2026 — DECISIONS.md 2026-12-23 «Meta App Review result; Messenger without the profile»): Meta approved the
-- messaging and comment permissions and Human Agent, and refused Business Asset User Profile Access, so a Messenger guest
-- has no name (social-inbound no longer asks Meta for it). The inbox label of a guest with no name and no phone was «…»
-- alone; it is now the channel's word and the last four characters of the platform user id: «ضيف ماسنجر 1234» /
-- «ضيف انستجرام 1234» (an Instagram username, when Meta gives one, as «@username»). The rule for a named guest or a phone
-- is unchanged. No row is written; the function only reads hub_social_identities.

create or replace function internal.hub_guest_label(g public.guest_profiles) returns text
language sql stable set search_path = '' as $$
  select coalesce(
    nullif(btrim(g.name), ''),
    nullif(btrim(g.wa_profile_name), ''),
    case when nullif(btrim(coalesce(g.phone, '')), '') is not null then '…' || right(g.phone, 4) end,
    (select case when i.kind = 'instagram' and nullif(btrim(coalesce(i.username, '')), '') is not null then '@' || btrim(i.username)
                 when i.kind = 'instagram' then 'ضيف انستجرام ' || right(i.user_id, 4)
                 else 'ضيف ماسنجر ' || right(i.user_id, 4) end
       from public.hub_social_identities i where i.guest_profile_id = g.id order by i.last_seen_at desc limit 1),
    '…')
$$;
