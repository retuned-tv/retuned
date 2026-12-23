package tv.retuned.app;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.Log;

import java.net.HttpURLConnection;
import java.net.URL;

final class BoxGuard {
    private static final String TAG = "RetunedGuard";
    private static final long EVERY = 3 * 60 * 1000L;
    private static Handler main;
    private static int misses = 0;
    private static long lastKick = 0;
    static volatile String lastDialog = "";

    static void start(Context c) {
        if (main != null) return;
        main = new Handler(Looper.getMainLooper());
        final Context app = c.getApplicationContext();
        main.postDelayed(new Runnable() {
            @Override public void run() {
                new Thread(() -> check(app), "retuned-guard").start();
                main.postDelayed(this, EVERY);
            }
        }, 60 * 1000L);
    }

    private static int get(String url, int timeoutMs) {
        try {
            HttpURLConnection k = (HttpURLConnection) new URL(url).openConnection();
            k.setConnectTimeout(timeoutMs); k.setReadTimeout(timeoutMs);
            int code = k.getResponseCode(); k.disconnect();
            return code;
        } catch (Exception e) { return -1; }
    }

    private static void check(Context c) {
        String home = MainActivity.homeHub, away = MainActivity.AWAY_HUB;
        if (home.isEmpty()) return;
        String reached = get(home + "/api/health", 5000) == 200 ? home : get(away + "/api/health", 6000) == 200 ? away : null;
        if (reached == null) {
            boolean internet = get("https://connectivitycheck.gstatic.com/generate_204", 5000) == 204;
            if (internet) misses++;
            Log.w(TAG, "hub unreachable (internet " + internet + ", misses " + misses + ")");
            if (internet && misses >= 2 && System.currentTimeMillis() - lastKick > 5 * 60 * 1000L) {
                lastKick = System.currentTimeMillis();
                try {
                    Intent i = new Intent("com.tailscale.ipn.CONNECT_VPN").setComponent(new ComponentName("com.tailscale.ipn", "com.tailscale.ipn.IPNReceiver"));
                    c.sendBroadcast(i);
                    Log.i(TAG, "asked Tailscale to connect");
                } catch (Exception e) { Log.w(TAG, "tailscale kick", e); }
            }
            return;
        }
        misses = 0;
        report(c, reached);
    }

    private static String prop(String k) {
        try {
            Class<?> sp = Class.forName("android.os.SystemProperties");
            return (String) sp.getMethod("get", String.class, String.class).invoke(null, k, "");
        } catch (Exception e) { return ""; }
    }

    private static void report(Context c, String hub) {
        try {
            String id = Settings.Secure.getString(c.getContentResolver(), Settings.Secure.ANDROID_ID);
            String name = Settings.Global.getString(c.getContentResolver(), "device_name");
            int wifi = Settings.Global.getInt(c.getContentResolver(), "adb_wifi_enabled", 0);
            String body = "{\"id\":\"" + id + "\",\"name\":\"" + (name == null ? "" : name.replace("\"", "'")) + "\",\"port\":\"" + prop("service.adb.tls.port")
                    + "\",\"tcpPort\":\"" + prop("service.adb.tcp.port") + "\",\"adbWifi\":" + wifi + ",\"why\":\"shell-guard\",\"room\":\"" + MainActivity.room
                    + "\",\"viaTailscale\":" + (!MainActivity.AWAY_HUB.isEmpty() && hub.equals(MainActivity.AWAY_HUB)) + ",\"version\":\"" + BuildConfig.VERSION_NAME + "\",\"lastDialog\":\"" + lastDialog.replace("\"", "'") + "\"}";
            HttpURLConnection k = (HttpURLConnection) new URL(hub + "/api/devices/adb").openConnection();
            k.setConnectTimeout(5000); k.setReadTimeout(6000); k.setDoOutput(true); k.setRequestMethod("POST");
            k.setRequestProperty("Content-Type", "application/json");
            try (java.io.OutputStream o = k.getOutputStream()) { o.write(body.getBytes("UTF-8")); }
            k.getResponseCode(); k.disconnect();
        } catch (Exception e) { Log.w(TAG, "report: " + e); }
    }
}
