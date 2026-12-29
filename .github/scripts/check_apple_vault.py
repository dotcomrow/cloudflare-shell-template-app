"""Check hosted Apple signing access and release reviewed native apps."""

import argparse
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "native/store"))
from release import PRODUCT_ID, ROOT, apple, configured, ios, load_profile, require_reviewed_revision, save_existing_testflight_notes
from release_notes import generate_notes
from setup_app import prepare_apple

PROXY = "teleport.app.suncoast.systems"
TELEPORT_VERSION = "18.7.6"
TELEPORT_ARCHIVES = {
    "arm64": ("arm64", "6c2df0dab0bfc20cfb5e4e2160a1e6cc573bda4481b591c2d8078c2447a3ebb2"),
    "x86_64": ("amd64", "4ee5570482fdd9cbab222a448f52b30e6568eb064a20ba90257006cd234cf6c6"),
}
VAULT = "http://127.0.0.1:18200/v1"
SIGNING_SUFFIXES = (
    "team-id", "connect-key-id", "connect-issuer-id", "connect-private-key",
    "distribution-p12", "distribution-password",
)
REQUEST_TIMEOUT = 10


class VerificationError(Exception):
    """A failure message that is safe to emit to the workflow log."""


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *_args, **_kwargs):
        return None


# Neither Vault tokens nor upstream workflow credentials should be forwarded.
OPENER = build_opener(ProxyHandler({}), NoRedirect())


def signing_paths(channel):
    prefix = f"secret/data/native-store-{channel}-apple"
    return tuple(f"{prefix}-{suffix}" for suffix in SIGNING_SUFFIXES)


def json_request(url, headers=None, data=None):
    request = Request(url, headers=headers or {}, data=None if data is None else json.dumps(data).encode())
    if data is not None:
        request.add_header("Content-Type", "application/json")
    try:
        with OPENER.open(request, timeout=REQUEST_TIMEOUT) as result:
            body = result.read()
            return json.loads(body) if body else {}
    except HTTPError as error:
        raise VerificationError(f"HTTP {error.code}") from None
    except (URLError, TimeoutError, ValueError):
        raise VerificationError("connection or response error") from None


def install_tbot(directory):
    if platform.system() != "Darwin" or platform.machine() not in TELEPORT_ARCHIVES:
        raise VerificationError("This check requires the hosted Mac runner.")
    arch, expected_sha = TELEPORT_ARCHIVES[platform.machine()]
    filename = f"teleport-v{TELEPORT_VERSION}-darwin-{arch}-bin.tar.gz"
    archive = directory / filename
    try:
        with OPENER.open(f"https://cdn.teleport.dev/{filename}", timeout=60) as response, archive.open("wb") as output:
            shutil.copyfileobj(response, output)
    except (URLError, TimeoutError):
        raise VerificationError("Could not download the pinned Teleport Mac client.") from None

    with archive.open("rb") as downloaded:
        digest = hashlib.sha256()
        for block in iter(lambda: downloaded.read(1024 * 1024), b""):
            digest.update(block)
    if digest.hexdigest() != expected_sha:
        raise VerificationError("The Teleport Mac client checksum differs from the pinned archive.")

    binary = directory / "tbot"
    with tarfile.open(archive, "r:gz") as package:
        member = package.getmember("teleport/tbot")
        if not member.isfile():
            raise VerificationError("The Teleport archive has no regular tbot executable.")
        with package.extractfile(member) as source, binary.open("xb") as output:
            shutil.copyfileobj(source, output)
    binary.chmod(0o700)
    subprocess.run([str(binary), "version"], check=True, timeout=15, capture_output=True)
    return binary


def verify_proxy():
    try:
        response = json_request(f"https://{PROXY}/v1/webapi/find")
    except VerificationError as error:
        raise VerificationError(f"Could not reach the Teleport proxy from this runner ({error}).") from None
    if not isinstance(response.get("server_version"), str):
        raise VerificationError("The Teleport proxy did not return its version.")
    print("Mac runner reached the Teleport proxy over TLS.", flush=True)


@contextmanager
def vault_tunnel(binary, directory, channel):
    config = directory / "tbot.yaml"
    config.write_text(json.dumps({
        "version": "v2",
        "proxy_server": f"{PROXY}:443",
        "onboarding": {"join_method": "github", "token": f"apple-{channel}-github"},
        "certificate_ttl": "10m",
        "renewal_interval": "2m",
        "storage": {"type": "memory"},
        "services": [{"type": "application-tunnel", "app_name": "vault", "listen": "tcp://127.0.0.1:18200"}],
    }))
    proc = subprocess.Popen([str(binary), "start", "-c", str(config)],
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        deadline = time.monotonic() + 45
        while time.monotonic() < deadline:
            if proc.poll() is not None:
                raise VerificationError("Teleport exited before opening the Vault tunnel. Check the bot join and app access.")
            try:
                health = json_request(f"{VAULT}/sys/health?standbyok=true&perfstandbyok=true")
            except VerificationError:
                time.sleep(1)
                continue
            if health.get("initialized") is True and health.get("sealed") is False:
                break
            time.sleep(1)
        else:
            raise VerificationError("The Teleport tunnel did not reach a healthy Vault instance.")
        print("Vault responded through the runner's loopback Teleport tunnel.", flush=True)
        yield
    finally:
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()


def github_identity(audience):
    try:
        request_url = urlsplit(os.environ["ACTIONS_ID_TOKEN_REQUEST_URL"])
        request_token = os.environ["ACTIONS_ID_TOKEN_REQUEST_TOKEN"]
        if request_url.scheme != "https":
            raise VerificationError("unexpected GitHub identity endpoint")
        query = [(key, value) for key, value in parse_qsl(request_url.query) if key != "audience"]
        query.append(("audience", audience))
        response = json_request(urlunsplit(request_url._replace(query=urlencode(query))),
                                {"Authorization": f"Bearer {request_token}"})
        jwt = response["value"]
        if not isinstance(jwt, str) or not jwt:
            raise VerificationError("empty GitHub identity")
        return jwt
    except (KeyError, VerificationError):
        raise VerificationError("Could not obtain the workflow's short-lived GitHub identity.") from None


def verify_vault_reads(channel, bundle_id, *, workflow_role="internal"):
    if workflow_role not in ("internal", "release"):
        raise VerificationError("Unknown Apple release workflow role.")
    paths = signing_paths(channel)
    other_channel = "production" if channel == "preview" else "preview"
    denied = (*signing_paths(other_channel), "secret/metadata")
    try:
        auth = json_request(f"{VAULT}/auth/jwt-github-apple-releases/login",
                            data={
                                "role": f"{workflow_role}-{channel}",
                                "jwt": github_identity(f"vault-apple-{workflow_role}-{channel}"),
                            })
        token = auth["auth"]["client_token"]
        if not isinstance(token, str) or not token:
            raise VerificationError("empty Vault token")
    except (KeyError, VerificationError) as error:
        raise VerificationError(f"The {channel} Vault login failed ({error}).") from None

    credentials = {"X-Vault-Token": token}
    try:
        response = json_request(f"{VAULT}/sys/capabilities-self", credentials,
                                {"paths": [*paths, *denied]})
        access = response.get("data", response)
        if any(access.get(path) != ["read"] for path in paths):
            raise VerificationError("The Vault role did not grant exactly read access to all six signing paths.")
        if any(access.get(path) != ["deny"] for path in denied):
            raise VerificationError("The Vault role granted access outside the requested signing channel.")

        signing_inputs = {}
        failures = []
        for path in paths:
            try:
                secret = json_request(f"{VAULT}/{path}", credentials)["data"]["data"]["value"]
                if not isinstance(secret, str) or not secret.strip():
                    raise VerificationError("empty value")
                signing_inputs[path] = secret.encode()
            except (KeyError, VerificationError) as error:
                failures.append(f"{path.rsplit('/', 1)[-1]} ({error})")
        if failures:
            raise VerificationError("Signing inputs could not be read: " + ", ".join(failures))
        print(f"Verified all six {channel} signing inputs for {bundle_id}. {other_channel.capitalize()} and metadata access denied.")
        return signing_inputs
    finally:
        try:
            json_request(f"{VAULT}/auth/token/revoke-self", credentials, {})
        except VerificationError:
            print("Could not revoke the job token. It expires automatically.", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--connection-only", action="store_true", help="Check the Mac client and proxy with no identity.")
    parser.add_argument("--release-channel", choices=("preview", "production"), default="preview")
    parser.add_argument("--app", default="internal", help="Reviewed managed app profile.")
    parser.add_argument("--platform", choices=("ios", "macos"), default="ios")
    parser.add_argument("--mode", choices=("check", "prepare", "sign", "testflight", "app-store", "testflight-notes", "verify", "upload", "upload-testflight"), default="check")
    parser.add_argument("--build-number", default="", help="Exact previously uploaded TestFlight build number.")
    parser.add_argument("--source-commit", default="", help="Native app commit printed by the original build.")
    args = parser.parse_args()
    if args.mode != "check" and args.connection_only:
        parser.error("--connection-only requires check mode.")
    if args.platform != "ios" and args.mode not in ("verify", "upload"):
        parser.error("The platform selector is supported for shared store uploads only.")
    if args.mode == "app-store" and args.release_channel != "production":
        parser.error("Internal App Store Connect upload requires Production.")
    internal_modes = ("sign", "testflight", "app-store", "testflight-notes")
    if args.mode in internal_modes and args.app != "internal":
        parser.error("Signed builds and TestFlight notes through this workflow are limited to Internal.")
    if args.mode == "testflight-notes":
        if not re.fullmatch(r"[0-9]{1,6}\.[0-9]{1,2}\.[0-9]{1,2}", args.build_number):
            parser.error("Provide the exact previously uploaded TestFlight build number.")
        if not re.fullmatch(r"[a-f0-9]{40}", args.source_commit):
            parser.error("Provide the native app commit from the original release log.")
    elif args.build_number or args.source_commit:
        parser.error("--build-number and --source-commit require testflight-notes mode.")
    read_token = os.environ.pop("SHELL_RELEASE_READ_TOKEN", None)
    os.umask(0o077)
    try:
        with tempfile.TemporaryDirectory(prefix="apple-vault-check-") as directory:
            tbot = install_tbot(Path(directory))
            print(f"Verified the pinned Teleport {TELEPORT_VERSION} Mac client.", flush=True)
            verify_proxy()
            if not args.connection_only:
                target = load_profile(args.app, args.release_channel, args.platform)
                bundle_id = configured(target["bundle_id"], PRODUCT_ID, "Apple bundle ID")
                if args.mode != "check":
                    require_reviewed_revision(read_token)
                if args.mode in internal_modes:
                    preview = args.release_channel == "preview"
                    expected_bundle = "systems.suncoast.internal.preview" if preview else "systems.suncoast.internal"
                    if target.get("client") != "flutter" or bundle_id != expected_bundle:
                        raise VerificationError(f"Select the {args.release_channel} Flutter app for Internal.")
                    if preview and (
                        target.get("app_host") != "internal-preview.suncoast.systems"
                        or target.get("gateway_app_slug") != "internal-preview"
                    ):
                        raise VerificationError("Select the Preview hostname and sign-in app for Internal.")
                if args.mode == "testflight-notes":
                    source = ROOT / "native" / "apps" / args.app / ".suncoast-source.json"
                    if not source.is_file() or json.loads(source.read_text()).get("commit") != args.source_commit:
                        raise VerificationError("The reviewed native source does not match the original build commit.")
                with vault_tunnel(tbot, Path(directory), args.release_channel):
                    if args.mode in ("verify", "upload", "upload-testflight"):
                        signing_inputs = verify_vault_reads(args.release_channel, bundle_id, workflow_role="release")
                    else:
                        signing_inputs = verify_vault_reads(args.release_channel, bundle_id)
                # Only the Vault access step needs the GitHub identity endpoint.
                for name in ("ACTIONS_ID_TOKEN_REQUEST_URL", "ACTIONS_ID_TOKEN_REQUEST_TOKEN"):
                    os.environ.pop(name, None)

                def read_secret(prefix, suffix):
                    return signing_inputs[f"secret/data/{prefix}-{suffix}"]

                if args.mode == "prepare":
                    settings = prepare_apple(args.app, args.release_channel, read_secret)
                    print(json.dumps(settings, indent=2))
                if args.mode == "testflight-notes":
                    require_reviewed_revision(read_token)
                    scratch = Path(directory) / "release-metadata"
                    scratch.mkdir()
                    notes = generate_notes(ROOT, args.app, args.release_channel, "ios", target)
                    save_existing_testflight_notes(
                        target, f"native-store-{args.release_channel}", scratch, args.build_number, notes, read_secret,
                    )
                if args.mode in ("upload", "upload-testflight"):
                    scratch = Path(directory) / "signing"
                    scratch.mkdir()
                    prefix = f"native-store-{args.release_channel}"
                    # Keep the exact reviewed profile and existing App Store Connect upload
                    # semantics. This does not submit the app for review or publish it.
                    notes = generate_notes(ROOT, args.app, args.release_channel, args.platform, target)
                    verify_revision = lambda: require_reviewed_revision(read_token)
                    testflight = args.mode == "upload-testflight"
                    if testflight and "app_host" not in target:
                        raise VerificationError("TestFlight requires a reviewed iOS app host.")
                    if args.platform == "ios" and "app_host" in target:
                        ios(target, prefix, True, None, scratch, sign=True, internal_testing=testflight,
                            read_secret=read_secret, verify_revision=verify_revision, notes=notes)
                    else:
                        # Native macOS/legacy iOS uploads use automatic Xcode provisioning
                        # with the same environment's shared Apple team credentials.
                        apple(args.platform, target, prefix, True, None, scratch,
                              read_secret=read_secret, verify_revision=verify_revision, notes=notes)
                if args.mode in ("sign", "testflight", "app-store"):
                    scratch = Path(directory) / "signing"
                    scratch.mkdir()
                    upload = args.mode in ("testflight", "app-store")
                    ios(target, f"native-store-{args.release_channel}", upload, None, scratch,
                        sign=True, internal_testing=args.mode == "testflight",
                        read_secret=read_secret,
                        verify_revision=lambda: require_reviewed_revision(read_token),
                        notes=generate_notes(ROOT, args.app, args.release_channel, "ios", target) if upload else None)
    except (VerificationError, ValueError) as error:
        raise SystemExit(str(error)) from None
    except (OSError, TypeError, KeyError, subprocess.SubprocessError, tarfile.TarError) as error:
        raise SystemExit(f"Apple operation stopped ({type(error).__name__}).") from None


if __name__ == "__main__":
    main()

