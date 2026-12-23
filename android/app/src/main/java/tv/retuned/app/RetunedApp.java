package tv.retuned.app;

import android.app.Application;

/** Loads the saved hub address before any activity or service starts. */
public class RetunedApp extends Application {
    @Override
    public void onCreate() {
        super.onCreate();
        MainActivity.loadHub(this);
    }
}
