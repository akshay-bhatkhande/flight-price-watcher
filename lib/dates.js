/*
 * Shared date helpers for the Flight Price Watcher extension.
 * Loaded as a classic script in both the popup and the background context,
 * so everything is attached to globalThis.DateLib.
 *
 * All dates are handled as "local midnight" Date objects so comparisons are
 * date-only (time-of-day and timezone drift are intentionally ignored).
 */
(function (root) {
  function atMidnight(d) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }

  function todayLocal(now) {
    return atMidnight(now ? new Date(now) : new Date());
  }

  function addDays(date, n) {
    const d = atMidnight(date);
    d.setDate(d.getDate() + n);
    return d;
  }

  function dateOnlyEqual(a, b) {
    return (
      a.getFullYear() === b.getFullYear() &&
      a.getMonth() === b.getMonth() &&
      a.getDate() === b.getDate()
    );
  }

  // Whole-day difference b - a (positive if b is later).
  function daysBetween(a, b) {
    const ms = atMidnight(b).getTime() - atMidnight(a).getTime();
    return Math.round(ms / 86400000);
  }

  function toISODate(date) {
    const d = atMidnight(date);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function fromISODate(s) {
    if (!s) return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s).trim());
    if (!m) return null;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }

  function formatDate(date) {
    return atMidnight(date).toLocaleDateString(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  }

  // Short label without the year, e.g. "Sat, Aug 15" - handy for notifications.
  function formatShort(date) {
    return atMidnight(date).toLocaleDateString(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
    });
  }

  root.DateLib = {
    atMidnight,
    todayLocal,
    addDays,
    dateOnlyEqual,
    daysBetween,
    toISODate,
    fromISODate,
    formatDate,
    formatShort,
  };
})(typeof globalThis !== "undefined" ? globalThis : self);
