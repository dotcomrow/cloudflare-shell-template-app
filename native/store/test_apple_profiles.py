import unittest
from base64 import b64encode
from unittest.mock import patch

from apple_profiles import API, AppleApiError, resolve_profile

BUNDLE = "systems.suncoast.internal.preview"
CERTIFICATE = b"environment-distribution-certificate"
BUNDLE_RECORD = {"type": "bundleIds", "id": "BUNDLE1", "attributes": {"identifier": BUNDLE}}
CERT_RECORD = {
    "type": "certificates",
    "id": "CERT1",
    "attributes": {"certificateContent": b64encode(CERTIFICATE).decode()},
}


def apple_profile(content, state="ACTIVE"):
    return {"attributes": {
        "profileState": state,
        "profileType": "IOS_APP_STORE",
        "profileContent": b64encode(content).decode(),
    }}


class AppleProfilesTests(unittest.TestCase):
    def test_reuses_valid_profile_and_ignores_invalid_ones(self):
        with patch("apple_profiles.api_list", side_effect=[
            [BUNDLE_RECORD], [apple_profile(b"expired", "INVALID"), apple_profile(b"wrong"), apple_profile(b"valid")]
        ]), patch("apple_profiles.api_request") as request:
            self.assertEqual(resolve_profile("token", BUNDLE, CERTIFICATE, lambda data: data == b"valid"), b"valid")
        request.assert_not_called()

    def test_creates_with_the_exact_bundle_and_distribution_certificate(self):
        with patch("apple_profiles.api_list", side_effect=[[BUNDLE_RECORD], [], [CERT_RECORD]]), patch(
            "apple_profiles.api_request", return_value={"data": apple_profile(b"valid")}
        ) as request:
            self.assertEqual(resolve_profile("token", BUNDLE, CERTIFICATE, lambda data: data == b"valid"), b"valid")
        token, url, body = request.call_args.args
        self.assertEqual(token, "token")
        self.assertEqual(url, f"{API}/v1/profiles")
        relationships = body["data"]["relationships"]
        self.assertEqual(relationships["bundleId"]["data"], {"type": "bundleIds", "id": "BUNDLE1"})
        self.assertEqual(relationships["certificates"]["data"], [{"type": "certificates", "id": "CERT1"}])

    def test_never_creates_a_profile_for_another_certificate(self):
        with patch("apple_profiles.api_list", side_effect=[[BUNDLE_RECORD], [], [CERT_RECORD]]), patch(
            "apple_profiles.api_request"
        ) as request:
            with self.assertRaisesRegex(ValueError, "certificate is unavailable"):
                resolve_profile("token", BUNDLE, b"other", lambda _: False)
        request.assert_not_called()

    def test_rechecks_apple_after_concurrent_creation(self):
        with patch("apple_profiles.api_list", side_effect=[
            [BUNDLE_RECORD], [], [CERT_RECORD], [apple_profile(b"valid")]
        ]), patch("apple_profiles.api_request", side_effect=AppleApiError(409)):
            self.assertEqual(resolve_profile("token", BUNDLE, CERTIFICATE, lambda data: data == b"valid"), b"valid")
