// Guest Hub — no guest message without a reply (Ahmed, 30 Dec 2026 — DECISIONS.md 2026-12-30 «Guest Hub: the last word»), offline
// (FAST_CHECKS), through the real engine with stubs. Synthetic texts only.
//   1. what may end without a reply: a reaction, a bare thank-you or «ok», an edit or a deletion — nothing else;
//   2. every state × every kind of message × a model that answers, repeats itself, is refused by the guard or is down → something is sent;
//   3. the same message four times in a row → a reply each time, never the same line twice running, the staff not alerted each time;
//   4. 450fcd86: «في أيام الأسبوع» after the prices of one day → the «يبدأ من» list with the dates question, never the same totals;
//   5. the replies are the approved lines: a word for the team gets the team's line, never a question of ours;
//   6. a question is dropped for a newer message only when that message gets a reply; another business's automated reply gets none.
//   node scripts/hub-last-word-check.mjs
import { readFileSync } from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { bareAck, maySilence, otherDays, robotTurn } from '../supabase/functions/_shared/hub/context.ts';
import { fixed } from '../supabase/functions/_shared/hub/copy.ts';
import { newerAnswers } from '../supabase/functions/_shared/hub/supersede.ts';
import { ASK, U, WHERE, conversation } from './hub-conversation-lib.mjs';

let n = 0;
const fails = [];
const check = (ok, msg) => {
  n++;
  if (!ok) fails.push(msg);
};
const STILL = fixed('still_waiting', 'ar');
const ADDED = fixed('handoff_added', 'ar');
const SORRY = fixed('wait_apology', 'ar');

// ── 1 ──
for (const x of ['شكرا', 'شكرًا لك', 'شكراً جزيلاً', 'تمام', 'تمام شكرا', 'طيب', 'اوكي', 'أوك', 'ok', 'OK thanks', 'Thank you so much', 'thx', 'مشكور يعطيك العافية', 'تم ان شاء الله', 'In sha Allah. Jazakallahu khairan', '👍', '🙏🌹', 'terima kasih', 'oke', '\u200fطيب', 'الله يعافيك'])
  check(bareAck(x), `1 «${x}» may end without a reply`);
for (const x of ['نعم', 'Yes', 'لا', 'دقيقة', '؟', '??', 'تمام؟', 'طيب كم السعر', 'شكرا ممكن رقم الفرع', 'اوكي احجز', 'ok 2 nights', 'تمام ٣ ليالي', 'سلام', 'السلام عليكم', 'بالانتظار', 'متى', 'ok but what about breakfast', '', 'خلاص', 'اتمنى تزويدي بالسعر'])
  check(!bareAck(x), `1 «${x}» gets a reply`);
const M = (kind, body = null, payload = {}) => ({ kind, body, payload });
check(maySilence([M('reaction')]) && maySilence([M('unsupported', null, { type: 'revoke' })]) && maySilence([M('unsupported', null, { type: 'edit' }), M('text', 'شكرا')]), '1 a reaction, a deletion, an edit with a thank-you');
check(!maySilence([M('sticker')]) && !maySilence([M('document')]) && !maySilence([M('audio')]) && !maySilence([M('unsupported', null, { type: 'unsupported' })]) && !maySilence([M('text', 'شكرا'), M('text', 'كم السعر')]) && !maySilence([M('text', 'تمام', { button_id: 'hubd:yes' })]) && !maySilence([]), '1 a sticker, a file, a voice note, an unopenable message, a tap: never');
check(maySilence([{ kind: 'audio', body: null, transcript: 'شكراً' }]), '1 a spoken thank-you');

// ── 2 ──
const SAYS = [
  ['a price question', 'كم السعر', ASK()], ['a price for other days', 'طيب وفي أيام الأسبوع كم السعر؟', ASK({ dates_text: 'في أيام الأسبوع' })], ['dates', 'من 13 يناير إلى 15 يناير', WHERE()],
  ['a room by name', 'غرفة بسرير كينج', U({ room_type: 'king-room' })], ['a room we do not know', 'جناح تنفيذي', U()], ['a feature question', 'فيه مدخل خاص؟', U({ kind: 'hotel_question', intents: ['facility_question'], topics: ['facilities'] })],
  ['a greeting', 'السلام عليكم', U({ kind: 'small_talk', intents: ['greeting'], topics: ['greeting'] })], ['a question mark', '؟', U({ kind: 'unclear', intents: ['other'], frustrated: true })],
  ['yes', 'نعم', U({ kind: 'small_talk', intents: ['other'], ack_only: true })], ['a minute', 'دقيقة', U({ kind: 'small_talk', intents: ['other'], ack_only: true })],
  ['a refund', 'أبغى استرداد المبلغ', U({ kind: 'sensitive', sensitive: 'payment', intents: ['payment_question'] })], ['a person', 'التحدث مع موظف', U({ kind: 'staff_request', intents: ['human_request'] })],
  ['a cancellation', 'أبغى ألغي الحجز', U({ kind: 'staff_request', intents: ['booking_cancel'] })], ['a complaint', 'المكيف خربان', U({ kind: 'staff_request', intents: ['complaint'], complaint: true })],
  ['something unclear', 'في عن طريق كذا', U({ kind: 'unclear', intents: ['other'] })], ['out of scope', 'كم سعر الدولار', U({ kind: 'out_of_scope', intents: ['other'] })], ['breakfast', 'والإفطار؟', U({ kind: 'hotel_question', intents: ['price_question'], topics: ['breakfast'] })],
  ['not understood', 'نص غير مفهوم', null], ['a sticker', '[sticker]', null], ['a document', '[document]', null], ['a photo', '[image]', null], ['an unopenable message', '[unsupported]', null], ['an old «yes» button', '[button:hubd:yes]', null],
];
const STAY = WHERE({ adults: 2, breakfast: 'without' });
const before = {
  new: async () => {}, inquiry: async (c) => c.step('السلام عليكم', U({ kind: 'small_talk', intents: ['greeting'], topics: ['greeting'] })),
  collecting: async (c) => c.step('أبغى غرفة', U()), quoted: async (c) => c.step('من 13 يناير إلى 15 يناير، شخصين بدون إفطار', STAY),
  'awaiting the confirmation': async (c) => { await c.step('من 13 يناير إلى 15 يناير، شخصين بدون إفطار', STAY); await c.step('غرفة بسرير كينج', U({ room_type: 'king-room' })); await c.step('سالم محمد علي', U({ guest_name: 'سالم محمد علي' })); },
};
const MODEL = { answers: {}, 'says the same thing': { reply: 'إجابة واحدة لا تتغير من المصادر.' }, 'is refused by the guard': { reply: 'The payload is null.' }, 'is down': { down: true } };
// 4,140 turns: each kind of model in its own worker thread, side by side
const matrix = async (mode) => {
  const m = MODEL[mode];
  let turns = 0;
  const bad = [];
  let of = 0;
  const check = (ok, msg) => { of++; if (!ok) bad.push(msg); };
  for (const [state, go] of Object.entries(before)) for (const phase of [null, 'waiting', 'resume']) for (const [name, text, u] of SAYS) {
    const c = conversation({ unit: 'shafa-road' });
    await go(c);
    if (phase) await c.step('أبي أكلم موظف', U({ kind: 'staff_request', intents: ['human_request'] }));
    const silent = [];
    const same = [];
    let last = null;
    for (let k = 0; k < 3; k++) {
      const r = await c.step(text, u, { min: 10 + k * 3, ...m, ...(phase ? { phase } : {}) });
      turns++;
      if (!r.msgs.length) silent.push(k + 1);
      if (last !== null && r.text && r.text === last && r.tr?.includes('T80')) same.push(k + 1);
      last = r.text;
    }
    check(!silent.length, `2 ${state}${phase ? ` · ${phase}` : ''} · the model ${mode} · ${name}: nothing sent (time ${silent.join(', ')})`);
    check(!same.length, `3 ${state}${phase ? ` · ${phase}` : ''} · the model ${mode} · ${name}: the same line twice running (time ${same.join(', ')})`);
  }
  return { turns, bad, of };
};
if (!isMainThread) {
  parentPort.postMessage(await matrix(workerData));
  process.exit(0);
}
const done = await Promise.all(Object.keys(MODEL).map((mode) => new Promise((ok, no) => {
  const w = new Worker(new URL(import.meta.url), { workerData: mode });
  w.once('message', ok);
  w.once('error', no);
})));
const turns = done.reduce((x, d) => x + d.turns, 0);
for (const d of done) { n += d.of; fails.push(...d.bad); }
check(turns === 4 * 5 * 3 * SAYS.length * 3, `2 every combination ran (${turns})`);

// ── 3 · the staff alerted again at most once an hour, whatever the guest writes ──
{
  const c = conversation({ unit: 'shafa-road' });
  await c.step('أبي أكلم موظف', U({ kind: 'staff_request', intents: ['human_request'] }), { min: 1 });
  const alerts = [];
  for (let k = 0; k < 5; k++) alerts.push((await c.step('ما زلت أنتظر', U({ kind: 'unclear', intents: ['other'], frustrated: true }), { phase: 'waiting', min: 3 + k * 4 })).f.realert === true);
  check(alerts.filter(Boolean).length <= 1, `3 five messages in twenty minutes: one alert again at most (${alerts})`);
}

// ── 4 ──
for (const x of ['طيب الحجز في ايام الاسبوع كم السعر', 'كم سعرها في الأيام العادية؟', 'والسعر باقي الأيام', 'كم السعر في تاريخ ثاني', 'price on weekdays?', 'what about other dates', 'harga hari biasa'])
  check(otherDays([x]), `4 «${x}» asks about other days`);
for (const x of ['كم السعر', 'من 13 يناير إلى 15 يناير', 'كم يوم تقدرون', 'سعر الليلة', 'the price for two days', 'يومين', 'الأسبوع الجاي']) check(!otherDays([x]), `4 «${x}» does not`);
for (const phase of ['waiting', null]) {
  const p = phase ? { phase } : {};
  const c = conversation({ unit: 'shafa-road' });
  await c.step('السلام عليكم', U({ kind: 'small_talk', intents: ['greeting'], topics: ['greeting'] }));
  if (phase) await c.step('أبي أكلم موظف', U({ kind: 'staff_request', intents: ['human_request'] }));
  await c.step('من 13 يناير إلى 14 يناير، شخصين', WHERE({ arrival_text: '13 يناير', departure_text: '14 يناير', dates_text: '13 يناير إلى 14 يناير', adults: 2 }), p);
  await c.step('كم السعر', ASK(), p);
  const r = await c.step('طيب الحجز في ايام الاسبوع كم السعر للغرفه؟', ASK({ dates_text: 'في ايام الاسبوع' }), p);
  const at = phase ?? 'the assistant';
  // 2 Jan 2027 (Ahmed): while the team has the conversation, no price without dates in the message — the dates question alone
  check(/يبدأ من \d/.test(r.text) === !phase && r.text.includes(fixed('price_from_ask', 'ar')) && !r.text.includes('الأسعار لإقامتك') && r.buttons.some((b) => b.startsWith('hubt:')), `4 [${at}] other days → «يبدأ من» (never with the team) with the dates question (${r.text.slice(0, 80)})`);
  check(r.draft.check_in === '2027-01-13' && r.draft.check_out === '2027-01-14', `4 [${at}] the stay quoted stays on the draft`);
  const r2 = await c.step('وفي الأيام العادية بكم؟', ASK({ dates_text: 'الأيام العادية' }), p);
  check(r2.msgs.length > 0 && !/يبدأ من \d/.test(r2.text), `4 [${at}] asked again: the dates question, never the list twice (${r2.text.slice(0, 80)})`);
  const r3 = await c.step('الوصول 20 يناير ليلتين', WHERE({ arrival_text: '20 يناير', departure_text: null, dates_text: '20 يناير ليلتين', nights: 2 }), p);
  check(r3.cards.length > 0 && r3.draft.check_in === '2027-01-20', `4 [${at}] a day named after it is quoted (${r3.types})`);
}

// ── 5 ──
{
  const c = conversation({ unit: 'shafa-road' });
  await c.step('أبغى غرفة', U());
  await c.step('أبي أكلم موظف', U({ kind: 'staff_request', intents: ['human_request'] }));
  const said = [];
  for (let k = 0; k < 4; k++) said.push((await c.step('التحدث مع موظف', U({ kind: 'staff_request', intents: ['human_request'] }), { phase: 'waiting' })).text);
  check(said.every((x) => x.includes(STILL)) && !said.some((x) => /[؟?]/.test(x)), `5 asked for a person again: the team's line, never our question (${said.join(' | ')})`);
  const add = await c.step('وأبغى استرداد المبلغ', U({ kind: 'staff_request', intents: ['other'], topics: ['payment'] }), { phase: 'waiting' });
  check([ADDED, STILL, `${SORRY} ${STILL}`].some((x) => add.text.includes(x)), `5 a request added to the team's: an approved line (${add.text})`);
  const file = await c.step('[document]', null, { phase: 'waiting' });
  check([ADDED, STILL, `${SORRY} ${STILL}`].some((x) => file.text.includes(x)), `5 a file sent while the team is awaited (${file.text})`);
}

{
  // 5f2681b5: two rooms with their dates, handed over; the price asked again and again — never the dates that were given
  const c = conversation({ unit: 'shafa-road' });
  await c.step('أبي أكلم موظف', U({ kind: 'staff_request', intents: ['human_request'] }));
  const two = { rooms_count: 2, adults: 2, children: 1, child_ages: [6] };
  await c.step('كم سعر غرفتين من 13 يناير إلى 15 يناير، بالغان وطفل', WHERE({ ...two, intents: ['stay_booking', 'price_question'], topics: ['price', 'booking_new'] }), { phase: 'waiting', min: 1 });
  for (const [k, x] of ['كم السعر الله يعافيك', 'أتمنى تزويدي بالسعر', 'السعر لو سمحت', 'كم السعر'].entries()) {
    const r = await c.step(x, ASK(), { phase: 'waiting', min: 4 + k * 3, down: k % 2 === 1 });
    check(r.msgs.length > 0 && !/تاريخ وصولك|تاريخي/.test(r.text), `5 two rooms handed over, «${x}»: a reply, never the dates already given (${r.text.slice(0, 90)})`);
  }
  // a6f60ade: an extension with its date while the team is awaited — one line, not two that say the same
  const e = conversation({ unit: 'airport-road' });
  await e.step('أبي أكلم موظف', U({ kind: 'staff_request', intents: ['human_request'] }));
  const out = { id: 'dep-1', ref: 'N-1' };
  await e.step('كم سعر التمديد', U({ kind: 'staff_request', intents: ['policy_question'], topics: ['early_late'], departure: 'extend' }), { phase: 'waiting', min: 2, departure: out });
  const x = await e.step('يوم واحد', U({ kind: 'staff_request', intents: ['policy_question'], topics: ['early_late'], nights: 1, dates_text: 'يوم واحد', departure: 'extend' }), { phase: 'waiting', min: 1, departure: out });
  check(x.msgs.length === 1 && x.text.includes('سجّلنا طلب التمديد'), `5 an extension while the team is awaited: one line (${x.msgs.join(' ‖ ')})`);
}

// ── 6 ──
check(newerAnswers([M('text', 'شخصين')]) && !newerAnswers([M('text', 'شكرا')]) && !newerAnswers([M('reaction')]) && !newerAnswers([]) && !newerAnswers(null), '6 a question waits only for a message that gets a reply');
const agent = readFileSync(new URL('../supabase/functions/hub-agent/index.ts', import.meta.url), 'utf8');
check(/if \(newerAnswers\(waiting\)\) dropAsk\(outcome\.finish\);/.test(agent), '6 hub-agent reads the newer messages before it drops a question');
{
  const robot = 'Thank you for contacting eXtra. Our team will get back to you shortly.';
  const c = conversation({ unit: 'shafa-road', lang: 'en' });
  const a = await c.step(robot, U({ language: 'en', intents: ['other'] }));
  const b = await c.step(robot, U({ language: 'en', intents: ['other'] }), { phase: 'waiting' });
  check(!a.msgs.length && !b.msgs.length && a.next === 'human', '6 another business’s automated reply: the team, nothing sent');
  const same = 'هذه رسالة طويلة تتكرر كل مرة بالنص نفسه';
  const at = (s) => new Date(Date.parse('2026-12-29T10:00:00Z') + s * 1000).toISOString();
  const loop = (copies, gap) => Array.from({ length: copies }, (_, k) => [{ author: 'us', body: STILL, at: at(k * 60) }, { author: 'guest', body: same, at: at(k * 60 + gap) }]).flat();
  const now = (k, gap) => [{ kind: 'text', sent_at: at(k * 60 + gap) }];
  const run = (copies, gap, text = same) => robotTurn(now(copies, gap), [text], [...loop(copies, gap), { author: 'us', body: STILL, at: at(copies * 60) }]);
  check(run(4, 5) && !run(3, 5) && !run(4, 45) && !run(4, 5, 'كم السعر؟'), '6 one long text for the fifth time, seconds after each of our messages: the loop ends; a guest who repeats does not end it');
}

for (const f of fails.slice(0, 40)) console.log(`✗ ${f}`);
console.log(`hub-last-word-check: ${fails.length ? `${fails.length} of ${n} failed` : `${n} checks passed`}`);
process.exit(fails.length ? 1 : 0);
