(() => {
  "use strict";

  const categories = {
    primary: "Primary", social: "Social", promotions: "Promotions",
    updates: "Updates", forums: "Forums",
  };

  function service(url) {
    try {
      const { origin, pathname } = new URL(url);
      if (origin === "https://mail.google.com" && /^\/(?:mail(?:\/|$)|a\/)/.test(pathname)) return "gmail";
      if (origin === "https://app.slack.com" && pathname.startsWith("/client/")) return "slack";
      if (origin === "https://mail.proton.me") return "proton";
    } catch {
      // Tabs without host access do not expose a URL.
    }
    return null;
  }

  function number(text) {
    const trimmed = text?.trim() ?? "";
    if (!/^(?:\d+|\d{1,3}(?:[.,\u00a0\u202f ]\d{3})+)$/.test(trimmed)) return null;
    const value = Number(trimmed.replace(/\D/g, ""));
    return Number.isSafeInteger(value) ? value : null;
  }

  const inbox = "(?:Inbox|Caixa de entrada)";
  const unread = "(?:unread(?: (?:messages?|notifications?))?|(?:mensagens? )?n[aã]o lid[ao]s?)";
  const digits = "[\\d.,\\u00a0\\u202f ]+";
  const titleSeparator = /\s+[|·•–—-]\s+/;
  const emailPattern = /[\w.!#$%&'*+/=?^`{|}~-]+@(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z]{2,}/gi;
  const inboxCounts = [
    new RegExp(`^${inbox}\\s*\\((${digits})(?:\\s+${unread})?\\)$`, "i"),
    new RegExp(`^${inbox}(?:\\s*[:,]\\s*|\\s+)(${digits})(?:\\s+${unread})?$`, "i"),
    new RegExp(`^(?:${inbox}[,:]\\s*)?${unread}\\s*:\\s*(${digits})$`, "i"),
  ];

  function inboxCount(label = "") {
    return number(inboxCounts.map((pattern) => label.trim().match(pattern)?.[1]).find(Boolean));
  }

  function exactCount(values) {
    const explicit = new Set(values.filter((value) => value !== null));
    return explicit.size === 1 ? [...explicit][0] : null;
  }

  function email(value) {
    const normalized = value?.trim().toLowerCase();
    return normalized && normalized.match(emailPattern)?.[0] === normalized ? normalized : null;
  }

  function gmailTitle(title) {
    const [label, account, brand, ...organization] = title.trim().split(titleSeparator);
    if (brand === undefined && /^Gmail$/i.test(account ?? "")) return { label, identity: null };
    const identity = email(account);
    if (!identity || !brand) return null;
    const singleBrand = !organization.length && /^(?:Gmail|(?:.+\s)?Mail|Correio(?:\s.+)?)$/i.test(brand);
    // A Portuguese Workspace brand can continue after a delimiter, but cannot supply the account field.
    const localizedBrand = /^E-?mail\s+\S/i.test(brand)
      && organization.every((segment) => segment.trim() && !email(segment));
    return singleBrand || localizedBrand ? { label, identity } : null;
  }

  function titleCount(kind, title = "") {
    const trimmed = title.trim();
    if (kind === "gmail") return inboxCount(gmailTitle(trimmed)?.label ?? trimmed);
    const parts = trimmed.split(titleSeparator);
    const first = parts[0];
    if (kind === "slack") {
      // Bare numbers in a channel or workspace name are not notification counts.
      if (/^Slack$/i.test(first) || /^Slack$/i.test(parts.at(-1))) {
        const items = parts.slice(1).find((part) => /^\d+ (?:new items?|novo item|novos itens)$/i.test(part));
        if (items) return number(items.split(" ")[0]);
      }
      const prefix = first.match(new RegExp(`^\\((${digits})(?:\\s+${unread})?\\)\\s+(\\S.*)$`, "i"));
      if (prefix && (/^Slack$/i.test(prefix[2]) || (parts.length >= 2 && /^Slack$/i.test(parts.at(-1))))) {
        return number(prefix[1]);
      }
      return number(parts.at(-1).match(new RegExp(`^Slack\\s+\\((${digits})\\)$`, "i"))?.[1]);
    }
    if (kind !== "proton" || (parts.length > 1 && !/^Proton(?: Mail)?$/i.test(parts.at(-1)))) return null;
    const leading = first.match(new RegExp(`^\\((${digits})\\)\\s+${inbox}$`, "i"));
    return leading ? number(leading[1]) : inboxCount(first);
  }

  function workspace(url) {
    const path = new URL(url).pathname;
    if (service(url) === "slack") return path.match(/^\/client\/([TE][A-Z0-9]+)(?:\/|$)/)?.[1];
    if (service(url) === "proton") return path.match(/^\/u\/(\d+)(?:\/|$)/)?.[1];
    return null;
  }

  async function accountKey(account) {
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(account));
    return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  function settings(value) {
    return {
      excluded: [...new Set(Array.isArray(value?.excluded) ? value.excluded.filter(
        (key) => typeof key === "string" && /^[a-f0-9]{64}$/.test(key),
      ) : [])],
      categories: [...new Set(Array.isArray(value?.categories) ? value.categories.filter(
        (name) => Object.hasOwn(categories, name),
      ) : Object.keys(categories))],
    };
  }

  function categoryAllowed(category, selected) {
    return category ? selected.includes(category) : selected.length === Object.keys(categories).length;
  }

  function aggregate(entries, prefs) {
    const groups = new Map();
    for (const entry of entries) {
      const { kind, identity, key } = entry;
      const id = `${kind}:${identity ?? ""}`;
      if (!groups.has(id)) groups.set(id, {
        id, kind, identity, key, included: kind !== "gmail" || (!!key && !prefs.excluded.includes(key)),
        count: null, tabs: [], rows: [],
      });
      groups.get(id).tabs.push(entry);
    }
    for (const group of groups.values()) {
      // An anonymous tab may be another view of an already counted account.
      const counts = group.identity ? group.tabs.map(({ count }) => count).filter(Number.isSafeInteger) : [];
      group.count = counts.length ? Math.max(...counts) : null;
      group.activity = group.tabs.some((tab) => tab.activity);
      if (group.activity && group.count === 0) group.count = null;
      const seen = new Set();
      for (const tab of group.tabs) {
        for (const row of tab.rows ?? []) {
          if (!group.included || !categoryAllowed(row.category, prefs.categories)
              || row.ids.some((id) => seen.has(id))) continue;
          row.ids.forEach((id) => seen.add(id));
          group.rows.push({ ...row, tabId: tab.tabId, token: tab.token, route: tab.route });
        }
      }
    }
    const items = [...groups.values()];
    const included = items.filter((group) => group.included);
    const total = included.reduce((sum, group) => sum + (group.count ?? 0), 0);
    return {
      items, total, hasCount: included.some((group) => group.count !== null),
      partial: items.some((group) => (group.included || !group.identity) && group.count === null),
    };
  }

  globalThis.MensagensModel = {
    categories, service, number, inboxCount, exactCount, email, emailPattern, gmailTitle, titleCount, workspace,
    accountKey, settings, categoryAllowed, aggregate,
  };
})();
