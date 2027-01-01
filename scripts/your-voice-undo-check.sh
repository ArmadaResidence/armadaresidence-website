#!/usr/bin/env bash
# «صوتك» (docs/your-voice/SPEC.md §12): the undo file removes every new object and leaves the rest identical. LOCAL stack only
# (CI: server-checks.yml, job `voice`).
#   bash scripts/your-voice-undo-check.sh before      the schema and the data the migration touches, before it is applied
#   bash scripts/your-voice-undo-check.sh after       undo, then the same again: any difference fails
set -euo pipefail
DB=$(docker ps --format '{{.Names}}' | grep '^supabase_db_' | head -1)
OUT="${RUNNER_TEMP:-/tmp}/voice-undo"
mkdir -p "$OUT"
snap() {
  docker exec "$DB" pg_dump -U postgres --schema-only postgres | grep -v '^\\\(un\)\?restrict ' > "$OUT/$1.schema.sql"
  docker exec "$DB" psql -U postgres -X -A -t -c "
    select 'sections', md5(string_agg(s::text, '|' order by s.key)) from public.sections s
    union all select 'staff_permissions', coalesce(md5(string_agg(p::text, '|' order by p.user_id, p.section)), '-') from public.staff_permissions p
    union all select 'settings', md5(string_agg(s::text, '|' order by s.key)) from public.settings s
    union all select 'vault', md5(string_agg(v.name, '|' order by v.name)) from vault.secrets v
    union all select 'cron', md5(string_agg(j.jobname || j.schedule || j.command, '|' order by j.jobname)) from cron.job j
    union all select 'grants', md5(string_agg(n.nspname || p.proname || coalesce(p.proacl::text, ''), '|' order by n.nspname, p.proname, p.oid::regprocedure::text)) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'internal')" > "$OUT/$1.data.txt"
}
case "$1" in
  before)
    # a planned switch already due in a new database (public.hub_switch_schedule, every 5 minutes) is set now, not between the two snapshots
    docker exec "$DB" psql -U postgres -X -q -v ON_ERROR_STOP=1 -c 'select internal.hub_switch_schedule_tick()' > /dev/null
    snap before; wc -l "$OUT/before.schema.sql" ;;
  after)
    grep -qE '(internal|public)\.voice_' "$OUT/before.schema.sql" && { echo '✗ the starting point already holds a voice object'; exit 1; } || true
    snap with
    cmp -s "$OUT/before.schema.sql" "$OUT/with.schema.sql" && { echo '✗ the migration changed nothing: the comparison proves nothing'; exit 1; }
    # what the migration ADDED: no line of the schema before it may be gone
    if diff "$OUT/before.schema.sql" "$OUT/with.schema.sql" | grep '^<' ; then echo '✗ the migration removed or changed an existing object'; exit 1; fi
    echo '✓ the migration only adds: no line of the earlier schema is gone or changed'
    docker exec -i "$DB" psql -U postgres -X -q -v ON_ERROR_STOP=1 < docs/your-voice/undo.sql
    # the QA people of the checks are not part of the comparison
    docker exec "$DB" psql -U postgres -X -q -c "alter table public.staff disable trigger user; alter table public.staff_permissions disable trigger user; delete from public.staff_permissions where user_id in (select id from auth.users where email like '%@qa.invalid'); delete from public.staff where user_id in (select id from auth.users where email like '%@qa.invalid'); alter table public.staff enable trigger user; alter table public.staff_permissions enable trigger user;"
    snap after
    diff "$OUT/before.schema.sql" "$OUT/after.schema.sql" && diff "$OUT/before.data.txt" "$OUT/after.data.txt"
    echo '✓ after the undo the schema, the grants, the sections, the permissions, the settings, the vault and the jobs are as before'
    ;;
esac
