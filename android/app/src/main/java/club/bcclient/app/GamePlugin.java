package club.bcclient.app;

import android.Manifest;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.webkit.ProfileStore;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONObject;

import java.io.File;

// What the app's home screen (mobile/src, a web page inside the app) can ask of the phone: open an account's game,
// keep a password, keep its own files. Everything stays inside the app's own private folder.
@CapacitorPlugin(name = "BCGame", permissions = { @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications") })
public class GamePlugin extends Plugin {

    @Override public void load() {
        KeepAliveService.channels(getContext());
        Games.listen((acct, info) -> {
            JSObject d = new JSObject();
            d.put("acct", acct);
            d.put("open", info != null);
            if (info != null) d.put("info", info);
            notifyListeners("game", d);
        });
    }

    private static String acctOf(PluginCall call) {
        String a = call.getString("acct", "");
        if (a == null || !Files.ID.matcher(a).matches()) throw new IllegalArgumentException("bad account id");
        return a;
    }

    // ── what this phone can do ─────────────────────────────────────
    @PluginMethod public void info(PluginCall call) {
        JSObject r = new JSObject();
        r.put("multiProfile", WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE));
        r.put("docStart", WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT));
        r.put("webMessage", WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER));
        r.put("pip", Build.VERSION.SDK_INT >= 26 && getContext().getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE));
        PackageInfo wv = WebViewCompat.getCurrentWebViewPackage(getContext());
        r.put("webView", wv == null ? "" : wv.packageName + " " + wv.versionName);
        r.put("android", Build.VERSION.RELEASE);
        r.put("sdk", Build.VERSION.SDK_INT);
        r.put("wakeLock", Prefs.wakeLock(getContext()));
        r.put("notifications", getPermissionState("notifications") == PermissionState.GRANTED);
        try {
            PackageInfo me = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            r.put("version", me.versionName);
        } catch (Exception ignored) { r.put("version", ""); }
        call.resolve(r);
    }

    // ── games ──────────────────────────────────────────────────────
    // boot: { acct: {id,label,loginName,autoRelog,autoLogin,rejoin,keepAlive}, url, tokens, fetchers, entries, conf, screen }
    @PluginMethod public void open(PluginCall call) {
        try {
            String acct = acctOf(call);
            JSObject boot = call.getObject("boot");
            if (boot == null) { call.reject("nothing to open"); return; }
            JSONObject a = boot.getJSONObject("acct");
            if (!acct.equals(a.optString("id"))) { call.reject("the account doesn't match"); return; }
            if (!GameActivity.isGame(Uri.parse(boot.optString("url")))) { call.reject("that's not the game's site"); return; }
            Files.write(new File(Files.root(getContext(), "boot"), acct + ".json"), boot.toString());
            boolean already = Games.get(acct) != null;
            Intent i = new Intent(getContext(), GameActivity.class)
                    .setData(Uri.parse("bcclient://game/" + acct))
                    .putExtra(GameActivity.EXTRA_ACCT, acct)
                    .putExtra(GameActivity.EXTRA_RELOAD, already && call.getBoolean("reload", false))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_DOCUMENT);
            android.util.Log.i("BCC", "open " + acct + (already ? " (already open)" : ""));
            getActivity().startActivity(i);
            JSObject r = new JSObject();
            r.put("already", already);
            call.resolve(r);
        } catch (Exception e) {
            android.util.Log.w("BCC", "open failed", e);
            call.reject(String.valueOf(e.getMessage()));
        }
    }

    @PluginMethod public void close(PluginCall call) {
        try {
            GameActivity g = Games.get(acctOf(call));
            if (g != null) g.runOnUiThread(g::finishAndRemoveTask);
            call.resolve();
        } catch (Exception e) { call.reject(String.valueOf(e.getMessage())); }
    }

    @PluginMethod public void list(PluginCall call) {
        JSObject r = new JSObject();
        JSArray out = new JSArray();
        org.json.JSONArray l = Games.list();
        for (int i = 0; i < l.length(); i++) out.put(l.opt(i));
        r.put("games", out);
        call.resolve(r);
    }

    // ── a remembered password: set or cleared from here, never read back ──────────
    @PluginMethod public void vaultSet(PluginCall call) {
        try {
            String pw = call.getString("password", "");
            if (pw == null || pw.isEmpty() || pw.length() > 200) { call.reject("no password"); return; }
            Vault.set(getContext(), acctOf(call), pw);
            call.resolve();
        } catch (Exception e) { call.reject("couldn't keep it: " + e.getMessage()); }
    }

    @PluginMethod public void vaultHas(PluginCall call) {
        try { JSObject r = new JSObject(); r.put("has", Vault.has(getContext(), acctOf(call))); call.resolve(r); }
        catch (Exception e) { call.reject(String.valueOf(e.getMessage())); }
    }

    @PluginMethod public void vaultClear(PluginCall call) {
        try { Vault.clear(getContext(), acctOf(call)); call.resolve(); }
        catch (Exception e) { call.reject(String.valueOf(e.getMessage())); }
    }

    // ── the home screen's own files (its state, the add-ons it keeps) ─────────────
    @PluginMethod public void fileRead(PluginCall call) {
        try {
            File f = Files.data(getContext(), call.getString("path"));
            JSObject r = new JSObject();
            if (f.isFile()) r.put("text", Files.read(f)); else r.put("missing", true);
            call.resolve(r);
        } catch (Exception e) { call.reject(String.valueOf(e.getMessage())); }
    }

    @PluginMethod public void fileWrite(PluginCall call) {
        try {
            String text = call.getString("text", "");
            if (text != null && text.length() > 30 * 1048576) { call.reject("too big"); return; }
            Files.write(Files.data(getContext(), call.getString("path")), text == null ? "" : text);
            call.resolve();
        } catch (Exception e) { call.reject(String.valueOf(e.getMessage())); }
    }

    @PluginMethod public void fileList(PluginCall call) {
        try {
            String dir = call.getString("dir", "");
            File d = dir == null || dir.isEmpty() ? Files.root(getContext(), "data") : Files.data(getContext(), dir);
            JSArray out = new JSArray();
            String[] names = d.list();
            if (names != null) for (String n : names) if (!n.endsWith(".new")) out.put(n);
            JSObject r = new JSObject();
            r.put("names", out);
            call.resolve(r);
        } catch (Exception e) { call.reject(String.valueOf(e.getMessage())); }
    }

    @PluginMethod public void fileDelete(PluginCall call) {
        try { Files.removeTree(Files.data(getContext(), call.getString("path"))); call.resolve(); }
        catch (Exception e) { call.reject(String.valueOf(e.getMessage())); }
    }

    // an account removed: its game closed, its password, add-on storage and the game's own storage for it all gone
    @PluginMethod public void deleteAccount(PluginCall call) {
        final String acct;
        try { acct = acctOf(call); } catch (Exception e) { call.reject(String.valueOf(e.getMessage())); return; }
        GameActivity g = Games.get(acct);
        if (g != null) g.runOnUiThread(g::finishAndRemoveTask);
        Vault.clear(getContext(), acct);
        Files.removeTree(new File(Files.root(getContext(), "gm"), acct));
        Files.removeTree(new File(Files.root(getContext(), "chat"), acct));   // (v0.14) its chat: servers joined, its key, settings
        //noinspection ResultOfMethodCallIgnored
        new File(Files.root(getContext(), "boot"), acct + ".json").delete();
        // (the game's own storage for it: its profile, once its window has really gone)
        getBridge().getActivity().getWindow().getDecorView().postDelayed(() -> {
            JSObject r = new JSObject();
            boolean gone = false;
            if (WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) {
                try { gone = ProfileStore.getInstance().deleteProfile("acct-" + acct); } catch (Exception ignored) { /* still in use: it goes next time */ }
            }
            r.put("profileGone", gone);
            call.resolve(r);
        }, g != null ? 1500 : 0);
    }

    // ── settings the phone keeps ───────────────────────────────────
    @PluginMethod public void setPrefs(PluginCall call) {
        Boolean wl = call.getBoolean("wakeLock");
        if (wl != null) Prefs.wakeLock(getContext(), wl);
        call.resolve();
    }

    @PluginMethod public void askNotifications(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33 || getPermissionState("notifications") == PermissionState.GRANTED) {
            JSObject r = new JSObject(); r.put("granted", true); call.resolve(r); return;
        }
        requestPermissionForAlias("notifications", call, "notificationsAnswered");
    }

    @PermissionCallback private void notificationsAnswered(PluginCall call) {
        JSObject r = new JSObject();
        r.put("granted", getPermissionState("notifications") == PermissionState.GRANTED);
        call.resolve(r);
    }

    // the phone's battery settings for this app (so it doesn't close games kept connected)
    @PluginMethod public void batterySettings(PluginCall call) {
        try {
            getActivity().startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
            call.resolve();
        } catch (ActivityNotFoundException e) { call.reject("this phone has no such page"); }
    }

    @PluginMethod public void openUrl(PluginCall call) {
        Uri u = Uri.parse(call.getString("url", ""));
        if (!"https".equals(u.getScheme())) { call.reject("only https links"); return; }
        try { getActivity().startActivity(new Intent(Intent.ACTION_VIEW, u)); call.resolve(); }
        catch (ActivityNotFoundException e) { call.reject("nothing on the phone opens links"); }
    }
}
