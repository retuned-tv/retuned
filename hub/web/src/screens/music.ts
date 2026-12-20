import { h, Screen, nav, fmtTime, holdIdle, onRelease, Key } from '../core';
import type { MusicPlaylist } from '../api';
import { musicKit, art, MK } from '../ui/musickit';
import { createAmbient } from '../ui/ambient';
export function playlistColor(id: string): string {
    let n = 0;
    for (const c of id)
        n = (n * 31 + c.charCodeAt(0)) >>> 0;
    return `hsl(${n % 360} 62% 42%)`;
}
export function playlistArt(e: HTMLElement, pl: MusicPlaylist) {
    e.style.setProperty('--st', playlistColor(pl.id));
    if (pl.artUrl) {
        e.classList.add('has-art');
        e.style.backgroundImage = `url("${pl.artUrl}")`;
        return;
    }
    const m = pl.mosaic || [];
    if (m.length >= 4 || m.length === 1) {
        const g = h('div', 'mosaic' + (m.length === 1 ? ' one' : ''));
        for (const u of m.slice(0, m.length >= 4 ? 4 : 1)) {
            const i = h('img') as HTMLImageElement;
            i.src = u;
            i.alt = '';
            g.appendChild(i);
        }
        e.classList.add('has-art');
        e.appendChild(g);
    }
    else if (m.length) {
        e.classList.add('has-art');
        e.style.backgroundImage = `url("${m[0]}")`;
    }
}
const mmss = (s: number) => { s = Math.max(0, Math.floor(s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
export function musicScreen(pl: MusicPlaylist, all: MusicPlaylist[]): Screen {
    const el = h('div', 'screen music');
    const bg = h('div', 'music-bg');
    const glow = h('div', 'radio-glow');
    const cover = h('div', 'music-cover');
    const info = h('div', 'music-info');
    const plName = h('div', 'music-pl');
    const title = h('div', 'music-title', 'Starting…');
    const artist = h('div', 'music-artist');
    const state = h('div', 'radio-state');
    const bar = h('div', 'music-bar');
    const fill = h('div', 'music-fill');
    bar.appendChild(fill);
    const times = h('div', 'music-times');
    const clock = h('div', 'radio-clock', fmtTime(new Date()));
    const hint = h('div', 'radio-hint', 'OK  Pause / play   ·   ◀ ▶  Track (hold to scrub)   ·   CH ▲▼  Playlist   ·   Back  Stop');
    const scrubTag = h('div', 'music-scrub');
    info.append(plName, title, artist, bar, times, state);
    bar.appendChild(scrubTag);
    const amb = createAmbient();
    el.append(bg, glow, cover, info, clock, hint, amb.el);
    let m: MK = null, cur = pl, alive = true;
    holdIdle(true);
    const AMBIENT_MS = 2 * 60e3;
    let ambT = 0, ambOn = false;
    const wake = () => { if (ambOn) {
        ambOn = false;
        amb.stop();
        el.classList.remove('ambient-on');
    } clearTimeout(ambT); ambT = window.setTimeout(() => { if (!alive)
        return; ambOn = true; el.classList.add('ambient-on'); amb.start(); }, AMBIENT_MS); };
    wake();
    let pressed: Key | null = null, pressedAt = 0, scrub: {
        target: number;
        dur: number;
    } | null = null, holdT = 0, stepT = 0;
    const HOLD_MS = 450;
    const showScrub = () => {
        if (!scrub)
            return;
        fill.style.transform = `scaleX(${scrub.dur ? scrub.target / scrub.dur : 0})`;
        times.textContent = mmss(scrub.target) + '  /  ' + mmss(scrub.dur);
        scrubTag.textContent = (pressed === 'right' ? '▶▶ ' : '◀◀ ') + mmss(scrub.target);
        scrubTag.style.left = (scrub.dur ? (scrub.target / scrub.dur) * 100 : 0) + '%';
    };
    const scrubStep = () => {
        if (!m || !pressed)
            return;
        const held = Date.now() - pressedAt, dur = m.currentPlaybackDuration || 0;
        if (!scrub) {
            scrub = { target: m.currentPlaybackTime || 0, dur };
            el.classList.add('scrubbing');
        }
        const step = held > 4000 ? 8 : held > 2000 ? 4 : 2;
        scrub.target = Math.max(0, Math.min(dur ? dur - 1 : 0, scrub.target + (pressed === 'right' ? step : -step)));
        showScrub();
    };
    const endHold = () => { clearTimeout(holdT); clearInterval(stepT); };
    const offRelease = onRelease((k) => {
        if (k !== pressed)
            return;
        endHold();
        const s = scrub;
        pressed = null;
        scrub = null;
        el.classList.remove('scrubbing');
        if (!m)
            return;
        if (s)
            m.seekToTime(s.target).catch(() => { });
        else if (k === 'right')
            m.skipToNextItem().catch(() => { });
        else
            (m.currentPlaybackTime > 5 ? m.seekToTime(0) : m.skipToPreviousItem()).catch(() => { });
    });
    const tick = window.setInterval(() => {
        clock.textContent = fmtTime(new Date());
        if (!m || scrub)
            return;
        const t = m.currentPlaybackTime || 0, d = m.currentPlaybackDuration || 0;
        fill.style.transform = `scaleX(${d ? Math.min(1, t / d) : 0})`;
        times.textContent = d ? mmss(t) + '  /  ' + mmss(d) : '';
    }, 500);
    const paintItem = () => {
        const it = m && m.nowPlayingItem;
        if (!it)
            return;
        title.textContent = it.title || '';
        artist.textContent = [it.artistName, it.albumName].filter(Boolean).join('  ·  ');
        const a = art(it.artwork, 900);
        amb.setTrack(it.title || '', it.artistName || '', art(it.artwork, 300), playlistColor(cur.id));
        if (a) {
            cover.style.backgroundImage = `url("${a}")`;
            bg.style.backgroundImage = `url("${art(it.artwork, 300)}")`;
        }
    };
    const paintState = () => {
        if (!m)
            return;
        const s = m.playbackState, S = (window as MK).MusicKit.PlaybackStates;
        el.classList.toggle('playing', s === S.playing);
        el.classList.toggle('paused', s === S.paused);
        amb.setPlaying(s !== S.paused && s !== S.stopped);
        state.textContent = s === S.playing ? 'Playing' : s === S.paused ? 'Paused' : s === S.loading || s === S.waiting || s === S.stalled ? 'Loading…' : '';
    };
    const onItem = () => paintItem();
    const onState = () => paintState();
    const onErr = () => { state.textContent = "Apple Music hit a snag - press OK to try again"; };
    const start = async (p: MusicPlaylist) => {
        cur = p;
        el.style.setProperty('--st', playlistColor(p.id));
        plName.textContent = p.name;
        title.textContent = 'Starting…';
        artist.textContent = '';
        const first = p.artUrl || (p.mosaic && p.mosaic[0]) || null;
        cover.style.backgroundImage = first ? `url("${first}")` : '';
        bg.style.backgroundImage = first ? `url("${first}")` : '';
        try {
            m = await musicKit();
            if (!alive)
                return;
            m.removeEventListener('nowPlayingItemDidChange', onItem);
            m.removeEventListener('playbackStateDidChange', onState);
            m.removeEventListener('mediaPlaybackError', onErr);
            m.addEventListener('nowPlayingItemDidChange', onItem);
            m.addEventListener('playbackStateDidChange', onState);
            m.addEventListener('mediaPlaybackError', onErr);
            await m.setQueue({ playlist: p.id });
            if (!alive)
                return;
            await m.play();
            paintItem();
            paintState();
        }
        catch (e) {
            title.textContent = "Couldn't start " + p.name;
            state.textContent = (e as Error)?.message || String(e);
        }
    };
    start(pl);
    const stop = () => {
        alive = false;
        clearInterval(tick);
        holdIdle(false);
        offRelease();
        endHold();
        clearTimeout(ambT);
        amb.stop();
        if (m) {
            m.removeEventListener('nowPlayingItemDidChange', onItem);
            m.removeEventListener('playbackStateDidChange', onState);
            m.removeEventListener('mediaPlaybackError', onErr);
            try {
                m.stop();
            }
            catch { }
        }
    };
    return {
        el,
        onKey(k, info) {
            if (ambOn) {
                wake();
                return true;
            }
            wake();
            if (k === 'back') {
                stop();
                nav.back();
                return true;
            }
            if (!m)
                return true;
            if (k === 'ok' || k === 'playpause') {
                if (m.isPlaying)
                    m.pause();
                else
                    m.play().catch(() => start(cur));
                return true;
            }
            if (k === 'left' || k === 'right') {
                if (pressed === k)
                    return true;
                endHold();
                pressed = k;
                pressedAt = Date.now();
                scrub = null;
                holdT = window.setTimeout(() => { scrubStep(); stepT = window.setInterval(scrubStep, 150); }, HOLD_MS);
                return true;
            }
            if (k === 'chup' || k === 'chdown') {
                const i = all.findIndex((p) => p.id === cur.id);
                const n = all[(i + (k === 'chup' ? 1 : -1) + all.length) % all.length];
                if (n && n.id !== cur.id)
                    start(n);
                return true;
            }
            return true;
        },
        destroy: stop,
    };
}
