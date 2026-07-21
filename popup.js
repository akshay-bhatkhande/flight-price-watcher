"use strict";

const api = globalThis.browser || globalThis.chrome;
const D = globalThis.DateLib;
const F = globalThis.Flights;
const Store = globalThis.WatchStore;

const el = {
  origin: document.getElementById("origin"),
  originList: document.getElementById("origin-list"),
  dest: document.getElementById("dest"),
  destList: document.getElementById("dest-list"),
  tripType: document.getElementById("trip-type"),
  departDate: document.getElementById("depart-date"),
  departCal: document.getElementById("depart-cal"),
  returnField: document.getElementById("return-field"),
  returnDate: document.getElementById("return-date"),
  returnCal: document.getElementById("return-cal"),
  dayOffset: document.getElementById("day-offset"),
  airline: document.getElementById("airline"),
  findAirlines: document.getElementById("find-airlines"),
  airlineStatus: document.getElementById("airline-status"),
  maxStops: document.getElementById("max-stops"),
  cabin: document.getElementById("cabin"),
  maxPrice: document.getElementById("max-price"),
  currency: document.getElementById("currency"),
  formError: document.getElementById("form-error"),
  saveBtn: document.getElementById("save-btn"),
  watchesList: document.getElementById("watches-list"),
  watchesEmpty: document.getElementById("watches-empty"),
  openOptions: document.getElementById("open-options"),
  pushStatus: document.getElementById("push-status"),
};

// Resolved airport selections: { code, city, label } or null.
const selected = { origin: null, dest: null };
// Selected dates as ISO strings (YYYY-MM-DD) or null.
const dates = { depart: null, return: null };
// Signature of the route/dates the airline list was discovered for, so we know
// when the list is stale and must be re-discovered.
let airlineSig = "";

function isRoundTrip() {
  return el.tripType.value === "roundtrip";
}

/* ------------------------- Airport autocomplete ------------------------- */

function makeAutocomplete(input, listEl, which) {
  let activeIdx = -1;
  let items = [];

  function close() {
    listEl.classList.add("hidden");
    input.setAttribute("aria-expanded", "false");
    activeIdx = -1;
    items = [];
  }

  function choose(airport) {
    selected[which] = {
      code: airport.c,
      city: airport.t,
      label: F.airportLabel(airport),
    };
    input.value = F.airportLabel(airport);
    close();
    onRouteChanged();
    validate();
  }

  function render(matches) {
    listEl.innerHTML = "";
    items = matches;
    if (!matches.length) {
      const li = document.createElement("li");
      li.className = "ac-empty";
      li.textContent = "No matching airports";
      listEl.appendChild(li);
      listEl.classList.remove("hidden");
      input.setAttribute("aria-expanded", "true");
      return;
    }
    matches.forEach((a, i) => {
      const li = document.createElement("li");
      li.className = "ac-item" + (i === activeIdx ? " active" : "");
      li.setAttribute("role", "option");
      const top = document.createElement("span");
      const city = document.createElement("span");
      city.className = "ac-city";
      city.textContent = a.t;
      const code = document.createElement("span");
      code.className = "ac-code";
      code.textContent = a.c;
      top.appendChild(city);
      top.appendChild(code);
      const sub = document.createElement("span");
      sub.className = "ac-sub";
      sub.textContent = a.n + " \u2022 " + a.o;
      li.appendChild(top);
      li.appendChild(sub);
      li.addEventListener("mousedown", (e) => {
        e.preventDefault(); // keep focus; fire before blur
        choose(a);
      });
      listEl.appendChild(li);
    });
    listEl.classList.remove("hidden");
    input.setAttribute("aria-expanded", "true");
  }

  function refresh() {
    // Typing invalidates any prior resolved selection for this field.
    selected[which] = null;
    onRouteChanged();
    const matches = F.searchAirports(input.value, 8);
    activeIdx = -1;
    if (!input.value.trim()) {
      close();
      validate();
      return;
    }
    render(matches);
    validate();
  }

  input.addEventListener("input", refresh);
  input.addEventListener("focus", () => {
    if (input.value.trim() && !selected[which]) refresh();
  });
  input.addEventListener("keydown", (e) => {
    if (listEl.classList.contains("hidden")) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      activeIdx = Math.min(activeIdx + 1, items.length - 1);
      render(items);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      activeIdx = Math.max(activeIdx - 1, 0);
      render(items);
    } else if (e.key === "Enter") {
      if (activeIdx >= 0 && items[activeIdx]) {
        e.preventDefault();
        choose(items[activeIdx]);
      }
    } else if (e.key === "Escape") {
      close();
    }
  });
  input.addEventListener("blur", () => {
    // Delay so a mousedown selection can land first.
    setTimeout(close, 150);
  });
}

/* --------------------------- Date calendar --------------------------- */

const DOW = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

// Registry of open calendars so we can close others / close on outside click.
const calendars = [];

function closeAllCalendars(except) {
  calendars.forEach((c) => {
    if (c !== except) c.close();
  });
}

/*
 * Attach a custom, in-popup calendar to a readonly text input.
 * `minISO()` returns the earliest selectable date (past dates are greyed out);
 * `getISO()`/`setISO(iso)` read/write the selection; `onPick()` runs after a pick.
 */
function makeCalendar(input, popEl, cfg) {
  let viewYear = 0;
  let viewMonth = 0;
  let open = false;

  function minDate() {
    return cfg.minISO() ? D.fromISODate(cfg.minISO()) : D.todayLocal();
  }

  function render() {
    const min = minDate();
    const selISO = cfg.getISO();
    popEl.innerHTML = "";

    const head = document.createElement("div");
    head.className = "cal-head";
    const prev = document.createElement("button");
    prev.type = "button";
    prev.className = "cal-nav";
    prev.textContent = "\u2039";
    const canPrev =
      viewYear > min.getFullYear() ||
      (viewYear === min.getFullYear() && viewMonth > min.getMonth());
    prev.disabled = !canPrev;
    prev.addEventListener("click", () => {
      if (viewMonth === 0) {
        viewMonth = 11;
        viewYear -= 1;
      } else {
        viewMonth -= 1;
      }
      render();
    });
    const title = document.createElement("div");
    title.className = "cal-title";
    title.textContent = MONTH_NAMES[viewMonth] + " " + viewYear;
    const next = document.createElement("button");
    next.type = "button";
    next.className = "cal-nav";
    next.textContent = "\u203a";
    next.addEventListener("click", () => {
      if (viewMonth === 11) {
        viewMonth = 0;
        viewYear += 1;
      } else {
        viewMonth += 1;
      }
      render();
    });
    head.appendChild(prev);
    head.appendChild(title);
    head.appendChild(next);
    popEl.appendChild(head);

    const grid = document.createElement("div");
    grid.className = "cal-grid";
    DOW.forEach((d) => {
      const c = document.createElement("div");
      c.className = "cal-dow";
      c.textContent = d;
      grid.appendChild(c);
    });

    const firstDow = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    for (let i = 0; i < firstDow; i += 1) {
      const empty = document.createElement("div");
      empty.className = "cal-day empty";
      grid.appendChild(empty);
    }
    for (let day = 1; day <= daysInMonth; day += 1) {
      const cell = document.createElement("div");
      cell.className = "cal-day";
      cell.textContent = String(day);
      const cellDate = new Date(viewYear, viewMonth, day);
      const disabled = D.daysBetween(min, cellDate) < 0;
      if (disabled) {
        cell.classList.add("disabled");
      } else {
        const iso = D.toISODate(cellDate);
        if (selISO === iso) cell.classList.add("selected");
        cell.addEventListener("click", () => {
          cfg.setISO(iso);
          close();
          cfg.onPick();
        });
      }
      grid.appendChild(cell);
    }
    popEl.appendChild(grid);
  }

  function snapView() {
    const selISO = cfg.getISO();
    const base = selISO ? D.fromISODate(selISO) : minDate();
    viewYear = base.getFullYear();
    viewMonth = base.getMonth();
  }

  function openCal() {
    closeAllCalendars(controller);
    snapView();
    render();
    popEl.classList.remove("hidden");
    open = true;
  }

  function close() {
    popEl.classList.add("hidden");
    open = false;
  }

  const controller = {
    close,
    refresh: () => {
      if (open) render();
    },
  };
  calendars.push(controller);

  input.addEventListener("click", (e) => {
    e.stopPropagation();
    if (open) close();
    else openCal();
  });
  popEl.addEventListener("click", (e) => e.stopPropagation());

  return controller;
}

function refreshDateInputs() {
  el.departDate.value = dates.depart ? D.formatDate(D.fromISODate(dates.depart)) : "";
  el.returnDate.value = dates.return ? D.formatDate(D.fromISODate(dates.return)) : "";
}

/* ------------------------------ Airline ------------------------------ */

// A stable signature of the inputs that determine which airlines fly the route.
function routeSignature() {
  return [
    selected.origin && selected.origin.code,
    selected.dest && selected.dest.code,
    el.tripType.value,
    dates.depart || "",
    isRoundTrip() ? dates.return || "" : "",
    Math.max(0, parseInt(el.dayOffset.value, 10) || 0),
    el.cabin.value,
  ].join("|");
}

function routeReadyForDiscovery() {
  if (!selected.origin || !selected.dest) return false;
  if (selected.origin.code === selected.dest.code) return false;
  if (!dates.depart) return false;
  if (isRoundTrip() && !dates.return) return false;
  return true;
}

function resetAirlineOptions() {
  el.airline.innerHTML = "";
  const any = document.createElement("option");
  any.value = "";
  any.textContent = "Any airline";
  el.airline.appendChild(any);
  el.airline.value = "";
  el.airline.disabled = true;
}

function setAirlineStatus(text, kind) {
  el.airlineStatus.innerHTML = "";
  if (kind === "loading") {
    const sp = document.createElement("span");
    sp.className = "spinner";
    el.airlineStatus.appendChild(sp);
  }
  el.airlineStatus.appendChild(document.createTextNode(text || ""));
  el.airlineStatus.className = "hint" + (kind === "err" ? " err" : kind === "ok" ? " ok" : "");
}

// Called whenever a field that affects the route/date changes.
function onRouteChanged() {
  const sig = routeSignature();
  if (sig !== airlineSig) {
    airlineSig = "";
    resetAirlineOptions();
  }
  el.findAirlines.disabled = !routeReadyForDiscovery();
  if (!airlineSig) {
    if (routeReadyForDiscovery()) {
      setAirlineStatus("Ready - click \u201cFind airlines\u201d to filter by carrier.");
    } else {
      setAirlineStatus("Pick route & dates, then find airlines that fly it.");
    }
  }
}

async function onFindAirlines() {
  if (!routeReadyForDiscovery()) return;
  const params = {
    origin: selected.origin.code,
    dest: selected.dest.code,
    tripType: isRoundTrip() ? "roundtrip" : "oneway",
    departDate: dates.depart,
    returnDate: isRoundTrip() ? dates.return : null,
    dayOffset: Math.max(0, parseInt(el.dayOffset.value, 10) || 0),
    cabin: el.cabin.value,
    currency: el.currency.value,
  };
  el.findAirlines.disabled = true;
  setAirlineStatus("Checking Google Flights (this can take a bit)\u2026", "loading");

  let res;
  try {
    res = await api.runtime.sendMessage({ type: "discoverAirlines", params });
  } catch (e) {
    res = { ok: false, reason: "message_failed" };
  }

  if (!res || !res.ok) {
    const why =
      res && res.reason === "blocked"
        ? "Google showed a robot check. Try again shortly, or save with Any airline."
        : "Couldn't detect airlines right now. You can still save with Any airline.";
    setAirlineStatus(why, "err");
    el.findAirlines.disabled = !routeReadyForDiscovery();
    return;
  }

  resetAirlineOptions();
  res.airlines.forEach((name) => {
    const o = document.createElement("option");
    o.value = name;
    o.textContent = name;
    el.airline.appendChild(o);
  });
  el.airline.disabled = res.airlines.length === 0;
  airlineSig = routeSignature();
  el.findAirlines.disabled = false;

  if (res.airlines.length) {
    setAirlineStatus(res.airlines.length + " airline(s) found across your dates.", "ok");
  } else {
    setAirlineStatus("No airlines detected. Save with Any airline to keep watching.", "err");
  }
}

/* ------------------------------ Dates ------------------------------ */

function onTripTypeChange() {
  el.returnField.classList.toggle("hidden", !isRoundTrip());
  onRouteChanged();
  validate();
}

// After the departure date changes, drop an invalid (earlier) return date.
function onDepartChange() {
  if (dates.depart && dates.return) {
    if (D.daysBetween(D.fromISODate(dates.depart), D.fromISODate(dates.return)) < 0) {
      dates.return = null;
    }
  }
  refreshDateInputs();
  returnCalendar.refresh();
  onRouteChanged();
  validate();
}

/* ------------------------------ Form ------------------------------ */

function readForm() {
  const stopsRaw = el.maxStops.value;
  return {
    origin: selected.origin ? selected.origin.code : "",
    originLabel: selected.origin ? selected.origin.label : "",
    dest: selected.dest ? selected.dest.code : "",
    destLabel: selected.dest ? selected.dest.label : "",
    tripType: isRoundTrip() ? "roundtrip" : "oneway",
    departDate: dates.depart || "",
    returnDate: isRoundTrip() ? dates.return || "" : "",
    dayOffset: Math.max(0, parseInt(el.dayOffset.value, 10) || 0),
    airline: el.airline.value || null,
    maxStops: stopsRaw === "" ? null : parseInt(stopsRaw, 10),
    cabin: el.cabin.value,
    maxPrice: Math.round(Number(el.maxPrice.value)),
    currency: el.currency.value,
  };
}

function formError(f) {
  if (!f.origin) return "Choose an origin city/airport from the list.";
  if (!f.dest) return "Choose a destination city/airport from the list.";
  if (f.origin === f.dest) return "Origin and destination must differ.";
  if (!f.departDate) return "Pick a departure date.";
  const today = D.todayLocal();
  if (D.daysBetween(today, D.fromISODate(f.departDate)) < 0) return "Departure date is in the past.";
  if (f.tripType === "roundtrip") {
    if (!f.returnDate) return "Pick a return date (or switch to one-way).";
    if (D.daysBetween(D.fromISODate(f.departDate), D.fromISODate(f.returnDate)) < 0) {
      return "Return date must be on or after departure.";
    }
  }
  if (!Number.isFinite(f.maxPrice) || f.maxPrice <= 0) return "Enter a target price.";
  return "";
}

function validate() {
  const f = readForm();
  const err = formError(f);
  const touched =
    el.origin.value || el.dest.value || dates.depart || el.maxPrice.value;
  el.formError.textContent = touched ? err : "";
  el.saveBtn.disabled = !!err;
  return !err;
}

async function onSave() {
  const f = readForm();
  if (formError(f)) {
    validate();
    return;
  }
  const watch = {
    id: Store.newId(),
    origin: f.origin,
    originLabel: f.originLabel,
    dest: f.dest,
    destLabel: f.destLabel,
    tripType: f.tripType,
    departDate: f.departDate,
    returnDate: f.tripType === "roundtrip" ? f.returnDate : null,
    dayOffset: f.dayOffset,
    airline: f.airline,
    maxStops: f.maxStops,
    cabin: f.cabin,
    maxPrice: f.maxPrice,
    currency: f.currency,
    createdAt: Date.now(),
    lastCheckedAt: null,
    lastSeenPrice: null,
    lastSeenDate: null,
    firedAt: null,
  };
  await Store.upsert(watch);
  try {
    await api.runtime.sendMessage({ type: "reschedule" });
  } catch (e) {
    /* background rebuilds its alarm on startup too */
  }
  el.maxPrice.value = "";
  validate();
  await renderWatches();
}

/* ------------------------------ Watches list ------------------------------ */

function tripLabel(w) {
  const parts = [];
  const dep = D.formatShort(D.fromISODate(w.departDate));
  if (w.tripType === "roundtrip" && w.returnDate) {
    parts.push(dep + " - " + D.formatShort(D.fromISODate(w.returnDate)));
  } else {
    parts.push(dep + " (one-way)");
  }
  if (w.dayOffset > 0) parts.push("+/-" + w.dayOffset + "d");
  if (w.airline) parts.push(w.airline);
  parts.push(F.stopsLabel(w.maxStops));
  parts.push(F.cabinLabel(w.cabin));
  return parts.join(" \u2022 ");
}

function routeLabelFor(w) {
  const o = w.originLabel || w.origin;
  const d = w.destLabel || w.dest;
  return o + " \u2192 " + d;
}

function statusBadge(w) {
  const badge = document.createElement("span");
  if (w.firedAt) {
    badge.className = "badge fired";
    badge.textContent = "Notified " + new Date(w.firedAt).toLocaleDateString();
  } else if (w.lastSeenPrice != null) {
    badge.className = "badge";
    badge.textContent = "last seen " + w.currency + " " + w.lastSeenPrice;
  } else {
    badge.className = "badge";
    badge.textContent = "watching";
  }
  return badge;
}

async function renderWatches() {
  const list = await Store.getAll();
  el.watchesList.innerHTML = "";
  el.watchesEmpty.classList.toggle("hidden", list.length > 0);
  list
    .slice()
    .sort((a, b) => b.createdAt - a.createdAt)
    .forEach((w) => {
      const li = document.createElement("li");
      li.className = "watch-item";

      const body = document.createElement("div");
      body.className = "watch-body";

      const route = document.createElement("div");
      route.className = "watch-route";
      route.textContent = routeLabelFor(w) + "  \u2264 " + w.currency + " " + w.maxPrice;

      const detail = document.createElement("div");
      detail.className = "watch-detail";
      detail.textContent = tripLabel(w);

      body.appendChild(route);
      body.appendChild(detail);
      body.appendChild(statusBadge(w));
      li.appendChild(body);

      const actions = document.createElement("div");
      actions.className = "watch-actions";

      if (w.firedAt) {
        const rearm = document.createElement("button");
        rearm.className = "mini-btn rearm";
        rearm.type = "button";
        rearm.textContent = "Re-arm";
        rearm.addEventListener("click", async () => {
          await Store.update(w.id, { firedAt: null });
          try {
            await api.runtime.sendMessage({ type: "reschedule" });
          } catch (e) {}
          await renderWatches();
        });
        actions.appendChild(rearm);
      }

      const rm = document.createElement("button");
      rm.className = "mini-btn danger";
      rm.type = "button";
      rm.textContent = "Remove";
      rm.addEventListener("click", async () => {
        await Store.remove(w.id);
        await renderWatches();
      });
      actions.appendChild(rm);

      li.appendChild(actions);
      el.watchesList.appendChild(li);
    });
}

async function renderPushStatus() {
  try {
    const s = await globalThis.Settings.getSettings();
    el.pushStatus.textContent = s.ntfyEnabled && s.ntfyTopic ? "Phone push: on" : "Phone push: off";
  } catch (e) {
    el.pushStatus.textContent = "";
  }
}

/* ----------------------------- Wire up ----------------------------- */

makeAutocomplete(el.origin, el.originList, "origin");
makeAutocomplete(el.dest, el.destList, "dest");

makeCalendar(el.departDate, el.departCal, {
  minISO: () => D.toISODate(D.todayLocal()),
  getISO: () => dates.depart,
  setISO: (iso) => {
    dates.depart = iso;
    refreshDateInputs();
  },
  onPick: onDepartChange,
});

const returnCalendar = makeCalendar(el.returnDate, el.returnCal, {
  // Return can't be before departure (or today if no departure yet).
  minISO: () => dates.depart || D.toISODate(D.todayLocal()),
  getISO: () => dates.return,
  setISO: (iso) => {
    dates.return = iso;
    refreshDateInputs();
  },
  onPick: () => {
    onRouteChanged();
    validate();
  },
});

// Close any open calendar / autocomplete when clicking elsewhere.
document.addEventListener("click", () => closeAllCalendars(null));

el.tripType.addEventListener("change", onTripTypeChange);
el.dayOffset.addEventListener("input", () => {
  onRouteChanged();
  validate();
});
el.cabin.addEventListener("change", () => {
  onRouteChanged();
  validate();
});
el.findAirlines.addEventListener("click", onFindAirlines);
[el.maxStops, el.maxPrice, el.currency, el.airline].forEach((node) => {
  node.addEventListener("input", validate);
  node.addEventListener("change", validate);
});
el.saveBtn.addEventListener("click", onSave);
el.openOptions.addEventListener("click", () => {
  if (api.runtime.openOptionsPage) api.runtime.openOptionsPage();
});

async function init() {
  refreshDateInputs();
  resetAirlineOptions();
  onTripTypeChange();
  onRouteChanged();
  await renderWatches();
  await renderPushStatus();
  validate();
}

init();
