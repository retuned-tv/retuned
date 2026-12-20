import { h, openOverlay, closeOverlay, Overlay } from '../core';
import { api } from '../api';
import { playPlex, hasNative } from '../bridge';
import type { Card } from '../api';
function panel(cls: string) {
    const el = h('div', 'modal ' + cls);
    const box = h('div', 'modal-box');
    el.appendChild(box);
    return { el, box };
}
export async function switchInput(inputId: string, label: string, restore: () => void, channel?: number | null) {
    const { el, box } = panel('input-panel');
    const title = h('div', 'modal-title', 'Switching to ' + label + '…');
    const sub = h('div', 'modal-sub', 'Changing TV input');
    const spin = h('div', 'spinner');
    box.append(spin, title, sub);
    let btn: HTMLElement | null = null, done = false;
    const o: Overlay = {
        el, modal: true,
        onKey(k) {
            if (!btn)
                return true;
            if (k === 'ok' || k === 'back') {
                closeOverlay(o);
                restore();
            }
            return true;
        },
    };
    openOverlay(o);
    const fail = () => {
        if (done)
            return;
        done = true;
        spin.remove();
        title.textContent = "Couldn't switch input";
        sub.textContent = 'Use the TV remote.';
        btn = h('div', 'btn focused', 'Back to ' + (localStorage.getItem('lfx.brandName') || '[re]tuned'));
        box.appendChild(btn);
    };
    const finish = () => { if (done)
        return; done = true; setTimeout(() => { closeOverlay(o); restore(); }, 2200); };
    try {
        let r = await api.activateInput(inputId, channel);
        const deadline = Date.now() + (channel ? 40000 : 8000);
        while (r.state === 'pending' && Date.now() < deadline) {
            await new Promise((res) => setTimeout(res, 700));
            r = await api.inputRequest(r.requestId);
        }
        if (r.state === 'accepted' || r.state === 'confirmed')
            finish();
        else
            fail();
    }
    catch {
        fail();
    }
}
export function startInPlex(c: Card) {
    playPlex(c.playback.intents, c.title);
    if (!hasNative)
        return;
    const { el, box } = panel('plex-panel');
    const ep = c.episode ? `S${c.episode.season} E${c.episode.episode} · ${c.episode.title}` : (c.year ? String(c.year) : '');
    box.append(h('div', 'spinner'), h('div', 'modal-title', 'Starting in Plex…'), h('div', 'modal-sub', c.title + (ep ? ' — ' + ep : '')));
    const o: Overlay = { el, modal: true, onKey: (k) => { if (k === 'back')
            closeOverlay(o); return true; } };
    openOverlay(o);
    setTimeout(() => closeOverlay(o), (c.playback.intents.launchDelayMs.cold || 15000) + 4000);
}
