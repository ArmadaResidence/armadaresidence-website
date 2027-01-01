// «صوتك», the rules that need no browser and no database (30 Dec 2026 — docs/your-voice/SPEC.md §2, §11) — FAST_CHECKS:
//   - the encryption's round trip, its refusals and its fixed length; the key's two wraps;
//   - the QR encoder of the printed cards = the `qrcode` package's, module for module;
//   - Ahmed's texts word for word; Arabic and English complete, Western digits, no forbidden word;
//   - the page and its module: no storage, cookie, beacon, log or outside address; the code only in a POST body;
//   - the migration: no time, user or card on an answer, no trigger on what arrives, no scheduled job, nothing of another
//     module touched, every UPDATE / DELETE with a WHERE; the undo names every table it creates.
//   - the participation of an open round (1 Jan 2027): its migration makes one table and one function and touches nothing else, takes
//     no lock an evaluation waits for, answers no branch's number; its undo drops those two and nothing more.
//   node scripts/your-voice-static-check.mjs
import { readFileSync } from 'node:fs';
import QR from 'qrcode';
import { qr } from '../admin/src/lib/qr.ts';
import { COMMENT_MAX, ITERATIONS, cleanCode, createReaderKey, newRecoveryCode, openComment, openReaderKey, pad, rewrapReaderKey, sealComment, unpad } from '../src/lib/voice-crypto.ts';
import { seed } from './fixtures/your-voice-sample.mjs';

const fails = [];
let checks = 0;
const check = (ok, msg, detail = '') => {
  checks++;
  if (!ok) fails.push(msg), console.log(`✗ ${msg}${detail ? ` — ${String(detail).slice(0, 300)}` : ''}`);
};
const read = (p) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const refused = (f) => f().then(() => false, () => true);

// ── encryption ──
const ROUND = '00000000-0000-4000-8000-000000000001';
const a = await createReaderKey('passphrase one');
const b = await createReaderKey('passphrase two');
const readers = [{ id: 'reader-a', public_key: a.public_key }, { id: 'reader-b', public_key: b.public_key }];
const text = 'تعليق للتجربة: ' + 'ن'.repeat(COMMENT_MAX - 20) + ' ✓';
const sealed = await sealComment(text, ROUND, readers);
const short = await sealComment('.', ROUND, readers);
const ka = await openReaderKey(a.wrapped_pass, 'passphrase one');
check((await openComment(sealed, ROUND, 'reader-a', ka)) === text && (await openComment(sealed, ROUND, 'reader-b', await openReaderKey(b.wrapped_recovery, cleanCode(b.recovery)))) === text, 'both readers open the comment, one by the passphrase and one by the recovery code');
check(sealed.ct.length === short.ct.length && sealed.ct.length === 2752, 'a long and a short comment have the same length');
check(new Set([...sealed.keys, ...short.keys].map((k) => k.epk)).size === 4, 'a new ephemeral key for every comment and reader');
check(await refused(() => openComment(sealed, ROUND, 'reader-b', ka)) && await refused(() => openComment(sealed, 'another-round', 'reader-a', ka)) && await refused(() => openReaderKey(a.wrapped_pass, 'passphrase two')), 'another reader, another round and a wrong passphrase are refused');
const again = await rewrapReaderKey(a.wrapped_recovery, cleanCode(a.recovery), 'passphrase three');
check((await openComment(sealed, ROUND, 'reader-a', await openReaderKey(again, 'passphrase three'))) === text, 'a forgotten passphrase is replaced through the recovery code');
check(ITERATIONS >= 600_000 && a.wrapped_pass.iter === ITERATIONS && a.wrapped_pass.salt !== a.wrapped_recovery.salt, 'PBKDF2 with 600,000 rounds or more, a salt of its own for each wrap');
check(unpad(pad('')) === '' && unpad(pad('👍'.repeat(COMMENT_MAX / 2))) === '👍'.repeat(COMMENT_MAX / 2) && pad('ﷺ'.repeat(COMMENT_MAX)).length === 2048, 'the longest comment fits its block in any script');
check(new Set(Array.from({ length: 200 }, newRecoveryCode)).size === 200 && /^([A-HJKMNP-Z2-9]{4}-){5}[A-HJKMNP-Z2-9]{4}$/.test(newRecoveryCode()), 'the recovery code');

// ── the QR of a card ──
for (const s of ['https://armadaresidence.com/your-voice/#ABCDEFGHJKMN', 'https://armadaresidence.com/your-voice/#23456789WXYZ', 'A'.repeat(10), 'x'.repeat(100), 'y'.repeat(200)]) {
  const mine = qr(s);
  const data = [{ data: new TextEncoder().encode(s), mode: 'byte' }];
  const same = [0, 1, 2, 3, 4, 5, 6, 7].some((m) => {
    const q = QR.create(data, { errorCorrectionLevel: 'M', maskPattern: m });
    return q.modules.size === mine.length && mine.every((row, r) => row.every((v, c) => v === !!q.modules.data[r * mine.length + c]));
  });
  check(same, `the QR of ${s.length} letters is the library's`);
}
const lib = read('admin/src/lib/voice.ts');
check(lib.includes(`SITE = '${JSON.parse(read('content/seo.json')).live_url}'`) && lib.includes('/your-voice/#${code}'), 'the card opens the live site, the code after «#»');

// ── the texts ──
const copy = JSON.parse(read('content/your-voice.json'));
const FIXED = {
  name: 'صوتك', card_intro: 'قيّم الفندق والإدارة والأقسام بصراحة. لا نطلب اسمك أو رقمك أو قسمك، ولا تُحفظ إجاباتك مع رمز البطاقة.', code: 'رمز البطاقة', start: 'ابدأ التقييم',
  notice_title: 'قبل أن تبدأ', one_day: 'المشاركة يوم {date} فقط، من أي مكان.', notice_phone: 'استخدم جوالك وبيانات الجوال، لا جهاز الفندق أو شبكته.', notice_identity: 'لا تكتب ما يكشف هويتك.',
  notice_results: 'تظهر النتائج مجمّعة لكل فرع، ولا تظهر نتيجة أي سؤال إلا إذا أجاب عنه خمسة أشخاص على الأقل.', thanks_hint: 'يظهر عدد مرات الشكر فقط، ولا يظهر من شكر.', notice_readers: 'لا يفتح التعليقات إلا: {readers}.',
  notice_contact: 'للتحرش أو الخطر، لا تكتب هنا. تواصل مباشرة مع {report_contact}.', continue: 'متابعة', skip: 'تخطّي هذا القسم', na: 'لا ينطبق',
  comment_hint: 'اكتب عن الموقف، ولا تكتب ما يكشف هويتك.', done_title: 'وصل تقييمك', done_text: 'شكرًا لصراحتك. يمكنك التخلص من البطاقة الآن.',
  done_action: 'تعلن الإدارة إجراء هذا الشهر خلال خمسة أيام من إغلاق الجولة.', retry: 'إعادة المحاولة', used_retry: 'هذه البطاقة استُخدمت، وغالبًا وصل تقييمك في المحاولة السابقة.',
  not_started: 'لم تبدأ الجولة بعد. يمكنك المشاركة يوم {date}.', ended: 'انتهت الجولة. شكرًا لاهتمامك.',
};
for (const [k, v] of Object.entries(FIXED)) check(copy.ar[k] === v, `the text «${k}» is Ahmed's, word for word`, copy.ar[k]);
// Ahmed's English, 30 Dec 2026 in chat
for (const [k, v] of Object.entries({
  thanks_hint: 'Only the number of thanks is shown, never who gave it.', notice_readers: 'Only {readers} can open the comments.',
  notice_results: 'Results are shown together for each branch. The result of a question is shown only when at least five people answered it.',
})) check(copy.en[k] === v, `the English text «${k}» is Ahmed's, word for word`, copy.en[k]);
check(Object.keys(copy.ar).sort().join() === Object.keys(copy.en).sort().join(), 'Arabic and English have the same texts');
for (const k of Object.keys(copy.ar)) check(String(copy.ar[k]).match(/\{\w+\}/g)?.sort().join() === String(copy.en[k]).match(/\{\w+\}/g)?.sort().join(), `«${k}»: the same placeholders in both languages`);
const s = seed();
const words = [...s.scales, ...s.sections].flatMap((r) => [r[1], r[2]]).concat(s.questions.flatMap((q) => [q[6], q[7], ...(q[8] ?? []).flatMap((o) => [o[1], o[2]])]), Object.values(copy.ar).flat(), Object.values(copy.en).flat());
check(!words.some((w) => /[٠-٩]/.test(w)), 'Western digits only');
check(!words.some((w) => /شقق مخدومة|serviced apartment|اياب|مكواة/i.test(w)), 'no forbidden word');
const en = Object.fromEntries([...s.scales.map((x) => [x[0], x[2]]), ...s.questions.map((q) => [q[0], q[7]]), ['platforms', s.questions.find((q) => q[0] === 'price_about')[8].find((o) => o[0] === 'platforms')[2]]]);
for (const [k, v] of Object.entries({
  'agree.3': 'Neutral', 'quality.5': 'Excellent', work_load: 'My workload and shifts are reasonable', hotel_value: 'Value for money for the guest',
  price_room: 'Room price: value for money for the guest', platforms: 'Different prices on other booking sites',
})) check(en[k] === v, `the English of «${k}» is Ahmed's, word for word`, en[k]);
check(!/\bAhmed|أحمد/.test(read('docs/your-voice/SPEC.md').split('### 4.5')[1].split('\n## ')[0]), 'SPEC §4.5 names no person');
check(s.sections.find((x) => x[0] === 'hotel')[1] === 'الفندق في آخر 30 يومًا', 'the hotel section speaks of the last 30 days (Ahmed, 30 Dec 2026)');
const asked = (at) => s.questions.filter((q) => q[at]).length;
check(asked(3) === 17 && asked(4) === 64, 'the questions of the short and the full round', `${asked(3)} ${asked(4)}`);

// ── the page's source ──
const page = read('src/pages/[...lang]/your-voice.astro');
const mod = read('src/lib/your-voice.ts');
check(!/import Base|ClientRouter|consent|Turnstile|GTM_ID/.test(page.replace(/\/\*\*[\s\S]*?\*\//, '')), 'the page has its own document, not Base.astro');
check(/default-src 'none'/.test(page) && /name="referrer" content="no-referrer"/.test(page) && /noindex, nofollow/.test(page), 'its content policy, referrer and robots');
check(!/\b(localStorage|sessionStorage|indexedDB|document\.cookie|sendBeacon|console\.)/.test(mod + read('src/lib/voice-crypto.ts')), 'its module keeps nothing and logs nothing');
check((mod.match(/fetch\(/g) ?? []).length === 1 && /method: 'POST'/.test(mod) && /credentials: 'omit'/.test(mod) && /referrerPolicy: 'no-referrer'/.test(mod), 'one place talks to the network: a POST without cookies or referrer');
check(!/your-voice/.test(read('src/components/Header.astro') + read('src/components/Footer.astro')) && read('astro.config.mjs').includes("'/your-voice/'"), 'no menu names it; it is out of the sitemap');

// ── the migration ──
const sql = read('supabase/migrations/20261230140000_your_voice.sql').replace(/^\s*--.*$/gm, '');
const table = (t) => sql.match(new RegExp(`create table internal\\.${t} \\(([\\s\\S]*?)\\n\\);`))?.[1] ?? '';
for (const t of ['voice_answers', 'voice_inbox', 'voice_cards', 'voice_comments']) check(table(t) && !/time|date|user|serial|sequence|identity|number/i.test(table(t)), `${t}: no time, user or running number`);
check(!/voice_cards|card/.test(table('voice_answers')) && !/answer|comment/.test(table('voice_cards')), 'a card and an answer never name each other');
check(!/create trigger \w+ [^;]*on internal\.voice_(answers|cards|inbox|comments|colleagues|settings)\b/.test(sql), 'no trigger on what arrives, on names or on the contact');
check(!/cron\.schedule|create policy|to service_role/i.test(sql), 'no scheduled job, no policy, nothing for the service role');
const created = [...sql.matchAll(/(?:create(?: or replace)?|alter|drop|insert into|update|delete from) (?:unique )?(?:table |function |trigger |index |policy |view )?((?:public|internal|auth|cron|storage)\.\w+)/g)].map((m) => m[1]).filter((x) => !/\.voice_/.test(x));
check([...new Set(created)].sort().join() === 'public.audit_log,public.sections,public.staff_permissions', 'outside its own objects it writes the section row, the system admins’ level and its audit entries only', [...new Set(created)].join());
check(!/create or replace/i.test(sql), 'it replaces nothing');
for (const m of sql.matchAll(/^\s*(?:with old as \()?(update|delete from) (internal|public)\.[^;]*?;/gm)) check(/where/.test(m[0]), 'an UPDATE or DELETE without a WHERE', m[0].slice(0, 80));
check((sql.match(/raise (warning|notice|log)[^;]*/g) ?? []).every((x) => /sqlstate$/.test(x.trim())), 'what it logs is the SQLSTATE alone');
const open = sql.match(/create function public\.voice_open\(text\)[\s\S]*?\n\$\$;/)?.[0] ?? '';
const submit = sql.match(/create function public\.voice_submit\(text\)[\s\S]*?\n\$\$;/)?.[0] ?? '';
check(open && !/used/.test(open) && submit.indexOf("'state', 'invalid'") < submit.indexOf('c.used') && submit.lastIndexOf("'state', 'invalid'") < submit.indexOf('c.used'), 'opening a card never says it was used; a submission says so only after its whole body was judged');
check(/voice_cards x where x\.round_id = r\.id order by x\.hash for update/.test(submit) && (submit.match(/for update/g) ?? []).length === 1, 'a submission locks every card of its round, never one alone');
const undo = read('docs/your-voice/undo.sql');
for (const m of sql.matchAll(/create table internal\.(\w+)/g)) check(undo.includes(`internal.${m[1]}`), `the undo drops ${m[1]}`);

// ── the participation of an open round (Ahmed, 1 Jan 2027) ──
const part = read('supabase/migrations/20270101400000_your_voice_participation.sql').replace(/^\s*--.*$/gm, '').replace(/\s--\s.*$/gm, '');
const made = [...part.matchAll(/\b(create(?: or replace)?|alter|drop|truncate) (?:unique )?(table|function|trigger|index|policy|view|schema|type) (?:if (?:not )?exists )?([\w.]+)/gi)].map((m) => `${m[1]} ${m[2]} ${m[3]}`.toLowerCase());
check(made.sort().join() === 'alter table internal.voice_participation,create function public.voice_participation,create table internal.voice_participation', 'the participation: one new table, one new function, nothing replaced or altered', made.join());
const writes = [...part.matchAll(/\b(insert into|update|delete from) ((?:internal|public|vault|auth)\.\w+)/gi)].map((m) => `${m[1]} ${m[2]}`.toLowerCase());
check([...new Set(writes)].sort().join() === 'delete from internal.voice_participation,insert into internal.voice_participation,insert into public.audit_log', 'the participation: it writes its own table and the audit only', writes.join());
check(!/for (no key )?(update|share)|lock table|hashtextextended\('voice:'|references|cron\./i.test(part) && /set lock_timeout = '3s'/.test(part), 'the participation: no lock on a round or a card, no foreign key, a short lock_timeout');
check(/perform internal\.voice_need_admin\(\);/.test(part) && part.indexOf('voice_need_admin') < part.indexOf('internal.voice_rounds x'), 'the participation: the system admin is checked first');
const answer = part.match(/return jsonb_build_object\(([\s\S]*?)\);\nend;/)?.[1] ?? '';
check(answer && [...answer.matchAll(/^\s*'(\w+)',|, '(\w+)',/gm)].map((m) => m[1] ?? m[2]).sort().join() === 'few,five_or_more,taken_at,total,used' && /b\.n >= 5/.test(part), 'the participation: the answer holds the sum and, per branch, under five or not', answer);
check(/values \(auth\.uid\(\), coalesce\(\(internal\.me\(\)\)\.full_name, '—'\), 'voice_participation', r\.id::text, 'insert', internal\.begin_batch\(\)\)/.test(part), 'the participation: the audit entry has no value at all');
const undoPart = read('docs/your-voice/undo-participation.sql').replace(/^\s*--.*$/gm, '').trim().split('\n').filter(Boolean);
check(undoPart.join('|') === "begin;|set local lock_timeout = '3s';|drop function if exists public.voice_participation(uuid);|drop table if exists internal.voice_participation;|commit;", 'the participation’s undo drops the two and nothing more', undoPart.join('|'));

console.log(fails.length ? `your-voice-static-check: ${fails.length} of ${checks} failed` : `your-voice-static-check: ${checks} checks passed`);
process.exit(fails.length ? 1 : 0);
