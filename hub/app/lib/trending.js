"use strict";
const fs = require("fs");
const path = require("path");
const { log } = require("./util");
const PROVIDERS = {
  nfx: { label: "Netflix", package: "com.netflix.ninja", appId: "netflix" },
  amp: { label: "Prime Video", package: "com.amazon.amazonvideo.livingroom", appId: "prime" },
  dnp: { label: "Disney+", package: "com.disney.disneyplus", appId: "disney" },
  atp: { label: "Apple TV+", package: "com.apple.atve.androidtv.appletv", appId: "appletv" },
  mxx: { label: "HBO Max", package: "com.wbd.stream", appId: "hbomax" },
  pmp: { label: "Paramount+", package: "com.cbs.ca", appId: "paramount" }
};
const appLink = (u) => {
  const m = /hbomax\.com\/(?:[a-z]{2}\/[a-z]{2}\/)?(show|movie)\/([0-9a-f-]{36})/.exec(u || "");
  return m ? "https://play.hbomax.com/" + m[1] + "/" + m[2] : u;
};
const TTL = 6 * 36e5, PER = 15;
const Q = `query T($country: Country!, $first: Int!, $filter: TitleFilter, $language: Language!, $platform: Platform!) {
  popularTitles(country: $country, first: $first, filter: $filter, sortBy: POPULAR) {
    edges { node { id objectType content(country: $country, language: $language) { title originalReleaseYear posterUrl
      backdrops { backdropUrl } shortDescription ageCertification runtime genres { shortName } }
      offers(country: $country, platform: $platform) { monetizationType package { shortName } standardWebURL } } } } }`;
const GENRE = {
  act: "Action",
  ani: "Animation",
  cmy: "Comedy",
  crm: "Crime",
  doc: "Documentary",
  drm: "Drama",
  eur: "European",
  fml: "Family",
  fnt: "Fantasy",
  hst: "History",
  hrr: "Horror",
  msc: "Music",
  rma: "Romance",
  scf: "Sci-Fi",
  spt: "Sport",
  trl: "Thriller",
  war: "War",
  wsn: "Western",
  rly: "Reality"
};
const img = (tpl, profile) => tpl ? "https://images.justwatch.com" + tpl.replace("{profile}", profile).replace("{format}", "jpg") : null;
module.exports = function createTrending({ dataDir, enabled = false }) {
  const file = path.join(dataDir, "trending.json");
  let cache = {};
  try {
    cache = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (_) {
  }
  async function fetchProvider(pk) {
    const body = { operationName: "T", query: Q, variables: { country: "GB", first: PER + 5, language: "en", platform: "WEB", filter: { packages: [pk] } } };
    const r = await fetch("https://apis.justwatch.com/graphql", {
      method: "POST",
      signal: AbortSignal.timeout(15e3),
      headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0 ([re]tuned hub)" },
      body: JSON.stringify(body)
    });
    const j = await r.json();
    if (j.errors) throw new Error(j.errors[0] && j.errors[0].message);
    const items = [];
    for (const e of j.data && j.data.popularTitles && j.data.popularTitles.edges || []) {
      const n = e.node, c = n.content || {};
      const off = (n.offers || []).find((o) => o.package && o.package.shortName === pk && o.standardWebURL && /FLATRATE|FREE|ADS/.test(o.monetizationType)) || (n.offers || []).find((o) => o.package && o.package.shortName === pk && o.standardWebURL);
      if (!off || items.some((x) => x.id === n.id)) continue;
      items.push({
        id: n.id,
        type: n.objectType === "SHOW" ? "show" : "movie",
        title: c.title || "",
        year: c.originalReleaseYear || null,
        desc: c.shortDescription || "",
        rating: c.ageCertification || null,
        runtime: c.runtime || null,
        genres: (c.genres || []).map((g) => GENRE[g.shortName] || g.shortName).slice(0, 3),
        poster: img(c.posterUrl, "s332"),
        backdrop: img(c.backdrops && c.backdrops[0] && c.backdrops[0].backdropUrl, "s1440"),
        link: appLink(off.standardWebURL),
        provider: pk
      });
      if (items.length >= PER) break;
    }
    return items;
  }
  async function refresh(pk) {
    try {
      const items = await fetchProvider(pk);
      if (items.length) {
        cache[pk] = { at: Date.now(), items };
        fs.writeFileSync(file, JSON.stringify(cache));
        log("trending", pk + ": " + items.length + " titles");
      }
    } catch (e) {
      log("trending", pk + " failed: " + e.message);
    }
  }
  async function rows(list) {
    const want = (list || Object.keys(PROVIDERS)).filter((p) => PROVIDERS[p]);
    await Promise.all(want.filter((p) => !cache[p]).map(refresh));
    want.filter((p) => cache[p] && Date.now() - cache[p].at > TTL).forEach((p) => refresh(p));
    return {
      rows: want.filter((p) => cache[p] && cache[p].items.length).map((p) => ({ provider: p, ...PROVIDERS[p], items: cache[p].items })),
      updatedAt: Math.min(...want.map((p) => cache[p] ? cache[p].at : Date.now()))
    };
  }
  if (enabled) {
    setTimeout(() => Object.keys(PROVIDERS).forEach(refresh), 2e4);
    setInterval(() => Object.keys(PROVIDERS).forEach(refresh), TTL);
  }
  return { rows, PROVIDERS };
};
