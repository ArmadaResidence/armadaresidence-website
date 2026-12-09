-- «يبدأ من» automatic (Ahmed, 9 Dec 2026 — DECISIONS.md 2026-12-09 «VAT-inclusive prices, the VAT breakdown, an automatic
-- «يبدأ من»», part C).
--
-- ONE rule for every «يبدأ من» / "From" of a room type, read at runtime (no rebuild, no manual work):
--   the lowest room-only nightly price (VAT-inclusive, as stored; no meals, no offer) over the next 30 nights from today
--   in Asia/Riyadh, counting only nights that are open (not stop_sell), have rooms_to_sell ≥ 1 and have a rate
--   (internal.rate_on — the same nightly price quote_stay charges), and only room types offered on the website
--   (active, bookable, on_site, not test, visible in «المحتوى والظهور»), while the branch shows prices.
--   No such night → no row: the site keeps «السعر حسب التاريخ…» and the assistant gives no «يبدأ من».
--
-- internal.room_from_rows is that rule; public.room_from_prices (the website's room pages, anon) and public.hub_from_prices
-- (the WhatsApp assistant's «السعر أولًا», service role) both read it. Before: room_from_prices took 60 nights and did not
-- check on_site / site_visible; hub_from_prices had its own copy over p_days nights. hub_from_prices keeps its signature;
-- p_days is ignored (the window is the rule's). Nothing else changes: no rate, inventory, switch, offer or booking.

create or replace function internal.from_price_days() returns integer
language sql immutable set search_path = '' as $$
  select 30
$$;
revoke all on function internal.from_price_days() from public;

create or replace function internal.room_from_rows(p_branch text, p_show_all boolean default false)
returns table (branch text, room_slug text, from_price numeric)
language sql stable security definer set search_path = '' as $$
  select rt.branch, rt.slug, min(r.price)
    from public.room_types rt
    cross join generate_series(internal.riyadh_today()::timestamp,
                               (internal.riyadh_today() + internal.from_price_days() - 1)::timestamp, interval '1 day') g(d)
    join public.inventory_days i on i.room_type_id = rt.id and i.night = g.d::date and not i.stop_sell and i.rooms_to_sell >= 1
    cross join lateral internal.rate_on(rt.id, g.d::date) r
   where (p_branch is null or rt.branch = p_branch)
     and rt.active and rt.bookable and rt.on_site and not rt.is_test and r.price is not null
     and internal.site_visible(rt.branch, rt.slug)
     and (internal.branch_switch('show_prices', rt.branch) or p_show_all)
   group by rt.branch, rt.slug
$$;
revoke all on function internal.room_from_rows(text, boolean) from public;

-- the website (room pages): every branch; test mode (x-armada-test) also sees a branch whose prices are hidden, as before
create or replace function public.room_from_prices()
returns table (branch text, room_slug text, from_price numeric)
language sql stable security definer set search_path = '' as $$
  select f.branch, f.room_slug, f.from_price from internal.room_from_rows(null, internal.header_test()) f
$$;

-- the assistant (spec «السعر أولًا»): one branch, the same rule and window
create or replace function public.hub_from_prices(p_branch text, p_days integer default 30)
returns table (room_slug text, from_price numeric)
language sql stable security definer set search_path = '' as $$
  select f.room_slug, f.from_price from internal.room_from_rows(p_branch, false) f
$$;
