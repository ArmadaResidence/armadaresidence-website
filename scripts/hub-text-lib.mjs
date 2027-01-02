// Guest Hub H5 (14 Nov 2026): the ONE reader of docs/guest-hub/copy.md (the fixed guest messages) and
// docs/guest-hub/prompts.md (the instructions of the four model calls and the tone steps). scripts/hub-text-build.mjs
// writes supabase/functions/_shared/hub/text.generated.json from it (the Edge Functions cannot read docs/ at run time);
// scripts/hub-copy-check.mjs reads the docs again and fails when the generated file is stale or a message changed.
// The code loads every block AS WRITTEN — nothing here rewords a line.
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

/** the first balanced quoted span opened by `open` and closed by `close` (nested pairs allowed), from `from` */
export function balanced(s, open, close, from = 0) {
  const i = s.indexOf(open, from);
  if (i < 0) return null;
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === open) depth++;
    else if (s[j] === close) {
      depth--;
      if (depth === 0) return { text: s.slice(i + 1, j), end: j + 1 };
    }
  }
  return null;
}
/** every balanced quoted span of a cell, in order */
export function allQuoted(s, open, close) {
  const out = [];
  let from = 0;
  for (;;) {
    const q = balanced(s, open, close, from);
    if (!q) return out;
    out.push(q.text);
    from = q.end;
  }
}

function section(md, heading) {
  const i = md.indexOf(heading);
  if (i < 0) throw new Error(`copy/prompts: heading not found: ${heading}`);
  const rest = md.slice(i + heading.length);
  const next = rest.search(/\n#{2,3} /);
  return next < 0 ? rest : rest.slice(0, next);
}
const codeBlocks = (s) => [...s.matchAll(/```[a-z]*\n([\s\S]*?)\n```/g)].map((m) => m[1]);
function tableRows(s) {
  return s.split('\n').filter((l) => /^\|/.test(l) && !/^\|\s*-/.test(l)).slice(1).map((l) => l.replace(/^\|\s*|\s*\|$/g, '').split(/\s*\|\s*/));
}

const COPY_CASES = {
  // copy.md §5
  "Hand-off (general; also the guard's fallback)": 'handoff',
  'No source': 'no_source',
  Complaint: 'complaint',
  'Change or cancel an existing booking': 'change_cancel',
  '2 to 4 rooms': 'multi_room',
  'Early check-in or extension': 'early_extension',
  'Voice note, image, file, location': 'media',
  'Hall or group request received': 'hall_group_ack',
  'Group or hall request sent to sales, with the sales contacts (15 Nov 2026, Ahmed — the details collected first, one confirmation)': 'group_sales_ack',
  'A detail added to a group or hall request already sent (15 Nov 2026 — never a new hand-off)': 'request_updated',
  'Group details question (the fallback of the model-written question; 15 Nov 2026)': 'group_ask',
  'Hall details question (the fallback of the model-written question; 15 Nov 2026)': 'hall_ask',
  'Menu link': 'menu_link',
  'Booking status (same phone only)': 'booking_status',
  "Outside Armada's services": 'out_of_scope',
  'A third language (both lines sent)': 'third_language',
  'A third language while «اللغات الإضافية (ماليزي وإندونيسي)» is on (both lines sent; approved by Ahmed, 24 Dec 2026 in the planning chat)': 'third_language_extra',
  'Added to a waiting hand-off (the fallback of the model-written line)': 'handoff_added',
  // H7 (15 Nov 2026): a problem photo's acknowledgement when the model cannot write it
  'Problem photo acknowledgement (the fallback of the model-written line)': 'problem_ack',
  // H9 (16 Nov 2026): the two fixed replies of the departure check (stay_checkout_check)
  'Departure check — leaving as planned (H9, Ahmed 16 Nov 2026: «سأغادر في موعدي» or the same answer typed)': 'departure_leave',
  'Departure check — extending the stay (H9, Ahmed 16 Nov 2026: «أرغب في التمديد» or the same answer typed; then the hand-off tagged «تمديد»)': 'departure_extend',
  // 18 Nov 2026 (Ahmed): a celebration package ordered in the chat
  'Package order — the lead (18 Nov 2026, Ahmed: «باقات بسعر خاص» ordered in the chat; the questions below follow it in the same message, only the missing ones)': 'package_ask_lead',
  'Package order — the lead with no package named': 'package_ask_lead_any',
  "Package order — the branch (19 Nov 2026, Ahmed: asked only when the guest names both branches or the number is not a branch's; otherwise the branch of the number, named in the next question)": 'package_ask_branch',
  'Package order — the date': 'package_ask_date',
  "Package order — the date at the number's branch (19 Nov 2026, Ahmed: the branch of the number the guest wrote to, by default)": 'package_ask_date_branch',
  'Package order — the room booking': 'package_ask_booking',
  "Package order — the room booking at the number's branch (19 Nov 2026: when the date is already known, the branch is named here instead)": 'package_ask_booking_branch',
  'Package order — the other branch (19 Nov 2026: after the questions, whenever the branch of the number was named in one of them)': 'package_ask_other_branch',
  "Package order — an occasion today (19 Nov 2026, Ahmed: the lead time is one day, not 24 hours — tomorrow or later is accepted at any hour; today is never refused: this line, then the hand-off to reception, the staff alert «طلب باقة لنفس اليوم» with the package, the branch and the date)": 'package_same_day',
  'Package order — sent to reception, with the summary (19 Nov 2026, Ahmed: when the package, the branch and the date are known)': 'package_handed_summary',
  'Package order — sent to reception (the hand-off notice of the order; without the summary when the package or the date is not known)': 'package_handed',
  // copy.md §4.2
  'Confirmed (after the official template)': 'result_confirmed',
  'Request (after the official template)': 'result_request',
  'Price changed': 'result_price_changed',
  'Sold out, others available': 'result_sold_out',
  'Nothing instant': 'result_nothing_instant',
  'Second tap': 'result_second_tap',
  'An older summary tapped': 'result_older_summary',
  'Summary refreshed': 'result_refreshed',
  '«ليس الآن»': 'result_not_now',
};

// copy.md §4.10 (6 Dec 2026): cancelling in the chat and instant chat bookings — approved by Ahmed 6 Dec 2026 in chat (cancel_refund awaiting)
// copy.md §4.11 (7 Dec 2026 — approved by Ahmed, 7 Dec 2026 in chat): meal plans in the chat
// copy.md §4.12 (7 Dec 2026 — approved by Ahmed, 7 Dec 2026 in chat): the conversation review of 30 Nov – 7 Dec
const REVIEW_CASES = {
  'Review — several stays: the first one now': 'stays_split',
  'Review — several stays: the next one after a booking': 'stay_next',
  'Review — the party fits a type with its extra bed': 'fit_extra_bed',
  'Review — the party needs two rooms': 'two_rooms',
  'Review — the dates asked again': 'ask_again_dates',
  'Review — the departure asked again': 'ask_again_departure',
  'Review — the adults asked again': 'ask_again_adults',
  "Review — the children's ages asked again": 'ask_again_ages',
  'Review — the meals asked again': 'ask_again_breakfast',
  'Review — the branch asked again': 'ask_again_branch',
  'Review — the name asked again': 'ask_again_name',
  'Review — a document, a video or a file (once)': 'media_ask_text',
  "Review — «عندي حجز»: the booking on the guest's number": 'booking_found',
  "Review — «عندي حجز»: several upcoming bookings on the guest's number": 'booking_found_many',
  "Review — «عندي حجز»: one line of {others} (each on its own line)": 'booking_found_other',
  "Review — «عندي حجز»: no booking on the guest's number": 'booking_not_found',
};
const MEAL_CASES = {
  "Meals — after the room-only prices (the plans' choices)": 'meals_offer',
  "Meals — the room picked, no meal choice yet (the plans' choices; also when a plan typed was unclear, once)": 'meals_ask',
  'Meals — a plan line': 'meals_line',
  "Meals — a plan line while the children's ages are not known": 'meals_line_adults',
  'Meals — a plan line without a price': 'meals_line_noprice',
  'Meals — the prices include the plan chosen': 'meals_included',
  "Meals — the children's ages (asked once, after a plan is picked)": 'meals_ages',
  'Meals — no plan offered for these dates': 'meals_none',
  'Meals — the plans beside the website link (the booking link fallback)': 'meals_lite',
  "Meals — the summary's line in place of the breakfast line": 'summary_meals_line',
  'Meals — the no-meals choice (button)': 'meals_none_button',
  "Meals — the list's button": 'meals_list_button',
  'Meals — a lunch or dinner price asked outside a stay (the hand-off notice)': 'meals_visitor',
};
const EVENT_CASES = {
  'Event — the offer (once, after the meal choice)': 'event_offer',
  "Event — the offer while a child's age is missing": 'event_offer_adults',
  'Event — add (button)': 'event_add_button',
  'Event — no thanks (button)': 'event_no_button',
  "Event — the summary's line": 'summary_event_line',
};
const CANCEL_CASES = {
  'Cancel — the confirmation (one per booking)': 'cancel_confirm_q',
  'Cancel — done (after the official cancellation template)': 'cancel_done',
  'Cancel — a payment to refund (after the done line, in the same message) [**approved by Ahmed, 6 Dec 2026 in chat**, as written]': 'cancel_refund',
  "Cancel — a request (a reference not on the guest's number)": 'cancel_requested',
  'Cancel — kept': 'cancel_kept',
  'Cancel — already cancelled': 'cancel_already',
  'No availability — the nearest dates (`{options}`: one line per stay, «من {check_in} إلى {check_out}» / “{check_in} to {check_out}”, the dates as the cards write them)': 'no_avail_alts',
  'No availability — the type the guest named (the cards of the types that are available follow)': 'no_avail_named',
  'No availability — no nearby dates': 'no_avail_none',
  "Rates not open yet (a night of the stay has no dated rate — «الأساسي» never prices a stay; no price, then the team hand-off notice) [**Ahmed's wording, 9 Dec 2026 in chat**]": 'rates_closed',
  'Extra bed — a pending item (under the summary and the result line)': 'extra_bed_pending',
};

// copy.md §2.3 (H9 fix 3, 17 Nov 2026)
const DATE_CASES = {
  "Confirm an arrival only (a day that has passed this month → next month's; «أول الشهر»)": 'dates_confirm_arrival',
  'A weekday that does not match the day': 'dates_which',
  [`«الليلة» / «الحين» / «الآن» / "tonight" / "now" written between 00:00 and 06:00 Riyadh (Ahmed, 1 Dec 2026 in chat — replaces the line of 30 Nov; {weekday_date} = today's weekday and date, e.g. «الثلاثاء 1 ديسمبر»; «مساء اليوم» → check-in today; «أصل الآن» → the team, reason arrive_now — which night it counts as is reception's decision)`]: 'dates_night',
  'A date that has passed': 'dates_past',
  'A departure on or before the arrival': 'dates_order',
  '«الأسبوع الجاي» without a day': 'dates_week',
  'Dates that cannot be read': 'dates_unclear',
  'The apology (a guest annoyed with the conversation — one line before the fix, never a hand-off)': 'apology',
  "A room price asked again without dates (never a price; the website's link)": 'price_needs_dates',
};

// copy.md §4.3 (H8, 16 Nov 2026)
const BOOKING_CASES = {
  'Book button': 'btn_book',
  'More rooms line': 'cards_more',
  'More rooms button': 'btn_more',
  'Summary buttons': 'btn_summary',
  'Breakfast question': 'ask_breakfast',
  "Children's ages question": 'ask_child_ages',
  'Full name question': 'ask_guest_name',
  'Departure question (the arrival known — H9 fix 3)': 'ask_departure',
  'Change question': 'ask_change',
  'Instant line': 'instant_line',
  'Request line': 'request_line',
  'Breakfast text': 'breakfast_text',
  'Total line': 'total_line',
  'Stay dates line (30 Nov 2026, Ahmed: under every result line of 4.2 / 4.4 — confirmed, request, chat request; approved by Ahmed, 1 Dec 2026 in chat)': 'stay_dates_line',
};

// copy.md §4.4 (H10, 18 Nov 2026): chat bookings are requests; cancellations and alternatives
const H10_CASES = {
  'Chat request footer': 'chat_request_footer',
  'Send request button': 'btn_send_request',
  'Chat request sent (after the official request template)': 'result_chat_request',
  'Thanks after a cancellation (no confirmed upcoming booking)': 'thanks_after_cancel',
  'Alternatives offer (once, right after reception cancels a chat booking or request for no availability, inside the 24-hour window)': 'alt_offer',
  "Why a booking was cancelled (the recorded reason's guest phrase, `policies.json → cancellation_reasons`)": 'cancel_reason',
  'Alternatives — the same property': 'alt_same',
  'Alternatives — the other property': 'alt_other',
  'Alternatives — nothing on these dates': 'alt_none',
  'Still with reception (at most every 30 minutes while a hand-off waits; the staff on shift alerted again)': 'still_waiting',
  'The same cards asked about again': 'cards_again',
  'A link with no text': 'link_only',
  'A discount asked and no offer applies': 'no_discount',
};

// copy.md §4.5 (H11, 24 Nov 2026): the weekly review's fixes
const H11_CASES = {
  'A message type we cannot open (once; a second one in a row → the team)': 'unsupported_media',
  'A booking request still waiting (first in the reply when the guest writes again; the staff on shift alerted again)': 'request_pending',
  'Extension — the date (after «أرغب في التمديد»)': 'extend_ask_date',
  'Extension — handed to reception with the date': 'extend_handed',
  'A room type switched off here, on at the other branch': 'room_off_other',
  'A room type switched off at both branches (then the hand-off notice)': 'room_off_here',
  'The summary already sent and nothing changed — a booking request (the button under it is «إرسال طلب الحجز»)': 'summary_pending',
  // 26 Dec 2026 (Ahmed): the line names the button really under the summary (booking.ts summaryPendingKey)
  'The summary already sent and nothing changed — an instant booking (the button under it is «تأكيد الحجز»)': 'summary_pending_instant',
  'Photos of a room type (the caption of its published photo)': 'photos_room',
  'No published photo of the room type': 'photos_room_link',
  'Photos of the packages': 'photos_packages',
  "Which room's photos (no type named yet)": 'photos_which',
};

// copy.md §4.6 (S1, 25 Nov 2026): Instagram and Messenger, and data deletion
const S1_CASES = {
  'Data deletion request received (any channel: «احذف بياناتي», “Delete my data” and close variants)': 'data_delete_ack',
  'Data deletion done (sent only while the messaging window is open)': 'data_delete_done',
  'Which branch (Instagram / Messenger: only when the answer depends on the branch; the quick replies are the two branch names)': 'social_which_branch',
  'Mobile number for a booking (Instagram / Messenger: no number is known on these channels)': 'ask_phone',
  'A mobile number that cannot be read': 'phone_unclear',
};

// copy.md §4.7 (S3, 26 Nov 2026): «السوشيال» — the WhatsApp twins' social lines (S8: the social team; S9: reception confirms,
// the confirmation by WhatsApp); key = <twin>_social, used by copy.ts → fixed(…, brand)
const S3_CASES = {
  'Social — change or cancel an existing booking': 'change_cancel_social',
  'Social — 2 to 4 rooms': 'multi_room_social',
  'Social — early check-in or extension': 'early_extension_social',
  'Social — still with the team': 'still_waiting_social',
  'Social — extension handed with the date': 'extend_handed_social',
  'Social — package order for today': 'package_same_day_social',
  'Social — package order sent, with the summary': 'package_handed_summary_social',
  'Social — package order sent': 'package_handed_social',
  'Social — chat request footer': 'chat_request_footer_social',
  'Social — chat request sent': 'result_chat_request_social',
  'Social — a booking request still waiting': 'request_pending_social',
};

// copy.md §4.8 (Ahmed, 27 Nov 2026): the ads analysis — price first, the package question and its follow-up
const ADS_CASES = {
  'Price first — the head': 'price_from_head',
  'Price first — a room line': 'price_from_line',
  'Price first — the dates question': 'price_from_ask',
  'Price first — another date': 'ask_dates_free',
  'Package question (right after the package list)': 'package_pick',
  'Package follow-up (ONCE, 3 hours after the package question, only inside the 24-hour window; never when the guest wrote anything since, opted out or is with the team)': 'package_followup',
};

// copy.md §4.9 (Ahmed, 6 Dec 2026): the price flow, typed booking requests, breakfast for visitors
const PRICE_FLOW_CASES = {
  'Breakfast — after the room-only prices (buttons «مع الإفطار» · «بدون إفطار»)': 'bf_offer',
  'Breakfast — the prices include it': 'bf_included',
  'Breakfast — the room picked, breakfast not chosen (buttons «مع الإفطار» · «بدون إفطار»)': 'bf_ask',
  "Breakfast — the children's ages (asked once)": 'bf_ages',
  'Breakfast — the fact for a breakfast question (hotel guests and visitors)': 'bf_fact',
  'Breakfast list — the adult': 'bf_list_adult',
  'Breakfast list — children free up to an age': 'bf_list_free',
  "Breakfast list — a child's price up to an age": 'bf_list_paid',
  'Breakfast list — above the last child tier': 'bf_list_over',
  'Breakfast — children free up to an age (line 5 only)': 'bf_child_free',
  "Breakfast — a child's price up to an age (line 5 only)": 'bf_child_paid',
  'Breakfast — above the last child tier (line 5 only)': 'bf_child_over',
  'Typed booking request — the details confirmed (the first line of the breakfast message)': 'typed_details',
  'Typed booking request — the website link (the last line of the breakfast message)': 'typed_link',
};

// copy.md §4.14 (Ahmed's decisions of 16 Dec 2026 — the ads relaunch): the follow-up after the room cards («مقترح» until he
// approves it; sent only while hub_cards_followup is on)
const RELAUNCH_CASES = {
  'Room cards — the follow-up (ONCE, 30 minutes after the first card, only inside the 24-hour window)': 'cards_followup',
};

// copy.md §4.15 (Ahmed's decisions of 16 Dec 2026 — multi-room booking, same type): approved by Ahmed, 16 Dec 2026 in
// chat; sent only while hub_multi_room is on
const MULTI_CASES = {
  'Multi — the price per room per night (every night the same price)': 'multi_price_same',
  "Multi — one night's price per room (the nights differ)": 'multi_price_night',
  "Multi — the rooms' total (the nights differ)": 'multi_price_rooms',
  'Multi — the meals for all rooms': 'multi_meals_total',
  "Multi — the room card's line (under the total)": 'multi_card_line',
  'Multi — the request received (after the official template)': 'result_multi_request',
  'Multi — fewer rooms free than asked, the party still fits (button)': 'multi_rooms_short',
  'Multi — the button «book what is free»': 'btn_take_free',
  'Multi — not enough rooms of one type (then the team)': 'multi_rooms_none',
  'Multi — rooms went before the request was sent, some still free (button «احجز المتاح»)': 'result_multi_short',
  'Multi — rooms went before the request was sent, none left (then the team)': 'result_multi_gone',
};

// copy.md §4.16 (Ahmed's decision S14 of 24 Dec 2026 — a room type only the other branch has): the wording awaiting approval
const OTHER_BRANCH_CASES = {
  'Other branch — the room type is there only (then the dates question or its cards)': 'room_other_branch',
  'Other branch — the guest prefers to talk to that branch': 'branch_whatsapp',
};
// copy.md §4.17 (Ahmed's brief of 26 Dec 2026): a package with the room booking, «without breakfast», the guest who waits
const WITH_ROOM_CASES = {
  "Package with a room booking — noted, with its price on the occasion's date": 'package_noted',
  'Package with a room booking — noted (the date or the price not known yet)': 'package_noted_short',
  "Package with a room booking — the occasion's day is outside the stay": 'package_date_confirm',
  'Without breakfast — noted, the next step': 'bf_without_ok',
  'Without meals — noted, the next step': 'meals_without_ok',
  'The next step after the room cards': 'book_next',
  'The guest says nobody answered them (then the «still with the team» line)': 'wait_apology',
};

// copy.md §4.18 (Ahmed's brief of 29 Dec 2026): the first line his, the others awaiting approval
const REVIEW29_CASES = {
  'The first message could not be opened (then the date quick replies)': 'unopened_first',
  'The guest will check and come back': 'later_ok',
  'By the hour — the rule, said once': 'night_only',
  'By the hour — one night offered, the day not known (then the date quick replies)': 'night_only_ask',
  'By the hour — one night offered, the day known': 'night_only_date',
  'A bare count — rooms or guests (buttons)': 'count_question',
  'The other branch asked for — its rooms for the same dates (then the room cards)': 'branch_switched',
  'Several rooms — the price of one room (then the room lines)': 'room_price_head',
  'The arrival asked again, the nights known': 'ask_again_arrival',
};

// copy.md §4.19 (Ahmed's brief of 1 Jan 2027): the first line his, the others awaiting approval
const REVIEW0101_CASES = {
  'The options asked again, their buttons right under the line': 'ask_again_buttons',
  'Extension — one more night, the departure tomorrow (buttons «نعم» · «تواريخ أخرى» of §2.1)': 'extend_confirm',
  'Rooms compared — the smallest (label)': 'compare_small',
  'Rooms compared — the largest (label)': 'compare_large',
  'Rooms compared — the lowest total (label)': 'compare_cheap',
  'Rooms compared — a room with its size and total': 'compare_room',
  'Rooms compared — a room whose size is not known': 'compare_room_plain',
};

/** 1 Jan 2027 (the booking-path hotfix): copy.md §4.20 */
const HOTFIX0101_CASES = {
  'The button does not show — an instant booking (after the summary as plain text)': 'no_button',
  'The button does not show — a booking request (after the summary as plain text)': 'no_button_request',
  'A CV received as a file': 'cv_received',
};

/** 2 Jan 2027 (the live review of 1–2 Jan): copy.md §4.21 */
const REVIEW0102_CASES = {
  'A period with no date («نهاية الأسبوع», «نصف الأسبوع») — the head over one night\'s prices, as an example': 'example_head',
  '… under the example prices: the next step': 'example_next',
  'Lost or forgotten item — the details': 'lost_ask',
  'Lost or forgotten item — the details arrived (then the team, tagged «مفقودات»)': 'lost_thanks',
  'Extension — no booking of this number found: what the price needs (the branch\'s room types under it)': 'extend_details',
  'Extension — every extra night available: the price, then the team': 'extend_quoted',
  'Extension — the room is not free on every night: the team looks for another': 'extend_unavailable',
  '«ما حجزت», «الرقم غلط» (the conversation is closed)': 'not_booked',
  'A question about the contract link the branch\'s phone sent': 'contract_link',
  'The guest tells when they arrive, or that they are on the way': 'arrival_noted',
  '… before the check-in time: the website\'s check-in line under it (`{time}` from content/policies.json)': 'arrival_check_in',
  'The button that opens the list of room types (under the extension question)': 'extend_rooms_button',
};

/** the fixed guest messages of copy.md: {key: {ar, en, extra?}} */
export function parseCopy(md = read('docs/guest-hub/copy.md')) {
  const out = {};
  const s1 = section(md, '## 1. Greeting');
  const pick = (from, label) => {
    const i = from.indexOf(label);
    if (i < 0) throw new Error(`copy.md §1: ${label} missing`);
    const b = codeBlocks(from.slice(i));
    return { ar: b[0], en: b[1] };
  };
  out.greeting_new = pick(s1, '**1.1 New guest**');
  out.greeting_returning = pick(s1, '**1.2 Returning guest**');
  out.how_help = pick(s1, '**1.4 A greeting with no question**');
  // 1.5 the salaam (Arabic only — English replies are unchanged): the first reply's opening, a later greeting, the line
  // before a later answer
  {
    const i = s1.indexOf('**1.5 Salaam**');
    if (i < 0) throw new Error('copy.md §1: **1.5 Salaam** missing');
    const b = codeBlocks(s1.slice(i, s1.indexOf('**1.6')));
    if (b.length !== 3) throw new Error('copy.md §1.5: three lines expected');
    out.salaam_new = { ar: b[0], en: null };
    out.salaam_how_help = { ar: b[1], en: null };
    out.salaam_line = { ar: b[2], en: null };
  }
  out.thanks = pick(s1, '**1.6 Thanks with nothing else**');
  // H6 pass 5 (15 Nov 2026): «لدي سؤال»'s answer
  out.ask_question = pick(s1, '**1.7 The quick replies');
  const qr = (label) => {
    const line = s1.split('\n').find((l) => l.startsWith(label));
    if (!line) throw new Error(`copy.md §1: ${label} missing`);
    const [ar, en] = line.slice(label.length).split(' / ');
    return { ar: allQuoted(ar, '«', '»'), en: allQuoted(en, '“', '”') };
  };
  out.quick_branch = qr('Quick replies — branch numbers:');
  out.quick_dining = qr('Quick replies — dining numbers:');
  const s2 = section(md, '## 2. Dates');
  const d1 = s2.slice(s2.indexOf('**2.1'));
  const b21 = codeBlocks(d1);
  out.dates_confirm = { ar: b21[0], en: b21[1] };
  const btn = d1.split('\n').find((l) => l.startsWith('Buttons:'));
  out.dates_confirm.buttons = { ar: allQuoted(btn.split(' / ')[0], '«', '»'), en: allQuoted(btn.split(' / ')[1], '“', '”') };
  const b22 = codeBlocks(s2.slice(s2.indexOf('**2.2'), s2.indexOf('**2.3')));
  out.dates_hijri = { ar: b22[0], en: b22[1] };
  // H9 fix 3 (17 Nov 2026): the date questions and the apology
  for (const r of tableRows(s2.slice(s2.indexOf('**2.3')))) {
    const key = DATE_CASES[r[0]];
    if (!key) continue;
    const ar = allQuoted(r[1], '«', '»');
    const en = allQuoted(r[2], '“', '”');
    if (!ar.length || !en.length) throw new Error(`copy.md §2.3: ${r[0]} has no quoted text`);
    out[key] = { ar: ar[0], en: en[0] };
    // 1 Dec 2026: a row whose cell names buttons after the line («— buttons «…» · «…»») keeps them
    if (ar.length > 1 && en.length === ar.length) out[key].buttons = { ar: ar.slice(1), en: en.slice(1) };
  }
  for (const k of Object.values(DATE_CASES)) if (!out[k]) throw new Error(`copy.md §2.3: the line ${k} is missing`);
  // H6 pass 5 (15 Nov 2026): booking from the chat before H8 (§4.0) — the question, the quote's first line, the last line
  {
    const s40 = md.slice(md.indexOf('**4.0 The booking link'), md.indexOf('**4.1 Summary**'));
    const b = codeBlocks(s40);
    if (b.length !== 6) throw new Error('copy.md §4.0: three bilingual lines expected');
    out.booking_ask = { ar: b[0], en: b[1] };
    out.booking_quote_head = { ar: b[2], en: b[3] };
    out.booking_link = { ar: b[4], en: b[5] };
  }
  const results = md.slice(md.indexOf('**4.2 Results**'), md.indexOf('## 5. Notices'));
  for (const body of [results, section(md, '## 5. Notices and other fixed replies')]) {
    for (const r of tableRows(body)) {
      const key = COPY_CASES[r[0]];
      if (!key) continue;
      const ar = allQuoted(r[1], '«', '»');
      const en = allQuoted(r[2], '“', '”');
      if (!ar.length || !en.length) throw new Error(`copy.md: ${r[0]} has no quoted text`);
      out[key] = { ar: ar[0], en: en[0] };
      if (ar.length > 1) out[key].extra = { ar: ar.slice(1), en: en.slice(1) };
    }
  }
  for (const k of new Set(Object.values(COPY_CASES))) if (!out[k]) throw new Error(`copy.md: the message ${k} is missing`);
  // H8 (16 Nov 2026): the room card (§3), the summary (§4.1) and the booking lines the code fills (§4.3)
  {
    const s3 = section(md, '## 3. Room cards');
    const b3 = codeBlocks(s3);
    if (b3.length < 2) throw new Error('copy.md §3: the card body (ar, en) is missing');
    out.room_card = { ar: b3[0], en: b3[1] };
    const s41 = md.slice(md.indexOf('**4.1 Summary**'), md.indexOf('**4.2 Results**'));
    const b41 = codeBlocks(s41);
    if (b41.length !== 2) throw new Error('copy.md §4.1: the summary (ar, en) is missing');
    out.summary = { ar: b41[0], en: b41[1] };
    const s43 = md.slice(md.indexOf('**4.3 Booking in the chat'), md.indexOf('## 5. Notices'));
    for (const r of tableRows(s43)) {
      const key = BOOKING_CASES[r[0]];
      if (!key) continue;
      const ar = allQuoted(r[1], '«', '»');
      const en = allQuoted(r[2], '“', '”');
      if (!ar.length || !en.length) throw new Error(`copy.md §4.3: ${r[0]} has no quoted text`);
      out[key] = { ar: ar[0], en: en[0] };
      if (ar.length > 1) out[key].extra = { ar: ar.slice(1), en: en.slice(1) };
    }
    for (const k of Object.values(BOOKING_CASES)) if (!out[k]) throw new Error(`copy.md §4.3: the line ${k} is missing`);
  }
  {
    const s44 = md.slice(md.indexOf('**4.4 Chat bookings are requests'), md.indexOf('## 5. Notices'));
    for (const r of tableRows(s44)) {
      const key = H10_CASES[r[0]];
      if (!key) continue;
      const ar = allQuoted(r[1], '«', '»');
      const en = allQuoted(r[2], '“', '”');
      if (!ar.length || !en.length) throw new Error(`copy.md §4.4: ${r[0]} has no quoted text`);
      out[key] = { ar: ar[0], en: en[0] };
      if (ar.length > 1) out[key].extra = { ar: ar.slice(1), en: en.slice(1) };
    }
    for (const k of Object.values(H10_CASES)) if (!out[k]) throw new Error(`copy.md §4.4: the line ${k} is missing`);
  }
  {
    const s45 = md.slice(md.indexOf('**4.5 Weekly review fixes**'), md.indexOf('**4.6 Instagram and Messenger'));
    for (const r of tableRows(s45)) {
      const key = H11_CASES[r[0]];
      if (!key) continue;
      const ar = allQuoted(r[1], '«', '»');
      const en = allQuoted(r[2], '“', '”');
      if (!ar.length || !en.length) throw new Error(`copy.md §4.5: ${r[0]} has no quoted text`);
      out[key] = { ar: ar[0], en: en[0] };
    }
    for (const k of Object.values(H11_CASES)) if (!out[k]) throw new Error(`copy.md §4.5: the line ${k} is missing`);
  }
  {
    const s46 = md.slice(md.indexOf('**4.6 Instagram and Messenger'), md.indexOf('## 5. Notices'));
    for (const r of tableRows(s46)) {
      const key = S1_CASES[r[0]];
      if (!key) continue;
      const ar = allQuoted(r[1], '«', '»');
      const en = allQuoted(r[2], '“', '”');
      if (!ar.length || !en.length) throw new Error(`copy.md §4.6: ${r[0]} has no quoted text`);
      out[key] = { ar: ar[0], en: en[0] };
    }
    for (const k of Object.values(S1_CASES)) if (!out[k]) throw new Error(`copy.md §4.6: the line ${k} is missing`);
  }
  {
    const s47 = md.slice(md.indexOf('**4.7 «السوشيال»'), md.indexOf('## 5. Notices'));
    for (const r of tableRows(s47)) {
      const key = S3_CASES[r[0]];
      if (!key) continue;
      const ar = allQuoted(r[1], '«', '»');
      const en = allQuoted(r[2], '“', '”');
      if (!ar.length || !en.length) throw new Error(`copy.md §4.7: ${r[0]} has no quoted text`);
      out[key] = { ar: ar[0], en: en[0] };
    }
    for (const k of Object.values(S3_CASES)) if (!out[k]) throw new Error(`copy.md §4.7: the line ${k} is missing`);
  }
  {
    const s48 = md.slice(md.indexOf('**4.8 From the ads analysis'), md.indexOf('## 5. Notices'));
    for (const r of tableRows(s48)) {
      const key = ADS_CASES[r[0]];
      if (!key) continue;
      const ar = allQuoted(r[1], '«', '»');
      const en = allQuoted(r[2], '“', '”');
      if (!ar.length || !en.length) throw new Error(`copy.md §4.8: ${r[0]} has no quoted text`);
      out[key] = { ar: ar[0], en: en[0] };
      if (ar.length > 1) out[key].extra = { ar: ar.slice(1), en: en.slice(1) };
    }
    for (const k of Object.values(ADS_CASES)) if (!out[k]) throw new Error(`copy.md §4.8: the line ${k} is missing`);
  }
  {
    const s49 = md.slice(md.indexOf('**4.9 The price flow'), md.indexOf('## 5. Notices'));
    for (const r of tableRows(s49)) {
      const key = PRICE_FLOW_CASES[r[0]];
      if (!key) continue;
      const ar = allQuoted(r[1], '«', '»');
      const en = allQuoted(r[2], '“', '”');
      if (!ar.length || !en.length) throw new Error(`copy.md §4.9: ${r[0]} has no quoted text`);
      // `<br>` in a cell is a line break in the message (Ahmed's list format, 6 Dec 2026)
      out[key] = { ar: ar[0].replace(/<br>/g, String.fromCharCode(10)), en: en[0].replace(/<br>/g, String.fromCharCode(10)) };
    }
    for (const k of Object.values(PRICE_FLOW_CASES)) if (!out[k]) throw new Error(`copy.md §4.9: the line ${k} is missing`);
  }
  {
    const s410 = md.slice(md.indexOf('**4.10 Cancelling in the chat'), md.indexOf('**4.11 Meal plans in the chat'));
    for (const r of tableRows(s410)) {
      const key = CANCEL_CASES[r[0]];
      if (!key) continue;
      const ar = allQuoted(r[1], '«', '»');
      const en = allQuoted(r[2], '“', '”');
      if (!ar.length || !en.length) throw new Error(`copy.md §4.10: ${r[0]} has no quoted text`);
      const nl = (x) => x.replace(/<br>/g, String.fromCharCode(10));
      out[key] = { ar: nl(ar[0]), en: nl(en[0]) };
      if (ar.length > 1) out[key].extra = { ar: ar.slice(1), en: en.slice(1) };
    }
    for (const k of Object.values(CANCEL_CASES)) if (!out[k]) throw new Error(`copy.md §4.10: the line ${k} is missing`);
  }
  {
    const s411 = md.slice(md.indexOf('**4.11 Meal plans in the chat'), md.indexOf('**4.12 From the conversation review'));
    for (const r of tableRows(s411)) {
      const key = MEAL_CASES[r[0]];
      if (!key) continue;
      const ar = allQuoted(r[1], '«', '»');
      const en = allQuoted(r[2], '“', '”');
      if (!ar.length || !en.length) throw new Error(`copy.md §4.11: ${r[0]} has no quoted text`);
      const nl = (x) => x.replace(/<br>/g, String.fromCharCode(10));
      out[key] = { ar: nl(ar[0]), en: nl(en[0]) };
    }
    for (const k of Object.values(MEAL_CASES)) if (!out[k]) throw new Error(`copy.md §4.11: the line ${k} is missing`);
  }
  {
    const s412 = md.slice(md.indexOf('**4.12 From the conversation review'), md.indexOf('**4.13 Event meals in the chat'));
    for (const r of tableRows(s412)) {
      const key = REVIEW_CASES[r[0]];
      if (!key) continue;
      const ar = allQuoted(r[1], '«', '»');
      const en = allQuoted(r[2], '“', '”');
      if (!ar.length || !en.length) throw new Error(`copy.md §4.12: ${r[0]} has no quoted text`);
      out[key] = { ar: ar[0], en: en[0] };
    }
    for (const k of Object.values(REVIEW_CASES)) if (!out[k]) throw new Error(`copy.md §4.12: the line ${k} is missing`);
  }
  {
    // 13 Dec 2026 (seasonal meals, session 2): the event meal's offer in the chat — approved by Ahmed, 13 Dec 2026 in chat.
    // A cell of several quoted pieces is one message of several lines (the offer: four lines, {event_desc} on its own)
    const s413 = md.slice(md.indexOf('**4.13 Event meals in the chat'), md.indexOf('## 5. Notices'));
    for (const r of tableRows(s413)) {
      const key = EVENT_CASES[r[0]];
      if (!key) continue;
      const ar = allQuoted(r[1], '«', '»');
      const en = allQuoted(r[2], '“', '”');
      if (!ar.length || !en.length || ar.length !== en.length) throw new Error(`copy.md §4.13: ${r[0]} has no quoted text, or the languages differ in lines`);
      out[key] = { ar: ar.join('\n'), en: en.join('\n') };
    }
    for (const k of Object.values(EVENT_CASES)) if (!out[k]) throw new Error(`copy.md §4.13: the line ${k} is missing`);
  }
  {
    const s414 = md.slice(md.indexOf('**4.14 The ads relaunch'), md.indexOf('## 5. Notices'));
    for (const r of tableRows(s414)) {
      const key = RELAUNCH_CASES[r[0]];
      if (!key) continue;
      const ar = allQuoted(r[1], '«', '»');
      const en = allQuoted(r[2], '“', '”');
      if (!ar.length || !en.length) throw new Error(`copy.md §4.14: ${r[0]} has no quoted text`);
      out[key] = { ar: ar[0], en: en[0] };
    }
    for (const k of Object.values(RELAUNCH_CASES)) if (!out[k]) throw new Error(`copy.md §4.14: the line ${k} is missing`);
  }
  {
    const s415 = md.slice(md.indexOf('**4.15 Multi-room booking'), md.indexOf('## 5. Notices'));
    const b415 = codeBlocks(s415);
    if (b415.length !== 2) throw new Error('copy.md §4.15: the multi-room summary (ar, en) is missing');
    out.summary_multi = { ar: b415[0], en: b415[1] };
    for (const r of tableRows(s415)) {
      const key = MULTI_CASES[r[0]];
      if (!key) continue;
      const ar = allQuoted(r[1], '«', '»');
      const en = allQuoted(r[2], '“', '”');
      if (!ar.length || !en.length) throw new Error(`copy.md §4.15: ${r[0]} has no quoted text`);
      out[key] = { ar: ar[0], en: en[0] };
    }
    for (const k of Object.values(MULTI_CASES)) if (!out[k]) throw new Error(`copy.md §4.15: the line ${k} is missing`);
  }
  {
    const s416 = md.slice(md.indexOf('**4.16 A room type only the other branch has'), md.indexOf('**4.17 A package with the room booking'));
    for (const r of tableRows(s416)) {
      const key = OTHER_BRANCH_CASES[r[0]];
      if (!key) continue;
      const ar = allQuoted(r[1], '«', '»');
      const en = allQuoted(r[2], '“', '”');
      if (!ar.length || !en.length) throw new Error(`copy.md §4.16: ${r[0]} has no quoted text`);
      out[key] = { ar: ar[0], en: en[0] };
    }
    for (const k of Object.values(OTHER_BRANCH_CASES)) if (!out[k]) throw new Error(`copy.md §4.16: the line ${k} is missing`);
  }
  {
    const s417 = md.slice(md.indexOf('**4.17 A package with the room booking'), md.indexOf('## 5. Notices'));
    for (const r of tableRows(s417)) {
      const key = WITH_ROOM_CASES[r[0]];
      if (!key) continue;
      const ar = allQuoted(r[1], '«', '»');
      const en = allQuoted(r[2], '“', '”');
      if (!ar.length || !en.length) throw new Error(`copy.md §4.17: ${r[0]} has no quoted text`);
      out[key] = { ar: ar[0], en: en[0] };
    }
    for (const k of Object.values(WITH_ROOM_CASES)) if (!out[k]) throw new Error(`copy.md §4.17: the line ${k} is missing`);
  }
  {
    const s418 = md.slice(md.indexOf('**4.18 The review of 26–29 Dec 2026'), md.indexOf('## 5. Notices'));
    for (const r of tableRows(s418)) {
      const key = REVIEW29_CASES[r[0]];
      if (!key) continue;
      const ar = allQuoted(r[1], '«', '»');
      const en = allQuoted(r[2], '“', '”');
      if (!ar.length || !en.length) throw new Error(`copy.md §4.18: ${r[0]} has no quoted text`);
      out[key] = { ar: ar[0], en: en[0] };
      if (ar.length > 1) out[key].buttons = { ar: ar.slice(1), en: en.slice(1) };
    }
    for (const k of Object.values(REVIEW29_CASES)) if (!out[k]) throw new Error(`copy.md §4.18: the line ${k} is missing`);
  }
  {
    const s419 = md.slice(md.indexOf('**4.19 The review of 1 January 2027'), md.indexOf('## 5. Notices'));
    for (const r of tableRows(s419)) {
      const key = REVIEW0101_CASES[r[0]];
      if (!key) continue;
      const ar = allQuoted(r[1], '«', '»');
      const en = allQuoted(r[2], '“', '”');
      if (!ar.length || !en.length) throw new Error(`copy.md §4.19: ${r[0]} has no quoted text`);
      out[key] = { ar: ar[0], en: en[0] };
      if (ar.length > 1) out[key].buttons = { ar: ar.slice(1), en: en.slice(1) };
    }
    for (const k of Object.values(REVIEW0101_CASES)) if (!out[k]) throw new Error(`copy.md §4.19: the line ${k} is missing`);
  }
  {
    const s420 = md.slice(md.indexOf('**4.20 The booking-path hotfix'), md.indexOf('**4.21 The live review'));
    for (const r of tableRows(s420)) {
      const key = HOTFIX0101_CASES[r[0]];
      if (!key) continue;
      const ar = allQuoted(r[1], '«', '»');
      const en = allQuoted(r[2], '“', '”');
      if (!ar.length || !en.length) throw new Error(`copy.md §4.20: ${r[0]} has no quoted text`);
      out[key] = { ar: ar[0].replace(/<br>/g, String.fromCharCode(10)), en: en[0].replace(/<br>/g, String.fromCharCode(10)) };
    }
    for (const k of Object.values(HOTFIX0101_CASES)) if (!out[k]) throw new Error(`copy.md §4.20: the line ${k} is missing`);
  }
  {
    const s421 = md.slice(md.indexOf('**4.21 The live review of 1–2 January 2027'), md.indexOf('## 5. Notices'));
    for (const r of tableRows(s421)) {
      const key = REVIEW0102_CASES[r[0]];
      if (!key) continue;
      const ar = allQuoted(r[1], '«', '»');
      const en = allQuoted(r[2], '“', '”');
      if (!ar.length || !en.length) throw new Error(`copy.md §4.21: ${r[0]} has no quoted text`);
      out[key] = { ar: ar[0].replace(/<br>/g, String.fromCharCode(10)), en: en[0].replace(/<br>/g, String.fromCharCode(10)) };
    }
    for (const k of Object.values(REVIEW0102_CASES)) if (!out[k]) throw new Error(`copy.md §4.21: the line ${k} is missing`);
  }
  const s7 = section(md, '## 7. Staff emails');
  const credit = tableRows(s7).find((r) => r[0].startsWith('Claude API credit exhausted'));
  if (!credit) throw new Error('copy.md §7: the API credit email is missing');
  const cq = allQuoted(credit[3], '«', '»');
  out.email_api_credit = { subject: allQuoted(credit[2], '«', '»')[0], lines: cq.slice(0, 2), button: cq[2] };
  const budget = tableRows(s7).find((r) => r[0].startsWith('Budget alert'));
  if (!budget) throw new Error('copy.md §7: the budget alert email is missing');
  const bq = allQuoted(budget[3], '«', '»');
  out.email_budget = { subject: allQuoted(budget[2], '«', '»')[0], line: bq[0], cap_line: bq[1], button: bq[2] };
  return out;
}

/** the blocks of prompts.md: understand / compose / suggest / translate, the schema, the user template, the tone lines, the examples */
export function parsePrompts(md = read('docs/guest-hub/prompts.md')) {
  const s11 = section(md, '### 1.1 System');
  const s12 = section(md, '### 1.2 Schema');
  // H9 (16 Nov 2026): the departure check — added to the user message only while one waits
  const s13 = section(md, '### 1.3 The departure check');
  const s21 = section(md, '### 2.1 System');
  const s22 = section(md, '### 2.2 User message');
  const s23 = section(md, '### 2.3 Examples');
  const s3 = section(md, '## 3. Suggested replies for staff');
  const s4 = section(md, '## 4. Translation for staff');
  const s5 = section(md, '## 5. Tone steps');
  // H7b (15 Nov 2026): learning a fact — «تعلّم:» and a staff reply (replaces the draft card of 14 Nov 2026)
  const s7 = section(md, '## 7. Learning a fact');
  // H6c (15 Nov 2026): the staff alert's line and the colleague chat
  const s8 = section(md, '## 8. The staff alert line');
  const s9 = section(md, '## 9. The colleague chat');
  // H9 fix 1 (16 Nov 2026): the staff intent (teaching from the meaning) and the upload reminder
  const s92 = section(md, '### 9.2 Staff intent');
  const s93 = section(md, '### 9.3 The upload reminder');
  // H7 (15 Nov 2026): the image's classification and reading
  const s10 = section(md, '## 10. The image');
  // S2 (26 Nov 2026): a public comment's class
  const s11c = section(md, '## 11. A comment');
  // 1 Jan 2027: a PDF or a Word file, read like an image
  const s13d = section(md, '## 13. A document');
  const one = (s, n) => {
    const b = codeBlocks(s);
    if (!b.length) throw new Error(`prompts.md: no block in ${n}`);
    return b[0];
  };
  const tones = {};
  for (const r of tableRows(s5)) {
    const step = Number(r[0]);
    if (step >= 1 && step <= 5) tones[step] = { label: r[1], line: r[2].replace(/^`|`$/g, '') };
  }
  if (Object.keys(tones).length !== 5) throw new Error('prompts.md §5: five tone steps');
  const examples = [];
  const parts = s23.split('\n');
  for (let i = 0; i < parts.length; i++) {
    const m = /^Guest on the (Airport Road|Shafa Road) number: (?:«(.+)»|"(.+)")$/.exec(parts[i]);
    if (!m) continue;
    const rest = parts.slice(i + 1).join('\n');
    examples.push({ branch: m[1] === 'Airport Road' ? 'airport-road' : 'shafa-road', guest: m[2] ?? m[3], output: codeBlocks(rest)[0] });
  }
  return {
    understand_system: one(s11, '1.1'),
    understand_schema: one(s12, '1.2'),
    understand_departure: one(s13, '1.3'),
    compose_system: one(s21, '2.1'),
    compose_user: one(s22, '2.2'),
    compose_examples: examples,
    suggest_system: one(s3, '3'),
    translate_system: one(s4, '4'),
    learn_system: one(s7, '7'),
    summary_system: one(s8, '8'),
    staff_system: one(s9, '9'),
    staff_intent_system: one(s92, '9.2'),
    reminder_system: one(s93, '9.3'),
    vision_system: one(s10, '10'),
    comment_system: one(s11c, '11'),
    document_system: one(s13d, '13'),
    tones,
  };
}

/** H6c: the colleague chat's fixed line (a staff or report number — not a guest message, so outside the guest copy rules) */
export function parseStaffCopy(md = read('docs/guest-hub/copy.md')) {
  const row = tableRows(section(md, '## 5. Notices and other fixed replies')).find((r) => r[0].startsWith('Colleague chat fallback'));
  if (!row) throw new Error('copy.md §5: the colleague chat fallback is missing');
  return { fallback: { ar: allQuoted(row[1], '«', '»').join(''), en: allQuoted(row[2], '“', '”')[0] } };
}

/** H7: the staff alert line of a media hand-off (copy.md §5.2 — staff-facing, Arabic): {key: line} */
export const MEDIA_LINE_KEYS = ['voice_failed', 'voice_too_long', 'voice_capped', 'id_document', 'image_failed', 'problem_photo', 'doc_booking', 'doc_other', 'doc_failed'];
export function parseMediaLines(md = read('docs/guest-hub/copy.md')) {
  const s = section(md, '## 5. Notices and other fixed replies');
  const i = s.indexOf('**5.2 ');
  if (i < 0) throw new Error('copy.md §5.2: the media hand-off lines are missing');
  const out = {};
  for (const r of tableRows(s.slice(i))) {
    if (!MEDIA_LINE_KEYS.includes(r[0])) continue;
    const q = allQuoted(r[1], '«', '»');
    if (q.length !== 1) throw new Error(`copy.md §5.2: ${r[0]} needs exactly one quoted line`);
    out[r[0]] = q[0];
  }
  for (const k of MEDIA_LINE_KEYS) if (!out[k]) throw new Error(`copy.md §5.2: ${k} is missing`);
  return out;
}

/** H7b: the fixed lines of teaching and removing by WhatsApp (copy.md §9.1 — staff-facing): {key: line} */
export const LEARN_LINE_KEYS = ['saved', 'saved_both', 'ask_replace', 'replaced', 'kept', 'removed', 'removed_n', 'remove_none', 'remove_n_none', 'remove_n_other',
  'not_allowed', 'other_branch', 'conflict_shared', 'room_price', 'offer', 'service_price', 'guest_detail', 'one_off', 'policy', 'not_a_fact', 'empty', 'teach_off', 'failed',
  'revised', 'intent_ask', 'intent_no', 'ok_ack', 'edit_ask', 'link_ask', 'rule_saved', 'rule_saved_part', 'rule_conflict', 'rule_owner', 'voice_failed',
  // H9 fix 4 (18 Nov 2026): the reply rules' own lines and the quick replies acting once
  'rule_saved_both', 'rule_removed', 'rule_removed_n', 'tap_already', 'tap_expired'];
export function parseLearnLines(md = read('docs/guest-hub/copy.md')) {
  const s = section(md, '### 9.1 Teaching and removing by WhatsApp');
  const out = {};
  for (const r of tableRows(s)) {
    if (!LEARN_LINE_KEYS.includes(r[0])) continue;
    const q = allQuoted(r[2] ?? '', '«', '»');
    if (q.length !== 1) throw new Error(`copy.md §9.1: ${r[0]} needs exactly one quoted line`);
    out[r[0]] = q[0];
  }
  for (const k of LEARN_LINE_KEYS) if (!out[k]) throw new Error(`copy.md §9.1: ${k} is missing`);
  return out;
}

/** 24 Dec 2026 (Ahmed): the Malay and Indonesian texts of docs/guest-hub/copy-ms-id.md — every table row
 *  «key | Arabic | English | Malay | Indonesian | status» (`<br>` = a line break; «—» = not sent in these languages) */
export function msIdRows(md = read('docs/guest-hub/copy-ms-id.md')) {
  const nl = (x) => x.replace(/<br>/g, '\n');
  return md.split('\n').filter((l) => /^\| (?!key \|)[a-z][a-z0-9_.-]* \|/.test(l)).map((l) => l.replace(/^\| | \|$/g, '').split(' | '))
    .filter((c) => c.length === 6).map(([key, ar, en, ms, id, status]) => ({ key, ar: nl(ar), en: nl(en), ms: nl(ms), id: nl(id), status }));
}
export function parseMsId(md) {
  const rows = md === undefined ? msIdRows() : msIdRows(md);
  const out = { copy: {}, names: {}, units: {}, comments: {} };
  for (const r of rows) {
    if (r.ms === '—' && r.id === '—') continue;
    const pair = { ms: r.ms, id: r.id };
    if (/^comment\./.test(r.key)) {
      const [, c, i] = r.key.split('.');
      const t = (out.comments[c] ??= { ms: [], id: [] });
      t.ms[Number(i)] = r.ms;
      t.id[Number(i)] = r.id;
    } else if (/^unit\./.test(r.key) || r.key === 'name.branch_label' || r.key === 'name.hotel_apartments') out.units[r.key.split('.')[1]] = pair;
    // the names and the website's lines are looked up by their English text (lang.ts → pick)
    else if (/^(name|room|bed|plan|line|reason|cancel)\./.test(r.key)) out.names[r.en] = pair;
    else out.copy[r.key] = pair;
  }
  return out;
}

/** 29 Dec 2026: the labels of the website's booking request handed to WhatsApp (content/ui.json → form.whatsapp_message, every
 *  language the site sends) — the assistant reads each field by its label (supabase/functions/_shared/hub/facts.ts) */
export function siteRequestLabels(ui = JSON.parse(read('content/ui.json'))) {
  const out = {};
  for (const l of ['ar', 'en']) {
    const f = ui[l].form;
    const labels = {};
    for (const line of f.whatsapp_message.split('\n')) {
      const m = /^(.+?):\s*\{(\w+)\}$/.exec(line.trim());
      if (m) labels[m[2]] = m[1];
    }
    for (const k of ['branch', 'room', 'check_in', 'check_out', 'adults', 'children', 'breakfast', 'name']) if (!labels[k]) throw new Error(`ui.json ${l}.form.whatsapp_message: no line for {${k}}`);
    out[l] = { labels, any_room: f.any_room, no_meals: f.meals_none };
  }
  return out;
}

/** what text.generated.json holds */
export function generated() {
  return { _note: 'Generated by scripts/hub-text-build.mjs from docs/guest-hub/copy.md and docs/guest-hub/prompts.md — do not edit; hub-copy-check fails when it is stale.', copy: parseCopy(), site_request: siteRequestLabels(), prompts: parsePrompts(), staff: parseStaffCopy(), media_lines: parseMediaLines(), learn_lines: parseLearnLines(), msid: { ...parseMsId(), system: codeBlocks(section(read('docs/guest-hub/prompts.md'), '## 12. Malay and Indonesian'))[0] } };
}
