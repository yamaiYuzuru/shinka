import { historicalFx } from "../providers/ecb.js";
import { annualized, linked } from "../services/performance.js";
import { simulate, scenario } from "../services/scenario.js";
import express, { Router } from "express";
import { z } from "zod";
import { parse } from "csv-parse/sync";
import { stringify } from "csv-stringify/sync";
import { collection, find } from "../repositories/records.js";
import {
  asset,
  currency,
  entry,
  replay,
  type Entry,
} from "../services/ledger.js";
import { market, datasets } from "../providers/market.js";
import { RecordModel as Store } from "../models/db.js";
import { fail } from "../middleware/auth.js";
import { Decimal } from "decimal.js";
export const portfolio = Router();
collection(portfolio, "assets", asset);
collection(
  portfolio,
  "portfolios",
  z.strictObject({
    name: z.string().trim().min(1).max(80),
    base: currency.default("EUR"),
    entries: z.array(entry).max(0).default([]),
  }),
);
collection(portfolio, "snapshots");
portfolio.get("/assets/:id/:dataset", async (req, res) => {
  const doc = await find(res.locals.owner, "assets", req.params.id);
  res.json({
    data: await market(
      doc.owner,
      doc.key,
      doc.data,
      datasets.parse(req.params.dataset),
    ),
  });
});
export async function valuation(
  owner: string,
  data: { entries: Entry[]; base: string },
) {
  const marks: Record<string, string> = {},
    sources: Record<string, unknown> = {};
  for (const id of new Set(data.entries.map((e) => e.asset).filter(Boolean))) {
    const doc = await find(owner, "assets", id);
    const currency = doc.data.currency;
    const quote = await Store.findOne({
      owner,
      kind: "market",
      key: id + ":quote",
    });
    const fx =
      currency === data.base
        ? null
        : await Store.findOne({
            owner,
            kind: "market",
            key: currency + data.base + ":fx",
          });
    if (quote && (currency === data.base || fx)) {
      marks[doc.key] = new Decimal(quote.data.value.price)
        .mul(fx?.data.value.rate ?? 1)
        .toString();
      const oldest = Math.min(
        quote.updatedAt.getTime(),
        fx?.updatedAt.getTime() ?? Infinity,
      );
      sources[doc.key] = {
        quote: quote.data,
        fx: fx?.data,
        cached: true,
        stale:
          Date.now() - oldest > Number(process.env.CACHE_SECONDS ?? 900) * 1000,
      };
    }
  }
  return { ...replay(data.entries, data.base, marks), sources };
}
portfolio.get("/fx/:from/:to", async (req, res) => {
  const from = currency.parse(req.params.from),
    to = currency.parse(req.params.to);
  if (req.query.date) {
    const date = z.iso
      .date()
      .refine((d) => d <= new Date().toISOString().slice(0, 10))
      .parse(req.query.date);
    res.json({ data: await historicalFx(res.locals.owner, from, to, date) });
    return;
  }
  res.json({
    data: await market(
      res.locals.owner,
      from + to,
      { symbol: to, currency: from, exchange: "FX", type: "stock", name: from },
      "fx",
    ),
  });
});
portfolio.get("/portfolios/:id/:view", async (req, res) => {
  const doc = await find(res.locals.owner, "portfolios", req.params.id);
  const entries: Entry[] = doc.data.entries;
  const view = req.params.view;
  if (view === "csv") {
    res.type("text/csv").send(
      stringify(entries, {
        header: true,
        columns: Object.keys(entry.shape),
        escape_formulas: true,
      }),
    );
    return;
  }
  const result = await valuation(doc.owner, doc.data);
  const views = new Map<string, unknown>([
    ["valuation", result],
    ["transactions", entries],
    ["cash", result.history],
    ["holdings", result.holdings],
    ["dividends", entries.filter((e) => e.type === "dividend")],
    ["interest", entries.filter((e) => e.type === "interest")],
  ]);
  if (!views.has(view)) fail(404, "missing");
  res.json({ data: views.get(view) });
});
portfolio.use(express.text({ type: "text/csv", limit: "1mb" }));
portfolio.all("/portfolios/:id/transactions{/:entry}", async (req, res) => {
  const doc = await find(res.locals.owner, "portfolios", req.params.id);
  const list: Entry[] = doc.data.entries;
  const key = req.params.entry;
  if (req.method === "POST" && !key) {
    const rows = req.is("text/csv")
      ? parse(req.body, {
          bom: true,
          columns: (header: string[]) => {
            const expected = Object.keys(entry.shape);
            if (header.join(",") !== expected.join(","))
              fail(400, "csv_header");
            return expected;
          },
          skip_empty_lines: true,
          cast: (v) => v || undefined,
        })
      : [req.body];
    for (const row of z.array(entry).min(1).max(1000).parse(rows)) {
      const existing = list.find((e) => e.id === row.id);
      if (existing && JSON.stringify(existing) !== JSON.stringify(row))
        fail(409, "id_reused");
      if (!existing) list.push(row);
    }
  } else if (key) {
    const i = list.findIndex((e) => e.id === key);
    if (i < 0) fail(404, "missing");
    if (req.method === "DELETE") list.splice(i, 1);
    else if (req.method === "PUT")
      list[i] = entry.parse({ ...req.body, id: key });
    else fail(405, "method");
  } else fail(405, "method");
  if (list.length > 10000) fail(422, "ledger_limit");
  for (const id of new Set(list.map((e) => e.asset).filter(Boolean)))
    await find(doc.owner, "assets", id);
  replay(list, doc.data.base);
  doc.markModified("data");
  await doc.save();
  res.json({ data: list });
});
portfolio.post("/simulate", (req, res) =>
  res.json({
    data: { hypothetical: true, results: simulate(scenario.parse(req.body)) },
  }),
);
portfolio.get("/performance/:id", async (req, res) => {
  const doc = await find(res.locals.owner, "portfolios", req.params.id);
  const result = await valuation(doc.owner, doc.data);
  const date = new Date().toLocaleDateString("sv-SE", {
    timeZone: "Europe/Berlin",
  });
  const points = await Store.find({
    owner: doc.owner,
    kind: "snapshots",
    "data.portfolio": doc.key,
    "data.date": { $lt: date },
  }).sort({ "data.date": 1 });
  const series = points.map((p) => p.data);
  series.push({
    date,
    total: result.total?.toString() ?? null,
    invested: result.invested.toString(),
  });
  const allocations: Record<string, Record<string, string>> = {};
  const movers: {
    asset: string;
    change: Decimal;
    asOf: string;
    source: string;
  }[] = [];
  const latest = points.at(-1)?.data;
  let dividends = new Decimal(0);
  for (const e of doc.data.entries as Entry[])
    if (
      e.type === "dividend" &&
      Date.parse(date) - Date.parse(e.date) < 365 * 86400000
    ) {
      dividends = dividends.add(
        new Decimal(e.price)
          .minus(e.tax)
          .minus(e.fee)
          .mul(e.fx ?? 1),
      );
    }
  for (const p of result.holdings) {
    if (!result.total?.gt(0) || !p.market) continue;
    const a = (await find(doc.owner, "assets", p.asset)).data;
    const previous = latest?.sources?.[p.asset]?.quote;
    const quote = (
      result.sources[p.asset] as {
        quote?: { source: string; value: { price: string; asOf: string } };
      }
    )?.quote;
    if (
      p.units.gt(0) &&
      previous &&
      quote &&
      quote.value.asOf > previous.value.asOf &&
      !(doc.data.entries as Entry[]).some(
        (e) =>
          e.type === "split" && e.asset === p.asset && e.date > latest.date,
      )
    ) {
      movers.push({
        asset: p.asset,
        change: new Decimal(quote.value.price)
          .div(previous.value.price)
          .sub(1)
          .mul(100),
        source: quote.source,
        asOf: quote.value.asOf,
      });
    }
    for (const group of ["name", "sector", "country", "currency"]) {
      const key = String(a[group] || "—");
      const dist = (allocations[group] ??= Object.create(null));
      dist[key] = new Decimal(dist[key] || 0)
        .add(p.market.div(result.total).mul(100))
        .toString();
    }
  }
  const market = result.total?.sub(result.cash);
  res.json({
    data: {
      ...linked(series),
      movers: movers.sort((a, b) => b.change.cmp(a.change)),
      xirr: result.total
        ? annualized(doc.data.entries, date, result.total)
        : null,
      allocations,
      netYield: market?.gt(0) ? dividends.mul(100).div(market) : null,
      yieldOnCost: result.cost.gt(0)
        ? dividends.mul(100).div(result.cost)
        : null,
    },
  });
});
