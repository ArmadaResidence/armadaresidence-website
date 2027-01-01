// Server checks only (1 Jan 2027): two applied data migrations publish an offer that runs «today → 31 Dec 2026»
// (20261118700000_celebration_packages_publish.sql, 20261119200000_celebration_packages_lead_time.sql). On a database built from nothing after that day they refuse their own dates, so from
// 1 Jan 2027 no local database could be created any more. An applied migration is never edited (CLAUDE.md §12): the files in the
// repository stay as they ran; on the runner, in this throwaway checkout, each is run on the day it ran for real — internal.riyadh_today()
// answers that day for that one file and is put back, word for word, right after it. Everything else sees the real clock.
//   node scripts/local-migrations.mjs            (GitHub Actions only; before `supabase db start` / `supabase start`)
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

if (process.env.GITHUB_ACTIONS !== 'true') {
  console.error('local-migrations: only on a GitHub runner — the migrations of a working copy are never rewritten');
  process.exit(2);
}
const DIR = 'supabase/migrations';
/** file → the day it was applied to production */
const RAN_ON = { '20261118700000_celebration_packages_publish.sql': '2026-11-18', '20261119200000_celebration_packages_lead_time.sql': '2026-11-19' };

const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();
const DEF = /create (?:or replace )?function internal\.riyadh_today\(\)[\s\S]*?\$\$;/i;
// every definition as the repository holds it, read before any file is rewritten (a rewritten file holds the fixed day first)
const DEFS = files.map((f) => [f, DEF.exec(readFileSync(join(DIR, f), 'utf8').replace(/\r/g, ''))?.[0]]).filter(([, d]) => d);
for (const [file, day] of Object.entries(RAN_ON)) {
  const path = join(DIR, file);
  if (!existsSync(path)) {
    console.log(`local-migrations: ${file} is not here — nothing to do`);
    continue;
  }
  // the definition in force when this file runs: the last one before it
  const def = DEFS.filter(([f]) => f < file).at(-1)?.[1];
  if (!def || /select date '/.test(def)) throw new Error('internal.riyadh_today() was not found in the earlier migrations');
  const real = def.replace(/^create (?:or replace )?function/i, 'create or replace function');
  const body = readFileSync(path, 'utf8');
  if (body.includes('-- local-migrations')) continue;
  const then = `create or replace function internal.riyadh_today() returns date language sql stable set search_path = '' as $$ select date '${day}' $$;`;
  writeFileSync(path, `-- local-migrations: run on ${day}\n${then}\n${body}\n${real}\n`);
  console.log(`local-migrations: ${file} runs on ${day}`);
}
