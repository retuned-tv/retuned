import { h, Screen, nav, fmtTime, holdIdle } from '../core';
import { direct, perf, type Camera } from '../api';
import { playMse, prepVideo, type Player } from '../ui/video';
import { cameraFullscreen } from './player';
const COLS = 3;
export function cameraWallScreen(cams: Camera[]): Screen {
    const el = h('div', 'screen camwall');
    const header = h('div', 'header');
    const brand = h('div', 'brand');
    brand.append(h('span', 'brand-logo', 'RETUNED'), h('span', 'brand-room', 'Cameras'));
    const right = h('div', 'header-right');
    const clock = h('span', 'header-clock');
    right.append(clock);
    header.append(brand, right);
    const grid = h('div', 'cw-grid');
    el.append(header, grid);
    const list = cams.slice(0, 6);
    let focus = 0, live = false;
    const players: (Player | null)[] = list.map(() => null);
    const tiles = list.map((cam) => {
        const t = h('div', 'cw-tile' + (cam.portrait ? ' portrait' : ''));
        const still = h('div', 'cw-still');
        const blur = h('div', 'cw-blur');
        const video = h('video', 'cw-video') as HTMLVideoElement;
        prepVideo(video);
        video.muted = true;
        const label = h('div', 'cw-label', cam.name);
        const badge = h('div', 'cw-badge', cam.online === false ? 'Offline' : '');
        const media = h('div', 'cw-media');
        media.append(blur, still, video, h('div', 'cw-sheen'), label, badge);
        t.append(media);
        grid.appendChild(t);
        return { t, still, blur, video, badge, cam };
    });
    const LIVE_MAX = perf.lite ? 1 : 4;
    let order: number[] = tiles.map((_, i) => i);
    const loadStill = (x: typeof tiles[number]) => {
        if (!x.cam.previewUrl)
            return;
        const url = `${x.cam.previewUrl}?t=${Date.now()}`;
        const img = new Image();
        img.decoding = 'async';
        img.onload = () => { const u = `url("${url}")`; x.still.style.backgroundImage = u; if (!x.blur.style.backgroundImage)
            x.blur.style.backgroundImage = u; };
        img.src = url;
    };
    const isLive = (i: number) => players[i] != null;
    function goLive(i: number) {
        const x = tiles[i];
        if (!x.cam.mseUrl || isLive(i))
            return;
        x.video.style.opacity = '0';
        const p = playMse(x.video, direct(x.cam.mseUrl), {
            onPlaying: () => { if (players[i] !== p)
                return; x.video.style.opacity = '1'; x.badge.textContent = 'LIVE'; x.badge.classList.add('live'); },
            onFail: () => { if (players[i] === p)
                dropLive(i); },
        });
        players[i] = p;
        x.video.onerror = () => { if (players[i] === p)
            dropLive(i); };
    }
    function dropLive(i: number) {
        players[i]?.stop();
        players[i] = null;
        const x = tiles[i];
        x.video.style.opacity = '0';
        x.badge.classList.remove('live');
        x.badge.textContent = x.cam.online === false ? 'Offline' : '';
    }
    function balance() {
        if (!live)
            return;
        const want = order.filter((i) => tiles[i].cam.mseUrl).slice(0, LIVE_MAX);
        tiles.forEach((_, i) => { if (isLive(i) && !want.includes(i))
            dropLive(i); });
        want.forEach(goLive);
    }
    function start() {
        if (live)
            return;
        live = true;
        tiles.forEach((x) => loadStill(x));
        balance();
    }
    function stop() {
        live = false;
        tiles.forEach((_, i) => dropLive(i));
    }
    const paintFocus = () => tiles.forEach((x, i) => x.t.classList.toggle('focused', i === focus));
    const tickClock = () => { clock.textContent = fmtTime(new Date()); };
    tickClock();
    const clockT = window.setInterval(tickClock, 10e3);
    const snapT = window.setInterval(() => { if (live)
        tiles.forEach((x, i) => { if (!isLive(i))
            loadStill(x); }); }, perf.lite ? 3000 : 1000);
    let balT = 0;
    const refocus = () => { order = [focus, ...order.filter((i) => i !== focus)]; clearTimeout(balT); balT = window.setTimeout(balance, 500); };
    paintFocus();
    start();
    holdIdle(true);
    return {
        el,
        onKey(k) {
            const rows = Math.ceil(tiles.length / COLS);
            const r = Math.floor(focus / COLS), c = focus % COLS;
            if (k === 'left' && c > 0)
                focus--;
            else if (k === 'right' && c < COLS - 1 && focus + 1 < tiles.length)
                focus++;
            else if (k === 'up' && r > 0)
                focus -= COLS;
            else if (k === 'down' && r < rows - 1 && focus + COLS < tiles.length)
                focus += COLS;
            else if (k === 'ok') {
                nav.push(cameraFullscreen(list[focus]));
                return true;
            }
            else if (k === 'back') {
                nav.back();
                return true;
            }
            paintFocus();
            refocus();
            return true;
        },
        onHide() { clearTimeout(balT); stop(); },
        onShow() { start(); },
        destroy() { clearTimeout(balT); stop(); clearInterval(clockT); clearInterval(snapT); holdIdle(false); },
    };
}
