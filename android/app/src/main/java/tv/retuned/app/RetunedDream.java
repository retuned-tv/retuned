package tv.retuned.app;

import android.graphics.Color;
import android.net.Uri;
import android.service.dreams.DreamService;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

public class RetunedDream extends DreamService {
    private WebView web;

    @Override
    public void onAttachedToWindow() {
        super.onAttachedToWindow();
        if (MainActivity.hub.isEmpty()) { finish(); return; }   // not set up yet: nothing to show
        setInteractive(false);
        setFullscreen(true);
        String room = MainActivity.savedRoom(this);
        setScreenBright(!"bedroom".equals(room));
        web = new WebView(this);
        web.setBackgroundColor(Color.BLACK);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        web.setWebViewClient(new WebViewClient());
        setContentView(web);
        String url = MainActivity.hub + "/?room=" + Uri.encode(room) + "&screensaver=1";
        web.loadUrl(url);
    }

    @Override
    public void onDetachedFromWindow() {
        if (web != null) { web.destroy(); web = null; }
        super.onDetachedFromWindow();
    }
}
