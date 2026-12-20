import { h, fmtTime } from '../core';
import { api, Channel, Programme, reminderId, remindersList, reminderAdd, reminderRemove, ROOM } from '../api';
import { openCatchup } from '../bridge';
import { toast } from './toast';
import { recordMenu, recState, refreshMarks } from './recsheet';
const remSet = new Set<string>();
let remLoaded = false;
const dayLabel = (t: number) => {
    const d = new Date(t), today = new Date();
    today.setHours(0, 0, 0, 0);
    const diff = Math.round((new Date(d).setHours(0, 0, 0, 0) - today.getTime()) / 864e5);
    return diff === 0 ? 'Today' : diff === -1 ? 'Yesterday' : diff === 1 ? 'Tomorrow' : d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
};
export interface MiniGuide {
    el: HTMLElement;
    open: (channel: Channel, at?: 'now' | 'prev' | 'next') => void;
    channelChanged: (channel: Channel) => void;
    close: () => void;
    isOpen: () => boolean;
    onKey: (k: string, info?: {
        long: boolean;
    }) => boolean;
}
export function miniGuide(progs: Programme[], channels: Channel[], watching: () => Channel, watch: (c: Channel) => void): MiniGuide {
    const el = h('div', 'mg');
    const badge = h('div', 'mg-ch');
    const strip = h('div', 'mg-strip');
    const detail = h('div', 'mg-detail');
    const img = h('div', 'mg-img');
    const dTxt = h('div', 'mg-dtxt');
    detail.append(img, dTxt);
    const hint = h('div', 'mg-hint');
    el.append(badge, strip, detail, hint);
    let ch: Channel | null = null, list: Programme[] = [], i = 0, openNow = false, idleT = 0, detT = 0;
    const now = () => Date.now();
    const airing = (p: Programme) => Date.parse(p.start) <= now() && Date.parse(p.end) > now();
    const aired = (p: Programme) => Date.parse(p.end) <= now();
    const tag = (p: Programme, j: number, nowI: number) => airing(p) ? 'NOW' : j === nowI + 1 ? 'NEXT' : aired(p) ? (dayLabel(Date.parse(p.start)) === 'Today' ? 'EARLIER' : dayLabel(Date.parse(p.start)).toUpperCase()) : (dayLabel(Date.parse(p.start)) === 'Today' ? 'LATER' : dayLabel(Date.parse(p.start)).toUpperCase());
    const nowIndex = () => { const n = list.findIndex(airing); return n >= 0 ? n : Math.max(0, list.findIndex((p) => Date.parse(p.start) > now())); };
    const armIdle = () => { clearTimeout(idleT); idleT = window.setTimeout(close, 12000); };
    function loadChannel(c: Channel) {
        ch = c;
        list = progs.filter((p) => p.channelId === c.id).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
        badge.innerHTML = '';
        const logo = h('img') as HTMLImageElement;
        logo.src = c.logoUrl;
        logo.alt = '';
        badge.append(h('div', 'mg-num', String(c.number)), logo, h('div', 'mg-name', c.name + (c.hd ? '  HD' : '')));
    }
    function paint() {
        if (!ch)
            return;
        const nowI = nowIndex();
        strip.innerHTML = '';
        if (!list.length) {
            strip.appendChild(h('div', 'mg-empty', 'No listings for ' + ch.name));
            dTxt.innerHTML = '';
            img.style.backgroundImage = '';
            paintHint();
            return;
        }
        const from = Math.max(0, Math.min(i - 1, list.length - 3)), to = Math.min(list.length, from + 3);
        for (let j = from; j < to; j++) {
            const p = list[j];
            const c = h('div', 'mg-card' + (j === i ? ' focused' : '') + (aired(p) ? ' past' : '') + (airing(p) ? ' now' : '') + (recState(p) ? ' rec-' + recState(p) : ''));
            c.append(h('div', 'mg-tag', tag(p, j, nowI)), h('div', 'mg-title', p.title), h('div', 'mg-time', fmtTime(p.start) + ' – ' + fmtTime(p.end)));
            if (airing(p)) {
                const bar = h('div', 'mg-bar'), f = h('i');
                f.style.width = Math.min(100, (now() - Date.parse(p.start)) / (Date.parse(p.end) - Date.parse(p.start)) * 100) + '%';
                bar.appendChild(f);
                c.appendChild(bar);
            }
            if (remSet.has(reminderId(p.channelId, p.start)))
                c.appendChild(h('div', 'mg-rem', '⏰'));
            strip.appendChild(c);
        }
        paintDetail();
    }
    function paintDetail() {
        const p = list[i];
        if (!p)
            return;
        img.style.backgroundImage = p.imageUrl ? `url("${p.imageUrl}")` : '';
        img.classList.toggle('none', !p.imageUrl);
        dTxt.innerHTML = '';
        const when = (dayLabel(Date.parse(p.start)) === 'Today' ? '' : dayLabel(Date.parse(p.start)) + '  ·  ') + fmtTime(p.start) + ' – ' + fmtTime(p.end)
            + '  ·  ' + Math.round((Date.parse(p.end) - Date.parse(p.start)) / 60000) + ' min';
        dTxt.append(h('div', 'mg-dtitle', p.title), h('div', 'mg-dsub', [p.subtitle, when].filter(Boolean).join('  ·  ')), h('div', 'mg-desc', p.desc || ''));
        if (aired(p))
            dTxt.appendChild(h('div', 'mg-cu', p.catchup === undefined ? (p.pid ? 'Checking catch-up…' : 'Not on catch-up') : p.catchup ? 'On ' + p.catchup.label + (p.catchup.until ? ' until ' + dayLabel(Date.parse(p.catchup.until)) : '') : 'Not on catch-up'));
        paintHint();
        clearTimeout(detT);
        if ((!p.desc || (aired(p) && p.catchup === undefined)) && p.pid && p.sid)
            detT = window.setTimeout(async () => {
                try {
                    const d = await api.programme(p.pid!, p.sid!);
                    p.desc = p.desc || d.desc;
                    p.catchup = d.catchup ?? null;
                    if (!p.imageUrl && d.imageUrl)
                        p.imageUrl = d.imageUrl;
                    if (openNow && list[i] === p)
                        paintDetail();
                }
                catch {
                    p.catchup = p.catchup ?? null;
                }
            }, 250);
    }
    function paintHint() {
        const p = list[i];
        const act = !p ? '' : airing(p) ? (ch && ch.id !== watching().id ? 'OK  Watch ' + ch.name : 'OK  Close')
            : aired(p) ? (p.catchup ? 'OK  Watch on ' + p.catchup.label : '')
                : remSet.has(reminderId(p.channelId, p.start)) ? 'OK  Remove reminder' : 'OK  Remind me';
        const rs = p && !aired(p) ? recState(p) : '';
        const recH = !p || aired(p) || !ch?.live ? '' : rs === 'recording' ? '● Recording · Hold OK' : rs ? '● Set to record · Hold OK' : 'Hold OK  Record';
        hint.textContent = [act, recH, '◀ ▶  Earlier / later', '▲ ▼  Other channels', 'Back  Close'].filter(Boolean).join('     ·     ');
    }
    async function remind(p: Programme) {
        if (!ch)
            return;
        const id = reminderId(p.channelId, p.start);
        if (remSet.has(id)) {
            remSet.delete(id);
            paint();
            toast('Reminder removed', p.title);
            const r = await reminderRemove(id);
            if (!r.ok)
                toast("Couldn't reach the hub", 'Reminder may still be set');
            return;
        }
        remSet.add(id);
        paint();
        toast('Reminder set', p.title + ' · ' + (dayLabel(Date.parse(p.start)) === 'Today' ? '' : dayLabel(Date.parse(p.start)) + ' ') + fmtTime(p.start) + ' · ' + ch.name);
        let image = p.imageUrl || '';
        if (!image && p.pid && p.sid) {
            try {
                image = (await api.programme(p.pid, p.sid)).imageUrl || '';
            }
            catch { }
        }
        const r = await reminderAdd({ channelId: p.channelId, channelName: ch.name, logoUrl: ch.logoUrl, title: p.title, subtitle: p.subtitle || '',
            start: p.start, end: p.end, imageUrl: image, room: ROOM });
        if (!r.ok) {
            remSet.delete(id);
            paint();
            toast("Couldn't set the reminder", r.error || 'Hub not reachable');
        }
    }
    function open(c: Channel, at: 'now' | 'prev' | 'next' = 'now') {
        if (!remLoaded) {
            remLoaded = true;
            remindersList().then((rs) => { rs.forEach((r) => remSet.add(r.id)); if (openNow)
                paint(); });
        }
        loadChannel(c);
        i = nowIndex() + (at === 'prev' ? -1 : at === 'next' ? 1 : 0);
        i = Math.max(0, Math.min(list.length - 1, i));
        openNow = true;
        el.classList.add('in');
        paint();
        armIdle();
        void refreshMarks().then(() => { if (openNow)
            paint(); });
    }
    function close() { openNow = false; el.classList.remove('in'); clearTimeout(idleT); clearTimeout(detT); }
    function channelChanged(c: Channel) { if (!openNow)
        return; loadChannel(c); i = nowIndex(); paint(); armIdle(); }
    function onKey(k: string, info?: {
        long: boolean;
    }): boolean {
        if (!openNow)
            return false;
        armIdle();
        if (k === 'ok' && info?.long) {
            const p = list[i];
            if (p && ch) {
                clearTimeout(idleT);
                recordMenu(p, ch, () => { paint(); armIdle(); });
            }
            return true;
        }
        if (k === 'back') {
            close();
            return true;
        }
        if (k === 'left') {
            if (i > 0) {
                i--;
                paint();
            }
            return true;
        }
        if (k === 'right') {
            if (i < list.length - 1) {
                i++;
                paint();
            }
            return true;
        }
        if (k === 'up' || k === 'chup' || k === 'down' || k === 'chdown') {
            const n = channels.length, at = Math.max(0, channels.findIndex((c) => c.id === ch?.id));
            loadChannel(channels[(at + (k === 'up' || k === 'chup' ? -1 : 1) + n) % n]);
            i = nowIndex();
            paint();
            return true;
        }
        if (k === 'ok') {
            const p = list[i];
            if (!p || airing(p)) {
                const c = ch;
                close();
                if (c && c.id !== watching().id)
                    watch(c);
                return true;
            }
            if (aired(p)) {
                if (p.catchup) {
                    openCatchup(p.catchup.url, p.catchup.package, p.catchup.label);
                    if (!p.catchup.exact)
                        toast(p.catchup.label, p.catchup.url ? 'Opened the ' + p.title + ' page - pick the episode' : p.catchup.label + " doesn't give an episode link - search for " + p.title);
                    close();
                }
                else
                    toast('Not on catch-up', p.title);
                return true;
            }
            void remind(p);
            return true;
        }
        return true;
    }
    return { el, open, channelChanged, close, isOpen: () => openNow, onKey };
}
