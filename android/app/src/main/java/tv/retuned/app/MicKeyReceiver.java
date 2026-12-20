package tv.retuned.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

public class MicKeyReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        boolean down = i.getBooleanExtra("down", false);
        boolean used = DoorbellService.micKey(down);
        Log.i("RetunedTalk", "mic button " + (down ? "down" : "up") + (used ? " -> push-to-talk" : " (no doorbell pop-up)"));
    }
}
