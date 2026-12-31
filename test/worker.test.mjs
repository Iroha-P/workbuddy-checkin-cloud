import test from "node:test";
import assert from "node:assert/strict";
import worker, { WorkBuddyCheckin } from "../src/index.mjs";

class Storage {
  values = new Map();
  async get(key) {
    if (Array.isArray(key)) return Object.fromEntries(key.filter(k => this.values.has(k)).map(k => [k, this.values.get(k)]));
    return this.values.get(key);
  }
  async put(key, value) {
    if (typeof key === "object") for (const [k, v] of Object.entries(key)) this.values.set(k, structuredClone(v));
    else this.values.set(key, structuredClone(value));
  }
  async delete(key) { return this.values.delete(key); }
  async transaction(fn) { return fn(this); }
}

function makeState() {
  const storage = new Storage();
  return { storage, blockConcurrencyWhile: fn => fn() };
}

const sessionSecret = JSON.stringify({
  accessToken: "synthetic-access", refreshToken: "synthetic-refresh",
  expiresAt: Date.now() + 24 * 60 * 60 * 1000, uid: "synthetic-account", revision: 1,
});

test("public Worker exposes no HTTP route", async () => {
  const response = await worker.fetch(new Request("https://worker.example/anything"), {});
  assert.equal(response.status, 404);
});

test("synthetic daily check-in and balance run once per Shanghai date", async t => {
  const state = makeState();
  const env = { INITIAL_SESSION: sessionSecret };
  const originalFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, init) => {
    seen.push({ url: String(url), init });
    const payload = String(url).endsWith("daily-checkin")
      ? { code: 0, data: {} }
      : { code: 0, data: { Response: { Data: { Accounts: [{ CycleCapacitySize: 20, CycleCapacityRemain: 18, CycleCapacityUsed: 3, CapacityRemain: 99 }, { CapacityRemain: 3 }] } } } };
    return Response.json(payload);
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const object = new WorkBuddyCheckin(state, env);
  const first = await object.fetch(new Request("https://do/internal/run", { method: "POST" }));
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), { status: "success", date: (await state.storage.get("last_run")).date, balance: 20 });
  assert.equal(seen.length, 2);
  assert.match(seen[0].url, /\/v2\/billing\/meter\/daily-checkin$/);
  assert.equal(seen[0].init.headers.Authorization, "Bearer synthetic-access");
  assert.equal(seen[0].init.headers["X-CodeBuddy-Request"], "1");

  await object.fetch(new Request("https://do/internal/run", { method: "POST" }));
  assert.equal(seen.length, 2, "same-date duplicate must not call upstream");
  assert.equal((await state.storage.get("initialized")), true);
});

test("refresh marker is persisted before remote rotation and ambiguity fails closed", async t => {
  const state = makeState();
  const env = { INITIAL_SESSION: JSON.stringify({
    accessToken: "synthetic-access", refreshToken: "synthetic-refresh", expiresAt: Date.now() - 1,
    uid: "synthetic-account", revision: 1,
  }) };
  const originalFetch = globalThis.fetch;
  let sawMarker = false;
  let refreshUrl = "";
  globalThis.fetch = async url => {
    refreshUrl = String(url);
    sawMarker = Boolean(await state.storage.get("refresh_in_flight"));
    throw new TypeError("synthetic transport loss");
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  const object = new WorkBuddyCheckin(state, env);
  const first = await object.fetch(new Request("https://do/internal/run", { method: "POST" }));
  assert.equal(first.status, 503);
  assert.equal(sawMarker, true);
  assert.equal(refreshUrl, "https://copilot.tencent.com/v2/plugin/auth/token/refresh");
  assert.equal((await state.storage.get("refresh_in_flight")).uid, "synthetic-account");

  const blocked = await object.fetch(new Request("https://do/internal/run", { method: "POST" }));
  assert.equal(blocked.status, 503);
  assert.equal((await blocked.json()).error, "refresh_outcome_ambiguous_reauthorization_required");
});

test("source-aligned already-checked-in error is idempotent success", async t => {
  const state = makeState();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => String(url).endsWith("daily-checkin")
    ? Response.json({ code: 10001, msg: "今天已签到" }, { status: 400 })
    : Response.json({ code: 0, data: { Response: { Data: { Accounts: [] } } } });
  t.after(() => { globalThis.fetch = originalFetch; });
  const response = await new WorkBuddyCheckin(state, { INITIAL_SESSION: sessionSecret })
    .fetch(new Request("https://do/internal/run", { method: "POST" }));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).status, "already_checked_in");
});

test("fresh same-account higher revision recovers ambiguous refresh without old-token replay", async t => {
  const state = makeState();
  await state.storage.put({
    initialized: true,
    runtime: { accessToken: "old-a", refreshToken: "old-r", expiresAt: 1, uid: "synthetic-account", realm: "cn", revision: 1 },
    bootstrap_revision: 1,
    refresh_in_flight: { startedAt: Date.now(), uid: "synthetic-account" },
  });
  const env = { REAUTH_SESSION: JSON.stringify({
    accessToken: "fresh-a", refreshToken: "fresh-r", expiresAt: Date.now() + 86400000,
    uid: "synthetic-account", revision: 2,
  }) };
  const object = new WorkBuddyCheckin(state, env);
  const session = await object.session();
  assert.equal(session.accessToken, "fresh-a");
  assert.equal(session.refreshToken, "fresh-r");
  assert.equal(await state.storage.get("refresh_in_flight"), undefined);
  assert.equal(await state.storage.get("bootstrap_revision"), 2);
  t.after(() => { env.REAUTH_SESSION = ""; });
});

test("same-day uncertain check-in is not replayed", async t => {
  const state = makeState();
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  await state.storage.put({
    initialized: true,
    runtime: { accessToken: "synthetic-access", refreshToken: "synthetic-refresh", expiresAt: Date.now() + 86400000, uid: "synthetic-account", realm: "cn" },
    last_run: { date, status: "in_flight" },
  });
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return Response.json({ code: 0, data: {} }); };
  t.after(() => { globalThis.fetch = originalFetch; });
  const response = await new WorkBuddyCheckin(state, {}).fetch(new Request("https://do/internal/run", { method: "POST" }));
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "checkin_outcome_ambiguous_no_replay");
  assert.equal(calls, 0);
});

test("network loss during POST preserves the check-in marker across instances", async t => {
  const state = makeState();
  const env = { INITIAL_SESSION: sessionSecret };
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new TypeError("synthetic timeout"); };
  t.after(() => { globalThis.fetch = originalFetch; });
  const request = new Request("https://do/internal/run", { method: "POST" });
  assert.equal((await new WorkBuddyCheckin(state, env).fetch(request)).status, 503);
  const retry = await new WorkBuddyCheckin(state, env).fetch(request);
  assert.equal((await retry.json()).error, "checkin_outcome_ambiguous_no_replay");
  assert.equal(calls, 1);
});

test("balance failure preserves a confirmed check-in", async t => {
  const state = makeState();
  const env = { INITIAL_SESSION: sessionSecret };
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async url => {
    calls++;
    if (String(url).endsWith("daily-checkin")) return Response.json({ code: 0 });
    throw new TypeError("synthetic balance timeout");
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  const request = new Request("https://do/internal/run", { method: "POST" });
  const object = new WorkBuddyCheckin(state, env);
  const result = await (await object.fetch(request)).json();
  assert.equal(result.status, "success");
  assert.equal(result.balance, null);
  assert.equal((await (await object.fetch(request)).json()).status, "already_processed");
  assert.equal(calls, 2);
});


for (const [status, msg, error] of [
  [401, "Session already expired", "reauthorization_required"],
  [403, "今天已签到", "permission_denied"],
  [400, "未确认是否已签到", "upstream_http_400"],
  [200, "already expired", "upstream_business_error"],
]) {
  test("reject misleading check-in result " + status, async t => {
    const state = makeState();
    const object = new WorkBuddyCheckin(state, { INITIAL_SESSION: sessionSecret });
    t.mock.method(globalThis, "fetch", async () => Response.json({code:10001, msg}, {status}));
    await assert.rejects(object.run(), {message:error});
    assert.equal((await state.storage.get("last_run")).status, "rejected");
  });
}
