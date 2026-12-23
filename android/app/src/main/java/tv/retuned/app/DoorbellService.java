package tv.retuned.app;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.net.Uri;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.provider.Settings;
import android.util.Log;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.WindowManager;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;

public class DoorbellService extends Service {
    private static final String TAG = "RetunedDoorbell";
    private static final String CH = "retuned-watch";
    private final Handler main = new Handler(Looper.getMainLooper());
    private volatile boolean running = false;
    private long cursor = 0;
    private FrameLayout overlay;
    private WebView overlayWeb;
    private final Runnable autoClose = this::closeOverlay;

    static String hubBase(String pageUrl) {
        try { Uri u = Uri.parse(pageUrl); return u.getScheme() + "://" + u.getAuthority(); } catch (Exception e) { return "http://192.168.1.10:4600"; }
    }

    @Override public IBinder onBind(Intent i) { return null; }

    static volatile DoorbellService self;

    static void dismissOverlay() { final DoorbellService s = self; if (s != null) s.main.post(s::closeOverlay); }

    static boolean micKey(boolean down) {
        final DoorbellService s = self;
        if (s == null || s.overlay == null || !"front-door".equals(s.overlayCam) || MicTest.usbMic(s) == null) return false;
        s.main.post(() -> {
            if (down) { if (!s.talkStarted && !TalkBack.running()) { s.main.removeCallbacks(s.holdToTalk); s.holdToTalk.run(); } }
            else { s.main.removeCallbacks(s.holdToTalk); TalkBack.stop(); s.talkStarted = false; }
        });
        return true;
    }

    static final boolean MIC_BUTTON = android.os.Build.MODEL != null && android.os.Build.MODEL.toUpperCase().contains("SHIELD");
    static final String HOLD_HINT = MIC_BUTTON ? "Hold the mic button to talk" : "Hold OK to talk";

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        self = this;
        NotificationManager nm = getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel(CH, "[re]tuned doorbell watch", NotificationManager.IMPORTANCE_MIN));
        Notification n = new Notification.Builder(this, CH).setContentTitle("[re]tuned").setContentText("Watching for the doorbell")
            .setSmallIcon(android.R.drawable.ic_menu_view).build();
        startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        MainActivity.room = MainActivity.savedRoom(this);
        if (!running) { running = true; new Thread(this::loop, "doorbell-poll").start(); }
        HomeKeyGuard.watch(this);
        if (RingWatch.enabled(this)) RingWatch.start(this);

        if (intent != null && intent.getBooleanExtra("testpop", false)) main.post(() -> showOverlay("front-door", "person", null));
        return START_STICKY;
    }

    @Override public void onDestroy() { self = null; running = false; main.post(this::closeOverlay); super.onDestroy(); }

    private String hub() { return MainActivity.hub; }

    private String get(String url) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(3000); c.setReadTimeout(5000);
        try (BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream()))) {
            StringBuilder sb = new StringBuilder(); String l; while ((l = r.readLine()) != null) sb.append(l); return sb.toString();
        } finally { c.disconnect(); }
    }

    private void loop() {
        boolean primed = false;
        while (running) {
            if (hub().isEmpty()) { MainActivity.loadHub(this); if (hub().isEmpty()) { try { Thread.sleep(10000); } catch (InterruptedException ie) { return; } continue; } }
            try {

                JSONObject j = new JSONObject(get(hub() + "/api/events/since?room=" + Uri.encode(MainActivity.room) + (primed ? "&seq=" + cursor : "")));
                long seq = j.optLong("seq", cursor);
                if (primed) {
                    JSONArray evs = j.optJSONArray("events");
                    for (int i = 0; evs != null && i < evs.length(); i++) {
                        JSONObject ev = evs.getJSONObject(i);
                        final String type = ev.optString("type"), cam = ev.optString("cameraId"), seen = ev.optString("seenOn", "");

                        boolean screenOn = getSystemService(android.os.PowerManager.class).isInteractive();

                        if ("reminder".equals(type) && screenOn) {
                            final String rid = ev.optString("reminderId"), ch = ev.optString("channelId");
                            Log.i(TAG, "reminder " + ev.optString("title") + " -> overlay");
                            main.post(() -> showReminder(rid, ch));
                        }

                        if ("podcast-play".equals(type) && MainActivity.room.equals(ev.optString("room")) && screenOn) {
                            final String js = ev.toString();
                            Log.i(TAG, "podcast hand-off -> [re]tuned");
                            main.post(() -> {
                                Intent pi = new Intent(DoorbellService.this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
                                pi.putExtra("podcast", js);
                                try { startActivity(pi); } catch (Exception e) { Log.w(TAG, "podcast front", e); }
                            });
                        }

                        if ("tv-play".equals(type) && MainActivity.room.equals(ev.optString("room"))) {
                            final String js = ev.toString();
                            Log.i(TAG, "tv-play " + ev.optString("kind") + " " + ev.optString("title"));
                            main.post(() -> {
                                Intent ti = new Intent(DoorbellService.this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
                                ti.putExtra("tvplay", js);
                                try { startActivity(ti); } catch (Exception e) { Log.w(TAG, "tv-play front", e); }
                            });
                        }

                        if ("youtube-play".equals(type) && MainActivity.room.equals(ev.optString("room"))) {
                            JSONArray ids = ev.optJSONArray("ids");
                            StringBuilder csv = new StringBuilder();
                            for (int k = 0; ids != null && k < ids.length(); k++) { if (k > 0) csv.append(','); csv.append(ids.optString(k)); }
                            if (ev.optInt("startSec", 0) > 0 && ids != null && ids.length() == 1) csv.append('@').append(ev.optInt("startSec"));
                            Log.i(TAG, "youtube from phone -> SmartTube (" + csv + ")");
                            if ("retuned".equals(ev.optString("via"))) {
                                final String yjs = ev.toString();
                                main.post(() -> {
                                    Intent yi = new Intent(DoorbellService.this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
                                    yi.putExtra("ytplay", yjs);
                                    try { startActivity(yi); } catch (Exception e) { Log.w(TAG, "ytplay front", e); }
                                });
                            } else if (csv.length() > 0) MainActivity.sendYouTube(DoorbellService.this, csv.toString(), "org.smarttube.beta", ev.optBoolean("append", false));
                        }

                        if ("find-ready".equals(type) && MainActivity.room.equals(ev.optString("room")) && screenOn) {
                            final String fjs = ev.toString(), ft = ev.optString("title");
                            Log.i(TAG, "find-ready " + ft);
                            main.post(() -> showFindReady(ft, fjs));
                        }
                        if (("doorbell".equals(type) || "person".equals(type)) && !MainActivity.inForeground && screenOn) {
                            Log.i(TAG, type + " on " + cam + " -> overlay");
                            main.post(() -> showOverlay(cam, type, seen));
                        }
                    }
                }
                if (seq < cursor) Log.i(TAG, "hub restarted, cursor reset");
                cursor = seq; primed = true;
            } catch (Exception e) { Log.w(TAG, "poll: " + e.getMessage()); }
            try { Thread.sleep(1000); } catch (InterruptedException ignored) { }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void showOverlay(String cam, String type, String seen) {
        if (!Settings.canDrawOverlays(this)) { Log.w(TAG, "no overlay permission"); return; }
        closeOverlay();
        WindowManager wm = getSystemService(WindowManager.class);
        int w = 720, h = 470;

        if ("front-door".equals(cam)) { w = 480; h = 640 + 52; }
        w += 32; h += 36;
        WindowManager.LayoutParams lp = new WindowManager.LayoutParams(w, h, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN, PixelFormat.TRANSLUCENT);
        lp.gravity = Gravity.BOTTOM | Gravity.END; lp.x = 82; lp.y = 40;

        try { android.view.Display d = wm.getDefaultDisplay(); lp.preferredDisplayModeId = d.getMode().getModeId(); } catch (Exception ignored) { }
        overlay = new FrameLayout(this) {
            @Override public boolean dispatchKeyEvent(KeyEvent e) {
                int k = e.getKeyCode();
                boolean ok = k == KeyEvent.KEYCODE_DPAD_CENTER || k == KeyEvent.KEYCODE_ENTER;

                if (ok && e.getAction() == KeyEvent.ACTION_DOWN) {
                    if (e.getRepeatCount() == 0) { talkStarted = false; main.postDelayed(holdToTalk, 450); }
                    return true;
                }
                if (e.getAction() != KeyEvent.ACTION_UP) return true;
                if (ok && (talkStarted || TalkBack.running())) {
                    main.removeCallbacks(holdToTalk); TalkBack.stop(); talkStarted = false;
                    return true;
                }
                main.removeCallbacks(holdToTalk);
                if (k == KeyEvent.KEYCODE_BACK) { closeOverlay(); return true; }
                if (ok) {
                    closeOverlay();
                    Intent i = new Intent(DoorbellService.this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
                    i.putExtra("camera", cam);
                    startActivity(i);
                    return true;
                }
                closeOverlay();
                return true;
            }
        };
        overlay.setBackgroundColor(Color.TRANSPARENT);
        overlayWeb = new WebView(this);
        WebSettings s = overlayWeb.getSettings();
        s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setMediaPlaybackRequiresUserGesture(false);
        overlayCam = cam;
        final boolean canTalk = "front-door".equals(cam) && MicTest.usbMic(this) != null;
        overlayWeb.setWebViewClient(new WebViewClient() {
            @Override public void onPageFinished(WebView v, String url) { if (canTalk) main.postDelayed(() -> talkHint(), 600); }
        });
        overlayWeb.setBackgroundColor(Color.TRANSPARENT);
        overlay.addView(overlayWeb, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        overlay.setFocusable(true); overlay.setFocusableInTouchMode(true);
        overlayWeb.setFocusable(false);
        overlayWeb.loadUrl(hub() + "/?pip=" + Uri.encode(cam) + "&kind=" + type + (seen == null || seen.isEmpty() || "null".equals(seen) ? "" : "&seen=" + Uri.encode(seen)));
        try { wm.addView(overlay, lp); overlay.requestFocus(); } catch (Exception e) { Log.w(TAG, "addView", e); overlay = null; return; }
        main.removeCallbacks(autoClose);
        main.postDelayed(autoClose, 30000);
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void showReminder(String id, String channelId) {
        if (!Settings.canDrawOverlays(this)) return;
        if (overlay != null && overlayCam != null && TalkBack.running()) return;
        closeOverlay();
        WindowManager wm = getSystemService(WindowManager.class);

        WindowManager.LayoutParams lp = new WindowManager.LayoutParams(504, 330, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN, PixelFormat.TRANSLUCENT);
        lp.gravity = Gravity.BOTTOM | Gravity.END; lp.x = 82; lp.y = 40;
        try { lp.preferredDisplayModeId = wm.getDefaultDisplay().getMode().getModeId(); } catch (Exception ignored) { }
        overlayCam = null;
        overlay = new FrameLayout(this) {
            @Override public boolean dispatchKeyEvent(KeyEvent e) {
                if (e.getAction() != KeyEvent.ACTION_UP) return true;
                int k = e.getKeyCode();
                closeOverlay();
                if (k == KeyEvent.KEYCODE_DPAD_CENTER || k == KeyEvent.KEYCODE_ENTER) {
                    Intent i = new Intent(DoorbellService.this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
                    i.putExtra("watch", channelId);
                    startActivity(i);
                }
                return true;
            }
        };
        overlay.setBackgroundColor(Color.TRANSPARENT);
        overlayWeb = new WebView(this);
        WebSettings s = overlayWeb.getSettings();
        s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true);
        overlayWeb.setWebViewClient(new WebViewClient());
        overlayWeb.setBackgroundColor(Color.TRANSPARENT);
        overlay.addView(overlayWeb, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        overlay.setFocusable(true); overlay.setFocusableInTouchMode(true);
        overlayWeb.setFocusable(false);
        overlayWeb.loadUrl(hub() + "/?reminder=" + Uri.encode(id));
        try { wm.addView(overlay, lp); overlay.requestFocus(); } catch (Exception e) { Log.w(TAG, "reminder addView", e); overlay = null; return; }
        main.removeCallbacks(autoClose);
        main.postDelayed(autoClose, 60000);
    }

    private void showFindReady(String title, String evJson) {
        if (!Settings.canDrawOverlays(this)) return;
        if (overlay != null && overlayCam != null) return;
        closeOverlay();
        WindowManager wm = getSystemService(WindowManager.class);
        WindowManager.LayoutParams lp = new WindowManager.LayoutParams(760, 300, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN, PixelFormat.TRANSLUCENT);
        lp.gravity = Gravity.BOTTOM | Gravity.END; lp.x = 82; lp.y = 50;
        final int[] sel = { 0 };
        final TextView[] btn = new TextView[2];
        final Runnable paintBtns = () -> {
            for (int i = 0; i < 2; i++) {
                GradientDrawable g = new GradientDrawable(); g.setCornerRadius(18);
                g.setColor(i == sel[0] ? Color.WHITE : Color.argb(60, 255, 255, 255));
                btn[i].setBackground(g); btn[i].setTextColor(i == sel[0] ? Color.rgb(11, 12, 14) : Color.WHITE);
            }
        };
        overlayCam = null;
        overlay = new FrameLayout(this) {
            @Override public boolean dispatchKeyEvent(KeyEvent e) {
                int k = e.getKeyCode();
                if (e.getAction() != KeyEvent.ACTION_UP) return true;
                if (k == KeyEvent.KEYCODE_DPAD_LEFT || k == KeyEvent.KEYCODE_DPAD_RIGHT) { sel[0] = 1 - sel[0]; paintBtns.run(); return true; }
                if (k == KeyEvent.KEYCODE_DPAD_UP || k == KeyEvent.KEYCODE_DPAD_DOWN) return true;
                closeOverlay();
                if ((k == KeyEvent.KEYCODE_DPAD_CENTER || k == KeyEvent.KEYCODE_ENTER) && sel[0] == 0) {
                    Intent i = new Intent(DoorbellService.this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
                    i.putExtra("tvplay", evJson);
                    try { startActivity(i); } catch (Exception ex) { Log.w(TAG, "find-ready play", ex); }
                }
                return true;
            }
        };
        LinearLayout card = new LinearLayout(this); card.setOrientation(LinearLayout.VERTICAL); card.setPadding(40, 32, 40, 32);
        GradientDrawable bg = new GradientDrawable(); bg.setCornerRadius(28); bg.setColor(Color.argb(242, 18, 20, 22)); bg.setStroke(4, Color.rgb(229, 160, 13));
        card.setBackground(bg);
        TextView eye = new TextView(this); eye.setText("READY TO WATCH"); eye.setTextColor(Color.rgb(229, 160, 13)); eye.setTextSize(15); eye.setTypeface(Typeface.DEFAULT_BOLD); eye.setLetterSpacing(0.12f);
        TextView tt = new TextView(this); tt.setText(title); tt.setTextColor(Color.WHITE); tt.setTextSize(28); tt.setTypeface(Typeface.DEFAULT_BOLD); tt.setMaxLines(2); tt.setPadding(0, 8, 0, 22);
        LinearLayout row = new LinearLayout(this); row.setOrientation(LinearLayout.HORIZONTAL);
        String[] labels = { "\u25B6  Play it now", "Not now" };
        for (int i = 0; i < 2; i++) {
            btn[i] = new TextView(this); btn[i].setText(labels[i]); btn[i].setTextSize(22); btn[i].setTypeface(Typeface.DEFAULT_BOLD); btn[i].setPadding(36, 16, 36, 16);
            LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT); bp.setMarginEnd(20);
            row.addView(btn[i], bp);
        }
        paintBtns.run();
        card.addView(eye); card.addView(tt); card.addView(row);
        overlay.addView(card, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        overlay.setFocusable(true); overlay.setFocusableInTouchMode(true);
        try { wm.addView(overlay, lp); overlay.requestFocus(); } catch (Exception e) { Log.w(TAG, "find-ready addView", e); overlay = null; return; }
        main.removeCallbacks(autoClose);
        main.postDelayed(autoClose, 120000);
    }

    private boolean talkStarted = false;
    private String overlayCam = null;
    private final Runnable holdToTalk = () -> {
        if (overlay == null || overlayCam == null) return;
        talkStarted = true;
        main.removeCallbacks(autoClose);
        TalkBack.start(this, hub(), overlayCam, (state, detail) -> main.post(() -> talkUi(state, detail)));
    };

    private void talkUi(String state, String detail) {
        if (overlayWeb == null) return;
        boolean live = "live".equals(state) || "connecting".equals(state);
        String label = "connecting".equals(state) ? "Connecting…" : "live".equals(state) ? (MIC_BUTTON ? "● Talking — let go to stop" : "● Talking — release OK to stop")
            : "error".equals(state) ? (detail == null ? "Talk-back failed" : detail) : "idle".equals(state) ? HOLD_HINT : "";
        String js = "(function(){var v=document.querySelectorAll('video');for(var i=0;i<v.length;i++)v[i].muted=" + live + ";"
            + "var t=document.getElementById('lfx-talk');if(!t){t=document.createElement('div');t.id='lfx-talk';"
            + "t.style.cssText='position:fixed;left:50%;top:16px;transform:translateX(-50%);padding:10px 22px;border-radius:999px;"
            + "font:600 22px system-ui,sans-serif;color:#fff;z-index:99;white-space:nowrap;transition:opacity .2s';document.body.appendChild(t);}"
            + "t.textContent=" + JSONObject.quote(label) + ";t.style.opacity=" + (label.isEmpty() ? "0" : "1") + ";"
            + "t.style.background=" + JSONObject.quote("live".equals(state) ? "rgba(229,9,20,.92)" : "rgba(0,0,0,.72)") + ";})();";
        overlayWeb.evaluateJavascript(js, null);
        if ("stopped".equals(state) || "error".equals(state)) {
            main.removeCallbacks(autoClose);
            main.postDelayed(autoClose, 20000);
            if ("stopped".equals(state)) main.postDelayed(() -> { if (!TalkBack.running()) talkUi("idle", null); }, 1200);
        }
    }

    private void talkHint() {
        if (overlayWeb == null) return;
        overlayWeb.evaluateJavascript("(function(){var t=document.getElementById('lfx-talk');if(t)return;t=document.createElement('div');t.id='lfx-talk';"
            + "t.style.cssText='position:fixed;left:50%;top:16px;transform:translateX(-50%);padding:8px 18px;border-radius:999px;"
            + "font:600 20px system-ui,sans-serif;color:#fff;background:rgba(0,0,0,.62);z-index:99;white-space:nowrap';"
            + "t.textContent=" + JSONObject.quote(HOLD_HINT) + ";document.body.appendChild(t);})();", null);
    }

    private void closeOverlay() {
        main.removeCallbacks(autoClose);
        main.removeCallbacks(holdToTalk);
        TalkBack.stop(); talkStarted = false;
        if (overlay == null) return;
        try { overlayWeb.destroy(); } catch (Exception ignored) { }
        try { getSystemService(WindowManager.class).removeView(overlay); } catch (Exception ignored) { }
        overlay = null; overlayWeb = null;
    }
}
