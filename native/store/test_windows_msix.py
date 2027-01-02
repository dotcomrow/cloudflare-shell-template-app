import json
import os
import unittest
from unittest.mock import patch
from xml.etree import ElementTree as ET

from windows_msix import FOUNDATION, load_windows_identity, manifest


class WindowsMsixTest(unittest.TestCase):
    def test_selected_app_and_channel_determine_package_identity(self):
        identity = {
            "version": 1, "app": "sample", "channel": "preview", "host": "preview.example.test",
            "storeId": "9AAAABBBBCCC", "packageIdentityName": "Example.Preview",
            "packagePublisher": "CN=Example", "publisherDisplayName": "Example & Company",
        }
        with patch.dict(os.environ, {"SUNCOAST_WINDOWS_STORE_IDENTITY": json.dumps(identity)}):
            self.assertEqual(load_windows_identity("sample", "preview"), identity)
            with self.assertRaisesRegex(ValueError, "match the selected app"):
                load_windows_identity("sample", "production")
        document = manifest(identity, "A & B Preview", "preview.exe", "1.0.42.0")
        root = ET.fromstring(ET.tostring(document.getroot()))
        self.assertEqual(root.find(f"{{{FOUNDATION}}}Identity").attrib, {
            "Name": "Example.Preview", "Publisher": "CN=Example", "Version": "1.0.42.0",
            "ProcessorArchitecture": "x64",
        })
        self.assertEqual(root.findtext(f"./{{{FOUNDATION}}}Properties/{{{FOUNDATION}}}PublisherDisplayName"),
                         "Example & Company")
