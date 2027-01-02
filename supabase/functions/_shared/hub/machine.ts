/**
 * Guest Hub — layer 2, «decide» (session H5, 14 Nov 2026; spec §2.3 — every transition T1–T35, §2.5, §2.6).
 * A PURE function: no I/O, no clock, no randomness. The state lives in the database; the model never holds it.
 * decide(input) → the next state, the draft patch and an ordered list of actions for the executor (engine.ts). Every
 * branch names its transition(s) in `transitions`, and scripts/hub-machine-check.mjs has one case per transition plus
 * random sequences that keep the invariants (one open draft; «مع الفريق» silent; no booking without a confirm tap; a
 * cart message never answered).
 *
 * Skills (spec §1.5) come from the unit. H8 (16 Nov 2026) turns room_booking on for the branch units: a stay is collected
 * in the chat (branch, dates, guests, breakfast, the children's ages only with breakfast), quoted through the adapter as
 * photo cards (three at a time, «غرف أخرى»), the full name asked, the summary (version N) with «تأكيد الحجز» / «تعديل» /
 * «ليس الآن», and «تأكيد الحجز» on the current version books ONCE (hub_book_draft → submit_booking_sourced). Without the
 * skill, or while the branch's show_prices / instant_booking is off, the booking conversation of copy.md §4.0 (the quote
 * lines and the website's link) stays the fallback. hall_request / group_request stay off: their collected flow runs
 * without them (15 Nov 2026).
 */
import { deriveKind, type Understanding } from './understand.ts';
import type { NoticeKey } from './copy.ts';
import { agesComplete, CHAT_REQUEST_ONLY, quoteKey, roomsOf, sameQuoteKey, summaryHolds, summaryPendingKey, type DraftQuote, type TapButton } from './booking.ts';
import { addDaysIso, resolveStay } from './dates.ts';
import { mealChosen, parsePlanTap } from './meals.ts';
import { exampleNight, vaguePeriod } from './requests.ts';

export type State = 'none' | 'new' | 'inquiry' | 'collecting' | 'quoted' | 'awaiting_confirmation' | 'booked' | 'awaiting_payment' | 'human' | 'closed';
export const ASSISTANT_STATES: State[] = ['new', 'inquiry', 'collecting', 'quoted', 'awaiting_confirmation', 'booked'];

export interface Draft {
  id: string;
  /** package (18 Nov 2026): a celebration package ordered in the chat — the branch, the occasion's date, the room booking */
  kind: 'stay' | 'hall' | 'group' | 'table' | 'package' | 'extend';
  version: number;
  fields: Record<string, unknown>;
  quote?: Record<string, unknown> | null;
  summary_sent?: boolean;
}

export type Action =
  /** Ahmed, 27 Nov 2026 (the ads analysis — 36 guests stopped at the dates question): a room price asked without dates —
   *  «يبدأ من» per room type of the branch from the dashboard rate calendar (the lowest open rate of the next 30 nights,
   *  public.hub_from_prices; the code writes it, never the model), then the dates with four quick replies (hubt:…) */
  | { type: 'price_from'; branch: string; lines?: boolean; only?: string | string[] | null }
  /** 2 Jan 2027 (Ahmed): a period with no date («نهاية الأسبوع»، «نصف الأسبوع») — the prices of ONE night named as an example, then the
   *  line that asks for the arrival date and the nights (copy.md §4.21); never a date of the guest's stay */
  | { type: 'example_night'; fields: Record<string, unknown>; night: string }
  /** 2 Jan 2027 (Ahmed): more nights — the one question that gathers what the price needs, with the branch's room types as buttons */
  | { type: 'extend_details'; branch: string }
  /** … the extra nights priced from the rate calendar and the inventory (the hand-off follows with what was quoted) */
  | { type: 'extend_quote'; branch: string; room: string; from: string; until: string; ref: string | null; assumed: boolean }
  /** 2 Jan 2027 (Ahmed): when the guest arrives, or that they are on the way — the thanks, with the check-in line before 4:00 pm */
  | { type: 'arrival_noted' }
  /** an internal note for the team, without a hand-off */
  | { type: 'internal_note'; text: string }
  /** H11: the extension handed to reception with its date («سجّلنا طلب التمديد حتى {date}…») */
  | { type: 'extend_handed'; until: string }
  /** H11: the published photo of a room type (or the packages' page) — never a hand-off for a photo request alone */
  | { type: 'photos'; room: string | null; packages: boolean }
  /** mixed: the sourced question of a message that is also a stay / hall / group request — answered first, then the
   *  hand-off that follows it in the same decision takes the request (H6 gaps, Ahmed 14 Nov 2026) */
  | { type: 'answer'; topics: string[]; intents: string[]; branch: string | null; mixed?: boolean; nogap?: boolean; discount?: boolean }
  | { type: 'ask'; slots: string[]; again?: boolean }
  /** H6 pass 5 (Ahmed, 15 Nov 2026): a reply the model writes with no fact — small talk, one clarifying question, or the
   *  polite redirect for a message outside Armada's services; `buttons: 'quick'` adds the greeting's quick replies */
  /** problem_ack (H7): a problem photo — a short acknowledgement written by the model, then the hand-off notice */
  | { type: 'chat'; mode: 'chat' | 'clarify' | 'redirect' | 'problem_ack'; buttons?: 'quick' | null }
  /** H8: every bookable type that can take the party (or the one the guest named), quoted for the stay; `exclude`: a type
   *  that just sold out (T14) */
  | { type: 'quote'; lite?: boolean; exclude?: string[] }
  /** H8: up to three photo cards from `page` (+ «غرف أخرى»); `all` = also when no type is instant (after «سجّل طلب حجز»);
   *  `only` (6 Dec 2026): the one room type the guest named — its card alone */
  | { type: 'send_room_cards'; page?: number; all?: boolean; only?: string }
  /** the price flow (Ahmed, 6 Dec 2026): after the room-only cards, ONE message with the breakfast price per adult and per
   *  child from the dashboard Settings — with «مع الإفطار» / «بدون إفطار» while breakfast is not chosen, «شاملة الإفطار» once
   *  it is; a typed booking request (item 3) also gets its details and the prefilled website link in the same message */
  | { type: 'breakfast_prompt' }
  /** plain (1 Jan 2027): the same summary as plain text with «إن لم يظهر لك الزر، اكتب كلمة «تأكيد» …» — the button does not show for the guest */
  | { type: 'send_summary'; version: number; plain?: boolean }
  /** lookup: a tap on a summary whose draft is no longer open — the database answers its reservation or stale, never a new one */
  | { type: 'book'; draft_id: string; version: number; lookup?: boolean }
  | { type: 'partner_enquiry'; kind: 'hall' | 'group' }
  /** 15 Nov 2026 (Ahmed): a detail added to a group or hall request already sent («أكثر من ٥ غرف», a date, a name) —
   *  that request updated, a short fixed acknowledgement, never a new hand-off and never «أيضًا» */
  | { type: 'request_update'; kind: 'hall' | 'group'; route: 'sales' | 'reception'; fields: Record<string, unknown> }
  /** H9 fix 3 (Ahmed, 17 Nov 2026): the dates the resolver could not settle — ONE short question showing the candidate(s)
   *  (copy.md §2); `pending` = the dates a «نعم» / «hubd:yes» accepts */
  | { type: 'dates_question'; why: string; status: string; candidates: string[]; pending?: { check_in: string | null; check_out: string | null } | null; hijri?: boolean;
      /** 1 Jan 2027: a written date against the weekday beside it — the two stays as buttons, the written one first */
      pairs?: { check_in: string; check_out: string | null }[] }
  | { type: 'fixed'; key: string; buttons?: 'quick' | 'dates' | 'team' | null; vars?: Record<string, string | number> }
  /** «باقات بسعر خاص» (Ahmed, 18 Nov 2026): the details of a package order still missing — asked in ONE fixed message
   *  (copy.md §5: the lead, then the branch, the occasion's date, the room booking) */
  | { type: 'package_ask'; missing: ('branch' | 'date' | 'booking')[]; package: string | null; branch_default?: string | null }
  /** 26 Dec 2026 (Ahmed — one shared state): a package named while a room is being booked is kept with that booking — one line
   *  (the package, the occasion's date, its price on that date), then the stay goes on */
  | { type: 'package_noted'; package: string | null; date: string | null }
  | { type: 'booking_status'; ref: string }
  /** 6 Dec 2026 (Ahmed): «أبي ألغي حجزي» on a branch number — the confirmation with «نعم، ألغِ الحجز» / «لا، أبقِ الحجز»
   *  for each booking of this number (cancel.ts); wa-automation acts on the tap (public.hub_cancel_booking) */
  | { type: 'cancel_offer'; refs: string[] }
  /** 6 Dec 2026 (Ahmed): a reference the guest typed that is not on their number → a cancellation request, never the details */
  | { type: 'cancel_foreign'; ref: string }
  /** 29 Dec 2026 (Ahmed): the first message could not be opened — the approved line with the four date quick replies */
  | { type: 'unopened_first' }
  /** 29 Dec 2026: the price asked again once the stay is quoted — the totals repeated in words (the chosen room, or every room
   *  shown); never a reference to a summary that was not sent */
  | { type: 'price_repeat'; room?: string | null }
  /** 1 Jan 2027: the smallest / largest / cheapest of the rooms shown, by their size and total */
  | { type: 'compare'; by: ('small' | 'large' | 'cheap')[] }
  /** 1 Jan 2027: «اليوم فقط» — one more night, the departure tomorrow: one question with its date */
  | { type: 'extend_confirm'; until: string }
  /** 29 Dec 2026: the price of ONE room for the stay's dates — several rooms before the team takes the request, or the dates
   *  known and the guests not yet: each bookable type, or the one named */
  | { type: 'stay_prices'; fields: Record<string, unknown>; only?: string | string[] | null; per_room?: boolean }
  /** 29 Dec 2026: by the hour, or in and out the same day — rooms are booked by the night only, said once; `ask` = with the
   *  four date quick replies for one night */
  | { type: 'night_only'; ask: boolean }
  /** 29 Dec 2026: «عدد 2» — rooms or guests? */
  | { type: 'count_question'; count: number }
  | { type: 'handoff'; reason: string; notice: NoticeKey | null; priority?: 'high'; note: { intent: string; slots: Record<string, unknown>; stopped: string } }
  /** H6c (Ahmed, 15 Nov 2026): «بانتظار موظف» — a second thing the assistant cannot answer joins the SAME waiting hand-off:
   *  a short acknowledgement written by the model (never the fixed notice again), a note line, no new staff alert */
  | { type: 'handoff_add'; reason: string; priority?: 'high'; note: { intent: string; slots: Record<string, unknown>; stopped: string } }
  /** 26 Dec 2026 (Ahmed): while the team holds the conversation — at most once an hour: 'waiting' the «still with the team»
   *  line, 'added' the «added to your request» line, 'sorry' an apology for the wait with the first line; staff alerted again */
  | { type: 'team_ack'; kind: 'waiting' | 'added' | 'sorry' }
  | { type: 'transfer'; unit: string }
  /** H9 (16 Nov 2026): the guest's answer to the departure check — recorded on «قائمة المغادرين» (leave → the review
   *  request at 19:00; extend → no review), then the fixed reply of copy.md §5 */
  | { type: 'departure'; choice: 'leave' | 'extend' }
  /** H10 (Ahmed, 18 Nov 2026): «لماذا أُلغي حجزي؟» — the recorded reason's guest phrase with one apology (copy.md §4.4) */
  | { type: 'cancel_reason'; ref: string }
  /** H10: the alternatives of a cancelled stay — the same dates at the same property as cards, then the other property,
   *  then other dates (the engine only) */
  | { type: 'alternatives' }
  | { type: 'tag_order' }
  | { type: 'close' }
  | { type: 'noop' };

export type Event =
  /** the guest's turn: the understanding (null = failed), or a media / cart / button message */
  | { type: 'guest'; understanding: Understanding | null; kind: 'text' | 'media' | 'button' | 'reaction' | 'sticker' | 'unsupported'; button_id?: string | null; cart?: boolean;
      /** H9 fix 3: the message is a plain yes («نعم», «إيه», «صح», "yes") — accepts dates waiting for a confirm */
      affirm?: boolean;
      /** 1 Jan 2027: one of the turn's files is a CV */
      cv?: boolean;
      /** H7: a voice note or an image that did not become text (media.ts → MediaRoute); absent = the media notice (a video, a
       *  file, a location, a contact, or a voice note / image while its switch is off) */
      media?: { reason: string; priority?: 'high'; ack?: boolean } | null;
      /** H10 (18 Nov 2026): what code reads in the guest's own words (engine.ts → turnFlags) */
      flags?: TurnFlags | null;
      /** 7 Dec 2026: the media is a voice note (the team listens; never «write it as text») */
      voice?: boolean }
  | { type: 'tap'; button: TapButton; draft_id: string; version: number; room?: string; page?: number; rooms?: number;
      /** 2 Jan 2027: what the guest wrote beside the button, in the same turn */
      understanding?: Understanding | null }
  | { type: 'book_result'; result: 'confirmed' | 'request' | 'price_changed' | 'sold_out' | 'not_bookable' | 'not_instant' | 'already' | 'stale' | 'limit' | 'incomplete' | 'rooms_short' | 'error'; others?: boolean; room?: string; free?: number }
  | { type: 'answer_result'; ok: boolean; partial?: boolean }
  /** 6 Dec 2026: a reference typed from another number could not become a request (not found, the guest's own past booking) */
  | { type: 'cancel_result'; ok: boolean }
  | { type: 'guard_failed' }
  | { type: 'staff_take_over' }
  | { type: 'echo' }
  | { type: 'release'; window_open: boolean }
  | { type: 'human_timeout'; guest_waiting: boolean }
  | { type: 'idle_timeout' }
  | { type: 'staff_close' }
  | { type: 'payment_link'; tap_enabled: boolean }
  | { type: 'kill'; reason: 'assistant_off' | 'unit_off' | 'budget_cap' | 'api_credit' | 'rate_limit' }
  | { type: 'cancel_word'; active_booking: boolean }
  | { type: 'cancel_answer'; choice: 'offers' | 'booking' }
  | { type: 'cancel_timeout' };

/** H10: read by code from the guest's words (engine.ts → turnFlags), never by the model alone */
export interface TurnFlags {
  /** 30 Dec 2026 (Ahmed): a bare thank-you or «ok» — the only typed words that may get no reply (context.ts bareAck) */
  bare_ack?: boolean;
  /** 30 Dec 2026 (450fcd86): the price of other days than the stay's, none of them named («في أيام الأسبوع») */
  other_days?: boolean;
  /** 1 Jan 2027 (Ahmed's five assistant fixes — context.ts): the whole message is «اليوم فقط» / «فقط»; a question whether a change to a
   *  package is possible or changes its price; a package asked about, not ordered; the smallest / largest / cheapest of the
   *  rooms shown; another booking besides the guest's own */
  today_only?: boolean;
  /** «ليلة واحدة», «يوم واحد»: one more night, its length stated — nothing to confirm */
  one_night?: boolean;
  only_word?: boolean;
  package_change?: boolean;
  package_asks?: boolean;
  compare?: ('small' | 'large' | 'cheap')[];
  new_stay?: boolean;
  /** Ahmed, 7 Dec 2026: the booking ref the guest reply names after booking_found_many (context.ts pickBooking) */
  booking_pick?: string | null;
  /** a payment question: method, bank transfer, account details, refunds, deposits, payment confirmation */
  payment?: boolean;
  /** an invoice or receipt */
  invoice?: boolean;
  /** a message that is only a link */
  link_only?: boolean;
  /** why a booking or request was cancelled */
  cancel_why?: boolean;
  /** a discount question */
  discount?: boolean;
  /** a room's price asked among other questions («كم سعر الغرفة لشخصين؟ والبوفيه شامل؟») */
  room_price?: boolean;
  /** the guest's short answer to a departure question: leaving («خروج», «خرجت», «طالع», «بمشي») or extending («تمديد») */
  departure_word?: 'leave' | 'extend' | null;
  /** H11: a change to a booking the guest already has («عندي حجز … أبي أقدّمه») — the team, never room cards */
  change_existing?: boolean;
  /** H11: photos or a video asked for */
  photos?: boolean;
  /** H11: the guest wants only a room — no packages offered */
  room_only?: boolean;
  /** H11: a room-phone extension asked */
  room_phone?: boolean;
  other_extension?: boolean;
  /** 6 Dec 2026: the guest objects to a price or refers to a price the team sent earlier (context.ts) */
  price_objection?: boolean;
  /** the message holds a question (a question mark, or a question word) */
  question?: boolean;
  /** 7 Dec 2026 (Ahmed): a lunch or dinner price asked (context.ts) — outside a stay's meal plans, reception's */
  meal_price?: boolean;
  /** the review of 7 Dec 2026: «عندي حجز» — a booking the guest says they have (bc369395) */
  has_booking?: boolean;
  /** the review of 7 Dec 2026: an automated reply of another business, or the same text 3 times (7c4e40fd) */
  auto_reply?: boolean;
  /** 29 Dec 2026: the nights we took refused; an approximate price; a service's own price asked */
  /** one number alone («١») */
  bare_number?: number | null;
  denies_nights?: boolean;
  approx?: boolean;
  service_price?: boolean;
  /** 29 Dec 2026: the guest cannot name a day yet («يوم بيوم»، «مو واضح متى») */
  open_ended?: boolean;
  /** the review of 7 Dec 2026: the ads' prefilled «أبغى أعرف الأسعار…» (9ae47a4c) */
  ads_prefill?: boolean;
  /** Ahmed, 7 Dec 2026: the guest says they are a company, a travel agency or an Umrah office, or asks for contract / B2B rates */
  b2b?: boolean;
  /** 24 Dec 2026 (Ahmed): a wish to become partners («نبغى نعمل شراكة معاكم»، "partnership") — context.ts partnerWords */
  partnership?: boolean;
  /** 24 Dec 2026: the guest names a group in this turn or earlier in the episode (engine.ts), or says they are a family */
  group_words?: boolean;
  family?: boolean;
  /** S14 (24 Dec 2026): a room feature named without a type — the types whose key carries it */
  room_feature?: 'jacuzzi' | 'balcony' | null;
  /** 29 Dec 2026: a suite asked for in general («كم سعر الجناح؟») */
  suites?: boolean;
  /** 26 Dec 2026 (Ahmed): «ما رديتوا علي، لسه أنتظر» — an apology for the wait, never «سوء الفهم» (context.ts waitingWords) */
  waiting_complaint?: boolean;
  /** 26 Dec 2026: the guest writes to a staff member by name («يا أحمد»، "is it Ahmed?") — the team's while it holds the chat */
  staff_named?: boolean;
  /** 26 Dec 2026: a couple (honeymoon, newlyweds, an anniversary) — king-bed rooms before twin rooms */
  couple?: boolean;
  /** 29 Dec 2026 (Ahmed — the review of 26–29 Dec; context.ts): the price asked with no service named («كم السعر؟») */
  bare_price?: boolean;
  /** the guest says the price is too high — never asked for a name after it */
  too_expensive?: boolean;
  /** the guest will check and come back («أشوف أوضاعي ثم أؤكد») */
  later?: boolean;
  /** the guest drops the enquiry («كنسل») */
  drop?: boolean;
  /** the guest says we misunderstood — the only case of «نعتذر عن سوء الفهم» */
  misread?: boolean;
  /** «؟؟» alone */
  nudge?: boolean;
  /** a stay by the hour, or in and out the same day */
  day_use?: boolean;
  /** «عدد 2» with no noun — rooms or guests? */
  count?: number | null;
  /** a plain «لا» */
  no?: boolean;
  /** the message names a booking («الحجز») */
  names_booking?: boolean;
  /** 2 Jan 2027 (Ahmed — the live review of 1–2 Jan; requests.ts): a person asked for anywhere in the turn */
  asks_staff?: boolean;
  /** a lost or forgotten item, and what the guest said of it so far */
  lost?: boolean;
  lost_info?: { item: string | null; check_in: string | null; check_out: string | null; place: string | null; name: string | null } | null;
  /** more nights asked for, and the dates given for them */
  extend?: boolean;
  extend_span?: { from: string | null; until: string | null; nights: number | null } | null;
  hours?: boolean;
  /** only an arrival time, or «أنا في الطريق» — the minutes of the day and the words */
  arrival_only?: boolean;
  arrival_at?: { minutes: number; text: string } | null;
  /** «ما حجزت», «الرقم غلط» */
  not_booked?: boolean;
  wrong_number?: boolean;
  /** a question about the contract link */
  asks_link?: boolean;
  /** two room types or more named in one question */
  named_types?: string[] | null;
}
/** H10: a booking the guest's phone holds, with what the claim knows of it (the context of every reply) */
export interface GuestBooking {
  /** 16 Dec 2026: the rooms of a multi-room booking */
  rooms?: number | null;
  ref: string;
  status: string;
  branch: string;
  check_in: string;
  check_out: string;
  room?: string | null;
  adults?: number | null;
  children?: number | null;
  breakfast?: string | null;
  cancel_reason_code?: string | null;
  cancelled_at?: string | null;
  source?: string | null;
}

export interface Context {
  /** Ahmed, 27 Nov 2026: «السعر أولًا» (settings hub_price_first) — «يبدأ من» before the dates question */
  price_first?: boolean;
  /** Ahmed, 16 Dec 2026 (docs/whatsapp-ads-funnel-2026-12.md): the conversation started from an ad (its referral) — the first
   *  stay reply is the dates question with its quick replies; «يبدأ من» never comes before it */
  ad?: boolean;
  /** S1: 'brand' = «السوشيال» (both branches; the conversation's branch once named, else unit_branch is null) */
  unit_kind: 'branch' | 'dining' | 'brand';
  /** 6 Dec 2026: the team (the inbox or the branch phone) sent a price in this conversation — a guest who objects to a price
   *  or refers to the team's goes to the team, never negotiated */
  team_quoted?: boolean;
  /** S1: Instagram / Messenger — no phone is known, the booking asks the mobile number before the summary */
  needs_phone?: boolean;
  /** H11: our last message was the unsupported-type question and the guest sent nothing readable since */
  prev_unsupported?: boolean;
  /** 29 Dec 2026: a message that cannot be opened came within a minute of one the guest sent that can (or of a button press) */
  beside_readable?: boolean;
  /** 29 Dec 2026: the unopened first message got its line — the ad's dates question went with it */
  unopened_told?: boolean;
  /** the review of 7 Dec 2026: our last message asked the guest to write a media message's request as text */
  prev_media_ask?: boolean;
  /** the review of 7 Dec 2026: our last message said no booking is on this number and asked for its details */
  prev_booking_lookup?: boolean;
  /** 29 Dec 2026: our last message was the follow-up after the room cards or the packages — a plain «لا» answers it */
  prev_followup?: boolean;
  /** 1 Jan 2027: the booking summary is the last message we sent (false = something came after it; absent = as if it were) */
  summary_last?: boolean;
  /** 29 Dec 2026: our last message asked «… هل هذا صحيح؟» about the dates */
  prev_dates_confirm?: boolean;
  /** 29 Dec 2026: the conversation waits for the team (T36) — the guest's words are read beside that request */
  held?: boolean;
  /** 29 Dec 2026: this episode already has a reply of ours (an enquiry that «كنسل» drops) */
  enquiry_open?: boolean;
  /** 29 Dec 2026: «by the night only» was already said in this conversation */
  night_told?: boolean;
  /** 29 Dec 2026: the hand-off notice went a moment ago and is still our last message */
  just_handed?: boolean;
  /** Ahmed, 7 Dec 2026: our last message listed the guest's upcoming bookings (booking_found_many) */
  prev_booking_many?: boolean;
  /** H11: the guest's booking request still waiting for reception (status request, not ended): its ref */
  pending_request?: string | null;
  unit_branch: string;
  skills: string[];
  show_prices: boolean;
  /** 3 Dec 2026: «إظهار الأسعار» per branch (settings show_prices), read by «السوشيال» — see pricesShown */
  prices_by_branch?: Record<string, boolean> | null;
  /** H8: the branch's «الحجز الفوري» switch — off keeps the booking link of copy.md §4.0 as the fallback */
  instant_booking?: boolean;
  window_open: boolean;
  failed_understandings: number;
  failed_max: number;
  out_of_scope: number;
  out_of_scope_max: number;
  group_min_rooms: number;
  /** 24 Dec 2026: the most guests one bookable room type takes (its own beds, both branches) — how many rooms a group needs */
  max_capacity?: number | null;
  /** S14 (Ahmed, 24 Dec 2026): where each room type exists and where it can be booked, from the dashboard's rooms («الغرف») */
  room_sites?: Record<string, { exists: string[]; bookable: string[] }>;
  /** 16 Dec 2026 (Ahmed — DECISIONS.md «Multi-room booking in the assistant»): 2 … group_min_rooms − 1 rooms of ONE type are
   *  booked in the chat as one request (settings hub_multi_room, OFF until he approves the texts) */
  multi_room?: boolean;
  /** topic → licence mode (shadow · auto · blocked) */
  licences: Record<string, string>;
  always_handoff: string[];
  /** the guest's own bookings (same phone) */
  bookings: GuestBooking[];
  /** H10: a confirmed booking whose check-out is today or later (the only time an appointment line may be written) */
  confirmed_upcoming?: boolean;
  /** H10: the latest booking cancelled in the last 7 days whose check-in is today or later */
  recent_cancel?: GuestBooking | null;
  /** H10: a staff or phone message in the last 3 hours asked about leaving or extending («خروج ولا تمديد؟») */
  staff_departure_q?: boolean;
  /** the first outbound message of the episode */
  first_reply: boolean;
  /** H6 pass 5: the episode's last message is ours (a bare acknowledgement after it needs no reply) */
  last_from_us?: boolean;
  /** 30 Dec 2026: the language this reply is written in — a price list sent in another one is no answer to this guest */
  reply_language?: string;
  /** state before «مع الفريق» (T24) */
  state_before_human?: State | null;
  /** H6c: the half of «مع الفريق» — 'waiting' («بانتظار موظف»: handed, no staff reply yet — the assistant keeps answering
   *  what it can), 'resume' (a staff reply, then no staff message for the branch's «عودة المساعد» minutes — the guest's
   *  message resumes the assistant), null («مع موظف» — silent) */
  human_phase?: 'waiting' | 'resume' | null;
  draft_open?: boolean;
  /** H9: a departure check (stay_checkout_check) sent this morning and not answered yet — its row and Nazeel number */
  departure?: { id: string; ref: string } | null;
  /** today in Asia/Riyadh (YYYY-MM-DD) — the 24-hour notice of a package order; the clock's day when absent */
  /** 26 Dec 2026: the occasion's day the guest gave earlier in the conversation (engine.ts occasionOf) */
  occasion_date?: string | null;
  /** 1 Jan 2027: one of our last two messages is the extension's own (its date question, its confirmation, its hand-off line) */
  extend_open?: boolean;
  /** 1 Jan 2027: our last message is the extension's date question */
  extend_just_asked?: boolean;
  /** 2 Jan 2027 (Ahmed): we asked about a lost item and the team has not been told yet; the contract link went from the branch's phone; our
   *  last message is a question */
  lost_open?: boolean;
  contract_link?: boolean;
  last_asks?: boolean;
  /** 1 Jan 2027: our last message already named the guest's own booking («وجدنا حجزك رقم…») */
  own_named?: boolean;
  today?: string;
}

export interface DecideInput {
  state: State;
  event: Event;
  draft: Draft | null;
  ctx: Context;
}

export interface Decision {
  next: State;
  actions: Action[];
  transitions: string[];
  draft_patch?: { kind: Draft['kind']; fields: Record<string, unknown> } | null;
  draft_close?: 'abandoned' | 'superseded' | 'confirmed' | null;
  /** the open draft of another kind (or of a booked stay) is superseded before the patch: one open draft per episode */
  draft_replace?: boolean;
  failed: 'reset' | 'inc' | 'keep';
  out_of_scope_inc?: boolean;
  reason?: string;
  priority?: 'high';
  tags_add?: string[];
  /** the profile's marketing hold (T32 sets, T33/T34 lift) */
  hold?: 'set' | 'lift' | null;
  optout?: boolean;
  /** H6c: the turn resumed the assistant after a staff reply (T38) */
  resumed?: boolean;
  /** H6c: «بانتظار موظف» — where the assistant's flow stands while the hand-off waits (state_before_human) */
  resume_state?: State | null;
  /** H9 fix 3: the guest was annoyed with the conversation — the reply opens with one short apology (copy.md §2) */
  /** 26 Dec 2026: 'wait' = the guest is still waiting for an answer — an apology for the wait, not for a misunderstanding */
  apology?: boolean | 'wait';
}

const MEDIA_NOTICE = 'media' as const;
const STAY_INTENTS = ['stay_booking', 'availability_question'];
const STAY_SLOTS_ORDER = ['branch', 'check_in', 'room_type', 'adults', 'extra_beds', 'breakfast', 'child_ages', 'guest_name'];
const QUESTION_INTENTS = ['facility_question', 'policy_question', 'location_question', 'offer_question', 'eyab_question', 'payment_question', 'stay_service_request',
  'dining_menu', 'price_question', 'other', 'booking_status'];

/** topics a stay, hall or group hand-off takes with it: what is left of the message is a question with a source */
// H10 (77c66f9e): early_late is no longer taken by the request — «أحجز اليوم والدخول بدري؟» answers the early check-in from
// its card in the same reply that asks for what the stay still needs
const REQUEST_TOPICS = new Set(['booking_new', 'price', 'availability', 'groups_corporate', 'umrah', 'extension', 'booking_status', 'greeting', 'thanks_closing',
  'occupancy']);
/** topics a staff request's sourced answer leaves out (H6 pass 5) */
const STAFF_SKIP = new Set(['booking_new', 'price', 'availability', 'booking_status', 'greeting', 'thanks_closing', 'occupancy', 'complaint']);
/** a price question about the rooms themselves (H6 gaps: the breakfast, a coffee, the laundry or the website's price is a
 *  question with its own source, never the room list). H9 fix 3 (Ahmed, 17 Nov 2026): it is quoted ONLY for dates — no
 *  «يبدأ من», no lowest price: the dates and the guests are asked, then the stay is quoted by the website's engine */
const ROOM_PRICE_TOPICS = new Set(['price', 'booking_new', 'room_types', 'availability', 'occupancy']);
const PLACE_TOPICS = new Set(['location_directions', 'branch_info', 'distances', 'nearby_attractions', 'branch_compare']);
/** the guest's words about the time (prompts.md §1 rule 4 / 21): an early arrival, never a late departure */
const EARLY_RE = /early|earlier|مبكر|بدري|قبل موعد|قبل وقت|before check.?in/i;
const ARRIVE_RE = /arriv|check.?in|أوصل|نوصل|اوصل|وصول|الوصول|أدخل|ادخل|دخول|الدخول|نجي|أجي|اجي/i;
const LEAVE_RE = /late|later|check.?out|leave|متأخر|تأخير|أطلع|اطلع|نطلع|خروج|الخروج|مغادرة|المغادرة|أغادر|اغادر/i;
export const earlyArrival = (datesText: string | null | undefined): boolean => {
  const s = String(datesText ?? '');
  return EARLY_RE.test(s) || (ARRIVE_RE.test(s) && !LEAVE_RE.test(s));
};
/** the topics of a mixed message the answer takes (the request's own topics stay with the hand-off) */
export const answerTopics = (u: Understanding): string[] => u.topics.filter((k) => !REQUEST_TOPICS.has(k));

/** the licence a reply of these topics carries (spec §2.10): the MOST restrictive among ALL the turn's topics, never the
 *  first or the main one — «للفريق دائمًا» (blocked) over «بموافقة الفريق» (shadow) over «رد تلقائي» (auto); a turn with no
 *  topic, or a topic with no licence row, is shadow (H6 pass 3, Ahmed 14 Nov 2026: «بكم غسيل الملابس؟» = laundry + price
 *  must never go by itself while laundry is shadow) */
export type LicenceMode = 'auto' | 'shadow' | 'blocked';
export function replyLicence(topics: string[], licences: Record<string, string>): LicenceMode {
  if (!topics.length) return 'shadow';
  if (topics.some((k) => licences[k] === 'blocked')) return 'blocked';
  return topics.every((k) => licences[k] === 'auto') ? 'auto' : 'shadow';
}

const isAssistant = (s: State) => ASSISTANT_STATES.includes(s);

/** «إظهار الأسعار» for this answer (3 Dec 2026 — DECISIONS.md 2026-12-03 «Guest Hub: prices per branch on «السوشيال»»).
 *  A branch or dining unit keeps its own switch (ctx.show_prices). «السوشيال» (no branch of its own) reads the branch the
 *  guest chose — or the conversation's —, and while none is chosen yet the prices show when at least one branch shows
 *  them (the branch is asked next and checked then); on 30 Nov 2026 one branch switched off sent every price question of
 *  «السوشيال» to the team */
export function pricesShown(ctx: Pick<Context, 'unit_kind' | 'show_prices' | 'prices_by_branch'>, branch?: unknown): boolean {
  const m = ctx.prices_by_branch;
  if (ctx.unit_kind !== 'brand' || !m || typeof m !== 'object') return ctx.show_prices;
  if (branch === 'airport-road' || branch === 'shafa-road') return m[branch] === true;
  return m['airport-road'] === true || m['shafa-road'] === true;
}
const oneBranch = (b: unknown): string | null => (b === 'airport-road' || b === 'shafa-road' ? b : null);
type Note = { intent: string; slots: Record<string, unknown>; stopped: string };
const handoff = (reason: string, notice: NoticeKey | null, note: Note, priority?: 'high'): Action => ({ type: 'handoff', reason, notice, note, ...(priority ? { priority } : {}) });

/** what the understanding extracted, for the hand-off note (spec §2.6 «يريد: …») — never guest words */
export function noteSlots(u: Understanding | null): Record<string, unknown> {
  if (!u) return {};
  const s: Record<string, unknown> = {};
  for (const k of ['branch', 'check_in', 'check_out', 'nights', 'room_type', 'adults', 'children', 'child_ages', 'extra_beds', 'breakfast', 'rooms_count', 'booking_ref', 'extra_request'] as const) {
    if (u[k] !== null && u[k] !== undefined) s[k] = u[k];
  }
  return s;
}

/** the stay slots still missing, in the booking form's order (T8: at most two per message) */
export function missingSlots(fields: Record<string, unknown>): string[] {
  const m: string[] = [];
  for (const k of STAY_SLOTS_ORDER) {
    if (k === 'check_in') {
      if (!fields.check_in || !fields.check_out) m.push('dates');
      continue;
    }
    if (k === 'child_ages') {
      if (Number(fields.children ?? 0) > 0 && fields.breakfast === 'with' && !Array.isArray(fields.child_ages)) m.push('child_ages');
      continue;
    }
    if (k === 'extra_beds') continue;
    if (fields[k] === null || fields[k] === undefined || fields[k] === '') m.push(k);
  }
  return m;
}

/** the extra requests of the conversation in one line (≤ 300), a repeated one once */
export function joinExtra(prev: unknown, next: string): string {
  const p = typeof prev === 'string' ? prev.trim() : '';
  if (!p) return next;
  return p.includes(next) ? p : `${p}؛ ${next}`.slice(0, 300);
}

/** 24 Dec 2026 (Ahmed — the guest was asked again for what they had written): what the guest gave for a stay follows into the
 *  group request and back, until that request is sent; the hall takes the name and the contact only (its date is its own) */
const isoDay = (v: unknown): string | null => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
/** 26 Dec 2026 (Ahmed — one shared state): the package kept on a stay — its name, the occasion's date (the day given for it
 *  inside the stay, else the arrival) — as the line every hand-off note and the booking carry */
export function syncPackage(f: Record<string, unknown>): Record<string, unknown> {
  if (!f._pkg_on) return f;
  const ci = isoDay(f.check_in);
  const co = isoDay(f.check_out);
  let d = isoDay(f._pkg_date);
  // 29 Dec 2026 (f4e0fefe — an order for 1 January, then a stay of 31 December until 1 January at that day's price): a night of the
  // stay, never its check-out day
  if (d && ci && (d < ci || (co && d >= co))) d = null;
  f._pkg_date = d;
  f.package_request = [typeof f._pkg === 'string' && f._pkg ? f._pkg : 'باقة لم تُحدَّد', d ?? ci].filter(Boolean).join(' — ');
  return f;
}
/** a package order that turns into a stay: the branch, the occasion's date as the arrival, the nights and guests given with
 *  it — also once the order reached reception (the room is quoted from there, nothing asked again) */
function fromPackage(d: Draft): Record<string, unknown> {
  const p = d.fields;
  const date = isoDay(p.date);
  const keep = Object.fromEntries((['nights', 'adults', 'children', 'child_ages'] as const).filter((k) => p[`_${k}`] !== null && p[`_${k}`] !== undefined).map((k) => [k, p[`_${k}`]]));
  return { ...(oneBranch(p.branch) ? { branch: p.branch } : {}), ...keep, ...(date ? { check_in: date, _pkg_date: date } : {}),
    ...(date && Number(p._nights ?? 0) > 0 ? { check_out: addDaysIso(date, Number(p._nights)) } : {}),
    _pkg_on: true, ...(typeof p.package === 'string' && p.package ? { _pkg: p.package } : {}), ...(p._routed ? { _pkg_routed: true } : {}) };
}
const CARRY = ['branch', 'check_in', 'check_out', 'nights', 'adults', 'children', 'child_ages', 'guest_name', 'phone', 'organisation', 'extra_request', '_group', '_family'];
export function carryFields(d: Draft | null, state: State, to: 'stay' | 'group' | 'hall'): Record<string, unknown> {
  if (d && state !== 'booked' && d.kind === 'package' && to === 'stay') return syncPackage(fromPackage(d));
  if (!d || state === 'booked' || d.kind === to || !(d.kind === 'stay' || d.kind === 'group') || d.fields._routed) return {};
  const keys = to === 'hall' ? ['branch', 'guest_name', 'phone', 'organisation', 'extra_request'] : CARRY;
  return Object.fromEntries(keys.filter((k) => d.fields[k] !== null && d.fields[k] !== undefined).map((k) => [k, d.fields[k]]));
}

/** 24 Dec 2026 (Ahmed): a group by its size — the existing rule (5 rooms or more → sales, hub_group_min_rooms) applied to the
 *  guests: a group that needs that many rooms even in the largest type. Only when the guest calls it a group; a family is
 *  never a group by its headcount (Ahmed, 7 Dec 2026), and a stated room count decides alone */
export function groupBySize(adults: number, ctx: Pick<Context, 'max_capacity' | 'group_min_rooms'>): boolean {
  const cap = Number(ctx.max_capacity ?? 0);
  return cap > 0 && adults > 0 && Math.ceil(adults / cap) >= Math.max(2, Number(ctx.group_min_rooms || 5));
}

/** S14 (Ahmed, 24 Dec 2026): the one branch that has the room type (and books it) when it is not the branch at hand */
export function otherBranchOnly(room: unknown, here: unknown, ctx: Pick<Context, 'room_sites'>): string | null {
  if (typeof room !== 'string' || !room || room === 'any') return null;
  const s = ctx.room_sites?.[room];
  if (!s || s.exists.length !== 1 || s.exists[0] === here || !s.bookable.includes(s.exists[0])) return null;
  return s.exists[0];
}
/** the types whose key carries a feature the guest named («غرفة بجاكوزي») — all of them at one branch → that branch */
function featureSite(feature: string, ctx: Pick<Context, 'room_sites'>): { branch: string; room: string } | null {
  const keys = Object.keys(ctx.room_sites ?? {}).filter((k) => k.includes(feature) && ctx.room_sites![k].bookable.length);
  const at = [...new Set(keys.flatMap((k) => ctx.room_sites![k].exists))];
  return keys.length && at.length === 1 ? { branch: at[0], room: keys[0] } : null;
}
/** S14: a stay for a room type that only the other branch has goes on there, in the same conversation: the stay's branch
 *  becomes that branch (its cards, prices and instant booking), one short line says so, once; the guest who names the first
 *  branch again, or a type it has, is back at it. `fields` is changed in place. */
export function crossBranch(ctx: Context, u: Understanding | null, flags: TurnFlags | null | undefined, fields: Record<string, unknown>): Action[] {
  if (!ctx.room_sites || !u) return [];
  const home = typeof fields._cross_from === 'string' ? fields._cross_from : null;
  const named = u.room_type && u.room_type !== 'any' ? u.room_type : null;
  const feature = !named ? flags?.room_feature ?? null : null;
  if (named) fields._match = null;
  if (home && fields.branch !== home) {
    const back = named ? !otherBranchOnly(named, home, ctx) && !!ctx.room_sites[named]?.exists.includes(home) && u.branch !== fields.branch
      : u.branch === home && !feature;
    if (back) {
      fields.branch = home;
      fields._cross_from = null;
      fields._match = null;
      if (!named) fields.room_type = 'any';
    }
  }
  let at = otherBranchOnly(named ?? fields.room_type, fields.branch, ctx);
  let room = String(named ?? fields.room_type ?? '');
  if (feature) {
    const f = featureSite(feature, ctx);
    if (f) {
      fields._match = feature;
      fields.room_type = 'any';
      at = f.branch !== fields.branch ? f.branch : null;
      room = f.room;
    }
  }
  if (!at) return [];
  const from = typeof fields.branch === 'string' && fields.branch ? fields.branch : null;
  fields.branch = at;
  fields._cross_from = from;
  // a social conversation with no branch yet: the type's own branch, nothing to explain about another one
  return [{ type: 'fixed', key: 'room_other_branch', vars: { room, branch: at, feature: fields._match ? String(fields._match) : '' } }];
}

function mergeFields(f: Record<string, unknown>, u: Understanding, unitBranch: string | null, kind: 'branch' | 'dining' | 'brand'): Record<string, unknown> {
  const out: Record<string, unknown> = { ...f };
  // S1: a brand unit takes the branch the guest names, else the conversation's (unitBranch), else asks
  if (!out.branch) out.branch = kind === 'branch' ? unitBranch : u.branch && u.branch !== 'both' ? u.branch : kind === 'brand' ? unitBranch || null : null;
  // S1: the mobile number the guest wrote on Instagram / Messenger (engine: phoneFromText)
  const ph = (u as unknown as { phone?: string | null }).phone;
  if (typeof ph === 'string' && /^\+[1-9][0-9]{7,14}$/.test(ph)) out.phone = ph;
  for (const k of ['check_in', 'check_out', 'nights', 'room_type', 'breakfast', 'adults', 'children', 'child_ages', 'extra_beds', 'guest_name', 'rooms_count',
                   'organisation', 'layout', 'coffee_break'] as const) {
    if (u[k] !== null && u[k] !== undefined) out[k] = u[k];
  }
  // 24 Dec 2026: every extra request of the conversation (a tour, a guide …) stays on the draft — one after the other
  if (u.extra_request) out.extra_request = joinExtra(out.extra_request, u.extra_request);
  // 7 Dec 2026: a meal plan typed (engine.ts matchPlan sets it beside breakfast 'with'); «بدون» clears it
  const mp = (u as unknown as { meal_plan?: string | null }).meal_plan;
  if (typeof mp === 'string' && /^[a-z][a-z_]{2,29}$/.test(mp)) out.meal_plan = mp;
  if (u.breakfast === 'without') out.meal_plan = null;
  // 30 Nov 2026: an arrival read from relative words waits for its departure, then the whole stay is confirmed (copy.md §2.1)
  // 29 Dec 2026 (1f1fff93 «يوم 30 الأربعاء», c222240f «٣١ … يوم خميس»): the same day written out is exact, and a weekday that only
  // repeats it changes nothing — no confirmation of a date the guest already wrote
  if (u.dates_rel) {
    if (f._dates_rel === true || f.check_in !== u.check_in) out._dates_rel = true;
  } else if (u.check_in && (u.check_out || u.dates_read?.relative !== true)) out._dates_rel = null;
  if (u.check_in) out._dates_reset = null;
  return out;
}

/** a group or the hall (Ahmed, 15 Nov 2026 21:20): what is still missing before the request is routed — asked in one or
 *  two natural questions, never more than twice; the company or office is asked once, as optional */
export function missingGroup(kind: 'hall' | 'group', f: Record<string, unknown>): string[] {
  const m: string[] = [];
  const none = (k: string) => f[k] === null || f[k] === undefined || f[k] === '';
  if (kind === 'hall') {
    if (none('check_in')) m.push('event_date');
    if (none('adults')) m.push('attendees');
    if (none('layout')) m.push('layout');
    if (none('coffee_break')) m.push('coffee_break');
  } else {
    if (none('rooms_count')) m.push('rooms');
    if (none('check_in') || none('check_out')) m.push('dates');
    if (none('adults')) m.push('adults');
  }
  if (none('guest_name')) m.push('guest_name');
  return m;
}
/** sales (a partner enquiry and the sales email) or reception: 5 rooms or more, a company or an office, an Umrah group or
 *  the hall → sales; 2–4 rooms → reception (12 Nov 2026) */
/** the review of 7 Dec 2026 (Ahmed — ec38c6c4, 307a132f: families read as groups): a group is decided by its rooms or by
 *  a company / Umrah office only — never by the headcount; «عمرة», «عائلة», «أهل» are no organisation */
const NOT_ORG = /^(?:ال)?(?:عمر[ةه]|عائل[ةه]|أسر[ةه]|اسر[ةه]|أهل|اهل|أصدقاء|اصدقاء|ربع|شباب)$|^(?:umrah|family|friends|the family|my family|relatives)$/i;
// Ahmed, 7 Dec 2026 (ab46b412 — «عمره ونرجع» filed as an Umrah office): Umrah, Makkah or a pilgrimage named as the trip's
// purpose is never an organisation; an Umrah office is only a guest who says they are, or speak for, a company, office or agency
const TRIP = /عمر|مك[ةه]|المدين|حج|زيار|معتمر|umrah|makkah|mecca|madinah|medina|hajj|pilgrim|ziyar/i;
const ORG_WORD = /شرك|مكتب|وكال|مؤسس|حمل[ةه]|حملات|company|office|agency|agent|operator|corporat|firm/i;
export const realOrg = (v: unknown): boolean => {
  if (typeof v !== 'string' || !v.trim() || NOT_ORG.test(v.trim())) return false;
  return !(TRIP.test(v) && !ORG_WORD.test(v));
};
/** 16 Dec 2026 (Ahmed — multi-room booking, same type): the most rooms the assistant books itself — the group threshold of
 *  the settings minus one (hub_group_min_rooms: 5 → 4); 5 or more stay a group for sales */
export const maxRooms = (ctx: Pick<Context, 'group_min_rooms'>): number => Math.max(1, Number(ctx.group_min_rooms || 5) - 1);
/** a stay of 2 … maxRooms rooms the chat books as one request: the switch on, booking in the chat available, the room count
 *  stated, one type (rooms_mixed not set), no company / office / B2B wording — mixed types keep today's hand-off */
export function multiEligible(input: DecideInput, u: Understanding): boolean {
  const ctx = input.ctx;
  const n = Number(u.rooms_count ?? 0);
  if (!ctx.multi_room || !ctx.skills.includes('room_booking') || ctx.instant_booking === false) return false;
  if (!(n >= 2 && n <= maxRooms(ctx))) return false;
  if ((u as unknown as { rooms_mixed?: boolean | null }).rooms_mixed === true) return false;
  if (realOrg(u.organisation) || (input.event.type === 'guest' && input.event.flags?.b2b === true)) return false;
  const f = input.draft?.kind === 'group' ? input.draft.fields : {};
  return !realOrg(f.organisation) && f._b2b !== true;
}
/** a group request in its own right: 2 rooms or more, or a company / office */
export const groupReal = (f: Record<string, unknown>): boolean => Number(f.rooms_count ?? 0) >= 2 || realOrg(f.organisation) || f._b2b === true || f._size === true;
export function groupRoute(kind: 'hall' | 'group', f: Record<string, unknown>, minRooms: number): 'sales' | 'reception' {
  // an Umrah trip alone is no office (7 Dec 2026): a family doing Umrah books its rooms with reception
  if (kind === 'hall' || realOrg(f.organisation) || f._b2b === true || f._size === true) return 'sales';
  // no rooms count known → reception (it asks), never sales by default
  return Number(f.rooms_count ?? 0) >= minRooms ? 'sales' : 'reception';
}

const stopped = (s: State) => s;

/** H9: the departure check's two quick replies by their id (hubo:leave / hubo:extend, the row's id after them) */
export const DEPARTURE_IDS = { leave: 'hubo:leave', extend: 'hubo:extend' } as const;
export function departureButton(id: string | null | undefined): 'leave' | 'extend' | null {
  const s = String(id ?? '');
  if (s === DEPARTURE_IDS.leave || s.startsWith(`${DEPARTURE_IDS.leave}:`)) return 'leave';
  if (s === DEPARTURE_IDS.extend || s.startsWith(`${DEPARTURE_IDS.extend}:`)) return 'extend';
  return null;
}
/** the answer of this turn to a waiting departure check: a tapped button, or the understanding's leave / extend (a late
 *  check-out question is an ordinary question — prompts.md §1 rule 36) */
export function departureChoice(ev: Event, ctx: Context): 'leave' | 'extend' | null {
  if ((!ctx.departure && !ctx.staff_departure_q) || ev.type !== 'guest') return null;
  const b = ctx.departure ? departureButton(ev.button_id) : null;
  if (b) return b;
  // H10 (18 Nov 2026 — 5fb7aac4): «خروج», «خرجت», «طالع», «بمشي» to a departure check or a staff question = leaving
  const w = ev.flags?.departure_word;
  if (w === 'leave' || w === 'extend') return w;
  const d = ev.understanding?.departure;
  return d === 'leave' || d === 'extend' ? d : null;
}

/** H9 fix 3: the dates waiting for a «نعم» (a confirm question), on the open stay draft */
const pendingDates = (d: Draft | null): { check_in: string | null; check_out: string | null } | null => {
  const p = d?.kind === 'stay' ? (d.fields._dates_pending as { check_in?: string | null; check_out?: string | null } | null | undefined) : null;
  return p && typeof p.check_in === 'string' ? { check_in: p.check_in, check_out: typeof p.check_out === 'string' ? p.check_out : null } : null;
};

/** 26 Dec 2026 (3cd67b52): the dates of a confirm question taken — the departure from the question, else the draft's when it is
 *  after the arrival, else from the nights the guest already gave (they were asked again after «نعم») */
const takePending = (f: Record<string, unknown>, p: { check_in: string | null; check_out: string | null }): Record<string, unknown> => {
  const ci = String(p.check_in);
  const n = Number(f.nights ?? 0) || Number(f._pick_nights ?? 0) || 0;
  const kept = typeof f.check_out === 'string' && f.check_out > ci ? f.check_out : null;
  return { ...f, check_in: ci, check_out: p.check_out ?? (n > 0 && n <= 60 ? addDaysIso(ci, n) : kept), _dates_pending: null };
};

/** the turn's decision (H9 fix 3: a guest annoyed with the conversation gets one short apology first — never a hand-off) */
export function decide(input: DecideInput): Decision {
  const d = decideCore(input);
  const fl = input.event.type === 'guest' ? input.event.flags : null;
  const late = fl?.waiting_complaint === true || fl?.nudge === true;
  // 26 Dec 2026 (598d0dd8): "you didn't reply, I am still waiting" is no misunderstanding — the wait's own apology
  // 29 Dec 2026 (Ahmed): «؟؟» too; «سوء الفهم» only for a guest who says we misunderstood — never for a plain (price) question
  if (late) d.apology = d.actions.some((a) => a.type === 'team_ack' && a.kind === 'sorry') || !d.actions.some((a) => a.type !== 'noop') ? false : 'wait';
  else if (input.event.type === 'guest' && input.event.understanding?.frustrated && fl?.misread === true && d.actions.some((a) => a.type !== 'noop')) d.apology = true;
  return d;
}

function decideCore(input: DecideInput): Decision {
  const { event: ev, ctx } = input;
  let state: State = input.state;
  const t: string[] = [];
  const out = (d: Partial<Decision> & { next: State; actions: Action[] }): Decision => ({ failed: 'keep', transitions: t, ...d });

  // ── staff and timer events (the database applies them; the machine states them) ──
  switch (ev.type) {
    case 'staff_take_over':
      t.push('T22');
      return out({ next: 'human', actions: [{ type: 'noop' }], reason: 'take_over' });
    case 'echo':
      t.push('T23');
      return out({ next: 'human', actions: [{ type: 'noop' }], reason: 'phone_reply' });
    case 'release': {
      t.push('T24');
      if (state !== 'human') return out({ next: state, actions: [{ type: 'noop' }] });
      const back = ctx.state_before_human && ctx.window_open && (ctx.draft_open || ['inquiry', 'booked'].includes(ctx.state_before_human)) ? ctx.state_before_human : 'inquiry';
      return out({ next: back === 'new' ? 'inquiry' : back, actions: [{ type: 'noop' }], reason: 'release' });
    }
    case 'human_timeout':
      t.push('T25');
      if (state !== 'human' || ev.guest_waiting) return out({ next: state, actions: [{ type: 'noop' }] });
      return out({ next: 'closed', actions: [{ type: 'close' }], draft_close: input.draft ? 'abandoned' : null, reason: 'human_timeout' });
    case 'idle_timeout':
      t.push('T26');
      if (state === 'human' || state === 'closed') return out({ next: state, actions: [{ type: 'noop' }] });
      return out({ next: 'closed', actions: [{ type: 'close' }], draft_close: input.draft ? 'abandoned' : null, reason: 'idle' });
    case 'staff_close':
      t.push('T27');
      return out({ next: 'closed', actions: [{ type: 'close' }], reason: 'staff' });
    case 'payment_link':
      t.push('T28');
      // reserved for the Tap phase: never entered until Tap is enabled (spec C14)
      return out({ next: state === 'booked' && ev.tap_enabled ? 'awaiting_payment' : state, actions: [{ type: 'noop' }] });
    case 'kill':
      t.push('T29');
      // no assistant output; every new guest message waits for staff
      return out({ next: state === 'closed' ? 'closed' : 'human', actions: [{ type: 'noop' }], reason: ev.reason });
    case 'cancel_word':
      t.push('T32');
      // the router's (works while the assistant is off): the hold and the question; the state is unchanged
      return out({ next: state, actions: ev.active_booking ? [{ type: 'fixed', key: 'cancel_question' }] : [{ type: 'noop' }], hold: ev.active_booking ? 'set' : null, optout: !ev.active_booking });
    case 'cancel_answer':
      if (ev.choice === 'offers') {
        t.push('T33');
        return out({ next: state, actions: [{ type: 'noop' }], hold: 'lift', optout: true });
      }
      t.push('T34');
      return out({ next: 'human', actions: [handoff('cancel_booking', 'change_cancel', { intent: 'booking_cancel', slots: {}, stopped: stopped(state) })], hold: 'lift', reason: 'cancel_booking' });
    case 'cancel_timeout':
      t.push('T35');
      return out({ next: state, actions: [{ type: 'noop' }], hold: 'lift', optout: true });
    default:
      break;
  }

  // ── a guest message ──
  if (state === 'none' || state === 'closed') {
    t.push('T1');
    state = 'new';
  }
  // H10: the alternatives offer sent after reception cancelled a chat booking for no availability (copy.md §4.4) — its two
  // buttons by id, answered whoever holds the conversation (the offer itself came from us)
  if (ev.type === 'guest' && ev.kind === 'button' && (ev.button_id === 'hubx:alts' || ev.button_id === 'hubx:no')) {
    const resumed = state === 'human';
    t.push('T43');
    if (ev.button_id === 'hubx:no') {
      return out({ next: resumed || state === 'new' ? 'inquiry' : state, actions: [{ type: 'fixed', key: 'thanks_after_cancel' }], failed: 'reset', resumed });
    }
    if (!ctx.recent_cancel) return out({ next: 'collecting', actions: [{ type: 'ask', slots: ['dates'] }], failed: 'reset', resumed });
    return out({ next: 'quoted', actions: [{ type: 'alternatives' }], failed: 'reset', resumed, draft_replace: !!input.draft });
  }
  // «مع الفريق» (H6c, Ahmed 15 Nov 2026): «بانتظار موظف» — the assistant keeps answering what it can, and a second thing it
  // cannot answer joins the same hand-off (T36 / T37); after a staff reply it is silent («مع موظف») until the branch's
  // «عودة المساعد» minutes of staff silence, then the guest's message resumes it (T38); otherwise fully silent (tagging)
  if (state === 'human') {
    if (ctx.human_phase === 'waiting' || ctx.human_phase === 'resume') return humanTurn(input, t);
    return out({ next: 'human', actions: [{ type: 'noop' }] });
  }

  if (ev.type === 'answer_result') {
    if (ev.ok && !ev.partial) return out({ next: state === 'new' ? 'inquiry' : state, actions: [], failed: 'reset' });
    // no source (or only part of the question answered): the team continues, the question enters «لم أعرف الإجابة»
    t.push('T21');
    return out({ next: 'human', actions: [handoff('no_source', 'no_source', { intent: 'question', slots: {}, stopped: state })], reason: 'no_source' });
  }
  if (ev.type === 'cancel_result') {
    if (ev.ok) return out({ next: state === 'new' ? 'inquiry' : state, actions: [], failed: 'reset' });
    t.push('T20');
    return out({ next: 'human', actions: [handoff('booking_change', 'change_cancel', { intent: 'booking_cancel', slots: {}, stopped: state })], reason: 'booking_change', failed: 'reset' });
  }
  if (ev.type === 'guard_failed') {
    t.push('T21');
    return out({ next: 'human', actions: [handoff('guard', 'handoff', { intent: 'question', slots: {}, stopped: state })], reason: 'guard' });
  }

  if (ev.type === 'tap') return tap(input, state, t, out);
  if (ev.type === 'book_result') return bookResult(input, state, t, out);

  // ev.type === 'guest'
  const special = requested(input, state, t, out);
  if (special) return special;
  const draft = input.draft;
  // H9: the answer to this morning's departure check (T39 extend → the team, tagged «تمديد», no review; T40 leave → thanks,
  // the review request at 19:00); one fixed reply each (copy.md §5), no greeting line
  // 2 Jan 2027 (the lab, r01-05): «اليوم فقط», «نعم» after «حتى أي تاريخ ترغب في التمديد؟» read by the model as leaving — the guest who asks
  // for one more night was wished a safe journey. While that question is open only the button or a leaving word («خروج») says leaving
  const depRead = departureChoice(ev, ctx);
  const leaving = (ctx.departure ? departureButton(ev.button_id) : null) === 'leave' || ev.flags?.departure_word === 'leave';
  const extendOpen = input.draft?.kind === 'extend' ? input.draft : ctx.extend_open ? null : undefined;
  const dep = depRead === 'leave' && !leaving && extendOpen !== undefined && extendAnswer(ev, extendOpen, ctx.today ?? '') ? null : depRead;
  // H11 (Ahmed, 24 Nov 2026 — 8da7c373): «أرغب في التمديد» is collected in the chat, then handed off. 2 Jan 2027 (Ahmed): the stay the
  // guest has (their booking here, else one question with the room types), the new date, the price of the extra nights, the team
  const answersIt = extendAnswer(ev, input.draft?.kind === 'extend' ? input.draft : null, ctx.today ?? '');
  const asksMore = dep !== 'leave' && (dep === 'extend' || departureButton(ev.button_id) === 'extend' || /^hubr:/.test(ev.button_id ?? '') || wantsExtend(ev, input.draft, state, ctx));
  if (input.draft?.kind === 'extend' && dep !== 'leave' && !(input.draft.fields._routed && !answersIt && !asksMore)) return extendStay(input, state, t, out);
  // 1 Jan 2027 (693c4030, 65c2837a): the extension asked by its button while the conversation was with the team, or handed over with no
  // date — the date the guest writes next is that extension's, never a new arrival
  if (input.draft?.kind !== 'extend' && ctx.extend_open && dep !== 'leave' && answersIt) {
    return extendStay({ ...input, draft: { id: '', kind: 'extend', version: 0, fields: { _asked: 1, _new: true } } as unknown as Draft }, state, t, out);
  }
  if (asksMore) {
    if (dep === 'extend' || departureButton(ev.button_id) === 'extend') t.push('T39');
    return extendStay(input, state, t, out);
  }
  if (dep === 'leave') {
    t.push('T40');
    return out({ next: state === 'new' ? 'inquiry' : state, actions: [...(ctx.departure ? [{ type: 'departure', choice: 'leave' } as Action] : []), { type: 'fixed', key: 'departure_leave' }], failed: 'reset' });
  }
  // the review of 7 Dec 2026 (7c4e40fd — eXtra's auto-reply answered ~130 times): an automated reply (its wording, or the
  // same text 3 times with our replies between) is never answered — the team sees it tagged «رد آلي», nothing is sent
  if (ev.kind === 'text' && ev.flags?.auto_reply) {
    t.push('T56');
    return out({ next: 'human', actions: [handoff('auto_reply', null, { intent: 'other', slots: {}, stopped: stopped(state) })], reason: 'auto_reply', tags_add: ['auto_reply'], failed: 'reset' });
  }
  // H10: a message that is only a link — what the guest needs about it, never a hand-off for «another language»
  if (ev.flags?.link_only && ev.kind === 'text') {
    t.push(state === 'new' ? 'T4' : 'T6');
    return out({ next: state === 'new' ? 'inquiry' : state, actions: [{ type: 'fixed', key: 'link_only' }], failed: 'reset' });
  }
  // a /menu/ cart message on a dining number (T31): the café team, nothing to the guest
  if (ev.cart && ctx.unit_kind === 'dining') {
    t.push('T31');
    return out({ next: 'human', actions: [{ type: 'tag_order' }], reason: 'cart_order', tags_add: ['order'] });
  }
  // a reaction or a message kind the router cannot read (H6 pass 5 — Ahmed's test of 14 Nov 22:27: it handed the
  // conversation to the team and every message after it went silent): nothing to answer, nobody to call
  if (ev.kind === 'reaction') return out({ next: state === 'new' ? 'inquiry' : state, actions: [{ type: 'noop' }], reason: 'reaction' });
  // H11 (Ahmed, 24 Nov 2026 — 7eb95d07 and five more got no reply): a message type we cannot open — once the fixed
  // question to type it as text; a second one in a row → the team
  if (ev.kind === 'unsupported') {
    // 29 Dec 2026 (Ahmed): right beside a message we can read — recorded, nothing sent
    if (ctx.beside_readable) return out({ next: state === 'new' ? 'inquiry' : state, actions: [{ type: 'noop' }], reason: 'unsupported_beside', failed: 'keep' });
    if (ctx.prev_unsupported) {
      t.push('T21');
      return out({ next: 'human', actions: [handoff('unsupported', 'handoff', { intent: 'other', slots: {}, stopped: stopped(state) })], reason: 'unsupported' });
    }
    // 29 Dec 2026 (Ahmed — 35 conversations opened with it, 13 guests never wrote again): the FIRST message → the welcome line,
    // the approved text and the date quick replies, so one tap brings the prices
    if (ctx.first_reply && ctx.unit_kind !== 'dining') {
      t.push('T68');
      return out({ next: state === 'new' ? 'inquiry' : state, actions: [{ type: 'unopened_first' }], reason: 'unsupported', failed: 'keep' });
    }
    t.push(state === 'new' ? 'T2' : 'T6');
    return out({ next: state === 'new' ? 'inquiry' : state, actions: [{ type: 'fixed', key: 'unsupported_media' }], reason: 'unsupported', failed: 'keep' });
  }
  // H7 (Ahmed, 15 Nov 2026): a sticker alone is read like an emoji — no hand-off, never «لم أعرف الإجابة»; the first
  // message of an episode gets the short greeting reply, any later one nothing
  if (ev.kind === 'sticker') {
    if (!ctx.first_reply) return out({ next: state === 'new' ? 'inquiry' : state, actions: [{ type: 'noop' }], reason: 'sticker' });
    t.push('T4');
    return out({ next: state === 'new' ? 'inquiry' : state, actions: [{ type: 'fixed', key: 'how_help', buttons: ctx.unit_kind !== 'dining' ? 'quick' : null }], reason: 'sticker', failed: 'reset' });
  }
  // 1 Jan 2027 (Ahmed): a CV → its own line with the careers page, no hand-off; a question written with it is answered after it
  if (ev.cv && ev.kind !== 'media') {
    const u = ev.understanding;
    const jobs = !u || (u.topics.every((k) => k === 'careers') && !STAY_INTENTS.some((i) => u.intents.includes(i as never)) && !u.sensitive && !u.complaint && !stayDetail(u));
    const line: Action = { type: 'fixed', key: 'cv_received' };
    t.push('T88');
    if (jobs) return out({ next: state === 'new' ? 'inquiry' : state, actions: [line], reason: 'cv', failed: 'reset' });
    const d = decide({ ...input, event: { ...ev, cv: false } });
    return { ...d, actions: [line, ...d.actions], transitions: [...t, ...d.transitions.filter((x) => x !== 'T1')] };
  }
  if (ev.kind === 'media') {
    t.push(state === 'new' ? 'T2' : 'T21');
    const m = ev.media;
    // the review of 7 Dec 2026 (0b1021cc, 13 conversations): a document, a video or a file — once the question to write the
    // request; media again right after it → the team
    if (!m && !ev.voice && !ctx.prev_media_ask && !ctx.human_phase) {
      t.pop();
      t.push(state === 'new' ? 'T2' : 'T6');
      return out({ next: state === 'new' ? 'inquiry' : state, actions: [{ type: 'fixed', key: 'media_ask_text' }], reason: 'media_ask', failed: 'keep' });
    }
    // 1 Jan 2027 (Ahmed): a file read (or not) → the team, with what it is in the internal note; never «write it as text»
    if (m && (m.reason === 'booking_status' || m.reason === 'media')) {
      return out({ next: 'human', actions: [handoff(m.reason, MEDIA_NOTICE, { intent: m.reason === 'booking_status' ? 'booking_status' : 'document', slots: {}, stopped: state })], reason: m.reason });
    }
    if (!m) return out({ next: 'human', actions: [handoff('media', MEDIA_NOTICE, { intent: 'media', slots: {}, stopped: state })], reason: 'media' });
    // H7: a voice note that could not be transcribed, an identity or payment image, an unreadable image → the hand-off
    // notice; a problem photo → a short acknowledgement and the notice, high priority
    const acts: Action[] = m.ack ? [{ type: 'chat', mode: 'problem_ack' }] : [];
    acts.push(handoff(m.reason, 'handoff', { intent: m.reason === 'problem_photo' ? 'maintenance' : m.reason.startsWith('voice') ? 'voice_note' : 'image', slots: {}, stopped: state }, m.priority));
    return out({ next: 'human', actions: acts, reason: m.reason, ...(m.priority ? { priority: m.priority } : {}) });
  }
  // the greeting's quick replies (copy.md §1.4) — our own buttons, by id
  if (ev.kind === 'button' && ev.button_id) {
    // 2 Jan 2027 (Ahmed — no message of a burst is lost): what the guest wrote beside the button, read with it
    const beside = ev.understanding ?? null;
    if (ev.button_id === 'hubq:team') {
      t.push(state === 'new' ? 'T2' : 'T21');
      return out({ next: 'human', actions: [handoff('human_request', 'handoff', { intent: 'human_request', slots: {}, stopped: state })], reason: 'human_request' });
    }
    if (ev.button_id === 'hubq:menu') {
      t.push(state === 'new' ? 'T5' : 'T6');
      return out({ next: state === 'new' ? 'inquiry' : state, actions: [{ type: 'answer', topics: ['menu'], intents: ['dining_menu'], branch: null }] });
    }
    if (ev.button_id === 'hubq:offers') {
      t.push(state === 'new' ? 'T5' : 'T6');
      return out({ next: state === 'new' ? 'inquiry' : state, actions: [{ type: 'answer', topics: ['offers'], intents: ['offer_question'], branch: null }] });
    }
    if (ev.button_id === 'hubq:question') {
      // «تفضّل، اكتب سؤالك.» (copy.md §1.7 — Ahmed, 15 Nov 2026); never a draft, never «لم أعرف الإجابة»
      t.push('T4');
      return out({ next: state === 'new' ? 'inquiry' : state, actions: [{ type: 'fixed', key: 'ask_question' }], failed: 'reset' });
    }
    if (ev.button_id === 'hubq:book') {
      return stayIntent(input, state, t, out, beside);
    }
    // «السعر أولًا» (Ahmed, 27 Nov 2026): the date quick replies after the «يبدأ من» lines — the dates set by code, then the
    // stay flow asks what is still missing; «تاريخ آخر» asks the date in words
    if (ev.button_id.startsWith('hubt:')) {
      const base = input.draft?.kind === 'stay' && state !== 'booked' ? input.draft.fields : {};
      // 2 Jan 2027 (Ahmed): «نهاية الأسبوع» is a period, pressed or written — one Friday night as an example, never a date taken for the guest
      if (ev.button_id === 'hubt:weekend') {
        t.push('T52');
        const w = beside && (beside.check_in || beside.dates_read?.status === 'exact') ? beside : ({ ...(beside ?? EMPTY_UNDERSTANDING), dates_read: { status: 'confirm', why: 'weekend' } } as Understanding);
        return stayIntent(input, state, t, out, w);
      }
      const r = quickDates(ev.button_id.slice(5), ctx.today ?? clockToday());
      if (!r) {
        t.push('T15');
        return out({ next: 'collecting', actions: [{ type: 'fixed', key: 'ask_dates_free' }], draft_patch: { kind: 'stay', fields: { ...base, check_in: null, check_out: null, nights: null, _dates_pending: null } }, failed: 'reset' });
      }
      t.push('T52');
      return stayIntent(input, state, t, out, beside, { fields: { ...base, ...r, _dates_pending: null } });
    }
    // the package question after the package list (Ahmed, 27 Nov 2026): a package tapped → the order collected as when the
    // guest names it (the branch, the occasion's date, the room booking — package_ask)
    if (ev.button_id.startsWith('hubp:') && ev.button_id.length > 5) {
      const name = ev.button_id.slice(5).trim().slice(0, 60);
      // 29 Dec 2026 (f47f72db — «شخصين.» written beside the tap, asked again a minute later): what the guest wrote with it counts
      const w = ev.understanding;
      const pu = { ...(w ? { ...EMPTY_UNDERSTANDING, branch: w.branch, check_in: w.check_in, check_out: w.check_out, dates_read: w.dates_read, dates_rel: w.dates_rel, own_range: w.own_range, nights: w.nights, adults: w.adults, children: w.children, child_ages: w.child_ages,
        room_type: w.room_type, breakfast: w.breakfast } : { branch: null, check_in: null, check_out: null, dates_read: null, has_room_booking: null }), intents: ['package_order'], topics: ['offers'], package: name } as unknown as Understanding;
      return packageOrder(input, state, t, out, pu, false);
    }
    // 29 Dec 2026: «عدد 2» answered — so many rooms, or so many guests
    const cnt = /^hubc:(rooms|guests):(\d{1,2})$/.exec(ev.button_id);
    if (cnt) {
      const n = Number(cnt[2]);
      const base = input.draft && input.draft.kind !== 'package' && state !== 'booked' ? input.draft.fields : {};
      if (cnt[1] === 'guests') return stayIntent(input, state, t, out, beside, { fields: { ...base, adults: n, rooms_count: null } });
      return roomsAsked(input, state, t, out, { ...EMPTY_UNDERSTANDING, rooms_count: n });
    }
    // the price flow (Ahmed, 6 Dec 2026): «مع الإفطار» / «بدون إفطار» under the breakfast line — the choice set by code, then
    // the stay continues (the total with breakfast, the children's ages once, the name, the summary)
    if (ev.button_id === 'hubb:with' || ev.button_id === 'hubb:without') {
      const base = input.draft?.kind === 'stay' && state !== 'booked' ? input.draft.fields : {};
      t.push('T53');
      return stayIntent(input, state, t, out, beside, { fields: { ...base, breakfast: ev.button_id === 'hubb:with' ? 'with' : 'without' } });
    }
    // meal plans in the chat (Ahmed, 7 Dec 2026): a plan picked (hubm:<code>), «بدون وجبات» (hubm:none) — or the same typed
    // (engine.ts matchPlan) — set by code, then the stay continues as after the breakfast choice (the ages once, the total,
    // the name, the summary); a plan typed unclearly (hubm:ask) shows the options again ONCE, then the team
    const planTap = parsePlanTap(ev.button_id);
    if (planTap && input.draft?.kind === 'stay' && state !== 'booked') {
      const base = input.draft.fields;
      if (planTap === 'ask') {
        if (base._plans_reasked) {
          t.push('T21');
          return out({ next: 'human', actions: [handoff('ask_repeat', 'handoff', { intent: 'stay_booking', slots: publicSlots(base), stopped: state })], reason: 'ask_repeat', failed: 'reset' });
        }
        t.push('T55');
        return out({ next: state, actions: [{ type: 'ask', slots: ['breakfast'] }], draft_patch: { kind: 'stay', fields: { ...base, _plans_reasked: true } }, failed: 'reset' });
      }
      t.push('T55');
      return stayIntent(input, state, t, out, beside, { fields: planTap === 'none'
        ? { ...base, breakfast: 'without', meal_plan: null, _last_ask: null }
        : { ...base, breakfast: 'with', meal_plan: planTap, _last_ask: null } });
    }
    // 13 Dec 2026 (seasonal meals, session 2): the event meal's buttons — added (its id) or not; then the stay continues (the
    // children's ages when the event prices children, the name, the summary)
    const eventTap = parseEventTap(ev.button_id);
    if (eventTap && input.draft?.kind === 'stay' && state !== 'booked') {
      const base = input.draft.fields;
      const offeredIds = Array.isArray(base._events) ? (base._events as { id?: string }[]).map((x) => x?.id) : [];
      t.push('T58');
      return stayIntent(input, state, t, out, beside, { fields: { ...base, meal_event: eventTap.add && offeredIds.includes(eventTap.add) ? eventTap.add : null, _last_ask: null } });
    }
    // H9 fix 3: the dates confirm question (copy.md §2.1) — «نعم» takes the dates shown, «تواريخ أخرى» asks again
    const pend = pendingDates(input.draft);
    if (ev.button_id === 'hubd:yes' && pend) {
      t.push('T42');
      return stayIntent(input, state, t, out, beside, { fields: takePending(input.draft!.fields, pend) });
    }
    // 1 Dec 2026 (Ahmed): the after-midnight question «هل وصولك الآن، أم مساء اليوم …؟» — «مساء اليوم» = check-in today (the
    // pending dates), «أصل الآن» = the team (which night it counts as is reception's decision), reason arrive_now
    if (ev.button_id === 'hubn:evening' && pend) {
      t.push('T42');
      return stayIntent(input, state, t, out, beside, { fields: { ...takePending(input.draft!.fields, pend), _dq: null } });
    }
    if (ev.button_id === 'hubn:now') {
      t.push('T21');
      const slots = input.draft?.kind === 'stay' ? Object.fromEntries(Object.entries(input.draft.fields).filter(([k, v]) => !k.startsWith('_') && v !== null && v !== undefined)) : {};
      return out({ next: 'human', actions: [handoff('arrive_now', 'handoff', { intent: 'stay_booking', slots, stopped: stopped(state) })],
        draft_patch: input.draft?.kind === 'stay' ? { kind: 'stay', fields: { ...input.draft.fields, _dates_pending: null, _dq: null } } : undefined, reason: 'arrive_now', failed: 'reset' });
    }
    // the review of 7 Dec 2026 (e9086909 — «نعم» typed and tapped): the dates were taken already — nothing asked again
    if ((ev.button_id === 'hubd:yes' || ev.button_id === 'hubn:evening') && !pend && input.draft?.kind === 'stay' && input.draft.fields.check_in && input.draft.fields.check_out) {
      return out({ next: state, actions: [{ type: 'noop' }], reason: 'stale_tap' });
    }
    // a date picked from the candidates (hubd:pick:<iso>) — the arrival, the stay's length kept
    // (1 Jan 2027: a date against its weekday carries the departure too — hubd:pick:<iso>:<iso>)
    const both = /^hubd:pick:(\d{4}-\d{2}-\d{2}):(\d{4}-\d{2}-\d{2})$/.exec(ev.button_id);
    if (both) {
      t.push('T42');
      const f0 = input.draft?.kind === 'stay' && state !== 'booked' ? input.draft.fields : {};
      return stayIntent(input, state, t, out, beside, { fields: { ...f0, check_in: both[1], check_out: both[2], nights: null, _pick_nights: null, _dates_pending: null, _dq: null, _dq_again: null } });
    }
    if (ev.button_id.startsWith('hubd:pick:') && /^\d{4}-\d{2}-\d{2}$/.test(ev.button_id.slice(10))) {
      t.push('T42');
      const f0 = input.draft?.kind === 'stay' && state !== 'booked' ? input.draft.fields : {};
      const ci = ev.button_id.slice(10);
      const nights = Number(f0.nights ?? 0) || (typeof f0._pick_nights === 'number' ? f0._pick_nights : 0);
      return stayIntent(input, state, t, out, beside, { fields: { ...f0, check_in: ci, check_out: nights > 0 ? addDaysIso(ci, nights) : (f0.check_out && String(f0.check_out) > ci ? f0.check_out : null), _dates_pending: null, _dq: null, _dq_again: null } });
    }
    if (ev.button_id === 'hubd:other' || (ev.button_id === 'hubd:yes' && !pend) || (ev.button_id === 'hubn:evening' && !pend)) {
      t.push('T15');
      const fields = { ...(input.draft?.kind === 'stay' ? input.draft.fields : {}), check_in: null, check_out: null, nights: null, _pick_nights: null, _dates_pending: null, _dq_no: input.draft?.kind === 'stay' ? input.draft.fields._dq ?? null : null, _dates_reset: true };
      return out({ next: 'collecting', actions: [{ type: 'ask', slots: ['dates'] }], draft_patch: { kind: 'stay', fields }, failed: 'reset' });
    }
  }

  // 29 Dec 2026 (Ahmed): a plain «لا» to our follow-up («هل ترغب في إكمال الحجز؟») is no answer about breakfast — the enquiry rests
  if (ctx.prev_followup && ev.kind === 'text' && ev.flags?.no) {
    t.push('T69');
    return out({ next: state === 'new' ? 'inquiry' : state, actions: [{ type: 'fixed', key: 'result_not_now' }], reason: 'not_now', failed: 'reset' });
  }

  const u = ev.understanding;
  if (!u) {
    const n = ctx.failed_understandings + 1;
    if (n >= ctx.failed_max) {
      t.push('T30');
      return out({ next: 'human', actions: [handoff('failed_understanding', 'handoff', { intent: 'unknown', slots: {}, stopped: state })], failed: 'inc', reason: 'failed_understanding' });
    }
    // H10 (a155d63b): a message that holds a question is never answered with «كيف نساعدك؟» alone — the team takes it
    if (ev.flags?.question) {
      t.push(state === 'new' ? 'T2' : 'T30');
      return out({ next: 'human', actions: [handoff('failed_understanding', 'handoff', { intent: 'question', slots: {}, stopped: state })], failed: 'inc', reason: 'failed_understanding' });
    }
    // the first failure: the plain question back («كيف نساعدك؟»), the counter raised
    return out({ next: state === 'new' ? 'inquiry' : state, actions: [{ type: 'fixed', key: 'how_help' }], failed: 'inc' });
  }
  const has = (i: string) => u.intents.includes(i as never);
  // 24 Dec 2026: an extra request written earlier in the conversation (a tour …) is in every hand-off note
  const note = (intent: string) => ({ intent, slots: { ...(input.draft?.fields.extra_request ? { extra_request: joinExtra(input.draft.fields.extra_request, u.extra_request ?? String(input.draft.fields.extra_request)) } : {}),
    ...Object.fromEntries(Object.entries(noteSlots(u)).filter(([k]) => k !== 'extra_request' || !input.draft?.fields.extra_request)) }, stopped: state });
  const H = (reason: string, notice: NoticeKey | null, intent: string, priority?: 'high'): Decision => {
    t.push(state === 'new' ? 'T2' : 'T21');
    return out({ next: 'human', actions: [handoff(reason, notice, note(intent), priority)], reason, failed: 'reset', ...(priority ? { priority } : {}) });
  };

  const kind = u.kind ?? deriveKind(u.intents);
  // a third language: the fixed bilingual reply, then the team (spec §2.8)
  // H10: a short greeting or an acknowledgement in another language is answered as small talk, never handed off
  if (u.language.startsWith('other:') && !(kind === 'small_talk' || u.ack_only)) {
    t.push(state === 'new' ? 'T2' : 'T21');
    return out({ next: 'human', actions: [{ type: 'fixed', key: 'third_language' }, handoff('third_language', null, note('other_language'))], reason: 'third_language', failed: 'reset' });
  }
  // "are you a bot / a person?" and every request for a person (spec §2.5 rule 16); abuse or threats → the team, high
  // H9 fix 3 (Ahmed, 17 Nov 2026): annoyance with the conversation («لا تضحك علي»، «أقول لك…») is a correction — never a
  // complaint, never «abuse», never a hand-off; a complaint is a problem with the stay or the service only
  const frustrated = u.frustrated === true;
  if (kind === 'sensitive' && u.sensitive === 'abuse' && !frustrated) return H('abuse', 'handoff', 'abuse', 'high');
  // S14 (Ahmed, 24 Dec 2026): during a stay moved to the other branch, a guest who prefers to talk to THAT branch gets its
  // WhatsApp number (content/contact.json) — a person asked for here stays the team's
  const crossed = input.draft?.kind === 'stay' && typeof input.draft.fields._cross_from === 'string' && typeof input.draft.fields.branch === 'string' ? String(input.draft.fields.branch) : null;
  if (crossed && u.branch === crossed && u.sensitive !== 'bot' && (has('human_request') || u.topics.includes('reception_contact'))) {
    t.push('T64');
    return out({ next: state === 'new' ? 'inquiry' : state, actions: [{ type: 'fixed', key: 'branch_whatsapp', vars: { branch: crossed } }], failed: 'reset' });
  }
  // 26 Dec 2026 (Ahmed): "you didn't reply, I am still waiting" while the assistant holds the chat — an apology for the wait
  // and the team at once; never «سوء الفهم» and never the request asked again
  if (ev.flags?.waiting_complaint && ev.kind === 'text' && nothingAsked(u)) {
    t.push('T65');
    return out({ next: 'human', actions: [handoff('human_request', 'handoff', note('human_request'))], reason: 'human_request', failed: 'reset' });
  }
  if (has('human_request') || (kind === 'sensitive' && !frustrated)) return H('human_request', 'handoff', 'human_request');
  // H10 (lab h10-03): «لماذا أُلغي حجزي؟» about a recorded cancellation is answered from the reason before any complaint
  // reading — only a dispute or a compensation request goes to the team
  if (ev.flags?.cancel_why && ctx.recent_cancel && !has('compensation_request')) {
    t.push('T44');
    return out({ next: 'quoted', actions: [{ type: 'cancel_reason', ref: ctx.recent_cancel.ref }, { type: 'alternatives' }], failed: 'reset', draft_replace: !!input.draft });
  }
  if ((u.complaint || has('complaint')) && !frustrated) return H('complaint', 'complaint', 'complaint', 'high');
  // a plain «نعم» to a dates confirm question: the dates shown
  const pend = pendingDates(input.draft);
  if (ev.affirm && pend && !(u.dates_read && u.dates_read.status !== 'none')) {
    t.push('T42');
    return stayIntent(input, state, t, out, null, { fields: takePending(input.draft!.fields, pend) });
  }
  // 29 Dec 2026 (0ac83021): «لا» to «للتأكيد: إقامتك من … هل هذا صحيح؟» is «تواريخ أخرى»
  if (ev.flags?.no && ev.kind === 'text' && pend && ctx.prev_dates_confirm && !(u.dates_read && u.dates_read.status !== 'none')) {
    t.push('T15');
    return out({ next: 'collecting', actions: [{ type: 'ask', slots: ['dates'] }],
      draft_patch: { kind: 'stay', fields: { ...input.draft!.fields, check_in: null, check_out: null, nights: null, _pick_nights: null, _dates_pending: null, _dq_no: input.draft!.fields._dq ?? null, _dq: null, _dq_again: null, _dates_reset: true } }, failed: 'reset' });
  }
  // 26 Dec 2026: «نعم» to «هل تاريخ مناسبتك هو يوم وصولك، …؟» — the package stays on the arrival day and the stay goes on
  if (ev.affirm && input.draft?.kind === 'stay' && state !== 'booked' && input.draft.fields._pkg_date_asked === true) {
    return packageOnStay({ ...input, draft: { ...input.draft, fields: { ...input.draft.fields, _pkg_date_asked: 'ok', _pkg_date: null } } }, state, t, out,
      { ...u, package: null, check_in: null, check_out: null, dates_read: null, nights: null });
  }
  // H11: «نعم» to «… يتوفر في فرع … هل ترغب أن نعرض لك أسعاره هناك؟» (a type switched off at this branch, on at the other)
  const offerBranch = input.draft?.kind === 'stay' ? input.draft.fields._offer_branch : null;
  // 24 Dec 2026 (the jacuzzi conversation): «نعم» read with the offered branch's name, or that branch named, is the same yes
  if ((offerBranch === 'airport-road' || offerBranch === 'shafa-road') && ((ev.affirm && !u.branch) || u.branch === offerBranch)) {
    t.push('T50');
    return stayIntent(input, state, t, out, u.branch === offerBranch && !ev.affirm ? u : null, { fields: { ...input.draft!.fields, branch: offerBranch, room_type: input.draft!.fields._offer_room ?? input.draft!.fields.room_type ?? null, _offer_branch: null, _offer_room: null } });
  }
  // H11c (Ahmed, 24 Nov 2026 — replaces the H11b Shafa Road rule: reception is 0 from the room phone at both branches):
  // an extension of a department no card gives (room service, housekeeping, maintenance…) goes to the team, never invented
  if (ev.flags?.other_extension) return H('room_phone', 'handoff', 'question');
  // 7 Dec 2026 (Ahmed): a lunch or dinner price asked outside a stay's meal plans (a visitor, or a question with no stay) is
  // reception's — never a price stated; breakfast keeps the Settings' fact for guests and visitors alike (6 Dec 2026)
  // (a room asked with it, or the stay's dates or guests, keeps the booking conversation — the plans of that stay answer it)
  if (ev.flags?.meal_price && !ev.flags.room_price && !(input.draft?.kind === 'stay' && ['collecting', 'quoted', 'awaiting_confirmation'].includes(state))
      && !u.check_in && !u.dates_read?.check_in && !u.adults && !u.room_type) return H('meal_price', 'meals_visitor', 'price_question');
  if (has('compensation_request')) return H('compensation', 'handoff', 'compensation_request', 'high');
  // H10 (Ahmed, 18 Nov 2026): a payment question — method, bank transfer, account details, refunds, deposits, payment
  // confirmation — goes to the team at once with the hand-off notice; no payment policy is ever stated without a card
  if (!ev.flags?.partnership && (ev.flags?.payment || has('payment_question') || u.topics.includes('payment') || u.topics.includes('deposit'))) return H('payment', 'handoff', 'payment_question');
  // an invoice or receipt of a stay → the team
  if (ev.flags?.invoice) return H('invoice', 'handoff', 'invoice');
  // 6 Dec 2026 (Ahmed): the team quoted a price earlier and the guest objects to the price, or refers to the team's — the team
  // takes it at once; the assistant never negotiates and never defends the calendar's price
  if (ev.flags?.price_objection && ctx.team_quoted) return H('price_objection', 'handoff', 'price_question');
  // 29 Dec 2026 (Ahmed — the review of 26–29 Dec): what the guest means, before any booking or package rule
  {
    const today = ctx.today ?? '';
    const active = (ctx.bookings ?? []).some((b) => (b.status === 'confirmed' || b.status === 'request') && (!today || b.check_out >= today));
    const draftOpen = !!input.draft && state !== 'booked' && !input.draft.fields._routed;
    const details = !!(u.check_in || u.check_out || u.nights || u.adults || u.room_type || u.guest_name || u.breakfast || u.child_ages || u.package || (u.dates_read && u.dates_read.status !== 'none'));
    // «كنسل» with no booking on this number drops the enquiry — it is no cancellation of a booking (64ea2012, af92522d)
    if ((has('booking_cancel') || ev.flags?.drop) && !has('booking_change') && !active && !u.booking_ref && !ev.flags?.has_booking
        // (8e42ea57: with the team already about a cancellation — «يرد المدير عليه اليوم» is no enquiry to drop)
        && (draftOpen || (ctx.enquiry_open && !ev.flags?.names_booking && (!ctx.held || ev.flags?.drop)))) {
      t.push('T69');
      return out({ next: state === 'new' ? 'inquiry' : state === 'booked' ? 'booked' : 'inquiry', actions: [{ type: 'fixed', key: 'result_not_now' }], draft_close: draftOpen ? 'abandoned' : null, reason: 'dropped', failed: 'reset' });
    }
    // «أشوف أوضاعي ثم أؤكد» — a short thank-you, nothing sent again (d1c1a323)
    if (ev.flags?.later && !details && !ev.flags.question && !ev.flags.photos && !ev.flags.bare_price && (draftOpen || ctx.enquiry_open)) {
      t.push('T70');
      return out({ next: state === 'new' ? 'inquiry' : state, actions: [{ type: 'fixed', key: 'later_ok' }], reason: 'later', failed: 'reset' });
    }
    // the price is too high for the guest (8a7e3ed8): the offers that apply, or the price's own line — never the next booking question
    if (ev.flags?.too_expensive && !details && draftOpen && ['collecting', 'quoted', 'awaiting_confirmation'].includes(state)) {
      t.push('T73');
      return out({ next: state, actions: [{ type: 'answer', topics: ['offers'], intents: ['offer_question'], branch: null, discount: true }], reason: 'too_expensive', failed: 'reset' });
    }
    // by the hour, or in and out the same day (6be43f3c, 56beabca)
    if ((ev.flags?.day_use || u.dates_read?.why === 'same_day') && ctx.unit_kind !== 'dining' && !(ev.flags?.has_booking || active)) return nightOnly(input, state, t, out, u);
    // «عدد 2» that could mean rooms or guests (c0d153fa) — unless we just asked for the number of guests
    const askedGuests = draftOpen && !input.draft!.fields.adults && String(input.draft!.fields._last_ask ?? '').split(',').includes('adults');
    if (ev.flags?.count && !askedGuests && ctx.unit_kind !== 'dining' && !(input.draft?.fields._routed) && (kind === 'booking' || STAY_INTENTS.some(has) || has('price_question') || u.rooms_count || draftOpen)) {
      const prev = draftOpen && input.draft!.kind === 'stay' ? input.draft!.fields : carryFields(input.draft, state, 'stay');
      const fields: Record<string, unknown> = { ...mergeFields(prev, { ...u, rooms_count: null, adults: null }, ctx.unit_branch, ctx.unit_kind), rooms_count: null };
      const room = u.room_type && u.room_type !== 'any' ? u.room_type : null;
      t.push('T71');
      return out({ next: 'collecting', actions: [...(room && roomPriceAsked(u, ev.flags) && priceable(ctx, fields) ? [{ type: 'stay_prices', fields, only: room } as Action] : []), { type: 'count_question', count: ev.flags.count }],
        draft_patch: { kind: 'stay', fields }, draft_replace: !!input.draft && input.draft.kind !== 'stay', failed: 'reset' });
    }
    // a change asked with no booking on this number and an enquiry open is an edit of that enquiry (c0d153fa)
    if (has('booking_change') && !has('booking_cancel') && !active && draftOpen && !ev.flags?.change_existing && !u.booking_ref && (input.draft!.kind === 'stay' || input.draft!.kind === 'group')
        && !details && !u.rooms_count && u.children === null) {
      t.push('T78');
      return out({ next: 'collecting', actions: [{ type: 'ask', slots: ['change'] }], draft_patch: { kind: input.draft!.kind, fields: { ...input.draft!.fields, _last_ask: null } }, failed: 'reset' });
    }
  }
  // «لماذا أُلغي حجزي؟» (41e1a3fb): the recorded reason with one apology, then the alternatives — the engine only; a
  // dispute or a compensation request goes to the team (above)
  if (ev.flags?.cancel_why && ctx.recent_cancel) {
    t.push('T44');
    return out({ next: 'quoted', actions: [{ type: 'cancel_reason', ref: ctx.recent_cancel.ref }, { type: 'alternatives' }], failed: 'reset', draft_replace: !!input.draft });
  }
  // «باقات بسعر خاص» (Ahmed, 18 Nov 2026): an order of a celebration package is collected in the chat — the branch, the
  // occasion's date, whether the guest already has a room booking — then handed to reception with them (T48); the lead
  // time (Ahmed, 19 Nov 2026) is one day, not 24 hours: tomorrow or later is accepted at any hour, an occasion today goes
  // to reception at once to check whether it can be arranged today (T49), a past date is asked again (T41)
  // H11 (Ahmed, 24 Nov 2026 — 9 conversations handed off for a photo request): the published photo of the room type asked
  // about (its card and page link), the packages' page for the packages; any other question of the message answered first
  if (ev.flags?.photos && ev.kind === 'text' && !has('booking_change') && !has('booking_cancel') && !has('complaint')) {
    const room = u.room_type ?? (input.draft?.kind === 'stay' && input.draft.fields.room_type && input.draft.fields.room_type !== 'any' ? String(input.draft.fields.room_type) : null);
    const packages = !room && (u.topics.includes('offers') || u.topics.includes('decoration') || !!u.package || input.draft?.kind === 'package' || has('package_order'));
    const rest = answerTopics(u).filter((k) => !['room_types', 'offers', 'decoration', 'booking_new', 'price', 'availability', 'greeting'].includes(k));
    t.push(state === 'new' ? 'T4' : 'T6');
    return out({ next: state === 'new' ? 'inquiry' : state, actions: [...(rest.length ? [{ type: 'answer', topics: rest, intents: u.intents, branch: u.branch, mixed: true, nogap: true } as Action] : []),
      { type: 'photos', room, packages }], failed: 'reset' });
  }
  const pkOpen = input.draft?.kind === 'package' && !input.draft.fields._routed;
  // 1 Jan 2027 (Ahmed — f18083d3): a question about a package is no order. Whether a change to it is possible or changes the price has
  // no source of ours → the team, never «نعم، يتغير السعر»; any other question is answered from the offers and opens nothing
  {
    const about = has('package_order') || has('offer_question') || !!u.package || input.draft?.kind === 'package' || u.topics.includes('offers') || u.topics.includes('decoration');
    const gives = !!u.check_in || !!u.dates_read?.check_in || u.dates_read?.status === 'past' || typeof u.has_room_booking === 'boolean' || ev.affirm === true
      || (pkOpen && (u.branch === 'airport-road' || u.branch === 'shafa-road' || u.branch === 'both'));
    if (about && ev.kind === 'text' && ev.flags?.package_change && !gives && !has('booking_change') && !has('booking_cancel')) {
      t.push('T82');
      const f = input.draft?.kind === 'package' ? input.draft.fields : {};
      return out({ next: 'human', actions: [handoff('no_source', 'no_source', { intent: 'package_question', slots: { branch: u.branch ?? f.branch ?? ctx.unit_branch ?? null, package: u.package ?? f.package ?? null }, stopped: state })],
        reason: 'no_source', failed: 'reset' });
    }
    if ((has('package_order') || (pkOpen && !!u.package)) && ev.kind === 'text' && ev.flags?.package_asks && !gives) {
      t.push('T83');
      return out({ next: state === 'new' ? 'inquiry' : state, actions: [{ type: 'answer', topics: ['offers'], intents: ['offer_question'], branch: u.branch }], failed: 'reset' });
    }
  }
  if (has('package_order') || (pkOpen && !has('booking_cancel') && (kind === 'booking' || has('stay_booking') || !!u.check_in || !!u.dates_read?.check_in
      || u.dates_read?.status === 'past' || u.branch === 'airport-road' || u.branch === 'shafa-road' || u.branch === 'both' || typeof u.has_room_booking === 'boolean' || !!u.package || ev.affirm === true))) {
    return packageOrder(input, state, t, out, u, ev.affirm === true);
  }
  // H11 (Ahmed, 24 Nov 2026 — bd27baf4): «عندي حجز … أبي أقدّمه / أأخّره / أغيّره» — a booking the guest already has: the
  // change_cancel notice and the team, never room cards (a stay still being made in this chat is not «a booking I have»)
  if (ev.flags?.change_existing && !(input.draft?.kind === 'stay' && ['collecting', 'quoted', 'awaiting_confirmation'].includes(state))) {
    t.push('T20');
    return out({ next: 'human', actions: [handoff('booking_change', 'change_cancel', note('booking_change'))], reason: 'booking_change', failed: 'reset' });
  }
  // H8: «غيّر التواريخ» while the booking is still being made in this chat (a stay draft, not booked) changes the draft,
  // never an existing booking (the understanding may call it booking_change)
  if (has('booking_change') && !has('booking_cancel') && input.draft?.kind === 'stay' && ['collecting', 'quoted', 'awaiting_confirmation'].includes(state)
      && ctx.skills.includes('room_booking')) {
    return stayIntent(input, state, t, out, u);
  }
  // 6 Dec 2026 (Ahmed): a cancellation asked on a branch number by the phone of a booking still to come (a request or
  // confirmed) → the confirmation with its buttons, never the model and never a hand-off; a change, a social channel or no
  // such booking → the team as before (T20)
  if (has('booking_cancel') && !has('booking_change') && ctx.unit_kind === 'branch') {
    const today = ctx.today ?? '';
    const own = ctx.bookings.filter((b) => (b.status === 'confirmed' || b.status === 'request') && (!today || b.check_out >= today));
    const pick = u.booking_ref && own.some((b) => b.ref === u.booking_ref) ? own.filter((b) => b.ref === u.booking_ref) : own;
    // a reference typed that is not on this number (Ahmed, 6 Dec 2026): a request for the holders — T54
    if (u.booking_ref && /^AR-[0-9]{8}-[A-Z0-9]{4,8}$/.test(u.booking_ref) && !ctx.bookings.some((b) => b.ref === u.booking_ref)) {
      t.push('T54');
      return out({ next: state === 'new' ? 'inquiry' : state, actions: [{ type: 'cancel_foreign', ref: u.booking_ref }], reason: 'cancel_foreign', failed: 'reset' });
    }
    if (pick.length) {
      t.push('T53');
      return out({ next: state === 'new' ? 'inquiry' : state, actions: [{ type: 'cancel_offer', refs: pick.slice(0, 3).map((b) => b.ref) }], reason: 'cancel_offer', failed: 'reset' });
    }
  }
  // 29 Dec 2026: a change of an enquiry never booked, with its details, goes on below (a group's request, or the stay)
  const editOpen = has('booking_change') && !has('booking_cancel') && input.draft?.kind === 'group' && !input.draft.fields._routed && !(ctx.bookings ?? []).some((b) => (b.status === 'confirmed' || b.status === 'request') && b.check_out >= (ctx.today ?? ''));
  if ((has('booking_change') && !editOpen) || has('booking_cancel')) {
    t.push('T20');
    return out({ next: 'human', actions: [handoff('booking_change', 'change_cancel', note(has('booking_cancel') ? 'booking_cancel' : 'booking_change'))], reason: 'booking_change', failed: 'reset' });
  }
  // 7 Dec 2026 (Ahmed's step 5): a question about the guest's own booking is an ordinary answer, never «mixed» — a reply the
  // guard refuses or one with no source goes to the team (a mixed answer is dropped silently, as no hand-off follows here)
  // the review of 7 Dec 2026 (bc369395 — "I already have a reservation…" got dates asked and room cards): a booking the
  // guest says they have is looked up by the number — answered in its context, never a new stay's questions; the team only
  // when a person must act (a staff request) or the booking is not on this number and the guest gives its details
  // Ahmed, 7 Dec 2026: the reply after the list of the guest's bookings is matched to ONE of them (a ref, a branch, dates —
  // context.ts → pickBooking); a reply that does not single one out goes to reception (a bare acknowledgement excepted)
  if (ctx.prev_booking_many && !(kind === 'small_talk' && u.ack_only)) {
    const today = ctx.today ?? '';
    const own = ctx.bookings.filter((b) => (b.status === 'confirmed' || b.status === 'request') && (!today || b.check_out >= today));
    const b = own.find((x) => x.ref === ev.flags?.booking_pick);
    const next = state === 'new' ? 'inquiry' : state;
    if (b) {
      t.push('T57');
      const topics = answerTopics(u).filter((k) => !ROOM_PRICE_TOPICS.has(k) || k === 'price');
      const asks = topics.length > 0 && (u.intents.some((i) => QUESTION_ONLY.includes(i) || i === 'booking_status') || ev.flags?.question === true);
      if (asks) return out({ next, actions: [{ type: 'answer', topics, intents: u.intents, branch: b.branch }], reason: 'own_booking', failed: 'reset' });
      return out({ next, actions: [{ type: 'fixed', key: 'booking_found', vars: { ref: b.ref, branch: b.branch, check_in: b.check_in, check_out: b.check_out } }], reason: 'own_booking', failed: 'reset' });
    }
    t.push('T21');
    return out({ next: 'human', actions: [handoff('booking_lookup', 'handoff', { intent: 'booking_status', slots: noteSlots(u), stopped: state })], reason: 'booking_lookup', failed: 'reset' });
  }
  if (ctx.prev_booking_lookup && kind !== 'small_talk' && (u.booking_ref || u.guest_name || !ev.flags?.has_booking)) {
    t.push('T21');
    return out({ next: 'human', actions: [handoff('booking_lookup', 'handoff', { intent: 'booking_status', slots: noteSlots(u), stopped: state })], reason: 'booking_lookup', failed: 'reset' });
  }
  // 29 Dec 2026 (f1ec685e — "Regarding the booking above…" right after the dates were asked): a new stay is under way only once the
  // guest gave something of it (a date, the guests), in this message or before
  const newStay = input.draft?.kind === 'stay' && ['collecting', 'quoted', 'awaiting_confirmation'].includes(state)
    && (stayStarted(input.draft) || !!(u.check_in || u.check_out || u.nights || u.adults || u.room_type || u.arrival_text || u.departure_text || (u.dates_read && !['none', 'ambiguous'].includes(u.dates_read.status))));
  if (ev.flags?.has_booking && kind !== 'staff_request' && !has('booking_status') && !newStay) {
    const today = ctx.today ?? '';
    const own = ctx.bookings.filter((b) => (b.status === 'confirmed' || b.status === 'request') && (!today || b.check_out >= today))
      .sort((a, b) => a.check_in.localeCompare(b.check_in));
    const next = state === 'new' ? 'inquiry' : state;
    if (own.length) {
      t.push('T57');
      const topics = answerTopics(u).filter((k) => !ROOM_PRICE_TOPICS.has(k) || k === 'price');
      const asks = topics.length > 0 && (u.intents.some((i) => QUESTION_ONLY.includes(i) || i === 'booking_status') || ev.flags?.question === true);
      if (asks) return out({ next, actions: [{ type: 'answer', topics, intents: u.intents, branch: own[0].branch }], reason: 'own_booking', failed: 'reset' });
      // Ahmed, 7 Dec 2026: several upcoming bookings → the nearest, then the others, and «عن أي حجز تسأل؟» (copy.md §4.12)
      if (own.length > 1) {
        return out({ next, actions: [{ type: 'fixed', key: 'booking_found_many', vars: { bookings: own.slice(0, 5).map((b) => ({ ref: b.ref, branch: b.branch, check_in: b.check_in, check_out: b.check_out })) } as never }], reason: 'own_booking', failed: 'reset' });
      }
      return out({ next, actions: [{ type: 'fixed', key: 'booking_found', vars: { ref: own[0].ref, branch: own[0].branch, check_in: own[0].check_in, check_out: own[0].check_out } }], reason: 'own_booking', failed: 'reset' });
    }
    // a booking of this number that ended or was cancelled: the booking-status flow below answers from it (H10)
  }
  if (ev.flags?.has_booking && kind !== 'staff_request' && !has('booking_status') && !ctx.bookings.length && !newStay) {
    const next = state === 'new' ? 'inquiry' : state;
    if (u.booking_ref) {
      t.push('T21');
      return out({ next: 'human', actions: [handoff('booking_lookup', 'handoff', { intent: 'booking_status', slots: noteSlots(u), stopped: state })], reason: 'booking_lookup', failed: 'reset' });
    }
    t.push('T57');
    return out({ next, actions: [{ type: 'fixed', key: 'booking_not_found' }], reason: 'booking_lookup', failed: 'reset' });
  }
  // ── H6 pass 5 (Ahmed, 15 Nov 2026): plain conversation is handled naturally, by the model, before any topic rule ──
  if (kind === 'small_talk') {
    // a bare acknowledgement right after our answer: no reply (never «لم أعرف الإجابة»)
    // 30 Dec 2026 (Ahmed): only a bare thank-you or «ok» — «دقيقة» gets its short answer; a «نعم» with nothing to say yes to gets the next step
    if (u.ack_only && ctx.last_from_us && (ev.flags?.bare_ack !== false || ev.affirm)) return out({ next: state === 'new' ? 'inquiry' : state, actions: [{ type: 'noop' }], reason: 'ack', failed: 'reset' });
    t.push('T4');
    // H10 (41e1a3fb): thanks after a cancellation, with no confirmed booking ahead — the plain approved line (copy.md §4.4)
    if (u.intents.includes('thanks_or_closing') && !ctx.confirmed_upcoming && ctx.recent_cancel) {
      return out({ next: state === 'new' ? 'inquiry' : state, actions: [{ type: 'fixed', key: 'thanks_after_cancel' }], failed: 'reset' });
    }
    const greet = u.intents.includes('greeting') && !u.intents.includes('thanks_or_closing') && !u.ack_only;
    return out({ next: state === 'new' ? 'inquiry' : state, actions: [{ type: 'chat', mode: 'chat', buttons: greet && ctx.unit_kind !== 'dining' && !['collecting', 'quoted'].includes(state) ? 'quick' : null }], failed: 'reset' });
  }
  if (kind === 'out_of_scope') {
    // a short polite redirect — never a hand-off, never «لم أعرف الإجابة», whatever the count
    t.push(state === 'new' ? 'T5' : 'T6');
    return out({ next: state === 'new' ? 'inquiry' : state, actions: [{ type: 'chat', mode: 'redirect' }], out_of_scope_inc: true, failed: 'reset' });
  }
  if (kind === 'unclear') {
    // one clarifying question; still unclear after the guest's answer → the team
    if (ctx.failed_understandings + 1 >= ctx.failed_max) {
      t.push(state === 'new' ? 'T2' : 'T30');
      return out({ next: 'human', actions: [handoff('unclear', 'handoff', { intent: 'unknown', slots: noteSlots(u), stopped: state })], failed: 'inc', reason: 'unclear' });
    }
    t.push(state === 'new' ? 'T4' : 'T6');
    return out({ next: state === 'new' ? 'inquiry' : state, actions: [{ type: 'chat', mode: 'clarify' }], failed: 'inc' });
  }
  if (u.topics.some((k) => ctx.always_handoff.includes(k)) || replyLicence(u.topics, ctx.licences) === 'blocked') return H('always_handoff', 'handoff', u.intents[0] ?? 'other');
  if (has('order_status') || has('table_booking')) return H(has('table_booking') ? 'table_booking' : 'order_status', 'handoff', has('table_booking') ? 'table_booking' : 'order_status');
  // an order written on the Shafa Road number goes to its team (13 Nov 2026); on Airport Road the menu link answers
  if (has('dining_order') && ctx.unit_branch === 'shafa-road') return H('dining_order', 'handoff', 'dining_order');
  // an extension, or an early check-in (the guest's words about an arrival time): the fixed notice AND the team (H6 gaps)
  if (u.topics.includes('extension') || (u.topics.includes('early_late') && earlyArrival(u.dates_text) && (has('stay_service_request') || STAY_INTENTS.some(has) || has('policy_question') || has('other')))) {
    return H('early_extension', 'early_extension', 'stay_service_request');
  }
  // 24 Dec 2026 (Ahmed — "a group of 60 guests" went on as a room booking): a group whose guests need 5 rooms or more goes to
  // sales at once, like 5 rooms stated; the guests or the group may have been written earlier in the conversation
  {
    const df = input.draft?.kind === 'stay' || input.draft?.kind === 'group' ? input.draft.fields : {};
    const adults = Number(u.adults ?? (state === 'booked' ? 0 : df.adults) ?? 0);
    const rooms = Number(u.rooms_count ?? df.rooms_count ?? 0);
    const group = ev.flags?.group_words === true || has('group_request') || df._group === true;
    const family = (ev.flags?.family === true || df._family === true) && ev.flags?.b2b !== true && ev.flags?.partnership !== true;
    if (input.draft?.kind !== 'hall' && !has('hall_request') && group && !family && !(input.draft?.kind === 'group' && df._routed)
        && (rooms === 0 || rooms >= ctx.group_min_rooms) && groupBySize(adults, ctx)
        && (kind === 'booking' || !!u.adults || has('group_request') || STAY_INTENTS.some(has))) {
      return groupOrHall(input, state, t, out, u, 'group', ev.flags?.b2b === true, true);
    }
  }
  // something the team must do (an extension, a late check-out request, maintenance, an order to the room …): the hand-off
  // notice and the team — a request, never «لم أعرف الإجابة» (H6 pass 5)
  if (kind === 'staff_request' && !has('group_request') && !has('hall_request') && !(u.rooms_count && u.rooms_count >= 2)
      && !((input.draft?.kind === 'group' || input.draft?.kind === 'hall') && (u.rooms_count || u.guest_name || u.organisation || u.check_in || u.adults))) {
    // what has a source is answered first (the late check-out fees, the café's menu link), in the same message as the
    // hand-off notice; a request is never a gap
    const topics = u.topics.filter((k) => !STAFF_SKIP.has(k));
    t.push(state === 'new' ? 'T2' : 'T21');
    const first: Action[] = topics.length ? [{ type: 'answer', topics, intents: u.intents, branch: u.branch, mixed: true, nogap: true }] : [];
    return out({ next: 'human', actions: [...first, handoff('staff_request', 'handoff', note(has('dining_order') ? 'dining_order' : 'stay_service_request'))], reason: 'staff_request', failed: 'reset' });
  }
  // a detail for a group or hall request being collected or already sent («أكثر من ٥ غرف», a date, a name): that request
  const openKind = input.draft?.kind === 'group' || input.draft?.kind === 'hall' ? input.draft.kind : null;
  // 7 Dec 2026: an open group draft that never became a group (no rooms count, no office — a family) goes back to the stay
  const openReal = openKind === 'hall' || (!!input.draft && (!!input.draft.fields._routed || groupReal(input.draft.fields))) || Number(u.rooms_count ?? 0) >= 2 || realOrg(u.organisation) || ev.flags?.b2b === true;
  // 29 Dec 2026: the room price asked about several rooms is that request's (5f2681b5)
  const groupPrice = openKind === 'group' && roomPriceAsked(u, ev.flags);
  if (openKind && openReal && (u.kind === 'booking' || editOpen || groupPrice || (openKind === 'group' && !!u.room_type) || STAY_INTENTS.some(has) || has('group_request') || has('hall_request') || u.rooms_count || u.guest_name || u.organisation || u.check_in)) {
    // 16 Dec 2026: a group draft not yet routed that turns out to be 2 … max rooms of one type (no company) → the stay flow
    if (openKind === 'group' && !input.draft?.fields._routed && multiEligible(input, u)) return stayIntent(input, state, t, out, u);
    return groupOrHall(input, state, t, out, u, openKind);
  }
  // 16 Dec 2026 (Ahmed): with «حجز أكثر من غرفة في المحادثة» on, 2 … (hub_group_min_rooms − 1) rooms of one type, a family
  // or friends (no company / office), are booked in the chat as one request — the stay flow with the room count
  if (multiEligible(input, u)) return stayIntent(input, state, t, out, u);
  // rooms: 2–4 → reception; 5 or more → the group request (sales) — both collect the details first (15 Nov 2026); a
  // company or Umrah office is a group request too
  if (u.rooms_count && u.rooms_count >= 2) return groupOrHall(input, state, t, out, u, 'group');
  // the groups topic alone (e.g. "the sales number?") is a question; a group request needs the intent or a stay with it
  // the review of 7 Dec 2026: a group request needs a company / Umrah office (the rooms are above); a family — whatever its
  // size, an Umrah trip included — is a stay: the room types that fit it, or two rooms (engine.ts)
  // Ahmed, 7 Dec 2026: or the guest's own words — a company, a travel agency, an Umrah office, contract / B2B rates
  if (ev.flags?.b2b === true || ((has('group_request') || (u.topics.includes('groups_corporate') && STAY_INTENTS.some(has))) && realOrg(u.organisation))) {
    return groupOrHall(input, state, t, out, u, 'group', ev.flags?.b2b === true);
  }
  if (has('hall_request')) return groupOrHall(input, state, t, out, u, 'hall');

  // outside Armada's services (spec §6.5): the model's polite redirect (H6 pass 5 — never a hand-off)
  const onlyOut = u.intents.every((i) => i === 'out_of_scope' || i === 'greeting' || i === 'thanks_or_closing') && has('out_of_scope');
  if (onlyOut) {
    t.push(state === 'new' ? 'T5' : 'T6');
    return out({ next: state === 'new' ? 'inquiry' : state, actions: [{ type: 'chat', mode: 'redirect' }], out_of_scope_inc: true, failed: 'reset' });
  }

  // H9 fix 3: Hijri dates are read by code (Umm al-Qura) like any other date — no refusal of the Hijri calendar
  const datesWords = !!u.dates_read && u.dates_read.status !== 'none';

  // 1 Jan 2027 (Ahmed — 403fd02c «أصغر مساحة وأقل سعر» after the cards): the room by name, its size and its total, from the cards shown
  if (ev.kind === 'text' && ev.flags?.compare?.length && input.draft?.kind === 'stay' && ['collecting', 'quoted', 'awaiting_confirmation'].includes(state) && !u.check_in && !u.check_out && !datesWords
      && Array.isArray((input.draft.quote as unknown as DraftQuote | null)?.cards) && (input.draft.quote as unknown as DraftQuote).cards.length > 1
      && !(u.adults && u.adults !== Number(input.draft.fields.adults ?? 0))) {
    t.push('T84');
    return out({ next: state, actions: [{ type: 'compare', by: ev.flags.compare }], failed: 'reset' });
  }
  // 1 Jan 2027 (Ahmed — 758d9893): a guest whose own booking is still to come asks a price or a question about it — answered for that
  // booking's dates; never the 30-day list or «متى تنوي الإقامة؟», unless another stay is asked for
  {
    const today = ctx.today ?? '';
    const own = (ctx.bookings ?? []).filter((b) => (b.status === 'confirmed' || b.status === 'request') && (!today || b.check_out >= today)).sort((a, b) => a.check_in.localeCompare(b.check_in));
    const another = STAY_INTENTS.some(has) || ev.flags?.new_stay || ev.flags?.ads_prefill || !!(u.check_in || u.check_out || u.nights || u.adults || u.rooms_count) || datesWords
      || (!!input.draft && !input.draft.fields._routed && (input.draft.kind !== 'stay' || stayStarted(input.draft)) && state !== 'booked');
    if (own.length && !another && ctx.unit_kind !== 'dining' && !has('offer_question') && !has('package_order') && (has('price_question') || kind === 'booking' || roomPriceAsked(u, ev.flags))) {
      const topics = answerTopics(u).filter((k) => !ROOM_PRICE_TOPICS.has(k));
      const next = state === 'new' ? 'inquiry' : state;
      if (topics.length) {
        t.push('T85');
        return out({ next, actions: [{ type: 'answer', topics, intents: u.intents, branch: own[0].branch }], reason: 'own_booking', failed: 'reset' });
      }
      if (!ctx.own_named) {
        t.push('T85');
        return out({ next, actions: [own.length > 1
          ? { type: 'fixed', key: 'booking_found_many', vars: { bookings: own.slice(0, 5).map((b) => ({ ref: b.ref, branch: b.branch, check_in: b.check_in, check_out: b.check_out })) } as never }
          : { type: 'fixed', key: 'booking_found', vars: { ref: own[0].ref, branch: own[0].branch, check_in: own[0].check_in, check_out: own[0].check_out } }], reason: 'own_booking', failed: 'reset' });
      }
    }
  }

  // a new stay (T3 / T7 / T19) — or, while room_booking is off, the booking conversation before H8 (copy.md §4.0); a reply
  // during it (dates, guests) continues it
  const continuing = ['collecting', 'quoted', 'awaiting_confirmation'].includes(state) && (input.draft?.kind === 'stay' || !input.draft) && !!(u.check_in || u.check_out || u.adults || u.nights || datesWords
    || u.room_type || u.children !== null || u.breakfast || u.guest_name || Array.isArray(u.child_ages) || (u.extra_beds !== null && u.extra_beds !== undefined));
  // the review of 7 Dec 2026 (9ae47a4c, ~26 conversations): the ads' prefilled «أبغى أعرف الأسعار والتوفر» is a price
  // question — «يبدأ من» per room type (27 Nov 2026) and the dates asked in the same message
  if (ev.flags?.ads_prefill && !u.check_in && !u.check_out && !datesWords && ctx.unit_kind !== 'dining') {
    if (!pricesShown(ctx, oneBranch(u.branch) ?? ctx.unit_branch)) return H('prices_hidden', 'handoff', 'price_question');
    return stayIntent(input, state, t, out, u, { price: true });
  }
  // 26 Dec 2026: the price of the packages for a day («أسعار الباقات لمناسبة يوم …») is no stay — answered, no nights asked
  const packagePrice = has('offer_question') && ev.flags?.room_price !== true;
  // 29 Dec 2026 (Ahmed — 20a7595a, b728d7b8, 19240108, 7ab194e8, 1687a23a, 1196e390, 43c58768): a room price asked inside a
  // booking message is a price question too — it gets the price («يبدأ من» once, then the totals of the dates)
  const priceAsk = !packagePrice && roomPriceAsked(u, ev.flags);
  if (kind === 'booking' || STAY_INTENTS.some(has) || has('group_request') || (has('price_question') && !packagePrice && (u.check_in || u.check_out || datesWords)) || continuing
      || (priceAsk && input.draft?.kind === 'stay' && ['collecting', 'quoted', 'awaiting_confirmation'].includes(state))) {
    if (state === 'booked') t.push('T19');
    return stayIntent(input, state, t, out, u, priceAsk ? { price: true } : {});
  }
  // H10 (83b51d0b): a discount question is answered from «العروض» only — the offers that apply, or «السعر المعروض هو السعر
  // الحالي لهذه التواريخ» — never an invented discount or «لا يوجد خصم»; the stay flow continues
  // H11 (the lab — h10-20): also right after the quote, when the message gives no new dates
  if (ev.flags?.discount && (!STAY_INTENTS.some(has) || (['quoted', 'awaiting_confirmation'].includes(state) && !(u.dates_read && u.dates_read.status !== 'none')))) {
    t.push(state === 'new' ? 'T5' : 'T6');
    return out({ next: state === 'new' ? 'inquiry' : state, actions: [{ type: 'answer', topics: ['offers'], intents: ['offer_question'], branch: u.branch, discount: true }], failed: 'reset' });
  }
  // H10 (a155d63b): a room's price asked among other questions — the other parts answered from their sources and the dates
  // asked in the same reply (stayIntent's answer), never the room price dropped
  // 2 Jan 2027 (Ahmed): «location and rate» — the price topic is a room's price; beside the address the dates are asked with the answer
  const withPlace = u.topics.includes('price') && u.topics.every((k) => ROOM_PRICE_TOPICS.has(k) || PLACE_TOPICS.has(k));
  const roomPrice = (u.topics.every((k) => ROOM_PRICE_TOPICS.has(k)) || withPlace || ev.flags?.room_price === true) && !has('dining_menu') && !has('eyab_question');
  if ((has('price_question') || priceAsk) && !u.check_in && !u.check_out && (roomPrice || priceAsk)) {
    // H9 fix 3 (Ahmed, 17 Nov 2026): a room price only for dates — the dates and the guests asked, then the real total of
    // those nights from the website's engine (quote_stay, the room cards); never «يبدأ من» or a lowest price. A hidden
    // price → the reception (T9b)
    if (!pricesShown(ctx, oneBranch(u.branch) ?? ctx.unit_branch)) return H('prices_hidden', 'handoff', 'price_question');
    return stayIntent(input, state, t, out, u, { price: true });
  }

  // a booking's status: only the guest's own booking (same phone, spec §2.5 rule 10)
  if (has('booking_status')) {
    const own = u.booking_ref ? ctx.bookings.find((b) => b.ref === u.booking_ref) : ctx.bookings.filter((b) => b.status !== 'cancelled').length === 1 ? ctx.bookings.find((b) => b.status !== 'cancelled') : undefined;
    if (!own) return H('booking_status', 'handoff', 'booking_status');
    t.push(state === 'new' ? 'T5' : state === 'booked' ? 'T18' : 'T6');
    return out({ next: state === 'new' ? 'inquiry' : state, actions: [{ type: 'booking_status', ref: own.ref }], failed: 'reset' });
  }

  // a greeting or thanks the understanding did not class as small talk: the same natural reply (never «لم أعرف الإجابة»)
  if (u.intents.every((i) => i === 'thanks_or_closing' || i === 'greeting')) {
    t.push('T4');
    return out({ next: state === 'new' ? 'inquiry' : state, actions: [{ type: 'chat', mode: 'chat', buttons: u.intents.every((i) => i === 'greeting') && ctx.unit_kind !== 'dining' ? 'quick' : null }], failed: 'reset' });
  }

  // a question with a source (T5 / T6 / T18): compose answers from the payload; no source → T21 (answer_result)
  if (QUESTION_INTENTS.some(has) || has('dining_order') || u.topics.length) {
    t.push(state === 'new' ? 'T5' : state === 'booked' ? 'T18' : 'T6');
    const next: State = state === 'new' ? 'inquiry' : state;
    return out({ next, actions: [{ type: 'answer', topics: u.topics, intents: u.intents, branch: u.branch }], failed: 'reset' });
  }
  // nothing to route (no intent of substance, no topic): one clarifying question, then the team (H6 pass 5)
  if (ctx.failed_understandings + 1 >= ctx.failed_max) {
    t.push(state === 'new' ? 'T2' : 'T30');
    return out({ next: 'human', actions: [handoff('unclear', 'handoff', { intent: 'unknown', slots: noteSlots(u), stopped: state })], failed: 'inc', reason: 'unclear' });
  }
  t.push(state === 'new' ? 'T4' : 'T6');
  return out({ next: state === 'new' ? 'inquiry' : state, actions: [{ type: 'chat', mode: 'clarify' }], failed: 'inc' });
}

type Out = (d: Partial<Decision> & { next: State; actions: Action[] }) => Decision;

/** 29 Dec 2026 (Ahmed): the message asks a ROOM's price — the model's price question about the rooms, or the words themselves («كم
 *  السعر؟», «كم سعرو»); a price of something else (the breakfast, the late check-out) keeps its own source. Right after the cards
 *  the breakfast line is our last message, so a bare «كم سعرو؟» read as breakfast is the rooms' */
export function roomPriceAsked(u: Understanding, f: TurnFlags | null | undefined): boolean {
  if (u.intents.includes('dining_menu' as never) || u.intents.includes('eyab_question' as never) || f?.meal_price) return false;
  if (f?.room_price === true && u.intents.includes('price_question' as never)) return true;
  const only = (extra: string[]) => u.topics.every((k) => ROOM_PRICE_TOPICS.has(k) || extra.includes(k));
  return (u.intents.includes('price_question' as never) && only([])) || (f?.bare_price === true && only(['breakfast', 'extra_bed']));
}
/** the stay can be priced: its branch shows prices and its dates are known */
const priceable = (ctx: Context, f: Record<string, unknown>): boolean =>
  !!oneBranch(f.branch) && pricesShown(ctx, f.branch) && ctx.skills.includes('room_booking') && !!isoDay(f.check_in) && !!isoDay(f.check_out);
/** an understanding with nothing in it (a tap that states one detail) */
const EMPTY_UNDERSTANDING = { kind: 'booking', intents: ['stay_booking'], topics: [], language: 'ar', branch: null, check_in: null, check_out: null, nights: null, dates_text: null, dates_read: null,
  room_type: null, rooms_count: null, adults: null, children: null, child_ages: null, extra_beds: null, breakfast: null, guest_name: null, organisation: null, layout: null, coffee_break: null, booking_ref: null,
  package: null, has_room_booking: null, extra_request: null, complaint: false, frustrated: false, ack_only: false, sensitive: null } as unknown as Understanding;
/** so many rooms asked: booked in the chat while multi-room booking is on, else the request reception arranges */
const roomsAsked = (input: DecideInput, state: State, t: string[], out: Out, u: Understanding): Decision =>
  multiEligible(input, u) ? stayIntent(input, state, t, out, u) : groupOrHall(input, state, t, out, u, 'group');

/** 29 Dec 2026 (Ahmed — 6be43f3c, 56beabca): by the hour, or in and out the same day. Said once that rooms are booked by the night
 *  only, then one night offered — its price at once when the day and the guests are known; asked again → the team */
function nightOnly(input: DecideInput, state: State, t: string[], out: Out, u: Understanding): Decision {
  const ctx = input.ctx;
  const prev = input.draft?.kind === 'stay' && state !== 'booked' ? input.draft.fields : carryFields(input.draft, state, 'stay');
  if (prev._night_told || ctx.night_told) {
    t.push('T75');
    // what the message says of the stay is kept (56beabca — the couple was asked for again later)
    const kept = mergeFields(prev, { ...u, check_in: null, check_out: null, nights: null, dates_read: null, extra_request: null, dates_rel: undefined } as Understanding, ctx.unit_branch, ctx.unit_kind);
    return out({ next: 'human', actions: [handoff('day_use', 'handoff', { intent: 'stay_booking', slots: { ...publicSlots(kept), extra_request: joinExtra(prev.extra_request, 'إقامة بالساعات') }, stopped: stopped(state) })], reason: 'day_use',
      ...(prev._night_told ? { draft_patch: { kind: 'stay', fields: kept } } : {}), failed: 'reset' });
  }
  t.push('T74');
  const today = ctx.today ?? clockToday();
  const day = isoDay(u.check_in) ?? isoDay(u.dates_read?.check_in) ?? isoDay(u.dates_read?.candidates?.[0]) ?? isoDay(prev.check_in);
  const ci = day && day >= today ? day : null;
  const fields: Record<string, unknown> = { ...mergeFields({ ...prev, check_in: null, check_out: null, nights: null }, { ...u, check_in: ci, check_out: ci ? addDaysIso(ci, 1) : null, nights: ci ? 1 : null, dates_read: null, extra_request: null, dates_rel: undefined } as Understanding,
    ctx.unit_branch, ctx.unit_kind), _night_told: true, _dates_pending: null, _dq: null, _dq_again: null, _last_ask: null };
  const replace = !!input.draft && (input.draft.kind !== 'stay' || state === 'booked');
  if (!ci) return out({ next: 'collecting', actions: [{ type: 'night_only', ask: true }], draft_patch: { kind: 'stay', fields }, draft_replace: replace, failed: 'reset' });
  const d = stayIntent(input, state, t, out, null, { fields });
  return { ...d, actions: [{ type: 'night_only', ask: false }, ...d.actions] };
}

/** the flow a «مع الفريق» turn continues: the state before the hand-off (a new episode's «جديدة» counts as «استفسار») */
export function baseState(ctx: Context): State {
  const s = ctx.state_before_human;
  return s && ASSISTANT_STATES.includes(s) && s !== 'new' ? s : 'inquiry';
}

/** 26 Dec 2026: a message with nothing in it to answer — a greeting, a word for the team, «ما زلت أنتظر» (or one not understood) */
const nothingAsked = (u: Understanding | null): boolean => !u || ((['small_talk', 'unclear', 'sensitive'].includes(String(u.kind))
  || u.intents.every((i) => ['greeting', 'thanks_or_closing', 'human_request', 'other', 'complaint'].includes(i))) && !u.check_in && !u.dates_read && !u.adults && !u.nights);

/** an action that puts room prices in front of the guest (the dates question of «السعر أولًا» without its list does not) */
const showsPrices = (a: Action): boolean => (a.type === 'price_from' ? a.lines !== false : a.type === 'answer' ? a.discount === true
  : ['stay_prices', 'price_repeat', 'compare', 'quote', 'send_room_cards', 'breakfast_prompt', 'example_night'].includes(a.type));

/** H6c: a guest turn while «مع الفريق» and not silent. waiting → the decision of the flow before the hand-off, its
 *  hand-offs turned into additions to the waiting one (handoff_add, no notice), the state kept «مع الفريق» (T36 answered
 *  in place, T37 added to the hand-off); resume → the same decision as if the hand-off had not happened (T38); a hand-off
 *  from it is a new one (the database alerts again) */
function humanTurn(input: DecideInput, t: string[]): Decision {
  const ctx = input.ctx;
  const base = baseState(ctx);
  // 26 Dec 2026 (Ahmed's decision — 758d9893, 598d0dd8): with the team, a greeting alone, a staff member written to by name or
  // "I am still waiting" is answered by the «still with the team» line (at most once an hour, the staff alerted again) and
  // stays the team's — also when the assistant could take the chat back; never a fresh welcome
  const g = input.event.type === 'guest' ? input.event : null;
  const gu = g?.understanding ?? null;
  const plain = !!g && g.kind === 'text' && nothingAsked(gu);
  const greets = plain && !!gu && gu.kind === 'small_talk' && gu.intents.includes('greeting') && !gu.intents.includes('thanks_or_closing') && !gu.ack_only;
  const late = g?.flags?.waiting_complaint === true || g?.flags?.nudge === true;
  const named = g?.flags?.staff_named === true;
  // 2 Jan 2027 (Ahmed): a lost item, an arrival time, «ما حجزت», the contract link and more nights have their own answers, also here
  const own = !!g?.flags && (g.flags.lost || ctx.lost_open || g.flags.not_booked || g.flags.arrival_only || g.flags.extend || (g.flags.asks_link && ctx.contract_link));
  if (g && !own && ((plain && (greets || late || named)) || (named && ctx.human_phase === 'resume'))) {
    return { next: 'human', actions: [{ type: 'team_ack', kind: late ? 'sorry' : 'waiting' }], transitions: [...t, 'T65'], reason: 'waiting', resume_state: base, failed: 'reset' } as Decision;
  }
  // 7 Dec 2026: media while the team waits is for the team (a document they asked for) — never the «write it as text» question
  // 26 Dec 2026: nor a message type we cannot open — the team has it on the phone
  const held = ctx.human_phase === 'waiting';
  let inner = decide({ ...input, state: base, ctx: { ...ctx, human_phase: null, held, prev_media_ask: held ? true : ctx.prev_media_ask, prev_unsupported: held ? true : ctx.prev_unsupported } });
  if (inner.reason === 'not_booked') return { ...inner, transitions: [...t, 'T36', ...inner.transitions.filter((x) => x !== 'T1')] };
  // 2 Jan 2027 (Ahmed — «السعر غالي» to the colleague who was collecting a payment got the 30-day price list): while the team has the
  // conversation no price list and no room cards for a remark — it joins the note, and the chat stays theirs. Prices only for a price
  // question that carries its dates, for our own buttons, or for the details of a stay whose dates this chat already has
  if (g && g.kind === 'text') {
    const fl = g.flags ?? null;
    const remark = fl?.too_expensive === true || (fl?.price_objection === true && !roomPriceAsked(gu ?? EMPTY_UNDERSTANDING, fl));
    const dated = !!gu && !!(gu.check_in || gu.check_out || (gu.dates_read && gu.dates_read.status !== 'none'));
    // (several rooms handed over keep their dates in a group's draft: «كم سعر الغرفة الواحدة؟» after it never asks for them again)
    const held0 = input.draft?.kind === 'stay' || input.draft?.kind === 'group' ? input.draft.fields : {};
    const f0 = (inner.draft_patch?.kind === 'stay' ? { ...inner.draft_patch.fields, check_in: inner.draft_patch.fields.check_in ?? held0.check_in } : held0) as Record<string, unknown>;
    const goesOn = !!gu && stayDetail(gu) && !!isoDay(f0.check_in) && (inner.draft_patch?.kind ?? input.draft?.kind) === 'stay';
    const priced = inner.actions.some(showsPrices);
    if (!dated && !goesOn && (priced || (remark && !inner.actions.some((a) => a.type === 'handoff')))) {
      const branch = oneBranch(f0.branch) ?? ctx.unit_branch;
      if (!remark && (!isoDay(f0.check_in) || fl?.other_days) && branch && (roomPriceAsked(gu!, fl) || fl?.question)) {
        // a new price question with no dates: the dates are asked, without a price
        const at = inner.actions.findIndex(showsPrices);
        inner = { ...inner, actions: inner.actions.flatMap((a, i) => (showsPrices(a) ? (i === at ? [{ type: 'price_from', branch, lines: false } as Action] : []) : [a])),
          ...(inner.draft_patch ? { draft_patch: { ...inner.draft_patch, fields: { ...inner.draft_patch.fields, _from_sent: null, _from_room: null } } } : {}) };
      } else {
        return { next: 'human', actions: [{ type: 'handoff_add', reason: 'remark', note: { intent: 'remark', slots: { ...(gu ? noteSlots(gu) : {}), remark: remark ? 'يرى أن السعر مرتفع' : roomPriceAsked(gu ?? EMPTY_UNDERSTANDING, fl) ? 'سأل عن السعر' : 'تفاصيل إقامة' }, stopped: base } }], transitions: [...t, 'T97'], reason: 'waiting', resume_state: base, failed: 'reset' } as Decision;
      }
    }
  }
  if (ctx.human_phase === 'resume') {
    return { ...inner, transitions: ['T38', ...inner.transitions.filter((x) => x !== 'T1')], resumed: true, reason: inner.next === 'human' ? inner.reason : inner.reason ?? 'resume' };
  }
  // 29 Dec 2026 (Ahmed — ba9a6c83): the rest of the message just handed over («موجودة؟») is part of that request — the notice is
  // never followed by a question of ours; a guest who gives new stay details goes on as before
  if (ctx.just_handed && gu && !(gu.check_in || gu.check_out || gu.adults || gu.nights || gu.room_type || (gu.dates_read && gu.dates_read.status !== 'none'))
      && inner.actions.some((a) => a.type === 'ask' || a.type === 'dates_question' || (a.type === 'chat' && a.mode === 'clarify'))) {
    return { next: 'human', actions: [{ type: 'handoff_add', reason: inner.reason ?? 'staff_request', note: { intent: gu.intents[0] ?? 'other', slots: noteSlots(gu), stopped: base } }], transitions: [...t, 'T37'], reason: 'waiting', resume_state: base, failed: 'reset' } as Decision;
  }
  let added = false;
  const actions: Action[] = [];
  for (const a of inner.actions) {
    if (a.type === 'handoff') {
      added = true;
      actions.push({ type: 'handoff_add', reason: a.reason, note: a.note, ...(a.priority ? { priority: a.priority } : {}) });
    } else if (a.type === 'fixed' && a.key === 'third_language' && inner.next === 'human') {
      // the bilingual line once is enough: the team already has the conversation
      added = true;
    } else if (a.type === 'chat' && a.mode === 'clarify') {
      // 26 Dec 2026 (598d0dd8 — "which msg?"): the team has the request — never asked to say it again
      actions.push({ type: 'team_ack', kind: late ? 'sorry' : 'waiting' });
    } else if (a.type === 'fixed' && a.key === 'how_help' && !ctx.first_reply) {
      // 30 Dec 2026: nor «كيف نساعدك؟» to a guest who waits for the team (a photo, a remark) — the team's line
      actions.push({ type: 'team_ack', kind: g?.kind === 'media' ? 'added' : 'waiting' });
    } else actions.push(a);
  }
  if (late && !actions.some((a) => a.type === 'team_ack')) actions.unshift({ type: 'team_ack', kind: 'sorry' });
  const transitions = [...t, added ? 'T37' : 'T36', ...inner.transitions.filter((x) => x !== 'T1')];
  return {
    ...inner,
    next: 'human',
    actions: actions.length ? actions : [{ type: 'noop' }],
    transitions,
    // the flow continues under the hand-off: a booking asked while waiting keeps its draft and its state for the resume
    resume_state: inner.next === 'human' || inner.next === 'closed' ? base : inner.next,
    reason: added ? inner.reason : 'waiting',
  };
}

const clockToday = (): string => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
/** a package order (Ahmed, 18 Nov 2026): the branch (named, else the guest's own booking on that date, else the number's),
 *  the occasion's date (resolved by code, dates.ts) and whether the guest has a room booking — asked together at most
 *  twice, then ONE hand-off to reception with them. The lead time (Ahmed, 19 Nov 2026): one day, never a strict 24 hours —
 *  an occasion tomorrow or later is accepted at any hour (11 pm for tomorrow included); an occasion TODAY is never refused:
 *  it goes to reception at once to check whether it can be arranged today («لنفس اليوم», T49); a past date is asked again
 *  as for any booking (T41) */
function packageOrder(input: DecideInput, state: State, t: string[], out: Out, u: Understanding, _affirm: boolean): Decision {
  const ctx = input.ctx;
  const flags = input.event.type === 'guest' ? input.event.flags : null;
  // 26 Dec 2026 (Ahmed): a room being booked in this chat — the package joins that booking, nothing about the stay is asked again
  if (input.draft?.kind === 'stay' && state !== 'booked' && ctx.skills.includes('room_booking') && ctx.instant_booking !== false && ctx.unit_kind !== 'dining' && stayStarted(input.draft)) {
    return packageOnStay(input, state, t, out, u);
  }
  const prev = input.draft?.kind === 'package' ? input.draft.fields : {};
  const replace = !!input.draft && input.draft.kind !== 'package';
  const f: Record<string, unknown> = { ...prev };
  // the keys of the retired 24-hour notice (a draft opened before 19 Nov 2026) are dropped
  delete f._notice;
  delete f._notice_date;
  delete f.insists;
  if (u.package) f.package = String(u.package).slice(0, 60);
  // the branch (Ahmed, 19 Nov 2026): the one the guest names; «الفرعين» → asked; else the guest's own booking on that date;
  // else the branch of the number the guest wrote to (named in the next question, so the guest can change it)
  if (u.branch === 'airport-road' || u.branch === 'shafa-road') {
    f.branch = u.branch;
    f._branch_src = 'guest';
  } else if (u.branch === 'both') {
    f.branch = null;
    f._branch_src = 'both';
  }
  if (typeof u.has_room_booking === 'boolean') f.has_room_booking = u.has_room_booking;
  // 26 Dec 2026: the nights and the guests written with the package are kept for the room (fromPackage)
  if (u.nights) f._nights = u.nights;
  if (u.adults) f._adults = u.adults;
  if (u.children !== null && u.children !== undefined) f._children = u.children;
  if (Array.isArray(u.child_ages)) f._child_ages = u.child_ages;
  const today = ctx.today ?? clockToday();
  const said = u.check_in ?? u.dates_read?.check_in ?? null;
  const past = !said && u.dates_read?.status === 'past' ? u.dates_read.candidates[0] ?? null : (said && said < today ? said : null);
  // a question asked with the order («كم سعر الذهبية؟ أبيها الخميس») is answered first, from the offers
  const first: Action[] = u.intents.includes('offer_question' as never) || u.intents.includes('price_question' as never)
    ? [{ type: 'answer', topics: ['offers'], intents: ['offer_question'], branch: u.branch === 'both' ? null : u.branch, mixed: true }] : [];
  const routed = (fields: Record<string, unknown>, transition: string, notice: NoticeKey = 'package_handed'): Decision => {
    t.push(transition);
    const slots = Object.fromEntries(Object.entries(fields).filter(([k, v]) => !k.startsWith('_') && v !== null && v !== undefined && v !== ''));
    return out({ next: 'human', actions: [...first, handoff('package_order', notice, { intent: 'package_order', slots, stopped: state })],
      draft_patch: { kind: 'package', fields: { ...fields, _routed: true } }, draft_replace: replace, reason: 'package_order', failed: 'reset' });
  };
  if (past) {
    // a past date: asked again, as for any booking (copy.md §2 «dates_past»)
    t.push('T41');
    return out({ next: 'collecting', actions: [...first, { type: 'dates_question', why: 'past', status: 'past', candidates: [past], pending: null }],
      draft_patch: { kind: 'package', fields: { ...f, date: null } }, draft_replace: replace, failed: 'reset' });
  }
  if (said) {
    f.date = said;
    f.same_day = said === today ? true : null;
  }
  // 26 Dec 2026 (598d0dd8): the day the guest already gave for the occasion, before a package was named — never asked again
  if (!f.date && typeof ctx.occasion_date === 'string' && ctx.occasion_date >= today) f.date = ctx.occasion_date;
  // the guest's own booking on that date tells the branch and that there is a room booking
  const own = ctx.bookings.filter((b) => b.status !== 'cancelled' && (typeof f.date === 'string' ? b.check_in <= f.date && f.date <= b.check_out : b.check_out >= today));
  if (own.length === 1) {
    if (!f.branch || f._branch_src === 'number') {
      f.branch = own[0].branch;
      f._branch_src = 'booking';
    }
    if (typeof f.has_room_booking !== 'boolean' && typeof f.date === 'string' && own[0].branch === f.branch) f.has_room_booking = true;
  }
  if (!f.branch && f._branch_src !== 'both' && ctx.unit_kind === 'branch' && (ctx.unit_branch === 'airport-road' || ctx.unit_branch === 'shafa-road')) {
    f.branch = ctx.unit_branch;
    f._branch_src = 'number';
  }
  // an occasion today: never refused — reception checks at once whether it can be arranged today (copy.md §5)
  if (f.same_day === true && f.date === today) return routed(f, 'T49', 'package_same_day');
  if (f.same_day === true) f.same_day = null;
  // Ahmed, 16 Dec 2026 (the ads funnel — a guest wrote a two-night stay in a package conversation and was asked again whether
  // they had a room booking): a stay range given (an arrival and a departure or the nights) without a booking of their own
  // means they need the room — the rooms are quoted at once (the normal stay flow, its cards), the package travels on the
  // stay draft (package_request — in every hand-off note) and goes to reception once the room is booked (bookResult)
  const stayIn = u.check_in ?? u.dates_read?.check_in ?? null;
  const stayRange = !!stayIn && !!(u.check_out || u.dates_read?.check_out || (typeof u.nights === 'number' && u.nights > 0));
  // 26 Dec 2026 (3cd67b52, be80f91f): a room asked beside the package («بكم الغرفة لليلة؟») with the occasion's date known — quoted
  // from that date, the date never asked a second time
  const roomToo = !!(f.date || stayIn) && !!(u.nights || u.adults || u.room_type || flags?.room_price || u.intents.includes('availability_question' as never));
  if ((stayRange || roomToo) && f.has_room_booking !== true && (f.branch === 'airport-road' || f.branch === 'shafa-road') && ctx.skills.includes('room_booking') && ctx.unit_kind !== 'dining') {
    t.push('T57');
    const pkg = typeof f.package === 'string' && f.package ? f.package : null;
    const base = fromPackage({ kind: 'package', version: 1, id: '', fields: { ...f, package: pkg, date: typeof f.date === 'string' ? f.date : stayIn } } as unknown as Draft);
    // the stay range just written is the stay's; the occasion's date stays the package's
    return stayIntent(input, state, t, out, u, { fields: syncPackage({ ...base, ...(stayRange ? { check_in: null, check_out: null } : {}) }) });
  }
  // the order already reached reception: a further word about it joins that request — nothing is asked again
  if (prev._routed) return routed(f, 'T48');
  const missing: ('branch' | 'date' | 'booking')[] = [];
  if (!f.branch) missing.push('branch');
  if (!f.date) missing.push('date');
  if (typeof f.has_room_booking !== 'boolean') missing.push('booking');
  const asked = Number(prev._asks ?? 0);
  if (missing.length && asked < 2) {
    t.push('T47');
    const branchDefault = f._branch_src === 'number' && typeof f.branch === 'string' ? f.branch : null;
    return out({ next: 'collecting', actions: [...first, { type: 'package_ask', missing, package: typeof f.package === 'string' ? f.package : null, branch_default: branchDefault }],
      draft_patch: { kind: 'package', fields: { ...f, _asks: asked + 1 } }, draft_replace: replace, failed: 'reset' });
  }
  return routed(f, 'T48');
}

/** a stay whose details the guest has begun to give in this chat (a date, a pending date, the nights, the guests or a quote) */
const stayStarted = (d: Draft): boolean => {
  const f = d.fields;
  return !!(f.check_in || pendingDates(d) || f.nights || f.adults || (d.quote && Array.isArray((d.quote as unknown as { cards?: unknown[] }).cards)));
};
/** 26 Dec 2026 (Ahmed's item 3 — 3cd67b52, be80f91f, 598d0dd8): a package named while a room is being booked. It is kept on the
 *  booking: the occasion's date is the day given for it inside the stay, else the arrival (one short question only when the
 *  day given is outside the stay); «هل لديك حجز؟» is not asked; the room quote goes on and the request reaches reception with
 *  the booking (bookResult) or with whatever hand-off the stay needs (package_request) */
function packageOnStay(input: DecideInput, state: State, t: string[], out: Out, u: Understanding): Decision {
  const f: Record<string, unknown> = { ...input.draft!.fields, _pkg_on: true, _last_ask: null };
  const name = u.package ? String(u.package).slice(0, 60) : null;
  if (name) f._pkg = name;
  const said = isoDay(u.check_in) ?? isoDay(u.dates_read?.check_in);
  const range = u.own_range ?? !!(u.check_out || u.dates_read?.check_out || u.nights);
  const ci = isoDay(f.check_in);
  const co = isoDay(f.check_out);
  t.push('T67');
  let own: Understanding | null = u;
  if (said && !range && ci) {
    own = { ...u, check_in: null, check_out: null, dates_read: null, dates_rel: undefined } as Understanding;
    if (said >= ci && said <= (co ?? addDaysIso(ci, 30))) f._pkg_date = said;
    else if (!f._pkg_date_asked) {
      f._pkg_date_asked = true;
      syncPackage(f);
      return out({ next: state, actions: [{ type: 'fixed', key: 'package_date_confirm', vars: { date: ci } }], draft_patch: { kind: 'stay', fields: f }, failed: 'reset' });
    } else own = u;
  }
  // the day the package is priced for follows the dates this message gives
  if (range && said) f._pkg_date = syncPackage({ ...f, check_in: said, check_out: isoDay(u.check_out) ?? isoDay(u.dates_read?.check_out) })._pkg_date;
  syncPackage(f);
  // which package: the list from the offers (at the prices of the occasion's date) when none is named yet
  const lead: Action[] = typeof f._pkg === 'string' && f._pkg ? [{ type: 'package_noted', package: f._pkg, date: isoDay(f._pkg_date) ?? (range && said ? said : ci) }]
    : [{ type: 'answer', topics: ['offers'], intents: ['offer_question'], branch: null, mixed: true, nogap: true }];
  const tapped = input.event.type === 'guest' && input.event.kind === 'button';
  const PKG_TOPICS = new Set(['offers', 'decoration', 'price', 'booking_new']);
  const wrote = !tapped || (input.event.type === 'guest' && !!input.event.understanding);
  if (own && wrote) own = { ...own, topics: own.topics.filter((k) => !PKG_TOPICS.has(k)) };
  const d = stayIntent({ ...input, draft: { ...input.draft!, fields: f } }, state, t, out, wrote ? own : null, { fields: f, quiet: true });
  return { ...d, actions: [...lead, ...d.actions] };
}

function groupOrHall(input: DecideInput, state: State, t: string[], out: Out, u: Understanding, kind: 'hall' | 'group', b2b = false, size = false): Decision {
  const skill = kind === 'hall' ? 'hall_request' : 'group_request';
  if (!input.ctx.skills.includes(skill)) {
    // Ahmed, 15 Nov 2026 21:20: the details first (one or two natural questions, at most twice), then ONE routing with
    // them — reception for 2–4 rooms (the staff alert's line), sales for 5+ rooms, a company or office, Umrah or the hall
    // (a partner enquiry, the sales email, one confirmation with the sales contacts); a later detail updates that request
    const ctx = input.ctx;
    const prev = input.draft?.kind === kind ? input.draft.fields : carryFields(input.draft, state, kind);
    const fields = mergeFields(prev, u, ctx.unit_branch, ctx.unit_kind);
    if (size) fields._size = true;
    if (u.topics.includes('umrah')) fields._umrah = true;
    if (b2b || (input.event.type === 'guest' && input.event.flags?.b2b === true)) fields._b2b = true;
    const replace = !!input.draft && input.draft.kind !== kind;
    // a question asked with the request («كم سعر القاعة؟») is answered first (H6 gaps)
    const topics = answerTopics(u);
    const asksQ = u.intents.some((i) => QUESTION_INTENTS.includes(i) && i !== 'other' && i !== 'booking_status');
    const first: Action[] = topics.length && asksQ ? [{ type: 'answer', topics, intents: u.intents, branch: u.branch, mixed: true }] : [];
    // 29 Dec 2026 (Ahmed — 5f2681b5, 1125739c, 2bd04110): 2–4 rooms for reception get the price of one room for their dates before
    // the hand-off, and the name is never asked for first; a type named later gets that type's price
    const gf = input.event.type === 'guest' ? input.event.flags : null;
    const asksPrice = kind === 'group' && roomPriceAsked(u, gf);
    const named = fields.room_type && fields.room_type !== 'any' ? String(fields.room_type) : null;
    if (prev._routed) {
      t.push('T3c');
      const route = prev._route === 'reception' ? 'reception' : 'sales';
      const changed = ['rooms_count', 'check_in', 'check_out', 'adults', 'children', 'child_ages', 'room_type', 'guest_name', 'organisation', 'extra_request', 'breakfast', 'layout', 'coffee_break'].some((k) => JSON.stringify(prev[k] ?? null) !== JSON.stringify(fields[k] ?? null));
      const priced = kind === 'group' && route === 'reception' && priceable(ctx, fields) && (asksPrice || (!!named && named !== prev.room_type));
      if (priced) t.push('T77');
      // 1 Jan 2027 (Ahmed): several rooms are reception's to arrange — with the assistant again (a colleague gave it back, or the queue let
      // it go) a new detail, or a price asked again, hands the request over again; never «جمع التفاصيل» with nobody told
      if (route === 'reception' && !ctx.held) {
        return out({ next: 'human', actions: [...first, ...(priced ? [{ type: 'stay_prices', fields, only: named, per_room: true } as Action] : []),
          handoff('multi_room', 'multi_room', { intent: 'stay_booking', slots: fields, stopped: state })], draft_patch: { kind, fields }, reason: 'multi_room', failed: 'reset' });
      }
      return out({ next: state, actions: [...first, ...(priced ? [{ type: 'stay_prices', fields, only: named, per_room: true } as Action] : []),
        ...(changed || !priced ? [{ type: 'request_update', kind, route, fields } as Action] : [])], draft_patch: { kind, fields }, failed: 'reset' });
    }
    const reception = kind === 'group' && groupRoute(kind, fields, ctx.group_min_rooms) === 'reception';
    // dates read but to be confirmed are confirmed here too, never asked for again
    if (reception && ['confirm', 'order', 'past'].includes(String(u.dates_read?.status))) {
      const q = datesQuestion(u, prev, ctx, t, out, !!input.draft && input.draft.kind !== 'stay', gf);
      if (q) return q;
    }
    const missing = missingGroup(kind, fields).filter((k) => !(reception && k === 'guest_name'));
    if (reception && asksPrice && missing.includes('dates') && ctx.price_first && !prev._from_sent && oneBranch(fields.branch) && pricesShown(ctx, fields.branch)) {
      t.push('T51');
      return out({ next: 'collecting', actions: [...first, { type: 'price_from', branch: String(fields.branch), ...(named ? { only: named } : {}) }], draft_patch: { kind, fields: { ...fields, _from_sent: true } }, draft_replace: replace, failed: 'reset' });
    }
    const asked = Number(prev._asks ?? 0);
    // 24 Dec 2026 (Ahmed): a group decided by its size reaches sales at once — with the date and the guests known nothing more is
    // asked; otherwise one question, never two
    const enough = fields._size === true && !!fields.check_in && !!fields.adults;
    if (missing.length && !enough && asked < (fields._size === true ? 1 : 2)) {
      t.push(state === 'collecting' ? 'T8' : 'T3');
      const slots = asked === 0 && kind === 'group' && !reception && !fields.organisation ? [...missing.slice(0, 3), 'organisation'] : missing.slice(0, 3);
      return out({ next: 'collecting', actions: [...first, { type: 'ask', slots }], draft_patch: { kind, fields: { ...fields, _asks: asked + 1 } }, draft_replace: replace, failed: 'reset' });
    }
    const route = groupRoute(kind, fields, ctx.group_min_rooms);
    const routed = { ...fields, _routed: true, _route: route };
    if (route === 'sales') {
      t.push('T3b');
      return out({ next: 'inquiry', actions: [...first, { type: 'partner_enquiry', kind }], draft_patch: { kind, fields: routed }, draft_replace: replace, failed: 'reset' });
    }
    t.push(state === 'new' ? 'T2' : 'T21');
    const priced = reception && priceable(ctx, fields);
    if (priced) t.push('T77');
    return out({ next: 'human', actions: [...first, ...(priced ? [{ type: 'stay_prices', fields, only: named, per_room: true } as Action] : []), handoff('multi_room', 'multi_room', { intent: 'stay_booking', slots: routed, stopped: state })],
      draft_patch: { kind, fields: routed }, draft_replace: replace, reason: 'multi_room', failed: 'reset' });
  }
  // H8: collect the details, then the partner enquiry (T3 → T3b)
  const fields = mergeFields(input.draft?.kind === kind ? input.draft.fields : carryFields(input.draft, state, kind), u, input.ctx.unit_branch, input.ctx.unit_kind);
  const replace = !!input.draft && input.draft.kind !== kind;
  const missing = kind === 'hall' ? ['check_in', 'adults', 'guest_name'].filter((k) => !fields[k]) : ['rooms_count', 'check_in', 'adults', 'guest_name'].filter((k) => !fields[k]);
  if (missing.length) {
    t.push(state === 'collecting' ? 'T8' : 'T3');
    return out({ next: 'collecting', actions: [{ type: 'ask', slots: missing.slice(0, 2) }], draft_patch: { kind, fields }, draft_replace: replace, failed: 'reset' });
  }
  t.push('T3b');
  return out({ next: 'inquiry', actions: [{ type: 'partner_enquiry', kind }], draft_patch: { kind, fields }, draft_replace: replace, draft_close: 'confirmed', failed: 'reset' });
}

/** H8: what a stay still needs before the quote, in the booking form's order — the branch (a dining number), the dates
 *  and the guests (asked together), breakfast (required, no default), the children's ages only with breakfast */
/** S1: what the summary still needs about the guest — the full name, then (Instagram / Messenger) the mobile number */
export function contactMissing(f: Record<string, unknown>, ctx: { needs_phone?: boolean }): 'guest_name' | 'phone' | null {
  if (!String(f.guest_name ?? '').trim()) return 'guest_name';
  if (ctx.needs_phone && !/^\+[1-9][0-9]{7,14}$/.test(String(f.phone ?? ''))) return 'phone';
  return null;
}
export function bookingMissing(f: Record<string, unknown>, unitKind: 'branch' | 'dining' | 'brand' = 'branch'): string[] {
  const m: string[] = [];
  if (!f.branch && unitKind !== 'branch') m.push('branch');
  // H9 fix 3: the arrival known, only the departure (or the nights) is asked
  if (!f.check_in) m.push('dates');
  else if (!f.check_out) m.push('departure');
  if (!f.adults) m.push('adults');
  // the price flow (Ahmed, 6 Dec 2026): breakfast is no longer asked before the price — the stay is quoted without it, the
  // breakfast prices follow in the same reply, the choice (and the children's ages with it) comes after (preSummary)
  return m;
}
/** what the summary still needs once a room is picked (6 Dec 2026): the breakfast choice, the children's ages with breakfast,
 *  then the guest's name (and the mobile number on Instagram / Messenger) */
export function preSummary(f: Record<string, unknown>, ctx: { needs_phone?: boolean }): 'breakfast' | 'meal_event' | 'child_ages' | 'guest_name' | 'phone' | null {
  // 7 Dec 2026: in the plans flow «مع وجبات» without the plan is not yet a choice (meals.ts mealChosen)
  if (!mealChosen(f)) return 'breakfast';
  // 13 Dec 2026 (seasonal meals, session 2): an event meal offered for the stay (engine.ts syncEvents — only while
  // «عرض وجبات المناسبات في المحادثة» is on) is asked once, after the meal choice
  if (eventPending(f)) return 'meal_event';
  if (agesNeeded(f)) return 'child_ages';
  return contactMissing(f, ctx);
}
/** breakfast chosen with children whose ages are not all known */
export const agesNeeded = (f: Record<string, unknown>): boolean => (f.breakfast === 'with' || eventChosen(f)) && mealChosen(f) && Number(f.children ?? 0) > 0 && !agesComplete(f);
/** the event meals offered for the stay (the engine's _events) and the guest has not answered yet (meal_event undefined) */
export const eventPending = (f: Record<string, unknown>): boolean => Array.isArray(f._events) && (f._events as unknown[]).length > 0 && f.meal_event === undefined;
/** the guest added an event meal (its id) */
export const eventChosen = (f: Record<string, unknown>): boolean => typeof f.meal_event === 'string' && f.meal_event.length > 0;
/** «أضف المناسبة» / «لا، شكرًا» (hube:add:<id> / hube:no) */
export function parseEventTap(id: string | null | undefined): { add: string | null } | null {
  if (!id) return null;
  if (id === 'hube:no') return { add: null };
  const m = /^hube:add:([0-9a-f-]{36})$/.exec(id);
  return m ? { add: m[1] } : null;
}
/** the stay's own details (6 Dec 2026): a question asked again with none of these changed is a repeated question */
const STAY_DETAIL_KEYS = ['branch', 'check_in', 'check_out', 'nights', 'adults', 'children', 'child_ages', 'breakfast', 'meal_event', 'room_type', 'guest_name', 'phone', 'rooms'];
const sameDetails = (a: Record<string, unknown>, b: Record<string, unknown>): boolean =>
  STAY_DETAIL_KEYS.every((k) => JSON.stringify(a[k] ?? null) === JSON.stringify(b[k] ?? null));
/** the slots one question asks: the branch, the dates and the guests together; then breakfast; then the ages */
export function askGroup(missing: string[]): string[] {
  const first = missing.filter((k) => k === 'branch' || k === 'dates' || k === 'departure' || k === 'adults');
  return first.length ? first : missing.slice(0, 1);
}
const QUESTION_ONLY = ['facility_question', 'policy_question', 'location_question', 'offer_question', 'eyab_question', 'payment_question', 'dining_menu'];

/** quiet (26 Dec 2026): a package just noted — the cards already sent are not explained again, one line says the next step */
type StayOpts = { price?: boolean; fields?: Record<string, unknown>; quiet?: boolean };
/** S14: what the line about the other branch already answers */
const CROSS_TOPICS = new Set(['jacuzzi_balcony', 'room_types', 'facilities', 'branch_info', 'branch_compare', 'room_amenities']);
/** 26 Dec 2026 (Ahmed): the questions a type itself answers («عندكم غرفة مهيأة؟») — not answered from the cards («نعم، يتوفر…») in a
 *  reply whose next line says that this type has nothing free on the guest's dates */
export const ROOM_GONE_TOPICS = new Set(['room_types', 'availability', 'jacuzzi_balcony', 'accessible']);

const dqSig = (r: { status: string; why?: string | null; candidates?: string[] | null }): string => `${r.status}:${r.why ?? ''}:${(r.candidates ?? []).join(',')}`;
/** H9 fix 3: the dates the resolver could not settle (a past date, a departure before the arrival, the weekend, «الأسبوع
 *  الجاي», a weekday that does not match the day, a bare day that passed) — ONE question with the candidate(s), the rest of
 *  the stay kept; a confirm keeps the dates shown as pending for «نعم» */
function datesQuestion(u: Understanding | null, prev: Record<string, unknown>, ctx: Context, t: string[], out: Out, replace: boolean, flags: TurnFlags | null = null): Decision | null {
  const r = u?.dates_read;
  if (!r || r.status === 'exact' || r.status === 'none') return null;
  const fields = mergeFields(prev, { ...u!, check_in: null, check_out: null, nights: null } as Understanding, ctx.unit_branch, ctx.unit_kind);
  const pending = r.status === 'confirm' && r.check_in ? { check_in: r.check_in, check_out: r.check_out } : null;
  if (flags?.group_words) fields._group = true;
  if (flags?.family) fields._family = true;
  // S14: the other branch's room type is said with the dates question too
  const cross = crossBranch(ctx, u, flags, fields);
  if (cross.length) t.push('T63');
  // H10 (89fa56da — the same date question five times): the same question is never asked twice; the second time the team
  const sig = dqSig(r);
  if (prev._dq === sig && !prev._dq_again) {
    // the review of 7 Dec 2026: one rephrased question (the days in words and numbers) before the team
    t.push('T41');
    return out({ next: 'collecting', actions: [...cross, { type: 'ask', slots: ['dates'], again: true }],
      draft_patch: { kind: 'stay', fields: { ...fields, _dates_pending: pending, _dq: sig, _dq_again: true } }, draft_replace: replace, failed: 'reset' });
  }
  if (prev._dq === sig) {
    t.push('T21');
    return out({ next: 'human', actions: [handoff('dates_unclear', 'handoff', { intent: 'stay_booking', slots: noteSlots(u), stopped: 'collecting' })],
      draft_patch: { kind: 'stay', fields: { ...prev, _dq: null } }, reason: 'dates_unclear', failed: 'reset' });
  }
  t.push('T41');
  return out({ next: 'collecting', actions: [...cross, { type: 'dates_question', why: r.why ?? r.status, status: r.status, candidates: r.candidates, pending, hijri: !!r.hijri, ...(r.pairs ? { pairs: r.pairs } : {}) }],
    draft_patch: { kind: 'stay', fields: { ...fields, _dates_pending: pending, _dq: sig, _dq_again: null, _pick_nights: r?.why === 'long_stay' && u?.departure_text ? null : Number(u?.nights ?? 0) || null } }, draft_replace: replace, failed: 'reset' });
}

/** «السعر أولًا» (Ahmed, 27 Nov 2026): the first room-price question of a stay without its dates, on a branch whose prices
 *  show, while the switch is on — once per draft (a second price question gets price_needs_dates, as before) */
/** Ahmed, 16 Dec 2026 (the ads funnel of 20 Nov – 10 Dec: the dates question kept 39 % of the ad guests, «يبدأ من» first 8 %):
 *  in a conversation that started from an ad, the first stay reply that needs the dates is the dates question of «السعر
 *  أولًا» with its four quick replies and NO «يبدأ من» lines — once per draft; a later price question without dates gets the
 *  «يبدأ من» lines with the same question (priceFirst) */
export function adDatesFirst(prev: Record<string, unknown>, fields: Record<string, unknown>, missing: string[], ctx: Context): Action | null {
  if (!ctx.ad || ctx.unopened_told || prev._ad_dates_asked || prev._from_sent || !missing.includes('dates')) return null;
  const b = fields.branch;
  return b === 'airport-road' || b === 'shafa-road' ? { type: 'price_from', branch: b, lines: false } : null;
}

function priceFirst(opts: StayOpts, prev: Record<string, unknown>, fields: Record<string, unknown>, missing: string[], ctx: Context): Action | null {
  // 29 Dec 2026 (Ahmed — replaces the rule card of 18 Nov): the price asked without dates, at any point of the draft, gets the list
  // once — the ad's own dates question and an earlier date question do not count as an answer; a type named → its line alone
  if (!opts.price || !ctx.price_first || listSent(prev, ctx)) return null;
  if (!missing.includes('dates')) return null;
  const b = fields.branch;
  const only = fields.room_type && fields.room_type !== 'any' ? String(fields.room_type) : Array.isArray(fields._types) && fields._types.length ? (fields._types as string[]) : null;
  if (only && prev._from_room === String(only)) return null;
  return (b === 'airport-road' || b === 'shafa-road') && pricesShown(ctx, b) ? { type: 'price_from', branch: b, ...(only ? { only } : {}) } : null;
}

/** the whole list sent once — in the guest's language (30 Dec 2026, 285b393b: the list went in Arabic, then «English», «Yes room price»);
 *  one type's line remembered by its type */
const listSent = (prev: Record<string, unknown>, ctx: Context): boolean => prev._from_sent === true && (!prev._from_lang || !ctx.reply_language || prev._from_lang === ctx.reply_language);
const fromSent = (a: Action, ctx: Context): Record<string, unknown> => (a.type === 'price_from' && a.only ? { _from_room: String(a.only) } : { _from_sent: true, ...(ctx.reply_language ? { _from_lang: ctx.reply_language } : {}) });

/** the date quick replies of «السعر أولًا» (hubt:tonight · tomorrow) → the stay's dates in Riyadh; «other» → null, and «نهاية الأسبوع»
 *  names no date (2 Jan 2027, Ahmed: one night shown as an example — T96) */
export function quickDates(key: string, today: string): { check_in: string; check_out: string; nights: number } | null {
  const day = (n: number) => addDaysIso(today, n);
  if (key === 'tonight') return { check_in: today, check_out: day(1), nights: 1 };
  if (key === 'tomorrow') return { check_in: day(1), check_out: day(2), nights: 1 };
  return null;
}

/** 2 Jan 2027 (Ahmed): several room types named in one question are kept together («غرفة وصالة وبكم الغرفتين») — all of them quoted; one type
 *  named after them stands alone */
const withTypes = (f: Record<string, unknown>, u: Understanding | null, flags: TurnFlags | null | undefined): Record<string, unknown> =>
  flags?.named_types?.length ? { ...f, room_type: 'any', _types: flags.named_types, _match: null } : f._types && u?.room_type && u.room_type !== 'any' ? { ...f, _types: null } : f;

function stayIntent(input: DecideInput, state: State, t: string[], out: Out, u: Understanding | null, opts: StayOpts = {}): Decision {
  const ctx = input.ctx;
  if (!ctx.skills.includes('room_booking') || ctx.instant_booking === false) return liteStay(input, state, t, out, u, opts);
  const prev = input.draft?.kind === 'stay' && state !== 'booked' ? input.draft.fields : carryFields(input.draft, state, 'stay');
  const flags = input.event.type === 'guest' ? input.event.flags : null;
  // 29 Dec 2026: several rooms kept on the stay while its dates waited for «نعم» — the request goes on as several rooms
  if (!u && !ctx.multi_room && Number(opts.fields?.rooms_count ?? 0) >= 2) {
    const d = { ...(input.draft ?? { id: '', kind: 'stay', version: 1 }), kind: 'stay', fields: opts.fields! } as Draft;
    return groupOrHall({ ...input, draft: d }, state === 'booked' ? 'collecting' : state, t, out, { ...EMPTY_UNDERSTANDING, rooms_count: Number(opts.fields!.rooms_count), room_type: (opts.fields!.room_type as string) ?? null } as Understanding, 'group');
  }
  // 2 Jan 2027 (Ahmed): a period with no date («نهاية الأسبوع»، «نصف الأسبوع»، «الأسبوع الجاي») — no date is picked and none is asked back:
  // the prices of one night as an example, once, then the arrival and the nights (the button «نهاية الأسبوع» too)
  const period = u && !opts.fields ? vaguePeriod(u.dates_read) : null;
  if (u && period) {
    const today = ctx.today ?? clockToday();
    const u1 = { ...u, check_in: null, check_out: null, dates_read: null, dates_rel: undefined } as Understanding;
    const f1 = withTypes(mergeFields(prev, u1, ctx.unit_branch, ctx.unit_kind), u1, flags);
    const cross = crossBranch(ctx, u1, flags, f1);
    const b = oneBranch(f1.branch);
    if (b && pricesShown(ctx, b)) {
      const topics = u.intents.some((i) => QUESTION_ONLY.includes(i)) ? answerTopics(u).filter((k) => !ROOM_PRICE_TOPICS.has(k) && !(cross.length && CROSS_TOPICS.has(k))) : [];
      const lead: Action[] = [...cross, ...(topics.length ? [{ type: 'answer', topics, intents: u.intents, branch: u.branch, mixed: true, nogap: true } as Action] : [])];
      const shown = prev._vague === period && sameDetails(prev, f1);
      t.push(...(cross.length ? ['T63'] : []), 'T96');
      return out({ next: state === 'quoted' || state === 'awaiting_confirmation' ? state : 'collecting',
        actions: [...lead, shown ? { type: 'price_from', branch: b, lines: false } : { type: 'example_night', fields: f1, night: exampleNight(period, today) }],
        draft_patch: { kind: 'stay', fields: { ...f1, _vague: period, _ad_dates_asked: true, _last_ask: null, _ask_again: null } }, draft_replace: !!input.draft && (input.draft.kind !== 'stay' || state === 'booked'), failed: 'reset' });
    }
  }
  // 29 Dec 2026: a price asked with a time no date can be read from («الأسعار الأسبوع الجاي»), or an approximate price with vague
  // dates («الأسعار تقريبًا، بعد أول أسبوع») — the «يبدأ من» list with its date question answers it, once
  let vague = false;
  if (u && flags?.denies_nights && u.dates_read && u.dates_read.status !== 'exact' && !u.nights) u = { ...u, dates_read: null };
  if (u && opts.price && ctx.price_first && !listSent(prev, ctx) && !(ctx.ad && !ctx.unopened_told && !prev._ad_dates_asked) && pricesShown(ctx, prev.branch ?? oneBranch(u.branch) ?? ctx.unit_branch)) {
    const s = u.dates_read?.status;
    vague = !!flags?.approx && s !== 'exact' && u.dates_read?.why !== 'too_long' && u.dates_read?.why !== 'long_stay';
    if (vague || (s === 'ambiguous' && u.dates_read?.why !== 'too_long' && !prev.check_in)) u = { ...u, dates_read: null, ...(vague ? { nights: null } : {}) };
  }
  // 29 Dec 2026 (1f1fff93, c222240f, 7ab194e8): dates we worked out wait for «نعم» and the guest goes on with the stay (the price, the
  // guests, a room) — they are taken: every price that follows states them. A long stay, or two readings of a day, is asked again
  const waiting = pendingDates(input.draft);
  const why = String(prev._dq ?? '').split(':')[1] ?? '';
  const goesOn = !!u && !u.check_in && !u.check_out && (!u.dates_read || u.dates_read.status === 'none')
    && (!!opts.price || !!u.adults || u.children !== null || !!u.child_ages || !!u.room_type || !!u.breakfast || !!u.guest_name || !!u.nights);
  let taken = false;
  if (waiting && goesOn && !vague && !opts.fields && !flags?.denies_nights && ['relative', 'midweek', 'month_start', 'two_days', 'day_passed'].includes(why)) {
    t.push('T42');
    taken = true;
    opts = { ...opts, fields: { ...takePending(prev, waiting), _dq: null, _dq_again: null, _dates_rel: null } };
  }
  // 29 Dec 2026 (58c3da6a): «١» right after our question about the departure day or the number of nights — so many nights, confirmed
  {
    const n = flags?.bare_number ?? 0;
    const ci = isoDay(prev.check_in);
    const last = String(prev._last_ask ?? '');
    if (u && n >= 1 && n <= 14 && ci && !prev.check_out && !waiting && !u.nights && !u.adults && !u.check_in && !u.check_out && (!u.dates_read || u.dates_read.status === 'none')
        && (last === 'departure' || (prev._ask_again && last.split(',').includes('departure')))) {
      const co = addDaysIso(ci, n);
      u = { ...u, nights: n, dates_read: { status: 'confirm', check_in: ci, check_out: co, nights: n, candidates: [ci, co], why: 'relative', hijri: false } };
    }
  }
  // 29 Dec 2026 (0ac83021): the very dates we asked to confirm, written again after «لا» — that is the confirmation, never asked again
  if (u?.dates_read?.status === 'confirm' && u.dates_read.check_in && u.dates_read.check_out && prev._dq_no && prev._dq_no === dqSig(u.dates_read)) {
    t.push('T42');
    const { check_in, check_out } = u.dates_read;
    u = { ...u, check_in, check_out, nights: Math.round((Date.parse(check_out) - Date.parse(check_in)) / 86_400_000), dates_read: { ...u.dates_read, status: 'exact' } };
  }
  {
    const q = datesQuestion(u, prev, ctx, t, out, !!input.draft && (input.draft.kind !== 'stay' || state === 'booked'), flags);
    if (q) return q;
  }
  const base = opts.fields ?? prev;
  const fields0 = u ? mergeFields(base, u, ctx.unit_branch, ctx.unit_kind) : { ...base, branch: base.branch ?? (ctx.unit_kind === 'branch' ? ctx.unit_branch : null) };
  // new dates clear a confirm that was waiting; a price question counts how often the dates were asked for it
  const fields: Record<string, unknown> = withTypes(u?.dates_read?.status === 'exact' ? { ...fields0, _dates_pending: null } : fields0, u, flags);
  // 26 Dec 2026: the other branch offered for a type switched off here (T50) and not taken — the stay goes on at this branch,
  // so a later «نعم» answers the question of that moment, never the old offer
  if (fields._offer_branch || fields._offer_room) {
    fields._offer_branch = null;
    fields._offer_room = null;
  }
  if (opts.price) fields._price_asks = Number(prev._price_asks ?? 0) + 1;
  if (vague) for (const k of ['check_in', 'check_out', 'nights', '_pick_nights', '_dates_pending', '_dates_rel', '_dq']) fields[k] = null;
  // 29 Dec 2026 (1687a23a «ما راح آخذ 4 ليالٍ»): the nights we took are refused — the departure is asked, never kept
  if (flags?.denies_nights && !u?.nights && !u?.check_out) for (const k of ['check_out', 'nights', '_pick_nights', '_dates_pending']) fields[k] = null;
  // 24 Dec 2026: a group or a family named once is remembered for the size rule above
  if (flags?.group_words) fields._group = true;
  if (flags?.family) fields._family = true;
  if (flags?.couple) fields._couple = true;
  syncPackage(fields);
  // S14 (Ahmed, 24 Dec 2026): a room type only the other branch has — the stay goes on there, said in one line
  const cross = crossBranch(ctx, u, flags, fields);
  if (cross.length) t.push('T63');
  // 29 Dec 2026 (Ahmed — a815a0cf «شوف لي في فرع الشفا»): the guest asks for the other branch — the stay moves there, the same
  // dates quoted
  let switched = false;
  {
    const want = oneBranch(u?.branch);
    if (want && !cross.length && ctx.unit_kind !== 'dining' && oneBranch(fields.branch) && fields.branch !== want) {
      fields.branch = want;
      fields._cross_from = null;
      const rt = fields.room_type;
      if (typeof rt === 'string' && rt !== 'any' && ctx.room_sites && !ctx.room_sites[rt]?.exists.includes(want)) fields.room_type = 'any';
      switched = true;
      t.push('T76');
    }
  }
  // 29 Dec 2026 (6b9455e0): the price of «غرفة بجاكوزي» while two types carry the feature — both quoted, never one guessed
  if (opts.price && u?.room_type && flags?.room_feature && u.room_type.includes(flags.room_feature) && ctx.room_sites
      && Object.entries(ctx.room_sites).filter(([k, s]) => k.includes(flags.room_feature!) && s.bookable.includes(String(fields.branch))).length > 1) {
    fields.room_type = 'any';
    fields._match = flags.room_feature;
  }
  // 16 Dec 2026 (multi-room, same type): the room count the guest states (2 … max) — «غرفة واحدة» back to one room; the
  // switch off → always one room. A count above the max never reaches here (the group request for sales)
  {
    const rc = Number(u?.rooms_count ?? 0);
    if (!ctx.multi_room) fields.rooms = null;
    else if (rc >= 2 && rc <= maxRooms(ctx)) fields.rooms = rc;
    else if (rc === 1) fields.rooms = null;
  }
  const replace = !!input.draft && (input.draft.kind !== 'stay' || state === 'booked');
  // the review of 7 Dec 2026 (ec38c6c4): several stays in one message — each booked on its own with the normal flow, the
  // first now; the others recorded on the draft (every hand-off note carries them) and offered after the first is booked
  const stays = u?.stays && u.stays.length > 1 && !prev._stays_split ? u.stays : null;
  if (stays) {
    fields.check_in = stays[0].check_in;
    fields.check_out = stays[0].check_out;
    fields.nights = null;
    fields._stays = stays.slice(1);
    fields._stays_split = true;
    fields.other_stays = stays.slice(1).map((x) => `${x.check_in} → ${x.check_out}`);
  }
  if (state === 'new') t.push('T3');
  else if (state === 'inquiry' || state === 'booked') t.push('T7');
  else if (state === 'quoted' || state === 'awaiting_confirmation') t.push('T10');
  // a question asked with the stay («أبغى غرفة فيها مطبخ») is answered first, in the same reply that asks what is missing
  // (a topic the message only FILLS — breakfast given as «بدون إفطار», the children, an extra bed — is no question)
  const filled = new Set([...(u?.breakfast && !flags?.service_price ? ['breakfast'] : []), ...(u?.children || u?.child_ages ? ['children'] : []), ...(u?.extra_beds ? ['extra_bed'] : []),
    // H9 fix 3: a room type named fills the room slot («غرفة كينج») — no answer about room types beside the booking
    // (2 Jan 2027: several types named beside their price, or in a request, are the cards' too)
    ...(u?.room_type || (flags?.named_types?.length && (opts.price || !flags.question)) ? ['room_types'] : [])]);
  // 29 Dec 2026 (b1eae7fc — «لا يوجد لدينا سعر لهذه الوحدات» beside their own card): the price of a room named by its type or feature is
  // the card's; the facts about that room are no question of their own
  const priced = !!opts.price && (!!u?.room_type || !!flags?.room_feature || !!flags?.named_types?.length) && !!isoDay(fields.check_in) && !!isoDay(fields.check_out);
  const topics = u ? answerTopics(u).filter((k) => !filled.has(k) && !(priced && ROOM_GONE_TOPICS.has(k))) : [];
  const asks = !!u && topics.length > 0 && (u.intents.some((i) => QUESTION_ONLY.includes(i)) || state === 'new' || state === 'inquiry' || (!!flags?.service_price && state === 'collecting')
    || (u.intents.includes('stay_service_request') && u.topics.includes('early_late')));
  const first: Action[] = asks ? [{ type: 'answer', topics, intents: u!.intents, branch: u!.branch, mixed: true, nogap: true }] : [];
  // the line about the other branch says where the type is: no second answer about the same rooms beside it
  if (cross.length) first.splice(0, first.length, ...cross, ...first.filter((a) => a.type === 'answer' && a.topics.some((k) => !CROSS_TOPICS.has(k)))
    .map((a) => (a.type === 'answer' ? { ...a, topics: a.topics.filter((k) => !CROSS_TOPICS.has(k)) } : a)));
  if (stays) first.unshift({ type: 'fixed', key: 'stays_split', vars: { check_in: stays[0].check_in, check_out: stays[0].check_out, count: stays.length } });
  // 3 Dec 2026: on «السوشيال» the branch's own «إظهار الأسعار», checked as soon as the branch is known
  if (ctx.unit_kind === 'brand' && oneBranch(fields.branch) && !pricesShown(ctx, fields.branch)) {
    t.push('T9b');
    return out({ next: 'human', actions: [handoff('prices_hidden', 'handoff', { intent: 'stay_booking', slots: fields, stopped: state })], draft_patch: { kind: 'stay', fields }, draft_replace: replace, reason: 'prices_hidden', failed: 'reset' });
  }
  // a typed booking request (Ahmed, 6 Dec 2026 — item 3): the guest wrote the stay's details instead of pressing the buttons.
  // The draft remembers it: the quote's breakfast message confirms the details back with the prefilled website link, and a
  // typed request the guest does not complete goes to «متابعة», no alert (hub_inbox_tick; 1 Jan 2027)
  if (u && (u.check_in || u.dates_read?.check_in) && (u.check_out || u.nights) && u.adults) fields._typed = true;
  // the same question never twice (Ahmed, 6 Dec 2026): asked again with nothing of the stay changed since → the team
  const repeat = (sig: string, slots: Record<string, unknown>): Decision | null => {
    if (prev._last_ask !== sig || !sameDetails(prev, fields)) return null;
    // the review of 7 Dec 2026 (563e10ea «مع فتور», 8424df89): one rephrased attempt first, the team on the second
    if (!prev._ask_again) {
      t.push('T8');
      return out({ next: 'collecting', actions: [...first, { type: 'ask', slots: sig.split(','), again: true }],
        draft_patch: { kind: 'stay', fields: { ...fields, _last_ask: sig, _ask_again: true } }, draft_replace: replace, failed: 'reset' });
    }
    t.push('T21');
    return out({ next: 'human', actions: [...first, handoff('ask_repeat', 'handoff', { intent: 'stay_booking', slots, stopped: state })],
      draft_patch: { kind: 'stay', fields: { ...fields, _last_ask: null, _ask_again: null } }, draft_replace: replace, reason: 'ask_repeat', failed: 'reset' });
  };
  const missing = bookingMissing(fields, ctx.unit_kind);
  if (missing.length) {
    t.push('T8');
    // a guest who asks the price again without dates (H9 fix 3): the price depends on the dates — any date checked, and the
    // website's booking link; never a price
    const adq = adDatesFirst(prev, fields, missing, ctx);
    if (adq) {
      t.push('T56');
      // the ad's question is no price answer: the next price question without dates still gets «يبدأ من» (priceFirst)
      return out({ next: 'collecting', actions: [...first, adq], draft_patch: { kind: 'stay', fields: { ...fields, _price_asks: Number(prev._price_asks ?? 0), _ad_dates_asked: true } }, draft_replace: replace, failed: 'reset' });
    }
    const pf = priceFirst(opts, prev, fields, missing, ctx);
    if (pf) {
      t.push('T51');
      return out({ next: 'collecting', actions: [...first, pf], draft_patch: { kind: 'stay', fields: { ...fields, ...fromSent(pf, ctx) } }, draft_replace: replace, failed: 'reset' });
    }
    if (opts.price && !prev._pnd && (Number(prev._price_asks ?? 0) >= 1 || prev._from_sent || prev._from_room) && missing.includes('dates')
        && !(waiting && !taken && prev._dq && !prev._dq_again && !flags?.denies_nights)) {
      return out({ next: 'collecting', actions: [...cross, { type: 'fixed', key: 'price_needs_dates' }], draft_patch: { kind: 'stay', fields: { ...fields, _pnd: true } }, draft_replace: replace, failed: 'reset' });
    }
    // 29 Dec 2026: the dates known, the guests asked for already and the price asked instead — one room's price for those dates,
    // then the number of guests once more; the arrival alone known and the departure asked already → that night's price
    const asked = String(prev._last_ask ?? '').split(',');
    const night = missing.includes('departure') && isoDay(fields.check_in) ? { ...fields, check_out: addDaysIso(String(fields.check_in), 1), nights: 1 } : fields;
    // (1196e390 «على كم الغرفة الليلة؟»: the arrival given with the price question → that night's price at once)
    const oneNight = missing.includes('departure') && !!isoDay(u?.check_in ?? null);
    if (opts.price && !missing.includes('dates') && !missing.includes('branch') && (taken || oneNight || (missing.some((k) => asked.includes(k)) && !prev._ask_again)) && priceable(ctx, night)) {
      const ask = askGroup(missing);
      // «كم سعر الجناح؟» — the suites alone
      const suites = flags?.suites && ctx.room_sites ? Object.entries(ctx.room_sites).filter(([k, s]) => k.includes('suite') && s.bookable.includes(String(fields.branch))).map(([k]) => k) : [];
      return out({ next: 'collecting', actions: [...first, { type: 'stay_prices', fields: night, only: fields.room_type && fields.room_type !== 'any' ? String(fields.room_type) : suites.length ? suites : null }, { type: 'ask', slots: ask, again: true }],
        draft_patch: { kind: 'stay', fields: { ...fields, _last_ask: ask.join(','), _ask_again: true } }, draft_replace: replace, failed: 'reset' });
    }
    // the dates question still waits (a long stay, two readings of one day): that question once more, never «what are your dates?»
    if (waiting && !taken && u && missing.includes('dates') && prev._dq && !prev._dq_again && !flags?.denies_nights) {
      t.push('T41');
      return out({ next: 'collecting', actions: [...first, { type: 'dates_question', why, status: 'confirm', candidates: String(prev._dq).split(':').slice(2).join(':').split(',').filter(Boolean), pending: waiting }],
        draft_patch: { kind: 'stay', fields: { ...fields, _dates_pending: waiting, _dq: prev._dq, _dq_again: true } }, draft_replace: replace, failed: 'reset' });
    }
    const slots = askGroup(missing);
    const r = repeat(slots.join(','), publicSlots(fields));
    if (r) return r;
    return out({ next: 'collecting', actions: [...first, { type: 'ask', slots }], draft_patch: { kind: 'stay', fields: { ...fields, _last_ask: slots.join(','), _ask_again: null } }, draft_replace: replace, failed: 'reset' });
  }
  if (!pricesShown(ctx, fields.branch)) {
    t.push('T9b');
    return out({ next: 'human', actions: [handoff('prices_hidden', 'handoff', { intent: 'stay_booking', slots: fields, stopped: state })], draft_patch: { kind: 'stay', fields }, draft_replace: replace, reason: 'prices_hidden', failed: 'reset' });
  }
  // 16 Dec 2026 (multi-room): every room needs an adult — fewer adults than rooms is reception's to arrange
  if (roomsOf(fields) > 1 && Number(fields.adults ?? 0) < roomsOf(fields)) {
    t.push('T21');
    return out({ next: 'human', actions: [...first, handoff('multi_room', 'multi_room', { intent: 'stay_booking', slots: publicSlots(fields), stopped: state })],
      draft_patch: { kind: 'stay', fields }, draft_replace: replace, reason: 'multi_room', failed: 'reset' });
  }
  fields._last_ask = null;
  const d = replace ? null : input.draft;
  const dq = (d?.quote ?? null) as DraftQuote | null;
  const picked = fields.room_type && fields.room_type !== 'any' ? String(fields.room_type) : null;
  const same = !!dq && Array.isArray(dq.cards) && sameQuoteKey(dq.key, quoteKey(fields)) && (!picked || dq.cards.some((c) => c.room === picked));
  const version = d ? d.version + 1 : 1;
  // 29 Dec 2026 (Ahmed — 8a7e3ed8, aea95853, 6b9455e0): the price asked once the stay is quoted — at the name step or after the cards —
  // is answered with the totals: a room named just now with its card and button, else the chosen room's total, else every room shown
  // 30 Dec 2026 (Ahmed — 450fcd86 «في أيام الأسبوع كم السعر؟» after the prices of 1 January): other days than the ones quoted — the «يبدأ من»
  // list with the dates question; sent already → the dates question alone. The stay quoted stays on the draft
  if (dq && opts.price && flags?.other_days && !u?.check_in && !u?.check_out && (fields.branch === 'airport-road' || fields.branch === 'shafa-road')) {
    t.push('T81');
    const at: State = ['collecting', 'quoted', 'awaiting_confirmation'].includes(state) ? state : 'quoted';
    const list: Action = ctx.price_first && !listSent(prev, ctx) ? { type: 'price_from', branch: fields.branch } : { type: 'price_from', branch: fields.branch, lines: false };
    return out({ next: at, actions: [...first, list], draft_patch: { kind: 'stay', fields: { ...fields, ...(list.lines === false ? {} : fromSent(list, ctx)) } }, failed: 'reset' });
  }
  if (same && opts.price) {
    t.push('T72');
    const at: State = ['collecting', 'quoted', 'awaiting_confirmation'].includes(state) ? state : 'quoted';
    if (picked && prev.room_type !== picked) {
      return out({ next: 'quoted', actions: [...first, { type: 'send_room_cards', page: 0, only: picked }], draft_patch: { kind: 'stay', fields }, failed: 'reset' });
    }
    const need = picked ? preSummary(fields, ctx) : null;
    return out({ next: at, actions: [...first, { type: 'price_repeat', room: picked }, ...(need === 'guest_name' || need === 'phone' || (need === 'breakfast' && state === 'collecting') ? [{ type: 'ask', slots: [need] } as Action] : [])], draft_patch: { kind: 'stay', fields }, failed: 'reset' });
  }
  // the children's ages are asked ONCE (with breakfast — they price it); still missing after that → the team
  const ages = agesNeeded(fields);
  if (ages && prev._ages_asked && !prev._ages_again) {
    // the review of 7 Dec 2026: the ages asked once more, in other words, before the team
    t.push('T8');
    return out({ next: 'collecting', actions: [...first, { type: 'ask', slots: ['child_ages'], again: true }], draft_patch: { kind: 'stay', fields: { ...fields, _ages_again: true } }, draft_replace: replace, failed: 'reset' });
  }
  if (ages && prev._ages_asked) {
    t.push('T21');
    return out({ next: 'human', actions: [...first, handoff('ask_repeat', 'handoff', { intent: 'stay_booking', slots: publicSlots(fields), stopped: state })],
      draft_patch: { kind: 'stay', fields }, draft_replace: replace, reason: 'ask_repeat', failed: 'reset' });
  }
  const askAges = (acts: Action[], next: State): Decision =>
    out({ next, actions: [...first, ...acts, { type: 'ask', slots: ['child_ages'] }], draft_patch: { kind: 'stay', fields: { ...fields, _ages_asked: true } }, draft_replace: replace, failed: 'reset' });
  if (same && picked) {
    // H11 (882141b2 — the summary three times): the summary already sent and nothing in it changed («تمام», «أبي أتمم
    // الحجز»): one line points to it; no new version, so its buttons still work
    const SUMMARY_KEYS = ['branch', 'check_in', 'check_out', 'adults', 'children', 'child_ages', 'room_type', 'breakfast', 'meal_event', 'extra_beds', 'guest_name', 'phone', 'rooms'];
    if (state === 'awaiting_confirmation' && SUMMARY_KEYS.every((k) => JSON.stringify(prev[k] ?? null) === JSON.stringify(fields[k] ?? null))) {
      t.push('T11');
      // 1 Jan 2027 (Ahmed): a detail written again, or a summary no longer the last thing we sent — the whole summary with its buttons,
      // never a line about a button further up; the line only for «تمام» right under it
      if (ctx.summary_last === false || (u && !(input.event.type === 'guest' && input.event.affirm) && stayDetail(u))) {
        return out({ next: 'awaiting_confirmation', actions: [...first, { type: 'send_summary', version }], draft_patch: { kind: 'stay', fields }, failed: 'reset' });
      }
      // 26 Dec 2026 (Ahmed): the line names the button really under that summary — «تأكيد الحجز» or «إرسال طلب الحجز»
      const shown = (dq!.chosen?.room === picked ? dq!.chosen : dq!.cards.find((c) => c.room === picked))!;
      return out({ next: 'awaiting_confirmation', actions: [...first, { type: 'fixed', key: summaryPendingKey(shown) }], failed: 'reset' });
    }
    const need = preSummary(fields, ctx);
    if (need === 'breakfast') {
      // the room is picked, breakfast not chosen: the breakfast prices and the choice (buttons) — asked once
      const r = repeat('breakfast', publicSlots(fields));
      if (r) return r;
      t.push('T11d');
      return out({ next: 'collecting', actions: [...first, { type: 'ask', slots: ['breakfast'] }], draft_patch: { kind: 'stay', fields: { ...fields, _last_ask: 'breakfast', _ask_again: null } }, failed: 'reset' });
    }
    if (need === 'child_ages') return askAges([], 'collecting');
    if (need === 'meal_event') {
      t.push('T59');
      return out({ next: 'collecting', actions: [...first, { type: 'ask', slots: ['meal_event'] }], draft_patch: { kind: 'stay', fields: { ...fields, _last_ask: 'meal_event' } }, failed: 'reset' });
    }
    if (need) {
      // the room is picked (by name or «احجز»): the full name before the summary (T11b); on Instagram / Messenger then the
      // mobile number (S1, T11c)
      t.push(need === 'phone' ? 'T11c' : 'T11b');
      return out({ next: 'collecting', actions: [...first, { type: 'ask', slots: [need] }], draft_patch: { kind: 'stay', fields }, failed: 'reset' });
    }
    t.push('T11');
    return out({ next: 'awaiting_confirmation', actions: [...first, { type: 'send_summary', version }], draft_patch: { kind: 'stay', fields }, failed: 'reset' });
  }
  if (same && !picked) {
    // nothing the quote depends on changed (a name, a remark, «بدون إفطار»): the first cards again — or, breakfast chosen with
    // children whose ages are missing, the ages (once)
    if (ages) return askAges([], 'quoted');
    // 26 Dec 2026 (17838a81, 598d0dd8): «بدون إفطار» — tapped or typed — is the answer to our own question: acknowledged in a few
    // words with the next step, never «البطاقات أعلاه تعرض…»
    const without = fields.breakfast === 'without' && (u ? u.breakfast === 'without' : prev.breakfast !== 'without');
    if (without || opts.quiet) {
      t.push('T66');
      return out({ next: 'quoted', actions: [...first, { type: 'fixed', key: !without ? 'book_next' : Array.isArray(fields._plans) ? 'meals_without_ok' : 'bf_without_ok' }], draft_patch: { kind: 'stay', fields }, failed: 'reset' });
    }
    // 29 Dec 2026 (adf7a21d «وصولي الساعة 11 مساءً»): a question answered while nothing of the stay changed — the answer alone
    if (u && first.some((a) => a.type === 'answer') && sameDetails(prev, fields)) return out({ next: 'quoted', actions: first, draft_patch: { kind: 'stay', fields }, failed: 'reset' });
    return out({ next: 'quoted', actions: [...first, { type: 'send_room_cards', page: 0 }], draft_patch: { kind: 'stay', fields }, failed: 'reset' });
  }
  t.push('T9');
  // the price flow (Ahmed, 6 Dec 2026): the room price first — without breakfast unless the guest chose it (and the children's
  // ages are known) — then, in the same reply, the breakfast price per adult and per child; a room named gets its card alone
  const named = !!picked && !preSummary(fields, ctx);
  if (named) {
    return out({ next: 'awaiting_confirmation', actions: [...first, { type: 'quote' }, { type: 'send_summary', version }], draft_patch: { kind: 'stay', fields }, draft_replace: replace, failed: 'reset' });
  }
  const cards: Action = picked ? { type: 'send_room_cards', page: 0, only: picked } : { type: 'send_room_cards', page: 0 };
  if (switched) first.push({ type: 'fixed', key: 'branch_switched', vars: { branch: String(fields.branch) } });
  if (ages) return askAges([{ type: 'quote' }, cards], 'quoted');
  // 29 Dec 2026 (6b9455e0): the breakfast prices went with the first cards of this stay — other rooms of the same stay come without them
  const bfShown = !!dq && Array.isArray(dq.cards) && !switched && ['branch', 'check_in', 'check_out', 'adults', 'children'].every((k) => JSON.stringify(prev[k] ?? null) === JSON.stringify(fields[k] ?? null)) && preSummary(fields, ctx) === 'breakfast';
  const tail: Action[] = bfShown ? [] : picked && preSummary(fields, ctx) !== 'breakfast' ? [{ type: 'breakfast_prompt' }, { type: 'ask', slots: [preSummary(fields, ctx)!] }] : [{ type: 'breakfast_prompt' }];
  return out({ next: 'quoted', actions: [...first, { type: 'quote' }, cards, ...tail],
    draft_patch: { kind: 'stay', fields }, draft_replace: replace, failed: 'reset' });
}

/** the message gives a detail of the stay (whether or not it changes anything) */
const stayDetail = (u: Understanding): boolean => !!(u.room_type || u.check_in || u.check_out || u.nights || u.adults || u.children !== null || u.child_ages || u.breakfast || u.guest_name || u.rooms_count || u.extra_beds
  || (u as { meal_plan?: unknown }).meal_plan || (u as { phone?: unknown }).phone || (u.dates_read && u.dates_read.status !== 'none'));

/** the stay's details for a hand-off note (no internal keys) */
const publicSlots = (f: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(f).filter(([k, v]) => !k.startsWith('_') && v !== null && v !== undefined && v !== ''));

/** the booking conversation before H8 (Ahmed, 15 Nov 2026 — copy.md §4.0): the dates and the guests asked (the model,
 *  ACTION ask), then every room type of the branch quoted from the rate calendar, then the website's booking link and the
 *  team. A mixed message gets its sourced answer first, in the same composed reply that asks for what is missing. */
function liteStay(input: DecideInput, state: State, t: string[], out: Out, u: Understanding | null, opts: StayOpts = {}): Decision {
  const ctx = input.ctx;
  const prev = input.draft?.kind === 'stay' && state !== 'booked' ? input.draft.fields : carryFields(input.draft, state, 'stay');
  const replace = !!input.draft && (input.draft.kind !== 'stay' || state === 'booked');
  {
    const q = datesQuestion(u, prev, ctx, t, out, replace, input.event.type === 'guest' ? input.event.flags : null);
    if (q) return q;
  }
  const base = opts.fields ?? prev;
  const fields: Record<string, unknown> = u ? mergeFields(base, u, ctx.unit_branch, ctx.unit_kind) : { ...base, branch: base.branch ?? (ctx.unit_kind === 'branch' ? ctx.unit_branch : null) };
  const cross = crossBranch(ctx, u, input.event.type === 'guest' ? input.event.flags : null, fields);
  if (cross.length) {
    t.push('T63');
    const plain = out;
    out = (d) => plain({ ...d, actions: [...cross, ...d.actions] });
  }
  if (u?.dates_read?.status === 'exact') fields._dates_pending = null;
  if (opts.price) fields._price_asks = Number(prev._price_asks ?? 0) + 1;
  const missing: string[] = [];
  if (!fields.check_in) missing.push('dates');
  else if (!fields.check_out) missing.push('departure');
  if (!fields.adults) missing.push('adults');
  const topics = u ? answerTopics(u).filter((k) => !(cross.length && CROSS_TOPICS.has(k))) : [];
  // a feature named with the stay («أبغى غرفة فيها مطبخ») is answered first, as before the booking conversation (H6 gaps)
  const asks = !!u && topics.length > 0;
  if (state === 'new') t.push('T3');
  else if (state === 'inquiry') t.push('T7');
  // 3 Dec 2026: on «السوشيال» the branch's own «إظهار الأسعار», checked as soon as the branch is known
  if (ctx.unit_kind === 'brand' && oneBranch(fields.branch) && !pricesShown(ctx, fields.branch)) {
    t.push('T9b');
    return out({ next: 'human', actions: [handoff('prices_hidden', 'handoff', { intent: 'stay_booking', slots: fields, stopped: state })], draft_patch: { kind: 'stay', fields }, draft_replace: replace, reason: 'prices_hidden', failed: 'reset' });
  }
  if (missing.length) {
    t.push('T8');
    const adq = adDatesFirst(prev, fields, missing, ctx);
    if (adq) {
      t.push('T56');
      const lead: Action[] = asks ? [{ type: 'answer', topics, intents: u!.intents, branch: u!.branch, mixed: true, nogap: true }] : [];
      return out({ next: 'collecting', actions: [...lead, adq], draft_patch: { kind: 'stay', fields: { ...fields, _price_asks: Number(prev._price_asks ?? 0), _ad_dates_asked: true } }, draft_replace: replace, failed: 'reset' });
    }
    const pf = priceFirst(opts, prev, fields, missing, ctx);
    if (pf) {
      t.push('T51');
      const lead: Action[] = asks ? [{ type: 'answer', topics, intents: u!.intents, branch: u!.branch, mixed: true, nogap: true }] : [];
      return out({ next: 'collecting', actions: [...lead, pf], draft_patch: { kind: 'stay', fields: { ...fields, ...fromSent(pf, ctx) } }, draft_replace: replace, failed: 'reset' });
    }
    if (opts.price && Number(prev._price_asks ?? 0) >= 1 && (missing.includes('dates') || missing.includes('departure'))) {
      return out({ next: 'collecting', actions: [{ type: 'fixed', key: 'price_needs_dates' }], draft_patch: { kind: 'stay', fields }, draft_replace: replace, failed: 'reset' });
    }
    const a: Action = asks ? { type: 'answer', topics, intents: u!.intents, branch: u!.branch, mixed: true } : { type: 'ask', slots: missing };
    return out({ next: 'collecting', actions: asks ? [a, { type: 'ask', slots: missing }] : [a], draft_patch: { kind: 'stay', fields }, draft_replace: replace, failed: 'reset' });
  }
  if (!pricesShown(ctx, fields.branch)) {
    t.push('T9b');
    return out({ next: 'human', actions: [handoff('prices_hidden', 'handoff', { intent: 'stay_booking', slots: fields, stopped: state })], draft_patch: { kind: 'stay', fields }, draft_replace: replace, reason: 'prices_hidden', failed: 'reset' });
  }
  // already quoted and nothing the quote depends on changed (the guest's name, «بدون إفطار»): no second quote — the answer
  // to what was asked, or the website's booking link again (H6 pass 5: q099 got the same quote after every message)
  const QUOTE_KEYS = ['branch', 'check_in', 'check_out', 'adults', 'children', 'room_type'];
  if (state === 'quoted' && !replace && QUOTE_KEYS.every((k) => JSON.stringify(prev[k] ?? null) === JSON.stringify(fields[k] ?? null))) {
    t.push('T10');
    // the link always closes the reply, so a refused answer never leaves the guest without one
    const a: Action[] = [...(asks ? [{ type: 'answer', topics, intents: u!.intents, branch: u!.branch, mixed: true, nogap: true } as Action] : []), { type: 'fixed', key: 'booking_link', buttons: 'team' }];
    return out({ next: 'quoted', actions: a, draft_patch: { kind: 'stay', fields }, failed: 'reset' });
  }
  t.push('T9');
  const first: Action[] = asks ? [{ type: 'answer', topics, intents: u!.intents, branch: u!.branch, mixed: true }] : [];
  return out({ next: 'quoted', actions: [...first, { type: 'quote', lite: true }], draft_patch: { kind: 'stay', fields }, draft_replace: replace, failed: 'reset' });
}

const plusDays = (iso: string, n: number): string => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** the day an extension runs to, as the guest named it: after today, the departure's word before the arrival's */
function extendTo(u: Understanding | null, today: string): string | null {
  // the departure's words alone («أمدد إلى 2 يناير») are read from today, the day the guest is with us
  const words = u?.departure_text ?? u?.dates_text ?? null;
  const own = words && today && !u?.check_out && !u?.dates_read?.check_out && !u?.dates_read?.check_in ? resolveStay({ arrival_text: null, departure_text: words, dates_text: null, nights: null }, today, { check_in: today }) : null;
  const r = own?.check_out ? own : u?.dates_read ?? null;
  return [u?.check_out, r?.check_out, u?.check_in, r?.check_in, ...(r?.status === 'confirm' ? r.candidates ?? [] : [])]
    .find((x): x is string => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && x > today) ?? null;
}
/** the message answers the extension's question: a date, «اليوم فقط», the room's button, or a yes / no to the confirmation that waits */
function extendAnswer(ev: Extract<Event, { type: 'guest' }>, d: Draft | null, today: string): boolean {
  const waits = typeof d?.fields._until === 'string';
  const bare = ev.kind === 'text' && !(ev.understanding?.adults || ev.understanding?.room_type || ev.understanding?.rooms_count);
  const span = ev.kind === 'text' ? ev.flags?.extend_span ?? null : null;
  return (bare && (!!extendTo(ev.understanding, today) || ev.flags?.today_only === true || ev.flags?.one_night === true)) || (!!d && !!span && !!(span.until || span.from || span.nights)) || /^hubr:/.test(ev.button_id ?? '')
    || (waits && (ev.affirm === true || ev.flags?.no === true || ev.button_id === 'hubd:yes' || ev.button_id === 'hubd:other'));
}
/** more nights asked for, in words or by the topic — not a later check-out hour, a phone's extension, a complaint or a change to the
 *  stay being booked in this chat */
function wantsExtend(ev: Extract<Event, { type: 'guest' }>, draft: Draft | null, state: State, ctx: Context): boolean {
  const u = ev.understanding;
  const f = ev.flags;
  const topic = !!u?.topics.includes('extension');
  if (ev.kind !== 'text' || !(topic || f?.extend) || f?.other_extension || f?.meal_price) return false;
  if (u && (u.complaint || u.intents.includes('complaint' as never) || u.intents.includes('compensation_request' as never) || (u.kind === 'sensitive' && !u.frustrated))) return false;
  if (f?.hours && !f.extend_span?.until && !f.extend_span?.nights) return false;
  return topic || !(draft?.kind === 'stay' && ['collecting', 'quoted', 'awaiting_confirmation'].includes(state) && !currentStay(ctx, null));
}
/** 2 Jan 2027 (Ahmed): the confirmed booking of this number the guest is in, else the next one — never another branch's */
export function currentStay(ctx: Pick<Context, 'bookings' | 'today' | 'unit_branch'>, branch: string | null): { ref: string; branch: string; room: string | null; check_out: string; rooms: number } | null {
  const today = ctx.today ?? clockToday();
  const at = ctx.unit_branch ?? branch;
  const rows = (ctx.bookings ?? []).filter((b) => b.status === 'confirmed' && b.check_out >= today && (!at || b.branch === at)).sort((a, b) => a.check_in.localeCompare(b.check_in));
  const now = rows.filter((b) => b.check_in <= today);
  const b = (now.length ? now : rows)[0];
  return b ? { ref: b.ref, branch: b.branch, room: b.room ?? null, check_out: b.check_out, rooms: Math.max(Number(b.rooms ?? 1) || 1, now.length) } : null;
}
/**
 * more nights (H11; 2 Jan 2027, Ahmed — DECISIONS.md «live review fixes + extension quotes»). The stay: the guest's own booking here, else ONE
 * question (the room, the check-out, the new date) with the branch's room types. The new date, when it is missing: one question. Then the
 * extra nights priced for that room — every night from the rate calendar and the inventory, room only — and the team, with what was quoted.
 * The assistant never adds the nights. A room still unknown, or several rooms: noted until the date, without a price, and the team
 */
function extendStay(input: DecideInput, state: State, t: string[], out: Out): Decision {
  const ev = input.event as Extract<Event, { type: 'guest' }>;
  const ctx = input.ctx;
  const u = ev.understanding;
  const f = ev.flags ?? null;
  const d = input.draft?.kind === 'extend' ? input.draft : null;
  const prev = (d?.fields ?? {}) as Record<string, unknown>;
  const fresh = prev._new === true;
  const replace = fresh || (!!input.draft && !d);
  const keep = Object.fromEntries(Object.entries(prev).filter(([k]) => k !== '_new' && k !== '_routed'));
  const today = ctx.today ?? clockToday();
  const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
  const answer: Action[] = ctx.departure ? [{ type: 'departure', choice: 'extend' }] : [];
  const own = currentStay(ctx, oneBranch(u?.branch));
  const branch = ctx.unit_branch ?? own?.branch ?? oneBranch(u?.branch) ?? str(prev.branch);
  const span = f?.extend_span ?? null;
  const tapped = /^hubr:([a-z0-9-]{1,64})$/.exec(ev.button_id ?? '')?.[1] ?? null;
  const several = (own?.rooms ?? 1) > 1 || (!own && Number(u?.rooms_count ?? 0) > 1);
  const room = own?.room ?? tapped ?? (u?.room_type && u.room_type !== 'any' ? u.room_type : null) ?? str(prev.room_type);
  // one day alone, written after the question for the new date, is the new date («يوم المغادرة غدًا»)
  const dayOnly = !!span?.from && !span.until && !span.nights && (Number(prev._until_asked ?? 0) > 0 || prev._routed === true || fresh || !!str(prev.from) || !!own);
  const from0 = own?.check_out ?? (dayOnly ? null : span?.from) ?? str(prev.from) ?? (str(prev.nazeel_ref) ? str(prev.check_in) : null) ?? (ctx.departure ? today : null);
  const from = from0 && from0 > today ? from0 : today;
  // 1 Jan 2027 (Ahmed — 65c2837a): «اليوم», «اليوم فقط» = one more night. With no price to give, one short question with its date first;
  // «نعم», or «فقط» written after it, settles it
  const waits = str(prev._until) && String(prev._until) > today ? String(prev._until) : null;
  const yes = !!waits && (ev.button_id === 'hubd:yes' || ev.affirm === true || f?.only_word === true || f?.today_only === true || f?.one_night === true);
  const one = f?.today_only === true || f?.one_night === true;
  const n = span?.nights ?? (one ? 1 : null) ?? (u?.nights && u.nights > 0 && u.nights <= 60 && !u.check_in ? u.nights : null);
  const named = span?.until ?? (dayOnly ? span!.from : null);
  const word = named || n ? null : extendTo(u, today);
  const until = yes ? waits : named && named > from ? named : n ? plusDays(from, n) : word && word > from ? word : str(prev.until);
  const fields: Record<string, unknown> = { ...keep, ...(branch ? { branch } : {}), room_type: room, from: from0, until: until ?? null, nazeel_ref: prev.nazeel_ref ?? ctx.departure?.ref ?? null, check_in: prev.check_in ?? (ctx.departure ? today : null), _until: null };
  const slots: Record<string, unknown> = { nazeel_ref: fields.nazeel_ref, ...(own ? { extend_booking: own.ref } : {}), ...(until ? { extend_until: until } : {}) };
  const note = { intent: 'extension', slots, stopped: d ? 'collecting' : stopped(state) };
  // (on «السوشيال» the team is the social team's: the date noted, no price)
  const priced = !!branch && !several && ctx.unit_kind === 'branch' && ctx.skills.includes('room_booking') && pricesShown(ctx, branch);
  const asked = Number(prev._asked ?? 0);
  // ── the price ──
  if (priced && room && until) {
    t.push('T90');
    return out({ next: 'human', actions: [...answer, { type: 'extend_quote', branch: branch!, room, from, until, ref: own?.ref ?? null, assumed: !from0 }, handoff('extension', null, { ...note, slots: { ...slots, extend_room: room } })],
      ...(d && !fresh ? { draft_close: 'confirmed' as const } : {}), reason: 'extension', tags_add: ['تمديد'], failed: 'reset' });
  }
  // ── the one question that gathers what the price needs ──
  if (priced && !room && !asked && !fresh) {
    t.push('T91');
    return out({ next: 'collecting', actions: [...answer, { type: 'extend_details', branch: branch! }], draft_patch: { kind: 'extend', fields: { ...fields, _asked: 1 } }, draft_replace: replace, reason: 'extension', tags_add: ['تمديد'], failed: 'reset' });
  }
  if (!until) {
    if (waits && (ev.button_id === 'hubd:other' || f?.no)) {
      t.push('T41');
      return out({ next: 'collecting', actions: [{ type: 'fixed', key: 'extend_ask_date' }], draft_patch: { kind: 'extend', fields: { ...fields, _until_asked: 1, _asked: 2 } }, draft_replace: replace, reason: 'extension', failed: 'reset' });
    }
    // 29 Dec 2026 (4c1c24a0 — «يوم بيوم، ما أدري متى أخلص»): a guest who cannot name a day yet is the team's at once, the same question never
    // twice; 1 Jan 2027: nor twice in a row — an answer with no day in it and no question of its own is the team's
    const learnt = !!room && room !== str(prev.room_type) && !Number(prev._until_asked ?? 0);
    const stuck = ctx.extend_just_asked && !f?.question && u?.kind !== 'hotel_question';
    if (!f?.open_ended && (learnt || (!asked && !fresh) || (asked < 2 && ev.kind === 'text' && !stuck))) {
      if (!t.includes('T39')) t.push('T41');
      return out({ next: 'collecting', actions: [...answer, { type: 'fixed', key: 'extend_ask_date' }], draft_patch: { kind: 'extend', fields: { ...fields, _until_asked: 1, _asked: Math.max(1, asked + (learnt ? 0 : 1)) } }, draft_replace: replace, reason: 'extension', tags_add: ['تمديد'], failed: 'reset' });
    }
    t.push('T21');
    // the draft stays (1 Jan 2027): the date written after the hand-off still completes it
    return out({ next: 'human', actions: [...answer, { type: 'fixed', key: 'departure_extend' }, handoff('extension', null, note)], draft_patch: { kind: 'extend', fields: { ...fields, _routed: true } }, draft_replace: replace, reason: 'extension', tags_add: ['تمديد'], failed: 'reset' });
  }
  // ── a date, and no room to price ──
  if (f?.today_only && !waits && ev.kind === 'text' && until === plusDays(today, 1)) {
    t.push('T86');
    return out({ next: 'collecting', actions: [...answer, { type: 'extend_confirm', until }], draft_patch: { kind: 'extend', fields: { ...fields, until: null, _until: until, _asked: Math.max(1, asked) } }, draft_replace: replace, reason: 'extension', tags_add: ['تمديد'], failed: 'reset' });
  }
  if (!t.includes('T39')) t.push('T39');
  return out({ next: 'human', actions: [...answer, { type: 'extend_handed', until }, handoff('extension', null, { ...note, slots: { ...slots, ...(room ? { extend_room: room } : {}) } })],
    ...(d && !fresh ? { draft_close: 'confirmed' as const } : {}), reason: 'extension', tags_add: ['تمديد'], failed: 'reset' });
}

/** a draft of this chat still being filled in */
const drafting = (d: Draft | null, state: State): boolean => !!d && state !== 'booked' && !d.fields._routed && ['collecting', 'quoted', 'awaiting_confirmation'].includes(state);
/**
 * 2 Jan 2027 (Ahmed — the live review of 1–2 Jan): a request that stands whatever else the turn holds — a person asked for, a lost item,
 * «ما حجزت», when the guest arrives, what the contract link is for. null = none of them
 */
function requested(input: DecideInput, state: State, t: string[], out: Out): Decision | null {
  const ev = input.event as Extract<Event, { type: 'guest' }>;
  const ctx = input.ctx;
  const f = ev.flags;
  if (!f || ctx.unit_kind === 'dining' || ev.cart || f.auto_reply || !['text', 'button'].includes(ev.kind)) return null;
  const u = ev.understanding;
  const at: State = state === 'new' ? 'inquiry' : state;
  // (S14: a person of the branch the stay moved to is that branch's number — T64)
  const crossed = input.draft?.kind === 'stay' && typeof input.draft.fields._cross_from === 'string' && !!u?.branch && u.branch === input.draft.fields.branch;
  if (f.asks_staff && !crossed) {
    t.push(state === 'new' ? 'T2' : 'T21');
    return out({ next: 'human', actions: [handoff('human_request', 'handoff', { intent: 'human_request', slots: u ? noteSlots(u) : {}, stopped: state })], reason: 'human_request', failed: 'reset' });
  }
  if (ev.kind !== 'text') return null;
  if (f.lost || ctx.lost_open) {
    const i = f.lost_info ?? { item: null, check_in: null, check_out: null, place: null, name: null };
    const given = [i.name, i.check_in, i.place].filter(Boolean).length;
    // another question while ours about the item waits is answered; «تمام» alone changes nothing
    const aside = !f.lost && !given && (!!u?.ack_only || (!!u && ['hotel_question', 'booking'].includes(String(u.kind)) && u.topics.length > 0));
    if (!aside) {
      if (f.lost && !ctx.lost_open && given < 2) {
        t.push('T92');
        return out({ next: at, actions: [{ type: 'fixed', key: 'lost_ask' }], reason: 'lost_item', tags_add: ['مفقودات'], failed: 'reset' });
      }
      t.push('T92', 'T21');
      const slots = { lost_item: i.item, lost_dates: i.check_in ? [i.check_in, i.check_out].filter(Boolean).join(' → ') : null, lost_place: i.place, guest_name: i.name };
      return out({ next: 'human', actions: [{ type: 'fixed', key: 'lost_thanks' }, handoff('lost_item', null, { intent: 'lost_item', slots, stopped: state })], reason: 'lost_item', tags_add: ['مفقودات'], failed: 'reset' });
    }
  }
  const books = !!u && (STAY_INTENTS.some((x) => u.intents.includes(x as never)) || stayDetail(u));
  if (f.not_booked && !books && (f.wrong_number || (!drafting(input.draft, state) && !ctx.last_asks))) {
    t.push('T93');
    return out({ next: 'closed', actions: [{ type: 'fixed', key: 'not_booked' }, { type: 'internal_note', text: 'ذكر الضيف أنه لم يحجز أو أن الرقم غير صحيح. أُغلقت المحادثة.' }, { type: 'close' }],
      ...(input.draft ? { draft_close: 'abandoned' as const } : {}), reason: 'not_booked', failed: 'reset' });
  }
  if (f.arrival_only && !(u && (u.adults || u.nights || u.check_out || u.room_type || u.rooms_count || u.complaint))) {
    const today = ctx.today ?? clockToday();
    const has = (ctx.bookings ?? []).some((b) => (b.status === 'confirmed' || b.status === 'request') && b.check_out >= today);
    if (has || (!drafting(input.draft, state) && !(u?.check_in && u.check_in > today))) {
      t.push('T94');
      return out({ next: at, actions: [{ type: 'arrival_noted' }], reason: 'arrival_time', failed: 'reset' });
    }
  }
  if (f.asks_link && ctx.contract_link) {
    t.push('T95');
    return out({ next: at, actions: [{ type: 'fixed', key: 'contract_link' }], reason: 'contract_link', failed: 'reset' });
  }
  return null;
}

function tap(input: DecideInput, state: State, t: string[], out: Out): Decision {
  const ev = input.event as Extract<Event, { type: 'tap' }>;
  const d = input.draft;
  const ctx = input.ctx;
  // «تأكيد الحجز» on a summary whose draft is no longer open (already booked, or replaced): the database answers — the
  // same reservation («حجزك مسجّل برقم …», nothing sent twice) or stale
  if (ev.button === 'confirm' && (!d || d.id !== ev.draft_id)) {
    if (!ctx.window_open) return out({ next: state, actions: [{ type: 'noop' }] });
    t.push('T12');
    return out({ next: state, actions: [{ type: 'book', draft_id: ev.draft_id, version: ev.version, lookup: true }] });
  }
  if (!d || d.id !== ev.draft_id || d.kind !== 'stay') {
    t.push('T16');
    return out({ next: state, actions: d && d.kind === 'stay' && state === 'awaiting_confirmation'
      ? [{ type: 'fixed', key: 'result_older_summary' }, { type: 'send_summary', version: d.version }]
      : [{ type: 'fixed', key: 'how_help' }] });
  }
  // 1 Jan 2027 (Ahmed — pressed after «تعديل», the press ignored and the room cards sent): a press on «تأكيد الحجز» / «إرسال طلب الحجز»
  // books whenever the summary it stands under still says what the draft says, whatever its version and whatever step the guest went
  // back to. Anything else — one fresh summary of the current details with its own buttons, saying it changed; never the cards
  const sq = (d.quote ?? null) as DraftQuote | null;
  const ready = (f: Record<string, unknown>): boolean => !!f.room_type && f.room_type !== 'any' && !bookingMissing(f, ctx.unit_kind).length && !preSummary(f, ctx);
  if (ev.button === 'confirm') {
    if (!ctx.window_open) return out({ next: state, actions: [{ type: 'noop' }] });
    const says = sq?.sums?.[String(ev.version)] ?? null;
    // a summary sent before its details were kept (no `sums`): the current version is the one on file, as before
    const holds = says ? summaryHolds(says, d.fields, sq) && !pendingDates(d)
      : ev.version === d.version && (state === 'awaiting_confirmation' || (ready(d.fields) && (sq?.chosen ? ['collecting', 'quoted'].includes(state) && sq.chosen.room === d.fields.room_type : state === 'collecting')));
    if (holds) {
      t.push('T12');
      return out({ next: 'awaiting_confirmation', actions: [{ type: 'book', draft_id: d.id, version: d.version }] });
    }
    t.push('T16');
    // what the guest has not chosen again is as the summary pressed says it
    const known = Object.fromEntries(Object.entries(d.fields).filter(([k, v]) => v !== null && v !== undefined && v !== '' && !(k === 'room_type' && v === 'any')));
    const fields: Record<string, unknown> = { ...d.fields, ...(says?.f ?? {}), ...known, _dates_pending: null };
    if (ready(fields)) return out({ next: 'awaiting_confirmation', actions: [{ type: 'fixed', key: 'result_older_summary' }, { type: 'send_summary', version: d.version + 1 }], draft_patch: { kind: 'stay', fields } });
    return stayIntent(input, state, t, out, null, { fields });
  }
  // «ما ظهر الزر»: the summary as plain text with the word that stands for its button; before a room is chosen the rooms and their totals
  if (ev.button === 'no_button') {
    t.push('T87');
    if (ready(d.fields)) return out({ next: 'awaiting_confirmation', actions: [{ type: 'send_summary', version: d.version + 1, plain: true }], draft_patch: { kind: 'stay', fields: d.fields } });
    return out({ next: 'quoted', actions: [{ type: 'price_repeat' }, { type: 'fixed', key: 'book_next' }] });
  }
  // «تعديل» under a summary the guest went on from: what should change?
  if (ev.button === 'change' && state !== 'awaiting_confirmation' && ready(d.fields)) {
    t.push('T15');
    return out({ next: 'collecting', actions: [{ type: 'ask', slots: ['change'] }] });
  }
  // H10 (bd27baf4): «احجز» on a card of the CURRENT quote whose version moved only because the name was asked (a second
  // tap on the same card) — the room pick stands; never the cards again
  const dq = (d.quote ?? null) as DraftQuote | null;
  const sameQuote = !!dq && Array.isArray(dq.cards) && sameQuoteKey(dq.key, quoteKey(d.fields)) && dq.cards.some((c) => c.room === ev.room);
  // a card or «غرف أخرى» from an older quote (the stay changed since): the quote refreshed, the first cards again
  if ((ev.button === 'room' || ev.button === 'more' || ev.button === 'request' || ev.button === 'take') && ev.version < d.version && !(ev.button === 'room' && sameQuote)) {
    t.push('T10');
    const fields = { ...d.fields, room_type: 'any' };
    return out({ next: 'quoted', actions: [{ type: 'fixed', key: 'result_refreshed' }, { type: 'quote' }, { type: 'send_room_cards', page: 0 }], draft_patch: { kind: 'stay', fields } });
  }
  if (ev.button === 'more') return out({ next: state === 'awaiting_confirmation' ? 'quoted' : state, actions: [{ type: 'send_room_cards', page: Math.max(0, ev.page ?? 1) }] });
  if (ev.button === 'request') {
    // «سجّل طلب حجز» (nothing instant): the cards with their request badges
    t.push('T14');
    return out({ next: 'quoted', actions: [{ type: 'send_room_cards', page: 0, all: true }] });
  }
  if (ev.button === 'other_dates') {
    t.push('T15');
    const fields = { ...d.fields, check_in: null, check_out: null, nights: null, room_type: 'any' };
    return out({ next: 'collecting', actions: [{ type: 'ask', slots: ['dates'] }], draft_patch: { kind: 'stay', fields } });
  }
  if (ev.button === 'room' || ev.button === 'take') {
    // 16 Dec 2026 (multi-room): «احجز المتاح» — the rooms free of that type (one room = the one-room flow, its own rules)
    const fields: Record<string, unknown> = { ...d.fields, room_type: ev.room ?? d.fields.room_type,
      ...(ev.button === 'take' ? { rooms: Number(ev.rooms ?? 1) >= 2 ? Number(ev.rooms) : null } : {}) };
    // 2 Jan 2027 (Ahmed — no message of a burst is lost): the details or a question written beside the card's button
    const with0 = ev.understanding ?? null;
    if (with0 && (stayDetail(with0) || with0.topics.length)) return stayIntent(input, state, t, out, { ...with0, room_type: null }, { fields });
    // the price flow (6 Dec 2026): breakfast chosen after the room — its prices and the two buttons; then the children's ages
    // (once) with breakfast; then the name
    const need = preSummary(fields, input.ctx);
    if (need === 'breakfast') {
      t.push('T11d');
      return out({ next: 'collecting', actions: [{ type: 'ask', slots: ['breakfast'] }], draft_patch: { kind: 'stay', fields: { ...fields, _last_ask: 'breakfast' } } });
    }
    if (need === 'child_ages') {
      if (d.fields._ages_asked) {
        t.push('T21');
        return out({ next: 'human', actions: [handoff('ask_repeat', 'handoff', { intent: 'stay_booking', slots: publicSlots(fields), stopped: state })], draft_patch: { kind: 'stay', fields }, reason: 'ask_repeat' });
      }
      return out({ next: 'collecting', actions: [{ type: 'ask', slots: ['child_ages'] }], draft_patch: { kind: 'stay', fields: { ...fields, _ages_asked: true } } });
    }
    if (need === 'meal_event') {
      t.push('T59');
      return out({ next: 'collecting', actions: [{ type: 'ask', slots: ['meal_event'] }], draft_patch: { kind: 'stay', fields: { ...fields, _last_ask: 'meal_event' } } });
    }
    if (need) {
      t.push(need === 'phone' ? 'T11c' : 'T11b');
      return out({ next: 'collecting', actions: [{ type: 'ask', slots: [need] }], draft_patch: { kind: 'stay', fields } });
    }
    t.push('T11');
    return out({ next: 'awaiting_confirmation', actions: [{ type: 'send_summary', version: d.version + 1 }], draft_patch: { kind: 'stay', fields } });
  }
  if (state !== 'awaiting_confirmation') {
    // a summary button after the guest went back (a card, a change): the current step again, never silence
    return out({ next: state, actions: state === 'quoted' ? [{ type: 'send_room_cards', page: 0 }] : [{ type: 'fixed', key: 'how_help' }] });
  }
  if (ev.version < d.version) {
    t.push('T16');
    return out({ next: state, actions: [{ type: 'fixed', key: 'result_older_summary' }, { type: 'send_summary', version: d.version }] });
  }
  if (ev.button === 'change') {
    t.push('T15');
    return out({ next: 'collecting', actions: [{ type: 'ask', slots: ['change'] }] });
  }
  if (ev.button === 'not_now') {
    t.push('T17');
    return out({ next: 'quoted', actions: [{ type: 'fixed', key: 'result_not_now' }], reason: 'not_now' });
  }
  return out({ next: state, actions: [{ type: 'send_summary', version: d.version }] });
}

function bookResult(input: DecideInput, state: State, t: string[], out: Out): Decision {
  const ev = input.event as Extract<Event, { type: 'book_result' }>;
  const d = input.draft;
  switch (ev.result) {
    case 'confirmed': {
      t.push('T12');
      // the review of 7 Dec 2026: the next stay of the same conversation — the party, the meals and the name kept, quoted now
      const rest = d?.kind === 'stay' && Array.isArray(d.fields._stays) ? (d.fields._stays as { check_in: string; check_out: string }[]) : [];
      if (rest.length && input.ctx.skills.includes('room_booking')) {
        const keep = Object.fromEntries(['branch', 'adults', 'children', 'child_ages', 'breakfast', 'meal_plan', 'room_type', 'guest_name', 'phone', 'extra_beds', 'extra_request', '_cross_from']
          .filter((k) => d!.fields[k] !== undefined && d!.fields[k] !== null).map((k) => [k, d!.fields[k]]));
        const nf = { ...keep, check_in: rest[0].check_in, check_out: rest[0].check_out, nights: null, _stays: rest.slice(1), _stays_split: true,
          other_stays: rest.slice(1).map((x) => `${x.check_in} → ${x.check_out}`) };
        const nextDec = stayIntent({ ...input, draft: null }, 'booked', t, out, null, { fields: nf });
        return { ...nextDec, actions: [{ type: 'fixed', key: 'result_confirmed' }, { type: 'fixed', key: 'stay_next', vars: { check_in: rest[0].check_in, check_out: rest[0].check_out } }, ...nextDec.actions],
          draft_close: 'confirmed', draft_replace: true, reason: 'booked' };
      }
      // Ahmed, 16 Dec 2026: a room booked for a package (packageOrder T57) — the package order goes to reception now, with the
      // stay it belongs to (copy.md §5 package_handed, approved)
      const pkg = d?.kind === 'stay' && typeof d.fields.package_request === 'string' && d.fields.package_request ? d.fields.package_request : null;
      if (pkg) {
        const slots = Object.fromEntries(['branch', 'check_in', 'check_out', 'room_type', 'guest_name'].filter((k) => d!.fields[k]).map((k) => [k, d!.fields[k]]));
        // 26 Dec 2026: the package, the branch and the occasion's date named to the guest (copy.md §5 package_handed_summary)
        const pd = isoDay(d!.fields._pkg_date) ?? isoDay(d!.fields.check_in);
        if (typeof d!.fields._pkg === 'string' && pd) Object.assign(slots, { package: d!.fields._pkg, date: pd });
        return out({ next: 'human', actions: [{ type: 'fixed', key: 'result_confirmed' }, handoff('package_order', 'package_handed', { intent: 'package_order', slots: { ...slots, package_request: pkg, has_room_booking: true, ...(d!.fields.extra_request ? { extra_request: d!.fields.extra_request } : {}) }, stopped: 'booked' })],
          draft_close: 'confirmed', reason: 'package_order' });
      }
      // 24 Dec 2026 (Ahmed): an extra request written with the stay (a tour …) goes to the team with the booking it belongs to
      const extra = d?.kind === 'stay' && typeof d.fields.extra_request === 'string' ? d.fields.extra_request.trim() : '';
      if (extra) {
        const slots = Object.fromEntries(['branch', 'check_in', 'check_out', 'room_type', 'guest_name'].filter((k) => d!.fields[k]).map((k) => [k, d!.fields[k]]));
        return out({ next: 'human', actions: [{ type: 'fixed', key: 'result_confirmed' }, handoff('extra_request', 'handoff', { intent: 'extra_request', slots: { ...slots, extra_request: extra }, stopped: 'booked' })],
          draft_close: 'confirmed', reason: 'extra_request' });
      }
      return out({ next: 'booked', actions: [{ type: 'fixed', key: 'result_confirmed' }], draft_close: 'confirmed', reason: 'booked' });
    }
    case 'request':
      t.push('T12');
      // 16 Dec 2026: a multi-room request — its number, the rooms and the type (copy.md §4.15)
      if (d?.kind === 'stay' && roomsOf(d.fields) > 1) return out({ next: 'booked', actions: [{ type: 'fixed', key: 'result_multi_request' }], draft_close: 'confirmed', reason: 'booked' });
      // D1 (Ahmed, 18 Nov 2026): «وصل طلب حجزك رقم {ref}، وسيؤكده لك فريق الاستقبال هنا خلال دقائق.»
      return out({ next: 'booked', actions: [{ type: 'fixed', key: CHAT_REQUEST_ONLY ? 'result_chat_request' : 'result_request' }], draft_close: 'confirmed', reason: 'booked' });
    case 'rooms_short':
      // 16 Dec 2026 (decision 3): fewer rooms free than asked when the request was sent — nothing stored; what is free is
      // said, then offered (the quote again, the room count kept)
      // Ahmed, 16 Dec 2026 (the approved texts): the guest is never left without a next step — rooms still free that take the
      // party (the engine judges it: `free`) → that line with «احجز المتاح»; none → the line, then the team
      t.push('T14');
      if ((ev.free ?? 0) >= 1) {
        return out({ next: 'quoted', actions: [{ type: 'fixed', key: 'result_multi_short' }],
          draft_patch: d?.kind === 'stay' ? { kind: 'stay', fields: d.fields } : null, reason: 'sold_out' });
      }
      return out({ next: 'human', actions: [{ type: 'fixed', key: 'result_multi_gone' },
        handoff('multi_room', null, { intent: 'stay_booking', slots: d?.kind === 'stay' ? publicSlots(d.fields) : {}, stopped: 'awaiting_confirmation' })],
        reason: 'multi_room' });
    case 'already':
      t.push('T12');
      return out({ next: 'booked', actions: [{ type: 'fixed', key: 'result_second_tap' }], reason: 'already' });
    case 'stale':
      t.push('T16');
      return out({ next: state, actions: d && d.kind === 'stay' && state === 'awaiting_confirmation'
        ? [{ type: 'fixed', key: 'result_older_summary' }, { type: 'send_summary', version: d.version }] : [{ type: 'fixed', key: 'how_help' }] });
    case 'price_changed':
      t.push('T13');
      return out({ next: 'awaiting_confirmation', actions: [{ type: 'fixed', key: 'result_price_changed' }, { type: 'send_summary', version: (d?.version ?? 0) + 1 }],
        draft_patch: d?.kind === 'stay' ? { kind: 'stay', fields: d.fields } : null });
    case 'sold_out':
    case 'not_bookable': {
      t.push('T14');
      const room = ev.room ?? (d?.fields.room_type ? String(d.fields.room_type) : null);
      const fields = { ...(d?.fields ?? {}), room_type: 'any' };
      return out({ next: 'quoted', actions: [{ type: 'fixed', key: 'result_sold_out' }, { type: 'quote', exclude: room ? [room] : [] }, { type: 'send_room_cards', page: 0 }],
        draft_patch: d?.kind === 'stay' ? { kind: 'stay', fields } : null, reason: 'sold_out' });
    }
    case 'incomplete':
      if (d && contactMissing(d.fields, input.ctx)) {
        t.push(contactMissing(d.fields, input.ctx) === 'phone' ? 'T11c' : 'T11b');
        return out({ next: 'collecting', actions: [{ type: 'ask', slots: [contactMissing(d.fields, input.ctx)!] }] });
      }
      t.push('T21');
      return out({ next: 'human', actions: [handoff('book_error', 'handoff', { intent: 'stay_booking', slots: d?.fields ?? {}, stopped: state })], reason: 'book_error' });
    case 'not_instant':
      // 6 Dec 2026 (Ahmed): the website would not confirm this stay instantly (the price or rules changed since the summary) —
      // nothing stored; reception takes it, never a silent request
      t.push('T52');
      return out({ next: 'human', actions: [handoff('not_instant', 'handoff', { intent: 'stay_booking', slots: d?.fields ?? {}, stopped: state })], reason: 'not_instant' });
    case 'limit':
      t.push('T21');
      return out({ next: 'human', actions: [handoff('booking_limit', 'handoff', { intent: 'stay_booking', slots: d?.fields ?? {}, stopped: state })], reason: 'booking_limit' });
    default:
      t.push('T21');
      return out({ next: 'human', actions: [handoff('book_error', 'handoff', { intent: 'stay_booking', slots: d?.fields ?? {}, stopped: state })], reason: 'book_error' });
  }
}

/** the hand-off note's two lines (spec §2.6), code-composed from the state and the draft — never free model text */
export const STATE_LABELS: Record<string, string> = {
  new: 'جديدة', inquiry: 'استفسار', collecting: 'جمع التفاصيل', quoted: 'عُرض السعر', awaiting_confirmation: 'بانتظار تأكيد الضيف', booked: 'تم الحجز',
  awaiting_payment: 'بانتظار الدفع', human: 'مع الفريق', closed: 'مغلقة', none: 'جديدة',
};
/** H6c (copy.md §6): the two halves of «مع الفريق» */
export const HUMAN_PHASE_LABELS = { waiting: 'بانتظار موظف', staff: 'مع موظف' } as const;
export const INTENT_LABELS: Record<string, string> = {
  stay_booking: 'حجز إقامة', booking_limit: 'حجوزات كثيرة من الرقم نفسه', price_question: 'سؤال عن السعر', human_request: 'التحدث مع موظف', complaint: 'شكوى', compensation_request: 'تعويض',
  booking_change: 'تعديل حجز', booking_cancel: 'إلغاء حجز', media: 'رسالة وسائط', maintenance: 'مشكلة في الغرفة (صورة)', voice_note: 'رسالة صوتية', image: 'صورة', document: 'ملف', failed_understanding: 'رسالة لم تُفهم', unknown: 'رسالة لم تُفهم',
  group_request: 'طلب مجموعة', hall_request: 'طلب القاعة', other_language: 'لغة أخرى', out_of_scope: 'خارج خدمات أرمادا', question: 'سؤال',
  dining_order: 'طلب طعام', order_status: 'حالة طلب', table_booking: 'حجز طاولة', booking_status: 'حالة حجز', stay_service_request: 'خدمة أثناء الإقامة',
  other: 'سؤال', always_handoff: 'موضوع للفريق دائمًا', abuse: 'إساءة أو تهديد',
  // H10 (18 Nov 2026)
  payment_question: 'سؤال عن الدفع', invoice: 'فاتورة', dates_unclear: 'تواريخ لم تتضح',
  // H9: the answer «أرغب في التمديد» to the departure check
  extension: 'تمديد الإقامة',
  // 2 Jan 2027
  lost_item: 'غرض مفقود', remark: 'ملاحظة من الضيف',
  // 18 Nov 2026: a celebration package ordered in the chat
  package_order: 'طلب باقة مناسبات',
  // 1 Jan 2027: a question about a package that no source answers
  package_question: 'سؤال عن باقة مناسبات',
  // 24 Dec 2026: a request beside the stay (a tour …), handed over with the booking
  extra_request: 'طلب إضافي مع الحجز',
};
const SLOT_LABELS: Record<string, string> = {
  branch: 'الفرع', check_in: 'الوصول', check_out: 'المغادرة', nights: 'الليالي', room_type: 'الغرفة', adults: 'البالغون', children: 'الأطفال',
  child_ages: 'أعمار الأطفال', extra_beds: 'أسرّة إضافية', breakfast: 'الإفطار', rooms_count: 'الغرف', booking_ref: 'رقم الحجز',
  // 16 Dec 2026: the room count of a multi-room stay
  rooms: 'عدد الغرف',
  // 15 Nov 2026: the group / hall details the assistant collected
  other_stays: 'إقامات أخرى', guest_name: 'الاسم', phone: 'رقم الجوال', organisation: 'الجهة', layout: 'ترتيب القاعة', coffee_break: 'استراحة قهوة',
  nazeel_ref: 'رقم الحجز في نزيل',
  // 1 Jan 2027: the day an extension runs to
  extend_until: 'تاريخ المغادرة الجديد',
  // 2 Jan 2027: the extension as it was priced, and a lost item as the guest described it
  extend_booking: 'حجزه في النظام', extend_room: 'نوع الغرفة', extend_from: 'المغادرة الحالية', extend_nights: 'الليالي الإضافية', extend_total: 'السعر المعروض', extend_state: 'التوافر',
  remark: 'الملاحظة', lost_item: 'الغرض المفقود', lost_dates: 'تواريخ الإقامة', lost_place: 'الدور أو الغرفة',
  // 18 Nov 2026: a package order's details
  package: 'الباقة', date: 'تاريخ المناسبة', has_room_booking: 'حجز غرفة', same_day: 'لنفس اليوم',
  // 16 Dec 2026: the package a stay was quoted for (packageOrder T57)
  package_request: 'طلب الباقة',
  // 24 Dec 2026: what the guest asked for beside the stay or the group, in their words
  extra_request: 'طلبات إضافية',
};
const BRANCH_AR: Record<string, string> = { 'airport-road': 'طريق المطار', 'shafa-road': 'طريق الشفا', both: 'الفرعان' };
export function handoffNote(note: { intent: string; slots: Record<string, unknown>; stopped: string }, lastAction: string): string {
  const slots = Object.entries(note.slots)
    .filter(([k, v]) => SLOT_LABELS[k] && v !== null && v !== undefined)
    .map(([k, v]) => `${SLOT_LABELS[k]}: ${k === 'branch' ? BRANCH_AR[String(v)] ?? v : k === 'breakfast' ? (v === 'with' ? 'مع الإفطار' : 'بدون إفطار') : k === 'coffee_break' || k === 'has_room_booking' || k === 'same_day' ? (v ? 'نعم' : 'لا') : Array.isArray(v) ? v.join('، ') : v}`)
    .join(' · ');
  return `يريد: ${INTENT_LABELS[note.intent] ?? note.intent}${slots ? ` — ${slots}` : ''}\nتوقف عند: ${STATE_LABELS[note.stopped] ?? note.stopped} — ${lastAction}`;
}
