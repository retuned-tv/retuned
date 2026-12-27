package tv.retuned.app;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.res.Resources;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.drawable.Drawable;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Base64;
import android.util.DisplayMetrics;
import android.util.Log;
import android.graphics.PixelFormat;
import android.graphics.drawable.GradientDrawable;
import android.view.Display;
import android.view.Gravity;
import android.view.KeyEvent;
import android.widget.TextView;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebViewClient;

import java.io.InputStream;
import java.util.HashMap;

import java.io.ByteArrayOutputStream;

public class MainActivity extends Activity {
    private static final String TAG = "RetunedShell";
    static volatile boolean inForeground = false;
    static volatile String currentUrl = "";

    static final String LOCAL_HOST = "appassets.androidplatform.net";
    static final String LOCAL = "https://" + LOCAL_HOST + "/";
    // Hub address: set on the TV by SetupActivity (saved in prefs), or baked in at build time with -PhubUrl.
    static volatile String hub = "";
    static volatile String homeHub = "";
    static volatile String AWAY_HUB = "";
    static volatile boolean away = false;
    static volatile String room = "living";

    static void loadHub(android.content.Context c) {
        android.content.SharedPreferences p = c.getSharedPreferences("retuned", MODE_PRIVATE);
        String h = p.getString("hub", "");
        if (h.isEmpty() && !BuildConfig.HOME_URL.isEmpty()) h = origin(BuildConfig.HOME_URL);
        homeHub = h;
        if (!away || hub.isEmpty()) hub = h;
        AWAY_HUB = p.getString("awayHub", BuildConfig.AWAY_HUB);
    }
    static boolean configured() { return !homeHub.isEmpty(); }
    static void saveHub(android.content.Context c, String h, String awayHub) {
        c.getSharedPreferences("retuned", MODE_PRIVATE).edit().putString("hub", h).putString("awayHub", awayHub == null ? "" : awayHub).apply();
        away = false; homeHub = h; hub = h; AWAY_HUB = awayHub == null ? "" : awayHub;
        BoxGuard.reset();
    }

    static String savedRoom(android.content.Context c) {
        return c.getSharedPreferences("retuned", MODE_PRIVATE).getString("room", BuildConfig.DEFAULT_ROOM);
    }
    static void saveRoom(android.content.Context c, String r) {
        if (r == null || r.isEmpty()) return;
        room = r; c.getSharedPreferences("retuned", MODE_PRIVATE).edit().putString("room", r).apply();
    }

    static String origin(String url) {
        try { Uri u = Uri.parse(url); return u.getScheme() + "://" + u.getEncodedAuthority(); } catch (Exception e) { return "http://192.168.1.10:4600"; }
    }

    private boolean bundled() {
        try (InputStream in = getAssets().open("web/index.html")) { return true; } catch (Exception e) { return false; }
    }

    private String startUrl(Intent i) {
        room = savedRoom(this);
        if (i.getStringExtra("hub") != null) hub = origin(i.getStringExtra("hub"));
        if (i.getStringExtra("room") != null) saveRoom(this, i.getStringExtra("room"));
        String url = i.getStringExtra("url");
        if (url != null) {
            Uri u = Uri.parse(url);
            if (!LOCAL_HOST.equals(u.getHost())) { hub = origin(url); if (u.getQueryParameter("room") != null) saveRoom(this, u.getQueryParameter("room")); return url; }
            if (u.getPath() != null && u.getPath().length() > 1) return url;
        }
        if (!away || !AWAY_HUB.equals(hub)) homeHub = hub;
        if (!bundled()) return hub + "/?room=" + Uri.encode(room);
        return LOCAL + "?room=" + Uri.encode(room) + "&hub=" + Uri.encode(hub);
    }

    private static final HashMap<String, String> MIME = new HashMap<>();
    static {
        MIME.put("html", "text/html"); MIME.put("js", "text/javascript"); MIME.put("css", "text/css");
        MIME.put("svg", "image/svg+xml"); MIME.put("png", "image/png"); MIME.put("jpg", "image/jpeg"); MIME.put("webp", "image/webp");
        MIME.put("woff2", "font/woff2"); MIME.put("woff", "font/woff"); MIME.put("json", "application/json"); MIME.put("ico", "image/x-icon");
        MIME.put("mp4", "video/mp4"); MIME.put("jpeg", "image/jpeg");
    }

    WebResourceResponse local(Uri u) {
        String path = u.getPath() == null || u.getPath().equals("/") ? "index.html" : u.getPath().replaceFirst("^/", "");
        if (path.contains("..")) path = "index.html";
        String ext = path.contains(".") ? path.substring(path.lastIndexOf('.') + 1).toLowerCase() : "html";
        try {
            InputStream in = getAssets().open("web/" + path);
            WebResourceResponse r = new WebResourceResponse(MIME.getOrDefault(ext, "application/octet-stream"), "utf-8", in);
            HashMap<String, String> h = new HashMap<>(); h.put("Cache-Control", "no-cache"); r.setResponseHeaders(h);
            return r;
        } catch (Exception e) {
            try { return new WebResourceResponse("text/html", "utf-8", getAssets().open("web/index.html")); } catch (Exception e2) { return null; }
        }
    }

    private static final java.util.regex.Pattern ART = java.util.regex.Pattern.compile("^/hub/api/(img|epg-img|games/art/[A-Za-z0-9_]+|podcasts/art)$");
    private java.io.File artDir;
    private java.io.File artFile(Uri u) {
        try {
            if (artDir == null) { artDir = new java.io.File(getCacheDir(), "art"); artDir.mkdirs(); }
            java.security.MessageDigest md = java.security.MessageDigest.getInstance("SHA-1");
            byte[] d = md.digest(u.toString().getBytes("UTF-8"));
            StringBuilder sb = new StringBuilder(); for (byte b : d) sb.append(String.format("%02x", b));
            return new java.io.File(artDir, sb.toString());
        } catch (Exception e) { return null; }
    }
    private void trimArt() {
        new Thread(() -> {
            try {
                java.io.File d = new java.io.File(getCacheDir(), "art");
                java.io.File[] fs = d.listFiles(); if (fs == null) return;
                long total = 0; for (java.io.File f : fs) total += f.length();
                if (total < 200L << 20) return;
                java.util.Arrays.sort(fs, (a, b) -> Long.compare(a.lastModified(), b.lastModified()));
                for (java.io.File f : fs) { if (total < 150L << 20) break; total -= f.length(); f.delete(); }
            } catch (Exception ignored) { }
        }, "art-trim").start();
    }
    private WebResourceResponse artResponse(java.io.File f, String mime) throws java.io.IOException {
        HashMap<String, String> h = new HashMap<>();
        h.put("Cache-Control", "public, max-age=604800, immutable"); h.put("Access-Control-Allow-Origin", "*");
        h.put("Content-Length", String.valueOf(f.length()));
        return new WebResourceResponse(mime, null, 200, "OK", h, new java.io.FileInputStream(f));
    }


    WebResourceResponse hubProxy(Uri u, WebResourceRequest req) {
        String m = req.getMethod();
        if (!"GET".equals(m) && !"HEAD".equals(m)) return null;
        final boolean art = "GET".equals(m) && ART.matcher(u.getEncodedPath()).matches();
        final java.io.File af = art ? artFile(u) : null;
        if (af != null && af.length() > 0) {
            try {
                java.io.File mf = new java.io.File(af.getPath() + ".type");
                String mime = mf.exists() ? new String(java.nio.file.Files.readAllBytes(mf.toPath()), "UTF-8") : "image/jpeg";
                af.setLastModified(System.currentTimeMillis());
                return artResponse(af, mime);
            } catch (Exception ignored) {  }
        }
        try {
            String q = u.getEncodedQuery();
            java.net.URL url = new java.net.URL(hub + u.getEncodedPath().substring(4) + (q != null ? "?" + q : ""));
            java.net.HttpURLConnection c = (java.net.HttpURLConnection) url.openConnection();
            c.setRequestMethod(m); c.setConnectTimeout(8000); c.setReadTimeout(60000); c.setInstanceFollowRedirects(true);
            for (java.util.Map.Entry<String, String> e : req.getRequestHeaders().entrySet()) {
                String k = e.getKey();

                if (k.equalsIgnoreCase("Accept") || k.equalsIgnoreCase("If-None-Match")) c.setRequestProperty(k, e.getValue());
            }
            int code = c.getResponseCode();
            if (code >= 300 && code < 400) code = 502;
            String ct = c.getContentType() == null ? "application/octet-stream" : c.getContentType();
            String mime = ct.split(";")[0].trim(), enc = ct.contains("charset=") ? ct.substring(ct.indexOf("charset=") + 8).trim() : null;
            InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
            if (af != null && code == 200 && in != null && mime.startsWith("image/")) {

                java.io.File tmp = new java.io.File(af.getPath() + ".tmp");
                try (java.io.FileOutputStream o = new java.io.FileOutputStream(tmp)) {
                    byte[] buf = new byte[16384]; int n; while ((n = in.read(buf)) > 0) o.write(buf, 0, n);
                } finally { in.close(); }
                java.nio.file.Files.write(new java.io.File(af.getPath() + ".type").toPath(), mime.getBytes("UTF-8"));
                if (tmp.renameTo(af)) return artResponse(af, mime);
                return artResponse(tmp, mime);
            }
            HashMap<String, String> h = new HashMap<>();
            for (String k : new String[] { "Cache-Control", "Content-Length", "Content-Range", "Accept-Ranges", "ETag" }) { String v = c.getHeaderField(k); if (v != null) h.put(k, v); }
            h.put("Access-Control-Allow-Origin", "*");
            String reason = c.getResponseMessage() == null || c.getResponseMessage().isEmpty() ? "OK" : c.getResponseMessage();
            return new WebResourceResponse(mime, enc, code, reason, h, in == null ? new java.io.ByteArrayInputStream(new byte[0]) : in);
        } catch (Exception e) {
            Log.w(TAG, "hub proxy " + u, e);
            return new WebResourceResponse("text/plain", "utf-8", 502, "Bad Gateway", new HashMap<>(), new java.io.ByteArrayInputStream(new byte[0]));
        }
    }
    private WebView web;
    private final Handler main = new Handler(Looper.getMainLooper());
    private long plexLaunchedAt = 0;
    private Runnable pendingPlay = null, countdown = null;
    private TextView waitPill = null;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        loadHub(this);
        if (!configured()) {
            startActivity(new Intent(this, SetupActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            finish();
            return;
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        WebView.setWebContentsDebuggingEnabled(true);
        trimArt();
        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#08090A"));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (!LOCAL_HOST.equals(u.getHost())) return null;
                String p = u.getEncodedPath();
                if (p != null && p.startsWith("/hub/")) return hubProxy(u, req);
                return local(u);
            }
        });
        web.setWebChromeClient(new WebChromeClient() {

            @Override
            public boolean onConsoleMessage(android.webkit.ConsoleMessage m) {
                String t = m.message();
                return t != null && t.startsWith("Mixed Content");
            }

            @Override
            public void onPermissionRequest(android.webkit.PermissionRequest r) {
                if (r.getOrigin() != null && LOCAL_HOST.equals(r.getOrigin().getHost())) {
                    for (String res : r.getResources()) if (android.webkit.PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID.equals(res)) { r.grant(new String[] { res }); return; }
                }
                r.deny();
            }
        });
        web.addJavascriptInterface(new Bridge(), "RetunedNative");
        web.setFocusable(true);
        web.setFocusableInTouchMode(true);
        setContentView(web);
        currentUrl = startUrl(getIntent());
        web.loadUrl(currentUrl);
        BoxGuard.start(this);   // also runs when the HOME button service isn't switched on
        pickHub();

        android.content.IntentFilter sf = new android.content.IntentFilter(Intent.ACTION_SCREEN_OFF); sf.addAction(Intent.ACTION_SCREEN_ON);
        registerReceiver(new android.content.BroadcastReceiver() {
            @Override public void onReceive(android.content.Context c, Intent i) {
                if (Intent.ACTION_SCREEN_OFF.equals(i.getAction())) { screenOffAt = System.currentTimeMillis(); lastOffAt = screenOffAt; tvOff(); return; }

                long now = System.currentTimeMillis();
                if (lastOffAt > 0 && now - lastOffAt < 4000 && now - lastGuardAt > 60_000L) {
                    lastGuardAt = now;
                    main.postDelayed(() -> {
                        try {
                            android.app.admin.DevicePolicyManager dpm = getSystemService(android.app.admin.DevicePolicyManager.class);
                            android.content.ComponentName adm = new android.content.ComponentName(MainActivity.this, SleepAdmin.class);
                            if (dpm.isAdminActive(adm)) { Log.i(TAG, "Woken " + (System.currentTimeMillis() - lastOffAt) + " ms after sleep - back to sleep"); dpm.lockNow(); }
                            else Log.w(TAG, "Woken straight after sleep but SleepAdmin is not active");
                        } catch (Exception e) { Log.w(TAG, "Re-sleep failed", e); }
                    }, 600);
                }
                if (screenOffAt > 0 && System.currentTimeMillis() - screenOffAt >= 5 * 60_000L) {
                    screenOffAt = 0;
                    main.postDelayed(() -> { if (inForeground && web != null) web.evaluateJavascript("window.__retunedWake && window.__retunedWake()", null); }, 1200);
                }
            }
        }, sf);
        try {
            getSystemService(android.net.ConnectivityManager.class).registerDefaultNetworkCallback(new android.net.ConnectivityManager.NetworkCallback() {
                @Override public void onAvailable(android.net.Network n) { main.postDelayed(MainActivity.this::pickHub, 4000); }
                @Override public void onLinkPropertiesChanged(android.net.Network n, android.net.LinkProperties lp) { main.removeCallbacks(rePick); main.postDelayed(rePick, 4000); }
            });
        } catch (Exception e) { Log.w(TAG, "network callback", e); }
        main.postDelayed(hubWatch, 60_000L);
        web.requestFocus();
        immersive();
        pinRefresh();
        getSystemService(android.hardware.display.DisplayManager.class).registerDisplayListener(new android.hardware.display.DisplayManager.DisplayListener() {
            @Override public void onDisplayAdded(int id) { }
            @Override public void onDisplayRemoved(int id) { }
            @Override public void onDisplayChanged(int id) { pinRefresh(); }
        }, main);
        try { startForegroundService(new Intent(this, DoorbellService.class)); } catch (Exception e) { Log.w(TAG, "doorbell service", e); }
    }

    private final Runnable rePick = this::pickHub;

    private final Runnable hubWatch = new Runnable() {
        @Override public void run() {
            final String h = hub;
            new Thread(() -> { if (!reachable(h, 4000)) pickHub(); }, "hub-watch").start();
            main.postDelayed(this, 60_000L);
        }
    };
    private long screenOffAt = 0, lastOffAt = 0, lastGuardAt = 0;

    private void tvOff() {
        try { if (web != null) web.evaluateJavascript("window.__retunedSleep && window.__retunedSleep()", null); } catch (Exception e) { Log.w(TAG, "sleep js", e); }
        try { LivePip.closePip(this); } catch (Exception e) { Log.w(TAG, "pip", e); }
        clearTurnOn();
        if (!inForeground) {
            try { startActivity(new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)); }
            catch (Exception e) { Log.w(TAG, "front", e); }
        }
        main.postDelayed(() -> {
            try {
                android.app.ActivityManager am = getSystemService(android.app.ActivityManager.class);
                android.content.pm.PackageManager pm = getPackageManager();
                Intent h = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME);
                java.util.Set<String> keep = new java.util.HashSet<>();
                for (android.content.pm.ResolveInfo r : pm.queryIntentActivities(h, 0)) keep.add(r.activityInfo.packageName);
                keep.add(getPackageName()); keep.add("com.tailscale.ipn"); keep.add("uk.retuned.adbkeeper");
                Intent l = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LEANBACK_LAUNCHER);
                int n = 0;
                for (android.content.pm.ResolveInfo r : pm.queryIntentActivities(l, 0)) {
                    String p = r.activityInfo.packageName;
                    if (keep.contains(p)) continue;
                    am.killBackgroundProcesses(p); n++;
                }
                Log.i(TAG, "tvOff: home + killed background apps (" + n + " checked)");
            } catch (Exception e) { Log.w(TAG, "kill", e); }
        }, 3000);
    }
    static boolean reachable(String base, int ms) {
        try {
            java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(base + "/api/reminders").openConnection();
            c.setConnectTimeout(ms); c.setReadTimeout(ms); int code = c.getResponseCode(); c.disconnect(); return code == 200;
        } catch (Exception e) { return false; }
    }

    private final Runnable hubRetry = this::pickHub;
    void pickHub() {
        new Thread(() -> {
            String want = reachable(homeHub, 1500) ? homeHub : !AWAY_HUB.isEmpty() && reachable(AWAY_HUB, 5000) ? AWAY_HUB : null;
            main.removeCallbacks(hubRetry);
            // neither answered (a VPN can take 2 minutes after a cold start): keep looking until one does
            if (want == null) { if (!isDestroyed()) main.postDelayed(hubRetry, 6000); return; }
            if (want.equals(hub)) return;
            away = AWAY_HUB.equals(want);
            Log.i(TAG, "hub -> " + want + (away ? " (away, over Tailscale)" : " (home)"));
            main.post(() -> {
                hub = want;
                String u = currentUrl;
                if (u != null && u.startsWith(LOCAL)) currentUrl = LOCAL + "?room=" + Uri.encode(room) + "&hub=" + Uri.encode(hub);
                else currentUrl = hub + "/?room=" + Uri.encode(room);
                web.loadUrl(currentUrl);
            });
        }, "hub-pick").start();
    }

    static Display.Mode pick60(Display d) {
        Display.Mode cur = d.getMode(), best = null;
        for (Display.Mode m : d.getSupportedModes()) {
            if (m.getPhysicalWidth() != cur.getPhysicalWidth() || m.getPhysicalHeight() != cur.getPhysicalHeight()) continue;
            float r = m.getRefreshRate();
            if (Math.abs(r - 60f) < 0.05f) return m;
            if (best == null && Math.abs(r - 59.94f) < 0.05f) best = m;
        }
        return best != null ? best : cur;
    }
    private void pinRefresh() {
        try {
            Display d = getDisplay(); if (d == null) return;
            Display.Mode m = pick60(d);
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            if (lp.preferredDisplayModeId == m.getModeId()) return;
            lp.preferredDisplayModeId = m.getModeId();
            lp.preferredRefreshRate = m.getRefreshRate();
            getWindow().setAttributes(lp);
            Log.i(TAG, "display pinned to mode " + m.getModeId() + " " + m.getPhysicalWidth() + "x" + m.getPhysicalHeight() + "@" + m.getRefreshRate());
        } catch (Exception e) { Log.w(TAG, "pinRefresh", e); }
    }

    void wakeScreen() {
        try { if (android.os.Build.VERSION.SDK_INT >= 27) { setTurnScreenOn(true); setShowWhenLocked(true); } } catch (Exception ignored) { }
        try {
            android.os.PowerManager pm = (android.os.PowerManager) getSystemService(POWER_SERVICE);
            if (pm != null && !pm.isInteractive()) {
                @SuppressWarnings("deprecation") android.os.PowerManager.WakeLock wl = pm.newWakeLock(
                    android.os.PowerManager.SCREEN_BRIGHT_WAKE_LOCK | android.os.PowerManager.ACQUIRE_CAUSES_WAKEUP, "retuned:tvplay");
                wl.acquire(10_000);
                Log.i(TAG, "tv-play: screen was off - woke the box");
            }
        } catch (Exception e) { Log.w(TAG, "wakeScreen", e); }

        main.postDelayed(this::clearTurnOn, 15_000);
    }

    private void clearTurnOn() {
        try { if (android.os.Build.VERSION.SDK_INT >= 27) { setTurnScreenOn(false); setShowWhenLocked(false); } } catch (Exception ignored) { }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (intent.getStringExtra("url") != null || intent.getStringExtra("hub") != null || intent.getStringExtra("room") != null) {
            currentUrl = startUrl(intent); web.loadUrl(currentUrl);
        }
        if (intent.getBooleanExtra("home", false)) sendKey("home");
        if (intent.hasExtra("livepip")) LivePip.setEnabled(this, intent.getBooleanExtra("livepip", false));
        if (intent.getBooleanExtra("channels", false) && web != null)
            web.evaluateJavascript("window.__retunedChannels && window.__retunedChannels()", null);
        if (intent.getBooleanExtra("testpip", false)) main.postDelayed(() -> LivePip.press(getApplicationContext()), 300);
        final int mic = intent.getIntExtra("mictest", 0);
        if (mic > 0) MicTest.run(this, mic, intent.getBooleanExtra("micbuiltin", false));
        if (intent.getBooleanExtra("testpop", false)) {
            try { startForegroundService(new Intent(this, DoorbellService.class).putExtra("testpop", true)); } catch (Exception e) { Log.w(TAG, "testpop", e); }
        }
        final int talk = intent.getIntExtra("talktest", 0);
        if (talk > 0) {
            TalkBack.start(this, hub, "front-door", (state, detail) -> Log.i(TalkBack.TAG, "state " + state + (detail == null ? "" : " " + detail)));
            main.postDelayed(TalkBack::stop, Math.min(talk, 20) * 1000L);
        }
        final String podcast = intent.getStringExtra("podcast");
        if (podcast != null && web != null) web.evaluateJavascript("window.__retunedPodcast && window.__retunedPodcast(" + org.json.JSONObject.quote(podcast) + ")", null);
        final String tvplay = intent.getStringExtra("tvplay");
        if (tvplay != null || intent.getStringExtra("ytplay") != null) wakeScreen();
        if (tvplay != null) main.postDelayed(() -> web.evaluateJavascript("window.__retunedTvPlay && window.__retunedTvPlay(" + org.json.JSONObject.quote(tvplay) + ")", null), 400);
        final String ytplay = intent.getStringExtra("ytplay");
        if (ytplay != null) main.postDelayed(() -> web.evaluateJavascript("window.__retunedYtPlay && window.__retunedYtPlay(" + org.json.JSONObject.quote(ytplay) + ")", null), 300);
        final String watch = intent.getStringExtra("watch");
        if (watch != null) main.postDelayed(() -> web.evaluateJavascript("window.__retunedWatch && window.__retunedWatch(" + org.json.JSONObject.quote(watch) + ")", null), 300);
        final String cam = intent.getStringExtra("camera");
        if (cam != null) main.postDelayed(() -> web.evaluateJavascript("window.__retunedOpenCamera && window.__retunedOpenCamera('" + cam.replace("'", "") + "')", null), 300);
    }

    private static java.lang.ref.WeakReference<MainActivity> self = new java.lang.ref.WeakReference<>(null);
    /** Tells the page that the hub has been out of reach for 2 minutes, or that it is back. */
    static void tellOffline(final boolean off) {
        final MainActivity a = self.get(); if (a == null || a.web == null) return;
        a.main.post(() -> { if (inForeground) a.web.evaluateJavascript("window.__retunedOffline && window.__retunedOffline(" + off + ")", null); });
    }

    @Override
    protected void onResume() {
        super.onResume(); inForeground = true; immersive(); web.onResume();
        self = new java.lang.ref.WeakReference<>(this);
        HomeKeyService.allowLauncherUntil = 0;
        if (BoxGuard.offline) main.postDelayed(() -> { if (BoxGuard.offline) tellOffline(true); }, 3000); else tellOffline(false);
        HomeKeyGuard.ensure(this, "resume");
        web.evaluateJavascript("window.__retunedResume && window.__retunedResume()", null);
        if (pendingPlay != null) {
            main.removeCallbacks(pendingPlay); pendingPlay = null;
            Log.i(TAG, "plex play cancelled (back in [re]tuned before it was sent)");
        }
        hideWait();
    }

    private void showWait(final long sendAt) {
        hideWait();
        try {
            waitPill = new TextView(this);
            waitPill.setTextColor(Color.WHITE);
            waitPill.setTextSize(22);
            waitPill.setPadding(56, 26, 56, 26);
            GradientDrawable bg = new GradientDrawable();
            bg.setColor(Color.parseColor("#E6101214")); bg.setCornerRadius(60); bg.setStroke(3, Color.parseColor("#E5482D"));
            waitPill.setBackground(bg);
            WindowManager.LayoutParams lp = new WindowManager.LayoutParams(
                    WindowManager.LayoutParams.WRAP_CONTENT, WindowManager.LayoutParams.WRAP_CONTENT,
                    WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                    WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE,
                    PixelFormat.TRANSLUCENT);
            lp.gravity = Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL; lp.y = 90;
            getSystemService(WindowManager.class).addView(waitPill, lp);
            countdown = new Runnable() { public void run() {
                if (waitPill == null) return;
                long left = Math.max(0, (sendAt - SystemClock.elapsedRealtime() + 999) / 1000);
                waitPill.setText(left > 0 ? "[re]tuned · Plex is connecting – playing in " + left + "s" : "[re]tuned · Starting playback…");
                main.postDelayed(this, 250);
            }};
            countdown.run();
        } catch (Exception e) { Log.w(TAG, "wait pill", e); waitPill = null; }
    }

    private void hideWait() {
        if (countdown != null) { main.removeCallbacks(countdown); countdown = null; }
        if (waitPill != null) { try { getSystemService(WindowManager.class).removeView(waitPill); } catch (Exception ignored) { } waitPill = null; }
    }

    @Override
    protected void onPause() {
        super.onPause(); inForeground = false;
        web.evaluateJavascript("window.__retunedPause && window.__retunedPause()", null);
        web.onPause();
    }

    private void immersive() {
        WindowInsetsController c = getWindow().getInsetsController();
        if (c != null) {
            c.hide(WindowInsets.Type.systemBars());
            c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        }
    }

    private void sendKey(String k) {
        web.evaluateJavascript("window.__retunedKey && window.__retunedKey('" + k + "')", null);
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        String k = null;
        switch (e.getKeyCode()) {
            case KeyEvent.KEYCODE_BACK: k = "back"; break;
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE: case KeyEvent.KEYCODE_MEDIA_PLAY: case KeyEvent.KEYCODE_MEDIA_PAUSE: k = "playpause"; break;
            case KeyEvent.KEYCODE_CHANNEL_UP: k = "chup"; break;
            case KeyEvent.KEYCODE_CHANNEL_DOWN: k = "chdown"; break;
        }
        if (k != null) {
            if (e.getAction() == KeyEvent.ACTION_DOWN && e.getRepeatCount() == 0) sendKey(k);
            return true;
        }
        return super.dispatchKeyEvent(e);
    }

    private boolean launch(String pkg) {
        pkg = resolve(this, pkg);
        PackageManager pm = getPackageManager();
        Intent i = pm.getLeanbackLaunchIntentForPackage(pkg);
        if (i == null) i = pm.getLaunchIntentForPackage(pkg);
        if (i == null) return false;
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        startActivity(i);
        return true;
    }

    private String banner(String pkg, int w, int h) {
        pkg = resolve(this, pkg);
        try {
            PackageManager pm = getPackageManager();
            ApplicationInfo ai = pm.getApplicationInfo(pkg, 0);
            Resources res = pm.getResourcesForApplication(ai);
            int resId = ai.banner;
            if (resId == 0) {
                Intent li = pm.getLeanbackLaunchIntentForPackage(pkg);
                if (li != null && li.getComponent() != null) resId = pm.getActivityInfo(li.getComponent(), 0).banner;
            }
            Drawable d = null;
            if (resId != 0) d = res.getDrawableForDensity(resId, DisplayMetrics.DENSITY_XXXHIGH, null);
            boolean isIcon = false;
            if (d == null) { d = pm.getApplicationIcon(ai); isIcon = true; }
            Bitmap bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
            Canvas c = new Canvas(bmp);
            if (isIcon) {
                c.drawColor(Color.parseColor("#121416"));
                int s = (int) (h * 0.62f);
                d.setBounds((w - s) / 2, (h - s) / 2, (w + s) / 2, (h + s) / 2);
            } else d.setBounds(0, 0, w, h);
            d.draw(c);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            bmp.compress(Bitmap.CompressFormat.PNG, 100, out);
            return "data:image/png;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
        } catch (Exception e) { Log.w(TAG, "banner " + pkg + ": " + e.getMessage()); return ""; }
    }

    static String resolve(android.content.Context c, String pkg) {
        if (pkg == null || installed(c, pkg)) return pkg;
        if ("bbc.iplayer.android".equals(pkg))
            for (String alt : new String[] { "com.nvidia.bbciplayer", "uk.co.freeview.bbc" }) if (installed(c, alt)) return alt;
        return pkg;
    }

    static boolean installed(android.content.Context c, String pkg) {
        return c.getPackageManager().getLeanbackLaunchIntentForPackage(pkg) != null || c.getPackageManager().getLaunchIntentForPackage(pkg) != null;
    }
    static boolean sendYouTube(final android.content.Context c, final String csvIds, String pkgIn, final boolean append) {

        if (!installed(c, pkgIn)) for (String alt : new String[] { "org.smarttube.beta", "org.smarttube.stable" }) if (installed(c, alt)) { pkgIn = alt; break; }
        final String pkg = pkgIn;
        if (!installed(c, pkg)) return false;
        final String[] ids = csvIds.split(",");
        int valid = 0; for (String x : ids) if (x.trim().split("@")[0].matches("[A-Za-z0-9_-]{11}")) valid++;
        QueueWatch.arm(pkg, valid, append);
        final Handler h = new Handler(android.os.Looper.getMainLooper());
        h.post(() -> {
            long t = 0;
            for (int n = 0; n < ids.length; n++) {
                final String[] parts = ids[n].trim().split("@");
                final String id = parts[0];
                final String at = parts.length > 1 && parts[1].matches("\\d{1,6}") ? "?t=" + parts[1] : "";
                if (!id.matches("[\\w-]{11}")) continue;
                final boolean queue = append || n > 0;
                if (n == 1 && !append) t = 7000; else if (n > 1) t += 1200;
                h.postDelayed(() -> {
                    try {
                        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse("https://youtu.be/" + id + at));
                        i.setPackage(pkg);
                        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        if (queue) i.putExtra("add_to_queue", true);
                        c.startActivity(i);
                        Log.i(TAG, "youtube " + (queue ? "queued " : "play ") + id);
                    } catch (Exception ex) { Log.w(TAG, "youtube " + id, ex); }
                }, t);
            }
        });
        return true;
    }

    private class Bridge {

        @JavascriptInterface
        public boolean inForeground() {
            android.os.PowerManager pm = (android.os.PowerManager) getSystemService(POWER_SERVICE);
            return inForeground && (pm == null || pm.isInteractive());
        }

        @JavascriptInterface
        public boolean launchApp(final String pkgIn) {
            try {
                final String pkg = resolve(MainActivity.this, pkgIn);
                main.post(() -> { try { launch(pkg); } catch (Exception ex) { Log.w(TAG, "launch " + pkg, ex); } });
                return getPackageManager().getLeanbackLaunchIntentForPackage(pkg) != null || getPackageManager().getLaunchIntentForPackage(pkg) != null;
            } catch (Exception ex) { return false; }
        }

        @JavascriptInterface
        public void playPlex(final String uri, final String pkg, final int coldMs, final int warmMs) {
            final boolean warm = SystemClock.elapsedRealtime() - plexLaunchedAt < 20 * 60 * 1000 && plexLaunchedAt > 0;
            main.post(() -> {
                if (pendingPlay != null) main.removeCallbacks(pendingPlay);
                launch(pkg);
                plexLaunchedAt = SystemClock.elapsedRealtime();
                final long delay = warm ? warmMs : coldMs;
                pendingPlay = () -> {
                    pendingPlay = null;
                    try {
                        Intent v = new Intent(Intent.ACTION_VIEW, Uri.parse(uri));
                        v.setPackage(pkg);
                        v.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(v);
                        Log.i(TAG, "plex play sent (" + (warm ? "warm" : "cold") + "): " + uri);
                    } catch (Exception ex) { Log.w(TAG, "plex play failed", ex); }
                    main.postDelayed(() -> hideWait(), 4000);
                };
                main.postDelayed(pendingPlay, delay);
                main.postDelayed(() -> { if (pendingPlay != null) showWait(SystemClock.elapsedRealtime() + delay - 600); }, 600);
            });
        }

        @JavascriptInterface
        public String appBanner(String pkg, int w, int h) { return banner(pkg, Math.max(64, Math.min(w, 1280)), Math.max(36, Math.min(h, 720))); }

        @JavascriptInterface
        public boolean isInstalled(String pkg) {
            try { getPackageManager().getPackageInfo(resolve(MainActivity.this, pkg), 0); return true; } catch (Exception e) { return false; }
        }

        @JavascriptInterface
        public boolean openUrl(final String url, final String target) {

            final android.content.ComponentName cn = target.contains("/") ? android.content.ComponentName.unflattenFromString(target) : null;
            final String pkg = cn != null ? cn.getPackageName() : target;
            if (getPackageManager().getLeanbackLaunchIntentForPackage(pkg) == null && getPackageManager().getLaunchIntentForPackage(pkg) == null) {

                final String alt = resolve(MainActivity.this, pkg);
                if (alt.equals(pkg) || !installed(MainActivity.this, alt)) return false;

                final boolean sameWrapper = "com.nvidia.bbciplayer".equals(alt) && url != null && !url.isEmpty();
                main.post(() -> {
                    try {
                        if (!sameWrapper) { launch(alt); return; }
                        Intent i = new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(url));
                        i.setPackage(alt);
                        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                        startActivity(i);
                    } catch (Exception ex) { Log.w(TAG, "fallback " + alt, ex); try { launch(alt); } catch (Exception ignored) { } }
                });
                return true;
            }
            main.post(() -> {
                try {
                    if (url == null || url.isEmpty()) { launch(pkg); return; }

                    java.util.regex.Matcher nf = java.util.regex.Pattern.compile("netflix\\.com/(?:[a-z-]+/)?(?:title|watch)/(\\d+)").matcher(url);
                    if ("com.netflix.ninja".equals(pkg) && nf.find()) {

                        Intent n = new Intent(Intent.ACTION_VIEW, android.net.Uri.parse("https://www.netflix.com/title/" + nf.group(1) + "?source_type=4"));
                        n.setComponent(new android.content.ComponentName("com.netflix.ninja", "com.netflix.ninja.MainActivity"));
                        n.setFlags(0x10808000);
                        n.putExtra("source_type", "4");
                        startActivity(n);
                        return;
                    }
                    Intent i = new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(url));
                    if (cn != null) i.setComponent(cn); else i.setPackage(pkg);
                    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                    startActivity(i);
                } catch (Exception ex) { Log.w(TAG, "openUrl " + url, ex); try { launch(pkg); } catch (Exception ignored) {} }
            });
            return true;
        }

        @JavascriptInterface
        public boolean playYouTube(final String csvIds, final String pkg, final boolean append) {
            return sendYouTube(MainActivity.this, csvIds, pkg, append);
        }

        @JavascriptInterface
        public boolean startIntent(final String spec) {
            try {
                final org.json.JSONObject j = new org.json.JSONObject(spec);
                final android.content.ComponentName cn = android.content.ComponentName.unflattenFromString(j.getString("component"));
                if (cn == null) return false;
                try { getPackageManager().getPackageInfo(cn.getPackageName(), 0); } catch (PackageManager.NameNotFoundException e) { return false; }
                final Intent i = new Intent(j.optString("action", Intent.ACTION_MAIN));
                i.setComponent(cn);
                if (j.has("data")) i.setData(Uri.parse(j.getString("data")));
                final org.json.JSONObject ex = j.optJSONObject("extras");
                if (ex != null) { java.util.Iterator<String> it = ex.keys(); while (it.hasNext()) { String k = it.next(); i.putExtra(k, ex.getString(k)); } }
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | (j.optBoolean("clearTask", false) ? Intent.FLAG_ACTIVITY_CLEAR_TASK : 0));
                main.post(() -> { try { startActivity(i); } catch (Exception e) { Log.w(TAG, "startIntent " + spec, e); } });
                return true;
            } catch (Exception e) { Log.w(TAG, "startIntent bad spec " + spec, e); return false; }
        }

        @JavascriptInterface
        public String version() { return "retuned-shell " + BuildConfig.VERSION_NAME; }

        @JavascriptInterface
        public int versionCode() { return BuildConfig.VERSION_CODE; }
        @JavascriptInterface
        public String versionName() { return BuildConfig.VERSION_NAME; }

        @JavascriptInterface
        public void prefetchUpdate(final String url, final int vc) { new Thread(() -> Updater.prefetch(MainActivity.this, url, vc), "retuned-prefetch").start(); }
        @JavascriptInterface
        public boolean updateReady(int vc) { return Updater.ready(MainActivity.this, vc); }
        @JavascriptInterface
        public void installUpdate(final int vc) { new Thread(() -> Updater.install(MainActivity.this, vc), "retuned-update").start(); }

        @JavascriptInterface
        public boolean livePip() { return LivePip.enabled(MainActivity.this); }
        @JavascriptInterface
        public void setLivePip(boolean on) { LivePip.setEnabled(MainActivity.this, on); }

        @JavascriptInterface
        public void setRoom(String r) { saveRoom(MainActivity.this, r); }

        /** True while the hub has been out of reach for 2 minutes or more (the page asks after it loads). */
        @JavascriptInterface
        public boolean hubOffline() { return BoxGuard.offline; }
        /** "Try again": look for the hub now, at its home and away address. */
        @JavascriptInterface
        public void findHub() { pickHub(); }

        /** Android's own screens: "apps" = the full app list, "wifi" = network settings, anything else = settings. */
        @JavascriptInterface
        public boolean openSettings(String what) {
            String[] acts = "apps".equals(what) ? new String[] { "android.settings.MANAGE_ALL_APPLICATIONS_SETTINGS", "android.settings.MANAGE_APPLICATIONS_SETTINGS", "android.settings.SETTINGS" }
                : "wifi".equals(what) ? new String[] { "android.settings.WIFI_SETTINGS", "android.settings.SETTINGS" }
                : new String[] { "android.settings.SETTINGS" };
            for (String a : acts) {
                try { startActivity(new Intent(a).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); return true; } catch (Exception e) { Log.w(TAG, a + ": " + e); }
            }
            return false;
        }

        /** The TV's own home screen, until HOME is pressed. */
        @JavascriptInterface
        public boolean stockHome() {
            try {
                Intent home = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME);
                for (android.content.pm.ResolveInfo r : getPackageManager().queryIntentActivities(home, 0)) {
                    String p = r.activityInfo.packageName;
                    if (p.equals(getPackageName()) || p.contains("settings")) continue;
                    HomeKeyService.allowLauncherUntil = System.currentTimeMillis() + 2 * 3600_000L;
                    startActivity(new Intent(home).setClassName(p, r.activityInfo.name).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                    return true;
                }
            } catch (Exception e) { Log.w(TAG, "stockHome", e); }
            HomeKeyService.allowLauncherUntil = 0;
            return false;
        }

        @JavascriptInterface
        public void openSetup() { main.post(() -> startActivity(new Intent(MainActivity.this, SetupActivity.class))); }

        @JavascriptInterface
        public void setPipMap(String json) { LivePip.setPipMap(MainActivity.this, json); }

        @JavascriptInterface
        public void setRingEnabled(boolean on) { RingWatch.setEnabled(MainActivity.this, on); }
        @JavascriptInterface
        public String ringStatus() { return RingClient.status(MainActivity.this).toString(); }
        @JavascriptInterface
        public String ringLogin(String email, String password, String code) { return RingClient.login(MainActivity.this, email, password, code).toString(); }
        @JavascriptInterface
        public void ringSignOut() { RingClient.signOut(MainActivity.this); }
        @JavascriptInterface
        public String ringSnapshot(String id) {
            try { byte[] b = RingClient.snapshot(MainActivity.this, id); return b == null ? "" : "data:image/jpeg;base64," + android.util.Base64.encodeToString(b, android.util.Base64.NO_WRAP); }
            catch (Exception e) { Log.w(TAG, "ring snapshot", e); return ""; }
        }
        @JavascriptInterface
        public void ringPip(String id) { LivePip.ring(MainActivity.this, id == null || id.isEmpty() ? null : id, false); }
    }
}
