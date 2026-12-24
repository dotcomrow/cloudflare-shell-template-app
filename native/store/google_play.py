"""Google Play publisher for an already-signed Android App Bundle."""

import base64
import http.client
import json
import re
import subprocess
import time
from urllib.parse import quote, urlencode
from release_notes import play_release_notes

API = "/androidpublisher/v3/applications"


def encode(value):
    return base64.urlsafe_b64encode(value).rstrip(b"=").decode()


def request(host, method, path, headers, body=None):
    connection = http.client.HTTPSConnection(host, timeout=180)
    try:
        connection.request(method, path, body=body, headers=headers)
        response = connection.getresponse()
        if not 200 <= response.status < 300:
            raise ValueError(f"Google {method} failed with HTTP {response.status}")
        content = response.read()
        return json.loads(content) if content else {}
    finally:
        connection.close()


def service_account_token(credentials, directory):
    account = json.loads(credentials)
    if account.get("type") != "service_account":
        raise ValueError("Play publishing requires a service-account credential")
    key_file = directory / "play-service-account.pem"
    key_file.write_text(account["private_key"])
    now = int(time.time())
    jwt = ".".join((
        encode(b'{"alg":"RS256","typ":"JWT"}'),
        encode(json.dumps({
            "iss": account["client_email"],
            "aud": "https://oauth2.googleapis.com/token",
            "scope": "https://www.googleapis.com/auth/androidpublisher",
            "iat": now,
            "exp": now + 900,
        }).encode())
    ))
    signature = subprocess.run(["openssl", "dgst", "-sha256", "-sign", str(key_file)],
                               input=jwt.encode(), capture_output=True, check=True).stdout
    token = request("oauth2.googleapis.com", "POST", "/token", {
        "Content-Type": "application/x-www-form-urlencoded"
    }, urlencode({
        "grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer",
        "assertion": f"{jwt}.{encode(signature)}",
    }).encode()).get("access_token")
    if not token:
        raise ValueError("Google did not return a Play publishing token")
    return token


def publish_bundle(package, track, bundle, token, notes):
    host = "androidpublisher.googleapis.com"
    headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}
    app = f"{API}/{quote(package, safe='')}/edits"
    edit = request(host, "POST", app, headers, b"{}").get("id")
    if not isinstance(edit, str) or not re.fullmatch(r"[A-Za-z0-9_-]+", edit):
        raise ValueError("Google Play returned an invalid edit ID")
    edit_path = f"{app}/{edit}"
    track_path = f"{edit_path}/tracks/{quote(track, safe='')}"
    try:
        releases = request(host, "GET", track_path, headers).get("releases", [])
        if any(release.get("status") in ("draft", "inProgress", "halted") for release in releases):
            raise ValueError(f"Play track {track} already has a draft or staged release")

        with bundle.open("rb") as stream:
            uploaded = request(host, "POST", f"/upload{edit_path}/bundles?uploadType=media", {
                **headers,
                "Content-Type": "application/octet-stream",
                "Content-Length": str(bundle.stat().st_size),
            }, stream)
        version = uploaded.get("versionCode")
        if type(version) is not int or version < 1:
            raise ValueError("Google Play returned an invalid version code")
        update = {"track": track, "releases": [{
            "status": "completed", "versionCodes": [str(version)], "releaseNotes": play_release_notes(notes),
        }]}
        request(host, "PUT", track_path, headers, json.dumps(update).encode())
        request(host, "POST", f"{edit_path}:commit", headers, b"{}")
        return version
    except (OSError, ValueError, KeyError, http.client.HTTPException):
        try:
            request(host, "DELETE", edit_path, headers)
        except (OSError, ValueError, http.client.HTTPException):
            # Best-effort cleanup: ignore delete failures and re-raise the original publish error.
            pass
        raise
