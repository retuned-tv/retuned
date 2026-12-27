// A way out when the hub can't be reached. The app calls __retunedOffline(true) after 2 minutes without the hub and
// (false) when it is back; OK on the start-up screen opens the same card.
import { h, idleShowing, overlayLayer } from '../core';
import { HUB } from '../api';
import { openSheet, SheetAction } from './recsheet';
import { launchApp } from '../bridge';
import { toast } from './toast';
interface Way {
    openSettings?(what: string): boolean;
    stockHome?(): boolean;
    isInstalled?(pkg: string): boolean;
    openSetup?(): void;
    findHub?(): void;
    hubOffline?(): boolean;
}
const n = () => (window as any).RetunedNative as Way | undefined;
const TAILSCALE = 'com.tailscale.ipn';
export const canLeave = () => Boolean(n()?.stockHome);
export const hasTailscale = () => Boolean(n()?.isInstalled?.(TAILSCALE));
export const openTailscale = () => launchApp(TAILSCALE, 'Tailscale');
export const openApps = () => { if (!n()?.openSettings?.('apps'))
    toast("Couldn't open the app list"); };
export const openWifi = () => { if (!n()?.openSettings?.('wifi'))
    toast("Couldn't open the network settings"); };
export const openAndroidSettings = () => { if (!n()?.openSettings?.('all'))
    launchApp('com.android.tv.settings', 'Settings'); };
export const stockHome = () => { if (!n()?.stockHome?.())
    toast("Couldn't open the normal home screen"); };
async function hubAnswers(): Promise<boolean> {
    const stop = new AbortController(), t = window.setTimeout(() => stop.abort(), 4000);
    try {
        return (await fetch(HUB + '/api/health', { cache: 'no-store', signal: stop.signal })).ok;
    }
    catch {
        return false;
    }
    finally {
        clearTimeout(t);
    }
}
let card: HTMLElement | null = null, closeCard: (() => void) | null = null, watch = 0;
const cardOpen = () => Boolean(card?.isConnected && card.classList.contains('offline-card'));
function lift() {
    if (!cardOpen()) {
        clearInterval(watch);
        overlayLayer.style.zIndex = '';
        card = closeCard = null;
        return;
    }
    overlayLayer.style.zIndex = idleShowing() ? '' : '95'; // above the start-up splash, below the screensaver
}
function shut() {
    card?.classList.remove('offline-card');
    closeCard?.();
}
async function tryAgain() {
    n()?.findHub?.();
    toast('Trying again…');
    if (await hubAnswers())
        location.reload();
    else if (!cardOpen()) {
        toast('Still no answer');
        offlineCard();
    }
}
export function offlineCard() {
    if (cardOpen())
        return;
    const acts: SheetAction[] = [{ label: 'Try again', sub: 'It also keeps trying by itself', run: () => { tryAgain(); } }];
    if (n()?.openSetup)
        acts.push({ label: 'Change hub address', run: () => n()?.openSetup?.() });
    if (hasTailscale())
        acts.push({ label: 'Open Tailscale', sub: 'Check it is switched on, then press Home', run: openTailscale });
    if (canLeave())
        acts.push({ label: 'Wi-Fi and network', run: openWifi }, { label: 'All apps', sub: 'Open, stop or remove any app on this TV', run: openApps }, { label: 'Normal home screen', sub: 'The TV’s own. Press Home to come back here', run: stockHome });
    closeCard = openSheet('Can’t connect', 'This TV can’t reach its server. Apps like Netflix may still work.', acts);
    card = overlayLayer.lastElementChild as HTMLElement;
    card.classList.add('offline-card');
    lift();
    clearInterval(watch);
    watch = window.setInterval(lift, 500);
}
let wanted = false;
(window as any).__retunedOffline = async (off: boolean) => {
    wanted = off;
    if (!off) {
        shut();
        return;
    }
    if (!(await hubAnswers()) && wanted)
        offlineCard();
};
// the page may load after the app noticed, for example when it goes back to looking for the hub
window.setTimeout(() => { if (n()?.hubOffline?.())
    (window as any).__retunedOffline(true); }, 3000);
/** Start-up screen while there is nothing to show yet: OK opens the card, and Home keeps it that way. */
export const connectingScreen = () => ({
    el: h('div'),
    onKey(k: string, info: {
        long: boolean;
    }) {
        if (k === 'ok' && !info.long)
            offlineCard();
        return true;
    },
});
