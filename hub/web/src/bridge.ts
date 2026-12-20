import type { Intents } from './api';
import { toast } from './ui/toast';
interface Native {
    launchApp(pkg: string): boolean;
    playPlex(uri: string, pkg: string, coldMs: number, warmMs: number): void;
    appBanner?(pkg: string, w: number, h: number): string;
    version?(): string;
    openUrl?(url: string, pkg: string): boolean;
    playYouTube?(csvIds: string, pkg: string, append: boolean): boolean;
    livePip?(): boolean;
    setLivePip?(on: boolean): void;
    startIntent?(spec: string): boolean;
}
const native = (window as any).RetunedNative as Native | undefined;
export const hasNative = Boolean(native);
export function launchApp(pkg: string, label: string) {
    if (native) {
        if (!native.launchApp(pkg))
            toast(label + ' is not installed');
        return;
    }
    toast('Would open ' + label + ' (needs the [re]tuned shell on the TV)');
}
export function playPlex(i: Intents, title: string) {
    if (native) {
        native.playPlex(i.play, i.package, i.launchDelayMs.cold, i.launchDelayMs.warm);
        return;
    }
    toast('Would play ' + title + ' in Plex (needs the [re]tuned shell)');
}
const banners = new Map<string, string>();
export function appBanner(pkg: string, w: number, h: number): string | null {
    if (!native?.appBanner)
        return null;
    const k = pkg + '|' + w;
    if (!banners.has(k)) {
        try {
            banners.set(k, native.appBanner(pkg, w, h) || '');
        }
        catch {
            banners.set(k, '');
        }
    }
    return banners.get(k) || null;
}
export function openCatchup(url: string | null, pkg: string, label: string): boolean {
    if (native?.openUrl) {
        const ok = native.openUrl(url || '', pkg);
        if (!ok)
            toast(label + ' is not installed');
        return ok;
    }
    toast('Would open ' + label + ' (needs the [re]tuned shell on the TV)');
    return false;
}
export const SMARTTUBE = 'org.smarttube.beta';
export function playYouTube(ids: string[], append = false): boolean {
    if (!ids.length)
        return false;
    if (native?.playYouTube) {
        const ok = native.playYouTube(ids.join(','), SMARTTUBE, append);
        if (!ok)
            toast('SmartTube is not installed');
        return ok;
    }
    if (native?.openUrl && ids.length === 1)
        return native.openUrl('https://youtu.be/' + ids[0], SMARTTUBE);
    toast(native ? 'Update [re]tuned to queue several videos' : 'Would play ' + ids.length + ' in SmartTube (needs the [re]tuned shell)');
    return false;
}
export interface LaunchSpec {
    component: string;
    action?: string;
    data?: string;
    extras?: Record<string, string>;
    clearTask?: boolean;
}
export function startIntent(spec: LaunchSpec, label: string): boolean {
    if (native?.startIntent) {
        const ok = native.startIntent(JSON.stringify(spec));
        if (!ok)
            toast(label + ' is not installed');
        return ok;
    }
    toast(native ? 'Update [re]tuned to play games' : 'Would play ' + label + ' (needs the [re]tuned shell on the TV)');
    return false;
}
export const livePipOn = (): boolean | null => (native?.livePip ? native.livePip() : null);
export const setLivePipOn = (on: boolean) => native?.setLivePip?.(on);
export function applyNativeProfile(p: {
    pipButtons?: Record<string, string>;
    ring?: boolean;
}) {
    const n = native as any;
    if (!n)
        return;
    try {
        if (p.pipButtons && n.setPipMap) {
            n.setPipMap(JSON.stringify(p.pipButtons));
            if (n.livePip && !n.livePip())
                n.setLivePip?.(true);
        }
    }
    catch { }
    try {
        if (n.setRingEnabled)
            n.setRingEnabled(Boolean(p.ring));
    }
    catch { }
}
