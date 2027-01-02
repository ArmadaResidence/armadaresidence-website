// The café menu's cart asks where to bring the order (Ahmed, 31 Dec 2026 — DECISIONS.md 2026-12-31 «The café menu asks for the room»).
// /menu/ and /en/menu/ at 320×568, 375×667, 390×844 and 1440×900 in Chromium, and an iPhone in WebKit:
//   - the question shows only with items in the cart, nothing chosen on a normal visit; ?place=room and ?place=table
//     preselect, any other value does nothing, the guest's own change holds after a reload;
//   - without a choice or its number nothing opens WhatsApp and nothing is copied: the error is shown (role=alert), the
//     field has the focus, the WhatsApp button stays tappable;
//   - the message, sent and copied, character for character: the title is the first line and unchanged (the Guest Hub
//     recognises a cart order by it — isCartMessage is run on every message), the place directly under it, then the items;
//   - Arabic-Indic digits become 0-9, six characters at most, typing keeps the focus, a room number never becomes a table's;
//   - the choice survives the switch between /menu/ and /en/menu/ and «مسح», lives in sessionStorage only (never
//     localStorage, a cookie or the URL) and is gone in a new browser session that still has the cart;
//   - the list of items keeps ≥ 120 px, every new control ≥ 44 px, the send button reachable, no horizontal scroll, no
//     console error, axe on the open cart (empty question, error, filled).
//   node scripts/menu-cart-check.mjs <BASE> [--chromium]   wa.me is answered here: nothing is sent; every other host is
//   aborted. --chromium leaves the iPhone out, on a machine without Playwright's WebKit (CI always runs both);
//   ONLY='390×844 ar,?place= en' narrows the runs.
import { chromium, webkit, devices } from 'playwright';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isCartMessage } from '../supabase/functions/_shared/hub/skills/index.ts';

const BASE = (process.argv[2] || 'http://127.0.0.1:4330').replace(/\/$/, '');
const HOST = new URL(BASE).host;
const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const CAFE = JSON.parse(readFileSync('content/contact.json', 'utf8')).cafe.whatsapp.replace(/\D/g, '');
const T = {
  ar: {
    path: '/menu/', other: '/en/menu/', title: 'طلب من منيو أرمادا ريزيدنس', ask: 'أين نقدّم طلبك؟', picks: ['غرفة', 'طاولة', 'غير ذلك'],
    room: 'رقم الغرفة', table: 'رقم الطاولة', elsewhere: 'المكان: سأوضّحه هنا في المحادثة', qty: 'الكمية', sar: 'ر.س', total: 'الإجمالي',
    errPlace: 'اختر مكان تقديم الطلب أولًا.', errRoom: 'اكتب رقم الغرفة ليصلك الطلب.', errTable: 'اكتب رقم الطاولة ليصلك الطلب.',
  },
  en: {
    path: '/en/menu/', other: '/menu/', title: 'Order from the ARMADA RESIDENCE menu', ask: 'Where should we bring your order?', picks: ['Room', 'Table', 'Other'],
    room: 'Room number', table: 'Table number', elsewhere: 'Place: I will tell you here in the chat', qty: 'Qty', sar: 'SAR', total: 'Total',
    errPlace: 'Choose where to bring your order first.', errRoom: 'Enter your room number so we can bring your order.', errTable: 'Enter your table number so we can bring your order.',
  },
};
let checks = 0;
const fails = [];
const check = (ok, label, detail) => { checks++; if (!ok) fails.push(label + (detail === undefined ? '' : ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`)); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function context(browser, options, tag) {
  const ctx = await browser.newContext({ reducedMotion: 'reduce', ...options });
  ctx.setDefaultTimeout(10000);
  const sent = [], errors = [];
  await ctx.route((u) => u.host !== HOST, (r) => {
    const u = new URL(r.request().url());
    if (u.host !== 'wa.me') return r.abort();
    sent.push({ to: u.pathname.slice(1), text: u.searchParams.get('text') });
    return r.fulfill({ contentType: 'text/html', body: '<title>wa.me stub</title>' });
  });
  await ctx.addInitScript(() => {
    window.__copied = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.__copied.push(t); } } });
  });
  const open = async (path) => {
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/ERR_FAILED|Failed to load resource|access control|due to/i.test(m.text())) errors.push(m.text()); });
    page.on('response', (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
    await go(page, path);
    return page;
  };
  return { ctx, sent, open, done: async () => { check(!errors.length, `${tag}: no page or console error`, errors.slice(0, 4)); await ctx.close(); } };
}
const go = async (page, path) => { await page.goto(BASE + path, { waitUntil: 'domcontentloaded' }); await ready(page); };
const ready = (page) => page.waitForFunction(() => document.querySelectorAll('#s-food .row').length > 1);
const settle = (page) => page.waitForTimeout(120);
// two of the first food item and one of the second, through the page's own + buttons
const fill = (page) => page.evaluate(() => {
  const items = DATA.sections.find((s) => s.id === 'food').items.filter((i) => i.approved && i.price_sar != null && !i.options).slice(0, 2);
  const press = (id) => (document.querySelector(`#s-food .row[data-item="${id}"] .add`) || document.querySelector(`#s-food .row[data-item="${id}"] .qty [data-d="1"]`)).click();
  press(items[0].id); press(items[0].id); press(items[1].id);
  return items.map((i) => ({ id: i.id, ar: i.name_ar, en: i.name_en || i.name_ar, price: i.price_sar }));
});
const state = (page) => page.evaluate(() => {
  const box = document.querySelector('#place'), num = document.querySelector('#placeNum'), err = document.querySelector('#placeErr'), wa = document.querySelector('#waBtn'), a = document.activeElement;
  return {
    shown: !box.hidden, pick: box.querySelector('input[type=radio]:checked')?.value || '', number: num.offsetParent ? num.value : null,
    label: num.offsetParent ? document.querySelector('label[for=placeNum]').textContent : null, error: err.offsetParent ? err.textContent : '', focus: a.id || a.value || a.tagName,
    invalid: num.getAttribute('aria-invalid'), waOff: wa.getAttribute('aria-disabled'), href: wa.getAttribute('href'),
  };
});
const pick = (page, n) => page.locator('#place .pick').nth(n).click();
const message = (L, items, place) => {
  const [a, b] = items, l = L === T.ar ? 'ar' : 'en';
  return `${L.title}\n${place}\n\n• ${a[l]}\n  ${L.qty}: 2 × ${a.price} ${L.sar} = ${2 * a.price} ${L.sar}\n• ${b[l]}\n  ${L.qty}: 1 × ${b.price} ${L.sar} = ${b.price} ${L.sar}\n\n${L.total}: ${2 * a.price + b.price} ${L.sar}`;
};
// taps both buttons and returns what left the page: the WhatsApp request and the copied text. An order that must leave
// is waited for (WebKit opens the new tab late); where nothing may open, half a second is watched
async function sendAndCopy(page, c, leaves) {
  const n = c.sent.length;
  await page.evaluate(() => { window.__copied.length = 0; });
  const popup = c.ctx.waitForEvent('page', { timeout: leaves ? 8000 : 500 }).catch(() => null);
  await page.locator('#waBtn').click();
  const p = await popup;
  if (p) {
    for (let i = 0; i < 80 && c.sent.length === n; i++) await page.waitForTimeout(50);
    await p.close();
  }
  await page.bringToFront();
  await page.locator('#copyBtn').click();
  await settle(page);
  return { opened: !!p, sent: c.sent.slice(n), copied: await page.evaluate(() => window.__copied.slice()) };
}
async function axe(page, label) {
  await page.evaluate(AXE);
  const v = await page.evaluate(async () => (await axe.run('#drawer', { resultTypes: ['violations'] })).violations.filter((x) => ['serious', 'critical'].includes(x.impact)).map((x) => `${x.id}: ${x.nodes.map((n) => n.target).join(' ')}`));
  check(!v.length, `${label}: axe on the open cart`, v);
}
async function geometry(page, label) {
  const g = await page.evaluate(() => {
    const d = document.querySelector('#drawer'), wa = document.querySelector('#waBtn');
    d.scrollTop = 0;
    const list = document.querySelector('#cartList').getBoundingClientRect().height;
    const small = [...document.querySelectorAll('#place .pick span, #placeNum, #waBtn, #copyBtn')].filter((e) => e.offsetParent).filter((e) => e.getBoundingClientRect().height < 44).map((e) => e.id || e.textContent);
    wa.scrollIntoView({ block: 'nearest' });
    const w = wa.getBoundingClientRect(), hit = document.elementFromPoint(w.left + w.width / 2, w.top + w.height / 2);
    return { list: Math.round(list), small, reachable: w.top >= 0 && w.bottom <= innerHeight + 0.5 && wa.contains(hit), over: Math.max(document.documentElement.scrollWidth - innerWidth, d.scrollWidth - d.clientWidth), font: parseFloat(getComputedStyle(document.querySelector('#placeNum')).fontSize) };
  });
  check(g.list >= 120, `${label}: the list of items keeps ≥ 120 px`, `${g.list}px`);
  check(!g.small.length, `${label}: every control ≥ 44 px`, g.small);
  check(g.reachable, `${label}: the send button can be reached`);
  check(g.over <= 0, `${label}: no horizontal scroll`, `${g.over}px`);
  check(g.font >= 16, `${label}: the number field ≥ 16 px (no zoom on an iPhone)`, `${g.font}px`);
}

async function scenario(browser, lang, options, name) {
  const L = T[lang], tag = `${name} ${lang}`, storage = [];
  const c = await context(browser, options, tag);
  const page = await c.open(L.path);
  let s = await state(page);
  check(!s.shown, `${tag}: no question with an empty cart`, s);
  const items = await fill(page);
  await page.locator('#cartBtn').click();
  await page.waitForTimeout(450);
  s = await state(page);
  check(s.shown && s.pick === '' && s.number === null && s.error === '', `${tag}: the question shows, nothing chosen`, s);
  const words = await page.evaluate(() => [document.querySelector('#place legend').textContent, ...[...document.querySelectorAll('#place .pick')].map((e) => e.textContent)]);
  check(same(words, [L.ask, ...L.picks]), `${tag}: the question's words`, words);
  check(s.waOff === 'false' && s.href === '#', `${tag}: the button is tappable and its link holds no order yet`, s);
  await geometry(page, `${tag}, asked`);
  await axe(page, `${tag}, asked`);

  // nothing chosen, then a room and a table without a number, then letters only
  const blocked = async (label, error, focus) => {
    const out = await sendAndCopy(page, c, false);
    const x = await state(page);
    check(!out.opened && !out.sent.length && !out.copied.length, `${tag}: ${label} — nothing sent, nothing copied`, out);
    check(x.error === error, `${tag}: ${label} — the error`, x.error);
    check(x.focus === focus, `${tag}: ${label} — the focus`, x.focus);
  };
  await blocked('no choice', L.errPlace, 'room');
  check(await page.evaluate(() => document.querySelector('#placeErr').getAttribute('role') === 'alert' && document.querySelector('#placeNum').getAttribute('aria-describedby') === 'placeErr'), `${tag}: the error is announced`);
  await pick(page, 1);
  s = await state(page);
  check(s.pick === 'table' && s.number === '' && s.label === L.table && s.error === '', `${tag}: a table asks for its number, the error is gone`, s);
  await blocked('no table number', L.errTable, 'placeNum');
  await pick(page, 0);
  s = await state(page);
  check(s.pick === 'room' && s.number === '' && s.label === L.room && s.error === '', `${tag}: a room asks for its number`, s);
  await page.locator('#placeNum').fill('  - ');
  await blocked('no digit in the number', L.errRoom, 'placeNum');
  check((await state(page)).invalid === 'true', `${tag}: the field is marked invalid`);
  await geometry(page, `${tag}, error`);
  await axe(page, `${tag}, error`);

  // the room, typed on an Arabic keyboard
  await page.locator('#placeNum').fill('');
  await page.locator('#placeNum').pressSequentially('٢٠٥');
  s = await state(page);
  check(s.number === '205' && s.focus === 'placeNum' && s.error === '' && s.invalid === 'false', `${tag}: ٢٠٥ becomes 205, the focus stays, the error goes`, s);
  await geometry(page, `${tag}, room`);
  await axe(page, `${tag}, room`);
  const sentAs = async (label, place) => {
    const want = message(L, items, place), out = await sendAndCopy(page, c, true);
    check(same(out.sent, [{ to: CAFE, text: want }]), `${tag}: ${label} — the WhatsApp message`, out.sent);
    check(same(out.copied, [want]), `${tag}: ${label} — the copied text`, out.copied);
    check(isCartMessage(out.sent[0]?.text || '') && (out.sent[0]?.text || '').split('\n')[0] === L.title, `${tag}: ${label} — the Guest Hub still recognises the order`);
  };
  await sentAs('room 205', `${L.room}: 205`);
  // one digit changed in the middle: the caret and the focus stay, the link follows
  await page.locator('#placeNum').press('Home');
  await page.keyboard.press('Delete');
  await page.keyboard.type('٣');
  check(await page.evaluate(() => document.activeElement.id === 'placeNum' && document.activeElement.selectionStart === 1), `${tag}: the caret stays where the guest types`);
  await sentAs('room 305', `${L.room}: 305`);
  await page.locator('#placeNum').fill('');
  await page.locator('#placeNum').pressSequentially('۱۲۳٤٥٦٧٨');
  check((await state(page)).number === '123456', `${tag}: six characters at most`, (await state(page)).number);
  await page.locator('#placeNum').fill(' 205 ');
  await page.evaluate(() => { document.querySelector('#cartList .qty [data-d="1"]').click(); document.querySelector('#cartList .qty [data-d="-1"]').click(); });
  check((await state(page)).number.trim() === '205', `${tag}: a change in the cart keeps the number`);
  await sentAs('room 205 with spaces around it', `${L.room}: 205`);
  await pick(page, 1);
  check((await state(page)).number === '', `${tag}: a room number does not become a table number`);
  await page.locator('#placeNum').fill('7');
  await sentAs('table 7', `${L.table}: 7`);
  await pick(page, 2);
  check((await state(page)).number === null, `${tag}: «${L.picks[2]}» asks for no number`);
  await sentAs('other', L.elsewhere);
  await pick(page, 0);
  check((await state(page)).number.trim() === '205', `${tag}: back to the room, its number is still there`);

  // where it is kept (the address without its origin: the server's random port may itself hold 205 — :37205, 2 Jan 2027)
  storage.push(...await page.evaluate(() => [JSON.stringify(localStorage), document.cookie, location.pathname + location.search + location.hash, JSON.stringify(sessionStorage)]));
  check(!/205|place|room/i.test(storage[0] + storage[1] + storage[2]) && /205/.test(storage[3]), `${tag}: kept in sessionStorage only`, storage);
  // «مسح» empties the cart and keeps the place
  await page.locator('#clearBtn').click();
  s = await state(page);
  check(!s.shown && s.waOff === 'true', `${tag}: clearing the cart hides the question`, s);
  await fill(page);
  s = await state(page);
  check(s.pick === 'room' && /205/.test(await page.evaluate(() => document.querySelector('#placeNum').value)), `${tag}: clearing the cart keeps the place`, s);
  // the other language's page, in the same tab, through the bar's own link (the site copy) — then the page's own switch
  await page.locator('.site-bar__lang').click();
  await page.waitForURL((u) => u.pathname.endsWith(L.other) && !u.pathname.endsWith(L.path === '/menu/' ? '/x' : '/en/menu/'));
  await ready(page);
  const link = () => page.evaluate(() => new URL(document.querySelector('#waBtn').href).searchParams.get('text').split('\n')[1]);
  check(/: 205$/.test(await link()), `${tag}: the place survives the switch to ${L.other}`, await link());
  for (const [id, want] of [['#langEn', `${T.en.room}: 205`], ['#langAr', `${T.ar.room}: 205`]]) {
    await page.locator(id).click();
    check((await link()) === want, `${tag}: the message follows the language button ${id}`, await link());
  }
  // a new browser session with the same cart (localStorage kept, sessionStorage gone)
  const saved = await c.ctx.storageState();
  await c.done();
  const later = await context(browser, { ...options, storageState: saved }, `${tag}, later`);
  const again = await later.open(L.path);
  s = await state(again);
  check(s.shown && s.pick === '' && s.number === null, `${tag}: a new session has the cart and asks again`, s);
  await later.done();
}

async function preselect(browser, lang) {
  const L = T[lang], tag = `?place= ${lang}`;
  for (const [q, want] of [['room', 'room'], ['table', 'table'], ['abc', ''], ['other', ''], ['', '']]) {
    const c = await context(browser, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, `${tag}${q}`);
    const page = await c.open(`${L.path}?place=${q}`);
    await fill(page);
    await page.locator('#cartBtn').click();
    await page.waitForTimeout(450);
    let s = await state(page);
    check(s.pick === want && (want ? s.number === '' && s.label === L[want] : s.number === null) && s.error === '', `${tag}${q}: ${want || 'nothing'} preselected`, s);
    if (q === 'room') {
      await pick(page, 1);
      await page.locator('#placeNum').fill('7');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await ready(page);
      s = await state(page);
      check(s.pick === 'table', `${tag}room: the guest's own choice holds after a reload`, s);
      await go(page, `${L.path}?place=table`);
      await go(page, `${L.path}?place=room`);
      check((await state(page)).pick === 'room', `${tag}room: another code scanned in the same tab is followed`, await state(page));
    }
    await c.done();
  }
}

const phone = (width, height) => ({ viewport: { width, height }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
const CHROMIUM_ONLY = process.argv.includes('--chromium');
const browsers = { chromium: await chromium.launch({ channel: 'chrome' }), ...(CHROMIUM_ONLY ? {} : { webkit: await webkit.launch() }) };
const jobs = [];
for (const lang of ['ar', 'en']) {
  for (const [name, options] of [['320×568', phone(320, 568)], ['375×667', phone(375, 667)], ['390×844', phone(390, 844)], ['1440×900', { viewport: { width: 1440, height: 900 } }]]) jobs.push([`${name} ${lang}`, () => scenario(browsers.chromium, lang, options, name)]);
  if (!CHROMIUM_ONLY) jobs.push([`iPhone ${lang}`, () => scenario(browsers.webkit, lang, devices['iPhone 14'], 'iPhone (WebKit)')]);
  jobs.push([`?place= ${lang}`, () => preselect(browsers.chromium, lang)]);
}
const ONLY = (process.env.ONLY || '').split(',').filter(Boolean);
if (ONLY.length) jobs.splice(0, jobs.length, ...jobs.filter(([name]) => ONLY.includes(name)));
if (!jobs.length) { console.error('menu-cart-check: ONLY matched nothing'); process.exit(1); }
// On a machine that has not run WebKit yet its FIRST frame takes 5 to 11 seconds (measured 1 Jan 2027 on fresh runners; the next
// page: 1 to 3) — longer than the 10 seconds a tap may take, so the first «السلة» tap failed on one fresh runner in three. The
// browser draws the menu once here, before anything is judged; every check and every limit after it stays as it is
if (browsers.webkit && jobs.some(([name]) => name.startsWith('iPhone'))) {
  const t0 = Date.now();
  const ctx = await browsers.webkit.newContext({ ...devices['iPhone 14'], reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await ctx.route((u) => u.host !== HOST, (r) => r.abort());
  await page.goto(BASE + '/menu/', { waitUntil: 'domcontentloaded' });
  const frames = page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok(true))))).catch(() => false);
  let timer;
  const drawn = await Promise.race([frames, new Promise((ok) => { timer = setTimeout(() => ok(false), 60000); })]);
  clearTimeout(timer);
  await ctx.close();
  check(drawn === true, 'iPhone: WebKit draws the menu within a minute');
  console.log(`menu-cart-check: WebKit's first frame after ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}
await Promise.all([0, 1, 2].map(async () => { for (let j; (j = jobs.shift());) await j[1]().catch((e) => check(false, `${j[0]}: stopped`, String(e.message).split('\n').slice(0, 12).join(' | '))); }));
await Promise.all(Object.values(browsers).map((b) => b.close()));
console.log(`menu-cart-check: ${checks - fails.length} / ${checks}${CHROMIUM_ONLY ? ' (Chromium only — no iPhone)' : ''}`);
for (const f of fails) console.log(`  FAIL ${f}`);
process.exit(fails.length ? 1 : 0);
