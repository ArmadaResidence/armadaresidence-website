-- Multi-room booking in the chat (Ahmed, 16 Dec 2026 — DECISIONS.md 2026-12-16 «Multi-room booking in the assistant»;
-- migration 20261216200000_guest_hub_multi_room):
--   S  the switch hub_multi_room (OFF; nothing booked while off), the group columns; Q a QA conversation books while OFF
--      (test requests, no room — migration 20261216300000, the production smoke);
--   P  internal.hub_party_split (booking.ts partySplit is its twin — hub-multiroom-check);
--   F  public.hub_rooms_free: the rooms free on EVERY night (a closed night or a missing row = 0), service role only;
--   B  hub_book_draft_multi: N requests (never instant, reason multi_room), one group, the guest's ref = room 1's, no room
--      held, the draft confirmed, one booking event, reception's WhatsApp alert naming the rooms; a second tap → already;
--   R  refusals with nothing stored: rooms_short (what is free), a party larger than N × capacity, a summary that differs,
--      5 rooms (a group — hub_group_min_rooms − 1), one room, not the service role;
--   C  staff_confirm_reservation confirms every room in ONE transaction, all or none (the room that fails named); a
--      group's room type is not changed on confirm;
--   X  a cancel cancels every room and gives the rooms back; a second cancel → already;
--   A  ONE arrival reminder per group; L the per-phone limit counts a group once; T a test guest → test requests, no room.
-- ONE transaction, ROLLED BACK at the end. The test numbers are fictional (+1 555 01xx), the refs fake (2099).
begin;
set constraints all immediate;

create temp table _r (n serial primary key, test text, ok boolean, detail text);
create temp table _ids (k text primary key, id uuid);
create temp table _res (k text primary key, j jsonb);
grant all on _r, _ids, _res to authenticated, anon, service_role;
grant usage on sequence _r_n_seq to authenticated, anon, service_role;
create function pg_temp._check(p_test text, p_ok boolean, p_detail text default null) returns void
language sql as $$ insert into _r (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
create function pg_temp._id(p_k text) returns uuid language sql stable as $$ select id from _ids where k = p_k $$;
create function pg_temp._j(p_k text) returns jsonb language sql stable as $$ select j from _res where k = p_k $$;
create function pg_temp._save(p_k text, p_j jsonb) returns void language sql as $$ insert into _res values (p_k, p_j) on conflict (k) do update set j = excluded.j $$;
create function pg_temp._root() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('app.batch', '', true);
end $$;
create function pg_temp._service() returns void language plpgsql as $$
begin
  perform pg_temp._root();
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  perform set_config('role', 'service_role', true);
end $$;
create function pg_temp._as(p_k text) returns void language plpgsql as $$
declare v_sid uuid;
begin
  perform pg_temp._root();
  select s.id into v_sid from auth.sessions s where s.user_id = pg_temp._id(p_k) limit 1;
  if v_sid is null then
    v_sid := gen_random_uuid();
    insert into auth.sessions (id, user_id, created_at, updated_at) values (v_sid, pg_temp._id(p_k), now(), now());
  end if;
  insert into internal.verified_sessions (session_id, user_id, method) values (v_sid, pg_temp._id(p_k), 'code') on conflict (session_id) do nothing;
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp._id(p_k), 'role', 'authenticated', 'aal', 'aal1', 'session_id', v_sid)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp._fails(p_test text, p_sql text, p_state text) returns void language plpgsql as $$
begin
  execute p_sql;
  perform pg_temp._check(p_test, false, 'no error');
exception when others then
  perform pg_temp._check(p_test, sqlstate = p_state or sqlerrm like p_state || '%', sqlstate || ' ' || sqlerrm);
end $$;
create function pg_temp._d(p_days integer) returns date language sql stable as $$ select (now() at time zone 'Asia/Riyadh')::date + p_days $$;

-- ── fixtures: the branch's switches on, one room type of capacity 2 with a dated rate and TWO rooms a night, staff ──
update public.settings set value = jsonb_set(jsonb_set(coalesce(value, '{}'::jsonb), '{airport-road}', 'true'), '{shafa-road}', 'true') where key in ('show_prices', 'instant_booking', 'wa_arrival_reminder');
insert into _ids select 'rt', id from public.room_types where branch = 'airport-road' and not is_test and active order by sort, slug limit 1;
update public.room_types set bookable = true, on_site = true, base_rate = coalesce(base_rate, 300), capacity = 2, units = null where id = pg_temp._id('rt');
delete from public.rate_overrides where room_type_id = pg_temp._id('rt');
insert into public.rate_overrides (room_type_id, date_from, date_to, price, active, created_at)
select rt.id, pg_temp._d(0), pg_temp._d(420), coalesce(rt.base_rate, 300), true, now() - interval '1 day' from public.room_types rt where rt.id = pg_temp._id('rt');
insert into public.inventory_days (room_type_id, night, rooms_to_sell, booked, stop_sell)
select pg_temp._id('rt'), pg_temp._d(n), 2, 0, false from generate_series(1, 80) n
on conflict (room_type_id, night) do update set rooms_to_sell = 2, booked = 0, stop_sell = false;
insert into _res select 'slug', to_jsonb(slug) from public.room_types where id = pg_temp._id('rt');
insert into _res select 'rtname', to_jsonb(name_ar) from public.room_types where id = pg_temp._id('rt');

insert into _ids values ('admin', gen_random_uuid());
insert into auth.users (id, email, aud, role) select id, k || '@sql-multiroom.qa.invalid', 'authenticated', 'authenticated' from _ids where k = 'admin';
insert into public.staff (user_id, full_name, role, branch, active) values (pg_temp._id('admin'), 'QA multi-room admin', 'admin', null, true);

insert into _ids select 'unit', id from public.hub_units where key = 'airport-road';
insert into _ids select 'ch', c.id from public.hub_channels c where c.unit_id = pg_temp._id('unit') order by c.created_at limit 1;
with g as (insert into public.guest_profiles (phone, is_test) values ('+15550100901', false) returning id) insert into _ids select 'g', id from g;
with g as (insert into public.guest_profiles (phone, is_test) values ('+15550100902', false) returning id) insert into _ids select 'gt', id from g;
insert into public.hub_staff_slots (branch_slug, position, name, phone, role, days, start_time, end_time, active, test_as_guest, consent_at)
values ('airport-road', 5, 'QA multi-room test guest', '+15550100902', 'staff', '{0,1,2,3,4,5,6}', '00:00', '23:59', true, true, now());
with c as (insert into public.hub_conversations (unit_id, channel_id, guest_profile_id, state, window_expires_at, is_test)
           values (pg_temp._id('unit'), pg_temp._id('ch'), pg_temp._id('g'), 'awaiting_confirmation', now() + interval '20 hours', false) returning id) insert into _ids select 'c', id from c;
with c as (insert into public.hub_conversations (unit_id, channel_id, guest_profile_id, state, window_expires_at, is_test)
           values (pg_temp._id('unit'), pg_temp._id('ch'), pg_temp._id('gt'), 'awaiting_confirmation', now() + interval '20 hours', false) returning id) insert into _ids select 'ct', id from c;

-- a summary of N rooms (the draft's fields.rooms and the chosen card's rooms); one open draft per conversation, so each
-- earlier one is closed first
create function pg_temp._draft(p_c uuid, p_from integer, p_rooms integer, p_adults integer, p_children integer default 0, p_ages jsonb default null) returns uuid language sql as $$
  update public.hub_drafts set status = 'abandoned' where conversation_id = p_c and status = 'open';
  insert into public.hub_drafts (conversation_id, kind, status, version, fields, quote, is_test)
  values (p_c, 'stay', 'open', 2,
          jsonb_build_object('branch', 'airport-road', 'room_type', pg_temp._j('slug') #>> '{}', 'check_in', pg_temp._d(p_from), 'check_out', pg_temp._d(p_from + 2),
                             'adults', p_adults, 'children', p_children, 'child_ages', p_ages, 'breakfast', 'without', 'guest_name', 'QA Guest', 'rooms', p_rooms),
          jsonb_build_object('chosen', jsonb_build_object('room', pg_temp._j('slug') #>> '{}', 'total', 1200, 'instant', false, 'extra_beds', 0, 'rooms', p_rooms)), false)
  returning id
$$;
create function pg_temp._inv(p_from integer) returns jsonb language sql stable as $$
  select jsonb_agg(jsonb_build_array(rooms_to_sell, booked) order by night) from public.inventory_days
   where room_type_id = pg_temp._id('rt') and night in (pg_temp._d(p_from), pg_temp._d(p_from + 1))
$$;
create function pg_temp._book(p_k text, p_draft uuid, p_refs text[]) returns void language plpgsql as $$
begin
  perform pg_temp._service();
  perform pg_temp._save(p_k, public.hub_book_draft_multi(p_draft, 2, p_refs));
  perform pg_temp._root();
end $$;

-- ══ S — the switch, the setting, the columns ══
select pg_temp._check('S1 the switch is a hub setting, OFF', (select value = 'false'::jsonb from public.settings where key = 'hub_multi_room')
  and 'hub_multi_room' = any (internal.hub_setting_keys()));
select pg_temp._fails('S2 a non-boolean is refused', $$update public.settings set value = '"yes"' where key = 'hub_multi_room'$$, '22023');
select pg_temp._check('S3 the group columns and their check', exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'reservations' and column_name = 'group_size')
  and exists (select 1 from pg_constraint where conname = 'reservations_group_check'));
insert into _ids values ('d0', pg_temp._draft(pg_temp._id('c'), 10, 2, 2));
select pg_temp._book('b0', pg_temp._id('d0'), array['AR-20991231-MR01', 'AR-20991231-MR02']);
select pg_temp._check('S4 with the switch OFF: nothing booked', pg_temp._j('b0') ->> 'status' = 'not_bookable' and pg_temp._j('b0') ->> 'reason' = 'multi_room_off'
  and not exists (select 1 from public.reservations where ref like 'AR-20991231-MR0%'), pg_temp._j('b0')::text);
-- Q (migration 20261216300000): while the switch is OFF a QA conversation (hub_conversations.is_test — made through SQL,
-- never by a guest) still books, its rooms TEST requests with no room taken — the production smoke before switching on
with g as (insert into public.guest_profiles (phone, is_test) values ('+15550100903', true) returning id) insert into _ids select 'gq', id from g;
with c as (insert into public.hub_conversations (unit_id, channel_id, guest_profile_id, state, window_expires_at, is_test)
           values (pg_temp._id('unit'), pg_temp._id('ch'), pg_temp._id('gq'), 'awaiting_confirmation', now() + interval '20 hours', true) returning id) insert into _ids select 'cq', id from c;
insert into _ids values ('dq', pg_temp._draft(pg_temp._id('cq'), 60, 2, 2));
select pg_temp._save('inv60', pg_temp._inv(60));
select pg_temp._book('q1', pg_temp._id('dq'), array['AR-20991231-MRQ1', 'AR-20991231-MRQ2']);
select pg_temp._check('Q1 switch OFF, a QA conversation: TEST requests of one group, no room taken', pg_temp._j('q1') ->> 'status' = 'request'
  and (select count(*) = 2 and bool_and(is_test) and count(distinct group_id) = 1 and bool_and(group_size = 2) from public.reservations where ref like 'AR-20991231-MRQ%')
  and pg_temp._inv(60) is not distinct from pg_temp._j('inv60'), pg_temp._j('q1')::text);
select pg_temp._check('Q2 … a real guest’s conversation still gets multi_room_off (S4)', pg_temp._j('b0') ->> 'reason' = 'multi_room_off');
update public.settings set value = 'true' where key = 'hub_multi_room';

-- ══ P — the party over the rooms (booking.ts partySplit is the twin) ══
select pg_temp._check('P1 5 adults, 3 children over 2 rooms: 3+1 child (4) / 2+2 children (1, 9)',
  internal.hub_party_split(5, 3, '[1, 4, 9]', 2) = '[{"adults": 3, "children": 1, "ages": [4]}, {"adults": 2, "children": 2, "ages": [1, 9]}]'::jsonb,
  internal.hub_party_split(5, 3, '[1, 4, 9]', 2)::text);
select pg_temp._check('P2 3 adults over 3 rooms, no children', internal.hub_party_split(3, 0, null, 3)
  = '[{"adults": 1, "children": 0, "ages": null}, {"adults": 1, "children": 0, "ages": null}, {"adults": 1, "children": 0, "ages": null}]'::jsonb);
select pg_temp._check('P3 fewer adults than rooms → none', internal.hub_party_split(1, 0, null, 2) is null);

-- ══ F — the rooms free on every night ══
select pg_temp._check('F1 two rooms free on every night', public.hub_rooms_free('airport-road', pg_temp._j('slug') #>> '{}', pg_temp._d(10), pg_temp._d(12)) = 2);
update public.inventory_days set stop_sell = true where room_type_id = pg_temp._id('rt') and night = pg_temp._d(71);
select pg_temp._check('F2 a closed night → 0', public.hub_rooms_free('airport-road', pg_temp._j('slug') #>> '{}', pg_temp._d(70), pg_temp._d(72)) = 0);
-- (far ahead, its rows cleared first: a seeded inventory may already cover the nights after the fixture's 80)
delete from public.inventory_days where room_type_id = pg_temp._id('rt') and night between pg_temp._d(400) and pg_temp._d(402);
insert into public.inventory_days (room_type_id, night, rooms_to_sell, booked, stop_sell) values (pg_temp._id('rt'), pg_temp._d(400), 2, 0, false);
select pg_temp._check('F3 a night without a row → 0', public.hub_rooms_free('airport-road', pg_temp._j('slug') #>> '{}', pg_temp._d(400), pg_temp._d(402)) = 0);
select pg_temp._as('admin');
select pg_temp._fails('F4 service role only', format('select public.hub_rooms_free(%L, %L, %L, %L)', 'airport-road', pg_temp._j('slug') #>> '{}', pg_temp._d(10), pg_temp._d(12)), '42501');
select pg_temp._root();

-- ══ B — two rooms, one request each, one group ══
select pg_temp._save('inv10', pg_temp._inv(10));
select pg_temp._book('b1', pg_temp._id('d0'), array['AR-20991231-MR01', 'AR-20991231-MR02']);
select pg_temp._check('B1 a request of 2 rooms, reason multi_room, room 1''s ref', pg_temp._j('b1') ->> 'status' = 'request' and pg_temp._j('b1') ->> 'reason' = 'multi_room'
  and pg_temp._j('b1') ->> 'ref' = 'AR-20991231-MR01' and (pg_temp._j('b1') ->> 'rooms')::int = 2 and (pg_temp._j('b1') -> 'quote' ->> 'total')::numeric > 0, pg_temp._j('b1')::text);
select pg_temp._check('B2 … two requests (never instant), linked: one group, the guest''s ref, size 2, rooms 1 and 2', (select count(*) = 2
  and count(distinct group_id) = 1 and bool_and(group_ref = 'AR-20991231-MR01' and group_size = 2 and status = 'request' and fallback_reason = 'multi_room'
                                              and booking_source = 'assistant_whatsapp' and not is_test and confirmation is null)
  and array_agg(group_no order by ref) = '{1,2}' from public.reservations where ref in ('AR-20991231-MR01', 'AR-20991231-MR02')));
select pg_temp._check('B3 … a request holds no room (the inventory untouched, no nights)', pg_temp._inv(10) = pg_temp._j('inv10')
  and not exists (select 1 from public.reservation_nights n join public.reservations r on r.id = n.reservation_id where r.ref like 'AR-20991231-MR0%'));
select pg_temp._check('B4 … the draft confirmed on room 1, one booking event (multi_room)',
  (select d.status = 'confirmed' and r.ref = 'AR-20991231-MR01' from public.hub_drafts d join public.reservations r on r.id = d.reservation_id where d.id = pg_temp._id('d0'))
  and (select count(*) = 1 from public.hub_conversation_events where conversation_id = pg_temp._id('c') and kind = 'booking' and reason = 'multi_room'));
select pg_temp._check('B5 … reception''s WhatsApp alert names the rooms: «طلب حجز غرفتين من …»', exists (select 1 from public.hub_handoffs h join public.reservations r on r.id = h.reservation_id
  where r.ref = 'AR-20991231-MR01' and h.reason = 'booking_request' and h.extra and h.summary = 'طلب حجز غرفتين من ' || (pg_temp._j('rtname') #>> '{}') || ' — يحتاج تأكيد الاستقبال'));
select pg_temp._check('B6 … the party split over the rooms (2 adults: one each)', (select array_agg(adults order by group_no) = '{1,1}' from public.reservations where ref like 'AR-20991231-MR0%'));
select pg_temp._check('B7 … the settings cleared', coalesce(current_setting('app.hub_multi_room', true), '') = '' and coalesce(current_setting('app.hub_test_booking', true), '') = '');
select pg_temp._book('b2', pg_temp._id('d0'), array['AR-20991231-MR03', 'AR-20991231-MR04']);
select pg_temp._check('B8 a second tap → the same booking, nothing new', pg_temp._j('b2') ->> 'status' = 'already' and pg_temp._j('b2') ->> 'ref' = 'AR-20991231-MR01'
  and (pg_temp._j('b2') ->> 'rooms')::int = 2 and not exists (select 1 from public.reservations where ref in ('AR-20991231-MR03', 'AR-20991231-MR04')), pg_temp._j('b2')::text);

-- ══ R — refusals: nothing stored ══
insert into _ids values ('d1', pg_temp._draft(pg_temp._id('c'), 14, 3, 3));
select pg_temp._book('r1', pg_temp._id('d1'), array['AR-20991231-MR11', 'AR-20991231-MR12', 'AR-20991231-MR13']);
select pg_temp._check('R1 3 rooms asked, 2 free → rooms_short with what is free, nothing stored', pg_temp._j('r1') ->> 'status' = 'rooms_short'
  and (pg_temp._j('r1') ->> 'free')::int = 2 and not exists (select 1 from public.reservations where ref like 'AR-20991231-MR1%'), pg_temp._j('r1')::text);
insert into _ids values ('d2', pg_temp._draft(pg_temp._id('c'), 16, 2, 5));
select pg_temp._book('r2', pg_temp._id('d2'), array['AR-20991231-MR21', 'AR-20991231-MR22']);
select pg_temp._check('R2 5 adults in 2 rooms of 2 → needs_coordination, nothing stored', pg_temp._j('r2') ->> 'status' = 'not_instant' and pg_temp._j('r2') ->> 'reason' = 'needs_coordination'
  and not exists (select 1 from public.reservations where ref like 'AR-20991231-MR2%'), pg_temp._j('r2')::text);
insert into _ids values ('d3', pg_temp._draft(pg_temp._id('c'), 18, 2, 2));
select pg_temp._book('r3', pg_temp._id('d3'), array['AR-20991231-MR31', 'AR-20991231-MR32', 'AR-20991231-MR33']);
select pg_temp._check('R3 the refs and the summary''s rooms differ → incomplete', pg_temp._j('r3') ->> 'status' = 'incomplete', pg_temp._j('r3')::text);
select pg_temp._service();
select pg_temp._fails('R4 5 rooms is a group (hub_group_min_rooms 5): refused', format('select public.hub_book_draft_multi(%L, 2, %L)', pg_temp._id('d3'),
  array['AR-20991231-MR41', 'AR-20991231-MR42', 'AR-20991231-MR43', 'AR-20991231-MR44', 'AR-20991231-MR45']), '22023');
select pg_temp._fails('R5 one room is not a multi-room booking', format('select public.hub_book_draft_multi(%L, 2, %L)', pg_temp._id('d3'), array['AR-20991231-MR51']), '22023');
select pg_temp._root();
select pg_temp._as('admin');
select pg_temp._fails('R6 service role only', format('select public.hub_book_draft_multi(%L, 2, %L)', pg_temp._id('d3'), array['AR-20991231-MR61', 'AR-20991231-MR62']), '42501');
select pg_temp._root();

-- ══ C — reception confirms the rooms together ══
select pg_temp._as('admin');
select pg_temp._save('c1', public.staff_confirm_reservation((select id from public.reservations where ref = 'AR-20991231-MR02'), null));
select pg_temp._root();
select pg_temp._check('C1 confirming room 2 confirms both, the guest''s ref returned', (pg_temp._j('c1') ->> 'ok')::boolean and pg_temp._j('c1') ->> 'ref' = 'AR-20991231-MR01'
  and (pg_temp._j('c1') ->> 'confirmed')::int = 2
  and (select bool_and(status = 'confirmed') and count(*) = 2 from public.reservations where ref like 'AR-20991231-MR0%'), pg_temp._j('c1')::text);
select pg_temp._check('C2 … both rooms taken on every night (2 booked, 0 left)', pg_temp._inv(10) = '[[0, 2], [0, 2]]'::jsonb, pg_temp._inv(10)::text);
-- a group that can no longer be confirmed whole: room 1 would take the last room, room 2 finds none → nothing confirmed
insert into _ids values ('d4', pg_temp._draft(pg_temp._id('c'), 20, 2, 2));
select pg_temp._book('b4', pg_temp._id('d4'), array['AR-20991231-MR71', 'AR-20991231-MR72']);
update public.inventory_days set rooms_to_sell = 1, booked = 1 where room_type_id = pg_temp._id('rt') and night = pg_temp._d(21);
select pg_temp._save('inv20', pg_temp._inv(20));
select pg_temp._as('admin');
select pg_temp._save('c2', public.staff_confirm_reservation((select id from public.reservations where ref = 'AR-20991231-MR71'), null));
select pg_temp._root();
select pg_temp._check('C3 a room short → refused, that room named, NO room confirmed, the inventory untouched', not coalesce((pg_temp._j('c2') ->> 'ok')::boolean, false)
  and pg_temp._j('c2') ->> 'room_ref' = 'AR-20991231-MR72' and pg_temp._inv(20) = pg_temp._j('inv20')
  and (select bool_and(status = 'request') from public.reservations where ref in ('AR-20991231-MR71', 'AR-20991231-MR72')), pg_temp._j('c2')::text);
select pg_temp._as('admin');
select pg_temp._fails('C4 a group''s room type is not changed on confirm', format('select public.staff_confirm_reservation(%L, %L)',
  (select id from public.reservations where ref = 'AR-20991231-MR71'), gen_random_uuid()), '22023');
select pg_temp._root();

-- ══ X — cancelled together, the rooms back ══
select pg_temp._as('admin');
select pg_temp._save('x1', public.staff_cancel_reservation((select id from public.reservations where ref = 'AR-20991231-MR01'), 'guest_request', null));
select pg_temp._root();
select pg_temp._check('X1 cancelling room 1 cancels both, the rooms back on every night', (pg_temp._j('x1') ->> 'ok')::boolean and (pg_temp._j('x1') ->> 'cancelled')::int = 2
  and (select bool_and(status = 'cancelled' and cancel_reason_code = 'guest_request') from public.reservations where ref like 'AR-20991231-MR0%')
  and pg_temp._inv(10) = pg_temp._j('inv10'), pg_temp._j('x1')::text);
select pg_temp._as('admin');
select pg_temp._save('x2', public.staff_cancel_reservation((select id from public.reservations where ref = 'AR-20991231-MR02'), 'guest_request', null));
select pg_temp._root();
select pg_temp._check('X2 a second cancel → already, nothing changes', (pg_temp._j('x2') ->> 'already')::boolean, pg_temp._j('x2')::text);

-- ══ A — ONE arrival reminder per group ══
insert into _ids values ('d5', pg_temp._draft(pg_temp._id('c'), 30, 2, 4));
select pg_temp._book('b5', pg_temp._id('d5'), array['AR-20991231-MR81', 'AR-20991231-MR82']);
select pg_temp._as('admin');
select pg_temp._save('c5', public.staff_confirm_reservation((select id from public.reservations where ref = 'AR-20991231-MR81'), null));
select pg_temp._root();
update public.reservations set check_in = pg_temp._d(1), check_out = pg_temp._d(3), confirmed_at = now() - interval '2 days'
 where ref in ('AR-20991231-MR81', 'AR-20991231-MR82');
select pg_temp._save('t1', public.wa_arrival_tick(false, now()));
select pg_temp._check('A1 the confirmed group arriving tomorrow gets ONE reminder (room 1''s)', (select count(*) = 1 and bool_and(ref = 'AR-20991231-MR81')
  from public.whatsapp_messages where template = 'arrival_reminder' and ref in ('AR-20991231-MR81', 'AR-20991231-MR82')), pg_temp._j('t1')::text);
select pg_temp._check('A2 … the party split 2 + 2', (select array_agg(adults order by group_no) = '{2,2}' from public.reservations where ref like 'AR-20991231-MR8%'));

-- ══ L — the per-phone limit (6 a day) counts a group once ══
-- the phone has 3 groups (6 rooms) today: counted per room it would be at the limit already
insert into _ids values ('d6', pg_temp._draft(pg_temp._id('c'), 40, 2, 2));
select pg_temp._book('l1', pg_temp._id('d6'), array['AR-20991231-MR91', 'AR-20991231-MR92']);
select pg_temp._check('L1 3 groups (6 rooms) today: a 4th still books — a group is ONE booking', pg_temp._j('l1') ->> 'status' = 'request', pg_temp._j('l1')::text);
insert into _ids values ('d7', pg_temp._draft(pg_temp._id('c'), 42, 2, 2));
select pg_temp._book('l2', pg_temp._id('d7'), array['AR-20991231-MRA1', 'AR-20991231-MRA2']);
insert into _ids values ('d8', pg_temp._draft(pg_temp._id('c'), 44, 2, 2));
select pg_temp._book('l3', pg_temp._id('d8'), array['AR-20991231-MRA3', 'AR-20991231-MRA4']);
insert into _ids values ('d9', pg_temp._draft(pg_temp._id('c'), 46, 2, 2));
select pg_temp._book('l4', pg_temp._id('d9'), array['AR-20991231-MRA5', 'AR-20991231-MRA6']);
select pg_temp._check('L2 … the 5th and 6th book, the 7th is the limit', pg_temp._j('l2') ->> 'status' = 'request' and pg_temp._j('l3') ->> 'status' = 'request'
  and pg_temp._j('l4') ->> 'status' = 'limit', jsonb_build_array(pg_temp._j('l2'), pg_temp._j('l3'), pg_temp._j('l4'))::text);

-- ══ T — the test guest ══
insert into _ids values ('dt', pg_temp._draft(pg_temp._id('ct'), 50, 2, 2));
select pg_temp._save('inv50', pg_temp._inv(50));
select pg_temp._book('t2', pg_temp._id('dt'), array['AR-20991231-MRB1', 'AR-20991231-MRB2']);
select pg_temp._check('T1 a test guest books TEST requests, no room, no alert', pg_temp._j('t2') ->> 'status' = 'request' and (pg_temp._j('t2') ->> 'test_guest')::boolean
  and (select count(*) = 2 and bool_and(is_test) from public.reservations where ref like 'AR-20991231-MRB%') and pg_temp._inv(50) = pg_temp._j('inv50')
  and not exists (select 1 from public.hub_handoffs h join public.reservations r on r.id = h.reservation_id where r.ref = 'AR-20991231-MRB1'), pg_temp._j('t2')::text);

select n, test, ok, detail from _r order by n;
rollback;
