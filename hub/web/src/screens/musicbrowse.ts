import { h, Screen, nav } from '../core';
import type { MusicPlaylist } from '../api';
import { musicScreen, playlistArt } from './music';
const COLS = 6;
export function musicBrowseScreen(pinned: MusicPlaylist[], library: MusicPlaylist[]): Screen {
    const el = h('div', 'screen am');
    const head = h('div', 'am-head');
    head.append(h('div', 'am-brand', 'Music'), h('div', 'am-sub', 'Library'));
    const scroller = h('div', 'am-scroll');
    el.append(head, scroller);
    const sections: {
        title: string;
        items: MusicPlaylist[];
    }[] = [];
    if (pinned.length)
        sections.push({ title: 'Pinned', items: pinned });
    sections.push({ title: 'Playlists', items: [...library].sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })) });
    const grid: {
        el: HTMLElement;
        pl: MusicPlaylist;
        list: MusicPlaylist[];
    }[][] = [];
    for (const sec of sections) {
        scroller.appendChild(h('div', 'am-section', sec.title));
        for (let i = 0; i < sec.items.length; i += COLS) {
            const rowEl = h('div', 'am-row');
            const cells = sec.items.slice(i, i + COLS).map((pl) => {
                const cell = h('div', 'am-cell');
                const a = h('div', 'am-art');
                playlistArt(a, pl);
                cell.append(a, h('div', 'am-name', pl.name), h('div', 'am-kind', 'Playlist'));
                rowEl.appendChild(cell);
                return { el: cell, pl, list: sec.items };
            });
            scroller.appendChild(rowEl);
            grid.push(cells);
        }
    }
    let r = 0, c = 0;
    const paint = () => {
        el.querySelectorAll('.am-cell.focused').forEach((x) => x.classList.remove('focused'));
        const cell = grid[r] && grid[r][c];
        if (!cell)
            return;
        cell.el.classList.add('focused');
        const rowEl = cell.el.parentElement as HTMLElement;
        const top = rowEl.offsetTop - 220;
        scroller.style.transform = `translateY(${-Math.max(0, top)}px)`;
    };
    paint();
    return {
        el,
        onShow: paint,
        onKey(k) {
            if (k === 'back') {
                nav.back();
                return true;
            }
            if (k === 'left') {
                if (c > 0)
                    c--;
            }
            else if (k === 'right') {
                if (c < grid[r].length - 1)
                    c++;
            }
            else if (k === 'up' || k === 'chup') {
                if (r > 0) {
                    r--;
                    c = Math.min(c, grid[r].length - 1);
                }
            }
            else if (k === 'down' || k === 'chdown') {
                if (r < grid.length - 1) {
                    r++;
                    c = Math.min(c, grid[r].length - 1);
                }
            }
            else if (k === 'ok' || k === 'playpause') {
                const cell = grid[r][c];
                nav.push(musicScreen(cell.pl, cell.list));
                return true;
            }
            paint();
            return true;
        },
    };
}
