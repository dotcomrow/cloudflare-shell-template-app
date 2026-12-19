package systems.suncoast.internalpreview;

import org.junit.Test;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public final class PreviewNavigationTest {
    @Test public void acceptsOnlyThePreviewOriginForTheWebView() {
        assertTrue(PreviewNavigation.preview(PreviewNavigation.parse("https://internal-preview.suncoast.systems/?function=apps")));
        assertFalse(PreviewNavigation.preview(PreviewNavigation.parse("https://internal.suncoast.systems/")));
        assertFalse(PreviewNavigation.preview(PreviewNavigation.parse("https://internal-preview.suncoast.systems.example.org/")));
        assertFalse(PreviewNavigation.preview(PreviewNavigation.parse("http://internal-preview.suncoast.systems/")));
        assertFalse(PreviewNavigation.preview(PreviewNavigation.parse("https://alice@internal-preview.suncoast.systems/")));
        assertFalse(PreviewNavigation.preview(PreviewNavigation.parse("https://internal-preview.suncoast.systems:444/")));
    }

    @Test public void acceptsOnlyTheConfiguredLoginAndCallbackPaths() {
        assertTrue(PreviewNavigation.authStart(PreviewNavigation.parse("https://login-internal.suncoast.systems/start?app=internal-preview")));
        assertTrue(PreviewNavigation.callback(PreviewNavigation.parse("https://internal-preview.suncoast.systems/auth/callback?code=test")));
        assertFalse(PreviewNavigation.callback(PreviewNavigation.parse("https://internal-preview.suncoast.systems/auth/callback")));
        assertFalse(PreviewNavigation.callback(PreviewNavigation.parse("https://internal-preview.suncoast.systems/auth/callback/other?code=test")));
        assertFalse(PreviewNavigation.callback(PreviewNavigation.parse("https://example.org/auth/callback?code=test")));
    }
}
