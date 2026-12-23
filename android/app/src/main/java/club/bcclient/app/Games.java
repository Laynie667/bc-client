package club.bcclient.app;

import android.content.Context;
import android.content.Intent;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.lang.ref.WeakReference;
import java.util.LinkedHashMap;
import java.util.Map;

// The games open right now (one GameActivity each), what each last said about itself, and who wants to hear about
// it (the home screen, through BCGame). Also starts and stops the keep-alive service as games come and go.
final class Games {
    private Games() {}

    interface Listener { void changed(String acct, JSONObject info); }

    static final class Entry {
        WeakReference<GameActivity> act;
        String label = "";
        boolean keepAlive;
        JSONObject status = new JSONObject();
    }

    private static final Map<String, Entry> open = new LinkedHashMap<>();
    private static Listener listener;

    static synchronized void listen(Listener l) { listener = l; }

    static synchronized void put(Context c, String acct, GameActivity a, String label, boolean keepAlive) {
        Entry e = open.get(acct);
        if (e == null) { e = new Entry(); open.put(acct, e); }
        e.act = new WeakReference<>(a);
        e.label = label;
        e.keepAlive = keepAlive;
        tell(acct, e);
        service(c);
    }

    static synchronized void remove(Context c, String acct, GameActivity a) {
        Entry e = open.get(acct);
        if (e == null) return;
        GameActivity was = e.act == null ? null : e.act.get();
        if (was != null && was != a) return;   // (a newer one for the same account already took its place)
        open.remove(acct);
        tell(acct, null);
        service(c);
    }

    static synchronized void status(String acct, JSONObject s) {
        Entry e = open.get(acct);
        if (e == null) return;
        e.status = s;
        tell(acct, e);
    }

    static synchronized GameActivity get(String acct) {
        Entry e = open.get(acct);
        return e == null || e.act == null ? null : e.act.get();
    }

    static synchronized JSONArray list() {
        JSONArray out = new JSONArray();
        for (Map.Entry<String, Entry> me : open.entrySet()) out.put(info(me.getKey(), me.getValue()));
        return out;
    }

    // what the keep-alive notification says
    static synchronized String summary() {
        int n = 0;
        StringBuilder sb = new StringBuilder();
        for (Entry e : open.values()) {
            if (!e.keepAlive) continue;
            n++;
            if (sb.length() > 0) sb.append(" · ");
            String room = e.status.optString("room", "");
            String who = e.status.optString("name", "");
            sb.append(who.isEmpty() ? e.label : who);
            if (!room.isEmpty()) sb.append(" in ").append(room);
            else if (!e.status.optBoolean("connected", true)) sb.append(" (reconnecting)");
        }
        return n == 0 ? "" : (n == 1 ? "1 game kept connected: " : n + " games kept connected: ") + sb;
    }

    static synchronized boolean anyKeepAlive() {
        for (Entry e : open.values()) if (e.keepAlive) return true;
        return false;
    }

    private static JSONObject info(String acct, Entry e) {
        JSONObject o = new JSONObject();
        try {
            o.put("acct", acct);
            o.put("label", e.label);
            o.put("keepAlive", e.keepAlive);
            o.put("status", e.status);
        } catch (Exception ignored) { /* plain values */ }
        return o;
    }

    private static void tell(String acct, Entry e) {
        Listener l = listener;
        if (l == null) return;
        try { l.changed(acct, e == null ? null : info(acct, e)); } catch (Exception ignored) { /* the home screen's problem */ }
    }

    private static void service(Context c) {
        Context app = c.getApplicationContext();
        Intent i = new Intent(app, KeepAliveService.class);
        if (anyKeepAlive()) {
            if (Build.VERSION.SDK_INT >= 26) app.startForegroundService(i); else app.startService(i);
        } else {
            app.stopService(i);
        }
    }
}
