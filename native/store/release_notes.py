"""Generate store-safe notes from the reviewed app source and store profile."""

import json


def generate_notes(root, app, channel, platform, target):
    source = root / "native" / "apps" / app / ".suncoast-source.json"
    categories = json.loads(source.read_text(encoding="utf-8")).get("categories", {}) if source.is_file() else {}
    name = target.get("display_name") or f"Suncoast {app.replace('-', ' ').title()}"
    version = target.get("version")
    heading = f"{name} {version}" if version else name
    if channel == "preview" and not name.endswith(" Preview"):
        heading += " Preview"
    changes = target.get("release_notes", [])
    if not isinstance(changes, list) or any(
        not isinstance(line, str) or not line.strip() or not line.isprintable() for line in changes
    ):
        raise ValueError("Store release notes must be a list of plain-text lines")
    if not changes:
        changes = []
        if categories.get("interface"):
            changes.append("Updated app screens or content.")
        if categories.get(platform):
            changes.append("Updated the app for this platform.")
    return "\n".join([heading, *changes] if changes else [heading, "This build includes the latest approved app version."])


def play_release_notes(notes):
    # Keep the note inside Play's per-language text limit, including emoji.
    limit = 500
    if len(notes.encode("utf-16-le")) // 2 > limit:
        text = notes.encode("utf-16-le")[:2 * (limit - 1)].decode("utf-16-le", errors="ignore").rstrip() + "…"
    else:
        text = notes
    return [{"language": "en-US", "text": text}]
