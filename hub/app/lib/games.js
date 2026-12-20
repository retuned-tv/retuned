"use strict";
const net = require("net");
const fs = require("fs");
const path = require("path");
const { log, request } = require("./util");
function probe(host, port, timeout = 1500) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    const done = (ok) => {
      s.destroy();
      resolve(ok);
    };
    s.setTimeout(timeout, () => done(false));
    s.once("connect", () => done(true));
    s.once("error", () => done(false));
  });
}
module.exports = function createGames(cfg) {
  const SERVER = cfg.serverHost || "";
  const BRIDGE = "http://" + SERVER + ":47990";
  const MOONLIGHT_HOST = cfg.moonlightHost || "Games";
  const PC_MOONLIGHT_HOST = cfg.pcMoonlightHost || "Gaming PC";
  const BUCKETS = ["Driving", "Fighting", "Shoot 'em ups", "Side-scrollers", "Platformers"];
  const HOSTS = {
    server: { label: "Games server", host: SERVER, port: 47989 },
    "pc": {
      label: "Gaming PC",
      host: cfg.pcHost || "",
      port: 47989,
      lanPort: 135,
      macs: (cfg.pcMacs || "").split(",").filter(Boolean)
    }
  };
  if (cfg.grHost) HOSTS.pc2 = { label: "the second PC", host: cfg.grHost, port: 47989, lanPort: 135, macs: (cfg.grMacs || "").split(",").filter(Boolean) };
  const PCS = { "pc": {
    key: "pc",
    label: "Gaming PC",
    moonlight: PC_MOONLIGHT_HOST,
    apollo: "https://" + (cfg.pcHost || "") + ":47990",
    user: cfg.apolloUser,
    pass: cfg.apolloPass,
    wakeFile: "pc-wake.json",
    seed: [67, 69]
  } };
  if (cfg.grHost) PCS.pc2 = {
    key: "pc2",
    label: "The second PC",
    moonlight: cfg.grMoonlightHost || "PC2",
    apollo: "https://" + cfg.grHost + ":47990",
    user: cfg.grApolloUser,
    pass: cfg.grApolloPass,
    wakeFile: "gr-wake.json",
    seed: [20],
    wol: cfg.grWol === "1"
  };
  const GR_EXCLUDE = new Set(String(cfg.grExclude || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));
  const usesGr = (who) => Boolean(PCS.pc2) && !GR_EXCLUDE.has(String(who && who.room || "").toLowerCase());
  const routeHosts = (g, who) => (g.hosts || ["server"]).flatMap((x) => x === "pc" && usesGr(who) ? PCS.pc2.wol ? ["pc2"] : ["pc2", "pc"] : [x]);
  let state = { at: 0, hosts: {} };
  let lib = { at: 0, mtime: 0, items: [] };
  const HIST = cfg.dataDir ? path.join(cfg.dataDir, "games-history.json") : null;
  let hist = {};
  try {
    if (HIST) hist = JSON.parse(fs.readFileSync(HIST, "utf8"));
  } catch {
  }
  function played(id) {
    const h = hist[id] || { n: 0, last: 0 };
    hist[id] = { n: h.n + 1, last: Date.now() };
    if (HIST) {
      try {
        fs.writeFileSync(HIST, JSON.stringify(hist));
      } catch (e) {
        log("games", "history: " + e.message);
      }
    }
  }
  const wakesBy = {};
  for (const p of Object.values(PCS)) {
    wakesBy[p.key] = p.seed;
    try {
      if (cfg.dataDir) wakesBy[p.key] = JSON.parse(fs.readFileSync(path.join(cfg.dataDir, p.wakeFile), "utf8"));
    } catch {
    }
  }
  const wakeEstimate = (key = "pc") => {
    const w = (wakesBy[key] || []).slice(-3).sort((x, y) => x - y);
    return Math.round(w[Math.floor(w.length / 2)] || 70);
  };
  function noteWake(sec, key = "pc") {
    wakesBy[key] = [...wakesBy[key] || [], Math.round(sec)].slice(-12);
    if (cfg.dataDir) {
      try {
        fs.writeFileSync(path.join(cfg.dataDir, PCS[key].wakeFile), JSON.stringify(wakesBy[key]));
      } catch (e) {
        log("games", "wake log: " + e.message);
      }
    }
    log("games", PCS[key].label + " ready " + Math.round(sec) + " s after wake (estimate now " + wakeEstimate(key) + " s)");
  }
  async function sendWake(why, key = "pc") {
    const H = HOSTS[key];
    try {
      await request(BRIDGE + "/wake?mac=" + encodeURIComponent(H.macs.join(",")), { method: "POST", timeout: 5e3 });
      log("games", "wake " + PCS[key].label + " (" + why + ")");
      return true;
    } catch (e) {
      log("games", "wake failed: " + e.message);
      return false;
    }
  }
  let preview = null;
  async function refresh() {
    const out = { box: { available: Boolean(cfg.boxReady), label: "This box", reason: cfg.boxReady ? null : "not set up yet" } };
    for (const [k, h] of Object.entries(HOSTS)) {
      const stream = await probe(h.host, h.port);
      let reason = stream ? null : "offline";
      if (!stream && h.lanPort) reason = await probe(h.host, h.lanPort) ? "streaming app not running" : "powered off";
      out[k] = { available: stream, label: h.label, host: h.host, reason };
    }
    state = { at: Date.now(), hosts: out };
  }
  refresh().catch(() => {
  });
  setInterval(() => refresh().catch((e) => log("games", e.message)), 2e4).unref();
  const appUuid = (id) => {
    const x = require("crypto").createHash("md5").update("games/" + id).digest("hex").toUpperCase();
    return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
  };
  const busyBy = {}, lastLaunchBy = {}, cookieBy = {}, warned = {};
  async function apolloGet(pc, p) {
    const get = () => request(pc.apollo + p, { insecure: true, timeout: 4e3, headers: cookieBy[pc.key] ? { Cookie: cookieBy[pc.key] } : {} });
    let r = await get();
    if (r.status === 401 || r.status === 403 || r.status === 307 || r.status === 302) {
      const body = Buffer.from(JSON.stringify({ username: pc.user, password: pc.pass }));
      const l = await request(pc.apollo + "/api/login", {
        method: "POST",
        insecure: true,
        timeout: 4e3,
        body,
        headers: { "Content-Type": "application/json", "Content-Length": body.length }
      });
      cookieBy[pc.key] = (l.headers["set-cookie"] || []).map((c) => c.split(";")[0]).join("; ") || null;
      if (l.status !== 200 || !cookieBy[pc.key]) throw new Error("Apollo login HTTP " + l.status);
      r = await get();
    }
    if (r.status !== 200) throw new Error("Apollo " + p + " HTTP " + r.status);
    return JSON.parse(r.body.toString("utf8"));
  }
  async function refreshBusyOne(pc) {
    const k = pc.key, cur0 = busyBy[k] || null;
    if (!pc.user || !pc.pass) {
      if (!warned[k]) {
        warned[k] = true;
        log("games", "no Apollo login for " + pc.label + " - no in-use badge");
      }
      return;
    }
    if (!((state.hosts || {})[k] || {}).available) {
      busyBy[k] = null;
      return;
    }
    const apps = await apolloGet(pc, "/api/apps");
    const cur = String(apps.current_app || "").toUpperCase();
    if (!cur) {
      if (cur0) log("games", pc.label + " free (" + cur0.title + " ended)");
      busyBy[k] = null;
      return;
    }
    const g = library().find((x) => appUuid(x.id) === cur);
    const a = (apps.apps || []).find((x) => String(x.uuid || "").toUpperCase() === cur);
    let by = null;
    try {
      const c = await apolloGet(pc, "/api/clients/list");
      const on = (c.named_certs || []).find((x) => x.connected);
      if (!on) {
        if (cur0) log("games", pc.label + " free (" + cur0.title + " left running, nobody connected)");
        busyBy[k] = null;
        return;
      }
      by = on.name;
    } catch {
    }
    const title = g ? g.title : a && a.name || "a game";
    if (!cur0 || cur0.id !== (g && g.id) || cur0.by !== by) log("games", pc.label + " in use: " + title + (by ? " on " + by : ""));
    busyBy[k] = { id: g ? g.id : null, title, by, since: cur0 && cur0.title === title ? cur0.since : Date.now() };
  }
  async function refreshBusy() {
    for (const pc of Object.values(PCS)) await refreshBusyOne(pc).catch((e) => log("games", "busy " + pc.key + ": " + e.message));
  }
  setInterval(() => refreshBusy().catch((e) => log("games", "busy: " + e.message)), 6e3).unref();
  const where = (n) => {
    if (!n) return null;
    const m = /\[([^\]]+)\]/.exec(n);
    const s = m ? m[1] : n.replace(/^[re]tuned\s*/i, "");
    return /^(living room|bedroom|games room|office)$/i.test(s) ? "the " + s : s + "’s box";
  };
  function library() {
    try {
      const st = fs.statSync(cfg.libraryFile);
      if (st.mtimeMs !== lib.mtime) lib = { at: Date.now(), mtime: st.mtimeMs, items: JSON.parse(fs.readFileSync(cfg.libraryFile, "utf8")).items || [] };
    } catch (e) {
      if (!lib.items.length) log("games", "library not readable: " + e.message);
    }
    return lib.items;
  }
  const ART = { cover: "covers", screenshot: "screenshots", title: "titlescreens", marquee: "marquees", fanart: "fanart" };
  function art(id, kind = "cover") {
    const g = library().find((x) => x.id === id);
    if (!g || !ART[kind]) return null;
    const base = path.basename(g.rom), title = String(g.title || "");
    const stems = [... new Set([base, base.replace(/\.[A-Za-z0-9]{1,4}$/, ""), title, title.replace(/:\s*/g, " - "), title.replace(/[:']/g, "")])].filter(Boolean);
    const dir = path.join(path.dirname(cfg.libraryFile), "ES-DE", "downloaded_media", g.system, ART[kind]);
    for (const stem of stems) for (const ext of [".png", ".jpg"]) {
      const f = path.join(dir, stem + ext);
      if (fs.existsSync(f)) return { file: f, type: ext === ".png" ? "image/png" : "image/jpeg" };
    }
    return null;
  }
  function decorate(g, who) {
    const h = state.hosts;
    const hosts = routeHosts(g, who);
    const route = hosts.find((x) => (h[x] || {}).available) || null;
    const first = h[hosts[0]] || {};
    return {
      ...g,
      coverUrl: "/api/games/art/" + g.id,
      screenshotUrl: "/api/games/art/" + g.id + "?kind=screenshot",
      playVia: route,
      available: Boolean(route),
      previewUrl: preview && preview.has(g.id) ? "/api/games/preview/" + g.id : null,
      plays: (hist[g.id] || {}).n || 0,
      lastPlayed: (hist[g.id] || {}).last || 0,
      wakeable: !route && hosts.some((x) => PCS[x] && PCS[x].wol !== false && (h[x] || {}).reason === "powered off"),
      wakeHost: !route ? hosts.find((x) => PCS[x] && PCS[x].wol !== false && (h[x] || {}).reason === "powered off") || null : null,
      pcInUse: PCS[route] && busyBy[route] ? { title: busyBy[route].title, where: where(busyBy[route].by), thisGame: busyBy[route].id === g.id, pc: PCS[route].label } : null,
      unavailableReason: route ? null : (first.label || "Host") + " is " + (first.reason || "unavailable")
    };
  }
  function pcBusyFor(key, ip) {
    const b = busyBy[key], l = lastLaunchBy[key];
    if (!b) return null;
    if (l && l.ip === ip && (!b.id || b.id === l.id)) return null;
    return b;
  }
  const locks = {};
  const wolfTitle = (t) => String(t).replace(/'/g, "’").replace(/:/g, " -");
  return {
    art,
    rawLibrary: () => library(),
    setPreview(p) {
      preview = p;
    },
    hosts: () => state,
    library({ bucket, system, room, allow } = {}) {
      const items = library().filter((g) => (!bucket || g.bucket === bucket) && (!system || g.system === system) && (!allow || allow(g))).map((g) => decorate(g, { room }));
      const gk = usesGr({ room }) ? "pc2" : "pc", gb = busyBy[gk];
      return {
        at: state.at,
        hosts: state.hosts,
        pcInUse: gb ? { title: gb.title, where: where(gb.by), pc: PCS[gk].label } : null,
        rows: [...BUCKETS, ...[...new Set(items.map((g) => g.bucket))].filter((b) => b && !BUCKETS.includes(b)).sort()].map((b) => ({ title: b, items: items.filter((g) => g.bucket === b) })).filter((r) => r.items.length),
        collections: [...new Set(items.flatMap((g) => g.collections || []))].sort().map((c) => ({ title: c, items: items.filter((g) => (g.collections || []).includes(c)) })),
        count: items.length,
        pcWakeSec: wakeEstimate(gk)
      };
    },
    async shutdownPc(force = false) {
      const H = HOSTS["pc"];
      if (!await probe(H.host, H.lanPort, 1200)) return { ok: true, alreadyOff: true };
      if (!force) {
        await refreshBusy().catch(() => {
        });
        const pb = busyBy["pc"];
        if (pb) return { ok: false, busy: true, error: "A game is streaming from Gaming PC right now" + (pb.by ? " (" + pb.title + " in " + where(pb.by) + ")" : "") };
      }
      const key = path.join(cfg.dataDir || "/app/data", "pc-shutdown.key");
      const args = [
        "-i",
        key,
        "-o",
        "BatchMode=yes",
        "-o",
        "ConnectTimeout=6",
        "-o",
        "StrictHostKeyChecking=accept-new",
        "-o",
        "UserKnownHostsFile=" + path.join(cfg.dataDir || "/app/data", "pc-known_hosts"),
        (cfg.pcUser || "gamer") + "@" + H.host
      ];
      return await new Promise((resolve) => {
        require("child_process").execFile("ssh", args, { timeout: 2e4 }, (err, so, se) => {
          const msg = String(se || "").trim();
          if (err && /denied|refused|timed out|resolve|No such file|bad permissions|UNPROTECTED|Host key/i.test(msg)) {
            log("games", "shutdown Gaming PC failed: " + (msg || err.message));
            return resolve({ ok: false, error: "Gaming PC didn’t accept the shutdown" });
          }
          log("games", "shutdown Gaming PC sent" + (force ? " (forced past a running game)" : ""));
          refresh().catch(() => {
          });
          resolve({ ok: true });
        });
      });
    },
    pc() {
      const h = (state.hosts || {})["pc"] || {};
      return {
        on: Boolean(h.available) || h.reason === "streaming app not running",
        streaming: Boolean(h.available),
        reason: h.reason || null,
        estimateSec: wakeEstimate(),
        inUse: busyBy["pc"] ? { title: busyBy["pc"].title, where: where(busyBy["pc"].by), since: busyBy["pc"].since } : null
      };
    },
    async wakePc() {
      const H = HOSTS["pc"];
      if (await probe(H.host, H.lanPort, 1200)) return { ok: true, alreadyOn: true, estimateSec: 0 };
      const sent = await sendWake("[re]tuned power card");
      if (!sent) return { ok: false, error: "Couldn’t send the wake-up" };
      const t0 = Date.now();
      (async () => {
        while (Date.now() - t0 < 15e4 && !await probe(H.host, H.port)) await new Promise((r) => setTimeout(r, 3e3));
        if (Date.now() - t0 < 15e4) {
          await new Promise((r) => setTimeout(r, 8e3));
          noteWake((Date.now() - t0) / 1e3);
        }
        refresh().catch(() => {
        });
      })();
      return { ok: true, alreadyOn: false, estimateSec: wakeEstimate() };
    },
    async play(id, clientIp, room) {
      const g0 = library().find((x) => x.id === id);
      if (!g0) return { ok: false, error: "unknown game" };
      let g = decorate(g0, { room });
      if (!g.available && g.wakeable) {
        const wk = g.wakeHost || "pc", H = HOSTS[wk];
        await sendWake("for " + g.title, wk);
        const t0 = Date.now();
        while (Date.now() - t0 < 15e4 && !await probe(H.host, H.port)) await new Promise((r) => setTimeout(r, 3e3));
        await refresh();
        g = decorate(g0, { room });
        if (!g.available) return { ok: false, error: PCS[wk].label + " didn’t wake up - check it’s plugged into the wall and try again" };
        await new Promise((r) => setTimeout(r, 8e3));
        noteWake((Date.now() - t0) / 1e3, wk);
      }
      if (!g.available) return { ok: false, error: g.unavailableReason };
      if (PCS[g.playVia]) {
        const pc = PCS[g.playVia], ip0 = String(clientIp || "").replace(/^::ffff:/, "");
        await refreshBusyOne(pc).catch((e) => log("games", "busy: " + e.message));
        const b = pcBusyFor(pc.key, ip0);
        if (b) {
          log("games", "refused " + g.title + " for " + ip0 + " - " + pc.label + " in use (" + b.title + (b.by ? " on " + b.by : "") + ")");
          return { ok: false, busy: true, error: pc.label + " is in use" + (b.by ? " in " + where(b.by) : "") + " – " + b.title + ". Try again when they’ve finished." };
        }
        lastLaunchBy[pc.key] = { ip: ip0, id: g.id };
      }
      played(g.id);
      if (g.playVia === "server") {
        const ip = String(clientIp || "").replace(/^::ffff:/, "");
        const prev = locks[ip] || Promise.resolve();
        let release;
        locks[ip] = new Promise((r) => {
          release = r;
        });
        await prev;
        setTimeout(() => release(), 4e3);
        try {
          await request(BRIDGE + "/stop?ip=" + encodeURIComponent(ip), { method: "POST", timeout: 12e3 });
        } catch (e) {
          log("games", "wolf-bridge stop failed: " + e.message);
        }
        let appId = null;
        try {
          const r = await request(BRIDGE + "/apps", { timeout: 4e3 });
          const a = (JSON.parse(r.body || "{}").apps || []).find((x) => x.title === wolfTitle(g.title));
          if (a) appId = String(a.id);
        } catch (e) {
          log("games", "wolf-bridge apps failed: " + e.message);
        }
        log("games", "play " + g.title + " via server for " + ip + (appId ? " app " + appId : " (by name)"));
        const extras = { Name: MOONLIGHT_HOST, AppName: wolfTitle(g.title) };
        if (appId) extras.AppId = appId;
        return { ok: true, title: g.title, via: "server", launch: { component: "com.limelight/.ShortcutTrampoline", extras } };
      }
      if (PCS[g.playVia]) {
        log("games", "play " + g.title + " via " + g.playVia + " for " + String(clientIp || "").replace(/^::ffff:/, ""));
        const extras = { Name: PCS[g.playVia].moonlight, AppName: wolfTitle(g.title) };
        try {
          const ids = JSON.parse(fs.readFileSync(path.join(path.dirname(cfg.libraryFile), "apollo-ids.json"), "utf8"));
          if (ids[extras.AppName]) extras.AppId = String(ids[extras.AppName]);
        } catch (e) {
          log("games", "apollo-ids.json: " + e.message);
        }
        return { ok: true, title: g.title, via: g.playVia, launch: { component: "com.limelight/.ShortcutTrampoline", extras } };
      }
      return { ok: false, error: "route " + g.playVia + " not supported yet" };
    }
  };
};
