import { h, openOverlay, closeOverlay, Overlay, nav } from '../core';
import type { Camera } from '../api';
import { playMse, playHls, prepVideo, Player } from './video';
import { cameraFullscreen } from '../screens/player';
let current: {
    o: Overlay;
    stop(): void;
    at: number;
} | null = null;
const PIP_MS = 30000;
export function closePip() { current?.stop(); }
export function closeStalePip() { if (current && Date.now() - current.at > PIP_MS)
    current.stop(); }
export function pipBody(cam: Camera, kind: 'doorbell' | 'person', seenOn?: string | null): {
    el: HTMLElement;
    stop(): void;
} {
    const el = h('div', 'pip' + (cam.portrait ? ' portrait' : ''));
    const video = h('video', 'pip-video') as HTMLVideoElement;
    prepVideo(video);
    if (cam.previewUrl)
        video.style.backgroundImage = `url("${cam.previewUrl}?t=${Date.now()}")`;
    const bar = h('div', 'pip-bar');
    bar.append(h('span', 'pip-dot'), h('span', 'pip-title', kind === 'doorbell' ? 'Someone at the ' + cam.name : seenOn ? 'Someone coming (' + seenOn + ') · ' + cam.name : 'Person · ' + cam.name), h('span', 'pip-hint', 'OK View · Back Dismiss'));
    el.append(video, bar);
    const player: Player | null = cam.mseUrl ? playMse(video, cam.mseUrl, { fallbackHls: cam.streamUrl }) : cam.streamUrl ? playHls(video, cam.streamUrl, { attempts: 4 }) : null;
    return { el, stop: () => player?.stop() };
}
export function showPip(cam: Camera, kind: 'doorbell' | 'person', seenOn?: string | null) {
    current?.stop();
    const body = pipBody(cam, kind, seenOn);
    const at = Date.now();
    const t = window.setInterval(() => { if (Date.now() - at > PIP_MS)
        stop(); }, 1000);
    const stop = () => { clearInterval(t); body.stop(); closeOverlay(o); if (current?.o === o)
        current = null; };
    const o: Overlay = {
        el: body.el, modal: false,
        onKey(k) {
            if (k === 'ok') {
                stop();
                nav.push(cameraFullscreen(cam));
                return true;
            }
            if (k === 'back') {
                stop();
                return true;
            }
            return false;
        },
    };
    openOverlay(o);
    requestAnimationFrame(() => body.el.classList.add('in'));
    current = { o, stop, at };
}
