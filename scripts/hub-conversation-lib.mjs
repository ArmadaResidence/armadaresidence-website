// Guest Hub — a whole conversation through the real engine with stubs, offline: each step is the guest's text (or a tap, a sticker, an
// unopened message) with what the model read; the state, the draft and the history go on from step to step as in production. Used by
// hub-review29-check, hub-last-word-check and hub-review0101-check. Synthetic texts only.
import { runTurn } from '../supabase/functions/_shared/hub/engine.ts';
import { bankMedia, claimOf, fixtureMedia, freshState, nextState } from '../supabase/functions/_shared/hub/eval.ts';
import { longDate } from '../supabase/functions/booking-request/email.ts';
import { sarText } from '../supabase/functions/booking-request/rules.ts';
import { interactivePayload, textPayload } from '../supabase/functions/booking-request/whatsapp-send.ts';
import { CONTENT, claimFor, knowledgeFor } from './hub-fixtures-lib.mjs';

export const TODAY = '2026-12-29'; // Tuesday
export const NOW = Date.parse('2026-12-29T10:00:00Z');
export const T = (branch, key, ar, en, capacity, xb = 0) => ({ branch, key, name_ar: ar, name_en: en, size_m2: 40, bed_ar: 'سرير كينج', bed_en: 'King bed', capacity, extra_beds_max: xb, bookable: true, sort: 1 });
export const ROOMS = [T('airport-road', 'king-room', 'غرفة بسرير كينج', 'King Room', 2), T('airport-road', 'one-bedroom-suite', 'جناح بغرفة وصالة', 'One-Bedroom Suite', 2, 1),
  T('airport-road', 'two-bedroom-suite', 'جناح بغرفتي نوم وصالة', 'Two-Bedroom Suite', 4, 1), T('shafa-road', 'king-room', 'غرفة بسرير كينج', 'King Room', 2),
  T('shafa-road', 'one-bedroom-suite', 'جناح بغرفة وصالة', 'One-Bedroom Suite', 2, 1), T('shafa-road', 'jacuzzi-studio', 'استديو بجاكوزي', 'Studio with Jacuzzi', 2),
  T('shafa-road', 'two-bedroom-suite', 'جناح بغرفتي نوم وصالة', 'Two-Bedroom Suite', 4, 1), T('shafa-road', 'two-bedroom-jacuzzi-suite', 'جناح بغرفتي نوم وجاكوزي', 'Two-Bedroom Suite with Jacuzzi', 4, 1)];
ROOMS.push({ ...T('shafa-road', 'accessible-room', 'غرفة مهيأة لذوي الاحتياجات الخاصة', 'Accessible Room', 2), sort: 9 });
export const RATE = { 'accessible-room': 190, 'king-room': 200, 'one-bedroom-suite': 230, 'two-bedroom-suite': 330, 'jacuzzi-studio': 240, 'two-bedroom-jacuzzi-suite': 340 };
export const nightsOf = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
export const adapter = (gone = []) => ({
  source: 'fixture', roomTypes: async (b) => ROOMS.filter((r) => !b || r.branch === b), fromPrice: async (b, k) => RATE[k] ?? null,
  fromPrices: async (b) => ROOMS.filter((r) => r.branch === b).map((r) => ({ key: r.key, price: RATE[r.key] })),
  roomsFree: async () => 3,
  quote: async (s) => (gone.includes(s.room_type) ? { kind: 'unavailable', reason: 'sold_out' }
    : { kind: 'quote', total: RATE[s.room_type] * Math.max(1, nightsOf(s.check_in, s.check_out)) + (s.breakfast === 'with' ? 25 * s.adults * nightsOf(s.check_in, s.check_out) : 0), base_total: null, instant: true, reason: null, nights: [], offer: null, promo: null }),
  book: async (d) => ({ kind: 'confirmed', ref: d.ref, total: 400, reason: null, booking: { status: 'confirmed', ref: d.ref, id: 'r1' } }),
});
export const P = (ar, en, price) => ({ name_ar: ar, name_en: en, price, was_price: null, items_ar: ['تزيين الغرفة'], items_en: ['Room decoration'] });
export const PACKS = [P('الباقة الفضية', 'Silver Package', 299), P('الباقة الذهبية', 'Gold Package', 450), P('الباقة البلاتينية', 'Platinum Package', 799)];
export const OFFERS = [{ live: { slug: 'celebration-packages', category: 'individuals', kind: 'packages', branches: ['airport-road', 'shafa-road'], valid_from: null, valid_to: '2026-12-31', title_ar: 'باقات المناسبات', title_en: 'Celebration Packages',
  short_ar: 'تزيين الغرف لمناسبتك.', short_en: 'Room decoration for your occasion.', note_ar: 'لا تشمل سعر الغرفة.', note_en: 'The room is not included.', packages: PACKS } }];
export const U = (o = {}) => ({ kind: 'booking', sensitive: null, ack_only: false, intents: ['stay_booking'], topics: [], new_topic_hint: null, branch: null, check_in: null, check_out: null,
  nights: null, dates_text: null, dates_calendar: null, arrival_text: null, departure_text: null, room_type: null, breakfast: null, adults: null, children: null, child_ages: null, extra_beds: null, rooms_count: null,
  guest_name: null, booking_ref: null, package: null, language: 'ar', complaint: false, frustrated: false, confidence: { kind: 0.95, intents: 0.95 }, ...o });
export const ASK = (o = {}) => U({ kind: 'hotel_question', intents: ['price_question'], topics: ['price'], ...o });
export const WHERE = (o = {}) => U({ arrival_text: '13 يناير', departure_text: '15 يناير', dates_text: '13 يناير إلى 15 يناير', ...o });

/** 30 Dec 2026: every reply is also built as the WhatsApp message hub-agent sends — a reply the builder refuses never
 *  reaches the guest, so it is no reply (throws) */
export const deliverable = (m) => (m.kind === 'interactive' && Array.isArray(m.payload?.buttons)
  ? interactivePayload('+966500000001', '+966500000002', m.body, m.payload.buttons, 'm1', m.payload.header_image ?? null, m.payload.list_button ?? null)
  : textPayload('+966500000001', '+966500000002', m.body, 'm1'));
/** a conversation: each step is the guest's text (or a tap / an unopened message) with what the model read; the state, the draft and
 *  the history go on from step to step as in production */
export function conversation(o = {}) {
  // `today` / `now`: another day than the default (1 Jan 2027: Friday); `s.rate`: the message limit's counts; `s.file` + `s.vision`: a file's
  // bytes and what the model reads in it; «[document:<category>] …» = its recorded reading (eval.ts bankMedia)
  const day = o.today ?? TODAY;
  const start = o.now ?? (o.today ? Date.parse(`${o.today}T10:00:00Z`) : NOW);
  let st = freshState();
  let hist = [];
  let i = 0;
  const base = claimFor({ id: 'r29', unit: o.unit ?? 'airport-road', language: o.lang ?? 'ar', messages: ['x'] });
  const ctx = { ...base, unit: { ...base.unit, skills: ['shared_knowledge', 'stay_services', 'room_booking', 'group_request', 'hall_request'] }, today: day,
    settings: { ...base.settings, show_prices: true, show_prices_by_branch: { 'airport-road': true, 'shafa-road': true }, instant_booking: true, limits: { max_nights: 90, same_day_cutoff: '23:45' }, group_min_rooms: 5,
      package_followup: true, cards_followup: true, price_first: true, multi_room: false, extra_languages: true, resume_minutes: 30, reply_max_chars: 600 } };
  const step = async (text, u = null, s = {}) => {
    i++;
    const at = new Date(start + (s.min ?? i) * 60_000).toISOString();
    const c = claimOf(ctx, { key: 'r29', language: o.lang ?? 'ar', context: { ad: !!o.ad, price_first: true, extra_languages: true } }, Array.isArray(text) ? text.join('\n') : text, { ...st, history: hist.slice(-12) }, base.unit.persona, i);
    c.topics = base.topics;
    c.unit = { ...c.unit, ...ctx.unit, mode: 'licensed' };
    c.settings = ctx.settings;
    c.today = day;
    c.unit.media = { voice: true, images: o.images !== false };
    if (s.rate) c.rate = { phone_hour: 0, phone_max: 30, replies_hour: 0, replies_max: 20, repeated: false, ...s.rate };
    c.turn = { ...c.turn, mode: 'live', is_test: false };
    c.conversation = { ...c.conversation, ad: !!o.ad, is_test: false, window_expires_at: '2099-01-01T00:00:00Z', ...(s.phase ? { human_phase: s.phase } : {}) };
    if (s.departure) c.departure = s.departure;
    Object.assign(c, { bookings: o.bookings ?? [], history: hist.slice(-12), staff_names: [], team_texts: [], fees: { breakfast: { adult: 25, child_tiers: [{ up_to_age: 6, price: 0 }, { up_to_age: 12, price: 12.5 }] }, extra_bed_per_night: 50 } });
    const tap = typeof text === 'string' ? /^\[button:(.+)\]$/.exec(text) : null;
    const id = tap ? tap[1].replace('{draft}', st.draft?.id ?? 'd').replace('{v}', String(st.draft?.version ?? 1)) : null;
    const file = typeof text === 'string' && /^\[document:/.test(text) ? bankMedia(text) : null;
    c.messages = file ? [{ id: `m${i}`, kind: 'document', body: file.caption, payload: { media_id: 'x' }, fixture: file, sent_at: at }]
      : s.file ? [{ id: `m${i}`, kind: 'document', body: s.caption ?? null, payload: { media_id: 'x' }, media_path: 'x', sent_at: at }]
      : typeof text === 'string' && /^\[(?:sticker|document|image|video|reaction)\]$/.test(text) ? [{ id: `m${i}`, kind: text.slice(1, -1), body: null, payload: {}, sent_at: at }]
      : text === '[unsupported]' ? [{ id: `m${i}`, kind: 'unsupported', body: null, payload: { type: 'unsupported', code: '131060' }, sent_at: at }]
      : tap ? [{ id: `m${i}`, kind: 'button_reply', body: s.title ?? 'زر', payload: { button_id: id }, sent_at: at }]
      : (Array.isArray(text) ? text : [text]).map((b, k) => {
        // (2 Jan 2027: a burst may hold buttons beside words)
        const bt = /^\[button:(.+)\]$/.exec(b);
        return bt ? { id: `m${i}-${k}`, kind: 'button_reply', body: 'زر', payload: { button_id: bt[1].replace('{draft}', st.draft?.id ?? 'd').replace('{v}', String(st.draft?.version ?? 1)) }, sent_at: at }
          : { id: `m${i}-${k}`, kind: 'text', body: b, payload: {}, sent_at: at };
      });
    const calls = [];
    const seen = [];
    const r = await runTurn(c, {
      model: async (q) => {
        for (const k of u?.topics ?? []) if (!base.topics.some((x) => x.key === k)) throw new Error(`unknown topic ${k}`);
        if (q.layer === 'understand' || q.layer === 'tag') return { ok: true, text: JSON.stringify(u ?? U({ kind: 'unclear', intents: ['other'] })), input_tokens: 10, output_tokens: 5, latency_ms: 1 };
        if (q.layer === 'vision') {
          seen.push(q);
          return s.vision ? { ok: true, text: JSON.stringify(s.vision), input_tokens: 10, output_tokens: 5, latency_ms: 1 } : { ok: false, text: '', input_tokens: 0, output_tokens: 0, latency_ms: 1, error: 'bad_request' };
        }
        if (q.layer === 'compose') {
          calls.push(q.user);
          if (s.down) return { ok: false, text: '', input_tokens: 0, output_tokens: 0, latency_ms: 1, error: 'other' };
          const rep = typeof s.reply === 'function' ? s.reply(calls.length, q) : s.reply ?? (o.lang === 'en' ? 'A short answer from the sources.' : 'إجابة قصيرة من المصادر.');
          return { ok: true, text: JSON.stringify({ reply: rep, used_card_ids: [], unanswered: s.unanswered ?? [] }), input_tokens: 10, output_tokens: 5, latency_ms: 1 };
        }
        return { ok: false, text: '', input_tokens: 0, output_tokens: 0, latency_ms: 1, error: 'other' };
      },
      knowledge: async (x, t, L, b) => knowledgeFor(x, t, L, b), offers: async () => OFFERS, adapter: adapter(o.gone ?? []), content: CONTENT,
      longDate: (x, L) => longDate(CONTENT, x, L), sarText: (x, L) => sarText(x, L), covers: async () => ({}), media: s.file ? { load: async () => s.file, transcribe: async () => ({ ok: false, text: '', languages: [], seconds: 0, latency_ms: 1 }) } : fixtureMedia(), now: () => Date.parse(at) + 3000,
    });
    const f = r.finish;
    for (const m of f.messages) deliverable(m);
    hist.push(...c.messages.filter((m) => m.body || m.kind === 'unsupported').map((m) => ({ author: 'guest', body: m.body ?? '', kind: m.kind, at, ...(m.payload.button_id ? { button_id: m.payload.button_id } : {}) })), ...f.messages.map((m) => ({ author: 'us', body: m.body, kind: m.kind, at })));
    st = { ...nextState(st, String(text), f), history: [] };
    const d = f.decision;
    return { f, d, acts: d.actions, types: d.actions.map((a) => (typeof a === "string" ? a : a.type)), text: f.messages.map((m) => m.body).join('\n'), msgs: f.messages.map((m) => m.body), next: f.state ?? st.state, reason: d.reason ?? null, tr: d.transitions, draft: st.draft?.fields ?? {},
      cards: f.messages.map((m) => m.payload?.room_card).filter(Boolean), buttons: f.messages.flatMap((m) => (m.payload?.buttons ?? []).map((b) => b.id)), compose: calls, vision: seen };
  };
  const us = (body) => hist.push({ author: 'us', body, kind: 'text', at: new Date(start + i * 60_000 + 30_000).toISOString() });
  return { step, us, get state() { return st; } };
}
