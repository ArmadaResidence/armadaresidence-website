-- Booking cancellation control and instant chat bookings (Ahmed, 6 Dec 2026 — DECISIONS.md 2026-12-06 «Cancellation
-- permission, cancellation requests, assistant cancellations, instant chat bookings»). Staff cancelled many bookings
-- instead of keeping availability and inventory up to date, and chat bookings arrived as requests that staff then cancelled.
--   A1. The section «إلغاء الحجوزات» (bookings_cancel: none | edit) in the per-user matrix. Only the system admin changes
--       it — a trigger on staff_permissions refuses any other signed-in caller on every path (set_permissions, a preset,
--       revert_batch). Audited and undoable like every permission. Initial values: the reception logins (role reception —
--       today the two branch logins) none, every other user edit while they hold bookings:edit (unchanged), the presets
--       admin / management / sales edit, reception none.
--   A2. public.staff_cancel_reservation now also needs bookings_cancel: edit (the server, not only the button). Without it:
--       public.staff_cancel_request (the same required reason + an optional note) → one pending row of
--       public.booking_cancel_requests; the booking keeps its status and its rooms. public.staff_cancel_request_decide:
--       «موافقة» runs the ONE cancellation core (internal.cancel_reservation_core — inventory, status, history, audit) and the
--       booking-admin function then sends the guest's email and WhatsApp exactly as a direct cancellation; «رفض» needs a
--       reason. public.cancel_request_approvers (service role): the active users who hold the permission in that branch.
--   A3. The assistant (WhatsApp): public.hub_cancel_candidates lists the guest's own upcoming bookings (same phone);
--       public.hub_cancel_booking cancels ONE when the phone matches, it is confirmed, its arrival is today or later and the
--       free-cancellation deadline (policies.json → cancellation.deadline_time on the arrival day, Asia/Riyadh — passed by
--       the function) has not passed: reason guest_request, audited as «المساعد» (app.actor), cancelled_via assistant;
--       anything else → a pending request (source assistant, why = past_deadline | not_confirmed | phone_mismatch).
--       public.hub_cancel_word_clear lifts the «إلغاء» question's hold without handing off (the confirm buttons follow).
--   B.  A chat booking is confirmed instantly whenever the website would confirm it: the H10 D1 setting
--       app.hub_chat_request is no longer set; hub_book_draft stores nothing when submit_booking would store a request —
--       sold_out / closed / no_rate / not_bookable → «sold_out» (the engine offers other types or other dates from live
--       inventory, public.hub_alt_dates), anything else → «not_instant» with its reason (the engine hands off to reception).
--       An extra bed the guest asked for (the adults within the room's beds) is never part of the booking: it is recorded on
--       the reservation as a pending item for reception (reservations.pending_items).
--   R.  public.report_cancel_control: cancellations by user (the assistant included) and by reason, requests approved and
--       rejected, chat bookings confirmed instantly vs handed off, for a period.
-- No phone number, no email address in this file. Every UPDATE / DELETE carries a WHERE.

-- ───────────────────────────────────────────── A1. the permission «إلغاء الحجوزات» ─────────────────────────────────────────────
insert into public.sections (key, label_ar, sort, editable, presets, max_level) values
  ('bookings_cancel', 'إلغاء الحجوزات', 11, true, '{"admin": "edit", "management": "edit", "sales": "edit", "reception": "none"}', 'edit')
on conflict (key) do nothing;
-- the initial values: nobody gains a power they do not hold today; the reception logins lose it
insert into public.staff_permissions (user_id, section, level)
select s.user_id, 'bookings_cancel',
       case when s.role = 'reception' then 'none'::public.perm_level
            when coalesce((select p.level from public.staff_permissions p where p.user_id = s.user_id and p.section = 'bookings'), 'none') >= 'edit' then 'edit'::public.perm_level
            else 'none'::public.perm_level end
  from public.staff s
on conflict (user_id, section) do nothing;

-- only the system admin changes it (a signed-in caller); the service role (invitations, migrations) passes
create function internal.cancel_perm_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(new.section, old.section) <> 'bookings_cancel' then return coalesce(new, old); end if;
  if auth.uid() is null or internal.is_system_admin() then return coalesce(new, old); end if;
  if tg_op = 'UPDATE' and new.level is not distinct from old.level then return new; end if;
  if tg_op = 'INSERT' and new.level = 'none' then return new; end if;
  raise exception 'cancel_permission_system_admin' using errcode = '42501';
end;
$$;
create trigger staff_permissions_cancel_guard before insert or update or delete on public.staff_permissions
  for each row execute function internal.cancel_perm_guard();

-- set_permissions: unchanged, except that bookings_cancel is on / off (view counts as none) and a preset applied by anyone
-- but the system admin leaves it as it is
create or replace function public.set_permissions(p_user uuid, p_matrix jsonb default null, p_role public.staff_role default null,
                                                  p_set_branch boolean default false, p_branch text default null, p_apply_preset boolean default false)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_batch uuid;
  v_target public.staff;
  v_matrix jsonb := coalesce(p_matrix, '{}'::jsonb);
  e record;
  v_level public.perm_level;
  v_decreased boolean := false;
begin
  if not internal.can('users', 'edit') then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into v_target from public.staff where user_id = p_user for update;
  if v_target.user_id is null then raise exception 'no such user' using errcode = '22023'; end if;
  if p_set_branch and p_branch is not null and not exists (select 1 from public.branches b where b.slug = p_branch) then
    raise exception 'unknown branch' using errcode = '22023';
  end if;
  v_batch := internal.begin_batch();
  if p_role is not null then
    update public.staff set role = p_role where user_id = p_user;
    if p_apply_preset then
      select jsonb_object_agg(x.key, x.presets -> p_role::text) into v_matrix from public.sections x;
      if not internal.is_system_admin() then v_matrix := v_matrix - 'bookings_cancel'; end if;
    end if;
  end if;
  if p_set_branch then update public.staff set branch = p_branch where user_id = p_user; end if;
  for e in select x.key, x.editable, x.max_level, v_matrix ->> x.key as lvl from public.sections x where v_matrix ? x.key loop
    if e.lvl not in ('none', 'view', 'edit', 'publish') then raise exception 'level % for %', e.lvl, e.key using errcode = '22023'; end if;
    v_level := e.lvl::public.perm_level;
    -- a section never holds more than it offers (view-only sections: view; publish only where max_level is publish)
    if v_level > e.max_level then v_level := e.max_level; end if;
    if v_level = 'edit' and not e.editable then v_level := 'view'; end if;
    -- 6 Dec 2026: «إلغاء الحجوزات» is on (edit) or off (none)
    if e.key = 'bookings_cancel' and v_level = 'view' then v_level := 'none'; end if;
    if v_level < coalesce((select p.level from public.staff_permissions p where p.user_id = p_user and p.section = e.key), 'none') then v_decreased := true; end if;
    insert into public.staff_permissions (user_id, section, level, updated_by)
    values (p_user, e.key, v_level, auth.uid())
    on conflict (user_id, section) do update set level = excluded.level, updated_by = auth.uid(), updated_at = now();
  end loop;
  if (v_decreased or (p_set_branch and p_branch is distinct from v_target.branch)) and p_user <> auth.uid() then
    perform internal.revoke_sessions(p_user);
  end if;
  return jsonb_build_object('ok', true, 'batch_id', v_batch,
                            'permissions', (select coalesce(jsonb_object_agg(p.section, p.level), '{}'::jsonb) from public.staff_permissions p where p.user_id = p_user));
end;
$$;

-- ───────────────────────────────────────────── A2. the requests ─────────────────────────────────────────────
alter table public.reservations add column cancelled_via text check (cancelled_via in ('dashboard', 'approval', 'assistant'));
comment on column public.reservations.cancelled_via is '6 Dec 2026: how a cancellation was made — dashboard (a user holding «إلغاء الحجوزات»), approval (a cancellation request approved), assistant (the guest on WhatsApp within the free-cancellation deadline). NULL before 6 Dec 2026.';
-- B: what reception still has to confirm on a booking the assistant confirmed (today: an extra bed the guest asked for)
alter table public.reservations add column pending_items jsonb not null default '[]'::jsonb check (jsonb_typeof(pending_items) = 'array');
comment on column public.reservations.pending_items is '6 Dec 2026: items reception confirms apart from a confirmed booking, e.g. [{"kind": "extra_bed", "count": 1, "fee_per_night": 50}] — never part of the booking''s total.';

create table public.booking_cancel_requests (
  id uuid primary key default gen_random_uuid(),
  reservation_id uuid not null references public.reservations (id) on delete cascade,
  ref text not null,
  branch text not null references public.branches (slug) on update cascade,
  source text not null check (source in ('staff', 'assistant')),
  reason_code text not null check (reason_code in ('guest_request', 'no_availability', 'duplicate', 'payment_not_completed', 'other', 'test_booking')),
  note text check (char_length(note) <= 500),
  -- the assistant's: why it did not cancel by itself
  why text check (why in ('past_deadline', 'not_confirmed', 'phone_mismatch')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'closed')),
  requested_by uuid references auth.users (id) on delete set null,
  requested_label text not null,
  decided_by uuid references auth.users (id) on delete set null,
  decided_label text,
  decided_at timestamptz,
  reject_reason text check (reject_reason is null or char_length(reject_reason) between 3 and 500),
  emailed_at timestamptz,
  is_test boolean not null default false,
  created_at timestamptz not null default now(),
  check ((status = 'pending') = (decided_at is null)),
  check (status <> 'rejected' or reject_reason is not null)
);
comment on table public.booking_cancel_requests is '«طلب إلغاء» (6 Dec 2026): a cancellation asked by a user without «إلغاء الحجوزات», or by a guest the assistant could not cancel for — the booking keeps its status and its rooms until a holder approves (the normal cancellation) or rejects (with a reason). One pending per booking. closed = the booking was cancelled another way.';
create unique index booking_cancel_requests_one_pending on public.booking_cancel_requests (reservation_id) where status = 'pending';
create index booking_cancel_requests_status on public.booking_cancel_requests (status, created_at desc);
alter table public.booking_cancel_requests enable row level security;
create policy booking_cancel_requests_read on public.booking_cancel_requests for select to authenticated
  using (internal.can('bookings', 'view') and internal.can_branch(branch) and (not is_test or internal.is_admin()));
revoke insert, update, delete on public.booking_cancel_requests from authenticated, anon;
grant select on public.booking_cancel_requests to authenticated;
do $$ begin
  alter publication supabase_realtime add table public.booking_cancel_requests;
exception when others then null;
end $$;

-- the ONE cancellation core: the inventory back (a confirmed booking), the status, the reason, the history, the pending
-- request closed. The callers check who may; the audit trigger records the change (the label: the caller, or app.actor)
create function internal.cancel_reservation_core(p_id uuid, p_reason_code text, p_note text, p_actor uuid, p_label text, p_via text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_res public.reservations;
  v_note text := nullif(trim(coalesce(p_note, '')), '');
  r record;
begin
  select * into v_res from public.reservations where id = p_id for update;
  if v_res.id is null then raise exception 'not allowed' using errcode = '42501'; end if;
  if v_res.status = 'cancelled' then return jsonb_build_object('ok', true, 'id', p_id, 'ref', v_res.ref, 'already', true); end if;
  if v_res.status = 'confirmed' then
    for r in
      select i.room_type_id, i.night from public.inventory_days i
        join public.reservation_nights n on n.room_type_id = i.room_type_id and n.night = i.night and n.reservation_id = p_id
       order by i.night
         for update of i
    loop
      update public.inventory_days set rooms_to_sell = least(999, rooms_to_sell + 1), booked = greatest(0, booked - 1)
       where room_type_id = r.room_type_id and night = r.night;
    end loop;
  end if;
  update public.reservations set status = 'cancelled', cancelled_at = now(), cancelled_by = p_actor,
         cancel_reason_code = p_reason_code, cancel_reason = v_note, cancelled_via = p_via
   where id = p_id;
  insert into public.reservation_status_history (reservation_id, from_status, to_status, actor_id, actor_label, note)
  values (p_id, v_res.status, 'cancelled', p_actor, p_label, p_reason_code);
  -- a request still waiting on this booking: the booking is cancelled now (approved by this decision, or closed)
  update public.booking_cancel_requests
     set status = case when p_via = 'approval' then 'approved' else 'closed' end, decided_by = p_actor, decided_label = p_label, decided_at = now()
   where reservation_id = p_id and status = 'pending';
  return jsonb_build_object('ok', true, 'id', p_id, 'ref', v_res.ref, 'was', v_res.status, 'is_test', v_res.is_test,
                            'reason_code', p_reason_code, 'notify', p_reason_code <> 'test_booking');
end;
$$;
revoke execute on function internal.cancel_reservation_core(uuid, text, text, uuid, text, text) from public, anon, authenticated;

create function internal.cancel_code_ok(p text) returns boolean language sql immutable set search_path = '' as $$
  select p in ('guest_request', 'no_availability', 'duplicate', 'payment_not_completed', 'other', 'test_booking')
$$;

-- a direct cancellation: bookings edit + «إلغاء الحجوزات» + the branch scope (the test rows: admins only)
create or replace function public.staff_cancel_reservation(p_id uuid, p_reason_code text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_res public.reservations;
  v_me public.staff := internal.me();
begin
  if p_reason_code is null or not internal.cancel_code_ok(p_reason_code) then
    raise exception 'a reason must be picked' using errcode = '22023';
  end if;
  if char_length(coalesce(trim(p_note), '')) > 500 then raise exception 'the note is too long' using errcode = '22023'; end if;
  select * into v_res from public.reservations where id = p_id;
  if v_res.id is null or not internal.can('bookings', 'edit') or not internal.can_branch(v_res.branch) or (v_res.is_test and not internal.is_admin()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not internal.can('bookings_cancel', 'edit') then raise exception 'cancel_permission' using errcode = '42501'; end if;
  return internal.cancel_reservation_core(p_id, p_reason_code, p_note, auth.uid(), v_me.full_name, 'dashboard');
end;
$$;
revoke execute on function public.staff_cancel_reservation(uuid, text, text) from public, anon;
grant execute on function public.staff_cancel_reservation(uuid, text, text) to authenticated;

-- «طلب إلغاء»: any user who may edit the booking; the booking is untouched. A second request while one waits answers it
create function public.staff_cancel_request(p_id uuid, p_reason_code text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_res public.reservations;
  v_me public.staff := internal.me();
  v_req public.booking_cancel_requests;
begin
  if p_reason_code is null or not internal.cancel_code_ok(p_reason_code) then
    raise exception 'a reason must be picked' using errcode = '22023';
  end if;
  if char_length(coalesce(trim(p_note), '')) > 500 then raise exception 'the note is too long' using errcode = '22023'; end if;
  select * into v_res from public.reservations where id = p_id for update;
  if v_res.id is null or not internal.can('bookings', 'edit') or not internal.can_branch(v_res.branch) or (v_res.is_test and not internal.is_admin()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_res.status = 'cancelled' then return jsonb_build_object('ok', true, 'already_cancelled', true, 'ref', v_res.ref); end if;
  select * into v_req from public.booking_cancel_requests where reservation_id = p_id and status = 'pending';
  if v_req.id is not null then return jsonb_build_object('ok', true, 'pending', true, 'request_id', v_req.id, 'ref', v_res.ref); end if;
  insert into public.booking_cancel_requests (reservation_id, ref, branch, source, reason_code, note, requested_by, requested_label, is_test)
  values (p_id, v_res.ref, v_res.branch, 'staff', p_reason_code, nullif(trim(coalesce(p_note, '')), ''), auth.uid(), coalesce(v_me.full_name, 'staff'), v_res.is_test)
  returning * into v_req;
  return jsonb_build_object('ok', true, 'created', true, 'request_id', v_req.id, 'ref', v_res.ref, 'branch', v_res.branch, 'is_test', v_res.is_test);
end;
$$;
revoke execute on function public.staff_cancel_request(uuid, text, text) from public, anon;
grant execute on function public.staff_cancel_request(uuid, text, text) to authenticated;

-- «موافقة» / «رفض» (holders of «إلغاء الحجوزات» in the booking's branch). Approval = the normal cancellation (the function
-- then sends the guest's notifications); a rejection needs a reason (3–500 letters)
create function public.staff_cancel_request_decide(p_request uuid, p_approve boolean, p_reject_reason text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_req public.booking_cancel_requests;
  v_res public.reservations;
  v_me public.staff := internal.me();
  v_reason text := nullif(trim(coalesce(p_reject_reason, '')), '');
  v_out jsonb;
begin
  select * into v_req from public.booking_cancel_requests where id = p_request for update;
  if v_req.id is null then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into v_res from public.reservations where id = v_req.reservation_id;
  if not internal.can('bookings', 'edit') or not internal.can('bookings_cancel', 'edit') or not internal.can_branch(v_req.branch)
     or (v_req.is_test and not internal.is_admin()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_req.status <> 'pending' then return jsonb_build_object('ok', true, 'decided', true, 'status', v_req.status, 'ref', v_req.ref); end if;
  if p_approve then
    v_out := internal.cancel_reservation_core(v_req.reservation_id, v_req.reason_code, v_req.note, auth.uid(), v_me.full_name, 'approval');
    return v_out || jsonb_build_object('request_id', v_req.id, 'approved', true);
  end if;
  if v_reason is null or char_length(v_reason) < 3 or char_length(v_reason) > 500 then
    raise exception 'a reason must be given' using errcode = '22023';
  end if;
  update public.booking_cancel_requests set status = 'rejected', decided_by = auth.uid(), decided_label = v_me.full_name, decided_at = now(), reject_reason = v_reason
   where id = v_req.id;
  return jsonb_build_object('ok', true, 'request_id', v_req.id, 'ref', v_req.ref, 'rejected', true);
end;
$$;
revoke execute on function public.staff_cancel_request_decide(uuid, boolean, text) from public, anon;
grant execute on function public.staff_cancel_request_decide(uuid, boolean, text) to authenticated;

-- the list (the requests and their outcomes): pending first; RLS of the bookings decides what each user sees
create function public.staff_cancel_requests(p_status text default 'pending', p_limit integer default 100) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x order by x.pending desc, x.created_at desc), '[]'::jsonb) from (
    select q.id, q.reservation_id, q.ref, q.branch, q.source, q.reason_code, q.note, q.why, q.status, q.requested_label, q.requested_by = auth.uid() as mine,
           q.decided_label, q.decided_at, q.reject_reason, q.created_at, q.is_test, q.status = 'pending' as pending,
           r.guest_name, r.check_in, r.check_out, r.status as booking_status, r.room_name_ar
      from public.booking_cancel_requests q join public.reservations r on r.id = q.reservation_id
     where internal.can('bookings', 'view') and internal.can_branch(q.branch) and (not q.is_test or internal.is_admin())
       and (p_status = 'all' or (p_status = 'pending' and q.status = 'pending') or (p_status = 'decided' and q.status <> 'pending')
            or (p_status = 'mine' and q.requested_by = auth.uid()))
     order by q.created_at desc
     limit greatest(1, least(coalesce(p_limit, 100), 500))) x
$$;
revoke execute on function public.staff_cancel_requests(text, integer) from public, anon;
grant execute on function public.staff_cancel_requests(text, integer) to authenticated;

-- the badge: pending requests the caller can decide
create function public.staff_cancel_requests_pending() returns integer
language sql stable security definer set search_path = '' as $$
  select case when internal.can('bookings_cancel', 'edit') then
    (select count(*)::integer from public.booking_cancel_requests q
      where q.status = 'pending' and internal.can_branch(q.branch) and (not q.is_test or internal.is_admin())) else 0 end
$$;
revoke execute on function public.staff_cancel_requests_pending() from public, anon;
grant execute on function public.staff_cancel_requests_pending() to authenticated;

-- service role: the approvers' sign-in addresses (active users holding «إلغاء الحجوزات» and bookings:edit in that branch)
create function public.cancel_request_approvers(p_request uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'request', (select to_jsonb(q) - 'note' from public.booking_cancel_requests q where q.id = p_request),
    'booking', (select jsonb_build_object('ref', r.ref, 'branch', r.branch, 'check_in', r.check_in, 'check_out', r.check_out, 'status', r.status, 'room_name_ar', r.room_name_ar)
                  from public.reservations r join public.booking_cancel_requests q on q.reservation_id = r.id where q.id = p_request),
    'emails', coalesce((
      select jsonb_agg(distinct lower(u.email))
        from public.staff s join auth.users u on u.id = s.user_id
        join public.staff_permissions pc on pc.user_id = s.user_id and pc.section = 'bookings_cancel' and pc.level >= 'edit'
        join public.staff_permissions pb on pb.user_id = s.user_id and pb.section = 'bookings' and pb.level >= 'edit'
        join public.booking_cancel_requests q on q.id = p_request
       where s.active and u.email is not null and (s.branch is null or s.branch = q.branch)), '[]'::jsonb))
$$;
revoke execute on function public.cancel_request_approvers(uuid) from public, anon, authenticated;
grant execute on function public.cancel_request_approvers(uuid) to service_role;

create function public.cancel_request_emailed(p_request uuid) returns void
language sql security definer set search_path = '' as $$
  update public.booking_cancel_requests set emailed_at = now() where id = p_request and emailed_at is null
$$;
revoke execute on function public.cancel_request_emailed(uuid) from public, anon, authenticated;
grant execute on function public.cancel_request_emailed(uuid) to service_role;

-- ───────────────────────────────────────────── A3. the assistant ─────────────────────────────────────────────
-- the guest's own bookings it may cancel or ask to cancel: same phone, a request or confirmed, check-out today or later
create function public.hub_cancel_candidates(p_phone text, p_test boolean default false) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('ref', r.ref, 'branch', r.branch, 'status', r.status, 'check_in', r.check_in, 'check_out', r.check_out,
                                               'room_name_ar', r.room_name_ar, 'room_name_en', r.room_name_en, 'locale', r.locale,
                                               'pending', exists (select 1 from public.booking_cancel_requests q where q.reservation_id = r.id and q.status = 'pending'))
                            order by r.check_in, r.ref), '[]'::jsonb)
    from public.reservations r
   where p_phone ~ '^\+[1-9][0-9]{7,14}$' and r.phone = p_phone and r.status in ('request', 'confirmed')
     and r.check_out >= (now() at time zone 'Asia/Riyadh')::date
     and (r.is_test = coalesce(p_test, false) or (r.is_test and internal.hub_test_guest(p_phone)))
$$;
revoke execute on function public.hub_cancel_candidates(text, boolean) from public, anon, authenticated;
grant execute on function public.hub_cancel_candidates(text, boolean) to service_role;

-- the guest tapped «نعم، ألغِ الحجز» on ONE booking (its ref). p_deadline: policies.json → cancellation.deadline_time.
create function public.hub_cancel_booking(p_ref text, p_phone text, p_deadline time default '14:00', p_test boolean default false, p_now timestamptz default now())
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_res public.reservations;
  v_why text;
  v_req public.booking_cancel_requests;
  v_local timestamp := p_now at time zone 'Asia/Riyadh';
  v_out jsonb;
begin
  if coalesce(p_ref, '') !~ '^AR-[0-9]{8}-[A-Z0-9]{4,8}$' or coalesce(p_phone, '') !~ '^\+[1-9][0-9]{7,14}$' then
    raise exception 'hub_cancel_booking' using errcode = '22023';
  end if;
  select * into v_res from public.reservations where ref = p_ref for update;
  if v_res.id is null or (v_res.is_test and not coalesce(p_test, false) and not internal.hub_test_guest(p_phone)) then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_res.status = 'cancelled' then return jsonb_build_object('status', 'already', 'ref', v_res.ref); end if;
  perform set_config('app.actor', 'المساعد', true);
  v_why := case when v_res.phone is distinct from p_phone then 'phone_mismatch'
                when v_res.status <> 'confirmed' then 'not_confirmed'
                when v_local >= (v_res.check_in + p_deadline) then 'past_deadline' end;
  if v_why is null then
    v_out := internal.cancel_reservation_core(v_res.id, 'guest_request', null, null, 'المساعد', 'assistant');
    return v_out || jsonb_build_object('status', 'cancelled', 'branch', v_res.branch);
  end if;
  select * into v_req from public.booking_cancel_requests where reservation_id = v_res.id and status = 'pending';
  if v_req.id is null then
    insert into public.booking_cancel_requests (reservation_id, ref, branch, source, reason_code, why, requested_label, is_test)
    values (v_res.id, v_res.ref, v_res.branch, 'assistant', 'guest_request', v_why, 'المساعد', v_res.is_test)
    returning * into v_req;
    return jsonb_build_object('status', 'requested', 'request_id', v_req.id, 'ref', v_res.ref, 'branch', v_res.branch, 'why', v_why, 'created', true);
  end if;
  return jsonb_build_object('status', 'requested', 'request_id', v_req.id, 'ref', v_res.ref, 'branch', v_res.branch, 'why', coalesce(v_req.why, v_why), 'created', false);
end;
$$;
revoke execute on function public.hub_cancel_booking(text, text, time, boolean, timestamptz) from public, anon, authenticated;
grant execute on function public.hub_cancel_booking(text, text, time, boolean, timestamptz) to service_role;

-- «إلغاء حجزي» after the typed «إلغاء» while the guest has a booking to cancel: the hold lifted and the question cleared
-- (exactly as hub_cancel_word_resolve), no hand-off — the confirm buttons follow
create function public.hub_cancel_word_clear(p_phone text, p_test boolean default false, p_only_pending boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  g public.guest_profiles;
  v_pending boolean;
begin
  if coalesce(p_phone, '') !~ '^\+[1-9][0-9]{7,14}$' then raise exception 'hub_cancel_word_clear' using errcode = '22023'; end if;
  perform set_config('app.actor', 'whatsapp', true);
  g := internal.hub_profile_for(p_phone, p_test);
  v_pending := g.cancel_word_pending_at is not null;
  if p_only_pending and not v_pending then return jsonb_build_object('ok', true, 'resolved', false); end if;
  if v_pending then update public.guest_profiles set marketing_hold_at = null, cancel_word_pending_at = null where id = g.id; end if;
  return jsonb_build_object('ok', true, 'resolved', v_pending);
end;
$$;
revoke execute on function public.hub_cancel_word_clear(text, boolean, boolean) from public, anon, authenticated;
grant execute on function public.hub_cancel_word_clear(text, boolean, boolean) to service_role;

-- ───────────────────────────────────────────── B. chat bookings are instant ─────────────────────────────────────────────
-- every night of the stay has a rate (an override or the base rate)
create function internal.night_rate_ok(p_room_type uuid, p_from date, p_to date) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select rt.base_rate is not null and rt.base_rate > 0 from public.room_types rt where rt.id = p_room_type), false)
      or not exists (
        select 1 from generate_series(p_from, p_to - 1, interval '1 day') n
         where not exists (select 1 from public.rate_overrides o where o.room_type_id = p_room_type and o.active and n::date between o.date_from and o.date_to))
$$;
-- the nearest dates with a room of that type for the same number of nights (live inventory and rates), at most 3, from
-- 14 days before to 21 days after the arrival asked (never in the past) — the alternatives the assistant offers
create function public.hub_alt_dates(p_room_type uuid, p_check_in date, p_nights integer) returns jsonb
language sql stable security definer set search_path = '' as $$
  with cand as (
    select d::date as ci
      from generate_series(greatest(p_check_in - 14, (now() at time zone 'Asia/Riyadh')::date), p_check_in + 21, interval '1 day') d
     where d::date <> p_check_in),
  ok as (
    select c.ci from cand c
     where (select count(*) from public.inventory_days i
             where i.room_type_id = p_room_type and i.night >= c.ci and i.night < c.ci + greatest(1, p_nights)
               and not i.stop_sell and i.rooms_to_sell >= 1) = greatest(1, p_nights)
       and internal.night_rate_ok(p_room_type, c.ci, c.ci + greatest(1, p_nights)))
  select coalesce(jsonb_agg(jsonb_build_object('check_in', ok.ci, 'check_out', ok.ci + greatest(1, p_nights)) order by abs(ok.ci - p_check_in), ok.ci), '[]'::jsonb)
    from (select ci from ok order by abs(ci - p_check_in), ci limit 3) ok
$$;

revoke execute on function public.hub_alt_dates(uuid, date, integer) from public, anon, authenticated;
grant execute on function public.hub_alt_dates(uuid, date, integer) to service_role;
-- the engine's door (it knows a type by branch + slug): the same answer, [] for a type it cannot find
create function public.hub_alt_dates_for(p_branch text, p_room text, p_check_in date, p_nights integer) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce((select public.hub_alt_dates(rt.id, p_check_in, p_nights) from public.room_types rt where rt.branch = p_branch and rt.slug = p_room), '[]'::jsonb)
$$;
revoke execute on function public.hub_alt_dates_for(text, text, date, integer) from public, anon, authenticated;
grant execute on function public.hub_alt_dates_for(text, text, date, integer) to service_role;

create or replace function public.hub_book_draft(p_draft uuid, p_version integer, p_ref text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  d public.hub_drafts;
  c public.hub_conversations;
  g public.guest_profiles;
  u public.hub_units;
  rt public.room_types;
  x public.reservations;
  f jsonb;
  q jsonb;
  v_test boolean;
  v_guest_test boolean;
  v_out jsonb;
  v_adults integer;
  v_limit integer;
  v_pending_beds integer;
  v_reason text;
begin
  if p_ref is null or p_ref !~ '^AR-[0-9]{8}-[A-Z0-9]{4,8}$' then raise exception 'ref' using errcode = '22023'; end if;
  select * into d from public.hub_drafts where id = p_draft for update;
  if d.id is null then return jsonb_build_object('status', 'not_found'); end if;
  if d.reservation_id is not null then
    select * into x from public.reservations where id = d.reservation_id;
    return jsonb_build_object('status', 'already', 'id', x.id, 'ref', x.ref, 'booking_status', x.status, 'is_test', x.is_test);
  end if;
  if d.status <> 'open' or d.kind <> 'stay' or d.sim then return jsonb_build_object('status', 'stale', 'version', d.version); end if;
  if d.version <> p_version then return jsonb_build_object('status', 'stale', 'version', d.version); end if;
  select * into c from public.hub_conversations where id = d.conversation_id;
  select * into g from public.guest_profiles where id = c.guest_profile_id;
  select * into u from public.hub_units where id = c.unit_id;
  f := d.fields;
  -- S1: on Instagram / Messenger the profile has no phone — the number the guest gave for the booking (copy.md §4.6)
  g.phone := coalesce(g.phone, case when f ->> 'phone' ~ '^\+[1-9][0-9]{7,14}$' then f ->> 'phone' end);
  q := d.quote -> 'chosen';
  if g.phone is null or g.hub_blocked_at is not null or coalesce(f ->> 'branch', '') = '' or coalesce(f ->> 'room_type', '') in ('', 'any')
     or coalesce(f ->> 'check_in', '') = '' or coalesce(f ->> 'check_out', '') = '' or coalesce(f ->> 'breakfast', '') not in ('with', 'without')
     or coalesce(btrim(f ->> 'guest_name'), '') = '' or q is null or coalesce(q ->> 'room', '') <> f ->> 'room_type' then
    return jsonb_build_object('status', 'incomplete');
  end if;
  select * into rt from public.room_types where branch = f ->> 'branch' and slug = f ->> 'room_type';
  if rt.id is null then return jsonb_build_object('status', 'not_bookable'); end if;
  v_test := c.is_test or d.is_test;
  v_guest_test := internal.hub_test_guest(g.phone);
  -- the website's per-phone limit (booking-request/limits.ts: 6 in 24 hours), on the assistant's own bookings
  v_limit := internal.hub_setting_int('hub_book_phone_day', 6);
  if not v_test and not v_guest_test and (select count(*) from public.reservations r where r.phone = g.phone and not r.is_test and r.created_at > now() - interval '24 hours') >= v_limit then
    return jsonb_build_object('status', 'limit');
  end if;
  v_adults := (f ->> 'adults')::int;
  -- 6 Dec 2026 (B): the room alone is booked; an extra bed the guest asked for is a pending item for reception — only when
  -- the adults fit the room's own beds (else the stay is not valid without it: nothing booked)
  if v_adults > rt.capacity then return jsonb_build_object('status', 'not_instant', 'reason', 'needs_coordination'); end if;
  v_pending_beds := least(coalesce(rt.extra_beds_max, 0), greatest(0, coalesce((q ->> 'pending_beds')::int, (q ->> 'extra_beds')::int, (f ->> 'extra_beds')::int, 0)));
  if v_test or v_guest_test then perform set_config('app.hub_test_booking', 'on', true); end if;
  begin
    v_out := public.submit_booking_sourced(jsonb_build_object(
      'ref', p_ref, 'branch', f ->> 'branch', 'room', f ->> 'room_type', 'check_in', f ->> 'check_in', 'check_out', f ->> 'check_out',
      'adults', v_adults, 'children', coalesce((f ->> 'children')::int, 0),
      'children_ages', case when jsonb_typeof(f -> 'child_ages') = 'array' then f -> 'child_ages' end,
      'extra_beds', 0, 'breakfast', f ->> 'breakfast', 'needs_coordination', false, 'capacity', rt.capacity,
      'name', left(btrim(f ->> 'guest_name'), 120), 'phone', g.phone, 'locale', case when c.language = 'en' then 'en' else 'ar' end,
      'page', 'whatsapp', 'quoted_total', q ->> 'total', 'promo_code', nullif(q ->> 'promo_code', ''),
      'visit', jsonb_build_object('utm_source', 'whatsapp', 'utm_medium', 'chat'),
      'booking_source', 'assistant_whatsapp'));
    -- 6 Dec 2026 (B): the assistant never stores a request — whatever the website would not confirm instantly is rolled back
    if v_out ->> 'status' = 'request' then
      v_reason := coalesce(v_out ->> 'reason', 'request');
      raise exception 'hub_not_instant' using errcode = 'P0H01';
    end if;
  exception
    when sqlstate 'P0H01' then
      perform set_config('app.hub_test_booking', '', true);
      return case when v_reason in ('sold_out', 'closed', 'no_rate', 'not_bookable') then jsonb_build_object('status', 'sold_out', 'reason', v_reason)
                  else jsonb_build_object('status', 'not_instant', 'reason', v_reason) end;
    when sqlstate '22023' then
      perform set_config('app.hub_test_booking', '', true);
      return jsonb_build_object('status', 'not_bookable', 'reason', left(sqlerrm, 60));
  end;
  perform set_config('app.hub_test_booking', '', true);
  if v_out ->> 'status' = 'price_changed' then
    return jsonb_build_object('status', 'price_changed', 'new_total', (v_out -> 'quote' ->> 'total')::numeric, 'quote', v_out -> 'quote');
  end if;
  if v_pending_beds > 0 then
    update public.reservations
       set pending_items = jsonb_build_array(jsonb_build_object('kind', 'extra_bed', 'count', v_pending_beds,
                                                                'fee_per_night', (internal.setting('extra_bed_per_night') #>> '{}')::numeric))
     where id = (v_out ->> 'id')::uuid;
  end if;
  update public.hub_drafts set reservation_id = (v_out ->> 'id')::uuid, status = 'confirmed' where id = d.id;
  insert into public.hub_conversation_events (conversation_id, kind, to_value, reason, is_test)
  values (c.id, 'booking', v_out ->> 'status', v_out ->> 'reason', c.is_test);
  if not (v_test or v_guest_test) then
    insert into public.dashboard_signals (kind, branch, unit_id) values ('hub_booking', u.branch_slug, u.id);
  end if;
  return v_out || jsonb_build_object('test', v_test, 'test_guest', v_guest_test, 'phone', g.phone, 'name', left(btrim(f ->> 'guest_name'), 120),
    'locale', case when c.language = 'en' then 'en' else 'ar' end, 'branch', f ->> 'branch', 'room_slug', rt.slug, 'room_name_ar', rt.name_ar, 'room_name_en', rt.name_en,
    'check_in', f ->> 'check_in', 'check_out', f ->> 'check_out', 'adults', v_adults, 'children', coalesce((f ->> 'children')::int, 0),
    'extra_beds', 0, 'pending_beds', v_pending_beds, 'breakfast', f ->> 'breakfast', 'capacity', rt.capacity, 'needs_coordination', false);
end;
$$;

-- ───────────────────────────────────────────── R. «التقارير» ─────────────────────────────────────────────
create function public.report_cancel_control(p_branch text, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_br text[] := internal.metrics_branches('reports', p_branch);
begin
  perform internal.metrics_period(p_from, p_to);
  return (
    with c as (
      select r.*, case when r.cancelled_via = 'assistant' then 'المساعد'
                       else coalesce((select s.full_name from public.staff s where s.user_id = r.cancelled_by), case when r.cancelled_by is null then 'النظام' else '—' end) end as who
        from public.reservations r
       where r.status = 'cancelled' and not r.is_test and r.branch = any (v_br)
         and (r.cancelled_at at time zone 'Asia/Riyadh')::date between p_from and p_to),
    q as (
      select * from public.booking_cancel_requests x
       where not x.is_test and x.branch = any (v_br) and (x.created_at at time zone 'Asia/Riyadh')::date between p_from and p_to),
    hb as (
      select e.kind, e.to_value, e.reason from public.hub_conversation_events e
        join public.hub_conversations cv on cv.id = e.conversation_id join public.hub_units u on u.id = cv.unit_id
       where not e.is_test and (e.at at time zone 'Asia/Riyadh')::date between p_from and p_to
         and coalesce(cv.branch_slug, u.branch_slug) = any (v_br)
         and (e.kind = 'booking' or (e.kind = 'handoff' and e.reason in ('not_instant', 'multi_room', 'no_quote', 'room_off', 'book_error', 'booking_limit'))))
    select jsonb_build_object(
      'cancelled', (select count(*) from c),
      'by_user', coalesce((select jsonb_agg(jsonb_build_object('who', who, 'n', n) order by n desc, who) from (select who, count(*) n from c group by who) t), '[]'::jsonb),
      'by_reason', coalesce((select jsonb_agg(jsonb_build_object('reason', reason, 'n', n) order by n desc, reason) from (select coalesce(cancel_reason_code, 'none') reason, count(*) n from c group by 1) t), '[]'::jsonb),
      'by_via', (select jsonb_build_object('dashboard', count(*) filter (where cancelled_via = 'dashboard'), 'approval', count(*) filter (where cancelled_via = 'approval'),
                                           'assistant', count(*) filter (where cancelled_via = 'assistant'), 'before', count(*) filter (where cancelled_via is null)) from c),
      'requests', (select jsonb_build_object('total', count(*), 'pending', count(*) filter (where status = 'pending'), 'approved', count(*) filter (where status = 'approved'),
                                             'rejected', count(*) filter (where status = 'rejected'), 'closed', count(*) filter (where status = 'closed'),
                                             'assistant', count(*) filter (where source = 'assistant')) from q),
      'assistant_bookings', (select jsonb_build_object('confirmed', count(*) filter (where kind = 'booking' and to_value = 'confirmed'),
                                                       'request', count(*) filter (where kind = 'booking' and to_value = 'request'),
                                                       'handed_off', count(*) filter (where kind = 'handoff')) from hb),
      'handoff_reasons', coalesce((select jsonb_agg(jsonb_build_object('reason', reason, 'n', n) order by n desc) from (select reason, count(*) n from hb where kind = 'handoff' group by reason) t), '[]'::jsonb)));
end;
$$;
revoke execute on function public.report_cancel_control(text, date, date) from public, anon;
grant execute on function public.report_cancel_control(text, date, date) to authenticated;
