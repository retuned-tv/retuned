"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { log, getJson, request } = require("./util");
const PRE_MS = 2 * 6e4, POST_MS = 5 * 6e4;
module.exports = function createRecordings({ dataDir, guide, publicBase, transcoderUrl, plexUrl, plexToken, plexMachineId, emit }) {
  const file = path.join(dataDir, "recordings.json");
  let db = { items: [], rules: [], plexSection: null };
  try {
    db = Object.assign(db, JSON.parse(fs.readFileSync(file, "utf8")));
  } catch (_) {
  }
  const save = () => {
    try {
      fs.writeFileSync(file + ".tmp", JSON.stringify(db, null, 1));
      fs.renameSync(file + ".tmp", file);
    } catch (e) {
      log("recordings", "save " + e.message);
    }
  };
  const T = transcoderUrl, P = (plexUrl || "").replace(/\/+$/, "");
  const pq = (p) => P + p + (p.includes("?") ? "&" : "?") + "X-Plex-Token=" + plexToken;
  const idOf = (channelId, start) => crypto.createHash("sha1").update(channelId + "|" + new Date(start).toISOString()).digest("hex").slice(0, 12);
  const norm = (s) => String(s || "").toLowerCase().replace(/^(new: |new )/, "").replace(/[^a-z0-9]+/g, " ").trim();
  const clean = (s) => String(s || "").replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "Recording";
  const hubRel = (u) => String(u || "").replace(/^https?:\/\/retuned\.app\/hub(?=\/)/, "");
  const pad2 = (n) => String(n).padStart(2, "0");
  function londonParts(d) {
    const f = new Intl.DateTimeFormat("en-GB", { timeZone: process.env.TZ || "UTC", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
    const o = {};
    f.formatToParts(d).forEach((p) => o[p.type] = p.value);
    return o;
  }
  function outName(it) {
    const d = londonParts(new Date(it.start)), show = clean(it.title);
    return show + "/" + show + " - " + d.year + "-" + d.month + "-" + d.day + " " + d.hour + "." + d.minute + (it.subtitle ? " - " + clean(it.subtitle) : "");
  }
  const channel = (id) => guide.channelById(id);
  async function enrich(it, p) {
    if (!p || !p.pid || !p.sid) return;
    try {
      const x = await guide.programme(p.pid, p.sid);
      if (x) {
        if (x.desc && x.desc.length > (it.desc || "").length) it.desc = x.desc;
        if (x.imageUrl) it.imageUrl = hubRel(x.imageUrl);
      }
    } catch (_) {
    }
  }
  function findProg(channelId, start) {
    const t = Date.parse(start);
    return guide.snapshot(48, true, 48).programmes.find((p) => p.channelId === channelId && Date.parse(p.start) === t) || null;
  }
  function isRepeat(p) {
    const key = norm(p.subtitle) || norm(p.desc).slice(0, 120);
    if (!key) return false;
    return db.items.some((i) => norm(i.title) === norm(p.title) && (norm(i.subtitle) || norm(i.desc).slice(0, 120)) === key && i.state !== "cancelled" && i.state !== "failed");
  }
  function addItem(p, ruleId, room) {
    const ch = channel(p.channelId);
    if (!ch || !ch.hdhrChannel) return { ok: false, error: "This channel can’t be recorded (no Freeview tuner source)" };
    if (Date.parse(p.end) <= Date.now()) return { ok: false, error: "That programme has finished" };
    const id = idOf(p.channelId, p.start);
    let it = db.items.find((i) => i.id === id);
    if (it && it.state !== "cancelled") return { ok: true, id, already: true };
    if (!it) {
      it = { id };
      db.items.push(it);
    }
    Object.assign(it, {
      channelId: p.channelId,
      channelName: ch.name,
      logoUrl: hubRel(ch.logoUrl),
      hdhr: String(ch.hdhrChannel),
      start: new Date(p.start).toISOString(),
      end: new Date(p.end).toISOString(),
      title: String(p.title || "").slice(0, 120),
      subtitle: String(p.subtitle || "").slice(0, 160),
      desc: String(p.desc || "").slice(0, 1200),
      imageUrl: hubRel(p.imageUrl),
      ruleId: ruleId || null,
      room: room || "",
      state: "scheduled",
      files: [],
      bytes: 0,
      error: null,
      setAt: ( new Date()).toISOString(),
      plexKey: null,
      hidden: false,
      deleted: false
    });
    enrich(it, p).then(save);
    save();
    log("recordings", "scheduled " + it.title + " " + it.start + " (" + it.channelName + ")" + (ruleId ? " [series]" : ""));
    return { ok: true, id };
  }
  function schedule(b) {
    const p = findProg(b.channelId, b.start);
    if (!p) return { ok: false, error: "Programme not found in the guide" };
    return addItem(p, null, b.room);
  }
  function addSeries(b) {
    const p = findProg(b.channelId, b.start);
    if (!p) return { ok: false, error: "Programme not found in the guide" };
    let r = db.rules.find((x) => x.channelId === p.channelId && norm(x.title) === norm(p.title));
    if (!r) {
      r = { id: "s" + idOf(p.channelId, p.title).slice(0, 10), channelId: p.channelId, channelName: (channel(p.channelId) || {}).name || "", title: p.title, createdAt: ( new Date()).toISOString(), room: b.room || "" };
      db.rules.push(r);
      save();
    }
    const one = Date.parse(p.end) > Date.now() ? addItem(p, r.id, b.room) : { ok: true };
    if (one.ok && !one.already) {
      const it = db.items.find((i) => i.id === one.id);
      if (it) it.ruleId = r.id;
    }
    expand();
    log("recordings", "series link " + r.title + " (" + r.channelName + ")");
    return { ok: true, ruleId: r.id, id: one.id };
  }
  function expand() {
    if (!db.rules.length) return;
    const progs = guide.snapshot(48, true, 0).programmes, now = Date.now();
    for (const r of db.rules) for (const p of progs) {
      if (p.channelId !== r.channelId || norm(p.title) !== norm(r.title) || Date.parse(p.start) < now - 6e4) continue;
      if (db.items.some((i) => i.id === idOf(p.channelId, p.start))) continue;
      if (isRepeat(p)) continue;
      addItem(p, r.id, r.room);
    }
  }
  const tget = async (p) => getJson(T + p, { timeout: 15e3 });
  let lastJobs = [];
  async function tick() {
    if (!T) return;
    let jobs;
    try {
      jobs = (await tget("/rec/status")).jobs || [];
      lastJobs = jobs;
    } catch (e) {
      return;
    }
    const now = Date.now();
    let dirty = false;
    for (const it of db.items) {
      if (it.state !== "scheduled" && it.state !== "recording") continue;
      const s = Date.parse(it.start) - PRE_MS, e = Date.parse(it.end) + POST_MS;
      const job = jobs.find((j) => j.id === "r" + it.id);
      if (job && job.state === "done" && !it.files.includes(job.file)) {
        it.files.push(job.file);
        it.bytes = (it.bytes || 0) + (job.bytes || 0);
        dirty = true;
        plexRescan();
      }
      if (now < s) continue;
      if (now >= e) {
        if (job && job.state === "recording") continue;
        it.state = it.files.length ? "done" : "failed";
        it.endedAt = ( new Date()).toISOString();
        dirty = true;
        log("recordings", it.state + " " + it.title + (it.error ? " - " + it.error : ""));
        emit({ type: "recording", state: it.state, recId: it.id, title: it.title, channelName: it.channelName, at: ( new Date()).toISOString() });
        continue;
      }
      if (job && job.state === "recording") {
        if (it.state !== "recording") {
          it.state = "recording";
          it.startedAt = it.startedAt || ( new Date()).toISOString();
          dirty = true;
        }
        continue;
      }
      if (it.nextTry && now < it.nextTry) continue;
      const q = "/rec/start?id=r" + it.id + "&ch=" + it.hdhr + "&until=" + e + "&out=" + encodeURIComponent(outName(it));
      let r;
      try {
        r = await tget(q);
      } catch (err) {
        r = { ok: false, error: err.message };
      }
      if (r.ok) {
        const first = it.state !== "recording";
        it.state = "recording";
        it.startedAt = it.startedAt || ( new Date()).toISOString();
        it.error = null;
        dirty = true;
        log("recordings", "recording " + it.title + " (" + it.channelName + ")" + (r.part > 1 ? " part " + r.part : ""));
        if (first) emit({ type: "recording", state: "started", recId: it.id, title: it.title, channelName: it.channelName, at: ( new Date()).toISOString() });
      } else {
        it.error = r.error || "could not start";
        it.nextTry = now + 3e4;
        dirty = true;
        if (!it.warned) {
          it.warned = true;
          emit({ type: "recording", state: "busy", recId: it.id, title: it.title, channelName: it.channelName, at: ( new Date()).toISOString() });
        }
        log("recordings", "start failed " + it.title + ": " + it.error);
      }
    }
    if (dirty) save();
  }
  async function section() {
    if (db.plexSection) return db.plexSection;
    const mc = (await getJson(pq("/library/sections"), { timeout: 1e4 })).MediaContainer || {};
    const d = (mc.Directory || []).find((x) => x.title === "Recordings");
    if (d) {
      db.plexSection = String(d.key);
      save();
    }
    return db.plexSection;
  }
  let rescanT = null;
  function plexRescan() {
    clearTimeout(rescanT);
    rescanT = setTimeout(async () => {
      try {
        const s = await section();
        if (s) await request(pq("/library/sections/" + s + "/refresh"), { timeout: 1e4 });
      } catch (_) {
      }
      setTimeout(plexSync, 45e3);
    }, 5e3);
  }
  async function tagPlex(sec, rk, it) {
    try {
      const d = londonParts(new Date(it.start));
      const title = it.title + (it.subtitle && !/^\d{1,2} \d{1,2} \d{4}$/.test(clean(it.subtitle)) ? " - " + it.subtitle : "") + " (" + it.channelName + ", " + d.day + "/" + d.month + " " + d.hour + ":" + d.minute + ")";
      const qs = new URLSearchParams({
        type: "1",
        id: rk,
        "title.value": title,
        "title.locked": "1",
        "titleSort.value": it.start,
        "summary.value": it.desc || "",
        "summary.locked": "1",
        "originallyAvailableAt.value": d.year + "-" + d.month + "-" + d.day,
        "originallyAvailableAt.locked": "1",
        "studio.value": it.channelName,
        "studio.locked": "1"
      });
      await request(pq("/library/sections/" + sec + "/all?" + qs.toString()), { method: "PUT", timeout: 1e4 });
      const img = it.imageUrl && /^https?:/.test(it.imageUrl) ? it.imageUrl : it.imageUrl ? (publicBase || "") + it.imageUrl : "";
      if (/^https?:/.test(img)) {
        await request(pq("/library/metadata/" + rk + "/posters?url=" + encodeURIComponent(img)), { method: "POST", timeout: 15e3 });
        await request(pq("/library/metadata/" + rk + "/arts?url=" + encodeURIComponent(img)), { method: "POST", timeout: 15e3 });
      }
      log("recordings", "plex tagged " + title);
      return true;
    } catch (e) {
      log("recordings", "plex tag " + e.message);
      return false;
    }
  }
  let plexMeta = {};
  async function plexSync() {
    if (!plexUrl || !plexToken) return;
    try {
      const s = await section();
      if (!s) return;
      const mc = (await getJson(pq("/library/sections/" + s + "/all"), { timeout: 15e3 })).MediaContainer || {};
      const m = {};
      for (const x of mc.Metadata || []) {
        const f = (((x.Media || [])[0] || {}).Part || [])[0];
        if (!f || !f.file) continue;
        const rel = f.file.replace(/^.*?\/Recordings\//, "");
        m[rel] = { ratingKey: String(x.ratingKey), viewOffset: +x.viewOffset || 0, viewCount: +x.viewCount || 0, duration: +x.duration || 0 };
      }
      plexMeta = m;
      let dirty = false;
      for (const it of db.items) {
        const k = it.files && it.files[0] && m[it.files[0]];
        if (k && it.plexKey !== k.ratingKey) {
          it.plexKey = k.ratingKey;
          it.plexTagged = false;
          dirty = true;
        }
        if (k && !it.plexTagged) {
          it.plexTagged = await tagPlex(s, k.ratingKey, it);
          dirty = true;
        }
      }
      if (dirty) save();
    } catch (e) {
      log("recordings", "plex sync " + e.message);
    }
  }
  function view(it) {
    const pm = it.files && it.files[0] ? plexMeta[it.files[0]] : null;
    const job = lastJobs.find((j) => j.id === "r" + it.id && j.state === "recording");
    return {
      id: it.id,
      room: it.room || "",
      title: it.title,
      subtitle: it.subtitle,
      desc: it.desc,
      imageUrl: it.imageUrl,
      channelId: it.channelId,
      channelName: it.channelName,
      logoUrl: it.logoUrl,
      start: it.start,
      end: it.end,
      state: it.state,
      series: Boolean(it.ruleId),
      ruleId: it.ruleId,
      error: it.state === "failed" ? it.error : null,
      bytes: job ? (it.bytes || 0) + (job.bytes || 0) : it.bytes || 0,
      parts: (it.files || []).length,
      playable: Boolean(pm),
      progress: pm && pm.duration ? Math.min(1, pm.viewOffset / pm.duration) : 0,
      watched: Boolean(pm && pm.viewCount && !pm.viewOffset)
    };
  }
  function list() {
    const now = Date.now();
    const shown = db.items.filter((i) => !i.hidden && !i.deleted);
    const recordings = shown.filter((i) => i.state === "done" || i.state === "recording" || i.state === "failed").sort((a, b) => Date.parse(b.start) - Date.parse(a.start)).map(view);
    const upcoming = shown.filter((i) => i.state === "scheduled" && Date.parse(i.end) > now).sort((a, b) => Date.parse(a.start) - Date.parse(b.start)).map(view);
    const rules = db.rules.map((r) => ({ ...r, next: upcoming.find((u) => u.ruleId === r.id) || null, count: db.items.filter((i) => i.ruleId === r.id && i.state === "done" && !i.deleted).length }));
    const bytes = db.items.filter((i) => !i.deleted).reduce((n, i) => n + (i.bytes || 0), 0);
    return { recordings, upcoming, rules, bytes, plex: Boolean(db.plexSection) };
  }
  function marks() {
    return {
      items: db.items.filter((i) => i.state === "scheduled" || i.state === "recording").map((i) => ({ k: i.channelId + "|" + i.start, state: i.state, series: Boolean(i.ruleId) })),
      series: db.rules.map((r) => ({ channelId: r.channelId, title: norm(r.title) }))
    };
  }
  function play(id) {
    const it = db.items.find((i) => i.id === id);
    const pm = it && it.files[0] ? plexMeta[it.files[0]] : null;
    if (!pm) return { ok: false, error: it && it.state === "recording" ? "Still recording - it’ll be in Plex when it finishes" : "Not in Plex yet" };
    const mid = plexMachineId() || "";
    const inner = "server://" + mid + "/com.plexapp.plugins.library/library/metadata/" + pm.ratingKey;
    return { ok: true, intents: {
      play: "plex://watch/video?uri=" + encodeURIComponent(inner),
      package: "com.plexapp.android",
      action: "android.intent.action.VIEW",
      launchFirst: true,
      launchDelayMs: { cold: 15e3, warm: 4e3 },
      verified: true
    } };
  }
  async function action(b) {
    const it = db.items.find((i) => i.id === b.id);
    const a = b && b.action;
    if (a === "cancelSeries") {
      const rid = b.ruleId || it && it.ruleId;
      const r = db.rules.find((x) => x.id === rid);
      if (!r) return { ok: false, error: "No series link" };
      db.rules = db.rules.filter((x) => x.id !== rid);
      db.items.forEach((i) => {
        if (i.ruleId === rid && i.state === "scheduled") i.state = "cancelled";
      });
      save();
      log("recordings", "series link cancelled " + r.title);
      return { ok: true };
    }
    if (!it) return { ok: false, error: "Unknown recording" };
    if (a === "cancel") {
      if (it.state === "scheduled") {
        it.state = "cancelled";
        save();
      }
      return { ok: true };
    }
    if (a === "stop") {
      if (it.state === "recording") {
        try {
          await tget("/rec/stop?id=r" + it.id);
        } catch (_) {
        }
        it.end = new Date(Date.now() - POST_MS).toISOString();
        save();
        setTimeout(tick, 4e3);
      }
      return { ok: true };
    }
    if (a === "hide") {
      it.hidden = true;
      save();
      log("recordings", "removed from list " + it.title);
      return { ok: true };
    }
    if (a === "delete") {
      if (it.state === "recording") {
        try {
          await tget("/rec/stop?id=r" + it.id);
        } catch (_) {
        }
        await new Promise((r) => setTimeout(r, 3e3));
        try {
          const j = (await tget("/rec/status")).jobs.find((x) => x.id === "r" + it.id);
          if (j && j.file && !it.files.includes(j.file)) it.files.push(j.file);
        } catch (_) {
        }
        it.state = "done";
      }
      for (const f of it.files || []) {
        try {
          await tget("/rec/delete?path=" + encodeURIComponent(f));
        } catch (e) {
          return { ok: false, error: "Couldn’t delete the file (" + e.message + ")" };
        }
      }
      it.deleted = true;
      it.deletedAt = ( new Date()).toISOString();
      save();
      try {
        const s = await section();
        if (s) {
          await request(pq("/library/sections/" + s + "/refresh"), { timeout: 1e4 });
          setTimeout(() => request(pq("/library/sections/" + s + "/emptyTrash"), { method: "PUT", timeout: 1e4 }).catch(() => {
          }), 2e4);
        }
      } catch (_) {
      }
      log("recordings", "deleted " + it.title + " (" + (it.files || []).join(", ") + ")");
      return { ok: true };
    }
    if (a === "watched" || a === "unwatched") {
      const pm = it.files[0] && plexMeta[it.files[0]];
      if (!pm) return { ok: false, error: "Not in Plex yet" };
      await request(pq("/:/" + (a === "watched" ? "scrobble" : "unscrobble") + "?identifier=com.plexapp.plugins.library&key=" + pm.ratingKey), { timeout: 1e4 });
      setTimeout(plexSync, 1500);
      return { ok: true };
    }
    return { ok: false, error: "Unknown action" };
  }
  setInterval(tick, 15e3);
  setTimeout(tick, 5e3);
  setInterval(expand, 10 * 6e4);
  setTimeout(expand, 6e4);
  setInterval(plexSync, 5 * 6e4);
  setTimeout(plexSync, 8e3);
  return { list, marks, schedule, addSeries, action, play, status: () => ({ jobs: lastJobs, section: db.plexSection }) };
};
