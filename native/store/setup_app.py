"""Generate store setup settings from a managed app's reviewed profile."""

import argparse
import json
import os
import re
import subprocess
import tempfile
from pathlib import Path

from apple_profiles import api_list, ensure_apple_bundle
from release import APPLE_HOST, APPLE_KEY_ID, PRODUCT_ID, ROOT, UUID, configured, load_profile
from release import require_reviewed_revision, run, vault_value
from store_capabilities import load_capabilities, requested_apple_capabilities

NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9 ._-]{0,39}")
SHA256 = re.compile(r"(?:[0-9A-Fa-f]{2}:){31}[0-9A-Fa-f]{2}")
CMS_CHANNEL = {"preview": "preview", "production": "prod"}


def apple_configuration(app, channel):
    target = load_profile(app, channel, "ios")
    bundle = configured(target["bundle_id"], PRODUCT_ID, "Apple bundle ID")
    name = configured(target["display_name"], NAME, "app name")
    host = configured(target["app_host"], APPLE_HOST, "app hostname")
    settings = {
        "name": name,
        "bundle_id": bundle,
        "sku": bundle,
        "primary_language": target.get("primary_language", "en-US"),
        "platform": "iOS",
        "sign_in_domain": host,
    }
    return settings


def android_configuration(app, channel):
    target = load_profile(app, channel, "android")
    package = configured(target["package_id"], PRODUCT_ID, "Android package ID")
    settings = {"package_id": package, "track": target["track"]}
    # Older wrapper-only Android profiles do not share the Flutter branding.
    if target.get("client") == "flutter":
        flutter = load_profile(app, channel, "flutter")
        settings["name"] = configured(flutter["display_name"], NAME, "app name")
        host = configured(flutter["app_host"], APPLE_HOST, "app hostname")
        settings["app_host"] = host
        fingerprints = target.get("play_signing_sha256_fingerprints", [])
        if fingerprints:
            if not isinstance(fingerprints, list):
                raise ValueError("Play app signing certificate fingerprints must be a list")
            settings["directus_content"] = {
                "content_key": "android-assetlinks:" + host,
                "release_channel": CMS_CHANNEL[channel],
                "refresh_target": CMS_CHANNEL[channel],
                "content_json": {"apps": [{
                    "package_name": package,
                    "sha256_cert_fingerprints": sorted({
                        configured(value, SHA256, "Play app signing SHA-256 fingerprint").upper()
                        for value in fingerprints
                    }),
                }]},
            }
    return settings


def prepare_apple(app, channel, read_secret):
    settings = apple_configuration(app, channel)
    prefix = f"native-store-{channel}"
    team = configured(read_secret(prefix, "apple-team-id").decode().strip(), APPLE_KEY_ID, "Apple team ID")
    key = configured(read_secret(prefix, "apple-connect-key-id").decode().strip(),
                     APPLE_KEY_ID, "App Store Connect Key ID")
    issuer = configured(read_secret(prefix, "apple-connect-issuer-id").decode().strip(),
                        UUID, "App Store Connect issuer ID")
    with tempfile.TemporaryDirectory(prefix="suncoast-store-setup-") as folder:
        private_key = Path(folder) / f"AuthKey_{key}.p8"
        private_key.write_bytes(read_secret(prefix, "apple-connect-private-key"))
        token = run(["swift", str(ROOT / "native/store/apple_api_token.swift"), str(private_key), key, issuer],
                    capture_output=True, text=True).stdout.strip()

    bundle = settings["bundle_id"]
    policy = load_capabilities(app, channel)
    if policy.get("associated_domains") is False:
        raise ValueError("Associated Domains is required by this Apple app's sign-in callback")
    capabilities = requested_apple_capabilities({"store_capabilities": {"associated_domains": True, **policy}})
    ensure_apple_bundle(token, bundle, settings["name"], capabilities=capabilities)
    settings["app_store_connect_record_exists"] = any(
        item.get("attributes", {}).get("bundleId") == bundle
        for item in api_list(token, "/v1/apps", {"filter[bundleId]": bundle})
    )
    settings["directus_content"] = {
        "content_key": "apple-app-site-association:" + settings["sign_in_domain"],
        "release_channel": CMS_CHANNEL[channel],
        "refresh_target": CMS_CHANNEL[channel],
        "content_json": {"apps": [f"{team}.{bundle}"]},
    }
    return settings


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("app")
    parser.add_argument("channel", choices=("preview", "production"))
    parser.add_argument("platform", choices=("ios", "android"))
    parser.add_argument("--register-apple", action="store_true")
    args = parser.parse_args()
    os.umask(0o077)
    if args.register_apple:
        if args.platform != "ios":
            parser.error("Apple bundle registration requires the ios platform")
        require_reviewed_revision()
        settings = prepare_apple(args.app, args.channel, vault_value)
    elif args.platform == "ios":
        settings = apple_configuration(args.app, args.channel)
    else:
        settings = android_configuration(args.app, args.channel)
    print(json.dumps(settings, indent=2))


if __name__ == "__main__":
    try:
        main()
    except (OSError, KeyError, ValueError, subprocess.SubprocessError) as error:
        raise SystemExit(f"Store setup failed: {type(error).__name__}"
                         if isinstance(error, subprocess.SubprocessError) else str(error)) from None
