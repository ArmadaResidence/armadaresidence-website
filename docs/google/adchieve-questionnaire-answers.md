# Armada Residence — answers to the Adchieve Google Hotel Ads questionnaire

Prepared 10 December 2026 for Google free booking links. Answers describe what our website (armadaresidence.com) does
today. Both properties are in Taif, Saudi Arabia. All prices are in Saudi riyals (SAR).

Files sent with this document:

- `hotel-list.csv` — the hotel list feed (section 1)
- `room-feed.csv` — the hotel room feed (section 4)

---

## 1. Hotel list feed

Please see **`hotel-list.csv`** (UTF-8, comma-separated, one row per property) with the columns ID, Name, Address,
City, Region, Country, Latitude, Longitude and Phone_number.

| ID | Property |
|---|---|
| `airport-road` | شقق ارمادا ريزيدنس الفندقية Armada Residence Hotel Apartments |
| `shafa-road` | فندق ارمادا ريزيدنس Armada Residence Hotel |

Both properties accept overnight guests, have a 24-hour reception and show their name and address publicly on our
website. The ID is our own property identifier and never changes.

## 2. Prices

**Method: we will PUSH prices to you through the Adchieve Push API (`setPrices`, your JSON push method — option 2).**

- **One engine.** Pushed prices come from the same pricing engine as our booking page (the same function the page calls
  to show the total). There is no separate price list for Google.
- **Itinerary.** Each price is for one room type (room ID), one package (package ID), an arrival date, a length of stay
  and a number of adults.
- **Occupancy-based.** The room price covers the guests the room includes; the breakfast package adds breakfast for every
  adult, so a BB price depends on the number of adults. We send adults only: children 0 and extra beds 0. We never send a
  price for more adults than the room's maximum occupancy in the room feed.
- **Taxes and fees.** Our only tax is VAT at 15 %. There is no tourist (municipality) tax and there are no other fees.
  Every total we show is VAT-inclusive; in the push we split it:
  - `taxes` = the VAT part of the total (total × 15 / 115, rounded to the halala)
  - `basePrice` = total − taxes
  - `fees` = 0
  - basePrice + taxes = exactly the total on our booking page.
- **Discounts.** Offers the engine applies automatically are included in the pushed price (the price is the price after
  the offer). Promo codes are never included.
- **No differences** by country, language or device: one price for everyone.
- **Availability.** A night that is closed, sold out or has no rate yet has no price. Such a stay is not bookable on our
  website either, and we will send it as not available.
- **Same total on the landing page.** The landing page (section 3) shows the total from the same engine, for the same
  room, package, dates and adults.

### Price sample (read from our engine on 10 December 2026)

Shafa Road, King Room (`shafa-road` / `SR-KING`), arrival Wednesday 10 March 2027, 2 adults, 0 children, 0 extra beds.
All rates instantly confirmable; no offer applied on these dates.

| Package | Nights | Total (SAR, incl. VAT) | basePrice | taxes | fees |
|---|---|---|---|---|---|
| RO | 1 | 485.00 | 421.74 | 63.26 | 0.00 |
| RO | 2 | 970.00 | 843.48 | 126.52 | 0.00 |
| RO | 3 | 1455.00 | 1265.22 | 189.78 | 0.00 |
| BB | 1 | 535.00 | 465.22 | 69.78 | 0.00 |
| BB | 2 | 1070.00 | 930.43 | 139.57 | 0.00 |
| BB | 3 | 1605.00 | 1395.65 | 209.35 | 0.00 |

(Room 485.00 a night; breakfast 25.00 per adult per night in 2027.)

The matching landing pages:

- RO, 1 night: `https://armadaresidence.com/en/booking/?branch=shafa-road&room=SR-KING&check_in=2027-03-10&check_out=2027-03-11&adults=2&meal=RO`
- RO, 2 nights: `https://armadaresidence.com/en/booking/?branch=shafa-road&room=SR-KING&check_in=2027-03-10&check_out=2027-03-12&adults=2&meal=RO`
- RO, 3 nights: `https://armadaresidence.com/en/booking/?branch=shafa-road&room=SR-KING&check_in=2027-03-10&check_out=2027-03-13&adults=2&meal=RO`
- BB, 1 night: `https://armadaresidence.com/en/booking/?branch=shafa-road&room=SR-KING&check_in=2027-03-10&check_out=2027-03-11&adults=2&meal=BB`
- BB, 2 nights: `https://armadaresidence.com/en/booking/?branch=shafa-road&room=SR-KING&check_in=2027-03-10&check_out=2027-03-12&adults=2&meal=BB`
- BB, 3 nights: `https://armadaresidence.com/en/booking/?branch=shafa-road&room=SR-KING&check_in=2027-03-10&check_out=2027-03-13&adults=2&meal=BB`

The same links without `/en` open the Arabic page.

### The API questions (pull method)

Not applicable: we push. We do not expose a pull API.

## 3. Landing pages

Yes, dynamic landing pages are available. Structure (query parameters on our booking page):

```
https://armadaresidence.com/booking/?branch={HOTEL_ID}&room={ROOM_ID}&check_in={YYYY-MM-DD}&check_out={YYYY-MM-DD}&adults={N}&meal={RO|BB}&utm_source=google&utm_medium=free_booking_link
```

| Parameter | Value | Required |
|---|---|---|
| `branch` | hotel ID (`airport-road`, `shafa-road`) | yes (may be left out when `room` is given: a room ID names its property) |
| `room` | room ID (type code, e.g. `SR-KING`) | for a room-level price; without it the page picks a room type that fits the adults |
| `check_in` | arrival date, `YYYY-MM-DD` | yes |
| `check_out` | departure date, `YYYY-MM-DD` | yes |
| `adults` | 1–20 | recommended (default 2) |
| `meal` | `RO` or `BB` | recommended (without it the guest chooses) |
| `utm_source`, `utm_medium`, `utm_campaign`, `utm_content` | free text | optional; please send `utm_source=google&utm_medium=free_booking_link` |

- **Visibly entered:** yes. With these parameters the page opens with the property, the room type, both dates (in the
  date fields, with the number of nights), the number of adults and the meal plan already filled in.
- **Price prominent:** yes. The price summary — total incl. VAT, with the price before VAT and the VAT on their own lines —
  appears on load with no click; on phones the total also stays in a bar at the bottom of the screen.
- **Missing or invalid values** are ignored: the guest fills in that field as on our normal booking page.
- **Languages:** Arabic (default) at `/booking/`, English at `/en/booking/`. Same parameters, same prices.
- **Countries:** no country variants.
- **Currency:** SAR only, on every page. No currency conversion.
- **Booking:** the guest completes the booking on this page and receives instant confirmation; payment is at the hotel.
- **Payment:** guests pay at the hotel (no online payment yet).

## Models

- **Hotels:** our hotel ID = the property's slug, `airport-road` and `shafa-road` (the hotel list feed's `ID`).
- **Accommodation types:** room ID = the room type's code (`type_code`), stable and never changed once set:

| Hotel ID | Room ID | Room type |
|---|---|---|
| airport-road | AR-TWIN | Twin Room |
| airport-road | AR-KING | King Room |
| airport-road | AR-1BR | One-Bedroom Suite |
| airport-road | AR-2BR | Two-Bedroom Suite |
| shafa-road | SR-KING | King Room |
| shafa-road | SR-BALC | Room with Balcony |
| shafa-road | SR-JSTUDIO | Studio with Jacuzzi |
| shafa-road | SR-1BR | One-Bedroom Suite |
| shafa-road | SR-2BR | Two-Bedroom Suite |
| shafa-road | SR-2BRJ | Two-Bedroom Suite with Jacuzzi |

- **Packages:** `RO` = room only; `BB` = room with breakfast for every adult. No other packages are sent.

## Prices and availability

- **Same price on the direct booking page as in the push:** yes — one engine (see section 2).
- **Immediately available or calculated:** calculated by our engine from the dated rate calendar, the meal prices and the
  automatic offers; we calculate every itinerary ourselves and push the result.
- **Tourist tax:** none, on the site or in the push. The only tax is VAT (15 %), included in the site's total and split
  out as `taxes` in the push, so the site and the push cannot differ on it.
- **Depends on the number of people:** RO — on the room type and the dates (the room includes its guests); BB — also on
  the number of adults (breakfast per adult).
- **Discounts:** automatic offers are calculated by the engine and already in the total; no extra logic is needed on
  your side. Promo codes are never included.
- **Differences per country / language / device:** none.

## 4. Room bundles

- **Hotel room feed:** please see **`room-feed.csv`** — Property ID (matches the hotel list), Room ID, the name in Arabic
  and English, a short description in Arabic and English (as on our room pages), the maximum occupancy (without extra
  beds) and one photo URL, plus each room page's address.
- **Room-level landing page:** yes — the same booking page with `room={ROOM_ID}`; the chosen room type and its total are
  shown on load:
  `https://armadaresidence.com/en/booking/?branch=shafa-road&room=SR-KING&check_in=2027-03-10&check_out=2027-03-12&adults=2&meal=BB`

## 5. Free cancellation

- **Every rate is refundable.** Free cancellation until **2:00 PM (Asia/Riyadh, UTC+3) on the arrival day**; after that,
  or for a no-show, the first night is charged.
- **All-in price with and without free cancellation:** the same — there is no non-refundable rate.
- **Deadline:** 14:00 local time on the arrival date, for every room type, package and length of stay.

---

## Our questions to you

1. **Push API:** we plan to use the v2 `setPrices` endpoint (itineraries with occupancy, roomId, packageId, basePrice, taxes and fees per price). Please confirm, and share a test account ID and API key so we can validate payloads before anything reaches Google.
2. **Authentication:** can the API key be sent in a header instead of the query string, so it never appears in URLs or logs?
3. **Not available:** we understand that an itinerary sent with an empty prices array means nothing is available, and that a new push replaces the earlier prices for the same itinerary. Please confirm.
4. **Scope:** how many arrival days ahead, which lengths of stay and which occupancies should we push? We propose 365 days, 1–14 nights, and 1 adult up to each room's maximum occupancy. Is a full refresh every night acceptable on top of pushes on every change, and what request rate is allowed? We will keep each request within 20,000 prices and honour Retry-After.
5. **Failed batches:** where do we set the priceBatchFailure webhook URL, and can you add a shared secret or signature so we can verify the sender?
6. **Landing page:** which placeholders can your template fill (hotel ID, room ID, package ID, check-in, check-out or length of stay, adults, language)? Can English-language users be sent to /en/booking/? Which parameters do you append for free booking links versus paid Hotel Ads?
7. **Price accuracy:** our booking page renders the price with JavaScript right after it loads. Is that supported by Google's landing-page checks, what tolerance applies, and where do we see the price-accuracy results?
8. **Hotel matching:** do you need our Google Business Profile IDs or anything else to match both properties and show the "Official site" badge on armadaresidence.com?
9. **Packages and cancellation:** do RO and BB need names or a "breakfast included" flag anywhere beyond packageId, and how should the free-cancellation deadline be sent?
10. **Conversion tracking:** do you need a tag or a parameter on our booking confirmation page?
