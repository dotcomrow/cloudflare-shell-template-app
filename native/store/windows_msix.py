"""Build Microsoft Store packages from a reviewed Flutter Windows release."""

import json
import os
from pathlib import Path
import re
import shutil
import subprocess
from xml.etree import ElementTree as ET
from zipfile import ZipFile

FOUNDATION = "http://schemas.microsoft.com/appx/manifest/foundation/windows10"
UAP = "http://schemas.microsoft.com/appx/manifest/uap/windows10"
RESTRICTED = "http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
IDENTITY_FIELDS = {
    "storeId": r"[A-Z0-9]{12}",
    "packageIdentityName": r"[A-Za-z0-9.-]{3,50}",
    "packagePublisher": r"[^\x00-\x1f\x7f]{1,256}",
    "publisherDisplayName": r"[^\x00-\x1f\x7f]{1,256}",
    "host": r"[a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*)+",
}


def load_windows_identity(app, channel):
    raw = os.environ.get("SUNCOAST_WINDOWS_STORE_IDENTITY", "")
    if not raw:
        return None
    try:
        identity = json.loads(raw) if len(raw) <= 2048 else None
    except ValueError:
        identity = None
    if (not isinstance(identity, dict) or set(identity) != {"version", "app", "channel", *IDENTITY_FIELDS}
            or type(identity["version"]) is not int or identity["version"] != 1
            or (identity["app"], identity["channel"]) != (app, channel)):
        raise ValueError("Windows Store identity must match the selected app and environment")
    for field, pattern in IDENTITY_FIELDS.items():
        value = identity[field]
        if not isinstance(value, str) or not re.fullmatch(pattern, value):
            raise ValueError(f"Invalid Windows Store {field}")
    labels = identity["host"].split(".")
    if len(identity["host"]) > 253 or any(len(label) > 63 for label in labels):
        raise ValueError("Invalid Windows Store app hostname")
    return identity


def manifest(identity, app_name, executable, version):
    root = ET.Element("Package", {
        "xmlns": FOUNDATION, "xmlns:uap": UAP, "xmlns:rescap": RESTRICTED,
        "IgnorableNamespaces": "uap rescap",
    })
    ET.SubElement(root, "Identity", {
        "Name": identity["packageIdentityName"], "Publisher": identity["packagePublisher"],
        "Version": version, "ProcessorArchitecture": "x64",
    })
    properties = ET.SubElement(root, "Properties")
    ET.SubElement(properties, "DisplayName").text = app_name
    ET.SubElement(properties, "PublisherDisplayName").text = identity["publisherDisplayName"]
    ET.SubElement(properties, "Logo").text = r"Assets\StoreLogo.png"
    resources = ET.SubElement(root, "Resources")
    ET.SubElement(resources, "Resource", {"Language": "en-us"})
    dependencies = ET.SubElement(root, "Dependencies")
    ET.SubElement(dependencies, "TargetDeviceFamily", {
        "Name": "Windows.Desktop", "MinVersion": "10.0.19041.0", "MaxVersionTested": "10.0.26100.0",
    })
    ET.SubElement(dependencies, "PackageDependency", {
        "Name": "Microsoft.VCLibs.140.00.UWPDesktop",
        "Publisher": "CN=Microsoft Corporation, O=Microsoft Corporation, L=Redmond, S=Washington, C=US",
        "MinVersion": "14.0.30704.0",
    })
    applications = ET.SubElement(root, "Applications")
    application = ET.SubElement(applications, "Application", {
        "Id": "App", "Executable": executable, "EntryPoint": "Windows.FullTrustApplication",
    })
    ET.SubElement(application, "uap:VisualElements", {
        "DisplayName": app_name, "Description": app_name, "BackgroundColor": "transparent",
        "Square44x44Logo": r"Assets\Square44x44Logo.png",
        "Square150x150Logo": r"Assets\Square150x150Logo.png",
    })
    capabilities = ET.SubElement(root, "Capabilities")
    ET.SubElement(capabilities, "Capability", {"Name": "internetClient"})
    ET.SubElement(capabilities, "rescap:Capability", {"Name": "runFullTrust"})
    return ET.ElementTree(root)


def makeappx():
    executable = shutil.which("makeappx.exe")
    if executable:
        return executable
    kits = Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")) / "Windows Kits/10/bin"
    candidates = [path for path in kits.glob("*/x64/makeappx.exe")
                  if re.fullmatch(r"[0-9]+(?:\.[0-9]+){3}", path.parents[1].name)]
    if not candidates:
        raise ValueError("Install the Windows SDK with MakeAppx")
    return str(max(candidates, key=lambda path: tuple(map(int, path.parents[1].name.split(".")))))


def build_msix(bundle, output, identity, app_name, marketing_version, build_number, project):
    executables = list(bundle.glob("*.exe"))
    if len(executables) != 1:
        raise ValueError("The Windows Store package requires one application executable")
    executable = executables[0]
    parts = marketing_version.split(".")
    if len(parts) != 3 or any(not part.isascii() or not part.isdecimal() or int(part) > 65535 for part in parts):
        raise ValueError("A three-part numeric Windows marketing version is required")
    # Microsoft reserves the fourth version segment for Store processing.
    version = f"{int(parts[0])}.{int(parts[1])}.{build_number}.0"
    icon = project / "web/icons/Icon-512.png"
    if not icon.is_file():
        raise ValueError("Provide the Flutter app's web/icons/Icon-512.png for Store package artwork")
    stage = output.parent / "msix-package"
    shutil.copytree(bundle, stage)
    assets = stage / "Assets"
    assets.mkdir(exist_ok=True)
    subprocess.run(["pwsh", "-NoProfile", "-NonInteractive", "-File",
                    str(Path(__file__).with_name("windows_msix_assets.ps1")), str(icon), str(assets)], check=True)
    manifest(identity, app_name, executable.name, version).write(
        stage / "AppxManifest.xml", encoding="utf-8", xml_declaration=True,
    )
    package = output / f"{identity['app']}-{identity['channel']}-windows-x64.msix"
    subprocess.run([makeappx(), "pack", "/d", str(stage), "/p", str(package), "/o"], check=True)
    with ZipFile(package) as archive:
        actual = ET.fromstring(archive.read("AppxManifest.xml")).find(f"{{{FOUNDATION}}}Identity")
        if (actual is None or actual.get("Name") != identity["packageIdentityName"] or
                actual.get("Publisher") != identity["packagePublisher"] or actual.get("Version") != version or
                actual.get("ProcessorArchitecture") != "x64" or executable.name not in archive.namelist()):
            raise ValueError("Packaged Windows app identity or executable did not match the release")
    print(f"Created Windows MSIX for Store product {identity['storeId']} ({version}).")
