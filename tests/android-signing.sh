#!/usr/bin/env bash
# Test-only key and disposable APKs. Nothing here enters deliverables.
set -euo pipefail
umask 077
dir=$(mktemp -d)
trap 'rm -rf -- "$dir"' EXIT
tools="${ANDROID_HOME:?}/build-tools/36.0.0"
if [[ $# -eq 1 ]]; then
  cp "$1" "$dir/input.apk"
else
  printf '%s\n' '<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="eu.yuzuru.shinka"><uses-sdk android:minSdkVersion="24"/><application/></manifest>' > "$dir/AndroidManifest.xml"
  "$tools/aapt" package -M "$dir/AndroidManifest.xml" -I "$ANDROID_HOME/platforms/android-36/android.jar" -F "$dir/input.apk"
fi
export SHINKA_STORE_PASSWORD=$(openssl rand -hex 24)
export GITHUB_OUTPUT="$dir/output" GITHUB_STEP_SUMMARY="$dir/summary"
keytool -genkeypair -keystore "$dir/test.p12" -storepass:env SHINKA_STORE_PASSWORD -alias test -keyalg RSA -keysize 2048 -validity 2 -dname CN=Test
export SHINKA_KEYSTORE_BASE64=$(base64 -w0 "$dir/test.p12")
expected=$(keytool -exportcert -keystore "$dir/test.p12" -storepass:env SHINKA_STORE_PASSWORD -alias test | sha256sum | cut -d' ' -f1)
for version in first second; do
  cp "$dir/input.apk" "$dir/$version.apk"
  bash .github/scripts/sign-android.sh "$dir/$version.apk"
  "$tools/apksigner" verify --print-certs "$dir/$version.apk" | grep -F "certificate SHA-256 digest: $expected"
done
[[ $(grep -c '^signed=true$' "$dir/output") == 2 ]]
: > "$dir/output"
if SHINKA_STORE_PASSWORD=incorrect bash .github/scripts/sign-android.sh "$dir/input.apk" 2>"$dir/password.log"; then
  echo 'Unexpectedly accepted a wrong password' >&2
  exit 1
fi
keytool -genkeypair -keystore "$dir/test.p12" -storepass:env SHINKA_STORE_PASSWORD -alias extra -keyalg RSA -keysize 2048 -validity 2 -dname CN=Extra
export SHINKA_KEYSTORE_BASE64=$(base64 -w0 "$dir/test.p12")
if bash .github/scripts/sign-android.sh "$dir/input.apk" 2>"$dir/ambiguous.log"; then
  echo 'Unexpectedly accepted multiple signing keys' >&2
  exit 1
fi
grep -q "Expected exactly one private signing key" "$dir/ambiguous.log"
[[ ! -s "$dir/output" ]]
