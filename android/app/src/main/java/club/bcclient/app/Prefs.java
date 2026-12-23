package club.bcclient.app;

import android.content.Context;
import android.content.SharedPreferences;

// The few app-wide settings the native side needs on its own (the home screen keeps the rest and sends them along).
final class Prefs {
    private Prefs() {}

    private static SharedPreferences sp(Context c) { return c.getApplicationContext().getSharedPreferences("bcc", Context.MODE_PRIVATE); }

    static boolean wakeLock(Context c) { return sp(c).getBoolean("wakeLock", false); }
    static void wakeLock(Context c, boolean on) { sp(c).edit().putBoolean("wakeLock", on).apply(); }
}
