import qrcode from 'qrcode-generator';
import { h, Screen, nav } from '../core';
import { HUB, ROOM } from '../api';
import { toast } from '../ui/toast';
function qrSvg(text: string): string {
    const q = qrcode(0, 'M');
    q.addData(text);
    q.make();
    return q.createSvgTag({ cellSize: 8, margin: 2, scalable: true });
}
const hubFetch = (p: string, o?: RequestInit) => fetch((HUB || '') + p + (p.includes('?') ? '&' : '?') + 'room=' + encodeURIComponent(ROOM), o);
export function musicSigninScreen(onDone?: () => void): Screen {
    const el = h('div', 'screen settings yt-signin');
    el.appendChild(h('div', 'set-title', 'Sign in to Apple Music'));
    const body = h('div', 'yt-signin-body');
    el.appendChild(body);
    let timer = 0, gone = false;
    const msg = (t: string) => { body.innerHTML = ''; body.append(h('div', 'yt-hint', t)); };
    const poll = async () => {
        if (gone)
            return;
        try {
            const s = await (await hubFetch('/api/music/status')).json();
            if (s.signedIn) {
                toast('Apple Music', 'Signed in - your music is on Home now');
                onDone?.();
                nav.back();
                return;
            }
        }
        catch { }
        timer = window.setTimeout(poll, 4000);
    };
    (async () => {
        msg('Getting a sign-in link…');
        try {
            const r = await hubFetch('/api/music/link', { method: 'POST' });
            const j = await r.json();
            if (!r.ok || !j.url) {
                msg(j.error || "Couldn't make a sign-in link");
                return;
            }
            body.innerHTML = '';
            const qr = h('div', 'yt-qr');
            qr.innerHTML = qrSvg(j.url);
            const txt = h('div', 'yt-signin-text');
            txt.append(h('div', 'yt-code-label', 'Scan with your phone camera'), h('div', 'yt-hint', 'Then tap Sign in with Apple Music and use your Apple ID. Works on any Wi-Fi or mobile data.'), h('div', 'yt-hint', 'The link works once and runs out in 7 days. This screen updates by itself.'));
            body.append(qr, txt);
            poll();
        }
        catch {
            msg("Couldn't reach the hub - Back and try again");
        }
    })();
    return {
        el,
        onKey(k) { if (k === 'back') {
            nav.back();
            return true;
        } return true; },
        destroy() { gone = true; clearTimeout(timer); },
    };
}
