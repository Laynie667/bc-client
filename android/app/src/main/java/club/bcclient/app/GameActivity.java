package club.bcclient.app;

import android.Manifest;
import android.app.ActivityManager;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.PictureInPictureParams;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.Log;
import android.util.Rational;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.InputMethodManager;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.app.Person;
import androidx.core.app.RemoteInput;
import androidx.core.content.pm.ShortcutInfoCompat;
import androidx.core.content.pm.ShortcutManagerCompat;
import androidx.core.graphics.drawable.IconCompat;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.ProfileStore;
import androidx.webkit.ScriptHandler;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

// One account's game: the official game from its own site, in a WebView with that account's own storage (its own
// profile, so accounts never share a sign-in, FUSAM's picks or anything else), the client's helper and the account's
// add-ons put in before the game's own scripts (the desktop's gamewin.js + preload.js, for a phone). Each account is its
// own task, so they sit side by side in the phone's recent apps. Back opens the client's menu; leaving the app can
// shrink the game into a floating window (picture in picture: the room without the chat, or the farm's visor).
public class GameActivity extends AppCompatActivity {
    static final String EXTRA_ACCT = "acct";
    static final String EXTRA_RELOAD = "reload";
    static final String ALERTS = "addon-alerts";
    // (v0.14) opened from a chat alert: straight to the chat
    static final String EXTRA_CHAT = "chat";
    private static final String TAG = "BCC";
    // every address the game itself lives at (the same list as the desktop's hosts.js)
    private static final String[] GAME_DOMAINS = { "bondageprojects.elementfx.com", "bondage-europe.com", "bondageeurope.com", "bondage-asia.com", "bondageprojects.com" };

    private String acct, label = "Game";
    private JSONObject boot, account;
    private FrameLayout frame;
    private WebView web;
    private ScriptHandler script;
    private JavaScriptReplyProxy reply;
    private final Set<String> rules = new HashSet<>();
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newCachedThreadPool();
    private String shim, agent, runner;

    private JSONObject tokens = new JSONObject();
    private final Set<String> fetchers = new HashSet<>();
    private final Map<String, JSONObject> gm = new HashMap<>();
    private final Set<String> gmDirty = new HashSet<>();

    private JSONObject status = new JSONObject();
    private JSONArray menu = new JSONArray();
    private int askSeq = 0;
    private final Map<String, Answer> asks = new HashMap<>();

    // signing in (the desktop's signIn): only with a password she saved, only as often as it makes sense
    private int loginTries = 0;
    private long loginAt = 0;
    private boolean loginPaused = false, autoLoginDone = false;
    // after a crash: where she was, for a few minutes
    private String restoreRoom = "";
    private long restoreUntil = 0;
    private final long[] crashes = new long[5];
    private int crashCount = 0;

    private boolean full, keepOn, pipAuto, inPip;
    private String pipMode = "game";
    // (v0.22, Laynie's phone list, Jan 1) which way up ("turn", "sideways", "upright"); upright the game is a handheld:
    // the room on top, the chat docked under it with a row of big buttons. pipChat: the room's last lines along the
    // small window. phone: the chat's phone settings (alerts, quick replies, away), from the app's Settings.
    private String orient = "turn";
    private boolean pipChat = true, docked = false, imeUp = false, awayOn = false;
    private int turned = -1;   // (the Back menu's "turn": this window held one way till it closes)
    private JSONObject phone = new JSONObject();
    // alerts with a Reply, one conversation each (a person's whispers, beeps or private messages; the room's lines)
    private final Map<String, Conv> convs = new HashMap<>();
    static final String CHAT_ALERTS = "chat-alerts", ROOM_ALERTS = "chat-room";
    static final class Conv { String kind = "", name = "", room = ""; int from, host; final java.util.ArrayList<Object[]> lines = new java.util.ArrayList<>(); }
    // (v0.22) the floating chat bubble (ChatBubbleActivity): it's fed what the chat page gets, and starts from the last lines
    private java.lang.ref.WeakReference<ChatBubbleActivity> bubble;
    private final java.util.ArrayList<JSONObject> lately = new java.util.ArrayList<>();
    private Object lastMe, lastRoom, lastPeople;
    // (v0.22) a view's own shape (the visor's film), from the page: the small window takes it
    private double pipAspect = 0;
    private ValueCallback<Uri[]> fileCb;
    private ActivityResultLauncher<Intent> filePick;

    // (v0.14) the chat over the game: the desktop's chat panel, in a page of the app's own (mobile/src/chat.html), its
    // room chat and beeps from the game's helper and the servers this account joined. It sits behind the game till it's
    // asked for (still running, so the servers stay connected), and comes to the front over it.
    private static final String CHAT_HOST = "appassets.androidplatform.net";
    private static final String CHAT_URL = "https://" + CHAT_HOST + "/assets/public/chat.html";
    private static final java.util.regex.Pattern CHAT_FILE = java.util.regex.Pattern.compile("^(servers/(joined|keys)-[A-Za-z0-9_-]{1,64}\\.json|prefs\\.json)$");
    private WebView chatWeb;
    private JavaScriptReplyProxy chatReply;
    private boolean chatShown = false, chatWanted = false, resumed = false;
    private final java.util.ArrayList<String> chatQ = new java.util.ArrayList<>();
    private WebViewAssetLoader chatAssets;

    interface Answer { void on(Object v); }

    // ── start ───────────────────────────────────────────────────────
    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        acct = getIntent().getStringExtra(EXTRA_ACCT);
        if (acct == null || !Files.ID.matcher(acct).matches() || !readBoot()) { Log.w(TAG, "a game window with nothing to open: closed"); finishAndRemoveTask(); return; }
        try {
            shim = Files.asset(this, "bcc/shim.js");
            agent = Files.asset(this, "bcc/agent.js");
            runner = Files.asset(this, "bcc/runner.js");
        } catch (Exception e) {
            Toast.makeText(this, "The app is missing a piece of itself: reinstall it.", Toast.LENGTH_LONG).show();
            finishAndRemoveTask();
            return;
        }
        for (String d : GAME_DOMAINS) { rules.add("https://" + d); rules.add("https://*." + d); }

        if (Build.VERSION.SDK_INT >= 33) setTaskDescription(new ActivityManager.TaskDescription.Builder().setLabel(label).setBackgroundColor(Color.BLACK).build());
        else setTaskDescription(new ActivityManager.TaskDescription(label));
        if (Build.VERSION.SDK_INT >= 28) getWindow().getAttributes().layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        frame = new FrameLayout(this);
        frame.setBackgroundColor(Color.BLACK);
        setContentView(frame);
        ViewCompat.setOnApplyWindowInsetsListener(frame, (v, ins) -> {
            Insets cut = ins.getInsets(WindowInsetsCompat.Type.displayCutout());
            Insets sys = full ? Insets.NONE : ins.getInsets(WindowInsetsCompat.Type.systemBars());
            Insets ime = ins.getInsets(WindowInsetsCompat.Type.ime());
            boolean typing = ime.bottom > 0;
            if (typing != imeUp) { imeUp = typing; ui.post(this::layoutScreen); }
            if (inPip) v.setPadding(0, 0, 0, 0);
            else v.setPadding(Math.max(cut.left, sys.left), Math.max(cut.top, sys.top), Math.max(cut.right, sys.right),
                    Math.max(Math.max(cut.bottom, sys.bottom), ime.bottom));
            return WindowInsetsCompat.CONSUMED;
        });
        applyScreen();
        frame.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> { if (r - l != or - ol || b - t != ob - ot) ui.post(this::layoutScreen); });

        filePick = registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), r -> {
            if (fileCb != null) { fileCb.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(r.getResultCode(), r.getData())); fileCb = null; }
        });
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() { if (chatShown) hideChat(); else showMenu(); }
        });

        makeWebView();
        makeChatView();
        chatWanted = getIntent().getBooleanExtra(EXTRA_CHAT, false);
        Games.put(this, acct, this, label, account.optBoolean("keepAlive", false));
        updatePip();
        Log.i(TAG, label + ": opening " + boot.optString("url") + " (profile " + (WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE) ? "own" : "shared") + ", " + (script != null ? "scripts first" : "scripts late") + ")");
        web.loadUrl(boot.optString("url"));
        askNotifications();
    }

    private boolean readBoot() {
        try {
            boot = new JSONObject(Files.read(new File(Files.root(this, "boot"), acct + ".json")));
            account = boot.optJSONObject("acct");
            if (account == null || !acct.equals(account.optString("id"))) return false;
            label = account.optString("label", "Game");
            if (!isGame(Uri.parse(boot.optString("url")))) return false;
            JSONObject t = boot.optJSONObject("tokens");
            tokens = t == null ? new JSONObject() : t;
            fetchers.clear();
            JSONArray f = boot.optJSONArray("fetchers");
            if (f != null) for (int i = 0; i < f.length(); i++) fetchers.add(f.optString(i));
            JSONObject screen = boot.optJSONObject("screen");
            full = screen != null && screen.optBoolean("full", true);
            keepOn = screen == null || screen.optBoolean("keepOn", true);
            pipAuto = screen == null || screen.optBoolean("pipAuto", true);
            orient = screen == null ? "turn" : screen.optString("orient", screen.optBoolean("landscape", false) ? "sideways" : "turn");
            pipChat = screen == null || screen.optBoolean("pipChat", true);
            JSONObject ph = boot.optJSONObject("phone");
            phone = ph == null ? new JSONObject() : ph;
            turned = -1;
            applyOrient();
            loadGm();
            return true;
        } catch (Exception e) {
            Log.w(TAG, "couldn't read what this game gets", e);
            return false;
        }
    }

    // (turns with the phone, minding its rotation lock: with the lock on, Android offers its own rotate button)
    private void applyOrient() {
        int o = turned >= 0 ? turned : "sideways".equals(orient) ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                : "upright".equals(orient) ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT : ActivityInfo.SCREEN_ORIENTATION_FULL_USER;
        setRequestedOrientation(o);
    }

    private void applyScreen() {
        if (keepOn) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        WindowInsetsControllerCompat c = WindowCompat.getInsetsController(getWindow(), frame);
        if (full) {
            c.hide(WindowInsetsCompat.Type.systemBars());
            c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        } else {
            c.show(WindowInsetsCompat.Type.systemBars());
        }
        ViewCompat.requestApplyInsets(frame);
    }

    private void makeWebView() {
        web = new WebView(this);
        // each account its own profile: its own cookies, storage, FUSAM picks (must come before anything else on it)
        if (WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) {
            String p = "acct-" + acct;
            ProfileStore.getInstance().getOrCreateProfile(p);
            WebViewCompat.setProfile(web, p);
        }
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setTextZoom(100);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportMultipleWindows(false);
        web.setBackgroundColor(Color.BLACK);
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(web, "bccNative", rules, (view, message, origin, isMainFrame, proxy) -> {
                if (!isMainFrame) return;
                String d = message.getData();
                if (d != null) onMessage(d, proxy);
            });
        }
        installScript();
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (isGame(u)) return false;
                String sc = u.getScheme() == null ? "" : u.getScheme();
                if (sc.equals("http") || sc.equals("https") || sc.equals("mailto")) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (ActivityNotFoundException ignored) { /* nothing opens it */ }
                }
                return true;
            }
            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
                reply = null;
                // (an old WebView with no document-start scripts: put them in as early as it lets us)
                if (script == null && isGame(Uri.parse(url))) view.evaluateJavascript(compose(), null);
            }
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                if (view == web) crashed(detail.didCrash());
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (fileCb != null) fileCb.onReceiveValue(null);
                fileCb = cb;
                try { filePick.launch(params.createIntent()); } catch (ActivityNotFoundException e) { fileCb = null; return false; }
                return true;
            }
            @Override public boolean onConsoleMessage(ConsoleMessage m) {
                if (m.message() != null && m.message().contains("[BC Client]")) Log.i(TAG, label + ": " + m.message());
                return false;
            }
        });
        frame.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        if (chatShown && chatWeb != null) chatWeb.bringToFront();
        ui.post(this::layoutScreen);
    }

    // what goes into the page first: the bridge (with this account's add-on storage and keys), the helper, the add-ons
    private String compose() {
        JSONObject b = new JSONObject();
        try {
            JSONObject g = new JSONObject();
            for (Map.Entry<String, JSONObject> e : gm.entrySet()) g.put(e.getKey(), e.getValue());
            b.put("gm", g);
            b.put("tokens", tokens);
            JSONObject conf = boot.optJSONObject("conf");
            b.put("conf", conf == null ? new JSONObject() : conf);
        } catch (Exception ignored) { /* plain values */ }
        JSONArray entries = boot.optJSONArray("entries");
        return "(function(){var BOOT=" + b + ";\n" + shim + "\n})();\n" + agent + "\n;(function(){var ENTRIES=" + (entries == null ? "[]" : entries.toString()) + ";\n" + runner + "\n})();\n";
    }

    private void installScript() {
        if (web == null || !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return;
        if (script != null) script.remove();
        script = WebViewCompat.addDocumentStartJavaScript(web, compose(), rules);
    }

    static boolean isGame(Uri u) {
        if (u == null || !"https".equals(u.getScheme()) || u.getHost() == null) return false;
        String h = u.getHost().toLowerCase(java.util.Locale.ROOT);
        for (String d : GAME_DOMAINS) if (h.equals(d) || h.endsWith("." + d)) return true;
        return false;
    }

    // ── the page's messages ─────────────────────────────────────────
    private void onMessage(String data, JavaScriptReplyProxy proxy) {
        reply = proxy;
        JSONObject m;
        try { m = new JSONObject(data); } catch (Exception e) { return; }
        switch (m.optString("t")) {
            case "hello": break;
            case "gm": gmSet(m); break;
            case "xhr": xhr(m); break;
            case "status": { JSONObject s = m.optJSONObject("s"); if (s != null) onStatus(s); break; }
            case "answer": { Answer a = asks.remove(m.optString("ask")); if (a != null) a.on(m.opt("v")); break; }
            case "notify": alert(m.optJSONObject("n")); break;
            case "menu": { JSONArray l = m.optJSONArray("list"); menu = l == null ? new JSONArray() : l; break; }
            case "log": Log.i(TAG, label + " page: " + String.valueOf(m.opt("e")).replace('\n', ' ')); break;
            // (v0.14) for the chat: lines the game showed, and handshakes for chat servers the game delivered
            case "chat": chatRelay("chat", m.opt("b")); break;
            case "net": chatRelay("net", m.opt("b")); break;
            default: break;
        }
    }

    // ── (v0.22) upright, a handheld: the game on top, the chat docked under it ──────────
    // In a room the game's own chat steps aside (the helper's chat-fill, as on the computer with its chat panel open) and
    // the room fills a square on top; anywhere else the game keeps its whole picture, twice as wide as it's tall, and
    // the chat has the rest. While typing, the game shrinks to its whole picture, so the chat keeps room to read.
    private void layoutScreen() {
        if (frame == null || web == null || isFinishing()) return;
        int w = frame.getWidth() - frame.getPaddingLeft() - frame.getPaddingRight();
        int h = frame.getHeight() - frame.getPaddingTop() - frame.getPaddingBottom();
        if (w <= 0 || h <= 0) return;
        boolean up = !inPip && chatWeb != null && h > w * 1.15;
        boolean was = docked;
        docked = up;
        int gh = ViewGroup.LayoutParams.MATCH_PARENT, top = 0;
        if (docked) {
            boolean room = "ChatRoom".equals(status.optString("screen"));
            gh = imeUp || !room ? Math.round(w / 2f) : Math.min(w, Math.round(h * 0.55f));
            top = chatShown ? 0 : gh;
        }
        place(web, gh, 0);
        if (chatWeb != null) place(chatWeb, ViewGroup.LayoutParams.MATCH_PARENT, top);
        if (was != docked) {
            JSONObject d = new JSONObject();
            try { d.put("on", docked); } catch (Exception ignored) { /* plain value */ }
            send("chat-fill", d);
            tellShown();
        }
    }

    private static void place(View v, int height, int top) {
        FrameLayout.LayoutParams p = (FrameLayout.LayoutParams) v.getLayoutParams();
        if (p == null) return;
        if (p.height == height && p.topMargin == top && p.width == ViewGroup.LayoutParams.MATCH_PARENT) return;
        p.width = ViewGroup.LayoutParams.MATCH_PARENT; p.height = height; p.topMargin = top; p.gravity = android.view.Gravity.TOP;
        v.setLayoutParams(p);
    }

    // what the chat page is told: up (over the game, or docked under it) or not
    private void tellShown() {
        JSONObject o = new JSONObject();
        try { o.put("t", "shown"); o.put("on", chatShown || docked); o.put("dock", docked && !chatShown); } catch (Exception ignored) { return; }
        chatSendRaw(o.toString());
    }

    // ── (v0.14) the chat over the game ───────────────────────────────
    private void makeChatView() {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return;
        if (chatAssets == null) chatAssets = new WebViewAssetLoader.Builder().addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this)).build();
        chatWeb = new WebView(this);
        WebSettings s = chatWeb.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        // (a host's second way in can be a plain ws:// address: what goes through it is sealed by the page itself)
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setTextZoom(100);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportMultipleWindows(false);
        chatWeb.setBackgroundColor(Color.rgb(0x21, 0x1b, 0x25));
        Set<String> mine = new HashSet<>();
        mine.add("https://" + CHAT_HOST);
        WebViewCompat.addWebMessageListener(chatWeb, "bccChat", mine, (view, message, origin, isMainFrame, proxy) -> {
            if (!isMainFrame) return;
            String d = message.getData();
            if (d != null) onChatMessage(d, proxy);
        });
        chatWeb.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                return CHAT_HOST.equals(req.getUrl().getHost()) ? chatAssets.shouldInterceptRequest(req.getUrl()) : null;
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (CHAT_HOST.equals(u.getHost())) return false;
                openOutside(u);
                return true;
            }
            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) { chatReply = null; }
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                if (view == chatWeb) {
                    frame.removeView(chatWeb); chatWeb.destroy(); chatWeb = null; chatReply = null;
                    boolean was = chatShown; chatShown = false;
                    ui.postDelayed(() -> { if (!isFinishing() && !isDestroyed()) { makeChatView(); if (was) showChat(); } }, 1500);
                }
                return true;
            }
        });
        chatWeb.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (fileCb != null) fileCb.onReceiveValue(null);
                fileCb = cb;
                try { filePick.launch(params.createIntent()); } catch (ActivityNotFoundException e) { fileCb = null; return false; }
                return true;
            }
            @Override public boolean onConsoleMessage(ConsoleMessage m) {
                if (m.message() != null && m.message().contains("[BC Client]")) Log.i(TAG, label + " chat: " + m.message());
                return false;
            }
        });
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);
        // (behind the game, till it's asked for)
        frame.addView(chatWeb, 0, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        chatWeb.loadUrl(CHAT_URL);
        ui.post(this::layoutScreen);
    }

    private void showChat() {
        if (chatWeb == null) { Toast.makeText(this, "The chat needs a newer Android System WebView (update it from the Play Store).", Toast.LENGTH_LONG).show(); return; }
        chatShown = true;
        chatWeb.bringToFront();
        chatWeb.requestFocus();
        layoutScreen();
        tellShown();
    }

    private void hideChat() {
        chatShown = false;
        if (chatWeb != null) {
            InputMethodManager im = (InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
            if (im != null) im.hideSoftInputFromWindow(chatWeb.getWindowToken(), 0);
        }
        if (web != null) { web.bringToFront(); web.requestFocus(); }
        layoutScreen();
        tellShown();
    }

    private void chatPost(JSONObject o, String t, Object v) {
        try { o.put("t", t); if ("app".equals(t)) o.put("front", resumed); else if (v != null && !"shown".equals(t)) o.put("b", v); if ("shown".equals(t)) o.put("on", v); } catch (Exception ignored) { return; }
        chatSendRaw(o.toString());
    }

    private void chatRelay(String type, Object b) {
        if (b == null) return;
        chatPost(new JSONObject(), type, b);
        if ("chat".equals(type) && b instanceof JSONObject) {
            JSONObject x = (JSONObject) b;
            if (x.has("me")) lastMe = x.opt("me");
            if (x.has("room")) lastRoom = x.opt("room");
            if (x.has("people")) lastPeople = x.opt("people");
            JSONArray ms = x.optJSONArray("msgs");
            if (ms != null) for (int i = 0; i < ms.length(); i++) { JSONObject m = ms.optJSONObject(i); if (m != null) lately.add(m); }
            while (lately.size() > 150) lately.remove(0);
            ChatBubbleActivity bb = bubble == null ? null : bubble.get();
            if (bb != null) { JSONObject o = new JSONObject(); try { o.put("t", "chat"); o.put("b", b); } catch (Exception ignored) { return; } bb.post(o.toString()); }
        }
    }

    private void chatSendRaw(String s) {
        if (chatReply == null) { if (chatQ.size() < 500) chatQ.add(s); return; }
        try { chatReply.postMessage(s); } catch (Exception e) { chatReply = null; if (chatQ.size() < 500) chatQ.add(s); }
    }

    private File chatDir() { return new File(Files.root(this, "chat"), acct); }

    private void onChatMessage(String data, JavaScriptReplyProxy proxy) {
        JSONObject m;
        try { m = new JSONObject(data); } catch (Exception e) { return; }
        String t = m.optString("t");
        chatReply = proxy;
        if ("ready".equals(t)) { chatBoot(); return; }
        switch (t) {
            case "ask": {
                final String id = m.optString("id"), type = m.optString("type");
                if (!"chat-say".equals(type) && !"net-send".equals(type) && !"quick".equals(type)) break;
                JSONObject d = m.optJSONObject("d");
                if (d == null) d = new JSONObject();
                if (reply == null) { chatAnswer(id, null); break; }
                ask(type, d, v -> chatAnswer(id, v));
                break;
            }
            case "save": chatSave(m.optString("name"), m.isNull("text") ? null : m.optString("text", null)); break;
            case "notify":
                if (!(chatShown || docked) || !resumed) chatNote(m);
                break;
            case "hide": hideChat(); break;
            case "full": if (m.optBoolean("on", true)) showChat(); else hideChat(); break;
            case "pop": popBubble(); break;
            case "open": openOutside(Uri.parse(m.optString("url"))); break;
            case "test": Log.i(TAG, label + " chat self-test: " + m.opt("r")); break;
            default: break;
        }
    }

    private void chatAnswer(String id, Object v) {
        JSONObject o = new JSONObject();
        try { o.put("t", "answer"); o.put("id", id); o.put("v", v == null ? JSONObject.NULL : v); } catch (Exception ignored) { return; }
        chatSendRaw(o.toString());
    }

    // what the chat page gets first: whose it is, and what it kept last time (the servers joined, its key, its settings)
    private void chatBoot() {
        final String a = acct, l = label;
        final boolean sh = chatShown;
        io.execute(() -> {
            JSONObject files = new JSONObject();
            File dir = chatDir();
            try {
                File p = new File(dir, "prefs.json");
                if (p.isFile()) files.put("prefs.json", Files.read(p));
                File[] list = new File(dir, "servers").listFiles();
                if (list != null) for (File f : list) {
                    String name = "servers/" + f.getName();
                    if (f.isFile() && CHAT_FILE.matcher(name).matches()) files.put(name, Files.read(f));
                }
            } catch (Exception e) { Log.w(TAG, "the chat's files", e); }
            JSONObject b = new JSONObject();
            try { b.put("t", "boot"); b.put("acct", a); b.put("label", l); b.put("shown", sh); b.put("files", files);
                // (v0.18) the app's words as picked in its Settings ("" = the phone's language)
                b.put("uiLang", boot != null ? boot.optString("uiLang", "") : "");
                b.put("phone", phone); } catch (Exception ignored) { return; }
            ui.post(() -> {
                if (chatReply == null) return;
                java.util.ArrayList<String> q = new java.util.ArrayList<>(chatQ);
                chatQ.clear();
                try { chatReply.postMessage(b.toString()); } catch (Exception e) { chatReply = null; return; }
                for (String s : q) chatSendRaw(s);
                tellShown();
                chatPost(new JSONObject(), "app", null);
                if (chatWanted) { chatWanted = false; showChat(); }
            });
        });
    }

    private void chatSave(String name, String text) {
        if (name == null || !CHAT_FILE.matcher(name).matches() || (text != null && text.length() > 4 * 1048576)) return;
        final File f = new File(chatDir(), name);
        io.execute(() -> {
            try {
                if (text == null) { //noinspection ResultOfMethodCallIgnored
                    f.delete(); }
                else Files.write(f, text);
            } catch (Exception e) { Log.w(TAG, "couldn't keep the chat's " + name, e); }
        });
    }

    private void openOutside(Uri u) {
        String sc = u == null || u.getScheme() == null ? "" : u.getScheme();
        if (!sc.equals("https") && !sc.equals("http")) return;
        try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (ActivityNotFoundException ignored) { /* nothing opens it */ }
    }

    // (v0.22) away: a while after the app goes to the background the game says so (the app's Settings: the game's own
    // away bubble, the note whispers and beeps get); back in front, at once. The wait keeps a quick look at another
    // app from flicking the bubble on and off in the room.
    private final Runnable goAway = () -> away(true);
    @Override protected void onResume() {
        super.onResume(); resumed = true;
        ui.removeCallbacks(goAway);
        if (awayOn) away(false);
        chatPost(new JSONObject(), "app", null);
    }
    @Override protected void onPause() {
        resumed = false; super.onPause();
        chatPost(new JSONObject(), "app", null);
        if (!isFinishing()) { ui.removeCallbacks(goAway); ui.postDelayed(goAway, 20000); }
    }

    private void away(boolean on) {
        JSONObject a = phone.optJSONObject("away");
        if (on && (a == null || (!a.optBoolean("bubble", true) && !a.optBoolean("reply", false)))) return;
        awayOn = on;
        JSONObject d = new JSONObject();
        try {
            d.put("on", on);
            if (a != null) { d.put("note", a.optString("note", "")); d.put("reply", a.optBoolean("reply", false)); d.put("bubble", a.optBoolean("bubble", true)); }
        } catch (Exception ignored) { return; }
        ask("away", d, null);
    }

    private void send(String type, JSONObject d) {
        if (reply == null || !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return;
        JSONObject o = new JSONObject();
        try { o.put("type", type); o.put("d", d == null ? new JSONObject() : d); } catch (Exception ignored) { return; }
        try { reply.postMessage(o.toString()); } catch (Exception e) { reply = null; }
    }

    private void ask(String type, JSONObject d, Answer a) {
        String id = "a" + (++askSeq);
        try { d.put("ask", id); } catch (Exception ignored) { return; }
        if (a != null) { asks.put(id, a); ui.postDelayed(() -> asks.remove(id), 30000); }
        send(type, d);
    }

    private boolean own(String id, String tok) { return id != null && tok != null && !tok.isEmpty() && tok.equals(tokens.optString(id, null)); }

    // ── an add-on's own storage (GM_setValue): kept per account, per add-on ─────────
    private File gmFile(String id) { return new File(new File(Files.root(this, "gm"), acct), id + ".json"); }

    private void loadGm() {
        gm.clear();
        for (Iterator<String> it = tokens.keys(); it.hasNext(); ) {
            String id = it.next();
            if (!Files.ID.matcher(id).matches()) continue;
            JSONObject v = new JSONObject();
            File f = gmFile(id);
            if (f.isFile()) { try { v = new JSONObject(Files.read(f)); } catch (Exception e) { Log.w(TAG, "an add-on's storage couldn't be read: " + id); } }
            gm.put(id, v);
        }
    }

    private final Runnable gmSave = this::saveGm;
    private final Runnable gmRefresh = this::installScript;

    private void gmSet(JSONObject m) {
        String id = m.optString("id"), tok = m.optString("tok"), k = m.optString("k");
        if (!own(id, tok) || k.isEmpty()) return;
        JSONObject store = gm.get(id);
        if (store == null) { store = new JSONObject(); gm.put(id, store); }
        try { if (m.isNull("v")) store.remove(k); else store.put(k, m.optString("v")); } catch (Exception ignored) { return; }
        gmDirty.add(id);
        ui.removeCallbacks(gmSave); ui.postDelayed(gmSave, 2000);
        // (a reload, the game's or ours, should start from what the add-ons have now)
        ui.removeCallbacks(gmRefresh); ui.postDelayed(gmRefresh, 5000);
    }

    private void saveGm() {
        final Map<String, String> out = new HashMap<>();
        for (String id : gmDirty) { JSONObject s = gm.get(id); if (s != null) out.put(id, s.toString()); }
        gmDirty.clear();
        if (out.isEmpty()) return;
        Runnable w = () -> { for (Map.Entry<String, String> e : out.entrySet()) { try { Files.write(gmFile(e.getKey()), e.getValue()); } catch (Exception x) { Log.w(TAG, "couldn't keep an add-on's storage", x); } } };
        if (io.isShutdown()) w.run(); else io.execute(w);
    }

    // ── an add-on's web request ────────────────────────────────────
    private void xhr(JSONObject m) {
        final String id = m.optString("id"), req = m.optString("req");
        if (!own(id, m.optString("tok"))) return;
        final JSONObject o = m.optJSONObject("o");
        if (o == null) return;
        if (!fetchers.contains(id)) { xhrDone(req, Http.err("this add-on didn't ask to make web requests (@grant GM_xmlhttpRequest)", false)); return; }
        final String base = web == null ? null : web.getUrl();
        io.execute(() -> { JSONObject r = Http.request(o, base); ui.post(() -> xhrDone(req, r)); });
    }

    private void xhrDone(String req, JSONObject r) {
        JSONObject d = new JSONObject();
        try { d.put("id", req); d.put("r", r); } catch (Exception ignored) { return; }
        send("xhr", d);
    }

    // ── where the game is, every couple of seconds ──────────────────
    private String lastScreen = "";
    private void onStatus(JSONObject s) {
        status = s;
        Games.status(acct, s);
        JSONObject p = s.optJSONObject("pip");
        String mode = p == null ? "game" : p.optString("mode", "game");
        double aspect = p == null ? 0 : p.optDouble("aspect", 0);
        if (Double.isNaN(aspect) || aspect < 0.4 || aspect > 2.4) aspect = 0;
        if (!mode.equals(pipMode) || Math.abs(aspect - pipAspect) > 0.02) { pipMode = mode; pipAspect = aspect; updatePip(); }
        boolean room = "ChatRoom".equals(s.optString("screen")), wasRoom = "ChatRoom".equals(lastScreen);
        lastScreen = s.optString("screen");
        if (docked && room != wasRoom) layoutScreen();
        if (s.optBoolean("fill", false) != docked) { JSONObject d = new JSONObject(); try { d.put("on", docked); } catch (Exception ignored) { /* plain value */ } send("chat-fill", d); }
        signIn();
    }

    private void signIn() {
        String screen = status.optString("screen");
        boolean onLogin = "Login".equals(screen), onRelog = "Relog".equals(screen);
        long now = System.currentTimeMillis();
        if (!onLogin && !onRelog) {
            if (status.optInt("member", 0) > 0) { loginTries = 0; loginPaused = false; rejoin(); }
            return;
        }
        if (!status.optBoolean("connected") || status.optBoolean("loginBusy") || status.optInt("queue", -1) >= 0) return;
        String name = account.optString("loginName", "");
        if (name.isEmpty() || !Vault.has(this, acct)) return;
        boolean relog = account.optBoolean("autoRelog", false), login = account.optBoolean("autoLogin", false);
        boolean fresh = now < restoreUntil;
        boolean wanted = onRelog ? relog : (relog && fresh) || (login && !autoLoginDone);
        if (!wanted || loginPaused || now - loginAt < 20000) return;
        if (loginTries > 0 && status.optString("loginError").contains("InvalidNamePassword")) {
            loginPaused = true;
            note(label + ": the saved password didn't work", "Type it again in the account's settings in the app.");
            return;
        }
        if (loginTries >= 3) { loginPaused = true; return; }
        if (web == null || !isGame(Uri.parse(String.valueOf(web.getUrl())))) return;
        String pw = Vault.get(this, acct);
        if (pw == null) return;
        loginTries++;
        loginAt = now;
        if (onLogin) autoLoginDone = true;
        JSONObject d = new JSONObject();
        try { d.put("name", name); d.put("pw", pw); } catch (Exception ignored) { return; }
        ask("login", d, null);
    }

    private void rejoin() {
        if (restoreUntil == 0) return;
        String room = restoreRoom;
        boolean go = System.currentTimeMillis() < restoreUntil && !room.isEmpty() && account.optBoolean("rejoin", true);
        restoreUntil = 0;
        restoreRoom = "";
        if (!go) return;
        JSONObject d = new JSONObject();
        try { d.put("room", room); } catch (Exception ignored) { return; }
        ask("join", d, null);
    }

    // ── the page died (out of memory, or the phone took it back): a fresh one, signed back in, back in the room ──
    private void crashed(boolean didCrash) {
        long now = System.currentTimeMillis();
        int recent = 0;
        for (long t : crashes) if (now - t < 600000) recent++;
        crashes[crashCount++ % crashes.length] = now;
        restoreRoom = status.optString("room", "");
        restoreUntil = now + 300000;
        loginTries = 0;
        loginPaused = false;
        if (script != null) { try { script.remove(); } catch (Exception ignored) { /* the old page is gone anyway */ } }
        script = null;
        reply = null;
        if (web != null) { frame.removeView(web); web.destroy(); web = null; }
        Log.w(TAG, label + ": the game's page " + (didCrash ? "crashed" : "was closed by the phone to free memory"));
        if (recent >= crashes.length - 1) {
            note(label + ": the game keeps crashing", "The app stopped restarting it. Try safe mode (no add-ons) from the app's home screen.");
            return;
        }
        ui.postDelayed(() -> {
            if (isFinishing() || isDestroyed()) return;
            makeWebView();
            web.loadUrl(boot.optString("url"));
        }, 1500);
    }

    // ── picture in picture: the room without the chat, the farm's visor, or the whole game ──────────
    private boolean pipOk() {
        return Build.VERSION.SDK_INT >= 26 && getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE);
    }

    private PictureInPictureParams pipParams() {
        Rational r;
        if ("room".equals(pipMode)) r = new Rational(1, 1);
        else if ("view".equals(pipMode) && pipAspect > 0) {
            // (the film's own shape, so it fills the little window: Android takes 1:2.39 to 2.39:1)
            double a = Math.max(1 / 2.35, Math.min(2.35, pipAspect));
            r = new Rational((int) Math.round(a * 1000), 1000);
        } else if ("view".equals(pipMode) && frame != null && frame.getWidth() > 0 && frame.getHeight() > 0) {
            double a = Math.max(1 / 2.3, Math.min(2.3, (double) frame.getWidth() / frame.getHeight()));
            r = new Rational((int) Math.round(a * 1000), 1000);
        } else r = new Rational(2, 1);
        PictureInPictureParams.Builder b = new PictureInPictureParams.Builder().setAspectRatio(r);
        // (where on the screen the small window's picture is now, for a smooth shrink: the room is the left of the game)
        android.graphics.Rect hint = new android.graphics.Rect();
        if (frame != null && frame.getGlobalVisibleRect(hint) && hint.width() > 0 && hint.height() > 0) {
            double want = (double) r.getNumerator() / r.getDenominator(), have = (double) hint.width() / hint.height();
            if (have > want) { int w = (int) Math.round(hint.height() * want); if ("room".equals(pipMode)) hint.right = hint.left + w; else { hint.left += (hint.width() - w) / 2; hint.right = hint.left + w; } }
            else if (have < want) { int h = (int) Math.round(hint.width() / want); hint.top += (hint.height() - h) / 2; hint.bottom = hint.top + h; }
            b.setSourceRectHint(hint);
        }
        if (Build.VERSION.SDK_INT >= 31) b.setAutoEnterEnabled(pipAuto).setSeamlessResizeEnabled(true);
        return b.build();
    }

    private void updatePip() {
        if (!pipOk()) return;
        try { setPictureInPictureParams(pipParams()); } catch (Exception ignored) { /* not this time */ }
    }

    private void enterPip() {
        if (!pipOk()) { Toast.makeText(this, "This phone doesn't do picture in picture.", Toast.LENGTH_SHORT).show(); return; }
        // the page goes small first, so the first picture in the little window is already the right one
        JSONObject d = new JSONObject();
        try { d.put("on", true); d.put("chat", pipChat); } catch (Exception ignored) { /* plain value */ }
        ask("pip", d, null);
        try { enterPictureInPictureMode(pipParams()); } catch (Exception e) { Log.w(TAG, "picture in picture", e); }
    }

    @Override protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        // (from Android 12 the phone does this itself, with setAutoEnterEnabled)
        if (pipAuto && Build.VERSION.SDK_INT >= 26 && Build.VERSION.SDK_INT < 31 && !inPip) enterPip();
    }

    @Override public void onPictureInPictureModeChanged(boolean isIn, Configuration conf) {
        super.onPictureInPictureModeChanged(isIn, conf);
        inPip = isIn;
        // (v0.14) the small window shows the game, even with the chat up; the chat's back over it on return
        if (chatWeb != null && chatShown) { if (isIn) { if (web != null) web.bringToFront(); } else chatWeb.bringToFront(); }
        JSONObject d = new JSONObject();
        try { d.put("on", isIn); d.put("chat", pipChat); } catch (Exception ignored) { /* plain value */ }
        ask("pip", d, null);
        if (!isIn) applyScreen();
        ViewCompat.requestApplyInsets(frame);
        layoutScreen();
    }

    // ── Back: the client's menu ────────────────────────────────────
    private void showMenu() {
        final java.util.List<String> items = new java.util.ArrayList<>();
        final java.util.List<Runnable> acts = new java.util.ArrayList<>();
        if (chatWeb != null) { items.add(docked ? "Chat, whole screen" : "Chat"); acts.add(this::showChat); }
        if (chatWeb != null && Build.VERSION.SDK_INT >= 30) { items.add("Pop the chat out (a bubble over other apps)"); acts.add(this::popBubble); }
        if (pipOk()) { items.add("Picture in picture"); acts.add(this::enterPip); }
        boolean tall = frame != null && frame.getHeight() > frame.getWidth();
        items.add(tall ? "Turn sideways" : "Turn upright (like a handheld)");
        acts.add(() -> { turned = tall ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE : ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT; applyOrient(); });
        if (menu.length() > 0) { items.add("Add-on commands…"); acts.add(this::showAddonMenu); }
        items.add("Reload the game"); acts.add(() -> { if (web != null) web.reload(); });
        items.add("The app's home screen"); acts.add(() -> startActivity(new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)));
        items.add("Close this game"); acts.add(this::finishAndRemoveTask);
        new AlertDialog.Builder(this)
                .setTitle(label)
                .setItems(items.toArray(new String[0]), (dlg, which) -> acts.get(which).run())
                .setNegativeButton("Back to the game", null)
                .show();
    }

    private void showAddonMenu() {
        final int n = menu.length();
        final String[] caps = new String[n];
        final String[] ids = new String[n];
        for (int i = 0; i < n; i++) {
            JSONObject m = menu.optJSONObject(i);
            ids[i] = m == null ? "" : m.optString("id");
            caps[i] = m == null ? "" : m.optString("addonName") + ": " + m.optString("caption");
        }
        new AlertDialog.Builder(this).setTitle("Add-on commands").setItems(caps, (dlg, which) -> {
            JSONObject d = new JSONObject();
            try { d.put("id", ids[which]); } catch (Exception ignored) { return; }
            send("menu", d);
        }).setNegativeButton("Cancel", null).show();
    }

    // ── alerts ──────────────────────────────────────────────────────
    private void askNotifications() {
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                && account.optBoolean("keepAlive", false)) {
            ActivityCompat.requestPermissions(this, new String[] { Manifest.permission.POST_NOTIFICATIONS }, 1);
        }
    }

    private void alert(JSONObject n) {
        if (n == null) return;
        // (the same shape the desktop gets: { id, name, title, body, kind, important, tag })
        String name = n.optString("name", "Add-on"), title = n.optString("title", "");
        note(title.isEmpty() ? name : name + ": " + title, n.optString("body", ""), false);
    }

    private void note(String title, String body) { note(title, body, false); }

    private void note(String title, String body, boolean toChat) {
        KeepAliveService.channels(this);
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            ui.post(() -> Toast.makeText(this, title + (body.isEmpty() ? "" : ": " + body), Toast.LENGTH_LONG).show());
            return;
        }
        Intent back = new Intent(this, GameActivity.class).setData(getIntent().getData()).putExtra(EXTRA_ACCT, acct)
                .putExtra(EXTRA_CHAT, toChat).addFlags(Intent.FLAG_ACTIVITY_NEW_DOCUMENT);
        PendingIntent pi = PendingIntent.getActivity(this, acct.hashCode() + (toChat ? 1 : 0), back, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm == null) return;
        nm.notify((acct + title).hashCode(), new NotificationCompat.Builder(this, ALERTS)
                .setSmallIcon(R.drawable.ic_stat_bcc)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setAutoCancel(true)
                .setContentIntent(pi)
                .build());
    }

    // ── (v0.22) the chat's alerts, each with a Reply (Laynie's phone list, Jan 1) ──────────────
    // A person's whispers, beeps or private messages are one conversation; the room's lines (your name, and with
    // "everything" every line, quietly) another. Replying whispers back, beeps back, or says it in the room, through the
    // game's own chat box as the chat does (a private message: through the chat server it came from).
    private void chatNote(JSONObject m) {
        String kind = m.optString("kind", "");
        if (kind.isEmpty()) { note(m.optString("title", "Chat"), m.optString("body", ""), true); return; }
        KeepAliveService.channels(this);
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            final String t = m.optString("title", "Chat"), b = m.optString("body", "");
            if (!m.optBoolean("quiet", false)) ui.post(() -> Toast.makeText(this, t + (b.isEmpty() ? "" : ": " + b), Toast.LENGTH_LONG).show());
            return;
        }
        boolean roomy = "room".equals(kind) || "mention".equals(kind);
        int from = m.optInt("from", 0), host = m.optInt("host", 0);
        String key = acct + "|" + (roomy ? "room" : kind + "|" + from + "|" + host);
        Conv c = convs.get(key);
        if (c == null) { c = new Conv(); convs.put(key, c); }
        c.kind = roomy ? "room" : kind; c.from = from; c.host = host;
        if (!roomy) c.name = m.optString("name", "");
        else if (!m.optString("room", "").isEmpty()) c.room = m.optString("room", "");
        String text = m.optString("text", "");
        if (text.isEmpty()) text = m.optString("body", "");
        c.lines.add(new Object[] { m.optString("name", ""), text, System.currentTimeMillis(), from });
        while (c.lines.size() > 8) c.lines.remove(0);
        postConv(key, c, m.optBoolean("quiet", false));
    }

    private String myName() { return lastMe instanceof JSONObject ? ((JSONObject) lastMe).optString("name", "") : ""; }

    private String[] quickReplies() {
        JSONArray q = phone.optJSONArray("quick");
        if (q == null) return new String[0];
        java.util.ArrayList<String> out = new java.util.ArrayList<>();
        for (int i = 0; i < q.length() && out.size() < 8; i++) { String x = q.optString(i, "").trim(); if (!x.isEmpty()) out.add(x); }
        return out.toArray(new String[0]);
    }

    private Intent backIntent(boolean toChat) {
        return new Intent(this, GameActivity.class).setData(getIntent().getData()).putExtra(EXTRA_ACCT, acct)
                .putExtra(EXTRA_CHAT, toChat).addFlags(Intent.FLAG_ACTIVITY_NEW_DOCUMENT);
    }

    private void postConv(String key, Conv c, boolean quiet) {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm == null) return;
        String me = myName();
        NotificationCompat.MessagingStyle st = new NotificationCompat.MessagingStyle(new Person.Builder().setName(me.isEmpty() ? "You" : me).setKey("me").build());
        boolean room = "room".equals(c.kind);
        String icon = "beep".equals(c.kind) ? "🔔 " : "whisper".equals(c.kind) ? "🤫 " : "dm".equals(c.kind) ? "✉️ " : "💬 ";
        st.setConversationTitle(icon + (room ? (c.room.isEmpty() ? label : c.room) : c.name));
        st.setGroupConversation(true);
        for (Object[] l : c.lines) {
            boolean mine = "\u0001me".equals(l[0]);
            Person p = mine ? null : new Person.Builder().setName(String.valueOf(l[0])).setKey("m" + l[3]).build();
            st.addMessage(String.valueOf(l[1]), (Long) l[2], p);
        }
        PendingIntent open = PendingIntent.getActivity(this, acct.hashCode() + 1, backIntent(true), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        NotificationCompat.Builder nb = new NotificationCompat.Builder(this, quiet ? ROOM_ALERTS : CHAT_ALERTS)
                .setSmallIcon(R.drawable.ic_stat_bcc).setStyle(st).setContentIntent(open).setAutoCancel(true)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE).setOnlyAlertOnce(quiet).setSilent(quiet).setGroup("bcc-chat-" + acct);
        RemoteInput.Builder rb = new RemoteInput.Builder(ReplyReceiver.KEY)
                .setLabel(room ? "Say it in the room" : "beep".equals(c.kind) ? "Beep back" : "whisper".equals(c.kind) ? "Whisper back" : "Answer");
        String[] quick = quickReplies();
        if (quick.length > 0) rb.setChoices(quick);
        Intent ri = new Intent(this, ReplyReceiver.class).setAction("club.bcclient.app.REPLY." + key.hashCode())
                .putExtra(EXTRA_ACCT, acct).putExtra(ReplyReceiver.CONV, key);
        int fl = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
        PendingIntent rpi = PendingIntent.getBroadcast(this, key.hashCode(), ri, fl);
        nb.addAction(new NotificationCompat.Action.Builder(R.drawable.ic_stat_bcc, room ? "Reply in the room" : "Reply", rpi)
                .addRemoteInput(rb.build()).setAllowGeneratedReplies(true)
                .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY).setShowsUserInterface(false).build());
        try { nm.notify(key.hashCode(), nb.build()); } catch (Exception e) { Log.w(TAG, "a chat alert", e); }
    }

    // an answer typed on an alert (ReplyReceiver): said, then the alert shows it (or why it didn't go)
    void replyFromAlert(String key, String text) {
        final Conv c = convs.get(key);
        if (c == null || text == null || text.trim().isEmpty()) return;
        final String said = text.trim();
        if ("dm".equals(c.kind)) {
            JSONObject o = new JSONObject();
            try { o.put("t", "reply"); o.put("kind", "dm"); o.put("host", c.host); o.put("to", c.from); o.put("text", said); } catch (Exception ignored) { return; }
            chatSendRaw(o.toString());
            replied(key, c, said, null);
            return;
        }
        if (reply == null) { replied(key, c, said, "the game isn't ready"); return; }
        JSONObject d = new JSONObject();
        try { d.put("kind", c.kind); d.put("to", c.from); d.put("text", said); } catch (Exception ignored) { return; }
        final boolean[] done = { false };
        ask("chat-say", d, v -> {
            if (done[0]) return;
            done[0] = true;
            JSONObject r = v instanceof JSONObject ? (JSONObject) v : null;
            replied(key, c, said, r != null && r.optBoolean("ok", false) ? null : r == null ? "the game didn't answer" : r.optString("why", "it didn't go"));
        });
        ui.postDelayed(() -> { if (!done[0]) { done[0] = true; replied(key, c, said, "the game didn't answer"); } }, 12000);
    }

    private void replied(String key, Conv c, String said, String why) {
        c.lines.add(new Object[] { "\u0001me", why == null ? said : said + "  (it didn't go: " + why + ")", System.currentTimeMillis(), 0 });
        while (c.lines.size() > 8) c.lines.remove(0);
        postConv(key, c, true);
    }

    // ── (v0.22) the chat popped out: Android's floating bubble (Android 11 and up), over any app ──────────
    // (Laynie, Jan 1: "if our chat could pop out and be on screen, so if someone is working or out and about, they can
    // at least be able to respond to what is going on in the room")
    void popBubble() {
        if (Build.VERSION.SDK_INT < 30 || chatWeb == null) { Toast.makeText(this, "Chat bubbles need Android 11 or newer.", Toast.LENGTH_LONG).show(); return; }
        KeepAliveService.channels(this);
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (!nm.areNotificationsEnabled()) {
            if (Build.VERSION.SDK_INT >= 33) ActivityCompat.requestPermissions(this, new String[] { Manifest.permission.POST_NOTIFICATIONS }, 2);
            Toast.makeText(this, "Allow the app's notifications first: a bubble is one.", Toast.LENGTH_LONG).show();
            return;
        }
        String sid = "chat-" + acct, title = label + " chat";
        Intent open = new Intent(this, ChatBubbleActivity.class).setAction(Intent.ACTION_VIEW).setData(Uri.parse("bcc-chat://" + acct)).putExtra(EXTRA_ACCT, acct);
        IconCompat icon = IconCompat.createWithResource(this, R.mipmap.ic_launcher);
        Person them = new Person.Builder().setName(title).setKey(sid).setImportant(true).setIcon(icon).build();
        try {
            ShortcutManagerCompat.pushDynamicShortcut(this, new ShortcutInfoCompat.Builder(this, sid).setLongLived(true).setShortLabel(title)
                    .setIcon(icon).setIntent(open).setPerson(them).build());
        } catch (Exception e) { Log.w(TAG, "the chat bubble's shortcut", e); }
        PendingIntent bpi = PendingIntent.getActivity(this, sid.hashCode(), open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE);
        NotificationCompat.BubbleMetadata bm = new NotificationCompat.BubbleMetadata.Builder(bpi, icon)
                .setDesiredHeight(600).setAutoExpandBubble(true).setSuppressNotification(true).build();
        String me = myName(), where = lastRoom instanceof String && !((String) lastRoom).isEmpty() ? (String) lastRoom : label;
        NotificationCompat.MessagingStyle st = new NotificationCompat.MessagingStyle(new Person.Builder().setName(me.isEmpty() ? "You" : me).build());
        st.addMessage("The chat of " + where + ", over your other apps", System.currentTimeMillis(), them);
        Notification n = new NotificationCompat.Builder(this, CHAT_ALERTS).setSmallIcon(R.drawable.ic_stat_bcc).setContentTitle(title)
                .setStyle(st).setShortcutId(sid).addPerson(them).setBubbleMetadata(bm).setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setContentIntent(bpi).setSilent(true).setOnlyAlertOnce(true).build();
        try { nm.notify(sid.hashCode(), n); } catch (Exception e) { Log.w(TAG, "the chat bubble", e); }
        int pref = Build.VERSION.SDK_INT >= 31 ? nm.getBubblePreference() : (nm.areBubblesAllowed() ? 1 : 0);
        if (pref == 0) {
            new AlertDialog.Builder(this).setTitle("Let the chat bubble")
                    .setMessage("Android has bubbles turned off for this app. Turn them on for it (all conversations, or just this chat), then pop the chat out again.")
                    .setPositiveButton("Open the setting", (dlg, w) -> {
                        try { startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_BUBBLE_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName())); }
                        catch (ActivityNotFoundException e) { Toast.makeText(this, "Look for Bubbles in this app's notification settings.", Toast.LENGTH_LONG).show(); }
                    })
                    .setNegativeButton("Not now", null).show();
        } else {
            Toast.makeText(this, pref == 1 ? "The chat's in a bubble: it stays over your other apps. Drag it to the X to close it."
                    : "The chat's in a bubble. If it shows as a notification instead, tap its bubble button.", Toast.LENGTH_LONG).show();
        }
    }

    void attachBubble(ChatBubbleActivity b) { bubble = new java.lang.ref.WeakReference<>(b); }
    void detachBubble(ChatBubbleActivity b) { if (bubble != null && bubble.get() == b) bubble = null; }

    // what the bubble's page gets first: whose chat, the phone's settings, and the room so far (the last 150 lines)
    private void bubbleBoot(ChatBubbleActivity b) {
        JSONObject o = new JSONObject(), c = new JSONObject(), bb = new JSONObject();
        try {
            o.put("t", "boot"); o.put("acct", acct); o.put("label", label); o.put("shown", true); o.put("files", new JSONObject()); o.put("bubble", true);
            o.put("uiLang", boot != null ? boot.optString("uiLang", "") : ""); o.put("phone", phone);
            if (lastMe != null) bb.put("me", lastMe);
            if (lastRoom != null) bb.put("room", lastRoom);
            if (lastPeople != null) bb.put("people", lastPeople);
            JSONArray ms = new JSONArray();
            for (JSONObject m : lately) ms.put(m);
            bb.put("msgs", ms);
            c.put("t", "chat"); c.put("b", bb);
        } catch (Exception ignored) { return; }
        b.post(o.toString());
        b.post(c.toString());
    }

    // the bubble's page asks, through this game's page; its answers go back to the bubble
    void fromBubble(ChatBubbleActivity b, JSONObject m) {
        switch (m.optString("t")) {
            case "ready": bubbleBoot(b); break;
            case "ask": {
                final String id = m.optString("id"), type = m.optString("type");
                JSONObject d = m.optJSONObject("d");
                if ((!"chat-say".equals(type) && !"quick".equals(type)) || reply == null) { b.answer(id, null); break; }
                ask(type, d == null ? new JSONObject() : d, v -> b.answer(id, v));
                break;
            }
            case "open": openOutside(Uri.parse(m.optString("url"))); break;
            case "full": startActivity(backIntent(true).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); break;
            default: break;   // (its saves and alerts: the game's own chat page does those)
        }
    }

    // ── opened again from the home screen ───────────────────────────
    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (intent.getBooleanExtra(EXTRA_CHAT, false)) { if (chatReply != null) showChat(); else chatWanted = true; }
        if (!intent.getBooleanExtra(EXTRA_RELOAD, false)) return;
        // (its add-ons or settings changed: start the page over with the new ones)
        saveGm();
        if (!readBoot()) return;
        applyScreen();
        Games.put(this, acct, this, label, account.optBoolean("keepAlive", false));
        installScript();
        updatePip();
        JSONObject ph = new JSONObject();
        try { ph.put("t", "phone"); ph.put("phone", phone); } catch (Exception ignored) { /* plain value */ }
        chatSendRaw(ph.toString());
        if (web != null) web.loadUrl(boot.optString("url"));
    }

    @Override protected void onDestroy() {
        ui.removeCallbacksAndMessages(null);
        if (acct != null) {
            saveGm();
            Games.remove(this, acct, this);
        }
        if (web != null) { frame.removeView(web); web.destroy(); web = null; }
        if (chatWeb != null) { frame.removeView(chatWeb); chatWeb.destroy(); chatWeb = null; }
        io.shutdown();
        super.onDestroy();
    }
}
