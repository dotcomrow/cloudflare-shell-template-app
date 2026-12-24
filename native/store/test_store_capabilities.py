import json
import os
import plistlib
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from xml.dom import minidom
from xml.etree import ElementTree as ET

import store_capabilities as caps


class StoreCapabilityTests(unittest.TestCase):
    def test_snapshot_is_bound_to_app_and_environment_and_only_accepts_flags(self):
        snapshot = {"version": 1, "app": "internal", "channel": "preview",
                    "push_notifications": True, "associated_domains": False}
        with patch.dict(os.environ, {"SUNCOAST_STORE_CAPABILITIES": json.dumps(snapshot)}):
            self.assertEqual(caps.load_capabilities("internal", "preview"),
                             {"push_notifications": True, "associated_domains": False})
            with self.assertRaisesRegex(ValueError, "match the app and release channel"):
                caps.load_capabilities("internal", "production")
            with self.assertRaisesRegex(ValueError, "match the app and release channel"):
                caps.load_capabilities("other", "preview")
        invalid = (
            (snapshot | {"config": {"secret": "example"}}, "Unsupported field"),
            (snapshot | {"push_notifications": "false"}, "must be booleans"),
            (snapshot | {"version": True}, "match the app and release channel"),
        )
        for value, message in invalid:
            with patch.dict(os.environ, {"SUNCOAST_STORE_CAPABILITIES": json.dumps(value)}):
                with self.assertRaisesRegex(ValueError, message):
                    caps.load_capabilities("internal", "preview")

    def test_missing_snapshot_preserves_reviewed_app_defaults(self):
        with patch.dict(os.environ, {"SUNCOAST_STORE_CAPABILITIES": ""}):
            self.assertEqual(caps.load_capabilities("internal", "preview"), {})

    def test_apple_release_can_add_or_remove_entitlements_without_losing_existing_values(self):
        for platform in ("ios", "macos"):
            with self.subTest(platform=platform), tempfile.TemporaryDirectory() as temporary:
                base = Path(temporary)
                project = base / "App.xcodeproj"
                project.mkdir()
                entitlements = base / "App.entitlements"
                entitlements.write_bytes(plistlib.dumps({"existing": True}))
                target = {"entitlements": entitlements.name, "app_host": "preview.example.com",
                          "store_capabilities": {"push_notifications": True, "associated_domains": True}}
                caps.apply_apple_entitlements(project, target, platform)
                data = plistlib.loads(entitlements.read_bytes())
                self.assertEqual(data, {"existing": True, caps.APPLE_PUSH[platform]: "production",
                                        caps.APPLE_DOMAINS: ["webcredentials:preview.example.com"]})
                caps.verify_apple_entitlements(data, target, platform)
                with self.assertRaisesRegex(ValueError, "Push Notifications"):
                    caps.verify_apple_entitlements(data | {caps.APPLE_PUSH[platform]: "development"}, target, platform)
                target["store_capabilities"] = {"push_notifications": False, "associated_domains": False}
                caps.apply_apple_entitlements(project, target, platform)
                self.assertEqual(plistlib.loads(entitlements.read_bytes()), {"existing": True})

    def test_apple_cannot_disable_the_auth_callback_with_a_store_toggle(self):
        with self.assertRaisesRegex(ValueError, "sign-in callback"):
            caps.apply_apple_entitlements(Path("App.xcodeproj"), {
                "gateway_app_slug": "internal-preview", "store_capabilities": {"associated_domains": False},
            }, "ios")

    def test_android_push_permission_handler_and_verified_host(self):
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary)
            manifest = base / "AndroidManifest.xml"
            manifest.write_text(f"""<manifest xmlns:android="{caps.ANDROID}"><application>
              <activity android:name=".Main"><intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <data android:scheme="https" android:host="preview.example.com"/>
              </intent-filter></activity>
              <service android:name=".Feedback"><intent-filter>
                <action android:name="com.google.firebase.MESSAGING_EVENT"/>
              </intent-filter></service>
              <service android:name=".Unrelated"/>
            </application></manifest>""")
            target = {"app_host": "preview.example.com",
                      "store_capabilities": {"push_notifications": True, "associated_domains": True}}
            caps.apply_android_manifest(base, target, manifest.name)
            name = caps.android_attribute("name")
            data = ET.parse(manifest)
            self.assertEqual(data.find("uses-permission").get(name), "android.permission.POST_NOTIFICATIONS")
            self.assertEqual(data.find(".//activity/intent-filter").get(caps.android_attribute("autoVerify")), "true")
            target["store_capabilities"] = {"push_notifications": False, "associated_domains": False}
            caps.apply_android_manifest(base, target, manifest.name)
            data = ET.parse(manifest)
            self.assertEqual(data.find("uses-permission").get(f"{{{caps.TOOLS}}}node"), "remove")
            self.assertEqual(data.find(".//activity/intent-filter").get(caps.android_attribute("autoVerify")), "false")
            self.assertEqual([node.get(name) for node in data.findall(".//service")], [".Unrelated"])

    def test_windows_preserves_other_domains_and_requires_a_known_wns_activator(self):
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary)
            manifest = base / "Package.appxmanifest"
            manifest.write_text(f"""<Package xmlns="{caps.WINDOWS}" xmlns:uap3="{caps.UAP3}" xmlns:com="{caps.COM}" IgnorableNamespaces="uap3 com">
              <Applications><Application><Extensions>
                <uap3:Extension Category="windows.appUriHandler"><uap3:AppUriHandler><uap3:Host Name="other.example.com"/></uap3:AppUriHandler></uap3:Extension>
                <com:Extension Category="windows.comServer"><com:ComServer><com:ExeServer Executable="app.exe"><com:Class Id="fixture-activator"/><com:Class Id="another-handler"/></com:ExeServer></com:ComServer></com:Extension>
              </Extensions></Application></Applications>
            </Package>""")
            target = {"app_host": "preview.example.com", "wns_com_class": "fixture-activator",
                      "store_capabilities": {"push_notifications": True, "associated_domains": True}}
            caps.apply_windows_manifest(base, target)
            caps.apply_windows_manifest(base, target)
            parsed = minidom.parse(str(manifest))
            self.assertEqual([item.getAttribute("Name") for item in parsed.getElementsByTagNameNS(caps.UAP3, "Host")],
                             ["other.example.com", "preview.example.com"])
            with self.assertRaisesRegex(ValueError, "WNS COM activator"):
                caps.apply_windows_manifest(base, target | {"wns_com_class": "unknown"})
            caps.apply_windows_manifest(base, target | {"store_capabilities": {
                "associated_domains": False, "push_notifications": False,
            }})
            parsed = minidom.parse(str(manifest))
            self.assertEqual([item.getAttribute("Id") for item in parsed.getElementsByTagNameNS(caps.COM, "Class")],
                             ["another-handler"])
            self.assertEqual([item.getAttribute("Name") for item in parsed.getElementsByTagNameNS(caps.UAP3, "Host")],
                             ["other.example.com"])


if __name__ == "__main__":
    unittest.main()
