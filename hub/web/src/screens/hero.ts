import { h, prefersReducedMotion } from '../core';
export interface HeroData {
    key: string;
    eyebrow: string;
    title: string;
    logo: string | null;
    line: string;
    synopsis: string;
    art: string | null;
    bright?: boolean;
}
const decoded = new Map<string, Promise<boolean>>();
export function preload(url: string | null): Promise<boolean> {
    if (!url)
        return Promise.resolve(false);
    let p = decoded.get(url);
    if (!p) {
        const img = new Image();
        img.decoding = 'async';
        img.src = url;
        p = img.decode().then(() => true, () => false);
        decoded.set(url, p);
        if (decoded.size > 40)
            decoded.delete(decoded.keys().next().value as string);
    }
    return p;
}
export function titleSlot(title: string, logo: string | null): HTMLElement {
    const slot = h('div', 'title-slot');
    const text = h('div', 'title-text', title);
    const len = title.length;
    text.style.fontSize = (len <= 10 ? 112 : len <= 16 ? 96 : len <= 24 ? 80 : 64) + 'px';
    slot.appendChild(text);
    if (logo) {
        const img = h('img', 'title-logo') as HTMLImageElement;
        img.alt = title;
        img.decoding = 'async';
        img.onload = () => { img.classList.add('in'); text.classList.add('out'); };
        img.src = logo;
        slot.appendChild(img);
    }
    return slot;
}
export function createHero(root: HTMLElement, cueEl: HTMLElement) {
    let shown: HeroData | null = null, pending: HeroData | null = null;
    let debounceT = 0, prepT = 0, fallbackT = 0, layer: HTMLElement | null = null;
    const rm = prefersReducedMotion();
    function build(d: HeroData, withArt: boolean) {
        const L = h('div', 'hero-layer');
        const art = h('div', 'hero-art');
        if (withArt && d.art)
            art.style.backgroundImage = `url("${d.art}")`;
        const scrim = h('div', 'scrim ' + (d.bright === false ? 'normal' : 'bright'));
        const text = h('div', 'hero-text');
        if (d.eyebrow)
            text.appendChild(h('div', 'hero-eyebrow', d.eyebrow));
        text.appendChild(titleSlot(d.title, d.logo));
        if (d.line)
            text.appendChild(h('div', 'hero-line', d.line));
        if (d.synopsis)
            text.appendChild(h('div', 'hero-synopsis', d.synopsis));
        L.append(art, scrim, text);
        return L;
    }
    function commit(d: HeroData, withArt: boolean) {
        const next = build(d, withArt);
        root.appendChild(next);
        const old = layer;
        layer = next;
        shown = d;
        if (rm) {
            old?.remove();
            next.classList.add('in');
        }
        else {
            requestAnimationFrame(() => next.classList.add('in'));
            if (old) {
                old.classList.add('out');
                setTimeout(() => old.remove(), 320);
            }
        }
        while (root.children.length > 2)
            root.firstChild?.remove();
        if (pending && pending.key === d.key) {
            cueEl.textContent = '';
            cueEl.classList.remove('show');
            pending = null;
        }
        if (!withArt && d.art)
            preload(d.art).then((ok) => {
                if (ok && shown?.key === d.key && layer) {
                    const a = layer.querySelector('.hero-art') as HTMLElement;
                    a.style.backgroundImage = `url("${d.art}")`;
                    a.classList.add('late');
                }
            });
    }
    return {
        select(d: HeroData, immediate = false) {
            if (shown?.key === d.key && !pending)
                return;
            pending = d;
            clearTimeout(debounceT);
            clearTimeout(prepT);
            clearTimeout(fallbackT);
            if (immediate || !shown) {
                preload(d.art).then((ok) => { if (pending?.key === d.key)
                    commit(d, ok); });
                return;
            }
            cueEl.textContent = 'Selected: ' + d.title;
            cueEl.classList.add('show');
            const t0 = Date.now();
            debounceT = window.setTimeout(async () => {
                const ready = await Promise.race([preload(d.art), new Promise<boolean>((r) => setTimeout(() => r(false), 0))]);
                if (pending?.key !== d.key)
                    return;
                if (ready || !d.art)
                    return commit(d, ready);
                prepT = window.setTimeout(() => { if (pending?.key === d.key)
                    cueEl.textContent = 'Preparing artwork: ' + d.title; }, Math.max(0, 800 - (Date.now() - t0)));
                fallbackT = window.setTimeout(() => { if (pending?.key === d.key)
                    commit(d, false); }, Math.max(0, 1800 - (Date.now() - t0)));
                preload(d.art).then((ok) => { if (ok && pending?.key === d.key) {
                    clearTimeout(prepT);
                    clearTimeout(fallbackT);
                    commit(d, true);
                } });
            }, 300);
        },
        current: () => shown,
    };
}
