"use strict";
const WebSocket = require("ws");
const { log, getJson, request, every } = require("./util");
module.exports = function createCameras(cfg) {
  const UNVR = (cfg.unvrUrl || "").replace(/\/+$/, ""), KEY = cfg.unvrKey;
  const H = { "X-API-KEY": KEY };
  let protect = [];
  const listeners = [];
  const lastEvent =  new Map();
  const evIndex =  new Map();
  const recent = [];
  let seq = 0;
  const list = () => cfg.cameras().map((c) => {
    const p = protect.find((x) => c.protectName && x.name.toLowerCase() === c.protectName.toLowerCase() || c.protectMac && x.mac && x.mac.toLowerCase().replace(/:/g, "") === c.protectMac.toLowerCase().replace(/:/g, ""));
    const base = cfg.publicBase || "";
    return {
      id: c.id,
      name: c.name,
      isDoorbell: Boolean(c.isDoorbell),
      portrait: Boolean(c.portrait),
      online: p ? p.state === "CONNECTED" : null,
      previewUrl: p ? base + "/api/cameras/" + c.id + "/snapshot" : null,
      streamUrl: c.go2rtcSrc ? base + "/go2rtc/api/stream.m3u8?src=" + encodeURIComponent(c.go2rtcSrc) : null,
      mseUrl: c.go2rtcSrc ? base + "/go2rtc/api/ws?src=" + encodeURIComponent(c.go2rtcSrc) : null,
      protectId: p ? p.id : null,
      ptz: Boolean(c.ptz),
      digitalZoom: Boolean(c.digitalZoom),
      popupCamera: c.popupCamera || null,
      hdMseUrl: c.go2rtcSrcHd ? base + "/go2rtc/api/ws?src=" + encodeURIComponent(c.go2rtcSrcHd) : null,
      hdStreamUrl: c.go2rtcSrcHd ? base + "/go2rtc/api/stream.m3u8?src=" + encodeURIComponent(c.go2rtcSrcHd) : null
    };
  });
  async function refresh() {
    if (!UNVR || !KEY) return;
    const j = await getJson(UNVR + "/proxy/protect/integration/v1/cameras", { headers: H, insecure: true, timeout: 1e4 });
    protect = (j || []).map((c) => ({ id: c.id, name: c.name || "", mac: c.mac || "", state: c.state || null, model: c.modelKey || null }));
  }
  async function snapshot(id, hq) {
    const c = list().find((x) => x.id === id);
    if (!c || !c.protectId) return null;
    const get = (h) => request(
      UNVR + "/proxy/protect/integration/v1/cameras/" + c.protectId + "/snapshot?highQuality=" + (h ? "true" : "false"),
      { headers: H, insecure: true, timeout: 8e3 }
    );
    let r = await get(hq);
    if (r.status !== 200 && hq) r = await get(false);
    return r.status === 200 ? r.body : null;
  }
  function emit(ev) {
    ev.seq = ++seq;
    recent.push(ev);
    if (recent.length > 50) recent.shift();
    listeners.forEach((f) => f(ev));
  }
  function activity() {
    const hour = Date.now() - 36e5;
    const camEv = (e) => !e.test && (e.type === "doorbell" || e.type === "person");
    const lastHour = recent.filter((e) => camEv(e) && Date.parse(e.at) > hour);
    const last = [...recent].reverse().find(camEv) || null;
    const cams = list();
    return {
      connected: Boolean(ws && ws.readyState === WebSocket.OPEN),
      online: cams.filter((c) => c.online).length,
      total: cams.length,
      eventsLastHour: lastHour.length,
      last: last ? { type: last.type, cameraName: last.cameraName, at: last.at } : null
    };
  }
  let ws = null, backoff = 2e3;
  function connect() {
    if (!UNVR || !KEY) return;
    const url = UNVR.replace(/^http/, "ws") + "/proxy/protect/integration/v1/subscribe/events";
    ws = new WebSocket(url, { headers: H, rejectUnauthorized: false });
    ws.on("open", () => {
      backoff = 2e3;
      log("protect", "event stream connected");
    });
    ws.on("message", (buf) => {
      let m;
      try {
        m = JSON.parse(buf.toString());
      } catch (_) {
        return;
      }
      const it = m.item || {};
      if (m.type !== "add" && m.type !== "update" || !it.id) return;
      const known = evIndex.get(it.id) || {};
      const ev = { device: it.device || known.device, type: it.type || known.type, emitted: known.emitted };
      evIndex.set(it.id, ev);
      if (evIndex.size > 500) evIndex.delete(evIndex.keys().next().value);
      if (!ev.device || ev.emitted) return;
      let type = null;
      if (ev.type === "ring") type = "doorbell";
      else if (/smartDetect/i.test(ev.type || "") && (it.smartDetectTypes || []).includes("person")) type = "person";
      if (!type) return;
      ev.emitted = true;
      const cam = list().find((c) => c.protectId === ev.device);
      if (!cam) return;
      const target = type === "person" && cam.popupCamera ? list().find((c) => c.id === cam.popupCamera) || cam : cam;
      const k = target.id + "|" + type, now = Date.now();
      if (now - (lastEvent.get(k) || 0) < (type === "doorbell" ? 15e3 : 6e4)) return;
      lastEvent.set(k, now);
      log("protect", type + " on " + cam.name + " (" + m.type + ")" + (target !== cam ? " -> showing " + target.name : ""));
      emit({ type, cameraId: target.id, cameraName: target.name, seenOn: target !== cam ? cam.name : null, at: new Date(now).toISOString(), camera: target });
    });
    const retry = () => {
      ws = null;
      setTimeout(connect, backoff);
      backoff = Math.min(backoff * 2, 6e4);
    };
    ws.on("close", retry);
    ws.on("error", (e) => {
      log("protect", "event stream: " + e.message);
      try {
        ws.terminate();
      } catch (_) {
      }
    });
  }
  every("protect-cams", 5 * 6e4, refresh);
  connect();
  return {
    list,
    snapshot,
    onEvent: (f) => listeners.push(f),
    protectNames: () => protect.map((p) => p.name + " [" + p.mac + "]"),
    eventsConnected: () => Boolean(ws && ws.readyState === WebSocket.OPEN),
    activity,
    emit,
    since: (n) => recent.filter((e) => e.seq > n),
    seq: () => seq
  };
};
