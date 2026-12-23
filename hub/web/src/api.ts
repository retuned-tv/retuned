const qs = new URLSearchParams(location.search);
const store = {
    get(k: string): string | null {
        try {
            return localStorage.getItem(k);
        }
        catch {
            return null;
        }
    },
    set(k: string, v: string) {
        try {
            localStorage.setItem(k, v);
        }
        catch { }
    },
};
export const HUB = (qs.get('hub') || store.get('lfx.hub') || '').replace(/\/+$/, '');
if (HUB)
    store.set('lfx.hub', HUB);
export const ROOM = qs.get('room') || store.get('lfx.room') || 'living';
export const recsFeedback = (ratingKey: string, kind: 'seen' | 'nope') => post<{
    ok: boolean;
}>('/api/recs/feedback', { room: ROOM, ratingKey, kind }).then((r) => r.ok).catch(() => false);
store.set('lfx.room', ROOM);
export function setRoom(r: string) {
    store.set('lfx.room', r);
    try {
        (window as any).RetunedNative?.setRoom?.(r);
    }
    catch { }
    const q = new URLSearchParams(location.search);
    q.set('room', r);
    if (HUB)
        q.set('hub', HUB);
    location.search = '?' + q.toString();
}
export interface Episode {
    season: number | null;
    episode: number | null;
    title: string;
    ratingKey: string;
    showRatingKey: string | null;
}
export interface Intents {
    play: string;
    package: string;
    action: string;
    launchFirst: boolean;
    launchDelayMs: {
        cold: number;
        warm: number;
    };
    verified: boolean;
}
export interface Card {
    reason?: string;
    ratingKey: string;
    title: string;
    seasonTitle: string | null;
    year: number | null;
    type: string;
    summary: string;
    posterUrl: string | null;
    backdropUrl: string | null;
    clearLogoUrl: string | null;
    stillUrl: string | null;
    progress: number;
    watched?: boolean;
    durationMs: number | null;
    viewOffsetMs: number;
    remainingMin: number | null;
    episode: Episode | null;
    contentRating: string | null;
    genres: string[];
    seasonal?: string;
    blurColors: Record<string, string> | null;
    playback: {
        ratingKey: string;
        machineIdentifier: string;
        intents: Intents;
    };
}
export interface Item extends Card {
    tagline: string | null;
    cast: string[];
    directors: string[];
    rating: number | null;
    nextEpisode: Card | null;
    moreLikeThis: Card[];
    childCount: number | null;
    seasons: {
        ratingKey: string;
        title: string;
        index: number | null;
        leafCount: number;
        viewedLeafCount: number;
    }[] | null;
    seasonKey: string | null;
    episodes: Card[] | null;
}
export interface Weather {
    place: string;
    tempC: number;
    feelsLikeC: number;
    summary: string;
    icon: string | null;
    humidity: number | null;
    windMph: number | null;
    gustMph: number | null;
    windDir: string | null;
    highC: number | null;
    lowC: number | null;
    rainNextPct: number | null;
    sunrise: string | null;
    sunset: string | null;
    code?: number | null;
    source?: 'WeatherKit' | 'OpenWeatherMap';
    uvIndex?: number | null;
    pressureMb?: number | null;
    visibilityKm?: number | null;
    rainSoon?: {
        startsInMin: number;
        startsAt: string;
        chance: number | null;
        heavy: boolean;
    } | null;
    rainStops?: {
        stopsInMin: number;
        stopsAt: string;
    } | null;
    alerts?: {
        id: string;
        title: string;
        severity: string;
        area: string | null;
        expires: string | null;
        url: string | null;
    }[];
    forecast: {
        time: string;
        tempC: number;
        icon: string | null;
        summary: string;
        rainPct: number | null;
        windMph: number | null;
    }[];
    daily: {
        date: string;
        highC: number;
        lowC: number;
        rainPct: number;
        icon: string | null;
        summary: string;
    }[];
}
export interface App {
    id: string;
    type: 'app' | 'tv_input' | 'pcpower' | 'ring';
    label: string;
    package?: string;
    inputId?: string;
    featured?: boolean;
}
export interface Profile {
    musicAccount?: string;
    ytAccount?: string;
    pipButtons?: {
        netflix?: 'live' | 'cam' | 'ring';
        youtube?: 'live' | 'cam' | 'ring';
    };
    ring?: boolean;
    id: string;
    name: string;
    hero: {
        mode: 'media' | 'collage';
        caption?: string;
        followsFocus: boolean;
    };
    rows: {
        id: string;
        title: string;
        discreet?: boolean;
    }[];
    startupFocus: {
        row: string;
        index?: number;
        appId?: string;
    };
    apps: App[];
    screensaver?: 'posters' | 'clock';
    lite?: boolean;
    idleMin?: number;
    waBadge?: boolean;
    brand?: string;
    guest?: boolean;
    events?: 'own';
    menuHide?: string[];
    liveOneClick?: boolean;
    liveTv?: string[];
    menuOrder?: string[];
    menuAfterHome?: string[];
    plexUser?: number;
    ytViewer?: string;
    tubeName?: string;
    brandWord?: string;
    gamesName?: string;
}
// The default brand shows the [re]tuned. wordmark; a custom brand name (profiles.json "brand") shows as text.
export const brandEl = (cls: string, p?: Profile): HTMLElement => {
    const n = brandName(p);
    const el = document.createElement(cls.startsWith('splash') || cls.startsWith('menu') ? 'div' : 'span');
    el.className = cls;
    if (n === 'RETUNED') {
        const i = document.createElement('img');
        i.src = 'wordmark.svg';
        i.alt = '[re]tuned.';
        el.classList.add('wordmark');
        el.appendChild(i);
    }
    else
        el.textContent = n;
    return el;
};
export const brandPrefix = () => localStorage.getItem('lfx.brandWord') || '';
export const brandName = (p?: Profile) => {
    const b = (p && p.brand) || localStorage.getItem('lfx.brand') || 'RETUNED';
    if (p) {
        try {
            localStorage.setItem('lfx.brand', p.brand || 'RETUNED');
            localStorage.setItem('lfx.brandWord', p.brandWord || '');
            localStorage.setItem('lfx.brandName', (p as any).brandName || '');
            localStorage.setItem('lfx.games', p.gamesName || '');
        }
        catch { }
    }
    return b;
};
export const gamesName = () => localStorage.getItem('lfx.games') || 'Games';
export const gamesMark = (): [
    string,
    string
] => {
    const n = gamesName();
    let i = n.length - 1;
    while (i > 0 && n[i] !== n[i].toUpperCase())
        i--;
    return i > 0 ? [n.slice(0, i).toUpperCase(), n.slice(i).toUpperCase()] : [n.toUpperCase(), ''];
};
export interface Camera {
    id: string;
    name: string;
    isDoorbell: boolean;
    portrait: boolean;
    online: boolean | null;
    previewUrl: string | null;
    streamUrl: string | null;
    mseUrl: string | null;
    ptz?: boolean;
    digitalZoom?: boolean;
    hdMseUrl?: string | null;
    hdStreamUrl?: string | null;
}
export interface Channel {
    id: string;
    name: string;
    logoUrl: string;
    number: number;
    live: boolean;
    hd: boolean;
    skyInput: string | null;
    skyNumber?: number | null;
    classics?: boolean;
}
export interface Catchup {
    provider: string;
    label: string;
    package: string;
    url: string | null;
    exact: boolean;
    until: string | null;
}
export interface Programme {
    channelId: string;
    start: string;
    end: string;
    title: string;
    subtitle: string;
    desc: string;
    imageUrl: string | null;
    pid: string | null;
    sid: string | null;
    catchup?: Catchup | null;
    classics?: {
        rk?: string;
        year?: number | null;
        tier?: string;
        takeover?: string | null;
        posterUrl?: string | null;
        logoUrl?: string | null;
        filler?: boolean;
    };
}
export interface Guide {
    channels: Channel[];
    programmes: Programme[];
}
export interface Bootstrap {
    profile: Profile;
    /** What the hub has set up (absent on older hubs = assume everything). */
    features?: {
        plex: boolean;
        guide: boolean;
        cameras: boolean;
        home: boolean;
        find: boolean;
        games: boolean;
    };
    ondeck: Card[];
    recent: Card[];
    recs?: {
        tv: Card[];
        films: Card[];
    } | null;
    seasonal: {
        active: boolean;
        rule: {
            id: string;
            label: string;
        } | null;
    };
    weather: Weather | null;
    status: {
        overall: 'green' | 'amber' | 'red' | 'unknown';
        down?: string[];
        stale?: string[];
        up?: number;
        total?: number;
    } | null;
    cameras: Camera[];
    ha: {
        entityId: string;
        name: string;
        state: string;
        toggleable: boolean;
        type?: string;
        icon?: string | null;
        detail?: string;
    }[];
    camActivity?: {
        connected: boolean;
        online: number;
        total: number;
        eventsLastHour: number;
        last: {
            type: string;
            cameraName: string;
            at: string;
        } | null;
    };
    inputs: {
        id: string;
        label: string;
        available: boolean;
        reason: string | null;
    }[];
    radio?: Station[];
    music?: {
        signedIn: boolean;
        playlists: MusicPlaylist[];
        library?: MusicPlaylist[];
    };
}
export interface MusicPlaylist {
    id: string;
    name: string;
    artUrl: string | null;
    mosaic?: string[] | null;
}
export interface Station {
    id: string;
    name: string;
    tagline?: string;
    color?: string;
    type: 'hls' | 'audio' | 'playlist';
    streamUrl?: string;
    playlistId?: string;
    artUrl?: string;
    plus?: boolean;
    live?: boolean;
    tuner?: boolean;
    plusArt?: boolean;
}
export interface InputReq {
    requestId: string;
    inputId: string;
    state: 'pending' | 'accepted' | 'confirmed' | 'failed' | 'unavailable';
    reason: string | null;
}
const PROXY = location.protocol === 'https:' && location.hostname === 'appassets.androidplatform.net' && /^http:/.test(HUB) ? location.origin + '/hub' : '';
export const lanAudio = (u: string) => u;
export const viaProxy = (u: string) => (PROXY && u.startsWith(HUB + '/') ? PROXY + u.slice(HUB.length) : u);
export const podAudio = (u: string) => u;
export const direct = (u: string | null | undefined) => (u && PROXY && u.startsWith(PROXY + '/') ? HUB + u.slice(PROXY.length) : u || '');
export interface AmazonParcel {
    code: string;
    title: string;
    stops: number | null;
    nextStop: boolean;
    lat: number | null;
    lon: number | null;
    at: string | null;
}
export interface AmazonLive {
    type: 'amazon';
    parcels: AmazonParcel[];
    home: {
        lat: number;
        lon: number;
    } | null;
}
async function get<T>(path: string): Promise<T> {
    const r = await fetch(HUB + path, { cache: 'no-store' });
    if (!r.ok)
        throw new Error(path + ' ' + r.status);
    let t = await r.text();
    const base = (r.headers.get('X-Retuned-Base') || '').replace(/\/+$/, '');
    if (base && HUB && base !== HUB)
        t = t.split(JSON.stringify(base + '/').slice(1, -1)).join(JSON.stringify(HUB + '/').slice(1, -1));
    // PUBLIC_BASE_URL not set: the hub sends relative links - make them absolute so the app's proxy can reach them
    if (!base && HUB)
        t = t.split('"/api/').join('"' + HUB + '/api/').split('"/go2rtc/').join('"' + HUB + '/go2rtc/');
    return JSON.parse(PROXY ? t.split(JSON.stringify(HUB + '/').slice(1, -1)).join(PROXY + '/') : t) as T;
}
async function post<T>(path: string, body?: unknown): Promise<T> {
    const r = await fetch(HUB + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return r.json() as Promise<T>;
}
export interface WxScene {
    loop: string | null;
    url: string | null;
    reason: string;
    slot: string;
    condition: string;
}
export const weatherScene = () => get<WxScene>('/api/weather/scene?room=' + encodeURIComponent(ROOM));
export const cinemaReport = (playing: boolean, source: 'live' | 'youtube' = 'live') => post('/api/cinema', { source, playing }).catch(() => null);
export const ptzMove = (id: string, x: number, y: number, z: number) => post<{
    ok: boolean;
}>('/api/cameras/' + id + '/ptz', { action: 'move', x, y, z }).catch(() => ({ ok: false }));
export const ptzStop = (id: string) => post<{
    ok: boolean;
}>('/api/cameras/' + id + '/ptz', { action: 'stop' }).catch(() => ({ ok: false }));
export const ptzHome = (id: string) => post<{
    ok: boolean;
}>('/api/cameras/' + id + '/ptz', { action: 'home' }).catch(() => ({ ok: false }));
export interface Reminder {
    id: string;
    channelId: string;
    channelName: string;
    logoUrl: string;
    title: string;
    subtitle: string;
    start: string;
    end: string | null;
    imageUrl: string;
}
export const reminderId = (channelId: string, start: string) => channelId + '|' + new Date(start).toISOString();
export const remindersList = () => get<{
    reminders: Reminder[];
}>('/api/reminders').then((r) => r.reminders).catch(() => [] as Reminder[]);
export const reminderOne = (id: string) => get<Reminder>('/api/reminders/one?id=' + encodeURIComponent(id));
export const reminderAdd = (r: Omit<Reminder, 'id' | 'end' | 'logoUrl' | 'channelName' | 'subtitle' | 'imageUrl'> & Partial<Reminder> & {
    room?: string;
}) => post<{
    ok: boolean;
    id?: string;
    error?: string;
}>('/api/reminders', r).catch(() => ({ ok: false, error: 'hub' }));
export const reminderRemove = (id: string) => post<{
    ok: boolean;
}>('/api/reminders/remove', { id }).catch(() => ({ ok: false }));
export interface TrendItem {
    id: string;
    type: 'show' | 'movie';
    title: string;
    year: number | null;
    desc: string;
    rating: string | null;
    runtime: number | null;
    genres: string[];
    poster: string | null;
    backdrop: string | null;
    link: string;
    provider: string;
}
export interface TrendRow {
    provider: string;
    label: string;
    package: string;
    appId: string;
    items: TrendItem[];
}
export const trendingRows = (providers: string[]) => get<{
    rows: TrendRow[];
}>('/api/trending?providers=' + providers.join(',')).then((r) => r.rows).catch(() => [] as TrendRow[]);
export interface Recording {
    id: string;
    title: string;
    subtitle: string;
    desc: string;
    imageUrl: string;
    channelId: string;
    channelName: string;
    logoUrl: string;
    start: string;
    end: string;
    state: 'scheduled' | 'recording' | 'done' | 'failed';
    series: boolean;
    ruleId: string | null;
    error: string | null;
    bytes: number;
    parts: number;
    playable: boolean;
    progress: number;
    watched: boolean;
}
export interface RecRule {
    id: string;
    channelId: string;
    channelName: string;
    title: string;
    createdAt: string;
    next: Recording | null;
    count: number;
}
export interface RecList {
    recordings: Recording[];
    upcoming: Recording[];
    rules: RecRule[];
    bytes: number;
    plex: boolean;
}
export interface RecMarks {
    items: {
        k: string;
        state: string;
        series: boolean;
        via?: 'iplayer';
    }[];
    series: {
        channelId: string;
        title: string;
        via?: 'iplayer';
    }[];
}
type RecRes = {
    ok: boolean;
    error?: string;
    id?: string;
    already?: boolean;
};
export const rec = {
    list: () => get<RecList>('/api/recordings?room=' + encodeURIComponent(ROOM)),
    marks: () => get<RecMarks>('/api/recordings/marks').catch(() => ({ items: [], series: [] }) as RecMarks),
    one: (channelId: string, start: string) => post<RecRes>('/api/recordings/schedule', { channelId, start, room: ROOM }).catch((e) => ({ ok: false, error: String(e) })),
    series: (channelId: string, start: string) => post<RecRes>('/api/recordings/series', { channelId, start, room: ROOM }).catch((e) => ({ ok: false, error: String(e) })),
    act: (id: string, action: string, ruleId?: string) => post<RecRes>('/api/recordings/action', { id, action, ruleId }).catch((e) => ({ ok: false, error: String(e) })),
    play: (id: string) => get<{
        ok: boolean;
        error?: string;
        intents?: Intents;
    }>('/api/recordings/play?id=' + encodeURIComponent(id)),
};
export const recKey = (channelId: string, start: string) => channelId + '|' + new Date(start).toISOString();
export interface PodShow {
    feedUrl: string;
    title: string;
    author: string;
    artworkUrl: string;
    description?: string;
    subscribed?: boolean;
    unplayed?: number;
    speed?: number;
    introSkipSec?: number;
    genre?: string;
}
export interface PodEpisode {
    feedUrl: string;
    guid: string;
    title: string;
    description: string;
    pubDate: number | null;
    durationSec: number | null;
    audioUrl: string;
    imageUrl: string;
    positionMs: number;
    played: boolean;
    podcastTitle?: string;
    artworkUrl?: string;
}
const absHub = (u: string) => (u && u.startsWith('/') ? viaProxy(HUB + u) : u);
const llEp = (e: PodEpisode): PodEpisode => ({ ...e, audioUrl: absHub(e.audioUrl), imageUrl: absHub(e.imageUrl), artworkUrl: absHub(e.artworkUrl || '') });
export const pods = {
    library: () => get<{
        inProgress: PodEpisode[];
        podcasts: PodShow[];
        latest: PodEpisode[];
    }>('/api/podcasts'),
    search: (q: string) => get<PodShow[]>('/api/podcasts/search?q=' + encodeURIComponent(q)),
    show: (feed: string) => get<{
        podcast: PodShow;
        episodes: PodEpisode[];
    }>('/api/podcasts/show?feed=' + encodeURIComponent(feed)),
    subscribe: (p: PodShow, on: boolean) => post<PodShow>('/api/podcasts/subscribe', { feedUrl: p.feedUrl, title: p.title, author: p.author, artworkUrl: p.artworkUrl, subscribed: on }),
    progress: (e: PodEpisode, positionMs: number, played?: boolean) => post('/api/podcasts/progress', { feedUrl: e.feedUrl, guid: e.guid, positionMs, played, title: e.title, audioUrl: e.audioUrl }).catch(() => null),
};
export interface YtStatus {
    signedIn: boolean;
    account: string | null;
    windowDays: number;
    signin: {
        code: string;
        url: string;
        expiresAt: number;
    } | null;
}
export interface FindCard {
    key: string;
    kind: 'movie' | 'tv';
    title: string;
    year: number | null;
    poster: string;
    backdrop: string;
    overview: string;
    runtime: number | null;
    network: string;
    seasons: number | null;
    rating: number | null;
    state: 'none' | 'queued' | 'downloading' | 'ready';
    pct?: number;
    eta?: string | null;
    have?: number;
    total?: number;
    seasonList?: {
        n: number;
        wanted: boolean;
        have: number;
        total: number;
    }[] | null;
}
export interface FindOther {
    title: string;
    year: number | null;
    release: string;
    size: number | null;
    seeders: number | null;
    protocol: string;
    token: string;
    copies: number;
    cat?: string;
}
type FindPolicy = {
    mode: 'all' | 'basic';
    maxRes?: number;
};
type FList = {
    ok: boolean;
    items: FindCard[];
    policy?: FindPolicy;
    error?: string;
};
type FOther = {
    ok: boolean;
    items: FindOther[];
    error?: string;
};
type FGet = {
    ok: boolean;
    item?: FindCard;
    error?: string;
};
type FGrab = {
    ok: boolean;
    client?: string;
    error?: string;
};
type FPlay = {
    ok: boolean;
    error?: string;
    intents?: Intents;
};
export const findApi = {
    search: (q: string) => get<FList>('/api/find/search?room=' + encodeURIComponent(ROOM) + '&q=' + encodeURIComponent(q)).catch((e): FList => ({ ok: false, items: [], error: String(e) })),
    list: () => get<FList>('/api/find/list?room=' + encodeURIComponent(ROOM)).catch((e): FList => ({ ok: false, items: [], error: String(e) })),
    get: (key: string, uhd = false, seasons?: number[]) => post<FGet>('/api/find/get', { key, uhd, room: ROOM, seasons }).catch((e): FGet => ({ ok: false, error: String(e) })),
    play: (key: string) => get<FPlay>('/api/find/play?key=' + encodeURIComponent(key)).catch((): FPlay => ({ ok: false, error: 'Hub not reachable' })),
    other: (q: string, cat: string) => get<FOther>('/api/find/other?room=' + encodeURIComponent(ROOM) + '&cat=' + cat + '&q=' + encodeURIComponent(q)).catch((e): FOther => ({ ok: false, items: [], error: String(e) })),
    grab: (token: string) => post<FGrab>('/api/find/grab', { token, room: ROOM }).catch((e): FGrab => ({ ok: false, error: String(e) })),
    forget: (key: string) => post<{
        ok: boolean;
    }>('/api/find/forget', { key, room: ROOM }).catch(() => ({ ok: false })),
};
export interface ComingCard {
    key: string;
    kind: 'movie' | 'tv';
    title: string;
    year: string | number | null;
    poster: string;
    backdrop: string | null;
    overview: string;
    network: string;
    rating: number | null;
    date: string | null;
    when: string;
    note: string;
    tmdbId: number | null;
    tvdbId: number | null;
    owned?: 'have' | 'wanted' | null;
}
type FOne = {
    ok: boolean;
    item?: FindCard;
    error?: string;
    policy?: FindPolicy;
};
export const comingApi = {
    list: (section: string) => get<{
        ok: boolean;
        items: ComingCard[];
        error?: string;
    }>('/api/coming?section=' + section).catch((e) => ({ ok: false, items: [] as ComingCard[], error: String(e) })),
    lookup: (kind: string, id: number) => get<FOne>('/api/coming/lookup?room=' + encodeURIComponent(ROOM) + '&kind=' + kind + '&id=' + id).catch((e): FOne => ({ ok: false, error: String(e) })),
    trailer: (c: ComingCard) => get<{
        ok: boolean;
        youtube?: string;
    }>('/api/coming/trailer?kind=' + c.kind + '&tmdb=' + (c.tmdbId || '') + '&tvdb=' + (c.tvdbId || '')).catch(() => ({ ok: false } as {
        ok: boolean;
        youtube?: string;
    })),
    remind: (c: ComingCard) => post<{
        ok: boolean;
        error?: string;
    }>('/api/coming/remind', { title: c.title, date: c.date, note: c.note, poster: c.poster, room: ROOM }).catch((e) => ({ ok: false, error: String(e) })),
};
export const camerasList = () => get<Camera[]>('/api/cameras');
export const guideNow = () => get<Guide>('/api/guide?hours=2&back=6&room=' + encodeURIComponent(ROOM));
export const fmtLen = (s?: number | null) => {
    if (!s)
        return '';
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(x).padStart(2, '0');
};
export const fmtViews = (n?: number | null) => (!n ? '' : (n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M' : n >= 1e3 ? (n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, '') + 'K' : String(n)) + ' views');
export let offline = false;
export const perf = { lite: false };
async function cached<T>(key: string, path: string): Promise<T> {
    try {
        const d = await get<T>(path);
        store.set('lfx.c.' + key, JSON.stringify(d));
        offline = false;
        return d;
    }
    catch (e) {
        const c = store.get('lfx.c.' + key);
        if (c) {
            offline = true;
            return JSON.parse(c) as T;
        }
        throw e;
    }
}
export interface PcState {
    on: boolean;
    streaming: boolean;
    reason: string | null;
    estimateSec: number;
}
export const pcState = () => get<PcState>('/api/pc').catch(() => null);
export const pcWake = () => post<{
    ok: boolean;
    alreadyOn?: boolean;
    estimateSec?: number;
    error?: string;
}>('/api/pc/wake').catch(() => ({ ok: false, error: 'hub' } as {
    ok: boolean;
    error?: string;
    alreadyOn?: boolean;
    estimateSec?: number;
}));
export const pcShutdown = (force = false) => post<{
    ok: boolean;
    busy?: boolean;
    alreadyOff?: boolean;
    error?: string;
}>('/api/pc/shutdown' + (force ? '?force=1' : '')).catch(() => ({ ok: false, error: 'hub' } as {
    ok: boolean;
    busy?: boolean;
    alreadyOff?: boolean;
    error?: string;
}));
export const api = {
    bootstrap: () => cached<Bootstrap>('boot.' + ROOM, '/api/bootstrap?room=' + encodeURIComponent(ROOM)).then(withInstalledApps),
    guide: () => cached<Guide>('guide', '/api/guide?hours=24&back=168&room=' + encodeURIComponent(ROOM)),
    posters: (n = 80) => cached<{
        title: string;
        year: number | null;
        posterUrl: string;
    }[]>('posters', '/api/plex/posters?limit=' + n),
    item: (rk: string) => get<Item>('/api/plex/item/' + rk),
    programme: (pid: string, sid: string) => get<{
        desc: string;
        imageUrl: string | null;
        catchup?: Catchup | null;
    }>('/api/programme?pid=' + encodeURIComponent(pid) + '&sid=' + encodeURIComponent(sid)),
    live: (id: string) => get<{
        url: string | null;
        state: 'ok' | 'all-tuners-busy' | 'no-source';
        retry: {
            attempts: number;
            intervalMs: number;
        };
        holders?: {
            vct: string;
            name: string;
            retuned: boolean;
        }[];
    }>('/api/live/' + id + '/hls'),
    liveRelease: (idOrVct: string, force = false) => post<{
        ok: boolean;
    }>('/api/live/' + encodeURIComponent(idOrVct) + '/release' + (force ? '?force=1' : '')).catch(() => ({ ok: false })),
    activateInput: (id: string, channel?: number | null) => post<InputReq>('/api/inputs/' + id + '/activate' + (channel ? '?channel=' + channel : '')),
    inputRequest: (id: string) => get<InputReq>('/api/inputs/requests/' + id),
    haToggle: (entityId: string) => post<{
        ok: boolean;
    }>('/api/ha/toggle', { entityId }),
    mapkitToken: () => get<{
        token: string;
    }>('/api/mapkit/token'),
    amazon: () => get<AmazonLive>('/api/amazon'),
};
type LatLon = {
    lat: number;
    lon: number;
};
export function px(n: number): number {
    const scale = Math.min(window.innerWidth / 1920, window.innerHeight / 1080) * (window.devicePixelRatio || 1);
    return Math.round(n * Math.min(2, Math.max(1, scale)));
}
export function sized(url: string | null, w: number, h: number): string | null {
    if (!url)
        return null;
    return url.replace(/([?&])w=\d+/, '$1w=' + w).replace(/([?&])h=\d+/, '$1h=' + h);
}
export function events(on: (ev: any) => void) {
    let delay = 2000;
    const connect = () => {
        const base = HUB || location.origin;
        const ws = new WebSocket(base.replace(/^http/, 'ws') + '/ws/events');
        ws.onopen = () => { delay = 2000; };
        ws.onmessage = (m) => {
            try {
                on(JSON.parse(m.data));
            }
            catch { }
        };
        ws.onclose = () => { setTimeout(connect, delay); delay = Math.min(delay * 2, 60000); };
    };
    connect();
}
const STREAMING_APPS: App[] = [
    { id: 'netflix', type: 'app', label: 'Netflix', package: 'com.netflix.ninja' },
    { id: 'prime', type: 'app', label: 'Prime Video', package: 'com.amazon.amazonvideo.livingroom' },
    { id: 'disney', type: 'app', label: 'Disney+', package: 'com.disney.disneyplus' },
    { id: 'hbomax', type: 'app', label: 'HBO Max', package: 'com.wbd.stream' },
    { id: 'appletv', type: 'app', label: 'Apple TV', package: 'com.apple.atve.androidtv.appletv' },
];
function withInstalledApps(b: Bootstrap): Bootstrap {
    const nat = (window as any).RetunedNative;
    if (!nat?.isInstalled || !b?.profile?.apps)
        return b;
    const apps = b.profile.apps;
    for (const a of STREAMING_APPS) {
        if (apps.some((x) => x.id === a.id || x.package === a.package))
            continue;
        let ok = false;
        try {
            ok = Boolean(nat.isInstalled(a.package));
        }
        catch { }
        if (!ok)
            continue;
        let at = -1;
        apps.forEach((x, i) => {
            if (STREAMING_APPS.some((s) => s.id === x.id))
                at = i + 1;
        });
        if (at < 0) {
            at = apps.findIndex((x) => x.id === 'playstore' || x.id === 'settings');
            if (at < 0)
                at = apps.length;
        }
        apps.splice(at, 0, { ...a });
    }
    return b;
}
