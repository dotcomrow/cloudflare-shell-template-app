"""Build the configured native project and optionally submit it to its store."""

import argparse
from contextlib import contextmanager
import json
import os
import plistlib
import re
import secrets
import shlex
import shutil
import subprocess
import tempfile
from base64 import b64decode, b64encode
from datetime import datetime, timezone
from ssl import PEM_cert_to_DER_cert
from pathlib import Path
from zipfile import ZipFile

from apple_profiles import ensure_apple_bundle, resolve_profile
from apple_release_metadata import configure_export_compliance, find_apple_app, save_app_store_notes, save_testflight_notes
from google_play import publish_bundle, service_account_token
from release_notes import generate_notes
from windows_msix import build_msix, load_windows_identity
from store_capabilities import (
    apply_android_manifest, apply_apple_entitlements, apply_windows_manifest,
    load_capabilities, requested_apple_capabilities, verify_apple_entitlements,
)

ROOT = Path(__file__).resolve().parents[2]
SLUG = re.compile(r"[a-z][a-z0-9-]{0,49}")
PRODUCT_ID = re.compile(r"[A-Za-z][A-Za-z0-9_-]*(?:\.[A-Za-z][A-Za-z0-9_-]*)+")
GRADLE_MODULE = re.compile(r"(?::[A-Za-z][A-Za-z0-9_-]*)+")
APPLE_KEY_ID = re.compile(r"[A-Z0-9]{10}")
UUID = re.compile(r"[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}")
APPLE_HOST = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*)+")
PLAY_TRACKS = ("internal", "alpha", "beta", "production")


def configured(value, pattern, name):
    if not isinstance(value, str) or not pattern.fullmatch(value):
        raise ValueError(f"Invalid {name} in store profile")
    return value


def root_path(base, value):
    if not isinstance(value, str) or not value or Path(value).is_absolute():
        raise ValueError("Project paths must be relative to the checkout")
    resolved = (base / value).resolve()
    if not resolved.is_relative_to(base):
        raise ValueError("Project path escapes its configured root")
    return resolved


def managed_ios_host(app, release_channel):
    raw = os.environ.get("SUNCOAST_STORE_APP_CONTEXT", "")
    if not raw or len(raw) > 1024:
        raise ValueError("Start this managed iOS release from Internal Apps to load its Directus hostname")
    try:
        context = json.loads(raw)
    except ValueError:
        raise ValueError("Managed iOS app context must be valid JSON") from None
    if (not isinstance(context, dict) or set(context) != {"version", "app", "channel", "host"}
            or type(context["version"]) is not int or context["version"] != 1
            or context["app"] != app or context["channel"] != release_channel):
        raise ValueError("Managed iOS app context must match the app and release channel")
    host = configured(context["host"], APPLE_HOST, "managed iOS app hostname")
    if len(host) > 253 or any(len(label) > 63 for label in host.split(".")):
        raise ValueError("Invalid managed iOS app hostname")
    return host


def load_profile(app, release_channel, platform):
    configured(app, SLUG, "app")
    filename = f"{release_channel}.json"
    profile = ROOT / "native/apps" / app / "store" / filename
    if not profile.is_file():
        profile = ROOT / "native/store/profiles" / app / filename
    data = json.loads(profile.read_text())
    if data.get("app") != app or data.get("release_channel") != release_channel:
        raise ValueError("The store profile must match the requested app and release channel")
    target = data.get(platform)
    if not isinstance(target, dict):
        raise ValueError(f"No {platform} target is configured for {app} {release_channel}")
    if platform == "ios" and target.get("app_host_source") == "directus":
        if "app_host" in target:
            raise ValueError("Managed iOS profiles must use the hostname from Directus")
        target = {**target, "app_host": managed_ios_host(app, release_channel)}
    if platform == "windows":
        identity = load_windows_identity(app, release_channel)
        if identity:
            if target.get("client") != "flutter":
                raise ValueError("This Windows Store identity requires a Flutter Windows profile")
            target = {**target, "app_host": identity["host"], "store_identity": identity}
    capabilities = load_capabilities(app, release_channel)
    if capabilities:
        # Capabilities never supply project paths, hosts, or package IDs.
        if platform in ("android", "windows"):
            host = target.get("app_host") or data.get("flutter", {}).get("app_host")
            if host:
                target = {**target, "app_host": host}
        return {**target, "store_capabilities": capabilities}
    return target


def run(args, **options):
    return subprocess.run(args, check=True, **options)


def require_reviewed_revision(read_token=None):
    # Recheck before signing or submitting in case prod advanced while building.
    current = run(["git", "rev-parse", "HEAD"], cwd=ROOT, capture_output=True, text=True).stdout.strip()
    git_env = None
    if read_token:
        authorization = b64encode(f"x-access-token:{read_token}".encode()).decode()
        git_env = {**os.environ, "GIT_CONFIG_COUNT": "1",
                   "GIT_CONFIG_KEY_0": "http.https://github.com/.extraheader",
                   "GIT_CONFIG_VALUE_0": f"Authorization: Basic {authorization}"}
    remote = run(["git", "ls-remote", "--exit-code", "origin", "refs/heads/prod"],
                 cwd=ROOT, capture_output=True, text=True, env=git_env).stdout.split()
    if not remote or current != remote[0] or current != os.environ.get("GITHUB_SHA"):
        raise ValueError("The checked out revision must be the current prod head")


def vault_value(prefix, suffix):
    try:
        result = run(["vault", "kv", "get", "-mount=secret", "-field=value", f"{prefix}-{suffix}"],
                     capture_output=True)
    except subprocess.CalledProcessError as error:
        diagnostic = error.stderr or b""
        status = re.search(rb"(?m)^Code: ([45][0-9]{2})\b", diagnostic)
        if status:
            reason = f"HTTP {status.group(1).decode()}"
        elif b"No value found at " in diagnostic:
            reason = "no value found"
        else:
            reason = f"Vault CLI exited with status {error.returncode}"
        raise ValueError(f"Could not read Vault input {prefix}-{suffix} ({reason})") from None
    if not result.stdout:
        raise ValueError(f"Vault returned an empty {suffix}")
    return result.stdout


def prepare_android_signing(prefix, scratch):
    signing = scratch / "android-signing"
    signing.mkdir(mode=0o700)
    (signing / "keystore").write_bytes(b64decode(vault_value(prefix, "play-upload-keystore").strip(), validate=True))
    for name in ("store-password", "key-password"):
        (signing / name).write_bytes(vault_value(prefix, f"play-upload-{name}").rstrip(b"\n"))
    return signing


def sign_flutter_preview_apk(target, prefix, unsigned_dir, output, scratch):
    require_reviewed_revision()
    signer = root_path(unsigned_dir.resolve(), "apksigner.jar")
    package = configured(target.get("pilot_package_id"), PRODUCT_ID, "Flutter pilot package ID")
    apk = root_path(unsigned_dir.resolve(), "flutter-pilot-unsigned.apk")
    signed = output / f"{package}.apk"
    signing = prepare_android_signing(prefix, scratch)
    alias = configured(target["key_alias"], re.compile(r"[A-Za-z0-9._-]{1,80}"), "upload key alias")
    environment = {"PATH": os.environ["PATH"], "HOME": str(scratch)}
    command = ["java", "-jar", str(signer)]
    run([*command, "sign", "--ks", str(signing / "keystore"), "--ks-key-alias", alias,
         "--ks-pass", f"file:{signing / 'store-password'}",
         "--key-pass", f"file:{signing / 'key-password'}",
         "--out", str(signed), str(apk)], env=environment)
    run([*command, "verify", "--print-certs", str(signed)], env=environment)


def android(target, release_channel, prefix, mode, output, scratch, container=False, unsigned_bundle_dir=None,
            *, notes=None):
    package = configured(target["package_id"], PRODUCT_ID, "Android package ID")
    track = target["track"]
    if mode == "build" and target.get("store_capabilities"):
        apply_android_manifest(root_path(ROOT, target["project"]), target, "app/src/main/AndroidManifest.xml")
    if track not in PLAY_TRACKS or (release_channel == "preview" and track == "production"):
        raise ValueError("Choose a valid Play track for the requested release channel")
    artifact = output / f"{package}.aab"
    if mode == "build":
        project = root_path(ROOT, target["project"])
        module = configured(target["module"], GRADLE_MODULE, "Gradle module")
        bundle = root_path(project, target["bundle"])
        if bundle.suffix != ".aab":
            raise ValueError("The configured Gradle output must be an AAB")

        tasks = ["--no-daemon", f"{module}:check", f"{module}:bundleRelease"]
        if container:
            image_file = scratch / "android-image-id"
            run(["docker", "build", "--platform", "linux/amd64", "--iidfile", str(image_file),
                 str(ROOT / "native/store/android-image")])
            image = configured(image_file.read_text().strip(), re.compile(r"sha256:[0-9a-f]{64}"), "Docker image ID")
            run(["docker", "run", "--rm", "--platform", "linux/amd64", "--user", f"{os.getuid()}:{os.getgid()}",
                 "--cap-drop=ALL", "--security-opt=no-new-privileges",
                 "--mount", f"type=bind,src={project},dst=/project",
                 "--workdir", "/project", "--env", "HOME=/tmp", "--env", "GRADLE_USER_HOME=/tmp/gradle",
                 "--env", "ANDROID_USER_HOME=/tmp/android",
                 "--env", "GITHUB_RUN_NUMBER", "--env", "GITHUB_RUN_ATTEMPT", image, "./gradlew", *tasks])
        else:
            run([str(project / "gradlew"), *tasks], cwd=project)
        shutil.copyfile(bundle, artifact)
        return

    if unsigned_bundle_dir is None:
        raise ValueError("Provide the unsigned bundle directory for Android signing")
    shutil.copyfile(root_path(unsigned_bundle_dir.resolve(), artifact.name), artifact)
    with ZipFile(artifact) as package_file:
        if any(re.fullmatch(r"META-INF/[^/]+\.(RSA|DSA|EC)", name, re.IGNORECASE)
               for name in package_file.namelist()):
            raise ValueError("Use an unsigned Gradle release bundle for workflow signing")

    require_reviewed_revision()
    signing = prepare_android_signing(prefix, scratch)
    key_alias = configured(target["key_alias"], re.compile(r"[A-Za-z0-9._-]{1,80}"), "upload key alias")
    # The hosted build receives no signing inputs. Keep Vault credentials out of jarsigner's environment.
    run(["jarsigner", "-keystore", str(signing / "keystore"), "-storepass:file", str(signing / "store-password"),
         "-keypass:file", str(signing / "key-password"), str(artifact), key_alias],
        env={"PATH": os.environ["PATH"], "HOME": str(scratch)})
    if mode == "sign":
        print(f"Signed the Android app bundle for {package}.")
        return

    require_reviewed_revision()
    oauth = service_account_token(vault_value(prefix, "play-publisher-service-account"), scratch)
    version = publish_bundle(package, track, artifact, oauth, notes or package)
    print(f"Submitted Android version code {version} to Google Play track {track}.")


def ios_build_settings(target):
    app_host = configured(target["app_host"], APPLE_HOST, "app hostname")
    gateway_host = configured(target["gateway_host"], APPLE_HOST, "gateway hostname")
    app_slug = configured(target["gateway_app_slug"], SLUG, "gateway app slug")
    name = configured(target["display_name"], re.compile(r"[A-Za-z0-9][A-Za-z0-9 ._-]{0,39}"), "app name")
    version = configured(target["version"], re.compile(r"[0-9]+\.[0-9]+\.[0-9]+"), "app version")
    run_number = int(configured(os.environ["GITHUB_RUN_NUMBER"], re.compile(r"[0-9]{1,6}"), "workflow run number"))
    attempt = int(configured(os.environ["GITHUB_RUN_ATTEMPT"], re.compile(r"[1-9][0-9]?"), "workflow run attempt"))
    return [
        f"SUNCOAST_APP_HOST={app_host}", f"SUNCOAST_GATEWAY_HOST={gateway_host}",
        f"SUNCOAST_APP_SLUG={app_slug}", f"SUNCOAST_APP_NAME={name}", f"MARKETING_VERSION={version}",
        f"CURRENT_PROJECT_VERSION={1 + run_number // 100}.{run_number % 100}.{attempt}",
    ]


def validate_ios_profile(profile, team_id, bundle_id, host, *, push=False):
    entitlements = profile.get("Entitlements", {})
    domains = entitlements.get("com.apple.developer.associated-domains", [])
    # App Store profiles may encode the wildcard as a scalar plist string.
    domain_allowed = domains == "*" or (
        isinstance(domains, list) and ("*" in domains or f"webcredentials:{host}" in domains)
    )
    if (profile.get("TeamIdentifier") != [team_id]
            or entitlements.get("application-identifier") != f"{team_id}.{bundle_id}"
            or entitlements.get("get-task-allow") is not False
            or "ProvisionedDevices" in profile or profile.get("ProvisionsAllDevices", False)
            or not domain_allowed
            or (push and entitlements.get("aps-environment") != "production")):
        raise ValueError("Use an App Store provisioning profile for this team and bundle with the required entitlements")
    return configured(profile.get("UUID"), UUID, "provisioning profile UUID")


def apple_release_credentials(prefix, scratch, read_secret):
    key_id = configured(read_secret(prefix, "apple-connect-key-id").decode().strip(),
                        APPLE_KEY_ID, "App Store Connect Key ID")
    issuer = configured(read_secret(prefix, "apple-connect-issuer-id").decode().strip(),
                        UUID, "App Store Connect issuer ID")
    private_key = scratch / f"AuthKey_{key_id}.p8"
    private_key.write_bytes(read_secret(prefix, "apple-connect-private-key"))
    return private_key, key_id, issuer


def apple_release_token(private_key, key_id, issuer):
    return run(["swift", str(ROOT / "native/store/apple_api_token.swift"), str(private_key), key_id, issuer],
               capture_output=True, text=True).stdout.strip()


def save_existing_testflight_notes(target, prefix, scratch, build_number, notes, read_secret):
    bundle_id = configured(target["bundle_id"], PRODUCT_ID, "Apple bundle ID")
    version = configured(target["version"], re.compile(r"[0-9]+\.[0-9]+\.[0-9]+"), "app version")
    credentials = apple_release_credentials(prefix, scratch, read_secret)
    save_testflight_notes(lambda: apple_release_token(*credentials), bundle_id, version, build_number, notes)
    print(f"Saved the generated Apple release notes for {version} ({build_number}).")


@contextmanager
def ios_signing(prefix, target, bundle_id, scratch, key_id, issuer, private_key,
                read_secret, verify_revision, *, internal_testing=False):
    # A Mac can run several runner services. Serialize changes to the
    # runner user's keychain search list and provisioning profile directory.
    from fcntl import flock, LOCK_EX

    team_id = configured(read_secret(prefix, "apple-team-id").decode().strip(), APPLE_KEY_ID, "Apple Team ID")
    certificate = scratch / "distribution.p12"
    certificate.write_bytes(b64decode(read_secret(prefix, "apple-distribution-p12").strip(), validate=True))
    certificate_password = read_secret(prefix, "apple-distribution-password").decode().rstrip("\n")
    keychain_password = secrets.token_urlsafe(24)
    keychain = str(scratch / "signing.keychain-db")
    profiles = Path.home() / "Library/Developer/Xcode/UserData/Provisioning Profiles"
    profiles.mkdir(parents=True, exist_ok=True)
    profile_file = scratch / "app.mobileprovision"

    with (profiles / ".suncoast-store.lock").open("a") as lock:
        flock(lock, LOCK_EX)
        search_list = shlex.split(run(["security", "list-keychains", "-d", "user"],
                                      capture_output=True, text=True).stdout)
        created = False
        added_profile = False
        try:
            run(["security", "create-keychain", "-p", keychain_password, keychain], capture_output=True)
            created = True
            run(["security", "unlock-keychain", "-p", keychain_password, keychain], capture_output=True)
            run(["security", "import", str(certificate), "-k", keychain, "-P", certificate_password,
                 "-T", "/usr/bin/codesign"], capture_output=True)
            run(["security", "set-key-partition-list", "-S", "apple-tool:,apple:", "-s",
                 "-k", keychain_password, keychain], capture_output=True)
            run(["security", "list-keychains", "-d", "user", "-s", keychain, *search_list])
            pem = run(["security", "find-certificate", "-c", "Apple Distribution", "-p", keychain],
                      capture_output=True, text=True).stdout
            distribution_certificate = PEM_cert_to_DER_cert(pem)
            token = apple_release_token(private_key, key_id, issuer)

            def read_profile(content):
                profile_file.write_bytes(content)
                decoded = run(["security", "cms", "-D", "-i", str(profile_file)], capture_output=True).stdout
                return plistlib.loads(decoded)

            policy = target.get("store_capabilities", {})
            push = policy.get("push_notifications", False)

            def matches_profile(content):
                profile = read_profile(content)
                try:
                    validate_ios_profile(profile, team_id, bundle_id, target["app_host"], push=push)
                except ValueError:
                    return False
                expiration = profile.get("ExpirationDate")
                return (
                    isinstance(expiration, datetime)
                    and expiration.replace(tzinfo=timezone.utc) > datetime.now(timezone.utc)
                    and profile.get("DeveloperCertificates") == [distribution_certificate]
                )

            store_app = check_internal_testflight(token, team_id, bundle_id, target["app_host"]) if internal_testing else None
            verify_revision()
            capabilities = requested_apple_capabilities(target)
            if capabilities:
                ensure_apple_bundle(token, bundle_id, target["display_name"], capabilities=capabilities, create=False)
            profile_bytes = resolve_profile(token, bundle_id, distribution_certificate, matches_profile)
            uuid = validate_ios_profile(read_profile(profile_bytes), team_id, bundle_id, target["app_host"], push=push)
            installed = profiles / f"{uuid}.mobileprovision"
            if installed.exists():
                if installed.read_bytes() != profile_bytes:
                    raise ValueError("A different provisioning profile is already installed with this UUID")
            else:
                with installed.open("xb") as profile_output:
                    added_profile = True
                    profile_output.write(profile_bytes)
            yield team_id, uuid, store_app
        finally:
            try:
                if added_profile:
                    installed.unlink(missing_ok=True)
            finally:
                if created:
                    try:
                        run(["security", "list-keychains", "-d", "user", "-s", *search_list])
                    finally:
                        run(["security", "delete-keychain", keychain], capture_output=True)


def check_internal_testflight(token, team_id, bundle_id, host):
    from urllib.error import HTTPError, URLError
    from urllib.request import Request, build_opener
    from apple_profiles import NoRedirect

    app = find_apple_app(token, bundle_id)
    request = Request(
        f"https://{host}/.well-known/apple-app-site-association",
        headers={"User-Agent": "Suncoast-Store-Release/1.0", "Accept": "application/json"},
    )
    try:
        with build_opener(NoRedirect()).open(request, timeout=15) as response:
            association = json.load(response)
        apps = association.get("webcredentials", {}).get("apps", [])
    except HTTPError as error:
        raise ValueError(f"Could not fetch the Apple sign-in association for {host} (HTTP {error.code}).") from None
    except (URLError, TimeoutError):
        raise ValueError(f"Could not connect to the Apple sign-in association for {host}.") from None
    except (ValueError, AttributeError):
        raise ValueError(f"The Apple sign-in association for {host} is not valid JSON metadata.") from None
    if not isinstance(apps, list) or f"{team_id}.{bundle_id}" not in apps:
        raise ValueError(f"The Apple sign-in association for {host} does not include {bundle_id}.")
    return app


def prepare_flutter_ios(project, settings, policy=None):
    if project.suffix != ".xcworkspace" or not project.is_dir():
        raise ValueError("The Flutter iOS store profile must point to an Xcode workspace")
    app = project.parent.parent
    if not (app / "pubspec.yaml").is_file():
        raise ValueError("The iOS workspace must belong to the configured Flutter app")
    defines = {
        "SUNCOAST_DISPLAY_NAME": settings["SUNCOAST_APP_NAME"],
        "SUNCOAST_APP_HOST": settings["SUNCOAST_APP_HOST"],
        "SUNCOAST_GATEWAY_HOST": settings["SUNCOAST_GATEWAY_HOST"],
        "SUNCOAST_APP_SLUG": settings["SUNCOAST_APP_SLUG"],
    }
    if policy and "push_notifications" in policy:
        defines["SUNCOAST_PUSH_NOTIFICATIONS"] = str(policy["push_notifications"]).lower()
    run(["flutter", "pub", "get", "--enforce-lockfile"], cwd=app)
    run([
        "flutter", "build", "ios", "--release", "--no-codesign", "--config-only", "--no-pub",
        f"--build-name={settings['MARKETING_VERSION']}",
        f"--build-number={settings['CURRENT_PROJECT_VERSION']}",
        *(f"--dart-define={key}={value}" for key, value in defines.items()),
    ], cwd=app)


def ios_export_options(team_id, bundle_id, profile, internal_testing):
    options = {
        "method": "app-store-connect",
        "destination": "upload",
        "teamID": team_id,
        "signingStyle": "manual",
        "signingCertificate": "Apple Distribution",
        "provisioningProfiles": {bundle_id: profile},
        "manageAppVersionAndBuildNumber": False,
    }
    if internal_testing:
        options["testFlightInternalTestingOnly"] = True
    return options


def read_signed_entitlements(app):
    # codesign otherwise prints a human-readable summary on current macOS.
    signed = run(["codesign", "-d", "--entitlements", "-", "--xml", str(app)], capture_output=True).stdout
    try:
        return plistlib.loads(signed) if signed else {}
    except plistlib.InvalidFileException:
        raise ValueError("The signed Apple archive did not return a valid entitlement property list.") from None


def ios(target, prefix, upload, output, scratch, *, sign=False, internal_testing=False,
        read_secret=None, verify_revision=None, notes=None):
    read_secret = read_secret or vault_value
    verify_revision = verify_revision or require_reviewed_revision
    flutter = target.get("client") == "flutter"
    if internal_testing and not upload:
        raise ValueError("Internal TestFlight requires an iOS upload")
    if internal_testing and (not isinstance(notes, str) or not notes.strip()):
        raise ValueError("Internal TestFlight upload requires generated release notes")
    project = root_path(ROOT, target["project"])
    scheme = configured(target["scheme"], re.compile(r"[A-Za-z0-9][A-Za-z0-9 ._-]{0,79}"), "Xcode scheme")
    bundle_id = configured(target["bundle_id"], PRODUCT_ID, "Apple bundle ID")
    match = re.search(r"^Xcode ([0-9]+)\.", run(["xcodebuild", "-version"],
                       capture_output=True, text=True).stdout, re.MULTILINE)
    if not match or int(match.group(1)) < 26:
        raise ValueError("Install and select Xcode 26 or later on the Apple runner")
    settings = ios_build_settings(target)
    compliance = configure_export_compliance(project.parent, target.get("export_compliance"))
    apply_apple_entitlements(project, target, "ios")
    if flutter:
        prepare_flutter_ios(
            project, dict(setting.split("=", 1) for setting in settings), target.get("store_capabilities"),
        )
        project_option = "-workspace"
        bundle_setting = "SUNCOAST_IOS_BUNDLE_ID"
    else:
        project_option = "-project"
        bundle_setting = "PRODUCT_BUNDLE_IDENTIFIER"
    archive = scratch / "store.xcarchive"
    archive_command = [
        "xcodebuild", project_option, str(project), "-scheme", scheme, "-configuration", "Release",
        "-destination", "generic/platform=iOS", "-archivePath", str(archive), "-quiet",
        f"{bundle_setting}={bundle_id}", *settings,
    ]

    def build(signing):
        try:
            run([*archive_command, *signing, "archive"], cwd=ROOT, capture_output=upload or sign)
        except subprocess.CalledProcessError as error:
            raise ValueError(f"Xcode iOS archive failed with exit code {error.returncode}.") from None
        info = plistlib.loads((archive / "Info.plist").read_bytes()).get("ApplicationProperties", {})
        if info.get("CFBundleIdentifier") != bundle_id:
            raise ValueError("The archived bundle ID differs from the selected store profile")
        app = root_path((archive / "Products").resolve(), info["ApplicationPath"])
        metadata = plistlib.loads((app / "Info.plist").read_bytes())
        if metadata.get("SuncoastAppHost") != target["app_host"]:
            raise ValueError("The archived app hostname differs from the selected store profile")
        if any(metadata.get(key) != value for key, value in compliance.items()):
            raise ValueError("The archived app is missing its reviewed export compliance metadata")
        if flutter:
            binaries = ("Frameworks/App.framework/App", "Frameworks/Flutter.framework/Flutter")
            if not all((app / binary).is_file() for binary in binaries):
                raise ValueError("The archived app does not contain the compiled Flutter client")
        if signing != ["CODE_SIGNING_ALLOWED=NO"]:
            run(["codesign", "--verify", "--deep", "--strict", str(app)])
            if target.get("store_capabilities"):
                verify_apple_entitlements(read_signed_entitlements(app), target, "ios")

    if upload or sign:
        verify_revision()
        private_key, key_id, issuer = apple_release_credentials(prefix, scratch, read_secret)
        with ios_signing(prefix, target, bundle_id, scratch, key_id, issuer, private_key,
                         read_secret, verify_revision, internal_testing=internal_testing) as (team_id, profile, store_app):
            if flutter:
                signing = [f"SUNCOAST_IOS_TEAM={team_id}", "SUNCOAST_IOS_SIGN_STYLE=Manual",
                           "SUNCOAST_IOS_SIGN_IDENTITY=Apple Distribution", f"SUNCOAST_IOS_PROFILE={profile}"]
            else:
                signing = [f"DEVELOPMENT_TEAM={team_id}", "CODE_SIGN_STYLE=Manual",
                           "CODE_SIGN_IDENTITY=Apple Distribution", f"PROVISIONING_PROFILE={profile}"]
            build(signing)
            if upload:
                verify_revision()
                export_options = scratch / "ExportOptions.plist"
                export_options.write_bytes(plistlib.dumps(
                    ios_export_options(team_id, bundle_id, profile, internal_testing)
                ))
                try:
                    run(["xcodebuild", "-exportArchive", "-archivePath", str(archive),
                         "-exportPath", str(scratch / "export"), "-exportOptionsPlist", str(export_options),
                         "-allowProvisioningUpdates", "-authenticationKeyPath", str(private_key),
                         "-authenticationKeyID", key_id, "-authenticationKeyIssuerID", issuer],
                        cwd=ROOT, capture_output=True)
                except subprocess.CalledProcessError as error:
                    raise ValueError(f"Xcode iOS export or upload failed with exit code {error.returncode}.") from None
                destination = "internal TestFlight" if internal_testing else "App Store Connect"
                print(f"Uploaded {bundle_id} for iOS to {destination}.", flush=True)
            else:
                print(f"Verified signed iOS archive for {bundle_id}.")
        if upload and notes:
            def make_token():
                return apple_release_token(private_key, key_id, issuer)

            versions = dict(setting.split("=", 1) for setting in settings)
            version = versions["MARKETING_VERSION"]
            build_number = versions["CURRENT_PROJECT_VERSION"]
            try:
                if internal_testing:
                    save_testflight_notes(make_token, bundle_id, version, build_number, notes, app=store_app)
                else:
                    save_app_store_notes(make_token(), bundle_id, "ios", version, notes)
                print(f"Saved the generated Apple release notes for {version} ({build_number}).")
            except (ValueError, OSError, KeyError, subprocess.SubprocessError) as error:
                if internal_testing:
                    # Never emit subprocess output, HTTP response bodies, or credentials.
                    reason = str(error) if isinstance(error, ValueError) else type(error).__name__
                    raise ValueError(
                        f"TestFlight build {version} ({build_number}) was uploaded for {bundle_id}. "
                        f"Saving its release notes failed. {reason}"
                    ) from None
                print("::warning::The Apple build uploaded, but its release notes could not be saved. Check the exact build in App Store Connect.")
    else:
        build(["CODE_SIGNING_ALLOWED=NO"])

    if output is not None:
        run(["ditto", "-c", "-k", "--keepParent", str(archive), str(output / f"{bundle_id}.xcarchive.zip")])


def apple(platform, target, prefix, upload, output, scratch, *, notes=None,
          read_secret=None, verify_revision=None):
    # Hosted releases pass only their channel's in-memory credential reader.
    shared_credentials = read_secret is not None
    read_secret = read_secret or vault_value
    verify_revision = verify_revision or require_reviewed_revision
    project = root_path(ROOT, target["project"])
    switch = {".xcodeproj": "-project", ".xcworkspace": "-workspace"}.get(project.suffix)
    if switch is None:
        raise ValueError("Apple targets require an Xcode project or workspace")
    bundle_id = configured(target["bundle_id"], PRODUCT_ID, "Apple bundle ID")
    scheme = configured(target["scheme"], re.compile(r"[A-Za-z0-9][A-Za-z0-9 ._-]{0,79}"), "Xcode scheme")
    archive = scratch / "store.xcarchive"
    compliance = configure_export_compliance(project.parent, target.get("export_compliance"))
    apply_apple_entitlements(project, target, platform)
    destination = {"ios": "generic/platform=iOS", "macos": "generic/platform=macOS"}[platform]
    authentication = []
    archive_signing = ["CODE_SIGNING_ALLOWED=NO"]
    if upload:
        if shared_credentials:
            verify_revision()
        if platform == "ios" or shared_credentials:
            team_id = read_secret(prefix, "apple-team-id").decode().strip()
            key_id = read_secret(prefix, "apple-connect-key-id").decode().strip()
            issuer = read_secret(prefix, "apple-connect-issuer-id").decode().strip()
            if platform == "macos":
                for field, value in (("team_id", team_id), ("connect_key_id", key_id),
                                     ("connect_issuer_id", issuer)):
                    if field in target and target[field] != value:
                        raise ValueError(f"Mac App Store profile {field} differs from the channel's shared Apple credentials")
        else:
            team_id = target["team_id"]
            key_id = target["connect_key_id"]
            issuer = target["connect_issuer_id"]
        team_id = configured(team_id, APPLE_KEY_ID, "Apple Team ID")
        key_id = configured(key_id, APPLE_KEY_ID, "App Store Connect Key ID")
        issuer = configured(issuer, UUID, "App Store Connect issuer ID")
        key = scratch / f"AuthKey_{key_id}.p8"
        key.write_bytes(read_secret(prefix, "apple-connect-private-key"))
        if capabilities := requested_apple_capabilities(target):
            token = run(["swift", str(ROOT / "native/store/apple_api_token.swift"), str(key), key_id, issuer],
                        capture_output=True, text=True).stdout.strip()
            ensure_apple_bundle(token, bundle_id, target.get("display_name", bundle_id),
                                capabilities=capabilities, create=False, platform=platform)
        authentication = ["-allowProvisioningUpdates", "-authenticationKeyPath", str(key),
                          "-authenticationKeyID", key_id, "-authenticationKeyIssuerID", issuer]
        archive_signing = [f"DEVELOPMENT_TEAM={team_id}"]

    run(["xcodebuild", switch, str(project), "-scheme", scheme, "-configuration", "Release",
         "-destination", destination, "-archivePath", str(archive), *authentication, *archive_signing, "archive"],
        cwd=ROOT)
    properties = plistlib.loads((archive / "Info.plist").read_bytes()).get("ApplicationProperties", {})
    if properties.get("CFBundleIdentifier") != bundle_id:
        raise ValueError("The archived bundle ID differs from the selected store profile")
    if compliance or (upload and target.get("store_capabilities")):
        app = root_path((archive / "Products").resolve(), properties["ApplicationPath"])
        if upload and target.get("store_capabilities"):
            verify_apple_entitlements(read_signed_entitlements(app), target, platform)
        plist = app / ("Contents/Info.plist" if platform == "macos" else "Info.plist")
        metadata = plistlib.loads(plist.read_bytes())
        if any(metadata.get(item) != value for item, value in compliance.items()):
            raise ValueError("The archived app is missing its reviewed export compliance metadata")

    if upload:
        verify_revision()
        options = plistlib.loads(root_path(ROOT, target["export_options"]).read_bytes())
        options.update({"method": "app-store-connect", "destination": "upload", "teamID": team_id})
        export_options = scratch / "ExportOptions.plist"
        export_options.write_bytes(plistlib.dumps(options))
        run(["xcodebuild", "-exportArchive", "-archivePath", str(archive), "-exportOptionsPlist",
             str(export_options), "-exportPath", str(scratch / "export"), *authentication], cwd=ROOT)
        print(f"Uploaded {bundle_id} for {platform} to App Store Connect.")
        if notes:
            try:
                token = run(["swift", str(ROOT / "native/store/apple_api_token.swift"),
                             str(key), key_id, issuer], capture_output=True, text=True).stdout.strip()
                save_app_store_notes(token, bundle_id, platform, properties["CFBundleShortVersionString"], notes)
                print("Saved the generated Apple release notes.")
            except (ValueError, OSError, KeyError, subprocess.SubprocessError):
                print("::warning::The Apple build uploaded, but its release notes could not be saved. Check the matching App Store version.")

    if output is not None:
        run(["ditto", "-c", "-k", "--keepParent", str(archive), str(output / f"{bundle_id}.xcarchive.zip")])


def windows(target, output, app, channel):
    project = root_path(ROOT, target["project"])
    if target.get("client") == "flutter":
        if target.get("architecture") != "x64" or not (project / "pubspec.yaml").is_file():
            raise ValueError("The Flutter Windows profile must name an x64 app project")
        settings = ios_build_settings(target)
        apple_settings = dict(item.split("=", 1) for item in settings)
        defines = {
            "SUNCOAST_APP_HOST": apple_settings["SUNCOAST_APP_HOST"],
            "SUNCOAST_GATEWAY_HOST": apple_settings["SUNCOAST_GATEWAY_HOST"],
            "SUNCOAST_APP_SLUG": apple_settings["SUNCOAST_APP_SLUG"],
            "SUNCOAST_DISPLAY_NAME": apple_settings["SUNCOAST_APP_NAME"],
        }
        build_number = int(os.environ["GITHUB_RUN_NUMBER"])
        if not 1 <= build_number <= 65535:
            raise ValueError("The Windows file version requires a build number between 1 and 65535")
        policy = target.get("store_capabilities", {})
        if "push_notifications" in policy:
            defines["SUNCOAST_PUSH_NOTIFICATIONS"] = str(policy["push_notifications"]).lower()
        # The SDK is installed as flutter.bat on the Windows runner.
        flutter = shutil.which("flutter")
        if not flutter:
            raise ValueError("The reviewed Flutter SDK is required for this Windows profile")
        run([flutter, "pub", "get", "--enforce-lockfile"], cwd=project)
        run([flutter, "build", "windows", "--release", "--no-pub",
             f"--build-name={apple_settings['MARKETING_VERSION']}", f"--build-number={build_number}",
             *(f"--dart-define={key}={value}" for key, value in defines.items())], cwd=project)
        bundle = project / "build" / "windows" / "x64" / "runner" / "Release"
        if not list(bundle.glob("*.exe")):
            raise ValueError("Flutter did not produce the Windows release executable")
        shutil.make_archive(str(output / f"{app}-{channel}-windows-x64"), "zip", bundle)
        identity = target.get("store_identity")
        if identity:
            build_msix(bundle, output, identity, apple_settings["SUNCOAST_APP_NAME"],
                       apple_settings["MARKETING_VERSION"], build_number, project)
        return
    if project.suffix.lower() not in (".sln", ".csproj", ".wapproj"):
        raise ValueError("Windows targets require a Visual Studio solution or packaging project")
    architecture = target["architecture"]
    if architecture not in ("x86", "x64", "ARM64"):
        raise ValueError("Unknown Windows package architecture")
    apply_windows_manifest(project, target)
    run(["msbuild", str(project), "/restore", "/p:Configuration=Release", f"/p:Platform={architecture}",
         "/p:AppxBundle=Never", "/p:AppxPackageSigningEnabled=false",
         "/p:GenerateAppxPackageOnBuild=true", "/p:UapAppxPackageBuildMode=StoreUpload",
         f"/p:AppxPackageDir={output.as_posix()}/"], cwd=ROOT)
    if not list(output.rglob("*.msixupload")) and not list(output.rglob("*.msix")):
        raise ValueError("MSBuild did not produce a Microsoft Store package")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("platform", choices=("android", "ios", "macos", "windows"))
    parser.add_argument("app")
    parser.add_argument("release_channel", choices=("preview", "production"))
    parser.add_argument("mode", choices=("build", "sign", "upload"))
    parser.add_argument("--android-container", action="store_true", help="Build unsigned Android bundles in Docker")
    parser.add_argument("--unsigned-bundle-dir", type=Path, help="Directory containing the Android build artifact")
    parser.add_argument("--flutter-preview-apk", action="store_true", help="Sign a configured Preview Flutter pilot APK")
    parser.add_argument("--publish-play-production", action="store_true",
                        help="Publish to the public Play track for an opted-in Production app")
    args = parser.parse_args()
    if args.publish_play_production and (args.platform, args.release_channel, args.mode) != (
        "android", "production", "upload"
    ):
        parser.error("The public Play track requires an Android Production upload")
    if args.flutter_preview_apk and (
        (args.platform, args.release_channel, args.mode)
        != ("android", "preview", "sign") or args.unsigned_bundle_dir is None
    ):
        parser.error("Flutter pilot APK signing requires Preview sign mode")

    if args.mode == "sign" and args.platform != "android":
        parser.error("The sign mode is available for Android bundles")
    if args.mode == "upload" and args.platform == "windows":
        raise ValueError("Upload the packaged Windows app in Partner Center")
    if args.mode != "build":
        require_reviewed_revision()

    target = load_profile(args.app, args.release_channel, args.platform)
    if args.publish_play_production:
        if target.get("production_publish_track") != "production":
            raise ValueError("This reviewed profile does not allow public Google Play publishing")
        target = {**target, "track": "production"}
    notes = generate_notes(ROOT, args.app, args.release_channel, args.platform, target)
    upload = args.mode == "upload"
    prefix = (f"native-store-{args.release_channel}" if args.platform in ("android", "ios")
              else f"{args.app}-{args.release_channel}")
    temporary_root = Path(os.environ["RUNNER_TEMP"])
    run_id = configured(os.environ["GITHUB_RUN_ID"], re.compile(r"[0-9]+"), "workflow run ID")
    attempt = configured(os.environ["GITHUB_RUN_ATTEMPT"], re.compile(r"[0-9]+"), "workflow run attempt")
    artifacts = temporary_root / f"suncoast-artifacts-{args.platform}-{run_id}-{attempt}"
    os.umask(0o077)
    with tempfile.TemporaryDirectory(prefix="suncoast-store-", dir=temporary_root) as folder:
        scratch = Path(folder)
        output = scratch / "artifacts"
        output.mkdir()
        if args.flutter_preview_apk:
            sign_flutter_preview_apk(target, prefix, args.unsigned_bundle_dir, output, scratch)
        elif args.platform == "android":
            android(target, args.release_channel, prefix, args.mode, output, scratch,
                    args.android_container, args.unsigned_bundle_dir, notes=notes)
        elif args.platform == "ios" and "app_host" in target:
            ios(target, prefix, upload, output, scratch, notes=notes)
        elif args.platform in ("ios", "macos"):
            apple(args.platform, target, prefix, upload, output, scratch, notes=notes)
        else:
            windows(target, output, args.app, args.release_channel)
            (output / "release-notes.txt").write_text(notes + "\n", encoding="utf-8")

        # Copy only successful build outputs. Keys and auth files stay in the scratch directory.
        shutil.copytree(output, artifacts)
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output_file:
            output_file.write(f"artifacts={artifacts}\n")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as error:
        raise SystemExit(f"Store build failed: {type(error).__name__}" if isinstance(error, subprocess.CalledProcessError) else str(error))

