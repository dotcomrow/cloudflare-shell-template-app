"""Resolve an Apple-hosted App Store profile for a pinned bundle and signing certificate."""

import json
import re
from base64 import b64decode
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

API = "https://api.appstoreconnect.apple.com"
PROFILE_TYPE = "IOS_APP_STORE"


class AppleApiError(ValueError):
    def __init__(self, status, operation=None, codes=()):
        self.status = status
        location = f" during {operation}" if operation else ""
        reason = f" ({', '.join(codes)})" if codes else ""
        super().__init__(f"App Store Connect API returned HTTP {status}{location}{reason}.")


class AppleConnectionError(ValueError):
    pass


def apple_error_operation(path, method):
    permitted = {
        "bundleIds", "bundleIdCapabilities", "app", "apps", "profiles", "certificates", "builds",
        "betaBuildLocalizations",
    }
    resource = next((part for part in reversed(path.split("/")) if part in permitted), "resource")
    return f"{method} {resource}"

def apple_error_codes(error):
    try:
        errors = json.loads(error.read(4096)).get("errors", [])
        return tuple(sorted({entry["code"] for entry in errors[:10] if isinstance(entry, dict)
                             and re.fullmatch(r"[A-Z0-9_.]{1,96}", str(entry.get("code", "")))}))
    except (AttributeError, TypeError, ValueError, OSError):
        return ()


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def api_request(token, url, data=None, *, method=None):
    parsed = urlsplit(url)
    if parsed.scheme != "https" or parsed.netloc != "api.appstoreconnect.apple.com" or not parsed.path.startswith("/v1/"):
        raise ValueError("Unexpected App Store Connect API URL")
    headers = {"Authorization": f"Bearer {token}", "Accept": "application/json"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    request = Request(url, headers=headers, data=json.dumps(data).encode() if data is not None else None,
                      method=method)
    try:
        with build_opener(NoRedirect()).open(request, timeout=20) as response:
            return json.load(response)
    except HTTPError as error:
        operation = apple_error_operation(parsed.path, request.get_method())
        raise AppleApiError(error.code, operation, apple_error_codes(error)) from None
    except (URLError, TimeoutError):
        operation = apple_error_operation(parsed.path, request.get_method())
        raise AppleConnectionError(f"Could not connect to the App Store Connect API during {operation}.") from None


def api_list(token, path, filters=None, *, limit=100):
    query = {**({"limit": limit} if limit is not None else {}), **(filters or {})}
    url = f"{API}{path}"
    if query:
        url += "?" + urlencode(query)
    while url:
        result = api_request(token, url)
        yield from result["data"]
        url = result.get("links", {}).get("next")


def resource_id(resource, resource_type):
    identifier = resource.get("id", "")
    if resource.get("type") != resource_type or not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", identifier):
        raise ValueError("Invalid App Store Connect provisioning resource")
    return identifier


def apple_bundle(token, bundle):
    bundles = [
        item for item in api_list(token, "/v1/bundleIds", {"filter[identifier]": bundle})
        if item.get("attributes", {}).get("identifier") == bundle
    ]
    if len(bundles) > 1:
        raise ValueError(f"Apple returned multiple records for the bundle {bundle}.")
    return bundles[0] if bundles else None


def ensure_apple_bundle(token, bundle, name, *, capabilities=("ASSOCIATED_DOMAINS",), create=True, platform="ios"):
    record = apple_bundle(token, bundle)
    if record is None:
        if not create:
            raise ValueError(f"Register the explicit Apple App ID {bundle} before signing.")
        try:
            record = api_request(token, f"{API}/v1/bundleIds", {
                "data": {"type": "bundleIds", "attributes": {
                    "identifier": bundle, "name": name, "platform": "UNIVERSAL",
                }},
            })["data"]
        except AppleApiError as error:
            if error.status != 409 or (record := apple_bundle(token, bundle)) is None:
                raise
    bundle_id = resource_id(record, "bundleIds")
    if record.get("attributes", {}).get("identifier") != bundle:
        raise ValueError("Apple returned a different bundle identifier")
    app_platform = "MAC_OS" if platform == "macos" else "IOS"
    if record.get("attributes", {}).get("platform") not in (app_platform, "UNIVERSAL"):
        raise ValueError(f"The configured bundle ID is unavailable for {platform}")

    def enabled_capabilities():
        # The live capability relationship rejects an explicit page size.
        path = f"/v1/bundleIds/{bundle_id}/bundleIdCapabilities"
        return {item.get("attributes", {}).get("capabilityType")
                for item in api_list(token, path, limit=None)}

    enabled = enabled_capabilities() if capabilities else set()
    for capability in capabilities:
        if capability in enabled:
            continue
        try:
            api_request(token, f"{API}/v1/bundleIdCapabilities", {
                "data": {
                    "type": "bundleIdCapabilities",
                    "attributes": {"capabilityType": capability},
                    "relationships": {"bundleId": {"data": {"type": "bundleIds", "id": bundle_id}}},
                },
            })
        except AppleApiError as error:
            if error.status != 409 or capability not in enabled_capabilities():
                raise
    return bundle_id


def app_for_bundle(token, bundle_id, bundle):
    try:
        result = api_request(token, f"{API}/v1/bundleIds/{bundle_id}/app")
    except AppleApiError as error:
        if error.status == 404:
            return False
        raise
    record = result.get("data")
    if record is None:
        return False
    if record.get("type") != "apps" or record.get("attributes", {}).get("bundleId") != bundle:
        raise ValueError("Apple returned an unexpected App Store Connect record")
    return True


def resolve_profile(token, bundle, certificate, validate_profile):
    record = apple_bundle(token, bundle)
    if record is None:
        raise ValueError(f"Register the explicit Apple App ID {bundle} before signing.")
    bundle_id = resource_id(record, "bundleIds")

    def existing_profile():
        fields = {"fields[profiles]": "profileType,profileState,profileContent"}
        for item in api_list(token, f"/v1/bundleIds/{bundle_id}/profiles", fields):
            attrs = item.get("attributes", {})
            if attrs.get("profileType") != PROFILE_TYPE or attrs.get("profileState") != "ACTIVE":
                continue
            profile = b64decode(attrs.get("profileContent", ""), validate=True)
            if profile and validate_profile(profile):
                return profile
        return None

    existing = existing_profile()
    if existing is not None:
        return existing

    distribution_filters = {
        "filter[certificateType]": "DISTRIBUTION,IOS_DISTRIBUTION",
        "fields[certificates]": "certificateContent",
    }
    certificates = [
        item for item in api_list(token, "/v1/certificates", distribution_filters)
        if b64decode(item.get("attributes", {}).get("certificateContent", ""), validate=True) == certificate
    ]
    if len(certificates) != 1:
        raise ValueError("The shared Apple Distribution certificate is unavailable to this App Store Connect team.")
    certificate_id = resource_id(certificates[0], "certificates")

    try:
        created = api_request(token, f"{API}/v1/profiles", {
            "data": {
                "type": "profiles",
                "attributes": {"name": f"Suncoast {bundle} {certificate_id}", "profileType": PROFILE_TYPE},
                "relationships": {
                    "bundleId": {"data": {"type": "bundleIds", "id": bundle_id}},
                    "certificates": {"data": [{"type": "certificates", "id": certificate_id}]},
                },
            }
        })
    except AppleApiError as error:
        if error.status == 409:
            existing = existing_profile()
            if existing is not None:
                return existing
        raise

    profile = b64decode(created["data"]["attributes"]["profileContent"], validate=True)
    if not validate_profile(profile):
        raise ValueError("Apple returned a profile that does not match the app and shared certificate.")
    return profile
