// Guest Hub — the conversation review of 30 Nov – 7 Dec 2026 (Ahmed's brief of 7 Dec 2026; DECISIONS.md 2026-12-07
// «Guest Hub: the conversation review of 30 Nov – 7 Dec»). OFFLINE and fast (FAST_CHECKS): no model, no network.
//   node scripts/hub-review7-check.mjs
// The cases: a family read as a group (ec38c6c4, 307a132f, and a family doing Umrah sent to sales on 7 Dec), several stays in
// one conversation, the party that no room takes, dates («12/10», «10ديسمبر 12ديسمبر2026», «الشهر هذا», «24 الخميس»), a
// question asked again, duplicates and an automated reply loop (eXtra), «عندي حجز», the ads prefill, media, the reply's
// language, the contradicting hand-off lines, and the breakfast card. No guest phone number appears anywhere here.
import { readFileSync } from 'node:fs';
import { resolveStay, multiStays, normalize } from '../supabase/functions/_shared/hub/dates.ts';
import { applyDates } from '../supabase/functions/_shared/hub/understand.ts';
import { runTurn } from '../supabase/functions/_shared/hub/engine.ts';
import { decide, groupRoute, handoffNote, realOrg } from '../supabase/functions/_shared/hub/machine.ts';
import { breakfastButtonForText, planButtonForText } from '../supabase/functions/_shared/hub/meals.ts';
import { pickBooking } from '../supabase/functions/_shared/hub/context.ts';
import { turnFlags, scriptLang, repeatedInbound, autoReplyText, adsPrefill, b2bWords } from '../supabase/functions/_shared/hub/context.ts';
import { guard } from '../supabase/functions/_shared/hub/guard.ts';
import { fixed } from '../supabase/functions/_shared/hub/copy.ts';
import { askOnly, dropAsk } from '../supabase/functions/_shared/hub/supersede.ts';
import { longDate } from '../supabase/functions/booking-request/email.ts';
import { sarText } from '../supabase/functions/booking-request/rules.ts';
import { CONTENT, claimFor, knowledgeFor } from './hub-fixtures-lib.mjs';

let n = 0;
const fails = [];
const check = (ok, msg) => {
  n++;
  if (!ok) fails.push(msg);
};
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const TODAY = '2026-12-07';

// ── the engine's scaffolding (as hub-h11-check) ──
const ROOMS = (branch) => [['king-room', 2, 0], ['one-bedroom-suite', 2, 1], ['two-bedroom-suite', 4, 1]]
  .map(([key, cap, beds], i) => ({ branch, key, name_ar: ['غرفة كينج', 'جناح بغرفة نوم', 'جناح بغرفتي نوم وصالة'][i], name_en: ['King Room', 'One-Bedroom Suite', 'Two-Bedroom Suite'][i],
    size_m2: 40, bed_ar: 'سرير', bed_en: 'bed', capacity: cap, extra_beds_max: beds, bookable: true, sort: i + 1 }));
const adapter = () => ({
  source: 'fixture', roomTypes: async (b) => ROOMS(b), fromPrice: async () => 200,
  quote: async () => ({ kind: 'quote', total: 400, base_total: null, instant: true, reason: null, nights: [], offer: null, promo: null }),
  book: async (d) => ({ kind: 'confirmed', ref: d.ref, total: 400, booking: { status: 'confirmed', ref: d.ref, id: 'r1' } }),
});
const U = (o = {}) => ({ kind: 'hotel_question', sensitive: null, ack_only: false, intents: ['other'], topics: [], new_topic_hint: null, branch: null, check_in: null, check_out: null,
  nights: null, dates_text: null, dates_calendar: null, room_type: null, breakfast: null, adults: null, children: null, child_ages: null, extra_beds: null, rooms_count: null,
  guest_name: null, booking_ref: null, organisation: null, language: 'ar', complaint: false, confidence: { kind: 0.95, intents: 0.95 }, ...o });
const model = (u, reply = 'تفضّل.') => async (c) => {
  if (c.layer === 'understand' || c.layer === 'tag') return { ok: true, text: JSON.stringify(u ?? U()), input_tokens: 10, output_tokens: 5, latency_ms: 1 };
  if (c.layer === 'compose') return { ok: true, text: JSON.stringify({ reply, used_card_ids: [], unanswered: [] }), input_tokens: 10, output_tokens: 5, latency_ms: 1 };
  return { ok: false, text: '', input_tokens: 0, output_tokens: 0, latency_ms: 1, error: 'other' };
};
const deps = (m) => ({ model: m, knowledge: async (u, t, L, b) => knowledgeFor(u, t, L, b), offers: async () => [], adapter: adapter(), content: CONTENT,
  longDate: (x, L) => longDate(CONTENT, x, L), sarText: (x, L) => sarText(x, L), covers: async () => ({}) });
function claim(texts, o = {}) {
  const c = claimFor({ id: 'r7', unit: 'airport-road', language: 'ar', messages: Array.isArray(texts) ? texts : [texts] });
  c.unit = { ...c.unit, skills: ['shared_knowledge', 'stay_services', 'room_booking'] };
  c.settings = { ...c.settings, show_prices: true, instant_booking: true, price_first: o.price_first ?? true, limits: { max_nights: 90, same_day_cutoff: '23:45' } };
  c.today = TODAY;
  c.turn = { ...c.turn, mode: 'live' };
  c.conversation = { ...c.conversation, state: o.state ?? 'inquiry', first_reply: false, window_expires_at: '2099-01-01T00:00:00Z', human_phase: null };
  if (o.kind) c.messages = [{ id: 'm1', kind: o.kind, body: null, payload: {} }];
  c.bookings = o.bookings ?? [];
  c.sent = [];
  c.history = o.history ?? [];
  c.draft = o.draft ?? null;
  c.handoff = null;
  return c;
}
const run = (texts, o = {}, u, reply) => runTurn(claim(texts, o), deps(model(u, reply)));
const bodies = (out) => out.finish.messages.map((m) => m.body).join('\n');

const H8 = ['shared_knowledge', 'stay_services', 'room_booking'];
const CTX = (o = {}) => ({ unit_kind: 'branch', unit_branch: 'airport-road', skills: H8, show_prices: true, price_first: true, instant_booking: true, window_open: true,
  failed_understandings: 0, failed_max: 2, out_of_scope: 0, out_of_scope_max: 3, group_min_rooms: 5, licences: {}, always_handoff: ['complaint'], bookings: [], first_reply: false, today: TODAY, ...o });
const guest = (u, o = {}) => ({ type: 'guest', understanding: u, kind: 'text', ...o });
const dec = (state, event, ctx = {}, draft = null) => decide({ state, event, draft, ctx: CTX(ctx) });

// ── 1 · a family is never a group by its size; sales / partners only for a company, an agency, an Umrah office, contract
//       rates or 5 rooms (Ahmed, 7 Dec 2026) ──
{
  check(groupRoute('group', { _umrah: true, rooms_count: 1 }, 5) === 'reception', '1 an Umrah trip with one room → never sales');
  check(groupRoute('group', { rooms_count: null }, 5) === 'reception', '1 no rooms count known → reception, never sales by default');
  check(groupRoute('group', { rooms_count: 5 }, 5) === 'sales' && groupRoute('group', { rooms_count: 3 }, 5) === 'reception', '1 5 rooms → sales; 3 rooms → reception');
  check(groupRoute('group', { organisation: 'مكتب الهدى للعمرة', rooms_count: 2 }, 5) === 'sales' && groupRoute('group', { _b2b: true }, 5) === 'sales', '1 an Umrah office or contract rates → sales');
  check(!realOrg('عمرة') && !realOrg('العائلة') && !realOrg('family') && realOrg('شركة الأفق'), '1 «عمرة», «العائلة», "family" are no organisation');
  check(b2bWords(['نحن مكتب سياحي ونبي أسعار الشركات']) && b2bWords(['We are a travel agency, contract rates please']) && b2bWords(['عندنا مكتب عمرة']), '1 a company, an agency, an Umrah office, contract rates → b2b');
  check(!b2bWords(['عمره ونرجع']) && !b2bWords(['حرمه وزوجه واثنين اطفال']) && !b2bWords(['نحن 9 أشخاص']), '1 an Umrah trip, a family, a headcount → never b2b');
  // the 7 Dec case: a guest asking about rooms for a family doing Umrah, one room — the stay flow, never a partner request
  const u1 = U({ kind: 'booking', intents: ['group_request', 'stay_booking'], topics: ['umrah', 'groups_corporate'], adults: 2, children: 2, rooms_count: 1 });
  let d = dec('collecting', guest(u1, { flags: turnFlags(['غرفه واحده بس']) }), {}, { id: 'g1', kind: 'group', version: 2, fields: { branch: 'airport-road', _umrah: true, _asks: 1, nights: 1 } });
  check(d.draft_patch?.kind === 'stay' && !d.actions.some((a) => a.type === 'partner_enquiry'), `1 a family doing Umrah, one room → the stay, never sales (${d.actions.map((a) => a.type)})`);
  d = dec('new', guest(U({ kind: 'booking', intents: ['group_request'], topics: ['umrah'], adults: 9 }), { flags: turnFlags(['نحن عائلة ٩ أشخاص عمرة']) }));
  check(d.draft_patch?.kind !== 'group' && !d.actions.some((a) => a.type === 'partner_enquiry'), '1 nine people of one family → never a group by its size');
  d = dec('new', guest(U({ kind: 'booking', intents: ['stay_booking'], topics: [] }), { flags: turnFlags(['نحن مكتب عمرة ونحتاج غرف']) }));
  check(d.draft_patch?.kind === 'group', '1 «نحن مكتب عمرة» → the group request (its details, then sales)');
  d = dec('new', guest(U({ kind: 'booking', intents: ['stay_booking'], rooms_count: 6 })));
  check(d.draft_patch?.kind === 'group', '1 6 rooms → the group request');
  // the engine end to end: the open Umrah draft and «غرفه واحده بس» — no partner request, no sales line
  const out = await run('غرفه واحده بس', { state: 'collecting', draft: { id: 'g2', kind: 'group', version: 2, fields: { branch: 'airport-road', _umrah: true, _asks: 1, nights: 1 } } },
    U({ kind: 'booking', intents: ['stay_booking'], topics: ['umrah'], rooms_count: 1 }));
  check(!out.finish.partner && !/فريق المبيعات/.test(bodies(out)), `1 engine: «غرفه واحده بس» on an Umrah draft → no partner request, no sales line (${bodies(out).slice(0, 80)})`);
  const src = read('supabase/functions/_shared/hub/machine.ts');
  check(!/nationality|country_code|dial_code|\+9\d\d/.test(src.slice(src.indexOf('export function groupRoute'), src.indexOf('export function groupRoute') + 1200)), '1 the routing reads no nationality and no country code');
}

// ── 2 · several stays (ec38c6c4 — the Fahim scenario end to end) ──
{
  const ms = multiStays('نبي غرفة من 10 الى 12 ديسمبر\nومن 20 الى 23 ديسمبر', TODAY);
  check(ms?.length === 2 && ms[0].check_in === '2026-12-10' && ms[1].check_out === '2026-12-23', `2 two stays read (${JSON.stringify(ms)})`);
  check(multiStays('من 10 الى 12 ديسمبر، لا قصدي من 11 الى 13', TODAY) === null, '2 a correction is never two stays');
  const u = applyDates(U({ intents: ['stay_booking'], adults: 2, children: 3, dates_text: 'من 10 الى 12 ديسمبر ومن 20 الى 23 ديسمبر' }), TODAY, null, ['عائلة للعمرة، من 10 الى 12 ديسمبر ومن 20 الى 23 ديسمبر']);
  check(u.check_in === '2026-12-10' && u.check_out === '2026-12-12' && u.stays?.length === 2, '2 the understanding takes the first stay, keeps both');
  const out = await run('عائلة للعمرة، من 10 الى 12 ديسمبر ومن 20 الى 23 ديسمبر، شخصين و3 أطفال', {},
    U({ kind: 'booking', intents: ['group_request', 'stay_booking'], topics: ['umrah'], adults: 2, children: 3, dates_text: 'من 10 الى 12 ديسمبر ومن 20 الى 23 ديسمبر' }));
  const f = out.finish.draft?.fields ?? {};
  check(out.finish.draft?.kind === 'stay' && f.check_in === '2026-12-10' && Array.isArray(f._stays) && f._stays[0]?.check_in === '2026-12-20', `2 Fahim: the first stay in the draft, the second remembered (${JSON.stringify(f).slice(0, 160)})`);
  check(bodies(out).includes('نبدأ بالإقامة الأولى') && !out.finish.partner && !/المبيعات/.test(bodies(out)), '2 Fahim: «نبدأ بالإقامة الأولى…», never sales');
  // the first booked → the next stay quoted with the same party and meals
  const d = decide({ state: 'awaiting_confirmation', event: { type: 'book_result', result: 'confirmed' }, ctx: CTX(),
    draft: { id: 'f1', kind: 'stay', version: 3, fields: { branch: 'airport-road', check_in: '2026-12-10', check_out: '2026-12-12', adults: 2, children: 3, breakfast: 'without', guest_name: 'ضيف تجربة', room_type: 'two-bedroom-suite', _stays: [{ check_in: '2026-12-20', check_out: '2026-12-23' }], _stays_split: true } } });
  const keys = d.actions.filter((a) => a.type === 'fixed').map((a) => a.key);
  check(keys[0] === 'result_confirmed' && keys.includes('stay_next') && d.actions.some((a) => a.type === 'quote') && d.draft_replace === true, `2 the first booked → «تم تأكيد حجزك», the next stay quoted (${d.actions.map((a) => a.type + ':' + (a.key ?? ''))})`);
  check(d.draft_patch?.fields?.check_in === '2026-12-20' && d.draft_patch.fields.adults === 2 && d.draft_patch.fields.guest_name === 'ضيف تجربة', '2 … with the same party, meals and name');
  check(handoffNote({ intent: 'stay_booking', slots: { check_in: '2026-12-10', other_stays: ['2026-12-20 → 2026-12-23'] }, stopped: 'collecting' }, 'x').includes('إقامات أخرى: 2026-12-20 → 2026-12-23'), '2 a hand-off note lists every stay');
  // the party no single type takes: the type with its extra bed, or two rooms (never a vague hand-off)
  const five = await run('5 أشخاص من 10 الى 12 ديسمبر', {}, U({ kind: 'booking', intents: ['stay_booking'], adults: 5, check_in: '2026-12-10', check_out: '2026-12-12', dates_text: 'من 10 الى 12 ديسمبر' }));
  check(bodies(five).includes('مع سرير إضافي') && five.finish.reason === 'extra_bed', `2 five adults → the two-bedroom suite with its extra bed, reception confirms (${five.finish.reason})`);
  check(bodies(five).includes('الخيار المناسب لعدد الضيوف في حجزك: جناح بغرفتي نوم وصالة مع سرير إضافي برسوم إضافية') && !bodies(five).includes('كينج') && !bodies(five).includes('1 ×'),
    `b / 4 five adults → ONE option, its name alone (a count of 1), never the king room (extra_beds_max 0) (${bodies(five).slice(0, 140)})`);
  const sixT = bodies(await run('6 أشخاص من 10 الى 12 ديسمبر', {}, U({ kind: 'booking', intents: ['stay_booking'], adults: 6, check_in: '2026-12-10', check_out: '2026-12-12', dates_text: 'من 10 الى 12 ديسمبر' })));
  // 4 (Ahmed, 7 Dec 2026): the names of content/rooms.json (the stub adapter says «غرفة كينج»; the site says «غرفة بسرير كينج»)
  const siteName = (slug) => CONTENT.rooms.find((r) => r.branch === 'airport-road' && r.slug === slug).name_ar;
  check(siteName('king-room') === 'غرفة بسرير كينج' && sixT.includes(`والخيار المناسب لك: ${siteName('king-room')} و${siteName('two-bedroom-suite')}.`) && !sixT.includes('1 ×') && !/الخيار المناسب لك:[^\n]*غرفة كينج/.test(sixT),
    `4 six adults → the two types by their content/rooms.json names, no «1 ×» (${sixT.slice(0, 160)})`);
  const eight = bodies(await run('8 أشخاص من 10 الى 12 ديسمبر', {}, U({ kind: 'booking', intents: ['stay_booking'], adults: 8, check_in: '2026-12-10', check_out: '2026-12-12', dates_text: 'من 10 الى 12 ديسمبر' })));
  check(eight.includes(`والخيار المناسب لك: 2 × ${siteName('two-bedroom-suite')}.`), `4 eight adults → «2 ×» kept for two of one type (${eight.slice(0, 160)})`);
  const six = await run('6 أشخاص من 10 الى 12 ديسمبر', {}, U({ kind: 'booking', intents: ['stay_booking'], adults: 6, check_in: '2026-12-10', check_out: '2026-12-12', dates_text: 'من 10 الى 12 ديسمبر' }));
  check(bodies(six).includes('يحتاج إلى أكثر من غرفة') && six.finish.reason === 'multi_room', `2 six adults → two rooms named (${bodies(six).slice(0, 90)})`);
  check((bodies(six).match(/سيكمل معك|وسيتواصل معك/g) ?? []).length <= 1, '2 … one hand-off line only');
}

// ── 3 · dates ──
{
  const r = resolveStay({ dates_text: '12/10' }, TODAY);
  check(r.status === 'confirm' && r.why === 'dm_order' && r.candidates[0] === '2026-12-10' && r.candidates[1] === '2027-10-12', `3 «12/10» on 7 Dec → 10 Dec or 12 Oct 2027, asked (${JSON.stringify(r)})`);
  check(resolveStay({ dates_text: '25/12' }, TODAY).check_in === '2026-12-25', '3 «25/12» → 25 December (day / month)');
  check(resolveStay({ dates_text: 'من 12/10 الى 15/10' }, TODAY).check_in === '2027-10-12', '3 «12/10 الى 15/10» → day / month, no question');
  const g = resolveStay({ dates_text: '10ديسمبر 12ديسمبر2026' }, TODAY);
  check(g.status === 'exact' && g.check_in === '2026-12-10' && g.check_out === '2026-12-12', '3 «10ديسمبر 12ديسمبر2026» → 10 → 12 Dec');
  const m = resolveStay({ dates_text: '٢٥ الي ٣٠ الشهر هذا' }, TODAY);
  check(m.status === 'exact' && m.check_in === '2026-12-25' && m.check_out === '2026-12-30', '3 «٢٥ الي ٣٠ الشهر هذا» → 25 → 30 Dec');
  check(resolveStay({ dates_text: '10 الشهر الجاي' }, TODAY).check_in === '2027-01-10', '3 «10 الشهر الجاي» → 10 January');
  const w = resolveStay({ dates_text: 'الوصول 24 الخميس والخروج 27' }, TODAY);
  check(w.status === 'exact' && w.check_in === '2026-12-24' && w.check_out === '2026-12-27', '3 «الوصول 24 الخميس» → Thursday 24 Dec, never 10 Dec');
  check(normalize('10ديسمبر') === '10 ديسمبر', '3 a number glued to a word is read apart');
  // the two readings as buttons; a pick sets the arrival
  const q = await run('12/10', {}, U({ intents: ['stay_booking'], dates_text: '12/10', adults: 2 }));
  const btns = q.finish.messages.flatMap((x) => x.payload?.buttons ?? []).map((b) => b.id);
  check(btns.includes('hubd:pick:2026-12-10') && btns.includes('hubd:pick:2027-10-12'), `3 «12/10» → two buttons (${btns})`);
  const p = dec('collecting', { type: 'guest', kind: 'button', button_id: 'hubd:pick:2026-12-10', understanding: null }, {}, { id: 'p1', kind: 'stay', version: 2, fields: { branch: 'airport-road', adults: 2, _pick_nights: 2 } });
  check(p.draft_patch?.fields?.check_in === '2026-12-10' && p.draft_patch.fields.check_out === '2026-12-12', '3 a pick → that arrival, the stay length kept');
  // a stale «نعم» after the dates were taken: nothing asked again (e9086909)
  const s = dec('collecting', { type: 'guest', kind: 'button', button_id: 'hubd:yes', understanding: null }, {}, { id: 's1', kind: 'stay', version: 3, fields: { branch: 'airport-road', check_in: '2026-12-10', check_out: '2026-12-12' } });
  check(s.actions.every((a) => a.type === 'noop'), '3 a second «نعم» after the dates were set → nothing');
}

// ── 4 · a question asked again: once in other words, then the team (563e10ea, 8424df89) ──
{
  const base = { branch: 'airport-road', check_in: '2026-12-10', check_out: '2026-12-12' };
  let d = dec('collecting', guest(U({ intents: ['other'], kind: 'booking' })), {}, { id: 'a1', kind: 'stay', version: 2, fields: { ...base, _last_ask: 'adults' } });
  check(d.actions.some((a) => a.type === 'ask' && a.again === true) && d.next === 'collecting', '4 the adults asked again → once in other words');
  d = dec('collecting', guest(U({ intents: ['other'], kind: 'booking' })), {}, { id: 'a1', kind: 'stay', version: 3, fields: { ...base, _last_ask: 'adults', _ask_again: true } });
  check(d.next === 'human' && d.reason === 'ask_repeat', '4 … and the team only after that');
  check(fixed('ask_again_adults', 'ar') !== fixed('ask_again_dates', 'ar', { example_from: '1', example_to: '2' }) && /اكتب الرقم/.test(fixed('ask_again_adults', 'ar')), '4 the rephrased lines are their own (copy.md §4.12)');
  // a reply that only asks is not sent when a newer guest message waits (c97c294e)
  const f = { messages: [{ body: 'كم عدد الضيوف؟' }], state: 'collecting', decision: { actions: ['ask'] }, draft: { fields: { _last_ask: 'adults', adults: null } } };
  check(askOnly(f) && !askOnly({ ...f, decision: { actions: ['answer', 'ask'] } }) && !askOnly({ ...f, state: 'human' }), '4 askOnly: only a question');
  dropAsk(f);
  check(f.messages.length === 0 && f.draft.fields._last_ask === null && f.decision.reason === 'superseded', '4 dropAsk: nothing sent, the question not counted as asked');
  const agent = read('supabase/functions/hub-agent/index.ts');
  check(agent.includes('askOnly(outcome.finish)') && /status=eq\.pending&kind=eq\.reply/.test(agent), '4 hub-agent checks for a newer guest turn before sending a question');
}

// ── 5 · duplicates and an automated reply loop (da26cba6, b051f2e8, 7c4e40fd — eXtra) ──
{
  const extra = 'Thank you for contacting eXtra. Our team will get back to you shortly.';
  check(autoReplyText([extra]) && autoReplyText(['شكراً لتواصلك مع شركة إكسترا، سيتم الرد عليك قريباً']) && !autoReplyText(['شكرا لكم']) && !autoReplyText(['Thank you for contacting Armada']), '5 an automated reply by its wording; Armada\'s own name never');
  const hist = [{ author: 'guest', body: 'السلام عليكم هل لديكم غرف متاحة اليوم' }, { author: 'us', body: 'a' }, { author: 'guest', body: 'السلام عليكم هل لديكم غرف متاحة اليوم' }, { author: 'us', body: 'b' }];
  check(repeatedInbound(hist, ['السلام عليكم هل لديكم غرف متاحة اليوم']), '5 the same text 3 times with our replies between → automated');
  check(!repeatedInbound(hist.filter((h) => h.author === 'guest'), ['السلام عليكم هل لديكم غرف متاحة اليوم']), '5 … never when we did not reply between (an unanswered guest)');
  let out = await run(extra, {}, U({ language: 'en', intents: ['other'] }));
  check(out.finish.state === 'human' && out.finish.messages.length === 0 && (out.finish.tags_add ?? []).includes('auto_reply'), `5 eXtra: the team, nothing sent, tagged «رد آلي» (${out.finish.state} ${out.finish.messages.length})`);
  out = await run(extra, { state: 'human' }, U({ language: 'en' }));
  check(out.finish.messages.length === 0, '5 eXtra again → nothing (the loop is over)');
  // an interactive message the same as one we sent since the guest's last message is dropped
  const prev = 'اختر من فضلك';
  const eng = read('supabase/functions/_shared/hub/engine.ts');
  check(eng.includes("m.kind === 'text' ? !recentUs.includes(normDates(m.body)) : !(m.body && (recentUs.includes(normDates(m.body)) || block.includes(normDates(m.body))))") && !!prev, '5 interactive messages are deduplicated too');
}

// ── 6 · «عندي حجز» (bc369395) ──
{
  check(turnFlags(['عندي حجز عندكم']).has_booking && turnFlags(['I already have a reservation and I will arrive after midnight']).has_booking, '6 «عندي حجز» / "I already have a reservation" read');
  const own = [{ ref: 'AR-20991231-QAQA', status: 'confirmed', branch: 'airport-road', check_in: '2026-12-08', check_out: '2026-12-10' }];
  let out = await run('عندي حجز عندكم', { bookings: own }, U({ kind: 'booking', intents: ['stay_booking'] }));
  check(bodies(out).includes('وجدنا حجزك رقم AR-20991231-QAQA') && !out.finish.draft, `6 the booking on the number → its reference and dates, no stay questions (${bodies(out).slice(0, 80)})`);
  out = await run('عندي حجز عندكم', {}, U({ kind: 'booking', intents: ['stay_booking'] }));
  check(bodies(out).includes('لم نجد حجزًا قادمًا') && out.finish.state !== 'human', '6 none on the number → asked for its reference');
  out = await run('رقم الحجز 123456 باسم ضيف تجربة', { history: [{ author: 'us', body: fixed('booking_not_found', 'ar') }] }, U({ intents: ['booking_status'], kind: 'hotel_question' }));
  check(out.finish.state === 'human' && out.finish.reason === 'booking_lookup', '6 … the reference given → the team checks it');
  out = await run('I already have a reservation and I will arrive after midnight, is that ok?', { bookings: own }, U({ language: 'en', kind: 'hotel_question', intents: ['policy_question'], topics: ['check_in'] }), 'Yes, reception is open around the clock.');
  check(!out.finish.draft && out.finish.messages.length > 0 && !/How many|dates/i.test(bodies(out)), '6 "I already have a reservation…" → answered, never the stay questions');
}

// ── 6b · «عندي حجز» with several upcoming bookings (Ahmed, 7 Dec 2026 — copy.md §4.12 booking_found_many) ──
{
  const many = [
    { ref: 'AR-20991231-QAQB', status: 'confirmed', branch: 'shafa-road', check_in: '2026-12-20', check_out: '2026-12-22' },
    { ref: 'AR-20991231-QAQA', status: 'confirmed', branch: 'airport-road', check_in: '2026-12-08', check_out: '2026-12-10' },
    { ref: 'AR-20991231-QAQC', status: 'request', branch: 'airport-road', check_in: '2026-12-28', check_out: '2026-12-30' },
  ];
  let out = await run('عندي حجز عندكم', { bookings: many }, U({ kind: 'booking', intents: ['stay_booking'] }));
  const b = bodies(out);
  const lines = b.split('\n');
  check(b.startsWith('وجدنا على رقم جوالك أكثر من حجز قادم. أقربها حجزك رقم AR-20991231-QAQA في ') && b.includes('والحجوزات الأخرى:') && b.trim().endsWith('عن أي حجز تسأل؟'),
    `3 several bookings → the nearest arrival first, in Ahmed's wording (${b.slice(0, 120)})`);
  const other = (ref) => lines.find((l) => l.includes(ref)) ?? '';
  check(/^• رقم AR-20991231-QAQB في .+، من .+ إلى .+/.test(other('AR-20991231-QAQB')) && /^• رقم AR-20991231-QAQC في .+، من .+ إلى .+/.test(other('AR-20991231-QAQC')),
    `3 … each other booking on its own line with its ref, branch and dates (${lines.slice(1).join(' | ').slice(0, 200)})`);
  check(!out.finish.draft && out.finish.state !== 'human', '3 … no stay questions, no hand-off');
  const H = [{ author: 'guest', body: 'عندي حجز عندكم' }, { author: 'us', body: b }];
  // the reply matched to one booking — a ref (whole or its last part), a branch, dates
  const pick = async (text, u, ref) => {
    const o = await run(text, { bookings: many, history: H }, u);
    check(bodies(o).startsWith(`وجدنا حجزك رقم ${ref} `) && o.finish.state !== 'human', `3 «${text}» → that booking (${bodies(o).slice(0, 70)})`);
  };
  await pick('AR-20991231-QAQC', U({ booking_ref: 'AR-20991231-QAQC' }), 'AR-20991231-QAQC');
  await pick('الحجز اللي رقمه QAQB', U(), 'AR-20991231-QAQB');
  await pick('حجز طريق الشفا', U({ branch: 'shafa-road' }), 'AR-20991231-QAQB');
  await pick('اللي يوم 28 ديسمبر', U({ check_in: '2026-12-28', dates_text: '28 ديسمبر' }), 'AR-20991231-QAQC');
  // not singled out → reception
  for (const [text, u] of [['حجز طريق المطار', U({ branch: 'airport-road' })], ['الحجز الثاني', U()], ['متى الدخول؟', U({ intents: ['policy_question'], topics: ['checkin_checkout'] })]]) {
    const o = await run(text, { bookings: many, history: H }, u);
    check(o.finish.state === 'human' && o.finish.reason === 'booking_lookup', `3 «${text}» does not single one out → reception (${o.finish.reason})`);
  }
  // a question about the booking picked → answered on that booking's branch
  const q = await run('حجز الشفا، متى الدخول؟', { bookings: many, history: H }, U({ branch: 'shafa-road', intents: ['policy_question'], topics: ['checkin_checkout'] }), 'يمكنك تسجيل الدخول في موعد الدخول المعتاد.');
  check(q.finish.state !== 'human' && bodies(q).includes('الدخول'), `3 a question with the booking named → answered (${q.finish.state} ${q.finish.reason} ${JSON.stringify(q.finish.decision?.transitions)} ${bodies(q).slice(0, 90)})`);
  // never silent (Ahmed's step 5): a question about the own booking whose reply the guard refuses twice → the team
  for (const bk of [[many[1]], many]) {
    const o = await run('حجز المطار، متى الدخول؟', { bookings: bk, history: bk.length > 1 ? H : [] }, U({ branch: 'airport-road', check_in: '2026-12-08', intents: ['policy_question'], topics: ['checkin_checkout'] }), 'الدخول من الساعة 3:00 عصرًا.');
    check(o.finish.messages.length > 0 && o.finish.state === 'human', `5 an own-booking answer the guard refuses → the team with its notice, never silent (${bk.length} · ${o.finish.state} · ${o.finish.messages.length})`);
  }
  // the pure rule
  check(pickBooking(['qaqa'], many, null, TODAY) === 'AR-20991231-QAQA' && pickBooking(['الحجز'], many, null, TODAY) === null && pickBooking(['الشفا'], many, null, TODAY) === 'AR-20991231-QAQB'
    && pickBooking(['المطار'], many, { check_in: '2026-12-09' }, TODAY) === 'AR-20991231-QAQA', '3 pickBooking: a ref part, a branch, a branch with a date inside the stay; nothing → null');
  // one booking → booking_found as before
  out = await run('عندي حجز عندكم', { bookings: [many[1]] }, U({ kind: 'booking', intents: ['stay_booking'] }));
  check(bodies(out).startsWith('وجدنا حجزك رقم AR-20991231-QAQA'), '3 one upcoming booking → booking_found as before');
}

// ── 7 · the ads prefill (9ae47a4c): «يبدأ من» and the dates in one message ──
{
  check(adsPrefill(['مرحبًا، أبغى أعرف الأسعار والتوفر في أرمادا ريزيدنس طريق المطار']) && adsPrefill(['أبغى أعرف الأسعار والتوفر في أرمادا ريزيدنس – طريق الشفا']) && adsPrefill(['Hi, I\'d like to know the prices and availability at Armada Residence Airport Road']), '7 the prefill with the branch name after «أرمادا ريزيدنس» is the prefill too');
  check(adsPrefill(['أبغى أعرف الأسعار والتوفر في أرمادا ريزيدنس']) && adsPrefill(["I'd like to know the prices and availability at Armada Residence"]), '7 the prefill read in both languages');
  const d = dec('new', guest(U({ kind: 'booking', intents: ['availability'], topics: ['availability'] }), { flags: turnFlags(['أبغى أعرف الأسعار والتوفر في أرمادا ريزيدنس']) }));
  check(d.actions.some((a) => a.type === 'price_from'), `7 the prefill → «يبدأ من» per room type with the dates question (${d.actions.map((a) => a.type)})`);
}

// ── 8 · media (0b1021cc): asked once to write it; a voice note stays with the team ──
{
  let out = await run('', { kind: 'video' }, U());
  check(bodies(out) === fixed('media_ask_text', 'ar') && out.finish.state !== 'human', '8 a video → asked once to write the request');
  // 1 Jan 2027 (Ahmed): a file is read, or goes to the team — never «write it as text»
  out = await run('', { kind: 'document' }, U());
  check(bodies(out) === fixed('media', 'ar') && out.finish.state === 'human', `8 a file → the team with the media notice (${bodies(out)})`);
  out = await run('', { kind: 'document', history: [{ author: 'us', body: fixed('media_ask_text', 'ar') }] }, U());
  check(out.finish.state === 'human' && out.finish.reason === 'media', '8 a document again → the team');
  out = await run('', { kind: 'audio' }, U());
  check(out.finish.state === 'human', '8 a voice note → the team (staff listen)');
}

// ── 9 · the reply's language (f9adb857) ──
{
  check(scriptLang(['Assalamualikum']) === 'en' && scriptLang(['السلام عليكم']) === 'ar' && scriptLang(['ok']) === null && scriptLang(['https://armadaresidence.com/x']) === null, '9 the script of the latest words decides');
  const out = await run('Assalamualikum, do you have rooms?', {}, U({ language: 'ar', kind: 'small_talk', intents: ['greeting'] }), 'Hello, how can we help you?');
  check(out.finish.language === 'en', `9 «Assalamualikum…» → English even when the model reads Arabic (${out.finish.language})`);
}

// ── 10 · never two different promises of who follows up (ec38c6c4) ──
{
  const g = guard('سيتابع معك الاستقبال لإكمال الحجز.', { text: '', cancellation_sentence: '' }, { language: 'ar', max_chars: 600, forbidden: [] });
  check(!g.ok && g.reasons.includes('non_answer'), '10 «سيتابع معك الاستقبال» in an answer → refused (the code\'s notice says who follows up)');
  const ok = guard('سيكمل معك أحد أفراد فريقنا هنا.', { text: '', cancellation_sentence: '' }, { language: 'ar', max_chars: 600, forbidden: [], handoff_ok: true });
  check(!ok.reasons.includes('non_answer'), '10 … the hand-off acknowledgement itself may say it');
  check(!guard('Our team will get back to you shortly.', { text: '', cancellation_sentence: '' }, { language: 'en', max_chars: 600, forbidden: [] }).ok, '10 English too');
}

// ── a · fit_extra_bed only for a type whose extra_beds_max > 0 (content/rooms.json; the dashboard holds the same) ──
{
  const rooms = JSON.parse(read('content/rooms.json'));
  const list = Array.isArray(rooms) ? rooms : rooms.rooms;
  const king = list.find((r) => r.branch === 'airport-road' && r.slug === 'king-room');
  check(king && king.extra_beds_max === 0, 'a content/rooms.json: the Airport Road king room takes no extra bed');
  const eng = read('supabase/functions/_shared/hub/engine.ts');
  check(/types\.filter\(\(r\) => r\.extra_beds_max > 0 && r\.capacity \+ 1 >= n\)/.test(eng), 'a the engine offers a bed only on a type with extra_beds_max > 0');
  // every branch: five adults → the offered type is one with a bed
  for (const b of ['airport-road', 'shafa-road']) {
    const types = list.filter((r) => r.branch === b);
    const withBed = types.filter((r) => r.extra_beds_max > 0 && r.capacity + 1 >= 5);
    check(withBed.length > 0 && withBed.every((r) => r.extra_beds_max > 0), `a ${b}: five adults → only types with a bed (${withBed.map((r) => r.slug)})`);
  }
}

// ── c · the breakfast choice typed as its button's label ──
{
  const D = { kind: 'stay', fields: { branch: 'airport-road', check_in: '2026-12-10', check_out: '2026-12-12', adults: 2 } };
  for (const [t, id] of [['مع الإفطار', 'hubb:with'], ['مع الافطار', 'hubb:with'], ['مع فطور', 'hubb:with'], ['بالإفطار', 'hubb:with'], ['With breakfast', 'hubb:with'], ['with breakfast.', 'hubb:with'],
    ['بدون إفطار', 'hubb:without'], ['بدون الإفطار', 'hubb:without'], ['بدون فطور', 'hubb:without'], ['بلا إفطار', 'hubb:without'], ['Without breakfast', 'hubb:without'], ['no breakfast', 'hubb:without']])
    check(breakfastButtonForText([t], D, 'quoted') === id, `c «${t}» → ${id}`);
  check(breakfastButtonForText(['كم سعر الإفطار؟'], D, 'quoted') === null && breakfastButtonForText(['مع الإفطار'], { ...D, fields: { ...D.fields, breakfast: 'with' } }, 'quoted') === null,
    'c a question about breakfast, or breakfast already chosen → left to the understanding');
  // the plans flow: every plan button's label (the dashboard's names) and «بدون وجبات» typed → that plan
  const P = { kind: 'stay', fields: { ...D.fields, _plans: ['bed_and_breakfast', 'half_board', 'full_board', 'lunch_only', 'dinner_only'].map((c) => ({ c })) } };
  for (const [t, id] of [['شامل الإفطار', 'hubm:bed_and_breakfast'], ['نصف إقامة', 'hubm:half_board'], ['إقامة كاملة', 'hubm:full_board'], ['الغداء فقط', 'hubm:lunch_only'], ['العشاء فقط', 'hubm:dinner_only'],
    ['بدون وجبات', 'hubm:none'], ['Breakfast included', 'hubm:bed_and_breakfast'], ['Half board', 'hubm:half_board'], ['Full board', 'hubm:full_board'], ['Lunch only', 'hubm:lunch_only'], ['Dinner only', 'hubm:dinner_only'], [fixed('meals_none_button', 'en'), 'hubm:none']])
    check(planButtonForText([t], P, 'quoted') === id, `c plans: «${t}» → ${id}`);
  // end to end: the tap and the typed label set breakfast by code (T53), no model call needed for it
  const base = { state: 'quoted', draft: { id: 'd1', version: 1, ...D } };
  for (const [msg, want] of [[{ id: 'm1', kind: 'button', body: 'مع الإفطار', payload: { button_id: 'hubb:with' } }, 'with'], [{ id: 'm1', kind: 'text', body: 'بدون إفطار', payload: {} }, 'without']]) {
    const c = claim('x', base);
    c.messages = [msg];
    let calls = 0;
    const m = model(U());
    const o = await runTurn(c, deps(async (q) => { if (q.layer === 'understand') calls++; return m(q); }));
    check(o.finish.decision.transitions.includes('T53') && (o.finish.draft?.fields?.breakfast ?? o.finish.draft_patch?.fields?.breakfast) === want && calls === 0,
      `c «${msg.body}» → breakfast ${want} by code, the model not asked (${o.finish.decision.transitions} · ${calls})`);
  }
}

// ── 11 · the breakfast card (4cc8e162) and the copy ──
{
  const mig = read('supabase/migrations/20261207400000_guest_hub_review.sql');
  const body = mig.split('\n').filter((l) => !l.startsWith('--')).join('\n');
  check(/where key = 'k-59deaafa6f' and id = '3de59158-2b4c-4fa6-a2e7-acb3941926e5'/.test(body) && body.includes("and text_ar = 'يُقدَّم الإفطار لدينا في الطابق السفلي، وهو مجاني.'"), '11 the card updated by key, id and its old text only');
  const after = body.slice(body.indexOf('set title_ar'));
  check(!/مجان|free/i.test(after.slice(0, after.indexOf('where key'))) && /مدفوع/.test(after) && /لغير النزلاء/.test(after), '11 the new text: paid, the same price for visitors, nothing free');
  check(!/\d+\s*(?:ريال|SAR)/.test(body), '11 no amount typed (Settings has the prices)');
  check(!/^\s*(update|delete)\b(?![\s\S]*?\bwhere\b)/im.test(body), '11 every UPDATE carries a WHERE');
  const md = read('docs/guest-hub/copy.md');
  const s412 = md.slice(md.indexOf('**4.12 From the conversation review'), md.indexOf('## 5. Notices'));
  check(/\*\*Approved by Ahmed, 7 Dec 2026 in chat\*\*/.test(s412) && !/\*\*Awaiting approval\*\*/.test(s412), '11 copy.md §4.12 recorded as approved by Ahmed, 7 Dec 2026 in chat');
  const APPROVED = {
    stays_split: 'في طلبك أكثر من إقامة، وسنحجز كل إقامة على حدة. نبدأ بالإقامة الأولى: من {check_in} إلى {check_out} ({nights_text}).',
    fit_extra_bed: 'الخيار المناسب لعدد الضيوف في حجزك: {rooms} مع سرير إضافي برسوم إضافية، ويؤكد فريق الاستقبال توفّر السرير الإضافي.',
    two_rooms: 'عدد الضيوف في حجزك يحتاج إلى أكثر من غرفة، والخيار المناسب لك: {rooms}.',
    ask_again_departure: 'ما تاريخ مغادرتك؟ اكتب اليوم والشهر، أو عدد الليالي، مثل: 3 ليالٍ.',
    ask_again_adults: 'كم عدد البالغين في الحجز؟ اكتب الرقم فقط، مثل: 2.',
    ask_again_breakfast: 'اختر من فضلك أحد الأزرار في الرسالة السابقة، أو اكتب اسم الخيار كما يظهر على الزر.',
    media_ask_text: 'وصلنا ما أرسلته، لكن لا يمكننا فتحه هنا. اكتب لنا طلبك في رسالة نصية لنساعدك مباشرة.',
    booking_not_found: 'لم نجد حجزًا قادمًا مسجّلًا على رقم جوالك. إذا كان الحجز مسجّلًا برقم جوال آخر أو تمّ عبر أحد مواقع الحجز، اكتب لنا رقم الحجز واسم صاحبه لنتحقق منه.',
  };
  const GEN = JSON.parse(read('supabase/functions/_shared/hub/text.generated.json'));
  const find = (o, k) => { if (o && typeof o === 'object') { if (o[k]) return o[k]; for (const x of Object.values(o)) { const r = find(x, k); if (r) return r; } } return null; };
  for (const [k, ar] of Object.entries(APPROVED)) check(find(GEN, k)?.ar === ar, `11 ${k} = Ahmed's wording word for word`);
  check(find(GEN, 'booking_found_many')?.ar === 'وجدنا على رقم جوالك أكثر من حجز قادم. أقربها حجزك رقم {ref} في {branch_name}، من {check_in} إلى {check_out}، والحجوزات الأخرى: {others}. عن أي حجز تسأل؟'
    && !/4\.12a Pending approval/.test(md), "3 booking_found_many = Ahmed's wording word for word, shipped (no pending block left)");
  const card = read('supabase/migrations/20261207500000_guest_hub_breakfast_card.sql').split('\n').filter((l) => !l.startsWith('--')).join('\n');
  check(/where key = 'k-59deaafa6f' and id = '3de59158-2b4c-4fa6-a2e7-acb3941926e5'/.test(card) && card.includes("and text_ar = 'يُقدَّم الإفطار في الطابق السفلي، وهو مدفوع بأسعار الإفطار المعتمدة، والسعر نفسه للنزلاء ولغير النزلاء.'"),
    '3 the card replaced by key, id and its current text only');
  const pricing = JSON.parse(read('content/pricing.json'));
  const AHMED = 'يُقدَّم بوفيه الإفطار يوميًا من 7:00 إلى 10:30 صباحًا في الطابق السفلي، وهو اختياري برسوم للشخص، والسعر نفسه للنزلاء ولغير النزلاء، وللأطفال أسعار مخفّضة حسب العمر.';
  check(card.split(`'${AHMED}'`).length === 3 && card.includes(`من ${pricing.breakfast.hours_ar.replace(/^من /, '')}`),
    "1 the card = Ahmed's text word for word (the column and live), the hours of pricing.json");
  check(!/سنوات|سنة|\d+\s*(?:ريال|SAR)|years|SAR/.test(card.replace(/7:00|10:30|2026-12-07|7 ديسمبر 2026|20261207/g, '')),
    '1 the card types no age and no amount (the Settings are the source)');
  const short = /learn_short = '([^']*)'/.exec(card)?.[1] ?? '';
  check(short.length > 0 && [...short].length <= 80, `1 the card's learn_short fits its 80-character check (${[...short].length})`);
  check(!/يمكنكم|تواصلوا|اكتبوا|لديكم/.test(s412.replace(/«عندي حجز»/g, '')), '11 §4.12 addresses the guest in the singular');
  for (const k of ['stays_split', 'stay_next', 'fit_extra_bed', 'two_rooms', 'ask_again_dates', 'ask_again_departure', 'ask_again_adults', 'ask_again_ages', 'ask_again_breakfast', 'ask_again_branch', 'ask_again_name', 'media_ask_text', 'booking_found', 'booking_not_found']) {
    const V = { check_in: 'x', check_out: 'y', nights_text: 'z', rooms: 'r', ref: 'AR-20991231-QAQA', branch_name: 'b', example_from: 'x', example_to: 'y' };
    check(!!fixed(k, 'ar', V) && !!fixed(k, 'en', V) && !/\d+\s*ريال/.test(fixed(k, 'ar', V)), `11 ${k} in both languages, no amount`);
  }
}

// ── 12 · the Umrah family (ab46b412, Ahmed 7 Dec 2026): 2 adults, children 4 and 5, 1 room, 1 night, Airport Road, «عمره ونرجع»
//        — filed as «طلب مجموعة» to sales; the prefill got no «يبدأ من»; the arrival asked 3 times; «اليوم الثاني» stored as today ──
{
  const PREFILL = 'مرحبًا، أبغى أعرف الأسعار والتوفر في أرمادا ريزيدنس طريق المطار';
  // the prefill: «يبدأ من» with the dates question
  const d0 = dec('new', guest(U({ kind: 'booking', intents: ['availability'], topics: ['availability'], branch: 'airport-road' }), { flags: turnFlags([PREFILL]) }));
  check(d0.actions.some((a) => a.type === 'price_from'), `12 the prefill (with the branch) → «يبدأ من» and the dates (${d0.actions.map((a) => a.type)})`);
  // Umrah as the trip's purpose is never an organisation, never b2b, never a group
  check(!b2bWords(['عمره ونرجع']) && !b2bWords(['حرمه وزوجه']) && !b2bWords(['اثنين اطفال اربع سنوات خمس سنوات']), '12 «عمره ونرجع», the wife, the children → no b2b words');
  for (const o of ['عمرة', 'رحلة عمرة', 'عمره ونرجع', 'معتمرين', 'زيارة مكة', 'Umrah trip', 'pilgrimage to Makkah']) check(!realOrg(o), `12 «${o}» (the trip's purpose) is no organisation`);
  for (const o of ['مكتب الهدى للعمرة', 'حملة النور للعمرة', 'شركة رحلات العمرة', 'Al Huda Umrah office', 'an Umrah agency']) check(realOrg(o), `12 «${o}» is an Umrah office`);
  const fam = { kind: 'booking', intents: ['availability'], topics: ['umrah', 'groups_corporate', 'availability'], branch: 'airport-road', adults: 2, children: 2, child_ages: [4, 5], rooms_count: 1, nights: 1 };
  for (const org of [null, 'عمرة', 'رحلة عمرة', 'معتمرين']) {
    const d = dec('inquiry', guest(U({ ...fam, organisation: org, intents: ['availability', 'group_request'] }), { flags: turnFlags(['عمره ونرجع']) }));
    check(!d.actions.some((a) => a.type === 'partner' || a.type === 'group' || (a.type === 'handoff' && /group|sales/.test(String(a.reason)))) && d.draft?.kind !== 'group',
      `12 a family on an Umrah trip (organisation ${org}) → never a group or sales (${d.actions.map((a) => `${a.type}:${a.reason ?? ''}`)})`);
  }
  // fewer than 5 rooms is never sales by itself; the rooms count, the headcount and the trip never route to sales
  for (const f of [{ rooms_count: 1, _umrah: true }, { rooms_count: 4, _umrah: true }, { rooms_count: 1, organisation: 'رحلة عمرة' }, { rooms_count: 2, organisation: 'العائلة' }])
    check(groupRoute('group', f, 5) === 'reception', `12 ${JSON.stringify(f)} → reception, never sales`);
  // «اليوم الثاني» = the next day (relative, confirmed with the guest); «يوم واحد» = one night
  const r2 = resolveStay({ dates_text: 'ايوه من تاريخ وصولي غرفه واحده بس اذا اليوم الثاني بس', nights: 1 }, TODAY);
  check(r2.check_in === '2026-12-08' && r2.check_out === '2026-12-09' && r2.relative === true, `12 «اذا اليوم الثاني بس» → arrival 8 Dec (tomorrow), confirmed — never today (${JSON.stringify(r2)})`);
  for (const t of ['ثاني يوم', 'اليوم اللي بعده', 'the next day']) check(resolveStay({ dates_text: t, nights: 1 }, TODAY).check_in === '2026-12-08', `12 «${t}» → tomorrow`);
  check(resolveStay({ dates_text: 'اليوم', nights: 1 }, TODAY).check_in === TODAY, '12 «اليوم» alone stays today');
  // end to end through the engine: the last message with the earlier ones in the history → the stay confirmed, no sales, no partner
  const HIST = [
    { author: 'guest', body: PREFILL }, { author: 'us', body: 'لنعرض لك الأسعار والتوفر لإقامتك، ما تاريخ وصولك وتاريخ مغادرتك؟' },
    { author: 'guest', body: 'اثنين اطفال اربع سنوات خمس سنوات' }, { author: 'guest', body: 'حرمه وزوجه' }, { author: 'guest', body: 'عمره ونرجع' },
    { author: 'us', body: 'ما تاريخ وصولك وتاريخ مغادرتك؟' }, { author: 'guest', body: 'يوم واحد بس' }, { author: 'us', body: 'ما تاريخ وصولك؟' },
    { author: 'guest', body: 'غرفه واحده بس' }, { author: 'us', body: 'ما تاريخ وصولك؟' },
  ];
  const last = 'ايوه من تاريخ وصولي غرفه واحده بس اذا اليوم الثاني بس';
  const out = await run(last, { history: HIST },
    U({ ...fam, organisation: 'عمرة', intents: ['availability', 'group_request'], dates_text: last, arrival_text: 'اليوم الثاني' }));
  const txt = bodies(out);
  check(!out.finish.partner && !/المبيعات|sales@|2288/.test(txt) && out.finish.draft?.kind !== 'group', `12 end to end: no «طلب مجموعة», no sales (${txt.slice(0, 160)})`);
  check(!/^\s*ما تاريخ وصولك/.test(txt) && (out.finish.draft?.fields?.check_in ?? '2026-12-08') !== TODAY, `12 end to end: the arrival is not asked a fourth time, never stored as today (${JSON.stringify(out.finish.draft?.fields ?? {}).slice(0, 160)})`);
}

// no guest phone number in this check
check(!/\+9\d{8,}/.test(read('scripts/hub-review7-check.mjs').replace(/\+966536622277|\+966536663030/g, '')), 'no guest phone number in this file');

if (fails.length) {
  for (const f of fails) console.error(`✗ ${f}`);
  console.error(`hub-review7-check: ${fails.length} of ${n} failed`);
  process.exit(1);
}
console.log(`hub-review7-check: ${n} checks passed`);
