import { h, Screen, nav, fmtTime } from '../core';
import { weatherScene, type Weather } from '../api';
const P = {
    sun: '<circle cx="32" cy="32" r="11" fill="#F2B33D"/><g stroke="#F2B33D" stroke-width="4" stroke-linecap="round"><path d="M32 6v7M32 51v7M6 32h7M51 32h7M13.6 13.6l5 5M45.4 45.4l5 5M13.6 50.4l5-5M45.4 18.6l5-5"/></g>',
    moon: '<path d="M40 10a22 22 0 1 0 14 34A18 18 0 0 1 40 10z" fill="#E9E4DA"/>',
    cloud: '<path d="M20 50h26a11 11 0 0 0 1-22 15 15 0 0 0-29-3 12 12 0 0 0 2 25z" fill="#C9C3B8"/>',
    cloudDark: '<path d="M20 50h26a11 11 0 0 0 1-22 15 15 0 0 0-29-3 12 12 0 0 0 2 25z" fill="#8F8A82"/>',
    rain: '<g stroke="#5AA9FF" stroke-width="4" stroke-linecap="round"><path d="M24 55l-3 6M34 55l-3 6M44 55l-3 6"/></g>',
    snow: '<g fill="#F0F4FF"><circle cx="22" cy="58" r="3"/><circle cx="33" cy="60" r="3"/><circle cx="44" cy="58" r="3"/></g>',
    bolt: '<path d="M34 46l-8 12h7l-3 8 10-13h-7l3-7z" fill="#F2B33D"/>',
    mist: '<g stroke="#C9C3B8" stroke-width="4" stroke-linecap="round"><path d="M12 24h40M8 34h48M14 44h36"/></g>',
};
export function wxIcon(code: string | null, size = 48): string {
    const c = (code || '03d').slice(0, 2), night = (code || '').endsWith('n');
    const sky = night ? '<g transform="translate(-6 -8) scale(.8)">' + P.moon + '</g>' : '<g transform="translate(-6 -8) scale(.8)">' + P.sun + '</g>';
    let body = '';
    if (c === '01')
        body = night ? P.moon : P.sun;
    else if (c === '02')
        body = sky + P.cloud;
    else if (c === '03')
        body = P.cloud;
    else if (c === '04')
        body = '<g transform="translate(6 -6) scale(.8)">' + P.cloudDark + '</g>' + P.cloud;
    else if (c === '09')
        body = P.cloudDark + P.rain;
    else if (c === '10')
        body = sky + P.cloud + P.rain;
    else if (c === '11')
        body = P.cloudDark + P.bolt;
    else if (c === '13')
        body = P.cloud + P.snow;
    else if (c === '50')
        body = P.mist;
    else
        body = P.cloud;
    return `<svg width="${size}" height="${size}" viewBox="0 0 64 70" aria-hidden="true">${body}</svg>`;
}
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : '');
const day = (ymd: string, i: number) => i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : new Date(ymd + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'long' });
export function weatherScreen(w: Weather): Screen {
    const el = h('div', 'screen weather');
    const bg = h('video', 'wx-bg') as HTMLVideoElement;
    bg.muted = true;
    bg.loop = true;
    bg.playsInline = true;
    const scrim = h('div', 'wx-scrim');
    let blobUrl = '', current = '', alive = true;
    const loadScene = () => weatherScene().then((s) => {
        if (!alive || !s.url || s.loop === current)
            return;
        return fetch(s.url).then((r) => r.blob()).then((b) => {
            if (!alive)
                return;
            const old = blobUrl;
            blobUrl = URL.createObjectURL(b);
            current = s.loop || '';
            bg.src = blobUrl;
            bg.play().catch(() => { });
            el.classList.add('has-scene');
            if (old)
                setTimeout(() => URL.revokeObjectURL(old), 2000);
        });
    }).catch(() => { });
    loadScene();
    const sceneT = window.setInterval(loadScene, 10 * 60e3);
    const now = h('div', 'wx-now');
    const big = h('div', 'wx-big');
    big.innerHTML = wxIcon(w.icon, 220);
    const info = h('div', 'wx-info');
    info.append(h('div', 'g-eyebrow', 'WEATHER · ' + w.place.toUpperCase()), h('div', 'wx-bigtemp', w.tempC + '°'), h('div', 'wx-sum', cap(w.summary)), h('div', 'wx-facts', [`Feels like ${w.feelsLikeC}°`, `High ${w.highC ?? '–'}°  Low ${w.lowC ?? '–'}°`, `Rain ${w.rainNextPct ?? 0}%`,
        `Wind ${w.windMph ?? '–'} mph ${w.windDir || ''}${w.gustMph ? ', gusts ' + w.gustMph : ''}`, `Humidity ${w.humidity ?? '–'}%`,
        w.uvIndex != null ? `UV ${w.uvIndex}` : '',
        w.sunrise && w.sunset ? `Sunrise ${fmtTime(w.sunrise)}  ·  Sunset ${fmtTime(w.sunset)}` : ''].filter(Boolean).join('  ·  ')));
    if (w.source === 'WeatherKit') {
        const r = w.rainSoon, s = w.rainStops;
        const line = r ? `${r.heavy ? 'Heavy rain' : 'Rain'} ${r.startsInMin <= 1 ? 'starting now' : 'starting in ' + r.startsInMin + ' min'}`
            : s ? `Rain stopping in ${s.stopsInMin} min` : (w.rainNextPct ?? 0) > 0 ? 'Dry for now' : 'No rain expected for the next hour';
        info.appendChild(h('div', 'wx-nexthour' + (r || s ? ' wet' : ''), line));
    }
    (w.alerts || []).slice(0, 2).forEach((a) => info.appendChild(h('div', 'wx-alert', '⚠ ' + a.title + (a.expires ? ' · until ' + fmtTime(a.expires) : ''))));
    now.append(big, info);
    const hourly = h('div', 'wx-hourly');
    hourly.appendChild(h('div', 'd-row-title', 'Next 24 hours'));
    const hr = h('div', 'wx-hrow');
    const hrs = w.forecast.length > 8 ? w.forecast.filter((_, i) => i % 3 === 0).slice(0, 8) : w.forecast;
    hrs.forEach((f) => {
        const c = h('div', 'wx-hcell');
        const ic = h('div');
        ic.innerHTML = wxIcon(f.icon, 72);
        c.append(h('div', 'wx-htime', fmtTime(f.time)), ic, h('div', 'wx-htemp', f.tempC + '°'), h('div', 'wx-hrain', (f.rainPct ?? 0) + '% rain'));
        hr.appendChild(c);
    });
    hourly.appendChild(hr);
    const daily = h('div', 'wx-daily');
    daily.appendChild(h('div', 'd-row-title', 'Next 5 days'));
    w.daily.slice(0, 5).forEach((d, i) => {
        const r = h('div', 'wx-drow');
        const ic = h('div');
        ic.innerHTML = wxIcon(d.icon, 56);
        r.append(h('div', 'wx-dday', day(d.date, i)), ic, h('div', 'wx-dsum', cap(d.summary)), h('div', 'wx-drain', d.rainPct + '% rain'), h('div', 'wx-dtemp', `${d.highC}° / ${d.lowC}°`));
        daily.appendChild(r);
    });
    const body = h('div', 'wx-body');
    body.append(now, hourly, daily);
    el.append(bg, scrim, body, h('div', 'wx-foot', (w.source === 'WeatherKit' ? 'Apple Weather · weatherkit.apple.com/legal-attribution' : 'OpenWeatherMap')));
    const stop = () => { alive = false; clearInterval(sceneT); bg.pause(); bg.removeAttribute('src'); bg.load(); if (blobUrl)
        URL.revokeObjectURL(blobUrl); };
    return { el, onKey(k) { if (k === 'back') {
            stop();
            nav.back();
            return true;
        } return true; }, destroy: stop };
}
