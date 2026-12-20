import { h, stage } from '../core';
export interface LaunchSplash {
    status(text: string): void;
    fail(text: string): void;
    close(): void;
}
export function launchSplash(title: string, coverUrl: string, backdropUrl: string, via: string): LaunchSplash {
    const el = h('div', 'lx-splash');
    const bg = h('div', 'lx-bg');
    if (backdropUrl)
        bg.style.backgroundImage = `url("${backdropUrl}")`;
    const box = h('div', 'lx-box');
    const cover = h('img', 'lx-cover') as HTMLImageElement;
    cover.alt = '';
    cover.src = coverUrl;
    cover.onerror = () => { cover.style.visibility = 'hidden'; };
    const col = h('div', 'lx-col');
    const kicker = h('div', 'lx-kicker', 'Starting');
    const name = h('div', 'lx-title', title);
    const line = h('div', 'lx-line');
    const spin = h('div', 'lx-spin');
    const txt = h('span', 'lx-status', via);
    line.append(spin, txt);
    col.append(kicker, name, line);
    box.append(cover, col);
    el.append(bg, box);
    stage.appendChild(el);
    requestAnimationFrame(() => el.classList.add('in'));
    let done = false;
    const close = () => {
        if (done)
            return;
        done = true;
        document.removeEventListener('visibilitychange', onVis);
        clearTimeout(guard);
        el.classList.remove('in');
        window.setTimeout(() => el.remove(), 260);
    };
    const onVis = () => { if (document.visibilityState === 'visible')
        close(); };
    document.addEventListener('visibilitychange', onVis);
    const guard = window.setTimeout(close, 30000);
    return {
        status(text: string) { if (!done)
            txt.textContent = text; },
        fail(text: string) {
            if (done)
                return;
            el.classList.add('err');
            kicker.textContent = 'Couldn’t start';
            txt.textContent = text;
            window.setTimeout(close, 3500);
        },
        close,
    };
}
