package com.studentscore.app;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;

/**
 * Pure-Java helpers for the server address entered by the user.
 *
 * <p>Deliberately free of Android imports so it can be unit-tested on a desktop
 * JVM (see {@code android/test/ServerAddressTest.java}); the same class is
 * compiled against the Android platform jar for the APK.</p>
 */
public final class ServerAddress {

    private ServerAddress() {
    }

    /**
     * Normalize raw user input into a base URL such as {@code http://192.168.1.20:8787}.
     *
     * <p>Rules:</p>
     * <ul>
     *   <li>trim, and remove all embedded whitespace;</li>
     *   <li>prepend {@code http://} when no scheme was typed;</li>
     *   <li>only {@code http} / {@code https} are accepted;</li>
     *   <li>drop query and fragment;</li>
     *   <li>strip a trailing {@code /app}, a trailing slash, and anything from
     *       {@code /app/} onward (e.g. a pasted {@code .../app/index.html});</li>
     *   <li>reject a concrete page path such as {@code /index.html}.</li>
     * </ul>
     *
     * @throws IllegalArgumentException with a user-facing Chinese message.
     */
    public static String normalize(String raw) {
        String s = raw == null ? "" : raw.trim();
        if (s.isEmpty()) {
            throw new IllegalArgumentException("请输入服务器地址，例如 192.168.1.20:8787");
        }
        s = s.replaceAll("\\s+", "");
        // Tolerate pasted values that already contain a scheme (including "HTTP://").
        if (!s.matches("(?i)^[a-z][a-z0-9+.-]*://.*")) {
            s = "http://" + s;
        }
        URI uri;
        try {
            uri = new URI(s);
        } catch (URISyntaxException e) {
            throw new IllegalArgumentException("地址格式不正确，请检查后重试（示例：192.168.1.20:8787）");
        }
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (!scheme.equals("http") && !scheme.equals("https")) {
            throw new IllegalArgumentException("仅支持 http:// 或 https:// 地址，例如 192.168.1.20:8787");
        }
        String host = uri.getHost();
        if (host == null || host.trim().isEmpty()) {
            throw new IllegalArgumentException("地址格式不正确，请检查 IP 或主机名（示例：192.168.1.20:8787）");
        }
        int port = uri.getPort();
        if (port == 0 || port > 65535) {
            throw new IllegalArgumentException("端口号不正确，应在 1 ~ 65535 之间（默认 8787）");
        }
        String path = uri.getPath() == null ? "" : uri.getPath();
        String lower = path.toLowerCase(Locale.ROOT);
        int appIdx = lower.indexOf("/app/");
        if (appIdx >= 0) {
            path = path.substring(0, appIdx);
        } else if (lower.endsWith("/app")) {
            path = path.substring(0, path.length() - 4);
        }
        while (path.endsWith("/")) {
            path = path.substring(0, path.length() - 1);
        }
        if (!path.isEmpty() && !path.startsWith("/")) {
            path = "/" + path;
        }
        if (!path.isEmpty()) {
            String last = path.substring(path.lastIndexOf('/') + 1);
            if (last.contains(".")) {
                throw new IllegalArgumentException("请填写服务器地址，不要包含 /index.html 等具体页面路径（示例：192.168.1.20:8787）");
            }
        }
        StringBuilder sb = new StringBuilder();
        sb.append(scheme).append("://").append(host);
        if (port > 0) {
            sb.append(':').append(port);
        }
        if (!path.isEmpty()) {
            sb.append(path);
        }
        return sb.toString();
    }

    /** Like {@link #normalize(String)} but returns {@code null} instead of throwing. */
    public static String tryNormalize(String raw) {
        try {
            return normalize(raw);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    /** URL polled by the connection test: {@code <base>/api/health}. */
    public static String healthUrl(String base) {
        return base + "/api/health";
    }

    /** URL loaded in the WebView: {@code <base>/app/}. */
    public static String appUrl(String base) {
        return base + "/app/";
    }

    /**
     * True when {@code url} has the same scheme, host and effective port as
     * {@code base}. Used to keep same-server links inside the WebView while
     * sending any other web link to the system browser.
     */
    public static boolean sameOrigin(String base, String url) {
        if (base == null || url == null) {
            return false;
        }
        try {
            URI a = new URI(base);
            URI b = new URI(url);
            if (a.getScheme() == null || b.getScheme() == null) {
                return false;
            }
            if (!a.getScheme().equalsIgnoreCase(b.getScheme())) {
                return false;
            }
            if (a.getHost() == null || b.getHost() == null) {
                return false;
            }
            if (!a.getHost().equalsIgnoreCase(b.getHost())) {
                return false;
            }
            return effectivePort(a) == effectivePort(b);
        } catch (URISyntaxException e) {
            return false;
        }
    }

    /** Human-friendly address for the toolbar, e.g. {@code 192.168.1.20:8787}. */
    public static String displayHost(String base) {
        if (base == null) {
            return "";
        }
        return base.replaceFirst("(?i)^https?://", "");
    }

    private static int effectivePort(URI uri) {
        int port = uri.getPort();
        if (port != -1) {
            return port;
        }
        return "https".equalsIgnoreCase(uri.getScheme()) ? 443 : 80;
    }
}
