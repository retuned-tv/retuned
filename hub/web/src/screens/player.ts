import { recordMenu } from '../ui/recsheet';
import { h, Screen, nav, fmtTime, onRelease, Key, holdIdle } from '../core';
import { api, Channel, Programme, Camera, ptzMove, ptzStop, ptzHome, cinemaReport, perf } from '../api';
import { playHls, playMse, prepVideo, Player } from '../ui/video';
import { miniGuide } from '../ui/miniguide';
export function liveFullscreen(channels: Channel[], startId: string, progs: Programme[], handoff?: {
    video: HTMLVideoElement;
    player: Player;
}): Screen {
    const el = h('div', 'screen player');
    const video = handoff ? handoff.video : h('video', 'player-video') as HTMLVideoElement;
    if (handoff) {
        video.className = 'player-video';
        video.removeAttribute('style');
        video.muted = false;
    }
    prepVideo(video);
    const tuneBg = h('div', 'tune-bg');
    const tuneBox = h('div', 'tune-box');
    const tuneLogo = h('img', 'tune-logo') as HTMLImageElement;
    const tuneTitle = h('div', 'tune-title'), tuneState = h('div', 'tune-state');
    tuneBox.append(tuneLogo, h('div', 'spinner'), tuneTitle, tuneState);
    const tuning = h('div', 'tuning');
    tuning.append(tuneBg, tuneBox);
    const osd = h('div', 'osd');
    const live = channels.filter((c) => c.live);
    const mg = miniGuide(progs, live, () => live[idx], (c) => { idx = Math.max(0, live.findIndex((x) => x.id === c.id)); tune(); });
    const clock = h('div', 'live-clock');
    const tickClock = () => { clock.textContent = fmtTime(new Date()); };
    tickClock();
    const clockT = window.setInterval(tickClock, 10e3);
    el.append(video, tuning, osd, mg.el, clock);
    let idx = Math.max(0, live.findIndex((c) => c.id === startId));
    let player: Player | null = handoff ? handoff.player : null, osdT = 0, gen = 0;
    let tunedId: string | null = handoff ? startId : null, zapT = 0, freeable: string | null = null;
    const nowProg = (cid: string) => { const n = Date.now(); return progs.find((p) => p.channelId === cid && Date.parse(p.start) <= n && Date.parse(p.end) > n); };
    const showOsd = () => {
        const c = live[idx], p = nowProg(c.id);
        osd.innerHTML = '';
        const logo = h('img', 'osd-logo') as HTMLImageElement;
        logo.src = c.logoUrl;
        const t = h('div', 'osd-text');
        t.append(h('div', 'osd-ch', c.number + '  ' + c.name + (c.hd ? '  ·  HD' : '  ·  SD')), h('div', 'osd-title', p ? p.title : ''), h('div', 'osd-time', p ? fmtTime(p.start) + ' – ' + fmtTime(p.end) : ''));
        osd.append(logo, t);
        osd.classList.add('in');
        clearTimeout(osdT);
        osdT = window.setTimeout(() => osd.classList.remove('in'), 4000);
    };
    const setTuning = (on: boolean, state = 'Tuning…') => {
        const c = live[idx], p = nowProg(c.id);
        tuneBg.style.backgroundImage = p?.imageUrl ? `url("${p.imageUrl}")` : '';
        tuneLogo.src = c.logoUrl;
        tuneTitle.textContent = p ? p.title : c.name;
        tuneState.textContent = state;
        tuning.classList.toggle('show', on);
        (tuneBox.querySelector('.spinner') as HTMLElement).style.display = state.startsWith('Tuning') ? '' : 'none';
    };
    const leave = () => {
        player?.stop();
        player = null;
        if (tunedId) {
            void api.liveRelease(tunedId);
            tunedId = null;
        }
    };
    const zap = (dir: 1 | -1) => {
        idx = (idx + dir + live.length) % live.length;
        gen++;
        leave();
        freeable = null;
        setTuning(true);
        showOsd();
        clearTimeout(zapT);
        zapT = window.setTimeout(tune, 600);
    };
    const tune = async () => {
        clearTimeout(zapT);
        const my = ++gen;
        leave();
        freeable = null;
        setTuning(true);
        if (mg.isOpen())
            mg.channelChanged(live[idx]);
        else
            showOsd();
        try {
            const r = await api.live(live[idx].id);
            if (my !== gen)
                return;
            if (r.state === 'all-tuners-busy') {
                const hs = r.holders || [];
                const mine = hs.find((x) => x.retuned);
                freeable = mine ? mine.vct : null;
                setTuning(true, 'All tuners busy' + (hs.length ? ' — in use: ' + hs.map((x) => x.name + (x.retuned ? '' : ' (not [re]tuned)')).join(', ') : '')
                    + (mine ? '   ·   OK  free ' + mine.name : '   ·   try again in a moment'));
                return;
            }
            if (!r.url) {
                setTuning(true, 'No live source for this channel');
                return;
            }
            tunedId = live[idx].id;
            player = playHls(video, r.url, { attempts: r.retry.attempts, intervalMs: r.retry.intervalMs,
                onPlaying: () => { if (my === gen)
                    setTuning(false); },
                onFail: () => { if (my === gen)
                    setTuning(true, "Couldn't tune " + live[idx].name); } });
        }
        catch {
            setTuning(true, 'Live TV unavailable');
        }
    };
    if (handoff) {
        setTuning(false);
        showOsd();
    }
    else
        tune();
    void cinemaReport(true);
    holdIdle(true);
    return {
        el,
        onKey(k, info) {
            if (mg.onKey(k, info))
                return true;
            if (k === 'ok' && info.long) {
                const c = live[idx], t = Date.now(), p = progs.find((x) => x.channelId === c.id && Date.parse(x.start) <= t && Date.parse(x.end) > t);
                if (p)
                    recordMenu(p, c);
                return true;
            }
            if (k === 'up' || k === 'chup') {
                zap(-1);
                return true;
            }
            if (k === 'down' || k === 'chdown') {
                zap(1);
                return true;
            }
            if (k === 'ok' && freeable) {
                const v = freeable;
                freeable = null;
                setTuning(true, 'Freeing a tuner…');
                void api.liveRelease(v, true).then(() => window.setTimeout(tune, 1500));
                return true;
            }
            if (k === 'ok' || k === 'left' || k === 'right') {
                osd.classList.remove('in');
                mg.open(live[idx], k === 'left' ? 'prev' : k === 'right' ? 'next' : 'now');
                return true;
            }
            if (k === 'back') {
                nav.toHome();
                return true;
            }
            return false;
        },
        destroy() { gen++; clearTimeout(zapT); clearInterval(clockT); mg.close(); leave(); clearTimeout(osdT); void cinemaReport(false); holdIdle(false); },
    };
}
export function cameraFullscreen(cam: Camera): Screen {
    const el = h('div', 'screen player');
    const still = h('div', 'cam-still' + (cam.portrait ? ' portrait' : ''));
    if (cam.previewUrl)
        still.style.backgroundImage = `url("${cam.previewUrl}?hq=1&t=${Date.now()}")`;
    const video = h('video', 'player-video' + (cam.portrait ? ' portrait' : '')) as HTMLVideoElement;
    prepVideo(video);
    video.style.opacity = '0';
    const label = h('div', 'cam-label', cam.name);
    const badge = h('div', 'cam-badge', 'Connecting…');
    el.append(still, video, label, badge);
    const onPlaying = () => { video.style.opacity = '1'; badge.textContent = 'LIVE'; badge.classList.add('live'); };
    const onFail = () => { badge.textContent = cam.name + ' is unavailable'; };
    holdIdle(true);
    let player: Player | null = null;
    if (cam.hdMseUrl && !perf.lite)
        player = playMse(video, cam.hdMseUrl, { onPlaying, onFail, fallbackHls: cam.hdStreamUrl || cam.streamUrl });
    else if (cam.mseUrl)
        player = playMse(video, cam.mseUrl, { onPlaying, onFail, fallbackHls: cam.streamUrl });
    else if (cam.streamUrl)
        player = playHls(video, cam.streamUrl, { attempts: 6, intervalMs: 1500, onPlaying, onFail });
    else
        onFail();
    const ptzCam = Boolean(cam.ptz), dz = !ptzCam && Boolean(cam.digitalZoom);
    const controls = ptzCam || dz;
    let mode: 'move' | 'zoom' = ptzCam ? 'move' : 'zoom';
    const VEC: Partial<Record<Key, [
        number,
        number,
        number
    ]>> = {
        left: [-1, 0, 0], right: [1, 0, 0], up: [0, 1, 0], down: [0, -1, 0], chup: [0, 0, 1], chdown: [0, 0, -1],
    };
    const effective = (k: Key): Key | null => {
        if (k === 'chup' || k === 'chdown')
            return k;
        if (!['up', 'down', 'left', 'right'].includes(k))
            return null;
        if (mode === 'zoom')
            return k === 'up' ? 'chup' : k === 'down' ? 'chdown' : null;
        return k;
    };
    const hint = h('div', 'ptz-hint');
    const homeWord = ptzCam ? 'home' : 'full view';
    const renderHint = () => {
        const what = mode === 'move'
            ? (ptzCam ? 'hold ◀ ▲ ▼ ▶  move camera' : 'hold ◀ ▲ ▼ ▶  look around')
            : 'hold ▲  zoom in     hold ▼  zoom out';
        const other = mode === 'move' ? 'ZOOM' : 'MOVE';
        hint.innerHTML = `<span class="ptz-mode">${mode.toUpperCase()}</span><span>${what}</span>` +
            `<span class="ptz-sep">·</span><span>OK  ${other} mode</span><span class="ptz-sep">·</span><span>hold OK  ${homeWord}</span>`;
        hint.classList.remove('flash');
        void hint.offsetWidth;
        hint.classList.add('flash');
    };
    if (controls) {
        el.append(hint);
        renderHint();
    }
    let phys: Key | null = null, held: Key | null = null, tick = 0, timer = 0;
    const stopMove = () => { if (!held)
        return; held = null; phys = null; clearInterval(timer); el.classList.remove('ptz-moving'); void ptzStop(cam.id); };
    const send = () => {
        if (!held)
            return;
        const v = VEC[held]!;
        tick++;
        const sp = Math.min(1000, 250 + tick * 75);
        void ptzMove(cam.id, v[0] * sp, v[1] * sp, v[2] * Math.min(1000, 500 + tick * 100));
    };
    let z = 1, px = 960, py = 540, dzKey: Key | null = null, raf = 0, last = 0, pillT = 0;
    const pill = h('div', 'dz-pill', '');
    if (dz) {
        el.append(pill);
        video.classList.add('dz');
        still.classList.add('dz');
    }
    const content = () => {
        const vw = video.videoWidth || (cam.portrait ? 3 : 16), vh = video.videoHeight || (cam.portrait ? 4 : 9);
        const s0 = Math.min(1920 / vw, 1080 / vh);
        return { w: vw * s0, h: vh * s0 };
    };
    const clampC = () => {
        const c = content(), hw = 960 / z, hh = 540 / z;
        px = c.w / 2 > hw ? Math.min(960 + c.w / 2 - hw, Math.max(960 - c.w / 2 + hw, px)) : 960;
        py = c.h / 2 > hh ? Math.min(540 + c.h / 2 - hh, Math.max(540 - c.h / 2 + hh, py)) : 540;
    };
    const apply = () => {
        const t = `translate(${((960 - px) * z).toFixed(1)}px, ${((540 - py) * z).toFixed(1)}px) scale(${z.toFixed(3)})`;
        video.style.transform = t;
        still.style.transform = t;
        pill.textContent = z.toFixed(1) + '×';
        pill.classList.toggle('on', z > 1.01);
        clearTimeout(pillT);
        pillT = window.setTimeout(() => pill.classList.remove('on'), z > 1.01 ? 2500 : 0);
    };
    const step = (now: number) => {
        if (!dzKey)
            return;
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        if (dzKey === 'chup')
            z = Math.min(6, z * Math.pow(1.9, dt));
        else if (dzKey === 'chdown')
            z = Math.max(1, z / Math.pow(1.9, dt));
        else {
            const v = 0.55 * 1080 / z * dt;
            if (dzKey === 'left')
                px -= v;
            if (dzKey === 'right')
                px += v;
            if (dzKey === 'up')
                py -= v;
            if (dzKey === 'down')
                py += v;
        }
        clampC();
        apply();
        raf = requestAnimationFrame(step);
    };
    const dzStop = () => { dzKey = null; phys = null; cancelAnimationFrame(raf); };
    const dzReset = () => {
        dzStop();
        z = 1;
        px = 960;
        py = 540;
        mode = 'zoom';
        renderHint();
        video.classList.add('dz-reset');
        still.classList.add('dz-reset');
        apply();
        window.setTimeout(() => { video.classList.remove('dz-reset'); still.classList.remove('dz-reset'); }, 400);
    };
    const stopAll = () => { stopMove(); dzStop(); };
    const offRelease = controls ? onRelease((k) => { if (k === phys)
        stopAll(); }) : null;
    return {
        el,
        onKey(k, info) {
            if (k === 'back') {
                stopAll();
                nav.back();
                return true;
            }
            if (!controls)
                return true;
            if (k === 'ok') {
                stopAll();
                if (info && info.long) {
                    if (ptzCam)
                        void ptzHome(cam.id);
                    else
                        dzReset();
                }
                else {
                    mode = mode === 'move' ? 'zoom' : 'move';
                    renderHint();
                }
                return true;
            }
            const e = effective(k);
            if (!e)
                return true;
            if (phys === k)
                return true;
            stopAll();
            phys = k;
            if (ptzCam) {
                held = e;
                tick = 0;
                el.classList.add('ptz-moving');
                send();
                timer = window.setInterval(send, 250);
            }
            else if (e === 'chup' || z > 1.01) {
                dzKey = e;
                last = performance.now();
                raf = requestAnimationFrame(step);
            }
            else
                phys = null;
            return true;
        },
        destroy() { stopAll(); offRelease?.(); clearTimeout(pillT); player?.stop(); holdIdle(false); },
    };
}
