import qrcode from 'qrcode-generator';
import { h, Screen, Key, KeyInfo, nav } from '../core';
import { findApi, FindCard, FindOther, HUB, ROOM, comingApi, ComingCard } from '../api';
import { playPlex, playYouTube } from '../bridge';
import { toast } from '../ui/toast';
const KEYS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split('');
const COLS = 6, GRID_COLS = 5;
const ACTIONS = ['SPACE', 'DEL', 'CLEAR', 'SEARCH'];
const OTHER_CATS: [
    string,
    string
][] = [['any', 'Everything'], ['music', 'Music'], ['games', 'Games'], ['app', 'Apps'], ['xxx', 'XXX']];
const COMING: [
    string,
    string
][] = [['mine', 'Yours'], ['tv', 'New & returning TV'], ['films', 'Films'], ['anticipated', 'Most anticipated']];
const qrSvg = (t: string) => { const q = qrcode(0, 'M'); q.addData(t); q.make(); return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }); };
const gb = (b: number | null) => (b ? (b > 1e9 ? (b / 1e9).toFixed(1) + ' GB' : Math.round(b / 1e6) + ' MB') : '');
let active: ((q: string) => void) | null = null;
const comingAt: Record<number, number> = {};
let comingSec = 0;
export function remoteFindSearch(q: string) { if (active)
    active(q);
else
    nav.push(findScreen(q)); }
export function findScreen(initial = ''): Screen {
    const el = h('div', 'screen findx');
    const left = h('div', 'fd-left'), right = h('div', 'fd-right');
    const title = h('div', 'fd-title', 'Find & request');
    const tabs = h('div', 'fd-tabs');
    const box = h('div', 'fd-box'), kb = h('div', 'fd-kb');
    const qr = h('div', 'fd-qr');
    qr.innerHTML = qrSvg((HUB || location.origin) + '/find?room=' + encodeURIComponent(ROOM));
    const qrTxt = h('div', 'fd-qrtxt', 'Easier: scan to type on your phone');
    const qrWrap = h('div', 'fd-qrwrap');
    qrWrap.append(qr, qrTxt);
    left.append(title, tabs, box, kb);
    const head = h('div', 'fd-head'), grid = h('div', 'fd-grid'), hint = h('div', 'fd-hint');
    right.append(head, grid, hint, qrWrap);
    el.append(left, right);
    let mode: 'all' | 'basic' = 'basic', tab: 'video' | 'coming' | 'other' = 'video', cat = 0, sec = comingSec;
    let coming: ComingCard[] = [];
    const tabIds = (): ('video' | 'coming' | 'other')[] => (mode === 'all' ? ['video', 'coming', 'other'] : ['video', 'coming']);
    const gridLen = () => (tab === 'video' ? items.length : tab === 'coming' ? coming.length : others.length);
    let q = '', items: FindCard[] = [], others: FindOther[] = [], showing: 'mine' | 'results' = 'mine', loading = false;
    let zone: 'kb' | 'grid' | 'tabs' = 'kb', ki = 0, gi = 0;
    let sheet: {
        el: HTMLElement;
        i: number;
        acts: {
            label: string;
            run: () => void;
        }[];
    } | null = null;
    let timer = 0, alive = true;
    const nKb = KEYS.length + ACTIONS.length;
    function paintTabs() {
        tabs.innerHTML = '';
        const label = (id: string) => (id === 'video' ? 'Films & TV' : id === 'coming' ? 'Coming soon' + (tab === 'coming' ? ': ' + COMING[sec][1] : '') : 'Other: ' + OTHER_CATS[cat][1]);
        tabIds().forEach((id) => tabs.appendChild(h('div', 'fd-tab' + (tab === id ? ' on' : '') + (zone === 'tabs' && tab === id ? ' focused' : ''), label(id))));
    }
    function paintKb() {
        box.textContent = q || ' ';
        box.classList.toggle('empty', !q);
        kb.innerHTML = '';
        KEYS.forEach((k, n) => kb.appendChild(h('div', 'fd-key' + (zone === 'kb' && ki === n ? ' focused' : ''), k)));
        ACTIONS.forEach((a, n) => kb.appendChild(h('div', 'fd-key wide' + (a === 'SEARCH' ? ' go' : '') + (zone === 'kb' && ki === KEYS.length + n ? ' focused' : ''), a === 'DEL' ? '⌫' : a === 'SPACE' ? '␣ Space' : a === 'CLEAR' ? 'Clear' : '⌕ Search')));
    }
    function badge(c: FindCard) {
        if (c.state === 'ready')
            return h('div', 'fd-badge ready', '▶ READY');
        if (c.state === 'downloading')
            return h('div', 'fd-pct', (c.pct || 0) + '%');
        if (c.state === 'queued')
            return h('div', 'fd-badge wait', '⏳ LOOKING');
        return null;
    }
    function paintGrid() {
        const keep = grid.scrollTop;
        paintGridInner();
        grid.scrollTop = keep;
        const f = zone === 'grid' ? grid.children[gi] as HTMLElement | undefined : undefined;
        if (f)
            f.scrollIntoView({ block: 'nearest' });
    }
    function paintGridInner() {
        grid.innerHTML = '';
        if (tab === 'other') {
            head.textContent = loading ? 'Searching…' : q ? `${OTHER_CATS[cat][1]} for “${q}” · OK downloads it` : `Type a ${OTHER_CATS[cat][1].toLowerCase()} search`;
            grid.classList.add('list');
            others.forEach((o, n) => {
                const r = h('div', 'fd-row' + (zone === 'grid' && gi === n ? ' focused' : ''));
                r.append(h('div', 'fd-rtitle', o.title + (o.year ? ' (' + o.year + ')' : '')), h('div', 'fd-rsub', [o.cat ? ({ music: 'Music', games: 'Game', app: 'App' } as Record<string, string>)[o.cat] || '' : '', gb(o.size), o.protocol === 'usenet' ? 'Usenet' : o.seeders != null ? o.seeders + ' seeders' : '', o.copies > 1 ? o.copies + ' copies' : ''].filter(Boolean).join('  ·  ')));
                grid.appendChild(r);
            });
            hint.textContent = '↑ ↓ Move  ·  OK Download  ·  ← Keyboard  ·  Back';
            return;
        }
        grid.classList.remove('list');
        if (tab === 'coming') {
            head.textContent = loading ? 'Loading…' : COMING[sec][1] + (coming.length ? '' : ' · nothing yet') + (COMING[sec][0] === 'tv' ? '  ·  TV data: TVmaze' : '') + '  ·  OK on the tab changes the list';
            coming.forEach((c, n) => {
                const e = h('div', 'fd-card' + (zone === 'grid' && gi === n ? ' focused' : ''));
                const p = h('div', 'fd-poster');
                if (c.poster)
                    p.style.backgroundImage = `url("${c.poster}")`;
                else
                    p.appendChild(h('div', 'fd-noposter', c.title));
                p.appendChild(h('div', 'fd-badge when', c.when));
                if (c.owned)
                    p.appendChild(h('div', 'fd-owned ' + c.owned, c.owned === 'have' ? '▶ IN PLEX' : '✓ ADDED'));
                e.append(p, h('div', 'fd-ctitle', c.title), h('div', 'fd-csub', c.note));
                grid.appendChild(e);
            });
            const f = coming[gi];
            hint.textContent = zone === 'grid' && f ? '“' + f.title + '”  ·  ' + f.when + '  ·  OK  Details, trailer, remind me, get it  ·  ← Keyboard  ·  Back' : '↑ Tabs  ·  → Posters';
            return;
        }
        head.textContent = loading ? 'Searching…' : showing === 'results' ? (items.length ? `Results for “${q}”` + (mode === 'all' ? '  ·  not it? Other searches everything' : '') : `Nothing found for “${q}”`) : (items.length ? 'Your downloads' : 'Type a film or TV show');
        items.forEach((c, n) => {
            const e = h('div', 'fd-card' + (zone === 'grid' && gi === n ? ' focused' : ''));
            const p = h('div', 'fd-poster');
            if (c.poster)
                p.style.backgroundImage = `url("${c.poster}")`;
            else
                p.appendChild(h('div', 'fd-noposter', c.title));
            const b = badge(c);
            if (b)
                p.appendChild(b);
            e.append(p, h('div', 'fd-ctitle', c.title), h('div', 'fd-csub', [c.year, c.kind === 'tv' ? (c.seasons ? c.seasons + ' season' + (c.seasons > 1 ? 's' : '') : 'TV') : 'Film'].filter(Boolean).join('  ·  ')));
            grid.appendChild(e);
        });
        const f = items[gi];
        hint.textContent = zone === 'grid' && f ? '“' + f.title + '”' + (f.year ? ' (' + f.year + ')' : '') + '  ·  ' + (f.state === 'ready' ? 'OK  Watch' : f.state === 'none' ? (f.kind === 'tv' ? 'OK  Choose a season' : 'OK  Get it') : 'Getting it - the TV asks “Play it now?” when it’s ready') + '  ·  ← Keyboard  ·  Back'
            : '↑ ↓ ← → Type  ·  OK on ⌕ Search  ·  → Results';
    }
    function paint() { paintTabs(); paintKb(); paintGrid(); }
    async function loadComing() {
        loading = true;
        coming = [];
        gi = 0;
        paint();
        const want = sec, r = await comingApi.list(COMING[sec][0]);
        if (want !== sec || tab !== 'coming')
            return;
        loading = false;
        coming = r.items || [];
        if (!r.ok)
            toast("Couldn't load Coming soon", r.error || '');
        gi = Math.min(comingAt[sec] || 0, Math.max(0, coming.length - 1));
        paint();
        if (gi) {
            zone = 'grid';
            paint();
        }
    }
    function comingChoose(c: ComingCard) {
        const card = { ...c, year: c.year ? +c.year : null, backdrop: c.backdrop || c.poster, runtime: null, seasons: null, state: 'none' } as FindCard;
        const future = c.date && Date.parse(c.date) > Date.now();
        const acts: {
            label: string;
            run: () => void;
        }[] = [
            { label: '▶  Watch the trailer', run: () => { void comingApi.trailer(c).then((t) => { if (t.ok && t.youtube)
                    playYouTube([t.youtube]);
                else
                    toast(c.title, 'No trailer yet'); }); } },
        ];
        if (future)
            acts.push({ label: '🔔  Remind me on the day', run: () => { void comingApi.remind(c).then((r) => toast(r.ok ? '🔔 Reminder set' : "Couldn't set it", r.ok ? c.title + ' · ' + c.when + ', 9 am' : r.error || '')); } });
        const id = c.kind === 'movie' ? c.tmdbId : c.tvdbId;
        if (id && c.owned !== 'wanted')
            acts.push({ label: c.owned === 'have' ? '▶  Watch / get more' : '⬇  Get it when it’s out', run: () => {
                    void comingApi.lookup(c.kind, id).then((r) => {
                        if (!r.ok || !r.item) {
                            toast("Can't get it yet", r.error || 'Not listed yet - try again nearer the time');
                            return;
                        }
                        if (r.policy)
                            mode = r.policy.mode;
                        const it = r.item;
                        items = [it, ...items.filter((x) => x.key !== it.key)];
                        if (it.state === 'ready') {
                            void watch(it);
                            return;
                        }
                        c.owned = 'wanted';
                        paint();
                        if (it.kind === 'tv')
                            chooseSeason(it);
                        else
                            void get(it);
                    });
                } });
        acts.push({ label: '✕  Close', run: () => { } });
        const own = c.owned === 'have' ? '▶ Already in Plex  ·  ' : c.owned === 'wanted' ? '✓ Already added - it downloads by itself when it’s out  ·  ' : '';
        openSheet(c.title, own + [c.note, c.when, c.network].filter(Boolean).join('  ·  '), acts, card);
    }
    async function run() {
        if (tab === 'coming') {
            await loadComing();
            return;
        }
        if (tab === 'other') {
            if (!q) {
                others = [];
                paint();
                return;
            }
            loading = true;
            paint();
            const r = await findApi.other(q, OTHER_CATS[cat][0]);
            loading = false;
            others = r.ok ? r.items : [];
            gi = 0;
            if (!r.ok)
                toast('Search failed', r.error || '');
            paint();
            return;
        }
        if (!q) {
            await loadMine();
            return;
        }
        loading = true;
        showing = 'results';
        paint();
        const r = await findApi.search(q);
        loading = false;
        if (r.policy)
            mode = r.policy.mode;
        items = r.items || [];
        gi = 0;
        if (!r.ok)
            toast("Couldn't search", r.error || '');
        if (r.ok && !items.length && mode === 'all') {
            tab = 'other';
            cat = 0;
            others = [];
            await run();
            return;
        }
        paint();
        schedule();
    }
    async function loadMine() {
        const r = await findApi.list();
        if (!alive)
            return;
        if (r.policy)
            mode = r.policy.mode;
        if (showing === 'mine' && !q) {
            items = r.items || [];
            if (tab === 'video')
                gi = Math.min(gi, Math.max(0, items.length - 1));
        }
        else {
            const m = new Map<string, FindCard>((r.items || []).map((x): [
                string,
                FindCard
            ] => [x.key, x]));
            items = items.map((x) => m.get(x.key) ? { ...x, ...m.get(x.key)! } : x);
        }
        paint();
        schedule();
    }
    function schedule() {
        clearTimeout(timer);
        if (alive && items.some((x) => x.state === 'downloading' || x.state === 'queued'))
            timer = window.setTimeout(loadMine, 5000);
    }
    function openSheet(titleTxt: string, sub: string, acts: {
        label: string;
        run: () => void;
    }[], c?: FindCard) {
        let s: HTMLElement;
        const list = h('div', 'fd-sheet-list');
        if (c) {
            s = h('div', 'fd-detail');
            const bg = h('div', 'fd-d-bg');
            if (c.backdrop || c.poster)
                bg.style.backgroundImage = `url("${c.backdrop || c.poster}")`;
            const poster = h('div', 'fd-d-poster');
            if (c.poster)
                poster.style.backgroundImage = `url("${c.poster}")`;
            const meta = [c.year, c.kind === 'tv' ? (c.seasons ? c.seasons + ' season' + (c.seasons > 1 ? 's' : '') : 'TV') : 'Film', c.runtime ? c.runtime + ' min' : '', c.network, c.rating ? '★ ' + (+c.rating).toFixed(1) : ''].filter(Boolean).join('  ·  ');
            const info = h('div', 'fd-d-info');
            info.append(h('div', 'fd-d-title', titleTxt), h('div', 'fd-d-meta', meta), h('div', 'fd-d-overview', c.overview || ''), h('div', 'fd-d-ask', sub));
            const side = h('div', 'fd-d-side');
            side.append(list);
            const body = h('div', 'fd-d-body');
            body.append(poster, info, side);
            s.append(bg, h('div', 'fd-d-scrim'), body);
        }
        else {
            s = h('div', 'lt-sheet fd-sheet');
            s.append(h('div', 'lt-sheet-title', titleTxt), h('div', 'fd-sheet-sub', sub), list);
        }
        acts.forEach((a) => list.appendChild(h('div', 'lt-sheet-btn', a.label)));
        el.appendChild(s);
        sheet = { el: s, i: 0, acts };
        paintSheet();
        paint();
    }
    function paintSheet() {
        if (!sheet)
            return;
        Array.from(sheet.el.querySelectorAll('.lt-sheet-btn')).forEach((e, n) => { e.classList.toggle('focused', n === sheet!.i); if (n === sheet!.i)
            (e as HTMLElement).scrollIntoView({ block: 'nearest' }); });
    }
    function closeSheet() { if (sheet) {
        sheet.el.remove();
        sheet = null;
        paint();
    } }
    async function watch(c: FindCard) {
        const p = await findApi.play(c.key);
        if (p.ok && p.intents)
            playPlex(p.intents, c.title);
        else
            toast(c.title, p.error || 'Not ready yet');
    }
    async function get(c: FindCard, uhd = false, seasons?: number[]) {
        const what = c.kind !== 'tv' ? '⬇ Getting it' : seasons && seasons.length ? '⬇ Getting season ' + seasons.join(', ') : '⬇ Getting every season';
        toast(what, c.title + (uhd ? ' · 4K' : '') + ' · the TV asks if you want to play it as soon as it’s ready - carry on browsing');
        const r = await findApi.get(c.key, uhd, seasons);
        if (!r.ok || !r.item) {
            toast("Couldn't get it", r.error || '');
            return;
        }
        items = items.map((x) => (x.key === c.key ? { ...x, ...r.item! } : x));
        paint();
        schedule();
    }
    function chooseSeason(c: FindCard, uhd = false) {
        const list = c.seasonList || [];
        const acts: {
            label: string;
            run: () => void;
        }[] = list.map((se, n) => {
            const st = se.total && se.have >= se.total ? '  ·  ✓ got it' : se.have ? `  ·  ${se.have} of ${se.total} so far` : se.wanted ? '  ·  on its way' : '';
            return { label: '⬇  Season ' + se.n + (n === 0 ? '  (latest)' : '') + (uhd ? '  ·  4K' : '') + st, run: () => void get(c, uhd, [se.n]) };
        });
        if (list.length > 1)
            acts.push({ label: '⬇  Every season (' + list.length + ')' + (uhd ? ' in 4K' : ''), run: () => void get(c, uhd) });
        if (mode === 'all' && !uhd && list.length)
            acts.push({ label: '⬇  In 4K instead…', run: () => chooseSeason(c, true) });
        if (!list.length)
            acts.push({ label: '⬇  Get it', run: () => void get(c, uhd) });
        acts.push({ label: '✕  Close', run: () => { } });
        openSheet(c.title + (uhd ? '  ·  4K' : ''), 'Which season? The newest is at the top.', acts, c);
    }
    function choose(c: FindCard) {
        const sub = [c.year, c.kind === 'tv' ? (c.seasons ? c.seasons + ' seasons' : 'TV') : 'Film', c.network, c.rating ? '★ ' + c.rating : ''].filter(Boolean).join('  ·  ') + (c.overview ? '\n\n' + c.overview : '');
        const acts: {
            label: string;
            run: () => void;
        }[] = [];
        if (c.state === 'ready')
            acts.push({ label: '▶  Watch', run: () => void watch(c) });
        if (c.state === 'none') {
            if (c.kind === 'tv') {
                chooseSeason(c);
                return;
            }
            acts.push({ label: '⬇  Get it', run: () => void get(c) });
            if (mode === 'all')
                acts.push({ label: '⬇  Get it in 4K', run: () => void get(c, true) });
        }
        if (c.state === 'downloading')
            acts.push({ label: `Getting it… ${c.pct || 0}%  ·  the TV will ask when it’s ready`, run: () => { } });
        if (c.state === 'queued')
            acts.push({ label: 'Looking for it now  ·  the TV will ask when it’s ready', run: () => { } });
        if (c.state === 'ready' && c.kind === 'tv' && c.total && c.have && c.have < c.total)
            acts.push({ label: `${c.have} of ${c.total} episodes so far - more on the way`, run: () => { } });
        if (c.kind === 'tv' && c.state !== 'none' && (c.seasonList || []).length)
            acts.push({ label: '⬇  Get another season…', run: () => chooseSeason(c) });
        if (showing === 'mine' && !q)
            acts.push({ label: '✕  Remove from this list', run: () => { void findApi.forget(c.key).then(() => loadMine()); } });
        acts.push({ label: '✕  Close', run: () => { } });
        openSheet(c.title, '', acts, c);
    }
    async function grabOther(o: FindOther) {
        const r = await findApi.grab(o.token);
        toast(r.ok ? '⬇ Downloading' : "Couldn't download it", r.ok ? o.title + (r.client ? ' · ' + r.client : '') : r.error || '');
    }
    function type(ch: string) { if (q.length < 60) {
        q += ch;
        paintKb();
    } }
    function kbOk() {
        if (ki < KEYS.length)
            return type(KEYS[ki]);
        const a = ACTIONS[ki - KEYS.length];
        if (a === 'SPACE')
            type(' ');
        else if (a === 'DEL') {
            q = q.slice(0, -1);
            paintKb();
        }
        else if (a === 'CLEAR') {
            q = '';
            showing = 'mine';
            if (tab === 'video')
                void loadMine();
            else if (tab === 'other') {
                others = [];
                paint();
            }
            else
                paint();
        }
        else {
            void run();
        }
    }
    function kbMove(k: Key) {
        if (ki >= KEYS.length) {
            const a = ki - KEYS.length, row = a >> 1, col = a & 1;
            if (k === 'left' && col === 1)
                ki--;
            else if (k === 'right' && col === 0)
                ki++;
            else if (k === 'right') {
                if (gridLen()) {
                    zone = 'grid';
                    gi = 0;
                }
            }
            else if (k === 'down' && row === 0)
                ki += 2;
            else if (k === 'up' && row === 1)
                ki -= 2;
            else if (k === 'up')
                ki = KEYS.length - COLS + (col ? COLS - 1 : 0);
            paint();
            return;
        }
        const r = Math.floor(ki / COLS), c = ki % COLS, rows = Math.ceil(KEYS.length / COLS);
        if (k === 'left' && c > 0)
            ki--;
        else if (k === 'right') {
            if (c < COLS - 1 && ki + 1 < KEYS.length)
                ki++;
            else if (gridLen()) {
                zone = 'grid';
                gi = 0;
            }
        }
        else if (k === 'up') {
            if (r > 0)
                ki -= COLS;
            else
                zone = 'tabs';
        }
        else if (k === 'down') {
            if (r < rows - 1)
                ki = Math.min(KEYS.length - 1, ki + COLS);
            else
                ki = KEYS.length + (c >= COLS / 2 ? 1 : 0);
        }
        paint();
    }
    function gridMove(k: Key) {
        const n = gridLen(), cols = tab === 'other' ? 1 : GRID_COLS;
        if (k === 'left') {
            if (gi % cols === 0)
                zone = 'kb';
            else
                gi--;
        }
        else if (k === 'right' && gi % cols < cols - 1 && gi + 1 < n)
            gi++;
        else if (k === 'up' && gi - cols >= 0)
            gi -= cols;
        else if (k === 'down' && gi + cols < n)
            gi += cols;
        if (tab === 'coming')
            comingAt[sec] = gi;
        paint();
    }
    active = (text: string) => { tab = 'video'; q = text; void run(); toast('From your phone', '“' + text + '”'); };
    if (initial)
        q = initial;
    paint();
    if (q)
        void run();
    else
        void loadMine();
    return {
        el,
        onKey(k: Key, info: KeyInfo) {
            if (sheet) {
                if (k === 'up' && sheet.i > 0) {
                    sheet.i--;
                    paintSheet();
                }
                else if (k === 'down' && sheet.i < sheet.acts.length - 1) {
                    sheet.i++;
                    paintSheet();
                }
                else if (k === 'ok') {
                    const a = sheet.acts[sheet.i];
                    closeSheet();
                    a.run();
                }
                else if (k === 'back' || k === 'left')
                    closeSheet();
                return true;
            }
            if (k === 'back') {
                nav.back();
                return true;
            }
            if (zone === 'tabs') {
                if (k === 'down')
                    zone = 'kb';
                else if (k === 'left' || k === 'right') {
                    const ids = tabIds(), n = ids.indexOf(tab) + (k === 'left' ? -1 : 1);
                    if (n >= 0 && n < ids.length) {
                        tab = ids[n];
                        gi = 0;
                        if (tab === 'video') {
                            showing = q ? 'results' : 'mine';
                            items = [];
                            void run();
                        }
                        else if (tab === 'coming')
                            void loadComing();
                        else {
                            others = [];
                            paint();
                            if (q)
                                void run();
                        }
                    }
                }
                else if (k === 'ok' && tab === 'other') {
                    cat = (cat + 1) % OTHER_CATS.length;
                    others = [];
                    if (q)
                        void run();
                }
                else if (k === 'ok' && tab === 'coming') {
                    sec = comingSec = (sec + 1) % COMING.length;
                    void loadComing();
                }
                paint();
                return true;
            }
            if (zone === 'kb') {
                if (k === 'ok')
                    kbOk();
                else
                    kbMove(k);
                return true;
            }
            if (k === 'ok') {
                if (tab === 'other') {
                    const o = others[gi];
                    if (o)
                        void grabOther(o);
                }
                else if (tab === 'coming') {
                    const c = coming[gi];
                    if (c)
                        comingChoose(c);
                }
                else {
                    const c = items[gi];
                    if (c) {
                        if (c.state === 'ready' && !info.long)
                            void watch(c);
                        else
                            choose(c);
                    }
                }
                return true;
            }
            gridMove(k);
            return true;
        },
        onShow() { alive = true; if (!q && tab === 'video')
            void loadMine();
        else
            schedule(); },
        onHide() { clearTimeout(timer); },
        destroy() { alive = false; active = null; clearTimeout(timer); },
    };
}
