import { h, Screen, nav, fmtTime } from '../core';
import { rec, Recording, RecRule, RecList, brandPrefix } from '../api';
import { playPlex } from '../bridge';
import { toast } from '../ui/toast';
import { openSheet, SheetAction, hubImg } from '../ui/recsheet';
type Shelf = {
    id: 'rec' | 'up' | 'rules';
    label: string;
    items: (Recording | RecRule)[];
};
const isRule = (x: Recording | RecRule): x is RecRule => (x as RecRule).createdAt !== undefined && (x as Recording).state === undefined;
const day0 = (t: number) => new Date(new Date(t).setHours(0, 0, 0, 0)).getTime();
function dayWord(t: number) {
    const diff = Math.round((day0(t) - day0(Date.now())) / 864e5), hr = new Date(t).getHours();
    if (diff === 0)
        return hr >= 18 ? 'Tonight' : 'Today';
    if (diff === -1)
        return 'Yesterday';
    if (diff === 1)
        return 'Tomorrow';
    if (diff > -7 && diff < 0)
        return new Date(t).toLocaleDateString('en-GB', { weekday: 'long' });
    return new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}
const gb = (b: number) => (b >= 1e9 ? (b / 1e9).toFixed(b >= 1e10 ? 0 : 1) + ' GB' : Math.max(1, Math.round(b / 1e6)) + ' MB');
const mins = (r: Recording) => Math.round((Date.parse(r.end) - Date.parse(r.start)) / 60e3);
export function recordingsScreen(): Screen {
    const el = h('div', 'screen rv');
    const bgA = h('div', 'rv-bg'), bgB = h('div', 'rv-bg');
    const glow = h('div', 'rv-glow');
    el.append(bgA, bgB, glow, h('div', 'rv-scrim-l'), h('div', 'rv-scrim-b'), h('div', 'rv-grain'));
    const top = h('div', 'rv-top');
    const brand = h('div', 'rv-brand');
    brand.append(h('span', 'rv-brand-a', brandPrefix().toUpperCase() + 'VIEW'), h('span', 'rv-brand-dot', '•'), h('span', 'rv-brand-b', 'RECORDINGS'));
    const stats = h('div', 'rv-stats');
    top.append(brand, stats);
    const hero = h('div', 'rv-hero');
    const pill = h('div', 'rv-pill'), title = h('div', 'rv-title'), sub = h('div', 'rv-sub'), meta = h('div', 'rv-meta'), desc = h('div', 'rv-desc');
    const bar = h('div', 'rv-bar'), fill = h('div', 'rv-fill');
    bar.appendChild(fill);
    const hint = h('div', 'rv-hint');
    hero.append(pill, title, sub, meta, bar, desc, hint);
    const shelvesEl = h('div', 'rv-shelves');
    el.append(top, hero, shelvesEl);
    let data: RecList | null = null, shelves: Shelf[] = [], si = 0;
    const col: Record<string, number> = { rec: 0, up: 0, rules: 0 };
    let front = bgA, bgUrl = '', swapT = 0, alive = true;
    function setBg(u: string) {
        if (u === bgUrl)
            return;
        bgUrl = u;
        clearTimeout(swapT);
        swapT = window.setTimeout(() => {
            const back = front === bgA ? bgB : bgA;
            const img = new Image();
            const show = () => { if (bgUrl !== u)
                return; back.style.backgroundImage = u ? `url("${u}")` : ''; back.classList.remove('drift'); void back.offsetWidth; back.classList.add('in', 'drift'); front.classList.remove('in'); front = back; };
            if (u) {
                img.onload = show;
                img.onerror = show;
                img.src = u;
            }
            else
                show();
        }, 220);
    }
    function build() {
        const d = data!;
        shelves = [];
        if (d.recordings.length)
            shelves.push({ id: 'rec', label: 'Recorded', items: d.recordings });
        if (d.upcoming.length)
            shelves.push({ id: 'up', label: 'Coming up', items: d.upcoming });
        if (d.rules.length)
            shelves.push({ id: 'rules', label: 'Series links', items: d.rules });
        si = Math.min(si, Math.max(0, shelves.length - 1));
        const done = d.recordings.filter((r) => r.state === 'done').length, live = d.recordings.filter((r) => r.state === 'recording').length;
        stats.innerHTML = '';
        if (live)
            stats.append(h('span', 'rv-stat-live', '● ' + live + ' recording now'));
        stats.append(h('span', undefined, done + (done === 1 ? ' recording' : ' recordings') + (d.bytes ? '  ·  ' + gb(d.bytes) : '') + (d.upcoming.length ? '  ·  ' + d.upcoming.length + ' to come' : '')));
        shelvesEl.innerHTML = '';
        shelves.forEach((s, i) => {
            const row = h('div', 'rv-row');
            row.dataset.i = String(i);
            row.appendChild(h('div', 'rv-row-label', s.label));
            const track = h('div', 'rv-track');
            let lastDay = '';
            s.items.forEach((x, j) => {
                const c = h('div', 'rv-card' + (isRule(x) ? ' rule' : ' ' + x.state));
                c.dataset.j = String(j);
                const art = h('div', 'rv-art');
                const img = isRule(x) ? (x.next?.imageUrl || '') : x.imageUrl;
                if (img)
                    art.style.backgroundImage = `url("${hubImg(img)}")`;
                else
                    art.classList.add('noart');
                c.appendChild(art);
                if (!isRule(x)) {
                    const dw = dayWord(Date.parse(x.start));
                    if (s.id === 'rec' && dw !== lastDay) {
                        c.appendChild(h('div', 'rv-day', dw));
                        lastDay = dw;
                    }
                    if (x.state === 'recording')
                        c.appendChild(h('div', 'rv-badge live', '● REC'));
                    else if (x.state === 'failed')
                        c.appendChild(h('div', 'rv-badge fail', 'Didn’t record'));
                    else if (x.state === 'done' && !x.watched && !x.progress)
                        c.appendChild(h('div', 'rv-badge new', 'NEW'));
                    else if (x.watched)
                        c.appendChild(h('div', 'rv-badge seen', '✓'));
                    if (x.series)
                        c.appendChild(h('div', 'rv-ser', '●●'));
                }
                else
                    c.appendChild(h('div', 'rv-badge ser', '●● ' + x.count));
                const cap = h('div', 'rv-cap');
                cap.append(h('div', 'rv-ctitle', x.title), h('div', 'rv-cline', isRule(x) ? x.channelName + (x.next ? '  ·  next ' + dayWord(Date.parse(x.next.start)) + ' ' + fmtTime(x.next.start) : '  ·  waiting for the next one')
                    : (s.id === 'up' ? dayWord(Date.parse(x.start)) + ' ' : '') + fmtTime(x.start) + '  ·  ' + x.channelName + (x.subtitle ? '  ·  ' + x.subtitle : '')));
                c.appendChild(cap);
                if (!isRule(x) && x.progress > 0 && !x.watched) {
                    const pb = h('div', 'rv-cbar'), pf = h('div', 'rv-cfill');
                    pf.style.transform = `scaleX(${x.progress})`;
                    pb.appendChild(pf);
                    c.appendChild(pb);
                }
                track.appendChild(c);
            });
            row.appendChild(track);
            shelvesEl.appendChild(row);
        });
        el.classList.toggle('empty', !shelves.length);
        paint();
    }
    function cur() { const s = shelves[si]; return s ? s.items[col[s.id] || 0] : null; }
    function paint() {
        const x = cur();
        shelvesEl.style.transform = `translateY(${-si * 300}px)`;
        shelvesEl.querySelectorAll('.rv-row').forEach((r, i) => {
            r.classList.toggle('active', i === si);
            const s = shelves[i], j = col[s.id] || 0, track = r.querySelector('.rv-track') as HTMLElement;
            track.style.transform = `translateX(${-Math.max(0, j - 1) * 448}px)`;
            track.querySelectorAll('.rv-card').forEach((c, k) => c.classList.toggle('focused', i === si && k === j));
        });
        if (!x) {
            pill.className = 'rv-pill';
            pill.textContent = '';
            title.textContent = 'Nothing recorded yet';
            title.classList.remove('long', 'vlong');
            sub.textContent = 'Your shows, kept forever, right here.';
            meta.innerHTML = '';
            bar.style.visibility = 'hidden';
            desc.textContent = 'In Live TV (or full-screen live TV) hold OK on anything that’s on now or coming up, then pick Record - or Record the series to catch every new episode. It records on the server, so the TV can be off.';
            hint.textContent = 'Back  Live TV';
            setBg('');
            return;
        }
        if (isRule(x)) {
            pill.className = 'rv-pill ser';
            pill.textContent = '●●  SERIES LINK';
            title.textContent = x.title;
            title.classList.toggle('long', title.textContent!.length > 16 && title.textContent!.length <= 26);
            title.classList.toggle('vlong', title.textContent!.length > 26);
            sub.textContent = 'Every new episode on ' + x.channelName;
            meta.innerHTML = '';
            meta.append(h('span', undefined, x.count + (x.count === 1 ? ' episode recorded' : ' episodes recorded') + (x.next ? '  ·  next: ' + dayWord(Date.parse(x.next.start)) + ' ' + fmtTime(x.next.start) : '')));
            bar.style.visibility = 'hidden';
            desc.textContent = x.next?.desc || '';
            hint.textContent = 'OK  Options   ·   ▲ ▼  Shelves';
            setBg(hubImg(x.next?.imageUrl || ''));
            return;
        }
        const r = x;
        pill.className = 'rv-pill ' + r.state + (r.state === 'done' && r.watched ? ' seen' : '');
        pill.textContent = r.state === 'recording' ? '●  RECORDING NOW  ·  ' + gb(r.bytes) + ' so far' : r.state === 'scheduled' ? '◷  WILL RECORD  ·  ' + dayWord(Date.parse(r.start)).toUpperCase() + ' ' + fmtTime(r.start)
            : r.state === 'failed' ? '!  DIDN’T RECORD' : r.watched ? '✓  WATCHED' : r.progress > 0 ? Math.round(r.progress * 100) + '%  WATCHED' : 'NEW';
        title.textContent = r.title;
        title.classList.toggle('long', title.textContent!.length > 16 && title.textContent!.length <= 26);
        title.classList.toggle('vlong', title.textContent!.length > 26);
        sub.textContent = r.subtitle || '';
        meta.innerHTML = '';
        if (r.logoUrl) {
            const lg = h('img', 'rv-logo') as HTMLImageElement;
            lg.src = hubImg(r.logoUrl);
            meta.appendChild(lg);
        }
        meta.append(h('span', undefined, [r.channelName, dayWord(Date.parse(r.start)) + ' ' + fmtTime(r.start) + ' – ' + fmtTime(r.end), mins(r) + ' min', r.state === 'done' && r.bytes ? gb(r.bytes) : '', r.series ? '●● series' : '', r.parts > 1 ? r.parts + ' parts' : ''].filter(Boolean).join('   ·   ')));
        bar.style.visibility = r.progress > 0 && !r.watched ? 'visible' : 'hidden';
        fill.style.transform = `scaleX(${r.progress})`;
        desc.textContent = r.state === 'failed' ? (r.error ? 'The recorder said: ' + r.error : 'No tuner was free at the time.') : r.desc || '';
        hint.textContent = r.state === 'done' ? (r.playable ? 'OK  Play   ·   Hold OK  Options' : 'Getting it into Plex…   ·   Hold OK  Options') : r.state === 'recording' ? 'OK  Options   ·   plays from Plex once it finishes' : 'OK  Options';
        setBg(hubImg(r.imageUrl));
    }
    async function load() {
        try {
            data = await rec.list();
            if (alive)
                build();
        }
        catch {
            if (!data) {
                data = { recordings: [], upcoming: [], rules: [], bytes: 0, plex: false };
                build();
                toast('Recordings', 'Couldn’t reach the hub');
            }
        }
    }
    async function play(r: Recording) {
        const p = await rec.play(r.id).catch(() => ({ ok: false, error: 'Hub not reachable' }) as {
            ok: boolean;
            error?: string;
            intents?: undefined;
        });
        if (p.ok && p.intents)
            playPlex(p.intents, r.title);
        else
            toast(r.title, p.error || 'Not ready yet');
    }
    const act = async (id: string, a: string, ok: string, t: string, ruleId?: string) => {
        const r = await rec.act(id, a, ruleId);
        toast(r.ok ? ok : "Couldn't do that", r.ok ? t : r.error || 'Hub not reachable');
        await load();
    };
    function options(x: Recording | RecRule) {
        const acts: SheetAction[] = [];
        if (isRule(x)) {
            acts.push({ label: '✕  Cancel the series link', sub: 'The ' + x.count + ' already recorded stay', tone: 'danger', run: () => act('', 'cancelSeries', 'Series link cancelled', x.title, x.id) });
            openSheet(x.title, 'Series link  ·  ' + x.channelName, acts, hubImg(x.next?.imageUrl || ''));
            return;
        }
        const r = x;
        if (r.state === 'done' && r.playable)
            acts.push({ label: '▶  ' + (r.progress > 0 && !r.watched ? 'Resume' : 'Play'), sub: 'In Plex', run: () => void play(r) });
        if (r.state === 'recording')
            acts.push({ label: '■  Stop recording now', sub: 'Keeps what it has so far', run: () => act(r.id, 'stop', 'Recording stopped', r.title) });
        if (r.state === 'scheduled')
            acts.push({ label: '✕  Don’t record this one', run: () => act(r.id, 'cancel', 'Recording cancelled', r.title) });
        if (r.state === 'done' && r.playable)
            acts.push(r.watched
                ? { label: '○  Mark as unwatched', run: () => act(r.id, 'unwatched', 'Marked unwatched', r.title) }
                : { label: '✓  Mark as watched', run: () => act(r.id, 'watched', 'Marked watched', r.title) });
        if (r.series && r.ruleId)
            acts.push({ label: '●●  Cancel the series link', sub: 'Stops future episodes', run: () => act('', 'cancelSeries', 'Series link cancelled', r.title, r.ruleId!) });
        if (r.state !== 'scheduled') {
            acts.push({ label: '⌫  Remove from recordings', sub: 'Hides it here - it stays in Plex', run: () => act(r.id, 'hide', 'Removed from recordings', r.title + ' is still in Plex') });
            acts.push({ label: '🗑  Delete for good', sub: 'Deletes the file and removes it from Plex', tone: 'danger', run: () => confirmDelete(r) });
        }
        openSheet(r.title, [r.subtitle, r.channelName + '  ·  ' + dayWord(Date.parse(r.start)) + ' ' + fmtTime(r.start)].filter(Boolean).join('  ·  '), acts, hubImg(r.imageUrl));
    }
    function confirmDelete(r: Recording) {
        openSheet('Delete “' + r.title + '” for good?', 'The file is deleted from the vault and it disappears from Plex. This can’t be undone.', [
            { label: 'Keep it', run: () => { } },
            { label: '🗑  Yes, delete it', tone: 'danger', run: () => act(r.id, 'delete', 'Deleted', r.title) },
        ], hubImg(r.imageUrl));
    }
    void load();
    const poll = window.setInterval(() => { if (document.visibilityState === 'visible')
        void load(); }, 30e3);
    return {
        el,
        onKey(k, info) {
            const s = shelves[si];
            if (k === 'back') {
                nav.back();
                return true;
            }
            if (!s)
                return true;
            const j = col[s.id] || 0, x = s.items[j];
            if (k === 'left') {
                if (j > 0) {
                    col[s.id] = j - 1;
                    paint();
                }
                return true;
            }
            if (k === 'right') {
                if (j < s.items.length - 1) {
                    col[s.id] = j + 1;
                    paint();
                }
                return true;
            }
            if (k === 'up') {
                if (si > 0) {
                    si--;
                    paint();
                }
                return true;
            }
            if (k === 'down') {
                if (si < shelves.length - 1) {
                    si++;
                    paint();
                }
                return true;
            }
            if (k === 'ok') {
                if (!x)
                    return true;
                if (!isRule(x) && x.state === 'done' && x.playable && !info.long) {
                    void play(x);
                    return true;
                }
                options(x);
                return true;
            }
            return true;
        },
        onShow() { void load(); },
        destroy() { alive = false; clearInterval(poll); clearTimeout(swapT); },
    };
}
