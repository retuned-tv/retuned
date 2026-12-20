package tv.retuned.app;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.media.MediaMetadata;
import android.media.session.MediaController;
import android.media.session.MediaSessionManager;
import android.media.session.PlaybackState;
import android.os.Handler;
import android.os.Looper;
import android.service.notification.NotificationListenerService;
import android.util.Log;

import java.util.List;

public class QueueWatch extends NotificationListenerService {
    static final String TAG = "RetunedQueue";
    private static final long MAX_ARM_MS = 6 * 3600_000L;

    private static volatile int expected = 0, seen = 0;
    private static volatile String lastTitle = null;
    private static volatile long armedAt = 0;
    private static volatile String pkg = null;

    static void arm(String smartTubePkg, int n, boolean append) {
        if (n <= 0) return;
        boolean live = expected > 0 && System.currentTimeMillis() - armedAt < MAX_ARM_MS && smartTubePkg.equals(pkg);
        if (append && live) { expected += n; Log.i(TAG, "queue +" + n + " -> " + expected); return; }
        pkg = smartTubePkg; expected = n; seen = 0; lastTitle = null; armedAt = System.currentTimeMillis();
        Log.i(TAG, "armed: " + n + " video(s) in " + pkg);
    }
    static void disarm(String why) { if (expected > 0) Log.i(TAG, "disarmed (" + why + ")"); expected = 0; seen = 0; lastTitle = null; }

    private final Handler main = new Handler(Looper.getMainLooper());
    private MediaSessionManager msm;
    private MediaController ctl;
    private final MediaSessionManager.OnActiveSessionsChangedListener sessions = this::attach;

    private final MediaController.Callback cb = new MediaController.Callback() {
        @Override public void onMetadataChanged(MediaMetadata m) { onTitle(m); }
        @Override public void onPlaybackStateChanged(PlaybackState s) {
            if (s == null || expected <= 0) return;
            int st = s.getState();
            if ((st == PlaybackState.STATE_STOPPED || st == PlaybackState.STATE_NONE) && seen >= expected) finish("stopped after the last video");
        }
        @Override public void onSessionDestroyed() { ctl = null; }
    };

    @Override public void onListenerConnected() {
        try {
            msm = (MediaSessionManager) getSystemService(Context.MEDIA_SESSION_SERVICE);
            ComponentName me = new ComponentName(this, QueueWatch.class);
            msm.addOnActiveSessionsChangedListener(sessions, me, main);
            attach(msm.getActiveSessions(me));
            Log.i(TAG, "listening for SmartTube sessions");
        } catch (Exception e) { Log.w(TAG, "media sessions", e); }
    }
    @Override public void onListenerDisconnected() {
        try { if (msm != null) msm.removeOnActiveSessionsChangedListener(sessions); } catch (Exception ignored) { }
        CinemaWatch.detachAll();
        if (ctl != null) { try { ctl.unregisterCallback(cb); } catch (Exception ignored) { } ctl = null; }
    }

    private void attach(List<MediaController> list) {
        try { CinemaWatch.attachAll(this, list, main); } catch (Exception e) { Log.w(TAG, "cinema watch", e); }
        if (list == null) return;
        for (MediaController c : list) {
            String p = c.getPackageName();
            if (!"org.smarttube.beta".equals(p) && !"org.smarttube.stable".equals(p)) continue;
            if (ctl != null && ctl.getSessionToken().equals(c.getSessionToken())) return;
            if (ctl != null) { try { ctl.unregisterCallback(cb); } catch (Exception ignored) { } }
            ctl = c; ctl.registerCallback(cb, main);
            onTitle(c.getMetadata());
            return;
        }
    }

    private void onTitle(MediaMetadata m) {
        if (expected <= 0 || m == null) return;
        if (System.currentTimeMillis() - armedAt > MAX_ARM_MS) { disarm("too old"); return; }
        String t = m.getString(MediaMetadata.METADATA_KEY_TITLE);
        if (t == null) t = m.getString(MediaMetadata.METADATA_KEY_DISPLAY_TITLE);
        if (t == null || t.isEmpty() || t.equals(lastTitle)) return;
        lastTitle = t; seen++;
        Log.i(TAG, "video " + seen + "/" + expected + ": " + t);
        if (seen > expected) finish("next video was not in the queue");
    }

    private void finish(String why) {
        Log.i(TAG, "queue done (" + why + ") - back to [re]tuned");
        disarm("done");
        try { if (ctl != null) ctl.getTransportControls().pause(); } catch (Exception ignored) { }
        main.postDelayed(() -> {
            try {
                startActivity(new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT));
            } catch (Exception e) { Log.w(TAG, "back to [re]tuned", e); }
        }, 300);
    }
}
