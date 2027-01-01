import { request } from "undici";
import { parse } from "csv-parse/sync";
import { Decimal } from "decimal.js";
import { z } from "zod";
import { currency, positive } from "../services/ledger.js";
import { fail } from "../utils/error.js";
import { RecordModel as Store } from "../models/db.js";

const row = z.object({
  CURRENCY: currency,
  TIME_PERIOD: z.iso.date(),
  OBS_VALUE: positive,
});
export function crossRate(csv: string, from: string, to: string, date: string) {
  const rates = new Map<string, Map<string, string>>();
  for (const item of parse(csv, {
    columns: true,
    bom: true,
    skip_empty_lines: true,
  })) {
    const record = row.safeParse(item);
    if (!record.success) continue;
    const { CURRENCY, TIME_PERIOD, OBS_VALUE } = record.data;
    if (TIME_PERIOD > date) continue;
    const values = rates.get(TIME_PERIOD) ?? new Map([["EUR", "1"]]);
    values.set(CURRENCY, OBS_VALUE);
    rates.set(TIME_PERIOD, values);
  }
  for (const day of [...rates.keys()].sort().reverse()) {
    const values = rates.get(day)!;
    if (values.has(from) && values.has(to))
      return {
        asOf: day,
        rate: new Decimal(values.get(to)!).div(values.get(from)!).toFixed(12),
      };
  }
  return fail(503, "missing_reference_rate");
}
export async function historicalFx(
  owner: string,
  from: string,
  to: string,
  date: string,
) {
  const filter = { owner, kind: "referenceRate", key: from + to + date };
  const cached = await Store.findOne(filter);
  if (cached) return { ...cached.data, cached: true };
  const symbols = [...new Set([from, to])].filter((s) => s !== "EUR").join("+");
  if (from === to) fail(400, "same_currency");
  const start = new Date(Date.parse(date) - 7 * 86400000)
    .toISOString()
    .slice(0, 10);
  try {
    const url =
      "https://data-api.ecb.europa.eu/service/data/EXR/D." +
      symbols +
      ".EUR.SP00.A?format=csvdata&startPeriod=" +
      start +
      "&endPeriod=" +
      date;
    const response = await request(url, { signal: AbortSignal.timeout(10000) });
    if (response.statusCode !== 200) {
      await response.body.dump();
      throw Error();
    }
    const value = crossRate(await response.body.text(), from, to, date);
    const data = {
      source: "ECB",
      url,
      value,
      timing: "reference",
      fetchedAt: new Date().toISOString(),
    };
    if (date < new Date().toISOString().slice(0, 10))
      await Store.updateOne(filter, { $set: { data } }, { upsert: true });
    return { ...data, cached: false };
  } catch {
    return fail(503, "ecb_unavailable");
  }
}
