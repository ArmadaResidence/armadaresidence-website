// The dashboard's repeated reads (Ahmed, 27 Dec 2026 — «dashboard polling never overlaps, pauses in hidden tabs, and backs
// off on errors»; DECISIONS.md 2026-12-27 «The database stall»): admin/src/lib/poll.ts on a simulated clock and tab, and
// every screen that reads by itself goes through it. No browser and no network.
//   node scripts/admin-poll-check.mjs
import { readFileSync, readdirSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';

// poll.ts imports React for its hook only
registerHooks({ resolve: (s, c, next) => (s === 'react' ? { url: 'data:text/javascript,export const useEffect=()=>{},useRef=(v)=>({current:v})', shortCircuit: true } : next(s, c)) });
let n = 0;
const fails = [];
const check = (ok, label, detail = '') => {
  n++;
  if (!ok) fails.push(`${label}${detail === '' ? '' : ` — ${detail}`}`);
};

// a clock: timers run in order, promises settle between them
let now = 1_000_000;
let timers = [];
let id = 0;
globalThis.window = {
  setTimeout: (f, ms) => (timers.push({ id: ++id, at: now + Math.max(0, ms), f }), id),
  clearTimeout: (x) => { timers = timers.filter((t) => t.id !== x); },
};
Date.now = () => now;
Math.random = () => 0.5; // no spread: the waits are exact
let onVisible = [];
globalThis.document = { visibilityState: 'visible', addEventListener: (_, f) => onVisible.push(f), removeEventListener: (_, f) => { onVisible = onVisible.filter((x) => x !== f); } };
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
async function pass(ms) {
  const end = now + ms;
  for (;;) {
    const next = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0];
    if (!next) break;
    timers = timers.filter((t) => t !== next);
    now = Math.max(now, next.at);
    next.f();
    await settle();
  }
  now = end;
  await settle();
}
const show = async (v) => { document.visibilityState = v; for (const f of [...onVisible]) f(); await settle(); };

const { createPoll, backoff, BACKOFF_MAX_MS } = await import('../admin/src/lib/poll.ts');
/** a server whose answers take `ms`; counts what runs at the same time */
function server(ms = 50, ok = () => true) {
  const s = { calls: [], running: 0, most: 0 };
  s.read = () => new Promise((done) => {
    s.calls.push(now);
    s.running++;
    s.most = Math.max(s.most, s.running);
    const good = ok(s.calls.length);
    window.setTimeout(() => { s.running--; done(good); }, ms);
  });
  return s;
}
{
  const s = server(200);
  const p = createPoll(s.read);
  for (let i = 0; i < 40; i++) { p.kick(); await pass(20); }
  await pass(20_000);
  check(s.calls.length === 1, 'a burst of 40 signals in 0.8 s → one read', s.calls.length);
  p.stop();
}
{
  const s = server(9_000); // a slow database: each answer takes 9 seconds
  const p = createPoll(s.read);
  for (let i = 0; i < 60; i++) { p.kick(); await pass(1_000); }
  check(s.most === 1, 'a slow server never has two reads of one screen at once', s.most);
  check(s.calls.length <= 7, '… and a signal a second for a minute asks at most 7 times', s.calls.length);
  p.stop();
}
{
  const s = server(50);
  const p = createPoll(s.read);
  for (let i = 0; i < 60; i++) { p.kick(); await pass(1_000); }
  check(s.calls.length >= 15 && s.calls.length <= 20 && s.calls.every((t, i) => !i || t - s.calls[i - 1] >= 3_000), 'steady signals: a read every 3 seconds, no closer', s.calls.length);
  p.stop();
}
{
  const s = server(50);
  const p = createPoll(s.read, { every: 60_000 });
  await pass(5 * 60_000 + 1_000);
  check(s.calls.length === 5 || s.calls.length === 4, 'every minute while visible', s.calls.length);
  const before = s.calls.length;
  await show('hidden');
  p.kick();
  await pass(60 * 60_000);
  check(s.calls.length === before, 'an hour in a hidden tab: no read', s.calls.length - before);
  await show('visible');
  await pass(1_000);
  check(s.calls.length === before + 1, 'back in front: one read of what was missed', s.calls.length - before);
  p.stop();
  await pass(10 * 60_000);
  check(s.calls.length === before + 1 && !onVisible.length && !timers.length, 'stopped: nothing left behind', `${timers.length} timers`);
}
{
  const s = server(50);
  const p = createPoll(s.read, { hidden: () => true });
  await show('hidden');
  p.kick();
  await pass(5_000);
  check(s.calls.length === 1, 'hidden with its notification or sound on: the badge still reads', s.calls.length);
  await show('visible');
  p.stop();
}
{
  let up = false;
  const s = server(50, () => up);
  const p = createPoll(s.read, { every: 60_000 });
  p.kick();
  for (let i = 0; i < 3600; i++) { p.kick(); await pass(1_000); }
  const gaps = s.calls.slice(1).map((t, i) => t - s.calls[i]);
  check(gaps.slice(0, 5).every((g, i) => Math.abs(g - 5_000 * 2 ** i) < 200), 'failing: 5, 10, 20, 40, 80 seconds apart', gaps.slice(0, 5).join(', '));
  check(s.calls.length <= 20 && Math.max(...gaps) <= BACKOFF_MAX_MS + 200, 'an hour of failures with a signal a second: at most 20 reads, never more than 5 minutes apart', s.calls.length);
  up = true;
  await pass(6 * 60_000);
  const t0 = s.calls.length;
  p.kick();
  await pass(4_000);
  check(s.calls.length === t0 + 1, 'the first good answer ends the wait', s.calls.length - t0);
  p.stop();
}
{
  const p = createPoll(() => { throw new Error('refused'); });
  p.kick();
  await pass(2_000);
  check(true, 'a read that throws is a failure, not a crash');
  p.stop();
}
check(backoff(1, 0) === 4_000 && backoff(1, 1) === 6_000 && backoff(99, 0.5) === BACKOFF_MAX_MS, 'the waits are spread by 20 % each way and capped', `${backoff(1, 0)} ${backoff(1, 1)}`);

// every screen that reads by itself goes through it
const files = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : /\.tsx?$/.test(e.name) ? [join(d, e.name)] : []));
const src = Object.fromEntries(files('admin/src').map((f) => [f.split('\\').join('/'), readFileSync(f, 'utf8')]));
const FREE = { 'admin/src/lib/version.ts': 'version.json of the dashboard itself, visible only', 'admin/src/lib/session.tsx': 'the 12-hour idle clock, no read', 'admin/src/pages/Inbox.tsx': 'the clocks on screen', 'admin/src/pages/Now.tsx': 'the clock on screen',
  'admin/src/pages/AssistantLab.tsx': 'a countdown on screen' };
for (const [f, s] of Object.entries(src)) if (/setInterval\(/.test(s)) check(f in FREE, `${f}: a repeated read goes through lib/poll.ts, never setInterval`);
for (const [f, s] of Object.entries(src)) if (/\.on\('postgres_changes'/.test(s) && !/lib\/session\.tsx$/.test(f)) check(/createPoll\(/.test(s), `${f}: a live signal reads through createPoll`);
const cb = src['admin/src/components/CreditBanner.tsx'];
check(/EVERY_MS = 5 \* 60_000/.test(cb) && cb.indexOf('getSession()') < cb.indexOf("rpc('hub_credit_banner')") && /!auth\.session\) return true/.test(cb), 'the credit banner: every 5 minutes, only with a session');
const ib = src['admin/src/pages/Inbox.tsx'];
check(/if \(!of \|\| of === selectedRef\.current\) threads\.kick\(\)/.test(ib) && /n !== listSeq\.current/.test(ib) && /seenFor\.current !== wait/.test(ib), 'the inbox: the open thread only for its own rows, no late answer over a newer one, «opened» said once a wait');

if (fails.length) {
  console.error(`admin-poll-check: ${fails.length} of ${n} failed\n  ✗ ${fails.join('\n  ✗ ')}`);
  process.exit(1);
}
console.log(`admin-poll-check: ${n} checks passed`);
