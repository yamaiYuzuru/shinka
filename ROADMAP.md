# Shinka release checklist

Development milestone 0.1. Completed items describe implemented paths. Partial items need more work or live verification. Unchecked items are release work. Hosted CI builds the native clients. Real-device validation and live integrations remain release gates.

## 1 · Repository, persistence and authentication

- [x] Strict Node/TypeScript service, indexed Mongoose documents, single-admin bootstrap, Argon2id, rotating refresh tokens, session revocation and authenticated WebSocket
- [x] Private Compose database and non-root backend with persistent storage and health probes
- [ ] Independent security audit, disaster recovery exercises on a production-like host and recovery options for lost admin access

## 2 · Ledger and data

- [x] Portfolios, stocks and ETFs, user catalog search, fractional buys and sales, deposits, withdrawals, fees, tax, splits, reinvestment, interest, dividends, editable ledger, CSV round-trip and idempotent imports
- [x] Decimal weighted basis, realized and unrealized gains, cash history, daily snapshots, net returns, yields, allocation, linked daily TWR and conventional XIRR
- **Partial** Historical rates, provider fallback, singleflight, persistent cache, backoff, circuits and health state. HTTP fixtures cover some response formats. Verify live Alpha Vantage, Twelve Data and ECB responses, licensing and plan limits.
- [ ] Global instrument lookup, automatic corporate-action reconciliation beyond entered splits, multicurrency cash subaccounts, exact intraday time weighting, price history backfill and restating snapshots after corrections

## 3 · Client

- [x] Android, Linux and Windows projects, Shinka artwork, Material 3 themes, adaptive navigation, dashboard, assets, portfolios, transaction forms, cache encryption and isolated read-only demo
- **Partial** German and English interface, interactive charts, source metadata, settings, watchlist and asset comparisons. Some controls use schema field names or raw provider views. The client reads the first page of collections. Theme and learning preferences reset on restart.
- [ ] Complete translation and accessibility review, signed release APK, device tests, chart usability testing and end-to-end remote sign-in on each platform

## 4 · Research

- [x] Scoped key lifecycle, polling tasks, validated stock and ETF claims, indexed evidence, chronological reports, duplicate checks and deterministic numeric differences
- **Partial** Claim categories, source freshness and stable event codes. The server cannot verify the truth of claims or automatically reconcile conflicting publications.
- [ ] Cross-source fact checking, robust semantic event matching, computed ETF look-through and portfolio overlap, live Dot producer validation

## 5 · Monitoring and income

- [x] Configurable Berlin schedules, execution logs, in-process overlap protection, manual and periodic research requests, news URL deduplication, alert thresholds, severity, in-app history, read flags, cooldown and quiet hours
- [x] Net monthly and annual dividends, annual growth, gross total, reinvestment and cash entries
- **Partial** Scheduled earnings and distribution data, topic filters, change records, count summaries, native alerts, FCM, ntfy and Discord. WebSocket receipt and duplicate suppression tested. Native and external delivery, deep links, holidays and early closes need verification.
- [ ] Durable notification outbox, distributed locking, active provider probes, granular dividend change classification and a forward distribution estimate based on confirmed holdings

## 6 · Scenarios and education

- [x] Five reinvestment choices, hypothetical annual trajectories, fees, taxes, price growth, dividend growth and cash interest
- **Partial** Three research visibility modes, notes, thesis, predictions, metric explanations, transaction and report markers, and side-by-side histories or metrics
- [ ] Richer learning exercises, linked explanations of price moves and normalized cross-provider comparison

## 7 · Release evidence

- [x] Node build, lint, formatting, nine automated tests against MongoDB and mocked providers, production dependency audit
- [x] Flutter dependency lock check, analysis, debug asset bundle, four unit and widget tests including encrypted cache, demo and responsive navigation
- [x] Docker image, Compose startup, registration, booking and backup recovery into a separate database
- [x] Dynamic OpenAPI, CI workflow, deployment, provider and Dot guides
- [x] GitHub Actions built and packaged Windows x64, Linux x64 and Android debug, built the backend image and tested the external SFTP uploader against a local OpenSSH subsystem.
- [ ] Validate Nginx/HTTPS and signing, confirm vendor rights and test all external transports with restricted credentials

The local cloud workspace returned HTTP 403 for storage.googleapis.com Flutter GTK and Android Maven artifacts. Windows packaging requires a Windows runner. The provider documentation sites checked here also denied access. See [market data](docs/market.md) and [operations](docs/operations.md).
