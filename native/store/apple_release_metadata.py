"""Apply approved app metadata to Apple builds and store versions."""

import plistlib
import re
import time
from pathlib import Path

from apple_profiles import API, AppleApiError, api_list, api_request, resource_id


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


def _app(token, bundle_id):
    entries = list(api_list(token, "/v1/apps", {"filter[bundleId]": bundle_id}))
    if len(entries) != 1 or entries[0].get("attributes", {}).get("bundleId") != bundle_id:
        raise ValueError("App Store Connect did not return the exact app record.")
    return entries[0]


def _save_localization(token, path, record_type, locale, notes, parent, parent_type, parent_id):
    if len(notes) > 4000:
        notes = notes[:3999].rstrip() + "…"
    entries = list(api_list(token, path))
    matches = [entry for entry in entries if entry.get("attributes", {}).get("locale") == locale]
    if len(matches) > 1:
        raise ValueError("App Store Connect returned duplicate release note localizations.")
    if matches:
        if matches[0].get("attributes", {}).get("whatsNew") == notes:
            return
        identifier = resource_id(matches[0], record_type)
        api_request(token, f"{API}/v1/{record_type}/{identifier}", {"data": {
            "id": identifier, "type": record_type, "attributes": {"whatsNew": notes},
        }}, method="PATCH")
    else:
        api_request(token, f"{API}/v1/{record_type}", {"data": {
            "type": record_type,
            "attributes": {"locale": locale, "whatsNew": notes},
            "relationships": {parent: {"data": {"id": parent_id, "type": parent_type}}},
        }})


def save_testflight_notes(make_token, bundle_id, version, build, notes, timeout_seconds=480):
    token = make_token()
    app = _app(token, bundle_id)
    app_id = resource_id(app, "apps")
    locale = app["attributes"].get("primaryLocale") or "en-US"
    deadline = time.monotonic() + timeout_seconds
    renew_at = time.monotonic() + 240
    filters = {"filter[app]": app_id, "filter[version]": build,
               "filter[preReleaseVersion.version]": version, "filter[preReleaseVersion.platform]": "IOS"}
    while True:
        if time.monotonic() >= renew_at:
            token = make_token()
            renew_at = time.monotonic() + 240
        entries = list(api_list(token, "/v1/builds", filters))
        if len(entries) > 1:
            raise ValueError("App Store Connect returned multiple builds for the requested iOS version.")
        if entries:
            identifier = resource_id(entries[0], "builds")
            state = entries[0].get("attributes", {}).get("processingState")
            if state == "VALID":
                _save_localization(token, f"/v1/builds/{identifier}/betaBuildLocalizations",
                                   "betaBuildLocalizations", locale, notes, "build", "builds", identifier)
                return
            if state in {"FAILED", "INVALID"}:
                raise ValueError("Apple rejected the uploaded build during processing.")
        if time.monotonic() >= deadline:
            raise ValueError("Apple is still processing the uploaded build.")
        time.sleep(15)


def save_app_store_notes(token, bundle_id, platform, version, notes):
    app = _app(token, bundle_id)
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
