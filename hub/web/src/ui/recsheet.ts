import { h, openOverlay, closeOverlay, Overlay, fmtTime } from '../core';
import { rec, recKey, RecMarks, Programme, Channel, HUB, viaProxy } from '../api';
import { toast } from './toast';
export interface SheetAction {
    label: string;
    sub?: string;
    tone?: 'danger' | 'rec';
    run: () => void;
}
export function openSheet(title: string, sub: string, actions: SheetAction[], art?: string | null) {
    const el = h('div', 'sheet-scrim');
    const box = h('div', 'sheet');
    if (art) {
        const a = h('div', 'sheet-art');
        a.style.backgroundImage = `url("${art}")`;
        box.appendChild(a);
    }
    const head = h('div', 'sheet-head');
    head.append(h('div', 'sheet-title', title), h('div', 'sheet-sub', sub));
    const list = h('div', 'sheet-list');
    actions.forEach((a) => {
        const r = h('div', 'sheet-item' + (a.tone ? ' ' + a.tone : ''));
        r.append(h('div', 'sheet-lbl', a.label));
        if (a.sub)
            r.append(h('div', 'sheet-isub', a.sub));
        list.appendChild(r);
    });
    box.append(head, list);
    el.appendChild(box);
    let i = 0;
    const paint = () => Array.from(list.children).forEach((n, j) => n.classList.toggle('focused', j === i));
    const o: Overlay = {
        el, modal: true,
        onKey(k, info) {
            if (k === 'up') {
                i = Math.max(0, i - 1);
                paint();
            }
            else if (k === 'down') {
                i = Math.min(actions.length - 1, i + 1);
                paint();
            }
            else if (k === 'ok' && !info.long) {
                close();
                actions[i]?.run();
            }
            else if (k === 'back')
                close();
            return true;
        },
    };
    const close = () => { el.classList.remove('in'); window.setTimeout(() => closeOverlay(o), 180); };
    paint();
    openOverlay(o);
    requestAnimationFrame(() => el.classList.add('in'));
    return close;
}
export const hubImg = (u: string | null | undefined) => (!u ? '' : u.startsWith('/') ? viaProxy(HUB + u) : u);
let marks: RecMarks = { items: [], series: [] };
const listeners = new Set<() => void>();
export async function refreshMarks() { marks = await rec.marks(); listeners.forEach((f) => f()); }
export const onMarks = (f: () => void) => { listeners.add(f); return () => listeners.delete(f); };
export function recState(p: Programme): '' | 'rec' | 'recording' | 'series' {
    const m = marks.items.find((x) => x.k === recKey(p.channelId, p.start));
    if (m)
        return m.state === 'recording' ? 'recording' : m.series ? 'series' : 'rec';
    return '';
}
const norm = (s: string) => String(s || '').toLowerCase().replace(/^(new: |new )/, '').replace(/[^a-z0-9]+/g, ' ').trim();
const seriesLinked = (p: Programme) => marks.series.some((s) => s.channelId === p.channelId && s.title === norm(p.title));
const viaIplayer = (p: Programme) => marks.items.find((x) => x.k === recKey(p.channelId, p.start))?.via === 'iplayer';
const seriesViaIplayer = (p: Programme) => marks.series.some((s) => s.via === 'iplayer' && s.channelId === p.channelId && s.title === norm(p.title));
export const isBbc = (_ch: Channel) => false;   // catch-up saving (iPlayer) isn't part of [re]tuned
export function recordMenu(p: Programme, ch: Channel, after?: () => void) {
    const ended = Date.parse(p.end) <= Date.now(), bbc = isBbc(ch);
    if (ended && !bbc) {
        toast('That one has finished', 'Hold OK on something on now or later to record it');
        return;
    }
    if (!ch.live && !bbc) {
        toast('Can’t record ' + ch.name, 'It isn’t on the Freeview tuner');
        return;
    }
    const st = recState(p), linked = seriesLinked(p), now = Date.parse(p.start) <= Date.now();
    const when = (ended ? 'Was on ' + fmtTime(p.start) : now ? 'On now' : fmtTime(p.start)) + ' – ' + fmtTime(p.end) + '  ·  ' + ch.name;
    const done = async (r: {
        ok: boolean;
        error?: string;
        already?: boolean;
    }, t: string, s: string) => {
        if (r.ok)
            toast(t, s);
        else
            toast("Couldn't do that", r.error || 'Hub not reachable');
        await refreshMarks();
        after?.();
    };
    const acts: SheetAction[] = [];
    const id = () => findId(p);
    if (!st) {
        acts.push({ label: '●  Record' + (now ? ' from now' : ''), sub: 'Just this one', tone: 'rec', run: async () => done(await rec.one(p.channelId, p.start), now ? '● Recording' : '● Will record', p.title + '  ·  ' + ch.name) });
        if (!linked)
            acts.push({ label: '●●  Record the series', sub: 'Every new episode on ' + ch.name, tone: 'rec', run: async () => done(await rec.series(p.channelId, p.start), '●● Series linked', p.title + ' - every new episode on ' + ch.name) });
    }
    else {
        if (st === 'recording')
            acts.push({ label: '■  Stop recording', sub: 'Keeps what it has so far', run: async () => {
                    const i = await id();
                    if (i)
                        done(await rec.act(i, 'stop'), 'Recording stopped', p.title);
                } });
        else
            acts.push({ label: '✕  Don’t record this one', run: async () => {
                    const i = await id();
                    if (i)
                        done(await rec.act(i, 'cancel'), 'Recording cancelled', p.title);
                } });
    }
    if (linked && !seriesViaIplayer(p))
        acts.push({ label: '✕  Cancel the series link', sub: 'Already-recorded episodes stay', run: async () => {
                const r = await ruleOf(p);
                if (r)
                    done(await rec.act('', 'cancelSeries', r), 'Series link cancelled', p.title);
                else
                    toast('Open Live TV > Recordings to cancel it', p.title);
            } });
    openSheet(p.title, when + (p.subtitle ? '  ·  ' + p.subtitle : ''), acts, hubImg(p.imageUrl));
}
async function findId(p: Programme): Promise<string | null> {
    try {
        const l = await rec.list();
        const k = recKey(p.channelId, p.start);
        const it = [...l.recordings, ...l.upcoming].find((x) => recKey(x.channelId, x.start) === k);
        if (it)
            return it.id;
        return null;
    }
    catch {
        return null;
    }
}
async function ruleOf(p: Programme): Promise<string | null> {
    try {
        const l = await rec.list();
        const r = l.rules.find((x) => x.channelId === p.channelId && norm(x.title) === norm(p.title));
        return r ? r.id : null;
    }
    catch {
        return null;
    }
}
