import { beforeDeadline, preferences, readOverview, saveFilters, send, watchTabs } from "./overview.js";

const { service, accountKey, categoryAllowed } = globalThis.MensagensModel;
const popup = chrome.runtime.getURL("popup.html");

let refreshQueued = false;
let dirty = false;
let bootstrap = false;
function invalidate(inject = false) {
  dirty = true;
  bootstrap ||= inject;
  if (refreshQueued) return;
  refreshQueued = true;
  queueMicrotask(async () => {
    try {
      while (dirty) {
        dirty = false;
        const injectNow = bootstrap;
        bootstrap = false;
        const state = await readOverview(undefined, injectNow);
        if (dirty) continue;
        const text = state.total > 999 ? "999+" : state.total ? String(state.total)
          : state.items.some((item) => item.activity) ? "•" : "";
        const summary = state.hasCount ? `${state.total} unread${state.partial ? " · partial total" : ""}`
          : state.partial ? "Unread count unavailable" : "No unread counts to show";
        await Promise.all([
          chrome.action.setBadgeBackgroundColor({ color: "#b42318" }),
          chrome.action.setBadgeText({ text }),
          chrome.action.setTitle({ title: `Yoshida Courier: ${summary}` }),
        ]);
      }
    } catch {
      await Promise.allSettled([
        chrome.action.setBadgeText({ text: "" }),
        chrome.action.setTitle({ title: "Yoshida Courier: Could not read open tabs" }),
      ]);
    } finally {
      refreshQueued = false;
      if (dirty) invalidate();
    }
  });
}

async function matchingTab(target) {
  const tab = await chrome.tabs.get(target.tabId).catch(() => null);
  return tab && !tab.pendingUrl && service(tab.url) && tab.url === target.url ? tab : null;
}

async function focus(target) {
  const tab = await matchingTab(target);
  if (!tab) return { status: "stale" };
  if (target.token && !await beforeDeadline(send(tab.id, { type: "verify", target }), 650, false)) {
    return { status: "stale" };
  }
  if ((await matchingTab(target))?.windowId !== tab.windowId) return { status: "stale" };
  const active = await chrome.tabs.update(tab.id, { active: true });
  if (!active || active.url !== target.url || active.windowId !== tab.windowId) return { status: "stale" };
  await chrome.windows.update(tab.windowId, { focused: true });
  return { status: "focused" };
}

async function conversation(target) {
  if (!target.token || !target.identity || !target.ids?.length || service(target.url) !== "gmail"
      || !["open", "read"].includes(target.action)) return { status: "stale" };
  const tab = await matchingTab(target);
  if (!tab || tab.discarded || tab.frozen) return { status: "stale" };
  const prefs = await preferences();
  if (!categoryAllowed(target.category, prefs.categories)
      || prefs.excluded.includes(await accountKey(target.identity))) return { status: "stale" };
  if (target.action === "open") {
    const result = await focus(target);
    if (result.status !== "focused") return result;
  }
  if (!await matchingTab(target)) return { status: "stale" };
  const result = await beforeDeadline(send(tab.id, {
    type: "conversation", target: { ...target, expires: Date.now() + 900 },
  }), 3400, { status: "unconfirmed" });
  invalidate();
  return result;
}

async function handle(message) {
  const { type } = message;
  if (type === "filters") {
    await saveFilters(message.filters);
    invalidate();
    return { status: "saved" };
  }
  if (type === "focus") return focus(message.target);
  if (type === "conversation") return conversation(message.target);
  return { status: "unavailable" };
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.url !== popup) return;
  void handle(message).then(respond, () => respond({ status: "unavailable" }));
  return true;
});

chrome.runtime.onInstalled.addListener(() => invalidate(true));
chrome.runtime.onStartup.addListener(() => invalidate(true));
watchTabs(invalidate);
