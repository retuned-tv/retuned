"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");
const { log, readConfig } = require("./lib/util");
const E = process.env;
const PORT = +(E.PORT || 4600);
const DATA_DIR = E.DATA_DIR || path.join(__dirname, "data");
const CONFIG_DIR = E.CONFIG_DIR || path.join(__dirname, "..", "config");
const CONFIG_DEFAULT = path.join(__dirname, "config-default");
const WEB_DIR = E.WEB_DIR || "";
const VERSION = require("./package.json").version;
const BRAND = E.BRAND_NAME || "[re]tuned";
fs.mkdirSync(DATA_DIR, { recursive: true });
const cfgCache = {};
function conf(name, dflt) {
  const c = cfgCache[name];
  if (c && Date.now() - c.at < 1e4) return c.v;
  const v = readConfig(CONFIG_DIR, name, CONFIG_DEFAULT) || dflt;
  cfgCache[name] = { at: Date.now(), v };
  return v;
}
const PUBLIC_BASE = (E.PUBLIC_BASE_URL || "").replace(/\/+$/, "");
const TRANSCODER_URL = (E.TRANSCODER_URL || "").replace(/\/+$/, "");
const GO2RTC_URL = (E.GO2RTC_URL || "").replace(/\/+$/, "");
const guide = require("./lib/guide")({
  dataDir: DATA_DIR,
  channels: conf("channels.json", []),
  freeviewNid: E.FREEVIEW_NID,
  xmltvUrl: E.XMLTV_URL || "",
  publicBase: PUBLIC_BASE,
  skyBouquet: E.SKY_BOUQUET,
  skySubBouquet: E.SKY_SUB_BOUQUET
});
const plex = require("./lib/plex")({
  dataDir: DATA_DIR,
  plexUrl: E.PLEX_URL || "",
  plexToken: E.PLEX_TOKEN || "",
  publicBase: PUBLIC_BASE,
  posterSections: (E.PLEX_POSTER_SECTIONS || "26,24").split(",").map(Number),
  recentSections: (E.PLEX_RECENT_SECTIONS || "26,24").split(",").map(Number),
  excludeSections: (E.PLEX_EXCLUDE_SECTIONS || "").split(",").filter(Boolean).map(Number),
  seasonal: () => conf("seasonal.json", { rules: [] })
});
const classics = require("./lib/classics")({
  dataDir: DATA_DIR,
  plexUrl: E.PLEX_URL || "",
  plexToken: E.PLEX_TOKEN || "",
  plex,
  config: () => conf("classics.json", null),
  publicBase: PUBLIC_BASE
});
const cams = require("./lib/cameras")({ unvrUrl: E.UNVR_URL, unvrKey: E.UNVR_API_KEY, publicBase: PUBLIC_BASE, cameras: () => conf("cameras.json", []) });
const ptz = require("./lib/ptz")({ unvrUrl: E.UNVR_URL, user: E.UNVR_USER, pass: E.UNVR_PASS });
const home = require("./lib/home")({
  haUrl: E.HA_URL,
  haToken: E.HA_TOKEN,
  inputsArmed: E.INPUTS_ARMED === "true",
  haTiles: () => conf("ha-tiles.json", []),
  inputs: () => conf("inputs.json", []),
  runAction: (a) => cinema.action(a),
  actionState: (a) => cinema.actionState(a),
  dataDir: DATA_DIR
});
const cinema = require("./lib/cinema")({ haUrl: E.HA_URL, haToken: E.HA_TOKEN, plexUrl: E.PLEX_URL || "", plexToken: E.PLEX_TOKEN || "", dataDir: DATA_DIR, config: () => conf("cinema.json", {}) });
const misc = require("./lib/misc")({
  owmKey: E.OPENWEATHER_API_KEY,
  lat: E.TOWN_LATITUDE || "",
  lon: E.TOWN_LONGITUDE || "",
  weatherkit: { teamId: E.WEATHERKIT_TEAM_ID, keyId: E.WEATHERKIT_KEY_ID, serviceId: E.WEATHERKIT_SERVICE_ID, keyB64: E.WEATHERKIT_PRIVATE_KEY_B64 },
  town: E.TOWN_NAME || "",
  kumaUrl: E.KUMA_URL || "",
  kumaSlug: E.KUMA_SLUG || "",
  criticalMonitors: (E.CRITICAL_MONITORS || "").split(",").filter(Boolean)
});
const music = require("./lib/music")({ dataDir: DATA_DIR, teamId: E.MUSICKIT_TEAM_ID, keyId: E.MUSICKIT_KEY_ID, keyB64: E.MUSICKIT_PRIVATE_KEY_B64, storefront: E.MUSICKIT_STOREFRONT });
const musicAccounts = { "": music };
function musicOf(q) {
  const room = q && q.get && q.get("room") || "";
  const p = room ? profileFor(room) : null;
  const acc = p && p.id === room && /^[a-z0-9-]{2,20}$/.test(p.musicAccount || "") ? p.musicAccount : "";
  if (!musicAccounts[acc]) {
    const d = path.join(DATA_DIR, "music-accounts", acc);
    fs.mkdirSync(d, { recursive: true });
    musicAccounts[acc] = require("./lib/music")({ dataDir: d, teamId: E.MUSICKIT_TEAM_ID, keyId: E.MUSICKIT_KEY_ID, keyB64: E.MUSICKIT_PRIVATE_KEY_B64, storefront: E.MUSICKIT_STOREFRONT });
  }
  return musicAccounts[acc];
}
setTimeout(() => music.row(conf("music.json", {})), 2e3);
const roomWx = {};
const wxPlace = (room) => {
  const c = conf("weather.json", {});
  return room && c && c[room] && c[room].lat != null ? c[room] : null;
};
function refreshRoomWeather() {
  const c = conf("weather.json", {}) || {};
  for (const room of Object.keys(c)) {
    const pl = c[room];
    if (!pl || pl.lat == null) continue;
    const k = pl.lat + "," + pl.lon;
    const s = roomWx[k] || (roomWx[k] = { data: null, wk: require("./lib/weatherkit")({
      teamId: E.WEATHERKIT_TEAM_ID,
      keyId: E.WEATHERKIT_KEY_ID,
      serviceId: E.WEATHERKIT_SERVICE_ID,
      keyB64: E.WEATHERKIT_PRIVATE_KEY_B64,
      lat: pl.lat,
      lon: pl.lon,
      town: pl.town || room,
      country: pl.country || "GB",
      tz: pl.tz || process.env.TZ || "UTC"
    }) });
    if (s.busy || !s.wk.configured()) continue;
    s.busy = true;
    s.wk.fetchNow().then((d) => {
      if (d) s.data = d;
    }).catch((e) => log("weather", room + " (" + (pl.town || k) + "): " + e.message)).finally(() => {
      s.busy = false;
    });
  }
}
setTimeout(refreshRoomWeather, 3e3);
setInterval(refreshRoomWeather, 5 * 6e4);
function weatherFor(room) {
  const pl = wxPlace(room);
  if (!pl) return misc.weather();
  const s = roomWx[pl.lat + "," + pl.lon];
  return s ? s.data : null;
}
function send(res, code, obj, extra = {}) {
  const body = Buffer.from(JSON.stringify(obj));
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": body.length,
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
    ...extra,
    ...PUBLIC_BASE ? { "X-Retuned-Base": PUBLIC_BASE, "Access-Control-Expose-Headers": "X-Retuned-Base" } : {}
  });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve) => {
    let b = "";
    req.on("data", (c) => {
      b += c;
      if (b.length > 1e5) req.destroy();
    });
    req.on("end", () => {
      try {
        resolve(b ? JSON.parse(b) : {});
      } catch (_) {
        resolve({});
      }
    });
  });
}
function profileFor(room) {
  const all = conf("profiles.json", { default: "living", profiles: {} });
  const id = all.profiles[room] ? room : all.default;
  return { id, ...all.profiles[id] };
}
function liveInfo(ch) {
  return ch && ch.hdhrChannel && TRANSCODER_URL ? PUBLIC_BASE + "/livetv/ch/" + ch.hdhrChannel + "/index.m3u8" : null;
}
const plCache =  new Map(), plInflight =  new Map();
function proxy(target, req, res, upstreamPath, { cachePlaylists = false } = {}) {
  const t = new URL(target);
  const isPl = cachePlaylists && req.method === "GET" && upstreamPath.split("?")[0].endsWith(".m3u8");
  const go = () => new Promise((resolve, reject) => {
    const p = http.request({
      hostname: t.hostname,
      port: t.port || 80,
      path: upstreamPath,
      method: req.method,
      headers: { ...req.headers, host: t.host },
      timeout: 25e3
    }, (pr2) => {
      if (!isPl) {
        res.writeHead(pr2.statusCode, { ...pr2.headers, "access-control-allow-origin": "*" });
        pr2.pipe(res);
        return resolve();
      }
      const ch = [];
      pr2.on("data", (c) => ch.push(c));
      pr2.on("end", () => resolve({ status: pr2.statusCode, body: Buffer.concat(ch) }));
    });
    p.on("timeout", () => p.destroy(new Error("timeout")));
    p.on("error", reject);
    if (isPl) p.end();
    else req.pipe(p);
  });
  if (!isPl) return go().catch(() => {
    if (!res.headersSent) {
      res.writeHead(502);
      res.end();
    }
  });
  const key = upstreamPath.split("?")[0], hit = plCache.get(key);
  const out = (r) => {
    res.writeHead(r.status, { "Content-Type": "application/vnd.apple.mpegurl", "Cache-Control": "no-cache", "Access-Control-Allow-Origin": "*" });
    res.end(r.body);
  };
  if (hit && Date.now() - hit.at < 300) return out(hit);
  let pr = plInflight.get(key);
  if (!pr) {
    pr = go().then((r) => {
      plInflight.delete(key);
      if (r.status === 200) plCache.set(key, { ...r, at: Date.now() });
      if (plCache.size > 32) plCache.delete(plCache.keys().next().value);
      return r;
    }, (e) => {
      plInflight.delete(key);
      throw e;
    });
    plInflight.set(key, pr);
  }
  return pr.then(out, () => {
    if (!res.headersSent) {
      res.writeHead(502);
      res.end();
    }
  });
}
const routes = [];
const route = (method, re, fn) => routes.push({ method, re, fn });
route("GET", /^\/api\/health$/, (q, res) => send(res, 200, {
  ok: true,
  version: VERSION,
  uptimeS: Math.round(process.uptime()),
  plexMachineId: plex.machineId(),
  protectEvents: cams.eventsConnected(),
  haConfigured: home.configured,
  inputsArmed: E.INPUTS_ARMED === "true",
  transcoder: Boolean(TRANSCODER_URL),
  go2rtc: Boolean(GO2RTC_URL),
  seasonal: plex.seasonalState()
}));
route("GET", /^\/api\/profiles$/, (q, res) => send(res, 200, conf("profiles.json", {})));
route("GET", /^\/api\/profile$/, (q, res) => send(res, 200, profileFor(q.get("room"))));
const radioFor = (p, rc) => (rc.sets || {})[p.id] || rc.stations || [];
let recsFor = () => null;
const brandOf = (p) => (p && (p.brandName || p.brandWord)) || BRAND;
const seasonalFor = (p) => {
  const s = plex.seasonalState();
  return s && s.rule && s.rule.label ? { ...s, rule: { ...s.rule, label: s.rule.label.replace(/\{brand\}/g, brandOf(p)) } } : s;
};
// What is actually set up. The TV hides rows and menu items for anything that is off, so a fresh hub looks clean.
const features = () => ({
  plex: Boolean(E.PLEX_URL && E.PLEX_TOKEN),
  guide: Boolean(E.HDHR_URL || TRANSCODER_URL || E.XMLTV_URL || E.FREEVIEW_NID || home.configured),
  cameras: Boolean(GO2RTC_URL || E.UNVR_URL),
  home: Boolean(home.configured),
  find: Boolean(E.RADARR_URL || E.SONARR_URL),
  games: Boolean(E.GAMES_SERVER_HOST || E.GAMES_PC_HOST || E.GAMES_PC2_HOST || E.GAMES_BOX_READY)
});
route("GET", /^\/api\/bootstrap$/, async (q, res) => {
  const p = profileFor(q.get("room")), ft = features();
  if (p.classics) ft.guide = true;
  const guest = Boolean(p.guest), rc = conf("radio.json", {});
  send(res, 200, {
    profile: p,
    ondeck: p.plexUser ? await plex.ondeckFor(p.plexUser) : plex.ondeck(),
    recent: plex.recent(),
    seasonal: seasonalFor(p),
    weather: weatherFor(q.get("room")),
    status: guest ? null : misc.status(),
    features: ft,
    cameras: guest || !ft.cameras ? [] : cams.list(),
    camActivity: guest ? {} : ft.cameras ? cams.activity() : null,
    ha: guest ? [] : home.tiles(),
    radio: radioFor(p, rc),
    recs: recsFor(p.id),
    music: musicOf(q).row(conf("music.json", {})),
    inputs: guest ? [] : await home.listInputs(p.id),
    generatedAt: ( new Date()).toISOString()
  });
});
route("GET", /^\/api\/events\/since$/, (q, res) => {
  const room = q.get("room"), own = room && profileFor(room).events === "own" && profileFor(room).id === room;
  const evs = q.has("seq") ? cams.since(+q.get("seq") || 0) : [];
  const away = (r) => !!r && profileFor(r).events === "own" && profileFor(r).id === r;
  send(res, 200, { seq: cams.seq(), events: own ? evs.filter((e) => e && e.room === room) : evs.filter((e) => !(e && e.type === "reminder" && away(e.room))) });
});
route("GET", /^\/api\/cameras\/activity$/, (q, res) => send(res, 200, cams.activity()));
route("GET", /^\/api\/guide$/, async (q, res) => {
  const hours = +(q.get("hours") || 12), back = +(q.get("back") || 2), g = guide.snapshot(hours, Boolean(TRANSCODER_URL), back);
  if (!features().guide) { g.channels = []; g.programmes = []; }   // live TV not set up at all: don't show the example channels
  if (q.get("room") && profileFor(q.get("room")).classics) {
    try {
      const now = Date.now(), c = await classics.guide(now - Math.min(Math.max(back, 0), 168) * 36e5, now + Math.min(Math.max(hours, 1), 48) * 36e5);
      g.channels = [{ ...c.channel, number: 1 }, ...g.channels.map((x) => ({ ...x, number: x.number + 1 }))];
      g.programmes = [...c.programmes, ...g.programmes];
    } catch (e) {
      log("classics guide", e.message);
    }
  }
  send(res, 200, g);
});
route("GET", /^\/api\/classics\/logo\.svg$/, (q, res) => {
  res.writeHead(200, { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=86400", "Access-Control-Allow-Origin": "*" });
  res.end(classics.logoSvg());
});
route("GET", /^\/api\/classics\/play$/, async (q, res) => {
  const p = profileFor(q.get("room"));
  try {
    const r = await classics.play({ mode: q.get("mode") || "live", rk: q.get("rk"), atMs: +(q.get("at") || 0), force: q.get("force") === "1", userId: p.plexUser });
    send(res, r.error ? 404 : 200, r);
  } catch (e) {
    send(res, 502, { error: e.message });
  }
});
route("POST", /^\/api\/classics\/watched$/, (q, res) => send(res, 200, classics.addWatch(q.get("room"), q.get("rk"), +(q.get("ms") || 0))));
route("GET", /^\/api\/classics\/watched$/, (q, res) => send(res, 200, classics.watched(q.get("room"))));
route("GET", /^\/api\/classics\/status$/, async (q, res) => send(res, 200, await classics.status()));
route("GET", /^\/api\/classics\/day$/, async (q, res) => send(res, 200, { day: q.get("date"), lines: await classics.day(q.get("date")) }));
route("GET", /^\/api\/programme$/, async (q, res) => {
  if (!q.get("pid") || !q.get("sid")) return send(res, 400, { error: "pid and sid required" });
  send(res, 200, await guide.programme(q.get("pid"), q.get("sid")));
});
route("GET", /^\/api\/epg-img$/, async (q, res) => {
  const r = await guide.epgImage(q.get("u") || "", q.get("f") || "");
  if (!r) {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, { "Content-Type": r.type, "Cache-Control": "public, max-age=86400", "Access-Control-Allow-Origin": "*" });
  res.end(r.body);
});
route("GET", /^\/api\/live\/([\w-]+)\/hls$/, async (q, res, m) => {
  const ch = guide.channelById(m[1]);
  if (!ch) return send(res, 404, { error: "unknown channel" });
  const url = liveInfo(ch);
  const t = url ? await guide.tuners(E.HDHR_URL || "") : null;
  const busy = Boolean(t && t.total && t.inUse >= t.total && !(t.channels || []).includes(String(ch.hdhrChannel)));
  let holders;
  if (busy) {
    let ours = [];
    try {
      const r = await fetch(TRANSCODER_URL + "/status", { signal: AbortSignal.timeout(3e3) });
      ours = ((await r.json()).channels || []).map((c) => String(c.id));
    } catch (_) {
    }
    holders = (t.channels || []).map((v) => {
      const c = guide.channelByHdhr ? guide.channelByHdhr(v) : null;
      return { vct: String(v), name: c ? c.name : "Channel " + v, retuned: ours.includes(String(v)) };
    });
  }
  send(res, 200, {
    url: busy ? null : url,
    channelId: ch.id,
    state: !url ? "no-source" : busy ? "all-tuners-busy" : "ok",
    tuners: t,
    holders,
    coldStartMs: 15e3,
    retry: { attempts: 12, intervalMs: 1500 }
  });
});
route("POST", /^\/api\/live\/([\w-]+)\/release$/, async (q, res, m) => {
  const ch = guide.channelById(m[1]);
  const vct = ch ? ch.hdhrChannel : /^\d+$/.test(m[1]) ? m[1] : null;
  if (!vct || !TRANSCODER_URL) return send(res, 200, { ok: false });
  try {
    await fetch(TRANSCODER_URL + "/ch/" + vct + "/release" + (q.get("force") ? "?force=1" : ""), { signal: AbortSignal.timeout(3e3) });
  } catch (_) {
    return send(res, 200, { ok: false });
  }
  log("live: " + (q.get("force") ? "freed" : "released") + " " + (ch ? ch.name : vct));
  send(res, 200, { ok: true });
});
route("GET", /^\/api\/cameras$/, (q, res) => send(res, 200, cams.list()));
const SNAP_CACHE_MS = 5e3, snapCache =  new Map();
function cachedSnap(key, make) {
  const hit = snapCache.get(key);
  if (hit && Date.now() - hit.at < SNAP_CACHE_MS) return hit.p;
  const p = make().catch(() => null);
  snapCache.set(key, { at: Date.now(), p });
  for (const [k, v] of snapCache) if (Date.now() - v.at > 6e4) snapCache.delete(k);
  return p;
}
function scaleJpeg(buf, w) {
  return new Promise((resolve) => {
    const p = require("child_process").execFile(
      "ffmpeg",
      [
        "-loglevel",
        "error",
        "-f",
        "image2pipe",
        "-i",
        "pipe:0",
        "-vf",
        `scale='min(${w},iw)':-2`,
        "-q:v",
        "5",
        "-f",
        "image2",
        "-vcodec",
        "mjpeg",
        "pipe:1"
      ],
      { encoding: "buffer", maxBuffer: 8 * 1024 * 1024, timeout: 8e3 },
      (e, out) => resolve(e || !out || !out.length ? buf : out)
    );
    p.stdin.on("error", () => {
    });
    p.stdin.end(buf);
  });
}
route("GET", /^\/api\/cameras\/([\w-]+)\/snapshot$/, async (q, res, m) => {
  const hq = q.get("hq") === "1", w = Math.round(+q.get("w") || 0);
  const raw = () => cachedSnap(m[1] + "|" + hq, () => cams.snapshot(m[1], hq));
  const b = w >= 160 && w <= 1920 ? await cachedSnap(m[1] + "|" + hq + "|" + w, async () => {
    const r = await raw();
    return r ? scaleJpeg(r, w) : null;
  }) : await raw();
  if (!b) {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, { "Content-Type": "image/jpeg", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" });
  res.end(b);
});
route("POST", /^\/api\/cameras\/([\w-]+)\/ptz$/, async (q, res, m, req) => {
  const b = await readBody(req);
  const cam = cams.list().find((c) => c.id === m[1]);
  if (!cam || !cam.ptz || !cam.protectId) return send(res, 404, { ok: false, error: "not a PTZ camera" });
  if (!ptz.configured) return send(res, 503, { ok: false, error: "PTZ login not configured" });
  const r = b.action === "move" ? await ptz.move(cam.protectId, b.x, b.y, b.z) : b.action === "home" ? await ptz.home(cam.protectId) : await ptz.stop(cam.protectId);
  send(res, r.ok ? 200 : 502, r);
});
route("GET", /^\/api\/cameras\/([\w-]+)\/ptz$/, async (q, res, m) => {
  const cam = cams.list().find((c) => c.id === m[1]);
  if (!cam || !cam.ptz || !cam.protectId) return send(res, 404, { ok: false });
  send(res, 200, { ok: true, position: await ptz.position(cam.protectId) });
});
async function openTalkback(camId) {
  const cam = cams.list().find((c) => c.id === camId);
  if (!cam || !cam.protectId || !cam.isDoorbell) throw Object.assign(new Error("no talk-back on this camera"), { status: 404 });
  if (!E.UNVR_URL || !E.UNVR_API_KEY) throw Object.assign(new Error("Protect not configured"), { status: 503 });
  const { postJson } = require("./lib/util");
  const j = await postJson(
    E.UNVR_URL.replace(/\/+$/, "") + "/proxy/protect/integration/v1/cameras/" + cam.protectId + "/talkback-session",
    {},
    { headers: { "X-API-KEY": E.UNVR_API_KEY }, insecure: true, timeout: 6e3 }
  );
  const u = new URL(String(j.url || "").replace(/^rtp:/, "http:"));
  log("talkback: session for " + cam.id + " -> " + u.hostname + ":" + u.port + " " + j.codec + "/" + j.samplingRate);
  return { host: u.hostname, port: Number(u.port), codec: j.codec, samplingRate: j.samplingRate };
}
route("POST", /^\/api\/cameras\/([\w-]+)\/talkback$/, async (q, res, m) => {
  try {
    send(res, 200, { ok: true, ...await openTalkback(m[1]) });
  } catch (e) {
    log("talkback: " + e.message);
    send(res, e.status || 502, { ok: false, error: e.message });
  }
});
const amazon = require("./lib/amazon")({ haUrl: E.HA_URL, haToken: E.HA_TOKEN });
route("GET", /^\/api\/amazon$/, (q, res) => send(res, 200, amazon.state()));
const reminders = require("./lib/reminders")({ dataDir: DATA_DIR, emit: (ev) => cams.emit(ev), leadMs: 0 });
route("GET", /^\/api\/reminders$/, (q, res) => send(res, 200, { reminders: reminders.list() }));
route("POST", /^\/api\/reminders$/, async (q, res, m, req) => {
  const r = reminders.add(await readBody(req));
  send(res, r.ok ? 200 : 400, r);
});
route("POST", /^\/api\/reminders\/remove$/, async (q, res, m, req) => {
  const b = await readBody(req);
  send(res, 200, reminders.remove(b && b.id));
});
const trending = require("./lib/trending")({ dataDir: DATA_DIR, enabled: E.ENABLE_TRENDING === "true" });
route("GET", /^\/api\/trending$/, async (q, res) => send(res, 200, await trending.rows(q.get("providers") ? q.get("providers").split(",") : null)));
const recordings = require("./lib/recordings")({
  dataDir: DATA_DIR,
  guide,
  publicBase: PUBLIC_BASE,
  transcoderUrl: TRANSCODER_URL,
  plexUrl: E.PLEX_URL || "",
  plexToken: E.PLEX_TOKEN || "",
  plexMachineId: () => plex.machineId(),
  emit: (ev) => cams.emit(ev)
});
route("GET", /^\/api\/recordings$/, (q, res) => {
  const room = q.get("room"), l = recordings.list();
  if (!room || profileFor(room).events !== "own") return send(res, 200, l);
  const mine = (x) => x.room === room;
  send(res, 200, { ...l, recordings: l.recordings.filter(mine), upcoming: l.upcoming.filter(mine), rules: l.rules.filter(mine) });
});
route("GET", /^\/api\/recordings\/marks$/, (q, res) => {
  send(res, 200, recordings.marks());
});
route("GET", /^\/api\/recordings\/status$/, (q, res) => send(res, 200, recordings.status()));
route("GET", /^\/api\/recordings\/play$/, (q, res) => send(res, 200, recordings.play(q.get("id"))));
route("POST", /^\/api\/recordings\/schedule$/, async (q, res, m, req) => {
  const r = recordings.schedule(await readBody(req) || {});
  send(res, r.ok ? 200 : 400, r);
});
route("POST", /^\/api\/recordings\/series$/, async (q, res, m, req) => {
  const r = recordings.addSeries(await readBody(req) || {});
  send(res, r.ok ? 200 : 400, r);
});
route("POST", /^\/api\/recordings\/action$/, async (q, res, m, req) => {
  const r = await recordings.action(await readBody(req) || {});
  send(res, r.ok ? 200 : 400, r);
});
route("GET", /^\/api\/reminders\/one$/, (q, res) => {
  const r = reminders.get(q.get("id"));
  r ? send(res, 200, r) : send(res, 404, { error: "unknown reminder" });
});
const games = require("./lib/games")({
  libraryFile: E.GAMES_LIBRARY || "/media-games/library.json",
  serverHost: E.GAMES_SERVER_HOST,
  pcHost: E.GAMES_PC_HOST,
  boxReady: E.GAMES_BOX_READY === "1",
  dataDir: DATA_DIR,
  apolloUser: E.APOLLO_USER, pcMacs: E.GAMES_PC_MACS, pcMoonlightHost: E.GAMES_PC_MOONLIGHT,
  apolloPass: E.APOLLO_PASS,
  grHost: E.GAMES_PC2_HOST,
  grMacs: E.GAMES_PC2_MACS,
  grMoonlightHost: E.GAMES_PC2_MOONLIGHT,
  grApolloUser: E.PC2_APOLLO_USER,
  grApolloPass: E.PC2_APOLLO_PASS,
  grExclude: E.GAMES_PC2_EXCLUDE,
  grWol: E.GAMES_PC2_WOL
});
function gamesAllow(room) {
  const f = profileFor(room).gamesFilter;
  if (!f) return null;
  const sys = new Set(f.systems || []), ids = new Set(f.ids || []), out = new Set(f.exclude || []);
  const cols = new Set(f.collections || []);
  return (g) => !out.has(g.id) && (sys.has(g.system) || ids.has(g.id) || (g.collections || []).some((c) => cols.has(c)));
}
route("POST", /^\/api\/games\/play\/(\w+)$/, async (q, res, m, req) => {
  const allow = gamesAllow(q.get("room"));
  if (allow) {
    const g = games.rawLibrary().find((x) => x.id === m[1]);
    if (g && !allow(g)) return send(res, 409, { ok: false, error: "Not in this box’s games" });
  }
  const ip = q.get("ip") || String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.socket.remoteAddress;
  const r = await games.play(m[1], ip, q.get("room"));
  send(res, r.ok ? 200 : 409, r);
});
route('GET', /^\/api\/pc$/, (q, res) => send(res, 200, games.pc()));
route('POST', /^\/api\/pc\/shutdown$/, async (q, res) => send(res, 200, await games.shutdownPc(q.get('force') === '1')));
route('POST', /^\/api\/pc\/wake$/, async (q, res) => send(res, 200, await games.wakePc()));
route("GET", /^\/api\/games\/hosts$/, (q, res) => send(res, 200, games.hosts()));
route("GET", /^\/api\/games$/, (q, res) => send(res, 200, games.library({ bucket: q.get("bucket"), system: q.get("system"), room: q.get("room"), allow: gamesAllow(q.get("room")) })));
route("GET", /^\/api\/games\/art\/(\w+)$/, (q, res, m) => {
  const a = games.art(m[1], q.get("kind") || "cover");
  if (!a) {
    res.writeHead(404);
    return res.end();
  }
  const w = Math.min(1280, Math.max(0, parseInt(q.get("w") || "0", 10) || 0));
  if (w >= 64) {
    const st = fs.statSync(a.file), dir = path.join(DATA_DIR, "art-thumbs"), out = path.join(dir, m[1] + "-" + (q.get("kind") || "cover") + "-" + w + "-" + Math.round(st.mtimeMs) + ".jpg");
    const serve = () => {
      res.writeHead(200, { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=86400", "Access-Control-Allow-Origin": "*" });
      fs.createReadStream(out).pipe(res);
    };
    if (fs.existsSync(out)) return serve();
    fs.mkdirSync(dir, { recursive: true });
    const tmp = out + "." + process.hrtime.bigint() + ".part";
    return require("child_process").execFile("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", a.file, "-vf", "scale=" + w + ":-2", "-q:v", "4", "-f", "mjpeg", tmp], { timeout: 2e4 }, (err) => {
      try {
        if (!err) fs.renameSync(tmp, out);
        else fs.unlinkSync(tmp);
      } catch {
      }
      if (err || !fs.existsSync(out)) {
        log("games art thumb", m[1], err && err.message);
        res.writeHead(200, { "Content-Type": a.type, "Cache-Control": "public, max-age=3600", "Access-Control-Allow-Origin": "*" });
        return fs.createReadStream(a.file).pipe(res);
      }
      serve();
    });
  }
  res.writeHead(200, { "Content-Type": a.type, "Cache-Control": "public, max-age=86400", "Access-Control-Allow-Origin": "*" });
  require("fs").createReadStream(a.file).pipe(res);
});
route("GET", /^\/api\/cinema$/, (q, res) => send(res, 200, cinema.status()));
route("POST", /^\/api\/cinema$/, async (q, res, m, req) => {
  const b = await readBody(req) || {};
  if (b.source === "app") return send(res, 200, { counted: String(b.room || "") === "living" && cinema.reportApp(b.pkg, b.state) });
  cinema.report(b.source, b.playing);
  send(res, 200, cinema.status());
});
route("GET", /^\/api\/plex\/ondeck$/, (q, res) => send(res, 200, plex.ondeck()));
route("GET", /^\/api\/plex\/recent$/, (q, res) => send(res, 200, plex.recent({ seasonal: q.get("seasonal") !== "0" })));
route("GET", /^\/api\/plex\/posters$/, (q, res) => send(res, 200, plex.posters(q.get("limit"), { seasonal: q.get("seasonal") !== "0" })));
route("GET", /^\/api\/plex\/search$/, async (q, res) => {
  try {
    send(res, 200, { ok: true, ...await plex.search(q.get("q")) });
  } catch (e) {
    send(res, 502, { ok: false, error: e.message });
  }
});
route("GET", /^\/api\/plex\/item\/(\d+)$/, async (q, res, m) => {
  const it = await plex.item(m[1]);
  it ? send(res, 200, it) : send(res, 404, { error: "not found" });
});
route("GET", /^\/api\/seasonal$/, async (q, res) => send(res, 200, q.get("date") ? await plex.previewSeasonal(q.get("date")) : plex.seasonalState()));
route("GET", /^\/api\/img$/, async (q, res) => {
  const r = await plex.image(q.get("p"), q.get("w"), q.get("h"));
  if (!r) {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, { "Content-Type": r.type, "Cache-Control": "public, max-age=604800, immutable", "Access-Control-Allow-Origin": "*" });
  res.end(r.body);
});
route("GET", /^\/api\/status$/, (q, res) => send(res, 200, misc.status()));
route("GET", /^\/api\/weather$/, (q, res) => send(res, 200, weatherFor(q.get("room")) || { error: "not yet loaded" }));
route("GET", /^\/api\/ha\/tiles$/, (q, res) => send(res, 200, home.tiles()));
route("POST", /^\/api\/ha\/toggle$/, async (q, res, m, req) => {
  const b = await readBody(req);
  const r = await home.toggle(b.entityId || q.get("entityId"));
  send(res, r.ok ? 200 : 400, r);
});
route("GET", /^\/api\/inputs$/, async (q, res) => send(res, 200, await home.listInputs(q.get("room"))));
route("POST", /^\/api\/inputs\/([\w-]+)\/activate$/, async (q, res, m) => send(res, 202, await home.activate(m[1], { channel: q.get("channel") })));
route("GET", /^\/api\/inputs\/requests\/([\w-]+)$/, (q, res, m) => {
  const r = home.request(m[1]);
  r ? send(res, 200, r) : send(res, 404, { error: "unknown request" });
});
route("GET", /^\/api\/music\/status$/, (q, res) => send(res, 200, musicOf(q).status()));
route("GET", /^\/api\/music\/token$/, (q, res) => {
  const t = music.devToken();
  t ? send(res, 200, { token: t }) : send(res, 503, { error: "musickit not configured" });
});
route("GET", /^\/api\/music\/user-token$/, (q, res) => {
  const t = musicOf(q).userToken();
  t ? send(res, 200, { token: t }) : send(res, 404, { error: "not signed in" });
});
route("POST", /^\/api\/music\/user-token$/, async (q, res, m, req) => {
  const b = await readBody(req);
  send(res, 200, { ok: musicOf(q).setUserToken(b.token) });
});
route("DELETE", /^\/api\/music\/user-token$/, (q, res) => {
  musicOf(q).clearUserToken();
  send(res, 200, { ok: true });
});
const MUSIC_LINKS = path.join(DATA_DIR, "music-links.json");
const musicLinks = () => {
  try {
    return JSON.parse(fs.readFileSync(MUSIC_LINKS, "utf8"));
  } catch {
    return {};
  }
};
const saveMusicLinks = (o) => {
  const now = Date.now();
  for (const k of Object.keys(o)) if (o[k].exp < now) delete o[k];
  fs.writeFileSync(MUSIC_LINKS, JSON.stringify(o), { mode: 384 });
};
const musicLinkOf = (code) => {
  const l = musicLinks()[code];
  return l && !l.used && l.exp > Date.now() ? l : null;
};
route("POST", /^\/api\/music\/link$/, (q, res) => {
  const room = q.get("room") || "", p = room ? profileFor(room) : null;
  if (!p || p.id !== room || !p.musicAccount) return send(res, 400, { error: "this room has no Apple Music account of its own" });
  if (!music.devToken()) return send(res, 503, { error: "musickit not configured" });
  const code = require("crypto").randomBytes(18).toString("base64url"), o = musicLinks();
  for (const k of Object.keys(o)) if (o[k].room === room) delete o[k];
  o[code] = { room, exp: Date.now() + 7 * 864e5 };
  saveMusicLinks(o);
  send(res, 200, { url: (E.PUBLIC_LINK_BASE || PUBLIC_BASE || "").replace(/\/+$/, "") + "/lb/m/" + code, expires: o[code].exp });
});
route("GET", /^\/lb\/m\/([\w-]{20,40})$/, (q, res, m) => {
  res.writeHead(musicLinkOf(m[1]) ? 200 : 410, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
  if (!musicLinkOf(m[1])) return res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font:18px system-ui;background:#0b0d12;color:#e8eaf0;padding:32px">This sign-in link has been used or has expired.<br><br>Press the Apple Music card on the TV for a new one.</body>');
  fs.createReadStream(path.join(__dirname, "music-link.html")).pipe(res);
});
route("GET", /^\/lb\/m\/([\w-]{20,40})\/token$/, (q, res, m) => {
  const l = musicLinkOf(m[1]);
  if (!l) return send(res, 410, { error: "expired" });
  const p = profileFor(l.room);
  send(res, 200, { token: music.devToken(), brand: brandOf(p) });
});
route("POST", /^\/lb\/m\/([\w-]{20,40})\/save$/, async (q, res, m, req) => {
  const l = musicLinkOf(m[1]);
  if (!l) return send(res, 410, { error: "expired" });
  const b = await readBody(req), ok = musicOf(new URLSearchParams({ room: l.room })).setUserToken(b && b.token);
  if (ok) {
    const o = musicLinks();
    if (o[m[1]]) o[m[1]].used = Date.now();
    saveMusicLinks(o);
    log("music", "one-time link used for", l.room);
  }
  send(res, ok ? 200 : 400, { ok });
});
route("GET", /^\/api\/radio\/art\/([\w-]{1,40})\.(svg|jpg|png)$/, (q, res, m) => {
  const f = path.join(__dirname, "radio-art", m[1] + "." + m[2]);
  if (!fs.existsSync(f)) {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, { "Content-Type": { svg: "image/svg+xml", jpg: "image/jpeg", png: "image/png" }[m[2]], "Cache-Control": "public, max-age=86400", "Access-Control-Allow-Origin": "*" });
  fs.createReadStream(f).pipe(res);
});
route("GET", /^\/api\/music\/playlists$/, async (q, res) => send(res, 200, await musicOf(q).playlists()));
route("GET", /^\/api\/music\/ping$/, async (q, res) => {
  const r = await musicOf(q).api("/v1/catalog/" + musicOf(q).status().storefront + "/search?types=songs&limit=1&term=" + encodeURIComponent(q.get("term") || "beatles"));
  send(res, 200, { status: r.status, hit: r.body.results && r.body.results.songs && r.body.results.songs.data[0] && r.body.results.songs.data[0].attributes.name, error: r.body.errors && r.body.errors[0] && r.body.errors[0].title });
});
const podcasts = require("./lib/podcasts")({ dataDir: DATA_DIR });
const readBig = (req) => new Promise((resolve) => {
  let b = "";
  req.on("data", (c) => {
    b += c;
    if (b.length > 8e6) req.destroy();
  });
  req.on("end", () => {
    try {
      resolve(b ? JSON.parse(b) : {});
    } catch (_) {
      resolve({});
    }
  });
});
const pod = (fn) => async (q, res, m, req) => {
  try {
    send(res, 200, await fn(q, m, req));
  } catch (e) {
    log("podcasts: " + e.message);
    send(res, 502, { error: e.message });
  }
};
route("GET", /^\/api\/podcasts$/, pod(() => podcasts.library()));
route("GET", /^\/api\/podcasts\/search$/, pod((q) => podcasts.search(q.get("q") || "")));
route("GET", /^\/api\/podcasts\/show$/, pod((q) => podcasts.show(q.get("feed") || "")));
route("POST", /^\/api\/podcasts\/subscribe$/, pod(async (q, m, req) => {
  const b = await readBody(req);
  return podcasts.setSub(b, b.subscribed !== false);
}));
route("POST", /^\/api\/podcasts\/progress$/, pod(async (q, m, req) => podcasts.progress(await readBody(req))));
route("POST", /^\/api\/podcasts\/settings$/, pod(async (q, m, req) => {
  const b = await readBody(req);
  return podcasts.settings(b.feedUrl, b);
}));
route("GET", /^\/api\/podcasts\/sync$/, pod((q) => podcasts.changes(q.get("since"))));
route("GET", /^\/api\/podcasts\/feed$/, pod((q) => podcasts.feedFor(q.get("url") || "", q.get("since"))));
route("POST", /^\/api\/podcasts\/sync$/, pod(async (q, m, req) => podcasts.merge(await readBig(req))));
route("GET", /^\/api\/podcasts\/art$/, async (q, res) => {
  let r = null;
  try {
    r = await podcasts.art(q.get("u") || "");
  } catch (_) {
  }
  if (!r) {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, { "Content-Type": r.type, "Cache-Control": "public, max-age=604800", "Access-Control-Allow-Origin": "*" });
  res.end(r.body);
});
const find = require("./lib/find")({
  dataDir: DATA_DIR,
  radarr: { url: E.RADARR_URL || "", key: E.RADARR_KEY || "" },
  sonarr: { url: E.SONARR_URL || "", key: E.SONARR_KEY || "" },
  dlsearch: E.DLSEARCH_URL || "",
  plexUrl: E.PLEX_URL || "",
  plexToken: E.PLEX_TOKEN || "",
  plexMachineId: () => plex.machineId(),
  policyFor: (room) => {
    const pf = conf("profiles.json", {});
    const pr = (pf && pf.profiles || {})[room];
    return Object.assign({ mode: "basic", maxRes: 1080 }, pr && pr.find);
  },
  emit: (ev) => cams.emit(ev)
});
const coming = require("./lib/comingsoon")({ tmdbKey: E.TMDB_API_KEY || "", traktId: E.TRAKT_CLIENT_ID || "", find });
route("GET", /^\/api\/coming$/, async (q, res) => send(res, 200, await coming.get(q.get("section") || "mine")));
const recs = require("./lib/recs")({
  channelWatch: (room) => classics.watched(room),
  dataDir: DATA_DIR,
  plex,
  plexUrl: E.PLEX_URL || "",
  tmdbKey: E.TMDB_API_KEY || "",
  anthropicKey: E.ANTHROPIC_API_KEY || "",
  conf
});
recsFor = (room) => recs.get(room);
route("GET", /^\/api\/recs$/, (q, res) => send(res, 200, q.get("full") ? recs.state(q.get("room") || "") : recs.get(q.get("room") || "") || { tv: [], films: [] }));
route("POST", /^\/api\/recs\/run$/, async (q, res) => send(res, 200, await recs.run(q.get("room") || "", q.get("editor") === "1")));
route("GET", /^\/api\/recs\/brief$/, (q, res) => send(res, 200, recs.brief(q.get("room") || "")));
route("POST", /^\/api\/recs\/editor$/, async (q, res, m, req) => send(res, 200, recs.setEditor(q.get("room") || "", await readBody(req), q.get("by") || "editor")));
route("POST", /^\/api\/recs\/feedback$/, async (q, res, m, req) => {
  const b = await readBody(req) || {};
  send(res, 200, recs.feedback(b.room || "", b.ratingKey, b.kind));
});
route("GET", /^\/api\/coming\/trailer$/, async (q, res) => send(res, 200, await coming.trailer(q.get("kind"), q.get("tmdb"), q.get("tvdb"))));
route("GET", /^\/api\/coming\/lookup$/, async (q, res) => {
  try {
    send(res, 200, await find.lookupId(q.get("kind"), q.get("id"), q.get("room") || "living"));
  } catch (e) {
    send(res, 502, { ok: false, error: e.message });
  }
});
route("POST", /^\/api\/coming\/remind$/, async (q, res, m, req) => {
  const b = await readBody(req) || {};
  const d = String(b.date || "").slice(0, 10);
  if (!/^\d{4}-\d\d-\d\d$/.test(d)) return send(res, 400, { ok: false, error: "no release date yet" });
  const r = reminders.add({ channelId: "coming", channelName: String(b.note || "Out today").slice(0, 60), title: String(b.title || "").slice(0, 120), start: d + "T09:00:00Z", imageUrl: b.poster || "", room: b.room || "" });
  send(res, r.ok ? 200 : 400, r);
});
const fr = (fn) => async (q, res, m, req) => {
  try {
    send(res, 200, await fn(q, m, req));
  } catch (e) {
    log("find: " + e.message);
    send(res, 502, { ok: false, error: e.message });
  }
};
route("GET", /^\/api\/find\/search$/, fr((q) => find.search(q.get("q"), q.get("room") || "living")));
route("POST", /^\/api\/find\/get$/, fr(async (q, m, req) => {
  const b = await readBody(req) || {};
  return find.getIt(b, String(b.room || "living"));
}));
route("GET", /^\/api\/find\/list$/, fr((q) => find.list(q.get("room") || "living")));
route("GET", /^\/api\/find\/play$/, fr((q) => find.play(String(q.get("key") || ""))));
route("GET", /^\/api\/find\/other$/, fr((q) => find.other(q.get("q"), q.get("cat"), q.get("room") || "living")));
route("POST", /^\/api\/find\/forget$/, fr(async (q, m, req) => {
  const b = await readBody(req) || {};
  return find.forget(String(b.key || ""));
}));
route("POST", /^\/api\/find\/grab$/, fr(async (q, m, req) => {
  const b = await readBody(req) || {};
  return find.grab(String(b.token || ""), String(b.room || "living"));
}));
route("GET", /^\/find$/, (q, res) => {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" });
  fs.createReadStream(path.join(__dirname, "find.html")).pipe(res);
});
route("POST", /^\/api\/find\/remote$/, async (q, res, m, req) => {
  const b = await readBody(req);
  const text = String(b && b.q || "").trim().slice(0, 100), room = String(b && b.room || "living").slice(0, 20);
  if (!text) return send(res, 400, { ok: false, error: "empty search" });
  cams.emit({ type: "find-search", q: text, room, at: ( new Date()).toISOString() });
  send(res, 200, { ok: true });
});
route("GET", /^\/api\/shell\/latest$/, (q, res) => {
  const room = String(q.get("room") || "");
  if (room && !profileFor(room).selfUpdate) return send(res, 200, {});
  try {
    send(res, 200, JSON.parse(fs.readFileSync(path.join(DATA_DIR, "shell", "latest.json"), "utf8")));
  } catch {
    send(res, 200, {});
  }
});
route("GET", /^\/api\/shell\/apk$/, (q, res) => {
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "shell", "latest.json"), "utf8"));
    const f = path.join(DATA_DIR, "shell", path.basename(meta.file || "")), st = fs.statSync(f);
    res.writeHead(200, { "Content-Type": "application/vnd.android.package-archive", "Content-Length": st.size, "Cache-Control": "no-store" });
    fs.createReadStream(f).pipe(res);
  } catch {
    res.writeHead(404);
    res.end();
  }
});
route("POST", /^\/api\/clientlog$/, (q, res, m, req) => {
  const s = (k, n) => String(q.get(k) || "").replace(/[^\w./:+ -]/g, "").slice(0, n);
  log("client-stall: " + s("room", 20) + " " + s("what", 40) + " " + s("src", 80) + " buf=" + s("buf", 8) + " t=" + s("t", 10) + " ip=" + String(req.socket.remoteAddress || "").slice(-15));
  send(res, 200, { ok: true });
});
async function tvPowerOn(room) {
  if (room !== "living" || !E.HA_URL || !E.HA_TOKEN) return;
  const inp = conf("inputs.json", []);
  const ent = ((Array.isArray(inp) ? inp : []).find((x) => x && x.room === "living" && x.tvEntity) || {}).tvEntity || "media_player.living_room_tv_qe98qn90aatxxu";
  try {
    const body = JSON.stringify({ entity_id: ent });
    const r = await require("./lib/util").request(String(E.HA_URL).replace(/\/+$/, "") + "/api/services/media_player/turn_on", {
      method: "POST",
      timeout: 8e3,
      body,
      headers: { Authorization: "Bearer " + E.HA_TOKEN, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) }
    });
    log("tv-power: living-room TV on via HA (" + ent + ") -> HTTP " + r.status);
  } catch (e) {
    log("tv-power: " + e.message);
  }
}
route("POST", /^\/api\/tv\/play$/, async (q, res, m, req) => {
  const b = await readBody(req) || {};
  const room = String(b.room || "").slice(0, 20);
  if (!room) return send(res, 400, { ok: false, error: "room needed" });
  let ev = null;
  if (b.kind === "plex" && /^\d+$/.test(String(b.ratingKey || ""))) {
    const inner = "server://" + (plex.machineId() || "") + "/com.plexapp.plugins.library/library/metadata/" + b.ratingKey;
    ev = { type: "tv-play", room, kind: "plex", title: String(b.title || "").slice(0, 120), intents: {
      play: "plex://watch/video?uri=" + encodeURIComponent(inner),
      package: "com.plexapp.android",
      action: "android.intent.action.VIEW",
      launchFirst: true,
      launchDelayMs: { cold: 15e3, warm: 4e3 },
      verified: true
    } };
  } else if (b.kind === "live" && guide.channelById(String(b.channelId || ""))) {
    ev = { type: "tv-play", room, kind: "live", channelId: String(b.channelId), title: String(b.title || "").slice(0, 120) };
  } else if (b.kind === "music" && ["album", "playlist", "station", "song"].includes(b.mkind) && /^[\w.-]{1,80}$/.test(String(b.id || ""))) {
    ev = {
      type: "tv-play",
      room,
      kind: "music",
      mkind: b.mkind,
      id: String(b.id),
      startIndex: Math.max(0, +b.startIndex || 0),
      timeSec: Math.max(0, +b.timeSec || 0),
      title: String(b.title || "").slice(0, 120)
    };
  } else if (b.kind === "app" && /^https:\/\/[\w.-]+\//.test(String(b.link || "")) && ["com.netflix.ninja", "com.amazon.amazonvideo.livingroom", "com.disney.disneyplus", "com.apple.atve.androidtv.appletv", "com.wbd.stream"].includes(b.package)) {
    ev = { type: "tv-play", room, kind: "app", link: String(b.link).slice(0, 400), package: b.package, label: String(b.label || "").slice(0, 40), title: String(b.title || "").slice(0, 120) };
  } else if (b.kind === "recording") {
    const p = recordings.play(String(b.id || ""));
    if (!p.ok) return send(res, 400, p);
    ev = { type: "tv-play", room, kind: "plex", title: String(b.title || "").slice(0, 120), intents: p.intents };
  }
  if (!ev) return send(res, 400, { ok: false, error: "kind plex {ratingKey} | live {channelId} | recording {id}" });
  ev.at = ( new Date()).toISOString();
  cams.emit(ev);
  void tvPowerOn(room);
  log("tv-play: " + ev.kind + ' "' + ev.title + '" -> ' + room);
  send(res, 200, { ok: true });
});
route("GET", /^\/search$/, (q, res) => {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" });
  fs.createReadStream(path.join(__dirname, "search.html")).pipe(res);
});
route("POST", /^\/api\/music\/remote-search$/, async (q, res, m, req) => {
  const b = await readBody(req);
  const text = String(b && b.q || "").trim().slice(0, 80), room = String(b && b.room || "living").slice(0, 20);
  if (!text) return send(res, 400, { ok: false, error: "empty search" });
  cams.emit({ type: "music-search", q: text, room, at: ( new Date()).toISOString() });
  log('music: phone search "' + text + '" -> ' + room);
  send(res, 200, { ok: true });
});
route("GET", /^\/api\/music\/setup$/, (q, res) => {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" });
  fs.createReadStream(path.join(__dirname, "music-setup.html")).pipe(res);
});
const WX_DIR = path.join(DATA_DIR, "wx");
const wxscene = require("./lib/wxscene");
const wxSet = (room) => {
  const pl = wxPlace(room);
  return pl && /^[\w-]+$/.test(pl.wx || "") ? pl.wx : null;
};
const wxLoops = (set) => {
  try {
    return fs.readdirSync(set ? path.join(WX_DIR, set) : WX_DIR).filter((f) => f.endsWith(".mp4")).map((f) => f.slice(0, -4));
  } catch {
    return [];
  }
};
route("GET", /^\/api\/weather\/scene$/, (q, res) => {
  const room = q.get("room"), set = wxSet(room);
  const w = { ...weatherFor(room) || {} };
  if (q.get("code")) w.code = +q.get("code");
  if (q.get("temp")) w.tempC = +q.get("temp");
  const s = wxscene.pick(w, wxLoops(set), q.get("at") ? new Date(q.get("at")) :  new Date());
  let v = "";
  try {
    v = "?v=" + Math.floor(fs.statSync(path.join(WX_DIR, ...set ? [set] : [], s.loop + ".mp4")).mtimeMs / 1e3);
  } catch {
  }
  send(res, 200, { ...s, set: set || "default", url: s.loop ? PUBLIC_BASE + "/media/wx/" + (set ? set + "/" : "") + s.loop + ".mp4" + v : null });
});
route("GET", /^\/api\/wx$/, (q, res) => {
  const set = /^[\w-]+$/.test(q.get("set") || "") ? q.get("set") : null;
  send(res, 200, { set: set || "default", loops: wxLoops(set) });
});
route("GET", /^\/media\/wx\/(?:([\w-]+)\/)?([\w-]+)\.mp4$/, (q, res, m, req) => {
  const f = path.join(WX_DIR, ...m[1] ? [m[1]] : [], m[2] + ".mp4");
  let st;
  try {
    st = fs.statSync(f);
  } catch {
    return send(res, 404, { error: "no such loop" });
  }
  const h = { "Content-Type": "video/mp4", "Accept-Ranges": "bytes", "Cache-Control": "public, max-age=86400", "Access-Control-Allow-Origin": "*" };
  const r = /bytes=(\d*)-(\d*)/.exec(req.headers.range || "");
  if (r) {
    const start = r[1] ? +r[1] : st.size - +r[2], end = r[1] && r[2] ? Math.min(+r[2], st.size - 1) : st.size - 1;
    if (start >= st.size || start > end) {
      res.writeHead(416, { "Content-Range": "bytes */" + st.size });
      return res.end();
    }
    res.writeHead(206, { ...h, "Content-Range": `bytes ${start}-${end}/${st.size}`, "Content-Length": end - start + 1 });
    return fs.createReadStream(f, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...h, "Content-Length": st.size });
  fs.createReadStream(f).pipe(res);
});
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon"
};
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  if (req.method === "OPTIONS") {
    res.writeHead(204, { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET,POST,DELETE,OPTIONS", "Access-Control-Allow-Headers": "Content-Type" });
    return res.end();
  }
  if (u.pathname.startsWith("/livetv/") && TRANSCODER_URL) return proxy(TRANSCODER_URL, req, res, req.url.slice("/livetv".length), { cachePlaylists: true });
  if (u.pathname.startsWith("/go2rtc/") && GO2RTC_URL) return proxy(GO2RTC_URL, req, res, req.url.slice("/go2rtc".length));
  for (const r of routes) {
    const m = r.method === req.method && u.pathname.match(r.re);
    if (!m) continue;
    try {
      return await r.fn(u.searchParams, res, m, req);
    } catch (e) {
      log("api", req.method + " " + u.pathname + ": " + e.message);
      return res.headersSent ? res.end() : send(res, 502, { error: "upstream unavailable" });
    }
  }
  if (WEB_DIR && req.method === "GET" && !u.pathname.startsWith("/api/") && !u.pathname.startsWith("/lb/")) {
    let f = path.normalize(path.join(WEB_DIR, decodeURIComponent(u.pathname)));
    if (!f.startsWith(path.normalize(WEB_DIR))) {
      res.writeHead(403);
      return res.end();
    }
    if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(WEB_DIR, "index.html");
    if (fs.existsSync(f)) {
      res.writeHead(200, { "Content-Type": MIME[path.extname(f)] || "application/octet-stream", "Cache-Control": f.endsWith(".html") ? "no-cache" : "public, max-age=3600" });
      return fs.createReadStream(f).pipe(res);
    }
  }
  send(res, 404, { error: "not found" });
});
server.requestTimeout = 6e4;
const wss = new WebSocketServer({ noServer: true });
const broadcast = (ev) => {
  const s = JSON.stringify(ev);
  wss.clients.forEach((c) => {
    if (c.readyState === 1) c.send(s);
  });
};
cams.onEvent(broadcast);
home.onEvent(broadcast);
amazon.onEvent(broadcast);
plex.onEvent((ev) => {
  broadcast(ev);
  broadcast({ type: "toast", text: "New on " + BRAND + ": " + ev.item.title, item: ev.item });
});
const wxSeen = { rain: false, alerts:  new Set() };
setInterval(() => {
  const w = misc.weather();
  if (!w || w.source !== "WeatherKit") return;
  const r = w.rainSoon;
  if (r && r.startsInMin <= 30 && !wxSeen.rain) {
    wxSeen.rain = true;
    broadcast({
      type: "toast",
      kind: "weather",
      text: (r.heavy ? "Heavy rain" : "Rain") + (r.startsInMin <= 1 ? " starting now" : " in " + r.startsInMin + " min"),
      sub: "Apple Weather · " + w.place + (r.chance != null ? " · " + r.chance + "% chance" : "")
    });
  } else if (!r && !w.rainStops) wxSeen.rain = false;
  for (const a of w.alerts || []) if (!wxSeen.alerts.has(a.id)) {
    wxSeen.alerts.add(a.id);
    broadcast({ type: "toast", kind: "weather", text: "Weather warning: " + a.title, sub: [a.severity, a.area].filter(Boolean).join(" · ") });
  }
}, 6e4);
wss.on("connection", (ws) => {
  ws.send(JSON.stringify({ type: "hello", version: VERSION, at: ( new Date()).toISOString() }));
});
setInterval(() => wss.clients.forEach((c) => {
  if (c.readyState === 1) c.ping();
}), 3e4);
server.on("upgrade", (req, socket, head) => {
  if (req.url.startsWith("/ws/events")) return wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  let g2Path = null;
  if (req.url.startsWith("/go2rtc/") && GO2RTC_URL) g2Path = req.url.slice("/go2rtc".length);
  if (g2Path) {
    const g = new URL(GO2RTC_URL);
    const p = http.request({ hostname: g.hostname, port: g.port || 80, path: g2Path, method: "GET", headers: { ...req.headers, host: g.host } });
    p.on("upgrade", (pr, up, uh) => {
      socket.write("HTTP/1.1 101 Switching Protocols\r\n" + Object.entries(pr.headers).map(([k, v]) => k + ": " + v).join("\r\n") + "\r\n\r\n");
      if (uh && uh.length) socket.write(uh);
      if (head && head.length) up.write(head);
      up.pipe(socket);
      socket.pipe(up);
      up.on("error", () => socket.destroy());
      socket.on("error", () => up.destroy());
    });
    p.on("error", () => socket.destroy());
    return p.end();
  }
  socket.destroy();
});
if (E.ALLOW_TEST_EVENTS === "true") route("POST", /^\/api\/test\/event$/, async (q, res, m, req) => {
  const b = await readBody(req);
  const cam = cams.list().find((c) => c.id === (b.cameraId || "front-door")) || cams.list()[0];
  cams.emit({ test: true, type: b.type || "doorbell", cameraId: cam.id, cameraName: cam.name, at: ( new Date()).toISOString(), camera: cam });
  send(res, 200, { ok: true });
});
server.listen(PORT, () => log("server", "retuned-hub " + VERSION + " on :" + PORT + " | config " + CONFIG_DIR + " | inputs " + (E.INPUTS_ARMED === "true" ? "ARMED" : "safe (not armed)")));
process.on("unhandledRejection", (e) => log("process", "unhandled: " + (e && e.message)));
