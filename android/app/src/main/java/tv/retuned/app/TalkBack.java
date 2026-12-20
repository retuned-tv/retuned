package tv.retuned.app;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFocusRequest;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.MediaCodec;
import android.media.MediaFormat;
import android.media.MediaRecorder;
import android.util.Log;

import org.json.JSONObject;

import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.URL;
import java.nio.ByteBuffer;
import java.util.Random;

import io.github.jaredmdobson.concentus.OpusApplication;
import io.github.jaredmdobson.concentus.OpusEncoder;

final class TalkBack {
    static final String TAG = "RetunedTalk";
    interface Listener { void onState(String state, String detail); }

    private static final double GAIN = 2.5, LIMIT = 0.9 * 32767;
    private static final int RATE = 24000, FRAME = 480;
    private static volatile boolean running = false;
    private static Thread worker;

    static boolean running() { return running; }

    static synchronized void start(final Context ctx, final String hub, final String camId, final Listener l) {
        if (running) return;
        running = true;
        worker = new Thread(() -> run(ctx, hub, camId, l), "talkback");
        worker.start();
    }

    static void stop() { running = false; }

    private static final class Rtp {
        final DatagramSocket sock; final InetAddress host; final int port;
        final int ssrc = new Random().nextInt();
        int seq = new Random().nextInt(0xffff), packets = 0;
        boolean first = true;
        Rtp(DatagramSocket s, InetAddress h, int p) { sock = s; host = h; port = p; }
        void send(byte[] data, int off, int len, long ts48) throws Exception {
            byte[] pkt = new byte[12 + len];
            pkt[0] = (byte) 0x80;
            pkt[1] = (byte) ((first ? 0x80 : 0) | 97);
            pkt[2] = (byte) (seq >> 8); pkt[3] = (byte) seq;
            pkt[4] = (byte) (ts48 >> 24); pkt[5] = (byte) (ts48 >> 16); pkt[6] = (byte) (ts48 >> 8); pkt[7] = (byte) ts48;
            pkt[8] = (byte) (ssrc >> 24); pkt[9] = (byte) (ssrc >> 16); pkt[10] = (byte) (ssrc >> 8); pkt[11] = (byte) ssrc;
            System.arraycopy(data, off, pkt, 12, len);
            sock.send(new DatagramPacket(pkt, pkt.length, host, port));
            seq = (seq + 1) & 0xffff; first = false; packets++;
        }
    }

    private static void run(Context ctx, String hub, String camId, Listener l) {
        AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
        AudioFocusRequest focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
            .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()).build();
        AudioRecord rec = null; MediaCodec enc = null; OpusEncoder soft = null; DatagramSocket sock = null; Rtp rtp = null;
        int peak = 0;
        try {
            l.onState("connecting", null);
            AudioDeviceInfo mic = MicTest.usbMic(ctx);
            if (mic == null) { l.onState("error", "No microphone - is the lav receiver plugged in?"); return; }

            JSONObject s = new JSONObject(post(hub + "/api/cameras/" + camId + "/talkback"));
            if (!s.optBoolean("ok")) { l.onState("error", "Doorbell didn't answer"); return; }
            final InetAddress host = InetAddress.getByName(s.getString("host"));
            final int port = s.getInt("port");

            try {
                enc = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_OPUS);
                MediaFormat f = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_OPUS, RATE, 1);
                f.setInteger(MediaFormat.KEY_BIT_RATE, 32000);
                enc.configure(f, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
                enc.start();
            } catch (Exception noPlatformOpus) {
                if (enc != null) { try { enc.release(); } catch (Exception ignored) { } enc = null; }
                soft = new OpusEncoder(RATE, 1, OpusApplication.OPUS_APPLICATION_VOIP);
                soft.setBitrate(32000);
                Log.i(TAG, "no platform Opus encoder (" + noPlatformOpus.getMessage() + ") - using Concentus");
            }

            int min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
            rec = new AudioRecord(MediaRecorder.AudioSource.MIC, RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, Math.max(min, 9600));
            if (rec.getState() != AudioRecord.STATE_INITIALIZED) { l.onState("error", "Microphone busy"); return; }
            rec.setPreferredDevice(mic);
            sock = new DatagramSocket();
            rtp = new Rtp(sock, host, port);
            am.requestAudioFocus(focus);
            rec.startRecording();
            Log.i(TAG, "talking to " + host.getHostAddress() + ":" + port + " via " + mic.getProductName() + (soft != null ? " (Concentus)" : ""));
            l.onState("live", null);

            long samples = 0;
            byte[] pcm = new byte[FRAME * 2];
            short[] frame = new short[FRAME]; int fill = 0;
            byte[] opus = new byte[1275];
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            while (running) {
                int n = rec.read(pcm, 0, pcm.length);
                if (n > 0) {

                    for (int i = 0; i + 1 < n; i += 2) {
                        int x = (short) ((pcm[i] & 0xff) | (pcm[i + 1] << 8));
                        if (Math.abs(x) > peak) peak = Math.abs(x);
                        int y = (int) Math.round(LIMIT * Math.tanh(x * GAIN / LIMIT));
                        pcm[i] = (byte) y; pcm[i + 1] = (byte) (y >> 8);
                        if (soft != null) {
                            frame[fill++] = (short) y;
                            if (fill == FRAME) {
                                int len = soft.encode(frame, 0, FRAME, opus, 0, opus.length);
                                rtp.send(opus, 0, len, samples * 2);
                                samples += FRAME; fill = 0;
                            }
                        }
                    }
                    if (enc != null) {
                        int in = enc.dequeueInputBuffer(10000);
                        if (in >= 0) {
                            ByteBuffer b = enc.getInputBuffer(in); b.clear(); b.put(pcm, 0, n);
                            enc.queueInputBuffer(in, 0, n, samples * 1000000L / RATE, 0);
                            samples += n / 2;
                        }
                    }
                }
                if (enc == null) continue;
                int out;
                while ((out = enc.dequeueOutputBuffer(info, 0)) >= 0) {
                    if ((info.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) == 0 && info.size > 0) {
                        ByteBuffer ob = enc.getOutputBuffer(out);
                        byte[] data = new byte[info.size];
                        ob.position(info.offset); ob.get(data, 0, info.size);
                        rtp.send(data, 0, info.size, info.presentationTimeUs * 48 / 1000);
                    }
                    enc.releaseOutputBuffer(out, false);
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "talkback failed", e);
            l.onState("error", "Talk-back failed");
        } finally {
            running = false;
            if (rec != null) { try { rec.stop(); } catch (Exception ignored) { } rec.release(); }
            if (enc != null) { try { enc.stop(); } catch (Exception ignored) { } enc.release(); }
            if (sock != null) sock.close();
            am.abandonAudioFocusRequest(focus);
            Log.i(TAG, "stopped: " + (rtp == null ? 0 : rtp.packets) + " packets, mic peak " + peak + "/32767");
            l.onState("stopped", null);
        }
    }

    private static String post(String url) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setRequestMethod("POST"); c.setConnectTimeout(4000); c.setReadTimeout(8000); c.setDoOutput(true);
        c.setRequestProperty("Content-Type", "application/json");
        try (OutputStream o = c.getOutputStream()) { o.write("{}".getBytes()); }
        java.io.InputStream is = c.getResponseCode() < 400 ? c.getInputStream() : c.getErrorStream();

        java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream(); byte[] buf = new byte[4096]; int n;
        while ((n = is.read(buf)) > 0) bo.write(buf, 0, n);
        is.close();
        return new String(bo.toByteArray(), "UTF-8");
    }
}
