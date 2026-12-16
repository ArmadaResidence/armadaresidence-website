# Airport Road on the website in 2027 — state, audit and rollback (16 Dec 2026)

Decision: **2026-12-16 — Airport Road reopened on the website for 2027 at Ahmed's instruction, same as Shafa Road: 1 unit
per room type per night; accessible rooms and any King room with terrace stay closed; nights without a valid rate stay
closed. Ends the 9 Dec 2026 temporary closure.** (DECISIONS.md 2026-12-16.)

## 1. How it was closed, and how it came open

| when (UTC) | who | what | audit batch |
|---|---|---|---|
| 8 Dec 2026 17:24 | a sales user, dashboard «المخزون» bulk «مغلق» (`public.set_inventory`, `p_stop_sell := true`) | twin-room, king-room, one-bedroom-suite, two-bedroom-suite × 1 Jan – 31 Dec 2027: `stop_sell` false → true (rooms to sell left at 3) | `81a33125-8f78-4383-934f-be768045b684` (1,460 rows) |
| 13 Dec 2026 13:43 | «ا. محمد دقاش», dashboard «المخزون» bulk «مفتوح» | the same 1,460 nights: `stop_sell` true → false | `e40c2056-689c-44c4-a8fd-5be2e6a229c1` |
| 13 Dec 2026 13:43 | the same user, bulk «عدد الغرف» 1 | the same nights: rooms to sell 3 (2 on 11 booked nights) → 1 | `a6ba2592-2e98-4a84-923e-10d2a76ce45d` |
| 13 Dec 2026 13:45 | the same user | Shafa Road, six types × 2027: rooms to sell 3 → 1 | `89c8207d-a769-4839-8ec5-3293eebed094` (2,190 rows) |

The closure was the inventory flag alone (`inventory_days.stop_sell`). Nothing else ever closed it: the branch switches
(`settings.instant_booking`, `settings.show_prices`) are on for both branches, every Airport Road room type is visible in
«المحتوى والظهور» (`site_visibility`) and offered on the site (`room_types.on_site`, `bookable`), and
`public.rates_until()` = 2027-12-31 for both branches.

**On 16 Dec 2026 nothing had to be written**: the dashboard had already made Airport Road 2027 match Shafa Road on
13 Dec 2026. This session made no change to inventory, rates, settings or bookings, so there is no new audit batch.

## 2. The state on 16 Dec 2026 (read-only, production) — "before" = "after"

Room type ids (Airport Road):

| room type | id |
|---|---|
| twin-room | `e36142bc-ce0f-428e-979e-74ccba1d215c` |
| king-room | `143b1eeb-3aa1-43d0-b25a-75506a2f53de` |
| one-bedroom-suite | `c2192c2c-6f1d-4b43-af55-1af837011498` |
| two-bedroom-suite | `90d41aae-4021-422b-98ab-8583058b33c2` |
| accessible-room | `2c20a0fe-c63a-4b54-80f3-a0e770857fe9` |

`inventory_days`, 1 Jan – 31 Dec 2027:

- twin-room, king-room, one-bedroom-suite, two-bedroom-suite: 365 rows each, every row `rooms_to_sell = 1`,
  `stop_sell = false`, `booked = 0`, except the rows below (`booked = 1`, still `rooms_to_sell = 1`, `stop_sell = false`):
  - one-bedroom-suite: 10–19 Jan 2027 (10 nights)
  - two-bedroom-suite: 25 Feb 2027
- accessible-room: 365 rows, every row `rooms_to_sell = 0`, `stop_sell = true`, `booked = 0`; `room_types.bookable = false`
  (the site answers `not_bookable`).

Shafa Road (the reference): its six non-accessible types the same (1 per night, open, every 2027 night); its accessible
room `stop_sell`, 0. No «غرفة كنج مع تراس» / King room with terrace type exists on the website in either branch.

Meal plans (`meal_plan_branches`), identical in both branches: «الغرفة فقط» and «شامل الإفطار» bookable; half board,
full board, lunch only, dinner only off. Meal prices identical in both branches (breakfast 25 from 1 Jan 2027).
**Ramadan 2027 (7 Feb – 9 Mar 2027):** Shafa Road has no meal handling for it — `meal_plan_periods` and
`meal_event_branches` are empty for both branches — so nothing was built for Airport Road.

## 3. Rate audit — Airport Road, every room type × every night of 2027

Read through `internal.rate_on` (the night's newest active dated override, the only price a stay may use).

| room type | base | nights rated | missing | zero | below base | ≥ 10× base | min – max | average |
|---|---|---|---|---|---|---|---|---|
| twin-room | 200 | 365 / 365 | 0 | 0 | 0 | 0 | 245 – 720 | 345.5 |
| king-room | 200 | 365 / 365 | 0 | 0 | 0 | 0 | 245 – 720 | 345.5 |
| one-bedroom-suite | 215 | 365 / 365 | 0 | 0 | 0 | 0 | 275 – 795 | 384.0 |
| two-bedroom-suite | 255 | 365 / 365 | 0 | 0 | 0 | 0 | 360 – 1,330 | 524.1 |
| accessible-room (closed) | 200 | 365 / 365 | 0 | 0 | 0 | 0 | 245 – 720 | 345.5 |

No night is closed for want of a rate. For information only (not errors): the two-bedroom suite's summer nights
8 Jul – 21 Aug 2027 are 1,070 – 1,330 (4.2× – 5.2× base, the peak season); twin-room and king-room each have one active
override labelled «سعر الموقع 2027» / "Website rate 2027" (added 10 Dec 2026), the rest «سعر الليلة».

## 4. Verification (read-only, 16 Dec 2026; no booking, no message)

Website: the live `/booking/` page's own RPCs with the publishable key (`quote_stay`, `meal_plans_quote`,
`site_room_types`, `rates_until`). Assistant: the real adapter (`supabase/functions/_shared/hub/adapter/index.ts →
dashboardAdapter.quote`) on the same publishable key, and `hub_rooms_free` (the multi-room check) — no conversation,
no webhook, nothing sent. 2 adults, room only.

| stay | twin-room | king-room | one-bedroom-suite | two-bedroom-suite | accessible-room |
|---|---|---|---|---|---|
| 2–3 Jan 2027 | instant 255 | instant 255 | instant 285 | instant 360 | not bookable |
| 8–10 Jan 2027 | instant 605 | instant 605 | instant 680 | instant 805 | not bookable |
| 14–16 Jan 2027 | instant 610 | instant 610 | instant 690 | instant 810 | not bookable |
| 20–21 Feb 2027 (Ramadan) | instant 300 | instant 300 | instant 335 | instant 380 | not bookable |
| 15–16 Jul 2027 | instant 645 | instant 645 | instant 710 | instant 1,195 | not bookable |

The assistant's adapter returned the same totals (`quote`), `hub_rooms_free` = 1 for each type on each stay and 0 for the
accessible room. `meal_plans_quote` offers room only (+0) and bed & breakfast (+50 a night for 2 adults) on each stay.
The accessible room is not even listed for Airport Road in the booking form's static options.

## 5. Rollback — re-close Airport Road 2027 on the website (one step)

Dashboard «المخزون» → Airport Road → bulk edit: room types twin-room, king-room, one-bedroom-suite, two-bedroom-suite;
1 Jan – 31 Dec 2027; every day; «مغلق». It is audited as the person who presses it and undoable with «تراجع».
Exactly the call it makes (as a dashboard user with inventory: edit):

```sql
select public.set_inventory(
  array['e36142bc-ce0f-428e-979e-74ccba1d215c','143b1eeb-3aa1-43d0-b25a-75506a2f53de',
        'c2192c2c-6f1d-4b43-af55-1af837011498','90d41aae-4021-422b-98ab-8583058b33c2']::uuid[],
  '2027-01-01', '2027-12-31', 127, null, null, true);
```

It sets `stop_sell = true` and leaves rooms to sell and booked nights as they are; reopening is the same call with
`false`. Note: «استرجاع هذا التغيير» on batch `e40c2056-…` in «السجل» would be refused as a conflict (batch
`a6ba2592-…` changed the rooms to sell after it), so use the bulk «مغلق».
