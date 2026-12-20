"use strict";
const https = require("https");
const { log } = require("./util");
module.exports = function createPtz(cfg) {
  const UNVR = (cfg.unvrUrl || "").replace(/\/+$/, "");
  const agent = new https.Agent({ rejectUnauthorized: false, keepAlive: true });
  let cookie = null, csrf = null, loginAt = 0, loginBlockedUntil = 0;
  const watchdogs =  new Map();
  const homeTimers =  new Map();
  const HOME_AFTER_MS = 12e4;
  const configured = Boolean(UNVR && cfg.user && cfg.pass);
  function call(method, path, body) {
    return new Promise((resolve) => {
      const data = body === void 0 ? null : Buffer.from(JSON.stringify(body));
      const headers = { Accept: "application/json" };
      if (data) {
        headers["Content-Type"] = "application/json";
        headers["Content-Length"] = data.length;
      }
      if (cookie) headers.Cookie = cookie;
      if (csrf) headers["X-CSRF-Token"] = csrf;
      const r = https.request(UNVR + path, { method, headers, agent, timeout: 6e3 }, (res) => {
        let b = "";
        res.on("data", (c) => {
          b += c;
        });
        res.on("end", () => {
          const sc = res.headers["set-cookie"];
          if (sc) cookie = sc.map((c) => c.split(";")[0]).join("; ");
          csrf = res.headers["x-updated-csrf-token"] || res.headers["x-csrf-token"] || csrf;
          let j = null;
          try {
            j = b ? JSON.parse(b) : null;
          } catch (_) {
            j = b;
          }
          resolve({ status: res.statusCode, body: j });
        });
      });
      r.on("timeout", () => r.destroy(new Error("timeout")));
      r.on("error", (e) => resolve({ status: 0, body: e.message }));
      if (data) r.write(data);
      r.end();
    });
  }
  async function login() {
    if (Date.now() < loginBlockedUntil) return false;
    if (Date.now() - loginAt < 5e3 && cookie) return true;
    cookie = null;
    csrf = null;
    loginAt = Date.now();
    const r = await call("POST", "/api/auth/login", { username: cfg.user, password: cfg.pass, rememberMe: true });
    if (r.status === 429) {
      loginBlockedUntil = Date.now() + 6e4;
      log("ptz: login rate-limited, backing off 60 s");
      return false;
    }
    if (r.status !== 200) {
      log("ptz: login failed " + r.status);
      return false;
    }
    return true;
  }
  async function api(method, path, body) {
    if (!configured) return { status: 503, body: "not configured" };
    if (!cookie && !await login()) return { status: 503, body: "login unavailable" };
    let r = await call(method, "/proxy/protect/api" + path, body);
    if (r.status === 401 || r.status === 403) {
      if (await login()) r = await call(method, "/proxy/protect/api" + path, body);
    }
    return r;
  }
  const clamp = (v) => Math.max(-1e3, Math.min(1e3, Math.round(+v || 0)));
  function arm(id, ms) {
    clearTimeout(watchdogs.get(id));
    watchdogs.set(id, setTimeout(() => {
      watchdogs.delete(id);
      stop(id);
    }, ms));
  }
  function armHome(id) {
    clearTimeout(homeTimers.get(id));
    homeTimers.set(id, setTimeout(() => {
      homeTimers.delete(id);
      log("ptz: idle 2 min - returning " + id + " home");
      home(id);
    }, HOME_AFTER_MS));
  }
  async function move(id, x, y, z) {
    const payload = { x: clamp(x), y: clamp(y), z: clamp(z) };
    arm(id, 800);
    armHome(id);
    const r = await api("POST", "/cameras/" + id + "/move", { type: "continuous", payload });
    return { ok: r.status === 200, status: r.status };
  }
  async function stop(id) {
    clearTimeout(watchdogs.get(id));
    watchdogs.delete(id);
    const r = await api("POST", "/cameras/" + id + "/move", { type: "continuous", payload: { x: 0, y: 0, z: 0 } });
    return { ok: r.status === 200, status: r.status };
  }
  async function home(id) {
    clearTimeout(homeTimers.get(id));
    homeTimers.delete(id);
    await stop(id);
    const r = await api("POST", "/cameras/" + id + "/ptz/goto/-1");
    return { ok: r.status >= 200 && r.status < 300, status: r.status };
  }
  async function position(id) {
    const r = await api("GET", "/cameras/" + id + "/ptz/position");
    return r.status === 200 ? r.body : null;
  }
  return { configured, move, stop, home, position };
};
