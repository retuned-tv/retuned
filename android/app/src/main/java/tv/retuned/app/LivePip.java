package tv.retuned.app;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.Log;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

final class LivePip {
    static final String LIVE = "live", CAM = "cam", RING = "ring";
    private static final String TAG = "RetunedLivePip";
    private static final Handler main = new Handler(Looper.getMainLooper());
    private static FrameLayout picker, pip;
    private static WebView pickerWeb, pipWeb;
    private static String pickerKind = null, pipKind = null, pipId = null;
    private static int corner = 0;

    static boolean enabled(Context c) {
        android.content.SharedPreferences p = c.getSharedPreferences("retuned", Context.MODE_PRIVATE);
        if (p.contains("livepip")) return p.getBoolean("livepip", false);
        return "living".equals(MainActivity.savedRoom(c));
    }
    static void setEnabled(Context c, boolean on) {
        c.getSharedPreferences("retuned", Context.MODE_PRIVATE).edit().putBoolean("livepip", on).apply();
        Log.i(TAG, "corner pip " + (on ? "on" : "off"));
        if (!on) main.post(() -> { closePicker(c); closePip(c); });
    }

    static boolean showing() { return pip != null || picker != null; }

    static String kindFor(Context c, String button) {
        try { String m = c.getSharedPreferences("retuned", Context.MODE_PRIVATE).getString("pipmap", null);
            if (m != null) { String k = new org.json.JSONObject(m).optString(button, ""); if (LIVE.equals(k) || CAM.equals(k) || RING.equals(k)) return k; } } catch (Exception ignored) { }
        return "netflix".equals(button) ? CAM : LIVE;
    }
    static void setPipMap(Context c, String json) { c.getSharedPreferences("retuned", Context.MODE_PRIVATE).edit().putString("pipmap", json).apply(); }

    static void ring(Context c, String id, boolean ding) {
        new Thread(() -> {
            String use = id;
            try { if (use == null) { org.json.JSONArray d = RingClient.devices(c); for (int i = 0; i < d.length() && use == null; i++) if (d.getJSONObject(i).optBoolean("doorbell")) use = d.getJSONObject(i).optString("id"); if (use == null && d.length() > 0) use = d.getJSONObject(0).optString("id"); } }
            catch (Exception e) { Log.w(TAG, "ring devices: " + e.getMessage()); }
            final String dev = use;
            if (dev == null) { main.post(() -> android.widget.Toast.makeText(c, "Ring isn't signed in - open Ring in Apps", android.widget.Toast.LENGTH_LONG).show()); return; }
            main.post(() -> { openPip(c, RING, dev + (ding ? "&ding=1" : "")); main.removeCallbacks(dingClose); if (ding) main.postDelayed(dingClose, 60000); });
        }, "ring-pip").start();
    }
    private static final Runnable dingClose = () -> { if (pip != null && RING.equals(pipKind)) closePip(pip.getContext()); };

    static void press(Context c, String kind) {
        main.post(() -> {
            if (picker != null) { boolean same = kind.equals(pickerKind); closePicker(c); if (same) return; }
            if (pip != null && kind.equals(pipKind)) { closePip(c); return; }
            if (RING.equals(kind)) { ring(c, null, false); return; }
            openPicker(c, kind);
        });
    }

    static void press(Context c) { press(c, LIVE); }

    static void closeTop(Context c) { main.post(() -> { if (picker != null) closePicker(c); else closePip(c); }); }

    static void hold(Context c, String kind) {
        main.post(() -> {
            if (pip == null) { if (picker == null) openPicker(c, kind); return; }
            corner = (corner + 1) % 4;
            c.getSharedPreferences("retuned", Context.MODE_PRIVATE).edit().putInt("livepipCorner", corner).apply();
            try { c.getSystemService(WindowManager.class).updateViewLayout(pip, place(pipLp(c, pipKind, pipId))); } catch (Exception e) { Log.w(TAG, "move", e); }
        });
    }

    private static WindowManager.LayoutParams base(Context c, int w, int h, int flags) {
        WindowManager.LayoutParams lp = new WindowManager.LayoutParams(w, h, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN | flags, PixelFormat.TRANSLUCENT);

        try { lp.preferredDisplayModeId = c.getSystemService(WindowManager.class).getDefaultDisplay().getMode().getModeId(); } catch (Exception ignored) { }
        return lp;
    }
    private static WindowManager.LayoutParams pipLp(Context c, String kind, String id) {
        int w = 640, h = 360;
        if (CAM.equals(kind) && "front-door".equals(id)) { w = 360; h = 480; }
        if (RING.equals(kind)) { w = 560; h = 420; }
        return base(c, w + 32, h + 32, WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE);
    }
    private static WindowManager.LayoutParams place(WindowManager.LayoutParams lp) {
        lp.gravity = (corner == 0 || corner == 3 ? Gravity.END : Gravity.START) | (corner < 2 ? Gravity.TOP : Gravity.BOTTOM);
        lp.x = 80; lp.y = 40;
        return lp;
    }

    @SuppressLint("SetJavaScriptEnabled")
    private static WebView web(Context c, boolean focusable) {
        WebView w = new WebView(c);
        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setMediaPlaybackRequiresUserGesture(false);
        w.setWebViewClient(new WebViewClient());
        w.setBackgroundColor(Color.TRANSPARENT);
        w.setFocusable(focusable); w.setFocusableInTouchMode(focusable);
        return w;
    }

    private static void openPicker(Context c, String kind) {
        if (!Settings.canDrawOverlays(c)) { Log.w(TAG, "no overlay permission"); return; }
        WindowManager wm = c.getSystemService(WindowManager.class);
        WindowManager.LayoutParams lp = base(c, 760, 1080, 0);
        lp.gravity = Gravity.END | Gravity.TOP;
        picker = new FrameLayout(c) {
            @Override public boolean dispatchKeyEvent(KeyEvent e) {
                int k = e.getKeyCode();
                if (k == KeyEvent.KEYCODE_BACK || k == KeyEvent.KEYCODE_HOME) { if (e.getAction() == KeyEvent.ACTION_UP) closePicker(c); return true; }
                return super.dispatchKeyEvent(e);
            }
        };
        picker.setBackgroundColor(Color.TRANSPARENT);
        pickerWeb = web(c, true);
        pickerWeb.addJavascriptInterface(new Object() {
            @JavascriptInterface public void pick(String id) { main.post(() -> { closePicker(c); openPip(c, kind, id); }); }
            @JavascriptInterface public void close() { main.post(() -> closePicker(c)); }
        }, "LfxPip");
        picker.addView(pickerWeb, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        pickerWeb.loadUrl(MainActivity.hub + (CAM.equals(kind) ? "/?campick=1" : "/?livepick=1") + "&room=" + Uri.encode(MainActivity.room));
        try { wm.addView(picker, lp); pickerWeb.requestFocus(); } catch (Exception e) { Log.w(TAG, "picker addView", e); picker = null; pickerWeb = null; return; }
        pickerKind = kind;
        main.removeCallbacks(pickerTimeout);
        main.postDelayed(pickerTimeout, 45000);
        Log.i(TAG, kind + " picker open");
    }
    private static final Runnable pickerTimeout = () -> { if (picker != null) closePicker(picker.getContext()); };
    private static void closePicker(Context c) {
        main.removeCallbacks(pickerTimeout);
        if (picker == null) return;
        try { pickerWeb.destroy(); } catch (Exception ignored) { }
        try { c.getSystemService(WindowManager.class).removeView(picker); } catch (Exception ignored) { }
        picker = null; pickerWeb = null; pickerKind = null;
    }

    private static void openPip(Context c, String kind, String id) {
        if (!Settings.canDrawOverlays(c)) return;
        closePip(c);
        corner = c.getSharedPreferences("retuned", Context.MODE_PRIVATE).getInt("livepipCorner", 0);
        WindowManager wm = c.getSystemService(WindowManager.class);
        pip = new FrameLayout(c);
        pip.setBackgroundColor(Color.TRANSPARENT);
        pipWeb = web(c, false);
        pipWeb.addJavascriptInterface(new Object() {
            @JavascriptInterface public void close() { main.post(() -> closePip(c)); }
        }, "LfxPip");
        if (RING.equals(kind)) {
            pipWeb.getSettings().setUserAgentString("android:com.ringapp");
            pipWeb.addJavascriptInterface(new Object() {
                @JavascriptInterface public String ticket() { try { return RingClient.ticket(c); } catch (Exception e) { Log.w(TAG, "ring ticket: " + e.getMessage()); return ""; } }
                @JavascriptInterface public String devices() { try { return RingClient.devices(c).toString(); } catch (Exception e) { return "[]"; } }
            }, "LfxRing");
        }
        pip.addView(pipWeb, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        pipWeb.loadUrl(MainActivity.hub + (RING.equals(kind) ? "/?ringpip=" + id : (CAM.equals(kind) ? "/?campip=" : "/?livepip=") + Uri.encode(id)) + "&room=" + Uri.encode(MainActivity.room));
        try { wm.addView(pip, place(pipLp(c, kind, id))); } catch (Exception e) { Log.w(TAG, "pip addView", e); pip = null; pipWeb = null; return; }
        pipKind = kind; pipId = id;
        Log.i(TAG, kind + " pip open " + id);
    }
    static void closePip(Context c) {
        if (pip == null) return;
        try { pipWeb.loadUrl("about:blank"); pipWeb.destroy(); } catch (Exception ignored) { }
        try { c.getSystemService(WindowManager.class).removeView(pip); } catch (Exception ignored) { }
        pip = null; pipWeb = null; pipKind = null; pipId = null;
        Log.i(TAG, "pip closed");
    }
}
