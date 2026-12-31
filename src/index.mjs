const KEY = "runtime";
const INIT_KEY = "initialized";
const LOCK_KEY = "refresh_in_flight";
const MAX_BODY = 1024 * 1024;
const REFRESH_EARLY_MS = 5 * 60 * 1000;
const CN_BILLING = "https://www.codebuddy.cn";
const CN_AUTH = "https://copilot.tencent.com";

function safeError(code) {
  const error = new Error(code);
  error.name = "WorkBuddyCheckinError";
  return error;
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function businessDate(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now);
}

function billingTime(now) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(now);
  const fields = Object.fromEntries(parts.filter(p => p.type !== "literal").map(p => [p.type, p.value]));
  return `${fields.year}-${fields.month}-${fields.day} ${fields.hour}:${fields.minute}:${fields.second}`;
}

function parseInitial(raw, requireRevision = false) {
  if (typeof raw !== "string" || !raw) throw safeError("bootstrap_missing");
  let value;
  try { value = JSON.parse(raw); } catch { throw safeError("bootstrap_invalid"); }
  if (!isObject(value) || !["accessToken", "refreshToken", "uid"].every(k => typeof value[k] === "string" && value[k].length > 0)) {
    throw safeError("bootstrap_invalid");
  }
  if (value.uid.length > 128 || /[\r\n]/.test(value.uid)) throw safeError("bootstrap_invalid");
  if ((value.realm !== undefined && value.realm !== "cn") ||
      /(?:^|\.)workbuddy\.ai$/i.test(value.domain ?? "") || value.enterprise_id || value.enterpriseId) {
    throw safeError("unsupported_account");
  }
  const expiresAt = Number(value.expiresAt);
  if (!Number.isSafeInteger(expiresAt) || expiresAt < 1_000_000_000_000) throw safeError("bootstrap_invalid");
  const revision = Number(value.revision ?? (requireRevision ? NaN : 1));
  if (!Number.isSafeInteger(revision) || revision < 1) throw safeError("bootstrap_invalid");
  return {
    accessToken: value.accessToken,
    refreshToken: value.refreshToken,
    expiresAt,
    uid: value.uid,
    domain: typeof value.domain === "string" ? value.domain : "",
    deviceToken: typeof value.deviceToken === "string" ? value.deviceToken : "",
    realm: "cn",
    revision,
  };
}

function headers(session, { refresh = false } = {}) {
  const h = {
    Accept: "application/json",
    "Content-Type": "application/json",
    "X-CodeBuddy-Request": "1",
    "Accept-Language": "zh-CN",
    Authorization: `Bearer ${session.accessToken}`,
  };
  if (session.uid) h["X-User-Id"] = session.uid;
  if (session.domain) h["X-Domain"] = session.domain;
  if (session.deviceToken) h["X-Device-Token"] = session.deviceToken;
  if (refresh) {
    delete h.Authorization;
    h["X-Requested-With"] = "XMLHttpRequest";
    h.Origin = CN_BILLING;
    h.Referer = CN_BILLING + "/";
    h["X-Refresh-Token"] = session.refreshToken;
    h["X-Auth-Refresh-Source"] = "plugin";
  }
  return h;
}

async function readJSON(response, allowAlready = false) {
  if (response.status === 401) throw safeError("reauthorization_required");
  if (response.status === 403) throw safeError("permission_denied");
  let text;
  try { text = await response.text(); } catch { throw safeError("upstream_read_failed"); }
  if (text.length > MAX_BODY) throw safeError("upstream_response_too_large");
  let body;
  try { body = JSON.parse(text); } catch { throw safeError("upstream_invalid_json"); }
  const msg = typeof body?.msg === "string" ? body.msg.toLowerCase() : "";
  if (allowAlready && [200, 400].includes(response.status) &&
      body?.code === 10001 && msg.trim() === "今天已签到") {
    throw safeError("already_checked_in");
  }
  if (response.status < 200 || response.status >= 300) throw safeError(`upstream_http_${response.status}`);
  if (!isObject(body) || !Number.isInteger(body.code)) throw safeError("upstream_invalid_json");
  if (body.code !== 0) throw safeError("upstream_business_error");
  return body;
}

export class WorkBuddyCheckin {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.serial = Promise.resolve();
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method !== "POST" || url.pathname !== "/internal/run") return new Response("Not found", { status: 404 });
    return this.exclusive(async () => {
      try {
        const result = await this.run();
        return Response.json({ status: result.status, date: result.date, balance: result.balance ?? null });
      } catch (err) {
        const code = err?.name === "WorkBuddyCheckinError" ? err.message : "operation_failed";
        console.log(JSON.stringify({ event: "workbuddy_checkin", status: "failed", error: code, date: businessDate() }));
        return Response.json({ status: "failed", error: code }, { status: 503 });
      }
    });
  }

  async exclusive(fn) {
    const previous = this.serial;
    let release;
    this.serial = new Promise(resolve => { release = resolve; });
    await previous;
    try { return await fn(); } finally { release(); }
  }

  async session() {
    if (!(await this.state.storage.get(INIT_KEY))) {
      const initial = parseInitial(this.env.INITIAL_SESSION);
      await this.state.storage.put({ [KEY]: initial, [INIT_KEY]: true, bootstrap_revision: initial.revision });
      console.log(JSON.stringify({ event: "workbuddy_session", status: "initialized" }));
    }
    const lock = await this.state.storage.get(LOCK_KEY);
    if (this.env.REAUTH_SESSION) {
      const replacement = parseInitial(this.env.REAUTH_SESSION, true);
      const [current, revision] = await Promise.all([
        this.state.storage.get(KEY), this.state.storage.get("bootstrap_revision"),
      ]);
      if (!current || replacement.uid !== current.uid) throw safeError("reauthorization_account_mismatch");
      if (replacement.revision > revision) {
        await this.state.storage.transaction(async txn => {
          await txn.put(KEY, replacement);
          await txn.put("bootstrap_revision", replacement.revision);
          await txn.delete(LOCK_KEY);
        });
        console.log(JSON.stringify({ event: "workbuddy_session", status: "reauthorized" }));
        return replacement;
      }
    }
    if (lock) throw safeError("refresh_outcome_ambiguous_reauthorization_required");
    const session = await this.state.storage.get(KEY);
    if (!session || !session.accessToken || !session.refreshToken) throw safeError("session_unavailable_reauthorization_required");
    return session;
  }

  async upstream(url, init, allowAlready = false) {
    let response;
    try { response = await fetch(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(20000) }); }
    catch { throw safeError("upstream_network_error"); }
    if (response.status >= 300 && response.status < 400) throw safeError("upstream_redirect_rejected");
    return readJSON(response, allowAlready);
  }

  async refresh(session) {
    // A persistent marker must be written before contacting the rotating endpoint.
    // Any restart/replay after this point fails closed instead of reusing the old token.
    await this.state.storage.put(LOCK_KEY, { startedAt: Date.now(), uid: session.uid });
    const result = await this.upstream(`${CN_AUTH}/v2/plugin/auth/token/refresh`, {
      method: "POST", headers: headers(session, { refresh: true }),
    });
    const data = result.data;
    if (!isObject(data) || typeof data.accessToken !== "string" || !data.accessToken) {
      throw safeError("refresh_response_invalid_reauthorization_required");
    }
    const rotated = {
      ...session,
      accessToken: data.accessToken,
      refreshToken: typeof data.refreshToken === "string" && data.refreshToken ? data.refreshToken : session.refreshToken,
      expiresAt: Number(data.expiresIn) > 0 && Number(data.expiresIn) < 315360000
        ? Date.now() + Number(data.expiresIn) * 1000 : session.expiresAt,
      domain: typeof data.domain === "string" && data.domain ? data.domain : session.domain,
    };
    // Commit rotated credentials and clear the in-flight marker in one storage transaction.
    await this.state.storage.transaction(async txn => {
      await txn.put(KEY, rotated);
      await txn.delete(LOCK_KEY);
    });
    return rotated;
  }

  async ensureFresh(session) {
    if (session.expiresAt > Date.now() + REFRESH_EARLY_MS) return session;
    return this.refresh(session);
  }

  async billing(session, path, body, allowAlready = false) {
    return this.upstream(`${CN_BILLING}/v2${path}`, {
      method: "POST", headers: headers(session), body: JSON.stringify(body),
    }, allowAlready);
  }

  async run() {
    const date = businessDate();
    const previous = await this.state.storage.get("last_run");
    if (previous?.date === date && previous.status === "complete") return { status: "already_processed", date, balance: previous.balance };
    if (previous?.date === date && previous.status === "in_flight") throw safeError("checkin_outcome_ambiguous_no_replay");
    const session = await this.ensureFresh(await this.session());

    // Keep the marker if the request outcome is unknown.
    await this.state.storage.put("last_run", { date, status: "in_flight" });
    let checkinStatus = "success";
    try {
      await this.billing(session, "/billing/meter/daily-checkin", {}, true);
    } catch (err) {
      if (err.message === "already_checked_in") checkinStatus = "already_checked_in";
      else {
        if (["reauthorization_required", "permission_denied"].includes(err.message) || /^upstream_http_4\d\d$/.test(err.message) || err.message === "upstream_business_error") {
          await this.state.storage.put("last_run", { date, status: "rejected" });
        }
        throw err;
      }
    }
    const complete = { date, status: "complete", checkin: checkinStatus };
    await this.state.storage.put("last_run", complete);
    let balance = null;
    try {
      const result = await this.billing(session, "/billing/meter/get-user-resource", {
        PageNumber: 1, PageSize: 100, ProductCode: "p_tcaca", Status: [0, 3],
        PackageEndTimeRangeBegin: billingTime(new Date()),
        PackageEndTimeRangeEnd: billingTime(new Date(Date.now() + 101 * 365 * 24 * 60 * 60 * 1000)),
      });
      const accounts = result?.data?.Response?.Data?.Accounts;
      if (!Array.isArray(accounts)) throw safeError("balance_response_invalid");
      balance = Math.max(0, accounts.reduce((sum, item) => sum + remaining(item), 0));
    } catch {
      console.log(JSON.stringify({ event: "workbuddy_balance", date, status: "unavailable" }));
    }
    if (balance !== null) await this.state.storage.put("last_run", { ...complete, balance });
    console.log(JSON.stringify({ event: "workbuddy_checkin", date, status: checkinStatus }));
    return { status: checkinStatus, date, balance };
  }
}

function remaining(item) {
  const size = item?.CycleCapacitySize;
  if (size > 0) {
    const remain = Math.max(0, Math.min(size, item.CycleCapacityRemain ?? 0));
    const used = item.CycleCapacityUsed ?? 0;
    return used > size - remain && used <= size ? size - used : remain;
  }
  return Number.isFinite(item?.CapacityRemain) ? item.CapacityRemain : 0;
}

export default {
  async fetch() { return new Response("Not found", { status: 404 }); },
  async scheduled(_event, env) {
    const id = env.CHECKIN.idFromName("own-account");
    const response = await env.CHECKIN.get(id).fetch("https://do.internal/internal/run", { method: "POST" });
    if (!response.ok) throw safeError("workbuddy_scheduled_invocation_failed");
  },
};
