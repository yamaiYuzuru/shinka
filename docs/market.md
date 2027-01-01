# Accounting and market data

## Financial conventions

Each portfolio has a single settlement currency (EUR by default). Instruments have independent listing currencies. Use one UUID per listing and enter the exchange, symbol, currency, sector, country and any known ISIN and WKN. Search operates on the personal catalog. Confirm the provider's listing and unit, especially for subunits such as pence and cross-listed UCITS funds.

All stored booking amounts and rates use decimal strings. The accounting engine uses decimal.js with 48 significant digits and half-even rounding. Flutter converts amounts only for display and chart coordinates. Positive inputs have up to 16 integer and 12 fractional digits. The sign follows the booking type. Transactions are replayed in date order with insertion order breaking ties. No margin or short selling is supported.

| Booking | Meaning of price and quantity |
| --- | --- |
| deposit, withdrawal | Gross amount. Fees and taxes reduce cash. External flows affect invested capital. |
| buy, reinvest | Unit price times units plus fees and taxes. Reinvestment spends available cash. |
| sell | Unit price times units less fees and tax. Remove proportional weighted-average basis. |
| dividend, interest | Total gross payment. Net equals gross less tax and fee. |
| split | Price zero, quantity equals new units per old unit. Preserve total basis. |

Use fx as the number of base units per transaction currency unit on that date. Fees and tax are in the same currency as price. Store the rate used by the broker for reproducibility. GET /api/v1/fx/USD/EUR?date=2025-01-03 requests an ECB reference cross-rate for the latest common observation on or before that date within seven days. It does not change the ledger. PUT /api/v1/fx/USD/EUR and PUT /api/v1/assets/{id}/quote accept value, source and asOf (ISO date) to enter manual observations. Automatic updates can replace them after cache expiry. Missing marks leave totals unavailable. Check source, price date and cache age before using a valuation.

CSV is UTF-8, comma-delimited, in exactly this order. Use GET /portfolios/{id}/csv and POST /portfolios/{id}/transactions with text/csv under /api/v1. For JSON submit one row as an object. Each ID must remain unique within its portfolio. An identical POST is idempotent while the entry exists. Edit by PUT or remove by DELETE at /transactions/{entry} under the portfolio. A rejected import leaves the existing ledger unchanged. Up to 1,000 entries per import, 1 MB per request and 10,000 entries per portfolio. Asset IDs must already exist in the user's catalog.

```csv
id,date,type,asset,quantity,price,currency,fx,fee,tax
example-1,2025-01-02,deposit,,1,500,EUR,,0,0
```

Total profit is marked assets plus cash less net external capital. Dividends already credited to cash are counted once. TWR links snapshot returns with external flows assumed at period end. The first snapshot establishes the baseline. Daily performance requires consecutive dates. Snapshots are recorded observations and do not retroactively restate after edits. XIRR uses actual days over 365 and bisection for conventional cash flows with up to 500 dated net amounts. Unsupported sequences and missing inputs can return null. Trailing net yield divides net dividends over 365 days by securities value. Yield on cost uses open basis. A sale can distort both measures because past distributions remain included. Allocation percentages use total portfolio value, with cash left outside the security groups. ETF sectors represent entered classifications, without look-through.

The hypothetical simulator uses monthly periods. Enter annual price appreciation excluding dividends, annual distribution yield, relative yearly growth of that yield, nominal cash interest, end-of-month contributions and a tax percentage on distributions and interest. Price appreciation compounds at the equivalent monthly rate. Interest accrues on opening cash. Monthly payments make immediate and monthly strategies identical. Annual reinvestment invests the year's pool with accrued interest in month twelve, then repeats. Each reinvestment deducts a fee. The simulation does not forecast taxes on realized gains or execution prices.

## Providers and validation limits

No API credentials are required to start. Set secrets in the server's .env and recreate the backend. Do not put keys in app configuration. Review each plan for the exact exchange, asset class, latency, request weight, storage and display rights before enabling it. An open-source software license does not grant data redistribution rights.

| Adapter | Intended service | Configuration and constraints |
| --- | --- | --- |
| [Twelve Data](https://twelvedata.com/docs) | Quote and daily history | TWELVE_KEY, exact provider exchange and symbol. Responses must match symbol, exchange and currency. Check [plans](https://twelvedata.com/pricing). |
| [Alpha Vantage](https://www.alphavantage.co/documentation/) | Quote fallback, daily history, company overview, ETF profile, dividends, historical earnings, earnings calendar, news and FX | ALPHA_KEY and an explicit alphaSymbol for the specific listing. FX uses currency codes. Verify the mapping yourself. Check [support](https://www.alphavantage.co/support/). |
| [ECB](https://data.ecb.europa.eu/help/api/overview) | Dated FX reference rates | Public EXR CSV requests. Reference rates can differ from execution rates. |
| [Finnhub](https://finnhub.io/docs/api) and [FMP](https://site.financialmodelingprep.com/developer/docs) | Candidates only | No adapters in this release. |

The environment blocked official documentation and data access with HTTP 403. Current quotas, free-tier terms, commercial licensing, Xetra, US listing and UCITS coverage have **not** been verified. No feed is advertised as real-time. Test a known listing and reconcile its price, currency, timestamp and corporate actions with an independent authorized source before use. Verify that caching and retaining snapshots are permitted. Delete stored data when required by the license.

Default application pacing is one Alpha request per hour and one Twelve request per ten seconds. These are local settings, not vendor limits. PROVIDER_GAP_MS overrides both. CACHE_SECONDS defaults to 900. RETRIES defaults to one, capped at four. Long cooldowns defer retries to future requests. The server shares concurrent requests by owner, asset and dataset, persists successful responses, marks stale fallback, and opens a circuit after repeated failures or quota notices. Current health and rate state are per process. Health checks summarize previous attempts. Scheduled jobs use CRON_QUOTE, CRON_VALUATION, CRON_SNAPSHOT, CRON_NEWS, CRON_DIVIDENDS, CRON_EARNINGS, CRON_UPCOMING, CRON_FX, CRON_HEALTH, CRON_RESEARCH and CRON_SUMMARY. Use a five-field cron expression or off. Berlin scheduling handles DST. Price jobs check weekday sessions in Berlin or New York. Exchange holidays, half-days, live entitlements and plan-weighted quota tracking remain open.

News alerts require an enabled asset alert and matching comma-separated provider topic names in newsCategories. Price rules compare successive observed quotes. Manual updates or cache hits may skip a crossing. Inspect /api/v1/jobs for last run results and /api/v1/providers for circuit status.
