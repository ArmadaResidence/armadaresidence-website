# «صوتك» / "Your Voice" — the anonymous monthly staff evaluation

The General Manager approved the concept (Ahmed, 29 Dec 2026).
Brief: Ahmed, 29 Dec 2026. One day per round: Ahmed, 30 Dec 2026 in chat (§1.1) — it replaces what the brief said about opening
and closing, the daily refresh of the used cards and the scheduled job. The participation of an open round: Ahmed, 1 Jan 2027 (§1.1).
Status of the build: §13.

This file is the design. The rules of §2 bind every later change: no feature, report, script or session may break them.

---

## 1. What it is

- One evaluation («جولة») a calendar month for both branches together, named by its month. Two types: `short` (about 3
  minutes) and `full` (8 to 10 minutes). January, April, July and October are full by default; the type can be changed while
  the round is a draft.
- Each employee draws a printed card at random from a closed box in the branch. It holds a QR and a one-time code. No list of
  who took which card exists anywhere.
- Supervisors are rated by position, never by name. Colleagues are thanked by name and never rated; only the number of thanks
  is kept.
- Management sees scores after the round closes. Written comments open only for the round's comment readers (by default one:
  the owner).

### 1.1 One day (Ahmed, 30 Dec 2026)

- A round has ONE date. It opens at 00:00 and stops at 23:59 Riyadh time on that date, by itself (`opens_at` = 00:00,
  `closes_at` = 00:00 of the next day, exclusive). No automatic day of the month: Ahmed chooses each date. The first round is
  Friday 1 January 2027, «جولة يناير 2027».
- It can be prepared, its cards printed and the round armed («جاهزة») days earlier. A card used before the day: «لم تبدأ الجولة
  بعد. يمكنك المشاركة يوم {date}.» After it: «انتهت الجولة. شكرًا لاهتمامك.»
- The printed card and the notice screen carry the date: «المشاركة يوم {date} فقط، من أي مكان.»
- For an outage only, the system admin can extend the stop time while the round is open: 1 to 24 hours at a time, at most
  48 hours after its day, with a confirmation and an audit entry. A round that has stopped never reopens. When an extension
  runs into another day the notice leaves the «one day» line out rather than say something untrue.
- The number of used cards per branch appears only after the round has stopped. No scheduled job exists.
- **The participation while the round is open** (Ahmed, 1 Jan 2027; until then no number at all was shown before the stop). The
  system admin alone, by pressing «عرض المشاركة», gets the used cards of both branches **together**, out of the cards issued, and for each
  branch only «أقل من 5» or «5 أو أكثر». The number is taken at most once an hour: the first press saves it with its time, and any press
  in the next 60 minutes returns the saved one. Nobody should be able to watch it move while a colleague is holding a phone.
- The hotel section is «الفندق في آخر 30 يومًا», because a round can fall on the first day of a month.
- The first round stops before the closing and results screens exist. Its answers wait, unreadable, until then.

### 1.2 The states of a round

`draft` → `scheduled` («جاهزة»: armed, frozen, before its day) → `running` → `stopped` → `closed` (next session). Only
`draft`, `armed` and `closed` are stored; the rest is read from the clock (`internal.voice_state`), so nothing has to run at
midnight. A scheduled round can go back to a draft; its cards stay valid. A round whose day has begun cannot be edited, its
cards cannot be replaced and — unless it is a test round — it cannot be deleted.

---

## 2. Anonymity rules

1. Never asked for, stored or logged: a name, phone, email, the rater's own department, an IP address or its hash, a user
   agent, a device id, the time of a submission.
2. The staff page uses no cookie, localStorage, sessionStorage or saved draft, and makes no third-party request (no GTM, GA4,
   Clarity, pixels, Turnstile, outside fonts). It has its own document, not `Base.astro`. Referrer policy: no-referrer.
3. The code sits after `#` in the QR's link. The page reads it, removes it from the address bar at once and sends it only in a
   POST body. The database stores only its HMAC-SHA256, keyed from Vault (`voice_card_key`).
4. A submission is one transaction: lock the card, check that it is unused and its round is open, write the answers, set
   `used = true`. Nothing else is written on the card. No answer refers to a card, a submission or another answer.
5. Each answer is its own row with a random uuid: round, target, question, value. No timestamp, sequence, user or audit
   trigger. Rows are inserted in random order (§4.3 says how far this goes).
6. The branch is stored only as the thing being rated (workplace and hotel questions rate the card's branch), never as a fact
   about the rater.
7. While a round is not closed, no role can read a count of answers, an average, an answer or a comment. Two numbers exist, both of
   used cards. **While it is open** (Ahmed, 1 Jan 2027): the sum of both branches, for the system admin alone, taken at most once an
   hour, with no more than «أقل من 5» or «5 أو أكثر» for a branch; the exact number of a branch is never in the answer, and with cards in one
   branch only the sum is left out too, because it would be that number. **After it has stopped**: the used cards per branch
   (§1.1). The audit says who looked at the participation and when, never the number. A card never says at opening that it was
   used: whoever kept a copy of the codes could otherwise watch, card by card, who has taken part (§4.2).
8. Closing (next session) is one irreversible transaction. Answers become counts per round, target, question and option, kept
   only from 5 answers up. Comments move in random order under new random ids; a comment on a target with fewer than 5 raters
   moves to «عام». The incoming rows and the card hashes are deleted. **With fewer than 5 submissions in the round, only the
   participation numbers are kept: the thanks are deleted with everything else** (Ahmed, 30 Dec 2026 in chat, with «انشر»).
   **The one exception to the limit of 5 (Ahmed, 30 Dec 2026 in chat): the thanks, in a round of 5 submissions or more.** There
   the number of thanks per colleague is shown from 1 up. Only the number is ever kept, never who gave it, and the staff page
   says so under the field: «يظهر عدد مرات الشكر فقط، ولا يظهر من شكر.»
9. A figure for both branches together is shown only when each branch has its own figure for that question. Small rounds are
   never pooled.
10. No cross-tabulation and no row-level export, ever. A closed round never reopens.
11. Errors and logs never contain a code, an answer or a comment.
12. The texts claim only what is true (§4.5 — what remains outside our control).

---

## 3. Comments are encrypted for the reader

`src/lib/voice-crypto.ts` (WebCrypto only, used by the staff page and the dashboard alike).

- **Sealing, in the employee's browser.** The text (600 characters at most) is padded to 2,048 bytes, so every comment has the
  same length. A new random AES-256-GCM key per comment encrypts it; that key is wrapped once per reader: ephemeral ECDH P-256
  with the reader's public key → HKDF-SHA256 → AES-256-GCM. The round (and the reader) is bound into both layers, so a
  ciphertext of one round never opens as another's.
- **The server** receives and stores ciphertext and checks only its shape: the fixed length, one wrapped key per frozen
  reader, in their order (`internal.voice_body_ok`). A comment in plain text cannot be stored even by a mistake of the page.
- **The reader's key** (dashboard, «مفتاح التعليقات», `/voice-key`): the reader makes the pair once with a passphrase of at least
  10 characters. The private key is stored only wrapped — PBKDF2-SHA256, 700,000 rounds, AES-256-GCM — and a second time with
  a random recovery code (24 letters, about 119 bits) that is shown once and can be printed. The passphrase, the recovery code
  and the open key exist in the browser's memory only (the fields ask the browser not to offer to save them). Changing the passphrase re-wraps the same key; the recovery code does
  it when the passphrase is forgotten. **Both lost = the comments can never be read; nobody can help.**
- The page's address is `/voice-key`, not `/voice/key`: a reader needs no permission for it and does not see «صوت الموظفين».
- Readers and their public keys are frozen when the round is armed. Only a frozen reader can fetch the ciphertext, after
  closing (`voice_comments_read`: refuses everybody, the system admin included, until then). No session, script or export
  queries comments on production.
- If no reader has a key when a round is armed, it is armed without comments, after a tick in the dashboard: the comment fields
  and the reader line do not appear on the staff page, and the server refuses any comment for that round.

---

## 4. The database

Migration `20261230140000_your_voice.sql`: new objects only, plus the section row `voice` and the system admins' own
permission rows for it. Nothing existing is changed, no job is added. Migration `20270101400000_your_voice_participation.sql`
(applied while a round was open): one new table and one new function, nothing replaced, no row of another table written.

### 4.1 Tables (all in `internal`, never exposed; RLS on with no policy; no grant to any API role)

| table | holds |
|---|---|
| `voice_branches` | its own branch list (not the website's `branches`) |
| `voice_targets` | management (shared), departments (one branch or shared), supervisors (one branch, the position only) |
| `voice_colleagues` | the thanks list, names per branch |
| `voice_settings` | the contact for harassment or danger, per language |
| `voice_readers` | a dashboard account, its display title, the public key and the two wrapped copies of the private key |
| `voice_sections`, `voice_questions`, `voice_scales`, `voice_texts` | the question bank; texts are rows per language, so a language is data |
| `voice_rounds` | the date, month, type, test, status, opening and stop, cards issued per branch, the frozen copy |
| `voice_cards` | the HMAC of a code, the round, the branch, `used` |
| `voice_answers` | id, round, target, question, value |
| `voice_inbox` | id, round, target, question, ciphertext |
| `voice_comments` | the same shape, filled by the closing (next session) |
| `voice_wrong_codes` | hour, number — nothing else about a wrong code; pruned after 90 days |
| `voice_participation` | one row per round: the sum as last taken, its time, and per branch a yes or a no («5 or more»). Never a branch's number, never an earlier value. No foreign key (it would put triggers on the rounds' table): the row of a deleted test round goes with the next look |

A target is stored by its key: `workplace:<branch>`, `hotel:<branch>`, `management`, `department:<uuid>`,
`supervisor:<uuid>`, `colleague:<uuid>`, `general`. The value of a comment question is never an answer.

Arming freezes a full copy of the round's questions, texts, targets, colleagues, contact and readers in the round itself: a
later change of the set-up never changes a round that is ready.

### 4.2 Functions

Anonymous (POST through PostgREST; both `volatile`, so a GET is refused). Each takes the raw body as one unnamed text
(`Content-Type: text/plain`) and reads the JSON itself, so a body that cannot be read is never quoted in a log:

- `voice_open` { p_code } → `state` ok | not_started | ended | wrong | error; with `ok` the frozen round of this card's
  branch. A wrong code always gets the same answer. **A used and an unused card get the same answer, letter for letter.**
- `voice_submit` { p_code, p_answers, p_comments } → ok | used | not_started | ended | wrong | invalid | empty | error. One entry
  the round does not ask (another branch, an unknown question or option, a value twice) refuses the whole submission. The
  whole body is judged before the card's `used` is looked at, so only a valid evaluation (one answer is enough) ever learns
  «used». Whoever kept the codes can still find out about ONE card by voting with it: an unused card is spent by that, so
  nobody can watch a round this way. The price: somebody who draws a card that was used reads so only after answering.

There is no lockout on wrong codes: 12 characters of 31 are about 59 bits, and only an hourly number is kept.

Dashboard (signed-in staff with the section, checked in each function): `voice_setup`, `voice_target_save`,
`voice_colleagues_set`, `voice_contact_set`, `voice_reader_save` / `_remove` (system admin), `voice_rounds`,
`voice_round_save`, `voice_cards_issue`, `voice_round_arm` / `_disarm`, `voice_round_extend` (system admin),
`voice_round_delete`, `voice_participation` (system admin, an open round only); the reader's own `voice_me`, `voice_key_create`, `voice_key_rewrap`, `voice_comments_read`.

`voice_participation` { p_round } → the sum (null when one branch only has cards), the cards issued, whether the sum is under 5, a
yes or a no per branch, and the time it was taken. It reads the cards without locking one and never takes the submissions' lock, so an
evaluation does not wait for it and no card keeps a mark of having been counted.

Audit: targets, readers and rounds by triggers; each look at the participation without any value; the thanks list as a count and the contact as set / not set, never the names or
the text; nothing at all for cards, answers and comments.

### 4.3 Why a submission rewrites the whole round

Postgres marks every row with the transaction that wrote it (`xmin`) and keeps rows in the order they were written (`ctid`).
With plain inserts, whoever can open the database could group the rows of one submission and tie them to its card. So each
submission takes one lock per round, then deletes and re-inserts **every** answer, comment and card of that round in random
order with new ids, in its one transaction: after it all rows carry the same mark. The lock before it is taken on **all**
cards of the round, because a lock leaves its own mark (`xmax`) and the last card used would keep it. A round is about 50 cards and at most
about 4,000 rows; the end-to-end check times a submission into a round of that size (under 1.5 seconds). Autovacuum is set to clear the old versions at once.

### 4.4 Who can see what, and when

| | before it stops | stopped, not closed | closed (next session) |
|---|---|---|---|
| anyone with the section | the state, cards issued | + used cards per branch | counts from 5 up |
| the system admin | the same, and once it is open: the used cards of both branches together, at most once an hour, and under 5 or not per branch | + used cards per branch | counts from 5 up |
| a frozen reader (as a reader) | nothing | nothing | the ciphertext, opened in their browser |
| a holder of the database password | see §4.5 | see §4.5 | the counts; ciphertext |

### 4.5 What is outside these rules, said plainly

- **Whoever can open the database** — the holder of the Supabase account (the SQL editor), or anyone with its password, an access
  token or a connector of a Claude session — can read the answers' rows of a round before it closes. They hold no person, no time and no
  grouping; comments are ciphertext. When the last submission was made can be estimated. The rules above are kept by the functions, not by hiding the
  database from its owner. Somebody who holds it AND deliberately copies the table again and again while the round is open
  could see which rows arrived together and when; the rewriting of §4.3 protects against a look afterwards, not against that.
  The owner's restraint is part of the promise: no session and no script reads these tables on production.
- **The database's own journal** (the write-ahead log) holds every change until it is recycled. The hosting company's operators
  can read it, and so can a holder of the database who asks Postgres for a copy of it before the round (a replication slot):
  each submission with its time. The release looks at `pg_replication_slots`: only Supabase's own may be there.
- **Backups.** Supabase takes one physical backup a day (about 05:56 Riyadh) and keeps 7 days; point-in-time recovery is off
  (`docs/backup-restore.md`). A row deleted at closing therefore stays in backups for up to 7 days. Several daily backups are
  several pictures of the same table: with one day per round, at most one backup is taken while a round is open (about six
  hours after it opens). If one single person has answered by then, that backup holds that person's answers alone.
- **Connection logs.** The hosting companies (GitHub Pages for the page, Supabase for the two calls) keep the IP address, the
  browser and the time of a connection for a limited time, as for every website. They do not hold the code, the answers or
  the comments (bodies are not logged). This is why the page asks for a personal phone on mobile data, away from the hotel's
  devices and network, and why it never says «لا يمكن معرفة…». **Our own Supabase account shows these calls** in its request
  log for a limited time: the time, the address and the phone's model of each submission, never what was in it. It is a live
  count of the people taking part, so nobody opens it on the day of a round, and no session reads it.
- **Whoever issues the cards** can keep the codes and vote with them. Only the box in the branch and the number of cards guard
  against that.
- **Whoever controls the database or the site's code** could serve another public key or another page and read later comments.
  The readers' names stand in the arm dialog, on the round and on every reader's own `/voice-key`, and a new or changed key is
  in «السجل». The wrapped key is only
  as strong as the passphrase.
- **The phone** may keep the whole link in the QR scanner's own history.
- **A comment's own words** can identify its writer; the page says so above every comment field.
- **Few raters.** With 5 raters or fewer in a department, somebody who knows how the others answered can work out the last
  one. The limit of 5 reduces this; it does not remove it.
- **The participation of an open round** can say more than it writes. For a few sums the two states leave one possibility: 0 in all; 5 in all
  with one branch at «5 أو أكثر»; 8 in all with both under 5; 10 in all with both at 5 or more. Close to these sums they narrow it.
  And two looks an hour or more apart give how many cards were used between them: when few people could have answered in that time,
  that points at them. The number says that somebody took part, never what was answered.
- **A single thanks.** In a round of 5 submissions or more the number of thanks is shown from 1 up (rule 8). It names nobody,
  but in a small team somebody may guess who gave it.
- **iPhones** (Safari) do not show the warning before leaving the page; Android and computers do.

---

## 5. The questions

The bank and every text are in the migration (`$json$`); the staff page's fixed texts in `content/your-voice.json`. The Arabic
questions, scales, card, notice and last-screen texts are Ahmed's, word for word (brief, 29–30 Dec 2026;
`your-voice-static-check` holds them). The English texts, the connecting Arabic lines of the build session and the dashboard's
wording are approved by Ahmed, 30 Dec 2026 in chat (§13).

- Scales: `agree` and `quality` 1–5, `freq` never / few / weekly / daily, `choice` with its own options. «لا ينطبق» stores
  nothing. Every answer is optional; at least one is needed to send.
- Short round: the workplace (6, + «رأيت تحسنًا بعد التقييم السابق» from the second round on), the hotel in the last 30 days (6),
  the management and the departments dealt with (one overall score each), the last word (thanks, «ما أول شيء تقترح تغييره؟»).
- Full round: the short one's questions plus cleaning, maintenance and safety, prices and bookings, guest service, the
  restaurant and café, staff and departments, more on the workplace, the general management, the direct supervisor by position,
  and the comments. A question stands once, in the section it belongs to, so the full round has eleven screens.
- «From the second round on» = an earlier real round exists when this one is armed.

---

## 6. The staff page

`/your-voice/` and `/en/your-voice/` (`src/pages/[...lang]/your-voice.astro`, `src/lib/your-voice.ts`,
`src/styles/your-voice.css`). noindex, out of the sitemap, linked from nowhere, not named in robots.txt.

- Its own document with a content policy that allows this site and the Supabase origin only; fonts and logo from this site.
- Screens: the card → the notice → one section per screen with a progress bar and «تخطّي هذا القسم» → the last word → done. Going
  back keeps the answers in memory only; the language switch too; leaving warns (§4.5 on iPhones). Only what is on the screens
  is sent: a department unticked, another supervisor chosen or «لا ينطبق» sends nothing.
- A card used before is told at sending: «هذه البطاقة استُخدمت من قبل.»
- A failed send keeps the answers with «إعادة المحاولة»; if the retry finds the card used: «هذه البطاقة استُخدمت، وغالبًا وصل
  تقييمك في المحاولة السابقة.»
- Under the thanks field: «يظهر عدد مرات الشكر فقط، ولا يظهر من شكر.»
- The footer names the company as the rest of the site does, and follows the language switch.
- An empty supervisor list, colleague list or contact leaves its part out; no reader's key leaves the comments and the reader
  line out.
- Designed for 360 px first; targets of 44 px or more; WCAG AA; keyboard and screen reader; reduced motion.

---

## 7. The dashboard

«صوت الموظفين» (`/voice`, «الإدارة», `admin/src/pages/Voice.tsx`, `lib/voice.ts`), section `voice`: none for everyone, edit for the
system admin. It never opens a comment.

- «الجولات»: new round (date, type, test), number of cards per branch (25 + 25 by default), issue and print, «تجهيز» with the
  list of what is missing and what will therefore not appear, the used cards after the stop, extension, test rounds.
- **«عرض المشاركة»** on the card of an open round, for the system admin alone. Nothing is asked before the press and nothing refreshes by
  itself: «شارك {n} من {total} حتى الساعة {time}.», each branch with «أقل من 5» or «5 أو أكثر», «يتحدث الرقم مرة كل ساعة.», and under 5 in all: «أقل من 5 مشاركات: إذا
  توقفت الجولة الآن فلن تُحفظ أي نتيجة، ويبقى عدد المشاركات فقط.» «السجل» shows «المشاركة في جولة صوتك» · «عرض» with who and when.
- «الإعداد»: departments, supervisor positions, colleagues (paste, one name per line; never kept as a draft in the browser), the
  contact, the comment readers with their title («مالك المنشأة» by default; the system admin only). The system admin may name any
  account, his own included: the arm dialog and the round therefore show the account behind each title.
- **The cards** (`components/VoiceCards.tsx`): A4 portrait, 10 cards of 85 × 55 mm (2 × 5) with cutting lines, each branch on a new
  sheet, black and white. One small English line in the text half: "Your Voice: take part on Friday, 1 January 2027 only"; a test
  round is marked under the code. The codes come from the server once and live only in the open dialog; closing it loses them. Making
  cards again cancels the earlier ones, and is possible only before the round's day. The QR is drawn in the browser by
  `lib/qr.ts` (no library in the dashboard, checked against the `qrcode` package).
- The reader's key: `/voice-key` (`pages/VoiceKey.tsx`), from the account menu on every device; a reader without any other
  permission lands on it.

---

## 8. Not built (next session, after 2 Jan 2027)

Closing (rule 8), scores and trends (rules 9, 10), the comment reading screen, the monthly action with the «قلتم وفعلنا» poster,
the 12-month deletion of comments, copying last month's round, editing questions in the dashboard, a guided tour. Today's
database is ready for all of it: `voice_comments`, the status `closed`, the frozen copy of each round, texts per language. The
closing also deletes the round's row of `voice_participation`.

The thanks: per colleague from 1 up in a round of 5 submissions or more; in a smaller round they are deleted (rule 8).

Seen in the live test of 31 Dec 2026, to correct with the next change of the staff page: «تخطّي هذا القسم» leaves the page after
the first answer of a section and everything below moves up by one line, so a quick second tap can miss its option. No answer is
lost or changed by it, and the count before sending is right.

---

## 9. Release rules of this build

- Exception (Ahmed, 30 Dec 2026): «no release until 2 Jan 2027 01:00» is lifted for this one release, on conditions: the
  migration only adds new objects plus the `voice` section row; no existing table, function, policy or job changes; no Guest
  Hub or booking function is released.
- Window: 31 Dec 2026, 01:00 to 06:00 Riyadh, only after his «انشر». Not finished and healthy by 06:00 → undone.
- Order: the migration first, then the site and the dashboard (CLAUDE.md §12).

## 10. The first round, step by step (Ahmed)

1. «صوت الموظفين» → «الإعداد»: the supervisor positions, the colleagues, the contact; the owner as a comment reader.
2. The owner signs in → «مفتاح التعليقات» → the passphrase → prints the recovery code and keeps it.
3. «الجولات» → a new round, 1 January 2027, full → the cards → print → cut → fold → the box in each branch.
4. «تجهيز». From midnight the cards work; at midnight of the next day they stop.

---

## 11. The checks

| what | where |
|---|---|
| the schema and every function: no link or time on an answer, one mark on all rows, states, refusals for anon / no permission / view / edit / reader / system admin, readers, test rounds, audit; the participation: each role, the hour, the states per branch, no number of a branch | `supabase/tests/your_voice.sql` (CI, local database) |
| end to end through the API and the built page: two submissions at once, the encryption round trip, the logs of every container searched for a code, an answer or a comment; twelve presses on the participation at once, an evaluation that does not wait for one | `scripts/your-voice-local.mjs` (CI job `voice`) |
| the migration only adds; the undo leaves the schema, grants, sections, permissions, settings, vault and jobs identical | `scripts/your-voice-undo-check.sh` (CI job `voice`) |
| the participation's migration on a database with an open round: no line of the schema and no row (its hidden marks included) changes; the same after its own undo | `scripts/your-voice-undo-check.sh part-before` (CI job `voice`) |
| the printed sheet read back from its PDF: pages, sizes, a new sheet per branch, every QR against its code | `scripts/your-voice-sheet-check.py` (CI job `voice`) |
| the staff page: Chromium + WebKit, 360 / 390 / 1280, both languages, both types | `scripts/your-voice-check.mjs` (browser shard `forms`) |
| the dashboard: rounds, cards, arming, set-up, the reader's key, a phone | `scripts/admin-voice-check.mjs` (CI static) |
| encryption, the QR encoder, Ahmed's texts, what the page and the migration may not contain | `scripts/your-voice-static-check.mjs` (FAST_CHECKS) |

Only invented data; never a real card, name or answer in a file, log or screenshot (the repository is public).

## 12. Undo

`docs/your-voice/undo.sql` removes every object of the migration, the section and its permission rows (it deletes any round and
answer — before a real round only). As a release: revert the merge commit on main (the page, the dashboard page), deploy, then
the undo file as a new migration. After a real round has begun it is not used: the page can be taken away by a revert, the
answers stay for the closing. **A real round has run since 1 Jan 2027: `undo.sql` is never run on production again.**

`docs/your-voice/undo-participation.sql` removes the participation alone (its function and its table; it replaced no function). It
touches no round, card, answer or comment and can be run while a round is open.

## 13. Status

**Released 31 Dec 2026** (approved by Ahmed, 30 Dec 2026 in chat; DECISIONS.md 2026-12-31): the migration at 03:32 Riyadh, the
site at 03:46 (merge `5d1638b8`), the dashboard at 03:48, one marked test round opened, used, refused at a second sending and
deleted by 04:00. Left on production: no round, no card, no comment reader. Next: Ahmed's setup and the first round (§10); the
closing (§8) in a session of its own after 2 Jan 2027, with its own independent review.

**The participation of an open round** (Ahmed's decision and texts, 1 Jan 2027, in his brief): released the same evening, while the
first round was open (DECISIONS.md 2027-01-01). The session's own dashboard wording is approved by Ahmed, 1 Jan 2027 in chat: «ولا تعرض
اللوحة أي نتيجة أثناءها» in place of «أي نتيجة أو عدد», the refusal «الجولة ليست مفتوحة الآن؛ حدّث الصفحة.», and «المشاركة في جولة صوتك» · «عرض» in «السجل».

**Texts, approved by Ahmed, 30 Dec 2026 in chat:** the English texts with his changes («محايد» "Neutral", «ممتاز» "Excellent", "My
workload and shifts are reasonable", "Value for money for the guest", "Room price: value for money for the guest", "Different
prices on other booking sites", "Only {readers} can open the comments.", a reader's default English title "the hotel owner"); the
two sentences about the thanks and the limit of 5 in both languages (his wording); the card's English line; the Arabic
connecting lines of the page and the dashboard's wording as written.
