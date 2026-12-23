package club.bcclient.app;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

// A remembered password (only ever one the player typed in herself and asked the app to keep), for signing back in
// after a drop or a crash. It's encrypted with a key that lives in the phone's own key store and never leaves it; the
// home screen can set it or clear it, never read it back. Only GameActivity reads it, to hand it to the game's own
// sign-in (LoginDoLogin) on the game's own site.
final class Vault {
    private Vault() {}

    private static final String KEY = "bcc-vault-v1";

    private static SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(KEY)) return ((KeyStore.SecretKeyEntry) ks.getEntry(KEY, null)).getSecretKey();
        KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        kg.init(new KeyGenParameterSpec.Builder(KEY, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return kg.generateKey();
    }

    private static File file(Context c, String acct) {
        if (!Files.ID.matcher(acct).matches()) throw new IllegalArgumentException("bad account");
        return new File(Files.root(c, "vault"), acct);
    }

    static void set(Context c, String acct, String password) throws Exception {
        Cipher ci = Cipher.getInstance("AES/GCM/NoPadding");
        ci.init(Cipher.ENCRYPT_MODE, key());
        byte[] iv = ci.getIV();
        byte[] enc = ci.doFinal(password.getBytes(StandardCharsets.UTF_8));
        Files.write(file(c, acct), Base64.encodeToString(iv, Base64.NO_WRAP) + ":" + Base64.encodeToString(enc, Base64.NO_WRAP));
    }

    static boolean has(Context c, String acct) { return file(c, acct).isFile(); }

    static void clear(Context c, String acct) {
        //noinspection ResultOfMethodCallIgnored
        file(c, acct).delete();
    }

    // null when there's none, or it can't be read any more (the key store was reset): then it's cleared
    static String get(Context c, String acct) {
        File f = file(c, acct);
        if (!f.isFile()) return null;
        try {
            String[] p = Files.read(f).split(":", 2);
            Cipher ci = Cipher.getInstance("AES/GCM/NoPadding");
            ci.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(p[0], Base64.NO_WRAP)));
            return new String(ci.doFinal(Base64.decode(p[1], Base64.NO_WRAP)), StandardCharsets.UTF_8);
        } catch (Exception e) {
            clear(c, acct);
            return null;
        }
    }
}
