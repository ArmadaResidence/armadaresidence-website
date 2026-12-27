-- Undo of 20261227200100_read_policies_once (DECISIONS.md 2026-12-27): the four policies as they were. The function stays, unused.
begin;
alter policy rate_overrides_read on public.rate_overrides using (internal.can('rates', 'view') and internal.can_room_type(room_type_id));
alter policy staff_read on public.staff using (user_id = auth.uid() or internal.can('users', 'view'));
alter policy staff_permissions_read on public.staff_permissions using (user_id = auth.uid() or internal.can('users', 'view'));
alter policy staff_wa_test_read on public.staff_wa_test using (user_id = auth.uid());
commit;
