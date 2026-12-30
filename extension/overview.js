import "./model.js";

const { service, titleCount, workspace, accountKey, settings, aggregate } = globalThis.MensagensModel;
const scripts = ["model.js", "gmail.js", "content.js"];
const patterns = chrome.runtime.getManifest().host_permissions;
const local = chrome.storage.local;
const restrictedStorage = local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
let monitored;

export function beforeDeadline(promise, ms, fallback) {
  let timer;
  return Promise.race([
    promise.catch(() => fallback),
    new Promise((resolve) => { timer = setTimeout(() => resolve(fallback), ms); }),
  ]).finally(() => clearTimeout(timer));
}

export function send(tabId, message) {
  return chrome.tabs.sendMessage(tabId, message, { frameId: 0 });
}

async function readTab(tab, inject) {
  if (tab.discarded || tab.frozen || tab.pendingUrl) return null;
  const request = () => send(tab.id, { type: "snapshot" });
  let snapshot = await beforeDeadline(request(), 650, null);
  if (!snapshot && inject && tab.status === "complete") {
    const current = await chrome.tabs.get(tab.id).catch(() => null);
    if (!current || current.url !== tab.url || current.pendingUrl || current.discarded || current.frozen) return null;
    const injected = await beforeDeadline(chrome.scripting.executeScript({
      target: { tabId: tab.id }, files: scripts,
    }), 900, null);
    if (injected) snapshot = await beforeDeadline(request(), 650, null);
  }
  return snapshot?.url === tab.url ? snapshot : null;
}

export async function preferences() {
  await restrictedStorage;
  return settings((await local.get("filters")).filters);
}

export async function saveFilters(filters) {
  await restrictedStorage;
  await local.set({ filters: settings(filters) });
}

export async function readOverview(windowId, inject = false) {
  const prefs = await preferences();
  const tabs = (await chrome.tabs.query({ url: patterns })).filter((tab) => service(tab.url));
  monitored = new Set(tabs.map((tab) => tab.id));
  tabs.sort((a, b) => Number(b.windowId === windowId) - Number(a.windowId === windowId)
    || Number(b.active) - Number(a.active) || a.id - b.id);
  const entries = await Promise.all(tabs.map(async (tab) => {
    const kind = service(tab.url);
    const snapshot = await readTab(tab, inject);
    const identity = snapshot?.identity ?? (kind !== "gmail" ? workspace(tab.url) ?? null : null);
    const count = snapshot ? snapshot.count
      : (kind === "slack" && !tab.pendingUrl && !tab.discarded && !tab.frozen
        ? titleCount(kind, tab.title) : null);
    return {
      kind, identity, count, activity: snapshot?.activity, url: tab.url, tabId: tab.id, windowId: tab.windowId,
      key: kind === "gmail" && identity ? await accountKey(identity) : null,
      token: snapshot?.token, route: snapshot?.route, rows: snapshot?.rows ?? [],
    };
  }));
  const state = aggregate(entries, prefs);
  for (const item of state.items) {
    item.tabs = item.tabs.map(({ identity, tabId, windowId, token, url }) =>
      ({ identity, tabId, windowId, token, url }));
  }
  return { ...state, prefs };
}

export function watchTabs(refresh) {
  chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.id === chrome.runtime.id && sender.frameId === 0 && sender.tab
        && service(sender.url) && message.type === "changed") refresh();
  });
  chrome.tabs.onUpdated.addListener((id, change, tab) => {
    // A cross-site navigation can hide the new URL from this extension.
    const known = service(tab.url) || monitored?.has(id);
    const relevant = ["title", "status", "discarded", "frozen"].some((key) => key in change);
    if (change.url || (!monitored && change.status) || (known && relevant)) refresh();
  });
  for (const event of [
    chrome.tabs.onRemoved, chrome.tabs.onReplaced, chrome.tabs.onAttached, chrome.tabs.onDetached,
  ]) event.addListener(() => refresh());
}
