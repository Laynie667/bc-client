package club.bcclient.app;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;

import androidx.core.app.NotificationCompat;
import androidx.core.app.RemoteInput;

// (v0.22, Laynie's phone list, Jan 1) An answer typed (or a quick reply tapped) on a chat alert's Reply: handed to the
// account's game window, which says it and puts it in the alert. With the game closed, the alert says so instead of
// spinning.
public class ReplyReceiver extends BroadcastReceiver {
    static final String KEY = "bcc_reply", CONV = "conv";

    @Override public void onReceive(Context c, Intent i) {
        Bundle r = RemoteInput.getResultsFromIntent(i);
        CharSequence t = r == null ? null : r.getCharSequence(KEY);
        String acct = i.getStringExtra(GameActivity.EXTRA_ACCT), conv = i.getStringExtra(CONV);
        if (t == null || acct == null || conv == null) return;
        GameActivity g = Games.get(acct);
        if (g != null) { g.replyFromAlert(conv, t.toString()); return; }
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        KeepAliveService.channels(c);
        nm.notify(conv.hashCode(), new NotificationCompat.Builder(c, GameActivity.CHAT_ALERTS).setSmallIcon(R.drawable.ic_stat_bcc)
                .setContentTitle("That answer didn't go").setContentText("The game isn't open any more: open it to answer.")
                .setAutoCancel(true).setSilent(true).build());
    }
}
