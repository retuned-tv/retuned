package tv.retuned.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

final class RingWatch {
    private static final String TAG = "RetunedRing";
    private static volatile boolean running = false;
    private static final long EVERY_MS = 6000, FRESH_MS = 90_000;

    private RingWatch() {}

    static boolean enabled(Context c) { return c.getSharedPreferences("retuned", Context.MODE_PRIVATE).getBoolean("ring", false); }
    static void setEnabled(Context c, boolean on) { c.getSharedPreferences("retuned", Context.MODE_PRIVATE).edit().putBoolean("ring", on).apply(); if (on) start(c); }

    static synchronized void start(Context c) {
        if (running) return;
        running = true;
        final Context app = c.getApplicationContext();
        new Thread(() -> {
            SharedPreferences seen = app.getSharedPreferences("ring", Context.MODE_PRIVATE);
            while (running) {
                try {
                    if (enabled(app) && RingClient.signedIn(app)) {
                        JSONArray devs = RingClient.devices(app);
                        for (int i = 0; i < devs.length(); i++) {
                            JSONObject d = devs.getJSONObject(i);
                            if (!d.optBoolean("doorbell")) continue;
                            JSONArray ev = RingClient.events(app, d.optString("location"), d.optString("id"));
                            long last = seen.getLong("seen_" + d.optString("id"), -1);
                            long newest = last;
                            for (int k = 0; k < ev.length(); k++) {
                                JSONObject e = ev.getJSONObject(k);
                                long at = e.optLong("at");
                                if (at > newest) newest = at;

                                if (last >= 0 && at > last && "ding".equals(e.optString("kind")) && System.currentTimeMillis() - at < FRESH_MS) {
                                    Log.i(TAG, "ding " + d.optString("name"));
                                    LivePip.ring(app, d.optString("id"), true);
                                }
                            }
                            if (newest != last) seen.edit().putLong("seen_" + d.optString("id"), Math.max(newest, 0)).apply();
                        }
                    }
                } catch (Exception e) { Log.w(TAG, "watch: " + e.getMessage()); }
                try { Thread.sleep(EVERY_MS); } catch (InterruptedException ignored) { }
            }
        }, "ring-watch").start();
    }
}
