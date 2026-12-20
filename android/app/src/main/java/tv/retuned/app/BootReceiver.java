package tv.retuned.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent intent) {
        Log.i("RetunedBoot", "boot: " + intent.getAction());
        HomeKeyGuard.ensure(c, "boot");
        try { c.startForegroundService(new Intent(c, DoorbellService.class)); } catch (Exception e) { Log.w("RetunedBoot", "doorbell", e); }
        if (!MainActivity.inForeground) HomeKeyService.open(c, false);
    }
}
