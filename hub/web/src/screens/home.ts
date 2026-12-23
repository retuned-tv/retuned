import { recordingsScreen } from './recordings';
import { gamesScreen } from './games';
import { findScreen } from './find';
import { radioScreen } from './radio';
import { musicScreen, playlistArt } from './music';
import { appleMusicScreen } from './applemusic';
import { h, Screen, KeyInfo, Key, nav, fmtTime, fmtMins } from '../core';
import { Bootstrap, Card, Guide, Programme, Channel, Camera, App, Station, MusicPlaylist, sized, px, api, offline, brandName, brandEl, brandPrefix, gamesName } from '../api';
import { createHero, HeroData, preload } from './hero';
import { detailsScreen } from './details';
import { guideScreen } from './guide';
import { liveTvScreen } from './livetv';
import { cameraFullscreen, liveFullscreen } from './player';
import { settingsScreen } from './settings';
import { startInPlex, switchInput } from '../ui/panels';
import { launchApp, appBanner } from '../bridge';
import { weatherScreen, wxIcon } from './weather';
import { toast } from '../ui/toast';
import { cameraWallScreen } from './camwall';
import { trendingRows, TrendRow, TrendItem } from '../api';
import { openCatchup } from '../bridge';
import { musicSigninScreen } from './musicsignin';
import { infoCardScreen } from '../ui/infocard';
import { wakeCountdown, wakeActive, setWakeTileHost, POWER_SVG, type WakeTick } from '../ui/wakecountdown';
import { pcState, pcWake, pcShutdown, PcState, ROOM } from '../api';
import { openSheet, hubImg } from '../ui/recsheet';
import { recsFeedback } from '../api';
import { isClassics, classicsSheet, playClassics } from '../ui/classics';
import { ringScreen } from './ring';
import { applyNativeProfile } from '../bridge';
type Item = {
    kind: 'media';
    key: string;
    card: Card;
} | {
    kind: 'live';
    key: string;
    prog: Programme;
    ch: Channel;
} | {
    kind: 'guide';
    key: string;
} | {
    kind: 'camera';
    key: string;
    cam: Camera;
} | {
    kind: 'ha';
    key: string;
    tile: Bootstrap['ha'][number];
} | {
    kind: 'app';
    key: string;
    app: App;
} | {
    kind: 'radio';
    key: string;
    st: Station;
} | {
    kind: 'music';
    key: string;
    pl: MusicPlaylist;
} | {
    kind: 'musicbrowse';
    key: string;
} | {
    kind: 'musicsignin';
    key: string;
} | {
    kind: 'trend';
    key: string;
    t: TrendItem;
    row: TrendRow;
};
interface Row {
    id: string;
    title: string;
    hint: string;
    items: Item[];
    cardW: number;
    cardH: number;
    visible: number;
}
const ROWS_TOP = 120, HEAD_H = 54, ROW_GAP = 22, X0 = 96, GAP = 28;
const SIZES: Record<string, [
    number,
    number,
    number
]> = { continue: [320, 142, 5], recent: [320, 142, 5], live: [416, 142, 4], cameras: [416, 142, 4], home: [272, 120, 6], apps: [272, 140, 6], radio: [320, 142, 5], music: [272, 272, 6], trending: [320, 142, 5] };
const ago = (iso: string) => { const d = Math.floor((Date.now() - Date.parse(iso)) / 86400e3); return d <= 0 ? 'Today' : d === 1 ? 'Yesterday' : d + ' days ago'; };
const playable = (c: Card) => c.type === 'movie' || c.type === 'episode';
const HA_ICONS: Record<string, string> = { ceiling: '◉', lamp: '◐', film: '▶', sun: '☀', temp: '°', heat: '♨', cool: '❄', fan: '✻', car: 'T' };
const APP_COLOURS: Record<string, string> = { smarttube: '#E62117', iplayer: '#F54997', itvx: '#1FB5A3', channel4: '#7BD84A', my5: '#7A3FD1', netflix: '#E50914', prime: '#1399FF', sky: '#2A5BD7', disney: '#113CCF', appletv: '#9A9A9A', hbomax: '#5822B4' };
const glowCache = new Map<string, string>();
function glowArt(c: string): string {
    let u = glowCache.get(c);
    if (!u) {
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1320" height="742" viewBox="0 0 1320 742"><defs>` +
            `<radialGradient id="a" cx="72%" cy="38%" r="70%"><stop offset="0" stop-color="${c}" stop-opacity=".95"/><stop offset=".55" stop-color="${c}" stop-opacity=".28"/><stop offset="1" stop-color="#0b0b0d" stop-opacity="0"/></radialGradient>` +
            `<radialGradient id="b" cx="38%" cy="90%" r="55%"><stop offset="0" stop-color="${c}" stop-opacity=".35"/><stop offset="1" stop-color="#0b0b0d" stop-opacity="0"/></radialGradient></defs>` +
            `<rect width="1320" height="742" fill="#0b0b0d"/><rect width="1320" height="742" fill="url(#b)"/><rect width="1320" height="742" fill="url(#a)"/>` +
            `<g fill="none" stroke="#fff" stroke-opacity=".07"><circle cx="950" cy="280" r="160"/><circle cx="950" cy="280" r="260"/><circle cx="950" cy="280" r="360"/></g></svg>`;
        u = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
        glowCache.set(c, u);
    }
    return u;
}
const NAV_PATHS: Record<string, string> = {
    Home: 'M3 11 12 3 21 11V21H15V14H9V21H3Z', View: 'M2 5H22V19H2ZM9 22H15', 'Live TV': 'M3 7H15V18H3ZM15 11 22 7V18L15 14Z',
    Games: 'M2 17Q3 6 6 6H18Q21 6 22 17Q22 22 16 16H8Q2 22 2 17ZM6 11H10M8 9V13M15 12H16M18 10H19', Find: 'M16 16 22 22M18 10A8 8 0 1 1 2 10A8 8 0 1 1 18 10',
    Settings: 'M3 3H21V10H3ZM3 14H21V21H3ZM6 6H8M6 17H8', Music: 'M9 18V5L21 3V16M9 18A3 3 0 1 1 3 18A3 3 0 1 1 9 18ZM21 16A3 3 0 1 1 15 16A3 3 0 1 1 21 16',
    Cameras: 'M3 7H15V18H3ZM15 11 22 7V18L15 14Z', Weather: 'M7 18H17A4 4 0 0 0 17 10A6 6 0 0 0 5.5 11.5A3.3 3.3 0 0 0 7 18Z', Recordings: 'M5 3 21 12 5 21Z',
};
const navIcon = (k: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="${NAV_PATHS[k] || 'M3 5H21V19H3ZM3 9H21M7 5V9M17 5V9'}"/></svg>`;
export function homeScreen(boot: Bootstrap, guide: Guide | null): Screen & {
    update(b: Bootstrap, g: Guide | null): void;
} {
    applyNativeProfile(boot.profile);
    const el = h('div', 'screen home');
    const heroRoot = h('div', 'hero');
    const cue = h('div', 'hero-cue');
    const header = h('div', 'header');
    const brand = h('div', 'brand');
    brand.append(brandEl('brand-logo', boot.profile), h('span', 'brand-room', boot.profile.name), h('span', 'brand-menu', '← Menu'));
    const right = h('div', 'header-right');
    const weather = h('span', 'header-weather');
    const clock = h('span', 'header-clock');
    right.append(weather, h('span', 'header-sep'), clock);
    header.append(brand, right);
    const rowsClip = h('div', 'rows-clip');
    const rowsEl = h('div', 'rows');
    rowsClip.appendChild(rowsEl);
    const status = h('div', 'status');
    const stLeft = h('div', 'st-left'), stMid = h('div', 'st-mid'), stRight = h('div', 'st-right');
    status.append(stLeft, stMid, stRight);
    const menu = h('div', 'menu dock');
    el.append(heroRoot, cue, header, rowsClip, status, menu);
    const hero = createHero(heroRoot, cue);
    let b = boot, g = guide, rows: Row[] = [], r = 0;
    const col: Record<string, number> = {}, start: Record<string, number> = {};
    let panel: {
        el: HTMLElement;
        i: number;
        acts: {
            label: string;
            run: () => void;
        }[];
        enteredBy: 'down' | 'hold';
        armed: boolean;
    } | null = null;
    let menuOpen = false, menuI = 0;
    const menuItems: {
        label: string;
        sub?: boolean;
        run: () => void;
    }[] = [];
    const TREND_PROVIDERS: Record<string, string> = { netflix: 'nfx', prime: 'amp', disney: 'dnp', appletv: 'atp', hbomax: 'mxx', paramount: 'pmp' };
    const hasTrend = b.profile.rows.some((x) => x.id === 'trending');
    let trend: TrendRow[] = [];
    async function refreshTrend() {
        if (!hasTrend)
            return;
        const want = b.profile.apps.map((a) => TREND_PROVIDERS[a.id]).filter(Boolean);
        if (!want.length)
            return;
        trend = await trendingRows(want);
        rebuild();
    }
    function rebuild() {
        const keep = rows[r] ? rows[r].id : null;
        buildRows();
        const ri = keep ? rows.findIndex((x) => x.id === keep) : -1;
        if (ri >= 0)
            r = ri;
        if (!panel && !menuOpen)
            render();
    }
    function liveItems(): Item[] {
        if (!g)
            return [];
        const n = Date.now(), out: Item[] = [];
        for (const ch of g.channels) {
            const p = g.programmes.find((x) => x.channelId === ch.id && Date.parse(x.start) <= n && Date.parse(x.end) > n);
            if (p)
                out.push({ kind: 'live', key: 'live:' + ch.id + p.start, prog: p, ch });
        }
        if (!g.channels.length)
            return [];
        out.sort((a, b2) => (a.kind === 'live' && b2.kind === 'live' ? Number(!!b2.ch.classics) - Number(!!a.ch.classics) || Number(b2.ch.live) - Number(a.ch.live) || a.ch.number - b2.ch.number : 0));
        return [...out.slice(0, 7), { kind: 'guide', key: 'guide' }];
    }
    function liveTitle() {
        const hr = new Date().getHours();
        return hr >= 5 && hr < 12 ? 'Live this morning' : hr >= 12 && hr < 17 ? 'Live this afternoon' : 'Live this evening';
    }
    function buildRows() {
        const seasonal = b.seasonal?.active && b.seasonal.rule ? b.seasonal.rule.label : null;
        const defs: Record<string, () => Item[]> = {
            continue: () => b.ondeck.map((c) => ({ kind: 'media', key: 'm:' + c.ratingKey, card: c })),
            recent: () => b.recent.map((c) => ({ kind: 'media', key: 'r:' + c.ratingKey, card: c })),
            'recs-tv': () => (b.recs?.tv || []).map((c) => ({ kind: 'media', key: 'pt:' + c.ratingKey, card: c })),
            'recs-films': () => (b.recs?.films || []).map((c) => ({ kind: 'media', key: 'pf:' + c.ratingKey, card: c })),
            live: liveItems,
            cameras: () => b.cameras.map((cam) => ({ kind: 'camera', key: 'cam:' + cam.id, cam })),
            home: () => b.ha.map((t) => ({ kind: 'ha', key: 'ha:' + t.entityId, tile: t })),
            apps: () => b.profile.apps.map((a) => ({ kind: 'app', key: 'app:' + a.id, app: a })),
            radio: () => (b.radio || []).map((st) => ({ kind: 'radio', key: 'radio:' + st.id, st })),
            music: () => {
                if (b.music && b.music.signedIn === false && b.profile.musicAccount)
                    return [{ kind: 'musicsignin', key: 'music:signin' } as Item];
                const p = b.music?.playlists || [];
                return p.length ? [...p.map((pl): Item => ({ kind: 'music', key: 'music:' + pl.id, pl })), { kind: 'musicbrowse', key: 'music:browse' }] : [];
            },
        };
        const hints: Record<string, string> = { continue: 'OK Play · ↓ Play / Details', recent: 'OK Details · OK again plays', live: b.profile.liveOneClick ? 'OK Watch full screen' : 'OK Preview in the guide', cameras: 'OK Full screen', home: 'OK Toggle', apps: 'OK Open', radio: 'OK Listen', music: 'OK Play · Apple Music' };
        rows = [];
        b.profile.rows.forEach((d) => {
            if (d.id === 'trending') {
                if (!hasTrend)
                    return;
                const [w, hh, vis] = SIZES.trending;
                trend.forEach((t) => rows.push({ id: 'trend-' + t.provider, title: 'Trending on ' + t.label, hint: 'OK Details · play in ' + t.label, cardW: w, cardH: hh, visible: vis,
                    items: t.items.map((it): Item => ({ kind: 'trend', key: 'trend:' + t.provider + ':' + it.id, t: it, row: t })) }));
                return;
            }
            const [w, hh, vis] = SIZES[d.id] || [384, 204, 4];
            const title = d.id === 'recent' && seasonal ? seasonal : d.id === 'live' ? liveTitle() : d.title;
            const row: Row = { id: d.id, title, hint: hints[d.id] || '', items: (defs[d.id] || (() => []))(), cardW: w, cardH: hh, visible: vis };
            if (row.items.length > 0)
                rows.push(row);
        });
        // The first rail is the big one, like the website's home screen
        if (rows[0] && rows[0].cardH < 240) {
            rows[0].cardW = 320;
            rows[0].cardH = 305;
            rows[0].visible = 5;
        }
    }
    function itemEl(row: Row, it: Item): HTMLElement {
        const e = h('div', 'card k-' + it.kind);
        e.style.width = row.cardW + 'px';
        e.style.height = row.cardH + 'px';
        const shade = h('div', 'card-shade');
        if (it.kind === 'trend') {
            const art = it.t.backdrop || it.t.poster;
            if (art)
                e.style.backgroundImage = `url("${art}")`;
            e.append(shade, h('div', 'trend-pill p-' + it.row.provider, it.row.label), h('div', 'card-title', it.t.title), h('div', 'card-sub', [it.t.year, it.t.type === 'show' ? 'Series' : 'Film', it.t.genres[0]].filter(Boolean).join(' · ')));
            return e;
        }
        if (it.kind === 'musicsignin') {
            e.classList.add('k-tile');
            e.append(h('div', 'tile-big', 'Apple Music'), h('div', 'card-sub', 'OK to sign in - your own music'));
            return e;
        }
        if (it.kind === 'media') {
            const c = it.card;
            const art = sized(c.backdropUrl, px(row.cardW), px(Math.round(row.cardW * 9 / 16))) || c.posterUrl;
            if (art)
                e.style.backgroundImage = `url("${art}")`;
            const t = h('div', 'card-title', c.title);
            const sub = c.episode ? `${row.id === 'recent' ? 'New · ' : ''}S${c.episode.season} E${c.episode.episode} · ${c.episode.title}` : c.reason || c.seasonTitle || (c.year ? String(c.year) : '');
            const left = c.remainingMin != null && c.viewOffsetMs > 0 ? `${fmtMins(c.remainingMin)} remaining` : c.durationMs ? fmtMins(c.durationMs / 60000) : '';
            e.append(shade, t, h('div', 'card-sub', sub), ...(left ? [h('div', 'card-sub2', left)] : []));
            if (row.id === 'continue' && c.progress > 0) {
                const bar = h('div', 'card-bar');
                const f = h('div', 'card-fill');
                f.style.transform = `scaleX(${c.progress})`;
                bar.appendChild(f);
                e.appendChild(bar);
            }
            e.appendChild(h('div', 'card-chevron', '⌄'));
        }
        else if (it.kind === 'live') {
            if (it.prog.imageUrl)
                e.style.backgroundImage = `url("${it.prog.imageUrl}")`;
            const logo = h('img', 'card-logo') as HTMLImageElement;
            logo.src = it.ch.logoUrl;
            logo.alt = '';
            const n = Date.now(), s = Date.parse(it.prog.start), en = Date.parse(it.prog.end);
            const bar = h('div', 'card-bar');
            const f = h('div', 'card-fill live');
            f.style.transform = `scaleX(${Math.min(1, (n - s) / (en - s))})`;
            bar.appendChild(f);
            e.append(shade, logo, h('div', 'q-badge ' + (it.ch.hd ? 'hd' : 'sd'), it.ch.hd ? 'HD' : 'SD'), h('div', 'card-title', it.prog.title), h('div', 'card-sub', `${it.ch.name} · until ${fmtTime(it.prog.end)}${it.ch.live ? '' : it.ch.skyInput ? ' · on Sky' : it.ch.classics ? (it.prog.classics?.takeover ? ' · ' + it.prog.classics.takeover : '') : ' · guide only'}`), bar);
        }
        else if (it.kind === 'guide') {
            e.classList.add('k-tile');
            e.append(h('div', 'tile-big', 'TV GUIDE'), h('div', 'card-sub', 'Full timeline →'));
        }
        else if (it.kind === 'camera') {
            if (it.cam.previewUrl)
                e.style.backgroundImage = `url("${it.cam.previewUrl}?t=${Math.floor(Date.now() / 10000)}")`;
            e.append(shade, h('div', 'card-sub cam-name', it.cam.name + (it.cam.isDoorbell ? ' · doorbell' : '')));
        }
        else if (it.kind === 'ha') {
            const t = it.tile;
            e.classList.add('k-tile', 'ha-' + (t.type || 'x'), t.state === 'on' ? 'on' : 'off');
            const sub = t.type === 'action' ? (t.state === 'on' ? 'ON · OK to end' : t.icon === 'film' ? 'Dim for a film' : 'Everything 100%')
                : t.detail || t.state;
            e.appendChild(h('div', 'ha-icon', HA_ICONS[t.icon || ''] || '●'));
            e.append(h('div', 'tile-name', t.name), h('div', 'card-sub ha-sub', sub));
        }
        else if (it.kind === 'music') {
            playlistArt(e, it.pl);
            e.append(shade, h('div', 'music-tile-name', it.pl.name));
        }
        else if (it.kind === 'musicbrowse') {
            e.classList.add('k-music', 'am-browse-tile');
            e.append(h('div', 'am-browse-icon', '♪'), h('div', 'music-tile-name', brandPrefix() + 'Music'));
        }
        else if (it.kind === 'radio' && it.st.type === 'playlist') {
            const pl = (b.music?.library || []).concat(b.music?.playlists || []).find((x) => x.id === it.st.playlistId);
            if (pl)
                playlistArt(e, pl);
            else
                e.style.setProperty('--st', it.st.color || '#E5482D');
            e.append(shade, h('div', 'radio-tile-name', it.st.name));
        }
        else if (it.kind === 'radio') {
            e.style.setProperty('--st', it.st.color || '#E5482D');
            if (it.st.plusArt && it.st.artUrl) {
                e.classList.add('plus-art');
                e.style.backgroundImage = `url("${hubImg(it.st.artUrl)}")`;
            }
            else if (it.st.artUrl) {
                e.classList.add('has-art');
                e.style.backgroundImage = `linear-gradient(180deg, rgba(0,0,0,0) 45%, rgba(0,0,0,.72) 100%), url("${hubImg(it.st.artUrl)}")`;
            }
            e.append(h('div', 'radio-tile-name', it.st.name));
            if (it.st.plus && !it.st.plusArt)
                e.append(h('div', 'plus-badge', 'PLUS'));
            if (it.st.tuner) {
                e.dataset.tuner = it.st.id;
                e.append(h('div', 'plus-badge tuner-plus', 'PLUS'), h('div', 'tuner-onair', 'ON AIR'));
            }
        }
        else {
            const a = it.app;
            e.classList.add('k-tile', 'app-' + a.id);
            if (a.featured)
                e.classList.add('featured');
            const banner = a.package ? appBanner(a.package, px(row.cardW), px(row.cardH)) : null;
            if (banner) {
                e.classList.add('has-banner');
                const img = h('img', 'app-banner') as HTMLImageElement;
                img.src = banner;
                img.alt = a.label;
                e.appendChild(img);
            }
            else if (a.type === 'tv_input') {
                e.append(h('div', 'sky-word', a.label.toLowerCase()), h('div', 'card-sub', 'TV input · HDMI 1'));
            }
            else if (a.type === 'pcpower') {
                e.classList.add('pc-power', pc?.on ? 'on' : 'off');
                const ic = h('div', 'pc-power-icon');
                ic.innerHTML = POWER_SVG;
                e.append(ic, h('div', 'pc-power-label', pcLabel(a.label)), h('div', 'pc-power-state', pc == null ? 'Gaming PC' : pc.on ? 'Gaming PC is on' : 'Gaming PC is off'));
            }
            else
                e.append(h('div', 'tile-big', a.label));
        }
        return e;
    }
    const tops: number[] = [];
    function render() {
        rowsEl.innerHTML = '';
        tops.length = 0;
        let y = 0;
        rows.forEach((row, ri) => {
            tops.push(y);
            const rail = h('div', 'rail' + (row.id === 'cameras' || row.id === 'home' ? ' discreet' : ''));
            rail.style.transform = `translateY(${y}px)`;
            const head = h('div', 'rail-head');
            head.append(h('span', 'rail-num', String(ri + 1).padStart(2, '0')), h('span', 'rail-title', row.title), h('span', 'rail-line'), h('span', 'rail-hint', row.hint));
            const clip = h('div', 'rail-clip');
            const track = h('div', 'rail-track');
            clip.appendChild(track);
            clip.style.height = row.cardH + 40 + 'px';
            clip.style.width = row.visible * (row.cardW + GAP) - GAP + 32 + 'px';
            row.items.forEach((it, i) => { const e = itemEl(row, it); e.style.left = i * (row.cardW + GAP) + 'px'; track.appendChild(e); });
            if (row.items.length > row.visible) {
                const more = h('div', 'rail-more', '›');
                more.style.left = X0 + row.visible * (row.cardW + GAP) + 6 + 'px';
                more.style.top = HEAD_H + row.cardH / 2 - 40 + 'px';
                rail.appendChild(more);
            }
            rail.append(head, clip);
            rowsEl.appendChild(rail);
            y += HEAD_H + row.cardH + ROW_GAP;
        });
        paint();
    }
    function paint() {
        if (!rows.length)
            return;
        r = Math.min(r, rows.length - 1);
        const offset = r <= 1 ? 0 : tops[r] - tops[1];
        rowsEl.style.transform = `translateY(${-offset}px)`;
        const rails = rowsEl.children;
        if (rails.length !== rows.length) {
            if (!panel && !menuOpen)
                render();
            return;
        }
        rows.forEach((row, ri) => {
            const rail = rails[ri] as HTMLElement;
            if (!rail)
                return;
            rail.classList.toggle('above', tops[ri] - offset < 0);
            rail.classList.toggle('active', ri === r);
            const c = Math.min(col[row.id] ?? 0, row.items.length - 1);
            let s = start[row.id] ?? 0;
            if (c < s)
                s = c;
            if (c > s + row.visible - 1)
                s = c - row.visible + 1;
            start[row.id] = s;
            const track = rail.querySelector('.rail-track') as HTMLElement;
            track.style.transform = `translateX(${-s * (row.cardW + GAP)}px)`;
            Array.from(track.children).forEach((e, i) => e.classList.toggle('focused', ri === r && i === c && !panel && !menuOpen));
            Array.from(track.children).forEach((e, i) => e.classList.toggle('selected', ri === r && i === c && Boolean(panel)));
        });
        stMid.textContent = r <= 1 && rows.length > 2 ? '↓  ' + rows.slice(2, 4).map((x) => x.title).join('  ·  ') : '';
        followHero();
    }
    function heroFor(it: Item, row: Row): HeroData | null {
        if (it.kind === 'trend')
            return { key: it.key, eyebrow: 'TRENDING ON ' + it.row.label.toUpperCase(), title: it.t.title, logo: null,
                line: [it.t.year, it.t.type === 'show' ? 'Series' : 'Film', it.t.rating, it.t.runtime ? it.t.runtime + ' min' : null, it.t.genres.join(', ')].filter(Boolean).join('  ·  '),
                synopsis: (it.t.desc || '') + '  —  OK for details', art: it.t.backdrop || it.t.poster };
        if (it.kind === 'media') {
            const c = it.card;
            const line = c.episode ? `S${c.episode.season} E${c.episode.episode} · ${c.episode.title}${c.remainingMin && c.viewOffsetMs ? ' · ' + fmtMins(c.remainingMin) + ' remaining' : c.durationMs ? ' · ' + fmtMins(c.durationMs / 60000) : ''}`
                : [c.seasonTitle, c.year, c.remainingMin && c.viewOffsetMs ? fmtMins(c.remainingMin) + ' remaining' : c.durationMs ? fmtMins(c.durationMs / 60000) : null].filter(Boolean).join(' · ');
            return { key: it.key, eyebrow: row.id === 'continue' ? 'CONTINUE YOUR ' + liveTitle().split(' ').pop()!.toUpperCase() : row.title.toUpperCase(), title: c.title,
                logo: sized(c.clearLogoUrl, px(720), px(170)), line, synopsis: c.summary, art: sized(c.backdropUrl, px(1320), px(742)) };
        }
        if (it.kind === 'live')
            return { key: it.key, eyebrow: 'LIVE NOW · ' + it.ch.name.toUpperCase(), title: it.prog.title, logo: null, line: `${fmtTime(it.prog.start)} – ${fmtTime(it.prog.end)}${it.prog.subtitle ? ' · ' + it.prog.subtitle : ''}`, synopsis: it.prog.desc, art: it.prog.imageUrl };
        if (it.kind === 'camera')
            return { key: it.key + ':' + Math.floor(Date.now() / 30000), eyebrow: it.cam.isDoorbell ? 'DOORBELL' : 'CAMERA', title: it.cam.name, logo: null,
                line: it.cam.online === false ? 'Offline' : 'Latest snapshot · OK for live full screen', synopsis: '', art: it.cam.previewUrl ? it.cam.previewUrl + '?hq=1&t=' + Math.floor(Date.now() / 30000) : null };
        if (it.kind === 'guide') {
            const lv = rows.find((x) => x.id === 'live')?.items.find((x) => x.kind === 'live') as Extract<Item, {
                kind: 'live';
            }> | undefined;
            return { key: it.key, eyebrow: 'TV GUIDE', title: 'Full timeline', logo: null, line: lv ? 'Now on ' + lv.ch.name + ': ' + lv.prog.title : 'A week back, two days ahead', synopsis: 'Scroll back a week for catch-up, ahead for tonight.', art: lv?.prog.imageUrl || null };
        }
        if (it.kind === 'radio')
            return { key: it.key, eyebrow: 'RADIO', title: it.st.name, logo: null, line: it.st.tagline || 'OK Listen live', synopsis: '', art: glowArt(it.st.color || '#E5482D') };
        if (it.kind === 'ha')
            return { key: it.key + ':' + it.tile.state, eyebrow: 'HOME', title: it.tile.name, logo: null, line: (it.tile.detail || it.tile.state || '').toUpperCase(), synopsis: it.tile.type === 'climate' ? (it.tile.state === 'on' ? 'The air con is on this - OK to switch it off' : 'OK to switch the air con to this') : it.tile.type === 'action' ? (it.tile.icon === 'film' ? 'Dims the lights for a film - OK again to put them back' : 'Runs this scene') : it.tile.toggleable ? 'OK Toggle' : '', art: glowArt(it.tile.state === 'on' ? '#F2A93B' : '#3A4150') };
        if (it.kind === 'app') {
            const a = it.app;
            if (a.id === 'plex') {
                const c = b.ondeck[0] || b.recent[0];
                if (c)
                    return { key: it.key, eyebrow: 'APP', title: a.label, logo: null, line: 'Next up: ' + c.title, synopsis: 'Your [re]tuned library', art: sized(c.backdropUrl, px(1320), px(742)) };
            }
            if (a.type === 'tv_input' || a.id === 'sky') {
                const sk = g?.programmes.find((p) => p.channelId === 'sky-one' && Date.parse(p.start) <= Date.now() && Date.parse(p.end) > Date.now());
                return { key: it.key, eyebrow: 'SKY', title: a.label, logo: null, line: sk ? 'Now on Sky One: ' + sk.title : 'Switches the TV to Sky', synopsis: '', art: sk?.imageUrl || glowArt('#2A5BD7') };
            }
            if (a.type === 'pcpower')
                return { key: it.key + ':' + (pc?.on ? 'on' : 'off'), eyebrow: 'Gaming PC', title: pcLabel(a.label), logo: null, line: pc?.on ? 'Gaming PC is on - OK to shut it down' : 'OK to switch Gaming PC on (about ' + (pc?.estimateSec || 70) + ' s)', synopsis: 'Wakes your PC over the network - for PC games, Plex jobs or remote work', art: glowArt(pc?.on ? '#3BB273' : '#E5482D') };
            return { key: it.key, eyebrow: 'APP', title: a.label, logo: null, line: 'OK Open', synopsis: '', art: glowArt(APP_COLOURS[a.id] || '#5A5F6A') };
        }
        if (it.kind === 'music')
            return { key: it.key, eyebrow: 'APPLE MUSIC', title: it.pl.name, logo: null, line: 'OK Play', synopsis: '', art: it.pl.artUrl || (it.pl.mosaic && it.pl.mosaic[0]) || null };
        return null;
    }
    function collageHero() {
        const L = h('div', 'hero-layer in collage');
        const wall = h('div', 'collage-wall');
        b.recent.filter((c) => c.posterUrl).slice(0, 5).forEach((c, i) => { const img = h('img') as HTMLImageElement; img.src = c.posterUrl!; img.alt = ''; img.style.setProperty('--i', String(i)); wall.appendChild(img); });
        const text = h('div', 'hero-text');
        text.append(h('div', 'title-slot', null), h('div', 'hero-line', b.profile.brand ? 'From the Plex collection' : 'From your [re]tuned collection'));
        (text.firstChild as HTMLElement).appendChild(h('div', 'title-text', b.profile.hero.caption || 'YOUR RETUNED.'));
        L.append(wall, h('div', 'scrim bright'), text);
        heroRoot.innerHTML = '';
        heroRoot.appendChild(L);
    }
    function followHero() {
        if (b.profile.hero.mode !== 'media')
            return;
        const row = rows[r];
        if (!row)
            return;
        const it = row.items[Math.min(col[row.id] ?? 0, row.items.length - 1)];
        const d = it && heroFor(it, row);
        if (d)
            hero.select(d);
        [-1, 1].forEach((dx) => {
            const n = row.items[(col[row.id] ?? 0) + dx];
            if (n?.kind === 'media')
                preload(sized(n.card.backdropUrl, px(1320), px(742)));
            else if (n) {
                const hd = heroFor(n, row);
                if (hd?.art)
                    preload(hd.art);
            }
        });
    }
    function firstRunText(): string {
        const ft = b.features;
        if (!ft || ft.plex || ft.guide || ft.cameras || ft.home)
            return '';
        return "Nothing connected yet - add Plex, live TV, cameras and more in the hub's .env file";
    }
    function camText(): string {
        const a = b.camActivity;
        if (!a)
            return '';
        if (!a.connected)
            return 'Cameras: event feed offline';
        const ago = (iso: string) => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : fmtTime(iso); };
        const offline = a.total - a.online;
        const base = a.last && Date.now() - Date.parse(a.last.at) < 6 * 3600e3
            ? `${a.last.type === 'doorbell' ? 'Doorbell' : 'Person'} at ${a.last.cameraName} ${ago(a.last.at)}`
            : 'Cameras quiet (no rings or people seen)';
        return base + (offline > 0 ? `  ·  ${offline} camera${offline > 1 ? 's' : ''} offline` : '');
    }
    function renderStatus() {
        const s = b.status?.overall || 'unknown';
        stLeft.innerHTML = '';
        if (b.profile.guest)
            stLeft.textContent = offline ? 'Offline, showing last data' : '';
        const dot = h('span', 'dot ' + s);
        const up = b.status?.up != null ? `${b.status.up} services up` : '';
        const txt = s === 'green' ? 'Stack: all ' + up : s === 'amber' ? 'Stack: ' + (b.status?.down || []).slice(0, 2).join(', ') + ' down' : s === 'red' ? 'Stack problem: ' + (b.status?.down || []).slice(0, 2).join(', ') : 'Stack status unknown';
        if (!b.profile.guest)
            if (b.status)
                stLeft.append(dot, h('span', undefined, txt + '  ·  ' + camText() + (offline ? '  ·  Offline, showing last data' : '')));
            else
                stLeft.append(h('span', 'dot ' + (offline ? 'amber' : 'green')), h('span', undefined, (offline ? 'Offline, showing last data  ·  ' : 'Hub online  ·  ') + (camText() || firstRunText())));
        const w = b.weather;
        weather.innerHTML = '';
        if (w) {
            const ic = h('span', 'wx-icon');
            ic.innerHTML = wxIcon(w.icon, 46);
            weather.appendChild(ic);
            weather.append(h('span', 'wx-temp', `${w.tempC}°`), h('span', 'wx-detail', `${cap(w.summary)}  ·  H ${w.highC ?? '–'}° L ${w.lowC ?? '–'}°  ·  Rain ${w.rainNextPct ?? 0}%  ·  Wind ${w.windMph ?? '–'} mph`));
        }
    }
    const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : '');
    const tickClock = () => (clock.textContent = fmtTime(new Date()));
    tickClock();
    const clockT = window.setInterval(tickClock, 15e3);
    function buildMenu() {
        menuItems.length = 0;
        menuItems.push({ label: 'Home', run: () => closeMenu() });
        menuItems.push({ label: brandPrefix() + 'Music', run: () => { closeMenu(); nav.push(appleMusicScreen(b.profile.guest ? 'home' : 'podcasts')); } });
        const ft = b.features;
        if (ft?.find !== false)
            menuItems.push({ label: 'Find', run: () => { closeMenu(); nav.push(findScreen()); } });
        if (ft?.games !== false)
            menuItems.push({ label: gamesName(), run: () => { closeMenu(); nav.push(gamesScreen()); } });
        if (b.profile.liveTv)
            menuItems.push({ label: 'Live TV', run: () => {
                    closeMenu();
                    if (g)
                        nav.push(liveTvScreen(g, b.profile.liveTv));
                    else
                        toast('Live TV is still loading');
                } });
        if (ft?.guide !== false) {
            menuItems.push({ label: brandPrefix() + 'View', run: () => {
                    closeMenu();
                    if (g)
                        nav.push(guideScreen(g));
                    else
                        toast(brandPrefix() + 'View is still loading');
                } });
            menuItems.push({ label: 'Recordings', sub: true, run: () => { closeMenu(); nav.push(recordingsScreen()); } });
        }
        if (b.weather)
            menuItems.push({ label: 'Weather', run: () => { closeMenu(); nav.push(weatherScreen(b.weather!)); } });
        if (b.cameras.length)
            menuItems.push({ label: 'Cameras', run: () => { closeMenu(); nav.push(cameraWallScreen(b.cameras)); } });
        const sky = b.profile.apps.find((a) => a.type === 'tv_input');
        if (sky)
            menuItems.push({ label: sky.label, run: () => { closeMenu(); activateApp(sky); } });
        menuItems.push({ label: 'Settings', run: () => { closeMenu(); nav.push(settingsScreen()); } });
        if (b.profile.menuHide?.length) {
            const hide = new Set(b.profile.menuHide);
            for (let i = menuItems.length - 1; i >= 0; i--)
                if (hide.has(menuItems[i].label))
                    menuItems.splice(i, 1);
        }
        {
            const i = menuItems.findIndex((m) => m.label === brandPrefix() + 'View' && !m.sub);
            if (i > 1) {
                let n = 1;
                while (menuItems[i + n]?.sub)
                    n++;
                menuItems.splice(1, 0, ...menuItems.splice(i, n));
            }
        }
        if (b.profile.menuOrder?.length) {
            const lead: typeof menuItems = [];
            for (const lab of b.profile.menuOrder.map((l) => l)) {
                const i = menuItems.findIndex((m) => m.label === lab && !m.sub);
                if (i < 0)
                    continue;
                let n = 1;
                while (menuItems[i + n]?.sub)
                    n++;
                lead.push(...menuItems.splice(i, n));
            }
            menuItems.splice(1, 0, ...lead);
        }
        if (b.profile.menuAfterHome?.length) {
            let at = 1;
            for (const lab of b.profile.menuAfterHome) {
                const i = menuItems.findIndex((m) => m.label === lab && !m.sub);
                if (i < 0)
                    continue;
                let n = 1;
                while (menuItems[i + n]?.sub)
                    n++;
                const grp = menuItems.splice(i, n);
                menuItems.splice(at, 0, ...grp);
                at += n;
            }
        }
        menu.innerHTML = '';
        menuItems.forEach((m, i) => {
            const e = h('div', 'menu-item' + (m.sub ? ' sub' : '') + (i === menuI ? ' focused' : ''));
            const name = m.label === brandPrefix() + 'View' ? 'TV Guide' : m.label === 'Find' ? 'Search' : m.label;
            if (!m.sub) {
                const ic = h('span', 'menu-icon');
                ic.innerHTML = navIcon(m.label === brandPrefix() + 'View' ? 'View' : m.label === brandPrefix() + 'Music' ? 'Music' : m.label === gamesName() ? 'Games' : m.label);
                e.appendChild(ic);
            }
            e.appendChild(h('span', 'menu-label', name));
            menu.appendChild(e);
        });
        paintMenu();
    }
    function openMenu() { menuOpen = true; menuI = 0; buildMenu(); menu.classList.add('open'); paint(); }
    queueMicrotask(() => buildMenu());
    function closeMenu() { menuOpen = false; menu.classList.remove('open'); paintMenu(); paint(); }
    const parentOf = (i: number) => {
        while (i > 0 && menuItems[i]?.sub)
            i--;
        return i;
    };
    const menuVisible = (i: number) => !menuItems[i]?.sub || parentOf(i) === parentOf(menuI);
    function paintMenu() { Array.from(menu.querySelectorAll('.menu-item')).forEach((e, i) => { e.classList.toggle('focused', menuOpen && i === menuI); e.classList.toggle('current', !menuOpen && i === 0); menu.classList.toggle('open', menuOpen); e.classList.toggle('collapsed', !menuVisible(i)); }); }
    function menuStep(d: number) {
        let n = menuI + d;
        while (n >= 0 && n < menuItems.length && menuItems[n].sub && parentOf(n) !== parentOf(menuI))
            n += d;
        if (n >= 0 && n < menuItems.length) {
            menuI = n;
            paintMenu();
        }
    }
    function openPanel(c: Card, by: 'down' | 'hold') {
        const title = c.episode ? `S${c.episode.season} E${c.episode.episode} · ${c.episode.title}` : c.title;
        openActions(title, [
            ...(playable(c) ? [{ label: '▶  Play', run: () => { closePanel(); startInPlex(c); } }] : []),
            { label: 'Details', run: () => { closePanel(); nav.push(detailsScreen(c)); } },
        ], by);
    }
    function openActions(title: string, acts: {
        label: string;
        run: () => void;
    }[], by: 'down' | 'hold') {
        const row = rows[r], ci = col[row.id] ?? 0;
        const p = h('div', 'panel');
        const btnRow = h('div', 'panel-btns');
        acts.forEach((a) => btnRow.appendChild(h('div', 'btn', a.label)));
        p.append(h('div', 'panel-title', title), btnRow, h('div', 'panel-hint', '← → Choose   ·   OK Select   ·   Back Close'));
        const x = X0 + (ci - (start[row.id] ?? 0)) * (row.cardW + GAP);
        p.style.transform = `translate(${x}px, ${ROWS_TOP + tops[r] - (r <= 1 ? 0 : tops[r] - tops[1]) + HEAD_H + row.cardH + 8}px)`;
        el.appendChild(p);
        panel = { el: p, i: 0, acts, enteredBy: by, armed: by !== 'down' };
        paintPanel();
        requestAnimationFrame(() => p.classList.add('in'));
        paint();
    }
    function paintPanel() {
        if (panel)
            Array.from(panel.el.querySelectorAll('.btn')).forEach((e, i) => e.classList.toggle('focused', i === panel!.i));
    }
    function closePanel() {
        if (!panel)
            return;
        const p = panel.el;
        p.classList.remove('in');
        setTimeout(() => p.remove(), 110);
        panel = null;
        paint();
    }
    let pc: PcState | null = null, pcBusy = false;
    const pcLabel = (dflt: string) => (pc?.on ? 'Shut down PC' : dflt);
    async function refreshPc() {
        if (!b.profile.apps.some((a) => a.type === 'pcpower'))
            return;
        const s = await pcState();
        if (s) {
            const was = pc?.on;
            pc = s;
            if (was !== s.on)
                rebuild();
        }
    }
    void refreshPc();
    window.setInterval(() => {
        if (document.visibilityState === 'visible')
            void refreshPc();
    }, 20e3);
    function pcSheet() {
        const go = async (force: boolean) => {
            const r = await pcShutdown(force);
            if (r.ok) {
                toast(r.alreadyOff ? 'Gaming PC is already off' : 'Shutting down Gaming PC', r.alreadyOff ? '' : 'Like Start > Shut down - unsaved work can stop it');
                window.setTimeout(() => void refreshPc(), 30e3);
                return;
            }
            if (r.busy) {
                openSheet('A game is streaming from Gaming PC', 'Shutting down will end it', [
                    { label: '⏻  Shut down anyway', tone: 'danger', run: () => void go(true) },
                    { label: 'Cancel', run: () => { } },
                ]);
                return;
            }
            toast("Couldn't shut Gaming PC down", r.error || '');
        };
        openSheet('Gaming PC is on', pc?.streaming ? 'Ready for PC games' : 'Still starting up', [
            { label: '⏻  Shut down Gaming PC', sub: 'A normal shutdown - an app with unsaved work can stop it', tone: 'danger', run: () => void go(false) },
            { label: 'Cancel', run: () => { } },
        ]);
    }
    window.addEventListener('retuned-wake', (e) => {
        const d = (e as CustomEvent<WakeTick>).detail;
        el.querySelectorAll<HTMLElement>('.k-tile.pc-power').forEach((tile) => {
            tile.classList.toggle('waking', !d.done);
            tile.style.setProperty('--p', String(d.p));
            const st = tile.querySelector('.pc-power-state');
            if (st)
                st.textContent = !d.done ? (d.late ? 'Almost there…' : 'Ready in ' + d.label) : pc?.on ? 'Gaming PC is on' : 'Gaming PC is off';
        });
    });
    setWakeTileHost(() => !el.classList.contains('hidden') && !!el.querySelector('.k-tile.pc-power'));
    async function bootPc() {
        if (pcBusy) {
            wakeActive()?.expand();
            return;
        }
        if (pc?.on) {
            pcSheet();
            return;
        }
        pcBusy = true;
        const r = await pcWake();
        if (!r.ok) {
            pcBusy = false;
            toast("Couldn't wake Gaming PC", r.error || '');
            return;
        }
        if (r.alreadyOn) {
            pcBusy = false;
            toast('Gaming PC is already on');
            void refreshPc();
            return;
        }
        const cd = wakeCountdown('Waking Gaming PC', 'It will be ready for PC games when this hits zero', r.estimateSec || pc?.estimateSec || 70);
        const t0 = Date.now();
        const iv = window.setInterval(async () => {
            const s = await pcState();
            if (s)
                pc = s;
            if (s?.streaming) {
                clearInterval(iv);
                cd.close('Ready');
                pcBusy = false;
                rebuild();
                toast('Gaming PC is on', 'Ready for PC games');
            }
            else if (Date.now() - t0 > 180e3) {
                clearInterval(iv);
                cd.close();
                pcBusy = false;
                toast("Gaming PC didn't come up", 'Check it is plugged in at the wall');
            }
        }, 3000);
    }
    function activateApp(a: App) {
        if (a.type === 'tv_input' && a.inputId) {
            switchInput(a.inputId, a.label, () => paint());
            return;
        }
        if (a.type === 'pcpower') {
            void bootPc();
            return;
        }
        if (a.type === 'ring') {
            nav.push(ringScreen());
            return;
        }
        if (a.package)
            launchApp(a.package, a.label);
    }
    function recsSheet(c: Card) {
        const drop = (kind: 'seen' | 'nope') => {
            void recsFeedback(c.ratingKey, kind);
            if (b.recs) {
                b.recs.tv = b.recs.tv.filter((x) => x.ratingKey !== c.ratingKey);
                b.recs.films = b.recs.films.filter((x) => x.ratingKey !== c.ratingKey);
            }
            toast(kind === 'seen' ? 'Got it - seen it' : 'Got it - not for you', "It won't be suggested again");
            rebuild();
        };
        openSheet(c.title, c.reason || '', [
            { label: '▶  Open', run: () => nav.push(detailsScreen(c)) },
            { label: '✓  Seen it', sub: "Don't suggest it again", run: () => drop('seen') },
            { label: '✕  Not for me', sub: "Don't suggest it again", run: () => drop('nope') },
        ], c.posterUrl);
    }
    function activate(it: Item, long: boolean) {
        if (it.kind === 'trend') {
            const t = it.t, row = it.row;
            const meta = [t.year, t.type === 'show' ? 'TV' : 'Film', t.runtime ? t.runtime + ' min' : '', (t.genres || []).join(', '), t.rating, row.label].filter(Boolean).join('  ·  ');
            nav.push(infoCardScreen({ title: t.title, poster: t.poster, backdrop: t.backdrop, meta, desc: t.desc, note: 'Trending on ' + row.label + ' in the UK',
                actions: [{ label: '▶  Play in ' + row.label, run: () => { nav.back(); openCatchup(t.link, row.package, row.label); } }, { label: '✕  Close', run: () => nav.back() }] }));
            return;
        }
        if (it.kind === 'musicsignin') {
            nav.push(musicSigninScreen(() => setTimeout(() => location.reload(), 1500)));
            return;
        }
        if (it.kind === 'media') {
            if (long && /^recs-/.test(rows[r]?.id || ''))
                return recsSheet(it.card);
            if (long)
                return openPanel(it.card, 'hold');
            if (playable(it.card) && rows[r]?.id === 'continue')
                startInPlex(it.card);
            else
                nav.push(detailsScreen(it.card));
        }
        else if (it.kind === 'live' && isClassics(it.ch)) {
            if (b.profile.liveOneClick)
                playClassics('live');
            else
                classicsSheet(it.prog, it.ch);
        }
        else if (it.kind === 'live' && !it.ch.live && it.ch.skyInput) {
            switchInput(it.ch.skyInput, it.ch.skyNumber ? it.ch.name + ' on Sky' : 'Sky', () => paint(), it.ch.skyNumber);
        }
        else if (it.kind === 'live') {
            if (g)
                nav.push(b.profile.liveOneClick ? liveFullscreen(g.channels, it.ch.id, g.programmes) : guideScreen(g, { channelId: it.ch.id, autoPreview: true }));
        }
        else if (it.kind === 'guide') {
            if (g)
                nav.push(guideScreen(g));
        }
        else if (it.kind === 'camera')
            nav.push(cameraFullscreen(it.cam));
        else if (it.kind === 'ha') {
            if (it.tile.toggleable)
                api.haToggle(it.tile.entityId).then((r) => toast(it.tile.name, r && r.ok === false ? "Didn't work" : it.tile.type === 'action' ? 'Done' : it.tile.type === 'climate' ? ((r as any)?.off ? 'Air con off' : 'Air con on') : 'Switched')).catch(() => toast("Couldn't reach Home Assistant"));
        }
        else if (it.kind === 'app')
            activateApp(it.app);
        else if (it.kind === 'radio' && it.st.type === 'playlist') {
            const lib = (b.music?.library || []).concat(b.music?.playlists || []);
            const pl = lib.find((x) => x.id === it.st.playlistId) || { id: it.st.playlistId || '', name: it.st.name, artUrl: null };
            nav.push(musicScreen(pl, lib.length ? lib : [pl]));
        }
        else if (it.kind === 'radio')
            nav.push(radioScreen(it.st, (b.radio || []).filter((s) => s.type !== 'playlist')));
        else if (it.kind === 'music')
            nav.push(musicScreen(it.pl, b.music?.playlists || []));
        else if (it.kind === 'musicbrowse')
            nav.push(appleMusicScreen('library'));
    }
    function startupFocus() {
        const sf = b.profile.startupFocus;
        const ri = rows.findIndex((x) => x.id === sf.row);
        r = ri >= 0 ? ri : 0;
        if (ri >= 0)
            col[rows[ri].id] = sf.appId ? Math.max(0, rows[ri].items.findIndex((i) => i.kind === 'app' && i.app.id === sf.appId)) : sf.index ?? 0;
    }
    buildRows();
    startupFocus();
    renderStatus();
    render();
    if (hasTrend) {
        void refreshTrend();
        window.setInterval(() => {
            if (!el.classList.contains('hidden'))
                void refreshTrend();
        }, 3 * 3600e3);
    }
    if (b.profile.hero.mode === 'collage')
        collageHero();
    else {
        const row = rows[r];
        const it = row?.items[col[row.id] ?? 0];
        const d = it && heroFor(it, row);
        if (d)
            hero.select(d, true);
    }
    const camT = window.setInterval(() => {
        const ri = rows.findIndex((x) => x.id === 'cameras');
        if (ri < 0 || el.classList.contains('hidden') || Math.abs(ri - r) > 1)
            return;
        const track = rowsEl.children[ri]?.querySelector('.rail-track');
        rows[ri].items.forEach((it, i) => {
            if (it.kind === 'camera' && it.cam.previewUrl)
                (track?.children[i] as HTMLElement).style.backgroundImage = `url("${it.cam.previewUrl}?t=${Date.now()}")`;
        });
    }, 10000);
    return {
        el,
        update(nb: Bootstrap, ng: Guide | null) {
            const keep = rows[r] ? rows[r].id : null;
            b = nb;
            if (ng)
                g = ng;
            buildRows();
            const ri = keep ? rows.findIndex((x) => x.id === keep) : -1;
            if (ri >= 0)
                r = ri;
            renderStatus();
            if (!panel && !menuOpen)
                render();
        },
        onKey(k: Key, info: KeyInfo) {
            if (k === 'home') {
                closePanel();
                closeMenu();
                startupFocus();
                paint();
                return true;
            }
            if (menuOpen) {
                if (k === 'up')
                    menuStep(-1);
                else if (k === 'down')
                    menuStep(1);
                else if (k === 'right' || k === 'back')
                    closeMenu();
                else if (k === 'ok')
                    menuItems[menuI]?.run();
                return true;
            }
            if (panel) {
                if (k === 'down' && info.repeat && !panel.armed)
                    return true;
                if (k === 'left' && panel.i > 0) {
                    panel.i--;
                    paintPanel();
                }
                else if (k === 'right' && panel.i < panel.acts.length - 1) {
                    panel.i++;
                    paintPanel();
                }
                else if (k === 'up' || k === 'back')
                    closePanel();
                else if (k === 'down') {
                    closePanel();
                    if (r < rows.length - 1) {
                        r++;
                        paint();
                    }
                }
                else if (k === 'ok')
                    panel.acts[panel.i]?.run();
                return true;
            }
            const row = rows[r];
            if (!row)
                return k !== 'back';
            const c = Math.min(col[row.id] ?? 0, row.items.length - 1);
            const it = row.items[c];
            if (k === 'left') {
                if (c === 0)
                    openMenu();
                else {
                    col[row.id] = c - 1;
                    paint();
                }
                return true;
            }
            if (k === 'right') {
                if (c < row.items.length - 1) {
                    col[row.id] = c + 1;
                    paint();
                }
                return true;
            }
            if (k === 'up') {
                if (r > 0) {
                    r--;
                    paint();
                }
                return true;
            }
            if (k === 'down') {
                if (row.id === 'continue' && it?.kind === 'media' && !info.repeat) {
                    openPanel(it.card, 'down');
                    return true;
                }
                if (r < rows.length - 1) {
                    r++;
                    paint();
                }
                return true;
            }
            if (k === 'ok' && it) {
                activate(it, info.long);
                return true;
            }
            if (k === 'back') {
                if (r !== 0 || c !== 0) {
                    startupFocus();
                    paint();
                }
                return true;
            }
            return false;
        },
        onShow() {
            paint();
        },
        destroy() { clearInterval(clockT); clearInterval(camT); },
    };
}
