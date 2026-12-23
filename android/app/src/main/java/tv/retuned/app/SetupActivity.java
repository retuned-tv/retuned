package tv.retuned.app;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.StateListDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Iterator;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * First-run (and later) setup: tells this TV where its hub is.
 * The TV only needs the hub's address and a room name. Every other login and key
 * (Plex, Home Assistant, cameras, Radarr/Sonarr) lives in the hub's .env, never on the TV.
 * Open it again from Settings > Hub address, or: adb shell am start -n tv.retuned.app/.SetupActivity [--es hub <url> --es room <name>]
 */
public class SetupActivity extends Activity {
    private static final String TAG = "RetunedSetup";
    static final int PORT = 4600;
    private static final int INK = Color.parseColor("#080810"), PINK = Color.parseColor("#FF2389"),
            VIOLET = Color.parseColor("#6123C7"), DIM = Color.parseColor("#9A9AB0"), FIELD = Color.parseColor("#15151F");

    private final Handler main = new Handler(Looper.getMainLooper());
    private EditText hubIn, roomIn, awayIn;
    private TextView status;
    private Button findBtn, saveBtn;
    private boolean scanning = false, testing = false;
    private String failedFor = null;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        MainActivity.loadHub(this);
        boolean change = MainActivity.configured();

        // Sized to fit a 1080p TV (960x540dp) without scrolling; the status line sits beside Find my hub so it is always in view.
        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(INK);
        scroll.setFillViewport(true);
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding(dp(64), dp(28), dp(64), dp(24));
        scroll.addView(col);

        TextView title = text(change ? "Hub address" : "Set up [re]tuned", 30, Color.WHITE);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        col.addView(title);
        TextView intro = text("This TV needs the address of your [re]tuned hub \u2013 the small server that feeds it. "
                + "Your Plex, Home Assistant, camera and other logins stay on the hub, not on the TV.", 15, DIM);
        intro.setPadding(0, dp(4), 0, dp(14));
        col.addView(intro);

        LinearLayout findRow = new LinearLayout(this);
        findRow.setOrientation(LinearLayout.HORIZONTAL);
        findRow.setGravity(Gravity.CENTER_VERTICAL);
        findBtn = button("Find my hub", false);
        findBtn.setOnClickListener(v -> scan());
        findRow.addView(findBtn);
        status = text("Looks for a hub on port " + PORT + " on this network.", 15, DIM);
        status.setPadding(dp(20), 0, 0, 0);
        findRow.addView(status, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        col.addView(findRow);

        col.addView(label("Hub address"));
        hubIn = field("http://192.168.1.10:" + PORT, InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        if (!MainActivity.homeHub.isEmpty()) hubIn.setText(MainActivity.homeHub);
        col.addView(hubIn, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        LinearLayout pair = new LinearLayout(this);
        pair.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout roomCol = new LinearLayout(this);
        roomCol.setOrientation(LinearLayout.VERTICAL);
        roomCol.addView(label("Room"));
        roomIn = field("living", InputType.TYPE_CLASS_TEXT);
        roomIn.setText(MainActivity.savedRoom(this));
        roomCol.addView(roomIn, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        pair.addView(roomCol, new LinearLayout.LayoutParams(dp(260), LinearLayout.LayoutParams.WRAP_CONTENT));
        LinearLayout awayCol = new LinearLayout(this);
        awayCol.setOrientation(LinearLayout.VERTICAL);
        awayCol.addView(label("Away address (optional)"));
        awayIn = field("e.g. http://100.64.0.5:" + PORT, InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        awayIn.setText(MainActivity.AWAY_HUB);
        awayCol.addView(awayIn, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        LinearLayout.LayoutParams awayLp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        awayLp.leftMargin = dp(24);
        pair.addView(awayCol, awayLp);
        col.addView(pair);
        col.addView(note("The room must match one in the hub's profiles.json (the examples are living and bedroom). "
                + "The away address is only for a box that reaches the hub over a VPN such as Tailscale when it's away from home."));

        LinearLayout buttons = new LinearLayout(this);
        buttons.setOrientation(LinearLayout.HORIZONTAL);
        buttons.setPadding(0, dp(18), 0, 0);
        saveBtn = button("Test & save", true);
        saveBtn.setOnClickListener(v -> testAndSave());
        buttons.addView(saveBtn);
        if (change) {
            Button cancel = button("Cancel", false);
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            lp.leftMargin = dp(16);
            cancel.setLayoutParams(lp);
            cancel.setOnClickListener(v -> finish());
            buttons.addView(cancel);
        }
        col.addView(buttons);

        setContentView(scroll);
        if (applyExtras(getIntent())) return;
        if (change) saveBtn.requestFocus();
        else { findBtn.requestFocus(); scan(); }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        applyExtras(intent);
    }

    /**
     * Fill the form from adb so nobody has to type an address with a remote:
     *   adb shell am start -n tv.retuned.app/.SetupActivity --es hub http://192.168.1.10:4600 --es room living
     * It only fills the fields in; Test & save still has to be pressed on the TV.
     */
    private boolean applyExtras(Intent i) {
        if (i == null || i.getStringExtra("hub") == null) return false;
        hubIn.setText(normalise(i.getStringExtra("hub")));
        if (i.getStringExtra("room") != null) roomIn.setText(i.getStringExtra("room"));
        if (i.getStringExtra("away") != null) awayIn.setText(normalise(i.getStringExtra("away")));
        failedFor = null;
        saveBtn.setText("Test & save");
        say("Address filled in from your computer. Press OK on Test & save.", true);
        saveBtn.requestFocus();
        return true;
    }

    @Override
    public void onBackPressed() {
        if (MainActivity.configured()) super.onBackPressed();
        // first run: nowhere to go back to yet
    }

    // ---- find ----

    private void scan() {
        if (scanning) return;
        String base = subnet();
        if (base == null) { say("This box isn't on a network yet. Connect it, then press Find my hub.", false); return; }
        scanning = true;
        say("Looking for your hub on " + base + "0/24 \u2026", false);
        new Thread(() -> {
            final List<String> found = Collections.synchronizedList(new ArrayList<>());
            ExecutorService pool = Executors.newFixedThreadPool(48);
            for (int i = 1; i < 255; i++) {
                final String addr = "http://" + base + i + ":" + PORT;
                pool.execute(() -> { if (isHub(addr, 600)) found.add(addr); });
            }
            pool.shutdown();
            try { pool.awaitTermination(30, TimeUnit.SECONDS); } catch (InterruptedException ignored) { }
            Collections.sort(found);
            main.post(() -> {
                scanning = false;
                if (found.isEmpty()) {
                    say("No hub answered on port " + PORT + ". Check it's running (docker compose up -d), or type its address below.", false);
                    hubIn.requestFocus();
                    return;
                }
                hubIn.setText(found.get(0));
                showRooms(found.get(0));
                say(found.size() == 1 ? "Found your hub at " + found.get(0) + "."
                        : "Found " + found.size() + " hubs: " + String.join(", ", found) + ". Using the first \u2013 change it if that's wrong.", true);
                saveBtn.requestFocus();
            });
        }, "setup-scan").start();
    }

    private static String subnet() {
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback() || ni.getName().startsWith("tun")) continue;
                for (InetAddress a : Collections.list(ni.getInetAddresses())) {
                    if (a instanceof Inet4Address && a.isSiteLocalAddress()) {
                        String ip = a.getHostAddress();
                        return ip.substring(0, ip.lastIndexOf('.') + 1);
                    }
                }
            }
        } catch (Exception e) { Log.w(TAG, "subnet", e); }
        return null;
    }

    private void showRooms(String hub) {
        new Thread(() -> {
            try {
                // profiles.json is { "default": "living", "profiles": { "living": {...}, "bedroom": {...} } }
                org.json.JSONObject p = new org.json.JSONObject(get(hub + "/api/profiles", 3000));
                org.json.JSONObject set = p.optJSONObject("profiles") != null ? p.optJSONObject("profiles") : p;
                List<String> rooms = new ArrayList<>();
                for (Iterator<String> it = set.keys(); it.hasNext(); ) { String k = it.next(); if (set.opt(k) instanceof org.json.JSONObject) rooms.add(k); }
                if (rooms.isEmpty()) return;
                final String def = p.optString("default", "");
                main.post(() -> {
                    String cur = roomIn.getText().toString().trim();
                    if (!rooms.contains(cur)) roomIn.setText(rooms.contains(def) ? def : rooms.get(0));
                    roomIn.setHint(String.join(" or ", rooms));
                    status.append(" Rooms on this hub: " + String.join(", ", rooms) + ".");
                });
            } catch (Exception ignored) { }
        }, "setup-rooms").start();
    }

    // ---- test & save ----

    private void testAndSave() {
        if (testing) return;
        final String hub = normalise(hubIn.getText().toString());
        final String away = normalise(awayIn.getText().toString());
        final String room = roomIn.getText().toString().trim().toLowerCase().replaceAll("[^a-z0-9_-]", "");
        if (hub.isEmpty()) { say("Type your hub's address first, or press Find my hub.", false); hubIn.requestFocus(); return; }
        if (room.isEmpty()) { say("Give this TV a room name (for example living).", false); roomIn.requestFocus(); return; }
        hubIn.setText(hub);
        roomIn.setText(room);
        awayIn.setText(away);
        if (hub.equals(failedFor)) { save(hub, away, room); return; }   // second press after a failed test: save anyway
        testing = true;
        say("Checking " + hub + " \u2026", false);
        new Thread(() -> {
            final boolean ok = isHub(hub, 4000);
            main.post(() -> {
                testing = false;
                if (ok) { save(hub, away, room); return; }
                failedFor = hub;
                say("No [re]tuned hub answered at " + hub + ". Check the address and that the hub is running. "
                        + "Press Test & save again to save it anyway.", false);
                saveBtn.setText("Save anyway");
            });
        }, "setup-test").start();
    }

    private void save(String hub, String away, String room) {
        MainActivity.saveHub(this, hub, away);
        MainActivity.saveRoom(this, room);
        Log.i(TAG, "saved hub " + hub + (away.isEmpty() ? "" : " (away " + away + ")") + " room " + room);
        say("Saved. Starting [re]tuned \u2026", true);
        main.postDelayed(() -> {
            startActivity(new Intent(this, MainActivity.class)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK)
                    .putExtra("hub", hub).putExtra("room", room));
            finish();
        }, 600);
    }

    /** "192.168.1.10" -> "http://192.168.1.10:4600"; drops any path or trailing slash. */
    static String normalise(String in) {
        String s = in == null ? "" : in.trim();
        if (s.isEmpty()) return "";
        if (!s.matches("(?i)^https?://.*")) s = "http://" + s;
        try {
            URL u = new URL(s);
            int port = u.getPort() > 0 ? u.getPort() : ("https".equalsIgnoreCase(u.getProtocol()) ? -1 : PORT);
            return u.getProtocol().toLowerCase() + "://" + u.getHost() + (port > 0 ? ":" + port : "");
        } catch (Exception e) { return s.replaceAll("/+$", ""); }
    }

    static boolean isHub(String base, int ms) {
        try { String b = get(base + "/api/health", ms); return b.contains("\"uptimeS\"") && b.contains("\"ok\""); }
        catch (Exception e) { return false; }
    }

    private static String get(String url, int ms) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(ms); c.setReadTimeout(ms * 2);
        try {
            if (c.getResponseCode() != 200) return "";
            try (BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream()))) {
                StringBuilder sb = new StringBuilder(); String l; while ((l = r.readLine()) != null) sb.append(l); return sb.toString();
            }
        } finally { c.disconnect(); }
    }

    // ---- look ----

    private void say(String s, boolean good) { status.setText(s); status.setTextColor(good ? Color.parseColor("#7CF2B0") : Color.WHITE); }

    private int dp(int v) { return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics())); }

    private TextView text(String s, int sp, int color) {
        TextView t = new TextView(this);
        t.setText(s); t.setTextSize(sp); t.setTextColor(color);
        return t;
    }

    private TextView label(String s) {
        TextView t = text(s, 16, Color.WHITE);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setPadding(0, dp(14), 0, dp(6));
        return t;
    }

    private TextView note(String s) {
        TextView t = text(s, 14, DIM);
        t.setPadding(0, dp(6), 0, 0);
        return t;
    }

    private GradientDrawable box(int fill, int stroke, int strokeW) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(fill); g.setCornerRadius(dp(10));
        if (strokeW > 0) g.setStroke(strokeW, stroke);
        return g;
    }

    private StateListDrawable states(int fill, int focusFill) {
        StateListDrawable s = new StateListDrawable();
        s.addState(new int[] { android.R.attr.state_focused }, box(focusFill, PINK, dp(3)));
        s.addState(new int[] {}, box(fill, Color.parseColor("#2A2A3A"), dp(1)));
        return s;
    }

    private EditText field(String hint, int type) {
        EditText e = new EditText(this);
        e.setHint(hint); e.setHintTextColor(Color.parseColor("#55556A"));
        e.setTextColor(Color.WHITE); e.setTextSize(20);
        e.setSingleLine(true); e.setInputType(type | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        // Up/Down always move between fields (by default the first press only moves the cursor)
        e.setOnKeyListener((v, code, ev) -> {
            if (ev.getAction() != KeyEvent.ACTION_DOWN) return false;
            int dir = code == KeyEvent.KEYCODE_DPAD_UP ? View.FOCUS_UP : code == KeyEvent.KEYCODE_DPAD_DOWN ? View.FOCUS_DOWN : 0;
            View next = dir == 0 ? null : v.focusSearch(dir);
            if (next == null) return false;
            next.requestFocus();
            return true;
        });
        e.setImeOptions(EditorInfo.IME_ACTION_NEXT | EditorInfo.IME_FLAG_NO_EXTRACT_UI);
        e.setPadding(dp(18), dp(12), dp(18), dp(12));
        e.setBackground(states(FIELD, FIELD));
        return e;
    }

    private Button button(String s, boolean primary) {
        Button b = new Button(this);
        b.setText(s); b.setAllCaps(false); b.setTextSize(18); b.setTextColor(Color.WHITE);
        b.setTypeface(Typeface.DEFAULT_BOLD);
        b.setPadding(dp(28), dp(12), dp(28), dp(12));
        b.setBackground(states(primary ? VIOLET : FIELD, primary ? PINK : Color.parseColor("#2A1030")));
        b.setFocusable(true);
        b.setStateListAnimator(null);
        return b;
    }
}
