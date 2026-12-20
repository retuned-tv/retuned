package tv.retuned.app;

import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

@androidx.annotation.OptIn(markerClass = UnstableApi.class)
public class ClassicsPlayer extends Activity {
    private static final String TAG = "RetunedClassics";
    private final Handler main = new Handler(Looper.getMainLooper());
    private ExoPlayer player;
    private PlayerView view;
    private ImageView art;
    private View artShade;
    private TextView status, bLabel, bTitle, bLine;
    private View banner, barFill;
    private String hub, room, mode = "live", rk = "";
    private JSONObject cur;
    private boolean forced = false, released = false;
    private int gen = 0;

    private long base = 0, reqAt = 0, liveStart = 0, pausedAt = 0, pausePos = 0;
    private boolean shifted = false, stale = false;
    private JSONObject liveNext;
    private int errTries = 0;
    private final SimpleDateFormat hhmm = new SimpleDateFormat("HH:mm", Locale.UK);

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        String h = getIntent().getStringExtra("hub");
        hub = (h != null && h.startsWith("http")) ? h.replaceAll("/+$", "") : MainActivity.hub;
        room = getIntent().getStringExtra("room") != null ? getIntent().getStringExtra("room") : "living";
        if ("start".equals(getIntent().getStringExtra("mode"))) mode = "start";
        rk = getIntent().getStringExtra("rk") != null ? getIntent().getStringExtra("rk") : "";
        buildUi();
        player = new ExoPlayer.Builder(this, new DefaultRenderersFactory(this).setEnableDecoderFallback(true)).build();
        player.setVideoScalingMode(C.VIDEO_SCALING_MODE_SCALE_TO_FIT);
        view.setPlayer(player);
        player.addListener(new Player.Listener() {
            @Override public void onIsPlayingChanged(boolean playing) {
                if (playing) {
                    errTries = 0;
                    boolean first = art.getVisibility() == View.VISIBLE;
                    art.setVisibility(View.GONE); artShade.setVisibility(View.GONE); status.setVisibility(View.GONE);
                    if (first) showBanner(6000);
                }
            }
            @Override public void onPlaybackStateChanged(int s) {
                if (s == Player.STATE_ENDED) { shifted = false; liveNext = null; mode = "live"; rk = ""; load(0); }
            }
            @Override public void onPlayerError(PlaybackException e) {
                Log.w(TAG, "playback error " + e.getErrorCodeName(), e);
                boolean direct = cur != null && "direct".equals(cur.optString("kind"));
                if (pausedAt > 0) { stale = true; return; }
                if ("start".equals(mode) && cur != null && errTries < 2) { errTries++; long at = abs(); if (direct) forced = true; load(at); return; }
                if (direct && !forced) { forced = true; load(0); return; }
                setStatus("Couldn't play that one - trying again");
                forced = false; main.postDelayed(() -> { shifted = false; pausedAt = 0; stale = false; mode = "live"; rk = ""; load(0); }, 8000);
            }
        });
        load(0);
        main.postDelayed(heartbeat, 60000);
    }

    private final Runnable heartbeat = new Runnable() { @Override public void run() {
        if (released) return;
        if (player != null && player.isPlaying() && cur != null && !cur.optString("rk").isEmpty()) {
            final String u = hub + "/api/classics/watched?room=" + Uri.encode(room) + "&rk=" + Uri.encode(cur.optString("rk")) + "&ms=60000";
            new Thread(() -> { try { HttpURLConnection c = (HttpURLConnection) new URL(u).openConnection(); c.setRequestMethod("POST"); c.setConnectTimeout(5000); c.setReadTimeout(5000); c.getResponseCode(); c.disconnect(); } catch (Exception ignored) { } }).start();
        }
        main.postDelayed(this, 60000);
    } };

    private void load(final long atMs) {
        final int my = ++gen;
        reqAt = atMs;
        setStatus("Tuning…");
        final String url = hub + "/api/classics/play?room=" + Uri.encode(room) + "&mode=" + mode + "&rk=" + Uri.encode(rk)
                + "&at=" + atMs + (forced ? "&force=1" : "");
        new Thread(() -> {
            JSONObject j = null;
            try { j = new JSONObject(new String(get(url), "UTF-8")); } catch (Exception e) { Log.w(TAG, "play " + url, e); }
            final JSONObject r = j;
            main.post(() -> { if (my == gen && !released) onPlan(r); });
        }).start();
    }

    private void onPlan(JSONObject j) {
        if (j == null || j.has("error")) {
            setStatus("Action/Classics isn't reachable - retrying");
            main.postDelayed(() -> { if (!released) load(0); }, 15000);
            return;
        }
        cur = j;
        showArt(j.optString("backdropUrl", j.optString("posterUrl", "")));
        long wait = j.optLong("waitMs", 0);
        if (wait > 1500) { upNext(j, System.currentTimeMillis() + wait); return; }
        boolean hls = "hls".equals(j.optString("kind"));
        if (!hls) base = 0;
        else if ("start".equals(mode)) base = reqAt;
        else base = j.optLong("start", 0) > 0 ? Math.max(0, System.currentTimeMillis() - j.optLong("start")) : 0;
        MediaItem.Builder mb = new MediaItem.Builder().setUri(j.optString("url"));
        if (hls) mb.setMimeType(MimeTypes.APPLICATION_M3U8);
        player.setMediaItem(mb.build(), Math.max(0, j.optLong("offsetMs", 0)));
        player.prepare();
        player.setPlayWhenReady(true);
        bannerText();
    }

    private void upNext(final JSONObject j, final long at) {
        player.stop();
        final int my = gen;
        Runnable tick = new Runnable() { @Override public void run() {
            if (my != gen || released) return;
            long left = at - System.currentTimeMillis();
            if (left <= 0) { load(0); return; }
            long s = (left + 999) / 1000;
            setStatus("Up next on Action/Classics\n" + titleOf(j) + "\nstarts in " + (s / 60) + ":" + String.format(Locale.UK, "%02d", s % 60));
            main.postDelayed(this, 1000);
        } };
        tick.run();
    }

    private void buildUi() {
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        view = new PlayerView(this);
        view.setUseController(false);
        view.setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FIT);
        view.setShutterBackgroundColor(Color.BLACK);
        view.setKeepContentOnPlayerReset(true);
        root.addView(view, new FrameLayout.LayoutParams(-1, -1));
        art = new ImageView(this); art.setScaleType(ImageView.ScaleType.CENTER_CROP);
        root.addView(art, new FrameLayout.LayoutParams(-1, -1));
        artShade = new View(this); artShade.setBackgroundColor(0xB3000000);
        root.addView(artShade, new FrameLayout.LayoutParams(-1, -1));
        status = new TextView(this);
        status.setTextColor(Color.WHITE); status.setTextSize(30); status.setGravity(Gravity.CENTER); status.setLineSpacing(0, 1.2f);
        status.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        root.addView(status, new FrameLayout.LayoutParams(-1, -1));

        LinearLayout bn = new LinearLayout(this);
        bn.setOrientation(LinearLayout.VERTICAL);
        bn.setPadding(dp(40), dp(26), dp(40), dp(28));
        GradientDrawable bg = new GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP, new int[]{0xF0000000, 0xC0000000, 0x00000000});
        bn.setBackground(bg);
        bLabel = tv(15, 0xFFFFB020, true); bLabel.setLetterSpacing(0.12f);
        bTitle = tv(34, Color.WHITE, true);
        bLine = tv(18, 0xFFE6E0D6, false);
        FrameLayout bar = new FrameLayout(this);
        View track = new View(this); track.setBackgroundColor(0x44FFFFFF);
        barFill = new View(this); barFill.setBackgroundColor(0xFFFFB020); barFill.setPivotX(0);
        bar.addView(track, new FrameLayout.LayoutParams(-1, -1));
        bar.addView(barFill, new FrameLayout.LayoutParams(-1, -1));
        bn.addView(bLabel); bn.addView(bTitle); bn.addView(bLine);
        LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(-1, dp(5)); bp.topMargin = dp(16);
        bn.addView(bar, bp);
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM);
        root.addView(bn, lp);
        banner = bn; banner.setAlpha(0f);
        setContentView(root);
    }
    private TextView tv(int sp, int color, boolean bold) {
        TextView t = new TextView(this); t.setTextSize(sp); t.setTextColor(color);
        t.setTypeface(Typeface.create(bold ? "sans-serif-medium" : "sans-serif", Typeface.NORMAL)); t.setSingleLine(false);
        return t;
    }
    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }
    private void setStatus(String s) {
        status.setText(s); status.setVisibility(View.VISIBLE);
        art.setVisibility(View.VISIBLE); artShade.setVisibility(View.VISIBLE);
    }
    private String titleOf(JSONObject j) {
        return j.optString("title") + (j.optInt("year", 0) > 0 ? " (" + j.optInt("year") + ")" : "");
    }
    private void bannerText() {
        if (cur == null) return;
        JSONObject ch = cur.optJSONObject("channel");
        String chName = ch != null ? ch.optString("name", "Action/Classics") : "Action/Classics";
        String lbl = cur.optString("label", "");
        boolean live = "live".equals(mode), paused = pausedAt > 0;
        String state;
        if (live) state = "LIVE";
        else if (shifted) { long behind = (System.currentTimeMillis() - liveStart) - abs(); state = (paused ? "PAUSED  ·  " : "") + (behind >= 60000 ? (behind / 60000) + " MIN BEHIND LIVE" : "JUST BEHIND LIVE"); }
        else state = paused ? "PAUSED" : "FROM THE START";
        bLabel.setText((chName + "  ·  " + state + (lbl.isEmpty() || "null".equals(lbl) ? "" : "  ·  " + lbl)).toUpperCase(Locale.UK));
        bTitle.setText(titleOf(cur));
        StringBuilder line = new StringBuilder();
        long dur = cur.optLong("durationMs", 0), now = System.currentTimeMillis();
        float frac;
        if (live && cur.optLong("start", 0) > 0) {
            long s = cur.optLong("start"), e = cur.optLong("end");
            line.append(hhmm.format(new Date(s))).append(" – ").append(hhmm.format(new Date(e)));
            frac = dur > 0 ? Math.min(1f, Math.max(0f, (now - s) / (float) dur)) : 0f;
        } else {
            long pos = abs();
            line.append(clock(pos)).append(" / ").append(clock(dur)).append("   ·   OK ").append(paused ? "play" : "pause").append("   ·   ◀ ▶  skip");
            if (shifted) line.append("  (▶ past live = back to live)");
            if (shifted && liveNext != null) line.append("   ·   Up next: ").append(liveNext.optString("title")).append(" at ").append(hhmm.format(new Date(liveNext.optLong("start"))));
            frac = dur > 0 ? Math.min(1f, pos / (float) dur) : 0f;
        }
        JSONObject nx = cur.optJSONObject("next");
        if (live && nx != null) line.append("   ·   Next: ").append(nx.optString("title")).append(" at ").append(hhmm.format(new Date(nx.optLong("start"))));
        if (live) line.append("   ·   OK pause");
        bLine.setText(line.toString());
        barFill.setScaleX(frac);
    }
    private static String clock(long ms) {
        long s = Math.max(0, ms / 1000);
        return s >= 3600 ? String.format(Locale.UK, "%d:%02d:%02d", s / 3600, (s / 60) % 60, s % 60) : String.format(Locale.UK, "%d:%02d", s / 60, s % 60);
    }
    private final Runnable hideBanner = () -> banner.animate().alpha(0f).setDuration(300).start();
    private final Runnable refreshBanner = new Runnable() { @Override public void run() { if (banner.getAlpha() > 0f) { bannerText(); main.postDelayed(this, 1000); } } };
    private void showBanner(long ms) {
        bannerText();
        banner.animate().alpha(1f).setDuration(200).start();
        main.removeCallbacks(hideBanner); main.postDelayed(hideBanner, ms);
        main.removeCallbacks(refreshBanner); main.postDelayed(refreshBanner, 1000);
    }

    private void showArt(final String u) {
        if (u == null || u.isEmpty() || "null".equals(u)) { art.setImageDrawable(null); return; }
        final String full = u.startsWith("/") ? hub + u : u;
        final int my = gen;
        new Thread(() -> {
            try { byte[] b = get(full); final Bitmap bm = BitmapFactory.decodeByteArray(b, 0, b.length);
                main.post(() -> { if (my == gen && !released) art.setImageBitmap(bm); });
            } catch (Exception e) { Log.w(TAG, "art " + full, e); }
        }).start();
    }

    private static byte[] get(String u) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(u).openConnection();
        c.setConnectTimeout(8000); c.setReadTimeout(20000);
        try (InputStream in = c.getInputStream()) {
            ByteArrayOutputStream o = new ByteArrayOutputStream(); byte[] buf = new byte[16384]; int n;
            while ((n = in.read(buf)) > 0) o.write(buf, 0, n);
            return o.toByteArray();
        } finally { c.disconnect(); }
    }

    private long abs() { return player == null ? pausePos : base + Math.max(0, player.getCurrentPosition()); }
    private boolean playable() { return player != null && cur != null && player.getPlaybackState() != Player.STATE_IDLE && art.getVisibility() != View.VISIBLE; }
    private void pause() {
        if (!playable() || pausedAt > 0) { showBanner(6000); return; }
        if ("live".equals(mode)) { liveStart = cur.optLong("start", 0); shifted = liveStart > 0; liveNext = cur.optJSONObject("next"); mode = "start"; rk = cur.optString("rk"); }
        pausePos = abs(); pausedAt = System.currentTimeMillis();
        player.setPlayWhenReady(false);
        showBanner(24L * 3600 * 1000);
    }
    private void resume() {
        if (pausedAt <= 0 || player == null) { showBanner(4000); return; }
        long paused = System.currentTimeMillis() - pausedAt; pausedAt = 0;
        boolean hls = cur != null && "hls".equals(cur.optString("kind"));
        if (stale || (hls && paused > 60000)) { stale = false; if (hls) forced = true; load(pausePos); }
        else player.setPlayWhenReady(true);
        showBanner(4000);
    }
    private void togglePause() { if (pausedAt > 0) resume(); else pause(); }
    private void skip(long delta) {
        if (!"start".equals(mode) || !playable()) { showBanner(4000); return; }
        long t = Math.max(0, abs() + delta);
        if (shifted && liveStart > 0 && delta > 0 && t >= System.currentTimeMillis() - liveStart - 5000) { backToLive(); return; }
        if (pausedAt > 0) { pausePos = t; }
        if (t >= base && !stale) player.seekTo(t - base);
        else { boolean hold = pausedAt > 0; if (hold) { stale = true; } else { if (cur != null && "hls".equals(cur.optString("kind"))) forced = true; load(t); } }
        showBanner(pausedAt > 0 ? 24L * 3600 * 1000 : 4000);
    }
    private void backToLive() { shifted = false; liveNext = null; pausedAt = 0; stale = false; mode = "live"; rk = ""; forced = false; load(0); }

    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        if (e.getAction() != KeyEvent.ACTION_DOWN) return super.dispatchKeyEvent(e);
        int k = e.getKeyCode();
        boolean start = "start".equals(mode);
        switch (k) {
            case KeyEvent.KEYCODE_BACK: finish(); return true;
            case KeyEvent.KEYCODE_DPAD_LEFT: case KeyEvent.KEYCODE_MEDIA_REWIND:
                if (start) skip(-10000); else showBanner(4000);
                return true;
            case KeyEvent.KEYCODE_DPAD_RIGHT: case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD:
                if (start) skip(30000); else showBanner(4000);
                return true;
            case KeyEvent.KEYCODE_DPAD_CENTER: case KeyEvent.KEYCODE_ENTER: case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
                togglePause(); return true;
            case KeyEvent.KEYCODE_MEDIA_PAUSE: pause(); return true;
            case KeyEvent.KEYCODE_MEDIA_PLAY: resume(); return true;
            case KeyEvent.KEYCODE_INFO: case KeyEvent.KEYCODE_DPAD_UP: case KeyEvent.KEYCODE_DPAD_DOWN:
                if (pausedAt > 0) showBanner(24L * 3600 * 1000);
                else if (banner.getAlpha() > 0.5f) { main.removeCallbacks(hideBanner); hideBanner.run(); }
                else showBanner(6000);
                return true;
        }
        return super.dispatchKeyEvent(e);
    }

    @Override
    protected void onStop() {
        super.onStop();
        release();
        if (!isFinishing()) finish();
    }
    @Override
    protected void onDestroy() { release(); super.onDestroy(); }
    private void release() {
        if (released) return;
        released = true; gen++;
        main.removeCallbacksAndMessages(null);
        if (player != null) { player.release(); player = null; }
    }
}
