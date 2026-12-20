import { h, fmtTime } from './core';
import { api, guideNow, camerasList, Guide, Programme, Camera, ROOM, HUB } from './api';
import { playHls, playMse, Player } from './ui/video';
const native = () => (window as any).LfxPip as {
    pick?(id: string): void;
    close?(): void;
} | undefined;
const closeMe = () => { try {
    native()?.close?.();
}
catch { } };
const store = { get: (k: string) => { try {
        return localStorage.getItem(k);
    }
    catch {
        return null;
    } }, set: (k: string, v: string) => { try {
        localStorage.setItem(k, v);
    }
    catch { } } };
const nowOn = (g: Guide, channelId: string, at = Date.now()): Programme | undefined => g.programmes.find((p) => p.channelId === channelId && Date.parse(p.start) <= at && Date.parse(p.end) > at);
export async function livePick() {
    document.documentElement.classList.add('pip-only');
    document.documentElement.style.zoom = String(1 / (window.devicePixelRatio || 1));
    const panel = h('div', 'lp-panel');
    panel.append(h('div', 'lp-head', 'Live TV in the corner'), h('div', 'lp-sub', 'OK  watch muted top-right   ·   YouTube button  close   ·   hold  move'));
    const list = h('div', 'lp-list');
    panel.appendChild(list);
    document.body.appendChild(panel);
    requestAnimationFrame(() => panel.classList.add('in'));
    let g: Guide;
    try {
        g = await guideNow();
    }
    catch {
        list.appendChild(h('div', 'lp-empty', "Couldn't reach the guide"));
        setTimeout(closeMe, 4000);
        return;
    }
    const chans = g.channels.filter((c) => c.live || c.classics);
    if (!chans.length) {
        list.appendChild(h('div', 'lp-empty', 'No live channels on this box'));
        setTimeout(closeMe, 4000);
        return;
    }
    const last = store.get('lfx.pipLast');
    let i = Math.max(0, chans.findIndex((c) => c.id === last));
    if (!last)
        i = Math.max(0, chans.findIndex((c) => /^itv\s?1/i.test(c.name)));
    const rows = chans.map((c) => {
        const p = nowOn(g, c.id);
        const r = h('div', 'lp-row');
        const logo = h('img', 'lp-logo') as HTMLImageElement;
        logo.src = c.logoUrl;
        logo.alt = '';
        const txt = h('div', 'lp-txt');
        txt.append(h('div', 'lp-ch', c.name), h('div', 'lp-now', p ? p.title : ''));
        if (p) {
            const s = Date.parse(p.start), e = Date.parse(p.end);
            const bar = h('div', 'lp-bar');
            const fill = h('i');
            fill.style.width = Math.min(100, Math.max(0, (Date.now() - s) / (e - s) * 100)) + '%';
            bar.appendChild(fill);
            txt.append(bar, h('div', 'lp-time', fmtTime(p.start) + ' – ' + fmtTime(p.end)));
        }
        r.append(logo, txt);
        list.appendChild(r);
        return r;
    });
    const paint = () => { rows.forEach((r, j) => r.classList.toggle('focused', j === i)); rows[i].scrollIntoView({ block: 'nearest' }); };
    paint();
    window.addEventListener('keydown', (e) => {
        const k = e.key || '', c = e.keyCode;
        if (k === 'ArrowUp' || c === 38) {
            if (i > 0) {
                i--;
                paint();
            }
        }
        else if (k === 'ArrowDown' || c === 40) {
            if (i < rows.length - 1) {
                i++;
                paint();
            }
        }
        else if (k === 'Enter' || c === 13 || c === 23) {
            store.set('lfx.pipLast', chans[i].id);
            native()?.pick?.(chans[i].id);
        }
        else
            return;
        e.preventDefault();
    });
}
export async function livePip(channelId: string) {
    document.documentElement.classList.add('pip-only');
    document.documentElement.style.zoom = String(1 / (window.devicePixelRatio || 1));
    const card = h('div', 'lp-pip');
    const video = h('video', 'lp-video') as HTMLVideoElement;
    video.muted = true;
    const cap = h('div', 'lp-cap');
    const chip = h('div', 'lp-chip');
    card.append(video, cap, chip);
    document.body.appendChild(card);
    requestAnimationFrame(() => card.classList.add('in'));
    const say = (t: string) => { chip.textContent = t; chip.classList.toggle('on', Boolean(t)); };
    let player: Player | null = null, endT = 0;
    const done = (msg: string, ms: number) => { say(msg); setTimeout(() => { player?.stop(); closeMe(); }, ms); };
    let g: Guide | null = null;
    try {
        g = await guideNow();
    }
    catch { }
    const ch = g?.channels.find((c) => c.id === channelId);
    const showCap = (p?: Programme) => {
        cap.innerHTML = '';
        if (ch?.logoUrl) {
            const l = h('img') as HTMLImageElement;
            l.src = ch.logoUrl;
            l.alt = '';
            cap.appendChild(l);
        }
        cap.appendChild(h('span', '', (ch?.name || '') + (p ? '  ·  ' + p.title : '')));
        cap.classList.add('on');
        setTimeout(() => cap.classList.remove('on'), 6000);
    };
    const armEnd = (p?: Programme) => {
        clearTimeout(endT);
        if (!p)
            return;
        endT = window.setTimeout(async () => {
            let next: Programme | undefined;
            try {
                g = await guideNow();
                next = nowOn(g, channelId, Date.parse(p.end) + 1000);
            }
            catch { }
            if (next && next.title === p.title) {
                armEnd(next);
                return;
            }
            done(p.title + ' has finished  ·  closing', 90000);
        }, Math.max(1000, Date.parse(p.end) - Date.now()));
    };
    const cur = g ? nowOn(g, channelId) : undefined;
    if (ch?.classics || channelId === 'action-classics') {
        const base = (HUB || '') + '/api/classics/play?mode=live&room=' + encodeURIComponent(ROOM);
        const tune = async (): Promise<void> => {
            player?.stop();
            player = null;
            video.classList.remove('on');
            clearTimeout(endT);
            say('Tuning…');
            try {
                let j = await (await fetch(base)).json();
                if (j.error)
                    return done('Nothing on right now', 6000);
                cap.innerHTML = '';
                if (ch?.logoUrl) {
                    const l = h('img') as HTMLImageElement;
                    l.src = ch.logoUrl;
                    l.alt = '';
                    cap.appendChild(l);
                }
                cap.appendChild(h('span', '', (ch?.name || 'Action/Classics') + '  ·  ' + j.title));
                cap.classList.add('on');
                setTimeout(() => cap.classList.remove('on'), 6000);
                if (j.waitMs > 0) {
                    say('Next: ' + j.title + ' at ' + fmtTime(new Date(j.start)));
                    endT = window.setTimeout(tune, j.waitMs + 1500);
                    return;
                }
                if (!(j.kind === 'direct' && j.webPlayable))
                    j = await (await fetch(base + '&force=1')).json();
                if (j.end)
                    endT = window.setTimeout(tune, Math.max(5000, j.end - Date.now() + 1500));
                if (j.kind === 'direct') {
                    const p0 = Date.now();
                    video.src = j.url;
                    video.addEventListener('loadedmetadata', () => { video.currentTime = (j.offsetMs + Date.now() - p0) / 1000; }, { once: true });
                    video.addEventListener('playing', () => { video.classList.add('on'); say(''); }, { once: true });
                    video.onerror = () => done("Couldn't tune", 6000);
                    player = { stop() { video.onerror = null; video.removeAttribute('src'); video.load(); } };
                    await video.play();
                }
                else {
                    player = playHls(video, j.url, { muted: true, attempts: 8, intervalMs: 2000,
                        onPlaying: () => { video.muted = true; video.classList.add('on'); say(''); },
                        onFail: () => done("Couldn't tune", 6000) });
                }
            }
            catch {
                done('Action/Classics unavailable', 6000);
            }
        };
        void tune();
        return;
    }
    showCap(cur);
    armEnd(cur);
    say('Tuning…');
    try {
        const r = await api.live(channelId);
        if (r.state === 'all-tuners-busy')
            return done('All tuners busy', 6000);
        if (!r.url)
            return done('No live source', 6000);
        player = playHls(video, r.url, { muted: true, attempts: r.retry.attempts, intervalMs: r.retry.intervalMs,
            onPlaying: () => { video.muted = true; video.classList.add('on'); say(''); },
            onFail: () => done("Couldn't tune", 6000) });
    }
    catch {
        done('Live TV unavailable', 6000);
    }
}
export async function camPick() {
    document.documentElement.classList.add('pip-only');
    document.documentElement.style.zoom = String(1 / (window.devicePixelRatio || 1));
    const panel = h('div', 'lp-panel');
    panel.append(h('div', 'lp-head', 'Cameras in the corner'), h('div', 'lp-sub', 'OK  show it top-right   ·   Netflix button  close   ·   hold  move'));
    const list = h('div', 'lp-list');
    panel.appendChild(list);
    document.body.appendChild(panel);
    requestAnimationFrame(() => panel.classList.add('in'));
    let cams: Camera[];
    try {
        cams = await camerasList();
    }
    catch {
        list.appendChild(h('div', 'lp-empty', "Couldn't reach the cameras"));
        setTimeout(closeMe, 4000);
        return;
    }
    if (!cams.length) {
        list.appendChild(h('div', 'lp-empty', 'No cameras'));
        setTimeout(closeMe, 4000);
        return;
    }
    const last = store.get('lfx.camLast');
    let i = Math.max(0, cams.findIndex((c) => c.id === last));
    const rows = cams.map((c) => {
        const r = h('div', 'lp-row');
        const thumb = h('div', 'lp-thumb');
        if (c.previewUrl)
            thumb.style.backgroundImage = `url("${c.previewUrl}?t=${Date.now()}")`;
        const txt = h('div', 'lp-txt');
        txt.append(h('div', 'lp-ch', c.name), h('div', 'lp-now', c.online === false ? 'Offline' : c.isDoorbell ? 'Doorbell' : 'Live'));
        r.append(thumb, txt);
        list.appendChild(r);
        return r;
    });
    const paint = () => { rows.forEach((r, j) => r.classList.toggle('focused', j === i)); rows[i].scrollIntoView({ block: 'nearest' }); };
    paint();
    window.addEventListener('keydown', (e) => {
        const k = e.key || '', c = e.keyCode;
        if (k === 'ArrowUp' || c === 38) {
            if (i > 0) {
                i--;
                paint();
            }
        }
        else if (k === 'ArrowDown' || c === 40) {
            if (i < rows.length - 1) {
                i++;
                paint();
            }
        }
        else if (k === 'Enter' || c === 13 || c === 23) {
            store.set('lfx.camLast', cams[i].id);
            native()?.pick?.(cams[i].id);
        }
        else
            return;
        e.preventDefault();
    });
}
export async function camPip(camId: string) {
    document.documentElement.classList.add('pip-only');
    document.documentElement.style.zoom = String(1 / (window.devicePixelRatio || 1));
    const card = h('div', 'lp-pip cam');
    const video = h('video', 'lp-video') as HTMLVideoElement;
    video.muted = true;
    const cap = h('div', 'lp-cap');
    const chip = h('div', 'lp-chip');
    card.append(video, cap, chip);
    document.body.appendChild(card);
    requestAnimationFrame(() => card.classList.add('in'));
    const say = (t: string) => { chip.textContent = t; chip.classList.toggle('on', Boolean(t)); };
    let cam: Camera | undefined;
    try {
        cam = (await camerasList()).find((c) => c.id === camId);
    }
    catch { }
    if (!cam) {
        say('Camera unavailable');
        setTimeout(closeMe, 6000);
        return;
    }
    if (cam.previewUrl)
        card.style.backgroundImage = `url("${cam.previewUrl}?t=${Date.now()}")`;
    cap.appendChild(h('span', '', '● ' + cam.name));
    cap.classList.add('on');
    setTimeout(() => cap.classList.remove('on'), 6000);
    say('Connecting…');
    const canvas = h('canvas', 'lp-canvas') as HTMLCanvasElement;
    card.insertBefore(canvas, cap);
    video.classList.add('offstage');
    const ctx = canvas.getContext('2d');
    let frames = 0, live = false, stopped = false;
    const draw = () => {
        if (stopped || !ctx)
            return;
        if (video.videoWidth && video.readyState >= 2) {
            if (canvas.width !== video.videoWidth) {
                canvas.width = video.videoWidth;
                canvas.height = video.videoHeight;
            }
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            if (++frames === 3 && !live) {
                live = true;
                canvas.classList.add('on');
                say('');
            }
        }
        const rv = (video as any).requestVideoFrameCallback;
        if (rv)
            rv.call(video, draw);
        else
            window.setTimeout(draw, 66);
    };
    const snapT = window.setInterval(() => {
        if (live || !cam?.previewUrl)
            return;
        const im = new Image();
        im.onload = () => { if (!live)
            card.style.backgroundImage = `url("${im.src}")`; };
        im.src = cam.previewUrl + '?t=' + Date.now();
    }, 2000);
    window.addEventListener('pagehide', () => { stopped = true; clearInterval(snapT); });
    const onPlaying = () => { video.muted = true; draw(); };
    const onFail = () => { say('Live picture unavailable · stills every 2 s'); };
    if (cam.mseUrl)
        playMse(video, cam.mseUrl, { fallbackHls: cam.streamUrl, onPlaying, onFail });
    else if (cam.streamUrl)
        playHls(video, cam.streamUrl, { muted: true, attempts: 4, onPlaying, onFail });
    else
        onFail();
}
