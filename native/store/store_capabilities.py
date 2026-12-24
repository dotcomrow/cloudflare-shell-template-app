"""Apply a restricted app/environment capability snapshot to reviewed store targets."""

import json
import os
import plistlib
import re
from pathlib import Path
from xml.dom import minidom
from xml.etree import ElementTree as ET

CAPABILITIES = ("push_notifications", "associated_domains")
APPLE_DOMAINS = "com.apple.developer.associated-domains"
APPLE_PUSH = {"ios": "aps-environment", "macos": "com.apple.developer.aps-environment"}
ANDROID = "http://schemas.android.com/apk/res/android"
ANDROID_PUSH_SETTING = "systems.suncoast.platform.push_notifications_enabled"
TOOLS = "http://schemas.android.com/tools"
WINDOWS = "http://schemas.microsoft.com/appx/manifest/foundation/windows10"
UAP3 = "http://schemas.microsoft.com/appx/manifest/uap/windows10/3"
COM = "http://schemas.microsoft.com/appx/manifest/com/windows10"
HOST = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*)+")


def load_capabilities(app, channel):
    """Read only typed capability flags. Store identities and paths stay in source."""
    raw = os.environ.get("SUNCOAST_STORE_CAPABILITIES", "")
    if not raw:
        return {}
    if len(raw) > 1024:
        raise ValueError("Store capability snapshot is too large")
    try:
        data = json.loads(raw)
    except (UnicodeError, ValueError):
        raise ValueError("Store capability snapshot must be JSON") from None
    if (not isinstance(data, dict) or type(data.get("version")) is not int or data["version"] != 1
            or data.get("app") != app or data.get("channel") != channel):
        raise ValueError("Store capability snapshot must match the app and release channel")
    if set(data) - {"version", "app", "channel", *CAPABILITIES}:
        raise ValueError("Unsupported field in store capability snapshot")
    if any(type(data[key]) is not bool for key in CAPABILITIES if key in data):
        raise ValueError("Store capability values must be booleans")
    return {key: data[key] for key in CAPABILITIES if key in data}


def capability_file(project, target, key, default):
    value = target.get(key, default)
    if not isinstance(value, str) or Path(value).is_absolute():
        raise ValueError("Platform capability files must be relative to the reviewed project")
    parent = (project if project.is_dir() else project.parent).resolve()
    path = (parent / value).resolve()
    if not path.is_relative_to(parent) or not path.is_file():
        raise ValueError(f"Configure an existing {key} in the reviewed store profile")
    return path


def app_host(target):
    host = target.get("app_host")
    if not isinstance(host, str) or not HOST.fullmatch(host):
        raise ValueError("Associated Domains requires the reviewed app hostname")
    return host


def apply_apple_entitlements(project, target, platform):
    policy = target.get("store_capabilities", {})
    if not policy:
        return
    if policy.get("associated_domains") is False and target.get("gateway_app_slug"):
        raise ValueError("Associated Domains is required by this Apple app's sign-in callback")
    default = "Runner/Release.entitlements" if platform == "macos" else (
        "Runner/Runner.entitlements" if target.get("client") == "flutter" else "Suncoast.entitlements"
    )
    path = capability_file(project.parent, target, "entitlements", default)
    entitlements = plistlib.loads(path.read_bytes())
    if "associated_domains" in policy:
        if policy["associated_domains"]:
            domains = list(entitlements.get(APPLE_DOMAINS, []))
            host = app_host(target)
            if not any(isinstance(value, str) and (
                value.endswith(":" + host) or value == "webcredentials:$(SUNCOAST_APP_HOST)"
            ) for value in domains):
                domains.append("webcredentials:" + host)
            entitlements[APPLE_DOMAINS] = domains
        else:
            entitlements.pop(APPLE_DOMAINS, None)
    if "push_notifications" in policy:
        if policy["push_notifications"]:
            entitlements[APPLE_PUSH[platform]] = "production"
        else:
            entitlements.pop(APPLE_PUSH[platform], None)
    path.write_bytes(plistlib.dumps(entitlements))


def requested_apple_capabilities(target):
    policy = target.get("store_capabilities", {})
    return tuple(name for enabled, name in (
        (policy.get("associated_domains"), "ASSOCIATED_DOMAINS"),
        (policy.get("push_notifications"), "PUSH_NOTIFICATIONS"),
    ) if enabled is True)


def verify_apple_entitlements(entitlements, target, platform):
    policy = target.get("store_capabilities", {})
    if "push_notifications" in policy:
        push = entitlements.get(APPLE_PUSH[platform])
        if (policy["push_notifications"] and push != "production") or (not policy["push_notifications"] and push is not None):
            raise ValueError("The signed Apple archive does not match the configured Push Notifications setting")
    if "associated_domains" in policy:
        domains = entitlements.get(APPLE_DOMAINS, [])
        if policy["associated_domains"]:
            host = app_host(target)
            if not isinstance(domains, list) or not any(
                isinstance(value, str) and value.endswith(":" + host) for value in domains
            ):
                raise ValueError("The signed Apple archive is missing the configured associated domain")
        elif domains:
            raise ValueError("The signed Apple archive still contains Associated Domains")


def android_attribute(name):
    return f"{{{ANDROID}}}{name}"


def apply_android_manifest(project, target, default):
    policy = target.get("store_capabilities", {})
    if not policy:
        return
    path = capability_file(project, target, "manifest", default)
    ET.register_namespace("android", ANDROID)
    ET.register_namespace("tools", TOOLS)
    tree = ET.parse(path, parser=ET.XMLParser(target=ET.TreeBuilder(insert_comments=True)))
    manifest = tree.getroot()
    if "push_notifications" in policy:
        name = "android.permission.POST_NOTIFICATIONS"
        permission = manifest.find(f"uses-permission[@{android_attribute('name')}='{name}']")
        message_handlers = [
            service for service in manifest.findall("./application/service")
            if service.find(f"intent-filter/action[@{android_attribute('name')}='com.google.firebase.MESSAGING_EVENT']")
            is not None
        ]
        if policy["push_notifications"] and not message_handlers:
            raise ValueError("Enable Push Notifications only for an Android app with a Firebase message handler")
        application = manifest.find("application")
        if application is None:
            raise ValueError("The Android capability manifest must have an application")
        if not policy["push_notifications"]:
            for handler in message_handlers:
                application.remove(handler)
        setting = application.find(f"meta-data[@{android_attribute('name')}='{ANDROID_PUSH_SETTING}']")
        if setting is None:
            setting = ET.SubElement(application, "meta-data", {android_attribute("name"): ANDROID_PUSH_SETTING})
        setting.set(android_attribute("value"), str(policy["push_notifications"]).lower())
        if permission is None:
            permission = ET.Element("uses-permission", {android_attribute("name"): name})
            manifest.insert(0, permission)
        if policy["push_notifications"]:
            permission.attrib.pop(f"{{{TOOLS}}}node", None)
        else:
            # Firebase libraries can declare this permission in their own manifest.
            permission.set(f"{{{TOOLS}}}node", "remove")
    if "associated_domains" in policy:
        host = app_host(target)
        verified = []
        for intent in manifest.findall(".//intent-filter"):
            for data in intent.findall("data"):
                if (data.get(android_attribute("scheme")) == "https"
                        and data.get(android_attribute("host")) in (host, "${suncoastAppHost}")):
                    verified.append(intent)
                    break
        if policy["associated_domains"] and not verified:
            raise ValueError("Associated Domains requires an HTTPS App Links handler for the reviewed hostname")
        for intent in verified:
            if not policy["associated_domains"] and any(
                data.get(android_attribute("path")) == "/auth/callback" for data in intent.findall("data")
            ):
                raise ValueError("Associated Domains is required by this Android app's sign-in callback")
            intent.set(android_attribute("autoVerify"), str(policy["associated_domains"]).lower())
    tree.write(path, encoding="utf-8", xml_declaration=True)


def apply_windows_manifest(project, target):
    policy = target.get("store_capabilities", {})
    if not policy:
        return
    path = capability_file(project, target, "manifest", "Package.appxmanifest")
    doc = minidom.parse(str(path))
    root = doc.documentElement
    apps = root.getElementsByTagNameNS(WINDOWS, "Application")
    if len(apps) != 1:
        raise ValueError("The Windows capability manifest must have one application")
    app = apps[0]
    if "push_notifications" in policy:
        # A reviewed Windows App SDK client must already register its WNS COM activator.
        activator = target.get("wns_com_class")
        classes = [item for item in app.getElementsByTagNameNS(COM, "Class")
                   if activator and item.getAttribute("Id").lower() == activator.lower()]
        if policy["push_notifications"]:
            if not classes:
                raise ValueError("Windows Push Notifications requires a reviewed WNS COM activator")
        else:
            for item in classes:
                server = item.parentNode
                server.removeChild(item)
                if not server.getElementsByTagNameNS(COM, "Class"):
                    parent = server.parentNode
                    parent.removeChild(server)
                    if not list(node for node in parent.childNodes if node.nodeType == node.ELEMENT_NODE):
                        parent.parentNode.removeChild(parent)
    if "associated_domains" in policy:
        host = app_host(target)
        handlers = app.getElementsByTagNameNS(UAP3, "AppUriHandler")
        for handler in handlers:
            for domain in list(handler.getElementsByTagNameNS(UAP3, "Host")):
                if domain.getAttribute("Name") == host:
                    handler.removeChild(domain)
            if not any(node.nodeType == node.ELEMENT_NODE for node in handler.childNodes):
                extension = handler.parentNode
                extension.parentNode.removeChild(extension)
        if policy["associated_domains"]:
            root.setAttribute("xmlns:uap3", UAP3)
            ignorable = root.getAttribute("IgnorableNamespaces").split()
            root.setAttribute("IgnorableNamespaces", " ".join(dict.fromkeys([*ignorable, "uap3"])))
            extensions = next((node for node in app.childNodes if node.localName == "Extensions"), None)
            if extensions is None:
                extensions = doc.createElementNS(WINDOWS, "Extensions")
                app.appendChild(extensions)
            extension = doc.createElementNS(UAP3, "uap3:Extension")
            extension.setAttribute("Category", "windows.appUriHandler")
            handler = doc.createElementNS(UAP3, "uap3:AppUriHandler")
            domain = doc.createElementNS(UAP3, "uap3:Host")
            domain.setAttribute("Name", host)
            handler.appendChild(domain)
            extension.appendChild(handler)
            extensions.appendChild(extension)
    path.write_bytes(doc.toxml(encoding="utf-8"))
