-- Guest Hub — the fixes after the first Instagram test (24 Dec 2026, Ahmed's brief — DECISIONS.md 2026-12-24 «Guest Hub: the first
-- Instagram test, S14, the packages after their offer»):
--   1. «المحادثات» — hub_inbox_list timed out (8 s, 215 times in 24 hours) and hub_inbox_badge was slow: the permission of a
--      conversation depends on its unit only (internal.can_conv), yet it was worked out for every conversation. Now the user's
--      units are worked out once (internal.hub_visible_units); the same rows, counts and order as before;
--   2. a group or hall request for sales from «السوشيال» could never be stored: that unit has no branch and
--      partner_enquiries.branch is required — the request's branch, else the conversation's, else «both»; the mobile given in
--      the chat; the channel's name and the guest's extra requests (a tour …) in the message;
--   3. «أسعار الخدمات» — the regular price of each celebration package, recorded by the team (nothing is recorded here, no
--      price is copied): the assistant gives it once the packages' offer ended; a package without one goes to the team.
-- No mode, licence, audience or switch changes; no price inserted. Every UPDATE / DELETE has a WHERE.

-- ── 1. the inbox: the units a user reads, once ──
create function internal.hub_visible_units(p_level public.perm_level) returns uuid[]
language sql stable security definer set search_path = '' as $$
  -- the rule of internal.can_conv, per unit: the unit scope, and never «السوشيال» for a reception login (S3, 26 Nov 2026)
  select coalesce(array_agg(u.id), '{}'::uuid[]) from public.hub_units u
   where internal.can_unit(u.id, p_level) and not (u.kind = 'brand' and internal.hub_is_reception())
$$;
revoke execute on function internal.hub_visible_units(public.perm_level) from public, anon, authenticated;
comment on function internal.hub_visible_units(public.perm_level) is 'The units whose conversations the user may read (= internal.can_conv, which depends on the unit only). 24 Dec 2026.';

create or replace function public.hub_inbox_list(p jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_tab text := coalesce(nullif(p ->> 'tab', ''), 'waiting');
  v_q text := btrim(coalesce(p ->> 'q', ''));
  v_digits text := regexp_replace(coalesce(p ->> 'q', ''), '[^0-9]', '', 'g');
  v_limit integer := least(greatest(coalesce((p ->> 'limit')::integer, 50), 1), 200);
  v_before timestamptz := nullif(p ->> 'before', '')::timestamptz;
  v_blocked boolean := coalesce((p ->> 'blocked')::boolean, false);
  v_rows jsonb;
  v_more boolean;
  v_counts jsonb;
  v_units jsonb;
  -- 24 Dec 2026: the units whose conversations this user reads, worked out once (was: per conversation)
  v_ok uuid[];
begin
  if not internal.can('inbox', 'view') then raise exception 'not allowed' using errcode = '42501'; end if;
  if v_tab not in ('waiting', 'assistant', 'drafts', 'all', 'closed') then raise exception 'hub_tab' using errcode = '22023'; end if;
  v_ok := internal.hub_visible_units('view');
  with base as (
    select c.*, u.key as unit_key, coalesce(v.name_ar, u.name_ar) as unit_name, ch.kind as channel_kind, g as gp,
           -- 30 Nov 2026: «بانتظار موظف» = internal.hub_is_waiting (a failed send of ours too); «تعذّر الإرسال» its own filter
           internal.hub_is_waiting(c) as t_waiting,
           c.state <> 'closed' and c.send_failed_at is not null as t_failed,
           c.state not in ('human', 'closed') as t_assistant,
           exists (select 1 from public.hub_messages d where d.conversation_id = c.id and d.status = 'pending_approval') as t_drafts,
           c.state = 'closed' as t_closed,
           greatest(coalesce(c.last_guest_at, c.created_at), coalesce(c.last_staff_at, c.created_at), coalesce(c.last_assistant_at, c.created_at), c.created_at) as last_at
      from public.hub_conversations c
      join public.hub_units u on u.id = c.unit_id
      left join public.dining_venues v on v.id = u.dining_venue_id
      join public.hub_channels ch on ch.id = c.channel_id
      join public.guest_profiles g on g.id = c.guest_profile_id
     where c.unit_id = any (v_ok)
       and (g.hub_blocked_at is not null) = v_blocked
       and (nullif(p ->> 'unit', '') is null or u.id::text = p ->> 'unit' or u.key = p ->> 'unit')
       and (nullif(p ->> 'state', '') is null or c.state = p ->> 'state')
       and (nullif(p ->> 'channel', '') is null or ch.kind = p ->> 'channel')
       and (nullif(p ->> 'language', '') is null or coalesce(c.language, g.language) = p ->> 'language')
       and (nullif(p ->> 'topic', '') is null or (p ->> 'topic') = any (c.topics))
       and (nullif(p ->> 'tag', '') is null or (p ->> 'tag') = any (c.tags))
       and (not coalesce((p ->> 'failed')::boolean, false) or (c.state <> 'closed' and c.send_failed_at is not null))
       and (nullif(p ->> 'owner', '') is null
            or (p ->> 'owner' = 'me' and c.owner_kind = 'staff' and c.owner_staff_id = auth.uid())
            or (p ->> 'owner' = 'none' and c.owner_kind is null)
            or (p ->> 'owner' in ('phone', 'assistant') and c.owner_kind = p ->> 'owner')
            or (c.owner_staff_id::text = p ->> 'owner'))
       and (v_q = ''
            or (v_q ~* '^AR-' and exists (select 1 from public.reservations r where r.profile_id = g.id and r.ref ilike v_q || '%'))
            or (v_q !~* '^AR-' and (coalesce(g.name, '') ilike '%' || v_q || '%' or coalesce(g.wa_profile_name, '') ilike '%' || v_q || '%'
                                    or (char_length(v_digits) >= 3 and coalesce(g.phone, '') like '%' || v_digits || '%'))))
  ),
  counts as (
    select jsonb_build_object('waiting', count(*) filter (where t_waiting), 'assistant', count(*) filter (where t_assistant),
                              'drafts', count(*) filter (where t_drafts), 'all', count(*) filter (where not t_closed), 'closed', count(*) filter (where t_closed),
                              'failed', count(*) filter (where t_failed)) as j
      from base
  ),
  -- 30 Nov 2026: in «بانتظار موظف» the failed sends come first, all of them on the first page; the rest by time, paged
  page as (
    (select b.*, 0 as grp from base b where v_tab = 'waiting' and b.t_failed and v_before is null)
    union all
    (select b.*, 1 as grp from base b
      where ((v_tab = 'waiting' and b.t_waiting and not b.t_failed) or (v_tab = 'assistant' and b.t_assistant) or (v_tab = 'drafts' and b.t_drafts)
             or (v_tab = 'all' and not b.t_closed) or (v_tab = 'closed' and b.t_closed))
        and (v_before is null or b.last_at < v_before)
      order by b.last_at desc, b.id desc
      limit v_limit + 1)
  )
  select (select j from counts),
         coalesce((select jsonb_agg(jsonb_build_object(
           'id', x.id, 'unit_id', x.unit_id, 'unit_key', x.unit_key, 'unit_name', x.unit_name, 'channel_kind', x.channel_kind,
           'state', x.state, 'owner_kind', x.owner_kind, 'owner_staff_id', x.owner_staff_id, 'owner_name', internal.staff_name(x.owner_staff_id),
           'tags', to_jsonb(x.tags), 'topics', to_jsonb(x.topics), 'priority', x.priority, 'language', coalesce(x.language, (x.gp).language),
           'waiting_since', x.waiting_since, 'window_expires_at', x.window_expires_at, 'standby_until', internal.hub_standby_until(x.id), 'is_test', x.is_test, 'blocked', (x.gp).hub_blocked_at is not null,
           'name', internal.hub_guest_label(x.gp), 'phone_last4', right(coalesce((x.gp).phone, ''), 4), 'last_at', x.last_at,
           -- 30 Nov 2026: «تعذّر الإرسال» — the code (its Arabic reason and next step in the dashboard), never a text
           'send_failed', case when x.t_failed then (select jsonb_build_object('at', x.send_failed_at, 'code', f.error_code, 'class', internal.hub_send_error_class(f.error_code),
                                                                         'author', f.author, 'window_open', coalesce(x.window_expires_at > now(), false))
                                                     from public.hub_messages f where f.id = x.send_failed_message) end,
           'unread', (select count(*) from public.hub_messages i where i.conversation_id = x.id and i.direction = 'in'
                        and i.sent_at > coalesce(greatest(x.last_staff_at, x.last_assistant_at), '-infinity'::timestamptz)),
           'last', (select jsonb_build_object('author', l.author, 'kind', l.kind, 'line', left(split_part(coalesce(l.body, ''), chr(10), 1), 120), 'at', l.sent_at)
                      from public.hub_messages l where l.conversation_id = x.id and l.kind <> 'note' order by l.sent_at desc, l.created_at desc limit 1))
           order by x.grp, x.last_at desc, x.id desc) from page x), '[]'::jsonb),
         (select count(*) > v_limit from page where grp = 1)
    into v_counts, v_rows, v_more;
  select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'key', u.key, 'kind', u.kind, 'name', coalesce(v.name_ar, u.name_ar), 'status', u.status) order by u.sort), '[]') into v_units
    from public.hub_units u left join public.dining_venues v on v.id = u.dining_venue_id where internal.can_unit(u.id, 'view')
       or (u.kind = 'brand' and exists (select 1 from public.hub_conversations y where y.unit_id = u.id and y.unit_id = any (v_ok)));
  return jsonb_build_object('rows', case when v_more then v_rows - (jsonb_array_length(v_rows) - 1) else v_rows end,
                            'more', v_more, 'counts', v_counts, 'units', v_units, 'timers', internal.hub_timers(),
                            'inbox_on', internal.hub_setting_bool('hub_inbox_on'), 'can_edit', internal.can('inbox', 'edit'));
end;
$$;

create or replace function public.hub_inbox_badge(p_test boolean default false) returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::integer from public.hub_conversations c join public.guest_profiles g on g.id = c.guest_profile_id
   where internal.hub_is_waiting(c) and g.hub_blocked_at is null and (not c.is_test or coalesce(p_test, false))
     and c.unit_id = any (array(select unnest(internal.hub_visible_units('view'))))
$$;

-- ── 2. a request for sales from any channel ──
create or replace function public.hub_partner_from_turn(p_turn uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  t public.hub_turns;
  c public.hub_conversations;
  u public.hub_units;
  g public.guest_profiles;
  e public.partner_enquiries;
  f jsonb := coalesce(p -> 'fields', '{}'::jsonb);
  v_ref text := p ->> 'ref';
  v_kind text := p ->> 'kind';
  v_type text;
  v_id uuid;
  v_msg text;
  v_locale text;
  v_name text;
  v_branch text;
  v_phone text;
  v_extra text;
  v_via text;
  int_or_null text := '^[0-9]{1,3}$';
begin
  if coalesce(v_ref, '') !~ '^AR-[0-9]{8}-[A-Z0-9]{4}$' or coalesce(v_kind, '') not in ('group', 'hall') then raise exception 'hub_partner_fields' using errcode = '22023'; end if;
  select * into t from public.hub_turns where id = p_turn;
  if t.id is null then raise exception 'not_found' using errcode = '22023'; end if;
  select * into c from public.hub_conversations where id = t.conversation_id;
  select * into u from public.hub_units where id = c.unit_id;
  select * into g from public.guest_profiles where id = c.guest_profile_id;
  v_locale := case when c.language = 'en' then 'en' else 'ar' end;
  v_name := left(coalesce(nullif(btrim(coalesce(f ->> 'guest_name', '')), ''), nullif(btrim(coalesce(g.wa_profile_name, '')), ''), case when u.kind = 'brand' then 'ضيف السوشيال' else 'ضيف واتساب' end), 120);
  -- «السوشيال» has no branch of its own: the branch of the request, else the conversation's, else both (sales decide)
  v_branch := coalesce(u.branch_slug, case when f ->> 'branch' in ('airport-road', 'shafa-road', 'both') then f ->> 'branch' end,
                       case when c.branch_slug in ('airport-road', 'shafa-road') then c.branch_slug end, 'both');
  -- a social guest has no number on the profile: the mobile given in the chat
  v_phone := coalesce(g.phone, case when f ->> 'phone' ~ '^\+[1-9][0-9]{7,14}$' then f ->> 'phone' end);
  v_extra := nullif(left(btrim(coalesce(f ->> 'extra_request', '')), 300), '');
  v_via := coalesce((select case ch.kind when 'instagram' then 'من محادثة انستجرام' when 'messenger' then 'من محادثة ماسنجر' end
                       from public.hub_channels ch where ch.id = c.channel_id), 'من محادثة واتساب');
  v_msg := concat_ws(' · ', v_via, case when f ? 'layout' then 'ترتيب القاعة: ' || left(f ->> 'layout', 60) end,
                     case when f ? 'coffee_break' then 'استراحة قهوة: ' || case when (f ->> 'coffee_break')::boolean then 'نعم' else 'لا' end end,
                     case when v_extra is not null then 'طلبات إضافية: ' || v_extra end);
  if coalesce((p ->> 'update')::boolean, false) then
    -- a detail added later: the same enquiry, never a second one
    select * into e from public.partner_enquiries where ref = v_ref for update;
    if e.id is null then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
    update public.partner_enquiries
       set check_in = coalesce(nullif(f ->> 'check_in', '')::date, check_in), check_out = coalesce(nullif(f ->> 'check_out', '')::date, check_out),
           guests = coalesce(case when f ->> 'adults' ~ int_or_null then (f ->> 'adults')::int end, guests),
           rooms = coalesce(case when f ->> 'rooms_count' ~ int_or_null then (f ->> 'rooms_count')::int end, rooms),
           organisation = coalesce(nullif(left(btrim(coalesce(f ->> 'organisation', '')), 200), ''), organisation),
           contact_name = coalesce(nullif(left(btrim(coalesce(f ->> 'guest_name', '')), 120), ''), contact_name),
           phone = coalesce(phone, v_phone),
           -- an extra request written after the first message joins it, once
           message = case when v_extra is null or coalesce(message, '') like '%' || v_extra || '%' then message
                          else left(concat_ws(' · ', message, 'طلبات إضافية: ' || v_extra), 1000) end,
           last_activity_at = now()
     where id = e.id;
    insert into public.partner_enquiry_events (enquiry_id, actor_label, kind, to_value) values (e.id, 'مساعد واتساب', 'note', 'تفاصيل إضافية من المحادثة');
    return jsonb_build_object('ok', true, 'updated', true);
  end if;
  if exists (select 1 from public.partner_enquiries x where x.ref = v_ref) then return jsonb_build_object('ok', true, 'already', true); end if;
  v_type := case when v_kind = 'hall' then 'event'
                 when coalesce((f ->> '_umrah')::boolean, false) or coalesce(f ->> 'organisation', '') ~* '(عمر|umrah)' then 'umrah-group'
                 else 'corporate' end;
  v_id := public.partner_enquiry_store(jsonb_build_object(
    'ref', v_ref, 'request_type', v_type, 'branch', v_branch, 'locale', v_locale,
    'check_in', f ->> 'check_in', 'check_out', f ->> 'check_out',
    'guests', case when f ->> 'adults' ~ int_or_null then f ->> 'adults' end, 'rooms', case when f ->> 'rooms_count' ~ int_or_null then f ->> 'rooms_count' end,
    'organisation', nullif(left(btrim(coalesce(f ->> 'organisation', '')), 200), ''), 'name', v_name, 'phone', v_phone, 'message', v_msg,
    'page', coalesce((select ch.kind from public.hub_channels ch where ch.id = c.channel_id), 'whatsapp'), 'is_test', c.is_test or t.is_test));
  return jsonb_build_object('ok', true, 'id', v_id,
    'mail', jsonb_build_object('ref', v_ref, 'locale', v_locale, 'requestType', v_type, 'organisation', coalesce(f ->> 'organisation', ''), 'branch', v_branch,
                               'check_in', coalesce(f ->> 'check_in', ''), 'check_out', coalesce(f ->> 'check_out', ''),
                               'nights', case when f ->> 'check_in' <> '' and f ->> 'check_out' <> '' then ((f ->> 'check_out')::date - (f ->> 'check_in')::date) else 0 end,
                               'guests', coalesce(case when f ->> 'adults' ~ int_or_null then (f ->> 'adults')::int end, 0),
                               'rooms', case when f ->> 'rooms_count' ~ int_or_null then (f ->> 'rooms_count')::int end,
                               'meals', '', 'name', v_name, 'phone', coalesce(v_phone, ''), 'email', '', 'notes', v_msg, 'receivedAt', now()),
    -- the existing sales email: To = the active partners recipients, the central ones copied (none → the central ones)
    'to', (select coalesce(jsonb_agg(distinct r.email), '[]'::jsonb) from public.booking_notification_recipients r where r.active and r.scope = 'partners'),
    'cc', (select coalesce(jsonb_agg(distinct r.email), '[]'::jsonb) from public.booking_notification_recipients r where r.active and r.scope = 'central'));
end;
$$;

-- ── 3. «أسعار الخدمات»: the packages' regular prices ──
create table public.service_packages (
  id text primary key check (id ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  offer_slug text not null,
  sort integer not null default 0,
  title_ar text, title_en text, note_ar text, note_en text,
  name_ar text not null check (char_length(name_ar) between 2 and 80),
  name_en text not null check (char_length(name_en) between 2 and 80),
  items_ar jsonb not null default '[]'::jsonb, items_en jsonb not null default '[]'::jsonb,
  choice_ar text, choice_en text,
  branches text[] not null default '{}',
  price numeric(10, 2) not null check (price > 0 and price <= 100000),
  updated_at timestamptz not null default now()
);
comment on table public.service_packages is 'The regular price of a celebration package (SAR, VAT included), recorded in «أسعار الخدمات» with the package as its offer describes it: what the assistant gives once the offer ended. A package without a row has no regular price → the team. Read by the service role; written by service_package_price_set.';
alter table public.service_packages enable row level security;
revoke all on public.service_packages from public, anon, authenticated;
grant select on public.service_packages to service_role;
create trigger service_packages_audit after insert or delete or update on public.service_packages
  for each row execute function internal.audit('name_ar', 'name_en', 'price', 'offer_slug');

-- the key of a package = the package question's button (supabase/functions/_shared/hub/sources/index.ts packageKey)
create function internal.package_key(p_name_en text, p_ord integer) returns text
language sql immutable set search_path = '' as $$
  select coalesce(nullif(left(btrim(regexp_replace(regexp_replace(lower(coalesce(p_name_en, '')), '\mpackages?\M', ' ', 'g'), '[^a-z0-9]+', '-', 'g'), '-'), 40), ''), 'p' || p_ord)
$$;
revoke execute on function internal.package_key(text, integer) from public, anon, authenticated;

create function internal.service_packages_list() returns jsonb
language sql stable security definer set search_path = '' as $$
  with live as (
    select o.slug, o.live, x.v as p, x.ord::integer as ord, internal.package_key(x.v ->> 'name_en', x.ord::integer) as key,
           nullif(o.live ->> 'valid_to', '')::date as valid_to,
           coalesce(nullif(o.live ->> 'valid_from', '')::date <= internal.riyadh_today(), true)
             and coalesce(nullif(o.live ->> 'valid_to', '')::date >= internal.riyadh_today(), true) and o.archived_at is null as running
      from public.offers o cross join lateral jsonb_array_elements(coalesce(o.live -> 'packages', '[]'::jsonb)) with ordinality x(v, ord)
     where o.live is not null and o.live ->> 'kind' = 'packages' and not o.is_test
  ), one as (
    -- the same package in two offers: the running one, else the latest
    select distinct on (key) * from live order by key, running desc, valid_to desc nulls first
  )
  select coalesce(jsonb_agg(jsonb_build_object('key', r.key, 'offer', r.slug, 'name', r.name_ar, 'offer_price', r.offer_price, 'was_price', r.was_price,
                                               'valid_to', r.valid_to, 'running', r.running, 'price', r.price) order by r.running desc, r.sort, r.key), '[]'::jsonb)
    from (select l.key, l.slug, l.p ->> 'name_ar' as name_ar, nullif(l.p ->> 'price', '')::numeric as offer_price, nullif(l.p ->> 'was_price', '')::numeric as was_price,
                 l.valid_to, l.running, s.price, l.ord as sort
            from one l left join public.service_packages s on s.id = l.key
          union all
          -- a recorded package whose offer is no longer there
          select s.id, s.offer_slug, s.name_ar, null, null, null, false, s.price, s.sort
            from public.service_packages s where not exists (select 1 from one l where l.key = s.id)) r
$$;
revoke execute on function internal.service_packages_list() from public, anon, authenticated;

create or replace function public.hub_service_prices() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not internal.can('knowledge', 'view') then raise exception 'not allowed' using errcode = '42501'; end if;
  return jsonb_build_object(
    'breakfast', internal.breakfast_fees(null, null),
    'extra_bed_per_night', (select (s.value #>> '{}')::numeric from public.settings s where s.key = 'extra_bed_per_night'),
    'fees', public.site_fees(),
    -- 24 Dec 2026 (Ahmed): the celebration packages — the offer's price while it runs, and the regular price after it
    'packages', internal.service_packages_list(),
    'can_edit_packages', internal.can('settings', 'edit') and internal.all_branches());
end;
$$;

-- record, change or remove (p_price null) the regular price of one package — settings: edit on every branch; audited; the
-- previous price comes back for «تراجع»
create function public.service_package_price_set(p_key text, p_price numeric) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_old numeric;
  v_new numeric := round(p_price, 2);
  o jsonb;
  k jsonb;
  v_slug text;
  v_ord integer;
  v_batch uuid;
begin
  if not (internal.can('settings', 'edit') and internal.all_branches()) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_price is not null and (v_new <= 0 or v_new > 100000) then raise exception 'package_price' using errcode = '22023'; end if;
  v_batch := internal.begin_batch();
  select s.price into v_old from public.service_packages s where s.id = p_key for update;
  if v_new is null then
    delete from public.service_packages where id = p_key;
    return jsonb_build_object('ok', true, 'batch_id', v_batch, 'before', v_old, 'price', null);
  end if;
  -- the package as its offer describes it today (the running offer, else the latest)
  select x.slug, x.live, y.v, y.ord::integer into v_slug, o, k, v_ord
    from public.offers x cross join lateral jsonb_array_elements(coalesce(x.live -> 'packages', '[]'::jsonb)) with ordinality y(v, ord)
   where x.live is not null and x.live ->> 'kind' = 'packages' and not x.is_test and internal.package_key(y.v ->> 'name_en', y.ord::integer) = p_key
   order by (x.archived_at is null and coalesce(nullif(x.live ->> 'valid_to', '')::date >= internal.riyadh_today(), true)) desc, nullif(x.live ->> 'valid_to', '')::date desc nulls first
   limit 1;
  if k is null then
    update public.service_packages set price = v_new, updated_at = now() where id = p_key;
    if not found then raise exception 'not_found' using errcode = '22023'; end if;
    return jsonb_build_object('ok', true, 'batch_id', v_batch, 'before', v_old, 'price', v_new);
  end if;
  insert into public.service_packages (id, offer_slug, sort, title_ar, title_en, note_ar, note_en, name_ar, name_en, items_ar, items_en, choice_ar, choice_en, branches, price)
  values (p_key, v_slug, v_ord, o ->> 'title_ar', o ->> 'title_en', o ->> 'note_ar', o ->> 'note_en', k ->> 'name_ar', k ->> 'name_en',
          coalesce(k -> 'items_ar', '[]'::jsonb), coalesce(k -> 'items_en', '[]'::jsonb), k ->> 'choice_ar', k ->> 'choice_en',
          array(select jsonb_array_elements_text(case when jsonb_typeof(o -> 'branches') = 'array' then o -> 'branches' else '[]'::jsonb end)), v_new)
  on conflict (id) do update set offer_slug = excluded.offer_slug, sort = excluded.sort, title_ar = excluded.title_ar, title_en = excluded.title_en,
    note_ar = excluded.note_ar, note_en = excluded.note_en, name_ar = excluded.name_ar, name_en = excluded.name_en, items_ar = excluded.items_ar, items_en = excluded.items_en,
    choice_ar = excluded.choice_ar, choice_en = excluded.choice_en, branches = excluded.branches, price = excluded.price, updated_at = now();
  return jsonb_build_object('ok', true, 'batch_id', v_batch, 'before', v_old, 'price', v_new);
end;
$$;
revoke execute on function public.service_package_price_set(text, numeric) from public, anon;
grant execute on function public.service_package_price_set(text, numeric) to authenticated, service_role;
