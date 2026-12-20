package tv.retuned.app;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.AudioTrack;
import android.media.MediaRecorder;
import android.util.Log;

import java.io.ByteArrayOutputStream;

final class MicTest {
    static final String TAG = "RetunedMic";
    private static volatile boolean busy = false;

    static AudioDeviceInfo usbMic(Context c) {
        AudioManager am = (AudioManager) c.getSystemService(Context.AUDIO_SERVICE);
        for (AudioDeviceInfo d : am.getDevices(AudioManager.GET_DEVICES_INPUTS)) {
            int t = d.getType();
            if (t == AudioDeviceInfo.TYPE_USB_DEVICE || t == AudioDeviceInfo.TYPE_USB_HEADSET) return d;
        }
        return null;
    }

    static AudioDeviceInfo builtinMic(Context c) {
        AudioManager am = (AudioManager) c.getSystemService(Context.AUDIO_SERVICE);
        for (AudioDeviceInfo d : am.getDevices(AudioManager.GET_DEVICES_INPUTS))
            if (d.getType() == AudioDeviceInfo.TYPE_BUILTIN_MIC) return d;
        return null;
    }

    static synchronized void run(final Context ctx, final int seconds) { run(ctx, seconds, false); }

    static synchronized void run(final Context ctx, final int seconds, final boolean builtin) {
        if (busy) return;
        busy = true;
        new Thread(() -> {
            final int rate = 48000;
            final int maxMs = Math.max(1, Math.min(15, seconds)) * 1000;
            AudioRecord rec = null;
            ByteArrayOutputStream pcm = new ByteArrayOutputStream();
            int peak = 0; double sq = 0; long samples = 0;
            try {
                AudioDeviceInfo usb = builtin ? builtinMic(ctx) : usbMic(ctx);
                Log.i(TAG, "usb mic: " + (usb == null ? "NONE" : usb.getProductName() + " type " + usb.getType() + " id " + usb.getId()));
                int min = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
                rec = new AudioRecord(builtin ? MediaRecorder.AudioSource.VOICE_RECOGNITION : MediaRecorder.AudioSource.MIC, rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, Math.max(min, 16384));
                if (rec.getState() != AudioRecord.STATE_INITIALIZED) { Log.w(TAG, "AudioRecord not initialised (permission?)"); return; }
                if (usb != null) rec.setPreferredDevice(usb);
                rec.startRecording();
                Thread.sleep(150);
                AudioDeviceInfo routed = rec.getRoutedDevice();
                Log.i(TAG, "recording " + maxMs / 1000 + " s from " + (routed == null ? "?" : routed.getProductName() + " type " + routed.getType()));
                byte[] buf = new byte[Math.max(min, 4096)];
                long t0 = System.currentTimeMillis();
                while (System.currentTimeMillis() - t0 < maxMs) {
                    int n = rec.read(buf, 0, buf.length);
                    if (n <= 0) continue;
                    pcm.write(buf, 0, n);
                    for (int i = 0; i + 1 < n; i += 2) {
                        int s = (short) ((buf[i] & 0xff) | (buf[i + 1] << 8));
                        int a = Math.abs(s); if (a > peak) peak = a;
                        sq += (double) s * s; samples++;
                    }
                }
            } catch (Exception e) {
                Log.w(TAG, "record failed", e);
            } finally {
                if (rec != null) { try { rec.stop(); } catch (Exception ignored) { } rec.release(); }
            }
            byte[] data = pcm.toByteArray();
            int rms = samples == 0 ? 0 : (int) Math.sqrt(sq / samples);
            Log.i(TAG, "captured " + data.length / (rate / 500) + " ms, peak " + peak + "/32767, rms " + rms + " (" + (peak < 1500 ? "SILENT" : "AUDIO") + ")");
            play(data, rate);
            busy = false;
        }, "mic-test").start();
    }

    private static void play(byte[] data, int rate) {
        if (data.length == 0) return;
        try {
            AudioTrack t = new AudioTrack.Builder()
                .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                .setAudioFormat(new AudioFormat.Builder().setSampleRate(rate).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
                .setTransferMode(AudioTrack.MODE_STATIC).setBufferSizeInBytes(data.length).build();
            t.write(data, 0, data.length);
            Log.i(TAG, "playing back");
            t.play();
            Thread.sleep(data.length / (rate / 500) + 300);
            t.release();
        } catch (Exception e) { Log.w(TAG, "playback failed", e); }
    }
}
