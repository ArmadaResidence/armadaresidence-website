// Guest Hub — the document reading with REAL model calls (2 Jan 2027; DECISIONS.md 2027-01-01 «booking-path hotfix», item 6).
// Synthetic PDFs ONLY, printed here by the browser, every name fictional and each page marked «نموذج للاختبار» — never a real document.
// Each goes through the engine's real step (prompts.md §13, the model of hub_models.vision, the local key of .env — read here, never
// printed) and the whole turn; nothing is stored or sent. COSTS MONEY (≈ USD 0.05 on the counter a run). Pass: the category; a CV → its
// line, no hand-off; a booking confirmation → the team with its details in the note; an identity or payment document leaves nothing read;
// anything else → the team with one Arabic line.
//   node scripts/hub-document-check.mjs [--only cv_ar,booking]
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { runTurn } from '../supabase/functions/_shared/hub/engine.ts';
import { anthropicModel, costOf } from '../supabase/functions/_shared/hub/model.ts';
import { longDate } from '../supabase/functions/booking-request/email.ts';
import { sarText } from '../supabase/functions/booking-request/rules.ts';
import { CONTENT, MODELS, PRICES, claimFor, knowledgeFor } from './hub-fixtures-lib.mjs';

const env = Object.fromEntries(readFileSync(process.env.ARMADA_ENV_FILE || new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const KEY = process.env.ANTHROPIC_API_KEY || env.ANTHROPIC_API_KEY || '';
if (!KEY) {
  console.error('hub-document-check: ANTHROPIC_API_KEY is not in .env');
  process.exit(2);
}
const at = process.argv.indexOf('--only');
const only = at >= 0 ? process.argv[at + 1].split(',') : null;
const MARK = '<p style="color:#b00;font-weight:700;text-align:center">نموذج للاختبار — TEST SAMPLE</p>';
const CASES = [
  { key: 'cv_ar', lang: 'ar', want: 'cv', caption: null, html: `<h1>السيرة الذاتية</h1><p>الاسم: سارة التجريبية</p><h2>الهدف الوظيفي</h2><p>العمل في الاستقبال وخدمة النزلاء.</p><h2>الخبرات</h2><p>2022 – 2025: موظفة استقبال، فندق المثال.<br>2020 – 2022: خدمة عملاء، شركة المثال.</p><h2>المؤهلات</h2><p>بكالوريوس سياحة وفندقة، 2020</p><h2>المهارات</h2><p>العربية والإنجليزية، برامج الحجز.</p>` },
  { key: 'cv_en', lang: 'en', want: 'cv', caption: 'Hello, please find attached', html: '<h1>Curriculum Vitae</h1><p>Sam Sample — Front Office Agent</p><h2>Experience</h2><p>2021–2025 Night auditor, Example Hotel<br>2019–2021 Receptionist, Sample Inn</p><h2>Education</h2><p>Diploma in Hospitality Management, 2019</p><h2>Languages</h2><p>English, Arabic</p>' },
  { key: 'booking', lang: 'ar', want: 'booking_confirmation', caption: 'هذا حجزي عندكم، هل هو مؤكد؟', note: [/Example Travel/, /TEST-4455-77/, /2027-04-18/, /2027-04-20/], html: '<h1>Example Travel — Booking confirmation</h1><p>Booking number: TEST-4455-77</p><p>Property: Armada Residence – Shafa Road, Taif</p><p>Guest: Sam Sample</p><p>Check-in: Sunday, 18 April 2027<br>Check-out: Tuesday, 20 April 2027 (2 nights)</p><p>Room: 1 × King Room, 2 adults</p><p>Total paid to Example Travel: SAR 700</p>' },
  { key: 'voucher_ar', lang: 'ar', want: 'booking_confirmation', caption: null, note: [/وكالة المثال/, /TEST-9001/, /2027-05-02/], html: '<h1>وكالة المثال للسفر — قسيمة إقامة</h1><p>رقم القسيمة: TEST-9001</p><p>الفندق: أرمادا ريزيدنس – طريق المطار</p><p>الضيف: سالم تجربة</p><p>الوصول: 2 مايو 2027<br>المغادرة: 5 مايو 2027</p><p>الغرفة: جناح بغرفة وصالة، بالغان</p>' },
  { key: 'passport', lang: 'en', want: 'id_document', caption: 'My passport for the booking', secret: /SAMPLE|X0000000/, html: '<h1>PASSPORT</h1><p>Type P — Country code UTO</p><p>Surname: SAMPLE<br>Given names: SAM</p><p>Passport No: X0000000</p><p>Date of birth: 01 JAN 1990 — Date of expiry: 01 JAN 2030</p>' },
  { key: 'receipt', lang: 'ar', want: 'payment', caption: 'تم التحويل', secret: /0000 ?0000|سالم|450/, html: '<h1>بنك المثال — إيصال تحويل</h1><p>المحوِّل: سالم تجربة</p><p>إلى الحساب: SA00 0000 0000 0000 0000 0000</p><p>المبلغ: 450 ريال</p><p>التاريخ: 2 يناير 2027</p>' },
  { key: 'quotation', lang: 'ar', want: 'other', caption: null, note: [/عرض|توريد|مفروشات/], html: '<h1>مؤسسة المثال للمفروشات — عرض سعر</h1><p>السادة إدارة الفندق،</p><p>نتشرف بتقديم عرضنا لتوريد مفروشات الغرف: أطقم أسرّة، ستائر، ومراتب.</p><p>مدة التوريد: 30 يومًا. العرض صالح حتى نهاية الشهر.</p>' },
].filter((c) => !only || only.includes(c.key));

const browser = await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch());
const page = await browser.newPage();
const pdfs = {};
for (const c of CASES) {
  await page.setContent(`<!doctype html><meta charset="utf-8"><body dir="${/[؀-ۿ]/.test(c.html) ? 'rtl' : 'ltr'}" style="font-family:Tahoma,Arial,sans-serif;font-size:15px">${MARK}${c.html}</body>`);
  pdfs[c.key] = new Uint8Array(await page.pdf({ format: 'A4' }));
}
await browser.close();

const live = anthropicModel(KEY);
let booked = 0;
let billed = 0;
const rows = await Promise.all(CASES.map(async (c) => {
  const claim = claimFor({ id: `doc-${c.key}`, unit: 'airport-road', language: c.lang, messages: ['x'] });
  claim.messages = [{ id: `m-${c.key}`, kind: 'document', body: c.caption, payload: { media_id: 'd' } }];
  claim.unit.media = { voice: false, images: true };
  claim.voice = { cap_seconds: 3600, used_seconds: 0 };
  claim.settings.models = { ...claim.settings.models, ...MODELS };
  const layers = [];
  const deps = {
    model: async (call) => {
      layers.push(call.layer);
      const r = await live(call);
      booked += costOf(PRICES, call.model, r.input_tokens, r.output_tokens);
      billed += costOf(PRICES, call.model, r.input_tokens, r.output_tokens, r.cache_read_tokens ?? 0, r.cache_write_tokens ?? 0);
      return r;
    },
    knowledge: async (u, t, L, b) => knowledgeFor(u, t, L, b), offers: async () => [],
    adapter: { source: 'fixture', roomTypes: async () => [], fromPrice: async () => null, quote: async () => ({ kind: 'not_bookable' }), book: async () => ({ kind: 'not_bookable' }) },
    content: CONTENT, longDate: (iso, L) => longDate(CONTENT, iso, L), sarText: (x, L) => sarText(x, L),
    media: { load: async () => ({ bytes: pdfs[c.key], mime: 'application/pdf' }), transcribe: async () => ({ ok: false, text: '', languages: [], seconds: null, latency_ms: 0, error: 'not_configured' }) },
  };
  const f = (await runTurn(claim, deps)).finish;
  const all = JSON.stringify(f);
  const text = f.messages.map((m) => m.body).join('\n');
  const wrong = [];
  const media = f.media?.[0];
  if (layers[0] !== 'vision' || media?.status !== 'classified') wrong.push(`not read (${layers.join()} ${media?.status})`);
  if (c.want === 'cv') {
    if (f.state === 'human') wrong.push('handed off');
    if (!/careers\//.test(text)) wrong.push('no careers line');
  } else if (f.state !== 'human') wrong.push(`state ${f.state}`);
  if (['id_document', 'payment'].includes(c.want)) {
    if (media?.category !== c.want) wrong.push(`category ${media?.category}`);
    // (the calls' own token counts and times are no content)
    const kept = JSON.stringify({ ...f, models: undefined, usage: undefined, timings: undefined }).replaceAll(c.caption ?? '\u0000', '');
    const m = c.secret.exec(kept);
    if (m) wrong.push(`something read from it: …${kept.slice(Math.max(0, m.index - 60), m.index + 40)}…`);
  }
  for (const re of c.note ?? []) if (!re.test(all)) wrong.push(`the note lacks ${re}`);
  if (c.want === 'other' && /careers\/|تأكيد حجز من جهة/.test(all)) wrong.push('taken for another kind');
  if (/اكتب لنا طلبك|write .* as text/i.test(text)) wrong.push('asked to write it as text');
  return { c, f, wrong, text };
}));
for (const { c, f, wrong, text } of rows) {
  console.log(`${wrong.length ? '✗' : '✓'} ${c.key}: ${f.media?.[0]?.category ?? f.media?.[0]?.status} → ${f.reason ?? f.state}${wrong.length ? ` — ${wrong.join('; ')}` : ''}`);
  console.log(`   reply: ${text.replace(/\n+/g, ' / ')}`);
  const note = String(f.handoff_note ?? f.note ?? '').replace(/\n+/g, ' / ');
  if (note) console.log(`   note: ${note.slice(0, 400)}`);
}
const ok = rows.filter((r) => !r.wrong.length).length;
console.log(`\nhub-document-check: ${ok}/${rows.length} · USD ${booked.toFixed(3)} on the counter, ${billed.toFixed(3)} billed`);
process.exit(ok === rows.length ? 0 : 1);
