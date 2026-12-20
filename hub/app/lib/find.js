"use strict";
const fs = require("fs");
const path = require("path");
const { log, getJson, request } = require("./util");
const ROOT_FILMS = "/media/Streamer Downloads/Films", ROOT_TV = "/media/Streamer Downloads/TV";
const PROFILES = { movie: { hd: 14, uhd: 9 }, tv: { hd: 11, uhd: 7 } };
const norm = (s) => String(s || "").toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, " ").trim();
module.exports = function createFind({ dataDir, radarr, sonarr, dlsearch, plexUrl, plexToken, plexMachineId, policyFor, emit }) {
  const file = path.join(dataDir, "find.json");
  let db = { items: [] };
  try {
    db = Object.assign(db, JSON.parse(fs.readFileSync(file, "utf8")));
  } catch (_) {
  }
  const save = () => {
    try {
      fs.writeFileSync(file + ".tmp", JSON.stringify(db, null, 1));
      fs.renameSync(file + ".tmp", file);
    } catch (e) {
      log("find", "save " + e.message);
    }
  };
  const P = String(plexUrl || "").replace(/\/+$/, "");
  const pq = (p) => P + p + (p.includes("?") ? "&" : "?") + "X-Plex-Token=" + plexToken;
  const arr = (a) => ({
    get: (p) => getJson(a.url + "/api/v3" + p, { headers: { "X-Api-Key": a.key }, timeout: 2e4 }),
    send: async (method, p, body) => {
      const r = await request(a.url + "/api/v3" + p, { method, headers: { "X-Api-Key": a.key, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : null, timeout: 3e4 });
      const t = r.body.toString("utf8");
      let j = null;
      try {
        j = JSON.parse(t);
      } catch (_) {
      }
      if (r.status >= 300) throw new Error(Array.isArray(j) && j[0] && j[0].errorMessage || j && j.message || "HTTP " + r.status);
      return j;
    }
  });
  const R = arr(radarr), S = arr(sonarr);
  const small = (u) => String(u || "").replace("/t/p/original/", "/t/p/w500/");
  const poster = (x) => {
    const i = (x.images || []).find((m) => m.coverType === "poster");
    return small(x.remotePoster || i && (i.remoteUrl || i.url) || "");
  };
  const fanart = (x) => {
    const i = (x.images || []).find((m) => m.coverType === "fanart");
    return (i && (i.remoteUrl || i.url) || "").replace("/t/p/original/", "/t/p/w1280/");
  };
  const keyOf = (kind, x) => kind === "movie" ? "m" + x.tmdbId : "t" + x.tvdbId;
  const lookups =  new Map();
  let qCache = { at: 0, movie: [], tv: [] };
  async function queues() {
    if (Date.now() - qCache.at < 3e3) return qCache;
    const [m, t] = await Promise.all([R.get("/queue?pageSize=200").catch(() => ({ records: [] })), S.get("/queue?pageSize=500").catch(() => ({ records: [] }))]);
    qCache = { at: Date.now(), movie: m.records || [], tv: t.records || [] };
    return qCache;
  }
  function pctOf(recs) {
    const size = recs.reduce((a, r) => a + (r.size || 0), 0), left = recs.reduce((a, r) => a + (r.sizeleft || 0), 0);
    return size ? Math.max(1, Math.min(99, Math.round((1 - left / size) * 100))) : 0;
  }
  let pidx = { at: 0, map:  new Map(), busy: null };
  async function plexIndex(force = false) {
    if (!force && pidx.map.size && Date.now() - pidx.at < 10 * 6e4) return pidx.map;
    if (pidx.busy) return pidx.busy;
    pidx.busy = (async () => {
      const map =  new Map();
      try {
        const secs = ((await getJson(pq("/library/sections"), { timeout: 1e4 })).MediaContainer.Directory || []).filter((d) => d.type === "movie" || d.type === "show").filter((d) => !/coming soon|new & upcoming/i.test(d.title || ""));
        for (const sct of secs) {
          const mc = (await getJson(pq("/library/sections/" + sct.key + "/all?includeGuids=1&X-Plex-Container-Size=20000"), { timeout: 6e4 }).catch(() => ({ MediaContainer: {} }))).MediaContainer;
          for (const m of mc.Metadata || []) for (const g of m.Guid || []) if (/^(tmdb|tvdb):\/\//.test(g.id) && !map.has(g.id)) map.set(g.id, { rk: String(m.ratingKey), section: sct.title, leaves: m.leafCount || 0 });
        }
        pidx.map = map;
        pidx.at = Date.now();
      } catch (e) {
        log("find", "plex index " + e.message);
      }
      pidx.busy = null;
      return pidx.map;
    })();
    return pidx.busy;
  }
  const guidOf = (kind, x) => kind === "movie" ? "tmdb://" + x.tmdbId : "tvdb://" + x.tvdbId;
  async function statusOf(kind, x) {
    if (!x) return { state: "none" };
    const inPlex = (await plexIndex()).get(guidOf(kind, x));
    if (inPlex && kind === "movie") return { state: "ready", where: inPlex.section };
    if (!x.id) return inPlex ? { state: "ready", where: inPlex.section } : { state: "none" };
    const q = await queues();
    if (kind === "movie") {
      if (x.hasFile) return { state: "ready" };
      const recs2 = q.movie.filter((r) => r.movieId === x.id);
      if (recs2.length) return { state: "downloading", pct: pctOf(recs2), eta: recs2[0].timeleft || null };
      return { state: "queued" };
    }
    const st = x.statistics || {};
    const recs = q.tv.filter((r) => r.seriesId === x.id);
    if (recs.length) return { state: "downloading", pct: pctOf(recs), eta: recs[0].timeleft || null, have: st.episodeFileCount || 0, total: st.episodeCount || st.totalEpisodeCount || 0 };
    if (inPlex || (st.episodeFileCount || 0) > 0) return { state: "ready", have: st.episodeFileCount || 0, total: st.episodeCount || 0, where: inPlex && inPlex.section };
    return { state: "queued" };
  }
  function card(kind, x, status) {
    return {
      key: keyOf(kind, x),
      kind,
      title: x.title,
      year: x.year || null,
      poster: poster(x),
      backdrop: fanart(x),
      overview: String(x.overview || "").slice(0, 400),
      runtime: x.runtime || null,
      network: x.network || x.studio || "",
      seasons: kind === "tv" ? (x.seasons || []).filter((s) => s.seasonNumber > 0).length : null,
      seasonList: kind === "tv" ? (x.seasons || []).filter((s) => s.seasonNumber > 0).sort((a, b) => b.seasonNumber - a.seasonNumber).map((s) => {
        const st = s.statistics || {};
        return { n: s.seasonNumber, wanted: Boolean(x.id && s.monitored), have: st.episodeFileCount || 0, total: st.totalEpisodeCount || st.episodeCount || 0 };
      }) : null,
      rating: x.ratings && (x.ratings.imdb && x.ratings.imdb.value || x.ratings.tmdb && x.ratings.tmdb.value || x.ratings.value) || null,
      ...status
    };
  }
  async function search(q, room) {
    const pol = policyFor(room);
    q = String(q || "").trim().slice(0, 100);
    if (!q) return { ok: true, items: [], policy: pol };
    const imdb = (q.match(/\btt\d{6,10}\b/i) || [])[0];
    if (imdb) return byImdb(imdb.toLowerCase(), pol, room);
    let [ms, ts, tm] = await Promise.all([
      R.get("/movie/lookup?term=" + encodeURIComponent(q)).catch((e) => {
        log("find", "radarr " + e.message);
        return null;
      }),
      S.get("/series/lookup?term=" + encodeURIComponent(q)).catch((e) => {
        log("find", "sonarr " + e.message);
        return [];
      }),
      tmdbMovies(q)
    ]);
    const rN = Array.isArray(ms) ? ms.length : -1;
    if (!Array.isArray(ms)) ms = [];
    const have = new Set(ms.map((m) => m.tmdbId));
    const extra = (tm || []).filter((m) => m.tmdbId && !have.has(m.tmdbId));
    ms = [...ms.slice(0, 15), ...extra];
    if (!Array.isArray(ts)) ts = [];
    const nq = norm(q);
    const votes = (x) => x.ratings && (x.ratings.imdb && x.ratings.imdb.votes || x.ratings.tmdb && x.ratings.tmdb.votes || x.ratings.votes) || 0;
    const score = (x, i) => (norm(x.title) === nq ? 400 : norm(x.title).startsWith(nq) ? 150 : 0) + Math.max(0, 40 - i * 4) + Math.min(400, Math.log10(1 + votes(x)) * 80) + Math.min(150, (x.popularity || 0) * 3) + (x.year && x.year <= ( new Date()).getFullYear() + 1 ? 0 : -300);
    const upcoming = (x) => /announced|upcoming|incinemas/i.test(x.status || "") || (x.year || 0) >= ( new Date()).getFullYear();
    const words = nq.split(" ").filter((w) => w.length >= 3);
    const relevant = (x) => !words.length || words.some((w) => norm(x.title).includes(w));
    const limit = pol.mode === "all" ? 10 : 8;
    const all = [...ms.slice(0, 30).map((x, i) => ({ kind: "movie", x, s: score(x, i) })), ...ts.slice(0, 15).map((x, i) => ({ kind: "tv", x, s: score(x, i) }))].filter((r) => r.x && (r.kind === "movie" ? r.x.tmdbId : r.x.tvdbId) && poster(r.x) && (votes(r.x) >= 20 || norm(r.x.title) === nq || upcoming(r.x)) && relevant(r.x)).sort((a, b) => b.s - a.s).slice(0, limit);
    log("find", `"${q}" (${room}): radarr ${rN < 0 ? "failed" : rN}, tmdb ${(tm || []).length} (+${extra.length} new), sonarr ${ts.length} -> ${all.filter((r) => r.kind === "movie").length} films, ${all.filter((r) => r.kind === "tv").length} TV`);
    const items = [];
    for (const r of all) {
      lookups.set(keyOf(r.kind, r.x), r.x);
      items.push(card(r.kind, r.x, await statusOf(r.kind, r.x)));
    }
    return { ok: true, items, policy: pol };
  }
  async function byImdb(id, pol, room) {
    const items = [];
    const ms = await R.get("/movie/lookup?term=" + encodeURIComponent("imdb:" + id)).catch((e) => {
      log("find", "radarr imdb " + e.message);
      return [];
    });
    let mv = Array.isArray(ms) ? ms : ms && ms.tmdbId ? [ms] : [];
    const key = process.env.TMDB_API_KEY;
    let tvdb = null;
    if (key) {
      try {
        const f = await getJson("https://api.themoviedb.org/3/find/" + id + "?external_source=imdb_id&api_key=" + key, { timeout: 12e3 });
        if (!mv.length && f.movie_results && f.movie_results[0]) {
          const r2 = await R.get("/movie/lookup?term=" + encodeURIComponent("tmdb:" + f.movie_results[0].id)).catch(() => []);
          mv = Array.isArray(r2) ? r2 : r2 && r2.tmdbId ? [r2] : [];
        }
        const tv = f.tv_results && f.tv_results[0];
        if (tv) {
          const x = await getJson("https://api.themoviedb.org/3/tv/" + tv.id + "/external_ids?api_key=" + key, { timeout: 12e3 });
          tvdb = x.tvdb_id || null;
        }
      } catch (e) {
        log("find", "tmdb imdb " + e.message);
      }
    }
    for (const x of mv.slice(0, 1)) if (x && x.tmdbId) {
      lookups.set(keyOf("movie", x), x);
      items.push(card("movie", x, await statusOf("movie", x)));
    }
    if (tvdb) {
      const ts = await S.get("/series/lookup?term=" + encodeURIComponent("tvdb:" + tvdb)).catch((e) => {
        log("find", "sonarr imdb " + e.message);
        return [];
      });
      for (const x of (Array.isArray(ts) ? ts : []).slice(0, 1)) if (x && x.tvdbId) {
        lookups.set(keyOf("tv", x), x);
        items.push(card("tv", x, await statusOf("tv", x)));
      }
    }
    log("find", `${id} (${room}): ${items.map((i) => i.title).join(", ") || "nothing"}`);
    return { ok: true, items, policy: pol };
  }
  async function tmdbMovies(q) {
    const key = process.env.TMDB_API_KEY;
    if (!key) return [];
    try {
      const j = await getJson("https://api.themoviedb.org/3/search/movie?include_adult=false&api_key=" + key + "&query=" + encodeURIComponent(q), { timeout: 12e3 });
      const today = ( new Date()).toISOString().slice(0, 10);
      const out = (j.results || []).slice(0, 15).map((m) => ({
        title: m.title,
        year: m.release_date ? +m.release_date.slice(0, 4) : null,
        tmdbId: m.id,
        overview: m.overview,
        status: m.release_date && m.release_date > today ? "announced" : "released",
        popularity: m.popularity,
        ratings: { tmdb: { votes: m.vote_count || 0, value: m.vote_average || 0 } },
        images: [
          m.poster_path && { coverType: "poster", remoteUrl: "https://image.tmdb.org/t/p/w500" + m.poster_path },
          m.backdrop_path && { coverType: "fanart", remoteUrl: "https://image.tmdb.org/t/p/w1280" + m.backdrop_path }
        ].filter(Boolean)
      }));
      return out;
    } catch (e) {
      log("find", "tmdb fallback " + e.message);
      return [];
    }
  }
  async function lookupId(kind, id, room) {
    const pol = policyFor(room);
    id = String(id || "").replace(/\D/g, "");
    if (!id) return { ok: false, error: "no id" };
    let x = null;
    try {
      if (kind === "movie") x = await R.get("/movie/lookup/tmdb?tmdbId=" + id);
      else {
        const a = await S.get("/series/lookup?term=" + encodeURIComponent("tvdb:" + id));
        x = Array.isArray(a) ? a[0] : null;
      }
    } catch (e) {
      return { ok: false, error: e.message, policy: pol };
    }
    if (!x || !(kind === "movie" ? x.tmdbId : x.tvdbId)) return { ok: false, error: kind === "movie" ? "Radarr doesn’t know this film yet" : "Sonarr doesn’t know this show yet", policy: pol };
    lookups.set(keyOf(kind, x), x);
    return { ok: true, item: card(kind, x, await statusOf(kind, x)), policy: pol };
  }
  async function getIt(b, room) {
    const pol = policyFor(room), key = String(b.key || "");
    const kind = key[0] === "m" ? "movie" : key[0] === "t" ? "tv" : null;
    if (!kind) return { ok: false, error: "bad key" };
    const uhd = Boolean(b.uhd) && pol.mode === "all";
    const pick = Array.isArray(b.seasons) ? [...new Set(b.seasons.map(Number).filter((n) => Number.isInteger(n) && n > 0))] : null;
    const chosen = pick && pick.length ? pick : null;
    let x = lookups.get(key);
    if (!x) {
      const id = key.slice(1);
      const l = kind === "movie" ? await R.get("/movie/lookup/tmdb?tmdbId=" + id) : (await S.get("/series/lookup?term=tvdb:" + id))[0];
      x = l;
    }
    if (!x) return { ok: false, error: "Not found any more" };
    if (!x.id) {
      try {
        const have = kind === "movie" ? await R.get("/movie?tmdbId=" + x.tmdbId) : await S.get("/series?tvdbId=" + x.tvdbId);
        const h0 = Array.isArray(have) ? have[0] : null;
        if (h0 && h0.id) x = h0;
      } catch (_) {
      }
    }
    let added = x;
    if (x.id) {
      if (kind === "movie" && !x.hasFile) await R.send("POST", "/command", { name: "MoviesSearch", movieIds: [x.id] });
      if (kind === "tv") {
        const cur = await S.get("/series/" + x.id);
        let changed = false;
        for (const se of cur.seasons || []) if (se.seasonNumber > 0 && (chosen ? chosen.includes(se.seasonNumber) : true) && !se.monitored) {
          se.monitored = true;
          changed = true;
        }
        if (!cur.monitored) {
          cur.monitored = true;
          changed = true;
        }
        if (changed) added = await S.send("PUT", "/series/" + x.id, cur);
        else added = cur;
        if (chosen) for (const n of chosen) await S.send("POST", "/command", { name: "SeasonSearch", seriesId: x.id, seasonNumber: n });
        else await S.send("POST", "/command", { name: "SeriesSearch", seriesId: x.id });
      }
    } else if (kind === "movie") {
      added = await R.send("POST", "/movie", {
        title: x.title,
        tmdbId: x.tmdbId,
        year: x.year,
        titleSlug: x.titleSlug,
        images: x.images,
        qualityProfileId: uhd ? PROFILES.movie.uhd : PROFILES.movie.hd,
        rootFolderPath: ROOT_FILMS,
        monitored: true,
        minimumAvailability: "released",
        tags: [],
        addOptions: { searchForMovie: true, monitor: "movieOnly" }
      });
    } else {
      added = await S.send("POST", "/series", {
        title: x.title,
        tvdbId: x.tvdbId,
        year: x.year,
        titleSlug: x.titleSlug,
        images: x.images,
        seasons: (x.seasons || []).map((s) => ({ seasonNumber: s.seasonNumber, monitored: s.seasonNumber > 0 && (!chosen || chosen.includes(s.seasonNumber)) })),
        qualityProfileId: uhd ? PROFILES.tv.uhd : PROFILES.tv.hd,
        rootFolderPath: ROOT_TV,
        seasonFolder: true,
        monitored: true,
        seriesType: x.seriesType || "standard",
        tags: [],
        addOptions: { monitor: chosen ? "unknown" : "all", searchForMissingEpisodes: true, searchForCutoffUnmetEpisodes: false }
      });
    }
    lookups.set(key, added);
    const it = db.items.find((i) => i.key === key);
    if (it) {
      it.at = Date.now();
      it.room = room;
      it.autoplay = true;
      it.played = false;
      it.hidden = false;
    } else db.items.unshift({ key, kind, arrId: added.id, title: added.title, year: added.year, poster: poster(added), room, at: Date.now(), uhd, autoplay: true, played: false });
    db.items = db.items.slice(0, 200);
    save();
    log("find", room + " -> " + kind + " " + added.title + (chosen ? " seasons " + chosen.join(",") : kind === "tv" ? " all seasons" : "") + (uhd ? " (4K)" : ""));
    kick();
    autoKick(5e3);
    return { ok: true, item: card(kind, added, await statusOf(kind, added)), autoplay: true };
  }
  async function refreshOne(it) {
    try {
      return it.kind === "movie" ? await R.get("/movie/" + it.arrId) : await S.get("/series/" + it.arrId);
    } catch (_) {
      return null;
    }
  }
  async function list(room) {
    const pol = policyFor(room);
    const mine = db.items.filter((i) => !i.hidden && (pol.mode === "all" || i.room === room) && Date.now() - i.at < 14 * 864e5).slice(0, 30);
    const out = [];
    for (const it of mine) {
      const x = await refreshOne(it);
      if (x) out.push({ ...card(it.kind, x, await statusOf(it.kind, x)), at: it.at, room: it.room });
    }
    return { ok: true, items: out, policy: pol };
  }
  let timer = null;
  function kick() {
    clearTimeout(timer);
    timer = setTimeout(watch, 6e4);
  }
  async function watch() {
    try {
      const q = await queues();
      await request(pq("/library/sections/56/refresh"), { timeout: 1e4 }).catch(() => {
      });
      await request(pq("/library/sections/57/refresh"), { timeout: 1e4 }).catch(() => {
      });
      setTimeout(() => plexIndex(true).catch(() => {
      }), 45e3);
      if (!q.movie.length && !q.tv.length) log("find", "queues empty");
    } catch (_) {
    }
    if (db.items.some((i) => Date.now() - i.at < 6 * 36e5)) kick();
  }
  async function plexFind(kind, x) {
    const type = kind === "movie" ? 1 : 2;
    const secs = ((await getJson(pq("/library/sections"), { timeout: 1e4 })).MediaContainer.Directory || []).filter((d) => d.type === (kind === "movie" ? "movie" : "show") && !/coming soon|new & upcoming/i.test(d.title || ""));
    secs.sort((a, b) => (/Streamer Downloads/.test(b.title) ? 1 : 0) - (/Streamer Downloads/.test(a.title) ? 1 : 0));
    const want = kind === "movie" ? "tmdb://" + x.tmdbId : "tvdb://" + x.tvdbId;
    for (const s of secs) {
      const mc = (await getJson(pq("/library/sections/" + s.key + "/all?type=" + type + "&includeGuids=1&title=" + encodeURIComponent(x.title)), { timeout: 15e3 }).catch(() => ({ MediaContainer: {} }))).MediaContainer;
      const hit = (mc.Metadata || []).find((m) => (m.Guid || []).some((g) => g.id === want)) || (mc.Metadata || []).find((m) => norm(m.title) === norm(x.title) && (!x.year || !m.year || Math.abs(m.year - x.year) <= 1));
      if (hit) return String(hit.ratingKey);
    }
    return null;
  }
  async function play(key) {
    const kind = key[0] === "m" ? "movie" : "tv";
    const it = db.items.find((i) => i.key === key);
    let x = lookups.get(key);
    if (it && it.arrId) x = await refreshOne(it) || x;
    if (!x) return { ok: false, error: "Search again first" };
    const hit = (await plexIndex()).get(guidOf(kind, x)) || (await plexIndex(true)).get(guidOf(kind, x));
    let rk = hit ? hit.rk : await plexFind(kind, x);
    if (!rk) {
      await request(pq("/library/sections/" + (kind === "movie" ? 56 : 57) + "/refresh"), { timeout: 1e4 }).catch(() => {
      });
      return { ok: false, error: "Nearly there - it’s arriving in Plex, try again in a minute" };
    }
    if (kind === "tv") {
      const eps = (await getJson(pq("/library/metadata/" + rk + "/allLeaves"), { timeout: 15e3 })).MediaContainer.Metadata || [];
      const ep = eps.find((e) => !e.viewCount) || eps[0];
      if (!ep) return { ok: false, error: "No episodes yet" };
      rk = String(ep.ratingKey);
    }
    const inner = "server://" + (plexMachineId() || "") + "/com.plexapp.plugins.library/library/metadata/" + rk;
    return { ok: true, intents: {
      play: "plex://watch/video?uri=" + encodeURIComponent(inner),
      package: "com.plexapp.android",
      action: "android.intent.action.VIEW",
      launchFirst: true,
      launchDelayMs: { cold: 15e3, warm: 4e3 },
      verified: true
    } };
  }
  async function other(q, cat, room) {
    if (policyFor(room).mode !== "all") return { ok: false, error: "Not available here" };
    if (cat === "any") {
      const parts = await Promise.all(["music", "games", "app"].map((c) => other(q, c, room).then((r2) => (r2.items || []).map((x) => ({ ...x, cat: c }))).catch(() => [])));
      const score = (x) => (x.protocol === "usenet" ? 500 : 0) + (x.seeders || 0);
      return { ok: true, items: parts.flat().sort((a, b) => score(b) - score(a)).slice(0, 25) };
    }
    const r = await request(dlsearch + "/api/search", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query: q, category: cat || "music", client: "both" }), timeout: 9e4 });
    const j = JSON.parse(r.body.toString("utf8"));
    const items = (j.results || []).slice(0, 15).map((g) => {
      const src = (g.sources || []).slice().sort((a, b) => (b.protocol === "usenet") - (a.protocol === "usenet") || (b.seeders || 0) - (a.seeders || 0))[0] || {};
      return { title: g.title || g.releaseTitle, year: g.year || null, release: g.releaseTitle, size: src.size || null, seeders: src.seeders || null, protocol: src.protocol || "", token: src.token || "", copies: (g.sources || []).length };
    }).filter((x) => x.token);
    return { ok: true, items };
  }
  async function grab(token, room) {
    if (policyFor(room).mode !== "all") return { ok: false, error: "Not available here" };
    const r = await request(dlsearch + "/api/grab", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }), timeout: 6e4 });
    const j = JSON.parse(r.body.toString("utf8"));
    return r.status < 300 ? { ok: true, client: j.client || "" } : { ok: false, error: j.error || "grab failed" };
  }
  let autoT = null;
  const AUTO_MS = 3 * 36e5;
  function autoKick(ms = 15e3) {
    clearTimeout(autoT);
    autoT = setTimeout(autoTick, ms);
  }
  async function autoTick() {
    const due = db.items.filter((i) => i.autoplay && !i.played && Date.now() - i.at < AUTO_MS);
    for (const it of due) {
      try {
        const x = await refreshOne(it);
        if (!x) continue;
        const has = it.kind === "movie" ? x.hasFile : ((x.statistics || {}).episodeFileCount || 0) > 0;
        if (!has) continue;
        if (!it.scanAt || Date.now() - it.scanAt > 3e4) {
          it.scanAt = Date.now();
          await request(pq("/library/sections/" + (it.kind === "movie" ? 56 : 57) + "/refresh"), { timeout: 1e4 }).catch(() => {
          });
        }
        lookups.set(it.key, x);
        const p = await play(it.key);
        if (!p.ok) continue;
        it.played = true;
        save();
        if (emit) emit({ type: "find-ready", room: it.room, kind: "plex", key: it.key, title: it.title, intents: p.intents, at: ( new Date()).toISOString() });
        log("find", "ready prompt " + it.title + " -> " + it.room);
      } catch (e) {
        log("find", "auto " + e.message);
      }
    }
    if (db.items.some((i) => i.autoplay && !i.played && Date.now() - i.at < AUTO_MS)) autoKick();
  }
  function forget(key) {
    const it = db.items.find((i) => i.key === key);
    if (it) {
      it.hidden = true;
      it.autoplay = false;
      save();
    }
    return { ok: true };
  }
  kick();
  autoKick(2e4);
  setTimeout(() => plexIndex().catch(() => {
  }), 1e4);
  return { search, getIt, list, play, other, grab, forget, lookupId, R, S };
};
