"""Apply approved app metadata to Apple builds and store versions."""

import plistlib
import re
import time
from pathlib import Path

from apple_profiles import API, AppleApiError, AppleConnectionError, api_list, api_request, resource_id


RETRYABLE_APPLE_STATUSES = {408, 429, 500, 502, 503, 504}


def configure_export_compliance(project_root, config):
    if config is None:
        return {}
    if not isinstance(config, dict) or type(config.get("uses_non_exempt_encryption")) is not bool:
        raise ValueError("Configure the reviewed Boolean uses_non_exempt_encryption for this Apple app")
    filename = config.get("info_plist")
    if not isinstance(filename, str) or Path(filename).is_absolute():
        raise ValueError("Configure the Apple app's Info.plist path")
    project_root = project_root.resolve()
    source = (project_root / filename).resolve()
    if not source.is_relative_to(project_root) or source.name != "Info.plist":
        raise ValueError("The export compliance plist must be the selected app's Info.plist")
    non_exempt = config["uses_non_exempt_encryption"]
    code = config.get("code")
    if non_exempt and (not isinstance(code, str) or not re.fullmatch(r"[A-Za-z0-9._-]{1,160}", code)):
        raise ValueError("Provide the export compliance code approved by Apple for this app")
    if not non_exempt and code is not None:
        raise ValueError("An Apple export compliance code requires non-exempt encryption")
    expected = {"ITSAppUsesNonExemptEncryption": non_exempt}
    info = plistlib.loads(source.read_bytes())
    info.pop("ITSEncryptionExportComplianceCode", None)
    if non_exempt:
        expected["ITSEncryptionExportComplianceCode"] = code
    info.update(expected)
    source.write_bytes(plistlib.dumps(info, sort_keys=False))
    return expected


def find_apple_app(token, bundle_id):
    matches = [
        entry for entry in api_list(token, "/v1/apps", {"filter[bundleId]": bundle_id})
        if entry.get("attributes", {}).get("bundleId") == bundle_id
    ]
    if len(matches) != 1:
        raise ValueError(f"App Store Connect must have one app record for the exact bundle ID {bundle_id}.")
    resource_id(matches[0], "apps")
    return matches[0]


def _localization(token, path, locale):
    matches = [entry for entry in api_list(token, path) if entry.get("attributes", {}).get("locale") == locale]
    if len(matches) > 1:
        raise ValueError("App Store Connect returned duplicate release note localizations.")
    return matches[0] if matches else None


def _save_localization(token, path, record_type, locale, notes, parent, parent_type, parent_id, *, verify=False):
    if len(notes) > 4000:
        notes = notes[:3999].rstrip() + "…"
    match = _localization(token, path, locale)
    if match is not None:
        identifier = resource_id(match, record_type)
        if match.get("attributes", {}).get("whatsNew") == notes:
            return True
        api_request(token, f"{API}/v1/{record_type}/{identifier}", {"data": {
            "id": identifier, "type": record_type, "attributes": {"whatsNew": notes},
        }}, method="PATCH")
    else:
        api_request(token, f"{API}/v1/{record_type}", {"data": {
            "type": record_type,
            "attributes": {"locale": locale, "whatsNew": notes},
            "relationships": {parent: {"data": {"id": parent_id, "type": parent_type}}},
        }})
    if verify:
        match = _localization(token, path, locale)
        return match is not None and match.get("attributes", {}).get("whatsNew") == notes
    return True


def save_testflight_notes(make_token, bundle_id, version, build, notes, timeout_seconds=900, *, app=None):
    deadline = time.monotonic() + timeout_seconds
    token = make_token()
    renew_at = time.monotonic() + 240
    filters = None
    identifier = None
    while True:
        if time.monotonic() >= renew_at:
            token = make_token()
            renew_at = time.monotonic() + 240
        try:
            if filters is None:
                app = find_apple_app(token, bundle_id) if app is None else app
                if app.get("attributes", {}).get("bundleId") != bundle_id:
                    raise ValueError("The verified App Store Connect record differs from the selected bundle.")
                locale = app["attributes"].get("primaryLocale") or "en-US"
                filters = {
                    "filter[app]": resource_id(app, "apps"),
                    "filter[version]": build,
                    "filter[preReleaseVersion.version]": version,
                    "filter[preReleaseVersion.platform]": "IOS",
                }
            if identifier is None:
                entries = list(api_list(token, "/v1/builds", filters))
                if len(entries) > 1:
                    raise ValueError("App Store Connect returned multiple builds for the requested iOS version.")
                if entries:
                    state = entries[0].get("attributes", {}).get("processingState")
                    if state in {"FAILED", "INVALID"}:
                        raise ValueError("Apple rejected the uploaded build during processing.")
                    if state == "VALID":
                        identifier = resource_id(entries[0], "builds")
            if identifier is None:
                issue = "Apple is still processing the uploaded build."
            elif _save_localization(
                token, f"/v1/builds/{identifier}/betaBuildLocalizations", "betaBuildLocalizations",
                locale, notes, "build", "builds", identifier, verify=True,
            ):
                return
            else:
                issue = "Apple did not return the saved TestFlight notes."
        except AppleConnectionError as error:
            issue = str(error)
        except AppleApiError as error:
            if error.status not in RETRYABLE_APPLE_STATUSES and not (
                identifier is not None and error.status in {404, 409}
            ):
                raise
            # Re-list the localization before retrying a write that may have completed.
            issue = str(error)
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise ValueError(f"Timed out waiting for TestFlight notes. {issue}")
        time.sleep(min(15, remaining))


def save_app_store_notes(token, bundle_id, platform, version, notes):
    app = find_apple_app(token, bundle_id)
    app_id = resource_id(app, "apps")
    locale = app["attributes"].get("primaryLocale") or "en-US"
    versions = list(api_list(token, f"/v1/apps/{app_id}/appStoreVersions", {
        "filter[versionString]": version, "filter[platform]": {"ios": "IOS", "macos": "MAC_OS"}[platform],
    }))
    if len(versions) != 1 or versions[0].get("attributes", {}).get("appStoreState") != "PREPARE_FOR_SUBMISSION":
        raise ValueError("Create the matching editable App Store version to publish its release notes.")
    identifier = resource_id(versions[0], "appStoreVersions")
    _save_localization(token, f"/v1/appStoreVersions/{identifier}/appStoreVersionLocalizations",
                       "appStoreVersionLocalizations", locale, notes, "appStoreVersion", "appStoreVersions", identifier)
