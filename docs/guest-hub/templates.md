# templates.md — Guest Hub WhatsApp templates (step 2)

**Approved by Ahmed — 13 Nov 2026** [مقرر — 13 نوفمبر 2026]. Repository path after approval: `docs/guest-hub/templates.md`. Companion of `GUEST-HUB-SPEC.md` §6.4 and §12.

Rules applied: a new template name, never an edit of an approved one [مقرر]; Modern Standard Arabic, the guest addressed in the singular; no emoji; no price, date or fact in the template; a body never starts or ends with a variable; button titles ≤ 20 characters and never an opt-out word.

The hub needed **one** new template in v1 (`hub_reply_ready`). Since 15 Nov 2026 (Ahmed — DECISIONS.md 2026-11-15 «Guest Hub H6c») staff alerts and the daily report DO go by WhatsApp: `hub_staff_alert` (§4) and `hub_daily_report` (§5), and `stay_checkout_check` (§6) waits for H9 — all three approved by Meta. This replaces «staff alerts never go by WhatsApp» (12 Nov 2026).

---

## 1. `hub_reply_ready` — submit now

| Field | Value |
|---|---|
| Name | `hub_reply_ready` |
| Category requested | UTILITY — it follows up a request the guest started; no promotional content, no link |
| Languages | `ar`, `en` |
| Numbers | Airport Road `+966 53 662 2277` (WABA `3187536471439127`) and Shafa Road `+966 53 666 3030` (WABA `329667206894245`) now; the lobby café `+966 53 379 8590` after it is connected; the rooftop restaurant at its opening |
| Header | none |
| Footer | none |
| Variables | `{{1}}` the unit's name, filled by the same function that fills the branch name in the booking templates |
| Button | one QUICK_REPLY |

**Body — Arabic**

```
مرحبًا، لدى فريق {{1}} رد على رسالتك الأخيرة.
اضغط «متابعة المحادثة» أو اكتب لنا هنا لنكمل معك.
```

Sample for `{{1}}`: `أرمادا ريزيدنس طريق المطار`

Button: `متابعة المحادثة`

**Body — English**

```
Hello, the {{1}} team has a reply to your last message.
Tap “Continue the chat” or write to us here, and we’ll carry on with you.
```

Sample for `{{1}}`: `Armada Residence Airport Road`

Button: `Continue the chat`

**How the hub uses it**

- Only from the inbox, by a staff member, when the guest's 24-hour window has closed. The assistant never sends it (it never writes after the window closes).
- The staff member writes the real answer first; `hub_reply_ready` goes now, and the held answer goes by itself the moment the guest replies or taps the button (spec §5.2).
- The opt-out from offers does not block it: it is a service message, like the booking templates. A blocked number never receives it.
- Counts toward the shared sending limit (2,000 unique users in any rolling 24 h) and costs a utility message (about 0.05 SAR [يُؤكَّد with the first invoice]).
- Logged in `hub_messages` (kind `template`), status read back from YCloud per number into `hub_templates` before first use.

**Submitted and APPROVED 13 Nov 2026**: ar + en on both branch accounts, UTILITY, no header or footer, one quick reply — all four approved by Meta (Ahmed, 13 Nov 2026). The quick-reply limit for templates is 25 characters. **How it was submitted (Claude in Chrome session C1 + C2, Part D):** both languages on each branch number in YCloud; then read the status back. If Meta files it as MARKETING, it is not used until Ahmed decides (a marketing template may only go to consented guests).

---

## 2. Later templates — not submitted now

| Name | When it is drafted | Note |
|---|---|---|
| `hub_quote_followup` | when v2 is planned | MARKETING, consented guests only, with the «إلغاء الاشتراك» quick reply like the «إياب» templates |
| `hub_payment_link` | when Tap is enabled | UTILITY |
| templates for the rooftop restaurant | before its opening | `hub_reply_ready` on its number; table booking only if decided then |

## 3. Existing templates the hub uses unchanged

`booking_confirmed_v2`, `booking_request_received` (after a booking made in the chat, as for site bookings [مقرر — 12 نوفمبر 2026]), `booking_cancelled_v2` (+ the v1 fallback), `arrival_reminder`, `stay_review`, `eyab_welcome`, `eyab_offer`. `booking_confirmed` (v1, with the old cancellation footer) is never sent.

**`stay_review` from H9 (16 Nov 2026):** two flows, never both for one stay. (1) The site's own (since 9 Nov 2026): `wa_review_tick` at 10:00 Riyadh for every booking of this system that left yesterday (website, «مساعد واتساب», staff), the branch's `wa_stay_review` switch. (2) «قائمة المغادرين»: 19:00 the same day after «سأغادر في موعدي», else 10:00 the next day — never after «أرغب في التمديد» or reception's «تمديد»; its switch «طلبات التقييم من قائمة المغادرين» per branch (OFF). The list gives way to a site booking of the same phone and branch leaving that day, and the site's tick skips a phone the list already sent its review in 36 hours (one lock). Never to an opted-out or blocked number. {{1}} the first name (the list's «العميل», first word), {{2}} the branch, {{3}} its Google review link — the same builder as the site's.

---

## 4. `hub_staff_alert` — approved by Meta (Ahmed, 14 Nov 2026)

### hub_staff_alert

| Field | Value |
|---|---|
| Name | `hub_staff_alert` |
| Category | UTILITY |
| Languages | `ar` |
| Numbers | both branch numbers (each branch alerts from its own number) |
| Variables | `{{1}}` the branch name (`branchName()`, as the booking templates) · `{{2}}` the guest's booking name if known, else the WhatsApp profile name · `{{3}}` the guest's phone · `{{4}}` the booking ref or room the guest gave, else «غير معروف» · `{{5}}` one line of what is needed, written by the model (prompts.md §8, ≤ 120 characters, nothing invented) — each one line, no newline |
| Button | URL `https://admin.armadaresidence.com/?hub_c={{1}}` — the button's own `{{1}}` is the hand-off's token |

**Body — Arabic**

```
طلب جديد يحتاج رد الاستقبال في {{1}}.
الضيف: {{2}} — {{3}}
الحجز أو الغرفة: {{4}}
المطلوب: {{5}}
يرجى الرد من جوال الفرع أو من لوحة المحادثات.
```

Button: «فتح المحادثة» → `https://admin.armadaresidence.com/?hub_c={{1}}`

**How the hub uses it** (DECISIONS.md 2026-11-15 «Guest Hub H6c»): on every new hand-off, from the branch's own number, to every active slot of «الفريق والتقارير» whose days and hours cover now (Riyadh); nobody on shift → the branch's «مدير الاستقبال» slot(s); no slot → the email only. One alert per waiting hand-off; a new hand-off after a staff reply alerts again. Escalation after the branch's minutes unopened and unanswered → the managers not yet alerted. Before its first use (and again after 24 hours) the status and body are read back from YCloud into `hub_templates` — a body that differs from this one, or a status other than APPROVED, stops the send. Counts toward the shared sending limit and the WhatsApp cost lines.

## 5. `hub_daily_report` — approved by Meta (Ahmed, 14 Nov 2026)

### hub_daily_report

| Field | Value |
|---|---|
| Name | `hub_daily_report` |
| Category | UTILITY |
| Languages | `ar` |
| Numbers | both branch numbers (sent from the Airport Road number) |
| Variables | `{{1}}` the date (DD/MM/YYYY) · `{{2}}`–`{{6}}`, `{{8}}`, `{{9}}` «المطار X · الشفا Y» · `{{7}}` «خروج X · تمديد Y · لم يرد Z», or «لم يُفعَّل بعد» until H9 · `{{10}}` (H7b, 15 Nov 2026) the facts learned that day as ONE line — «3: 1) … · 2) … · 3) … · يحتاج قرارك: 1», each fact about 60 characters, the whole ≤ 300, longer → «3 — التفاصيل في اللوحة», nothing → «لا يوجد», dashboard cards «· من اللوحة: K»; the numbers are what «امسح N» removes · `{{11}}` the faults as a short line, or «لا يوجد». Never money, never a newline. |
| Button | URL `https://admin.armadaresidence.com/?hub_r={{1}}` — the button's own `{{1}}` is the day (YYYY-MM-DD) |

**Body — Arabic**

```
تقرير مركز الضيوف ليوم {{1}}:
المحادثات: {{2}}
رد عليها المساعد: {{3}}
حُوّلت للفريق: {{4}}
متوسط رد الفريق على التحويل: {{5}}
حجوزات من المحادثة: {{6}}
الخروج أو التمديد: {{7}}
طلبات التقييم المرسلة: {{8}}
أسئلة لم يعرف إجابتها: {{9}}
بطاقات معرفة جديدة: {{10}}
أعطال: {{11}}
التفاصيل الكاملة في لوحة التحكم.
```

Button: «فتح التقرير» → `https://admin.armadaresidence.com/?hub_r={{1}}`

## 6. `stay_checkout_check` — approved by Meta (Ahmed, 14 Nov 2026); used from H9

### stay_checkout_check

| Field | Value |
|---|---|
| Name | `stay_checkout_check` |
| Category | UTILITY |
| Languages | `ar`, `en` |
| Numbers | both branch numbers |
| Variables | `{{1}}` the branch name · `{{2}}` the check-out time |
| Buttons | two quick replies |

**Body — Arabic**

```
مرحبًا، نذكّرك بأن موعد المغادرة من {{1}} اليوم حتى الساعة {{2}}.
هل ستغادر في موعدك، أم ترغب في تمديد إقامتك؟
```

Buttons: «سأغادر في موعدي» · «أرغب في التمديد»

**Body — English**

```
Hello, a reminder that check-out from {{1}} is today by {{2}}.
Will you be leaving as planned, or would you like to extend your stay?
```

Buttons: “Leaving as planned” · “Extend my stay”

**How the hub uses it (H9, 16 Nov 2026 — DECISIONS.md 2026-11-16 «Guest Hub H9»; the morning list since H9 fix 1 the same day):** from «قائمة المغادرين» (the MORNING Nazeel upload of today, by 07:00), at 09:30 Riyadh on the departure day — a list uploaded after 09:30 and before 11:00 sends within 5 minutes, none from 11:00 —, from the branch's own number, Arabic for Saudi and Arab country codes and English for the others; {{1}} = `branchName()` (the booking templates' function), {{2}} = the check-out time of `content/policies.json` (`check_out_ar` / `check_out_en` → «12:00 ظهرًا» / "12:00 noon", read from the file); the two quick replies carry the payloads `hubo:leave:<row>` and `hubo:extend:<row>` (routed by id before the opt-out matcher; a reply without a payload by its title). Before its first use, and again after 24 hours, its status and body (in that language) are read back from YCloud — a body that differs from this one or a status other than APPROVED stops the send. Never to a blocked number; the offers opt-out does not stop it (a service message); once per stay; a check not sent by 11:00 is skipped. Its switch «رسالة الخروج أو التمديد» per branch is the system admin's (OFF until he turns it on). Counts toward the shared sending limit (priority 2).

The flow (DECISIONS.md 2026-11-14 «Departures (for H9)»): sent 09:30 on the departure day; «سأغادر في موعدي» → «شكرًا لك على إقامتك معنا، ونتمنى لك طريقًا آمنًا.» then `stay_review` at 19:00; «أرغب في التمديد» → «يسعدنا ذلك. سيكمل معك فريق الاستقبال في هذه المحادثة لإتمام التمديد.», a hand-off tagged «تمديد», no review; no answer → `stay_review` at 10:00 the next day, unless the same booking number appears in the next morning's upload (an extension; the review waits until 11:00 for that list) or reception marks «تمديد».

## 7. `hub_upload_reminder` — submitted to Meta by Ahmed (16 Nov 2026); used only once approved (H9 fix 1)

### hub_upload_reminder

| Field | Value |
|---|---|
| Name | `hub_upload_reminder` |
| Category | UTILITY |
| Languages | `ar` |
| Numbers | both branch numbers |
| Variables | `{{1}}` the staff member's first name (from the slot) · `{{2}}` the branch name (short: «طريق المطار» / «طريق الشفا») |
| Button | URL «رفع القائمة» → `https://admin.armadaresidence.com/?hub_d={{1}}` (the branch code: `airport-road` / `shafa-road`) |

**Body — Arabic** (Ahmed's wording)

```
صباح الخير {{1}} ☀️
تذكير لطيف: نحتاج قائمة مغادرين اليوم لفرع {{2}} من نزيل، حتى تصل رسائل الخروج للضيوف في موعدها الساعة 9:30.
ارفعها من الزر بالأسفل، وشكرًا لك.
```

**How the hub uses it (H9 fix 1, 16 Nov 2026 — DECISIONS.md 2026-11-16 «Guest Hub H9 fix 1»):** each morning, when a branch in use has no «قائمة المغادرين» for today: 07:00 and 08:00 → the branch's staff slots on shift (nobody on shift → its «مدير الاستقبال» slots), 08:30 → the «مدير الاستقبال» slots (plus «التنبيهات» and the daily report's fault line). Inside the staff member's 24-hour window with that branch number the reminder is a free-form line written by the model in the colleague tone (prompts.md §9.3 — a different line each day, the link `?hub_d=<branch>`); outside it, this template — only once `hub_templates` shows it APPROVED with this body (the automatic refresh; read again before a send when missing, not approved, different or a day old); otherwise nothing is sent and the reason is recorded (the page «قائمة المغادرين» shows today's reminders). Never after the upload or after 11:00. After the upload, a short thank-you in the colleague tone to whoever was reminded — inside the window only, never this template. Counts toward the shared sending limit (staff sends). `?hub_d=<branch>` opens «قائمة المغادرين» on that branch.

## 8. `request_follow_up` and `payment_received` — approved by Meta (30 Nov 2026); the conversation's template picker (Ahmed, 1 Dec 2026)

Two UTILITY templates Ahmed submitted himself, approved by Meta on 30 Nov 2026 in Arabic and English on both branch numbers. Their bodies below are as read from YCloud on 1 Dec 2026 (GET only — never edited or resubmitted from here; a change is a new name). Sent by staff from «المحادثات» → «إرسال قالب» (any time, inside or after the 24-hour window): `{{1}}` is prefilled with the guest's first name (the name given when booking, else the WhatsApp profile name), the language follows the guest's (switchable only to a language approved on that number), staff fill the rest and read the preview of what the guest receives before «إرسال القالب». Same permissions, logging and failure handling as `hub_reply_ready` (`public.hub_send_template`, hub-admin `send_template`; a stored body different from this one is never sent).

### request_follow_up

| Field | Value |
|---|---|
| Name | `request_follow_up` |
| Category | UTILITY |
| Languages | `ar`, `en` |
| Numbers | both branch numbers |
| Variables | `{{1}}` the guest's first name · `{{2}}` what the request was about (free text typed by staff, 2–120 characters) |

**Body — Arabic**

```
مرحبًا {{1}}،
نعتذر عن تأخرنا في الرد على طلبك بخصوص {{2}}. يسعدنا إكماله معك الآن، ويكفي الرد على هذه الرسالة ليتابع معك فريق الاستقبال مباشرة.
```

**Body — English**

```
Hello {{1}},
We apologize for the delay in replying to your request regarding {{2}}. We would be glad to complete it now. Simply reply to this message and our reception team will follow up with you directly.
```

### payment_received

| Field | Value |
|---|---|
| Name | `payment_received` |
| Category | UTILITY |
| Languages | `ar`, `en` |
| Numbers | both branch numbers |
| Variables | `{{1}}` the guest's first name · `{{2}}` the amount in SAR (digits only, no separators or decimals) · `{{3}}` the booking ref or the contract number |
| Before sending | «تم التحقق من وصول التحويل» must be ticked (recorded on the message with the staff member) |

**Body — Arabic**

```
مرحبًا {{1}}،
نؤكد استلام مبلغ {{2}} ريال لحجزك رقم {{3}}.
شكرًا لاختيارك أرمادا ريزيدنس.
```

**Body — English**

```
Hello {{1}},
We confirm receipt of SAR {{2}} for your booking no. {{3}}.
Thank you for choosing Armada Residence.
```
