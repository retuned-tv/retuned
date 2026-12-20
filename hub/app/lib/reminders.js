"use strict";
const fs = require("fs");
const path = require("path");
const { log } = require("./util");
module.exports = function createReminders({ dataDir, emit, leadMs = 2 * 6e4 }) {
  const file = path.join(dataDir, "reminders.json");
  let items = [];
  try {
    items = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (_) {
    items = [];
  }
  const save = () => {
    try {
      fs.writeFileSync(file, JSON.stringify(items, null, 1));
    } catch (e) {
      log("reminders: save " + e.message);
    }
  };
  const idOf = (channelId, start) => channelId + "|" + new Date(start).toISOString();
  const hubRel = (u) => String(u || "").replace(/^https?:\/\/retuned\.app\/hub(?=\/)/, "");
  function list() {
    const now = Date.now();
    return items.filter((r) => Date.parse(r.end || r.start) > now).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  }
  function add(p) {
    if (!p || !p.channelId || !p.start || !p.title) return { ok: false, error: "channelId, start and title needed" };
    if (Date.parse(p.start) <= Date.now()) return { ok: false, error: "already started" };
    const id = idOf(p.channelId, p.start);
    if (!items.some((r) => r.id === id)) {
      items.push({
        id,
        channelId: p.channelId,
        channelName: p.channelName || "",
        logoUrl: hubRel(p.logoUrl),
        title: String(p.title).slice(0, 120),
        subtitle: p.subtitle ? String(p.subtitle).slice(0, 160) : "",
        start: new Date(p.start).toISOString(),
        end: p.end ? new Date(p.end).toISOString() : null,
        imageUrl: hubRel(p.imageUrl),
        room: p.room || "",
        setAt: ( new Date()).toISOString(),
        fired: false
      });
      save();
      log("reminders: set " + p.title + " " + p.start + " (" + (p.channelName || p.channelId) + ")");
    }
    return { ok: true, id, reminders: list() };
  }
  function remove(id) {
    const n = items.length;
    items = items.filter((r) => r.id !== id);
    if (items.length !== n) {
      save();
      log("reminders: removed " + id);
    }
    return { ok: true, reminders: list() };
  }
  function tick() {
    const now = Date.now();
    let dirty = false;
    for (const r of items) {
      const s = Date.parse(r.start), e = Date.parse(r.end || r.start) || s + 30 * 6e4;
      if (r.fired || now < s - leadMs || now >= e) continue;
      r.fired = true;
      dirty = true;
      const mins = Math.max(0, Math.round((s - now) / 6e4));
      log("reminders: firing " + r.title + " (" + mins + " min)");
      emit({
        type: "reminder",
        reminderId: r.id,
        channelId: r.channelId,
        channelName: r.channelName,
        logoUrl: r.logoUrl,
        title: r.title,
        subtitle: r.subtitle,
        start: r.start,
        imageUrl: r.imageUrl,
        room: r.room || "",
        at: new Date(now).toISOString()
      });
    }
    const before = items.length;
    items = items.filter((r) => (Date.parse(r.end || r.start) || 0) > now - 864e5);
    if (dirty || items.length !== before) save();
  }
  setInterval(tick, 15e3);
  setTimeout(tick, 3e3);
  items.forEach((r) => {
    r.imageUrl = hubRel(r.imageUrl);
    r.logoUrl = hubRel(r.logoUrl);
  });
  return { list, add, remove, get: (id) => items.find((r) => r.id === id) || null };
};
