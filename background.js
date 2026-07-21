"use strict";

/*
 * Background service: on a schedule, for each active watch it opens each date
 * in the watch's +/- day window as a hidden Google Flights tab, scrapes the
 * fares (content.js), keeps the cheapest fare whose stop count is within the
 * user's ceiling, and fires a one-time desktop + ntfy notification when that
 * fare is at or below the user's target price. Notify-only - never books.
 *
 * Prices are JS-rendered and personalized, so - like the Amazon tool - we read
 * from a real rendered tab rather than a plain fetch.
 */

const api = globalThis.browser || globalThis.chrome;
const D = globalThis.DateLib;
const F = globalThis.Flights;
const Store = globalThis.WatchStore;
const Settings = globalThis.Settings;
const Push = globalThis.Push;

const ALARM_NAME = "check-flights";
const CHECK_PERIOD_MINUTES = 360; // every 6 hours
const TAB_RENDER_WAIT_MS = 5000; // extra wait for the results list to render
const TAB_LOAD_TIMEOUT_MS = 25000;
const BETWEEN_TABS_MS = 2500; // gentle spacing to reduce bot detection

const notificationUrls = new Map(); // notificationId -> search url
let checking = false;

function ensureAlarm() {
  api.alarms.get(ALARM_NAME).then((existing) => {
    if (!existing) {
      api.alarms.create(ALARM_NAME, {
        periodInMinutes: CHECK_PERIOD_MINUTES,
        delayInMinutes: 0.1,
      });
    }
  });
}

api.runtime.onInstalled.addListener(ensureAlarm);
api.runtime.onStartup.addListener(ensureAlarm);
ensureAlarm();

api.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) runCheck();
});

api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === "reschedule") {
    ensureAlarm();
    runCheck();
    return false;
  }
  if (msg && msg.type === "discoverAirlines") {
    discoverAirlines(msg.params || {}).then(sendResponse);
    return true; // keep the message channel open for the async response
  }
  return false;
});

api.notifications.onClicked.addListener((notificationId) => {
  const url = notificationUrls.get(notificationId);
  if (url) {
    api.tabs.create({ url, active: true });
    notificationUrls.delete(notificationId);
  }
});

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

function pickResult(results) {
  if (!Array.isArray(results)) return null;
  const parsed = results.map((r) => r && r.result).filter(Boolean);
  return parsed.find((r) => r && r.ok) || parsed[0] || null;
}

function waitForTabComplete(tabId) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      try {
        api.tabs.onUpdated.removeListener(listener);
      } catch (e) {}
      resolve();
    };
    const listener = (id, changeInfo) => {
      if (id === tabId && changeInfo.status === "complete") finish();
    };
    api.tabs.onUpdated.addListener(listener);
    api.tabs
      .get(tabId)
      .then((t) => {
        if (t && t.status === "complete") finish();
      })
      .catch(() => {});
    setTimeout(finish, TAB_LOAD_TIMEOUT_MS);
  });
}

// Open one Google Flights URL in a hidden tab and return the scraped result.
async function readLiveParse(url) {
  let tab;
  try {
    tab = await api.tabs.create({ url, active: false });
  } catch (e) {
    return { ok: false, reason: "tab_create_failed" };
  }
  try {
    await waitForTabComplete(tab.id);
    await delay(TAB_RENDER_WAIT_MS);
    const results = await api.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content.js"],
    });
    return pickResult(results) || { ok: false, reason: "no_result" };
  } catch (e) {
    return { ok: false, reason: "inject_failed" };
  } finally {
    if (tab && tab.id != null) {
      try {
        await api.tabs.remove(tab.id);
      } catch (e) {}
    }
  }
}

// Scan every date in the watch's window; return the cheapest qualifying fare.
async function findBestFare(watch) {
  const pairs = F.expandDateWindow(watch);
  if (!pairs.length) return { best: null, error: "no_valid_dates" };
  const maxStops = watch.maxStops == null ? null : Number(watch.maxStops);
  const wantAirline = watch.airline || null;
  let best = null; // { priceValue, stops, airline, departDate, returnDate, url }
  let lastError = null;

  for (let i = 0; i < pairs.length; i += 1) {
    const pair = pairs[i];
    const url = F.buildSearchUrl({
      origin: watch.origin,
      dest: watch.dest,
      tripType: watch.tripType,
      departDate: pair.departDate,
      returnDate: pair.returnDate,
      cabin: watch.cabin,
      currency: watch.currency,
    });
    const parse = await readLiveParse(url);
    if (!parse || !parse.ok) {
      lastError = parse && parse.reason;
    } else {
      const localBest = F.pickBestPrice(parse.results, maxStops, wantAirline);
      if (localBest && (!best || localBest.priceValue < best.priceValue)) {
        best = {
          priceValue: localBest.priceValue,
          stops: localBest.stops,
          airline: localBest.airline || null,
          departDate: pair.departDate,
          returnDate: pair.returnDate,
          url,
        };
      }
    }
    if (i < pairs.length - 1) await delay(BETWEEN_TABS_MS);
  }
  return { best, error: best ? null : lastError };
}

/*
 * Discover which airlines operate the route across the (sampled) date window.
 * Triggered from the popup. To stay responsive with a wide +/- window, only a
 * few representative dates are sampled. Stops/airline are NOT filtered here -
 * this returns every distinct carrier seen so the popup can offer them.
 */
let discovering = false;
async function discoverAirlines(params) {
  if (discovering) return { ok: false, reason: "busy" };
  discovering = true;
  try {
    const pairs = F.expandDateWindow(params);
    if (!pairs.length) return { ok: false, reason: "no_valid_dates" };
    const sample = F.sampleDatePairs(pairs, 3);
    const found = new Map(); // airlineKey -> display name
    let anyOk = false;
    let blocked = false;
    let lastError = null;

    for (let i = 0; i < sample.length; i += 1) {
      const pair = sample[i];
      const url = F.buildSearchUrl({
        origin: params.origin,
        dest: params.dest,
        tripType: params.tripType,
        departDate: pair.departDate,
        returnDate: pair.returnDate,
        cabin: params.cabin,
        currency: params.currency || "USD",
      });
      const parse = await readLiveParse(url);
      if (parse && parse.ok) {
        anyOk = true;
        F.collectAirlines(parse.results).forEach((name) => {
          const k = F.airlineKey(name);
          if (k && !found.has(k)) found.set(k, name);
        });
      } else {
        lastError = parse && parse.reason;
        if (lastError === "blocked") blocked = true;
      }
      if (i < sample.length - 1) await delay(BETWEEN_TABS_MS);
    }

    const airlines = Array.from(found.values()).sort((a, b) => a.localeCompare(b));
    if (!anyOk) {
      return { ok: false, reason: blocked ? "blocked" : lastError || "no_results" };
    }
    return { ok: true, airlines, sampledDates: sample.length };
  } finally {
    discovering = false;
  }
}

function fareSummary(watch, best) {
  const dep = D.formatShort(D.fromISODate(best.departDate));
  let when = dep;
  if (watch.tripType === "roundtrip" && best.returnDate) {
    when = dep + " - " + D.formatShort(D.fromISODate(best.returnDate));
  }
  let stops;
  if (best.stops === 0) stops = "nonstop";
  else if (Number.isFinite(best.stops)) stops = best.stops + (best.stops === 1 ? " stop" : " stops");
  else stops = "";
  const price = watch.currency + " " + best.priceValue;
  const airline = best.airline || "";
  return { when, stops, price, airline };
}

async function notify(watch, best) {
  const id = "flight_" + watch.id + "_" + Date.now();
  const s = fareSummary(watch, best);
  const route = F.routeLabel(watch);
  const title = "Fare alert: " + route + " " + s.price;
  const extras = [s.airline, s.stops].filter(Boolean).join(", ");
  const message =
    route +
    " on " +
    s.when +
    " is " +
    s.price +
    " (at or below your " +
    watch.currency +
    " " +
    watch.maxPrice +
    ")" +
    (extras ? " \u2022 " + extras : "") +
    ".";

  notificationUrls.set(id, best.url);
  try {
    await api.notifications.create(id, {
      type: "basic",
      iconUrl: api.runtime.getURL("icons/icon.svg"),
      title,
      message,
    });
  } catch (e) {
    // Some Firefox builds reject SVG icons; retry without an icon.
    try {
      await api.notifications.create(id, { type: "basic", title, message });
    } catch (e2) {}
  }

  try {
    const settings = await Settings.getSettings();
    if (settings.ntfyEnabled && settings.ntfyTopic) {
      await Push.send(settings, {
        title,
        message,
        clickUrl: best.url,
        tags: "airplane,money_with_wings",
      });
    }
  } catch (e) {}
}

async function runCheck() {
  if (checking) return;
  checking = true;
  try {
    const watches = await Store.getAll();
    for (const watch of watches) {
      if (watch.firedAt) continue;
      const { best } = await findBestFare(watch);
      const patch = { lastCheckedAt: Date.now() };
      if (best) {
        patch.lastSeenPrice = best.priceValue;
        patch.lastSeenDate = best.departDate;
        if (best.priceValue <= Number(watch.maxPrice)) {
          await notify(watch, best);
          patch.firedAt = Date.now();
        }
      }
      await Store.update(watch.id, patch);
    }
  } finally {
    checking = false;
  }
}
