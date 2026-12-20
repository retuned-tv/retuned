"use strict";
const { log } = require("./util");
const DAY = 864e5;
const TV_GENRES_OUT = /anime|children|family|kids|soap|telenovela|game[- ]show|talk[- ]show|reality|news|daytime/i;
const TV_TYPES_OUT = /animation|talk show|game show|news|sports|variety|award show|panel show|reality/i;
const TMDB_GENRES_OUT =  new Set([16, 10751, 10770]);
const TMDB_TV_OUT =  new Set([16, 10762, 10763, 10764, 10766, 10767]);
module.exports = function createComing({ tmdbKey, traktId, find }) {
  const cache = {};
  const img = (p, size) => p ? "https://image.tmdb.org/t/p/" + size + p : null;
  const isoDay = (d) => new Date(d).toISOString().slice(0, 10);
  const when = (date) => {
    if (!date) return "Date to be announced";
    const t = Date.parse(date);
    if (!t) return String(date);
    const days = Math.round((Date.parse(isoDay(t)) - Date.parse(isoDay(Date.now()))) / DAY);
    const d = new Date(t).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: process.env.TZ || "UTC" });
    return days <= 0 ? "Out now" : days === 1 ? "Tomorrow" : days < 7 ? d : days > 150 ? new Date(t).toLocaleDateString("en-GB", { month: "short", year: "numeric" }) : d;
  };
  async function j(url, headers = {}) {
    const r = await fetch(url, { headers: { "User-Agent": "[re]tuned hub", ...headers }, signal: AbortSignal.timeout(3e4) });
    if (!r.ok) throw new Error("HTTP " + r.status + " " + url.replace(/api_key=[^&]+/, "api_key=…"));
    return r.json();
  }
  const tmdb = (p) => j("https://api.themoviedb.org/3" + p + (p.includes("?") ? "&" : "?") + "api_key=" + tmdbKey);
  const trakt = (p) => j("https://api.trakt.tv" + p, { "trakt-api-version": "2", "trakt-api-key": traktId, "Content-Type": "application/json" });
  const clean = (s) => String(s || "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim().slice(0, 500);
  async function mine() {
    const now =  new Date(), s6 = new Date(Date.now() + 42 * DAY), r4 = new Date(Date.now() + 120 * DAY);
    const [eps, films2] = await Promise.all([
      find.S.get("/calendar?unmonitored=false&includeSeries=true&start=" + isoDay(now) + "&end=" + isoDay(s6)).catch(() => []),
      find.R.get("/calendar?unmonitored=false&start=" + isoDay(now) + "&end=" + isoDay(r4)).catch(() => [])
    ]);
    const out = [], seen =  new Set();
    for (const e of (eps || []).sort((a, b) => Date.parse(a.airDateUtc) - Date.parse(b.airDateUtc))) {
      const s = e.series || {};
      if (!s.tvdbId || seen.has("t" + s.tvdbId)) continue;
      seen.add("t" + s.tvdbId);
      const pi = (s.images || []).find((i) => i.coverType === "poster"), fi = (s.images || []).find((i) => i.coverType === "fanart");
      out.push({
        key: "ct" + s.tvdbId,
        kind: "tv",
        title: s.title,
        year: s.year || null,
        poster: pi && (pi.remoteUrl || "").replace("/original/", "/w500/"),
        backdrop: fi && (fi.remoteUrl || "").replace("/original/", "/w1280/"),
        overview: clean(e.overview || s.overview),
        network: s.network || "",
        rating: null,
        date: e.airDateUtc,
        when: when(e.airDateUtc),
        note: "S" + e.seasonNumber + " E" + e.episodeNumber + (e.title && e.title !== "TBA" ? " · " + e.title : ""),
        tmdbId: s.tmdbId || null,
        tvdbId: s.tvdbId
      });
    }
    for (const m of films2 || []) {
      const dates = [["In cinemas", m.inCinemas], ["Digital release", m.digitalRelease], ["Blu-ray", m.physicalRelease]].filter(([, d2]) => d2 && Date.parse(d2) > Date.now() - DAY);
      if (!dates.length || seen.has("m" + m.tmdbId)) continue;
      seen.add("m" + m.tmdbId);
      const [what, d] = dates.sort((a, b) => Date.parse(a[1]) - Date.parse(b[1]))[0];
      const pi = (m.images || []).find((i) => i.coverType === "poster"), fi = (m.images || []).find((i) => i.coverType === "fanart");
      out.push({
        key: "cm" + m.tmdbId,
        kind: "movie",
        title: m.title,
        year: m.year || null,
        poster: pi && (pi.remoteUrl || "").replace("/original/", "/w500/"),
        backdrop: fi && (fi.remoteUrl || "").replace("/original/", "/w1280/"),
        overview: clean(m.overview),
        network: m.studio || "",
        rating: null,
        date: d,
        when: when(d),
        note: what,
        tmdbId: m.tmdbId,
        tvdbId: null
      });
    }
    return out.sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  }
  async function tv() {
    const all = await j("https://api.tvmaze.com/schedule/full");
    const until = Date.now() + 183 * DAY, seen =  new Set(), out = [];
    for (const e of all) {
      const s = (e._embedded || {}).show;
      if (!s || e.number !== 1) continue;
      const t = Date.parse(e.airstamp || e.airdate);
      if (!t || t < Date.now() - DAY || t > until) continue;
      if (s.language !== "English" || TV_TYPES_OUT.test(s.type || "") || (s.genres || []).some((g) => TV_GENRES_OUT.test(g))) continue;
      const ch = s.network || s.webChannel || {}, country = (ch.country || {}).code;
      if (country && !["GB", "US", "IE", "CA", "AU"].includes(country)) continue;
      if ((s.weight || 0) < 85) continue;
      if (seen.has(s.id)) continue;
      seen.add(s.id);
      out.push({
        key: "cv" + s.id,
        kind: "tv",
        title: s.name,
        year: (s.premiered || "").slice(0, 4) || null,
        poster: (s.image || {}).medium ? s.image.original || s.image.medium : null,
        backdrop: (s.image || {}).original || null,
        overview: clean(s.summary),
        network: ch.name || "",
        rating: (s.rating || {}).average || null,
        date: e.airstamp || e.airdate,
        when: when(e.airstamp || e.airdate),
        note: e.season === 1 ? "New series" : "Season " + e.season + " returns",
        tmdbId: null,
        tvdbId: (s.externals || {}).thetvdb || null,
        weight: s.weight || 0
      });
    }
    return out.sort((a, b) => Date.parse(a.date) - Date.parse(b.date)).slice(0, 80);
  }
  async function films() {
    const from = isoDay(Date.now() - 3 * DAY), to = isoDay(Date.now() + 120 * DAY), out =  new Map();
    const grab = async (types, label) => {
      for (let page = 1; page <= 3; page++) {
        const r = await tmdb("/discover/movie?region=GB&with_release_type=" + types + "&release_date.gte=" + from + "&release_date.lte=" + to + "&sort_by=popularity.desc&with_original_language=en&include_adult=false&page=" + page);
        for (const m of r.results || []) {
          if ((m.genre_ids || []).some((g) => TMDB_GENRES_OUT.has(g)) || out.has(m.id) || (m.popularity || 0) < 8) continue;
          out.set(m.id, {
            key: "cm" + m.id,
            kind: "movie",
            title: m.title,
            year: (m.release_date || "").slice(0, 4) || null,
            poster: img(m.poster_path, "w500"),
            backdrop: img(m.backdrop_path, "w1280"),
            overview: clean(m.overview),
            network: "",
            rating: m.vote_count > 50 ? m.vote_average : null,
            date: m.release_date,
            when: when(m.release_date),
            note: label,
            tmdbId: m.id,
            tvdbId: null
          });
        }
        if (page >= (r.total_pages || 1)) break;
      }
    };
    await grab("2|3", "In cinemas");
    await grab("4", "Streaming / digital");
    return [...out.values()].sort((a, b) => Date.parse(a.date) - Date.parse(b.date)).slice(0, 80);
  }
  async function anticipated() {
    const [sh, mv] = await Promise.all([trakt("/shows/anticipated?limit=40&extended=full"), trakt("/movies/anticipated?limit=40&extended=full")]);
    const items = [];
    for (const x of sh || []) {
      const s = x.show || {};
      if (!s.ids || !s.ids.tmdb) continue;
      if ((s.genres || []).some((g) => TV_GENRES_OUT.test(g)) || s.language && s.language !== "en") continue;
      items.push({ kind: "tv", t: s, n: x.list_count || 0, date: s.first_aired || null, net: s.network || "" });
    }
    for (const x of mv || []) {
      const m = x.movie || {};
      if (!m.ids || !m.ids.tmdb) continue;
      if ((m.genres || []).some((g) => /anime|animation|family|children/i.test(g)) || m.language && m.language !== "en") continue;
      items.push({ kind: "movie", t: m, n: x.list_count || 0, date: m.released || null, net: "" });
    }
    items.sort((a, b) => b.n - a.n);
    const out = [];
    for (const it of items.slice(0, 60)) {
      const t = it.t;
      let art = {};
      try {
        art = await tmdb((it.kind === "tv" ? "/tv/" : "/movie/") + t.ids.tmdb);
      } catch (_) {
      }
      if (it.kind === "tv" && (art.genres || []).some((g) => TMDB_TV_OUT.has(g.id))) continue;
      if (it.kind === "movie" && (art.genres || []).some((g) => TMDB_GENRES_OUT.has(g.id))) continue;
      out.push({
        key: (it.kind === "tv" ? "ca" : "cm") + t.ids.tmdb,
        kind: it.kind,
        title: t.title,
        year: t.year || null,
        poster: img(art.poster_path, "w500"),
        backdrop: img(art.backdrop_path, "w1280"),
        overview: clean(t.overview || art.overview),
        network: it.net,
        rating: null,
        date: it.date,
        when: when(it.date),
        note: (it.kind === "tv" ? "TV" : "Film") + " · on " + it.n.toLocaleString("en-GB") + " watchlists",
        tmdbId: t.ids.tmdb,
        tvdbId: (t.ids || {}).tvdb || null
      });
    }
    return out;
  }
  async function anticipatedTmdb() {
    const today = isoDay(Date.now()), later = isoDay(Date.now() + 120 * DAY), out = [];
    const tvGenresOut = [...TMDB_TV_OUT].join("|"), filmGenresOut = [...TMDB_GENRES_OUT].join("|");
    for (let page = 1; page <= 2; page++) {
      const [tvr, mvr] = await Promise.all([
        tmdb("/discover/tv?first_air_date.gte=" + today + "&sort_by=popularity.desc&with_original_language=en&without_genres=" + tvGenresOut + "&page=" + page),
        tmdb("/discover/movie?primary_release_date.gte=" + later + "&sort_by=popularity.desc&with_original_language=en&without_genres=" + filmGenresOut + "&include_adult=false&page=" + page)
      ]);
      for (const t of tvr.results || []) if (t.poster_path) out.push({
        key: "ca" + t.id,
        kind: "tv",
        title: t.name,
        year: (t.first_air_date || "").slice(0, 4) || null,
        poster: img(t.poster_path, "w500"),
        backdrop: img(t.backdrop_path, "w1280"),
        overview: clean(t.overview),
        network: "",
        rating: null,
        date: t.first_air_date || null,
        when: when(t.first_air_date),
        note: "New series",
        tmdbId: t.id,
        tvdbId: null,
        pop: t.popularity || 0
      });
      for (const m of mvr.results || []) if (m.poster_path) out.push({
        key: "cm" + m.id,
        kind: "movie",
        title: m.title,
        year: (m.release_date || "").slice(0, 4) || null,
        poster: img(m.poster_path, "w500"),
        backdrop: img(m.backdrop_path, "w1280"),
        overview: clean(m.overview),
        network: "",
        rating: null,
        date: m.release_date || null,
        when: when(m.release_date),
        note: "Film",
        tmdbId: m.id,
        tvdbId: null,
        pop: m.popularity || 0
      });
    }
    const top = out.sort((a, b) => b.pop - a.pop).slice(0, 60);
    for (const c of top) if (c.kind === "tv") {
      try {
        const x = await tmdb("/tv/" + c.tmdbId + "/external_ids");
        c.tvdbId = x.tvdb_id || null;
      } catch (_) {
      }
    }
    return top;
  }
  async function anticipatedAny() {
    if (traktId) {
      try {
        const r = await anticipated();
        if (r.length) return r;
      } catch (e) {
        log("coming", "trakt: " + e.message + " - using TMDB");
      }
    }
    return anticipatedTmdb();
  }
  const SECTIONS = { mine, tv, films, anticipated: anticipatedAny };
  let owned = null, ownedAt = 0;
  async function ownedSets() {
    if (owned && Date.now() - ownedAt < 6e4) return owned;
    const [ms, ss] = await Promise.all([find.R.get("/movie").catch(() => null), find.S.get("/series").catch(() => null)]);
    const m =  new Map(), t =  new Map();
    for (const x of ms || []) m.set(x.tmdbId, x.hasFile ? "have" : "wanted");
    for (const x of ss || []) t.set(x.tvdbId, ((x.statistics || {}).episodeFileCount || 0) > 0 ? "have" : "wanted");
    if (ms || ss) {
      owned = { m, t };
      ownedAt = Date.now();
    }
    return owned || { m, t };
  }
  async function mark(items) {
    const o = await ownedSets();
    return items.map((x) => ({ ...x, owned: (x.kind === "movie" ? o.m.get(x.tmdbId) : o.t.get(x.tvdbId)) || null }));
  }
  async function get(section) {
    const fn = SECTIONS[section];
    if (!fn) return { ok: false, error: "unknown section" };
    const c = cache[section];
    if (c && Date.now() - c.at < 12 * 36e5) return { ok: true, section, items: await mark(c.items.map((x) => ({ ...x, when: when(x.date) }))), at: c.at };
    try {
      const items = (await fn()).filter((x) => x.poster);
      cache[section] = { at: Date.now(), items };
      log("coming", section + ": " + items.length);
      return { ok: true, section, items: await mark(items), at: Date.now() };
    } catch (e) {
      log("coming", section + " failed: " + e.message);
      return c ? { ok: true, section, items: c.items, at: c.at, stale: true } : { ok: false, error: e.message, items: [] };
    }
  }
  async function trailer(kind, tmdbId, tvdbId) {
    try {
      if (!tmdbId && tvdbId) {
        const f = await tmdb("/find/" + tvdbId + "?external_source=tvdb_id");
        const r0 = (f.tv_results || [])[0];
        tmdbId = r0 && r0.id;
      }
      if (!tmdbId) return { ok: false };
      const r = await tmdb((kind === "tv" ? "/tv/" : "/movie/") + tmdbId + "/videos");
      const v = (r.results || []).filter((x) => x.site === "YouTube" && /Trailer|Teaser/.test(x.type)).sort((a, b) => b.official - a.official || Date.parse(b.published_at) - Date.parse(a.published_at))[0];
      return v ? { ok: true, youtube: v.key, name: v.name } : { ok: false };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }
  if (tmdbKey) setTimeout(() => Object.keys(SECTIONS).forEach((s) => get(s).catch(() => {
  })), 3e4);
  return { get, trailer };
};
