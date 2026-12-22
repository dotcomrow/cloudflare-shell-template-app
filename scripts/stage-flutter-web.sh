#!/usr/bin/env bash
set -euo pipefail

dart_defines=$(node scripts/flutter-web-profile.mjs)
if [[ -z "$dart_defines" ]]; then
  exit 0
fi
defines=()
while IFS= read -r definition; do
  defines+=("--dart-define=$definition")
done <<< "$dart_defines"

revision=493b58a7f990b9f69491a0116208c713946ece77
tag=refs/tags/3.50.3
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT

if command -v flutter >/dev/null 2>&1; then
  flutter_bin=$(command -v flutter)
  # Validate the SDK used by CI and local builds against the managed build pin.
  "$flutter_bin" --version --machine | FLUTTER_REVISION="$revision" node -e '
    const version = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    if (version.frameworkRevision !== process.env.FLUTTER_REVISION) {
      throw new Error("Unexpected Flutter SDK revision");
    }
  '
else
  sdk="$scratch/flutter"
  git init --quiet "$sdk"
  git -C "$sdk" fetch --quiet --depth=1 https://github.com/flutter/flutter.git "$tag:$tag"
  if [[ $(git -C "$sdk" rev-parse "$tag^{commit}") != "$revision" ]]; then
    echo "Unexpected Flutter SDK revision" >&2
    exit 1
  fi
  git -C "$sdk" checkout --quiet --detach "$revision"
  flutter_bin="$sdk/bin/flutter"
fi

(
  cd "native/apps/${SUNCOAST_WEB_APP}"
  "$flutter_bin" pub get --enforce-lockfile
  "$flutter_bin" build web --no-pub --no-web-resources-cdn --pwa-strategy=none --base-href /flutter/ \
    --output "$scratch/web" "${defines[@]}"
)

test -s "$scratch/web/index.html"
test -s "$scratch/web/flutter_bootstrap.js"
test -s "$scratch/web/main.dart.js"
node --check "$scratch/web/flutter_bootstrap.js"
test -d .open-next/assets
mkdir .open-next/assets/flutter
cp -R "$scratch/web/." .open-next/assets/flutter/
source_revision="native/apps/${SUNCOAST_WEB_APP}/.suncoast-source.json"
if [[ -f "$source_revision" ]]; then
  cp "$source_revision" .open-next/assets/flutter/source-revision.json
fi
# The pinned Flutter SDK emits an empty compatibility service worker with --pwa-strategy=none.
rm -f .open-next/assets/flutter/flutter_service_worker.js .open-next/assets/flutter/flutter.js.map
