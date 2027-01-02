from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch
from zipfile import ZipFile

import windows_store


class WindowsStoreTest(unittest.TestCase):
    def test_first_submission_and_pending_draft_require_partner_center(self):
        store = Mock()
        for app, message in [
            ({}, "first submission"),
            ({"lastPublishedApplicationSubmission": {"id": "1"},
              "pendingApplicationSubmission": {"id": "2"}}, "pending submission"),
        ]:
            with self.subTest(message=message), self.assertRaisesRegex(ValueError, message):
                windows_store.publish(store, app, Path("fixture.msix"), (1, 0, 6, 0))
        store.assert_not_called()

    def test_upload_replaces_only_the_x64_package(self):
        x64 = {"fileName": "fixture.msix", "fileStatus": "Uploaded", "version": "1.0.5.0", "architecture": "X64"}
        arm64 = {"fileName": "fixture-arm64.msix", "fileStatus": "Uploaded", "version": "1.0.5.0", "architecture": "ARM64"}
        listings = {"en-us": {"baseListing": {"description": "Reviewed listing"}}}
        published = {"applicationPackages": [x64, arm64]}
        draft = {**deepcopy(published), "id": "12", "listings": listings, "fileUploadUrl": "fixture"}
        calls = []

        def request(method, suffix, payload=None):
            calls.append((method, suffix, payload))
            return {("GET", "/submissions/11"): published, ("POST", "/submissions"): draft}.get(
                (method, suffix), {"status": "CommitStarted"},
            )

        def upload(url, archive):
            self.assertEqual(url, "fixture")
            with ZipFile(archive) as contents:
                self.assertEqual(contents.namelist(), ["fixture-1.0.6.0.msix"])
                self.assertEqual(contents.read(contents.namelist()[0]), b"new package")
            calls.append(("UPLOAD", "", None))

        with TemporaryDirectory() as directory, patch.object(windows_store, "upload_archive", upload):
            package = Path(directory) / "fixture.msix"
            package.write_bytes(b"new package")
            windows_store.publish(request, {"lastPublishedApplicationSubmission": {"id": "11"}}, package, (1, 0, 6, 0))

        self.assertEqual([call[:2] for call in calls], [
            ("GET", "/submissions/11"), ("POST", "/submissions"), ("PUT", "/submissions/12"),
            ("UPLOAD", ""), ("POST", "/submissions/12/commit"),
        ])
        payload = calls[2][2]
        self.assertEqual(payload["listings"], listings)
        self.assertEqual(payload["applicationPackages"][0]["fileStatus"], "PendingDelete")
        self.assertEqual(payload["applicationPackages"][1], arm64)
        self.assertEqual(payload["applicationPackages"][2]["fileStatus"], "PendingUpload")


if __name__ == "__main__":
    unittest.main()
