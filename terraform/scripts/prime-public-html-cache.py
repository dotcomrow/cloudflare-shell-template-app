"""Prime the deployed shell's public HTML cache through its canonical URLs."""

import concurrent.futures
import http.client
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from collections import Counter


SITEMAP_NAMESPACE = "{http://www.sitemaps.org/schemas/sitemap/0.9}"
DOCUMENT_PATH = re.compile(r"/(?:[a-z0-9][a-z0-9_-]{0,127}(?:/[a-z0-9][a-z0-9_-]{0,127})*)?")
RESERVED_PREFIXES = {"api", "auth", "flutter", "graphql", "llms.txt", "mcp"}
PRIORITY_PATHS = ("/", "/changelog", "/roadmap", "/status", "/updates")
WARM_CACHE_RESULTS = {"HIT", "UPDATING", "REVALIDATED", "STALE", "SNAPSHOT"}
COLD_EDGE_RESULTS = {"MISS", "EXPIRED"}
MAX_URLS = 1_000
MAX_BODY_BYTES = 2 * 1024 * 1024
PAGE_REQUEST_TIMEOUT_SECONDS = 30
MAX_WARM_RESPONSE_SECONDS = 3
WARM_PASS_SECONDS = 180
# Allow one scheduled five-minute refresh after the new build becomes visible.
WARM_WINDOW_SECONDS = 390
WARM_RETRY_PAUSE_SECONDS = 15
RETRYABLE_PAGE_RESULTS = {"failed", "timed_out"}
REQUEST_ERRORS = (OSError, http.client.HTTPException)


class NoRedirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def get(url, accept, deadline, timeout=8):
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise TimeoutError("Cache warmer deadline reached")
    request = urllib.request.Request(url, headers={
        "Accept": accept,
        "Accept-Language": "en-US",
        "User-Agent": "Suncoast-Deploy-Cache-Warmer/1.0",
    })
    opener = urllib.request.build_opener(NoRedirects())
    with opener.open(request, timeout=min(timeout, remaining)) as response:
        body = bytearray()
        while chunk := response.read1(65536):
            body.extend(chunk)
            if time.monotonic() >= deadline or len(body) > MAX_BODY_BYTES:
                raise OSError("Cache warmer response limit reached")
        return response.headers, bytes(body)


def sitemap_paths(xml, host):
    root = ET.fromstring(xml)
    if root.tag != f"{SITEMAP_NAMESPACE}urlset":
        raise ValueError("Expected the shell sitemap urlset")
    paths = set()
    for entry in root.findall(f"{SITEMAP_NAMESPACE}url/{SITEMAP_NAMESPACE}loc"):
        try:
            url = urllib.parse.urlsplit((entry.text or "").strip())
        except ValueError:
            continue
        if (url.scheme == "https" and url.netloc == host and not url.query and not url.fragment
                and DOCUMENT_PATH.fullmatch(url.path)
                and url.path.split("/", 2)[1] not in RESERVED_PREFIXES):
            paths.add(url.path)
    return sorted(paths, key=lambda path: (path not in PRIORITY_PATHS, path))


def wait_for_build(origin, version):
    deadline = time.monotonic() + 60
    query = urllib.parse.urlencode({"warm_for": version})
    while time.monotonic() < deadline:
        try:
            _, document = get(f"{origin}/release-metadata.json?{query}", "application/json", deadline)
            metadata = json.loads(document)
            if isinstance(metadata, dict) and metadata.get("version") == version:
                return
        except REQUEST_ERRORS + (ValueError,):
            pass
        time.sleep(min(3, max(0, deadline - time.monotonic())))
    raise TimeoutError("The deployed build did not become visible before the cache warm deadline")


def discover_paths(origin, host):
    deadline = time.monotonic() + 20
    for _ in range(3):
        try:
            _, xml = get(f"{origin}/sitemap.xml", "application/xml", deadline)
            paths = sitemap_paths(xml, host)
            if paths:
                return paths
        except REQUEST_ERRORS + (ValueError, ET.ParseError):
            pass
        time.sleep(min(2, max(0, deadline - time.monotonic())))
    raise ValueError("The deployed sitemap returned no usable public URLs")


def prime_page(origin, path, build_marker, deadline):
    # Populate the exact CMS row before requesting an edge-rendered document.
    # This avoids rendering the whole page through the uncached origin path.
    query = urllib.parse.urlencode({"slug": path.lstrip("/"), "language": "en"})
    try:
        get(f"{origin}/api/cache/version?{query}", "application/json", deadline, PAGE_REQUEST_TIMEOUT_SECONDS)
    except REQUEST_ERRORS:
        # The document can still seed the row if the version request failed.
        pass

    for attempt in range(3):
        if time.monotonic() >= deadline:
            return "timed_out"
        started = time.monotonic()
        try:
            headers, body = get(origin + path, "text/html", deadline, PAGE_REQUEST_TIMEOUT_SECONDS)
        except urllib.error.HTTPError as error:
            if error.code in {401, 403, 404} or 300 <= error.code < 400:
                return "skipped"
            continue
        except REQUEST_ERRORS:
            continue
        if headers.get_content_type() != "text/html" or headers.get("Set-Cookie"):
            return "skipped"
        if build_marker not in body:
            continue
        outcome = headers.get("CF-Cache-Status", "").upper()
        if headers.get("X-Suncoast-Public-HTML-Cache") == "snapshot":
            outcome = "SNAPSHOT"
        if outcome in WARM_CACHE_RESULTS:
            if time.monotonic() - started <= MAX_WARM_RESPONSE_SECONDS:
                return outcome.lower()
            # A cache label alone does not prove that HTML was served quickly.
            continue
        edge_policy = headers.get("CDN-Cache-Control", "").lower()
        needs_retry = outcome in COLD_EDGE_RESULTS or edge_policy.startswith("public,") or path in {"/status", "/updates"}
        if not needs_retry:
            return "skipped"
        # A miss or inline refresh can fill the cache. Confirm that a later
        # request actually uses the stored document.
        if attempt < 2:
            time.sleep(min(1, max(0, deadline - time.monotonic())))
    return "failed"


def prime_discovery(origin):
    deadline = time.monotonic() + 30
    documents = {
        "/llms.txt": "text/plain",
        "/.well-known/ard.json": "application/ai-catalog+json",
    }

    def warm(item):
        path, media_type = item
        try:
            for _ in range(2):
                headers, body = get(origin + path, media_type, deadline, 12)
                if (body and headers.get_content_type() == media_type and
                        headers.get("X-Suncoast-Discovery-Cache") in {"edge", "snapshot"}):
                    return "cached"
        except urllib.error.HTTPError as error:
            if error.code == 404:
                return "disabled"
        except REQUEST_ERRORS:
            pass
        return "failed"

    with concurrent.futures.ThreadPoolExecutor(max_workers=len(documents)) as pool:
        outcomes = dict(zip(documents, pool.map(warm, documents.items())))
    print(json.dumps({"public_discovery": outcomes}, sort_keys=True))
    return int("failed" in outcomes.values())


def prime_paths(origin, paths, build_marker):
    deadline = time.monotonic() + WARM_WINDOW_SECONDS
    pending = paths
    outcomes = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        while pending and time.monotonic() < deadline:
            pass_deadline = min(time.monotonic() + WARM_PASS_SECONDS, deadline)
            results = pool.map(lambda path: prime_page(origin, path, build_marker, pass_deadline), pending)
            outcomes.update(zip(pending, results))
            pending = [path for path in pending if outcomes[path] in RETRYABLE_PAGE_RESULTS]
            if pending:
                time.sleep(min(WARM_RETRY_PAUSE_SECONDS, max(0, deadline - time.monotonic())))
    return [outcomes.get(path, "timed_out") for path in paths]


def main():
    discovery_only = "--discovery-only" in sys.argv
    host = os.environ["PUBLIC_DISCOVERY_HOST" if discovery_only else "PUBLIC_CACHE_HOST"]
    version = os.environ["APP_BUILD_VERSION"]
    if not re.fullmatch(r"[a-z0-9-]+(?:\.[a-z0-9-]+)+", host) or not re.fullmatch(r"[a-zA-Z0-9._-]+", version):
        raise ValueError("A canonical hostname and build version are required")
    origin = f"https://{host}"
    wait_for_build(origin, version)
    if discovery_only:
        return prime_discovery(origin)
    paths = discover_paths(origin, host)
    selected = paths[:MAX_URLS]
    build_marker = f'data-shell-build-version="{version}"'.encode()
    results = prime_paths(origin, selected, build_marker)
    counts = Counter(results)
    failed = [path for path, result in zip(selected, results) if result in RETRYABLE_PAGE_RESULTS]
    print(json.dumps({
        "sitemap_urls": len(paths), "over_limit": len(paths) - len(selected), "failed_paths": failed[:10],
        "skipped_paths": [path for path, result in zip(selected, results) if result == "skipped"][:10], **counts,
    }, sort_keys=True))
    return int(
        len(paths) > len(selected)
        or bool(failed)
        or not any(counts[result.lower()] for result in WARM_CACHE_RESULTS)
    )


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (TimeoutError, ValueError) as error:
        sys.exit(f"Public HTML cache warming did not complete. {error}")
    except REQUEST_ERRORS + (KeyError,) as error:
        sys.exit(f"Public HTML cache warming did not complete ({type(error).__name__}).")
