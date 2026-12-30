import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readdir, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const profile = process.argv[2];
assert.match(profile ?? "", /^\/tmp\/opencode\/mensagens-smoke\.[A-Za-z0-9]+$/);
const extension = fileURLToPath(new URL("../extension", import.meta.url));
// Command-line loading can skip the reserved-name check in Load unpacked.
const reserved = (await readdir(extension)).filter((name) => name.startsWith("_") && name !== "_locales");
assert.deepEqual(reserved, [], "Reserved names in the unpacked extension");
const browser = spawn("unshare", ["-Urn", "chromium", "--headless", "--no-sandbox",
  "--no-first-run", "--disable-background-networking", "--disable-dev-shm-usage",
  `--user-data-dir=${profile}`, `--disable-extensions-except=${extension}`,
  `--load-extension=${extension}`, "--remote-debugging-pipe", "about:blank"], {
  stdio: ["ignore", "ignore", "inherit", "pipe", "pipe"],
  env: {
    ...process.env, HOME: profile, XDG_CONFIG_HOME: profile, XDG_CACHE_HOME: profile,
    XDG_RUNTIME_DIR: profile, TMPDIR: profile, DISPLAY: "", WAYLAND_DISPLAY: "",
    DBUS_SESSION_BUS_ADDRESS: `unix:path=${profile}/no-bus`,
    DBUS_SYSTEM_BUS_ADDRESS: `unix:path=${profile}/no-bus`,
  },
});
const exited = once(browser, "exit");
const pending = new Map();
const fixtures = new Map();
let buffer = "";
let id = 0;

function command(method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    const packet = { id: ++id, method, params, sessionId };
    const timeout = setTimeout(() => {
      pending.delete(packet.id);
      reject(new Error(`CDP timeout: ${method}`));
    }, 7000);
    pending.set(packet.id, { resolve, reject, timeout });
    browser.stdio[3].write(`${JSON.stringify(packet)}\0`);
  });
}

browser.stdio[4].setEncoding("utf8").on("data", (chunk) => {
  buffer += chunk;
  const messages = buffer.split("\0");
  buffer = messages.pop();
  for (const message of messages) {
    const packet = JSON.parse(message);
    const request = pending.get(packet.id);
    if (request) {
      pending.delete(packet.id);
      clearTimeout(request.timeout);
      if (packet.error) request.reject(new Error(packet.error.message));
      else request.resolve(packet.result);
    } else if (packet.method === "Fetch.requestPaused") {
      const { requestId, resourceType } = packet.params;
      const html = resourceType === "Document" ? fixtures.get(packet.sessionId) : "";
      void command("Fetch.fulfillRequest", {
        requestId, responseCode: html ? 200 : 404, body: Buffer.from(html ?? "").toString("base64"),
        responseHeaders: [{ name: "content-type", value: "text/html; charset=utf-8" }],
      }, packet.sessionId).catch(() => {});
    }
  }
});

async function until(read, expected, label) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const value = await read();
    if (expected(value)) return value;
    await delay(100);
  }
  assert.fail(label);
}

async function evaluate(session, expression) {
  const { result, exceptionDetails } = await command("Runtime.evaluate", {
    expression, returnByValue: true, awaitPromise: true,
  }, session);
  if (exceptionDetails) throw new Error(result.description ?? exceptionDetails.text);
  return result.value;
}

async function attach(targetId) {
  return (await command("Target.attachToTarget", { targetId, flatten: true })).sessionId;
}

async function tab(url, html, newWindow = false) {
  const { targetId } = await command("Target.createTarget", { url: "about:blank", newWindow });
  const session = await attach(targetId);
  if (html) {
    fixtures.set(session, html);
    await command("Fetch.enable", {}, session);
  }
  const navigation = await command("Page.navigate", { url }, session);
  assert.equal(navigation.errorText, undefined);
  await until(() => evaluate(session, "document.readyState"), (state) => state === "complete", "page not loaded");
  return { targetId, session };
}

function gmail(slot, name) {
  const control = name && (slot === 1
    ? `<button aria-label="Open account menu" aria-haspopup="dialog" data-email="${name}@students.synthetic-university.example.test">Account</button>`
    : `<a href="https://accounts.google.com/SignOutOptions" aria-label="Google Account: ${name} (${name}@example.test)">Account</a>`);
  const sender = slot === 1 ? `<span class="bA4">unread, Dispatch Office 1, Courier dispatch 1, 8:27</span>
    <span class="yW"><span email="dispatch@example.test">Dispatch Office 1</span></span>` : `Dispatch Office ${slot}`;
  const actions = slot === 1 ? `<ul class="bqY" style="display:none">
    <li class="bqX" data-tooltip="Archive"></li><li class="bqX" data-tooltip="Mark as read"></li></ul>`
    : `<button aria-label="Mark as read">Native</button><button aria-label="Archive">Archive</button>`;
  return `<title>Inbox (${27 + slot}) - Gmail</title>
    <header id="gb">${control ?? ""}</header>
    <main role="main"><div role="tab" aria-selected="true">Primary</div>
    <table><tr class="zA zE" data-thread-id="fixture${slot}">
    <td class="yX">${sender}</td><td><span class="bog">Courier dispatch ${slot}</span></td>
    <td>${actions}</td>
    </tr></table></main>`;
}

async function gmailTab(slot, identity, newWindow) {
  const page = await tab(`https://mail.google.com/mail/u/${slot}/#inbox`, gmail(slot, identity), newWindow);
  await evaluate(page.session, `document.addEventListener("click", (event) => {
    const row = event.target.closest("tr");
    if (!row) return;
    if (event.target.matches("button[aria-label='Mark as read'], li[data-tooltip='Mark as read']")) {
      document.body.dataset.clicked = "read";
      row.classList.replace("zE", "yO");
      document.title = "Inbox (${26 + slot}) - Gmail";
    } else if (event.target.matches(".bog")) {
      document.body.dataset.clicked = "open";
      location.hash = "#inbox/fixture${slot}";
    } else {
      document.body.dataset.clicked = "wrong";
    }
  })`);
  return page;
}

try {
  const first = await gmailTab(0, "courier");
  const second = await gmailTab(1, "illustration.department.dispatch");
  const duplicate = await gmailTab(0, "courier");
  const slack = await tab("https://app.slack.com/client/T27/C27", "<title>#project (27) | Slack</title>");
  const proton = await tab("https://mail.proton.me/u/0/inbox", `<title>Inbox | Proton Mail</title>
    <nav><a href="/u/0/inbox/" aria-label="Caixa de entrada, 0 mensagens não lidas">Inbox</a></nav>`);
  const worker = await until(async () => (await command("Target.getTargets")).targetInfos.find(
    (target) => target.type === "service_worker" && target.url.endsWith("/worker.js"),
  ), Boolean, "extension worker unavailable");
  const popup = (await tab(new URL("popup.html", worker.url).href)).session;
  const other = await gmailTab(2, null, true);
  const get = (expression) => evaluate(popup, expression);
  const wait = (expression, expected) => until(() => get(expression), (value) => value === expected, expression);
  const badge = () => get("chrome.action.getBadgeText({})");
  const pick = (selector, label) => `Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find(
    (n) => n.getAttribute("aria-label")?.includes(${JSON.stringify(label)}))`;
  const click = async (selector, label) => {
    await until(() => get(`!!${pick(selector, label)}`), Boolean, label);
    await get(`${pick(selector, label)}.click()`);
  };

  await wait("document.querySelector('#total').textContent", "55");
  await wait("document.querySelector('#total-label').textContent", "unread partial total");
  await wait("chrome.action.getTitle({})", "Yoshida Courier: 55 unread · partial total");
  assert.equal(await get("document.querySelector('footer')"), null);
  assert.equal(await get("chrome.runtime.getManifest().permissions.includes('tabGroups')"), false);
  assert.equal(await get("document.querySelector('#settings').hidden"), true);
  await wait("document.querySelector('#filters fieldset p').textContent",
    "1 unidentified Gmail tab. Open or reload to enable filtering.");
  assert.equal(await get("document.querySelectorAll('#filters fieldset:first-child input').length"), 2);
  assert.equal(await get("document.querySelectorAll('.card.unread').length"), 2);
  assert.equal(await get("document.querySelector('.card.unread .counted').textContent"), "27 unread");
  assert.equal(await get("document.querySelector('#services').textContent.includes('1 tab')"), false);
  assert.equal(await get("document.querySelector('#services').textContent.includes('Count unavailable')"), true);
  await command("Emulation.setDeviceMetricsOverride", {
    width: 100, height: 100, deviceScaleFactor: 1, mobile: false,
  }, popup);
  assert.equal(await get("document.body.offsetWidth === 384 && document.body.offsetHeight > 100"), true);
  await command("Emulation.setDeviceMetricsOverride", {
    width: 384, height: 600, deviceScaleFactor: 1, mobile: false,
  }, popup);
  assert.equal(await get("document.body.scrollWidth <= 384 && document.body.offsetHeight <= 600"), true);
  async function screenshot(name) {
    await command("Page.bringToFront", {}, popup);
    const height = await get("document.body.offsetHeight");
    const { data } = await command("Page.captureScreenshot", {
      clip: { x: 0, y: 0, width: 384, height, scale: 1 },
    }, popup);
    await writeFile(`${profile}/${name}_generated.png`, Buffer.from(data, "base64"));
  }
  for (const scheme of ["light", "dark"]) {
    await command("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value: scheme }],
    }, popup);
    assert.equal(await get(`matchMedia("(prefers-color-scheme: ${scheme})").matches`), true);
    await screenshot(`popup-${scheme}`);
  }
  await evaluate(other.session, `document.querySelector("#gb").innerHTML =
    '<button aria-label="Conta do Google" aria-haspopup="dialog">Account</button>';
    document.querySelector("#gb button").setAttribute("data-email", "registrar@college.example.test")`);
  await evaluate(slack.session, `document.title = "(27) General | Slack"`);
  await evaluate(proton.session, `document.title = "(27) Inbox | Proton Mail"`);
  await wait("document.querySelector('#total').textContent", "111");
  await wait("document.querySelector('#total-label').textContent", "unread partial total");
  await evaluate(proton.session, "document.querySelector('nav a').remove()");
  await wait("document.querySelector('#total').textContent", "138");
  await wait("document.querySelector('#total-label').textContent", "unread");
  await wait("document.querySelectorAll('#filters fieldset:first-child input').length", 3);
  await until(badge, (text) => text === "138", "initial badge amount");
  assert.deepEqual(await get("chrome.action.getBadgeBackgroundColor({})"), [180, 35, 24, 255]);
  assert.equal(await get("document.querySelectorAll('.card').length"), 5);
  assert.equal(await get(`Promise.all([chrome.windows.getCurrent(),
    chrome.tabs.query({url:"https://mail.google.com/mail/u/2/*"})]).then(
      ([current, [other]]) => current.id !== other.windowId)`), true);
  const readDispatch = pick(".row button.secondary", "Courier dispatch 1");
  await wait(`${readDispatch}.disabled`, false);
  assert.equal(await get(`${readDispatch}.closest(".row").querySelector("strong").textContent`), "Dispatch Office 1");
  await evaluate(second.session, `document.querySelector(".bqY").append(document.querySelector(".bqX:last-child").cloneNode())`);
  await wait(`${readDispatch}.disabled`, true);
  await evaluate(second.session, `document.querySelector(".bqX:last-child").remove()`);
  await wait(`${readDispatch}.disabled`, false);
  await get(`window.staleRead = ${readDispatch}`);
  await evaluate(second.session, `document.querySelector(".bog").textContent = "Changed"`);
  await get("staleRead.click()");
  await wait("document.querySelector('#status').textContent.startsWith('The tab or conversation changed')", true);
  assert.equal(await evaluate(second.session, "document.body.dataset.clicked"), undefined);
  await evaluate(second.session, `document.querySelector(".bog").textContent = "Courier dispatch 1"`);
  const active = "chrome.tabs.query({active:true}).then((tabs) => tabs.map((t) => t.url).sort().join(','))";
  const activeBefore = await get(active);
  await click(".row button.secondary", "Courier dispatch 1");
  await wait("document.querySelector('#status').textContent", "Confirmed in Gmail.");
  assert.equal(await get(active), activeBefore);
  assert.equal(await evaluate(second.session, "document.body.dataset.clicked"), "read");
  assert.equal(await evaluate(first.session, "document.body.dataset.clicked"), undefined);
  await wait("document.querySelector('#total').textContent", "137");

  await click(".row button.thread", "Courier dispatch 2");
  await wait("document.querySelector('#status').textContent", "Confirmed in Gmail.");
  assert.equal(await evaluate(other.session, "location.hash"), "#inbox/fixture2");
  assert.equal(await evaluate(other.session, "document.body.dataset.clicked"), "open");

  await evaluate(slack.session, `document.title = "(28) General | Slack"`);
  await wait("document.querySelector('#total').textContent", "109");
  await until(badge, (text) => text === "109", "title and navigation did not reach badge");
  await command("Target.closeTarget", { targetId: slack.targetId });
  await wait("document.querySelector('#total').textContent", "81");
  const toggleSettings = () => get("document.querySelector('#settings-toggle').click()");
  await toggleSettings();
  assert.equal(await get("document.querySelector('#settings-toggle').getAttribute('aria-expanded')"), "true");
  assert.equal(await get("document.querySelector('#status').hidden"), true);
  assert.equal(await get("document.querySelector('#services').offsetHeight"), 0);
  assert.equal(await get("document.querySelector('#filters').offsetHeight > 0"), true);
  assert.equal(await get("document.body.scrollWidth <= 384"), true);
  await screenshot("settings");
  await get("document.querySelector('#filters fieldset label:nth-of-type(2) input').click()");
  await until(badge, (text) => text === "54", "account filter did not reach badge");
  await wait("document.querySelector('#total').textContent", "54");
  assert.equal(await get("document.querySelector('#settings').hidden"), false);
  await toggleSettings();
  assert.equal(await get("document.querySelector('#settings').hidden"), true);
  assert.equal(await get("document.querySelector('#services').offsetHeight > 0"), true);
  await evaluate(proton.session, `document.title = "Inbox | Proton Mail"`);
  await wait("document.querySelector('#total').textContent", "27");
  await wait("document.querySelector('#total-label').textContent", "unread partial total");
  await evaluate(duplicate.session, `history.pushState(null, "", "/mail/u/27/#inbox")`);
  await wait("document.querySelector('#services').textContent.includes('Unidentified account')", true);
  for (const page of [second, other, duplicate, proton]) {
    await command("Target.closeTarget", { targetId: page.targetId });
  }
  await until(badge, (text) => text === "27", "last monitored tab badge amount");
  await get(`chrome.tabs.query({url:"https://mail.google.com/mail/u/0/*"}).then(([tab]) => {
    window.hiddenNavigation = false;
    chrome.tabs.onUpdated.addListener((id, change, current) => {
      if (id === tab.id && change.status && !change.url && !current.url) window.hiddenNavigation = true;
    });
  })`);
  await command("Page.navigate", { url: "https://outside.example.test/" }, first.session);
  await wait("window.hiddenNavigation", true);
  await until(badge, (text) => text === "", "badge not cleared after last tab navigated away without URL access");
  await wait("document.querySelectorAll('.card').length", 0);
  const inbox = await tab("https://mail.google.com/mail/u/0/#inbox",
    `<title>Inbox - account@example.test - Gmail</title><main role="main">Inbox</main>`);
  const mailbox = await tab("https://mail.proton.me/u/12/inbox/fixture27",
    `<title>Inbox | mailbox@example.test | Proton Mail</title>
     <nav><a href="/u/12/inbox" data-testid="navigation-link:inbox">Inbox</a></nav>`);
  const workspace = await tab("https://app.slack.com/client/T27/C27", "<title>Courier (DM) - Campus - Slack</title>");
  await wait("document.querySelectorAll('.card').length", 3);
  await wait("document.querySelector('#total').textContent", "0");
  await wait("document.querySelector('#total-label').textContent", "unread");
  assert.equal(await get("document.querySelectorAll('.card.unread, .card-head span').length"), 0);
  assert.equal(await get("Array.from(document.querySelectorAll('.card')).every(card => card.offsetHeight <= 32)"), true);
  await screenshot("quiet");
  await evaluate(workspace.session, `document.title = "(27000) General | Slack"`);
  await wait("document.querySelector('#total').textContent", "27,000");
  await until(badge, (text) => text === "999+", "large count badge");
  await screenshot("large");
  await evaluate(workspace.session, `document.title = "* Courier (DM) - Campus - Slack"`);
  await wait("document.querySelector('#services').textContent.includes('Unread activity')", true);
  assert.equal(await get("document.querySelector('.card.unread h3').textContent"), "Workspace T27");
  await until(badge, (text) => text === "•", "Slack activity badge");
  await evaluate(workspace.session, `document.title = "Courier (DM) - Campus - 27 new items - Slack"`);
  await evaluate(mailbox.session, `document.querySelector('nav a').innerHTML +=
    '<span data-testid="navigation-link:unread-count" data-unread-count="27">27</span>'`);
  await evaluate(inbox.session, `document.title = "Inbox (27) - account@example.test - Gmail"`);
  await wait("document.querySelector('#total').textContent", "81");
  await evaluate(mailbox.session, `document.querySelector('nav a span').remove();
    document.body.insertAdjacentHTML("beforeend", '<h1 class="sr-only">Message list 0 unread messages</h1>')`);
  await wait("document.querySelector('#total').textContent", "54");
  await evaluate(inbox.session, `document.title = "Inbox - account@example.test - Gmail";
    document.querySelector('main').innerHTML = '<table><tr class="zA zE"><td>Unread</td></tr></table>'`);
  await wait("document.querySelector('#total-label').textContent", "unread partial total");
  await wait("document.querySelector('#total').textContent", "27");

  // The popup must keep reading tabs even if Chromium starts an old worker.
  await get(`chrome.runtime.sendMessage = async () => ({ status: "unavailable" })`);
  await evaluate(inbox.session, `document.title = "Inbox (28) - account@example.test - Gmail"`);
  await wait("document.querySelector('#total').textContent", "55");
  assert.equal(await get("document.querySelector('#load-error').hidden"), true);
  await get(`window.query = chrome.tabs.query;
    chrome.tabs.query = async () => { throw new Error("query unavailable"); }`);
  await evaluate(inbox.session, `document.title = "Inbox - account@example.test - Gmail"`);
  await wait("document.querySelector('#retry').offsetHeight > 0", true);
  assert.equal(await get("document.querySelector('#total').hidden"), true);
  assert.equal(await get("document.querySelector('main').hidden"), true);
  await get(`chrome.tabs.query = window.query; document.querySelector("#retry").click()`);
  await wait("document.querySelector('#load-error').hidden", true);
  assert.equal(await get("document.querySelector('main').hidden"), false);
  assert.equal(await get("document.querySelector('#total').hidden"), false);
  await wait("document.querySelector('#total').textContent", "27");
  console.log(`MV3 smoke passed. Synthetic popup screenshots: ${profile}/popup-{light,dark}_generated.png`);
} finally {
  await Promise.race([command("Browser.close").catch(() => {}), exited]);
  if (browser.exitCode === null) {
    await Promise.race([exited, delay(1500)]);
    if (browser.exitCode === null) browser.kill();
  }
}
