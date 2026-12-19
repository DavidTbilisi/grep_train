import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSyncCode, startAction, createSync } from "../js/account-sync.js";
import { exportProgress } from "../js/progress-io.js";
import { newLearner } from "../js/learner.js";

const CODE = "https://school.example/api/grep-train/progress|tok123";

test("parseSyncCode splits the API URL from the token", () => {
  assert.deepEqual(parseSyncCode(` ${CODE} `), { url: "https://school.example/api/grep-train/progress", token: "tok123" });
  for (const bad of ["", "tok123", "|tok", "https://x.example|", "ftp://x.example|t", "not a url|t"]) {
    assert.equal(parseSyncCode(bad), null, bad);
  }
});

test("startAction keeps the newer copy", () => {
  const at = (iso) => ({ exportedAt: iso });
  const t = Date.parse("2026-12-19T10:00:00.000Z");
  assert.equal(startAction(t, null), "push");
  assert.equal(startAction(null, at("2026-12-19T09:00:00.000Z")), "pull");
  assert.equal(startAction(t, at("2026-12-19T11:00:00.000Z")), "pull");
  assert.equal(startAction(t, at("2026-12-19T09:00:00.000Z")), "push");
  assert.equal(startAction(t, at("2026-12-19T10:00:00.000Z")), "none");
});

// A fake account server: one stored export, newer-wins like the school API.
function setup({ remote = null, status = null } = {}) {
  const store = new Map([["grepMasterSyncCode", CODE]]);
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  const server = { data: remote, calls: [] };
  const fetch = async (url, { method, headers, body }) => {
    server.calls.push({ method, auth: headers.Authorization });
    const reply = (code, data) => ({ status: code, ok: code < 300, json: async () => data });
    if (status) return reply(status, {});
    if (method === "GET") return server.data ? reply(200, server.data) : reply(204);
    const incoming = JSON.parse(body);
    if (server.data && Date.parse(server.data.exportedAt) > Date.parse(incoming.exportedAt)) return reply(409, server.data);
    server.data = incoming;
    return reply(204);
  };
  let learner = newLearner();
  const applied = [];
  const statuses = [];
  const sync = createSync({
    storage, fetch, pushDelay: 0,
    getLearner: () => learner,
    applyRemote: (l) => { learner = l; applied.push(l); sync.markSaved(); },
    onStatus: (text, kind) => statuses.push([text, kind]),
  });
  return { sync, store, server, applied, statuses, setLearner: (l) => (learner = l) };
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

test("first sync uploads the local progress (the one-time import)", async () => {
  const { sync, server, store } = setup();
  store.set("grepMasterSavedAt", String(Date.parse("2026-12-19T10:00:00.000Z")));
  await sync.start();
  assert.equal(server.data.exportedAt, "2026-12-19T10:00:00.000Z");
  assert.equal(server.calls[0].auth, "Bearer tok123");
});

test("a newer account copy replaces the local one, without re-uploading it", async () => {
  const other = newLearner();
  other.practice.points = 99;
  const { sync, server, applied, store } = setup({ remote: exportProgress(other, Date.parse("2026-12-19T12:00:00.000Z")) });
  store.set("grepMasterSavedAt", String(Date.parse("2026-12-19T10:00:00.000Z")));
  await sync.start();
  await tick();
  assert.equal(applied[0].practice.points, 99);
  assert.equal(store.get("grepMasterSavedAt"), String(Date.parse("2026-12-19T12:00:00.000Z")));
  assert.deepEqual(server.calls.map((c) => c.method), ["GET"]);
});

test("a save uploads; a 409 brings the other device's newer copy", async () => {
  const other = newLearner();
  other.practice.points = 7;
  const { sync, server, applied } = setup({ remote: exportProgress(other, Date.parse("2026-12-19T12:00:00.000Z")) });
  sync.markSaved(Date.parse("2026-12-19T11:00:00.000Z"));
  await tick();
  assert.deepEqual(server.calls.map((c) => c.method), ["PUT"]);
  assert.equal(applied[0].practice.points, 7);

  sync.markSaved(Date.parse("2026-12-19T13:00:00.000Z"));
  await tick();
  assert.equal(server.data.exportedAt, "2026-12-19T13:00:00.000Z");
});

test("problems are reported, never thrown", async () => {
  const { sync, statuses } = setup({ status: 402 });
  await sync.start();
  assert.match(statuses.at(-1)[0], /plan isn't active/);

  const { sync: s2, statuses: st2 } = setup();
  await s2.connect("garbage");
  assert.equal(st2.at(-1)[1], "error");
});

test("without a code nothing is sent", async () => {
  const { sync, store, server } = setup();
  sync.disconnect();
  assert.equal(store.has("grepMasterSyncCode"), false);
  await sync.start();
  sync.markSaved();
  await tick();
  assert.equal(server.calls.length, 0);
});
