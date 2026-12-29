// Guest Hub — the repair session of 29 Dec 2026 (Ahmed's brief — DECISIONS.md 2026-12-29 «Guest Hub: the repair session»): writes
// supabase/migrations/20261229100000_guest_hub_repair.sql from the LATEST definition of each function it replaces, with the edits
// below (each must match exactly once). Run ONCE before it is applied; after that it only checks that the file equals its output
// (an applied migration is never edited — CLAUDE.md §12).
//   node scripts/hub-repair29-migration.mjs [--force]
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';

export const OUT_PATH = 'supabase/migrations/20261229100000_guest_hub_repair.sql';
const DIR = new URL('../supabase/migrations/', import.meta.url);
const read = (f) => readFileSync(new URL(f, DIR), 'utf8').replace(/\r\n/g, '\n');

/** the latest definition of a function before this migration, as «create or replace» */
function latest(name) {
  const files = readdirSync(DIR).filter((f) => f.endsWith('.sql') && f < '20261229100000').sort().reverse();
  for (const f of files) {
    const s = read(f);
    const re = new RegExp(`create (?:or replace )?function ${name.replace('.', '\\.')}\\(`, 'g');
    let at = -1;
    for (const m of s.matchAll(re)) at = m.index;
    if (at < 0) continue;
    const end = s.indexOf('\n$$;', at);
    if (end < 0) throw new Error(`${name}: end not found in ${f}`);
    return s.slice(at, end + 4).replace(/^create function/, 'create or replace function');
  }
  throw new Error(`${name}: not found`);
}
function edit(src, pairs) {
  let s = src;
  for (const [a, b] of pairs) {
    if (s.split(a).length !== 2) throw new Error(`edit: ${s.split(a).length - 1} matches of «${a.slice(0, 80)}»`);
    s = s.replace(a, () => b);
  }
  return s;
}

export function migration() {
  const inbound = edit(latest('public.hub_ingest_inbound'), [
    ["  v_name text := nullif(left(btrim(regexp_replace(coalesce(p ->> 'profile_name', ''), '[[:cntrl:]]', ' ', 'g')), 120), '');\nbegin",
      "  v_name text := nullif(left(btrim(regexp_replace(coalesce(p ->> 'profile_name', ''), '[[:cntrl:]]', ' ', 'g')), 120), '');\n  -- 29 Dec 2026: the guest edited or deleted an earlier message (or a WhatsApp system notice) — recorded, nobody waits for it\n  v_control boolean := internal.hub_control_event(v_kind, p -> 'payload');\nbegin"],
    ['     set last_guest_at = greatest(coalesce(last_guest_at, v_at), v_at),\n         window_expires_at = greatest(coalesce(window_expires_at, v_at + interval \'24 hours\'), v_at + interval \'24 hours\'),',
      '     set last_guest_at = case when v_control then last_guest_at else greatest(coalesce(last_guest_at, v_at), v_at) end,\n         -- (an edit or a deletion opens no 24-hour window)\n         window_expires_at = case when v_control then window_expires_at else greatest(coalesce(window_expires_at, v_at + interval \'24 hours\'), v_at + interval \'24 hours\') end,'],
    ['waiting_since = case when v_late then waiting_since else', 'waiting_since = case when v_late or v_control then waiting_since else'],
  ]);
  const queue = edit(latest('public.hub_turn_queue'), [
    ["    return jsonb_build_object('queued', false, 'reason', 'late');\n  end if;\n", `    return jsonb_build_object('queued', false, 'reason', 'late');
  end if;
  -- 29 Dec 2026 (Ahmed): an edit, a deletion or a system notice — recorded, no turn: nothing is sent for it
  if exists (select 1 from public.hub_messages m where m.id = p_message and internal.hub_control_event(m.kind, m.payload)) then
    return jsonb_build_object('queued', false, 'reason', 'control');
  end if;
`],
  ]);
  const open = edit(latest('internal.hub_open_items'), [["     and not (g.payload ? 'unsent_at')\n", "     and not (g.payload ? 'unsent_at')\n     and not internal.hub_control_event(g.kind, g.payload)\n"]]);
  const late = edit(latest('internal.hub_late_ask'), [["and not (g.payload ? 'unsent_at')", "and not internal.hub_control_event(g.kind, g.payload) and not (g.payload ? 'unsent_at')"]]);
  const finish = edit(latest('public.hub_card_job_finish'), [
    ["p #>> '{decision,kind}' in ('price', 'contradiction')", "p #>> '{decision,kind}' in ('price', 'contradiction', 'policy', 'one_off')"],
    ["'conflicts', coalesce(p #> '{decision,conflicts}', '[]'::jsonb)) end;", "'conflicts', coalesce(p #> '{decision,conflicts}', '[]'::jsonb))\n                                || case when p #>> '{decision,note}' ~ '^[a-z_]{2,40}$' then jsonb_build_object('note', p #>> '{decision,note}') else '{}'::jsonb end end;"],
  ]);
  const decisions = edit(latest('public.hub_decisions_list'), [["'kind', j.decision ->> 'kind', 'at'", "'kind', j.decision ->> 'kind', 'note', j.decision ->> 'note', 'at'"]]);
  const unanswered = edit(latest('public.hub_unanswered_list'), [["jsonb_build_object('kind', j.decision ->> 'kind', 'at'", "jsonb_build_object('kind', j.decision ->> 'kind', 'note', j.decision ->> 'note', 'at'"]]);
  return `-- Guest Hub — the repair session (Ahmed's brief of 29 Dec 2026 — DECISIONS.md 2026-12-29 «Guest Hub: the repair session»).
-- Generated by scripts/hub-repair29-migration.mjs from the latest definition of each function below; never edited once applied
-- (CLAUDE.md §12). Functions only: no table, row, switch, mode, licence or price changes.
--   1. a guest's edit or deletion of an earlier message, and WhatsApp's system notices, reach us as messages the hub cannot
--      open. They are recorded; they start no assistant turn, open no 24-hour window and leave nobody waiting (before: the guest
--      who corrected a typing mistake was told that the message could not be opened);
--   2. «التعلّم»: a staff reply that says otherwise than the approved policies, or settles one guest's case, is not learned — it
--      waits in «يحتاج قرارك» with its reason (kinds policy and one_off, the policy named in note).

-- ───────────── 1. an edit, a deletion or a system notice ─────────────
create or replace function internal.hub_control_event(p_kind text, p_payload jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_kind = 'unsupported' and p_payload ->> 'type' in ('revoke', 'edit', 'system'), false)
$$;
revoke all on function internal.hub_control_event(text, jsonb) from public, anon, authenticated;

${inbound}

${queue}

${open}

${late}

-- ───────────── 2. what a staff reply never teaches by itself ─────────────
${finish}

${decisions}

${unanswered}
`;
}

if (process.argv[1]?.endsWith('hub-repair29-migration.mjs')) {
  const OUT = new URL(`../${OUT_PATH}`, import.meta.url);
  const sql = migration();
  if (existsSync(OUT) && !process.argv.includes('--force')) {
    if (readFileSync(OUT, 'utf8').replace(/\r\n/g, '\n') !== sql) {
      console.error(`✗ ${OUT_PATH} differs from its generator`);
      process.exit(1);
    }
    console.log(`✓ ${OUT_PATH} = its generator`);
  } else {
    writeFileSync(OUT, sql, 'utf8');
    console.log(`✓ wrote ${OUT_PATH}`);
  }
}
