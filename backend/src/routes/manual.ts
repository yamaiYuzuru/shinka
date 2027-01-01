import { Router } from "express";
import { z } from "zod";
import { RecordModel as Store } from "../models/db.js";
import { positive, currency } from "../services/ledger.js";
import { find } from "../repositories/records.js";
export const manual = Router();
export const observation = z.strictObject({
  value: positive,
  asOf: z.iso.date().refine((d) => d <= new Date().toISOString().slice(0, 10)),
  source: z.string().trim().min(1).max(120),
});
manual.put("/assets/:id/quote", async (req, res) => {
  const doc = await find(res.locals.owner, "assets", req.params.id);
  const { value, asOf, source } = observation.parse(req.body);
  const data = {
    value: { price: value, asOf, currency: doc.data.currency },
    source: "Manual · " + source,
    timing: "manual",
    fetchedAt: new Date().toISOString(),
  };
  await Store.updateOne(
    { owner: doc.owner, kind: "market", key: doc.key + ":quote" },
    { $set: { data } },
    { upsert: true },
  );
  res.json({ data });
});
manual.put("/fx/:from/:to", async (req, res) => {
  const { value, asOf, source } = observation.parse(req.body);
  const data = {
    value: { rate: value, asOf },
    source: "Manual · " + source,
    timing: "manual",
    fetchedAt: new Date().toISOString(),
  };
  const pair = currency.parse(req.params.from) + currency.parse(req.params.to);
  await Store.updateOne(
    { owner: res.locals.owner, kind: "market", key: pair + ":fx" },
    { $set: { data } },
    { upsert: true },
  );
  res.json({ data });
});
manual.get("/calendar", async (_, res) => {
  const docs = await Store.find({
    owner: res.locals.owner,
    kind: "market",
    key: /:(dividends|upcoming)$/,
  });
  const today = new Date().toISOString().slice(0, 10);
  const data = [];
  for (const doc of docs) {
    const { source, value, fetchedAt } = doc.data;
    if (!Array.isArray(value?.data)) continue;
    for (const event of value.data) {
      const type = doc.key.endsWith(":upcoming") ? "earnings" : "dividend";
      const date = z.iso
        .date()
        .safeParse(type === "earnings" ? event.reportDate : event.payment_date);
      if (date.success && date.data >= today)
        data.push({
          asset: doc.key.split(":")[0],
          source,
          fetchedAt,
          date: date.data,
          type,
          amount: event.amount,
        });
    }
  }
  res.json({ data: data.sort((a, b) => a.date.localeCompare(b.date)) });
});
