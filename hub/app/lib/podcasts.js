"use strict";
const fs = require("fs");
const path = require("path");
const { log } = require("./util");
const UA = "[re]tuned/1.0 (Podcasts hub; personal, non-commercial)";
const FEED_TTL = 30 * 6e4;
function decode(s) {
  if (s == null) return "";
  s = String(s).replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/, "$1").trim();
  return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, "&");
}
const strip = (html) => decode(html).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const notes = (html) => decode(html).replace(/<br\s*\/?>|<\/p>|<\/li>/gi, "\n").replace(/<li[^>]*>/gi, "- ").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
function tag(xml, name) {
  const m = xml.match(new RegExp("<" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + name + ">", "i"));
  return m ? decode(m[1]) : "";
}
function attr(xml, name, a) {
  const m = xml.match(new RegExp("<" + name + "\\s[^>]*?" + a + `\\s*=\\s*["']([^"']+)["']`, "i"));
  return m ? decode(m[1]) : "";
}
function durSec(v) {
  if (!v) return null;
  if (/^\d+$/.test(v)) return +v;
  const p = v.split(":").map(Number);
  return p.some(isNaN) ? null : p.reduce((a, x) => a * 60 + x, 0);
}
function parseFeed(xml, feedUrl) {
  const chanEnd = xml.search(/<item[\s>]/i);
  const head = chanEnd > 0 ? xml.slice(0, chanEnd) : xml;
  const podcast = {
    feedUrl,
    title: strip(tag(head, "title")),
    author: strip(tag(head, "itunes:author")) || strip(tag(head, "author")),
    artworkUrl: attr(head, "itunes:image", "href") || tag(tag(head, "image"), "url"),
    description: strip(tag(head, "description")).slice(0, 600)
  };
  const episodes = [];
  const re = /<item[\s>][\s\S]*?<\/item>/gi;
  let m;
  while (m = re.exec(xml)) {
    const it = m[0];
    const audioUrl = attr(it, "enclosure", "url");
    if (!audioUrl) continue;
    const guid = tag(it, "guid") || audioUrl;
    const pd = Date.parse(tag(it, "pubDate"));
    episodes.push({
      feedUrl,
      guid,
      title: strip(tag(it, "title")),
      description: strip(tag(it, "description") || tag(it, "itunes:summary")).slice(0, 800),
      pubDate: isNaN(pd) ? null : pd,
      durationSec: durSec(tag(it, "itunes:duration")),
      audioUrl,
      imageUrl: attr(it, "itunes:image", "href") || "",
      chaptersUrl: attr(it, "podcast:chapters", "url") || "",
      notes: notes(tag(it, "content:encoded") || tag(it, "description") || tag(it, "itunes:summary")).slice(0, 8e3)
    });
  }
  episodes.sort((a, b) => (b.pubDate || 0) - (a.pubDate || 0));
  return { podcast, episodes };
}
module.exports = function createPodcasts({ dataDir }) {
  const file = path.join(dataDir, "podcasts.json");
  let db = { podcasts: {}, episodes: {}, seen: {} };
  try {
    db = { podcasts: {}, episodes: {}, seen: {}, ...JSON.parse(fs.readFileSync(file, "utf8")) };
  } catch (_) {
  }
  let saveT = null;
  const save = () => {
    clearTimeout(saveT);
    saveT = setTimeout(() => {
      try {
        fs.writeFileSync(file, JSON.stringify(db));
      } catch (e) {
        log("podcasts: save " + e.message);
      }
    }, 500);
  };
  const ek = (feedUrl, guid) => feedUrl + "\n" + guid;
  const cache =  new Map();
  async function feed(feedUrl, force) {
    const c = cache.get(feedUrl);
    if (c && !force && Date.now() - c.at < FEED_TTL) return c.data;
    const r = await fetch(feedUrl, { headers: { "User-Agent": UA, Accept: "application/rss+xml, application/xml, text/xml, */*" }, redirect: "follow", signal: AbortSignal.timeout(15e3) });
    if (!r.ok) throw new Error("feed HTTP " + r.status);
    const data = parseFeed(await r.text(), feedUrl);
    cache.set(feedUrl, { at: Date.now(), data });
    if (db.podcasts[feedUrl]?.subscribed) {
      const seen = db.seen[feedUrl] || (db.seen[feedUrl] = {});
      const now = Date.now();
      let added = 0;
      for (const e of data.episodes) if (!seen[e.guid]) {
        seen[e.guid] = now;
        added++;
      }
      if (added) save();
    }
    const p = db.podcasts[feedUrl];
    if (p && data.podcast.title && (p.title !== data.podcast.title || p.artworkUrl !== data.podcast.artworkUrl)) {
      Object.assign(p, { title: data.podcast.title, author: data.podcast.author, artworkUrl: data.podcast.artworkUrl || p.artworkUrl, updatedAt: Date.now() });
      save();
    }
    return data;
  }
  let cleanUrl = () => null;
  const withState = (e) => {
    const s = db.episodes[ek(e.feedUrl, e.guid)] || {};
    const c = cleanUrl(e.feedUrl, e.guid);
    return { ...e, ...c ? { audioUrl: c, adFree: true } : {}, positionMs: s.positionMs || 0, played: Boolean(s.played) };
  };
  async function search(term) {
    const u = "https://itunes.apple.com/search?media=podcast&entity=podcast&country=GB&limit=24&term=" + encodeURIComponent(term);
    const r = await fetch(u, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(1e4) });
    const j = await r.json();
    return (j.results || []).filter((x) => x.feedUrl).map((x) => ({
      feedUrl: x.feedUrl,
      title: x.collectionName,
      author: x.artistName,
      artworkUrl: x.artworkUrl600 || x.artworkUrl100 || "",
      genre: x.primaryGenreName || "",
      subscribed: Boolean(db.podcasts[x.feedUrl]?.subscribed)
    }));
  }
  function setSub(p, on) {
    const cur = db.podcasts[p.feedUrl] || { feedUrl: p.feedUrl, speed: 1, introSkipSec: 0 };
    Object.assign(cur, {
      title: p.title || cur.title || "",
      author: p.author || cur.author || "",
      artworkUrl: p.artworkUrl || cur.artworkUrl || "",
      subscribed: on,
      subscribedAt: on ? cur.subscribedAt || Date.now() : null,
      updatedAt: Date.now()
    });
    db.podcasts[p.feedUrl] = cur;
    save();
    log("podcasts: " + (on ? "subscribed " : "unsubscribed ") + cur.title);
    return cur;
  }
  function progress({ feedUrl, guid, positionMs, played, title, audioUrl }) {
    if (!feedUrl || !guid) return null;
    const k = ek(feedUrl, guid);
    const s = db.episodes[k] || { feedUrl, guid };
    if (positionMs != null) s.positionMs = Math.max(0, Math.round(positionMs));
    if (played != null) s.played = Boolean(played);
    if (title) s.title = String(title).slice(0, 200);
    if (audioUrl) s.audioUrl = audioUrl;
    s.updatedAt = Date.now();
    db.episodes[k] = s;
    save();
    return s;
  }
  const subscribed = () => Object.values(db.podcasts).filter((p) => p.subscribed).sort((a, b) => (a.title || "").localeCompare(b.title || ""));
  async function library() {
    const subs = subscribed();
    const feeds = await Promise.all(subs.map((p) => feed(p.feedUrl).catch(() => null)));
    const latest = [];
    feeds.forEach((f, i) => {
      if (f) f.episodes.slice(0, 3).forEach((e) => latest.push({ ...withState(e), podcastTitle: subs[i].title, artworkUrl: e.imageUrl || subs[i].artworkUrl }));
    });
    latest.sort((a, b) => (b.pubDate || 0) - (a.pubDate || 0));
    const byFeed = new Map(feeds.filter(Boolean).flatMap((f) => f.episodes.map((e) => [ek(e.feedUrl, e.guid), e])));
    const inProgress = Object.values(db.episodes).filter((s) => s.positionMs > 3e4 && !s.played).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 12).map((s) => {
      const e = byFeed.get(ek(s.feedUrl, s.guid));
      const p = db.podcasts[s.feedUrl] || {};
      return e ? { ...withState(e), podcastTitle: p.title || "", artworkUrl: e.imageUrl || p.artworkUrl || "" } : null;
    }).filter(Boolean);
    return {
      inProgress,
      podcasts: subs.map((p) => ({ ...p, unplayed: (feeds[subs.indexOf(p)]?.episodes || []).filter((e) => !db.episodes[ek(e.feedUrl, e.guid)]?.played).length })),
      latest: latest.filter((e) => !e.played).slice(0, 20)
    };
  }
  async function show(feedUrl) {
    const f = await feed(feedUrl);
    const p = db.podcasts[feedUrl];
    return {
      podcast: { ...f.podcast, subscribed: Boolean(p?.subscribed), speed: p?.speed || 1, introSkipSec: p?.introSkipSec || 0 },
      episodes: f.episodes.slice(0, 100).map(withState)
    };
  }
  function changes(since) {
    since = +since || 0;
    return {
      now: Date.now(),
      podcasts: Object.values(db.podcasts).filter((p) => (p.updatedAt || 0) > since),
      episodes: Object.values(db.episodes).filter((e) => (e.updatedAt || 0) > since)
    };
  }
  function merge({ podcasts = [], episodes = [] } = {}) {
    let np = 0, ne = 0;
    for (const p of podcasts) {
      if (!p || !p.feedUrl) continue;
      const cur = db.podcasts[p.feedUrl];
      if (!cur || (p.updatedAt || 0) > (cur.updatedAt || 0)) {
        db.podcasts[p.feedUrl] = {
          ...cur || {},
          feedUrl: p.feedUrl,
          title: p.title ?? cur?.title ?? "",
          author: p.author ?? cur?.author ?? "",
          artworkUrl: p.artworkUrl ?? cur?.artworkUrl ?? "",
          subscribed: Boolean(p.subscribed),
          subscribedAt: p.subscribedAt ?? cur?.subscribedAt ?? null,
          speed: p.speed ?? cur?.speed ?? 1,
          introSkipSec: p.introSkipSec ?? cur?.introSkipSec ?? 0,
          updatedAt: p.updatedAt || Date.now()
        };
        np++;
      }
    }
    for (const e of episodes) {
      if (!e || !e.feedUrl || !e.guid) continue;
      const k = ek(e.feedUrl, e.guid), cur = db.episodes[k];
      if (!cur || (e.updatedAt || 0) > (cur.updatedAt || 0)) {
        db.episodes[k] = {
          ...cur || {},
          feedUrl: e.feedUrl,
          guid: e.guid,
          positionMs: Math.max(0, +e.positionMs || 0),
          played: Boolean(e.played),
          title: e.title ?? cur?.title,
          updatedAt: e.updatedAt || Date.now()
        };
        ne++;
      }
    }
    if (np || ne) {
      save();
      log("podcasts: sync merged " + np + " podcasts, " + ne + " episodes");
    }
    return { ok: true, podcasts: np, episodes: ne, now: Date.now() };
  }
  async function feedFor(feedUrl, since) {
    if (!feedUrl) throw new Error("url required");
    const f = await feed(feedUrl);
    const now = Date.now();
    since = +since || 0;
    const seen = db.seen[feedUrl] || {};
    const list = since && db.seen[feedUrl] ? f.episodes.filter((e) => (seen[e.guid] || now) > since) : f.episodes;
    log("podcasts: Podcasts feed " + (f.podcast.title || feedUrl) + " since " + since + " -> " + list.length + "/" + f.episodes.length);
    return { now, podcast: f.podcast, total: f.episodes.length, episodes: list.map((e) => ({
      guid: e.guid,
      title: e.title,
      description: e.notes || e.description,
      pubDate: e.pubDate,
      durationSec: e.durationSec,
      audioUrl: e.audioUrl,
      imageUrl: e.imageUrl,
      chaptersUrl: e.chaptersUrl || ""
    })) };
  }
  async function refreshSubscribed() {
    for (const p of subscribed()) {
      try {
        await feed(p.feedUrl, true);
      } catch (e) {
        log("podcasts: refresh " + (p.title || p.feedUrl) + ": " + e.message);
      }
    }
  }
  setTimeout(refreshSubscribed, 2e4);
  setInterval(refreshSubscribed, FEED_TTL);
  const devFile = path.join(dataDir, "podcast-devices.json");
  const devices =  new Map();
  try {
    for (const d of JSON.parse(fs.readFileSync(devFile, "utf8"))) if (d && d.id) devices.set(d.id, d);
  } catch (_) {
  }
  let devSaveT = null;
  const saveDevices = () => {
    clearTimeout(devSaveT);
    devSaveT = setTimeout(() => {
      try {
        fs.writeFileSync(devFile, JSON.stringify([...devices.values()]));
      } catch (_) {
      }
    }, 2e3);
  };
  function hello(b) {
    const id = String(b && b.id || "").slice(0, 64);
    if (!id) return { ok: false, error: "id required" };
    devices.set(id, { id, name: String(b && b.name || "Podcasts").slice(0, 40), ip: b && b.ip || "", lastSeen: Date.now() });
    saveDevices();
    return { ok: true };
  }
  const allDevices = () => [...devices.values()].sort((a, b) => b.lastSeen - a.lastSeen);
  const recentDevices = () => allDevices().filter((d) => Date.now() - d.lastSeen < 10 * 6e4);
  const artDir = path.join(dataDir, "podart");
  try {
    fs.mkdirSync(artDir, { recursive: true });
  } catch (_) {
  }
  async function art(u) {
    if (!/^https?:\/\//i.test(u || "")) return null;
    const key = require("crypto").createHash("sha1").update(u).digest("hex"), f = path.join(artDir, key);
    try {
      const st = fs.statSync(f);
      if (Date.now() - st.mtimeMs < 14 * 864e5) return { type: fs.readFileSync(f + ".type", "utf8"), body: fs.readFileSync(f) };
    } catch (_) {
    }
    const r = await fetch(u, { headers: { "User-Agent": UA }, redirect: "follow", signal: AbortSignal.timeout(15e3) });
    if (!r.ok) return null;
    const type = r.headers.get("content-type") || "image/jpeg";
    if (!/^image\//.test(type)) return null;
    const body = Buffer.from(await r.arrayBuffer());
    if (body.length > 8e6) return null;
    try {
      fs.writeFileSync(f, body);
      fs.writeFileSync(f + ".type", type);
    } catch (_) {
    }
    return { type, body };
  }
  const state = (feedUrl, guid) => db.episodes[ek(feedUrl, guid)] || null;
  return {
    hello,
    devices: recentDevices,
    allDevices,
    art,
    state,
    search,
    show,
    library,
    setSub,
    progress,
    changes,
    merge,
    feed,
    feedFor,
    subscribed,
    setCleanLookup: (fn) => {
      cleanUrl = typeof fn === "function" ? fn : () => null;
    },
    settings: (feedUrl, s) => {
      const p = db.podcasts[feedUrl];
      if (!p) return null;
      if (s.speed != null) p.speed = Math.min(3, Math.max(0.5, +s.speed || 1));
      if (s.introSkipSec != null) p.introSkipSec = Math.max(0, Math.round(+s.introSkipSec || 0));
      p.updatedAt = Date.now();
      save();
      return p;
    }
  };
};
module.exports.parseFeed = parseFeed;
