# Flight Price Watcher — Firefox Extension

A Firefox extension that watches a Google Flights route and notifies you the
moment the fare drops to (or below) a price you set — with date flexibility, a
stop limit, and a cabin filter.

> It never books anything — it's a price alert, by design (see
> [Key technical decisions](#key-technical-decisions)).

## The problem

Airfares move constantly. If you have a route and dates in mind, you either
refresh Google Flights obsessively or you miss the dip. Google's own "track
prices" is coarse (email-based, whole-trip, limited control over stops/flex).

This is a lightweight, self-contained tool that turns a Google Flights search
into a single actionable signal: *"this fare is now at or below your target —
book it."* It applies the same architecture I designed for an earlier Amazon
delivery-date reminder extension (background-tab scraping, `storage.local`
persistence, and ntfy push), adapted to the very different problem of live fare
and airline discovery.

## What I built (my contribution)

I designed and implemented the entire extension from scratch — architecture, DOM
parsing, search-URL construction, the UI, and background scheduling — as plain
Manifest V3 WebExtension code with no framework, no build step, and no
dependencies:

- **A form-driven watch builder** (`popup.*`) with a **city/airport autocomplete**
  backed by a bundled ~6,000-airport dataset, a **custom in-popup calendar** (the
  native `<input type="date">` picker closes extension popups, so I built my own
  that also greys out past dates), trip-type/stops/cabin/currency controls, and a
  saved-watches list with re-arm/remove.
- **A resilient Google Flights results parser** (`content.js`) that runs in the
  page world and extracts price, stop count, and operating airline from result
  rows using layered `aria-label`/text scans, with robot/CAPTCHA-page detection
  so it degrades gracefully instead of returning garbage.
- **A background monitor** (`background.js`) that expands each watch into a +/-
  day window, re-reads the *live* fare from a hidden rendered tab (a plain
  `fetch` returns markup without prices), keeps the cheapest fare within the
  user's stop/airline limits, and fires a one-time, click-to-open notification
  when it meets the target.
- **Live airline discovery**: since no static "who flies this route on these
  dates" list exists, I sample a few representative dates, scrape the distinct
  carriers, and populate the airline filter from what actually flies — filtering
  stops and airline in my own code rather than trusting Google's URL filters.
- **Shared, testable core logic** (`lib/flights.js`, `lib/dates.js`): timezone-safe
  date math, the natural-language search-URL builder, date-window expansion, and
  the stop/airline/price qualification used by both the popup and the background.
- **Optional phone push** via [ntfy.sh](https://ntfy.sh): a no-server, no-secret
  integration configured on an options page.

Stack: **vanilla JavaScript, HTML, and CSS on the Manifest V3 (MV3) WebExtension
APIs** — no build step, no framework, no dependencies.

## What it does

- Watch a route: type a **city or airport name** and pick from an autocomplete
  dropdown (no need to know IATA codes), **one-way or round-trip**.
- **Date flexibility**: pick a departure date and a **+/- X days** window. For
  round-trips the trip length stays fixed, so the whole trip slides within the
  window.
- **Airline filter**: after choosing the route and dates, click **Find airlines**
  to populate a dropdown with only the carriers that actually fly your route on
  your dates (discovered live from Google Flights), or leave it on **Any airline**.
- **Max stops**: nonstop / 1 stop or fewer / 2 stops or fewer / any. Stops are
  filtered in the extension's own code (not via a Google URL filter), so the
  ceiling is always respected.
- **Cabin**: Economy / Premium economy / Business / First.
- **Price target + currency**: get alerted when the cheapest qualifying fare in
  your date window is **at or below** your number.
- **Notifications**: a desktop notification (click to open that exact Google
  Flights search) plus optional phone push via [ntfy.sh](https://ntfy.sh).

## How it works

The popup is a **form**, not a page reader: you type the route/dates/filters and
save a watch. A background alarm then, every few hours:

1. Expands the watch into one Google Flights search per day in the +/- window.
2. Opens each search in a hidden background tab (fares are JS-rendered and
   personalized, so a plain `fetch` won't return them).
3. Injects `content.js` to scrape each itinerary's price, stop count, and airline
   from the result rows.
4. Keeps the cheapest fare whose stops are within your ceiling (and, if you set
   one, whose airline matches), across all dates.
5. If that fare is `<=` your target, fires a one-time desktop + ntfy alert and
   marks the watch as notified.

Google Flights URLs are built with the natural-language `q` parameter (e.g.
`One way flights from JFK to LAX on 2026-08-15 economy`) plus `curr`, `hl`, and
`gl` pinned so the rendered currency/language is parseable.

## Setup

No build step and no dependencies — load it directly:

1. Open Firefox and go to `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…**.
3. Select `manifest.json` in this folder.
4. Click the extension's toolbar button to open the popup.

> Temporary add-ons are cleared when Firefox restarts; reload the same way.

### Using it

1. Type a city or airport in **From** / **To** and pick from the dropdown.
2. Choose **one-way** or **round-trip** and pick your date(s).
3. Set **+/- days** for flexibility (0 = exact date).
4. (Optional) Click **Find airlines** to filter to a specific carrier, or leave
   it on **Any airline**.
5. Set **max stops**, **cabin**, target price and currency, then **Save watch**.
6. Leave Firefox running. When a qualifying fare hits your target you get a
   notification; clicking it opens that Google Flights search so you can book.
7. A notified watch stops checking; hit **Re-arm** on it to resume watching.

### Optional: get alerts on your phone (ntfy.sh)

By default alerts are desktop notifications (visible only while Firefox is
running on that machine). To also push them to your phone:

1. Install the free **ntfy** app (iOS / Android) and subscribe to a topic name
   of your choosing — pick something hard to guess, e.g. `my-flights-a8f3k2`.
2. In the extension, click **Configure phone push** (popup footer).
3. Enable phone push, enter the same topic, **Save**, then **Send test push** to
   confirm it reaches your phone.

A ntfy "topic" is just a name you pick, not a credential, so nothing sensitive
is stored or committed.

## Key technical decisions

- **Notify, don't auto-book.** Automating booking violates ToS, is brittle
  against logins/CAPTCHA/payment, and risks wrong purchases. An alert-only
  design is safe and still solves the problem.
- **Form → hidden tab, not a page scrape of the active tab.** Because the user
  specifies the search parameters, the popup builds the URL and the background
  opens it in a hidden tab and re-parses — the same "read from a rendered tab"
  trick the Amazon tool uses, since fares are client-rendered and personalized.
- **Filter stops (and airline) in our own code.** Each result's stop count and
  carrier are scraped and compared to your criteria, rather than relying on
  Google's URL filters, so "N stops or fewer" and a specific airline behave
  consistently.
- **Bundle the airport list, don't call an API.** The city autocomplete searches
  a static OpenFlights-derived dataset shipped with the extension, keeping the
  tool self-contained (no keys, no server, no CORS).
- **Discover airlines live, by sampling.** There's no static "who flies this
  route today" list, so the airline dropdown is populated by actually scraping a
  few representative dates in your window from Google Flights. Sampling (rather
  than every date) keeps it responsive; carrier names are matched against an
  inlined list of common airlines.
- **Natural-language `q` URLs, not the `tfs` protobuf.** The `q` param is stable
  and trivially constructed from form fields; the opaque `tfs` blob is not.
- **Constant trip length for round-trip flexibility.** The +/- window slides the
  whole trip, which is what travelers usually want ("a 7-day trip around Aug 15").
- **Secret-free phone push.** ntfy's "topic" is a user-chosen name, not an API
  key, so nothing sensitive is committed. A self-hosted server is supported via
  an on-demand optional host-permission grant.
- **Zero dependencies / no build.** Plain MV3 WebExtension code — auditable, fast
  to load, easy to review.

## Project structure

| File | Purpose |
| --- | --- |
| `manifest.json` | MV3 manifest: permissions, background + popup wiring |
| `popup.html` / `popup.css` / `popup.js` | Popup form + saved-watches list |
| `content.js` | Self-contained Google Flights results parser (price/stops/airline, injected) |
| `background.js` | Alarm scheduling, hidden-tab checks, airline discovery, notifications |
| `options.html` / `options.css` / `options.js` | Settings page for ntfy phone push |
| `lib/flights.js` | URL builder, date-window expansion, airport search, stop/airline/price filtering (shared) |
| `lib/dates.js` | Timezone-safe date helpers (shared) |
| `data/airports.js` | Bundled airport dataset (OpenFlights-derived) for the autocomplete |
| `lib/storage.js` | `storage.local` watch + settings CRUD (shared) |
| `lib/push.js` | ntfy.sh push helper (shared by options + background) |
| `icons/icon.svg` | Toolbar / notification icon |

Permissions requested: `storage`, `alarms`, `notifications`, `scripting`,
`tabs`, host access to `google.com/travel` and `ntfy.sh`, plus optional host
access (granted on demand) for a self-hosted ntfy server.

## Limitations & scope

- Google Flights markup and `aria-label`s drift, and it occasionally shows a
  CAPTCHA / "unusual traffic" page; the parser detects block pages and degrades
  gracefully, but selectors may need occasional updates (same reality as the
  Amazon parser).
- Price parsing assumes Google renders the currency you selected (`curr=`).
- A wide +/- window means more hidden-tab loads per check; checks are spaced out
  and run every 6 hours to stay gentle.
- **Airline discovery is best-effort**: it samples a few dates and can only list
  carriers it recognizes and successfully scrapes. If Google shows a robot check
  or nothing is detected, you can still save the watch with **Any airline**.
  Keep the popup open while "Find airlines" runs.
- The airport list is derived from OpenFlights and may omit very small fields or
  include the occasional stale entry.
- Single passenger, and the whole-trip constant-length model for round-trips.

## License

MIT — see `LICENSE`.
