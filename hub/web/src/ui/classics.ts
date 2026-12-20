import { Programme, Channel, ROOM, HUB } from '../api';
import { startIntent } from '../bridge';
import { openSheet, hubImg } from './recsheet';
import { toast } from './toast';
import { fmtTime } from '../core';
import { playHls, prepVideo, Player } from './video';
export const isClassics = (ch?: Channel | null) => !!ch && !!ch.classics;
export function playClassics(mode: 'live' | 'start', rk?: string) {
    return startIntent({ component: 'tv.retuned.app/tv.retuned.app.ClassicsPlayer',
        extras: { mode, rk: rk || '', room: ROOM, hub: HUB || location.origin } }, 'Action/Classics');
}
export function classicsSheet(p: Programme, ch: Channel) {
    const c = p.classics || {}, n = Date.now(), s = Date.parse(p.start), e = Date.parse(p.end);
    if (c.filler) {
        playClassics('live');
        return;
    }
    const on = s <= n && e > n, mins = Math.max(0, Math.floor((n - s) / 60e3));
    const sub = (on ? 'On now  ·  ' + fmtTime(p.start) + ' – ' + fmtTime(p.end) : n >= e ? 'Was on at ' + fmtTime(p.start) : fmtTime(p.start) + ' – ' + fmtTime(p.end))
        + '  ·  ' + ch.name + (c.takeover ? '  ·  ' + c.takeover : '');
    const acts = [] as {
        label: string;
        sub?: string;
        run: () => void;
    }[];
    if (on)
        acts.push({ label: '▶  Watch live', sub: mins < 2 ? 'Just started' : 'Joins ' + mins + ' min in, like switching the telly on', run: () => playClassics('live') });
    if (c.rk)
        acts.push({ label: '⏮  Start from the beginning', sub: 'Then carries on with whatever ' + ch.name + ' is showing', run: () => playClassics('start', c.rk) });
    if (!acts.length) {
        toast(p.title, 'Starts ' + fmtTime(p.start));
        return;
    }
    openSheet(p.title + (c.year ? ' (' + c.year + ')' : ''), sub, acts, hubImg(p.imageUrl));
}
export interface ClassicsTuner {
    stop(): void;
    heartbeat(on: boolean): void;
    readonly rk: string | null;
}
export function classicsTune(video: HTMLVideoElement, cb: {
    onPlaying: () => void;
    onState: (msg: string) => void;
    onFail: (why: string) => void;
}): ClassicsTuner {
    const base = (HUB || '') + '/api/classics/play?mode=live&room=' + encodeURIComponent(ROOM);
    let stopped = false, endT = 0, hbT = 0, hls: Player | null = null, rk: string | null = null;
    const clear = () => { clearTimeout(endT); hls?.stop(); hls = null; video.onerror = null; video.onplaying = null; video.pause(); video.removeAttribute('src'); video.load(); };
    const tune = async (): Promise<void> => {
        if (stopped)
            return;
        clear();
        try {
            let j = await (await fetch(base)).json();
            if (stopped)
                return;
            if (j.error) {
                cb.onFail('nothing on');
                return;
            }
            rk = j.rk || null;
            if (j.waitMs > 0) {
                cb.onState('Next: ' + j.title + ' at ' + fmtTime(new Date(j.start).toISOString()));
                endT = window.setTimeout(tune, j.waitMs + 1500);
                return;
            }
            if (j.kind !== 'hls')
                j = await (await fetch(base + '&force=1')).json();
            if (stopped)
                return;
            if (j.end)
                endT = window.setTimeout(tune, Math.max(5000, j.end - Date.now() + 1500));
            video.muted = false;
            if (j.kind === 'direct') {
                const p0 = Date.now();
                prepVideo(video);
                video.src = j.url;
                video.addEventListener('loadedmetadata', () => { video.currentTime = (j.offsetMs + Date.now() - p0) / 1000; }, { once: true });
                video.onplaying = () => cb.onPlaying();
                video.onerror = () => cb.onFail('video error ' + (video.error ? video.error.code : ''));
                await video.play();
            }
            else {
                hls = playHls(video, j.url, { attempts: 8, intervalMs: 2000, onPlaying: () => cb.onPlaying(), onFail: () => cb.onFail('hls') });
            }
        }
        catch (e) {
            cb.onFail(String((e as Error)?.message || e));
        }
    };
    void tune();
    return {
        get rk() { return rk; },
        stop() { stopped = true; clearInterval(hbT); clear(); },
        heartbeat(on: boolean) {
            clearInterval(hbT);
            if (on)
                hbT = window.setInterval(() => { if (rk && !video.paused)
                    void fetch((HUB || '') + '/api/classics/watched?room=' + encodeURIComponent(ROOM) + '&rk=' + encodeURIComponent(rk) + '&ms=60000', { method: 'POST' }).catch(() => { }); }, 60000);
        },
    };
}
export async function classicsPreview(video: HTMLVideoElement): Promise<boolean | string> {
    try {
        const r = await fetch((HUB || '') + '/api/classics/play?mode=live&room=' + encodeURIComponent(ROOM));
        if (!r.ok)
            return 'hub ' + r.status;
        const j = await r.json();
        if (j.kind !== 'direct' || j.waitMs > 0 || !j.webPlayable)
            return 'no-web';
        video.src = j.url;
        video.currentTime = (j.offsetMs + 1500) / 1000;
        await video.play();
        return true;
    }
    catch (e) {
        return String((e as Error)?.message || e) + ' ' + (video.error ? 'code ' + video.error.code : '');
    }
}
