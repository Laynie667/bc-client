package club.bcclient.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;

import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;

// Keeps the app running while a game you asked to keep connected is open and you're in another app (or the screen is
// off): Android would otherwise freeze or close it after a while, and the game would drop you. It shows a quiet
// notification saying which games it's holding; tapping it opens the app. It stops by itself when those games close.
public class KeepAliveService extends Service {
    static final String CHANNEL = "keep-alive";
    private static final int ID = 7101;
    private static final long LOCK_MS = 10 * 60 * 1000L;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private PowerManager.WakeLock lock;
    private String shown = "";

    private final Runnable refresh = new Runnable() {
        @Override public void run() {
            if (!Games.anyKeepAlive()) { stopSelf(); return; }
            if (lock != null) lock.acquire(LOCK_MS);   // (held 10 minutes at a time, and renewed while games are kept)
            String text = Games.summary();
            if (!text.equals(shown)) {
                shown = text;
                NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) nm.notify(ID, build(text));
            }
            handler.postDelayed(this, 5000);
        }
    };

    static void channels(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        NotificationChannel keep = new NotificationChannel(CHANNEL, "Games kept connected", NotificationManager.IMPORTANCE_LOW);
        keep.setDescription("Shows while the app keeps a game connected in the background.");
        keep.setShowBadge(false);
        nm.createNotificationChannel(keep);
        NotificationChannel alerts = new NotificationChannel(GameActivity.ALERTS, "Add-on alerts", NotificationManager.IMPORTANCE_DEFAULT);
        alerts.setDescription("Alerts your add-ons send (for example the farm's).");
        nm.createNotificationChannel(alerts);
        // (v0.22) the chat's alerts, each with a Reply, and its bubble; every line of the room, quietly, in its own
        NotificationChannel chat = new NotificationChannel(GameActivity.CHAT_ALERTS, "Chat: whispers, beeps, your name", NotificationManager.IMPORTANCE_HIGH);
        chat.setDescription("Whispers, beeps and private messages to you, and lines with your name, while you're away from the game. Each has a Reply.");
        if (Build.VERSION.SDK_INT >= 29) chat.setAllowBubbles(true);
        nm.createNotificationChannel(chat);
        NotificationChannel room = new NotificationChannel(GameActivity.ROOM_ALERTS, "Chat: everything said in the room", NotificationManager.IMPORTANCE_LOW);
        room.setDescription("Every line of the room, quietly, when the chat's set to tell you everything.");
        nm.createNotificationChannel(room);
    }

    private Notification build(String text) {
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_bcc)
                .setContentTitle("BC Client")
                .setContentText(text.isEmpty() ? "Keeping your games connected" : text)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(text.isEmpty() ? "Keeping your games connected" : text))
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .setContentIntent(pi)
                .build();
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        channels(this);
        shown = Games.summary();
        int type = Build.VERSION.SDK_INT >= 34 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE : 0;
        ServiceCompat.startForeground(this, ID, build(shown), type);
        if (lock == null && Prefs.wakeLock(this)) {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                lock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "BCClient:games");
                lock.setReferenceCounted(false);
                lock.acquire(LOCK_MS);
            }
        }
        handler.removeCallbacks(refresh);
        handler.postDelayed(refresh, 5000);
        return START_NOT_STICKY;
    }

    @Override public void onDestroy() {
        handler.removeCallbacks(refresh);
        if (lock != null && lock.isHeld()) lock.release();
        lock = null;
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}
