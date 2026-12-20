import { h, Screen, nav, fmtTime, holdIdle } from '../core';
import { pods, PodEpisode, PodShow, podAudio } from '../api';
import { toast } from '../ui/toast';
import { podArt, podPalette, applyPalette } from '../ui/podstyle';
const SPEEDS = [1, 1.2, 1.5, 1.8, 2, 0.8];
const mmss = (s: number) => { s = Math.max(0, Math.floor(s || 0)); const hh = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60; return (hh ? hh + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(ss).padStart(2, '0'); };
const left = (s: number) => { s = Math.max(0, Math.round(s / 60)); return s >= 60 ? Math.floor(s / 60) + ' h ' + (s % 60) + ' min left' : s + ' min left'; };
export function podPlayer(ep: PodEpisode, show?: Partial<PodShow>, opts: {
    from?: string;
} = {}): Screen {
    const el = h('div', 'screen podp');
    const showArt = show?.artworkUrl || ep.artworkUrl || '';
    const art = ep.imageUrl || showArt;
    const bg = h('div', 'pod-bg');
    const panel = h('div', 'podp-panel pod-glass');
    const cover = h('div', 'podp-art');
    if (art)
        cover.style.backgroundImage = `url("${podArt(art)}")`;
    const info = h('div', 'podp-info');
    const eyebrow = h('div', 'podp-eyebrow', (ep.podcastTitle || show?.title || 'Podcast').toUpperCase());
    const title = h('div', 'podp-title', ep.title);
    const meta = h('div', 'podp-meta', [ep.pubDate ? new Date(ep.pubDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '', ep.durationSec ? mmss(ep.durationSec) : ''].filter(Boolean).join('  ·  '));
    const bar = h('div', 'podp-bar'), fill = h('div', 'podp-fill');
    bar.appendChild(fill);
    const times = h('div', 'podp-times'), t0 = h('span', '', '0:00'), tl = h('span', '', '');
    times.append(t0, tl);
    const row = h('div', 'podp-row');
    const pp = h('div', 'podp-pp', '▶');
    const state = h('div', 'podp-state', 'Loading…');
    const chips = h('div', 'podp-chips');
    const speedChip = h('div', 'pod-chip'), tabChip = h('div', 'pod-chip', '▼  Continue on tablet');
    chips.append(speedChip);
    row.append(pp, state, chips);
    const desc = h('div', 'podp-desc', (ep.description || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    info.append(eyebrow, title, meta, bar, times, row, desc);
    panel.append(cover, info);
    const clock = h('div', 'podp-clock', fmtTime(new Date()));
    const hint = h('div', 'podp-hint', 'OK  Play / pause   ·   ◀  15 s   ·   ▶  30 s   ·   ▲  Speed   ·   Back  Save & close');
    const audio = h('audio') as HTMLAudioElement;
    audio.preload = 'auto';
    el.append(bg, panel, clock, hint, audio);
    if (opts.from)
        toast('Carrying on from ' + opts.from, ep.title);
    podPalette(showArt || art).then((p) => applyPalette(el, p));
    let speedI = Math.max(0, SPEEDS.indexOf(show?.speed || 1));
    let lastSaved = -1, done = false, handing = false;
    const save = (played?: boolean) => {
        const pos = Math.round(audio.currentTime * 1000);
        if (!played && Math.abs(pos - lastSaved) < 2000)
            return;
        lastSaved = pos;
        pods.progress(ep, pos, played);
    };
    const paint = () => {
        const d = audio.duration || ep.durationSec || 0;
        fill.style.transform = `scaleX(${d ? Math.min(1, audio.currentTime / d) : 0})`;
        t0.textContent = mmss(audio.currentTime);
        tl.textContent = d ? left((d - audio.currentTime) / SPEEDS[speedI]) + '  ·  ' + mmss(d) : '';
        speedChip.textContent = '▲  ' + SPEEDS[speedI] + '×';
        speedChip.classList.toggle('lit', SPEEDS[speedI] !== 1);
    };
    const playing = (on: boolean) => { el.classList.toggle('playing', on); pp.textContent = on ? '❚❚' : '▶'; };
    audio.addEventListener('timeupdate', paint);
    audio.addEventListener('playing', () => { state.textContent = 'Playing'; playing(true); });
    audio.addEventListener('pause', () => {
        if (!done) {
            state.textContent = 'Paused';
            playing(false);
            if (!handing)
                save();
        }
    });
    audio.addEventListener('waiting', () => { state.textContent = 'Buffering…'; });
    audio.addEventListener('ended', () => { done = true; state.textContent = 'Finished'; playing(false); save(true); toast('Finished', ep.title); });
    audio.addEventListener('error', () => { state.textContent = "Couldn't play this episode"; });
    const startAt = ep.played ? 0 : ep.positionMs > 0 ? ep.positionMs / 1000 : (show?.introSkipSec || 0);
    audio.addEventListener('loadedmetadata', () => {
        if (startAt > 0 && startAt < (audio.duration || Infinity) - 30)
            audio.currentTime = startAt;
        paint();
    }, { once: true });
    audio.src = podAudio(ep.audioUrl);
    audio.playbackRate = SPEEDS[speedI];
    paint();
    audio.play().catch(() => { state.textContent = 'Press OK to play'; });
    holdIdle(true);
    const saveT = window.setInterval(() => {
        if (!audio.paused)
            save();
    }, 15000);
    const clockT = window.setInterval(() => (clock.textContent = fmtTime(new Date())), 20000);
    const skip = (s: number) => { audio.currentTime = Math.max(0, Math.min((audio.duration || 1e9) - 1, audio.currentTime + s)); paint(); };
    let stopped = false;
    const stop = () => {
        if (stopped)
            return;
        stopped = true;
        clearInterval(saveT);
        clearInterval(clockT);
        holdIdle(false);
        if (!done && !handing) {
            const d = audio.duration || 0;
            save(Boolean(d && audio.currentTime > d - 30));
        }
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
    };
    let pick: number | null = null;
    const pickEl = h('div', 'podp-pick');
    pickEl.style.display = 'none';
    el.appendChild(pickEl);
    const lastPick = () => {
        try {
            return Math.max(-1, Math.min(60, +(localStorage.getItem('lf.podSleep') || 0)));
        }
        catch {
            return 0;
        }
    };
    function paintPick() {
        if (pick === null) {
            pickEl.style.display = 'none';
            return;
        }
        pickEl.style.display = '';
        pickEl.innerHTML = '';
        pickEl.append(h('div', 'podp-pick-t', 'Continue on tablet'), h('div', 'podp-pick-v', pick === -1 ? '◀   Stop when this episode ends   ▶' : pick ? '◀   ' + pick + ' min sleep timer   ▶' : '◀   No sleep timer   ▶'), h('div', 'podp-pick-h', '◀ ▶  Minutes (hold to go faster)   ·   OK  Send   ·   Back  Cancel'));
    }
    return {
        el,
        onKey(k, info) {
            if (info.repeat && k !== 'left' && k !== 'right')
                return true;
            if (k === 'back') {
                stop();
                nav.back();
                return true;
            }
            if (k === 'ok' || k === 'playpause') {
                if (audio.paused)
                    audio.play().catch(() => { });
                else
                    audio.pause();
                return true;
            }
            if (k === 'left' || k === 'right') {
                skip(k === 'left' ? -15 : 30);
                return true;
            }
            if (k === 'up') {
                speedI = (speedI + 1) % SPEEDS.length;
                audio.playbackRate = SPEEDS[speedI];
                toast('Speed ' + SPEEDS[speedI] + '×');
                paint();
                return true;
            }
            return true;
        },
        destroy: stop,
    };
}
