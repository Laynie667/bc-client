package club.bcclient.app;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;

// An add-on's web request (GM_xmlhttpRequest), made by the app so the game's page rules don't block it; only for an
// add-on that asked for it (@grant GM_xmlhttpRequest). The answer has the same shape the desktop's has.
final class Http {
    private Http() {}

    private static final int MAX = 25 * 1048576;

    static JSONObject request(JSONObject o, String base) {
        JSONObject r = new JSONObject();
        HttpURLConnection c = null;
        try {
            URL u = new URL(base == null ? null : new URL(base), o.optString("url", ""));
            String proto = u.getProtocol().toLowerCase(Locale.ROOT);
            if (!proto.equals("https") && !proto.equals("http")) return err("only web addresses", false);
            String method = o.optString("method", "GET").toUpperCase(Locale.ROOT);
            int ms = o.optInt("timeout", 0);
            ms = ms > 0 ? Math.min(120000, ms) : 60000;
            c = (HttpURLConnection) u.openConnection();
            c.setInstanceFollowRedirects(true);
            c.setConnectTimeout(ms);
            c.setReadTimeout(ms);
            c.setRequestMethod(method);
            JSONObject h = o.optJSONObject("headers");
            if (h != null) {
                for (Iterator<String> it = h.keys(); it.hasNext(); ) {
                    String k = it.next();
                    if (k.isEmpty() || k.indexOf('\n') >= 0 || k.indexOf('\r') >= 0) continue;
                    c.setRequestProperty(k, h.optString(k, ""));
                }
            }
            if (!o.isNull("data") && o.has("data") && !method.equals("GET") && !method.equals("HEAD")) {
                byte[] body = o.optString("data", "").getBytes(StandardCharsets.UTF_8);
                c.setDoOutput(true);
                c.setFixedLengthStreamingMode(body.length);
                try (OutputStream out = c.getOutputStream()) { out.write(body); }
            }
            int status = c.getResponseCode();
            InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            if (in != null) {
                try (InputStream is = in) {
                    byte[] b = new byte[65536];
                    int n;
                    while ((n = is.read(b)) > 0) {
                        if (buf.size() + n > MAX) return err("the answer was over 25 MB", false);
                        buf.write(b, 0, n);
                    }
                }
            }
            StringBuilder hs = new StringBuilder();
            for (Map.Entry<String, List<String>> e : c.getHeaderFields().entrySet()) {
                if (e.getKey() == null) continue;
                for (String v : e.getValue()) { if (hs.length() > 0) hs.append("\r\n"); hs.append(e.getKey().toLowerCase(Locale.ROOT)).append(": ").append(v); }
            }
            r.put("status", status);
            r.put("statusText", c.getResponseMessage() == null ? "" : c.getResponseMessage());
            r.put("text", new String(buf.toByteArray(), StandardCharsets.UTF_8));
            r.put("headers", hs.toString());
            r.put("url", c.getURL().toString());
            return r;
        } catch (SocketTimeoutException e) {
            return err("timed out", true);
        } catch (Exception e) {
            return err(String.valueOf(e.getMessage()), false);
        } finally {
            if (c != null) c.disconnect();
        }
    }

    static JSONObject err(String why, boolean timeout) {
        JSONObject r = new JSONObject();
        try { r.put("error", why); if (timeout) r.put("timeout", true); } catch (Exception ignored) { /* plain values */ }
        return r;
    }
}
