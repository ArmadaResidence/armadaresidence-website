-- Booking cancellation control and instant chat bookings (Ahmed, 6 Dec 2026; migrations 20261206200000_booking_cancel_control and
-- 20261206300000_booking_cancel_instant —
-- DECISIONS.md 2026-12-06 «Cancellation permission, cancellation requests, assistant cancellations, instant chat bookings»):
--   P  «إلغاء الحجوزات» (bookings_cancel): the section, the initial values (reception none), only the system admin changes it
--      (set_permissions, a preset, a direct write — refused for a users:edit manager), the system admin's change audited and
--      undone by revert_batch;
--   C  the server enforces it: staff_cancel_reservation refused without it (the booking untouched); with it the inventory back;
--   Q  «طلب إلغاء»: a request leaves the booking confirmed and its rooms taken; a second request answers the first; the list
--      and the badge; a holder approves → cancelled, the inventory back, cancelled_via approval, the request approved; a
--      rejection needs a reason; the requester cannot decide; the approvers' addresses (service role);
--   A  the assistant (20261206300000 — the assistant cancels instantly): candidates by phone; the guest's own booking (confirmed
--      or a request) → cancelled at once (guest_request, «المساعد» in the audit and the history, the inventory back), before the
--      deadline and after it (recorded as late); a paid one → cancelled and marked for a refund; another phone, or a reference
--      typed in a conversation that is not on its number → a pending request (phone_mismatch) on that conversation; the
--      «إلغاء» question cleared without a hand-off;
--   F  refunds: the holders' addresses (never reception), the dashboard count, «تم الاسترداد» (holders only) → refunded;
--   J  a rejected request of the guest's: a guest reply required; queued in the conversation inside the window, as the
--      approver, once; outside the window recorded as failed and the conversation flagged («تعذّر الإرسال»);
--   B  hub_book_draft: an instant stay → confirmed and the inventory taken; an extra bed (adults within the beds) → the room
--      confirmed, the bed a pending item; adults above the beds → not_instant, nothing stored; no inventory → sold_out,
--      nothing stored, and hub_alt_dates offers the nearest open dates;
--   R  report_cancel_control: by user (the assistant included), by reason, the requests, the chat bookings.
-- ONE transaction, ROLLED BACK at the end. Fictional ids and numbers only.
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
  perform set_config('app.revert_of', '', true);
  perform set_config('app.actor', '', true);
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
grant execute on function pg_temp._d(integer) to authenticated, anon, service_role;
create function pg_temp._inv(p_from integer, p_to integer) returns text language sql stable as $$
  select string_agg(rooms_to_sell || '/' || booked, ' ' order by night) from public.inventory_days where room_type_id = pg_temp._id('rt') and night >= pg_temp._d(p_from) and night < pg_temp._d(p_to)
$$;

-- ── fixtures: the switches on, one room type (2 beds, one extra bed) with a rate and two rooms a night, staff ──
update public.settings set value = jsonb_set(jsonb_set(coalesce(value, '{}'::jsonb), '{airport-road}', 'true'), '{shafa-road}', 'true') where key in ('show_prices', 'instant_booking');
insert into _ids select 'rt', id from public.room_types where branch = 'airport-road' and not is_test and active order by sort, slug limit 1;
update public.room_types set bookable = true, on_site = true, base_rate = coalesce(base_rate, 300), capacity = 2, extra_beds_max = 1, units = null where id = pg_temp._id('rt');
delete from public.rate_overrides where room_type_id = pg_temp._id('rt');
-- 9 Dec 2026 («الأساسي» never prices a stay — migration 20261209500000): the fixture's nights get a dated rate at its
-- «الأساسي», a day older than any rate the test adds itself (those still win)
insert into public.rate_overrides (room_type_id, date_from, date_to, price, active, created_at)
select rt.id, pg_temp._d(0), pg_temp._d(420), coalesce(rt.base_rate, 300), true, now() - interval '1 day' from public.room_types rt where rt.id = pg_temp._id('rt');
insert into public.inventory_days (room_type_id, night, rooms_to_sell, booked, stop_sell)
select pg_temp._id('rt'), pg_temp._d(n), 2, 0, false from generate_series(0, 60) n
on conflict (room_type_id, night) do update set rooms_to_sell = 2, booked = 0, stop_sell = false;
insert into _res select 'slug', to_jsonb(slug) from public.room_types where id = pg_temp._id('rt');

insert into _ids values ('sys', gen_random_uuid()), ('mgr', gen_random_uuid()), ('rec', gen_random_uuid()), ('rec2', gen_random_uuid());
insert into auth.users (id, email, aud, role) select id, k || '@sql-cancel.qa.invalid', 'authenticated', 'authenticated' from _ids where k in ('sys', 'mgr', 'rec', 'rec2');
insert into public.staff (user_id, full_name, role, branch, active) values
  (pg_temp._id('sys'), 'QA cancel system admin', 'admin', null, true), (pg_temp._id('mgr'), 'QA cancel manager', 'management', null, true),
  (pg_temp._id('rec'), 'QA cancel reception', 'reception', 'airport-road', true), (pg_temp._id('rec2'), 'QA cancel reception shafa', 'reception', 'shafa-road', true);
select pg_temp._as('sys');
-- the manager may manage users (users:edit), never «إلغاء الحجوزات»
select public.set_permissions(pg_temp._id('mgr'), '{"users": "edit"}'::jsonb);
select pg_temp._root();

-- a confirmed booking (as the website stores it), its nights taken
create function pg_temp._book(p_ref text, p_in integer, p_out integer, p_phone text default '+15551000301') returns uuid language plpgsql as $$
declare v jsonb;
begin
  v := public.submit_booking(jsonb_build_object('ref', p_ref, 'branch', 'airport-road', 'room', pg_temp._j('slug') #>> '{}', 'check_in', pg_temp._d(p_in), 'check_out', pg_temp._d(p_out),
    'adults', 2, 'children', 0, 'extra_beds', 0, 'breakfast', 'without', 'name', 'QA Guest', 'phone', p_phone, 'locale', 'ar',
    'quoted_total', (public.quote_stay('airport-road', pg_temp._j('slug') #>> '{}', pg_temp._d(p_in), pg_temp._d(p_out), 2, 0, null, 0, 'without') -> 'quote' ->> 'total')));
  if v ->> 'status' <> 'confirmed' then raise exception 'fixture booking %: %', p_ref, v; end if;
  return (v ->> 'id')::uuid;
end $$;

-- ══ P ══
select pg_temp._check('P1 the section «إلغاء الحجوزات» (none / edit)', exists (select 1 from public.sections where key = 'bookings_cancel' and label_ar = 'إلغاء الحجوزات' and max_level = 'edit'));
select pg_temp._check('P2 the presets: reception none, admin / management / sales edit',
  (select presets ->> 'reception' = 'none' and presets ->> 'admin' = 'edit' and presets ->> 'management' = 'edit' and presets ->> 'sales' = 'edit' from public.sections where key = 'bookings_cancel'));
select pg_temp._check('P3 new users: the reception logins off, the system admin and the manager on',
  (select level from public.staff_permissions where user_id = pg_temp._id('rec') and section = 'bookings_cancel') = 'none'
  and (select level from public.staff_permissions where user_id = pg_temp._id('sys') and section = 'bookings_cancel') = 'edit'
  and (select level from public.staff_permissions where user_id = pg_temp._id('mgr') and section = 'bookings_cancel') = 'edit');
select pg_temp._as('mgr');
select pg_temp._fails('P4 a users:edit manager cannot turn it on for reception', format($$select public.set_permissions(%L, '{"bookings_cancel": "edit"}'::jsonb)$$, pg_temp._id('rec')), '42501');
select pg_temp._fails('P4 … nor off for himself', format($$select public.set_permissions(%L, '{"bookings_cancel": "none"}'::jsonb)$$, pg_temp._id('mgr')), '42501');
select pg_temp._save('preset', public.set_permissions(pg_temp._id('rec'), null, 'management', false, null, true));
select pg_temp._root();
select pg_temp._check('P5 a preset applied by the manager leaves it as it is (still off)', (select level from public.staff_permissions where user_id = pg_temp._id('rec') and section = 'bookings_cancel') = 'none', pg_temp._j('preset')::text);
select pg_temp._as('sys');
select public.set_permissions(pg_temp._id('rec'), null, 'reception', false, null, true);
select pg_temp._save('on', public.set_permissions(pg_temp._id('rec'), '{"bookings_cancel": "edit"}'::jsonb));
select pg_temp._root();
select pg_temp._check('P6 the system admin turns it on, audited', (select level from public.staff_permissions where user_id = pg_temp._id('rec') and section = 'bookings_cancel') = 'edit'
  and exists (select 1 from public.audit_log a where a.batch_id = (pg_temp._j('on') ->> 'batch_id')::uuid and a.entity = 'staff_permissions' and a.entity_id = pg_temp._id('rec') || ':bookings_cancel'));
select pg_temp._as('sys');
select public.revert_batch((pg_temp._j('on') ->> 'batch_id')::uuid);
select public.set_permissions(pg_temp._id('rec2'), '{"bookings_cancel": "view"}'::jsonb);
select pg_temp._root();
select pg_temp._check('P7 «تراجع» turns it off again', (select level from public.staff_permissions where user_id = pg_temp._id('rec') and section = 'bookings_cancel') = 'none');
select pg_temp._check('P8 view is not a level here: stored as none', (select level from public.staff_permissions where user_id = pg_temp._id('rec2') and section = 'bookings_cancel') = 'none');
select pg_temp._as('rec');
select pg_temp._fails('P9 no direct write', format($$update public.staff_permissions set level = 'edit' where user_id = %L and section = 'bookings_cancel'$$, pg_temp._id('rec')), '42501');

-- ══ C ══
select pg_temp._root();
insert into _ids values ('b1', pg_temp._book('AR-20991231-CC01', 10, 12));
select pg_temp._as('rec');
select pg_temp._fails('C1 reception without the permission: staff_cancel_reservation refused on the server', format($$select public.staff_cancel_reservation(%L, 'guest_request', null)$$, pg_temp._id('b1')), '42501');
select pg_temp._root();
select pg_temp._check('C2 … the booking still confirmed, its rooms still taken', (select status = 'confirmed' from public.reservations where id = pg_temp._id('b1')) and pg_temp._inv(10, 12) = '1/1 1/1', pg_temp._inv(10, 12));

-- ══ Q ══
select pg_temp._as('rec');
select pg_temp._fails('Q0 a request needs a reason', format($$select public.staff_cancel_request(%L, null, null)$$, pg_temp._id('b1')), '22023');
select pg_temp._save('q1', public.staff_cancel_request(pg_temp._id('b1'), 'no_availability', 'QA note'));
select pg_temp._save('q1b', public.staff_cancel_request(pg_temp._id('b1'), 'duplicate', null));
select pg_temp._save('mine', public.staff_cancel_requests('mine', 50));
select pg_temp._save('badge_rec', to_jsonb(public.staff_cancel_requests_pending()));
select pg_temp._fails('Q1 the requester cannot approve', format($$select public.staff_cancel_request_decide(%L, true, null)$$, pg_temp._j('q1') ->> 'request_id'), '42501');
select pg_temp._root();
select pg_temp._check('Q2 «طلب إلغاء»: one pending request, the booking still confirmed, the rooms still taken',
  (pg_temp._j('q1') ->> 'created')::boolean and (select count(*) = 1 from public.booking_cancel_requests where reservation_id = pg_temp._id('b1') and status = 'pending' and reason_code = 'no_availability' and note = 'QA note')
  and (select status = 'confirmed' from public.reservations where id = pg_temp._id('b1')) and pg_temp._inv(10, 12) = '1/1 1/1', pg_temp._j('q1')::text);
select pg_temp._check('Q3 a second request answers the first one', (pg_temp._j('q1b') ->> 'pending')::boolean and pg_temp._j('q1b') ->> 'request_id' = pg_temp._j('q1') ->> 'request_id');
select pg_temp._check('Q4 the requester sees it in «طلباتي»; no badge without the permission', jsonb_array_length(pg_temp._j('mine')) = 1 and (pg_temp._j('badge_rec') #>> '{}')::int = 0);
select pg_temp._service();
select pg_temp._save('appr', public.cancel_request_approvers((pg_temp._j('q1') ->> 'request_id')::uuid));
select pg_temp._root();
select pg_temp._check('Q5 the approvers: holders in the branch (the system admin, the manager), never the requester',
  pg_temp._j('appr') -> 'emails' ? 'sys@sql-cancel.qa.invalid' and pg_temp._j('appr') -> 'emails' ? 'mgr@sql-cancel.qa.invalid' and not (pg_temp._j('appr') -> 'emails' ? 'rec@sql-cancel.qa.invalid'), pg_temp._j('appr')::text);
select pg_temp._as('mgr');
select pg_temp._save('badge_mgr', to_jsonb(public.staff_cancel_requests_pending()));
select pg_temp._fails('Q6 a rejection needs a reason', format($$select public.staff_cancel_request_decide(%L, false, '')$$, pg_temp._j('q1') ->> 'request_id'), '22023');
select pg_temp._save('ap', public.staff_cancel_request_decide((pg_temp._j('q1') ->> 'request_id')::uuid, true, null));
select pg_temp._root();
select pg_temp._check('Q7 the holder sees the badge', (pg_temp._j('badge_mgr') #>> '{}')::int >= 1);
select pg_temp._check('Q8 approved → the normal cancellation: cancelled with the request''s reason, via approval, the rooms back, notify',
  (select status = 'cancelled' and cancel_reason_code = 'no_availability' and cancelled_via = 'approval' and cancelled_by = pg_temp._id('mgr') from public.reservations where id = pg_temp._id('b1'))
  and pg_temp._inv(10, 12) = '2/0 2/0' and (pg_temp._j('ap') ->> 'notify')::boolean, pg_temp._j('ap')::text);
select pg_temp._check('Q9 … the request approved with the decider; the history row', exists (select 1 from public.booking_cancel_requests where reservation_id = pg_temp._id('b1') and status = 'approved' and decided_label = 'QA cancel manager')
  and exists (select 1 from public.reservation_status_history where reservation_id = pg_temp._id('b1') and to_status = 'cancelled' and note = 'no_availability'));
insert into _ids values ('b2', pg_temp._book('AR-20991231-CC02', 14, 15));
select pg_temp._as('rec');
select pg_temp._save('q2', public.staff_cancel_request(pg_temp._id('b2'), 'guest_request', null));
select pg_temp._as('mgr');
select pg_temp._save('rj', public.staff_cancel_request_decide((pg_temp._j('q2') ->> 'request_id')::uuid, false, 'QA the guest is arriving'));
select pg_temp._root();
select pg_temp._check('Q10 rejected with its reason: the booking stays confirmed, its room taken',
  (pg_temp._j('rj') ->> 'rejected')::boolean and (select status = 'confirmed' from public.reservations where id = pg_temp._id('b2')) and pg_temp._inv(14, 15) = '1/1'
  and exists (select 1 from public.booking_cancel_requests where reservation_id = pg_temp._id('b2') and status = 'rejected' and reject_reason = 'QA the guest is arriving'));
select pg_temp._as('rec2');
select pg_temp._fails('Q11 another branch''s reception cannot request', format($$select public.staff_cancel_request(%L, 'guest_request', null)$$, pg_temp._id('b2')), '42501');
select pg_temp._as('mgr');
select pg_temp._save('direct', public.staff_cancel_reservation(pg_temp._id('b2'), 'duplicate', null));
select pg_temp._root();
select pg_temp._check('C3 a holder cancels directly: via dashboard, the room back', (select status = 'cancelled' and cancelled_via = 'dashboard' from public.reservations where id = pg_temp._id('b2')) and pg_temp._inv(14, 15) = '2/0');

-- ══ A — the assistant (6 Dec 2026, migration 20261206300000 «The assistant cancels instantly») ══
insert into _ids values ('a1', pg_temp._book('AR-20991231-CA01', 20, 22));
insert into _ids values ('a2', pg_temp._book('AR-20991231-CA02', 1, 2));
insert into _ids values ('a3', pg_temp._book('AR-20991231-CA03', 24, 25, '+15551000309'));
insert into _ids values ('a4', pg_temp._book('AR-20991231-CA04', 46, 47));
insert into _ids values ('a6', pg_temp._book('AR-20991231-CA06', 50, 51, '+15551000309'));
insert into _ids values ('a7', pg_temp._book('AR-20991231-CA07', 52, 53, '+15551000309'));
-- a payment recorded on a4 (a verified bank transfer marks it the same way: payment_status or the «payment_received» template)
update public.reservations set payment_status = 'paid' where id = pg_temp._id('a4');
-- a request (not confirmed) on the guest's number: three adults in a room for two (needs coordination → a request)
select pg_temp._save('rq5', public.submit_booking(jsonb_build_object('ref', 'AR-20991231-CA05', 'branch', 'airport-road', 'room', pg_temp._j('slug') #>> '{}',
  'check_in', pg_temp._d(48), 'check_out', pg_temp._d(49), 'adults', 3, 'children', 0, 'extra_beds', 0, 'breakfast', 'without', 'name', 'QA Guest',
  'phone', '+15551000301', 'locale', 'ar',
  'quoted_total', (public.quote_stay('airport-road', pg_temp._j('slug') #>> '{}', pg_temp._d(48), pg_temp._d(49), 3, 0, null, 0, 'without') -> 'quote' ->> 'total'))));
insert into _ids select 'a5', id from public.reservations where ref = 'AR-20991231-CA05';
select pg_temp._check('A0 the fixture: a request on the guest''s number', (select status = 'request' from public.reservations where id = pg_temp._id('a5')), pg_temp._j('rq5')::text);
-- two WhatsApp conversations of the guest number +15551000301: one with an open window, one closed
insert into _ids select 'aunit', id from public.hub_units where key = 'airport-road';
insert into _ids select 'ach', c.id from public.hub_channels c where c.unit_id = pg_temp._id('aunit') order by c.created_at limit 1;
-- the bookings linked the guest's profile (internal.guest_link_booking)
insert into _ids select 'ag', id from public.guest_profiles where phone = '+15551000301' and merged_into is null order by created_at limit 1;
with c as (insert into public.hub_conversations (unit_id, channel_id, guest_profile_id, state, window_expires_at, is_test)
           values (pg_temp._id('aunit'), pg_temp._id('ach'), pg_temp._id('ag'), 'inquiry', now() + interval '20 hours', false) returning id) insert into _ids select 'ca', id from c;
select pg_temp._service();
select pg_temp._save('cand', public.hub_cancel_candidates('+15551000301', false));
select pg_temp._save('x1', public.hub_cancel_booking('AR-20991231-CA01', '+15551000301', '14:00', false));
-- the arrival day, after 2:00 pm Riyadh
select pg_temp._save('x2', public.hub_cancel_booking('AR-20991231-CA02', '+15551000301', '14:00', false, ((pg_temp._d(1) + time '15:00') at time zone 'Asia/Riyadh')));
-- another number asks for a booking it does not hold
select pg_temp._save('x3', public.hub_cancel_booking('AR-20991231-CA03', '+15551000301', '14:00', false, now(), pg_temp._id('ca')));
select pg_temp._save('x4', public.hub_cancel_booking('AR-20991231-CA01', '+15551000301', '14:00', false));
select pg_temp._save('x5', public.hub_cancel_booking('AR-20991231-CA04', '+15551000301', '14:00', false));
select pg_temp._save('x6', public.hub_cancel_booking('AR-20991231-CA05', '+15551000301', '14:00', false));
-- a reference typed in the conversation that is not on this number; one that does not exist
select pg_temp._save('xf', public.hub_cancel_foreign(pg_temp._id('ca'), 'AR-20991231-CA06'));
select pg_temp._save('xf2', public.hub_cancel_foreign(pg_temp._id('ca'), 'AR-20991231-ZZZZ'));
select pg_temp._root();
select pg_temp._check('A1 the candidates: the guest''s own upcoming bookings only', pg_temp._j('cand') @> '[{"ref": "AR-20991231-CA01"}]' and pg_temp._j('cand') @> '[{"ref": "AR-20991231-CA02"}]'
  and not pg_temp._j('cand') @> '[{"ref": "AR-20991231-CA03"}]', pg_temp._j('cand')::text);
select pg_temp._check('A2 before the deadline: cancelled at once (guest_request, via assistant, no user), not late, the rooms back',
  pg_temp._j('x1') ->> 'status' = 'cancelled' and not (pg_temp._j('x1') ->> 'late')::boolean
  and (select status = 'cancelled' and cancel_reason_code = 'guest_request' and cancelled_via = 'assistant' and cancelled_by is null and not cancel_late from public.reservations where id = pg_temp._id('a1'))
  and pg_temp._inv(20, 22) = '2/0 2/0', pg_temp._j('x1')::text);
select pg_temp._check('A3 … «المساعد» in the audit and the history',
  exists (select 1 from public.audit_log a where a.entity = 'reservations' and a.entity_id = pg_temp._id('a1')::text and a.actor_label = 'المساعد' and a.new ->> 'status' = 'cancelled')
  and exists (select 1 from public.reservation_status_history h where h.reservation_id = pg_temp._id('a1') and h.actor_label = 'المساعد' and h.to_status = 'cancelled'));
select pg_temp._check('A4 after the deadline: cancelled at once too, recorded as late, the room back, no request',
  pg_temp._j('x2') ->> 'status' = 'cancelled' and (pg_temp._j('x2') ->> 'late')::boolean
  and (select status = 'cancelled' and cancel_late and cancelled_via = 'assistant' from public.reservations where id = pg_temp._id('a2'))
  and pg_temp._inv(1, 2) = '2/0' and not exists (select 1 from public.booking_cancel_requests where reservation_id = pg_temp._id('a2')), pg_temp._j('x2')::text);
select pg_temp._check('A5 another number: never cancelled, a pending request (phone_mismatch) kept on its conversation',
  pg_temp._j('x3') ->> 'status' = 'requested' and pg_temp._j('x3') ->> 'why' = 'phone_mismatch' and (select status = 'confirmed' from public.reservations where id = pg_temp._id('a3'))
  and exists (select 1 from public.booking_cancel_requests where reservation_id = pg_temp._id('a3') and status = 'pending' and source = 'assistant' and conversation_id = pg_temp._id('ca')), pg_temp._j('x3')::text);
select pg_temp._check('A6 a second tap on a cancelled booking → already', pg_temp._j('x4') ->> 'status' = 'already');
select pg_temp._check('A9 a paid booking: cancelled, marked for a refund (the holders'' alert)',
  pg_temp._j('x5') ->> 'status' = 'cancelled' and (pg_temp._j('x5') ->> 'paid')::boolean
  and (select status = 'cancelled' and refund_pending_at is not null from public.reservations where id = pg_temp._id('a4')), pg_temp._j('x5')::text);
select pg_temp._check('A10 a request (not confirmed) on the guest''s number: cancelled at once', pg_temp._j('x6') ->> 'status' = 'cancelled'
  and (select status = 'cancelled' and cancelled_via = 'assistant' from public.reservations where id = pg_temp._id('a5')), pg_temp._j('x6')::text);
select pg_temp._check('A11 a reference typed from another number → a request on that conversation, the booking unchanged',
  pg_temp._j('xf') ->> 'status' = 'requested' and (pg_temp._j('xf') ->> 'created')::boolean and (select status = 'confirmed' from public.reservations where id = pg_temp._id('a6'))
  and exists (select 1 from public.booking_cancel_requests where reservation_id = pg_temp._id('a6') and why = 'phone_mismatch' and conversation_id = pg_temp._id('ca')), pg_temp._j('xf')::text);
select pg_temp._check('A12 … a reference that does not exist → not_found', pg_temp._j('xf2') ->> 'status' = 'not_found');
select pg_temp._as('mgr');
select pg_temp._fails('A7 the assistant''s functions are the service role''s', $$select public.hub_cancel_booking('AR-20991231-CA03', '+15551000309', '14:00', false)$$, '42501');
select pg_temp._fails('A7b … hub_cancel_foreign too', format($$select public.hub_cancel_foreign(%L, 'AR-20991231-CA03')$$, pg_temp._id('ca')), '42501');
select pg_temp._root();
with g as (insert into public.guest_profiles (phone, is_test, marketing_hold_at, cancel_word_pending_at) values ('+15551000302', false, now(), now()) returning id) insert into _ids select 'gw', id from g;
select pg_temp._service();
select pg_temp._save('clr', public.hub_cancel_word_clear('+15551000302', false, true));
select pg_temp._root();
select pg_temp._check('A8 the «إلغاء» question cleared (the hold lifted), no hand-off', (pg_temp._j('clr') ->> 'resolved')::boolean
  and (select marketing_hold_at is null and cancel_word_pending_at is null from public.guest_profiles where id = pg_temp._id('gw')));

-- ══ B — chat bookings ══
insert into _ids select 'unit', id from public.hub_units where key = 'airport-road';
insert into _ids select 'ch', c.id from public.hub_channels c where c.unit_id = pg_temp._id('unit') order by c.created_at limit 1;
with g as (insert into public.guest_profiles (phone, is_test) values ('+15551000303', false) returning id) insert into _ids select 'g', id from g;
with c as (insert into public.hub_conversations (unit_id, channel_id, guest_profile_id, state, window_expires_at, is_test)
           values (pg_temp._id('unit'), pg_temp._id('ch'), pg_temp._id('g'), 'awaiting_confirmation', now() + interval '20 hours', false) returning id) insert into _ids select 'c', id from c;
-- one open draft per conversation (hub_drafts_one_open): an earlier one left open (not_instant, sold_out) is abandoned first
create function pg_temp._draft(p_from integer, p_adults integer, p_beds integer) returns uuid language sql as $$
  update public.hub_drafts set status = 'abandoned' where conversation_id = pg_temp._id('c') and status = 'open';
  insert into public.hub_drafts (conversation_id, kind, status, version, fields, quote, is_test)
  values (pg_temp._id('c'), 'stay', 'open', 2,
          jsonb_build_object('branch', 'airport-road', 'room_type', pg_temp._j('slug') #>> '{}', 'check_in', pg_temp._d(p_from), 'check_out', pg_temp._d(p_from + 2),
                             'adults', p_adults, 'children', 0, 'breakfast', 'without', 'guest_name', 'QA Guest', 'extra_beds', p_beds),
          jsonb_build_object('chosen', jsonb_build_object('room', pg_temp._j('slug') #>> '{}', 'instant', true, 'extra_beds', 0, 'pending_beds', p_beds,
            'total', (public.quote_stay('airport-road', pg_temp._j('slug') #>> '{}', pg_temp._d(p_from), pg_temp._d(p_from + 2), p_adults, 0, null, 0, 'without') -> 'quote' ->> 'total')::numeric)), false)
  returning id
$$;
insert into _ids values ('d1', pg_temp._draft(30, 2, 0));
select pg_temp._service();
select pg_temp._save('k1', public.hub_book_draft(pg_temp._id('d1'), 2, 'AR-20991231-CB01'));
select pg_temp._root();
insert into _ids values ('d2', pg_temp._draft(34, 2, 1));
select pg_temp._service();
select pg_temp._save('k2', public.hub_book_draft(pg_temp._id('d2'), 2, 'AR-20991231-CB02'));
select pg_temp._root();
insert into _ids values ('d3', pg_temp._draft(38, 3, 1));
select pg_temp._service();
select pg_temp._save('k3', public.hub_book_draft(pg_temp._id('d3'), 2, 'AR-20991231-CB03'));
select pg_temp._root();
update public.inventory_days set rooms_to_sell = 0, booked = 2 where room_type_id = pg_temp._id('rt') and night = pg_temp._d(43);
insert into _ids values ('d4', pg_temp._draft(42, 2, 0));
select pg_temp._service();
select pg_temp._save('k4', public.hub_book_draft(pg_temp._id('d4'), 2, 'AR-20991231-CB04'));
select pg_temp._save('alt', public.hub_alt_dates(pg_temp._id('rt'), pg_temp._d(42), 2));
select pg_temp._save('alt2', public.hub_alt_dates_for((select branch from public.room_types where id = pg_temp._id('rt')), (select slug from public.room_types where id = pg_temp._id('rt')), pg_temp._d(42), 2));
select pg_temp._root();
select pg_temp._check('B1 an instant stay: confirmed (instant, assistant_whatsapp), one room taken each night',
  pg_temp._j('k1') ->> 'status' = 'confirmed' and exists (select 1 from public.reservations where ref = 'AR-20991231-CB01' and status = 'confirmed' and confirmation = 'instant' and booking_source = 'assistant_whatsapp')
  and pg_temp._inv(30, 32) = '1/1 1/1', pg_temp._j('k1')::text);
select pg_temp._check('B2 an extra bed with the adults within the beds: the room confirmed without it, the bed a pending item for reception',
  pg_temp._j('k2') ->> 'status' = 'confirmed' and exists (select 1 from public.reservations where ref = 'AR-20991231-CB02' and status = 'confirmed' and extra_beds = 0
    and pending_items @> '[{"kind": "extra_bed", "count": 1}]'), pg_temp._j('k2')::text);
select pg_temp._check('B3 adults above the beds: not_instant, nothing stored', pg_temp._j('k3') ->> 'status' = 'not_instant' and not exists (select 1 from public.reservations where ref = 'AR-20991231-CB03'), pg_temp._j('k3')::text);
select pg_temp._check('B4 no room on a night: sold_out, nothing stored (never a request)', pg_temp._j('k4') ->> 'status' = 'sold_out'
  and not exists (select 1 from public.reservations where ref = 'AR-20991231-CB04') and pg_temp._inv(42, 44) = '2/0 0/2', pg_temp._j('k4')::text);
select pg_temp._check('B5 the alternatives: the nearest open dates for the same nights, none with the full night', jsonb_array_length(pg_temp._j('alt')) = 3
  and not exists (select 1 from jsonb_array_elements(pg_temp._j('alt')) a where (a ->> 'check_in')::date <= pg_temp._d(43) and (a ->> 'check_out')::date > pg_temp._d(43)), pg_temp._j('alt')::text);
select pg_temp._check('B5b hub_alt_dates_for (branch + slug): the same answer', pg_temp._j('alt2') = pg_temp._j('alt'), pg_temp._j('alt2')::text);
select pg_temp._check('B6 the H10 D1 setting is gone: no chat booking stored as chat_request', not exists (select 1 from public.reservations where ref like 'AR-20991231-CB%' and fallback_reason = 'chat_request'));

-- ══ F — refunds ══
select pg_temp._service();
select pg_temp._save('rfa', public.cancel_refund_approvers(pg_temp._id('a4')));
select pg_temp._root();
select pg_temp._check('F1 the refund alert''s addresses: holders only (the system admin, the manager), never reception',
  pg_temp._j('rfa') -> 'emails' ? 'sys@sql-cancel.qa.invalid' and pg_temp._j('rfa') -> 'emails' ? 'mgr@sql-cancel.qa.invalid' and not (pg_temp._j('rfa') -> 'emails' ? 'rec@sql-cancel.qa.invalid')
  and (pg_temp._j('rfa') #>> '{booking,refund_pending}')::boolean, pg_temp._j('rfa')::text);
select pg_temp._as('rec');
select pg_temp._save('rp_rec', to_jsonb(public.staff_refunds_pending()));
select pg_temp._fails('F2 reception cannot mark a refund', format($$select public.staff_refund_done(%L)$$, pg_temp._id('a4')), '42501');
select pg_temp._as('mgr');
select pg_temp._save('rp_mgr', to_jsonb(public.staff_refunds_pending()));
select pg_temp._save('rd', public.staff_refund_done(pg_temp._id('a4')));
select pg_temp._root();
select pg_temp._check('F3 the alert for holders only; «تم الاسترداد» → refunded, the alert closed',
  (pg_temp._j('rp_rec') #>> '{}')::int = 0 and (pg_temp._j('rp_mgr') #>> '{}')::int >= 1
  and (select refund_pending_at is null and payment_status = 'refunded' from public.reservations where id = pg_temp._id('a4')), pg_temp._j('rd')::text);

-- ══ J — a rejection of the guest's own request: a reply in the conversation ══
update public.settings set value = 'true'::jsonb where key = 'hub_inbox_on';
update public.hub_channels set verified_at = now(), sending_enabled = true where id = pg_temp._id('ach');
select pg_temp._as('mgr');
select pg_temp._fails('J1 a rejection of the guest''s request needs a reply for the guest',
  format($$select public.staff_cancel_request_decide(%L, false, 'QA reason', null)$$, pg_temp._j('xf') ->> 'request_id'), '22023');
select pg_temp._save('rj2', public.staff_cancel_request_decide((pg_temp._j('xf') ->> 'request_id')::uuid, false, 'QA reason', 'QA reply to the guest'));
select pg_temp._root();
select pg_temp._service();
select pg_temp._save('rr', public.hub_cancel_reject_reply((pg_temp._j('xf') ->> 'request_id')::uuid));
select pg_temp._save('rr2', public.hub_cancel_reject_reply((pg_temp._j('xf') ->> 'request_id')::uuid));
select pg_temp._root();
select pg_temp._check('J2 rejected with the guest reply; the reply queued in the conversation (window open) as the approver',
  (pg_temp._j('rj2') ->> 'guest_reply')::boolean and (pg_temp._j('rr') ->> 'send')::boolean
  and exists (select 1 from public.hub_messages m where m.id = (pg_temp._j('rr') ->> 'message_id')::uuid and m.conversation_id = pg_temp._id('ca') and m.author = 'staff'
                and m.staff_id = pg_temp._id('mgr') and m.body = 'QA reply to the guest' and m.status = 'queued')
  and (select status = 'confirmed' from public.reservations where id = pg_temp._id('a6')), pg_temp._j('rr')::text);
select pg_temp._check('J3 … once only', pg_temp._j('rr2') ->> 'reason' = 'already');
-- the window closed: the reply is recorded as failed and the conversation flagged for reception (the follow-up template)
update public.hub_conversations set window_expires_at = now() - interval '1 hour' where id = pg_temp._id('ca');
select pg_temp._service();
select pg_temp._save('xf3', public.hub_cancel_foreign(pg_temp._id('ca'), 'AR-20991231-CA07'));
select pg_temp._root();
select pg_temp._as('mgr');
select pg_temp._save('rj3', public.staff_cancel_request_decide((pg_temp._j('xf3') ->> 'request_id')::uuid, false, 'QA reason', 'QA reply two'));
select pg_temp._root();
select pg_temp._service();
select pg_temp._save('rr3', public.hub_cancel_reject_reply((pg_temp._j('xf3') ->> 'request_id')::uuid));
select pg_temp._root();
select pg_temp._check('J4 outside the 24-hour window: never sent, recorded as failed, «تعذّر الإرسال» on the conversation for reception',
  not (pg_temp._j('rr3') ->> 'send')::boolean and pg_temp._j('rr3') ->> 'error' = 'window_closed'
  and exists (select 1 from public.hub_messages m where m.id = (pg_temp._j('rr3') ->> 'message_id')::uuid and m.status = 'failed' and m.error_code = 'window_closed')
  and (select send_failed_at is not null from public.hub_conversations where id = pg_temp._id('ca')), pg_temp._j('rr3')::text);
select pg_temp._check('J5 a staff request (no conversation) is rejected without a guest reply', exists (select 1 from public.booking_cancel_requests where reservation_id = pg_temp._id('b2') and status = 'rejected' and reject_reply is null));

-- ══ R ══
select pg_temp._as('sys');
select pg_temp._save('rep', public.report_cancel_control(null, pg_temp._d(-1), pg_temp._d(0)));
select pg_temp._as('rec');
select pg_temp._fails('R2 reception has no reports', $$select public.report_cancel_control(null, current_date - 1, current_date)$$, '42501');
select pg_temp._root();
select pg_temp._check('R1 by user (the assistant included), by reason, the requests, the chat bookings',
  pg_temp._j('rep') -> 'by_user' @> '[{"who": "المساعد"}]' and pg_temp._j('rep') -> 'by_user' @> '[{"who": "QA cancel manager"}]'
  and pg_temp._j('rep') -> 'by_reason' @> '[{"reason": "guest_request"}]' and (pg_temp._j('rep') #>> '{requests,approved}')::int >= 1 and (pg_temp._j('rep') #>> '{requests,rejected}')::int >= 1
  and (pg_temp._j('rep') #>> '{assistant_bookings,confirmed}')::int >= 2, pg_temp._j('rep')::text);

select n, test, ok, detail from _r order by n;
rollback;
