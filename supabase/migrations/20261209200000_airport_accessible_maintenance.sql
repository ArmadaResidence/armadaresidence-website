-- 9 Dec 2026 — close the Airport Road accessible room for maintenance (Ahmed, 9 Dec 2026 in chat — DECISIONS.md
-- 2026-12-09 «Airport Road accessible room closed for maintenance»): Nazeel unit 120, the branch's only accessible room,
-- is out of service until 5 Jan 2027.
--
-- A reviewed data migration (Ahmed's approved path for production data since 14 Nov 2026 — a session never borrows a
-- staff session to call the dashboard's RPCs). It writes exactly what public.set_inventory writes for
-- «0 غرف للبيع + مغلق» over the range: every night from today (Asia/Riyadh) up to and including 5 Jan 2027 of
-- airport-road / accessible-room → rooms_to_sell 0, stop_sell true; a missing night is inserted closed (booked 0).
-- Audited by the inventory_days trigger in ONE batch (acce5520-0000-4000-8000-000000000120, actor below), so «السجل»
-- shows it and «استرجاع هذا التغيير» can undo it. Nights already closed are left as they are (no audit row).
-- Nothing else: no rate, no other room type, no Shafa Road, no night after 5 Jan 2027, no booking, no switch.
-- Refuses to run if a night in the range holds a booking (booked > 0) — that is reception's to handle first.

do $do$
declare
  v_rt uuid;
  v_from date := internal.riyadh_today();
  v_to date := date '2027-01-05';
begin
  select rt.id into v_rt from public.room_types rt
   where rt.branch = 'airport-road' and rt.slug = 'accessible-room' and not rt.is_test;
  if v_rt is null then raise exception 'airport-road accessible-room not found — nothing written'; end if;
  if v_from > v_to then raise notice 'range already past — nothing written'; return; end if;
  if exists (select 1 from public.inventory_days i
              where i.room_type_id = v_rt and i.night between v_from and v_to and i.booked > 0) then
    raise exception 'a night in the range holds a booking — nothing written';
  end if;

  perform set_config('app.batch', 'acce5520-0000-4000-8000-000000000120', true);
  perform set_config('app.actor', 'إغلاق للصيانة — الغرفة المهيأة، طريق المطار (وحدة 120)', true);

  update public.inventory_days i
     set rooms_to_sell = 0, stop_sell = true
   where i.room_type_id = v_rt
     and i.night between v_from and v_to
     and (i.rooms_to_sell <> 0 or not i.stop_sell);

  insert into public.inventory_days (room_type_id, night, rooms_to_sell, booked, stop_sell)
  select v_rt, g.d::date, 0, 0, true
    from generate_series(v_from::timestamp, v_to::timestamp, interval '1 day') g(d)
   where not exists (select 1 from public.inventory_days i where i.room_type_id = v_rt and i.night = g.d::date);

  perform set_config('app.batch', '', true);
  perform set_config('app.actor', '', true);
end $do$;
