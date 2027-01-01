import test from "node:test";
import assert from "node:assert/strict";
import { entry, replay } from "../src/services/ledger.js";
import { fallback } from "../src/providers/market.js";
test("fractional shares, FX, fees, dividend net, realized and unrealized", () => {
  const asset = "c02e17f9-ed60-4e8d-92be-900c67fd52d5";
  const list = [
    { type: "deposit", price: "100" },
    { type: "buy", quantity: "1.5", price: "10", fee: "1" },
    { type: "dividend", price: "5", tax: "1" },
    { type: "sell", quantity: "0.75", price: "12" },
  ].map((e, i) =>
    entry.parse({
      ...e,
      id: String(i),
      date: "2020-01-01",
      asset,
      currency: "USD",
      fx: "0.8",
    }),
  );
  const r = replay(list, "EUR", { [asset]: "12" });
  assert.equal(r.realized.toString(), "0.8");
  assert.equal(r.profit?.toString(), "6.6");
  assert.equal(r.dividends.toString(), "3.2");
  assert.throws(() => replay(list.slice(1), "EUR"));
  assert.equal(replay(list, "EUR").total, null);
});
test("fallback", async () => {
  process.env.PROVIDER_GAP_MS = "0";
  const result = await fallback(
    [
      {
        name: "down",
        supports: () => true,
        load: async () => {
          throw Error();
        },
      },
      { name: "up", supports: () => true, load: async () => ({ price: "1" }) },
    ],
    {
      name: "example",
      symbol: "ABC",
      currency: "EUR",
      exchange: "XETR",
      type: "stock",
    },
    "quote",
  );
  assert.equal(result.source, "up");
});
import { simulate } from "../src/services/scenario.js";
test("annual cash reinvestment includes interest exactly once", () => {
  const r = simulate({
    capital: "1000",
    savings: "0",
    priceReturn: "0",
    yield: "12",
    growth: "0",
    interest: "12",
    fee: "1",
    tax: "0",
    years: 1,
  });
  assert.equal(r[4].total, "1126.83");
  assert.equal(r[3].total, "1125.83");
  assert.equal(r[3].cash, "0.00");
  assert.equal(r[3].income, "120.00");
});
import { annualized, linked } from "../src/services/performance.js";
import { Decimal } from "decimal.js";
test("cash-flow adjusted return and conventional XIRR", () => {
  const r = linked([
    { date: "2025-01-01", total: "100", invested: "100" },
    { date: "2025-01-02", total: "120", invested: "110" },
  ]);
  assert.equal(r.twr?.toString(), "10");
  assert.equal(
    annualized(
      [
        entry.parse({
          id: "i",
          date: "2025-01-01",
          type: "deposit",
          price: "100",
          currency: "EUR",
        }),
      ],
      "2026-01-01",
      new Decimal(110),
    ),
    "10.00000000",
  );
});
import { crossRate } from "../src/providers/ecb.js";
test("ECB cross rates require a common published date", () => {
  const csv =
    "CURRENCY,TIME_PERIOD,OBS_VALUE\nUSD,2025-01-03,1.20\nGBP,2025-01-03,0.90\nUSD,2025-01-06,1.25";
  assert.deepEqual(crossRate(csv, "USD", "GBP", "2025-01-06"), {
    asOf: "2025-01-03",
    rate: "0.750000000000",
  });
  assert.throws(() => crossRate(csv, "USD", "GBP", "2025-01-02"));
});
import { scenario } from "../src/services/scenario.js";
import { report } from "../src/schemas/research.js";
test("malformed decimals and links fail with validation errors", () => {
  assert.equal(
    scenario.safeParse({ priceReturn: "abc", tax: "foo" }).success,
    false,
  );
  assert.equal(entry.safeParse({ quantity: "foo" }).success, false);
  assert.equal(
    report.safeParse({ type: "stock", sources: [{ url: "not a URL" }] })
      .success,
    false,
  );
});
