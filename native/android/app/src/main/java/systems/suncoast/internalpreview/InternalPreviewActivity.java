package systems.suncoast.internalpreview;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.SystemClock;
import android.webkit.CookieManager;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.IOException;
import java.net.URI;
import java.util.Collections;
import java.util.Map;
import java.util.UUID;

public final class InternalPreviewActivity extends Activity {
    private static final String START = PreviewNavigation.ORIGIN + "/_native/start.html";
    private static final long LOGIN_WINDOW_MS = 10 * 60 * 1000;
    private WebView web;
    private long loginStartedAt = -1;
    private String loginState;

    @Override
    public void onCreate(Bundle savedState) {
        super.onCreate(savedState);
        web = new WebView(this);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.setOnApplyWindowInsetsListener((view, insets) -> {
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets bars = insets.getInsets(android.view.WindowInsets.Type.systemBars()
                    | android.view.WindowInsets.Type.displayCutout());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            }
            return insets;
        });
        web.setWebViewClient(new PreviewClient());
        setContentView(web);
        if (android.os.Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back
            );
        }
        if (savedState == null || web.restoreState(savedState) == null) {
            web.loadUrl(START);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        URI callback = PreviewNavigation.parse(intent.getDataString());
        if (PreviewNavigation.callback(callback) && loginState != null
                && SystemClock.elapsedRealtime() - loginStartedAt <= LOGIN_WINDOW_MS) {
            Uri link = Uri.parse(callback.toString());
            if (link.getQueryParameters("native_state").size() != 1
                    || !loginState.equals(link.getQueryParameter("native_state"))) return;
            loginState = null;
            loginStartedAt = -1;
            Uri.Builder sanitized = link.buildUpon().clearQuery().fragment(null);
            for (String parameter : new String[]{"gateway_code", "error", "error_description"}) {
                String value = link.getQueryParameter(parameter);
                if (value != null) sanitized.appendQueryParameter(parameter, value);
            }
            web.loadUrl(sanitized.build().toString());
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        web.saveState(state);
        super.onSaveInstanceState(state);
    }

    @Override
    public void onBackPressed() {
        back();
    }

    private void back() {
        if (web.canGoBack()) web.goBack();
        else finish();
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }

    private final class PreviewClient extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (!request.isForMainFrame()) return false;
            URI uri = PreviewNavigation.parse(request.getUrl().toString());
            if (PreviewNavigation.preview(uri)) return false;
            if (!PreviewNavigation.https(uri)) return true;
            // OAuth is handled by the system browser. The existing shell exchanges the App Link callback.
            Uri browserUrl = Uri.parse(uri.toString());
            if (PreviewNavigation.authStart(uri)) {
                loginStartedAt = SystemClock.elapsedRealtime();
                loginState = UUID.randomUUID().toString();
                Uri returnTo = Uri.parse(PreviewNavigation.ORIGIN + PreviewNavigation.CALLBACK)
                    .buildUpon().appendQueryParameter("native_state", loginState).build();
                browserUrl = browserUrl.buildUpon().clearQuery().fragment(null)
                    .appendQueryParameter("app", "internal-preview")
                    .appendQueryParameter("return_to", returnTo.toString()).build();
            }
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, browserUrl));
            } catch (ActivityNotFoundException missingBrowser) {
                loginStartedAt = -1;
                loginState = null;
                Toast.makeText(InternalPreviewActivity.this, "A browser is needed to open this link.", Toast.LENGTH_LONG).show();
            }
            return true;
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            if (!"GET".equals(request.getMethod())) return null;
            String url = request.getUrl().toString();
            if (BuildConfig.INTERNAL_MFE_URL.equals(url)) {
                return asset("internal-operations.js", "text/javascript",
                    Collections.singletonMap("Access-Control-Allow-Origin", PreviewNavigation.ORIGIN));
            }
            URI uri = PreviewNavigation.parse(url);
            if (!PreviewNavigation.preview(uri)) return null;
            switch (uri.getRawPath()) {
                case "/_native/start.html": return asset("start.html", "text/html", Collections.emptyMap());
                case "/_native/start.css": return asset("start.css", "text/css", Collections.emptyMap());
                case "/_native/start.js": return asset("start.js", "text/javascript", Collections.emptyMap());
                default: return null;
            }
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            String path = request.getUrl().getPath();
            if (request.isForMainFrame() && (path == null || !path.startsWith("/_native/"))) {
                view.loadUrl(START + "?offline");
            }
        }
    }

    private WebResourceResponse asset(String name, String type, Map<String, String> headers) {
        try {
            return new WebResourceResponse(type, "UTF-8", 200, "OK", headers, getAssets().open(name));
        } catch (IOException unavailable) {
            return new WebResourceResponse(type, "UTF-8", 404, "Not Found", headers, null);
        }
    }
}
