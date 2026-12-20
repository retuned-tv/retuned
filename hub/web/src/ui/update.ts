import { HUB, ROOM } from '../api';
import { overlaysOpen, idleShowing } from '../core';
import { openSheet } from './recsheet';
import { toast } from './toast';
interface Native {
    versionCode?(): number;
    versionName?(): string;
    inForeground?(): boolean;
    prefetchUpdate?(url: string, vc: number): void;
    updateReady?(vc: number): boolean;
    installUpdate?(vc: number): void;
}
const KEY = 'lfx.updateIgnored';
export function startUpdateCheck(atHome: () => boolean) {
    const native = (window as any).RetunedNative as Native | undefined;
    if (!native?.versionCode || !native.prefetchUpdate || !native.updateReady || !native.installUpdate)
        return;
    let offered = 0, latest = { v: 0, name: '', notes: '' };
    const free = () => atHome() && !overlaysOpen() && !idleShowing() && (!native.inForeground || native.inForeground());
    const ignored = (v: number) => { try {
        return localStorage.getItem(KEY) === String(v);
    }
    catch {
        return false;
    } };
    const poll = async () => {
        try {
            const j = await (await fetch(HUB + '/api/shell/latest?room=' + encodeURIComponent(ROOM), { cache: 'no-store' })).json();
            latest = { v: Number(j.versionCode || 0), name: String(j.versionName || j.versionCode || ''), notes: String(j.notes || '') };
        }
        catch {
            return;
        }
        const v = latest.v;
        if (v > Number(native.versionCode!()) && !ignored(v) && !native.updateReady!(v))
            native.prefetchUpdate!(HUB + '/api/shell/apk', v);
        offer();
    };
    const offer = () => {
        const v = latest.v;
        if (!v || v <= Number(native.versionCode!()) || v === offered || ignored(v) || !native.updateReady!(v) || !free())
            return;
        offered = v;
        openSheet('Update ready', '[re]tuned ' + latest.name + ' is downloaded  ·  this TV has ' + (native.versionName?.() || native.versionCode!()) + (latest.notes ? '  ·  ' + latest.notes : ''), [
            { label: 'Restart [re]tuned', sub: 'Takes a few seconds - [re]tuned comes straight back',
                run: () => { toast('Updating [re]tuned…', 'Back in a few seconds'); native.installUpdate!(v); } },
            { label: 'Later', sub: 'Not now - asks again when there’s a newer one',
                run: () => { try {
                    localStorage.setItem(KEY, String(v));
                }
                catch { } } },
        ]);
    };
    window.setTimeout(poll, 20e3);
    window.setInterval(poll, 5 * 60e3);
    window.setInterval(offer, 30e3);
}
