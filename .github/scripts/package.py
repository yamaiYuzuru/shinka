"""Validate the full native bundles before publishing, including on pull requests."""

from pathlib import Path
import shutil
import sys
import tarfile
import zipfile


def require(path):
    if not path.is_file() or path.stat().st_size == 0:
        raise ValueError(f"Missing or empty build output: {path}")


def package(build, output, target):
    output.mkdir(exist_ok=False)
    if target == "Android":
        apk = build / "app/outputs/flutter-apk/app-debug.apk"
        require(apk)
        with zipfile.ZipFile(apk) as archive:
            if "AndroidManifest.xml" not in archive.namelist() or archive.testzip():
                raise ValueError("Invalid APK")
        shutil.copyfile(apk, output / "Shinka-Android-debug.apk")
        return
    if target == "Linux-x64":
        bundle = build / "linux/x64/release/bundle"
        expected = ["shinka", "lib/libflutter_linux_gtk.so", "lib/libapp.so"]
        format_name = "gztar"
    elif target == "Windows-x64":
        bundle = build / "windows/x64/runner/Release"
        expected = ["shinka.exe", "flutter_windows.dll", "data/app.so"]
        format_name = "zip"
    else:
        raise ValueError("Unknown platform")
    for item in expected + ["data/icudtl.dat", "data/flutter_assets/AssetManifest.bin"]:
        require(bundle / item)
    path = shutil.make_archive(str(output / ("Shinka-" + target)), format_name, bundle)
    if format_name == "zip":
        with zipfile.ZipFile(path) as archive:
            if archive.testzip():
                raise ValueError("Corrupt Windows bundle")
    else:
        with tarfile.open(path) as archive:
            if not archive.getmember("./shinka").mode & 0o111:
                raise ValueError("Linux executable bit missing")


if __name__ == "__main__":
    package(Path("app/build"), Path("deliverables"), sys.argv[1])
