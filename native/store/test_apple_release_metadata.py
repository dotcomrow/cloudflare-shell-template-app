import json
import plistlib
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import apple_release_metadata as apple
from release_notes import generate_notes, play_release_notes


class StoreMetadataTests(unittest.TestCase):
    app = {"type": "apps", "id": "APP", "attributes": {"bundleId": "systems.suncoast.internal"}}
    build = {"type": "builds", "id": "BUILD", "attributes": {"processingState": "VALID"}}
    locale = {"type": "betaBuildLocalizations", "id": "LOCALE", "attributes": {"locale": "en-US"}}
    saved = {**locale, "attributes": {"locale": "en-US", "whatsNew": "Test Apps."}}

    def test_compliance_requires_an_explicit_reviewed_classification(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            src = root / "Info.plist"
            original = plistlib.dumps({"CFBundleVersion": "1.8.1"})
            src.write_bytes(original)
            self.assertEqual(apple.configure_export_compliance(root, None), {})
            self.assertEqual(src.read_bytes(), original)
            with self.assertRaisesRegex(ValueError, "code approved by Apple"):
                apple.configure_export_compliance(root, {"info_plist": src.name, "uses_non_exempt_encryption": True})
            values = apple.configure_export_compliance(root, {"info_plist": src.name,
                                                               "uses_non_exempt_encryption": False})
            self.assertEqual(values, {"ITSAppUsesNonExemptEncryption": False})
            self.assertEqual(plistlib.loads(src.read_bytes()), {"CFBundleVersion": "1.8.1", **values})

    def test_generated_notes_use_only_reviewed_categories_and_current_target(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            app = root / "native/apps/internal"
            app.mkdir(parents=True)
            metadata = {"categories": {"interface": True, "ios": True}, "commit": "sensitive commit data"}
            (app / ".suncoast-source.json").write_text(json.dumps(metadata))
            notes = generate_notes(root, "internal", "preview", "android", {"release_notes": []})
            self.assertEqual(notes, "Suncoast Internal Preview\nUpdated app screens or content.")
        play = play_release_notes("📝" * 600)
        self.assertEqual(play[0]["language"], "en-US")
        self.assertLessEqual(len(play[0]["text"].encode("utf-16-le")) // 2, 500)

    def test_testflight_updates_existing_localization_for_exact_build(self):
        with (
            patch.object(apple, "api_list", side_effect=[
                [self.build], [self.locale], [self.saved],
            ]) as request_list,
            patch.object(apple, "api_request") as request,
        ):
            apple.save_testflight_notes(
                lambda: "fixture", "systems.suncoast.internal", "1.0.0", "1.8.1", "Test Apps.", app=self.app,
            )
        self.assertEqual(request_list.call_args_list[0].args[1], "/v1/builds")
        filters = request_list.call_args_list[0].args[2]
        self.assertEqual(filters["filter[app]"], "APP")
        self.assertEqual(filters["filter[version]"], "1.8.1")
        self.assertEqual(filters["filter[preReleaseVersion.version]"], "1.0.0")
        self.assertEqual(filters["filter[preReleaseVersion.platform]"], "IOS")
        self.assertTrue(request.call_args.args[1].endswith("/betaBuildLocalizations/LOCALE"))
        self.assertEqual(request.call_args.kwargs["method"], "PATCH")
        self.assertEqual(request.call_args.args[2]["data"]["attributes"], {"whatsNew": "Test Apps."})
        self.assertEqual(request_list.call_args.args[1], "/v1/builds/BUILD/betaBuildLocalizations")

    def test_testflight_rejects_a_verified_record_for_the_other_channel(self):
        with (
            patch.object(apple, "api_list") as request,
            self.assertRaisesRegex(ValueError, "differs from the selected bundle"),
        ):
            apple.save_testflight_notes(
                lambda: "fixture", "systems.suncoast.internal.preview", "1.0.0", "1.8.1", "Test Apps.", app=self.app,
            )
        request.assert_not_called()

    def test_testflight_waits_for_build_and_reconciles_an_ambiguous_create(self):
        with (
            patch.object(apple, "api_list", side_effect=[
                [self.app], [], [self.build], apple.AppleApiError(404), [], [self.saved],
            ]),
            patch.object(apple, "api_request", side_effect=apple.AppleApiError(409)) as request,
            patch.object(apple.time, "sleep") as sleep,
        ):
            apple.save_testflight_notes(lambda: "fixture", "systems.suncoast.internal", "1.0.0", "1.8.1", "Test Apps.")
        request.assert_called_once()
        self.assertTrue(request.call_args.args[1].endswith("/v1/betaBuildLocalizations"))
        self.assertEqual(request.call_args.args[2]["data"]["relationships"], {
            "build": {"data": {"id": "BUILD", "type": "builds"}},
        })
        self.assertEqual(sleep.call_count, 3)

    def test_testflight_times_out_when_the_write_cannot_be_verified(self):
        with (
            patch.object(apple, "api_list", side_effect=[[self.app], [self.build], [self.locale], [self.locale]]),
            patch.object(apple, "api_request"),
            self.assertRaisesRegex(ValueError, "Apple did not return the saved TestFlight notes"),
        ):
            apple.save_testflight_notes(
                lambda: "fixture", "systems.suncoast.internal", "1.0.0", "1.8.1", "Test Apps.", timeout_seconds=0,
            )

    def test_testflight_reports_permission_failure_without_retry(self):
        with (
            patch.object(apple, "api_list", side_effect=[[self.app], [self.build], [self.locale]]),
            patch.object(apple, "api_request", side_effect=apple.AppleApiError(403, "PATCH betaBuildLocalizations")),
            patch.object(apple.time, "sleep") as sleep,
            self.assertRaisesRegex(ValueError, "HTTP 403 during PATCH betaBuildLocalizations"),
        ):
            apple.save_testflight_notes(lambda: "fixture", "systems.suncoast.internal", "1.0.0", "1.8.1", "Test Apps.")
        sleep.assert_not_called()
