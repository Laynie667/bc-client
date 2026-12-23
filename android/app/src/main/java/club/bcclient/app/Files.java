package club.bcclient.app;

import android.content.Context;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.regex.Pattern;

// The app's own files, all inside its private folder (nothing else on the phone can read them):
//   data/...            what the home screen keeps (its state, the add-ons' kept copies): read and written through BCGame
//   boot/<acct>.json    what one game page gets (written by BCGame.open, read by GameActivity)
//   gm/<acct>/<id>.json each account's own storage for each add-on (GM_setValue)
//   vault/<acct>        a remembered password, encrypted (Vault)
final class Files {
    private Files() {}

    // an account or add-on id: letters, digits, - and _ (the home screen makes them; anything else is refused)
    static final Pattern ID = Pattern.compile("^[A-Za-z0-9_-]{1,64}$");
    // a path under data/: plain names, no "..", no leading slash
    static final Pattern REL = Pattern.compile("^[A-Za-z0-9_.-]{1,80}(/[A-Za-z0-9_.-]{1,80}){0,3}$");

    static File root(Context c, String dir) { return new File(c.getFilesDir(), dir); }

    static File data(Context c, String rel) {
        if (rel == null || !REL.matcher(rel).matches() || rel.contains("..")) throw new IllegalArgumentException("not a path the app keeps: " + rel);
        return new File(root(c, "data"), rel);
    }

    static String read(File f) throws IOException {
        try (InputStream in = new FileInputStream(f)) { return new String(readAll(in), StandardCharsets.UTF_8); }
    }

    static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[65536];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        return out.toByteArray();
    }

    // written whole or not at all: a new file next to it, then swapped in
    static void write(File f, String text) throws IOException {
        File dir = f.getParentFile();
        if (dir != null && !dir.isDirectory() && !dir.mkdirs()) throw new IOException("couldn't make " + dir);
        File tmp = new File(f.getPath() + ".new");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(text.getBytes(StandardCharsets.UTF_8));
            out.getFD().sync();
        }
        if (!tmp.renameTo(f)) {
            if (f.exists() && !f.delete()) throw new IOException("couldn't replace " + f);
            if (!tmp.renameTo(f)) throw new IOException("couldn't write " + f);
        }
    }

    static void removeTree(File f) {
        if (f == null || !f.exists()) return;
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) removeTree(k);
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }

    static String asset(Context c, String name) throws IOException {
        try (InputStream in = c.getAssets().open(name)) { return new String(readAll(in), StandardCharsets.UTF_8); }
    }
}
