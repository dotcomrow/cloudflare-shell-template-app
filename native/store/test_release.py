import json
import os
import plistlib
import subprocess
import tempfile
import unittest
from contextlib import nullcontext
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from urllib.error import HTTPError
from zipfile import ZipFile

import flutter_android
import google_play
import release


def managed_ios_profile(app, channel):
    context = {"version": 1, "app": app, "channel": channel, "host": f"{app}-{channel}.example.test"}
    with patch.dict(os.environ, {"SUNCOAST_STORE_APP_CONTEXT": json.dumps(context)}):
        return release.load_profile(app, channel, "ios")


class ReleaseTests(unittest.TestCase):
    def test_managed_flutter_uses_the_selected_profile_and_preserves_other_clients(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder).resolve()
            project = root / "native/apps/example"
            (project / "android").mkdir(parents=True)
            (project / "store").mkdir()
            (project / "pubspec.yaml").touch()
            profile_file = project / "store/preview.json"
            profile_file.write_text(json.dumps({
                "app": "example", "release_channel": "preview",
                "android": {"client": "flutter", "package_id": "systems.suncoast.example.preview",
                            "pilot_package_id": "systems.suncoast.example.preview.pilot"},
                "flutter": {"display_name": "Example Preview", "app_host": "example-preview.example.test",
                            "gateway_host": "login.example.test", "gateway_app_slug": "example-preview"}
            }))
            with patch.object(release, "ROOT", root), patch.object(flutter_android, "ROOT", root):
                profile = flutter_android.plan("example", "preview", "managed")
                self.assertEqual(profile["client"], "flutter")
                self.assertEqual(profile["project"], project)
                self.assertEqual(profile["package_id"], "systems.suncoast.example.preview")
                self.assertEqual(profile["app_host"], "example-preview.example.test")
                self.assertEqual(profile["app_slug"], "example-preview")
                self.assertEqual(flutter_android.plan("example", "preview", "flutter-pilot")["package_id"],
                                 "systems.suncoast.example.preview.pilot")
                self.assertEqual(flutter_android.plan("example", "preview", "web-wrapper"), {"client": "web-wrapper"})
        with patch.object(flutter_android, "load_profile", return_value={"package_id": "systems.suncoast.other"}):
            self.assertEqual(flutter_android.plan("other", "production", "managed"), {"client": "web-wrapper"})
        with self.assertRaisesRegex(ValueError, "No android target"):
            flutter_android.plan("research", "production", "managed")

    def test_windows_flutter_bundle_uses_reviewed_profile_and_includes_runtime_files(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder).resolve()
            app = root / "native/apps/example"
            bundle = app / "build/windows/x64/runner/Release"
            bundle.mkdir(parents=True)
            (app / "pubspec.yaml").touch()
            (bundle / "example.exe").touch()
            (bundle / "flutter_windows.dll").touch()
            output = root / "output"
            output.mkdir()
            target = {
                "client": "flutter", "project": "native/apps/example", "architecture": "x64",
                "app_host": "preview.example.test", "gateway_host": "login.example.test",
                "gateway_app_slug": "example-preview", "display_name": "Example Preview",
                "version": "1.0.0",
            }
            with patch.object(release, "ROOT", root), patch.object(release.shutil, "which", return_value="flutter.bat"), \
                    patch.object(release, "run") as run, \
                    patch.dict(os.environ, {"GITHUB_RUN_NUMBER": "42", "GITHUB_RUN_ATTEMPT": "1"}):
                release.windows(target, output, "example", "preview")
                self.assertIn("--dart-define=SUNCOAST_APP_HOST=preview.example.test", run.call_args.args[0])
                self.assertIn("--build-number=42", run.call_args.args[0])
                self.assertEqual(run.call_args.kwargs["cwd"], app)
            with ZipFile(output / "example-preview-windows-x64.zip") as artifact:
                self.assertEqual(set(artifact.namelist()), {"example.exe", "flutter_windows.dll"})

    def test_flutter_opt_in_requires_an_app_owned_android_project(self):
        android = {"client": "flutter", "package_id": "systems.suncoast.research.preview"}
        with patch.object(flutter_android, "load_profile", return_value=android):
            with self.assertRaisesRegex(ValueError, "Android Flutter project"):
                flutter_android.plan("research", "preview", "managed")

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
            unsigned = root / "unsigned"
            unsigned.mkdir()
            output = root / "artifacts"
            output.mkdir()
            target = {"package_id": "systems.suncoast.internal.preview", "track": "internal", "key_alias": "upload"}
            bundle = unsigned / "systems.suncoast.internal.preview.aab"
            with ZipFile(bundle, "w") as fixture:
                fixture.writestr("base/manifest/AndroidManifest.xml", "fixture")
            values = {
                "play-upload-keystore": b"a2V5c3RvcmU=",
                "play-upload-store-password": b"store-password",
                "play-upload-key-password": b"key-password",
            }
            with (
                patch.object(release, "run") as run,
                patch.object(release, "require_reviewed_revision") as require_reviewed,
                patch.object(release, "vault_value", side_effect=lambda _, suffix: values[suffix]) as vault,
                patch.object(release, "service_account_token") as token,
                patch.object(release, "publish_bundle") as publish,
                patch.dict(os.environ, {"VAULT_TOKEN": "fixture"}),
            ):
                release.android(target, "preview", "native-store-preview", "sign", output, root,
                                unsigned_bundle_dir=unsigned)
            require_reviewed.assert_called_once_with()
            self.assertEqual(run.call_args.args[0][0], "jarsigner")
            self.assertNotIn("VAULT_TOKEN", run.call_args.kwargs["env"])
            self.assertEqual([call.args[1] for call in vault.call_args_list], list(values))
            self.assertEqual(list(output.iterdir()), [output / "systems.suncoast.internal.preview.aab"])
            self.assertEqual((root / "android-signing/keystore").read_bytes(), b"keystore")
            token.assert_not_called()
            publish.assert_not_called()

    def test_missing_android_input_stops_before_reading_vault(self):
        target = {"package_id": "systems.suncoast.internal.preview", "track": "internal"}
        with tempfile.TemporaryDirectory() as folder, patch.object(release, "vault_value") as vault:
            with self.assertRaisesRegex(ValueError, "Provide the unsigned bundle directory"):
                release.android(target, "preview", "native-store-preview", "sign", Path(folder), Path(folder))
            vault.assert_not_called()

    def test_vault_read_error_reports_status_without_logging_the_response(self):
        error = subprocess.CalledProcessError(2, ["vault"], output=b"",
                                              stderr=b"Code: 403. Errors:\nfixture-sensitive-response")
        with patch.object(release, "run", side_effect=error):
            with self.assertRaisesRegex(ValueError, r"native-store-preview-play-upload-keystore \(HTTP 403\)") as ctx:
                release.vault_value("native-store-preview", "play-upload-keystore")
        self.assertNotIn("fixture-sensitive-response", str(ctx.exception))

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

            values = {
                "apple-team-id": b"TEAMID0123",
                "apple-connect-key-id": b"KEYID01234",
                "apple-connect-issuer-id": b"2dde079a-49ba-4d55-9477-0f413096adb7",
                "apple-connect-private-key": b"fixture",
            }
            with (
                patch.object(release, "run", side_effect=fake_archive) as run,
                patch.object(release, "vault_value", side_effect=lambda _, suffix: values[suffix]) as vault,
            ):
                with self.assertRaisesRegex(ValueError, "bundle ID differs"):
                    release.apple("ios", target, "native-store-preview", True, scratch, scratch)
                self.assertEqual(run.call_count, 1)
                self.assertEqual([call.args for call in vault.call_args_list],
                                 [("native-store-preview", suffix) for suffix in values])

    def test_release_uses_shared_vault_prefix_for_every_android_and_ios_app(self):
        for platform in ("android", "ios"):
            for app in ("internal", "research"):
                for channel in ("preview", "production"):
                    with self.subTest(platform=platform, app=app, channel=channel):
                        target = {"app_host": "example.test"}
                        with (
                            tempfile.TemporaryDirectory() as folder,
                            patch.dict(os.environ, {
                                "RUNNER_TEMP": folder, "GITHUB_OUTPUT": str(Path(folder) / "github-output"),
                                "GITHUB_RUN_ID": "1", "GITHUB_RUN_ATTEMPT": "1",
                            }),
                            patch("sys.argv", ["release.py", platform, app, channel, "build"]),
                            patch.object(release, "load_profile", return_value=target) as profile,
                            patch.object(release, platform) as build,
                            patch.object(release.os, "umask"),
                        ):
                            release.main()
                        profile.assert_called_once_with(app, channel, platform)
                        self.assertIn(f"native-store-{channel}", build.call_args.args)

    def test_ios_profiles_use_separate_app_identities(self):
        ids = set()
        for app in ("www", "research"):
            preview = managed_ios_profile(app, "preview")
            production = managed_ios_profile(app, "production")
            for key in ("bundle_id", "app_host", "gateway_app_slug"):
                self.assertNotEqual(preview[key], production[key])
            for profile in (preview, production):
                self.assertNotIn(profile["bundle_id"], ids)
                ids.add(profile["bundle_id"])
                self.assertTrue((release.ROOT / profile["project"]).is_dir())

    def test_managed_ios_requires_the_current_app_and_channel_context(self):
        context = {"version": 1, "app": "research", "channel": "preview", "host": "renamed.example.test"}
        with patch.dict(os.environ, {"SUNCOAST_STORE_APP_CONTEXT": json.dumps(context),
                                     "GITHUB_RUN_NUMBER": "42", "GITHUB_RUN_ATTEMPT": "1"}):
            target = release.load_profile("research", "preview", "ios")
            self.assertEqual(target["app_host"], context["host"])
            self.assertIn("SUNCOAST_APP_HOST=renamed.example.test", release.ios_build_settings(target))
            for other in (("research", "production"), ("www", "preview")):
                with self.assertRaisesRegex(ValueError, "match the app and release channel"):
                    release.load_profile(*other, "ios")
        with patch.dict(os.environ, {"SUNCOAST_STORE_APP_CONTEXT": ""}):
            with self.assertRaisesRegex(ValueError, "from Internal Apps"):
                release.load_profile("research", "preview", "ios")
        for host in ("https://renamed.example.test", "bad.example.test\n", "a" * 64 + ".example.test"):
            with patch.dict(os.environ, {"SUNCOAST_STORE_APP_CONTEXT": json.dumps({**context, "host": host})}):
                with self.assertRaisesRegex(ValueError, "Invalid managed iOS app hostname"):
                    release.load_profile("research", "preview", "ios")

    def test_ios_archive_validates_the_host_and_does_not_read_vault_for_unsigned_builds(self):
        target = managed_ios_profile("research", "preview")
        with tempfile.TemporaryDirectory() as folder:
            scratch = Path(folder)

            def fake_run(args, **_kwargs):
                if args == ["xcodebuild", "-version"]:
                    return SimpleNamespace(stdout="Xcode 26.3\nBuild version 17C42\n")
                if "archive" in args:
                    self.assertIn("CODE_SIGNING_ALLOWED=NO", args)
                    self.assertIn("CURRENT_PROJECT_VERSION=1.42.1", args)
                    archive = scratch / "store.xcarchive"
                    app = archive / "Products/Applications/Suncoast.app"
                    app.mkdir(parents=True, exist_ok=True)
                    (archive / "Info.plist").write_bytes(plistlib.dumps({
                        "ApplicationProperties": {
                            "CFBundleIdentifier": target["bundle_id"],
                            "ApplicationPath": "Applications/Suncoast.app",
                        }
                    }))
                    (app / "Info.plist").write_bytes(plistlib.dumps({"SuncoastAppHost": archived_host}))
                    return SimpleNamespace(stdout="")
                return SimpleNamespace(stdout="")

            with (
                patch.dict(os.environ, {"GITHUB_RUN_NUMBER": "42", "GITHUB_RUN_ATTEMPT": "1"}),
                patch.object(release, "run", side_effect=fake_run) as run,
                patch.object(release, "vault_value") as vault,
            ):
                archived_host = "internal.suncoast.systems"
                with self.assertRaisesRegex(ValueError, "archived app hostname differs"):
                    release.ios(target, "internal-preview", False, scratch, scratch)
                self.assertEqual(run.call_count, 2)
                archived_host = target["app_host"]
                release.ios(target, "internal-preview", False, scratch, scratch)
                self.assertEqual(run.call_args.args[0][0], "ditto")
                vault.assert_not_called()

    def test_flutter_ios_uses_the_app_workspace_and_environment(self):
        with tempfile.TemporaryDirectory() as folder:
            app = Path(folder)
            workspace = app / "ios/Runner.xcworkspace"
            workspace.mkdir(parents=True)
            (app / "pubspec.yaml").touch()
            settings = {
                "SUNCOAST_APP_NAME": "Example",
                "SUNCOAST_APP_HOST": "app.example.test",
                "SUNCOAST_GATEWAY_HOST": "login.example.test",
                "SUNCOAST_APP_SLUG": "example",
                "MARKETING_VERSION": "1.0.0",
                "CURRENT_PROJECT_VERSION": "1.42.1",
            }
            with patch.object(release, "run") as run:
                release.prepare_flutter_ios(workspace, settings)
            pub, build = run.call_args_list
            self.assertEqual(pub.args[0], ["flutter", "pub", "get", "--enforce-lockfile"])
            self.assertEqual(build.kwargs["cwd"], app)
            self.assertIn("--config-only", build.args[0])
            self.assertIn("--build-number=1.42.1", build.args[0])
            self.assertIn("--dart-define=SUNCOAST_APP_HOST=app.example.test", build.args[0])

    def test_internal_testflight_exports_are_restricted(self):
        args = ("TEAMID0123", "systems.suncoast.internal", "store-profile")
        self.assertTrue(release.ios_export_options(*args, True)["testFlightInternalTestingOnly"])
        self.assertNotIn("testFlightInternalTestingOnly", release.ios_export_options(*args, False))

    def test_testflight_requires_release_notes_before_starting_the_build(self):
        with patch.object(release, "run") as run, self.assertRaisesRegex(ValueError, "requires generated release notes"):
            release.ios({"client": "flutter"}, "native-store-production", True, None, None,
                        internal_testing=True, notes="  ")
        run.assert_not_called()

    def test_internal_testflight_requires_a_matching_apple_app_record(self):
        with patch("apple_release_metadata.api_list", return_value=[]):
            with self.assertRaisesRegex(ValueError, "one app record for the exact bundle ID"):
                release.check_internal_testflight("token", "TEAMID0123", "systems.suncoast.internal",
                                                 "internal.example.test")

    def test_internal_testflight_identifies_the_release_client_and_checks_the_exact_association(self):
        host = "internal.example.test"
        bundle = "systems.suncoast.internal"
        team = "TEAMID0123"
        app = {"type": "apps", "id": "PROD", "attributes": {"bundleId": bundle}}
        preview = {"type": "apps", "id": "PREVIEW", "attributes": {"bundleId": f"{bundle}.preview"}}
        with (
            patch("apple_release_metadata.api_list", return_value=[preview, app]),
            patch("urllib.request.build_opener") as build_opener,
        ):
            opener = build_opener.return_value
            opener.open.return_value = BytesIO(json.dumps({"webcredentials": {"apps": [f"{team}.{bundle}"]}}).encode())
            self.assertEqual(release.check_internal_testflight("token", team, bundle, host), app)
            request = opener.open.call_args.args[0]
            self.assertEqual(request.full_url, f"https://{host}/.well-known/apple-app-site-association")
            self.assertEqual(request.get_header("User-agent"), "Suncoast-Store-Release/1.0")
            self.assertEqual(request.get_header("Accept"), "application/json")
            self.assertIsNone(request.get_header("Authorization"))

            opener.open.return_value = BytesIO(json.dumps({"webcredentials": {"apps": [f"OTHERTEAM.{bundle}"]}}).encode())
            with self.assertRaisesRegex(ValueError, "does not include"):
                release.check_internal_testflight("token", team, bundle, host)

            opener.open.side_effect = HTTPError(request.full_url, 403, "Forbidden", {}, None)
            with self.assertRaisesRegex(ValueError, r"Could not fetch.*HTTP 403"):
                release.check_internal_testflight("token", team, bundle, host)

    def test_testflight_only_captures_apple_output_and_keeps_no_github_archive(self):
        target = managed_ios_profile("research", "preview") | {
            "client": "flutter", "store_capabilities": {"push_notifications": True},
        }
        bundle = target["bundle_id"]
        store_app = {"type": "apps", "id": "PREVIEW", "attributes": {"bundleId": bundle}}
        credentials = {
            "apple-connect-key-id": b"KEYID01234",
            "apple-connect-issuer-id": b"2dde079a-49ba-4d55-9477-0f413096adb7",
            "apple-connect-private-key": b"fixture-private-key",
        }
        with tempfile.TemporaryDirectory() as folder:
            scratch = Path(folder)

            def fake_run(args, **options):
                if args == ["xcodebuild", "-version"]:
                    return SimpleNamespace(stdout="Xcode 26.3\n")
                if args[0] == "swift":
                    return SimpleNamespace(stdout="fixture-token")
                if args[:2] == ["codesign", "-d"]:
                    self.assertEqual(args[2:5], ["--entitlements", "-", "--xml"])
                    self.assertTrue(options["capture_output"])
                    return SimpleNamespace(stdout=plistlib.dumps({"aps-environment": "production"}))
                if "archive" in args:
                    self.assertTrue(options["capture_output"])
                    archive = scratch / "store.xcarchive"
                    app = archive / "Products/Applications/Suncoast.app"
                    app.mkdir(parents=True)
                    info = {"CFBundleIdentifier": bundle, "ApplicationPath": "Applications/Suncoast.app"}
                    (archive / "Info.plist").write_bytes(plistlib.dumps({"ApplicationProperties": info}))
                    (app / "Info.plist").write_bytes(plistlib.dumps({"SuncoastAppHost": target["app_host"]}))
                    for framework in ("App", "Flutter"):
                        binary = app / f"Frameworks/{framework}.framework/{framework}"
                        binary.parent.mkdir(parents=True)
                        binary.touch()
                if "-exportArchive" in args:
                    self.assertTrue(options["capture_output"])
                    export_options = plistlib.loads((scratch / "ExportOptions.plist").read_bytes())
                    self.assertTrue(export_options["testFlightInternalTestingOnly"])
                return None

            with (
                patch.dict(os.environ, {"GITHUB_RUN_NUMBER": "42", "GITHUB_RUN_ATTEMPT": "1"}),
                patch.object(release, "run", side_effect=fake_run) as run,
                patch.object(release, "prepare_flutter_ios"),
                patch.object(release, "apply_apple_entitlements"),
                patch.object(release, "ios_signing", return_value=nullcontext(("TEAMID0123", "test-profile", store_app))),
                patch.object(release, "save_testflight_notes") as save_notes,
            ):
                release.ios(target, "native-store-preview", True, None, scratch,
                            internal_testing=True, read_secret=lambda _, key: credentials[key],
                            verify_revision=lambda: None, notes="Test Apps.")
                save_notes.assert_called_once()
                self.assertEqual(save_notes.call_args.args[1:], (bundle, target["version"], "1.42.1", "Test Apps."))
                self.assertEqual(save_notes.call_args.kwargs, {"app": store_app})
            commands = [call.args[0] for call in run.call_args_list]
            self.assertTrue(any("-exportArchive" in command for command in commands))
            self.assertFalse(any(command[0] == "ditto" for command in commands))

    def test_ios_signing_requires_the_exact_associated_distribution_app(self):
        profile_id = "2dde079a-49ba-4d55-9477-0f413096adb7"
        team = "ABCDE12345"
        bundle = "systems.suncoast.internal.preview"
        host = "internal-preview.suncoast.systems"
        valid = {
            "UUID": profile_id,
            "TeamIdentifier": [team],
            "Entitlements": {
                "application-identifier": f"{team}.{bundle}",
                "get-task-allow": False,
                "com.apple.developer.associated-domains": [f"webcredentials:{host}"],
            },
        }
        self.assertEqual(release.validate_ios_profile(valid, team, bundle, host), profile_id)
        associated_domains = "com.apple.developer.associated-domains"
        entitlements = valid["Entitlements"]
        wildcard = valid | {"Entitlements": entitlements | {associated_domains: "*"}}
        self.assertEqual(release.validate_ios_profile(wildcard, team, bundle, host), profile_id)
        invalid = valid | {"Entitlements": entitlements | {associated_domains: "webcredentials:other.example"}}
        with self.assertRaisesRegex(ValueError, "App Store provisioning profile"):
            release.validate_ios_profile(invalid, team, bundle, host)
        with self.assertRaisesRegex(ValueError, "App Store provisioning profile"):
            release.validate_ios_profile(valid | {"ProvisionedDevices": ["fixture"]}, team, bundle, host)
        with self.assertRaisesRegex(ValueError, "App Store provisioning profile"):
            release.validate_ios_profile(valid, team, "systems.suncoast.internal", host)

    def test_play_commits_its_new_edit_to_the_selected_track(self):
        with tempfile.TemporaryDirectory() as folder:
            bundle = Path(folder) / "test.aab"
            bundle.write_bytes(b"fixture")
            responses = [{"id": "own-edit"}, {"releases": []}, {"versionCode": 41}, {}, {}]
            with patch.object(google_play, "request", side_effect=responses) as request:
                version = google_play.publish_bundle("systems.suncoast.internal", "internal", bundle, "test-token", "Updated apps.")

        self.assertEqual(version, 41)
        self.assertTrue(request.call_args_list[-1].args[2].endswith("/own-edit:commit"))
        update = json.loads(request.call_args_list[-2].args[4])
        self.assertEqual(update["track"], "internal")
        self.assertEqual(update["releases"], [{"versionCodes": ["41"], "status": "completed",
                                              "releaseNotes": [{"language": "en-US", "text": "Updated apps."}]}])

    def test_play_leaves_a_staged_release_intact(self):
        responses = [{"id": "own-edit"}, {"releases": [{"status": "inProgress"}]}, {}]
        with patch.object(google_play, "request", side_effect=responses) as request:
            with self.assertRaisesRegex(ValueError, "draft or staged"):
                google_play.publish_bundle("systems.suncoast.internal", "internal", Path("unused"), "test-token", "Test")
        self.assertEqual([call.args[1] for call in request.call_args_list], ["POST", "GET", "DELETE"])
        self.assertTrue(request.call_args_list[-1].args[2].endswith("/own-edit"))


if __name__ == "__main__":
    unittest.main()
