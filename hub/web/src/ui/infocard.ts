import { h, Screen, nav } from '../core';
export interface InfoAction {
    label: string;
    run: () => void;
}
export interface InfoCardOpts {
    title: string;
    poster?: string | null;
    backdrop?: string | null;
    meta?: string;
    desc?: string;
    note?: string;
    actions: InfoAction[];
}
export function infoCardScreen(o: InfoCardOpts): Screen {
    const el = h('div', 'screen info-card');
    const card = h('div', 'fd-detail');
    const bg = h('div', 'fd-d-bg');
    if (o.backdrop || o.poster)
        bg.style.backgroundImage = `url("${o.backdrop || o.poster}")`;
    const poster = h('div', 'fd-d-poster');
    if (o.poster)
        poster.style.backgroundImage = `url("${o.poster}")`;
    const info = h('div', 'fd-d-info');
    info.append(h('div', 'fd-d-title', o.title), h('div', 'fd-d-meta', o.meta || ''), h('div', 'fd-d-overview', o.desc || 'No description.'), h('div', 'fd-d-ask', o.note || ''));
    const list = h('div', 'fd-sheet-list');
    o.actions.forEach((a) => list.appendChild(h('div', 'lt-sheet-btn', a.label)));
    const side = h('div', 'fd-d-side');
    side.append(list);
    const body = h('div', 'fd-d-body');
    body.append(poster, info, side);
    card.append(bg, h('div', 'fd-d-scrim'), body);
    el.appendChild(card);
    let i = 0;
    const paint = () => Array.from(list.children).forEach((e, n) => e.classList.toggle('focused', n === i));
    paint();
    return {
        el,
        onKey(k) {
            if (k === 'back') {
                nav.back();
                return true;
            }
            if (k === 'up' && i > 0) {
                i--;
                paint();
            }
            else if (k === 'down' && i < o.actions.length - 1) {
                i++;
                paint();
            }
            else if (k === 'ok')
                o.actions[i]?.run();
            return true;
        },
    };
}
