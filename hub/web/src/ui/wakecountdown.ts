import { h, stage, openOverlay, closeOverlay } from '../core';
export const POWER_SVG = '<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M20.5 15.5a22 22 0 1 0 23 0" fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round"/><path d="M32 7v24" fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round"/></svg>';
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.max(0, s) % 60).padStart(2, '0')}`;
export interface WakeTick {
    title: string;
    label: string;
    p: number;
    late: boolean;
    min: boolean;
    done: boolean;
}
type Handle = {
    close(final?: string): void;
    expand(): void;
    minimise(): void;
};
let active: Handle | null = null;
export const wakeActive = () => active;
let tileHost: (() => boolean) | null = null;
export function setWakeTileHost(fn: (() => boolean) | null) { tileHost = fn; }
export function wakeCountdown(title: string, sub: string, estimateSec: number) {
    if (active)
        active.close();
    const est = Math.max(15, Math.round(estimateSec || 70));
    const el = h('div', 'wake-cd');
    const box = h('div', 'wake-cd-box');
    const ring = h('div', 'wake-cd-ring');
    const icon = h('div', 'wake-cd-icon');
    icon.innerHTML = POWER_SVG;
    ring.appendChild(icon);
    const t = h('div', 'wake-cd-title', title);
    const time = h('div', 'wake-cd-time', mmss(est));
    const s = h('div', 'wake-cd-sub', sub);
    const hint = h('div', 'wake-cd-hint', 'Back to carry on - it keeps counting');
    box.append(ring, t, time, s, hint);
    el.appendChild(box);
    stage.appendChild(el);
    const chip = h('div', 'wake-chip');
    const chipRing = h('div', 'wake-chip-ring');
    const chipIcon = h('div', 'wake-chip-icon');
    chipIcon.innerHTML = POWER_SVG;
    chipRing.appendChild(chipIcon);
    const chipCol = h('div', 'wake-chip-col');
    const chipT = h('div', 'wake-chip-title', title);
    const chipTime = h('div', 'wake-chip-time', mmss(est));
    chipCol.append(chipT, chipTime);
    chip.append(chipRing, chipCol);
    stage.appendChild(chip);
    requestAnimationFrame(() => el.classList.add('in'));
    let min = false, done = false;
    const keyEl = h('div');
    const ov = { el: keyEl, modal: true, onKey: (k: string) => { if (k === 'back' || k === 'ok')
            handle.minimise(); return true; } };
    openOverlay(ov as any);
    const t0 = Date.now();
    const emit = (label: string, p: number, late: boolean) => {
        window.dispatchEvent(new CustomEvent<WakeTick>('retuned-wake', { detail: { title, label, p, late, min, done } }));
    };
    const tick = () => {
        if (!min && !keyEl.isConnected)
            handle.minimise();
        const left = est - Math.floor((Date.now() - t0) / 1000);
        const p = Math.min(1, (Date.now() - t0) / 1000 / est);
        ring.style.setProperty('--p', String(p));
        chipRing.style.setProperty('--p', String(p));
        const label = left > 0 ? mmss(left) : 'Almost there…';
        time.textContent = label;
        time.classList.toggle('late', left <= 0);
        chipTime.textContent = label;
        chipTime.classList.toggle('late', left <= 0);
        chip.classList.toggle('in', min && !(tileHost && tileHost()));
        emit(label, p, left <= 0);
    };
    const handle: Handle = {
        minimise() {
            if (min || done)
                return;
            min = true;
            closeOverlay(ov as any);
            el.classList.add('shrink');
            el.classList.remove('in');
            tick();
        },
        expand() {
            if (!min || done)
                return;
            min = false;
            el.classList.remove('shrink');
            openOverlay(ov as any);
            requestAnimationFrame(() => el.classList.add('in'));
            tick();
        },
        close(final?: string) {
            if (done)
                return;
            done = true;
            clearInterval(iv);
            closeOverlay(ov as any);
            if (active === handle)
                active = null;
            if (final) {
                time.textContent = final;
                time.classList.remove('late');
                ring.style.setProperty('--p', '1');
                chipTime.textContent = final;
                chipTime.classList.remove('late');
                chipRing.style.setProperty('--p', '1');
            }
            emit(final || '', 1, false);
            window.setTimeout(() => {
                el.classList.remove('in');
                chip.classList.remove('in');
                window.setTimeout(() => { el.remove(); chip.remove(); }, 300);
            }, final && !min ? 900 : final ? 1500 : 0);
        },
    };
    active = handle;
    tick();
    const iv = window.setInterval(tick, 500);
    return handle;
}
