package tv.retuned.app;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.widget.Toast;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

public class Updater extends BroadcastReceiver {
    private static final String TAG = "RetunedUpdate";
    private static volatile boolean fetching = false;

    static File marker(Context c) { return new File(c.getFilesDir(), "self-update"); }
    static File apk(Context c, int vc) { return new File(c.getFilesDir(), "update-" + vc + ".apk"); }

    private static void toast(Context c, String msg) {
        new Handler(Looper.getMainLooper()).post(() -> Toast.makeText(c.getApplicationContext(), msg, Toast.LENGTH_LONG).show());
    }

    static boolean ready(Context c, int vc) { return apk(c, vc).isFile(); }

    static void prefetch(Context c, String url, int vc) {
        if (fetching || ready(c, vc) || vc <= BuildConfig.VERSION_CODE) return;
        fetching = true;
        File part = new File(c.getFilesDir(), "update-" + vc + ".part");
        try {
            File[] old = c.getFilesDir().listFiles((d, n) -> n.startsWith("update-"));
            if (old != null) for (File f : old) f.delete();
            HttpURLConnection h = (HttpURLConnection) new URL(url).openConnection();
            h.setConnectTimeout(10000); h.setReadTimeout(60000);
            if (h.getResponseCode() != 200) throw new Exception("hub answered " + h.getResponseCode());
            long len = h.getContentLengthLong(), done = 0;
            try (InputStream in = h.getInputStream(); OutputStream out = new FileOutputStream(part)) {
                byte[] b = new byte[1 << 16]; int n;
                while ((n = in.read(b)) > 0) { out.write(b, 0, n); done += n; }
            }
            if (len > 0 && done != len) throw new Exception("short download " + done + "/" + len);
            if (!part.renameTo(apk(c, vc))) throw new Exception("rename failed");
            Log.i(TAG, "update " + vc + " downloaded (" + done + " bytes) - ready");
        } catch (Exception e) {
            Log.w(TAG, "prefetch " + vc + " failed - will retry", e);
            part.delete();
        } finally { fetching = false; }
    }

    static void install(Context c, int vc) {
        File f = apk(c, vc);
        PackageInstaller.Session s = null;
        try {
            if (!f.isFile()) throw new Exception("update not downloaded yet");
            PackageInstaller pi = c.getPackageManager().getPackageInstaller();
            PackageInstaller.SessionParams p = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            p.setAppPackageName(c.getPackageName());
            if (Build.VERSION.SDK_INT >= 31) p.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
            int id = pi.createSession(p);
            s = pi.openSession(id);
            try (InputStream in = new FileInputStream(f); OutputStream out = s.openWrite("base.apk", 0, f.length())) {
                byte[] b = new byte[1 << 16]; int n;
                while ((n = in.read(b)) > 0) out.write(b, 0, n);
                s.fsync(out);
            }
            Log.i(TAG, "committing update " + vc + " (session " + id + ")");
            try { marker(c).createNewFile(); } catch (Exception ignored) { }
            Intent i = new Intent(c, Updater.class).setAction("tv.retuned.app.UPDATE_STATUS");
            int fl = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
            s.commit(PendingIntent.getBroadcast(c, id, i, fl).getIntentSender());
            s.close(); s = null;
        } catch (Exception e) {
            Log.w(TAG, "update failed", e);
            if (s != null) try { s.abandon(); } catch (Exception ignored) { }
            marker(c).delete();
            toast(c, "[re]tuned update failed: " + e.getMessage());
        }
    }

    @Override
    public void onReceive(Context c, Intent intent) {
        String a = intent.getAction();
        if (Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)) {
            File[] old = c.getFilesDir().listFiles((d, n) -> n.startsWith("update-"));
            if (old != null) for (File f : old) f.delete();
            if (marker(c).delete()) {
                Log.i(TAG, "updated - reopening [re]tuned");
                c.startActivity(new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            }
            return;
        }
        int st = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, -999);
        if (st == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirm != null) { confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); c.startActivity(confirm); }
        } else if (st != PackageInstaller.STATUS_SUCCESS) {
            marker(c).delete();
            String m = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
            Log.w(TAG, "install status " + st + " " + m);
            if (st != PackageInstaller.STATUS_FAILURE_ABORTED) toast(c, "[re]tuned update didn't install" + (m != null ? ": " + m : ""));
        }
    }
}
