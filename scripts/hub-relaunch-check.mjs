// Guest Hub — the fixes before relaunching the WhatsApp ads (Ahmed's decisions of 16 Dec 2026; DECISIONS.md 2026-12-16
// «WhatsApp ads relaunch: the five fixes»), offline (FAST_CHECKS):
//   1. an ad conversation: the first stay reply that needs the dates is the dates question with its four quick replies and no
//      «يبدأ من» (T56); a later price question without dates: «يبدأ من» + the same question in ONE message; no ad: as before;
//   2. the follow-up after the room cards: every dated card carries price_card; the copy (proposed); the migration's rules
//      (30 minutes, once, the window, never after staff / a hand-off / in a test or record-only conversation, its switch OFF);
//   3. a package conversation with a stay range: the rooms quoted at once (T57) with the package on the stay draft; the room
//      booked → the package to reception (package_handed) with the stay; without a stay range: as before (T47);
//   4. escalation: staff on shift → manager slots → the system admin (alert + email gated by the conversation-alert switch);
//      the email (subject, why, link, no phone); the scheduled «تنبيه التحويل بلا رد» window;
//   5. the ad link by phone: behind hub_ad_attribution (OFF), 7 days, the chat's own bookings untouched; the labels.
//   node scripts/hub-relaunch-check.mjs
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { stripTypeScriptTypes } from 'node:module';
import { decide, adDatesFirst } from '../supabase/functions/_shared/hub/machine.ts';
import { runTurn } from '../supabase/functions/_shared/hub/engine.ts';
import { fixed, COPY } from '../supabase/functions/_shared/hub/copy.ts';
import { hubEscalationAdminMail, longDate } from '../supabase/functions/booking-request/email.ts';
import { emailAllowed } from '../supabase/functions/_shared/hub/conv-alerts.ts';
import { sarText } from '../supabase/functions/booking-request/rules.ts';
import { CONTENT, claimFor, knowledgeFor } from './hub-fixtures-lib.mjs';
import { EMAIL_WINDOW } from './hub-ads-relaunch-migration.mjs';

let n = 0;
const fails = [];
const check = (ok, msg) => {
  n++;
  if (!ok) fails.push(msg);
};
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

// ── stubs (as hub-ads-check) ──
const TODAY = '2026-12-16';
const ROOMS = (branch) => [['twin-room', 'غرفة بسريرين'], ['king-room', 'غرفة بسرير كينج']]
  .map(([key, ar], i) => ({ branch, key, name_ar: ar, name_en: `Room ${i + 1}`, size_m2: 40, bed_ar: 'سرير', bed_en: 'bed', capacity: 2, extra_beds_max: 0, bookable: true, sort: i + 1 }));
const adapter = () => ({
  source: 'fixture', roomTypes: async (b) => ROOMS(b), fromPrice: async () => null, fromPrices: async () => [{ key: 'twin-room', price: 185 }, { key: 'king-room', price: 210 }],
  quote: async () => ({ kind: 'quote', total: 400, base_total: null, instant: true, reason: null, nights: [], offer: null, promo: null }),
  book: async (d) => ({ kind: 'confirmed', ref: d.ref, total: 400, reason: null, booking: { status: 'confirmed', ref: d.ref, id: 'r1' } }),
});
const U = (o = {}) => ({ kind: 'hotel_question', sensitive: null, ack_only: false, intents: ['other'], topics: [], new_topic_hint: null, branch: null, check_in: null, check_out: null,
  nights: null, dates_text: null, dates_calendar: null, room_type: null, breakfast: null, adults: null, children: null, child_ages: null, extra_beds: null, rooms_count: null,
  guest_name: null, booking_ref: null, language: 'ar', complaint: false, confidence: { kind: 0.95, intents: 0.95 }, ...o });
const model = (u) => async (c) => {
  if (c.layer === 'understand' || c.layer === 'tag') return { ok: true, text: JSON.stringify(u ?? U()), input_tokens: 10, output_tokens: 5, latency_ms: 1 };
  if (c.layer === 'compose') return { ok: true, text: JSON.stringify({ reply: 'تفضّل.', used_card_ids: [], unanswered: [] }), input_tokens: 10, output_tokens: 5, latency_ms: 1 };
  return { ok: false, text: '', input_tokens: 0, output_tokens: 0, latency_ms: 1, error: 'other' };
};
const deps = (u) => ({
  model: model(u), knowledge: async (x, t, L, b) => knowledgeFor(x, t, L, b), offers: async () => [], adapter: adapter(), content: CONTENT,
  longDate: (x, L) => longDate(CONTENT, x, L), sarText: (x, L) => sarText(x, L), covers: async () => ({}),
});
function claim(text, o = {}) {
  const c = claimFor({ id: 'relaunch', unit: 'airport-road', language: 'ar', messages: [text] });
  c.unit = { ...c.unit, skills: ['shared_knowledge', 'stay_services', 'room_booking'] };
  c.settings = { ...c.settings, show_prices: true, instant_booking: true, limits: { max_nights: 90, same_day_cutoff: '23:45' }, price_first: o.price_first ?? true, package_followup: true };
  c.today = TODAY;
  c.turn = { ...c.turn, mode: 'live' };
  c.conversation = { ...c.conversation, state: o.state ?? 'inquiry', first_reply: o.first_reply ?? false, window_expires_at: '2099-01-01T00:00:00Z', human_phase: null, ad: o.ad ?? false };
  c.bookings = [];
  c.sent = [];
  c.history = [];
  c.draft = o.draft ?? null;
  c.handoff = null;
  c.departure = null;
  return c;
}
const run = (text, o, u) => runTurn(claim(text, o), deps(u));
const msgs = (out) => out.finish.messages;
const bodies = (out) => msgs(out).map((m) => m.body).join('\n');
const PRICE_U = U({ intents: ['price_question'], topics: ['price'] });
const BUTTONS = JSON.stringify(['hubt:tonight', 'hubt:tomorrow', 'hubt:weekend', 'hubt:other']);

// ── 1. the dates question first in an ad conversation ──
{
  const o = await run('كم سعر الغرفة؟', { ad: true }, PRICE_U);
  const m = msgs(o).find((x) => x.payload?.price_from);
  check(!!m, `1 an ad conversation, a price without dates → the dates question (${bodies(o).slice(0, 120)})`);
  check(m && m.body === fixed('price_from_ask', 'ar'), '1 … the dates question alone (copy.md §4.8), no «يبدأ من» line');
  check(!bodies(o).includes('يبدأ من'), '1 … «يبدأ من» never before the dates question');
  check(m && JSON.stringify(m.payload.buttons.map((b) => b.id)) === BUTTONS && m.payload.list_button === 'اختر الموعد', '1 … the four quick replies of §4.8');
  check(JSON.stringify(o.finish).includes('"_ad_dates_asked":true'), '1 … the draft remembers the dates were asked');
  const stay = await run('أبي أحجز غرفة', { ad: true }, U({ kind: 'booking', intents: ['stay_booking'], topics: ['booking_new'] }));
  const sm = msgs(stay).find((x) => x.payload?.price_from);
  check(!!sm && sm.body === fixed('price_from_ask', 'ar'), `1 an ad conversation, a stay without dates → the same dates question (${bodies(stay).slice(0, 100)})`);
  // a later price question (after the dates question): «يبدأ من» + the same question, ONE message
  const later = await run('طيب كم السعر؟', { ad: true, state: 'collecting', draft: { id: 'd1', kind: 'stay', version: 1, fields: { branch: 'airport-road', _ad_dates_asked: true, _price_asks: 0 } } }, PRICE_U);
  const lm = msgs(later).filter((x) => x.payload?.price_from);
  check(lm.length === 1 && lm[0].body.includes('يبدأ من') && lm[0].body.endsWith(fixed('price_from_ask', 'ar')), `1 a later price question → «يبدأ من» + the dates question in one message (${bodies(later).slice(0, 140)})`);
  check(lm[0] && JSON.stringify(lm[0].payload.buttons.map((b) => b.id)) === BUTTONS, '1 … with the same buttons');
  // no ad: unchanged (price first → the lines + the question)
  const plain = await run('كم سعر الغرفة؟', { ad: false }, PRICE_U);
  const pm = msgs(plain).find((x) => x.payload?.price_from);
  check(pm && pm.body.includes('يبدأ من') && pm.body.endsWith(fixed('price_from_ask', 'ar')), '1 not from an ad → «يبدأ من» + the dates question, as since 27 Nov');
  // the ad prefill (first reply, the ad's own text) counts as an ad conversation too
  const prefill = await run('أبغى أعرف الأسعار والتوفر', { first_reply: true }, PRICE_U);
  const pf = msgs(prefill).find((x) => x.payload?.price_from);
  check(!!pf && pf.body.endsWith(fixed('price_from_ask', 'ar')) && !bodies(prefill).includes('يبدأ من'), `1 the ad prefill on the first reply → (the greeting and) the dates question, no «يبدأ من» first (${bodies(prefill).slice(0, 100)})`);
  // the pure rule
  const CTX = { ad: true };
  check(adDatesFirst({}, { branch: 'airport-road' }, ['dates'], CTX)?.type === 'price_from', '1 adDatesFirst: ad + dates missing → the question');
  check(adDatesFirst({}, { branch: 'airport-road' }, ['dates'], { ad: false }) === null, '1 adDatesFirst: not an ad → null');
  check(adDatesFirst({ _ad_dates_asked: true }, { branch: 'airport-road' }, ['dates'], CTX) === null, '1 adDatesFirst: once');
  check(adDatesFirst({ _from_sent: true }, { branch: 'airport-road' }, ['dates'], CTX) === null, '1 adDatesFirst: not after «يبدأ من» was sent');
  check(adDatesFirst({}, { branch: 'airport-road' }, ['adults'], CTX) === null, '1 adDatesFirst: only when the dates are missing');
  check(adDatesFirst({}, { branch: null }, ['dates'], CTX) === null, '1 adDatesFirst: no branch → the normal flow asks it');
  check(adDatesFirst({}, { branch: 'airport-road' }, ['dates'], CTX)?.lines === false, '1 adDatesFirst: without the lines');
}

// ── 2. the follow-up after the room cards ──
{
  const ENG = read('supabase/functions/_shared/hub/engine.ts');
  // 16 Dec 2026 (multi-room): the cards go through cardOf (one room → cardBody, N rooms → cardBodyMulti)
  const cards = [...ENG.matchAll(/push\(cardOf\(/g)].length;
  const flagged = [...ENG.matchAll(/price_card: true/g)].length;
  check(flagged >= 4 && flagged === cards && flagged === [...ENG.matchAll(/push\(cardOf\([^)]*\)[\s\S]{0,400}?price_card: true/g)].length, `2 every dated room card carries price_card (${flagged} of ${cards} card pushes)`);
  check(!!COPY.cards_followup?.ar && !!COPY.cards_followup?.en, '2 the follow-up text in both languages (copy.md §4.14)');
  check(!/\d/.test(COPY.cards_followup.ar + COPY.cards_followup.en), '2 … no number, no price');
  check(read('docs/guest-hub/copy.md').includes('approved by Ahmed, 16 Dec 2026 in chat') && COPY.cards_followup.en.endsWith('any questions.'), '2 … recorded as approved by Ahmed (16 Dec 2026), English «questions»');
  const AG = read('supabase/functions/hub-agent/index.ts');
  check(/cards: inAll\('cards_followup'\)/.test(AG) && /ALL_LANGS\.map\(\(l\) => \[l, fixed\(k, l\)\]\)/.test(AG) && /package: pkg/.test(AG), '2 hub-agent hands both texts to the claim');
}

// ── 3. a package conversation with a stay range ──
{
  const CTX = (o = {}) => ({ unit_kind: 'branch', unit_branch: 'airport-road', skills: ['shared_knowledge', 'stay_services', 'room_booking'], show_prices: true, window_open: true,
    failed_understandings: 0, failed_max: 2, out_of_scope: 0, out_of_scope_max: 3, group_min_rooms: 5, licences: { offers: 'auto', price: 'auto' }, always_handoff: ['complaint'], bookings: [],
    first_reply: false, today: TODAY, ...o });
  const PU = (o = {}) => U({ kind: 'booking', intents: ['package_order'], topics: ['offers'], package: 'الذهبية', ...o });
  const dec = (u, draft = null, ctx = {}, ev = {}) => decide({ state: 'collecting', event: { type: 'guest', understanding: u, kind: 'text', ...ev }, draft, ctx: CTX(ctx) });
  const before = dec(PU({ check_in: '2026-12-20' }));
  check(before.transitions.includes('T47') && !before.transitions.includes('T57'), `3 one date only (the occasion) → asked as before (T47) (${before.transitions})`);
  const d = dec(PU({ check_in: '2026-12-20', check_out: '2026-12-22' }));
  check(d.transitions.includes('T57'), `3 a stay range → T57 (${d.transitions})`);
  check(d.draft_patch?.kind === 'stay' && typeof d.draft_patch.fields.package_request === 'string' && d.draft_patch.fields.package_request.includes('الذهبية'), '3 … the stay draft carries the package');
  check(d.draft_patch.fields.check_in === '2026-12-20' && d.draft_patch.fields.check_out === '2026-12-22', '3 … the stay dates kept');
  check(!d.actions.some((a) => a.type === 'package_ask'), '3 … never asked again whether they have a room booking');
  const nights = dec(PU({ check_in: '2026-12-20', nights: 2 }));
  check(nights.transitions.includes('T57'), '3 an arrival and the nights → T57');
  const own = dec(PU({ check_in: '2026-12-20', check_out: '2026-12-22', has_room_booking: true }));
  check(!own.transitions.includes('T57'), '3 the guest already has a booking → the package flow as before');
  const noSkill = dec(PU({ check_in: '2026-12-20', check_out: '2026-12-22' }), null, { skills: ['shared_knowledge'] });
  check(!noSkill.transitions.includes('T57'), '3 no room booking skill → as before');
  // the room booked → the package goes to reception with the stay
  const stayDraft = { id: 'd1', kind: 'stay', version: 2, fields: { branch: 'airport-road', check_in: '2026-12-20', check_out: '2026-12-22', room_type: 'king-room', package_request: 'الذهبية — 2026-12-20' } };
  const booked = decide({ state: 'confirming', event: { type: 'book_result', result: 'confirmed' }, draft: stayDraft, ctx: CTX() });
  check(booked.next === 'human' && booked.reason === 'package_order', `3 the room booked → with the team for the package (${booked.next}/${booked.reason})`);
  check(booked.actions[0]?.type === 'fixed' && booked.actions[0].key === 'result_confirmed', '3 … the booking confirmed first');
  const h = booked.actions.find((a) => a.type === 'handoff');
  check(h && h.notice === 'package_handed' && h.note?.slots?.package_request && h.note.slots.check_in === '2026-12-20' && h.note.slots.has_room_booking === true, '3 … then package_handed with the package and the stay');
  const plainBooked = decide({ state: 'confirming', event: { type: 'book_result', result: 'confirmed' }, draft: { ...stayDraft, fields: { ...stayDraft.fields, package_request: undefined } }, ctx: CTX() });
  check(plainBooked.next === 'booked', '3 a booking without a package → booked, as before');
}

// ── 4. escalation, the admin email and the email window ──
{
  // 26 Dec 2026: ONE email with every conversation still waiting
  const esc = (id, branch, min, o = {}) => ({ conversation_id: id, branch, unit_name: '', topic: null, reason: 'human_request', why: ['no_other_staff_on_shift', 'manager_already_alerted'], waiting_min: min, ...o });
  const m = hubEscalationAdminMail(CONTENT, { at: '2026-12-26T15:39:00Z', items: [esc('c-1', 'shafa-road', 35), esc('c-2', 'airport-road', 130, { topic: 'حالة الحجز' }), esc('c-1', 'shafa-road', 95), esc('c-3', 'airport-road', 12, { reason: 'zz_unknown' })] });
  check(m.subject === '3 محادثات بانتظار الرد — تصعيد لم يجد أحدًا من الفريق — AR-HUB-20261226', `4 the subject: the count and AR-HUB- (${m.subject})`);
  const order = ['1. طريق المطار — منذ ساعتين', '2. طريق الشفا — منذ ساعة واحدة', '3. طريق المطار — منذ 12 دقيقة'].map((t) => m.text.indexOf(t));
  check(order.every((x) => x > 0) && order[0] < order[1] && order[1] < order[2] && !m.text.includes('4. '), '4 … each conversation once, its branch and wait, the longest first');
  check(['c-1', 'c-2', 'c-3'].every((id) => m.text.split(`/inbox?c=${id}`).length === 2 && m.html.split(`/inbox?c=${id}"`).length === 2), '4 … each with its own link, in the text and the HTML');
  check(m.text.includes('الموضوع: حالة الحجز') && m.text.includes('الموضوع: طلب التحدث مع موظف') && m.text.includes('الموضوع: غير محدد'), '4 … the topic: the conversation labels, else the reason, else «غير محدد»');
  check(m.text.split('لا يوجد موظف آخر في الوردية').length === 2 && m.text.includes('مدير الاستقبال وصله التنبيه من قبل') && m.text.includes('«الفريق والتقارير»'), '4 … why nobody else, once, and where to add staff');
  check(hubEscalationAdminMail(CONTENT, { at: '2026-12-26T21:30:00Z', items: [esc('c-1', 'shafa-road', 11)] }).subject.startsWith('محادثة واحدة بانتظار الرد — ') && hubEscalationAdminMail(CONTENT, { at: '2026-12-26T21:30:00Z', items: [esc('c-1', 'shafa-road', 11), esc('c-2', 'shafa-road', 11)] }).subject === 'محادثتان بانتظار الرد — تصعيد لم يجد أحدًا من الفريق — AR-HUB-20261227', '4 … one and two conversations; Riyadh\'s day');
  check(!/\+?9665\d{8}|05\d{8}/.test(m.subject + m.text), '4 … no phone');
  const AG = read('supabase/functions/hub-agent/index.ts');
  const fn = AG.slice(AG.indexOf('async function escalationAdmin'), AG.indexOf('/** the budget and API-credit alerts'));
  check(/emailAllowed\(await convAlertEmailsOn/.test(fn), '4 hub-agent reads the conversation-alert switch right before each send');
  check(/await escalationAdmin\(\)/.test(AG), '4 the sweep sends it');
  // the real function on stubs: no request leaves
  const run = async ({ on = true, ok = true, content = CONTENT, items = [{ id: 'a1', ...esc('c-1', 'shafa-road', 35) }, { id: 'a2', ...esc('c-2', 'airport-road', 12) }] } = {}) => {
    const log = { mails: [], rpcs: [] };
    const body = stripTypeScriptTypes(fn.slice(0, fn.lastIndexOf('\n}\n') + 2)).replace('async function escalationAdmin', 'return async function escalationAdmin');
    const f = new Function('rpc', 'mail', 'emailAllowed', 'convAlertEmailsOn', 'url', 'serviceKey', 'hubEscalationAdminMail', 'content', 'console', body)(
      async (name, args) => { log.rpcs.push([name, args]); return name === 'hub_escalation_admin_claim' ? { items, recipients: ['admin@x.invalid'], email_on: true } : 2; },
      async (to, mm) => { log.mails.push([to, mm]); return ok; },
      emailAllowed, async () => on, () => 'https://x.invalid', () => 'svc', hubEscalationAdminMail, content, { log() {}, error() {} });
    await f();
    return log;
  };
  const sent = await run();
  check(sent.mails.length === 1 && sent.mails[0][0].join() === 'admin@x.invalid' && sent.mails[0][1].text.includes('c=c-1') && sent.mails[0][1].text.includes('c=c-2') && sent.rpcs.length === 1, '4 two escalations → ONE email with both');
  const refused = await run({ ok: false });
  check(refused.rpcs[1]?.[0] === 'hub_escalation_admin_release' && refused.rpcs[1][1].p_ids.join() === 'a1,a2', '4 a refused email → its alerts released for a new try');
  const broken = await run({ content: {} });
  check(broken.mails.length === 0 && broken.rpcs[1]?.[0] === 'hub_escalation_admin_release', '4 an email that cannot be built (old content) → released too, never lost');
  check((await run({ on: false })).mails.length === 0 && (await run({ items: [] })).mails.length === 0, '4 the switch off, or nothing due → no email');
  const DIG = read('supabase/migrations/20261226300000_guest_hub_escalation_digest.sql');
  check(/internal\.hub_escalation_digest_due\(\) then v_alerts/.test(DIG) && /interval '2 hours'/.test(DIG), '4 the sweep is asked for when the digest is due, at most one in two hours');
  check(!/hub_summary' and x\.active/.test(DIG) && !/\b(drop|truncate|delete)\b/i.test(DIG.replace(/--.*$/gm, '')) && !/@[a-z0-9-]+\.[a-z]/i.test(DIG), '4 … no info@ fallback, nothing dropped or deleted, no address in the file');
  check(EMAIL_WINDOW.on === '2026-12-19 21:00:00+00' && EMAIL_WINDOW.off === '2027-01-10 21:00:00+00', '4 «تنبيه التحويل بلا رد» ON 20 Dec 2026 00:00 – 11 Jan 2027 00:00 Riyadh');
}

// ── the migration ──
{
  execFileSync(process.execPath, ['scripts/hub-ads-relaunch-migration.mjs', '--check'], { cwd: new URL('..', import.meta.url), stdio: 'pipe' });
  check(true, 'the migration = its generator');
  const MIG = read('supabase/migrations/20261216100000_guest_hub_ads_relaunch.sql');
  check(/\('hub_cards_followup', 'false'::jsonb\), \('hub_ad_attribution', 'false'::jsonb\)/.test(MIG), 'both new switches start OFF');
  const upd = [...MIG.matchAll(/\b(update|delete from)\s+public\.[a-z_]+[\s\S]*?;/g)].map((x) => x[0]);
  check(upd.length > 0 && upd.every((s) => /\bwhere\b/i.test(s)), 'every UPDATE / DELETE has a WHERE');
  check(!/\+9665\d{8}/.test(MIG) && !/[a-z0-9._-]+@[a-z0-9-]+\.[a-z]{2,}/i.test(MIG), 'no phone or email address in the migration');
  check(!/hub_unit_mode_set|assistant_mode\s*=|(update|insert into) public\.hub_licences|social_mode\s*=/.test(MIG), 'no unit mode, licence or audience changed');
  // 2.
  check(/interval '30 minutes'/.test(MIG) && /'package', 'cards'/.test(MIG), '2 the follow-up: 30 minutes, its own kind');
  for (const r of ['switch_off', 'test_or_record_only', 'staff_replied', 'handed_off', 'no_text']) check(MIG.includes(`reason = '${r}'`), `2 the cards follow-up skips: ${r}`);
  check(/reason = 'guest_wrote'/.test(MIG) && /reason = 'window_closed'/.test(MIG) && /reason = 'opted_out'/.test(MIG), '2 … and the package follow-up\'s rules (the guest wrote, the window, the opt-out)');
  // 3.
  check(/s\.role = 'staff' and internal\.hub_slot_covers\(s, p_now\)/.test(MIG), '3 escalation: other staff on shift first');
  check(/s\.role = 'manager'/.test(MIG) && /'escalation_admin'/.test(MIG), '3 … then the managers, then the system admin');
  check(/escalation_route = v_route, escalation_note/.test(MIG), '3 … the route and its reason logged');
  check(/internal\.hub_conv_alert_email_on\(\)/.test(MIG.slice(MIG.indexOf('hub_escalation_admin_claim'))), '3 the admin email follows the conversation-alert switch');
  // 4.
  check(/cron\.schedule\('hub-switch-schedule'/.test(MIG) && /key in \('hub_handoff_email'\)/.test(MIG), '4 the scheduled switch: hub_handoff_email only');
  // 5.
  check(/s\.key = 'hub_ad_attribution'/.test(MIG) && /interval '7 days'/.test(MIG), '5 the ad link: its switch, 7 days');
  check(/new\.booking_source = 'assistant_whatsapp'/.test(MIG) && /new\.ad_referral is not null/.test(MIG) && /new\.is_test/.test(MIG), '5 … never a chat booking, a booking already linked or a test');
  check(/'same_phone_site' else 'same_phone_staff'/.test(MIG), '5 … via same_phone_site / same_phone_staff');
  const BK = read('admin/src/pages/Bookings.tsx');
  check(BK.includes("a.via === 'same_phone_site'") && BK.includes("a.via === 'same_phone_staff'"), '5 the booking details name how the ad was linked');
  const POL = read('content/policies.json');
  check(POL.includes('أو إن حجزت برقم الجوال نفسه من الموقع أو عن طريق فريقنا خلال 7 أيام من المحادثة') && POL.includes('within 7 days of the conversation') && POL.includes('16 December 2026'), '5 the approved privacy sentence published on /policies/ (Arabic and English) with the new date');
}

if (fails.length) {
  console.error(`hub-relaunch-check: ${fails.length} of ${n} failed`);
  for (const f of fails) console.error('  ✗', f);
  process.exit(1);
}
console.log(`hub-relaunch-check: ${n} checks passed`);
