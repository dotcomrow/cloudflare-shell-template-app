#!/usr/bin/env python3
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path
from typing import Dict, List, Optional, Tuple


def env_required(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise SystemExit(f"{name} is required.")
    return value


def authorization_header(token: str, scheme: str) -> str:
    lowered = token.lower()
    if lowered.startswith("basic ") or lowered.startswith("bearer "):
        return token
    normalized_scheme = scheme.strip() or "Basic"
    if normalized_scheme.lower() == "basic":
        normalized_scheme = "Basic"
    elif normalized_scheme.lower() == "bearer":
        normalized_scheme = "Bearer"
    return f"{normalized_scheme} {token}"


def request(method: str, url: str, headers: Dict[str, str], body: Optional[bytes] = None) -> Tuple[int, Dict[str, str], str]:
    req = urllib.request.Request(url, data=body, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            return resp.status, {k.lower(): v for k, v in resp.headers.items()}, resp.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as err:
        return err.code, {k.lower(): v for k, v in err.headers.items()}, err.read().decode("utf-8", errors="replace")
    except urllib.error.URLError as err:
        raise SystemExit(f"OpenObserve source-map request failed before response for {method} {url}: {err.reason}")


def fail(message: str, status: int, response_headers: Dict[str, str], response_body: str) -> None:
    details = []
    for header in ("x-request-id", "cf-ray", "server"):
        value = response_headers.get(header, "")
        if value:
            details.append(f"{header}={value}")
    suffix = f" ({', '.join(details)})" if details else ""
    trimmed = response_body.strip()
    if len(trimmed) > 2000:
        trimmed = f"{trimmed[:2000]}...<truncated>"
    raise SystemExit(f"{message} (HTTP {status}){suffix}. Response body: {trimmed}")


def multipart_body(fields: Dict[str, str], file_field: str, file_path: Path) -> Tuple[bytes, str]:
    boundary = f"----suncoast-openobserve-sourcemaps-{uuid.uuid4().hex}"
    chunks: List[bytes] = []
    for key, value in fields.items():
        chunks.extend(
            [
                f"--{boundary}\r\n".encode("utf-8"),
                f'Content-Disposition: form-data; name="{key}"\r\n\r\n'.encode("utf-8"),
                value.encode("utf-8"),
                b"\r\n",
            ]
        )
    chunks.extend(
        [
            f"--{boundary}\r\n".encode("utf-8"),
            (
                f'Content-Disposition: form-data; name="{file_field}"; '
                f'filename="{file_path.name}"\r\n'
            ).encode("utf-8"),
            b"Content-Type: application/zip\r\n\r\n",
            file_path.read_bytes(),
            b"\r\n",
            f"--{boundary}--\r\n".encode("utf-8"),
        ]
    )
    return b"".join(chunks), boundary


base_url = env_required("OPENOBSERVE_SOURCEMAP_UPLOAD_URL").rstrip("/")
org = env_required("OPENOBSERVE_SOURCEMAP_ORG")
service = env_required("OPENOBSERVE_SOURCEMAP_SERVICE")
environment = env_required("OPENOBSERVE_SOURCEMAP_ENV")
version = env_required("OPENOBSERVE_SOURCEMAP_VERSION")
archive = Path(env_required("OPENOBSERVE_SOURCEMAP_ARCHIVE"))
auth_token = env_required("OPENOBSERVE_AUTH_TOKEN")
auth_scheme = os.environ.get("OPENOBSERVE_AUTH_SCHEME", "Basic").strip() or "Basic"

if not archive.exists() or not archive.is_file():
    raise SystemExit(f"OpenObserve source-map archive does not exist: {archive}")
if archive.stat().st_size <= 0:
    raise SystemExit(f"OpenObserve source-map archive is empty: {archive}")

encoded_org = urllib.parse.quote(org, safe="")
upload_url = f"{base_url}/api/{encoded_org}/sourcemaps"
auth = authorization_header(auth_token, auth_scheme)
body, boundary = multipart_body(
    {
        "service": service,
        "env": environment,
        "version": version,
    },
    "file",
    archive,
)
headers = {
    "Accept": "application/json",
    "Authorization": auth,
    "Content-Length": str(len(body)),
    "Content-Type": f"multipart/form-data; boundary={boundary}",
}

status, response_headers, response_body = request("POST", upload_url, headers, body)
if status not in (200, 201, 204):
    fail("Failed to upload OpenObserve source maps", status, response_headers, response_body)

query = urllib.parse.urlencode({"service": service, "env": environment, "version": version})
list_url = f"{upload_url}?{query}"
verify_status, verify_headers, verify_body = request(
    "GET",
    list_url,
    {
        "Accept": "application/json",
        "Authorization": auth,
    },
)
if verify_status != 200:
    fail("OpenObserve accepted source-map upload but verification list failed", verify_status, verify_headers, verify_body)

try:
    parsed = json.loads(verify_body)
except json.JSONDecodeError:
    parsed = None

if isinstance(parsed, list) and len(parsed) == 0:
    raise SystemExit(
        "OpenObserve source-map verification returned no records for "
        f"service={service} env={environment} version={version}."
    )

archive_size = archive.stat().st_size
worker_version_id = os.environ.get("OPENOBSERVE_WORKER_VERSION_ID", "").strip()
worker_suffix = f" worker_version_id={worker_version_id}" if worker_version_id else ""
print(
    "Uploaded OpenObserve source maps "
    f"service={service} env={environment} version={version} bytes={archive_size}{worker_suffix}"
)
