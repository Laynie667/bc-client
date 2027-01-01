package club.bcclient.app;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.ViewGroup;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.TextView;

import androidx.appcompat.app.AppCompatActivity;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.Set;

// (v0.22, Laynie's phone list, Jan 1: "if our chat could pop out and be on screen, so if someone is working or out and
// about, they can at least be able to respond to what is going on in the room") The room's chat in Android's floating
// bubble, over any app (Android 11 and up). It's the same chat page as the game's own (mobile/src/chat.html), in its
// bubble kind: the room's chat, whispers and beeps, the quick replies; the chat servers stay with the game's own chat.
// The account's game window (GameActivity) feeds it the lines and carries what it says to the game, so that window has
// to be open (in the background, or in its small window, is fine).
public class ChatBubbleActivity extends AppCompatActivity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String URL = "https://" + HOST + "/assets/public/chat.html?bubble=1";
    private String acct;
    private WebView web;
    private JavaScriptReplyProxy page;
    private final ArrayList<String> waiting = new ArrayList<>();
    private WebViewAssetLoader assets;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        acct = getIntent().getStringExtra(GameActivity.EXTRA_ACCT);
        GameActivity game = acct == null || !Files.ID.matcher(acct).matches() ? null : Games.get(acct);
        FrameLayout frame = new FrameLayout(this);
        frame.setBackgroundColor(Color.rgb(0x21, 0x1b, 0x25));
        setContentView(frame);
        ViewCompat.setOnApplyWindowInsetsListener(frame, (v, ins) -> {
            Insets e = ins.getInsets(WindowInsetsCompat.Type.ime() | WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            v.setPadding(e.left, e.top, e.right, e.bottom);
            return WindowInsetsCompat.CONSUMED;
        });
        if (game == null || !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            TextView t = new TextView(this);
            t.setText(game == null ? "That game isn't open any more. Open it in the app, then pop its chat out again from its menu."
                    : "The chat needs a newer Android System WebView (update it from the Play Store).");
            t.setTextColor(Color.WHITE);
            t.setTextSize(16);
            t.setPadding(48, 48, 48, 48);
            frame.addView(t);
            return;
        }
        assets = new WebViewAssetLoader.Builder().addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this)).build();
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setTextZoom(100);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportMultipleWindows(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setBackgroundColor(Color.rgb(0x21, 0x1b, 0x25));
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);
        Set<String> mine = new HashSet<>();
        mine.add("https://" + HOST);
        WebViewCompat.addWebMessageListener(web, "bccChat", mine, (view, message, origin, isMainFrame, proxy) -> {
            if (!isMainFrame || message.getData() == null) return;
            page = proxy;
            JSONObject m;
            try { m = new JSONObject(message.getData()); } catch (Exception e) { return; }
            // (what came before the page was up is in the room so far, which its boot brings)
            if ("ready".equals(m.optString("t"))) waiting.clear();
            GameActivity g = Games.get(acct);
            if (g == null) { if ("ask".equals(m.optString("t"))) answer(m.optString("id"), null); return; }
            g.fromBubble(this, m);
        });
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                return HOST.equals(req.getUrl().getHost()) ? assets.shouldInterceptRequest(req.getUrl()) : null;
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (HOST.equals(u.getHost())) return false;
                String sc = u.getScheme() == null ? "" : u.getScheme();
                if (sc.equals("https") || sc.equals("http")) { try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (ActivityNotFoundException ignored) { /* nothing opens it */ } }
                return true;
            }
            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) { page = null; }
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) { finish(); return true; }
        });
        frame.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        game.attachBubble(this);
        web.loadUrl(URL);
    }

    void post(String s) {
        if (page == null) { if (waiting.size() < 500) waiting.add(s); return; }
        try { page.postMessage(s); } catch (Exception e) { page = null; if (waiting.size() < 500) waiting.add(s); }
    }

    void answer(String id, Object v) {
        JSONObject o = new JSONObject();
        try { o.put("t", "answer"); o.put("id", id); o.put("v", v == null ? JSONObject.NULL : v); } catch (Exception ignored) { return; }
        post(o.toString());
    }

    private void shown(boolean on) {
        JSONObject o = new JSONObject();
        try { o.put("t", "shown"); o.put("on", on); } catch (Exception ignored) { return; }
        post(o.toString());
    }

    @Override protected void onResume() { super.onResume(); shown(true); }
    @Override protected void onPause() { shown(false); super.onPause(); }

    @Override protected void onDestroy() {
        GameActivity g = acct == null ? null : Games.get(acct);
        if (g != null) g.detachBubble(this);
        if (web != null) { ((ViewGroup) web.getParent()).removeView(web); web.destroy(); web = null; }
        super.onDestroy();
    }
}
