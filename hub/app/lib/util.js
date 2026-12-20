"use strict";
const fs = require("fs");
const path = require("path");
const http = require("http");
const https = require("https");
const insecureAgent = new https.Agent({ rejectUnauthorized: false });
function log(tag, ...a) {
  console.log(( new Date()).toISOString(), "[" + tag + "]", ...a);
}
function request(url, { method = "GET", headers = {}, body = null, timeout = 1e4, insecure = false } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === "https:" ? https : http;
    const req = lib.request(u, { method, headers, timeout, agent: insecure ? insecureAgent : void 0 }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("timeout " + u.host)));
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}
async function getJson(url, opts = {}) {
  const r = await request(url, { ...opts, headers: { Accept: "application/json", ...opts.headers || {} } });
  if (r.status < 200 || r.status >= 300) throw new Error("HTTP " + r.status + " " + new URL(url).pathname);
  return JSON.parse(r.body.toString("utf8"));
}
async function postJson(url, data, opts = {}) {
  const body = Buffer.from(JSON.stringify(data));
  const r = await request(url, {
    ...opts,
    method: "POST",
    body,
    headers: { "Content-Type": "application/json", "Content-Length": body.length, ...opts.headers || {} }
  });
  if (r.status < 200 || r.status >= 300) throw new Error("HTTP " + r.status + " " + new URL(url).pathname);
  const t = r.body.toString("utf8");
  return t ? JSON.parse(t) : {};
}
function readConfig(dir, name, fallbackDir) {
  for (const d of [dir, fallbackDir]) {
    if (!d) continue;
    const f = path.join(d, name);
    try {
      if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, "utf8"));
    } catch (e) {
      log("config", "bad JSON in " + f + ": " + e.message);
    }
  }
  return null;
}
function londonYmd(d =  new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: process.env.TZ || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}
const lastFail = {};
function every(tag, ms, fn) {
  const run = () => Promise.resolve().then(fn).then(() => {
    if (lastFail[tag]) log(tag, "recovered");
    lastFail[tag] = null;
  }).catch((e) => {
    const msg = /Invalid URL|Failed to parse URL/.test(e.message) ? "not configured (skipping until it is set)" : "failed: " + e.message;
    if (lastFail[tag] !== msg) log(tag, msg + (lastFail[tag] === undefined || lastFail[tag] === null ? "" : " (repeats are not logged)"));
    lastFail[tag] = msg;
  });
  run();
  return setInterval(run, ms);
}
module.exports = { log, request, getJson, postJson, readConfig, londonYmd, every, insecureAgent };
