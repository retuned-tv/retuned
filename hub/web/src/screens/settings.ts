import { h, Screen, nav } from '../core';
import { HUB, ROOM, setRoom } from '../api';
import { hasNative, livePipOn, setLivePipOn } from '../bridge';
import { toast } from '../ui/toast';
import { canLeave, hasTailscale, openAndroidSettings, openApps, openTailscale, stockHome } from '../ui/offline';
const ROOMS: Record<string, string> = { living: 'Living room', bedroom: 'Bedroom' };
interface Item {
    label: string;
    value: string;
    run?: () => void;
    adjust?: (d: number, fast: boolean) => void;
}
export function settingsScreen(): Screen {
    const el = h('div', 'screen settings');
    el.appendChild(h('div', 'set-title', 'Settings'));
    const list = h('div', 'set-list');
    el.appendChild(list);
    const items: Item[] = [
        { label: 'Room profile', value: ROOMS[ROOM] || ROOMS.living, run: () => { const ids = Object.keys(ROOMS); setRoom(ids[(ids.indexOf(ROOM) + 1) % ids.length]); } },
        { label: 'Hub address', value: (HUB || location.origin) + ((window as any).RetunedNative?.openSetup ? '  ·  OK to change' : ''), run: () => { const n = (window as any).RetunedNative; if (n?.openSetup) n.openSetup(); else toast('Change the hub address on the TV app'); } },
        { label: 'Shell', value: hasNative ? '[re]tuned shell (native bridge on)' : 'Browser (no native bridge)' },
        { label: 'Version', value: '[re]tuned OS web 0.1.0' },
        { label: 'Reload', value: 'Fetch everything again', run: () => location.reload() },
        { label: 'Android settings', value: 'Open the Google TV settings', run: openAndroidSettings },
    ];
    if (canLeave()) {
        items.push({ label: 'All apps', value: 'Open, stop or remove any app on this TV', run: openApps });
        if (hasTailscale())
            items.push({ label: 'Tailscale', value: 'This TV’s connection to the hub when it’s away from home', run: openTailscale });
        items.push({ label: 'Normal home screen', value: 'The TV’s own  ·  press Home to come back', run: stockHome });
    }
    const pipState = livePipOn();
    if (pipState !== null) {
        const pipItem: Item = { label: 'Live TV PiP & cameras', value: '' };
        const show = (on: boolean) => { pipItem.value = on ? 'On  ·  OK to turn off' : 'Off  ·  OK to turn on'; };
        show(pipState);
        pipItem.run = () => { const on = !livePipOn(); setLivePipOn(on); show(on); paint(); };
        items.splice(3, 0, pipItem);
    }
    let i = 0;
    const paint = () => {
        list.innerHTML = '';
        items.forEach((it, j) => {
            const r = h('div', 'set-row' + (j === i ? ' focused' : '') + (it.adjust ? ' adjust' : ''));
            r.append(h('div', 'set-label', it.label), h('div', 'set-value', it.value));
            list.appendChild(r);
        });
    };
    paint();
    return {
        el,
        onKey(k, info) {
            if (k === 'up' && i > 0) {
                i--;
                paint();
                return true;
            }
            if (k === 'down' && i < items.length - 1) {
                i++;
                paint();
                return true;
            }
            if ((k === 'left' || k === 'right') && items[i].adjust) {
                items[i].adjust!(k === 'right' ? 1 : -1, Boolean(info?.repeat));
                return true;
            }
            if (k === 'ok') {
                items[i].run?.();
                return true;
            }
            if (k === 'back') {
                nav.back();
                return true;
            }
            return true;
        },
        onShow() { paint(); },
    };
}
