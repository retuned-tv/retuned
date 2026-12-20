import { h } from '../core';
type RGB = [
    number,
    number,
    number
];
export interface Ambient {
    el: HTMLElement;
    start(): void;
    stop(): void;
    setTrack(title: string, artist: string, art: string | null, fallback: string): void;
    setPlaying(p: boolean): void;
}
const BLOBS = 5, BARS = 36;
export function createAmbient(): Ambient {
    const el = h('div', 'ambient');
    const field = h('div', 'amb-field');
    const blobs = Array.from({ length: BLOBS }, (_, i) => { const b = h('div', 'amb-blob amb-b' + i); field.appendChild(b); return b; });
    const barsEl = h('div', 'amb-bars');
    const bars = Array.from({ length: BARS }, (_, i) => {
        const b = h('i');
        b.style.animationDuration = (0.9 + ((i * 37) % 11) / 10).toFixed(2) + 's';
        b.style.animationDelay = (-((i * 53) % 17) / 10).toFixed(2) + 's';
        barsEl.appendChild(b);
        return b;
    });
    const card = h('div', 'ambient-card');
    const cover = h('div', 'ambient-cover');
    const txt = h('div', 'ambient-txt');
    const t1 = h('div', 'ambient-title'), t2 = h('div', 'ambient-artist');
    txt.append(t1, t2);
    card.append(cover, txt);
    el.append(field, barsEl, card);
    let palette: RGB[] = [[250, 45, 72], [120, 40, 200], [30, 120, 220], [240, 160, 40], [40, 200, 160]];
    let moveT = 0;
    const paint = () => {
        blobs.forEach((b, i) => { const [r, g, bl] = palette[i % palette.length]; b.style.background = `radial-gradient(circle at 50% 50%, rgba(${r},${g},${bl},.62) 0%, rgba(${r},${g},${bl},.28) 32%, rgba(${r},${g},${bl},0) 68%)`; });
        bars.forEach((b, i) => { const [r, g, bl] = palette[i % palette.length]; b.style.background = `linear-gradient(to top, rgba(${r},${g},${bl},.55), rgba(${r},${g},${bl},0))`; });
    };
    paint();
    function relocate() {
        card.classList.add('fade');
        window.setTimeout(() => {
            card.style.left = (6 + Math.random() * 56) + '%';
            card.style.top = (8 + Math.random() * 52) + '%';
            card.classList.remove('fade');
        }, 900);
    }
    function readPalette(url: string, fallback: string) {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
            try {
                const c = document.createElement('canvas');
                c.width = c.height = 24;
                const x = c.getContext('2d')!;
                x.drawImage(img, 0, 0, 24, 24);
                const d = x.getImageData(0, 0, 24, 24).data, picks: RGB[] = [];
                for (const [px, py] of [[4, 4], [19, 4], [12, 12], [4, 19], [19, 19]]) {
                    const o = (py * 24 + px) * 4;
                    let rgb: RGB = [d[o], d[o + 1], d[o + 2]];
                    const mx = Math.max(...rgb);
                    if (mx < 70)
                        rgb = rgb.map((v) => Math.min(255, v + 80)) as RGB;
                    picks.push(rgb);
                }
                palette = picks;
                paint();
            }
            catch {
                useFallback(fallback);
            }
        };
        img.onerror = () => useFallback(fallback);
        img.src = url;
    }
    function useFallback(css: string) {
        const m = css.match(/hsl\((\d+)/);
        const hue = m ? +m[1] : 350;
        palette = [0, 40, 180, 220, 300].map((o) => hslToRgb((hue + o) % 360, 0.65, 0.5));
        paint();
    }
    return {
        el,
        start() { el.classList.add('on'); relocate(); clearInterval(moveT); moveT = window.setInterval(relocate, 20000); },
        stop() { el.classList.remove('on'); clearInterval(moveT); },
        setTrack(title, artist, art, fallback) {
            t1.textContent = title;
            t2.textContent = artist;
            cover.style.backgroundImage = art ? `url("${art}")` : '';
            if (art)
                readPalette(art, fallback);
            else
                useFallback(fallback);
        },
        setPlaying(p) { el.classList.toggle('paused', !p); },
    };
}
function hslToRgb(h: number, s: number, l: number): RGB {
    const k = (n: number) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
    const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}
