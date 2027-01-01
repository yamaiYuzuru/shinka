# Android release identity

Android, Linux and the Windows notification AppUserModelID use `eu.yuzuru.shinka`. Android treats the previous package as a different installation. Reconnect to the same backend and check your account before removing the old app. Local secure storage and notification permissions do not migrate. For FCM register the new package in Firebase and update the Firebase client configuration.

Every distributed APK must use the same release certificate. Keep an encrypted offline backup of the keystore and password. Never commit them. For an existing installation of this ID use its original signing key. Changing the certificate breaks normal updates. Keep debug builds on test devices.

## One-time setup

Run these commands in Bash on a trusted Linux machine with JDK 17, GitHub CLI and repository secret management access. Sign in with gh first. If you already have a release key, skip generation and set SHINKA_KEYSTORE to its absolute path. Use a JKS or PKCS12 store containing exactly one private key with the same password as the store. If necessary, import the original key into a dedicated store with keytool -importkeystore. Preserve the original and verify the certificate before updating users.

```bash
umask 077
export SHINKA_KEYSTORE="$HOME/.local/share/shinka/release.p12"
mkdir -p "$(dirname "$SHINKA_KEYSTORE")"
test ! -e "$SHINKA_KEYSTORE" && keytool -genkeypair -storetype PKCS12 \
  -keystore "$SHINKA_KEYSTORE" -alias shinka -keyalg RSA \
  -keysize 3072 -validity 12000 -dname "CN=Shinka"
```

Only two Actions secrets are required for signing. SHINKA_KEYSTORE_BASE64 contains the Base64-encoded keystore file. SHINKA_STORE_PASSWORD contains its password. Use Settings → Secrets and variables → Actions or run the following commands. The alias is selected automatically.

```bash
(
  set -euo pipefail
  repo=yamaiYuzuru/shinka
  read -rsp 'Store password: ' SHINKA_STORE_PASSWORD; echo
  export SHINKA_STORE_PASSWORD
  java .github/scripts/SigningCertificate.java "$SHINKA_KEYSTORE"
  base64 -w0 "$SHINKA_KEYSTORE" | gh secret set SHINKA_KEYSTORE_BASE64 -R "$repo"
  printf %s "$SHINKA_STORE_PASSWORD" | gh secret set SHINKA_STORE_PASSWORD -R "$repo"
)
```

Run the Shinka workflow on main. The Android job builds a release with the workflow run number as version code. Use a new run for each update. Its signing test uses disposable copies and a temporary certificate. Production signing gets the permanent key only in the trusted signing step. The script verifies the package ID, APK signature and SHA-256 fingerprint against the certificate in the supplied keystore before enabling SFTP. There is no separate fingerprint pin across runs. Replacing the keystore with a different key breaks updates, so restrict secret administration. A missing configuration on main skips Android publication. A partial configuration, mismatched certificate or missing configuration on a release tag fails the job. Pull requests cannot publish. [SFTP secrets](uploads.md) are separate.

## Local releases

Set SHINKA_KEYSTORE and SHINKA_STORE_PASSWORD in a trusted local shell for the existing Gradle release signing configuration. From app run `flutter build apk --release --build-number=N` with an increasing integer in place of N. Check `apksigner verify --print-certs build/app/outputs/flutter-apk/app-release.apk` against the original release fingerprint. Coordinate local version codes with CI. Never distribute an unsigned or debug build.
