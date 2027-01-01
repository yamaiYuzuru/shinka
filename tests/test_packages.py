import os
from pathlib import Path
import sys
import tarfile
import tempfile
import unittest
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / ".github/scripts"))
from package import package


class Packages(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.out = self.root / "deliverables"

    def bundle(self, folder, files):
        for item in [*files, "data/icudtl.dat", "data/flutter_assets/AssetManifest.bin"]:
            path = self.root / folder / item
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b"fixture")

    def test_windows_contains_libraries_and_assets(self):
        self.bundle("windows/x64/runner/Release",
                    ["shinka.exe", "flutter_windows.dll", "data/app.so", "plugin.dll"])
        package(self.root, self.out, "Windows-x64")
        with zipfile.ZipFile(next(self.out.iterdir())) as archive:
            self.assertIn("plugin.dll", archive.namelist())
            self.assertIn("data/app.so", archive.namelist())

    def test_linux_executable(self):
        folder = "linux/x64/release/bundle"
        self.bundle(folder, ["shinka", "lib/libflutter_linux_gtk.so", "lib/libapp.so"])
        os.chmod(self.root / folder / "shinka", 0o755)
        package(self.root, self.out, "Linux-x64")
        with tarfile.open(next(self.out.iterdir())) as archive:
            self.assertTrue(archive.getmember("./shinka").mode & 0o111)

    def test_reject_incomplete(self):
        self.bundle("windows/x64/runner/Release", ["shinka.exe"])
        with self.assertRaises(ValueError):
            package(self.root, self.out, "Windows-x64")

    def test_debug_apk(self):
        path = self.root / "app/outputs/flutter-apk/app-debug.apk"
        path.parent.mkdir(parents=True)
        with zipfile.ZipFile(path, "w") as archive:
            archive.writestr("AndroidManifest.xml", "fixture")
        package(self.root, self.out, "Android")
        self.assertEqual((self.out / "Shinka-Android-debug.apk").read_bytes(), path.read_bytes())
