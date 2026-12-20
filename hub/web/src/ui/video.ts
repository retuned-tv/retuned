import Hls from 'hls.js';
import { direct, ROOM, HUB } from '../api';
export interface Player {
    stop(): void;
}
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
export function prepVideo(v: HTMLVideoElement) { v.poster = BLANK; v.controls = false; v.disablePictureInPicture = true; v.playsInline = true; }
export function playHls(video: HTMLVideoElement, url: string, opts: {
    attempts?: number;
    intervalMs?: number;
    muted?: boolean;
    onPlaying?: () => void;
    onFail?: () => void;
} = {}): Player {
    url = direct(url);
    prepVideo(video);
    const attempts = opts.attempts ?? 12, interval = opts.intervalMs ?? 1500;
    let hls: Hls | null = null, tries = 0, stopped = false, timer = 0;
    const start = () => {
        if (stopped)
            return;
        tries++;
        video.muted = Boolean(opts.muted);
        if (Hls.isSupported()) {
            hls?.destroy();
            hls = new Hls({ lowLatencyMode: false, liveSyncDurationCount: 4, liveMaxLatencyDurationCount: 12, manifestLoadingMaxRetry: 2, manifestLoadingTimeOut: 20000, maxBufferHole: 0.5, nudgeMaxRetry: 5 });
            hls.loadSource(url);
            hls.attachMedia(video);
            hls.on(Hls.Events.MANIFEST_PARSED, () => { video.play().catch(() => { video.muted = true; video.play().catch(() => { }); }); });
            hls.on(Hls.Events.ERROR, (_e, d) => { if (!d.fatal)
                stallLog(url, d.details, video); if (d.fatal)
                retry(); });
        }
        else {
            video.src = url;
            video.play().catch(() => retry());
        }
    };
    const retry = () => { if (stopped)
        return; if (tries >= attempts) {
        opts.onFail?.();
        return;
    } timer = window.setTimeout(start, interval); };
    video.addEventListener('playing', () => opts.onPlaying?.(), { once: true });
    let began = false;
    video.addEventListener('playing', () => { began = true; });
    video.addEventListener('waiting', () => { if (began && !stopped)
        stallLog(url, 'video-waiting', video); });
    start();
    return { stop() { stopped = true; clearTimeout(timer); hls?.destroy(); hls = null; video.removeAttribute('src'); video.load(); } };
}
const stallSent: Record<string, number> = {};
function stallLog(url: string, what: string, v: HTMLVideoElement) {
    const now = Date.now();
    if (now - (stallSent[what] || 0) < 5000)
        return;
    stallSent[what] = now;
    let buf = 0;
    try {
        for (let i = 0; i < v.buffered.length; i++)
            if (v.buffered.start(i) <= v.currentTime + 0.1)
                buf = v.buffered.end(i) - v.currentTime;
    }
    catch { }
    const q = new URLSearchParams({ room: ROOM, what, src: url.replace(/^.*\/(livetv|api)\//, '$1/').slice(0, 80), buf: buf.toFixed(2), t: v.currentTime.toFixed(1) });
    void fetch((HUB || '') + '/api/clientlog?' + q.toString(), { method: 'POST' }).catch(() => { });
}
const CODECS = ['avc1.640029', 'avc1.64002A', 'avc1.640033', 'avc1.4D401F', 'avc1.42E01E', 'hvc1.1.6.L153.B0', 'mp4a.40.2', 'mp4a.40.5', 'opus'];
export function playMse(video: HTMLVideoElement, wsUrl: string, opts: {
    onPlaying?: () => void;
    onFail?: () => void;
    fallbackHls?: string | null;
} = {}): Player {
    prepVideo(video);
    video.muted = true;
    if (!('MediaSource' in window))
        return opts.fallbackHls ? playHls(video, opts.fallbackHls, opts) : (opts.onFail?.(), { stop() { } });
    let ws: WebSocket | null = null, stopped = false, sb: SourceBuffer | null = null, retryT = 0, tries = 0;
    const queue: ArrayBuffer[] = [];
    let ms = new MediaSource();
    const supported = CODECS.filter((c) => MediaSource.isTypeSupported('video/mp4; codecs="' + c + '"')).join(',');
    const pump = () => {
        if (!sb || sb.updating || !queue.length)
            return;
        try {
            sb.appendBuffer(queue.shift()!);
        }
        catch {
            queue.length = 0;
        }
    };
    const keepLive = () => {
        if (!sb || sb.updating || !video.buffered.length)
            return;
        const end = video.buffered.end(video.buffered.length - 1);
        if (end - video.currentTime > 1.2)
            video.currentTime = end - 0.3;
        const start = video.buffered.start(0);
        if (video.currentTime - start > 20) {
            try {
                sb.remove(start, video.currentTime - 10);
            }
            catch { }
        }
    };
    const connect = () => {
        if (stopped)
            return;
        tries++;
        ms = new MediaSource();
        video.src = URL.createObjectURL(ms);
        ms.addEventListener('sourceopen', () => {
            const u = direct(wsUrl);
            const base = u.startsWith('http') ? u.replace(/^http/, 'ws') : (location.origin.replace(/^http/, 'ws') + u);
            ws = new WebSocket(base);
            ws.binaryType = 'arraybuffer';
            ws.onopen = () => ws!.send(JSON.stringify({ type: 'mse', value: supported }));
            ws.onmessage = (m) => {
                if (typeof m.data === 'string') {
                    const msg = JSON.parse(m.data);
                    if (msg.type === 'mse' && !sb) {
                        sb = ms.addSourceBuffer(msg.value);
                        sb.mode = 'segments';
                        sb.addEventListener('updateend', () => { pump(); keepLive(); });
                    }
                    else if (msg.type === 'error')
                        fail();
                    return;
                }
                queue.push(m.data);
                if (queue.length > 60)
                    queue.splice(0, queue.length - 30);
                pump();
            };
            ws.onclose = () => { if (!stopped)
                fail(); };
            ws.onerror = () => { try {
                ws?.close();
            }
            catch { } };
        }, { once: true });
        video.play().catch(() => { });
    };
    const fail = () => {
        if (stopped)
            return;
        try {
            ws?.close();
        }
        catch { }
        ws = null;
        sb = null;
        queue.length = 0;
        if (tries < 4)
            retryT = window.setTimeout(connect, 1500);
        else if (opts.fallbackHls) {
            stopped = true;
            inner = playHls(video, opts.fallbackHls, opts);
        }
        else
            opts.onFail?.();
    };
    let inner: Player | null = null;
    video.addEventListener('playing', () => opts.onPlaying?.(), { once: true });
    connect();
    return {
        stop() {
            stopped = true;
            clearTimeout(retryT);
            inner?.stop();
            try {
                ws?.close();
            }
            catch { }
            ws = null;
            sb = null;
            queue.length = 0;
            try {
                if (ms.readyState === 'open')
                    ms.endOfStream();
            }
            catch { }
            video.removeAttribute('src');
            video.load();
        },
    };
}
