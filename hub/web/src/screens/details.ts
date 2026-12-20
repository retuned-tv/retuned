import { h, Screen, nav, fmtMins } from '../core';
import { api, Card, Item, sized, px } from '../api';
import { startInPlex } from '../ui/panels';
import { titleSlot } from './hero';
type RowId = 'actions' | 'seasons' | 'episodes' | 'more';
interface Season {
    ratingKey: string;
    title: string;
    index: number | null;
    leafCount: number;
    viewedLeafCount: number;
}
export function detailsScreen(c: Card): Screen {
    const el = h('div', 'screen details');
    const bg = h('div', 'd-bg');
    const scrim = h('div', 'scrim bright');
    const body = h('div', 'd-body');
    const lower = h('div', 'd-lower');
    el.append(bg, scrim, body, lower);
    const setBg = (u: string | null) => { if (u)
        bg.style.backgroundImage = `url("${sized(u, px(1420), px(1080))}")`; };
    setBg(c.backdropUrl);
    let item: Item | Card = c;
    let actions: {
        label: string;
        run: () => void;
    }[] = [];
    let seasons: Season[] = [], episodes: Card[] = [], more: Card[] = [], seasonKey: string | null = null;
    const idx: Record<RowId, number> = { actions: 0, seasons: 0, episodes: 0, more: 0 };
    let row: RowId = 'actions';
    const rowsAvail = (): RowId[] => (['actions', 'seasons', 'episodes', 'more'] as RowId[]).filter((r) => r === 'actions' ? actions.length > 0 : r === 'seasons' ? seasons.length > 1 : r === 'episodes' ? episodes.length > 0 : more.length > 0);
    const epLabel = (e: Card) => e.episode ? `S${e.episode.season} E${e.episode.episode}` : '';
    function renderTop() {
        body.innerHTML = '';
        body.appendChild(titleSlot(item.title, item.clearLogoUrl));
        const sub = item.type === 'season' ? item.seasonTitle || '' : item.episode ? `${epLabel(item)} · ${item.episode.title}` : '';
        if (sub)
            body.appendChild(h('div', 'd-ep', sub));
        const meta = [item.year, item.contentRating, (item.genres || []).slice(0, 2).join(', '), item.type === 'movie' && item.durationMs ? fmtMins(item.durationMs / 60000) : null].filter(Boolean).join('   ·   ');
        if (meta)
            body.appendChild(h('div', 'd-meta', meta));
        body.appendChild(h('div', 'd-summary', item.summary || ''));
        const full = item as Item;
        if (full.cast?.length)
            body.appendChild(h('div', 'd-cast', 'Starring ' + full.cast.slice(0, 4).join(', ')));
        const btns = h('div', 'd-actions');
        actions.forEach((a) => btns.appendChild(h('div', 'btn', a.label)));
        body.appendChild(btns);
    }
    function buildActions() {
        const full = item as Item;
        actions = [];
        if (item.type === 'movie' || item.type === 'episode') {
            actions.push({ label: (item.viewOffsetMs > 0 ? `▶  Resume · ${fmtMins(item.remainingMin)} remaining` : '▶  Play'), run: () => startInPlex(item) });
        }
        else {
            const next = full.nextEpisode || episodes.find((e) => !e.watched) || episodes[0];
            if (next)
                actions.push({ label: (next.viewOffsetMs > 0 ? `▶  Resume ${epLabel(next)} · ${fmtMins(next.remainingMin)} remaining` : `▶  Play ${epLabel(next)}`), run: () => startInPlex(next) });
        }
    }
    function renderLower() {
        lower.innerHTML = '';
        if (seasons.length > 1) {
            const sr = h('div', 'd-row d-seasons');
            seasons.forEach((s) => {
                const pill = h('div', 'pill' + (s.ratingKey === seasonKey ? ' current' : ''), s.title);
                if (s.leafCount && s.viewedLeafCount >= s.leafCount)
                    pill.appendChild(h('span', 'pill-done', ' ✓'));
                sr.appendChild(pill);
            });
            lower.appendChild(sr);
        }
        if (episodes.length) {
            const er = h('div', 'd-row d-episodes');
            er.appendChild(h('div', 'd-row-title', 'Episodes'));
            const track = h('div', 'd-track');
            episodes.forEach((e) => {
                const card = h('div', 'card ep' + (e.watched ? ' watched' : ''));
                const art = sized(e.stillUrl, px(480), px(270));
                if (art)
                    card.style.backgroundImage = `url("${art}")`;
                card.append(h('div', 'card-shade'), h('div', 'ep-num', epLabel(e) + (e.watched ? '  ✓' : '')), h('div', 'ep-title', e.episode?.title || e.title));
                if (e.progress > 0 && e.viewOffsetMs > 0) {
                    const bar = h('div', 'card-bar');
                    const f = h('div', 'card-fill');
                    f.style.transform = `scaleX(${e.progress})`;
                    bar.appendChild(f);
                    card.appendChild(bar);
                }
                track.appendChild(card);
            });
            er.appendChild(track);
            lower.appendChild(er);
        }
        if (more.length) {
            const mr = h('div', 'd-row d-more');
            mr.appendChild(h('div', 'd-row-title', 'More like this'));
            const track = h('div', 'd-track');
            more.forEach((m) => {
                const card = h('div', 'card ep');
                const art = sized(m.backdropUrl, px(480), px(270));
                if (art)
                    card.style.backgroundImage = `url("${art}")`;
                card.append(h('div', 'card-shade'), h('div', 'ep-title big', m.title));
                track.appendChild(card);
            });
            mr.appendChild(track);
            lower.appendChild(mr);
        }
    }
    function paint() {
        const avail = rowsAvail();
        if (!avail.includes(row))
            row = avail[0] || 'actions';
        body.querySelectorAll('.d-actions .btn').forEach((b, i) => b.classList.toggle('focused', row === 'actions' && i === idx.actions));
        lower.querySelectorAll('.d-seasons .pill').forEach((b, i) => b.classList.toggle('focused', row === 'seasons' && i === idx.seasons));
        const tracks: [
            RowId,
            string
        ][] = [['episodes', '.d-episodes'], ['more', '.d-more']];
        for (const [r, sel] of tracks) {
            const t = lower.querySelector(sel + ' .d-track') as HTMLElement | null;
            if (!t)
                continue;
            Array.from(t.children).forEach((b, i) => b.classList.toggle('focused', row === r && i === idx[r]));
            t.style.transform = `translateX(${-Math.max(0, idx[r] - 3) * 344}px)`;
        }
        const order: RowId[] = avail.filter((r) => r !== 'actions');
        const pos = order.indexOf(row);
        lower.style.transform = `translateY(${-Math.max(0, pos - 1) * 270}px)`;
    }
    function render() { buildActions(); renderTop(); renderLower(); paint(); }
    async function loadSeason(key: string) {
        try {
            const s = await api.item(key);
            seasonKey = key;
            episodes = s.episodes || [];
            idx.episodes = Math.max(0, episodes.findIndex((e) => !e.watched));
            render();
        }
        catch { }
    }
    render();
    const rk = c.type === 'episode' && c.episode?.showRatingKey ? c.episode.showRatingKey : c.ratingKey;
    api.item(rk).then((it) => {
        item = it;
        setBg(it.backdropUrl);
        seasons = (it.seasons || []) as Season[];
        seasonKey = it.seasonKey || null;
        episodes = it.episodes || [];
        more = it.moreLikeThis || [];
        idx.seasons = Math.max(0, seasons.findIndex((s) => s.ratingKey === seasonKey));
        const ne = it.nextEpisode;
        idx.episodes = Math.max(0, ne ? episodes.findIndex((e) => e.ratingKey === ne.ratingKey) : episodes.findIndex((e) => !e.watched));
        render();
        if (c.type === 'episode' && c.episode?.season != null) {
            const s = seasons.find((x) => x.index === c.episode!.season);
            if (s && s.ratingKey !== seasonKey) {
                idx.seasons = seasons.indexOf(s);
                loadSeason(s.ratingKey).then(() => { const i = episodes.findIndex((e) => e.ratingKey === c.ratingKey); if (i >= 0) {
                    idx.episodes = i;
                    paint();
                } });
            }
            else {
                const i = episodes.findIndex((e) => e.ratingKey === c.ratingKey);
                if (i >= 0) {
                    idx.episodes = i;
                    paint();
                }
            }
        }
    }).catch(() => { });
    return {
        el,
        onKey(k) {
            if (k === 'back') {
                nav.back();
                return true;
            }
            const avail = rowsAvail(), ri = avail.indexOf(row);
            if (k === 'up' && ri > 0) {
                row = avail[ri - 1];
                paint();
                return true;
            }
            if (k === 'down' && ri < avail.length - 1) {
                row = avail[ri + 1];
                paint();
                return true;
            }
            const len = row === 'actions' ? actions.length : row === 'seasons' ? seasons.length : row === 'episodes' ? episodes.length : more.length;
            if (k === 'left' && idx[row] > 0) {
                idx[row]--;
                paint();
                return true;
            }
            if (k === 'right' && idx[row] < len - 1) {
                idx[row]++;
                paint();
                return true;
            }
            if (k === 'ok') {
                if (row === 'actions')
                    actions[idx.actions]?.run();
                else if (row === 'seasons') {
                    const s = seasons[idx.seasons];
                    if (s && s.ratingKey !== seasonKey)
                        loadSeason(s.ratingKey);
                }
                else if (row === 'episodes') {
                    const e = episodes[idx.episodes];
                    if (e)
                        startInPlex(e);
                }
                else if (row === 'more') {
                    const m = more[idx.more];
                    if (m)
                        nav.push(detailsScreen(m));
                }
                return true;
            }
            return true;
        },
    };
}
