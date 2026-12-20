package tv.retuned.app;

import android.Manifest;
import android.content.ContentResolver;
import android.content.Context;
import android.content.pm.PackageManager;
import android.database.ContentObserver;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.Log;

final class HomeKeyGuard {
    private static final String TAG = "RetunedHomeGuard";
    static final String FULL = "tv.retuned.app/tv.retuned.app.HomeKeyService";
    static final String SHORT = "tv.retuned.app/.HomeKeyService";
    private static ContentObserver observer;

    private HomeKeyGuard() {}

    static boolean canWrite(Context c) {
        return c.checkSelfPermission(Manifest.permission.WRITE_SECURE_SETTINGS) == PackageManager.PERMISSION_GRANTED;
    }

    static synchronized boolean ensure(Context c, String why) {
        if (!canWrite(c)) return false;
        try {
            ContentResolver cr = c.getContentResolver();
            String cur = Settings.Secure.getString(cr, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
            boolean has = cur != null && (cur.contains(FULL) || cur.contains(SHORT));
            boolean on = Settings.Secure.getInt(cr, Settings.Secure.ACCESSIBILITY_ENABLED, 0) == 1;
            if (has && on) return false;
            String next = has ? cur : (cur == null || cur.isEmpty() || "null".equals(cur) ? SHORT : cur + ":" + SHORT);
            Settings.Secure.putString(cr, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES, next);
            Settings.Secure.putInt(cr, Settings.Secure.ACCESSIBILITY_ENABLED, 1);
            Log.w(TAG, why + ": HOME key service was off (" + cur + ", enabled=" + on + ") -> back on");
            return true;
        } catch (Exception e) {
            Log.w(TAG, why + ": " + e);
            return false;
        }
    }

    static synchronized void watch(final Context c) {
        if (observer != null || !canWrite(c)) return;
        final Context app = c.getApplicationContext();
        final Handler h = new Handler(Looper.getMainLooper());
        observer = new ContentObserver(h) {
            @Override public void onChange(boolean selfChange) { h.postDelayed(() -> ensure(app, "setting-changed"), 1000); }
        };
        ContentResolver cr = app.getContentResolver();
        cr.registerContentObserver(Settings.Secure.getUriFor(Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES), false, observer);
        cr.registerContentObserver(Settings.Secure.getUriFor(Settings.Secure.ACCESSIBILITY_ENABLED), false, observer);
        ensure(app, "watch-start");
    }
}
