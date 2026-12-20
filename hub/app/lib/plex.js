"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { log, getJson, request, every, londonYmd } = require("./util");
module.exports = function createPlex(cfg) {
  const URLB = cfg.plexUrl.replace(/\/+$/, ""), TOKEN = cfg.plexToken;
  const imgDir = path.join(cfg.dataDir, "img");
  fs.mkdirSync(imgDir, { recursive: true });
  let machineId = null, ondeck = [], recent = [], posterPool = [], seasonalPool = { id: null, items: [] };
  let lastRecentKeys = null;
  const listeners = [];
  const q = (p, extra = "") => URLB + p + (p.includes("?") ? "&" : "?") + "X-Plex-Token=" + TOKEN + extra;
  const pj = async (p) => (await getJson(q(p), { timeout: 15e3 })).MediaContainer || {};
  const imgUrl = (p, w, h) => p ? (cfg.publicBase || "") + "/api/img?p=" + encodeURIComponent(p) + "&w=" + w + "&h=" + h : null;
  const imageOf = (m, type) => ((m.Image || []).find((i) => i.type === type) || {}).url || null;
  function deepLinks(m) {
    const inner = "server://" + (machineId || "") + "/com.plexapp.plugins.library/library/metadata/" + m.ratingKey;
    return {
      play: "plex://watch/video?uri=" + encodeURIComponent(inner),
      package: "com.plexapp.android",
      action: "android.intent.action.VIEW",
      launchFirst: true,
      launchDelayMs: { cold: 15e3, warm: 4e3 },
      verified: true
    };
  }
  function card(m) {
    const ep = m.type === "episode";
    const dur = +m.duration || 0, off = +m.viewOffset || 0;
    const links = deepLinks(m);
    return {
      ratingKey: String(m.ratingKey),
      title: ep ? m.grandparentTitle || m.title : m.type === "season" ? m.parentTitle || m.title : m.title || "",
      seasonTitle: m.type === "season" ? m.title : null,
      blurColors: m.UltraBlurColors || null,
      year: m.year || null,
      type: m.type,
      summary: m.summary || "",
      posterUrl: imgUrl(ep ? m.grandparentThumb || m.thumb : m.thumb, 342, 513),
      backdropUrl: imgUrl(m.grandparentArt || m.art || imageOf(m, "background"), 1920, 1080),
      clearLogoUrl: imgUrl(imageOf(m, "clearLogo"), 720, 190),
      stillUrl: ep ? imgUrl(m.thumb, 640, 360) : null,
      progress: dur ? Math.min(1, off / dur) : 0,
      watched: (m.viewCount || 0) > 0 && !off,
      durationMs: dur || null,
      viewOffsetMs: off || 0,
      remainingMin: dur ? Math.max(0, Math.round((dur - off) / 6e4)) : null,
      episode: ep ? {
        season: m.parentIndex ?? null,
        episode: m.index ?? null,
        title: m.title || "",
        ratingKey: String(m.ratingKey),
        showRatingKey: m.grandparentRatingKey ? String(m.grandparentRatingKey) : null
      } : null,
      addedAt: m.addedAt ? new Date(m.addedAt * 1e3).toISOString() : null,
      contentRating: m.contentRating || null,
      genres: (m.Genre || []).map((g) => g.tag),
      plexDeepLink: links.play,
      playback: { ratingKey: String(m.ratingKey), machineIdentifier: machineId, intents: links }
    };
  }
  async function refreshIdentity() {
    machineId = (await pj("/identity")).machineIdentifier || machineId;
  }
  async function refreshOnDeck() {
    const mc = await pj("/library/onDeck?X-Plex-Container-Size=20");
    ondeck = (mc.Metadata || []).map(card);
  }
  const userTok =  new Map(), userDeck =  new Map();
  const PH = { "X-Plex-Client-Identifier": "retuned-hub", "X-Plex-Product": "[re]tuned", "Accept": "application/json" };
  async function serverTokenFor(uid) {
    const hit = userTok.get(uid);
    if (hit && Date.now() - hit.at < 12 * 36e5) return hit.tok;
    const us = await request("https://plex.tv/api/v2/home/users", { headers: { ...PH, "X-Plex-Token": TOKEN }, timeout: 15e3 });
    const u = (JSON.parse(us.body.toString("utf8")).users || []).find((x) => String(x.id) === String(uid));
    if (!u) throw new Error("no Plex Home user " + uid);
    const sw = await request("https://plex.tv/api/v2/home/users/" + u.uuid + "/switch", { method: "POST", headers: { ...PH, "X-Plex-Token": TOKEN }, timeout: 15e3 });
    const ut = JSON.parse(sw.body.toString("utf8")).authToken;
    if (!ut) throw new Error("switch " + sw.status);
    const rs = await request("https://plex.tv/api/v2/resources?includeHttps=1", { headers: { ...PH, "X-Plex-Token": ut }, timeout: 15e3 });
    const srv = JSON.parse(rs.body.toString("utf8")).find((r) => r.clientIdentifier === machineId);
    if (!srv || !srv.accessToken) throw new Error("no server access for user " + uid);
    userTok.set(uid, { tok: srv.accessToken, at: Date.now() });
    return srv.accessToken;
  }
  async function ondeckFor(uid) {
    if (!uid) return ondeck;
    const hit = userDeck.get(uid);
    if (hit && Date.now() - hit.at < 6e4) return hit.items;
    try {
      const tok = await serverTokenFor(uid);
      const mc = (await getJson(URLB + "/library/onDeck?X-Plex-Container-Size=20&X-Plex-Token=" + tok, { timeout: 15e3 })).MediaContainer || {};
      const items = (mc.Metadata || []).map(card);
      userDeck.set(uid, { items, at: Date.now() });
      return items;
    } catch (e) {
      log("plex: ondeck for user " + uid + ": " + e.message);
      userTok.delete(uid);
      return hit ? hit.items : [];
    }
  }
  async function refreshRecent() {
    let items = [];
    for (const s of cfg.recentSections) {
      try {
        items = items.concat((await pj("/library/sections/" + s + "/recentlyAdded?X-Plex-Container-Start=0&X-Plex-Container-Size=30")).Metadata || []);
      } catch (_) {
      }
    }
    items.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
    const mc = { Metadata: items };
    const out = [], seenShow =  new Set();
    for (const m of mc.Metadata || []) {
      if (cfg.excludeSections.includes(+m.librarySectionID)) continue;
      const showKey = m.type === "episode" ? m.grandparentRatingKey : m.type === "season" ? m.parentRatingKey : null;
      if (showKey) {
        if (seenShow.has(showKey)) continue;
        seenShow.add(showKey);
      }
      out.push(card(m));
      if (out.length >= 20) break;
    }
    const keys = out.map((c) => c.ratingKey);
    if (lastRecentKeys) {
      for (const c of out) if (!lastRecentKeys.includes(c.ratingKey)) listeners.forEach((f) => f({ type: "plex_added", item: c }));
    }
    lastRecentKeys = keys;
    recent = out;
  }
  async function sectionAll(id, extra = "") {
    return (await pj("/library/sections/" + id + "/all?X-Plex-Container-Size=5000" + extra)).Metadata || [];
  }
  async function refreshPosters() {
    const pool = [];
    for (const s of cfg.posterSections) for (const m of await sectionAll(s)) if (m.thumb) pool.push({
      title: m.title,
      year: m.year || null,
      type: m.type,
      ratingKey: String(m.ratingKey),
      posterUrl: imgUrl(m.thumb, 500, 750),
      addedAt: +m.addedAt || 0,
      rating: +(m.audienceRating || m.rating) || 0
    });
    posterPool = pool;
    log("plex", "poster pool " + pool.length);
  }
  function activeRule(date) {
    const md = (date || londonYmd()).slice(5);
    return (cfg.seasonal().rules || []).find((r) => r.enabled !== false && (r.from <= r.to ? md >= r.from && md <= r.to : md >= r.from || md <= r.to)) || null;
  }
  async function genreKeys(section, genre) {
    const g = ((await pj("/library/sections/" + section + "/genre")).Directory || []).find((d) => d.title.toLowerCase() === genre.toLowerCase());
    if (!g) return  new Map();
    return new Map((await sectionAll(section, "&genre=" + g.key)).map((m) => [String(m.ratingKey), m]));
  }
  async function buildSeasonal(rule) {
    const f = rule.filter || {}, items =  new Map();
    for (const s of f.sections || []) {
      if (f.genresAll && f.genresAll.length) {
        let acc = null;
        for (const g of f.genresAll) {
          const k = await genreKeys(s, g);
          acc = acc ? new Map([...acc].filter(([rk]) => k.has(rk))) : k;
        }
        for (const [rk, m] of acc || []) items.set(rk, m);
      } else if (f.genresAny && f.genresAny.length) {
        for (const g of f.genresAny) for (const [rk, m] of await genreKeys(s, g)) items.set(rk, m);
      } else {
        for (const m of await sectionAll(s)) items.set(String(m.ratingKey), m);
      }
    }
    return [...items.values()].map(card);
  }
  async function refreshSeasonal() {
    const r = activeRule();
    if (!r) {
      seasonalPool = { id: null, items: [] };
      return;
    }
    if (seasonalPool.id === r.id && seasonalPool.at && Date.now() - seasonalPool.at < 6 * 36e5) return;
    seasonalPool = { id: r.id, at: Date.now(), items: await buildSeasonal(r) };
    log("plex", 'seasonal "' + r.id + '" -> ' + seasonalPool.items.length + " titles");
  }
  function seasonalState(date) {
    const r = activeRule(date), min = cfg.seasonal().minTitles || 8;
    const ok = r && seasonalPool.id === r.id && seasonalPool.items.length >= min;
    return {
      active: Boolean(ok),
      rule: r ? { id: r.id, label: r.label, from: r.from, to: r.to } : null,
      titles: r && seasonalPool.id === r.id ? seasonalPool.items.length : 0,
      fallback: Boolean(r && !ok)
    };
  }
  const shuffle = (a) => {
    a = a.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  function getRecent({ seasonal = true } = {}) {
    const s = seasonalState();
    if (seasonal && s.active) return shuffle(seasonalPool.items).slice(0, 20).map((c) => ({ ...c, seasonal: s.rule.id }));
    return recent;
  }
  function getPosters(limit = 200, { seasonal = true } = {}) {
    const s = seasonalState();
    const n = Math.min(Math.max(+limit || 200, 1), 1e3);
    if (seasonal && s.active) return shuffle(seasonalPool.items.map((c) => ({ title: c.title, year: c.year, type: c.type, ratingKey: c.ratingKey, posterUrl: c.posterUrl.replace("w=342&h=513", "w=500&h=750") }))).slice(0, n);
    const skip =  new Set();
    for (const c of ondeck) {
      skip.add(c.title.toLowerCase());
      skip.add(c.ratingKey);
    }
    const seen =  new Set(), out = [];
    const add = (p) => {
      const k = (p.title || "").toLowerCase();
      if (!p.posterUrl || skip.has(k) || skip.has(p.ratingKey) || seen.has(k)) return;
      seen.add(k);
      out.push(p);
    };
    for (const c of recent) add({ title: c.title, year: c.year, type: c.type, ratingKey: c.ratingKey, posterUrl: c.posterUrl.replace("w=342&h=513", "w=500&h=750") });
    const since = Date.now() / 1e3 - 90 * 86400;
    for (const p of shuffle(posterPool.filter((p2) => p2.addedAt >= since))) add(p);
    const fresh = out.length;
    for (const p of shuffle(posterPool.filter((p2) => p2.type === "movie" && p2.rating >= 7.5))) {
      if (out.length >= Math.max(n, fresh + 24)) break;
      add(p);
    }
    return shuffle(out).slice(0, n).map(({ addedAt, rating, ...p }) => p);
  }
  async function item(rk) {
    if (!/^\d+$/.test(rk)) throw new Error("bad ratingKey");
    const m = ((await pj("/library/metadata/" + rk + "?includeOnDeck=1")).Metadata || [])[0];
    if (!m) return null;
    const c = card(m);
    let similar = [];
    try {
      similar = ((await pj("/library/metadata/" + rk + "/similar?count=12")).Metadata || []).map(card);
    } catch (_) {
    }
    const od = m.OnDeck && m.OnDeck.Metadata;
    let nextEpisode = od ? card(Array.isArray(od) ? od[0] : od) : null;
    let seasons = null, episodes = null, seasonKey = null;
    try {
      if (m.type === "show") {
        const ss = ((await pj("/library/metadata/" + rk + "/children")).Metadata || []).filter((s) => s.type === "season");
        seasons = ss.map((s) => ({ ratingKey: String(s.ratingKey), title: s.title, index: s.index ?? null, leafCount: s.leafCount || 0, viewedLeafCount: s.viewedLeafCount || 0 }));
        const target = nextEpisode && ss.find((s) => s.index === nextEpisode.episode?.season) || ss.find((s) => (s.viewedLeafCount || 0) < (s.leafCount || 0) && s.index !== 0) || ss[0];
        if (target) seasonKey = String(target.ratingKey);
      } else if (m.type === "season") seasonKey = String(rk);
      if (seasonKey) {
        episodes = ((await pj("/library/metadata/" + seasonKey + "/children")).Metadata || []).filter((e) => e.type === "episode").map(card);
        if (!nextEpisode && episodes.length) nextEpisode = episodes.find((e) => !e.watched) || episodes[0];
      }
    } catch (_) {
    }
    return {
      ...c,
      tagline: m.tagline || null,
      studio: m.studio || null,
      rating: m.audienceRating || m.rating || null,
      cast: (m.Role || []).slice(0, 8).map((r) => r.tag),
      directors: (m.Director || []).map((d) => d.tag),
      childCount: m.childCount || null,
      nextEpisode,
      seasons,
      seasonKey,
      episodes,
      moreLikeThis: similar
    };
  }
  async function search(text) {
    const t = String(text || "").trim().slice(0, 100);
    if (!t) return { films: [], shows: [] };
    const mc = await pj("/hubs/search?query=" + encodeURIComponent(t) + "&limit=20&includeCollections=0&includeExternalMedia=0");
    const films = [], shows = [];
    for (const hub of mc.Hub || []) {
      for (const m of hub.Metadata || []) {
        if (/coming soon|new & upcoming/i.test(m.librarySectionTitle || "")) continue;
        const c = { ...card(m), library: m.librarySectionTitle || null, uhd: /4k/i.test(m.librarySectionTitle || "") };
        if (m.type === "movie") films.push(c);
        else if (m.type === "show") shows.push({ ...c, seasonCount: m.childCount || null });
      }
    }
    return { films: films.slice(0, 30), shows: shows.slice(0, 20) };
  }
  async function image(p, w, h) {
    if (!/^\/library\/metadata\/\d+\/[a-zA-Z]+\/\d+$/.test(p || "")) return null;
    w = Math.min(Math.max(+w || 400, 32), 3840);
    h = Math.min(Math.max(+h || 600, 32), 2160);
    const f = path.join(imgDir, crypto.createHash("sha1").update(p + "|" + w + "x" + h).digest("hex") + ".img");
    try {
      return { body: fs.readFileSync(f), type: "image/jpeg", cached: true };
    } catch (_) {
    }
    const isLogo = /\/clearLogo\//.test(p);
    const r = await request(q("/photo/:/transcode?url=" + encodeURIComponent(p) + "&width=" + w + "&height=" + h + "&minSize=1&upscale=0" + (isLogo ? "&format=png" : "")), { timeout: 15e3 });
    if (r.status !== 200 || !String(r.headers["content-type"] || "").startsWith("image")) return null;
    try {
      fs.writeFileSync(f, r.body);
    } catch (_) {
    }
    return { body: r.body, type: r.headers["content-type"], cached: false };
  }
  every("plex-id", 6 * 36e5, refreshIdentity);
  every("plex-ondeck", 6e4, refreshOnDeck);
  every("plex-recent", 5 * 6e4, refreshRecent);
  every("plex-posters", 6 * 36e5, refreshPosters);
  every("plex-seasonal", 30 * 6e4, refreshSeasonal);
  return {
    ondeck: () => ondeck,
    ondeckFor,
    card,
    serverTokenFor,
    search,
    recent: getRecent,
    posters: getPosters,
    item,
    image,
    seasonalState,
    previewSeasonal: async (date) => {
      const r = activeRule(date);
      return r ? { rule: r, titles: (await buildSeasonal(r)).length } : { rule: null };
    },
    onEvent: (f) => listeners.push(f),
    machineId: () => machineId
  };
};
