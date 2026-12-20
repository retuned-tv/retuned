import { h, Screen, nav } from '../core';
import { toast } from '../ui/toast';
type RingNative = {
    ringStatus?(): string;
    ringLogin?(e: string, p: string, c: string): string;
    ringSignOut?(): void;
    ringSnapshot?(id: string): string;
    ringPip?(id: string): void;
};
const N = () => (window as any).RetunedNative as RingNative | undefined;
export const ringAvailable = () => Boolean(N()?.ringStatus);
const parse = (s: string | undefined) => { try {
    return JSON.parse(s || '{}');
}
catch {
    return {};
} };
export function ringScreen(): Screen {
    const el = h('div', 'screen ring-screen');
    const head = h('div', 'ring-head');
    head.append(h('div', 'ring-eyebrow', 'RING DOORBELL'), h('div', 'ring-title', 'Ring'), h('div', 'ring-sub', 'Signs in on this TV only - your Ring account, pictures and sign-in never leave this box.'));
    const body = h('div', 'ring-body');
    el.append(head, body);
    let items: HTMLElement[] = [], idx = 0;
    const focus = () => { items.forEach((x, i) => x.classList.toggle('focused', i === idx)); const f = items[idx]; if (f && f.tagName === 'INPUT')
        (f as HTMLInputElement).focus();
    else
        (document.activeElement as HTMLElement | null)?.blur?.(); };
    const btn = (label: string, run: () => void, cls = 'ring-btn') => { const b = h('div', cls, label); (b as any).run = run; return b; };
    function signInForm(prompt?: string, keep?: {
        email: string;
        pass: string;
    }) {
        body.innerHTML = '';
        const email = h('input', 'ring-input') as HTMLInputElement;
        email.type = 'email';
        email.placeholder = 'Ring email address';
        email.value = keep?.email || '';
        const pass = h('input', 'ring-input') as HTMLInputElement;
        pass.type = 'password';
        pass.placeholder = 'Ring password';
        pass.value = keep?.pass || '';
        const code = h('input', 'ring-input') as HTMLInputElement;
        code.type = 'tel';
        code.placeholder = '6-digit code';
        code.inputMode = 'numeric';
        const msg = h('div', 'ring-msg', prompt || 'Sign in with the Ring account your doorbell is on.');
        const go = btn(keep ? 'Confirm code' : 'Sign in', () => {
            msg.textContent = 'Signing in…';
            setTimeout(() => {
                const r = parse(N()?.ringLogin?.(email.value.trim(), pass.value, keep ? code.value.trim() : ''));
                if (r.ok) {
                    toast('Ring signed in', 'Your doorbell pops up here when someone presses it');
                    show();
                    return;
                }
                if (r.needCode) {
                    signInForm(r.prompt, { email: email.value.trim(), pass: pass.value });
                    return;
                }
                msg.textContent = r.error || "Couldn't sign in";
            }, 50);
        });
        body.append(msg, ...(keep ? [code] : [email, pass]), go);
        items = keep ? [code, go] : [email, pass, go];
        idx = 0;
        focus();
    }
    function show() {
        body.innerHTML = '';
        if (!ringAvailable()) {
            body.append(h('div', 'ring-msg', 'Update the app to use Ring'));
            items = [];
            return;
        }
        const st = parse(N()!.ringStatus!());
        if (!st.signedIn) {
            signInForm(st.error ? 'Ring signed you out - sign in again' : undefined);
            return;
        }
        const devs: {
            id: string;
            name: string;
            doorbell: boolean;
        }[] = st.devices || [];
        items = [];
        const grid = h('div', 'ring-grid');
        for (const d of devs) {
            const card = btn('', () => N()?.ringPip?.(d.id), 'ring-card');
            const img = h('div', 'ring-snap');
            const label = h('div', 'ring-name', d.name + (d.doorbell ? '' : '  ·  camera'));
            card.append(img, label, h('div', 'ring-hint', 'OK  Live in the corner'));
            grid.appendChild(card);
            items.push(card);
            setTimeout(() => { const s = N()?.ringSnapshot?.(d.id); if (s)
                img.style.backgroundImage = `url("${s}")`; }, 100);
        }
        if (!devs.length)
            grid.append(h('div', 'ring-msg', 'No doorbells found on this Ring account'));
        const out = btn('Sign out of Ring', () => { N()?.ringSignOut?.(); toast('Signed out of Ring'); show(); }, 'ring-btn ghost');
        body.append(h('div', 'ring-msg', 'Someone presses the doorbell → it pops up in the corner over whatever is on. YouTube button = doorbell any time.'), grid, out);
        items.push(out);
        idx = 0;
        focus();
    }
    show();
    return {
        el,
        onKey(k) {
            const cur = items[idx];
            if (k === 'back') {
                nav.back();
                return true;
            }
            if (k === 'down' || k === 'right') {
                if (idx < items.length - 1) {
                    idx++;
                    focus();
                }
                return true;
            }
            if (k === 'up' || k === 'left') {
                if (idx > 0) {
                    idx--;
                    focus();
                }
                return true;
            }
            if (k === 'ok') {
                if (cur && cur.tagName === 'INPUT') {
                    (cur as HTMLInputElement).focus();
                    (cur as HTMLInputElement).click();
                    return true;
                }
                (cur as any)?.run?.();
                return true;
            }
            return false;
        },
    };
}
