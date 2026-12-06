// Writes supabase/migrations/20261206300000_booking_cancel_instant.sql (6 Dec 2026 — the assistant cancels instantly):
// scripts/cancel-instant-migration.src.sql + public.report_cancel_control of 20261206200000 with the late and refund counts.
// Never re-run on an applied file.  node scripts/cancel-instant-migration.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const src = readFileSync('scripts/cancel-instant-migration.src.sql', 'utf8');
const old = readFileSync('supabase/migrations/20261206200000_booking_cancel_control.sql', 'utf8');
const start = old.indexOf('create function public.report_cancel_control');
const end = old.indexOf('$$;', start) + 3;
if (start < 0 || end < 3) throw new Error('report_cancel_control not found');
let report = old.slice(start, end).replace('create function public.report_cancel_control', 'create or replace function public.report_cancel_control');
const anchor = "'cancelled', (select count(*) from c),";
if (!report.includes(anchor)) throw new Error('the report anchor moved');
report = report.replace(anchor, `${anchor}
      'late', (select count(*) from c where cancel_late),
      'refunds_pending', (select count(*) from c where refund_pending_at is not null),`);
writeFileSync('supabase/migrations/20261206300000_booking_cancel_instant.sql', `${src.trimEnd()}\n${report}\n`);
console.log('✓ wrote supabase/migrations/20261206300000_booking_cancel_instant.sql');
