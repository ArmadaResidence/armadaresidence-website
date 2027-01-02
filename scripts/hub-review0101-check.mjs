// Guest Hub, the review of 1 Jan 2027 (Ahmed — DECISIONS.md 2027-01-01) — offline, synthetic texts, no model call:
//   1  a package question is no order: a change to a package with no source → the team, never «نعم، يتغير السعر»; a sample → the photos'
//      page; «أستفسر فقط» opens nothing; an order still is one; «بداية يناير» is never a date (an occasion's or an arrival's)
//   2  the extension: «اليوم» / «اليوم فقط» → one question with tomorrow's date, no hand-off in that turn; «نعم» / «فقط» / a date →
//      «سجّلنا طلب التمديد حتى …»; the date after the button while the team holds the chat, or after the hand-off; the note says the
//      new departure, never «الوصول»
//   3  the smallest / largest / cheapest of the rooms shown, by name with the size and the total
//   4  the breakfast price of the stay's day, the guest's own booking included; no 30-day list and no «متى تنوي الإقامة؟» for a guest
//      with a booking to come; a date inside a quoted sentence is no arrival; no question twice in a row
//   5  «أحد الأزرار أدناه» word for word, only over its buttons (the paths: hub-review26-check 18)
//   6  an investment or financing offer → the partners' answer, never «سؤال عن الدفع»
//   7  the short acknowledgements the assistant may leave without a reply are the ones the queue settles (context.ts ⊆ the migration)
//   node scripts/hub-review0101-check.mjs          (FAST_CHECKS)
import { readdirSync, readFileSync } from 'node:fs';
import { bareAck, compareWords, onlyWord, packageAsks, packageChange, partnerWords, oneNight, todayOnly, turnFlags, withoutQuotes } from '../supabase/functions/_shared/hub/context.ts';
import { resolveStay } from '../supabase/functions/_shared/hub/dates.ts';
import { fixed } from '../supabase/functions/_shared/hub/copy.ts';
import { handoffNote } from '../supabase/functions/_shared/hub/machine.ts';
import { ASK, TODAY, U, WHERE, conversation } from './hub-conversation-lib.mjs';

let n = 0;
const fails = [];
const check = (ok, msg) => { n++; if (!ok) fails.push(msg); };
const block = async (name, fn) => { try { await fn(); } catch (e) { check(false, `${name} threw: ${e.message}\n${String(e.stack).split('\n').slice(1, 4).join('\n')}`); } };
const noteOf = (r) => String(r.f.note ?? r.f.handoff_note ?? '');
const PK = (o = {}) => U({ kind: 'hotel_question', intents: ['offer_question'], topics: ['offers'], ...o });
const TOMORROW = 'الأربعاء 30 ديسمبر';

await block('1', async () => {
  for (const x of ['طيب لو ألغي باقة الورد يتغير السعر', 'لو شلنا الكيك كم يصير السعر؟', 'ممكن أستبدل الورد ببالونات؟', 'بدون البالونات ينقص السعر؟', 'If I remove the bouquet, does the price change?', 'can we swap the cake for flowers?', 'how much without the balloons'])
    check(packageChange([x]), `1 «${x}» asks about a change to a package`);
  for (const x of ['كم سعر الباقة الفضية؟', 'كم سعر الباقة بدون الغرفة؟', 'أبغى الباقة الذهبية', 'وش تشمل الباقة؟', 'Is the package available on Friday?', 'the silver package please']) check(!packageChange([x]), `1 «${x}» does not`);
  for (const x of ['ممكن أشوف نموذج تنسيق الباقة الفضية', 'لا أنا بس أستفسر عن الباقة', 'أبغى أعرف وش تشمل الباقة', 'كم سعرها؟', 'can I see what the silver package looks like', "I'd like to know what it includes"]) check(packageAsks([x]), `1 «${x}» asks, orders nothing`);
  for (const x of ['أبغى الباقة الفضية', 'كم سعر الذهبية؟ أبيها الخميس', 'احجز لي الباقة', "I'd like to order the gold package", 'we want the silver one, is it possible?']) check(!packageAsks([x]), `1 «${x}» orders`);
  check(turnFlags(['ممكن أشوف نموذج تنسيق الباقة الفضية']).photos === true && !turnFlags(['ممكن نموذج العقد؟']).photos, '1 a sample of a set-up is a photo request; a sample contract is not');
  // the conversation of f18083d3, in other words
  const c = conversation({ unit: 'shafa-road' });
  await c.step('كم أسعار الباقات؟ مناسبتنا بداية يناير', PK({ dates_text: 'بداية يناير' }));
  const a = await c.step('ممكن أشوف نموذج لتنسيق الباقة الذهبية', PK({ intents: ['package_order'], package: 'الباقة الذهبية' }));
  check(a.types.includes('photos') && !a.types.includes('package_ask') && a.next !== 'human', `1 the sample → the photos, no order opened (${a.types} ${a.next})`);
  const b = await c.step('طيب لو شلت باقة الورد يتغير السعر', PK({ intents: ['package_order', 'price_question'], package: 'الباقة الذهبية' }), { reply: 'نعم، يتغير السعر.' });
  check(b.next === 'human' && b.reason === 'no_source' && b.tr.includes('T82') && !/يتغير السعر/.test(b.text) && b.text.includes(fixed('no_source', 'ar')) && !b.compose.length, `1 a change to the package → the team, nothing invented (${b.tr} ${b.text.slice(0, 120)})`);
  check(!/تاريخ المناسبة|2027-01-01/.test(noteOf(b)), `1 «بداية يناير» is no date in the note (${noteOf(b).slice(0, 160)})`);
  const d = conversation({ unit: 'shafa-road' });
  const q = await d.step('أبغى أعرف وش تشمل الباقة الفضية', PK({ intents: ['package_order'], package: 'الباقة الفضية' }), { reply: 'تشمل الباقة تزيين الغرفة.' });
  check(q.types.includes('answer') && !q.types.includes('package_ask') && d.state.draft?.kind !== 'package', `1 a question with an order's intent → answered, no order (${q.types})`);
  const e = conversation({ unit: 'shafa-road' });
  const o = await e.step('أبغى الباقة الذهبية', PK({ intents: ['package_order'], package: 'الباقة الذهبية' }));
  check(o.types.includes('package_ask') && e.state.draft?.kind === 'package', `1 an order is still an order (${o.types})`);
  const v = await e.step('المناسبة بداية يناير', PK({ kind: 'booking', intents: ['package_order'], dates_text: 'بداية يناير' }));
  check(!e.state.draft?.fields?.date && v.next !== 'human', `1 … its date still asked for after «بداية يناير» (${JSON.stringify(e.state.draft?.fields ?? {}).slice(0, 160)})`);
  const w = await e.step('يوم 3 يناير، وما عندي حجز', PK({ kind: 'booking', intents: ['package_order'], dates_text: '3 يناير', has_room_booking: false }));
  check(e.state.draft?.fields?.date === '2027-01-03' && w.next === 'human', `1 … and taken once it is a day (${JSON.stringify(e.state.draft?.fields ?? {}).slice(0, 160)} ${w.next})`);
  const r = (x) => resolveStay({ arrival_text: null, departure_text: null, dates_text: x, nights: null }, TODAY);
  for (const x of ['بداية يناير', 'مطلع فبراير', 'أوائل مارس', 'early January', 'the beginning of March']) check(r(x).status === 'ambiguous' && !r(x).check_in, `1 «${x}» names no day (${JSON.stringify(r(x))})`);
  check(r('أول يناير').check_in === '2027-01-01', '1 «أول يناير» is the 1st');
  const s = conversation({ unit: 'shafa-road' });
  const t = await s.step('أبغى غرفة بداية يناير لشخصين', U({ dates_text: 'بداية يناير', arrival_text: 'بداية يناير', adults: 2 }));
  check(!s.state.draft?.fields?.check_in && !/1 يناير/.test(t.text.replace(/مثل.*/s, '')) && /[؟?]|اكتب/.test(t.text), `1 a stay «بداية يناير»: the day is asked (${t.text.slice(0, 160)})`);
});

await block('2', async () => {
  for (const x of ['اليوم', 'اليوم فقط', 'فقط اليوم', 'الليلة بس', 'لليوم فقط', 'just today', 'today only', 'hari ini sahaja']) check(todayOnly([x]) && !oneNight([x]), `2 «${x}» is today only`);
  for (const x of ['ليلة واحدة', 'ليلة وحدة بس', 'يوم واحد', 'one more night', 'satu malam lagi']) check(oneNight([x]) && !todayOnly([x]), `2 «${x}» states one night`);
  {
    // the length stated: handed over at once with tomorrow's date, as before
    const c = conversation();
    await c.step('تمديد', U({ kind: 'staff_request', intents: ['stay_service_request'], departure: 'extend' }), { departure: { id: 'row-1', ref: '26019999' } });
    const a = await c.step('ليلة وحدة بس', U({ kind: 'booking', intents: ['stay_booking'] }));
    check(a.next === 'human' && a.text.startsWith('سجّلنا طلب التمديد حتى') && a.text.includes('30 ديسمبر'), `2 «ليلة وحدة بس» → noted until tomorrow (${a.text} ${a.next})`);
  }
  for (const x of ['اليوم الجمعة', 'اليوم الساعة 5', 'ليلتين', 'بكرة', 'إلى يوم الجمعة', 'كم سعر اليوم', 'غرفة اليوم', 'today is fine but how much']) check(!todayOnly([x]), `2 «${x}» is not`);
  check(onlyWord(['فقط']) && onlyWord(['only']) && !onlyWord(['فقط سؤال']), '2 «فقط» alone');
  const dep = { departure: { id: 'row-1', ref: '26019999' } };
  const ext = U({ kind: 'staff_request', intents: ['stay_service_request'], departure: 'extend' });
  const day = (o = {}) => U({ kind: 'booking', intents: ['stay_booking'], ...o });
  for (const say of ['اليوم', 'اليوم فقط']) {
    const c = conversation();
    const a = await c.step('تمديد', ext, dep);
    check(a.text.includes('حتى أي تاريخ'), `2 «تمديد» → the room and the date asked (${a.text})`);
    const b = await c.step(say, day({ dates_text: say, arrival_text: say }), { reply: `وصلتنا كلمة «${say}»، ما التاريخ؟` });
    check(b.text === `هل تقصد تمديد إقامتك ليلة واحدة، والمغادرة غدًا ${TOMORROW}؟` && b.next === 'collecting' && !b.types.includes('handoff') && !/وصلتنا/.test(b.text), `2 «${say}» → one question with tomorrow's date (${b.text} ${b.types})`);
    check(b.buttons.join() === 'hubd:yes,hubd:other', `2 … with its two buttons (${b.buttons})`);
    const d = say === 'اليوم' ? await c.step('فقط', U({ kind: 'small_talk', intents: ['other'], ack_only: true })) : await c.step('نعم', U({ kind: 'small_talk', intents: ['other'], ack_only: true }));
    check(d.next === 'human' && d.text.startsWith('سجّلنا طلب التمديد حتى') && d.text.includes('30 ديسمبر') && d.reason === 'extension', `2 «${say === 'اليوم' ? 'فقط' : 'نعم'}» → noted until tomorrow, the team (${d.text} ${d.next})`);
    check(/تاريخ المغادرة الجديد: 2026-12-30/.test(noteOf(d)) && !/الوصول/.test(noteOf(d)), `2 the note names the new departure (${noteOf(d)})`);
  }
  // 2 Jan 2027 (the lab, r01-05): the same answers when the model reads them as leaving — while the departure check still waits
  for (const say of ['اليوم', 'اليوم فقط', 'الليلة بس']) {
    const c = conversation();
    await c.step('تمديد', ext, dep);
    const b = await c.step(say, U({ kind: 'staff_request', intents: ['stay_service_request'], departure: 'leave', dates_text: say }), dep);
    check(b.text === `هل تقصد تمديد إقامتك ليلة واحدة، والمغادرة غدًا ${TOMORROW}؟` && b.next === 'collecting', `2 «${say}» read as leaving is still one more night (${b.text})`);
    const y = await c.step('نعم', U({ kind: 'small_talk', intents: ['other'], ack_only: true, departure: 'leave' }), dep);
    check(y.next === 'human' && y.text.startsWith('سجّلنا طلب التمديد حتى') && y.text.includes('30 ديسمبر'), `2 … and «نعم» notes it (${y.text})`);
  }
  {
    const c = conversation();
    await c.step('تمديد', ext, dep);
    const n = await c.step('ليلة وحدة بس', U({ kind: 'staff_request', intents: ['stay_service_request'], departure: 'leave' }), dep);
    check(n.next === 'human' && n.text.startsWith('سجّلنا طلب التمديد حتى') && n.text.includes('30 ديسمبر'), `2 «ليلة وحدة بس» read as leaving (${n.text})`);
    // a leaving word, or the button, still ends it
    const w = conversation();
    await w.step('تمديد', ext, dep);
    const out1 = await w.step('خلاص خروج', U({ kind: 'staff_request', intents: ['stay_service_request'], departure: 'leave' }), dep);
    check(out1.text.includes('طريقًا آمنًا'), `2 «خلاص خروج» is leaving (${out1.text})`);
    const k = conversation();
    await k.step('تمديد', ext, dep);
    const out2 = await k.step('[button:hubo:leave:row-1]', null, dep);
    check(out2.text.includes('طريقًا آمنًا'), `2 the button «سأغادر في موعدي» is leaving (${out2.text})`);
  }
  {
    const c = conversation();
    await c.step('تمديد', ext, dep);
    await c.step('اليوم فقط', day({ dates_text: 'اليوم فقط' }));
    const y = await c.step('[button:hubd:yes]', null);
    check(y.next === 'human' && y.text.startsWith('سجّلنا طلب التمديد حتى'), `2 the button «نعم» (${y.text})`);
    const e = conversation();
    await e.step('تمديد', ext, dep);
    await e.step('اليوم فقط', day({ dates_text: 'اليوم فقط' }));
    const o = await e.step('[button:hubd:other]', null);
    check(o.next === 'collecting' && o.text.includes('حتى أي تاريخ') && !o.types.includes('handoff'), `2 «تواريخ أخرى» → the date again (${o.text})`);
    const p = await e.step('إلى 2 يناير', day({ departure_text: '2 يناير', dates_text: 'إلى 2 يناير' }));
    check(p.next === 'human' && p.text.includes('2 يناير') && p.text.startsWith('سجّلنا طلب التمديد حتى'), `2 … then the date given (${p.text})`);
  }
  {
    // the button answered while the team holds the chat (wa-automation asks; no draft is open), then the date
    const c = conversation();
    await c.step('أبي أكلم موظف', U({ kind: 'staff_request', intents: ['human_request'] }));
    c.us(fixed('extend_ask_date', 'ar'));
    for (const phase of ['resume', 'waiting']) {
      const k = conversation();
      await k.step('أبي أكلم موظف', U({ kind: 'staff_request', intents: ['human_request'] }));
      k.us(fixed('extend_ask_date', 'ar'));
      const r = await k.step('2 يناير', day({ dates_text: '2 يناير', arrival_text: '2 يناير' }), { phase, min: 50 });
      check(r.text.startsWith('سجّلنا طلب التمديد حتى') && r.text.includes('2 يناير') && !/الوصول المبكر/.test(r.text), `2 ${phase}: the date after the button (${r.text})`);
      check(!/الوصول/.test(noteOf(r)), `2 ${phase}: never «الوصول» (${noteOf(r)})`);
    }
  }
  {
    // handed over with no date, then «يوم المغادرة غدًا»
    const c = conversation();
    await c.step('تمديد', ext, dep);
    const a = await c.step('ما أدري والله', U({ kind: 'unclear', intents: ['other'] }));
    check(a.next === 'human' && a.reason === 'extension' && !/وصلتنا/.test(a.text), `2 no day and no question → the team, the same question never twice (${a.text} ${a.tr})`);
    const b = await c.step('يوم المغادرة غدًا', day({ departure_text: 'غدًا', dates_text: 'يوم المغادرة غدًا' }), { phase: 'waiting' });
    check(b.text.startsWith('سجّلنا طلب التمديد حتى') && b.text.includes('30 ديسمبر'), `2 the date written after the hand-off completes it (${b.text} ${b.tr})`);
    const p = await c.step('هل المواقف مجانية؟', U({ kind: 'hotel_question', intents: ['facility_question'], topics: ['parking'] }), { phase: 'waiting', reply: 'المواقف مجانية.' });
    check(!/التمديد/.test(p.text), `2 … and nothing else is taken for it (${p.text})`);
  }
  {
    // the date in the first message, after the departure check: never asked back (the lab, 1 Jan 2027)
    const c = conversation();
    const a = await c.step('ودي أمدد إلى 31 ديسمبر', U({ kind: 'staff_request', intents: ['stay_service_request'], departure: 'extend', departure_text: '31 ديسمبر', dates_text: 'إلى 31 ديسمبر' }), dep);
    // 2 Jan 2027 (Ahmed): the room is not known → S5 once; the room alone then is enough — the date is never asked back
    check(a.next === 'collecting' && a.text === fixed('extend_details', 'ar') && a.buttons.every((b) => b.startsWith('hubr:')) && a.buttons.length === 3, `2 «أمدد إلى 31 ديسمبر» → the room asked, with the branch's types (${a.text} ${a.buttons})`);
    const r = await c.step('[button:hubr:king-room]', null, { title: 'غرفة بسرير كينج' });
    check(r.next === 'human' && /إلى الخميس 31 ديسمبر \(ليلتان\) بسعر 400 ريال /.test(r.text) && /تاريخ المغادرة الجديد: 2026-12-31/.test(noteOf(r)), `2 … its button → the price until that date, the team (${r.text} ${noteOf(r)})`);
  }
  {
    const c = conversation();
    const a = await c.step('أبغى أمدد إقامتي إلى 2 يناير', U({ kind: 'staff_request', intents: ['stay_service_request'], topics: ['extension'], departure_text: '2 يناير', dates_text: 'إلى 2 يناير' }));
    check(a.next === 'collecting' && a.text.endsWith(fixed('extend_details', 'ar')), `2 an extension with its date, no departure check: the room asked (${a.text})`);
    const r = await c.step('جناح بغرفة وصالة', U({ room_type: 'one-bedroom-suite' }));
    check(r.next === 'human' && /إلى السبت 2 يناير 2027 \(4 ليالٍ\) بسعر 920 ريالًا/.test(r.text) && /تاريخ المغادرة الجديد: 2027-01-02/.test(noteOf(r)), `2 … then the price until it (${r.text} ${noteOf(r)})`);
    const b = conversation();
    const q = await b.step('أبغى أمدد ليلة زيادة', U({ kind: 'staff_request', intents: ['stay_service_request'], topics: ['extension'], nights: 1 }));
    check(q.next === 'collecting' && q.text.endsWith(fixed('extend_details', 'ar')), `2 one more night, the room not known: S5 (${q.text})`);
  }
  check(handoffNote({ intent: 'extension', slots: { extend_until: '2027-01-02' }, stopped: 'collecting' }, 'x').includes('تاريخ المغادرة الجديد: 2027-01-02'), '2 the label');
});

await block('3', async () => {
  check(compareWords(['احتاج اصغر مساحة وأقل سعر']).join() === 'small,cheap' && compareWords(['وش أرخص غرفة؟']).join() === 'cheap' && compareWords(['the biggest one?']).join() === 'large' && compareWords(['أيهم الأوسع والأرخص']).join() === 'large,cheap', '3 the words');
  for (const x of ['فيه أرخص؟', 'سعر أقل شوي؟', 'العدد أكبر من شخصين', 'ابني أصغر من 6']) check(!compareWords([x]).includes('large') && !(x.startsWith('فيه') && compareWords([x]).length), `3 «${x}» compares nothing (${compareWords([x])})`);
  for (const lang of ['ar', 'en']) {
    const c = conversation({ unit: 'shafa-road', lang });
    await c.step(lang === 'ar' ? 'من 13 يناير إلى 15 يناير، شخصين بدون إفطار' : '13 to 15 January, two adults, no breakfast', WHERE({ adults: 2, breakfast: 'without', language: lang }));
    const a = await c.step(lang === 'ar' ? 'أحتاج أصغر مساحة وأقل سعر' : 'I need the smallest and cheapest', ASK({ language: lang }));
    check(a.types.includes('compare') && a.next === 'quoted' && !a.types.includes('handoff'), `3 ${lang}: compared (${a.types} ${a.next})`);
    const row = a.text.split('\n').find((l) => l.startsWith(lang === 'ar' ? 'الأصغر مساحة والأقل سعرًا: ' : 'Smallest and lowest price: '));
    check(!!row && /40 (?:م²|m²)/.test(row) && /400/.test(row), `3 ${lang}: the room by name, its size and its total (${a.text})`);
  }
  const d = conversation({ unit: 'shafa-road' });
  await d.step('من 13 يناير إلى 15 يناير، شخصين بدون إفطار', WHERE({ adults: 2, breakfast: 'without' }));
  const g = await d.step('وش أوسع غرفة؟', U({ kind: 'hotel_question', intents: ['facility_question'], topics: ['room_types'] }));
  check(g.types.includes('compare') && g.text.includes('الأكبر مساحة: '), `3 the largest (${g.text})`);
  const e = conversation({ unit: 'shafa-road' });
  const f = await e.step('وش أرخص غرفة؟', ASK());
  check(!f.types.includes('compare'), `3 nothing quoted yet → nothing compared (${f.types})`);
});

await block('4', async () => {
  const own = [{ ref: 'AR-20991231-QAQ1', status: 'confirmed', branch: 'airport-road', check_in: '2027-03-21', check_out: '2027-03-23', room: 'one-bedroom-suite', adults: 2, children: 0, source: 'website' }];
  const c = conversation({ bookings: own });
  const a = await c.step('السؤال عن تكلفة الإفطار', U({ kind: 'booking', intents: ['price_question'], topics: ['breakfast', 'price'] }), { reply: 'سعر الإفطار 25 ريالًا للشخص.' });
  check(a.types.join() === 'answer' && !a.types.includes('price_from') && !/متى/.test(a.text), `4 a booking to come: the breakfast question is answered, no list and no dates (${a.types} ${a.text})`);
  const b = await c.step('كم السعر؟', ASK());
  check(!b.types.includes('price_from') && b.text.includes(own[0].ref), `4 «كم السعر؟» → the guest's own booking named (${b.types} ${b.text.slice(0, 120)})`);
  const d = await c.step('لا، أبغى حجز جديد، كم السعر؟', ASK({ intents: ['stay_booking', 'price_question'] }));
  check(d.types.some((t) => ['price_from', 'ask', 'dates_question'].includes(t)), `4 another stay asked → the prices as usual (${d.types})`);
  const e = await conversation().step('كم السعر؟', ASK());
  check(e.types.includes('price_from'), `4 a guest with no booking → as before (${e.types})`);
  const X = 'Your website says that from 1 January 2027 breakfast is SAR 25. Is that included?';
  check(withoutQuotes(X) !== null && !/January/.test(withoutQuotes(X)) && /Is that included/.test(withoutQuotes(X)), `4 what the website says is not the guest's (${withoutQuotes(X)})`);
  check(!/يناير/.test(withoutQuotes('مكتوب في الموقع أن السعر من 1 يناير 25 ريالًا. هل هذا صحيح؟') ?? 'يناير') && !/5 مارس/.test(withoutQuotes('كتبتم «العرض حتى 5 مارس» هل يشملني؟') ?? '5 مارس'), '4 … in Arabic, and between quotation marks');
  check(withoutQuotes('أبغى غرفة من 5 مارس إلى 7 مارس') === null && withoutQuotes('I want to arrive on 5 March') === null, '4 a guest’s own dates stay');
  const q = conversation({ lang: 'en' });
  const r = await q.step(X, U({ kind: 'hotel_question', intents: ['policy_question'], topics: ['breakfast'], language: 'en', arrival_text: 'from 1 January 2027', dates_text: 'from 1 January 2027', check_in: '2027-01-01' }));
  check(!q.state.draft?.fields?.check_in && !r.f.understanding?.check_in, `4 a date inside a quoted sentence is no arrival (${JSON.stringify(r.f.understanding?.check_in)})`);
});

await block('5', async () => {
  check(fixed('ask_again_buttons', 'ar') === 'اختر من فضلك أحد الأزرار أدناه، أو اكتب اسم الخيار كما يظهر على الزر.', '5 word for word');
  const ms = readFileSync(new URL('../docs/guest-hub/copy-ms-id.md', import.meta.url), 'utf8').split(/\r?\n/).find((l) => l.startsWith('| ask_again_buttons |'));
  check(!!ms && ms.includes('معتمد — أحمد، 2027-01-01، محادثة التخطيط'), '5 its mark');
  const src = readFileSync(new URL('../supabase/functions/_shared/hub/engine.ts', import.meta.url), 'utf8');
  check((src.match(/ask_again_buttons/g) ?? []).length === 1 && /fixed\(options \? 'ask_again_buttons' : k/.test(src), '5 used only where the buttons are attached');
});

await block('6', async () => {
  const YES = ['لدينا عرض تمويلي لمنشأتكم', 'نمثل جهة استثمارية ونرغب في لقاء الإدارة', 'شركة تمويل تقدم حلولًا لكم', 'عندنا عرض استثماري للفندق', 'أبغى أتواصل معكم بخصوص تعاون تجاري', 'We have an investment proposal for your hotel', 'financing offer for your business', 'We provide funding to hospitality companies'];
  for (const x of YES) check(partnerWords([x]) && !turnFlags([x]).payment, `6 «${x}» → the partners, no payment question`);
  for (const x of ['هل عندكم تقسيط؟', 'كيف أدفع؟', 'أبغى استرداد المبلغ', 'Can I pay by card?', 'عرض خاص للغرف؟', 'فيه عرض؟']) check(!partnerWords([x]), `6 «${x}» is no proposal`);
  check(turnFlags(['كيف أدفع؟ تحويل بنكي؟']).payment === true, '6 a payment question is still one');
  const c = conversation({ unit: 'shafa-road' });
  const a = await c.step('السلام عليكم، نمثل شركة تمويل ونقدم عرضًا تمويليًا للمنشآت الفندقية', U({ kind: 'hotel_question', intents: ['payment_question'], topics: ['payment'] }), { reply: 'يسعدنا تواصلك. تجد بيانات فريق المبيعات هنا.' });
  check(a.types.includes('answer') && a.reason !== 'payment' && (a.f.topics ?? []).includes('groups_corporate') && !(a.f.topics ?? []).includes('payment'), `6 the partners' answer (${a.types} ${a.reason} ${a.f.topics})`);
});

await block('7', async () => {
  for (const x of ['ok', 'okk', 'تمام', 'طيب', 'شكرًا', 'الله يسلمك', '🙏', '👍']) check(bareAck(x), `7 «${x}» ends an exchange`);
  const dir = new URL('../supabase/migrations/', import.meta.url);
  const file = readdirSync(dir).find((f) => /_guest_hub_queue\.sql$/.test(f));
  const sql = readFileSync(new URL(file, dir), 'utf8');
  const fn = /function internal\.hub_ack_text[\s\S]*?\$\$;/.exec(sql)?.[0] ?? '';
  const src = readFileSync(new URL('../supabase/functions/_shared/hub/context.ts', import.meta.url), 'utf8');
  const list = [.../const ACK_PHRASES = \[([\s\S]*?)\];/.exec(src)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  // the migration's two patterns, run here on every phrase of context.ts (spaces doubled as the function doubles them)
  const pats = [...fn.matchAll(/regexp_replace\(r, '(\(\^\| \)[\s\S]*?\(\?= \))', ' ', 'g'\)/g)].map((m) => new RegExp(m[1], 'g'));
  check(pats.length === 2, `7 the migration's two word lists (${pats.length})`);
  for (const p of list) check(pats.reduce((r, re) => r.replace(re, ' '), ` ${p.replace(/ /g, '  ')} `).trim() === '', `7 «${p}» is settled by the queue too`);
});

for (const f of fails) console.log(`✗ ${f}`);
console.log(fails.length ? `hub-review0101-check: ${fails.length} of ${n} failed` : `hub-review0101-check: ${n} checks passed`);
process.exit(fails.length ? 1 : 0);
