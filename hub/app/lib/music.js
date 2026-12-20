"use strict";
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const https = require("https");
const { log } = require("./util");
module.exports = function music({ dataDir, teamId, keyId, keyB64, storefront }) {
  const enabled = !!(teamId && keyId && keyB64);
  let key = null;
  if (enabled) {
    try {
      key = crypto.createPrivateKey(Buffer.from(keyB64, "base64").toString("utf8"));
    } catch (e) {
      log("music", "bad MUSICKIT_PRIVATE_KEY_B64: " + e.message);
    }
  }
  const b64u = (b) => Buffer.from(b).toString("base64url");
  let cached = null;
  function devToken() {
    if (!key) return null;
    const now = Math.floor(Date.now() / 1e3);
    if (cached && cached.exp - now > 30 * 86400) return cached.token;
    const exp = now + 150 * 86400;
    const head = b64u(JSON.stringify({ alg: "ES256", kid: keyId, typ: "JWT" }));
    const body = b64u(JSON.stringify({ iss: teamId, iat: now, exp }));
    const sig = crypto.sign("sha256", Buffer.from(head + "." + body), { key, dsaEncoding: "ieee-p1363" });
    cached = { token: head + "." + body + "." + b64u(sig), exp };
    return cached.token;
  }
  const userFile = path.join(dataDir, "music-user.json");
  function userToken() {
    try {
      return JSON.parse(fs.readFileSync(userFile, "utf8")).token || null;
    } catch {
      return null;
    }
  }
  function setUserToken(token) {
    if (!token || typeof token !== "string" || token.length < 20) return false;
    fs.writeFileSync(userFile, JSON.stringify({ token, savedAt: ( new Date()).toISOString() }), { mode: 384 });
    log("music", "Music-User-Token saved");
    return true;
  }
  function clearUserToken() {
    try {
      fs.unlinkSync(userFile);
    } catch {
    }
  }
  function api(p, withUser) {
    return new Promise((resolve) => {
      const t = devToken();
      if (!t) return resolve({ status: 503, body: { error: "musickit not configured" } });
      const headers = { Authorization: "Bearer " + t };
      if (withUser) {
        const u = userToken();
        if (!u) return resolve({ status: 401, body: { error: "no user token" } });
        headers["Music-User-Token"] = u;
      }
      const r = https.get({ host: "api.music.apple.com", path: p, headers, timeout: 15e3 }, (res) => {
        let d = "";
        res.on("data", (c) => d += c);
        res.on("end", () => {
          let body;
          try {
            body = JSON.parse(d || "{}");
          } catch {
            body = { raw: d.slice(0, 200) };
          }
          resolve({ status: res.statusCode, body });
        });
      });
      r.on("timeout", () => r.destroy(new Error("timeout")));
      r.on("error", (e) => resolve({ status: 502, body: { error: e.message } }));
    });
  }
  async function playlists() {
    const r = await api("/v1/me/library/playlists?limit=100", true);
    if (r.status !== 200) return { ok: false, status: r.status, error: r.body.errors && r.body.errors[0] && r.body.errors[0].title || r.body.error };
    return { ok: true, playlists: (r.body.data || []).map((p) => ({
      id: p.id,
      name: p.attributes && p.attributes.name,
      art: p.attributes && p.attributes.artwork && p.attributes.artwork.url,
      canEdit: p.attributes && p.attributes.canEdit
    })) };
  }
  const norm = (x) => String(x || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  const mosaics = {};
  async function mosaic(id) {
    const c = mosaics[id];
    if (c && Date.now() - c.at < 24 * 36e5) return c.urls;
    const r = await api("/v1/me/library/playlists/" + encodeURIComponent(id) + "/tracks?limit=40", true);
    const urls = [];
    for (const t of r.body && r.body.data || []) {
      const u = t.attributes && t.attributes.artwork && t.attributes.artwork.url;
      if (u && !urls.includes(u)) urls.push(u);
      if (urls.length >= 4) break;
    }
    const out = urls.map((u) => u.replace("{w}", 300).replace("{h}", 300));
    mosaics[id] = { at: Date.now(), urls: out };
    return out;
  }
  const rowFile = path.join(dataDir, "music-row.json");
  let rowCache = { at: 0, sig: null, pinned: [], library: [] }, rowBusy = false;
  try {
    const d = JSON.parse(fs.readFileSync(rowFile, "utf8"));
    rowCache = { at: 0, sig: d.sig, pinned: d.pinned || [], library: d.library || [] };
  } catch {
  }
  async function refreshRow(pins, max) {
    if (rowBusy) return;
    rowBusy = true;
    try {
      const r = await playlists();
      if (r.ok) {
        const lib = [];
        for (const p of r.playlists) {
          const item = { id: p.id, name: (p.name || "Playlist").trim(), artUrl: p.art ? p.art.replace("{w}", 600).replace("{h}", 600) : null, mosaic: null };
          if (!item.artUrl) {
            try {
              item.mosaic = await mosaic(p.id);
            } catch (e) {
              item.mosaic = [];
            }
          }
          lib.push(item);
        }
        let pinned = lib.slice(0, max || 20);
        if (pins && pins.length) {
          pinned = pins.map((w) => {
            const n = norm(w);
            return lib.find((p) => p.id === w || norm(p.name) === n) || lib.find((p) => norm(p.name).startsWith(n)) || null;
          }).filter(Boolean);
        }
        rowCache = { at: Date.now(), sig: rowCache.sig, pinned, library: lib };
        try {
          fs.writeFileSync(rowFile, JSON.stringify({ sig: rowCache.sig, pinned, library: lib }));
        } catch {
        }
      }
    } catch (e) {
      log("music", "row refresh: " + e.message);
    }
    rowBusy = false;
  }
  function row(cfg) {
    if (!key || !userToken()) return { signedIn: !!userToken(), playlists: [], library: [] };
    const pins = cfg && cfg.playlists || [];
    const sig = JSON.stringify(pins) + "|" + (cfg && cfg.max);
    if (rowCache.sig !== sig) {
      const lib = rowCache.library;
      if (lib.length && pins.length) rowCache.pinned = pins.map((w) => {
        const n = norm(w);
        return lib.find((p) => p.id === w || norm(p.name) === n) || lib.find((p) => norm(p.name).startsWith(n)) || null;
      }).filter(Boolean);
      else if (lib.length) rowCache.pinned = lib.slice(0, cfg && cfg.max || 20);
    }
    if (Date.now() - rowCache.at > 10 * 6e4 || rowCache.sig !== sig) {
      rowCache.sig = sig;
      rowCache.at = Date.now();
      refreshRow(pins, cfg && cfg.max);
    }
    return { signedIn: true, playlists: rowCache.pinned, library: rowCache.library };
  }
  return {
    enabled: () => !!key,
    devToken,
    userToken,
    setUserToken,
    clearUserToken,
    api,
    playlists,
    row,
    status: () => ({ configured: !!key, signedIn: !!userToken(), storefront: storefront || "gb" })
  };
};
