// Multi-room booking — the production smoke on a QA conversation (Ahmed, 16 Dec 2026: «2 rooms of one type → the summary →
// the request is created; reception sees «غرفتان»; then cancel the test request and confirm both rooms are released»).
//   node scripts/hub-multiroom-smoke.mjs --production
// A QA conversation (is_test, a fictional +1 555 number) on Shafa Road; every turn is hub-agent's qa-turn (header
// x-armada-test = BOOKING_TEST_TOKEN read from .env in memory) with the understanding stubbed (no model call) and
// `multi_room: true` — while «حجز أكثر من غرفة في المحادثة» is OFF only such a conversation may book (migration
// 20261216300000). The rooms are TEST requests (is_test, no room taken): the guest template is built and logged as test,
// never sent; the reception email goes to Resend's test sink; no staff WhatsApp alert exists for a test booking (the
// alert's line is read from internal.hub_multi_room_line). The script prints what it finds and the reservation ids for
// the cancellation step (done separately through SQL). Keys are read in memory only and never printed or written.
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const PROD = 'wwzxwettsuwtakwwbfly';
if (!process.argv.includes('--production')) {
  console.error('hub-multiroom-smoke: pass --production (the deliberate live check; a QA conversation only)');
  process.exit(2);
}
const env = Object.fromEntries(readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
if (!env.BOOKING_TEST_TOKEN || !String(env.SUPABASE_URL ?? '').includes(PROD)) {
  console.error('hub-multiroom-smoke: BOOKING_TEST_TOKEN / the production SUPABASE_URL missing in .env');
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
  console.error('hub-multiroom-smoke: the service key could not be read from the CLI');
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
const PHONE = `+1555019${String(Math.floor(Math.random() * 9000) + 1000)}`;
const U = (o) => JSON.stringify({ kind: 'booking', sensitive: null, ack_only: false, intents: ['stay_booking'], topics: ['booking_new'], new_topic_hint: null, branch: null,
  check_in: null, check_out: null, nights: null, dates_text: null, dates_calendar: null, room_type: null, breakfast: null, adults: null, children: null, child_ages: null,
  extra_beds: null, rooms_count: null, rooms_mixed: null, guest_name: null, booking_ref: null, language: 'ar', complaint: false, confidence: { kind: 0.95, intents: 0.95 }, ...o });
let conv = null;
async function turn(kind, body, payload, stub) {
  const ing = await rpc('hub_ingest_inbound', { p: { channel: SHAFA, phone: PHONE, provider_id: `qa-mr-${randomUUID()}`, kind, body, payload: payload ?? {}, profile_name: 'QA multi-room', is_test: true } });
  if (!ing?.stored) throw new Error(`not stored: ${JSON.stringify(ing).slice(0, 160)}`);
  conv = ing.conversation_id;
  const q = await rpc('hub_turn_queue', { p_conversation: conv, p_message: ing.message_id });
  const tid = q?.turn_id ?? q?.turn ?? q?.id;
  if (!tid) throw new Error(`no turn: ${JSON.stringify(q).slice(0, 160)}`);
  const res = await fetch(`${URL_}/functions/v1/hub-agent`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-armada-test': env.BOOKING_TEST_TOKEN },
    body: JSON.stringify({ action: 'qa-turn', turn: tid, stub: stub ?? {}, multi_room: true }) });
  const out = await res.json().catch(() => ({}));
  const msgs = await rest(`hub_messages?select=body,payload,created_at&conversation_id=eq.${conv}&direction=eq.out&order=created_at.desc&limit=4`);
  return { status: out?.status, msgs: msgs.reverse() };
}
const show = (label, t) => {
  console.log(`\n── ${label} (turn ${t.status})`);
  for (const m of t.msgs.slice(-2)) console.log(`${m.body}\n   [${((m.payload?.buttons ?? []).map((b) => `${b.title} · ${String(b.id).split(':').slice(0, 2).join(':')}`)).join(' | ')}]`);
};
const buttonsOf = (t) => t.msgs.flatMap((m) => m.payload?.buttons ?? []);

const t1 = await turn('text', 'أبي أحجز غرفتين بسرير كينج في طريق الشفا من 27 إلى 29 ديسمبر لأربعة أشخاص بالغين بدون إفطار باسم اختبار متعدد', null,
  { understand: U({ branch: 'shafa-road', check_in: '2026-12-27', check_out: '2026-12-29', arrival_text: '27 ديسمبر', departure_text: '29 ديسمبر', adults: 4, rooms_count: 2,
    room_type: 'king-room', breakfast: 'without', guest_name: 'اختبار متعدد' }) });
show('1. the request with every detail', t1);
let last = t1;
for (let i = 0; i < 4; i++) {
  const b = buttonsOf(last);
  const confirm = b.find((x) => String(x.id).startsWith('hub:confirm:'));
  const book = b.find((x) => String(x.id).startsWith('hub:book:') && String(x.id).split(':')[3] === 'king-room') ?? b.find((x) => String(x.id).startsWith('hub:book:'));
  const tap = confirm ?? book;
  if (!tap) break;
  last = await turn('button_reply', tap.title, { button_id: tap.id }, {});
  show(`${i + 2}. tap «${tap.title}»`, last);
  if (confirm) break;
}
const ref = (/AR-\d{8}-[A-Z0-9]{4,8}/.exec(last.msgs.map((m) => m.body).join('\n')) ?? [])[0] ?? null;
console.log(`\nconversation ${conv}`);
if (!ref) {
  console.log('no request reference in the last reply');
  process.exit(1);
}
const rows = await rest(`reservations?select=id,ref,group_ref,group_size,group_no,status,is_test,fallback_reason,booking_source,room_name_ar&group_ref=eq.${ref}&order=group_no`);
console.log(JSON.stringify(rows.map((r) => ({ id: r.id, group_no: r.group_no, size: r.group_size, status: r.status, is_test: r.is_test, reason: r.fallback_reason, source: r.booking_source, room: r.room_name_ar }))));
const wa = await rest(`whatsapp_messages?select=template,status,created_at&ref=eq.${ref}`).catch(() => []);
console.log(`guest template rows: ${JSON.stringify(wa)}`);
