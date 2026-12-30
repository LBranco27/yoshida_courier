import { readOverview, watchTabs } from "./overview.js";

(() => {
  const { categories } = globalThis.MensagensModel;
  const labels = { gmail: "Gmail", slack: "Slack", proton: "Proton Mail" };
  const statusTexts = {
    observed: "Confirmed in Gmail.",
    stale: "The tab or conversation changed. Check the refreshed list and try again.",
    unavailable: "That action is not available in this tab right now.",
    unconfirmed: "Gmail did not confirm the action. Check the tab before trying again.",
  };
  const $ = (id) => document.getElementById(id);
  const main = document.querySelector("main");
  let windowId;
  let fingerprint;
  let refreshing = false;
  let again = false;
  let busy = false;

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function action(label, handler, id, className) {
    const node = element("button", label, className);
    node.type = "button";
    node.dataset.control = id;
    node.addEventListener("click", handler);
    return node;
  }

  function say(text) {
    $("status").textContent = text ?? "";
    $("status").hidden = !text;
  }

  async function perform(message) {
    if (busy) return;
    busy = true;
    say("Working…");
    try {
      const { status } = await chrome.runtime.sendMessage(message);
      say(statusTexts[status]);
    } catch {
      say(message.type === "conversation" ? statusTexts.unconfirmed : statusTexts.unavailable);
    } finally {
      busy = false;
      if (message.type === "filters") fingerprint = undefined;
      void refresh();
    }
  }

  function serviceCard(item) {
    const unread = item.included && (item.count > 0 || item.activity);
    const card = element("article", undefined, unread ? "card unread" : "card");
    const name = item.kind === "gmail" ? item.identity || "Unidentified account"
      : item.kind === "slack" ? item.identity ? `Workspace ${item.identity}` : "Unidentified workspace"
        : item.identity ? `Mailbox ${Number(item.identity) + 1}` : "Unidentified mailbox";
    const header = element("div", undefined, "card-head");
    const title = element("div");
    const unit = item.kind === "slack" ? (item.count === 1 ? "notification" : "notifications") : "unread";
    const count = !item.included ? item.identity ? "Excluded" : "Not counted"
      : item.activity && item.count === null ? "Unread activity"
      : item.count === null ? "Count unavailable"
        : item.count > 0 ? `${item.count.toLocaleString("en-US")} ${unit}` : "";
    const heading = element("h3", name);
    if (item.kind === "gmail" && item.identity) {
      const at = name.indexOf("@");
      heading.replaceChildren(name.slice(0, at + 1), element("wbr"), name.slice(at + 1));
      heading.title = name;
    }
    title.append(heading);
    if (count) title.append(element("span", count, unread ? "counted" : "muted"));
    const controls = element("div", undefined, "actions");
    for (const [index, tab] of item.tabs.entries()) {
      const go = action(item.tabs.length > 1 ? `Tab ${index + 1}` : "Go to tab",
        () => perform({ type: "focus", target: tab }), `tab-${tab.tabId}`);
      go.setAttribute("aria-label", `Go to tab ${index + 1}: ${labels[item.kind]}, ${name}`);
      controls.append(go);
    }
    header.append(title, controls);
    card.append(header);
    if (!item.identity) heading.title = "Open or reload this tab to identify it.";
    if (item.kind !== "gmail" || !item.included || !item.rows.length) return card;
    const rows = element("ul", undefined, "rows");
    for (const row of item.rows) {
      const tab = item.tabs.find(({ tabId }) => tabId === row.tabId);
      const target = { ...tab, ...row };
      const entry = element("li", undefined, "row");
      const id = `${row.tabId}-${row.ids[0]}`;
      const subject = row.subject || "(no subject)";
      const open = action(undefined, () => perform({
        type: "conversation", target: { ...target, action: "open" },
      }), `open-${id}`, "thread");
      open.setAttribute("aria-label", `Open conversation: ${row.sender}, ${subject}`);
      open.title = `Open conversation: ${subject}`;
      open.append(element("strong", row.sender), element("span", subject));
      const read = action("Mark read", () => perform({
        type: "conversation", target: { ...target, action: "read" },
      }), `read-${id}`, "secondary");
      read.disabled = !row.canRead;
      read.title = row.canRead ? "Use Gmail’s mark-as-read control"
        : "Gmail did not expose this control. Use the tab instead.";
      read.setAttribute("aria-label", `Mark conversation as read: ${subject}`);
      entry.append(open, read);
      rows.append(entry);
    }
    card.append(rows);
    return card;
  }

  function checkbox(label, checked, id, change) {
    const wrapper = element("label");
    const input = element("input");
    input.type = "checkbox";
    input.checked = checked;
    input.dataset.control = id;
    input.addEventListener("change", () => change(input.checked));
    wrapper.append(input, element("span", label));
    return wrapper;
  }

  function render(state) {
    const focusId = document.activeElement?.dataset.control;
    $("total").hidden = !state.hasCount;
    $("total").textContent = state.hasCount ? state.total.toLocaleString("en-US") : "";
    $("total").classList.toggle("large-count", state.total > 999);
    $("total-label").textContent = state.hasCount ? "unread" : state.partial ? "Unread count unavailable"
      : state.items.length ? "No included counts" : "No supported tabs open";
    if (state.hasCount && state.partial) $("total-label").append(element("small", " partial total"));

    const sections = Object.entries(labels).flatMap(([kind, label]) => {
      const items = state.items.filter((item) => item.kind === kind);
      return items.length ? [element("h2", label, "service-label"), ...items.map(serviceCard)] : [];
    });
    $("services").replaceChildren(...(sections.length ? sections : [
      element("p", "Open Gmail, Slack, or Proton Mail to start.", "empty"),
    ]));
    $("services").setAttribute("aria-busy", "false");

    const accounts = element("fieldset");
    accounts.append(element("legend", "Accounts to include"));
    for (const { identity, key } of state.items.filter((item) => item.key)) {
      accounts.append(checkbox(identity, !state.prefs.excluded.includes(key), `account-${key}`, (checked) => {
        const excluded = state.prefs.excluded.filter((value) => value !== key);
        if (!checked) excluded.push(key);
        void perform({ type: "filters", filters: { ...state.prefs, excluded } });
      }));
    }
    const unidentified = state.items.find((item) => item.kind === "gmail" && !item.identity)?.tabs.length;
    if (unidentified) accounts.append(element("p",
      `${unidentified} unidentified Gmail ${unidentified === 1 ? "tab" : "tabs"}. Open or reload to enable filtering.`,
      "hint"));
    else if (accounts.children.length === 1) accounts.append(element("p", "No Gmail accounts detected.", "hint"));
    const filtered = element("fieldset");
    filtered.append(element("legend", "Conversation categories"));
    filtered.append(element("p", "These change the list, not the Inbox count.", "hint"));
    for (const [id, label] of Object.entries(categories)) {
      filtered.append(checkbox(label, state.prefs.categories.includes(id), `category-${id}`, (checked) => {
        const selected = state.prefs.categories.filter((value) => value !== id);
        if (checked) selected.push(id);
        void perform({ type: "filters", filters: { ...state.prefs, categories: selected } });
      }));
    }
    $("filters").replaceChildren(accounts, filtered);
    if (focusId) [...document.querySelectorAll("[data-control]")].find(
      (node) => node.dataset.control === focusId,
    )?.focus({ preventScroll: true });
  }

  function setLoadError(failed) {
    $("load-error").hidden = !failed;
    main.hidden = failed;
    $("settings-toggle").disabled = failed;
    if (failed) {
      $("total").hidden = true;
      $("total-label").textContent = "Unread count unavailable";
      fingerprint = undefined;
    }
  }

  async function refresh() {
    again = true;
    if (refreshing) return;
    refreshing = true;
    try {
      while (again) {
        again = false;
        windowId ??= (await chrome.windows.getCurrent()).id;
        const state = await readOverview(windowId, true);
        const next = JSON.stringify(state);
        if (next !== fingerprint) {
          render(state);
          setLoadError(false);
        }
        fingerprint = next;
      }
    } catch {
      setLoadError(true);
    } finally {
      refreshing = false;
    }
  }

  $("retry").addEventListener("click", refresh);
  $("settings-toggle").addEventListener("click", ({ currentTarget: button }) => {
    const opening = $("settings").hidden;
    if (!busy) say();
    $("settings").hidden = !opening;
    $("services").hidden = opening;
    button.setAttribute("aria-expanded", String(opening));
    button.title = opening ? "Close settings" : "Settings";
    button.setAttribute("aria-label", button.title);
    main.scrollTop = 0;
  });
  watchTabs(refresh);
  void refresh();
})();
