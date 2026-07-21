/*
 * Flight-search helpers, shared by the popup and the background service.
 * Exposes globalThis.Flights.
 *
 * We deliberately build Google Flights URLs with the natural-language `q`
 * parameter rather than the opaque `tfs` protobuf blob: `q` is stable, human
 * readable, and easy to construct from form fields. Stops are NOT encoded in
 * the URL - we scrape each result's stop count and filter in our own code so
 * "N stops or fewer" works regardless of Google's UI filters.
 */
(function (root) {
  const D = root.DateLib;

  const CABINS = {
    economy: "economy",
    premium: "premium economy",
    business: "business",
    first: "first",
  };

  const CABIN_LABELS = {
    economy: "Economy",
    premium: "Premium economy",
    business: "Business",
    first: "First",
  };

  function normalizeAirport(code) {
    return String(code || "").trim().toUpperCase();
  }

  function isValidAirport(code) {
    return /^[A-Z]{3}$/.test(normalizeAirport(code));
  }

  function cabinPhrase(cabin) {
    return CABINS[cabin] || "economy";
  }

  function cabinLabel(cabin) {
    return CABIN_LABELS[cabin] || "Economy";
  }

  // Collapse an airline name to a comparison key ("Delta Air Lines" -> "deltaairlines").
  function airlineKey(name) {
    return String(name || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "");
  }

  /*
   * Substring search over the bundled airport dataset (globalThis.AIRPORTS),
   * matching city, airport name, or IATA code. Only used in the popup context;
   * returns [] when the dataset is not loaded (e.g. background).
   */
  function searchAirports(query, limit) {
    const list = root.AIRPORTS;
    if (!Array.isArray(list)) return [];
    const q = String(query || "").trim().toLowerCase();
    if (q.length < 2) return [];
    const max = limit || 8;
    const exactCode = [];
    const startsCity = [];
    const other = [];
    for (let i = 0; i < list.length; i += 1) {
      const a = list[i];
      const code = a.c.toLowerCase();
      const city = a.t.toLowerCase();
      const name = a.n.toLowerCase();
      if (code === q) {
        exactCode.push(a);
      } else if (city.startsWith(q) || code.startsWith(q)) {
        startsCity.push(a);
      } else if (city.includes(q) || name.includes(q) || code.includes(q)) {
        other.push(a);
      }
      if (exactCode.length >= max) break;
    }
    return exactCode.concat(startsCity, other).slice(0, max);
  }

  function airportByCode(code) {
    const list = root.AIRPORTS;
    const c = normalizeAirport(code);
    if (!Array.isArray(list) || !c) return null;
    return list.find((a) => a.c === c) || null;
  }

  // "New York (JFK)" style label for display.
  function airportLabel(airport) {
    if (!airport) return "";
    return airport.t + " (" + airport.c + ")";
  }

  /*
   * Build a Google Flights search URL for one concrete date pair.
   * `departDate` / `returnDate` are ISO (YYYY-MM-DD); returnDate is ignored for
   * one-way. `curr`/`hl`/`gl` are pinned so the rendered price is parseable.
   */
  function buildSearchUrl(opts) {
    const origin = normalizeAirport(opts.origin);
    const dest = normalizeAirport(opts.dest);
    const cabin = cabinPhrase(opts.cabin);
    const currency = String(opts.currency || "USD").trim().toUpperCase();
    const isRound = opts.tripType === "roundtrip" && opts.returnDate;

    let q;
    if (isRound) {
      q =
        "Round trip flights from " +
        origin +
        " to " +
        dest +
        " on " +
        opts.departDate +
        " through " +
        opts.returnDate +
        " " +
        cabin;
    } else {
      q =
        "One way flights from " +
        origin +
        " to " +
        dest +
        " on " +
        opts.departDate +
        " " +
        cabin;
    }

    const params = new URLSearchParams({
      q: q,
      curr: currency,
      hl: "en",
      gl: "us",
    });
    return "https://www.google.com/travel/flights?" + params.toString();
  }

  /*
   * Expand a watch into the list of concrete date pairs to check, one per day
   * in [depart - offset, depart + offset]. Past dates are skipped. For
   * round-trip the trip length is held constant, so the return date shifts with
   * the departure date (the whole trip slides within the window).
   */
  function expandDateWindow(watch, now) {
    const depart = D.fromISODate(watch.departDate);
    if (!depart) return [];
    const offset = Math.max(0, parseInt(watch.dayOffset, 10) || 0);
    const today = D.todayLocal(now);
    const isRound = watch.tripType === "roundtrip" && watch.returnDate;

    let tripLen = 0;
    if (isRound) {
      const ret = D.fromISODate(watch.returnDate);
      tripLen = ret ? Math.max(0, D.daysBetween(depart, ret)) : 0;
    }

    const pairs = [];
    for (let delta = -offset; delta <= offset; delta += 1) {
      const dep = D.addDays(depart, delta);
      if (D.daysBetween(today, dep) < 0) continue; // never search the past
      const pair = { departDate: D.toISODate(dep), returnDate: null };
      if (isRound) pair.returnDate = D.toISODate(D.addDays(dep, tripLen));
      pairs.push(pair);
    }
    return pairs;
  }

  /*
   * Does a scraped result satisfy the filters?
   * - maxStops null/undefined = any number of stops.
   * - wantAirline null/"" = any airline. When a specific airline is required,
   *   results whose airline we could not parse are excluded (they can't be
   *   confirmed to match).
   */
  function qualifies(result, maxStops, wantAirline) {
    if (!result || !Number.isFinite(result.priceValue)) return false;
    if (maxStops != null && Number.isFinite(result.stops) && result.stops > maxStops) {
      return false;
    }
    const want = airlineKey(wantAirline);
    if (want) {
      if (!result.airline) return false;
      if (airlineKey(result.airline) !== want) return false;
    }
    return true;
  }

  // Lowest-priced qualifying result, or null if none qualify.
  function pickBestPrice(results, maxStops, wantAirline) {
    let best = null;
    (results || []).forEach((r) => {
      if (!qualifies(r, maxStops, wantAirline)) return;
      if (!best || r.priceValue < best.priceValue) best = r;
    });
    return best;
  }

  // Distinct airline display names found across scraped results, sorted.
  function collectAirlines(results) {
    const byKey = new Map();
    (results || []).forEach((r) => {
      if (!r || !r.airline) return;
      const k = airlineKey(r.airline);
      if (k && !byKey.has(k)) byKey.set(k, r.airline);
    });
    return Array.from(byKey.values()).sort((a, b) => a.localeCompare(b));
  }

  // Pick up to `maxSamples` representative dates (first, last, spread) so airline
  // discovery stays fast even with a wide +/- window.
  function sampleDatePairs(pairs, maxSamples) {
    const n = (pairs || []).length;
    const max = maxSamples || 3;
    if (n <= max) return pairs.slice();
    const picks = [];
    for (let i = 0; i < max; i += 1) {
      const idx = Math.round((i * (n - 1)) / (max - 1));
      if (!picks.includes(idx)) picks.push(idx);
    }
    return picks.map((i) => pairs[i]);
  }

  function stopsLabel(maxStops) {
    if (maxStops == null) return "any stops";
    if (maxStops === 0) return "nonstop";
    return maxStops + (maxStops === 1 ? " stop or fewer" : " stops or fewer");
  }

  function routeLabel(watch) {
    return normalizeAirport(watch.origin) + " \u2192 " + normalizeAirport(watch.dest);
  }

  root.Flights = {
    CABIN_LABELS,
    normalizeAirport,
    isValidAirport,
    airlineKey,
    searchAirports,
    airportByCode,
    airportLabel,
    cabinPhrase,
    cabinLabel,
    buildSearchUrl,
    expandDateWindow,
    qualifies,
    pickBestPrice,
    collectAirlines,
    sampleDatePairs,
    stopsLabel,
    routeLabel,
  };
})(typeof globalThis !== "undefined" ? globalThis : self);
