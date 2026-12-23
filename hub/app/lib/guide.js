"use strict";
const fs = require("fs");
const path = require("path");
const { log, getJson, every, request } = require("./util");
module.exports = function createGuide(cfg) {
  const channels = cfg.channels;
  const FV = cfg.freeviewBase || "https://www.freeview.co.uk/api";
  const NID = cfg.freeviewNid || "";
  const SKY_B = cfg.skyBouquet || "4103", SKY_SB = cfg.skySubBouquet || "72";
  const cacheFile = path.join(cfg.dataDir, "guide-cache.json");
  let schedules = {};
  const skyNum = {};
  let updatedAt = {}, errors = {};
  const skySid = {};
  const programmeCache =  new Map();
  const BACK_DAYS = 7;
  const UA = { "User-Agent": "retuned-hub/0.1", Accept: "application/json" };
  try {
    const c = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
    if (Date.now() - Date.parse(c.savedAt) < 36 * 36e5) {
      schedules = c.schedules || {};
      updatedAt = c.updatedAt || {};
      log("guide", "restored cache from " + c.savedAt);
    }
  } catch (_) {
  }
  let saveT = null;
  function save() {
    if (saveT) return;
    saveT = setTimeout(() => {
      saveT = null;
      try {
        fs.writeFileSync(cacheFile, JSON.stringify({ savedAt: ( new Date()).toISOString(), schedules, updatedAt }));
      } catch (e) {
        log("guide", "save: " + e.message);
      }
    }, 3e3);
  }
  const dur = (s) => {
    const m = String(s || "").match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
    return m ? +(m[1] || 0) * 3600 + +(m[2] || 0) * 60 + +(m[3] || 0) : 0;
  };
  const img = (u, w) => u ? String(u).split("?")[0] + "?w=" + (w || 400) : null;
  const epgImg = (u, f, w) => u || f ? (cfg.publicBase || "") + "/api/epg-img?u=" + encodeURIComponent(img(u, w) || "") + "&f=" + encodeURIComponent(img(f, w) || "") : null;
  const imgCache =  new Map();
  const EPG_HOSTS = /^https?:\/\/img\.freeviewplay\.(tv|net)\//;
  const misses =  new Map();
  async function epgImage(u, f) {
    const key = u, hit = imgCache.get(key);
    if (hit) return hit;
    if (Date.now() - (misses.get(key) || 0) < 30 * 6e4) return null;
    misses.set(key, Date.now());
    if (misses.size > 2e3) misses.clear();
    for (const src of [u, u && u.replace("://img.freeviewplay.tv/", "://img.freeviewplay.net/")]) {
      if (!src || !EPG_HOSTS.test(src)) continue;
      try {
        const r = await request(src, { timeout: 8e3, headers: { "User-Agent": "retuned-hub/0.1" } });
        if (r.status === 200 && String(r.headers["content-type"] || "").startsWith("image")) {
          const out = { body: r.body, type: r.headers["content-type"] };
          imgCache.set(key, out);
          if (imgCache.size > 300) imgCache.delete(imgCache.keys().next().value);
          return out;
        }
      } catch (_) {
      }
    }
    return null;
  }
  function keep(id, list) {
    if (list.length || !(schedules[id] || []).length) schedules[id] = list;
  }
  async function fetchFreeview() {
    if (!NID) return;
    const want = channels.filter((c) => c.source === "freeview" && (c.serviceId || c.freeviewName));
    const bySid = Object.fromEntries(want.filter((c) => c.serviceId).map((c) => [String(c.serviceId), c.id]));
    // Regional channels have a different id in every region, so they are matched by name ("ITV1|STV|UTV" = any of these)
    const byName = (title) => {
      const t = String(title || "").toLowerCase();
      if (/hd$|\+1/.test(t)) return null;
      const c = want.find((x) => !x.serviceId && x.freeviewName.toLowerCase().split("|").some((n) => t === n || t.startsWith(n + " ")));
      return c ? c.id : null;
    };
    const merged = Object.fromEntries(want.map((c) => [c.id, []]));
    for (let d = -BACK_DAYS; d < 3; d++) {
      const dt =  new Date();
      dt.setUTCHours(0, 0, 0, 0);
      dt.setUTCDate(dt.getUTCDate() + d);
      const j = await getJson(FV + "/tv-guide?nid=" + NID + "&start=" + Math.floor(dt / 1e3), { headers: UA, timeout: 3e4 });
      for (const p of j.data && j.data.programs || []) {
        const id = bySid[String(p.service_id)] || byName(p.title);
        if (!id) continue;
        for (const ev of p.events || []) {
          if (!ev.start_time) continue;
          const start = new Date(ev.start_time).toISOString();
          merged[id].push({
            start,
            end: new Date(Date.parse(start) + dur(ev.duration) * 1e3).toISOString(),
            title: ev.main_title || "Untitled",
            subtitle: ev.secondary_title || "",
            desc: "",
            imageUrl: epgImg(ev.image_url, ev.fallback_image_url, 480),
            pid: ev.program_id || null,
            sid: String(p.service_id)
          });
        }
      }
    }
    for (const id of Object.keys(merged)) {
      const seen =  new Set();
      keep(id, merged[id].filter((s) => {
        const k = s.start + s.title;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      }).sort((a, b) => Date.parse(a.start) - Date.parse(b.start)));
    }
    updatedAt.freeview = ( new Date()).toISOString();
    errors.freeview = null;
    save();
    log("guide", "freeview ok: " + Object.keys(merged).map((k) => k + "=" + merged[k].length).join(" "));
  }
  async function fetchSky() {
    const sky = channels.filter((c) => c.source === "sky");
    if (!sky.length) return;
    const idx = (await getJson("https://awk.epgsky.com/hawk/linear/services/" + SKY_B + "/" + SKY_SB, { timeout: 15e3 })).services || [];
    const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
    for (const c of sky) {
      try {
        if (!skySid[c.id]) {
          const m = idx.filter((e) => (c.skyNameMatches || []).some((n) => (e.t || "").toLowerCase().includes(n)));
          if (!m.length) throw new Error("no Sky index match for " + c.name);
          const hit = m.find((e) => /\bhd\b/i.test(e.t)) || m[0];
          skySid[c.id] = hit.sid;
          skyNum[c.id] = hit.c ? Number(hit.c) : null;
        }
        const evs = [];
        for (const d of [new Date(Date.now() - 864e5),  new Date(), new Date(Date.now() + 864e5)]) {
          const j = await getJson("https://awk.epgsky.com/hawk/linear/schedule/" + ymd(d) + "/" + skySid[c.id], { timeout: 15e3 });
          for (const s of j.schedule || []) for (const ev of s.events || []) evs.push(ev);
        }
        keep(c.id, evs.filter((e) => e.st && e.d).map((e) => ({
          start: new Date(e.st * 1e3).toISOString(),
          end: new Date((e.st + e.d) * 1e3).toISOString(),
          title: e.t || "Untitled",
          subtitle: e.seasonnumber && e.episodenumber ? "S" + e.seasonnumber + " E" + e.episodenumber : "",
          desc: (e.sy || "").replace(/\s*\(S\d+,? ep \d+\)\s*$/i, ""),
          imageUrl: e.programmeuuid || e.seriesuuid ? "https://images.metadata.sky.com/pd-image/" + (e.programmeuuid || e.seriesuuid) + "/16-9/960" : null,
          pid: null,
          sid: null
        })).sort((a, b) => Date.parse(a.start) - Date.parse(b.start)));
        errors[c.id] = null;
      } catch (e) {
        errors[c.id] = e.message;
        log("guide", "sky " + c.id + ": " + e.message);
      }
    }
    updatedAt.sky = ( new Date()).toISOString();
    save();
  }
  const XENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
  const xdec = (t) => String(t || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : +e.slice(1)) : XENT[e] ?? m).trim();
  const xtime = (t) => {
    const m = String(t || "").match(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?\s*([+-])?(\d\d)?(\d\d)?/);
    if (!m) return null;
    const off = m[7] ? (m[7] === "-" ? -1 : 1) * (+m[8] * 60 + +m[9]) : 0;
    return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)) - off * 6e4).toISOString();
  };
  const xtag = (body, tag) => { const m = body.match(new RegExp("<" + tag + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + tag + ">")); return m ? xdec(m[1]) : ""; };
  async function fetchXmltv() {
    const want = channels.filter((c) => c.source === "xmltv" && c.xmltvId);
    if (!want.length || !cfg.xmltvUrl) return;
    try {
      let buf;
      if (/^https?:/i.test(cfg.xmltvUrl)) {
        const r = await request(cfg.xmltvUrl, { timeout: 12e4 });
        if (r.status !== 200) throw new Error("HTTP " + r.status);
        buf = Buffer.isBuffer(r.body) ? r.body : Buffer.from(r.body);
      } else buf = fs.readFileSync(cfg.xmltvUrl);
      if (buf[0] === 0x1f && buf[1] === 0x8b) buf = require("zlib").gunzipSync(buf);
      const xml = buf.toString("utf8"), byX = {};
      for (const c of want) byX[c.xmltvId] = c.id;
      const merged = Object.fromEntries(want.map((c) => [c.id, []]));
      const re = /<programme\s([^>]*)>([\s\S]*?)<\/programme>/g;
      let m;
      while (m = re.exec(xml)) {
        const a = m[1], ch = (a.match(/channel="([^"]*)"/) || [])[1], id = byX[xdec(ch)];
        if (!id) continue;
        const start = xtime((a.match(/start="([^"]*)"/) || [])[1]), end = xtime((a.match(/stop="([^"]*)"/) || [])[1]);
        if (!start || !end) continue;
        const icon = (m[2].match(/<icon\s[^>]*src="([^"]*)"/) || [])[1];
        merged[id].push({ start, end, title: xtag(m[2], "title") || "Untitled", subtitle: xtag(m[2], "sub-title"), desc: xtag(m[2], "desc"),
          imageUrl: icon ? xdec(icon) : null, pid: null, sid: null });
      }
      for (const id of Object.keys(merged)) keep(id, merged[id].sort((a, b) => Date.parse(a.start) - Date.parse(b.start)));
      updatedAt.xmltv = (new Date()).toISOString();
      errors.xmltv = null;
      save();
      log("guide", "xmltv ok: " + Object.keys(merged).map((k) => k + "=" + merged[k].length).join(" "));
    } catch (e) {
      errors.xmltv = e.message;
      log("guide", "xmltv: " + e.message);
    }
  }
  every("guide-xmltv", 3 * 60 * 6e4, fetchXmltv);
  every("guide-freeview", 60 * 6e4, fetchFreeview);
  every("guide-sky", 60 * 6e4, fetchSky);
  function snapshot(hours = 12, liveEnabled = true, back = 2) {
    const now = Date.now(), from = now - Math.min(Math.max(back, 0), BACK_DAYS * 24) * 36e5, to = now + Math.min(Math.max(hours, 1), 48) * 36e5;
    const programmes = [];
    for (const c of channels) for (const p of schedules[c.id] || []) {
      if (Date.parse(p.end) > from && Date.parse(p.start) < to) programmes.push({ channelId: c.id, ...p });
    }
    return {
      channels: channels.map((c) => ({
        id: c.id,
        name: c.name,
        logoUrl: c.logoUrl,
        number: c.number,
        live: Boolean(liveEnabled && c.hdhrChannel),
        hdhr: liveEnabled && c.hdhrChannel ? String(c.hdhrChannel) : null,
        hd: c.hd !== false,
        skyInput: c.skyInput || null,
        skyNumber: skyNum[c.id] || c.skyNumber || null,
        source: c.source
      })),
      programmes,
      updatedAt,
      errors,
      generatedAt: ( new Date()).toISOString()
    };
  }
  async function programme(pid, sid, fresh = false) {
    const k = sid + "|" + pid, hit = programmeCache.get(k);
    if (!fresh && hit && Date.now() - hit.at < 6 * 36e5) return hit.data;
    const j = await getJson(FV + "/program?pid=" + encodeURIComponent(pid) + "&sid=" + encodeURIComponent(sid), { headers: UA, timeout: 15e3 });
    const p = j.data && j.data.programs && j.data.programs[0] || {}, syn = p.synopsis || {};
    const ipl = String(p.player_links && p.player_links.tv && p.player_links.tv.program_url || "").match(/bbc\.co\.uk\/iplayer\/episode\/([a-z0-9]+)/i);
    const data = {
      title: p.main_title || null,
      subtitle: p.secondary_title || null,
      desc: syn.long || syn.medium || syn.short || "",
      imageUrl: epgImg(p.image_url, p.fallback_image_url, 960),
      catchup: catchup(p),
      iplayerPid: ipl ? ipl[1] : null,
      onDemandNow: p.is_available !== false
    };
    if (data.catchup && data.catchup.provider === "my5") data.catchup = await my5Show(data.catchup);
    programmeCache.set(k, { at: Date.now(), data });
    if (programmeCache.size > 500) programmeCache.delete(programmeCache.keys().next().value);
    return data;
  }
  function catchup(p) {
    const u = p && p.player_links && p.player_links.tv && p.player_links.tv.program_url;
    if (!u || p.is_available === false) return null;
    const until = p.end_of_availability ? new Date(String(p.end_of_availability).replace(/([+-]\d\d)(\d\d)$/, "$1:$2")).toISOString() : null;
    if (until && Date.parse(until) < Date.now()) return null;
    let m;
    if (m = u.match(/bbc\.co\.uk\/iplayer\/episode\/([a-z0-9]+)/i))
      return { provider: "iplayer", label: "BBC iPlayer", package: "bbc.iplayer.android", url: "https://iplayer-off-product-catalogue.api.bbci.co.uk/retuned?deeplink=tv/playback/" + m[1], exact: true, until };
    if (/channel4\.com\/programmes\//.test(u)) return { provider: "channel4", label: "Channel 4", package: "com.channel4.ondemand", url: u, exact: true, until };
    if (/itv\.com/.test(u)) {
      const ep = String(p.program_id || "").match(/jvp\.itv\.com\/([a-z0-9]+)/i), br = String(p.brand_id || "").match(/jvp\.itv\.com\/([a-z0-9]+)/i);
      const slug = String(p.main_title || "programme").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "programme";
      const url = ep && br ? "https://www.itv.com/watch/" + slug + "/" + br[1] + "/" + ep[1] : null;
      return { provider: "itvx", label: "ITVX", package: "air.ITVMobilePlayer", url, exact: Boolean(url), until };
    }
    if (/my5\.tv|channel5\.com/.test(u)) return { provider: "my5", label: "My5", package: "com.channel5.my5/.tv.ui.splash.view.SplashActivity", url: null, exact: false, until, title: p.main_title || "" };
    return null;
  }
  const my5Cache =  new Map();
  async function my5Show(c) {
    const slug = String(c.title || "").toLowerCase().replace(/&/g, "and").replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    if (!slug) return c;
    if (!my5Cache.has(slug)) {
      let ok = false;
      try {
        const r = await request("https://corona.channel5.com/shows/" + slug + ".json?platform=my5desktop&friendly=1", { timeout: 8e3 });
        ok = r.status === 200;
      } catch (_) {
      }
      my5Cache.set(slug, ok);
      if (my5Cache.size > 500) my5Cache.delete(my5Cache.keys().next().value);
    }
    const { title, ...rest } = c;
    return my5Cache.get(slug) ? { ...rest, url: "https://www.channel5.com/show/" + slug, showPage: true } : rest;
  }
  async function tuners(hdhrUrl) {
    try {
      const r = await request(hdhrUrl.replace(/\/+$/, "") + "/status.json", { timeout: 3e3 });
      const list = JSON.parse(r.body.toString("utf8"));
      const t = list.filter((x) => /^tuner\d+$/.test(x.Resource || ""));
      return { total: t.length, inUse: t.filter((x) => x.VctNumber || x.TargetIP).length, channels: t.map((x) => x.VctNumber || null).filter(Boolean) };
    } catch (e) {
      return { total: null, inUse: null, error: e.message };
    }
  }
  return { snapshot, programme, tuners, epgImage, channelById: (id) => channels.find((c) => c.id === id), channelByHdhr: (v) => channels.find((c) => String(c.hdhrChannel) === String(v)) };
};
