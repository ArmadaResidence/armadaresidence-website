// Guest Hub, the booking-path hotfix of the night of 1 Jan 2027 (Ahmed — DECISIONS.md 2027-01-01 «booking-path hotfix») — offline, synthetic
// texts, no model call:
//   1  «تأكيد الحجز» books whenever its summary still says what the draft says — after «تعديل» too, whatever its version; anything else →
//      the full fresh summary with its buttons, saying it changed; never the room cards, never a line about a button further up
//   2  «تأكيد», a room's name, «ما ظهر الزر» typed do what the button does, in the four languages, and never count towards the message limit
//   2b the word each line asks for («تأكيد», confirm, sahkan, konfirmasi) books as the line writes it, sent twice or beside a yes or a thank-you
//   3  a date written with its day and month wins over a weekday; a contradiction is asked once, both days offered
//   4  «غرفتين وصالة» is one two-bedroom suite; several units only when the guest counts them
//   5  a promise of the team is a hand-off: every line, every path; an answer in between never takes the request out of the queue
//   6  a PDF or a Word file is read: a CV → its line, a booking confirmation → the team with its details in the note, the rest → the team
//   node scripts/hub-hotfix0101-check.mjs          (FAST_CHECKS)
import { readFileSync } from 'node:fs';
import { ASK, OFFERS, T, U, adapter, conversation } from './hub-conversation-lib.mjs';
import { CONTENT, claimFor, knowledgeFor } from './hub-fixtures-lib.mjs';
import { COPY, fixed } from '../supabase/functions/_shared/hub/copy.ts';
import { applyDates, scrub } from '../supabase/functions/_shared/hub/understand.ts';
import { roomWords } from '../supabase/functions/_shared/hub/context.ts';
import * as booking from '../supabase/functions/_shared/hub/booking.ts';
import * as context from '../supabase/functions/_shared/hub/context.ts';
import * as media from '../supabase/functions/_shared/hub/media.ts';
import * as engine from '../supabase/functions/_shared/hub/engine.ts';
import { requestBody } from '../supabase/functions/_shared/hub/model.ts';
import { bankDates, runItem } from '../supabase/functions/_shared/hub/eval.ts';
import { gradeConversation } from '../supabase/functions/_shared/hub/grade.ts';
import { longDate } from '../supabase/functions/booking-request/email.ts';
import { sarText } from '../supabase/functions/booking-request/rules.ts';

let n = 0;
const fails = [];
const check = (ok, msg) => { n++; if (!ok) fails.push(msg); };
const block = async (name, fn) => { try { await fn(); } catch (e) { check(false, `${name} threw: ${e.message}\n${String(e.stack).split('\n').slice(1, 4).join('\n')}`); } };
const FRI = '2027-01-01';
const say = (k, L = 'ar', v = {}) => fixed(k, L, v);
const SUMMARY = { ar: COPY.summary.ar.split('\n')[0], en: COPY.summary.en.split('\n')[0], ms: COPY.summary.ms?.split('\n')[0], id: COPY.summary.id?.split('\n')[0] };
const isSummary = (r, L = 'ar') => r.msgs.some((m) => m.includes(SUMMARY[L]));
const booked = (r) => r.next === 'booked' && r.f.booking?.status === 'confirmed' && r.tr.includes('T12');
const buttonsOf = (r) => r.buttons.filter((b) => b.startsWith('hub:confirm:'));
const hasCards = (r) => r.cards.length > 0 || r.text.includes(say('cards_again')) || r.text.includes(say('cards_again', 'en'));
const STAY = { arrival_text: '18 يناير', departure_text: '20 يناير', dates_text: '18 يناير إلى 20 يناير', adults: 2 };
/** a stay taken to its summary: the dates and the guests, the card's button, «بدون إفطار», the name */
const toSummary = async (o = {}, room = 'one-bedroom-suite') => {
  const c = conversation({ unit: 'shafa-road', today: FRI, ...o });
  const en = o.lang && o.lang !== 'ar';
  await c.step(en ? '18 January to 20 January, 2 adults' : 'أبغى غرفة من 18 يناير إلى 20 يناير لشخصين', U({ ...STAY, ...(en ? { arrival_text: '18 January', departure_text: '20 January', dates_text: '18 January to 20 January', language: o.model ?? 'en' } : {}) }));
  await c.step(`[button:hub:book:{draft}:${room}:{v}]`, null);
  await c.step('[button:hubb:without]', null);
  const r = await c.step(en ? 'Sam Tester' : 'سامي تجربة', U({ guest_name: en ? 'Sam Tester' : 'سامي تجربة', ...(en ? { language: o.model ?? 'en' } : {}) }));
  return { c, r, id: buttonsOf(r)[0] };
};

await block('1', async () => {
  {
    const { c, r, id } = await toSummary();
    check(isSummary(r) && !!id && r.next === 'awaiting_confirmation', `1 the summary with its button (${r.next} ${r.types})`);
    const ch = await c.step('[button:hub:change:{draft}:{v}]', null);
    check(ch.next === 'collecting' && ch.types.includes('ask'), `1 «تعديل» asks what to change (${ch.types} ${ch.next})`);
    // the incident: the same room in other words, within two minutes of the first summary
    const e = await c.step('أبغى الجناح بغرفة وصالة', U({ room_type: 'one-bedroom-suite' }), { min: 5.5 });
    check(isSummary(e) && buttonsOf(e).length === 1 && e.next === 'awaiting_confirmation' && !hasCards(e), `1 the edit that changes nothing → the full summary with its buttons again (${e.types} ${e.next} ${e.text.slice(0, 140)})`);
    check(!e.text.includes(say('summary_pending_instant')), '1 … never a line about the button of an older message');
    const old = await c.step(`[button:${id}]`, null);
    check(booked(old) && !hasCards(old), `1 the press on the OLDER, identical summary books (${old.types} ${old.next} ${old.text.slice(0, 140)})`);
  }
  {
    const { c, id } = await toSummary();
    await c.step('[button:hub:change:{draft}:{v}]', null);
    const r = await c.step(`[button:${id}]`, null);
    check(booked(r), `1 the press after «تعديل» with nothing changed books (${r.types} ${r.next})`);
  }
  {
    const { c, r: r0, id } = await toSummary();
    await c.step('[button:hub:change:{draft}:{v}]', null);
    const g = await c.step('نصير ضيف واحد بس', U({ adults: 1 }));
    check(isSummary(g) && g.text !== r0.text, `1 the guests changed → the new summary (${g.types})`);
    const r = await c.step(`[button:${id}]`, null);
    check(!booked(r) && r.text.includes(say('result_older_summary')) && isSummary(r) && buttonsOf(r).length === 1 && r.next === 'awaiting_confirmation' && !hasCards(r),
      `1 the press on a summary that no longer holds → «${say('result_older_summary')}» and the current one (${r.types} ${r.next} ${r.text.slice(0, 120)})`);
    const ok = await c.step(`[button:${buttonsOf(r)[0]}]`, null);
    check(booked(ok), `1 … whose own button books (${ok.types} ${ok.next})`);
  }
  {
    const { c, id } = await toSummary();
    await c.step('[button:hub:notnow:{draft}:{v}]', null);
    const r = await c.step(`[button:${id}]`, null);
    check(booked(r) && !hasCards(r), `1 «ليس الآن», then the press → booked, never the cards (${r.types} ${r.next})`);
  }
  {
    // the dates changed and changed back: the first summary holds again
    const { c, id } = await toSummary();
    await c.step('[button:hub:change:{draft}:{v}]', null);
    await c.step('من 19 يناير إلى 20 يناير', U({ arrival_text: '19 يناير', departure_text: '20 يناير', dates_text: '19 يناير إلى 20 يناير' }));
    await c.step('لا خلها من 18 يناير إلى 20 يناير', U({ arrival_text: '18 يناير', departure_text: '20 يناير', dates_text: '18 يناير إلى 20 يناير' }));
    const r = await c.step(`[button:${id}]`, null);
    check(booked(r), `1 changed and changed back → the first summary's press books (${r.types} ${r.next})`);
  }
  {
    // another message between the summary and the edit's repeat: a detail written again → the whole summary
    const { c } = await toSummary();
    await c.step('هل الموقف مجاني؟', U({ kind: 'hotel_question', intents: ['facility_question'], topics: ['parking'] }), { reply: 'نعم، الموقف مجاني لنزلاء الفندق.' });
    const r = await c.step('الاسم سامي تجربة', U({ guest_name: 'سامي تجربة' }));
    check(isSummary(r) && buttonsOf(r).length === 1 && !hasCards(r), `1 a detail written again → the summary with its buttons (${r.types} ${r.text.slice(0, 100)})`);
  }
  for (const [what, text, u] of [['a thank-you', 'تمام', U({ kind: 'small_talk', intents: ['other'] })], ['a question', 'هل الموقف مجاني؟', U({ kind: 'hotel_question', intents: ['facility_question'], topics: ['parking'] })], ['a remark', 'طيب', U({ kind: 'unclear', intents: ['other'] })], ['the price', 'كم السعر؟', ASK()], ['the room again', 'الجناح', U({ room_type: 'one-bedroom-suite' })]]) {
    const { c } = await toSummary();
    const r = await c.step(text, u);
    check(!hasCards(r) && r.msgs.length > 0, `1 awaiting the press, ${what}: never the room cards (${r.types} ${r.text.slice(0, 100)})`);
  }
});

await block('2', async () => {
  for (const [L, words] of [['ar', ['تأكيد', 'أكد', 'أكد الحجز', 'نعم أكد', 'نعم، أكّد الحجز لو سمحت', 'تأكيد الحجز', 'أكدي', 'ثبت الحجز']], ['en', ['confirm', 'Confirm.', 'yes confirm', 'please confirm the booking', 'I confirm']]]) {
    for (const w of words) {
      const { c } = await toSummary({ lang: L });
      const r = await c.step(w, null);
      check(booked(r), `2 «${w}» books like the button (${r.types} ${r.next})`);
    }
  }
  for (const [lang, words] of [['ms', ['sahkan', 'ya, sahkan', 'sahkan tempahan']], ['id', ['konfirmasi', 'ya konfirmasi', 'konfirmasi pemesanan']]]) {
    for (const w of words) check(booking.typedConfirm?.(w) === true, `2 ${lang} «${w}» confirms`);
  }
  for (const w of ['لا تؤكد', 'تأكيد؟', 'هل تأكد الحجز؟', 'متى يتأكد حجزي', 'أكد لي السعر', 'تمام', 'نعم', "don't confirm", 'is it confirmed?', 'confirm the price', 'jangan sahkan']) check(booking.typedConfirm?.(w) === false, `2 «${w}» is no confirmation`);
  {
    const { c } = await toSummary();
    await c.step('[button:hub:change:{draft}:{v}]', null);
    const r = await c.step('أكد الحجز', null);
    check(booked(r), `2 «أكد الحجز» after «تعديل» with nothing changed books (${r.types} ${r.next})`);
  }
  {
    const c = conversation({ unit: 'shafa-road', today: FRI });
    await c.step('أبغى غرفة من 18 يناير إلى 20 يناير لشخصين', U(STAY));
    const r = await c.step('جناح بغرفة وصالة', null);
    const t = conversation({ unit: 'shafa-road', today: FRI });
    await t.step('أبغى غرفة من 18 يناير إلى 20 يناير لشخصين', U(STAY));
    const b = await t.step('[button:hub:book:{draft}:one-bedroom-suite:{v}]', null);
    check(r.text === b.text && r.next === b.next && c.state.draft.fields.room_type === 'one-bedroom-suite', `2 a room's name typed = its button (${r.types} / ${b.types})`);
    check(booking.typedRoom?.('أريد جناح بغرفة وصالة', c.state.draft.quote.cards) === 'one-bedroom-suite' && booking.typedRoom?.('كم سعر جناح بغرفة وصالة؟', c.state.draft.quote.cards) === null, '2 with «أريد» too; a question about it is no choice');
  }
  for (const [lang, words] of [['ar', ['لا يوجد زر', 'ما ظهر الزر', 'ما ظهر لي الزر', 'الزر ما يشتغل', 'وين الزر؟', 'مافيه زر']], ['en', ['no button', "I can't see the button", 'the button is not showing']], ['ms', ['tak ada butang', 'butang tidak muncul']], ['id', ['tombolnya tidak muncul', 'tidak ada tombol']]]) {
    for (const w of words) check(booking.noButtonWords?.(w) === true, `2 ${lang} «${w}» = the button does not show`);
  }
  for (const w of ['اضغط الزر؟', 'تمام', 'كم السعر؟', 'زر المصعد وينه بالضبط في الدور الثالث عند الاستقبال لأن الغرفة بعيدة جدا']) check(booking.noButtonWords?.(w) === false, `2 «${w}» is not about a missing button`);
  for (const [lang, w] of [['ar', 'ما ظهر الزر'], ['en', 'no button']]) {
    const { c } = await toSummary({ lang });
    const r = await c.step(w, null);
    const L = lang;
    check(isSummary(r, L) && r.f.messages.every((m) => m.kind === 'text') && r.text.trim().endsWith(say('no_button', L)) && r.next === 'awaiting_confirmation', `2 «${w}» → the summary as plain text, then the line (${r.types} ${r.text.slice(-160)})`);
    const ok = await c.step(L === 'ar' ? 'تأكيد' : 'confirm', null);
    check(booked(ok), `2 … and the word typed books (${ok.types} ${ok.next})`);
  }
  {
    const c = conversation({ unit: 'shafa-road', today: FRI });
    await c.step('أبغى غرفة من 18 يناير إلى 20 يناير لشخصين', U(STAY));
    const r = await c.step('ما ظهر الزر', null);
    check(r.text.includes(say('book_next')) && /\d/.test(r.text) && r.next === 'quoted', `2 no button at the room's step → the rooms with their totals and how to choose (${r.types} ${r.text.slice(0, 120)})`);
  }
  // the message limit: a booking step is never handed over for it, and is taken out of the count
  const LIMIT = { phone_hour: 31, replies_hour: 21 };
  for (const [what, at, text] of [['«تأكيد» typed', 'summary', 'تأكيد'], ['the button', 'summary', null], ['«ما ظهر الزر»', 'summary', 'ما ظهر الزر'], ["a room's name", 'cards', 'جناح بغرفة وصالة']]) {
    const { c, id } = at === 'summary' ? await toSummary() : { c: conversation({ unit: 'shafa-road', today: FRI }) };
    if (at === 'cards') await c.step('أبغى غرفة من 18 يناير إلى 20 يناير لشخصين', U(STAY));
    const r = await c.step(text ?? `[button:${id}]`, null, { rate: LIMIT });
    check(r.reason !== 'rate_limit' && r.next !== 'human', `2 ${what} past the message limit goes on (${r.reason} ${r.next})`);
  }
  {
    const { c } = await toSummary();
    const r = await c.step('هل الموقف مجاني؟', U({ kind: 'hotel_question', intents: ['facility_question'], topics: ['parking'] }), { rate: { phone_hour: 31 } });
    check(r.reason !== 'rate_limit', `2 the steps already taken are out of the count (${r.reason})`);
    const over = await c.step('هل الموقف مجاني فعلًا؟', U({ kind: 'hotel_question', intents: ['facility_question'], topics: ['parking'] }), { rate: { phone_hour: 60 } });
    check(over.reason === 'rate_limit' && over.next === 'human', `2 an ordinary message past the limit still goes to the team (${over.reason})`);
  }
});

// 2 Jan 2027 (Ahmed: «confirm that the exact words used in the new lines work as a typed confirmation»): the word each line asks for, as the
// line writes it, books — in the four languages, whatever the language of the chat, alone or with what guests write beside it
await block('2b', async () => {
  const LINES = { ar: 'ما ظهر لي الزر', en: 'no button', ms: 'butang tidak muncul', id: 'tombolnya tidak muncul' };
  const wordOf = (k, L) => /[«“]([^»”]+)[»”]/.exec(fixed(k, L, {}))[1];
  const WORD = Object.fromEntries(Object.keys(LINES).map((L) => [L, wordOf('no_button', L)]));
  check(JSON.stringify(WORD) === JSON.stringify({ ar: 'تأكيد', en: 'confirm', ms: 'sahkan', id: 'konfirmasi' }) && Object.keys(LINES).every((L) => wordOf('no_button_request', L) === WORD[L]), `2b the words of the lines (${JSON.stringify(WORD)})`);
  const BESIDE = { ar: [['نعم', 'تأكيد'], ['تأكيد', 'شكرًا'], ['تمام', 'تأكيد', '👍'], 'كلمة تأكيد', 'التأكيد'], en: [['yes', 'confirm'], ['confirm', 'thank you']], ms: [['ya', 'sahkan'], ['sahkan', 'terima kasih']], id: [['ya', 'konfirmasi'], ['konfirmasi', 'makasih'], 'konfirmasi kak'] };
  for (const L of Object.keys(LINES)) {
    const w = WORD[L];
    const o = L === 'ar' ? {} : { lang: 'en', model: L === 'en' ? 'en' : `other:${L}` };
    const quoted = L === 'ar' ? `«${w}»` : `“${w}”`;
    for (const said of [w, quoted, `"${w}"`, `*${w}*`, `${w}.`, `${w} ✅`, w.toUpperCase(), w[0].toUpperCase() + w.slice(1), `${w} ${w}`, [w, w], ...BESIDE[L], ...Object.values(WORD).filter((x) => x !== w)]) {
      const { c, r } = await toSummary(o);
      if (said === w) {
        check(isSummary(r, L), `2b ${L}: the summary in the guest's language (${r.text.slice(0, 80)})`);
        const line = await c.step(LINES[L], null);
        check(line.text.trim().endsWith(fixed('no_button', L, {})), `2b ${L}: «${LINES[L]}» → the line (${line.text.slice(-120)})`);
      }
      const x = await c.step(said, null);
      check(booked(x), `2b ${L}: ${JSON.stringify(said)} books (${x.types} ${x.next})`);
    }
  }
  // anything else beside the word is read, never booked blindly
  for (const t of [['تأكيد', 'كم السعر؟'], ['تأكيد', 'لكن خلها ثلاث ليال'], ['تأكيد', '؟'], ['confirm', 'is breakfast included?'], ['لا', 'تأكيد'], ['نعم', 'شكرًا'], ['تأكيد؟', 'نعم'], ['sahkan', 'tapi tukar tarikh']]) check(booking.confirmInTurn?.(t) === null, `2b ${JSON.stringify(t)} is no confirmation`);
  // the lab's own cases of the typed word, run here with what the model reads written down: the same engine, the same grader
  const cases = readFileSync(new URL('../tests/hub-bank/conversations-hotfix0101.jsonl', import.meta.url), 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
  const mine = cases.filter((q) => ['hf-03', 'hf-04', 'hf-05', 'hf-18', 'hf-19', 'hf-20', 'hf-21', 'hf-22', 'hf-23'].includes(q.id));
  check(mine.length === 9, `2b the nine lab cases of the typed word (${mine.length})`);
  for (const q of mine) {
    const base = claimFor({ id: q.id, unit: q.unit, language: q.language, messages: ['x'] });
    const ctx = { unit: { ...base.unit, skills: ['shared_knowledge', 'stay_services', 'room_booking'] }, channel: base.channel, licences: base.licences, topics: base.topics, forbidden: base.forbidden, today: FRI, fees: base.fees,
      settings: { ...base.settings, show_prices: true, instant_booking: true, limits: { max_nights: 90, same_day_cutoff: '23:45' } } };
    const from = bankDates('{date:m3/14}', FRI, q.language);
    const to = bankDates('{date:m3/16}', FRI, q.language);
    const language = ['ms', 'id'].includes(q.language) ? `other:${q.language}` : q.language;
    const reads = [U({ language, arrival_text: from, departure_text: to, dates_text: `${from} - ${to}`, adults: 2, room_type: 'king-room', breakfast: 'without' }), U({ language: q.language === 'ar' ? 'ar' : 'en', intents: ['other'], guest_name: q.messages[1] })];
    const run = await runItem(ctx, { key: q.id, unit_key: q.unit, language: q.language, messages: q.messages, context: q.context, expect: q.expect }, {
      model: async (c) => (['understand', 'tag'].includes(c.layer) ? { ok: true, text: JSON.stringify(reads.shift() ?? U({ kind: 'unclear', intents: ['other'], language })), input_tokens: 10, output_tokens: 5, latency_ms: 1 } : { ok: false, text: '', input_tokens: 0, output_tokens: 0, latency_ms: 1, error: 'other' }),
      knowledge: async (a, b, c, d) => knowledgeFor(a, b, c, d), offers: async () => OFFERS, adapter: adapter(), content: CONTENT, longDate: (x, L) => longDate(CONTENT, x, L), sarText: (x, L) => sarText(x, L), covers: async () => ({}) });
    const g = gradeConversation({ key: q.id, unit_key: q.unit, language: q.language, messages: q.messages, expect: q.expect }, run.outcome);
    check(g.pass, `2b the lab case ${q.id} (${g.reasons?.join(' | ')}; ${run.finishes.map((f) => f.state).join(' → ')})`);
  }
});

await block('3', async () => {
  const read = (o, raw, prev = null) => applyDates(U(o), FRI, prev, raw);
  const MSG = 'من يوم الاحد 10-01-2027 الى يوم الثلاثاء 12-01-2027';
  check(scrub(MSG) === MSG && scrub('بتاريخ ١٠-١-٢٠٢٧').includes('٢٠٢٧'), `3 a date reaches the model as written (${scrub(MSG)})`);
  check(!/\d{5}/.test(scrub('جوالي 0551234567 و 055 123 4567 و +966 55 123 4567')), '3 … a phone number never does');
  const ok = (r, a, b) => r.check_in === a && r.check_out === b;
  for (const [what, o] of [['as read', { arrival_text: 'يوم الاحد 10-01-2027', departure_text: 'يوم الثلاثاء 12-01-2027', dates_text: MSG }], ['the weekdays alone', { arrival_text: 'يوم الاحد', departure_text: 'يوم الثلاثاء', dates_text: 'من يوم الاحد الى يوم الثلاثاء' }], ['one phrase', { dates_text: 'من يوم الاحد الى يوم الثلاثاء' }], ['nothing read', {}]]) {
    const r = read(o, [MSG]);
    check(ok(r, '2027-01-10', '2027-01-12'), `3 Sunday 10-01 → Tuesday 12-01, ${what}: 10 → 12 (${r.check_in} → ${r.check_out} ${r.dates_read?.why})`);
  }
  for (const x of ['من الاحد 10/1 الى الثلاثاء 12/1', 'من الاحد ١٠-١-٢٠٢٧ الى الثلاثاء ١٢-١-٢٠٢٧', 'الاحد 10 يناير الى الثلاثاء 12 يناير', 'من الاحد الى الثلاثاء ١٠ الى ١٢', 'من الاحد الى الثلاثاء 10/1 الى 12/1', '١٠ الى ١٢', 'من الأحد 10 إلى الثلاثاء 12 يناير'])
    for (const o of [{}, { dates_text: x }, { arrival_text: 'الاحد', departure_text: 'الثلاثاء', dates_text: x }]) {
      const r = read(x === '١٠ الى ١٢' ? {} : o, [x]);
      check(ok(r, '2027-01-10', '2027-01-12'), `3 «${x}» (${Object.keys(o).length}): 10 → 12 (${r.check_in} → ${r.check_out} ${r.dates_read?.why})`);
    }
  const en = read({ arrival_text: 'Sunday', departure_text: 'Tuesday', dates_text: 'Sunday 10 January to Tuesday 12 January' }, ['Sunday 10 January to Tuesday 12 January']);
  check(ok(en, '2027-01-10', '2027-01-12'), `3 in English (${en.check_in} → ${en.check_out})`);
  // no written date: the rule of December stands
  const wd = read({ dates_text: 'من الاحد الى الثلاثاء' }, ['من الاحد الى الثلاثاء']);
  check(wd.dates_read?.status === 'confirm' && wd.dates_read.candidates.join() === '2027-01-03,2027-01-05', `3 weekdays alone → the coming ones, confirmed (${JSON.stringify(wd.dates_read)})`);
  // a contradiction: once, both offered
  {
    const c = conversation({ unit: 'shafa-road', today: FRI });
    const x = 'أبغى غرفة من الاثنين 10/1 الى الثلاثاء 12/1 لشخصين';
    const u = () => U({ adults: 2, arrival_text: 'الاثنين 10/1', departure_text: 'الثلاثاء 12/1', dates_text: 'من الاثنين 10/1 الى الثلاثاء 12/1' });
    const q = await c.step(x, u());
    check(q.types.includes('dates_question') && /10 يناير/.test(q.text) && /11 يناير/.test(q.text) && q.buttons.length === 2 && q.cards.length === 0, `3 Monday 10/1 (a Sunday) → one question with both days (${q.types} ${q.text} ${q.buttons})`);
    const a = await c.step(`[button:${q.buttons[0]}]`, null);
    check(c.state.draft.fields.check_in === '2027-01-10' && c.state.draft.fields.check_out === '2027-01-12' && a.cards.length > 0, `3 … the written day picked → 10 → 12 (${JSON.stringify([c.state.draft.fields.check_in, c.state.draft.fields.check_out])} ${a.types})`);
    const d = conversation({ unit: 'shafa-road', today: FRI });
    await d.step(x, u());
    const b = await d.step(`[button:${q.buttons[1]}]`, null);
    check(d.state.draft.fields.check_in === '2027-01-11' && d.state.draft.fields.check_out === '2027-01-12' && b.cards.length > 0, `3 … the weekday picked → 11 → 12 (${JSON.stringify([d.state.draft.fields.check_in, d.state.draft.fields.check_out])} ${b.types})`);
    const e = conversation({ unit: 'shafa-road', today: FRI });
    await e.step(x, u());
    const s = await e.step('من الاثنين 10/1 الى الثلاثاء 12/1', U({ arrival_text: 'الاثنين 10/1', departure_text: 'الثلاثاء 12/1', dates_text: 'من الاثنين 10/1 الى الثلاثاء 12/1' }));
    check(!s.types.includes('dates_question') && e.state.draft.fields.check_in === '2027-01-10', `3 … the same words again → the written date, never asked twice (${s.types} ${e.state.draft.fields.check_in})`);
  }
  {
    // the departure's weekday contradicts its date
    const c = conversation({ unit: 'shafa-road', today: FRI });
    const q = await c.step('من الاحد 10/1 الى الاربعاء 12/1 لشخصين', U({ adults: 2, arrival_text: 'الاحد 10/1', departure_text: 'الاربعاء 12/1', dates_text: 'من الاحد 10/1 الى الاربعاء 12/1' }));
    check(q.types.includes('dates_question') && /12 يناير/.test(q.text) && /13 يناير/.test(q.text) && q.buttons.length === 2, `3 the departure's day contradicts its date → both (${q.text} ${q.buttons})`);
    await c.step(`[button:${q.buttons[1]}]`, null);
    check(c.state.draft.fields.check_in === '2027-01-10' && c.state.draft.fields.check_out === '2027-01-13', `3 … picked (${c.state.draft.fields.check_in} → ${c.state.draft.fields.check_out})`);
  }
  {
    const c = conversation({ unit: 'shafa-road', today: FRI });
    const r = await c.step('أبغى غرفة من يوم الاحد 10-01-2027 الى يوم الثلاثاء 12-01-2027 لشخصين', U({ adults: 2, arrival_text: 'يوم الاحد', departure_text: 'يوم الثلاثاء', dates_text: 'من يوم الاحد الى يوم الثلاثاء' }));
    check(c.state.draft.fields.check_in === '2027-01-10' && c.state.draft.fields.check_out === '2027-01-12' && r.cards.length > 0, `3 the whole conversation: 10 → 12, quoted at once (${c.state.draft.fields.check_in} → ${c.state.draft.fields.check_out} ${r.types})`);
  }
});

await block('4', async () => {
  const w = (x, known = null, o = {}) => { const r = roomWords({ room_type: null, rooms_count: 2, ...o }, [x], null, [], known); return `${r.room_type}/${r.rooms_count}`; };
  for (const x of ['غرفتين وصالة', 'غرفتين نوم وصالة', 'شقة بغرفتين', 'جناح غرفتين', 'غرفتين وصاله مع الفطور بكم الليلة', 'صالة وغرفتين', 'غرفتين مع صالة']) check(w(x) === 'two-bedroom-suite/null', `4 «${x}» = one two-bedroom suite (${w(x)})`);
  for (const x of ['غرفتين منفصلتين', 'جناحين', 'شقتين', '2 rooms', 'غرفتين']) check(w(x) === 'null/2', `4 «${x}» = two units (${w(x)})`);
  check(w('ابغا غرفتين بكم', 'two-bedroom-suite') === 'two-bedroom-suite/null', '4 «غرفتين» again while the stay is for that suite: the same suite');
  for (const x of ['غرفتين منفصلتين', 'جناحين', '2 rooms']) check(w(x, 'two-bedroom-suite') === 'null/2', `4 … «${x}» then counts units`);
  const c = conversation({ unit: 'shafa-road', today: FRI });
  await c.step('السلام عليكم، 4 أشخاص من 10 يناير إلى 12 يناير', U({ adults: 4, arrival_text: '10 يناير', departure_text: '12 يناير', dates_text: '10 يناير إلى 12 يناير' }));
  const r = await c.step('غرفتين وصاله مع الفطور بكم الليلة', U({ intents: ['price_question'], topics: ['price', 'breakfast'], breakfast: 'with', rooms_count: 2 }));
  check(c.state.draft.kind === 'stay' && c.state.draft.fields.room_type === 'two-bedroom-suite' && !c.state.draft.fields.rooms_count && r.next !== 'human', `4 quoted as the suite, no hand-off (${c.state.draft.kind} ${JSON.stringify(c.state.draft.fields)} ${r.next})`);
  check(r.cards.join() === 'two-bedroom-suite' || /جناح بغرفتي نوم وصالة/.test(r.text), `4 … its card (${r.cards} ${r.text.slice(0, 160)})`);
  check(c.state.draft.fields.adults === 4 && /إفطار/.test(r.text), `4 … with the breakfast for the 4 (${r.text.slice(0, 240)})`);
  const a = await c.step('ابغا غرفتين بكم', U({ intents: ['price_question'], topics: ['price'], rooms_count: 2 }));
  check(a.next !== 'human' && c.state.draft.fields.room_type === 'two-bedroom-suite', `4 «ابغا غرفتين بكم» after it stays the suite (${a.types} ${a.next})`);
});

await block('5', async () => {
  const promises = (x) => context.promisesTeam?.(x) === true;
  // every fixed line that promises the team, in the four languages
  const LINES = ['handoff', 'no_source', 'complaint', 'change_cancel', 'multi_room', 'early_extension', 'media', 'handoff_added', 'departure_extend', 'package_same_day', 'package_handed_summary', 'package_handed', 'still_waiting', 'extend_handed',
    'meals_visitor', 'multi_rooms_none', 'result_multi_gone', 'change_cancel_social', 'multi_room_social', 'early_extension_social', 'still_waiting_social', 'extend_handed_social', 'package_same_day_social', 'package_handed_social', 'cancel_requested', 'cancel_refund',
    'lost_thanks', 'extend_quoted', 'extend_unavailable'];
  for (const k of LINES) for (const L of ['ar', 'en', 'ms', 'id']) if (typeof COPY[k]?.[L] === 'string') check(promises(COPY[k][L]), `5 ${k} (${L}) promises the team: «${COPY[k][L].slice(0, 90)}»`);
  // … and no other line of ours reads as one
  const PENDING = new Set([...LINES, 'package_handed_summary_social', 'still_waiting_late', 'third_language', 'third_language_extra', 'problem_ack']);
  for (const [k, v] of Object.entries(COPY)) if (!PENDING.has(k) && v && typeof v === 'object') for (const L of ['ar', 'en', 'ms', 'id']) if (typeof v[L] === 'string') check(!promises(v[L]), `5 ${k} (${L}) is no promise of the team: «${v[L].slice(0, 90)}»`);
  // every hand-off of the machine ends with the team
  const src = readFileSync(new URL('../supabase/functions/_shared/hub/machine.ts', import.meta.url), 'utf8').split('\n');
  let seen = 0;
  src.forEach((l, i) => {
    if (!/(?<![\w.'])handoff\('/.test(l) || /function handoff|const handoff/.test(l)) return;
    seen++;
    const near = src.slice(Math.max(0, i - 6), i + 4).join('\n');
    check(/next: (?:state === '[a-z]+' \? )?'human'|const H = |human/.test(near), `5 machine.ts:${i + 1}: a hand-off whose next state is not the team's: ${l.trim().slice(0, 120)}`);
  });
  check(seen > 20, `5 the scan saw the hand-offs (${seen})`);
  // the incident: several rooms handed over, then the price asked again — the answer never takes the conversation out of the queue
  const c = conversation({ unit: 'shafa-road', today: FRI });
  await c.step('نبغى غرفتين منفصلتين من 18 يناير إلى 20 يناير لأربعة أشخاص', U({ ...STAY, adults: 4, rooms_count: 2 }));
  for (let k = 0; k < 2 && c.state.state !== 'human'; k++) await c.step('غرفتين كينج', U({ rooms_count: 2, room_type: 'king-room' }));
  check(c.state.state === 'human' && c.state.human_reason === 'multi_room', `5 several rooms → the team (${c.state.state} ${c.state.human_reason})`);
  const p = await c.step('كم سعر الغرفة الواحدة؟', ASK({ rooms_count: 2 }), { phase: 'waiting' });
  check(p.next === 'human' && p.f.messages.length > 0 && p.f.messages.every((m) => m.handoff === true || m.notice === true), `5 an answer while the team holds it keeps the conversation in the queue (${p.types} ${JSON.stringify(p.f.messages.map((m) => [m.notice, m.handoff]))})`);
  // with the assistant again: a new detail is handed over again, never «جمع التفاصيل» with a promise
  const g = { ...c.state.draft, fields: { ...c.state.draft.fields } };
  const d = conversation({ unit: 'shafa-road', today: FRI });
  d.state.draft = g;
  d.state.state = 'collecting';
  d.state.first_reply = false;
  const x = await d.step('خليها ثلاث غرف', U({ rooms_count: 3 }));
  check(x.next === 'human' && x.reason === 'multi_room' && x.types.includes('handoff'), `5 several rooms with the assistant again: a new detail → the team again (${x.types} ${x.next} ${x.reason})`);
  // the net: a composed reply that promises the team puts the conversation with the team
  for (const reply of ['الموقف مجاني. سنعود إليك بالتفاصيل.', 'الموقف مجاني لنزلاء الفندق. سيكمل معك الاستقبال هنا.']) {
    const m = conversation({ unit: 'shafa-road', today: FRI });
    const z = await m.step('هل الموقف مجاني؟', U({ kind: 'hotel_question', intents: ['facility_question'], topics: ['parking'] }), { reply });
    check(z.next === 'human' && z.f.messages.some((q) => q.notice || q.handoff) && !!z.f.note, `5 a reply that promises the team → «بانتظار موظف» (${z.next} ${z.reason})`);
  }
});

await block('6', async () => {
  const c = conversation({ unit: 'airport-road', today: FRI });
  const cv = await c.step('[document:cv]', null);
  check(cv.text.endsWith(say('cv_received')) && cv.next === 'inquiry' && !cv.types.includes('handoff'), `6 a CV → its line, no hand-off (${cv.types} ${cv.next} ${cv.text.slice(0, 80)})`);
  check(say('cv_received') === 'شكرًا لاهتمامك بالعمل معنا، ووصلتنا سيرتك الذاتية.\nيمكنك التقديم على الوظائف المتاحة في الفرعين عبر صفحة «انضم إلى فريقنا»:\nhttps://armadaresidence.com/careers/', '6 … word for word');
  const e = conversation({ unit: 'airport-road', today: FRI, lang: 'en' });
  const ce = await e.step('[document:cv] ‖ Please find my CV attached', U({ kind: 'other', language: 'en', intents: ['other'] }));
  check(ce.text.endsWith(say('cv_received', 'en')) && ce.next !== 'human' && ce.msgs.length === 1, `6 a CV with «my CV attached» → the line alone (${ce.types} ${ce.text.slice(0, 90)})`);
  const q = await e.step('[document:cv] ‖ My CV. Is parking free?', U({ kind: 'hotel_question', language: 'en', intents: ['facility_question'], topics: ['parking'] }), { reply: 'Parking is free for our guests.' });
  check(q.text.includes('Parking is free') || q.text.includes(say('cv_received', 'en')), `6 a question beside a CV is answered (${q.types})`);
  const BK = JSON.stringify({ platform: 'Example Travel', ref: 'TEST-4455', property: 'Armada Residence', check_in: '2027-02-10', check_out: '2027-02-12', room: 'One-Bedroom Suite', guests: '2 adults', name: 'Sam Tester' });
  const b = conversation({ unit: 'airport-road', today: FRI });
  const bk = await b.step(`[document:booking_confirmation] ${BK}`, null);
  const note = String(bk.f.note ?? '');
  check(bk.next === 'human' && bk.reason === 'booking_status' && bk.text.includes(say('media')), `6 a booking confirmation → the team (${bk.next} ${bk.reason} ${bk.text.slice(0, 100)})`);
  for (const x of ['Example Travel', 'TEST-4455', '2027-02-10', '2027-02-12', 'One-Bedroom Suite', 'Sam Tester']) check(note.includes(x), `6 … «${x}» in the internal note (${note.slice(0, 200)})`);
  check(!/TEST-4455|Example Travel/.test(bk.text) && !/\d/.test(String(bk.f.handoff_summary ?? '')), '6 … never to the guest, nor in the alert line');
  const o = await conversation({ unit: 'airport-road', today: FRI }).step('[document:other] عرض سعر لتوريد مفروشات الغرف', null);
  check(o.next === 'human' && o.text.includes(say('media')) && String(o.f.note).includes('عرض سعر لتوريد مفروشات الغرف'), `6 another file → the team, one line on it in the note (${o.next} ${o.f.note})`);
  for (const k of ['id_document', 'payment']) {
    const r = await conversation({ unit: 'airport-road', today: FRI }).step(`[document:${k}]`, null);
    check(r.next === 'human' && r.reason === 'id_document' && r.f.media?.[0]?.category === k && !/ملف أرسله/.test(String(r.f.note)), `6 ${k}: the team, the category alone kept (${r.next} ${r.reason})`);
  }
  for (const opts of [{}, { images: false }]) {
    const r = await conversation({ unit: 'airport-road', today: FRI, ...opts }).step('[document]', null);
    check(r.next === 'human' && r.text.includes(say('media')) && !r.text.includes(say('media_ask_text')), `6 a file that cannot be read${opts.images === false ? ' (the switch off)' : ''} → the team, never «write it as text» (${r.next} ${r.text.slice(0, 90)})`);
  }
  // the PDF really goes to the model as a document; a Word file as its words; anything else is never sent
  const enc = (s) => new TextEncoder().encode(s);
  const pdf = await conversation({ unit: 'airport-road', today: FRI }).step('x', null, { file: { bytes: enc('%PDF-1.4 test'), mime: 'application/pdf' }, vision: { category: 'cv', summary: 'x', booking: null } });
  check(pdf.vision.length === 1 && pdf.vision[0].documents?.length === 1 && pdf.text.endsWith(say('cv_received')), `6 the PDF is read by the model (${pdf.vision.length} ${pdf.types})`);
  const body = requestBody({ layer: 'vision', model: 'claude-sonnet-5-5', system: 's', user: 'u', documents: [{ data: 'AAAA' }] });
  check(body.messages.at(-1).content[0].type === 'document' && body.messages.at(-1).content[0].source.media_type === 'application/pdf' && body.messages.at(-1).content[1].type === 'text', '6 … as a PDF document block before the words');
  const bad = await conversation({ unit: 'airport-road', today: FRI }).step('x', null, { file: { bytes: enc('hello'), mime: 'application/zip' } });
  check(bad.vision.length === 0 && bad.next === 'human', `6 another format → the team without a call (${bad.vision.length} ${bad.next})`);
  // a .docx: one stored entry
  const xml = enc('<w:document><w:body><w:p><w:r><w:t>Curriculum vitae</w:t></w:r></w:p><w:p><w:r><w:t>Front office &amp; guest relations</w:t></w:r></w:p></w:body></w:document>');
  const name = enc('word/document.xml');
  const zip = (() => {
    const u16 = (v) => [v & 255, (v >> 8) & 255];
    const u32 = (v) => [...u16(v & 65535), ...u16(v >>> 16)];
    const loc = [...u32(0x04034b50), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(xml.length), ...u32(xml.length), ...u16(name.length), ...u16(0), ...name, ...xml];
    const cen = [...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(xml.length), ...u32(xml.length), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(0), ...name];
    return new Uint8Array([...loc, ...cen, ...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(1), ...u16(1), ...u32(cen.length), ...u32(loc.length), ...u16(0)]);
  })();
  const words = await engine.docxText?.(zip);
  check(/Curriculum vitae\nFront office & guest relations/.test(words ?? ''), `6 a Word file's words (${JSON.stringify(words)})`);
  const dx = await conversation({ unit: 'airport-road', today: FRI }).step('x', null, { file: { bytes: zip, mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }, vision: { category: 'cv', summary: '', booking: null } });
  check(dx.vision.length === 1 && !dx.vision[0].documents && dx.vision[0].user.includes('Curriculum vitae') && dx.text.endsWith(say('cv_received')), `6 … read by the model as text (${dx.types})`);
  check(media.parseDocument?.('{"category":"id_document","summary":"A name","booking":{"ref":"1"}}')?.summary === '' && media.parseDocument?.('{"category":"spam"}') === null, '6 nothing of an identity document is kept; an unknown category is a failure');
  const long = media.parseDocument?.(JSON.stringify({ category: 'booking_confirmation', booking: { ref: '4111 1111 1111 1111', platform: 'a@b.co X' } }));
  check(!/1111|@/.test(JSON.stringify(long)), `6 a card number or an email is cut from a booking's details (${JSON.stringify(long)})`);
});

if (fails.length) {
  for (const f of fails) console.error('✗', f);
  console.error(`hub-hotfix0101-check: ${fails.length} of ${n} failed`);
  process.exit(1);
}
console.log(`hub-hotfix0101-check: ${n} checks passed`);
void T;
