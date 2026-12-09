-- «الأساسي» never prices a stay (Ahmed, 9 Dec 2026 — DECISIONS.md 2026-12-09 «No price without a dated rate»).
-- Never edit or re-run; a fix is a new migration.
--  1. internal.rate_on: a night's price is its dated rate only (the latest active override), never room_types.base_rate.
--     quote_stay, submit_booking, staff_confirm_reservation, staff_set_children_ages, the WhatsApp assistant (through
--     quote_stay / hub_book_draft), offer_from_prices and «يبدأ من» all price through it, so a night without a dated rate
--     has no price on every path. «الأساسي» stays only for the dashboard rate warnings (add_rate_override's sanity flag).
--  2. internal.night_rate_ok (the assistant's nearest dates): every night has a dated rate — the base rate no longer counts.
--  3. internal.rates_until / public.rates_until(): per branch, the last night with a dated rate for any room type offered
--     on the site (active, bookable, on the site, visible, not a test type) — the site calendar's last departure is the day
--     after it, the dashboard shows it («آخر تاريخ عليه أسعار»).
--  4. submit_booking: a stay with a night without a dated rate (or, «أي غرفة متاحة», after the branch's last dated night)
--     raises rates_closed — nothing stored, no request (booking-request answers 422; hub_book_draft → not_bookable).
--  5. The guest-facing label «أسعار الموقع 2027» / "Website rates 2027" renamed «سعر الليلة» / "Nightly rate" on every rate
--     that carries it, both branches — an audited UPDATE in one batch (undoable from «السجل» like a dashboard label change).
--     No price, date, inventory or setting changes.

-- ── 1. the night's price: its dated rate only ──
create or replace function internal.rate_on(p_room_type uuid, p_night date)
returns table (price numeric, override_id uuid, override_label text, override_label_en text)
language sql stable security definer set search_path = '' as $$
  select o.price, o.id, o.label, o.label_en
    from public.room_types rt
    left join lateral (
      select ro.id, ro.price, ro.label, ro.label_en
        from public.rate_overrides ro
       where ro.room_type_id = rt.id and ro.active
         and p_night between ro.date_from and ro.date_to
         and (ro.weekdays & (1 << extract(dow from p_night)::int)) <> 0
       order by ro.created_at desc, ro.id desc
       limit 1) o on true
   where rt.id = p_room_type
$$;

-- ── 2. the assistant's nearest dates: every night has a dated rate ──
create or replace function internal.night_rate_ok(p_room_type uuid, p_from date, p_to date) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (
    select 1 from generate_series(p_from, p_to - 1, interval '1 day') n
     where (select r.price from internal.rate_on(p_room_type, n::date) r) is null)
$$;

-- ── 3. the last night with a dated rate, per branch ──
create or replace function internal.rates_until(p_branch text, p_test boolean default false) returns date
language sql stable security definer set search_path = '' as $$
  select max(d::date)
    from public.room_types rt
    join public.rate_overrides ro on ro.room_type_id = rt.id and ro.active and ro.price is not null
    cross join lateral generate_series(greatest(ro.date_from, ro.date_to - 6)::timestamp, ro.date_to::timestamp, interval '1 day') d
   where rt.branch = p_branch and rt.active and rt.bookable and rt.on_site and (not rt.is_test or p_test)
     and internal.site_visible(rt.branch, rt.slug)
     and (ro.weekdays & (1 << extract(dow from d)::int)) <> 0
$$;
revoke execute on function internal.rates_until(text, boolean) from public, anon, authenticated;

create or replace function public.rates_until() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(b.slug, internal.rates_until(b.slug)), '{}'::jsonb)
    from public.branches b
   where b.active
$$;
revoke execute on function public.rates_until() from public;
grant execute on function public.rates_until() to anon, authenticated, service_role;

-- ── 4. submit_booking: refused without a dated rate ──
create or replace function public.submit_booking(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_test boolean := internal.test_token_ok(p ->> 'test_token');
  v_branch text := p ->> 'branch';
  v_ci date := (p ->> 'check_in')::date;
  v_co date := (p ->> 'check_out')::date;
  v_adults integer := (p ->> 'adults')::int;
  v_children integer := coalesce((p ->> 'children')::int, 0);
  -- 6 Dec 2026: NULL when the guest was not asked (a room-only booking of the step form) — staff see «—», never 0
  v_children_stored integer := nullif(p ->> 'children', '')::int;
  -- the meal plan (6 Dec 2026): meal_plan, else the former breakfast choice (an older page)
  v_plan text := internal.meal_plan_code(p ->> 'meal_plan', p ->> 'breakfast');
  v_ages integer[];
  v_bands integer[];
  v_beds integer := coalesce((p ->> 'extra_beds')::int, 0);
  v_room public.room_types;
  v_price jsonb;
  v_reason text;
  v_rows jsonb;
  v_low jsonb := '[]'::jsonb;
  v_status public.reservation_status := 'request';
  v_id uuid;
  v_quoted numeric := nullif(p ->> 'quoted_total', '')::numeric;
  v_total numeric;
  v_code text := nullif(upper(btrim(coalesce(p ->> 'promo_code', ''))), '');
  v_today date := internal.riyadh_today();
  v_promo text;
  -- Guest Hub H8: a test booking made in the chat (hub_book_draft sets it for this transaction only): stored is_test, never
  -- takes a room from the inventory and has no nights — the website's own bookings never carry it
  v_hub_test boolean := coalesce(current_setting('app.hub_test_booking', true), '') = 'on';
begin
  perform set_config('app.actor', 'website', true);
  -- a branch or room type hidden from the site (3 Nov 2026) takes no booking: nothing is stored, the form shows the field
  if not internal.site_visible(v_branch, nullif(p ->> 'room', '')) then
    raise exception 'not_on_site' using errcode = '22023';
  end if;
  if jsonb_typeof(p -> 'children_ages') = 'array' then
    select array_agg(a::int) into v_ages from jsonb_array_elements_text(p -> 'children_ages') a;
  end if;
  if coalesce(cardinality(v_ages), 0) <> v_children then v_ages := null; end if;
  -- children by age band (7 Dec 2026 — the booking form): one band per child; each priced through the oldest age it covers
  -- (internal.child_band_ages), so the stored ages re-price exactly as the bands on a staff confirm. A band the Settings
  -- tiers no longer have is refused (children_bands — the guest picks again); a count that is not one per child leaves the
  -- ages unknown, as for ages (needs_ages).
  if jsonb_typeof(p -> 'children_bands') = 'array' and jsonb_array_length(p -> 'children_bands') > 0 then
    select array_agg(b::int) into v_bands from jsonb_array_elements_text(p -> 'children_bands') b;
    if cardinality(v_bands) <> v_children then
      v_bands := null;
      v_ages := null;
    else
      v_ages := internal.child_band_ages(v_bands);
      if v_ages is null then raise exception 'children_bands' using errcode = '22023'; end if;
    end if;
  end if;
  if nullif(p ->> 'room', '') is not null then
    select rt.* into v_room from public.room_types rt
     where rt.branch = v_branch and rt.slug = p ->> 'room' and (not rt.is_test or v_test);
  end if;
  if nullif(p ->> 'room', '') is not null and v_room.id is null then
    raise exception 'unknown room type % at %', p ->> 'room', v_branch using errcode = '22023';
  end if;
  if v_code is not null and v_code !~ '^[A-Z0-9][A-Z0-9-]{2,19}$' then raise exception 'promo_format' using errcode = '22023'; end if;
  -- the plan must be offered at this branch for every night of the stay (raises meal_plan)
  perform internal.meal_plan_assert(v_branch, v_plan, v_ci, v_co);

  if v_room.id is not null then
    v_price := internal.price_stay_offer(v_room.id, v_ci, v_co, v_adults, v_children, v_ages, v_beds, v_plan, v_code, v_today, v_test);
    v_total := (v_price ->> 'total')::numeric;
    v_promo := v_price -> 'promo' ->> 'status';
  elsif v_code is not null then
    v_promo := internal.promo_basic(v_code, v_branch, v_today, v_test);
  end if;
  -- 9 Dec 2026 (Ahmed): «الأساسي» never prices a stay. A stay with a night that has no dated rate for the room type
  -- (internal.rate_on gives no price) — or, with «أي غرفة متاحة», a night after the branch's last dated night
  -- (internal.rates_until) — is refused: nothing is quoted, booked or stored as a request
  if v_room.id is not null and not coalesce((v_price ->> 'complete')::boolean, false) then
    raise exception 'rates_closed' using errcode = '22023';
  end if;
  if v_room.id is null and v_co is not null and (internal.rates_until(v_branch, v_test) is null or v_co - 1 > internal.rates_until(v_branch, v_test)) then
    raise exception 'rates_closed' using errcode = '22023';
  end if;
  -- a code the guest entered must be valid for this request (it never silently disappears)
  if v_code is not null and v_promo not in ('applied', 'better_offer', 'unpriced', 'ok') then
    raise exception 'promo_%', v_promo using errcode = '22023';
  end if;
  v_reason := internal.policy_gate(v_room, v_branch, v_ci, v_co, v_adults, v_beds, coalesce((p ->> 'needs_coordination')::boolean, false), v_test);
  if v_reason is null and not coalesce((v_price ->> 'complete')::boolean, false) then v_reason := 'no_rate'; end if;
  -- breakfast for children cannot be priced without their ages (Q2): a request, never an error
  if v_reason is null and coalesce((v_price ->> 'needs_ages')::boolean, false) then v_reason := 'needs_ages'; end if;
  -- H10 (D1, Ahmed 18 Nov 2026): a booking made in the chat (hub_book_draft) is a request reception confirms until the
  -- dashboard inventory matches real occupancy — never an instant confirmation; the website's bookings are unchanged
  if v_reason is null and coalesce(current_setting('app.hub_chat_request', true), '') = 'on' then v_reason := 'chat_request'; end if;

  if v_reason is null then
    v_rows := internal.lock_stay(v_room.id, v_ci, v_co);
    v_reason := internal.night_gate(v_rows, v_co - v_ci);
    if v_reason is null then
      -- prices (and offers) may have changed since the quote: recompute after the lock, refuse to book on a difference
      v_price := internal.price_stay_offer(v_room.id, v_ci, v_co, v_adults, v_children, v_ages, v_beds, v_plan, v_code, v_today, v_test);
      v_total := (v_price ->> 'total')::numeric;
      if v_quoted is null or v_total is null or v_quoted <> v_total then
        return jsonb_build_object('status', 'price_changed', 'quote', v_price - 'complete' - 'promo', 'promo', v_price -> 'promo', 'is_test', v_test);
      end if;
      if not v_hub_test then v_low := internal.take_stay(v_room.id, v_ci, v_co); end if;
      v_status := 'confirmed';
    end if;
  end if;

  insert into public.reservations (
    ref, status, confirmation, fallback_reason, source, branch, room_type_id, check_in, check_out, adults, children, children_ages, children_bands,
    extra_beds, breakfast, needs_coordination, capacity_at_request, guest_name, phone, email, notes, locale, page_url, user_agent,
    room_total, breakfast_total, extra_beds_total, total, extra_bed_fee_per_night, pricing, quoted_total, confirmed_at, is_test,
    offer, promo_code, base_total, discount_total, visit, meal_plan, meals_total)
  values (
    p ->> 'ref', v_status, case when v_status = 'confirmed' then 'instant' end, v_reason, 'website', v_branch, v_room.id, v_ci, v_co,
    v_adults, v_children_stored, v_ages, v_bands, v_beds,
    (case when exists (select 1 from public.meal_plans mp where mp.code = v_plan and 'breakfast' = any (mp.meals)) then 'with' else 'without' end)::public.breakfast_choice, coalesce((p ->> 'needs_coordination')::boolean, false),
    nullif(p ->> 'capacity', '')::int, p ->> 'name', p ->> 'phone', nullif(p ->> 'email', ''), nullif(p ->> 'notes', ''),
    coalesce(p ->> 'locale', 'ar'), nullif(left(p ->> 'page', 500), ''), nullif(left(p ->> 'user_agent', 300), ''),
    (v_price ->> 'room_total')::numeric, (v_price ->> 'breakfast_total')::numeric, (v_price ->> 'extra_beds_total')::numeric, v_total,
    case when v_beds > 0 then coalesce((v_price ->> 'extra_bed_fee')::numeric, (internal.setting('extra_bed_per_night') #>> '{}')::numeric) end,
    v_price - 'complete', v_quoted, case when v_status = 'confirmed' then now() end, v_test or v_hub_test,
    v_price -> 'offer', v_code, (v_price ->> 'base_total')::numeric, nullif((v_price ->> 'discount')::numeric, 0),
    internal.clean_visit(p -> 'visit'), v_plan, (v_price ->> 'meals_total')::numeric)
  returning id into v_id;

  -- the booking form's marketing consent (3 Nov 2026, part A): optional, never changes the price or the confirmation;
  -- recorded on the profile the insert linked (source booking, the text version the form showed)
  if coalesce((p ->> 'marketing_consent')::boolean, false) then
    perform internal.guest_consent_from_booking(v_id, p ->> 'consent_version');
  end if;

  if v_status = 'confirmed' and not v_hub_test then
    insert into public.reservation_nights (reservation_id, night, room_type_id, price)
    select v_id, (n ->> 'night')::date, v_room.id, (n ->> 'price')::numeric from jsonb_array_elements(v_price -> 'nights') n;
  end if;
  insert into public.reservation_status_history (reservation_id, from_status, to_status, actor_label, note)
  values (v_id, null, v_status, 'website', v_reason);

  return jsonb_build_object('status', v_status, 'id', v_id, 'ref', p ->> 'ref', 'reason', v_reason, 'is_test', v_test or v_hub_test,
                            'room', case when v_room.id is not null then jsonb_build_object('slug', v_room.slug, 'name_ar', v_room.name_ar, 'name_en', v_room.name_en) end,
                            'quote', v_price - 'complete' - 'promo', 'promo', v_price -> 'promo', 'low', v_low);
end;
$$;

-- ── 5. the guest-facing label: «سعر الليلة» / "Nightly rate" ──
do $do$
declare v_n integer;
begin
  perform internal.begin_batch();
  perform set_config('app.actor', 'أحمد — 9 ديسمبر 2026: تسمية السعر للضيف «سعر الليلة»', true);
  update public.rate_overrides o
     set label = case when o.label = 'أسعار الموقع 2027' then 'سعر الليلة' else o.label end,
         label_en = case when o.label_en = 'Website rates 2027' then 'Nightly rate' else o.label_en end
   where o.label = 'أسعار الموقع 2027' or o.label_en = 'Website rates 2027';
  get diagnostics v_n = row_count;
  raise notice 'nightly rate label: % rate(s) renamed', v_n;
  if exists (select 1 from public.rate_overrides o where o.label = 'أسعار الموقع 2027' or o.label_en = 'Website rates 2027') then
    raise exception 'nightly rate label: a rate still carries the old label';
  end if;
  perform set_config('app.actor', '', true);
end;
$do$;
