package tv.retuned.app;

import android.content.Context;
import android.media.session.MediaController;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Handler;
import android.util.Log;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

final class CinemaWatch {
    private static final String TAG = "RetunedCinema";
    private static final long HEARTBEAT_MS = 30_000;
    private static final Map<MediaSession.Token, Watched> watched = new HashMap<>();
    private static final Map<String, String> lastState = new HashMap<>();
    private static Handler handler;
    private static boolean beating = false;

    private static final class Watched {
        final MediaController ctl; final MediaController.Callback cb;
        Watched(MediaController ctl, MediaController.Callback cb) { this.ctl = ctl; this.cb = cb; }
    }

    private CinemaWatch() { }

    static synchronized void attachAll(Context c, List<MediaController> list, Handler h) {
        if (!"living".equals(MainActivity.savedRoom(c))) return;
        handler = h;
        Set<MediaSession.Token> live = new HashSet<>();
        if (list != null) for (final MediaController ctl : list) {
            final String pkg = ctl.getPackageName();
            if (pkg == null || pkg.equals(c.getPackageName()) || pkg.startsWith("com.plexapp.")) continue;
            MediaSession.Token tok = ctl.getSessionToken();
            live.add(tok);
            if (watched.containsKey(tok)) continue;
            MediaController.Callback cb = new MediaController.Callback() {
                @Override public void onPlaybackStateChanged(PlaybackState s) { update(pkg, s); }
                @Override public void onSessionDestroyed() { update(pkg, null); }
            };
            ctl.registerCallback(cb, h);
            watched.put(tok, new Watched(ctl, cb));
            update(pkg, ctl.getPlaybackState());
        }

        for (MediaSession.Token tok : new HashSet<>(watched.keySet())) {
            if (live.contains(tok)) continue;
            Watched w = watched.remove(tok);
            try { w.ctl.unregisterCallback(w.cb); } catch (Exception ignored) { }
            update(w.ctl.getPackageName(), null);
        }
    }

    static synchronized void detachAll() {
        for (Watched w : watched.values()) { try { w.ctl.unregisterCallback(w.cb); } catch (Exception ignored) { } }
        watched.clear();
    }

    private static String map(PlaybackState s) {
        if (s == null) return "stopped";
        switch (s.getState()) {
            case PlaybackState.STATE_PLAYING: case PlaybackState.STATE_BUFFERING: case PlaybackState.STATE_CONNECTING:
            case PlaybackState.STATE_FAST_FORWARDING: case PlaybackState.STATE_REWINDING:
            case PlaybackState.STATE_SKIPPING_TO_NEXT: case PlaybackState.STATE_SKIPPING_TO_PREVIOUS:
                return "playing";
            case PlaybackState.STATE_PAUSED: return "paused";
            default: return "stopped";
        }
    }

    private static synchronized void update(String pkg, PlaybackState s) {
        String st = map(s);
        if (st.equals(lastState.get(pkg))) return;
        if ("stopped".equals(st)) lastState.remove(pkg); else lastState.put(pkg, st);
        Log.i(TAG, pkg + " -> " + st);
        send(pkg, st);
        if (!"stopped".equals(st)) startBeat();
    }

    private static synchronized void startBeat() {
        if (beating || handler == null) return;
        beating = true;
        handler.postDelayed(new Runnable() {
            @Override public void run() {
                synchronized (CinemaWatch.class) {
                    if (lastState.isEmpty()) { beating = false; return; }
                    for (Map.Entry<String, String> e : lastState.entrySet()) send(e.getKey(), e.getValue());
                }
                handler.postDelayed(this, HEARTBEAT_MS);
            }
        }, HEARTBEAT_MS);
    }

    private static void send(final String pkg, final String state) {
        final String hub = MainActivity.hub;
        if (hub == null || hub.isEmpty()) return;
        new Thread(() -> {
            HttpURLConnection c = null;
            try {
                byte[] body = ("{\"source\":\"app\",\"room\":\"living\",\"pkg\":\"" + pkg.replace("\"", "") + "\",\"state\":\"" + state + "\"}")
                        .getBytes(StandardCharsets.UTF_8);
                c = (HttpURLConnection) new URL(hub + "/api/cinema").openConnection();
                c.setRequestMethod("POST"); c.setConnectTimeout(5000); c.setReadTimeout(8000); c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json");
                try (OutputStream o = c.getOutputStream()) { o.write(body); }
                c.getResponseCode();
            } catch (Exception e) {
                Log.w(TAG, "report " + pkg + ": " + e.getMessage());
            } finally { if (c != null) c.disconnect(); }
        }, "cinema-report").start();
    }
}
