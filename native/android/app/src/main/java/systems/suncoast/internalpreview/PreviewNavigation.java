package systems.suncoast.internalpreview;

import java.net.URI;

final class PreviewNavigation {
    static final String ORIGIN = "https://internal-preview.suncoast.systems";
    static final String HOST = "internal-preview.suncoast.systems";
    static final String GATEWAY_HOST = "login-internal.suncoast.systems";
    static final String CALLBACK = "/auth/callback";

    private PreviewNavigation() {}

    static boolean https(URI uri) {
        return uri != null && "https".equals(uri.getScheme()) && uri.getHost() != null
            && uri.getRawUserInfo() == null && (uri.getPort() == -1 || uri.getPort() == 443);
    }

    static boolean preview(URI uri) {
        return https(uri) && HOST.equalsIgnoreCase(uri.getHost());
    }

    static boolean authStart(URI uri) {
        return https(uri) && GATEWAY_HOST.equalsIgnoreCase(uri.getHost())
            && "/start".equals(uri.getRawPath());
    }

    static boolean callback(URI uri) {
        return preview(uri) && CALLBACK.equals(uri.getRawPath()) && uri.getRawQuery() != null;
    }

    static URI parse(String value) {
        try {
            return value == null ? null : URI.create(value);
        } catch (IllegalArgumentException malformed) {
            return null;
        }
    }
}
