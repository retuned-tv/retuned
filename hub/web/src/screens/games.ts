import { h, Screen, nav } from '../core';
import { HUB, ROOM, viaProxy, gamesName, gamesMark } from '../api';
import { startIntent, LaunchSpec } from '../bridge';
import { toast } from '../ui/toast';
import { wakeCountdown } from '../ui/wakecountdown';
import { launchSplash } from '../ui/launchsplash';
interface Game {
    id: string;
    title: string;
    system: string;
    bucket: string;
    collections?: string[];
    desc?: string;
    year?: string;
    developer?: string;
    coverUrl: string;
    screenshotUrl: string;
    previewUrl?: string | null;
    available: boolean;
    wakeable?: boolean;
    wakeHost?: string | null;
    playVia: string | null;
    unavailableReason: string | null;
    plays?: number;
    lastPlayed?: number;
    pcInUse?: {
        title: string;
        where: string | null;
        thisGame: boolean;
        pc?: string;
    } | null;
}
const PC_NAME: Record<string, string> = { 'pc': 'Gaming PC', gamesroom: 'the games room PC' };
const pcOf = (g: Game) => { const k = g.playVia || g.wakeHost || ''; return PC_NAME[k] ? k : null; };
const pcName = (g: Game) => PC_NAME[pcOf(g) || 'pc'];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const inUseText = (u: {
    title: string;
    where: string | null;
    pc?: string;
}) => cap(u.pc || 'Gaming PC') + ' is in use' + (u.where ? ' in ' + u.where : '') + ' – ' + u.title;
interface Shelf {
    title: string;
    items: Game[];
}
interface GamesResp {
    rows: Shelf[];
    collections: Shelf[];
    count: number;
    pcWakeSec?: number;
    hosts: Record<string, {
        available: boolean;
        label: string;
        reason: string | null;
    }>;
}
interface Row {
    title: string;
    kind: 'land' | 'top10';
    items: Game[];
}
const SYS: Record<string, string> = { arcade: 'ARCADE', psx: 'PS1', ps2: 'PS2', ps3: 'PS3', psp: 'PSP', n64: 'N64', snes: 'SNES', nes: 'NES',
    megadrive: 'MEGA DRIVE', segacd: 'MEGA-CD', saturn: 'SATURN', dreamcast: 'DREAMCAST', naomi: 'NAOMI', gba: 'GBA', ngpc: 'NEO GEO POCKET', gamecube: 'GAMECUBE', wii: 'WII',
    teknoparrot: 'MODERN ARCADE', switch: 'SWITCH', switch2: 'SWITCH 2' };
const MODERN = 'Modern Arcade';
const SERIES = ['Ridge Racer', 'Tekken', 'Metal Slug', 'Streets of Rage', 'Final Fight', 'Mario', 'Street Fighter', 'Galaga', '194X', 'Sega Arcade Racers'];
const img = (u: string) => viaProxy(HUB + u);
const thumb = (u: string, w: number) => img(u + (u.includes('?') ? '&' : '?') + 'w=' + w);
const sys = (g: Game) => SYS[g.system] || g.system.toUpperCase();
const sortKey = (t: string) => t.replace(/^the\s+/i, '').toLowerCase();
const byYear = (a: Game, b: Game) => (a.year || '9999').localeCompare(b.year || '9999') || a.title.localeCompare(b.title);
const byYearDesc = (a: Game, b: Game) => (b.year || '0000').localeCompare(a.year || '0000') || a.title.localeCompare(b.title);
const NEWEST_FIRST = new Set(['Mario']);
const LAND_W = 400, LAND_STEP = 424, TOP_STEP = 340, ROW_H = 330, AZ_COLS = 6, AZ_STEP_Y = 360;
export function gamesScreen(): Screen {
    const el = h('div', 'screen nfx');
    const bgA = h('div', 'nfx-bg'), bgB = h('div', 'nfx-bg');
    const vid = document.createElement('video');
    vid.className = 'nfx-vid';
    vid.muted = true;
    vid.loop = true;
    vid.playsInline = true;
    el.append(bgA, bgB, vid, h('div', 'nfx-scrim-l'), h('div', 'nfx-scrim-b'));
    const brand = h('div', 'nfx-brand');
    brand.append(h('span', undefined, gamesMark()[0]), h('span', 'nfx-brand-b', gamesMark()[1]));
    const status = h('div', 'nfx-status');
    const hero = h('div', 'nfx-hero');
    const tag = h('div', 'nfx-tag'), title = h('div', 'nfx-title'), meta = h('div', 'nfx-meta'), desc = h('div', 'nfx-desc');
    const btns = h('div', 'nfx-btns');
    const bPlay = h('div', 'nfx-btn play', '▶  Play'), bAZ = h('div', 'nfx-btn', 'All games A–Z');
    btns.append(bPlay, bAZ);
    hero.append(tag, title, meta, desc, btns);
    const view = h('div', 'nfx-view');
    const content = h('div', 'nfx-content');
    view.appendChild(content);
    const az = h('div', 'nfx-az');
    const azHead = h('div', 'nfx-az-head');
    const azGrid = h('div', 'nfx-az-grid');
    az.append(azHead, azGrid);
    el.append(brand, status, hero, view, az);
    let data: GamesResp | null = null, rows: Row[] = [], ri = 0, col: number[] = [], sig = '';
    let zone: 'rows' | 'hero' | 'az' = 'rows', hb = 0, azi = 0, azList: Game[] = [];
    let shown: Game | null = null, busy = false, alive = true;
    let front = bgA, bgUrl = '', swapT = 0, vidT = 0;
    function setBg(u: string) {
        if (u === bgUrl)
            return;
        bgUrl = u;
        const back = front === bgA ? bgB : bgA;
        const show = () => { if (bgUrl !== u)
            return; back.style.backgroundImage = u ? `url("${u}")` : ''; back.classList.add('in'); front.classList.remove('in'); front = back; };
        if (u) {
            const im = new Image();
            im.onload = show;
            im.onerror = show;
            im.src = u;
        }
        else
            show();
    }
    function stopVid() { clearTimeout(vidT); vid.classList.remove('in'); try {
        vid.pause();
    }
    catch { } vid.removeAttribute('src'); vid.load(); }
    function feature(g: Game | null) {
        if (!g || g === shown)
            return;
        const key = (x: Game) => x.id + '|' + x.available + '|' + (x.pcInUse ? x.pcInUse.title + x.pcInUse.thisGame : '');
        if (shown && key(shown) === key(g)) {
            shown = g;
            return;
        }
        shown = g;
        clearTimeout(swapT);
        stopVid();
        tag.innerHTML = '';
        const s = (g.collections || []).find((c) => SERIES.includes(c));
        tag.append(h('span', 'nfx-chip sys', sys(g)));
        if (s)
            tag.append(h('span', 'nfx-chip', s.toUpperCase() + ' SERIES'));
        if (pcOf(g))
            tag.append(h('span', 'nfx-chip pc', 'STREAMS FROM ' + pcName(g).replace(/^the /, '').toUpperCase()));
        if (g.pcInUse)
            tag.append(h('span', 'nfx-chip busy', g.pcInUse.thisGame ? 'PLAYING NOW' : 'PC IN USE'));
        if (!g.available)
            tag.append(h('span', 'nfx-chip bad', 'UNAVAILABLE'));
        title.textContent = g.title;
        title.className = 'nfx-title' + (g.title.length > 30 ? ' vlong' : g.title.length > 18 ? ' long' : '');
        meta.textContent = [g.year, g.developer, g.bucket, g.plays ? `Played ${g.plays}×` : ''].filter(Boolean).join('   ·   ');
        desc.textContent = g.pcInUse ? inUseText(g.pcInUse) + '. Only one game can stream from ' + pcName(g) + ' at a time.'
            : g.available ? (g.desc || '') : (g.unavailableReason || 'Not available right now');
        bPlay.classList.toggle('off', !g.available || Boolean(g.pcInUse));
        swapT = window.setTimeout(() => setBg(img(g.screenshotUrl)), 220);
        if (g.previewUrl)
            vidT = window.setTimeout(() => {
                if (shown !== g)
                    return;
                vid.src = img(g.previewUrl!);
                vid.oncanplay = () => { if (shown === g)
                    vid.classList.add('in'); };
                vid.play().catch(() => { });
            }, 2200);
    }
    function makeRows(d: GamesResp): Row[] {
        const all = new Map<string, Game>();
        d.rows.forEach((r) => r.items.forEach((g) => all.set(g.id, g)));
        const games = [...all.values()];
        const out: Row[] = [];
        const cont = games.filter((g) => g.lastPlayed).sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0)).slice(0, 10);
        if (cont.length)
            out.push({ title: 'Continue playing', kind: 'land', items: cont });
        const top = games.filter((g) => g.plays).sort((a, b) => (b.plays || 0) - (a.plays || 0) || (b.lastPlayed || 0) - (a.lastPlayed || 0)).slice(0, 10);
        if (top.length >= 3)
            out.push({ title: 'Top 10 in ' + gamesName(), kind: 'top10', items: top });
        const inSeries = new Set<string>();
        for (const s of SERIES) {
            const c = d.collections.find((x) => x.title === s);
            if (c && c.items.length > 1) {
                out.push({ title: s, kind: 'land', items: [...c.items].sort(NEWEST_FIRST.has(s) ? byYearDesc : byYear) });
                c.items.forEach((g) => inSeries.add(g.id));
            }
        }
        const ma = d.collections.find((x) => x.title === MODERN);
        if (ma && ma.items.length) {
            const order = ['Driving', 'Fighting', 'Side-scrollers', 'Platformers', "Shoot 'em ups"];
            const rank = (g: Game) => { const i = order.indexOf(g.bucket || ''); return i < 0 ? 99 : i; };
            out.push({ title: MODERN, kind: 'land', items: [...ma.items].sort((a, b) => rank(a) - rank(b) || byYear(a, b)) });
            ma.items.forEach((g) => inSeries.add(g.id));
        }
        const pc = games.filter((g) => (Boolean(pcOf(g)) || g.system === 'ps3' || g.system === 'gamecube' || g.system === 'wii') && !inSeries.has(g.id));
        if (pc.length) {
            out.push({ title: 'Next-gen on ' + (pc.some((g) => pcOf(g) === 'gamesroom') ? 'the Games PC' : 'Gaming PC'), kind: 'land', items: pc.sort(byYear) });
            pc.forEach((g) => inSeries.add(g.id));
        }
        for (const r of d.rows) {
            const rest = r.items.filter((g) => !inSeries.has(g.id)).sort((a, b) => sortKey(a.title).localeCompare(sortKey(b.title)));
            if (rest.length)
                out.push({ title: 'More ' + r.title.toLowerCase(), kind: 'land', items: rest });
        }
        azList = games.sort((a, b) => sortKey(a.title).localeCompare(sortKey(b.title)));
        return out;
    }
    function tile(g: Game, kind: Row['kind'], n: number): HTMLElement {
        if (kind === 'top10') {
            const t = h('div', 'nfx-top');
            t.append(h('div', 'nfx-num', String(n + 1)));
            const c = h('div', 'nfx-topcover' + (g.available ? '' : ' off'));
            const im = h('img') as HTMLImageElement;
            im.alt = '';
            im.decoding = 'async';
            im.src = thumb(g.coverUrl, 360);
            im.onerror = () => { im.style.visibility = 'hidden'; };
            c.appendChild(im);
            t.appendChild(c);
            return t;
        }
        const t = h('div', 'nfx-tile' + (g.available ? '' : ' off'));
        const shot = h('img', 'nfx-tile-img') as HTMLImageElement;
        shot.alt = '';
        shot.decoding = 'async';
        shot.src = thumb(g.screenshotUrl, 480);
        shot.onerror = () => {
            shot.onerror = null;
            shot.src = thumb(g.coverUrl, 480);
            shot.classList.add('cover');
            const blur = h('div', 'nfx-tile-blur');
            blur.style.backgroundImage = `url("${thumb(g.coverUrl, 120)}")`;
            t.insertBefore(blur, shot);
        };
        t.append(shot, h('div', 'nfx-tile-sys', sys(g)), h('div', 'nfx-tile-title', g.title));
        if (pcOf(g))
            t.appendChild(h('div', 'nfx-tile-pc' + (g.pcInUse ? ' busy' : ''), g.pcInUse ? (g.pcInUse.thisGame ? 'PLAYING NOW' : 'PC IN USE') : pcOf(g) === 'gamesroom' ? 'GAMES PC' : 'Gaming PC'));
        return t;
    }
    function build(d: GamesResp) {
        const next = makeRows(d);
        const s2 = JSON.stringify(next.map((r) => [r.title, r.items.map((g) => g.id + (g.available ? 1 : 0) + (g.previewUrl ? 1 : 0) + (g.pcInUse ? (g.pcInUse.thisGame ? 2 : 1) : 0))]));
        rows = next;
        if (s2 === sig) {
            paint();
            return;
        }
        sig = s2;
        ri = Math.min(ri, Math.max(0, rows.length - 1));
        content.innerHTML = '';
        rows.forEach((r, i) => {
            col[i] = Math.max(0, Math.min(col[i] || 0, r.items.length - 1));
            const row = h('div', 'nfx-row ' + r.kind);
            row.style.height = ROW_H + 'px';
            row.appendChild(h('div', 'nfx-row-title', r.title));
            const track = h('div', 'nfx-track');
            r.items.forEach((g, k) => track.appendChild(tile(g, r.kind, k)));
            row.appendChild(track);
            content.appendChild(row);
        });
        paint();
    }
    const cur = (): Game | null => rows[ri]?.items[col[ri] || 0] || null;
    function paint() {
        el.classList.toggle('hero-mode', zone === 'hero');
        bPlay.classList.toggle('focused', zone === 'hero' && hb === 0);
        bAZ.classList.toggle('focused', zone === 'hero' && hb === 1);
        content.style.transform = `translateY(${-ri * ROW_H}px)`;
        content.querySelectorAll('.nfx-row').forEach((r, i) => {
            r.classList.toggle('active', i === ri);
            r.classList.toggle('above', i < ri);
            const step = rows[i]?.kind === 'top10' ? TOP_STEP : LAND_STEP, j = col[i] || 0;
            (r.querySelector('.nfx-track') as HTMLElement).style.transform = `translateX(${-Math.max(0, j - 1) * step}px)`;
            r.querySelectorAll('.nfx-track > *').forEach((c, k) => c.classList.toggle('focused', zone === 'rows' && i === ri && k === j));
        });
        if (zone !== 'az')
            feature(cur());
        status.textContent = data ? `${data.count} games  ·  ${data.hosts.server?.available ? 'Server ready' : 'Server offline'}  ·  ${data.hosts.gamesroom ? 'Games PC' : 'Gaming PC'} ${(data.hosts.gamesroom || data.hosts['pc'])?.available ? 'ready' : 'off'}` : '';
    }
    function openAZ() {
        zone = 'az';
        az.classList.add('in');
        stopVid();
        azHead.innerHTML = '';
        azHead.append(h('span', 'nfx-az-t', 'All games A–Z'), h('span', 'nfx-az-n', azList.length + ' games  ·  OK play  ·  Back close'));
        azGrid.innerHTML = '';
        azList.forEach((g) => {
            const c = h('div', 'nfx-az-card' + (g.available ? '' : ' off'));
            const im = h('img') as HTMLImageElement;
            im.alt = '';
            im.decoding = 'async';
            im.loading = 'lazy';
            im.src = thumb(g.coverUrl, 360);
            im.onerror = () => { im.remove(); };
            c.append(im, h('div', 'nfx-az-sys', sys(g)), h('div', 'nfx-az-title', g.title));
            azGrid.appendChild(c);
        });
        paintAZ();
    }
    function paintAZ() {
        azi = Math.max(0, Math.min(azi, azList.length - 1));
        azGrid.querySelectorAll('.nfx-az-card').forEach((c, k) => c.classList.toggle('focused', k === azi));
        azGrid.style.transform = `translateY(${-Math.max(0, Math.floor(azi / AZ_COLS) - 1) * AZ_STEP_Y}px)`;
    }
    function closeAZ() { zone = 'rows'; az.classList.remove('in'); shown = null; paint(); }
    async function load() {
        try {
            const r = await fetch(HUB + '/api/games?room=' + encodeURIComponent(ROOM), { cache: 'no-store' });
            const d = (await r.json()) as GamesResp;
            if (!alive)
                return;
            data = d;
            build(d);
        }
        catch {
            if (!data) {
                title.textContent = gamesName();
                desc.textContent = 'Couldn’t reach the [re]tuned hub';
            }
        }
    }
    async function play(g: Game | null) {
        if (!g || busy)
            return;
        if (!g.available && !g.wakeable) {
            toast(g.title, g.unavailableReason || 'Not available right now');
            return;
        }
        if (g.pcInUse) {
            toast(g.title, inUseText(g.pcInUse) + '. Try again when they’ve finished.');
            return;
        }
        const cd = !g.available ? wakeCountdown('Waking ' + pcName(g), g.title + ' starts automatically', data?.pcWakeSec || 70) : null;
        busy = true;
        el.classList.add('launching');
        stopVid();
        const via = pcOf(g) ? 'Streaming from ' + pcName(g) : 'Streaming from the Games server';
        let sp = cd ? null : launchSplash(g.title, img(g.coverUrl), img(g.screenshotUrl || g.coverUrl), 'Connecting…');
        try {
            const r = await fetch(HUB + '/api/games/play/' + g.id + '?room=' + encodeURIComponent(ROOM), { method: 'POST' });
            const p = (await r.json()) as {
                ok: boolean;
                error?: string;
                launch?: LaunchSpec;
            };
            cd?.close(p.ok ? 'Ready' : undefined);
            if (!p.ok || !p.launch) {
                if (sp)
                    sp.fail(p.error || 'Couldn’t start it');
                else
                    toast(g.title, p.error || 'Couldn’t start it');
                return;
            }
            if (!sp)
                sp = launchSplash(g.title, img(g.coverUrl), img(g.screenshotUrl || g.coverUrl), via);
            sp.status(via);
            startIntent(p.launch, 'Moonlight');
        }
        catch {
            cd?.close();
            if (sp)
                sp.fail('Couldn’t reach the [re]tuned hub');
            else
                toast(g.title, 'Couldn’t reach the [re]tuned hub');
        }
        finally {
            setTimeout(() => { busy = false; el.classList.remove('launching'); }, 2500);
        }
    }
    void load();
    const poll = window.setInterval(() => { if (document.visibilityState === 'visible')
        void load(); }, 12e3);
    return {
        el,
        onKey(k) {
            if (zone === 'az') {
                if (k === 'back') {
                    closeAZ();
                    return true;
                }
                if (k === 'left') {
                    if (azi % AZ_COLS) {
                        azi--;
                        paintAZ();
                    }
                    return true;
                }
                if (k === 'right') {
                    if (azi % AZ_COLS < AZ_COLS - 1 && azi < azList.length - 1) {
                        azi++;
                        paintAZ();
                    }
                    return true;
                }
                if (k === 'up') {
                    if (azi >= AZ_COLS) {
                        azi -= AZ_COLS;
                        paintAZ();
                    }
                    return true;
                }
                if (k === 'down') {
                    if (azi + AZ_COLS < azList.length) {
                        azi += AZ_COLS;
                        paintAZ();
                    }
                    return true;
                }
                if (k === 'ok') {
                    void play(azList[azi]);
                    return true;
                }
                return true;
            }
            if (k === 'back') {
                if (zone === 'hero') {
                    zone = 'rows';
                    paint();
                    return true;
                }
                nav.back();
                return true;
            }
            if (zone === 'hero') {
                if (k === 'left') {
                    hb = 0;
                    paint();
                    return true;
                }
                if (k === 'right') {
                    hb = 1;
                    paint();
                    return true;
                }
                if (k === 'down') {
                    zone = 'rows';
                    paint();
                    return true;
                }
                if (k === 'ok') {
                    if (hb === 0)
                        void play(shown);
                    else
                        openAZ();
                    return true;
                }
                return true;
            }
            const r = rows[ri];
            if (!r) {
                if (k === 'up') {
                    zone = 'hero';
                    paint();
                }
                return true;
            }
            const j = col[ri] || 0;
            if (k === 'left') {
                if (j > 0) {
                    col[ri] = j - 1;
                    paint();
                }
                return true;
            }
            if (k === 'right') {
                if (j < r.items.length - 1) {
                    col[ri] = j + 1;
                    paint();
                }
                return true;
            }
            if (k === 'up') {
                if (ri > 0) {
                    ri--;
                    paint();
                }
                else {
                    zone = 'hero';
                    hb = 0;
                    paint();
                }
                return true;
            }
            if (k === 'down') {
                if (ri < rows.length - 1) {
                    ri++;
                    paint();
                }
                return true;
            }
            if (k === 'ok') {
                void play(cur());
                return true;
            }
            return true;
        },
        onShow() { shown = null; void load(); },
        destroy() { alive = false; clearInterval(poll); clearTimeout(swapT); stopVid(); },
    };
}
