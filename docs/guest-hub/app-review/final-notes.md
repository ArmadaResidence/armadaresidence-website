# Meta App Review — final notes, videos and timestamps (S4, 3 Dec 2026 — prepared only, nothing submitted)

App «Armada Guest Hub» (App ID `2403025080470166`), **Live since 26 Nov 2026 22:24** (Standard Access). Nothing has been
submitted to App Review. This file supersedes §4 of `review-items.md` for the texts pasted into Meta's form; `review-items.md`
keeps the reasoning and the sources. The paste-ready Claude in Chrome prompt is `submission-prompt.md`.

## 1. The three videos (outside the repository — never committed)

Recorded by Ahmed on his phone (silent), edited on 3 Dec 2026: waiting time cut, English captions burned in on a dark band
above the screen (white text, step counter), no audio, H.264 High, 1080 px wide, 30 fps, `+faststart`. The files live only in
`F:\Armada App Review\final\` (the repository is public). The edit script and the frame checks are in
`F:\Armada App Review\work\` (`build.py`, `*.timestamps.json`).

| # | File | Length | Source recordings | Shows |
|---|---|---|---|---|
| 1 | `Armada-AppReview-1-Messages.mp4` | 2:29 | `video1.mp4` (7:39) | Instagram DM and Messenger replies, hand-off to staff, a staff reply from our inbox, data deletion |
| 2 | `Armada-AppReview-2-Connect-HumanAgent.mp4` | 0:51 | `video2.mp4` (2:39) | «ربط الصفحة وحساب انستجرام» with every step ✓; a staff reply after 24 h with the HUMAN_AGENT tag, refused by Meta |
| 3 | `Armada-AppReview-3-Comments.mp4` | 1:33 | `video3-facebook.mp4` (8:59) + `video3-instagram.mp4` (2:42) | the comment switches; Facebook comment + approved public reply; spam for review; Instagram price comment → private reply + public reply; the staff view |

Sizes and the Meta upload limit: Meta's screen-recording guide (read 3 Dec 2026) states **no file size, length or format
limit**; it asks for 1080 or better, a screen width ≤ 1440 (ours is a phone screen, 1080 px after scaling), no audio, English
UI or English captions, and only what the reviewer needs to see. Sizes: Video 1 14.0 MB, Video 2 5.1 MB, Video 3 7.5 MB
(1080 × 2676 / 2702 — the phone screen with the caption band above it).

### Privacy — what was cut (no real guest anywhere in the final files)

Every recording was reviewed frame by frame (a frame every 2 seconds, then full-resolution frames around each cut).
Removed:

- **Video 1:** the hotel's Instagram inbox lists «Primary» and «General» (real guests' names, usernames and last messages);
  the Instagram home feed and stories of other accounts; the phone home screen and app switcher; Claude app notifications
  (one carried a B2B client's name); the Messenger home with «People you may know»; Ahmed's WhatsApp chat list (real
  people's names and phone numbers) and the daily-report message; Meta's «Allow Meta to use business activities» prompt; a
  third party's portfolio website; the browser's start page; the dashboard sign-in (Google Password Manager with two email
  addresses, the email typed in); the dashboard conversation list (two real guests' names and a message); a dashboard load
  error. The test guest's mobile number at the top of the Messenger booking summary is never on screen (the segment starts
  after it scrolled away).
- **Video 2:** nothing personal; waiting time and the menu cut.
- **Video 3 (Facebook):** the first Instagram comment that got no reply (private replies were off, 3:50 of waiting); the
  Instagram search list, Explore grid and «Discover people» (real accounts); the phone control centre; a WhatsApp/contacts
  app switcher; an Instagram notification **with a real person's username and message**; the dashboard overview (revenue and
  occupancy figures); the home screen. The earlier test card in «تعليقات تحتاج مراجعة» (the comment above) is **blurred**.
- **Video 3 (Instagram):** the account grid and profile page, two app notifications (Nusuk, a prayer-time app), the
  home screen, the Chrome «Translate page?» banner moments, the loading screens.

What stays: only Ahmed's own test accounts (Instagram `ahmedmohamedhelmy1`, Facebook / Messenger «Ahmed Mohamed Helmy»),
the hotel's own Page and Instagram account, and our dashboard screens showing those test conversations. The dashboard's
aggregate counters (432 / 52 / 1102 …) are counts only, no names.

## 2. Timestamp tables (final files)

### Video 1 — `Armada-AppReview-1-Messages.mp4` (2:29)

| Step | From–to | What the caption says |
|---|---|---|
| 1 | 0:00–0:11 | Instagram DM to @armadar25 (hotel view): a test guest asks «Is there free parking?»; our app replies within seconds |
| 2 | 0:11–0:29 | The guest asks to book at Airport Road, 10–12 December, for 2 people; our app reads the dates and asks about breakfast |
| 3 | 0:29–0:43 | «Without breakfast» → our app hands the booking to the hotel team |
| 4 | 0:43–0:51 | Messenger (our Page's inbox in Meta Business Suite): our app's booking summary — room, dates, total for those dates |
| 5 | 0:51–0:59 | The guest writes on Messenger «I want to talk to an employee» |
| 6 | 0:59–1:06 | Our app replies that a team member will continue in this chat |
| 7 | 1:06–1:13 | Our staff receive an internal alert |
| 8 | 1:13–1:24 | Our staff inbox: the Messenger conversation, **no guest name** (Business Asset User Profile Access not approved) |
| 9–10 | 1:24–1:36 | A staff member writes and sends a reply in our inbox |
| 11 | 1:36–1:44 | The staff reply arrives in the guest's Messenger conversation |
| 12 | 1:44–1:56 | «Delete my data» on Instagram → our app acknowledges |
| 13 | 1:56–2:02 | Our admin receives an email about the request |
| 14 | 2:02–2:10 | Admin settings: test accounts (the Messenger one «account without a name») and the deletion requests |
| 15 | 2:10–2:22 | The admin deletes the conversation data and the guest is informed |
| 16 | 2:22–2:29 | The guest sees «Your conversation data with us has been deleted» |

**Not in the video:** the room cards with prices on Instagram (that day the Instagram booking request was handed to the
team; on Messenger the booking summary shows the price for the dates).

### Video 2 — `Armada-AppReview-2-Connect-HumanAgent.mp4` (0:51)

| Step | From–to | What the caption says |
|---|---|---|
| 1 | 0:00–0:07 | The admin presses «Connect the Page and the Instagram account» (our own Page and @armadar25 only) |
| 2 | 0:07–0:16 | Every step ✓: Page listed (pages_show_list); app and Page subscribed to messaging and comment webhooks (pages_manage_metadata) |
| 3 | 0:16–0:25 | Staff inbox: a Messenger test conversation whose last guest message is 3 days old; the inbox offers a Human Agent reply |
| 4 | 0:25–0:31 | A staff member writes a personal reply |
| 5 | 0:31–0:43 | Sent with the HUMAN_AGENT tag; **Meta refuses it** («Could not send — the reply window has ended») — the feature is not approved yet |
| 6 | 0:43–0:51 | Our Human Agent option (on for the test, switched off again) |

### Video 3 — `Armada-AppReview-3-Comments.mp4` (1:33)

| Step | From–to | What the caption says |
|---|---|---|
| 1 | 0:00–0:10 | Admin settings: per-account switches for comment replies and private replies |
| 2 | 0:10–0:15 | Facebook Page post: a test account comments «Follow me» (spam-like) |
| 3 | 0:15–0:26 | The same account comments «The place is wonderful» |
| 4 | 0:26–0:35 | Our app posts the approved public reply «Thank you for your kind words» |
| 5 | 0:35–0:48 | Staff view: the post, the comment, our public reply, state «Replied» |
| 6 | 0:48–0:55 | «Needs review»: «Follow me» waits for staff; nothing hidden or deleted automatically (earlier test card blurred) |
| 7 | 0:55–1:06 | Instagram: a test account asks «How much is the room?» under our post |
| 8 | 1:06–1:12 | Our app sends ONE private reply to the commenter |
| 9 | 1:12–1:19 | The private reply, linked to the comment (that day: handed to the team; prices only for the guest's dates) |
| 10 | 1:19–1:26 | One short public reply, never a price |
| 11 | 1:26–1:33 | Staff view: the Instagram thread with our public reply; 1 comment handed to the team |

**Not in the video:** a comment on an **ad** (no ad was running).

## 3. Item → video

| Item | Upload | Where in the video |
|---|---|---|
| pages_messaging | Video 1 | 0:43–0:51, 0:51–1:06, 1:24–1:44 (also Video 2 0:16–0:43) |
| instagram_manage_messages | Video 1 | 0:00–0:43, 1:44–2:29 |
| instagram_basic | Video 1 | 0:00–0:11 (the account @armadar25); Video 2 0:00–0:16 lists it |
| pages_manage_metadata | Video 2 | 0:00–0:16 |
| pages_show_list | Video 2 | 0:00–0:16 |
| pages_read_engagement | Video 3 | 0:35–0:48, 1:26–1:33 (the post picture and link next to each comment) |
| instagram_manage_comments | Video 3 | 0:00–0:10, 0:55–1:33 |
| pages_manage_engagement | Video 3 | 0:10–0:35 |
| pages_read_user_content | Video 3 | 0:35–0:55 |
| Human Agent | Video 2 | 0:16–0:51 |
| Business Asset User Profile Access | Video 1 | 1:13–1:24, 2:02–2:10 |

## 4. The texts for Meta's form (English, one per item — Meta: «Do not copy and paste»)

**App-level notes (the general notes / «App verification details» field, if the form has one):**

> Armada Residence is a hotel group in Taif, Saudi Arabia (two properties). This app connects ONLY our own Facebook Page
> «Armada Residence» and our own Instagram professional account @armadar25 (business portfolio «Armada Residence»,
> verified) to our internal guest-messaging tool. Guests write to us first; we answer questions about the hotel, take
> booking requests and hand complex requests to our staff. There is no consumer login: the app uses our own business's
> system user. The staff dashboard is an internal tool with two-step sign-in, shown in the recordings. The app's interface
> is in Arabic; every recording has English captions at each step. Until Advanced Access is approved our system answers only
> our own test accounts; messages and comments from other accounts are received and stored but not answered, so the
> recordings show the full flow with our test accounts. Data deletion instructions: https://armadaresidence.com/en/data-deletion/

### pages_messaging — upload Video 1
Use: We use pages_messaging to receive the messages guests send to our own Facebook Page on Messenger and to reply to them:
answers about the hotel from our approved information, a booking summary with the price for the guest's own dates, the
hand-off to our staff, and replies our staff write in our internal inbox. We only reply to a guest who wrote first, inside
the 24-hour window; nothing promotional or bulk is sent.
Reviewer steps: Video 1, 0:43–0:51 our booking summary sent on Messenger; 0:51–1:06 the guest asks for a person and our app
hands the conversation to staff; 1:24–1:44 a staff member replies from our inbox and the reply arrives in Messenger. Video 2,
0:16–0:43 shows a staff reply after 24 hours (Human Agent).

### instagram_manage_messages — upload Video 1
Use: We use instagram_manage_messages to receive the direct messages guests send to our own Instagram professional account
@armadar25 and to answer them in the same conversation: hotel questions (parking, breakfast, location), booking requests for
their dates, the hand-off to our staff, and a guest's request to delete their data. Replies go only to guests who wrote first.
Reviewer steps: Video 1, 0:00–0:11 a guest asks about parking and our app answers; 0:11–0:43 a booking request for 10–12
December, our app asks about breakfast and hands the booking to our team; 1:44–2:29 «Delete my data»: acknowledged, deleted
by our admin, the guest informed.

### instagram_basic — upload Video 1
Use: A dependency of instagram_manage_messages and instagram_manage_comments. We read our own Instagram account's ID and
username (@armadar25) to link it to our system and to show which account each conversation or comment belongs to.
Reviewer steps: Video 1, 0:00–0:11 the conversation in @armadar25's inbox; Video 2, 0:00–0:16 the connected account listed
with its ID and username.

### pages_manage_metadata — upload Video 2
Use: Our admin uses it from our settings screen to subscribe our own Page (and through it our Instagram account) to our app's
webhooks: messages, postbacks, echoes, deliveries, reads, and the Page feed and Instagram comments.
Reviewer steps: Video 2, 0:00–0:07 the admin presses «Connect the Page and the Instagram account»; 0:07–0:16 each
subscription step completes (✓).

### pages_show_list — upload Video 2
Use: A dependency of pages_messaging and pages_manage_metadata: we list the Pages our business's system user manages to find
our own Page and its token; only our Page «Armada Residence» is used.
Reviewer steps: Video 2, 0:00–0:16 the Page is listed and connected.

### pages_read_engagement — upload Video 3
Use: A dependency of instagram_manage_messages and of the comment webhooks. We read our Page's basic information and the
posts guests comment on, so that the post's picture and link are shown to our staff next to each comment.
Reviewer steps: Video 3, 0:35–0:48 and 1:26–1:33 each comment is shown with its post's picture and «Open post».

### instagram_manage_comments — upload Video 3
Use: Guests ask questions in comments under our Instagram posts. We receive new comments on our own account and: answer a
question with ONE private reply plus one short approved public reply that never contains a price (prices only for the
guest's dates, in private); apologise publicly to a complaint and hand it to our staff; thank praise; list spam for staff
review. Nothing is hidden or deleted automatically. Each reply type is switched on per account by our admin.
Reviewer steps: Video 3, 0:00–0:10 the per-account switches; 0:55–1:06 a guest asks «How much is the room?»; 1:06–1:19 our
private reply reaches the guest's inbox, linked to the comment; 1:19–1:26 our public reply, no price; 1:26–1:33 the staff view.

### pages_manage_engagement — upload Video 3
Use: We post one short public reply, from texts our management approved and never with a price, under comments on our own
Page's posts (for example a thank-you to praise), and our staff can reply publicly from our internal tool.
Reviewer steps: Video 3, 0:15–0:26 a guest comments «The place is wonderful»; 0:26–0:35 our approved public reply «Thank you
for your kind words» appears under it.

### pages_read_user_content — upload Video 3
Use: We read the comments guests leave on our own Page's posts so that our system can answer them and our staff can review
them.
Reviewer steps: Video 3, 0:10–0:15 a comment «Follow me»; 0:35–0:48 the comments in our staff view with our reply and
state; 0:48–0:55 the spam-like comment waiting for staff review.

### Human Agent — upload Video 2
Use: Some guest requests cannot be resolved within the 24-hour window: a booking change that reception must check, a lost
item, a complaint. Our staff then reply personally from our internal inbox, outside the 24-hour standard messaging window
and up to 7 days after the guest's last message, with the HUMAN_AGENT tag, on Messenger and Instagram. Our automated replies
never use the tag; it is sent only with a reply a staff member writes, never for promotions.
Reviewer steps: Video 2, 0:16–0:25 a test conversation whose last guest message is 3 days old; the inbox offers a Human Agent
reply; 0:25–0:43 a staff member writes and sends it with the HUMAN_AGENT tag — **until the feature is approved Meta refuses
the send**, as the video shows («Could not send — the reply window has ended»); 0:43–0:51 the option in our settings,
off again until approval.

### Business Asset User Profile Access — upload Video 1
Use: We show the Messenger guest's name (and picture) to our staff in our inbox so that the staff member who takes over a
conversation can greet the guest by name and recognise a returning guest. It is not used for marketing or shared.
Reviewer steps: Video 1, 1:13–1:24 the Messenger conversation in our staff inbox — **today the guest shows without a name**;
2:02–2:10 the same test account listed as «account without a name». The name will show there once the feature is approved.

## 5. What Meta's pages say we still miss (read 3 Dec 2026)

- **ads_read — removed from this submission (Ahmed, 3 Dec 2026 in chat).** Meta's permission page lists its allowed usage
  as ad performance data (dashboards, server-side web events) and our video shows no ad comment, so it was likely to be
  rejected. Consequence: Meta's IG Comment / IG Comment Replies references ask for ads_read (or ads_management) when the
  Page role comes through Business Manager, so comments on our own ads may not reach the app or may not be answerable;
  comments on our posts are not affected. If ad comments are needed later, it is a separate request with its own video.
- **Reviewers' own accounts get no reply:** the «السوشيال» audience is «حسابات التجربة فقط» (S10). Meta says reviewers test
  with their own test accounts; ours will be recorded only. The notes say so and point to the videos. Whether to open the
  audience during the review is Ahmed's decision.
- **One successful API call per permission in the last 30 days:** the request button stays grey until a call is logged
  (logged within 2 days). Messaging, comments and webhooks have run on 30 Nov – 3 Dec 2026; whether Meta logged a call for
  `pages_read_user_content` can only be seen on the App Review page.
- **Login flow in the recording:** Meta asks to record the full login; our app has no Facebook Login for users (system user
  token) — the notes say so.
- **English UI:** our dashboard is Arabic; English captions at each step stand in for it, as Meta allows.

## 6. Description v2 — 3 Dec 2026

Meta's «apps for your own business» page for instagram_manage_messages (read 3 Dec 2026) asks the screencast to show how a
conversation starts, how a message, quick replies / ice breakers / generic templates (if implemented), rich media (a photo)
and a message the sender **unsent** are processed, in this same app; and the description to say automated, custom inbox or
both, how to start a conversation and, if automated, test commands. The form has only a description, a video and a checkbox,
so all of it is here and in the video. These two texts replace the `Use:` paragraphs of §4 for these two permissions (the §4
reviewer-step lines stay, plus the new clip's times once it is joined). True to what runs after S13 (3 Dec 2026):

- **Quick replies and generic templates:** sent (the greeting's quick replies, the branch and date choices; the room cards
  as generic templates with a postback button). **Ice breakers:** not set up — not mentioned.
- **A photo:** stored in the private bucket and shown to staff in «المحادثات»; «الصور» is OFF on «السوشيال», so the
  assistant does not read it — the guest gets copy.md's media notice and the conversation goes to staff. No photo had
  reached the social channels before 3 Dec 2026, so this path has not yet run live; the new clip is its first live run.
- **An unsent message:** Instagram sends `message.is_deleted` → erased (S13), the placeholder «سحب الضيف هذه الرسالة».
  Messenger sends no unsend event (its webhook events list none, read 3 Dec 2026).
- **Other accounts:** «السوشيال» audience «حسابات التجربة فقط» (S10) — recorded only, no reply. In the last 14 days no
  message from an account outside the test accounts reached us (the app is unpublished; Meta delivers only role accounts).

Both under 1,000 characters (994 and 965). No phone number, price, guest data or key. **Approved by Ahmed, 3 Dec 2026 in chat, with three edits:** «Do you have parking?» for «Is parking free?»; the booking dates 15 to 17 January 2027 (the review may take two weeks); and his last sentence on role accounts and test accounts (wording trimmed to stay under 1,000, no fact removed).

### instagram_manage_messages — description v2 (994 characters)

```text
Armada Guest Hub is both an automated assistant and a custom inbox for Armada Residence's two hotels in Taif. It answers hotel questions only from our confirmed sources (knowledge base, FAQ, policies, live rates); anything else goes to our staff, who take over in the inbox. To start, send a DM to @armadar25 on Instagram. Test messages: "Do you have parking?", "Do you serve breakfast?", "Where are you located?", "I want to book a room for 2 adults from 15 to 17 January 2027". Replies include quick replies and room cards (generic templates, Book button). A photo goes to our staff in the inbox; the guest is told our team will reply. An unsent message: we delete its text and photo, the inbox shows only a "message unsent" note with its time, and the assistant does not reply. Until this permission is approved, our app receives messages only from accounts with a role on the app, and automated replies are on only for our test accounts; the screencast shows the full flow from one of them.
```

### pages_messaging — description v2 (965 characters)

```text
Armada Guest Hub is both an automated assistant and a custom inbox for Armada Residence's two hotels in Taif. It answers hotel questions only from our confirmed sources (knowledge base, FAQ, policies, live rates); anything else goes to our staff, who take over in the inbox. To start, send a message to our Facebook Page "Armada Residence" on Messenger. Test messages: "Do you have parking?", "Do you serve breakfast?", "Where are you located?", "I want to book a room for 2 adults from 15 to 17 January 2027". Replies include quick replies and room cards (generic templates, Book button). A photo goes to our staff in the inbox; the guest is told our team will reply. Messenger sends apps no event for unsent messages, so there is nothing to process. Until this permission is approved, our app receives messages only from accounts with a role on the app, and automated replies are on only for our test accounts; the screencast shows the full flow from one of them.
```

### The new clip for Video 1 (Ahmed records it on his phone — under 90 seconds; never in the repository)

His test Instagram account → @armadar25, then the dashboard «المحادثات»:
1. a photo sent → it arrives in «المحادثات» as an image; the guest gets «وصلتنا رسالتك…»; the conversation is with the team;
2. a short text sent and unsent within a few seconds → the thread shows «سحب الضيف هذه الرسالة» with its time, no reply;
3. stop.

Joined to the end of the original (checked with ffprobe 3 Dec 2026: H.264 High, 1080 × 2676, 30 fps, yuvj420p, no audio,
2:29) into a new file in the same folder — run only when Ahmed gives the clip's path (`<CLIP>`):

```powershell
ffmpeg -i "F:\Armada App Review\final\Armada-AppReview-1-Messages.mp4" -i "<CLIP>" -filter_complex "[0:v]setsar=1,format=yuvj420p[a];[1:v]scale=1080:2676:force_original_aspect_ratio=decrease,pad=1080:2676:(ow-iw)/2:(oh-ih)/2:color=black,fps=30,setsar=1,format=yuvj420p[b];[a][b]concat=n=2:v=1:a=0[v]" -map "[v]" -c:v libx264 -profile:v high -preset medium -crf 20 -r 30 -movflags +faststart -an "F:\Armada App Review\final\Armada-AppReview-1-Messages-v2.mp4"
```

The clip's sound is dropped (the original has none); a clip of another shape is fitted inside 1080 × 2676 on black. After
joining: the §2 Video 1 table gets the new steps (from 2:29) and the two descriptions' reviewer steps their times.
