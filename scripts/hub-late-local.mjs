// Late guest messages and Meta's deliveries, end to end (Ahmed, 27 Dec 2026 — DECISIONS.md 2026-12-27 «Late messages, and three
// follow-ups of the stall»): wa-automation and social-inbound served as written, a real database with every migration of this
// commit, events signed as YCloud and Meta sign them. No YCloud, Meta or model key exists here: nothing can be sent.
//   W. a batch of old WhatsApp messages of many guests in random order, each delivered twice, side by side — nobody replied, a
//      colleague replied after them, between them, before them (the phone's echoes in the same shuffled batch); an old booking
//      button, an old «إلغاء» with and without a booking, an old «إيقاف»; then an on-time message; ONE alert for the batch;
//   S. the same on Instagram and Messenger;
//   P. the database's API really paused (docker, local only): Meta is answered 503 within 5 seconds for a message, a staff
//      reply, a comment, a status and an unsend, 401 for a forged signature; unpaused and delivered again → each of them once.
// LOCAL by default (CI: .github/workflows/server-checks.yml, job staff-path); `--branch-ref <ref>` runs W on a PREVIEW branch
// where this tree's wa-automation is deployed (its keys stay in memory). Production is refused (CLAUDE.md §11). Fictional numbers.
//   META_APP_SECRET=… node scripts/hub-late-local.mjs            |  node scripts/hub-late-local.mjs --branch-ref <ref>
import { spawnSync } from 'node:child_process';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const PROD = 'wwzxwettsuwtakwwbfly';
const at = process.argv.indexOf('--branch-ref');
const REF = at > 0 ? process.argv[at + 1] ?? '' : null;
let FN = (process.env.FN_URL || 'http://127.0.0.1:54321/functions/v1').replace(/\/$/, '');
let sql;
let close = async () => {};
if (REF !== null) {
  if (!/^[a-z]{20}$/.test(REF) || REF === PROD) {
    console.error('hub-late-local: name a preview branch — the production project is never a target');
    process.exit(2);
  }
  const r = spawnSync('npx', ['--yes', 'supabase@2.120.0', '--experimental', 'branches', 'get', REF, '-o', 'json'], { encoding: 'utf8', shell: true });
  const b = JSON.parse(r.stdout.slice(r.stdout.indexOf('{')));
  if (String(b.POSTGRES_URL_NON_POOLING).includes(PROD) || !String(b.SUPABASE_URL).includes(REF)) {
    console.error('hub-late-local: refused — these values do not name the preview branch');
    process.exit(2);
  }
  const pg = createRequire('F:/armada-scratch/pgtool/package.json')('pg');
  const c = new pg.Client({ connectionString: b.POSTGRES_URL_NON_POOLING, ssl: { rejectUnauthorized: true, ca: readFileSync('F:/armada-scratch/pgtool/supabase-root-2021.crt', 'utf8') } });
  await c.connect();
  FN = `${b.SUPABASE_URL}/functions/v1`;
  sql = async (q) => {
    const x = await c.query(q);
    const last = Array.isArray(x) ? x.at(-1) : x;
    const v = last.rows?.[0] ? Object.values(last.rows[0])[0] : null;
    return v === null || typeof v === 'string' ? v ?? '' : v instanceof Date ? v.toISOString() : JSON.stringify(v);
  };
  close = () => c.end();
} else {
  const DB_URL = process.env.DB_URL || 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
  for (const u of [DB_URL, FN]) {
    if (!['127.0.0.1', 'localhost', '::1'].includes(new URL(u).hostname)) {
      console.error(`hub-late-local: refused — ${new URL(u).hostname} is not local`);
      process.exit(2);
    }
  }
  sql = async (q) => {
    const r = spawnSync('psql', [DB_URL, '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', q], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`psql: ${String(r.stderr).slice(0, 400)}`);
    return r.stdout.trim();
  };
}
const json = async (q) => {
  const t = await sql(q);
  return t ? JSON.parse(t) : null;
};
let n = 0;
const fails = [];
const check = (ok, msg, detail = '') => {
  n++;
  console.log(`${ok ? '✓' : '✗'} ${msg}${!ok && detail ? ` — ${String(detail).slice(0, 700)}` : ''}`);
  if (!ok) fails.push(msg);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const wait = async (fn, ms) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(300)) {
    const v = await fn();
    if (v) return v;
  }
  return null;
};
const START = new Date().toISOString();
const agoIso = (min) => new Date(Date.now() - min * 60_000).toISOString();
const run = String(1000 + Math.floor(Math.random() * 8999));
let seq = 0;
const phone = () => `+1555${run}${String(++seq).padStart(4, '0')}`;
const user = () => `93${run}${String(++seq).padStart(10, '0')}`;

// ── setup ──
const secret = `whsec_qa${randomBytes(16).toString('hex')}`;
const IG = '17800000000000001';
const PAGE = '100000000000001';
await sql(`alter table public.settings disable trigger user;
  update public.settings set value = 'true' where key in ('hub_inbox_on', 'hub_assistant_on');
  update public.settings set value = '20' where key = 'hub_budget_daily_usd';
  update public.settings set value = '200' where key = 'hub_budget_monthly_usd';
  update public.settings set value = '15' where key = 'hub_late_minutes';
  alter table public.settings enable trigger user;
  alter table public.hub_units disable trigger user;
  update public.hub_units set assistant_mode = 'licensed' where key in ('airport-road', 'social');
  update public.hub_units set social_mode = 'live' where key = 'social';
  alter table public.hub_units enable trigger user;
  update public.hub_channels set verified_at = now(), sending_enabled = true where provider <> 'meta';
  update public.hub_team_branches set standby_on = false where branch_slug is not null;
  update public.hub_handoffs set created_at = created_at - interval '1 hour', closed_at = coalesce(closed_at, now()) where reason = 'late_messages';
  delete from public.hub_staff_slots where branch_slug = 'airport-road';
  insert into public.hub_staff_slots (branch_slug, position, name, phone, role, days, start_time, end_time, active, consent_at)
    values ('airport-road', 1, 'زميل', '+15559990001', 'staff', '{0,1,2,3,4,5,6}', (now() at time zone 'Asia/Riyadh' - interval '2 hours')::time, (now() at time zone 'Asia/Riyadh' + interval '2 hours')::time, true, now());
  select public.hub_social_channels_store('{"page_id": "${PAGE}", "page_name": "QA Page", "ig_id": "${IG}", "ig_username": "qa_ig"}'::jsonb);
  select public.wa_webhook_save('qa-late-endpoint', '${secret}', array['whatsapp.inbound_message.received', 'whatsapp.message.updated', 'whatsapp.smb.message.echoes'], null);`);
const hookToken = await sql('select public.wa_hook_token()');
const NUM = await sql(`select ch.address from public.hub_channels ch join public.hub_units u on u.id = ch.unit_id where u.key = 'airport-road'`);
check(!!hookToken && /^\+9665/.test(NUM), 'setup: the webhook token and the Airport Road number');

// ── the deliveries, as YCloud and Meta make them: an error → the same event again ──
const wa = (from, min, message, id = `qlt${randomUUID().slice(0, 12)}`) => ({ id, to: 'wa', raw: JSON.stringify({ id: `evt_${id}`, type: 'whatsapp.inbound_message.received', apiVersion: 'v2', createTime: new Date().toISOString(),
  whatsappInboundMessage: { id, wamid: `wamid.${id}`, wabaId: 'qa', from, customerProfile: { name: 'QA Guest' }, to: NUM, sendTime: agoIso(min), ...(typeof message === 'string' ? { type: 'text', text: { body: message } } : message) } }) });
const waEcho = (to, min, id = `qle${randomUUID().slice(0, 12)}`) => ({ id, to: 'wa', raw: JSON.stringify({ id: `evt_${id}`, type: 'whatsapp.smb.message.echoes', apiVersion: 'v2', createTime: new Date().toISOString(),
  whatsappMessage: { id, wamid: `wamid.${id}`, wabaId: 'qa', from: NUM, to, sendTime: agoIso(min), createTime: agoIso(min), type: 'text', text: { body: 'أهلًا بك، معك الاستقبال.' } } }) });
const account = (o) => (o === 'page' ? PAGE : IG);
const meta = (object, events, changes) => ({ to: 'meta', raw: JSON.stringify({ object, entry: [{ id: account(object), time: Date.now(), ...(events ? { messaging: events } : {}), ...(changes ? { changes } : {}) }] }) });
const mIn = (object, u, min, text, mid = `m_${randomUUID()}`) => ({ mid, ev: { sender: { id: u }, recipient: { id: account(object) }, timestamp: Date.now() - min * 60_000, message: { mid, text } } });
const mEcho = (object, u, min, mid = `m_${randomUUID()}`) => ({ mid, ev: { sender: { id: account(object) }, recipient: { id: u }, timestamp: Date.now() - min * 60_000, message: { mid, text: 'أهلًا بك.', is_echo: true } } });
async function post(e, forged = false) {
  const t0 = Date.now();
  const s = Math.floor(t0 / 1000);
  const res = e.to === 'wa'
    ? await fetch(`${FN}/wa-automation?hook=${encodeURIComponent(hookToken)}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'ycloud-signature': `t=${s},s=${createHmac('sha256', forged ? 'x' : secret).update(`${s}.${e.raw}`).digest('hex')}` }, body: e.raw })
    : await fetch(`${FN}/social-inbound`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': `sha256=${createHmac('sha256', forged ? 'x' : process.env.META_APP_SECRET ?? '').update(e.raw).digest('hex')}` }, body: e.raw });
  await res.text();
  return { status: res.status, ms: Date.now() - t0 };
}
async function deliver(e) {
  for (let i = 0; i < 8; i++) {
    const r = await post(e).catch(() => ({ status: 0 }));
    if (r.status === 200) return true;
    await sleep(500 + 500 * i);
  }
  return false;
}
async function flood(events, width = 6) {
  const todo = events.map((e) => [Math.random(), e]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  let bad = 0;
  await Promise.all(Array.from({ length: width }, async () => { for (let e = todo.shift(); e; e = todo.shift()) if (!(await deliver(e))) bad++; }));
  return bad;
}
/** the end of one guest's conversation */
const END = (where) => `select jsonb_build_object('conversations', count(distinct c.id), 'in', count(*) filter (where m.direction = 'in'), 'late', count(*) filter (where m.is_late), 'staff', count(*) filter (where m.author = 'phone'),
    'ours', count(*) filter (where m.author in ('assistant', 'system') and m.kind <> 'note'), 'late_min', round(extract(epoch from now() - max(c.late_since)) / 60), 'waiting', bool_or(internal.hub_is_waiting(c)),
    'turns', (select count(*) from public.hub_turns t where t.conversation_id = any (array_agg(c.id))))
  from public.hub_conversations c join public.hub_messages m on m.conversation_id = c.id join public.guest_profiles g on g.id = c.guest_profile_id where ${where}`;
const endWa = (p) => json(END(`g.phone = '${p}'`));
const endSo = (u) => json(END(`g.id in (select guest_profile_id from public.hub_conversations x where internal.hub_social_user(x) = '${u}')`));
const near = (v, want) => (want === null ? v === null : v !== null && Math.abs(v - want) <= 6);
const SHAPES = [['nobody replied', [], 200, true], ['a colleague replied after them', [60], null, false], ['between the second and the third', [120], 100, true], ['before them', [300], 200, true]];

// the function keeps the signing secret it knew and asks for a changed one at most every 30 seconds (hook.ts): wait for ours
{
  const warm = { to: 'wa', raw: JSON.stringify({ id: `evt_${randomUUID().slice(0, 8)}`, type: 'whatsapp.message.updated', apiVersion: 'v2', createTime: new Date().toISOString(),
    whatsappMessage: { id: `qawarm${randomUUID().slice(0, 12)}`, wamid: 'wamid.qawarm', status: 'delivered', from: NUM, to: phone(), wabaId: 'qa' } }) };
  check(!!(await wait(async () => (await post(warm).catch(() => ({ status: 0 }))).status === 200, 45_000)), 'setup: the function knows the signing secret');
}

// ═══ W — WhatsApp ═══
{
  const guests = SHAPES.flatMap((s) => [phone(), phone(), phone()].map((p) => ({ p, s })));
  const events = guests.flatMap(({ p, s }) => [wa(p, 200, 'كم سعر الغرفة الليلة؟'), wa(p, 150, 'هل من رد؟'), wa(p, 100, 'أبغى أحجز'), ...s[1].map((m) => waEcho(p, m))]);
  const t0 = Date.now();
  const bad = await flood([...events, ...events]);
  await sleep(2500);
  check(bad === 0, `W1 ${events.length} old events of ${guests.length} guests, each delivered twice, in random order, six at a time: all taken (${Math.round((Date.now() - t0) / 1000)} s)`, `${bad} not taken`);
  for (const [what, echoes, late, waiting] of SHAPES) {
    const ends = [];
    for (const g of guests.filter((x) => x.s[0] === what)) ends.push(await endWa(g.p));
    check(ends.every((e) => e.conversations === 1 && e.in === 3 && e.late === 3 && e.staff === echoes.length && e.ours === 0 && e.turns === 0 && near(e.late_min, late) && e.waiting === waiting),
      `W2 ${what}: every message once and marked, no turn, nothing from us — ${waiting ? `waiting since the message of ${late} minutes ago` : 'nobody waits'}`, JSON.stringify(ends));
  }
  // old buttons and words
  const [btn, booked, free, stop] = [phone(), phone(), phone(), phone()];
  const res = await sql(`insert into public.reservations (ref, branch, room_type_id, status, guest_name, phone, check_in, check_out, adults, children, breakfast, total, is_test, created_at)
    select 'AR-20991231-' || upper(substr(md5(random()::text), 1, 4)), 'airport-road', rt.id, 'request', 'ضيف تجربة', '${booked}', internal.riyadh_today() + 3, internal.riyadh_today() + 5, 2, 0, 'without', 400, false, now() - interval '2 days'
      from public.room_types rt where rt.branch = 'airport-road' order by rt.slug limit 1 returning id`);
  const ref = await sql(`select ref from public.reservations where id = '${res}'`);
  const before = await sql('select count(*) from public.reservations');
  const tap = (id, title) => ({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title } } });
  const odd = [wa(btn, 240, tap(`hub:confirm:${randomUUID()}:1`, 'إرسال طلب الحجز')), wa(booked, 240, 'إلغاء'), wa(booked, 235, tap(`hubcx:yes:${ref}`, 'نعم، ألغِ الحجز')), wa(free, 240, 'إلغاء'), wa(stop, 240, 'إيقاف')];
  const bad2 = await flood([...odd, ...odd]);
  await sleep(2500);
  const [e1, e2, e3, e4] = [await endWa(btn), await endWa(booked), await endWa(free), await endWa(stop)];
  const prof = (p) => json(`select jsonb_build_object('out', bool_or(wa_opt_out_at is not null), 'hold', bool_or(marketing_hold_at is not null), 'asked', bool_or(cancel_word_pending_at is not null)) from public.guest_profiles where phone = '${p}'`);
  check(bad2 === 0 && (await sql('select count(*) from public.reservations')) === before && e1.turns === 0 && e1.ours === 0 && e1.waiting, 'W3 an old booking button: no booking, no turn, the team has it', JSON.stringify(e1));
  const pb = await prof(booked);
  check((await sql(`select status from public.reservations where id = '${res}'`)) === 'request' && e2.turns === 0 && e2.ours === 0 && e2.waiting && !pb.out && !pb.hold && !pb.asked,
    'W4 an old «إلغاء» and an old «نعم، ألغِ الحجز» of a guest with a booking: the booking stands, no question, the offers as they were, the team has it', JSON.stringify([e2, pb]));
  const [pf, ps] = [await prof(free), await prof(stop)];
  check(pf.out && !e3.waiting && e3.ours === 0 && ps.out && !e4.waiting && e4.ours === 0, 'W5 an old «إلغاء» without a booking and an old «إيقاف»: the offers stop, nobody waits', JSON.stringify([e3, pf, e4, ps]));
  check((await sql(`select count(*) from public.eyab_messages x where x.created_at >= '${START}' and x.template in ('optout_reply', 'cancel_question', 'cancel_booking_notice')`)) === '0', 'W6 … and no reply was even prepared');
  // an on-time message of a guest with late ones
  const g = guests[0].p;
  const now = wa(g, 0, 'السلام عليكم، هل يوجد موقف؟');
  await flood([now, now]);
  await wait(async () => (await endWa(g)).turns >= 1, 15000);
  const e5 = await endWa(g);
  const turn = await json(`select to_jsonb(t) from public.hub_turns t join public.hub_conversations c on c.id = t.conversation_id join public.guest_profiles p on p.id = c.guest_profile_id where p.phone = '${g}' limit 1`);
  check(e5.in === 4 && e5.late === 3 && e5.turns === 1 && turn?.kind === 'reply' && turn.inbound_message_ids.length === 1, 'W7 the same guest writes on time: one turn, for that message only', JSON.stringify([e5, turn?.kind, turn?.inbound_message_ids]));
  await sql(`update public.hub_turns set due_at = now() - interval '1 second' where id = '${turn?.id}'`);
  const claim = await json(`select public.hub_turn_claim('${turn?.id}')`);
  check(JSON.stringify(claim?.history ?? claim?.context ?? claim).includes('أبغى أحجز'), 'W8 … and the assistant sees the late ones as history', JSON.stringify(Object.keys(claim ?? {})));
  // ONE alert
  await sql(`select internal.hub_late_alerts(now() + interval '3 minutes')`);
  await sql(`select internal.hub_late_alerts(now() + interval '4 minutes')`);
  const al = await json(`select jsonb_build_object('alerts', count(distinct h.id), 'sends', count(s.id), 'line', max(h.summary), 'conversations', (select count(*) from public.hub_conversations c where c.late_handoff_id = any (array_agg(h.id))))
    from public.hub_handoffs h left join public.hub_staff_sends s on s.handoff_id = h.id where h.reason = 'late_messages' and h.branch_slug = 'airport-road' and h.created_at >= '${START}'`);
  check(al.alerts === 1 && al.sends === 1 && al.conversations >= 11, `W9 one alert for the whole batch (${al.conversations} conversations): «${al.line}»`, JSON.stringify(al));
}

if (REF === null) {
  // ═══ S — Instagram and Messenger ═══
  for (const object of ['instagram', 'page']) {
    const guests = SHAPES.flatMap((s) => [user(), user()].map((u) => ({ u, s })));
    const events = guests.flatMap(({ u, s }) => [mIn(object, u, 200, 'كم سعر الغرفة؟'), mIn(object, u, 150, 'هل من رد؟'), mIn(object, u, 100, 'أبغى أحجز'), ...s[1].map((m) => mEcho(object, u, m))]).map((x) => x.ev);
    // single deliveries and batches of three, shuffled; every event at least twice
    const shuffled = [...events].sort(() => Math.random() - 0.5);
    const batches = Array.from({ length: Math.ceil(shuffled.length / 3) }, (_, i) => meta(object, shuffled.slice(i * 3, i * 3 + 3)));
    const bad = await flood([...events.map((e) => meta(object, [e])), ...batches], 4);
    await sleep(2500);
    const name = object === 'page' ? 'Messenger' : 'Instagram';
    check(bad === 0, `S1 ${name}: ${events.length} old events alone and in batches, in random order: all taken`, `${bad} not taken`);
    for (const [what, echoes, late, waiting] of SHAPES) {
      const ends = [];
      for (const g of guests.filter((x) => x.s[0] === what)) ends.push(await endSo(g.u));
      check(ends.every((e) => e.conversations === 1 && e.in === 3 && e.late === 3 && e.staff === echoes.length && e.ours === 0 && e.turns === 0 && near(e.late_min, late) && e.waiting === waiting),
        `S2 ${name}, ${what}: once each, marked, no turn — ${waiting ? `waiting since ${late} minutes ago` : 'nobody waits'}`, JSON.stringify(ends));
    }
  }
  // ═══ P — the database's API paused ═══
  const rest = spawnSync('docker', ['ps', '--format', '{{.Names}}'], { encoding: 'utf8' }).stdout.split('\n').find((x) => /^supabase_rest_/.test(x));
  const docker = (what) => spawnSync('docker', [what, rest], { encoding: 'utf8' }).status === 0;
  const [ig, fb] = [user(), user()];
  const msg = mIn('instagram', ig, 0, 'هل يوجد موقف؟');
  const fbm = mIn('page', fb, 0, 'هل يوجد مسبح؟');
  const echo = mEcho('instagram', user(), 0);
  const cid = `1790000${run}${Date.now()}`;
  const gone = mIn('instagram', user(), 1, 'رسالة ستُسحب');
  await deliver(meta('instagram', [gone.ev]));
  const events = [
    ['a message (Instagram)', meta('instagram', [msg.ev])], ['a message (Messenger)', meta('page', [fbm.ev])], ['a staff reply', meta('instagram', [echo.ev])],
    ['a comment', meta('instagram', null, [{ field: 'comments', value: { id: cid, text: 'كم السعر؟', from: { id: user(), username: 'qa' }, media: { id: '18000000000000001' } } }])],
    ['a read status', meta('instagram', [{ sender: { id: ig }, recipient: { id: IG }, timestamp: Date.now(), read: { mid: 'm_x' } }])],
    ['an unsend', meta('instagram', [{ ...gone.ev, message: { mid: gone.mid, is_deleted: true } }])],
  ];
  check(!!rest && docker('pause'), 'P1 the database API is paused (as in the stall)', rest);
  let down = [];
  let forged = null;
  try {
    [down, forged] = await Promise.all([Promise.all(events.map(([, e]) => post(e).catch((x) => ({ status: 0, ms: 0, x: String(x) })))), post(events[0][1], true)]);
  } finally {
    docker('unpause');
  }
  events.forEach(([what], i) => check(down[i].status === 503 && down[i].ms < 5000, `P2 no database, ${what}: 503 in ${down[i].ms} ms (Meta waits 5000)`, JSON.stringify(down[i])));
  check(forged.status === 401, 'P3 … a forged signature 401', JSON.stringify(forged));
  await sleep(2000);
  const bad = await flood([...events, ...events, ...events].map((x) => x[1]), 6);
  await wait(async () => (await endSo(ig))?.turns === 1 && (await endSo(fb))?.turns === 1, 20000);
  await sleep(1500);
  const [a, b] = [await endSo(ig), await endSo(fb)];
  check(bad === 0 && [a, b].every((x) => x.in === 1 && x.late === 0 && x.turns === 1), 'P4 the database is back, each event delivered three more times: 200, each message once, one turn', JSON.stringify([bad, a, b]));
  const rows = await json(`select jsonb_build_object('echo', (select count(*) from public.hub_messages where provider_message_id = '${echo.mid}'), 'comment', (select count(*) from public.hub_comments where comment_id = '${cid}'),
    'erased', (select count(*) from public.hub_messages where provider_message_id = '${gone.mid}' and body is null and payload ? 'unsent_at'))`);
  check(rows.echo === 1 && rows.comment === 1 && rows.erased === 1, 'P5 … the reply and the comment once, the unsent message erased', JSON.stringify(rows));
}
console.log(fails.length ? `\nhub-late-local: ${fails.length} of ${n} failed` : `\n✓ hub-late-local: ${n} checks`);
await close();
process.exit(fails.length ? 1 : 0);
