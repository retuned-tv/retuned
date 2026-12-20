"use strict";
const crypto = require("crypto");
const fs = require("fs"), path = require("path");
const { log, getJson, postJson, every } = require("./util");
module.exports = function createHome(cfg) {
  const HA = (cfg.haUrl || "").replace(/\/+$/, ""), AUTH = { Authorization: "Bearer " + cfg.haToken };
  let tiles = [];
  const listeners = [], requests =  new Map();
  const configured = Boolean(HA && cfg.haToken);
  const AC_AUTOS = ["automation.living_room_ac_heating", "automation.living_room_ac_cooling"];
  const AC_FLAGS = ["input_boolean.lr_ac_heat_owned", "input_boolean.lr_ac_cool_owned"];
  const AC_SAVE = cfg.dataDir ? path.join(cfg.dataDir, "ac-override.json") : null;
  let acOv = null;
  try {
    if (AC_SAVE && fs.existsSync(AC_SAVE)) acOv = JSON.parse(fs.readFileSync(AC_SAVE, "utf8"));
  } catch (_) {
  }
  const acSave = () => {
    if (AC_SAVE) try {
      fs.writeFileSync(AC_SAVE, JSON.stringify(acOv));
    } catch (_) {
    }
  };
  const haSvc = (d, sv, data) => postJson(HA + "/api/services/" + d + "/" + sv, data, { headers: AUTH, timeout: 1e4 });
  async function acHold() {
    const hrs = cfg.acOverrideHours || 3;
    if (!acOv) {
      const st = await Promise.all(AC_AUTOS.map((e) => getJson(HA + "/api/states/" + e, { headers: AUTH, timeout: 6e3 }).catch(() => null)));
      const paused = AC_AUTOS.filter((e, i) => st[i] && st[i].state === "on");
      if (paused.length) await haSvc("automation", "turn_off", { entity_id: paused, stop_actions: true });
      await haSvc("input_boolean", "turn_off", { entity_id: AC_FLAGS }).catch(() => {
      });
      acOv = { paused, until: 0 };
      log("home", "ac override: paused " + paused.join(", "));
    }
    acOv.until = Date.now() + hrs * 36e5;
    acSave();
  }
  async function acRelease(why) {
    if (!acOv) return;
    const paused = acOv.paused || [];
    if (paused.length) await haSvc("automation", "turn_on", { entity_id: paused }).catch(() => {
    });
    log("home", "ac override released (" + why + "): re-enabled " + paused.join(", "));
    acOv = null;
    acSave();
  }
  setInterval(() => {
    if (acOv && Date.now() > acOv.until) acRelease("timeout").catch(() => {
    });
  }, 6e4);
  const state = (e) => getJson(HA + "/api/states/" + e, { headers: AUTH, timeout: 6e3 });
  async function refreshTiles() {
    if (!configured) return;
    const out = [];
    for (const t of cfg.haTiles()) {
      const id = t.id || t.entityId;
      try {
        if (t.climate) {
          const c = await state(t.climate.entity);
          const on = c.state === t.climate.mode;
          out.push({
            entityId: id,
            name: t.name,
            icon: t.icon || null,
            state: on ? "on" : c.state === "unavailable" ? "unavailable" : "off",
            type: "climate",
            unit: null,
            detail: on ? (acOv ? "Manual · " : "") + (t.climate.mode === "fan_only" ? "Fan " + (c.attributes.fan_mode || "") : c.attributes.temperature != null ? c.attributes.temperature + "° set" : "on") + " · " + (c.attributes.current_temperature != null ? c.attributes.current_temperature + "° at unit" : "") : t.sub || "",
            toggleable: true
          });
        } else if (t.action) {
          const a = cfg.actionState ? cfg.actionState(t.action) : null;
          out.push({ entityId: id, name: t.name, icon: t.icon || null, state: a === true ? "on" : a === false ? "off" : "ready", type: "action", unit: null, toggleable: true });
        } else if (t.entities) {
          const st = await Promise.all(t.entities.map((e) => state(e).catch(() => null)));
          const on = st.filter((x) => x && x.state === "on");
          const bri = on.map((x) => x.attributes.brightness).filter((b) => b != null);
          const pct = bri.length ? Math.round(Math.max(...bri) / 2.55) : null;
          out.push({
            entityId: id,
            name: t.name,
            icon: t.icon || null,
            state: on.length ? "on" : st.every((x) => !x || x.state === "unavailable") ? "unavailable" : "off",
            type: "lights",
            unit: null,
            detail: on.length ? (pct != null ? pct + "%" : "on") + (t.entities.length > 1 ? " · " + on.length + "/" + t.entities.length : "") : "off",
            toggleable: true
          });
        } else {
          const s = await state(t.entityId);
          const val = s.attributes.unit_of_measurement ? Math.round(parseFloat(s.state) * 10) / 10 + s.attributes.unit_of_measurement : s.state;
          out.push({
            entityId: id,
            name: t.name || s.attributes.friendly_name || t.entityId,
            icon: t.icon || null,
            state: s.state,
            type: t.type || t.entityId.split(".")[0],
            unit: s.attributes.unit_of_measurement || null,
            detail: val,
            toggleable: /^(light|switch|fan|input_boolean)\./.test(t.entityId) || t.entityId.startsWith("scene.")
          });
        }
      } catch (_) {
        out.push({ entityId: id, name: t.name || id, icon: t.icon || null, state: "unavailable", type: "unknown", detail: "unavailable", toggleable: false });
      }
    }
    tiles = out;
  }
  async function toggle(id) {
    const t = cfg.haTiles().find((x) => (x.id || x.entityId) === id);
    if (!configured || !t) return { ok: false, error: "not-allowed" };
    if (t.climate) {
      const c = t.climate, cur = await state(c.entity);
      const E = { entity_id: c.entity };
      const call = (svc, data) => postJson(HA + "/api/services/climate/" + svc, { ...E, ...data }, { headers: AUTH, timeout: 1e4 });
      if (cur.state === c.mode) {
        await call("set_hvac_mode", { hvac_mode: "off" });
        await acRelease("pressed again");
      } else {
        await acHold();
        await call("set_hvac_mode", { hvac_mode: c.mode });
        if (c.temp != null) await call("set_temperature", { temperature: c.temp }).catch(() => {
        });
        if (c.fan) await call("set_fan_mode", { fan_mode: c.fan }).catch(() => {
        });
        if (c.preset) await call("set_preset_mode", { preset_mode: c.preset }).catch(() => {
        });
      }
      setTimeout(() => refreshTiles().catch(() => {
      }), 2500);
      return { ok: true, off: cur.state === c.mode };
    }
    if (t.action) {
      const r = cfg.runAction ? await cfg.runAction(t.action) : { ok: false };
      setTimeout(() => refreshTiles().catch(() => {
      }), 1500);
      return r;
    }
    if (t.entities) {
      const cur = tiles.find((x) => x.entityId === id);
      const svc = cur && cur.state === "on" ? "light/turn_off" : "light/turn_on";
      await postJson(HA + "/api/services/" + svc, { entity_id: t.entities, transition: 1 }, { headers: AUTH, timeout: 8e3 });
    } else {
      const svc = t.entityId.startsWith("scene.") ? "scene/turn_on" : "homeassistant/toggle";
      await postJson(HA + "/api/services/" + svc, { entity_id: t.entityId }, { headers: AUTH, timeout: 8e3 });
    }
    setTimeout(() => refreshTiles().catch(() => {
    }), 1200);
    return { ok: true };
  }
  async function inputStatus(inp) {
    if (!configured) return { available: false, reason: "ha-not-configured" };
    if (inp.disabledReason) return { available: false, reason: inp.disabledReason };
    try {
      const s = await state(inp.tvEntity);
      const available = s.state === "on";
      return { available, reason: available ? null : "tv-" + s.state, currentSource: s.attributes.source || null };
    } catch (e) {
      return { available: false, reason: "ha-error" };
    }
  }
  async function listInputs(room) {
    const out = [];
    for (const i of cfg.inputs()) {
      if (room && i.room && i.room !== room) continue;
      const st = await inputStatus(i);
      out.push({
        id: i.id,
        label: i.label,
        room: i.room || null,
        kind: "tv_input",
        armed: cfg.inputsArmed,
        available: cfg.inputsArmed && st.available,
        reason: !cfg.inputsArmed ? "not-armed" : st.reason,
        confirmable: Boolean(i.confirmSource),
        timeoutMs: i.timeoutMs || 8e3
      });
    }
    return out;
  }
  function emit(req) {
    listeners.forEach((f) => f({ type: "input_state", ...publicReq(req) }));
  }
  const publicReq = (r) => ({ requestId: r.id, inputId: r.inputId, state: r.state, reason: r.reason || null, at: r.at, updatedAt: r.updatedAt });
  function setState(r, s, reason) {
    r.state = s;
    r.reason = reason || null;
    r.updatedAt = ( new Date()).toISOString();
    emit(r);
  }
  async function activate(inputId, opts = {}) {
    const inp = cfg.inputs().find((i) => i.id === inputId);
    if (!inp) return { state: "failed", reason: "unknown-input" };
    const r = { id: crypto.randomUUID(), inputId, at: ( new Date()).toISOString(), state: "pending" };
    requests.set(r.id, r);
    if (requests.size > 50) requests.delete(requests.keys().next().value);
    if (!cfg.inputsArmed) {
      setState(r, "unavailable", "not-armed");
      return publicReq(r);
    }
    const st = await inputStatus(inp);
    if (!st.available) {
      setState(r, "unavailable", st.reason);
      return publicReq(r);
    }
    r.updatedAt = r.at;
    (async () => {
      try {
        const cmds = Array.isArray(inp.command) ? inp.command : [inp.command];
        const svc = { entity_id: inp.remoteEntity, command: cmds.length === 1 ? cmds[0] : cmds };
        if (cmds.length > 1 && inp.delaySecs) svc.delay_secs = inp.delaySecs;
        if (inp.device) svc.device = inp.device;
        await postJson(HA + "/api/services/remote/send_command", svc, { headers: AUTH, timeout: 8e3 + cmds.length * 1e3 * (inp.delaySecs || 0.4) });
        log("input", inputId + ": sent " + (inp.commandNames || cmds.map((c) => String(c).slice(0, 16) + "...")).join(" + "));
        const ch = String(opts.channel || "").replace(/\D/g, "");
        if (ch && inp.tune && inp.tune.codes) {
          const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
          const sendIr = (code) => postJson(HA + "/api/services/remote/send_command", { entity_id: inp.remoteEntity, command: code }, { headers: AUTH, timeout: 8e3 });
          await sleep(inp.tune.afterMs || 6e3);
          for (const step of inp.tune.steps || ["{digits}"]) {
            if (step.startsWith("wait:")) {
              await sleep(+step.slice(5) || 1e3);
              continue;
            }
            if (step === "{digits}") {
              for (const d of ch) {
                await sendIr(inp.tune.codes["d" + d]);
                await sleep(inp.tune.digitMs || 400);
              }
              continue;
            }
            if (!inp.tune.codes[step]) throw new Error("tune: no IR code for " + step);
            await sendIr(inp.tune.codes[step]);
            await sleep(inp.tune.stepMs || 800);
          }
          log("input", inputId + ": tuned " + ch + " (" + (inp.tune.steps || []).join(" ") + ")");
        }
        if (!inp.confirmSource) return setState(r, "accepted", "no-acknowledgement");
        const deadline = Date.now() + (inp.timeoutMs || 8e3);
        while (Date.now() < deadline) {
          await new Promise((res) => setTimeout(res, 700));
          try {
            const s = await state(inp.tvEntity);
            if (String(s.attributes.source || "").toLowerCase() === inp.confirmSource.toLowerCase()) return setState(r, "confirmed");
          } catch (_) {
          }
        }
        setState(r, "failed", "timeout");
      } catch (e) {
        log("input", inputId + " failed: " + e.message);
        setState(r, "failed", "command-error");
      }
    })();
    return publicReq(r);
  }
  every("ha-tiles", 15e3, refreshTiles);
  return {
    tiles: () => tiles,
    toggle,
    listInputs,
    activate,
    request: (id) => requests.has(id) ? publicReq(requests.get(id)) : null,
    onEvent: (f) => listeners.push(f),
    configured
  };
};
