"""Select and compile Flutter using a reviewed Android store profile."""

import argparse
import os
import re
import shutil
import tempfile
from pathlib import Path

from release import APPLE_HOST, PRODUCT_ID, ROOT, SLUG, configured, load_profile, root_path, run
from store_capabilities import apply_android_manifest

CLIENTS = ("managed", "web-wrapper", "flutter-pilot")
CHANNELS = ("preview", "production")


def plan(app, channel, client):
    android = load_profile(app, channel, "android")
    implementation = android.get("client", "web-wrapper") if client == "managed" else client
    if implementation == "web-wrapper":
        return {"client": implementation}
    if implementation not in ("flutter", "flutter-pilot"):
        raise ValueError("Unknown Android client in store profile")
    if implementation == "flutter-pilot" and channel != "preview":
        raise ValueError("Flutter pilot builds require a Preview profile")

    project = root_path(ROOT, f"native/apps/{configured(app, SLUG, 'app')}")
    if not (project / "pubspec.yaml").is_file() or not (project / "android").is_dir():
        raise ValueError("The app needs an Android Flutter project")
    flutter = load_profile(app, channel, "flutter")
    return {
        "client": implementation,
        "project": project,
        "package_id": configured(
            android.get("pilot_package_id") if implementation == "flutter-pilot" else android["package_id"],
            PRODUCT_ID, "Android package ID"),
        "display_name": configured(flutter["display_name"], re.compile(r"[A-Za-z0-9 ._-]{1,80}"), "app name"),
        "app_host": configured(flutter["app_host"], APPLE_HOST, "app hostname"),
        "gateway_host": configured(flutter["gateway_host"], APPLE_HOST, "gateway hostname"),
        "app_slug": configured(flutter["gateway_app_slug"], SLUG, "gateway app slug"),
        "store_capabilities": android.get("store_capabilities", {}),
        "manifest": android.get("manifest", "app/src/main/AndroidManifest.xml"),
    }


def compile_bundle(settings):
    if settings["client"] != "flutter":
        raise ValueError("This profile does not select the Flutter client")
    run_number = int(configured(os.environ["GITHUB_RUN_NUMBER"], re.compile(r"[1-9][0-9]{0,7}"), "run number"))
    run_attempt = int(configured(os.environ["GITHUB_RUN_ATTEMPT"], re.compile(r"[1-9][0-9]?"), "run attempt"))
    # Use the same version code sequence as earlier releases on this Play listing.
    if run_number > 20_000_000:
        raise ValueError("The Android version code is outside the allowed range")
    version = run_number * 100 + run_attempt
    project = settings["project"]
    settings_env = {
        "SUNCOAST_APP_HOST": settings["app_host"],
        "SUNCOAST_APP_SLUG": settings["app_slug"],
        "SUNCOAST_GATEWAY_HOST": settings["gateway_host"],
        "SUNCOAST_DISPLAY_NAME": settings["display_name"],
        "SUNCOAST_BUILD_VERSION": str(version),
    }
    policy = settings.get("store_capabilities", {})
    if "push_notifications" in policy:
        settings_env["SUNCOAST_PUSH_NOTIFICATIONS"] = str(policy["push_notifications"]).lower()
    apply_android_manifest(project / "android", settings, "app/src/main/AndroidManifest.xml")
    environment = {
        **os.environ,
        **settings_env,
        "SUNCOAST_ANDROID_PACKAGE_ID": settings["package_id"],
        "SUNCOAST_FLUTTER_SIDELOAD": "no",
    }
    run(["flutter", "pub", "get", "--enforce-lockfile"], cwd=project, env=environment)
    run(
        ["flutter", "build", "appbundle", "--no-pub", "--build-number", str(version),
         *(f"--dart-define={key}={value}" for key, value in settings_env.items())],
        cwd=project, env=environment,
    )
    output = Path(tempfile.mkdtemp(prefix="flutter-play-", dir=os.environ["RUNNER_TEMP"]))
    shutil.copyfile(
        project / "build/app/outputs/bundle/release/app-release.aab",
        output / f"{settings['package_id']}.aab",
    )
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("plan", "build"))
    parser.add_argument("app")
    parser.add_argument("release_channel", choices=CHANNELS)
    parser.add_argument("client", choices=CLIENTS)
    args = parser.parse_args()
    settings = plan(args.app, args.release_channel, args.client)
    outputs = {"client": settings["client"]}
    if settings["client"] == "flutter-pilot":
        outputs["pilot_package_id"] = settings["package_id"]
        apply_android_manifest(settings["project"] / "android", settings, "app/src/main/AndroidManifest.xml")
        policy = settings["store_capabilities"]
        if "push_notifications" in policy:
            outputs["push_notifications"] = str(policy["push_notifications"]).lower()
    if args.mode == "build":
        outputs["artifacts"] = compile_bundle(settings)
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output_file:
        for key, value in outputs.items():
            output_file.write(f"{key}={value}\n")


if __name__ == "__main__":
    main()
