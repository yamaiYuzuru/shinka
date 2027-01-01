import { z } from "zod";
import { positive } from "../services/ledger.js";
const name = z.string().trim().min(1).max(120);
export const preferences = {
  watchlists: z.strictObject({ name, assets: z.array(z.uuid()).max(200) }),
  notes: z.strictObject({
    asset: z.uuid(),
    note: z.string().max(8000),
    thesis: z.string().max(8000).optional(),
    prediction: z.string().max(2000).optional(),
    target: positive.optional(),
  }),
  alerts: z.strictObject({
    asset: z.uuid(),
    above: positive.optional(),
    below: positive.optional(),
    percent: positive.optional(),
    enabled: z.boolean().default(true),
    interval: z
      .enum(["manual", "hourly", "6h", "daily", "weekly"])
      .default("manual"),
  }),
};
