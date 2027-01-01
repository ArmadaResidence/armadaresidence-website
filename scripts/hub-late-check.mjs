// Late guest messages, and Meta answered only once its events are stored (Ahmed, 27 Dec 2026 — DECISIONS.md 2026-12-27 «Late
// messages, and three follow-ups of the stall»), offline (FAST_CHECKS): the two webhook functions themselves — wa-automation
// (WhatsApp) and social-inbound (Instagram, Messenger, comments) — run here with signed events in front of a stub database that
// answers, is down, or hangs. Nothing reaches a network. The rule in the database: supabase/tests/guest_hub_late.sql; the same
// events against a real database with its API really paused: scripts/hub-late-local.mjs (GitHub).
//   1. an on-time message: stored, one turn; delivered again: once;
//   2. a late one — text, a booking button, a cancellation button, a typed «إلغاء», the opt-out words, a departure answer,
//      «احذف بياناتي» — stored, no turn, no held answer, nothing sent to the guest; only the opt-out and the deletion request
//      are recorded;
//   3. Instagram and Messenger the same;
//   4. the database down or hanging → 503 within Meta's 5 seconds for a message, a staff reply, a comment, a status, an unsend;
//      one event of a batch not stored → 503 for the batch; delivered again → everything once; a forged signature 401;
//   5. metaAccepts: a refusal is accepted once it is 5 minutes old (one delivery failing for an hour unsubscribes the Page).
//   node scripts/hub-late-check.mjs
import { createHmac } from 'node:crypto';
import { metaAccepts } from '../supabase/functions/_shared/hub/ingest.ts';
import { META_ANSWER_BY_MS } from '../supabase/functions/_shared/hub/hook.ts';
import { lateAction, route } from '../supabase/functions/_shared/hub/webhook.ts';
import { CONTENT } from './hub-fixtures-lib.mjs';

let n = 0;
const fails = [];
const check = (ok, msg, detail = '') => {
  n++;
  if (!ok) fails.push(`${msg}${detail ? ` — ${String(detail).slice(0, 500)}` : ''}`);
};
const quiet = { log: console.log, warn: console.warn, error: console.error };
const HOOK = 'whsec_qa_hook';
const APP = 'qa-app-secret';
const ENV = { SUPABASE_URL: 'https://db.invalid', SUPABASE_SERVICE_ROLE_KEY: 'svc', SUPABASE_ANON_KEY: 'anon', META_APP_SECRET: APP, META_VERIFY_TOKEN: 'v', META_PAGE_TOKEN: 'pt', YCLOUD_API_KEY: 'yk', RESEND_API_KEY: 'rk', META_APP_ID: '2403025080470166' };

// ── the stub database: one row per provider id, late by its sent time; `mode` up | down | hang; `refuse` = ids it refuses ──
const db = { mode: 'up', refuse: new Set(), downFor: new Set(), rows: new Map(), claims: new Set(), calls: [], out: [], writes: [], conv: null, cancel: null };
const reset = (mode = 'up') => Object.assign(db, { mode, refuse: new Set(), downFor: new Set(), rows: new Map(), claims: new Set(), calls: [], out: [], writes: [], conv: null, cancel: null });
const J = (status, body) => new Response(body === undefined ? '' : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const LATE = 15 * 60_000;
function store(id, sent, extra = {}) {
  if (db.rows.has(id)) return { stored: false, reason: 'duplicate' };
  const row = { stored: true, conversation_id: `c-${id}`, message_id: `m-${id}`, unit: 'airport-road', media_wanted: false, late: Date.now() - Date.parse(sent) > LATE, may_reply: true, ...extra };
  db.rows.set(id, row);
  return row;
}
const RPC = {
  wa_hook_verify: (a) => ({ ok: a.p_token === 'tok', secret: a.p_token === 'tok' ? HOOK : null }),
  hub_staff_number: () => null,
  hub_ingest_inbound: (a) => store(a.p.provider_id, a.p.sent_at),
  hub_ingest_social: (a) => store(a.p.provider_id, a.p.sent_at),
  hub_ingest_found: (a) => db.rows.get(a.p_provider_id) ?? null,
  hub_inbound_claim: (a) => !db.claims.has(a.p_message) && !!db.claims.add(a.p_message),
  hub_ingest_echo: (a) => store(`e:${a.p.provider_id}`, a.p.sent_at),
  hub_ingest_social_echo: (a) => store(`e:${a.p.provider_id}`, a.p.sent_at),
  hub_comment_ingest: (a) => (db.rows.has(a.p.comment_id) ? { stored: false, reason: 'duplicate' } : (db.rows.set(a.p.comment_id, {}), { stored: true, process: true, id: `k-${a.p.comment_id}` })),
  hub_social_status: () => 1, hub_social_unsend: () => ({ found: true, turns_changed: 0 }), hub_social_name_set: () => true,
  hub_turn_queue: () => ({ queued: true, turn_id: 't1' }), hub_agent_token: () => 'agent', hub_held_claim: () => ({ ok: true, messages: [] }), hub_extra_languages_on: () => false,
  hub_late_optout: () => ({ honoured: true, changed: true }), wa_opt_out: () => ({ changed: true }),
  hub_data_delete_request: () => ({ created: true, recipients: ['admin@example.com'], request_id: 'd1' }), wa_status_update: () => 1,
  hub_cancel_booking: () => db.cancel, hub_social_fixed_begin: () => 'f1', hub_social_fixed_done: () => null,
  hub_ingest_failed: () => ({ created: true, branch: null, at: null, recipients: [] }),
};
globalThis.fetch = async (input, init = {}) => {
  const u = String(input?.url ?? input);
  const m = /\/rest\/v1\/rpc\/(\w+)$/.exec(u);
  if (!m) {
    db.out.push(u.replace(/\?.*/, ''));
    if (u.includes('/rest/v1/hub_conversations') || u.includes('/rest/v1/hub_conversation_events')) {
      if (init.method === 'PATCH' || init.method === 'POST') db.writes.push({ u, body: JSON.parse(init.body) });
      return init.method ? J(201) : J(200, db.conv ? [db.conv] : []);
    }
    return J(200, u.includes('/hub_channels') ? [{ page_id: '100200300' }] : u.includes('/me/accounts') ? { data: [{ id: '100200300', access_token: 'x' }] } : u.includes('graph.facebook.com') ? { name: 'QA' } : {});
  }
  const args = init.body ? JSON.parse(init.body) : {};
  db.calls.push(m[1]);
  const id = args.p?.provider_id ?? args.p?.comment_id;
  if (db.mode === 'hang') return new Promise((_, no) => init.signal?.addEventListener('abort', () => no(init.signal.reason)));
  if (db.mode === 'down' || db.downFor.has(id)) return J(503, { message: 'no connection' });
  if (db.refuse.has(id)) return J(400, { message: 'invalid input' });
  return J(200, RPC[m[1]] ? RPC[m[1]](args) : null);
};

// ── the two functions, as written ──
const waiting = [];
globalThis.EdgeRuntime = { waitUntil: (p) => waiting.push(Promise.resolve(p).catch(() => {})) };
const load = async (path) => {
  let handler = null;
  globalThis.Deno = { env: { get: (k) => ENV[k] }, serve: (h) => { handler = h; } };
  await import(path);
  return handler;
};
const WA = await load('../supabase/functions/wa-automation/index.ts');
const SO = await load('../supabase/functions/social-inbound/index.ts');
const settle = async () => { while (waiting.length) await waiting.shift(); };
let k = 0;
const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
const NUM = CONTENT.contact?.branches?.['airport-road']?.whatsapp ?? '+966536622277';
async function wa(message, { min = 0, id = `w${++k}`, echo = false, sig = true } = {}) {
  const body = echo
    ? { id: `evt_${id}`, type: 'whatsapp.smb.message.echoes', createTime: new Date().toISOString(), whatsappMessage: { id, wamid: `wamid.${id}`, from: NUM, to: '+15550400111', sendTime: ago(min), ...message } }
    : { id: `evt_${id}`, type: 'whatsapp.inbound_message.received', createTime: new Date().toISOString(), whatsappInboundMessage: { id, wamid: `wamid.${id}`, from: '+15550400111', to: NUM, sendTime: ago(min), customerProfile: { name: 'QA' }, ...message } };
  const raw = JSON.stringify(body);
  const t = Math.floor(Date.now() / 1000);
  const s = createHmac('sha256', sig ? HOOK : 'forged').update(`${t}.${raw}`).digest('hex');
  const t0 = performance.now();
  const res = await WA(new Request('https://fn.invalid/wa-automation?hook=tok', { method: 'POST', headers: { 'ycloud-signature': `t=${t},s=${s}` }, body: raw }));
  return { status: res.status, ms: performance.now() - t0, id };
}
const IG = '17841400000000001';
const PAGE = '100200300';
const msg = (text, { min = 0, mid = `ig${++k}`, object = 'instagram', user = '900100200', quick } = {}) =>
  ({ object, ev: { sender: { id: user }, recipient: { id: object === 'page' ? PAGE : IG }, timestamp: Date.now() - min * 60_000, message: { mid, text, ...(quick ? { quick_reply: { payload: quick } } : {}) } }, mid });
const echoOf = (min = 0, mid = `ec${++k}`) => ({ object: 'instagram', ev: { sender: { id: IG }, recipient: { id: '900100200' }, timestamp: Date.now() - min * 60_000, message: { mid, text: 'أهلًا', is_echo: true } }, mid });
const other = (what) => ({ object: 'instagram', ev: { sender: { id: '900100200' }, recipient: { id: IG }, timestamp: Date.now(), ...what } });
async function meta(events, { sig = true, change = null, object = events[0]?.object ?? 'page' } = {}) {
  const id = object === 'page' ? PAGE : IG;
  const raw = JSON.stringify({ object, entry: [{ id, time: Date.now(), ...(events.length ? { messaging: events.map((e) => e.ev) } : {}), ...(change ? { changes: [change] } : {}) }] });
  const t0 = performance.now();
  const res = await SO(new Request('https://fn.invalid/social-inbound', { method: 'POST', headers: { 'x-hub-signature-256': `sha256=${createHmac('sha256', sig ? APP : 'forged').update(raw).digest('hex')}` }, body: raw }));
  return { status: res.status, ms: performance.now() - t0 };
}
const comment = (id) => ({ field: 'comments', value: { id, text: 'كم السعر؟', from: { id: '900100201', username: 'qa' }, media: { id: '180000000001' } } });
const count = (name) => db.calls.filter((c) => c === name).length;
const guestSends = () => db.out.filter((u) => /api\.ycloud\.com|\/messages$/.test(u)).length;
const mails = () => db.out.filter((u) => /resend/.test(u)).length;
const button = (id, title) => ({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title } } });
const text = (body) => ({ type: 'text', text: { body } });

console.log = console.warn = console.error = () => {};
try {
  // ── 1. on time ──
  {
    const r = await wa(text('هل يوجد موقف؟'), { id: 'on1' });
    await settle();
    check(r.status === 200 && count('hub_turn_queue') === 1 && count('hub_held_claim') === 1, '1 WhatsApp on time: stored, the held answers looked at, one turn', JSON.stringify([r, db.calls]));
    await Promise.all([wa(text('هل يوجد موقف؟'), { id: 'on1' }), wa(text('هل يوجد موقف؟'), { id: 'on1' })]);
    await settle();
    check(db.rows.size === 1 && count('hub_turn_queue') === 1, '1 … delivered twice more: once', JSON.stringify(db.calls));
    await wa(text('السلام عليكم'), { id: 'on2', min: 14 });
    await settle();
    check(count('hub_turn_queue') === 2, '1 … 14 minutes old is not late (the database\'s setting decides)');
  }
  // ── 1b. 1 Jan 2027 (Ahmed): a cancellation tap whose line promises the team → «بانتظار موظف», with a reason only a person settles ──
  for (const [what, cancel, conv, want] of [
    ['a request to approve', { status: 'requested', request_id: 'r1', created: false }, { state: 'inquiry', is_test: false, waiting_since: null }, { state: 'human', human_reason: 'cancel_booking', state_before_human: 'inquiry' }],
    ['a paid booking', { status: 'cancelled', id: 'b1', paid: true }, { state: 'booked', is_test: false, waiting_since: '2027-01-01T10:00:00Z' }, { state: 'human', human_reason: 'payment', state_before_human: 'booked', waiting_since: '2027-01-01T10:00:00Z' }],
    ['a request, already with the team', { status: 'requested', request_id: 'r1', created: false }, { state: 'human', is_test: false, waiting_since: null }, { human_reason: 'cancel_booking' }],
    ['an unpaid booking, cancelled', { status: 'cancelled', id: 'b1', paid: false }, { state: 'inquiry', is_test: false, waiting_since: null }, null],
    ['«لا، أبقِ الحجز»', null, { state: 'inquiry', is_test: false, waiting_since: null }, null],
  ]) {
    reset();
    Object.assign(db, { cancel, conv });
    const r = await wa(cancel ? button('hubcx:yes:AR-20991231-QAQA', 'نعم، ألغِ الحجز') : button('hubcx:no:AR-20991231-QAQA', 'لا، أبقِ الحجز'));
    await settle();
    const p = db.writes.find((w) => w.u.includes('/hub_conversations?'))?.body ?? null;
    check(r.status === 200 && count('hub_cancel_booking') === (cancel ? 1 : 0) && guestSends() === 1, `1b ${what}: one line to the guest`, JSON.stringify([r, db.calls, db.out]));
    check(want ? !!p && !!p.waiting_since && Object.entries(want).every(([a, b]) => p[a] === b) && (conv.state !== 'human' || !('state' in p)) : !p, `1b ${what}: ${want ? 'the conversation waits with the team' : 'nothing for the team'}`, JSON.stringify(db.writes));
    check(!want || (conv.state === 'human') === !db.writes.some((w) => w.u.includes('hub_conversation_events')), `1b ${what}: the hand-off on the timeline`, JSON.stringify(db.writes));
  }
  reset();

  // ── 2. late on WhatsApp: every kind ──
  const late = [
    ['a text', text('هل يوجد مسبح؟'), []],
    ['the old «إرسال طلب الحجز»', button('hub:confirm:00000000-0000-4000-8000-000000000001:1', 'إرسال طلب الحجز'), []],
    ['the old «تأكيد الحجز» title typed', text('تأكيد الحجز'), []],
    ['an old «نعم، ألغِ الحجز»', button('hubcx:yes:AR-20991231-QAQA', 'نعم، ألغِ الحجز'), []],
    ['the old «إلغاء حجزي»', button('hubcw:booking', 'إلغاء حجزي'), []],
    ['«أرغب في التمديد» of an old departure check', button('hubo:extend:00000000-0000-4000-8000-000000000002', 'أرغب في التمديد'), []],
    ['the old «إيقاف رسائل العروض»', button('hubcw:offers', 'إيقاف رسائل العروض'), ['hub_late_optout']],
    ['«إيقاف»', text('إيقاف'), ['hub_late_optout']],
    ['stop', text('stop'), ['hub_late_optout']],
    ['a typed «إلغاء»', text('إلغاء'), ['hub_late_optout']],
    ['«احذف بياناتي»', text('احذف بياناتي'), ['hub_data_delete_request']],
    ['a photo', { type: 'image', image: { id: 'x', mime_type: 'image/jpeg' } }, []],
  ];
  // only these may be asked for a late message: the look-ups, the store, its claim, and what the row above says
  const PLAIN = ['wa_hook_verify', 'hub_staff_number', 'hub_ingest_inbound', 'hub_inbound_claim', 'hub_extra_languages_on', 'hub_data_delete_emailed'];
  for (const [what, m, want] of late) {
    reset();
    const r = await wa(m, { min: 180 });
    await settle();
    const acts = db.calls.filter((c) => !PLAIN.includes(c));
    check(r.status === 200 && db.rows.size === 1 && JSON.stringify(acts) === JSON.stringify(want), `2 a late WhatsApp message — ${what}: stored, ${want.length ? want.join(', ') : 'nothing else'}`, JSON.stringify(db.calls));
    check(guestSends() === 0, `2 … nothing sent to the guest — ${what}`, JSON.stringify(db.out));
  }
  {
    const act = (m) => lateAction(route({ kind: 'text', text: '', from: '+1', to: '+2', ...m }, CONTENT.club_whatsapp));
    check(act({ text: 'إلغاء' }) === 'cancel_word' && act({ text: 'الغاء الاشتراك' }) === 'optout' && act({ text: 'كم السعر؟' }) === 'team', '2 the routes a late message may take');
  }
  // the database refuses the store of a late «إيقاف»: honoured, silently
  {
    reset();
    db.refuse.add('bad1');
    const r = await wa(text('إيقاف'), { id: 'bad1', min: 180 });
    await settle();
    check(r.status === 503 && count('hub_late_optout') === 1 && count('wa_opt_out') === 0 && guestSends() === 0, '2 a late «إيقاف» the database refused to store: the offers stop, no reply', JSON.stringify([r, db.calls, db.out]));
  }
  // ── 3. late on Instagram and Messenger ──
  for (const object of ['instagram', 'page']) {
    for (const [what, e, want] of [['a text', { t: 'هل يوجد مسبح؟' }, []], ['a booking button', { t: 'إرسال طلب الحجز', quick: 'hub:confirm:00000000-0000-4000-8000-000000000001:1' }, []], ['«احذف بياناتي»', { t: 'احذف بياناتي' }, ['hub_data_delete_request']]]) {
      reset();
      const r = await meta([msg(e.t, { min: 180, object, quick: e.quick })]);
      await settle();
      const acts = db.calls.filter((c) => !['hub_ingest_social', 'hub_inbound_claim', 'hub_social_name_set', 'hub_extra_languages_on', 'hub_data_delete_emailed'].includes(c));
      check(r.status === 200 && db.rows.size === 1 && JSON.stringify(acts) === JSON.stringify(want) && guestSends() === 0, `3 a late ${object} message — ${what}: stored, nothing sent, no turn`, JSON.stringify([db.calls, db.out]));
    }
  }
  {
    reset();
    const e = msg('كم سعر الغرفة؟', { user: '900100777' });
    const r = await meta([e]);
    await settle();
    check(r.status === 200 && count('hub_turn_queue') === 1 && db.calls.indexOf('hub_ingest_social') < db.calls.indexOf('hub_social_name_set') , '3 on time: stored first, the name after it, one turn', JSON.stringify(db.calls));
    await Promise.all([meta([e]), meta([e])]);
    await settle();
    check(db.rows.size === 1 && count('hub_turn_queue') === 1, '3 … delivered twice more: once');
  }
  // ── 4. the database down, then back ──
  {
    reset('down');
    const batch = [msg('أهلًا'), echoOf()];
    const all = await Promise.all([
      meta(batch), meta([], { object: 'instagram', change: comment('18000000000000077') }), meta([other({ read: { mid: 'x1' } })]), meta([other({ message: { mid: 'x2', is_deleted: true } })]),
      meta([msg('أهلًا', { object: 'page' })]), meta([msg('مزوّرة')], { sig: false }),
    ]);
    check(all.slice(0, 5).every((r) => r.status === 503 && r.ms < 5000), '4 no database: a message, a staff reply, a comment, a status, an unsend → 503 within 5 seconds', JSON.stringify(all));
    check(all[5].status === 401 && all[5].ms < 1000, '4 … a forged signature 401', JSON.stringify(all[5]));
    await settle();
    check(db.rows.size === 0 && guestSends() === 0 && mails() === 0, '4 … nothing stored, nobody told yet (the first delivery)');
    db.mode = 'up';
    db.calls = [];
    const again = await Promise.all([meta(batch), meta(batch), meta([], { object: 'instagram', change: comment('18000000000000077') })]);
    await settle();
    check(again.every((r) => r.status === 200) && db.rows.size === 3 && count('hub_turn_queue') === 1, '4 the database is back, Meta delivers again: 200, the message, the reply and the comment once, one turn', JSON.stringify([again, [...db.rows.keys()], db.calls]));
  }
  {
    reset();
    const good = msg('الأولى', { user: '900100301' });
    const bad = msg('الثانية', { user: '900100302' });
    db.downFor.add(bad.mid);
    const r = await meta([good, bad]);
    await settle();
    check(r.status === 503 && db.rows.has(good.mid) && !db.rows.has(bad.mid) && count('hub_turn_queue') === 1, '4 one event of a batch not stored → 503 for the batch, the stored one handled', JSON.stringify([r, db.calls]));
    db.downFor.clear();
    const r2 = await meta([good, bad]);
    await settle();
    check(r2.status === 200 && db.rows.size === 2 && count('hub_turn_queue') === 2, '4 … delivered again: the missing one stored, the first not repeated', JSON.stringify([r2, db.calls]));
  }
  {
    reset('hang');
    const [a, b] = await Promise.all([meta([msg('معلّقة')]), wa(text('معلّقة'), { id: 'hang1' })]);
    check(a.status === 503 && a.ms >= META_ANSWER_BY_MS - 400 && a.ms < 5000, `4 the database hangs: Meta is answered 503 after ${Math.round(a.ms)} ms`, JSON.stringify(a));
    check(b.status === 503 && b.ms < 6500, `4 … and YCloud after ${Math.round(b.ms)} ms`, JSON.stringify(b));
  }
  // ── 5. what Meta is answered ──
  {
    const at = '2026-12-27T02:00:00Z';
    const t = Date.parse(at);
    check(metaAccepts({ ok: true, data: null }, at, t) && !metaAccepts({ ok: false, status: 503, message: '' }, at, t + 6 * 3600_000) && !metaAccepts({ ok: false, status: 0, message: 'timeout' }, null, t), '5 stored → 2xx; the database not answering → an error, whatever the age');
    check(!metaAccepts({ ok: false, status: 400, message: 'refused' }, at, t + 60_000) && metaAccepts({ ok: false, status: 400, message: 'refused' }, at, t + 6 * 60_000), '5 a refusal: an error at first, accepted after 5 minutes');
    check(META_ANSWER_BY_MS < 5000, '5 under Meta\'s 5 seconds');
  }
} finally {
  Object.assign(console, quiet);
}
if (fails.length) {
  for (const f of fails) console.error(`✗ ${f}`);
  console.error(`hub-late-check: ${fails.length} of ${n} failed`);
  process.exit(1);
}
console.log(`✓ hub-late-check: ${n} checks`);
process.exit(0);
