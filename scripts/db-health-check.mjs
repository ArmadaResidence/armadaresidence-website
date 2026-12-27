// The watch outside Supabase (27 Dec 2026 — scripts/db-health.mjs, .github/workflows/db-health.yml), offline: when a push
// goes and when it does not, the metrics text, the estimated Disk IO balance, what a run remembers, the workflow.
//   node scripts/db-health-check.mjs
import { readFileSync } from 'node:fs';
import { BALANCE, PLAN, balance, decide, readMetrics, readState, spell, topicMark } from './db-health.mjs';

let n = 0;
const fails = [];
const check = (ok, label, detail = '') => {
  n++;
  if (!ok) fails.push(`${label}${detail === '' ? '' : ` — ${detail}`}`);
};
const T0 = Date.parse('2026-12-26T22:45:00Z');
const STEP = 10 * 60_000;
const ok = { ok: true };
const down = { ok: false, why: 'timeout' };
/** a row of readings, 10 minutes apart; the state goes through its text form, as between two runs */
function watch(readings, state = readState('')) {
  const pushes = [];
  readings.forEach((r, i) => {
    const d = decide(readState(JSON.stringify(state)), r, T0 + i * STEP);
    state = d.state;
    pushes.push(...d.pushes.map((p) => ({ ...p, i })));
  });
  return { pushes, state };
}
{
  const { pushes } = watch([ok, down, ok, down, ok, ok]);
  check(pushes.length === 0, 'one failure alone → no push', pushes.length);
}
{
  const { pushes, state } = watch([ok, down, down, down, ...Array(60).fill(down), ok, ok, ok]);
  check(pushes.length === 2 && pushes[0].kind === 'down' && pushes[0].i === 2 && pushes[1].kind === 'up' && pushes[1].i === 64, 'two failures in a row → one push, 11 hours later the recovery → one more', pushes.map((p) => `${p.kind}@${p.i}`).join());
  check(pushes[0].message.includes('من الساعة 01:55') && pushes[0].priority === 5, 'the push names the time it began, in Riyadh', pushes[0].message);
  check(pushes[1].message.includes('10 ساعات و30 دقيقة'), 'the recovery names how long it lasted', pushes[1].message);
  check(pushes[1].message.includes('ربط الصفحة وحساب انستجرام'), 'after a stop of about an hour the recovery says how to connect Instagram and Messenger again', pushes[1].message);
  check(!watch([ok, down, down, ok]).pushes[1].message.includes('انستجرام'), '… a short stop does not');
  check(state.fails === 0 && !state.told && state.since === null, 'and the watch starts afresh');
}
{
  const { pushes } = watch([{ ok: false, why: 'cron' }, { ok: false, why: 'cron' }]);
  check(pushes.length === 1 && pushes[0].message.startsWith('المهام المجدولة'), 'the database answers but no job is done for 10 minutes → its own words', pushes[0]?.message);
}
{
  const { pushes } = watch([80, 90, 84, 90, 91, 95, 82, 90, 90, 70, 90, 90].map((memory) => ({ ok: true, memory })));
  check(pushes.map((p) => `${p.kind}@${p.i}`).join() === 'memory@4,memory@11', 'memory above 85 % twice in a row → one push, the next only after it was below 80 %', pushes.map((p) => `${p.kind}@${p.i}`).join());
}
{
  // the counters of a disk used at `mb` MB/s for each 10 minutes
  const use = (rates) => { let b = 1e12; let i = 5e6; return rates.map((mb) => { b += mb * 1e6 * 600; i += 300 * 600; return { ok: true, disk: { bytes: b, ios: i } }; }); };
  const calm = watch(use(Array(30).fill(2)));
  check(calm.pushes.length === 0 && calm.state.left === 100, 'an ordinary day keeps the balance full', calm.state.left);
  const heavy = watch(use([2, ...Array(8).fill(200), ...Array(400).fill(1)]));
  check(heavy.pushes.length === 1 && heavy.pushes[0].kind === 'disk' && heavy.pushes[0].i <= 4, 'the disk at 200 MB/s → one push below 30 %', heavy.pushes.map((p) => `${p.kind}@${p.i}`).join());
  check(heavy.state.left > BALANCE.clear && !heavy.state.io_told, 'below the baseline it fills again', heavy.state.left);
  const full = (PLAN.burstBytes - PLAN.bytes) * PLAN.burstS;
  check(Math.abs(balance(100, { at: 0, bytes: 0, ios: 0 }, { at: 900_000, bytes: PLAN.bytes * 900 + full / 2, ios: 0 }).left - 50) < 0.2, 'half of the plan’s 30-minute burst → half of the balance');
  check(balance(70, { at: 0, bytes: 900, ios: 9 }, { at: 600_000, bytes: 5, ios: 1 }).left === 70, 'the server restarted (its counters began again) → the balance is left as it was');
}
{
  const text = '# HELP x\nnode_memory_MemTotal_bytes{a="b"} 2.0e+09\nnode_memory_MemAvailable_bytes{a="b"} 5e+08\nnode_disk_read_bytes_total{device="nvme0n1"} 100\nnode_disk_read_bytes_total{device="nvme1n1"} 200\nnode_disk_read_bytes_total{device="loop0"} 999\n'
    + 'node_disk_written_bytes_total{device="nvme0n1"} 10\nnode_disk_reads_completed_total{device="nvme0n1"} 3\nnode_disk_writes_completed_total{device="nvme0n1"} 4\nnode_memory_MemAvailable_bytes_other 1\n';
  const m = readMetrics(text);
  check(m.memory === 75 && m.disk.bytes === 310 && m.disk.ios === 7, 'the metrics text', JSON.stringify(m));
  check(readMetrics('').memory === null && readMetrics('').disk === null, 'no figures → nothing is judged from them');
}
{
  const s = readState('{"fails":1,"since":5,"told":true,"x":"<script>","left":"full","disk":{"at":1,"bytes":2,"ios":3,"y":1}}');
  check(!('x' in s) && s.left === 100 && s.fails === 1 && !('y' in s.disk), 'only known numbers and flags are read back', JSON.stringify(s));
  check(readState('not json').fails === 0 && readState('').n === 0, 'an unreadable state → a new watch');
}
check(spell(1) === 'دقيقة' && spell(2) === 'دقيقتين' && spell(7) === '7 دقائق' && spell(60) === 'ساعة' && spell(125) === 'ساعتين و5 دقائق' && spell(690) === '11 ساعة و30 دقيقة', 'the counted words', [1, 2, 7, 60, 125, 690].map(spell).join(' | '));
{
  const all = watch([down, down, ok, { ok: true, memory: 99 }, { ok: true, memory: 99 }]).pushes;
  check(all.every((p) => !/[٠-٩]/.test(p.title + p.message)), 'Western digits only');
  const src = readFileSync(new URL('./db-health.mjs', import.meta.url), 'utf8');
  // the one line that names them prints which NAME is missing, never a value
  const printed = src.split('\n').filter((l) => /console\.(log|error)\(/.test(l) && !l.includes('db-health: missing'));
  check(printed.length >= 4 && printed.every((l) => !/\b(key|topic|url)\b/.test(l)), 'no key, topic or address is printed (the runs are public)');
  const sql = readFileSync(new URL('../supabase/migrations/20261227200200_db_watch.sql', import.meta.url), 'utf8');
  check(topicMark('qa-topic-000001').length === 12 && sql.includes("left(encode(extensions.digest(p_topic, 'sha256'), 'hex'), 12)") && /r\.mark !== topicMark\(topic\)/.test(src), 'the database learns the topic once, and again when it changes (the same 12 characters of the hash on both sides)');
  check(sql.includes("interval '45 minutes'") && /'12,22,32,42,52 \* \* \* \*'/.test(sql) && !/[٠-٩]/.test(sql), 'the database tells when nobody asked for 45 minutes');
  const y = readFileSync(new URL('../.github/workflows/db-health.yml', import.meta.url), 'utf8');
  check(/environment:\n\s+name: db-health-wait\n\s+deployment: false/.test(y) && /if: \$\{\{ always\(\) && !contains\(inputs\.state, '"test"'\) \}\}/.test(y) && y.includes('steps.health.outputs.state || inputs.state'), 'the workflow: the wait timer, and the next run started whatever happened');
  check(/actions: write/.test(y) && !/contents: write/.test(y) && !/echo[^\n]*(NTFY|SERVICE_ROLE)/.test(y), 'the workflow: its rights, no secret echoed');
}
if (fails.length) {
  console.error(`db-health-check: ${fails.length} of ${n} failed\n  ✗ ${fails.join('\n  ✗ ')}`);
  process.exit(1);
}
console.log(`db-health-check: ${n} checks passed`);
