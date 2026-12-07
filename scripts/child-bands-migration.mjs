// Writes supabase/migrations/20261207600000_child_bands.sql (Ahmed, 7 Dec 2026 — DECISIONS.md 2026-12-07 «Booking form:
// the new order and children by age band»). The booking form asks each child's AGE BAND (Settings → meal_child_tiers:
// one band per tier, then the adult price) instead of an exact age; quote_stay, meal_plans_quote and submit_booking
// accept the bands, and every caller that still sends exact ages (the WhatsApp assistant, an older page) works as before.
//
// The three public functions are copied from their latest definition (20261206500000_meal_plans.sql) and patched by
// exact replacements — each must match exactly once, so a later edit of the source makes this script fail loudly
// instead of writing a function that silently drops a change. Never re-run on an applied migration (CLAUDE.md §12).
//   node scripts/child-bands-migration.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const SRC = readFileSync('supabase/migrations/20261206500000_meal_plans.sql', 'utf8').replace(/\r\n/g, '\n');
const OUT = 'supabase/migrations/20261207600000_child_bands.sql';

function block(start) {
  const i = SRC.indexOf(start);
  if (i < 0 || SRC.indexOf(start, i + 1) >= 0) throw new Error(`not exactly one: ${start}`);
  const end = SRC.indexOf('\n$$;\n', i);
  if (end < 0) throw new Error(`no end: ${start}`);
  return SRC.slice(i, end + 5);
}
function patch(text, from, to, label) {
  const n = text.split(from).length - 1;
  if (n !== 1) throw new Error(`${label}: expected one match, found ${n}\n${from}`);
  return text.replace(from, () => to);
}

const BAND_CHECK =
  "\n     or (p_children_bands is not null and (cardinality(p_children_bands) > 20 or internal.child_band_ages(p_children_bands) is null))";

// ── quote_stay ──
let quote = block('create or replace function public.quote_stay(');
quote = patch(quote, 'create or replace function public.quote_stay(', 'create function public.quote_stay(', 'quote header');
quote = patch(quote, 'p_extra_beds integer default 0, p_breakfast text default null, p_promo_code text default null)',
  'p_extra_beds integer default 0, p_breakfast text default null, p_promo_code text default null,\n                                  p_children_bands integer[] default null)', 'quote signature');
quote = patch(quote, '  v_basic text;\nbegin', '  v_basic text;\n  -- the children by exact age, or by age band (7 Dec 2026): a band priced through the oldest age it covers\n  v_ages integer[] := coalesce(p_children_ages, internal.child_band_ages(p_children_bands));\nbegin', 'quote declare');
quote = patch(quote, "a not between 0 and 17))) then\n    return jsonb_build_object('ok', false, 'error', case",
  `a not between 0 and 17)))${BAND_CHECK} then\n    return jsonb_build_object('ok', false, 'error', case`, 'quote check');
quote = patch(quote, 'p_check_out, p_adults, p_children, p_children_ages, p_extra_beds, p_breakfast,', 'p_check_out, p_adults, p_children, v_ages, p_extra_beds, p_breakfast,', 'quote price');

// ── meal_plans_quote ──
let plans = block('create function public.meal_plans_quote(');
plans = patch(plans, 'p_children integer default 0, p_children_ages integer[] default null) returns jsonb',
  'p_children integer default 0, p_children_ages integer[] default null,\n                                        p_children_bands integer[] default null) returns jsonb', 'plans signature');
plans = patch(plans, '  v_plans jsonb;\nbegin', '  v_plans jsonb;\n  v_ages integer[] := coalesce(p_children_ages, internal.child_band_ages(p_children_bands));\nbegin', 'plans declare');
plans = patch(plans, "a is null or a not between 0 and 17))) then", `a is null or a not between 0 and 17)))${BAND_CHECK} then`, 'plans check');
plans = patch(plans, 'p_adults, p_children, p_children_ages, mp.code)', 'p_adults, p_children, v_ages, mp.code)', 'plans price');

// ── submit_booking ──
let submit = block('create or replace function public.submit_booking(p jsonb)');
submit = patch(submit, '  v_ages integer[];\n', '  v_ages integer[];\n  v_bands integer[];\n', 'submit declare');
submit = patch(submit, "  if coalesce(cardinality(v_ages), 0) <> v_children then v_ages := null; end if;\n",
  `  if coalesce(cardinality(v_ages), 0) <> v_children then v_ages := null; end if;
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
`, 'submit bands');
submit = patch(submit, 'adults, children, children_ages,\n    extra_beds,', 'adults, children, children_ages, children_bands,\n    extra_beds,', 'submit columns');
submit = patch(submit, '    v_adults, v_children_stored, v_ages, v_beds,', '    v_adults, v_children_stored, v_ages, v_bands, v_beds,', 'submit values');

const sql = `-- Children by age band (Ahmed, 7 Dec 2026 — DECISIONS.md 2026-12-07 «Booking form: the new order and children by age
-- band»). Generated by scripts/child-bands-migration.mjs from 20261206500000_meal_plans.sql — never edit after it is applied.
--
-- The booking form asks each child's age BAND instead of an exact age: the bands are Settings → meal_child_tiers in order
-- (today: up to 6 free, 7–12 half), then the adult price above the last tier (while that tier ends before 17). A band is an
-- index (0 = the first tier). It is priced through the OLDEST age it covers (the adult band: the last tier's max_age + 1),
-- which internal.meal_child_price maps back to the same tier — so a band prices exactly as any age inside it, through the
-- same settings, and nothing in the meal engine changes.
--   quote_stay / meal_plans_quote: p_children_bands (named, default null) beside p_children_ages; exact ages win.
--   submit_booking: p.children_bands; the ages it stands for go to children_ages (the staff confirm re-prices from them),
--     the bands themselves to reservations.children_bands (the dashboard shows them as ranges).
-- Callers that send exact ages — the WhatsApp assistant (hub_book_draft, the adapter), an older page — are unchanged: each
-- age is mapped to its band by the same tiers, as before.

-- ── 1. the stored bands ──
alter table public.reservations add column if not exists children_bands smallint[];
alter table public.reservations add constraint reservations_children_bands_check
  check (children_bands is null or (cardinality(children_bands) <= 20 and 0 <= all (children_bands) and 9 >= all (children_bands)));
comment on column public.reservations.children_bands is
  'The children''s age bands the booking form sent (7 Dec 2026): indexes into Settings → meal_child_tiers at booking time (pricing → meals → child_tiers), the last + 1 = the adult price; children_ages holds the oldest age of each band. NULL = exact ages, or none.';

-- ── 2. a band → the age it is priced as ──
-- NULL for a band the tiers do not have (or a NULL / negative one); an empty list stays empty
create function internal.child_band_ages(p_bands integer[]) returns integer[]
language plpgsql stable security definer set search_path = '' as $$
declare
  v_max integer[];
  v_n integer;
  v_last integer;
  v_out integer[] := '{}'::integer[];
  b integer;
begin
  if p_bands is null then return null; end if;
  select array_agg((t ->> 'max_age')::int order by (t ->> 'max_age')::int) into v_max from jsonb_array_elements(internal.meal_child_tiers()) t;
  v_n := coalesce(cardinality(v_max), 0);
  v_last := coalesce(v_max[v_n], -1);
  foreach b in array p_bands loop
    if b is null or b < 0 then return null; end if;
    if b < v_n then v_out := v_out || v_max[b + 1];
    elsif b = v_n and v_last < 17 then v_out := v_out || (v_last + 1);
    else return null;
    end if;
  end loop;
  return v_out;
end;
$$;
revoke execute on function internal.child_band_ages(integer[]) from public;

-- ── 3. quote_stay (one more named argument; every earlier call keeps working) ──
drop function public.quote_stay(text, text, date, date, integer, integer, integer[], integer, text, text);
${quote}
revoke execute on function public.quote_stay(text, text, date, date, integer, integer, integer[], integer, text, text, integer[]) from public;
grant execute on function public.quote_stay(text, text, date, date, integer, integer, integer[], integer, text, text, integer[]) to anon, authenticated, service_role;

-- ── 4. meal_plans_quote ──
drop function public.meal_plans_quote(text, date, date, integer, integer, integer[]);
${plans}
revoke execute on function public.meal_plans_quote(text, date, date, integer, integer, integer[], integer[]) from public;
grant execute on function public.meal_plans_quote(text, date, date, integer, integer, integer[], integer[]) to anon, authenticated, service_role;

-- ── 5. submit_booking (children_bands) ──
${submit}
notify pgrst, 'reload schema';
`;
writeFileSync(OUT, sql);
console.log(`wrote ${OUT} (${sql.split('\n').length} lines)`);
