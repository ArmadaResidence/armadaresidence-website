-- Ahmed, 9 Dec 2026 in chat (DECISIONS.md 2026-12-09 «The site rate between the front-desk sell price and T3; only room
-- only and breakfast bookable»), approved for production in the same brief. Three changes, each exactly what the dashboard
-- does, audited under the note Ahmed gave (app.actor — the dashboard's own undo records no note):
--
-- A) The Airport Road overrides labelled «سعر الاستقبال 2027» / "Reception rate 2027" (added 8 Dec 2026 17:13–17:24 UTC
--    through «سعر لفترة»: 73 audit batches × twin-room, king-room, accessible-room = 219 overrides, 1 Jan – 14 Jul 2027)
--    are undone the way public.revert_batch undoes a rate-override insert: one revert batch per original batch
--    (audit_log.reverts_batch = it), each override deleted only while it still holds exactly what its batch wrote — any
--    difference aborts the whole migration. First, every night they cover must have an active «أسعار الموقع 2027»
--    override underneath (the approved 6 Dec 2026 midpoint); one night without → nothing changes.
-- B) Half board, full board, lunch only and dinner only switched off in both branches — what «الوجبات والخطط» saves
--    (public.meal_plan_save): one batch per plan, meal_plan_branches.enabled false for both branches. Room only and
--    breakfast stay on; no meal price, child tier or plan name changes.
-- C) The FAQ question «هل تتوفر وجبات غداء وعشاء؟» (key meal-plans) unpublished with its text kept — what «الأسئلة الشائعة»
--    does for a hidden question: hidden, then its live snapshot (faq_publish) for this row only, and one site job.
--
-- Every UPDATE / DELETE names its rows.

do $$
declare
  v_ids uuid[];
  v_batches uuid[];
  v_b uuid;
  r public.audit_log;
  v_cur jsonb;
  v_keys constant text[] := array['date_from', 'date_to', 'weekdays', 'price', 'label', 'label_en', 'active'];
  v_missing integer;
  v_n integer := 0;
  v_plan text;
begin
  -- ---------------------------------------------------------------- A) the «سعر الاستقبال 2027» overrides
  select array_agg(distinct a.batch_id), array_agg((a.entity_id)::uuid)
    into v_batches, v_ids
    from public.audit_log a
   where a.entity = 'rate_overrides' and a.action = 'insert' and a.branch = 'airport-road'
     and a.at between '2026-12-08 17:13:00+00' and '2026-12-08 17:24:00+00'
     and a.new ->> 'label' = 'سعر الاستقبال 2027';

  -- a database without them (a fresh local stack, CI) skips this part; production must hold exactly these
  if v_batches is null then
    raise notice 'reception_rate_batches: none here — part A skipped';
  elsif cardinality(v_batches) <> 73 or cardinality(v_ids) <> 219 then
    raise exception 'reception_rate_batches: expected 73 batches / 219 overrides, found % / %',
      coalesce(cardinality(v_batches), 0), coalesce(cardinality(v_ids), 0);
  end if;
  if v_batches is not null then
    -- the batches hold nothing else and were never reverted
    if exists (select 1 from public.audit_log a where a.batch_id = any(v_batches) and not (a.entity = 'rate_overrides' and a.action = 'insert'))
       or exists (select 1 from public.audit_log a where a.reverts_batch = any(v_batches)) then
      raise exception 'reception_rate_batches: unexpected rows or an earlier revert';
    end if;

    -- an approved site rate under every night
    select count(*) into v_missing
      from public.rate_overrides ro
      cross join lateral generate_series(ro.date_from, ro.date_to, interval '1 day') d
     where ro.id = any(v_ids)
       and (ro.weekdays & (1 << extract(dow from d)::int)) <> 0
       and not exists (
         select 1 from public.rate_overrides u
          where u.room_type_id = ro.room_type_id and u.active and u.label = 'أسعار الموقع 2027'
            and d::date between u.date_from and u.date_to
            and (u.weekdays & (1 << extract(dow from d)::int)) <> 0
            and u.id <> all(v_ids));
    if v_missing > 0 then
      raise exception 'reception_rate_batches: % night(s) without a «أسعار الموقع 2027» rate underneath — nothing changed', v_missing;
    end if;

    perform set_config('app.actor', 'أحمد — 9 ديسمبر 2026: سعر الموقع بين سعر الاستقبال وT3', true);
    foreach v_b in array v_batches loop
      perform internal.begin_batch();
      perform set_config('app.revert_of', v_b::text, true);
      for r in select * from public.audit_log a where a.batch_id = v_b order by a.id desc loop
        select internal.jsonb_pick(to_jsonb(o), v_keys) into v_cur from public.rate_overrides o where o.id = r.entity_id::uuid for update;
        if v_cur is null or v_cur <> internal.jsonb_pick(r.new, v_keys) then
          raise exception 'reception_rate_batches: conflict on override % (batch %)', r.entity_id, v_b;
        end if;
        delete from public.rate_overrides o where o.id = r.entity_id::uuid;
        v_n := v_n + 1;
      end loop;
      perform set_config('app.revert_of', '', true);
    end loop;
    if v_n <> 219 then raise exception 'reception_rate_batches: % overrides removed, expected 219', v_n; end if;
  end if;

  -- ---------------------------------------------------------------- B) four meal plans off in both branches
  perform set_config('app.actor', 'أحمد — 9 ديسمبر 2026: بطلب مدير المبيعات، الغرفة فقط والإفطار فقط', true);
  foreach v_plan in array array['half_board', 'full_board', 'lunch_only', 'dinner_only'] loop
    perform internal.begin_batch();
    update public.meal_plan_branches b set enabled = false
     where b.plan_code = v_plan and b.branch in ('airport-road', 'shafa-road') and b.enabled;
  end loop;
  if exists (select 1 from public.meal_plan_branches b
              where b.plan_code in ('half_board', 'full_board', 'lunch_only', 'dinner_only') and b.enabled)
     or exists (select 1 from public.meal_plan_branches b
                 where b.plan_code in ('room_only', 'bed_and_breakfast') and b.branch in ('airport-road', 'shafa-road') and not b.enabled) then
    raise exception 'meal_plans: unexpected state after the switch';
  end if;

  -- ---------------------------------------------------------------- C) the lunch / dinner FAQ question unpublished
  perform set_config('app.actor', 'أحمد — 9 ديسمبر 2026: إخفاء سؤال الغداء والعشاء', true);
  perform internal.begin_batch();
  update public.faq_items f set hidden = true where f.key = 'meal-plans' and not f.hidden;
  update public.faq_items f set live = internal.faq_snapshot(f), published_at = now()
   where f.key = 'meal-plans' and internal.faq_pending(f);
  insert into public.media_publish_jobs (targets, dry_run, requested_label, is_test)
  select '[{"target": "faq", "key": "faq"}]'::jsonb, false, 'أحمد (9 ديسمبر 2026 — إخفاء سؤال الغداء والعشاء)', false
   where exists (select 1 from public.faq_items f where f.key = 'meal-plans' and (f.live ->> 'hidden')::boolean);

  perform set_config('app.actor', '', true);
end
$$;
