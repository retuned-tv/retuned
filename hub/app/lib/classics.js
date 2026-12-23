const fs = require("fs"), path = require("path"), crypto = require("crypto");
const TZ = process.env.TZ || "UTC", MIN = 6e4, H = 36e5, DAY = 864e5;
const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", weekday: "short" });
function parts(ms) {
  const o = {};
  for (const p of fmt.formatToParts(new Date(ms))) o[p.type] = p.value;
  return { y: +o.year, mo: +o.month, d: +o.day, h: +o.hour, mi: +o.minute, s: +o.second, wd: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(o.weekday) };
}
const offsetAt = (ms) => {
  const p = parts(ms);
  return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1e3) * 1e3;
};
function at(ymd, hh, mm = 0) {
  const [y, mo, d] = ymd.split("-").map(Number), g = Date.UTC(y, mo - 1, d, hh, mm);
  let t = g - offsetAt(g);
  t = g - offsetAt(t);
  return t;
}
const ymdOf = (ms) => {
  const p = parts(ms);
  return p.y + "-" + String(p.mo).padStart(2, "0") + "-" + String(p.d).padStart(2, "0");
};
const addDays = (ymd, n) => {
  const [y, mo, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, mo - 1, d + n)).toISOString().slice(0, 10);
};
const wdOf = (ymd) => {
  const [y, mo, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
};
const hm = (s) => s.split(":").map(Number);
const up5 = (t) => Math.ceil(t / (5 * MIN)) * 5 * MIN;
const norm = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/&/g, "and").replace(/[^a-z0-9]+/g, "");
function rng(seed) {
  let a = crypto.createHash("sha1").update(seed).digest().readUInt32LE(0);
  return () => {
    a |= 0;
    a = a + 1831565813 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const BH_FALLBACK = ["2026-12-25", "2026-12-28", "2027-01-01", "2027-03-26", "2027-03-29", "2027-05-03", "2027-05-31", "2027-08-30", "2027-12-27", "2027-12-28"];
module.exports = function createClassics(cfg) {
  const { dataDir, plexUrl, plexToken, plex, config, publicBase = "" } = cfg;
  const URLB = String(plexUrl).replace(/\/+$/, "");
  const daysFile = path.join(dataDir, "classics-days.json"), bhFile = path.join(dataDir, "bank-holidays.json");
  let days = {};
  try {
    days = JSON.parse(fs.readFileSync(daysFile, "utf8"));
  } catch (_) {
  }
  let bh = new Set(BH_FALLBACK);
  try {
    JSON.parse(fs.readFileSync(bhFile, "utf8")).forEach((d) => bh.add(d));
  } catch (_) {
  }
  let lib = null, libAt = 0, libHash = "", films =  new Map(), byRk =  new Map(), unresolved = [], resolving = null;
  const C = () => config() || {};
  const watchFile = path.join(dataDir, "classics-watch.json");
  let watch = {};
  try {
    watch = JSON.parse(fs.readFileSync(watchFile, "utf8"));
  } catch (_) {
  }
  let watchT = null;
  function addWatch(room, rk, ms) {
    if (!room || !/^\d+$/.test(String(rk || "")) || !(ms > 0) || ms > 10 * MIN) return { ok: false };
    const r = watch[room] || (watch[room] = {});
    const w = r[rk] || (r[rk] = { ms: 0, at: null });
    w.ms += ms;
    w.at = ( new Date()).toISOString();
    clearTimeout(watchT);
    watchT = setTimeout(() => {
      try {
        fs.writeFileSync(watchFile, JSON.stringify(watch));
      } catch (_) {
      }
    }, 5e3);
    return { ok: true, ms: w.ms };
  }
  const watched = (room) => Object.fromEntries(Object.entries(watch[room] || {}).map(([k, v]) => [k, v.ms]));
  const save = () => {
    try {
      fs.writeFileSync(daysFile, JSON.stringify(days));
    } catch (e) {
      console.log("[classics] save", e.message);
    }
  };
  async function pj(p) {
    const r = await fetch(URLB + p + (p.includes("?") ? "&" : "?") + "X-Plex-Token=" + plexToken, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(6e4) });
    if (!r.ok) throw new Error(p + " " + r.status);
    return (await r.json()).MediaContainer || {};
  }
  async function refreshBh() {
    try {
      const r = await fetch("https://www.gov.uk/bank-holidays.json", { signal: AbortSignal.timeout(15e3) });
      const l = (await r.json())["england-and-wales"].events.map((e) => e.date);
      l.forEach((d) => bh.add(d));
      fs.writeFileSync(bhFile, JSON.stringify(l));
    } catch (e) {
      console.log("[classics] bank holidays", e.message);
    }
  }
  async function loadLibrary() {
    const secs = ((await pj("/library/sections")).Directory || []).filter((s) => s.type === "movie");
    const all = [];
    for (const s of secs) all.push(...(await pj("/library/sections/" + s.key + "/all?type=1")).Metadata || []);
    const idx =  new Map();
    for (const m of all) {
      let best = null, bs = -1e9;
      for (const md of m.Media || []) {
        const part = (md.Part || [])[0];
        if (!part || !/\/movies\//i.test(part.file || "")) continue;
        const f = part.file || "";
        let sc = 0;
        if (/4k|2160/i.test(md.videoResolution || "")) sc -= 100;
        if (/extended|director'?s|fan ?edit|despecial|unrated|remaster(ed)? by|recut/i.test(f + " " + (md.title || ""))) sc -= 50;
        if (md.videoResolution === "1080") sc += 10;
        else if (md.videoResolution === "720") sc += 5;
        if (sc > bs) {
          bs = sc;
          best = { md, part, sc };
        }
      }
      if (!best) continue;
      const k = norm(m.title) + "|" + m.year;
      const cur = idx.get(k);
      if (!cur || best.sc > cur.sc) idx.set(k, { m, ...best });
    }
    lib = idx;
    libAt = Date.now();
  }
  function lookup(spec) {
    const [t, y] = spec.split("|"), n = norm(t);
    for (const yy of [+y, +y - 1, +y + 1]) {
      const hit = lib.get(n + "|" + yy);
      if (hit) return hit;
    }
    return null;
  }
  function filmOf(hit, tier) {
    const m = hit.m, md = hit.md;
    return {
      rk: String(m.ratingKey),
      title: m.title,
      year: m.year || null,
      tier,
      durMs: +md.duration || +m.duration || 0,
      partKey: hit.part.key,
      container: md.container || "",
      v: md.videoCodec || "",
      a: md.audioCodec || "",
      groups: [...(m.Collection || []).map((c) => "c:" + c.tag), ...(m.Director || []).map((d) => "d:" + d.tag)],
      summary: m.summary || "",
      genres: (m.Genre || []).map((g) => g.tag).slice(0, 2),
      card: plex.card({ ...m, type: "movie" })
    };
  }
  async function resolve(force = false) {
    if (!plexUrl || !plexToken) return;
    const c = C(), hash = crypto.createHash("sha1").update(JSON.stringify([c.films, c.takeovers, c.rules && c.rules.sundayMatinee, c.rules && c.rules.stars, c.holidays && c.holidays.fixedMatinees])).digest("hex");
    if (!force && lib && hash === libHash && Date.now() - libAt < 6 * H) return;
    if (resolving) return resolving;
    resolving = (async () => {
      try {
        if (!lib || Date.now() - libAt > 6 * H || force) await loadLibrary();
        const f =  new Map(), miss = [];
        for (const [tier, list] of Object.entries(c.films || {})) for (const spec of list) {
          if (tier === "Out") continue;
          const hit = lookup(spec);
          if (!hit) {
            miss.push(spec);
            continue;
          }
          const film = filmOf(hit, tier);
          if (film.durMs > 4 * H) {
            miss.push(spec + " (bad duration " + Math.round(film.durMs / MIN) + " min)");
            continue;
          }
          const prev = f.get(film.rk);
          if (prev) {
            if (!prev.tiers.includes(tier)) prev.tiers.push(tier);
            continue;
          }
          film.tiers = [tier];
          if (film.durMs > 20 * MIN) f.set(film.rk, film);
        }
        const extra = [...(c.takeovers || []).flatMap((t) => t.films), ...c.rules && c.rules.sundayMatinee && c.rules.sundayMatinee.rotate || [], ...Object.entries(c.holidays && c.holidays.fixedMatinees || {}).filter(([k]) => k !== "_comment").flatMap(([, v]) => v.films || [v.film])];
        for (const spec of extra) {
          const hit = lookup(spec);
          if (!hit) {
            if (!miss.includes(spec)) miss.push(spec);
            continue;
          }
          if (!f.has(String(hit.m.ratingKey))) f.set(String(hit.m.ratingKey), filmOf(hit, "Takeover"));
        }
        films = f;
        byRk = f;
        unresolved = miss;
        libHash = hash;
        console.log("[classics] resolved", f.size, "films,", miss.length, "not in Plex:", miss.slice(0, 12).join("; "));
      } finally {
        resolving = null;
      }
    })();
    return resolving;
  }
  const spec2film = (spec) => {
    const h = lib && lookup(spec);
    return h ? byRk.get(String(h.m.ratingKey)) || null : null;
  };
  function inChristmas(ymd) {
    const ch = (C().holidays || {}).christmas;
    if (!ch) return -1;
    const md = ymd.slice(5), y = +ymd.slice(0, 4);
    const startY = md >= ch.from ? y : md <= ch.to ? y - 1 : null;
    if (startY === null) return -1;
    const start = startY + "-" + ch.from, n = Math.round((Date.parse(ymd) - Date.parse(start)) / DAY);
    return Date.parse(ymd) <= Date.parse(startY + 1 + "-" + ch.to) || md >= ch.from ? n : -1;
  }
  function bhWeekendNight(ymd) {
    if (!(C().holidays || {}).bankHolidayWeekends) return null;
    const wd = wdOf(ymd);
    if (wd !== 5 && wd !== 6 && wd !== 0) return null;
    const mon = addDays(ymd, wd === 5 ? 3 : wd === 6 ? 2 : 1);
    return bh.has(mon) ? { mon, idx: wd === 5 ? 0 : wd === 6 ? 1 : 2 } : null;
  }
  function takeoverPlan(ymd, rand) {
    const c = C(), hol = c.holidays || {}, tos = c.takeovers || [], md = ymd.slice(5);
    const byId = (id) => tos.find((t) => t.id === id);
    const fixed = (hol.fixed || {})[md];
    if (fixed && byId(fixed)) return { to: byId(fixed), films: byId(fixed).films };
    const bw = bhWeekendNight(ymd), xmas = inChristmas(ymd);
    if (bw && hol.fastFuriousWeekend === "august" && bw.mon.slice(5, 7) === "08") {
      const ff = byId("fast-furious");
      if (ff) {
        const n = ff.nights || [ff.films.length];
        const from = n.slice(0, bw.idx).reduce((a, b) => a + b, 0);
        const sl = ff.films.slice(from, from + (n[bw.idx] || 0));
        if (sl.length) return { to: ff, films: sl, part: bw.idx + 1, parts: n.length };
      }
    }
    const rotNight = bw || xmas >= 0 && (hol.christmas || {}).takeoverEveryOtherNight && xmas % 2 === 0;
    if (!rotNight) return null;
    const pool = tos.filter((t) => t.rotation && (!t.bankHolidayOnly || bw));
    if (!pool.length) return null;
    const last = (id) => {
      let best = -1;
      for (const [d, it] of Object.entries(days)) if (d < ymd && it.some((x) => x.to === id)) best = Math.max(best, Date.parse(d));
      return best;
    };
    const recent =  new Set();
    for (const [d, it] of Object.entries(days)) if (d < ymd && d >= addDays(ymd, -7)) {
      for (const x of it) if (x.rk) recent.add(x.rk);
    }
    for (let k = 1; k <= 7; k++) {
      const d2 = addDays(ymd, k), md2 = d2.slice(5), fx = (hol.fixed || {})[md2], to2 = fx && byId(fx);
      const fm2 = (hol.fixedMatinees || {})[md2];
      for (const s of [...to2 ? to2.films : [], ...fm2 ? (fm2.films || [fm2.film]).filter(Boolean) : []]) {
        const f2 = spec2film(s);
        if (f2) recent.add(f2.rk);
      }
    }
    const clash = (t) => t.films.some((s) => {
      const f = spec2film(s);
      return f && recent.has(f.rk);
    }) ? 1 : 0;
    const ranked = pool.map((t) => ({ t, c: clash(t), l: last(t.id), r: rand() })).sort((a, b) => a.c - b.c || a.l - b.l || a.r - b.r);
    return { to: ranked[0].t, films: ranked[0].t.films };
  }
  function genDay(ymd, carry) {
    const c = C(), R = c.rules || {}, W = R.weights || {}, rand = rng("classics|" + ymd);
    const T = (s, plus = 0) => {
      const [h, m] = hm(s);
      return at(ymd, h + plus, m);
    };
    const dayEnd = T(R.dayStart || "06:00", 24);
    let t = Math.max(carry || 0, T(R.dayStart || "06:00"));
    const out = [], usedRk =  new Set(), usedGroups =  new Set();
    const dayIdx = Math.floor(Date.parse(ymd) / DAY);
    const hist =  new Map();
    for (const [d, it] of Object.entries(days)) if (d < ymd) {
      const di = Math.floor(Date.parse(d) / DAY);
      for (const x of it) if (x.rk && (hist.get(x.rk) || -1) < di) hist.set(x.rk, di);
    }
    const cool = R.cooldownDays || {};
    const reserved =  new Set();
    const H2 = c.holidays || {};
    for (let k = 1; k <= 7; k++) {
      const d2 = addDays(ymd, k), md2 = d2.slice(5), specs = [];
      const fx = (H2.fixed || {})[md2], to2 = fx && (c.takeovers || []).find((x) => x.id === fx);
      if (to2) specs.push(...to2.films);
      const fm2 = (H2.fixedMatinees || {})[md2];
      if (fm2) specs.push(...(fm2.films || [fm2.film]).filter(Boolean));
      if (wdOf(d2) === 0 && R.sundayMatinee) specs.push(R.sundayMatinee.rotate[Math.floor(Math.floor(Date.parse(d2) / DAY) / 7) % R.sundayMatinee.rotate.length]);
      for (const s of specs) {
        const f2 = spec2film(s);
        if (f2) reserved.add(f2.rk);
      }
    }
    const floor = R.noRepeatDays || 0, S = R.stars || null;
    const starRk = new Set(S ? S.films.map(spec2film).filter(Boolean).map((f) => f.rk) : []);
    const place = (f, kind, to, label2) => {
      const s = up5(t), e = s + f.durMs;
      out.push({ rk: f.rk, s, e, k: kind, to: to || null, l: label2 || null });
      usedRk.add(f.rk);
      f.groups.forEach((g) => usedGroups.add(g));
      t = e;
      return e;
    };
    const filler = (until, label2) => {
      const s = up5(t);
      if (until - s >= 5 * MIN) out.push({ rk: null, s, e: until, k: "filler", to: null, l: label2 || null });
      t = Math.max(t, until);
    };
    function pick(weights, maxEnd, relax = 0) {
      const s = up5(t), list = [];
      for (const f of films.values()) {
        const w = Math.max(0, ...(f.tiers || [f.tier]).map((x2) => weights[x2] || 0));
        if (!w) continue;
        if (usedRk.has(f.rk) || maxEnd && s + f.durMs > maxEnd) continue;
        if (relax < 2 && reserved.has(f.rk)) continue;
        if (relax < 2 && f.groups.some((g) => usedGroups.has(g))) continue;
        const last = hist.get(f.rk), since = last === void 0 ? 999 : dayIdx - last, star = starRk.has(f.rk), cd = star ? S.cooldownDays || 2 : cool[f.tier] || 5;
        if (relax < 1 && since < cd) continue;
        if (!star && since < floor) continue;
        list.push({ f, w: w * Math.min(2, since === 999 ? 2 : since / cd) });
      }
      if (!list.length) return relax < 2 ? pick(weights, maxEnd, relax + 1) : null;
      let x = rand() * list.reduce((a, b) => a + b.w, 0);
      for (const it of list) {
        x -= it.w;
        if (x <= 0) return it.f;
      }
      return list[list.length - 1].f;
    }
    const plan = takeoverPlan(ymd, rand);
    let toStart = null, toFilms = [];
    if (plan) {
      toFilms = plan.films.map(spec2film).filter(Boolean);
      if (toFilms.length) {
        const total = toFilms.reduce((a, f) => a + Math.ceil(f.durMs / (5 * MIN)) * 5 * MIN, 0);
        const latest = T(R.takeoverLatestEnd || "02:30", 24);
        toStart = T(plan.to.start || R.takeoverStart || "19:00");
        if (!plan.to.start && toStart + total > latest) toStart = Math.max(T(plan.to.earliestStart || R.takeoverEarliestStart || "12:00"), Math.floor((latest - total) / (30 * MIN)) * 30 * MIN);
      }
    }
    const label = plan && toFilms.length ? plan.to.label + (plan.parts > 1 ? " (part " + plan.part + " of " + plan.parts + ")" : "") : null;
    const fm = (c.holidays && c.holidays.fixedMatinees || {})[ymd.slice(5)] || null;
    const sun = (fm || wdOf(ymd) === 0) && (fm || R.sundayMatinee);
    let swDone = !sun;
    const fmFilms = fm ? (fm.films || [fm.film]).map(spec2film).filter(Boolean) : [];
    const swFilm = sun ? fm ? fmFilms[0] || null : spec2film(R.sundayMatinee.rotate[Math.floor(dayIdx / 7) % R.sundayMatinee.rotate.length]) : null;
    const swMore = () => {
      for (const x of fmFilms.slice(1)) if (!usedRk.has(x.rk)) place(x, "matinee", null, swLabel);
    };
    const swLabel = fm ? fm.label || "Holiday matinee" : "Sunday matinee";
    if (!swFilm) swDone = true;
    const [sh, sm] = sun ? hm(fm && fm.at || R.sundayMatinee && R.sundayMatinee.at || "14:00") : [14, 0];
    const swAt = at(ymd, sh, sm);
    const cap = (x) => (toStart ? Math.min(x || Infinity, toStart) : x) || null;
    let guard = 0;
    while (t < T(R.matineeFrom || "12:00") && guard++ < 20) {
      if (toStart && up5(t) >= toStart) break;
      const f = pick(W.daytime || { C: 3, B: 1 }, cap(!swDone ? swAt + 30 * MIN : null));
      if (!f) break;
      place(f, "day");
    }
    while (up5(t) <= T(R.matineeLastStart || "18:00") && guard++ < 40) {
      if (toStart && up5(t) >= toStart - 5 * MIN) break;
      if (!swDone && up5(t) >= swAt - 45 * MIN && (!toStart || up5(t) + swFilm.durMs <= toStart)) {
        place(swFilm, "matinee", null, swLabel);
        swMore();
        swDone = true;
        continue;
      }
      const f = pick(W.matinee || { Matinee: 3, B: 1 }, cap(!swDone ? swAt + 30 * MIN : null));
      if (!f) {
        if (!swDone && (!toStart || up5(t) + swFilm.durMs <= toStart)) {
          place(swFilm, "matinee", null, swLabel);
          swMore();
          swDone = true;
          continue;
        }
        break;
      }
      place(f, "matinee");
    }
    if (toStart) {
      while (up5(t) < toStart - 5 * MIN && guard++ < 60) {
        const f = pick({ B: 1, C: 2, Matinee: 1 }, toStart);
        if (!f) break;
        place(f, "day");
      }
      if (toStart - up5(t) > 25 * MIN) {
        const f = pick({ B: 1, C: 2, Matinee: 1 }, toStart + 30 * MIN);
        if (f) place(f, "day");
        else toStart = up5(t);
      }
      for (const f of toFilms) place(f, "takeover", plan.to.id, label);
    } else {
      const aEnd = T(R.aLatestEnd || "23:00");
      let star = null;
      if (starRk.size && rand() < (S.primeNightsPerWeek || 3) / 7) {
        const ok = [...starRk].map((rk) => byRk.get(rk)).filter((f) => f && !usedRk.has(f.rk) && (hist.get(f.rk) === void 0 || dayIdx - hist.get(f.rk) >= (S.cooldownDays || 2)));
        if (ok.length) star = ok[Math.floor(rand() * ok.length)];
      }
      if (star) {
        const prime = T(S.primeAt || "21:00");
        while (up5(t) < prime - 30 * MIN && guard++ < 80) {
          const f = pick(W.evening || { A: 4, B: 1 }, prime + 45 * MIN) || pick({ A: 2, B: 2, C: 1, Matinee: 1 }, prime + 45 * MIN);
          if (!f) break;
          place(f, "evening");
        }
        place(star, "evening", null, "Tonight" + String.fromCharCode(39) + "s main feature");
      }
      while (up5(t) < aEnd - 75 * MIN && guard++ < 80) {
        const f = pick(W.evening || { A: 4, B: 1 }, aEnd);
        if (!f) break;
        place(f, "evening");
      }
    }
    while (t < dayEnd && guard++ < 120) {
      const f = pick(W.overnight || { C: 3, B: 1 }, null);
      if (!f) {
        filler(dayEnd);
        break;
      }
      place(f, "night");
    }
    return out;
  }
  async function ensure(ymd) {
    await resolve();
    if (!films.size) return;
    if (days[ymd]) return;
    const have = Object.keys(days).sort();
    let d = have.length ? addDays(have[have.length - 1], 1) : addDays(ymd, -1);
    if (d > ymd) {
      days[ymd] = genDay(ymd, 0);
      save();
      return;
    }
    let changed = false, n = 0;
    while (d <= ymd && n++ < 40) {
      const prev = days[addDays(d, -1)], carry = prev && prev.length ? prev[prev.length - 1].e : 0;
      days[d] = genDay(d, carry);
      changed = true;
      d = addDays(d, 1);
    }
    const cutoff = addDays(ymd, -21);
    for (const k of Object.keys(days)) if (k < cutoff) {
      delete days[k];
      changed = true;
    }
    if (changed) save();
  }
  const dayKey = (ms) => ymdOf(ms - 6 * H);
  async function itemsBetween(from, to) {
    const out = [];
    for (let d = dayKey(from); d <= dayKey(to); d = addDays(d, 1)) {
      await ensure(d);
      for (const x of days[d] || []) if (x.e > from && x.s < to) out.push(x);
    }
    return out;
  }
  async function airing(ms) {
    const l = await itemsBetween(ms - 6 * H, ms + 8 * H);
    const i = l.findIndex((x) => x.s <= ms && x.e > ms);
    return { cur: i >= 0 ? l[i] : null, next: (i >= 0 ? l.slice(i + 1).find((x) => x.rk) : l.find((x) => x.s > ms && x.rk)) || null };
  }
  const chan = () => {
    const ch = C().channel || {};
    return { id: ch.id || "action-classics", name: ch.name || "Action/Classics", number: ch.number || 9 };
  };
  const logoUrl = () => publicBase + "/api/classics/logo.svg";
  function programme(x) {
    const f = x.rk ? byRk.get(x.rk) : null, ch = chan();
    const nextTo = x.k === "filler" && x.l, nf = x.nrk ? byRk.get(x.nrk) : null;
    return {
      channelId: ch.id,
      start: new Date(x.s).toISOString(),
      end: new Date(x.e).toISOString(),
      title: f ? f.title : nextTo ? "Coming up: " + x.l : "Coming up next",
      subtitle: f ? [f.year, x.l || f.genres.join(" / ")].filter(Boolean).join("  ·  ") : "",
      desc: f ? f.summary : nf ? "Next on " + ch.name + ": " + nf.title + (nf.year ? " (" + nf.year + ")" : "") + ". " + nf.summary : "Trailers and what is on later on " + ch.name + ".",
      imageUrl: f ? f.card.backdropUrl || f.card.posterUrl : nf ? nf.card.backdropUrl || nf.card.posterUrl : null,
      pid: null,
      sid: null,
      catchup: null,
      classics: f ? { rk: f.rk, year: f.year, tier: f.tier, takeover: x.l || null, posterUrl: f.card.posterUrl, logoUrl: f.card.clearLogoUrl } : { filler: true, takeover: x.l || null }
    };
  }
  async function guide(from, to) {
    const ch = chan();
    const raw = await itemsBetween(from, to), items = [];
    raw.forEach((x, i) => {
      const p = raw[i - 1];
      if (p && x.s - p.e >= 6e4) items.push({ rk: null, s: p.e, e: x.s, k: "filler", nrk: x.rk, l: x.rk && byRk.get(x.rk) ? byRk.get(x.rk).title : x.l });
      items.push(x);
    });
    return {
      channel: { id: ch.id, name: ch.name, logoUrl: logoUrl(), number: ch.number, live: false, hdhr: null, hd: true, skyInput: null, skyNumber: null, source: "classics", classics: true },
      programmes: items.map(programme)
    };
  }
  const DIRECT_V =  new Set(["h264", "hevc", "av1", "vp9"]), DIRECT_A =  new Set(["aac", "mp3", "ac3", "eac3", "opus", "flac", "vorbis"]), DIRECT_C =  new Set(["mp4", "mkv", "mov", "m4v", "webm"]);
  const directOk = (f) => DIRECT_V.has(f.v) && DIRECT_A.has(f.a) && DIRECT_C.has(f.container);
  async function streamFor(f, offsetMs, token, force) {
    if (!force && directOk(f)) return { kind: "direct", url: URLB + f.partKey + "?X-Plex-Token=" + token, offsetMs };
    const sess = crypto.randomUUID();
    const q = new URLSearchParams({
      path: "/library/metadata/" + f.rk,
      mediaIndex: "0",
      partIndex: "0",
      protocol: "hls",
      fastSeek: "1",
      directPlay: "0",
      directStream: "1",
      directStreamAudio: "0",
      videoQuality: "100",
      videoResolution: "1920x1080",
      maxVideoBitrate: "12000",
      subtitleSize: "100",
      audioBoost: "100",
      location: "lan",
      offset: String(Math.floor(offsetMs / 1e3)),
      session: sess,
      "X-Plex-Session-Identifier": sess,
      "X-Plex-Client-Identifier": "retuned-classics",
      "X-Plex-Product": "Plex Web",
      "X-Plex-Platform": "Chrome",
      "X-Plex-Device": "[re]tuned",
      "X-Plex-Token": token
    });
    try {
      await fetch(URLB + "/video/:/transcode/universal/decision?" + q.toString(), { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(8e3) });
    } catch {
    }
    return { kind: "hls", url: URLB + "/video/:/transcode/universal/start.m3u8?" + q.toString(), offsetMs: 0 };
  }
  async function play({ mode = "live", rk, atMs = 0, force = false, userId }) {
    const now = Date.now();
    const token = userId ? await plex.serverTokenFor(String(userId)) : plexToken;
    const ch = chan();
    const base = { channel: { name: ch.name, number: ch.number, logoUrl: logoUrl() } };
    const pack = async (x2, f, offsetMs, waitMs, nxt) => ({
      ...base,
      mode,
      rk: f.rk,
      title: f.title,
      year: f.year,
      summary: f.summary,
      label: x2 ? x2.l : null,
      start: x2 ? x2.s : null,
      end: x2 ? x2.e : null,
      durationMs: f.durMs,
      waitMs,
      posterUrl: f.card.posterUrl,
      backdropUrl: f.card.backdropUrl,
      logoUrl: f.card.clearLogoUrl,
      webPlayable: f.v === "h264" && ["aac", "mp3"].includes(f.a) && ["mp4", "m4v", "mov"].includes(f.container),
      next: nxt && nxt.rk && byRk.get(nxt.rk) ? { title: byRk.get(nxt.rk).title, start: nxt.s, label: nxt.l || null } : null,
      ...await streamFor(f, offsetMs, token, force)
    });
    if (mode === "start") {
      await resolve();
      const f = byRk.get(String(rk));
      if (!f) return { error: "not on the channel" };
      return await pack(null, f, Math.max(0, +atMs || 0), 0, null);
    }
    let { cur, next } = await airing(now);
    let x = cur, off = cur ? now - cur.s : 0;
    if (!x || !x.rk || off > byRk.get(x.rk).durMs - 9e4) {
      x = next;
      off = 0;
    }
    if (!x) return { error: "nothing scheduled" };
    const after = (await airing(x.s + 1e3)).next;
    const wait = Math.max(0, x.s - now);
    return await pack(x, byRk.get(x.rk), wait ? 0 : off, wait, after);
  }
  function logoSvg() {
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 90"><rect width="240" height="90" rx="14" fill="#14100c"/><text x="120" y="44" font-family="Arial Black,Arial,sans-serif" font-weight="900" font-size="34" fill="#ffb020" text-anchor="middle" letter-spacing="1">ACTION</text><text x="120" y="76" font-family="Arial,sans-serif" font-weight="700" font-size="22" fill="#f4efe6" text-anchor="middle" letter-spacing="6">/CLASSICS</text></svg>';
  }
  refreshBh();
  setInterval(refreshBh, 7 * DAY).unref();
  resolve().catch((e) => console.log("[classics] resolve", e.message));
  return {
    guide,
    play,
    logoSvg,
    resolve,
    addWatch,
    watched,
    status: async () => {
      await resolve();
      const tiers = {};
      for (const f of films.values()) tiers[f.tier] = (tiers[f.tier] || 0) + 1;
      return { films: films.size, tiers, unresolved, days: Object.keys(days).sort() };
    },
    day: async (ymd) => {
      await ensure(ymd);
      return (days[ymd] || []).map((x) => {
        const f = x.rk && byRk.get(x.rk);
        const p = parts(x.s), q = parts(x.e);
        const tt = (o) => String(o.h).padStart(2, "0") + ":" + String(o.mi).padStart(2, "0");
        return tt(p) + "-" + tt(q) + "  " + x.k.padEnd(8) + " " + (f ? f.tier.padEnd(8) + " " + f.title + " (" + f.year + ")" : "-- filler") + (x.l ? "  [" + x.l + "]" : "");
      });
    },
    regenerateFrom: (ymd) => {
      for (const k of Object.keys(days)) if (k >= ymd) delete days[k];
      save();
    }
  };
};
