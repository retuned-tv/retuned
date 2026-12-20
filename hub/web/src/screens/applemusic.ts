import { h, Screen, nav, fmtTime, holdIdle, Key } from '../core';
import { musicKit, art, MK } from '../ui/musickit';
import { createAmbient } from '../ui/ambient';
import { toast } from '../ui/toast';
import qrcode from 'qrcode-generator';
import { HUB, ROOM, pods, PodShow, PodEpisode, brandPrefix } from '../api';
import { podPlayer } from './podplayer';
import { podArt, podPalette, applyPalette } from '../ui/podstyle';
type Kind = 'album' | 'playlist' | 'station' | 'song' | 'artist' | 'key' | 'action' | 'podcast' | 'episode';
interface Item {
    id: string;
    kind: Kind;
    name: string;
    sub: string;
    artUrl: string | null;
    tiny: string | null;
    raw: MK;
    idx?: number;
    action?: () => void;
}
interface Shelf {
    title: string;
    items: Item[];
    layout?: 'cards' | 'tracks' | 'keys' | 'wide' | 'continue' | 'newep';
}
interface Page {
    podArt?: string;
    id: string;
    title: string;
    shelves: Shelf[];
    header?: HTMLElement;
    si: number;
    ci: number;
    loading?: boolean;
    error?: string;
}
const NAV = [
    { id: 'podcasts', label: 'Podcasts', icon: '◎' },
    { id: 'home', label: 'Home', icon: '⌂' },
    { id: 'library', label: 'Library', icon: '▦' },
    { id: 'search', label: 'Search', icon: '⌕' },
    { id: 'radio', label: 'Radio', icon: '◉' },
    { id: 'np', label: 'Now Playing', icon: '♫' },
    { id: 'exit', label: 'Back to TV', icon: '↩' },
];
const KEYS = ['ABCDEFGHIJKLMNOPQRSTUVWXYZ', '0123456789'];
const RECENT_KEY = 'lfx.music.recent';
const recentGet = (): string[] => {
    try {
        return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    }
    catch {
        return [];
    }
};
const recentAdd = (q: string) => {
    q = q.trim();
    if (q.length < 3)
        return;
    const list = recentGet().filter((r) => r !== q && !q.startsWith(r));
    try {
        localStorage.setItem(RECENT_KEY, JSON.stringify([q, ...list].slice(0, 8)));
    }
    catch { }
};
let activeSearch: ((q: string) => void) | null = null;
export function remoteMusicSearch(q: string) {
    if (activeSearch) {
        activeSearch(q);
        return;
    }
    nav.push(appleMusicScreen('search', q));
}
let activeRemotePlay: (() => void) | null = null;
export async function remoteMusicPlay(ev: {
    mkind?: string;
    id?: string;
    startIndex?: number;
    timeSec?: number;
    title?: string;
}) {
    try {
        const mk = await musicKit();
        const kind = ['album', 'playlist', 'station', 'song'].includes(String(ev.mkind)) ? String(ev.mkind) : null;
        if (!kind || !ev.id)
            return;
        const q: MK = { [kind]: String(ev.id) };
        if (ev.startIndex && kind !== 'station' && kind !== 'song') {
            q.startWith = +ev.startIndex;
            q.startPosition = +ev.startIndex;
        }
        await mk.setQueue(q);
        await mk.play();
        if ((ev.timeSec || 0) > 3) {
            try {
                await mk.seekToTime(+(ev.timeSec || 0));
            }
            catch { }
        }
        if (activeRemotePlay)
            activeRemotePlay();
        else
            nav.push(appleMusicScreen('np'));
        toast('From your phone', ev.title || '');
    }
    catch (e) {
        toast("Couldn't play that", (e as Error)?.message || '');
    }
}
function qrSvg(text: string): string {
    const q = qrcode(0, 'M');
    q.addData(text);
    q.make();
    return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
}
const mmss = (s: number) => { s = Math.max(0, Math.floor(s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const kindOf = (t: string): Kind | null => {
    if (/albums$/.test(t))
        return 'album';
    if (/playlists$/.test(t))
        return 'playlist';
    if (/stations$/.test(t))
        return 'station';
    if (/songs$|music-videos$/.test(t))
        return 'song';
    if (/artists$/.test(t))
        return 'artist';
    return null;
};
function toItem(r: MK, idx?: number): Item | null {
    if (!r || !r.attributes)
        return null;
    const k = kindOf(r.type || '');
    if (!k)
        return null;
    const a = r.attributes;
    const name = a.name || (a.title && a.title.stringForDisplay) || '';
    const sub = k === 'song' ? [a.artistName, a.albumName].filter(Boolean).join(' · ')
        : k === 'album' ? (a.artistName || 'Album')
            : k === 'playlist' ? (a.curatorName || 'Playlist')
                : k === 'station' ? (a.isLive ? 'Live radio' : 'Station')
                    : 'Artist';
    return { id: r.id, kind: k, name, sub, artUrl: art(a.artwork, 360), tiny: art(a.artwork, 48), raw: r, idx };
}
const items = (arr: MK[] | undefined) => (arr || []).map((r, i) => toItem(r, i)).filter(Boolean) as Item[];
const podItem = (p: PodShow): Item => ({ id: 'p:' + p.feedUrl, kind: 'podcast', name: p.title, sub: p.author || 'Podcast', artUrl: podArt(p.artworkUrl) || null, tiny: null, raw: { pod: p } });
const epSub = (e: PodEpisode, withShow: boolean) => {
    const d = e.pubDate ? new Date(e.pubDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '';
    const left = e.durationSec && e.positionMs > 30000 && !e.played ? Math.max(1, Math.round((e.durationSec - e.positionMs / 1000) / 60)) + ' min left' : '';
    return [withShow ? e.podcastTitle : '', d, e.played ? 'Played' : left].filter(Boolean).join(' · ');
};
const epItem = (e: PodEpisode, withShow = true, show?: PodShow): Item => ({ id: 'e:' + e.feedUrl + '|' + e.guid, kind: 'episode', name: e.title, sub: epSub(e, withShow), artUrl: podArt(e.artworkUrl || e.imageUrl || show?.artworkUrl) || null, tiny: null, raw: { ep: e, pod: show } });
export function appleMusicScreen(startPage = 'home', initialQuery = ''): Screen {
    const el = h('div', 'screen lm');
    const bgA = h('div', 'lm-bg'), bgB = h('div', 'lm-bg'), shade = h('div', 'lm-shade');
    const rail = h('div', 'lm-rail lm-glass');
    const brand = h('div', 'lm-brand');
    brand.append(h('span', 'lm-brand-word', brandPrefix()), h('span', 'lm-brand-music', 'Music'));
    const navEls = NAV.map((n) => { const e = h('div', 'lm-nav' + (n.id === 'exit' ? ' lm-nav-exit' : '')); e.append(h('span', 'lm-nav-ico', n.icon), h('span', 'lm-nav-lbl', n.label)); return e; });
    const railFoot = h('div', 'lm-rail-foot', 'Apple Music');
    rail.append(brand, ...navEls, railFoot);
    const main = h('div', 'lm-main');
    const pageTitle = h('div', 'lm-title');
    const view = h('div', 'lm-view');
    const track = h('div', 'lm-track');
    view.appendChild(track);
    const clock = h('div', 'lm-clock', fmtTime(new Date()));
    const mini = h('div', 'lm-mini lm-glass');
    const miniArt = h('div', 'lm-mini-art'), miniTxt = h('div', 'lm-mini-txt'), miniBar = h('div', 'lm-mini-bar'), miniFill = h('div', 'lm-mini-fill');
    miniBar.appendChild(miniFill);
    mini.append(miniArt, miniTxt, miniBar);
    main.append(pageTitle, view);
    const np = h('div', 'lm-np');
    const npArt = h('div', 'lm-np-art'), npInfo = h('div', 'lm-np-info');
    const npTitle = h('div', 'lm-np-title'), npArtist = h('div', 'lm-np-artist'), npAlbum = h('div', 'lm-np-album');
    const npBar = h('div', 'lm-np-bar'), npFill = h('div', 'lm-np-fill'), npTimes = h('div', 'lm-np-times');
    npBar.appendChild(npFill);
    const CTRL = [
        { id: 'shuffle', ico: '⤮', label: 'Shuffle' }, { id: 'prev', ico: '⏮', label: 'Previous' }, { id: 'play', ico: '⏯', label: 'Play / pause' },
        { id: 'next', ico: '⏭', label: 'Next' }, { id: 'repeat', ico: '↻', label: 'Repeat' }, { id: 'love', ico: '♥', label: 'Love' },
    ];
    const npCtrls = h('div', 'lm-np-ctrls');
    const ctrlEls = CTRL.map((c) => { const e = h('div', 'lm-ctrl lm-glass', c.ico); e.title = c.label; npCtrls.appendChild(e); return e; });
    const npState = h('div', 'lm-np-state');
    npInfo.append(npTitle, npArtist, npAlbum, npBar, npTimes, npCtrls, npState);
    const npQueue = h('div', 'lm-np-queue lm-glass');
    const npCol = h('div', 'lm-np-col');
    npCol.append(npArt, npInfo);
    np.append(npCol, npQueue);
    const hint = h('div', 'lm-hint');
    const amb = createAmbient();
    el.append(bgA, bgB, shade, h('div', 'pod-bg'), rail, main, np, mini, clock, hint, amb.el);
    let m: MK = null, sf = 'gb', alive = true;
    let zone: 'rail' | 'content' | 'np' = 'content', navI = Math.max(0, NAV.findIndex((n) => n.id === startPage));
    let npZone: 'ctrls' | 'queue' = 'ctrls', ctrlI = 2, qI = 0;
    const pages = new Map<string, Page>();
    const stack: Page[] = [];
    let query = '';
    let podSearch = false;
    holdIdle(true);
    const api = async (path: string, params?: Record<string, unknown>, fetchOptions?: RequestInit) => {
        m = m || await musicKit();
        const r = await Promise.race([
            m.api.music(path.replace('{sf}', sf), params, fetchOptions ? { fetchOptions } : undefined),
            new Promise((_, rej) => setTimeout(() => rej(new Error('Apple Music took too long')), 20000)),
        ]) as MK;
        return r && r.data;
    };
    let bgFront = bgA, bgUrl = '';
    function backdrop(url: string | null) {
        if (!url || url === bgUrl)
            return;
        bgUrl = url;
        const back = bgFront === bgA ? bgB : bgA;
        back.style.backgroundImage = `url("${url}")`;
        back.classList.add('on');
        bgFront.classList.remove('on');
        bgFront = back;
    }
    function cur(): Page | null {
        if (stack.length)
            return stack[stack.length - 1];
        const id = NAV[navI].id;
        if (id === 'np')
            return null;
        return pages.get(id) || null;
    }
    async function load(id: string): Promise<Page> {
        const p: Page = { id, title: NAV.find((n) => n.id === id)?.label || id, shelves: [], si: 0, ci: 0, loading: true };
        pages.set(id, p);
        try {
            if (['home', 'library', 'radio'].includes(id))
                m = m || await musicKit();
            if (id === 'home') {
                const [rec, recent, heavy, added, charts] = await Promise.all([
                    api('/v1/me/recommendations', { limit: 10 }).catch(() => null),
                    api('/v1/me/recent/played', { limit: 20 }).catch(() => null),
                    api('/v1/me/history/heavy-rotation', { limit: 20 }).catch(() => null),
                    api('/v1/me/library/recently-added', { limit: 20 }).catch(() => null),
                    api('/v1/catalog/{sf}/charts', { types: 'albums,songs,playlists', limit: 20 }).catch(() => null),
                ]);
                if (recent?.data?.length)
                    p.shelves.push({ title: 'Recently played', items: items(recent.data) });
                for (const r of (rec?.data || []).slice(0, 5)) {
                    const t = r.attributes?.title?.stringForDisplay || 'For you';
                    const its = items(r.relationships?.contents?.data);
                    if (its.length)
                        p.shelves.push({ title: t, items: its });
                }
                if (heavy?.data?.length)
                    p.shelves.push({ title: 'On repeat', items: items(heavy.data) });
                if (added?.data?.length)
                    p.shelves.push({ title: 'Recently added', items: items(added.data) });
                const ch = charts?.results || {};
                if (ch.albums?.[0]?.data?.length)
                    p.shelves.push({ title: 'Top albums', items: items(ch.albums[0].data) });
                if (ch.songs?.[0]?.data?.length)
                    p.shelves.push({ title: 'Top songs', items: items(ch.songs[0].data), layout: 'tracks' });
                if (ch.playlists?.[0]?.data?.length)
                    p.shelves.push({ title: 'Top playlists', items: items(ch.playlists[0].data) });
            }
            else if (id === 'library') {
                const [pls, added, albums, artists, songs] = await Promise.all([
                    api('/v1/me/library/playlists', { limit: 100 }).catch(() => null),
                    api('/v1/me/library/recently-added', { limit: 25 }).catch(() => null),
                    api('/v1/me/library/albums', { limit: 100 }).catch(() => null),
                    api('/v1/me/library/artists', { limit: 100 }).catch(() => null),
                    api('/v1/me/library/songs', { limit: 100 }).catch(() => null),
                ]);
                const byName = (a: Item, b: Item) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });
                if (pls?.data?.length)
                    p.shelves.push({ title: 'Playlists', items: items(pls.data).sort(byName) });
                if (added?.data?.length)
                    p.shelves.push({ title: 'Recently added', items: items(added.data) });
                if (albums?.data?.length)
                    p.shelves.push({ title: 'Albums', items: items(albums.data).sort(byName) });
                if (artists?.data?.length)
                    p.shelves.push({ title: 'Artists', items: items(artists.data).sort(byName) });
                if (songs?.data?.length)
                    p.shelves.push({ title: 'Songs', items: items(songs.data), layout: 'tracks' });
            }
            else if (id === 'radio') {
                const [live, mine, ...genres] = await Promise.all([
                    api('/v1/catalog/{sf}/stations', { 'filter[featured]': 'apple-music-live-radio' }).catch(() => null),
                    api('/v1/catalog/{sf}/stations', { 'filter[identity]': 'personal' }).catch(() => null),
                    ...['Chill', 'Hip-Hop', 'Rock', 'Dance', '90s', 'Indie'].map((t) => api('/v1/catalog/{sf}/search', { term: t + ' station', types: 'stations', limit: 4 }).catch(() => null)),
                ]);
                if (mine?.data?.length)
                    p.shelves.push({ title: 'Your station', items: items(mine.data), layout: 'wide' });
                if (live?.data?.length)
                    p.shelves.push({ title: 'Live now', items: items(live.data), layout: 'wide' });
                const gs = genres.flatMap((g) => items(g?.results?.stations?.data));
                const seen = new Set<string>();
                const uniq = gs.filter((x) => (seen.has(x.id) ? false : (seen.add(x.id), true)));
                if (uniq.length)
                    p.shelves.push({ title: 'Stations', items: uniq });
            }
            else if (id === 'search') {
                buildSearch(p);
            }
            else if (id === 'podcasts') {
                const lib = await pods.library();
                p.shelves.push({ title: '', layout: 'keys', items: [{ id: 'a:find', kind: 'action', name: '⌕  Find a podcast', sub: '', artUrl: null, tiny: null, raw: null, action: findPodcast }] });
                const [first, ...more] = lib.inProgress;
                if (first)
                    p.shelves.push({ title: '', items: [epItem(first)], layout: 'continue' });
                if (lib.latest.length)
                    p.shelves.push({ title: 'New episodes', items: lib.latest.map((e) => epItem(e)), layout: 'newep' });
                if (lib.podcasts.length)
                    p.shelves.push({ title: 'Your shows', items: lib.podcasts.map(podItem) });
                if (more.length)
                    p.shelves.push({ title: 'Also in progress', items: more.map((e) => epItem(e)), layout: 'tracks' });
                p.podArt = first?.artworkUrl || lib.podcasts[0]?.artworkUrl || '';
                if (!lib.podcasts.length)
                    p.shelves[0].title = 'No podcasts yet - find one here (or subscribe in Podcasts on the tablet)';
                const firstEp = p.shelves.findIndex((s) => s.layout !== 'keys' && s.items.length);
                if (firstEp > 0) {
                    p.si = firstEp;
                    p.ci = 0;
                }
            }
            if (!p.shelves.length)
                p.error = ['home', 'library', 'radio'].includes(id) ? "Apple Music didn't answer - go to another page and back to try again" : 'Nothing here yet';
        }
        catch (e) {
            p.error = (e as Error)?.message || String(e);
        }
        if (p.error)
            setTimeout(() => {
                if (pages.get(id) === p)
                    pages.delete(id);
            }, 3000);
        p.loading = false;
        if (alive && cur() === p)
            setTimeout(() => render(), 0);
        return p;
    }
    function buildSearch(p: Page, results?: Shelf[]) {
        const keyShelves: Shelf[] = KEYS.map((row, i) => ({
            title: i === 0 && !query ? (podSearch ? 'Type a podcast name - OK on a show to see it and subscribe (it appears in Podcasts too)' : 'Type to search Apple Music - artists, albums, songs, playlists') : '',
            layout: 'keys',
            items: [...row].map((c) => ({ id: 'k:' + c, kind: 'key' as Kind, name: c, sub: '', artUrl: null, tiny: null, raw: null })),
        }));
        keyShelves[1].items.push({ id: 'k:space', kind: 'key', name: 'Space', sub: '', artUrl: null, tiny: null, raw: null }, { id: 'k:del', kind: 'key', name: '⌫', sub: '', artUrl: null, tiny: null, raw: null }, { id: 'k:clear', kind: 'key', name: 'Clear', sub: '', artUrl: null, tiny: null, raw: null });
        const rec = recentGet();
        if (rec.length)
            keyShelves.push({ title: 'Recent searches', layout: 'keys',
                items: rec.map((r) => ({ id: 'r:' + r, kind: 'key' as Kind, name: r, sub: '', artUrl: null, tiny: null, raw: null })) });
        if (!p.header) {
            const hd = h('div', 'lm-phone lm-glass');
            const qr = h('div', 'lm-phone-qr');
            qr.innerHTML = qrSvg((HUB || location.origin) + '/search?room=' + encodeURIComponent(ROOM));
            const tx = h('div', 'lm-phone-txt');
            tx.append(h('div', 'lm-phone-t1', 'Type on your phone'), h('div', 'lm-phone-t2', 'Scan with the camera - results appear here'));
            hd.append(qr, tx);
            p.header = hd;
        }
        p.shelves = [...keyShelves, ...(results || p.shelves.filter((s) => s.layout !== 'keys'))];
    }
    let searchT = 0, searchSeq = 0, jumpToResults = false;
    function setQuery(q: string) {
        query = q.toLowerCase().slice(0, 60);
        jumpToResults = true;
        navI = NAV.findIndex((n) => n.id === 'search');
        stack.length = 0;
        zone = 'content';
        const p = pages.get('search');
        if (!p) {
            load('search').then(() => typed(''));
            return;
        }
        typed('');
    }
    activeSearch = setQuery;
    const remotePlayed = () => { m = m || null; musicKit().then((mm) => { m = mm; wire(); navI = NAV.findIndex((n) => n.id === 'np'); stack.length = 0; zone = 'np'; npZone = 'ctrls'; ctrlI = 2; render(); paintNp(); }).catch(() => { }); };
    activeRemotePlay = remotePlayed;
    function typed(ch: string) {
        if (ch.startsWith('r:')) {
            setQuery(ch.slice(2));
            return;
        }
        if (ch === 'del')
            query = query.slice(0, -1);
        else if (ch === 'clear')
            query = '';
        else if (ch)
            query += ch === 'space' ? ' ' : ch.toLowerCase();
        const p = pages.get('search')!;
        buildSearch(p, p.shelves.filter((s) => s.layout !== 'keys'));
        render();
        clearTimeout(searchT);
        if (query.trim().length < 2) {
            buildSearch(p, []);
            render();
            return;
        }
        const seq = ++searchSeq;
        searchT = window.setTimeout(async () => {
            try {
                const [r, pr] = await Promise.all([
                    podSearch ? Promise.resolve(null) : api('/v1/catalog/{sf}/search', { term: query.trim(), types: 'songs,albums,artists,playlists,stations', limit: 15 }).catch(() => null),
                    pods.search(query.trim()).catch(() => [] as PodShow[]),
                ]);
                if (seq !== searchSeq)
                    return;
                const R = r?.results || {}, out: Shelf[] = [];
                if (R.songs?.data?.length)
                    out.push({ title: 'Songs', items: items(R.songs.data), layout: 'tracks' });
                if (R.albums?.data?.length)
                    out.push({ title: 'Albums', items: items(R.albums.data) });
                if (R.artists?.data?.length)
                    out.push({ title: 'Artists', items: items(R.artists.data) });
                if (R.playlists?.data?.length)
                    out.push({ title: 'Playlists', items: items(R.playlists.data) });
                if (R.stations?.data?.length)
                    out.push({ title: 'Stations', items: items(R.stations.data), layout: 'wide' });
                if (pr.length)
                    out.splice(Math.min(2, out.length), 0, { title: 'Podcasts', items: pr.map(podItem) });
                if (out.length)
                    recentAdd(query);
                buildSearch(p, out.length ? out : [{ title: 'No results', items: [] }]);
                if (jumpToResults && out.length) {
                    p.si = p.shelves.findIndex((s) => s.layout !== 'keys');
                    p.ci = 0;
                }
                jumpToResults = false;
                render();
            }
            catch (e) {
                toast('Search failed', (e as Error).message);
            }
        }, 550);
    }
    function findPodcast() {
        podSearch = true;
        query = '';
        navI = NAV.findIndex((n) => n.id === 'search');
        stack.length = 0;
        zone = 'content';
        pages.delete('search');
        render();
    }
    async function openDetail(it: Item) {
        const p: Page = { id: 'detail', title: it.name, shelves: [], si: 0, ci: 0, loading: true };
        stack.push(p);
        zone = 'content';
        render();
        if (it.kind === 'podcast') {
            await openPodcast(it, p);
            return;
        }
        try {
            const t = it.raw.type as string, isLib = /^library-/.test(t);
            if (it.kind === 'artist') {
                if (isLib) {
                    const al = await api('/v1/me/library/artists/' + it.id + '/albums', { limit: 50 });
                    p.shelves.push({ title: 'Albums', items: items(al?.data) });
                }
                else {
                    const [top, al] = await Promise.all([
                        api('/v1/catalog/{sf}/artists/' + it.id + '/view/top-songs', { limit: 20 }).catch(() => null),
                        api('/v1/catalog/{sf}/artists/' + it.id + '/albums', { limit: 50 }).catch(() => null),
                    ]);
                    if (top?.data?.length)
                        p.shelves.push({ title: 'Top songs', items: items(top.data).map((x) => ({ ...x, raw: { ...x.raw, __container: { songs: (top.data as MK[]).map((s) => s.id) } } })), layout: 'tracks' });
                    if (al?.data?.length)
                        p.shelves.push({ title: 'Albums', items: items(al.data) });
                }
            }
            else {
                const path = it.kind === 'album' ? (isLib ? '/v1/me/library/albums/' + it.id + '/tracks' : '/v1/catalog/{sf}/albums/' + it.id + '/tracks')
                    : (isLib ? '/v1/me/library/playlists/' + it.id + '/tracks' : '/v1/catalog/{sf}/playlists/' + it.id + '/tracks');
                const tr = await api(path, { limit: 100 });
                const tracks = items(tr?.data).map((x, i) => ({ ...x, idx: i, raw: { ...x.raw, __container: { [it.kind]: (it.raw.attributes?.playParams?.id) || it.id } } }));
                const actions: Item[] = [
                    { id: 'a:play', kind: 'action', name: '▶  Play', sub: '', artUrl: null, tiny: null, raw: null, action: () => play(it) },
                    { id: 'a:shuffle', kind: 'action', name: '⤮  Shuffle', sub: '', artUrl: null, tiny: null, raw: null, action: () => play(it, { shuffle: true }) },
                ];
                if (!isLib && !/^pl\.u-/.test(it.id) && (it.kind === 'album' || it.kind === 'playlist'))
                    actions.push({ id: 'a:add', kind: 'action', name: '＋  Add to library', sub: '', artUrl: null, tiny: null, raw: null, action: () => addToLibrary(it) });
                p.shelves.push({ title: '', items: actions, layout: 'keys' });
                p.shelves.push({ title: tracks.length + ' songs', items: tracks, layout: 'tracks' });
            }
            const hd = h('div', 'lm-detail-head');
            const a = h('div', 'lm-detail-art lm-art' + (it.kind === 'artist' ? ' round' : ''));
            if (it.artUrl)
                a.style.backgroundImage = `url("${art(it.raw.attributes?.artwork, 600) || it.artUrl}")`;
            else
                coverFor(it, a);
            const tx = h('div', 'lm-detail-txt');
            tx.append(h('div', 'lm-detail-kind', it.kind.toUpperCase()), h('div', 'lm-detail-name', it.name), h('div', 'lm-detail-sub', it.sub));
            const desc = it.raw.attributes?.editorialNotes?.short || it.raw.attributes?.description?.short || '';
            if (desc)
                tx.appendChild(h('div', 'lm-detail-desc', String(desc).replace(/<[^>]+>/g, '')));
            hd.append(a, tx);
            p.header = hd;
            backdrop(it.tiny);
        }
        catch (e) {
            p.error = (e as Error)?.message || String(e);
        }
        p.loading = false;
        if (cur() === p)
            render();
    }
    async function openPodcast(it: Item, p: Page) {
        try {
            const d = await pods.show(it.raw.pod.feedUrl);
            const show = { ...it.raw.pod, ...d.podcast } as PodShow;
            const eps = d.episodes.map((e) => epItem(e, false, show));
            const resume = d.episodes.find((e) => e.positionMs > 30000 && !e.played) || d.episodes.find((e) => !e.played) || d.episodes[0];
            const actions: Item[] = [];
            if (resume)
                actions.push({ id: 'a:play', kind: 'action', name: resume.positionMs > 30000 ? '▶  Resume' : '▶  Play latest', sub: '', artUrl: null, tiny: null, raw: null, action: () => playEpisode(resume, show) });
            actions.push({ id: 'a:sub', kind: 'action', name: show.subscribed ? '✓  Subscribed' : '＋  Subscribe', sub: '', artUrl: null, tiny: null, raw: null, action: async () => {
                    try {
                        const on = !show.subscribed;
                        await pods.subscribe(show, on);
                        show.subscribed = on;
                        actions[actions.length - 1].name = on ? '✓  Subscribed' : '＋  Subscribe';
                        toast(on ? 'Subscribed' : 'Unsubscribed', show.title + (on ? ' - also in Podcasts' : ''));
                        pages.delete('podcasts');
                        render();
                    }
                    catch (e) {
                        toast("Couldn't change that", (e as Error).message);
                    }
                } });
            p.shelves.push({ title: '', items: actions, layout: 'keys' });
            p.shelves.push({ title: eps.length + ' episodes', items: eps, layout: 'tracks' });
            const hd = h('div', 'lm-detail-head');
            const a = h('div', 'lm-detail-art lm-art');
            if (show.artworkUrl)
                a.style.backgroundImage = `url("${podArt(show.artworkUrl)}")`;
            else
                coverFor(it, a);
            p.podArt = show.artworkUrl || '';
            const tx = h('div', 'lm-detail-txt');
            tx.append(h('div', 'lm-detail-kind', 'PODCAST'), h('div', 'lm-detail-name', show.title), h('div', 'lm-detail-sub', show.author || ''));
            if (show.description)
                tx.appendChild(h('div', 'lm-detail-desc', String(show.description).replace(/<[^>]+>/g, '').slice(0, 300)));
            hd.append(a, tx);
            p.header = hd;
        }
        catch (e) {
            p.error = (e as Error)?.message || String(e);
        }
        p.loading = false;
        if (cur() === p)
            render();
    }
    function playEpisode(e: PodEpisode, show?: PodShow) {
        try {
            if (m?.isPlaying)
                m.pause();
        }
        catch { }
        nav.push(podPlayer(e, show));
    }
    async function play(it: Item, opts: {
        shuffle?: boolean;
    } = {}) {
        try {
            m = m || await musicKit();
            const MK_ = (window as MK).MusicKit;
            m.shuffleMode = opts.shuffle ? (MK_.PlayerShuffleMode?.songs ?? 1) : (MK_.PlayerShuffleMode?.off ?? 0);
            const c = it.raw?.__container;
            if (c && it.kind === 'song') {
                const key = Object.keys(c)[0];
                await m.setQueue({ [key]: c[key], startWith: it.idx ?? 0, startPosition: it.idx ?? 0 });
            }
            else {
                const pp = it.raw?.attributes?.playParams || {};
                const kind = it.kind === 'artist' ? null : it.kind;
                if (!kind) {
                    openDetail(it);
                    return;
                }
                await m.setQueue({ [kind]: pp.id || it.id });
            }
            await m.play();
            wire();
            navI = NAV.findIndex((n) => n.id === 'np');
            stack.length = 0;
            zone = 'np';
            npZone = 'ctrls';
            ctrlI = 2;
            render();
            paintNp();
        }
        catch (e) {
            toast("Couldn't play " + it.name, (e as Error)?.message || '');
        }
    }
    async function addToLibrary(it: Item) {
        try {
            await api('/v1/me/library', { ['ids[' + (it.kind === 'album' ? 'albums' : 'playlists') + ']']: it.id }, { method: 'POST' });
            toast('Added to your library', it.name);
            pages.delete('library');
        }
        catch (e) {
            toast("Couldn't add " + it.name, (e as Error).message);
        }
    }
    async function love() {
        const n = m?.nowPlayingItem;
        if (!n)
            return;
        const pp = n.attributes?.playParams || {};
        const id = pp.catalogId || (pp.isLibrary ? null : n.id);
        if (!id) {
            toast('Love', "This one isn't in the Apple Music catalogue");
            return;
        }
        try {
            await api('/v1/me/ratings/songs/' + id, undefined, { method: 'PUT', body: JSON.stringify({ type: 'rating', attributes: { value: 1 } }) });
            toast('Loved', n.title || '');
        }
        catch (e) {
            toast("Couldn't love it", (e as Error).message);
        }
    }
    let wired = false;
    const onItem = () => { paintNp(); paintMini(); };
    const onState = () => { paintNp(); paintMini(); };
    function wire() {
        if (wired || !m)
            return;
        wired = true;
        m.addEventListener('nowPlayingItemDidChange', onItem);
        m.addEventListener('playbackStateDidChange', onState);
        m.addEventListener('queueItemsDidChange', onItem);
    }
    const mosaics = new Map<string, string[] | null>();
    const tint = (id: string) => {
        let n = 0;
        for (const c of id)
            n = (n * 31 + c.charCodeAt(0)) >>> 0;
        return n % 360;
    };
    function paintMosaic(a: HTMLElement, urls: string[]) {
        const g = h('div', 'lm-mosaic' + (urls.length < 4 ? ' one' : ''));
        urls.slice(0, urls.length >= 4 ? 4 : 1).forEach((u) => { const i = h('i'); i.style.backgroundImage = `url("${u}")`; g.appendChild(i); });
        a.innerHTML = '';
        a.appendChild(g);
    }
    function coverFor(it: Item, a: HTMLElement) {
        const hue = tint(it.id);
        a.classList.add('lm-gen');
        a.textContent = it.name;
        a.style.background = `linear-gradient(150deg, hsl(${hue} 70% 55%), hsl(${(hue + 40) % 360} 65% 28%))`;
        if (it.kind !== 'playlist')
            return;
        const hit = mosaics.get(it.id);
        if (hit) {
            paintMosaic(a, hit);
            return;
        }
        if (hit === null)
            return;
        mosaics.set(it.id, null);
        api((/^library-/.test(it.raw.type) ? '/v1/me/library/playlists/' : '/v1/catalog/{sf}/playlists/') + it.id + '/tracks', { limit: 12 }).then((r) => {
            const seen = new Set<string>(), urls: string[] = [];
            for (const t of r?.data || []) {
                const u = art(t.attributes?.artwork, 200);
                const k = t.attributes?.albumName || u;
                if (u && !seen.has(k)) {
                    seen.add(k);
                    urls.push(u);
                }
                if (urls.length >= 4)
                    break;
            }
            if (urls.length) {
                mosaics.set(it.id, urls);
                if (a.isConnected)
                    paintMosaic(a, urls);
            }
        }).catch(() => { });
    }
    const tick = window.setInterval(() => {
        clock.textContent = fmtTime(new Date());
        if (!m || !m.nowPlayingItem)
            return;
        const t = m.currentPlaybackTime || 0, d = m.currentPlaybackDuration || 0, f = d ? Math.min(1, t / d) : 0;
        npFill.style.transform = `scaleX(${f})`;
        miniFill.style.transform = `scaleX(${f})`;
        npTimes.textContent = d ? mmss(t) + '  ·  ' + mmss(d) : '';
    }, 500);
    function paintMini() {
        const n = m?.nowPlayingItem;
        const show = Boolean(n) && NAV[navI].id !== 'np' && !ambOn;
        mini.classList.toggle('on', show);
        if (!n)
            return;
        const a = art(n.artwork, 120);
        miniArt.style.backgroundImage = a ? `url("${a}")` : '';
        miniTxt.innerHTML = '';
        miniTxt.append(h('div', 'lm-mini-t', (m.isPlaying ? '' : '❚❚  ') + (n.title || '')), h('div', 'lm-mini-s', n.artistName || ''));
    }
    function paintNp() {
        const n = m?.nowPlayingItem;
        if (!n) {
            npTitle.textContent = 'Nothing playing';
            npArtist.textContent = 'Pick something from Home, Library, Search or Radio';
            npAlbum.textContent = '';
            npQueue.innerHTML = '';
            return;
        }
        const big = art(n.artwork, 900);
        npArt.style.backgroundImage = big ? `url("${big}")` : '';
        npTitle.textContent = n.title || '';
        npArtist.textContent = n.artistName || '';
        npAlbum.textContent = n.albumName || '';
        const S = (window as MK).MusicKit.PlaybackStates, s = m.playbackState;
        npState.textContent = s === S.paused ? 'Paused' : s === S.loading || s === S.waiting || s === S.stalled ? 'Loading…' : '';
        el.classList.toggle('lm-playing', s === S.playing);
        ctrlEls[2].textContent = s === S.playing ? '❚❚' : '▶';
        ctrlEls[0].classList.toggle('lit', Boolean(m.shuffleMode));
        ctrlEls[4].classList.toggle('lit', Boolean(m.repeatMode));
        if (NAV[navI].id === 'np')
            backdrop(art(n.artwork, 48));
        amb.setTrack(n.title || '', n.artistName || '', art(n.artwork, 300), '#7a5cff');
        amb.setPlaying(s === S.playing);
        npQueue.innerHTML = '';
        npQueue.appendChild(h('div', 'lm-q-head', 'Up next'));
        const q = m.queue?.items || [], pos = m.queue?.position ?? m.nowPlayingItemIndex ?? 0;
        const next = q.slice(pos + 1, pos + 9);
        if (!next.length)
            npQueue.appendChild(h('div', 'lm-q-empty', 'End of the queue'));
        next.forEach((it: MK, i: number) => {
            const row = h('div', 'lm-q-row' + (zone === 'np' && npZone === 'queue' && qI === i ? ' focused' : ''));
            const qa = h('div', 'lm-q-art');
            const u = art(it.artwork || it.attributes?.artwork, 96);
            if (u)
                qa.style.backgroundImage = `url("${u}")`;
            const t = h('div', 'lm-q-txt');
            t.append(h('div', 'lm-q-t', it.title || it.attributes?.name || ''), h('div', 'lm-q-s', it.artistName || it.attributes?.artistName || ''));
            row.append(qa, t);
            npQueue.appendChild(row);
        });
        paintCtrls();
    }
    function paintCtrls() { ctrlEls.forEach((e, i) => e.classList.toggle('focused', zone === 'np' && npZone === 'ctrls' && i === ctrlI)); }
    function paintRail() {
        navEls.forEach((e, i) => { e.classList.toggle('active', i === navI && NAV[i].id !== 'exit'); e.classList.toggle('focused', zone === 'rail' && i === navI); });
        hint.textContent = NAV[navI].id === 'exit' ? 'OK  Stop the music and go back to [re]tuned   ·   Back  Leave it playing' : hint.textContent;
    }
    let renderSeq = 0;
    async function render() {
        const seq = ++renderSeq;
        navEls.forEach((e, i) => { e.classList.toggle('active', i === navI); e.classList.toggle('focused', zone === 'rail' && i === navI); });
        const id = NAV[navI].id;
        const isNp = id === 'np' && !stack.length;
        el.classList.toggle('lm-on-np', isNp);
        if (isNp) {
            paintNp();
            paintMini();
            hintFor();
            return;
        }
        let p = cur();
        if (!p) {
            pageTitle.textContent = NAV[navI].label;
            track.innerHTML = '';
            track.appendChild(h('div', 'lm-loading', 'Loading…'));
            p = await load(id);
            if (seq !== renderSeq)
                return;
        }
        pageTitle.textContent = stack.length ? '' : p.id === 'search' ? (podSearch ? 'Find a podcast' : 'Search') + (query ? '  ·  “' + query + '”' : '') : p.title;
        track.innerHTML = '';
        const podPage = p.podArt !== undefined || (p.id === 'search' && podSearch);
        el.classList.toggle('lm-pod', podPage);
        if (podPage) {
            const pa = p.podArt || '';
            podPalette(pa).then((c) => {
                if (cur() === p)
                    applyPalette(el, c);
            });
        }
        if (p.header)
            track.appendChild(p.header);
        if (p.loading)
            track.appendChild(h('div', 'lm-loading', 'Loading…'));
        if (p.error && !p.shelves.length)
            track.appendChild(h('div', 'lm-loading', p.error));
        const shelfEls: HTMLElement[] = [];
        p.shelves.forEach((s, si) => {
            const se = h('div', 'lm-shelf lm-' + (s.layout || 'cards') + (s.layout === 'keys' && s.items.length > 14 ? ' dense' : '') + (s.items[0]?.id.startsWith('r:') ? ' recent' : ''));
            if (s.title)
                se.appendChild(h('div', 'lm-shelf-title', s.title));
            const row = h('div', 'lm-row');
            const start = s.layout === 'keys' ? 0 : Math.max(0, (si === p!.si ? p!.ci : 0) - (s.layout === 'tracks' ? 2 : 4));
            const vis = s.layout === 'keys' ? s.items : s.items.slice(start, start + (s.layout === 'tracks' ? 6 : s.layout === 'wide' || s.layout === 'newep' ? 6 : 8));
            vis.forEach((it, j) => {
                const ci = s.layout === 'keys' ? j : start + j;
                const c = h('div', 'lm-card k-' + it.kind + (zone === 'content' && si === p!.si && ci === p!.ci ? ' focused' : ''));
                if (s.layout === 'keys') {
                    c.classList.add('lm-glass');
                    c.textContent = it.name;
                }
                else if (s.layout === 'continue' && it.kind === 'episode') {
                    const ep = it.raw.ep as PodEpisode;
                    c.classList.add('pod-glass', 'pod-cont');
                    const ca = h('div', 'pod-cont-art');
                    if (it.artUrl)
                        ca.style.backgroundImage = `url("${it.artUrl}")`;
                    const tx = h('div', 'pod-cont-txt');
                    const leftS = ep.durationSec ? Math.max(0, ep.durationSec - ep.positionMs / 1000) : 0;
                    tx.append(h('div', 'pod-eyebrow', 'CONTINUE LISTENING'), h('div', 'pod-cont-title', it.name), h('div', 'pod-cont-sub', [ep.podcastTitle, leftS ? Math.round(leftS / 60) + ' min left' : ''].filter(Boolean).join('  ·  ')));
                    if (ep.durationSec) {
                        const b = h('div', 'pod-bar'), f = h('div', 'pod-fill');
                        f.style.transform = `scaleX(${Math.min(1, ep.positionMs / 1000 / ep.durationSec)})`;
                        b.appendChild(f);
                        tx.appendChild(b);
                    }
                    c.append(ca, tx, h('div', 'pod-play', '▶'));
                }
                else if (s.layout === 'newep' && it.kind === 'episode') {
                    const ep = it.raw.ep as PodEpisode;
                    c.classList.add('pod-new-card');
                    const na = h('div', 'pod-new-art');
                    if (it.artUrl)
                        na.style.backgroundImage = `url("${it.artUrl}")`;
                    if (ep.durationSec)
                        na.appendChild(h('div', 'pod-dur', Math.round(ep.durationSec / 60) + ' min'));
                    c.append(na, h('div', 'pod-new-title', it.name), h('div', 'pod-new-sub', [ep.podcastTitle, ep.pubDate ? new Date(ep.pubDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : ''].filter(Boolean).join('  ·  ')));
                }
                else if (s.layout === 'tracks') {
                    const ta = h('div', 'lm-t-art');
                    const tu = it.kind === 'episode' ? it.artUrl : art(it.raw.attributes?.artwork, 120);
                    if (tu)
                        ta.style.backgroundImage = `url("${tu}")`;
                    const tt = h('div', 'lm-t-txt');
                    tt.append(h('div', 'lm-t-name', it.name), h('div', 'lm-t-sub', it.sub));
                    const ep = it.kind === 'episode' ? it.raw.ep as PodEpisode : null;
                    const dur = ep ? (ep.durationSec || 0) * 1000 : it.raw.attributes?.durationInMillis;
                    c.classList.add('lm-glass');
                    c.append(ta, tt, h('div', 'lm-t-dur', dur ? (dur >= 3600e3 ? Math.floor(dur / 3600e3) + 'h ' + Math.round((dur % 3600e3) / 60e3) + 'm' : mmss(dur / 1000)) : ''));
                    if (ep && ep.durationSec && ep.positionMs > 30000 && !ep.played) {
                        const pb = h('div', 'lm-t-prog');
                        pb.style.transform = `scaleX(${Math.min(1, ep.positionMs / 1000 / ep.durationSec)})`;
                        c.appendChild(pb);
                    }
                    if (ep?.played)
                        c.classList.add('played');
                }
                else {
                    const a = h('div', 'lm-art' + (it.kind === 'artist' ? ' round' : ''));
                    if (it.artUrl)
                        a.style.backgroundImage = `url("${it.artUrl}")`;
                    else
                        coverFor(it, a);
                    if (it.kind === 'station' && it.raw.attributes?.isLive)
                        a.appendChild(h('div', 'lm-live', 'LIVE'));
                    if (it.kind === 'podcast' && it.raw.pod?.unplayed)
                        a.appendChild(h('div', 'pod-pill', it.raw.pod.unplayed + ' new'));
                    c.append(a, h('div', 'lm-name', it.name), h('div', 'lm-sub', it.sub));
                }
                row.appendChild(c);
            });
            if (!s.items.length && s.title !== 'No results')
                row.appendChild(h('div', 'lm-sub', 'Nothing here'));
            se.appendChild(row);
            track.appendChild(se);
            shelfEls.push(se);
        });
        const fs = shelfEls[p.si];
        const y = fs && p.si > 0 ? Math.max(0, fs.offsetTop - 140) : 0;
        track.style.transform = `translateY(${-y}px)`;
        const it = p.shelves[p.si]?.items[p.ci];
        if (it?.tiny)
            backdrop(it.tiny);
        paintMini();
        hintFor();
    }
    function hintFor() {
        const id = NAV[navI].id;
        hint.textContent = zone === 'rail' ? '▲▼  Section   ·   ▶ / OK  Open   ·   Back  Leave ' + brandPrefix() + 'Music (music keeps playing)'
            : id === 'np' && !stack.length ? (npZone === 'ctrls' ? '◀ ▶  Controls   ·   OK  Select   ·   ▼  Up next   ·   Back  Menu' : '▲▼  Up next   ·   OK  Play this now   ·   ▲  Controls')
                : id === 'search' && !stack.length ? 'OK  Type   ·   ▼  Results   ·   Back  Menu'
                    : 'OK  Play / open   ·   Back  ' + (stack.length ? 'Back' : 'Menu');
    }
    const AMBIENT_MS = 2 * 60e3;
    let ambT = 0, ambOn = false;
    const wake = () => {
        if (ambOn) {
            ambOn = false;
            amb.stop();
            el.classList.remove('ambient-on');
        }
        clearTimeout(ambT);
        ambT = window.setTimeout(() => {
            if (!alive || !m?.isPlaying)
                return wake();
            ambOn = true;
            el.classList.add('ambient-on');
            amb.start();
            mini.classList.remove('on');
        }, AMBIENT_MS);
    };
    wake();
    (async () => {
        try {
            m = await musicKit();
            sf = m.storefrontId || 'gb';
            if (m.nowPlayingItem)
                wire();
        }
        catch (e) {
            toast('Apple Music', (e as Error).message);
        }
        if (!alive)
            return;
        if (startPage === 'np')
            zone = 'np';
        if (initialQuery) {
            setQuery(initialQuery);
            return;
        }
        render();
    })();
    function moveContent(k: Key): boolean {
        const p = cur();
        if (!p || !p.shelves.length) {
            if (k === 'left') {
                zone = 'rail';
                render();
            }
            return true;
        }
        const sh = p.shelves[p.si];
        const keysRow = sh?.layout === 'keys';
        if (k === 'right' && p.ci < (sh?.items.length || 1) - 1)
            p.ci++;
        else if (k === 'left') {
            if (p.ci > 0)
                p.ci--;
            else {
                zone = 'rail';
            }
        }
        else if (k === 'down' && p.si < p.shelves.length - 1) {
            const nx = p.shelves[p.si + 1];
            p.si++;
            p.ci = keysRow && nx.layout === 'keys' ? Math.min(p.ci, nx.items.length - 1) : nx.layout === 'keys' ? Math.min(p.ci, nx.items.length - 1) : 0;
            while (p.si < p.shelves.length - 1 && !p.shelves[p.si].items.length)
                p.si++;
        }
        else if (k === 'up' && p.si > 0) {
            p.si--;
            while (p.si > 0 && !p.shelves[p.si].items.length)
                p.si--;
            p.ci = Math.min(p.ci, Math.max(0, p.shelves[p.si].items.length - 1));
            if (p.shelves[p.si].layout !== 'keys' && !keysRow)
                p.ci = Math.min(p.ci, p.shelves[p.si].items.length - 1);
        }
        render();
        return true;
    }
    function okContent() {
        const p = cur();
        const it = p?.shelves[p.si]?.items[p.ci];
        if (!it)
            return;
        if (it.kind === 'key') {
            typed(it.id.startsWith('r:') ? it.id : it.id.slice(2));
            return;
        }
        if (it.kind === 'action') {
            it.action?.();
            return;
        }
        if (it.kind === 'album' || it.kind === 'playlist' || it.kind === 'artist' || it.kind === 'podcast') {
            openDetail(it);
            return;
        }
        if (it.kind === 'episode') {
            playEpisode(it.raw.ep, it.raw.pod);
            return;
        }
        play(it);
    }
    function okNp() {
        if (!m)
            return;
        if (npZone === 'queue') {
            const pos = m.queue?.position ?? m.nowPlayingItemIndex ?? 0;
            m.changeToMediaAtIndex(pos + 1 + qI).catch(() => { });
            npZone = 'ctrls';
            paintNp();
            return;
        }
        const id = CTRL[ctrlI].id;
        if (id === 'play') {
            if (m.isPlaying)
                m.pause();
            else
                m.play().catch(() => { });
        }
        else if (id === 'prev')
            (m.currentPlaybackTime > 5 ? m.seekToTime(0) : m.skipToPreviousItem()).catch(() => { });
        else if (id === 'next')
            m.skipToNextItem().catch(() => { });
        else if (id === 'shuffle') {
            m.shuffleMode = m.shuffleMode ? 0 : 1;
            toast(m.shuffleMode ? 'Shuffle on' : 'Shuffle off');
            paintNp();
        }
        else if (id === 'repeat') {
            m.repeatMode = (m.repeatMode + 1) % 3;
            toast(['Repeat off', 'Repeat this song', 'Repeat all'][m.repeatMode] || 'Repeat');
            paintNp();
        }
        else if (id === 'love')
            love();
    }
    let shown = false;
    const stop = () => {
        alive = false;
        clearInterval(tick);
        clearTimeout(ambT);
        clearTimeout(searchT);
        amb.stop();
        holdIdle(false);
        if (activeSearch === setQuery)
            activeSearch = null;
        if (activeRemotePlay === remotePlayed)
            activeRemotePlay = null;
        if (m && wired) {
            m.removeEventListener('nowPlayingItemDidChange', onItem);
            m.removeEventListener('playbackStateDidChange', onState);
            m.removeEventListener('queueItemsDidChange', onItem);
        }
    };
    return {
        el,
        onShow() {
            if (!alive)
                return;
            if (!shown) {
                shown = true;
                return;
            }
            pages.delete('podcasts');
            const top = stack[stack.length - 1];
            if (top && top.id === 'detail' && top.shelves.some((sh) => sh.items.some((x) => x.kind === 'episode'))) {
                const pi = top.shelves.flatMap((sh) => sh.items).find((x) => x.kind === 'episode')?.raw.pod;
                if (pi) {
                    const si = top.si, ci = top.ci;
                    top.shelves = [];
                    top.loading = true;
                    openPodcast({ id: 'p:' + pi.feedUrl, kind: 'podcast', name: pi.title, sub: '', artUrl: pi.artworkUrl, tiny: null, raw: { pod: pi } }, top).then(() => { top.si = si; top.ci = ci; render(); });
                    return;
                }
            }
            render();
        },
        onKey(k) {
            if (ambOn) {
                wake();
                paintMini();
                return true;
            }
            wake();
            if (k === 'playpause') {
                if (m) {
                    if (m.isPlaying)
                        m.pause();
                    else
                        m.play().catch(() => { });
                }
                return true;
            }
            if (zone === 'rail') {
                if ((k === 'up' && navI > 0) || (k === 'down' && navI < NAV.length - 1)) {
                    if (podSearch) {
                        podSearch = false;
                        query = '';
                        pages.delete('search');
                    }
                }
                if (k === 'up' && navI > 0) {
                    navI--;
                    stack.length = 0;
                    if (NAV[navI].id !== 'exit')
                        render();
                    else
                        paintRail();
                }
                else if (k === 'down' && navI < NAV.length - 1) {
                    navI++;
                    stack.length = 0;
                    if (NAV[navI].id !== 'exit')
                        render();
                    else
                        paintRail();
                }
                else if (k === 'right' || k === 'ok') {
                    if (NAV[navI].id === 'exit') {
                        try {
                            m?.stop();
                        }
                        catch { }
                        stop();
                        nav.back();
                        return true;
                    }
                    zone = NAV[navI].id === 'np' ? 'np' : 'content';
                    render();
                }
                else if (k === 'back') {
                    stop();
                    nav.back();
                }
                return true;
            }
            if (zone === 'np' && NAV[navI].id === 'np' && !stack.length) {
                if (k === 'back') {
                    zone = 'rail';
                    render();
                    return true;
                }
                if (npZone === 'ctrls') {
                    if (k === 'left') {
                        if (ctrlI > 0)
                            ctrlI--;
                        else {
                            zone = 'rail';
                            render();
                            return true;
                        }
                        paintCtrls();
                    }
                    else if (k === 'right' && ctrlI < CTRL.length - 1) {
                        ctrlI++;
                        paintCtrls();
                    }
                    else if (k === 'down') {
                        npZone = 'queue';
                        qI = 0;
                        paintNp();
                        hintFor();
                    }
                    else if (k === 'ok')
                        okNp();
                }
                else {
                    const n = Math.min(8, Math.max(0, (m?.queue?.items?.length || 0) - ((m?.queue?.position ?? 0) + 1)));
                    if (k === 'up') {
                        if (qI > 0)
                            qI--;
                        else
                            npZone = 'ctrls';
                        paintNp();
                        hintFor();
                    }
                    else if (k === 'down' && qI < n - 1) {
                        qI++;
                        paintNp();
                    }
                    else if (k === 'left') {
                        zone = 'rail';
                        render();
                    }
                    else if (k === 'ok')
                        okNp();
                }
                return true;
            }
            if (k === 'back') {
                if (stack.length) {
                    stack.pop();
                }
                else
                    zone = 'rail';
                render();
                return true;
            }
            if (k === 'ok') {
                okContent();
                return true;
            }
            if (k === 'up' || k === 'down' || k === 'left' || k === 'right')
                return moveContent(k);
            return true;
        },
        destroy: stop,
    };
}
