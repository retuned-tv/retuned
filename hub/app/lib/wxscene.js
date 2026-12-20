"use strict";
const LONDON = process.env.TZ || "UTC";
function londonMD(d) {
  const p = new Intl.DateTimeFormat("en-GB", { timeZone: LONDON, month: "numeric", day: "numeric" }).formatToParts(d);
  return { m: +p.find((x) => x.type === "month").value, d: +p.find((x) => x.type === "day").value };
}
function condition(code) {
  if (code == null) return "overcast";
  if (code >= 200 && code < 300) return "storm";
  if (code >= 300 && code < 400) return "light-rain";
  if (code === 500 || code === 511 || code === 520) return "light-rain";
  if (code >= 501 && code < 600) return "heavy-rain";
  if (code >= 600 && code < 700) return "snow";
  if (code >= 700 && code < 800) return "fog";
  if (code === 800 || code === 801 || code === 802) return "clear";
  return "overcast";
}
function slot(now, sunrise, sunset) {
  if (!sunrise || !sunset) {
    const h = +new Intl.DateTimeFormat("en-GB", { timeZone: LONDON, hour: "2-digit", hour12: false }).format(now);
    return h >= 7 && h < 17 ? "day" : "night";
  }
  const t = now.getTime(), sr = Date.parse(sunrise), ss = Date.parse(sunset), M = 6e4;
  const day = 864e5, srN = sr + Math.round((t - sr) / day) * day, ssN = ss + Math.round((t - ss) / day) * day;
  if (t >= srN - 30 * M && t < srN + 60 * M) return "dawn";
  if (t >= ssN - 60 * M && t < ssN + 30 * M) return "dusk";
  return t > srN && t < ssN ? "day" : "night";
}
function pick(w, available, now =  new Date()) {
  const have = new Set(available);
  const cond = condition(w && w.code);
  const s = slot(now, w && w.sunrise, w && w.sunset);
  const dark = s === "night" || s === "dusk";
  const { m, d } = londonMD(now);
  const tries = [];
  if (m === 12 && d >= 19 && d <= 26) tries.push([dark ? "night-christmas" : "day-christmas", "Christmas"]);
  if (m === 10 && d === 31 && dark) tries.push(["night-halloween", "Halloween"]);
  if (m === 11 && d === 5 && dark) tries.push(["night-bonfire", "Bonfire Night"]);
  if (m === 2 && d === 14 && dark) tries.push(["night-valentines", "Valentine's"]);
  const frost = cond === "clear" && w && w.tempC != null && w.tempC <= 0;
  if (s === "dawn" && cond === "clear") tries.push(["dawn-clear", "dawn, clear"]);
  if (s === "dusk" && cond === "clear") tries.push(["dusk-clear", "dusk, clear"]);
  if (s === "dusk" && (cond === "overcast" || cond === "fog")) tries.push(["dusk-overcast", "dusk, " + cond]);
  const base = dark ? "night" : "day";
  if (!dark && frost) tries.push(["day-frost", "clear and freezing"]);
  tries.push([base + "-" + cond, s + ", " + cond]);
  const near = { storm: ["heavy-rain"], "heavy-rain": ["light-rain"], "light-rain": ["overcast"], snow: ["overcast"], fog: ["overcast"], clear: ["overcast"], overcast: ["clear"] };
  for (const c of near[cond] || []) tries.push([base + "-" + c, s + ", " + cond + " (nearest: " + c + ")"]);
  tries.push([base + "-overcast", "fallback"], ["day-overcast", "fallback"]);
  for (const [loop, reason] of tries) if (have.has(loop)) return { loop, reason, slot: s, condition: cond };
  return { loop: available[0] || null, reason: "no matching loop", slot: s, condition: cond };
}
module.exports = { pick, condition, slot };
