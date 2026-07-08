#!/usr/bin/env python3
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request


API_BASE = "https://api.cloudflare.com/client/v4"


def env_required(name):
    value = os.environ.get(name, "").strip()
    if not value:
        raise SystemExit(f"{name} is required.")
    return value


ACCOUNT_ID = env_required("CLOUDFLARE_ACCOUNT_ID")
API_TOKEN = env_required("CLOUDFLARE_API_TOKEN")
BUCKET_NAME = env_required("R2_BUCKET_NAME")
TIMEOUT_SECONDS = int(os.environ.get("R2_EMPTY_BUCKET_TIMEOUT_SECONDS", "30").strip())
MAX_PASSES = int(os.environ.get("R2_EMPTY_BUCKET_MAX_PASSES", "10000").strip())
CREATE_WAIT_SECONDS = float(os.environ.get("R2_CREATE_WAIT_SECONDS", "5").strip())
JURISDICTION = os.environ.get("R2_JURISDICTION", "").strip()


def headers(has_body=False):
    values = {
        "Accept": "application/json",
        "Authorization": f"Bearer {API_TOKEN}",
    }
    if has_body:
        values["Content-Type"] = "application/json"
    if JURISDICTION and JURISDICTION != "default":
        values["cf-r2-jurisdiction"] = JURISDICTION
    return values


def request_json(method, url, payload=None):
    body = None
    if payload is not None:
        body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=body, method=method, headers=headers(payload is not None))
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT_SECONDS) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            if not raw:
                return resp.status, {"success": True}
            return resp.status, json.loads(raw)
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8", errors="replace")
        try:
            body = json.loads(raw) if raw else {}
        except json.JSONDecodeError:
            body = {"success": False, "errors": [{"message": raw}]}
        return err.code, body
    except urllib.error.URLError as err:
        raise SystemExit(f"R2 bucket cleanup request failed before response: {err.reason}")


def api_error(body):
    errors = body.get("errors") or []
    messages = body.get("messages") or []
    parts = []
    for item in errors + messages:
        if isinstance(item, dict):
            message = item.get("message")
            code = item.get("code")
            if code and message:
                parts.append(f"{code}: {message}")
            elif message:
                parts.append(str(message))
        elif item:
            parts.append(str(item))
    return "; ".join(parts) if parts else json.dumps(body, sort_keys=True)


def fail(action, status, body):
    raise SystemExit(f"Failed to {action} for R2 bucket '{BUCKET_NAME}' (HTTP {status}): {api_error(body)}")


def bucket_url():
    account = urllib.parse.quote(ACCOUNT_ID, safe="")
    bucket = urllib.parse.quote(BUCKET_NAME, safe="")
    return f"{API_BASE}/accounts/{account}/r2/buckets/{bucket}"


def get_bucket():
    return request_json("GET", bucket_url())


def bucket_exists():
    status, body = get_bucket()
    if status == 200 and body.get("success", False):
        return True
    if status == 404:
        return False
    fail("lookup bucket", status, body)


def ensure_bucket():
    if bucket_exists():
        print(f"R2 bucket '{BUCKET_NAME}' already exists.")
        return

    account = urllib.parse.quote(ACCOUNT_ID, safe="")
    url = f"{API_BASE}/accounts/{account}/r2/buckets"
    status, body = request_json("POST", url, {"name": BUCKET_NAME})
    if 200 <= status < 300 and body.get("success", False):
        print(f"Created R2 bucket '{BUCKET_NAME}'.")
    elif bucket_exists():
        print(f"R2 bucket '{BUCKET_NAME}' exists after create retry.")
    else:
        fail("create bucket", status, body)

    if CREATE_WAIT_SECONDS > 0:
        time.sleep(CREATE_WAIT_SECONDS)


def list_keys():
    account = urllib.parse.quote(ACCOUNT_ID, safe="")
    bucket = urllib.parse.quote(BUCKET_NAME, safe="")
    query = urllib.parse.urlencode({"per_page": "1000"})
    url = f"{API_BASE}/accounts/{account}/r2/buckets/{bucket}/objects?{query}"
    status, body = request_json("GET", url)
    if status == 404:
        print(f"R2 bucket '{BUCKET_NAME}' does not exist; nothing to empty.")
        return None
    if status != 200 or not body.get("success", False):
        fail("list objects", status, body)
    result = body.get("result") or []
    return [item.get("key") for item in result if item.get("key") is not None]


def delete_key(key):
    account = urllib.parse.quote(ACCOUNT_ID, safe="")
    bucket = urllib.parse.quote(BUCKET_NAME, safe="")
    # Cloudflare requires slashes in object keys to remain literal.
    object_key = urllib.parse.quote(key, safe="/")
    url = f"{API_BASE}/accounts/{account}/r2/buckets/{bucket}/objects/{object_key}"
    status, body = request_json("DELETE", url)
    if status == 404:
        return
    if status < 200 or status >= 300 or not body.get("success", False):
        fail(f"delete object {key!r}", status, body)


def empty_bucket():
    deleted = 0
    print(f"Emptying R2 bucket '{BUCKET_NAME}' before Terraform deletes it.")

    for pass_number in range(1, MAX_PASSES + 1):
        keys = list_keys()
        if keys is None:
            return
        if not keys:
            print(f"R2 bucket '{BUCKET_NAME}' is empty. Deleted {deleted} object(s).")
            return

        for key in keys:
            delete_key(key)
            deleted += 1

        print(f"Deleted {deleted} object(s) from R2 bucket '{BUCKET_NAME}'.")

        if len(keys) < 1000:
            continue

        # Avoid hammering Cloudflare's REST API on very large cache buckets.
        time.sleep(0.2)

    raise SystemExit(
        f"Stopped emptying R2 bucket '{BUCKET_NAME}' after {MAX_PASSES} listing passes. "
        "Increase R2_EMPTY_BUCKET_MAX_PASSES if this cache bucket intentionally contains more objects."
    )


def destroy_bucket():
    empty_bucket()

    for attempt in range(1, 6):
        status, body = request_json("DELETE", bucket_url())
        if status == 404:
            print(f"R2 bucket '{BUCKET_NAME}' does not exist; nothing to delete.")
            return
        if 200 <= status < 300 and body.get("success", False):
            print(f"Deleted R2 bucket '{BUCKET_NAME}'.")
            return

        if status == 409 and attempt < 5:
            print(f"R2 bucket '{BUCKET_NAME}' was not empty on delete attempt {attempt}; retrying cleanup.")
            empty_bucket()
            time.sleep(1)
            continue

        fail("delete bucket", status, body)


def main():
    action = sys.argv[1].strip().lower() if len(sys.argv) > 1 else "empty"
    if action == "ensure":
        ensure_bucket()
    elif action == "empty":
        empty_bucket()
    elif action == "destroy":
        destroy_bucket()
    else:
        raise SystemExit("Usage: empty-r2-bucket.py [ensure|empty|destroy]")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(130)
