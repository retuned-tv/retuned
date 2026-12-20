import { h, Screen, nav, fmtTime, Key, KeyInfo } from '../core';
import { api, Guide, Programme, Channel, reminderId, remindersList, reminderAdd, reminderRemove, ROOM } from '../api';
import { liveFullscreen } from './player';
import { toast } from '../ui/toast';
import { openCatchup } from '../bridge';
import { recordMenu, hubImg, recState, refreshMarks } from '../ui/recsheet';
type Item = {
    kind: 'now';
    p: Programme;
    next?: Programme;
    c: Channel;
} | {
    kind: 'later' | 'past';
    p: Programme;
} | {
    kind: 'day';
    d: number;
    ev: Programme[];
};
const TABS = [{ id: 'now', label: 'On now' }, { id: 'tonight', label: 'Tonight' }, { id: 'tomorrow', label: 'Tomorrow' }, { id: 'catch', label: 'Catch up' }];
const ROW = 132;
export function liveTvScreen(g: Guide, order: string[] = []): Screen {
    const el = h('div', 'screen ltv');
    const bg = h('div', 'ltv-bg'), shade = h('div', 'ltv-shade');
    const top = h('div', 'ltv-top'), brand = h('div', 'ltv-brand', 'LIVE TV'), crumb = h('div', 'ltv-crumb'), clock = h('div', 'ltv-clock header-clock');
    top.append(brand, crumb, clock);
    const tabsEl = h('div', 'ltv-tabs'), clip = h('div', 'ltv-list'), rowsEl = h('div', 'ltv-rows');
    clip.appendChild(rowsEl);
    const prev = h('div', 'ltv-prev'), hint = h('div', 'ltv-hint');
    const sheetEl = h('div', 'ltv-sheet');
    sheetEl.style.display = 'none';
    el.append(bg, shade, top, tabsEl, clip, prev, hint, sheetEl);
    const chans = g.channels.filter((c) => c.live).sort((a, b) => {
        const ia = order.indexOf(a.id), ib = order.indexOf(b.id);
        return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.number - b.number;
    });
    const ids = chans.map((c) => c.id);
    const chOf = (id: string) => chans.find((c) => c.id === id)!;
    const remSet = new Set<string>();
    void remindersList().then((rs) => { rs.forEach((r) => remSet.add(r.id)); paint(); });
    let tab = 0, zone: 'tabs' | 'list' | 'sheet' = 'tabs', sel = 0, items: Item[] = [], catchDay: number | null = null, daySel = 0;
    let sheet: {
        title: string;
        meta: string;
        art: string;
        acts: {
            icon: string;
            label: string;
            run: () => void;
        }[];
    } | null = null, sheetI = 0;
    const T = (p: Programme) => Date.parse(p.start), E = (p: Programme) => Date.parse(p.end);
    const dayStart = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
    const dayName = (t: number) => { const diff = Math.round((dayStart(t) - dayStart(Date.now())) / 864e5); return diff === 0 ? 'Today' : diff === -1 ? 'Yesterday' : diff === 1 ? 'Tomorrow' : new Date(t).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }); };
    const ampm = (t: number | string) => new Date(t).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true }).replace(' ', '').toLowerCase();
    const subOf = (p: Programme) => (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test((p.subtitle || '').trim()) ? '' : p.subtitle || '');
    const img = (p?: Programme) => (!p || !p.imageUrl ? '' : hubImg(p.imageUrl.replace(/^https?:\/\/[^/]+(?=\/api\/)/, '')));
    const progs = (from: number, to: number, f?: (p: Programme) => boolean) => g.programmes
        .filter((p) => ids.includes(p.channelId) && T(p) >= from && T(p) < to && (!f || f(p)))
        .sort((a, b) => T(a) - T(b) || ids.indexOf(a.channelId) - ids.indexOf(b.channelId));
    function build() {
        const t = Date.now(), id = TABS[tab].id;
        if (id === 'now') {
            items = chans.map((c) => {
                const ps = g.programmes.filter((p) => p.channelId === c.id).sort((a, b) => T(a) - T(b));
                const cur = ps.find((p) => T(p) <= t && E(p) > t);
                return cur ? { kind: 'now' as const, p: cur, next: ps.find((p) => T(p) >= E(cur)), c } : null;
            }).filter(Boolean) as Item[];
        }
        else if (id === 'tonight' || id === 'tomorrow') {
            const base = dayStart(t) + (id === 'tomorrow' ? 864e5 : 0);
            items = progs(base + (id === 'tonight' ? 17 : 9) * 36e5, base + 24 * 36e5, (p) => E(p) > t).map((p) => ({ kind: 'later' as const, p }));
        }
        else if (id === 'catch') {
            if (catchDay === null) {
                items = [];
                for (let d = dayStart(t), n = 0; n < 8; d -= 864e5, n++) {
                    const ev = progs(d + 18 * 36e5, d + 23 * 36e5, (p) => E(p) <= t);
                    if (ev.length)
                        items.push({ kind: 'day', d, ev });
                }
            }
            else
                items = progs(catchDay + 6 * 36e5, catchDay + 24 * 36e5, (p) => E(p) <= t).map((p) => ({ kind: 'past' as const, p }));
        }
        else
            items = [];
        sel = Math.min(sel, Math.max(0, items.length - 1));
        paint();
    }
    function thumb(p?: Programme, cls = 'ltv-thumb') {
        const e = h('div', cls), u = img(p);
        if (u)
            e.style.backgroundImage = `url("${u}")`;
        else
            e.appendChild(h('div', 'ltv-ini', (p?.title || '').split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase()));
        return e;
    }
    function rowEl(it: Item, i: number) {
        const e = h('div', 'ltv-row' + (zone === 'list' && i === sel ? ' focus' : ''));
        if (it.kind === 'day') {
            const tx = h('div', 'ltv-txt'), nm = dayName(it.d);
            tx.append(h('div', 'ltv-over', new Date(it.d).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })), h('div', 'ltv-big', nm === 'Today' ? 'Earlier today' : nm === 'Yesterday' ? 'Last night' : nm.split(' ')[0]));
            const mo = h('div', 'ltv-mosaic');
            it.ev.filter((p) => p.imageUrl).slice(0, 3).forEach((p) => mo.appendChild(thumb(p, 'ltv-mini')));
            e.classList.add('day');
            e.append(tx, mo);
            return e;
        }
        const p = it.p, tx = h('div', 'ltv-txt');
        if (it.kind === 'now') {
            const pc = Math.max(0, Math.min(100, (Date.now() - T(p)) / (E(p) - T(p)) * 100));
            const bar = h('div', 'ltv-bar'), fill = h('i');
            fill.style.width = pc.toFixed(0) + '%';
            bar.appendChild(fill);
            tx.append(h('div', 'ltv-over', it.c.name.toUpperCase() + '  ·  THEN ' + (it.next ? ampm(it.next.start).toUpperCase() + '  ' + it.next.title : '')), h('div', 'ltv-big', p.title), bar);
            e.append(thumb(p), tx);
            return e;
        }
        const on = T(p) <= Date.now() && E(p) > Date.now(), ch = chOf(p.channelId);
        const big = h('div', 'ltv-big', p.title);
        if (remSet.has(reminderId(p.channelId, p.start)))
            big.appendChild(h('span', 'ltv-tag', 'Reminder'));
        if (recState(p))
            big.appendChild(h('span', 'ltv-tag', 'Recording'));
        tx.append(h('div', 'ltv-over', ch.name.toUpperCase() + (on ? '  ·  ON NOW' : '')), big);
        e.append(h('div', 'ltv-time', ampm(p.start)), thumb(p), tx);
        return e;
    }
    function focused(): {
        p?: Programme;
        day?: number;
    } {
        const it = zone === 'tabs' ? items[0] : items[sel];
        if (!it)
            return {};
        if (it.kind === 'day')
            return { p: it.ev.find((p) => p.imageUrl) || it.ev[0], day: it.d };
        return { p: it.p };
    }
    function paintPrev() {
        prev.innerHTML = '';
        const f = focused(), p = f.p, id = TABS[tab].id;
        bg.style.backgroundImage = p && img(p) ? `url("${img(p)}")` : '';
        if (!p)
            return;
        const art = thumb(p, 'ltv-art');
        const on = T(p) <= Date.now() && E(p) > Date.now(), aired = E(p) <= Date.now();
        const ok = f.day ? 'See that day' : on ? 'Watch now' : aired ? 'Watch it again' : 'Remind me / Record';
        const meta = f.day ? 'Pick this day to see what was on' : (dayName(T(p)) === 'Today' ? '' : dayName(T(p)) + '  ·  ') + ampm(p.start) + ' – ' + ampm(p.end) + '  ·  ' + chOf(p.channelId).name;
        const okEl = h('div', 'ltv-ok');
        okEl.append(h('b', '', 'OK'), document.createTextNode(ok));
        prev.append(art, h('div', 'ltv-pt', f.day ? dayName(f.day) : p.title), h('div', 'ltv-pm', meta));
        if (!f.day)
            prev.appendChild(h('div', 'ltv-pd', p.desc || subOf(p)));
        if (id !== 'help')
            prev.appendChild(okEl);
    }
    function paint() {
        tabsEl.innerHTML = '';
        TABS.forEach((t, i) => tabsEl.appendChild(h('div', 'ltv-tab' + (t.id === 'help' ? ' help' : '') + (i === tab ? ' cur' : '') + (zone === 'tabs' && i === tab ? ' focus' : ''), t.label)));
        rowsEl.innerHTML = '';
        if (!items.length)
            rowsEl.appendChild(h('div', 'ltv-empty', 'Nothing here right now.'));
        items.forEach((it, i) => rowsEl.appendChild(rowEl(it, i)));
        const y = Math.max(0, Math.min(sel * ROW - 2 * ROW, items.length * ROW - 700));
        rowsEl.style.transform = `translateY(${-(zone === 'list' ? y : 0)}px)`;
        crumb.textContent = TABS[tab].id === 'catch' && catchDay !== null ? '›  Catch up  ›  ' + dayName(catchDay) : '';
        hint.innerHTML = '';
        const pair = (k: string, t: string) => { const s = h('span'); s.append(h('b', '', k), document.createTextNode(t)); hint.appendChild(s); };
        if (zone === 'tabs') {
            pair('◀ ▶', 'Pick a list');
            pair('▼', 'Go into the list');
        }
        else {
            pair('▲ ▼', 'Choose');
            pair('OK', 'Select');
            pair('BACK', TABS[tab].id === 'catch' && catchDay !== null ? 'Pick another day' : 'Start again');
        }
        paintPrev();
    }
    async function toggleReminder(p: Programme) {
        const id = reminderId(p.channelId, p.start), ch = chOf(p.channelId);
        if (remSet.has(id)) {
            remSet.delete(id);
            paint();
            toast('Reminder cancelled', p.title);
            await reminderRemove(id);
            return;
        }
        remSet.add(id);
        paint();
        toast('Reminder set', ampm(p.start) + ' on ' + ch.name + ' - it pops up on the TV');
        const r = await reminderAdd({ channelId: p.channelId, channelName: ch.name, logoUrl: ch.logoUrl, title: p.title, subtitle: p.subtitle || '', start: p.start, end: p.end, imageUrl: p.imageUrl || '', room: ROOM });
        if (!r.ok) {
            remSet.delete(id);
            paint();
            toast("Couldn't set the reminder", r.error || 'Hub not reachable');
        }
    }
    async function catchup(p: Programme) {
        if (!p.pid || !p.sid) {
            toast('Not on catch-up', p.title);
            return;
        }
        toast('Opening…', p.title);
        try {
            const d = await api.programme(p.pid, p.sid);
            if (!d.catchup) {
                toast('Not on catch-up', p.title + " isn't available to watch again");
                return;
            }
            openCatchup(d.catchup.url, d.catchup.package, d.catchup.label);
            if (!d.catchup.exact)
                toast(d.catchup.label, 'Pick ' + p.title + ' in ' + d.catchup.label);
        }
        catch {
            toast("Couldn't check catch-up", 'Hub not reachable');
        }
    }
    function watch(p: Programme) { nav.push(liveFullscreen(g.channels, p.channelId, g.programmes)); }
    function openSheet(it: Item) {
        if (it.kind === 'day') {
            catchDay = it.d;
            daySel = sel;
            sel = 0;
            build();
            const i = items.findIndex((x) => 'p' in x && new Date(x.p.start).getHours() >= 19);
            sel = i < 0 ? Math.max(0, items.length - 1) : i;
            paint();
            return;
        }
        {
            const p = it.p, ch = chOf(p.channelId), on = T(p) <= Date.now() && E(p) > Date.now(), aired = E(p) <= Date.now();
            const acts: {
                icon: string;
                label: string;
                run: () => void;
            }[] = [];
            if (it.kind === 'now' || on)
                acts.push({ icon: '▶', label: 'Watch it now', run: () => watch(p) });
            if (aired)
                acts.push({ icon: '▶', label: 'Watch it again (catch-up)', run: () => void catchup(p) });
            if (!on && !aired)
                acts.push({ icon: '⏰', label: remSet.has(reminderId(p.channelId, p.start)) ? 'Cancel the reminder' : 'Remind me when it starts', run: () => void toggleReminder(p) });
            if (!aired)
                acts.push({ icon: '●', label: 'Record it', run: () => recordMenu(p, ch, () => paint()) });
            acts.push({ icon: '✕', label: 'Go back', run: () => { } });
            sheet = { title: p.title, meta: (dayName(T(p)) === 'Today' ? '' : dayName(T(p)) + '  ·  ') + ampm(p.start) + ' – ' + ampm(p.end) + '  ·  ' + ch.name, art: img(p), acts };
        }
        sheetI = 0;
        zone = 'sheet';
        paintSheet();
    }
    function paintSheet() {
        sheetEl.innerHTML = '';
        sheetEl.style.display = sheet ? '' : 'none';
        el.classList.toggle('ltv-modal', Boolean(sheet));
        if (!sheet)
            return;
        const art = h('div', 'ltv-sart');
        if (sheet.art)
            art.style.backgroundImage = `url("${sheet.art}")`;
        else
            art.classList.add('none');
        const inner = h('div', 'ltv-sin');
        inner.append(h('div', 'ltv-sh', sheet.title), h('div', 'ltv-sm', sheet.meta));
        sheet.acts.forEach((a, i) => { const b = h('div', 'ltv-btn' + (i === sheetI ? ' focus' : '')); b.append(h('span', '', a.icon), document.createTextNode(a.label)); inner.appendChild(b); });
        sheetEl.append(art, inner);
        hint.innerHTML = '';
        [['▲ ▼', 'Choose'], ['OK', 'Do it'], ['BACK', 'Close']].forEach(([k, t]) => { const s = h('span'); s.append(h('b', '', k), document.createTextNode(t)); hint.appendChild(s); });
    }
    function closeSheet() { sheet = null; zone = 'list'; paintSheet(); paint(); }
    const tick = () => { clock.textContent = fmtTime(new Date()); };
    tick();
    let clockT = window.setInterval(() => {
        tick();
        if (TABS[tab].id === 'now' && zone !== 'sheet')
            build();
    }, 30000);
    void refreshMarks().then(() => paint()).catch(() => { });
    build();
    return {
        el,
        onKey(k: Key, info: KeyInfo) {
            if (info.repeat && k === 'ok')
                return true;
            if (zone === 'sheet' && sheet) {
                if (k === 'up' && sheetI > 0)
                    sheetI--;
                else if (k === 'down' && sheetI < sheet.acts.length - 1)
                    sheetI++;
                else if (k === 'ok') {
                    const a = sheet.acts[sheetI];
                    closeSheet();
                    a.run();
                    return true;
                }
                else if (k === 'back') {
                    closeSheet();
                    return true;
                }
                paintSheet();
                return true;
            }
            if (k === 'back') {
                if (TABS[tab].id === 'catch' && catchDay !== null) {
                    catchDay = null;
                    build();
                    sel = daySel;
                    zone = 'list';
                    paint();
                    return true;
                }
                if (zone === 'list' || tab !== 0) {
                    tab = 0;
                    zone = 'tabs';
                    sel = 0;
                    build();
                    return true;
                }
                nav.back();
                return true;
            }
            if (zone === 'tabs') {
                if (k === 'left' && tab > 0) {
                    tab--;
                    sel = 0;
                    catchDay = null;
                    build();
                }
                else if (k === 'right' && tab < TABS.length - 1) {
                    tab++;
                    sel = 0;
                    catchDay = null;
                    build();
                }
                else if ((k === 'down' || k === 'ok') && items.length) {
                    zone = 'list';
                    paint();
                }
                return true;
            }
            if (k === 'up') {
                if (sel > 0)
                    sel = Math.max(0, sel - (info.repeat ? 2 : 1));
                else
                    zone = 'tabs';
                paint();
            }
            else if (k === 'down') {
                if (sel < items.length - 1)
                    sel = Math.min(items.length - 1, sel + (info.repeat ? 2 : 1));
                paint();
            }
            else if (k === 'ok') {
                const it = items[sel];
                if (it)
                    openSheet(it);
            }
            return true;
        },
        onShow() { tick(); build(); },
        destroy() { clearInterval(clockT); },
    };
}
