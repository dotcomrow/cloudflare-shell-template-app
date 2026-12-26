import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import check_apple_vault as check


class VaultAccessTests(unittest.TestCase):
    channel = "preview"
    bundle_id = "systems.suncoast.internal.preview"

    @property
    def paths(self):
        return check.signing_paths(self.channel)

    @property
    def denied(self):
        other_channel = "production" if self.channel == "preview" else "preview"
        return (*check.signing_paths(other_channel), "secret/metadata")

    def response(self, url, headers=None, data=None):
        if url.endswith("/login"):
            self.assertEqual(data["role"], f"internal-{self.channel}")
            return {"auth": {"client_token": "fixture-vault-token"}}
        self.assertEqual(headers, {"X-Vault-Token": "fixture-vault-token"})
        if url.endswith("/revoke-self"):
            return {}
        if url.endswith("/capabilities-self"):
            self.assertEqual(data["paths"], [*self.paths, *self.denied])
            return {"data": {
                **dict.fromkeys(self.paths, ["read"]),
                **dict.fromkeys(self.denied, ["deny"]),
            }}
        self.assertIn(url.removeprefix(check.VAULT + "/"), self.paths)
        return {"data": {"data": {"value": "fixture-private-signing-value"}}}

    def check_access(self, response):
        output = io.StringIO()
        with patch.object(check, "github_identity", return_value="fixture-github-jwt") as identity, \
                patch.object(check, "json_request", side_effect=response) as requests, \
                contextlib.redirect_stdout(output):
            try:
                check.verify_vault_reads(self.channel, self.bundle_id)
            finally:
                identity.assert_called_once_with(f"vault-apple-internal-{self.channel}")
                self.assertTrue(requests.call_args.args[0].endswith("/revoke-self"))
                self.assertNotIn("fixture-private-signing-value", output.getvalue())
                self.assertNotIn("fixture-vault-token", output.getvalue())
                self.assertNotIn("fixture-github-jwt", output.getvalue())
        return output.getvalue(), requests.call_args_list

    def test_all_six_reads_and_no_value_in_the_log(self):
        output, calls = self.check_access(self.response)
        self.assertIn("Verified all six", output)
        reads = [call.args[0] for call in calls if "/secret/data/" in call.args[0]]
        self.assertEqual(reads, [f"{check.VAULT}/{path}" for path in self.paths])

    def test_production_reads_six_production_paths_and_denies_preview(self):
        self.channel = "production"
        self.bundle_id = "systems.suncoast.internal"
        output, calls = self.check_access(self.response)
        self.assertIn("production signing inputs for systems.suncoast.internal", output)
        self.assertIn("Preview and metadata access denied", output)
        reads = [call.args[0] for call in calls if "/secret/data/" in call.args[0]]
        self.assertEqual(reads, [f"{check.VAULT}/{path}" for path in self.paths])
        self.assertTrue(all("native-store-production-apple-" in path for path in reads))

    def test_signing_paths_are_shared_by_every_app_in_the_channel(self):
        self.assertEqual(len(self.paths), 6)
        self.assertTrue(all("provisioning-profile" not in path for path in self.paths))

    def test_missing_secret_reports_only_the_path_and_status(self):
        def response(url, headers=None, data=None):
            if url.endswith("/native-store-preview-apple-distribution-p12"):
                raise check.VerificationError("HTTP 404")
            return self.response(url, headers, data)

        with self.assertRaisesRegex(check.VerificationError, "apple-distribution-p12 \\(HTTP 404\\)"):
            self.check_access(response)

    def test_broader_policy_fails_before_fetching_signing_values(self):
        def response(url, headers=None, data=None):
            self.assertNotIn("/secret/data/", url)
            result = self.response(url, headers, data)
            if url.endswith("/capabilities-self"):
                result["data"][self.denied[0]] = ["read"]
            return result

        with self.assertRaisesRegex(check.VerificationError, "outside the requested signing channel"):
            self.check_access(response)


class PreviewTestFlightTests(unittest.TestCase):
    args = [
        "check_apple_vault.py", "--release-channel", "preview",
        "--app", "internal", "--mode", "testflight",
    ]
    profile = {
        "client": "flutter",
        "bundle_id": "systems.suncoast.internal.preview",
        "app_host": "internal-preview.suncoast.systems",
        "gateway_app_slug": "internal-preview",
    }

    def test_upload_uses_preview_signing_and_internal_testing(self):
        signing_inputs = dict.fromkeys(check.signing_paths("preview"), b"preview-signing-fixture")
        with patch("sys.argv", self.args), patch.dict(check.os.environ, clear=True), \
                patch.object(check, "install_tbot"), patch.object(check, "verify_proxy"), \
                patch.object(check, "load_profile", return_value=self.profile) as profile, \
                patch.object(check, "require_reviewed_revision"), \
                patch.object(check, "vault_tunnel", return_value=contextlib.nullcontext()) as tunnel, \
                patch.object(check, "verify_vault_reads", return_value=signing_inputs) as vault, \
                patch.object(check, "generate_notes", return_value=["reviewed notes"]) as notes, \
                patch.object(check, "ios") as release:
            check.main()

        profile.assert_called_once_with("internal", "preview", "ios")
        self.assertEqual(tunnel.call_args.args[-1], "preview")
        vault.assert_called_once_with("preview", self.profile["bundle_id"])
        notes.assert_called_once_with(check.ROOT, "internal", "preview", "ios", self.profile)
        self.assertEqual(release.call_args.args[:4], (self.profile, "native-store-preview", True, None))
        self.assertTrue(release.call_args.kwargs["internal_testing"])
        self.assertEqual(release.call_args.kwargs["notes"], ["reviewed notes"])
        self.assertEqual(
            release.call_args.kwargs["read_secret"]("native-store-preview", "apple-team-id"),
            b"preview-signing-fixture",
        )
        with self.assertRaises(KeyError):
            release.call_args.kwargs["read_secret"]("native-store-production", "apple-team-id")

    def test_production_can_restore_notes_for_a_pinned_build_without_uploading(self):
        commit = "a" * 40
        production = self.profile | {
            "bundle_id": "systems.suncoast.internal", "app_host": "internal.suncoast.systems",
            "gateway_app_slug": "internal",
        }
        args = [
            "check_apple_vault.py", "--app", "internal", "--release-channel", "production",
            "--mode", "testflight-notes", "--build-number", "1.12.1", "--source-commit", commit,
        ]
        signing_inputs = dict.fromkeys(check.signing_paths("production"), b"production-fixture")
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            source = root / "native/apps/internal/.suncoast-source.json"
            source.parent.mkdir(parents=True)
            source.write_text(json.dumps({"commit": commit}))
            with (
                patch("sys.argv", args), patch.dict(check.os.environ, clear=True),
                patch.object(check, "ROOT", root), patch.object(check, "install_tbot"),
                patch.object(check, "verify_proxy"), patch.object(check, "load_profile", return_value=production),
                patch.object(check, "require_reviewed_revision"),
                patch.object(check, "vault_tunnel", return_value=contextlib.nullcontext()),
                patch.object(check, "verify_vault_reads", return_value=signing_inputs) as vault,
                patch.object(check, "generate_notes", return_value="Reviewed notes") as generate_notes,
                patch.object(check, "save_existing_testflight_notes") as save, patch.object(check, "ios") as release,
            ):
                check.main()
                vault.assert_called_once_with("production", production["bundle_id"])
                generate_notes.assert_called_once_with(root, "internal", "production", "ios", production)
                save.assert_called_once()
                self.assertEqual(save.call_args.args[:2], (production, "native-store-production"))
                self.assertEqual(save.call_args.args[3:5], ("1.12.1", "Reviewed notes"))
                release.assert_not_called()
                source.write_text(json.dumps({"commit": "b" * 40}))
                with self.assertRaisesRegex(SystemExit, "does not match the original build commit"):
                    check.main()
                save.assert_called_once()
                vault.assert_called_once()

    def test_preview_upload_rejects_production_sign_in_target(self):
        for overrides in (
            {"bundle_id": "systems.suncoast.internal"},
            {"app_host": "internal.suncoast.systems"},
            {"gateway_app_slug": "internal"},
        ):
            with self.subTest(overrides=overrides):
                with patch("sys.argv", self.args), patch.dict(check.os.environ, clear=True), \
                        patch.object(check, "install_tbot"), patch.object(check, "verify_proxy"), \
                        patch.object(check, "load_profile", return_value=self.profile | overrides), \
                        patch.object(check, "require_reviewed_revision"), \
                        patch.object(check, "vault_tunnel") as tunnel, \
                        self.assertRaisesRegex(SystemExit, "(?:preview Flutter app|Preview hostname)"):
                    check.main()
                tunnel.assert_not_called()


class HostedSharedReleaseTests(unittest.TestCase):
    def test_generic_role_uses_separate_audience_and_no_opposite_channel(self):
        for channel in ("preview", "production"):
            with self.subTest(channel=channel):
                fixture = VaultAccessTests()
                fixture.channel = channel
                def response(url, headers=None, data=None):
                    if url.endswith("/login"):
                        self.assertEqual(data["role"], f"release-{channel}")
                        return {"auth": {"client_token": "fixture-vault-token"}}
                    return fixture.response(url, headers, data)
                with patch.object(check, "github_identity", return_value="fixture-github-jwt") as identity, \
                        patch.object(check, "json_request", side_effect=response) as requests:
                    result = check.verify_vault_reads(channel, "fixture.bundle", workflow_role="release")
                identity.assert_called_once_with(f"vault-apple-release-{channel}")
                self.assertEqual(set(result), set(check.signing_paths(channel)))
                self.assertTrue(requests.call_args.args[0].endswith("/revoke-self"))

    def test_hosted_upload_uses_exact_reviewed_app_and_channel(self):
        for app, bundle in (("internal", "internal"), ("research", "signal"), ("www", "www")):
            for channel in ("preview", "production"):
                with self.subTest(app=app, channel=channel):
                    suffix = ".preview" if channel == "preview" else ""
                    target = {"bundle_id": f"systems.suncoast.{bundle}{suffix}", "client": "flutter",
                              "app_host": f"{app}{suffix}.example.test"}
                    self._dispatch(target, app, channel, "ios", "upload")

    def test_mac_upload_uses_hosted_reader_and_verify_does_not_upload(self):
        target = {"bundle_id": "systems.suncoast.internal.mac"}
        self._dispatch(target, "internal", "production", "macos", "upload")
        self._dispatch(target, "internal", "preview", "macos", "verify")
        self._dispatch({"bundle_id": "systems.suncoast.signal"}, "research", "production", "ios", "verify")

    def _dispatch(self, target, app, channel, platform, mode):
        args = ["check_apple_vault.py", "--app", app, "--release-channel", channel,
                "--platform", platform, "--mode", mode]
        inputs = dict.fromkeys(check.signing_paths(channel), b"channel-fixture")
        tunnel_open = False

        @contextlib.contextmanager
        def tunnel(*args):
            nonlocal tunnel_open
            self.assertEqual(args[-1], channel)
            tunnel_open = True
            try:
                yield
            finally:
                tunnel_open = False

        def signing(*args, **kwargs):
            self.assertFalse(tunnel_open, "Vault tunnel must be closed before signing")
            self.assertNotIn("ACTIONS_ID_TOKEN_REQUEST_TOKEN", check.os.environ)
            self.assertNotIn("ACTIONS_ID_TOKEN_REQUEST_URL", check.os.environ)
            self.assertEqual(kwargs["read_secret"](f"native-store-{channel}", "apple-team-id"), b"channel-fixture")
            other = "production" if channel == "preview" else "preview"
            with self.assertRaises(KeyError):
                kwargs["read_secret"](f"native-store-{other}", "apple-team-id")

        with patch("sys.argv", args), patch.dict(check.os.environ, {
                "ACTIONS_ID_TOKEN_REQUEST_TOKEN": "fixture", "ACTIONS_ID_TOKEN_REQUEST_URL": "fixture"
            }, clear=True), patch.object(check, "install_tbot"), patch.object(check, "verify_proxy"), \
                patch.object(check, "load_profile", return_value=target) as profile, \
                patch.object(check, "require_reviewed_revision"), patch.object(check, "vault_tunnel", side_effect=tunnel), \
                patch.object(check, "verify_vault_reads", return_value=inputs) as vault, \
                patch.object(check, "generate_notes", return_value="Reviewed notes"), \
                patch.object(check, "ios", side_effect=signing) as ios, \
                patch.object(check, "apple", side_effect=signing) as apple:
            check.main()
            profile.assert_called_once_with(app, channel, platform)
            vault.assert_called_once_with(channel, target["bundle_id"], workflow_role="release")
            if mode == "verify":
                ios.assert_not_called()
                apple.assert_not_called()
            elif platform == "ios":
                ios.assert_called_once()
                self.assertEqual(ios.call_args.args[:4], (target, f"native-store-{channel}", True, None))
                apple.assert_not_called()
            else:
                apple.assert_called_once()
                self.assertEqual(apple.call_args.args[:5], (platform, target, f"native-store-{channel}", True, None))
                ios.assert_not_called()


if __name__ == "__main__":
    unittest.main()

