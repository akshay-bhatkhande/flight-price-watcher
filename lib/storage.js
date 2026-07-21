/*
 * Shared storage helper (browser.storage.local) for flight watches.
 * Loaded as a classic script in the popup, options page, and background;
 * exposes globalThis.WatchStore and globalThis.Settings.
 */
(function (root) {
  const api = root.browser || root.chrome;
  const KEY = "watches";

  async function getAll() {
    const res = await api.storage.local.get(KEY);
    const list = res && res[KEY];
    return Array.isArray(list) ? list : [];
  }

  async function setAll(list) {
    await api.storage.local.set({ [KEY]: list });
    return list;
  }

  async function upsert(watch) {
    const list = await getAll();
    const idx = list.findIndex((w) => w.id === watch.id);
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...watch };
    } else {
      list.push(watch);
    }
    return setAll(list);
  }

  async function update(id, patch) {
    const list = await getAll();
    const idx = list.findIndex((w) => w.id === id);
    if (idx < 0) return list;
    list[idx] = { ...list[idx], ...patch };
    return setAll(list);
  }

  async function remove(id) {
    const list = await getAll();
    return setAll(list.filter((w) => w.id !== id));
  }

  function newId() {
    return "fw_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
  }

  const SETTINGS_KEY = "settings";
  const DEFAULT_SETTINGS = {
    ntfyEnabled: false,
    ntfyServer: "https://ntfy.sh",
    ntfyTopic: "",
  };

  async function getSettings() {
    const res = await api.storage.local.get(SETTINGS_KEY);
    return { ...DEFAULT_SETTINGS, ...(res && res[SETTINGS_KEY]) };
  }

  async function saveSettings(patch) {
    const next = { ...(await getSettings()), ...patch };
    await api.storage.local.set({ [SETTINGS_KEY]: next });
    return next;
  }

  root.WatchStore = { getAll, setAll, upsert, update, remove, newId };
  root.Settings = { getSettings, saveSettings, DEFAULT_SETTINGS };
})(typeof globalThis !== "undefined" ? globalThis : self);
