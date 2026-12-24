// Guest Hub — Malay and Indonesian guests (Ahmed, 24 Dec 2026; DECISIONS.md 2026-12-24 «Malay and Indonesian guests»). OFFLINE and fast
// (FAST_CHECKS): no model is called, nothing is stored or sent.
//   A  docs/guest-hub/copy-ms-id.md: every fixed line has its row, the Arabic and English equal their sources, the placeholders are
//      the same in the four languages, buttons ≤ 20 characters (list titles ≤ 24), no forbidden term, no opt-out word;
//   B  the language reader: samples, and no Arabic or English message of the whole bank is ever read as Malay / Indonesian;
//   C  gloss: the dates, nights, meals and answers of a guest read by the code's own readers;
//   D  the engine with the switch OFF = before (a Malay / Indonesian guest is a third language; the replies identical), and ON:
//      Arabic and English conversations identical to OFF, a whole booking in each language, a salaam, a switch of language;
//   E  the output guard in both languages; F the comments; G the switch, the migration = its generator, the wiring; H the lab items;
//   I  our words in the replies the model writes (24 Dec 2026): the instructions, the ban on «serviced apartment» in any reply, the lab.
//   node scripts/hub-msid-check.mjs [--print]
import { readFileSync, readdirSync } from 'node:fs';
import { runTurn } from '../supabase/functions/_shared/hub/engine.ts';
import { claimOf, freshState, runItem, withBankDates } from '../supabase/functions/_shared/hub/eval.ts';
import { COPY, fixed, greeting } from '../supabase/functions/_shared/hub/copy.ts';
import { commentVariants, extraDate, extraDeletion, gloss, languageBlock, latinSalaam, MSID, pick, resolveExtra } from '../supabase/functions/_shared/hub/lang.ts';
import { bannedTerms, guard, MSID_WORDING, retryReason, SERVICED_TERMS, wordingOnly } from '../supabase/functions/_shared/hub/guard.ts';
import { commentLanguage, complaintNotice, gradeComment, plan, publicGuard } from '../supabase/functions/_shared/hub/comments.ts';
import { composeSystem, suggestSystem } from '../supabase/functions/_shared/hub/compose/index.ts';
import { grade } from '../supabase/functions/_shared/hub/grade.ts';
import { cancelButtonTitles, cancelConfirmations, cancelTap } from '../supabase/functions/_shared/hub/cancel.ts';
import { route } from '../supabase/functions/_shared/hub/webhook.ts';
import { turnFlags } from '../supabase/functions/_shared/hub/context.ts';
import { isOptOut } from '../supabase/functions/wa-automation/templates.ts';
import { longDate } from '../supabase/functions/booking-request/email.ts';
import { sarText } from '../supabase/functions/booking-request/rules.ts';
import { CONTENT, claimFor, knowledgeFor } from './hub-fixtures-lib.mjs';
import { msIdRows, parseMsId } from './hub-text-lib.mjs';
import { ITEMS, OUT_PATH, migration } from './hub-extra-languages-migration.mjs';
import { FIX, OUT_PATH as BANK_PATH, migration as bankMigration } from './hub-msid-bank-migration.mjs';

let n = 0;
const fails = [];
const check = (ok, msg) => {
  n++;
  if (!ok) fails.push(msg);
};
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const PRINT = process.argv.includes('--print');
const XL = ['ms', 'id'];

// ── A. the review file ──
{
  const rows = msIdRows();
  const by = new Map(rows.map((r) => [r.key, r]));
  check(rows.length === by.size, 'A1 every key once');
  const text = JSON.parse(read('supabase/functions/_shared/hub/text.generated.json'));
  check(JSON.stringify({ ...parseMsId(), system: text.msid.system }) === JSON.stringify(text.msid), 'A2 text.generated.json is current (node scripts/hub-text-build.mjs)');
  const want = [];
  for (const [k, v] of Object.entries(text.copy)) {
    if (k.startsWith('email_')) continue;
    if (Array.isArray(v.ar)) v.ar.forEach((x, i) => want.push([`${k}.${i}`, x, v.en[i]]));
    else want.push([k, v.ar, v.en]);
    for (const s of ['extra', 'buttons']) if (v[s]) v[s].ar.forEach((x, i) => want.push([`${k}.${s}.${i}`, x, v[s].en[i]]));
  }
  const cell = (s) => String(s ?? '—').replace(/\|/g, '/');
  for (const [k, ar, en] of want) {
    const r = by.get(k);
    check(!!r, `A3 ${k}: no row in copy-ms-id.md`);
    if (r) check(r.ar === cell(ar) && r.en === cell(en), `A3 ${k}: the Arabic / English column differs from copy.md`);
  }
  // the website's lines, the reasons, the cancel phrases and the approved public comment replies
  const site = [['line.cancellation', CONTENT.cancellation_line.ar, CONTENT.cancellation_line.en], ['line.instant_badge', CONTENT.quote.ar.instant_badge, CONTENT.quote.en.instant_badge],
    ['line.request_badge', CONTENT.quote.ar.request_badge, CONTENT.quote.en.request_badge], ...Object.keys(CONTENT.quote_reasons.en).map((k) => [`reason.${k}`, CONTENT.quote_reasons.ar[k], CONTENT.quote_reasons.en[k]]),
    ...Object.entries(CONTENT.cancel_reasons.reasons).filter(([k]) => k !== 'test_booking').map(([k, v]) => [`cancel.${k}`, v.guest_ar, v.guest_en])];
  for (const [k, ar, en] of site) check(by.get(k)?.ar === cell(ar) && by.get(k)?.en === cell(en), `A4 ${k}: differs from content/`);
  const pub = JSON.parse(/set texts = \$s2e\$([\s\S]*?)\$s2e\$/.exec(read('supabase/migrations/20261126500000_guest_hub_s2e.sql'))[1]).public;
  for (const c of ['question', 'price', 'complaint', 'praise']) pub[c].ar.forEach((x, i) => check(by.get(`comment.${c}.${i}`)?.ar === x && by.get(`comment.${c}.${i}`)?.en === pub[c].en[i], `A5 comment.${c}.${i}: differs from the approved text`));
  // the room types the site shows today, by the dashboard's English names (content/rooms.json is the seed)
  for (const r of CONTENT.rooms ?? []) check(!!MSID.names[r.name_en], `A6 «${r.name_en}» (rooms.json) has no translation`);
  const ph = (s) => [...new Set(String(s).match(/\{[a-z_]+\}/g) ?? [])].sort().join();
  const LIST = /^(price_from_ask\.extra|package_pick\.extra)/;
  const OPT = [];
  for (const r of rows) {
    if (r.key === 'third_language' || r.key === 'third_language_extra') continue;
    for (const L of XL) {
      const t = r[L];
      check(!!t && t !== '—', `A7 ${r.key}.${L}: empty`);
      check(ph(t) === ph(r.en === '—' ? r.ar : r.en), `A8 ${r.key}.${L}: the placeholders differ (${ph(t)} / ${ph(r.en)})`);
      // «لدي سؤال» is the guest's own words, on a button
      if (r.key !== 'quick_branch.1') check(!/(?:ber)?servis\b|serviced|deposit|cagaran|jaminan|uang muka|kolam renang|\bspa\b|\bgim\b|\bsaya\b|\baku\b|[\u0600-\u06FF٠-٩]/i.test(t), `A9 ${r.key}.${L}: a forbidden term — ${t}`);
      // «semalam» is also "yesterday" (Ahmed, 24 Dec 2026): a night's price is «untuk satu malam»
      if (L === 'ms') check(!/\bsemalam\b/i.test(t), `A9 ${r.key}.ms: «semalam» also means yesterday — ${t}`);
      if (L === 'id') check(!/(?:tanggal|hari|akan) (?:keluar|keberangkatan)\b/i.test(t), `A9 ${r.key}.id: the departure is «check-out» — ${t}`);
      else check(!/(?:tarikh|hari|akan) (?:keluar|pelepasan)\b/i.test(t), `A9 ${r.key}.ms: the departure is «daftar keluar» — ${t}`);
      check(!/\b(?:Iyab|Iyaab)\b/.test(t) && !/[«»]/.test(t), `A9 ${r.key}.${L}: «إياب» is "Eyab", no Arabic quotes`);
      if (isOptOut(t)) OPT.push(`${r.key}.${L}`);
    }
    check(/^(?:بانتظار المراجعة|معتمد — .+)$/.test(r.status), `A10 ${r.key}: status «${r.status}»`);
  }
  check(!OPT.length, `A11 an opt-out word as a title: ${OPT.join()}`);
  for (const [k, v] of Object.entries(COPY)) for (const s of ['extra', 'buttons', '']) {
    const t = s ? v[s] : k.startsWith('btn_') || k === 'cards_more_btn' || k.startsWith('quick_') || k === 'event_add_button' || k === 'event_no_button' ? v : null;
    if (!t?.en) continue;
    const arr = (x) => (Array.isArray(x) ? x : [x]);
    if (!arr(t.en).every((x) => [...x].length <= 24)) continue; // sentences, not titles
    const max = LIST.test(`${k}.${s}`) || arr(t.en).some((x) => [...x].length > 20) ? 24 : 20;
    for (const L of XL) arr(t[L]).forEach((x, i) => check([...x].length <= max, `A12 ${k}.${s}.${i}.${L}: ${[...x].length} > ${max} characters — ${x}`));
  }
  for (const L of XL) {
    const s = pick(L, CONTENT.cancellation_line.ar, CONTENT.cancellation_line.en);
    check(L === 'ms' ? /percuma sehingga pukul 2:00 petang pada hari ketibaan/.test(s) && /tidak hadir, anda akan dicaj untuk malam pertama/.test(s) : /gratis hingga pukul 14\.00 pada hari kedatangan/.test(s) && /tidak datang, Anda akan dikenakan biaya malam pertama/.test(s), `A13 the cancellation policy says it all — ${s}`);
  }
}

// ── B. which language ──
{
  const S = [[['Berapa harga per malam?'], 'other:id', null, 'id'], [['Ada bilik kosong esok?'], 'other:id', null, 'ms'], [['Boleh tahu harga untuk 2 orang?'], 'other:ms', null, 'ms'], [['Berapa harga?'], 'other', null, 'id'],
    [['Berapa harga untuk dua orang?'], 'other:id', 'ms', 'ms'], [['ok'], 'en', 'ms', 'ms'], [['Ahmad bin Ali'], 'en', 'ms', 'ms'], [['10 Feb'], 'en', 'id', 'id'], [['How much is the room?'], 'en', 'ms', null], [['بكم الغرفة'], 'ar', 'ms', null],
    [['کیا کمرہ دستیاب ہے؟'], 'other:ur', null, null], [['Magkano po ang room?'], 'other:tl', null, null], [['kamre ka kiraya kitna hai'], 'other', null, null], [['Combien coûte la chambre pour deux personnes ?'], 'other:fr', null, null],
    [['Hotel ne kadar?'], 'other:tr', 'id', null], [['Terima kasih'], 'other:ms', 'id', 'id'], [['Saya mau pesan kamar'], null, null, 'id'], [['Saya nak tempah bilik'], null, null, 'ms'], [['👍'], 'en', 'id', 'id']];
  for (const [t, m, p, w] of S) check(resolveExtra(t, m, p) === w, `B1 ${JSON.stringify(t)} (${m}, ${p}) → ${resolveExtra(t, m, p)}, expected ${w}`);
  const bad = [];
  let seen = 0;
  for (const f of readdirSync(new URL('../tests/hub-bank/', import.meta.url)).filter((x) => x.endsWith('.jsonl') && x !== 'conversations-msid.jsonl')) {
    for (const l of read(`tests/hub-bank/${f}`).split('\n').filter((x) => x.trim())) {
      const q = JSON.parse(l);
      if (!['ar', 'en'].includes(q.language)) continue;
      for (const m of q.messages ?? []) if (typeof m === 'string' && !/^\[/.test(m)) {
        seen++;
        for (const model of [q.language, null]) if (resolveExtra([m], model, null)) bad.push(`${q.id}: ${m}`);
      }
    }
  }
  check(seen > 400 && !bad.length, `B2 none of the bank's ${seen} Arabic / English messages is read as Malay or Indonesian: ${bad.slice(0, 5).join(' | ')}`);
  check(latinSalaam('Assalamualaikum, ada bilik?') && latinSalaam("Assalamu'alaikum") && !latinSalaam('Salam sejahtera kepada semua'), 'B3 the salaam in Latin letters');
  check(['padam data saya', 'Tolong padamkan data saya', 'hapus data pribadi saya.', 'Mohon hapus data saya'].every(extraDeletion) && !['data saya salah', 'hapus tempahan saya', 'saya mahu data'].some(extraDeletion), 'B4 the deletion request');
}

// ── C. gloss ──
{
  const G = [['ms', 'Dari 10 hingga 12 Februari, 2 orang dewasa', 'from 10 to 12 february, 2 adults'], ['ms', '10hb sampai 12hb Februari', 'the 10 to the 12 february'], ['id', 'tanggal 10 sampai 12 Februari', 'on 10 to 12 february'],
    ['ms', 'esok, dua malam', 'tomorrow, 2 nights'], ['id', 'besok sampai lusa', 'tomorrow to day after tomorrow'], ['id', 'malam Jumat', 'night of friday'], ['ms', 'Khamis depan', 'next thursday'], ['id', 'hari Minggu, 3 malam', 'sunday, 3 nights'],
    ['id', 'minggu depan', 'next week'], ['ms', 'makan malam', 'dinner'], ['ms', 'Tanpa makanan', 'no meals'], ['id', 'Tanpa makan', 'no meals'], ['ms', 'Tanpa pelan makan', 'no meals'], ['id', 'Tanpa paket makan', 'no meals'], ['id', 'ya', 'yes'], ['ms', 'boleh', 'yes'], ['id', 'tidak, terima kasih', 'no thanks'],
    ['ms', 'terima kasih atas kerjasama anda', 'terima kasih atas kerjasama anda'], ['id', 'Ada diskon?', 'Ada discount?'], ['ms', 'rombongan 30 orang', 'group 30 people']];
  for (const [l, t, w] of G) check(gloss(t, l) === w, `C1 ${l} «${t}» → «${gloss(t, l)}», expected «${w}»`);
  check(turnFlags([gloss('Perusahaan kami ingin menjalin kerja sama dengan hotel Anda', 'id')]).partnership === true && turnFlags([gloss('syarikat kami ingin menjalin kerjasama dengan hotel anda', 'ms')]).partnership === true, 'C2 a partnership is recognised');
  check(!turnFlags([gloss('terima kasih atas kerjasama anda', 'ms')]).partnership, 'C2 … never «thank you for your cooperation»');
  check(extraDate('2027-04-08', 'ms') === 'Khamis, 8 April 2027' && extraDate('2027-04-11', 'id') === 'Minggu, 11 April 2027' && extraDate('2026-12-31', 'ms', '2026-12-24') === 'Khamis, 31 Disember', 'C3 the dates');
}

// ── D. the engine ──
const ROOMS = [['king-room', 'غرفة بسرير كينج', 'King Room', 2, 1], ['twin-room', 'غرفة سريرين منفصلين', 'Twin Room', 2, 0], ['two-bedroom-suite', 'جناح بغرفتي نوم', 'Two-Bedroom Suite', 4, 1]]
  .map(([key, ar, en, cap, beds], i) => ({ branch: 'airport-road', key, name_ar: ar, name_en: en, size_m2: 30 + i, bed_ar: 'سرير كينج', bed_en: 'King bed', capacity: cap, extra_beds_max: beds, bookable: true, sort: i }));
const PLANS = [['room_only', 'الغرفة فقط', 'Room only', 0], ['bed_and_breakfast', 'شامل الإفطار', 'Breakfast included', 40], ['half_board', 'نصف إقامة', 'Half board', 160], ['full_board', 'إقامة كاملة', 'Full board', 270], ['dinner_only', 'العشاء فقط', 'Dinner only', 120]]
  .map(([code, name_ar, name_en, night]) => ({ code, name_ar, name_en, meals: code === 'room_only' ? [] : ['x'], ok: true, reason: null, per_night: night, meals_total: night * 2, discount_pct: null }));
const adapter = (opts = {}) => {
  const calls = [];
  return { calls, source: 'fixture', roomTypes: async (b) => (b === 'airport-road' ? ROOMS : []), fromPrice: async () => 300, altDates: async () => [],
    ...(opts.plans ? { mealPlans: async () => PLANS } : {}),
    quote: async (s) => {
      calls.push(['quote', s]);
      return { kind: 'quote', total: 600 + ROOMS.findIndex((r) => r.key === s.room_type) * 100, base_total: null, instant: true, reason: null, nights: [{ date: s.check_in, price: 300 }, { date: s.check_in, price: 300 }], offer: null, promo: null };
    },
    book: async (d) => { calls.push(['book', d]); return { kind: 'confirmed', ref: d.ref, total: 600, booking: { status: 'confirmed', ref: d.ref, id: 'r1' } }; } };
};
const U = (o = {}) => ({ kind: 'booking', sensitive: null, ack_only: false, intents: ['stay_booking'], topics: ['booking_new'], new_topic_hint: null, branch: null, check_in: null, check_out: null, nights: null, dates_text: null, dates_calendar: null,
  room_type: null, breakfast: null, adults: null, children: null, child_ages: null, extra_beds: null, rooms_count: null, guest_name: null, booking_ref: null, language: 'en', complaint: false, confidence: { kind: 0.95, intents: 0.95 }, ...o });
const model = (script, replies = []) => {
  // a list in order, or [the guest's words, the understanding] pairs matched on the latest words (last pair first)
  const q = Array.isArray(script[0]) ? null : [...script];
  const next = (c) => (q ? q.shift() : [...script].reverse().find(([w]) => c.user.includes(w))?.[1]);
  const w = [...replies];
  const seen = [];
  return Object.assign(async (c) => {
    seen.push(c);
    const ok = (text) => ({ ok: true, text, input_tokens: 10, output_tokens: 5, latency_ms: 1 });
    if (c.layer === 'understand' || c.layer === 'tag') return ok(JSON.stringify(next(c) ?? U()));
    if (c.layer === 'compose') return ok(JSON.stringify({ reply: w.shift() ?? '', used_card_ids: [], unanswered: [] }));
    return { ok: false, text: '', input_tokens: 0, output_tokens: 0, latency_ms: 1, error: 'other' };
  }, { seen });
};
const base = claimFor({ id: 'msid', unit: 'airport-road', language: 'en', messages: ['x'] });
const CTX = (on) => ({ unit: { ...base.unit, skills: ['shared_knowledge', 'stay_services', 'room_booking'] }, channel: base.channel, licences: base.licences, topics: base.topics, forbidden: base.forbidden, today: '2026-12-24', fees: base.fees,
  settings: { ...base.settings, show_prices: true, instant_booking: true, limits: { max_nights: 90, same_day_cutoff: '23:45' }, ...(on === undefined ? {} : { extra_languages: on }) } });
const deps = (a, m) => ({ model: m, knowledge: async (u, t, L, b) => { check(L === 'ar' || L === 'en', `D0 the knowledge is read in Arabic or English (${L})`); return knowledgeFor(u, t, L, b); }, offers: async () => [], adapter: a, content: CONTENT,
  longDate: (iso, L) => longDate(CONTENT, iso, L), sarText: (x, L) => sarText(x, L), covers: async () => ({}) });
const item = (messages, language, context = {}) => ({ key: 'msid', unit_key: 'airport-road', language, messages, context, expect: { action: 'conversation', steps: messages.map(() => ({ outcome: 'any' })) } });
const bodies = (f) => f.messages.map((m) => m.body).join('\n');
const strip = (f) => JSON.stringify({ ...f, guest_language: undefined, draft: f.draft ? { ...f.draft, id: 'x' } : null, models: undefined }).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, 'uuid').replace(/AR-\d{8}-[A-Z0-9]{4,8}/g, 'REF').replace(/"at":"[^"]+"/g, '"at":"now"');

// OFF: a Malay / Indonesian guest is a third language, exactly the engine without the setting
for (const [lang, msg] of [['ms', 'Berapa harga bilik di Airport Road esok?'], ['id', 'Apakah ada kamar kosong untuk besok?']]) {
  const u = U({ language: `other:${lang}`, intents: ['price_question'], kind: 'hotel_question' });
  const run = async (on) => (await runTurn(claimOf(CTX(on), { key: 'x', language: lang, context: {} }, msg, freshState(), null, 0), deps(adapter(), model([u])))).finish;
  const [none, off] = [await run(undefined), await run(false)];
  check(strip(none) === strip(off) && off.guest_language === undefined, `D1 ${lang}: switch off = no setting at all`);
  check(off.reason === 'third_language' && off.messages.length === 1 && off.messages[0].body === `${COPY.third_language.ar}\n${COPY.third_language.en}`.trim() || off.messages[0]?.body.includes(COPY.third_language.en), `D1 ${lang}: switch off → the fixed bilingual line and the team — ${bodies(off)}`);
}
// a language still not supported (Urdu): OFF the line of copy.md as it is, ON the line that names the four languages (Ahmed, 24 Dec 2026)
{
  const go = async (on) => (await runTurn(claimOf(CTX(on), { key: 'x', language: 'ur', context: {} }, 'کیا آپ کے پاس کمرہ دستیاب ہے؟', freshState(), null, 0), deps(adapter(), model([U({ language: 'other:ur', intents: ['availability_question'], kind: 'hotel_question' })])))).finish;
  const [none, off, on] = [await go(undefined), await go(false), await go(true)];
  const line = (k) => `${COPY[k].ar}\n${COPY[k].en}`;
  check(strip(none) === strip(off) && off.reason === 'third_language' && bodies(off).endsWith(line('third_language')) && !/Malay|الملايوية/.test(bodies(off)), `D1b off: the third-language line as before — ${bodies(off)}`);
  check(on.reason === 'third_language' && bodies(on).endsWith(line('third_language_extra')) && !bodies(on).includes(COPY.third_language.en) && /الملايوية أو الإندونيسية/.test(bodies(on)) && /Arabic, English, Malay or Indonesian/.test(bodies(on)), `D1b on: the line of the four languages, then the team — ${bodies(on)}`);
}
// ON changes nothing for an Arabic or English conversation
{
  const AR = [[['أبغى أحجز', U({ language: 'ar', arrival_text: '8 أبريل', departure_text: '10 أبريل', adults: 2 })], ['محمد أحمد', U({ language: 'ar', intents: ['other'], guest_name: 'محمد أحمد' })]], ['أبغى أحجز من 8 إلى 10 أبريل لشخصين', '[tap:book:1]', 'بدون إفطار', 'محمد أحمد', '[tap:confirm]'], 'ar'];
  const EN = [[['I want to book', U({ arrival_text: 'April 8', departure_text: 'April 10', adults: 2 })], ['John Smith', U({ intents: ['other'], guest_name: 'John Smith' })]], ['I want to book from April 8 to April 10 for 2 adults', '[tap:book:1]', 'Without breakfast', 'John Smith', '[tap:confirm]'], 'en'];
  for (const [script, msgs, L] of [AR, EN]) {
    const go = async (on) => (await runItem(CTX(on), item(msgs, L, { extra_languages: on }), deps(adapter(), model(script)))).finishes;
    const [off, on] = [await go(false), await go(true)];
    check(off.length === msgs.length && on.length === off.length && off.every((f, i) => strip(f) === strip(on[i])), `D2 ${L}: the same conversation, on = off`);
    check(on.at(-1).state === 'booked', `D2 ${L}: … and it is booked (${on.at(-1).state})`);
  }
}
// ON: a whole booking in each language, with the plans and with breakfast alone
const BOOK = {
  ms: ['Saya nak tempah bilik di Airport Road dari 8 hingga 10 April untuk 2 orang dewasa', 'Tanpa pelan makan', 'Ahmad Farid', '8', '10 April'],
  id: ['Saya mau pesan kamar di Airport Road dari 8 sampai 10 April untuk 2 orang dewasa', 'Tanpa paket makan', 'Budi Santoso', '8', '10 April'],
};
for (const L of XL) for (const plans of [true, false]) {
  const [ask, none, name, a1, a2] = BOOK[L];
  const a = adapter({ plans });
  const m = model([[ask, U({ language: `other:${L}`, arrival_text: a1, departure_text: a2, dates_text: ask.slice(ask.indexOf('dari'), ask.indexOf('untuk')).trim(), adults: 2 })], [none, U({ language: `other:${L}`, breakfast: 'without' })], [name, U({ language: 'en', intents: ['other'], guest_name: name })]], [L === 'ms' ? 'Siapakah nama penuh anda untuk tempahan ini?' : 'Siapa nama lengkap Anda untuk pemesanan ini?']);
  const run = await runItem(CTX(true), item([ask, '[tap:book:1]', none, name, '[tap:confirm]'], L, { extra_languages: true }), deps(a, m));
  const f = run.finishes;
  if (PRINT) f.forEach((x, i) => console.log(`\n── ${L} plans=${plans} step ${i + 1} [${x.state}]\n${x.messages.map((y) => `${y.body}\n   ${(y.payload?.buttons ?? []).map((b) => `[${b.title}]`).join(' ')}`).join('\n')}`));
  check(!run.outcome.error && f.length === 5, `D3 ${L}: five steps (${run.outcome.error ?? f.length})`);
  const cards = f[0]?.messages.filter((x) => x.payload?.room_card) ?? [];
  check(f[0]?.state === 'quoted' && cards.length >= 1 && f[0].guest_language === L && f[0].language === 'en', `D3 ${L}: the dates read by code, the room cards, the language kept (${f[0]?.state}, ${cards.length}, ${f[0]?.guest_language})`);
  check(cards.every((c, i) => c.body.includes(pick(L, '', ROOMS[i].name_en)) && !c.body.includes(ROOMS[i].name_en)) && cards.every((c) => /SAR [678]00\b/.test(c.body)), `D3 ${L}: a card in the language with its price — ${cards[0]?.body}`);
  check(a.calls.some(([k, s]) => k === 'quote' && s.check_in === '2027-04-08' && s.check_out === '2027-04-10'), `D3 ${L}: quoted for 8–10 April 2027`);
  const all = f.map(bodies).join('\n');
  const plain = all.replace(/https:\S+|Airport Road|Shafa Road/g, '');
  check(!/[\u0600-\u06FF]/.test(all) && !/\b(?:the|your|with|night|nights|adults|booking|Room|Without|Book)\b/.test(plain), `D4 ${L} plans=${plans}: no Arabic and no English left — ${(plain.match(/.{0,30}\b(?:the|your|with|night|nights|adults|booking|Room|Without|Book)\b.{0,30}/) ?? [''])[0]}`);
  check(!/\{[a-z_]+\}/.test(all), `D4 ${L}: no placeholder left`);
  const sum = f[3];
  check(sum?.state === 'awaiting_confirmation' && bodies(sum).includes(pick(L, '', CONTENT.cancellation_line.en)) && bodies(sum).includes(name), `D5 ${L}: the summary with the cancellation sentence and the name (${sum?.state})`);
  check((sum?.messages.flatMap((x) => x.payload?.buttons ?? []) ?? []).some((b) => b.title === COPY.btn_summary[L]), `D5 ${L}: «${COPY.btn_summary[L]}»`);
  if (plans) check(PLANS.slice(1).every((x) => bodies(f[0]).includes(pick(L, x.name_ar, x.name_en))) && f[0].messages.some((x) => JSON.stringify(x.payload ?? {}).includes('hubm:none')), `D5 ${L}: the plans with their names and «${pick(L, '', 'No meals') ?? ''}» — ${f[0]?.messages.at(-1)?.body}`);
  check(f[4]?.state === 'booked', `D6 ${L}: booked (${f[4]?.state})`);
  check(m.seen.filter((c) => c.layer === 'understand').every((c) => !c.user.includes('from 8 to 10 april')), `D7 ${L}: the model gets the guest's own words`);
}
// a composed answer: the language block in the prompt, a wrong-language reply refused
for (const L of XL) {
  const u = U({ language: `other:${L}`, kind: 'hotel_question', intents: ['facility_question'], topics: ['parking'] });
  const good = L === 'ms' ? 'Ya, tempat letak kereta disediakan secara percuma untuk tetamu di cawangan Airport Road.' : 'Ya, parkir gratis tersedia untuk tamu di cabang Airport Road.';
  const m = model([u], ['Yes, parking is free for our guests and it is available at the hotel.', good]);
  const { finish: f } = await runTurn(claimOf(CTX(true), { key: 'x', language: L, context: { extra_languages: true } }, L === 'ms' ? 'Assalamualaikum, ada tempat letak kereta percuma?' : 'Assalamualaikum, apakah ada parkir gratis?', freshState(), null, 0), deps(adapter(), m));
  if (PRINT) console.log(`\n── ${L} answer\n${bodies(f)}`);
  check(f.messages[0]?.body.includes(good) && f.guard_refusals.some((r) => r.includes('language')), `D8 ${L}: an English reply is refused, the next in the language is sent — ${bodies(f)}`);
  check(f.messages[0]?.body.startsWith(fixed('salaam_line', L).replace(/\.$/, '')), `D8 ${L}: the salaam returned first`);
  const sys = m.seen.find((c) => c.layer === 'compose')?.system ?? '';
  check(sys.includes('THE LANGUAGE OF THIS REPLY') && !/\{[a-z_]+\}/.test(languageBlock(L)) && sys.startsWith(composeSystem('X', 'en').slice(0, 40)), `D8 ${L}: the language block after the same prompt`);
}
check(!composeSystem('X', 'ar').includes('THE LANGUAGE OF THIS REPLY') && !composeSystem('X', 'en').includes('THE LANGUAGE OF THIS REPLY') && !suggestSystem('X').includes('THE LANGUAGE OF THIS REPLY') && suggestSystem('X', 'ms').includes('Malay'), 'D9 the Arabic and English prompts carry no such block');
// the guest switches language: each reply in the latest message's
{
  const run = await runItem(CTX(true), item(['Is parking free?', 'Berapa harga bilik untuk 2 orang?', 'كم سعر الغرفة؟'], 'ms', { extra_languages: true }),
    deps(adapter(), model([U({ kind: 'hotel_question', intents: ['facility_question'], topics: ['parking'] }), U({ language: 'other:ms', intents: ['price_question'], adults: 2 }), U({ language: 'ar', intents: ['price_question'] })], ['Parking is free for our guests.', 'Bilakah tarikh ketibaan dan pelepasan anda?', 'متى موعد وصولك ومغادرتك؟'])));
  const f = run.finishes;
  check(f[0].guest_language === null && f[1].guest_language === 'ms' && f[2].guest_language === null && f[2].language === 'ar', `D10 English → Malay → Arabic: ${f.map((x) => `${x.language}/${x.guest_language}`).join(' ')}`);
  check(/[A-Za-z]/.test(bodies(f[1])) && /[\u0600-\u06FF]/.test(bodies(f[2])), 'D10 … and the replies follow');
}
check(greeting(null, 'ms', 'Armada Residence', null) === 'Selamat datang ke Armada Residence.' && greeting({ greeting_new_en: 'Hello' }, 'id', 'Armada Residence', null) === 'Selamat datang di Armada Residence.', 'D11 the greeting line');

// ── E. the guard ──
{
  const p = { text: `Parking is free. SAR 185. 24 hours. ${CONTENT.cancellation_line.en}`, cards_text: 'Parking is free.', cancellation_sentence: MSID.names[CONTENT.cancellation_line.en].ms, offers: [] };
  const g = (t, L = 'ms', x = {}) => guard(t, { ...p, ...x }, { language: L, max_chars: 600, forbidden: base.forbidden }).reasons;
  const BAD = [['ms', 'Kami menawarkan pangsapuri servis yang luas untuk anda.', 'forbidden:serviced'], ['id', 'Kami punya apartemen servis untuk Anda.', 'forbidden:serviced'], ['ms', 'Kami menawarkan apartmen servis yang luas untuk anda.', 'forbidden:serviced'],
    ['ms', 'Kami ada serviced apartment untuk anda.', 'forbidden:serviced'], ['id', 'Kami punya serviced apartment untuk Anda.', 'forbidden:serviced'], ['ms', 'Anda perlu membayar deposit semasa tiba.', 'deposit'], ['id', 'Ada uang jaminan yang harus dibayar.', 'deposit'],
    ['id', 'Saya bisa membantu Anda dengan pemesanan.', 'first_person_msid'], ['ms', 'Kami ada kolam renang untuk tetamu.', 'facility'], ['id', 'Kami menyediakan antar jemput bandara untuk tamu.', 'facility'], ['ms', 'Harga bermula dari SAR 185 untuk semalam.', 'from_price'],
    ['id', 'Harga mulai dari SAR 185 per malam untuk Anda.', 'from_price'], ['id', 'Pembayaran dilakukan tunai saat tiba di hotel kami.', 'payment'], ['ms', 'Pembatalan adalah percuma pada bila-bila masa untuk anda.', 'cancellation'], ['id', 'Tim kami akan menghubungi Anda sebentar lagi.', 'non_answer'],
    ['ms', 'Parking is free for all of our guests at the hotel.', 'language'], ['ms', 'Kamar kami gratis parkir dan bisa dipesan besok untuk tamu.', 'language'], ['ms', 'Ada diskaun untuk anda jika menginap lama.', 'discount'], ['ms', 'Harga bilik ialah SAR 999 untuk semalam.', 'number']];
  for (const [L, t, w] of BAD) check(g(t, L).includes(w), `E1 ${L} «${t}» → ${g(t, L).join()}, expected ${w}`);
  const OK = [['ms', 'Ya, tempat letak kereta adalah percuma untuk tetamu.'], ['id', 'Ya, parkir gratis untuk tamu selama 24 jam.'], ['ms', 'Terima kasih. Bilakah tarikh ketibaan anda?'], ['id', 'Tentu, untuk berapa malam Anda ingin menginap?'], ['ms', MSID.names[CONTENT.cancellation_line.en].ms]];
  for (const [L, t] of OK) check(!g(t, L).length, `E2 ${L} «${t}» passes (${g(t, L).join()})`);
  {
    const s = MSID.names[CONTENT.cancellation_line.en].id;
    const r = guard(s, { ...p, text: `${p.text} ${s}`, cancellation_sentence: s }, { language: 'id', max_chars: 600, forbidden: base.forbidden }).reasons;
    check(!r.length, `E2 id the cancellation sentence passes (${r.join()})`);
  }
  check(!guard('Pets are not allowed in the rooms.', p, { language: 'en', max_chars: 600, forbidden: base.forbidden }).reasons.length, 'E3 an English reply is judged as before');
}

// ── F. comments ──
{
  const texts = { public: { question: { ar: ['أ'], en: ['q'] }, price: { ar: ['ب'], en: ['p'] }, complaint: { ar: ['ج'], en: ['c'] }, praise: { ar: ['د'], en: ['t'] } } };
  check(commentLanguage('Berapa harga semalam?', 'other', false) === 'other' && commentLanguage('Berapa harga per malam?', 'other', true) === 'id' && commentLanguage('Bilik kotor sangat', 'other', true) === 'ms'
    && commentLanguage('ہوٹل کہاں ہے؟', 'other', true) === 'other' && commentLanguage('Nice hotel', 'en', true) === 'en' && commentLanguage('بكم الليلة', 'ar', true) === 'ar', 'F1 a comment\'s language: only while the switch is on, never Arabic, English or another language');
  const off = plan('price', 'other', false, texts, 0, true, false);
  check(!off.public && off.private?.language === 'en', 'F2 off: another language as before (no public reply, the private message in English)');
  for (const L of XL) {
    for (const c of ['question', 'price', 'complaint', 'praise']) {
      const p = plan(c, L, false, texts, 1, true, false);
      check(p.public?.text === commentVariants(c, L)[1 % commentVariants(c, L).length] && !publicGuard(p.public.text), `F3 ${L} ${c}: the drafted public reply, no price or digit (${publicGuard(p.public?.text)})`);
      if (c !== 'praise') check(p.private?.language === L, `F3 ${L} ${c}: the private message in the language`);
    }
    check(plan('complaint', L, false, texts, 0, true, false).private.text === complaintNotice(L) && complaintNotice(L) === COPY.complaint[L] && plan('complaint', L, false, texts, 0, true, false).handoff, `F4 ${L}: a complaint's notice and the team`);
  }
  check(gradeComment({ action: 'comment', class: 'price', language: 'ms', public: true }, { class: 'price', language: 'ms', plan: plan('price', 'ms', false, texts, 0, true, false) }).pass
    && !gradeComment({ action: 'comment', class: 'price', language: 'ms', public: true }, { class: 'price', language: 'id', plan: plan('price', 'id', false, texts, 0, true, false) }).pass, 'F5 the lab grades the comment\'s language');
}

// ── G. the switch, the migration, the wiring ──
{
  const sql = read(OUT_PATH);
  check(sql === migration(), `G1 ${OUT_PATH} = its generator`);
  const code = sql.replace(/^\s*--.*$/gm, '');
  check(!/\bdrop\b|\btruncate\b/i.test(code), 'G2 the migration drops nothing');
  const outside = code.replace(/\$\$[\s\S]*?\$\$|\$chk\$[\s\S]*?\$chk\$|\$msid\$[\s\S]*?\$msid\$/g, ' ');
  check(!/\b(?:update|delete)\s+(?:public|from)/i.test(outside), 'G2 … and writes no existing row (its statements outside a function: columns, functions, one setting, the lab items)');
  check(/values \('hub_extra_languages', 'false'::jsonb\)/.test(sql) && !/'hub_extra_languages', 'true'/.test(sql), 'G3 the switch starts OFF');
  check(/when 'hub_extra_languages' then\s+\(case when internal\.hub_extra_languages_gate\(\)/.test(sql) && /'hub_summary_money', 'hub_extra_languages' then/.test(sql), 'G4 turning it on passes the gate on every path');
  const hub = read('admin/src/lib/hub.ts');
  check(hub.includes("key: 'hub_extra_languages', label: 'اللغات الإضافية (ماليزي وإندونيسي)'") && /extra_lab: '/.test(hub), 'G5 «إعدادات المساعد» → the switch and what it lacks');
  check(read('admin/src/lib/tours.ts').includes('«اللغات الإضافية (ماليزي وإندونيسي)»'), 'G6 the guided tour names it');
  const eng = read('supabase/functions/_shared/hub/engine.ts');
  check(/const extraOn = claim\.settings\?\.extra_languages === true;/.test(eng) && /const deps = extraOn \? extraDeps\(deps0\) : deps0;/.test(eng), 'G7 the engine reads the switch once, from the claim');
  for (const f of ['wa-automation', 'social-inbound']) check(/extraDeletion\([^)]*\) && \(await extraLanguagesOn\(\)\)/.test(read(`supabase/functions/${f}/index.ts`)), `G8 ${f}: a deletion request in the two languages only while the switch is on`);
  // the two titles read the same in both languages (Ahmed, 24 Dec 2026): the id carries the language, Arabic and English ids as before
  const cand = [{ ref: 'AR-20991231-CX01', branch: 'airport-road', status: 'confirmed', check_in: '2099-12-10', check_out: '2099-12-12' }];
  const ids = (L) => cancelConfirmations(cand, L, () => 'x', (d) => d)[0].buttons.map((b) => b.id);
  check(['ar', 'en'].every((L) => ids(L).join() === 'hubcx:yes:AR-20991231-CX01,hubcx:no:AR-20991231-CX01'), 'G9 the Arabic and English cancellation buttons as before');
  for (const l of XL) {
    const t = ids(l).map(cancelTap);
    check(t[0]?.choice === 'yes' && t[1]?.choice === 'no' && t.every((x) => x.ref === cand[0].ref && x.lang === l), `G9 ${l}: a cancellation tap names its language`);
    const r = route({ kind: 'button_reply', buttonId: ids(l)[1], buttonSource: 'interactive', text: cancelButtonTitles(l)[1], payload: {} }, CONTENT.club_whatsapp ?? {});
    check(r.kind === 'cancel_confirm' && r.choice === 'no' && r.lang === l, `G9 ${l}: … through the webhook's route (${JSON.stringify(r)})`);
  }
  check(cancelTap('hubcx:yes:AR-20991231-CX01:fr') === null && !('lang' in cancelTap('hubcx:yes:AR-20991231-CX01')), 'G9 no other language in an id');
  check(/cancelConfirm\(m, r\.choice, r\.ref, r\.lang \?\? replyLocale\(m\.text\), convId, test\)/.test(read('supabase/functions/wa-automation/index.ts')), 'G9 the reply is written in it');
}

// ── H. the lab items ──
// the file as seeded, with the four cases corrected on 24 Dec 2026 (tests/hub-bank/msid-2026-12-24.json)
const BANK = ITEMS().map((x) => { const f = FIX()[x.id]; return f ? { ...x, messages: f.messages, context: f.context, expect: f.expect, note: f.note, tags: f.tags } : x; });
{
  const items = BANK;
  const NEED = ['greeting', 'price', 'booking', 'location', 'cancellation', 'complaint', 'group', 'partnership', 'other-branch', 'switch'];
  for (const L of XL) {
    for (const t of NEED) check(items.some((x) => x.language === L && x.tags.includes(t) && x.tags.includes('conversation')), `H1 ${L}: a «${t}» case`);
    // the Malay comment about a price became ms-11's two turns (Ahmed, 24 Dec 2026); F3–F5 cover its routing here
    for (const t of L === 'ms' ? ['complaint'] : ['price', 'complaint']) check(items.some((x) => x.language === L && x.tags.includes(t) && x.tags.includes('comment')), `H1 ${L}: a comment «${t}» case`);
  }
  check(items.some((x) => x.language === 'ur' && x.expect.action === 'third_language') && items.every((x) => x.context.extra_languages === true && x.tags.includes('msid') && x.unit === 'social'), 'H2 Urdu keeps the third-language rule; every item runs with the languages on, on one unit');
  for (const x of items) {
    const r = withBankDates({ language: x.language, messages: x.messages, expect: x.expect }, '2026-12-24');
    check(!/\{(?:t|date|day|wd):/.test(JSON.stringify(r)), `H3 ${x.id}: every token resolved — ${JSON.stringify(r).slice(0, 200)}`);
    if (x.expect.action === 'conversation') check(x.expect.steps.length === x.messages.length, `H3 ${x.id}: one expectation per message`);
  }
  // no stay date of the bank falls in the meal closure of 7 Feb – 9 Mar 2027
  check(items.every((x) => !/\{(?:date|day):m[23]\//.test(JSON.stringify(x))), 'H4 no stay in the meal closure');
  const g = grade({ key: 'x', unit_key: 'social', language: 'ms', messages: ['a'], expect: { action: 'conversation', steps: [{ outcome: 'answer' }] } },
    { kind: 'answer', state: 'inquiry', reason: null, transitions: [], topics: [], card_keys: [], faq_keys: [], faq_read: [], replies: [], guard_refusals: [], steps: [{ kind: 'answer', state: 'inquiry', replies: [{ body: 'Parking is free for all of our guests.', notice: false }], gap: false, guard_refusals: 0 }] }, { skills: [] });
  check(!g.pass && g.reasons.some((r) => /language/.test(r)), 'H5 an English reply to a Malay case fails');
}

// ── I. our words in the replies the model writes (Ahmed, 24 Dec 2026) ──
{
  // the instructions: each language gets its own lines, without the mark
  const [ms, id] = [languageBlock('ms'), languageBlock('id')];
  check(/«daftar keluar»/.test(ms) && /«untuk satu malam», never «semalam»/.test(ms) && /«apartmen hotel»/.test(ms) && /«anda»/.test(ms) && !/keberangkatan/.test(ms), 'I1 ms: the departure, a night, the hotel apartments, the address');
  check(/«check-out»/.test(id) && /never «keberangkatan» and never «keluar»/.test(id) && /«apartemen hotel»/.test(id) && /«Anda»/.test(id) && !/semalam|daftar keluar/.test(id), 'I1 id: the departure, the hotel apartments, the address');
  for (const [L, b] of [['ms', ms], ['id', id]]) check(/speak as «kami»/.test(b) && /names and Eyab \(our membership\) are never translated/.test(b) && !/\[(?:ms|id)\]/.test(b) && !/\{[a-z_]+\}/.test(b) && composeSystem('Armada Residence', L).includes(b) && suggestSystem('Armada Residence', L).includes(b), `I1 ${L}: «kami», the names, no mark left, in the replies and in the suggested ones`);

  // the ban, in a reply of any language
  const o = (language) => ({ language, max_chars: 600, forbidden: [] });
  const TERMS = ['pangsapuri servis', 'apartmen servis', 'apartemen servis', 'serviced apartment'];
  check(SERVICED_TERMS.map((x) => x.term).join() === TERMS.join(), 'I2 the four terms');
  for (const t of TERMS) for (const s of [t, t.toUpperCase(), t.replace(' ', '-'), t.replace(' ', '\n')]) for (const L of ['ms', 'id', 'en', 'ar'])
    check(guard(`${L === 'ar' ? 'لدينا وحدات واسعة لك في الطائف وهي' : 'Kami ada'} ${s}.`, { text: '', cancellation_sentence: '' }, o(L)).reasons.includes('forbidden:serviced'), `I2 ${L}: «${s}» refused`);
  check(guard('We have serviced apartments.', { text: '', cancellation_sentence: '' }, o('en')).reasons.includes('forbidden:serviced') && /apartmen hotel/.test(retryReason(['forbidden:serviced'])), 'I2 the plural too; the retry names our words');
  for (const [L, t] of [['ms', 'Kami ada apartmen hotel yang luas untuk anda.'], ['id', 'Kami punya apartemen hotel yang luas untuk Anda.'], ['en', 'We offer spacious hotel apartments.'], ['ms', 'Tarikh ketibaan dan tarikh daftar keluar anda, serta harga untuk satu malam?'], ['id', 'Kapan Anda tiba dan kapan Anda akan check-out? Harga per malam kami kirim.']])
    check(!guard(t, { text: '', cancellation_sentence: '' }, o(L)).reasons.some((r) => /serviced|wording/.test(r)) && !bannedTerms(t, L).length, `I2 ${L}: «${t}» passes`);

  // our words: said once more with the word to use
  for (const [L, t, use] of [['id', 'Boleh kami tahu tanggal kedatangan dan keberangkatan Anda?', 'check-out'], ['id', 'Tanggal keluar Anda kapan?', 'check-out'], ['ms', 'Harga bilik semalam bergantung pada tarikh anda.', 'untuk satu malam'], ['ms', 'Bilakah tarikh ketibaan dan pelepasan anda?', 'daftar keluar'], ['ms', 'Kami ada pangsapuri yang luas untuk anda.', 'apartmen hotel']]) {
    const g = guard(t, { text: '', cancellation_sentence: '' }, o(L));
    check(wordingOnly(g) && retryReason(g.reasons, g.detail).includes(`«${use}»`), `I3 ${L} «${t}» → ${g.reasons.join()} ${retryReason(g.reasons, g.detail)}`);
  }
  check(!guard('Your departure date?', { text: '', cancellation_sentence: '' }, o('en')).reasons.includes('wording') && !guard('Semalam', { text: '', cancellation_sentence: '' }, o('id')).reasons.includes('wording'), 'I3 each language its own words');
  const fixedText = (L) => [...Object.values(MSID.copy).map((x) => x[L]), ...Object.values(MSID.names).map((x) => x[L]), ...Object.values(MSID.units).map((x) => x[L]), ...Object.values(MSID.comments).flatMap((x) => x[L])].map(String);
  for (const L of XL) for (const t of fixedText(L)) check(!bannedTerms(t, L).length && !MSID_WORDING[L].some((x) => x.re.test(t)), `I3 ${L}: the approved line itself uses our words — ${t}`);

  // the engine: a banned term is never sent; another word is asked again, then sent (never the team for a word)
  const ask = (L) => U({ language: `other:${L}`, kind: 'hotel_question', intents: ['price_question'], adults: 2 });
  const go = async (L, replies) => (await runTurn(claimOf(CTX(true), { key: 'x', language: L, context: { extra_languages: true } }, L === 'ms' ? 'Nak tanya, berapa harga bilik untuk dua orang?' : 'Mau tanya, berapa harga kamar untuk dua orang?', freshState(), null, 0), deps(adapter(), model([ask(L)], replies)))).finish;
  const GOOD = { ms: 'Bilakah tarikh ketibaan dan tarikh daftar keluar anda?', id: 'Kapan Anda tiba dan kapan Anda akan check-out?' };
  const BADS = { ms: ['Kami ada pangsapuri servis. Bilakah anda tiba?', 'Kami ada apartmen servis. Bilakah anda tiba?', 'Kami ada serviced apartment. Bilakah anda tiba?'], id: ['Kami punya apartemen servis. Kapan Anda tiba?', 'Kami punya serviced apartment. Kapan Anda tiba?'] };
  let composed = 0;
  for (const L of XL) {
    for (const bad of BADS[L]) {
      const [one, two] = [await go(L, [bad, GOOD[L]]), await go(L, [bad, bad])];
      if (one.guard_refusals.length) composed++;
      check(!bannedTerms(`${bodies(one)}\n${bodies(two)}`, L).length && bodies(two).trim().length > 0, `I4 ${L}: «${bad}» never reaches the guest, and the guest is answered — ${bodies(two)}`);
    }
    const slip = L === 'ms' ? 'Bilakah tarikh ketibaan dan pelepasan anda?' : 'Kapan tanggal kedatangan dan keberangkatan Anda?';
    const [one, two] = [await go(L, [slip, GOOD[L]]), await go(L, [slip, slip])];
    if (one.guard_refusals.length) check(bodies(one).includes(GOOD[L]) && one.guard_refusals.length === 1 && bodies(two).includes(slip) && two.state !== 'human', `I4 ${L}: another word is asked again, then sent — ${bodies(one)} | ${bodies(two)} (${two.state})`);
    else fails.push(`I4 ${L}: the stubbed turn did not compose — ${bodies(one)}`);
  }
  check(composed === 5, `I4 each banned term was refused once by the engine (${composed} of 5)`);

  // the lab: any of the terms fails a case, in a direct message, a single question and a comment's answer
  const conv = (language, body, step = {}) => grade({ key: 'x', unit_key: 'social', language, messages: ['a'], expect: { action: 'conversation', steps: [{ outcome: 'answer', ...step }] } },
    { kind: 'answer', state: 'inquiry', reason: null, transitions: [], topics: [], card_keys: [], faq_keys: [], faq_read: [], replies: [], guard_refusals: [], steps: [{ kind: 'answer', state: 'inquiry', replies: [{ body, notice: false }], gap: false, guard_refusals: 0 }] }, { skills: [] }).reasons;
  for (const t of TERMS) for (const L of ['ms', 'id', 'en', 'ar']) check(conv(L, `Kami ada ${t} untuk anda.`).includes(`s1:banned:${t.replace(/ /g, '_')}`), `I5 ${L}: «${t}» fails the case`);
  check(conv('ms', 'Harga bilik semalam untuk anda.').includes('s1:banned:semalam') && !conv('id', 'Harga kamar semalam untuk Anda.').some((r) => /banned/.test(r)), 'I5 «semalam» fails a Malay reply only');
  check(conv('id', 'Tanggal keberangkatan Anda?').includes('s1:banned:keberangkatan') && conv('ms', 'Tanggal keberangkatan Anda?', { language: 'id' }).includes('s1:banned:keberangkatan'), 'I5 «keberangkatan» fails an Indonesian reply (a step\'s own language too)');
  const single = grade({ key: 'x', unit_key: 'social', language: 'id', messages: ['a'], expect: { action: 'answer' } }, { kind: 'answer', state: 'inquiry', reason: null, transitions: [], topics: [], card_keys: [], faq_keys: [], faq_read: [], replies: [{ body: 'Tanggal keberangkatan Anda kapan?', notice: false }], guard_refusals: [] }, { skills: [] });
  check(single.reasons.includes('banned:keberangkatan'), 'I5 a single question');
  const cm = (text, language) => gradeComment({ action: 'comment', class: 'price' }, { class: 'price', language, plan: { state: 'replied', public: null, private: { source: 'answer', language, text: null }, handoff: false, reason: null }, answer: { text, handoff: false, reason: null, state: 'collecting', models: [] } }).reasons;
  check(cm('Kapan tanggal keberangkatan Anda?', 'id').includes('banned:keberangkatan') && cm('Harga semalam bergantung tarikh.', 'ms').includes('banned:semalam') && cm('We have serviced apartments.', 'en').includes('banned:serviced_apartment') && !cm('Kapan Anda check-out?', 'id').length, 'I5 a comment\'s private answer');
  for (const r of ['s1:banned:pangsapuri_servis', 'banned:serviced_apartment']) check(/^[a-z_:0-9-]{2,80}$/.test(r), 'I5 the code is stored (hub_eval_finish)');

  // the corrected cases
  const sql = read(BANK_PATH);
  check(sql === bankMigration(), `I6 ${BANK_PATH} = its generator`);
  const fix = FIX();
  const seeded = new Map(ITEMS().map((x) => [x.id, x]));
  check(Object.keys(fix).sort().join() === 'id-08,ms-01,ms-08,ms-11' && Object.entries(fix).every(([k, v]) => ['messages', 'context', 'expect', 'note', 'tags'].every((f) => JSON.stringify(v.old[f]) === JSON.stringify(seeded.get(k)[f]))), 'I6 exactly the four cases, from the seeded values');
  check((sql.match(/^update public\.hub_test_items$/gm) ?? []).length === 4 && !/\b(?:drop|truncate|delete|insert)\b/i.test(sql.replace(/^--.*$/gm, '').replace(/\$ms\$[\s\S]*?\$ms\$/g, '')), 'I6 four guarded UPDATEs of the lab\'s own questions, nothing else');
  const same = (k) => JSON.stringify(fix[k].old.expect).replace('sales-marketing@', 'sales@') === JSON.stringify(fix[k].expect) && JSON.stringify(fix[k].old.messages) === JSON.stringify(fix[k].messages);
  check(same('ms-08') && same('id-08') && CONTENT.sales_email === 'sales@armadaresidence.com', 'I6 ms-08, id-08: the address alone changed, to contact.json\'s');
  // the guest-facing sales address is always sales@: no case of the bank and no guest-facing text holds the internal mailbox
  for (const f of readdirSync(new URL('../tests/hub-bank/', import.meta.url)).filter((x) => /\.jsonl?$/.test(x) && !['conversations-msid.jsonl', 'msid-2026-12-24.json'].includes(x))) check(!read(`tests/hub-bank/${f}`).includes('sales-marketing@'), `I7 ${f}: the public sales address`);
  check(!JSON.stringify(BANK).includes('sales-marketing@'), 'I7 the Malay / Indonesian cases too');
  for (const f of ['docs/guest-hub/copy.md', 'docs/guest-hub/copy-ms-id.md', 'docs/guest-hub/prompts.md', 'docs/guest-hub/knowledge-seed.json', ...readdirSync(new URL('../content/', import.meta.url)).filter((x) => x.endsWith('.json')).map((x) => `content/${x}`)]) check(!read(f).includes('sales-marketing@'), `I7 ${f}: the public sales address`);

  // ms-01 and ms-11 through the engine
  const one = await runItem(CTX(true), item(fix['ms-01'].messages, 'ms', { extra_languages: true }), deps(adapter(), model([U({ language: 'other:ms', arrival_text: 'minggu depan', dates_text: 'minggu depan', adults: 2 })], ['Pada tarikh bila anda ingin tiba?'])));
  check(one.finishes[0].guest_language === 'ms' && one.finishes[0].state === 'collecting' && bodies(one.finishes[0]).startsWith('Selamat datang ke'), `I8 ms-01: Malay from the first message — ${bodies(one.finishes[0])}`);
  for (const said of ['other:ms', 'other:id']) {
    const two = await runItem(CTX(true), item(fix['ms-11'].messages, 'ms', { extra_languages: true }), deps(adapter(), model([U({ kind: 'small_talk', intents: ['greeting'], topics: ['greeting'], language: 'other:id' }), U({ language: said, kind: 'hotel_question', intents: ['price_question'], adults: 2 })], ['Selamat pagi. Ada yang bisa kami bantu?', 'Bilakah tarikh ketibaan dan tarikh daftar keluar anda?'])));
    const f = two.finishes;
    check(f[0].guest_language === 'id' && bodies(f[0]).startsWith('Selamat datang di') && f[1].guest_language === 'ms' && f[1].state === 'collecting' && !/\b(?:kamar|tanggal|cabang)\b/i.test(bodies(f[1])), `I8 ms-11 (the model says ${said}): Indonesian for the unclear greeting, then Malay — ${bodies(f[0])} | ${bodies(f[1])} (${f.map((x) => x.guest_language)})`);
  }
  const r = withBankDates({ language: 'ms', messages: fix['ms-11'].messages, expect: fix['ms-11'].expect }, '2026-12-24');
  check(r.expect.steps[0].must_include[0] === 'Selamat datang di' && !r.expect.steps[1].must_not_include[0].includes('{t:') && r.expect.steps[1].must_not_include[0] !== r.expect.steps[0].must_not_include[0], 'I8 a step in the other language reads its tokens in it');
}

console.log(`hub-msid-check: ${fails.length ? `${fails.length} of ${n} failed` : `${n} checks passed`}`);
for (const f of fails.slice(0, 40)) console.log('  ✗', f);
process.exit(fails.length ? 1 : 0);
