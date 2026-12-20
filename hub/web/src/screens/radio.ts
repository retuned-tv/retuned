import { h, Screen, nav, fmtTime } from '../core';
import type { Station } from '../api';
import { playHls, Player } from '../ui/video';
import { hubImg } from '../ui/recsheet';

export function radioScreen(st: Station, all: Station[]): Screen {
    const el = h('div', 'screen radio');
    const art = h('div', 'radio-art');
    const glow = h('div', 'radio-glow');
    const box = h('div', 'radio-box');
    const liveRow = h('div', 'radio-live-row');
    liveRow.append(h('div', 'radio-live', 'LIVE'));
    const name = h('div', 'radio-name', st.name);
    const tag = h('div', 'radio-tag', st.tagline || '');
    const state = h('div', 'radio-state', 'Tuning in…');
    const bars = h('div', 'radio-bars');
    for (let i = 0; i < 5; i++)
        bars.appendChild(h('i'));
    const clock = h('div', 'radio-clock', fmtTime(new Date()));
    const hint = h('div', 'radio-hint', 'OK  Pause / play   ·   ◀ ▶  Change station   ·   Back  Stop');
    box.append(liveRow, name, tag, bars, state);
    el.append(art, glow, box, clock, hint);
    const video = document.createElement('video');
    video.className = 'radio-media';
    video.preload = 'none';
    el.appendChild(video);
    let player: Player | null = null;
    let cur = st;
    const clockT = window.setInterval(() => (clock.textContent = fmtTime(new Date())), 15e3);
    const release = () => { video.pause(); video.removeAttribute('src'); video.load(); };
    const show = (s: Station) => {
        cur = s;
        el.style.setProperty('--st', s.color || '#E5482D');
        name.textContent = s.name;
        tag.textContent = s.tagline || '';
        art.style.backgroundImage = s.artUrl ? `url("${hubImg(s.artUrl)}")` : '';
    };
    const tune = (s: Station) => {
        player?.stop();
        player = null;
        show(s);
        state.textContent = 'Tuning in…';
        el.classList.remove('playing', 'paused');
        const ok = () => { state.textContent = 'On air'; el.classList.add('playing'); };
        const fail = () => { state.textContent = "Couldn't reach " + s.name + ' - try again in a moment'; el.classList.remove('playing'); };
        if (s.type === 'hls')
            player = playHls(video, s.streamUrl || '', { attempts: 4, intervalMs: 2000, onPlaying: ok, onFail: fail });
        else {
            video.src = s.streamUrl || '';
            video.addEventListener('playing', ok, { once: true });
            video.play().catch(fail);
            player = { stop() { release(); } };
        }
    };
    tune(st);
    const stop = () => { player?.stop(); player = null; clearInterval(clockT); document.body.classList.remove('on-radio'); };
    document.body.classList.add('on-radio');
    return {
        el,
        onShow() { document.body.classList.add('on-radio'); },
        onHide() { document.body.classList.remove('on-radio'); },
        onKey(k) {
            if (k === 'back') {
                stop();
                nav.back();
                return true;
            }
            if (k === 'ok' || k === 'playpause') {
                if (video.paused) {
                    video.play().catch(() => tune(cur));
                    state.textContent = 'On air';
                    el.classList.remove('paused');
                    el.classList.add('playing');
                }
                else {
                    video.pause();
                    state.textContent = 'Paused';
                    el.classList.remove('playing');
                    el.classList.add('paused');
                }
                return true;
            }
            if (k === 'left' || k === 'right' || k === 'chup' || k === 'chdown') {
                const i = all.findIndex((s) => s.id === cur.id);
                const n = all[(i + (k === 'right' || k === 'chup' ? 1 : -1) + all.length) % all.length];
                if (n && n.id !== cur.id)
                    tune(n);
                return true;
            }
            return true;
        },
        destroy: stop,
    };
}
