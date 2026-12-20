import { HUB, viaProxy } from '../api';
export interface PodPalette {
    base: string;
    glow: string;
    second: string;
    accent: string;
}
export const NEUTRAL: PodPalette = { base: '#15161b', glow: '#23242c', second: '#1b1c22', accent: '#e8e8ee' };
export const podArt = (u: string | null | undefined) => u ? viaProxy((HUB || location.origin) + '/api/podcasts/art?u=' + encodeURIComponent(u)) : '';
type RGB = [
    number,
    number,
    number
];
function rgbToHsl([r, g, b]: RGB): [
    number,
    number,
    number
] {
    r /= 255;
    g /= 255;
    b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
    if (mx === mn)
        return [0, 0, l];
    const d = mx - mn, s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h * 60, s, l];
}
const hsl = (h: number, s: number, l: number) => `hsl(${h.toFixed(0)} ${(s * 100).toFixed(0)}% ${(l * 100).toFixed(0)}%)`;
const satOf = (c: RGB) => { const mx = Math.max(...c), mn = Math.min(...c); return mx ? (mx - mn) / mx : 0; };
const cache = new Map<string, Promise<PodPalette>>();
export function podPalette(artUrl: string | null | undefined): Promise<PodPalette> {
    if (!artUrl)
        return Promise.resolve(NEUTRAL);
    const hit = cache.get(artUrl);
    if (hit)
        return hit;
    const job = new Promise<PodPalette>((done) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
            try {
                const c = document.createElement('canvas');
                c.width = c.height = 40;
                const x = c.getContext('2d', { willReadFrequently: true })!;
                x.drawImage(img, 0, 0, 40, 40);
                const px = x.getImageData(0, 0, 40, 40).data;
                const buckets = new Map<number, {
                    r: number;
                    g: number;
                    b: number;
                    n: number;
                }>();
                for (let i = 0; i + 3 < px.length; i += 4) {
                    if (px[i + 3] < 128)
                        continue;
                    const k = ((px[i] >> 5) << 6) | ((px[i + 1] >> 5) << 3) | (px[i + 2] >> 5);
                    const bk = buckets.get(k) || { r: 0, g: 0, b: 0, n: 0 };
                    bk.r += px[i];
                    bk.g += px[i + 1];
                    bk.b += px[i + 2];
                    bk.n++;
                    buckets.set(k, bk);
                }
                const list = [...buckets.values()].map((b) => ({ c: [b.r / b.n, b.g / b.n, b.b / b.n] as RGB, n: b.n }));
                if (!list.length)
                    return done(NEUTRAL);
                list.sort((a, b) => b.n * (0.35 + satOf(b.c)) - a.n * (0.35 + satOf(a.c)));
                const dist = (a: RGB, b: RGB) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
                const picks: RGB[] = [list[0].c];
                for (const b of list.slice(1)) {
                    if (picks.length === 3)
                        break;
                    if (picks.every((p) => dist(p, b.c) > 70))
                        picks.push(b.c);
                }
                while (picks.length < 3)
                    picks.push(picks[0].map((v) => v * (1 - 0.35 * picks.length)) as RGB);
                const tone = (c: RGB, minL: number, maxL: number, maxS: number) => {
                    const [h, s, l] = rgbToHsl(c);
                    return hsl(h, Math.min(s * 0.75, maxS), Math.min(maxL, Math.max(minL, l)));
                };
                const colourful = list.slice(0, 12).reduce((a, b) => (satOf(b.c) > satOf(a.c) ? b : a)).c;
                const [ah, as] = rgbToHsl(colourful);
                done({
                    base: tone(picks[0], 0.10, 0.20, 0.55), glow: tone(picks[0], 0.24, 0.36, 0.65), second: tone(picks[1], 0.18, 0.30, 0.60),
                    accent: as < 0.15 ? '#e8e8ee' : hsl(ah, Math.min(0.8, Math.max(0.35, as)), 0.72),
                });
            }
            catch {
                done(NEUTRAL);
            }
        };
        img.onerror = () => done(NEUTRAL);
        img.src = podArt(artUrl);
    });
    cache.set(artUrl, job);
    if (cache.size > 40)
        cache.delete(cache.keys().next().value as string);
    return job;
}
export function applyPalette(el: HTMLElement, p: PodPalette) {
    el.style.setProperty('--pod-base', p.base);
    el.style.setProperty('--pod-glow', p.glow);
    el.style.setProperty('--pod-second', p.second);
    el.style.setProperty('--pod-accent', p.accent);
}
