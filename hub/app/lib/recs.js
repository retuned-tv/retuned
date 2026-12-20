"use strict";
const fs = require("fs");
const path = require("path");
const { log, getJson, request } = require("./util");
const TMDB = "https://api.themoviedb.org/3";
const PER_ROW = 12, SHORTLIST = 30;
const cap = (s) => String(s || "").replace(/^./, (x) => x.toUpperCase());
function ageFactor(type, year, cfg) {
  const y = +year || 0, now = ( new Date()).getFullYear();
  if (type === "movie") {
    if (y && y < (cfg.filmMinYear || 2e3)) return 0;
    const a2 = now - y;
    return !y ? 0.5 : a2 <= 3 ? 1.5 : a2 <= 7 ? 1.2 : a2 <= 12 ? 0.7 : 0.3;
  }
  const a = now - y;
  return !y ? 0.8 : a <= 5 ? 1.25 : a <= 12 ? 1 : a <= 20 ? 0.75 : 0.5;
}
const NO_GENRES =  new Set([16, 10751, 10762, 10763, 10764, 10766, 10767]);
module.exports = function createRecs({ dataDir, plex, plexUrl, tmdbKey, anthropicKey, conf, channelWatch }) {
  const file = path.join(dataDir, "recs.json");
  let state = {};
  try {
    state = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
  }
  const running =  new Set();
  const fbFile = path.join(dataDir, "recs-feedback.json");
  let fb = {};
  try {
    fb = JSON.parse(fs.readFileSync(fbFile, "utf8"));
  } catch {
  }
  const fbOf = (room) => fb[room] = fb[room] || { seen: [], nope: [] };
  const tm = (p, q = "") => getJson(TMDB + p + (p.includes("?") ? "&" : "?") + "api_key=" + tmdbKey + q, { timeout: 15e3 });
  const tmCache =  new Map();
  async function tmc(p, q = "") {
    const k = p + q;
    if (!tmCache.has(k)) tmCache.set(k, tm(p, q).catch(() => null));
    return tmCache.get(k);
  }
  async function library(tok) {
    const own = { movie:  new Map(), tv:  new Map() };
    const pq = (p) => plexUrl + p + (p.includes("?") ? "&" : "?") + "X-Plex-Token=" + tok;
    const mc = (await getJson(pq("/library/sections"), { timeout: 15e3 })).MediaContainer || {};
    for (const d of mc.Directory || []) {
      if (!/^(movie|show)$/.test(d.type) || /coming soon|new & upcoming/i.test(d.title || "")) continue;
      const r = (await getJson(pq("/library/sections/" + d.key + "/all?includeGuids=1"), { timeout: 9e4 }).catch(() => ({ MediaContainer: {} }))).MediaContainer;
      const k = d.type === "movie" ? "movie" : "tv";
      for (const m of r.Metadata || []) for (const g of m.Guid || []) {
        const t = /^tmdb:\/\/(\d+)/.exec(g.id);
        if (t) own[k].set(+t[1], m);
      }
    }
    return own;
  }
  const started = (m) => (m.viewCount || 0) > 0 || (m.viewOffset || 0) > 0 || (m.viewedLeafCount || 0) > 0;
  async function resolve(seed) {
    const type = seed.type === "movie" ? "movie" : "tv";
    const r = await tmc("/search/" + type, "&query=" + encodeURIComponent(seed.title) + (seed.year ? (type === "movie" ? "&year=" : "&first_air_date_year=") + seed.year : ""));
    const hit = r && (r.results || [])[0];
    return hit ? { id: hit.id, type, title: seed.title, w: +seed.w || 2, src: "seed" } : null;
  }
  async function build(room, force = false) {
    const cfg = (conf("recs.json", {}) || {})[room];
    if (!cfg || !cfg.plexUser) throw new Error("no recs config for " + room);
    if (!tmdbKey) throw new Error("TMDB_API_KEY missing");
    const tok = await plex.serverTokenFor(cfg.plexUser);
    const lib = await library(tok);
    const likes = [], dislikes =  new Set(), now = Date.now() / 1e3;
    for (const s of cfg.seeds || []) {
      const r = await resolve(s);
      if (r) likes.push(r);
    }
    for (const [type, map] of Object.entries(lib)) for (const [id, m] of map) {
      if (type === "tv") {
        const seen = m.viewedLeafCount || 0, all = m.leafCount || 1;
        if (seen >= 3 || seen / all >= 0.5) likes.push({ id, type, title: m.title, w: 2 + (now - (m.lastViewedAt || 0) < 60 * 86400 ? 0.5 : 0), src: "plex" });
      } else if ((m.viewCount || 0) > 0) likes.push({ id, type, title: m.title, w: 2, src: "plex" });
      else if ((m.viewOffset || 0) > 0 && m.duration && m.viewOffset / m.duration < 0.4 && now - (m.lastViewedAt || now) > 3 * 86400) dislikes.add(type + id);
    }
    const cw = channelWatch && channelWatch(room) || {};
    for (const [id, m] of lib.movie || []) {
      const w = cw[String(m.ratingKey)];
      if (w && (w >= 45 * 6e4 || m.duration && w >= 0.6 * m.duration)) likes.push({ id, type: "movie", title: m.title, w: 2, src: "channel" });
    }
    const liked =  new Map();
    for (const l of likes) {
      const k = l.type + l.id;
      if (!liked.has(k) || liked.get(k).w < l.w) liked.set(k, l);
    }
    const f = fbOf(room);
    for (const k of [...f.seen, ...f.nope]) dislikes.add(k);
    const cand =  new Map();
    const add = (type, r, pts, why) => {
      if (!r || !r.id) return;
      const k = type + r.id;
      if (liked.has(k) || dislikes.has(k)) return;
      if ((r.genre_ids || []).some((g) => NO_GENRES.has(g))) return;
      const c = cand.get(k) || { id: r.id, type, score: 0, because: {}, vote: r.vote_average || 0, votes: r.vote_count || 0, overview: r.overview || "" };
      c.score += pts;
      if (why) c.because[why] = (c.because[why] || 0) + pts;
      cand.set(k, c);
    };
    const kwCount = { movie:  new Map(), tv:  new Map() }, kwName =  new Map(), kwBest =  new Map(), likedKw = [];
    for (const l of liked.values()) {
      for (const kind of ["recommendations", "similar"]) {
        const r = await tmc("/" + l.type + "/" + l.id + "/" + kind);
        (r && r.results || []).forEach((x, i) => add(l.type, x, l.w * (kind === "similar" ? 0.6 : 1) * (1 - i / 40), l.title));
      }
      const kw = await tmc("/" + l.type + "/" + l.id + "/keywords");
      likedKw.push({ l, ids: new Set((kw && (kw.keywords || kw.results) || []).map((k) => k.id)) });
      for (const k of kw && (kw.keywords || kw.results) || []) {
        kwName.set(k.id, k.name);
        if (!kwBest.has(k.id) || kwBest.get(k.id).w < l.w) kwBest.set(k.id, l);
        for (const t of ["movie", "tv"]) kwCount[t].set(k.id, (kwCount[t].get(k.id) || 0) + l.w);
      }
    }
    for (const type of ["movie", "tv"]) {
      const top = [...kwCount[type].entries()].filter(([, n]) => n >= 5).sort((a, b) => b[1] - a[1]).slice(0, 8);
      for (const [kid, n] of top) for (const page of [1, 2]) {
        const r = await tmc("/discover/" + type, "&with_keywords=" + kid + "&sort_by=vote_count.desc&vote_count.gte=200&page=" + page);
        (r && r.results || []).forEach((x, i) => add(type, x, Math.min(3, n / 4) * (1 - i / 50), null));
      }
    }
    const NEW_DAYS = (cfg.newDays || 30) * 86400;
    for (const [type, map] of Object.entries(lib)) for (const [id, m] of map) {
      if (!m.addedAt || now - m.addedAt > NEW_DAYS || started(m) || liked.has(type + id) || dislikes.has(type + id)) continue;
      const kw = await tmc("/" + type + "/" + id + "/keywords"), det = await tmc("/" + type + "/" + id);
      if (!det || (det.genres || []).some((g) => NO_GENRES.has(g.id))) continue;
      let fit = 0;
      for (const k of kw && (kw.keywords || kw.results) || []) {
        const n = kwCount[type].get(k.id) || 0;
        if (n >= 5) fit += n;
      }
      if (fit < 8) continue;
      add(type, { id, vote_average: det.vote_average, vote_count: det.vote_count, overview: det.overview, genre_ids: (det.genres || []).map((g) => g.id) }, Math.min(6, fit / 6), null);
      const c = cand.get(type + id);
      if (c) c.fresh = true;
    }
    const rows = { tv: [], movie: [] };
    for (const c of cand.values()) {
      const m = lib[c.type].get(c.id);
      if (!m || started(m)) continue;
      const q = Math.max(0.3, Math.min(1.3, ((c.vote || 6) - 5.5) / 2.5)) * (c.votes < 100 ? 0.7 : 1) * ageFactor(c.type, m.year, cfg);
      if (!q) continue;
      const best = Object.entries(c.because).sort((a, b) => b[1] - a[1])[0];
      rows[c.type].push({ ...c, final: c.score * q * (c.fresh ? 1.4 : 1), m, reason: best ? "Because you liked " + best[0] : "More of what you like" });
    }
    for (const t of ["tv", "movie"]) rows[t].sort((a, b) => b.final - a.final);
    const avoid = new Set((cfg.excludeKeywords || []).map((x) => String(x).toLowerCase()));
    for (const t of ["tv", "movie"]) {
      const keep = [];
      for (const c of rows[t].slice(0, 45)) {
        const kw = await tmc("/" + t + "/" + c.id + "/keywords");
        const ks = kw && (kw.keywords || kw.results) || [];
        if (ks.some((k) => avoid.has(String(k.name).toLowerCase()))) continue;
        let bonus = 0, top = null;
        for (const k of ks) {
          const n = kwCount[t].get(k.id) || 0;
          if (n >= 5) {
            bonus += n / 10;
            if (!top || n > top.n) top = { n, k };
          }
        }
        c.final *= 1 + Math.min(1, bonus / 4);
        if (!Object.keys(c.because).length && top) {
          const ids = new Set(ks.map((k) => k.id));
          let like = null, best = 0;
          for (const x of likedKw) {
            let n = 0;
            for (const i of ids) if (x.ids.has(i)) n++;
            if (n > best || n === best && like && x.l.w > like.w) {
              best = n;
              like = x.l;
            }
          }
          like = like || kwBest.get(top.k.id);
          c.reason = cap(top.k.name) + (like ? ", like " + like.title : "");
        }
        keep.push(c);
      }
      rows[t] = keep.sort((a, b) => b.final - a.final);
    }
    const shortOf = (l) => l.slice(0, SHORTLIST).map((c) => ({
      k: c.type + c.id,
      title: c.m.title,
      year: c.m.year || null,
      overview: (c.overview || c.m.summary || "").slice(0, 300),
      why: c.reason,
      ...c.fresh ? { newInPlex: true } : {}
    }));
    const shortlist = { tv: shortOf(rows.tv), films: shortOf(rows.movie) };
    let edited = false;
    const prev = state[room] && state[room].editor;
    const due = !prev || Date.now() - Date.parse(prev.at) > (cfg.editorDays || 7) * 864e5 || force;
    if (anthropicKey && due) {
      try {
        const picks = await editorPass(cfg, liked, rows);
        state[room] = { ...state[room] || {}, editor: { at: ( new Date()).toISOString(), ...picks } };
        edited = true;
      } catch (e) {
        log("recs", room + " editor pass skipped: " + e.message);
      }
    }
    const ed = state[room] && state[room].editor;
    if (ed) for (const [t, key] of [["tv", "tv"], ["movie", "films"]]) {
      const byKey = new Map(rows[t].map((c) => [c.type + c.id, c])), lead = [];
      for (const p of ed[key] || []) {
        const c = byKey.get(p.k);
        if (c) {
          lead.push({ ...c, reason: p.why || c.reason });
          byKey.delete(p.k);
        }
      }
      rows[t] = [...lead, ...rows[t].filter((c) => byKey.has(c.type + c.id))];
    }
    const out = (list) => list.slice(0, PER_ROW).map((c) => ({ ...plex.card(c.m), reason: c.reason, tmdbKey: c.type + c.id, score: Math.round(c.final * 10) / 10 }));
    state[room] = {
      ...state[room] || {},
      shortlist,
      builtAt: ( new Date()).toISOString(),
      edited,
      likes: [...liked.values()].map((l) => l.title + " (" + l.src + ")"),
      tv: out(rows.tv),
      films: out(rows.movie)
    };
    fs.writeFileSync(file, JSON.stringify(state));
    log("recs", room + ": " + state[room].tv.length + " TV / " + state[room].films.length + " films from " + liked.size + " liked titles, " + cand.size + " candidates" + (edited ? ", edited by the LLM editor" : ""));
    return state[room];
  }
  async function editorPass(cfg, liked, rows) {
    const shortTv = rows.tv.slice(0, SHORTLIST), shortFilm = rows.movie.slice(0, SHORTLIST);
    const line = (c, i) => i + ". " + (c.m.title || "") + " (" + (c.m.year || "") + ") - " + (c.overview || c.m.summary || "").slice(0, 220);
    const prompt = "You are picking TV for " + (cfg.who || "a viewer") + ". " + (cfg.about || "") + "\n\nTitles they loved or finished:\n" + [...liked.values()].map((l) => "- " + l.title + (l.w >= 3 ? " (raved about it)" : "")).join("\n") + "\n\nTV candidates (all available to them, unwatched):\n" + shortTv.map(line).join("\n") + "\n\nFilm candidates:\n" + shortFilm.map(line).join("\n") + "\n\nPick the " + PER_ROW + " TV shows and " + PER_ROW + ' films they would most enjoy, best first. Skip anything that does not fit their taste even if it is popular. For each give a reason of at most 7 words that names one title they loved, e.g. "Because you loved MobLand". Reply with JSON only: {"tv":[{"i":<number>,"why":"..."}],"films":[{"i":<number>,"why":"..."}]}';
    const r = await request("https://api.anthropic.com/v1/messages", {
      method: "POST",
      timeout: 9e4,
      headers: { "x-api-key": anthropicKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: cfg.model || "claude-sonnet-5-5", max_tokens: 2e3, messages: [{ role: "user", content: prompt }] })
    });
    if (r.status !== 200) throw new Error("API " + r.status + " " + r.body.toString("utf8").slice(0, 200));
    const txt = (JSON.parse(r.body.toString("utf8")).content || []).map((b) => b.text || "").join("");
    const j = JSON.parse(txt.slice(txt.indexOf("{"), txt.lastIndexOf("}") + 1));
    const apply = (picks, list) => {
      const seen =  new Set(), out = [];
      for (const p of picks || []) {
        const c = list[+p.i - 1];
        if (c && !seen.has(c)) {
          seen.add(c);
          out.push({ ...c, reason: String(p.why || c.reason).slice(0, 60) });
        }
      }
      return out.length >= 6 ? out : null;
    };
    const tv = apply(j.tv, shortTv), films = apply(j.films, shortFilm);
    if (!tv || !films) throw new Error("unusable picks");
    const keep = (l) => l.map((c) => ({ k: c.type + c.id, title: c.m.title, why: c.reason }));
    return { tv: keep(tv), films: keep(films) };
  }
  async function run(room, force = false) {
    if (running.has(room)) return { ok: false, error: "already running" };
    running.add(room);
    try {
      const r = await build(room, force);
      return { ok: true, tv: r.tv.length, films: r.films.length, edited: r.edited };
    } catch (e) {
      log("recs", room + ": " + e.message);
      return { ok: false, error: e.message };
    } finally {
      running.delete(room);
    }
  }
  function nightly() {
    for (const room of Object.keys(conf("recs.json", {}) || {})) run(room);
  }
  setInterval(() => {
    const d =  new Date();
    if (d.getUTCHours() === 4 && d.getUTCMinutes() === 10) nightly();
  }, 6e4);
  setTimeout(() => {
    for (const room of Object.keys(conf("recs.json", {}) || {})) {
      const s = state[room];
      if (!s || Date.now() - Date.parse(s.builtAt) > 20 * 36e5) run(room);
    }
  }, 9e4);
  function brief(room) {
    const cfg = (conf("recs.json", {}) || {})[room], s0 = state[room];
    if (!cfg || !s0 || !s0.shortlist) return { ok: false, error: "no build yet for " + room };
    return {
      ok: true,
      room,
      who: cfg.who,
      about: cfg.about,
      notes: cfg.editorNotes || "",
      perRow: PER_ROW,
      liked: s0.likes,
      seenOrNotForMe: [...fbOf(room).seen, ...fbOf(room).nope].length,
      lastEdit: s0.editor ? s0.editor.at : null,
      tv: s0.shortlist.tv,
      films: s0.shortlist.films,
      reply: "POST /api/recs/editor?room=" + room + ' {"tv":[{"k":"tv123","why":"..."}],"films":[{"k":"movie456","why":"..."}]} - k from these lists, best first, why <= 7 words naming a title they loved'
    };
  }
  function setEditor(room, body, by = "editor") {
    const s0 = state[room];
    if (!s0 || !s0.shortlist) return { ok: false, error: "no build yet" };
    const ok = (list, picks) => {
      const keys = new Set(list.map((x) => x.k)), seen =  new Set();
      return (Array.isArray(picks) ? picks : []).filter((p) => p && keys.has(p.k) && !seen.has(p.k) && seen.add(p.k)).map((p) => ({ k: p.k, why: String(p.why || "").slice(0, 60) })).slice(0, PER_ROW);
    };
    const tv = ok(s0.shortlist.tv, body && body.tv), films = ok(s0.shortlist.films, body && body.films);
    if (tv.length < 6 || films.length < 6) return { ok: false, error: "need at least 6 valid picks per row (k must come from the brief)", tv: tv.length, films: films.length };
    s0.editor = { at: ( new Date()).toISOString(), by, tv, films };
    fs.writeFileSync(file, JSON.stringify(state));
    log("recs", room + ": editor picks from " + by + " (" + tv.length + " TV / " + films.length + " films)");
    run(room);
    return { ok: true, tv: tv.length, films: films.length };
  }
  function feedback(room, ratingKey, kind) {
    const s0 = state[room];
    if (!s0 || !["seen", "nope"].includes(kind)) return { ok: false };
    const c = [...s0.tv || [], ...s0.films || []].find((x) => x.ratingKey === String(ratingKey));
    if (!c || !c.tmdbKey) return { ok: false, error: "not a current pick" };
    const f = fbOf(room);
    if (!f[kind].includes(c.tmdbKey)) f[kind].push(c.tmdbKey);
    fs.writeFileSync(fbFile, JSON.stringify(fb));
    s0.tv = (s0.tv || []).filter((x) => x !== c);
    s0.films = (s0.films || []).filter((x) => x !== c);
    fs.writeFileSync(file, JSON.stringify(state));
    log("recs", room + ": " + kind + " " + c.title);
    return { ok: true };
  }
  return {
    get: (room) => {
      const s = state[room];
      return s ? { tv: s.tv, films: s.films, builtAt: s.builtAt } : null;
    },
    state: (room) => state[room] || null,
    run,
    feedback,
    brief,
    setEditor
  };
};
