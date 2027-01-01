#!/usr/bin/env bash
# Sign a prebuilt APK outside Gradle. Never expose signing credentials to build plugins.
set -euo pipefail
umask 077
apk=${1:?Expected APK path}
tools="${ANDROID_HOME:?Android SDK required}/build-tools/36.0.0"
package=$("$tools/aapt" dump badging "$apk" | awk -F"'" '/^package: / {print $2}')
[[ "$package" == eu.yuzuru.shinka ]] || { echo "Unexpected Android package: $package" >&2; exit 1; }

required=(SHINKA_KEYSTORE_BASE64 SHINKA_STORE_PASSWORD SHINKA_ALIAS SHINKA_KEY_PASSWORD SHINKA_CERT_SHA256)
missing=()
for field in "${required[@]}"; do
  if [[ -z "${!field:-}" ]]; then missing+=("$field"); fi
done
if (( ${#missing[@]} )); then
  if (( ${#missing[@]} == ${#required[@]} )) && [[ ${GITHUB_REF:-} == refs/heads/main ]]; then
    echo "::warning::No Android signing configuration. Release build checked, Android upload disabled."
    echo "Android signing and publication skipped. Configure SHINKA signing secrets." >> "${GITHUB_STEP_SUMMARY:?}"
    exit 0
  fi
  echo "Missing signing settings: ${missing[*]}" >&2
  exit 1
fi

work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
printf '%s' "$SHINKA_KEYSTORE_BASE64" | base64 --decode > "$work/key"
unset SHINKA_KEYSTORE_BASE64
"$tools/apksigner" sign --ks "$work/key" --ks-key-alias "$SHINKA_ALIAS" \
  --ks-pass env:SHINKA_STORE_PASSWORD --key-pass env:SHINKA_KEY_PASSWORD \
  --out "$work/signed.apk" "$apk"
unset SHINKA_STORE_PASSWORD SHINKA_KEY_PASSWORD
certs=$("$tools/apksigner" verify --verbose --print-certs "$work/signed.apk")
actual=$(awk '/^Signer #[0-9]+ certificate SHA-256 digest:/ {print $NF}' <<< "$certs")
expected=${SHINKA_CERT_SHA256//:/}
if [[ ! $expected =~ ^[[:xdigit:]]{64}$ || ${actual,,} != "${expected,,}" ]]; then
  echo 'Signing certificate mismatch. Refusing publication.' >&2
  exit 1
fi
mv "$work/signed.apk" "$apk"
echo "Verified Android signature for $package."
if [[ -n ${GITHUB_OUTPUT:-} ]]; then echo 'signed=true' >> "$GITHUB_OUTPUT"; fi
