(() => {
  "use strict";

  const { categories, number, inboxCount, exactCount, email, emailPattern, gmailTitle, titleCount }
    = globalThis.MensagensModel;
  const rowSelector = "tr.zA";
  const idSelector = "[data-thread-id], [data-legacy-thread-id]";
  const categoryNames = {
    primary: ["primary", "principal"], social: ["social"],
    promotions: ["promotions", "promoções"], updates: ["updates", "atualizações"],
    forums: ["forums", "fóruns"],
  };
  const markRead = /^(?:mark as read|marcar como lid[oa])$/i;
  const text = (element) => element?.textContent?.trim() ?? "";
  const accountLabel = /^(?:Google Account|Conta do Google|Open account menu|Abrir menu da conta)(?:\s*[:(]|\s*$)/i;
  const activeControls = "#gb a[href], #gb button[aria-haspopup], #gb [role='button'][aria-haspopup]";
  const folders = {
    inbox: ["inbox", "caixa de entrada"], all: ["all mail", "todos os e-mails"],
    sent: ["sent", "enviados"], drafts: ["drafts", "rascunhos"], starred: ["starred", "com estrela"],
    snoozed: ["snoozed", "adiados"], spam: ["spam"], trash: ["trash", "lixeira"],
    important: ["important", "importantes"],
  };

  function account(doc, location, scope) {
    const header = new Set();
    for (const control of doc.querySelectorAll(activeControls)) {
      const href = control.getAttribute("href");
      let target;
      try {
        if (href) target = new URL(href, location.href);
      } catch {
        continue;
      }
      const signOut = target?.origin === "https://accounts.google.com" && target.pathname === "/SignOutOptions";
      const attributes = ["aria-label", "title", "data-tooltip"].map((name) => control.getAttribute(name) ?? "");
      if (!signOut && !(["true", "menu", "dialog"].includes(control.getAttribute("aria-haspopup"))
          && attributes.some((label) => accountLabel.test(label)))) continue;
      if (!control.getClientRects().length
          || control.closest("[hidden], [aria-hidden='true'], [role='menu'], [role='dialog']")
          || doc.defaultView.getComputedStyle(control).visibility !== "visible") continue;
      for (const label of attributes.filter((label) => accountLabel.test(label) || signOut)) {
        for (const address of label.match(emailPattern) ?? []) header.add(address.toLowerCase());
      }
      const address = email(control.getAttribute("data-email"));
      if (address) header.add(address);
    }
    // Only a recognized folder title can identify a mailbox; a thread title is its subject.
    const title = gmailTitle(doc.title);
    const view = location.hash.slice(1) || "inbox";
    const names = view.startsWith("category/") ? categoryNames[view.slice(9)] : folders[view];
    const label = title?.label.replace(/\s*\([\d.,\u00a0\u202f ]+\)$/, "").toLowerCase();
    const inboxLabel = view === "inbox" && /^(?:Inbox|Caixa de entrada)(?:[\s:(,]|$)/i.test(title?.label ?? "")
      && inboxCount(title.label) !== null;
    const fromTitle = inboxLabel || (Array.isArray(names) && names.includes(label)) ? title.identity : null;
    const evidence = new Set([...header, ...(fromTitle ? [fromTitle] : [])]);
    const identity = evidence.size === 1 ? [...evidence][0] : null;
    const conflict = evidence.size > 1 || !!(scope.address && identity && scope.address !== identity);
    return { identity: conflict ? null : identity, actionable: !conflict && header.size === 1 };
  }

  function route(location) {
    return `${location.pathname}${location.search}${location.hash}`;
  }

  function scope(location) {
    const path = location.pathname.replace(/\/$/, "");
    const match = path.match(/^\/(?:(?:mail\/)?a\/([a-z\d.-]+)|mail)(?:\/u\/([^/]+))?$/i);
    if (!match) return null;
    const auth = new URL(location.href).searchParams.getAll("authuser");
    const selector = (value) => /^\d+$/.test(value) ? value : email(decodeURIComponent(value));
    let pathUser, queryUser;
    try {
      pathUser = match[2] && selector(match[2]);
      queryUser = auth.length === 1 ? (/^\d+$/.test(auth[0]) ? auth[0] : email(auth[0])) : undefined;
    } catch {
      return null;
    }
    const users = [pathUser, queryUser].filter(Boolean);
    const address = users.find((value) => value.includes("@"));
    if ((match[2] && !pathUser) || (auth.length && !queryUser) || (pathUser && queryUser
        && pathUser.includes("@") === queryUser.includes("@") && pathUser !== queryUser)) return null;
    const slot = users.find((value) => !value.includes("@"));
    return { key: JSON.stringify([match[1] ?? null, slot, address]), address };
  }

  function inbox(location) {
    return scope(location) !== null && (location.hash === "#inbox"
      || Object.keys(categories).some((category) => location.hash === `#category/${category}`));
  }

  function category(main, location) {
    if (location.hash.startsWith("#category/")) return location.hash.split("/")[1];
    const tabs = [...main.querySelectorAll("[role='tab'][aria-selected='true']")];
    if (tabs.length !== 1) return null;
    const tab = tabs[0];
    const label = (tab.getAttribute("aria-label") || text(tab)).trim().toLowerCase();
    return Object.keys(categoryNames).find((name) => categoryNames[name].some(
      (option) => label === option || label.startsWith(`${option} `) || label.startsWith(`${option},`),
    )) ?? null;
  }

  function count(doc, location) {
    const values = [];
    const current = scope(location);
    let pendingBadge = false;
    for (const anchor of doc.querySelectorAll(".TN a[href$='#inbox'], [role='navigation'] a[href$='#inbox']")) {
      const target = new URL(anchor.href);
      if (target.origin !== location.origin || scope(target)?.key !== current?.key
          || target.hash !== "#inbox" || !current) continue;
      for (const attribute of ["aria-label", "title"]) {
        values.push(inboxCount(anchor.getAttribute(attribute) ?? ""));
      }
      const badge = text(anchor.closest(".TN")?.querySelector(".bsU"));
      if (badge && number(badge) === null) pendingBadge = true;
      values.push(inboxCount(text(anchor)), number(badge));
    }
    if (!location.hash || location.hash === "#inbox") {
      values.push(titleCount("gmail", doc.title));
      // Gmail omits the parenthesized count on a quiet Inbox.
      if (!pendingBadge && values.every((value) => value === null) && doc.readyState === "complete") {
        const title = gmailTitle(doc.title);
        const main = doc.querySelector("[role='main']");
        if (title?.identity && folders.inbox.includes(title.label.toLowerCase()) && main?.getClientRects().length
            && !main.querySelector("tr.zA.zE, [aria-busy='true']")) return 0;
      }
    }
    return exactCount(values);
  }

  function rowIds(row) {
    const nodes = [row, ...row.querySelectorAll(idSelector)];
    const claims = [];
    let ambiguous = false;
    for (const attribute of ["data-thread-id", "data-legacy-thread-id"]) {
      const values = new Set(nodes.map((node) => node.getAttribute(attribute)).filter(Boolean));
      if (values.size > 1) ambiguous = true;
      claims.push(...[...values].filter((id) => /^[#\w:-]{4,180}$/.test(id)));
    }
    const unique = [...new Set(claims)].sort();
    return { ids: ambiguous ? [] : unique, claims: unique };
  }

  function rows(doc, location) {
    if (!inbox(location)) return [];
    const mains = [...doc.querySelectorAll("[role='main']")];
    const visible = (element) => element.getClientRects().length > 0
      && !element.closest("[hidden], [aria-hidden='true']")
      && doc.defaultView.getComputedStyle(element).visibility === "visible";
    // Include hidden copies in duplicate detection, but never offer an action on them.
    const view = mains.filter(visible);
    if (view.length !== 1) return [];
    const selected = category(view[0], location);
    return mains.flatMap((main) => [...main.querySelectorAll(rowSelector)].map((element) => {
      const subjects = [...element.querySelectorAll("span.bog")];
      const subjectControl = subjects.length === 1 ? subjects[0] : null;
      const names = [...element.querySelectorAll(".yW span[email]")].map(text).filter(Boolean);
      const sender = names.join(", ") || text(element.querySelector(".yW")) || text(element.querySelector(".yX"));
      const subject = text(subjectControl);
      return {
        element, subjectControl, sender, subject, ...rowIds(element), category: selected,
        visible: main === view[0] && visible(element),
        unread: element.classList.contains("zE") && !element.classList.contains("yO"),
      };
    }));
  }

  function controls(row) {
    const actions = row.element.querySelectorAll("button, [role='button'], .bqY > li.bqX");
    return [...actions].filter((button) => {
      const labels = ["aria-label", "data-tooltip", "title"].map(
        (attribute) => button.getAttribute(attribute)?.trim(),
      ).filter(Boolean);
      return labels.length > 0 && labels.every((label) => markRead.test(label))
        && button.closest(rowSelector) === row.element;
    });
  }

  function sameRow(candidates, target) {
    const hits = candidates.filter((row) => row.claims.some((id) => target.ids.includes(id)));
    if (hits.length !== 1) return null;
    const row = hits[0];
    if (!row.visible || row.ids.length !== target.ids.length
        || !row.ids.every((id, index) => id === target.ids[index])
        || row.sender !== target.sender || row.subject !== target.subject
        || row.category !== target.category) return null;
    return row;
  }

  function ready(element) {
    return element?.isConnected
      && !element.closest("[inert], [disabled], [aria-disabled='true'], a[href]");
  }

  function snapshot(doc, location, { identity, actionable }) {
    const candidates = actionable ? rows(doc, location) : [];
    return {
      identity, count: identity ? count(doc, location) : null, route: route(location),
      rows: candidates.flatMap((row) => {
        const { sender, subject, ids, category } = row;
        if (!row.unread || !sender || !ids.length || sameRow(candidates, row) !== row) return [];
        const native = controls(row);
        return [{ sender, subject, ids, category, canRead: native.length === 1 && !!ready(native[0]) }];
      }),
    };
  }

  function resolve(doc, location, target, identity) {
    if (!identity || identity !== target.identity || route(location) !== target.route) return { status: "stale" };
    const row = sameRow(rows(doc, location), target);
    if (!row?.unread) return { status: "stale" };
    const native = target.action === "read" ? controls(row) : [row.subjectControl];
    if (native.length !== 1 || !ready(native[0])) return { status: "unavailable" };
    return { status: "ready", control: native[0] };
  }

  function confirmation(doc, location, target, identity) {
    if (identity !== target.identity) return false;
    if (target.action === "read") {
      if (route(location) !== target.route) return false;
      const row = sameRow(rows(doc, location), target);
      return !!row && !row.unread && row.element.classList.contains("yO");
    }
    const current = route(location);
    return target.ids.some((id) => current === `${target.route}/${id.replace(/^#/, "")}`);
  }

  globalThis.MensagensGmail = { account, scope, snapshot, resolve, confirmation };
})();
