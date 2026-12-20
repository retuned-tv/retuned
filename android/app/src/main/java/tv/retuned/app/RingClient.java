package tv.retuned.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.UUID;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

final class RingClient {
    private static final String TAG = "RetunedRing";
    private static final String OAUTH = "https://oauth.ring.com/oauth/token";
    private static final String CLIENT = "https://api.ring.com/clients_api/";
    private static final String APP = "https://prd-api-us.prd.rings.solutions/api/v1/";
    private static final String UA = "android:com.ringapp";
    private static final String KEY_ALIAS = "retuned-ring";
    private static String access = null;
    private static long accessExp = 0;
    private static boolean sessionMade = false;
    private static JSONArray devCache = null;
    private static long devAt = 0;

    private RingClient() {}

    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences("ring", Context.MODE_PRIVATE); }

    static String hardwareId(Context c) {
        SharedPreferences p = prefs(c);
        String h = p.getString("hid", null);
        if (h == null) { h = UUID.randomUUID().toString(); p.edit().putString("hid", h).apply(); }
        return h;
    }

    static boolean signedIn(Context c) { return prefs(c).getString("rt", null) != null; }

    private static SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore"); ks.load(null);
        if (ks.containsAlias(KEY_ALIAS)) return ((KeyStore.SecretKeyEntry) ks.getEntry(KEY_ALIAS, null)).getSecretKey();
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return g.generateKey();
    }
    private static void saveRt(Context c, String rt) {
        try {
            Cipher ci = Cipher.getInstance("AES/GCM/NoPadding"); ci.init(Cipher.ENCRYPT_MODE, key());
            byte[] enc = ci.doFinal(rt.getBytes(StandardCharsets.UTF_8));
            prefs(c).edit().putString("rt", Base64.encodeToString(ci.getIV(), Base64.NO_WRAP) + ":" + Base64.encodeToString(enc, Base64.NO_WRAP)).apply();
        } catch (Exception e) { Log.w(TAG, "save token", e); }
    }
    private static String loadRt(Context c) {
        String s = prefs(c).getString("rt", null); if (s == null) return null;
        try {
            String[] p = s.split(":");
            Cipher ci = Cipher.getInstance("AES/GCM/NoPadding");
            ci.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(p[0], Base64.NO_WRAP)));
            return new String(ci.doFinal(Base64.decode(p[1], Base64.NO_WRAP)), StandardCharsets.UTF_8);
        } catch (Exception e) { Log.w(TAG, "load token", e); return null; }
    }

    static final class Res { int code; byte[] body; String text() { return body == null ? "" : new String(body, StandardCharsets.UTF_8); } }
    private static Res http(String method, String url, JSONObject json, String bearer, Context c, String accept) throws Exception {
        HttpURLConnection k = (HttpURLConnection) new URL(url).openConnection();
        k.setConnectTimeout(10000); k.setReadTimeout(20000); k.setRequestMethod(method);
        k.setRequestProperty("User-Agent", UA);
        k.setRequestProperty("hardware_id", hardwareId(c));
        if (bearer != null) k.setRequestProperty("Authorization", "Bearer " + bearer);
        if (accept != null) k.setRequestProperty("Accept", accept);
        if (json != null) {
            k.setDoOutput(true); k.setRequestProperty("Content-Type", "application/json");
            try (OutputStream o = k.getOutputStream()) { o.write(json.toString().getBytes(StandardCharsets.UTF_8)); }
        } else if ("POST".equals(method)) { k.setDoOutput(true); k.setFixedLengthStreamingMode(0); }
        Res r = new Res(); r.code = k.getResponseCode();
        InputStream in = r.code < 400 ? k.getInputStream() : k.getErrorStream();
        if (in != null) { ByteArrayOutputStream b = new ByteArrayOutputStream(); byte[] buf = new byte[16384]; int n; while ((n = in.read(buf)) > 0) b.write(buf, 0, n); in.close(); r.body = b.toByteArray(); }
        k.disconnect();
        return r;
    }
    private static Res token(Context c, JSONObject grant, String code) throws Exception {
        grant.put("client_id", "ring_official_android"); grant.put("scope", "client");
        HttpURLConnection k = (HttpURLConnection) new URL(OAUTH).openConnection();
        k.setConnectTimeout(10000); k.setReadTimeout(20000); k.setRequestMethod("POST"); k.setDoOutput(true);
        k.setRequestProperty("Content-Type", "application/json");
        k.setRequestProperty("User-Agent", UA);
        k.setRequestProperty("hardware_id", hardwareId(c));
        k.setRequestProperty("2fa-support", "true");
        k.setRequestProperty("2fa-code", code == null ? "" : code);
        try (OutputStream o = k.getOutputStream()) { o.write(grant.toString().getBytes(StandardCharsets.UTF_8)); }
        Res r = new Res(); r.code = k.getResponseCode();
        InputStream in = r.code < 400 ? k.getInputStream() : k.getErrorStream();
        if (in != null) { ByteArrayOutputStream b = new ByteArrayOutputStream(); byte[] buf = new byte[8192]; int n; while ((n = in.read(buf)) > 0) b.write(buf, 0, n); in.close(); r.body = b.toByteArray(); }
        k.disconnect();
        return r;
    }

    static synchronized JSONObject login(Context c, String email, String password, String code) {
        JSONObject out = new JSONObject();
        try {
            JSONObject g = new JSONObject().put("grant_type", "password").put("username", email).put("password", password);
            Res r = token(c, g, code);
            if (r.code == 412) {
                JSONObject j = new JSONObject(r.text().isEmpty() ? "{}" : r.text());
                String prompt = j.has("tsv_state") && "totp".equals(j.optString("tsv_state")) ? "Enter the code from your authenticator app"
                        : "Ring has sent a code" + (j.has("phone") ? " to " + j.optString("phone") : " by text or email") + " - enter it";
                return out.put("needCode", true).put("prompt", prompt);
            }
            if (r.code == 400 && r.text().contains("Verification Code")) return out.put("needCode", true).put("prompt", "That code didn't work - try again").put("error", "bad code");
            if (r.code != 200) return out.put("error", r.code == 401 ? "Email or password not recognised" : "Ring said " + r.code);
            JSONObject j = new JSONObject(r.text());
            saveRt(c, j.getString("refresh_token"));
            access = j.getString("access_token"); accessExp = System.currentTimeMillis() + (j.optLong("expires_in", 3600) - 120) * 1000;
            sessionMade = false; devCache = null;
            session(c);
            Log.i(TAG, "signed in");
            return out.put("ok", true);
        } catch (Exception e) { Log.w(TAG, "login", e); try { return out.put("error", String.valueOf(e.getMessage())); } catch (Exception x) { return out; } }
    }

    static synchronized void signOut(Context c) {
        prefs(c).edit().remove("rt").remove("seen").apply();
        access = null; accessExp = 0; sessionMade = false; devCache = null;
        Log.i(TAG, "signed out");
    }

    private static synchronized String access(Context c) throws Exception {
        if (access != null && System.currentTimeMillis() < accessExp) return access;
        String rt = loadRt(c); if (rt == null) throw new IllegalStateException("not signed in");
        Res r = token(c, new JSONObject().put("grant_type", "refresh_token").put("refresh_token", rt), null);
        if (r.code != 200) { if (r.code == 400 || r.code == 401) signOut(c); throw new IllegalStateException("token refresh " + r.code); }
        JSONObject j = new JSONObject(r.text());
        if (j.has("refresh_token")) saveRt(c, j.getString("refresh_token"));
        access = j.getString("access_token"); accessExp = System.currentTimeMillis() + (j.optLong("expires_in", 3600) - 120) * 1000;
        return access;
    }
    private static void session(Context c) throws Exception {
        if (sessionMade) return;
        JSONObject body = new JSONObject().put("device", new JSONObject().put("hardware_id", hardwareId(c))
                .put("metadata", new JSONObject().put("api_version", 11).put("device_model", "retuned")).put("os", "android"));
        Res r = http("POST", CLIENT + "session", body, access(c), c, null);
        sessionMade = r.code < 300;
        if (!sessionMade) Log.w(TAG, "session " + r.code);
    }
    private static Res api(Context c, String method, String url, String accept) throws Exception {
        session(c);
        Res r = http(method, url, null, access(c), c, accept);
        if (r.code == 401) { access = null; sessionMade = false; session(c); r = http(method, url, null, access(c), c, accept); }
        return r;
    }

    static synchronized JSONArray devices(Context c) throws Exception {
        if (devCache != null && System.currentTimeMillis() - devAt < 30 * 60000) return devCache;
        Res r = api(c, "GET", CLIENT + "ring_devices", "application/json");
        if (r.code != 200) throw new IllegalStateException("devices " + r.code);
        JSONObject j = new JSONObject(r.text());
        JSONArray out = new JSONArray();
        for (String group : new String[]{"doorbots", "authorized_doorbots", "stickup_cams"}) {
            JSONArray a = j.optJSONArray(group); if (a == null) continue;
            for (int i = 0; i < a.length(); i++) {
                JSONObject d = a.getJSONObject(i);
                out.put(new JSONObject().put("id", String.valueOf(d.optLong("id"))).put("name", d.optString("description", "Ring"))
                        .put("kind", d.optString("kind")).put("location", d.optString("location_id")).put("doorbell", !"stickup_cams".equals(group)));
            }
        }
        devCache = out; devAt = System.currentTimeMillis();
        return out;
    }

    static JSONObject status(Context c) {
        JSONObject o = new JSONObject();
        try {
            o.put("signedIn", signedIn(c));
            if (signedIn(c)) o.put("devices", devices(c));
        } catch (Exception e) { try { o.put("error", String.valueOf(e.getMessage())); } catch (Exception ignored) { } }
        return o;
    }

    static byte[] snapshot(Context c, String id) throws Exception {
        Res r = api(c, "GET", "https://app-snaps.ring.com/snapshots/next/" + id + "?extras=force", "image/jpeg");
        return r.code == 200 ? r.body : null;
    }

    static String ticket(Context c) throws Exception {
        Res r = api(c, "POST", APP + "clap/ticket/request/signalsocket", "application/json");
        if (r.code >= 300) throw new IllegalStateException("ticket " + r.code);
        return new JSONObject(r.text()).getString("ticket");
    }

    static JSONArray events(Context c, String location, String id) throws Exception {
        Res r = api(c, "GET", CLIENT + "locations/" + location + "/devices/" + id + "/events?limit=3", "application/json");
        JSONArray out = new JSONArray();
        if (r.code != 200) { Log.w(TAG, "events " + r.code); return out; }
        JSONArray ev = new JSONObject(r.text()).optJSONArray("events");
        if (ev == null) return out;
        for (int i = 0; i < ev.length(); i++) {
            JSONObject e = ev.getJSONObject(i);
            long at = 0;
            try { at = java.time.Instant.parse(e.optString("created_at")).toEpochMilli(); } catch (Exception ignored) { }
            out.put(new JSONObject().put("kind", e.optString("kind")).put("at", at).put("id", e.optString("ding_id_str", e.optString("event_id"))));
        }
        return out;
    }
}
