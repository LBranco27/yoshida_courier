import assert from "node:assert/strict";
import test from "node:test";
import "../extension/model.js";

const { accountKey, aggregate, number, service, settings, titleCount, workspace } = globalThis.MensagensModel;

test("accepts only supported web app URLs and explicit numeric counts", () => {
  assert.equal(service("https://mail.google.com/mail/u/0/#inbox"), "gmail");
  assert.equal(service("https://mail.google.com/other"), null);
  assert.equal(service("https://slack.com/"), null);
  assert.equal(service("https://app.slack.com.fake.invalid/client/T27"), null);
  assert.equal(workspace("https://app.slack.com/client/T27/C27"), "T27");
  assert.equal(workspace("https://mail.proton.me/u/27/inbox"), "27");
  assert.equal(titleCount("slack", "(27) General | Slack"), 27);
  assert.equal(titleCount("slack", "General | Slack"), null);
  assert.equal(titleCount("gmail", "Caixa de entrada (27) - Gmail"), 27);
  assert.equal(titleCount("gmail", "Social (27) - Gmail"), null);
  assert.equal(number("27.000"), 27_000);
  assert.equal(number("27+"), null);
  assert.equal(number("0"), 0);
  assert.equal(number(""), null);
});

test("recognizes explicit localized inbox counts without inferring zero or taking channel numbers", () => {
  const cases = [
    ["gmail", "Inbox (1,027) - account@school.example.test - Gmail", 1_027],
    ["gmail", "Caixa de entrada: 0 - account@school.example.test - Campus Mail", 0],
    ["gmail", "Inbox (27+) - Gmail", null],
    ["gmail", "Inbox - Gmail", null],
    ["gmail", "Inbox (27) - notes - Gmail", null],
    ["proton", "(27) Caixa de entrada | Proton Mail", 27],
    ["proton", "(27) Caixa de entrada", 27],
    ["proton", "Inbox (0 unread messages) · Proton Mail", 0],
    ["proton", "Inbox, 27 unread - Proton Mail", 27],
    ["proton", "(27) All Mail | Proton Mail", null],
    ["proton", "Inbox | Proton Mail", null],
    ["slack", "(27) project-27 (270) | Campus | Slack", 27],
    ["slack", "(27) Slack | #general | Campus", 27],
    ["slack", "#general | Campus | Slack (27)", 27],
    ["slack", "(0 unread) General | Slack", 0],
    ["slack", "General - Campus - 27 new items - Slack", 27],
    ["slack", "Slack | ! Dispatch | 1 new item", 1],
    ["slack", "General - 27 novos itens - Campus - Slack", 27],
    ["slack", "27 new items - Campus - Slack", null],
    ["slack", "#project (27) | Slack", null],
    ["slack", "(27) | Slack", null],
    ["slack", "(27) Campus Wiki", null],
    ["slack", "(27+) General | Slack", null],
  ];
  for (const [kind, title, expected] of cases) assert.equal(titleCount(kind, title), expected, title);
});

test("a known zero remains visible in a partial total; an anonymous count is never added", () => {
  const known = { kind: "proton", identity: "27", count: 0 };
  const unknown = { kind: "gmail", identity: null, count: 27 };
  const partial = aggregate([known, unknown], settings());
  assert.equal(partial.hasCount, true);
  assert.equal(partial.total, 0);
  assert.equal(partial.partial, true);
  assert.equal(aggregate([known], settings()).partial, false);
  assert.equal(aggregate([unknown], settings()).hasCount, false);
});

test("deduplicates tabs and threads without coalescing three Gmail accounts", async () => {
  const gmail = await Promise.all(["a", "b", "c"].map(async (name, index) => {
    const identity = `${name}@example.test`;
    return { kind: "gmail", identity, count: 27, tabId: index, key: await accountKey(identity) };
  }));
  const row = { ids: ["thread-27"], category: "primary" };
  const entries = [
    { ...gmail[0], rows: [row, { ids: ["thread-270"], category: "social" }] },
    { ...gmail[0], tabId: 27, count: 28, rows: [row] },
    { ...gmail[1], rows: [row] },
    { ...gmail[2], count: 0 },
    { kind: "gmail", count: 27 },
    { kind: "slack", identity: "T27", count: 27, tabId: 270 },
    { kind: "slack", identity: "T27", count: 27, tabId: 271 },
    { kind: "proton", identity: "27", count: null },
  ];
  const report = aggregate(entries, settings({ categories: ["primary"], excluded: [gmail[1].key] }));
  assert.equal(report.total, 28 + 27);
  assert.equal(report.partial, true);
  assert.equal(report.items.filter((item) => item.kind === "gmail" && item.identity).length, 3);
  assert.equal(report.items[0].tabs.length, 2);
  assert.deepEqual(report.items[0].rows.map(({ ids }) => ids), [["thread-27"]]);
  assert.equal(report.items[1].rows.length, 0);
  assert.equal(report.items[2].count, 0);
});
