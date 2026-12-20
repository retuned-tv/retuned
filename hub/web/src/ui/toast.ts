import { h, overlayLayer } from '../core';
const host = h('div', 'toasts');
overlayLayer.appendChild(host);
export function toast(text: string, sub?: string, ms = 5000) {
    const t = h('div', 'toast');
    t.appendChild(h('div', 'toast-title', text));
    if (sub)
        t.appendChild(h('div', 'toast-sub', sub));
    host.appendChild(t);
    requestAnimationFrame(() => t.classList.add('in'));
    setTimeout(() => { t.classList.remove('in'); setTimeout(() => t.remove(), 400); }, ms);
    while (host.children.length > 3)
        host.firstChild?.remove();
}
