// Guest Hub — Malay and Indonesian guests (Ahmed, 24 Dec 2026; DECISIONS.md 2026-12-24 «Malay and Indonesian guests»): writes
// supabase/migrations/20261224800000_guest_hub_extra_languages.sql. Run ONCE before it is applied; after that it only checks
// that the file equals its output (CLAUDE.md §12 — an applied migration is never edited).
//   node scripts/hub-extra-languages-migration.mjs [--check]
//
//   1. The switch hub_extra_languages («اللغات الإضافية (ماليزي وإندونيسي)»), OFF. Turning it on needs its gates
//      (internal.hub_switch_gates → hub_not_ready): the last lab run holding every active item tagged msid passed, and the
//      system admin; turning it off needs nothing.
//   2. hub_conversations.guest_language (ms | id, beside language = 'en') and hub_comments.guest_language (beside 'other'); internal.hub_guest_lang picks the text's language of
//      the follow-ups, the alternatives offer and the deletion line — ar / en exactly as before while the switch is off.
//   3. The claim, the lab's and the comment's contexts hand the engine the switch; the finish stores the language it found.
//   4. The lab: the ms / id / ur items (tests/hub-bank/conversations-msid.jsonl). While the switch is off a failing one never
//      blocks a unit's mode (internal.hub_unit_lab) — it blocks the switch.
// No unit mode, licence, audience or switch changes; no guest row is written; no phone number in this file.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fnFrom } from './hub-team-migration.mjs';

export const OUT_PATH = 'supabase/migrations/20261224800000_guest_hub_extra_languages.sql';
const VERSION = '20261224800000';
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
export const ITEMS = () => read('tests/hub-bank/conversations-msid.jsonl').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l)).filter((x) => !x._header);
function edit(fn, name, from, to, times = 1) {
  const n = fn.split(from).length - 1;
  if (n !== times) throw new Error(`${name}: an edit matched ${n} times (expected ${times}) — ${from.slice(0, 90)}`);
  return fn.split(from).join(to);
}
function latest(name) {
  const files = readdirSync(new URL('../supabase/migrations/', import.meta.url)).filter((f) => f.endsWith('.sql') && f < VERSION).sort();
  const re = new RegExp(`create (or replace )?function ${name.replace('.', '\\.')}\\(`);
  for (let i = files.length - 1; i >= 0; i--) if (re.test(read(`supabase/migrations/${files[i]}`))) return fnFrom(`supabase/migrations/${files[i]}`, name);
  throw new Error(`${name}: not found`);
}
const ON = `internal.hub_setting_bool('hub_extra_languages')`;
const TAG = '$msid$';
const q = (v) => {
  const s = JSON.stringify(v);
  if (s.includes(TAG)) throw new Error('dollar tag');
  return `${TAG}${s}${TAG}`;
};

function settings() {
  const k = edit(latest('internal.hub_setting_keys'), 'hub_setting_keys', `'hub_ad_attribution', 'hub_multi_room']`, `'hub_ad_attribution', 'hub_multi_room', 'hub_extra_languages']`);
  const c = edit(latest('internal.hub_setting_check'), 'hub_setting_check', `    when 'hub_assistant_on', 'hub_inbox_on', 'hub_summary_money' then`, `    when 'hub_assistant_on', 'hub_inbox_on', 'hub_summary_money', 'hub_extra_languages' then`);
  const g = edit(latest('internal.hub_switch_gates'), 'hub_switch_gates', `    -- the morning summary carries no money lines (Ahmed, 13 Nov 2026)`,
    `    -- Ahmed, 24 Dec 2026: Malay and Indonesian — the last lab run with their cases passed, and the system admin
    when 'hub_extra_languages' then
      (case when internal.hub_extra_languages_gate() then '[]'::jsonb else '["extra_lab"]'::jsonb end)
      || (case when internal.is_system_admin() then '[]'::jsonb else '["system_admin"]'::jsonb end)
    -- the morning summary carries no money lines (Ahmed, 13 Nov 2026)`);
  const o = edit(latest('public.hub_assistant_overview'), 'hub_assistant_overview', `'hub_inbox_on', internal.hub_switch_gates('hub_inbox_on')),`,
    `'hub_inbox_on', internal.hub_switch_gates('hub_inbox_on'),\n                                        'hub_extra_languages', internal.hub_switch_gates('hub_extra_languages')),`);
  return `-- ── 1. the switch, OFF, and its gate ──
-- the last finished full lab run that holds an active item tagged msid: it holds every one of them, each passed, and the run
-- itself passed
create or replace function internal.hub_extra_languages_gate() returns boolean
language sql stable security definer set search_path = '' as $$
  with items as (select i.id from public.hub_test_items i where 'msid' = any (i.tags) and i.status = 'active' and not i.is_test),
       run as (select r.id, r.verdict from public.hub_eval_runs r
                where r.status = 'done' and r.trigger in ('manual', 'baseline') and not r.is_test
                  and exists (select 1 from public.hub_eval_results x join items i on i.id = x.item_id where x.run_id = r.id)
                order by r.finished_at desc nulls last limit 1)
  select exists (select 1 from items) and exists (select 1 from run where run.verdict = 'pass')
     and not exists (select 1 from items i where not exists (
           select 1 from public.hub_eval_results x where x.run_id = (select run.id from run) and x.item_id = i.id and x.config = 'live' and x.status = 'pass'))
$$;
revoke execute on function internal.hub_extra_languages_gate() from public, anon, authenticated;

${g}

${k}

${c}

insert into public.settings (key, value) values ('hub_extra_languages', 'false'::jsonb) on conflict (key) do nothing;

${o}

-- the functions' own read (a deletion request in Malay / Indonesian — before any assistant turn)
create or replace function public.hub_extra_languages_on() returns boolean
language sql stable security definer set search_path = '' as $$
  select ${ON}
$$;
revoke execute on function public.hub_extra_languages_on() from public, anon, authenticated;
grant execute on function public.hub_extra_languages_on() to service_role;`;
}

function language() {
  const base = `(case when c.language = 'en' then 'en' else 'ar' end)`;
  let f = latest('public.hub_followups_claim');
  f = edit(f, 'hub_followups_claim', `p_text -> 'cards' ->> ${base}`, `p_text -> 'cards' ->> internal.hub_guest_lang(c, null)`);
  f = edit(f, 'hub_followups_claim', `p_text -> 'package' ->> ${base}, p_text ->> ${base}`, `p_text -> 'package' ->> internal.hub_guest_lang(c, null), p_text ->> ${base}`);
  const a = edit(latest('public.hub_alt_offers_claim'), 'hub_alt_offers_claim', `v_lang := case when coalesce(c.language, o.locale) = 'en' then 'en' else 'ar' end;`, `v_lang := internal.hub_guest_lang(c, o.locale);`);
  const done = edit(latest('public.hub_comment_done'), 'hub_comment_done', `language = coalesce(p ->> 'language', language),`,
    `language = coalesce(p ->> 'language', language), guest_language = coalesce(case when p ->> 'guest_language' in ('ms', 'id') then p ->> 'guest_language' end, guest_language),`);
  let d = latest('public.hub_data_delete');
  d = edit(d, 'hub_data_delete', `v_body := nullif(btrim(coalesce(p_done_text ->> v_lang, '')), '');`, `v_body := nullif(btrim(coalesce(p_done_text ->> internal.hub_guest_lang(c, g.language), p_done_text ->> v_lang, '')), '');`);
  return `-- ── 2. the conversation's language beside ar / en ──
alter table public.hub_conversations add column if not exists guest_language text check (guest_language is null or guest_language in ('ms', 'id'));
comment on column public.hub_conversations.guest_language is 'Malay (ms) or Indonesian (id) — the guest''s language while hub_extra_languages is on (24 Dec 2026); language stays en beside it. Null = Arabic or English.';

-- the language a fixed line of ours is sent in: ms / id only while the switch is on, else en / ar as before
create or replace function internal.hub_guest_lang(c public.hub_conversations, p_fallback text) returns text
language sql stable security definer set search_path = '' as $$
  select case when c.guest_language in ('ms', 'id') and ${ON} then c.guest_language
              when coalesce(c.language, p_fallback) = 'en' then 'en' else 'ar' end
$$;
revoke execute on function internal.hub_guest_lang(public.hub_conversations, text) from public, anon, authenticated;

${f}

${a}

${d}

-- a comment answered in Malay / Indonesian: its language beside «other» (the public replies rotate per language)
alter table public.hub_comments add column if not exists guest_language text check (guest_language is null or guest_language in ('ms', 'id'));
comment on column public.hub_comments.guest_language is 'Malay (ms) or Indonesian (id): the comment was answered in it (24 Dec 2026); language stays other beside it.';

${done}`;
}

function contexts() {
  let c = latest('public.hub_turn_claim');
  c = edit(c, 'hub_turn_claim', `      'language', coalesce(c.language, g.language), 'window_expires_at'`, `      'language', coalesce(c.language, g.language), 'guest_language', case when ${ON} then c.guest_language end, 'window_expires_at'`);
  c = edit(c, 'hub_turn_claim', `'multi_room', coalesce((select (s.value #>> '{}')::boolean from public.settings s where s.key = 'hub_multi_room'), false)),`,
    `'multi_room', coalesce((select (s.value #>> '{}')::boolean from public.settings s where s.key = 'hub_multi_room'), false),
      -- 24 Dec 2026: Malay and Indonesian guests (Ahmed's switch, OFF until the translations are approved and the lab passes)
      'extra_languages', ${ON}),`);
  const f = edit(latest('public.hub_turn_finish'), 'hub_turn_finish', `         language = coalesce(case when p ->> 'language' in ('ar', 'en') then p ->> 'language' end, language),`,
    `         language = coalesce(case when p ->> 'language' in ('ar', 'en') then p ->> 'language' end, language),
         -- 24 Dec 2026: sent only while hub_extra_languages is on (null = the guest writes Arabic or English again)
         guest_language = case when p ? 'guest_language' then case when p ->> 'guest_language' in ('ms', 'id') then p ->> 'guest_language' end else guest_language end,`);
  const e = edit(latest('public.hub_eval_context'), 'hub_eval_context', `    'settings', jsonb_build_object(\n`, `    'settings', jsonb_build_object(\n      'extra_languages', ${ON},\n`);
  const a = edit(latest('public.hub_assist_context'), 'hub_assist_context', `    'language', coalesce(c.language, 'ar'),`, `    'language', coalesce(c.language, 'ar'), 'guest_language', case when ${ON} then c.guest_language end,`);
  const t = edit(latest('public.hub_thread'), 'hub_thread', `      'language', coalesce(c.language, g.language), 'window_expires_at', c.window_expires_at,`, `      'language', coalesce(c.language, g.language), 'guest_language', c.guest_language, 'window_expires_at', c.window_expires_at,`);
  let m = latest('public.hub_comment_claim');
  m = edit(m, 'hub_comment_claim', `select y.class, y.language, count(*) n from public.hub_comments y`, `select y.class, coalesce(y.guest_language, y.language) as language, count(*) n from public.hub_comments y`);
  m = edit(m, 'hub_comment_claim', `group by y.class, y.language) x)`, `group by y.class, coalesce(y.guest_language, y.language)) x)`);
  m = edit(m, 'hub_comment_claim', `    'budget', internal.hub_budget_state(),`, `    'budget', internal.hub_budget_state(),\n    'extra_languages', ${ON},`);
  return `-- ── 3. the engine's contexts ──
${c}

${f}

${e}

${a}

${t}

${m}`;
}

function lab() {
  const items = ITEMS().map((x) => ({ key: x.id, unit: x.unit, language: x.language, messages: x.messages, context: x.context, expect: x.expect, note: x.note, tags: x.tags }));
  const u = edit(latest('internal.hub_unit_lab'), 'hub_unit_lab', `r.status in ('fail', 'error') and i.known_gap_at is null and i.status = 'active'),`,
    `r.status in ('fail', 'error') and i.known_gap_at is null and i.status = 'active'
                      -- 24 Dec 2026: while Malay / Indonesian is off for guests its cases block their own switch only
                      and (not ('msid' = any (i.tags)) or ${ON})),`);
  return `-- ── 4. the lab ──
${u}

insert into public.hub_test_items (key, unit_key, language, messages, context, expect, note, tags, added_from, sort)
select e ->> 'key', e ->> 'unit', e ->> 'language', e -> 'messages', e -> 'context', e -> 'expect', e ->> 'note',
       array(select jsonb_array_elements_text(e -> 'tags')), 'seed', (select coalesce(max(sort), 0) from public.hub_test_items) + o::integer
  from jsonb_array_elements(${q(items)}::jsonb) with ordinality x(e, o)
on conflict (key) do nothing;

do $chk$
begin
  if (select count(*) from public.hub_test_items where 'msid' = any (tags) and status = 'active') <> ${items.length} then
    raise exception 'guest_hub_extra_languages: the ${items.length} lab items are not all there';
  end if;
  if (select value from public.settings where key = 'hub_extra_languages') is distinct from 'false'::jsonb then
    raise exception 'guest_hub_extra_languages: the switch is not OFF';
  end if;
end
$chk$;`;
}

export function migration() {
  return `-- Guest Hub — Malay and Indonesian guests (Ahmed, 24 Dec 2026 — DECISIONS.md 2026-12-24 «Malay and Indonesian guests»). Generated by
-- scripts/hub-extra-languages-migration.mjs — never edited once applied (CLAUDE.md §12).
--   1. hub_extra_languages («اللغات الإضافية (ماليزي وإندونيسي)») — OFF; on only by the system admin after the last lab run with the
--      ms / id cases passed (internal.hub_extra_languages_gate).
--   2. hub_conversations.guest_language and internal.hub_guest_lang (the language of our fixed lines; ar / en while off).
--   3. The claim, the finish, the lab's, the suggestions' and the comments' contexts.
--   4. The lab items tagged msid; while the switch is off they never block a unit's mode.
-- No unit mode, licence, audience or switch changes; no guest, booking or conversation row is written.

${settings()}

${language()}

${contexts()}

${lab()}
`;
}

if (process.argv[1]?.endsWith('hub-extra-languages-migration.mjs')) {
  const out = new URL(`../${OUT_PATH}`, import.meta.url);
  const sql = migration();
  if (process.argv.includes('--check') || (existsSync(out) && !process.argv.includes('--force'))) {
    const same = existsSync(out) && read(OUT_PATH) === sql;
    console.log(same ? `✓ ${OUT_PATH} = the generator` : `✗ ${OUT_PATH} differs from the generator`);
    process.exit(same ? 0 : 1);
  }
  writeFileSync(out, sql, 'utf8');
  console.log(`✓ wrote ${OUT_PATH} (${sql.length} characters)`);
}
