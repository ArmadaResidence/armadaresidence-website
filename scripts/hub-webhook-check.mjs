// Guest Hub — the webhook router (13 Nov 2026, session H2; docs/guest-hub/GUEST-HUB-SPEC.md §3.7, §6.1, §2.5 rule 13,
// T23, T32–T35, §10 row A; DECISIONS.md 2026-11-13 «Guest Hub H2 — inbound messages»). OFFLINE and fast (FAST_CHECKS):
// no database, no network — the router module and the sender run under Node on YCloud-shaped payloads
// (scripts/fixtures/ycloud-webhook-events.json, the documented examples' shapes), and the function / migration are read.
//   1. signatures: valid, tampered, stale, missing; the endpoint refuses before handling and answers 200 once the event is stored, 503 otherwise;
//   2. parsing: text, a button reply, a template quick reply, media, location, the referral (known keys only), echo,
//      status, quality, an unknown event;
//   3. the routing order: a hub button by its id first, then the opt-out words, then the typed «إلغاء», then the typed
//      button titles — every opt-out case exactly as before (button «إلغاء الاشتراك», «إيقاف», stop, unsubscribe, a typed
//      «إلغاء» without an active booking);
//   4. the «إلغاء» flow: the question = copy.md §5.1 (AR + EN), its buttons ≤ 20 characters and never an opt-out word,
//      its timer (hub_cancel_word_wait_hours 12, 1–23, the 5-minute job), the hand-off notice = copy.md §5, the answer
//      typed counts only while it waits, a repeated tap never sends twice;
//   5. the sender: reply buttons within WhatsApp's limits, the 24-hour window refused, test mode never calls YCloud,
//      a timeout tried again — at most 3 attempts (30 Nov 2026, Ahmed: transient; hub-send-fail-check holds the rule);
//   6. dedupe, echo → staff, statuses forward only, quality below High, storage off = nothing stored (the SQL side);
//   7. «تحديث أحداث الاستقبال»: the merge never removes an event, our endpoint only, the answer checked.
//   node scripts/hub-webhook-check.mjs
import { readFileSync } from 'node:fs';
import {
  CANCEL_BUTTON_IDS, EVENT_ECHO, EVENT_QUALITY, HUB_EVENTS, cancelQuestion, cancelTitles, describe, e164, mediaExt, parseEcho, parseInbound, parseQuality, parseStatus,
  qualityLow, route,
} from '../supabase/functions/_shared/hub/webhook.ts';
import { isOptOut, verifySignature } from '../supabase/functions/wa-automation/templates.ts';
import { BUTTON_TITLE_MAX, buttonsPayload, sendSession, textPayload, windowOpen } from '../supabase/functions/booking-request/whatsapp-send.ts';
import { hubQualityMail } from '../supabase/functions/booking-request/email.ts';
import { HUB_ADD_EVENTS, eventsKept, eventsOf, eventsPatchBody, isOurEndpoint, mergeEvents, webhookEndpointUrl } from '../supabase/functions/hub-admin/ycloud.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const EV = JSON.parse(read('scripts/fixtures/ycloud-webhook-events.json'));
const C = JSON.parse(read('supabase/functions/booking-request/content.generated.json'));
const CLUB = C.club_whatsapp;
const FN = read('supabase/functions/wa-automation/index.ts');
const MIG = read('supabase/migrations/20261113200000_guest_hub_inbound.sql');
const MIG1 = read('supabase/migrations/20261113100000_guest_hub_foundation.sql');
const COPY = read('docs/guest-hub/copy.md');
const CONFIG = read('supabase/config.toml');
const TESTS = read('supabase/tests/guest_hub_ingest.sql') + read('supabase/tests/guest_hub_retention.sql');
const WF = read('.github/workflows/server-checks.yml');

let n = 0;
const fails = [];
const check = (ok, msg) => {
  n++;
  if (!ok) fails.push(msg);
};
const fnOf = (src, name) => {
  const i = src.indexOf(`create function public.${name}(`) >= 0 ? src.indexOf(`create function public.${name}(`) : src.indexOf(`create or replace function public.${name}(`);
  if (i < 0) return '';
  return src.slice(i, src.indexOf('\n$$;', i) + 4);
};

// ── 1. signatures ──
const secret = 'whsec_test_secret';
const raw = JSON.stringify(EV.text);
const now = Date.UTC(2026, 10, 13, 10, 0, 0);
const t = Math.floor(now / 1000);
const { createHmac } = await import('node:crypto');
const sig = (ts, body, key = secret) => `t=${ts},s=${createHmac('sha256', key).update(`${ts}.${body}`).digest('hex')}`;
check(await verifySignature(secret, sig(t, raw), raw, now), 'signature: a valid one passes');
check(!(await verifySignature(secret, sig(t, raw), raw.replace('موقف', 'مواقف'), now)), 'signature: a tampered body is refused');
check(!(await verifySignature(secret, sig(t, raw, 'whsec_other'), raw, now)), 'signature: another secret is refused');
check(!(await verifySignature(secret, sig(t - 301, raw), raw, now)), 'signature: older than 5 minutes is refused');
check(!(await verifySignature(secret, null, raw, now)) && !(await verifySignature('', sig(t, raw), raw, now)), 'signature: none / no secret is refused');
const wh = FN.slice(FN.indexOf('async function webhook('), FN.indexOf('// ───', FN.indexOf('async function webhook(')));
check(wh.indexOf('await door(') > 0 && wh.indexOf('await door(') < wh.indexOf('handleEvent') && /if \(at !== 'ok'\) \{[\s\S]{0,420}return new Response\('', \{ status: HOOK_STATUS\[at\] \}\)/.test(wh)
  && /\(secret\) => \(header, raw\) => verifySignature\(secret, header, raw\)/.test(FN), 'the endpoint refuses an unsigned call before handling anything');
check(/rt\.waitUntil\(work\)/.test(wh) && /if \(!ok\) \{[\s\S]{0,200}status: 503/.test(wh) && wh.indexOf('receipt.answer(') < wh.indexOf("'{\"ok\":true}', { status: 200"), 'the endpoint answers 200 only once the event is stored, 503 otherwise; the rest runs after (EdgeRuntime.waitUntil)');
// 27 Dec 2026 (DECISIONS.md «The database stall»): the door and the receipt of _shared/hub/hook.ts
{
  const H = await import('../supabase/functions/_shared/hub/hook.ts');
  let clock = 0;
  let db = { ok: true, secret };
  let asked = 0;
  const open = () => H.createHookDoor(async (token) => { asked++; if (db === null) return null; if (db instanceof Error) throw db; return token === 'tok' ? db : { ok: false, secret: null }; },
    (x) => (h, r) => verifySignature(x, h, r, now), () => clock);
  const good = sig(t, raw);
  let door = open();
  const many = await Promise.all(Array.from({ length: 30 }, () => door('tok', good, raw)));
  check(many.every((x) => x === 'ok') && asked === 1, 'door: 30 events at once in a new worker → the database asked once', asked);
  for (let i = 0; i < 200; i++) { clock += 2_000; await door('tok', good, raw); }
  check(asked === 1, 'door: 200 more events → never asked', asked);
  clock += H.HOOK_FRESH_MS;
  check((await door('tok', good, raw)) === 'ok' && asked === 2, 'door: asked again after 10 minutes', asked);
  check((await door('tok', good, raw.replace('موقف', 'مواقف'))) === 'refused' && (await door('tok', null, raw)) === 'refused', 'door: a tampered or unsigned event is refused');
  check((await door('nope', good, raw)) === 'unknown' && (await door('', good, raw)) === 'unknown', 'door: another address is unknown');
  const n0 = asked;
  for (let i = 0; i < 50; i++) { await door('nope', good, raw); await door('tok', sig(t, raw, 'whsec_other'), raw); }
  check(asked - n0 <= 1, 'door: 100 forged calls cost at most one question in 30 seconds', asked - n0);
  // the secret changed in Vault: the new signature passes at the first event after 30 seconds, the old one no more
  db = { ok: true, secret: 'whsec_new' };
  clock += H.HOOK_REASK_MS;
  check((await door('tok', sig(t, raw, 'whsec_new'), raw)) === 'ok' && (await door('tok', good, raw)) === 'refused', 'door: a secret changed in Vault is followed');
  // the database does not answer
  db = null;
  clock += 5 * H.HOOK_FRESH_MS;
  check((await door('tok', sig(t, raw, 'whsec_new'), raw)) === 'ok', 'door: the database down → what was kept still judges');
  check((await door('tok', good, raw)) === 'refused', 'door: … and still refuses a wrong signature');
  clock += H.HOOK_STALE_MS;
  check((await door('tok', sig(t, raw, 'whsec_new'), raw)) === 'down', 'door: … for a day at most');
  door = open();
  check((await door('tok', good, raw)) === 'down', 'door: a new worker and no database → down (503, delivered again), never 404 or 200');
  db = new Error('fetch failed');
  check((await open()('tok', good, raw)) === 'down', 'door: an unreachable database is the same');
  db = { ok: true, secret: null };
  check((await open()('tok', good, raw)) === 'refused', 'door: no signing secret → refused');
  check(H.HOOK_STATUS.down === 503 && H.HOOK_STATUS.refused === 401 && H.HOOK_STATUS.unknown === 404, 'door: the answers');
  check(!/console\.|localStorage|Deno\.write/.test(readFileSync(new URL('../supabase/functions/_shared/hub/hook.ts', import.meta.url), 'utf8')), 'door: the secret is never logged or written');
  let r = H.createReceipt();
  setTimeout(() => r.settle(true), 5);
  check((await r.answer(200)) === true && r.late(), 'receipt: stored in time → 2xx');
  r = H.createReceipt();
  r.settle(false);
  r.settle(true);
  check((await r.answer(200)) === false, 'receipt: not stored → not 2xx, whatever ends after it');
  r = H.createReceipt();
  const before = r.late();
  check((await r.answer(20)) === false && !before && r.late(), 'receipt: no answer in time → not 2xx, and no further try');
  check(H.ANSWER_BY_MS < 6_000, 'receipt: within the 6 seconds YCloud advises');
  const inb = FN.slice(FN.indexOf('async function handleInbound('), FN.indexOf('// 1–3. the route'));
  check(inb.indexOf('meta.settle?.(true); // stored') > inb.indexOf("storeGuestMessage<") && inb.indexOf("'hub_inbound_claim'") > inb.indexOf('meta.settle?.(true); // stored'), 'inbound: answered after the store, then taken by one delivery');
  check(/if \(!ing\.ok\) \{[\s\S]*?meta\.settle\?\.\(false\);[\s\S]*?return \{ kind: 'inbound', stored: false, reason: 'not_stored' \}/.test(inb), 'inbound: not stored → 503 and nothing below runs');
  check(/if \(first\.ok \? !first\.data : again\) return \{ kind: 'inbound', stored: false, duplicate: true \}/.test(inb), 'inbound: a message delivered again is handled once');
  const st = FN.slice(FN.indexOf('if (type === EVENT_STATUS)'), FN.indexOf('if (type === EVENT_INBOUND)'));
  check(/\} else meta\.settle\?\.\(true\);/.test(st) && st.indexOf('else meta.settle?.(true)') < st.indexOf("'hub_staff_timing_status'"), 'status: answered as soon as it is recorded');
  check(/canRetry\(who\.status, who\.message\)\) \{\n\s+meta\.settle\?\.\(false\);/.test(inb), 'inbound: an unanswered staff lookup never makes a colleague a guest');
}
check(/\[functions\.wa-automation\]\nverify_jwt = false/.test(CONFIG), 'wa-automation: verify_jwt = false (YCloud signs, the gateway does not)');
check(!/hub-inbound/.test(CONFIG) && !/functions\/v1\/hub-(?!agent`)/.test(FN), 'one endpoint: no second webhook function, the URL unchanged (wa-automation?hook=…)');
// H5 (14 Nov 2026): the router calls the worker hub-agent — not a webhook: it never reads a YCloud signature or event
{
  const AG = readFileSync(new URL('../supabase/functions/hub-agent/index.ts', import.meta.url), 'utf8');
  check(!/ycloud-signature|verifySignature|whatsapp\.inbound_message/i.test(AG) && /x-armada-agent/.test(AG), 'hub-agent is a worker, never a second webhook (no signature, no YCloud event)');
  check(/'hub_turn_queue', \{ p_conversation: conversation, p_message: message \}/.test(FN) && /\/functions\/v1\/hub-agent`/.test(FN), 'the router queues the turn and asks hub-agent to run it');
  const hi = FN.slice(FN.indexOf('async function handleInbound('));
  check(hi.indexOf("route(m, content.club_whatsapp)") < hi.indexOf('queueTurn(convId, msgId, test)') && /if \(r\.kind === 'none' \|\| r\.kind === 'hub_button'(?: \|\| r\.kind === 'departure_answer')?\) \{/.test(hi),
    'a turn only after the route: never for an opt-out word, a typed «إلغاء» or its answers');
  check(/const turn = stored && convId && msgId \? await queueTurn/.test(hi), 'a turn only for a stored message («تخزين المحادثات» on)');
}

// ── 2. parsing ──
const txt = parseInbound(EV.text.whatsappInboundMessage);
check(txt.id === '63f5d1e0a1b2c3d4e5f60001' && txt.from === '+966500009901' && txt.to === '+966536622277' && txt.kind === 'text' && txt.text === 'هل يتوفر موقف سيارات؟'
  && txt.profileName === 'Guest QA' && txt.sentAt === '2026-11-13T10:00:00.000Z' && !txt.buttonId && !txt.media && !txt.referral, `text parsed — ${JSON.stringify(txt)}`);
const br = parseInbound(EV.button_reply.whatsappInboundMessage);
check(br.kind === 'button_reply' && br.buttonId === 'hubcw:booking' && br.buttonSource === 'interactive' && br.text === 'إلغاء حجزي' && br.payload.button_id === 'hubcw:booking', 'an interactive button reply: its id and title');
const qr = parseInbound(EV.template_quick_reply.whatsappInboundMessage);
check(qr.kind === 'button_reply' && qr.buttonSource === 'template' && qr.text === 'إلغاء الاشتراك' && qr.to === '+966536663030', 'a template quick reply (type button)');
const img = parseInbound(EV.image.whatsappInboundMessage);
check(img.kind === 'image' && img.media?.id === '1234567890' && img.media?.mime === 'image/jpeg' && img.media?.link?.startsWith('https://api.ycloud.com/') && img.text === 'صورة الغرفة' && img.payload.media_id === '1234567890', 'an image: media id, MIME, link, caption');
const loc = parseInbound(EV.location.whatsappInboundMessage);
check(loc.kind === 'location' && loc.payload.latitude === 21.437 && loc.payload.longitude === 40.512 && !('name' in loc.payload), 'a location: coordinates in the payload, words in the text only');
const ref = parseInbound(EV.referral.whatsappInboundMessage);
check(ref.referral && ref.referral.ctwa_clid === 'ARAkLkA8rmlFeiCktEJQ' && ref.referral.source_type === 'ad', 'the referral object is read');
const d = describe(EV.referral);
check(d === 'whatsapp.inbound_message.received kind=text referral_keys=ctwa_clid,headline,image_url,media_type,source_id,source_type,source_url', `the log line names the referral's KEYS only — ${d}`);
check(!/ARAk|fb\.me|عرض|966500009903|أريد/.test(d), 'the log line holds no referral value, no text, no phone');
const refFn = MIG.slice(MIG.indexOf('create function internal.hub_clean_referral'), MIG.indexOf('$$;', MIG.indexOf('create function internal.hub_clean_referral')));
check(['source_url', 'source_type', 'source_id', 'headline', 'media_type', 'image_url', 'ctwa_clid'].every((k) => refFn.includes(`'${k}'`)), 'the database keeps the documented referral keys (spec §6.1) and only known ones');
const ech = parseEcho(EV.echo.whatsappMessage);
check(ech.id === '64a1b2c3d4e5f6a7b8c90001' && ech.from === '+966536622277' && ech.to === '+966500009901' && ech.kind === 'text' && ech.text === 'نعم، الموقف مجاني.', 'an echo: from = our number, to = the guest');
const st = parseStatus(EV.status.whatsappMessage);
check(st.id === '64a1b2c3d4e5f6a7b8c90001' && st.status === 'delivered' && st.price === 0 && st.currency === 'USD' && st.errorCode === null, 'a status with Meta\'s price (0 kept as 0)');
const sf = parseStatus(EV.status_failed.whatsappMessage);
check(sf.status === 'failed' && sf.errorCode === '131047' && sf.price === null, 'a failed status with its error code, no price');
const q = parseQuality(EV.quality.whatsappPhoneNumber);
check(q.phone === '+966536622277' && q.rating === 'YELLOW' && q.limit === 'TIER_1K', 'quality: the number, its rating, its limit');
check(qualityLow('YELLOW') && qualityLow('red') && qualityLow('FLAGGED') && !qualityLow('GREEN') && !qualityLow('HIGH') && !qualityLow('UNKNOWN') && !qualityLow(null), 'below High: YELLOW / RED / FLAGGED, not GREEN, HIGH or unknown');
const lowSql = (MIG.match(/create function internal\.hub_quality_low[\s\S]*?in \(([^)]*)\)/) ?? [])[1] ?? '';
check(JSON.stringify(lowSql.match(/'[A-Z]+'/g)?.map((x) => x.slice(1, -1))) === JSON.stringify(['YELLOW', 'MEDIUM', 'RED', 'LOW', 'FLAGGED']), 'the database and the router name the same low ratings');
check(describe(EV.other) === 'contact.attributes_changed' && /console\.log\('wa-automation: event acknowledged', describe\(ev\)\);\s+return \{ kind: 'ignored' \};/.test(FN), 'any other event: acknowledged and logged by its type only');
check(e164('966536622277') === '+966536622277' && e164('+966 53 662 2277') === '+966536622277' && e164('12') === null && e164(null) === null, 'e164 normalises the YCloud numbers');
check(mediaExt('image/jpeg') === 'jpg' && mediaExt('audio/ogg; codecs=opus') === 'ogg' && mediaExt('application/x-unknown') === 'bin', 'the media file extension from the MIME type');
check(JSON.stringify(HUB_EVENTS) === JSON.stringify(['whatsapp.inbound_message.received', 'whatsapp.message.updated', 'whatsapp.smb.message.echoes', 'whatsapp.phone_number.quality_updated']), 'the four events the router handles');

// ── 3. the routing order ──
const mk = (patch) => ({ ...parseInbound(EV.text.whatsappInboundMessage), ...patch });
const R = (m) => route(m, CLUB);
check(R(mk({ kind: 'button_reply', buttonId: 'hubcw:offers', buttonSource: 'interactive', text: 'إلغاء' })).kind === 'cancel_answer', 'a hub button is routed by its id even when its title is an opt-out word');
check(JSON.stringify(R(br)) === JSON.stringify({ kind: 'cancel_answer', choice: 'booking', typed: false }), '«إلغاء حجزي» (button) → the booking answer');
check(JSON.stringify(R(mk({ kind: 'button_reply', buttonId: CANCEL_BUTTON_IDS.offers, buttonSource: 'interactive', text: 'Stop offer messages' }))) === JSON.stringify({ kind: 'cancel_answer', choice: 'offers', typed: false }), '«إيقاف رسائل العروض» (button) → the offers answer');
check(R(mk({ kind: 'button_reply', buttonId: 'hub:later', buttonSource: 'interactive', text: 'stop' })).kind === 'hub_button', 'another hub button never reaches the opt-out matcher');
check(R(qr).kind === 'optout', 'the templates\' «إلغاء الاشتراك» button: the immediate opt-out, unchanged');
check(R(mk({ kind: 'button_reply', buttonSource: 'template', buttonId: 'Unsubscribe', text: 'Unsubscribe' })).kind === 'optout', '"Unsubscribe" (button): the immediate opt-out');
for (const w of ['إيقاف', 'ايقاف', 'STOP', 'stop.', 'Unsubscribe', 'إلغاء الاشتراك', 'الغاء الاشتراك']) check(R(mk({ text: w })).kind === 'optout', `typed «${w}»: the immediate opt-out, unchanged`);
for (const w of ['إلغاء', 'الغاء', 'إلغاء.', ' إلغاء ', 'إلـغاء', 'إلغَاء']) check(R(mk({ text: w })).kind === 'cancel_word', `typed «${w}»: the «إلغاء» flow (the question when a booking is active)`);
check(R(mk({ kind: 'button_reply', buttonSource: 'template', buttonId: 'x', text: 'إلغاء' })).kind === 'optout', 'a «إلغاء» that is a template button (not typed) stays the immediate opt-out');
check(JSON.stringify(R(mk({ text: 'إيقاف رسائل العروض' }))) === JSON.stringify({ kind: 'cancel_answer', choice: 'offers', typed: true }) && R(mk({ text: 'cancel my booking' })).kind === 'cancel_answer', 'the button titles typed out → an answer, counted only while it waits (typed)');
for (const w of ['إلغاء الحجز', 'أريد الإلغاء', 'شكرا', 'stop please', 'Hello', '']) check(R(mk({ text: w })).kind === 'none', `«${w}»: nothing to route`);
check(isOptOut('إلغاء') && isOptOut('الغاء'), 'the matcher still accepts «إلغاء» (the flow keeps the same words)');
const hi = FN.slice(FN.indexOf('async function handleInbound('), FN.indexOf('async function handleEcho('));
check(hi.indexOf("'hub_ingest_inbound'") < hi.indexOf('route(m, content.club_whatsapp)'), 'storage first (the RPC decides), then the route');
check(/if \(!s\.data\.active\) return \{ \.\.\.\(await optOut\(m, branch, test\)\), stored, cancel_word: 'no_active_booking' \};/.test(hi), 'a typed «إلغاء» without an active booking: today\'s opt-out');
check(/if \(!s\.ok\) \{[\s\S]{0,200}return \{ \.\.\.\(await optOut\(m, branch, test\)\), stored \};/.test(hi), 'the question cannot be stored → today\'s opt-out (a «إلغاء» is never lost)');
check(/if \(r\.kind === 'optout'\) return \{ \.\.\.\(await optOut\(m, branch, test\)\), stored \};/.test(hi), 'the opt-out words → the opt-out');
const oo = FN.slice(FN.indexOf('async function optOut('), FN.indexOf('/** a media file'));
check(/rpc<\{ ok: boolean; changed: boolean; profile_id: string \}>\('wa_opt_out', \{ p_phone: m\.from, p_test: test \}\)/.test(oo) && /if \(!r\.data\.changed\) return \{ kind: 'optout', ok: true, changed: false \};/.test(oo)
  && /text: \{ body: cleanParam\(content\.club_whatsapp\[L\]\.optout_reply\) \}/.test(oo) && /template: 'optout_reply'/.test(oo), 'the opt-out: wa_opt_out, ONE plain reply the first time (club.json → optout_reply), from the number written to');

// ── 4. the «إلغاء» flow ──
const cq = (s) => (COPY.match(/\*\*5\.1[\s\S]*?```\n([^\n]+)\n```\n```\n([^\n]+)\n```/) ?? []).slice(1);
const [qAr, qEn] = cq();
check(CLUB.ar.cancel_question === qAr && CLUB.en.cancel_question === qEn, `the question = copy.md §5.1 (AR + EN) — ${CLUB.ar.cancel_question}`);
check(/Buttons: «إيقاف رسائل العروض» · «إلغاء حجزي» \/ “Stop offer messages” · “Cancel my booking”/.test(COPY) && CLUB.ar.cancel_button_offers === 'إيقاف رسائل العروض' && CLUB.ar.cancel_button_booking === 'إلغاء حجزي'
  && CLUB.en.cancel_button_offers === 'Stop offer messages' && CLUB.en.cancel_button_booking === 'Cancel my booking', 'the button titles = copy.md §5.1');
const notice = COPY.match(/\| Change or cancel an existing booking \| «([^»]+)» \| “([^”]+)” \|/) ?? [];
check(CLUB.ar.cancel_booking_notice === notice[1] && CLUB.en.cancel_booking_notice === notice[2], 'the hand-off notice = copy.md §5 «Change or cancel an existing booking»');
for (const L of ['ar', 'en']) {
  const qq = cancelQuestion(CLUB, L);
  check(qq.buttons.length === 2 && qq.buttons.every((b) => [...b.title].length <= BUTTON_TITLE_MAX && !isOptOut(b.title) && b.id.startsWith('hubcw:')), `${L}: two buttons, ≤ ${BUTTON_TITLE_MAX} characters, never an opt-out word (spec §2.5 rule 12)`);
  const p = buttonsPayload('+966536622277', '+966500009901', qq.body, qq.buttons, 'log-1');
  check(p.type === 'interactive' && p.interactive.type === 'button' && p.interactive.body.text === qq.body && p.interactive.action.buttons.map((b) => b.reply.id).join() === 'hubcw:offers,hubcw:booking' && p.externalId === 'log-1' && p.from === '+966536622277', `${L}: the YCloud reply-buttons body`);
}
const tt = cancelTitles(CLUB);
check(tt.offers.has('ايقاف رسائل العروض') && tt.booking.has('cancel my booking'), 'the typed titles are matched normalised');
check(/when 'hub_cancel_word_wait_hours' then array\[1, 23\]/.test(MIG1) && /\('hub_cancel_word_wait_hours', '12'\)/.test(MIG1), 'the wait: 12 hours by default, 1–23 (inside the window)');
const tick = fnOf(MIG, 'hub_cancel_word_tick');
check(/internal\.hub_setting_int\('hub_cancel_word_wait_hours', 12\)/.test(tick) && /cancel_word_pending_at <= p_now - make_interval\(hours => v_wait\)/.test(tick), 'the job reads the wait from the setting');
check(/wa_opt_out_at = case when v_changed then p_now/.test(tick) && /marketing_hold_at = null, cancel_word_pending_at = null/.test(tick) && /'optout_reply', g\.id, q\.language, q\.branch, 'queued'/.test(tick), 'no answer: the opt-out as today, the hold ended, the existing reply queued from the question\'s number and language');
check(/select cron\.schedule\('hub-cancel-word', '\*\/5 \* \* \* \*', 'select public\.hub_cancel_word_tick\(\)'\);/.test(MIG), 'the 5-minute job hub-cancel-word');
const start = fnOf(MIG, 'hub_cancel_word_start');
check(/if not internal\.hub_active_booking\(p_phone, p_test\) then return jsonb_build_object\('active', false\); end if;/.test(start) && /marketing_hold_at = coalesce\(marketing_hold_at, now\(\)\), cancel_word_pending_at = now\(\)/.test(start)
  && /return jsonb_build_object\('active', true, 'started', false/.test(start), 'start: the hold at once, the question once (a second «إلغاء» sends nothing)');
const act = MIG.slice(MIG.indexOf('create function internal.hub_active_booking'), MIG.indexOf('$$;', MIG.indexOf('create function internal.hub_active_booking')));
check(/r\.status in \('request', 'confirmed'\)/.test(act) && /r\.check_out >= \(now\(\) at time zone 'Asia\/Riyadh'\)::date/.test(act) && /r\.phone = p_phone/.test(act), 'active booking = request or confirmed, same phone, check-out today or later (Asia/Riyadh)');
check(!/hub_inbox_on/.test(start) && !/hub_inbox_on/.test(tick), 'the «إلغاء» flow does not depend on «تخزين المحادثات» (its state is on the profile)');
const res = fnOf(MIG, 'hub_cancel_word_resolve');
check(/if p_only_pending and not v_pending then return/.test(res) && /if not v_pending then return jsonb_build_object\('ok', true, 'resolved', false, 'choice', 'booking'/.test(res), 'a typed answer counts only while waiting; a repeated «إلغاء حجزي» sends nothing twice');
check(/v_out := public\.wa_opt_out\(p_phone, p_test\);/.test(res), '«إيقاف رسائل العروض» = the opt-out exactly as today (wa_opt_out)');
check(/if \(!a\.data\.resolved \|\| !a\.data\.log_id\) return/.test(hi) && /textPayload\(m\.to!, m\.from, String\(content\.club_whatsapp\[L\]\.cancel_booking_notice\), a\.data\.log_id\)/.test(hi), 'the notice goes once, only when the question was waiting');
check(/'eyab_welcome', 'eyab_offer', 'optout_reply', 'cancel_question', 'cancel_booking_notice'/.test(MIG), 'the question and the notice are logged with the opt-out reply (no text, no phone)');

// ── 5. the sender ──
const noFetch = [];
globalThis.Deno = { env: { get: (k) => (k === 'YCLOUD_API_KEY' ? 'test-key' : undefined) } };
const realFetch = globalThis.fetch;
globalThis.fetch = async (u) => {
  noFetch.push(String(u));
  throw Object.assign(new Error('timeout'), { name: 'TimeoutError' });
};
const pl = textPayload('+966536622277', '+966500009901', 'نص', 'x');
const closed = await sendSession({ payload: pl, windowExpiresAt: new Date(Date.now() - 1000).toISOString(), test: false, log: null });
check(closed.status === 'failed' && closed.errorCode === 'window_closed' && noFetch.length === 0, 'the window closed: nothing sent, «window_closed»');
const tm = await sendSession({ payload: pl, windowExpiresAt: Date.now() + 3600e3, test: true, log: null });
check(tm.status === 'test' && tm.accepted && noFetch.length === 0, 'test mode: built and logged as test, YCloud never called');
// 30 Nov 2026 (Ahmed): a timeout is transient — tried again with backoff, at most 3 attempts (the waits skipped here)
const { __setSleep } = await import('../supabase/functions/booking-request/whatsapp-send.ts');
__setSleep(async () => {});
const to = await sendSession({ payload: pl, windowExpiresAt: Date.now() + 3600e3, test: false, log: null });
check(to.errorCode === 'timeout' && to.attempts === 3 && noFetch.filter((u) => u.includes('sendDirectly')).length === 3, 'a timeout: tried again, at most 3 attempts (30 Nov 2026)');
globalThis.fetch = realFetch;
check(windowOpen(Date.now() + 1000) && !windowOpen(null) && !windowOpen('') && !windowOpen('x'), 'windowOpen: future only');
let threw = 0;
for (const bad of [[], [{ id: 'a', title: 'x' }, { id: 'b', title: 'y' }, { id: 'c', title: 'z' }, { id: 'd', title: 'w' }], [{ id: 'a', title: 'x'.repeat(21) }], [{ id: 'a', title: 'x' }, { id: 'a', title: 'y' }], [{ id: 'A B', title: 'x' }]]) {
  try {
    buttonsPayload('+966536622277', '+966500009901', 'body', bad);
  } catch {
    threw++;
  }
}
check(threw === 5, 'reply buttons: 1–3, titles ≤ 20, unique ids — anything else refused before YCloud');
check(/sendSession\(\{\s+payload: buttonsPayload\(m\.to!, m\.from, q\.body, q\.buttons, s\.data\.log_id\),\s+windowExpiresAt: windowOf\(m\.sentAt\),/.test(hi), 'the question goes through the one sender, inside the window the «إلغاء» opened');

// ── 6. dedupe, echo, statuses, quality, storage off ──
const ing = fnOf(MIG, 'hub_ingest_inbound');
check(/if not internal\.hub_setting_bool\('hub_inbox_on'\) then return jsonb_build_object\('stored', false, 'reason', 'inbox_off'\); end if;/.test(ing.split('\n').slice(0, 20).join('\n')), 'storage off: the first thing the ingest checks — nothing stored');
check(/create unique index hub_messages_provider on public\.hub_messages \(channel_id, provider_message_id\) where provider_message_id is not null;/.test(MIG) && /idempotency_key text not null unique/.test(MIG), 'dedupe: the YCloud id unique per channel, the idempotency key unique');
check(/return \{ kind: 'inbound', stored: false, duplicate: true \};/.test(hi), 'a repeated delivery stops before the route (nothing runs twice)');
const echo = fnOf(MIG, 'hub_ingest_echo');
check(/'out', 'phone'/.test(echo) && /state = 'human',\s+owner_kind = 'phone'/.test(echo) && /waiting_since = null/.test(echo), 'echo: a «من الجوال» message; the conversation to staff, owner «الجوال» (T23)');
check(/handleEcho\(ev\.whatsappMessage, test, meta\)/.test(FN) && new RegExp(`'${EVENT_ECHO.replace(/\./g, '\\.')}'`).test(read('supabase/functions/_shared/hub/webhook.ts')), 'the router sends echoes to hub_ingest_echo');
const stat = fnOf(MIG, 'wa_status_update');
check(/update public\.whatsapp_messages/.test(stat) && /update public\.eyab_messages/.test(stat) && /update public\.hub_messages/.test(stat) && /w\.direction = 'out'/.test(stat), 'statuses: all three logs, forward only (an inbound row never moves)');
const qual = fnOf(MIG, 'hub_quality_update');
check(/insert into public\.hub_alerts \(kind, unit_id, payload\)\s+values \('quality_drop'/.test(qual) && /on conflict do nothing/.test(qual) && /site_deploy_alert_recipients/.test(qual), 'quality below High: one open alert, the active admins\' addresses');
check(new RegExp(`'${EVENT_QUALITY.replace(/\./g, '\\.')}'`).test(read('supabase/functions/_shared/hub/webhook.ts')) && /if \(test \|\| !q\.phone\) return/.test(FN) && /hubQualityMail\(content,/.test(FN), 'quality: a QA event never writes the channel; the email from the shared layout');

const qm = hubQualityMail(C, { unit_name: 'فرع طريق المطار', address: '+966536622277', rating: 'YELLOW', at: '2026-11-13T10:10:00Z' });
// the wording approved by Ahmed on 13 Nov 2026 (copy.md §7 row 4) — every detail in scripts/hub-email-check.mjs
check(qm.subject === 'جودة رقم واتساب — فرع طريق المطار — AR-HUB-20261113' && /AR-HUB-/.test(qm.subject), `the quality email: its subject carries AR-HUB- (the mailbox filter) — ${qm.subject}`);
check(qm.text.includes('«متوسط»') && qm.text.includes('/assistant') && /<html[^>]*lang="ar"/.test(qm.html) && /@media print/.test(qm.html), 'the quality email: the rating in Arabic, the link to «إعدادات المساعد», the shared layout and its print sheet');

// ── 7. «تحديث أحداث الاستقبال» ──
const two = ['whatsapp.inbound_message.received', 'whatsapp.message.updated'];
const mm = mergeEvents(two);
check(JSON.stringify(mm.events) === JSON.stringify([...two, ...HUB_ADD_EVENTS]) && JSON.stringify(mm.added) === JSON.stringify(HUB_ADD_EVENTS), 'the merge adds the two hub events and keeps both it had');
check(mergeEvents([...two, ...HUB_ADD_EVENTS]).added.length === 0, 'already there: nothing to add (no update)');
check(mergeEvents(['x.custom', ...two]).events.includes('x.custom'), 'an event added by hand at YCloud is kept');
check(eventsKept(two, [...two, ...HUB_ADD_EVENTS]) && !eventsKept(two, HUB_ADD_EVENTS) && !eventsKept(two, two) && !eventsKept(two, null), 'the answer must keep every event and hold the new ones');
check(JSON.stringify(eventsOf({ enabledEvents: ['a.b', 'a.b', 'c.d'] })) === '["a.b","c.d"]' && JSON.stringify(eventsOf({ enabledEvents: [{ type: 'a.b' }] })) === '["a.b"]' && eventsOf({}) === null, 'eventsOf: strings or objects; none → null');
check(isOurEndpoint({ url: 'https://wwzxwettsuwtakwwbfly.supabase.co/functions/v1/wa-automation?hook=0123456789abcdef0123456789abcdef' }) && !isOurEndpoint({ url: 'https://example.com/hook' }), 'only our endpoint (wa-automation) is ever changed');
check(JSON.stringify(eventsPatchBody(['a'])) === '{"enabledEvents":["a"]}' && webhookEndpointUrl('we_1') === 'https://api.ycloud.com/v2/webhookEndpoints/we_1', 'the PATCH carries the events only, to that endpoint');
const store = fnOf(MIG, 'hub_webhook_events_store');
check(/if not \(coalesce\(p_after, '\{\}'\) @> coalesce\(p_before, '\{\}'\)\) then raise exception 'hub_webhook_events_removed'/.test(store) && /insert into public\.audit_log/.test(store), 'the database refuses a removed event and audits the change');

// ── 8. H3 (13 Nov 2026): «إرسال عند رد الضيف» — the held answer goes ONCE, on the guest's next message or the quick-reply tap ──
{
  const tsFn = (src, name) => {
    const i = src.indexOf(`async function ${name}(`);
    return i < 0 ? '' : src.slice(i, src.indexOf('\n}\n', i) + 2);
  };
  const MIG3 = read('supabase/migrations/20261113300000_guest_hub_inbox.sql');
  const T3 = read('supabase/tests/guest_hub_inbox.sql');
  const { HUB_REPLY_READY_PAYLOAD } = await import('../supabase/functions/_shared/hub/send.ts');
  const hi3 = tsFn(FN, 'handleInbound');
  const iStored = hi3.indexOf('stored = true;');
  const iRelease = hi3.indexOf('await releaseHeld(convId)');
  const iDup = hi3.indexOf("if (first.ok ? !first.data : again) return { kind: 'inbound', stored: false, duplicate: true }");
  const iRoute = hi3.indexOf('const r = route(m, content.club_whatsapp);');
  check(iDup > 0 && iStored > iDup && iRelease > iStored && iRelease < iRoute, 'the held answers are released only after the guest\'s message is STORED — a repeated delivery (duplicate) returns before, never releasing twice');
  const rel = tsFn(FN, 'releaseHeld');
  check(/rpc<[\s\S]*?>\(\s*'hub_held_claim', \{ p_conversation: conversation \}\)/.test(rel) && /sendSession\(\{ payload: textPayload\(c\.data\.from!, c\.data\.to!, h\.body, h\.id\), windowExpiresAt: c\.data\.window_expires_at \?\? null, test: !!c\.data\.test, log: null \}\)/.test(rel)
    && /rpc\('hub_send_finish', \{ p_message: h\.id,/.test(rel), 'releaseHeld: the database claims them (held → queued, once), each goes inside the new window, its outcome recorded');
  check(!/retry/i.test(rel), 'releaseHeld: never retried by itself');
  const claim = MIG3.slice(MIG3.indexOf('create function public.hub_held_claim'), MIG3.indexOf('\n$$;', MIG3.indexOf('create function public.hub_held_claim')));
  check(/with x as \(update public\.hub_messages set status = 'queued' where conversation_id = c\.id and status = 'held' returning id, body, created_at\)/.test(claim) && /for update;/.test(claim),
    'hub_held_claim: one atomic held → queued under the conversation\'s lock (two deliveries cannot both send it)');
  check(/when not ch\.sending_enabled then 'sending_off' when g\.hub_blocked_at is not null then 'blocked'/.test(claim) && /when not \(c\.window_expires_at > now\(\)\) then 'window_closed'/.test(claim),
    'hub_held_claim: nothing goes from a number switched off, to a blocked number, or outside the window');
  check(/S12 the guest''s tap opens the window: the held answer is handed back ONCE/.test(T3) && /S11 nothing is released before the guest writes/.test(T3), 'the SQL proof (guest_hub_inbox.sql S11–S12) exists');
  // the quick reply «متابعة المحادثة» of hub_reply_ready arrives as a template button: just a guest message — never an
  // opt-out, never a hub button by id; stored, it releases the held answer like any message
  const tap = parseInbound({ id: 'YC-TAP-1', from: '966500009301', to: '966536622277', type: 'button', button: { text: 'متابعة المحادثة', payload: HUB_REPLY_READY_PAYLOAD }, sendTime: '2026-11-13T20:00:00Z' });
  check(tap.kind === 'button_reply' && tap.buttonSource === 'template' && tap.buttonId === HUB_REPLY_READY_PAYLOAD && tap.text === 'متابعة المحادثة', 'the quick-reply tap parses as a template button reply');
  check(route(tap, C.club_whatsapp).kind === 'none', `the quick-reply tap is no opt-out and no hub button: route = ${route(tap, C.club_whatsapp).kind}`);
  const tapEn = parseInbound({ id: 'YC-TAP-2', from: '966500009301', to: '966536622277', type: 'button', button: { text: 'Continue the chat', payload: HUB_REPLY_READY_PAYLOAD } });
  check(route(tapEn, C.club_whatsapp).kind === 'none' && !isOptOut('متابعة المحادثة') && !isOptOut('Continue the chat'), 'the English tap too; neither title is an opt-out word');
  check(!/^hub/.test(HUB_REPLY_READY_PAYLOAD) || !HUB_REPLY_READY_PAYLOAD.startsWith('hubcw:'), 'the payload is not the «إلغاء» question\'s');
  // echoes while «تخزين المحادثات» is off: acknowledged, logged by the reason only
  check(/else if \(!r\.data\.stored\) console\.log\('wa-automation: echo acknowledged', r\.data\.reason \?\? ''\);/.test(tsFn(FN, 'handleEcho')), 'an echo while storage is off is acknowledged and logged by its reason only');
}

// ── 9. H4 step 0b (14 Nov 2026): a reply from the phone counts as a staff answer, exactly like one from the inbox ──
// «بانتظار موظف», the sidebar badge and the 30-minute email all key on waiting_since; the echo clears it the way
// hub_send_finish does for an inbox reply, and the trigger resets escalated_at with it (one email per waiting period).
{
  const MIG3 = read('supabase/migrations/20261113300000_guest_hub_inbox.sql');
  const T3 = read('supabase/tests/guest_hub_inbox.sql');
  const finish = fnOf(MIG3, 'hub_send_finish');
  check(/first_response_at = coalesce\(first_response_at, case when waiting_since is not null then v_at end\),\s+waiting_since = null/.test(echo)
    && /first_response_at = coalesce\(first_response_at, case when waiting_since is not null then now\(\) end\), waiting_since = null/.test(finish),
    'a phone reply clears waiting_since and sets the first response exactly as an inbox reply does');
  check(/c\.state = 'human' and c\.waiting_since is not null as t_waiting/.test(MIG3), '«بانتظار موظف» = with staff AND waiting_since set');
  check(/where c\.state = 'human' and c\.waiting_since is not null and g\.hub_blocked_at is null/.test(fnOf(MIG3, 'hub_inbox_badge')), 'the sidebar badge counts waiting_since only');
  check(/c\.waiting_since is not null and c\.escalated_at is null/.test(fnOf(MIG3, 'hub_escalations_claim')), 'the waiting email claims only a conversation still waiting');
  check(/if tg_op = 'UPDATE' and new\.waiting_since is distinct from old\.waiting_since then new\.escalated_at := null; end if;/.test(MIG3), 'escalated_at resets with waiting_since (a new period may email once)');
  for (const name of ['P1 the phone reply clears waiting_since', 'P2 … out of «بانتظار موظف»', 'P3 … and no «محادثة بانتظار الرد» email', 'P6 a phone reply after the email']) {
    check(T3.includes(name), `the SQL test «${name}» exists`);
  }
}

// ── 10. H6 gaps (14 Nov 2026): an automatic message from the phone (the WhatsApp Business app's greeting or away
// message) is «رسالة تلقائية من الجوال» once its text is saved for that number — never a staff answer ──
{
  const G = read('supabase/migrations/20261114600000_guest_hub_gaps.sql');
  const T3 = read('supabase/tests/guest_hub_inbox.sql');
  const echo6 = fnOf(G, 'hub_ingest_echo');
  check(/v_auto := v_kind = 'text' and exists \(select 1 from public\.hub_phone_auto_texts a where a\.channel_id = ch\.id and a\.body = internal\.hub_auto_text\(p ->> 'body'\)\)/.test(echo6),
    'an echo is automatic only when its text (trimmed, line ends unified) equals a saved text of THAT number');
  const early = echo6.indexOf('if v_auto then');
  check(early > 0 && early < echo6.indexOf("'phone_reply'") && early < echo6.indexOf('waiting_since = null') && /case when v_auto then 'phone_auto' else 'phone' end/.test(echo6),
    '… stored with author phone_auto, then nothing else: no hand-off (T23), no owner «الجوال», the wait and its email kept');
  check(/execute function internal\.hub_unit_mode_guard|new\.author in \('staff', 'phone'\)/.test(read('supabase/migrations/20261114400000_guest_hub_lab.sql')) && !/author in \([^)]*phone_auto/.test(read('supabase/migrations/20261114400000_guest_hub_lab.sql')),
    '… never a draft card (the job trigger takes staff and phone replies only)');
  const claim = fnOf(read('supabase/migrations/20261114300000_guest_hub_topic_labels.sql'), 'hub_turn_claim');
  check(/v_first := not exists \(select 1 from public\.hub_messages m where m\.conversation_id = c\.id and m\.direction = 'out' and m\.kind <> 'note'/.test(claim) && !/v_first := not exists[^;]*author/.test(claim),
    '… and an automatic greeting already sent means the first reply carries no greeting line (first_reply counts every outbound message)');
  const add = fnOf(G, 'hub_phone_auto_add');
  check(/if not internal\.is_system_admin\(\) then raise exception 'hub_system_admin_only'/.test(add) && /m\.author not in \('phone', 'phone_auto'\) or m\.kind <> 'text'/.test(add)
    && /internal\.begin_batch\(\)/.test(add) && /set author = 'phone_auto'\s+where channel_id = m\.channel_id and direction = 'out' and author = 'phone'/.test(add),
    '«رسالة تلقائية من الجوال»: the system admin, a text sent from the phone, audited; the messages already stored with it are marked (metadata only)');
  check(/if not internal\.is_system_admin\(\)/.test(fnOf(G, 'hub_phone_auto_remove')) && /internal\.audit\('id', 'channel_id', 'body'\)/.test(G), 'the remove is the system admin\'s, every change audited');
  check(/author in \('guest', 'assistant', 'staff', 'phone', 'phone_auto', 'system'\)/.test(G), 'the author phone_auto is allowed');
  const inbox = read('admin/src/pages/Inbox.tsx');
  check(/m\.author === 'phone' && m\.kind === 'text' && sysAdmin/.test(inbox) && /useSession\(\)\.me\?\.role === 'admin'/.test(inbox), 'the inbox offers it to the system admin on a phone text only');
  for (const name of ['X1 before its text is saved', 'X3 the system admin saves its exact text', 'X4 an echo equal to a saved text', 'X5 … and changes nothing else', 'X6 … so «محادثة بانتظار الرد» still goes', 'X9 the system admin removes it']) {
    check(T3.includes(name), `the SQL test «${name}» exists`);
  }
}

// ── the SQL proof exists and runs in CI ──
for (const name of ['N6 a repeated event', 'E1 an echo', 'S2 read stays read', 'C8 after 12 hours', 'H2 a queued «إياب» offer to a held member', 'I1 «تخزين المحادثات» off', 'T1 text older than 12 months', 'R2 Airport Road reception sees Airport Road only']) {
  check(TESTS.includes(name), `the SQL test «${name}» exists`);
}
check(/guest_hub_ingest\.sql/.test(WF) && /guest_hub_retention\.sql/.test(WF), 'server-checks.yml runs guest_hub_ingest.sql and guest_hub_retention.sql');

// D (H6 pass 4): an echo of a tap on one of our buttons keeps its title, id and the message it answers
{
  const e1 = parseEcho({ id: 'yc-1', from: '+966536622277', to: '+966500009901', type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'hubq:book', title: 'حجز إقامة' } }, context: { wamid: 'wamid.ours' }, sendTime: '2026-11-14T18:47:38Z' });
  check(e1.kind === 'interactive' && e1.payload.button_title === 'حجز إقامة' && e1.payload.button_id === 'hubq:book' && e1.payload.context_id === 'wamid.ours' && e1.text === '',
    `an interactive button-reply echo: title, id, context — ${JSON.stringify(e1.payload)}`);
  const e2 = parseEcho({ id: 'yc-2', from: '+966536622277', to: '+966500009901', type: 'interactive', sendTime: '2026-11-14T18:47:51Z' });
  check(e2.kind === 'interactive' && !e2.payload.button_title && !e2.payload.context_id, 'an interactive echo with no detail: nothing invented (the database decides by the time and our last buttons)');
  const P4 = readFileSync(new URL('../supabase/migrations/20261114900000_guest_hub_pass4.sql', import.meta.url), 'utf8');
  check(P4.includes("'ضغطة زر من الجوال'") && P4.includes("v_kind in ('interactive', 'text')") && P4.includes("interval '10 minutes'") && P4.includes("'tap', true"),
    'the database: a tap on our buttons within 10 minutes is the note «ضغطة زر من الجوال», never T23');
}

if (fails.length) {
  for (const f of fails) console.error(`✗ ${f}`);
  console.error(`hub-webhook-check: ${fails.length} of ${n} failed`);
  process.exit(1);
}
console.log(`hub-webhook-check: ${n} checks passed`);
