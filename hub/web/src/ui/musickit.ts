import { ROOM } from '../api';
import { HUB } from '../api';
export type MK = any;
let ready: Promise<MK> | null = null;
const json = (p: string) => fetch(HUB + p, { cache: 'no-store' }).then((r) => { if (!r.ok)
    throw new Error(p + ' ' + r.status); return r.json(); });
export function musicKit(): Promise<MK> {
    if (ready)
        return ready;
    ready = (async () => {
        if (!navigator.requestMediaKeySystemAccess)
            throw new Error('This box cannot play Apple Music (no DRM in this view)');
        const { token } = await json('/api/music/token').catch((e) => { throw new Error(/ 503$/.test(String(e?.message)) ? "Apple Music isn't set up on this hub yet - see the Apple Music add-on in the setup guide" : e.message); });
        const w = window as MK;
        if (!w.MusicKit) {
            await new Promise<void>((ok, bad) => {
                const s = document.createElement('script');
                s.src = 'https://js-cdn.music.apple.com/musickit/v3/musickit.js';
                s.onload = () => ok();
                s.onerror = () => bad(new Error("Couldn't load Apple Music"));
                document.head.appendChild(s);
            });
            if (!w.MusicKit)
                await new Promise((ok) => document.addEventListener('musickitloaded', ok, { once: true }));
        }
        const m = await w.MusicKit.configure({ developerToken: token, app: { name: 'Home Player', build: '1.0' } });
        if (!m.isAuthorized) {
            const u = await json('/api/music/user-token?room=' + encodeURIComponent(ROOM)).catch(() => null);
            if (!u || !u.token)
                throw new Error('Apple Music is not signed in - open /api/music/setup on the PC');
            m.musicUserToken = u.token;
        }
        return m;
    })();
    ready.catch(() => { ready = null; });
    return ready;
}
export function art(a: {
    url?: string;
} | undefined | null, size: number): string | null {
    return a && a.url ? a.url.replace('{w}', String(size)).replace('{h}', String(size)) : null;
}
