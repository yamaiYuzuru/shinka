import { parse } from "csv-parse/sync";
import { request } from "undici";
import { z } from "zod";
import { setTimeout as wait } from "node:timers/promises";
import { RecordModel as Store } from "../models/db.js";
import { asset, positive } from "../services/ledger.js";
import { fail } from "../utils/error.js";
export const datasets = z.enum([
  "quote",
  "history",
  "fundamentals",
  "etf",
  "dividends",
  "earnings",
  "upcoming",
  "news",
  "fx",
]);
type Dataset = z.infer<typeof datasets>;
type Asset = z.infer<typeof asset>;
export interface Provider {
  name: string;
  supports: (a: Asset, k: Dataset) => boolean;
  load: (a: Asset, k: Dataset) => Promise<unknown>;
}
async function get(url: string, query: Record<string, string>) {
  const { statusCode, body, headers } = await request(
    url + "?" + new URLSearchParams(query),
    { signal: AbortSignal.timeout(12000), maxRedirections: 0 } as Parameters<
      typeof request
    >[1],
  );
  if (statusCode !== 200) {
    await body.dump();
    throw Object.assign(Error("upstream"), {
      retryAfter: statusCode === 429 ? Number(headers["retry-after"]) || 60 : 0,
    });
  }
  if (query.function === "EARNINGS_CALENDAR") {
    const text = await body.text();
    if (!text.trimStart().startsWith("{")) {
      if (!text.split("\n")[0].includes("reportDate")) throw Error("calendar");
      const data = z
        .array(
          z.object({
            symbol: z.literal(query.symbol),
            reportDate: z.iso.date(),
            fiscalDateEnding: z.string(),
            estimate: z.string(),
            currency: z.string(),
          }),
        )
        .parse(
          parse(text, { columns: true, bom: true, skip_empty_lines: true }),
        );
      return z.record(z.string(), z.unknown()).parse({ data });
    }
    return z.record(z.string(), z.unknown()).parse(JSON.parse(text));
  }
  return z.record(z.string(), z.unknown()).parse(await body.json());
}
const functions = {
  quote: "GLOBAL_QUOTE",
  history: "TIME_SERIES_DAILY",
  fundamentals: "OVERVIEW",
  etf: "ETF_PROFILE",
  dividends: "DIVIDENDS",
  earnings: "EARNINGS",
  upcoming: "EARNINGS_CALENDAR",
  news: "NEWS_SENTIMENT",
  fx: "CURRENCY_EXCHANGE_RATE",
};
const providers: Provider[] = [
  {
    name: "Twelve Data",
    supports: (_, k) =>
      !!process.env.TWELVE_KEY && ["quote", "history"].includes(k),
    async load(a, k) {
      const data = await get(
        "https://api.twelvedata.com/" +
          (k === "quote" ? "quote" : "time_series"),
        {
          symbol: a.symbol,
          exchange: a.exchange,
          interval: "1day",
          apikey: process.env.TWELVE_KEY!,
        },
      );
      if (data.code === 429) throw Object.assign(Error(), { retryAfter: 60 });
      const meta = z
        .object({
          currency: z.literal(a.currency),
          symbol: z.literal(a.symbol),
          exchange: z.literal(a.exchange),
        })
        .parse(data.meta ?? data);
      return k === "quote"
        ? {
            price: positive.parse(data.close),
            asOf: z.string().min(1).parse(data.datetime),
            currency: meta.currency,
          }
        : z
            .array(z.object({ datetime: z.string(), close: positive }))
            .min(1)
            .parse(data.values);
    },
  },
  {
    name: "Alpha Vantage",
    supports: (a, k) =>
      !!process.env.ALPHA_KEY && (!!a.alphaSymbol || k === "fx"),
    async load(a, k) {
      const params: Record<string, string> = {
        function: functions[k],
        apikey: process.env.ALPHA_KEY!,
      };
      if (k === "fx") {
        params.from_currency = a.currency;
        params.to_currency = a.symbol;
      } else params[k === "news" ? "tickers" : "symbol"] = a.alphaSymbol!;
      const data = await get("https://www.alphavantage.co/query", params);
      if (data.Note || data.Information)
        throw Object.assign(Error(), { retryAfter: 3600 });
      if (data["Error Message"] || !Object.keys(data).length) throw Error();
      if (k === "quote") {
        const q = z.record(z.string(), z.string()).parse(data["Global Quote"]);
        if (q["01. symbol"] !== a.alphaSymbol) throw Error();
        return {
          price: positive.parse(q["05. price"]),
          asOf: z.iso.date().parse(q["07. latest trading day"]),
          currency: a.currency,
        };
      }
      if (k === "fx") {
        const q = z
          .record(z.string(), z.string())
          .parse(data["Realtime Currency Exchange Rate"]);
        return {
          rate: positive.parse(q["5. Exchange Rate"]),
          asOf: q["6. Last Refreshed"],
        };
      }
      if (k === "history")
        return Object.entries(
          z
            .record(z.string(), z.record(z.string(), z.string()))
            .parse(data["Time Series (Daily)"]),
        ).map(([datetime, row]) => ({
          datetime,
          close: positive.parse(row["4. close"]),
        }));
      if (k === "news")
        return [
          ...new Map(
            z
              .array(z.looseObject({ url: z.url() }))
              .parse(data.feed)
              .map((n) => [n.url, n]),
          ).values(),
        ];
      return data;
    },
  },
];
export const health = new Map<string, { failures: number; until: number }>();
const next = new Map<string, number>();
export async function fallback(list: Provider[], a: Asset, k: Dataset) {
  for (const p of list.filter((p) => p.supports(a, k))) {
    const state = health.get(p.name) ?? { failures: 0, until: 0 };
    health.set(p.name, state);
    for (let i = 0; i <= Math.min(4, Number(process.env.RETRIES ?? 1)); i++) {
      if (state.until > Date.now() || (next.get(p.name) || 0) > Date.now())
        break;
      const gap = Number(
        process.env.PROVIDER_GAP_MS ??
          (p.name === "Alpha Vantage" ? 3600000 : 10000),
      );
      next.set(p.name, Date.now() + gap);
      try {
        const value = await p.load(a, k);
        state.failures = 0;
        return {
          value,
          source: p.name,
          fetchedAt: new Date().toISOString(),
          timing: "delayed-or-unknown",
        };
      } catch (error) {
        const retry = (error as { retryAfter?: number }).retryAfter;
        if (++state.failures >= 3 || retry) {
          state.until = Date.now() + 1000 * (retry || 300);
          break;
        }
        if (i < Number(process.env.RETRIES ?? 1)) {
          const delay = Math.max(gap, 500 * 2 ** i);
          if (delay > 10000) break;
          await wait(delay);
        }
      }
    }
  }
  return fail(503, "market_unavailable");
}
const inflight = new Map<string, Promise<unknown>>();
export async function market(owner: string, key: string, a: Asset, k: Dataset) {
  const filter = { owner, key: key + ":" + k, kind: "market" };
  const id = owner + filter.key;
  if (!inflight.has(id))
    inflight.set(
      id,
      (async () => {
        const old = await Store.findOne(filter);
        if (
          old &&
          Date.now() - old.updatedAt.getTime() <
            Number(process.env.CACHE_SECONDS ?? 900) * 1000
        )
          return { ...old.data, cached: true };
        try {
          const data = await fallback(providers, a, k);
          await Store.updateOne(filter, { $set: { data } }, { upsert: true });
          return { ...data, cached: false };
        } catch (error) {
          if (old) return { ...old.data, cached: true, stale: true };
          throw error;
        }
      })().finally(() => inflight.delete(id)),
    );
  return inflight.get(id);
}
