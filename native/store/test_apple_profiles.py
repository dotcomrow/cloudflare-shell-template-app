import unittest
from base64 import b64encode
from unittest.mock import call, patch

from apple_profiles import API, AppleApiError, ensure_apple_bundle, resolve_profile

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
    def test_capability_lookup_uses_apple_pagination_without_setting_a_page_size(self):
        record = BUNDLE_RECORD | {"attributes": {"identifier": BUNDLE, "platform": "IOS"}}
        capabilities_url = f"{API}/v1/bundleIds/BUNDLE1/bundleIdCapabilities"
        next_page = f"{capabilities_url}?cursor=fixture"
        with patch("apple_profiles.api_request", side_effect=[
            {"data": [record]},
            {"data": [{"attributes": {"capabilityType": "ASSOCIATED_DOMAINS"}}],
             "links": {"next": next_page}},
            {"data": [{"attributes": {"capabilityType": "PUSH_NOTIFICATIONS"}}]},
        ]) as request:
            self.assertEqual(ensure_apple_bundle(
                "token", BUNDLE, "Internal Preview", capabilities=("ASSOCIATED_DOMAINS", "PUSH_NOTIFICATIONS"),
            ), "BUNDLE1")
        self.assertEqual(request.call_args_list, [
            call("token", f"{API}/v1/bundleIds?limit=100&filter%5Bidentifier%5D={BUNDLE}"),
            call("token", capabilities_url),
            call("token", next_page),
        ])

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

    def test_setup_creates_only_the_configured_bundle_and_association(self):
        created = BUNDLE_RECORD | {"attributes": {"identifier": BUNDLE, "platform": "UNIVERSAL"}}
        with (
            patch("apple_profiles.api_list", side_effect=[[], []]),
            patch("apple_profiles.api_request", side_effect=[{"data": created}, {}]) as request,
        ):
            self.assertEqual(ensure_apple_bundle("token", BUNDLE, "Internal Preview"), "BUNDLE1")
        create, enable = request.call_args_list
        self.assertEqual(create.args[1], f"{API}/v1/bundleIds")
        self.assertEqual(create.args[2]["data"]["attributes"]["identifier"], BUNDLE)
        self.assertEqual(enable.args[2]["data"]["relationships"]["bundleId"]["data"]["id"], "BUNDLE1")
        self.assertEqual(enable.args[2]["data"]["attributes"]["capabilityType"], "ASSOCIATED_DOMAINS")

    def test_setup_is_read_only_when_the_exact_bundle_is_already_configured(self):
        record = BUNDLE_RECORD | {"attributes": {"identifier": BUNDLE, "platform": "IOS"}}
        associated = {"attributes": {"capabilityType": "ASSOCIATED_DOMAINS"}}
        with (
            patch("apple_profiles.api_list", side_effect=[[record], [associated]]),
            patch("apple_profiles.api_request") as request,
        ):
            self.assertEqual(ensure_apple_bundle("token", BUNDLE, "Internal Preview"), "BUNDLE1")
        request.assert_not_called()
