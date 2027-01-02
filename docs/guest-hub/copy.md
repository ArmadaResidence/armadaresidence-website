# copy.md — Guest Hub fixed messages, labels and staff emails (step 2)

**Approved by Ahmed — 13 Nov 2026** [مقرر — 13 نوفمبر 2026] (with the same day's rules: nothing tells the guest it is AI; no privacy text; MSA only). Repository path after approval: `docs/guest-hub/copy.md`. Companion of `GUEST-HUB-SPEC.md` (v0.2). The assistant's free replies are written by the model from data; **everything in this file is fixed text** filled by code only.

**Rules applied to every line:** Modern Standard Arabic only, no dialect [مقرر — 13 نوفمبر 2026]; the guest addressed in the singular; no emoji; Western digits; amounts as the site writes them (`sarText`: «185 ريالًا»); dates as the emails write them (`longDate`); counted nouns through `countWord` («ليلة واحدة»، «ليلتان»، «3 ليالٍ»); «شقق فندقية» for Airport Road and the rest of the terminology of CLAUDE.md §4; no time promise; no fact that is not in the data; **no word that presents the reply as automated (AI, bot, assistant, «آلي», «مساعد») and no claim to be a person** [مقرر — 13 نوفمبر 2026]; button titles ≤ 20 characters and never an opt-out word. `{…}` = filled by code. English quotation marks are typographic (“ ”).

---

## 1. Greeting

Nothing tells the guest it is AI [مقرر — 13 نوفمبر 2026]: no introduction, no name, no signature. The first reply of an episode opens with a plain greeting; every reply speaks as the property in the first person plural («نحن») — never «أنا».

**1.1 New guest**

```
مرحبًا بك في {unit_name}.
```
```
Welcome to {unit_name}.
```

**1.2 Returning guest** (a name from a past booking — never the WhatsApp profile name)

```
أهلًا بعودتك، {first_name}.
```
```
Welcome back, {first_name}.
```

`{unit_name}`: «أرمادا ريزيدنس – طريق المطار»، «أرمادا ريزيدنس – طريق الشفا» (`branches.json → name_ar / name_en`), «مقهى ومطعم أرمادا ريزيدنس» (`dining_venues`).

**1.3 "Are you a bot?" / «انت إنسان؟»** — no reply from the assistant: the conversation goes to the team at once with the general hand-off notice (§5), and a staff member answers.

**1.4 A greeting with no question** — the greeting, then:

```
كيف نساعدك؟
```
```
How can we help?
```

Quick replies — branch numbers: «حجز إقامة» · «لدي سؤال» · «التحدث مع موظف» / “Book a stay” · “I have a question” · “Talk to our team”.
Quick replies — dining numbers: «قائمة الطعام» · «العروض» · «التحدث مع موظف» / “Menu” · “Offers” · “Talk to our team”.

A greeting with no question later in the episode (any state but the first message) gets the same «كيف نساعدك؟» and quick replies, without the greeting line [مقرر — 14 نوفمبر 2026].

**1.5 Salaam** [مقرر — اعتماد أحمد، 14 نوفمبر 2026] — when the guest's message contains a salaam («السلام عليكم» and its variants), the Arabic reply opens with «وعليكم السلام». English replies are unchanged. The first reply of an episode:

```
وعليكم السلام، مرحبًا بك في {unit_name}.
```

…then, when the message has no question, «كيف نساعدك؟» and the quick replies (1.4). Later in the episode, a greeting with no question:

```
وعليكم السلام، كيف نساعدك؟
```

Later in the episode, a salaam with a question — this line, then the answer (the same rule; this line's wording is the session's, for Ahmed's review):

```
وعليكم السلام.
```

**1.6 Thanks with nothing else** («شكرًا»، "thanks") [مقرر — اعتماد أحمد، 14 نوفمبر 2026; the English line is the session's, kept as Ahmed asked] — never silence, never «لم أعرف الإجابة»:

```
العفو، يسعدنا خدمتك في أي وقت.
```
```
You’re welcome — we are happy to help any time.
```

**1.7 The quick replies' answers** [مقرر — اعتماد أحمد، 15 نوفمبر 2026] — routed by the button's id before the model; the same words typed by the guest get the same answer.

- «لدي سؤال» / “I have a question”:

```
تفضّل، اكتب سؤالك.
```
```
Go ahead and type your question.
```

- «التحدث مع موظف» / “Talk to our team”: the general hand-off notice (§5), the team at once.
- «حجز إقامة» / “Book a stay”: the booking conversation (§4.0).

**1.8 Small talk is written by the model** [مقرر — أحمد، 15 نوفمبر 2026]. Greetings, «كيف الحال», courtesy, thanks, compliments and goodbyes get a short natural reply written by the model within the rules (prompts.md §2, ACTION chat: Modern Standard Arabic, «نحن», no emoji, no fact, no automated wording); a message that is not clear gets one short clarifying question (ACTION clarify) and a message outside Armada's services a short polite redirect (ACTION redirect). The code still adds the greeting line of 1.1 / 1.2 to the first reply and «وعليكم السلام» to a reply to a salaam (1.5). The fixed lines of 1.4, 1.6 and §5 «Outside Armada's services» are kept only as the fallback when the model cannot be used. A bare acknowledgement right after our answer («تمام»، «أوكي»، 👍, a reaction) may get no reply.

---

## 2. Dates

**Dates are resolved by code** [مقرر — أحمد، 17 نوفمبر 2026, H9 fix 3]: the understanding copies the guest's date words; `_shared/hub/dates.ts` turns them into dates against today in Asia/Riyadh — «اليوم»، «بكرة»، «بعد بكرة»، a weekday with «الجاي» / «اللي جاي» / «القادم» (the coming one; today's weekday → next week's), «الأسبوع الجاي»، «الويكند» (Thursday → Saturday), «ليلة الجمعة» (check-in Thursday), «أول الشهر الجاي»، a day and a month, spoken numbers («تسعتاشر»)، Arabic-Indic or Western digits, nights, and Hijri dates (Umm al-Qura). Every stay date the guest reads shows the weekday, the Gregorian date and the Hijri date: «الخميس 19 نوفمبر 2026 (9 جمادى الآخرة 1448)». Anything the code cannot settle is asked back with the candidate(s) — 2.1 or 2.3 — never guessed.

**2.1 Confirming dates the code understood from words** («الخميس الجاي»)

```
للتأكيد: إقامتك من {check_in} إلى {check_out}، {nights_text}. هل هذا صحيح؟
```
```
To confirm: your stay is from {check_in} to {check_out}, {nights_text}. Is that right?
```
30 Nov 2026 (Ahmed): sent for EVERY stay whose dates came from relative words — «اليوم»، «الليلة»، «بكرة»، a weekday, «الويكند»، «بعد N أيام» — before any booking or request. **Approved by Ahmed, 1 Dec 2026 in chat**, with two changes: in THIS line `{check_in}` / `{check_out}` are the weekday, the day and the Gregorian month — the year only when the stay is not in the current year, the Hijri date only when the guest wrote a Hijri date (`dates.ts → confirmDateText`). Filled example: «للتأكيد: إقامتك من الاثنين 30 نوفمبر إلى الأربعاء 2 ديسمبر، ليلتان. هل هذا صحيح؟» / “To confirm: your stay is from Monday 30 November to Wednesday 2 December, 2 nights. Is that right?”. `{nights_text}`: 1 «ليلة واحدة» · 2 «ليلتان» · 3–10 «N ليالٍ» · 11 and above «N ليلة»; “1 night” / “N nights” (`booking.ts → nightsText`). A weekday equal to today's weekday is today; only «الجاي» / «القادم» / "next" moves it a week ahead.
Buttons: «نعم» · «تواريخ أخرى» / “Yes” · “Other dates”.

**2.2 A Hijri date** — no longer sent since H9 fix 3 (17 Nov 2026): Hijri dates are read and answered like Gregorian ones; the line stays for the record.

```
نتعامل مع التواريخ بالتقويم الميلادي. اكتب لنا تاريخي الوصول والمغادرة بالميلادي من فضلك.
```
```
We work with Gregorian dates. Please send us your arrival and departure dates in the Gregorian calendar.
```

**2.3 Date questions and the apology** [H9 fix 3 — Ahmed, 17 Nov 2026; the wording is the session's, for Ahmed's review]. `{check_in}`, `{date}`, `{date_a}`, `{date_b}` are stay dates as above (weekday, Gregorian, Hijri). One question at a time; the buttons of 2.1 go with the confirm lines. `{example}` / `{example_from}` / `{example_to}` (29 Dec 2026, Ahmed — here and in §4.12): the coming Thursday, and that Thursday with the Sunday after it, worked out from today in every language — a typed example had gone past.

| Case | Arabic | English |
|---|---|---|
| Confirm an arrival only (a day that has passed this month → next month's; «أول الشهر») | «هل تقصد الوصول يوم {check_in}؟» | “Do you mean arriving on {check_in}?” |
| A weekday that does not match the day | «هل تقصد يوم {date_a} أم يوم {date_b}؟» | “Do you mean {date_a} or {date_b}?” |
| «الليلة» / «الحين» / «الآن» / "tonight" / "now" written between 00:00 and 06:00 Riyadh (Ahmed, 1 Dec 2026 in chat — replaces the line of 30 Nov; {weekday_date} = today's weekday and date, e.g. «الثلاثاء 1 ديسمبر»; «مساء اليوم» → check-in today; «أصل الآن» → the team, reason arrive_now — which night it counts as is reception's decision) | «هل وصولك الآن، أم مساء اليوم {weekday_date}؟» — buttons «أصل الآن» · «مساء اليوم» | “Are you arriving now, or this evening, {weekday_date}?” — “Arriving now” · “This evening” |
| A date that has passed | «يوم {date} قد مضى. ما تاريخ وصولك؟» | “{date} has already passed. When will you arrive?” |
| A departure on or before the arrival | «يكون تاريخ المغادرة بعد الوصول يوم {check_in}. ما تاريخ مغادرتك، أو كم ليلة ستقيم؟» | “The departure comes after your arrival on {check_in}. When will you leave, or how many nights will you stay?” |
| «الأسبوع الجاي» without a day | «في أي يوم من الأسبوع القادم تصل؟ يبدأ الأسبوع القادم يوم {date}.» | “Which day next week will you arrive? Next week starts on {date}.” |
| Dates that cannot be read | «اكتب لنا من فضلك يوم الوصول ويوم المغادرة، مثل: {example}.» | “Please tell us your arrival and departure days, for example: {example}.” |
| The apology (a guest annoyed with the conversation — one line before the fix, never a hand-off) | «نعتذر عن سوء الفهم.» | “Sorry for the misunderstanding.” |
| A room price asked again without dates (never a price; the website's link) | «تختلف أسعار الغرف حسب تواريخ الإقامة، ويسعدنا أن نتحقق لك من أي تاريخ تختاره: اكتب لنا يوم الوصول وعدد الليالي. ويمكنك كذلك الاطلاع على الأسعار والحجز من الموقع: {booking_url}» | “Room prices depend on the dates of your stay, and we’d be glad to check any dates for you: tell us your arrival day and the number of nights. You can also see the prices and book on our website: {booking_url}” |

---

## 3. Room cards

One interactive message per room type: the room's published cover as the header image, then:

```
{room_name}
{size_m2} م² · {beds}
من {check_in} إلى {check_out}
{breakfast_text} · {nights_text}
الإجمالي: {total} شامل الضريبة
{badge}
```
```
{room_name}
{size_m2} m² · {beds}
{check_in} to {check_out}
{breakfast_text} · {nights_text}
Total: {total} incl. VAT
{badge}
```

- With an offer the total line reads «الإجمالي: ~{base_total}~ {total} شامل الضريبة» and the next line is `{offer_name}` (WhatsApp shows `~…~` struck through).
- `{check_in}` / `{check_out}`: the stay's dates with the weekday and the Hijri date (§2, H9 fix 3 — Ahmed, 17 Nov 2026).
- `{breakfast_text}`: «مع الإفطار» / «بدون إفطار» — “With breakfast” / “Without breakfast”.
- `{badge}`: the booking form's own labels, reused from `ui.json` — «تأكيد فوري» or «طلب حجز — يؤكده الاستقبال».
- Button: «احجز» / “Book”.

- `{badge}` for a request carries the reason on the next line: the booking form's reason text (`quote_reasons`), reused.
- `{beds}`: the room catalog's bed line («الغرف»); a card whose type needs an extra bed for the party adds «· {extra_beds_text}».

**Photo cards only, three at a time** [مقرر — أحمد، 16 نوفمبر 2026, H8 — replaces the list message of v0.2]: the room types are ALWAYS photo cards with the type's published cover from «الصور» as the header — never a text list instead. At most three cards at a time: the types that fit the party (adults ≤ capacity) first, and a returning guest's previous type (a confirmed past stay on the same phone) first of all when it is offered for these dates; then the instant ones before the requests, then the catalog's order. When more types fit, the last card is followed by one line with the button «غرف أخرى» / “More rooms”, which sends the next three. A bookable type without a published cover is sent as the same card without an image (and named in the session report). The «إياب» members' price applies only when the profile is a member with recorded consent, by code (the members' offer code passed to `quote_stay`).

---

## 4. The booking summary and the results

**4.0 The booking link — the fallback only** [مقرر — أحمد، 15 نوفمبر 2026; since H8 (16 نوفمبر 2026) the fallback only; the lines' wording is the session's, for Ahmed's review] — before H8 this was the whole booking conversation; since H8 the booking is made in the chat (§3, 4.1–4.3) and these lines are sent only when the branch's `show_prices` or `instant_booking` is off, or the engine cannot quote: the model asks for the dates and the number of guests (prompts.md §2, ACTION ask); once both are known the code quotes every room type of the branch from the rate calendar (the adapter, `quote_stay`) and ends with the website's booking link and the team.

The question when the model cannot be used:

```
متى موعد وصولك ومغادرتك، وكم عدد الضيوف؟
```
```
When do you arrive and leave, and how many guests are staying?
```

The quote's first line (then one line per room type: «{room_name}: {total}»; the nights added 30 Nov 2026, approved by Ahmed, 1 Dec 2026 in chat):

```
الأسعار لإقامتك من {check_in} إلى {check_out} ({nights_text})، شاملة الضريبة:
```
```
Prices for your stay from {check_in} to {check_out} ({nights_text}), VAT included:
```

The last line, with the quick reply «التحدث مع موظف» / “Talk to our team” (`{booking_url}` from the card «روابط الموقع»):

```
يمكنك إكمال الحجز من الموقع: {booking_url}
أو اختر «التحدث مع موظف» ليكمل معك فريقنا.
```
```
You can complete your booking on our website: {booking_url}
Or choose “Talk to our team” and our team will continue with you.
```

**4.1 Summary** (lines in brackets appear only when they apply)

```
ملخص حجزك
الفرع: {branch_name}
الوصول: {check_in}
المغادرة: {check_out} ({nights_text})
الغرفة: {room_name}
الضيوف: {guests_text}
[السرير الإضافي: {extra_beds_text}]
الإفطار: {breakfast_text}
الاسم: {guest_name}
الإجمالي: {total} شامل الضريبة
[خصم العرض: {discount} — {offer_name}]
{instant_line}
الدفع عند الوصول إلى الفندق.
{cancellation_sentence}
```
```
Your booking summary
Property: {branch_name}
Check-in: {check_in}
Check-out: {check_out} ({nights_text})
Room: {room_name}
Guests: {guests_text}
[Extra bed: {extra_beds_text}]
Breakfast: {breakfast_text}
Name: {guest_name}
Total: {total} incl. VAT
[Offer discount: {discount} — {offer_name}]
{instant_line}
Payment on arrival at the hotel.
{cancellation_sentence}
```

- With an offer the total line strikes the base total through, as in 3.
- `{instant_line}` — instant: «يتأكد حجزك فورًا عند الضغط على «تأكيد الحجز».» / “Your booking is confirmed instantly when you tap “Confirm booking”.” — request: «هذا طلب حجز يراجعه الاستقبال ويؤكده لك. السبب: {reason}» / “This is a booking request that reception reviews and confirms with you. Reason: {reason}”. `{reason}` = the booking form's reason texts, reused.
- `{cancellation_sentence}` = `policies.json → cancellation.ar / en`, exactly.
- Buttons: «تأكيد الحجز» · «تعديل» · «ليس الآن» / “Confirm booking” · “Change” · “Not now”.

**4.2 Results**

| Case | Arabic | English |
|---|---|---|
| Confirmed (after the official template) | «تم تأكيد حجزك رقم {ref}، وتجد التفاصيل في رسالة التأكيد. هل نساعدك في شيء آخر؟» | “Your booking {ref} is confirmed; the details are in the confirmation message. Can we help with anything else?” |
| Request (after the official template) | «وصلنا طلب حجزك رقم {ref}، وسيراجعه الاستقبال ويؤكده لك. تجد التفاصيل في رسالة الطلب.» | “We’ve received your booking request {ref}; reception will review and confirm it with you. The details are in the request message.” |
| Price changed | «تغيّر سعر هذه الإقامة منذ عرضه عليك: كان {old_total} وأصبح {new_total} شامل الضريبة. هذا ملخصك المحدّث:» | “The price of this stay has changed since it was shown to you: it was {old_total} and is now {new_total} incl. VAT. Here is your updated summary:” |
| Sold out, others available | «سبقك ضيف آخر إلى آخر غرفة من هذا النوع في تواريخك. هذه الغرف المتاحة للتواريخ نفسها:» | “Another guest has just taken the last room of this type for your dates. These rooms are available for the same dates:” |
| Nothing instant | «لا تتوفر غرفة للحجز الفوري في هذه التواريخ، ويمكننا تسجيل طلب حجز يراجعه الاستقبال.» — buttons «سجّل طلب حجز» · «تواريخ أخرى» | “No room can be confirmed instantly for these dates. We can register a booking request for reception to review.” — “Register a request” · “Other dates” |
| Second tap | «حجزك مسجّل برقم {ref}.» | “Your booking is already registered as {ref}.” |
| An older summary tapped | «تغيّر هذا الملخص، وهذا هو الملخص الحالي:» | “This summary has changed; here is the current one:” |
| Summary refreshed | «حدّثنا لك السعر والتوافر:» | “We’ve refreshed the price and availability for you:” |
| «ليس الآن» | «حسنًا. متى أردت المتابعة، اكتب لنا هنا.» | “All right. Whenever you’d like to continue, write to us here.” |


**4.3 Booking in the chat — the lines the code fills** [مقرر — أحمد، 16 نوفمبر 2026, H8; the wording is the session's except the summary (4.1) and the results (4.2), for Ahmed's review]

The model asks for what is missing (prompts.md §2, ACTION ask) — the branch, the dates and the guests together, then breakfast (with or without — required, no default), then the children's ages only when breakfast is chosen with children, then (after the room is picked) the full name. These lines are its fallbacks and the code's own pieces:

| Case | Arabic | English |
|---|---|---|
| Book button | «احجز» | “Book” |
| More rooms line | «لدينا غرف أخرى تناسب إقامتك.» | “We have more rooms for your stay.” |
| More rooms button | «غرف أخرى» | “More rooms” |
| Summary buttons | «تأكيد الحجز» «تعديل» «ليس الآن» | “Confirm booking” “Change” “Not now” |
| Breakfast question | «هل تريد الإقامة مع الإفطار أو بدونه؟» | “Would you like your stay with breakfast or without?” |
| Children's ages question | «كم عمر كل طفل؟ نحتاج الأعمار لحساب الإفطار فقط.» | “How old is each child? We need the ages only to price breakfast.” |
| Full name question | «ما الاسم الكامل للحجز؟» | “What is the full name for the booking?” |
| Departure question (the arrival known — H9 fix 3) | «وصولك يوم {check_in}. كم ليلة ستقيم، أو ما تاريخ مغادرتك؟» | “You arrive on {check_in}. How many nights will you stay, or when will you leave?” |
| Change question | «ما الذي تريد تغييره في حجزك؟» | “What would you like to change in your booking?” |
| Instant line | «يتأكد حجزك فورًا عند الضغط على «تأكيد الحجز».» | “Your booking is confirmed instantly when you tap “Confirm booking”.” |
| Request line | «هذا طلب حجز يراجعه الاستقبال ويؤكده لك. السبب: {reason}» | “This is a booking request that reception reviews and confirms with you. Reason: {reason}” |
| Breakfast text | «مع الإفطار» «بدون إفطار» | “With breakfast” “Without breakfast” |
| Total line | «الإجمالي: {total} شامل الضريبة» | “Total: {total} incl. VAT” |
| Stay dates line (30 Nov 2026, Ahmed: under every result line of 4.2 / 4.4 — confirmed, request, chat request; approved by Ahmed, 1 Dec 2026 in chat) | «إقامتك: من {check_in} إلى {check_out}، {nights_text}.» | “Your stay: from {check_in} to {check_out}, {nights_text}.” |

- `{nights_text}`, `{guests_text}`, `{extra_beds_text}`: counted by code with Arabic number agreement («ليلة واحدة»، «ليلتان»، «3 ليالٍ»، «11 ليلة»; «بالغ واحد»، «بالغان»، «3 بالغين»؛ «طفل واحد»، «طفلان»، «3 أطفال»؛ «سرير إضافي واحد»، «سريران إضافيان») — “1 night”, “2 adults”, “1 child”, “1 extra bed”.
- After «تأكيد الحجز» the guest gets exactly what a website booking sends: the official template `booking_confirmed_v2` or `booking_request_received` first, then the result line of 4.2; a second tap answers «حجزك مسجّل برقم {ref}.» and sends nothing else.
- A number with «يُعامَل كضيف للتجربة» on books a TEST reservation: the same messages and the same template reach the phone; it never takes a room, no reception email, and it is cancelled by itself after one hour without any message.

**4.4 Chat bookings are requests; cancellations and alternatives** [مقرر — أحمد، 18 نوفمبر 2026, H10 — D1: until the dashboard inventory matches real occupancy, every booking made in the chat is a booking request that reception confirms; the website is unchanged. The footer, the button, the sent line, the thanks after a cancellation, the alternatives offer and its buttons and the waiting line are Ahmed's; the other lines are the session's, for Ahmed's review]

The room cards carry no badge (never «تأكيد فوري») and show only the types the engine shows available (all of them as requests when none is); the summary's `{instant_line}` is the request footer below and its first button is «إرسال طلب الحجز».

| Case | Arabic | English |
|---|---|---|
| Chat request footer | «سيصل طلبك إلى فريق الاستقبال ليؤكده لك هنا في أقرب وقت.» | “Your booking request will reach our reception team, who will confirm it with you here as soon as possible.” |
| Send request button | «إرسال طلب الحجز» | “Send booking request” |
| Chat request sent (after the official request template) | «وصل طلب حجزك رقم {ref}، وسيؤكده لك فريق الاستقبال هنا في أقرب وقت.» | “We've received your booking request {ref}; our reception team will confirm it with you here as soon as possible.” |
| Thanks after a cancellation (no confirmed upcoming booking) | «العفو، يسعدنا خدمتك في أي وقت.» | “You’re welcome; we’re glad to help any time.” |
| Alternatives offer (once, right after reception cancels a chat booking or request for no availability, inside the 24-hour window) | «يمكنني أن أعرض لك الغرف المتاحة في التواريخ نفسها أو في فرعنا الآخر. هل ترغب في ذلك؟» — buttons «اعرض البدائل» · «لا، شكرًا» | “We can show you the rooms available on the same dates or at our other property. Would you like that?” — “Show alternatives” · “No, thanks” |
| Why a booking was cancelled (the recorded reason's guest phrase, `policies.json → cancellation_reasons`) | «نعتذر لك، أُلغي حجزك رقم {ref} {reason}.» | “We’re sorry: your booking {ref} was cancelled. Reason: {reason}.” |
| Alternatives — the same property | «هذه الغرف المتاحة في التواريخ نفسها:» | “These rooms are available for the same dates:” |
| Alternatives — the other property | «لا تتوفر غرفة في {branch_name} لهذه التواريخ، وهذه الغرف المتاحة في {other_branch}:» | “No room is available at {branch_name} for these dates; these rooms are available at {other_branch}:” |
| Alternatives — nothing on these dates | «لا تتوفر غرف في الفرعين لهذه التواريخ. ما التواريخ الأخرى التي تناسبك؟» | “No rooms are available at either property for these dates. Which other dates suit you?” |
| Still with reception (at most every 30 minutes while a hand-off waits; the staff on shift alerted again) | «ما زال طلبك مع فريق الاستقبال، وسيردّون عليك هنا.» | “Your request is still with our reception team; they will reply to you here.” |
| The same cards asked about again | «البطاقات أعلاه تعرض الغرف المناسبة لإقامتك وإجمالي كل منها. اضغط زر الحجز تحت الغرفة التي تناسبك، أو اكتب اسمها.» | “The cards above show the rooms that suit your stay and the total for each. Tap the book button under the room you like, or type its name.” |
| A link with no text | «وصلنا الرابط. ما الذي تحتاجه بخصوصه؟» | “We’ve received the link. What do you need about it?” |
| A discount asked and no offer applies | «السعر المعروض هو السعر الحالي لهذه التواريخ.» | “The price shown is the current price for these dates.” |

The staff alert lines (`hub_staff_alert` {{5}}, staff-facing): «تأكيد طلب حجز» (at creation, to the slots on shift) and «طلب حجز لم يُؤكَّد بعد 15 دقيقة» (to the branch's «مدير الاستقبال» slots, with an alert in «التنبيهات»). A payment question (method, transfer, account, refund, deposit, payment confirmation) → the hand-off notice of §5 at once.

---

**4.5 Weekly review fixes** [مقرر — أحمد، 24 نوفمبر 2026, H11: the unsupported message, the pending request, the extension and the promise «في أقرب وقت» are Ahmed's; the switched-off type, the summary waiting and the photo lines are the session's, for Ahmed's review. The line of an instant summary: **approved by Ahmed, 26 Dec 2026, in the planning chat** (all four languages) — the reply names the button really under that summary]

| Case | Arabic | English |
|---|---|---|
| A message type we cannot open (once; a second one in a row → the team) | «وصلتنا رسالتك لكن لم نتمكن من فتحها. هل يمكنك كتابتها نصًا؟» | “We received your message but couldn't open it. Could you type it as text?” |
| A booking request still waiting (first in the reply when the guest writes again; the staff on shift alerted again) | «طلب حجزك لا يزال لدى فريق الاستقبال، وسيؤكده لك هنا في أقرب وقت.» | “Your booking request is still with our reception team, and they will confirm it here as soon as possible.” |
| Extension — the date (after «أرغب في التمديد») | «حتى أي تاريخ تريد تمديد إقامتك؟» | “Until which date would you like to extend your stay?” |
| Extension — handed to reception with the date | «سجّلنا طلب التمديد حتى {date}، وسيكمل معك فريق الاستقبال في هذه المحادثة لتأكيده.» | “We've noted your extension request until {date}; our reception team will continue with you in this chat to confirm it.” |
| A room type switched off here, on at the other branch | «الحجز غير متاح حاليًا لـ{room} في {branch_name}، ويمكنك حجز النوع نفسه في {other_branch}. هل تودّ أن نعرض لك الأسعار هناك؟» | “Booking isn't available for the {room} at {branch_name} at the moment, but you can book the same room type at {other_branch}. Would you like to see the prices there?” |
| A room type switched off at both branches (then the hand-off notice) | «الحجز غير متاح حاليًا لـ{room} في {branch_name}.» | “Booking isn't available for the {room} at {branch_name} at the moment.” |
| The summary already sent and nothing changed — a booking request (the button under it is «إرسال طلب الحجز») | «ملخص حجزك أعلاه جاهز. اضغط زر «إرسال طلب الحجز» تحته ليصل طلبك إلى فريق الاستقبال.» | “Your booking summary above is ready. Tap «Send booking request» under it to send your request to our reception team.” |
| The summary already sent and nothing changed — an instant booking (the button under it is «تأكيد الحجز») | «ملخص حجزك أعلاه جاهز. اضغط زر «تأكيد الحجز» تحته ليتأكد حجزك.» | “Your booking summary above is ready. Tap “Confirm booking” under it to confirm your booking.” |
| Photos of a room type (the caption of its published photo) | «{room} في {branch_name}. تجد مزيدًا من الصور والتفاصيل في هذه الصفحة: {url}» | “The {room} at {branch_name}. You'll find more photos and details on this page: {url}” |
| No published photo of the room type | «تجد صور {room} وكل التفاصيل في هذه الصفحة: {url}» | “You'll find photos of the {room} and all the details on this page: {url}” |
| Photos of the packages | «تجد صور الباقات وتفاصيلها في صفحة المناسبات: {url}» | “You'll find photos and details of the packages on our Celebrations page: {url}” |
| Which room's photos (no type named yet) | «يسعدنا ذلك. تجد صور كل أنواع الغرف في صفحة الفرع: {url}» | “With pleasure. You'll find photos of every room type on the branch page: {url}” |

**4.6 Instagram and Messenger, and data deletion** [مقرر — أحمد، 25 نوفمبر 2026, S1: the two deletion lines are Ahmed's; the branch and mobile questions are the session's, for Ahmed's review]

| Case | Arabic | English |
|---|---|---|
| Data deletion request received (any channel: «احذف بياناتي», “Delete my data” and close variants) | «وصلنا طلبك لحذف بياناتك، وسنبلغك هنا عند الانتهاء.» | “We've received your request to delete your data; we'll let you know here when it's done.” |
| Data deletion done (sent only while the messaging window is open) | «تم حذف بيانات محادثاتك معنا.» | “Your conversation data with us has been deleted.” |
| Which branch (Instagram / Messenger: only when the answer depends on the branch; the quick replies are the two branch names) | «في أي فرع تقصد: طريق المطار أم طريق الشفا؟» | “Which branch do you mean: Airport Road or Shafa Road?” |
| Mobile number for a booking (Instagram / Messenger: no number is known on these channels) | «ما رقم جوالك الذي نسجّل به الحجز؟» | “What mobile number should we put the booking under?” |
| A mobile number that cannot be read | «لم نتمكن من قراءة الرقم، اكتبه من فضلك كاملًا مع رمز الدولة.» | “We couldn't read the number; please write it in full with the country code.” |

**4.7 «السوشيال» — the hand-off and booking-request lines on Instagram and Messenger** [مقرر — أحمد، 26 نوفمبر 2026, S3: S8 — reception has no role in the social channels, every social hand-off goes to the social team; S9 — a social chat booking request goes to the chosen branch's reception, who confirm it; the confirmation reaches the guest by WhatsApp at the number given. These lines replace their WhatsApp twins on «السوشيال» only (`copy.ts → fixed(…, brand)`). **The wording is Ahmed's final version of 26 Nov 2026.**]

| Case | Arabic | English |
|---|---|---|
| Social — change or cancel an existing booking | «يتولى فريقنا تعديل الحجز وإلغاءه، وسيكمل معك أحد أفراده في هذه المحادثة.» | “Our team handles booking changes and cancellations; a team member will continue with you in this chat.” |
| Social — 2 to 4 rooms | «يرتّب فريقنا حجز أكثر من غرفة، وسيكمل معك أحد أفراده في هذه المحادثة.» | “Our team arranges bookings for more than one room; a team member will continue with you in this chat.” |
| Social — early check-in or extension | «الوصول المبكر وتمديد الإقامة حسب التوافر، ويؤكدهما فريقنا. سيكمل معك أحد أفراده في هذه المحادثة.» | “Early check-in and extensions depend on availability and are confirmed by our team. A team member will continue with you in this chat.” |
| Social — still with the team | «ما زال طلبك لدى فريقنا، وسيرد عليك أحد أفراده هنا.» | “Your request is still with our team; a team member will reply to you here.” |
| Social — extension handed with the date | «سجّلنا طلب التمديد حتى {date}، وسيكمل معك فريقنا في هذه المحادثة لتأكيده.» | “We've noted your extension request until {date}; our team will continue with you in this chat to confirm it.” |
| Social — package order for today | «سنتحقق مع فريقنا من إمكانية ترتيبها اليوم، وسيكمل معك أحد أفراده في هذه المحادثة.» | “We'll check with our team whether it can be arranged today; a team member will continue with you in this chat.” |
| Social — package order sent, with the summary | «وصل طلبك إلى فريقنا: {package} في {branch_name} بتاريخ {date}. سيكمل معك أحد أفراده في هذه المحادثة لتأكيد التفاصيل.» | “Your request has reached our team: {package} at {branch_name} on {date}. A team member will continue with you in this chat to confirm the details.” |
| Social — package order sent | «وصل طلبك إلى فريقنا، وسيكمل معك أحد أفراده في هذه المحادثة لتأكيد التفاصيل.» | “Your request has reached our team; a team member will continue with you in this chat to confirm the details.” |
| Social — chat request footer | «سيصل طلبك إلى فريق الاستقبال ليؤكده لك في أقرب وقت، ويصلك التأكيد عبر واتساب على رقم جوالك.» | “Your booking request will reach our reception team, who will confirm it as soon as possible; the confirmation will reach you on WhatsApp at your mobile number.” |
| Social — chat request sent | «وصل طلب حجزك رقم {ref}، وسيؤكده لك فريق الاستقبال في أقرب وقت، ويصلك التأكيد عبر واتساب.» | “We've received your booking request {ref}; our reception team will confirm it as soon as possible, and the confirmation will reach you on WhatsApp.” |
| Social — a booking request still waiting | «طلب حجزك لا يزال لدى فريق الاستقبال، وسيصلك التأكيد عبر واتساب في أقرب وقت.» | “Your booking request is still with our reception team; the confirmation will reach you on WhatsApp as soon as possible.” |

**4.8 From the ads analysis — price first, the package question and its follow-up** [مقرر — أحمد، 27 نوفمبر 2026 (the ads analysis of 27 Nov 2026: 36 guests stopped at the dates question, 32 after the package list). Each behind its switch in «إعدادات المساعد» → «المفاتيح العامة» (`hub_price_first`, `hub_package_followup`). The buttons' labels are Ahmed's; the dates question «يختلف السعر حسب تواريخ الإقامة. متى تنوي الإقامة؟» approved by Ahmed, 16 Dec 2026 in chat; the other lines are the session's wording, for Ahmed's review]

A room price asked without dates: the head, then one line per room type of the branch shown on the site (the lowest open rate of the next 30 nights in the dashboard rate calendar, `public.hub_from_prices`; written by the code, never the model), then the dates question with its four quick replies (WhatsApp: a list, «اختر الموعد»). A type with no open rate in those nights is left out; no type at all → the dates question alone.

| Case | Arabic | English |
|---|---|---|
| Price first — the head | «أسعار الغرف في {branch_name} خلال الأيام الثلاثين القادمة:» | “Room prices at {branch_name} over the next 30 days:” |
| Price first — a room line | «{room}: يبدأ من {price} لليلة شامل الضريبة» | “{room}: From {price} per night incl. VAT” |
| Price first — the dates question | «يختلف السعر حسب تواريخ الإقامة. متى تنوي الإقامة؟» — buttons «الليلة» · «بكرة» · «نهاية الأسبوع» · «تاريخ آخر» · list button «اختر الموعد» | “The price depends on your dates. When would you like to stay?” — “Tonight” · “Tomorrow” · “This weekend” · “Another date” · “Choose” |
| Price first — another date | «اكتب لنا تاريخ وصولك وعدد الليالي.» | “Please write your arrival date and the number of nights.” |
| Package question (right after the package list) | «أي باقة تناسبك؟ اختر الباقة، واكتب لنا تاريخ مناسبتك.» — list button «اختر الباقة» | “Which package suits you? Pick one and tell us the date of your occasion.” — “Choose” |
| Package follow-up (ONCE, 3 hours after the package question, only inside the 24-hour window; never when the guest wrote anything since, opted out or is with the team) | «ما زالت باقات المناسبات متاحة إن رغبت في إحداها. اختر الباقة واكتب لنا تاريخ مناسبتك، ونرتّب لك الباقي.» | “Our occasion packages are still available if you’d like one. Pick a package and tell us the date of your occasion, and we’ll arrange the rest.” |

**4.9 The price flow, typed booking requests and breakfast for visitors** [مقرر — أحمد، 6 ديسمبر 2026 (the conversation review of 6 Dec 2026: the price flow — the room price without breakfast first, the breakfast price per adult and per child in the same message from the dashboard Settings, the total with breakfast once chosen, the children's ages asked once; a typed booking request confirmed back with the price and the prefilled website link; breakfast for visitors at the same prices as for guests). Copy approved by Ahmed, 6 Dec 2026 in chat, with his changes: the breakfast prices as a list, one line per tier, in lines 1 and 3; line 2 without prices; line 4 without prices; lines 5, 9 and 10 as written]

The amounts and ages are never typed here: `{adult}` = Settings `breakfast.adult`, `{breakfast_list}` = the list built by the code (`booking.ts → breakfastList`) from the four «list» rows — the adult line, one line per child tier of Settings `breakfast.child_tiers` in order (free when its price is 0), then the line above the last tier; `{children}` = the same tiers inline from the three «children» rows (`booking.ts → childTerms`), used only in the breakfast fact (line 5). `<br>` in a cell is a line break in the message. The breakfast buttons are the «مع الإفطار» / «بدون إفطار» labels of §3 (ids `hubb:with`, `hubb:without`).

| Case | Arabic | English |
|---|---|---|
| Breakfast — after the room-only prices (buttons «مع الإفطار» · «بدون إفطار») | «الأسعار أعلاه للإقامة بدون إفطار.<br>سعر الإفطار في اليوم، شامل الضريبة:<br>{breakfast_list}<br>هل تريد إضافة الإفطار؟» | “The prices above are for your stay without breakfast.<br>Breakfast per day, VAT included:<br>{breakfast_list}<br>Would you like to add breakfast?” |
| Breakfast — the prices include it | «الأسعار أعلاه شاملة الإفطار.» | “The prices above include breakfast.” |
| Breakfast — the room picked, breakfast not chosen (buttons «مع الإفطار» · «بدون إفطار») | «سعر الإفطار في اليوم، شامل الضريبة:<br>{breakfast_list}<br>هل تريد إقامتك مع الإفطار أو بدونه؟» | “Breakfast per day, VAT included:<br>{breakfast_list}<br>Would you like your stay with breakfast or without?” |
| Breakfast — the children's ages (asked once) | «كم عمر كل طفل؟ نحتاج الأعمار لحساب سعر الإفطار للأطفال.» | “How old is each child? We need the ages to work out the children's breakfast.” |
| Breakfast — the fact for a breakfast question (hotel guests and visitors) | «يُقدَّم بوفيه الإفطار يوميًا في مطعم كل فرع، وسعره {adult} للشخص البالغ في اليوم{children}، شامل الضريبة. السعر نفسه لنزلاء الفندق ولغير النزلاء.» | “The breakfast buffet is served daily in each property's restaurant, at {adult} per adult per day{children}, VAT included. The price is the same for hotel guests and for visitors.” |
| Breakfast list — the adult | «• البالغ: {adult}» | “• Adult: {adult}” |
| Breakfast list — children free up to an age | «• الأطفال حتى {age}: مجانًا» | “• Children up to {age}: free” |
| Breakfast list — a child's price up to an age | «• الأطفال حتى {age}: {price}» | “• Children up to {age}: {price}” |
| Breakfast list — above the last child tier | «• فوق {age}: سعر البالغ» | “• Above {age}: adult price” |
| Breakfast — children free up to an age (line 5 only) | «، ومجاني للأطفال حتى {age}» | “, free for children up to {age}” |
| Breakfast — a child's price up to an age (line 5 only) | «، و{price} للطفل حتى {age}» | “, {price} per child up to {age}” |
| Breakfast — above the last child tier (line 5 only) | «، ومن هم فوق {age} بسعر البالغ» | “, and the adult price above {age}” |
| Typed booking request — the details confirmed (the first line of the breakfast message) | «طلبك: {branch_name}، من {check_in} إلى {check_out} ({nights_text})، {guests_text}{room}.» | “Your request: {branch_name}, {check_in} to {check_out} ({nights_text}), {guests_text}{room}.” |
| Typed booking request — the website link (the last line of the breakfast message) | «ويمكنك أيضًا إكمال الحجز من موقعنا، والتفاصيل معبّأة مسبقًا: {url}» | “You can also complete the booking on our website, with the details already filled in: {url}” |

A typed booking request the guest does not complete — no booking 30 minutes after the last message — goes to «متابعة» in «المحادثات» (tag «طلب حجز مكتوب»; Ahmed, 1 Jan 2027 — before: to reception as a hand-off): no wait, no alert, out of it by itself when the stay date passes or the reply window closes; nothing is sent to the guest. A guest who objects to a price, or refers to a price the team sent earlier in the conversation, gets the hand-off notice of §5 and the team (reason `price_objection`) — never a negotiation. A calendar price that differs from a price the team sent earlier is still sent (the price flow), and reception gets an internal note in the thread with both prices and the tag «تعارض سعر».

**4.10 Cancelling in the chat and instant chat bookings** [6 Dec 2026, Ahmed's brief — DECISIONS.md 2026-12-06 «Cancellation permission, cancellation requests, assistant cancellations, instant chat bookings» and «The assistant cancels instantly». **Approved by Ahmed, 6 Dec 2026 in chat**, with his changes (the done and request lines, «للأسف» on the no-availability lines, the extra-bed line); the refund row approved as written the same day. The guest is addressed in the singular; no amount is typed (`{fee}` is the extra-bed price from the dashboard Settings)]

A guest who asks to cancel (typed, or «إلغاء حجزي» after the «إلغاء» question) gets one confirmation per booking of their own number (a request or confirmed, check-out today or later; at most three). «نعم، ألغِ الحجز» cancels it at once, also after the free-cancellation deadline (then recorded as late; no fee is mentioned to the guest). A booking with a payment recorded is cancelled too, with the refund line, and the holders of «إلغاء الحجوزات» are alerted. A reference typed from another number becomes a cancellation request. A chat booking is confirmed whenever the website would confirm it; it is never a request.

| Case | Arabic | English |
|---|---|---|
| Cancel — the confirmation (one per booking) | «هل تريد إلغاء حجزك رقم {ref} في {branch_name}، من {check_in} إلى {check_out}؟» — buttons «نعم، ألغِ الحجز» · «لا، أبقِ الحجز» | “Do you want to cancel booking {ref} at {branch_name}, {check_in} to {check_out}?” — “Yes, cancel it” · “No, keep it” |
| Cancel — done (after the official cancellation template) | «أُلغي حجزك رقم {ref}، وأرسلنا لك تفاصيل الإلغاء. يسعدنا استقبالك في وقت آخر.» | “Booking {ref} is cancelled, and we’ve sent you the cancellation details. We’d be glad to welcome you another time.” |
| Cancel — a payment to refund (after the done line, in the same message) [**approved by Ahmed, 6 Dec 2026 in chat**, as written] | «سيتواصل معك فريقنا بخصوص استرداد المبلغ.» | “Our team will contact you about the refund.” |
| Cancel — a request (a reference not on the guest's number) | «وصل طلب إلغاء حجزك رقم {ref} إلى فريقنا، وسنرد عليك في هذه المحادثة.» | “Your request to cancel booking {ref} has reached our team; we’ll reply to you in this chat.” |
| Cancel — kept | «تم، حجزك رقم {ref} باقٍ كما هو.» | “Done, booking {ref} stays as it is.” |
| Cancel — already cancelled | «حجزك رقم {ref} مُلغى بالفعل.» | “Booking {ref} is already cancelled.” |
| No availability — the nearest dates (`{options}`: one line per stay, «من {check_in} إلى {check_out}» / “{check_in} to {check_out}”, the dates as the cards write them) | «للأسف، لا تتوفر غرفة في هذه التواريخ. أقرب التواريخ المتاحة لعدد الليالي نفسه:<br>{options}<br>اكتب لنا التواريخ التي تناسبك.» | “Sorry, there’s no room available for these dates. The nearest available dates for the same number of nights:<br>{options}<br>Tell us which dates suit you.” |
| No availability — the type the guest named (the cards of the types that are available follow) | «لا يتوفر {room_name} في هذه التواريخ. هذه الغرف المتاحة للتواريخ نفسها:» | “The {room_name} isn’t available for these dates. These rooms are available for the same dates:” |
| No availability — no nearby dates | «للأسف، لا تتوفر غرفة في هذه التواريخ. أرسل لنا تواريخ أخرى لنتحقق منها.» | “Sorry, there’s no room available for these dates. Send us other dates and we’ll check them.” |
| Rates not open yet (a night of the stay has no dated rate — «الأساسي» never prices a stay; no price, then the team hand-off notice) [**Ahmed's wording, 9 Dec 2026 in chat**] | «لم تُفتح أسعار هذه التواريخ بعد.» | “Rates for these dates aren't open yet.” |
| Extra bed — a pending item (under the summary and the result line) | «طلب السرير الإضافي يؤكده لك فريق الاستقبال حسب التوافر ({fee} لليلة)، ولم يُحسب ضمن الإجمالي.» | “Your extra bed is confirmed by our reception team subject to availability ({fee} a night), and it is not included in the total.” |

**4.11 Meal plans in the chat** [7 Dec 2026, Ahmed's brief — DECISIONS.md 2026-12-07 «Guest Hub: meal plans in the chat». **Approved by Ahmed, 7 Dec 2026 in chat**, with his three changes (the header «…، والسعر لليلة شامل الضريبة:», «أو اختر «بدون وجبات».», «يمكنك اختيار الخطة عند إكمال الحجز.») and the English twins to match; every other line as written. The guest is addressed in the singular; no plan name, price or age is typed here]

When the booking form offers more than breakfast for the stay (the same branch, dates and party — `public.meal_plans_quote`), the room price without meals comes first (§3, as today), then the plans the form would show, each with its price per night, and «بدون وجبات». A plan switched off at the branch, or a meal without a price on a night, is never shown. When breakfast is the only plan offered (e.g. a 2026 stay), §4.9 applies exactly as it is. `{plans_list}` = one line per plan, built by the code (`meals.ts → planLines`) from the plan's name in the dashboard and the form's own figure per night (`{amount}`); the choices are reply buttons up to three, a WhatsApp list above (button «اختر الخطة»), ids `hubm:<plan code>` and `hubm:none`. The children's ages are asked once, after a plan with meals is picked. Lunch and dinner prices are never stated outside the plans of a stay: such a question goes to reception (hand-off reason `meal_price`).

| Case | Arabic | English |
|---|---|---|
| Meals — after the room-only prices (the plans' choices) | «الأسعار أعلاه للإقامة بدون وجبات.<br>خطط الوجبات المتاحة لإقامتك، والسعر لليلة شامل الضريبة:<br>{plans_list}<br>هل تريد إضافة خطة وجبات؟» | “The prices above are for your stay without meals.<br>Meal plans available for your stay; the price is per night, VAT included:<br>{plans_list}<br>Would you like to add a meal plan?” |
| Meals — the room picked, no meal choice yet (the plans' choices; also when a plan typed was unclear, once) | «خطط الوجبات المتاحة لإقامتك، والسعر لليلة شامل الضريبة:<br>{plans_list}<br>اختر الخطة التي تناسبك، أو اختر «بدون وجبات».» | “Meal plans available for your stay; the price is per night, VAT included:<br>{plans_list}<br>Choose the plan that suits you, or choose “No meals”.” |
| Meals — a plan line | «• {plan}: {amount} لليلة» | “• {plan}: {amount} per night” |
| Meals — a plan line while the children's ages are not known | «• {plan}: {amount} لليلة للبالغين، ووجبات الأطفال حسب العمر» | “• {plan}: {amount} per night for the adults; children's meals by age” |
| Meals — a plan line without a price | «• {plan}» | “• {plan}” |
| Meals — the prices include the plan chosen | «الأسعار أعلاه تشمل خطة الوجبات: {plan}.» | “The prices above include the meal plan: {plan}.” |
| Meals — the children's ages (asked once, after a plan is picked) | «كم عمر كل طفل؟ نحتاج الأعمار لحساب سعر الوجبات للأطفال.» | “How old is each child? We need the ages to work out the children's meals.” |
| Meals — no plan offered for these dates | «لا تتوفر خطط وجبات لهذه التواريخ، والأسعار أعلاه للإقامة بدون وجبات.» | “No meal plans are available for these dates; the prices above are for your stay without meals.” |
| Meals — the plans beside the website link (the booking link fallback) | «خطط الوجبات المتاحة لإقامتك، والسعر لليلة شامل الضريبة:<br>{plans_list}<br>يمكنك اختيار الخطة عند إكمال الحجز.» | “Meal plans available for your stay; the price is per night, VAT included:<br>{plans_list}<br>You can choose the plan when you complete the booking.” |
| Meals — the summary's line in place of the breakfast line | «الوجبات: {meal_text}» | “Meals: {meal_text}” |
| Meals — the no-meals choice (button) | «بدون وجبات» | “No meals” |
| Meals — the list's button | «اختر الخطة» | “Choose a plan” |
| Meals — a lunch or dinner price asked outside a stay (the hand-off notice) | «أسعار الغداء والعشاء يؤكدها لك فريق الاستقبال، وسيكمل معك أحدهم في هذه المحادثة.» | “Lunch and dinner prices are confirmed by our reception team; one of them will continue with you in this chat.” |

**4.12 From the conversation review of 7 Dec 2026** [Ahmed's brief of 7 Dec 2026 — DECISIONS.md 2026-12-07 «Guest Hub: the conversation review of 30 Nov – 7 Dec». **Approved by Ahmed, 7 Dec 2026 in chat** — six lines as written (stay_next, the dates, the ages, the branch, the name, booking_found), eight in his wording (stays_split, fit_extra_bed, two_rooms, the departure, the adults, the meals, the media, booking_not_found); the English twins are the session's. The several-bookings line (booking_found_many) approved by Ahmed, 7 Dec 2026 in chat, in his wording; its {others} line format is the session's (each other booking on its own line with its ref, branch and dates, as he asked). The guest is addressed in the singular; no amount is typed; dates, nights, rooms and the branch are filled by code]

Several stays in one message are booked one by one (the first now, the next after it is booked; every hand-off note lists them). A party that no single room type takes gets ONE type that takes it with its extra bed (a request reception confirms; only a type whose extra_beds_max is above 0) or two rooms ({rooms} = the names of content/rooms.json; a count of 1 is the name alone, «2 × {room}» from two: «{room}», «2 × {room}» or «{room} و{room}»). A question asked again with nothing new is asked once more in other words (these lines) before the team. A document, a video or a file gets one request to write it as text. «عندي حجز» is answered from the bookings on the guest's number; with several upcoming bookings the guest's next reply (a ref, a branch or dates) is matched to one of them, and a reply that does not single one out goes to reception.

| Case | Arabic | English |
|---|---|---|
| Review — several stays: the first one now | «في طلبك أكثر من إقامة، وسنحجز كل إقامة على حدة. نبدأ بالإقامة الأولى: من {check_in} إلى {check_out} ({nights_text}).» | “Your request has more than one stay, and we will book each stay separately. Let's start with the first: from {check_in} to {check_out} ({nights_text}).” |
| Review — several stays: the next one after a booking | «نكمل الآن حجز إقامتك التالية: من {check_in} إلى {check_out} ({nights_text}).» | “Now your next stay: from {check_in} to {check_out} ({nights_text}).” |
| Review — the party fits a type with its extra bed | «الخيار المناسب لعدد الضيوف في حجزك: {rooms} مع سرير إضافي برسوم إضافية، ويؤكد فريق الاستقبال توفّر السرير الإضافي.» | “The option that suits the number of guests in your booking: {rooms} with an extra bed for an additional fee; our reception team confirms that the extra bed is available.” |
| Review — the party needs two rooms | «عدد الضيوف في حجزك يحتاج إلى أكثر من غرفة، والخيار المناسب لك: {rooms}.» | “The number of guests in your booking needs more than one room; the option that suits you: {rooms}.” |
| Review — the dates asked again | «اكتب لنا من فضلك تاريخ الوصول وتاريخ المغادرة باليوم والشهر، مثل: {example_from} إلى {example_to}.» | “Please write your arrival and departure dates with the day and the month, for example: {example_from} to {example_to}.” |
| Review — the departure asked again | «ما تاريخ مغادرتك؟ اكتب اليوم والشهر، أو عدد الليالي، مثل: 3 ليالٍ.» | “What is your departure date? Write the day and the month, or the number of nights, for example: 3 nights.” |
| Review — the adults asked again | «كم عدد البالغين في الحجز؟ اكتب الرقم فقط، مثل: 2.» | “How many adults are in the booking? Just write the number, for example: 2.” |
| Review — the children's ages asked again | «اكتب من فضلك عمر كل طفل بالأرقام، مثل: 4 و7.» | “Please write each child's age in numbers, for example: 4 and 7.” |
| Review — the meals asked again | «اختر من فضلك أحد الأزرار في الرسالة السابقة، أو اكتب اسم الخيار كما يظهر على الزر.» | “Please tap one of the buttons in the previous message, or write the option's name as it appears on the button.” |
| Review — the branch asked again | «أي فرع تفضّل: طريق المطار أم طريق الشفا؟» | “Which property do you prefer: Airport Road or Shafa Road?” |
| Review — the name asked again | «اكتب من فضلك اسمك الكامل كما سيظهر في الحجز.» | “Please write your full name as it should appear on the booking.” |
| Review — a document, a video or a file (once) | «وصلنا ما أرسلته، لكن لا يمكننا فتحه هنا. اكتب لنا طلبك في رسالة نصية لنساعدك مباشرة.» | “We received what you sent, but we cannot open it here. Please write your request as a text message so we can help you right away.” |
| Review — «عندي حجز»: the booking on the guest's number | «وجدنا حجزك رقم {ref} في {branch_name}، من {check_in} إلى {check_out}. كيف يمكننا مساعدتك فيه؟» | “We found your booking {ref} at {branch_name}, from {check_in} to {check_out}. How can we help you with it?” |
| Review — «عندي حجز»: several upcoming bookings on the guest's number | «وجدنا على رقم جوالك أكثر من حجز قادم. أقربها حجزك رقم {ref} في {branch_name}، من {check_in} إلى {check_out}، والحجوزات الأخرى: {others}. عن أي حجز تسأل؟» | “We found more than one upcoming booking on your mobile number. The nearest is {ref} at {branch_name}, from {check_in} to {check_out}; the others: {others}. Which booking are you asking about?” |
| Review — «عندي حجز»: one line of {others} (each on its own line) | «رقم {ref} في {branch_name}، من {check_in} إلى {check_out}» | “{ref} at {branch_name}, from {check_in} to {check_out}” |
| Review — «عندي حجز»: no booking on the guest's number | «لم نجد حجزًا قادمًا مسجّلًا على رقم جوالك. إذا كان الحجز مسجّلًا برقم جوال آخر أو تمّ عبر أحد مواقع الحجز، اكتب لنا رقم الحجز واسم صاحبه لنتحقق منه.» | “We could not find an upcoming booking registered to your mobile number. If the booking is registered with another mobile number or was made through a booking site, write us the booking number and the name on it and we will check.” |

**4.13 Event meals in the chat** [13 Dec 2026, Ahmed's brief (seasonal meals, session 2) — DECISIONS.md 2026-12-13 «Seasonal meals, session 2». **Approved by Ahmed, 13 Dec 2026 in chat**, with his wording. The guest is addressed in the singular; the event's name, its night, its description and the amount are filled by code from «وجبات المناسبات» (`public.meal_events_quote`), never typed here]

Only while «عرض وجبات المناسبات في المحادثة» (`hub_meal_events_offer`) is on, and only when the stay includes a night the booking form would offer an event for (the branch switch, the night, the cut-off, the seats): once, after the meal choice, ONE message about the first such event with two reply buttons, ids `hube:add:<event id>` and `hube:no`. The amount is for the whole party, once; while a child's age is missing, the adults' amount with the children priced by age (only the price line changes). Choosing «أضف المناسبة» with children asks the children's ages once with the approved ages line (as with a meal plan), then the total. Never to a visitor who is not staying: a question about an event without a stay goes to reception as today. The offer is four lines (each quoted piece below is one line); `{event_desc}` is the event's description exactly as typed in «وجبات المناسبات», on its own line — with no description that line is removed entirely (no blank line).

| Case | Arabic | English |
|---|---|---|
| Event — the offer (once, after the meal choice) | «تصادف إقامتك {event} ليلة {event_night}.»<br>«{event_desc}»<br>«السعر {amount} لجميع الضيوف، يُحسب مرة واحدة وشامل الضريبة.»<br>«هل تريد إضافة المناسبة إلى حجزك؟» | “Your stay coincides with {event} on the night of {event_night}.”<br>“{event_desc}”<br>“The price is {amount} for all guests, charged once, VAT included.”<br>“Would you like to add the event to your booking?” |
| Event — the offer while a child's age is missing | «تصادف إقامتك {event} ليلة {event_night}.»<br>«{event_desc}»<br>«السعر {amount} للبالغين، ويُضاف سعر الأطفال حسب أعمارهم، ويُحسب مرة واحدة وشامل الضريبة.»<br>«هل تريد إضافة المناسبة إلى حجزك؟» | “Your stay coincides with {event} on the night of {event_night}.”<br>“{event_desc}”<br>“The price is {amount} for the adults, with children priced by age; charged once, VAT included.”<br>“Would you like to add the event to your booking?” |
| Event — add (button) | «أضف المناسبة» | “Add the event” |
| Event — no thanks (button) | «لا، شكرًا» | “No, thanks” |
| Event — the summary's line | «المناسبة: {event} ليلة {event_night} — {amount}» | “Special event: {event}, night of {event_night} — {amount}” |

**4.14 The ads relaunch — the dates question first and the follow-up after the room cards** [Ahmed's decisions of 16 Dec 2026 — DECISIONS.md 2026-12-16 «WhatsApp ads relaunch: the five fixes». The follow-up's line: **approved by Ahmed, 16 Dec 2026 in chat** (Arabic as written; English with his one change, «questions»); it reaches guests only while «متابعة بعد عرض الغرف» (`hub_cards_followup`) is on. No other new guest text: the dates question and its buttons are §4.8's (the question line approved by Ahmed, 16 Dec 2026 in chat)]

In a conversation that started from an ad (its referral), the first stay reply that needs the dates is §4.8's dates question with its four quick replies — «يختلف السعر حسب تواريخ الإقامة. متى تنوي الإقامة؟» with «الليلة» · «بكرة» · «نهاية الأسبوع» · «تاريخ آخر» — and no «يبدأ من» lines; a later room-price question without dates (in any conversation) gets ONE message: §4.8's head and room lines, then the same question with the same buttons. After the dated room cards, if the guest writes nothing for 30 minutes: ONE plain message (no buttons — the cards' own «احجز» stay valid), only inside the 24-hour window; never after a staff reply or a hand-off, never in a test or record-only conversation, never when the guest opted out.

| Case | Arabic | English |
|---|---|---|
| Room cards — the follow-up (ONCE, 30 minutes after the first card, only inside the 24-hour window) | «هل ترغب في إكمال الحجز؟ اضغط «احجز» تحت الغرفة التي تناسبك، أو اكتب لنا إن كان لديك أي سؤال.» | “Would you like to complete your booking? Tap “Book” under the room that suits you, or write to us if you have any questions.” |


**4.15 Multi-room booking — two rooms or more of the same type** [Ahmed's decisions of 16 Dec 2026 — DECISIONS.md 2026-12-16 «Multi-room booking in the assistant». Approved by Ahmed, 16 Dec 2026 in chat (DECISIONS.md 2026-12-16 «Multi-room booking: the texts approved»), the «rooms went before sending» lines in his wording; sent to guests only while «حجز أكثر من غرفة في المحادثة» (`hub_multi_room`) is on. The request footer under the summary (`{instant_line}`) and its button «إرسال طلب الحجز» are §4.4's, already approved. The guest is addressed in the singular; every amount, date, count and name is filled by code]

2 rooms up to the group threshold minus one (`hub_group_min_rooms` − 1 = 4) of ONE type, one branch, the same dates; the party fits N × the type's own beds (the adults — children are never counted); every room is a request reception confirms. `{rooms_count}` = the number; `{rooms_text}` = «غرفتان» / «3 غرف» / «4 غرف» — “2 rooms”; `{free_text}` = «غرفة واحدة» / «غرفتان» / «3 غرف» — “1 room” / “2 rooms”. `{price_lines}`: every night the same price → the first line below; otherwise one line per night, then the rooms' total line. The meals line appears only when meals are chosen. Mixed room types keep today's hand-off (§4.12 two_rooms, §5 multi_room).

```
ملخص طلب حجزك
الفرع: {branch_name}
الوصول: {check_in}
المغادرة: {check_out} ({nights_text})
الغرف: {rooms_count} × {room_name}
الضيوف: {guests_text}
{price_lines}
الإفطار: {breakfast_text}
[{meals_line}]
الاسم: {guest_name}
الإجمالي للغرف كلها: {total} شامل الضريبة
[خصم العرض: {discount} — {offer_name}]
{instant_line}
الدفع عند الوصول إلى الفندق.
{cancellation_sentence}
```
```
Your booking request summary
Property: {branch_name}
Check-in: {check_in}
Check-out: {check_out} ({nights_text})
Rooms: {rooms_count} × {room_name}
Guests: {guests_text}
{price_lines}
Breakfast: {breakfast_text}
[{meals_line}]
Name: {guest_name}
Total for all rooms: {total} incl. VAT
[Offer discount: {discount} — {offer_name}]
{instant_line}
Payment on arrival at the hotel.
{cancellation_sentence}
```

| Case | Arabic | English |
|---|---|---|
| Multi — the price per room per night (every night the same price) | «سعر الغرفة لليلة: {price} × {rooms_text} × {nights_text} = {rooms_total}» | “Price per room per night: {price} × {rooms_text} × {nights_text} = {rooms_total}” |
| Multi — one night's price per room (the nights differ) | «ليلة {night}: {price} للغرفة» | “Night of {night}: {price} per room” |
| Multi — the rooms' total (the nights differ) | «الغرف: {per_room_total} للغرفة × {rooms_text} = {rooms_total}» | “Rooms: {per_room_total} per room × {rooms_text} = {rooms_total}” |
| Multi — the meals for all rooms | «قيمة الوجبات للغرف كلها: {meals_total}» | “Meals for all rooms: {meals_total}” |
| Multi — the room card's line (under the total) | «{rooms_text} من هذا النوع · {per_room_total} للغرفة الواحدة» | “{rooms_text} of this type · {per_room_total} per room” |
| Multi — the request received (after the official template) | «وصل طلب حجزك رقم {ref} ({rooms_text} — {room_name})، وسيؤكده لك فريق الاستقبال هنا في أقرب وقت. تجد التفاصيل في رسالة الطلب.» | “We’ve received your booking request {ref} ({rooms_text} — {room_name}); our reception team will confirm it with you here as soon as possible. The details are in the request message.” |
| Multi — fewer rooms free than asked, the party still fits (button) | «لا تتوفر {rooms_text} من {room_name} في تواريخك، والمتاح منها {free_text}. هل تريد أن نكمل الطلب بالمتاح؟» | “{rooms_text} of {room_name} are not available for your dates; {free_text} available. Would you like us to continue with what is available?” |
| Multi — the button «book what is free» | «احجز المتاح» | “Book what's free” |
| Multi — not enough rooms of one type (then the team) | «لا تتوفر {rooms_text} من نوع واحد في تواريخك، وسيكمل معك فريق الاستقبال هنا لترتيب حجزك.» | “{rooms_text} of one type are not available for your dates; our reception team will continue with you here to arrange your booking.” |
| Multi — rooms went before the request was sent, some still free (button «احجز المتاح») | «للأسف لم يعد متاحًا من {room_name} في تواريخك إلا {free_text}، ولم يُسجَّل أي طلب. هل تريد أن نكمل الطلب بالمتاح؟» | “Unfortunately only {free_text} of {room_name} remain for your dates, and nothing has been booked. Would you like us to continue with what is available?” |
| Multi — rooms went before the request was sent, none left (then the team) | «للأسف لم يعد متاحًا من {room_name} في تواريخك، ولم يُسجَّل أي طلب. سيكمل معك فريق الاستقبال هنا لترتيب حجزك.» | “Unfortunately no {room_name} remains for your dates, and nothing has been booked. Our reception team will continue with you here to arrange your booking.” |

Staff-facing lines of this section (approved by Ahmed, 16 Dec 2026 in chat): the WhatsApp alert's line (`hub_staff_alert` {{5}}, `internal.hub_multi_room_line`) «طلب حجز غرفتين من {room} — يحتاج تأكيد الاستقبال» / «طلب حجز {n} غرف من {room} — يحتاج تأكيد الاستقبال»; the reception emails (`ui.json → email.*.group_*`): the flag «عدد الغرف في هذا الحجز: {n} من النوع نفسه — تُؤكَّد الغرف وتُلغى معًا.» / “Rooms in this booking: {n} of the same type — confirmed and cancelled together.”, the rows «عدد الغرف في الحجز», «أرقام حجوزات الغرف», «إجمالي الغرف كلها», the subject ends « — عدد الغرف {n}» / “ — {n} rooms”; the room name in the guest's WhatsApp template and email «{n} × {room}» (the approved two_rooms format of §4.12); the dashboard («الحجوزات», `admin/src/pages/Bookings.tsx`): the chip «غرفتان في الحجز · الغرفة 1 من 2» on each room, the reason «أكثر من غرفة — يؤكدها الاستقبال», the details' «عدد الغرف في الحجز» (with «رقم الحجز عند الضيف» and the other rooms linked) and «تُؤكَّد الغرف كلها وتُلغى معًا.», the buttons «تأكيد الغرف كلها ({n})» / «إلغاء الغرف كلها ({n})», a refused confirm «تعذّر تأكيد الغرفة {ref}، فلم تُؤكَّد أي غرفة من الحجز.», the print sheet's «عدد الغرف»; «إعدادات المساعد» → the switch «حجز أكثر من غرفة في المحادثة» with its explanation.

**4.16 A room type only the other branch has** [Ahmed's decision S14 of 24 Dec 2026 (option «أ») — DECISIONS.md 2026-12-24 «Guest Hub S14». The rule is his; the two lines below approved by Ahmed as written, with these English versions — relayed in the planning chat, 24 Dec 2026.]

A guest on one branch's number — or on «السوشيال» with a branch chosen or not — asks for a room type that exists at the other branch only: no hand-off; the first line, once, then the dates question or that branch's room cards with their prices, and the booking goes on there. The second line only when the guest prefers to talk to that branch directly. `{room}` = the type's name(s) in «الغرف»; `{other_branch}` / `{branch_name}` = «فرع طريق الشفا» — “our Shafa Road branch”; `{whatsapp}` = the branch's number in content/contact.json.

| Case | Arabic | English |
|---|---|---|
| Other branch — the room type is there only (then the dates question or its cards) | «نوع الغرفة الذي طلبته ({room}) موجود في {other_branch} فقط، ويمكنك حجزه من هنا مباشرة.» | “The room type you asked for ({room}) is only at {other_branch}, and you can book it right here.” |
| Other branch — the guest prefers to talk to that branch | «للتواصل مباشرة مع {branch_name}، هذا رقم واتساب الفرع: {whatsapp}» | “To contact {branch_name} directly, here is the branch's WhatsApp number: {whatsapp}” |

**4.17 A package with the room booking, «without breakfast», and the guest who waits** [Ahmed's brief of 26 Dec 2026 — DECISIONS.md 2026-12-26 «Guest Hub: the conversation review of 26 Dec». The rules are his; the seven lines below: **approved by Ahmed, 26 Dec 2026, in the planning chat** (Arabic and English as written; Malay and Indonesian with his edits — copy-ms-id.md).]

A package named while a room is being booked stays with that booking (the occasion's date = the arrival unless the guest gives another day of the stay): the first or the second line once, then the stay goes on; the third only when the day given is outside the stay. `{package}` = the package's own name; `{price}` = its price on the occasion's date (the offer until its last day, the regular price of «أسعار الخدمات» after it). The fourth and the fifth answer «بدون إفطار» / «بدون وجبات», tapped or typed; the sixth is the next step alone. The last line comes before «ما زال طلبك…» when the guest says nobody answered them — never «نعتذر عن سوء الفهم».

| Case | Arabic | English |
|---|---|---|
| Package with a room booking — noted, with its price on the occasion's date | «سجّلنا {package} مع حجزك ليوم {date}، وسعرها {price} شامل الضريبة ولا يشمل الغرفة. يرتّبها لك فريقنا بعد إتمام الحجز.» | “We’ve noted the {package} with your booking for {date}: {price} incl. VAT, not including the room. Our team will arrange it once your booking is made.” |
| Package with a room booking — noted (the date or the price not known yet) | «سجّلنا {package} مع حجزك، ويرتّبها لك فريقنا بعد إتمام الحجز.» | “We’ve noted the {package} with your booking. Our team will arrange it once your booking is made.” |
| Package with a room booking — the occasion's day is outside the stay | «هل تاريخ مناسبتك هو يوم وصولك، {date}؟» | “Is your occasion on your arrival day, {date}?” |
| Without breakfast — noted, the next step | «حسنًا، إقامتك بدون إفطار. اضغط زر الحجز تحت الغرفة التي تناسبك، أو اكتب اسمها.» | “Noted, your stay is without breakfast. Tap the book button under the room you like, or type its name.” |
| Without meals — noted, the next step | «حسنًا، إقامتك بدون وجبات. اضغط زر الحجز تحت الغرفة التي تناسبك، أو اكتب اسمها.» | “Noted, your stay is without meals. Tap the book button under the room you like, or type its name.” |
| The next step after the room cards | «لإكمال الحجز، اضغط زر الحجز تحت الغرفة التي تناسبك، أو اكتب اسمها.» | “To continue your booking, tap the book button under the room you like, or type its name.” |
| The guest says nobody answered them (then the «still with the team» line) | «نعتذر عن الانتظار.» | “We’re sorry for the wait.” |

**The team's lines within the hour** [Ahmed, 30 Dec 2026 in chat — DECISIONS.md 2026-12-30 «Guest Hub: the last word»]: «أضفنا ذلك إلى طلبك…», «ما زال طلبك…» and «نعتذر عن الانتظار. ما زال طلبك…» go again within the hour when nothing else would be sent: no guest message ends without a reply. No new text; the staff are alerted again at most once an hour, as before.

**4.18 The review of 26–29 Dec 2026** [Ahmed's brief of 29 Dec 2026 — DECISIONS.md 2026-12-29 «Guest Hub: the repair session». The first line is **approved by Ahmed, 29 Dec 2026 in the brief** (in chat), word for word; every other line (the session's) in Arabic and English, with its Malay and Indonesian rows, **approved by Ahmed, 30 Dec 2026 in chat**. That rooms are booked by the night only at both branches, with no hourly stays: **confirmed by Ahmed, 30 Dec 2026 in chat** (he is the source).]

The first message that cannot be opened: the welcome line, the first row, and the date quick replies of §4.8 («الليلة» · «بكرة» · «نهاية الأسبوع» · «تاريخ آخر»). `{room}: {total}` lines (the names of «الغرف», the totals from the rate calendar) follow the price heads, written by the code. A stay by the hour or in and out the same day hears once that rooms are booked by the night only, then one night is offered: with its dates when the day is known, else with the question and the date quick replies.

| Case | Arabic | English |
|---|---|---|
| The first message could not be opened (then the date quick replies) | «رسالتك الأولى لم تصلنا كاملة. أعد إرسالها من فضلك، أو اختر موعد إقامتك لنرسل لك الأسعار.» | “Your first message didn't reach us in full. Please send it again, or choose your dates and we'll send you the prices.” |
| The guest will check and come back | «شكرًا لك. خذ وقتك، واكتب لنا هنا متى قررت.» | “Thank you. Take your time, and write to us here once you’ve decided.” |
| By the hour — the rule, said once | «نحجز الغرف بالليلة فقط، ولا يتوفر الحجز بالساعات.» | “We book rooms by the night only; hourly stays are not available.” |
| By the hour — one night offered, the day not known (then the date quick replies) | «إن ناسبتك ليلة واحدة، فمتى تنوي الإقامة؟» | “If one night suits you, when would you like to stay?” |
| By the hour — one night offered, the day known | «يمكنك حجز ليلة واحدة: من {check_in} إلى {check_out}.» | “You can book one night: from {check_in} to {check_out}.” |
| A bare count — rooms or guests (buttons) | «هل العدد {count} هو عدد الغرف أم عدد الضيوف؟» — buttons «عدد الغرف» · «عدد الضيوف» | “Is {count} the number of rooms or the number of guests?” — “Rooms” · “Guests” |
| The other branch asked for — its rooms for the same dates (then the room cards) | «هذه الغرف المتاحة في {branch_name} للتواريخ نفسها:» | “These are the rooms available at {branch_name} for the same dates:” |
| Several rooms — the price of one room (then the room lines) | «سعر الغرفة الواحدة لإقامتك من {check_in} إلى {check_out} ({nights_text})، شاملًا الضريبة:» | “The price of one room for your stay from {check_in} to {check_out} ({nights_text}), VAT included:” |
| The arrival asked again, the nights known | «ما تاريخ وصولك؟ اكتب اليوم والشهر، مثل: {example_from}.» | “What is your arrival date? Write the day and the month, for example: {example_from}.” |

**4.19 The review of 1 January 2027** [Ahmed's brief of 1 Jan 2027 — DECISIONS.md 2027-01-01 «Guest Hub: who really waits, and five assistant fixes». Every line: **معتمد — أحمد، 2027-01-01، محادثة التخطيط** — the first word for word, the others with his edits.]

The first line replaces «أحد الأزرار في الرسالة السابقة» only where the buttons are attached right under it (Instagram and Messenger — the quick replies vanish once the guest writes). «اليوم فقط» after «حتى أي تاريخ ترغب في التمديد؟» is one more night: one short question with tomorrow's date (`{date}` = weekday, day and month) and the two buttons of the dates confirmation (§2.1); «نعم» → «سجّلنا طلب التمديد حتى …» (§4.5). «أصغر مساحة وأقل سعر» after the room cards names the room from those cards: `{label}: {room}` lines under the price head (§4.3), the sizes from «الغرف», the totals from the rate calendar.

| Case | Arabic | English |
|---|---|---|
| The options asked again, their buttons right under the line | «اختر من فضلك أحد الأزرار أدناه، أو اكتب اسم الخيار كما يظهر على الزر.» | “Please tap one of the buttons below, or write the option's name as it appears on the button.” |
| Extension — one more night, the departure tomorrow (buttons «نعم» · «تواريخ أخرى» of §2.1) | «هل تقصد تمديد إقامتك ليلة واحدة، والمغادرة غدًا {date}؟» | “One more night, with departure tomorrow, {date}. Is that right?” |
| Rooms compared — the smallest (label) | «الأصغر مساحة» | “Smallest” |
| Rooms compared — the largest (label) | «الأكبر مساحة» | “Largest” |
| Rooms compared — the lowest total (label) | «الأقل سعرًا» | “Lowest price” |
| Rooms compared — a room with its size and total | «{room} ({size}، الإجمالي {total} شامل الضريبة)» | “{room} ({size}, total {total} incl. VAT)” |
| Rooms compared — a room whose size is not known | «{room} (الإجمالي {total} شامل الضريبة)» | “{room} (total {total} incl. VAT)” |

**4.20 The booking-path hotfix of 1 January 2027** [Ahmed's brief of 1 Jan 2027, night — DECISIONS.md 2027-01-01 «booking-path hotfix». The first and the third line: **معتمد — أحمد، 2027-01-01، في طلب الجلسة** (Arabic and English). The second is the first line's opening alone, for a summary that is a request: **معتمد — أحمد، 2027-01-02، محادثة الجلسة**.]

«ما ظهر الزر» while a booking summary waits → the same summary as plain text, then the first line (one message). Under a summary that is a booking REQUEST (several rooms) «فورًا» would not be true: the line stops after the word to write — the summary itself already says that reception confirms the request. «تأكيد» typed does exactly what the button does. A CV gets the third line, never a hand-off.

| Case | Arabic | English |
|---|---|---|
| The button does not show — an instant booking (after the summary as plain text) | «إن لم يظهر لك الزر، اكتب كلمة «تأكيد» ليتأكد حجزك فورًا.» | “If the button doesn't appear, type “confirm” and your booking will be confirmed right away.” |
| The button does not show — a booking request (after the summary as plain text) | «إن لم يظهر لك الزر، اكتب كلمة «تأكيد».» | “If the button doesn't appear, type “confirm”.” |
| A CV received as a file | «شكرًا لاهتمامك بالعمل معنا، ووصلتنا سيرتك الذاتية.<br>يمكنك التقديم على الوظائف المتاحة في الفرعين عبر صفحة «انضم إلى فريقنا»:<br>https://armadaresidence.com/careers/» | “Thank you for your interest in working with us; we've received your CV.<br>You can apply for open positions at both branches on our “Join our team” page:<br>https://armadaresidence.com/en/careers/” |

**4.21 The live review of 1–2 January 2027** [Ahmed's brief of 2 Jan 2027 — DECISIONS.md 2027-01-02 «live review fixes + extension quotes». Every line but the last two: **معتمد — أحمد، 2027-01-02، في طلب الجلسة** (Arabic and English, word for word; the new date's question «حتى أي تاريخ تريد تمديد إقامتك؟» is the same approval and replaces the earlier text in §4.5). The last two are the session's — **معتمد — أحمد، 2027-01-02، محادثة الجلسة**: the check-in sentence with his wording «موعد الدخول» for «الوصول» (a guest may arrive at any hour: the reception is open 24 hours; the English as it was), and the list's button as written. The Malay and Indonesian rows of this section and of `extend_ask_date`: the same approval.]

Under the example prices no room can be booked: the night shown is an example, never the guest's date. `{day_date}`, `{from}`, `{to}` = weekday, day and month (the year only when it is not this year); `{nights}` = «ليلة واحدة» / «ليلتان» / «3 ليالٍ» …; `{total}` from the rate calendar for every extra night of that room, room only — «ريالًا» follows the number («200 ريال», «185 ريالًا»). The assistant never adds nights to a booking and never says that the item was found.

| Case | Arabic | English |
|---|---|---|
| A period with no date («نهاية الأسبوع», «نصف الأسبوع») — the head over one night's prices, as an example | «الأسعار تختلف حسب التاريخ، وهذه أسعار ليلة {day_date} كمثال، شاملة الضريبة:» | “Prices vary by date. As an example, here are the prices for the night of {day_date}, VAT included:” |
| … under the example prices: the next step | «لحجز مؤكد، اكتب تاريخ وصولك وعدد الليالي.» | “To book, send your arrival date and the number of nights.” |
| Lost or forgotten item — the details | «نأسف لذلك، وسنساعدك في البحث عنه.<br>لنبلغ فريق الفرع بسرعة، اكتب لنا الاسم الذي كان عليه الحجز، وتاريخ الإقامة، ورقم الغرفة أو الدور إن تذكّرته.» | “We're sorry about that, and we'll help you look for it.<br>So we can pass it to the branch team quickly, please send the name on the booking, your stay dates, and the room number or floor if you remember it.” |
| Lost or forgotten item — the details arrived (then the team, tagged «مفقودات») | «شكرًا لك. أبلغنا فريق الفرع بالبحث في المفقودات، وسنبلغك هنا بالنتيجة.» | “Thank you. We've asked the branch team to check lost and found, and we'll update you here.” |
| Extension — no booking of this number found: what the price needs (the branch's room types under it) | «حتى نحسب لك سعر التمديد، اكتب لنا نوع غرفتك الحالية، وتاريخ مغادرتك الحالي، وحتى أي تاريخ تريد التمديد.» | “To work out the extension price, please send your current room type, your current check-out date, and the date you'd like to extend to.” |
| Extension — every extra night available: the price, then the team | «تمديد إقامتك في {room} من {from} إلى {to} ({nights}) بسعر {total} ريالًا شاملة الضريبة، بدون إفطار، حسب التوافر الآن.<br>أبلغنا الاستقبال ليضيف الليالي إلى حجزك، ويمكنك أيضًا إتمام ذلك مباشرة عند الاستقبال.» | “Extending your stay in the {room} from {from} to {to} ({nights}) is SAR {total}, VAT included, without breakfast, based on current availability.<br>We've asked reception to add the nights to your booking; you can also complete it directly at the reception desk.” |
| Extension — the room is not free on every night: the team looks for another | «نوع الغرفة المطلوب غير متاح لكل الليالي المطلوبة حاليًا. أبلغنا الاستقبال ليبحث لك عن بديل، وسيكمل معك أحد أفراد فريقنا في هذه المحادثة.» | “That room type isn't available for all the requested nights right now. We've asked reception to look for an alternative, and a team member will continue with you in this chat.” |
| «ما حجزت», «الرقم غلط» (the conversation is closed) | «نعتذر عن الإزعاج، ويبدو أن الرسالة وصلتك بالخطأ، فلا يلزمك أي إجراء.» | “Sorry for the trouble; it looks like the message reached you by mistake, so no action is needed.” |
| A question about the contract link the branch's phone sent | «الرسالة السابقة فيها رابط عقد إقامتك، والمطلوب فتحه والموافقة على العقد وتوقيعه كما هو موضح فيها.<br>وإن واجهتك أي مشكلة في الرابط، أخبرنا هنا.» | “The previous message has the link to your stay contract; please open it, approve the contract and sign it as shown there.<br>If the link gives you any trouble, tell us here.” |
| The guest tells when they arrive, or that they are on the way | «شكرًا لإبلاغنا، وبانتظار وصولك. الاستقبال متاح على مدار الساعة.» | “Thank you for letting us know; we look forward to welcoming you. Our reception is open 24 hours.” |
| … before the check-in time: when the check-in starts, under it (`{time}` from content/policies.json) | «موعد الدخول من الساعة {time}.» | “Check-in is from {time}.” |
| The button that opens the list of room types (under the extension question) | «اختر الغرفة» | “Choose a room” |

## 5. Notices and other fixed replies

| Case | Arabic | English |
|---|---|---|
| Hand-off (general; also the guard's fallback) | «سيكمل معك أحد أفراد فريقنا في هذه المحادثة.» | “A member of our team will continue with you in this chat.” |
| No source | «سنتأكد من الفريق، وسيكمل معك أحدهم في هذه المحادثة.» | “We’ll check with the team, and one of them will continue with you in this chat.” |
| Complaint | «نأسف لما واجهته. أبلغنا الفريق، وسيكمل معك أحدهم في هذه المحادثة.» | “We’re sorry for what you experienced. We’ve informed the team, and one of them will continue with you in this chat.” |
| Change or cancel an existing booking | «تعديل الحجز أو إلغاؤه يتم مع فريق الاستقبال، وسيكمل معك أحدهم في هذه المحادثة.» | “Changes and cancellations are handled by our reception team; one of them will continue with you in this chat.” |
| 2 to 4 rooms | «حجز أكثر من غرفة يرتّبه فريق الاستقبال، وسيكمل معك أحدهم في هذه المحادثة.» | “Bookings for more than one room are arranged by our reception team; one of them will continue with you in this chat.” |
| Early check-in or extension | «الوصول المبكر وتمديد الإقامة حسب التوافر، ويؤكدهما فريق الاستقبال. سيكمل معك أحدهم في هذه المحادثة.» | “Early check-in and extensions depend on availability and are confirmed by our reception team. One of them will continue with you in this chat.” |
| Voice note, image, file, location | «وصلتنا رسالتك، وسيطّلع عليها أحد أفراد فريقنا ويرد عليك هنا.» | “We’ve received your message; a member of our team will look at it and reply here.” |
| Problem photo acknowledgement (the fallback of the model-written line) | «نأسف لذلك، وصلت الصورة إلى فريقنا.» | “We’re sorry about that; the photo has reached our team.” |
| Hall or group request received | «وصلنا طلبك برقم {ref}، وسيتواصل معك فريق المبيعات.» | “We’ve received your request {ref}; our sales team will contact you.” |
| Group or hall request sent to sales, with the sales contacts (15 Nov 2026, Ahmed — the details collected first, one confirmation) | «وصلنا طلبك برقم {ref}، وسيتواصل معك فريق المبيعات. ويمكنك التواصل معهم مباشرة على {sales_phone} أو {sales_email}.» | “We’ve received your request {ref}; our sales team will contact you. You can also reach them directly on {sales_phone} or {sales_email}.” |
| Group details question (the fallback of the model-written question; 15 Nov 2026) | «كم عدد الغرف التي تحتاجها، وما تاريخا الوصول والمغادرة وعدد الضيوف؟ وما الاسم الذي نسجّل به الطلب؟» | “How many rooms do you need, what are your arrival and departure dates and how many guests? And what name should we put the request under?” |
| Hall details question (the fallback of the model-written question; 15 Nov 2026) | «ما تاريخ المناسبة وعدد الحضور، وأي ترتيب للقاعة تفضّل، وهل ترغب في استراحة قهوة؟ وما الاسم الذي نسجّل به الطلب؟» | “What is the date of the event and how many will attend, which layout do you prefer, and would you like a coffee break? And what name should we put the request under?” |
| A detail added to a group or hall request already sent (15 Nov 2026 — never a new hand-off) | «تم، أضفنا ذلك إلى طلبك.» | “Done, we’ve added that to your request.” |
| Menu link | «تجد قائمة {venue_name} وأسعارها هنا، ويمكنك إرسال طلبك منها مباشرة: {menu_url}» | “You’ll find the {venue_name} menu and its prices here, and you can send your order straight from it: {menu_url}” |
| Booking status (same phone only) | «حجزك رقم {ref} في {branch_name} من {check_in} إلى {check_out}: {status_text}.» — «مؤكد» / «طلب يراجعه الاستقبال» / «ملغي» | “Booking {ref} at {branch_name}, {check_in} to {check_out}: {status_text}.” — “confirmed” / “a request under review by reception” / “cancelled” |
| Outside Armada's services | «نستطيع مساعدتك هنا في الحجز والإقامة وخدمات أرمادا ريزيدنس فقط.» | “Here we can help only with bookings, stays and Armada Residence services.” |
| A third language (both lines sent) | «نستطيع مساعدتك بالعربية أو الإنجليزية، وسيطّلع الفريق على رسالتك.» | “We can help you in Arabic or English, and our team will see your message.” |
| A third language while «اللغات الإضافية (ماليزي وإندونيسي)» is on (both lines sent; approved by Ahmed, 24 Dec 2026 in the planning chat) | «نستطيع مساعدتك بالعربية أو الإنجليزية أو الملايوية أو الإندونيسية، وسيطّلع الفريق على رسالتك.» | “We can help you in Arabic, English, Malay or Indonesian, and our team will see your message.” |
| Added to a waiting hand-off (the fallback of the model-written line) | «أضفنا ذلك إلى طلبك لدى الفريق، وسيكمل معك أحدهم في هذه المحادثة.» | “We’ve added that to your request with the team; one of them will continue with you in this chat.” |
| Departure check — leaving as planned (H9, Ahmed 16 Nov 2026: «سأغادر في موعدي» or the same answer typed) | «شكرًا لك على إقامتك معنا، ونتمنى لك طريقًا آمنًا.» | “Thank you for staying with us, and we wish you a safe journey.” |
| Departure check — extending the stay (H9, Ahmed 16 Nov 2026: «أرغب في التمديد» or the same answer typed; then the hand-off tagged «تمديد») | «يسعدنا ذلك. سيكمل معك فريق الاستقبال في هذه المحادثة لإتمام التمديد.» | “We’d be glad to. Our reception team will continue with you in this chat to arrange the extension.” |
| Package order — the lead (18 Nov 2026, Ahmed: «باقات بسعر خاص» ordered in the chat; the questions below follow it in the same message, only the missing ones) | «يسعدنا ترتيب {package} لك.» | “We’d be glad to arrange the {package} for you.” |
| Package order — the lead with no package named | «يسعدنا ترتيب الباقة لك.» | “We’d be glad to arrange the package for you.” |
| Package order — the branch (19 Nov 2026, Ahmed: asked only when the guest names both branches or the number is not a branch's; otherwise the branch of the number, named in the next question) | «في أي فرع تفضّل: طريق المطار أم طريق الشفا؟» | “Which branch would you prefer: Airport Road or Shafa Road?” |
| Package order — the date | «ما تاريخ مناسبتك؟» | “What is the date of your occasion?” |
| Package order — the date at the number's branch (19 Nov 2026, Ahmed: the branch of the number the guest wrote to, by default) | «ما تاريخ مناسبتك في {branch_name}؟» | “What is the date of your occasion at {branch_name}?” |
| Package order — the room booking | «وهل لديك حجز غرفة لدينا؟» | “And do you already have a room booking with us?” |
| Package order — the room booking at the number's branch (19 Nov 2026: when the date is already known, the branch is named here instead) | «وهل لديك حجز غرفة لدينا في {branch_name}؟» | “And do you already have a room booking with us at {branch_name}?” |
| Package order — the other branch (19 Nov 2026: after the questions, whenever the branch of the number was named in one of them) | «وإن كنت تفضّل {other_branch} فأخبرنا بذلك.» | “If you would prefer {other_branch}, just let us know.” |
| Package order — an occasion today (19 Nov 2026, Ahmed: the lead time is one day, not 24 hours — tomorrow or later is accepted at any hour; today is never refused: this line, then the hand-off to reception, the staff alert «طلب باقة لنفس اليوم» with the package, the branch and the date) | «سنتحقق مع فريق الاستقبال من إمكانية ترتيبها اليوم، وسيكمل معك أحدهم في هذه المحادثة.» | “We'll check with our reception team whether it can be arranged today; one of them will continue with you in this chat.” |
| Package order — sent to reception, with the summary (19 Nov 2026, Ahmed: when the package, the branch and the date are known) | «وصل طلبك إلى فريق الاستقبال: {package} في {branch_name} بتاريخ {date}. سيكمل معك أحدهم في هذه المحادثة لتأكيد التفاصيل.» | “Your request has reached our reception team: {package} at {branch_name} on {date}. One of them will continue with you in this chat to confirm the details.” |
| Package order — sent to reception (the hand-off notice of the order; without the summary when the package or the date is not known) | «وصل طلبك إلى فريق الاستقبال، وسيكمل معك أحدهم في هذه المحادثة لتأكيد التفاصيل.» | “Your request has reached our reception team; one of them will continue with you in this chat to confirm the details.” |
| Colleague chat fallback (a staff or report number; the model's reply refused or unreachable) | «وصلت رسالتك 👍 للمحادثات المنتظرة افتح «المحادثات» في لوحة التحكم.» | “Got your message 👍 For the waiting chats, open «المحادثات» in the dashboard.” |

`{branch_name}` / `{other_branch}` in this section (19 Nov 2026, Ahmed): «فرع طريق المطار» / «فرع طريق الشفا» in Arabic, “our Airport Road branch” / “our Shafa Road branch” in English. `{date}` (of the hand-off summary): the assistant's stay-date format — weekday, day, month, year and the Hijri date («الجمعة 20 نوفمبر 2026 (10 جمادى الآخرة 1448)»). `{package}`: the package's name in the offer («الباقة الذهبية» / “Gold Package”).

`{menu_url}`: `https://armadaresidence.com/menu/` (Arabic) or `https://armadaresidence.com/en/menu/` (English) for the lobby café — from `dining_venues`.

**5.0 Voice notes and images** [H7 — 15 Nov 2026; each behind its unit switch «الفويس» / «الصور», off until Ahmed switches it on]

- A voice note is transcribed and answered as text, in text. One that cannot be transcribed (not downloaded, transcription failed, nothing said, no language), longer than 5 minutes, or past the unit's daily minutes → the "Hand-off (general)" notice above and the team.
- An identity, passport, residence permit, payment receipt, bank transfer or bank card image → the "Hand-off (general)" notice and the team; nothing is read from it.
- A screenshot → read and answered under the normal rules (only sourced facts; a price only from the rate calendar or the offers).
- A photo of a problem → ONE short sentence written by the model (prompts.md §2 ACTION problem_ack: sorry, the photo has reached the team — never a diagnosis, a time, a repair or a refund), then the "Hand-off (general)" notice, in one message; the fallback line is the row "Problem photo acknowledgement" above.
- A room or place photo, or anything else → answered when the caption or the conversation makes it a hotel question; otherwise one clarifying question (model-written).
- A sticker alone → like an emoji: the short greeting reply «كيف نساعدك؟» only as the first message of an episode, otherwise nothing.
- A PDF or a Word file (1 Jan 2027) → read like an image: a CV → §4.20, no hand-off; a booking confirmation from another channel → the "Voice note, image, file, location" notice and the team, its details in the internal note; an identity or payment document → the team, nothing read or kept; anything else, or a file we cannot read → the same notice and the team with one line on it. Never «we can't open it».
- A video, a location or a contact card → the "Voice note, image, file, location" notice and the team (unchanged).

**5.2 The staff alert line of a media hand-off** (staff-facing, Arabic — `hub_staff_alert` {{5}} «المطلوب»; code's lines, no model call)

| Key | Line |
|---|---|
| voice_failed | «أرسل رسالة صوتية تعذّر تفريغها — يرجى الاستماع إليها في المحادثة» |
| voice_too_long | «أرسل رسالة صوتية أطول من خمس دقائق — يرجى الاستماع إليها في المحادثة» |
| voice_capped | «أرسل رسالة صوتية بعد بلوغ حد التفريغ اليومي — يرجى الاستماع إليها في المحادثة» |
| id_document | «أرسل صورة مستند (هوية أو جواز أو إقامة أو إيصال دفع أو بطاقة بنكية) — يرجى مراجعتها في المحادثة» |
| image_failed | «أرسل صورة تعذّرت قراءتها — يرجى الاطلاع عليها في المحادثة» |
| problem_photo | «أرسل صورة لمشكلة في الغرفة — يرجى الاطلاع عليها بسرعة» (the fallback; normally the photo's own line written by the model, prompts.md §10) |
| doc_booking | «أرسل تأكيد حجز من جهة أخرى — تفاصيله في ملاحظة المحادثة» (staff-facing; معتمد — أحمد، 2027-01-02، محادثة الجلسة) |
| doc_other | «أرسل ملفًا — ملخصه في ملاحظة المحادثة» (staff-facing; معتمد — أحمد، 2027-01-02، محادثة الجلسة) |
| doc_failed | «أرسل ملفًا تعذّرت قراءته — يرجى الاطلاع عليه في المحادثة» (staff-facing; معتمد — أحمد، 2027-01-02، محادثة الجلسة) |

**5.1 The «إلغاء» question** (a typed «إلغاء» from a guest with an active booking — [مقرر — 12 نوفمبر 2026])

```
وصلتنا كلمة «إلغاء». هل تقصد إيقاف رسائل العروض، أم إلغاء حجزك؟
```
```
We received the word «إلغاء». Do you mean stopping offer messages, or cancelling your booking?
```
Buttons: «إيقاف رسائل العروض» · «إلغاء حجزي» / “Stop offer messages” · “Cancel my booking”.

- «إيقاف رسائل العروض», or no answer within the wait time → the existing opt-out reply (`club.json → whatsapp.optout_reply`), unchanged.
- «إلغاء حجزي» → the "Change or cancel an existing booking" notice above, and a hand-off.

---

## 6. Dashboard labels (staff-facing, Arabic only)

| Item | Labels |
|---|---|
| States | `new` «جديدة» · `inquiry` «استفسار» · `collecting` «جمع التفاصيل» · `quoted` «عُرض السعر» · `awaiting_confirmation` «بانتظار تأكيد الضيف» · `booked` «تم الحجز» · `awaiting_payment` «بانتظار الدفع» · `human` «مع الفريق» — in two halves since 15 Nov 2026 (H6c): «بانتظار موظف» (handed, no staff reply yet) · «مع موظف» (a staff member replied or took it) · `closed` «مغلقة» |
| Owner | «المساعد» · the staff member's name · «الجوال» |
| Tag | «طلب» |
| Unit modes | `off` «متوقف» · `test` «تجربة» · `shadow` «بموافقة الفريق» · `licensed` «يرد تلقائيًا في المواضيع المفعّلة» |
| Topic licence | «بموافقة الفريق» · «رد تلقائي» · «للفريق دائمًا» |
| Hand-off note | «يريد: …» · «توقف عند: …» |
| Timer | «ينتظر منذ {duration}» |
| Standby (16 Nov 2026) | the countdown «المساعد يرد بعد {m:ss}» («المحادثات» and «المحاكي») · the switch «وضع الاستعداد: انتظر رد الفريق قبل رد المساعد» · «مدة الانتظار (دقائق)» · the report «رد الفريق خلال الانتظار» · «رد المساعد بعد الانتظار» · «المحاكي» «رد موظف» · «تخطّي الانتظار» |
| «قائمة المغادرين» (16 Nov 2026) | «كل صباح قبل الساعة 7:00» · Nazeel's steps (the upload hint and every read error): «لوحة المعلومات ← الحجوزات ← تبويب «المغادرة» ← «اليوم» ← أيقونة الطباعة ← التنزيل ← Excel Worksheet» |
| Window | «تنتهي نافذة الرد خلال {duration}» · «انتهت نافذة الرد» |
| Inbox actions | «تولّي المحادثة» · «إعادة للمساعد» · «تحويل» · «إغلاق المحادثة» · «ملاحظة» · «اقتراحات» · «بطاقات الغرف» · «رابط القائمة» · «إرسال قالب» · «إرسال عند رد الضيف» |
| Shadow drafts | «إرسال» · «تعديل ثم إرسال» · «رفض» — reasons «معلومة غير صحيحة» · «أسلوب غير مناسب» · «يحتاج الفريق» · «سبب آخر» |
| Marks | «ملاحظة داخلية — لا تصل للضيف» · «من الجوال» · «وسائط محذوفة» · «تجربة» |
| Late guest messages (27 Dec 2026 — DECISIONS.md «Late messages, and three follow-ups of the stall») [«وصلت متأخرة» is Ahmed's, in his brief of 27 Dec 2026; the rest approved by Ahmed, 27 Dec 2026 in chat] | the mark «وصلت متأخرة» (bubble with «وصلت {time}», row chip) · the banner «وصلت متأخرة — رسالة أرسلها الضيف {time} ولم يرد عليها أحد بعدها. المساعد لا يرد عليها، وتنتظر رد الفريق.» · the staff alert's line {{2}}: «رسالة وصلت متأخرة وتنتظر الرد» · «محادثتان وصلت رسائلهما متأخرة وتنتظران الرد، وهذه الأقدم» · «{n} محادثات وصلت رسائلها متأخرة وتنتظر الرد، وهذه الأقدم» (3 – 10) · «{n} محادثة وصلت رسائلها متأخرة وتنتظر الرد، وهذه الأقدم» · «إعدادات المساعد» → «الرسائل المتأخرة»: «تُعدّ الرسالة متأخرة بعد (دقيقة)» |
| Licences page | «تفعيل الرد التلقائي» · «إيقاف الرد التلقائي» · «للاطلاع فقط — لا يغيّر الترخيص» |
| Cancellation control (6 Dec 2026 — «الحجوزات» and «المستخدمون») [**approved by Ahmed, 6 Dec 2026 in chat**, with «تمت الموافقة» and «منتهية»] | the permission «إلغاء الحجوزات» («مسموح» / «غير مسموح»; «يغيّرها مدير النظام فقط.» · «من لا يملكها يرسل «طلب إلغاء» ليوافق عليه من يملكها.») · the buttons «إلغاء الحجز» / «طلب إلغاء» · «طلبات الإلغاء» (tabs «بانتظار الموافقة» · «طلباتي» · «منتهية») · «موافقة» · «رفض» (a reason, 3 letters at least) · states «بانتظار الموافقة» · «تمت الموافقة» · «رُفض» · «أُغلق» · «سرير إضافي بانتظار الاستقبال» · how it was cancelled «من اللوحة» · «بموافقة على طلب إلغاء» · «ألغاه الضيف من محادثة واتساب» · the errors «لا تملك صلاحية إلغاء الحجوزات. استخدم «طلب إلغاء» ليوافق عليه من يملكها.» · «صلاحية «إلغاء الحجوزات» يغيّرها مدير النظام فقط.» · the report «من ألغى ولماذا» |
| Late cancellations, refunds and the rejection reply (6 Dec 2026 — DECISIONS.md «The assistant cancels instantly») [**approved by Ahmed, 6 Dec 2026 in chat**, as written] | the late label «إلغاء متأخر» (row chip) · «إلغاء متأخر — بعد موعد الإلغاء المجاني» · «لم يُذكر للضيف أي رسوم» (details) · the report «إلغاء متأخر (بعد موعد الإلغاء المجاني)» · the refund «استرداد مطلوب» (row chip and card) · «ألغى الضيف هذا الحجز وعليه دفعة مسجّلة. تواصل مع الضيف لاسترداد المبلغ حسب سياسة الإلغاء، ثم اضغط «تم الاسترداد».» · the button «تم الاسترداد» · the alert «حجوزات ألغاها الضيوف وعليها دفعة مسجّلة، بانتظار الاسترداد: {n}.» · the report «بانتظار الاسترداد» · the rejection field «رد للضيف (إلزامي)» — hint «طلب الضيف الإلغاء في محادثة واتساب، فيصله هذا الرد هناك. إن انتهت نافذة الـ24 ساعة تظهر المحادثة للاستقبال في «المحادثات» ليرسل قالب المتابعة.» · the error «اكتب ردًا قصيرًا يصل للضيف (حرفان على الأقل).» |

---

## 7. Staff emails (Arabic, the shared email layout and its print stylesheet)

Every subject carries an `AR-` token so the Hostinger filter «From contains no-reply@armadaresidence.com AND Subject contains `AR-` → Move to Inbox» keeps the mail out of spam (CLAUDE.md §8). No guest words and no phone number in any staff email.

| Email | To | Subject | Body |
|---|---|---|---|
| Conversation waiting | the branch's reception recipients | «محادثة بانتظار الرد — {unit_name} — AR-HUB-{id}» | «محادثة في {unit_name} تنتظر الرد منذ {duration}.» · «الحالة: {state_label}» · button «فتح المحادثة» |
| A transferred conversation with no written team reply [مقرر — أحمد، 27 نوفمبر 2026; the wording the session's, for Ahmed's review] | an active `hub_escalation` recipient only — none today; never the morning summary's mailbox since 26 Dec 2026 | «تحويل بلا رد خلال {minutes} — {branch_name} — AR-HUB-{id}» | «حُوّلت محادثة في {branch_name} إلى الفريق قبل {duration} ولم يصلها رد مكتوب.» · «الموضوع: {topic}» · button «فتح المحادثة». Once per hand-off, {minutes} after it (15, Settings `hub_handoff_email_min`), while «تنبيه التحويل بلا رد» (`hub_handoff_email`) is on; also an alert in «إعدادات المساعد» → «التنبيهات» until a staff member replies. No guest words, no phone |
| Escalations that found nobody else — ONE email [Ahmed's decisions of 16 and 26 Dec 2026; the why and action lines approved 16 Dec 2026, the rest approved by Ahmed, 26 Dec 2026 in chat] | the active system admins | «{count} بانتظار الرد — تصعيد لم يجد أحدًا من الفريق — AR-HUB-{yyyymmdd}» | «{count} بانتظار رد الفريق.» · «حُوّلت إلى الفريق ولم يصلها رد خلال مدة التصعيد، ولم يبقَ في «الفريق والتقارير» أحد يصله التصعيد. الأطول انتظارًا أولًا:» · per conversation «{n}. {branch_name} — منذ {duration}», «الموضوع: {topic}», the link «فتح المحادثة» · «السبب: {why}» (once, only with a reason) · «أضف أرقام موظفي الورديات في «مركز الضيوف» ← «الفريق والتقارير» ← «فريق الاستقبال»، أو رد على الضيف من المحادثة.» · button «فتح المحادثات». The first at once, then at most one in two hours, the conversations still waiting only, while «تنبيه التحويل بلا رد» (`hub_handoff_email`) is on; the alert «escalation_admin» stays in «إعدادات المساعد» → «التنبيهات» per conversation either way. No guest words, no phone |
| A guest message that could not be recorded [Ahmed's request of 24 Dec 2026; the WhatsApp, Instagram / Messenger and comment wordings approved by Ahmed with his edits, relayed in the planning chat, 24 Dec 2026] | the active system admins; at most one email every 15 minutes | «رسالة ضيف لم تُسجَّل — {where} — AR-HUB-{yyyymmdd}» | «وصلت رسالة ضيف على {place} يوم {date} الساعة {time}، ولم تُسجَّل في «المحادثات» بعد عدة محاولات، فلم يرد عليها المساعد ولا تظهر للفريق.» (a comment: «وصل تعليق على {place} يوم {date} الساعة {time}، ولم يُسجَّل في «المحادثات» بعد عدة محاولات، فلم يرد عليه المساعد ولا يظهر للفريق.») · «راجعها من جوال الفرع ورد على الضيف منه.» (WhatsApp) / «راجعها من:» (Instagram, Messenger; a comment: «راجعه من:») then «Meta Business Suite» on its own line · «تجد كل الرسائل التي لم تُسجَّل في «إعدادات المساعد» ← «التنبيهات».» · button «فتح التنبيهات» |
| Complaint | the branch's reception recipients | «شكوى من ضيف — {unit_name} — AR-HUB-{id}» | «وصلت شكوى في محادثة على {unit_name}، وانتقلت المحادثة إلى الفريق.» · button «فتح المحادثة» |
| Morning summary | the `hub_summary` recipients (info@armadaresidence.com + those added in Settings) | «ملخص مركز الضيوف — {date} — AR-HUB-{yyyymmdd}» | heading «أمس في مركز الضيوف»; per unit: «المحادثات» · «ردود المساعد» · «تحويلات للفريق» · «بانتظار الرد الآن» · «حجوزات المساعد (فوري / طلب)» · «طلبات القاعة والمجموعات» · «أكثر المواضيع سؤالًا» · «تكلفة المساعد والرسائل»; footer «للاستخدام الداخلي» |
| Number quality dropped [مقرر — 13 نوفمبر 2026] | the active admins | «جودة رقم واتساب — {unit_name} — AR-HUB-{yyyymmdd}» | «انخفض تقييم جودة رقم واتساب {unit_name} إلى «{rating}» حسب ميتا.» · «راجع الرسائل والحملات الأخيرة المرسلة من هذا الرقم قبل بدء أي حملة جديدة.» · button «فتح إعدادات المساعد». `{rating}`: High «مرتفع» · Medium «متوسط» · Low «منخفض» |
| Data deletion request [مقرر — Ahmed's S1 brief of 25 Nov 2026; the wording the session's, for Ahmed's review] | the active admins | «طلب حذف بيانات — {channel} — AR-HUB-{yyyymmdd}» | «طلب ضيف حذف بيانات محادثاته عبر {channel}.» · «افتح «طلبات حذف البيانات» في إعدادات المساعد، ثم اضغط «حذف بيانات المحادثات» لإتمام الطلب. تبقى الحجوزات والطلبات كما هي.» · button «فتح طلبات حذف البيانات». `{channel}`: «واتساب» · «انستجرام» · «ماسنجر» |
| Claude API credit exhausted [مقرر — Ahmed's brief of 14 Nov 2026, session H5; **superseded 29 Nov 2026 by the credit hold below**] | the active admins | «رصيد كلود انتهى — المساعد متوقف — AR-HUB-{yyyymmdd}» | «رفضت أنثروبيك طلبات المساعد لأن رصيد المطورين انتهى، فكل المحادثات الجديدة تذهب إلى الفريق حتى يعود الرصيد.» · «يعود الرصيد الشهري مع بداية دورة الاشتراك التالية، أو يمكن إضافة رصيد مدفوع من لوحة المطورين في أنثروبيك.» · button «فتح إعدادات المساعد». Once per exhausted period (the alert stays open until a model call succeeds) |
| The credit hold — opened [approved by Ahmed in the planning chat on 29 Nov 2026, with his two edits («مرة واحدة» removed from the first line; the billing link added); the rule is Ahmed's brief of 29 Nov 2026; the sentence «المساعد متوقف مؤقتًا — رد على الضيوف من جوال الفرع» is Ahmed's, 29 Nov 2026 in chat] | the active system admins (role admin): email + WhatsApp inside their 24-hour window with a branch number | «المساعد متوقف مؤقتًا — رصيد أنثروبيك — AR-HUB-{yyyymmdd}» | «رفضت أنثروبيك طلبات المساعد بسبب الرصيد أو الفوترة أو حد الاستخدام، فأوقفنا المساعد في كل الوحدات.» · «يظهر الآن في لوحة كل الموظفين: «المساعد متوقف مؤقتًا — رد على الضيوف من جوال الفرع». أبلغ الاستقبال أن يرد على الضيوف من جوال الفرع.» · «لا يصل للضيوف أي رد من المساعد الآن، وما زالت رسائلهم تُسجَّل في «المحادثات».» · «نجرّب الاتصال بأنثروبيك كل 30 دقيقة ونبلغك عندما يعود، ولا يعود المساعد للعمل إلا عندما تضغط «استئناف المساعد» في إعدادات المساعد.» · then on its own line «لشحن الرصيد: https://console.anthropic.com/settings/billing» (a link) · button «فتح إعدادات المساعد». WhatsApp: «تنبيه من مركز الضيوف: المساعد متوقف مؤقتًا — رد على الضيوف من جوال الفرع. رفضت أنثروبيك طلبات المساعد بسبب الرصيد أو الفوترة أو حد الاستخدام، فأوقفنا المساعد في كل الوحدات، وما زالت الرسائل تُسجَّل في «المحادثات». أبلغ الاستقبال أن يرد على الضيوف من جوال الفرع. للاستئناف بعد شحن الرصيد: {link} ⏎ لشحن الرصيد: https://console.anthropic.com/settings/billing» (⏎ = a new line). ONCE when the hold opens (replaces the row above since 29 Nov 2026) |
| The credit hold — the API answers again [approved by Ahmed in the planning chat on 29 Nov 2026, with his two edits — no change to this row] | the same | «عاد الاتصال بأنثروبيك — المساعد ما زال متوقفًا — AR-HUB-{yyyymmdd}» | «نجح طلب تجريبي إلى أنثروبيك، فالرصيد متاح مرة أخرى.» · «المساعد ما زال متوقفًا في كل الوحدات، وما زالت لوحة الموظفين تعرض «المساعد متوقف مؤقتًا — رد على الضيوف من جوال الفرع» حتى تضغط «استئناف المساعد» في إعدادات المساعد.» · button «فتح إعدادات المساعد». WhatsApp: «تنبيه من مركز الضيوف: عاد الاتصال بأنثروبيك، والمساعد ما زال متوقفًا في كل الوحدات، والاستقبال ما زال يرد من جوال الفرع، حتى تضغط «استئناف المساعد»: {link}». ONCE, after the first probe that succeeds; the hold stays until «استئناف المساعد» |
| The credit hold — the staff banner (the dashboard, not an email) [the sentence is Ahmed's, 29 Nov 2026 in chat] | every signed-in staff user, every unit, branch and role, while a hold is open | — | «المساعد متوقف مؤقتًا — رد على الضيوف من جوال الفرع» (English, the dashboard has no English: "The assistant is paused — reply to guests from the branch phone"). Under it, only for the system admin: «استئناف المساعد» in إعدادات المساعد |
| Budget alert [session H5 — wording for Ahmed's review] | the active admins | «ميزانية المساعد — {budget_label} — AR-HUB-{yyyymmdd}» | «بلغت تكلفة المساعد {spent} من {budget} ({pct}%) {period_label}.» · at 100 %: «بلغت التكلفة الحد، فكل المحادثات الجديدة تذهب إلى الفريق حتى تبدأ الفترة التالية أو تُرفع الميزانية.» · button «فتح إعدادات المساعد». Once per budget and period |
| Voice minutes cap [session H7 — wording for Ahmed's review] | the active admins | «حد الرسائل الصوتية اليومي — {unit_name} — AR-HUB-{yyyymmdd}» | «بلغ تفريغ الرسائل الصوتية في {unit_name} حده اليومي ({minutes}).» · «تذهب الرسائل الصوتية الجديدة إلى الفريق دون تفريغ حتى نهاية اليوم، ويمكن رفع الحد من «الميزانية» في إعدادات المساعد.» · button «فتح إعدادات المساعد». Once per unit and Riyadh day (Settings `hub_voice_daily_minutes`) |
| Ending soon [مقرر — Ahmed's brief of 14 Nov 2026, session H4] | the active admins | «تنبيهات مركز الضيوف — {date} — AR-HUB-{yyyymmdd}» | heading «تنتهي قريبًا»; one line per item: «بطاقة: {title} — تنتهي {date}» or «عرض: {name} — ينتهي {date}»; button «فتح قاعدة المعرفة». Once a day (08:00 Riyadh), only when the list is not empty and holds an item not yet sent: knowledge cards ending within 14 days, offers within 7 (Settings) |
| Reply flagged wrong [مقرر — Ahmed, 14 Nov 2026] | the active admins | «رد خاطئ أُرسل لضيف — {unit_name} — AR-HUB-{yyyymmdd}» | «أبلغ أحد الموظفين أن ردًا أرسله المساعد لضيف في {unit_name} كان خاطئًا.» · «الموضوع: {topics}» · «لم يتغيّر أي ترخيص؛ السؤال أُضيف إلى «لم أعرف الإجابة» لتصحيح البطاقة أو كتابة بطاقة جديدة.» · button «فتح المحادثة». Once per flagged reply |
| Question spike [مقرر — Ahmed, 14 Nov 2026] | the active admins | «ارتفاع في سؤال — {topic} — AR-HUB-{yyyymmdd}» | «سُئل عن «{topic}» {count} خلال آخر 24 ساعة في {unit_name}، أي أكثر من {factor} أضعاف المعدل اليومي.» · «راجع الأسئلة في «رادار الأسئلة»، وأضف بطاقة إن لم تكن الإجابة موجودة.» · button «فتح رادار الأسئلة». `{count}`: «مرة واحدة» · «مرتين» · «{n} مرات» (3–10) · «{n} مرة». At most once per unit and topic in 24 hours — counted per unit (Settings `hub_spike_factor`, `hub_spike_min`); never for «تحية» or «شكر وختام»; never before the unit has 7 days of live history; the unit's name always filled [مقرر — Ahmed, 14 Nov 2026, H6 pass 4: the figure «(0)» removed] |
| A cancellation request [**approved by Ahmed, 6 Dec 2026 in chat**, without the assistant reasons he removed] | the holders of «إلغاء الحجوزات» in the booking's branch (active staff; the system admin always) | «طلب إلغاء حجز — {branch} — {ref}» ({ref} is the AR- reference) | «طلب {requested_by} إلغاء الحجز {ref} في {branch}، وينتظر موافقة من يملك صلاحية إلغاء الحجوزات.» · «الإقامة: {room} — من {check_in} إلى {check_out}» · «السبب: {reason}» · from the assistant: «طُلب الإلغاء على واتساب من رقم غير رقم الحجز.» · button «مراجعة الطلب». {requested_by} = the staff member's name or «المساعد». Once per request; never the guest's name or phone |
| A paid booking cancelled by the guest [**approved by Ahmed, 6 Dec 2026 in chat**, as written] | the holders of «إلغاء الحجوزات» in the booking's branch | «استرداد مبلغ حجز ملغى — {branch} — {ref}» | «ألغى الضيف الحجز {ref} في {branch} من محادثة واتساب، وعلى الحجز دفعة مسجّلة.» · «الإقامة: {room} — من {check_in} إلى {check_out}» · when late «أُلغي بعد موعد الإلغاء المجاني.» · «تواصل مع الضيف لاسترداد المبلغ حسب سياسة الإلغاء، ثم اضغط «تم الاسترداد» في تفاصيل الحجز.» · button «فتح الحجز». Once per cancellation; never the guest's name, phone or the amount; the dashboard alert stays until «تم الاسترداد» |
| The model cannot be reached [مقترح — بانتظار اعتماد أحمد، 14 Nov 2026, H6 pass 3] | the active admins | «تعذّر الوصول إلى نموذج المساعد — {unit_name} — AR-HUB-{yyyymmdd}» | «تعذّر الوصول إلى نموذج المساعد {count} خلال آخر 30 دقيقة في {unit_name} ({kinds})، فحُوّلت هذه المحادثات إلى الفريق مع رسالة «سنتأكد من الفريق».» · «إن تكرر ذلك، راجع حالة خدمة أنثروبيك وحدود الاستخدام في لوحة المطورين.» · button «فتح إعدادات المساعد». `{kinds}`: «تجاوز حد الطلبات» · «ضغط على الخدمة» · «انتهاء المهلة» · «انقطاع الاتصال» · «خطأ من الخدمة». Once per unit while the alert is open, from the third failed turn in 30 minutes; an alert quiet for an hour closes |

---

## 8. Privacy

No privacy text in the chat, and nothing new on the /policies/ page [مقرر — 13 نوفمبر 2026].

---

## 9. The colleague chat — staff and management numbers [مقرر — Ahmed, 15 Nov 2026, H6c]

A number in «الفريق والتقارير» (a staff slot or the report list) writing to a branch number is a colleague, never a guest. The replies are written by the model (prompts.md §9); these are the tone rules it keeps, and the only fixed line is the fallback of §5 «Colleague chat fallback».

| Who | Tone |
|---|---|
| A staff slot («مدير الاستقبال» / «موظف استقبال») | Playful and short (one or two lines), in the colleague's own dialect, one or two emoji welcome; light teasing («فاضي ولا إيه؟») that always steers back to work; never about religion, nationality, origin, appearance, gender or family |
| A report-only number (management) | Respectful and warm, short, no teasing, at most one emoji |

Both answer work questions from the system only — how many conversations wait for the team in their branch, who is on shift now, today's counts, and the links of the waiting conversations (`?hub_c=`) — never a guest's name, number or words. No daily cap. Off-work requests (a poem, general knowledge, code) get a joking refusal and back to work (Meta's business-use policy). A reply that seems meant for a guest is never relayed: they are reminded, in tone, to reply from the branch phone or from «المحادثات». Teaching («تعلّم:») and removing («امسح», «امسح N») are answered by the fixed lines of §9.1 — never by the model (H7b, 15 Nov 2026).

**Sample** (Ahmed's): a colleague writes «إزيك يا بوت» → «أهلاً يا سالم! بوت إيه بس 😄 في محادثتين مستنيين الفريق دلوقتي: …» with the links.

### 9.1 Teaching and removing by WhatsApp [مقرر — Ahmed, 15 Nov 2026, H7b; the session's wording except `saved`, for Ahmed's review]

Who may teach: Ahmed (his number in «التقارير», linked to his dashboard account — any branch, both branches, a service price) and a «مدير الاستقبال» slot (his own branch only). Anyone else gets `not_allowed`. These lines are fixed (each quotes the exact guest wording or the fact removed, so they are never written by the model); `{wording}` is the card's Arabic text as the guests will read it, `{old}` the card it would replace, `{n}` the fact's number in the daily report, `{branch}` the branch's name, `{link}` the dashboard's «العروض» page, `{expiry}` « وهقولها لحد {date} بس.» when the fact has an end (nothing otherwise), `{name}` the link asked for. Since H9 fix 1 (16 Nov 2026) a teaching is read for its meaning (prompts.md §9.2) — with or without «تعلّم» and the colon —, a follow-up completes the same card, and a saved card's confirmation carries three quick replies: «تمام» (for Ahmed on a card of one branch: «للفرعين»), «عدّل», «امسح» — WhatsApp allows three. A staff or report number only (never a guest).

| Key | When | Line |
|---|---|---|
| saved | a teaching stored for one branch (Ahmed's wording; H9 fix 1 adds the branch, the expiry and the quick replies) | «اتسجلت ل{branch} ✅ هقولها للضيوف كده: «{wording}».{expiry} لو فيها غلط اضغط «عدّل» أو «امسح».» |
| saved_both | stored for both branches («للفرعين» — written or the quick reply) | «اتسجلت للفرعين ✅ هقولها للضيوف كده: «{wording}».{expiry} لو فيها غلط اضغط «عدّل» أو «امسح».» |
| revised | a follow-up or «عدّل» replaced the card just taught (H9 fix 1) | «اتعدّلت ✅ هقولها للضيوف كده: «{wording}».{expiry} لو فيها غلط اضغط «عدّل» أو «امسح».» |
| intent_ask | the message may be teaching, the model could not tell — asked once, with «سجّلها» / «لا» (Ahmed's wording, H9 fix 1) | «أسجّلها معلومة للضيوف؟» |
| intent_no | «لا» to that question | «تمام، مش هسجلها 👍» |
| ok_ack | «تمام» on a confirmation | «تمام 👍» |
| edit_ask | «عدّل» — the next message is the correction | «تمام، ابعتلي التعديل في رسالة واحدة وأنا أعدّلها ✍️» |
| link_ask | the teaching asks for a link that content/contact.json does not hold — never invented | «محتاج لينك {name} علشان أحطه في الرد 🙏 ابعتهولي وأنا أكمّل المعلومة.» |
| ask_replace | the fact contradicts a card — nothing changes until the answer | «فيه معلومة قديمة بتقول: «{old}». والجديدة: «{wording}». أستبدل القديمة؟ رد بـ «نعم» أو «لا».» |
| replaced | «نعم» | «تمام، استبدلت القديمة ✅ هقولها للضيوف كده: «{wording}». لو فيها غلط ابعت «امسح».» |
| conflict_shared | a manager's fact contradicts a card of both branches or of the other branch — nothing changes | «المعلومة دي بتعارض معلومة مسجلة للفرعين: «{old}». تغييرها لأحمد بس 🙏 ابعتها له.» |
| kept | «لا» | «تمام، سبت القديمة زي ما هي ومسجلتش الجديدة 👍» |
| removed | «امسح» / «امسح آخر معلومة» right after teaching | «اتمسحت ✅ مش هقولها للضيوف تاني: «{wording}». ولو رجعت فيها، «استرجاع» من قاعدة المعرفة في اللوحة.» |
| removed_n | «امسح N» (the number of the daily report's line) | «اتمسحت رقم {n} ✅ مش هقولها للضيوف تاني: «{wording}».» |
| remove_none | «امسح» with nothing taught recently | «مفيش معلومة اتعلمتها منك قريب أمسحها 🤔» |
| remove_n_none | «امسح N» with no such number | «مش لاقي معلومة رقم {n} 🤔 الأرقام موجودة في سطر «بطاقات معرفة جديدة» في التقرير.» |
| remove_n_other | «امسح N» from a manager, for another branch's fact | «رقم {n} معلومة تخص فرع تاني 🙏 يمسحها مديره أو أحمد.» |
| not_allowed | «تعلّم:» or «امسح» from a number that may not teach | «التعليم بـ «تعلّم:» لأحمد ومديري الاستقبال بس 😄 لو عندك معلومة جديدة قولها لمدير الاستقبال.» |
| other_branch | a manager teaching for another branch or for both | «تقدر تعلّمني معلومات فرعك بس 😉 معلومات {branch} يعلّمها مديره أو أحمد.» |
| room_price | a room price, a stay price or availability | «أسعار الغرف والتوافر بتيجي من تقويم الأسعار في اللوحة، فمش هحفظها هنا 🙏 والعروض من صفحة «العروض»: {link}» |
| offer | an offer, a discount, a promo code — and «عرض: …» from Ahmed | «العروض بتتضاف من صفحة «العروض» في اللوحة، علشان نفس العرض يظهر في الموقع ويدخل في سعر الحجز: {link}» |
| service_price | a service price from a manager | «أسعار الخدمات بيعلّمها أحمد بس 🙏 ابعتها له.» |
| guest_detail | a guest's name, room, phone, email, booking or dates | «دي تفاصيل ضيف بعينه، ومش هحفظها للكل 🙏 ابعت المعلومة العامة من غير اسم أو رقم أو غرفة أو تاريخ.» |
| one_off | an exception or a promise for one guest | «دي حاجة لمرة واحدة أو لضيف معيّن، فمش هحفظها كمعلومة عامة 🙏» |
| policy | 29 Dec 2026 (approved by Ahmed, 30 Dec 2026 in chat): it says otherwise than content/policies.json or the Settings (check-in, check-out, cancellation, breakfast hours, the children's ages) — nothing stored | «دي بتخالف السياسة المعتمدة عندنا في المواعيد أو الإلغاء أو أعمار الأطفال، فمش هسجّلها 🙏 لو السياسة نفسها اتغيرت بلّغ أحمد.» |
| not_a_fact | an opinion, a greeting, nothing general (H9 fix 1: never asks to resend in a format) | «مش لاقي فيها معلومة عامة أقولها للضيوف 🤔 قولّي إيه اللي عايزني أرد بيه على الضيف.» |
| empty | «تعلّم:» with nothing after it | «اكتب المعلومة بعد «تعلّم:» 🙂 مثال: تعلّم: فيه ميكروويف في لوبي الفرع.» |
| teach_off | «التعليم بـ تعلّم:» switched off in «الفريق والتقارير» | «التعليم بـ «تعلّم:» متوقف دلوقتي من اللوحة.» |
| failed | the model or the store failed | «معرفتش أسجلها دلوقتي 😅 جرّب تاني بعد شوية.» |
| rule_saved | H9 fix 3: a reply rule from Ahmed — how to answer a topic, stored as «قاعدة رد — أحمد — {date}», with the three quick replies (H9 fix 4, Ahmed 18 Nov 2026: «هطبّقها كده:» — «هقولها للضيوف كده» is for facts only) | «اتسجلت قاعدة رد ✅ هطبّقها كده: «{wording}». لو فيها غلط اضغط «عدّل» أو «امسح».» |
| rule_saved_both | H9 fix 4: a reply rule moved to both branches («للفرعين») | «اتسجلت قاعدة رد للفرعين ✅ هطبّقها كده: «{wording}». لو فيها غلط اضغط «عدّل» أو «امسح».» |
| rule_saved_part | H9 fix 3: a reply rule stored without the part a safety rule does not allow | «اتسجلت قاعدة رد ✅ هطبّقها كده: «{wording}». بس الجزء ده مش هقدر أطبّقه: «{part}» 🙏» |
| rule_removed | H9 fix 4: «امسح» on a reply rule | «اتمسحت القاعدة ✅ مش هطبّقها تاني: «{wording}».» |
| rule_removed_n | H9 fix 4: «امسح N» on a reply rule | «اتمسحت رقم {n} ✅ مش هطبّقها تاني: «{wording}».» |
| rule_conflict | H9 fix 3: a reply rule that cannot apply at all (it breaks a safety rule) — nothing stored | «القاعدة دي مش هقدر أطبّقها لأنها بتخالف قاعدة ثابتة: «{part}» 🙏» |
| rule_owner | H9 fix 3: a reply rule from a reception manager — reply rules are Ahmed's | «قواعد طريقة الرد بيحددها أحمد بس 🙏 لو عندك معلومة للضيوف ابعتها وأنا أسجّلها.» |
| voice_failed | H9 fix 3: a staff or management voice note that could not be transcribed | «معرفتش أسمع الفويس كويس 😅 ممكن تكتبهولي؟» |
| tap_already | H9 fix 4 (Ahmed, 18 Nov 2026): a second tap on the same quick reply, or on another of the same message, or on an item already applied | «تم تطبيقها من قبل.» |
| tap_expired | H9 fix 4 (Ahmed, 18 Nov 2026): a quick reply whose item is gone, older than a day, or not this colleague's | «انتهت صلاحية هذا الطلب، أرسله من جديد.» |

**Learned from a staff reply** (no message to anyone): the fact is active at once for that branch, its source «رد الفريق — {name} — {date}», numbered in the next daily report («بطاقات معرفة جديدة: 2: 1) … · 2) …»); a price or a contradiction is not learned — «يحتاج قرارك» in the report and the staff wording in «لم أعرف الإجابة».

## 10. Comments — Instagram and Facebook [S2, 26 Nov 2026 — DECISIONS.md 2026-11-26 «Guest Hub S2 — comments»]

**10.1 The public replies — Ahmed's, approved 21 Nov 2026 (SOCIAL-SPEC.md §11 §8, word for word; in
`public.hub_comment_texts` since S2e, 26 Nov 2026).** They rotate in order per channel, class and language.

| Type | Arabic | English |
|---|---|---|
| Question | «أهلًا بك، أرسلنا لك التفاصيل في رسالة خاصة.» | "Welcome! We've sent you the details in a private message." |
| Question | «يسعدنا سؤالك، تجد التفاصيل في رسائلك الخاصة.» | "Thanks for asking. You'll find the details in your messages." |
| Question | «تم الرد عليك في الخاص، ويسعدنا خدمتك.» | "We've replied to you privately. Happy to help." |
| Price question | «الأسعار حسب تاريخ الإقامة، أرسلنا لك رسالة خاصة لنعرف تواريخك.» | "Prices depend on your dates. We've sent you a private message to ask for them." |
| Price question | «يعتمد السعر على تواريخ إقامتك، تابع رسائلك الخاصة.» | "The price depends on your stay dates. Please check your messages." |
| Complaint | «نأسف لما واجهته، تواصلنا معك في الخاص لمتابعة الأمر.» | "We're sorry about your experience. We've contacted you privately to follow up." |
| Complaint | «نعتذر منك، أرسلنا لك رسالة خاصة ليتابع الفريق طلبك.» | "We apologise. We've sent you a private message so our team can follow up." |
| Praise | «شكرًا لك على كلماتك الجميلة.» | "Thank you for your kind words." |
| Praise | «شكرًا لك، يسعدنا ذلك كثيرًا.» | "Thank you, that means a lot to us." |
| Praise | «سعداء برأيك، شكرًا لك.» | "We're glad to hear it. Thank you." |

**The private message** has no fixed text (SOCIAL-SPEC §11 §5.3): a question or a price question gets the assistant's
normal answer (§1–§4 of this file, the guard — a price question asks for the dates); a complaint gets §5's complaint
hand-off notice («نأسف لما واجهته. أبلغنا الفريق، وسيكمل معك أحدهم في هذه المحادثة.»); another language gets §5's
third-language line in English only ("We can help you in Arabic or English, and our team will see your message.").

**10.2 Dashboard labels (staff-facing; the session's, for Ahmed's review)**

| Where | Arabic |
|---|---|
| «المحادثات» tab | «التعليقات» |
| Filters | «الكل» · «تعليقات تحتاج مراجعة» · «محوَّل للفريق» · «تم الرد» · «تم تخطيه» · «تعذّر الرد» |
| States | «جديد» · «قيد المعالجة» · «تم الرد» · «محوَّل للفريق» · «تم تخطيه» · «يحتاج مراجعة» · «تمت المراجعة» · «تجربة» · «تعذّر الرد» |
| Types | «سؤال» · «سؤال عن السعر» · «شكوى» · «إشادة» · «مزعج أو مسيء» · «أخرى» |
| Why skipped | «تعليق من حسابنا» · «رد داخل سلسلة تعليقات» · «رد داخل سلسلة رد عليها أحد الفريق» · «رد على ردّنا العلني» · «الرسائل الخاصة متوقفة: يحتاج ردًا من الفريق» (S2e) · «أقدم من 7 أيام» · «تعليق على بث مباشر» · «بلا نص» · «التعليقات متوقفة لهذا الحساب» · «وحدة «السوشيال» متوقفة» · «ليس حساب تجربة» · «رد عليه أحد الفريق» · «نقاش بين المعلّقين» · «لا يحتاج ردًا» · «لغة أخرى بلا رسالة خاصة» · «لم يُفهم التعليق» · «تعذّر تصنيف التعليق» |
| A row | «إعلان» · «فتح المنشور» · «ردنا العام» · «الرسالة الخاصة» · «(تجربة — لم يُنشر)» · «(تجربة — لم تُرسل)» · «حساب بلا اسم» · «صورة المنشور» |
| Buttons | «رد علني» · «رسالة خاصة» · «تمت المراجعة» · «إعادة للمراجعة» · «حساب تجربة» · «نشر الرد» · «إرسال الرسالة» |
| Dialogs | «رد علني على التعليق» — «نص الرد (يظهر للجميع؛ بلا أرقام أو أسعار أو روابط)» · «رسالة خاصة للمعلّق» — «نص الرسالة (مرة واحدة فقط، وتفتح محادثة خاصة إذا رد المعلّق)» |
| The tab's note | «لا يُخفى أي تعليق ولا يُحذف من هنا أو تلقائيًا. الرد العام بلا أرقام أو أسعار، والرسالة الخاصة مرة واحدة خلال 7 أيام من التعليق.» |
| Empty | «لا تعليقات هنا بعد.» |
| Toasts | «نُشر الرد تحت التعليق.» · «أُرسلت الرسالة الخاصة.» · «سُجّل الرد العام (تعليق تجربة، لم يُنشر).» · «سُجّلت الرسالة الخاصة (تجربة، لم تُرسل).» · «سُجّل أن التعليق تمت مراجعته.» · «أعيد التعليق إلى «يحتاج مراجعة».» · «أصبح المعلّق حساب تجربة.» · «لم يعد المعلّق حساب تجربة.» |
| Errors | «لا يُكتب في الرد العام رقم أو سعر أو عملة أو رابط.» · «رُدّ على هذا التعليق علنًا من قبل.» · «أُرسلت الرسالة الخاصة لهذا التعليق من قبل؛ تُرسل مرة واحدة فقط.» · «مضى على التعليق أكثر من 7 أيام؛ لا تسمح ميتا برسالة خاصة بعدها.» · «هذا رد داخل سلسلة تعليقات؛ يُرد على التعليق الأصلي فقط.» · «لا تعمل التعليقات قبل اعتماد نصوص الردود العامة.» · «شغّل «التعليقات» أولًا لهذا الحساب.» · «رفضت ميتا الإرسال: الصلاحية غير ممنوحة للتطبيق بعد.» · «رفضت ميتا الإرسال: مفتاح الصفحة غير صالح.» · «رفضت ميتا الإرسال مؤقتًا لكثرة الطلبات؛ حاول بعد دقائق.» · «خدمة ميتا لا تستجيب الآن؛ حاول بعد دقائق.» · «لم تصل إجابة من ميتا في الوقت المحدد.» · «مفتاح الصفحة غير مضبوط على الخادم.» · «لا يوجد نص معتمد لهذا النوع من التعليقات.» · S2e: «لم يكتب المساعد إجابة لهذا التعليق.» · «تعذّر على المساعد كتابة الإجابة.» · «بلغت ميزانية المساعد حدها؛ لم تُرسل الرسالة الخاصة.» · «لا تملك صلاحية التعليقات.» |
| «السوشيال» → «التعليقات» | «التعليقات» · «الرسائل الخاصة» · «لم تُعتمد نصوص الردود العامة بعد، فلا يمكن تشغيل «التعليقات». الناقص: N» · «التعليقات متوقفة» / «التعليقات تعمل» / «التعليقات والرسائل الخاصة تعمل» · toasts «شُغّلت التعليقات لهذا الحساب.» / «أُوقفت التعليقات لهذا الحساب.» / «شُغّلت الرسائل الخاصة للمعلّقين.» / «أُوقفت الرسائل الخاصة للمعلّقين.» |
| «السوشيال» → «جمهور كل قناة» (S2e) | «جمهور كل قناة» · ««مثل الوحدة» يتبع الاختيار أعلاه؛ أي اختيار آخر يخص هذه القناة وحدها.» · «مثل الوحدة (…)» · toast «جمهور {القناة}: {الجمهور}» · errors «يغيّر الجمهور مدير النظام فقط.» / «لا تغيير: هذا هو الجمهور الحالي.» / «لم نجد هذه القناة.» / «تعذّر حفظ الجمهور.» |
| «ربط الصفحة وحساب انستجرام» steps | «اشتراك تعليقات فيسبوك» · «اشتراك تعليقات انستجرام» · «ربط تعليقات الصفحة بالتطبيق» · toast «رُبطت الرسائل، لكن اشتراك التعليقات لم يكتمل؛ راجع الخطوات أدناه.» |
| «التقارير» | «المحادثات والمساعد»: «المحادثات حسب القناة: واتساب N · انستجرام N · ماسنجر N» (S2e) · section «التعليقات»: «تعليقات انستجرام وفيسبوك العامة في الفترة: N (انستجرام N · فيسبوك N) — أُرسلت N رسالة خاصة.» · tables «التعليقات حسب النوع» / «ما حدث للتعليقات» |
| The staff alert of a complaint (`hub_staff_alert`, approved template unchanged) | {{1}} «أرمادا ريزيدنس — الفرعان (لم يُحدَّد الفرع بعد)» · {{3}} «تعليق انستجرام» / «تعليق فيسبوك» · {{4}} «تعليق» · {{5}} «شكوى في تعليق على انستجرام» / «شكوى في تعليق على فيسبوك» — S2e, a question the assistant could not answer: «سؤال في تعليق على انستجرام يحتاج الفريق» / «سؤال في تعليق على فيسبوك يحتاج الفريق» |
| The alert of a hand-off with no branch (S2a, any social hand-off) | {{1}} «أرمادا ريزيدنس — الفرعان (لم يُحدَّد الفرع بعد)» |
| Tours | «التعليقات» (inbox) · «الرد على تعليق» · «التعليقات» («إعدادات المساعد») — texts in `admin/src/lib/tours.ts` |

## 11. Every text added in S1–S3 (for Ahmed's review, 26 Nov 2026)

Nothing below was changed by this listing; approved texts are marked so.

| Session | Where | Arabic | English | Status |
|---|---|---|---|---|
| S1 | guest — any channel, «احذف بياناتي» | «وصلنا طلبك لحذف بياناتك، وسنبلغك هنا عند الانتهاء.» | “We've received your request to delete your data; we'll let you know here when it's done.” | Ahmed's |
| S1 | guest — after the deletion (window open) | «تم حذف بيانات محادثاتك معنا.» | “Your conversation data with us has been deleted.” | Ahmed's |
| S1 | guest — Instagram / Messenger, the branch | «في أي فرع تقصد: طريق المطار أم طريق الشفا؟» | “Which branch do you mean: Airport Road or Shafa Road?” | for review |
| S1 | guest — Instagram / Messenger, booking | «ما رقم جوالك الذي نسجّل به الحجز؟» | “What mobile number should we put the booking under?” | for review |
| S1 | guest — a number that cannot be read | «لم نتمكن من قراءة الرقم، اكتبه من فضلك كاملًا مع رمز الدولة.» | “We couldn't read the number; please write it in full with the country code.” | for review |
| S1 | site — /data-deletion/ | title «طلب حذف البيانات»; intro, the two ways, after (`content/site-texts.json → data_deletion`) | the same in English | Ahmed's |
| S1 | staff email | «طلب حذف بيانات — {channel} — AR-HUB-{yyyymmdd}» · «طلب ضيف حذف بيانات محادثاته عبر {channel}.» · «افتح «طلبات حذف البيانات» …» · «فتح طلبات حذف البيانات» | — | for review |
| S1 | «إعدادات المساعد» → «السوشيال» | «انستجرام وماسنجر» · «ربط الصفحة وحساب انستجرام» · steps «الصفحة» / «اشتراك ماسنجر» / «اشتراك انستجرام» / «ربط الصفحة بالتطبيق» / «حفظ القنوات» · «جمهور الردود»: «حسابات التجربة فقط» / «الكل» / «الكل مع وضع الاستعداد» and their notes · «حسابات التجربة» and its note · «حساب تجربة» / «✓ حساب تجربة» · «حساب بلا اسم» · «لم يراسل أحد بعد.» · «طلبات حذف البيانات» · «حذف بيانات المحادثات» · toasts «رُبطت الصفحة وحساب انستجرام بالتطبيق.» / «مفاتيح ميتا ناقصة على الخادم: …» / «لم نجد الصفحة في مفتاح مستخدم النظام.» / «تعذّر الربط؛ راجع الخطوات أدناه.» / «أصبح الحساب حساب تجربة.» / «لم يعد الحساب حساب تجربة.» / «حُذفت بيانات المحادثات وأُبلغ الضيف.» / «حُذفت بيانات المحادثات.» | — | for review |
| S1 | «المحادثات» | the channel chip «واتساب» / «انستجرام» / «ماسنجر» · «انتهت نافذة الرد» · «انتهت نافذة الـ24 ساعة؛ يمكن رد الفريق بوسم Human Agent خلال …» · «حذف بيانات المحادثات» (the guest panel) · «تعذّر الوصول إلى ميتا. حاول بعد قليل.» | — | for review |
| S1c | the staff alert {{3}} of a social guest | «حساب انستجرام» / «حساب ماسنجر» | — | for review |
| S2a | the staff alert {{1}} of a hand-off with no branch | «أرمادا ريزيدنس — الفرعان (لم يُحدَّد الفرع بعد)» | — | for review |
| S2a | knowledge card «مستلزمات الحمام في الغرف» | «تتوفر في جميع الغرف مستلزمات الحمام: شامبو، وبلسم، وجل استحمام، وصابون.» | “All rooms have bathroom amenities: shampoo, conditioner, shower gel and soap.” | Ahmed's |
| S2 | every staff-facing comments label | §10.2 above | — | for review |
| S2 | the public replies (10 pairs) | §10.1 | §10.1 | **Ahmed's, 21 Nov 2026** (in force since S2e) |
| S2e | the private message | the assistant's answer · §5 `complaint` (another language: the assistant's answer in English, no `third_language` — Ahmed, 24 Dec 2026) | the same | approved texts reused |
| S2e | «السوشيال» → «جمهور كل قناة», the new reasons and errors, «المحادثات حسب القناة», the alert {{5}} of a question | §10.2 | — | for review |
| S3 | guest — «السوشيال», the hand-off and booking-request lines (11 social twins) | §4.7 | §4.7 | **Ahmed's final version, 26 Nov 2026** |
| S3 | the staff alert {{1}} of a social hand-off | «أرمادا ريزيدنس — السوشيال» (with « (طريق المطار)» / « (طريق الشفا)» when the guest named a branch) | — | for review |
| S3 | the staff alert {{5}} of a comment for review | «تعليق على انستجرام يحتاج مراجعة» / «تعليق على فيسبوك يحتاج مراجعة» | — | for review |
| S3 | «إعدادات المساعد» → «السوشيال» → «فريق السوشيال» | heading «فريق السوشيال» · note «تصلهم كل تحويلات انستجرام وماسنجر والتعليقات: تنبيه واتساب على رقمهم في «التقارير» وإيميل على بريد الدخول. لا يصل الاستقبال شيء منها؛ طلب الحجز وحده يصل استقبال الفرع الذي اختاره الضيف.» · «تنبيه واتساب وإيميل» / «إيميل فقط: لا رقم له في «التقارير»» · «لا أحد في الفريق: تصل الإيميلات لمدير النظام ولا يصل تنبيه واتساب.» · «تعديل الفريق» · dialog «فريق السوشيال» / «من أعضاء وحدة «السوشيال»، بلا حسابات الاستقبال.» / «(لا رقم في «التقارير»)» / «حفظ الفريق» · toast «حُفظ فريق السوشيال.» · errors «يغيّر فريق السوشيال مدير النظام فقط.» / «اختر عضوًا واحدًا على الأقل.» / «كل عضو يجب أن يكون من فريق وحدة «السوشيال» وليس حساب استقبال.» / «لا تغيير.» | — | for review |
| S3 | «جمهور الردود» → «حسابات التجربة فقط» (its note) | «يرد المساعد على حسابات التجربة وحدها؛ رسائل غيرها وتعليقاتها تُسجَّل فقط: بلا رد ولا تنبيه ولا إيميل، ويرد عليها فريق السوشيال من Meta Business Suite.» | — | for review |
| S3 | «المحادثات» — state and timeline | «تسجيل فقط» · «تسجيل فقط (حساب ليس حساب تجربة)» · «سمح الجمهور برد المساعد» | — | for review |
| S3 | every dashboard request | «تعذّر قراءة جلسة الدخول خلال 10 ثوانٍ، فلم يُرسل الطلب ولم يُحفظ شيء. أعد تحميل الصفحة ثم حاول مرة أخرى.» | — | for review |
| S3 | /policies/ — the section «المراسلة عبر واتساب وانستجرام وماسنجر والتعليقات» (after «عضوية إياب والتسويق») | `content/policies.json → page.sections[messaging]` | the same | **Ahmed's, 26 Nov 2026 — live** |

The toast «لم نجد الصفحة في مفتاح مستخدم النظام.» already reads «لم نجد» in the source and in the live dashboard bundle (read
26 Nov 2026) — no change was needed. Searched again on 26 Nov 2026 after Ahmed's screenshot of 25 Nov 20:35 showing «لم تجد…»:
no «لم تجد الصفحة» in any Edge Function, the dashboard's source, its git history (the toast reads «لم نجد» since its first
commit, e0f4352) or the live bundle; the functions answer the code `hub_meta_page` and the dashboard writes the sentence. Read a third time in S3 (26 Nov 2026, the dashboard bundle deployed at 13:31 UTC): «لم نجد…» — nothing to fix.
