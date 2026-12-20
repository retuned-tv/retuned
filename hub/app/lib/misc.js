"use strict";
const { getJson, every, londonYmd, log } = require("./util");
const DIRS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
const compass = (deg) => typeof deg === "number" ? DIRS[Math.round(deg / 45) % 8] : null;
const mph = (ms) => typeof ms === "number" ? Math.round(ms * 2.237) : null;
module.exports = function createMisc(cfg) {
  let weather = null, status = { overall: "unknown", items: [] };
  const wk = require("./weatherkit")({ ...cfg.weatherkit || {}, lat: cfg.lat, lon: cfg.lon, town: cfg.town });
  let owmAt = 0;
  async function refreshWeather() {
    if (wk.configured()) {
      try {
        weather = await wk.fetchNow();
        return;
      } catch (e) {
        log("weather", "WeatherKit failed, using OWM: " + e.message);
      }
    }
    if (Date.now() - owmAt < 14 * 6e4 && weather) return;
    owmAt = Date.now();
    await refreshOwm();
  }
  async function refreshOwm() {
    if (!cfg.owmKey) return;
    const base = "https://api.openweathermap.org/data/2.5/", qs = "?lat=" + cfg.lat + "&lon=" + cfg.lon + "&units=metric&appid=" + cfg.owmKey;
    const [cur, fc] = await Promise.all([getJson(base + "weather" + qs), getJson(base + "forecast" + qs)]);
    const w = (cur.weather || [])[0] || {};
    const list = fc.list || [];
    const byDay =  new Map();
    for (const e of list) {
      const d = londonYmd(new Date(e.dt * 1e3));
      const x = byDay.get(d) || { date: d, highC: -99, lowC: 99, rainPct: 0, icons: {} };
      x.highC = Math.max(x.highC, Math.round(e.main.temp_max));
      x.lowC = Math.min(x.lowC, Math.round(e.main.temp_min));
      x.rainPct = Math.max(x.rainPct, typeof e.pop === "number" ? Math.round(e.pop * 100) : 0);
      const ic = ((e.weather || [])[0] || {}).icon;
      const hr = +new Intl.DateTimeFormat("en-GB", { timeZone: process.env.TZ || "UTC", hour: "2-digit", hour12: false }).format(new Date(e.dt * 1e3));
      if (ic && hr >= 9 && hr <= 18) x.icons[ic] = (x.icons[ic] || 0) + 1;
      x.summary = x.summary || ((e.weather || [])[0] || {}).description;
      byDay.set(d, x);
    }
    const daily = [...byDay.values()].slice(0, 5).map((x) => ({
      date: x.date,
      highC: x.highC,
      lowC: x.lowC,
      rainPct: x.rainPct,
      icon: Object.entries(x.icons).sort((a, b) => b[1] - a[1])[0]?.[0] || null,
      summary: x.summary || ""
    }));
    const today = daily[0] || null;
    weather = {
      source: "OpenWeatherMap",
      place: cfg.town,
      tempC: Math.round(cur.main.temp),
      feelsLikeC: Math.round(cur.main.feels_like),
      summary: w.description || w.main || "",
      icon: w.icon || null,
      code: w.id ?? null,
      humidity: cur.main.humidity ?? null,
      windMph: mph(cur.wind && cur.wind.speed),
      gustMph: mph(cur.wind && cur.wind.gust),
      windDir: compass(cur.wind && cur.wind.deg),
      highC: today ? Math.max(today.highC, Math.round(cur.main.temp)) : null,
      lowC: today ? Math.min(today.lowC, Math.round(cur.main.temp)) : null,
      rainNextPct: list[0] && typeof list[0].pop === "number" ? Math.round(list[0].pop * 100) : null,
      sunrise: cur.sys ? new Date(cur.sys.sunrise * 1e3).toISOString() : null,
      sunset: cur.sys ? new Date(cur.sys.sunset * 1e3).toISOString() : null,
      forecast: list.slice(0, 8).map((e) => ({
        time: new Date(e.dt * 1e3).toISOString(),
        tempC: Math.round(e.main.temp),
        icon: ((e.weather || [])[0] || {}).icon || null,
        summary: ((e.weather || [])[0] || {}).description || "",
        rainPct: typeof e.pop === "number" ? Math.round(e.pop * 100) : null,
        windMph: mph(e.wind && e.wind.speed)
      })),
      daily,
      updatedAt: ( new Date()).toISOString()
    };
  }
  async function refreshStatus() {
    const base = cfg.kumaUrl.replace(/\/+$/, ""), slug = cfg.kumaSlug;
    const [page, hb] = await Promise.all([getJson(base + "/api/status-page/" + slug), getJson(base + "/api/status-page/heartbeat/" + slug)]);
    const items = [];
    const STALE_MS = 30 * 6e4;
    for (const g of page.publicGroupList || []) for (const m of g.monitorList || []) {
      const beats = (hb.heartbeatList || {})[m.id] || [], last = beats[beats.length - 1];
      const lastAt = last ? Date.parse(last.time.replace(" ", "T") + "Z") : null;
      let s = !last ? "unknown" : last.status === 1 ? "up" : last.status === 0 ? "down" : last.status === 3 ? "maintenance" : "pending";
      if (lastAt && Date.now() - lastAt > STALE_MS) s = "stale";
      items.push({ name: m.name, status: s, group: g.name, lastBeat: lastAt ? new Date(lastAt).toISOString() : null });
    }
    const down = items.filter((i) => i.status === "down");
    const critical = down.some((i) => cfg.criticalMonitors.some((c) => i.name.toLowerCase().startsWith(c.toLowerCase())));
    status = {
      overall: critical ? "red" : down.length || items.some((i) => i.status === "pending") ? "amber" : "green",
      items,
      down: down.map((d) => d.name),
      stale: items.filter((i) => i.status === "stale").map((i) => i.name),
      up: items.filter((i) => i.status === "up").length,
      total: items.length,
      updatedAt: ( new Date()).toISOString()
    };
  }
  every("weather", 5 * 6e4, refreshWeather);
  every("status", 6e4, refreshStatus);
  return { weather: () => weather, status: () => cfg.kumaUrl ? status : null };
};
