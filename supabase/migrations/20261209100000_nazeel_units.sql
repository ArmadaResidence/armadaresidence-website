-- The physical units per website room type and their mapping to the hotel system Nazeel (Ahmed, 9 Dec 2026 —
-- DECISIONS.md 2026-12-09 «Nazeel unit mapping»): the base for the coming channel manager and Google Hotels work.
--
--   1. public.nazeel_properties   — per branch: the Nazeel property code and the unit count Nazeel holds.
--   2. public.nazeel_units        — one row per physical unit: its Nazeel number and Nazeel type name, the website room
--                                   type it is sold as (NULL = not sold online, reception only) and whether it is active
--                                   in Nazeel. Every total is derived from these rows, never typed.
--   3. public.nazeel_web_products — Nazeel's web products (Shafa Road), kept for the later channel mapping (room_type_id
--                                   NULL until then).
--   4. public.room_type_physical_units(p_branch) — the dashboard's read (rates / inventory / rooms: view + branch scope):
--                                   per room type the total and active units, the inactive numbers, the Nazeel types.
--
-- Nothing guest-facing changes: room_types.units stays as it is (NULL) — it drives the site's branch totals (the sum over
-- the shown types) and the hard inventory guard (rooms_to_sell + booked ≤ units). Shafa Road sells 57 of its 60 units
-- online, so writing the active counts there would turn the site's «60» into «57» and BLOCK inventory edits; the
-- dashboard WARNS (never blocks) when «rooms to sell» passes the active units. No rate, inventory value, switch, price,
-- offer or booking is touched. Occupancy (capacity, extra beds) stays the website's: Nazeel's higher maximums are group
-- set-ups and are not imported.
--
-- The tables are never exposed: RLS on, no policy, no grant to anon / authenticated; the public site never reads them.

-- ───────────────────────────────────────────── 1. properties ─────────────────────────────────────────────
create table public.nazeel_properties (
  branch text primary key references public.branches (slug) on update cascade,
  property_code text not null unique check (property_code ~ '^P[0-9]{5}$'),
  nazeel_units smallint not null check (nazeel_units between 1 and 999),
  recorded_on date not null,
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now()
);
comment on table public.nazeel_properties is 'Per branch: the Nazeel property code and the number of units Nazeel holds, active or not (9 Dec 2026, Ahmed). Never read by the public site.';

-- ───────────────────────────────────────────── 2. units ─────────────────────────────────────────────
create table public.nazeel_units (
  branch text not null references public.nazeel_properties (branch) on update cascade,
  unit_no text not null check (unit_no ~ '^[0-9]{3,4}$'),
  nazeel_type_ar text not null check (char_length(nazeel_type_ar) between 2 and 80),
  room_type_id uuid,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (branch, unit_no),
  -- a unit is sold as a room type of its own branch, or not online at all (NULL)
  foreign key (room_type_id, branch) references public.room_types (id, branch)
);
create index nazeel_units_room_type on public.nazeel_units (room_type_id);
comment on table public.nazeel_units is 'One row per physical unit (9 Dec 2026, Ahmed): its Nazeel number and Nazeel type name, the website room type it is sold under (NULL = not sold online, reception only) and whether it is active in Nazeel. Totals are counted from these rows.';
comment on column public.nazeel_units.room_type_id is 'The website room type this unit is sold as; NULL = not sold online (reception only).';
comment on column public.nazeel_units.active is 'false = the unit is inactive in Nazeel (not in service).';

-- ───────────────────────────────────────────── 3. web products ─────────────────────────────────────────────
create table public.nazeel_web_products (
  product_code text primary key check (product_code ~ '^RGP[0-9]{7}$'),
  branch text not null references public.nazeel_properties (branch) on update cascade,
  name_ar text not null check (char_length(name_ar) between 2 and 80),
  room_type_id uuid,
  created_at timestamptz not null default now(),
  foreign key (room_type_id, branch) references public.room_types (id, branch)
);
comment on table public.nazeel_web_products is 'Nazeel web products (9 Dec 2026, Ahmed), kept for the later channel-manager mapping; room_type_id stays NULL until that mapping is decided.';

alter table public.nazeel_properties enable row level security;
alter table public.nazeel_units enable row level security;
alter table public.nazeel_web_products enable row level security;
revoke all on table public.nazeel_properties, public.nazeel_units, public.nazeel_web_products from anon, authenticated;

-- ───────────────────────────────────────────── the data (Ahmed, 9 Dec 2026) ─────────────────────────────────────────────
insert into public.nazeel_properties (branch, property_code, nazeel_units, recorded_on, note) values
  ('airport-road', 'P02992', 108, date '2026-12-09', 'Inactive in Nazeel: 606, 607 (106 active). Nazeel type «جناح عائلي 2 حمام (4 أشخاص)» has no units.'),
  ('shafa-road', 'P01676', 60, date '2026-12-09', 'All 60 active; 302, 404 and 409 are sold by reception only (not online).');

-- (branch, website room type slug or NULL, Nazeel type name, unit numbers)
with m (branch, slug, nazeel_type_ar, units) as (values
  ('airport-road', 'twin-room', 'غرفة مزدوجة', array['105','115','205','215','305','315','405','415','505','515']),
  ('airport-road', 'king-room', 'غرفة كنج', array['106','114','206','214','306','314','406','414','506','514','605','607']),
  ('airport-road', 'king-room', 'استوديو كنج', array['116','216','316','416','516']),
  ('airport-road', 'king-room', 'غرفة كنج مع إطلالة', array['602','603','604','608','609','610']),
  ('airport-road', 'one-bedroom-suite', 'غرفة وصالة', array['102','103','104','108','111','117','118','121','202','203','204','208','211','217','218','302','303','304','308','311','317','318','402','403','404','408','411','417','418','502','503','504','508','511','517','518','606']),
  ('airport-road', 'two-bedroom-suite', 'غرفتين وصالة', array['109','110','112','209','210','212','409','410','412','510']),
  ('airport-road', 'two-bedroom-suite', 'جناح بغرفتي نوم وصالة (٤ بالغين)', array['307','309','310','312','313','507','509','512','513']),
  ('airport-road', 'two-bedroom-suite', 'جناح تنفيذي', array['101','107','113','119','201','207','213','219','301','319','401','407','413','419','501','519','601','611']),
  ('airport-road', 'accessible-room', 'غرفة مزدوجة لذوي الاحتياجات الخاصة', array['120']),
  ('shafa-road', 'king-room', 'غرفة كنج', array['102','103','107','113','114','115','202','203','204','207','213','214','215','303','304','307','313','314','315','401','402']),
  ('shafa-road', 'accessible-room', 'غرفة كنج', array['104']),
  ('shafa-road', 'balcony-room', 'غرفة كنج مع إطلالة', array['403','405','406']),
  ('shafa-road', 'jacuzzi-studio', 'غرفة استوديو بجاكوزي', array['108','116','208','216','308','316']),
  ('shafa-road', 'one-bedroom-suite', 'غرفة وصالة', array['109','110','209','210','309','310','407','408']),
  ('shafa-road', 'two-bedroom-suite', 'غرفتين وصالة', array['105','106','111','112','205','206','211','212','305','306','311','312']),
  ('shafa-road', 'two-bedroom-jacuzzi-suite', 'جناح بجاكوزي', array['101','117','201','217','301','317']),
  ('shafa-road', null, 'غرفة مفردة', array['302']),
  ('shafa-road', null, 'استوديو تنفيذي', array['404']),
  ('shafa-road', null, 'غرفتين', array['409'])
)
insert into public.nazeel_units (branch, unit_no, nazeel_type_ar, room_type_id, active)
select m.branch, u.no, m.nazeel_type_ar, rt.id, not (m.branch = 'airport-road' and u.no in ('606', '607'))
  from m
  cross join lateral unnest(m.units) as u (no)
  left join public.room_types rt on rt.branch = m.branch and rt.slug = m.slug and not rt.is_test;

-- every mapped slug found its room type, and the counts are the ones Ahmed gave — or the migration stops
do $$
declare v_bad text;
begin
  select string_agg(format('%s %s: %s / %s', x.branch, x.slug, x.got, x.want), '; ') into v_bad
    from (values ('airport-road','twin-room',10,10),('airport-road','king-room',23,22),('airport-road','one-bedroom-suite',37,36),
                 ('airport-road','two-bedroom-suite',37,37),('airport-road','accessible-room',1,1),
                 ('shafa-road','king-room',21,21),('shafa-road','accessible-room',1,1),('shafa-road','balcony-room',3,3),
                 ('shafa-road','jacuzzi-studio',6,6),('shafa-road','one-bedroom-suite',8,8),('shafa-road','two-bedroom-suite',12,12),
                 ('shafa-road','two-bedroom-jacuzzi-suite',6,6)) as e (branch, slug, total, act)
    cross join lateral (select count(*) as got, count(*) filter (where u.active) as got_active
                          from public.nazeel_units u join public.room_types rt on rt.id = u.room_type_id
                         where rt.branch = e.branch and rt.slug = e.slug) c
    cross join lateral (select e.branch, e.slug, c.got || '+' || c.got_active as got, e.total || '+' || e.act as want) x
   where c.got <> e.total or c.got_active <> e.act;
  if v_bad is not null then raise exception 'nazeel_units counts: %', v_bad; end if;
  if (select count(*) from public.nazeel_units where branch = 'airport-road') <> 108
     or (select count(*) from public.nazeel_units where branch = 'airport-road' and active) <> 106
     or (select count(*) from public.nazeel_units where branch = 'shafa-road') <> 60
     or (select count(*) from public.nazeel_units where branch = 'shafa-road' and room_type_id is null) <> 3 then
    raise exception 'nazeel_units branch totals do not match 108 / 106 / 60 / 3';
  end if;
end $$;

insert into public.nazeel_web_products (product_code, branch, name_ar) values
  ('RGP0167601', 'shafa-road', 'غرفة وصالة'),
  ('RGP0167602', 'shafa-road', 'غرفتين وصالة'),
  ('RGP0167603', 'shafa-road', 'غرفة كينج'),
  ('RGP0167604', 'shafa-road', 'غرفة ديلوكس مزدوجة مع شرفة'),
  ('RGP0167605', 'shafa-road', 'غرفة ديلوكس عائلية جاكوزي'),
  ('RGP0167606', 'shafa-road', 'غرفة ذوي الهمم');

-- ───────────────────────────────────────────── 4. the reads ─────────────────────────────────────────────
-- the active physical units of one room type (NULL = no unit recorded for it) — for the coming channel work
create function internal.room_type_active_units(p_room_type uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select nullif(count(*) filter (where u.active), 0)::integer from public.nazeel_units u where u.room_type_id = p_room_type
$$;
revoke all on function internal.room_type_active_units(uuid) from public, anon, authenticated;

-- the dashboard (rates / inventory / rooms: view, branch scope): the branch's Nazeel property and, per room type, the
-- total and active physical units, the inactive unit numbers, the Nazeel type names and unit numbers; the units not sold
-- online and the web products. Information only — nothing here limits a save.
create function public.room_type_physical_units(p_branch text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not ((internal.can('rates', 'view') or internal.can('inventory', 'view') or internal.can('rooms', 'view')) and internal.can_branch(p_branch)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'branch', p_branch,
    'property_code', (select p.property_code from public.nazeel_properties p where p.branch = p_branch),
    'nazeel_units', (select p.nazeel_units from public.nazeel_properties p where p.branch = p_branch),
    'active_units', (select count(*) from public.nazeel_units u where u.branch = p_branch and u.active),
    'types', coalesce((
      select jsonb_agg(jsonb_build_object(
               'room_type_id', rt.id, 'slug', rt.slug,
               'total', t.total, 'active', t.active, 'inactive_units', t.inactive_units, 'nazeel_types', t.nazeel_types, 'units', t.units)
             order by rt.sort, rt.slug)
        from public.room_types rt
        cross join lateral (
          select count(*)::integer as total,
                 count(*) filter (where u.active)::integer as active,
                 coalesce(jsonb_agg(u.unit_no order by u.unit_no) filter (where not u.active), '[]'::jsonb) as inactive_units,
                 coalesce((select jsonb_agg(distinct x.nazeel_type_ar) from public.nazeel_units x where x.room_type_id = rt.id), '[]'::jsonb) as nazeel_types,
                 coalesce(jsonb_agg(u.unit_no order by u.unit_no), '[]'::jsonb) as units
            from public.nazeel_units u where u.room_type_id = rt.id) t
       where rt.branch = p_branch and rt.active and (not rt.is_test or internal.is_admin()) and t.total > 0), '[]'::jsonb),
    'not_online', coalesce((
      select jsonb_agg(jsonb_build_object('unit_no', u.unit_no, 'nazeel_type_ar', u.nazeel_type_ar, 'active', u.active) order by u.unit_no)
        from public.nazeel_units u where u.branch = p_branch and u.room_type_id is null), '[]'::jsonb),
    'web_products', coalesce((
      select jsonb_agg(jsonb_build_object('product_code', w.product_code, 'name_ar', w.name_ar, 'room_type_id', w.room_type_id) order by w.product_code)
        from public.nazeel_web_products w where w.branch = p_branch), '[]'::jsonb));
end;
$$;
revoke all on function public.room_type_physical_units(text) from public, anon;
grant execute on function public.room_type_physical_units(text) to authenticated;
comment on function public.room_type_physical_units(text) is 'The dashboard''s read of the Nazeel unit mapping (9 Dec 2026): per room type the total and active physical units. rates / inventory / rooms: view + branch scope. Never granted to anon.';
