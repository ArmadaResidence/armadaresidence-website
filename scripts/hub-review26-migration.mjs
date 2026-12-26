// Guest Hub — the conversation review of 26 Dec 2026 (Ahmed's brief and its addendum — DECISIONS.md 2026-12-26 «Guest Hub: the
// conversation review of 26 Dec»): writes supabase/migrations/20261226100000_guest_hub_review26.sql. Run ONCE before it is applied;
// after that it only checks that the file equals its output (CLAUDE.md §12 — an applied migration is never edited).
//   node scripts/hub-review26-migration.mjs [--check | --force]
//   1. The knowledge cards: the packages go on and their price follows the occasion's date; the properties are in Taif (Ahmed's
//      sentence); a learned «fixed price» card archived; the Shafa Road classification only for its branch.
//   2. An automatic phone message is no takeover: a Nazeel link (contract, invoice), the number's greeting arriving as a type we
//      cannot open or slightly different, within seconds of the guest's first message.
//   3. «عودة المساعد»: 30 minutes for both branches (was 15, capped at 15); the hourly line; the staff names for the engine.
//   4. The inbox's language filter: Malay and Indonesian.
//   5. The website's breakfast price: site_fees also gives the next dated price of «الوجبات والخطط» (a validity on the pages).
//   6. The lab items (tests/hub-bank/conversations-review26.jsonl) and the simulated minutes of three older ones.
// No unit mode, licence, audience or switch changes; no guest, booking or conversation row is written; no phone number here.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fnFrom } from './hub-team-migration.mjs';

export const OUT_PATH = 'supabase/migrations/20261226100000_guest_hub_review26.sql';
const VERSION = '20261226100000';
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
export const ITEMS = () => read('tests/hub-bank/conversations-review26.jsonl').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l)).filter((x) => !x._header);
export const WAITS = () => JSON.parse(read('tests/hub-bank/review26-2026-12-26.json')).items;
function edit(fn, from, to) {
  const n = fn.split(from).length - 1;
  if (n !== 1) throw new Error(`an edit matched ${n} times — ${from.slice(0, 90)}`);
  return fn.split(from).join(to);
}
function latest(name) {
  const files = readdirSync(new URL('../supabase/migrations/', import.meta.url)).filter((f) => f.endsWith('.sql') && f < VERSION).sort();
  const re = new RegExp(`create (or replace )?function ${name.replace('.', '\\.')}\\(`);
  for (let i = files.length - 1; i >= 0; i--) if (re.test(read(`supabase/migrations/${files[i]}`))) return fnFrom(`supabase/migrations/${files[i]}`, name).replace(/^create function/, 'create or replace function');
  throw new Error(`${name}: not found`);
}
const TAG = '$r26$';
const q = (v) => {
  const s = JSON.stringify(v);
  if (s.includes(TAG)) throw new Error('dollar tag');
  return `${TAG}${s}${TAG}`;
};

const claim = () => {
  let f = latest('public.hub_turn_claim');
  f = edit(f, `    'handoff', case when c.state = 'human' and c.owner_kind is null then jsonb_build_object(
                 'notice_open', exists (`, `    -- Ahmed, 26 Dec 2026: every state with the team — 'ack_due' = no «ما زال طلبك…» / «أضفنا ذلك…» in the last hour
    'handoff', case when c.state = 'human' then jsonb_build_object(
                 'ack_due', not exists (select 1 from public.hub_messages m where m.conversation_id = c.id and m.author = 'assistant' and m.direction = 'out'
                                          and m.created_at > now() - interval '1 hour' and m.status not in ('failed', 'rejected', 'superseded')
                                          and coalesce((m.payload ->> 'waiting_ack')::boolean, false)),
                 'notice_open', c.owner_kind is null and exists (`);
  f = edit(f, `                 'waiting_line_due', coalesce(`, `                 'waiting_line_due', c.owner_kind is null and coalesce(`);
  f = edit(f, `    -- H10 (5fb7aac4): a staff or phone message of the last 3 hours`, `    -- Ahmed, 26 Dec 2026: the first names of the branch's team, the daily report's recipients and the staff member who holds the
    -- conversation — a guest who writes to one of them by name is the team's (read by code only, never handed to a model)
    'staff_names', (select coalesce(jsonb_agg(distinct n.x), '[]') from (
                      select split_part(btrim(s.name), ' ', 1) as x from public.hub_staff_slots s where s.active and (u.branch_slug is null or s.branch_slug = u.branch_slug)
                      union all select split_part(btrim(r.name), ' ', 1) from public.hub_report_recipients r where r.active
                      union all select split_part(btrim(coalesce(o.full_name, '')), ' ', 1) from public.staff o where o.user_id = c.owner_staff_id) n where n.x <> ''),
    -- H10 (5fb7aac4): a staff or phone message of the last 3 hours`);
  return f;
};

const echo = () => {
  let f = latest('public.hub_ingest_echo');
  f = edit(f, `  v_auto := v_kind = 'text' and exists (select 1 from public.hub_phone_auto_texts a where a.channel_id = ch.id and a.body = internal.hub_auto_text(p ->> 'body'));`,
    `  v_auto := v_kind = 'text' and exists (select 1 from public.hub_phone_auto_texts a where a.channel_id = ch.id and a.body = internal.hub_auto_text(p ->> 'body'));
  -- Ahmed, 26 Dec 2026: a Nazeel link (the contract to sign, the invoice) is sent by Nazeel's button, never a reply to the guest
  v_auto := v_auto or coalesce(p ->> 'body', '') ~* 'https?://([a-z0-9-]+\\.)*nazeel\\.net(/|\\s|$)';`);
  f = edit(f, `  c := internal.hub_conversation_for(ch, g.id, v_test, null);`, `  c := internal.hub_conversation_for(ch, g.id, v_test, null);
  -- Ahmed, 26 Dec 2026 (c3972d3c): the number's own greeting reaches us one second after the guest's first message as a type
  -- YCloud cannot open, or with a small difference from the saved text — within 15 seconds of the first message of this
  -- conversation, before anyone of the team wrote, on a number whose greeting is saved: automatic, never a takeover
  if not v_auto and exists (select 1 from public.hub_phone_auto_texts a where a.channel_id = ch.id)
     and ((v_kind = 'unsupported' and nullif(btrim(coalesce(p ->> 'body', '')), '') is null)
          or (v_kind = 'text' and length(internal.hub_auto_key(p ->> 'body')) >= 40
              and exists (select 1 from public.hub_phone_auto_texts a where a.channel_id = ch.id and left(internal.hub_auto_key(a.body), 40) = left(internal.hub_auto_key(p ->> 'body'), 40))))
     and not exists (select 1 from public.hub_messages m where m.conversation_id = c.id and m.direction = 'in' and m.sent_at < v_at - interval '15 seconds')
     and not exists (select 1 from public.hub_messages m where m.conversation_id = c.id and m.direction = 'out' and m.author in ('staff', 'phone')) then
    v_auto := true;
  end if;`);
  return f;
};

const inbox = () => edit(latest('public.hub_inbox_list'), `       and (nullif(p ->> 'language', '') is null or coalesce(c.language, g.language) = p ->> 'language')`,
  `       -- Ahmed, 26 Dec 2026: Malay and Indonesian guests (guest_language beside language = 'en') have their own choice
       and (nullif(p ->> 'language', '') is null
            or (p ->> 'language' in ('ms', 'id') and c.guest_language = p ->> 'language')
            or (p ->> 'language' not in ('ms', 'id') and c.guest_language is null and coalesce(c.language, g.language) = p ->> 'language'))`);

const fees = () => edit(latest('public.site_fees'), `    'breakfast_child_tiers', s.bf -> 'child_tiers',`, `    'breakfast_child_tiers', s.bf -> 'child_tiers',
    -- Ahmed, 26 Dec 2026: the next dated breakfast price (null while none is set)
    'breakfast_next', (select jsonb_build_object('from', n.d, 'adult', f.j -> 'adult', 'child_tiers', f.j -> 'child_tiers')
                         from (select min(mp.effective_from) as d from public.meal_prices mp where mp.branch = 'airport-road' and mp.meal = 'breakfast' and mp.effective_from > internal.riyadh_today()) n
                         cross join lateral (select internal.breakfast_fees(null, n.d) as j) f where n.d is not null),`);

function lab() {
  const list = ITEMS().map((x) => ({ key: x.id, unit: x.unit, language: x.language, messages: x.messages, context: x.context ?? {}, packages: !!x.offers, expect: x.expect, note: x.note, tags: x.tags }));
  const waits = Object.entries(WAITS());
  return `-- ── 6. the lab items (synthetic texts); the offers of an item are the bank's own (context.offers), never the live ones ──
do $do$
declare
  v_sort integer := coalesce((select max(sort) from public.hub_test_items), 0) + 1;
  v_offer jsonb := (select context -> 'offers' from public.hub_test_items where key = 's14-20');
begin
  if v_offer is null then raise exception 'guest_hub_review26: the bank''s packages offer (s14-20) is not there'; end if;
  insert into public.hub_test_items (key, unit_key, language, messages, context, expect, note, tags, added_from, sort)
  select e ->> 'key', e ->> 'unit', e ->> 'language', e -> 'messages',
         (e -> 'context') || case when (e ->> 'packages')::boolean then jsonb_build_object('offers', v_offer) else '{}'::jsonb end,
         e -> 'expect', e ->> 'note', array(select jsonb_array_elements_text(e -> 'tags')), 'seed', v_sort + (o - 1)::integer
    from jsonb_array_elements(${q(list)}::jsonb) with ordinality x(e, o)
  on conflict (key) do nothing;
end
$do$;

-- the simulated minutes of three older items (30 minutes for the assistant's return, one line an hour); no expectation changes
${waits.map(([k, x]) => `update public.hub_test_items set messages = ${q(x.messages)}::jsonb, updated_at = now()\n where key = '${k}' and messages = ${q(x.was)}::jsonb;`).join('\n')}

do $chk$
declare
  n integer;
begin
  select count(*) into n from public.hub_test_items where key in (${list.map((x) => `'${x.key}'`).join(', ')}) and 'r26' = any (tags);
  if n <> ${list.length} then raise exception 'guest_hub_review26: % of ${list.length} lab items', n; end if;
  select count(*) into n from public.hub_test_items where ${waits.map(([k, x]) => `(key = '${k}' and messages = ${q(x.messages)}::jsonb)`).join(' or ')};
  if n <> ${waits.length} then raise exception 'guest_hub_review26: % of ${waits.length} items with the new minutes', n; end if;
  if exists (select 1 from public.hub_team_branches where resume_minutes = 15) then raise exception 'guest_hub_review26: a branch still at 15 minutes'; end if;
end
$chk$;`;
}

const CARDS = `-- ── 1. the knowledge cards ──
-- the packages go on after the offer's last day; the price follows the occasion's date (the prices themselves come from the offer
-- and from «أسعار الخدمات», never from a card)
update public.hub_knowledge_cards
   set text_ar = 'لا تشمل باقات العرسان والمناسبات جاكوزي. الجاكوزي في فرع طريق الشفا في نوعي الغرف «استديو بجاكوزي» و«جناح بغرفتي نوم وجاكوزي»، ويُحجز كغرفة منفصلة عن الباقة. والباقات مستمرة، وسعرها بحسب تاريخ المناسبة.',
       text_en = 'The wedding and celebration packages do not include a jacuzzi. The jacuzzi is at our Shafa Road branch, in the Studio with Jacuzzi and the Two-Bedroom Suite with Jacuzzi, booked as a room separately from the package. The packages continue, and their price follows the date of the occasion.',
       source = 'أحمد — 26 ديسمبر 2026', source_date = date '2026-12-26', verified_at = now()
 where key = 'k-packages-no-jacuzzi' and status = 'published';
-- «ليس لدينا فرع في الرياض» → where the properties are (Ahmed's sentence, 26 Dec 2026); no date, no promise
update public.hub_knowledge_cards
   set title_ar = 'فروعنا حاليًا في الطائف', title_en = 'Our properties are currently in Taif',
       text_ar = 'فروعنا حاليًا في الطائف: طريق المطار وطريق الشفا.',
       text_en = 'Our properties are currently in Taif: Airport Road and Shafa Road.',
       source = 'أحمد — 26 ديسمبر 2026', source_date = date '2026-12-26', verified_at = now()
 where key = 'k-branches-taif-only' and status = 'published';
update public.hub_knowledge_cards k set live = internal.hub_card_snapshot(k), published_at = now()
 where k.key in ('k-packages-no-jacuzzi', 'k-branches-taif-only') and k.status = 'published';
-- learned from a staff reply (4 Dec 2026): «سعر تنسيق الغرفة ثابت» contradicts the prices by date — archived (it can be restored)
update public.hub_knowledge_cards set status = 'archived', archived_at = now()
 where key = 'k-91793c0222' and status = 'published';
-- the official classification of Shafa Road: only on its number, or when the guest asks about Shafa Road (= retrieval.ts → BRANCH_ONLY)
create or replace function internal.hub_branch_only_cards() returns text[]
language sql immutable set search_path = '' as $$ select array['k-cafe-menu', 'k-cafe-phone', 'k-cafe-breakfast-menu', 'k-shafa-classification'] $$;`;

const TEAM = `-- ── 3. the assistant's return: 30 minutes without a human reply (Ahmed, 26 Dec 2026; it was 15 for both branches) ──
create or replace function internal.hub_resume_minutes(p_branch text) returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce((select t.resume_minutes from public.hub_team_branches t where t.branch_slug = p_branch), 30)
$$;
alter table public.hub_team_branches alter column resume_minutes set default 30;
update public.hub_team_branches set resume_minutes = 30, updated_at = now() where resume_minutes = 15;`;

export function migration() {
  return `-- Guest Hub — the conversation review of 26 Dec 2026 (Ahmed's brief and its addendum — DECISIONS.md 2026-12-26 «Guest Hub: the
-- conversation review of 26 Dec»). Generated by scripts/hub-review26-migration.mjs — never edited once applied (CLAUDE.md §12).
--   1. The knowledge cards: the packages go on, their price by the occasion's date; the properties are in Taif; the Shafa Road
--      classification only for its branch.
--   2. A Nazeel link and the number's own greeting are automatic phone messages, never a takeover.
--   3. The assistant takes a conversation back after 30 minutes without a human reply; one line an hour while the team has it.
--   4. The inbox's language filter: Malay and Indonesian.
--   5. site_fees: the breakfast's next dated price, so the website states until when today's price holds.
--   6. The lab items.
-- No unit mode, licence, audience or switch changes; no guest, booking or conversation row is written.

${CARDS}

-- ── 2. the automatic phone messages ──
create or replace function internal.hub_auto_key(p text) returns text
language sql immutable set search_path = '' as $$ select lower(regexp_replace(coalesce(p, ''), '[[:space:][:punct:]]+', '', 'g')) $$;
revoke execute on function internal.hub_auto_key(text) from public, anon, authenticated;
${echo()}

${TEAM}
${edit(latest('internal.hub_human_phase'), 'least(internal.hub_resume_minutes(u.branch_slug), 15)', 'internal.hub_resume_minutes(u.branch_slug)')}
${claim()}

-- ── 4. the inbox's language filter ──
${inbox()}

-- ── 5. the website's breakfast price: until when it holds, and the next dated price ──
${fees()}

${lab()}
`;
}

if (process.argv[1]?.endsWith('hub-review26-migration.mjs')) {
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
