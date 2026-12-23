import { startUpdateCheck } from './ui/update';
import { remoteFindSearch } from './screens/find';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import './styles.css';
import './applemusic.css';
import './neon.css';
import { h, nav, stage, setIdle, idlePause, idleResume } from './core';
import { podPlayer } from './screens/podplayer';
import { api, events, Bootstrap, Guide, perf, reminderOne, ROOM, HUB, brandName, brandEl } from './api';
import { remoteMusicSearch, remoteMusicPlay } from './screens/applemusic';
import { openCatchup } from './bridge';
import { fmtTime } from './core';
import { liveFullscreen } from './screens/player';
import { switchInput } from './ui/panels';
import { homeScreen } from './screens/home';
import { screensaver } from './screens/screensaver';
import { showPip, pipBody, closePip, closeStalePip } from './ui/pip';
import { livePick, livePip, camPick, camPip } from './livepip';
import { ringPip } from './ui/ringpip';
import { toggleQuickChannels } from './ui/quickchannels';
import { toast } from './ui/toast';
import { amazonUpdate, amazonInit } from './ui/amazon';
import { cameraFullscreen } from './screens/player';
import { playYouTube, playPlex } from './bridge';
const qs = new URLSearchParams(location.search);
async function pipOnly(camId: string, kind: 'doorbell' | 'person', seenOn?: string | null) {
    document.documentElement.classList.add('pip-only');
    try {
        const b = await api.bootstrap();
        const cam = b.cameras.find((c) => c.id === camId) || b.cameras.find((c) => c.isDoorbell) || b.cameras[0];
        if (!cam)
            return;
        const body = pipBody(cam, kind, seenOn);
        body.el.classList.add('in', 'standalone');
        document.body.appendChild(body.el);
    }
    catch { }
}
function playSting(splash: HTMLElement, force = false): Promise<void> {
    const land = () => splash.classList.add('landed');
    let off = false;
    try {
        off = localStorage.getItem('lfx.bootSound') === 'off' || (!force && sessionStorage.getItem('lfx.stingPlayed') === '1');
    }
    catch { }
    return new Promise<void>((done) => {
        let ended = false;
        const finish = () => { if (ended)
            return; ended = true; try {
            sessionStorage.setItem('lfx.stingPlayed', '1');
        }
        catch { } land(); setTimeout(done, 650); };
        const quiet = () => { (window as any).__sting = 'quiet'; splash.style.setProperty('--sting', '1.1s'); requestAnimationFrame(() => splash.classList.add('drawing')); setTimeout(finish, 1100); };
        if (off)
            return quiet();
        const a = new Audio('boot-sting.m4a');
        a.volume = 0.9;
        const cap = setTimeout(finish, 6500);
        a.onended = () => { (window as any).__sting = 'ended'; clearTimeout(cap); finish(); };
        a.onerror = () => { clearTimeout(cap); quiet(); };
        a.onloadedmetadata = () => splash.style.setProperty('--sting', `${Math.min(a.duration || 3, 6)}s`);
        a.play().then(() => { (window as any).__sting = 'playing'; requestAnimationFrame(() => splash.classList.add('drawing')); })
            .catch(() => { clearTimeout(cap); quiet(); });
    });
}
(window as any).__retunedWake = () => {
    if (document.querySelector('.splash'))
        return;
    const splash = h('div', 'splash splash-wake');
    splash.append(h('div', 'splash-glow'), brandEl('splash-logo'));
    stage.appendChild(splash);
    playSting(splash, true).then(() => { splash.classList.add('out'); setTimeout(() => splash.remove(), 700); });
};
let fgSince = 0;
(window as any).__retunedPause = () => { idlePause(); fgSince = Infinity; };
(window as any).__retunedResume = () => { idleResume(); closeStalePip(); fgSince = Date.now(); };
(window as any).__retunedSleep = () => {
    closePip();
    try {
        nav.home();
    }
    catch { }
    try {
        (window as any).MusicKit?.getInstance?.()?.stop?.();
    }
    catch { }
    document.querySelectorAll('video, audio').forEach(m => { try {
        (m as HTMLMediaElement).pause();
    }
    catch { } });
};
let lastPodcast = '';
function podcastHandoff(ev: any, fromShell = false) {
    if (!fromShell && document.visibilityState !== 'visible')
        return;
    const key = (ev.at || '') + '|' + (ev.ep && ev.ep.guid);
    if (key === lastPodcast)
        return;
    lastPodcast = key;
    try {
        (window as any).MusicKit?.getInstance?.()?.pause?.();
    }
    catch { }
    const scr = podPlayer(ev.ep, ev.show || {}, { from: ev.from || 'Podcasts' });
    if (nav.top()?.el.classList.contains('podp'))
        nav.replaceTop(scr);
    else
        nav.push(scr);
}
(window as any).__retunedPodcast = (json: string) => { try {
    podcastHandoff(JSON.parse(json), true);
}
catch { } };
async function boot() {
    const splash = h('div', 'splash');
    const logo = brandEl('splash-logo');
    splash.append(h('div', 'splash-glow'), logo);
    stage.appendChild(splash);
    const sting = playSting(splash);
    let b: Bootstrap;
    try {
        b = await api.bootstrap();
    }
    catch {
        const nat = (window as any).RetunedNative;
        splash.appendChild(h('div', 'splash-sub', "Can't reach [re]tuned hub" + (HUB ? ' at ' + HUB : '') + ' — retrying…' + (nat?.openSetup ? '  Press OK to change the hub address.' : '')));
        const t = setTimeout(() => location.reload(), 15000);
        if (nat?.openSetup)
            window.addEventListener('keydown', function onKey(e) { if (e.key === 'Enter' || e.keyCode === 23) { window.removeEventListener('keydown', onKey); clearTimeout(t); nat.openSetup(); } });
        return;
    }
    perf.lite = Boolean(b.profile.lite);
    document.body.classList.toggle('lite', perf.lite);
    let g: Guide | null = null;
    try {
        g = await api.guide();
    }
    catch { }
    const home = homeScreen(b, g);
    startUpdateCheck(() => nav.top() === home);
    nav.push(home);
    await sting;
    splash.classList.add('out');
    setTimeout(() => splash.remove(), 500);
    setInterval(async () => { try {
        b = await api.bootstrap();
        home.update(b, null);
    }
    catch { } }, 60e3);
    setInterval(async () => { try {
        g = await api.guide();
        home.update(b, g);
    }
    catch { } }, 10 * 60e3);
    if (b.profile.events !== 'own')
        amazonInit();
    events((ev) => {
        if (b.profile.events === 'own' && ev.room !== ROOM)
            return;
        if (ev.type === 'doorbell' || ev.type === 'person') {
            const cam = b.cameras.find((c) => c.id === ev.cameraId) || ev.camera;
            const fg = (window as any).RetunedNative?.inForeground ? Boolean((window as any).RetunedNative.inForeground()) : true;
            const at = Date.parse(ev.at || '') || Date.now();
            const fresh = at >= fgSince - 1000 && Date.now() - at < 30000;
            if (cam && document.visibilityState === 'visible' && fg && fresh)
                showPip(cam, ev.type, ev.seenOn);
        }
        else if (ev.type === 'music-search' && ev.q && ev.room === ROOM) {
            remoteMusicSearch(String(ev.q));
        }
        else if (ev.type === 'find-search' && ev.q && ev.room === ROOM)
            remoteFindSearch(String(ev.q));
        else if (ev.type === 'recording' && ev.title && document.visibilityState === 'visible') {
            const t = ev.state === 'started' ? '● Recording' : ev.state === 'done' ? 'Recorded' : ev.state === 'busy' ? 'Can’t record yet - all tuners busy' : ev.state === 'failed' ? 'Recording failed' : '';
            if (t)
                toast(t, ev.title + (ev.channelName ? '  ·  ' + ev.channelName : ''), 4000);
        }
        else if (ev.type === 'amazon')
            amazonUpdate(ev);
        else if (ev.type === 'toast' && ev.text)
            toast(ev.text, ev.sub || (ev.item?.year ? String(ev.item.year) : undefined));
        else if (ev.type === 'podcast-play' && ev.room === ROOM && ev.ep)
            podcastHandoff(ev);
    });
    setIdle(Math.max(1, b.profile.idleMin ?? 5) * 60e3, screensaver);
    (window as any).__retunedTvPlay = (js: string) => {
        try {
            const ev = JSON.parse(js);
            if (ev.kind === 'plex' && ev.intents) {
                toast('Playing', ev.title || 'from your phone');
                playPlex(ev.intents, ev.title || '');
            }
            else if (ev.kind === 'live' && ev.channelId)
                (window as any).__retunedWatch?.(ev.channelId);
            else if (ev.kind === 'music' && ev.id)
                remoteMusicPlay(ev);
            else if (ev.kind === 'app' && ev.link && ev.package) {
                if (openCatchup(ev.link, ev.package, ev.label || 'That app'))
                    toast('From your phone', ev.title || '');
            }
        }
        catch { }
    };
    (window as any).__retunedWatch = async (channelId: string) => {
        try {
            if (!g)
                g = await api.guide();
        }
        catch { }
        const ch = g?.channels.find((c) => c.id === channelId);
        if (!g || !ch) {
            toast("Couldn't find that channel", 'Try the TV guide');
            return;
        }
        nav.toHome();
        if (ch.live)
            nav.push(liveFullscreen(g.channels, ch.id, g.programmes));
        else if (ch.skyInput)
            switchInput(ch.skyInput, ch.skyNumber ? ch.name + ' on Sky' : 'Sky', () => undefined, ch.skyNumber);
        else
            toast(ch.name + ' isn’t on this box', 'Watch it on the TV’s own tuner');
    };
    (window as any).__retunedChannels = () => toggleQuickChannels();
    (window as any).__retunedOpenCamera = (id: string) => {
        const cam = b.cameras.find((c) => c.id === id);
        if (cam) {
            nav.toHome();
            nav.push(cameraFullscreen(cam));
        }
    };
}
async function reminderOnly(id: string) {
    document.documentElement.classList.add('pip-only');
    try {
        const r = await reminderOne(id);
        const card = h('div', 'rem-card');
        const art = h('div', 'rem-art');
        if (r.imageUrl)
            art.style.backgroundImage = `url("${r.imageUrl}")`;
        else if (r.logoUrl) {
            art.classList.add('noart');
            const big = h('img', 'rem-biglogo') as HTMLImageElement;
            big.src = r.logoUrl;
            big.alt = '';
            art.appendChild(big);
        }
        const body = h('div', 'rem-body');
        const top = h('div', 'rem-top');
        if (r.logoUrl) {
            const l = h('img', 'rem-logo') as HTMLImageElement;
            l.src = r.logoUrl;
            l.alt = '';
            top.appendChild(l);
        }
        const when = h('span', 'rem-when');
        top.append(h('span', 'rem-bell', '🔔'), when);
        const paint = () => {
            const mins = Math.round((Date.parse(r.start) - Date.now()) / 60e3);
            when.textContent = mins > 0 ? 'Starts in ' + mins + ' min  ·  ' + fmtTime(r.start) + '  ·  ' + r.channelName : 'Starting now on ' + r.channelName + '  ·  OK to watch';
        };
        paint();
        setInterval(paint, 15e3);
        body.append(top, h('div', 'rem-title', r.title), h('div', 'rem-sub', r.subtitle ? r.subtitle : 'is about to start'), h('div', 'rem-hint', 'OK  Watch   ·   Back  Dismiss'));
        card.append(art, body);
        document.body.appendChild(card);
        requestAnimationFrame(() => card.classList.add('in'));
    }
    catch { }
}
const pip = qs.get('pip');
const rem = qs.get('reminder');
if (qs.get('ringpip'))
    ringPip(qs.get('ringpip')!, qs.get('ding') === '1');
else if (qs.has('livepick'))
    livePick();
else if (qs.get('livepip'))
    livePip(qs.get('livepip')!);
else if (qs.has('campick'))
    camPick();
else if (qs.get('campip'))
    camPip(qs.get('campip')!);
else if (rem)
    reminderOnly(rem);
else if (pip)
    pipOnly(pip, (qs.get('kind') as 'doorbell' | 'person') || 'doorbell', qs.get('seen'));
else if (qs.has('screensaver')) {
    screensaver();
    setInterval(() => location.reload(), 60 * 60e3);
}
else
    boot();
