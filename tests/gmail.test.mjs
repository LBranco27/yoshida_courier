import assert from "node:assert/strict";
import test from "node:test";
import "../extension/model.js";
import "../extension/gmail.js";

const { account, scope, confirmation, resolve, snapshot } = globalThis.MensagensGmail;
const active = "#gb a[href], #gb button[aria-haspopup], #gb [role='button'][aria-haspopup]";
const sidebar = ".TN a[href$='#inbox'], [role='navigation'] a[href$='#inbox']";
const detect = (doc, location) => account(doc, location, scope(location));

function node({ attributes = {}, textContent = "", children = {}, classes = [], visible = true } = {}) {
  return {
    textContent, isConnected: true,
    classList: { contains: (name) => classes.includes(name) },
    getAttribute: (name) => attributes[name] ?? null,
    querySelectorAll: (query) => children[query] ?? [],
    querySelector: (query) => children[query]?.[0] ?? null,
    getClientRects: () => visible ? [{}] : [],
    closest: () => null,
  };
}

function fixture() {
  const identity = "a@example.test";
  const rowIds = { "data-thread-id": "#thread-f:27" };
  const body = [];
  const emailLabel = {
    href: "https://accounts.google.com/SignOutOptions", "aria-label": `Google Account: Fixture (${identity})`,
  };
  const buttonLabel = { "aria-label": "Marcar como lida", "data-tooltip": "Marcar como lida" };
  const subject = node({ textContent: "Conversa 27" });
  const label = node({ textContent: "Remetente 27" });
  const buttons = [node({ attributes: buttonLabel })];
  const children = { "span.bog": [subject], ".yX": [label], "button, [role='button'], .bqY > li.bqX": buttons };
  const row = node({ attributes: rowIds, children, classes: ["zE"] });
  buttons[0].closest = (selector) => selector === "tr.zA" ? row : null;
  const main = node({ children: { "tr.zA": body } });
  const controls = [node({ attributes: emailLabel })];
  const links = [];
  const doc = {
    ...node({ children: {
      "[role='main']": [main], [active]: controls, [sidebar]: links,
    } }),
    title: "Inbox (27) - Gmail",
    defaultView: { getComputedStyle: () => ({ visibility: "visible" }) },
  };
  const location = new URL("https://mail.google.com/mail/u/0/#inbox");
  body.push(row);
  const initial = snapshot(doc, location, detect(doc, location));
  return {
    rowIds, body, emailLabel, buttonLabel, children, subject, buttons, doc, location, initial, controls, links,
    target: { ...initial.rows[0], identity, route: initial.route, action: "read" },
  };
}

test("mark read resolves only the current row's unique native control", () => {
  const { doc, location, target, initial, buttonLabel, buttons } = fixture();
  assert.equal(initial.count, 27);
  assert.equal(initial.rows.length, 1);
  assert.equal(resolve(doc, location, target, detect(doc, location).identity).control, buttons[0]);
  buttonLabel["aria-label"] = "Arquivar";
  assert.deepEqual(resolve(doc, location, target, detect(doc, location).identity), { status: "unavailable" });
});

test("rejects a changed account, route, missing row, ambiguous ID or recycled subject", () => {
  const { doc, location, target, subject, rowIds, emailLabel, body } = fixture();
  const status = () => resolve(doc, location, target, detect(doc, location).identity).status;
  emailLabel["aria-label"] = "Google Account: Fixture (b@example.test)";
  assert.equal(status(), "stale");
  emailLabel["aria-label"] = "Google Account: Fixture (a@example.test)";
  location.pathname = "/mail/u/27/";
  assert.equal(status(), "stale");
  location.pathname = "/mail/u/0/";
  subject.textContent = "Outra conversa";
  assert.equal(status(), "stale");
  subject.textContent = "Conversa 27";
  const duplicate = node({ attributes: rowIds, visible: false });
  body.push(duplicate);
  assert.equal(status(), "stale");
  assert.equal(snapshot(doc, location, detect(doc, location)).rows.length, 0);
  body.length = 0;
  assert.equal(status(), "stale");
  assert.equal(confirmation(doc, location, target, detect(doc, location).identity), false);
});

test("observes exact thread routes and never treats missing rows as read", () => {
  const { doc, location, target, subject, rowIds, body, children } = fixture();
  const open = { ...target, action: "open" };
  assert.equal(resolve(doc, location, open, detect(doc, location).identity).control, subject);
  location.hash = "#inbox/extra/thread-f:27";
  assert.equal(confirmation(doc, location, open, detect(doc, location).identity), false);
  location.hash = "#inbox/thread-f:27";
  assert.equal(confirmation(doc, location, open, detect(doc, location).identity), true);
  location.hash = "#inbox";
  body.length = 0;
  assert.equal(confirmation(doc, location, target, detect(doc, location).identity), false);
  body.push(node({ attributes: rowIds, children, classes: ["yO"] }));
  assert.equal(confirmation(doc, location, target, detect(doc, location).identity), true);
});

test("uses the Workspace mailbox title only for recognized folder views and never for actions", () => {
  const { controls, doc, location } = fixture();
  controls.length = 0;
  doc.title = "Caixa de entrada (27) – A@students.example.test – Campus Mail";
  const evidence = detect(doc, location);
  assert.deepEqual(evidence, { identity: "a@students.example.test", actionable: false });
  assert.deepEqual(snapshot(doc, location, evidence).rows, []);
  assert.equal(snapshot(doc, location, evidence).count, 27);
  location.hash = "";
  doc.title = "Caixa de entrada: 27 mensagens não lidas - A@students.example.test - Campus Mail";
  assert.equal(detect(doc, location).identity, "a@students.example.test");
  location.hash = "#inbox/thread-27";
  assert.equal(detect(doc, location).identity, null);
  location.hash = "#inbox";
  doc.title = "Project reminder – A@students.example.test – Gmail";
  assert.equal(detect(doc, location).identity, null);
  doc.title = "Inbox (27) - A@students.example.test - Gmail";
  location.hash = "#sent";
  assert.equal(detect(doc, location).identity, null);
});

test("recognizes Portuguese Workspace brands without taking identity from the organization", () => {
  const { controls, doc, location } = fixture();
  const header = controls.pop();
  const identity = "student@campus.example.test";
  const brand = "E-mail de Universidade Exemplo - Campus Norte";
  for (const suffix of [brand, "E-mail da Faculdade Exemplo", "E-mail do Instituto Exemplo", "Email Campus"]) {
    doc.title = `Caixa de entrada (27) - ${identity} - ${suffix}`;
    const evidence = detect(doc, location);
    assert.deepEqual(evidence, { identity, actionable: false }, suffix);
    assert.equal(snapshot(doc, location, evidence).count, 27);
  }
  doc.title = `Caixa de entrada - ${identity} - ${brand}`;
  const evidence = detect(doc, location);
  assert.deepEqual(evidence, { identity, actionable: false });
  assert.equal(snapshot(doc, location, evidence).count, null);
  controls.push(header);
  assert.deepEqual(detect(doc, location), { identity: null, actionable: false });
  controls.pop();
  location.hash = "#inbox/thread-27";
  assert.equal(detect(doc, location).identity, null);
  location.hash = "#inbox";
  doc.title = `Caixa de entrada (27) - ${brand} - ${identity}`;
  assert.equal(detect(doc, location).identity, null);
});

test("reads the active account control, ignores picker rows, and fails closed on disagreement", () => {
  const { controls, doc, location } = fixture();
  controls[0] = node({ attributes: {
    "aria-label": "Abrir menu da conta", "aria-haspopup": "dialog", "data-email": "a@campus.example.test",
  } });
  const picker = node({ attributes: {
    "aria-label": "Google Account: Another (b@example.test)", "aria-haspopup": "menu",
  } });
  picker.closest = () => ({});
  controls.push(picker);
  assert.deepEqual(detect(doc, location), { identity: "a@campus.example.test", actionable: true });
  doc.title = "Inbox (27 unread messages) - b@example.test - Gmail";
  assert.deepEqual(detect(doc, location), { identity: null, actionable: false });
  doc.title = "Inbox - Gmail";
  location.search = "?authuser=b%40example.test";
  assert.equal(detect(doc, location).identity, null);
  location.pathname = "/mail/u/27";
  location.search = "?authuser=a%40campus.example.test";
  assert.equal(detect(doc, location).identity, "a@campus.example.test");
  assert.equal(scope(new URL("https://mail.google.com/mail?authuser=27#inbox")).key,
    scope(new URL("https://mail.google.com/mail/?authuser=27#sent")).key);
  assert.equal(scope(new URL("https://mail.google.com/a/example.test/u/a%40example.test/#inbox")).address,
    "a@example.test");
  assert.equal(scope(new URL("https://mail.google.com/mail/u/27?authuser=0#inbox")), null);
  assert.equal(scope(new URL("https://mail.google.com/mail/u/27?authuser=27&authuser=0")), null);
});

test("uses explicit sidebar counts only from the same Gmail scope", () => {
  const { doc, location, links } = fixture();
  const link = (url, label) => ({
    ...node({ attributes: { "aria-label": label } }), href: new URL(url, location.href).href,
  });
  const count = () => snapshot(doc, location, detect(doc, location)).count;
  doc.title = "Inbox - Gmail";
  links.push(link("/mail/u/27/#inbox", "Inbox: 27 unread messages"), link("#inbox", "Caixa de entrada"));
  assert.equal(count(), null);
  links.push(link("/mail/u/0#inbox", "Caixa de entrada, 0 mensagens não lidas"));
  assert.equal(count(), 0);
  doc.title = "Inbox (27) - Gmail";
  assert.equal(count(), null);
  location.hash = "#inbox/other-thread";
  assert.equal(count(), 0);
});
