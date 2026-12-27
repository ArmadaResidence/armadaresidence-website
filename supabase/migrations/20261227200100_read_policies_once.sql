-- The permission of a read, asked once per query (Ahmed, 27 Dec 2026 — DECISIONS.md 2026-12-27 «Late messages, and three
-- follow-ups of the stall»). rate_overrides_read called internal.can() and internal.can_room_type() for EVERY row: 2,787 rows,
-- 44,800 pages and 3.7 seconds for one opening of «الأسعار». Neither answer depends on the row beyond its room type, so both
-- are worked out before the first row — a sub-select without a column of the row runs once (Postgres «InitPlan») — and each row
-- is only compared with the list. The same people read the same rows: supabase/tests/read_policies_once.sql compares both
-- forms for every role and branch. The three policies of «Auth RLS Initialization Plan» (staff, staff_permissions,
-- staff_wa_test) the same way: auth.uid() and internal.can() do not depend on the row at all.
-- Nobody reads more or less than before; no data changes. Undo: docs/read-policies-once-undo.sql.
set lock_timeout = '5s';

-- the room types whose rates this user may read: the rule of internal.can_room_type, for all of them at once
create or replace function internal.readable_room_types() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(rt.id), '{}'::uuid[]) from public.room_types rt where internal.can_branch(rt.branch) and (not rt.is_test or internal.is_admin())
$$;
revoke all on function internal.readable_room_types() from public, anon;
grant execute on function internal.readable_room_types() to authenticated;

alter policy rate_overrides_read on public.rate_overrides
  using ((select internal.can('rates', 'view')) and room_type_id = any ((select internal.readable_room_types())::uuid[]));
alter policy staff_read on public.staff using (user_id = (select auth.uid()) or (select internal.can('users', 'view')));
alter policy staff_permissions_read on public.staff_permissions using (user_id = (select auth.uid()) or (select internal.can('users', 'view')));
alter policy staff_wa_test_read on public.staff_wa_test using (user_id = (select auth.uid()));

reset lock_timeout;
