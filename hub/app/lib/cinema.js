"use strict";
const fs = require("fs"), path = require("path");
const { log, getJson, postJson, every } = require("./util");
module.exports = function createCinema(cfg) {
  const HA = (cfg.haUrl || "").replace(/\/+$/, ""), AUTH = { Authorization: "Bearer " + cfg.haToken };
  const PLEX = (cfg.plexUrl || "").replace(/\/+$/, "");
  const conf = () => ({
    enabled: false,
    lights: [],
    dimPct: 10,
    transition: 3,
    pauseAutomations: [],
    hardOff: "21:10",
    stopDebounceSec: 20,
    restoreTransition: 7,
    plexPlayerAddress: "",
    pausePct: 30,
    pauseDelaySec: 3,
    apps: [],
    followPlayback: [],
    ...cfg.config() || {}
  });
  let active = false, pausedByUs = [], restoreOk = false, stopT = null, lastPlex = null, busy = Promise.resolve();
  let brightHold = null;
  let dimmedLights = [], pauseLifted = false, pauseT = null;
  const sources =  new Map();
  const appSeen =  new Map();
  const status = { active: false, sources: [], last: null };
  const SAVE = cfg.dataDir ? path.join(cfg.dataDir, "cinema-state.json") : null;
  const listSources = () => [...sources].map(([k, v]) => k + (v === "paused" ? " (paused)" : ""));
  const save = () => {
    status.active = active;
    status.sources = listSources();
    if (SAVE) try {
      fs.writeFileSync(SAVE, JSON.stringify({ active, pausedByUs, restoreOk, manual: sources.has("manual"), brightHold, dimmedLights, pauseLifted }));
    } catch (_) {
    }
  };
  try {
    if (SAVE && fs.existsSync(SAVE)) {
      const j = JSON.parse(fs.readFileSync(SAVE, "utf8"));
      active = Boolean(j.active);
      pausedByUs = j.pausedByUs || [];
      restoreOk = Boolean(j.restoreOk);
      brightHold = j.brightHold || null;
      dimmedLights = j.dimmedLights || [];
      pauseLifted = Boolean(j.pauseLifted);
      if (j.manual) sources.set("manual", "playing");
      status.active = active;
      status.sources = listSources();
    }
  } catch (_) {
  }
  const svc = (domain, service, data) => postJson(HA + "/api/services/" + domain + "/" + service, data, { headers: AUTH, timeout: 8e3 });
  const state = (e) => getJson(HA + "/api/states/" + e, { headers: AUTH, timeout: 6e3 });
  const pastHardOff = (c) => {
    const [h, m] = String(c.hardOff || "21:10").split(":").map(Number);
    const n = new Date(( new Date()).toLocaleString("en-US", { timeZone: process.env.TZ || "UTC" }));
    return n.getHours() * 60 + n.getMinutes() >= h * 60 + m || n.getHours() < 5;
  };
  const note = (s) => {
    status.last = ( new Date()).toISOString() + " " + s;
    log("cinema", s);
  };
  const serial = (fn) => busy = busy.then(fn, fn).catch((e) => {
    note("error: " + e.message);
    return { ok: false };
  });
  const anyPlaying = () => [...sources.values()].includes("playing");
  const follow = async (on) => {
    const ents = conf().followPlayback || [];
    if (ents.length && HA) await svc("homeassistant", on ? "turn_on" : "turn_off", { entity_id: ents }).catch((e) => note("follow: " + e.message));
  };
  async function dim() {
    const c = conf();
    if (!c.enabled || !HA) return;
    if (!anyPlaying()) return;
    if (active && pauseLifted) {
      pauseLifted = false;
      save();
      if (dimmedLights.length) await svc("light", "turn_on", { entity_id: dimmedLights, brightness_pct: c.dimPct, transition: c.transition });
      note("resumed - " + dimmedLights.length + " lights back to " + c.dimPct + "%");
      return;
    }
    const st = await Promise.all(c.lights.map((e) => state(e).catch(() => null)));
    const on = c.lights.filter((e, i) => st[i] && st[i].state === "on");
    const pct = (i) => Math.round((st[i].attributes.brightness || 0) / 2.55);
    const hot = c.lights.filter((e, i) => st[i] && st[i].state === "on" && pct(i) > c.dimPct + 5);
    if (!on.length) {
      if (!active) {
        note("playback started - living-room lights already off, nothing to do");
        await follow(true);
      }
      active = true;
      save();
      return;
    }
    if (active && !hot.length) return;
    await svc("scene", "create", { scene_id: "retuned_cinema_restore", snapshot_entities: on });
    restoreOk = true;
    const autos = await Promise.all(c.pauseAutomations.map((e) => state(e).catch(() => null)));
    const nowOn = c.pauseAutomations.filter((e, i) => autos[i] && autos[i].state === "on" && !pausedByUs.includes(e));
    if (nowOn.length) await svc("automation", "turn_off", { entity_id: nowOn, stop_actions: true });
    const fromBright = brightHold ? brightHold.paused || [] : [];
    pausedByUs = [... new Set([...pausedByUs, ...nowOn, ...fromBright])];
    brightHold = null;
    await svc("light", "turn_on", { entity_id: on, brightness_pct: c.dimPct, transition: c.transition });
    dimmedLights = on;
    const was = active;
    active = true;
    save();
    if (!was) await follow(true);
    note((was ? "re-dimmed" : "playback started - dimmed") + " " + on.length + " lights to " + c.dimPct + "%, routines paused: " + pausedByUs.length);
  }
  async function lift() {
    const c = conf();
    if (!c.enabled || !active || pauseLifted || anyPlaying() || !sources.size) return;
    if (pastHardOff(c)) {
      note("paused after " + c.hardOff + " - lights left alone");
      return;
    }
    if (!dimmedLights.length) return;
    await svc("light", "turn_on", { entity_id: dimmedLights, brightness_pct: c.pausePct, transition: 2 });
    pauseLifted = true;
    save();
    note("paused - " + dimmedLights.length + " lights up to " + c.pausePct + "%");
  }
  async function restore() {
    const c = conf();
    if (!active) return;
    const paused = pausedByUs, hadScene = restoreOk;
    active = false;
    pausedByUs = [];
    restoreOk = false;
    dimmedLights = [];
    pauseLifted = false;
    save();
    await follow(false);
    if (pastHardOff(c)) {
      note("playback stopped after " + c.hardOff + " - leaving the room to the nightly cut-off");
      return;
    }
    if (hadScene) await svc("scene", "turn_on", { entity_id: "scene.retuned_cinema_restore", transition: c.restoreTransition ?? 7 });
    if (paused.length) await svc("automation", "turn_on", { entity_id: paused });
    note("playback stopped - lights restored" + (paused.length ? ", routines re-enabled" : ""));
  }
  function changed() {
    status.sources = listSources();
    if (sources.size) {
      clearTimeout(stopT);
      stopT = null;
      if (anyPlaying()) {
        clearTimeout(pauseT);
        pauseT = null;
        serial(dim);
      } else if (!pauseT) pauseT = setTimeout(() => {
        pauseT = null;
        serial(lift);
      }, conf().pauseDelaySec * 1e3);
    } else {
      clearTimeout(pauseT);
      pauseT = null;
      if (active && !stopT) stopT = setTimeout(() => {
        stopT = null;
        if (!sources.size) serial(restore);
      }, conf().stopDebounceSec * 1e3);
    }
  }
  function set(src, st) {
    const had = sources.get(src) || null;
    if (st) sources.set(src, st);
    else sources.delete(src);
    if (had !== st) {
      save();
      changed();
    }
  }
  async function pollPlex() {
    const c = conf();
    if (!c.enabled || !PLEX || !(c.plexPlayerAddress || c.plexPlayerId)) return;
    try {
      const j = await getJson(PLEX + "/status/sessions?X-Plex-Token=" + encodeURIComponent(cfg.plexToken), { headers: { Accept: "application/json" }, timeout: 6e3 });
      const vids = ((j.MediaContainer || {}).Metadata || []).filter((m) => m.Player && m.type !== "track" && (c.plexPlayerId && m.Player.machineIdentifier === c.plexPlayerId || c.plexPlayerAddress && m.Player.address === c.plexPlayerAddress));
      const st = vids.some((m) => ["playing", "buffering"].includes(m.Player.state)) ? "playing" : vids.some((m) => m.Player.state === "paused") ? "paused" : null;
      if (st !== lastPlex) {
        lastPlex = st;
        set("plex", st);
      }
    } catch (_) {
    }
  }
  every("cinema-plex", 5e3, pollPlex);
  setTimeout(() => {
    if (active && !sources.size) changed();
  }, 15e3);
  function reportApp(pkg, st) {
    pkg = String(pkg || "");
    if (!(conf().apps || []).includes(pkg)) return false;
    const key = "app:" + pkg, s = st === "playing" || st === "paused" ? st : null;
    if (s) appSeen.set(key, Date.now());
    else appSeen.delete(key);
    set(key, s);
    return true;
  }
  setInterval(() => {
    for (const [k, t] of appSeen) if (Date.now() - t > 75e3) {
      appSeen.delete(k);
      note(k + " stopped reporting - dropped");
      set(k, null);
    }
  }, 15e3);
  async function brightExpire() {
    if (!brightHold || Date.now() < brightHold.until) return;
    const paused = brightHold.paused || [];
    brightHold = null;
    save();
    if (pastHardOff(conf())) {
      note("bright hold ended after the cut-off - routines left to the nightly rule");
      return;
    }
    if (paused.length) await svc("automation", "turn_on", { entity_id: paused });
    note("bright hold ended - re-enabled " + paused.length + " routines");
  }
  setInterval(() => serial(brightExpire), 6e4);
  async function doBright() {
    const c = conf();
    sources.clear();
    appSeen.clear();
    clearTimeout(stopT);
    stopT = null;
    clearTimeout(pauseT);
    pauseT = null;
    const autos = await Promise.all(c.pauseAutomations.map((e) => state(e).catch(() => null)));
    const toPause = [... new Set([...pausedByUs, ...brightHold ? brightHold.paused : [], ...c.pauseAutomations.filter((e, i) => autos[i] && autos[i].state === "on")])];
    active = false;
    pausedByUs = [];
    restoreOk = false;
    dimmedLights = [];
    pauseLifted = false;
    if (toPause.length) await svc("automation", "turn_off", { entity_id: toPause, stop_actions: true });
    brightHold = { paused: toPause, until: Date.now() + 36e5 };
    save();
    await svc("light", "turn_on", { entity_id: c.lights, brightness_pct: 100, transition: 2 });
    note("bright: all lights 100%, paused " + toPause.length + " routines for 1 h");
    return { ok: true };
  }
  async function manual() {
    if (active || sources.has("manual")) {
      sources.clear();
      appSeen.clear();
      clearTimeout(stopT);
      stopT = null;
      clearTimeout(pauseT);
      pauseT = null;
      await restore();
      save();
      return { ok: true, on: false };
    }
    if (!conf().enabled) return { ok: false, error: "disabled" };
    sources.set("manual", "playing");
    save();
    await dim();
    return { ok: true, on: true };
  }
  return {
    action: (a) => serial(a === "cinema" ? manual : a === "bright" ? doBright : async () => ({ ok: false })),
    actionState: (a) => a === "cinema" ? active : null,
    report: (src, on) => {
      if (/^(live|youtube)$/.test(src)) set(src, on ? "playing" : null);
    },
    reportApp,
    status: () => ({ ...status, enabled: conf().enabled, pausedByUs: [...pausedByUs], brightHold, dimmedLights: [...dimmedLights], pauseLifted })
  };
};
