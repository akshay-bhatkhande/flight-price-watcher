/*
 * ntfy.sh push helper, shared by the options page (test button) and the
 * background service (real alerts). Exposes globalThis.Push.
 *
 * ntfy is a simple HTTP pub/sub: POST a message body to <server>/<topic> and
 * anyone subscribed to that topic (e.g. the ntfy phone app) gets a push.
 * Metadata (title, click URL, tags) travels in headers.
 *
 * No secret is required: the "topic" is just a name you pick and subscribe to
 * on your phone, so it is user-provided config, never committed to the repo.
 */
(function (root) {
  function normalizeServer(server) {
    return String(server || "https://ntfy.sh").trim().replace(/\/+$/, "");
  }

  function topicUrl(server, topic) {
    return normalizeServer(server) + "/" + encodeURIComponent(String(topic || "").trim());
  }

  // Header values must be latin-1; titles can contain emoji/unicode.
  function asciiHeader(s) {
    return String(s).replace(/[^\x20-\x7E]/g, "").trim();
  }

  async function send(settings, { title, message, clickUrl, tags }) {
    const topic = (settings.ntfyTopic || "").trim();
    if (!settings.ntfyEnabled || !topic) return { ok: false, reason: "disabled_or_no_topic" };
    const headers = {};
    if (title) headers["Title"] = asciiHeader(title).slice(0, 120);
    if (clickUrl) headers["Click"] = clickUrl;
    if (tags) headers["Tags"] = tags;
    try {
      const res = await fetch(topicUrl(settings.ntfyServer, topic), {
        method: "POST",
        headers,
        body: message || "",
      });
      if (!res.ok) return { ok: false, reason: "http_" + res.status };
      return { ok: true };
    } catch (e) {
      return { ok: false, reason: "network", detail: String(e && e.message ? e.message : e) };
    }
  }

  root.Push = { send, normalizeServer, topicUrl };
})(typeof globalThis !== "undefined" ? globalThis : self);
