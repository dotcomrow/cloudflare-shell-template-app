import json
import os
import plistlib
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from zipfile import ZipFile

import google_play
import release


class ReleaseTests(unittest.TestCase):
    def test_profile_must_match_the_app_and_channel(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(release, "ROOT", Path(folder).resolve()):
            profiles = Path(folder) / "native/store/profiles/internal"
            profiles.mkdir(parents=True)
            data = {"app": "internal", "release_channel": "production", "ios": {"scheme": "Internal"}}
            profile = profiles / "preview.json"
            profile.write_text(json.dumps(data))
            with self.assertRaisesRegex(ValueError, "must match"):
                release.load_profile("internal", "preview", "ios")
            data["release_channel"] = "preview"
            profile.write_text(json.dumps(data))
            self.assertEqual(release.load_profile("internal", "preview", "ios"), {"scheme": "Internal"})
            with self.assertRaisesRegex(ValueError, "Invalid app"):
                release.load_profile("../internal", "preview", "ios")

    def test_store_upload_requires_current_prod_commit(self):
        commands = [SimpleNamespace(stdout="commit\n"), SimpleNamespace(stdout="older refs/heads/prod\n")]
        with patch.object(release, "run", side_effect=commands), patch.dict(os.environ, {"GITHUB_SHA": "commit"}):
            with self.assertRaisesRegex(ValueError, "current prod head"):
                release.require_reviewed_revision()

    def test_preview_cannot_upload_to_play_production_track(self):
        target = {"project": "apps/android", "package_id": "systems.suncoast.internal", "module": ":app",
                  "track": "production", "bundle": "app/build/outputs/bundle/release/app-release.aab"}
        with patch.object(release, "run") as run:
            with self.assertRaisesRegex(ValueError, "valid Play track"):
                release.android(target, "preview", "internal-preview", "upload", None, None)
            run.assert_not_called()

    def test_android_sign_can_prepare_the_first_bundle_without_a_publisher(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder).resolve()
            (root / "android").mkdir()
            output = root / "artifacts"
            output.mkdir()
            target = {
                "project": "android", "bundle": "app-release.aab", "module": ":app",
                "package_id": "systems.suncoast.internal.preview", "track": "internal",
                "key_alias": "upload",
            }
            bundle = root / "android/app-release.aab"
            with ZipFile(bundle, "w") as fixture:
                fixture.writestr("base/manifest/AndroidManifest.xml", "fixture")
            values = {
                "play-upload-keystore": b"a2V5c3RvcmU=",
                "play-upload-store-password": b"store-password",
                "play-upload-key-password": b"key-password",
            }
            with (
                patch.object(release, "ROOT", root),
                patch.object(release, "run") as run,
                patch.object(release, "require_reviewed_revision") as require_reviewed,
                patch.object(release, "vault_value", side_effect=lambda _, suffix: values[suffix]) as vault,
                patch.object(release, "service_account_token") as token,
                patch.object(release, "publish_bundle") as publish,
            ):
                release.android(target, "preview", "internal-preview", "sign", output, root)
            require_reviewed.assert_called_once_with()
            self.assertEqual(run.call_args_list[-1].args[0][0], "jarsigner")
            self.assertEqual([call.args[1] for call in vault.call_args_list], list(values))
            self.assertEqual(list(output.iterdir()), [output / "systems.suncoast.internal.preview.aab"])
            token.assert_not_called()
            publish.assert_not_called()

    def test_apple_upload_checks_archive_identity(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(release, "ROOT", Path(folder).resolve()):
            scratch = Path(folder)
            target = {"project": "Internal.xcodeproj", "bundle_id": "systems.suncoast.internal",
                      "scheme": "Internal", "team_id": "TEAMID0123", "connect_key_id": "KEYID01234",
                      "connect_issuer_id": "2dde079a-49ba-4d55-9477-0f413096adb7", "export_options": "export.plist"}

            def fake_archive(args, **_kwargs):
                self.assertIn("archive", args)
                archive = scratch / "store.xcarchive"
                archive.mkdir()
                (archive / "Info.plist").write_bytes(plistlib.dumps({
                    "ApplicationProperties": {"CFBundleIdentifier": "systems.suncoast.different"}
                }))

            with patch.object(release, "run", side_effect=fake_archive) as run, patch.object(release, "vault_value", return_value=b"fake"):
                with self.assertRaisesRegex(ValueError, "bundle ID differs"):
                    release.apple("ios", target, "internal-preview", True, scratch, scratch)
                self.assertEqual(run.call_count, 1)

    def test_play_commits_its_new_edit_to_the_selected_track(self):
        with tempfile.TemporaryDirectory() as folder:
            bundle = Path(folder) / "test.aab"
            bundle.write_bytes(b"fixture")
            responses = [{"id": "own-edit"}, {"releases": []}, {"versionCode": 41}, {}, {}]
            with patch.object(google_play, "request", side_effect=responses) as request:
                version = google_play.publish_bundle("systems.suncoast.internal", "internal", bundle, "test-token")

        self.assertEqual(version, 41)
        self.assertTrue(request.call_args_list[-1].args[2].endswith("/own-edit:commit"))
        update = json.loads(request.call_args_list[-2].args[4])
        self.assertEqual(update["track"], "internal")
        self.assertEqual(update["releases"], [{"versionCodes": ["41"], "status": "completed"}])

    def test_play_leaves_a_staged_release_intact(self):
        responses = [{"id": "own-edit"}, {"releases": [{"status": "inProgress"}]}, {}]
        with patch.object(google_play, "request", side_effect=responses) as request:
            with self.assertRaisesRegex(ValueError, "draft or staged"):
                google_play.publish_bundle("systems.suncoast.internal", "internal", Path("unused"), "test-token")
        self.assertEqual([call.args[1] for call in request.call_args_list], ["POST", "GET", "DELETE"])
        self.assertTrue(request.call_args_list[-1].args[2].endswith("/own-edit"))


if __name__ == "__main__":
    unittest.main()
