// The watch outside Supabase (Ahmed, 27 Dec 2026 — «Never again 11 hours unnoticed», DECISIONS.md 2026-12-27 «The database
// stall»; .github/workflows/db-health.yml runs it every 10 minutes on a GitHub runner). One light question to the
// database — public.db_health(): it answers, and how long ago a pg_cron job last succeeded — then the server's own figures
// from the Supabase metrics endpoint. What it remembers between two runs travels in the run's input, never in the
// database; the push goes from the runner straight to ntfy.
//   - two failures in a row (no answer in 20 s, an error, or no job done for 10 minutes) → one push; the first good
//     answer after it → one more;
//   - memory above 85 % twice in a row → one push, again only after it went below 80 %;
//   - the Disk IO balance is NOT among the published metrics (Supabase says so): it is ESTIMATED from the disk's own
//     counters against the plan's baseline and burst, starting from «full» → one push below 30 %, again only after 60 %.
// Who watches this watch: the database remembers when it was last asked and pushes to the same topic when nobody asked for 45
// minutes (27 Dec 2026 — supabase/migrations/20261227200200_db_watch.sql). It learns the topic from here, once: db_health
// answers the first characters of the topic's hash, and a run whose topic is another one hands it over (public.db_watch_topic).
// Runs are public (the repository is): nothing but states, percentages and counts is ever printed.
//   node scripts/db-health.mjs            environment: PUBLIC_BOOKING_ENDPOINT, SUPABASE_SERVICE_ROLE_KEY, NTFY_TOPIC, STATE
//   node scripts/db-health.mjs --dry      reads and prints, sends no push
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const ASK_MS = 20_000;
export const CRON_STALE_S = 600;
/** Meta stops delivering when ONE of its webhooks fails for an hour (its Messenger documentation, read 27 Dec 2026): after a
 *  stop of about that length the recovery says what to press */
export const META_LOST_MS = 45 * 60_000;
export const topicMark = (topic) => createHash('sha256').update(topic).digest('hex').slice(0, 12);
// Supabase Small, read 27 Dec 2026 (docs «Compute and Disk»): baseline 174 Mbps and 1,000 IOPS; burst 2,085 Mbps and
// 11,800 IOPS for 30 minutes a day. A change of the plan's size changes these four numbers.
export const PLAN = { name: 'Small', bytes: 174e6 / 8, iops: 1000, burstBytes: 2085e6 / 8, burstIops: 11_800, burstS: 1800 };
export const MEMORY = { warn: 85, clear: 80 };
export const BALANCE = { warn: 30, clear: 60 };

/** what the last run left: only these keys, only numbers and flags (it is a public input) */
export function readState(text) {
  let s = {};
  try {
    s = JSON.parse(text || '{}') ?? {};
  } catch {
    /* a new watch */
  }
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const d = s.disk && typeof s.disk === 'object' ? s.disk : {};
  return { fails: num(s.fails) ?? 0, since: num(s.since), told: s.told === true, high: num(s.high) ?? 0, mem_told: s.mem_told === true, left: num(s.left) ?? 100, io_told: s.io_told === true,
    disk: num(d.at) !== null ? { at: d.at, bytes: num(d.bytes) ?? 0, ios: num(d.ios) ?? 0 } : null, n: num(s.n) ?? 0 };
}

/** the Prometheus text → memory % and the disk's counters (summed over its devices); null when a figure is missing */
export function readMetrics(text) {
  const sum = (name) => {
    let t = null;
    for (const m of text.matchAll(new RegExp(`^${name}(?:\\{([^}]*)\\})?\\s+([0-9.eE+-]+)`, 'gm'))) {
      if (/device="(loop|ram|zram|dm-)/.test(m[1] ?? '')) continue;
      t = (t ?? 0) + Number(m[2]);
    }
    return t;
  };
  const total = sum('node_memory_MemTotal_bytes');
  const free = sum('node_memory_MemAvailable_bytes');
  const parts = ['node_disk_read_bytes_total', 'node_disk_written_bytes_total', 'node_disk_reads_completed_total', 'node_disk_writes_completed_total'].map(sum);
  return { memory: total && free !== null ? Math.round((1 - free / total) * 1000) / 10 : null, total_mb: total ? Math.round(total / 1048576) : null,
    disk: parts.every((x) => x !== null) ? { bytes: parts[0] + parts[1], ios: parts[2] + parts[3] } : null };
}

/** the estimated balance after `s` seconds at this use: it drains above the plan's baseline and fills below it */
export function balance(left, before, now, plan = PLAN) {
  if (!before || !now || now.at <= before.at || now.bytes < before.bytes || now.ios < before.ios) return { left, bytes: null, iops: null }; // the first run, or the server restarted
  const s = (now.at - before.at) / 1000;
  const bytes = (now.bytes - before.bytes) / s;
  const iops = (now.ios - before.ios) / s;
  const step = Math.min((plan.bytes - bytes) / (plan.burstBytes - plan.bytes), (plan.iops - iops) / (plan.burstIops - plan.iops)) * (s / plan.burstS) * 100;
  return { left: Math.round(Math.max(0, Math.min(100, left + step)) * 10) / 10, bytes, iops };
}

const clock = (ms) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms));
/** «12 دقيقة» / «3 ساعات و5 دقائق» */
export function spell(min) {
  const word = (n, one, two, few, many) => (n === 1 ? one : n === 2 ? two : n >= 3 && n <= 10 ? `${n} ${few}` : `${n} ${many}`);
  const m = Math.max(1, Math.round(min));
  const h = Math.floor(m / 60);
  const mm = word(m % 60, 'دقيقة', 'دقيقتين', 'دقائق', 'دقيقة');
  if (!h) return mm;
  const hh = word(h, 'ساعة', 'ساعتين', 'ساعات', 'ساعة');
  return m % 60 ? `${hh} و${mm}` : hh;
}

/** what this reading changes: the new state, and the pushes to send */
export function decide(old, r, now) {
  const s = { ...old, n: old.n + 1 };
  const pushes = [];
  if (!r.ok) {
    s.fails = old.fails + 1;
    if (old.fails === 0) s.since = now;
    if (s.fails >= 2 && !old.told) {
      s.told = true;
      pushes.push({ kind: 'down', title: 'أرمادا: قاعدة البيانات متوقفة', priority: 5, tags: ['rotating_light'],
        message: `${r.why === 'cron' ? 'المهام المجدولة في قاعدة البيانات واقفة' : 'قاعدة البيانات لا ترد'} من الساعة ${clock(s.since)}.\nرسائل الضيوف ولوحة التحكم متأثرة. افتح Supabase وأعد تشغيل المشروع لو استمر التوقف.` });
    }
  } else {
    if (old.told) pushes.push({ kind: 'up', title: 'أرمادا: قاعدة البيانات رجعت تعمل', priority: 4, tags: ['white_check_mark'],
      message: `رجعت الساعة ${clock(now)} بعد توقف ${spell((now - (old.since ?? now)) / 60_000)}.`
        + (now - (old.since ?? now) >= META_LOST_MS ? '\nانستجرام وماسنجر ممكن يكونوا اتفصلوا. من اللوحة: إعدادات المساعد > السوشيال > «ربط الصفحة وحساب انستجرام».' : '') });
    s.fails = 0;
    s.since = null;
    s.told = false;
  }
  if (r.memory !== null && r.memory !== undefined) {
    s.high = r.memory > MEMORY.warn ? old.high + 1 : 0;
    if (s.high >= 2 && !old.mem_told) {
      s.mem_told = true;
      pushes.push({ kind: 'memory', title: 'أرمادا: ذاكرة قاعدة البيانات قرّبت تمتلئ', priority: 4, tags: ['warning'], message: `المستخدم ${Math.round(r.memory)}% من الذاكرة في آخر قراءتين.` });
    } else if (r.memory < MEMORY.clear) s.mem_told = false;
  }
  if (r.disk) {
    const at = { at: now, ...r.disk };
    const b = balance(old.left, old.disk, at);
    s.left = b.left;
    s.disk = at;
    s.rate = b.bytes === null ? null : { mb: Math.round(b.bytes / 1e5) / 10, iops: Math.round(b.iops) };
    if (s.left < BALANCE.warn && !old.io_told) {
      s.io_told = true;
      pushes.push({ kind: 'disk', title: 'أرمادا: رصيد القرص بينفد', priority: 4, tags: ['warning'],
        message: `الرصيد المتبقي حوالي ${Math.round(s.left)}% (تقدير من سرعة القرص). الرقم الدقيق في Supabase:\nObservability > Database > Disk IO Balance` });
    } else if (s.left > BALANCE.clear) s.io_told = false;
  }
  return { state: s, pushes };
}

async function read(url, key) {
  const auth = { apikey: key, Authorization: `Bearer ${key}` };
  const t = Date.now();
  let out;
  try {
    const res = await fetch(`${url}/rest/v1/rpc/db_health`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(ASK_MS) });
    const b = res.ok ? await res.json() : null;
    const age = b?.cron_age_s ?? null;
    out = b?.ok !== true ? { ok: false, why: `http_${res.status}` } : age === null || age > CRON_STALE_S ? { ok: false, why: 'cron' } : { ok: true, why: null };
    out.cron_age_s = age;
    out.cron_failed = b?.cron_failed ?? null;
    out.mark = b?.ok === true && 'topic' in b ? b.topic ?? '' : null;
  } catch (e) {
    out = { ok: false, why: e?.name === 'TimeoutError' ? 'timeout' : 'unreachable' };
  }
  out.ms = Date.now() - t;
  try {
    const res = await fetch(`${url}/customer/v1/privileged/metrics`, { headers: { Authorization: `Basic ${Buffer.from(`service_role:${key}`).toString('base64')}` }, signal: AbortSignal.timeout(ASK_MS) });
    out.metrics = res.status;
    if (res.ok) Object.assign(out, readMetrics(await res.text()));
  } catch {
    out.metrics = 0;
  }
  return out;
}

/** the database's own copy of the topic, only when it has another one or none */
async function handOver(url, key, topic) {
  try {
    const res = await fetch(`${url}/rest/v1/rpc/db_watch_topic`, { method: 'POST', headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_topic: topic }), signal: AbortSignal.timeout(ASK_MS) });
    return res.ok;
  } catch {
    return false;
  }
}

async function push(topic, p) {
  for (const wait of [0, 3_000, 15_000]) {
    await new Promise((r) => setTimeout(r, wait));
    try {
      const res = await fetch('https://ntfy.sh/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ topic, title: p.title, message: p.message, priority: p.priority, tags: p.tags }), signal: AbortSignal.timeout(15_000) });
      if (res.ok) return true;
      console.error(`db-health: ntfy answered ${res.status}`);
    } catch {
      console.error('db-health: ntfy not reached');
    }
  }
  return false;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const dry = process.argv.includes('--dry');
  const url = (process.env.PUBLIC_BOOKING_ENDPOINT || '').split('/functions/')[0];
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  const topic = process.env.NTFY_TOPIC || '';
  if (!url || !key || (!topic && !dry)) {
    console.error(`db-health: missing ${[!url && 'PUBLIC_BOOKING_ENDPOINT', !key && 'SUPABASE_SERVICE_ROLE_KEY', !topic && 'NTFY_TOPIC'].filter(Boolean).join(', ')}`);
    process.exit(1);
  }
  // a trial of the push itself, and nothing else: gh workflow run db-health.yml -f state='{"test":true}'
  if (/"test"\s*:\s*true/.test(process.env.STATE || '')) {
    const sent = dry || (await push(topic, { title: '[تجربة] مراقبة قاعدة البيانات', message: 'المراقبة شغالة. لو القاعدة وقفت، هيوصلك إشعار زي ده خلال 10 إلى 20 دقيقة.', priority: 3, tags: ['test_tube'] }));
    console.log(`db-health: trial push — ${dry ? 'dry run' : sent ? 'sent' : 'NOT SENT'}`);
    process.exit(sent ? 0 : 1);
  }
  const old = readState(process.env.STATE);
  const r = await read(url, key);
  const { state, pushes } = decide(old, r, Date.now());
  console.log(`db-health: ${r.ok ? 'ok' : `FAILED (${r.why}), ${state.fails} in a row`} in ${r.ms} ms; last job ${r.cron_age_s ?? '—'} s ago, ${r.cron_failed ?? '—'} of the last 300 failed; metrics ${r.metrics}: memory ${r.memory ?? '—'} % of ${r.total_mb ?? '—'} MB, `
    + `disk ${state.rate ? `${state.rate.mb} MB/s ${state.rate.iops} IOPS` : '—'}, balance about ${state.left} %`);
  // null = a database without the watch's watch (before its migration)
  if (!dry && r.mark !== null && r.mark !== undefined && r.mark !== topicMark(topic)) {
    const taken = await handOver(url, key, topic);
    console.log(`db-health: the push address handed to the database — ${taken ? 'taken' : 'NOT TAKEN'}`);
  }
  for (const p of pushes) {
    const sent = dry ? 'dry run' : (await push(topic, p)) ? 'sent' : 'NOT SENT';
    console.log(`db-health: push «${p.kind}» — ${sent}`);
    // a push that did not leave is tried again by the next run
    if (sent === 'NOT SENT') Object.assign(state, { down: { told: false }, up: { told: true, since: old.since, fails: 0 }, memory: { mem_told: false }, disk: { io_told: false } }[p.kind]);
  }
  delete state.rate;
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `state=${JSON.stringify(state)}\n`);
  if (!r.ok) process.exitCode = 0; // the push is the alarm; a red run every 10 minutes would only bury it
}
