// The checks' price questions, asked once (Ahmed, 26 Dec 2026 — DECISIONS.md 2026-12-26 «The checks ask the database
// once»). Every page with the booking form asks the PRODUCTION database for its prices at load (src/lib/prices.ts), and
// the browser checks open thousands of pages on every deploy, twice (the build's checks, then the live ones): on 26 Dec
// about 14,000 such requests in four hours, two thirds of everything the Data API answered, on the evening the
// assistant slowed down. Their answers are the same from page to page.
//
// check-all.mjs preloads this module into every browser check (NODE_OPTIONS=--import …). It answers the site's
// read-only price RPCs in the browser contexts the check opens: the FIRST time a question (function + body) is asked it
// goes to the database for real, and its real answer serves every later page of this run that asks the same thing. The
// answers are shared by the checks of one check-all run (ARMADA_LIVE_DATA_DIR) and kept for TTL_MS at most.
//   - a check's own stub always wins: Playwright runs the route registered last, and this one is registered first;
//   - only a 200 with JSON is kept. An error, a timeout or a dropped connection reaches the page as it is, and the next
//     page asks again — a database that does not answer still fails the checks that need it;
//   - CORS is still proved: Playwright answers the preflight itself and adds a missing allow-origin header once a
//     context has any route, so the real preflight is sent here, once per function, and the real answer's
//     Access-Control-Allow-Origin is judged. A refusal → the page gets no answer, as in a guest's browser.
// Nothing else is touched: no Edge Function, no write, no other host. ARMADA_REAL_DATA=1 switches it off (every page
// asks the database again) for a run by hand that is about the database itself.
//
// Two modes (Ahmed, 27 Dec 2026 — DECISIONS.md 2026-12-27 «The database stall»):
//   ARMADA_LIVE_DATA=fixture   a LOCAL build: every answer comes from scripts/price-fixtures.mjs; nothing reaches the
//                              database at all (check-all's default for every run that serves dist/);
//   ARMADA_LIVE_DATA=1         the live site: asked once per run, as above.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// the read-only functions of src/lib/prices.ts and src/lib/offers.ts (live-data-check keeps the list in step)
export const READ_RPCS = ['rates_until', 'site_room_types', 'room_from_prices', 'offer_from_prices', 'quote_stay', 'meal_plans_quote', 'meal_events_quote'];
export const READ_URL = new RegExp(`^https://[a-z0-9-]+\\.supabase\\.co/rest/v1/rpc/(${READ_RPCS.join('|')})(\\?|$)`);
export const TTL_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 60 * 1000;
const FORWARD = ['apikey', 'authorization', 'content-type', 'accept', 'origin', 'referer', 'user-agent'];

/** Answers read questions: ask({ url, headers, body }) → { status, headers, body } | null (no answer: a dropped
 *  connection, a timeout, a CORS refusal). `dir` = shared between processes; none → this process only. */
export function createAnswers({ dir = '', ttl = TTL_MS, fetch: ask_ = globalThis.fetch, now = Date.now, warn = console.error } = {}) {
  const kept = new Map(); // key → { at, answer }
  const inflight = new Map(); // key → promise
  const preflights = new Map(); // url + origin → promise<boolean>
  const count = { asked: 0, real: 0 };
  if (dir) mkdirSync(dir, { recursive: true });
  const file = (key) => join(dir, `${key}.json`);

  const recall = (key) => {
    let hit = kept.get(key);
    if (!hit && dir) {
      try {
        hit = JSON.parse(readFileSync(file(key), 'utf8'));
      } catch {
        /* not asked yet in this run */
      }
    }
    if (!hit || now() - hit.at >= ttl) return null;
    kept.set(key, hit);
    return hit.answer;
  };
  const keep = (key, answer) => {
    const row = { at: now(), answer };
    kept.set(key, row);
    if (!dir) return;
    const tmp = `${file(key)}.${process.pid}`;
    writeFileSync(tmp, JSON.stringify(row));
    renameSync(tmp, file(key)); // whole or not at all: another check may be reading
  };
  const allows = (res, origin) => ['*', origin].includes(res.headers.get('access-control-allow-origin'));

  /** the real preflight, once per function and origin */
  function preflight(url, origin) {
    const key = `${url} ${origin}`;
    if (!preflights.has(key)) {
      preflights.set(key, (async () => {
        const wanted = ['apikey', 'authorization', 'content-type'];
        const res = await ask_(url, { method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': wanted.join(',') }, signal: AbortSignal.timeout(TIMEOUT_MS) });
        const given = (res.headers.get('access-control-allow-headers') || '').toLowerCase().split(',').map((s) => s.trim());
        const ok = res.ok && allows(res, origin) && wanted.every((h) => given.includes(h));
        if (!ok) warn(`live-data: the preflight of ${url} from ${origin} is refused (HTTP ${res.status}, allow-origin ${res.headers.get('access-control-allow-origin')}, allow-headers ${given.join(',') || '—'})`);
        return ok;
      })());
    }
    // a preflight that never got an answer is asked again by the next page
    return preflights.get(key).catch((e) => (preflights.delete(key), Promise.reject(e)));
  }

  async function real(key, { url, headers, body }) {
    count.real++;
    const origin = headers.origin;
    try {
      if (origin && !(await preflight(url, origin))) return null;
      const res = await ask_(url, { method: 'POST', headers: Object.fromEntries(FORWARD.filter((h) => headers[h]).map((h) => [h, headers[h]])), body, signal: AbortSignal.timeout(TIMEOUT_MS) });
      const text = await res.text();
      if (origin && !allows(res, origin)) {
        warn(`live-data: ${url} answers without allowing ${origin} (allow-origin ${res.headers.get('access-control-allow-origin')})`);
        return null;
      }
      const answer = { status: res.status, headers: { 'content-type': res.headers.get('content-type') || 'application/json', 'access-control-allow-origin': res.headers.get('access-control-allow-origin') || '*' }, body: text };
      let json = false;
      try {
        JSON.parse(text);
        json = true;
      } catch {
        /* not an answer to keep */
      }
      if (res.status === 200 && json) keep(key, answer);
      return answer;
    } catch (e) {
      warn(`live-data: ${url} gave no answer (${e?.cause?.code || e?.name || e})`);
      return null;
    }
  }

  function ask(q) {
    count.asked++;
    const key = createHash('sha256').update(`${q.url}\n${q.headers.origin || ''}\n${q.headers.apikey || ''}\n${q.body || ''}`).digest('hex');
    const known = recall(key);
    if (known) return Promise.resolve(known);
    if (!inflight.has(key)) inflight.set(key, real(key, q).finally(() => inflight.delete(key)));
    return inflight.get(key);
  }
  return { ask, count };
}

/** The route of one browser context — registered before the check's own, so any stub of the check answers instead. */
export async function watchContext(ctx, answers) {
  if (ctx.__armadaLiveData) return ctx;
  ctx.__armadaLiveData = true;
  await ctx.route(READ_URL, async (route) => {
    const req = route.request();
    if (req.method() !== 'POST') return route.fallback();
    try {
      const a = await answers.ask({ url: req.url(), headers: await req.allHeaders(), body: req.postData() ?? '' });
      await (a ? route.fulfill(a) : route.abort());
    } catch {
      /* the page or its context closed while the answer was on its way */
    }
  });
  return ctx;
}

/** The answers of a local build: the made-up prices of price-fixtures.mjs, no network. `answer(fn, args)` → the value. */
export function createFixtures(answer) {
  const count = { asked: 0, real: 0 };
  return {
    count,
    ask: async ({ url, body }) => {
      count.asked++;
      const value = answer(url.match(READ_URL)[1], body ? JSON.parse(body) : {});
      return value === undefined ? null : { status: 200, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' }, body: JSON.stringify(value) };
    },
  };
}

const MODE = process.env.ARMADA_REAL_DATA === '1' ? '' : process.env.ARMADA_LIVE_DATA;
if (MODE === '1' || MODE === 'fixture') {
  const pw = await import('playwright');
  let answers;
  if (MODE === 'fixture') {
    const { fixtureAnswer, roomTypes } = await import('./price-fixtures.mjs');
    const rooms = roomTypes();
    answers = createFixtures((fn, args) => fixtureAnswer(fn, args, { rooms }));
  } else answers = createAnswers({ dir: process.env.ARMADA_LIVE_DATA_DIR || '' });
  const watchBrowser = (browser) => {
    const newContext = browser.newContext.bind(browser);
    browser.newContext = async (...a) => watchContext(await newContext(...a), answers);
    const newPage = browser.newPage.bind(browser);
    browser.newPage = async (...a) => {
      const page = await newPage(...a);
      await watchContext(page.context(), answers);
      return page;
    };
    return browser;
  };
  for (const type of [pw.chromium, pw.webkit, pw.firefox]) {
    if (!type) continue;
    const launch = type.launch.bind(type);
    type.launch = async (...a) => watchBrowser(await launch(...a));
    const persistent = type.launchPersistentContext.bind(type);
    type.launchPersistentContext = async (...a) => watchContext(await persistent(...a), answers);
  }
  process.on('exit', () => {
    if (answers.count.asked) console.log(`live-data: ${answers.count.asked} price questions from the pages, ${MODE === 'fixture' ? 'answered from price-fixtures.mjs, none reached the database' : `${answers.count.real} asked of the database`}`);
  });
}
