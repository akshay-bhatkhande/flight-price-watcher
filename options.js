"use strict";

const api = globalThis.browser || globalThis.chrome;
const Settings = globalThis.Settings;
const Push = globalThis.Push;

const els = {
  enabled: document.getElementById("enabled"),
  server: document.getElementById("server"),
  topic: document.getElementById("topic"),
  save: document.getElementById("save-btn"),
  test: document.getElementById("test-btn"),
  msg: document.getElementById("msg"),
};

function setMsg(text, kind) {
  els.msg.textContent = text || "";
  els.msg.className = "msg" + (kind ? " " + kind : "");
}

function readForm() {
  return {
    ntfyEnabled: els.enabled.checked,
    ntfyServer: (els.server.value || "https://ntfy.sh").trim(),
    ntfyTopic: (els.topic.value || "").trim(),
  };
}

// ntfy.sh is granted in the manifest; any other server needs an on-demand
// host-permission grant (must happen inside a user gesture).
async function ensureServerPermission(server) {
  let origin;
  try {
    origin = new URL(Push.normalizeServer(server)).origin + "/*";
  } catch (e) {
    return false;
  }
  if (/^https:\/\/ntfy\.sh/i.test(origin)) return true;
  try {
    const has = await api.permissions.contains({ origins: [origin] });
    if (has) return true;
    return await api.permissions.request({ origins: [origin] });
  } catch (e) {
    return false;
  }
}

async function onSave() {
  const form = readForm();
  if (form.ntfyEnabled && !form.ntfyTopic) {
    setMsg("Enter a topic to enable phone push.", "err");
    return;
  }
  if (form.ntfyEnabled) {
    const granted = await ensureServerPermission(form.ntfyServer);
    if (!granted) {
      setMsg("Permission for that server was denied.", "err");
      return;
    }
  }
  await Settings.saveSettings(form);
  setMsg("Saved.", "ok");
}

async function onTest() {
  const form = readForm();
  if (!form.ntfyTopic) {
    setMsg("Enter a topic first.", "err");
    return;
  }
  const granted = await ensureServerPermission(form.ntfyServer);
  if (!granted) {
    setMsg("Permission for that server was denied.", "err");
    return;
  }
  await Settings.saveSettings(form);
  setMsg("Sending test push...", "");
  const res = await Push.send(
    { ...form, ntfyEnabled: true },
    {
      title: "Flight Price Watcher",
      message: "Test push - if you see this on your phone, you're all set.",
      tags: "airplane",
    }
  );
  if (res.ok) {
    setMsg("Test push sent. Check your ntfy app.", "ok");
  } else {
    setMsg("Could not send (" + res.reason + "). Check the topic/server and that ntfy is subscribed.", "err");
  }
}

async function init() {
  const s = await Settings.getSettings();
  els.enabled.checked = !!s.ntfyEnabled;
  els.server.value = s.ntfyServer || "https://ntfy.sh";
  els.topic.value = s.ntfyTopic || "";
}

els.save.addEventListener("click", onSave);
els.test.addEventListener("click", onTest);
init();
