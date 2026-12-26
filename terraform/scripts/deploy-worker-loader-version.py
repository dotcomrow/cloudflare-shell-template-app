#!/usr/bin/env python3
import json
import mimetypes
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from uuid import uuid4


API_BASE = "https://api.cloudflare.com/client/v4"


def env_required(name):
    value = os.environ.get(name, "").strip()
    if not value:
        raise SystemExit(f"{name} is required.")
    return value


def env_default(name, default):
    return os.environ.get(name, default).strip() or default


ACCOUNT_ID = env_required("CLOUDFLARE_ACCOUNT_ID")
API_TOKEN = env_required("CLOUDFLARE_API_TOKEN")
SCRIPT_NAME = env_required("WORKER_SCRIPT_NAME")
BASE_VERSION_ID = env_required("WORKER_VERSION_ID")
ENTRY_FILE = env_required("WORKER_ENTRY_FILE")
LOADER_BINDING = env_default("WORKER_LOADER_BINDING", "TEMPLATE_FUNCTION_LOADER")
MAIN_MODULE = env_default("WORKER_MAIN_MODULE", "worker.js")
TIMEOUT_SECONDS = int(env_default("WORKER_LOADER_DEPLOY_TIMEOUT_SECONDS", "60"))
MAX_ATTEMPTS = int(env_default("WORKER_LOADER_DEPLOY_MAX_ATTEMPTS", "3"))


def api_headers(has_body=False):
    headers = {
        "Accept": "application/json",
        "Authorization": f"Bearer {API_TOKEN}",
    }
    if has_body:
        headers["Content-Type"] = "application/json"
    return headers


def api_url(path, query=None):
    account = urllib.parse.quote(ACCOUNT_ID, safe="")
    script = urllib.parse.quote(SCRIPT_NAME, safe="")
    url = f"{API_BASE}/accounts/{account}/workers/scripts/{script}{path}"
    if query:
        url = f"{url}?{urllib.parse.urlencode(query)}"
    return url


def decode_response(raw):
    if not raw:
        return {"success": True}
    try:
        return json.loads(raw.decode("utf-8", errors="replace"))
    except json.JSONDecodeError:
        return {"success": False, "errors": [{"message": raw.decode("utf-8", errors="replace")}]}


def request_json(method, url, payload=None):
    body = None
    if payload is not None:
        body = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    req = urllib.request.Request(url, data=body, method=method, headers=api_headers(payload is not None))
    return send(req)


def send(req):
    for attempt in range(1, MAX_ATTEMPTS + 1):
        try:
            with urllib.request.urlopen(req, timeout=TIMEOUT_SECONDS) as resp:
                return resp.status, decode_response(resp.read())
        except urllib.error.HTTPError as err:
            body = decode_response(err.read())
            if err.code in {429, 500, 502, 503, 504} and attempt < MAX_ATTEMPTS:
                time.sleep(min(2 ** attempt, 10))
                continue
            return err.code, body
        except urllib.error.URLError as err:
            if attempt < MAX_ATTEMPTS:
                time.sleep(min(2 ** attempt, 10))
                continue
            raise SystemExit(f"Cloudflare API request failed before response: {err.reason}")


def api_error(body):
    errors = body.get("errors") or []
    messages = body.get("messages") or []
    parts = []
    for item in errors + messages:
        if isinstance(item, dict):
            code = item.get("code")
            message = item.get("message")
            if code and message:
                parts.append(f"{code}: {message}")
            elif message:
                parts.append(str(message))
        elif item:
            parts.append(str(item))
    return "; ".join(parts) if parts else json.dumps(body, sort_keys=True)


def fail(action, status, body):
    raise SystemExit(f"Failed to {action} for Worker '{SCRIPT_NAME}' (HTTP {status}): {api_error(body)}")


def result_from_response(action, status, body):
    if 200 <= status < 300 and body.get("success", True):
        return body.get("result", body)
    fail(action, status, body)


def get_version(version_id):
    version = urllib.parse.quote(version_id, safe="")
    status, body = request_json("GET", api_url(f"/versions/{version}"))
    return result_from_response(f"read version {version_id}", status, body)


def get_script_settings():
    status, body = request_json("GET", api_url("/script-settings"))
    if status == 404:
        return {}
    return result_from_response("read script settings", status, body)


def deployed_version_ids():
    status, body = request_json("GET", api_url("/deployments"))
    result = result_from_response("read deployments", status, body)
    deployments = result if isinstance(result, list) else result.get("items", [])
    if not deployments:
        return []

    latest = deployments[0]
    versions = latest.get("versions") or []
    ids = []
    for version in versions:
        version_id = version.get("version_id") or version.get("id")
        percentage = version.get("percentage")
        if version_id and (percentage is None or float(percentage) > 0):
            ids.append(version_id)
    return ids


def has_loader_binding(version):
    bindings = ((version.get("resources") or {}).get("bindings")) or []
    return any(binding.get("name") == LOADER_BINDING and binding.get("type") == "worker_loader" for binding in bindings)


def has_assets_binding(version):
    bindings = ((version.get("resources") or {}).get("bindings")) or []
    return any(binding.get("name") == "ASSETS" and binding.get("type") == "assets" for binding in bindings)


def inherit_bindings(version):
    resources = version.get("resources") or {}
    bindings = resources.get("bindings") or []
    inherited = []
    seen = set()

    for binding in bindings:
        name = binding.get("name")
        binding_type = binding.get("type")
        if not name or name == LOADER_BINDING or binding_type in {"secret_text", "secret_key"}:
            continue
        inherited.append({"name": name, "type": "inherit"})
        seen.add(name)

    if LOADER_BINDING not in seen:
        inherited.append({"name": LOADER_BINDING, "type": "worker_loader"})

    return inherited


def metadata_for_version(version, settings):
    resources = version.get("resources") or {}
    runtime = resources.get("script_runtime") or {}
    script = resources.get("script") or {}

    metadata = {
        "main_module": MAIN_MODULE,
        "bindings": inherit_bindings(version),
        "keep_bindings": ["secret_text", "secret_key"],
        "keep_assets": True,
        "annotations": {
            "workers/message": f"Add {LOADER_BINDING} Worker Loader binding",
            "workers/tag": f"template-loader-{BASE_VERSION_ID[:24]}",
        },
    }

    if runtime.get("compatibility_date"):
        metadata["compatibility_date"] = runtime["compatibility_date"]
    if runtime.get("compatibility_flags"):
        metadata["compatibility_flags"] = runtime["compatibility_flags"]
    if runtime.get("limits"):
        metadata["limits"] = runtime["limits"]
    if script.get("placement_mode") == "smart":
        metadata["placement"] = {"mode": "smart"}
    if version.get("cache_options"):
        metadata["cache_options"] = version["cache_options"]
    # The loader creates the version that receives traffic. Use the same
    # entrypoint policies as Terraform's base version, including the uncached
    # gateway, even when the read API omits these fields.
    for env_name, field in (
        ("WORKER_CACHE_OPTIONS", "cache_options"),
        ("WORKER_EXPORTS", "exports"),
    ):
        declared = json.loads(env_default(env_name, "null"))
        if declared is not None:
            metadata[field] = declared
    if settings.get("logpush") is not None:
        metadata["logpush"] = settings["logpush"]
    if settings.get("tail_consumers"):
        metadata["tail_consumers"] = settings["tail_consumers"]
    if settings.get("observability"):
        metadata["observability"] = settings["observability"]

    return metadata


def multipart_body(parts):
    boundary = f"----suncoast-worker-loader-{uuid4().hex}"
    chunks = []
    for part in parts:
        chunks.append(f"--{boundary}\r\n".encode("utf-8"))
        chunks.append(f'Content-Disposition: form-data; name="{part["name"]}"'.encode("utf-8"))
        if part.get("filename"):
            chunks.append(f'; filename="{part["filename"]}"'.encode("utf-8"))
        chunks.append(b"\r\n")
        if part.get("content_type"):
            chunks.append(f'Content-Type: {part["content_type"]}\r\n'.encode("utf-8"))
        chunks.append(b"\r\n")
        chunks.append(part["content"])
        chunks.append(b"\r\n")
    chunks.append(f"--{boundary}--\r\n".encode("utf-8"))
    return boundary, b"".join(chunks)


def upload_loader_version(metadata):
    if not os.path.isfile(ENTRY_FILE):
        raise SystemExit(f"Worker entry file not found: {ENTRY_FILE}")

    with open(ENTRY_FILE, "rb") as handle:
        worker_content = handle.read()

    if MAIN_MODULE.endswith((".js", ".mjs")):
        content_type = "application/javascript+module"
    else:
        content_type = mimetypes.guess_type(MAIN_MODULE)[0] or "application/octet-stream"
    boundary, body = multipart_body([
        {
            "name": "metadata",
            "content_type": "application/json",
            "content": json.dumps(metadata, separators=(",", ":")).encode("utf-8"),
        },
        {
            "name": MAIN_MODULE,
            "filename": MAIN_MODULE,
            "content_type": content_type,
            "content": worker_content,
        },
    ])

    url = api_url("/versions", {
        "include_subdomain_availability": "true",
        "excludeScript": "true",
    })
    headers = api_headers(False)
    headers["Content-Type"] = f"multipart/form-data; boundary={boundary}"
    req = urllib.request.Request(url, data=body, method="POST", headers=headers)
    status, response = send(req)
    result = result_from_response("upload Worker Loader version", status, response)
    version_id = result.get("id")
    if not version_id:
        raise SystemExit(f"Cloudflare did not return a version id: {json.dumps(response, sort_keys=True)}")
    return version_id


def deploy_version(version_id):
    status, body = request_json("POST", api_url("/deployments"), {
        "strategy": "percentage",
        "versions": [
            {
                "percentage": 100,
                "version_id": version_id,
            }
        ],
    })
    result_from_response(f"deploy Worker Loader version {version_id}", status, body)


def main():
    base_version = get_version(BASE_VERSION_ID)
    deployed_ids = deployed_version_ids()

    if not has_assets_binding(base_version):
        raise SystemExit(
            f"Worker version {BASE_VERSION_ID} is missing the required ASSETS binding; "
            "refusing to create a derived Worker Loader version without static asset access."
        )

    if deployed_ids:
        current_version = get_version(deployed_ids[0])
        if deployed_ids[0] != BASE_VERSION_ID and has_loader_binding(current_version):
            print(f"Worker '{SCRIPT_NAME}' already has deployed Worker Loader binding '{LOADER_BINDING}' on version {deployed_ids[0]}.")
            return

    if has_loader_binding(base_version):
        print(f"Worker version {BASE_VERSION_ID} already includes Worker Loader binding '{LOADER_BINDING}'.")
        return

    settings = get_script_settings()
    metadata = metadata_for_version(base_version, settings)
    new_version_id = upload_loader_version(metadata)
    deploy_version(new_version_id)
    print(f"Deployed Worker Loader binding '{LOADER_BINDING}' for Worker '{SCRIPT_NAME}' as version {new_version_id}.")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(130)
