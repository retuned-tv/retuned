import { h, fmtTime, nav, openOverlay, closeOverlay, Overlay } from '../core';
import { api, Guide, Programme } from '../api';
import { liveFullscreen } from '../screens/player';
import { toast } from './toast';
let open: (() => void) | null = null;
const LAST = 'lfx.pipLast';
const lastId = () => { try {
    return localStorage.getItem(LAST);
}
catch {
    return null;
} };
const setLast = (id: string) => { try {
    localStorage.setItem(LAST, id);
}
catch { } };
export async function toggleQuickChannels() {
    if (open) {
        open();
        return;
    }
    let g: Guide;
    try {
        g = await api.guide();
    }
    catch {
        toast("Couldn't load the channels");
        return;
    }
    const chans = g.channels.filter((c) => c.live);
    if (!chans.length) {
        toast('No live channels on this box');
        return;
    }
    const now = Date.now();
    const on = (id: string): Programme | undefined => g.programmes.find((p) => p.channelId === id && Date.parse(p.start) <= now && Date.parse(p.end) > now);
    const el = h('div', 'qc');
    el.appendChild(h('div', 'qc-head', 'Live TV  ·  OK to watch full screen'));
    const win = h('div', 'qc-win'), strip = h('div', 'qc-strip');
    win.appendChild(strip);
    el.appendChild(win);
    const cards = chans.map((c) => {
        const p = on(c.id);
        const card = h('div', 'qc-card');
        const logo = h('img', 'qc-logo') as HTMLImageElement;
        logo.src = c.logoUrl;
        logo.alt = '';
        card.append(logo, h('div', 'qc-name', c.name), h('div', 'qc-now', p ? p.title : ''));
        if (p) {
            const s = Date.parse(p.start), e = Date.parse(p.end);
            const bar = h('div', 'qc-bar');
            const fill = h('i');
            fill.style.width = Math.min(100, Math.max(0, (now - s) / (e - s) * 100)) + '%';
            bar.appendChild(fill);
            card.append(bar, h('div', 'qc-time', fmtTime(p.start) + ' – ' + fmtTime(p.end)));
        }
        strip.appendChild(card);
        return card;
    });
    let i = Math.max(0, chans.findIndex((c) => c.id === lastId()));
    const paint = () => {
        cards.forEach((c, j) => c.classList.toggle('focused', j === i));
        const c = cards[i];
        const x = Math.max(0, Math.min(strip.scrollWidth - win.clientWidth, c.offsetLeft - win.clientWidth / 2 + c.offsetWidth / 2));
        strip.style.transform = `translateX(${-x}px)`;
    };
    const close = () => { open = null; el.classList.remove('in'); setTimeout(() => closeOverlay(o), 180); };
    const o: Overlay = {
        el, modal: true,
        onKey(k) {
            if (k === 'left') {
                if (i > 0) {
                    i--;
                    paint();
                }
                return true;
            }
            if (k === 'right') {
                if (i < cards.length - 1) {
                    i++;
                    paint();
                }
                return true;
            }
            if (k === 'ok') {
                const id = chans[i].id;
                setLast(id);
                close();
                nav.toHome();
                nav.push(liveFullscreen(chans, id, g.programmes));
                return true;
            }
            if (k === 'back' || k === 'home') {
                close();
                return true;
            }
            return true;
        },
    };
    open = close;
    openOverlay(o);
    requestAnimationFrame(() => { el.classList.add('in'); paint(); });
}
