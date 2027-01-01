import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher } from "undici";
import { connect } from "../src/models/db.js";
import { health, market } from "../src/providers/market.js";
import mongoose from "mongoose";
test("mocked HTTP quota response trips circuit, falls back once and persists quotes and earnings", async (t) => {
  await connect("mongodb://127.0.0.1:27018/test_" + randomUUID());
  const original = getGlobalDispatcher(),
    agent = new MockAgent();
  agent.disableNetConnect();
  setGlobalDispatcher(agent);
  t.after(async () => {
    setGlobalDispatcher(original);
    await agent.close();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  process.env.TWELVE_KEY = randomUUID();
  process.env.ALPHA_KEY = randomUUID();
  process.env.PROVIDER_GAP_MS = "0";
  const asset = {
    name: "Sample",
    symbol: "ABC",
    currency: "EUR",
    exchange: "XETR",
    alphaSymbol: "ABC.DE",
    type: "stock" as const,
  };
  agent
    .get("https://api.twelvedata.com")
    .intercept({ path: /^\/quote/ })
    .reply(429, "", { headers: { "retry-after": "120" } });
  const alpha = agent.get("https://www.alphavantage.co");
  alpha.intercept({ path: /GLOBAL_QUOTE/ }).reply(200, {
    "Global Quote": {
      "01. symbol": "ABC.DE",
      "05. price": "11.1",
      "07. latest trading day": "2025-01-03",
    },
  });
  const load = () => market("test", "a", asset, "quote");
  const [first, second] = await Promise.all([load(), load()]);
  assert.deepEqual(first, second);
  assert.equal(health.get("Twelve Data")!.until > Date.now(), true);
  assert.deepEqual(await load(), { ...(first as object), cached: true });
  alpha
    .intercept({ path: /EARNINGS_CALENDAR/ })
    .reply(
      200,
      "symbol,name,reportDate,fiscalDateEnding,estimate,currency\nABC.DE,Sample,2025-03-01,2024-12-31,1.2,EUR\n",
    );
  const result = (await market("test", "a", asset, "upcoming")) as {
    value: { data: { reportDate: string }[] };
  };
  assert.equal(result.value.data[0].reportDate, "2025-03-01");
  agent.assertNoPendingInterceptors();
});
