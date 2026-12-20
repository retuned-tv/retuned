import { h, overlayLayer } from '../core';
import { api, type AmazonLive, type AmazonParcel } from '../api';
const mapKit = async (): Promise<any> => { throw new Error('no map provider'); };
const POP_MS = 25000;
const card = h('div', 'amz');
const mapEl = h('div', 'amz-map');
const title = h('div', 'amz-title');
const sub = h('div', 'amz-sub');
const text = h('div', 'amz-text');
text.append(title, sub);
card.append(mapEl, text);
overlayLayer.appendChild(card);
let mk: any = null, map: any = null, van: any = null, home: any = null;
let hideTimer = 0;
const shown = new Map<string, string>();
const line = (p: AmazonParcel) => (p.nextStop ? "You're the next stop" : p.stops === 1 ? '1 stop away' : p.stops + ' stops away');
const pin = (glyph: string, cls: string) => () => h('div', 'amz-pin ' + cls, glyph);
async function drawMap(p: AmazonParcel, homeLL: AmazonLive['home']) {
    if (p.lat == null || p.lon == null) {
        mapEl.classList.add('none');
        return;
    }
    mapEl.classList.remove('none');
    try {
        mk = mk || await mapKit();
    }
    catch {
        mapEl.classList.add('none');
        return;
    }
    if (!map) {
        map = new mk.Map(mapEl, {
            colorScheme: mk.Map.ColorSchemes.Dark, showsCompass: mk.FeatureVisibility.Hidden, showsZoomControl: false,
            showsMapTypeControl: false, showsScale: mk.FeatureVisibility.Hidden, isRotationEnabled: false, isScrollEnabled: false, isZoomEnabled: false,
        });
    }
    const vc = new mk.Coordinate(p.lat, p.lon);
    if (!van) {
        van = new mk.Annotation(vc, pin('🚚', 'van'));
        map.addAnnotation(van);
    }
    else
        van.coordinate = vc;
    if (homeLL) {
        const hc = new mk.Coordinate(homeLL.lat, homeLL.lon);
        if (!home) {
            home = new mk.Annotation(hc, pin('🏠', 'home'));
            map.addAnnotation(home);
        }
        const pad = new mk.Padding(40, 40, 40, 40);
        map.showItems([van, home], { animate: true, padding: pad });
    }
    else
        map.setCenterAnimated(vc, true);
}
function show(p: AmazonParcel, live: AmazonLive) {
    title.textContent = 'Amazon · ' + line(p);
    sub.textContent = p.title;
    void drawMap(p, live.home);
    card.classList.add('in');
    clearTimeout(hideTimer);
    hideTimer = window.setTimeout(() => card.classList.remove('in'), POP_MS);
}
export function amazonUpdate(live: AmazonLive) {
    const active = (live.parcels || []).filter((p) => p.nextStop || (p.stops != null && p.stops <= 10));
    if (!active.length) {
        card.classList.remove('in');
        shown.clear();
        return;
    }
    const p = active.sort((a, b) => (a.nextStop ? 0 : a.stops ?? 99) - (b.nextStop ? 0 : b.stops ?? 99))[0];
    const key = p.nextStop ? 'next' : String(p.stops);
    if (shown.get(p.code) !== key) {
        shown.set(p.code, key);
        show(p, live);
    }
    else if (card.classList.contains('in'))
        void drawMap(p, live.home);
}
export function amazonInit() { api.amazon().then(amazonUpdate).catch(() => { }); }
