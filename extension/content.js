(() => {
  "use strict";

  const { service, workspace, titleCount, inboxCount, exactCount, number } = globalThis.MensagensModel;
  const gmail = globalThis.MensagensGmail;
  const kind = service(location.href);
  if (!kind || globalThis.mensagensContentStarted) return;
  globalThis.mensagensContentStarted = true;

  const token = crypto.randomUUID();
  const initialScope = kind === "gmail" ? gmail.scope(location)?.key : undefined;
  let boundHeader;
  let changedAccount = false;
  let previous = "";
  let timer;

  function gmailIdentity() {
    const scope = gmail.scope(location);
    // Gmail can briefly show the previous account's header during an in-document switch.
    if (scope?.key !== initialScope) changedAccount = true;
    if (!changedAccount && scope) {
      const account = gmail.account(document, location, scope);
      if (account.actionable) {
        if (boundHeader && account.identity !== boundHeader) changedAccount = true;
        boundHeader ??= account.identity;
      }
      if (!changedAccount && (!boundHeader || account.identity === boundHeader)) return account;
    }
    return { identity: null, actionable: false };
  }

  function protonCount() {
    const counts = [];
    const slot = workspace(location.href);
    if (!slot) return null;
    const inbox = `/u/${slot}/inbox`;
    let quietLink = false;
    for (const link of document.querySelectorAll("a[href*='inbox']")) {
      if (link.origin !== location.origin || link.pathname.replace(/\/$/, "") !== inbox) continue;
      for (const attribute of ["aria-label", "title"]) {
        counts.push(inboxCount(link.getAttribute(attribute) ?? ""));
      }
      if (link.closest("nav, [role='navigation']")) counts.push(inboxCount(link.innerText));
      if (link.dataset.testid === "navigation-link:inbox") {
        const badge = link.querySelector("[data-testid='navigation-link:unread-count']");
        if (badge) counts.push(number(badge.dataset.unreadCount ?? badge.textContent));
        else quietLink = true;
      }
    }
    // Proton keeps the Inbox list mounted when a conversation is selected.
    if (location.pathname === inbox || location.pathname.startsWith(`${inbox}/`)) {
      counts.push(titleCount("proton", document.title));
      for (const heading of document.querySelectorAll("h1.sr-only")) {
        const match = heading.textContent.trim().match(
          /^(?:(?:Conversation|Message) list|Lista de (?:conversas|mensagens))\s+([\d., ]+)\s+(?:unread messages?|mensagens? não lidas?)$/i,
        );
        if (match) counts.push(number(match[1]));
      }
      if (quietLink && counts.every((count) => count === null) && document.readyState === "complete"
          && /^(?:Inbox|Caixa de entrada) \| [^|]+ \| Proton Mail$/i.test(document.title)) return 0;
    }
    return exactCount(counts);
  }

  function slackNotifications() {
    const title = document.title.trim();
    const count = titleCount("slack", title);
    if (count !== null) return { count };
    if (/^[*•!]/.test(title) || document.querySelector(".p-channel_sidebar__channel--unread, .p-channel_sidebar__badge")) {
      return { count: null, activity: true };
    }
    const quiet = document.readyState === "complete" && /^.+ - .+ - Slack$/.test(title)
      && !/^[[(]\d|new items?|novo item|novos itens|unread|[*•]/i.test(title);
    return { count: quiet ? 0 : null };
  }

  function snapshot() {
    const data = kind === "gmail" ? gmail.snapshot(document, location, gmailIdentity()) : {
      identity: workspace(location.href) ?? null,
      ...(kind === "slack" ? slackNotifications() : { count: protonCount() }),
      rows: [],
    };
    return { ...data, token, url: location.href };
  }

  function publish(data) {
    const current = JSON.stringify(data);
    if (current === previous) return;
    previous = current;
    void chrome.runtime.sendMessage({ type: "changed" }).catch(() => {});
  }

  function targetsCurrentDocument(target) {
    return target.token === token && target.url === location.href
      && (kind === "gmail" ? gmailIdentity().identity : workspace(location.href) ?? null) === target.identity;
  }

  function actionIdentity() {
    const { identity, actionable } = gmailIdentity();
    return actionable ? identity : null;
  }

  async function perform(target) {
    if (Date.now() > target.expires || !targetsCurrentDocument(target)) return { status: "stale" };
    const result = gmail.resolve(document, location, target, actionIdentity());
    if (result.status !== "ready") return { status: result.status };
    // Revalidation and the single native click run in the same task.
    result.control.click();
    for (let step = 0; step < 12; step += 1) {
      if (gmail.confirmation(document, location, target, actionIdentity())) return { status: "observed" };
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    return { status: "unconfirmed" };
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message.type === "snapshot") {
      const data = snapshot();
      publish(data);
      respond(data);
    }
    if (message.type === "verify") {
      const target = message.target;
      respond(targetsCurrentDocument(target) && (!target.action || (kind === "gmail"
        && gmail.resolve(document, location, target, actionIdentity()).status === "ready")));
    }
    if (message.type === "conversation" && kind === "gmail"
        && ["open", "read"].includes(message.target?.action)) {
      void perform(message.target).then(respond, () => respond({ status: "unconfirmed" }));
      return true;
    }
  });

  function changed() {
    if (timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      publish(snapshot());
    }, 260);
  }

  new MutationObserver(changed).observe(document.documentElement, {
    childList: true, subtree: true, characterData: true, attributes: true,
    attributeFilter: [
      "aria-label", "aria-selected", "aria-disabled", "data-thread-id", "data-legacy-thread-id",
      "data-tooltip", "data-email", "aria-haspopup", "aria-hidden", "role", "id",
      "class", "hidden", "href", "style", "title", "disabled", "inert", "data-unread-count", "aria-busy",
    ],
  });
  for (const event of ["hashchange", "popstate", "pageshow"]) window.addEventListener(event, changed);
  document.addEventListener("readystatechange", changed);
  changed();
})();
