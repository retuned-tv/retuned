import { h } from '../core';
const SIGNAL = 'wss://api.prod.signalling.ring.devices.a2z.com:443/ws?api_version=4.0&auth_type=ring_solutions';
type RingNative = {
    ticket?(): string;
    devices?(): string;
};
const ring = () => (window as any).LfxRing as RingNative | undefined;
const closeMe = () => { try {
    (window as any).LfxPip?.close?.();
}
catch { } };
const uuid = () => (crypto as any).randomUUID ? (crypto as any).randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16); });
export async function ringPip(deviceId: string, ding: boolean) {
    document.documentElement.classList.add('pip-only');
    document.documentElement.style.zoom = String(1 / (window.devicePixelRatio || 1));
    const card = h('div', 'lp-pip ring-pip');
    const video = h('video', 'lp-video') as HTMLVideoElement;
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    video.style.objectFit = 'contain';
    const cap = h('div', 'lp-cap');
    const chip = h('div', 'lp-chip');
    card.append(video, cap, chip);
    document.body.appendChild(card);
    requestAnimationFrame(() => card.classList.add('in'));
    const say = (t: string) => { chip.textContent = t; chip.classList.toggle('on', Boolean(t)); };
    let name = 'Front door';
    try {
        const d = JSON.parse(ring()?.devices?.() || '[]').find((x: any) => x.id === deviceId);
        if (d?.name)
            name = d.name;
    }
    catch { }
    cap.appendChild(h('span', '', (ding ? '🔔  Someone is at the door  ·  ' : '') + name));
    cap.classList.add('on');
    if (!ding)
        setTimeout(() => cap.classList.remove('on'), 6000);
    if (ding)
        card.classList.add('ding');
    say('Connecting…');
    const ticket = ring()?.ticket?.() || '';
    if (!ticket) {
        say("Ring isn't signed in");
        setTimeout(closeMe, 6000);
        return;
    }
    const dialog = uuid();
    const ws = new WebSocket(SIGNAL + '&client_id=ring_site-' + uuid() + '&token=' + encodeURIComponent(ticket));
    const pc = new RTCPeerConnection({ iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.kinesisvideo.us-east-1.amazonaws.com:443'] }] });
    pc.addTransceiver('video', { direction: 'recvonly' });
    pc.addTransceiver('audio', { direction: 'recvonly' });
    pc.ontrack = (e) => { if (!video.srcObject)
        video.srcObject = e.streams[0] || new MediaStream([e.track]); };
    video.onplaying = () => { video.classList.add('on'); say(''); };
    let session = '', offered = false, ping = 0;
    const pending: RTCIceCandidate[] = [];
    const send = (method: string, body: Record<string, unknown>, withSession = false) => {
        if (ws.readyState !== WebSocket.OPEN)
            return;
        ws.send(JSON.stringify({ method, dialog_id: dialog, body: { doorbot_id: Number(deviceId), ...(withSession ? { session_id: session } : {}), ...body } }));
    };
    const sendIce = (c: RTCIceCandidate) => send('ice', { ice: c.candidate, mlineindex: c.sdpMLineIndex });
    pc.onicecandidate = (e) => { if (!e.candidate)
        return; if (offered)
        sendIce(e.candidate);
    else
        pending.push(e.candidate); };
    const end = (msg: string) => { clearInterval(ping); try {
        ws.close();
    }
    catch { } try {
        pc.close();
    }
    catch { } say(msg); setTimeout(closeMe, 5000); };
    ws.onopen = async () => {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        send('live_view', { stream_options: { audio_enabled: true, video_enabled: true }, sdp: offer.sdp });
        offered = true;
        pending.splice(0).forEach(sendIce);
    };
    ws.onmessage = async (m) => {
        let msg: any;
        try {
            msg = JSON.parse(String(m.data));
        }
        catch {
            return;
        }
        const b = msg.body || {};
        if (b.doorbot_id && String(b.doorbot_id) !== String(deviceId))
            return;
        switch (msg.method) {
            case 'session_created':
            case 'session_started':
                if (!session)
                    session = b.session_id || '';
                break;
            case 'sdp':
                await pc.setRemoteDescription({ type: 'answer', sdp: b.sdp });
                send('activate_session', {}, true);
                send('stream_options', { stream_options: { audio_enabled: true, video_enabled: true } }, true);
                ping = window.setInterval(() => send('ping', {}, true), 5000);
                break;
            case 'ice':
                if (b.ice) {
                    try {
                        await pc.addIceCandidate({ candidate: b.ice, sdpMLineIndex: b.mlineindex ?? 0 });
                    }
                    catch { }
                }
                break;
            case 'close':
                end('Doorbell closed the stream');
                break;
        }
    };
    ws.onerror = () => end("Couldn't reach Ring");
    ws.onclose = () => { if (!video.classList.contains('on'))
        end('Ring closed the connection'); };
    setTimeout(() => end('Closing the doorbell'), ding ? 70000 : 9 * 60000);
}
