import contextlib
import io
import unittest
from unittest.mock import patch

import check_apple_vault as check


class VaultAccessTests(unittest.TestCase):
    channel = "preview"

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
                check.verify_vault_reads(self.channel)
            finally:
                identity.assert_called_once_with(f"vault-apple-internal-{self.channel}")
                self.assertTrue(requests.call_args.args[0].endswith("/revoke-self"))
                self.assertNotIn("fixture-private-signing-value", output.getvalue())
                self.assertNotIn("fixture-vault-token", output.getvalue())
                self.assertNotIn("fixture-github-jwt", output.getvalue())
        return output.getvalue(), requests.call_args_list

    def test_all_seven_reads_and_no_value_in_the_log(self):
        output, calls = self.check_access(self.response)
        self.assertIn("Verified all seven", output)
        reads = [call.args[0] for call in calls if "/secret/data/" in call.args[0]]
        self.assertEqual(reads, [f"{check.VAULT}/{path}" for path in self.paths])

    def test_production_reads_seven_production_paths_and_denies_preview(self):
        self.channel = "production"
        output, calls = self.check_access(self.response)
        self.assertIn("Internal production", output)
        self.assertIn("Preview and metadata access denied", output)
        reads = [call.args[0] for call in calls if "/secret/data/" in call.args[0]]
        self.assertEqual(reads, [f"{check.VAULT}/{path}" for path in self.paths])
        self.assertTrue(all("internal-production-apple-" in path for path in reads))

    def test_missing_secret_reports_only_the_path_and_status(self):
        def response(url, headers=None, data=None):
            if url.endswith("/internal-preview-apple-distribution-p12"):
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

        with self.assertRaisesRegex(check.VerificationError, "outside the requested Internal signing channel"):
            self.check_access(response)


if __name__ == "__main__":
    unittest.main()
