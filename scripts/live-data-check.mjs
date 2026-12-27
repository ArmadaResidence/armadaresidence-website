// scripts/live-data.mjs (26–27 Dec 2026 — a local build's checks never ask the production database, the live ones ask once
// per run). No
// browser and no network: a stub database that counts what reaches it.
//   node scripts/live-data-check.mjs
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CI_SHARDS, LIVE_ONLY_CHECKS, LIVE_SMOKE } from './check-plan.mjs';
import { READ_RPCS, READ_URL, TTL_MS, createAnswers, createFixtures, watchContext } from './live-data.mjs';
import { fixtureAnswer, roomTypes } from './price-fixtures.mjs';

let n = 0;
const fails = [];
const check = (ok, label, detail = '') => {
  n++;
  if (!ok) fails.push(`${label}${detail === '' ? '' : ` — ${detail}`}`);
};
const HOST = 'https://project.supabase.co';
const SITE = 'https://armadaresidence.com';
const q = (fn = 'rates_until', body = '{}', origin = SITE) => ({ url: `${HOST}/rest/v1/rpc/${fn}`, headers: { origin, apikey: 'public', authorization: 'Bearer public', 'content-type': 'application/json', cookie: 'never-forwarded=1' }, body });
/** a database: every request noted; `post` decides the answer */
function database({ post = () => ({ body: '{"airport-road":"2027-12-31"}' }), allowOrigin = '*', allowHeaders = 'apikey,authorization,content-type,x-client-info' } = {}) {
  const seen = { posts: [], preflights: 0 };
  const cors = allowOrigin ? { 'access-control-allow-origin': allowOrigin } : {};
  const fetch = async (url, o) => {
    if (o.method === 'OPTIONS') {
      seen.preflights++;
      return new Response(null, { status: 200, headers: { ...cors, 'access-control-allow-headers': allowHeaders } });
    }
    seen.posts.push({ url, body: o.body, headers: o.headers });
    await new Promise((r) => setTimeout(r, 5));
    const a = post(seen.posts.length);
    if (a instanceof Error) throw a;
    return new Response(a.body, { status: a.status ?? 200, headers: { ...cors, 'content-type': 'application/json' } });
  };
  return { seen, fetch };
}
const quiet = { warn: () => {} };

// the list: every read-only RPC the site's browser code calls, and nothing that writes
const src = ['prices', 'offers'].map((f) => readFileSync(new URL(`../src/lib/${f}.ts`, import.meta.url), 'utf8')).join('\n');
const called = new Set([...src.matchAll(/(?:>\(\s*s,\s*|withBands<\w+>\(\s*)'([a-z_]+)'/g)].map((m) => m[1]).concat([...src.matchAll(/\/rest\/v1\/rpc\/([a-z_]+)/g)].map((m) => m[1])));
check(called.size >= 7, 'the site code names its RPCs', [...called].join(', '));
check([...called].sort().join() === [...READ_RPCS].sort().join(), 'READ_RPCS = the RPCs the site calls', `site ${[...called].sort()}; list ${[...READ_RPCS].sort()}`);
for (const u of ['/functions/v1/booking-request', '/rest/v1/rpc/create_booking', '/rest/v1/rpc/rates_until_other', '/rest/v1/bookings']) check(!READ_URL.test(HOST + u), `never answered: ${u}`);
check(!READ_URL.test('https://stub.supabase.invalid/rest/v1/rpc/quote_stay') && !READ_URL.test('https://evil.invalid/rest/v1/rpc/quote_stay'), 'only the project’s own host');

{
  const db = database();
  const a = createAnswers({ fetch: db.fetch, ...quiet });
  const all = await Promise.all(Array.from({ length: 40 }, () => a.ask(q())));
  for (let i = 0; i < 10; i++) all.push(await a.ask(q()));
  check(db.seen.posts.length === 1 && db.seen.preflights === 1, '50 pages, one question → asked once', `${db.seen.posts.length} posts, ${db.seen.preflights} preflights`);
  check(all.every((x) => x.status === 200 && x.body === '{"airport-road":"2027-12-31"}'), 'every page reads the real answer');
  check(!('cookie' in db.seen.posts[0].headers) && db.seen.posts[0].headers.apikey === 'public', 'only the site’s own headers go on');
  await a.ask(q('quote_stay', '{"p_adults":2}'));
  await a.ask(q('quote_stay', '{"p_adults":3}'));
  await a.ask(q('quote_stay', '{"p_adults":2}'));
  check(db.seen.posts.length === 3, 'another stay is another question', db.seen.posts.length);
  await a.ask(q('rates_until', '{}', 'http://127.0.0.1:4330'));
  check(db.seen.posts.length === 4, 'another origin is asked for itself (CORS)', db.seen.posts.length);
}
{
  const dir = mkdtempSync(join(tmpdir(), 'live-data-check-'));
  const db = database();
  let t = 1000;
  const one = createAnswers({ fetch: db.fetch, dir, now: () => t, ...quiet });
  const two = createAnswers({ fetch: db.fetch, dir, now: () => t, ...quiet });
  await one.ask(q());
  const b = await two.ask(q());
  check(db.seen.posts.length === 1 && b.status === 200, 'the next check of the run reuses it', db.seen.posts.length);
  check(readdirSync(dir).every((f) => f.endsWith('.json')), 'no half-written file left');
  t += TTL_MS;
  await two.ask(q());
  check(db.seen.posts.length === 2, 'asked again after the time limit', db.seen.posts.length);
  rmSync(dir, { recursive: true, force: true });
}
{
  // a database that does not answer is never hidden
  const db = database({ post: (i) => (i === 1 ? { status: 500, body: '{"message":"statement timeout"}' } : i === 2 ? new TypeError('fetch failed') : i === 3 ? { body: '<html>' } : { body: '[]' }) });
  const a = createAnswers({ fetch: db.fetch, ...quiet });
  check((await a.ask(q())).status === 500, 'an error reaches the page as it is');
  check((await a.ask(q())) === null, 'a dropped connection → no answer');
  await a.ask(q());
  check((await a.ask(q())).body === '[]' && db.seen.posts.length === 4, 'neither an error nor a page that is not JSON is kept', db.seen.posts.length);
  await a.ask(q());
  check(db.seen.posts.length === 4, 'the first good answer is', db.seen.posts.length);
}
for (const [label, o] of [['no allow-origin', { allowOrigin: '' }], ['another origin allowed', { allowOrigin: 'https://other.invalid' }], ['a header not allowed', { allowHeaders: 'content-type' }]]) {
  const db = database(o);
  check((await createAnswers({ fetch: db.fetch, ...quiet }).ask(q())) === null && !db.seen.posts.length, `CORS refused (${label}) → the page gets nothing`);
}
{
  // the route: registered on the context once; an answer fulfils, none aborts, a preflight is left alone
  const db = database();
  const answers = createAnswers({ fetch: db.fetch, ...quiet });
  const routes = [];
  const ctx = { route: async (u, h) => routes.push([u, h]) };
  await watchContext(ctx, answers);
  await watchContext(ctx, answers);
  check(routes.length === 1 && routes[0][0] === READ_URL, 'one route per context', routes.length);
  const did = [];
  const route = (method) => ({ request: () => ({ method: () => method, url: () => q().url, allHeaders: async () => q().headers, postData: () => '{}' }), fulfill: async (a) => did.push(`fulfill ${a.status}`), abort: async () => did.push('abort'), fallback: async () => did.push('fallback') });
  await routes[0][1](route('POST'));
  await routes[0][1](route('OPTIONS'));
  const none = [];
  await watchContext({ route: async (u, h) => none.push(h) }, { ask: async () => null });
  await none[0](route('POST'));
  check(did.join() === 'fulfill 200,fallback,abort', 'answer → fulfil, preflight → left alone, no answer → abort', did.join());
}
// a local build's checks (27 Dec 2026): made-up prices in the shapes of the real answers, no network at all
{
  const realFetch = globalThis.fetch;
  globalThis.fetch = () => { throw new Error('a fixture reached the network'); };
  const rooms = roomTypes();
  const f = createFixtures((fn, a) => fixtureAnswer(fn, a, { rooms, today: '2026-12-27' }));
  const get = async (fn, a = {}) => { const r = await f.ask(q(fn, JSON.stringify(a))); return r && JSON.parse(r.body); };
  check(rooms.length >= 10 && rooms.every((r) => r.branch && r.slug && r.name_ar && r.name_en && typeof r.bookable === 'boolean' && r.capacity >= 1), 'fixtures: the build’s own room types', rooms.length);
  for (const fn of READ_RPCS) check((await get(fn, { p_branch: rooms[0].branch, p_room: rooms[0].slug, p_check_in: '2027-02-10', p_check_out: '2027-02-12', p_adults: 2, p_children: 0 })) !== null, `fixtures: ${fn} is answered`);
  const stay = { p_branch: rooms[0].branch, p_room: rooms[0].slug, p_check_in: '2027-02-10', p_check_out: '2027-02-13', p_adults: 2, p_children: 2, p_extra_beds: 0, p_breakfast: 'bed_and_breakfast' };
  const ages = await get('quote_stay', stay);
  check(ages.quote.needs_ages && ages.quote.total === null && !ages.instant, 'fixtures: children without bands → no total');
  const full = await get('quote_stay', { ...stay, p_children_bands: [0, 1] });
  const sum = full.quote.nights.reduce((s, n) => s + n.price, 0) + full.quote.meals.lines.reduce((s, l) => s + l.total, 0);
  check(full.quote.count === 3 && full.quote.total === sum && full.quote.meals_total === 3 * (2 * 20 + 10) && full.instant, 'fixtures: the total = the nights + the meals', JSON.stringify(full.quote.total));
  check((await get('quote_stay', { ...stay, p_check_in: '2027-12-30', p_check_out: '2028-01-02' })).reason === 'no_rate', 'fixtures: no price after the last dated night');
  check((await get('quote_stay', { ...stay, p_extra_beds: 1 })).instant === false, 'fixtures: an extra bed is a request');
  check(f.count.real === 0 && f.count.asked > 0, 'fixtures: nothing reached the database', f.count.real);
  globalThis.fetch = realFetch;
}
// the smoke set (27 Dec 2026): small, its live-only check first, the rest checks of the suite
check(LIVE_SMOKE[0] === 'live-smoke-check' && LIVE_SMOKE.length <= 6 && LIVE_SMOKE.slice(1).every((c) => Object.values(CI_SHARDS).flat().includes(c)) && LIVE_ONLY_CHECKS.length === 1, 'the live smoke set', LIVE_SMOKE.join(', '));
// the runner preloads it into every browser check, the live ones included
const all = readFileSync(new URL('./check-all.mjs', import.meta.url), 'utf8');
check(/'live-data\.mjs'/.test(all) && all.includes('...pageEnv }') && all.includes("'--poster', base], { env: pageEnv }") && all.includes("ARMADA_LIVE_DATA = live ? '1' : 'fixture'"), 'check-all preloads live-data.mjs: fixtures for a local build, the database once for the live site');

if (fails.length) {
  console.error(`live-data-check: ${fails.length} of ${n} failed\n  ✗ ${fails.join('\n  ✗ ')}`);
  process.exit(1);
}
console.log(`live-data-check: ${n} checks passed`);
