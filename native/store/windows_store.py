"""Verify a configured Microsoft Store product or submit a package update."""

import argparse
from http.client import HTTPSConnection
import json
import os
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from xml.etree import ElementTree as ET
from zipfile import ZipFile

from windows_msix import FOUNDATION, load_windows_identity


STORE = "https://manage.devcenter.microsoft.com"
UUID = re.compile(r"[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}")
SUBMISSION_ID = re.compile(r"[1-9][0-9]{0,31}")
STORAGE_HOST = re.compile(r"[a-z0-9]{3,24}\.blob\.core\.windows\.net")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def request_json(method, url, headers, data, step):
    try:
        request = Request(url, data=data, headers=headers, method=method)
        with build_opener(NoRedirect()).open(request, timeout=25) as response:
            return json.load(response)
    except HTTPError as error:
        raise ValueError(f"{step} returned HTTP {error.code}.") from None
    except (URLError, TimeoutError, json.JSONDecodeError):
        raise ValueError(f"{step} did not return a valid response.") from None


def access_token():
    try:
        credentials = json.loads(os.environ.get("WINDOWS_STORE_CREDENTIALS", ""))
        tenant = credentials["tenant_id"]
        client = credentials["client_id"]
        secret = credentials["client_secret"]
        seller = str(credentials["seller_id"])
        if not UUID.fullmatch(tenant) or not UUID.fullmatch(client) or not secret.strip() or not seller.isdecimal():
            raise ValueError
    except (KeyError, TypeError, AttributeError, ValueError):
        raise ValueError("Invalid shared Windows Store publisher credentials.") from None
    response = request_json("POST", f"https://login.microsoftonline.com/{tenant}/oauth2/token",
                            {"Content-Type": "application/x-www-form-urlencoded"}, urlencode({
                                "grant_type": "client_credentials", "client_id": client,
                                "client_secret": secret, "resource": STORE,
                            }).encode(), "Microsoft Entra authentication")
    token = response.get("access_token")
    if not isinstance(token, str) or not token:
        raise ValueError("Microsoft Entra did not return a publisher access token.")
    return token


def submission_id(record):
    value = (record or {}).get("id")
    if not isinstance(value, str) or not SUBMISSION_ID.fullmatch(value):
        raise ValueError("Partner Center did not provide a valid submission ID.")
    return value


def package_version(value):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{1,5}(?:\.[0-9]{1,5}){3}", value):
        raise ValueError("Invalid MSIX version.")
    parts = tuple(int(part) for part in value.split("."))
    if max(parts) > 65535:
        raise ValueError("Invalid MSIX version.")
    return parts


def verify_package(package, identity):
    with ZipFile(package) as archive:
        manifest = ET.fromstring(archive.read("AppxManifest.xml"))
        properties = manifest.find(f"{{{FOUNDATION}}}Identity")
        if (properties is None or properties.get("Name") != identity["packageIdentityName"]
                or properties.get("Publisher") != identity["packagePublisher"]
                or properties.get("ProcessorArchitecture") != "x64"
                or identity["host"].encode() not in archive.read("data/app.so")):
            raise ValueError("The built package does not match the saved Store identity and hostname.")
        return package_version(properties.get("Version"))


def desktop_package(submission):
    candidates = [package for package in submission.get("applicationPackages", [])
                  if str(package.get("architecture", "")).lower() == "x64"
                  and package.get("fileStatus") == "Uploaded"
                  and str(package.get("fileName", "")).lower().endswith(".msix")]
    if len(candidates) != 1:
        raise ValueError("Expected one published x64 MSIX package to update. Review the product's packages.")
    return candidates[0]


def upload_archive(url, archive):
    endpoint = urlsplit(url)
    if (endpoint.scheme != "https" or not STORAGE_HOST.fullmatch(endpoint.netloc)
            or not endpoint.path.startswith("/") or not endpoint.query or endpoint.fragment):
        raise ValueError("Partner Center provided an invalid package upload destination.")
    connection = HTTPSConnection(endpoint.hostname, timeout=120)
    try:
        with archive.open("rb") as data:
            connection.request("PUT", f"{endpoint.path}?{endpoint.query}", body=data, headers={
                "x-ms-blob-type": "BlockBlob", "Content-Type": "application/zip",
                "Content-Length": str(archive.stat().st_size),
            })
            response = connection.getresponse()
            if response.status != 201:
                raise ValueError(f"Microsoft package upload returned HTTP {response.status}.")
    except OSError:
        raise ValueError("Microsoft package storage did not acknowledge the upload.") from None
    finally:
        connection.close()


def publish(request, app, package, version):
    if not app.get("lastPublishedApplicationSubmission"):
        raise ValueError("Publish this product's first submission in Partner Center before automating updates.")
    if app.get("pendingApplicationSubmission"):
        raise ValueError("This product already has a pending submission. Review it in Partner Center.")
    published = submission_id(app["lastPublishedApplicationSubmission"])
    previous = desktop_package(request("GET", f"/submissions/{published}"))
    if version <= package_version(previous.get("version")):
        raise ValueError("The built MSIX version must exceed the current published package version.")

    with TemporaryDirectory(prefix="microsoft-store-") as directory:
        archive = Path(directory) / "submission.zip"
        name = f"{package.stem}-{'.'.join(map(str, version))}.msix"
        with ZipFile(archive, "w") as output:
            output.write(package, name)
        draft = request("POST", "/submissions")
        draft_id = submission_id(draft)
        print(f"Created Partner Center update {draft_id}.", flush=True)
        outgoing = desktop_package(draft)
        if (outgoing.get("fileName"), outgoing.get("version")) != (previous.get("fileName"), previous.get("version")):
            raise ValueError("The published package changed before the draft was created. Review the new draft.")
        outgoing["fileStatus"] = "PendingDelete"
        draft["applicationPackages"].append({
            "fileName": name, "fileStatus": "PendingUpload",
            "minimumDirectXVersion": "None", "minimumSystemRam": "None",
        })
        upload_url = draft.pop("fileUploadUrl", None)
        if not isinstance(upload_url, str):
            raise ValueError("Partner Center did not provide upload instructions for this draft.")
        request("PUT", f"/submissions/{draft_id}", draft)
        upload_archive(upload_url, archive)
        result = request("POST", f"/submissions/{draft_id}/commit")
        print(f"Partner Center accepted submission {draft_id} for processing ({result.get('status', 'pending')}).")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("verify", "upload"))
    parser.add_argument("app")
    parser.add_argument("channel", choices=("preview", "production"))
    parser.add_argument("--package", type=Path)
    args = parser.parse_args()
    try:
        identity = load_windows_identity(args.app, args.channel)
        if identity is None:
            raise ValueError("Save the Windows Store identity in Internal Apps first.")
        if args.mode == "upload":
            if args.package is None or args.package.name != f"{args.app}-{args.channel}-windows-x64.msix":
                raise ValueError("Expected the verified x64 MSIX built in this release.")
            version = verify_package(args.package, identity)

        token = access_token()
        product_id = identity["storeId"]

        def request(method, suffix="", payload=None):
            data = json.dumps(payload).encode() if payload is not None else b"" if method == "POST" else None
            return request_json(method, f"{STORE}/v1.0/my/applications/{product_id}{suffix}",
                                {"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
                                data, f"Partner Center {method}")

        product = request("GET")
        if (product.get("id"), product.get("packageIdentityName"), product.get("publisherName")) != (
                product_id, identity["packageIdentityName"], identity["packagePublisher"]):
            raise ValueError("Partner Center returned a product that differs from the saved Store identity.")
        if args.mode == "verify":
            published = bool(product.get("lastPublishedApplicationSubmission"))
            pending = bool(product.get("pendingApplicationSubmission"))
            print(f"Verified Store product {product_id}. Published release: {published}. Pending submission: {pending}.")
            return
        publish(request, product, args.package, version)
    except ValueError as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
