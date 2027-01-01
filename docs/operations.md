# Running Shinka

## Debian host

Use a maintained 64-bit Debian release on a host supported by MongoDB 8 (AVX on x86-64). Install Git, OpenSSL, Nginx, Certbot and Docker Engine with BuildKit and the Compose v2 plugin. Follow [Docker's Debian instructions](https://docs.docker.com/engine/install/debian/). Restrict Docker access to trusted administrators. Allow only SSH, HTTP and HTTPS inbound. Protect the host, swap, volumes and backup storage with encryption.

Clone the repository into a private directory. Use the root README commands to generate secrets and start the services. Run `docker compose ps` and `docker compose logs --tail=80 backend`. MongoDB uses an internal Docker network and a named volume, without a published port. This personal installation relies on network isolation and has no separate MongoDB password. Do not attach other applications to that network. Use authenticated MongoDB and a separate least-privilege application user for shared infrastructure.

Set a DNS A or AAAA record for the server. Serve /var/www/html on port 80 for the domain and obtain a certificate.

```bash
sudo certbot certonly --webroot -w /var/www/html -d shinka.example.org
sudo cp infrastructure/nginx.conf /etc/nginx/sites-available/shinka
sudoedit /etc/nginx/sites-available/shinka
sudo ln -s /etc/nginx/sites-available/shinka /etc/nginx/sites-enabled/shinka
sudo nginx -t && sudo systemctl reload nginx
sudo certbot renew --dry-run
```

Replace the example domain throughout. Configure a certificate renewal deploy hook to reload Nginx. Use TRUST_PROXY=1 only behind this single trusted proxy, which replaces X-Forwarded-For. Keep the published backend port bound to loopback. Native clients do not need CORS. Set CORS_ORIGIN to a single authorized HTTPS origin if needed. Access tokens expire after 15 minutes. Session refresh expires after 30 days of inactivity. POST /api/v1/users/password with password and replacement revokes every session. Keep initial registration private until finished.

## Custom host port and health diagnostics

Set `SHINKA_HOST_PORT=901` in the Compose project .env to listen on 127.0.0.1:901. With a custom environment file, also pass it to Compose with --env-file for variable interpolation. Keep the port inside the container at 8080. Remove custom healthcheck overrides that point to the host port. The image checks /api/v1/health on its own loopback interface. For a host Nginx deployment use `proxy_pass http://127.0.0.1:901;` and reload after nginx -t. An Nginx container on the same Compose network uses http://backend:8080 instead.

```bash
docker compose up -d --build --force-recreate --no-deps --wait backend
docker compose ps
docker compose exec -T backend node dist/healthcheck.js
curl -i http://127.0.0.1:901/api/v1/health
docker inspect --format '{{json .State.Health}}' "$(docker compose ps -q backend)"
```

The example assumes MongoDB is already running. A refused TCP connection indicates an unreachable listener. HTTP 503 indicates that the API has lost its database connection. The readiness URLs /, /health, /api/v1 and /api/v1/health accept anonymous GET requests on the backend. A 401 on /api/v1/portfolios requires a valid Bearer token. A 401 with error credentials on POST /api/v1/auth/login means the credentials were rejected. If only the proxy returns 401 on the health path, check its authentication rules and forwarding destination. Never delete the database volume to troubleshoot a login error.

## Updates and recovery

Stop writes for a consistent standalone database backup. Run from the checkout. The scripts use the Compose project and database named shinka. Archive files contain sensitive account, session and financial data. Store them encrypted off host with their checksum files.

```bash
docker compose stop backend
archive=$(infrastructure/backup.sh /srv/private/shinka-backups)
docker compose start backend
infrastructure/restore.sh "$archive" shinka_recovery_check
docker compose exec mongo mongosh shinka_recovery_check --eval 'db.records.countDocuments()'
```

The restore script refuses a nonempty target and never drops the live database. Compare document counts, indexes and sample ledger totals against the expected backup. To cut over, stop the backend, update the database suffix in the Compose MONGO_URI to the checked recovery database, remove old sessions and Dot bindings from the restored database, rotate JWT_SECRET, and recreate the backend. Update both scripts' database names before the next backup or restore. Keep the prior database for rollback. SHA-256 detects accidental damage. Protect the checksum independently against tampering.

Back up before each update. Fetch and review the release diff, check out the chosen revision, run `docker compose config -q`, then `docker compose up -d --build --wait`. Confirm health, login and known balances. Initial schema creation and indexes run on startup. This version has no migration from older financial schemas. Future incompatible migrations must be rehearsed on a restored copy before cutover. Roll back with the previous revision and its matching backup. Never use down -v for an update.

## Client builds

Install Flutter 3.44.0 and run `flutter doctor -v`. From app run `flutter pub get --enforce-lockfile`, `flutter analyze` and `flutter test`. Flutter engine downloads and Gradle require network access including storage.googleapis.com.

* Linux requires clang, cmake, ninja-build, pkg-config, libgtk-3-dev, libsecret-1-dev, libjsoncpp-dev and a working Secret Service keyring. Run `flutter build linux --release` and distribute the entire build/linux/x64/release/bundle directory.
* Android requires JDK 17, Android SDK 36, platform tools, accepted SDK licenses and the Gradle-requested NDK. Use `flutter build apk --debug` for device checks. For update-compatible releases use the [Android signing guide](android-signing.md).
* On Windows install Visual Studio with Desktop development with C++, CMake, the Windows SDK and Developer Mode. Run `flutter build windows --release`. Distribute the Release folder under build/windows/x64/runner. Package and sign for distribution, then verify notification registration on the target machine.

## Notifications and privacy

Linux and Windows use local notifications while the WebSocket client runs. Quiet hours in Europe/Berlin and cooldowns suppress outbound notifications. In-app records remain accessible. External delivery is best effort. Enable external in the user's notification settings to send a category and severity to the operator's HTTPS NTFY_URL (including topic, optional NTFY_TOKEN) or DISCORD_WEBHOOK. Use private topics. Neither destination receives portfolio totals. Summary messages currently include a count.

Android FCM is optional. Create a Firebase Android app for eu.yuzuru.shinka and enable the HTTP v1 messaging API. Mount a restricted service-account JSON file read-only into the backend, readable by its node user. Set FCM_SERVICE_ACCOUNT to its in-container path. Do not embed that file in Flutter. Supply Firebase client configuration via --dart-define=FCM_APP_ID=..., FCM_API_KEY, FCM_SENDER and FCM_PROJECT, each with its own --dart-define. Restrict the Firebase client key to this app. Enable Android Push in settings. Registration associates a device token with its session. Push data includes an internal asset ID and reference for navigation. Logging out while offline cannot revoke the remote session until expiry. These native and external transports still require real-device testing.

This application makes no automatic trade decisions. Treat remote articles, notifications and reports as untrusted. Only administer trusted provider accounts. Redact secrets and personal logs in bug reports. The encrypted device cache is for offline reading. A sign-out deletes the local session and cached records. There is no offline write synchronization.
