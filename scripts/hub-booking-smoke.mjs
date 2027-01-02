// Guest Hub — a whole booking in the chat on production, on a QA conversation (Ahmed, 1 Jan 2027 — the booking-path hotfix).
//   node scripts/hub-booking-smoke.mjs --production [--only basic,edit,changed,typed,dates,word_twice,word_en,word_ms,word_id]
// 2 Jan 2027: + the live review of 1–2 Jan — burst, burst_staff, language, weekend, midweek, lost, extend_found, extend_ask, arrival, arrival_early, not_booked
// A QA conversation (is_test, a fictional +1 555 number) on Shafa Road; every turn is hub-agent's qa-turn (header x-armada-test =
// BOOKING_TEST_TOKEN, read from .env in memory) with the understanding stubbed (no model call): the live engine, the live rate
// calendar and the live hub_book_draft. The reservations are TEST ones (is_test, no room taken): the guest's template is built and
// logged as test, never sent; the reception email goes to Resend's sink; no staff alert. They cancel themselves after an hour
// (internal.hub_test_bookings_tick). Nothing reaches a real guest. Prints each step, the assertion that failed and the ids; the
// keys are read in memory only and never printed or written. Exit 1 when a scenario does not end in an instant booking.
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const PROD = 'wwzxwettsuwtakwwbfly';
if (!process.argv.includes('--production')) {
  console.error('hub-booking-smoke: pass --production (the deliberate live check; QA conversations only)');
  process.exit(2);
}
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1].split(',') : null;
const env = Object.fromEntries(readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
if (!env.BOOKING_TEST_TOKEN || !String(env.SUPABASE_URL ?? '').includes(PROD)) {
  console.error('hub-booking-smoke: BOOKING_TEST_TOKEN / the production SUPABASE_URL missing in .env');
  process.exit(2);
}
const r0 = spawnSync('npx', ['--yes', 'supabase@2.120.0', 'projects', 'api-keys', '--project-ref', PROD, '-o', 'json'], { encoding: 'utf8', shell: true });
const SERVICE = (() => {
  try {
    return JSON.parse(r0.stdout.slice(r0.stdout.indexOf('['))).find((k) => k.name === 'service_role')?.api_key ?? '';
  } catch {
    return '';
  }
})();
if (!SERVICE) {
  console.error('hub-booking-smoke: the service key could not be read from the CLI');
  process.exit(2);
}
const URL_ = env.SUPABASE_URL;
const H = { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' };
const rpc = async (fn, args) => {
  const res = await fetch(`${URL_}/rest/v1/rpc/${fn}`, { method: 'POST', headers: H, body: JSON.stringify(args ?? {}) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${fn} ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
};
const rest = async (path) => {
  const res = await fetch(`${URL_}/rest/v1/${path}`, { headers: H });
  if (!res.ok) throw new Error(`${path.split('?')[0]} ${res.status}`);
  return res.json();
};
const SHAFA = '+966536663030';
const iso = (n) => new Date(Date.now() + 3 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const say = (d) => `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;
const dmy = (d) => `${d.slice(8)}-${d.slice(5, 7)}-${d.slice(0, 4)}`;
const U = (o) => JSON.stringify({ kind: 'booking', sensitive: null, ack_only: false, intents: ['stay_booking'], topics: ['booking_new'], new_topic_hint: null, branch: null,
  check_in: null, check_out: null, nights: null, dates_text: null, dates_calendar: null, arrival_text: null, departure_text: null, room_type: null, breakfast: null, adults: null, children: null, child_ages: null,
  extra_beds: null, rooms_count: null, rooms_mixed: null, guest_name: null, booking_ref: null, language: 'ar', complaint: false, frustrated: false, confidence: { kind: 0.95, intents: 0.95 }, ...o });

function chat() {
  const phone = `+1555018${String(Math.floor(Math.random() * 9000) + 1000)}`;
  const c = { conv: null, last: [], all: [] };
  c.turn = async (kind, body, payload, understand) => {
    // a list: several messages of one turn, as a guest who writes them one after the other
    let tid = null;
    for (const said of Array.isArray(body) ? body : [body]) {
      const ing = await rpc('hub_ingest_inbound', { p: { channel: SHAFA, phone, provider_id: `qa-bk-${randomUUID()}`, kind, body: said, payload: payload ?? {}, profile_name: 'QA booking', is_test: true } });
      if (!ing?.stored) throw new Error(`not stored: ${JSON.stringify(ing).slice(0, 160)}`);
      c.conv = ing.conversation_id;
      const q = await rpc('hub_turn_queue', { p_conversation: c.conv, p_message: ing.message_id });
      const id = q?.turn_id ?? q?.turn ?? q?.id;
      if (!id) throw new Error(`no turn: ${JSON.stringify(q).slice(0, 160)}`);
      if (tid && id !== tid) throw new Error('the two messages did not join one turn');
      tid = id;
    }
    const since = new Date().toISOString();
    const res = await fetch(`${URL_}/functions/v1/hub-agent`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-armada-test': env.BOOKING_TEST_TOKEN },
      body: JSON.stringify({ action: 'qa-turn', turn: tid, stub: understand ? { understand, compose: JSON.stringify({ reply: 'إجابة قصيرة من المصادر.', used_card_ids: [], unanswered: [] }) } : {} }) });
    const out = await res.json().catch(() => ({}));
    const msgs = await rest(`hub_messages?select=id,kind,body,payload,created_at&conversation_id=eq.${c.conv}&direction=eq.out&created_at=gte.${encodeURIComponent(new Date(Date.parse(since) - 5000).toISOString())}&order=created_at.asc`);
    c.last = msgs.filter((m) => !c.all.some((x) => x.id === m.id));
    c.all.push(...c.last);
    const st = (await rest(`hub_conversations?select=state&id=eq.${c.conv}`))[0]?.state;
    console.log(`\n  guest: ${kind === 'button_reply' ? `[${body}]` : body}\n  (${out?.status} · ${st})`);
    for (const m of c.last) console.log(`  us: ${String(m.body).replace(/\n/g, '\n      ')}${(m.payload?.buttons ?? []).length ? `\n      [${m.payload.buttons.map((b) => b.title).join(' | ')}]` : ''}`);
    c.state = st;
    return c.last;
  };
  /** 2 Jan 2027: messages a few seconds apart, the second while the first one's reply is being written — as a live guest's (`hold`) */
  c.apart = async (parts, understand, gap = 2500) => {
    const post = (turn) => fetch(`${URL_}/functions/v1/hub-agent`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-armada-test': env.BOOKING_TEST_TOKEN },
      body: JSON.stringify({ action: 'qa-turn', turn, hold: true, stub: { understand, compose: JSON.stringify({ reply: 'إجابة قصيرة من المصادر.', used_card_ids: [], unanswered: [] }) } }) }).then((x) => x.json()).catch(() => ({}));
    const runs = [];
    const turns = new Set();
    const at = Date.now();
    for (const [i, p] of parts.entries()) {
      if (i) await new Promise((r) => setTimeout(r, gap));
      const ing = await rpc('hub_ingest_inbound', { p: { channel: SHAFA, phone, provider_id: `qa-bk-${randomUUID()}`, kind: p.id ? 'button_reply' : 'text', body: p.title ?? p, payload: p.id ? { button_id: p.id } : {}, profile_name: 'QA booking', is_test: true } });
      if (!ing?.stored) throw new Error(`not stored: ${JSON.stringify(ing).slice(0, 160)}`);
      c.conv = ing.conversation_id;
      const q = await rpc('hub_turn_queue', { p_conversation: c.conv, p_message: ing.message_id });
      if (!q?.turn_id) throw new Error(`no turn: ${JSON.stringify(q).slice(0, 160)}`);
      if (!turns.has(q.turn_id)) runs.push(post(q.turn_id));
      turns.add(q.turn_id);
    }
    const out = await Promise.all(runs);
    const sec = ((Date.now() - at) / 1000).toFixed(1);
    const replies = (await rest(`hub_turns?select=status,error&conversation_id=eq.${c.conv}`)).filter((t) => t.status === 'done').length;
    c.last = await rest(`hub_messages?select=id,kind,body,payload,created_at&conversation_id=eq.${c.conv}&direction=eq.out&order=created_at.asc`);
    c.all = c.last;
    c.state = (await rest(`hub_conversations?select=state&id=eq.${c.conv}`))[0]?.state;
    console.log(`\n  guest: ${parts.map((p) => p.title ? `[${p.title}]` : p).join(' ‖ ')}\n  (${out.map((o) => o?.status).join(', ')} · ${turns.size} turns · ${replies} answered · ${sec} s from the first message · ${c.state})`);
    for (const m of c.last) console.log(`  us: ${String(m.body).replace(/\n/g, '\n      ')}`);
    return { turns: turns.size, replies, sec: Number(sec) };
  };
  c.said = () => c.last.filter((m) => m.kind !== 'note').map((m) => m.body).join('\n');
  c.events = async () => (await rest(`hub_messages?select=body&conversation_id=eq.${c.conv}&kind=eq.note&order=created_at.asc`)).map((m) => m.body).join('\n');
  c.text = (body, u) => c.turn('text', body, null, U(u ?? {}));
  c.tap = (b) => c.turn('button_reply', b.title, { button_id: b.id }, null);
  c.button = (prefix, from = c.last) => [...from].reverse().flatMap((m) => m.payload?.buttons ?? []).find((b) => String(b.id).startsWith(prefix));
  c.ref = () => (/AR-\d{8}-[A-Z0-9]{4,8}/.exec(c.last.map((m) => m.body).join('\n')) ?? [])[0] ?? null;
  return c;
}
const need = (ok, what) => {
  if (!ok) throw new Error(what);
};
async function booked(c, want) {
  const ref = c.ref();
  need(ref, 'no booking reference in the last reply');
  const r = (await rest(`reservations?select=id,status,confirmation,is_test,booking_source,check_in,check_out,room_name_ar,fallback_reason&ref=eq.${ref}`))[0];
  need(r && r.is_test === true, 'the reservation is not a test one');
  need(r.status === 'confirmed' && r.confirmation === 'instant', `not an instant booking: ${r.status} / ${r.confirmation} / ${r.fallback_reason}`);
  need(!want || (r.check_in === want[0] && r.check_out === want[1]), `booked ${r.check_in} → ${r.check_out}`);
  console.log(`  → test reservation ${r.id}: ${r.status}, ${r.confirmation}, ${r.booking_source}, ${r.check_in} → ${r.check_out}, ${r.room_name_ar}`);
  return r.id;
}
/** dates → guests → (meals) → room → name: up to the summary */
async function toSummary(c, a, b, name = 'ضيف اختبار', typed = false, first = null, guests = null) {
  if (first) await c.text(first[0], first[1]);
  else await c.text(`أرغب في الحجز من ${say(a)} إلى ${say(b)}`, { arrival_text: say(a), departure_text: say(b), dates_text: `${say(a)} إلى ${say(b)}` });
  await c.text(guests?.say ?? 'شخصان بالغان', { adults: 2, children: 0, ...(guests?.u ?? {}) });
  const meals = c.button('hubm:none') ?? c.button('hubb:without');
  if (meals && !c.button('hub:book:')) await c.tap(meals);
  const card = c.button('hub:book:', c.all);
  need(card, 'no room card');
  // the room by its name, as a guest who sees no button writes it (the name is the card's first line)
  if (typed) {
    const named = c.all.find((m) => (m.payload?.buttons ?? []).some((x) => x.id === card.id));
    await c.text(String(named?.body ?? '').split('\n')[0].replace(/[*]/g, '').trim(), { kind: 'unclear', intents: [] });
  } else await c.tap(card);
  const none = c.button('hubm:none') ?? c.button('hubb:without');
  if (none && !c.button('hub:confirm:')) await c.tap(none);
  if (!c.button('hub:confirm:')) await c.text(name, { kind: 'booking', guest_name: name, ...(guests?.u ?? {}) });
  const m2 = c.button('hubm:none') ?? c.button('hubb:without');
  if (m2 && !c.button('hub:confirm:')) await c.tap(m2);
  need(c.button('hub:confirm:'), 'no summary with «تأكيد الحجز»');
  return card;
}
// the whole conversation in the guest's language, as he writes it: the language is kept from his first message (a guest who wrote
// Arabic until the summary is answered in Arabic or English, never in Malay or Indonesian)
const OPENING = {
  en: { m: 'en-GB', first: (x, y) => `I would like to book a room from ${x} to ${y}`, guests: '2 adults', name: 'Test Guest' },
  ms: { m: 'ms-MY', first: (x, y) => `Saya mahu tempah bilik dari ${x} hingga ${y}`, guests: '2 orang dewasa', name: 'Tetamu Ujian' },
  id: { m: 'id-ID', first: (x, y) => `Saya mau pesan kamar dari ${x} sampai ${y}`, guests: '2 orang dewasa', name: 'Tamu Uji' },
};
async function word(lang, noButton, line) {
  const c = chat();
  const [a, b] = [iso(17), iso(19)];
  const o = OPENING[lang];
  const l = { language: lang === 'en' ? 'en' : `other:${lang}` };
  const d = (x) => new Date(`${x}T00:00:00Z`).toLocaleDateString(o.m, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  await toSummary(c, a, b, o.name, false, [o.first(d(a), d(b)), { ...l, arrival_text: d(a), departure_text: d(b) }], { say: o.guests, u: l });
  const u = { kind: 'unclear', intents: [], ...l };
  await c.text(noButton, u);
  const w = line.exec(c.last.map((m) => m.body).join('\n'))?.[1];
  need(w, `no line with the word to write (${lang})`);
  await c.text(w, u);
  return booked(c, [a, b]);
}
const SCENARIOS = {
  /** Step 0: dates → guests → room → name → summary → «تأكيد الحجز» */
  basic: async () => {
    const c = chat();
    const [a, b] = [iso(17), iso(19)];
    await toSummary(c, a, b);
    await c.tap(c.button('hub:confirm:'));
    return booked(c, [a, b]);
  },
  /** item 1: «تعديل», nothing really changes → the whole summary again; the press on the FIRST summary books */
  edit: async () => {
    const c = chat();
    const [a, b] = [iso(17), iso(19)];
    await toSummary(c, a, b);
    const first = c.button('hub:confirm:');
    await c.tap(c.button('hub:change:'));
    need(!c.button('hub:book:'), 'the room cards were sent again after «تعديل»');
    await c.text('خلاص شخصان بالغان كما هو', { adults: 2, children: 0 });
    need(c.button('hub:confirm:') && /ملخص حجزك/.test(c.last.map((m) => m.body).join('\n')), 'no full summary after the edit');
    await c.tap(first);
    return booked(c, [a, b]);
  },
  /** item 1: a real change → the press on the old summary gets the current one with its own button; that one books */
  changed: async () => {
    const c = chat();
    const [a, b, b2] = [iso(17), iso(19), iso(20)];
    await toSummary(c, a, b);
    const first = c.button('hub:confirm:');
    await c.tap(c.button('hub:change:'));
    await c.text(`خلّها إلى ${say(b2)}`, { departure_text: say(b2), dates_text: `إلى ${say(b2)}` });
    const room = c.button('hub:book:');
    if (!c.button('hub:confirm:') && room) await c.tap(room);
    const none = c.button('hubm:none') ?? c.button('hubb:without');
    if (none && !c.button('hub:confirm:')) await c.tap(none);
    need(c.button('hub:confirm:'), 'no fresh summary after the change');
    await c.tap(first);
    need(c.state !== 'booked' && c.button('hub:confirm:'), 'the old summary did not get the current one');
    need(!c.button('hub:book:'), 'the room cards were sent instead of the summary');
    await c.tap(c.button('hub:confirm:'));
    return booked(c, [a, b2]);
  },
  /** item 2: the room by its typed name, «ما ظهر لي الزر» → the summary as plain text, then the word «تأكيد» */
  typed: async () => {
    const c = chat();
    const [a, b] = [iso(17), iso(19)];
    await toSummary(c, a, b, 'ضيف اختبار', true);
    await c.text('ما ظهر لي الزر', { kind: 'unclear', intents: [] });
    const said = c.last.map((m) => m.body).join('\n');
    need(/ملخص حجزك/.test(said) && /اكتب كلمة «تأكيد»/.test(said), 'no plain summary with the word to write');
    await c.text('تأكيد', { kind: 'unclear', intents: [] });
    return booked(c, [a, b]);
  },
  /** 2 Jan 2027: «نعم» then «تأكيد», two messages of one turn */
  word_twice: async () => {
    const c = chat();
    const [a, b] = [iso(17), iso(19)];
    await toSummary(c, a, b);
    await c.text(['نعم', 'تأكيد'], { kind: 'unclear', intents: [] });
    return booked(c, [a, b]);
  },
  /** 2 Jan 2027: the word of the line in each other language — the line itself is asked for first */
  word_en: () => word('en', 'no button', /type “([^”]+)”/),
  word_ms: () => word('ms', 'butang tidak muncul', /taip “([^”]+)”/),
  word_id: () => word('id', 'tombolnya tidak muncul', /ketik “([^”]+)”/),
  /** item 3: «من يوم الاحد DD-MM-YYYY الى يوم الثلاثاء DD-MM-YYYY» — the written dates, whatever the weekday words */
  dates: async () => {
    const c = chat();
    let n = 9;
    while (new Date(`${iso(n)}T12:00:00Z`).getUTCDay() !== 0) n++;
    const [a, b] = [iso(n), iso(n + 2)];
    const said = `من يوم الاحد ${dmy(a)} الى يوم الثلاثاء ${dmy(b)}`;
    await toSummary(c, a, b, 'ضيف اختبار', false, [said, { arrival_text: `يوم الاحد ${dmy(a)}`, departure_text: `يوم الثلاثاء ${dmy(b)}`, dates_text: said }]);
    await c.tap(c.button('hub:confirm:'));
    return booked(c, [a, b]);
  },
};
// ── the live review of 1–2 Jan 2027 (DECISIONS.md 2027-01-02 «live review fixes + extension quotes»): what each item says on production ──
const ASKS = (o = {}) => ({ kind: 'hotel_question', intents: ['price_question'], topics: ['price'], ...o });
const OTHER = (o = {}) => ({ kind: 'hotel_question', intents: ['other'], topics: [], ...o });
const AD = 'أريد معرفة الأسعار والتوفر في أرمادا ريزيدنس - طريق الشفا';
Object.assign(SCENARIOS, {
  /** item 1: the ad's text and its question 5 s apart: the second while the first one's reply waits → two turns, ONE reply */
  burst: async () => {
    const c = chat();
    const r = await c.apart([AD, 'كم سعره ف الليله'], U(ASKS({ dates_text: 'ف الليله' })), 5000);
    need(r.turns === 2, 'the second message joined the first turn: the fold was not tried');
    need(r.replies === 1, `${r.replies} replies to one burst`);
    need(!/هل هذا صحيح|الليلة؟/.test(c.said()), '«ف الليله» was read as tonight');
  },
  /** item 1: a button, then a person asked for → the team */
  burst_staff: async () => {
    const c = chat();
    const r = await c.apart([{ id: 'hubq:book', title: 'حجز إقامة' }, { id: 'hubq:team', title: 'التحدث مع موظف' }], U({}), 1000);
    need(r.replies === 1 && c.state === 'human', `${r.replies} replies, ${c.state}`);
    need(!/متى/.test(c.said()), 'the dates were asked beside the hand-off');
  },
  /** item 2: the ad's text never sets the language; short answers never switch it */
  language: async () => {
    const c = chat();
    await c.apart([AD, 'Sir location and rate'], U(ASKS({ language: 'en', topics: ['price', 'location_directions'] })), 1000);
    need(/[a-z]{4}/i.test(c.said()) && !/متى|تواريخ/.test(c.said()), 'not answered in English');
    const d = chat();
    const [a, b] = [iso(17), iso(19)];
    await d.text(`أرغب في الحجز من ${say(a)} إلى ${say(b)}`, { arrival_text: say(a), departure_text: say(b), dates_text: `${say(a)} إلى ${say(b)}` });
    await d.text('2 adults / 2 children', { adults: 2, children: 2, language: 'en' });
    need(/شامل الضريبة/.test(d.said()) && !/VAT/.test(d.said()), 'the cards switched to English');
    const first = d.last.find((m) => (m.payload?.buttons ?? []).some((x) => String(x.id).startsWith('hub:book:')));
    need(/بغرفتي نوم/.test(String(first?.body)), `item 5: the first card for four people is «${String(first?.body).slice(0, 80)}»`);
  },
  /** item 3: a weekend, and midweek with two types named (item 4) */
  weekend: async () => {
    const c = chat();
    await c.text('بكم الغرف نهاية الأسبوع؟', ASKS({ dates_text: 'نهاية الأسبوع' }));
    need(/كمثال/.test(c.said()) && /ليلة الجمعة/.test(c.said()) && !/هل هذا صحيح/.test(c.said()) && /اكتب تاريخ وصولك/.test(c.said()), 'no example night');
  },
  midweek: async () => {
    const c = chat();
    await c.text('كم السعر التقريبي نصف الاسبوع غرفة وصالة وبكم الغرفتين', ASKS({ dates_text: 'نصف الاسبوع' }));
    need(/ليلة الثلاثاء/.test(c.said()) && /بغرفة وصالة/.test(c.said()) && /بغرفتي نوم/.test(c.said()) && !/كينج/.test(c.said()), 'not the two types of next Tuesday');
  },
  /** item 6 */
  lost: async () => {
    const c = chat();
    await c.text(['دي الكلتش', 'لو شافوها ارسلولي'], OTHER());
    need(/نأسف لذلك/.test(c.said()) && !/مرحبًا بك/.test(c.said()) && c.state !== 'human', 'not the lost item line');
    // (a QA conversation on a live unit keeps no memory of our own test messages — hub_turn_claim's history leaves them out —, so the
    // details are sent with the item here; «the question, then the details» is rv-13 of the bank and hub-review0102-check)
    c.conv = null;
    const [a, b] = [iso(-37), iso(-35)];
    await c.text(`نسيت شنطتي عندكم، الحجز باسم ضيف اختبار من ${say(a)} إلى ${say(b)}، الدور الخامس`, OTHER({ guest_name: 'ضيف اختبار', arrival_text: say(a), departure_text: say(b), dates_text: `${say(a)} إلى ${say(b)}` }));
    need(/أبلغنا فريق الفرع بالبحث/.test(c.said()) && c.state === 'human', 'not handed to the team');
    const n = await c.events();
    need(n.includes(a) && n.includes(b) && /الخامس/.test(n), `the note: ${n.slice(0, 200)}`);
  },
  /** item 7: a booking of this number for tonight, two more nights → the price, then the team */
  extend_found: async () => {
    const c = chat();
    const [a, b] = [iso(0), iso(1)];
    await toSummary(c, a, b);
    await c.tap(c.button('hub:confirm:'));
    const id = await booked(c, [a, b]);
    await c.text('أبغى أمدد ليلتين', { kind: 'staff_request', intents: ['stay_service_request'], topics: ['extension'], nights: 2 });
    need(c.state === 'human' && (/تمديد إقامتك في .+ \(ليلتان\) بسعر \d/.test(c.said()) || /غير متاح لكل الليالي/.test(c.said())), 'no extension price (or no availability) with the hand-off');
    console.log(`  note: ${(await c.events()).slice(0, 400)}`);
    return id;
  },
  /** item 7: no booking of this number → one question, then the price */
  extend_ask: async () => {
    const c = chat();
    await c.text('ممكن أمدد إقامتي؟', { kind: 'staff_request', intents: ['stay_service_request'], topics: ['extension'] });
    need(/نوع غرفتك الحالية/.test(c.said()) && c.state !== 'human', 'not the one question');
    const [a, b] = [iso(17), iso(19)];
    await c.text(`غرفة بسرير كينج، خروجي ${say(a)} وأبغى أمدد لين ${say(b)}`, { kind: 'booking', room_type: 'king-room', arrival_text: say(a), departure_text: say(b), dates_text: `${say(a)} لين ${say(b)}` });
    need(c.state === 'human' && /تمديد إقامتك في غرفة بسرير كينج .+ \(ليلتان\) بسعر \d/.test(c.said()), 'no price for the two nights');
    console.log(`  note: ${(await c.events()).slice(0, 400)}`);
  },
  /** item 8: an arrival time, «ما حجزت», the contract's link — no hand-off */
  arrival: async () => {
    const c = chat();
    await c.text('إن شاء الله بنوصل الساعة 9 مساءً', OTHER());
    need(/شكرًا لإبلاغنا/.test(c.said()) && c.state !== 'human', 'not noted, or handed off');
  },
  /** … before 4:00 PM: when the check-in starts, in the words Ahmed approved on 2 Jan 2027 */
  arrival_early: async () => {
    const c = chat();
    await c.text('نوصل الساعة 2 الظهر', OTHER());
    need(/شكرًا لإبلاغنا/.test(c.said()) && /موعد الدخول من الساعة 4:00/.test(c.said()) && !/الوصول من الساعة/.test(c.said()) && c.state !== 'human', 'the check-in line');
  },
  not_booked: async () => {
    const c = chat();
    await c.text('أنا ما حجزت عندكم، الرقم غلط', { kind: 'staff_request', intents: ['other'] });
    need(/وصلتك بالخطأ/.test(c.said()) && c.state === 'closed', `not closed with its line (${c.state})`);
  },
});
let failed = 0;
const ids = [];
for (const [k, run] of Object.entries(SCENARIOS)) {
  if (only && !only.includes(k)) continue;
  console.log(`\n══ ${k}`);
  try {
    const id = await run();
    if (id) ids.push(id);
    console.log(`  ✓ ${k}`);
  } catch (e) {
    failed++;
    console.log(`  ✗ ${k}: ${String(e?.message ?? e).slice(0, 300)}`);
  }
}
console.log(`\n${failed ? `${failed} failed` : 'all passed'}; test reservations: ${ids.join(', ') || 'none'}`);
process.exit(failed ? 1 : 0);
