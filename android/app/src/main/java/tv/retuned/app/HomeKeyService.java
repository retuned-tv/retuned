package tv.retuned.app;

import android.accessibilityservice.AccessibilityService;
import android.content.Context;
import android.content.Intent;
import android.util.Log;
import android.view.KeyEvent;
import android.view.accessibility.AccessibilityEvent;

public class HomeKeyService extends AccessibilityService {
    private static final String TAG = "RetunedHome";
    private long ytDownAt = 0;
    private boolean ytHeld = false;

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        BoxGuard.start(this);

        if (android.os.SystemClock.elapsedRealtime() > 5 * 60 * 1000L) {
            Log.i(TAG, "connected (not a boot) - leaving whatever is on screen, background watcher only");
            MainActivity.room = MainActivity.savedRoom(this);
            try { startForegroundService(new Intent(this, DoorbellService.class)); } catch (Exception ex) { Log.w(TAG, "doorbell service", ex); }
            return;
        }
        Log.i(TAG, "connected - starting [re]tuned");
        open(this, false);
    }

    @Override
    protected boolean onKeyEvent(KeyEvent e) {

        final int mk = e.getKeyCode();
        if (mk == KeyEvent.KEYCODE_ASSIST || mk == KeyEvent.KEYCODE_SEARCH || mk == KeyEvent.KEYCODE_VOICE_ASSIST) Log.i(TAG, "mic key " + mk + " action " + e.getAction() + " rep " + e.getRepeatCount());
        if ((mk == KeyEvent.KEYCODE_ASSIST || mk == KeyEvent.KEYCODE_SEARCH || mk == KeyEvent.KEYCODE_VOICE_ASSIST)
                && (e.getAction() == KeyEvent.ACTION_UP || e.getRepeatCount() == 0)
                && DoorbellService.micKey(e.getAction() == KeyEvent.ACTION_DOWN)) return true;
        if ((mk == KeyEvent.KEYCODE_ASSIST || mk == KeyEvent.KEYCODE_SEARCH || mk == KeyEvent.KEYCODE_VOICE_ASSIST)
                && e.getRepeatCount() > 0 && TalkBack.running()) return true;

        int kc = e.getKeyCode();
        if (isShieldRemote(e) && LivePip.enabled(this)) {
            if (kc == KeyEvent.KEYCODE_BUTTON_12) kc = KeyEvent.KEYCODE_BUTTON_4;
            else if (kc == KeyEvent.KEYCODE_MENU) kc = KeyEvent.KEYCODE_BUTTON_3;
            if (kc != e.getKeyCode() && e.getRepeatCount() == 0) Log.i(TAG, "shield key " + e.getKeyCode() + " -> " + kc + " action " + e.getAction());
        }

        if (kc == KeyEvent.KEYCODE_BUTTON_3 && MainActivity.inForeground && LivePip.enabled(this) && LivePip.LIVE.equals(LivePip.kindFor(this, "youtube"))) {
            if (e.getAction() == KeyEvent.ACTION_UP) {
                try {
                    startActivity(new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT).putExtra("channels", true));
                } catch (Exception ex) { Log.w(TAG, "channels", ex); }
            }
            return true;
        }

        final boolean yt = kc == KeyEvent.KEYCODE_BUTTON_3 && (!MainActivity.inForeground || !LivePip.LIVE.equals(LivePip.kindFor(this, "youtube")));
        final boolean nf = kc == KeyEvent.KEYCODE_BUTTON_4;
        if ((yt || nf) && LivePip.enabled(this)) {
            final String kind = LivePip.kindFor(this, nf ? "netflix" : "youtube");
            if (e.getAction() == KeyEvent.ACTION_DOWN && e.getRepeatCount() == 0) { ytDownAt = e.getEventTime(); ytHeld = false; }
            else if (e.getAction() == KeyEvent.ACTION_DOWN && !ytHeld && e.getEventTime() - ytDownAt > 600) { ytHeld = true; LivePip.hold(this, kind); }
            else if (e.getAction() == KeyEvent.ACTION_UP) {
                if (!ytHeld && e.getEventTime() - ytDownAt > 600) LivePip.hold(this, kind);
                else if (!ytHeld) LivePip.press(this, kind);
            }
            return true;
        }
        if (e.getKeyCode() != KeyEvent.KEYCODE_HOME) return false;
        if (e.getAction() == KeyEvent.ACTION_UP && LivePip.showing()) LivePip.closeTop(this);
        if (e.getAction() == KeyEvent.ACTION_UP) DoorbellService.dismissOverlay();
        Log.i(TAG, "HOME key " + (e.getAction() == KeyEvent.ACTION_UP ? "up" : "down"));
        allowLauncherUntil = 0;   // HOME always ends "Normal home screen"
        if (e.getAction() == KeyEvent.ACTION_UP) open(this, true);
        return true;
    }

    private static boolean isShieldRemote(KeyEvent e) {
        try { android.view.InputDevice d = e.getDevice(); return d != null && d.getVendorId() == 0x0955; } catch (Exception ex) { return false; }
    }

    static void open(Context c, boolean homeKey) {
        try {
            Intent i = new Intent(c, MainActivity.class);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
            if (homeKey && MainActivity.inForeground) i.putExtra("home", true);
            c.startActivity(i);
        } catch (Exception ex) {
            Log.w(TAG, "open [re]tuned failed", ex);
        }
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event.getEventType() != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return;
        CharSequence pkg = event.getPackageName(), cls = event.getClassName();

        if (pkg != null && cls != null && "com.android.systemui".contentEquals(pkg)) {
            Log.i(TAG, "systemui window: " + cls);

            android.os.Handler hd = new android.os.Handler(android.os.Looper.getMainLooper());
            hd.postDelayed(this::allowWifiDebugging, 700);
            hd.postDelayed(this::allowWifiDebugging, 2000);
            return;
        }
        if (pkg != null && cls != null && isStockHome(pkg.toString(), cls.toString())
                && System.currentTimeMillis() > allowLauncherUntil) {
            Log.i(TAG, "Google home came up - replacing with [re]tuned");
            open(this, MainActivity.inForeground);
        }
    }

    private void allowWifiDebugging() {

        java.util.List<android.view.accessibility.AccessibilityNodeInfo> roots = new java.util.ArrayList<>();
        try { for (android.view.accessibility.AccessibilityWindowInfo w : getWindows()) { android.view.accessibility.AccessibilityNodeInfo r = w.getRoot(); if (r != null) roots.add(r); } } catch (Exception ignored) { }
        android.view.accessibility.AccessibilityNodeInfo act = getRootInActiveWindow(); if (act != null) roots.add(act);
        for (android.view.accessibility.AccessibilityNodeInfo root : roots) {
            if (root.getPackageName() == null || !"com.android.systemui".contentEquals(root.getPackageName())) continue;
            java.util.ArrayDeque<android.view.accessibility.AccessibilityNodeInfo> q = new java.util.ArrayDeque<>();
            q.add(root);
            android.view.accessibility.AccessibilityNodeInfo box = null, allow = null;
            boolean isAdb = false;
            StringBuilder seen = new StringBuilder();
            while (!q.isEmpty()) {
                android.view.accessibility.AccessibilityNodeInfo n = q.poll();
                CharSequence c = n.getClassName(), t = n.getText();
                String id = n.getViewIdResourceName();
                if (t != null) { String s = t.toString(); if (seen.length() < 300) seen.append(s).append(" | "); if (s.toLowerCase().contains("debugging")) isAdb = true; }
                if (box == null && n.isCheckable()) box = n;
                if (allow == null && (("android:id/button1".equals(id)) || (t != null && c != null && c.toString().endsWith("Button")
                        && t.toString().trim().equalsIgnoreCase("Allow")))) allow = n;
                for (int i = 0; i < n.getChildCount(); i++) { android.view.accessibility.AccessibilityNodeInfo ch = n.getChild(i); if (ch != null) q.add(ch); }
            }
            if (!isAdb) continue;
            BoxGuard.lastDialog = new java.text.SimpleDateFormat("dd MMM HH:mm", java.util.Locale.UK).format(new java.util.Date()) + " " + seen;
            if (box != null && !box.isChecked()) box.performAction(android.view.accessibility.AccessibilityNodeInfo.ACTION_CLICK);
            if (allow != null) {
                allow.performAction(android.view.accessibility.AccessibilityNodeInfo.ACTION_CLICK);
                BoxGuard.lastDialog += " -> ALLOWED";
                Log.i(TAG, "Wireless debugging on this network: always allowed (checkbox " + (box != null) + ")");
            } else { BoxGuard.lastDialog += " -> no Allow button"; Log.w(TAG, "Wireless debugging dialog: no Allow button found: " + seen); }
            return;
        }
    }

    static final String LAUNCHER = "com.google.android.apps.tv.launcherx";

    static boolean isStockHome(String pkg, String cls) {
        return (LAUNCHER.equals(pkg) && cls.endsWith("HomeActivity"))
            || ("com.google.android.tvlauncher".equals(pkg) && cls.endsWith(".MainActivity"));
    }

    /** Set by "Normal home screen": the TV's own launcher may stay up until HOME is pressed (at most 2 hours). */
    static volatile long allowLauncherUntil = 0;

    @Override
    public void onInterrupt() { }
}
