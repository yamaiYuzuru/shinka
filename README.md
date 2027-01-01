<img src="app/assets/shinka.png" width="82" alt="Shinka">

# Shinka

Shinka is a self-hosted portfolio journal and research client. Enter transactions, inspect prices and sources, and compare your assessment with optional Dot reports. There is no brokerage or order execution interface.

**Development release.** Use fictional data while evaluating it. The API and database have been exercised together. Hosted CI builds Windows and Linux release bundles and an Android release APK. Device testing, signing, live feeds, push delivery and distribution rights still need validation. See [the implementation checklist](ROADMAP.md) before trusting results with real money.

## Try it

With Flutter 3.44.0, Dart 3.12 and desktop prerequisites from [the build guide](docs/operations.md), run these commands.

```sh
cd app
flutter pub get --enforce-lockfile
flutter run -d linux
```

Select **Demo · simulierte Daten** on the sign-in screen. This read-only dataset lives entirely in the Flutter client. It makes no requests for financial information.

## Start a private server

From the repository root on a machine with Docker Engine and Compose v2, create fresh secrets once. Preserve them on updates.

```bash
umask 077
if [ ! -e .env ]; then
  printf 'JWT_SECRET=%s\nBOOTSTRAP_TOKEN=%s\n' "$(openssl rand -hex 48)" "$(openssl rand -hex 32)" > .env
fi
docker compose up -d --build --wait
curl -fsS http://127.0.0.1:8080/api/v1/health
```

Open the Flutter client on the same desktop, enter the origin `http://127.0.0.1:8080` and choose **Ersteinrichtung**. Use a valid email address, a password of 12–128 characters and the bootstrap token from the private file. Only the first administrator can register. Remove BOOTSTRAP_TOKEN and recreate the backend. For other devices use [HTTPS](docs/operations.md).

1. Create a EUR portfolio with the plus icon. In Portfolio add an Einzahlung (deposit). Use a positive gross amount.
2. In Werte create an instrument with its exact exchange and currency. Add a dated reference price with its source or request a quote from a [configured provider](docs/market.md).
3. Record a Kauf (purchase), including fractional units, unit price, fees and any conversion rate. For foreign positions also supply a current exchange rate. A dash means a valuation input is missing.
4. Tap a booking to edit it. CSV export and import use the same schema and preserve booking IDs. See [financial conventions](docs/market.md).
5. Optionally connect [Dot](docs/dot.md). Evaluate the cited material independently.

## Development

Use Node.js 24 and MongoDB 8. Start a dedicated test database on the loopback interface. The tests create and drop random test databases there.

```bash
docker run -d --name shinka-tests -p 127.0.0.1:27018:27017 mongo:8.0
cd backend
npm ci
npm run build
npm run lint
npm test
```

For hot reload, start a separate local MongoDB on 27017, stop any Compose backend using port 8080, then run `node --env-file=../.env --import tsx --watch src/app.ts` from backend. The default development database is shinka. Set MONGO_URI to override. For client checks run `flutter analyze` and `flutter test` from app.

The Express server exposes generated OpenAPI 3.1 at `GET /api/v1/openapi.json`. Use Bearer access tokens and JSON. Successful data responses wrap results in `data`. Collection endpoints accept page, limit (up to 200), sort (asc or desc), q and asset where relevant. Errors include an error code and optionally invalid field paths. Conflicting writes return 409. Refresh tokens rotate on every successful refresh. POST /logout revokes the active session. Use an Authorization header for the WebSocket at /api/v1/events and reconnect after refreshing.

## Architecture and license

The backend owns money calculations, sessions, provider credentials, schedules and MongoDB. User-owned records are partitioned by owner, kind and key. Each portfolio is an optimistically versioned document, so a replay and write can succeed atomically without a replica set. Keep a single backend instance for this release. The native Material 3 client uses Riverpod, GoRouter, Dio, fl_chart, secure storage and an AES-GCM encrypted Sembast response cache. Market responses and AI reports remain separate from the ledger.

The existing [GNU AGPL version 3](LICENSE) applies. Keep source available as required by the license when deploying modifications. Provider data and third-party dependencies have separate terms.

## Build downloads

Configure the [permanent Android signing key](docs/android-signing.md) before publishing Android updates. See [external SFTP publication](docs/uploads.md) for workflow triggers, server layout, required Actions secrets and integrity checks.
