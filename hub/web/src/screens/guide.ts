import { h, Screen, nav, fmtTime, holdIdle } from '../core';
import { api, Guide, Programme, reminderId, remindersList, reminderAdd, reminderRemove, ROOM, brandPrefix } from '../api';
import { playHls, Player } from '../ui/video';
import { liveFullscreen } from './player';
import { toast } from '../ui/toast';
import { switchInput } from '../ui/panels';
import { openCatchup } from '../bridge';
import { recordMenu, recState, refreshMarks, onMarks, isBbc } from '../ui/recsheet';
import { isClassics, classicsSheet, classicsTune, playClassics, ClassicsTuner } from '../ui/classics';
const BACK_MS = 7 * 864e5;
const WIN_MIN = 180, GRID_W = 1488, PX = GRID_W / WIN_MIN, ROW_H = 72, STEP = 30 * 60e3;
const reminders = new Set<string>();
const VIS_ROWS = 8;
export function guideScreen(g: Guide, opts: {
    channelId?: string;
    autoPreview?: boolean;
} = {}): Screen {
    const el = h('div', 'screen guide');
    const chans = g.channels;
    const byCh = new Map<string, Programme[]>();
    chans.forEach((c) => byCh.set(c.id, g.programmes.filter((p) => p.channelId === c.id).sort((a, b) => Date.parse(a.start) - Date.parse(b.start))));
    const top = h('div', 'g-top');
    const info = h('div', 'g-info');
    const iTitle = h('div', 'g-title'), iMeta = h('div', 'g-meta'), iDesc = h('div', 'g-desc'), iBar = h('div', 'g-bar'), iFill = h('div', 'g-fill'), iHint = h('div', 'g-hint');
    iBar.appendChild(iFill);
    info.append(h('div', 'g-eyebrow', brandPrefix().toUpperCase() + 'VIEW'), iTitle, iMeta, iBar, iDesc, iHint);
    const pv = h('div', 'g-preview');
    const pvImg = h('img', 'g-pv-img') as HTMLImageElement;
    let pvVideo = h('video', 'g-pv-video') as HTMLVideoElement;
    pvVideo.playsInline = true;
    const pvState = h('div', 'g-pv-state');
    pv.append(pvImg, pvVideo, pvState);
    top.append(info, pv);
    const ruler = h('div', 'g-ruler');
    const grid = h('div', 'g-grid');
    const chCol = h('div', 'g-chcol');
    const lanes = h('div', 'g-lanes');
    const nowLine = h('div', 'g-now');
    lanes.appendChild(nowLine);
    grid.append(chCol, lanes);
    const dayChip = h('div', 'g-day');
    el.append(top, ruler, grid, dayChip);
    const floor30 = (t: number) => t - (t % STEP);
    let winStart = floor30(Date.now());
    let ci = Math.max(0, opts.channelId ? chans.findIndex((c) => c.id === opts.channelId) : 0);
    let focusTime = Date.now();
    let pi = 0;
    let previewKey: string | null = null, player: Player | null = null, detailT = 0;
    let dwellT = 0, preloaded = false;
    const DWELL_MS = 3000;
    let dayFocus = false, idleHeldHere = false, classicsPv = false, rowOff = 0;
    let classicsFull = false, cTuner: ClassicsTuner | null = null;
    const wantOff = () => Math.max(0, Math.min(ci, Math.max(rowOff, ci - VIS_ROWS + 1)));
    const progsOf = (i: number) => byCh.get(chans[i].id) || [];
    const keyOf = (p: Programme) => p.channelId + '|' + p.start;
    const remKey = (p: Programme) => reminderId(p.channelId, p.start);
    async function toggleReminder(p: Programme) {
        const id = remKey(p), ch = chans[ci];
        if (reminders.has(id)) {
            reminders.delete(id);
            renderGrid();
            toast('Reminder removed', p.title);
            const r = await reminderRemove(id);
            if (!r.ok)
                toast("Couldn't reach the hub", 'Reminder may still be set');
            return;
        }
        reminders.add(id);
        renderGrid();
        toast('Reminder set', p.title + ' · ' + (dayLabel(Date.parse(p.start)) === 'Today' ? '' : dayLabel(Date.parse(p.start)) + ' ') + fmtTime(p.start) + ' · ' + ch.name);
        let img = p.imageUrl || '';
        if (!img && p.pid && p.sid) {
            try {
                img = (await api.programme(p.pid, p.sid)).imageUrl || '';
            }
            catch { }
        }
        const r = await reminderAdd({ channelId: p.channelId, channelName: ch.name, logoUrl: ch.logoUrl, title: p.title, subtitle: p.subtitle || '',
            start: p.start, end: p.end, imageUrl: img, room: ROOM });
        if (!r.ok) {
            reminders.delete(id);
            renderGrid();
            toast("Couldn't set the reminder", r.error || 'Hub not reachable');
        }
    }
    const pickAt = (i: number, t: number) => {
        const ps = progsOf(i);
        let j = ps.findIndex((p) => Date.parse(p.start) <= t && Date.parse(p.end) > t);
        if (j < 0)
            j = Math.max(0, ps.findIndex((p) => Date.parse(p.start) > t));
        return j;
    };
    const cur = () => progsOf(ci)[pi] as Programme | undefined;
    const airing = (p: Programme) => { const n = Date.now(); return Date.parse(p.start) <= n && Date.parse(p.end) > n; };
    const aired = (p: Programme) => Date.parse(p.end) <= Date.now();
    const dayLabel = (t: number) => {
        const d = new Date(t), today = new Date();
        today.setHours(0, 0, 0, 0);
        const diff = Math.round((new Date(d).setHours(0, 0, 0, 0) - today.getTime()) / 864e5);
        return diff === 0 ? 'Today' : diff === -1 ? 'Yesterday' : diff === 1 ? 'Tomorrow' : d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
    };
    const catchupLine = (p: Programme) => p.catchup === undefined ? (p.pid ? 'Checking catch-up…' : 'Not on catch-up')
        : p.catchup ? 'On ' + p.catchup.label + (p.catchup.until ? ' until ' + dayLabel(Date.parse(p.catchup.until)) : '') : 'Not on catch-up';
    chans.forEach((c) => {
        const r = h('div', 'g-ch');
        const img = h('img') as HTMLImageElement;
        img.src = c.logoUrl;
        img.alt = '';
        r.append(h('span', 'g-chnum', String(c.number)), img, h('span', 'g-chname' + (c.name.length > 13 ? ' wrap' : ''), c.name.replace('/', '/\u200b')), h('span', 'g-q ' + (c.hd ? 'hd' : 'sd'), c.hd ? 'HD' : 'SD'));
        chCol.appendChild(r);
    });
    function renderGrid() {
        rowOff = wantOff();
        chCol.style.transform = `translateY(${-rowOff * ROW_H}px)`;
        ruler.innerHTML = '';
        for (let m = 0; m < WIN_MIN; m += 30) {
            const tt = winStart + m * 60e3, dd = new Date(tt);
            const t = h('div', 'g-tick', (m === 0 || (dd.getHours() === 0 && dd.getMinutes() === 0)) && dayLabel(tt) !== 'Today' ? dayLabel(tt) + ' ' + fmtTime(dd) : fmtTime(dd));
            t.style.transform = `translateX(${m * PX}px)`;
            ruler.appendChild(t);
        }
        lanes.querySelectorAll('.g-lane').forEach((n) => n.remove());
        const end = winStart + WIN_MIN * 60e3;
        chans.forEach((c, i) => {
            const lane = h('div', 'g-lane');
            lane.style.transform = `translateY(${(i - rowOff) * ROW_H}px)`;
            progsOf(i).forEach((p, j) => {
                const s = Date.parse(p.start), e = Date.parse(p.end);
                if (e <= winStart || s >= end)
                    return;
                const x = Math.max(0, (s - winStart) / 60e3) * PX, x2 = Math.min(WIN_MIN, (e - winStart) / 60e3) * PX;
                const cell = h('div', 'g-cell' + (airing(p) ? ' airing' : '') + (aired(p) ? ' past' : '') + (reminders.has(remKey(p)) ? ' remind' : '') + (recState(p) ? ' rec-' + recState(p) : ''));
                cell.style.transform = `translateX(${x}px)`;
                cell.style.width = Math.max(4, x2 - x - 6) + 'px';
                cell.dataset.i = String(i);
                cell.dataset.j = String(j);
                cell.append(h('div', 'g-cell-title', p.title), h('div', 'g-cell-time', fmtTime(p.start)));
                lane.appendChild(cell);
            });
            lanes.appendChild(lane);
        });
        placeNow();
        paintDay();
        paintFocus();
    }
    function placeNow() {
        const x = (Date.now() - winStart) / 60e3 * PX;
        nowLine.style.display = x >= 0 && x <= GRID_W ? 'block' : 'none';
        nowLine.style.transform = `translateX(${x}px)`;
    }
    const paintHintOnly = () => window.setTimeout(() => { if (!detailBusy) {
        detailBusy = true;
        paintFocus();
        detailBusy = false;
    } }, 0);
    let detailBusy = false;
    const fetched = new WeakSet<Programme>();
    function paintFocus() {
        if (wantOff() !== rowOff) {
            renderGrid();
            return;
        }
        lanes.querySelectorAll('.g-cell.focused').forEach((n) => n.classList.remove('focused'));
        lanes.querySelector(`.g-cell[data-i="${ci}"][data-j="${pi}"]`)?.classList.add('focused');
        chCol.querySelectorAll('.g-ch').forEach((n, i) => n.classList.toggle('active', i === ci));
        const p = cur();
        if (!p) {
            iTitle.textContent = 'No listings';
            iMeta.textContent = '';
            iDesc.textContent = '';
            return;
        }
        iTitle.textContent = p.title;
        iMeta.textContent = `${chans[ci].name}  ·  ${dayLabel(Date.parse(p.start)) !== 'Today' ? dayLabel(Date.parse(p.start)) + ' ' : ''}${fmtTime(p.start)} – ${fmtTime(p.end)}${p.subtitle ? '  ·  ' + p.subtitle : ''}`;
        iDesc.textContent = p.desc || '';
        const n = Date.now(), s = Date.parse(p.start), e = Date.parse(p.end);
        iBar.style.visibility = airing(p) ? 'visible' : 'hidden';
        iFill.style.transform = `scaleX(${Math.min(1, Math.max(0, (n - s) / (e - s)))})`;
        const isPrev = previewKey === keyOf(p);
        const ch = chans[ci];
        iHint.textContent = isClassics(ch)
            ? (airing(p) ? (isPrev ? 'OK  Full screen   ·   Hold OK  From the start' : 'OK  Watch live   ·   Hold OK  From the start')
                : aired(p) ? 'OK  Watch it from the beginning' : (reminders.has(remKey(p)) ? '🔔  Reminder set   ·   OK  Remove reminder' : 'OK  Remind me (pops up 2 min before)'))
            : airing(p)
                ? (ch.live ? (isPrev ? 'OK  Full screen   ·   Back  Stop preview' : 'OK  Watch live   ·   live preview in 3 s') : ch.skyInput ? 'OK  Watch on Sky (switches the TV to Sky)' : 'Not available live on this box')
                : aired(p)
                    ? (p.catchup ? (isPrev ? `OK  Watch on ${p.catchup.label}${p.catchup.exact ? '' : p.catchup.url ? ' (opens the show)' : ' (opens the app)'}   ·   Back  Close` : `OK  Details   ·   OK again  Watch on ${p.catchup.label}`) : catchupLine(p))
                    : (reminders.has(remKey(p)) ? '🔔  Reminder set   ·   OK  Remove reminder' : 'OK  Remind me (pops up on any TV that’s on, 2 min before)');
        const rs = recState(p);
        if (aired(p) && isBbc(chans[ci]))
            iHint.textContent += rs ? '   ·   ⬇ Saving to Plex' : '   ·   Hold OK  Save to Plex (iPlayer)';
        if (!aired(p) && chans[ci].live)
            iHint.textContent += rs === 'recording' ? '   ·   ● Recording   ·   Hold OK  Options' : rs ? '   ·   ● Set to record   ·   Hold OK  Options' : '   ·   Hold OK  Record';
        if (dayFocus)
            iHint.textContent = '◀ ▶  Change day   ·   ▼  Back to the guide';
        fitInfo();
        dayChip.classList.toggle('focused', dayFocus);
        const dl = dayChip.querySelector('.g-day-lbl');
        if (dl)
            dl.textContent = dayLabel(Date.parse(p.start));
        if (!previewKey) {
            pvImg.src = p.imageUrl || '';
            pvImg.style.opacity = p.imageUrl ? '1' : '0';
        }
        clearTimeout(detailT);
        if (!fetched.has(p) && (!p.desc || (aired(p) && p.catchup === undefined)) && p.pid && p.sid)
            detailT = window.setTimeout(async () => {
                fetched.add(p);
                try {
                    const d = await api.programme(p.pid!, p.sid!);
                    p.desc = d.desc;
                    p.catchup = d.catchup ?? null;
                    if (previewKey === keyOf(p) && aired(p))
                        pvState.textContent = 'Aired ' + dayLabel(Date.parse(p.start)).replace('Today', 'today') + ' ' + fmtTime(p.start) + '  ·  ' + catchupLine(p);
                    if (cur() === p)
                        paintHintOnly();
                    if (cur() === p) {
                        iDesc.textContent = d.desc;
                        fitInfo();
                    }
                    if (d.imageUrl && !previewKey && cur() === p)
                        pvImg.src = d.imageUrl;
                }
                catch { }
            }, 350);
    }
    function fitInfo() {
        for (const n of ['3', '2', '1']) {
            iDesc.style.setProperty('-webkit-line-clamp', n);
            if (info.scrollHeight <= 360)
                break;
        }
    }
    function paintDay() {
        const t = Math.max(winStart, Math.min(Date.now(), winStart + WIN_MIN * 60e3));
        const d = dayLabel(cur() ? Date.parse(cur()!.start) : t);
        dayChip.innerHTML = '';
        dayChip.append(h('span', 'g-day-arr', '◀'), h('span', 'g-day-lbl', d), h('span', 'g-day-arr', '▶'));
        dayChip.classList.toggle('focused', dayFocus);
        if (dayFocus)
            iHint.textContent = '◀ ▶  Change day   ·   ▼  Back to the guide';
    }
    function jumpDay(delta: number) {
        const p = cur(), base = p ? Date.parse(p.start) : Date.now();
        const target = new Date(base);
        target.setDate(target.getDate() + delta);
        const today0 = new Date();
        today0.setHours(0, 0, 0, 0);
        const t0 = new Date(target);
        t0.setHours(0, 0, 0, 0);
        const minT = Date.now() - BACK_MS, maxT = Date.now() + 2 * 864e5;
        let t = t0.getTime() === today0.getTime() ? Date.now() : target.getTime();
        t = Math.max(minT + 30 * 60e3, Math.min(maxT - 30 * 60e3, t));
        focusTime = t;
        pi = pickAt(ci, t);
        winStart = Math.max(floor30(minT), floor30(t) - STEP);
        renderGrid();
    }
    function ensureVisible() {
        const p = cur();
        if (!p)
            return;
        const s = Date.parse(p.start), e = Date.parse(p.end), before = winStart;
        const minStart = floor30(Date.now() - BACK_MS);
        if (s >= winStart + (WIN_MIN - 30) * 60e3)
            winStart = floor30(s) - STEP;
        else if (s < winStart && e <= winStart + STEP)
            winStart = Math.max(minStart, floor30(s));
        if (winStart !== before)
            renderGrid();
        else
            paintFocus();
    }
    function closePreview() {
        if (idleHeldHere) {
            holdIdle(false);
            idleHeldHere = false;
        }
        clearTimeout(dwellT);
        player?.stop();
        player = null;
        previewKey = null;
        preloaded = false;
        if (classicsPv) {
            cTuner?.stop();
            cTuner = null;
            classicsPv = false;
        }
        classicsFull = false;
        pv.classList.remove('full');
        pv.classList.remove('open');
        pvVideo.style.opacity = '0';
        pvState.textContent = '';
        paintFocus();
    }
    async function openPreview(p: Programme) {
        closePreview();
        holdIdle(true);
        idleHeldHere = true;
        previewKey = keyOf(p);
        pv.classList.add('open');
        pvImg.src = p.imageUrl || '';
        pvImg.style.opacity = p.imageUrl ? '1' : '0';
        paintFocus();
        if (isClassics(chans[ci])) {
            if (!airing(p)) {
                pvState.textContent = aired(p) ? 'Was on at ' + fmtTime(p.start) + '  ·  OK to watch from the beginning' : 'Starts ' + fmtTime(p.start);
                return;
            }
            pvState.textContent = 'Tuning…';
            classicsPv = true;
            const k = previewKey;
            cTuner = classicsTune(pvVideo, {
                onPlaying: () => { if (previewKey === k) {
                    pvVideo.style.opacity = '1';
                    pvState.textContent = '';
                    preloaded = true;
                } },
                onState: (m) => { if (previewKey === k) {
                    pvVideo.style.opacity = '0';
                    pvState.textContent = m;
                } },
                onFail: (why) => { if (previewKey === k) {
                    preloaded = false;
                    pvState.textContent = 'On now  ·  OK to watch';
                    console.warn('[classics] preview', why);
                } },
            });
            return;
        }
        if (aired(p)) {
            pvState.textContent = 'Aired ' + dayLabel(Date.parse(p.start)).replace('Today', 'today') + ' ' + fmtTime(p.start) + '  ·  ' + catchupLine(p);
            return;
        }
        if (!airing(p) || !chans[ci].live) {
            pvState.textContent = airing(p) ? (chans[ci].skyInput ? 'On Sky now — OK to switch the TV to Sky' : 'Not on this box’s tuner') : 'Starts ' + fmtTime(p.start);
            return;
        }
        pvState.textContent = 'Tuning…';
        const myKey = previewKey;
        try {
            const r = await api.live(p.channelId);
            if (previewKey !== myKey)
                return;
            if (r.state === 'all-tuners-busy') {
                pvState.textContent = 'All tuners busy';
                return;
            }
            if (!r.url) {
                pvState.textContent = 'No live source';
                return;
            }
            player = playHls(pvVideo, r.url, { attempts: r.retry.attempts, intervalMs: r.retry.intervalMs,
                onPlaying: () => { if (previewKey === myKey) {
                    pvVideo.style.opacity = '1';
                    pvState.textContent = '';
                    preloaded = true;
                } },
                onFail: () => { if (previewKey === myKey)
                    pvState.textContent = "Couldn't tune"; } });
        }
        catch {
            pvState.textContent = 'Live TV unavailable';
        }
    }
    function armDwell() {
        clearTimeout(dwellT);
        const p = cur();
        if (previewKey && (!p || previewKey !== keyOf(p)))
            closePreview();
        if (!p || previewKey === keyOf(p) || !airing(p) || !(chans[ci].live || isClassics(chans[ci])))
            return;
        dwellT = window.setTimeout(() => { if (cur() === p && !previewKey)
            openPreview(p); }, DWELL_MS);
    }
    function goFull(p: Programme) {
        const cid = p.channelId;
        clearTimeout(dwellT);
        if (previewKey === keyOf(p) && preloaded && player) {
            const handoff = { video: pvVideo, player };
            player = null;
            previewKey = null;
            preloaded = false;
            if (idleHeldHere) {
                holdIdle(false);
                idleHeldHere = false;
            }
            pvVideo = h('video', 'g-pv-video') as HTMLVideoElement;
            pvVideo.playsInline = true;
            pv.replaceChild(pvVideo, handoff.video);
            pv.classList.remove('open');
            pvState.textContent = '';
            nav.push(liveFullscreen(chans, cid, g.programmes, handoff));
        }
        else {
            closePreview();
            nav.push(liveFullscreen(chans, cid, g.programmes));
        }
    }
    pi = pickAt(ci, focusTime);
    renderGrid();
    remindersList().then((rs) => { reminders.clear(); rs.forEach((r) => reminders.add(r.id)); renderGrid(); });
    void refreshMarks();
    const offMarks = onMarks(() => renderGrid());
    if (!opts.autoPreview)
        armDwell();
    const tick = window.setInterval(() => { placeNow(); paintFocus(); }, 30e3);
    if (opts.autoPreview && cur())
        openPreview(cur()!);
    return {
        el,
        onKey(k, info) {
            if (classicsFull) {
                if (k === 'back') {
                    classicsFull = false;
                    pv.classList.remove('full');
                    cTuner?.heartbeat(false);
                    paintFocus();
                }
                return true;
            }
            if (dayFocus) {
                if (k === 'left') {
                    jumpDay(-1);
                    armDwell();
                    return true;
                }
                if (k === 'right') {
                    jumpDay(1);
                    armDwell();
                    return true;
                }
                if (k === 'down' || k === 'ok') {
                    dayFocus = false;
                    paintDay();
                    paintFocus();
                    armDwell();
                    return true;
                }
                if (k === 'back') {
                    dayFocus = false;
                    paintDay();
                    paintFocus();
                    return true;
                }
                return true;
            }
            if (k === 'up' && ci === 0) {
                dayFocus = true;
                paintDay();
                return true;
            }
            const ps = progsOf(ci);
            if (k === 'right' && pi < ps.length - 1) {
                pi++;
                focusTime = Math.max(Date.parse(ps[pi].start), winStart) + 1;
                ensureVisible();
                armDwell();
                return true;
            }
            if (k === 'left' && pi > 0) {
                pi--;
                focusTime = Math.max(Date.parse(ps[pi].start), winStart) + 1;
                ensureVisible();
                armDwell();
                return true;
            }
            if ((k === 'up' || k === 'chup') && ci > 0) {
                ci--;
                pi = pickAt(ci, focusTime);
                ensureVisible();
                armDwell();
                return true;
            }
            if ((k === 'down' || k === 'chdown') && ci < chans.length - 1) {
                ci++;
                pi = pickAt(ci, focusTime);
                ensureVisible();
                armDwell();
                return true;
            }
            if (k === 'ok' && isClassics(chans[ci])) {
                const p = cur();
                if (!p)
                    return true;
                if (!airing(p) && !aired(p) && !p.classics?.filler) {
                    toggleReminder(p);
                    return true;
                }
                if (airing(p) && !info.long) {
                    if (previewKey === keyOf(p) && preloaded && cTuner) {
                        classicsFull = true;
                        pv.classList.add('full');
                        cTuner.heartbeat(true);
                        return true;
                    }
                    closePreview();
                    playClassics('live');
                    return true;
                }
                closePreview();
                classicsSheet(p, chans[ci]);
                return true;
            }
            if (k === 'ok' && info.long) {
                const p = cur();
                if (p)
                    recordMenu(p, chans[ci], () => paintFocus());
                return true;
            }
            if (k === 'ok') {
                const p = cur();
                if (!p)
                    return true;
                if (airing(p) && !chans[ci].live && chans[ci].skyInput) {
                    switchInput(chans[ci].skyInput!, chans[ci].skyNumber ? chans[ci].name + ' on Sky' : 'Sky', () => paintFocus(), chans[ci].skyNumber);
                    return true;
                }
                if (airing(p) && chans[ci].live) {
                    goFull(p);
                    return true;
                }
                if (!airing(p) && !aired(p)) {
                    toggleReminder(p);
                    return true;
                }
                if (previewKey === keyOf(p)) {
                    if (airing(p) && chans[ci].skyInput)
                        switchInput(chans[ci].skyInput!, chans[ci].skyNumber ? chans[ci].name + ' on Sky' : 'Sky', () => paintFocus(), chans[ci].skyNumber);
                    else if (aired(p)) {
                        if (p.catchup) {
                            openCatchup(p.catchup.url, p.catchup.package, p.catchup.label);
                            if (!p.catchup.exact)
                                toast(p.catchup.label, p.catchup.url ? 'Opened the ' + p.title + ' page - pick the episode' : p.catchup.label + " doesn't give an episode link - search for " + p.title);
                        }
                        else
                            toast('Not on catch-up', p.title);
                    }
                }
                else
                    openPreview(p);
                return true;
            }
            if (k === 'back') {
                if (previewKey) {
                    closePreview();
                    return true;
                }
                nav.back();
                return true;
            }
            return k === 'up' || k === 'down' || k === 'left' || k === 'right';
        },
        onHide() { closePreview(); },
        onShow() { armDwell(); },
        destroy() { clearInterval(tick); closePreview(); offMarks(); },
    };
}
