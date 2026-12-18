import com.studentscore.app.ServerAddress;

/**
 * Desktop-JVM self-test for {@link ServerAddress} (no Android runtime needed).
 * Run via {@code node android/build.mjs} or manually:
 *
 *   javac -encoding UTF-8 -d build/test android/src/com/studentscore/app/ServerAddress.java android/test/ServerAddressTest.java
 *   java -cp build/test ServerAddressTest
 */
public final class ServerAddressTest {

    private static int passed = 0;

    public static void main(String[] args) {
        // --- normalization -------------------------------------------------
        norm("http://192.168.1.20:8787", "192.168.1.20:8787", "bare ip:port gets http://");
        norm("http://192.168.1.20:8787", "  http://192.168.1.20:8787  ", "trim");
        norm("http://192.168.1.20:8787", "192.168.1.20:8787/", "trailing slash stripped");
        norm("http://192.168.1.20:8787", "192.168.1.20:8787///", "multiple trailing slashes stripped");
        norm("http://192.168.1.20:8787", "192.168.1.20:8787/app", "/app suffix stripped");
        norm("http://192.168.1.20:8787", "192.168.1.20:8787/app/", "/app/ suffix stripped");
        norm("http://192.168.1.20:8787", "http://192.168.1.20:8787/app", "http + /app stripped");
        norm("http://192.168.1.20:8787", "http://192.168.1.20:8787/app/", "http + /app/ stripped");
        norm("http://192.168.1.20:8787", "http://192.168.1.20:8787/app/index.html", "page under /app/ stripped");
        norm("http://192.168.1.20:8787", "HTTP://192.168.1.20:8787", "uppercase scheme lowercased");
        norm("http://192.168.1.20:8787", "192.168.1.20 : 8787", "embedded whitespace removed");
        norm("https://example.local:9443", "https://example.local:9443/", "https preserved");
        norm("http://my-pc.local:8787", "my-pc.local:8787", "hostname accepted");
        norm("http://192.168.1.20:8787", "http://192.168.1.20:8787/?debug=1#x", "query and fragment dropped");
        norm("http://192.168.1.20", "192.168.1.20", "default port omitted when absent");
        norm("http://[::1]:8787", "[::1]:8787", "IPv6 literal accepted");
        norm("http://192.168.1.20:8787", "http://192.168.1.20:8787/app?x=1", "query after /app dropped");
        norm("http://192.168.1.20:8787/landing", "http://192.168.1.20:8787/landing/", "unrelated base path preserved");
        norm("http://192.168.1.20:8787/landing", "http://192.168.1.20:8787/landing", "base path trailing slash stripped");

        // --- invalid input ---------------------------------------------------
        bad("", "empty input");
        bad("   ", "blank input");
        bad("ftp://192.168.1.20:8787", "non-http scheme rejected");
        bad("http://", "missing host rejected");
        bad("http://192.168.1.20:0", "port 0 rejected");
        bad("http://192.168.1.20:99999", "port out of range rejected");
        bad("http://192.168.1.20:8787/index.html", "concrete page path rejected");

        // --- derived URLs ----------------------------------------------------
        String base = ServerAddress.normalize("192.168.1.20:8787/app/");
        eq("http://192.168.1.20:8787/api/health", ServerAddress.healthUrl(base), "health url");
        eq("http://192.168.1.20:8787/app/", ServerAddress.appUrl(base), "app url");
        eq("192.168.1.20:8787", ServerAddress.displayHost(base), "display host");

        // --- same-origin checks ---------------------------------------------
        check(ServerAddress.sameOrigin(base, "http://192.168.1.20:8787/app/students"), "same origin path");
        check(ServerAddress.sameOrigin(base, "http://192.168.1.20:8787/api/students?page=2"), "same origin api");
        check(!ServerAddress.sameOrigin(base, "http://192.168.1.21:8787/app/"), "different host");
        check(!ServerAddress.sameOrigin(base, "http://192.168.1.20:8788/app/"), "different port");
        check(!ServerAddress.sameOrigin(base, "https://192.168.1.20:8787/app/"), "different scheme");
        check(!ServerAddress.sameOrigin(base, "https://example.com/"), "external site");
        check(!ServerAddress.sameOrigin(base, "about:blank"), "non-http url");
        check(!ServerAddress.sameOrigin(base, null), "null url");
        check(ServerAddress.sameOrigin("http://example.com", "http://example.com:80/x"), "default port matches explicit 80");
        check(ServerAddress.sameOrigin("https://example.com", "https://example.com:443/x"), "default port matches explicit 443");

        System.out.println("ServerAddressTest: " + passed + " checks passed");
    }

    private static void norm(String expected, String raw, String label) {
        eq(expected, ServerAddress.normalize(raw), label);
    }

    private static void eq(String expected, String actual, String label) {
        if (expected == null ? actual == null : expected.equals(actual)) {
            passed++;
            return;
        }
        throw new AssertionError(label + ": expected <" + expected + "> but was <" + actual + ">");
    }

    private static void bad(String raw, String label) {
        try {
            String result = ServerAddress.normalize(raw);
            throw new AssertionError(label + ": expected rejection but got <" + result + ">");
        } catch (IllegalArgumentException expected) {
            if (expected.getMessage() == null || expected.getMessage().trim().isEmpty()) {
                throw new AssertionError(label + ": rejection message must not be empty");
            }
            passed++;
        }
    }

    private static void check(boolean condition, String label) {
        if (!condition) {
            throw new AssertionError(label);
        }
        passed++;
    }
}
