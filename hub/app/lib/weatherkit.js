"use strict";
const crypto = require("crypto");
const https = require("https");
const { log, londonYmd } = require("./util");
const MAP = {
  Clear: ["01", 800],
  MostlyClear: ["01", 800],
  PartlyCloudy: ["02", 801],
  MostlyCloudy: ["04", 803],
  Cloudy: ["04", 804],
  Breezy: ["03", 802],
  Windy: ["03", 802],
  Foggy: ["50", 741],
  Haze: ["50", 721],
  Smoky: ["50", 711],
  BlowingDust: ["50", 761],
  Drizzle: ["09", 300],
  Rain: ["10", 501],
  Showers: ["10", 520],
  ScatteredShowers: ["10", 520],
  SunShowers: ["10", 520],
  HeavyRain: ["09", 502],
  IsolatedThunderstorms: ["11", 210],
  ScatteredThunderstorms: ["11", 211],
  Thunderstorms: ["11", 211],
  StrongStorms: ["11", 212],
  Hail: ["09", 511],
  Sleet: ["13", 611],
  FreezingDrizzle: ["13", 611],
  FreezingRain: ["13", 611],
  WintryMix: ["13", 616],
  Flurries: ["13", 600],
  SnowShowers: ["13", 621],
  Snow: ["13", 601],
  HeavySnow: ["13", 602],
  BlowingSnow: ["13", 602],
  Blizzard: ["13", 602],
  Frigid: ["01", 800],
  Hot: ["01", 800],
  Hurricane: ["11", 212],
  TropicalStorm: ["11", 212]
};
const words = (c) => String(c || "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
const icon = (c, daylight) => (MAP[c] ? MAP[c][0] : "03") + (daylight === false ? "n" : "d");
const code = (c) => MAP[c] ? MAP[c][1] : 803;
const DIRS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
const compass = (deg) => typeof deg === "number" ? DIRS[Math.round(deg / 45) % 8] : null;
const kmhToMph = (k) => typeof k === "number" ? Math.round(k / 1.609) : null;
const pct = (x) => typeof x === "number" ? Math.round(x * 100) : null;
function get(url, token) {
  return new Promise((resolve, reject) => {
    const r = https.get(url, { headers: { Authorization: "Bearer " + token }, timeout: 15e3 }, (res) => {
      let d = "";
      res.on("data", (c) => {
        d += c;
      });
      res.on("end", () => res.statusCode === 200 ? resolve(JSON.parse(d)) : reject(new Error("WeatherKit HTTP " + res.statusCode + " " + d.slice(0, 200))));
    });
    r.on("timeout", () => r.destroy(new Error("WeatherKit timeout")));
    r.on("error", reject);
  });
}
module.exports = function weatherkit({ teamId, keyId, serviceId, keyB64, lat, lon, town, country = "GB", tz = process.env.TZ || "UTC" }) {
  let key = null;
  if (teamId && keyId && serviceId && keyB64) {
    try {
      key = crypto.createPrivateKey(Buffer.from(keyB64, "base64").toString("utf8"));
    } catch (e) {
      log("weather", "bad WEATHERKIT_PRIVATE_KEY_B64: " + e.message);
    }
  }
  const b64u = (b) => Buffer.from(b).toString("base64url");
  let cached = null;
  function token() {
    const now = Math.floor(Date.now() / 1e3);
    if (cached && cached.exp - now > 300) return cached.token;
    const exp = now + 3600;
    const head = b64u(JSON.stringify({ alg: "ES256", kid: keyId, id: teamId + "." + serviceId }));
    const body = b64u(JSON.stringify({ iss: teamId, iat: now, exp, sub: serviceId }));
    const sig = crypto.sign("sha256", Buffer.from(head + "." + body), { key, dsaEncoding: "ieee-p1363" });
    cached = { token: head + "." + body + "." + b64u(sig), exp };
    return cached.token;
  }
  function rainCall(nh) {
    const mins = nh && nh.minutes || [];
    if (!mins.length) return { rainSoon: null, rainStops: null };
    const now = Date.now(), wet = (m) => (m.precipitationIntensity || 0) >= 0.1 && (m.precipitationChance || 0) >= 0.5;
    const idx = mins.findIndex((m) => new Date(m.startTime).getTime() >= now - 6e4);
    const rest = idx < 0 ? mins : mins.slice(idx);
    if (!rest.length) return { rainSoon: null, rainStops: null };
    const inMin = (m) => Math.max(0, Math.round((new Date(m.startTime).getTime() - now) / 6e4));
    if (!wet(rest[0])) {
      const first = rest.find(wet);
      if (!first) return { rainSoon: null, rainStops: null };
      const heavy = rest.some((m) => (m.precipitationIntensity || 0) >= 4);
      return { rainSoon: { startsInMin: inMin(first), startsAt: first.startTime, chance: pct(first.precipitationChance), heavy }, rainStops: null };
    }
    const dry = rest.find((m) => !wet(m));
    return { rainSoon: null, rainStops: dry ? { stopsInMin: inMin(dry), stopsAt: dry.startTime } : null };
  }
  async function fetchNow() {
    if (!key) return null;
    const url = `https://weatherkit.apple.com/api/v1/weather/en-GB/${lat}/${lon}?dataSets=currentWeather,forecastNextHour,forecastHourly,forecastDaily,weatherAlerts&countryCode=${country}&timezone=${tz}`;
    const d = await get(url, token());
    const cur = d.currentWeather || {};
    const hours = ((d.forecastHourly || {}).hours || []).filter((x) => new Date(x.forecastStart).getTime() > Date.now() - 36e5);
    const days = (d.forecastDaily || {}).days || [];
    const today = days[0] || null;
    const nextHourSummary = (d.forecastNextHour || {}).summary || [];
    const rc = rainCall(d.forecastNextHour);
    return {
      source: "WeatherKit",
      place: town,
      tempC: Math.round(cur.temperature),
      feelsLikeC: Math.round(cur.temperatureApparent),
      summary: words(cur.conditionCode),
      icon: icon(cur.conditionCode, cur.daylight),
      code: code(cur.conditionCode),
      humidity: pct(cur.humidity),
      windMph: kmhToMph(cur.windSpeed),
      gustMph: kmhToMph(cur.windGust),
      windDir: compass(cur.windDirection),
      uvIndex: cur.uvIndex ?? null,
      pressureMb: typeof cur.pressure === "number" ? Math.round(cur.pressure) : null,
      visibilityKm: typeof cur.visibility === "number" ? Math.round(cur.visibility / 1e3) : null,
      highC: today ? Math.round(today.temperatureMax) : null,
      lowC: today ? Math.round(today.temperatureMin) : null,
      rainNextPct: hours[0] ? pct(hours[0].precipitationChance) : null,
      sunrise: today ? today.sunrise || null : null,
      sunset: today ? today.sunset || null : null,
      forecast: hours.slice(0, 24).map((x) => ({
        time: x.forecastStart,
        tempC: Math.round(x.temperature),
        icon: icon(x.conditionCode, x.daylight),
        summary: words(x.conditionCode),
        rainPct: pct(x.precipitationChance),
        windMph: kmhToMph(x.windSpeed)
      })),
      daily: days.slice(0, 7).map((x) => ({
        date: londonYmd(new Date(new Date(x.forecastStart).getTime() + 6 * 36e5)),
        highC: Math.round(x.temperatureMax),
        lowC: Math.round(x.temperatureMin),
        rainPct: pct(x.precipitationChance) ?? 0,
        icon: icon(x.conditionCode, true),
        summary: words(x.conditionCode)
      })),
      nextHour: nextHourSummary.length ? nextHourSummary.map((s) => ({
        start: s.startTime,
        end: s.endTime || null,
        condition: s.condition,
        chance: pct(s.precipitationChance),
        intensity: s.precipitationIntensity ?? null
      })) : null,
      rainSoon: rc.rainSoon,
      rainStops: rc.rainStops,
      alerts: ((d.weatherAlerts || {}).alerts || []).map((a) => ({
        id: a.id,
        title: a.description,
        severity: a.severity,
        area: a.areaName || null,
        source: a.source || null,
        expires: a.expireTime || null,
        url: a.detailsUrl || null
      })),
      updatedAt: ( new Date()).toISOString()
    };
  }
  return { configured: () => !!key, fetchNow };
};
