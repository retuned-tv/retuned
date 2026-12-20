import { h, stage, fmtTime } from '../core';
import { api, type Bootstrap } from '../api';
import { wxIcon } from './weather';
export function screensaver(): {
    exit(): void;
} {
    const el = h('div', 'saver');
    stage.appendChild(el);
    requestAnimationFrame(() => el.classList.add('in'));
    const timers: number[] = [];
    api.bootstrap()
        .then((b) => {
        if (b.profile.lite)
            document.body.classList.add('lite');
        return b.profile.screensaver === 'clock' ? clockSaver(el, b, timers) : posterSaver(el, timers);
    })
        .catch(() => posterSaver(el, timers));
    return { exit() { timers.forEach((t) => clearInterval(t)); el.classList.remove('in'); setTimeout(() => el.remove(), 500); } };
}
function posterSaver(el: HTMLElement, timers: number[]) {
    const wall = h('div', 'saver-wall');
    const caption = h('div', 'saver-caption');
    const clock = h('div', 'saver-clock', fmtTime(new Date()));
    el.append(wall, caption, clock);
    timers.push(window.setInterval(() => (clock.textContent = fmtTime(new Date())), 15e3));
    api.posters(48).then((ps) => {
        const cols = 7;
        for (let c = 0; c < cols; c++) {
            const col = h('div', 'saver-col' + (c % 2 ? ' down' : ''));
            col.style.animationDuration = 90 + (c % 3) * 25 + 's';
            const mine = ps.filter((_, i) => i % cols === c);
            [...mine, ...mine].forEach((p) => { const img = h('img') as HTMLImageElement; img.src = p.posterUrl; img.alt = ''; img.decoding = 'async'; col.appendChild(img); });
            wall.appendChild(col);
        }
        let i = 0;
        const cap = () => {
            const p = ps[i++ % ps.length];
            if (p) {
                caption.textContent = p.title + (p.year ? '  ·  ' + p.year : '');
                caption.classList.remove('in');
                void caption.offsetWidth;
                caption.classList.add('in');
            }
        };
        cap();
        timers.push(window.setInterval(cap, 12e3));
    }).catch(() => { caption.textContent = 'RETUNED'; });
}
function clockSaver(el: HTMLElement, b: Bootstrap, timers: number[]) {
    el.classList.add('night');
    const glow = h('div', 'nc-glow');
    const block = h('div', 'nc-block');
    const time = h('div', 'nc-time');
    const day = h('div', 'nc-day');
    const wx = h('div', 'nc-wx');
    block.append(time, day, wx);
    el.append(glow, block);
    const paint = () => {
        const d = new Date();
        time.textContent = fmtTime(d);
        day.textContent = d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
    };
    const paintWx = (w: Bootstrap['weather']) => {
        wx.innerHTML = '';
        if (!w)
            return;
        const ic = h('span', 'nc-wx-icon');
        ic.innerHTML = wxIcon(w.icon, 64);
        const t = h('span', 'nc-wx-temp', `${Math.round(w.tempC)}°`);
        const sum = w.summary ? w.summary.charAt(0).toUpperCase() + w.summary.slice(1) : '';
        const s = h('span', 'nc-wx-sum', sum + (w.highC != null && w.lowC != null ? `  ·  ${Math.round(w.highC)}° / ${Math.round(w.lowC)}°` : ''));
        wx.append(ic, t, s);
        if (w.rainSoon)
            wx.appendChild(h('span', 'nc-wx-rain', `Rain in ${w.rainSoon.startsInMin} min`));
    };
    const drift = () => {
        const x = Math.round((Math.random() - 0.5) * 760), y = Math.round((Math.random() - 0.5) * 380);
        block.style.transform = `translate(${x}px, ${y}px)`;
        glow.style.transform = `translate(${x}px, ${y}px)`;
    };
    paint();
    paintWx(b.weather);
    requestAnimationFrame(drift);
    timers.push(window.setInterval(paint, 5e3));
    timers.push(window.setInterval(drift, 60e3));
    timers.push(window.setInterval(() => { api.bootstrap().then((nb) => { paintWx(nb.weather); }).catch(() => { }); }, 2 * 60e3));
}
