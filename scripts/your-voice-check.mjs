// «صوتك» — the staff page /your-voice/ and /en/your-voice/ (30 Dec 2026 — docs/your-voice/SPEC.md §11). The two card functions
// are stubbed with invented data (scripts/fixtures/your-voice-sample.mjs, built from the migration's own questions); nothing
// is sent anywhere.
//   - Chromium and WebKit × 360, 390 and 1280 px × Arabic and English × the short and the full round: every screen from the
//     card to «وصل تقييمك», no horizontal scroll, touch targets of 44 px, axe on every kind of screen, one h1, no page error;
//   - no cookie, no storage at all, no request but this site and the two POSTs; no referrer; the code gone from the address
//     bar at once, never in a URL; comments leave encrypted, open with the reader's key only, one length for all;
//   - only what is on the screens is sent (a department unticked, another supervisor chosen, «لا ينطبق»: nothing);
//   - an unfinished set-up leaves its part out; no reader's key → no comment field and no reader line;
//   - going back and switching the language keep the answers; leaving asks; a failed send keeps them with «إعادة المحاولة»,
//     and «used» after it says the evaluation most likely arrived;
//   - every answer of the server has its sentence, word for word; reduced motion; keyboard;
//   - the page is noindex, in no sitemap, menu or robots.txt; no analytics tag, no outside script in it.
//   node scripts/your-voice-check.mjs [BASE_URL] [--shots <dir>]   (--shots also saves every screen, for the review folder; --quick: 360 px only)
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { chromium, webkit } from 'playwright';
import { createReaderKey, openComment, openReaderKey } from '../src/lib/voice-crypto.ts';
import { CODE, openAnswer } from './fixtures/your-voice-sample.mjs';

const argv = process.argv.slice(2);
const shots = argv.includes('--shots') ? argv[argv.indexOf('--shots') + 1] : null;
// --quick: the 360 px runs and the behaviours only (while working; the suite and CI run everything)
const quick = argv.includes('--quick');
const BASE = (argv.find((a, i) => !a.startsWith('--') && argv[i - 1] !== '--shots') || process.env.BASE_URL || 'http://127.0.0.1:4330').replace(/\/$/, '');
console.log(`your-voice-check: ${BASE}`);
const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const COPY = JSON.parse(readFileSync('content/your-voice.json', 'utf8'));
const LEGAL = JSON.parse(readFileSync('content/legal.json', 'utf8'));
if (shots) mkdirSync(shots, { recursive: true });

const fails = [];
let checks = 0;
const check = (ok, msg, detail = '') => {
  checks++;
  if (!ok) fails.push(msg), console.log(`  ✗ ${msg}${detail ? ` — ${String(detail).slice(0, 400)}` : ''}`);
};
const plain = (s) => s.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();

const key = await createReaderKey('a passphrase of the check');
const priv = await openReaderKey(key.wrapped_pass, 'a passphrase of the check');
const READERS = [{ id: '00000000-0000-4000-8000-000000000090', public_key: key.public_key, title: { ar: 'مالك المنشأة', en: 'the hotel owner' } }];

/** a page on the stubbed API; `answers` = what voice_submit says, in turn */
async function start(browser, { lang = 'ar', width = 360, height = 740, round = {}, open = null, answers = [{ state: 'ok' }], hash = CODE, reduced = false, touch = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, locale: lang === 'ar' ? 'ar-SA' : 'en-GB', reducedMotion: reduced ? 'reduce' : 'no-preference', hasTouch: touch && width < 800 });
  const page = await ctx.newPage();
  const log = { urls: [], errors: [], open: [], submit: [], referrers: [] };
  page.on('pageerror', (e) => log.errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/voice_|Failed to load resource/.test(m.text() + m.location().url) && log.errors.push(m.text()));
  page.on('request', (r) => { log.urls.push(r.url()); log.referrers.push(r.headers().referer ?? ''); });
  await ctx.route('**/rest/v1/rpc/voice_*', async (r) => {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST' };
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    const fn = r.request().url().split('/').pop();
    const body = r.request().postDataJSON();
    log[fn === 'voice_open' ? 'open' : 'submit'].push({ method: r.request().method(), body, raw: r.request().postData() });
    const say = fn === 'voice_open' ? (open ?? openAnswer({ readers: READERS, ...round })) : answers[Math.min(log.submit.length - 1, answers.length - 1)];
    if (say === 'down') return r.abort();
    return r.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(say) });
  });
  await page.goto(`${BASE}${lang === 'en' ? '/en' : ''}/your-voice/${hash ? `#${hash}` : ''}`);
  await page.waitForSelector('#v-code');
  return { ctx, page, log, lang, t: COPY[lang] };
}
const screen = (page) => page.getAttribute('main', 'data-screen');
const go = async (page, want) => { await page.click('main .v-primary'); if (want) await page.waitForSelector(`main[data-screen="${want}"]`); };
const begin = async (s) => { await go(s.page, 'notice'); await s.page.click('main .v-primary'); await s.page.waitForSelector('.v-progress'); };

async function sane(s, tag, axe = true) {
  const { page } = s;
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  const at = `${tag} · ${await screen(page)}`;
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${at}: horizontal scroll`);
  check((await page.locator('h1').count()) === 1, `${at}: not exactly one h1`);
  const text = await page.evaluate(() => document.body.innerText);
  check(!/[٠-٩۰-۹]/.test(text) && !/undefined|null|\{\w+\}|NaN/.test(text), `${at}: Eastern digits, or an unfilled text`, text.match(/undefined|null|\{\w+\}|NaN/)?.[0]);
  const small = await page.evaluate(() => [...document.querySelectorAll('main button, main input:not([type=radio]):not([type=checkbox]), main select, main textarea, main label:has(input), header a')]
    .filter((e) => e.offsetParent && !e.hidden).map((e) => ({ r: e.getBoundingClientRect(), n: `${e.tagName}.${e.className} ${e.textContent.slice(0, 20)}` })).filter((x) => x.r.height < 43.5 || x.r.width < 43.5).map((x) => `${x.n} ${Math.round(x.r.width)}×${Math.round(x.r.height)}`));
  check(small.length === 0, `${at}: touch targets under 44 px`, small.slice(0, 4).join(' | '));
  // a label's words must stay inside their box (the five answers of a scale at 360 px)
  const cut = await page.evaluate(() => [...document.querySelectorAll('.v-opt span, .v-chip span, .v-primary, legend, h1')].filter((e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect().width > e.clientWidth - (e.matches('.v-scale span') ? 3 : -1); }).map((e) => e.textContent.slice(0, 30)));
  check(cut.length === 0, `${at}: text wider than its box`, cut.join(' | '));
  if (axe) {
    await page.evaluate(AXE);
    const v = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations.map((x) => `${x.impact} ${x.id}: ${x.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`));
    check(v.length === 0, `${at}: axe`, v.join(' ; '));
  }
}
const shoot = async (s, name) => { if (shots) await s.page.screenshot({ path: join(shots, `${name}.png`), fullPage: true }); };

/** the whole way, answering something on every screen */
async function walk(browser, engine, lang, width, type, deep) {
  const tag = `${engine} ${width} ${lang} ${type}`;
  const s = await start(browser, { lang, width, height: width > 1000 ? 860 : 740, round: { type } });
  const { page, log, t } = s;
  const shot = (n) => (deep && shots ? shoot(s, `${lang}-${type}-${width}-${n}`) : undefined);
  check(!page.url().includes('#') && !page.url().includes(CODE), `${tag}: the code is still in the address bar`);
  check((await page.inputValue('#v-code')) === 'QATE-STCA-RD23', `${tag}: the card's code is not filled in`);
  check(plain(await page.locator('main .v-lead').innerText()) === t.card_intro, `${tag}: the card's text`);
  await sane(s, tag, deep);
  await shot('01-card');
  await go(page, 'notice');
  const day = lang === 'ar' ? 'الجمعة 1 يناير 2027' : 'Friday, 1 January 2027';
  const lines = (await page.locator('.v-notice li').allInnerTexts()).map(plain);
  const want = [t.one_day.replace('{date}', day), t.notice_phone, t.notice_identity, t.notice_results, t.notice_readers.replace('{readers}', READERS[0].title[lang]), t.notice_contact.replace('{report_contact}', lang === 'ar' ? 'مديرة الموارد البشرية (تحويلة 000)' : 'the HR manager (ext. 000)')];
  check(JSON.stringify(lines) === JSON.stringify(want), `${tag}: the notice`, lines.join(' / '));
  await sane(s, tag, deep);
  await shot('02-notice');
  await page.click('main .v-primary');
  await page.waitForSelector('.v-progress');
  const seen = [];
  let n = 2;
  const expected = [];
  for (let i = 0; i < 20; i++) {
    const at = await screen(page);
    seen.push(at);
    check(await page.evaluate(() => document.activeElement?.id === 'v-title'), `${tag} · ${at}: the focus is not on the new screen's title`);
    if (at !== 'last') check(await page.locator('.v-skip').isVisible(), `${tag} · ${at}: no «${t.skip}»`);
    // departments and the supervisor open their own questions
    const chips = page.locator('.v-chip');
    if (await chips.count()) { await chips.nth(0).click(); await chips.nth(2).click(); check((await page.locator('.v-group').count()) === 2, `${tag} · ${at}: two departments, two groups`); }
    if (at === 'supervisor') { check((await page.locator('.v-group').count()) === 0, `${tag}: a supervisor's questions before one is chosen`); await page.locator('.v-choice .v-opt').nth(0).click(); check((await page.locator('.v-group [data-q]').count()) === 5, `${tag}: the supervisor's four questions and the comment`); }
    if (at === 'last') {
      await page.selectOption('#v-colleague', { index: 1 });
      check((await page.locator(`#${await page.getAttribute('#v-colleague', 'aria-describedby')}`).innerText()) === t.thanks_hint, `${tag}: the line under the thanks`);
    }
    const first = page.locator('[data-q] .v-scale, [data-q] .v-choice');
    for (let q = 0; q < Math.min(await first.count(), deep ? 99 : 2); q++) await first.nth(q).locator('.v-opt').nth(q % 3).click();
    const box = page.locator('textarea');
    for (let q = 0; q < (await box.count()); q++) { const words = `${lang === 'ar' ? 'ملاحظة سرية' : 'secret note'} ${at} ${q}`; expected.push(words); await box.nth(q).fill(words); }
    if (at !== 'last') check(!(await page.locator('.v-skip').isVisible()), `${tag} · ${at}: «${t.skip}» stays after an answer`);
    await sane(s, tag, deep);
    n++;
    await shot(`${String(n).padStart(2, '0')}-${at}`);
    if (at === 'last') break;
    await page.click('main .v-primary');
    await page.waitForFunction((x) => document.querySelector('main').dataset.screen !== x, at);
  }
  check(seen.join(' ') === (type === 'full' ? 'workplace hotel cleaning upkeep prices service dining staff management supervisor last' : 'workplace hotel people last'), `${tag}: the sections in their order`, seen.join(' '));
  await go(page, 'done');
  check(plain(await page.locator('main').innerText()) === [t.done_title, t.done_text, t.done_action].join(' '), `${tag}: the last screen`, plain(await page.locator('main').innerText()));
  await sane(s, tag, deep);
  await shot(`${String(n + 1).padStart(2, '0')}-done`);
  // what was sent
  const sub = log.submit[0];
  check(log.open.length === 1 && log.submit.length === 1 && sub.method === 'POST' && sub.body.p_code === CODE && Object.keys(sub.body).sort().join() === 'p_answers,p_code,p_comments', `${tag}: one POST to open, one to submit, nothing more in them`);
  check(sub.body.p_answers.every((a) => Object.keys(a).sort().join() === 'q,t,v') && sub.body.p_comments.every((a) => Object.keys(a).sort().join() === 'c,q,t'), `${tag}: an answer is its target, question and value`);
  const opened = await Promise.all(sub.body.p_comments.map((c) => openComment(c.c, '00000000-0000-4000-8000-000000000001', READERS[0].id, priv)));
  check([...opened].sort().join('|') === [...expected].sort().join('|'), `${tag}: the reader's key opens every comment`, `${opened.length} of ${expected.length}`);
  check(!expected.some((x) => sub.raw.includes(x)) && new Set(sub.body.p_comments.map((c) => c.c.ct.length)).size === 1, `${tag}: a comment in plain text, or a length that tells`);
  // what was left behind, and who was asked
  check((await s.ctx.cookies()).length === 0 && (await page.evaluate(async () => localStorage.length + sessionStorage.length + (await indexedDB.databases?.() ?? []).length + (await caches?.keys?.() ?? []).length)) === 0, `${tag}: a cookie or something stored`);
  const own = new URL(BASE).origin;
  const other = log.urls.filter((u) => new URL(u).origin !== own && !u.includes('/rest/v1/rpc/voice_'));
  check(other.length === 0, `${tag}: a request to somebody else`, other.join(' '));
  check(!log.urls.some((u) => u.includes(CODE)) && log.referrers.every((r) => r === ''), `${tag}: the code or a referrer in a request`);
  check(log.errors.length === 0, `${tag}: page errors`, log.errors.join(' | '));
  await s.ctx.close();
}

/** the behaviours, once per engine (phone width) */
async function behaviours(browser, engine) {
  const T = COPY.ar;
  const msg = (page) => page.locator('#v-message').innerText().then(plain);
  // every answer to a card
  for (const [state, want] of [['wrong', T.wrong], ['ended', 'انتهت الجولة. شكرًا لاهتمامك.'], ['not_started', 'لم تبدأ الجولة بعد. يمكنك المشاركة يوم الجمعة 1 يناير 2027.'], ['error', T.failed]]) {
    const s = await start(browser, { open: { state, date: '2027-01-01', test: false } });
    await s.page.click('main .v-primary');
    await s.page.waitForFunction(() => document.querySelector('#v-message')?.textContent);
    check((await msg(s.page)) === want && (await screen(s.page)) === 'card', `${engine}: a card that is «${state}»`, await msg(s.page));
    if (state === 'not_started') { await sane(s, `${engine} ${state}`); await shoot(s, `ar-message-${state}`); }
    await s.ctx.close();
  }
  {
    // no card in the link: typed by hand, small letters and spaces; too short is told at once
    const s = await start(browser, { hash: '' });
    await s.page.click('main .v-primary');
    check((await msg(s.page)) === T.wrong && s.log.open.length === 0, `${engine}: an empty code asks nothing of the server`);
    await s.page.type('#v-code', 'qate stca rd23');
    check((await s.page.inputValue('#v-code')) === 'QATE-STCA-RD23', `${engine}: a typed code gets its hyphens`, await s.page.inputValue('#v-code'));
    await s.page.keyboard.press('Enter');
    await s.page.waitForSelector('main[data-screen=notice]');
    check(s.log.open[0].body.p_code === CODE, `${engine}: the typed code is sent as printed`);
    await s.ctx.close();
  }
  {
    // back, the language, the answers in memory; leaving asks
    const s = await start(browser, { round: { type: 'short' } });
    const { page } = s;
    await begin(s);
    await page.locator('[data-q=work_load] .v-opt').nth(4).click();
    await go(page, 'hotel');
    await page.locator('[data-q=hotel_clean] .v-opt').nth(1).click();
    await page.goBack();
    await page.waitForSelector('main[data-screen=workplace]');
    check(await page.locator('[data-q=work_load] input').nth(4).isChecked(), `${engine}: the phone's Back keeps the answers`);
    await page.click('[data-switch]');
    check((await page.getAttribute('html', 'lang')) === 'en' && (await page.getAttribute('html', 'dir')) === 'ltr' && (await page.locator('[data-q=work_load] input').nth(4).isChecked()) && (await screen(page)) === 'workplace', `${engine}: the language changes in place and keeps the answers`);
    check((await page.locator('legend').first().innerText()) === 'My workload and shifts are reasonable', `${engine}: the questions in English`);
    check((await page.locator('footer').innerText()) === `${LEGAL.entity_en} (${LEGAL.entity_ar})`, `${engine}: the footer follows the language, as on the rest of the English site`, await page.locator('footer').innerText());
    await page.click('[data-switch]');
    let asked = false;
    page.once('dialog', (d) => { asked = d.type() === 'beforeunload'; void d.dismiss(); });
    await page.close({ runBeforeUnload: true }).catch(() => {});
    await page.waitForTimeout(400);
    check(asked, `${engine}: leaving with answers does not ask`);
    await s.ctx.close();
  }
  {
    // a card used before says so only when an evaluation is sent
    const s = await start(browser, { answers: [{ state: 'used' }] });
    await begin(s);
    await s.page.locator('[data-q=work_load] .v-opt').nth(2).click();
    for (let i = 0; i < 3; i++) await s.page.click('main .v-primary');
    await s.page.waitForSelector('main[data-screen=last]');
    await s.page.click('main .v-primary');
    await s.page.waitForFunction(() => document.querySelector('#v-message')?.textContent);
    check((await msg(s.page)) === T.used, `${engine}: a used card, told at sending`, await msg(s.page));
    await s.ctx.close();
  }
  {
    // nothing answered; then the connection falls, then the card turns out to be used
    const s = await start(browser, { answers: ['down', { state: 'used' }] });
    const { page } = s;
    await begin(s);
    for (let i = 0; i < 3; i++) await page.click(i % 2 ? '.v-skip' : 'main .v-primary');
    await page.waitForSelector('main[data-screen=last]');
    await page.click('main .v-primary');
    check((await msg(page)) === T.empty && s.log.submit.length === 0, `${engine}: an empty evaluation is not sent`);
    await page.fill('textarea', 'ملاحظة تبقى');
    await page.click('main .v-primary');
    await page.waitForFunction((x) => document.querySelector('#v-message')?.textContent.replace(/\u00a0/g, ' ') === x, T.failed_send);
    check((await page.inputValue('textarea')) === 'ملاحظة تبقى' && (await page.locator('main .v-primary').innerText()) === 'إعادة المحاولة', `${engine}: a failed send keeps what was written and offers «إعادة المحاولة»`);
    await sane(s, `${engine} failed send`);
    await shoot(s, 'ar-message-retry');
    await page.click('main .v-primary');
    await page.waitForFunction((x) => document.querySelector('#v-message')?.textContent.replace(/\u00a0/g, ' ') === x, 'هذه البطاقة استُخدمت، وغالبًا وصل تقييمك في المحاولة السابقة.').catch(() => {});
    check((await msg(page)) === 'هذه البطاقة استُخدمت، وغالبًا وصل تقييمك في المحاولة السابقة.', `${engine}: «used» on the retry`, await msg(page));
    await s.ctx.close();
  }
  {
    // only what is on the screens is sent
    const s = await start(browser, { round: { type: 'full' } });
    const { page } = s;
    await begin(s);
    await page.locator('[data-q=work_load] .v-opt').nth(3).click();
    await page.locator('[data-q=work_clear] .v-opt').nth(3).click();
    await page.locator('[data-q=work_clear] .v-na').click();
    while ((await screen(page)) !== 'staff') { const at = await screen(page); await page.click('main .v-primary'); await page.waitForFunction((x) => document.querySelector('main').dataset.screen !== x, at); }
    await page.locator('.v-chip').nth(0).click();
    await page.locator('.v-group [data-q=dept_help] .v-opt').nth(0).click();
    await page.locator('.v-group textarea').fill('عن قسم أُلغي اختياره');
    await page.locator('.v-chip').nth(0).click();
    while ((await screen(page)) !== 'supervisor') { const at = await screen(page); await page.click('main .v-primary'); await page.waitForFunction((x) => document.querySelector('main').dataset.screen !== x, at); }
    await page.locator('.v-choice > .v-opt').nth(0).click();
    await page.locator('.v-group [data-q=sup_clear] .v-opt').nth(0).click();
    await page.locator('.v-choice > .v-opt').nth(1).click();
    await page.locator('.v-group [data-q=sup_fair] .v-opt').nth(2).click();
    await go(page, 'last');
    await go(page, 'done');
    const a = s.log.submit[0].body.p_answers.map((x) => `${x.t.split(':')[0]}|${x.q}|${x.v}`).sort().join(' ');
    check(a === 'supervisor|sup_fair|3 workplace|work_load|4' && s.log.submit[0].body.p_comments.length === 0, `${engine}: an unticked department, the first supervisor or «لا ينطبق» was sent`, a);
    await page.goBack().catch(() => {});
    await page.waitForTimeout(150);
    check(!(await page.locator('.v-progress').count()), `${engine}: Back after sending brings the answers back`);
    await s.ctx.close();
  }
  {
    // an unfinished set-up, no reader's key, a round extended into another day, a test round
    const s = await start(browser, { round: { type: 'full', readers: [], supervisors: false, colleagues: false, contact: false, oneDay: false, test: true } });
    const { page } = s;
    await go(page, 'notice');
    const lines = (await page.locator('.v-notice li').allInnerTexts()).map(plain);
    check(JSON.stringify(lines) === JSON.stringify([T.notice_phone, T.notice_identity, T.notice_results]), `${engine}: the lines of an unfinished set-up are left out`, lines.join(' / '));
    check((await page.locator('[data-test]').innerText()) === 'جولة تجريبية', `${engine}: a test round is not marked`);
    await page.click('main .v-primary');
    const seen = [];
    let areas = 0;
    for (;;) {
      const at = await screen(page);
      seen.push(at);
      if (at === 'staff') await page.locator('.v-chip').nth(0).click();
      areas += await page.locator('textarea, select').count();
      if (at === 'last') break;
      await page.click('main .v-primary');
      await page.waitForFunction((x) => document.querySelector('main').dataset.screen !== x, at);
    }
    check(areas === 0 && !seen.includes('supervisor'), `${engine}: a comment field, a colleague or a supervisor without a set-up`, `${areas} ${seen.join(' ')}`);
    await sane(s, `${engine} unfinished`);
    await shoot(s, 'ar-test-round-no-comments-last');
    await s.ctx.close();
  }
  {
    // the keyboard alone, reduced motion
    const s = await start(browser, { reduced: true, touch: false });
    const { page } = s;
    await page.focus('#v-code');
    await page.keyboard.press('Enter');
    await page.waitForSelector('main[data-screen=notice]');
    await page.focus('main .v-primary');
    await page.keyboard.press('Enter');
    await page.waitForSelector('main[data-screen=workplace]');
    await page.focus('[data-q=work_load] input');
    await page.keyboard.press('Space');
    await page.keyboard.press('ArrowDown');
    check(await page.locator('[data-q=work_load] input').nth(1).isChecked(), `${engine}: a scale does not answer to the keyboard`);
    check(await page.evaluate(() => getComputedStyle(document.querySelector('[data-q=work_load] input:focus + span')).outlineStyle !== 'none'), `${engine}: no visible focus on a scale`);
    check(await page.evaluate(() => getComputedStyle(document.querySelector('main')).animationDuration === '0s'), `${engine}: motion under reduced motion`);
    await s.ctx.close();
  }
}

// ── the page as built (no browser) ──
for (const p of ['/your-voice/', '/en/your-voice/']) {
  const html = await fetch(`${BASE}${p}`).then((r) => r.text());
  check(/<meta name="robots" content="noindex/.test(html) && /<meta name="referrer" content="no-referrer"/.test(html), `${p}: noindex and no referrer`);
  const outside = [...html.matchAll(/(?:src|href)="(https?:\/\/[^"]+)"/g)].map((m) => m[1]).filter((u) => !u.startsWith('https://armadaresidence.com/'));
  check(outside.length === 0 && !/googletagmanager|gtag|dataLayer|clarity|turnstile|fbq|localStorage|sessionStorage|document\.cookie/i.test(html), `${p}: an outside address or an analytics word in the page`, outside.join(' '));
  const js = await Promise.all([...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => fetch(new URL(m[1], `${BASE}${p}`)).then((r) => r.text())));
  check(js.length > 0 && !js.some((x) => /localStorage|sessionStorage|document\.cookie|indexedDB|sendBeacon|console\.|googletagmanager|dataLayer/.test(x)), `${p}: its script stores, beacons or logs`);
}
const map = await fetch(`${BASE}/sitemap-0.xml`).then((r) => (r.ok ? r.text() : ''));
const robots = await fetch(`${BASE}/robots.txt`).then((r) => (r.ok ? r.text() : ''));
check(map.includes('<loc>') && !map.includes('your-voice') && !robots.includes('your-voice'), 'the page is in the sitemap or named in robots.txt');
for (const p of ['/', '/en/', '/contact/', '/policies/', '/careers/']) check(!(await fetch(`${BASE}${p}`).then((r) => r.text())).includes('your-voice'), `${p} links to the page`);

const engines = [['chromium', () => chromium.launch({ channel: 'chrome' })], ['webkit', () => webkit.launch()]];
for (const [engine, launch] of engines) {
  let browser;
  try {
    browser = await launch();
  } catch (e) {
    // this machine has no WebKit; GitHub's image does, and there its absence is a failure
    if (engine === 'webkit' && !process.env.CI) { console.log('  (webkit is not installed here: it runs in GitHub Actions)'); continue; }
    throw e;
  }
  const runs = [];
  for (const type of ['short', 'full']) for (const lang of ['ar', 'en']) for (const width of quick ? [360] : [360, 390, 1280]) runs.push([lang, width, type]);
  // three at a time
  await Promise.all([0, 1, 2].map(async (k) => { for (let i = k; i < runs.length; i += 3) { const [lang, width, type] = runs[i]; await walk(browser, engine, lang, width, type, width === 360 || (engine === 'chromium' && width === 1280)); } }));
  await behaviours(browser, engine);
  await browser.close();
  console.log(`  ${engine}: done (${checks} checks so far)`);
}
console.log(fails.length ? `\n✗ your-voice-check: ${fails.length} of ${checks} failed` : `\n✓ your-voice-check: ${checks} checks passed`);
process.exit(fails.length ? 1 : 0);
