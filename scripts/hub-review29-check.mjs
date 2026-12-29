// Guest Hub — the repair session of 29 Dec 2026 (Ahmed's brief of that day — DECISIONS.md 2026-12-29 «Guest Hub: the repair session»),
// offline (FAST_CHECKS): one neutral case per faulty conversation of 26–29 Dec, through the real engine with stubs — the guest's
// wording is rewritten, no name, no number. Every case failed on the engine before this session. In the brief's order:
//   1. the learned cards: never against a published policy, never one guest's case;
//   2. the first message that cannot be opened (131060), an event right beside a readable message, two in a row;
//   3. a price question gets a price; 4. dates; 5. meaning; 6. the apology; 7. by the hour; 8. internal words; 9. one reply per turn.
//   node scripts/hub-review29-check.mjs
import { existsSync, readFileSync } from 'node:fs';
import { runTurn, undatedBreakfast } from '../supabase/functions/_shared/hub/engine.ts';
import { claimOf, freshState, nextState } from '../supabase/functions/_shared/hub/eval.ts';
import { readNights, resolveStay } from '../supabase/functions/_shared/hub/dates.ts';
import { applyDates } from '../supabase/functions/_shared/hub/understand.ts';
import * as CTX from '../supabase/functions/_shared/hub/context.ts';
import * as GUARD from '../supabase/functions/_shared/hub/guard.ts';
import * as LEARN from '../supabase/functions/_shared/hub/learn.ts';
import { fixed } from '../supabase/functions/_shared/hub/copy.ts';
import { decide } from '../supabase/functions/_shared/hub/machine.ts';
import { askOnly } from '../supabase/functions/_shared/hub/supersede.ts';
import { longDate } from '../supabase/functions/booking-request/email.ts';
import { sarText } from '../supabase/functions/booking-request/rules.ts';
import { CONTENT, claimFor, knowledgeFor } from './hub-fixtures-lib.mjs';
const FACTS = await import('../supabase/functions/_shared/hub/facts.ts').catch(() => ({}));

let n = 0;
const fails = [];
const check = (ok, msg) => {
  n++;
  if (!ok) fails.push(msg);
};
/** a case that throws is a failed case (the engine before this session lacks some of the pieces) */
const part = async (name, f) => {
  try {
    await f();
  } catch (e) {
    check(false, `${name} threw: ${String(e?.message ?? e).slice(0, 140)}`);
  }
};
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

const TODAY = '2026-12-29'; // Tuesday
const NOW = Date.parse('2026-12-29T10:00:00Z');
const T = (branch, key, ar, en, capacity, xb = 0) => ({ branch, key, name_ar: ar, name_en: en, size_m2: 40, bed_ar: 'سرير كينج', bed_en: 'King bed', capacity, extra_beds_max: xb, bookable: true, sort: 1 });
const ROOMS = [T('airport-road', 'king-room', 'غرفة بسرير كينج', 'King Room', 2), T('airport-road', 'one-bedroom-suite', 'جناح بغرفة وصالة', 'One-Bedroom Suite', 2, 1),
  T('airport-road', 'two-bedroom-suite', 'جناح بغرفتي نوم وصالة', 'Two-Bedroom Suite', 4, 1), T('shafa-road', 'king-room', 'غرفة بسرير كينج', 'King Room', 2),
  T('shafa-road', 'one-bedroom-suite', 'جناح بغرفة وصالة', 'One-Bedroom Suite', 2, 1), T('shafa-road', 'jacuzzi-studio', 'استديو بجاكوزي', 'Studio with Jacuzzi', 2),
  T('shafa-road', 'two-bedroom-suite', 'جناح بغرفتي نوم وصالة', 'Two-Bedroom Suite', 4, 1), T('shafa-road', 'two-bedroom-jacuzzi-suite', 'جناح بغرفتي نوم وجاكوزي', 'Two-Bedroom Suite with Jacuzzi', 4, 1)];
ROOMS.push({ ...T('shafa-road', 'accessible-room', 'غرفة مهيأة لذوي الاحتياجات الخاصة', 'Accessible Room', 2), sort: 9 });
const RATE = { 'accessible-room': 190, 'king-room': 200, 'one-bedroom-suite': 230, 'two-bedroom-suite': 330, 'jacuzzi-studio': 240, 'two-bedroom-jacuzzi-suite': 340 };
const nightsOf = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const adapter = (gone = []) => ({
  source: 'fixture', roomTypes: async (b) => ROOMS.filter((r) => !b || r.branch === b), fromPrice: async (b, k) => RATE[k] ?? null,
  fromPrices: async (b) => ROOMS.filter((r) => r.branch === b).map((r) => ({ key: r.key, price: RATE[r.key] })),
  roomsFree: async () => 3,
  quote: async (s) => (gone.includes(s.room_type) ? { kind: 'unavailable', reason: 'sold_out' }
    : { kind: 'quote', total: RATE[s.room_type] * Math.max(1, nightsOf(s.check_in, s.check_out)) + (s.breakfast === 'with' ? 25 * s.adults * nightsOf(s.check_in, s.check_out) : 0), base_total: null, instant: true, reason: null, nights: [], offer: null, promo: null }),
  book: async (d) => ({ kind: 'confirmed', ref: d.ref, total: 400, reason: null, booking: { status: 'confirmed', ref: d.ref, id: 'r1' } }),
});
const P = (ar, en, price) => ({ name_ar: ar, name_en: en, price, was_price: null, items_ar: ['تزيين الغرفة'], items_en: ['Room decoration'] });
const PACKS = [P('الباقة الفضية', 'Silver Package', 299), P('الباقة الذهبية', 'Gold Package', 450), P('الباقة البلاتينية', 'Platinum Package', 799)];
const OFFERS = [{ live: { slug: 'celebration-packages', category: 'individuals', kind: 'packages', branches: ['airport-road', 'shafa-road'], valid_from: null, valid_to: '2026-12-31', title_ar: 'باقات المناسبات', title_en: 'Celebration Packages',
  short_ar: 'تزيين الغرف لمناسبتك.', short_en: 'Room decoration for your occasion.', note_ar: 'لا تشمل سعر الغرفة.', note_en: 'The room is not included.', packages: PACKS } }];
const U = (o = {}) => ({ kind: 'booking', sensitive: null, ack_only: false, intents: ['stay_booking'], topics: [], new_topic_hint: null, branch: null, check_in: null, check_out: null,
  nights: null, dates_text: null, dates_calendar: null, arrival_text: null, departure_text: null, room_type: null, breakfast: null, adults: null, children: null, child_ages: null, extra_beds: null, rooms_count: null,
  guest_name: null, booking_ref: null, package: null, language: 'ar', complaint: false, frustrated: false, confidence: { kind: 0.95, intents: 0.95 }, ...o });
const ASK = (o = {}) => U({ kind: 'hotel_question', intents: ['price_question'], topics: ['price'], ...o });
const WHERE = (o = {}) => U({ arrival_text: '13 يناير', departure_text: '15 يناير', dates_text: '13 يناير إلى 15 يناير', ...o });

/** a conversation: each step is the guest's text (or a tap / an unopened message) with what the model read; the state, the draft and
 *  the history go on from step to step as in production */
function conversation(o = {}) {
  let st = freshState();
  let hist = [];
  let i = 0;
  const base = claimFor({ id: 'r29', unit: o.unit ?? 'airport-road', language: o.lang ?? 'ar', messages: ['x'] });
  const ctx = { ...base, unit: { ...base.unit, skills: ['shared_knowledge', 'stay_services', 'room_booking', 'group_request', 'hall_request'] }, today: TODAY,
    settings: { ...base.settings, show_prices: true, show_prices_by_branch: { 'airport-road': true, 'shafa-road': true }, instant_booking: true, limits: { max_nights: 90, same_day_cutoff: '23:45' }, group_min_rooms: 5,
      package_followup: true, cards_followup: true, price_first: true, multi_room: false, extra_languages: true, resume_minutes: 30, reply_max_chars: 600 } };
  const step = async (text, u = null, s = {}) => {
    i++;
    const at = new Date(NOW + (s.min ?? i) * 60_000).toISOString();
    const c = claimOf(ctx, { key: 'r29', language: o.lang ?? 'ar', context: { ad: !!o.ad, price_first: true, extra_languages: true } }, Array.isArray(text) ? text.join('\n') : text, { ...st, history: hist.slice(-12) }, base.unit.persona, i);
    c.topics = base.topics;
    c.unit = { ...c.unit, ...ctx.unit, mode: 'licensed' };
    c.settings = ctx.settings;
    c.today = TODAY;
    c.turn = { ...c.turn, mode: 'live', is_test: false };
    c.conversation = { ...c.conversation, ad: !!o.ad, is_test: false, window_expires_at: '2099-01-01T00:00:00Z', ...(s.phase ? { human_phase: s.phase } : {}) };
    Object.assign(c, { bookings: o.bookings ?? [], history: hist.slice(-12), staff_names: [], team_texts: [], fees: { breakfast: { adult: 25, child_tiers: [{ up_to_age: 6, price: 0 }, { up_to_age: 12, price: 12.5 }] }, extra_bed_per_night: 50 } });
    const tap = typeof text === 'string' ? /^\[button:(.+)\]$/.exec(text) : null;
    const id = tap ? tap[1].replace('{draft}', st.draft?.id ?? 'd').replace('{v}', String(st.draft?.version ?? 1)) : null;
    c.messages = text === '[unsupported]' ? [{ id: `m${i}`, kind: 'unsupported', body: null, payload: { type: 'unsupported', code: '131060' }, sent_at: at }]
      : tap ? [{ id: `m${i}`, kind: 'button_reply', body: s.title ?? 'زر', payload: { button_id: id }, sent_at: at }]
      : (Array.isArray(text) ? text : [text]).map((b, k) => ({ id: `m${i}-${k}`, kind: 'text', body: b, payload: {}, sent_at: at }));
    const calls = [];
    const r = await runTurn(c, {
      model: async (q) => {
        for (const k of u?.topics ?? []) if (!base.topics.some((x) => x.key === k)) throw new Error(`unknown topic ${k}`);
        if (q.layer === 'understand' || q.layer === 'tag') return { ok: true, text: JSON.stringify(u ?? U({ kind: 'unclear', intents: ['other'] })), input_tokens: 10, output_tokens: 5, latency_ms: 1 };
        if (q.layer === 'compose') {
          calls.push(q.user);
          if (s.down) return { ok: false, text: '', input_tokens: 0, output_tokens: 0, latency_ms: 1, error: 'other' };
          const rep = typeof s.reply === 'function' ? s.reply(calls.length, q) : s.reply ?? (o.lang === 'en' ? 'A short answer from the sources.' : 'إجابة قصيرة من المصادر.');
          return { ok: true, text: JSON.stringify({ reply: rep, used_card_ids: [], unanswered: s.unanswered ?? [] }), input_tokens: 10, output_tokens: 5, latency_ms: 1 };
        }
        return { ok: false, text: '', input_tokens: 0, output_tokens: 0, latency_ms: 1, error: 'other' };
      },
      knowledge: async (x, t, L, b) => knowledgeFor(x, t, L, b), offers: async () => OFFERS, adapter: adapter(o.gone ?? []), content: CONTENT,
      longDate: (x, L) => longDate(CONTENT, x, L), sarText: (x, L) => sarText(x, L), covers: async () => ({}), now: () => Date.parse(at) + 3000,
    });
    const f = r.finish;
    hist.push(...c.messages.filter((m) => m.body || m.kind === 'unsupported').map((m) => ({ author: 'guest', body: m.body ?? '', kind: m.kind, at, ...(m.payload.button_id ? { button_id: m.payload.button_id } : {}) })), ...f.messages.map((m) => ({ author: 'us', body: m.body, kind: m.kind, at })));
    st = { ...nextState(st, String(text), f), history: [] };
    const d = f.decision;
    return { f, d, acts: d.actions, types: d.actions.map((a) => (typeof a === "string" ? a : a.type)), text: f.messages.map((m) => m.body).join('\n'), msgs: f.messages.map((m) => m.body), next: f.state ?? st.state, reason: d.reason ?? null, tr: d.transitions, draft: st.draft?.fields ?? {},
      cards: f.messages.map((m) => m.payload?.room_card).filter(Boolean), buttons: f.messages.flatMap((m) => (m.payload?.buttons ?? []).map((b) => b.id)), compose: calls };
  };
  const us = (body) => hist.push({ author: 'us', body, kind: 'text', at: new Date(NOW + i * 60_000 + 30_000).toISOString() });
  return { step, us, get state() { return st; } };
}
const FROM_HEAD = /يبدأ من \d|From SAR \d|starting|from SAR/i;
const SORRY = 'نعتذر عن سوء الفهم';
const has = (r, ...xs) => xs.every((x) => r.text.includes(x));
const AD = 'مرحبًا، أبغى أعرف الأسعار والتوفر في أرمادا ريزيدنس طريق الشفا';
const adPrice = (b = 'shafa-road') => ASK({ intents: ['greeting', 'price_question', 'availability_question'], topics: ['price', 'availability'], branch: b });

// ═══ 1. the learned cards ═══
await part('1', () => {
  const o = LEARN.officialPolicies({ ...CONTENT, policy_times: { check_in: '16:00', check_out: '12:00', late_checkout: { '14:00': 100, '16:00': 200 }, breakfast: ['07:00', '10:30'] } });
  const hit = (s) => LEARN.policyConflict(s, o);
  check(hit('موعد المغادرة الساعة 2:00 ظهرًا.') === 'check_out', '1 191406a5 a staff reply with another check-out time is against the policy');
  check(hit('موعد المغادرة الساعة 12:00 ظهرًا، والدخول الساعة 4:00 عصرًا.') === null, '1 … the published times pass');
  check(hit('Check-out is at 2:00 PM.') === 'check_out' && hit('Check-in is from 2 PM.') === 'check_in', '1 … in English too');
  check(hit('تأخير المغادرة حتى الساعة 2:00 ظهرًا مقابل 100 ريال حسب التوفر.') === null, '1 … the published late check-out, with its fee, is no contradiction');
  check(hit('نسمح بتأخير المغادرة حتى الساعة 2:00 ظهرًا.') === 'check_out', '1 … a late check-out promised without its terms is');
  check(LEARN.oneCase('خلاص نخليك لين الساعة 2 هالمرة') === true && LEARN.oneCase('نعطيك خصم خاص عشانك') === true, '1 one guest\'s courtesy or discount is one case');
  check(LEARN.oneCase('يوجد ميكروويف في اللوبي') === false, '1 … a general fact is not');
  // the review of 29 Dec 2026: a colleague's own wordings — an hour with no word beside it, a spoken hour, what was done «لك»
  const waits = (s) => !!hit(s) || LEARN.oneCase(s);
  for (const s of ['تشيك اوت 2', 'الشيك اوت الساعة وحدة', 'تم السماح لك للساعة 2', 'سوينا لك خصم', 'الفطور من 7 إلى 11', 'الخروج ثنتين الظهر', 'المغادرة لين الساعة ثنتين', 'checkout is 2', 'الفطور من 6 ونص لين 10', 'الدخول 2',
    'عطيناك تمديد للساعة 3', 'خصمنا لك', 'هنعملك خصم', 'تم التمديد', 'مسموح لك تتأخر']) check(waits(s), `1 the review: «${s}» waits for Ahmed`);
  for (const s of ['تشيك اوت 12', 'الخروج الساعة اثنعش الظهر', 'الدخول 4', 'الدخول الساعة أربع العصر', 'الفطور من 7 إلى 10 ونص', 'المغادرة 12 والدخول 4', 'الفطور لشخصين', 'دخول 2 أشخاص', 'الوصول 1 يناير', 'الإفطار في الدور 2', 'عندنا لكم مواقف خلف الفندق', 'نوفر لك مواقف مجانية',
    'المغادرة الساعة 12:00 ظهرًا، والتأخير حتى الساعة 2:00 ظهرًا برسم 100 ريال', 'قسم الإفطار في قائمة المقهى من 6:00 صباحًا إلى 1:00 ظهرًا', 'الله يكرمك']) check(!waits(s), `1 the review: «${s}» does not (${hit(s)} ${LEARN.oneCase(s)})`);
  const facts = (text_ar, text_en, said) => LEARN.replyOutcome(LEARN.checkFacts(JSON.stringify({ facts: [{ verdict: 'card', reason: null, service_price: false, title_ar: 'معلومة', title_en: 'Info', text_ar, text_en, short_ar: 'معلومة', topic_keys: ['checkin_checkout'], contradicts: [] }] }),
    { mode: 'staff_reply', prices: false, topics: ['checkin_checkout', 'facilities'], cards: [], links: [], forbidden: [], today: TODAY, official: o, said }).facts);
  const a = facts('موعد المغادرة الساعة 2:00 ظهرًا.', 'Check-out is at 2:00 PM.', 'المغادرة الساعة 2');
  check(!a.learn.length && a.decision?.kind === 'policy' && a.decision.note === 'check_out', `1 the card waits for review with the reason (${JSON.stringify(a.decision)})`);
  const b = facts('يمكن الجلوس في اللوبي بعد المغادرة.', 'You can sit in the lobby after check-out.', 'عشانك هالمرة اجلس في اللوبي');
  check(!b.learn.length && b.decision?.kind === 'one_off', `1 … one guest's case too (${JSON.stringify(b.decision)})`);
  const c = facts('يوجد مصلى في الدور الأرضي.', 'There is a prayer room on the ground floor.', 'المصلى في الدور الأرضي');
  check(c.learn.length === 1 && !c.decision, '1 … a general fact goes live as before');
  const own = facts('يمكن المغادرة بعد الظهر.', 'You can leave in the afternoon.', 'تشيك اوت 2');
  check(own.decision?.kind === 'policy' && own.decision.note === 'check_out' && !own.learn.length, `1 the review: the colleague's own words are held against the policies too (${JSON.stringify(own.decision)})`);
  check(/THE PROPERTY'S POLICIES|policy:/.test(read('supabase/functions/_shared/hub/learn-run.ts') + read('supabase/functions/_shared/hub/learn.ts')) && /one_off/.test(read('docs/guest-hub/prompts.md')), '1 the model sees the policies beside the cards');
});

// ═══ 2. a message that cannot be opened ═══
await part('2', async () => {
  const c = conversation({ unit: 'shafa-road' });
  const r = await c.step('[unsupported]');
  check(has(r, 'مرحبًا بك في أرمادا ريزيدنس', 'رسالتك الأولى لم تصلنا كاملة. أعد إرسالها من فضلك، أو اختر موعد إقامتك لنرسل لك الأسعار.') && r.buttons.length === 4 && r.msgs.length === 1,
    `2 the first message (131060): the welcome, the approved text and the four date buttons (${r.text.slice(0, 120)} · ${r.buttons})`);
  const t = await c.step('[button:hubt:tomorrow]', null, { title: 'بكرة' });
  check(t.types.includes('ask') && t.draft.check_in === '2026-12-30' && t.draft.check_out === '2026-12-31', `2 … one tap brings the stay (${t.types} ${t.draft.check_in})`);
  const p = conversation();
  await p.step('[unsupported]');
  const q = await p.step('كم السعر', ASK());
  check(FROM_HEAD.test(q.text), `2 / a815a0cf … a price asked after it gets the list (${q.text.slice(0, 90)})`);
  const w = conversation();
  await w.step('[unsupported]');
  const w2 = await w.step('[unsupported]');
  check(w2.next === 'human' && w2.reason === 'unsupported', `2 two in a row, nothing readable → the team (${w2.reason})`);
  const e = conversation({ lang: 'en' });
  const e1 = await e.step('[unsupported]');
  check(e1.text.includes("Your first message didn't reach us in full. Please send it again, or choose your dates and we'll send you the prices.") || fixed('unopened_first', 'en').startsWith("Your first message didn't reach us in full."), '2 … the English text');
});
await part('2 beside', async () => {
  // ebb8d42e, 801bfeb6, f47f72db, 4831ff9e, 2039e1fa, a65ab1f2: right beside a readable message or a tap
  const c = conversation();
  await c.step(AD, adPrice('airport-road'));
  await c.step('[button:hubt:tomorrow]', null, { title: 'بكرة', min: 2 });
  const r = await c.step('[unsupported]', null, { min: 2.5 });
  check(!r.msgs.length && r.next !== 'human', `2 ebb8d42e right beside a tap: recorded, nothing sent (${r.text})`);
  const mig = existsSync(new URL('../supabase/migrations/20261229100000_guest_hub_repair.sql', import.meta.url)) ? read('supabase/migrations/20261229100000_guest_hub_repair.sql') : '';
  check(/hub_control_event/.test(mig) && /'revoke'/.test(mig) && /'edit'/.test(mig) && /'system'/.test(mig), '2 a message withdrawn, edited or a system event opens no turn (SQL)');
  check(askOnly({ messages: [{ kind: 'text', body: 'x' }], decision: { actions: [{ type: 'unopened_first' }], reason: 'unsupported', next: 'inquiry', transitions: ['T68'] } }) === true, '2 a readable message that arrives before the reply goes out: only that one is answered');
});

// ═══ 3. a price question gets a price ═══
await part('3 asked again', async () => {
  for (const [code, words, u] of [['20a7595a', 'طيب كم سعر الليلة', U({ intents: ['price_question'], topics: ['price'] })], ['19240108', 'ليلة واحدة كم سعر', U({ intents: ['price_question', 'stay_booking'], topics: ['price'], nights: 1 })], ['43c58768', 'الأسعار كم؟', U({ intents: ['price_question'], topics: ['price', 'booking_new'] })],
    ['1196e390', 'بكم الغرفة', U({ intents: ['price_question', 'stay_booking'], topics: ['price', 'booking_new'] })]]) {
    const c = conversation({ unit: 'shafa-road', ad: true });
    const a = await c.step(AD, adPrice());
    check(!FROM_HEAD.test(a.text) && a.buttons.length === 4, `3 ${code} the ad's first reply stays the dates question`);
    const r = await c.step(words, u);
    check(FROM_HEAD.test(r.text) && r.buttons.length === 4 && !r.text.includes(SORRY), `3 ${code} asked again without dates → «يبدأ من» with the date buttons (${r.text.slice(0, 90)})`);
    const again = await c.step('السعر؟', ASK());
    check(!FROM_HEAD.test(again.text), `3 ${code} … once`);
  }
  const b = conversation({ unit: 'airport-road', ad: true });
  await b.step(AD, adPrice('airport-road'));
  await b.step('[button:hubt:other]', null, { title: 'تاريخ آخر' });
  const r = await b.step('بكم الغرفة ليلة واحدة', U({ intents: ['price_question', 'stay_booking'], topics: ['price'], nights: 1 }));
  check(FROM_HEAD.test(r.text), `3 b728d7b8 after «تاريخ آخر» the price asked → the list (${r.text.slice(0, 80)})`);
});
await part('3 approximate', async () => {
  const c = conversation({ unit: 'shafa-road', ad: true });
  await c.step(AD, adPrice());
  await c.step('ممكن من 6 إلى 10 شهر 1', U({ intents: ['stay_booking', 'price_question'], topics: ['price'], arrival_text: '6 شهر 1', departure_text: '10 شهر 1', dates_text: 'من 6 إلى 10 شهر 1' }));
  const no = await c.step('لا أقصد أكون عندكم بهذا الوقت، ما راح آخذ 4 ليال', U({ frustrated: true, dates_text: 'بهذا الوقت' }));
  check(!no.draft.check_out && no.draft.check_in === '2027-01-06', `3 1687a23a the nights refused are not kept (${no.draft.check_in} → ${no.draft.check_out})`);
  const r = await c.step('أعطنا الأسعار تقريبًا، بعد أول أسبوع في شهر 1', U({ intents: ['price_question'], topics: ['price'], nights: 4, dates_text: 'بعد أول أسبوع في شهر 1' }));
  check(FROM_HEAD.test(r.text), `3 1687a23a an approximate price → «يبدأ من» (${r.text.slice(0, 90)})`);
});
await part('3 after the cards', async () => {
  const c = conversation();
  await c.step('أبي أحجز من 13 يناير إلى 15 يناير لشخصين', WHERE({ adults: 2 }));
  const again = await c.step('كم السعر؟', ASK());
  check(again.text.includes('400 ريال') && !/البطاقات أعلاه|الاسم الكامل/.test(again.text), `3 aea95853 asked after the cards → the totals (${again.text.slice(0, 110)})`);
  await c.step('[button:hub:book:{draft}:king-room:{v}]', null, { title: 'احجز' });
  await c.step('[button:hubb:without]', null, { title: 'بدون إفطار' });
  const name = await c.step('كم الإجمالي؟', ASK());
  check(name.text.includes('400 ريال') && !/الملخص|ملخص/.test(name.text), `3 8a7e3ed8 at the name step → the chosen room's total, no summary named (${name.text.slice(0, 120)})`);
  const high = await c.step('السعر مرتفع', U({ kind: 'hotel_question', intents: ['price_question'], topics: ['price'] }));
  check(!/الاسم الكامل/.test(high.text) && !high.types.includes('ask'), `3 8a7e3ed8 «السعر مرتفع» is never answered with the name question (${high.types})`);
});
await part('3 jacuzzi', async () => {
  const c = conversation({ unit: 'shafa-road', gone: ['jacuzzi-studio'] });
  await c.step('أبي أحجز من 13 يناير إلى 15 يناير لشخصين', WHERE({ adults: 2 }));
  const r = await c.step('كم سعر غرفة الجاكوزي؟', U({ kind: 'hotel_question', intents: ['price_question'], topics: ['price', 'jacuzzi_balcony'], room_type: 'jacuzzi-studio' }));
  check((r.cards.length ? r.cards.every((k) => /jacuzzi/.test(k)) : /جاكوزي: 680 ريال/.test(r.text)) && !/سعر الإفطار|غرفة بسرير كينج/.test(r.text), `3 6b9455e0 the jacuzzi rooms' price, never the breakfast's (${r.cards} · ${r.text.slice(0, 90)})`);
  const c2 = conversation({ unit: 'shafa-road' });
  await c2.step('أبي أحجز من 13 يناير إلى 15 يناير لشخصين', WHERE({ adults: 2 }));
  await c2.step('استديو بجاكوزي', U({ room_type: 'jacuzzi-studio' }));
  const ph = await c2.step('توجد صور أكثر؟', U({ kind: 'hotel_question', intents: ['facility_question'], topics: ['room_types'] }));
  check(/https:\/\/armadaresidence\.com\//.test(ph.text), `3 6b9455e0 photos asked while buttons are open → the page (${ph.text.slice(0, 100)})`);
});
await part('3 extra bed', async () => {
  const c = conversation();
  await c.step('من 13 يناير إلى 15 يناير', WHERE());
  const r = await c.step('خمسة بالغين', U({ adults: 5 }));
  check(r.next === 'human' && r.text.includes('660 ريال') && r.text.includes('سرير إضافي'), `3 4946bcc6 the suite's price for the dates in the same message as the hand-off (${r.text.slice(0, 170)})`);
  const again = await c.step('خمسة', U({ adults: 5 }), { phase: 'waiting' });
  const more = await c.step('أبي أعرف السعر', ASK(), { phase: 'waiting' });
  check(!again.text.includes('الخيار المناسب لعدد الضيوف') && more.text.includes('660 ريال') && !more.text.includes('الخيار المناسب لعدد الضيوف'), `9 4946bcc6 the hand-off line is not sent three times (${again.text.slice(0, 60)} | ${more.text.slice(0, 60)})`);
});
await part('3 several rooms', async () => {
  const c = conversation({ unit: 'shafa-road' });
  await c.step('كم سعر غرفتين من 13 يناير إلى 15 يناير', WHERE({ kind: 'hotel_question', intents: ['price_question'], topics: ['price'], rooms_count: 2 }));
  const r = await c.step('2 بالغين و3 أطفال العمر 11-6 سنة', U({ topics: ['occupancy', 'children'], adults: 2, children: 3 }));
  check(r.next === 'human' && r.reason === 'multi_room' && r.text.includes('400 ريال') && !/الاسم الكامل/.test(r.text), `3 5f2681b5 the price of one room for the dates, then the hand-off — no name asked (${r.reason} ${r.text.slice(0, 120)})`);
  check(r.draft.check_in === '2027-01-13' && r.draft.check_out === '2027-01-15', `4 5f2681b5 the children's ages «11-6 سنة» are no dates (${r.draft.check_in})`);
  const s = await c.step('جناح بغرفتين', U({ topics: ['room_types'], room_type: 'two-bedroom-suite' }), { phase: 'waiting' });
  check(s.text.includes('660 ريال'), `3 5f2681b5 «جناح بغرفتين» after it → that suite's price (${s.text.slice(0, 120)})`);
  const e = conversation({ lang: 'en' });
  await e.step('15 January check in, 16 January check out, I need 4 rooms', U({ language: 'en', arrival_text: '15 January', departure_text: '16 January', dates_text: '15 January to 16 January', rooms_count: 4 }));
  const e2 = await e.step('2 adults in each room', U({ language: 'en', adults: 8 }));
  check(e2.next === 'human' && /SAR 200/.test(e2.text) && !/full name/i.test(e2.text), `3 2bd04110 four rooms: the price per room, no name (${e2.text.slice(0, 130)})`);
  const k = conversation();
  await k.step('من 13 يناير إلى 15 يناير 4 بالغين', WHERE({ adults: 4 }));
  const k2 = await k.step('غرفتين', U({ rooms_count: 2 }));
  check(k2.next === 'human' && k2.text.includes('سعر الغرفة الواحدة') && !/الاسم الكامل/.test(k2.text), `3 1125739c two rooms after the cards: the price per room, then the team (${k2.text.slice(0, 120)})`);
});

// ═══ 4. dates ═══
await part('4 our website\'s request', async () => {
  const UI = JSON.parse(read('content/ui.json'));
  const TX = JSON.parse(read('supabase/functions/_shared/hub/text.generated.json')).site_request ?? {};
  // every language the site sends (ui.json → form.whatsapp_message): a new one, or a changed label, fails here until it is read
  const langs = Object.keys(UI).filter((k) => UI[k]?.form?.whatsapp_message);
  check(langs.length >= 2 && langs.every((l) => TX[l]), `4 c1fa7181 every language the site sends is read (${langs} · ${Object.keys(TX)})`);
  for (const lang of langs) {
    const site = FACTS.siteRequest([Object.entries(TX[lang]?.labels ?? {}).map(([k, label]) =>
      `${label}: ${{ branch: lang === 'ar' ? 'أرمادا ريزيدنس – طريق الشفا' : 'Armada Residence – Shafa Road', room: lang === 'ar' ? 'جناح بغرفة وصالة' : 'One-Bedroom Suite', check_in: '2027-01-13', check_out: '2027-01-15', adults: '2', children: '0', extra_beds: '0' }[k] ?? 'x'}`).join('\n')]);
    check(site?.branch === 'shafa-road' && site.check_in === '2027-01-13' && site.check_out === '2027-01-15' && site.adults === 2 && site.children === 0 && !!site.room, `4 c1fa7181 every field of the ${lang} request is read by its label (${JSON.stringify(site)})`);
  }
  // the model split the English request and lost its dates: the code reads them and quotes at once
  const c = conversation({ lang: 'en' });
  const lab = JSON.parse(read('supabase/functions/_shared/hub/text.generated.json')).site_request.en.labels;
  const r = await c.step(`Hello, I would like to request a booking.\n${lab.branch}: Armada Residence – Airport Road\n${lab.room}: One-Bedroom Suite\n${lab.check_in}: 2027-01-13\n${lab.check_out}: 2027-01-15\nNights: 2 nights\n${lab.adults}: 2\n${lab.children}: 0`,
    U({ language: 'en', room_type: 'one-bedroom-suite', adults: 2, children: 0 }));
  check(r.next === 'quoted' && r.cards.includes('one-bedroom-suite') && /SAR 460/.test(r.text), `4 c1fa7181 the English request quoted at once (${r.next} ${r.cards} ${r.text.slice(0, 90)})`);
});
await part('4 read dates never asked again', async () => {
  const c = conversation({ unit: 'shafa-road', lang: 'en', ad: true });
  await c.step(AD, adPrice());
  // the guard refuses the wording twice (the wrong language) → the fallback asks only what is missing
  const r = await c.step('1 January to 2nd January', U({ language: 'en', arrival_text: '1 January', departure_text: '2nd January', dates_text: '1 January to 2nd January' }), { reply: 'كم عدد البالغين؟' });
  check(!/arrival date|check-in and check-out|dates? (?:of|do)|31 December|\d{1,2} (?:January|December) to/i.test(r.text) && /adult/i.test(r.text), `4 319d4a27 the dates read are not asked again, only the adults (${r.text.slice(0, 140)})`);
});
const stay = (o, today = TODAY) => resolveStay({ arrival_text: null, departure_text: null, dates_text: null, nights: null, ...o }, today);
const at = (r) => `${r.status} ${r.why ?? ''} ${r.check_in} → ${r.check_out}`;
await part('4 the resolver', () => {
  let r = stay({ dates_text: 'شهر من تاريخ 1-4-2027', phrase: 'شهر من تاريخ 1-4-2027' });
  check(r.status === 'confirm' && r.why === 'long_stay' && r.check_in === '2027-04-01' && r.check_out === '2027-05-01', `4 0ac83021 «شهر» as a length of stay, confirmed (${at(r)})`);
  r = stay({ arrival_text: '1-4-2027', departure_text: '1-5-2027' });
  check(r.status === 'confirm' && r.why === 'long_stay' && r.check_in === '2027-04-01' && r.check_out === '2027-05-01', `4 0ac83021 1-4-2027 to 1-5-2027 is a month, no wrong order (${at(r)})`);
  r = stay({ dates_text: '31.12' });
  check(r.check_in === '2026-12-31' && !r.check_out, `4 adf7a21d «31.12» is 31 December (${at(r)})`);
  // the review of 29 Dec 2026: when one side can only be month then day, the other was written the same way — and neither is asked back
  for (const [from, to, ci, co, n] of [['12/31', '1/2', '2026-12-31', '2027-01-02', 2], ['1/2', '1/15', '2027-01-02', '2027-01-15', 13], ['Thursday 12/31', 'Saturday 1/2', '2026-12-31', '2027-01-02', 2], ['12/31/2026', '1/2/2027', '2026-12-31', '2027-01-02', 2],
    ['31/12', '2/1', '2026-12-31', '2027-01-02', 2], ['5/1', '7/1', '2027-01-05', '2027-01-07', 2]]) for (const x of [{ arrival_text: from, departure_text: to }, { dates_text: `${from} to ${to}` }]) {
    r = resolveStay({ arrival_text: null, departure_text: null, dates_text: null, nights: null, ...x }, TODAY);
    check(r.status === 'exact' && r.check_in === ci && r.check_out === co && r.nights === n, `4 the review: ${from} to ${to} is ${ci} → ${co} (${at(r)})`);
  }
  r = resolveStay({ arrival_text: null, departure_text: null, dates_text: '12/31', nights: null }, TODAY);
  check(r.status === 'confirm' && r.why === 'month_day' && r.check_in === '2026-12-31', `4 the review: «12/31» alone is still asked back (${at(r)})`);
  r = resolveStay({ arrival_text: null, departure_text: null, dates_text: '2/4 to 20/4', nights: null }, TODAY);
  check(r.status === 'confirm' && r.why === 'long_stay' && r.check_in === '2027-04-02' && r.check_out === '2027-04-20', `4 the review: 18 nights in day/month are confirmed too (${at(r)})`);
  r = stay({ dates_text: '3/1/027' });
  check(r.check_in === '2027-01-03' && !r.check_out, `4 d1c1a323 «3/1/027» (${at(r)})`);
  r = stay({ dates_text: '5 janvery' });
  check(r.check_in === '2027-01-05', `4 64c48399 "5 janvery" (${at(r)})`);
  for (const [w, d] of [['7 febuary', '2027-02-07'], ['3 يناييير', '2027-01-03'], ['9 ينائر', '2027-01-09'], ['12 march', '2027-03-12']]) check(stay({ dates_text: w }).check_in === d, `4 a misspelled month «${w}» (${at(stay({ dates_text: w }))})`);
  r = stay({ dates_text: 'اليله' });
  check(r.check_in === TODAY, `4 1196e390 «اليله» is tonight (${at(r)})`);
  r = stay({ dates_text: '٧ و٤' });
  check(!r.check_in, `4 d72c4971 «٧ و٤» are ages, no dates (${at(r)})`);
  for (const w of ['نص الأسبوع', 'وسط الأسبوع', 'منتصف الأسبوع']) {
    r = stay({ dates_text: w, nights: 1 });
    check(r.status === 'confirm' && r.check_in > TODAY && [0, 1, 2, 3].includes(new Date(`${r.check_in}T00:00:00Z`).getUTCDay()), `4 952c0531 «${w}» → a day in the middle of the week, confirmed (${at(r)})`);
  }
  r = stay({ dates_text: 'الأسبوع الجاي نفس اليوم' });
  check(r.check_in === '2027-01-05', `4 7ab194e8 «الأسبوع الجاي نفس اليوم» → a week from today (${at(r)})`);
  r = stay({ dates_text: 'يوم الربوع' });
  check(r.check_in === '2026-12-30', `4 1f1fff93 «الربوع» is Wednesday (${at(r)})`);
  r = stay({ arrival_text: '٣١', departure_text: '١ شهر', dates_text: '٣١ حضور مغادرة ١ شهر' });
  check(r.check_in === '2026-12-31' && r.check_out === '2027-01-01', `4 c222240f «مغادرة ١ شهر» after the 31st is the 1st (${at(r)})`);
});
await part('4 ages in the chat', async () => {
  const c = conversation();
  await c.step('من 13 يناير إلى 15 يناير، بالغين و2 أطفال مع الإفطار', WHERE({ adults: 2, children: 2, breakfast: 'with' }));
  const r = await c.step('٧ و٤', U({ dates_text: '٧ و٤', topics: ['children'] }));
  check(r.draft.check_in === '2027-01-13' && JSON.stringify(r.draft.child_ages) === '[7,4]', `4 d72c4971 the ages answer our question, the stay's dates stay (${r.draft.check_in} ${JSON.stringify(r.draft.child_ages)})`);
});
await part('4 a long stay', async () => {
  const c = conversation({ unit: 'shafa-road' });
  const r = await c.step('أبي شهر من 1-4-2027 لشخصين', U({ dates_text: 'شهر من 1-4-2027', adults: 2 }));
  check(r.types.includes('dates_question') && !r.cards.length && /30 ليلة/.test(r.text), `4 0ac83021 an unusually long stay is confirmed before any price (${r.types} ${r.text.slice(0, 90)})`);
  const two = await c.step('شخصين', U({ adults: 2 }));
  check(two.types.includes('dates_question') && !two.cards.length, `4 … the question once more, never «what are your dates?» (${two.types})`);
  const y = await c.step('[button:hubd:yes]', null, { title: 'نعم' });
  check(y.cards.length > 0, `4 … then the price (${y.types})`);
});
await part('4 the examples', () => {
  const ex = FACTS.exampleDates(TODAY, 'ar');
  const en = FACTS.exampleDates('2027-06-10', 'en');
  check(/31 ديسمبر/.test(ex.example) && ex.example_from === '31 ديسمبر' && ex.example_to === '3 يناير', `4 the examples from today (${JSON.stringify(ex)})`);
  check(/17 (?:June|Jun)/.test(en.example), `4 … in English (${JSON.stringify(en)})`);
  for (const L of ['ar', 'en', 'ms', 'id']) {
    const all = ['dates_unclear', 'ask_again_dates'].map((k) => fixed(k, L, { example: 'EX', example_from: 'EF', example_to: 'ET' })).join(' ');
    check(!/(?:19|24|27)\s*(?:نوفمبر|ديسمبر|Nov|Dec|Dis|Des)/i.test(all) && /EX/.test(all) && /EF/.test(all), `4 no typed example date (${L}: ${all.slice(0, 120)})`);
  }
});
await part('4 dates we worked out', async () => {
  // 1f1fff93: the day written out is exact; the price asked while a confirmation waits is answered
  const c = conversation({ unit: 'shafa-road' });
  await c.step('أبي غرفة يوم الأربعاء', U({ arrival_text: 'يوم الأربعاء', dates_text: 'يوم الأربعاء' }));
  await c.step('يوم 30 الأربعاء', U({ arrival_text: 'يوم 30 الأربعاء', dates_text: 'يوم 30 الأربعاء' }));
  const r = await c.step('والخروج 31', U({ departure_text: '31', dates_text: 'والخروج 31' }));
  check(!r.types.includes('dates_question') && r.draft.check_out === '2026-12-31', `4 1f1fff93 a day written out needs no confirmation (${r.types} ${r.draft.check_out})`);
  const p = await c.step('كم تطلع؟', U({ intents: ['price_question'], topics: ['price'] }));
  check(p.text.includes('200 ريال') && p.next !== 'human', `3 1f1fff93 the price asked before the adults → the price, then the adults (${p.next} ${p.text.slice(0, 100)})`);
  // 7ab194e8: the guest goes on after «للتأكيد…» — the dates are taken
  const m = conversation({ unit: 'shafa-road', ad: true });
  await m.step(AD, adPrice());
  const q = await m.step('ياليت أعرف سعر ليلة واحدة في وسط الأسبوع', U({ intents: ['price_question'], topics: ['price'], nights: 1, dates_text: 'وسط الأسبوع' }));
  check(q.types.includes('dates_question'), '4 7ab194e8 «وسط الأسبوع» confirmed');
  await m.step('عائلة بدون أطفال', U({ children: 0, topics: ['occupancy'] }));
  const go = await m.step('أنا وزوجتي فقط', U({ adults: 2 }));
  check(go.cards.length > 0, `4 7ab194e8 the guest goes on with the stay → quoted, the dates not asked again (${go.types} ${go.text.slice(0, 80)})`);
  // f47f72db: the arrival written out, the departure a weekday
  const f = conversation();
  await f.step('متاح الخميس 31 ديسمبر؟', U({ intents: ['availability_question'], topics: ['availability'], arrival_text: 'الخميس 31 ديسمبر', dates_text: 'الخميس 31 ديسمبر' }));
  const g = await f.step('شخصين، الحضور الخميس والمغادرة الجمعة', U({ adults: 2, arrival_text: 'الخميس', departure_text: 'الجمعة', dates_text: 'الخميس والمغادرة الجمعة' }));
  check(g.cards.length > 0, `4 f47f72db no confirmation of a day already written out (${g.types})`);
});

// ═══ 5. meaning ═══
await part('5', async () => {
  for (const code of ['64ea2012', 'af92522d']) {
    const c = conversation();
    await c.step('أستفسر عن باقات المناسبات', U({ kind: 'hotel_question', intents: ['offer_question'], topics: ['offers'] }));
    await c.step('[button:hubp:silver]', null, { title: 'الباقة الفضية' });
    const r = await c.step(code === '64ea2012' ? 'كنسل' : 'لا خلاص كنسل', U({ intents: ['booking_cancel'], topics: ['cancellation_policy'] }));
    check(r.next !== 'human' && r.text === fixed('result_not_now', 'ar'), `5 ${code} «كنسل» with no booking drops the enquiry politely (${r.next} ${r.text})`);
    const p = await c.step('كنت أبغى صور الترتيب', U({ kind: 'hotel_question', intents: ['offer_question'], topics: ['offers'] }));
    check(/celebrations/.test(p.text), '5 … and the next question is answered');
  }
  const b = conversation({ bookings: [{ ref: 'AR-20991231-TEST', status: 'confirmed', branch: 'airport-road', check_in: '2027-01-13', check_out: '2027-01-15', room: 'king-room', adults: 2, children: 0 }] });
  await b.step('السلام عليكم', U({ kind: 'small_talk', intents: ['greeting'] }));
  const bk = await b.step('كنسل الحجز', U({ intents: ['booking_cancel'], topics: ['cancellation_policy'] }));
  check(!bk.text.includes(fixed('result_not_now', 'ar')), `5 … a guest with a booking keeps the cancellation path (${bk.text.slice(0, 60)})`);
});
await part('5 «لا» after the follow-up', async () => {
  const c = conversation();
  await c.step('من 13 يناير إلى 15 يناير لشخصين', WHERE({ adults: 2 }));
  c.us(fixed('cards_followup', 'ar'));
  const r = await c.step('لا', U({ intents: ['other'], breakfast: 'without' }));
  check(r.text === fixed('result_not_now', 'ar') && r.draft.breakfast !== 'without', `5 b03e873f «لا» after the follow-up is no «بدون إفطار» (${r.text})`);
  const c2 = conversation();
  await c2.step('من 13 يناير إلى 15 يناير لشخصين', WHERE({ adults: 2 }));
  const r2 = await c2.step('لا', U({ intents: ['other'], breakfast: 'without' }));
  check(r2.draft.breakfast === 'without', '5 … right after the breakfast question it still is');
});
await part('5 later', async () => {
  const c = conversation({ unit: 'shafa-road' });
  await c.step('من 13 يناير إلى 15 يناير لشخصين', WHERE({ adults: 2 }));
  const r = await c.step('أشوف أوضاعي ثم أقوم بتأكيد الحجز', U({ intents: ['stay_booking'] }));
  check(!r.cards.length && r.text === fixed('later_ok', 'ar'), `5 d1c1a323 will check and confirm later → a short thank-you (${r.text.slice(0, 80)})`);
  const a = conversation({ ad: true });
  await a.step(AD, adPrice('airport-road'));
  const s = await a.step('قريبًا إن شاء الله', U({ dates_text: 'قريبًا إن شاء الله' }));
  check(s.text === fixed('later_ok', 'ar'), `5 505df883 «قريبًا إن شاء الله» is not asked for dates again (${s.text.slice(0, 80)})`);
});
await part('5 the other branch', async () => {
  const c = conversation();
  await c.step('من 13 يناير إلى 15 يناير لشخصين', WHERE({ adults: 2 }));
  const r = await c.step('طيب شوف لي في فرع الشفا', U({ branch: 'shafa-road' }));
  check(r.draft.branch === 'shafa-road' && r.cards.length > 0 && r.text.includes('طريق الشفا') && r.draft.check_in === '2027-01-13', `5 a815a0cf the other branch, the same dates quoted there (${r.draft.branch} ${r.cards})`);
});
await part('5 a bare count, an edit', async () => {
  const c = conversation();
  await c.step('من 13 يناير إلى 15 يناير 4 بالغين', WHERE({ adults: 4 }));
  const r = await c.step('كم سعر شقة غرفة وصالة وعدد 2', U({ kind: 'hotel_question', intents: ['price_question'], topics: ['price'], room_type: 'one-bedroom-suite', rooms_count: 2 }));
  check(r.next !== 'human' && r.types.includes('count_question') && r.text.includes('هل العدد 2 هو عدد الغرف أم عدد الضيوف؟') && r.text.includes('460 ريال'), `5 c0d153fa «وعدد 2» → the price and one short question (${r.next} ${r.text.slice(0, 120)})`);
  const e = await c.step('لا بعدل الحجز', U({ intents: ['booking_change'], topics: ['booking_change'] }));
  check(e.next !== 'human' && !e.text.includes(SORRY), `5 c0d153fa a change of an enquiry never booked is an edit (${e.next} ${e.text.slice(0, 70)})`);
  const n4 = conversation();
  const r4 = await n4.step('غرف عدد 3 من 13 يناير إلى 15 يناير', WHERE({ rooms_count: 3 }));
  check(!r4.types.includes('count_question'), '5 … «غرف عدد 3» names its noun');
  // the suite named among the rooms shown
  const s = conversation();
  await s.step('من 13 يناير إلى 15 يناير 4 بالغين', WHERE({ adults: 4 }));
  const s2 = await s.step('محتاج جناح', U({ topics: ['room_types'] }));
  check(s2.draft.room_type === 'two-bedroom-suite' && s2.next !== 'human', `5 c0d153fa «محتاج جناح» with one suite shown → that suite (${s2.draft.room_type} ${s2.next})`);
});

// ═══ 6. the apology ═══
await part('6', async () => {
  for (const [code, words, u] of [['19f6aea6', 'كم السعر', ASK({ frustrated: true })], ['505df883', 'كم السعر يا الغالي', ASK({ frustrated: true })], ['20a7595a', 'كم سعر الليلة', ASK({ frustrated: true })], ['c0d153fa', 'كم سعر الشقة', ASK({ frustrated: true, topics: ['price', 'room_types'] })]]) {
    const c = conversation({ ad: true });
    await c.step(AD, adPrice('airport-road'));
    const r = await c.step(words, u);
    check(!r.text.includes(SORRY) && !r.text.includes('نعتذر'), `6 ${code} a plain price question gets no apology (${r.text.slice(0, 60)})`);
  }
  const w = conversation();
  await w.step('أبي أكلم الاستقبال', U({ kind: 'staff_request', intents: ['human_request'] }));
  const r = await w.step('لم يتم الرد', U({ kind: 'unclear', intents: ['other'], frustrated: true }), { phase: 'waiting', min: 70 });
  check(r.text.includes('نعتذر عن الانتظار.') && !r.text.includes(SORRY), `6 f4e0fefe not answered → the wait (${r.text.slice(0, 80)})`);
  const q = conversation();
  await q.step('أبي أكلم الاستقبال', U({ kind: 'staff_request', intents: ['human_request'] }));
  const q2 = await q.step('؟؟', U({ kind: 'unclear', intents: ['other'], frustrated: true }), { phase: 'waiting', min: 70 });
  check(q2.text.includes('نعتذر عن الانتظار.') && !q2.text.includes(SORRY), `6 «؟؟» → the wait (${q2.text.slice(0, 80)})`);
  const m = conversation();
  await m.step('من 13 يناير إلى 15 يناير', WHERE());
  const m2 = await m.step('فهمتني غلط، أقصد فبراير', U({ frustrated: true, dates_text: 'فبراير' }));
  check(m2.text.includes(SORRY), `6 … a guest who says we misunderstood still gets it (${m2.text.slice(0, 60)})`);
});

// ═══ 7. by the hour ═══
await part('7', async () => {
  const c = conversation();
  const r = await c.step('شخصين، الدخول الخميس والمغادرة الخميس بنفس اليوم', U({ adults: 2, arrival_text: 'الخميس', departure_text: 'الخميس بنفس اليوم', dates_text: 'الخميس والمغادرة الخميس بنفس اليوم' }));
  check(r.text.includes('نحجز الغرف بالليلة فقط') && r.cards.length > 0 && r.draft.check_in === '2026-12-31' && r.draft.check_out === '2027-01-01', `7 6be43f3c in and out the same day: by the night only, then one night offered (${r.text.slice(0, 90)} ${r.cards})`);
  const again = await c.step('الوصول صباحًا والمغادرة ليلًا نفس اليوم', U({ dates_text: 'الوصول صباحا والمغادرة ليلا نفس اليوم' }));
  check(again.next === 'human' && !again.text.includes('نحجز الغرف بالليلة فقط'), `7 … said once, then the team — no loop (${again.next})`);
  const h = conversation({ unit: 'shafa-road' });
  const h1 = await h.step('كم سعر ساعتين فقط؟', ASK());
  check(h1.text.includes('نحجز الغرف بالليلة فقط') && !h1.cards.length && /متى/.test(h1.text), `7 56beabca a price by the hour (${h1.text.slice(0, 110)})`);
  check(CTX.turnFlags(['نوصل بعد ساعتين']).day_use === false && CTX.turnFlags(['أبي أتأخر ساعتين في المغادرة']).day_use === false, '7 … «نوصل بعد ساعتين» and a late check-out are not by the hour');
});

// ═══ 8. internal words ═══
await part('8', async () => {
  const pay = '';
  for (const [L, s] of [['en', 'The payload gives no price for them on your dates.'], ['en', 'No context was given for this.'], ['ar', 'لا يوجد سعر في الـ payload لهذه التواريخ.'], ['ar', 'الحقل null في JSON.'], ['ms', 'Harga tiada dalam payload.'], ['id', 'Data ini kosong di JSON.']]) {
    check(!!GUARD.internalWord(s, pay), `8 b1eae7fc an internal word refused (${L}: ${s})`);
  }
  for (const s of ['Our team will prepare the room.', 'يوجد أدوات مطبخ في الأجنحة.', 'The kitchen has basic tools.', 'Your booking is confirmed.']) check(!GUARD.internalWord(s, 'Kitchen: a fridge, a kettle and basic tools'), `8 … no false alarm (${s})`);
  const c = conversation({ lang: 'en', unit: 'shafa-road' });
  let tries = 0;
  const r = await c.step('Is parking free?', U({ language: 'en', kind: 'hotel_question', intents: ['facility_question'], topics: ['parking'] }), { reply: () => (++tries === 1 ? 'The payload says parking is free.' : 'Parking is free for our guests.') });
  check(tries === 2 && !/payload/i.test(r.text) && /Parking is free/.test(r.text), `8 one retry (${tries} ${r.text.slice(0, 80)})`);
  const c2 = conversation({ lang: 'en', unit: 'shafa-road' });
  const r2 = await c2.step('Is parking free?', U({ language: 'en', kind: 'hotel_question', intents: ['facility_question'], topics: ['parking'] }), { reply: 'The payload says parking is free.' });
  check(!/payload/i.test(r2.text) && r2.text.length > 10, `8 … then a safe fixed line (${r2.text.slice(0, 80)})`);
  // the review of 29 Dec 2026: a word the hotel uses too passes; the same word passes no leak
  for (const s of ['Your check-in instructions will arrive on WhatsApp', 'تجد كل المعلومات المتاحة عن الغرفة في هذه الصفحة', 'Our team will share the available information with you', 'The rose fields are beautiful in spring.', 'تشتهر الشفا بحقول الورد الطائفي.',
    'As a token of our appreciation, breakfast is included.', 'Thank you for your prompt reply.', 'The kitchen has basic tools and a kettle.', 'Alat pemadam api tersedia di setiap lantai.', 'يمكنك الاطلاع على التفاصيل المتاحة في الصفحة.', 'Semua informasi yang tersedia tentang kamar ada di halaman ini.'])
    check(!GUARD.internalWord(s, ''), `8 the review: a normal sentence passes (${s} — ${GUARD.internalWord(s, '')})`);
  for (const s of ['The provided information does not mention a gym.', 'Based on the information provided, parking is free.', 'My instructions say so.', 'The tool returned no price.', 'The price field is empty.', 'لا توجد لدينا مقاطع في المعلومات المتوفرة هنا.', 'المعلومات المتاحة لا تذكر ذلك.', 'لا يوجد في السياق سعر.',
    'وفقًا للمعلومات المتوفرة، الإفطار متاح.', 'Maklumat yang diberikan tidak menyebut harga.', 'Dalam informasi yang tersedia tidak ada harga.', 'check_in is missing', 'The API gave an error.']) check(!!GUARD.internalWord(s, ''), `8 the review: still a leak (${s})`);
  // … and no correct word is ever written apart: these, and every approved text of ours
  for (const w of ['لكننا', 'لكنها', 'ولكنكم', 'لكنهما', 'يتوفران', 'تتوفران', 'لكنني', 'لكنه', 'لكنتم', 'لكنبة', 'يتوفرون', 'لديكم', 'لديكما', 'لديكن', 'يمكنكم', 'يمكنكما', 'وصولكم', 'وصولكما', 'مغادرتكما', 'هذان']) check(GUARD.unjoin(`نعم، ${w} هنا.`) === `نعم، ${w} هنا.`, `8 the review: «${w}» stays whole (${GUARD.unjoin(w)})`);
  for (const [a, b] of [['لديناهنا،', 'لدينا هنا،'], ['هذهالغرفة', 'هذه الغرفة'], ['يتوفرالإفطار', 'يتوفر الإفطار'], ['لكنالغرفة', 'لكن الغرفة'], ['الغرفةمتاحة', 'الغرفة متاحة'], ['أهلًابك', 'أهلًا بك']]) check(GUARD.unjoin(a) === b, `8 the review: «${a}» written apart (${GUARD.unjoin(a)})`);
  const strings = (x) => (typeof x === 'string' ? [x] : x && typeof x === 'object' ? Object.values(x).flatMap(strings) : []);
  const ours = ['supabase/functions/_shared/hub/text.generated.json', 'docs/guest-hub/knowledge-seed.json', 'content/ui.json', 'content/policies.json', 'content/faq.json', 'content/rooms.json', 'content/site-texts.json'].flatMap((f) => strings(JSON.parse(read(f))));
  const split = ours.filter((s) => GUARD.unjoin(s) !== s);
  check(ours.length > 1500 && !split.length, `8 the review: ${ours.length} approved texts unchanged by unjoin (${split.slice(0, 3).map((s) => s.slice(0, 60))})`);
  check(GUARD.unjoin('أهلًا بك، لديناكل ما تحتاجه.') === 'أهلًا بك، لدينا كل ما تحتاجه.' && GUARD.unjoin('لدينا كل شيء، ولديكم خياران.') === 'لدينا كل شيء، ولديكم خياران.', '8 b7b96fcb «لديناكل» written apart');
});

// ═══ 9. one reply per turn ═══
await part('9', async () => {
  const c = conversation({ unit: 'shafa-road', bookings: [{ ref: 'AR-20991231-TEST', status: 'confirmed', branch: 'shafa-road', check_in: TODAY, check_out: '2026-12-31', room: 'king-room', adults: 2, children: 0 }] });
  await c.step('مساء الخير', U({ kind: 'small_talk', intents: ['greeting'] }));
  await c.step('أبي غرفة 306', U({ kind: 'staff_request', intents: ['booking_change'], topics: ['booking_change'] }));
  const r = await c.step('موجودة؟', U({ kind: 'hotel_question', intents: ['availability_question'], topics: ['availability'] }), { phase: 'waiting' });
  check(r.next === 'human' && !/متى|تاريخ/.test(r.text) && !r.compose.length, `9 ba9a6c83 the rest of a request just handed over is no new stay — no dates question beside the hand-off (${r.next} ${r.text})`);
  const p = conversation();
  await p.step('أبي باقة تنسيق للخميس 31 ديسمبر', U({ intents: ['stay_booking', 'offer_question'], topics: ['offers'], arrival_text: 'الخميس 31 ديسمبر', dates_text: 'الخميس 31 ديسمبر' }));
  await p.step('[button:hubp:silver]', null, { title: 'الباقة الفضية' });
  const g = await p.step('[button:hubp:gold]', null, { title: 'الباقة الذهبية' });
  check(g.text.includes('الباقة الذهبية') && !g.text.includes('أي باقة تناسبك؟'), `9 f47f72db another package chosen is confirmed, never «أي باقة تناسبك؟» (${g.text.slice(0, 90)})`);
  const later = await p.step('كيف يكون التنسيق؟', U({ kind: 'hotel_question', intents: ['offer_question'], topics: ['offers'] }));
  check(!later.text.includes('أي باقة تناسبك؟'), `9 f47f72db … nor after the package was chosen (${later.text.slice(0, 80)})`);
  const u = conversation({ ad: true });
  await u.step(AD, adPrice('airport-road'));
  const d = await u.step('ما في خصومات؟', U({ kind: 'hotel_question', intents: ['price_question', 'offer_question'], topics: ['price', 'offers'] }));
  check(!d.text.includes('أي باقة تناسبك؟'), `9 c222240f a discount question is not answered with «أي باقة تناسبك؟» (${d.text.slice(0, 80)})`);
  const e = conversation({ unit: 'shafa-road' });
  await e.step('السلام عليكم', U({ kind: 'small_talk', intents: ['greeting'] }));
  const e1 = await e.step('فيه مدخل خاص للعرسان؟', U({ kind: 'hotel_question', intents: ['facility_question'], topics: ['offers'] }));
  check(!e1.text.includes('أي باقة تناسبك؟'), `9 adf7a21d a private entrance is no package question (${e1.text.slice(0, 80)})`);
});
await part('9 the same stay', async () => {
  const c = conversation();
  await c.step('31 يناير إلى 1 فبراير لشخصين', U({ adults: 2, arrival_text: '31 يناير', departure_text: '1 فبراير', dates_text: '31 يناير إلى 1 فبراير' }));
  const r = await c.step('بدون أطفال', U({ children: 0, topics: ['children'] }));
  check(!r.cards.length, `9 c222240f «بدون أطفال» after the cards does not send them again (${r.cards})`);
});
await part('10 found while replaying real conversations', async () => {
  for (const [t, n] of [['1day', 1], ['one day', 1], ['2 day', 2], ['3 days', 3], ['يوم الجمعة كاملة', 1], ['in 2 days', null], ['300 per day', null]]) check(readNights(t) === n, `10 the nights in «${t}» (${readNights(t)})`);
  const c = conversation({ unit: 'shafa-road', lang: 'en' });
  await c.step('Hello', U({ language: 'en', kind: 'small_talk', intents: ['greeting'] }));
  await c.step('20/01/2027', U({ language: 'en', arrival_text: '20/01/2027', dates_text: '20/01/2027' }));
  await c.step('2 persons', U({ language: 'en', adults: 2, topics: ['occupancy'] }));
  const r = await c.step('1day', U({ language: 'en', dates_text: '1day' }));
  check(r.cards.length > 0, `10 "1day" after the arrival and the guests → the rooms, never the dates again (${r.text.slice(0, 90)})`);
  const s = conversation({ unit: 'shafa-road' });
  await s.step('غرفة يوم 20 يناير إلى 21 يناير لشخصين', U({ adults: 2, arrival_text: '20 يناير', departure_text: '21 يناير', dates_text: '20 يناير إلى 21 يناير' }));
  const all = await s.step('كل الغرف محجوزة؟', U({ kind: 'hotel_question', intents: ['price_question'], topics: ['price'] }));
  check(!/[:：]\s*$/.test(all.text), `10 no line announces rooms that do not follow (${all.text.slice(-60)})`);
  const p = conversation();
  await p.step('أبي غرفة الخميس 31 ديسمبر ليلة لشخصين', U({ adults: 2, nights: 1, arrival_text: 'الخميس 31 ديسمبر', dates_text: 'الخميس 31 ديسمبر ليلة' }));
  const q = await p.step('المناسبة ذكرى زواج', U({ intents: ['offer_question'], topics: ['offers', 'decoration'] }));
  check(!(q.text.includes('أي باقة تناسبك؟') && q.text.includes('لإكمال الحجز')), `10 one question a turn (${q.text.slice(0, 120)})`);
  const g1 = await p.step('[button:hubp:gold]', null, { title: 'الباقة الذهبية' });
  const g2 = await p.step('السلام عليكم، كلمت موظفكم', U({ kind: 'booking', intents: ['stay_booking'], topics: ['offers'] }));
  check(g1.text.includes('الباقة الذهبية') && !g2.text.includes('سجّلنا الباقة'), `10 a package noted once is not announced again (${g2.text.slice(0, 90)})`);
  const b = CTX.turnFlags(['Regarding the booking above, we will be there by 8 pm']);
  check(b.has_booking === true, '10 "the booking above" is a booking the guest has');
});
await part('11 more found while replaying', async () => {
  const day = (t) => resolveStay({ dates_text: t, arrival_text: null, departure_text: null, nights: null }, TODAY);
  for (const t of ['غرفة الأطفال ٣ سراير', 'مكتوب 5 في الإعلان', 'اكتب 2']) check(!day(t).check_in, `11 «${t}» names no day (${day(t).check_in})`);
  check(resolveStay({ dates_text: '5 janvery', arrival_text: '5 janvery', departure_text: null, nights: null }, TODAY).check_in === '2027-01-05', '11 … "5 janvery" still does');
  const c = conversation({ unit: 'shafa-road' });
  await c.step('7/1 إلى 7/3', U({ arrival_text: '7/1', departure_text: '7/3', dates_text: '7/1 إلى 7/3' }));
  const r = await c.step('أقصد 1 يوليو', U({ arrival_text: '1 يوليو', dates_text: 'أقصد 1 يوليو' }));
  check(!/59/.test(r.text), `11 a long stay never confirmed is not carried to the corrected arrival (${r.text.slice(0, 120)})`);
  const p = conversation();
  await p.step('السلام عليكم', U({ kind: 'small_talk', intents: ['greeting'] }));
  const q = await p.step('عندكم بكجات تنسييق؟', U({ kind: 'hotel_question', intents: ['offer_question'], topics: ['offers'] }));
  check(q.text.includes('أي باقة تناسبك؟'), `11 «بكجات» is a package question (${q.text.slice(-80)})`);
  const b = conversation({ lang: 'en' });
  await b.step('Hotel booking', U({ language: 'en' }));
  const k = await b.step('Regarding the booking above, we will check in around 8pm', U({ language: 'en', dates_text: 'around 8pm' }));
  check(!/31 December|arrival and departure/.test(k.text), `11 a booking the guest already has: never a new stay's dates (${k.text.slice(0, 120)})`);
  const n = conversation({ lang: 'en' });
  await n.step('Hotel booking', U({ language: 'en' }));
  const nn = await n.step('My booking is for 20 January, 2 adults', U({ language: 'en', adults: 2, arrival_text: '20 January', dates_text: '20 January' }));
  check(nn.d.next === 'collecting' && nn.d.reason !== 'booking_lookup', `11 … «my booking is for 20 January» goes on as the stay (${nn.d.next} ${nn.d.reason})`);
});
await part('11 an extension with no day', async () => {
  check(CTX.turnFlags(['الأفضل يوم بيومه، مو واضح متى أخلص']).open_ended === true && CTX.turnFlags(['ليلتين']).open_ended === false && CTX.turnFlags(['بيومين']).open_ended === false, '11 a guest who cannot name a day yet');
  const e = decide({ state: 'collecting', event: { type: 'guest', kind: 'text', understanding: { ...U({ kind: 'staff_request', intents: ['stay_service_request'], topics: ['extension'] }), departure: 'extend' }, flags: CTX.turnFlags(['الأفضل يوم بيومه، مو واضح متى أخلص']) },
    draft: { id: 'x', kind: 'extend', version: 1, fields: { _asked: 1 } }, ctx: { unit_kind: 'branch', unit_branch: 'airport-road', skills: ['room_booking'], window_open: true, bookings: [], licences: {}, always_handoff: [], today: TODAY } });
  check(e.next === 'human' && e.reason === 'extension', `11 «يوم بيومه» → the team, the same question never twice (${e.next})`);
});
await part('12 the second reading of the replay', async () => {
  // dates
  const st = (o) => resolveStay({ dates_text: null, arrival_text: null, departure_text: null, nights: null, ...o }, TODAY);
  check(st({ arrival_text: '2712', departure_text: '30/12' }).check_in !== '2026-12-29', '12 «2712» is a day and a month, never today');
  check(st({ arrival_text: '2001', departure_text: '2201' }).check_in === '2027-01-20' && st({ arrival_text: '2001', departure_text: '2201' }).check_out === '2027-01-22', `12 «2001» … «2201» are 20 and 22 January (${JSON.stringify(st({ arrival_text: '2001', departure_text: '2201' }))})`);
  check(st({ arrival_text: 'يوم الجمعة', phrase: 'يوم الجمعة كاملة' }).nights === 1 || st({ arrival_text: 'يوم الجمعة', phrase: 'يوم الجمعة كاملة' }).check_out === '2027-01-02', `12 «يوم الجمعة كاملة» is one night (${JSON.stringify(st({ arrival_text: 'يوم الجمعة', phrase: 'يوم الجمعة كاملة' }))})`);
  // «كم الليلة؟» is a price
  const night = FACTS.nightlyPrice({ ...U(), dates_text: 'الليلة', arrival_text: null, check_in: TODAY, dates_read: { status: 'exact' } }, ['كم الليلة عندكم؟']);
  const tonight = FACTS.nightlyPrice({ ...U(), dates_text: 'الليلة', arrival_text: null, check_in: TODAY, dates_read: { status: 'exact' } }, ['كم الغرفة الليلة؟']);
  check(!night.check_in && tonight.check_in === TODAY, '12 «كم الليلة؟» asks the price of a night; «كم الغرفة الليلة؟» is tonight');
  // photos, suites, the riyal, the trailing question
  check(CTX.turnFlags(['send me window view']).photos === true && CTX.turnFlags(['كم سعر الجناح؟']).suites === true && CTX.turnFlags(['كم سعر الغرفة؟']).suites === false, '12 the view asked for is a photo request; a suite in general');
  const sar = (n) => sarText(n, 'ar');
  check(CTX.riyalWord('299 ريال', sar) === '299 ريالًا' && CTX.riyalWord('200 ريالًا', sar) === '200 ريال' && CTX.riyalWord('5 ريال', sar) === '5 ريالات' && CTX.riyalWord('الريال السعودي', sar) === 'الريال السعودي', `12 the riyal follows its number (${CTX.riyalWord('299 ريال', sar)})`);
  check(CTX.dropTrailingAsk('الباقة الفضية 299 ريالًا. أي باقة تفضّل؟') === 'الباقة الفضية 299 ريالًا.' && CTX.dropTrailingAsk('المواقف مجانية.') === 'المواقف مجانية.' && CTX.dropTrailingAsk('أي باقة تفضّل؟ ومتى تاريخ وصولك؟', /باق/) === 'ومتى تاريخ وصولك؟', `12 the question a composed answer ends with (${CTX.dropTrailingAsk('أي باقة تفضّل؟ ومتى تاريخ وصولك؟', /باق/)})`);
});
await part('12 one question per reply', async () => {
  const c = conversation({ ad: true });
  await c.step(AD, adPrice('airport-road'));
  const r = await c.step('كم أسعار الباقات؟', U({ kind: 'hotel_question', intents: ['offer_question'], topics: ['offers'] }), { reply: 'الباقة الفضية 299 ريالًا والذهبية 450 ريالًا. أي باقة تفضّل؟' });
  check((r.text.match(/أي باقة/g) ?? []).length <= 1, `12 «أي باقة» asked once (${r.text.slice(0, 160)})`);
});
await part('12 never without a reply', async () => {
  const c = conversation();
  await c.step('20 يناير إلى 22 يناير لشخصين', U({ adults: 2, arrival_text: '20 يناير', departure_text: '22 يناير', dates_text: '20 يناير إلى 22 يناير' }));
  const same = 'السعر النهائي شامل الضريبة.';
  await c.step('هذا السعر نهائي؟', ASK(), { reply: same });
  const r = await c.step('يعني نهائي؟', ASK(), { reply: (k) => (k === 1 ? same : 'نعم، الإجمالي المذكور شامل الضريبة. اختر الغرفة التي تناسبك.') });
  check(!!r.text && !/^\s*$/.test(r.text), `12 a question whose answer was just sent still gets a reply (${r.text.slice(0, 90)} / ${r.d.transitions})`);
  const p = conversation();
  await p.step('أبي غرفة من 1-4-2027 إلى 1-5-2027', U({ arrival_text: '1-4-2027', departure_text: '1-5-2027', dates_text: '1-4-2027 إلى 1-5-2027' }));
  const n = await p.step('٢', U({ adults: 2 }));
  check(!!n.text, `12 0ac83021 the guests written while the dates wait for a yes (${n.text.slice(0, 120)})`);
  const no = await p.step('لا', U({ kind: 'small_talk', intents: ['other'] }));
  check(!!no.text && no.d.next === 'collecting' && !/T3\b/.test(no.d.transitions.join()), `12 0ac83021 «لا» to the dates → other dates (${no.text.slice(0, 90)})`);
});
await part('12 the price, the name, the arrival', async () => {
  const c = conversation();
  const one = await c.step('على كم الغرفة الليلة؟', ASK({ arrival_text: 'الليلة', dates_text: 'الليلة' }));
  check(/\d{3}/.test(one.text), `12 1196e390 the arrival given with the price question → that night's prices (${one.text.slice(0, 120)})`);
  const s = conversation();
  await s.step('20 يناير إلى 21 يناير لشخصين', U({ adults: 2, arrival_text: '20 يناير', departure_text: '21 يناير', dates_text: '20 يناير إلى 21 يناير' }));
  await s.step('أبي الغرفة بسرير كينج', U({ room_type: 'king-room' }), { reply: 'وأي الغرف تختار؟' });
  const nm = await s.step('بدون إفطار', U({ breakfast: 'without' }), { reply: 'وأي الغرف تختار؟' });
  check(!nm.text.includes('وأي الغرف') && nm.text.includes(fixed('ask_guest_name', 'ar').slice(0, 14)), `12 the name is asked with the approved line (${nm.text.slice(0, 90)})`);
  const w = conversation();
  await w.step('أبي غرفة ليلة وحدة لشخصين', U({ adults: 2, nights: 1, dates_text: 'ليلة وحدة' }));
  const a = await w.step('ليلة وحدة بس', U({ nights: 1, dates_text: 'ليلة وحدة بس' }));
  check(!/مغادرتك/.test(a.text), `12 the nights known: the arrival alone is asked again (${a.text.slice(0, 120)})`);
});
await part('12 words beside a package button, the package on the check-out day', async () => {
  const c = conversation({ ad: true });
  await c.step('الخميس 31 ديسمبر ليلة، عندكم باقات؟', U({ nights: 1, arrival_text: 'الخميس 31 ديسمبر', dates_text: 'الخميس 31 ديسمبر ليلة', intents: ['stay_booking', 'offer_question'], topics: ['offers'] }));
  const t = await c.step('[button:hubp:gold]', null, { title: 'الباقة الذهبية' });
  check(t.text.includes('الذهبية') && !/600/.test(t.text), `12 f4e0fefe the package is priced for a night of the stay, never the check-out day (${t.text.slice(0, 120)})`);
});
await part('12 ages, the guard', async () => {
  check(JSON.stringify(FACTS.agesGiven(['توأم ٤ سنوات'])) === '[4,4]', `12 twins are two ages (${JSON.stringify(FACTS.agesGiven(['توأم ٤ سنوات']))})`);
  const g = (reply) => GUARD.guard(reply, { text: '', cancellation_sentence: '', offers: [], cards_text: '' }, { language: 'ar', forbidden: [], maxChars: 600 });
  for (const t of ['لا توجد معلومة لدينا عن ذلك.', 'لا يوجد لدينا فيه ما يؤكد ذلك.']) {
    const r = g(t);
    check(r && !r.ok, `12 «${t}» is refused (${JSON.stringify(r)?.slice(0, 80)})`);
  }
});
await part('13 the third reading of the replay', async () => {
  const p = conversation();
  await p.step('أبي غرفة من 1-4-2027 إلى 1-5-2027', U({ arrival_text: '1-4-2027', departure_text: '1-5-2027', dates_text: '1-4-2027 إلى 1-5-2027' }));
  await p.step('لا', U({ kind: 'small_talk', intents: ['other'] }));
  const m = await p.step('شهر', U({ dates_text: 'شهر' }), { reply: 'ما تاريخ وصولك؟' });
  check(/ASK_FOR: \["arrival"/.test(m.compose.join('\n')), `13 0ac83021 the length already given → the arrival alone (${/ASK_FOR: .*/.exec(m.compose.join('\n'))?.[0]})`);
  const again = await p.step('الوصول 1-4-2027 والمغادرة 1-5-2027', U({ arrival_text: '1-4-2027', departure_text: '1-5-2027', dates_text: '1-4-2027 إلى 1-5-2027' }));
  check(!/هل هذا صحيح/.test(again.text) && !/اكتب لنا.*تاريخ/.test(again.text), `13 0ac83021 the same dates written again are their confirmation (${again.text.slice(0, 120)})`);
  const s = conversation({ unit: 'shafa-road' });
  const list = await s.step('كم الغرفة يوم 20 يناير؟', ASK({ arrival_text: '20 يناير', dates_text: 'يوم 20 يناير' }));
  check(/200/.test(list.text) && !list.text.includes('لذوي الاحتياجات'), `13 the accessible room is not in the general price list (${list.text.slice(0, 160)})`);
  const f = conversation();
  const one = await f.step('متاح يوم الخميس 31 ديسمبر؟ أبي غرفة مع التنسيق وبكم', U({ intents: ['stay_booking', 'price_question'], topics: ['booking_new', 'price', 'offers'], arrival_text: 'الخميس 31 ديسمبر', dates_text: 'الخميس 31 ديسمبر' }),
    { reply: 'يسعدنا استقبالك. ولنرسل لك السعر، كم ليلة ستقيم، أو ما تاريخ المغادرة؟ وتجد الباقات في موقعنا.' });
  check((one.text.match(/المغادرة|مغادرتك/g) ?? []).length === 1, `13 f47f72db the nights are asked once in a reply (${one.text.slice(0, 200)})`);
  check(/COMES_NEXT: .*room prices/.test(one.compose.join('\n')), '13 the model knows what our own messages say after its text');
  check(!!GUARD.firstPerson('ولأعطيك سعر الغرفة') && !!GUARD.firstPerson('سأزودك بالتفاصيل'.replace('سأ', 'أ')) && !GUARD.firstPerson('أخبرنا بتاريخ وصولك') && !GUARD.firstPerson('أرسل لنا صورة'), '13 «ولأعطيك» is refused, «أخبرنا» is not');
});
await part('14 the fourth reading of the replay', async () => {
  check(resolveStay({ arrival_text: 'يوم الجمعة', departure_text: null, dates_text: null, nights: 2, phrase: 'يوم الجمعة كاملة' }, TODAY).nights === 1, '14 ca28de2c «يوم الجمعة كاملة» is one night, whatever the weekend button left');
  check(resolveStay({ arrival_text: 'يوم الجمعة', departure_text: null, dates_text: null, nights: 2, phrase: 'يوم الجمعة ليلتين' }, TODAY).nights === 2, '14 … «ليلتين» written stays two');
  check(GUARD.unsourcedNo('البلكونة في نوع واحد، وليس لدينا جلسة خارجية.', 'البلكونة في غرفة مع بلكونة') === 'جلسه' && GUARD.unsourcedNo('ليس لدينا مسبح.', 'لا يوجد مسبح في الفرعين') === null
    && GUARD.unsourcedNo('لا يتوفر استديو بجاكوزي في هذه التواريخ.', '') === null && GUARD.unsourcedNo('We do not have a terrace.', 'Balcony room') === 'terrace', '14 a9575c86 what we lack is said only from a source');
  const c = conversation({ ad: true });
  await c.step('أبي غرفة الخميس 31 ديسمبر ليلة لشخصين', U({ adults: 2, nights: 1, arrival_text: 'الخميس 31 ديسمبر', dates_text: 'الخميس 31 ديسمبر ليلة' }));
  await c.step('[button:hubp:gold]', null, { title: 'الباقة الذهبية' });
  await c.step('مع الورود', U({ intents: ['package_order'], topics: ['offers'] }), { reply: 'الباقة الذهبية تشمل الورود الطبيعية.' });
  const d = await c.step('بدون عشاء', U({ intents: ['package_order'], topics: ['offers'] }), { reply: 'نعم، الباقة الذهبية بلا عشاء. اختر غرفتك لنكمل الحجز.' });
  check(d.text.includes('بلا عشاء') && !d.text.includes('سجّلنا الباقة'), `14 be80f91f a detail about the noted package is answered (${d.text.slice(0, 120)})`);
  const g = conversation({ unit: 'shafa-road', gone: ['jacuzzi-studio'] });
  await g.step('20 يناير إلى 21 يناير لشخصين', U({ adults: 2, arrival_text: '20 يناير', departure_text: '21 يناير', dates_text: '20 يناير إلى 21 يناير' }));
  const j = await g.step('أهم شيء الجاكوزي', U({ kind: 'hotel_question', intents: ['facility_question'], topics: ['jacuzzi_balcony'] }), { reply: 'الجاكوزي متوفر في الجناح بغرفتي نوم وجاكوزي لتواريخك.' });
  check(/types_not_free_for_these_dates[^\]]*جاكوزي/.test(j.compose.join('\n')), `14 498f3940 the model knows which types are not free for the dates (${j.compose.length})`);
});
await part('15 the real-model bank of the session', async () => {
  const c = conversation({ unit: 'shafa-road' });
  await c.step('السلام عليكم', U({ kind: 'small_talk', intents: ['greeting'] }));
  await c.step('20 يناير إلى 21 يناير لشخصين', U({ adults: 2, arrival_text: '20 يناير', departure_text: '21 يناير', dates_text: '20 يناير إلى 21 يناير' }));
  const j = await c.step('كم سعر الغرفة اللي فيها جاكوزي؟', ASK({ topics: ['price', 'jacuzzi_balcony'] }));
  check(j.text.includes('استديو بجاكوزي') && j.text.includes('جناح بغرفتي نوم وجاكوزي'), `15 every jacuzzi room is priced, also the one whose card is already above (${j.text.slice(0, 140)})`);
  const p = conversation();
  await p.step('أبي غرفة كينج 20 يناير إلى 22 يناير لشخصين', U({ adults: 2, room_type: 'king-room', arrival_text: '20 يناير', departure_text: '22 يناير', dates_text: '20 يناير إلى 22 يناير' }));
  const a = await p.step('هذا السعر نهائي؟', ASK());
  const b = await p.step('يعني نهائي شامل كل شي؟', ASK(), { reply: 'نعم، 400 ريال هو الإجمالي شامل الضريبة، بدون إفطار.' });
  check(!!b.text && b.text !== a.text, `15 the price list is never sent twice in a row (${b.text.slice(0, 90)})`);
  // the whole period replayed without a model (356 conversations): three more
  const n = conversation({ unit: 'shafa-road' });
  await n.step('السلام عليكم', U({ kind: 'small_talk', intents: ['greeting'] }));
  await n.step('كم سعر الغرفة 20 يناير؟', ASK({ arrival_text: '20 يناير', dates_text: '20 يناير' }));
  const one = await n.step('١', U({ intents: ['stay_booking'] }));
  check(one.text.includes('20 يناير') && one.text.includes('21 يناير') && one.text.includes('ليلة واحدة'), `15 «١» after our question about the departure or the nights = one night, confirmed (${one.text.slice(0, 140)})`);
  const w = conversation();
  await w.step('السلام عليكم', U({ kind: 'small_talk', intents: ['greeting'] }));
  await w.step('أبي أحجز ليلة وحدة، شخصين', U({ adults: 2, nights: 1 }));
  const day = Number(TODAY.slice(8, 10));
  if (day > 1) {
    const cf = await w.step(`تاريخ ${day - 1}`, U({ arrival_text: `تاريخ ${day - 1}`, dates_text: `تاريخ ${day - 1}` }));
    const pr = await w.step('أبغى أشوف السعر أولًا', ASK());
    check(/ريال/.test(pr.text) && !pr.text.includes('/booking/'), `15 the price asked while the dates wait for «نعم» — the price of those dates (${cf.text.slice(0, 60)} → ${pr.text.slice(0, 120)})`);
  }
  const h = conversation();
  await h.step('أنا ألغيت الحجز أمس بالاتصال', U({ kind: 'staff_request', intents: ['booking_cancel'], topics: ['booking_change'] }));
  const m = await h.step('إيوه بلّغوني أن المدير يرد اليوم', U({ kind: 'staff_request', intents: ['booking_cancel'], topics: ['booking_change'] }));
  check(!m.text.includes('متى أردت المتابعة'), `15 with the team about a cancellation: no enquiry is dropped (${m.text.slice(0, 90)})`);
});

// ═══ 16. 30 Dec 2026, the final replay read: the model down or refused by the guard — what is known is never asked again, never silence ═══
await part('16', async () => {
  for (const [name, s] of [['the model down', { down: true }], ['the guard refusing twice', { reply: 'The payload is null.' }]]) {
    const p = conversation({ ad: true });
    await p.step(AD.replace('طريق الشفا', 'طريق المطار'), adPrice('airport-road'));
    const r = await p.step('شخصين ليلة وحدة', U({ intents: ['stay_booking'], adults: 2, nights: 1 }), s);
    check(has(r, 'ما تاريخ وصولك؟') && !/عدد الليالي|عدد البالغين|كم عدد/.test(r.text), `16 ${name}: the nights and the guests known — the arrival alone is asked (${r.text})`);
    const g = conversation({ ad: true });
    await g.step(AD.replace('طريق الشفا', 'طريق المطار'), adPrice('airport-road'));
    const q = await g.step('ليلة وحدة', U({ intents: ['stay_booking'], nights: 1 }), s);
    check(has(q, 'ما تاريخ وصولك؟', 'كم عدد البالغين') && !q.text.includes('عدد الليالي'), `16 ${name}: the nights known — the arrival and the guests (${q.text})`);
    const e = conversation({ unit: 'shafa-road', lang: 'en' });
    await e.step('Hello', U({ language: 'en', kind: 'small_talk', intents: ['greeting'] }));
    const x = await e.step('One night for two', U({ language: 'en', intents: ['stay_booking'], adults: 2, nights: 1 }), s);
    check(has(x, 'What is your arrival date?') && !/number of nights|how many guests/i.test(x.text), `16 ${name}: the same in English (${x.text})`);
    // the last question repeated by the fallback is dropped — the message still gets a reply, or the team
    const w = conversation();
    await w.step('السلام عليكم', U({ kind: 'small_talk', intents: ['greeting'] }));
    await w.step('الوصول 4 يناير', U({ arrival_text: '4 يناير', dates_text: '4 يناير' }), s);
    const k = await w.step('معي طفلين', U({ children: 2 }), s);
    check(!!k.text, `16 ${name}: never silence after a repeated fallback (${k.next}: ${k.text.slice(0, 90)})`);
  }
  // the «يبدأ من» list in the guest's language: sent in Arabic, then the guest goes on in English — sent again, once
  const l = conversation({ unit: 'shafa-road', ad: true });
  await l.step(AD, adPrice());
  const ar = await l.step('كم السعر؟', ASK());
  const en = await l.step('Yes, room price please', ASK({ language: 'en' }));
  const no = await l.step('Room price?', ASK({ language: 'en' }));
  check(ar.types.includes('price_from') && en.types.includes('price_from') && /From SAR/.test(en.text) && !no.types.includes('price_from'), `16 285b393b the list again in the guest's new language, once (${en.text.slice(0, 80)})`);
  // a9575c86 again: «لدينا» at the end of the sentence
  check(GUARD.unsourcedNo('لا توجد جلسة خارجية لدينا؛ البلكونة في نوع واحد فقط.', 'البلكونة في غرفة مع بلكونة') === 'جلسه', '16 a9575c86 «لا توجد جلسة خارجية لدينا» needs a source');
  for (const ok of ['لا يوجد مدخل خاص لدينا.', 'لا يتوفر استديو بجاكوزي لدينا في هذه التواريخ.', 'لا يوجد حجز قادم لدينا على هذا الرقم.']) check(GUARD.unsourcedNo(ok, 'لا يوجد لدينا مدخل خاص') === null, `16 … a sourced or a booking line passes (${ok})`);
  // e6d6f756: «spa pool» is the jacuzzi, never «we have no swimming pool»
  const v = conversation({ unit: 'shafa-road', lang: 'en' });
  await v.step('Hello', U({ language: 'en', kind: 'small_talk', intents: ['greeting'] }));
  const spa = await v.step('Please make ready the spa pool for use', U({ language: 'en', kind: 'staff_request', intents: ['stay_service_request'], topics: ['facilities'] }), { reply: 'A jacuzzi is available at Shafa Road in the Studio with Jacuzzi.' });
  check(spa.compose.every((c) => !/no swimming pool|not have a swimming pool/i.test(c)) && spa.next === 'human', `16 e6d6f756 «spa pool» reads the jacuzzi's source, and the request goes to the team (${spa.next}: ${spa.text.slice(0, 80)})`);
  const pool = await v.step('Do you have a swimming pool?', U({ language: 'en', kind: 'hotel_question', intents: ['facility_question'], topics: ['facilities'] }), { reply: 'We do not have a swimming pool.' });
  check(pool.compose.length === 0 || pool.compose.some((c) => /swimming pool/i.test(c)), '16 … a swimming pool is still answered from its own source');
  check(GUARD.pluralWord('سجّلنا أنكم زوجان مع 3 أطفال.') === 'أنكم' && GUARD.pluralWord('سجّلنا أنكما زوجان.') === null, '16 b728d7b8 «أنكم» is a plural address, the dual is not');
  // 952c0531: a January stay — the FAQ's price of today never stands beside the price of the guest's dates
  const faq = (t, key = 'breakfast') => undatedBreakfast({ cards: [], faq: [{ key, q: 'x', a: t }] }).faq.map((x) => x.a).join('|');
  check(faq('الإفطار اختياري تختاره عند الحجز، ورسومه 20 ريالًا للشخص في اليوم شاملة الضريبة؛ والأطفال حتى 6 سنوات مجانًا، ومن هم حتى 12 سنة رسومهم 10 ريالات، وفوق 12 سنة بسعر البالغ. يُقدَّم بوفيه الإفطار يوميًا في مطعم كل فرع من 7:00 إلى 10:30 صباحًا.')
    === 'الإفطار اختياري تختاره عند الحجز. يُقدَّم بوفيه الإفطار يوميًا في مطعم كل فرع من 7:00 إلى 10:30 صباحًا.', '16 952c0531 the FAQ keeps its facts and loses today\'s price');
  check(faq("Breakfast is optional and chosen when you book, at SAR 20 per person per day, VAT included; children up to 6 eat free, children up to 12 pay SAR 10, and over 12 the adult price. The breakfast buffet is served daily in each property's restaurant from 7:00 to 10:30 am.")
    === "Breakfast is optional and chosen when you book. The breakfast buffet is served daily in each property's restaurant from 7:00 to 10:30 am.", '16 … in English');
  check(faq('السرير الإضافي 50 ريالًا لليلة.', 'extra_bed') === 'السرير الإضافي 50 ريالًا لليلة.', '16 … another FAQ is untouched');
  const j = conversation({ unit: 'airport-road' });
  await j.step('السلام عليكم', U({ kind: 'small_talk', intents: ['greeting'] }));
  const bq = await j.step('الإفطار بكم في 3 يناير؟', U({ kind: 'hotel_question', intents: ['facility_question', 'price_question'], topics: ['breakfast'], arrival_text: '3 يناير', dates_text: '3 يناير' }), { reply: 'سعر الإفطار 25 ريالًا للبالغ.' });
  check(bq.compose.length > 0 && bq.compose.every((c) => /fee-breakfast/.test(c) && !/رسومه \d/.test(c)), '16 … the reply is written with the dated price only');
  // the guest's own dialect word is not ours
  const d = conversation();
  const z = await d.step('الفطار بكم؟', U({ kind: 'hotel_question', intents: ['facility_question'], topics: ['breakfast'] }), { reply: (n) => (n === 1 ? 'سعر الفطار 20 ريالًا.' : 'سعر الإفطار 20 ريالًا للبالغ.') });
  check(!z.text.includes('الفطار'), `16 a815a0cf «الفطار» is written «الإفطار» (${z.text.slice(0, 80)})`);
});
void applyDates;

if (fails.length) {
  for (const f of fails) console.log('✗ ' + f);
  console.log(`hub-review29-check: ${fails.length} of ${n} failed`);
  process.exit(1);
}
console.log(`hub-review29-check: ${n} checks passed`);
