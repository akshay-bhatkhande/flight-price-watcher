/*
 * Self-contained Google Flights results parser.
 *
 * Injected via scripting.executeScript({ files: ["content.js"] }). It MUST NOT
 * import anything: it runs in the page world and the value of the trailing IIFE
 * is what executeScript returns to the extension.
 *
 * Google Flights renders each itinerary as a list item. We read its price and
 * stop count (from the summarizing `aria-label` or the row text), and try to
 * identify the operating airline by matching an inlined list of common carrier
 * names against the row text and any logo `alt` text. We return a list of
 * { priceValue, priceText, stops, airline } so the extension can filter by
 * stops/airline and pick the cheapest qualifying fare.
 */
(function () {
  // Common carriers, matched case-insensitively against row text / logo alts.
  // Longer names are tried first so "Air France" wins over a shorter overlap.
  var AIRLINES = [
    "Delta Air Lines", "Delta", "United", "American Airlines", "American",
    "Southwest", "JetBlue", "Alaska Airlines", "Alaska", "Spirit", "Frontier",
    "Hawaiian Airlines", "Hawaiian", "Allegiant", "Sun Country",
    "Air Canada", "WestJet", "Aeromexico", "Volaris", "Porter Airlines",
    "British Airways", "Virgin Atlantic", "Lufthansa", "Air France", "KLM",
    "Iberia", "Vueling", "Ryanair", "easyJet", "Wizz Air", "SWISS",
    "Austrian Airlines", "Brussels Airlines", "TAP Air Portugal", "Aer Lingus",
    "Scandinavian Airlines", "SAS", "Finnair", "Norwegian", "Turkish Airlines",
    "Aeroflot", "LOT Polish Airlines", "ITA Airways", "Eurowings", "Condor",
    "Emirates", "Qatar Airways", "Etihad Airways", "Etihad", "Saudia",
    "Royal Jordanian", "EgyptAir", "El Al", "Gulf Air", "Kuwait Airways",
    "Oman Air", "flydubai", "Air Arabia",
    "Singapore Airlines", "Cathay Pacific", "Japan Airlines", "All Nippon Airways",
    "ANA", "Korean Air", "Asiana Airlines", "China Airlines", "EVA Air",
    "Thai Airways", "Malaysia Airlines", "Garuda Indonesia", "Philippine Airlines",
    "Vietnam Airlines", "AirAsia", "Cebu Pacific", "Scoot", "Jetstar",
    "Air China", "China Eastern", "China Southern", "Hainan Airlines",
    "Xiamen Airlines", "Shenzhen Airlines",
    "IndiGo", "Air India", "Vistara", "SpiceJet", "Akasa Air",
    "Qantas", "Virgin Australia", "Air New Zealand", "Fiji Airways",
    "LATAM", "Avianca", "Copa Airlines", "GOL", "Azul", "Aerolineas Argentinas",
    "Ethiopian Airlines", "Kenya Airways", "South African Airways",
    "Royal Air Maroc", "Air Mauritius",
    "Icelandair", "Aegean Airlines", "Pegasus Airlines", "Azores Airlines",
  ];

  function escapeRe(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  // Precompile matchers once, longest name first.
  var AIRLINE_MATCHERS = AIRLINES.slice()
    .sort(function (a, b) {
      return b.length - a.length;
    })
    .map(function (name) {
      return { name: name, re: new RegExp("(?:^|[^A-Za-z])" + escapeRe(name) + "(?:$|[^A-Za-z])", "i") };
    });

  function isBlockPage() {
    var bodyText = (document.body && document.body.innerText) || "";
    if (/our systems have detected unusual traffic/i.test(bodyText)) return true;
    if (/unusual traffic from your computer network/i.test(bodyText)) return true;
    if (/not a robot/i.test(bodyText)) return true;
    if (/enter the characters you see/i.test(bodyText)) return true;
    if (/\/sorry\/index/i.test(location.href)) return true;
    return false;
  }

  // Pull an integer price out of a label like "From 248 US dollars round trip".
  function parsePrice(text) {
    if (!text) return null;
    var t = String(text);
    var m = t.match(/(?:[$\u20ac\u00a3\u00a5]\s*)(\d{1,3}(?:,\d{3})+|\d+)/);
    if (!m) {
      m = t.match(/(\d{1,3}(?:,\d{3})+|\d+)\s*(?:US dollars|dollars|euros|pounds|EUR|USD|GBP|CAD|AUD)/i);
    }
    if (!m) return null;
    var n = parseInt(m[1].replace(/,/g, ""), 10);
    return isFinite(n) && n > 0 ? n : null;
  }

  // Derive stop count from a label. "Nonstop" -> 0, "1 stop" -> 1, etc.
  function parseStops(text) {
    if (!text) return null;
    var t = String(text).toLowerCase();
    if (/\bnonstop\b|\bnon-stop\b|\bdirect\b/.test(t)) return 0;
    var m = t.match(/(\d+)\s*stop/);
    if (m) {
      var n = parseInt(m[1], 10);
      if (isFinite(n)) return n;
    }
    return null;
  }

  function parseAirline(text, el) {
    // Prefer a match in the row text.
    if (text) {
      for (var i = 0; i < AIRLINE_MATCHERS.length; i += 1) {
        if (AIRLINE_MATCHERS[i].re.test(text)) return AIRLINE_MATCHERS[i].name;
      }
    }
    // Fall back to logo alt text within the row.
    if (el && el.querySelectorAll) {
      var imgs = el.querySelectorAll("img[alt]");
      for (var j = 0; j < imgs.length; j += 1) {
        var alt = imgs[j].getAttribute("alt") || "";
        for (var k = 0; k < AIRLINE_MATCHERS.length; k += 1) {
          if (AIRLINE_MATCHERS[k].re.test(alt)) return AIRLINE_MATCHERS[k].name;
        }
      }
    }
    return null;
  }

  function looksLikeItinerary(text) {
    if (!text) return false;
    var t = text.toLowerCase();
    var hasPrice = /(us dollars|dollars|euros|pounds|[$\u20ac\u00a3\u00a5]\s*\d)/.test(t);
    var hasTripCue = /(nonstop|non-stop|\bstop\b|\bhr\b|\bmin\b|round trip|one way)/.test(t);
    return hasPrice && hasTripCue;
  }

  function collectResults() {
    var seen = {};
    var results = [];

    var consider = function (rawText, el) {
      if (!rawText) return;
      var text = rawText.replace(/\s+/g, " ").trim();
      if (text.length < 8 || text.length > 600) return;
      if (!looksLikeItinerary(text)) return;
      var priceValue = parsePrice(text);
      if (priceValue == null) return;
      var stops = parseStops(text);
      var airline = parseAirline(text, el);
      var key = priceValue + "|" + (stops == null ? "?" : stops) + "|" + (airline || "?") + "|" + text.slice(0, 40);
      if (seen[key]) return;
      seen[key] = true;
      results.push({ priceValue: priceValue, priceText: String(priceValue), stops: stops, airline: airline });
    };

    // Primary: itinerary rows (list items). Their innerText carries price,
    // stops, times AND the airline name, and the element lets us read logo alts.
    var rows = document.querySelectorAll('li, [role="listitem"]');
    for (var i = 0; i < rows.length; i += 1) {
      var el = rows[i];
      var label = el.getAttribute && el.getAttribute("aria-label");
      var text = el.innerText || el.textContent || "";
      // Combine so the price (often in aria-label) and airline (often in text)
      // are both visible to the parser.
      var combined = ((label ? label + " " : "") + text).trim();
      consider(combined, el);
    }

    // Fallback: any element carrying a price-bearing aria-label.
    if (results.length === 0) {
      var labelled = document.querySelectorAll("[aria-label]");
      for (var m = 0; m < labelled.length; m += 1) {
        var lab = labelled[m].getAttribute("aria-label");
        if (lab && /dollars|euros|pounds|[$\u20ac\u00a3\u00a5]/.test(lab)) {
          consider(lab, labelled[m]);
        }
      }
    }

    return results;
  }

  try {
    var u;
    try {
      u = new URL(location.href);
    } catch (e) {
      return { ok: false, reason: "invalid_url" };
    }
    var host = u.hostname.toLowerCase();
    if (host !== "www.google.com" && host !== "google.com") {
      return { ok: false, reason: "not_google" };
    }
    if (isBlockPage()) {
      return { ok: false, reason: "blocked" };
    }
    var results = collectResults();
    if (!results.length) {
      return { ok: false, reason: "no_results" };
    }
    return { ok: true, url: location.href, results: results };
  } catch (e) {
    return {
      ok: false,
      reason: "parse_error",
      detail: String(e && e.message ? e.message : e),
    };
  }
})();
