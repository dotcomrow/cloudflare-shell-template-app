import unittest
from types import SimpleNamespace
from unittest.mock import patch

import apple_profiles
import setup_app


class StoreSetupTests(unittest.TestCase):
    def test_apple_production_uses_the_directus_channel(self):
        config = {"name": "Example", "bundle_id": "systems.example.app",
                  "sign_in_domain": "app.example.com"}
        secrets = {
            "apple-team-id": b"TEAMID0123",
            "apple-connect-key-id": b"KEYID01234",
            "apple-connect-issuer-id": b"2dde079a-49ba-4d55-9477-0f413096adb7",
            "apple-connect-private-key": b"fixture",
        }
        with (
            patch.object(setup_app, "apple_configuration", return_value=config),
            patch.object(setup_app, "run", return_value=SimpleNamespace(stdout="token")),
            patch.object(setup_app, "ensure_apple_bundle", return_value="bundle-resource"),
            patch.object(setup_app, "app_for_bundle", return_value=False) as record,
        ):
            settings = setup_app.prepare_apple("example", "production", lambda _, key: secrets[key])
        record.assert_called_once_with("token", "bundle-resource", config["bundle_id"])
        self.assertFalse(settings["app_store_connect_record_exists"])
        self.assertEqual(settings["directus_content"]["release_channel"], "prod")
        self.assertEqual(settings["directus_content"]["refresh_target"], "prod")

    def test_app_record_lookup_uses_exact_registered_bundle(self):
        bundle = "systems.example.app"
        response = {"data": {"type": "apps", "attributes": {"bundleId": bundle}}}
        with patch.object(apple_profiles, "api_request", return_value=response) as api:
            self.assertTrue(apple_profiles.app_for_bundle("token", "bundle-resource", bundle))
            api.assert_called_once_with("token", f"{apple_profiles.API}/v1/bundleIds/bundle-resource/app")
            with self.assertRaisesRegex(ValueError, "unexpected App Store Connect record"):
                apple_profiles.app_for_bundle("token", "bundle-resource", "systems.example.other")
        with patch.object(apple_profiles, "api_request", side_effect=apple_profiles.AppleApiError(404)):
            self.assertFalse(apple_profiles.app_for_bundle("token", "bundle-resource", bundle))

    def test_android_uses_the_selected_directus_channel(self):
        android = {
            "package_id": "systems.example.app", "track": "internal", "client": "flutter",
            "play_signing_sha256_fingerprints": [":".join(["AB"] * 32)],
        }
        flutter = {"app_host": "app.example.com", "display_name": "Example"}
        for store, cms in (("preview", "preview"), ("production", "prod")):
            with self.subTest(channel=store), patch.object(
                setup_app, "load_profile", side_effect=[android, flutter]
            ):
                settings = setup_app.android_configuration("example", store)
            self.assertEqual(settings["directus_content"]["release_channel"], cms)
            self.assertEqual(settings["directus_content"]["refresh_target"], cms)
