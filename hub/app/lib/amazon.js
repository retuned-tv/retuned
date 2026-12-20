"use strict";
const { log, request } = require("./util");
module.exports = function amazon({ haUrl, haToken }) {
  const base = String(haUrl || "").replace(/\/+$/, "");
  const listeners = [];
  let state = { type: "amazon", parcels: [], home: null };
  let lastJson = "";
  const said =  new Map();
  const ha = async (p) => {
    const r = await request(base + p, { headers: { Authorization: "Bearer " + haToken }, timeout: 8e3 });
    if (r.status !== 200) throw new Error("HA " + r.status);
    return JSON.parse(r.body.toString());
  };
  const emit = (ev) => listeners.forEach((f) => {
    try {
      f(ev);
    } catch (e) {
      log("amazon", "listener " + e.message);
    }
  });
  async function poll() {
    if (!base || !haToken) return;
    if (!state.home) {
      try {
        const c = await ha("/api/config");
        state.home = { lat: c.latitude, lon: c.longitude };
      } catch (_) {
      }
    }
    let all;
    try {
      all = await ha("/api/states");
    } catch (e) {
      log("amazon", "HA read failed: " + e.message);
      return;
    }
    const parcels =  new Map();
    for (const s of all) {
      const a = s.attributes || {};
      if (!s.entity_id.startsWith("sensor.") || !a.barcode || !a.raw || !/^amazon\./.test(String(a.raw.domain || ""))) continue;
      const status = a.status || s.state;
      const code = String(a.barcode);
      if (status === "delivered") {
        const k = said.get(code);
        if (k && !k.delivered) {
          k.delivered = true;
          emit({ type: "toast", kind: "amazon", text: "Amazon parcel delivered", sub: shortTitle(a) });
        }
        continue;
      }
      if (status !== "out_for_delivery") continue;
      const raw = a.raw || {};
      parcels.set(code, { code, title: shortTitle(a), stops: num(raw.stops_away), nextStop: false, lat: null, lon: null, at: null });
    }
    for (const s of all) {
      if (!s.entity_id.startsWith("device_tracker.")) continue;
      const a = s.attributes || {};
      if (!a.barcode || !("stops_remaining" in a)) continue;
      const code = String(a.barcode);
      const p = parcels.get(code) || { code, title: "Amazon parcel", stops: null, nextStop: false, lat: null, lon: null, at: null };
      if (num(a.stops_remaining) != null) p.stops = num(a.stops_remaining);
      p.nextStop = a.next_stop === true;
      if (typeof a.latitude === "number" && typeof a.longitude === "number") {
        p.lat = a.latitude;
        p.lon = a.longitude;
      }
      p.at = a.located_at || s.last_updated || null;
      parcels.set(p.code, p);
    }
    state = { type: "amazon", parcels: [...parcels.values()], home: state.home };
    const j = JSON.stringify(state);
    if (j !== lastJson) {
      lastJson = j;
      emit(state);
    }
    for (const p of state.parcels) if (!said.has(p.code)) said.set(p.code, { delivered: false });
    if (said.size > 50) said.delete(said.keys().next().value);
  }
  const num = (v) => v == null || v === "" || Number.isNaN(+v) ? null : +v;
  function shortTitle(a) {
    const c = a.contents || a.raw && a.raw.title || a.friendly_name || "Amazon parcel";
    const t = Array.isArray(c) ? c.join(", ") : String(c);
    return t.length > 60 ? t.slice(0, 57) + "..." : t;
  }
  setInterval(() => {
    const hr = ( new Date()).getHours();
    if (hr >= 6) poll().catch((e) => log("amazon", e.message));
  }, 3e4);
  setTimeout(() => poll().catch(() => {
  }), 5e3);
  return { state: () => state, onEvent: (f) => listeners.push(f), poll };
};
