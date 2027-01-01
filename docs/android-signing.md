# Android release identity

Android, Linux and the Windows notification AppUserModelID use `eu.yuzuru.shinka`. Android treats the previous package as a different installation. Reconnect to the same backend and check your account before removing the old app. Local secure storage and notification permissions do not migrate. For FCM register the new package in Firebase and update the Firebase client configuration.

Every distributed APK must use the same release certificate. Keep an encrypted offline backup of the keystore, alias and passwords. Never commit them. For an existing installation of this ID use its original signing key. Changing the certificate breaks normal updates. Keep debug builds on test devices.

## One-time setup

Run these commands in Bash on a trusted Linux machine with JDK 17, GitHub CLI and repository secret management access. Sign in with gh first. If you already have a release key, skip generation and set SHINKA_KEYSTORE and SHINKA_ALIAS to its absolute path and alias.

```bash
umask 077
export SHINKA_KEYSTORE="$HOME/.local/share/shinka/release.p12"
export SHINKA_ALIAS=shinka
mkdir -p "$(dirname "$SHINKA_KEYSTORE")"
test ! -e "$SHINKA_KEYSTORE" && keytool -genkeypair -storetype PKCS12 \
  -keystore "$SHINKA_KEYSTORE" -alias "$SHINKA_ALIAS" -keyalg RSA \
  -keysize 3072 -validity 12000 -dname "CN=Shinka"
```

Set the five Actions secrets under Settings → Secrets and variables → Actions. The commands below supply them via standard input. For a newly generated PKCS12 file use the store password for both passwords. For a JKS with a separate key password enter it at the second prompt.

```bash
(
  set -euo pipefail
  repo=yamaiYuzuru/shinka
  read -rsp 'Store password: ' SHINKA_STORE_PASSWORD; echo
  read -rsp 'Key password (Enter for same): ' SHINKA_KEY_PASSWORD; echo
  export SHINKA_STORE_PASSWORD
  fingerprint=$(keytool -exportcert -keystore "$SHINKA_KEYSTORE" \
    -storepass:env SHINKA_STORE_PASSWORD -alias "$SHINKA_ALIAS" | sha256sum | cut -d' ' -f1)
  base64 -w0 "$SHINKA_KEYSTORE" | gh secret set SHINKA_KEYSTORE_BASE64 -R "$repo"
  printf %s "$SHINKA_STORE_PASSWORD" | gh secret set SHINKA_STORE_PASSWORD -R "$repo"
  printf %s "${SHINKA_KEY_PASSWORD:-$SHINKA_STORE_PASSWORD}" | gh secret set SHINKA_KEY_PASSWORD -R "$repo"
  printf %s "$SHINKA_ALIAS" | gh secret set SHINKA_ALIAS -R "$repo"
  printf %s "$fingerprint" | gh secret set SHINKA_CERT_SHA256 -R "$repo"
)
```

Run the Shinka workflow on main. The Android job builds a release with the workflow run number as version code. Use a new run for each update. Its signing test uses disposable copies and a temporary certificate. Production signing gets the permanent key only in the trusted signing step. The script verifies the package ID, APK signature and SHA-256 certificate fingerprint before enabling SFTP. A missing configuration on main skips Android publication. A partial configuration, mismatched certificate or missing configuration on a release tag fails the job. Pull requests cannot publish. [SFTP secrets](uploads.md) are separate.

## Local releases

Set SHINKA_KEYSTORE, SHINKA_ALIAS, SHINKA_STORE_PASSWORD and SHINKA_KEY_PASSWORD in a trusted local shell for the existing Gradle release signing configuration. From app run `flutter build apk --release --build-number=N` with an increasing integer in place of N. Check `apksigner verify --print-certs build/app/outputs/flutter-apk/app-release.apk` against the pinned fingerprint. Coordinate local version codes with CI. Never distribute an unsigned or debug build.
