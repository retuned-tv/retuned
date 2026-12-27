package tv.retuned.app;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Log;

import java.io.File;
import java.io.FileWriter;
import java.net.HttpURLConnection;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URL;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/**
 * Watches the connection to the hub from the accessibility service, which Android keeps running.
 *  - Every minute (every 30 s while the hub is out of reach) it checks whether the hub answers. After 2 minutes
 *    without it, the page is told and shows a way out: network settings, all apps, the TV's own home screen...
 *  - On a TV that uses Tailscale to reach the hub, it asks Tailscale to connect, then switches it off and on again,
 *    then leaves longer and longer gaps so a hub that is simply switched off doesn't keep interrupting other apps.
 *    A TV that doesn't need Tailscale is never touched.
 *  - Every 3 minutes it sends the hub a short status report.
 * What it saw is kept in guard.log, which survives a restart (logcat doesn't).
 */
final class BoxGuard {
    private static final String TAG = "RetunedGuard", TAILSCALE = "com.tailscale.ipn";
    private static final long EVERY = 60 * 1000L, EVERY_DOWN = 30 * 1000L, REPORT_EVERY = 3 * 60 * 1000L, STUCK = 2 * 60 * 1000L;
    private static Handler main;
    private static volatile int misses = 0, kicks = 0;
    private static volatile long lastReport = 0, lastKick = 0, nextCycle = 0, downSince = 0;
    private static volatile String lastState = "";
    /** True once the hub has been out of reach for 2 minutes. */
    static volatile boolean offline = false;
    static volatile String lastDialog = "";

    static synchronized void start(Context c) {
        if (main != null) return;
        main = new Handler(Looper.getMainLooper());
        final Context app = c.getApplicationContext();
        main.postDelayed(new Runnable() {
            @Override public void run() {
                final Runnable again = this;
                new Thread(() -> {
                    try { check(app); } catch (Throwable e) { Log.w(TAG, "check", e); }
                    // the next look is planned when this one has finished, so the faster rate starts straight away
                    main.postDelayed(again, downSince > 0 ? EVERY_DOWN : EVERY);
                }, "retuned-guard").start();
            }
        }, EVERY);
        new Thread(() -> note(app, "started, app " + BuildConfig.VERSION_NAME + ", TV up " + SystemClock.elapsedRealtime() / 1000 + " s"), "retuned-guard-note").start();
    }

    /** The hub address was changed on the TV: start counting again. */
    static void reset() { offline = false; downSince = 0; misses = 0; kicks = 0; nextCycle = 0; lastState = ""; }

    /** One line in guard.log. Never write addresses or tokens here. Read it with:
     *  adb shell cat /sdcard/Android/data/tv.retuned.app/files/guard.log */
    static synchronized void note(Context c, String s) {
        Log.i(TAG, s);
        try {
            File d = c.getExternalFilesDir(null); if (d == null) d = c.getFilesDir();
            File f = new File(d, "guard.log");
            if (f.length() > 60_000) { File o = new File(d, "guard.old.log"); o.delete(); f.renameTo(o); }
            try (FileWriter w = new FileWriter(f, true)) { w.write(new SimpleDateFormat("dd MMM HH:mm:ss", Locale.UK).format(new Date()) + "  " + s + "\n"); }
        } catch (Exception e) { Log.w(TAG, "note " + e); }
    }

    /** Internet test that needs no name lookup: a hung VPN takes name lookups down with it. */
    private static boolean tcp(String ip) {
        try (Socket k = new Socket()) { k.connect(new InetSocketAddress(ip, 443), 4000); return true; } catch (Exception e) { return false; }
    }

    private static List<String> networks(Context c) {
        List<String> out = new ArrayList<>();
        try {
            ConnectivityManager cm = c.getSystemService(ConnectivityManager.class);
            for (Network n : cm.getAllNetworks()) {
                NetworkCapabilities k = cm.getNetworkCapabilities(n); if (k == null) continue;
                out.add(k.hasTransport(NetworkCapabilities.TRANSPORT_VPN) ? "vpn" : k.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ? "wifi"
                        : k.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) ? "cable" : "other");
            }
        } catch (Exception e) { Log.w(TAG, "networks " + e); }
        return out;
    }

    /** Tailscale is only touched if it is installed and this TV needs it: an away address is set, or a VPN was up
     *  the last time the hub answered. Otherwise the owner may have switched it off on purpose. */
    private static boolean needsTailscale(Context c) {
        try { c.getPackageManager().getPackageInfo(TAILSCALE, 0); } catch (Exception e) { return false; }
        return !MainActivity.AWAY_HUB.isEmpty() || prefs(c).getBoolean("hubOverVpn", false);
    }
    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences("retuned", Context.MODE_PRIVATE); }

    private static void tailscale(Context c, String what) {
        try { c.sendBroadcast(new Intent(TAILSCALE + "." + what).setComponent(new ComponentName(TAILSCALE, TAILSCALE + ".IPNReceiver"))); }
        catch (Exception e) { Log.w(TAG, "tailscale " + what, e); }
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
        final String home = MainActivity.homeHub, away = MainActivity.AWAY_HUB;
        if (home.isEmpty()) return;
        final String reached = get(home + "/api/health", 5000) == 200 ? home : !away.isEmpty() && get(away + "/api/health", 6000) == 200 ? away : null;
        if (!home.equals(MainActivity.homeHub)) return;   // changed on the TV meanwhile: this answer is about the old one
        final long now = SystemClock.elapsedRealtime();
        if (reached == null) { down(c, now); return; }

        if (downSince > 0) {
            long min = Math.round((now - downSince) / 60000.0);
            note(c, "hub back via " + (reached.equals(away) ? "the away address" : "the home address") + " after " + (min < 1 ? "under a minute" : min + " min") + ", " + kicks + (kicks == 1 ? " repair" : " repairs"));
        }
        final boolean wasOffline = offline;
        reset();
        if (wasOffline) MainActivity.tellOffline(false);
        boolean vpn = networks(c).contains("vpn");
        if (prefs(c).getBoolean("hubOverVpn", false) != vpn) prefs(c).edit().putBoolean("hubOverVpn", vpn).apply();
        if (lastReport == 0 || now - lastReport >= REPORT_EVERY - 5000) { lastReport = now; report(c, reached); }
    }

    private static void down(Context c, long now) {
        boolean byName = get("https://connectivitycheck.gstatic.com/generate_204", 5000) == 204;
        boolean internet = byName || tcp("1.1.1.1") || tcp("8.8.8.8");
        if (downSince == 0) downSince = now;
        if (internet) misses++;
        List<String> nets = networks(c);
        String st = "hub out of reach: internet " + (internet ? "ok" : "DOWN") + ", names " + (byName ? "ok" : "DOWN") + ", networks " + (nets.isEmpty() ? "none" : String.join("+", nets));
        if (!st.equals(lastState)) { note(c, st); lastState = st; }
        // offer the way out before any repair: a repair takes a few seconds
        if (now - downSince >= STUCK && !offline) { offline = true; MainActivity.tellOffline(true); }

        if (!internet || misses < 2 || (lastKick > 0 && now - lastKick < STUCK) || now < nextCycle || !needsTailscale(c)) return;
        lastKick = now; kicks++;
        if (kicks == 1) { note(c, "asked Tailscale to connect"); tailscale(c, "CONNECT_VPN"); return; }
        note(c, "switching Tailscale off and on (try " + (kicks - 1) + ")");
        tailscale(c, "DISCONNECT_VPN");
        try { Thread.sleep(8000); } catch (InterruptedException ignored) { }
        tailscale(c, "CONNECT_VPN");
        nextCycle = now + Math.min(60, 10L << Math.min(kicks - 2, 3)) * 60 * 1000L;   // 10, 20, 40, then every 60 min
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
