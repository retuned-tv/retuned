const http = require("http");
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const PORT = parseInt(process.env.PORT || "8888", 10);
const HDHR_URL = (process.env.HDHR_URL || "http://192.168.1.30:5004").replace(/\/+$/, "");
const HLS_ROOT = process.env.HLS_ROOT || "/hls";
const IDLE_MS = parseInt(process.env.IDLE_MS || "30000", 10);
const READY_TIMEOUT_MS = parseInt(process.env.READY_TIMEOUT_MS || "20000", 10);
const VIDEO_BITRATE = process.env.VIDEO_BITRATE || "5M";
const PROBESIZE = process.env.PROBESIZE || "1000000";
const ANALYZE_US = process.env.ANALYZE_US || "1000000";
const HLS_TIME = process.env.HLS_TIME || "1";
const channels = {};
function log() {
  console.log.apply(console, [( new Date()).toISOString()].concat([].slice.call(arguments)));
}
function chDir(id) {
  return path.join(HLS_ROOT, id);
}
function startChannel(id) {
  const dir = chDir(id);
  fs.mkdirSync(dir, { recursive: true });
  for (const f of fs.readdirSync(dir)) {
    try {
      fs.unlinkSync(path.join(dir, f));
    } catch (e) {
    }
  }
  const src = HDHR_URL + "/auto/v" + id;
  const args = [
    "-hide_banner",
    "-loglevel",
    "warning",
    "-probesize",
    PROBESIZE,
    "-analyzeduration",
    ANALYZE_US,
    "-fflags",
    "+genpts",
    "-i",
    src,
    "-map",
    "0:v:0",
    "-map",
    "0:a:0",
    "-vf",
    "yadif",
    "-c:v",
    "h264_nvenc",
    "-preset",
    "p5",
    "-tune",
    "ll",
    "-profile:v",
    "high",
    "-b:v",
    VIDEO_BITRATE,
    "-maxrate",
    "6M",
    "-bufsize",
    "10M",
    "-g",
    "25",
    "-force_key_frames",
    "expr:gte(t,n_forced*" + HLS_TIME + ")",
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-ac",
    "2",
    "-f",
    "hls",
    "-hls_time",
    HLS_TIME,
    "-hls_list_size",
    "10",
    "-hls_flags",
    "delete_segments+append_list+omit_endlist+independent_segments",
    "-hls_segment_type",
    "mpegts",
    "-hls_segment_filename",
    path.join(dir, "seg%d.ts"),
    path.join(dir, "index.m3u8")
  ];
  log("[start]", id, src);
  const proc = spawn("ffmpeg", args);
  proc.stderr.on("data", function(d) {
    const s = d.toString().trim();
    if (s) log("[ffmpeg " + id + "]", s.slice(0, 300));
  });
  proc.on("exit", function(code, sig) {
    log("[exit]", id, "code=" + code, "sig=" + sig);
    if (channels[id] && channels[id].proc === proc) delete channels[id];
  });
  channels[id] = { proc, lastAccess: Date.now(), started: Date.now() };
}
function ensureChannel(id) {
  if (channels[id]) {
    channels[id].lastAccess = Date.now();
    return;
  }
  startChannel(id);
}
function waitForPlaylist(id) {
  const file = path.join(chDir(id), "index.m3u8");
  return new Promise(function(resolve, reject) {
    const t0 = Date.now();
    (function poll() {
      fs.stat(file, function(err, st) {
        if (!err && st.size > 0) return resolve(file);
        if (Date.now() - t0 > READY_TIMEOUT_MS) return reject(new Error("playlist timeout"));
        setTimeout(poll, 250);
      });
    })();
  });
}
setInterval(function() {
  const now = Date.now();
  Object.keys(channels).forEach(function(id) {
    if (now - channels[id].lastAccess > IDLE_MS) {
      log("[reap]", id);
      try {
        channels[id].proc.kill("SIGTERM");
      } catch (e) {
      }
      delete channels[id];
    }
  });
}, 1e3);
const REC_ROOT = process.env.REC_ROOT || "/recordings";
const REC_BITRATE = process.env.REC_BITRATE || "6M";
const recs = {};
const safeRel = (p) => {
  const r = path.normalize(String(p || "")).replace(/^([/\\])+/, "");
  return r && !r.startsWith("..") && !r.includes("\0") ? r : null;
};
function recFinish(j) {
  try {
    j.bytes = fs.statSync(j.tmp).size;
  } catch (e) {
    j.bytes = 0;
  }
  if (j.bytes > 512 * 1024) {
    try {
      fs.mkdirSync(path.dirname(j.final), { recursive: true });
      fs.renameSync(j.tmp, j.final);
      j.state = "done";
    } catch (e) {
      j.state = "failed";
      j.error = "move: " + e.message;
    }
  } else {
    try {
      fs.unlinkSync(j.tmp);
    } catch (e) {
    }
    j.state = "failed";
    j.error = j.error || "no video (tuner busy or no signal?)";
  }
  j.ended = Date.now();
  j.proc = null;
  log("[rec " + j.state + "]", j.id, j.final, j.bytes, j.error || "");
}
function recStart(id, ch, until, out) {
  const rel = safeRel(out);
  if (!rel) return { ok: false, error: "bad out" };
  if (recs[id] && recs[id].state === "recording") return { ok: true, state: "recording", already: true };
  const secs = Math.round((until - Date.now()) / 1e3);
  if (secs < 20) return { ok: false, error: "already over" };
  const part = recs[id] ? (recs[id].part || 1) + 1 : 1;
  const name = rel + (part > 1 ? " (part " + part + ")" : "") + ".mkv";
  const tmp = path.join(REC_ROOT, ".inprogress", id + "-" + part + ".mkv");
  fs.mkdirSync(path.dirname(tmp), { recursive: true });
  const args = [
    "-hide_banner",
    "-loglevel",
    "error",
    "-probesize",
    "2000000",
    "-analyzeduration",
    "2000000",
    "-fflags",
    "+genpts",
    "-i",
    HDHR_URL + "/auto/v" + ch,
    "-t",
    String(secs),
    "-map",
    "0:v:0",
    "-map",
    "0:a:0",
    "-vf",
    "yadif",
    "-c:v",
    "h264_nvenc",
    "-preset",
    "p5",
    "-profile:v",
    "high",
    "-b:v",
    REC_BITRATE,
    "-maxrate",
    "8M",
    "-bufsize",
    "12M",
    "-g",
    "50",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-ac",
    "2",
    "-metadata",
    "title=" + path.basename(rel),
    tmp
  ];
  const j = { id, ch, until, out: rel, part, tmp, final: path.join(REC_ROOT, name), state: "recording", started: Date.now(), ended: null, code: null, bytes: 0, error: null };
  const proc = spawn("ffmpeg", args);
  j.proc = proc;
  recs[id] = j;
  proc.stderr.on("data", (d) => {
    const s = d.toString().trim();
    if (s) {
      j.error = s.slice(0, 200);
      log("[rec " + id + "]", s.slice(0, 300));
    }
  });
  proc.on("exit", (code) => {
    j.code = code;
    recFinish(j);
  });
  j.timer = setTimeout(() => {
    if (j.proc) j.proc.kill("SIGINT");
  }, (secs + 30) * 1e3);
  log("[rec start]", id, "ch", ch, secs + "s", "->", j.final);
  return { ok: true, state: "recording", part };
}
const recView = (j) => ({
  id: j.id,
  ch: j.ch,
  until: j.until,
  out: j.out,
  part: j.part,
  file: path.relative(REC_ROOT, j.final),
  state: j.state,
  started: j.started,
  ended: j.ended,
  bytes: j.state === "recording" ? (() => {
    try {
      return fs.statSync(j.tmp).size;
    } catch (e) {
      return 0;
    }
  })() : j.bytes,
  error: j.error
});
setInterval(() => {
  const now = Date.now();
  Object.keys(recs).forEach((k) => {
    if (recs[k].ended && now - recs[k].ended > 864e5) delete recs[k];
  });
}, 36e5);
function recRoute(req, res) {
  const u = new URL(req.url, "http://x"), q = (k) => u.searchParams.get(k);
  const send = (code, o) => {
    res.writeHead(code, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" });
    res.end(JSON.stringify(o));
  };
  if (u.pathname === "/rec/status") return send(200, { root: REC_ROOT, jobs: Object.values(recs).map(recView) });
  if (u.pathname === "/rec/start") {
    const id = q("id"), ch = q("ch"), until = +q("until");
    if (!/^[\w-]{4,64}$/.test(id || "") || !/^\d+$/.test(ch || "") || !until) return send(400, { ok: false, error: "bad args" });
    const r = recStart(id, ch, until, q("out"));
    if (!r.ok || r.already) return send(r.ok ? 200 : 400, r);
    const j = recs[id], t0 = Date.now();
    return (function wait() {
      if (j.state !== "recording") return send(200, { ok: false, state: j.state, error: j.error });
      let sz = 0;
      try {
        sz = fs.statSync(j.tmp).size;
      } catch (e) {
      }
      if (sz > 0 || Date.now() - t0 > 6e3) return send(200, { ok: true, state: "recording", part: j.part });
      setTimeout(wait, 300);
    })();
  }
  if (u.pathname === "/rec/stop") {
    const j = recs[q("id")];
    if (j && j.proc) {
      clearTimeout(j.timer);
      j.proc.kill("SIGINT");
    }
    return send(200, { ok: Boolean(j) });
  }
  if (u.pathname === "/rec/delete") {
    const rel = safeRel(q("path"));
    if (!rel || rel.startsWith(".inprogress")) return send(400, { ok: false, error: "bad path" });
    const f = path.join(REC_ROOT, rel);
    try {
      fs.unlinkSync(f);
    } catch (e) {
      return send(200, { ok: e.code === "ENOENT", error: e.code });
    }
    try {
      const d = path.dirname(f);
      if (d !== REC_ROOT && !fs.readdirSync(d).length) fs.rmdirSync(d);
    } catch (e) {
    }
    log("[rec delete]", rel);
    return send(200, { ok: true });
  }
  return send(404, { ok: false });
}
const TYPES = { ".m3u8": "application/vnd.apple.mpegurl", ".ts": "video/mp2t" };
const server = http.createServer(async function(req, res) {
  try {
    if (req.url === "/health") {
      res.writeHead(200);
      return res.end("ok");
    }
    if (req.url.startsWith("/rec/")) return recRoute(req, res);
    if (req.url === "/status") {
      const now = Date.now();
      res.writeHead(200, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" });
      return res.end(JSON.stringify({ idleMs: IDLE_MS, channels: Object.keys(channels).map(function(id2) {
        return { id: id2, idleMs: now - channels[id2].lastAccess, ageMs: now - channels[id2].started };
      }) }));
    }
    const m = req.url.split("?")[0].match(/^\/ch\/(\w+)\/([\w.\-]+)$/);
    if (!m) {
      res.writeHead(404);
      return res.end("not found");
    }
    const id = m[1], fname = m[2];
    if (!/^\d+$/.test(id)) {
      res.writeHead(400);
      return res.end("bad channel");
    }
    if (fname === "release") {
      const force = /[?&]force=1/.test(req.url);
      if (channels[id] && force) {
        log("[free]", id);
        try {
          channels[id].proc.kill("SIGTERM");
        } catch (e) {
        }
        delete channels[id];
      } else if (channels[id]) {
        channels[id].lastAccess = Math.min(channels[id].lastAccess, Date.now() - IDLE_MS + 3e3);
        log("[release]", id);
      }
      res.writeHead(200, { "Access-Control-Allow-Origin": "*" });
      return res.end("ok");
    }
    if (fname === "index.m3u8") ensureChannel(id);
    else if (!channels[id]) {
      res.writeHead(404);
      return res.end("not running");
    } else channels[id].lastAccess = Date.now();
    if (fname === "index.m3u8") {
      try {
        await waitForPlaylist(id);
      } catch (e) {
        res.writeHead(504);
        return res.end("stream not ready");
      }
    }
    const file = path.join(chDir(id), fname);
    fs.readFile(file, function(err, buf) {
      if (err) {
        res.writeHead(404);
        return res.end("no file");
      }
      if (channels[id]) channels[id].lastAccess = Date.now();
      res.writeHead(200, {
        "Content-Type": TYPES[path.extname(fname)] || "application/octet-stream",
        "Cache-Control": "no-cache",
        "Access-Control-Allow-Origin": "*"
      });
      res.end(buf);
    });
  } catch (e) {
    res.writeHead(500);
    res.end("err");
  }
});
server.listen(PORT, function() {
  log("tv-transcoder listening on", PORT, "| HDHR", HDHR_URL, "| idle", IDLE_MS + "ms");
});
