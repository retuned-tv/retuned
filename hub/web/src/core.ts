export type Key = 'up' | 'down' | 'left' | 'right' | 'ok' | 'back' | 'home' | 'playpause' | 'chup' | 'chdown';
export interface KeyInfo {
    long: boolean;
    repeat: boolean;
}
export interface Screen {
    el: HTMLElement;
    onKey(k: Key, info: KeyInfo): boolean;
    onShow?(): void;
    onHide?(): void;
    destroy?(): void;
}
export interface Overlay {
    el: HTMLElement;
    onKey(k: Key, info: KeyInfo): boolean;
    modal: boolean;
}
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string | null): HTMLElementTagNameMap[K] {
    const e = document.createElement(tag);
    if (cls)
        e.className = cls;
    if (text != null)
        e.textContent = text;
    return e;
}
export const fmtTime = (d: Date | string) => new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
export const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
export const stage = document.getElementById('stage') as HTMLElement;
function fit() {
    const s = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
    stage.style.transform = `translate(-50%, -50%) scale(${s})`;
}
window.addEventListener('resize', fit);
fit();
const stack: Screen[] = [];
const overlays: Overlay[] = [];
export const nav = {
    push(s: Screen) {
        const top = stack[stack.length - 1];
        if (top) {
            top.el.classList.add('hidden');
            top.onHide?.();
        }
        stack.push(s);
        stage.appendChild(s.el);
        s.onShow?.();
    },
    back() {
        if (stack.length <= 1)
            return false;
        const s = stack.pop()!;
        s.onHide?.();
        s.destroy?.();
        s.el.remove();
        const top = stack[stack.length - 1];
        top.el.classList.remove('hidden');
        top.onShow?.();
        return true;
    },
    home() { while (stack.length > 1)
        nav.back(); closeOverlays(); stack[0]?.onKey('home', { long: false, repeat: false }); },
    toHome() { while (stack.length > 1)
        nav.back(); },
    replaceTop(s: Screen) { if (stack.length > 1) {
        const old = stack.pop()!;
        old.onHide?.();
        old.destroy?.();
        old.el.remove();
    } nav.push(s); },
    top: () => stack[stack.length - 1],
};
export const overlayLayer = h('div', 'overlay-layer');
stage.appendChild(overlayLayer);
export function openOverlay(o: Overlay) { overlays.push(o); overlayLayer.appendChild(o.el); }
export function closeOverlay(o: Overlay) { const i = overlays.indexOf(o); if (i >= 0)
    overlays.splice(i, 1); o.el.remove(); }
export const overlaysOpen = () => overlays.length > 0;
export const idleShowing = () => idleActive !== null;
export function closeOverlays() { while (overlays.length)
    closeOverlay(overlays[overlays.length - 1]); }
let idleHandler: (() => void) | null = null, idleMs = 5 * 60e3, idleT = 0, idleActive: {
    exit(): void;
} | null = null;
export function setIdle(ms: number, fn: () => {
    exit(): void;
}) { idleMs = ms; idleHandler = () => { idleActive = fn(); }; resetIdle(); }
let idleHeld = 0;
export function holdIdle(on: boolean) { idleHeld = Math.max(0, idleHeld + (on ? 1 : -1)); resetIdle(); }
function resetIdle() { clearTimeout(idleT); if (idlePaused)
    return; idleT = window.setTimeout(() => { if (!idleHeld)
    idleHandler?.();
else
    resetIdle(); }, idleMs); }
let idlePaused = false;
export function idlePause() { idlePaused = true; clearTimeout(idleT); }
export function wakeIdle() { if (idlePaused)
    return; if (idleActive) {
    idleActive.exit();
    idleActive = null;
} resetIdle(); }
export function idleResume() { idlePaused = false; if (idleActive) {
    idleActive.exit();
    idleActive = null;
} resetIdle(); }
const releaseFns = new Set<(k: Key) => void>();
export function onRelease(fn: (k: Key) => void) { releaseFns.add(fn); return () => releaseFns.delete(fn); }
const MAP: Record<string, Key> = {
    ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
    Enter: 'ok', NumpadEnter: 'ok', Select: 'ok', ' ': 'playpause', MediaPlayPause: 'playpause',
    Escape: 'back', Backspace: 'back', GoBack: 'back', BrowserBack: 'back',
    h: 'home', H: 'home', BrowserHome: 'home', PageUp: 'chup', PageDown: 'chdown', ChannelUp: 'chup', ChannelDown: 'chdown',
};
const CODES: Record<number, Key> = { 23: 'ok', 66: 'ok', 4: 'back', 166: 'chup', 167: 'chdown', 179: 'playpause' };
export function dispatch(k: Key, info: KeyInfo = { long: false, repeat: false }) {
    resetIdle();
    if (idleActive) {
        idleActive.exit();
        idleActive = null;
        return;
    }
    if (k === 'home') {
        nav.home();
        return;
    }
    for (let i = overlays.length - 1; i >= 0; i--) {
        const o = overlays[i];
        if (o.onKey(k, info))
            return;
        if (o.modal)
            return;
    }
    const top = nav.top();
    if (top && top.onKey(k, info))
        return;
    if (k === 'back')
        nav.back();
}
let okT = 0, okLong = false, okDown = false, okAt = 0;
const resetOk = () => { clearTimeout(okT); okDown = false; okLong = false; };
window.addEventListener('blur', resetOk);
document.addEventListener('visibilitychange', resetOk);
window.addEventListener('keydown', (e) => {
    const k = MAP[e.key] || CODES[e.keyCode];
    if (!k)
        return;
    e.preventDefault();
    if (k === 'ok') {
        if (okDown && (e.repeat || Date.now() - okAt < 1500))
            return;
        okDown = true;
        okLong = false;
        okAt = Date.now();
        okT = window.setTimeout(() => { okLong = true; dispatch('ok', { long: true, repeat: false }); }, 500);
        return;
    }
    dispatch(k, { long: false, repeat: e.repeat });
});
window.addEventListener('keyup', (e) => {
    const k = MAP[e.key] || CODES[e.keyCode];
    if (k && k !== 'ok') {
        releaseFns.forEach((f) => f(k));
        return;
    }
    if (k !== 'ok')
        return;
    e.preventDefault();
    clearTimeout(okT);
    if (okDown && !okLong)
        dispatch('ok', { long: false, repeat: false });
    okDown = false;
});
(window as any).__retunedKey = (k: Key) => { dispatch(k); return true; };
export const fmtMins = (m: number | null | undefined) => { if (m == null || !isFinite(m))
    return ''; m = Math.max(1, Math.round(m)); return m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`; };
